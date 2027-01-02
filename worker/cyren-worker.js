/* Cyren on the web: cypressreader.com/Cyren
 *
 * A Cloudflare Worker on the routes cypressreader.com/Cyren* and cypressreader.com/cyren* (the rest of the site is
 * CyPress's own worker and is not touched). It does two things:
 *   1. serves the app itself, www/ at this repository's 'web' marker, so the web version updates with every build that passes its tests;
 *   2. relays the one call a web page may not make itself: YouTube's search (/Cyren/api/yt), so the web version can play
 *      full songs. Only a search is relayed, built here from a short query; nothing else passes through.
 *   3. (6.5) asks Claude for the app's "Tell Claude" (/Cyren/api/ai): a listener says why they liked, skipped or want a
 *      station changed, and Claude answers with a short reply, changes from a fixed list, and a short note to remember.
 *      David's Anthropic key lives only here, as the worker secret ANTHROPIC_API_KEY; the app never sees it.
 *   4. (6.5) keeps the list of people who may use Cyren (/Cyren/api/acct), in the KV namespace 'cyren-people' (binding CY).
 *      The first account made is the owner; only the owner sees and changes the list. Passwords are checked against
 *      salted PBKDF2 hashes; a copy the owner can read back (David: "their user name and password where I can change them")
 *      is kept encrypted (AES-GCM, key PW_KEY in the server's settings) and is given out one at a time, for the owner's own password. Each person may use up to `lim` devices (3 unless the owner changes it); a sign-in from one more is
 *      refused and noted for the owner. Claude is capped at DAY requests a person a day and MONTH dollars a month in all.
 *   5. (6.6) holds the app itself back until someone signs in (David: "Make the server hold back everything unless they
 *      sign in"): the page is sent only with a valid sign-in cookie (cyt); otherwise a small sign-in page (GATE) is sent,
 *      which signs in, saves the sign-in where the app keeps its data (cyphonic.v1) and sets the cookie. Pictures, fonts
 *      and the manifest stay open (the home-screen icon needs them); they hold nothing of the app.
 *   8. (6.9) Deezer for iPhones on the web: /Cyren/api/dz/<search|artist/N/top|album/N> (7.5: also search/artist and related; 8.0: artist/N/radio;
 *      artist/N/related, the second opinion on which artists go together) (signed in) finds songs, and
 *      /Cyren/api/dzp/<track> sends a song to a fresh 30-second preview (Deezer signs them for about 15 minutes).
 *      The whole history (up to 3,000 songs) is kept apart, /Cyren/api/hist, key 'h:<name>', about one save a day.
 *   7. (6.8) keeps each person's stations, likes and settings with their account (/Cyren/api/sync, key 's:<name>'), so
 *      a new phone or the website starts with them. GET answers {at, db}; POST {base, db} stores it only if nobody saved
 *      since `base` (else 409 with the newer copy, which the app merges and sends again).
 *   6. (6.7) relays Apple's song search for the web version (/Cyren/api/it/...): asked from an iPhone, Apple's search
 *      sends a redirect to the Music app (musics://) or a refusal instead of results, so nothing played on David's
 *      friend's iPhone. Asked from here it answers normally; answers are kept at Cloudflare's edge for a day.
 *   9. (7.6) the nightly listen (/Cyren/api/snd): the app names songs nobody has measured (new releases: AcousticBrainz
 *      stopped in 2022); a GitHub job (scripts/sound/measure.py) collects them each night, showing the ID GitHub signs
 *      for each of its jobs (checked against GitHub's published keys: only this repository's sound-nightly.yml), hears each 30-second preview with Essentia and sends back tempo, loudness,
 *      danceability, key and mood, which the app asks for (signed in). Kept in SNDN keys each for waiting and measured
 *      songs ('sq:N', 'sn:N'), so a day's writes stay well inside the free plan's 1,000.
 * Free plan. Deployed with the Cloudflare API (see README, "Web version"); a redeploy must keep the secret and the KV binding.
 */
/* 'web' is a marker the build moves to a version only after every test has passed on it (build-apk.yml), so a push
 * that fails its tests never reaches the web version. Until the marker exists, main is served as before. */
const APK = 'https://github.com/cypressreader/cyphonic/releases/latest/download/cyphonic.apk';
const RAW = 'https://raw.githubusercontent.com/cypressreader/cyphonic/web/www/', RAW_MAIN = 'https://raw.githubusercontent.com/cypressreader/cyphonic/main/www/';
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png', webp: 'image/webp',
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

/* 7.7: the words Gemini may tag a song's feel with, which the station builder and Tell Cyren also use */
const FEEL = ['chill', 'upbeat', 'happy', 'sad', 'melancholy', 'hopeful', 'romantic', 'sensual', 'angry', 'dark', 'dreamy', 'nostalgic', 'party', 'workout', 'focus', 'sleepy',
  'rainy-day', 'late-night', 'road-trip', 'summer', 'cozy', 'epic', 'heartbreak', 'empowering', 'spiritual', 'peaceful', 'gritty', 'euphoric', 'playful', 'tense'];
const VERS = ['original', 'live', 'cover', 'remix', 'sped_up', 'slowed', 'karaoke', 'instrumental', 'acoustic', 'demo'];
const ACTS = ['ban_here', 'ban_everywhere', 'more_artist', 'less_artist', 'more_genre', 'less_genre', 'more_feel', 'less_feel', 'more_topic', 'less_topic', 'add_artist', 'energy', 'new_music', 'range', 'era', 'wrong_recording'];
const SCHEMA = { type: 'object', additionalProperties: false, required: ['reply', 'actions', 'note', 'about_me'], properties: {
  reply: { type: 'string', description: 'One or two short, warm sentences to the listener saying what will change. Plain words.' },
  actions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['do', 'name', 'level'], properties: {
    do: { type: 'string', enum: ACTS },
    name: { type: 'string', description: 'The artist, or the genre word (e.g. "synth", "country", "metal"). Empty for energy, new_music, range, era.' },
    level: { type: 'integer', description: 'energy 1-5 (1 mellow, 5 upbeat); new_music 0-100 (0 only what they know, 100 all new); range 1-5 (1 stay close to the station, 5 wander); era: 0 any, 1960 (60s and earlier), 1970, 1980, 1990, 2000, 2010, 2020. 0 otherwise.' } } } },
  note: { type: 'string', description: "A portrait of what THIS station has become, rewritten in full, under 300 characters: its sound and mood now, what it leans toward and away from, in the present tense, as if describing the station to a friend (e.g. 'Hushed, echoing trip-hop and dream pop with big voices; calm, never pushy; less of the jangly indie'). Fold in what still holds from the old note. Never a log of the last request, never 'the listener said' or a single song's name." },
  about_me: { type: 'string', description: 'What holds on every station (e.g. "dislikes heavy autotune"), rewritten in full, under 300 characters. Keep the old one if nothing new.' } } };
const SYSTEM = `You help tune a personal music radio app called Cyren. The listener tells you, in their own words, why they liked or skipped a song, or how they want a station to change. You get the station (its seed artists and settings), recent songs with what the listener did, the song in question, your notes so far, and their words.
Answer with changes from the fixed list, only ones their words support:
- ban_here / ban_everywhere: never play an artist on this station / anywhere. Only when they clearly never want that artist.
- more_artist / less_artist: play an artist more or less on this station.
- more_genre / less_genre: lean toward or away from a style. name is one short word as music stores label genres (e.g. "synth", "punk", "country", "electronic", "acoustic", "metal", "rap", "jazz").
- more_feel / less_feel: lean toward or away from how songs feel. name is exactly one of: ${FEEL.join(', ')}.
- more_topic / less_topic: lean toward or away from what the lyrics are about. name is one lower-case word (e.g. "breakup", "drinking", "god", "money", "death", "love").
Songs may come with what Cyren heard in them: sound (a few words), feel, about (the lyrics), version. Use these to understand what they mean; never claim more than they say.
- add_artist: add an artist the station should also draw from (a real artist that fits what they asked for).
- energy, new_music, range, era: set a dial to level.
- wrong_recording: the recording that played was not the usual studio version of the song: a live take, a cover, a remix, a crowd, or people talking or an interview over it. Use it whenever their words say so (name empty, level 0); the song itself is fine, so change nothing about the artist. In reply, say that recording won't play again and the skip won't count against the song.
A skip or a dislike is often about the moment, not the artist: unless they say so, prefer less_artist over a ban. If their words are only about this one song, change nothing and say it's noted. Never invent facts about songs. Keep reply short and friendly; do not repeat the song or artist name more than once. Always rewrite note and about_me in full. In reply you speak as Cyren, the app; never call yourself Claude.`;

const DAY = 40, MONTH = 10, LIM = 3, PWMIN = 8;/* new passwords; older, shorter ones still sign in */
/* sign-in tries this running copy of the server has seen lately */
const TRY = new Map(), HOUR = 3600e3, TRIES = 8, SWAPS = 3;
const recent = (L, now) => (L || []).filter(t => now - t < HOUR);
/* the free plan allows 1,000 saves a day: a note that cannot be written never spoils an answer that is ready */
const note = p => p.then(() => true, () => false);
const b64 = u8 => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const ub64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const enc = new TextEncoder();
const today = () => new Date().toISOString().slice(0, 10);
const ukey = n => 'u:' + String(n || '').trim().toLowerCase();
async function hashPw(pw, salt) {
  const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return b64(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: ub64(salt), iterations: 20000 }, k, 256)));
}
/* safety7: the two keys live in the server's own settings, SIGN_KEY and PW_KEY (32 random bytes, written as mint() writes them). While a setting is missing or odd, the key in the
   storage is used, as before. */
const setKey = v => { try { const k = ub64(String(v || '').trim()); return k.length >= 32 ? k : null; } catch (e) { return null; } };
async function signKey(env) {
  const own = setKey(env.SIGN_KEY); if (own) return crypto.subtle.importKey('raw', own, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  let k = await env.CY.get('signkey');
  /* only before the first account: a storage that forgets for a moment must never get a new key, which would sign everyone out */
  if (!k && await env.CY.get('owner')) throw new Error('storage');
  if (!k) { k = b64(crypto.getRandomValues(new Uint8Array(32))); await env.CY.put('signkey', k); }
  return crypto.subtle.importKey('raw', ub64(k), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function mint(env, u, dev, x) {
  const body = b64(enc.encode(JSON.stringify(Object.assign({ u: u.n.toLowerCase(), d: dev, g: u.g || 0 }, x ? { x } : {}))));
  return body + '.' + b64(new Uint8Array(await crypto.subtle.sign('HMAC', await signKey(env), enc.encode(body))));
}
/* the person a token belongs to, or null: a bad signature, a changed password, a removed device or a person turned off. The reason is kept in WHY for the app.
   Trouble with the storage is not a no: it goes on as an error, and is answered "busy" */
const WHY = new WeakMap();
const sent = req => req.headers.get('x-cyren-token') || ((req.headers.get('cookie') || '').match(/(?:^|;\s*)cyt=([\w.-]+)/) || [])[1] || '';
async function who(req, env) {
  const no = w => { WHY.set(req, w); return null; };
  const [body, sig] = sent(req).split('.');
  if (!body || !sig || !env.CY) return no('none');
  const key = await signKey(env);
  let c; try { if (!await crypto.subtle.verify('HMAC', key, ub64(sig), enc.encode(body))) return no('bad'); c = JSON.parse(new TextDecoder().decode(ub64(body))); } catch (e) { return no('bad'); }
  const u = await env.CY.get(ukey(c.u), 'json');
  if (!u) return no('gone');
  if (u.off) return no('off');
  if ((u.g || 0) !== c.g) return no('pw');
  /* x: signed in on a day the list of devices could not be saved: good for three days, and written down as soon as it can be */
  if (!u.dev[c.d]) { if (!(c.x > Date.now()) || (u.gone || []).includes(c.d) || Object.keys(u.dev).length >= (u.lim || LIM)) return no('device'); u.dev[c.d] = { first: Date.now(), dn: 'A device', last: 0 }; }
  u.cur = c.d; return u;
}
const aes = k => crypto.subtle.importKey('raw', k.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
async function pwKey(env) {
  const own = setKey(env.PW_KEY); if (own) return aes(own);
  let k = await env.CY.get('pwkey');
  if (!k) { k = b64(crypto.getRandomValues(new Uint8Array(32))); await env.CY.put('pwkey', k); }
  return aes(ub64(k));
}
const open1 = async (key, e) => { const [iv, ct] = e.split('.'); return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ub64(iv) }, key, ub64(ct))); };
async function seal(env, pw) { const iv = crypto.getRandomValues(new Uint8Array(12));
  return b64(iv) + '.' + b64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await pwKey(env), enc.encode(pw)))); }
/* sealed before the key moved: opened with the old key */
async function unseal(env, e) { if (!e) return ''; try { return await open1(await pwKey(env), e); } catch (x) {}
  try { const k = setKey(env.PW_KEY) && await env.CY.get('pwkey'); return k ? await open1(await aes(ub64(k)), e) : ''; } catch (x) { return ''; } }
/* once both settings are there: every readable copy is sealed again with the new key, each checked before it is saved. A week after the last one the old keys leave the storage.
   Runs when the owner opens People; 'keys' says how far it is */
async function moveKeys(env, L) {
  const st = await env.CY.get('keys'); if (st === 'done' || !setKey(env.PW_KEY) || !setKey(env.SIGN_KEY)) return;
  const key = await pwKey(env); let left = 0;
  for (const u of L) { if (!u.e) continue; let ok = true; try { await open1(key, u.e); } catch (x) { ok = false; } if (ok) continue;
    const pw = await unseal(env, u.e); if (!pw) { left++; continue; } const e = await seal(env, pw); if (await unseal(env, e) !== pw) { left++; continue; } u.e = e; await save(env, u); }
  if (left) return;
  if (!st) await env.CY.put('keys', String(Date.now()));
  else if (Date.now() - st > 7 * 24 * HOUR) { await env.CY.delete('pwkey'); await env.CY.delete('signkey'); await env.CY.put('keys', 'done'); }
}
async function setPw(env, u, pw) { u.s = b64(crypto.getRandomValues(new Uint8Array(16))); u.h = await hashPw(pw, u.s); u.e = await seal(env, pw); }
const save = (env, u) => { const x = Object.assign({}, u); delete x.cur; return env.CY.put(ukey(u.n), JSON.stringify(x)); };
const pub = u => ({ n: u.n, owner: !!u.owner, off: !!u.off, lim: u.lim || LIM, dev: Object.entries(u.dev || {}).map(([id, d]) => Object.assign({ id }, d)),
  tries: (u.tries || []).slice(-5), sw: (u.sw || []).slice(-5), mo: u.use && u.use.m === today().slice(0, 7) ? u.use.mn : 0, last: Math.max(0, ...Object.values(u.dev || {}).map(d => d.last || 0)) });
/* the person's own password, asked again before something that matters; max wrong ones an hour. null when it is right, else the answer to send */
async function askPw(env, u, p, f, max) {
  const now = Date.now(), tk = f + ukey(u.n), kept = recent(u[f], now), seen = recent(TRY.get(tk), now);
  if (Math.max(kept.length, seen.length) >= max) return json({ error: 'wait' }, 429);
  if (TRY.size > 2000) TRY.clear();
  TRY.set(tk, seen.concat(now));
  if (await hashPw(String(p || ''), u.s) !== u.h) { u[f] = kept.concat(now); await note(save(env, u)); return json({ error: 'wrong' }, 403); }
  TRY.delete(tk); if (u[f]) { delete u[f]; await note(save(env, u)); }
  return null;
}
/* safety4: an account emptied by its person. 'er' says when, so a device that saved before then empties itself; 'e:<name>' is for apps from before, see sync and hist */
const EMPTY = at => JSON.stringify({ v: 1, stations: [], playlists: [], groups: [], pins: [], hist: [], recent: [], liked: {}, disliked: {}, tired: {}, skipped: {}, artists: {}, lastPlay: {}, banned: {}, stats: {}, gp: {}, gone: {}, er: at });
const okName = n => /^[\w.\- ]{2,30}$/.test(n || '');

async function acct(req, env) {
  if (!env.CY) return json({ error: 'off' }, 503);
  let b;
  try { b = JSON.parse((await req.text()).slice(0, 4000)); } catch (e) { return json({ error: 'bad' }, 400); }
  const op = b.op, dev = String(b.dev || '').slice(0, 40), dn = String(b.dn || 'A device').slice(0, 40), now = Date.now();
  const inn = (t, u) => { const o = { t, n: u.n, owner: !!u.owner }; return b.web ? cook(json({ ...o, ck: 1 }), t) : json(o); };
  if (op === 'status') return json({ owner: !!(await env.CY.get('owner')) });
  if (op === 'setup' || op === 'login') {
    const n = String(b.u || '').trim(), pw = String(b.p || '');
    if (!okName(n) || pw.length < (op === 'setup' ? PWMIN : 1) || !dev) return json({ error: op === 'setup' && okName(n) && dev ? 'short' : 'bad' }, 400);
    let u;
    if (op === 'setup') {
      if (await env.CY.get('owner')) return json({ error: 'taken' }, 409);
      u = { n, owner: true, lim: LIM, g: 0, dev: {}, made: now }; await setPw(env, u, pw);
    } else {
      /* Cloudflare's own free limit per address, when the binding RL is set up (see README, "Web version") */
      if (env.RL && !(await env.RL.limit({ key: req.headers.get('cf-connecting-ip') || 'none' }).catch(() => ({ success: true }))).success) return json({ error: 'wait' }, 429);
      u = await env.CY.get(ukey(n), 'json');
      if (!u) return json({ error: 'wrong' }, 401);
      /* a device already on the account has a count of its own */
      const f = u.dev[dev] ? 'fk' : 'fail', tk = f + ukey(n), kept = recent(u[f], now), seen = recent(TRY.get(tk), now);
      if (Math.max(kept.length, seen.length) >= TRIES) return json({ error: 'wait' }, 429);
      if (TRY.size > 2000) TRY.clear();
      TRY.set(tk, seen.concat(now));
      if (await hashPw(pw, u.s) !== u.h) { u[f] = kept.concat(now); await note(save(env, u)); return json({ error: 'wrong' }, 401); }
      TRY.delete(tk); delete u[f];
      if (u.off) return json({ error: 'off' }, 403);
      if (!u.dev[dev] && Object.keys(u.dev).length >= (u.lim || LIM)) {
        /* safety5: the right password and no place left: the devices, the one unused longest first, so the person can sign one out in this one's favor. Three swaps a day */
        const day = (u.sw || []).filter(x => now - x.ts < 24 * HOUR), id = String(b.swap || ''), out = id && u.dev[id];
        if (!out || day.length >= SWAPS) { u.tries = (u.tries || []).filter(t => !(t.dn === dn && now - t.ts < HOUR)).concat({ dn, ts: now }).slice(-10); await note(save(env, u));
          return json({ error: 'devices', lim: u.lim || LIM, dev: day.length >= SWAPS ? [] : Object.entries(u.dev).map(([id, d]) => ({ id, dn: d.dn, last: d.last || 0 })).sort((a, c) => a.last - c.last) }, 403); }
        delete u.dev[id]; u.gone = (u.gone || []).concat(id).slice(-20); u.gone = u.gone.filter(x => x !== dev);
        u.sw = (u.sw || []).concat({ dn, out: out.dn || 'A device', ts: now }).slice(-10); u.tries = (u.tries || []).filter(t => !(t.dn === dn && now - t.ts < HOUR));
        u.dev[dev] = { first: now, dn, last: now }; await save(env, u);
        return inn(await mint(env, u, dev, 0), u);
      }
    }
    const known = !!u.dev[dev];
    u.dev[dev] = Object.assign(u.dev[dev] || { first: now }, { dn, last: now });
    const kept = op === 'setup' ? await save(env, u).then(() => true) : await note(save(env, u));
    if (op === 'setup') { await signKey(env); await env.CY.put('owner', n.toLowerCase()); }
    return inn(await mint(env, u, dev, kept || known ? 0 : now + 72 * HOUR), u);
  }
  const me = await who(req, env);
  if (!me) return json({ error: 'signin', why: WHY.get(req) }, 401);
  if (op === 'me') {
    const d = me.dev[me.cur];
    if (now - (d.last || 0) > 6 * HOUR) { d.last = now; await note(save(env, me)); }
    const r = json({ n: me.n, owner: !!me.owner }); return b.web ? cook(r, sent(req)) : r;
  }
  if (op === 'out') { delete me.dev[me.cur]; me.gone = (me.gone || []).concat(me.cur).slice(-20); await save(env, me); const r = json({ ok: 1 }); return b.web ? cook(r) : r; }
  if (op === 'wipe') {
    const no = await askPw(env, me, b.p, 'we', TRIES); if (no) return no;
    const k = ukey(me.n).slice(2), cur = await env.CY.get('s:' + k), at = Math.max(now, cur ? +cur.slice(0, cur.indexOf('|')) + 1 : 0);
    await env.CY.put('e:' + k, String(at)); await env.CY.put('s:' + k, at + '|' + EMPTY(at)); await env.CY.delete('h:' + k); await env.CY.delete('sx:' + k);
    return json({ at });
  }
  if (!me.owner) return json({ error: 'owner' }, 403);
  /* no passwords here: 'show' gives one, and only for the owner's own password */
  const listAll = async () => { const r = await env.CY.list({ prefix: 'u:' }), all = [], full = [];
    for (const k of r.keys) { const u = await env.CY.get(k.name, 'json'); if (u) { full.push(u); all.push(Object.assign(pub(u), { kept: !!u.e })); } }
    if (op === 'list') await note(moveKeys(env, full));
    const m = +(await env.CY.get('m:' + today().slice(0, 7)) || 0);
    return json({ people: all.sort((a, c) => (c.owner - a.owner) || a.n.localeCompare(c.n)), spent: m, cap: MONTH, day: DAY, apk: APK }); };
  if (op === 'list') return listAll();
  const n = String(b.name || '').trim(), key = ukey(n);
  if (op === 'add') {
    const pw = String(b.pw || '');
    if (!okName(n)) return json({ error: 'name' }, 400);
    if (pw.length < PWMIN) return json({ error: 'short' }, 400);
    if (await env.CY.get(key)) return json({ error: 'exists' }, 409);
    const nu = { n, lim: LIM, g: 0, dev: {}, made: now }; await setPw(env, nu, pw);
    await env.CY.put(key, JSON.stringify(nu));
    return listAll();
  }
  if (op === 'show') { const no = await askPw(env, me, b.p, 'wf', 5); if (no) return no; const u = await env.CY.get(key, 'json'); return u ? json({ pw: await unseal(env, u.e) }) : json({ error: 'none' }, 404); }
  const u = await env.CY.get(key, 'json');
  if (!u) return json({ error: 'none' }, 404);
  const self = u.owner;
  if (op === 'pw') { const pw = String(b.pw || ''); if (pw.length < PWMIN) return json({ error: 'short' }, 400); await setPw(env, u, pw);
    if (!self) { u.g = (u.g || 0) + 1; u.dev = {}; } }
  /* a lost or stolen phone: every device signs in again (the owner keeps the one in hand) */
  else if (op === 'outall') { u.g = (u.g || 0) + 1; u.dev = self && u.dev[me.cur] ? { [me.cur]: u.dev[me.cur] } : {}; u.tries = []; }
  else if (op === 'rename') {
    const nn = String(b.to || '').trim();
    if (!okName(nn)) return json({ error: 'name' }, 400);
    if (ukey(nn) !== key && await env.CY.get(ukey(nn))) return json({ error: 'exists' }, 409);
    u.n = nn; if (!self) { u.g = (u.g || 0) + 1; u.dev = {}; }
    await env.CY.delete(key); await save(env, u);
    if (ukey(nn) !== key) for (const p of ['s:', 'h:', 'e:', 'sx:']) { const sv = await env.CY.get(p + key.slice(2)); if (sv) { await env.CY.put(p + ukey(nn).slice(2), sv); await env.CY.delete(p + key.slice(2)); } }
    if (self) await env.CY.put('owner', nn.toLowerCase());
    const res = await listAll(), o = await res.json();
    if (self) o.t = await mint(env, u, me.cur);
    return json(o);
  }
  else if (op === 'off' && !self) u.off = !!b.off;
  else if (op === 'lim') u.lim = Math.max(1, Math.min(10, Math.round(+b.lim) || LIM));
  else if (op === 'rmdev') { delete u.dev[String(b.dev || '')]; u.gone = (u.gone || []).concat(String(b.dev || '')).slice(-20); u.tries = []; }
  else if (op === 'del' && !self) { await env.CY.delete(key); await env.CY.delete('s:' + key.slice(2)); await env.CY.delete('h:' + key.slice(2)); await env.CY.delete('sx:' + key.slice(2)); await env.CY.delete('e:' + key.slice(2)); return listAll(); }
  else return json({ error: 'bad' }, 400);
  await save(env, u);
  if (self && op === 'outall') { const o = await (await listAll()).json(); o.t = await mint(env, u, me.cur); return json(o); }
  return listAll();
}

/* 6.5 "Describe a station": a listener describes the station they want; Claude asks at most two quick questions, then builds it */
const BUILD = { type: 'object', additionalProperties: false, required: ['done', 'ask', 'choices', 'station'], properties: {
  done: { type: 'boolean', description: 'true when the station is built; false to ask one question first.' },
  ask: { type: 'string', description: 'When done is false: one short, friendly question. Otherwise empty.' },
  choices: { type: 'array', items: { type: 'string' }, description: 'When done is false: 2 to 4 short tap-to-answer choices (a few words each). Otherwise empty.' },
  station: { type: 'object', additionalProperties: false, required: ['name', 'songs', 'artists', 'energy', 'new_music', 'range', 'era', 'more_genres', 'less_genres', 'feel', 'note'], properties: {
    name: { type: 'string', description: 'A short station name, 1 to 4 words, no word "radio" or "station".' },
    songs: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'artist'], properties: { title: { type: 'string' }, artist: { type: 'string' } } },
      description: 'Songs the station grows from (7.8): first every song the listener names, then 3 to 5 real, well-known songs that capture exactly the feel and sound they describe (not merely the artists\' biggest hits). Up to 6 in all. Exact titles and artists as music stores list them, with the listener\'s spelling corrected ("silver sun pickups" is Silversun Pickups).' },
    artists: { type: 'array', items: { type: 'string' }, description: '3 to 6 real, well-known artists that define the sound, most central first. Exact names as music stores list them.' },
    energy: { type: 'integer', description: '1 mellow to 5 upbeat; 3 if unsaid.' },
    new_music: { type: 'integer', description: '0 only well-known songs to 100 all discoveries; 30 if unsaid.' },
    range: { type: 'integer', description: '1 stay very close to these artists, 5 wander; 2 if unsaid.' },
    era: { type: 'integer', description: '0 any; or 1960 (60s and earlier), 1970, 1980, 1990, 2000, 2010, 2020.' },
    more_genres: { type: 'array', items: { type: 'string' }, description: 'Up to 3 one-word genre labels to lean toward, as music stores label genres.' },
    less_genres: { type: 'array', items: { type: 'string' }, description: 'Up to 3 one-word genre labels to avoid.' },
    feel: { type: 'array', items: { type: 'string', enum: FEEL }, description: 'Up to 3 words for how the songs should feel (a mood, a moment, a setting); empty if the description says nothing about it.' },
    note: { type: 'string', description: 'Under 300 characters: a portrait of the station in the present tense (its sound, mood, what it leans toward and away from), as if describing it to a friend.' } } } } };
const BSYS = `You build stations for a personal music radio app called Cyren. The listener describes the station they want. If the description is clear enough to pick artists and settings, build it now (done true). Only if something important is unclear (for example "workout music" with no hint of style), ask ONE short question with 2 to 4 tap-to-answer choices (done false). Never ask more than two questions in total: once there are two answers, always build. Fill unused fields with empty strings, empty lists, or 0. You speak as Cyren, the app; never call yourself Claude.`;

/* 6.9: on an iPhone the web version finds songs on Deezer (Apple's search sends an iPhone's browser to the Music app).
   Deezer's 30-second previews are signed for about 15 minutes, so a song keeps this address and is sent to a fresh one
   each time it plays. Previews are public, so no sign-in is asked (an <audio> element may not send it everywhere). */
async function dz(req, env, path, search) {
  if (!/^(search|search\/artist|search\/album|artist\/\d{1,15}\/(top|related|radio|albums)|album\/\d{1,15}|track\/\d{1,15})$/.test(path)) return new Response('Not found', { status: 404 });
  if (!await who(req, env)) return json({ error: 'signin' }, 401);
  /* Deezer says 'too many questions' in a normal-looking (200) answer: only a real answer is kept for a day, and the app hears 'busy' */
  const url = 'https://api.deezer.com/' + path + search, C = typeof caches === 'undefined' ? null : caches.default;
  let r = C && await C.match(url).catch(() => null), t;
  try { if (r) t = await r.text(); else { r = await fetch(url, { signal: AbortSignal.timeout(10000) }); t = await r.text();
    if (/^\s*\{\s*"error"/.test(t)) return json({ error: 'busy' }, /"code"\s*:\s*800\b/.test(t) ? 404 : 503);
    if (C && r.status === 200) await C.put(url, new Response(t, { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=86400' } })).catch(() => {}); } }
  catch (e) { return json({ error: 'busy' }, 502); }
  return new Response(t, { status: r.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}
async function dzp(id) {
  try {
    const r = await fetch('https://api.deezer.com/track/' + id, { cf: { cacheTtl: 300, cacheEverything: true }, signal: AbortSignal.timeout(8000) });
    const j = await r.json(), u = j && j.preview;
    if (u && /^https:\/\/[\w.-]+\.dzcdn\.net\//.test(u)) return new Response(null, { status: 302, headers: { location: u, 'cache-control': 'no-store' } });
    return new Response('Not found', { status: 404 });
  } catch (e) { return new Response('Busy', { status: 502 }); }
}
/* 6.8: a person's saved stations, kept with their account */
const SYNCMAX = 9e6;/* more than a phone can hold (about 5.2 million characters) */
/* the copy as the app sends it, {"base":B,"n":length of db,"db":{"v":1,...}}: beginning, length and end are checked and it is stored as it came. Reading and rewriting
   it took more computing than the free plan allows once the copy was large. Anything else is read in full, as before. */
function syncRaw(t) {
  const m = /^\{"base":(\d{1,15}),"n":(\d{1,8}),"db":(?=\{"v":1,)/.exec(t.slice(0, 80));
  if (!m || t.length !== m[0].length + +m[2] + 1 || !t.endsWith('}}')) return null;
  const db = t.slice(m[0].length, -1);
  return db.includes('"stations":[') ? { base: +m[1], db } : null;
}
async function sync(req, env) {
  const me = await who(req, env);
  if (!me) return json({ error: 'signin' }, 401);
  const k = 's:' + ukey(me.n).slice(2), cur = await env.CY.get(k), at = cur ? +cur.slice(0, cur.indexOf('|')) : 0;
  const now = () => cur ? new Response('{"at":' + at + ',"max":' + SYNCMAX + ',"db":' + cur.slice(cur.indexOf('|') + 1) + '}', { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }) : json({ at: 0, db: null });
  /* ?at=: "has anything changed since this?" is answered without sending the whole copy */
  const q = new URL(req.url).searchParams;
  /* the app could not read what it was sent: if that is really so, the copy is set aside (never deleted) and the app starts it again from its own */
  if (req.method === 'GET' && q.get('chk') && cur) { let ok = 0; try { ok = JSON.parse(cur.slice(cur.indexOf('|') + 1)).stations.length >= 0; } catch (e) {}
    if (!ok) { await env.CY.put('sx:' + k.slice(2), cur); await env.CY.delete(k); return json({ at: 0, db: null }); } }
  if (req.method === 'GET') return at && +q.get('at') === at ? json({ at, same: 1, max: SYNCMAX }) : now();
  const t = await req.text();
  if (t.length > SYNCMAX) return json({ error: 'big', max: SYNCMAX }, 413);
  let b = syncRaw(t);
  if (!b) { try { b = JSON.parse(t); } catch (e) { return json({ error: 'bad' }, 400); }
    if (!b || !b.db || b.db.v !== 1 || !Array.isArray(b.db.stations)) return json({ error: 'bad' }, 400);
    /* an app from before 'er' would bring back songs heard before everything was erased */
    const er = +await env.CY.get('e:' + k.slice(2)); if (er) { b.db.er = er; if (Array.isArray(b.db.hist)) b.db.hist = b.db.hist.filter(x => x && x.ts >= er); }
    b.db = JSON.stringify(b.db); }
  if ((+b.base || 0) !== at) { const r = now(); return new Response(r.body, { status: 409, headers: r.headers }); }
  const nat = Math.max(Date.now(), at + 1);
  await env.CY.put(k, nat + '|' + b.db);
  return json({ at: nat });
}
/* the whole listening history, apart from the copy above (which carries the newest 300 songs, as every version of the app
   expects): key 'h:<name>', short rows, sent about once a day. The same rule as sync: saved only on top of the copy it was
   joined with, so two devices never overwrite each other. */
async function hist(req, env, u) {
  const me = await who(req, env);
  if (!me) return json({ error: 'signin' }, 401);
  const k = 'h:' + ukey(me.n).slice(2), cur = await env.CY.get(k), at = cur ? +cur.slice(0, cur.indexOf('|')) : 0, q = +u.searchParams.get('at') || 0;
  const now = st => new Response('{"at":' + at + ',"h":' + (cur ? cur.slice(cur.indexOf('|') + 1) : '[]') + '}', { status: st, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  if (req.method === 'GET') return at && q === at ? json({ at, same: 1 }) : now(200);
  const t = await req.text();
  if (t.length > SYNCMAX) return json({ error: 'big' }, 413);
  let h, v; try { ({ h, v } = JSON.parse(t)); } catch (e) {}
  if (!Array.isArray(h)) return json({ error: 'bad' }, 400);
  if (q !== at) return now(409);
  if (!(v >= 2)) { const er = +await env.CY.get('e:' + k.slice(2)); if (er) h = h.filter(x => x && x[0] >= er); }
  const nat = Math.max(Date.now(), at + 1);
  await env.CY.put(k, nat + '|' + JSON.stringify(h));
  return json({ at: nat });
}
/* a GitHub Actions job's signed ID (OIDC): from GitHub, for Cyren, from this repository's nightly listen, not expired */
const b64u = x => Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((x.length + 3) % 4)), c => c.charCodeAt(0));
async function ghJob(req) {
  try {
    const t = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''), [h, p, sg] = t.split('.');
    if (!sg) return false;
    const hd = JSON.parse(new TextDecoder().decode(b64u(h))), pl = JSON.parse(new TextDecoder().decode(b64u(p)));
    if (hd.alg !== 'RS256' || pl.iss !== 'https://token.actions.githubusercontent.com' || pl.aud !== 'cyren-snd' || pl.repository !== 'cypressreader/cyphonic'
      || !/^cypressreader\/cyphonic\/\.github\/workflows\/sound-nightly\.yml@refs\/heads\/(main|claude\/[\w.-]+)$/.test(pl.job_workflow_ref || '') || !(pl.exp * 1000 > Date.now())) return false;
    const ks = await (await fetch('https://token.actions.githubusercontent.com/.well-known/jwks', { cf: { cacheTtl: 3600, cacheEverything: true } })).json();
    const jwk = (ks.keys || []).find(k => k.kid === hd.kid);
    if (!jwk) return false;
    const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(sg), new TextEncoder().encode(h + '.' + p));
  } catch (e) { return false; }
}
const SNDN = 8, sndSh = k => { let h = 0; for (const c of k) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % SNDN; };
const sndOk = x => typeof x === 'string' && x.length > 0 && x.length <= 200;
async function snd(req, env, sub, u) {
  if (sub === 'queue' || sub === 'put' || sub === 'feel') {
    if (!await ghJob(req)) return json({ error: 'no' }, 403);
    if (sub === 'feel') return feel(req, env, u);
    if (sub === 'queue') {
      const s = [], back = [];
      for (let i = 0; i < SNDN; i++) {
        const v = await env.CY.get('sq:' + i, 'json'); if (v) s.push(...Object.values(v));
        /* 7.7: songs heard before Gemini joined (or when it was busy) get their feel on a later night, three tries at most */
        const h = await env.CY.get('sn:' + i, 'json') || {};
        /* 8.0: and songs heard before the styles were kept get those (two tries); `need` says which: f feel, s styles */
        for (const [k, x] of Object.entries(h)) { if (!x || typeof x !== 'object' || !x.t) continue;
          /* 20 Dec review (C4): and songs heard before singing-or-instrumental was kept get that (two tries): v */
          const f = !x.fl && (x.ft || 0) < 3, y = !x.sy && (x.st || 0) < 2, z = x.vo == null && (x.vt || 0) < 2;
          if ((f && back.length < 300) || ((y || z) && back.length < 700)) back.push({ k, t: x.t, a: x.a, fl: 1, ft: x.ft || 0, st: x.st || 0, vt: x.vt || 0, need: (f ? 'f' : '') + (y ? 's' : '') + (z ? 'v' : '') }); }
      }
      s.sort((a, b) => (a.ts || 0) - (b.ts || 0));
      return json({ s: s.concat(back) });
    }
    if (req.method !== 'POST') return json({ error: 'no' }, 405);
    const b = (await req.json().catch(() => ({}))) || {}, r = b.r || {}, by = {}, fl = {};
    for (const [k, v] of Object.entries(r)) if (sndOk(k)) (by[sndSh(k)] = by[sndSh(k)] || {})[k] = v && typeof v === 'object' ? v : 0;
    /* a song that could not be heard tonight stays on the list, counted, for another try */
    for (const k of (Array.isArray(b.f) ? b.f : []).filter(sndOk)) { (fl[sndSh(k)] = fl[sndSh(k)] || []).push(k); by[sndSh(k)] = by[sndSh(k)] || {}; }
    for (const i of Object.keys(by)) {
      const sn = (await env.CY.get('sn:' + i, 'json')) || {}, sq = (await env.CY.get('sq:' + i, 'json')) || {};
      for (const [k, v] of Object.entries(by[i])) { if (v && sq[k] && !v.t) { v.t = sq[k].t; v.a = sq[k].a; } if (v && sn[k] && typeof sn[k] === 'object') Object.assign(sn[k], v); else if (v || !(k in sn)) sn[k] = v; delete sq[k]; }
      for (const k of fl[i] || []) if (sq[k]) sq[k].n = (sq[k].n || 0) + 1;
      if (Object.keys(by[i]).length) await env.CY.put('sn:' + i, JSON.stringify(sn));
      if (Object.keys(sq).length) await env.CY.put('sq:' + i, JSON.stringify(sq)); else await env.CY.delete('sq:' + i);
    }
    return json({ ok: Object.keys(r).length });
  }
  if (!await who(req, env)) return json({ error: 'signin' }, 401);
  if (sub === 'want') {
    if (req.method !== 'POST') return json({ error: 'no' }, 405);
    const list = ((((await req.json().catch(() => ({}))) || {}).s) || []).slice(0, 80).filter(x => x && sndOk(x.k) && sndOk(x.t) && sndOk(x.a)), by = {};
    for (const x of list) (by[sndSh(x.k)] = by[sndSh(x.k)] || []).push(x);
    let n = 0;
    for (const i of Object.keys(by)) {
      const sn = (await env.CY.get('sn:' + i, 'json')) || {}, sq = (await env.CY.get('sq:' + i, 'json')) || {};
      let add = 0;
      let fix = 0;
      for (const x of by[i]) {
        if (!(x.k in sn) && !sq[x.k] && Object.keys(sq).length < 600) { sq[x.k] = { k: x.k, t: x.t, a: x.a, ts: Date.now() }; add++; }
        else if (sn[x.k] && typeof sn[x.k] === 'object' && !sn[x.k].t) { sn[x.k].t = x.t; sn[x.k].a = x.a; fix++; }  /* 7.7: heard before names were kept: Gemini can now be asked */
      }
      if (add) { await env.CY.put('sq:' + i, JSON.stringify(sq)); n += add; }
      if (fix) await env.CY.put('sn:' + i, JSON.stringify(sn));
    }
    return json({ ok: n });
  }
  const keys = (u.searchParams.get('k') || '').split('\n').filter(sndOk).slice(0, 120), by = {}, out = {};
  for (const k of keys) (by[sndSh(k)] = by[sndSh(k)] || []).push(k);
  for (const i of Object.keys(by)) { const sn = (await env.CY.get('sn:' + i, { type: 'json', cacheTtl: 300 })) || {}; for (const k of by[i]) if (k in sn) out[k] = sn[k]; }
  return json({ r: out });
}
/* 20 Dec review S3: one small shared list of YouTube uploads per song. Listeners report an upload as the wrong recording (two different people retire it
   for everyone) and the upload a song played to the end from is remembered as proven. Only a song key and a video id are kept, plus a short scrambled
   mark of who reported, so one person counts once. GET ?k=<keys, one per line> -> {r:{key:{no:[ids],ok:id}}}; POST {k,id,v:'no'|'ok'}. 30 writes a day each. */
/* 25 Dec: proven takes two people's votes, or one and an exact match with the record company's upload (x, said by the app); one 'wrong' takes one vote away. Up to 3 uploads
   a song are weighed. YTV: raise it when the app's choosing rules change a lot, and the list starts fresh. The answer looks the same to every app version */
const YTV = 2, ytvBest = e => Object.keys(e.o || {}).map(id => [id, e.o[id].length + ((e.x || {})[id] ? 1 : 0) - ((e.n || {})[id] || []).length]).filter(x => x[1] >= 2).sort((a, b) => b[1] - a[1])[0];
const ytvId = x => typeof x === 'string' && /^[\w-]{11}$/.test(x);
async function ytv(req, env, u) {
  const me = await who(req, env);
  if (!me) return json({ error: 'signin' }, 401);
  if (req.method === 'GET') {
    const keys = (u.searchParams.get('k') || '').split('\n').filter(sndOk).slice(0, 40), by = {}, out = {};
    for (const k of keys) (by[sndSh(k)] = by[sndSh(k)] || []).push(k);
    for (const i of Object.keys(by)) { const yv = (await env.CY.get('yv' + YTV + ':' + i, { type: 'json', cacheTtl: 300 })) || {};
      for (const k of by[i]) { const e = yv[k]; if (e) out[k] = { no: Object.keys(e.n || {}).filter(id => e.n[id].length >= 2), ok: (ytvBest(e) || [''])[0] }; } }
    return json({ r: out });
  }
  if (req.method !== 'POST') return json({ error: 'no' }, 405);
  const b = (await req.json().catch(() => ({}))) || {};
  if (!sndOk(b.k) || !ytvId(b.id) || (b.v !== 'no' && b.v !== 'ok')) return json({ error: 'bad' }, 400);
  const day = 'yw:' + ukey(me.n).slice(2) + ':' + today(), n = +(await env.CY.get(day) || 0);
  if (n >= 30) return json({ error: 'day' }, 429);
  const tag = b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('ytv|' + ukey(me.n))))).slice(0, 8);
  const sk = 'yv' + YTV + ':' + sndSh(b.k), yv = (await env.CY.get(sk, 'json')) || {}, e = yv[b.k] = yv[b.k] || {};
  if (b.v === 'no') { e.n = e.n || {}; const L = e.n[b.id] = e.n[b.id] || []; if (L.includes(tag)) return json({ ok: 1 }); L.push(tag); if (e.o && e.o[b.id]) { e.o[b.id] = e.o[b.id].filter(x => x !== tag); if (!e.o[b.id].length) delete e.o[b.id]; }
    const ids = Object.keys(e.n); if (ids.length > 8) delete e.n[ids[0]]; }
  else { const N = e.n && e.n[b.id], x = b.x === 1; if (N && N.length >= 2) return json({ ok: 1 }); e.o = e.o || {}; const L = e.o[b.id] || [];
    if (L.includes(tag) && (!x || e.x && e.x[b.id]) || L.length >= 5) return json({ ok: 1 });
    if (!e.o[b.id]) { const ids = Object.keys(e.o); if (ids.length >= 3) { const w = ids.sort((p, q) => e.o[p].length - e.o[q].length)[0]; if (e.o[w].length > 1) return json({ ok: 1 }); delete e.o[w]; if (e.x) delete e.x[w]; } }
    if (N) { e.n[b.id] = N.filter(t => t !== tag); if (!e.n[b.id].length) delete e.n[b.id]; }
    if (!L.includes(tag)) L.push(tag); e.o[b.id] = L; if (x) (e.x = e.x || {})[b.id] = 1; }
  await env.CY.put(sk, JSON.stringify(yv)); await env.CY.put(day, String(n + 1), { expirationTtl: 172800 });
  return json({ ok: 1 });
}
/* 7.7: Gemini listens to a clip the nightly job sends (it holds no key; Cyren's server does): how the song feels, a few
   words describing it, what it is about, and whether it is the original recording or a live take, cover, remix... */
const GSCH = { type: 'OBJECT', required: ['feel', 'version', 'desc', 'about'], properties: {
  feel: { type: 'ARRAY', items: { type: 'STRING', enum: FEEL }, description: '1 to 4 words for how this song feels.' },
  version: { type: 'STRING', enum: VERS, description: 'original: the artist\'s own studio recording. live: recorded at a concert (crowd, room sound). cover: someone else performing another artist\'s song. remix, sped_up, slowed, karaoke (backing track for singing along), instrumental (no vocals, of a song that has them), acoustic (stripped-down version), demo.' },
  desc: { type: 'STRING', description: 'Under 50 characters, lower case, no song or artist name: what it sounds like, e.g. "slow, hopeful piano ballad".' },
  about: { type: 'STRING', description: 'What the lyrics are about in 2 to 5 lower-case words, or empty if there are no clear words in the clip.' } } };
async function feel(req, env, u) {
  if (!env.GEMINI_API_KEY) return json({ error: 'nokey' }, 503);
  /* 7.8: the clip comes as its base64 text alone, the song's names in the address, and is handed to Google as it came: reading
     and rewriting a megabyte of JSON cost 25-70 ms of computing a song against the free plan's 10, and Cloudflare began
     refusing the nightly listen (error 1102, 18 Dec). The old JSON form is still taken. */
  let b;
  if (/json/.test(req.headers.get('content-type') || '')) { b = await req.json().catch(() => null); if (b && typeof b.audio !== 'string') b = null; }
  else { const q = u.searchParams; b = { t: q.get('t') || '', a: q.get('a') || '', mime: q.get('mime') || '', m: q.get('m') || '', audio: await req.arrayBuffer().catch(() => null) }; }
  const size = b && b.audio ? (typeof b.audio === 'string' ? b.audio.length : b.audio.byteLength) : 0;
  if (!b || !sndOk(b.t) || !sndOk(b.a) || !size || size > 3e6 || !/^audio\/(mp4|mpeg|aac)$/.test(b.mime || '')) return json({ error: 'bad' }, 400);
  const say = `This is a 30-second preview of "${b.t}" by ${b.a}, from a music store. Listen to it and describe the recording you hear.`;
  /* 7.7: Google's newer flash models hear best but are often busy (503); try them in turn, then the light one.
     The light model is not trusted on 'version' (trial runs: it called originals covers). */
  const OK = ['gemini-flash-latest', 'gemini-3-flash-preview', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3.1-flash-lite'];
  const list = OK.includes(b.m) ? [b.m] : env.GEMINI_MODEL ? [env.GEMINI_MODEL] : ['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3-flash-preview', 'gemini-3.1-flash-lite'];
  /* the request to Google, put together around the clip without reading it (a Blob joins the parts natively, and can be sent again to the next model) */
  const gb = new Blob(['{"contents":[{"role":"user","parts":[{"inline_data":{"mime_type":' + JSON.stringify(b.mime) + ',"data":"', b.audio,
    '"}},{"text":' + JSON.stringify(say) + '}]}],"generationConfig":' + JSON.stringify({ responseMimeType: 'application/json', responseSchema: GSCH, temperature: 0.2 }) + '}']), body = () => gb;
  let r, m, why = '';
  for (m of list) {
    try {
      r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + m + ':generateContent', { method: 'POST', signal: AbortSignal.timeout(25000),
        headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY.trim() },
        body: body() });
    } catch (e) { r = null; continue; }
    if (r.ok) break;
    why = await r.text().catch(() => '');
    if (![429, 500, 503, 404].includes(r.status)) break;
  }
  if (!r) return json({ error: 'busy' }, 502);
  if (!r.ok) return json({ error: 'gemini', status: r.status, why: (why.match(/"message":\s*"([^"]{0,140})/) || [])[1] || '' }, r.status === 429 ? 429 : 502);
  try {
    const j = await r.json(), x = JSON.parse(j.candidates[0].content.parts.map(p => p.text || '').join(''));
    return json({ fl: (x.feel || []).filter(w => FEEL.includes(w)).slice(0, 4), v: VERS.includes(x.version) && !/lite/.test(m) ? x.version : 'original', m,
      d: String(x.desc || '').slice(0, 60), ab: String(x.about || '').slice(0, 50) });
  } catch (e) { return json({ error: 'odd', why: String(e).slice(0, 100) }, 502); }
}
/* web2: the web version's sign-in is kept by a cookie the server sets (a page that asks for it says web); the Android app sends its own header */
const cook = (r, t) => { r.headers.append('set-cookie', 'cyt=' + (t || '') + '; Path=/Cyren; Max-Age=' + (t ? 31536000 : 0) + '; Secure; SameSite=Lax'); return r; };
function json(o, status) { return new Response(JSON.stringify(o), { status: status || 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }); }

/* 20 Dec review (P5, C1): a written brief for a station, made once per starting artist or song and kept for every listener. The app treats it as a lean,
   never as an order: songs are used only when Apple confirms them, and a listener's own thumbs always win. */
const STR = { type: 'string' }, LIST = { type: 'array', items: STR };
const BRIEF = { type: 'object', additionalProperties: false, required: ['say', 'periods', 'peers', 'roots', 'heirs', 'essentials', 'feel', 'dont'], properties: {
  say: { type: 'string', description: 'Two short plain sentences, under 200 characters in all: what this station is and what a listener will hear. No hype.' },
  periods: { type: 'array', description: 'For an artist: 1 to 3 periods of their work in order (early, classic, late). For a song: the one period it belongs to.', items: { type: 'object', additionalProperties: false, required: ['name', 'y0', 'y1', 'albums'],
    properties: { name: { type: 'string', enum: ['early', 'classic', 'late'] }, y0: { type: 'integer' }, y1: { type: 'integer' }, albums: LIST } } },
  peers: { type: 'array', description: '8 to 12 true peers a fan would expect beside this artist.', items: { type: 'object', additionalProperties: false, required: ['a', 'why'],
    properties: { a: STR, why: { type: 'string', description: 'Under 40 characters, a fact: "Label mate on Sub Pop", "Same Bristol scene", "Shared producer Nigel Godrich", "Toured together in 1994".' } } } },
  roots: { type: 'array', items: STR, description: 'Up to 4 earlier artists who shaped this one.' },
  heirs: { type: 'array', items: STR, description: 'Up to 4 later artists this one shaped.' },
  essentials: { type: 'array', description: '12 songs that belong at the heart of this station: the artist\'s own best-known songs and the songs by peers a fan would name first.', items: { type: 'object', additionalProperties: false, required: ['t', 'a'], properties: { t: STR, a: STR } } },
  feel: { type: 'array', items: { type: 'string', enum: FEEL }, description: '3 to 5 words for how the station feels.' },
  dont: { type: 'array', items: STR, description: '3 to 5 artists or styles that a service might suggest here but a fan would say do not belong.' } } };
/* what an answer cost is written down after it is made; on a day nothing more can be saved, this copy of the server counts instead, so the daily limit holds */
const OWED = new Map();
async function spent(env, me, use, mk, cost) {
  use.d++; use.mn++; me.use = use;
  if (!await note(save(env, me))) OWED.set(me.n + use.day, (OWED.get(me.n + use.day) || 0) + 1);
  await note((async () => env.CY.put(mk, String(+(await env.CY.get(mk) || 0) + cost)))());
}
const BRSYS = `You are the music editor of a personal radio app called Cyren. You write a short brief for a station that starts from one artist or one song. Work from the facts given and from what is well established; when unsure, leave a list shorter instead of guessing. Name only real artists and real songs, spelled as music stores spell them.`;
async function brief(req, env) {
  const me = await who(req, env);
  if (!me) return json({ error: 'signin' }, 401);
  let b;
  try { b = JSON.parse((await req.text()).slice(0, 6000)); } catch (e) { return json({ error: 'bad' }, 400); }
  const a = String(b.a || '').slice(0, 100).trim(), t = b.kind === 'song' ? String(b.t || '').slice(0, 120).trim() : '';
  if (!a) return json({ error: 'bad' }, 400);
  const key = 'br:' + (a + '|' + t).toLowerCase().replace(/\s+/g, ' ').slice(0, 200);
  if (env.CY) { const hit = await env.CY.get(key); if (hit) return new Response(hit, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }); }
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'off' }, 503);
  const d = today(), mk = 'm:' + d.slice(0, 7), use = me.use && me.use.m === d.slice(0, 7) ? me.use : { m: d.slice(0, 7), mn: 0 };
  if (use.day !== d) { use.day = d; use.d = 0; }
  if (use.d + (OWED.get(me.n + d) || 0) >= DAY) return json({ error: 'day', day: DAY }, 429);
  if (+(await env.CY.get(mk) || 0) >= MONTH) return json({ error: 'month' }, 429);
  let r;
  try {
    r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: AbortSignal.timeout(40000),
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2026-10-21', 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 1800, system: BRSYS,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: BRIEF } },
        messages: [{ role: 'user', content: `The station starts from ${t ? 'the song "' + t + '" by ' + a : 'the artist ' + a}.\n\nFacts on file:\n${String(b.facts || 'none').slice(0, 3000)}` }] })
    });
  } catch (e) { return json({ error: 'busy' }, 502); }
  if (!r.ok) return json({ error: 'busy', status: r.status }, 502);
  const m = await r.json();
  { const u = m.usage || {}, cost = ((u.input_tokens || 0) * 0.10 + (u.output_tokens || 0) * 0.50) / 1e6;
    await spent(env, me, use, mk, cost); }
  if (m.stop_reason === 'refusal') return json({ error: 'none' }, 404);
  const x = (m.content || []).find(c => c.type === 'text');
  let o; try { o = JSON.parse(x.text); } catch (e) { return json({ error: 'busy' }, 502); }
  if (!o || !o.say) return json({ error: 'none' }, 404);
  const out = JSON.stringify(o);
  await note(env.CY.put(key, out, { expirationTtl: 180 * 86400 }));
  return new Response(out, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

async function ask(req, env) {
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'off' }, 503);
  const me = await who(req, env);
  if (!me) return json({ error: 'signin' }, 401);
  const d = today(), mk = 'm:' + d.slice(0, 7), use = me.use && me.use.m === d.slice(0, 7) ? me.use : { m: d.slice(0, 7), mn: 0 };
  if (use.day !== d) { use.day = d; use.d = 0; }
  if (use.d + (OWED.get(me.n + d) || 0) >= DAY) return json({ error: 'day', day: DAY }, 429);
  if (+(await env.CY.get(mk) || 0) >= MONTH) return json({ error: 'month' }, 429);
  let b;
  try { b = JSON.parse((await req.text()).slice(0, 16000)); } catch (e) { return json({ error: 'bad' }, 400); }
  const say = String(b.say || '').slice(0, 600).trim(), build = b.mode === 'build';
  if (!say) return json({ error: 'bad' }, 400);
  const ctx = JSON.stringify(b.ctx || {}).slice(0, 12000);
  const qa = (Array.isArray(b.qa) ? b.qa : []).slice(0, 2).map(x => `Q: ${String(x.q || '').slice(0, 200)}\nA: ${String(x.a || '').slice(0, 200)}`).join('\n');
  let r;
  try {
    r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: AbortSignal.timeout(40000),
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2026-10-21', 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 1500, system: build ? BSYS : SYSTEM,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: build ? BUILD : SCHEMA } },
        messages: [{ role: 'user', content: build ? `What the listener knows they like:\n${ctx}\n\nThe station they want:\n${say}${qa ? '\n\nYour questions so far and their answers:\n' + qa : ''}`
          : `The station and what happened:\n${ctx}\n\nThe listener says:\n${say}` }] })
    });
  } catch (e) { return json({ error: 'busy' }, 502); }
  if (!r.ok) { const e = (await r.text()).slice(0, 300); return json({ error: r.status === 401 || r.status === 403 ? 'key' : /credit/i.test(e) ? 'credit' : 'busy', status: r.status, why: e }, 502); }
  const m = await r.json();
  { const t = m.usage || {}, cost = ((t.input_tokens || 0) * 0.10 + (t.output_tokens || 0) * 0.50) / 1e6;
    await spent(env, me, use, mk, cost); }
  if (m.stop_reason === 'refusal') return json(build ? { done: false, refused: 1 } : { reply: 'Cyren can’t help with that one.', actions: [], note: '', about_me: '', keep: 1 });
  const t = (m.content || []).find(c => c.type === 'text');
  try { return json(JSON.parse(t.text)); } catch (e) { return json({ error: 'busy' }, 502); }
}

const GATE = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Cyren</title>
<meta name="theme-color" content="#111315"><link rel="manifest" href="manifest.webmanifest"><link rel="apple-touch-icon" href="apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><meta name="apple-mobile-web-app-title" content="Cyren">
<style>:root{color-scheme:dark}body{margin:0;background:#111315;color:#fff;font:17px/1.5 system-ui,-apple-system,sans-serif}main{max-width:420px;margin:0 auto;padding:calc(48px + env(safe-area-inset-top)) 24px 40px}
img{width:56px;height:56px}h1{font-size:30px;margin:12px 0 6px}p{color:#a7a7a7;margin:0}label{display:block;margin:18px 0 6px;font-weight:600}
input{width:100%;height:50px;border-radius:16px;border:1.5px solid #25292b;background:#1b1e20;color:#fff;padding:0 14px;font-size:17px;box-sizing:border-box}input:focus{border-color:#4DE6A6;outline:none}
#k{margin-top:16px;padding:12px 14px;border-radius:14px;background:#1b1e20;color:#fff}
#w ul{list-style:none;margin:24px 0 0;padding:0;border:1.5px solid #25292b;border-radius:16px;background:#1b1e20}#w li{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:72px;padding:10px 14px 10px 16px;box-sizing:border-box}#w li+li{border-top:1px solid #33383a}#w b{display:block;font-weight:600;overflow-wrap:anywhere}#w small{display:block;color:#a7a7a7;font-size:14px}#w small.lg{color:#4DE6A6}#w p{color:#fff}#w p.er{color:#ff8a80;margin-top:14px}
#w button{margin:0;width:auto;min-height:46px;padding:0 18px;background:#33383a;color:#fff;font-size:16px;flex:none}#w button.can{display:block;margin:12px auto 0;background:none;color:#a7a7a7}
button{margin-top:24px;width:100%;min-height:50px;border-radius:99px;border:0;background:#4DE6A6;color:#0b1a14;font-weight:700;font-size:17px}button:disabled{opacity:.6}#i{margin-top:16px;padding:12px 14px;border-radius:14px;background:#1b1e20;color:#ddd}#e{color:#ff8a80;min-height:1.5em;margin-top:14px}#v{font-size:15px;text-align:center}</style></head>
<body><main><img src="logo-1.webp" alt=""><h1 id="h">Cyren</h1><p id="s">Free radio that learns what you like.</p><p id="k" hidden></p><p id="i" hidden>On iPhone, sign in here first. Then tap Share and Add to Home Screen: on a recent iPhone, Cyren opens there already signed in.</p>
<form id="f" novalidate><label for="u">Username</label><input id="u" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="30">
<label for="p">Password</label><input id="p" type="password" autocomplete="current-password" maxlength="100"><button id="b" type="submit">Sign in</button><p id="e" role="alert"></p><p id="v">Cyren is by invitation. Ask the person who sent it to you. Whoever gave you your password can see it.</p></form><div id="w" hidden></div></main>
<script>
const K='cyphonic.v1';let db={};try{const w=localStorage.getItem(K);try{db=JSON.parse(w||'{}')||{}}catch(x){localStorage.setItem(K+'.bad',w);k.textContent='Your saved data on this device couldn’t be read. Sign in to load your account’s copy.';k.hidden=false}}catch(x){}
/* a link someone sent: only its kind is read, never a name in it; it opens after signing in */
{const t={'#pl=':'a playlist','#st=':'a station','#bl=':'an invitation to blend tastes','#lt=':'an invitation to listen together'}[location.hash.slice(0,4)];if(t){k.textContent='Someone sent you '+t+'. Sign in to open it.';k.hidden=false}}
let dk='';try{dk=localStorage.getItem('cyphonic.dev')||''}catch(x){}const dev=db.dev||dk||(crypto.randomUUID?crypto.randomUUID():Math.random().toString(36).slice(2)+Date.now().toString(36));
const ua=navigator.userAgent,dn=/iPhone/.test(ua)?'iPhone':/iPad/.test(ua)?'iPad':/Android/.test(ua)?'Android phone':/Mac/.test(ua)?'Mac':/Windows/.test(ua)?'Windows computer':'A device';
const post=(b,t)=>fetch('api/acct',{method:'POST',headers:Object.assign({'Content-Type':'application/json'},t?{'X-Cyren-Token':t}:{}),body:JSON.stringify(b)}).then(async r=>({s:r.status,d:await r.json().catch(()=>({}))}),()=>({s:0,d:{}}));
let mode='login';post({op:'status'}).then(r=>{if(r.s===200&&r.d.owner===false){mode='setup';h.textContent='Set up Cyren';s.textContent='Choose your own username and password. You’ll be the owner.';v.hidden=true;b.textContent='Create my account';p.autocomplete='new-password'}});
if(/iPhone|iPad/.test(ua)&&!navigator.standalone)i.hidden=false;
/* web2: a good sign-in still kept on this device is tried first (once), and the form shows only when it is refused or nobody answers */
{let t0='';try{t0=sessionStorage.getItem('cyt.try')?'':String(db.tok||'')}catch(x){}if(t0.includes('.')){f.hidden=true;const i0=i.hidden;i.hidden=true;const was=s.textContent;s.textContent='Signing you in…';
 const back=()=>{f.hidden=false;i.hidden=i0;s.textContent=was;u.focus()},tm=setTimeout(back,8000);
 post({op:'me',web:1},t0).then(r=>{clearTimeout(tm);if(r.s!==200){back();return}try{sessionStorage.setItem('cyt.try','1')}catch(x){}location.reload()})}else try{sessionStorage.removeItem('cyt.try')}catch(x){}}
setTimeout(()=>{if(!document.activeElement||document.activeElement===document.body)u.focus()},50);
const E=(t,x,c)=>{const n=document.createElement(t);if(x)n.textContent=x;if(c)n.className=c;return n},ago=t=>'Last used '+(t?new Date(t).toLocaleDateString([],{month:'short',day:'numeric'}):'never');
let L=null;function swap(d,er){L=d;f.hidden=!!d;w.hidden=!d;w.replaceChildren();s.hidden=!!d;h.textContent=d?'You’re on '+d.dev.length+(d.dev.length===1?' device':' devices'):'Cyren';if(!d)return;
 const ul=E('ul');d.dev.forEach((v,n)=>{const li=E('li'),sp=E('span'),bt=E('button','Sign out');sp.append(E('b',v.dn||'A device'),E('small',ago(v.last)));if(!n&&d.dev.length>1)sp.append(E('small','Unused the longest','lg'));bt.setAttribute('aria-label','Sign out '+(v.dn||'A device')+', '+ago(v.last).toLowerCase());bt.onclick=()=>{w.querySelectorAll('button').forEach(x=>x.disabled=true);go(v.id)};li.append(sp,bt);ul.append(li)});
 const c=E('button','Cancel','can'),m=E('p',er||'','er');m.setAttribute('role','alert');c.onclick=()=>{swap();p.focus()};w.append(E('p','Pick one to sign out, and this device takes its place.'),ul,m,c);ul.querySelector('button').focus()}
f.onsubmit=ev=>{ev.preventDefault();go('')};
async function go(sw){if(!u.value.trim()||!p.value){e.textContent='Type your username and password.';return}
 b.disabled=true;e.textContent='';const r=await post(Object.assign({op:mode,u:u.value.trim(),p:p.value,dev,dn,web:1},sw?{swap:sw}:{}));b.disabled=false;
 if(r.s===200&&r.d.t){let cur={};try{cur=JSON.parse(localStorage.getItem(K)||'{}')||{}}catch(x){}
  if(!cur.v)cur.v=1;Object.assign(cur,{tok:r.d.t,me:r.d.n,own:!!r.d.owner,tokAt:Date.now(),dev});localStorage.setItem(K,JSON.stringify(cur));
  location.reload();return}
 const x=r.d.error;if(x==='devices'&&(r.d.dev||[]).length){swap(r.d);return}if(L&&r.s===0){swap(L,'Can’t reach Cyren. Check your internet.');return}if(L)swap();
 e.textContent=x==='devices'&&r.d.dev?'This account is already on '+r.d.lim+' devices, and 3 were swapped today. Try again tomorrow, or ask the owner to make room.':x==='devices'?'This account is already on '+r.d.lim+' devices. Ask the owner to make room.':x==='wrong'?'That username or password isn’t right.':x==='off'?'This account is turned off. Ask the owner.':x==='wait'?'Too many tries. Wait an hour and try again.':x==='short'?'Use at least 8 characters for the password.':x==='full'?'Cyren is busy until tomorrow. Try again then.':r.s===0?'Can’t reach Cyren. Check your internet.':'Something went wrong. Try again.'}
</script></body></html>`;

const BUSY = GATE.replace(/<form[\s\S]*<\/script>/, '</main>').replace(/<p id="[ki]"[\s\S]*?<\/p>/g, '').replace('Cyren</h1>', 'Cyren is busy</h1>').replace('Free radio that learns what you like.', 'Try again in a minute. You are still signed in.');
/* 6.7's relay did not work: Apple turns away requests from Cloudflare's servers (search 429, lookup 403). The browser asks
   Apple itself, as before 6.7; this only sends a 6.7 page there. */
async function apple(req, env, path, search) {
  if (!/^(search|lookup|[a-z]{2}\/rss\/topsongs\/[\w=\/]+)$/.test(path)) return new Response('Not found', { status: 404 });
  return new Response(null, { status: 307, headers: { location: 'https://itunes.apple.com/' + path + search, 'cache-control': 'no-store' } });
}

/* 11.7: a playlist's or an album's public page, for the web version (the app asks for it itself). The address is built here from the service and the id, nothing else is fetched */
async function plist(req, env, u) {
  if (!await who(req, env)) return json({ error: 'signin' }, 401);
  const g = n => u.searchParams.get(n) || '', s = g('s'), id = g('id'), c = g('c'), t = g('t'), k = g('k') === 'a' ? 'album' : 'playlist', bad = () => json({ error: 'bad' }, 400);
  let url, o = { headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Mobile Safari/537.36' } };
  if (s === 'sp' && /^[A-Za-z0-9]{22}$/.test(id)) url = `https://open.spotify.com/embed/${k}/${id}`;
  else if (s === 'am' && /^(pl\.[\w-]{1,80}|\d{3,15})$/.test(id) && /^[a-z]{2}$/.test(c)) url = `https://music.apple.com/${c}/${k}/x/${id}`;
  else if (s === 'dz' && /^\d{1,15}$/.test(id)) url = `https://api.deezer.com/${k}/${id}`;
  else if (s === 'yt' && /^[\w-]{10,80}$/.test(id) && /^[\w%=-]{0,3000}$/.test(t)) { url = 'https://music.youtube.com/youtubei/v1/browse?prettyPrint=false';
    o = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ context: { client: { clientName: 'WEB_REMIX', clientVersion: '1.' + new Date().toISOString().slice(0, 7).replace('-', '') + '01.01.00', hl: 'en', gl: 'US' } }, ...(t ? { continuation: t } : { browseId: 'VL' + id }) }) }; }
  else return bad();
  try { const r = await fetch(url, { ...o, signal: AbortSignal.timeout(15000) });
    return new Response(r.body, { status: r.status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } }); }
  catch (e) { return json({ error: 'busy' }, 502); }
}

/* web4: what a browser gets in place of sw.js while the setting SW_OFF is there: it throws the kept pages away and removes itself */
const SW_END = `self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('cyren-')).map(x=>caches.delete(x)))).then(()=>self.registration.unregister())));`;
async function file(req, rest, env) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Not found', { status: 404 });
  const p = rest || 'index.html';
  if (p === 'sw.js' && env.SW_OFF) return new Response(SW_END, { headers: { 'content-type': TYPES.js, 'cache-control': 'no-store' } });
  let me = null;
  if (p.endsWith('.html')) try { me = await who(req, env); } catch (e) { return new Response(BUSY, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '60' } }); }
  if (p.endsWith('.html') && !me) return new Response(GATE, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
  /* 9.7: webp added (David: a friend on the web saw no pictures; every cover, tile and Explore picture since 9.4.2 is .webp and was refused) */
  if (!/^[\w-]+(\/[\w-]+)*\.(html|js|css|png|webp|webmanifest|json|woff2?|ttf|svg)$/.test(p)) return new Response('Not found', { status: 404 });
  let r = await fetch(RAW + p, { cf: { cacheTtl: 120, cacheEverything: true }, signal: AbortSignal.timeout(8000) });
  if (r.status === 404) r = await fetch(RAW_MAIN + p, { cf: { cacheTtl: 120, cacheEverything: true }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) return new Response('Not found', { status: 404 });
  const ext = p.split('.').pop(), tag = (r.headers.get('etag') || '').replace(/^W\//, ''), html = ext === 'html';
  /* web4: the page is asked for each time, and sent again only when it changed (never without the sign-in above). Lettering and pictures stay 30 days: one that changes gets a
     new name (scripts/csp.js checks that) */
  const h = { 'content-type': TYPES[ext] || 'application/octet-stream', 'x-content-type-options': 'nosniff',
    'cache-control': html ? 'private, no-cache' : ext === 'webmanifest' || p === 'sw.js' ? 'no-cache' : /^(fonts|covers|globe)\/|^logo-\d/.test(p) ? 'public, max-age=2592000' : 'public, max-age=3600' };
  if (html) { h['x-cyren-app'] = '1'; h.vary = 'Cookie'; }
  if (tag) { h.etag = 'W/' + tag; if ((req.headers.get('if-none-match') || '').split(',').some(x => x.trim().replace(/^W\//, '') === tag)) return new Response(null, { status: 304, headers: h }); }
  return new Response(r.body, { headers: h });
}

/* ---------- 10.9, Listen together: a room up to six people share over the internet ----------
   One Durable Object a room (the free plan has them, with SQLite storage). A person signed in to Cyren opens it (op new) and sends a link; each link lets one person in, for an hour.
   Whoever came in holds a key of their own for the room (it goes in the socket's protocol, so it is in no address), and can come back with it. The room keeps first names, the line of
   songs, the song that is on with the moment it started, and up to ten favorite artists of each person, which only the phone that fills the gaps is told. No song files, no history.
   Erased ten minutes after the last person left, two hours after the last phone lost touch, and after a day in any case. Phones talk only when something happens: the clock of the
   song does the rest. 11.2.1: also the last twelve songs (words only, and whether they were skipped), so what comes next goes with them; erased with the room */
const RMAX = 6, RID = /^[A-Za-z0-9_-]{22}$/, rtok = () => b64(crypto.getRandomValues(new Uint8Array(16)));
const NEWS = new Map();
/* 11.2: a short link: ten letters and figures that stand for a room and one invitation to it, kept an hour in an object of their own */
const CODE = /^[A-Za-z0-9]{10}$/, ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const rcode = () => { let s = ''; while (s.length < 10) for (const x of crypto.getRandomValues(new Uint8Array(16))) if (x < 248 && s.length < 10) s += ABC[x % 62]; return s; };
async function room(req, env, p, u) {
  if (!env.ROOM) return json({ error: 'off' }, 503);
  const at = id => env.ROOM.get(env.ROOM.idFromName(id));
  if (p === '/ws') {
    const r = u.searchParams.get('r') || '';
    if (!RID.test(r) || req.method !== 'GET' || (req.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return new Response('Not found', { status: 404 });
    return at(r).fetch(req);
  }
  if (req.method !== 'POST') return new Response('Not found', { status: 404 });
  const me = await who(req, env); if (!me) return json({ error: 'signin' }, 401);
  let b; try { b = JSON.parse((await req.text()).slice(0, 3000)); } catch (e) { return json({ error: 'bad' }, 400); }
  if (!b || !['new', 'join', 'is', 'look'].includes(b.op)) return json({ error: 'bad' }, 400);
  /* is the room still there, for somebody who holds a key? */
  if (b.op === 'is') return RID.test(String(b.r)) ? at(String(b.r)).fetch('https://room/is', { method: 'POST', body: JSON.stringify({ k: b.k }) }) : json({ error: 'closed' }, 404);
  /* twenty rooms or tries to come in an hour */
  const k = (b.op === 'look' ? 'l|' : '') + ukey(me.n), L = recent(NEWS.get(k), Date.now()); if (L.length >= (b.op === 'look' ? 40 : 20)) return json({ error: 'wait' }, 429); if (NEWS.size > 2000) NEWS.clear(); NEWS.set(k, L.concat(Date.now()));
  /* 11.5: an app too old for the rooms of today (RNEED) is asked to update first. One from before 11.5 has no words for that: it shows who sent the link, so the words go there */
  const old = b.op !== 'new' && !(+b.v >= RNEED);
  /* a short link: what it stands for. Look only tells who sent it, for the panel */
  if (b.c != null && b.op !== 'new') { if (!CODE.test(String(b.c))) return json({ error: 'bad' }, 400);
    const y = await at('c:' + b.c).fetch('https://room/link', { method: 'POST' }); if (y.status !== 200) return json({ error: 'used' }, 410); const d = await y.json(); b.r = d.r; b.i = d.i;
    if (b.op === 'look') { const z = await at(d.r).fetch('https://room/look', { method: 'POST', body: JSON.stringify({ i: d.i }) }); if (z.status !== 200) return json(await z.json(), z.status);
      return b.v && old ? json({ error: 'update' }, 426) : json({ r: d.r, n: old ? 'Update Cyren in Settings first. Then ' + d.n : d.n }); } }
  if (b.op === 'look') return json({ error: 'bad' }, 400);
  if (old) return json({ error: 'update' }, 426);
  const r = b.op === 'new' ? rtok() : String(b.r || ''); if (!RID.test(r)) return json({ error: 'bad' }, 400);
  const x = await at(r).fetch('https://room/' + b.op, { method: 'POST', body: JSON.stringify({ n: b.n || me.n, i: b.i, now: b.now, live: b.live }) }), d = await x.json();
  return json(x.status === 200 ? { ...d, r } : d, x.status);
}
/* what a room needs of the apps in it: the same number as LTV in the app. Put it up only once an app with that number can be downloaded */
const RNEED = 5;
const rs = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, n);
/* a song as a phone sends it: words, a length, and a cover only from Apple's or Deezer's picture servers */
const rsong = (x, by) => { const t = rs(x && x.t, 200), a = rs(x && x.a, 200), ms = Math.round(+(x && x.ms)) || 0, art = String(x && x.art || ''); if (!t || !a) return null;
  return { t, a, by, ms: ms > 2e4 && ms < 36e5 ? ms : 0, art: art.length < 300 && /^https:\/\/([\w-]+\.)*(mzstatic\.com|dzcdn\.net)\/[^\s"'<>\\]+$/.test(art) ? art : '', ...(x.say && by ? { say: rs(x.say, 60) } : {}) }; };
const marks = (L, n) => (Array.isArray(L) ? L : []).slice(0, n).map(String).filter(x => /^[a-z0-9]{1,7}$/.test(x));
/* 11.6: what somebody asked Cyren to play next, worked out by their phone: artists and songs to start from, a decade, energy, mood, kinds and feels. Only what is known, and short */
const rplan = p => { p = p && typeof p === 'object' ? p : {}; const L = (l, n, m) => (Array.isArray(l) ? l : []).slice(0, n).map(x => typeof x === 'string' ? rs(x, m) : '').filter(Boolean), N = (v, a, b) => typeof v === 'number' && v >= a && v <= b ? Math.round(v * 100) / 100 : null, o = {};
  const a = L(p.a, 8, 80), s = (Array.isArray(p.s) ? p.s : []).slice(0, 6).map(x => ({ t: rs(x && x.t, 120), a: rs(x && x.a, 120) })).filter(x => x.t && x.a), k = L(p.k, 3, 40), f = L(p.f, 3, 24), en = N(p.en, 0, 10), mo = N(p.mo, -1, 1);
  if (a.length) o.a = a; if (s.length) o.s = s; if (k.length) o.k = k; if (f.length) o.f = f; if (en !== null) o.en = en; if (mo !== null) o.mo = mo; if (/^(new|19[5-9]0|20[0-2]0)$/.test(p.y)) o.y = String(p.y);
  return o.a || o.s || o.en != null || o.mo != null ? o : null; };
const same = (x, y) => x && y && (x.t + '|' + x.a).toLowerCase() === (y.t + '|' + y.a).toLowerCase();
/* 11.0: a live radio station a room can listen to instead of songs. Only its id and its name are sent on: every phone looks up the address by itself */
const rlive = x => { const id = String(x && x.id || ''), n = rs(x && x.n, 60); return /^[\w-]{6,60}$/.test(id) && n ? { id, n } : null; };
/* the line in turns: first whoever comes after the person whose song is on, then round and round; each person's own songs keep their order, Cyren's own come last */
export function roomTurns(S) {
  if (S.free) return; /* 11.2: 'Take turns' is off: the line is as people left it */
  const first = S.q[0] && S.q[0].bk ? S.q.shift() : null; /* the song that was on before somebody pressed Back is next, whoever's turn it is */
  const ids = S.m.map(m => m.id), i = S.now ? ids.indexOf((first && first.by || S.now.by)) : -1, ord = ids.slice(i + 1).concat(ids.slice(0, i + 1)), by = ord.map(id => S.q.filter(x => x.by === id)), out = [];
  while (by.some(l => l.length)) for (const l of by) if (l.length) out.push(l.shift());
  S.q = (first ? [first] : []).concat(out, S.q.filter(x => !x.by));
}
export class Room {
  constructor(state, env) { this.st = state; this.env = env || {}; this.S = undefined; this.rate = new Map(); this.told = new Map(); try { state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); } catch (e) {} }
  async load() { if (this.S === undefined) { this.C = await this.st.storage.get('c') || { n: 0, l: [] }; this.S = await this.st.storage.get('s') || null; this.D = await this.st.storage.get('d') || {}; } return this.S; }
  socks() { return this.st.getWebSockets(); }
  id(ws) { return ws.deserializeAttachment(); }
  on() { const out = this.S ? this.S.m.filter(m => m.out).map(m => m.id) : []; return new Set(this.socks().filter(w => w.readyState === 1).map(w => this.id(w)).filter(id => !out.includes(id))); }
  /* what everybody is told: all of the room, but no keys; the favorite artists only to the phone that fills the gaps, the first one here */
  say(ev, only) {
    const S = this.S, on = this.on(), f = (S.m.find(m => on.has(m.id)) || {}).id;
    for (const w of this.socks()) { if (only && w !== only) continue; const id = this.id(w);
      const o = { t: 's', at: Date.now(), you: id, m: S.m.map(m => ({ id: m.id, n: m.n, c: m.c, ...(on.has(m.id) ? { on: 1 } : {}), ...(m.out ? { out: 1 } : {}) })), now: S.now, q: S.q, ...(S.live ? { live: S.live } : {}), ...(S.free ? { free: 1 } : {}), ...(S.w ? { w: { i: S.w.i, by: S.w.by, x: S.w.x, ...(id === f ? { p: S.w.p } : {}) } } : {}), ...(S.h && S.h.length ? { h: S.h } : {}), ...(S.m.some(m => m.cl && !m.out) ? { cl: 1 } : {}) };
      /* the favorite artists this person shares with somebody here; nobody is told the others */
      const mine = S.m.find(m => m.id === id), both = []; for (const x of (mine && mine.a) || []) { const w = S.m.find(m => m.id !== id && on.has(m.id) && (m.a || []).some(y => y.toLowerCase() === x.toLowerCase())); if (w) both.push([x, w.id]); } if (both.length) o.both = both;
      /* a Cyren from before 11.2.2 knows only a heart */
      const e = ev && !(mine && mine.v >= 3) && /^(up|down)$/.test(ev.k) ? ev.k === 'up' ? { ...ev, k: 'heart' } : null : ev; if (e) o.ev = e; if (id === f) o.fill = S.m.filter(m => on.has(m.id)).map(m => ({ id: m.id, a: m.a || [] }));
      try { w.send(JSON.stringify(o)); } catch (e) {} }
  }
  all(o) { const d = JSON.stringify(o), on = this.on(); for (const w of this.socks()) if (on.has(this.id(w))) try { w.send(d); } catch (e) {} }
  async keep(ev) { await this.st.storage.put('s', this.S); this.say(ev); }
  /* a song without what was only true while it was on */
  plain(o) { const { s, on, at, bg, v, bk, ...x } = o; return x; }
  /* 11.2.2, Back: the song before is on again, and this one waits right behind it. Both get new numbers, so every phone sees two new turns */
  back() { const S = this.S, x = (S.z || []).pop(), o = S.now; if (!x) return false; const h = (S.h || []).at(-1); if (h && same(h, x)) S.h.pop();
    S.q = S.q.filter(q => q.by || !same(q, x)); S.q.unshift({ ...this.plain(o), id: ++S.sid, bk: 1 }); S.now = { ...x, id: ++S.sid, s: Date.now() + 700, on: 1 }; S.bad = []; return true; }
  next(sk) { const S = this.S, o = S.now; const V = Object.values((o && o.v) || {}).reduce((x, y) => x + y, 0); /* more hearts than Nos, or the other way round */ if (o && sk !== 'bad') S.h = (S.h || []).concat({ t: o.t, a: o.a, by: o.by, ...(V > 0 ? { up: 1 } : sk || V < 0 ? { sk: 1 } : {}) }).slice(-12); if (o && sk !== 'bad') S.z = (S.z || []).concat(this.plain(o)).slice(-12); roomTurns(S); const x = S.q.shift() || null; S.now = x && { ...x, s: Date.now() + 700, on: 1 }; S.bad = []; roomTurns(S); }
  /* 11.2.1: does anybody here not want this one? h: the marks of a song and its artist. What a person dislikes is kept as marks too, is told to nobody, and goes when they leave */
  hated(h) { const on = this.on(); return !!h && Object.entries(this.D).some(([id, L]) => on.has(+id) && h.some(x => L.includes(x))); }
  person(n) { const S = this.S, c = [0, 1, 2, 3, 4, 5].find(i => !S.m.some(m => m.c === i && !m.out)) || 0, m = { id: ++S.id, k: rtok(), n: rs(n, 30) || 'A friend', c, a: [], j: this.C.n }; S.m.push(m); return m; }
  async alarm() { const S = await this.load(); if (!S) return this.st.storage.deleteAll(); /* a short link whose hour is over */ const now = Date.now(), here = this.on().size;
    if (now - S.made > 24 * HOUR || !here && now >= (S.end || 0)) { for (const w of this.socks()) try { w.close(4004, 'closed'); } catch (e) {} await this.st.storage.deleteAll(); this.S = null; this.C = { n: 0, l: [] }; this.D = {}; return; }
    await this.st.storage.setAlarm(here ? S.made + 24 * HOUR + 1000 : S.end); }
  /* nobody here: how long the room waits for somebody to come back */
  async empty() { const S = this.S; if (!S || this.on().size) return; S.end = Date.now() + (S.m.every(m => m.out) ? 6e5 : 2 * HOUR); await this.st.storage.put('s', S); await this.st.storage.setAlarm(S.end); }
  async fetch(req) {
    const u = new URL(req.url), S = await this.load(), now = Date.now();
    if (u.pathname === '/new') { if (S) return json({ error: 'bad' }, 409); const b = await req.json();
      this.S = { made: now, id: 0, sid: 0, m: [], inv: {}, now: null, q: [], bad: [], end: now + 6e5 }; const m = this.person(b.n), x = rsong(b.now, m.id);
      if (x) this.S.now = { ...x, id: ++this.S.sid, s: now - Math.min(36e5, Math.max(0, +b.now.pos || 0) * 1000), on: 1, ...(b.now.ld ? {} : { bg: 1 }) };
      const l = rlive(b.live); if (l) this.S.live = { ...l, i: ++this.S.sid, by: m.id };
      await this.st.storage.put('s', this.S); await this.st.storage.setAlarm(this.S.end); return json({ k: m.k, id: m.id }); }
    if (u.pathname === '/code') { if (S || await this.st.storage.get('l')) return json({ error: 'bad' }, 409); await this.st.storage.put('l', { ...await req.json(), end: now + HOUR }); await this.st.storage.setAlarm(now + HOUR); return json({ ok: 1 }); }
    if (u.pathname === '/link') { const l = await this.st.storage.get('l'); return l && l.end > now ? json(l) : json({ error: 'used' }, 410); }
    if (!S) return json({ error: 'closed' }, 404);
    /* somebody in here is below what a room needs: whoever wants to come in hears who */
    const low = () => { const on = this.on(), m = S.m.find(m => on.has(m.id) && m.v && m.v < RNEED); return m && json({ error: 'theirs', n: m.n }, 426); };
    if (u.pathname === '/look') { const i = String((await req.json()).i || ''); return Object.prototype.hasOwnProperty.call(S.inv, i) && S.inv[i] > now ? low() || json({ ok: 1 }) : json({ error: 'used' }, 410); }
    if (u.pathname === '/is') { const k = (await req.json()).k; return S.m.some(m => m.k === k) ? json({ ok: 1 }) : json({ error: 'closed' }, 404); }
    if (u.pathname === '/join') { const b = await req.json(), i = String(b.i || ''), e = Object.prototype.hasOwnProperty.call(S.inv, i) && S.inv[i];
      if (!e || e < now) return json({ error: 'used' }, 410); const lo = low(); if (lo) return lo;
      if (S.m.filter(m => !m.out).length >= RMAX || S.m.length > 40) return json({ error: 'full' }, 409);
      delete S.inv[i]; const m = this.person(b.n); await this.keep(); return json({ k: m.k, id: m.id }); }
    /* the socket: only for somebody who holds a key */
    const pr = (req.headers.get('sec-websocket-protocol') || '').split(',').map(x => x.trim()), m = pr[0] === 'cyren' && S.m.find(m => m.k === pr[1]);
    if (!m) return json({ error: 'closed' }, 403);
    if (m.out && S.m.filter(x => !x.out).length >= RMAX) return json({ error: 'full' }, 409);
    for (const w of this.socks()) if (this.id(w) === m.id) try { w.close(4001, 'moved'); } catch (e) {}
    const back = m.out || !m.seen, here = this.on().size; m.seen = 1; delete m.out;
    const [a, z] = Object.values(new WebSocketPair()); this.st.acceptWebSocket(z); z.serializeAttachment(m.id);
    /* nobody was listening while the song ran out: the next one starts now */
    if (!here && S.now && S.now.on && S.now.ms && now - S.now.s > S.now.ms + 15e3) this.next();
    await this.st.storage.setAlarm(S.made + 24 * HOUR + 1000); await this.keep(back ? { k: 'in', by: m.id } : null);
    /* what was said since this person came in */
    const L = this.C.l.filter(x => x.i > (m.j || 0)); if (L.length) try { z.send(JSON.stringify({ t: 'cl', l: L })); } catch (e) {}
    return new Response(null, { status: 101, webSocket: a, headers: { 'sec-websocket-protocol': 'cyren' } });
  }
  async webSocketClose(ws) { const S = await this.load(); if (S) { this.say(); await this.empty(); } }
  async webSocketError(ws) { return this.webSocketClose(ws); }
  async webSocketMessage(ws, d) {
    const S = await this.load(), id = this.id(ws), me = S && S.m.find(m => m.id === id); if (!me || me.out) { try { ws.close(4004, 'closed'); } catch (e) {} return; }
    if (typeof d !== 'string' || d.length > 6000) return;
    /* forty messages in ten seconds is no person */
    const now = Date.now(), R = (this.rate.get(id) || []).filter(t => now - t < 1e4); R.push(now); this.rate.set(id, R); if (R.length > 40) { if (R.length > 200) ws.close(4008, 'slow down'); return; }
    let b; try { b = JSON.parse(d); } catch (e) { return; } if (!b || typeof b !== 'object') return; const N = S.now, tell = o => { try { ws.send(JSON.stringify(o)); } catch (e) {} };
    if (b.t === 'clock') return tell({ t: 'clock', c: +b.c || 0, s: now });
    if (b.t === 'heart') { if (S.live) this.say({ k: 'heart', by: id }); else if (N && b.id === N.id) { if ((N.v || {})[id] === 1) this.say({ k: 'heart', by: id }); else { N.v = { ...N.v, [id]: 1 }; return this.keep({ k: 'heart', by: id }); } } return; }
    /* 11.2.2: a vote for this party (1 the heart, -1 the No, 0 taken back). The room moves on when everybody here said No. Anybody's own likes and dislikes are never sent */
    if (b.t === 'thumb') { const v = b.v > 0 ? 1 : b.v < 0 ? -1 : 0; if (S.live || !N || b.id !== N.id || ((N.v || {})[id] || 0) === v) return;
      const V = { ...N.v }; if (v) V[id] = v; else delete V[id]; if (Object.keys(V).length) N.v = V; else delete N.v; if (v < 0 && [...this.on()].every(i => V[i] < 0)) { this.next(1); return this.keep({ k: 'down', by: id, x: N.t, all: 1 }); } return this.keep(v ? { k: v > 0 ? 'up' : 'down', by: id } : null); }
    /* the chat: the last hundred messages, kept with the room and erased with it */
    if (b.t === 'say') { const x = [...rs(b.x, 600)].slice(0, 300).join(''); if (!x) return; const L = (this.told.get(id) || []).filter(t => now - t < 5e3); if (L.length >= 5) return tell({ t: 'no', w: 'fast' }); L.push(now); this.told.set(id, L);
      const m = { i: ++this.C.n, by: id, x, at: now }; this.C.l = this.C.l.concat(m).slice(-100); await this.st.storage.put('c', this.C); return this.all({ t: 'c', m }); }
    if (b.t === 'del') { const m = this.C.l.find(m => m.i === b.i); if (!m || m.by !== id) return; this.C.l = this.C.l.filter(x => x !== m); await this.st.storage.put('c', this.C); return this.all({ t: 'cd', i: m.i }); }
    if (b.t === 'me') { me.a = (Array.isArray(b.a) ? b.a : []).slice(0, 10).map(x => rs(x, 80)).filter(Boolean); me.cl = b.cl ? 1 : 0; me.v = +b.v || 0; return this.keep(); }
    if (b.t === 'dis') { this.D[id] = (b.z ? [] : this.D[id] || []).concat(marks(b.h, 700)).slice(0, 3000); await this.st.storage.put('d', this.D);
      const n = S.q.length; S.q = S.q.filter(q => q.by || !this.hated(q.h)); return S.q.length < n ? this.keep() : undefined; }
    /* songs Cyren would suggest: which of them somebody here dislikes (never who) */
    if (b.t === 'chk') return tell({ t: 'chk', c: +b.c || 0, no: (Array.isArray(b.h) ? b.h : []).slice(0, 20).map((h, i) => this.hated(marks(h, 2)) ? i : -1).filter(i => i >= 0) });
    if (b.t === 'inv') { for (const k in S.inv) if (S.inv[k] < now) delete S.inv[k]; const L = Object.keys(S.inv); if (L.length >= 10) delete S.inv[L[0]]; const i = rtok(); S.inv[i] = now + HOUR; await this.st.storage.put('s', S);
      /* an app that knows short links gives the room's name along */
      let c = ''; if (b.s && RID.test(String(b.r)) && this.env.ROOM) try { c = rcode(); const y = await this.env.ROOM.get(this.env.ROOM.idFromName('c:' + c)).fetch('https://room/code', { method: 'POST', body: JSON.stringify({ r: b.r, i, n: me.n }) }); if (y.status !== 200) c = ''; } catch (e) { c = ''; }
      return tell({ t: 'inv', i, n: b.n, ...(c ? { c } : {}) }); }
    if (b.t === 'turns') { const f = b.on ? 0 : 1; if (f === (S.free ? 1 : 0)) return; if (f) S.free = 1; else { delete S.free; roomTurns(S); } return this.keep({ k: 'turns', by: id, x: b.on ? 1 : 0 }); }
    if (b.t === 'add') { const x = rsong(b.x, id); if (!x) return; if (S.q.filter(q => q.by === id).length >= 30) return tell({ t: 'no', w: 'many' });
      if (S.q.some(q => q.by && same(q, x))) return tell({ t: 'no', w: 'dup', x: x.t }); S.q = S.q.filter(q => q.by || !same(q, x)); x.id = ++S.sid; if (S.free) S.q.splice(S.q.reduce((n, q, i) => q.by ? i + 1 : n, 0), 0, x); /* after what people picked, before Cyren's */ else S.q.push(x); if (!N && !S.live) this.next(); else roomTurns(S); return this.keep({ k: 'add', by: id, x: x.t }); }
    /* 11.6: 'Tell Cyren what to play next'. The newest one counts, Cyren's own songs in line go, and what people picked stays. Without words it is over; none: the phone that chooses found nothing for it */
    if (b.t === 'steer') { const x = rs(b.x, 80), p = x ? rplan(b.p) : null, was = S.w; if (x ? !p : !was || b.none && b.i !== was.i) return; if (x) S.w = { i: ++S.sid, by: id, x, p }; else delete S.w;
      S.q = S.q.filter(q => q.by || q.bk); return this.keep({ k: 'steer', by: b.none ? 0 : id, x: x || was.x, ...(x ? {} : { off: 1 }), ...(b.none ? { none: 1 } : {}) }); }
    if (b.t === 'fill') { const on = this.on(), f = S.m.find(m => on.has(m.id)); if (!f || f.id !== id) return; /* chosen for what was asked before */ if ((+b.w || 0) !== (S.w ? S.w.i : 0)) return; const n0 = S.sid; for (const y of (Array.isArray(b.l) ? b.l : []).slice(0, 5)) { const x = rsong(y, 0), h = marks(y && y.h, 2); if (h.length && this.hated(h)) { tell({ t: 'nope', h: h[0] }); continue; } if (x && h.length) x.h = h; if (x && S.q.length < 5 && !S.q.some(q => same(q, x)) && !same(N, x)) S.q.push({ ...x, id: ++S.sid }); } if (S.sid === n0) return; if (!N && !S.live) this.next(); return this.keep(); }
    const q = S.q.find(q => q.id === b.id);
    if (b.t === 'rm') { if (!q || q.by && q.by !== id) return; S.q = S.q.filter(x => x !== q); roomTurns(S); return this.keep(); }
    /* with 'Take turns' off anybody moves any song: this one goes in front of that one, or last */
    if (b.t === 'mv') { if (!S.free || !q || b.b === q.id) return this.say(null, ws); const L = S.q.filter(x => x !== q), i = L.findIndex(x => x.id === b.b); if (b.b && i < 0) return this.say(null, ws); L.splice(b.b ? i : L.length, 0, q); S.q = L; return this.keep(); }
    if (b.t === 'note') { const y = q || N && N.id === b.id && N; if (!y || y.by !== id) return; y.say = rs(b.say, 60); if (!y.say) delete y.say; return this.keep(); }
    if (b.t === 'ord') { const L = Array.isArray(b.l) ? b.l : [], at = x => { const i = L.indexOf(x.id); return i < 0 ? 1e3 : i; }, mine = S.q.filter(x => x.by === id).sort((a, c) => at(a) - at(c)); S.q = S.q.map(x => x.by === id ? mine.shift() : x); roomTurns(S); return this.keep(); }
    if (b.t === 'out') { me.out = 1; ws.close(1000, 'bye'); delete me.a; if (this.D[id]) { delete this.D[id]; await this.st.storage.put('d', this.D); } await this.st.storage.put('s', S); this.say({ k: 'out', by: id }); return this.empty(); }
    /* a station goes on: the song that was on waits where it was. A phone whose Cyren does not know stations would be left in silence, so then it does not start */
    if (b.t === 'live') { const x = rlive(b.x), on = this.on(); if (!x || S.live && S.live.id === x.id) return; if (S.m.some(m => on.has(m.id) && !(m.v >= 2))) return tell({ t: 'no', w: 'old' });
      if (N && N.on) { N.at = Math.max(0, now - N.s); N.on = 0; } S.live = { ...x, i: ++S.sid, by: id }; return this.keep({ k: 'live', by: id, x: x.n }); }
    /* back to the songs (an older Cyren says so with Next or Play) */
    if (S.live) { if (!['songs', 'next', 'play'].includes(b.t)) return; delete S.live; if (!N) this.next(); else { N.on = 1; N.s = now + 300 - (N.at || 0); delete N.at; } return this.keep({ k: 'songs', by: id }); }
    if (!N || b.id !== N.id) return; /* about a song that is over: somebody was quicker */
    if (b.t === 'play' && !N.on) { N.on = 1; N.s = now + 300 - (N.at || 0); delete N.at; return this.keep({ k: 'play', by: id }); }
    if (b.t === 'pause' && N.on) { N.at = Math.max(0, now - N.s); N.on = 0; return this.keep({ k: 'pause', by: id }); }
    /* the first phone on which the song sounds sets the clock, so nobody loses its beginning to a slow start */
    if (b.t === 'began') { const at = +b.at; if (!N.on || N.bg || !(at >= 0 && at < 30)) return; N.bg = 1; N.s = now - at * 1000; return this.keep(); }
    if (b.t === 'next') { this.next(now - N.s < (N.ms ? N.ms / 2 : 9e4) ? 1 : 0); /* skipped before its middle: not what they were after */ return this.keep({ k: 'skip', by: id, x: N.t }); }
    if (b.t === 'back') { if (this.back()) return this.keep({ k: 'back', by: id, x: S.now.t }); if (N.on) N.s = now + 300; else { N.on = 1; N.s = now + 300; delete N.at; } return this.keep({ k: 'again', by: id }); }
    /* the first phone whose song ran out moves the room on, but not one that hardly played it (a wrong upload): that phone could not play it */
    const gone = now - N.s;
    if (b.t === 'end' && N.on && gone > Math.min(6e4, N.ms ? N.ms / 2 : 3e4)) { this.next(); return this.keep(); }
    if (b.t === 'end' || b.t === 'bad') { if (!S.bad.includes(id)) S.bad.push(id); if ([...this.on()].every(x => S.bad.includes(x))) { this.next('bad'); return this.keep({ k: 'bad', x: N.t }); } return this.st.storage.put('s', S); }
  }
}

export default {
  /* a save the day's limit refuses is said plainly ('full'), never a crash */
  async fetch(req, env) {
    try { return await route(req, env); }
    catch (e) { return /limit exceeded/i.test(String(e && e.message)) ? json({ error: 'full' }, 503) : json({ error: 'busy' }, 500); }
  }
};
async function route(req, env) {
    const u = new URL(req.url);
    const m = u.pathname.match(/^\/cyren(\/(.*))?$/i);
    if (!m) return new Response('Not found', { status: 404 });
    if (!m[1] || !u.pathname.startsWith('/Cyren/')) return Response.redirect(u.origin + '/Cyren/' + (m[2] || ''), 301);
    if (/^api\/it\//.test(m[2])) return req.method === 'GET' ? apple(req, env || {}, m[2].slice(7), u.search) : new Response('Not found', { status: 404 });
    if (m[2] === 'api/acct') return req.method === 'POST' ? acct(req, env || {}) : new Response('Not found', { status: 404 });
    if (/^api\/dz\//.test(m[2])) return req.method === 'GET' ? dz(req, env || {}, m[2].slice(7), u.search) : new Response('Not found', { status: 404 });
    if (/^api\/dzp\/\d{1,15}$/.test(m[2])) return req.method === 'GET' || req.method === 'HEAD' ? dzp(m[2].slice(8)) : new Response('Not found', { status: 404 });
    if (m[2] === 'api/sync') return req.method === 'GET' || req.method === 'POST' ? sync(req, env || {}) : new Response('Not found', { status: 404 });
    if (m[2] === 'api/hist') return req.method === 'GET' || req.method === 'POST' ? hist(req, env || {}, u) : new Response('Not found', { status: 404 });
    if (/^api\/snd(\/(queue|put|want|feel))?$/.test(m[2])) return snd(req, env || {}, m[2].slice(8), u);
    if (/^api\/room(\/ws)?$/.test(m[2])) return room(req, env || {}, m[2].slice(8), u);
    if (m[2] === 'api/pl') return req.method === 'GET' ? plist(req, env || {}, u) : new Response('Not found', { status: 404 });
    if (m[2] === 'api/ytv') return ytv(req, env || {}, u);
    /* 7.7: whether Google accepts the Gemini key (GEMINI_API_KEY, saved by David on Cloudflare): only the answer's status, never the key */
    if (m[2] === 'api/gm/ping') { if (!await who(req, env || {})) return json({ error: 'signin' }, 401); if (!env.GEMINI_API_KEY) return json({ key: false });
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=50', { headers: { 'x-goog-api-key': env.GEMINI_API_KEY.trim() }, signal: AbortSignal.timeout(10000) }).catch(() => null);
      const j = r && r.ok ? await r.json().catch(() => ({})) : {};
      return json({ key: true, google: r ? r.status : 0, models: (j.models || []).map(x => x.name).filter(n => /flash/.test(n)).slice(0, 12) }); }
    if (m[2] === 'api/brief') return req.method === 'POST' ? brief(req, env || {}) : new Response('Not found', { status: 404 });
    if (m[2] === 'api/ai') return req.method === 'POST' ? ask(req, env || {}) : new Response('Not found', { status: 404 });
    if (m[2] === 'api/yt') return req.method !== 'POST' ? new Response('Not found', { status: 404 }) : await who(req, env || {}) ? search(req) : json({ error: 'signin' }, 401);
    return file(req, m[2], env || {});
}
