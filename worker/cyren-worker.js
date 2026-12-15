/* Cyren on the web: cypressreader.com/Cyren
 *
 * A Cloudflare Worker on the routes cypressreader.com/Cyren* and cypressreader.com/cyren* (the rest of the site is
 * CyPress's own worker and is not touched). It does two things:
 *   1. serves the app itself, www/ at this repository's 'web' marker, so the web version updates with every build that passes its tests;
 *   2. relays the one call a web page may not make itself: YouTube's search (/Cyren/api/yt), so the web version can play
 *      full songs. Only a search is relayed, built here from a short query; nothing else passes through.
 * Free plan; no keys. Deployed with the Cloudflare API (see README, "Web version").
 */
/* 'web' is a marker the build moves to a version only after every test has passed on it (build-apk.yml), so a push
 * that fails its tests never reaches the web version. Until the marker exists, main is served as before. */
const RAW = 'https://raw.githubusercontent.com/cypressreader/cyphonic/web/www/', RAW_MAIN = 'https://raw.githubusercontent.com/cypressreader/cyphonic/main/www/';
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png',
  webmanifest: 'application/manifest+json', json: 'application/json', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', svg: 'image/svg+xml' };

async function search(req) {
  let q = '', gl = 'US';
  try {
    const b = JSON.parse((await req.text()).slice(0, 4000));
    q = String(b.query || '').slice(0, 200);
    const g = b.context && b.context.client && b.context.client.gl;
    if (/^[A-Za-z]{2}$/.test(g || '')) gl = g.toUpperCase();
  } catch (e) {}
  if (!q.trim()) return new Response('{"error":"no query"}', { status: 400, headers: { 'content-type': 'application/json' } });
  const r = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(9000),
    body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: '2.' + new Date().toISOString().slice(0, 7).replace('-', '') + '01.00.00', hl: 'en', gl } }, query: q, params: 'EgIQAQ%3D%3D' })
  });
  return new Response(r.body, { status: r.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}

async function file(req, rest) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Not found', { status: 404 });
  const p = rest || 'index.html';
  if (!/^[\w-]+(\/[\w-]+)*\.(html|js|css|png|webmanifest|json|woff2?|ttf|svg)$/.test(p)) return new Response('Not found', { status: 404 });
  let r = await fetch(RAW + p, { cf: { cacheTtl: 120, cacheEverything: true }, signal: AbortSignal.timeout(8000) });
  if (r.status === 404) r = await fetch(RAW_MAIN + p, { cf: { cacheTtl: 120, cacheEverything: true }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) return new Response('Not found', { status: 404 });
  const ext = p.split('.').pop();
  return new Response(r.body, { headers: { 'content-type': TYPES[ext] || 'application/octet-stream', 'x-content-type-options': 'nosniff',
    'cache-control': ext === 'html' || ext === 'webmanifest' ? 'no-cache' : 'public, max-age=3600' } });
}

export default {
  async fetch(req) {
    const u = new URL(req.url);
    const m = u.pathname.match(/^\/cyren(\/(.*))?$/i);
    if (!m) return new Response('Not found', { status: 404 });
    if (!m[1] || !u.pathname.startsWith('/Cyren/')) return Response.redirect(u.origin + '/Cyren/' + (m[2] || ''), 301);
    if (m[2] === 'api/yt') return req.method === 'POST' ? search(req) : new Response('Not found', { status: 404 });
    return file(req, m[2]);
  }
};
