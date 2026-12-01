// YouTube cuts audio after ~1 MB unless the stream URL carries a PO token bound to the video id.
// This runs Google's BotGuard challenge in a jsdom page (same idea as Metrolist's hidden WebView) and mints them.
import { JSDOM } from 'jsdom';
import { getChallenge, BotGuardClient } from 'bgutils-js/botguard';
import { WebPoMinter } from 'bgutils-js/webpo';
import { buildURL, getHeaders } from 'bgutils-js/utils';

const REQUEST_KEY = 'O43z0dpjhgX20SCx4KAo';
let minter; // { promise, expires }

function setupDom() {
  if (globalThis.document) return;
  const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', { url: 'https://www.youtube.com/', referrer: 'https://www.youtube.com/' });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, location: dom.window.location, origin: dom.window.origin });
  if (!Reflect.has(globalThis, 'navigator')) Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator });
}

async function createMinter() {
  setupDom();
  const challenge = await getChallenge({ requestKey: REQUEST_KEY, fetchFunction: (u, o) => fetch(u, o) });
  const script = challenge.interpreterJavascript?.privateDoNotAccessOrElseSafeScriptWrappedValue;
  if (!script) throw new Error('BotGuard challenge without interpreter');
  new Function(script)();
  const client = await BotGuardClient.create({ program: challenge.program, globalName: challenge.globalName, globalObject: globalThis });
  const webPoSignalOutput = [];
  const botguardResponse = await client.snapshot({ webPoSignalOutput });
  const res = await fetch(buildURL('GenerateIT'), { method: 'POST', headers: getHeaders(), body: JSON.stringify([REQUEST_KEY, botguardResponse]) });
  const [integrityToken, ttlSecs] = await res.json();
  if (typeof integrityToken !== 'string') throw new Error('No integrity token');
  return { minter: await WebPoMinter.create({ integrityToken }, webPoSignalOutput), ttl: (ttlSecs || 3600) * 1000 };
}

/** Mints a PO token bound to `binding` (visitor data for the session, a video id for its stream). */
export async function mintPoToken(binding) {
  if (!minter || Date.now() > minter.expires) {
    const promise = createMinter();
    minter = { promise, expires: Infinity };
    promise.then((m) => (minter.expires = Date.now() + m.ttl * 0.8), () => (minter = null));
  }
  const { minter: m } = await minter.promise;
  return m.mintAsWebsafeString(binding);
}
