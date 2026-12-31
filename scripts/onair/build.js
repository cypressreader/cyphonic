#!/usr/bin/env node
/* 9.9 'On the air': the nightly job that fills Cyren's 36 curated stations. For each station it reads three kinds of free,
   public lists: what radio channels of that style played over the last day (xmplaylist's open log), Apple's US most-played
   chart filtered by Apple's own genre, and listeners' Deezer playlists of that style. A song counts for more the more lists name
   it; a song only one listener playlist names is left out. Playlists people follow are read first, each listener counts once, and an artist
   leads a station only with an audience of their own (programs1). Each station keeps about three quarters of last night's songs and
   takes about a quarter new ones, so it moves with the music without turning over all at once.
   Every artist's style words (free, written by music fans on MusicBrainz, read through ListenBrainz) are set against the station's:
   an artist who shares too little of the station's style is left off its list, and the station's style words go into the file,
   so the app can hold the music it adds beside the list to the same style.
   Output: onair.json (stations by id: s songs [[title, artist, source type]], a the artists most named, g the station's style
   words with how much each says 'this station' [[word, 0-1]], f the least a fitting artist scores on them, l its language if it
   has one, y its years), written to OUT. A song is [title, artist, source type, cover, year it first came out (0: unknown), night it was added (day number;
   the file's own is `day`), its length in seconds (0: unknown; the app's live listening counts on it)]; older versions of the app read the first few and leave the rest. Stops with an error, and writes nothing, when the sources have dried up; a station that is weak on
   its own keeps last night's list and is named under 'weak', so the workflow and the morning check raise an alert.
   Channel names are never written out: the app only says what KIND of list a song came from. Run: node scripts/onair/build.js */
const fs = require('fs');
const OUT = process.env.OUT || 'out/onair.json', PREV = process.env.PREV || 'https://raw.githubusercontent.com/cypressreader/cyphonic/onair/onair.json';
const KEEP = 60, NEW = 15, PER_ARTIST = 3, REST = 45, RADIO = 30, PAGES = 5, MINSONGS = 20, MINNEW = 3, LEAD = 500;
/* q: Deezer playlist searches (their style names also anchor the station's style), xm: radio channels, ap: Apple genre names (the US
   chart only carries mainstream ones), r: most songs radio may fill (30 unless its channel is broader than the station), f: the style limit, set
   by hand where the usual one turns away artists the station is about, l: the languages the station sings in, w: style words that belong whatever the count (J-pop is the smaller half of its station),
   y: its years (programs4): [from, to, share that may be older, share that may be newer]. NOW: the last five years, and one older classic in eight.
   half (programs2): the promise's parts by name, each [its share of the 60 songs, its own searches, Apple genres and years that prove it]; a song belongs to the part most of its lists
   were found for, and a part with a year range takes only songs known to be of those years; max: the most songs it may have, those of unknown years with them. few (Broadway): one show's singers, and the most songs they may have together. mood: what the first ten songs must not be. core: an artist with style words must have
   one of these among them, whatever else fits.
   A song whose year nobody knows stays in; under FLOOR songs the years give way, strongest first */
const YR = new Date().getUTCFullYear(), NOW = [YR - 4, YR, 1 / 8, 0], FLOOR = 40, SIDE = 20;
const ST = {
  S01: { q: ['80s synth pop', 'new wave classics', '80s new wave'], xm: ['80son8', '1stwave'], f: .2, y: [1979, 1990, 0, 0], core: /synth|electro ?pop|new romantic|hi nrg/ },
  S02: { q: ['alt country', 'indie folk', 'folk rock'], xm: ['thecoffeehouse', 'northamericana'], f: .17 },
  S03: { q: ['90s alternative rock', 'grunge'], xm: ['lithium'], f: .17, y: [1989, 2002, 0, 1 / 5] },
  S04: { q: ['neo soul', 'r&b slow jams', 'late night r&b'], xm: ['heartsoul', 'siriusxmsilk330'], ap: ['R&B/Soul'], f: .24, mood: 'loud' },
  S05: { q: ['dance pop', 'house hits', 'nu disco'], xm: ['bpm', 'studio54radio'], ap: ['Dance'], w: ['disco'], half: { disco: { n: 12, max: 18, q: ['70s disco', 'disco classics'], xm: 'studio54radio', y: [1974, 1983] } } },
  S06: { q: ['dream pop', 'shoegaze', 'shoegaze dream pop'], xm: [] },
  S07: { q: ['yacht rock', '70s soft rock', 'singer songwriter 70s'], xm: ['yachtrockradio', '70son7'], f: .16, y: [1969, 1981, 0, 0] },
  S08: { q: ['afrobeats', 'amapiano'], xm: [], ap: ['Afrobeats', 'Afro-Pop', 'Amapiano'] },
  S09: { q: ['rap hits', 'new hip hop'], xm: ['hiphopnation'], ap: ['Hip-Hop/Rap'], y: NOW },
  S10: { q: ['90s hip hop', 'boom bap', '2000s hip hop'], xm: ['rockthebellsradio', 'hiphopchronicles'], y: [1990, 2009, 0, 0] },
  S11: { q: ['reggaeton', 'latin hits', 'perreo'], xm: ['caliente'], ap: ['Latin', 'Urbano latino', 'Pop Latino'], l: 'es' },
  S13: { q: ['country hits', 'new country'], xm: ['thehighway'], ap: ['Country'], f: .28, y: NOW },
  S14: { q: ['indie pop', 'happy indie', 'bedroom pop'], xm: ['altnation'], r: 12, f: .13, mood: 'sad' },
  S15: { q: ['metal hits', 'hard rock', 'metalcore'], xm: ['liquidmetal', 'octane'], ap: ['Metal', 'Hard Rock'], f: .26 },
  S16: { q: ['jazz classics', 'modern jazz'], xm: ['realjazz'], ap: ['Jazz'], f: .28, mood: 'loud' },
  S17: { q: [], xm: [], f: .3, half: { film: { n: 30, q: ['film scores', 'movie soundtracks', 'hans zimmer'], ap: 'Soundtrack' }, classical: { n: 30, q: ['classical essentials', 'classical music', 'neoclassical'], ap: 'Classical' } } },
  S18: { q: ['lofi hip hop', 'lofi beats', 'chillhop'], xm: [] },
  S19: { q: ['pop punk', '2000s pop punk', 'emo classics'], xm: [] },
  S20: { q: ['k-pop hits', 'jpop'], xm: ['siriusxmkpop'], ap: ['K-Pop', 'J-Pop'], l: 'ko ja', f: .22, w: ['j pop', 'j rock', 'japanese', 'k pop'] },
  X1: { q: ['reggae classics', 'dancehall', 'roots reggae'], xm: [], ap: ['Reggae'] },
  X3: { q: ['motown', '60s soul', 'classic soul'], xm: ['smokeyssoultown'], y: [1959, 1970, 0, 0] },
  X4: { q: ['island reggae', 'hawaiian reggae', 'modern hawaiian', 'polynesian reggae', 'pacific reggae'], xm: [], core: /island|hawai|polynes|pacific|reggae|maori|samoa|tonga/ },
  X5: { q: [], xm: ['oneworldradio', 'diplosrevolution'], half: { festival: { n: 42, q: ['edm', 'festival edm', 'edm hits'], xm: 'oneworldradio' }, bass: { n: 16, max: 20, q: ['dubstep', 'dubstep classics', 'future bass'] } }, core: /edm|electro|house|trance|dubstep|bass|dance|big room|techno/ },
  X6: { q: ['classic rock', '70s rock', 'arena rock'], xm: ['classicrewind', 'classicvinyl'], y: [1965, 1989, 0, 0] },
  X7: { q: ['corridos tumbados', 'regional mexicano', 'banda sinaloense', 'norteñas'], xm: ['aguila'], ap: ['Música Mexicana', 'Regional Mexicano'], l: 'es' },
  X8: { q: ['funk classics', '70s funk', '80s r&b', '80s funk'], xm: ['thegroove'], y: [1970, 1989, 0, 0], core: /funk|soul|r ?(and|n)? ?b\b|disco|boogie|quiet storm|new jack/ },
  X9: { q: [], xm: ['rumbonmusic'], l: 'es', half: { salsa: { n: 26, max: 28, q: ['salsa clasica', 'salsa romantica'], xm: 'rumbonmusic' }, bachata: { n: 18, max: 20, q: ['bachata', 'bachata romantica', 'bachata clasica'] }, merengue: { n: 14, max: 18, q: ['merengue', 'merengue clasico', 'merengue 90s'] } }, core: /salsa|bachata|merengue|tropical|son cubano|mambo|latin/ },
  X10: { q: ['blues classics', 'chicago blues', 'electric blues', 'delta blues'], xm: ['bbkingsbluesville'], core: /blues/ },
  X11: { q: ['bluegrass', 'bluegrass classics', 'newgrass'], xm: ['bluegrassjunction'], core: /bluegrass|newgrass|old ?time|americana|country|folk/ },
  X12: { q: ['2000s pop', '2000s hits', 'y2k pop'], xm: ['pop2k'], y: [1999, 2010, 0, 0] },
  X13: { q: ['chill electronic', 'downtempo', 'chillout electronic', 'trip hop'], xm: ['siriusxmchill'], core: /electro|downtempo|chill|trip ?hop|ambient|house|idm|dance/, mood: 'loud' },
  X14: { q: ['broadway musicals', 'broadway', 'movie musicals', 'show tunes'], xm: ['onbroadway'], few: [/odom|miranda|phillipa soo|groff|goldsberry|christopher jackson|diggs|cephas|hamilton/i, 6] },
  X15: { q: ['rock en español', 'rock latino', 'rock en tu idioma'], xm: ['lakueva'], l: 'es', core: /rock|punk|ska|new wave|alternativ/ },
  X16: { q: ['old school hip hop', '80s hip hop', 'golden age hip hop'], xm: ['rockthebellsradio'], y: [1979, 1992, 0, 0], core: /hip ?hop|rap|electro/ },
  /* 31 Dec: two stations across the decades; each decade is a part with its own share, or the loudest one would take the hour */
  X17: { q: [], xm: ['80son8', '90son9', 'pop2k', 'the10sspot', 'siriusxmhits1'], half: { e80: { n: 12, max: 14, q: ['80s pop hits', '80s pop'], xm: '80son8', y: [1980, 1989] }, e90: { n: 12, max: 14, q: ['90s pop hits', '90s pop'], xm: '90son9', y: [1990, 1999] }, e00: { n: 12, max: 14, q: ['2000s pop hits', '2000s pop'], xm: 'pop2k', y: [2000, 2009] }, e10: { n: 12, max: 14, q: ['2010s pop hits', '2010s pop'], xm: 'the10sspot', y: [2010, 2019] }, e20: { n: 12, max: 14, q: ['pop hits 2024', 'today pop hits'], xm: 'siriusxmhits1', y: [2020, YR] } }, core: /pop|dance|r ?(and|n)? ?b\b|disco|new wave|soul/ },
  X18: { q: [], xm: ['classicvinyl', '1stwave', 'lithium', 'alt2k', 'altnation'], half: { r70: { n: 10, max: 12, q: ['70s rock', '70s classic rock'], xm: 'classicvinyl', y: [1970, 1979] }, r80: { n: 10, max: 12, q: ['80s rock', '80s hard rock', '80s alternative'], xm: '1stwave', y: [1980, 1989] }, r90: { n: 10, max: 12, q: ['90s rock', '90s alternative rock'], xm: 'lithium', y: [1990, 1999] }, r00: { n: 10, max: 12, q: ['2000s rock', '2000s alternative'], xm: 'alt2k', y: [2000, 2009] }, r10: { n: 10, max: 12, q: ['2010s rock', '2010s alternative rock', '2010s indie rock'], y: [2010, 2019] }, r20: { n: 10, max: 12, q: ['new rock 2026', 'new alternative rock', 'alternative rock 2025'], xm: 'altnation', y: [2020, YR] } }, core: /(?<!soft |pop |yacht )rock|alternativ|punk|grunge|metal/ },
};
for (const d of Object.values(ST)) for (const h of Object.values(d.half || {})) { d.q = d.q.concat(h.q); if (h.ap) d.ap = (d.ap || []).concat(h.ap) }
/* the app's own words for a holiday song (HOLT in www/index.html), so both sides always agree */
const HOL = (() => { const m = /const HOLT=\/(.+)\/i;/.exec(fs.readFileSync(require('path').join(__dirname, '../../www/index.html'), 'utf8')); if (!m) throw new Error('the holiday words were not found in the app'); return new RegExp(m[1] + '|\\bcandy cane\\b', 'i') })();
const HOLA = /\bjoy to the world\b/i;
const BAD = /\b(karaoke|tribute|instrumental version|made famous|originally performed|in the style of|cover version|8[- ]?bit|lullaby|nightcore|sped[- ]up|slowed|remix)\b/i;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const norm = s => String(s || '').toLowerCase().replace(/\s*[\(\[].*?[\)\]]/g, '').replace(/\s*-\s.*$/, '').replace(/&/g, 'and').replace(/[^a-z0-9\u00c0-\uffff]+/g, ' ').trim();
const lead = a => String(a || '').split(/\s*(?:,|&|\b[Ff]eat\.?|\b[Ff]t\.?|\bx\b|\b[Ww]ith\b)\s*/)[0].trim();  /* a small x joins two artists; a capital X is part of a name (TOMORROW X TOGETHER) */
const key = (t, a) => norm(t) + '|' + norm(lead(a));
/* Deezer gives a classical piece its work's name twice: 'Symphony No. 5 : Beethoven: Symphony No. 5: I. Allegro'. The first half goes when the second names the same work */
const undup = t => { const i = String(t || '').indexOf(' : '); if (i < 0) return t; const a = t.slice(0, i), b = t.slice(i + 3), w = x => norm(x.split(/,|\s-\s/)[0]), h = w(a); return h && (' ' + norm(b.replace(/\s-\s/g, ' ')) + ' ').includes(' ' + h + ' ') ? b : t };
/* a game or a film is not who sings: 'Morgan Wallen & Grand Theft Auto VI', '(from GTAVI: The Album)' */
const credit = a => String(a || '').replace(/\s*(?:,|&|\band\b)\s*Grand Theft Auto VI\b/i, '').trim(), label = t => String(t || '').replace(/\s*[(\[]from [^)\]]*\b(album|soundtrack)[)\]]/i, '');
async function get(u, tries = 3, body) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(u, { headers: { 'user-agent': 'Cyren nightly (github.com/cypressreader/cyphonic)', ...(body ? { 'content-type': 'application/json' } : {}) }, redirect: 'follow', ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) }); if (r.ok) return await r.json(); if (r.status === 404) return null;
      /* the radio log allows 60 pages per 15 minutes: wait for the next window instead of going without */
      if (r.status === 429) { const s = Math.min(930, (+r.headers.get('retry-after') || +(/reset=(\d+)/.exec(r.headers.get('ratelimit') || '') || [])[1] || 60) + 2); console.log(`  asked to wait ${s} s`); await sleep(s * 1000); continue } }
    catch (e) {}
    await sleep(800 * (i + 1));
  }
  return null;
}
/* the last several hours of one radio channel: up to PAGES pages of 24 plays, the same for every channel */
async function xm(ch) {
  const out = []; let u = 'https://xmplaylist.com/api/station/' + ch;
  for (let p = 0; p < PAGES && u; p++) { const j = await get(u); if (!j) break; for (const x of j.results || []) if (x.track && x.track.title && (x.track.artists || [])[0]) out.push([x.track.title, x.track.artists.join(', ')]); u = j.next; await sleep(300) }
  return out;
}
/* listener playlists of a style, up to 100 songs each: those with a sensible size and a title that names the style, the most followed first. Six at most. Lists with 100 followers or more
   are enough when there are three; only a small kind of music goes on to the ones hardly anybody follows, and there it takes more of them to agree (their word counts half).
   seen: what this station has read already, for all its searches: each listener counts once (Deezer's own editors, who share one account per kind of music, may bring all their lists),
   and the same songs under another name are no second vote. ELSE: words that make a list something else than its style, unless the search asks for them */
const EDITOR = /\bDeezer\b.*\bEditor\b/i, ELSE = /\b(lo-?fi|covers?|kids|workout|gym|sleep|study|christian|worship|japanese|korean|chinese|french|fran[cç]ais|rap fr|german|deutsch|italian|spanish|espa[nñ]ol|brazil\w*|russian|arabic|hindi|bollywood|turkish|polish|latin)\b/i;
async function dz(q, d, seen) {
  const s = await get('https://api.deezer.com/search/playlist?q=' + encodeURIComponent(q) + '&limit=25'); const L = [];
  /* a playlist counts only when its title names the style (a 'lofi' search also finds anything a listener tagged that way) */
  const w = q.toLowerCase().split(/\s+/).filter(x => x.length > 2 && !/^(hits|new|classics?|essentials|\d+s)$/.test(x)), hits = t => { t = String(t || '').toLowerCase().replace(/[-_]/g, ''); return w.filter(x => t.includes(x.replace(/-/g, ''))).length };
  /* ten-year words in a title, '80s' or '2010s': a list of other years than the station's (or the search's) is not of its style, and a station of no years takes no such list */
  const dec = t => [...String(t).matchAll(/(\d\d)?(\d0)\W?s\b/gi)].map(m => +((m[1] || (m[2] >= '30' ? '19' : '20')) + m[2])), D = dec(q), range = D.length ? [D[0], D[0] + 9] : d.y;
  const right = t => { const T = dec(t); return !HOL.test(t) && (range || !T.length) && !BAD.test(t) && (!ELSE.test(t) || ELSE.test(q) || !!d.l) && (!T.length || T.some(y => y <= range[1] && y + 9 >= range[0])) };
  /* every word ('folk rock', not any rock playlist); one word is enough only when fewer than two playlists carry them all */
  const sized = ((s && s.data) || []).filter(p => p.nb_tracks >= 25 && p.nb_tracks <= 400 && right(p.title)), full = sized.filter(p => hits(p.title) === w.length), use = full.length > 1 ? full : sized.filter(p => !w.length || hits(p.title));
  for (const p of use) { const j = await get('https://api.deezer.com/playlist/' + p.id + '?limit=1', 2); p.fans = (j && +j.fans) || 0; await sleep(120) }
  use.sort((a, b) => b.fans - a.fans); const many = use.filter(p => p.fans >= 100).length;
  for (const p of use) {
    if (L.length >= 6 || (many >= 3 && p.fans < 100)) break; const who = (p.user || {}).id;
    if (seen.has('list ' + p.id) || (seen.has('by ' + who) && !(p.fans >= 100 && EDITOR.test(p.user.name)))) continue;
    const j = await get('https://api.deezer.com/playlist/' + p.id + '/tracks?limit=100'); await sleep(200);
    const T = ((j && j.data) || []).filter(x => x && x.title && x.artist), first = new Set(T.slice(0, 50).map(x => x.id || x.title)); if (!T.length) continue;
    if ([...seen.values()].some(o => o && [...first].filter(x => o.has(x)).length > first.size * .8)) continue;
    seen.set('list ' + p.id, new Set(T.map(x => x.id || x.title))); if (who) seen.set('by ' + who, null);
    L.push({ w: p.fans >= 10 ? 1 : .5, fans: p.fans, name: p.title, T: T.map(x => [x.title_short || x.title, x.artist.name, x.md5_image || (x.album || {}).md5_image || '', x.id, x.duration, x.artist.id]) });
  }
  return L;
}
/* ---------- the station's style ----------
   Style words per artist, 50 songs or 40 artists a question, one question every second and a half. TAGSTOP and the tidying are the app's own (loadTags in www/index.html): the
   words must read the same on both sides */
const TAGSTOP = /^(seen live|favou?rites?|.*\d{2,4}s?$|british|american|english|uk|usa|canadian|german|french|male vocalists?|female vocalists?|singer songwriter|.*award.*|billboard.*|.*fire victim)$/;
/* What was learned is kept beside the lists (style.json: artist -> [day, words]) for a month, so after the first night only new artists are asked about,
   and a night when ListenBrainz turns the job away still has the words. Two questions in a row without an answer and it stops asking until tomorrow */
async function styleWords(stations) {
  const today = Math.floor(Date.now() / 864e5), had = (await get(PREV.replace(/[^/]*$/, 'style.json'), 1)) || {}, know = {};
  const want = new Map(); for (const L of stations) for (const c of L) { const a = norm(lead(c.a)); if (!want.has(a)) want.set(a, []); if (want.get(a).length < 3) want.get(a).push([lead(c.a), c.t]) }
  for (const k of want.keys()) if (had[k]) know[k] = had[k];
  for (const k in had) if (k[0] === '~' && today - had[k][0] < 60) know[k] = had[k];  /* how a song sounds: see moods */
  /* an artist nobody has tagged yet is asked about again after a week */
  const ask = [...want].filter(([k]) => !know[k] || today - know[k][0] > (know[k][1].length ? 30 : 7)).flatMap(([k, L]) => L.map(x => [k, x])), id = {}, of = {}; let miss = 0;
  for (let i = 0; i < ask.length && miss < 2; i += 50) { const p = ask.slice(i, i + 50), j = await get('https://labs.api.listenbrainz.org/acr-lookup/json', 2, p.map(([, x]) => ({ artist_credit_name: x[0], recording_name: x[1] })));
    miss = j ? 0 : miss + 1; for (const [k] of j ? p : []) if (!(k in id)) id[k] = ''; for (const x of j || []) { const k = p[x.index] && p[x.index][0], m = (x.artist_mbids || [])[0]; if (k && m && !id[k]) id[k] = m } await sleep(1500) }
  for (const k in id) if (id[k]) (of[id[k]] = of[id[k]] || []).push(k); else know[k] = [today, []];
  const ids = Object.keys(of); miss = 0;
  for (let i = 0; i < ids.length && miss < 2; i += 40) { const L = ids.slice(i, i + 40), j = await get('https://api.listenbrainz.org/1/metadata/artist/?artist_mbids=' + L.join(',') + '&inc=tag', 2); miss = j ? 0 : miss + 1; if (!j) continue;
    const T = {}; for (const x of j) { const n = {}; for (const g of ((x && x.tag) || {}).artist || []) { const w = String(g.tag || '').toLowerCase().replace(/[-_]/g, ' ').trim(); if (w && w.length < 28 && !TAGSTOP.test(w)) n[w] = (n[w] || 0) + (+g.count || 1) }
      const W = Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 8), s = W.reduce((a, y) => a + y[1], 0); T[x.artist_mbid] = W.map(y => [y[0], Math.round(y[1] / s * 1000) / 1000]) }
    for (const m of L) for (const k of of[m]) know[k] = [today, T[m] || []]; await sleep(1500) }
  if (miss) console.log('  ListenBrainz is not answering: the style words already known are used');
  const out = {}; for (const k in know) if (know[k][1].length) out[k] = know[k][1];
  console.log(`style words for ${Object.keys(out).length} of ${want.size} artists, ${ask.length ? new Set(ask.map(x => x[0])).size : 0} asked about tonight`); return { tags: out, know };
}
/* ---------- the year a song first came out ----------
   What MusicBrainz says (through ListenBrainz, 50 songs a question). When that is missing or too late for the station, the earliest of that, Deezer's date for
   the record (DEEZER songs a night) and, still missing or too late, Apple's (three seconds apart, APPLE songs a night). Kept in years.json beside the
   lists as [day, year, who has spoken: 1 Deezer, 2 Apple, 4 MusicBrainz], so only new songs are asked about */
const APPLE = +(process.env.APPLE || 300), DEEZER = 900;
async function years(want, late) {
  const today = Math.floor(Date.now() / 864e5), had = (await get(PREV.replace(/[^/]*$/, 'years.json'), 1)) || {}, know = {}; let miss = 0, n = 0;
  for (const k of want.keys()) if (had[k]) know[k] = had[k];
  const ask = [...want].filter(([k]) => !know[k] || (!know[k][1] && today - know[k][0] > 7));
  for (let i = 0; i < ask.length && miss < 2; i += 50) { const p = ask.slice(i, i + 50), j = await get('https://labs.api.listenbrainz.org/acr-lookup/json', 2, p.map(([, c]) => ({ artist_credit_name: lead(c.a), recording_name: c.t.replace(/\s*[(\[].*$/, '') || c.t })));
    miss = j ? 0 : miss + 1; if (!j) continue; await sleep(1500); const id = {}; for (const x of j) if (p[x.index] && x.recording_mbid) id[p[x.index][0]] = x.recording_mbid;
    const ids = [...new Set(Object.values(id))], m = ids.length ? await get('https://api.listenbrainz.org/1/metadata/recording/?recording_mbids=' + ids.join(','), 2) : {}; miss = m ? 0 : miss + 1; if (!m) continue;
    for (const [k] of p) { const y = +String(((m[id[k]] || {}).recording || {}).first_release_date || '').slice(0, 4) || 0; know[k] = [today, y, y ? 4 : 0]; n++ } await sleep(1500) }
  /* two questions in a row without an answer, and that service is left alone until tomorrow */
  const step = async (bit, max, ms, ask) => { let miss = 0, done = 0; for (const [k, c] of late(k => (know[k] || [])[1] || 0).filter(([k, c]) => !(((know[k] || [])[2] || 0) & bit) && (bit > 1 || c.tid)).slice(0, max)) {
    if (miss > 1) break; const L = await ask(c); await sleep(ms); miss = L ? 0 : miss + 1; if (!L) continue; done++; const Y = L.map(d => +String(d || '').slice(0, 4)).concat((know[k] || [])[1] || []).filter(Boolean); know[k] = [today, Y.length ? Math.min(...Y) : 0, ((know[k] || [])[2] || 0) | bit] } return done };
  const d = await step(1, DEEZER, 150, async c => { const x = await get('https://api.deezer.com/track/' + c.tid, 2); return x && [x.release_date || (x.album || {}).release_date] });
  const a = await step(2, APPLE, 3000, async c => { const j = await get('https://itunes.apple.com/search?media=music&entity=song&limit=10&country=US&term=' + encodeURIComponent(lead(c.a) + ' ' + c.t.replace(/\s*[(\[].*$/, '')), 2);
    return j && (j.results || []).filter(r => norm(lead(r.artistName)) === norm(lead(c.a)) && norm(r.trackName) === norm(c.t)).map(r => r.releaseDate) });
  console.log(`years for ${Object.values(know).filter(x => x[1]).length} of ${want.size} songs, ${n} asked about tonight, ${d} of them of Deezer and ${a} of Apple`);
  /* past: Deezer dates the record, and a record of 2011 is often an older one sold again. For a station of the past its word alone proves nothing after 1999 */
  return { of: (k, past) => { const [, y, who] = know[k] || []; return !y || (past && who === 1 && y > 1999) ? 0 : y }, know };
}
/* how a station's likely opening songs sound (AcousticBrainz, measured from the recordings): 'sad' or 'loud' for those that clearly are, nothing for the rest. One question per 50 songs,
   and one per 25 recordings. A song nobody measured goes by its artist's words */
const GLOOM = /^(sad|sadcore|slowcore|gloomy|melancholic|melancholy|dark wave|darkwave|goth|gothic rock|depressive)$/;
async function moods(L, kind, tags, know) {
  const out = new Set(), id = {}, today = Math.floor(Date.now() / 864e5);
  for (let i = 0; i < L.length; i += 50) { const p = L.slice(i, i + 50), j = await get('https://labs.api.listenbrainz.org/acr-lookup/json', 2, p.map(([, c]) => ({ artist_credit_name: lead(c.a), recording_name: c.t.replace(/\s*[(\[].*$/, '') || c.t }))); for (const x of j || []) if (p[x.index] && x.recording_mbid) id[x.recording_mbid] = p[x.index][0]; await sleep(1500) }
  const ids = Object.keys(id), told = new Set();
  for (let i = 0; i < ids.length; i += 25) { const j = await get('https://acousticbrainz.org/api/v1/high-level?recording_ids=' + ids.slice(i, i + 25).join(';'), 2); await sleep(1000);
    for (const m in j || {}) { const h = ((j[m] || {})[0] || {}).highlevel, v = x => ((h['mood_' + x] || {}).all || {})[x] || 0; if (!h || !id[m]) continue; told.add(id[m]); if (kind === 'sad' ? v('sad') - v('happy') > .3 : v('party') > .6 || v('aggressive') > .6) out.add(id[m]); know['~' + kind + ' ' + id[m]] = [today, [], +out.has(id[m])] } }
  /* what was learned on an earlier night counts when nobody answers tonight */
  for (const [k] of L) { const x = know['~' + kind + ' ' + k]; if (x && !told.has(k)) { told.add(k); if (x[2]) out.add(k) } }
  if (kind === 'sad') for (const [k, c] of L) if (!told.has(k) && (tags[norm(lead(c.a))] || []).slice(0, 4).some(x => GLOOM.test(x[0]))) out.add(k);
  return out;
}
/* a song's length in seconds and its cover, for one no playlist brought (radio and the chart do not say): Deezer's best known recording of that name */
/* 30 Dec: the exact question finds nothing for a third of the blues, bluegrass and house songs that the plain one finds, and Tune in leaves out a song without a length */
const flatA = s => norm(String(s || '').replace(/["“”'’´`]/g, '')).replace(/^the /, ''), flatT = s => norm(String(s || '').replace(/["“”'’´`]/g, '')), OTHER = /\b(live|remix(ed)?|mix|edit|acoustic|demo|take \d+|instrumental|karaoke|sped|slowed)\b/i;
function lengthIn(L, c) {
  const a = flatA(lead(c.a)), whole = flatA(c.a), t = flatT(c.t), same = n => { const x = flatA(n); return x && (x === a || x === whole || (' ' + a + ' ').includes(' ' + x + ' ') || (' ' + x + ' ').includes(' ' + a + ' ')) };
  const F = (L || []).filter(x => x.artist && x.duration && same(x.artist.name) && flatT(x.title) === t); return F.find(x => OTHER.test(x.title) === OTHER.test(c.t)) || null;
}
async function lengthOf(c) {
  const t = c.t.replace(/\s*[(\[].*$/, '') || c.t;
  for (const q of [`artist:"${lead(c.a)}" track:"${t}"`, lead(c.a).replace(/["“”]/g, '') + ' ' + t]) {
    const j = await get('https://api.deezer.com/search?limit=15&q=' + encodeURIComponent(q), 2); await sleep(120);
    const x = lengthIn(j && j.data, c); if (x) { c.s = x.duration; c.cv = c.cv || x.md5_image || (x.album || {}).md5_image || ''; return } }
}
/* one song, one place on the list, whoever plays it ('Wonderwall' by a covers band); in classical music the work's number says it ('Op. 27 No. 2') */
const work = t => { const m = /\b(op|k|kv|bwv|woo|hwv|rv|d|l|s)\b\.? ?(\d+)(?:,? no\.? ?(\d+))?/i.exec(t); return m && /[:,]|sonata|suite|concerto|symphony/i.test(t) ? (m[1] + ' ' + m[2] + ' ' + (m[3] || '')).toLowerCase() : norm(t) };
/* the newest songs of an artist on the list, to fill a station of today's music that is short: the best known of the last two records */
async function newest(name, from) {
  const s = await get('https://api.deezer.com/search/artist?limit=5&q=' + encodeURIComponent(name), 2), x = ((s && s.data) || []).find(x => norm(x.name) === norm(name)); await sleep(200); if (!x) return [];
  const j = await get('https://api.deezer.com/artist/' + x.id + '/albums?limit=60', 2), out = []; await sleep(200);
  for (const b of ((j && j.data) || []).filter(b => b.record_type !== 'compile' && +String(b.release_date || '').slice(0, 4) >= from).sort((p, q) => p.release_date < q.release_date ? 1 : -1).slice(0, 2)) {
    const l = await get('https://api.deezer.com/album/' + b.id + '/tracks?limit=40', 2); await sleep(200);
    out.push(...((l && l.data) || []).filter(t => t.title && t.artist && norm(t.artist.name) === norm(name)).sort((p, q) => (q.rank || 0) - (p.rank || 0)).slice(0, 2).map(t => [t.title_short || t.title, t.artist.name, b.md5_image || t.md5_image || '', +b.release_date.slice(0, 4)])) }
  return out;
}
/* what a song of a two-language station is sung in: its artist's style words first, then its letters, then where it was found */
function tongue(c, T) {
  const w = re => (T || []).reduce((n, [g, x]) => n + (re.test(g) ? x : 0), 0), j = w(/^j |japan|anime|shibuya|vocaloid|city pop/), k = w(/^k |korea| k pop/), x = c.t + ' ' + c.a;
  if (j !== k) return j > k ? 'ja' : 'ko';
  return /[\u3040-\u30ff]/.test(x) ? 'ja' : /[\uac00-\ud7af]/.test(x) ? 'ko' : (c.lg || {}).ja > ((c.lg || {}).ko || 0) ? 'ja' : (c.lg || {}).ko ? 'ko' : '';
}
/* how the list is laid out: about one song in four is new tonight, spread from the third place on, one from outside the station's years at every eighth (or fifth).
   No artist comes back within four songs, a part of the station's promise (part: film or classical, Korean or Japanese) comes when its turn is due, and no() keeps a song out of
   the place i; what cannot be had gives way in that order, last first */
function lay(L, isNew, isOld, every = 8, who = () => '', part = () => '', no = () => false) {
  const N = L.filter(isNew), O = L.filter(x => !isNew(x) && isOld(x)), B = L.filter(x => !isNew(x) && !isOld(x)), out = [], all = {}, had = {}; for (const x of L) all[part(x)] = (all[part(x)] || 0) + 1;
  for (let i = 0; out.length < L.length; i++) {
    const q = i % every === every - 1 && O.length ? O : i % 4 === 2 && N.length ? N : B.length ? B : N.length > O.length ? N : O;
    const due = Object.keys(all).filter(p => (had[p] || 0) < all[p]).sort((a, b) => ((had[a] || 0) + .5) / all[a] - ((had[b] || 0) + .5) / all[b])[0], near = out.slice(-4).map(who);
    /* a turn for one from outside the years may be new as well, right after another new one; between turns they wait */
    const turn = i % every === every - 1 && L.some(x => isOld(x) && !out.includes(x)), yr = x => !!isOld(x) === turn;
    const far = x => !who(x) || !near.includes(who(x)), Q = [q, ...[B, O, N].filter(x => x !== q && x.length && (x !== N || turn || i > 1 && !isNew(out[i - 1])))];
    let x; for (const ok of [x => part(x) === due && far(x) && !no(x, i) && yr(x), x => far(x) && !no(x, i) && yr(x), x => part(x) === due && far(x) && !no(x, i), x => far(x) && !no(x, i), far, () => true]) { for (const g of Q) { const j = g.findIndex(ok); if (j >= 0) { x = g.splice(j, 1)[0]; break } } if (x) break }
    had[part(x)] = (had[part(x)] || 0) + 1; out.push(x) }
  /* the end of the list may be left with one artist twice in a row: the second changes places with an earlier song of its part, after the first ten */
  const by = i => out[i] ? who(out[i]) : '', free = (x, i) => !who(x) || ![i - 2, i - 1, i + 1, i + 2].some(n => by(n) === who(x));
  for (let i = out.length - 1; i > 10; i--) if (who(out[i]) && by(i - 1) === who(out[i])) for (let j = i - 3; j > 10; j--) if (part(out[j]) === part(out[i]) && free(out[i], j) && free(out[j], i)) { [out[i], out[j]] = [out[j], out[i]]; break }
  return out;
}
/* A word belongs to a station by how many of its artists carry it, less when the other stations' artists carry it as much ('rock' says little,
   'shoegaze' a lot). An artist carrying one of the style names the station searches for counts fully, others a quarter, so a few metal bands in
   listeners' pop-punk playlists do not turn the station's style to metal. An artist's fit is the share of their own words that belong */
function styles(cands, tags) {
  const D = {}, all = {};
  for (const id in cands) {
    const core = new Set(ST[id].q.map(q => q.replace(/-/g, ' ').replace(/\b(hits|new|classics?|essentials|modern|late night|slow jams|\d+s)\b/g, '').replace(/\s+/g, ' ').trim()).flatMap(q => [q, q.replace(/s$/, '')]).filter(Boolean)), d = D[id] = {}; let n = 0, m = 0;
    for (const a of new Set(cands[id].map(c => norm(lead(c.a))))) { const T = tags[a]; if (!T) continue; const w = T.some(x => core.has(x[0])) ? 1 : .25; m++; n += w; for (const [g] of T) d[g] = (d[g] || 0) + w }
    for (const g in d) d[g] = d[g] < 1.2 ? 0 : d[g] / n; if (m < 6) D[id] = null; else for (const g in d) all[g] = (all[g] || 0) + d[g];
  }
  const out = {};
  for (const id in D) { const d = D[id]; if (!d) { out[id] = null; continue }
    for (const g of ST[id].w || []) d[g] = Math.max(d[g] || 0, .2);
    const R = {}, own = g => (ST[id].w || []).includes(g), L = Object.keys(d).map(g => [g, own(g) ? 1 : Math.min(1, d[g] / .2) * Math.min(1, 1.25 * d[g] / (d[g] + (all[g] - d[g]) * .35)) || 0]).filter(x => x[1] >= .1).sort((a, b) => b[1] * Math.sqrt(d[b[0]]) - a[1] * Math.sqrt(d[a[0]])).slice(0, 24).map(x => [x[0], Math.round(x[1] * 100) / 100]);
    for (const [g, r] of L) R[g] = r; const fit = a => tags[a] ? tags[a].reduce((s, [g, x]) => s + x * (R[g] || 0), 0) : null;
    /* the limit is each station's own: well under what its middle artist scores, never strict on a broad station */
    const F = [...new Set(cands[id].map(c => norm(lead(c.a))))].map(fit).filter(x => x != null).sort((a, b) => a - b);
    out[id] = { g: L, f: ST[id].f || Math.round(Math.min(.3, Math.max(.1, F[F.length >> 1] * .5)) * 100) / 100, fit } }
  return out;
}
async function main() {
  const prev = (await get(PREV, 2)) || { st: {} };
  const chart = ((await get('https://rss.marketingtools.apple.com/api/v2/us/music/most-played/100/songs.json')) || { feed: { results: [] } }).feed.results
    .map((x, i) => ({ t: x.name, a: x.artistName, r: i, g: (x.genres || []).map(g => g.name), h: (x.genres || []).some(g => +g.genreId === 8) })).filter(x => !x.h);  /* 8: Apple's holiday shelf, the same number in every country */
  const today = Math.floor(Date.now() / 864e5), out = { at: new Date().toISOString(), day: today, st: {} }, xmCache = {}, got1 = {}, weak = [], djIn = { no: {}, part: {} };
  for (const [id, d] of Object.entries(ST)) {
    if (process.env.ONLY && !process.env.ONLY.split(',').includes(id)) { if (prev.st[id]) out.st[id] = prev.st[id]; continue }  /* a trial of a few stations */
    const S = new Map(), add = (t, a, w, ty, cv, lg, tid, x = {}) => {
      t = label(undup(String(t || '').replace(/^#\d+\s+/, '').replace(/\s*\((\d\d|played by [^)]*)\)?$/i, ''))); a = credit(a);  /* radio logs write the year after a title, 'Cars (80)', and a countdown its place before it, '#1 Levels' */
      if (!t || !a || HOL.test(t) || (HOLA.test(t) && !/three dog night/i.test(a)) || BAD.test(t) || /live@/i.test(t + a) || /^(various( artists)?|anon(ymous)?|traditional)$/i.test(a) || (id !== 'S17' && /\b(philharmonic|symphony) orchestra\b/i.test(t))) return; const k = key(t, a); if (!k || k.startsWith('|')) return;
      const c = S.get(k) || { t, a, w: 0, by: {} }; c.w += w; c.by[ty] = (c.by[ty] || 0) + w; c.cv = c.cv || cv; c.tid = c.tid || tid; if (lg) { c.lg = c.lg || {}; c.lg[lg] = (c.lg[lg] || 0) + 1 } c.s = c.s || x.s; c.aid = c.aid || x.aid; if (x.half) { c.half = c.half || {}; c.half[x.half] = (c.half[x.half] || 0) + w } S.set(k, c);
    };
    const seen = new Map(), halves = Object.entries(d.half || {}), halfBy = f => (halves.find(([, h]) => f(h)) || [])[0];
    let nx = 0, nd = 0; const on = {};  /* on: how many listener playlists each artist is in */
    for (const ch of d.xm || []) {
      const L = xmCache[ch] || (xmCache[ch] = await xm(ch)); nx += L.length; const n = {};
      for (const [t, a] of L) { const k = key(t, a); n[k] = (n[k] || 0) + 1; if (n[k] <= 4) add(t, a, 2, 'r', '', /kpop/.test(ch) && 'ko', 0, { half: halfBy(h => h.xm === ch) }) }
    }
    for (const x of chart) if ((d.ap || []).some(g => x.g.includes(g))) add(x.t, x.a, 3 + (100 - x.r) / 25, 'c', '', x.g.includes('J-Pop') ? 'ja' : x.g.includes('K-Pop') && 'ko', 0, { half: halfBy(h => x.g.includes(h.ap)) });
    for (const q of d.q) for (const { w, T: L, fans, name } of await dz(q, d, seen)) { nd++; if (process.env.SHOW) console.log(`  ${id} ${q}: ${fans} ${name}`); const once = new Set(); for (const [t, a, cv, tid, s, aid] of L) { const k = key(t, a); if (!once.has(k)) { once.add(k); add(t, a, w, 'p', cv, /^j-?pop/.test(q) ? 'ja' : /^k-?pop/.test(q) && 'ko', tid, { s, aid, half: halfBy(h => h.q.includes(q)) }) } }
      for (const a of new Set(L.map(x => norm(lead(x[1]))))) on[a] = (on[a] || 0) + 1 }
    /* one listener playlist alone is not enough to make the list; between equals, the artist more playlists agree on goes first */
    const by = c => on[norm(lead(c.a))] || 0, all = [...S.entries()].sort((a, b) => b[1].w - a[1].w || by(b[1]) - by(a[1])), ok = all.filter(([, c]) => c.w >= 2);
    got1[id] = { all, ok, nx, nd, on };
  }
  /* the style of every station first (a word is judged against the other stations), then the picks. The 220 strongest candidates are enough */
  const top = Object.fromEntries(Object.entries(got1).map(([id, x]) => [id, x.all.slice(0, 220).map(y => y[1])])), sw = await styleWords(Object.values(top)), sty = styles(top, sw.tags);
  const want = new Map(), in1 = (d, y) => !d.y || !y || (y >= d.y[0] && y <= d.y[1]);
  const proven = (id, x) => { const h = Object.keys(ST[id].half || {}).filter(p => ST[id].half[p].y); /* 30 Dec: each part by itself, or the newest decade, whose songs fewer lists share, is never asked about */ return h.flatMap(p => x.all.filter(([, c]) => (c.half || {})[p]).slice(0, Math.max(40, Math.round(90 / h.length)))) };
  for (const [id, x] of Object.entries(got1)) for (const [k, c] of x.all.slice(0, ST[id].y ? 220 : 90).concat(proven(id, x))) if (!want.has(k)) want.set(k, c);
  /* Apple is asked where it can change the answer: a song too late for a station of the past, or one with no year where years matter */
  const yr = await years(want, of => { const L = new Map(); for (let i = 0; i < 220; i++) for (const [id, x] of Object.entries(got1)) { const d = ST[id], e = d.y && x.all[i]; if (e && (!of(e[0]) || (d.y !== NOW && of(e[0]) > d.y[1]))) L.set(e[0], e[1]) }
    for (const [id, x] of Object.entries(got1)) if (Object.values(ST[id].half || {}).filter(h => h.y).length > 1) for (const [k, c] of proven(id, x)) { const Y = of(k); if (!Y || !Object.keys(c.half).some(p => { const y = ST[id].half[p].y; return y && Y >= y[0] && Y <= y[1] })) L.set(k, c) } return [...L] });
  for (const [id, { all: all0, ok: ok0, nx, nd, on }] of Object.entries(got1)) {
    const d = ST[id], y = sty[id], off = new Set(), by = c => on[norm(lead(c.a))] || 0;
    /* an artist with no style words stays, and so does one that a third of the style's playlists name, whatever the words say (Michael McDonald on yacht rock) */
    const fits = c => { const f = y && y.fit(norm(lead(c.a))); const T = d.core && sw.tags[norm(lead(c.a))]; if (T && T.length > 1 && !T.some(x => d.core.test(x[0]))) { off.add(lead(c.a)); return false } if (f == null || f >= y.f || by(c) >= Math.max(3, nd / 3)) return true; off.add(lead(c.a)); return false };
    /* where years matter, only songs whose year was asked about */
    const may = x => fits(x[1]) && (!d.y || want.has(x[0])), all = all0.filter(may), ok = ok0.filter(may);
    /* a style few lists agree on (lo-fi playlists rarely share songs) takes single-playlist songs to fill up */
    if (ok.length < KEEP) ok.push(...all.filter(([, c]) => c.w < 2).slice(0, KEEP - ok.length));
    const P = prev.st[id] || {}, was = new Set((P.s || []).map(x => key(label(undup(x[0])), credit(x[1])))), rest = new Set(P.r || []);
    const ty = c => Object.entries(c.by).sort((a, b) => b[1] - a[1])[0][0];
    const pick = [], got = new Set(), works = new Set(), per = {}, nh = {}; let nr = 0, nw = 0;
    const home = c => (Object.entries(c.half || {}).sort((a, b) => b[1] - a[1])[0] || [''])[0];
    /* side: which side of the station's years a song falls on (0 inside or unknown); each side has its share. floor: fill to FLOOR whatever the year */
    const side = k => { const Y = yr.of(k, d.y !== NOW); return in1(d, Y) ? 0 : Y < d.y[0] ? 1 : 2 }, out1 = [0, 0, 0]; let floor = false;
    /* which part of the station's promise a song is: its language, or the part most of its lists were found for (see half) */
    const lang = (c, k) => { if ((d.l || '').includes(' ')) return tongue(c, sw.tags[norm(lead(c.a))]); const p = home(c); if (!p) return ''; const Y = d.half[p].y; return !Y || (yr.of(k, true) >= Y[0] && yr.of(k, true) <= Y[1]) ? p : '' };
    const take = (L, max, cap = d.r || RADIO, only) => { for (const [k, c] of L) {
      if (pick.length >= max) return; const a = norm(lead(c.a)), r = ty(c) === 'r', o = side(k);
      if (got.has(k) || works.has(work(c.t)) || (per[a] || 0) >= PER_ARTIST || (r && nr >= cap) || (only && !only(k, c))) continue; const one = d.few && d.few[0].test(c.a); if (one && nw >= d.few[1]) continue; const h = home(c); if (h && nh[h] >= (d.half[h].max || KEEP)) continue;
      if (o && !floor && out1[o] >= Math.round(KEEP * d.y[1 + o])) continue; out1[o]++; nw += one ? 1 : 0;
      got.add(k); works.add(work(c.t)); per[a] = (per[a] || 0) + 1; nr += r; nh[h] = (nh[h] || 0) + 1; pick.push([k, c]);
    } };
    /* about three quarters stay (the strongest of last night's that are still named somewhere), then new ones; a song that just left
       rests a few nights, or the same 15 would trade places every other night. Radio fills at most half while other lists can fill
       the rest. A style with few songs brings back rested ones rather than shrinking. */
    const old = ok.filter(([k]) => was.has(k)), fresh = ok.filter(([k]) => !was.has(k));
    /* a station that sings in two languages keeps SIDE places for each: up to 15 of last night's and the rest new, before anything else is chosen */
    const all1 = fresh.concat(all.filter(([k, c]) => c.w < 2 && !was.has(k))), parts = (d.l || '').includes(' ') ? d.l.split(' ').map(l => [l, SIDE]) : Object.entries(d.half || {}).map(([p, h]) => [p, h.n]);
    /* rested songs come back longest rested first (the list of them has the latest first) */
    const back = L => { const R = P.r || []; return L.slice().sort((x, y) => R.indexOf(y[0]) - R.indexOf(x[0])) };
    /* held: last night's, also those only one playlist names */
    const held = all.filter(([k]) => was.has(k)), share = (n, only) => { const room = () => pick.length + n - pick.filter(([k, c]) => only(k, c)).length; if (was.size) take(held, room() - Math.round(n / 4), KEEP, only); take(all1.filter(([k]) => !rest.has(k)), room(), KEEP, only); take(back(all1), room(), KEEP, only); take(held, room(), KEEP, only) };
    for (const [p, n] of parts) share(n, (k, c) => lang(c, k) === p);
    /* and one with a share for older classics, or for the bands that came after, fills it */
    if (d.y) for (const o of [1, 2]) if (d.y[1 + o]) share(Math.round(KEEP * d.y[1 + o]), k => side(k) === o);
    const kept = () => pick.filter(([k]) => was.has(k)).length;
    if (was.size) for (const L of [old, held]) take(L, Math.min(KEEP, pick.length + KEEP - NEW - kept()));
    take(fresh.filter(([k]) => !rest.has(k)), KEEP);
    take(all.filter(([k]) => !was.has(k) && !rest.has(k)), KEEP);
    /* a station of today's music that has run out of songs not heard here lately asks what its own artists have put out since */
    let nf = 0; for (const a of d.y === NOW && pick.length < KEEP ? new Set(ok.slice(0, 120).map(([, c]) => lead(c.a))) : []) {
      if (pick.length >= KEEP || nf >= 24) break; if ((per[norm(a)] || 0) >= PER_ARTIST) continue; nf++;
      const F = (await newest(a, d.y[0])).map(([t, w, cv, Y]) => [key(t, w), { t, a: w, w: 1.5, by: { n: 1.5 }, cv }, Y]).filter(([k, c]) => !HOL.test(c.t) && !BAD.test(c.t) && !was.has(k) && !rest.has(k));
      for (const [k, , Y] of F) if (!yr.of(k)) yr.know[k] = [today, Y, 1]; take(F, KEEP) }
    if (nf) console.log(`  ${id}: short of songs not heard lately, asked for the newest of ${nf} artists`);
    take(back(fresh), KEEP); take(ok, KEEP); take(all, KEEP, KEEP);
    if (pick.length < FLOOR) { floor = true; take(ok, FLOOR, KEEP); take(all, FLOOR, KEEP) }
    const added = Object.fromEntries((P.s || []).map(x => [key(label(undup(x[0])), credit(x[1])), x[5] || 0])), S1 = pick.sort((a, b) => b[1].w - a[1].w || by(b[1]) - by(a[1]));
    const wrong = d.mood ? await moods(S1, d.mood, sw.tags, sw.know) : new Set();
    const laid = lay(S1, ([k]) => !was.has(k), ([k]) => side(k), d.y ? Math.round(1 / Math.max(d.y[2], d.y[3], 1 / 8)) : 8, ([, c]) => norm(lead(c.a)), ([k, c]) => parts.length ? lang(c, k) : '', ([k], i) => i < 10 && wrong.has(k));
    /* for the DJ order (dj.js), which comes last: what may not open the station, and which part of its promise each song is */
    djIn.no[id] = Object.fromEntries([...wrong].map(k => [k, 1])); djIn.part[id] = parts.length ? Object.fromEntries(laid.map(([k, c]) => [k, lang(c, k) || ''])) : {};
    const len = new Map((P.s || []).map(x => [key(label(undup(x[0])), credit(x[1])), x[6]])); for (const [k, c] of laid) { c.s = c.s || len.get(k); if (!c.s) await lengthOf(c) }
    /* the fourth is the cover's number at Deezer, when a playlist named the song (older versions of the app read the first three) */
    const songs = laid.map(([k, c]) => [c.t, c.a, ty(c), /^[0-9a-f]{32}$/.test(c.cv || '') ? c.cv : '', yr.of(k, d.y && d.y !== NOW), was.has(k) ? added[k] || 0 : today, c.s || 0]);
    /* 'Sam & Dave' stays whole; 'Morgan Wallen & someone' is Morgan Wallen, who is on the list by that name too */
    const arts = {}, know = {}, solo = new Set(ok.map(([, c]) => c.a)); for (const [, c] of ok.slice(0, 120)) { const a = /,|\b[Ff](ea)?t\b|\bx\b/.test(c.a) || solo.has(lead(c.a)) ? lead(c.a) : c.a; arts[a] = (arts[a] || 0) + c.w; const x = know[a] = know[a] || {}; x.on = x.on || c.by.r || c.by.c; if (norm(a) === norm(c.a)) x.id = x.id || c.aid; x.h = x.h || home(c) }
    /* an artist leads a station (it starts from them) with radio or the chart behind them, or 500 followers of their own. When Deezer does not answer nobody is turned away */
    const lead12 = [], small = [], led = {}; for (const [a] of Object.entries(arts).sort((a, b) => b[1] - a[1])) { if (lead12.length >= 12) break; const x = know[a]; let n = LEAD; if (x.h && (led[x.h] || 0) >= Math.ceil(d.half[x.h].n / 5)) continue;  /* each part of the promise leads by its share */
      if (!x.on && x.id) { const j = await get('https://api.deezer.com/artist/' + x.id, 2); await sleep(120); if (j && j.nb_fan != null) n = +j.nb_fan } (n >= LEAD ? lead12 : small).push(a); if (n >= LEAD) led[x.h] = (led[x.h] || 0) + 1 }
    if (small.length) console.log(`  ${id}: too few followers to lead: ${small.join(', ')}`);
    out.st[id] = { s: songs, a: lead12.concat(small.slice(0, Math.max(0, 4 - lead12.length))), n: pick.filter(([k]) => !was.has(k)).length,
      r: [...was].filter(k => !got.has(k)).concat(P.r || []).filter((k, i, L) => !got.has(k) && L.indexOf(k) === i).slice(0, REST), ...(y ? { g: y.g, f: y.f } : P.g ? { g: P.g, f: P.f } : {}), ...(d.l ? { l: d.l } : {}), ...(d.y ? { y: d.y } : {}) };
    console.log(`${id}: ${songs.length} songs (${out.st[id].n} new), from ${nx} radio plays, ${nd} playlists; top: ${out.st[id].a.slice(0, 4).join(', ')}`);
    console.log(`  style: ${y ? y.g.slice(0, 5).map(x => x[0]).join(', ') + ' (limit ' + y.f + ')' : 'too few style words, not checked'}; left off: ${[...off].slice(0, 12).join(', ') || 'nobody'}`);
    if (d.y || parts.length) console.log(`  ${d.y ? `years ${d.y[0]}-${d.y[1]}: ${out1[0]} inside (${pick.filter(([k]) => !yr.of(k, d.y !== NOW)).length} unknown), ${out1[1]} older, ${out1[2]} newer` : parts.map(([p]) => p + ' ' + pick.filter(([k, c]) => lang(c, k) === p).length).join(', ')}`);
    if (d.mood) console.log(`  not among the first ten (${d.mood}): ${laid.filter(([k]) => wrong.has(k)).map(([, c]) => c.t).join(', ') || 'nobody'}`);
    if (songs.length < MINSONGS || (was.size && out.st[id].n < MINNEW)) { weak.push(`${id}: ${songs.length} songs, ${out.st[id].n} new`); if (songs.length < MINSONGS && prev.st[id]) { out.st[id] = prev.st[id]; console.log(`  ${id}: too few tonight, kept last night's`) } }
  }
  /* a few weak stations: publish the rest and say so. Most of them weak: the sources have dried up, and an old list under a new date would hide it */
  if (weak.length > Object.keys(got1).length / 2) throw new Error('the sources have dried up, nothing published:\n' + weak.join('\n'));
  if (weak.length) out.weak = weak;
  fs.mkdirSync(require('path').dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(out)); fs.writeFileSync(require('path').join(require('path').dirname(OUT), 'lay.json'), JSON.stringify(djIn)); fs.writeFileSync(require('path').join(require('path').dirname(OUT), 'style.json'), JSON.stringify(sw.know)); fs.writeFileSync(require('path').join(require('path').dirname(OUT), 'years.json'), JSON.stringify(yr.know));
}
if (require.main === module) main().catch(e => { console.error(e); process.exit(1) });
module.exports = { ST, lengthOf, lengthIn, work, undup, styles, key, norm, lead, lay, tongue, credit, label };
