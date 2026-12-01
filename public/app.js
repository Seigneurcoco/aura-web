// Aura web: home, search, library, player. Likes, playlists and history live in this browser (localStorage).
const $ = (s) => document.querySelector(s);
const view = $('#view');
const audio = $('#audio');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const time = (s) => (isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00');

const ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M7 4v16l13-8z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zm8 0h4v16h-4z"/></svg>',
  heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-9-8.6C1.6 8.3 3.6 5 6.8 5c2 0 3.4 1.1 4.2 2.4h2C13.8 6.1 15.2 5 17.2 5c3.2 0 5.2 3.3 3.8 6.4-2 4.2-9 8.6-9 8.6z"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/></svg>',
  arrow: '<svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></svg>',
  shuffle: '<svg viewBox="0 0 24 24"><path d="M16 4h4v4M20 4l-7 7M4 20l6-6m6 6h4v-4m0 4-6-6M4 4l5 5"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>',
  queue: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/></svg>',
  disc: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13"/></svg>',
  search: '<svg viewBox="0 0 24 24"><path d="M10.5 4a6.5 6.5 0 1 0 4 11.6l4.4 4.4"/></svg>',
};

// ---------- storage ----------
const store = (() => {
  let data;
  try { data = JSON.parse(localStorage.getItem('aura') || '{}'); } catch { data = {}; }
  data = { likes: [], playlists: [], recent: [], collections: [], ...data };
  return { data, save: () => { try { localStorage.setItem('aura', JSON.stringify(data)); } catch {} } };
})();
const S = store.data;
const isLiked = (id) => S.likes.some((t) => t.id === id);
function toggleLike(t) {
  if (isLiked(t.id)) S.likes = S.likes.filter((x) => x.id !== t.id);
  else S.likes.unshift(t);
  store.save();
  toast(isLiked(t.id) ? 'Ajouté aux titres favoris' : 'Retiré des titres favoris');
  syncPlayerUi();
}
function remember(list, item, max) {
  const i = list.findIndex((x) => x.id === item.id && x.kind === item.kind);
  if (i >= 0) list.splice(i, 1);
  list.unshift(item);
  list.length = Math.min(list.length, max);
  store.save();
}

// ---------- api ----------
const cache = new Map();
async function api(path) {
  if (cache.has(path)) return cache.get(path);
  const p = fetch('/api/' + path).then(async (r) => {
    const body = await r.json();
    if (!r.ok) throw new Error(body.error || 'Erreur');
    return body;
  });
  cache.set(path, p);
  p.catch(() => cache.delete(path));
  return p;
}

// ---------- ui bits ----------
let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 2200);
}
const head = (title, href, label) => `<div class="head">${href ? `<a href="${href}" style="display:contents">` : ''}<div>${label ? `<span class="label">${esc(label)}</span>` : ''}<h2>${esc(title)}</h2></div>${href ? ICON.arrow + '</a>' : ''}</div>`;
const trackRow = (t, i, listId) => `
  <div class="track${t.id === current()?.id ? ' playing' : ''}" data-play="${listId}" data-i="${i}" role="button" tabindex="0">
    <img src="${esc(t.thumb)}" alt="" loading="lazy">
    <div class="t"><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></div>
    <button class="more" data-menu="${listId}" data-i="${i}" aria-label="Options">${ICON.more}</button>
  </div>`;
const cardHtml = (c) => {
  const href = c.type === 'artist' ? `#/artist/${c.id}` : c.type === 'album' ? `#/album/${c.id}` : `#/playlist/${c.id}`;
  return `<a class="card${c.type === 'artist' ? ' round' : ''}" href="${href}"><img src="${esc(c.thumb)}" alt="" loading="lazy"><b>${esc(c.title)}</b><span>${esc(c.sub)}</span></a>`;
};
const row = (items) => `<div class="row">${items.map(cardHtml).join('')}</div>`;
const songCards = (list, listId) => `<div class="row">${list.map((t, i) => `<div class="card" data-play="${listId}" data-i="${i}" role="button" tabindex="0"><img src="${esc(t.thumb)}" alt="" loading="lazy"><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></div>`).join('')}</div>`;
const spinner = '<div class="spinner"></div>';
const errorBox = (e) => `<p class="empty">${esc(e.message || 'Erreur réseau')}<br><br><button class="pill" onclick="location.reload()">Réessayer</button></p>`;

// every rendered track list is registered so taps know what to play
const lists = new Map();
function registerList(id, tracks) { lists.set(id, tracks); return id; }

// ---------- player ----------
let queue = [];
let index = -1;
let shuffle = false;
let repeat = false;
const current = () => queue[index];

function playList(tracks, start = 0) {
  if (!tracks?.length) return;
  queue = tracks.slice();
  index = start;
  if (shuffle) { const first = queue.splice(start, 1)[0]; queue.sort(() => Math.random() - 0.5); queue.unshift(first); index = 0; }
  load(true);
}
function load(autoplay) {
  const t = current();
  if (!t) return;
  audio.src = `/api/stream/${t.id}`;
  if (autoplay) audio.play().catch(() => {});
  remember(S.recent, { ...t, kind: 'track' }, 30);
  syncPlayerUi();
  topUpQueue();
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album || '', artwork: [{ src: t.thumb, sizes: '544x544' }] });
  }
}
// near the end of the queue, append YouTube Music's radio so the music never stops
let topping = false;
async function topUpQueue() {
  if (topping || index < queue.length - 2) return;
  topping = true;
  try {
    const more = await api('next/' + current().id);
    const have = new Set(queue.map((t) => t.id));
    queue.push(...more.filter((t) => !have.has(t.id)).slice(0, 20));
  } catch {}
  topping = false;
}
function next() {
  if (index < queue.length - 1) { index++; load(true); } else if (repeat && queue.length) { index = 0; load(true); }
}
function prev() {
  if (audio.currentTime > 4 || index === 0) audio.currentTime = 0;
  else { index--; load(true); }
}
function playNext(t) { queue.splice(index + 1, 0, t); toast('Lecture ensuite'); if (index < 0) { index = 0; load(true); } }
function addToQueue(t) { queue.push(t); toast("Ajouté à la file d'attente"); if (index < 0) { index = 0; load(true); } }

audio.addEventListener('ended', () => (repeat && queue.length === 1 ? (audio.currentTime = 0, audio.play()) : next()));
audio.addEventListener('play', syncPlayButtons);
audio.addEventListener('pause', syncPlayButtons);
audio.addEventListener('error', () => { if (current()) { toast('Titre indisponible, suivant'); setTimeout(next, 800); } });
audio.addEventListener('timeupdate', () => {
  const p = audio.duration ? audio.currentTime / audio.duration : 0;
  $('#mini-bar').style.width = `${p * 100}%`;
  if (!seeking) $('#seek').value = Math.round(p * 1000);
  $('#t-cur').textContent = time(audio.currentTime);
  $('#t-dur').textContent = time(audio.duration);
});
let seeking = false;
$('#seek').addEventListener('input', () => { seeking = true; $('#t-cur').textContent = time((audio.duration || 0) * $('#seek').value / 1000); });
$('#seek').addEventListener('change', () => { if (audio.duration) audio.currentTime = audio.duration * $('#seek').value / 1000; seeking = false; });

if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  ms.setActionHandler('play', () => audio.play());
  ms.setActionHandler('pause', () => audio.pause());
  ms.setActionHandler('nexttrack', next);
  ms.setActionHandler('previoustrack', prev);
  try { ms.setActionHandler('seekto', (d) => (audio.currentTime = d.seekTime)); } catch {}
}

function syncPlayButtons() {
  const html = audio.paused ? ICON.play : ICON.pause;
  $('#mini-play').innerHTML = html;
  $('#play').innerHTML = html;
}
function syncPlayerUi() {
  const t = current();
  $('#mini').hidden = !t;
  if (!t) return;
  $('#mini-art').src = t.thumb;
  $('#mini-title').textContent = t.title;
  $('#mini-artist').textContent = t.artist;
  $('#player-art').src = t.thumb;
  $('#player-bg').style.backgroundImage = `url("${t.thumb}")`;
  $('#player-title').textContent = t.title;
  $('#player-artist').textContent = t.artist;
  $('#player-artist').href = t.artistId ? `#/artist/${t.artistId}` : '#/search';
  for (const b of [$('#mini-like'), $('#player-like')]) { b.innerHTML = ICON.heart; b.classList.toggle('liked', isLiked(t.id)); }
  $('#shuffle').classList.toggle('on', shuffle);
  $('#repeat').classList.toggle('on', repeat);
  document.querySelectorAll('.track').forEach((el) => {
    const list = lists.get(el.dataset.play);
    el.classList.toggle('playing', list?.[el.dataset.i]?.id === t.id);
  });
  syncPlayButtons();
}
const toggle = () => (audio.paused ? audio.play() : audio.pause());
$('#mini-play').onclick = (e) => { e.stopPropagation(); toggle(); };
$('#mini-like').onclick = (e) => { e.stopPropagation(); toggleLike(current()); };
$('#mini').onclick = () => { $('#player').hidden = false; };
$('#player-close').onclick = () => { $('#player').hidden = true; };
$('#player-artist').onclick = () => { $('#player').hidden = true; };
$('#player-like').onclick = () => toggleLike(current());
$('#play').onclick = toggle;
$('#next').onclick = next;
$('#prev').onclick = prev;
$('#shuffle').onclick = () => { shuffle = !shuffle; syncPlayerUi(); };
$('#repeat').onclick = () => { repeat = !repeat; syncPlayerUi(); };
$('#player-queue').onclick = () => {
  const id = registerList('queue', queue);
  openSheet(`<h3 style="margin:4px 8px 10px">File d'attente</h3><div class="list">${queue.map((t, i) => trackRow(t, i, id)).join('')}</div>`);
};

// ---------- sheets & menus ----------
function openSheet(html) {
  $('#sheet').innerHTML = '<div class="grab"></div>' + html;
  $('#sheet').hidden = $('#sheet-scrim').hidden = false;
}
function closeSheet() { $('#sheet').hidden = $('#sheet-scrim').hidden = true; }
$('#sheet-scrim').onclick = closeSheet;

function trackMenu(t, listId) {
  const inLocal = listId?.startsWith('local:') ? listId.slice(6) : null;
  const opts = [
    ['next', ICON.next, 'Lire ensuite'],
    ['queue', ICON.queue, "Ajouter à la file d'attente"],
    ['like', ICON.heart, isLiked(t.id) ? 'Retirer des titres favoris' : 'Ajouter aux titres favoris'],
    ['add', ICON.plus, 'Ajouter à une playlist'],
    t.artistId && ['artist', ICON.user, "Voir l'artiste"],
    inLocal && ['remove', ICON.trash, 'Retirer de cette playlist'],
  ].filter(Boolean);
  openSheet(`<div class="track" style="pointer-events:none"><img src="${esc(t.thumb)}" alt=""><div class="t"><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></div></div>
    ${opts.map(([k, ic, label]) => `<button class="opt" data-opt="${k}">${ic}${esc(label)}</button>`).join('')}`);
  $('#sheet').onclick = (e) => {
    const k = e.target.closest('[data-opt]')?.dataset.opt;
    if (!k) return;
    if (k === 'add') return addToPlaylistSheet(t);
    closeSheet();
    if (k === 'next') playNext(t);
    if (k === 'queue') addToQueue(t);
    if (k === 'like') { toggleLike(t); render(); }
    if (k === 'artist') location.hash = `#/artist/${t.artistId}`;
    if (k === 'remove') { const p = S.playlists.find((x) => x.id === inLocal); p.tracks = p.tracks.filter((x) => x.id !== t.id); store.save(); render(); }
  };
}
function addToPlaylistSheet(t) {
  openSheet(`<h3 style="margin:4px 8px 10px">Ajouter à une playlist</h3>
    <button class="opt" data-new>${ICON.plus}Nouvelle playlist</button>
    ${S.playlists.map((p) => `<button class="opt" data-pl="${esc(p.id)}">${ICON.queue}${esc(p.name)}</button>`).join('')}`);
  $('#sheet').onclick = (e) => {
    if (e.target.closest('[data-new]')) return newPlaylistSheet(t);
    const id = e.target.closest('[data-pl]')?.dataset.pl;
    if (!id) return;
    const p = S.playlists.find((x) => x.id === id);
    if (!p.tracks.some((x) => x.id === t.id)) p.tracks.push(t);
    store.save();
    closeSheet();
    toast(`Ajouté à « ${p.name} »`);
  };
}
function newPlaylistSheet(t) {
  openSheet(`<h3 style="margin:4px 8px 4px">Nouvelle playlist</h3><input id="pl-name" placeholder="Nom de la playlist" maxlength="60"><button class="pill primary" id="pl-create" style="width:100%;justify-content:center">Créer</button>`);
  $('#pl-name').focus();
  $('#sheet').onclick = (e) => {
    if (!e.target.closest('#pl-create')) return;
    const name = $('#pl-name').value.trim();
    if (!name) return;
    const p = { id: 'p' + Date.now().toString(36), name, tracks: t ? [t] : [] };
    S.playlists.unshift(p);
    store.save();
    closeSheet();
    toast(`Playlist « ${name} » créée`);
    render();
  };
}

// one delegated handler for every track and menu button on the page
document.addEventListener('click', (e) => {
  const menu = e.target.closest('[data-menu]');
  if (menu) { e.stopPropagation(); return trackMenu(lists.get(menu.dataset.menu)[menu.dataset.i], menu.dataset.menu); }
  const play = e.target.closest('[data-play]');
  if (play) {
    const list = lists.get(play.dataset.play);
    if (play.dataset.play === 'queue') { index = +play.dataset.i; load(true); return closeSheet(); }
    playList(list, +play.dataset.i);
  }
  const act = e.target.closest('[data-act]');
  if (act) {
    const list = lists.get(act.dataset.list);
    if (act.dataset.act === 'play') { shuffle = false; playList(list, 0); }
    if (act.dataset.act === 'shuffle') { shuffle = true; playList(list, Math.floor(Math.random() * list.length)); }
  }
});

// ---------- screens ----------
const routes = {
  async home() {
    $('#title').textContent = 'Accueil';
    const recentCollections = S.collections.slice(0, 5);
    const recentTracks = S.recent.slice(0, 7 - recentCollections.length);
    let tiles = [{ kind: 'liked' }, ...recentCollections, ...recentTracks.map((t) => ({ ...t, kind: 'track' }))];
    if (tiles.length > 1 && tiles.length % 2) tiles = tiles.slice(0, -1);
    const recentId = registerList('recent', recentTracks);
    let html = installHint();
    html += `<div class="board">${tiles.map((x, i) => {
      if (x.kind === 'liked') return `<a class="tile" href="#/liked"><div class="art liked-art">${ICON.heart}</div><b>Titres favoris</b></a>`;
      if (x.kind === 'track') return `<button class="tile" data-play="${recentId}" data-i="${recentTracks.findIndex((t) => t.id === x.id)}"><img src="${esc(x.thumb)}" alt=""><b>${esc(x.title)}</b></button>`;
      return `<a class="tile" href="#/${x.kind}/${esc(x.id)}"><img src="${esc(x.thumb)}" alt=""><b>${esc(x.title)}</b></a>`;
    }).join('')}</div>`;
    if (S.likes.length) html += head('Titres favoris', '#/liked') + likedBanner();
    if (!S.recent.length && !S.likes.length) html += `<p class="empty">Bienvenue sur Aura. Cherche un titre, un artiste ou un album pour commencer.<br><br><a class="pill primary" href="#/search" style="display:inline-flex">${ICON.search}Rechercher</a></p>`;
    view.innerHTML = html + '<div id="foryou"></div>';
    startBanner();
    // "pour vous": the radio of what you played last
    const seed = S.recent[0];
    if (seed) {
      try {
        const more = (await api('next/' + seed.id)).slice(0, 15);
        const id = registerList('foryou', more);
        const box = $('#foryou');
        if (box) box.innerHTML = head('Pour vous', null, `Parce que vous avez écouté ${seed.title}`) + songCards(more, id);
      } catch {}
    }
  },

  liked() {
    $('#title').textContent = 'Bibliothèque';
    const id = registerList('liked', S.likes);
    view.innerHTML = backLink() + `<div class="hero"><div class="liked-art" style="width:200px;height:200px;border-radius:14px">${ICON.heart.replace('<svg', '<svg style="width:64px;height:64px"')}</div><h2>Titres favoris</h2><span class="label">${S.likes.length} titres</span></div>`
      + (S.likes.length ? actions(id) + `<div class="list">${S.likes.map((t, i) => trackRow(t, i, id)).join('')}</div>` : '<p class="empty">Appuie sur le cœur d\'un titre pour le retrouver ici.</p>');
  },

  async search() {
    $('#title').textContent = 'Rechercher';
    const q = decodeURIComponent(location.hash.split('?q=')[1] || '');
    view.innerHTML = `<form class="search" id="sf">${ICON.search}<input id="q" type="search" placeholder="Titres, artistes, albums" value="${esc(q)}" enterkeyhint="search" autocomplete="off"></form><div id="results"></div>`;
    $('#sf').onsubmit = (e) => { e.preventDefault(); $('#q').blur(); location.hash = '#/search?q=' + encodeURIComponent($('#q').value.trim()); };
    if (!q) { $('#q').focus(); return; }
    $('#results').innerHTML = spinner;
    try {
      const r = await api('search?q=' + encodeURIComponent(q));
      const id = registerList('search', r.songs);
      let html = '';
      if (r.songs.length) html += head('Titres') + `<div class="list">${r.songs.slice(0, 8).map((t, i) => trackRow(t, i, id)).join('')}</div>`;
      if (r.artists.length) html += head('Artistes') + row(r.artists);
      if (r.albums.length) html += head('Albums') + row(r.albums);
      if (r.playlists.length) html += head('Playlists') + row(r.playlists);
      $('#results').innerHTML = html || '<p class="empty">Aucun résultat.</p>';
    } catch (e) { $('#results').innerHTML = errorBox(e); }
  },

  library() {
    $('#title').textContent = 'Bibliothèque';
    view.innerHTML = `<div class="board">
        <a class="tile" href="#/liked"><div class="art liked-art">${ICON.heart}</div><b>Titres favoris</b></a>
        <button class="tile" id="newpl"><div class="art" style="display:grid;place-items:center;background:var(--glass)">${ICON.plus}</div><b>Nouvelle playlist</b></button>
      </div>`
      + (S.playlists.length ? head('Mes playlists') + `<div class="list">${S.playlists.map((p) => `<a class="track" href="#/local/${esc(p.id)}"><img src="${esc(p.tracks[0]?.thumb || '/icon.png')}" alt=""><div class="t"><b>${esc(p.name)}</b><span>${p.tracks.length} titres</span></div></a>`).join('')}</div>` : '')
      + (S.collections.length ? head('Écoutés récemment') + row(S.collections.map((c) => ({ ...c, type: c.kind }))) : '');
    $('#newpl').onclick = () => newPlaylistSheet();
  },

  local(id) {
    $('#title').textContent = 'Bibliothèque';
    const p = S.playlists.find((x) => x.id === id);
    if (!p) return (location.hash = '#/library');
    const lid = registerList('local:' + id, p.tracks);
    view.innerHTML = backLink() + `<div class="hero"><img src="${esc(p.tracks[0]?.thumb || '/icon.png')}" alt=""><h2>${esc(p.name)}</h2><span class="label">${p.tracks.length} titres</span></div>`
      + actions(lid, `<button class="pill" id="delpl">${ICON.trash}Supprimer</button>`)
      + (p.tracks.length ? `<div class="list">${p.tracks.map((t, i) => trackRow(t, i, lid)).join('')}</div>` : '<p class="empty">Ajoute des titres avec le menu ⋯ d\'un titre.</p>');
    $('#delpl').onclick = () => {
      openSheet(`<p style="margin:8px">Supprimer « ${esc(p.name)} » ? C'est définitif.</p><button class="pill primary" id="confirm" style="width:100%;justify-content:center">Supprimer</button>`);
      $('#confirm').onclick = () => { S.playlists = S.playlists.filter((x) => x.id !== id); store.save(); closeSheet(); location.hash = '#/library'; };
    };
  },

  album: (id) => collection('album', id),
  playlist: (id) => collection('playlist', id),

  async artist(id) {
    view.innerHTML = backLink() + spinner;
    try {
      const a = await api('artist/' + id);
      $('#title').textContent = a.title;
      const sid = registerList('artist:' + id, a.songs);
      view.innerHTML = backLink() + `<div class="hero round"><img src="${esc(a.thumb)}" alt=""><h2>${esc(a.title)}</h2></div>`
        + (a.songs.length ? actions(sid) + head('Titres populaires') + `<div class="list">${a.songs.map((t, i) => trackRow(t, i, sid)).join('')}</div>` : '')
        + (a.albums.length ? head('Albums') + row(a.albums.map((c) => ({ ...c, type: 'album' }))) : '')
        + (a.singles.length ? head('Singles et EP') + row(a.singles.map((c) => ({ ...c, type: 'album' }))) : '')
        + (a.similar.length ? head('Artistes similaires') + row(a.similar.map((c) => ({ ...c, type: 'artist' }))) : '');
    } catch (e) { view.innerHTML = backLink() + errorBox(e); }
  },
};

async function collection(kind, id) {
  view.innerHTML = backLink() + spinner;
  try {
    const c = await api(`${kind}/${id}`);
    $('#title').textContent = kind === 'album' ? 'Album' : 'Playlist';
    remember(S.collections, { kind, id, title: c.title, thumb: c.thumb || c.tracks[0]?.thumb, sub: c.sub }, 10);
    const lid = registerList(`${kind}:${id}`, c.tracks);
    view.innerHTML = backLink() + `<div class="hero"><img src="${esc(c.thumb || c.tracks[0]?.thumb)}" alt=""><h2>${esc(c.title)}</h2><span class="label">${esc(c.sub)} · ${c.tracks.length} titres</span></div>`
      + actions(lid) + `<div class="list">${c.tracks.map((t, i) => trackRow(t, i, lid)).join('')}</div>`;
  } catch (e) { view.innerHTML = backLink() + errorBox(e); }
}

const actions = (listId, extra = '') => `<div class="actions"><button class="pill primary" data-act="play" data-list="${listId}">${ICON.play}Lecture</button><button class="pill" data-act="shuffle" data-list="${listId}">${ICON.shuffle}Aléatoire</button>${extra}</div>`;
const backLink = () => `<a class="back" href="javascript:history.back()">${ICON.back}Retour</a>`;

// liked songs roll by one at a time; a tap plays the one shown
let bannerTimer;
function likedBanner() {
  const id = registerList('liked-roll', S.likes.slice().sort(() => Math.random() - 0.5).slice(0, 30));
  const t = lists.get(id)[0];
  return `<div class="banner" data-play="${id}" data-i="0" role="button" tabindex="0"><img id="roll-img" src="${esc(t.thumb)}" alt=""><div class="roll" id="roll"><b>${esc(t.title)}</b><span class="label">${esc(t.artist)}</span></div><a href="#/liked" class="icon" aria-label="Ouvrir les titres favoris" onclick="event.stopPropagation()">${ICON.arrow}</a></div>`;
}
function startBanner() {
  clearInterval(bannerTimer);
  const list = lists.get('liked-roll');
  if (!list || list.length < 2) return;
  let i = 0;
  bannerTimer = setInterval(() => {
    const roll = $('#roll');
    if (!roll) return clearInterval(bannerTimer);
    roll.classList.add('out');
    setTimeout(() => {
      i = (i + 1) % list.length;
      const t = list[i];
      $('#roll-img').src = t.thumb;
      roll.innerHTML = `<b>${esc(t.title)}</b><span class="label">${esc(t.artist)}</span>`;
      roll.closest('.banner').dataset.i = i;
      roll.classList.remove('out');
    }, 600);
  }, 4000);
}

function installHint() {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (!ios || standalone || localStorage.getItem('aura-hint')) return '';
  return `<div class="hint" id="hint"><span>Pour l'avoir comme une appli : appuie sur <b>Partager</b> puis <b>Sur l'écran d'accueil</b>.</span><button onclick="localStorage.setItem('aura-hint',1);this.parentNode.remove()" aria-label="Fermer">✕</button></div>`;
}

// ---------- router ----------
function render() {
  const [, name = '', id] = location.hash.split('?')[0].split('/');
  const route = routes[name || 'home'] ?? routes.home;
  const tab = ['search'].includes(name) ? 'search' : ['library', 'liked', 'local'].includes(name) ? 'library' : name ? '' : 'home';
  document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
  route(id && decodeURIComponent(id));
}
let lastHash = location.hash;
window.addEventListener('hashchange', () => {
  // keep the scroll position when only the search query changed
  if (!(location.hash.startsWith('#/search') && lastHash.startsWith('#/search'))) window.scrollTo(0, 0);
  lastHash = location.hash;
  $('#player').hidden = true;
  render();
});
render();
syncPlayerUi();
