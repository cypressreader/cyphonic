/* Stand-ins for the free services, so every test run is the same and Apple and ListenBrainz are not bothered.
   The ListenBrainz answers in fixtures/ are real ones, recorded once. Apple's are generated in the same shape
   the iTunes Search API uses (trackName, artistName, previewUrl, artworkUrl100, trackViewUrl...). */
const fs = require('fs');
const path = require('path');
const F = n => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8'));

const DREAMS = '248cc9d1-97ea-493e-84d4-4c5ec718683b', LIH = 'b85f7f6d-813a-4ebc-8a1d-5998ab02be9a';
const FM = 'bd13909f-1c29-4c27-a874-d4aaf27c5b1a', TAME = '63aa26c3-d59b-4da4-84ac-716b54f1ef4d';
const simrec = { [DREAMS]: F('simrec-dreams.json'), [LIH]: F('simrec-letithappen.json') };
const simart = { [FM]: F('simart-fleetwood.json'), [TAME]: F('simart-tame.json') };

const hash = s => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; } return h; };
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[’'`‘]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const ascii = s => String(s).replace(/[’‘]/g, "'").replace(/‐/g, '-');

/* the catalogue: every real song named in the recorded ListenBrainz answers, plus the two seeds */
const CAT = [];
const seen = new Set();
function add(t, a, r) { const k = norm(a) + '|' + norm(t); if (seen.has(k)) return; seen.add(k); CAT.push({ t, a, r }); }
add('Dreams', 'Fleetwood Mac', DREAMS); add('Let It Happen', 'Tame Impala', LIH);
add('Go Your Own Way', 'Fleetwood Mac', 'f0000000-0000-4000-8000-000000000001');
add('The Chain', 'Fleetwood Mac', 'f0000000-0000-4000-8000-000000000002');
add('The Less I Know the Better', 'Tame Impala', 'f0000000-0000-4000-8000-000000000003');
add('Holocene', 'Bon Iver', 'f0000000-0000-4000-8000-000000000004');
add('Skinny Love', 'Bon Iver', 'f0000000-0000-4000-8000-000000000005');
for (const id of [DREAMS, LIH]) for (const x of simrec[id]) add(x.recording_name, x.artist_credit_name, x.recording_mbid);

const opts = { mbCalls: [], noVersions: false, audioSeconds: 1.2, silentAudio: false, itunesDown: false, lbDown: false, abDown: false, noPreviewFor: new Set(), searchMiss: new Set(), years: false, explicit: false, echo: false, live: false, rising: false, charts: [], itunesCalls: [], lbCalls: [], log: [], bad: {}, badCalls: [], covers: false };

function wav(seconds) {
  const rate = 8000, n = Math.round(rate * seconds), b = Buffer.alloc(44 + n);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  b.fill(128, 44);
  /* a drum-like thump four times a second (silence when opts.silentAudio), so the logo has a beat to follow */
  if (!opts.silentAudio) for (let i = 0; i < n; i++) { const t = (i / rate) % 0.25; b[44 + i] = 128 + Math.round(110 * Math.exp(-t * 30) * Math.sin(2 * Math.PI * 90 * t)); }
  return b;
}
/* a tiny one-colour PNG, a different colour per song, standing in for album art */
function png(seed) {
  const zlib = require('zlib'), h = hash(seed), rgb = [h & 255, (h >> 8) & 255, (h >> 16) & 255];
  const crc = buf => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let r = 0xFFFFFFFF; for (const x of buf) r = t[(r ^ x) & 255] ^ (r >>> 8); return (r ^ 0xFFFFFFFF) >>> 0; };
  const chunk = (tag, data) => { const body = Buffer.concat([Buffer.from(tag), data]), len = Buffer.alloc(4), c = Buffer.alloc(4); len.writeUInt32BE(data.length); c.writeUInt32BE(crc(body)); return Buffer.concat([len, body, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(8, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array(8).fill(Buffer.from(rgb)))]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(8).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}
const GENRES = ['Rock', 'Pop', 'Alternative', 'Singer/Songwriter', 'Dance', 'Hard Rock', 'Folk'];
function itItem(t, a, extra) {
  const id = hash(norm(a) + '|' + norm(t)) % 900000000 + 1000;
  return Object.assign({
    wrapperType: 'track', kind: 'song', trackId: id, artistId: hash(norm(a)) % 90000000 + 100, trackName: ascii(t), artistName: ascii(a),
    collectionName: ascii(t) + ' - Album', collectionId: hash(norm(a) + '|alb|' + norm(t)) % 900000000 + 5, previewUrl: opts.noPreviewFor.has(norm(t)) ? undefined : 'https://audio.test/' + id + '.wav',
    artworkUrl100: 'https://art.test/' + id + '/100x100bb.jpg', trackViewUrl: 'https://music.apple.com/us/album/x/' + id + '?i=' + id + '&uo=4',
    primaryGenreName: GENRES[hash(norm(a)) % GENRES.length], releaseDate: opts.years ? (1962 + hash(norm(t) + 'y') % 62) + '-06-01T08:00:00Z' : '1999-01-01T08:00:00Z', trackTimeMillis: 240000,
    trackExplicitness: opts.explicit && hash(norm(t) + 'x') % 3 === 0 ? opts.explicit === 'cleaned' ? 'cleaned' : 'explicit' : 'notExplicit'
  }, extra || {});
}
/* with opts.rising, every other artist (by name) is new: all their songs came out last year */
const isRising = a => hash(norm(a) + 'rise') % 2 === 0;
function artistSongs(name) {
  const na = norm(name), real = CAT.filter(c => norm(c.a) === na);
  const disp = real[0] ? real[0].a : name, x = opts.rising && isRising(disp) ? { releaseDate: (new Date().getFullYear() - 1) + '-03-01T08:00:00Z' } : undefined;
  const out = real.map(c => itItem(c.t, c.a, x));
  for (let i = 1; out.length < 40; i++) out.push(itItem(disp + ' Album Track ' + i, disp, x));
  return out;
}
const RADIOHEAD = ['Creep', 'Karma Police', 'No Surprises', 'High and Dry', 'Fake Plastic Trees', 'Paranoid Android', 'Weird Fishes/Arpeggi', 'Let Down', 'Just', 'Reckoner'];
function itunes(u) {
  opts.itunesCalls.push(u.pathname + u.search);
  if (opts.itunesDown) return { status: 403, body: '' };
  const P = u.searchParams, limit = +(P.get('limit') || 50);
  if (u.pathname === '/lookup' && P.get('entity') === 'song' && !P.get('sort')) {
    { const a = CAT.find(c => hash(norm(c.a)) % 90000000 + 100 === +P.get('id')); if (a) { const L = artistSongs(a.a).concat(itItem(a.a + ' Live One (Live)', a.a), itItem(a.a + ' Album Track 3 (Remix)', a.a), itItem('Stranger Song', 'Some Stranger')); return { json: { resultCount: L.length, results: L } }; } }
    /* a whole album, sent out of order the way Apple sometimes does */
    const res = [{ wrapperType: 'collection', collectionId: +P.get('id') }].concat([3, 1, 4, 2, 5].map(n => itItem('Album Song ' + n + (+P.get('id') >= 7007 && +P.get('id') <= 7012 ? ' of ' + P.get('id') : ''), 'Fleetwood Mac', { collectionName: 'Dreams - Album', collectionId: +P.get('id'), trackNumber: n, discNumber: 1 })));
    return { json: { resultCount: res.length, results: res } };
  }
  /* art1: every album of an artist, most popular first, with the copies Apple lists beside them */
  if (u.pathname === '/lookup' && P.get('entity') === 'album') {
    if (opts.noAlbums) return { status: 500, body: '' };
    const id = +P.get('id'), al = (n, t, y, c, x, aid) => ({ wrapperType: 'collection', collectionType: 'Album', artistId: aid || id, collectionId: 7000 + n, collectionName: t, releaseDate: y + '-02-04T08:00:00Z', trackCount: c, artworkUrl100: 'https://art.test/al' + n + '/100x100bb.jpg', collectionExplicitness: x || 'notExplicit' });
    const res = [{ wrapperType: 'artist', artistId: id }, al(1, 'Greatest Hits', 1988, 16), al(2, 'Rumours (Deluxe Edition)', 1977, 40), al(3, 'Rumours', 1977, 11), al(4, 'Tusk (Remastered)', 1979, 20), al(5, 'Rumours (Live)', 2023, 18), al(6, 'Somebody Else (feat. Them) - Single', 2001, 1, '', 5), al(7, 'Mirage (Deluxe)', 1982, 45, 'explicit'), al(8, 'Mirage (Deluxe)', 1982, 45, 'cleaned'), al(9, 'Gypsy - Single', 1982, 1), al(10, 'Extended Play - EP', 2013, 4), al(11, 'The Same Name', 1968, 12), al(12, 'The Same Name', 1975, 11)];
    return { json: { resultCount: res.length, results: res } };
  }
  /* a song looked up by Apple's own number (the charts give it) */
  if (u.pathname === '/lookup') { const tk = CAT.find(c => itItem(c.t, c.a).trackId === +P.get('id')); if (tk) return { json: { resultCount: 1, results: [itItem(tk.t, tk.a)] } }; }
  if (u.pathname === '/lookup') {
    const aid = +P.get('id'), all = new Map(CAT.map(c => [hash(norm(c.a)) % 90000000 + 100, c.a]));
    const a = all.get(aid) || 'Unknown Artist', day = n => new Date(Date.now() - n * 864e5).toISOString();
    const res = [{ wrapperType: 'artist', artistName: a, artistId: aid },
      itItem(a + ' New Single', a, { releaseDate: day(6) }), itItem(a + ' Older Song', a, { releaseDate: day(400) })];
    return { json: { resultCount: res.length, results: res } };
  }
  const ch = /^\/([a-z]{2})\/rss\/topsongs\/limit=\d+(?:\/genre=(\d+))?\/json$/.exec(u.pathname);
  if (ch) {
    const L = ch[2] ? Array.from({ length: 12 }, (_, i) => ({ t: 'Hit ' + (i + 1), a: 'Genre' + ch[2] + ' Star ' + (i + 1) }))
      : CAT.slice(hash(ch[1]) % 40).slice(0, 25).map(c => ({ t: c.t, a: c.a }));
    opts.charts.push(ch[1] + (ch[2] ? ':' + ch[2] : ''));
    return { json: { feed: { entry: L.map(x => ({ 'im:name': { label: ascii(x.t) }, 'im:artist': { label: ascii(x.a) }, 'im:image': [{ label: 'https://art.test/' + hash(x.t) + '/170x170bb.png' }] })) } } };
  }
  const term = P.get('term') || '';
  let res;
  if (P.get('attribute') === 'artistTerm') {
    res = norm(term) === 'radiohead' ? RADIOHEAD.map(t => itItem(t, 'Radiohead')).concat(artistSongs('Radiohead')) : norm(term) === 'nobody at all xyz' ? [] : artistSongs(term);
  } else if (opts.echo) {
    const w = term.trim().split(/\s+/); res = [];
    for (let i = 1; i < w.length; i++) res.push(itItem(w.slice(i).join(' '), w.slice(0, i).join(' ')));
  } else {
    const toks = norm(term).split(' ').filter(Boolean);
    res = CAT.filter(c => { const hay = ' ' + norm(c.a) + ' ' + norm(c.t) + ' '; return toks.every(x => hay.includes(' ' + x) ); }).map(c => itItem(c.t, c.a));
    /* a fresh release looked up by "artist release name" */
    const m = /^(.*) New Album$/.exec(term.trim()); if (m) res.unshift(itItem(m[1] + ' Brand New Song', m[1], { collectionName: 'New Album', releaseDate: new Date(Date.now() - 3 * 864e5).toISOString() }));
    const g = /^(.+?) (\1 Album Track \d+)$/.exec(term.trim()); if (g) res.unshift(itItem(g[2], g[1]));
    const n = /^(.+?) (\1 (New Single|Brand New Song))$/.exec(term.trim()); if (n) res.unshift(itItem(n[2], n[1]));
  }
  res = res.filter(x => !opts.searchMiss.has(norm(x.trackName))); /* Apple's search can lag days behind its charts */
  return { json: { resultCount: Math.min(res.length, limit), results: res.slice(0, limit) } };
}
function rotated(id) { const base = simrec[DREAMS].concat(simrec[LIH]), s = hash(id) % base.length; return base.slice(s).concat(base.slice(0, s)).filter((x, i) => i % 3 === hash(id) % 3).slice(0, 60); }
function listenbrainz(u) {
  opts.lbCalls.push(u.host + u.pathname + u.search);
  if (opts.lbDown) return { status: 503, json: { error: 'busy' } };
  const P = u.searchParams;
  if (u.pathname === '/recording-search/json') {
    const toks = norm(P.get('query')).split(' ').filter(Boolean);
    const hit = CAT.filter(c => { const hay = ' ' + norm(c.a) + ' ' + norm(c.t) + ' '; return toks.every(x => hay.includes(' ' + x)); }).slice(0, 10);
    return { json: hit.map(c => ({ recording_name: c.t, recording_mbid: c.r, release_name: 'x', release_mbid: null, artist_credit_name: c.a, artist_credit_id: 1 })) };
  }
  if (u.pathname === '/similar-recordings/json') { const id = P.get('recording_mbids'), c0 = CAT.find(x => x.r === id); if (c0 && (opts.noFans || []).includes(c0.t)) return { json: [] }; return { json: simrec[id] || rotated(id) }; }
  if (u.pathname === '/1/lb-radio/tags') return { json: P.get('tag') === 'vaporwave' ? [] : CAT.slice(2, 40).map(c => ({ recording_mbid: c.r, percent: 1, source: 'recording', tag_count: 3 })) };
  if (/^\/1\/popularity\//.test(u.pathname)) return { json: [] };
  if (u.pathname === '/similar-artists/json') { return { json: simart[P.get('artist_mbids')] || simart[FM] }; }
  if (u.pathname === '/1/metadata/recording/') {
    const out = {};
    for (const id of (P.get('recording_mbids') || '').split(',')) {
      const c = CAT.find(x => x.r === id);
      const am = id === DREAMS || (c && norm(c.a) === 'fleetwood mac') ? FM : id === LIH || (c && norm(c.a) === 'tame impala') ? TAME : 'a0000000-0000-4000-8000-' + String(hash(c ? c.a : id)).padStart(12, '0');
      /* with opts.years ListenBrainz knows the first-release year of six songs in seven */
      const rec = { name: c ? c.t : '' }; if (opts.years && hash(id + 'q') % 7) rec.first_release_date = (1962 + hash(id + 'y') % 62) + '-06-01';
      out[id] = { artist: { name: c ? c.a : '', artists: [{ name: c ? c.a : '', artist_mbid: am }] }, recording: rec };
    }
    return { json: out };
  }
  if (/^\/1\/user\/[^/]+\/playlists\/createdfor$/.test(u.pathname)) {
    const pl = (t, id, d) => ({ playlist: { title: t, identifier: 'https://listenbrainz.org/playlist/' + id, date: d } });
    return { json: { playlists: [pl('Weekly Exploration for listener, week of 2026-12-07 Mon', 'e0000000-0000-4000-8000-000000000002', '2026-12-07T00:00:00Z'), pl('Weekly Exploration for listener, week of 2026-11-30 Mon', 'e0000000-0000-4000-8000-000000000001', '2026-11-30T00:00:00Z'), pl('Weekly Jams for listener, week of 2026-12-07 Mon', 'e0000000-0000-4000-8000-000000000003', '2026-12-07T00:00:00Z'), pl('Top Missed Recordings of 2025 for listener', 'e0000000-0000-4000-8000-000000000009', '2026-01-01T00:00:00Z')] } };
  }
  if (/^\/1\/playlist\/[0-9a-f-]+$/.test(u.pathname)) {
    const id = u.pathname.split('/').pop(), L = CAT.slice(hash(id) % 30).slice(0, 20);
    return { json: { playlist: { title: 'x', track: L.map(c => ({ title: c.t, creator: c.a, identifier: ['https://musicbrainz.org/recording/' + c.r], extension: { 'https://musicbrainz.org/doc/jspf#track': { additional_metadata: {} } } })) } } };
  }
  if (u.pathname === '/1/explore/fresh-releases/') {
    const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
    const rel = (a, lc) => ({ artist_credit_name: a, artist_mbids: [], release_name: 'New Album', release_date: day(4), listen_count: lc, release_group_primary_type: 'Album' });
    return { json: { payload: { releases: F('fresh-sample.json').payload.releases.concat([rel('Stevie Nicks', 50), rel('Eagles', 900), rel('America', 20), rel('Elton John', 300), rel('Somebody Unrelated', 99999), rel('Fleetwood Mac', 10)]) } } };
  }
  return { status: 404, json: {} };
}
function acousticbrainz(u) {
  if (opts.abDown) return { status: 500, json: {} };
  const out = { mbid_mapping: {} };
  for (const id of (u.searchParams.get('recording_ids') || '').split(';')) {
    /* opts.ab: songs with known readings, as AcousticBrainz gives them (order2) */
    const k = (opts.ab || {})[id]; if (k) { const two = (n, v) => ({ all: { [n]: v } }); out[id] = { 0: /high-level/.test(u.pathname) ? { highlevel: { mood_relaxed: two('relaxed', k.relax), mood_acoustic: two('acoustic', k.acou), mood_aggressive: two('aggressive', k.aggr), mood_sad: two('sad', k.sad), mood_happy: two('happy', k.happy) } } : { rhythm: { bpm: k.bpm, danceability: k.dn, onset_rate: k.on }, lowlevel: { average_loudness: k.loud } } }; continue; }
    if (/high-level/.test(u.pathname)) continue;
    const h = hash(id); if (h % 5 === 0) continue; /* one song in five has never been measured */
    out[id] = { 0: { rhythm: { bpm: 70 + h % 90, danceability: .9 + (h % 60) / 100 }, lowlevel: { average_loudness: .08 + ((h >> 8) % 88) / 100 } } };
  }
  return { json: out };
}

async function install(context, o) {
  opts.mbCalls.length = 0;
  /* a bad day (21 Dec): opts.bad = { 'musicbrainz.org': 'busy' | 'silent' | 2500 } makes a service answer 503, never answer, or answer
     late by so many ms. It can be changed while a test runs. opts.covers: the slow cover library has a picture for everything. */
  const route = async (re, h) => context.route(re, async r => {
    const host = new URL(r.request().url()).hostname, m = (Object.entries(opts.bad).find(([k]) => k === '*' ? !/^(127|art\.test|audio\.test)/.test(host) : host.endsWith(k)) || [])[1];
    if (m) opts.badCalls.push(host);
    if (m === 'silent') return;
    if (m === 'busy') return r.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{}' });
    if (m > 0) { await new Promise(ok => setTimeout(ok, m)); try { return await h(r); } catch (e) { return; /* the page has gone */ } }
    return h(r);
  });
  /* a setting only one test uses (noFans, ab) must not stay on for the tests after it */
  delete opts.noFans; delete opts.ab; delete opts.noAlbums;
  Object.assign(opts, { noVersions: false, audioSeconds: 1.2, silentAudio: false, itunesDown: false, lbDown: false, abDown: false, noPreviewFor: new Set(), searchMiss: new Set(), years: false, explicit: false, echo: false, live: false, rising: false, charts: [], itunesCalls: [], lbCalls: [], log: [], bad: {}, badCalls: [], covers: false }, o || {});
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  const send = (route, r) => route.fulfill({ status: r.status || 200, headers: cors, contentType: 'application/json', body: r.body != null ? r.body : JSON.stringify(r.json) });
  /* no test ever talks to the real server: what a test has not stood in for is simply not there */
  await route(/^https:\/\/cypressreader\.com\//, r => send(r, { status: 404, json: { error: 'none' } }));
  await route(/^https:\/\/itunes\.apple\.com\//, r => send(r, itunes(new URL(r.request().url()))));
  await route(/^https:\/\/rss\.marketingtools\.apple\.com\//, r => {
    const c = (/\/v2\/([a-z]{2})\//.exec(r.request().url()) || [])[1];
    if (c !== 'jp' && c !== 'ca') return r.fulfill({ status: 404, body: '' });
    opts.charts.push('mt:' + c);
    /* 9.6: Canada in December - holiday songs found by Apple's Holiday tag, by the title alone, and in Japanese */
    if (c === 'ca') return send(r, { json: { feed: { results: [['Underneath the Tree', 'Kelly Clarkson', 'Holiday'], ['Run Rudolph Run', 'Chuck Berry', 'Rock'], ['クリスマスソング', 'back number', 'J-Pop'], ['Shelf Song', 'Known Only By Number', 'Kerstmuziek', '8']].map(([t, a, g, n], i) => ({ id: String(900 + i), name: t, artistName: a, artworkUrl100: '', genres: [{ genreId: n || '14', name: g }, { name: 'Music' }] }))
      .concat(CAT.slice(5, 25).map(x => ({ id: String(itItem(x.t, x.a).trackId), name: ascii(x.t), artistName: ascii(x.a), artworkUrl100: '', genres: [{ name: 'Pop' }, { name: 'Music' }] }))) } } });
    send(r, { json: { feed: { results: CAT.slice(5, 25).map(x => ({ id: String(itItem(x.t, x.a).trackId), name: ascii(x.t), artistName: ascii(x.a), artworkUrl100: 'https://art.test/' + hash(x.t) + '/100x100bb.jpg' })) } } });
  });
  await route(/^https:\/\/audio\.test\//, r => {
    const body = wav(opts.audioSeconds), rg = /bytes=(\d+)-(\d*)/.exec(r.request().headers().range || '');
    if (!rg) return r.fulfill({ status: 200, headers: { ...cors, 'accept-ranges': 'bytes' }, contentType: 'audio/wav', body });
    const a = +rg[1], b = rg[2] ? +rg[2] : body.length - 1;
    r.fulfill({ status: 206, headers: { ...cors, 'accept-ranges': 'bytes', 'content-range': `bytes ${a}-${b}/${body.length}` }, contentType: 'audio/wav', body: body.subarray(a, b + 1) });
  });
  await route(/^https:\/\/art\.test\//, r => r.fulfill({ status: 200, headers: cors, contentType: 'image/png', body: png(r.request().url().split('/')[3]) }));
  /* nor is GitHub: a test that wants a newer version puts its own answer in (the start-up check once got the real release first, and the update test failed) */
  await route(/^https:\/\/api\.github\.com\//, r => send(r, { status: 404, json: {} }));
  /* YouTube is never asked for real in these tests: a test that wants it puts its own stand-in first */
  await route(/^https:\/\/www\.youtube\.com\/(iframe_api|youtubei\/)/, r => r.abort());
  await route(/^https:\/\/coverartarchive\.org\//, r => opts.covers ? r.fulfill({ status: 200, headers: cors, contentType: 'image/png', body: png('caa' + r.request().url()) }) : r.fulfill({ status: 404, body: '' }));
  /* lyrics: none, unless a test puts its own answer first */
  /* About tab: Wikipedia knows "Dreams" as a song and Fleetwood Mac as a band; MusicBrainz knows who wrote and produced it */
  await route(/^https:\/\/en\.wikipedia\.org\//, r => { const q = new URL(r.request().url()).searchParams.get('gsrsearch') || '';
    const pages = /dreams/i.test(q) && /song/.test(q) ? { 1: { index: 1, title: 'Dreams (Fleetwood Mac song)', description: '1977 single by Fleetwood Mac', extract: 'Dreams is a song by the British-American rock band Fleetwood Mac.', fullurl: 'https://en.wikipedia.org/wiki/Dreams_(Fleetwood_Mac_song)' } }
      : /music$/.test(q) ? { 2: { index: 1, title: q.replace(/ music$/, ''), description: 'American rock band', extract: q.replace(/ music$/, '') + ' is a band.', fullurl: 'https://en.wikipedia.org/wiki/X' } } : {};
    r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ query: { pages } }) }); });
  await route(/^https:\/\/musicbrainz\.org\//, r => { const u = new URL(r.request().url()), p = u.pathname.replace('/ws/2/', ''); opts.mbCalls.push(p + u.search);
    const others = CAT.filter(c => norm(c.a) !== 'fleetwood mac'), uniq = [...new Map(others.map(c => [norm(c.a), c])).values()];
    const j = /^recording\//.test(p) ? { relations: [{ type: 'producer', artist: { name: 'Ken Caillat', id: 'a-ken' } }, { type: 'instrument', attributes: ['drums'], artist: { name: 'Session Drummer', id: 'a-drum' } }, { type: 'performance', work: { id: 'w-dreams', relations: [{ type: 'writer', artist: { name: 'Stevie Nicks', id: 'a-stevie' } }] } }] }
      : p === 'recording' ? { recordings: opts.noVersions ? [] : [{ id: DREAMS, title: 'Dreams', 'artist-credit': [{ name: 'Fleetwood Mac' }] }].concat(uniq.slice(0, 6).map(c => ({ id: c.r, title: 'Dreams', 'artist-credit': [{ name: c.a }] }))) }
      : /^artist\/a-ken/.test(p) ? { relations: others.slice(0, 12).map(c => ({ type: 'producer', recording: { id: c.r, title: c.t } })).concat([{ type: 'engineer', recording: { id: CAT[0].r } }]) }
      : /^artist\/a-drum/.test(p) ? { relations: others.slice(4, 14).map(c => ({ type: 'instrument', recording: { id: c.r, title: c.t } })) }
      : p === 'release' && u.searchParams.get('recording') ? { releases: [{ date: '1977-02-04', 'label-info': [{ label: { id: 'l-wb', name: 'Warner Bros. Records' } }] }, { date: '2004', 'label-info': [{ label: { id: 'l-x', name: '[no label]' } }] }] }
      : p === 'release' && u.searchParams.get('label') ? { releases: uniq.slice(0, 8).map(c => ({ 'artist-credit': [{ name: c.a }] })).concat([{ 'artist-credit': [{ name: 'Various Artists' }] }]) }
      : /^artist\/a-stevie/.test(p) ? { relations: [{ type: 'writer', work: { id: 'w-1' } }, { type: 'writer', work: { id: 'w-2' } }] }
      : /^work\//.test(p) ? { relations: others.slice(p.endsWith('1') ? 12 : 20, p.endsWith('1') ? 18 : 26).map(c => ({ type: 'performance', recording: { id: c.r } })) }
      : p === 'artist' ? { artists: uniq.slice(0, 9).map((c, i) => ({ id: 'a-' + i, name: c.a })) } : {};
    r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(j) }); });
  /* 4.9: artist facts and live radio answer empty unless a test says otherwise */
  await route(/^https:\/\/query\.wikidata\.org\//, r => send(r, { json: { results: { bindings: [] } } }));
  await route(/radio-browser\.info\//, r => send(r, { json: [] }));
  /* 9.9: the nightly 'On the air' file: two stations from the stand-in catalog */
  await route(/^https:\/\/raw\.githubusercontent\.com\/cypressreader\/cyphonic\/onair\//, r => send(r, { json: { at: '2026-12-21T11:07:00Z', st: {
    S01: { s: CAT.slice(30, 70).map((x, i) => [x.t, x.a, 'rcp'[i % 3]]), a: [...new Set(CAT.slice(30, 70).map(x => x.a))].slice(0, 8), n: 10 },
    X3: { s: CAT.slice(70, 100).map(x => [x.t, x.a, 'p']), a: [...new Set(CAT.slice(70, 100).map(x => x.a))].slice(0, 8), n: 5 } } } }));
  await route(/^https:\/\/lrclib\.net\//, r => r.fulfill({ status: 404, headers: cors, contentType: 'application/json', body: '{"code":404}' }));
  if (!opts.live) {
    await route(/^https:\/\/(labs\.)?api\.listenbrainz\.org\//, r => send(r, listenbrainz(new URL(r.request().url()))));
    await route(/^https:\/\/acousticbrainz\.org\//, r => send(r, acousticbrainz(new URL(r.request().url()))));
  }
  return opts;
}
module.exports = { install, opts, CAT, norm, DREAMS, LIH, isRising, itunes, itItem, wav };
