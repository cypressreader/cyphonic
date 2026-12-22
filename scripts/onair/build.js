#!/usr/bin/env node
/* 9.9 'On the air': the nightly job that fills Cyren's 21 curated stations. For each station it reads three kinds of free,
   public lists: what radio channels of that style played over the last day (xmplaylist's open log), Apple's US most-played
   chart filtered by Apple's own genre, and listeners' Deezer playlists of that style. A song counts for more the more lists name
   it; a song only one listener playlist names is left out. Each station keeps about three quarters of last night's songs and
   takes about a quarter new ones, so it moves with the music without turning over all at once.
   Every artist's style words (free, written by music fans on MusicBrainz, read through ListenBrainz) are set against the station's:
   an artist who shares too little of the station's style is left off its list, and the station's style words go into the file,
   so the app can hold the music it adds beside the list to the same style.
   Output: onair.json (stations by id: s songs [[title, artist, source type]], a the artists most named, g the station's style
   words with how much each says 'this station' [[word, 0-1]], f the least a fitting artist scores on them, l its language if it
   has one), written to OUT. Stops with an error, and writes nothing, when the sources have dried up; a station that is weak on
   its own keeps last night's list and is named under 'weak', so the workflow and the morning check raise an alert.
   Channel names are never written out: the app only says what KIND of list a song came from. Run: node scripts/onair/build.js */
const fs = require('fs');
const OUT = process.env.OUT || 'out/onair.json', PREV = process.env.PREV || 'https://raw.githubusercontent.com/cypressreader/cyphonic/onair/onair.json';
const KEEP = 60, NEW = 15, PER_ARTIST = 3, REST = 45, RADIO = 30, PAGES = 5, MINSONGS = 20, MINNEW = 3;
/* q: Deezer playlist searches (their style names also anchor the station's style), xm: radio channels, ap: Apple genre names (the US
   chart only carries mainstream ones), r: most songs radio may fill (30 unless its channel is broader than the station), f: the style limit, set
   by hand where the usual one turns away artists the station is about, l: the languages the station sings in */
const ST = {
  S01: { q: ['synthwave', '80s synth pop', 'new wave classics'], xm: ['80son8', '1stwave'], f: .2 },
  S02: { q: ['alt country', 'indie folk', 'folk rock'], xm: ['thecoffeehouse', 'northamericana'], f: .17 },
  S03: { q: ['90s alternative rock', 'grunge'], xm: ['lithium'], f: .17 },
  S04: { q: ['neo soul', 'r&b slow jams', 'late night r&b'], xm: ['heartsoul', 'siriusxmsilk330'], ap: ['R&B/Soul'], f: .24 },
  S05: { q: ['dance pop', 'house hits', 'nu disco'], xm: ['bpm', 'studio54radio'], ap: ['Dance'] },
  S06: { q: ['dream pop', 'shoegaze', 'shoegaze dream pop'], xm: [] },
  S07: { q: ['yacht rock', '70s soft rock', 'singer songwriter 70s'], xm: ['yachtrockradio', '70son7'], f: .16 },
  S08: { q: ['afrobeats', 'amapiano'], xm: [], ap: ['Afrobeats', 'Afro-Pop', 'Amapiano'] },
  S09: { q: ['rap hits', 'new hip hop'], xm: ['hiphopnation'], ap: ['Hip-Hop/Rap'] },
  S10: { q: ['90s hip hop', 'boom bap', '2000s hip hop'], xm: ['rockthebellsradio', 'hiphopchronicles'] },
  S11: { q: ['reggaeton', 'latin hits', 'perreo'], xm: ['caliente'], ap: ['Latin', 'Urbano latino', 'Pop Latino'], l: 'es' },
  S13: { q: ['country hits', 'new country'], xm: ['thehighway'], ap: ['Country'], f: .28 },
  S14: { q: ['indie pop', 'bedroom pop'], xm: ['altnation'], r: 12, f: .13 },
  S15: { q: ['metal hits', 'hard rock', 'metalcore'], xm: ['liquidmetal', 'octane'], ap: ['Metal', 'Hard Rock'], f: .26 },
  S16: { q: ['jazz classics', 'modern jazz'], xm: ['realjazz'], ap: ['Jazz'], f: .28 },
  S17: { q: ['film scores', 'classical essentials', 'neoclassical'], xm: [], ap: ['Classical', 'Soundtrack'] },
  S18: { q: ['lofi hip hop', 'lofi beats', 'chillhop'], xm: [] },
  S19: { q: ['pop punk', '2000s pop punk', 'emo classics'], xm: [] },
  S20: { q: ['k-pop hits', 'j-pop'], xm: ['siriusxmkpop'], ap: ['K-Pop', 'J-Pop'], l: 'ko ja', f: .22 },
  X1: { q: ['reggae classics', 'dancehall', 'roots reggae'], xm: [], ap: ['Reggae'] },
  X3: { q: ['motown', '60s soul', 'classic soul'], xm: ['smokeyssoultown'] },
};
const HOL = /\b(christmas|xmas|x-mas|santa( claus|'s)?|sleigh|jingle|rudolph|reindeer|mistletoe|no[eë]l|navidad(es)?|candy cane|god rest ye|all ye faithful|joy to the world|nanita|burrito (de )?bel[eé]n|arbolito|feliz natal|weihnacht\w*|snowman|let it snow|winter wonderland|silent night|holy night|deck the halls|little drummer|auld lang syne|hanukk?ah|chanukk?ah|nutcracker|yuletide)\b/i;
const BAD = /\b(karaoke|tribute|instrumental version|made famous|originally performed|in the style of|cover version|8[- ]?bit|lullaby|nightcore|sped[- ]up|slowed|remix)\b/i;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const norm = s => String(s || '').toLowerCase().replace(/\s*[\(\[].*?[\)\]]/g, '').replace(/\s*-\s.*$/, '').replace(/&/g, 'and').replace(/[^a-z0-9\u00c0-\uffff]+/g, ' ').trim();
const lead = a => String(a || '').split(/\s*(?:,|&|\b[Ff]eat\.?|\b[Ff]t\.?|\bx\b|\b[Ww]ith\b)\s*/)[0].trim();  /* a small x joins two artists; a capital X is part of a name (TOMORROW X TOGETHER) */
const key = (t, a) => norm(t) + '|' + norm(lead(a));
/* Deezer gives a classical piece its work's name twice: 'Symphony No. 5 : Beethoven: Symphony No. 5: I. Allegro'. The first half goes when the second names the same work */
const undup = t => { const i = String(t || '').indexOf(' : '); if (i < 0) return t; const a = t.slice(0, i), b = t.slice(i + 3), w = x => norm(x.split(/,|\s-\s/)[0]), h = w(a); return h && (' ' + norm(b.replace(/\s-\s/g, ' ')) + ' ').includes(' ' + h + ' ') ? b : t };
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
/* listener playlists of a style: the first six with a sensible size, up to 100 songs each */
async function dz(q) {
  const s = await get('https://api.deezer.com/search/playlist?q=' + encodeURIComponent(q) + '&limit=25'); const L = [];
  /* a playlist counts only when its title names the style (a 'lofi' search also finds anything a listener tagged that way) */
  const w = q.toLowerCase().split(/\s+/).filter(x => x.length > 2 && !/^(hits|new|classics?|essentials|\d+s)$/.test(x)), hits = t => { t = String(t || '').toLowerCase().replace(/[-_]/g, ''); return w.filter(x => t.includes(x.replace(/-/g, ''))).length };
  /* every word ('folk rock', not any rock playlist); one word is enough only when fewer than two playlists carry them all */
  const sized = ((s && s.data) || []).filter(p => p.nb_tracks >= 25 && p.nb_tracks <= 400), full = sized.filter(p => hits(p.title) === w.length), use = full.length > 1 ? full : sized.filter(p => !w.length || hits(p.title));
  for (const p of use.slice(0, 6)) {
    const j = await get('https://api.deezer.com/playlist/' + p.id + '/tracks?limit=100'); await sleep(200);
    L.push(((j && j.data) || []).filter(x => x && x.title && x.artist).map(x => [x.title_short || x.title, x.artist.name, x.md5_image || (x.album || {}).md5_image || '']));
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
    const R = {}, L = Object.keys(d).map(g => [g, Math.min(1, d[g] / .2) * Math.min(1, 1.25 * d[g] / (d[g] + (all[g] - d[g]) * .35)) || 0]).filter(x => x[1] >= .1).sort((a, b) => b[1] * Math.sqrt(d[b[0]]) - a[1] * Math.sqrt(d[a[0]])).slice(0, 24).map(x => [x[0], Math.round(x[1] * 100) / 100]);
    for (const [g, r] of L) R[g] = r; const fit = a => tags[a] ? tags[a].reduce((s, [g, x]) => s + x * (R[g] || 0), 0) : null;
    /* the limit is each station's own: well under what its middle artist scores, never strict on a broad station */
    const F = [...new Set(cands[id].map(c => norm(lead(c.a))))].map(fit).filter(x => x != null).sort((a, b) => a - b);
    out[id] = { g: L, f: ST[id].f || Math.round(Math.min(.3, Math.max(.1, F[F.length >> 1] * .5)) * 100) / 100, fit } }
  return out;
}
async function main() {
  const prev = (await get(PREV, 2)) || { st: {} };
  const chart = ((await get('https://rss.marketingtools.apple.com/api/v2/us/music/most-played/100/songs.json')) || { feed: { results: [] } }).feed.results
    .map((x, i) => ({ t: x.name, a: x.artistName, r: i, g: (x.genres || []).map(g => g.name) }));
  const out = { at: new Date().toISOString(), st: {} }, xmCache = {}, got1 = {}, weak = [];
  for (const [id, d] of Object.entries(ST)) {
    if (process.env.ONLY && !process.env.ONLY.split(',').includes(id)) { if (prev.st[id]) out.st[id] = prev.st[id]; continue }  /* a trial of a few stations */
    const S = new Map(), add = (t, a, w, ty, cv) => {
      t = undup(String(t || '').replace(/\s*\(\d\d\)$/, ''));  /* radio logs write the year after a title: 'Cars (80)' */
      if (!t || !a || HOL.test(t) || BAD.test(t) || /live@/i.test(t + a) || /^(various( artists)?|anon(ymous)?|traditional)$/i.test(a)) return; const k = key(t, a); if (!k || k.startsWith('|')) return;
      const c = S.get(k) || { t, a, w: 0, by: {} }; c.w += w; c.by[ty] = (c.by[ty] || 0) + w; c.cv = c.cv || cv; S.set(k, c);
    };
    let nx = 0, nd = 0; const on = {};  /* on: how many listener playlists each artist is in */
    for (const ch of d.xm || []) {
      const L = xmCache[ch] || (xmCache[ch] = await xm(ch)); nx += L.length; const n = {};
      for (const [t, a] of L) { const k = key(t, a); n[k] = (n[k] || 0) + 1; if (n[k] <= 4) add(t, a, 2, 'r') }
    }
    for (const x of chart) if ((d.ap || []).some(g => x.g.includes(g))) add(x.t, x.a, 3 + (100 - x.r) / 25, 'c');
    for (const q of d.q) for (const L of await dz(q)) { nd++; const seen = new Set(); for (const [t, a, cv] of L) { const k = key(t, a); if (!seen.has(k)) { seen.add(k); add(t, a, 1, 'p', cv) } }
      for (const a of new Set(L.map(x => norm(lead(x[1]))))) on[a] = (on[a] || 0) + 1 }
    /* one listener playlist alone is not enough to make the list; between equals, the artist more playlists agree on goes first */
    const by = c => on[norm(lead(c.a))] || 0, all = [...S.entries()].sort((a, b) => b[1].w - a[1].w || by(b[1]) - by(a[1])), ok = all.filter(([, c]) => c.w >= 2);
    got1[id] = { all, ok, nx, nd, on };
  }
  /* the style of every station first (a word is judged against the other stations), then the picks. The 220 strongest candidates are enough */
  const top = Object.fromEntries(Object.entries(got1).map(([id, x]) => [id, x.all.slice(0, 220).map(y => y[1])])), sw = await styleWords(Object.values(top)), sty = styles(top, sw.tags);
  for (const [id, { all: all0, ok: ok0, nx, nd, on }] of Object.entries(got1)) {
    const d = ST[id], y = sty[id], off = new Set(), by = c => on[norm(lead(c.a))] || 0;
    /* an artist with no style words stays, and so does one that a third of the style's playlists name, whatever the words say (Michael McDonald on yacht rock) */
    const fits = c => { const f = y && y.fit(norm(lead(c.a))); if (f == null || f >= y.f || by(c) >= Math.max(3, nd / 3)) return true; off.add(lead(c.a)); return false };
    const all = all0.filter(x => fits(x[1])), ok = ok0.filter(x => fits(x[1]));
    /* a style few lists agree on (lo-fi playlists rarely share songs) takes single-playlist songs to fill up */
    if (ok.length < KEEP) ok.push(...all.filter(([, c]) => c.w < 2).slice(0, KEEP - ok.length));
    const P = prev.st[id] || {}, was = new Set((P.s || []).map(x => key(undup(x[0]), x[1]))), rest = new Set(P.r || []);
    const ty = c => Object.entries(c.by).sort((a, b) => b[1] - a[1])[0][0];
    const pick = [], got = new Set(), per = {}; let nr = 0;
    const take = (L, max, cap = d.r || RADIO) => { for (const [k, c] of L) {
      if (pick.length >= max) return; const a = norm(lead(c.a)), r = ty(c) === 'r';
      if (got.has(k) || (per[a] || 0) >= PER_ARTIST || (r && nr >= cap)) continue;
      got.add(k); per[a] = (per[a] || 0) + 1; nr += r; pick.push([k, c]);
    } };
    /* about three quarters stay (the strongest of last night's that are still named somewhere), then new ones; a song that just left
       rests a few nights, or the same 15 would trade places every other night. Radio fills at most half while other lists can fill
       the rest. A style with few songs brings back rested ones rather than shrinking. */
    const old = ok.filter(([k]) => was.has(k)), fresh = ok.filter(([k]) => !was.has(k));
    if (was.size) take(old, KEEP - NEW);
    take(fresh.filter(([k]) => !rest.has(k)), KEEP);
    take(all.filter(([k]) => !was.has(k) && !rest.has(k)), KEEP);
    take(fresh, KEEP); take(ok, KEEP); take(all, KEEP, KEEP);
    /* the fourth is the cover's number at Deezer, when a playlist named the song (older versions of the app read the first three) */
    const songs = pick.map(([, c]) => /^[0-9a-f]{32}$/.test(c.cv || '') ? [c.t, c.a, ty(c), c.cv] : [c.t, c.a, ty(c)]);
    /* 'Sam & Dave' stays whole; 'Morgan Wallen & someone' is Morgan Wallen, who is on the list by that name too */
    const arts = {}, solo = new Set(ok.map(([, c]) => c.a)); for (const [, c] of ok.slice(0, 120)) { const a = /,|\b[Ff](ea)?t\b|\bx\b/.test(c.a) || solo.has(lead(c.a)) ? lead(c.a) : c.a; arts[a] = (arts[a] || 0) + c.w }
    out.st[id] = { s: songs, a: Object.entries(arts).sort((a, b) => b[1] - a[1]).slice(0, 12).map(x => x[0]), n: pick.filter(([k]) => !was.has(k)).length,
      r: [...was].filter(k => !got.has(k)).concat(P.r || []).filter((k, i, L) => !got.has(k) && L.indexOf(k) === i).slice(0, REST), ...(y ? { g: y.g, f: y.f } : P.g ? { g: P.g, f: P.f } : {}), ...(d.l ? { l: d.l } : {}) };
    console.log(`${id}: ${songs.length} songs (${out.st[id].n} new), from ${nx} radio plays, ${nd} playlists; top: ${out.st[id].a.slice(0, 4).join(', ')}`);
    console.log(`  style: ${y ? y.g.slice(0, 5).map(x => x[0]).join(', ') + ' (limit ' + y.f + ')' : 'too few style words, not checked'}; left off: ${[...off].slice(0, 12).join(', ') || 'nobody'}`);
    if (songs.length < MINSONGS || (was.size && out.st[id].n < MINNEW)) { weak.push(`${id}: ${songs.length} songs, ${out.st[id].n} new`); if (songs.length < MINSONGS && prev.st[id]) { out.st[id] = prev.st[id]; console.log(`  ${id}: too few tonight, kept last night's`) } }
  }
  /* a few weak stations: publish the rest and say so. Most of them weak: the sources have dried up, and an old list under a new date would hide it */
  if (weak.length > Object.keys(got1).length / 2) throw new Error('the sources have dried up, nothing published:\n' + weak.join('\n'));
  if (weak.length) out.weak = weak;
  fs.mkdirSync(require('path').dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(out)); fs.writeFileSync(require('path').join(require('path').dirname(OUT), 'style.json'), JSON.stringify(sw.know));
}
if (require.main === module) main().catch(e => { console.error(e); process.exit(1) });
module.exports = { undup, styles, key, norm, lead };
