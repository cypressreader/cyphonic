#!/usr/bin/env node
/* 9.9 'On the air': the nightly job that fills Cyren's 21 curated stations. For each station it reads three kinds of free,
   public lists: what radio channels of that style played over the last day (xmplaylist's open log), Apple's US most-played
   chart filtered by Apple's own genre, and listeners' Deezer playlists of that style. A song counts for more the more lists name
   it; a song only one listener playlist names is left out. Each station keeps about three quarters of last night's songs and
   takes about a quarter new ones, so it moves with the music without turning over all at once.
   Output: onair.json (stations by id: songs [[title, artist, source type]], the artists most named), written to OUT.
   Channel names are never written out: the app only says what KIND of list a song came from. Run: node scripts/onair/build.js */
const fs = require('fs');
const OUT = process.env.OUT || 'out/onair.json', PREV = process.env.PREV || 'https://raw.githubusercontent.com/cypressreader/cyphonic/onair/onair.json';
const KEEP = 60, NEW = 15, PER_ARTIST = 3, REST = 45, RADIO = 30, PAGES = 5;
/* q: Deezer playlist searches, xm: radio channels, ap: Apple genre names (the US chart only carries mainstream ones) */
const ST = {
  S01: { q: ['synthwave', '80s synth pop', 'new wave classics'], xm: ['80son8', '1stwave'] },
  S02: { q: ['alt country', 'indie folk', 'folk rock'], xm: ['thecoffeehouse', 'northamericana'] },
  S03: { q: ['90s alternative rock', 'grunge'], xm: ['lithium'] },
  S04: { q: ['neo soul', 'r&b slow jams', 'late night r&b'], xm: ['heartsoul', 'siriusxmsilk330'], ap: ['R&B/Soul'] },
  S05: { q: ['dance pop', 'house hits', 'nu disco'], xm: ['bpm', 'studio54radio'], ap: ['Dance'] },
  S06: { q: ['dream pop', 'shoegaze', 'shoegaze dream pop'], xm: [] },
  S07: { q: ['yacht rock', '70s soft rock', 'singer songwriter 70s'], xm: ['yachtrockradio', '70son7'] },
  S08: { q: ['afrobeats', 'amapiano'], xm: [], ap: ['Afrobeats', 'Afro-Pop', 'Amapiano'] },
  S09: { q: ['rap hits', 'new hip hop'], xm: ['hiphopnation'], ap: ['Hip-Hop/Rap'] },
  S10: { q: ['90s hip hop', 'boom bap', '2000s hip hop'], xm: ['rockthebellsradio', 'hiphopchronicles'] },
  S11: { q: ['reggaeton', 'latin hits', 'perreo'], xm: ['caliente'], ap: ['Latin', 'Urbano latino', 'Pop Latino'] },
  S13: { q: ['country hits', 'new country'], xm: ['thehighway'], ap: ['Country'] },
  S14: { q: ['indie pop', 'bedroom pop'], xm: ['altnation'] },
  S15: { q: ['metal hits', 'hard rock', 'metalcore'], xm: ['liquidmetal', 'octane'], ap: ['Metal', 'Hard Rock'] },
  S16: { q: ['jazz classics', 'modern jazz'], xm: ['realjazz'], ap: ['Jazz'] },
  S17: { q: ['film scores', 'classical essentials', 'neoclassical'], xm: [], ap: ['Classical', 'Soundtrack'] },
  S18: { q: ['lofi hip hop', 'lofi beats', 'chillhop'], xm: [] },
  S19: { q: ['pop punk', '2000s pop punk', 'emo classics'], xm: [] },
  S20: { q: ['k-pop hits', 'j-pop'], xm: ['siriusxmkpop'], ap: ['K-Pop', 'J-Pop'] },
  X1: { q: ['reggae classics', 'dancehall', 'roots reggae'], xm: [], ap: ['Reggae'] },
  X3: { q: ['motown', '60s soul', 'classic soul'], xm: ['smokeyssoultown'] },
};
const HOL = /\b(christmas|xmas|x-mas|santa( claus|'s)?|sleigh|jingle|rudolph|reindeer|mistletoe|no[eë]l|navidad(es)?|candy cane|god rest ye|all ye faithful|joy to the world|nanita|burrito (de )?bel[eé]n|arbolito|feliz natal|weihnacht\w*|snowman|let it snow|winter wonderland|silent night|holy night|deck the halls|little drummer|auld lang syne|hanukk?ah|chanukk?ah|nutcracker|yuletide)\b/i;
const BAD = /\b(karaoke|tribute|instrumental version|made famous|originally performed|in the style of|cover version|8[- ]?bit|lullaby|nightcore|sped[- ]up|slowed|remix)\b/i;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const norm = s => String(s || '').toLowerCase().replace(/\s*[\(\[].*?[\)\]]/g, '').replace(/\s*-\s.*$/, '').replace(/&/g, 'and').replace(/[^a-z0-9\u00c0-\uffff]+/g, ' ').trim();
const lead = a => String(a || '').split(/\s*(?:,|&|\b[Ff]eat\.?|\b[Ff]t\.?|\bx\b|\b[Ww]ith\b)\s*/)[0].trim();  /* a small x joins two artists; a capital X is part of a name (TOMORROW X TOGETHER) */
const key = (t, a) => norm(t) + '|' + norm(lead(a));
async function get(u, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(u, { headers: { 'user-agent': 'Cyren nightly (github.com/cypressreader/cyphonic)' }, redirect: 'follow' }); if (r.ok) return await r.json(); if (r.status === 404) return null;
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
async function main() {
  const prev = (await get(PREV, 2)) || { st: {} };
  const chart = ((await get('https://rss.marketingtools.apple.com/api/v2/us/music/most-played/100/songs.json')) || { feed: { results: [] } }).feed.results
    .map((x, i) => ({ t: x.name, a: x.artistName, r: i, g: (x.genres || []).map(g => g.name) }));
  const out = { at: new Date().toISOString(), st: {} }, xmCache = {};
  for (const [id, d] of Object.entries(ST)) {
    if (process.env.ONLY && !process.env.ONLY.split(',').includes(id)) { if (prev.st[id]) out.st[id] = prev.st[id]; continue }  /* a trial of a few stations */
    const S = new Map(), add = (t, a, w, ty, cv) => {
      t = String(t || '').replace(/\s*\(\d\d\)$/, '');  /* radio logs write the year after a title: 'Cars (80)' */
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
    /* a style few lists agree on (lo-fi playlists rarely share songs) takes single-playlist songs to fill up */
    if (ok.length < KEEP) ok.push(...all.filter(([, c]) => c.w < 2).slice(0, KEEP - ok.length));
    const P = prev.st[id] || {}, was = new Set((P.s || []).map(x => key(x[0], x[1]))), rest = new Set(P.r || []);
    const ty = c => Object.entries(c.by).sort((a, b) => b[1] - a[1])[0][0];
    const pick = [], got = new Set(), per = {}; let nr = 0;
    const take = (L, max, cap = RADIO) => { for (const [k, c] of L) {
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
      r: [...was].filter(k => !got.has(k)).concat(P.r || []).filter((k, i, L) => !got.has(k) && L.indexOf(k) === i).slice(0, REST) };
    console.log(`${id}: ${songs.length} songs (${out.st[id].n} new), from ${nx} radio plays, ${nd} playlists; top: ${out.st[id].a.slice(0, 4).join(', ')}`);
    if (songs.length < 20 && prev.st[id]) { out.st[id] = prev.st[id]; console.log(`  ${id}: too few tonight, kept last night's`) }
  }
  fs.mkdirSync(require('path').dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(out));
}
main().catch(e => { console.error(e); process.exit(1) });
