/* Cyren on the web: cypressreader.com/Cyren
 *
 * A Cloudflare Worker on the routes cypressreader.com/Cyren* and cypressreader.com/cyren* (the rest of the site is
 * CyPress's own worker and is not touched). It does two things:
 *   1. serves the app itself, www/ at this repository's 'web' marker, so the web version updates with every build that passes its tests;
 *   2. relays the one call a web page may not make itself: YouTube's search (/Cyren/api/yt), so the web version can play
 *      full songs. Only a search is relayed, built here from a short query; nothing else passes through.
 *   3. (6.5) asks Claude for the app's "Tell Claude" (/Cyren/api/ai): a listener says why they liked, skipped or want a
 *      station changed, and Claude answers with a short reply, changes from a fixed list, and a short note to remember.
 *      David's Anthropic key lives only here, as the worker secret ANTHROPIC_API_KEY; the app never sees it. Only someone
 *      who typed the code in the secret CYREN_CODE (Settings > Tell Claude) gets an answer.
 * Free plan. Deployed with the Cloudflare API (see README, "Web version"); a redeploy keeps the two secrets.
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

const ACTS = ['ban_here', 'ban_everywhere', 'more_artist', 'less_artist', 'more_genre', 'less_genre', 'add_artist', 'energy', 'new_music', 'range', 'era'];
const SCHEMA = { type: 'object', additionalProperties: false, required: ['reply', 'actions', 'note', 'about_me'], properties: {
  reply: { type: 'string', description: 'One or two short, warm sentences to the listener saying what will change. Plain words.' },
  actions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['do', 'name', 'level'], properties: {
    do: { type: 'string', enum: ACTS },
    name: { type: 'string', description: 'The artist, or the genre word (e.g. "synth", "country", "metal"). Empty for energy, new_music, range, era.' },
    level: { type: 'integer', description: 'energy 1-5 (1 mellow, 5 upbeat); new_music 0-100 (0 only what they know, 100 all new); range 1-5 (1 stay close to the station, 5 wander); era: 0 any, 1960 (60s and earlier), 1970, 1980, 1990, 2000, 2010, 2020. 0 otherwise.' } } } },
  note: { type: 'string', description: "What to remember about this listener's taste on THIS station, rewritten in full, under 400 characters. Keep what still holds from the old note." },
  about_me: { type: 'string', description: 'What holds on every station (e.g. "dislikes heavy autotune"), rewritten in full, under 300 characters. Keep the old one if nothing new.' } } };
const SYSTEM = `You help tune a personal music radio app called Cyren. The listener tells you, in their own words, why they liked or skipped a song, or how they want a station to change. You get the station (its seed artists and settings), recent songs with what the listener did, the song in question, your notes so far, and their words.
Answer with changes from the fixed list, only ones their words support:
- ban_here / ban_everywhere: never play an artist on this station / anywhere. Only when they clearly never want that artist.
- more_artist / less_artist: play an artist more or less on this station.
- more_genre / less_genre: lean toward or away from a style. name is one short word as music stores label genres (e.g. "synth", "punk", "country", "electronic", "acoustic", "metal", "rap", "jazz").
- add_artist: add an artist the station should also draw from (a real artist that fits what they asked for).
- energy, new_music, range, era: set a dial to level.
A skip or a dislike is often about the moment, not the artist: unless they say so, prefer less_artist over a ban. If their words are only about this one song, change nothing and say it's noted. Never invent facts about songs. Keep reply short and friendly; do not repeat the song or artist name more than once. Always rewrite note and about_me in full.`;

function json(o, status) { return new Response(JSON.stringify(o), { status: status || 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }); }

async function ask(req, env) {
  if (!env.ANTHROPIC_API_KEY || !env.CYREN_CODE) return json({ error: 'off' }, 503);
  if ((req.headers.get('x-cyren-code') || '').trim().toLowerCase() !== String(env.CYREN_CODE).trim().toLowerCase()) return json({ error: 'code' }, 401);
  let b;
  try { b = JSON.parse((await req.text()).slice(0, 16000)); } catch (e) { return json({ error: 'bad' }, 400); }
  const say = String(b.say || '').slice(0, 600).trim();
  if (!say) return json({ error: 'bad' }, 400);
  const ctx = JSON.stringify(b.ctx || {}).slice(0, 12000);
  let r;
  try {
    r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: AbortSignal.timeout(40000),
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2026-10-21', 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 1500, system: SYSTEM,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
        messages: [{ role: 'user', content: `The station and what happened:\n${ctx}\n\nThe listener says:\n${say}` }] })
    });
  } catch (e) { return json({ error: 'busy' }, 502); }
  if (!r.ok) { const e = (await r.text()).slice(0, 300); return json({ error: r.status === 401 || r.status === 403 ? 'key' : /credit/i.test(e) ? 'credit' : 'busy', status: r.status, why: e }, 502); }
  const m = await r.json();
  if (m.stop_reason === 'refusal') return json({ reply: 'Claude can’t help with that one.', actions: [], note: '', about_me: '', keep: 1 });
  const t = (m.content || []).find(c => c.type === 'text');
  try { return json(JSON.parse(t.text)); } catch (e) { return json({ error: 'busy' }, 502); }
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
  async fetch(req, env) {
    const u = new URL(req.url);
    const m = u.pathname.match(/^\/cyren(\/(.*))?$/i);
    if (!m) return new Response('Not found', { status: 404 });
    if (!m[1] || !u.pathname.startsWith('/Cyren/')) return Response.redirect(u.origin + '/Cyren/' + (m[2] || ''), 301);
    if (m[2] === 'api/ai') return req.method === 'POST' ? ask(req, env || {}) : new Response('Not found', { status: 404 });
    if (m[2] === 'api/yt') return req.method === 'POST' ? search(req) : new Response('Not found', { status: 404 });
    return file(req, m[2]);
  }
};
