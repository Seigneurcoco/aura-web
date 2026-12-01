// Aura web: a tiny YouTube Music backend + static front-end. Browsers can't call YouTube directly (CORS, IP-bound
// stream URLs), so search/browse go through here and audio is proxied byte-for-byte.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { Innertube, UniversalCache, Platform } from 'youtubei.js';
import { mintPoToken } from './potoken.mjs';

// youtubei.js needs a JS evaluator to decipher stream URLs; the code comes from YouTube's own player
Platform.shim.eval = async (data, env) => {
  const props = [];
  if (env.n) props.push(`n: exportedVars.nFunction("${env.n}")`);
  if (env.sig) props.push(`sig: exportedVars.sigFunction("${env.sig}")`);
  return new Function(`${data.output}
return { ${props.join(', ')} }`)();
};

const PORT = Number(process.env.PORT) || 8080;
const PUBLIC = join(import.meta.dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

let ytPromise;
let ytBorn = 0;
async function createYt() {
  const base = await Innertube.create({ retrieve_player: false });
  const visitorData = base.session.context.client.visitorData;
  const po_token = await mintPoToken(visitorData);
  return Innertube.create({ po_token, visitor_data: visitorData, cache: new UniversalCache(false), generate_session_locally: true, lang: 'fr', location: 'FR' });
}
const yt = () => {
  if (Date.now() - ytBorn > 6 * 3600e3) { ytPromise = null; ytBorn = Date.now(); }
  return (ytPromise ??= createYt());
};
// a stale session is the usual cause of odd failures: start a fresh one and try once more
async function withYt(fn) {
  try { return await fn(await yt()); } catch (e) { ytPromise = null; return await fn(await yt()); }
}

const big = (url) => url?.replace(/=w\d+-h\d+/, '=w544-h544');
const thumbOf = (i) => big((i?.thumbnails ?? i?.thumbnail?.contents ?? (Array.isArray(i?.thumbnail) ? i.thumbnail : []))[0]?.url);
const artistsOf = (i) => i.artists?.length ? i.artists : i.authors ?? (i.author ? [i.author] : []);
const track = (i, fallback = {}) => {
  const a = artistsOf(i);
  return {
    id: i.id ?? i.video_id,
    title: i.title?.text ?? i.title,
    artist: a.map((x) => x.name).join(', ') || fallback.artist || '',
    artistId: a[0]?.channel_id ?? fallback.artistId,
    album: i.album?.name ?? fallback.album,
    thumb: thumbOf(i) ?? fallback.thumb,
    dur: i.duration?.seconds ?? 0,
  };
};
const card = (i) => ({ id: i.id, title: i.title?.text ?? i.title ?? i.name, sub: i.author?.name ?? artistsOf(i)[0]?.name ?? i.subtitle?.text ?? '', thumb: thumbOf(i), type: i.item_type });

const api = {
  async search({ q }) {
    if (!q) return { songs: [], albums: [], artists: [], playlists: [] };
    return withYt(async (y) => {
      const [s, al, ar, pl] = await Promise.all(['song', 'album', 'artist', 'playlist'].map((type) => y.music.search(q, { type }).catch(() => null)));
      // typed searches return one shelf; its title is localized, so take it by type rather than by name
      const shelf = (r) => r?.contents?.find((c) => c.type === 'MusicShelf')?.contents ?? [];
      return {
        songs: shelf(s).slice(0, 20).map((i) => track(i)),
        albums: shelf(al).slice(0, 10).map(card),
        artists: shelf(ar).slice(0, 10).map(card),
        playlists: shelf(pl).slice(0, 10).map(card),
      };
    });
  },
  async album({ id }) {
    return withYt(async (y) => {
      const a = await y.music.getAlbum(id);
      const head = { album: a.header?.title?.text, thumb: thumbOf(a.header), artist: a.header?.strapline_text_one?.text ?? a.header?.author?.name };
      return { title: head.album, sub: head.artist, thumb: head.thumb, tracks: a.contents.map((i) => track(i, head)) };
    });
  },
  async playlist({ id }) {
    return withYt(async (y) => {
      const first = await y.music.getPlaylist(id);
      let p = first;
      const items = [...p.items];
      // shortcut: stops at ~400 tracks, raise the loop count if someone needs huge playlists
      for (let n = 0; n < 3 && p.has_continuation; n++) { p = await p.getContinuation(); items.push(...p.items); }
      return { title: first.header?.title?.text, sub: first.header?.subtitle?.text ?? '', thumb: thumbOf(first.header), tracks: items.map((i) => track(i)).filter((t) => t.id) };
    });
  },
  async artist({ id }) {
    return withYt(async (y) => {
      const a = await y.music.getArtist(id);
      const shelf = (title) => a.sections.find((s) => (s.header?.title?.text ?? s.title?.text)?.match(title));
      const songs = a.sections.find((s) => s.type === 'MusicShelf');
      const head = { artist: a.header?.title?.text, artistId: id };
      return {
        title: head.artist,
        thumb: thumbOf(a.header),
        songs: (songs?.contents ?? []).map((i) => track(i, head)),
        albums: (shelf(/album/i)?.contents ?? []).map(card),
        singles: (shelf(/single/i)?.contents ?? []).map(card),
        similar: (shelf(/fans|aimer|similaire/i)?.contents ?? []).map(card),
      };
    });
  },
  // the radio YouTube Music plays after a song: used for autoplay and "pour vous"
  async next({ id }) {
    return withYt(async (y) => (await y.music.getUpNext(id, true)).contents.map((i) => track(i)).filter((t) => t.id && t.id !== id));
  },
};

const streamUrls = new Map(); // id -> { url, len, at }
async function streamUrl(id, fresh) {
  const hit = streamUrls.get(id);
  if (hit && !fresh && Date.now() - hit.at < 3 * 3600e3) return hit;
  const found = await withYt(async (y) => {
    // YouTube Music web client, AAC only (Safari on iPhone can't play the opus/webm formats)
    const info = await y.getBasicInfo(id, { client: 'YTMUSIC' });
    const f = info.chooseFormat({ type: 'audio', quality: 'best', format: 'mp4' });
    const url = new URL(f.url ?? (await f.decipher(y.session.player)));
    // past the first megabyte googlevideo wants a token bound to this video, as Metrolist does
    url.searchParams.set('pot', await mintPoToken(id));
    return { url: url.toString(), len: Number(f.content_length) || Infinity };
  });
  const entry = { ...found, at: Date.now() };
  streamUrls.set(id, entry);
  return entry;
}

async function stream(req, res, id) {
  // googlevideo refuses open or large ranges (403), so serve at most 1 MB per request; players ask for the rest
  const [, start = '0', end] = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '') ?? [];
  const from = Number(start) || 0;
  let s = await streamUrl(id);
  if (from >= s.len) return res.writeHead(416, { 'Content-Range': `bytes */${s.len}` }).end();
  const range = () => `bytes=${from}-${Math.min(end ? Number(end) : Infinity, from + 1_000_000 - 1, s.len - 1)}`;
  let up = await fetch(s.url, { headers: { Range: range() } });
  if (up.status === 403 || up.status === 410) { s = await streamUrl(id, true); up = await fetch(s.url, { headers: { Range: range() } }); }
  const headers = { 'Content-Type': up.headers.get('content-type') ?? 'audio/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  for (const h of ['content-length', 'content-range']) if (up.headers.get(h)) headers[h] = up.headers.get(h);
  res.writeHead(up.status, headers);
  if (!up.body) return res.end();
  for await (const chunk of up.body) if (!res.write(chunk)) await new Promise((r) => res.once('drain', r));
  res.end();
}

async function serveStatic(res, path) {
  const file = normalize(join(PUBLIC, path === '/' ? 'index.html' : path));
  if (!file.startsWith(PUBLIC)) return res.writeHead(403).end();
  try {
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file));
  } catch {
    res.writeHead(200, { 'Content-Type': MIME['.html'] }).end(await readFile(join(PUBLIC, 'index.html')));
  }
}

const ID = /^[\w-]{1,80}$/;
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const [, scope, name, id] = url.pathname.split('/');
  try {
    if (scope !== 'api') return await serveStatic(res, url.pathname);
    if (id !== undefined && !ID.test(id)) return res.writeHead(400).end();
    if (name === 'stream') return await stream(req, res, id);
    if (!api[name]) return res.writeHead(404).end();
    const data = await api[name]({ id, q: url.searchParams.get('q')?.slice(0, 200) });
    res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'public, max-age=600' }).end(JSON.stringify(data));
  } catch (e) {
    console.error(req.url, e.message);
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': MIME['.json'] });
    res.end(JSON.stringify({ error: 'YouTube ne répond pas, réessaie.' }));
  }
}).listen(PORT, () => console.log(`Aura web on http://localhost:${PORT}`));
