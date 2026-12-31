#!/usr/bin/env node
/* The morning check: asks each real service one question the app asks, and fails loudly if an answer is missing
 * or has changed shape. The app's own tests use stand-ins so they give the same result every time; this is the
 * other half, run once a day by .github/workflows/services-check.yml. No keys, no accounts.
 *   node scripts/services-check.js
 * survival4: each check says what its failure means for a listener (Music stops, Full songs stop or Extras missing), and the email starts with the worst.
 * Cyren's own server is asked for its sign-in page only, which saves nothing (its free plan allows a small number of saves a day).
 * A service is asked up to three times before it counts as down. YouTube's answer is read by the app's own picker. */
const fs = require('fs'), path = require('path'), http = require('http');
const APP = fs.readFileSync(path.join(__dirname, '..', 'www', 'index.html'), 'utf8');
const val = n => (new RegExp("const " + n + "='([^']+)'").exec(APP) || new RegExp("[ ,]" + n + "='([^']+)'").exec(APP) || [])[1];
/* survival5: the repairs file counts too: the one about to go out (REPAIRS=its path), or the one every Cyren is using now */
const rep = require('./repairs/check.js'); let FIX = {}, ALG_R = val('ALG_R'), ALG_A = val('ALG_A'), RB = [...new Set((/const RB=\[([^\]]+)\]/.exec(APP) || ['', ''])[1].match(/https:[^']+/g) || [])];
const repairs = async () => { if (process.env.REPAIRS) FIX = rep.fixClean(JSON.parse(fs.readFileSync(process.env.REPAIRS, 'utf8'))) || {}; else { const r = await fetch(rep.URL).catch(() => null); if (r && r.ok) FIX = rep.fixClean(await r.json().catch(() => null)) || {}; }
  ALG_R = FIX.algR || ALG_R; ALG_A = FIX.algA || ALG_A; };
const DREAMS = '8a5fa0d1-8b4b-4c4b-9e5a-6ad4f1e2d111', FM = 'bd13909f-1c29-4c27-a874-d4aaf27c5b1a';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const UA = { 'user-agent': 'Cyren-services-check/1.0 (https://github.com/cypressreader/cyphonic)' };
async function get(url, o) {
  const r = await fetch(url, Object.assign({ headers: UA, signal: AbortSignal.timeout(25000) }, o || {}));
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
const need = (c, m) => { if (!c) throw new Error(m); };
let songId = '';
const MUSIC = 'Music stops', FULL = 'Full songs stop', EXTRA = 'Extras missing', CYREN = process.env.CYREN_WEB || 'https://cypressreader.com/Cyren/', REPO = process.env.GITHUB_REPOSITORY || 'cypressreader/cyphonic';
const checks = [
  ['Apple: search for a song', MUSIC, 'New stations and searches find little or nothing.', async () => { const j = await get('https://itunes.apple.com/search?term=' + encodeURIComponent('dreams fleetwood mac') + '&media=music&entity=song&limit=8&country=US');
    const s = (j.results || []).find(r => r.kind === 'song' && r.trackName && r.artistName && r.previewUrl && r.artworkUrl100 && r.collectionId); need(s, 'no song with a preview, a cover and an album'); return s; }],
  ['Apple: a whole album', EXTRA, 'Albums do not open.', async () => { const j = await get('https://itunes.apple.com/search?term=' + encodeURIComponent('dreams fleetwood mac') + '&media=music&entity=song&limit=3&country=US');
    const a = await get('https://itunes.apple.com/lookup?id=' + j.results[0].collectionId + '&entity=song&limit=200&country=US'); need((a.results || []).filter(r => r.wrapperType === 'track' && r.trackNumber).length >= 2, 'the album came back without its songs'); }],
  ['Apple: a country chart', EXTRA, 'Top songs around the world are missing.', async () => { let n = 0;
    try { const j = await get('https://rss.marketingtools.apple.com/api/v2/us/music/most-played/50/songs.json'); n = ((j.feed || {}).results || []).filter(x => x.name && x.artistName).length; } catch (e) {}
    if (n < 10) { const j = await get('https://itunes.apple.com/us/rss/topsongs/limit=50/json'); n = ((j.feed || {}).entry || []).filter(e => (e['im:name'] || {}).label).length; }
    need(n >= 10, 'neither chart feed listed 10 songs'); }],
  ['ListenBrainz: find a song', EXTRA, 'Stations know less about their songs, so they fit less well.', async () => { const l = await get('https://labs.api.listenbrainz.org/recording-search/json?query=' + encodeURIComponent('Fleetwood Mac Dreams'));
    const h = (Array.isArray(l) ? l : []).find(x => x.recording_mbid && /dreams/i.test(x.recording_name || '') && /fleetwood/i.test(x.artist_credit_name || '')); need(h, 'Dreams by Fleetwood Mac was not found'); songId = h.recording_mbid; }],
  ['ListenBrainz: what fans of a song also play', EXTRA, 'Stations have fewer songs to choose from, and they fit less well.', async () => { need(ALG_R, 'the app’s setting for this was not found in www/index.html');
    const l = await get('https://labs.api.listenbrainz.org/similar-recordings/json?recording_mbids=' + (songId || DREAMS) + '&algorithm=' + ALG_R); need(Array.isArray(l) && l.filter(x => x.recording_name && x.artist_credit_name).length >= 10, 'fewer than 10 similar songs'); }],
  ['ListenBrainz: artists like an artist', EXTRA, 'Stations have fewer songs to choose from, and they fit less well.', async () => { need(ALG_A, 'the app’s setting for this was not found in www/index.html');
    const l = await get('https://labs.api.listenbrainz.org/similar-artists/json?artist_mbids=' + FM + '&algorithm=' + ALG_A); need(Array.isArray(l) && l.filter(x => x.name && x.artist_mbid).length >= 10, 'fewer than 10 similar artists'); }],
  ['ListenBrainz: who made a song', EXTRA, 'Stations know less about their songs.', async () => { need(songId, 'needs the song found above'); const j = await get('https://api.listenbrainz.org/1/metadata/recording/?recording_mbids=' + songId + '&inc=artist');
    const m = j[songId]; need(m && m.artist && m.artist.name && m.artist.artists && m.artist.artists[0].artist_mbid && m.recording && m.recording.name, 'the answer is missing the artist or the song name'); }],
  ['ListenBrainz: a kind of music', EXTRA, 'Stations for a kind of music are thinner.', async () => { const l = await get('https://api.listenbrainz.org/1/lb-radio/tags?tag=shoegaze&operator=or&pop_begin=0&pop_end=100&count=30'); need(Array.isArray(l) && l.filter(x => x.recording_mbid).length >= 5, 'fewer than 5 shoegaze songs'); }],
  ['ListenBrainz: how much a song is played', EXTRA, 'Hits and deep cuts are not told apart.', async () => { need(songId, 'needs the song found above'); const l = await get('https://api.listenbrainz.org/1/popularity/recording', { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, UA), body: JSON.stringify({ recording_mbids: [songId] }) });
    need(Array.isArray(l) && l[0] && l[0].recording_mbid && 'total_listen_count' in l[0], 'no play count came back'); }],
  ['Radio songs: what the world’s stations play', EXTRA, 'Plays my music on the globe and Take this station with you use older songs.', async () => { const j = await get('https://raw.githubusercontent.com/cypressreader/cyphonic/radio-songs/stations.json'), h = (Date.now() - Date.parse(j.at)) / 36e5; need(h <= 60, `the songs are ${Math.round(h)} hours old: the job (Radio songs) has stopped`); need((j.s || []).length > 3000, 'too few stations with songs'); }],
  ['On the air: last night’s station lists', EXTRA, 'On the air plays older lists.', async () => { const j = await get(val('AIRURL')), h = (Date.now() - Date.parse(j.at)) / 36e5, S = Object.entries(j.st || {});
    need(h <= 36, `the lists are ${Math.round(h)} hours old: the nightly job (On the air) has stopped`); const bad = (j.weak || []).concat(S.filter(([, x]) => (x.s || []).length < 20).map(([id, x]) => `${id}: ${(x.s || []).length} songs`));
    need(S.length >= 21 && !bad.length, S.length < 21 ? `only ${S.length} of 36 stations have a list` : 'weak stations: ' + bad.join('; ')); }],
  ['Lyrics (LRCLIB)', EXTRA, 'No lyrics.', async () => { const j = await get('https://lrclib.net/api/search?' + new URLSearchParams({ track_name: 'Dreams', artist_name: 'Fleetwood Mac' })); need(Array.isArray(j) && j.some(x => x.syncedLyrics || x.plainLyrics), 'no lyrics for Dreams'); }],
  ['Deezer: search for a song', EXTRA, 'Some covers, song previews and matching songs are missing.', async () => { const j = await get('https://api.deezer.com/search?limit=8&q=' + encodeURIComponent('Fleetwood Mac Dreams'));
    need((j.data || []).some(x => x.title && x.preview && x.artist && x.artist.name && (x.album || {}).cover_medium), 'no song with a preview and a cover'); }],
  ['Live radio: the station list', EXTRA, 'Live radio has no stations to choose from.', async () => { const bad = [], all = [...new Set((FIX.rb || []).concat(RB))]; for (const h of all) { const l = await get(h + '/json/stations/search?tag=jazz&limit=5&is_https=true').catch(() => null); if (!Array.isArray(l) || !l.some(x => x.name && x.url_resolved)) bad.push(h); }
    need(!(FIX.rb || []).some(h => bad.includes(h)), 'an address in the repairs file does not answer: ' + bad.join(', ')); need(all.length - bad.length >= 2, 'only ' + (all.length - bad.length) + ' of ' + all.length + ' addresses answer'); if (bad.length) console.log('      (no answer from ' + bad.join(', ') + '; the app moves on to the next)'); }],
  ['Cyren’s own server', MUSIC, 'On the web only: Cyren does not open there. The Android app plays on, without signing in or keeping devices in step.', async () => { const r = await fetch(CYREN, { headers: UA, signal: AbortSignal.timeout(25000) }), t = await r.text();
    need(r.ok && /<form|<input/i.test(t) && /Cyren/.test(t), 'HTTP ' + r.status + (r.ok ? ', without the sign-in page' : ' ' + ((/error code:?\s*\d+/i.exec(t) || [''])[0]))); }],
  /* a file of repairs has nothing to do with the night's work, so that never holds it back */
  ...process.env.REPAIRS ? [] : [['The nightly listen', EXTRA, 'New songs wait to be heard, so their mood and sound are unknown. Music plays on.', async () => {
    const j = await get((process.env.GH_API || 'https://api.github.com') + '/repos/' + REPO + '/actions/workflows/sound-nightly.yml/runs?event=schedule&per_page=10', process.env.GH_TOKEN ? { headers: { ...UA, authorization: 'Bearer ' + process.env.GH_TOKEN } } : undefined);
    /* one still running this morning is not judged yet: the one before it is */
    const r = (j.workflow_runs || []).find(x => x.status === 'completed'), h = r ? (Date.now() - Date.parse(r.created_at)) / 36e5 : 0; need(r, 'no finished night was found');
    need(h <= 44, `it last finished ${Math.round(h)} hours ago: it has stopped running`);
    need(r.conclusion === 'success', (r.conclusion === 'cancelled' ? 'it was cut off before the end' : 'it ended with: ' + r.conclusion) + ' (' + r.html_url + ')'); }]],
];
/* YouTube: asked the way the app asks, and read by the app's own picker (the function ytPick inside www/index.html) */
async function youtube() {
  const d = new Date(), stamp = '2.' + d.getUTCFullYear() + String(d.getUTCMonth() + 1).padStart(2, '0') + '01.00.00';
  const j = await get('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: stamp, hl: 'en', gl: 'US' } }, query: 'Fleetwood Mac Dreams', params: 'EgIQAQ%3D%3D' }) });
  const { chromium } = require('playwright');
  const server = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(APP); }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const browser = await chromium.launch().catch(() => chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }));
  try {
    const page = await (await browser.newContext({ offline: false })).newPage();
    await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());
    await page.goto('http://127.0.0.1:' + server.address().port + '/');
    const ids = await page.evaluate(j => window.ytPick(j, { t: 'Dreams', a: 'Fleetwood Mac' }, { alb: 'Rumours', ms: 257000 }), j);
    need(Array.isArray(ids) && ids.length >= 1, 'the app’s picker found no video it would play in YouTube’s answer');
  } finally { await browser.close(); server.close(); }
}
checks.push(['YouTube: find a song, read by the app’s own picker', FULL, 'Only 30-second previews play.', youtube]);
/* asked last and treated gently: Wikipedia and MusicBrainz turn shared build machines away when they are busy, which is
 * not an outage, and the app carries on without either (they only fill in the This song tab and the credits) */
const soft = [['Wikipedia: about a song', EXTRA, '', async () => { const j = await get('https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrsearch=' + encodeURIComponent('Dreams Fleetwood Mac song') + '&gsrlimit=3&prop=extracts|description|info&exintro=1&explaintext=1&inprop=url');
    need(Object.values((j.query || {}).pages || {}).some(p => p.extract && p.fullurl), 'no article text'); }],
  ['MusicBrainz: who wrote and produced a song', EXTRA, '', async () => { need(songId, 'needs the song found above'); const j = await get('https://musicbrainz.org/ws/2/recording/' + songId + '?inc=artist-rels+work-rels+work-level-rels&fmt=json'); need(Array.isArray(j.relations), 'no credits list'); }]];

/* the email: the worst first, in a listener's words, then the engineer's reason */
const story = bad => { const S = [MUSIC, FULL, EXTRA].map(l => [l, bad.filter(b => b.level === l)]).filter(x => x[1].length);
  return S.map(([l, B]) => '**' + l + '**\n' + B.map(b => '- ' + (b.means ? b.means + ' ' : '') + '(' + b.name + ': ' + b.err + ')').join('\n')).join('\n\n'); };

async function main() {
  await repairs();
  const bad = [], warn = [];
  const run = async ([name, level, means, fn], list) => {
    let err;
    for (let i = 0; i < 3; i++) { try { await fn(); console.log('ok    ' + name); return; } catch (e) { err = e; await sleep(6000 * (i + 1)); } }
    err = err && err.message || String(err); console.log((list === bad ? 'DOWN  ' : 'warn  ') + name + ': ' + err); list.push({ name, level, means, err });
  };
  const only = process.env.ONLY && new RegExp(process.env.ONLY), pick = L => L.filter(c => !only || only.test(c[0])), C = pick(checks);
  for (const c of C) await run(c, bad);
  for (const c of pick(soft)) await run(c, warn);
  console.log('\n' + (C.length - bad.length) + ' of ' + C.length + ' services answered' + (warn.length ? ' (' + warn.length + ' warning)' : '') + '.');
  if (bad.length) { fs.writeFileSync(process.env.DOWN || path.join(__dirname, '..', 'services-down.txt'), story(bad) + '\n'); process.exit(1); }
}
if (require.main === module) main();
module.exports = { story };
