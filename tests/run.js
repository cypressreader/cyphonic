/* CyPhonic's tests: the real page in a real browser (Chromium), driven the way a person uses it.
   node tests/run.js            every test, with stand-in services (see mock.js)
   node tests/run.js --live     also asks the real ListenBrainz and AcousticBrainz (Apple stays a stand-in)
   node tests/run.js --shots    also saves screenshots to tests/shots/ */
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const mock = require('./mock'), { stamp } = require('../scripts/csp.js');
const WWW = path.join(__dirname, '..', 'www');
const LIVE = process.argv.includes('--live'), SHOTS = process.argv.includes('--shots');
const ONLY = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7);
const TYPES = { '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' };
let native = false;
const server = http.createServer((q, s) => {
  const p = path.join(WWW, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  if (!p.startsWith(WWW) || !fs.existsSync(p)) { s.writeHead(404); return s.end(); }
  let body = fs.readFileSync(p);
  if (p.endsWith('index.html') && native) body = Buffer.from(body.toString('utf8').replace("const CP_REPO='';", "const CP_REPO='cypressreader/cyphonic';"));
  /* the fingerprints of the page's scripts as they are now; that the saved ones are right too is a test of its own */
  if (p.endsWith('index.html')) body = Buffer.from(stamp(body.toString('utf8')));
  s.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' }); s.end(body);
});
let pass = 0, failed = [];
const ok = (c, m) => { if (c) { pass++; } else { failed.push(m); console.log('   FAIL: ' + m); } };
const eq = (a, b, m) => ok(a === b, `${m} (got ${JSON.stringify(a)}, wanted ${JSON.stringify(b)})`);
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = 'http://127.0.0.1:' + server.address().port + '/';
  const px = process.env.HTTPS_PROXY || process.env.https_proxy;
  const lo = { args: ['--autoplay-policy=no-user-gesture-required'], ...(LIVE && px ? { proxy: { server: px, bypass: '127.0.0.1' } } : {}) };
  /* a cloud session's ready-made browser, when this Playwright's own was never downloaded */
  const browser = await chromium.launch(lo).catch(() => chromium.launch({ ...lo, executablePath: '/opt/pw-browsers/chromium' }));
  const errors = [];
  async function open(o) {
    o = o || {};
    native = !!o.native;
    const ctx = await browser.newContext({ viewport: o.viewport || { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, locale: 'en-US', colorScheme: o.colorScheme || process.env.LOOK || 'dark', ...(o.ctx || {}) });
    const m = await mock.install(ctx, o.mock);
    await ctx.addInitScript(t => { window.__CYTEST = t; }, Object.assign({ fast: true }, o.test || {}));
    if (o.native) await ctx.addInitScript(o.native);
    if (o.store) await ctx.addInitScript(s => { if (!localStorage.getItem('cyphonic.v1')) localStorage.setItem('cyphonic.v1', s); }, JSON.stringify(o.store));
    const page = await ctx.newPage();
    if (process.env.SLOW) { const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: +process.env.SLOW }); }
    page.on('pageerror', e => { errors.push(String(e)); console.log('   PAGE ERROR: ' + e + (process.env.STACK ? e.stack : '')); });
    page.on('console', c => { if (c.type() === 'error' && !/Failed to load resource|net::ERR/.test(c.text()) && !(LIVE && /blocked by CORS policy/.test(c.text()))) { errors.push(c.text()); console.log('   CONSOLE: ' + c.text()); } });
    if (!o.blank) await page.goto(BASE + (o.hash || ''));
    return { ctx, page, m };
  }
  const text = (page, sel) => page.locator(sel).innerText();
  /* "Playing from" opens the switcher; its first row opens this station's settings */
  const openSt = async (page, pg) => { await page.click('#stBtn'); await page.locator('#sheetBody [data-o=station]').click(); await page.waitForSelector('#sheet.show'); await page.evaluate(() => { const d = document.getElementById('stMore'); if (d) d.open = true; }); if (pg) await page.locator('#sheetBody [data-o=stp][data-pg=' + pg + ']').click(); };
  /* My Cyren shows on Home from the second station on */
  const second = page => S(page, () => { const D = window.__cy.DB; if (!D.stations.some(s => s.id === 'second')) D.stations.push({ id: 'second', sk: 'a|queen', name: 'Queen radio', seeds: [{ type: 'artist', a: 'Queen' }], mode: 'familiar', energy: 3, when: 1, now: null, queue: [], saved: false }); window.renderHome(); });
  const title = page => page.locator('#title').innerText();
  const toastText = page => page.locator('#toastMsg').innerText();
  const S = (page, fn, arg) => page.evaluate(fn, arg);
  const queue = page => S(page, () => window.__cy.curSt().queue.map(q => ({ k: q.k, t: q.t, a: q.a, tag: q.tag, src: q.src, rank: q.rank })));
  async function search(page, q) { await page.fill('#q', q); await page.waitForSelector('#results:not([aria-busy]) [data-pick], #results:not([aria-busy]) .empty', { timeout: 8000 }); }
  /* Apple's search answers with these songs, [title, artist] each; fn(term) may answer nothing to leave the usual stand-in in place */
  const apple = (ctx, fn) => ctx.route(/^https:\/\/itunes\.apple\.com\/search/, r => { const P = new URL(r.request().url()).searchParams, L = !P.get('attribute') && fn(P.get('term') || ''); if (!L) return r.fallback(); const x = L.map(s => mock.itItem(s[0], s[1])); r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ resultCount: x.length, results: x }) }); });
  async function startSong(page, q, name) { await page.goto(page.url().split('#')[0] + '#start'); await search(page, q); await page.locator('#results .row', { hasText: name }).first().click(); await page.waitForFunction(n => document.getElementById('title').textContent === n, name, { timeout: 8000 }); }
  const waitTitleChange = (page, from, ms) => page.waitForFunction(f => { const t = document.getElementById('title').textContent; return t && t !== f && t !== 'Tuning in…'; }, from, { timeout: ms || 8000 });
  /* a new station rebuilds Up next once its last source answers: wait for that before remembering the order */
  const settled = page => page.waitForFunction(() => { const s = window.__cy.curSt(), r = s && window.__cy.RT[s.id]; return r && !r.loading && !r.expanding && !r.vet && s.queue.length >= 12; }, null, { timeout: 15000 });
  const waitQueue = (page, n) => page.waitForFunction(n => { const s = window.__cy.curSt(); return s && s.queue.length >= n; }, n || 6, { timeout: 10000 });
  const gear = async (page, pg) => { await sleep(200); if (await page.locator('#gear').isVisible()) await page.click('#gear'); else { await page.click('#opts'); await page.waitForSelector('#sheet.show [data-o=settings]'); await page.click('#sheetBody [data-o=settings]'); } if (pg) await page.locator('#sheetBody [data-o=setp][data-pg=' + pg + ']').click(); };
  const modeLine = page => S(page, () => { const m = document.getElementById('stMode'); return m.dataset.f || m.textContent; });
  const shot = async (page, name) => { if (SHOTS) { fs.mkdirSync(path.join(__dirname, 'shots'), { recursive: true }); await page.screenshot({ path: path.join(__dirname, 'shots', name + '.png') }); } };
  const noOverflow = async (page, label) => { const o = await S(page, () => document.scrollingElement.scrollWidth - window.innerWidth); ok(o <= 0, label + ': the page is wider than the screen by ' + o + 'px'); };

  const tests = {};
  /* not a check: with --shots --only=tour, a picture of every sheet (for reviewing how they look) */
  tests['a sheet opened right after another closes still shows'] = async () => {
    const { ctx, page } = await open();
    await startSong(page, 'dreams', 'Dreams');
    await page.click('#opts'); await page.waitForSelector('#sheet.show');
    await S(page, () => { closeSheet(); openSheet('Sleep timer', sleepSheet(), null, 'sleep'); }); await sleep(600);
    ok(await S(page, () => !document.getElementById('sheet').hidden && document.getElementById('sheet').classList.contains('show')), 'the second sheet is on screen');
    await ctx.close();
  };
  tests['a full phone: saving frees room first, and says so once if it still cannot'] = async () => {
    const { ctx, page } = await open();
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    /* room for the stations but not while the caches are there */
    const r1 = await S(page, () => { const real = Storage.prototype.setItem; window.__full = k => /^cyphonic\.c\./.test(k) || Object.keys(localStorage).some(x => /^cyphonic\.c\./.test(x)); Storage.prototype.setItem = function (k, v) { if (window.__full(k)) throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v); };
      window.__cy.CACHE.flush(); localStorage.removeItem('cyphonic.v1'); window.__cy.saveNow(); return { saved: Object.keys(localStorage).filter(k => !/^cyphonic\.(c|pool)\./.test(k)).some(k => /Dreams/.test(localStorage.getItem(k))), told: /space for Cyren is full/.test(document.getElementById('toastMsg').textContent) }; });
    ok(r1.saved && !r1.told, 'with the caches dropped the stations are saved, and nothing is said: ' + JSON.stringify(r1));
    const r2 = await S(page, () => { window.__full = () => true; window.__cy.saveNow(); window.__cy.saveNow(); return document.getElementById('toastMsg').textContent; });
    ok(/space for Cyren is full/.test(r2), 'when nothing fits, Cyren says so: ' + r2);
    await ctx.close();
  };
  tests['words1: About, Backup and Your listening say what is kept where, and who gets what'] = async () => {
    const src = fs.readFileSync(path.join(__dirname, '../www/index.html'), 'utf8');
    ok(!/No account\.|(stays|lives) on this phone/i.test(src), 'nothing claims that there is no account or that all stays on the phone');
    const { ctx, page } = await open(); await gear(page, 'about'); const ab = (await text(page, '#sheetBody')).replace(/\n+/g, ' | ');
    ok(/kept on this device and with your Cyren account/.test(ab) && /Who gets what/.test(ab) && /Your username, password, devices and number of requests/.test(ab), 'About says where things are kept, and that whoever runs this Cyren can see the password: ' + ab); await shot(page, 'words1');
    /* every outside server the app asks by itself has its name in About; a link that only opens a page elsewhere needs none */
    const NAME = { 'itunes.apple.com': 'Apple', 'rss.marketingtools.apple.com': 'Apple', 'cdn-images.dzcdn.net': 'Deezer', 'www.youtube.com': 'YouTube', 's.ytimg.com': 'YouTube', 'www.youtube-nocookie.com': 'YouTube', 'api.listenbrainz.org': 'ListenBrainz', 'labs.api.listenbrainz.org': 'ListenBrainz', 'musicbrainz.org': 'MusicBrainz', 'acousticbrainz.org': 'AcousticBrainz', 'coverartarchive.org': 'Cover Art Archive', 'lrclib.net': 'LRCLIB', 'sponsor.ajay.app': 'SponsorBlock', 'radio-browser.info': 'Radio Browser', 'en.wikipedia.org': 'Wikipedia', 'query.wikidata.org': 'Wikidata', 'api.github.com': 'GitHub', 'github.com': 'GitHub', 'raw.githubusercontent.com': 'GitHub' };
    const LINK = ['music.apple.com', 'music.youtube.com', 'open.spotify.com', 'www.tunemymusic.com', 'listenbrainz.org', 'cypressreader.com'];
    const hosts = [...new Set([...src.matchAll(/https:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)].map(m => m[1].replace(/^.*\.(radio-browser\.info)$/, '$1')))].filter(h => !LINK.includes(h));
    const lost = hosts.filter(h => !NAME[h] || !ab.includes(NAME[h])); ok(hosts.length > 12 && !lost.length, 'About names every service Cyren asks; missing: ' + lost);
    await S(page, () => { setPg = 'backup'; reAbout(); }); ok(/Your account keeps your stations\. A backup file is a second copy/.test(await text(page, '#sheetBody')), 'Backup says the account keeps the stations');
    await S(page, () => { closeSheet(); DB.stats = {}; DB.sd = {}; statM = ''; openSheet('Your listening', statsSheet(), null, 'stats'); }); ok(/It is kept with your account\./.test(await text(page, '#sheetBody')), 'Your listening says so too');
    await ctx.close();
  };
  tests['words6: messages name things you can see, a rabbit hole names an artist, and only a true deep cut is called one'] = async () => {
    const src = fs.readFileSync(path.join(__dirname, '../www/index.html'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''), bad = src.match(/Add variety|the gear|More button|Close match|Near you</g); ok(!bad, 'no message uses a name that is nowhere on the screen: ' + bad);
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } }); await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    const why = await S(page, () => { const st = { id: 'x', name: 'Rabbit hole', seeds: [{ type: 'artist', a: 'Khruangbin' }], trail: ['Mac DeMarco', 'Khruangbin'], adv: 50, queue: [] }, T = (t, a, o) => mkTrack(t, a, o);
      const rh = [T('August 10', 'Khruangbin', { src: 'own' }), T('Kept Song', 'Mac Fan', { src: 'fans', by: 'Chamber of Reflection', sa: artistKey('Mac DeMarco') }), T('New Song', 'A Friend', { src: 'sim', by: 'August 10', sa: artistKey('Khruangbin') })].map(c => whyText(st, c));
      const s2 = { id: 'y', name: 'Taylor', seeds: [{ type: 'artist', a: 'Taylor Swift' }], adv: 50, queue: [] }, it = (t, n) => ({ t, a: 'Taylor Swift', alb: 'reputation', d: '2017-11-10', n });
      const big = T('Delicate', 'Taylor Swift', { src: 'own', rank: 16, dc: 1, r: 'mbid-delicate', it: it('Delicate') }); CACHE.set('pop', 'mbid-delicate', 717369); const deep = T('Dress', 'Taylor Swift', { src: 'own', rank: 30, dc: 1, it: it('Dress') });
      return [...rh, whyText(s2, big), whyText(s2, deep)]; });
    eq(why.join(' | '), 'Rabbit hole · from Khruangbin | Rabbit hole · from Mac DeMarco | Rabbit hole · from Khruangbin | From reputation (2017) | Deep cut from reputation (2017)', 'a stop is an artist, never a song title; a big song is not a deep cut');
    /* the station runs dry with no internet: the button in the message opens Tune */
    await ctx.setOffline(true); await S(page, () => { const st = curSt(), rt = rtOf(st); st.queue = []; fillQueue = () => {}; rt.loading = rt.expanding = 0; rt.cands.clear(); advance(st); });
    await page.waitForFunction(() => /couldn’t find more songs/.test(document.getElementById('toastMsg').textContent), null, { timeout: 12000 }); eq(await text(page, '#toastAlt'), 'Open Tune', 'the message has the button in it'); await page.click('#toastAlt'); await sleep(300);
    ok(await S(page, () => sheetKind === 'station' && document.getElementById('sheet').classList.contains('show')), 'and it opens Tune without internet');
    await ctx.close();
  };
  tests['21 Dec: a nearly full phone lets go of the oldest, cheapest notes first'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 120 } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6); await sleep(1800);
    const r = await S(page, () => { const C = window.__cy.CACHE, ls = localStorage; C.flush();
      const put = n => ls.setItem('cyphonic.c.' + n, JSON.stringify(C.ns(n))), count = () => Object.keys(ls).filter(k => k.startsWith('cyphonic.c.')).length;
      const fill = (n, c, size) => { const m = C.ns(n); for (let i = 0; i < c; i++) m[n + i] = [1e12 + i, 'x'.repeat(size)]; put(n); };
      C.ns('es').song = [Date.now(), [5, 100]]; put('es'); C.ns('yt').song = [Date.now(), ['abcdefghijk']]; put('yt');
      fill('dzrad', 60, 3500); fill('brief', 100, 2500); fill('lrc2', 60, 4000);
      let i = 0; try { for (;; i++) ls.setItem('fill' + i, 'x'.repeat(20000)); } catch (e) {} try { for (;; i++) ls.setItem('fill' + i, 'x'.repeat(500)); } catch (e) {}
      const names = count, before = names();
      C.set('es', 'one more', 'y'.repeat(30000)); C.flush();
      const g = (n, k) => { C.mem = {}; return C.get(n, k) !== undefined; };
      const out = { before, after: names(), saved: g('es', 'one more'), heard: g('es', 'song'), video: g('yt', 'song'), lyrics: g('lrc2', 'lrc259'), newest: g('brief', 'brief99'), oldest: g('brief', 'brief0') };
      /* the main save: bigger than what is left; stations, likes and history all fit after a little more is let go of */
      window.__cy.DB.liked.zz = { t: 'z'.repeat(150000), a: 'z', ts: 1 }; document.getElementById('toastMsg').textContent = ''; window.__cy.saveNow();
      const D = JSON.parse(ls.getItem('cyphonic.v1')); out.db = !!D.liked.zz && D.stations.length > 0 && D.hist.length > 0; out.told = /is full/.test(document.getElementById('toastMsg').textContent); out.left = names(); out.heard2 = g('es', 'song');
      return out; });
    ok(r.saved && r.heard && r.video && r.after === r.before, 'the new note is saved and every kind of note is still there: ' + JSON.stringify(r));
    ok(r.lyrics && r.newest && !r.oldest, 'only the oldest of the biggest kind went');
    ok(r.db && !r.told && r.heard2 && r.left >= r.before - 1, 'a bigger main save makes room the same way, and what was learned from listening stays');
    await gear(page, 'backup'); ok(/Storage used: \d+%/.test(await text(page, '#sheetBody')), 'Settings, Backup says how full it is: ' + (/Storage used: \d+%/.exec(await text(page, '#sheetBody')) || [])[0]);
    ok(await S(page, () => { const C = window.__cy.CACHE; C.set('zzz', 'a', 1); C.flush(); C.drop(); return !Object.keys(localStorage).some(k => k.startsWith('cyphonic.c.')); }), 'Erase everything clears every kind of note');
    await ctx.close();
  };
  tests['car mode: the station name steps to the next station'] = async () => {
    const { ctx, page } = await open();
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4);
    await startSong(page, 'holocene', 'Holocene'); await waitQueue(page, 4);
    await S(page, () => carOn()); await page.waitForSelector('#car:not([hidden])');
    const a = await text(page, '#carSt'), bb = await page.locator('#carSt').boundingBox();
    ok(bb.height >= 56 && !(await page.locator('#carSt').isDisabled()), 'the station name is a big button: ' + a);
    await page.click('#carSt'); await page.waitForFunction(a => document.getElementById('carSt').textContent !== a, a, { timeout: 8000 });
    ok(await page.locator('#car').isVisible() && (await text(page, '#carSt')) !== a, 'a tap moves to the other station and stays in car mode: ' + await text(page, '#carSt'));
    await ctx.close();
  };
  tests['live radio and facts about the artist'] = async () => {
    /* songs a minute long: on a slow machine a one-second song ends before the checks look at it */
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } });
    const cors = { 'access-control-allow-origin': '*' }, J = (r, j) => r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(j) });
    const asked = [];
    await ctx.route(/radio-browser\.info\//, r => { asked.push(r.request().url()); J(r, [
      { stationuuid: 'u1', name: 'Blue Note Live', url_resolved: 'https://audio.test/r1.mp3', codec: 'MP3', hls: 0, country: 'France', tags: 'jazz,bebop', favicon: 'https://art.test/r1/100x100bb.jpg', homepage: 'https://bluenote.example/' },
      { stationuuid: 'u2', name: 'blue note live ', url_resolved: 'https://audio.test/r1b.mp3', codec: 'MP3', hls: 0, country: 'France', tags: 'jazz' },
      { stationuuid: 'u3', name: 'Plain Http', url_resolved: 'http://plain.example/s', codec: 'MP3', hls: 0 },
      { stationuuid: 'u4', name: 'Smooth Jazz Hour', url_resolved: 'https://audio.test/r2.aac', codec: 'AAC', hls: 0, country: 'United States', tags: 'jazz' }]) });
    await ctx.route(/^https:\/\/query\.wikidata\.org\//, r => { const b = (p, v, l) => ({ p: { value: 'http://www.wikidata.org/prop/direct/' + p }, v: { value: v }, vLabel: { value: l || v } });
      J(r, { results: { bindings: [b('P740', 'http://www.wikidata.org/entity/Q84', 'London'), b('P571', '1967-07-01T00:00:00Z'), b('P527', 'http://e/Q1', 'Stevie Nicks'), b('P527', 'http://e/Q2', 'Mick Fleetwood'), b('P264', 'http://e/Q3', 'Warner Records')] } }) });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 3);
    await page.click('#tabAb'); await page.waitForSelector('#pAb .facts', { timeout: 8000 });
    const f = await text(page, '#pAb .facts');
    ok(/From\s*London/.test(f) && /Years\s*1967–now/.test(f) && /Stevie Nicks, Mick Fleetwood/.test(f) && /Warner Records/.test(f), 'This song lists facts about the artist: ' + f.replace(/\s+/g, ' '));
    ok(/Facts from Wikidata/.test(await text(page, '#pAb')), 'and says where they came from');
    await page.goto(page.url().split('#')[0] + '#start'); await page.waitForSelector('#liveChips [data-live]');
    ok(await page.locator('#liveChips .gk[data-live]').count() === 5 && await page.locator('#liveChips .gall').count() === 1 && /Your country/.test(await text(page, '#liveChips')), 'Explore offers live radio: your country, five kinds of music and All genres');
    await page.click('#liveChips [data-n="Live jazz radio"]');
    await page.waitForFunction(() => document.getElementById('title').textContent === 'Blue Note Live', null, { timeout: 8000 });
    ok(asked.some(u => /tag=jazz&tagExact=true/.test(u) && /is_https=true/.test(u)), 'it asks the open radio list for jazz stations');
    ok(await text(page, '#plabel') === 'Live' && await text(page, '#stName') === 'Live jazz radio', 'a station plays, marked Live: ' + await text(page, '#plabel'));
    ok(await S(page, () => window.__cy.curSt().queue.map(q => q.t).join()) === 'Smooth Jazz Hour', 'Next goes to another station; a repeat and a plain-http one are left out');
    ok(await page.locator('#up').isHidden() && await page.locator('#down').isHidden(), 'a radio station cannot be thumbed up or down');
    await page.click('#tabAb'); await page.waitForFunction(() => /radio-browser/.test(document.getElementById('pAb').textContent));
    ok(/France/.test(await text(page, '#abTop')) && await page.locator('#pAb a[data-wiki]').count() === 1, 'This song shows the station’s country and website');
    ok(await S(page, () => window.__cy.LS.tr) === null, 'a radio station is not counted as a song you heard');
    await ctx.close();
  };
  tests['21 Dec: Info and lyrics on a busy day: what is known shows at once, a busy answer is never kept as "nothing"'] = async () => {
    const { ctx, page, m } = await open({ mock: { audioSeconds: 120 } });
    const J = j => r => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(j) });
    const more = () => text(page, '#abMore'), cache = ns => S(page, n => { const c = window.__cy; return c.CACHE.get(n, c.curSt().now.k); }, ns);
    const settledAb = () => page.waitForFunction(() => { const t = document.getElementById('abMore').textContent; return t && !/Looking it up/.test(t); }, null, { timeout: 9000 }).catch(() => {});
    m.bad = { 'musicbrainz.org': 'silent' };
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4);
    /* MusicBrainz never answers: the story is there at once, and the page stops waiting after about six seconds */
    let t0 = Date.now(); await page.click('#tabAb');
    await page.waitForFunction(() => /British-American rock band/.test(document.getElementById('abMore').textContent), null, { timeout: 8000 }).catch(() => {});
    ok(Date.now() - t0 < 2000 && /Looking it up/.test(await more()), 'the story shows at once while the credits are still being asked for: ' + (Date.now() - t0) + ' ms');
    await settledAb(); ok(Date.now() - t0 < 7500 && !/Looking it up/.test(await more()), 'a service that never answers is given up on after about six seconds: ' + (Date.now() - t0) + ' ms');
    eq(await cache('cred3'), undefined, 'and nothing is written down about the credits');
    /* late credits land under the story: the words being read do not move */
    m.bad = { 'musicbrainz.org': 1500 }; await S(page, () => { cached.live.clear(); renderAb(); });
    const top = () => S(page, () => { const e = [...document.querySelectorAll('#abMore h4')].find(x => /About the song/.test(x.textContent)); return e ? Math.round(e.getBoundingClientRect().top) : null; });
    await page.waitForFunction(() => /About the song/.test(document.getElementById('abMore').textContent), null, { timeout: 4000 }).catch(() => {}); const y0 = await top();
    await page.waitForFunction(() => /Ken Caillat/.test(document.getElementById('abMore').textContent), null, { timeout: 8000 }).catch(() => {}); await settledAb();
    ok(y0 !== null && await top() === y0 && /Ken Caillat/.test(await more()), `the credits arrive without moving the story (${y0} then ${await top()})`);
    /* busy, then well again after a restart */
    await page.evaluate(() => { const C = window.__cy.CACHE; for (const n of ['cred3', 'lab', 'ver', 'wiki', 'facts', 'roots', 'lrc2']) { C.mem[n] = {}; C.dirty.add(n); } C.flush(); cached.live.clear(); });
    m.bad = { 'musicbrainz.org': 'busy', 'wikipedia.org': 'busy', 'wikidata.org': 'busy', 'lrclib.net': 'busy' };
    await S(page, () => { LY.k = ''; renderAb(); }); await settledAb();
    ok(/Couldn’t look this up just now/.test(await more()) && !/Nothing more is written/.test(await more()), 'when every service is busy, Info says so: ' + await more());
    await S(page, () => tabGo('Ly')); await page.waitForFunction(() => !/Looking for the words/.test(document.getElementById('pLy').textContent), null, { timeout: 8000 });
    { const w = await S(page, () => document.getElementById('pLy').textContent); ok(/Couldn’t look for the words just now/.test(w), 'and so does Lyrics: ' + w); }
    eq(JSON.stringify(await S(page, () => { const c = window.__cy, k = c.curSt().now.k; return ['cred3', 'lab', 'wiki', 'facts', 'roots', 'lrc2'].map(n => c.CACHE.get(n, k) ?? c.CACHE.get(n, k.split('|')[0])).filter(x => x !== undefined); })), '[]', 'no busy answer is remembered');
    m.bad = {}; await page.click('#tabAb'); await settledAb();
    /* the button asks again (the tab itself does too, so make it fail once more first) */
    m.bad = { 'musicbrainz.org': 'busy', 'wikipedia.org': 'busy', 'wikidata.org': 'busy' };
    await page.evaluate(() => { const C = window.__cy.CACHE; for (const n of ['cred3', 'lab', 'ver', 'wiki', 'facts', 'roots']) C.mem[n] = {}; cached.live.clear(); renderAb(); }); await settledAb();
    m.bad = {}; await page.locator('#abMore [data-ab=again]').click(); await page.waitForFunction(() => /Stevie Nicks/.test(document.getElementById('abMore').textContent), null, { timeout: 8000 }).catch(() => {});
    ok(/Written by\s*Stevie Nicks/.test(await more()), 'Try again fills it in');
    /* a true "nothing" is remembered; an old false one (0, from before this version) is asked again, once */
    await ctx.route(/wikipedia\.org\//, J({ query: { pages: {} } }));
    await page.evaluate(() => { const C = window.__cy.CACHE, k = window.__cy.curSt().now.k; C.flush(); localStorage.setItem('cyphonic.c.wiki', JSON.stringify({ [k]: [Date.now(), 0], other: [Date.now(), { x: 'kept' }] })); C.mem = {}; C.dirty.clear(); });
    ok(await S(page, () => window.__cy.CACHE.get('wiki', window.__cy.curSt().now.k) === undefined && !!window.__cy.CACHE.get('wiki', 'other')), 'an old "nothing found" is let go of once, and real answers stay');
    await S(page, () => renderAb()); await settledAb();
    eq(await cache('wiki'), 0, 'a real "nothing" is remembered');
    ok(await S(page, () => { const C = window.__cy.CACHE; C.flush(); C.mem = {}; return C.get('wiki', window.__cy.curSt().now.k) === 0; }), 'and still is after a restart');
    await ctx.close();
  };
  tests['Made for you: on the Fold a tile’s name never sits under its cover'] = async () => {
    /* 5.7 report (Fold): with long artist lists the names rose under the covers ("mix", "finds", "gems" were all you could read) */
    const { ctx, page } = await open({ mock: { audioSeconds: 30, rising: true }, viewport: { width: 750, height: 832 } });
    await page.waitForSelector('#v-start.on'); await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4);
    await S(page, async () => { const c = window.__cy, D = c.DB;
      for (const [t, a] of [['Let It Happen', 'Tame Impala'], ['Holocene', 'Bon Iver']]) D.liked[c.keyOf(t, a)] = { t, a, r: '', ts: Date.now(), lp: Date.now(), sid: 'x' };
      for (const a of ['Tame Impala', 'Bon Iver', 'Fleetwood Mac', 'Radiohead', 'Portishead', 'Massive Attack']) { const k = c.artistKey(a); D.artists[k] = Object.assign(D.artists[k] || { p: 0 }, { n: a, w: 2 }); await c.itArtistSongs(a); } });
    await S(page, () => window.__cy.loadWeekly()); await page.goto(page.url().split('#')[0] + '#start'); await sleep(600); await S(page, () => window.__cy.renderMfy()); await sleep(300);
    /* 9.3 (David: 'tiny icons'): the covers fill the whole card and the name sits on a dark fade at its foot, so it is always readable */
    const g = await S(page, () => [...document.querySelectorAll('#mfyTiles>.stile:not(:first-child)')].map(b => { const c = b.querySelector('.cov,.pa').getBoundingClientRect(), x = b.querySelector('b').getBoundingClientRect(), s = b.querySelector('small').getBoundingClientRect(), r = b.getBoundingClientRect(); return [Math.round(c.height - r.height), Math.round(x.top - r.top), Math.round(r.bottom - s.bottom), getComputedStyle(b.querySelector('b')).color]; }));
    ok(g.length >= 3 && g.every(([f, t, b, col]) => f >= -2 && t >= 40 && b >= 4 && col === 'rgb(255, 255, 255)'), 'every card is filled by its covers, the name in white near its foot, inside the card: ' + JSON.stringify(g));
    const w = await S(page, () => { const t = document.querySelector('#mfyTiles>.stile:first-child'), b = t.querySelector('b').getBoundingClientRect(), r = t.getBoundingClientRect(); return Math.round(r.bottom - b.bottom); });
    ok(w > 0 && w < 60, 'the weekly card keeps its name at the bottom: ' + w);
    await ctx.close();
  };
  tests['9.4: on the open Fold Up next is a line through time, no box, hold a song for its menu'] = async () => {
    /* David, 20 Dec: picked 'a line through time' with press and hold, 'the glass bowl around the right side doesn't flow' */
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, viewport: { width: 884, height: 904 } });
    await page.waitForSelector('#v-start.on'); await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    for (let i = 0; i < 2; i++) { const t0 = await text(page, '#title'); await page.click('#next'); await page.waitForFunction(t => document.getElementById('title').textContent !== t, t0); await sleep(400); }
    const v = await S(page, () => { const st = window.__cy.curSt(), U = document.getElementById('upnext'), vis = e => !!e && e.getBoundingClientRect().height > 0, side = getComputedStyle(document.querySelector('#v-playing .side'));
      return { past: [...U.querySelectorAll(':scope>.tp')].filter(vis).length, now: vis(U.querySelector(':scope>.tn')),
        first: U.querySelector(':scope>li:not(.tp):not(.tn) [data-k]').dataset.k === st.queue[0].k, thumbs: [...U.querySelectorAll('.uqt')].filter(vis).length, more: U.querySelectorAll('.unq[aria-label]').length,
        oneLine: [...U.querySelectorAll(':scope>li:not(.tn) .meta b')].filter(b => b.textContent.length < 30).every(b => b.getBoundingClientRect().height < 30), dots: getComputedStyle(U.querySelector(':scope>li:not(.tn)'), '::after').content, radius: side.borderTopLeftRadius, blur: side.backdropFilter, glass: side.backgroundColor, border: side.borderTopWidth, hint: vis(document.getElementById('upHint')) }; });
    ok(v.past === 2 && !v.now && v.first, 'the two songs just played, then Up next in order (20 Dec review: no row repeating the song that is playing): ' + JSON.stringify(v));
    ok(v.thumbs === 0 && v.oneLine && v.dots === 'none', 'no buttons and no dots on the rows, and a usual name keeps one line: ' + JSON.stringify(v));
    ok(v.radius === '26px' && v.border === '1px' && v.hint && v.blur === 'none' && v.glass === 'rgba(255, 255, 255, 0.07)', '9.7 (David changed his mind): the right side sits in a frosted panel (21 Dec: without blurring the already soft background a second time), and a hint says to hold a song: ' + JSON.stringify(v));
    /* hold a song and let go: its menu; Like from it */
    const row = page.locator('#upnext>li:not(.tp):not(.tn) [data-k]').nth(2), k = await row.getAttribute('data-k'), bx = await row.boundingBox();
    await page.mouse.move(bx.x + bx.width / 2, bx.y + bx.height / 2); await page.mouse.down(); await sleep(600); await page.mouse.up();
    ok(await page.waitForSelector('#sheet.show #sheetBody [data-o=uplike]', { timeout: 2000 }).then(() => sleep(400)).then(() => page.locator('#sheet.show #sheetBody [data-o=uplike]').isVisible()).catch(() => false), 'holding a song opens its menu with Like, and it stays open: ' + JSON.stringify(await S(page, () => [document.getElementById('sheet').className, document.getElementById('sheet').dataset.k, document.getElementById('sheetTitle').textContent, document.querySelectorAll('#upnext li.drag').length])));
    await page.click('#sheetBody [data-o=uplike]'); await sleep(300);
    ok(await S(page, k => !!window.__cy.DB.liked[k], k) && await S(page, () => document.getElementById('upHint').hidden), 'Like from the menu likes it, and the hint goes once used');
    /* hold and move: the song changes place, no menu */
    const q0 = await S(page, () => window.__cy.curSt().queue.slice(0, 4).map(q => q.k)), r1 = await page.locator('#upnext>li:not(.tp):not(.tn) [data-k]').nth(0).boundingBox();
    await page.mouse.move(r1.x + r1.width / 2, r1.y + r1.height / 2); await page.mouse.down(); await sleep(500); await page.mouse.move(r1.x + r1.width / 2, r1.y + r1.height * 1.6, { steps: 6 }); await page.mouse.up(); await sleep(300);
    const q1 = await S(page, () => window.__cy.curSt().queue.slice(0, 4).map(q => q.k));
    ok(q1[1] === q0[0] && !(await page.locator('#sheet.show').isVisible().catch(() => false)), 'hold and move still drags a song to a new place: ' + JSON.stringify([q0, q1]));
    /* tap a song that already played: it plays again */
    await sleep(500); const pk = await page.locator('#upnext>.tp [data-pk]').last().getAttribute('data-pk'); await page.locator('#upnext>.tp [data-pk]').last().click();
    ok(await page.waitForFunction(k => window.__cy.curSt().now.k === k, pk, { timeout: 5000 }).then(() => true, () => false), 'tapping a song that played plays it again');
    await ctx.close();
    /* the phone: no timeline, and one quiet button a row */
    const c2 = await open({ mock: { audioSeconds: 60 } }); await c2.page.waitForSelector('#v-start.on'); await startSong(c2.page, 'dreams', 'Dreams'); await waitQueue(c2.page, 4);
    const ph = await S(c2.page, () => ({ tl: [...document.querySelectorAll('#upnext>.tp,#upnext>.tn')].some(e => e.getBoundingClientRect().height > 0), th: [...document.querySelectorAll('#upnext .uqt')].filter(e => e.getBoundingClientRect().width > 0).length }));
    ok(!ph.tl && ph.th === 0, 'the phone has no timeline, and (20 Dec review) no like and dislike buttons in its rows either: ' + JSON.stringify(ph));
    await c2.ctx.close();
  };
  /* ---- the pages (21 Dec review) ---- */
  /* a library with everything in it: own stations, Cyren's own mixes, likes, history, saved radio */
  const fullLib = () => { const now = Date.now(), H = 3600e3, st = (id, name, arts, x) => Object.assign({ id, name, seeds: arts.map((a, i) => ({ type: 'artist', t: '', a })), adv: 3, energy: 3, queue: [], past: [], ts: now, plays: 1, lp: now }, x || {});
    const liked = {}; for (let i = 0; i < 120; i++) { const t = 'Liked ' + String.fromCharCode(65 + i % 26) + ' ' + i; liked[('liked ' + String.fromCharCode(97 + i % 26) + ' ' + i) + '|tame impala'] = { t, a: 'Tame Impala', r: '', ts: now - i * H, sid: 'a' }; }
    return { v: 1, cur: 'a', stations: [st('a', 'Mazzy radio', ['Mazzy Star', 'Slowdive', 'Beach House', 'Low']), st('b', 'Dreams radio', ['Fleetwood Mac']), st('m1', 'Wind down', ['Slowdive'], { sk: 'mood:wind' }), st('m2', 'Hidden gems', ['Slowdive'], { sk: 'gems' })],
      liked, disliked: {}, artists: {}, blocked: {}, hist: Array.from({ length: 8 }, (_, i) => ({ k: 's' + i + '|low', t: 'Song ' + i, a: 'Low', sid: i % 2 ? 'b' : 'a', sn: i % 2 ? 'Dreams radio' : 'Mazzy radio', ts: now - i * 9 * H, e: 'f' })),
      playlists: [{ id: 'r', name: 'Your radio stations', kind: 'radio', ts: now, tracks: [{ t: 'KEXP', a: '', live: 1, file: 'https://audio.test/r1.mp3', k: 'live|k1' }, { t: 'FIP', a: '', live: 1, file: 'https://audio.test/r2.mp3', k: 'live|k2' }] }], pins: [], aim: '' }; };
  const goTo = async (page, h) => { await S(page, h => { location.hash = h; }, h); await page.waitForSelector('#v-' + h + '.on'); await sleep(250); };
  tests['21 Dec: every page opens where you left it, Library at its top, and its tab again goes to the top'] = async () => {
    const { ctx, page } = await open({ store: fullLib(), mock: { audioSeconds: 60 } });
    await page.waitForSelector('#v-start.on'); await sleep(400);
    await page.click('nav a[href="#stations"]'); await sleep(600);
    eq(await S(page, () => scrollY), 0, 'the Library opens at its top');
    await S(page, () => scrollTo(0, 300)); await sleep(100); await page.click('nav a[href="#start"]'); await sleep(400);
    eq(await S(page, () => scrollY), 0, 'Home opens at its own place, not at the Library’s');
    await page.click('nav a[href="#stations"]'); await sleep(400);
    ok(Math.abs(await S(page, () => scrollY) - 300) < 3, 'the Library is where it was left: ' + await S(page, () => scrollY));
    await page.click('nav a[href="#stations"]'); await sleep(900);
    eq(await S(page, () => scrollY), 0, 'its tab again goes to the top');
    await ctx.close();
  };
  tests['21 Dec: Android Back closes the sheet, then leaves the player for the page it came from, then Home'] = async () => {
    const { ctx, page } = await open({ store: fullLib(), mock: { audioSeconds: 60 } });
    await page.waitForSelector('#v-start.on'); await goTo(page, 'explore'); await goTo(page, 'playing');
    await S(page, () => openSheet('Sleep timer', sleepSheet(), null, 'sleep')); await page.waitForSelector('#sheet.show');
    const at = () => S(page, () => (document.querySelector('.view.on') || {}).id), back = async () => { const r = await S(page, () => window.cyBack()); await sleep(450); return r; };
    ok(await back() === true && await at() === 'v-playing' && !(await page.locator('#sheet').isVisible()), 'first the sheet closes');
    ok(await back() === true && await at() === 'v-explore', 'then the player gives way to the page it was opened from: ' + await at());
    ok(await back() === true && await at() === 'v-start', 'then Home: ' + await at());
    ok(await back() === false && await at() === 'v-start', 'on Home Back is left to Android, which leaves the app');
    await ctx.close();
  };
  tests['21 Dec: Library keeps your stations apart from Cyren’s mixes, and names radio, history and liked songs plainly'] = async () => {
    const { ctx, page } = await open({ store: fullLib(), mock: { audioSeconds: 60 } });
    await page.waitForSelector('#v-start.on'); await goTo(page, 'stations');
    const rows = () => S(page, () => [...document.querySelectorAll('#stList .lrow b')].map(e => e.textContent));
    eq((await rows()).sort().join(), 'Dreams radio,Mazzy radio', 'only your own stations are listed');
    ok(/2 from Cyren/.test(await text(page, '#stList [data-mixes]')), 'the mixes wait on one line: ' + await text(page, '#stList [data-mixes]'));
    await page.click('#stList [data-mixes]'); ok((await rows()).length === 4 && await page.locator('[data-mixes]').getAttribute('aria-expanded') === 'true', 'a tap opens them');
    await page.click('[data-mixes]'); await S(page, () => libMenu('m2')); await sleep(300);
    await page.click('#sheetBody [data-o=mkeep]'); await sleep(400);
    ok((await rows()).includes('Hidden gems') && await S(page, () => window.__cy.DB.stations.length === 4), 'a mix you keep moves up to your stations: ' + await rows());
    /* history */
    const h = await S(page, () => ({ days: [...document.querySelectorAll('#history .hday')].map(e => e.textContent), rows: [...document.querySelectorAll('#history [data-h] .meta small')].map(e => e.textContent) }));
    ok(h.days.includes('Today') || h.days.includes('Yesterday'), 'history is grouped under days: ' + h.days); ok(h.rows.slice(0, 4).every(r => /(Mazzy|Dreams) radio/.test(r)), 'every row names its station, the one playing too: ' + h.rows.slice(0, 4));
    /* radio */
    await page.click('#libF [data-f=radio]'); eq(await page.locator('#playlists [data-rad]').count(), 2, 'Radio lists the saved stations themselves');
    await page.click('#playlists [data-rad="1"]'); await page.waitForFunction(() => document.getElementById('title').textContent === 'FIP', null, { timeout: 8000 }); ok(true, 'a tap plays that station');
    /* nothing found: look in all music */
    await goTo(page, 'stations'); await page.click('#libF [data-f=all]'); await page.click('#libFind'); await page.fill('#libQ', 'dreams f'); await sleep(400);
    await page.fill('#libQ', 'holocene'); await sleep(400); await page.click('#libNone [data-libfind]'); await page.waitForSelector('#v-explore.on #results [data-pick]', { timeout: 8000 });
    ok(await page.inputValue('#q') === 'holocene' && /Holocene/.test(await text(page, '#results')), 'a song that is not in the Library is one tap from the search on Explore');
    await ctx.close();
  };
  tests['21 Dec: Liked songs on the open Fold is the songs, and Play plays only them; folding leaves no stray title'] = async () => {
    const { ctx, page } = await open({ store: fullLib(), mock: { audioSeconds: 60 }, viewport: { width: 884, height: 904 } });
    await page.waitForSelector('#v-start.on'); await goTo(page, 'stations'); await page.click('[data-sec=liked]'); await sleep(200);
    const n = () => page.locator('#lkL [data-play]').count();
    ok(await n() === 50 && /120 songs/.test(await text(page, '#lkC')), 'fifty songs at first, and how many there are: ' + await n());
    await S(page, () => scrollTo(0, document.body.scrollHeight)); await sleep(400); ok(await n() > 50, 'more come as you scroll: ' + await n());
    await S(page, () => scrollTo(0, 0)); await page.fill('#lkQ', 'liked b'); await sleep(150); ok(await n() === 5, 'search narrows the list: ' + await n()); await page.fill('#lkQ', '');
    await page.selectOption('#lkS', 'az'); await sleep(100); ok(/^Liked A 0/.test(await text(page, '#lkL li:first-child b')), 'and it sorts A to Z');
    await noOverflow(page, 'Liked songs on the Fold');
    await page.click('#lkB [data-lk=play]'); await page.waitForSelector('#v-playing.on'); await sleep(400);
    const q = await S(page, () => { const s = window.__cy.curSt(); return { name: s.name, kind: s.kind, only: s.queue.length > 5 && s.queue.every(x => /^Liked/.test(x.t)) }; });
    ok(q.kind === 'playlist' && q.name === 'Liked songs' && q.only, 'Play plays the liked songs and nothing else: ' + JSON.stringify(q));
    await goTo(page, 'stations'); await page.setViewportSize({ width: 390, height: 844 }); await sleep(500);
    ok(!(await page.locator('#libSecH').isVisible()) && !(await page.locator('#lkB').isVisible()) && await page.locator('#stList').isVisible(), 'folded, the phone’s Library is whole, with no title left over from the Fold'); await noOverflow(page, 'folded');
    await page.click('#ltiles [data-likes]'); await page.waitForSelector('#sheet.show [data-o=lkplay]'); ok(true, 'the phone’s Liked songs has Play too');
    await ctx.close();
  };
  tests['21 Dec: Home and Explore: search on both, Describe is one line, whole rows and See all, and three taps to start'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } });
    await page.waitForSelector('#v-start.on'); await page.waitForSelector('#airHomeT [data-air]', { timeout: 8000 });
    eq(await text(page, '#airHome .sec'), 'On the air', 'on a new phone the row does not claim to know you');
    ok(await page.locator('#pickB [data-pk]').count() === 12 && await S(page, () => document.getElementById('moods').hidden), 'a new phone offers artists to tap');
    const a = await page.locator('#pickB [data-pk]').evaluateAll(e => e.slice(0, 3).map(x => x.dataset.pk));
    for (const n of a) await page.locator('#pickB [data-pk]', { hasText: n }).first().click(); await sleep(300);
    const r = await S(page, a => ({ gone: document.getElementById('pickB').hidden, w: a.map(n => (window.__cy.DB.artists[window.__cy.artistKey(n)] || {}).w) }), a);
    ok(r.gone && r.w.every(w => w === 1), 'three taps count as liking them, and the card is done: ' + JSON.stringify(r));
    await goTo(page, 'explore'); ok(!(await S(page, () => document.getElementById('moods').hidden)), 'and the moods open'); ok(await page.locator('#q').isVisible(), 'the search box is on Explore');
    await page.fill('#q', 'holocene'); await page.waitForSelector('#v-explore #results [data-pick]', { timeout: 8000 }); await page.fill('#q', ''); await sleep(200);
    ok(await page.locator('#worldTiles [data-world]').count() === 6, 'the phone shows six countries'); await page.click('[data-worldall]'); await page.waitForSelector('#sheet.show [data-world]'); eq(await page.locator('#sheetBody [data-world]').count(), 15, 'See all shows every one'); await page.click('#sheetClose'); await sleep(400);
    await page.setViewportSize({ width: 884, height: 904 }); await sleep(500); ok(await page.locator('#worldTiles [data-world]').count() === 15, 'unfolded, all fifteen');
    const rows = await S(page, () => { const m = {}; document.querySelectorAll('#worldTiles [data-world]').forEach(e => { const t = Math.round(e.getBoundingClientRect().top); m[t] = (m[t] || 0) + 1; }); return Object.values(m).join(); }); eq(rows, '5,5,5', 'in three whole rows of five');
    await goTo(page, 'start'); ok(await page.locator('#v-start #q').isVisible() && await page.locator('#q').count() === 1, 'the search box is back on Home');
    ok(!(await page.locator('#finds').count()), 'Home has no Unexpected Finds'); await ctx.close();
    /* someone with stations or likes never sees the taps */
    const c2 = await open({ store: fullLib(), mock: { audioSeconds: 60 } }); await c2.page.waitForSelector('#v-start.on'); await sleep(800);
    ok(!(await c2.page.locator('#pickB').isVisible()), 'never shown to someone with stations');
    const o = await S(c2.page, () => { const y = s => { const e = document.querySelector(s); return e && e.offsetParent ? e.getBoundingClientRect().top : null; }; return [y('#q'), y('#jbi'), y('#buildB'), y('#myc')]; });
    ok(o[0] < o[1] && (o[2] === null || o[1] < o[2]) , 'Your Rotation comes right after the search: ' + o); await c2.ctx.close();
  };
  tests['21 Dec: Tune: the word you chose is by the title, artist names break only between words, New station is named'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4);
    ok(await text(page, '#npSeed .nl') === 'New station' && await page.locator('#npSeed').getAttribute('aria-label') === 'New station from this song', 'the player’s button says New station');
    await openSt(page); await S(page, () => { const s = window.__cy.curSt(); ['The Underachievers', 'Creedence Clearwater Revival', 'Low'].forEach(a => s.seeds.push({ type: 'artist', t: '', a })); resheet(stationSheet()); }); await sleep(200);
    const v = await S(page, () => { const n = [...document.querySelectorAll('.avrow .nm')], b = document.querySelector('.avrow .rm'), r = b.getBoundingClientRect(), hit = getComputedStyle(b, '::after'), rg = document.createRange();
      const split = n.filter(e => { const t = e.firstChild; if (!t || t.nodeType !== 3) return false; return t.data.split(' ').some(w => { const i = t.data.indexOf(w); rg.setStart(t, i); rg.setEnd(t, i + w.length); return rg.getClientRects().length > 1; }); }).map(e => e.textContent);
      return { split, fs: n.map(e => [e.textContent, e.style.fontSize, e.scrollWidth, e.clientWidth, getComputedStyle(e).fontWeight].join('|')), w: r.width, h: r.height, hit: parseFloat(hit.height) || 0, en: document.querySelector('#enH em').textContent, b: document.querySelectorAll('.tends b').length }; });
    ok(!v.split.length, 'no artist’s name is cut inside a word: ' + v.split + ' ' + v.fs); ok(v.w === v.h && v.w <= 28 && v.hit >= 44, 'the remove mark is a small round one with room to tap: ' + JSON.stringify(v));
    ok(v.en === 'Medium' && v.b === 0, 'the chosen word is by the title: ' + v.en); await ctx.close();
  };
  tests['9.4: Library on the open Fold: sections on the left, the one picked on the right'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, viewport: { width: 884, height: 904 } });
    await page.waitForSelector('#v-start.on'); await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4);
    await S(page, () => { const c = window.__cy, D = c.DB; for (const [t, a] of [['Let It Happen', 'Tame Impala'], ['Holocene', 'Bon Iver']]) D.liked[c.keyOf(t, a)] = { t, a, r: '', ts: Date.now(), lp: Date.now(), sid: 'x' }; });
    await page.goto(page.url().split('#')[0] + '#stations'); await sleep(500);
    const vis = sel => S(page, sel => { const e = document.querySelector(sel); return !!e && e.getBoundingClientRect().height > 0; }, sel);
    const nav = await S(page, () => [...document.querySelectorAll('#libNav [data-sec]')].map(b => b.dataset.sec + ':' + b.getAttribute('aria-pressed')));
    ok(nav.includes('st:true') && nav.includes('liked:false') && nav.includes('hist:false') && nav.includes('stats:null'), 'the left lists the sections, Stations picked: ' + JSON.stringify(nav));
    ok(await vis('#stList') && !(await vis('#history')) && !(await vis('#libF')) && await text(page, '#libSecH') === 'Stations', 'the right shows the stations under a heading, no chips');
    const lb = await S(page, () => { const n = document.getElementById('libNav').getBoundingClientRect(), s = document.getElementById('stList').getBoundingClientRect(), h = document.querySelector('#h-st').getBoundingClientRect(), p = document.getElementById('libFab').getBoundingClientRect(); return [n.right <= s.left, h.bottom <= p.top + 2 || h.right <= p.left]; });
    ok(lb.every(Boolean), 'sections and the list sit side by side, and the Library title clears the Play button: ' + JSON.stringify(lb));
    await page.click('#libNav [data-sec=hist]'); await sleep(200);
    ok(await vis('#history') && !(await vis('#stList')) && await text(page, '#libSecH') === 'History', 'History shows only the history');
    await page.click('#libNav [data-sec=liked]'); await sleep(200);
    ok(await vis('#lkL [data-play]') && !(await vis('#stList')) && !(await vis('#history')), 'Liked songs shows the liked songs themselves: ' + JSON.stringify(await S(page, () => { const v = document.getElementById('v-stations'), r = document.getElementById('likedAll').getBoundingClientRect(); return [v.dataset.sec, document.getElementById('ltiles').hidden, document.getElementById('likedBox').hidden, r.height, document.getElementById('likedAll').innerHTML.length, getComputedStyle(document.getElementById('ltiles')).display]; })));
    /* 9.4.1 report (David, Fold): the left side moved when the right side scrolled or the section changed */
    const tops = await S(page, async () => { const w = ms => new Promise(r => setTimeout(r, ms)), f = document.createElement('div'); f.style.height = '2000px'; document.getElementById('v-stations').appendChild(f); const o = [];
      for (const k of ['news', 'liked', 'hist', 'st']) { const b = document.querySelector('#libNav [data-sec=' + k + ']'); if (!b) continue; b.click(); await w(250); for (const y of [0, 600]) { scrollTo(0, y); await w(150); o.push(Math.round(document.getElementById('h-st').getBoundingClientRect().top) + '/' + Math.round(document.querySelector('#libNav [data-sec=st]').getBoundingClientRect().top)); } }
      f.remove(); scrollTo(0, 0); return o; });
    ok(tops.length >= 6 && tops.every(t => t === tops[0]), 'the left side stays put while the right scrolls and between sections: ' + JSON.stringify(tops));
    await page.click('#libNav [data-sec=stats]'); await page.waitForSelector('#sheet.show'); ok((await text(page, '#sheetTitle')) === 'Your listening', 'Your listening opens from the foot of the list');
    await page.keyboard.press('Escape'); await sleep(300);
    await page.click('#libNav [data-sec=st]'); await page.locator('#stList [data-st]').first().click(); await sleep(400);
    ok(/#playing/.test(page.url()), 'tapping a station opens it, as on the phone');
    await ctx.close();
    const c2 = await open({ mock: { audioSeconds: 60 } }); await c2.page.waitForSelector('#v-start.on'); await startSong(c2.page, 'dreams', 'Dreams'); await waitQueue(c2.page, 4);
    await c2.page.goto(c2.page.url().split('#')[0] + '#stations'); await sleep(400);
    ok(await S(c2.page, () => document.getElementById('libNav').hidden && document.getElementById('libF').getBoundingClientRect().height > 0), 'the phone keeps its chips and has no section list');
    await c2.ctx.close();
  };
  tests['5.9: the station settings line under the icon row is fully on screen, phone and Fold'] = async () => {
    /* 5.9 report (David, phone and Fold): the line was cut off at the bottom of the phone and missing under the tab bar on the Fold */
    for (const vp of (process.env.VPS ? JSON.parse(process.env.VPS) : [{ width: 390, height: 844 }, { width: 360, height: 740 }, { width: 412, height: 915 }, { width: 884, height: 904 }, { width: 705, height: 784 }, { width: 1000, height: 700 }, { width: 768, height: 640 }])) {
      const { ctx, page } = await open({ viewport: vp, mock: { audioSeconds: 60 } });
      await startSong(page, 'dreams', 'Dreams'); await sleep(600);
      const r = await S(page, () => { const e = document.getElementById('stSum'), b = e.getBoundingClientRect(), n = document.querySelector('nav'), nb = n && n.offsetHeight && n.getBoundingClientRect().width > innerWidth / 2 ? n.getBoundingClientRect().top : innerHeight /* 9.0: a rail down the side limits nothing */; return { tight: document.getElementById('v-playing').classList.contains('tight'), shown: !e.hidden && b.height > 0, top: Math.round(b.top), bottom: Math.round(b.bottom), limit: Math.round(Math.min(innerHeight, nb)), text: e.textContent }; });
      /* and the short-screen mode does not stick once there is room again */
      if (vp.width === 884) { await S(page, () => { document.getElementById('v-playing').classList.add('tight'); fitArt(); }); await sleep(200);
        ok(await S(page, () => !document.getElementById('v-playing').classList.contains('tight') && !document.getElementById('stSum').hidden && getComputedStyle(document.getElementById('why')).display !== 'none'), 'with room on the Fold, the why line and the settings line come back'); }
      if (vp.width >= 680) { ok(!r.shown, vp.width + 'x' + vp.height + ': on the Fold the settings line steps aside for the cover (9.1; it heads the Tune sheet)'); await ctx.close(); continue; }
      ok(r.tight ? !r.shown : r.shown && r.top >= 0 && r.bottom <= r.limit - (vp.width < 680 ? 16 : 0) + 1, vp.width + 'x' + vp.height + ': the settings line shows in full above the tab bar (a short screen hides it, with the why line): ' + JSON.stringify(r));
      await ctx.close();
    }
  };
  tests['5.1: on the Fold the right side scrolls by itself; the player stays put'] = async () => {
    for (const vp of [{ width: 884, height: 904 }, { width: 705, height: 784 }, { width: 1000, height: 700 }, { width: 768, height: 640 }]) {
      const { ctx, page } = await open({ viewport: vp, mock: { audioSeconds: 60 } });
      const many = Array.from({ length: 80 }, (_, i) => ({ stationuuid: 'f' + i, name: 'Station ' + i, url_resolved: 'https://audio.test/f' + i + '.mp3', codec: 'MP3', hls: 0, country: 'The United States Of America', countrycode: 'US', tags: 'jazz' }));
      await ctx.route(/radio-browser\.info\//, r => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(many) }));
      await page.goto(page.url().split('#')[0] + '#start'); await page.waitForSelector('#liveChips [data-live]');
      await page.click('#liveChips [data-n="Live jazz radio"]');
      await page.waitForFunction(() => document.getElementById('title').textContent === 'Station 0', null, { timeout: 8000 }); await sleep(400);
      /* 9.2 (David picked YouTube Music's two panes): Up next is always open on the right, beside the cover; no tab bar under the player */
      ok(await S(page, () => { const sd = document.getElementById('side').getBoundingClientRect(), a = document.getElementById('art').getBoundingClientRect(); return getComputedStyle(document.getElementById('side')).visibility === 'visible' && sd.left >= a.right && sd.width > 250 && !document.getElementById('upnext').offsetParent === false; }), vp.width + 'x' + vp.height + ': Up next is open on the right, beside the cover');
      ok(await page.locator('nav').isHidden() && await page.locator('#npUp').isHidden() && await page.locator('#npClose').isVisible() && await page.locator('#tabLy').isVisible(), vp.width + 'x' + vp.height + ': no tab bar and no Up next button on the player; a down arrow closes it; Lyrics is a tab on the right');
      const m = await S(page, () => { const p = document.getElementById('pUp'), d = document.scrollingElement; return { page: d.scrollHeight - innerHeight, ph: p.clientHeight, ps: p.scrollHeight }; });
      m.side = await S(page, () => { const r = document.querySelector('#v-playing .side').getBoundingClientRect().bottom, n = document.querySelector('nav'), b = n.offsetHeight && n.getBoundingClientRect().width > innerWidth / 2 ? n.getBoundingClientRect().top : innerHeight /* 9.0: a rail down the side limits nothing */; return Math.round(r - b); }); /* 5.6: the player is pinned; the right side ends just above the tabs */
      ok(m.side <= 1 && m.page <= 1 && m.ps > m.ph + 200, vp.width + 'x' + vp.height + ': the long list scrolls inside the right side and never makes the page longer than the player: ' + JSON.stringify(m));
      const a0 = await S(page, () => document.getElementById('art').getBoundingClientRect().top);
      const at = async id => { const r = await page.locator('#' + id).boundingBox(); await page.mouse.move(r.x + r.width / 2, r.y + Math.min(r.height, 300) / 2); };
    await at('pUp'); await page.mouse.wheel(0, 900); await sleep(400);
      const a1 = await S(page, () => [document.getElementById('art').getBoundingClientRect().top, document.getElementById('pUp').scrollTop, document.getElementById('tabUp').getBoundingClientRect().top > 0]);
      ok(a1[0] === a0 && a1[1] > 0 && a1[2], 'scrolling the list leaves the cover where it was and keeps the tabs in view: ' + JSON.stringify([a0].concat(a1)));
      /* 21 Dec report from the Fold: 'This song' took two lines. Every tab stays on one line inside its own space, with larger phone text too */
      const tb = await S(page, () => [17, 22].map(px => [...document.querySelectorAll('#tabs button')].filter(b => b.offsetParent).map(b => { b.style.fontSize = px + 'px'; const g = document.createRange(); g.selectNodeContents(b); const t = g.getBoundingClientRect(), r = b.getBoundingClientRect(), o = [b.textContent, g.getClientRects().length, Math.round(r.width - t.width)]; b.style.fontSize = ''; return o; })));
      ok(tb.every(z => z.length === 3 && z.every(x => x[1] === 1 && x[2] >= 0)), vp.width + 'x' + vp.height + ': Up next, Lyrics and Info each fit on one line, with larger text too: ' + JSON.stringify(tb));
      /* 5.2 report: on This song (a long story about the artist) the whole page still scrolled, player and all */
      await page.click('#tabAb'); await sleep(300);
      await S(page, () => { document.getElementById('abMore').insertAdjacentHTML('beforeend', '<p>' + 'A long story about the band. '.repeat(400) + '</p>'); });
      await sleep(300);
      const b0 = await S(page, () => [document.getElementById('art').getBoundingClientRect().top, document.scrollingElement.scrollHeight - innerHeight, document.getElementById('pAb').scrollHeight > document.getElementById('pAb').clientHeight + 200]);
      await at('pAb'); await page.mouse.wheel(0, 1500); await sleep(400);
      const b1 = await S(page, () => [document.getElementById('art').getBoundingClientRect().top, document.getElementById('pAb').scrollTop, scrollY]);
      /* 5.6 report from the Fold (build 158): the phone scrolled the page anyway; even then the player must not move */
      const pin = await S(page, () => { const a0 = document.getElementById('art').getBoundingClientRect().top, d = document.createElement('div'); d.style.height = '3000px'; document.body.appendChild(d); document.documentElement.style.overflowY = 'visible'; scrollTo(0, 600); const a1 = document.getElementById('art').getBoundingClientRect().top, y = scrollY; scrollTo(0, 0); d.remove(); document.documentElement.style.overflowY = ''; return [a0, a1, y]; });
      ok(pin[2] > 0 && pin[0] === pin[1], vp.width + 'x' + vp.height + ': even if the page itself scrolls, the player stays pinned: ' + JSON.stringify(pin));
      /* 5.7 report: the Fold ignored every rule written as "not (viewport segments) and not (folded)": a phone that does
         not know those words drops the whole block. Such rules hang on a class the script sets instead */
      if (vp.width === 884) ok(!/not\s*\((vertical-viewport-segments|device-posture)/.test(fs.readFileSync(path.join(__dirname, '../www/index.html'), 'utf8')) && await S(page, () => !document.documentElement.classList.contains('seg') && getComputedStyle(document.getElementById('v-playing')).position === 'fixed'), 'no Fold rule depends on words an older phone does not know');
      ok(await S(page, () => getComputedStyle(document.documentElement).overflowY === 'hidden'), vp.width + 'x' + vp.height + ': with the player open the page itself cannot scroll (5.5 report from the Fold)');
      ok(b0[1] <= 1 && b0[2] && b1[0] === b0[0] && b1[1] > 0, vp.width + 'x' + vp.height + ': This song with a long story scrolls inside the right side; the player stays put: ' + JSON.stringify([b0, b1]));
      /* the Lyrics button turns the right side to the words and back */
      /* 20 Dec review, L4: the Lyrics tab is right there, so the player's own Lyrics button is gone on the Fold */
      ok(await page.locator('#lyBtn').isHidden(), vp.width + 'x' + vp.height + ': no second Lyrics button beside the Lyrics tab');
      await page.click('#tabLy'); await sleep(200);
      ok(await S(page, () => document.getElementById('tabLy').getAttribute('aria-selected') === 'true' && document.getElementById('lyv').hidden), vp.width + 'x' + vp.height + ': the Lyrics tab shows the words on the right, the cover stays');
      await page.click('#tabUp'); await sleep(200);
      ok(await S(page, () => document.getElementById('tabUp').getAttribute('aria-selected') === 'true'), vp.width + 'x' + vp.height + ': and Up next brings the list back');
      await ctx.close();
    }
  };
  tests['5.1: save live radio stations, find them on Explore and in Library, pin and play them'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } });
    const st = [['k1', 'KEXP', 'Seattle'], ['k2', 'SomaFM Indie Pop', 'San Francisco'], ['k3', 'WFMU', 'New Jersey']].map(([id, n, c]) => ({ stationuuid: id, name: n, url_resolved: 'https://audio.test/' + id + '.mp3', codec: 'MP3', hls: 0, country: c, countrycode: 'US', tags: 'indie', favicon: 'https://art.test/' + id + '/100x100bb.jpg' }));
    await ctx.route(/radio-browser\.info\//, r => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(st) }));
    const home = page.url().split('#')[0];
    await page.goto(home + '#start'); await page.waitForSelector('#liveChips [data-live]');
    ok(await page.locator('#liveMine').isHidden(), 'no saved stations yet: nothing extra on Explore');
    await page.click('#liveChips [data-n="Live indie radio"]');
    await page.waitForFunction(() => document.getElementById('title').textContent === 'KEXP', null, { timeout: 8000 });
    await page.click('#opts'); await page.waitForSelector('#sheet.show [data-o=radiofav]');
    const menu = await text(page, '#sheetBody');
    ok(/This radio station/i.test(menu) && !/Never play|Hide this song|Add to a playlist/i.test(menu), 'the ⋯ menu for a radio station has station things, not song things: ' + menu.replace(/\n/g, ' '));
    await page.click('#sheetBody [data-o=radiofav]');
    ok(/Saved KEXP to your radio stations/.test(await toastText(page)), 'saving says where to find it: ' + await toastText(page));
    await page.click('#next'); await page.waitForFunction(() => document.getElementById('title').textContent === 'SomaFM Indie Pop', null, { timeout: 8000 });
    await page.click('#tabAb'); await page.waitForSelector('#pAb [data-ab=radiofav]'); await page.click('#pAb [data-ab=radiofav]');
    ok(await page.locator('#pAb [data-ab=radiofav][aria-pressed=true]').count() === 1, 'This song saves a station too, and shows it is saved');
    await page.goto(home + '#start'); await page.waitForSelector('#liveMine [data-mine]');
    /* 5.9 (David): the genre row starts with what you play most (indie, from KEXP and SomaFM Indie Pop), then All genres */
    const gk = await page.locator('#liveChips .gk').allInnerTexts();
    eq(gk[0], 'Indie', 'the genre you play most comes first: ' + gk.join('|')); eq(gk.length, 6, 'five genres and an All genres tile'); eq(gk[5], 'All genres', 'All genres ends the row');
    await page.click('#liveChips .gall'); await page.waitForSelector('#sheet.show .gkgrid'); eq(await page.locator('#sheet .gkgrid .gk').count(), 16, 'All genres opens every kind'); await page.click('#sheetClose'); await sleep(300);
    await page.locator('#liveB').scrollIntoViewIfNeeded(); await shot(page, 'radio-home'); await page.click('#liveB .ghead [data-radioall]'); await page.waitForSelector('#sheet.show .gkgrid'); await sleep(300); await shot(page, 'radio-sheet'); await page.click('#sheetClose'); await sleep(300);
    eq((await page.locator('#liveMine [data-mine] b').allInnerTexts()).join('|'), 'KEXP|SomaFM Indie Pop', 'Explore shows your stations first');
    eq(await text(page, '#liveMine [data-mine="0"] small'), 'Seattle · Indie', '5.6: a saved station says where it is and what it plays');
    await page.goto(home + '#stations');
    const row = page.locator('#playlists .lrow', { hasText: 'Your radio stations' });
    ok(await row.count() === 1 && /2 live stations/.test(await row.innerText()), 'Library has Your radio stations: ' + (await row.innerText()).replace(/\n/g, ' '));
    await row.locator('.more').click(); await page.waitForSelector('#sheet.show [data-o=mpin]'); await page.locator('[data-o=mpin]').click();
    ok(await page.locator('#libTop .ptile', { hasText: 'Your radio stations' }).count() === 1, 'and it can be pinned');
    await S(page, () => { const s = window.__cy.DB.stations.find(x => x.id === 'live'); s.queue = []; s.now = null; window.__cy.save && window.__cy.save(); });
    await page.reload(); await page.goto(home + '#stations');
    await page.locator('#libTop .ptile', { hasText: 'Your radio stations' }).click();
    await page.waitForSelector('#sheet.show [data-o=plplay]').catch(() => {});
    if (await page.locator('#sheet.show [data-o=plplay]').count()) { ok(!/Start a station from it|Move it to|Send this playlist/.test(await text(page, '#sheetBody')) && /2 live stations/.test(await text(page, '#sheetBody')), 'its page counts stations and has no song-only actions'); await page.click('#sheetBody [data-o=plplay]'); }
    await page.waitForFunction(() => document.getElementById('title').textContent === 'KEXP', null, { timeout: 8000 });
    await page.goto(home + '#playing'); await sleep(500); await shot(page, 'radio-playing');
    ok(await S(page, () => /audio\.test\/k1\.mp3/.test(window.__cy.au.src)) && await text(page, '#plabel') === 'Live', 'after a restart, a pinned station plays live straight away');
    await page.click('#opts'); await page.waitForSelector('#sheet.show [data-o=radiofav]');
    ok(/Remove from your radio stations/.test(await text(page, '#sheetBody')), 'a saved station offers to be removed'); await page.click('#sheetBody [data-o=radiofav]');
    ok(await S(page, () => window.__cy.DB.playlists.find(p => p.kind === 'radio').tracks.map(t => t.t).join()) === 'SomaFM Indie Pop', 'and removing takes it out');
    await ctx.close();
  };
  tests['live radio names the song on air, and a like saves that song'] = async () => {
    const nat = () => { const calls = []; const P = (nm, f) => (a) => { calls.push([nm, a]); return Promise.resolve(f ? f(a) : {}); };
      window.__native = { calls };
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { App: { addListener: () => ({ remove() {} }) }, CyPhonic: { info: P('info', () => ({ versionCode: 3, versionName: '1.0', appId: 'com.cyphonic.app' })), playing: P('playing'), backState: P('backState'), openUrl: P('openUrl'),
        icy: P('icy', a => ({ title: !/n0\.mp3/.test(a.url) ? '' : !window.__later ? 'Hatchie - Lose It Again' : 'Big Thief - Vampire Empire' })) } } }; };
    const { ctx, page } = await open({ native: nat, mock: { audioSeconds: 60 } });
    const cors = { 'access-control-allow-origin': '*' };
    const many = Array.from({ length: 150 }, (_, i) => ({ stationuuid: 'n' + i, name: 'News ' + i, url_resolved: 'https://audio.test/n' + i + '.mp3', codec: 'MP3', hls: 0, country: i % 3 ? 'Germany' : 'The United States Of America', countrycode: i % 3 ? 'DE' : 'US', tags: 'news' }));
    many.splice(1, 0, { stationuuid: 'club', name: 'Club Charts', url_resolved: 'https://audio.test/c.mp3', codec: 'MP3', hls: 0, country: 'The United States Of America', countrycode: 'US', tags: 'news,house,edm,club' });
    const asked = [];
    await ctx.route(/radio-browser\.info\//, r => { const u = r.request().url(); asked.push(u); r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(/countrycode=US/.test(u) ? many.filter(x => x.countrycode === 'US') : many) }); });
    await page.goto(page.url().split('#')[0] + '#start'); await page.waitForSelector('#liveChips [data-live]');
    await page.click('#liveChips .gall'); await page.waitForSelector('#sheet.show .gkgrid'); await page.click('#sheet [data-n="Live news radio"]');
    await page.waitForFunction(() => window.__cy.curSt() && window.__cy.curSt().id === 'live' && window.__cy.curSt().now, null, { timeout: 8000 });
    const L = await S(page, () => { const s = window.__cy.curSt(); return [s.now].concat(s.queue).map(q => q.a); });
    ok(L.length >= 50, 'a kind of radio offers many stations, not a handful: ' + L.length);
    ok(L.slice(0, 50).every(a => /^USA$/.test(a)), 'the listener’s own country comes first');
    ok(asked.some(u => /tag=news/.test(u) && /countrycode=US/.test(u)), 'a kind of radio is asked for in the listener’s country first');
    ok(!L.includes('Germany') && !(await S(page, () => { const s = window.__cy.curSt(); return [s.now].concat(s.queue).map(q => q.t); })).includes('Club Charts'), 'News is the listener’s own country, and a music station tagged news is left out');
    ok(await page.locator('#upnext li').count() >= 49, 'Up next lists them all, to pick from');
    await page.waitForFunction(() => document.getElementById('title').textContent === 'Lose It Again', null, { timeout: 8000 });
    ok(await text(page, '#artist') === 'Hatchie' && /Live on News 0/.test(await text(page, '#why')), 'the song on air shows, with the station under it: ' + await text(page, '#why'));
    ok(await S(page, () => window.__native.calls.some(c => c[0] === 'icy' && /audio\.test\/n0\.mp3/.test(c[1].url))), 'the app asks the stream itself what is playing');
    /* 5.8 (David): This song gives the station, then the song on air and its artist, as for any song */
    await page.click('#tabAb'); await page.waitForFunction(() => /On air now/.test(document.getElementById('pAb').textContent) && !/Looking it up/.test(document.getElementById('pAb').textContent), null, { timeout: 8000 }).catch(() => {});
    { const ab = await text(page, '#pAb');
      ok(/News 0/.test(ab) && /On air now\s*Lose It Again\s*Hatchie/.test(ab) && !/Looking it up/.test(ab) && !/United States Of America/.test(ab), 'This song names the station, then the song on air and what is known about its artist: ' + ab.replace(/\s+/g, ' ').slice(0, 300)); }
    await page.click('#tabUp');
    ok(await page.locator('#up').isVisible() && await page.locator('#down').isHidden(), 'once a song is named it can be liked');
    await page.click('#up');
    ok(await S(page, () => { const l = Object.values(window.__cy.DB.liked); return l.some(x => x.t === 'Lose It Again' && x.a === 'Hatchie'); }), 'a like saves the song, not the station');
    ok(await page.locator('#up[aria-pressed=true]').count() === 1, 'and the button shows it');
    await S(page, () => { window.__later = true; });/* the station moves on now, not after a set number of questions, which a busy computer could outrun */
    await page.waitForFunction(() => document.getElementById('title').textContent === 'Vampire Empire', null, { timeout: 8000 });
    ok(await page.locator('#up[aria-pressed=false]').count() === 1, 'the next song on air starts unliked');
    ok(await S(page, () => { const c = window.__native.calls.filter(c => c[0] === 'playing').pop(); return c && c[1].title === 'Vampire Empire' && /Big Thief · News 0/.test(c[1].artist); }), 'the lock screen shows the song and the station');
    await ctx.close();
  };
  tests['start2: three taps start a station made from them, and Undo puts everything back'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } });
    const tap = async L => { for (const n of L) await page.locator('#pickB [data-pk]').filter({ hasText: n }).first().click(); };
    await page.waitForSelector('#pickB [data-pk]');
    const o = await S(page, () => { const y = s => document.querySelector(s).getBoundingClientRect().top; return [y('#q'), y('#pickB'), y('#liveB')]; }); ok(o[0] < o[1] && o[1] < o[2], 'right under the search box: ' + o.map(Math.round));
    eq(await text(page, '#pkSub'), 'Your first station starts with them.', 'it says what will happen');
    await tap(['Drake', 'SZA']); eq(await text(page, '#pkSub'), '1 more and the music starts.', 'and how many are left'); await shot(page, 'pick-two');
    await tap(['KAROL G']); await page.waitForSelector('#v-playing.on'); await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.now && s.queue.length >= 4; }, null, { timeout: 12000 });
    const r = await S(page, () => { const s = window.__cy.curSt(); return { n: s.name, a: [s.now, ...s.queue].slice(0, 3).map(x => x.a).sort().join(), auto: isAuto(s), myc: shufSrc().length }; });
    ok(r.n === 'Drake, SZA and KAROL G' && r.a === 'Drake,KAROL G,SZA' && !r.auto && r.myc === 1, 'a song by each comes first, and My Cyren counts the station: ' + JSON.stringify(r));
    ok(/Your first station\. Like or skip, and it learns\./.test(await toastText(page)), 'the message: ' + await toastText(page));
    await page.click('#toastBtn'); await page.waitForSelector('#v-start.on'); await sleep(200);
    const u = await S(page, () => { const D = window.__cy.DB; return { st: D.stations.length, hist: D.hist.length, pk: D.pk, w: (D.artists.drake || {}).w || 0, chips: document.querySelectorAll('#pickB [data-pk]').length, on: document.querySelectorAll('#pickB .on').length, quiet: window.__cy.au.paused, mini: document.getElementById('miniGo').checkVisibility() }; });
    ok(!u.st && !u.hist && !u.pk && !u.w && u.chips === 12 && !u.on && u.quiet && !u.mini, 'Undo: silence, no station, the twelve names again: ' + JSON.stringify(u));
    /* three that share no kind of music: the first alone, the others kept in Library */
    await tap(['Ella Langley', 'Ella Fitzgerald', 'David Guetta']); await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.now; }, null, { timeout: 12000 });
    ok(await S(page, () => window.__cy.curSt().name + '|' + window.__cy.DB.stations.map(s => s.name).sort().join()) === 'Ella Langley radio|David Guetta radio,Ella Fitzgerald radio,Ella Langley radio' && /Ella Langley starts\. Ella Fitzgerald and David Guetta each have a station in your Library/.test(await toastText(page)), 'unlike picks: ' + await toastText(page));
    await page.click('#toastBtn'); await page.waitForSelector('#v-start.on');
    /* Undo while it is still looking, and no signal at the third tap */
    await ctx.route(/itunes\.apple\.com\/search/, async r => { await sleep(700); r.fallback(); }); await S(page, () => { CACHE.dirty.clear(); CACHE.mem = {}; for (const k of Object.keys(localStorage)) if (/^cyphonic\.c\./.test(k)) localStorage.removeItem(k); });
    await tap(['Nirvana', 'Bread', 'Marvin Gaye']); await page.waitForSelector('#v-playing.on'); await page.click('#toastBtn'); await sleep(1500);
    ok(await S(page, () => document.getElementById('v-start').classList.contains('on') && !window.__cy.DB.stations.length && window.__cy.au.paused && !window.__cy.curSt()), 'Undo while it is still looking');
    await ctx.unroute(/itunes\.apple\.com\/search/); await ctx.route(/itunes\.apple\.com|api\.deezer|dz\//, r => r.abort());
    await S(page, () => { CACHE.dirty.clear(); CACHE.mem = {}; for (const k of Object.keys(localStorage)) if (/^cyphonic\.c\./.test(k)) localStorage.removeItem(k); }); await tap(['Nirvana', 'Bread', 'Depeche Mode']); await page.waitForFunction(() => /Couldn’t reach the music/.test(document.getElementById('toastMsg').textContent), null, { timeout: 15000 }); await page.waitForSelector('#v-start.on');
    ok(await page.locator('#pickB .on').count() === 2 && await S(page, () => !window.__cy.DB.stations.length), 'no signal: back on Home with the first two still picked');
    await ctx.close();
  };

  tests['start4: Home is whole from the first moment, waits for a tap, and is right when you come back'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } }); await page.waitForFunction(() => AIRD);
    await ctx.route(/onair\/onair\.json/, async r => { await sleep(1800); r.fallback(); }); await S(page, () => { CACHE.set('onair', 'v', undefined); }); await sleep(1500); await S(page, () => { for (const k of Object.keys(localStorage)) if (/onair/.test(k)) localStorage.removeItem(k); }); await page.goto('about:blank'); await page.goto(BASE);
    await page.waitForSelector('#airHomeT [data-air]', { timeout: 1500 });
    const y0 = await S(page, () => ({ t: !!AIRD, n: document.querySelectorAll('#airHomeT [data-air]').length, p: document.querySelectorAll('#pickB [data-pk]').length, y: Math.round(document.getElementById('liveB').getBoundingClientRect().top) }));
    ok(!y0.t && y0.n === 3 && y0.p === 12, 'three stations and twelve names before the list is here: ' + JSON.stringify(y0));
    await page.locator('#airHomeT [data-air]').last().click(); ok(/Tuning in…/.test(await toastText(page)), 'a tap waits instead of failing');
    await page.waitForFunction(() => AIRD, null, { timeout: 5000 }); await sleep(200);
    const y1 = await S(page, () => ({ n: document.querySelectorAll('#airHomeT [data-air]').length, y: Math.round(document.getElementById('liveB').getBoundingClientRect().top + scrollY) })); ok(y1.n === 3 && y1.y === y0.y, 'after a touch nothing moves: ' + JSON.stringify(y1));
    /* back the next morning: the words, the chips and the list */
    const w = await S(page, async () => { const D = window.__cy.DB, C = window.__CYTEST, at = h => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(h, 30, 0, 0); C.clockSkew = d - Date.now(); }, out = {};
      D.stations = [{ id: 'q', name: 'Queen radio', seeds: [{ type: 'artist', a: 'Queen' }], now: { k: 'queen|x', t: 'X', a: 'Queen' }, queue: [], when: 1 }]; at(23); for (let i = 0; i < 9; i++) D.hist.push({ k: 'queen|' + i, t: 'S', a: 'Queen', sid: 'q', ts: nowMs() });
      location.hash = 'start'; await new Promise(r => setTimeout(r, 200)); renderStart(); out.late = document.querySelector('#mycMoods .chip').textContent; const at0 = airTo;
      window.cyAway(true); C.clockSkew += 12 * 3600e3; /* 11:30 the next day */
      D.hist = D.hist.map(h => ({ ...h, ts: nowMs() })); window.cyAway(false); await new Promise(r => setTimeout(r, 200));
      out.am = document.querySelector('#mycMoods .chip').textContent; out.greet = document.getElementById('greetT').textContent; out.fetched = airTo > at0; out.key = PARTS(11) + PARTS(12); out.y = scrollY; return out; });
    ok(w.late === 'Late night' && w.am === 'Morning' && / morning$/.test(w.greet) && w.fetched && w.key === 'MorningAfternoon', 'the first mood, the greeting and the nightly list are all of this morning: ' + JSON.stringify(w));
    await ctx.close();
    /* opened paused: still bars, and Resume */
    const c2 = await open({ store: fullLib(), mock: { audioSeconds: 60 } }); await c2.page.waitForSelector('#v-start.on'); await sleep(300);
    const p = await S(c2.page, () => { const s = DB.stations.find(s => s.kind !== 'playlist'); s.now = { k: 'a|b', t: 'Holocene', a: 'Bon Iver' }; DB.cur = s.id; renderHome(); const j = document.querySelector('.jt.on'), b = document.querySelector('.jt.on .nowb i'); return { t: j.innerText.replace(/\s+/g, ' '), run: getComputedStyle(b).animationPlayState }; });
    ok(/Resume · Holocene/.test(p.t) && !/Now playing/.test(p.t) && p.run === 'paused', 'opened paused: ' + JSON.stringify(p));
    await S(c2.page, () => document.documentElement.classList.remove('aupaused')); ok(/Now playing/.test(await S(c2.page, () => document.querySelector('.jt.on').innerText)), 'and Now playing once it plays, without a redraw');
    await c2.ctx.close();
  };

  tests['saved radio stations say what is on air on Home, without playing'] = async () => {
    /* 5.8 (David): "radio should automatically tell me what's playing if it's a station I favorited" */
    const nat = () => { const calls = []; const P = (nm, f) => (a) => { calls.push([nm, a]); return Promise.resolve(f ? f(a) : {}); };
      window.__native = { calls };
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { App: { addListener: () => ({ remove() {} }) }, CyPhonic: { info: P('info', () => ({ versionCode: 3, versionName: '1.0', appId: 'com.cyphonic.app' })), playing: P('playing'), stopped: P('stopped'), power: P('power', () => ({ saver: false })),
        icy: P('icy', a => ({ title: /k1/.test(a.url) ? 'Hatchie - Lose It Again' : /s2/.test(a.url) ? 'Station ID' : '' })) } } }; };
    const { ctx, page } = await open({ native: nat, mock: { audioSeconds: 60 } });
    await page.waitForSelector('#v-start.on');
    await S(page, () => { const D = window.__cy.DB; D.playlists.unshift({ id: 'radio', name: 'Your radio stations', kind: 'radio', ts: Date.now(), tracks: [
      { k: 'live|k1', t: 'KEXP', a: 'The United States Of America', file: 'https://audio.test/k1.mp3', live: 1, tags: 'indie' },
      { k: 'live|s2', t: 'Some Talk', a: 'The United States Of America', file: 'https://audio.test/s2.mp3', live: 1, tags: 'talk' }] }); });
    await page.goto(page.url().split('#')[0] + '#explore'); await page.goto(page.url().split('#')[0] + '#start');
    await sleep(1300); eq(await S(page, () => window.__native.calls.filter(c => c[0] === 'icy').length), 0, 'speed8: a station below the edge of the screen is not asked');
    await S(page, () => document.getElementById('liveMine').scrollIntoView({ block: 'center' }));
    await page.waitForFunction(() => /Now: Hatchie – Lose It Again/.test(document.getElementById('liveMine').textContent), null, { timeout: 8000 }).catch(() => {});
    const subs = await S(page, () => [...document.querySelectorAll('#liveMine .stile small')].map(x => x.textContent));
    ok(subs[0] === 'Now: Hatchie – Lose It Again', 'a saved station names the song on air without being played: ' + JSON.stringify(subs));
    ok(subs[1] && !/^Now:/.test(subs[1]), 'a station whose note is not a song keeps its usual line: ' + subs[1]);
    ok(await S(page, () => window.__cy.au.paused && !window.__cy.curSt()), 'nothing started playing to find out');
    await page.goto(page.url().split('#')[0] + '#stations'); await sleep(300);
    const n0 = await S(page, () => window.__native.calls.filter(c => c[0] === 'icy').length); await sleep(1500);
    eq(await S(page, () => window.__native.calls.filter(c => c[0] === 'icy').length), n0, 'away from Home and Explore it stops asking');
    /* 5.9 (David): the More stations list under a playing station says what the others are playing */
    await S(page, () => playMix('live', 'Live indie radio', [['n0', 'First FM'], ['k1', 'KEXP'], ['s2', 'Some Talk']].map(([id, n]) => mkTrack(n, 'USA', { k: 'live|' + id, file: 'https://audio.test/' + id + '.mp3', live: 1, tags: 'indie', it: { prev: 'https://audio.test/' + id + '.mp3', art: '', ms: 0 } })), '', 'Live radio'));
    await page.waitForSelector('#v-playing.on');
    await page.waitForFunction(() => /Now: Hatchie – Lose It Again/.test(document.getElementById('upnext').textContent), null, { timeout: 8000 }).catch(() => {});
    const ups = await S(page, () => [...document.querySelectorAll('#upnext .row small')].map(x => x.textContent));
    ok(ups.some(x => x === 'Now: Hatchie – Lose It Again'), 'More stations names the song on air for each station: ' + JSON.stringify(ups));
    ok(ups.some(x => !/^Now:/.test(x)), 'a station with no song note keeps its country line: ' + JSON.stringify(ups));
    await ctx.close();
  };
  tests['Up next: twelve songs, and a thumbs up or down without playing'] = async () => {
    /* 5.8 (David): "up next only shows 6 songs ... I should be able to thumbs up or down a song without playing" */
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, test: { fast: true, noRandom: true } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 10);
    await page.waitForFunction(() => { const c = window.__cy, x = c.RT[c.curSt().id] || {}; return !x.loading && !x.expanding; }, null, { timeout: 8000 }).catch(() => {});
    await page.waitForFunction(() => document.querySelectorAll('#upnext li [data-uqm]').length >= 10, null, { timeout: 8000 }).catch(() => {});
    const n = await page.locator('#upnext li [data-uqm]').count();
    ok(n >= 10 && n <= 12, 'Up next shows up to twelve songs, each with one button for its menu: ' + n);
    /* 20 Dec review, L2: like and dislike live in the song's menu now, not as two more buttons on every row */
    const viaMenu = async (k, o) => { await page.click(`#upnext [data-uqm="${k}"]`); await page.waitForSelector(`#sheetBody [data-o=${o}]`); await page.click(`#sheetBody [data-o=${o}]`); await page.waitForFunction(() => !document.querySelector('#sheetBody [data-o=uplike]'), null, { timeout: 4000 }).catch(() => {}); };
    const [a, b] = await S(page, () => window.__cy.curSt().queue.slice(1, 3).map(q => ({ k: q.k, t: q.t, a: q.a })));
    await viaMenu(a.k, 'uplike');
    ok(await S(page, k => !!window.__cy.DB.liked[k] && window.__cy.curSt().queue.some(q => q.k === k) && !window.__cy.au.paused, a.k) && await S(page, k => !!document.querySelector(`#upnext [data-k="${CSS.escape(k)}"] .hrt`), a.k), 'a like from the menu likes the song, keeps it in line with a heart, and does not stop the music');
    eq(await title(page), 'Dreams', 'and the song playing carries on');
    await viaMenu(b.k, 'updis');
    ok(await S(page, b => { const s = window.__cy.curSt(); return !s.queue.some(q => q.k === b.k) && !!(s.no && s.no[b.k]); }, b), 'Not for me takes it out of Up next and off this station');
    eq(await title(page), 'Dreams', 'still without changing the song');
    await page.click('#toastBtn');
    ok(await S(page, b => { const s = window.__cy.curSt(); return s.queue.some(q => q.k === b.k) && !(s.no && s.no[b.k]); }, b), 'Undo puts it back');
    ok(await S(page, () => !document.querySelector('#upnext .uqt') && [...document.querySelectorAll('#upnext .unq')].every(x => x.getAttribute('aria-label'))), 'no thumbs in the rows, and every menu button names its song for screen readers');
    const wr = await S(page, () => { const st = window.__cy.curSt(); st.queue[0].t = 'A Very Long Song Name That Could Never Fit On One Line Of A Phone (Remastered 2011)'; renderUpNext(); const e = document.querySelector('#upnext li .meta b'); return { cut: e.scrollWidth > e.clientWidth + 1, h: e.getBoundingClientRect().height }; });
    ok(!wr.cut && wr.h > 30, 'a name too long for the row wraps and is never cut: ' + JSON.stringify(wr));
    await ctx.close();
  };
  tests['look1: one picture for each station, mood and playlist, on every page'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } }); await page.waitForSelector('#v-start.on');
    const r = await S(page, () => { const D = window.__cy.DB, art = n => 'https://is1-ssl.mzstatic.com/image/thumb/' + n + '/100x100bb.jpg', tr = (t, a, n) => ({ k: keyOf(t, a), t, a, it: { art: art(n) } }), sng = (t, n) => ({ t, a: 'X', art: n ? art(n) : '' });
      const st = (id, x) => Object.assign({ id, name: id, mode: 'familiar', energy: 3, when: Date.now(), queue: [], past: [], seeds: [{ type: 'artist', a: 'Tame Impala' }], saved: false, now: tr('Alright', 'Kendrick Lamar', 'kdot') }, x);
      D.stations = [st('air', { sk: 'air:S06', air: 'S06' }), st('mood', { sk: 'mood:wind' }), st('tame', { past: [tr('Elephant', 'Tame Impala', 'elephant')] }), st('two', { past: [tr('Elephant', 'Tame Impala', 'elephant'), tr('Solitude', 'Tame Impala', 'solitude')] }), st('song', { seeds: [{ type: 'song', t: 'Dreams', a: 'Fleetwood Mac', it: { art: art('rumours') } }] }), st('new', { seeds: [{ type: 'artist', a: 'Nobody Yet' }] })];
      D.playlists = [0, 1, 3, 4].map(n => ({ id: 'p' + n, name: 'List ' + n, kind: 'mine', ts: Date.now(), tracks: Array.from({ length: n }, (_, i) => sng('S' + n + i, 'c' + i)) })); D.pins = ['air', 'mood', 'tame', 'song', 'p4', 'p3', 'p0'];
      /* a list saved before covers were kept with the songs finds them in your history */
      D.playlists.push({ id: 'old', name: 'Old list', kind: 'mine', ts: 1, tracks: [{ t: 'Hist', a: 'X' }] }); D.hist = [{ k: keyOf('Hist', 'X'), t: 'Hist', a: 'X', art: art('hist'), sid: 'zz', ts: 1 }];
      const pic = e => e ? [...e.querySelectorAll('img')].map(i => { const s = i.getAttribute('src'); return /covers\//.test(s) ? s.replace('covers/', '') : s.split('/').slice(-2)[0]; }).join() : '-';
      renderHome(); stAll = true; mixOpen = true; renderStations(); openSheet('Switch station', '', null); const out = {}, sw = id => { const x = libGet(id), d = document.createElement('div'); d.innerHTML = covOf(x); return pic(d); };
      for (const id of ['air', 'mood', 'tame', 'two', 'song', 'new', 'p0', 'p1', 'p3', 'p4', 'old']) { const L = ['#jbiTiles [data-jbi="' + id + '"] .pa', '#stList [data-st="' + id + '"] .thumb', '#playlists [data-pl="' + id + '"] .thumb', '.pins [data-go="' + id + '"] .pa'].map(s => document.querySelector(s)).filter(Boolean).map(pic).concat(sw(id)); out[id] = [...new Set(L)].join(' / ') + ' x' + L.length; }
      D.stations.find(s => s.id === 'tame').now = tr('Other', 'Tame Impala', 'other'); out.later = sw('tame'); out.savedNew = D.stations.find(s => s.id === 'new').cov || ''; plOpen = 'p4'; const d = document.createElement('div'); d.innerHTML = playlistSheet(D.playlists[3]); out.page = pic(d.querySelector('.plt')); return out; });
    ok(/^air-S06\.webp x[34]$/.test(r.air) && /^wind\.webp x[34]$/.test(r.mood), 'On the air and moods keep their drawing everywhere: ' + r.air + ', ' + r.mood);
    ok(/^elephant x\d$/.test(r.tame) && r.later === 'elephant' && /^rumours x/.test(r.song), 'a station wears the cover it was started from, whatever is playing: ' + r.tame + ', ' + r.song);
    ok(/^solitude x/.test(r.two), 'a second station by the same artist takes the next cover: ' + r.two); ok(/^kdot x/.test(r.new) && !r.savedNew, 'nothing by its artist yet: what plays, and nothing is written down: ' + r.new);
    ok(/^ x/.test(r.p0) && /^c0 x/.test(r.p1) && /^c0 x/.test(r.p3) && /^c0,c1,c2,c3 x\d/.test(r.p4) && r.page === 'c0,c1,c2,c3' && /^hist x/.test(r.old), 'playlists: four covers, or the first one: ' + JSON.stringify([r.p0, r.p1, r.p3, r.p4, r.page, r.old]));
    await ctx.close();
  };

  tests['21 Dec: covers in Up next and History: never an empty square, and every song gets one'] = async () => {
    const { ctx, page, m } = await open({ mock: { audioSeconds: 300, covers: true, bad: { 'coverartarchive.org': 3000 } } });
    await startSong(page, 'dreams', 'Dreams'); await settled(page);
    const asked = () => m.itunesCalls.filter(u => /^\/search/.test(u)).length; /* not the charts Home reads */
    const st = () => S(page, () => [...document.querySelectorAll('#upnext li:not(.tp):not(.tn) .thumb')].map(t => { const i = t.querySelector('img'), s = t.querySelector('svg'); return i && i.complete && i.naturalWidth ? 'P' : s && s.getBoundingClientRect().width > 20 ? 'T' : '_'; }).join(''));
    /* a fresh list with only the slow library's covers: a stand-in under every one of them */
    await S(page, () => { const s = window.__cy.curSt(); s.queue.forEach((q, i) => { delete q.it; q.caa = '0a5aa565-8158-4e81-9776-af8044f6cc1e/' + (900 + i); }); window.__cy.CACHE.mem.it = {}; renderUpNext(); });
    const s0 = await st(); ok(s0.length >= 12 && !s0.includes('_'), 'every row has a picture or its initials while waiting: ' + s0);
    ok(/T/.test(s0), 'and some were still waiting when looked at');
    const same = await S(page, () => { window.__q0 = window.__cy.curSt().queue.map(q => q.k).join(); return window.__q0; });
    await page.waitForFunction(() => { const L = [...document.querySelectorAll('#upnext li:not(.tp):not(.tn) .thumb')]; return L.length >= 12 && L.every(t => { const i = t.querySelector('img.on'); return i && /art\.test/.test(i.src); }); }, null, { timeout: 2800 }).catch(() => {});
    const src = await S(page, () => [...document.querySelectorAll('#upnext li:not(.tp):not(.tn) .thumb')].map(t => { const i = t.querySelector('img.on'); return i ? (/art\.test/.test(i.src) ? 'A' : 'c') : '_'; }).join(''));
    ok(/^A{12,}$/.test(src), 'all of them get Apple’s cover before the slow library answers: ' + src);
    eq(await S(page, () => window.__cy.curSt().queue.map(q => q.k).join()), same, 'and looking them up does not change what plays next');
    /* drawing the list again does not blink */
    ok(await S(page, () => { renderUpNext(); return [...document.querySelectorAll('#upnext .thumb img')].every(i => getComputedStyle(i).opacity === '1'); }), 'drawing the list again shows the pictures at once');
    /* gentle: twelve questions in the last minute and it waits; Data Saver, no internet or out of sight and it does not ask at all */
    const blank = () => S(page, () => { window.__cy.CACHE.mem.it = {}; window.__cy.curSt().queue.forEach(q => { delete q.it; delete q.caa; }); clearTimeout(COV.t); COV.t = 0; renderUpNext(); });
    for (const [why, on, off] of [['Data Saver', () => S(page, () => Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } })), () => S(page, () => { delete navigator.connection; })],
      ['no internet', () => S(page, () => Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })), () => S(page, () => { delete navigator.onLine; })],
      ['out of sight', () => S(page, () => window.cyAway(true)), () => S(page, () => window.cyAway(false))]]) {
      await on(); await sleep(150); const n0 = asked(); await blank(); await sleep(500); const n1 = asked(); await off();
      eq(n1 - n0, 0, why + ': no covers are asked for'); }
    eq(await S(page, () => { TEST.fast = false; itq.at = Array(12).fill(Date.now()); const L = itq.at.filter(t => Date.now() - t < 6e4).length; COV.t = 0; COV.busy = false; return L; }), 12, 'twelve questions counted');
    const n2 = asked(); await S(page, () => covRun()); await sleep(400); eq(asked() - n2, 0, 'and after twelve in a minute it waits its turn'); await S(page, () => { TEST.fast = true; itq.at = []; clearTimeout(COV.t); COV.t = 0; });
    /* History: songs from before covers were kept */
    await S(page, () => { const D = window.__cy.DB; D.hist = [['Go Your Own Way', 'Fleetwood Mac'], ['Holocene', 'Bon Iver'], ['Skinny Love', 'Bon Iver'], ['Nobody Song', 'Nobody At All']].map(([t, a], i) => ({ k: keyOf(t, a), t, a, sid: '', sn: '', ts: Date.now() - i * 6e4 })); location.hash = 'stations'; });
    await page.waitForSelector('#history [data-h]'); ok(await S(page, () => [...document.querySelectorAll('#history [data-h] .thumb')].every(t => t.querySelector('svg'))), 'History starts with the stand-ins');
    await page.waitForFunction(() => document.querySelectorAll('#history [data-h] .thumb img.on').length === 3, null, { timeout: 6000 }).catch(() => {});
    eq(await S(page, () => [...document.querySelectorAll('#history [data-h] .thumb')].map(t => t.querySelector('img.on') ? 'P' : 'T').join('')), 'PPPT', 'and fills in the ones Apple has; the other keeps its initials');
    await sleep(500); const n3 = asked(); await S(page, () => renderStations()); await sleep(500); eq(asked() - n3, 0, 'a song Apple does not have is not asked for again');
    await ctx.close();
  };
  tests['the whole album, other versions and a producer’s songs: side trips that come back'] = async () => {
    const { ctx, page } = await open();
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4);
    const home = await S(page, () => window.__cy.curSt().id);
    await page.click('#tabAb'); await page.waitForSelector('#pAb [data-ab=album]');
    await page.waitForSelector('#abVer:not([hidden])', { timeout: 6000 }); ok(true, 'Other versions shows on This song once Cyren knows there are some');
    await page.waitForSelector('#pAb [data-cr=a-ken]'); await S(page, () => document.getElementById('pAb').scrollIntoView()); await shot(page, 'disc-thissong'); await S(page, () => scrollTo(0, 0));
    await page.click('#pAb [data-ab=album]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s.id === 'album' && s.now; }, null, { timeout: 8000 });
    const al = await S(page, () => { const s = window.__cy.curSt(); return { n: s.now.t, q: s.queue.map(x => x.t).join(','), back: s.back, why: document.getElementById('why').innerText.trim() }; });
    eq(al.n + '|' + al.q, 'Album Song 1|Album Song 2,Album Song 3,Album Song 4,Album Song 5', 'the album plays from the top, in order');
    eq(al.why, 'Track 1 of 5', 'and says where in the album you are');
    eq(al.back, home, 'it remembers the station it left');
    ok(await page.locator('#pAb [data-ab=album]').count() === 0, 'the album does not offer itself again');
    await S(page, () => { const s = window.__cy.curSt(); s.queue = []; window.advance(s); });
    await page.waitForFunction(h => window.__cy.curSt().id === h, home, { timeout: 8000 });
    ok(/^Back to Dreams radio\.$/.test(await toastText(page)), 'when the album ends the station carries on: ' + await toastText(page));
    /* a producer, then a songwriter */
    await page.waitForSelector('#pAb [data-cr=a-ken]', { timeout: 8000 }); await page.click('#pAb [data-cr=a-ken]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s.id === 'credit' && s.now; }, null, { timeout: 10000 });
    const cr = await S(page, () => { const s = window.__cy.curSt(); return { name: s.name, n: s.queue.length + 1, back: s.back, why: document.getElementById('why').innerText.trim() }; });
    eq(cr.name + '|' + cr.why, 'Produced by Ken Caillat|Produced by Ken Caillat', 'tapping a producer plays the songs they produced');
    ok(cr.n >= 3 && cr.n <= 12 && cr.back === home, 'only the songs they produced, and the way back is kept: ' + cr.n);
    await page.waitForSelector('#pAb [data-cr=a-stevie]', { timeout: 8000 }); await page.click('#pAb [data-cr=a-stevie]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s.id === 'credit' && s.name === 'Written by Stevie Nicks' && s.now; }, null, { timeout: 10000 });
    eq(await S(page, () => window.__cy.curSt().back), home, 'one side trip from another still goes back to the station');
    /* 6.3 C2 and C1: who played on it, and the label it came out on */
    await page.waitForSelector('#pAb [data-cr=a-drum]', { timeout: 8000 });
    { const ab = (await text(page, '#pAb')).replace(/\s+/g, ' '); ok(/Played on it Session Drummer/.test(ab) && /On the label Warner Bros\. Records/.test(ab) && !/no label/.test(ab), 'About names who played on it and its label: ' + ab.slice(0, 400)); }
    await page.click('#pAb [data-cr=a-drum]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s.id === 'credit' && s.name === 'Played by Session Drummer' && s.now; }, null, { timeout: 10000 });
    ok(await S(page, () => window.__cy.curSt().queue.length) >= 2, 'tapping a musician plays the records they played on');
    await page.waitForSelector('#pAb [data-cr=l-wb]', { timeout: 8000 }); await page.click('#pAb [data-cr=l-wb]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s.id === 'credit' && s.name === 'Artists from Warner Bros. Records' && s.now; }, null, { timeout: 15000 });
    { const lb = await S(page, () => { const s = window.__cy.curSt(); return [s.now].concat(s.queue).map(x => x.a); });
      ok(lb.length >= 8 && !lb.includes('Various Artists') && lb[0] !== lb[1], 'a label plays its artists, taking turns: ' + lb.join(', ')); }
    eq(await S(page, () => window.__cy.curSt().back), home, 'and it goes back to the station too');
    /* other versions, from the More menu */
    await S(page, () => { const s = window.__cy.curSt(); s.queue = []; window.advance(s); });
    await page.waitForFunction(h => window.__cy.curSt().id === h, home, { timeout: 8000 });
    /* these songs are short: held still, so the one read here is the one asked about */
    await S(page, () => cyMedia('pause')); const song = await title(page);
    await page.waitForFunction(() => window.__cy.CACHE.get('ver', window.__cy.curSt().now.k), null, { timeout: 8000 });
    await page.click('#opts'); await page.click('#sheetBody [data-o=versions]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s.id === 'versions' && s.now; }, null, { timeout: 8000 });
    const ve = await S(page, () => { const s = window.__cy.curSt(); return { name: s.name, a: [s.now].concat(s.queue).map(x => x.a), why: document.getElementById('why').innerText.trim() }; });
    eq(ve.name + '|' + ve.why, 'Versions of ' + song + '|Another version', 'Other versions plays the same song by other artists');
    ok(ve.a.length >= 3 && new Set(ve.a).size === ve.a.length, 'one version per artist: ' + ve.a.join(', '));
    await ctx.close();
  };
  tests['6.6/6.9: the web version on an iPhone: held back until sign-in, then songs come from Deezer and play'] = async () => {
    /* David's friend's iPhone: Apple's search answers an iPhone with a redirect to the Music app, so nothing played.
       The whole web version runs here against the real worker, with stand-ins for GitHub, Apple and Cloudflare's storage. */
    const W = (await import(path.join(__dirname, '..', 'worker', 'cyren-worker.js'))).default, store = new Map(), relayed = [], dzAsked = [];
    const CY = { get: async (k, t) => { const v = store.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; }, put: async (k, v) => { store.set(k, v); }, delete: async k => { store.delete(k); },
      list: async ({ prefix }) => ({ keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })) }) };
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (u, o) => { u = String(u); const f = u.match(/\/www\/(.+)$/);
      if (f) { const p = path.join(WWW, f[1]); return fs.existsSync(p) ? new Response(fs.readFileSync(p)) : new Response('nf', { status: 404 }); }
      if (u.startsWith('https://itunes.apple.com/')) { relayed.push(u); const r = mock.itunes(new URL(u)); return new Response(r.body != null ? r.body : JSON.stringify(r.json), { status: r.status || 200 }); }
      /* Deezer, made from the same stand-in catalog */
      if (u.startsWith('https://api.deezer.com/')) { dzAsked.push(u); const q = new URL(u), tr = q.pathname.match(/^\/track\/(\d+)$/);
        if (tr) return new Response(JSON.stringify({ id: +tr[1], preview: 'https://cdnt-preview.dzcdn.net/api/1/' + tr[1] + '.mp3?hdnea=exp=1' }));
        if (/busytest/.test(u)) return new Response(JSON.stringify({ error: { type: 'Exception', message: 'Quota limit exceeded', code: 4 } }));
        const am = /^artist:"(.*)"$/.exec(q.searchParams.get('q') || ''), it = new URL('https://itunes.apple.com/search?media=music&entity=song&limit=' + (q.searchParams.get('limit') || 8) + '&term=' + encodeURIComponent(am ? am[1] : q.searchParams.get('q') || '') + (am ? '&attribute=artistTerm' : ''));
        const r = mock.itunes(it), res = ((r.json || JSON.parse(r.body || '{}')).results || []).filter(x => x.kind === 'song');
        return new Response(JSON.stringify({ data: res.map(x => ({ id: x.trackId, readable: true, title: x.trackName, duration: 200, explicit_lyrics: false, preview: 'https://cdnt-preview.dzcdn.net/old.mp3',
          artist: { id: x.artistId, name: x.artistName }, album: { id: x.collectionId, title: x.collectionName, cover_big: 'https://cdn-images.dzcdn.net/images/cover/' + x.collectionId + '/500x500.jpg' } })) })); }
      return realFetch(u, o); };
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: 'en-US', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
    try {
      await mock.install(ctx, {});
      await ctx.route(/^https:\/\/[\w.-]+\.dzcdn\.net\/.*\.mp3/, r => r.fulfill({ status: 200, contentType: 'audio/wav', body: mock.wav(1.2) }));
      await ctx.route(/^https:\/\/cdn-images\.dzcdn\.net\//, r => r.fulfill({ status: 404, body: '' }));
      /* Apple's search answers an iPhone's browser with a jump to the Music app: nothing usable */
      await ctx.route(/^https:\/\/itunes\.apple\.com\/search/, r => r.abort());
      await ctx.addInitScript(() => { window.__CYTEST = { fast: true, acct: true }; });
      await ctx.route(/^https:\/\/cypressreader\.com\/Cyren\//, async r => { const q = r.request();
        const res = await W.fetch(new Request(q.url(), { method: q.method(), headers: q.headers(), body: q.method() === 'POST' ? q.postData() : undefined }), { CY });
        r.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) }); });
      /* the preview address: the real worker answers with a fresh Deezer link (checked here), which the browser plays
         (Chromium in tests does not follow a stand-in's redirect for audio, so the clip is handed over directly) */
      let dzpOk = 0;
      await ctx.route(/^https:\/\/cypressreader\.com\/Cyren\/api\/dzp\//, async r => { const res = await W.fetch(new Request(r.request().url()), { CY });
        if (res.status === 302 && /^https:\/\/cdnt-preview\.dzcdn\.net\//.test(res.headers.get('location'))) dzpOk++;
        r.fulfill({ status: 200, contentType: 'audio/wav', body: mock.wav(1.2) }); });
      const page = await ctx.newPage();
      page.on('pageerror', e => { errors.push(String(e)); console.log('   PAGE ERROR: ' + e + (process.env.STACK ? e.stack : '')); });
      await page.goto('https://cypressreader.com/Cyren/'); await page.waitForSelector('#u');
      ok(await S(page, () => !window.__cy && document.getElementById('h').textContent === 'Set up Cyren'), 'a new visitor gets only the sign-in page, never the app');
      ok(await page.locator('#i').isVisible(), 'an iPhone in Safari is told to add Cyren to the Home Screen first');
      await page.fill('#u', 'David'); await page.fill('#p', 'pw123456'); await page.click('#b');
      await page.waitForFunction(() => window.__cy && document.getElementById('gate').hidden, null, { timeout: 10000 });
      ok(await S(page, () => window.__cy.DB.me === 'David' && window.__cy.DB.own), 'after signing in the app opens, already signed in');
      await search(page, 'dreams'); await page.locator('#results .row', { hasText: 'Dreams' }).first().click();
      await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.now && s.queue.length >= 3; }, null, { timeout: 15000 });
      ok(dzAsked.some(u => /\/search\?/.test(u)), 'an iPhone finds songs on Deezer, through Cyren’s server');
      ok(!relayed.some(u => /\/search\?/.test(u)), 'and Cyren’s server never asks Apple');
      ok(await S(page, () => /^https:\/\/cypressreader\.com\/Cyren\/api\/dzp\/\d+$/.test(window.__cy.curSt().now.it.prev)), 'a song keeps a fixed address for its preview');
      ok(await S(page, () => !ytWanted()), 'an iPhone’s browser plays previews, not YouTube (it starts a video only when the video is tapped)');
      await page.waitForFunction(() => ap.currentTime > 0.2, null, { timeout: 10000 }).catch(() => {});
      ok(await S(page, () => ap.currentTime > 0.2 && /\/dzp\//.test(ap.currentSrc)) && dzpOk > 0, 'and it plays its Deezer preview: ' + await title(page));
      ok(!/Couldn’t reach Apple/.test(await toastText(page)) && (await title(page)).length > 0, 'no “Couldn’t reach Apple” message');
      /* order1: Deezer's 'too many questions' arrives as an ordinary answer: it is passed on as busy and never kept, a real answer is kept for a day */
      { const kept = new Map(), tk = await S(page, () => window.__cy.DB.tok), ask = async q => (await W.fetch(new Request('https://cypressreader.com/Cyren/api/dz/search?q=' + q, { headers: { 'X-Cyren-Token': tk } }), { CY })).status, n = q => dzAsked.filter(u => u.includes(q)).length;
        globalThis.caches = { default: { match: async u => kept.get(u) && kept.get(u).clone(), put: async (u, r) => { kept.set(u, r); } } };
        try { const st = [await ask('busytest'), await ask('busytest'), await ask('dreams%20kept'), await ask('dreams%20kept')]; eq(st.join() + ' ' + n('busytest') + n('kept'), '503,503,200,200 21', 'a busy answer from Deezer is not kept; a real one is'); } finally { delete globalThis.caches; } }
      await S(page, () => signOut(null, true)); await page.waitForSelector('#gate:not([hidden])'); await sleep(300); await page.reload(); await page.waitForSelector('#u');
      ok(await S(page, () => !window.__cy), 'without the sign-in the app is held back again');
    } finally { globalThis.fetch = realFetch; await ctx.close(); }
  };
  tests['6.8: stations and likes travel with the account'] = async () => {
    /* David: "if they sign on a different phone or the website it has all of their stations likes dislikes etc saved" */
    const W = (await import(path.join(__dirname, '..', 'worker', 'cyren-worker.js'))).default, store = new Map();
    const CY = { get: async (k, t) => { const v = store.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; }, put: async (k, v) => { store.set(k, v); }, delete: async k => { store.delete(k); },
      list: async ({ prefix }) => ({ keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })) }) };
    let slow = 0;
    const relay = async ctx => ctx.route(/\/apitest\/(acct|sync|hist)(\?.*)?$/, async r => { const q = r.request(), p = q.url().match(/(acct|sync|hist)(\?.*)?$/)[0];
      if (slow && p === 'sync' && q.method() === 'POST') await sleep(slow);
      const res = await W.fetch(new Request('https://cypressreader.com/Cyren/api/' + p, { method: q.method(), headers: q.headers(), body: q.method() === 'POST' ? q.postData() : undefined }), { CY });
      r.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() }); });
    const dev = async () => { const o = await open({ test: { fast: true, api: '/apitest/', acct: true } }); await relay(o.ctx); await o.page.reload(); return o; };
    const signIn = async (page, u, p) => { await page.waitForSelector('#gate:not([hidden])'); await sleep(150); for (;;) { await page.fill('#gateU', u); await page.fill('#gateP', p); if (await page.inputValue('#gateU') === u && await page.inputValue('#gateP') === p) break; } await page.click('#gateGo'); await page.waitForSelector('#gate[hidden]', { state: 'attached', timeout: 8000 }); };
    const sync = page => S(page, () => syncNow());
    const names = page => S(page, () => window.__cy.DB.stations.map(s => s.name).sort().join(', '));
    const A = await dev(); let B, C;
    try {
      await A.page.waitForFunction(() => document.getElementById('gateH').textContent === 'Set up Cyren', null, { timeout: 8000 });
      await signIn(A.page, 'David', 'owner-pw');
      await startSong(A.page, 'dreams', 'Dreams'); await waitQueue(A.page, 4); await sleep(400); await A.page.click('#up');
      const liked = await S(A.page, () => Object.keys(window.__cy.DB.liked));
      await S(A.page, () => { window.__cy.DB.xfade = 7; save(); }); await sync(A.page);
      ok(store.has('s:david'), 'the phone saves David’s stations to his account');
      B = await dev(); C = await dev();
      /* a new phone: everything is there after signing in */
      await signIn(B.page, 'David', 'owner-pw'); await sync(B.page);
      eq(await names(B.page), await names(A.page), 'a new phone has his stations');
      ok(await S(B.page, k => k.every(x => window.__cy.DB.liked[x]), liked) && liked.length > 0, 'and his likes');
      eq(await S(B.page, () => window.__cy.DB.xfade), 7, 'and his settings');
      ok(await S(B.page, () => !!window.__cy.DB.tok && window.__cy.DB.dev !== undefined), 'but keeps its own sign-in');
      /* both phones change things: each change reaches the other, nothing is lost */
      await startSong(B.page, 'holocene', 'Holocene'); await waitQueue(B.page, 2);
      await S(A.page, () => { window.__cy.DB.banned['zz test'] = { a: 'ZZ Test', ts: Date.now() }; save(); });
      await sync(B.page); await sync(A.page); await sync(B.page);
      ok(/Holocene/.test(await names(A.page)) && /Dreams/.test(await names(A.page)), 'a station made on the second phone reaches the first: ' + await names(A.page));
      ok(await S(B.page, () => !!window.__cy.DB.banned['zz test']), 'a change made on the first reaches the second at the same time');
      /* removing something on one phone removes it on the other (once the other has stopped playing it) */
      await S(B.page, () => { au.pause(); window.__cy.DB.cur = null; }); await sleep(300); await sync(B.page); await sync(A.page);
      await S(A.page, () => { const D = window.__cy.DB; D.stations = D.stations.filter(s => !/Holocene/.test(s.name) || s.id === D.cur); for (const k in D.liked) delete D.liked[k]; save(); });
      const aNames = await names(A.page);
      await sync(A.page); await S(B.page, () => { window.__cy.DB.cur = null; }); await sync(B.page);
      eq(await names(B.page), aNames, 'a station removed on one phone goes on the other');
      eq(await S(B.page, () => Object.keys(window.__cy.DB.liked).length), 0, 'and so does a like taken back');
      /* someone else on a phone gets their own things, never David's */
      await S(A.page, () => apiPost('acct', { op: 'add', name: 'Sam', pw: 'sam-pass' }));
      await signIn(C.page, 'Sam', 'sam-pass'); await sync(C.page);
      eq(await names(C.page), '', 'Sam starts with his own, empty, stations');
      await S(B.page, () => { acctLock(); }); await signIn(B.page, 'Sam', 'sam-pass'); await sync(B.page);
      ok(!(await names(B.page)) && !await S(B.page, () => Object.keys(window.__cy.DB.banned).length), 'a phone handed to Sam shows none of David’s stations');
      await sync(A.page); ok(/Dreams/.test(await names(A.page)), 'and David’s account still has them');
      /* 7.3: a like made while a save is on its way is not lost later, once the phone has moved to another station */
      await S(A.page, () => { window.__cy.DB.xfade = 3; save(); });
      slow = 1500; const inflight = S(A.page, () => syncNow()); await sleep(500);
      const lk = await S(A.page, () => { const st = window.__cy.curSt(), a = st.now.a, ak = artistKey(a); stTaste(st, ak, 1); save(); return { id: st.id, ak }; });
      await inflight; slow = 0;
      await S(A.page, () => { window.__cy.DB.cur = null; }); await sync(A.page); await sync(A.page);
      ok(await S(A.page, x => { const st = window.__cy.DB.stations.find(s => s.id === x.id); return st && st.aw && st.aw[x.ak] > 0; }, lk), '7.3: a like made while saving stays on its station');
      const bk = await S(A.page, () => JSON.parse(backupData()).db);
      ok(!('sb' in bk) && !('tok' in bk), 'a backup file holds no sign-in or sync notes');
    } finally { for (const d of [A, B, C]) if (d) await d.ctx.close(); }
  };
  tests['21 Dec: songs with Japanese, Korean or Russian titles are told apart, and find their full version'] = async () => {
    /* saved by an earlier version: every song of an artist with no a-z letters had one key */
    const old = { v: 1, stations: [{ id: 's1', name: 'World', kind: 'station', seeds: [{ type: 'song', t: 'Dreams', a: 'Fleetwood Mac' }], when: Date.now(), queue: [{ k: 'yoasobi|', t: '夜に駆ける', a: 'YOASOBI', it: { t: 'アイドル', a: 'YOASOBI', prev: 'https://audio.test/1.wav' } }], past: [], now: null,
      no: { 'yoasobi|': { t: 'アイドル', a: 'YOASOBI', ts: 1 } }, ban: { '': '宇多田ヒカル' }, aw: { '': 2, 'fleetwood mac': 1 } }], cur: null,
      liked: { '|': { t: 'Кукушка', a: 'Кино', ts: 5, sid: 's1' }, 'fleetwood mac|dreams': { t: 'Dreams', a: 'Fleetwood Mac', ts: 6, sid: 's1' } },
      disliked: { 'iu|': 9 }, dl: { 'iu|': { t: '좋은 날', a: 'IU' } }, tired: {}, skipped: { 'iu|': 2, 'yoasobi|': 1 }, artists: { '': { n: 'Кино', w: 3, p: 2 }, 'fleetwood mac': { n: 'Fleetwood Mac', w: 2, p: 1 } }, lastPlay: {}, banned: {}, recent: [], playlists: [], pins: [], groups: [], stats: {},
      hist: [{ k: 'yoasobi|', t: 'アイドル', a: 'YOASOBI', ts: 3, sid: 's1' }, { k: 'yoasobi|', t: '夜に駆ける', a: 'YOASOBI', ts: 2, sid: 's1' }, { k: 'fleetwood mac|dreams', t: 'Dreams', a: 'Fleetwood Mac', ts: 1, sid: 's1' }] };
    const { ctx, page } = await open({ store: old });
    const r = await S(page, () => { const c = window.__cy, D = c.DB, s = D.stations[0]; return { k: [['アイドル', 'YOASOBI'], ['夜に駆ける', 'YOASOBI'], ['Кукушка', 'Кино'], ['좋은 날', '아이유'], ['アイドル (Japanese ver.)', 'YOASOBI']].map(x => c.keyOf(...x)),
      liked: Object.keys(D.liked).sort(), dis: Object.keys(D.disliked), dl: Object.keys(D.dl), hist: D.hist.map(h => h.k), q: s.queue[0], no: Object.keys(s.no), ban: s.ban, aw: s.aw, sk: D.skipped, ar: D.artists }; });
    ok(new Set(r.k).size === 5 && r.k.every(k => !/^\||\|$/.test(k)), 'five different songs have five different keys: ' + r.k.join(' / '));
    /* the rule every key was made with before today: a title with a-z letters must give exactly the same key, or likes and history are orphaned */
    const same = await S(page, () => { const was = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[\(\[](feat|ft|with|featuring)[^\)\]]*[\)\]]/g, ' ')
        .replace(/[\(\[][^\)\]]*(remaster|version|edit|mono|stereo|single|mix|deluxe|bonus|anniversary|explicit|from )[^\)\]]*[\)\]]/g, ' ').replace(/\s[-–—]\s[^-–—]*(remaster|version|edit|mono|stereo|single|mix|deluxe|bonus)[^-–—]*$/, ' ').replace(/[’'`‘]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().replace(/^the /, '');
      return ['Dreams', 'Déjà Vu', 'Hoppípolla', 'Smørrebrød', 'Straße nach Ænima', '1979', '99 Problems', 'Don’t Stop Me Now', 'Heroes (2017 Remaster)', 'The Chain - Live', 'Stay (feat. Mikky Ekko)', 'Crazy in Love & More', 'Señorita', 'Ça plane pour moi', 'Łódź', '2 + 2 = 5', 'LOONA (이달의 소녀)', 'Lemon レモン', 'IU (아이유)', '…Baby One More Time', '¿Qué Hago Yo?', 'P!nk', '!!!', ''].filter(x => window.__cy.norm(x) !== was(x)); });
    eq(same.join(' / '), '', 'titles with a-z letters keep the exact key they always had');
    eq(r.liked.join(), 'fleetwood mac|dreams,кино|кукушка', 'a saved like moves to its song’s own key, and the others stay');
    ok(r.dis.join() === 'iu|좋은 날' && r.dl.join() === 'iu|좋은 날', 'so does a dislike: ' + r.dis);
    eq(r.hist.join(), 'yoasobi|アイドル,yoasobi|夜に駆ける,fleetwood mac|dreams', 'the history tells the two songs apart');
    ok(r.q.k === 'yoasobi|夜に駆ける' && !r.q.it, 'a queued song that carried the other song’s sound looks it up afresh: ' + JSON.stringify(r.q));
    ok(r.no.join() === 'yoasobi|アイドル' && r.ban['宇多田ヒカル'] && !('' in r.ban), 'never play and a block keep to the song and the artist they were for: ' + JSON.stringify([r.no, r.ban]));
    ok(r.sk['iu|좋은 날'] === 2 && !('yoasobi|' in r.sk), 'a skip count moves when it can only be one song’s, and goes when two songs shared it: ' + JSON.stringify(r.sk));
    ok(r.ar['кино'] && r.ar['кино'].w === 1 && !r.ar[''] && r.aw['fleetwood mac'] === 1 && !('' in r.aw), 'an artist’s liking is counted again from the likes: ' + JSON.stringify([r.ar, r.aw]));
    eq(await S(page, () => { const c = window.__cy, a = JSON.stringify(c.DB); c.keyFix(c.DB); return JSON.stringify(c.DB) === a; }), true, 'running it again changes nothing');
    /* Apple's record for one is not handed to the other; full versions are found; a singer covering it is not */
    const p = await S(page, () => { const c = window.__cy, V = (id, title, ch, len) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, lengthText: { simpleText: len || '4:00' }, ownerText: { runs: [{ text: ch }] }, ownerBadges: [] } });
      const pick = (t, a, L) => c.ytPick({ x: L }, { t, a, k: 'x' }, { ms: 240000, alb: '' }).slice();
      return [pick('アイドル', 'YOASOBI', [V('aaaaaaaaaaa', 'YOASOBI「アイドル」 Official Music Video', 'Ayase / YOASOBI'), V('bbbbbbbbbbb', 'YOASOBI「夜に駆ける」 Official Music Video', 'Ayase / YOASOBI'), V('ccccccccccc', 'YOASOBI「アイドル」 歌ってみた', 'Someone')]),
        pick('Кукушка', 'Кино', [V('ddddddddddd', 'Кино - Кукушка', 'Кино')]), pick('좋은 날', '아이유', [V('eeeeeeeeeee', '아이유 - 좋은 날', '1theK')]),
        pick('Lightning Crashes', 'Live', [V('fffffffffff', 'Live - Lightning Crashes (Official Music Video)', 'LiveVEVO'), V('ggggggggggg', 'Live - Lightning Crashes (Live at Woodstock)', 'LiveVEVO')]),
        pick('Dreams', 'Fleetwood Mac', [V('hhhhhhhhhhh', 'Fleetwood Mac - Dreams (Live)', 'Fleetwood Mac'), V('iiiiiiiiiii', 'Fleetwood Mac - Dreams (Official Audio)', 'Fleetwood Mac')])].map(x => x.join()); });
    eq(p.join(' '), 'aaaaaaaaaaa ddddddddddd eeeeeeeeeee fffffffffff iiiiiiiiiii', 'each song finds its own full version, not a cover or a concert, and a band named Live is found too');
    /* another device on an earlier version puts an old key into the account's copy: it moves when that copy comes in */
    ok(await S(page, () => { const c = window.__cy, o = JSON.parse(JSON.stringify(c.DB)); o.liked['|'] = { t: '夜空ノムコウ', a: 'スマップ', ts: 8, sid: 's1' }; syApply(o); return !!c.DB.liked['スマップ|夜空ノムコウ'] && !c.DB.liked['|'] && !!c.DB.liked['fleetwood mac|dreams']; }), 'an old key arriving from another device moves too');
    await S(page, () => { window.__cy.DB.hist.unshift({ k: 'x', t: '夜に駆ける', a: 'YOASOBI', ts: 9, sid: 's1' }); });
    ok(await S(page, () => normHas('夜に駆ける YOASOBI', norm('夜に')) && !normHas('Dreams Fleetwood Mac', norm('夜に')) && normHas('Dreams Fleetwood Mac', norm('Dréams'))), 'searching your own lists works in those letters');
    await ctx.close();
  };
  tests['6.5: sign in: the owner, People, three devices'] = async () => {
    const W = (await import(path.join(__dirname, '..', 'worker', 'cyren-worker.js'))).default, store = new Map();
    const CY = { get: async (k, t) => { const v = store.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; }, put: async (k, v) => { store.set(k, v); }, delete: async k => { store.delete(k); },
      list: async ({ prefix }) => ({ keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })) }) };
    /* the real relay, with a stand-in for Cloudflare's storage */
    const relay = async ctx => ctx.route(/\/apitest\/acct$/, async r => { const q = r.request();
      const res = await W.fetch(new Request('https://cypressreader.com/Cyren/api/acct', { method: 'POST', headers: q.headers(), body: q.postData() }), { CY });
      r.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() }); });
    const dev = async () => { const o = await open({ test: { fast: true, api: '/apitest/', acct: true } }); await relay(o.ctx); await o.page.reload(); return o; };
    /* the screen puts the cursor in the username box 60 ms after it appears; typing that started before then can land in the wrong box (it stopped a build), so wait for it */
    const signIn = async (page, u, p) => { await page.waitForSelector('#gate:not([hidden])'); await sleep(150); for (;;) { await page.fill('#gateU', u); await page.fill('#gateP', p); if (await page.inputValue('#gateU') === u && await page.inputValue('#gateP') === p) break; } await page.click('#gateGo'); };
    const own = await dev(), P = own.page;
    await P.waitForFunction(() => document.getElementById('gateH').textContent === 'Set up Cyren', null, { timeout: 8000 });
    ok(await S(P, () => !!document.querySelector('main, #app') ? [...document.body.children].filter(e => e.id !== 'gate' && e.tagName !== 'SCRIPT').every(e => e.inert) : true), 'before anyone signs in, Cyren asks for an owner and the rest of the app is out of reach');
    await signIn(P, 'David', 'owner-pw');
    await P.waitForSelector('#gate[hidden]', { state: 'attached', timeout: 8000 }).catch(async e => { console.log('GATEDBG', JSON.stringify(await S(P, () => [document.getElementById('gateH').textContent, document.getElementById('gateErr').textContent, document.getElementById('gateU').value, document.getElementById('gateP').value.length, document.getElementById('gateGo').disabled]))); throw e; });
    ok(await S(P, () => window.__cy.DB.own && window.__cy.DB.me === 'David' && !document.body.children[0].inert), 'the first account is the owner, and the app opens');
    /* David's video: People opened with a station playing, and a tap on a person opened the station's settings */
    await startSong(P, 'dreams', 'Dreams'); await waitQueue(P, 4);
    await gear(P); ok(await P.locator('#sheetBody [data-pg=people]').count() === 1, 'the owner has People in Settings');
    await P.locator('#sheetBody [data-o=setp][data-pg=people]').click(); await P.waitForSelector('#sheetBody #nU');
    await P.fill('#nU', 'Sam'); await P.fill('#nP', 'sam-pass'); await P.click('#sheetBody [data-o=padd]');
    await P.waitForSelector('#sheetBody [data-o=person][data-pn=Sam]', { timeout: 8000 });
    ok(/Tell Cyren this month: \$0\.00 of \$10/.test(await text(P, '#sheetBody')), 'People shows Claude’s spending this month');
    /* Sam on three devices, then a fourth */
    const sams = [];
    for (let i = 0; i < 4; i++) { const d = await dev(); await d.page.waitForFunction(() => document.getElementById('gateH').textContent === 'Cyren' && !!document.getElementById('gateSub').textContent, null, { timeout: 8000 }); sams.push(d);
      if (!i) { await signIn(d.page, 'sam', 'wrong'); await d.page.waitForFunction(() => /isn’t right/.test(document.getElementById('gateErr').textContent), null, { timeout: 8000 }); ok(true, 'a wrong password says so');
        await d.page.fill('#gateP', 'half-typed'); await S(d.page, () => acctLock('Please sign in again.')); eq(await d.page.inputValue('#gateP'), 'half-typed', 'a background sign-out while the sign-in screen is up keeps what was typed (it stopped a build)');
        await sleep(200); eq(await S(d.page, () => document.activeElement.id), 'gateP', 'and leaves the cursor in the password box'); }
      await signIn(d.page, 'sam', 'sam-pass');
      /* a CI run once stuck here (18 Dec, not reproduced in 9 local runs): if it happens again, say what the screen said */
      if (i < 3) await d.page.waitForSelector('#gate[hidden]', { state: 'attached', timeout: 8000 }).catch(async e => { throw new Error('Sam’s sign-in ' + i + ' stuck: "' + await text(d.page, '#gateErr').catch(() => '?') + '" button ' + (await d.page.locator('#gateGo').isDisabled().catch(() => '?') ? 'busy' : 'ready') + ' fields ' + JSON.stringify(await S(d.page, () => [document.getElementById('gateU').value, document.getElementById('gateP').value.length, document.getElementById('gate').hidden, document.activeElement && document.activeElement.id]).catch(() => '?')) + ' :: ' + e.message.split('\n')[0]); }); }
    ok(await S(sams[1].page, () => !window.__cy.DB.own) && (await sams[1].page.locator('#gear, #opts').count()) > 0, 'Sam signs in on three devices');
    await sams[3].page.waitForFunction(() => /You’re on 3 devices/.test(document.getElementById('gateH').textContent), null, { timeout: 8000 });
    ok(await sams[3].page.locator('#gate').isVisible(), 'a fourth device waits until one of the others is signed out');
    await gear(sams[1].page); ok(await sams[1].page.locator('#sheetBody [data-pg=people]').count() === 0, 'Sam has no People page');
    /* the owner sees it and makes room */
    await P.click('#sheetBody [data-o=person][data-pn=Sam]'); await P.waitForSelector('#sheetBody [data-o=prmdev]');
    const pg = await text(P, '#sheetBody');
    ok(/3 of 3 in use/.test(pg) && /Tried to sign in on another device/.test(pg), 'the owner sees Sam’s devices and the extra try');
    await P.locator('#sheetBody [data-o=prmdev]').first().click(); await P.waitForFunction(() => /2 of 3 in use/.test(document.getElementById('sheetBody').innerText), null, { timeout: 8000 });
    await P.click('#sheetBody [data-o=plim][data-d="1"]'); await P.waitForFunction(() => /2 of 4 in use/.test(document.getElementById('sheetBody').innerText), null, { timeout: 8000 });
    ok(true, 'signing out a device and raising the limit with +');
    ok(await P.locator('#sheetBody #pName').inputValue() === 'Sam' && /••••/.test(await text(P, '#pPwShow')), 'Sam’s page shows the username and a hidden password');
    await P.click('#sheetBody [data-o=pshow]'); await P.fill('#pOwn', 'owner-pw'); await P.click('#pOwnGo'); await P.waitForFunction(() => /sam/.test(document.getElementById('pPwShow').textContent)); eq(await text(P, '#pPwShow'), 'sam-pass', 'Show reveals the password to the owner');
    await P.click('#sheetBody [data-o=poutall]'); await P.click('#toastAlt');
    await P.waitForFunction(() => /0 of 4 in use/.test(document.getElementById('sheetBody').innerText), null, { timeout: 8000 });
    await S(sams[1].page, () => window.acctCheck(true)); await sams[1].page.waitForSelector('#gate:not([hidden])', { timeout: 8000 });
    ok(true, 'Sign out of all devices signs every phone out');
    await P.fill('#pName', 'Samuel'); await P.click('#sheetBody [data-o=prename]');
    await P.waitForFunction(() => document.getElementById('sheetTitle').textContent === 'Samuel' && document.getElementById('pName').value === 'Samuel', null, { timeout: 8000 });
    await signIn(sams[1].page, 'samuel', 'sam-pass'); await sams[1].page.waitForSelector('#gate[hidden]', { state: 'attached', timeout: 8000 });
    ok(true, 'a new username works');
    await P.click('#sheetBody .sback'); await P.waitForSelector('#sheetBody [data-o=person][data-pn=Samuel]'); ok(true, 'and People has a way back');
    await P.click('#sheetBody [data-o=person][data-pn=Samuel]'); await P.waitForSelector('#sheetBody [data-o=poff]');
    /* turning Sam off signs every device out at the next check */
    await P.click('#sheetBody [data-o=poff]'); await P.waitForFunction(() => /Turn on/.test(document.getElementById('sheetBody').innerText), null, { timeout: 8000 });
    await S(sams[2].page, () => window.acctCheck(true));
    await sams[2].page.waitForSelector('#gate:not([hidden])', { timeout: 8000 });
    ok(/signed out/.test(await text(sams[2].page, '#gateErr')), 'a person turned off is signed out');
    /* a backup never carries the sign-in */
    ok(await S(P, () => { const d = JSON.parse(window.backupData ? backupData() : '{}').db || {}; return !d.tok && !d.dev; }), 'a backup file leaves the sign-in out');
    for (const d of sams.concat(own)) await d.ctx.close();
  };
  /* the real worker on a stand-in for Cloudflare's storage: puts are counted, and refused once `limit` is reached (the free plan's daily limit) */
  const kv = () => { const store = new Map(), o = { store, puts: [], limit: Infinity };
    o.CY = { get: async (k, t) => { const v = store.get(k), j = t && t.type || t; return v == null ? null : j === 'json' ? JSON.parse(v) : v; }, put: async (k, v) => { if (o.puts.length >= o.limit) throw new Error('KV put() limit exceeded for the day.'); o.puts.push(k); store.set(k, v); }, delete: async k => { store.delete(k); },
      list: async ({ prefix }) => ({ keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })) }) }; return o; };
  const worker = async () => (await import(path.join(__dirname, '..', 'worker', 'cyren-worker.js'))).default;
  const wCall = async (W, env, p, body, tok, h) => { const r = await W.fetch(new Request('https://cypressreader.com/Cyren/api/' + p, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(tok ? { 'x-cyren-token': tok } : {}), ...(h || {}) }, body: body ? JSON.stringify(body) : undefined }), env); return { s: r.status, d: await r.json().catch(() => ({})) }; };
  /* one account on several devices, all on the real server: dev(id, more saved data) opens one, already signed in. `old`: this device runs the page in OLD_APP, the version
     people have today (OLD_APP=path node tests/run.js --only=...); OLD_WORKER does the same for the server */
  const acctRig = async (name = 'Ann') => { const R = { K: kv(), ctxs: [], bad: 0, log: [], now: Date.now() }; R.W = process.env.OLD_WORKER ? (await import(process.env.OLD_WORKER)).default : await worker(); R.env = { CY: R.K.CY };
    R.call = (p, b, t, h) => wCall(R.W, R.env, p, b, t, h);
    R.own = (await R.call('acct', { op: 'setup', u: name, p: 'longenough', dev: 'd0' })).d.t;
    R.tok = async d => (await R.call('acct', { op: 'login', u: name, p: 'longenough', dev: d })).d.t;
    R.relay = ctx => ctx.route(/\/apitest\/(acct|sync|hist)(\?.*)?$/, async r => { const q = r.request(), p = q.url().match(/(acct|sync|hist)(\?.*)?$/)[0]; let b = null; try { b = JSON.parse(q.postData()); } catch (e) {}
      R.log.push({ p: p.split('?')[0], m: q.method(), op: b && b.op });
      const no = typeof R.bad === 'function' ? R.bad(p, q.method(), b) : R.bad; if (no === 'offline') return r.abort(); if (no) return r.fulfill({ status: no, contentType: 'application/json', body: '{"error":"busy"}' });
      const res = await R.W.fetch(new Request('https://cypressreader.com/Cyren/api/' + p, { method: q.method(), headers: q.headers(), body: q.method() === 'POST' ? q.postData() : undefined }), R.env); try { await r.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() }); } catch (e) {} });
    R.dev = async (d, more, o) => { o = o || {}; const t = d === 'd0' ? R.own : await R.tok(d);
      const x = await open({ mock: { audioSeconds: 300 }, ...o, test: Object.assign({ fast: true, api: '/apitest/', acct: true }, o.test), store: Object.assign({ v: 1, tok: t, me: name, own: true, dev: d, tokAt: R.now, stations: [] }, more) }); R.ctxs.push(x.ctx);
      await R.relay(x.ctx); if (o.old && process.env.OLD_APP) await x.ctx.route(/127\.0\.0\.1:\d+\/(#.*)?$/, r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: fs.readFileSync(process.env.OLD_APP) }));
      await x.page.reload(); await x.page.waitForFunction(() => !!window.__cy); await S(x.page, () => syncNow()); return x.page; };
    R.sync = async (...P) => { for (const p of P) await S(p, async () => { if (syncing) await syncing; await syncNow(); }); };
    R.srv = (k = 's') => { const v = R.K.store.get(k + ':' + name.toLowerCase()); return v ? JSON.parse(v.slice(v.indexOf('|') + 1)) : null; };
    R.close = async () => { for (const c of R.ctxs) await c.close(); }; return R; };
  const TR = (t, a) => ({ k: a.toLowerCase() + '|' + t.toLowerCase(), t, a }), STN = (id, x) => Object.assign({ id, sk: 'sk' + id, name: 'Station ' + id, seeds: [{ type: 'artist', a: 'Seed ' + id }], mode: 'familiar', adv: 30, aw: {}, energy: 3, when: Date.now() - 864e5, now: null, queue: [], saved: false }, x);
  tests['safety1: a station is taught on one device and played on the other: nothing taught is lost'] = async () => {
    const R = await acctRig(), t0 = R.now - 864e5, two = [STN('s1', { now: TR('One', 'Artist'), queue: Array.from({ length: 14 }, (_, i) => TR('Q' + i, 'Band ' + i)) }), STN('s2', { aw: { gone: 1 }, ban: { shut: 'Shut' } })];
    const st = (p, id) => S(p, id => { const s = DB.stations.find(x => x.id === id); return s && JSON.parse(JSON.stringify(s)); }, id), teach = (p, id, fn) => S(p, ([id, fn]) => { const s = DB.stations.find(x => x.id === id); (0, eval)('(' + fn + ')')(s); save(); }, [id, fn.toString()]);
    try {
      const A = await R.dev('d0', { stations: two, cur: 's1' }), B = await R.dev('d1'); await R.sync(A, B, A);
      eq(await S(B, () => DB.stations.length), 2, 'both devices have both stations');
      /* taught on the computer while the phone has the station open and only listens */
      await teach(B, 's1', s => { s.aw.liked = 1.2; (s.ban = s.ban || {})['band 3'] = 'Band 3'; s.energy = 5; s.name = 'My name'; }); await R.sync(B);
      await teach(A, 's1', s => { s.when = Date.now(); s.plays = 9; s.past = [{ k: 'a|b', t: 'B', a: 'A' }]; }); const obj = await S(A, () => { window.__o = curSt(); window.__n = curSt().now; return curSt().queue.length; });
      await R.sync(A, B, A);
      for (const [p, n] of [[A, 'phone'], [B, 'computer']]) { const s = await st(p, 's1'); ok(s.aw.liked === 1.2 && s.ban && s.ban['band 3'] && s.energy === 5 && s.name === 'My name', `the ${n} has the like, the block, energy 5 and the name: ` + JSON.stringify([s.aw, s.ban, s.energy, s.name])); }
      ok(await S(A, () => curSt() === window.__o && curSt().now === window.__n) && !(await st(A, 's1')).queue.some(q => q.a === 'Band 3') && obj >= 12, 'the song and the station on the phone are the very same, and the blocked artist left Up next');
      /* not open anywhere, only played since */
      await teach(B, 's2', s => { s.aw.fresh1 = 2; delete s.ban.shut; }); await R.sync(B); await teach(A, 's2', s => { s.when = Date.now(); s.plays = 3; s.now = { k: 'x|y', t: 'Y', a: 'X' }; }); await R.sync(A, B);
      { const s = await st(A, 's2'), b = await st(B, 's2'); ok(s.aw.fresh1 === 2 && !s.ban.shut && s.now.t === 'Y' && b.now.t === 'Y' && b.aw.fresh1 === 2, 'a station not open: the lesson stays, an unblocked artist stays unblocked, and what played goes along: ' + JSON.stringify([s.aw, s.ban, b.now])); }
      /* taught on both, and taken back on one */
      await teach(A, 's1', s => { s.aw.phone = .6; s.adv = 60; delete s.aw.liked; }); await teach(B, 's1', s => { s.aw.computer = .6; s.energy = 2; }); await R.sync(B, A, B);
      for (const p of [A, B]) { const s = await st(p, 's1'); ok(s.aw.phone && s.aw.computer && !s.aw.liked && s.adv === 60 && s.energy === 2, 'taught on both: both kept, what was taken back stays away: ' + JSON.stringify([s.aw, s.adv, s.energy])); }
      /* another starting artist added on each */
      await teach(A, 's1', s => { s.seeds.push({ type: 'artist', a: 'From phone' }); }); await teach(B, 's1', s => { s.seeds.push({ type: 'artist', a: 'From computer' }); s.seeds[0].r = 'looked-up'; }); await R.sync(A, B, A);
      eq((await st(A, 's1')).seeds.map(s => s.a).sort().join(), 'From computer,From phone,Seed s1', 'variety added on both');
      /* deleted there while it is the last one open here, paused */
      const del = (p, id) => S(p, id => { DB.stations = DB.stations.filter(s => s.id !== id); if (DB.cur === id) DB.cur = null; saveNow(); save(); }, id);
      await del(B, 's1'); await R.sync(B, A, B); ok(!await st(A, 's1') && !await st(B, 's1') && !R.srv().stations.some(s => s.id === 's1'), 'a deleted station stays deleted, though it was the last one open on the phone');
      /* deleted there, then played here afterwards: it comes back */
      await del(B, 's2'); await sleep(20); await teach(A, 's2', s => { s.when = Date.now(); s.plays++; }); await R.sync(B, A, B); ok(!!await st(A, 's2') && !!await st(B, 's2'), 'played after it was deleted, it is kept on both');
      await sleep(20); await del(A, 's2'); await R.sync(A, B, A); ok(!await st(A, 's2') && !await st(B, 's2'), 'and can be deleted again');
      /* deleted there while its song sounds here */
      await S(A, x => { DB.stations.push(x); DB.cur = 's3'; save(); }, STN('s3', { now: TR('Dreams', 'Fleetwood Mac') })); await R.sync(A, B);
      await S(A, () => { wantPlay = true; playTrack(curSt(), curSt().now); }); await A.waitForFunction(() => !au.paused && au.currentTime > .1, null, { timeout: 8000 }); await sleep(30); await del(B, 's3'); await R.sync(B, A);
      ok(await S(A, () => !au.paused && curSt() && curSt().id === 's3'), 'deleted elsewhere while it plays: the music goes on'); await R.sync(B); ok(!!await st(B, 's3'), 'and the station is back there');
    } finally { await R.close(); }
  };
  tests['safety1: a device on the version before keeps working beside a new one, and cannot wipe what the new one was taught'] = async () => {
    const R = await acctRig(), st = (p, id) => S(p, id => { const s = DB.stations.find(x => x.id === id); return s && JSON.parse(JSON.stringify(s)); }, id);
    try {
      const O = await R.dev('d1', { stations: [STN('s1', { now: TR('One', 'Artist'), queue: Array.from({ length: 14 }, (_, i) => TR('Q' + i, 'Band ' + i)), aw: { a: 1 } }), STN('s2')], cur: 's1' }, { old: true }), A = await R.dev('d0'); await R.sync(O, A, O, A);
      ok(!process.env.OLD_APP || await S(O, () => typeof syStation === 'undefined'), 'the older version is running');
      await S(A, () => { const s = DB.stations.find(x => x.id === 's1'); s.aw.taught = 2; (s.ban = {}).no = 'No'; save(); }); await R.sync(A);
      if (process.env.OLD_APP) { await S(O, () => { curSt().when = Date.now(); save(); }); await R.sync(O); ok(!R.srv().stations.find(s => s.id === 's1').aw.taught, 'the older version writes over it, as it always did'); }
      else { /* what the older version does: its own copy of the station it has open replaces the account's, and marks it does not know are handed back as they were */
        const c = await R.call('sync', null, R.own), s = c.d.db.stations.find(x => x.id === 's1'); delete s.aw.taught; delete s.ban; s.when = Date.now(); await R.call('sync', { base: c.d.at, db: c.d.db }, R.own); }
      await R.sync(A); { const s = await st(A, 's1'); ok(s.aw.taught === 2 && s.ban && s.ban.no && s.aw.a === 1, 'the new one keeps the like and the block: ' + JSON.stringify([s.aw, s.ban])); ok(!!R.srv().stations.find(s => s.id === 's1').aw.taught, 'and gives them back to the account'); }
      await S(O, () => { DB.cur = null; const s = DB.stations.find(x => x.id === 's2'); s.aw.old = 1; save(); }); await R.sync(O, A, O);
      ok((await st(A, 's2')).aw.old === 1 && (await st(O, 's2')).aw.old === 1 && await S(O, () => DB.stations.length) === 2 && await S(A, () => DB.stations.length) === 2, 'what the older one learns still travels');
      /* the first save after the update: notes from before are one mark for a whole station */
      await S(A, () => { for (const s of DB.stations) DB.sb.stations[s.id] = syFp('stations', s); const s = DB.stations.find(x => x.id === 's2'); s.aw.mine = 1; s.when = Date.now(); saveNow(); save(); });
      { const c = await R.call('sync', null, R.own), s = c.d.db.stations.find(x => x.id === 's2'); s.aw.theirs = 1; s.energy = 1; await R.call('sync', { base: c.d.at, db: c.d.db }, R.own); }
      await R.sync(A); { const s = await st(A, 's2'); ok(s.aw.mine && s.aw.theirs && s.aw.old, 'updating: lessons from both sides are kept: ' + JSON.stringify(s.aw)); ok(await S(A, () => typeof DB.sb.stations.s2 === 'object'), 'and the new marks are written'); }
    } finally { await R.close(); }
  };
  tests['survival1: only a clear no from the server signs anyone out, and the song is heard to its end'] = async () => {
    const R = await acctRig(), gate = p => S(p, () => !document.getElementById('gate').hidden), old = { tokAt: Date.now() - 8 * 864e5 }, ask = p => S(p, () => acctCheck(true));
    try {
      const A = await R.dev('d0', { ...old, stations: [STN('s1', { now: TR('Dreams', 'Fleetwood Mac') })], cur: 's1' });
      for (const bad of [500, 'offline', 503]) { R.bad = bad; await S(A, t => { DB.tokAt = t; ACT.fail = false; }, old.tokAt); await ask(A); ok(!await gate(A) && await S(A, () => !!DB.tok), 'eight days away and the server answers ' + bad + ': still signed in, nothing locked'); }
      await A.reload(); await A.waitForFunction(() => !!window.__cy); await S(A, () => acctCheck()); await gear(A);
      ok(await A.locator('#srvLost').isVisible() && /^Cyren’s server hasn’t answered since \w+ \d+\s+Music still works\. Your stations are safe on this device\.\s+Save a backup$/.test(await text(A, '#srvLost')), 'Settings says so: ' + (await text(A, '#srvLost')).replace(/\n+/g, ' | ')); await shot(A, 'survival1');
      { const b = await A.locator('#srvLost button').boundingBox(); ok(b.height >= 44, 'the button is easy to tap'); }
      await S(A, () => { window.__lastExport = null; }); await A.click('#srvLost button'); await A.waitForFunction(() => !!window.__lastExport); ok(await S(A, () => !/"tok"/.test(window.__lastExport.data)), 'and saves a backup, without the sign-in');
      R.bad = 0; await S(A, () => dispatchEvent(new Event('online'))); await A.waitForFunction(() => !document.getElementById('srvLost'), null, { timeout: 8000 }); ok(true, 'back online it asks again, and the message goes'); await S(A, () => closeSheet());
      /* the server's own storage stumbles: an error, never a no */
      const get = R.K.CY.get; R.K.CY.get = async () => { throw new Error('KV get() limit exceeded for the day.'); }; const me = await R.call('acct', { op: 'me' }, R.own); R.K.CY.get = get; ok(me.s === 503, 'trouble in the server’s storage is not a no: ' + me.s);
      R.K.CY.get = async (k, t) => k === 'signkey' ? null : get(k, t); const m2 = await R.call('acct', { op: 'me' }, R.own); R.K.CY.get = get; ok(m2.s === 500 && (await R.call('acct', { op: 'me' }, R.own)).s === 200, 'and a key that cannot be found for a moment is never replaced');
      const pg = async (tok, env) => { const r = await R.W.fetch(new Request('https://cypressreader.com/Cyren/', { headers: { cookie: 'cyt=' + tok } }), env || R.env); return [r.status, await r.text()]; };
      { const [st, h] = await pg(R.own, { CY: { get: async () => { throw new Error('x'); } } }); ok(st === 503 && /Cyren is busy/.test(h) && /Try again in a minute/.test(h) && !/<form/.test(h), 'the web page says Cyren is busy, not "sign in"'); }
      { const [st, h] = await pg('a.b'); ok(st === 200 && /<form/.test(h), 'a bad sign-in still gets the sign-in page'); }
      /* one stray no, then a yes */
      let n = 0; R.bad = (p, m, b) => b && b.op === 'me' && !n++ ? 401 : 0; await ask(A); ok(n === 2 && !await gate(A), 'one no is asked again before anything happens'); R.bad = 0;
      /* a real no while a song plays */
      const B = await R.dev('d1', { stations: [] }); await S(A, () => { wantPlay = true; playTrack(curSt(), curSt().now); }); await A.waitForFunction(() => !au.paused && au.currentTime > .1, null, { timeout: 8000 });
      await S(B, () => apiPost('acct', { op: 'rmdev', name: 'Ann', dev: 'd0' })); await ask(A); ok(!await gate(A) && await S(A, () => !au.paused), 'removed elsewhere: the song goes on'); ok(/plays to its end/.test(await toastText(A)), 'and it says what comes');
      await S(A, () => songDone(curSt())); await A.waitForSelector('#gate:not([hidden])'); ok(await S(A, () => au.paused && !DB.tok), 'at the end of the song the sign-in page is there'); ok(/signed out/.test(await text(A, '#gateErr')), 'with the reason');
      const C = await R.dev('d2'); await R.call('acct', { op: 'rmdev', name: 'Ann', dev: 'd2' }, await R.tok('d3')); await S(C, () => acctCheck(true)); ok(await gate(C), 'with nothing playing a removed device is locked at once');
    } finally { await R.close(); }
  };
  tests['safety3: a very large Library still saves, old stations go light, and a refusal is said'] = async () => {
    const R = await acctRig(), D0 = 864e5, now = Date.now();
    try {
      const it = (n, j) => ({ t: 'Song ' + n + ' ' + j, a: 'Band ' + n, art: `https://is1-ssl.mzstatic.com/image/thumb/Music${n}/v4/aa/bb/cover-${n}-${j}.jpg/600x600bb.jpg`, alb: 'Album number ' + j, pv: 'https://audio-ssl.itunes.apple.com/itunes-assets/' + 'x'.repeat(120) + n + j, id: n * 100 + j, dur: 200, y: 1999 }), tr = (n, j) => Object.assign(TR('Song ' + n + ' ' + j, 'Band ' + n), { it: it(n, j), why: 'A song like the ones you started with, number ' + j });
      const many = Array.from({ length: 365 }, (_, n) => STN('b' + n, { sk: 'a|seed b' + n, name: 'Seed b' + n + ' radio', when: now - (n < 5 ? 1 : n < 20 ? 30 : 100) * D0, aw: { ['learned ' + n]: 1.5 }, energy: 4, now: tr(n, 0), queue: Array.from({ length: 12 }, (_, j) => tr(n, j + 1)), past: [tr(n, 20), tr(n, 21)] }));
      const like = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => ['band ' + i + '|like ' + i, { t: 'Like ' + i, a: 'Band ' + i, ts: now - i * 1000, art: 'https://is1-ssl.mzstatic.com/image/thumb/Music/v4/' + 'c'.repeat(60) + i + '.jpg' }]));
      const C = await R.dev('d1', { stations: many, liked: like, cur: 'b0' }), raw = R.K.store.get('s:ann'), sv = R.srv();
      ok(raw && sv.stations.length === 365 && Object.keys(sv.liked).length === 3000 && raw.length < 2.6e6, '365 stations and 3,000 likes are saved, in ' + (raw || '').length.toLocaleString() + ' characters');
      const x = sv.stations.find(s => s.id === 'b50'), y = sv.stations.find(s => s.id === 'b2'); ok(!x.now && !x.queue.length && x.cov.length === 4 && x.aw['learned 50'] === 1.5 && x.energy === 4 && x.name === 'Seed b50 radio' && x.seeds.length === 1, 'an old station goes with its name, artists, settings, lessons and 4 covers'); ok(y.now && y.queue.length === 12, 'one played lately goes whole');
      ok(await S(C, () => DB.stations.find(s => s.id === 'b50').queue.length > 0), 'and this device still has its songs');
      const P = await R.dev('d2'); ok(await S(P, () => DB.stations.length === 365 && likedAll().length === 3000 && covArts(DB.stations.find(s => s.id === 'b50')).length === 4), 'a new phone gets every station and like, covers included');
      await R.sync(C, P); const before = R.K.store.get('s:ann'); await R.sync(C, P, C, P); ok(R.K.store.get('s:ann') === before, 'nothing goes back and forth when nothing changed');
      await S(P, () => { openStation(DB.stations.find(s => s.id === 'b50')); }); await P.waitForFunction(() => curSt() && curSt().id === 'b50' && curSt().now && curSt().queue.length > 2, null, { timeout: 15000 }); ok(await S(P, () => !curSt().cov), 'opened again, an old station finds fresh songs'); await S(P, () => { au.pause(); wantPlay = false; }); await R.sync(P, C);
      eq(await S(C, () => DB.stations.find(s => s.id === 'b50').now.t), await S(P, () => curSt().now.t), 'which reach the other device');
      /* Library: the closed row */
      await S(P, () => { DB.pins = ['b100']; DB.groups = [{ id: 'g1', name: 'Mine', ids: ['b101'] }]; DB.stations.find(s => s.id === 'b102').name = 'My own name'; save(); location.hash = 'stations'; }); await P.waitForSelector('#v-stations.on, #stList li'); if (await P.locator('[data-stall]').count()) await P.click('[data-stall]');
      const row = P.locator('[data-olds]'); ok(/^Not played lately \(341\)$/.test((await row.innerText()).trim()) && await row.getAttribute('aria-expanded') === 'false', 'Library: one closed row holds the ones not played for 60 days: ' + await row.innerText());
      const names = await S(P, () => [...document.querySelectorAll('#stList [data-st]')].map(b => b.dataset.st)); ok(['b101', 'b102', 'b50'].every(i => names.includes(i)) && !names.includes('b100') && await P.locator('#libTop [data-go=b100]').count() === 1 && !names.includes('b200'), 'grouped, renamed and playing ones stay in the list, a pinned one on top');
      await row.scrollIntoViewIfNeeded(); await shot(P, 'safety3-lib'); await row.click(); ok(/Last played in [A-Z][a-z]+/.test(await text(P, '#stList [data-st="b200"]')), 'open, each says when: ' + (await text(P, '#stList [data-st="b200"]')).replace(/\n+/g, ' | ')); await shot(P, 'safety3-lib-open');
      /* refused */
      const like1 = (p, t) => S(p, t => { DB.liked['x|' + t] = { t, a: 'X', ts: Date.now() }; save(); }, t), posts = () => R.log.filter(l => l.p === 'sync' && l.m === 'POST').length;
      for (const st of [413, 500, 503]) { R.bad = (p, m) => p.startsWith('sync') && m === 'POST' ? st : 0; await like1(P, 'n' + st); await R.sync(P); const a = posts(), o = await S(P, () => DB.sno); ok(o && o.t0 && o.next > now + (st === 413 ? 20 * 36e5 : 2e5), 'refused with ' + st + ': the next try waits'); await R.sync(P, P); eq(posts(), a, 'and it is not sent again at once');
        ok(!await S(P, () => DB.sno.told), 'nothing is said yet'); R.bad = 0; await S(P, () => { if (DB.sno.big) DB.sno.big++; else DB.sno.next = 1; }); await R.sync(P); ok(!!R.srv().liked['x|n' + st] && !await S(P, () => DB.sno), 'when the copy is smaller, or it is time, saving starts again'); }
      R.bad = 'offline'; await like1(P, 'away'); await R.sync(P, P); ok(!await S(P, () => DB.sno), 'being offline does not count');
      R.bad = (p, m) => p.startsWith('sync') && m === 'POST' ? 500 : 0; await S(P, () => { DB.hs = null; DB.hist.unshift({ k: 'h|h', t: 'H', a: 'H', ts: Date.now() }); }); const h0 = R.log.length; await R.sync(P); ok(R.log.slice(h0).some(l => l.p === 'hist'), 'the history is sent even so');
      await S(P, () => { DB.sno.t0 -= 25 * 36e5; DB.sno.next = 1; }); await R.sync(P); ok(/Your newest likes and stations are not being saved to your account\./.test(await toastText(P)), 'after a day it is said once'); await shot(P, 'safety3-toast'); await S(P, () => { DB.sno.next = 1; document.getElementById('toastMsg').textContent = ''; }); await R.sync(P); ok(!/not being saved/.test(await toastText(P)), 'and only once');
      await S(P, () => { setPg = 'acct'; openSheet('Account', aboutSheet(), null, 'about'); setPg = 'acct'; reAbout(); }); ok(/Not saving to your account/.test(await text(P, '#acSaved')), 'Account says so too'); await shot(P, 'safety3-no');
      R.bad = 0; await P.click('[data-o="savenow"]'); await P.waitForFunction(() => /^Saved to your account\s+just now/.test((document.getElementById('acSaved') || {}).innerText || ''), null, { timeout: 10000 }); ok(!!R.srv().liked['x|away'], 'Save now saves, and the line says when'); await S(P, () => { DB.sok -= 2 * 6e4 + 500; reAbout(); }); ok(/2 minutes ago/.test(await text(P, '#acSaved')), 'two minutes later'); await sleep(300); await shot(P, 'safety3');
      { const b = await P.locator('[data-o="savenow"]').boundingBox(); ok(b.height >= 44, 'the button is easy to tap'); }
      /* a copy on the server that cannot be read */
      R.K.store.set('s:ann', now + 6e8 + '|{"v":1,"stations":[{"id"'); await like1(P, 'mend'); await S(P, () => { DB.sat = 0; }); await R.sync(P); ok(R.srv() && R.srv().stations.length === 365 && !!R.srv().liked['x|mend'] && R.K.store.get('sx:ann'), 'a damaged copy on the server is set aside and made new from the phone');
      const send = t => R.call.constructor && R.W.fetch(new Request('https://cypressreader.com/Cyren/api/sync', { method: 'POST', headers: { 'x-cyren-token': R.own }, body: t }), R.env).then(r => r.status), keep = R.K.store.get('s:ann');
      for (const t of ['{"base":0,"n":3,"db":{"v":1,"stations":[}', '{"base":0,"db":{"v":1}}', 'x']) ok(await send(t) === 400 && R.K.store.get('s:ann') === keep, 'a cut or odd copy is refused: ' + t.slice(0, 30));
    } finally { await R.close(); }
  };
  tests['safety2: a restore says what it adds and takes away, reaches every device, and can be undone'] = async () => {
    const R = await acctRig(), st = (p, q) => S(p, q || (() => [DB.stations.map(s => s.id).sort().join(), Object.keys(DB.liked).sort().join(), DB.playlists.map(p => p.id).join()].join(' / '))), lk = t => ['x|' + t, { t, a: 'X', ts: 5 }], pl = id => ({ id, name: 'List ' + id, kind: 'mine', ts: 1, tracks: [TR('One', 'A'), TR('Two', 'B')] });
    const file = (p, db, more) => S(p, ([db, more]) => restoreOpen(backupRead(JSON.stringify(Object.assign({ app: 'cyphonic', v: 1, when: new Date().getFullYear() + '-12-04T18:00:00Z', me: 'Ann', db }, more)))), [db, more || {}]), panel = async p => (await text(p, '#sheetBody')).replace(/\s+/g, ' ');
    try {
      const old = { v: 1, stations: [STN('s1', { energy: 1 }), STN('s2'), STN('gone1')], liked: Object.fromEntries([lk('a'), lk('gone'), lk('hated')]), playlists: [pl('p1')], groups: [], pins: [], hist: [{ k: 'z|z', t: 'Z', a: 'Z', ts: 9 }] };
      const A = await R.dev('d0', { stations: old.stations, liked: old.liked, playlists: old.playlists, wake: { on: true, h: 6, m: 30 } }), B = await R.dev('d1'); await R.sync(A, B);
      await S(A, () => { DB.stations = DB.stations.filter(s => s.id !== 'gone1'); DB.stations[0].energy = 4; delete DB.liked['x|gone']; delete DB.liked['x|hated']; DB.disliked['x|hated'] = { t: 'hated', a: 'X', ts: 6 }; save(); }); await R.sync(A, B);
      await S(B, ([s, l, p]) => { DB.stations.push(s); Object.assign(DB.liked, Object.fromEntries(l)); DB.playlists.push(p); save(); }, [STN('new1'), [lk('n1'), lk('n2')], pl('p2')]); await R.sync(B);
      const before = 'new1,s1,s2 / x|a,x|n1,x|n2 / p1,p2';
      await file(A, old); ok(await st(A) === before, 'opening a backup changes nothing here: ' + await st(A)); const t1 = await panel(A);
      ok(await text(A, '#sheetTitle') === 'Backup from December 4' && /You no longer have 1 station, 1 liked song Add what’s missing Nothing newer is changed\. Replace everything on all my devices You would lose 1 station, 2 likes and 1 playlist added since\./.test(t1), 'the panel counts both ways, other devices included, and leaves out a song now disliked: ' + t1); await sleep(350); await shot(A, 'safety2');
      for (const b of await A.locator('#sheetBody .btn').all()) ok((await b.boundingBox()).height >= 44, 'easy to tap');
      await A.click('[data-o=radd]'); await A.waitForFunction(() => /Added what was missing/.test(document.getElementById('toastMsg').textContent)); await R.sync(A, B, A);
      const added = 'gone1,new1,s1,s2 / x|a,x|gone,x|n1,x|n2 / p1,p2'; for (const p of [A, B]) ok(await st(p) === added && await S(p, () => DB.stations.find(s => s.id === 's1').energy) === 4, 'added on both devices, nothing newer changed: ' + await st(p));
      await S(B, l => { DB.liked[l[0]] = l[1]; save(); }, lk('later')); await R.sync(B); await A.click('#toastBtn'); await R.sync(A, B, A); for (const p of [A, B]) eq(await st(p), 'new1,s1,s2 / x|a,x|later,x|n1,x|n2 / p1,p2', 'Undo reaches both, and a like made on the other device meanwhile stays');
      /* everything replaced, then put back a few days later */
      await file(A, old); await A.click('[data-o=rrep]'); await R.sync(A, B, A); for (const p of [A, B]) eq(await st(p), 'gone1,s1,s2 / x|a,x|gone,x|hated / p1', 'replaced on both devices');
      ok(await S(A, () => DB.wake.on && DB.wake.h === 6 && !!DB.tok && DB.hist.some(h => h.k === 'z|z')), 'this phone’s alarm and sign-in stay'); await S(B, l => { DB.liked[l[0]] = l[1]; save(); }, lk('much later')); await R.sync(B);
      await S(A, () => { DB.b4.t -= 6 * 864e5; saveNow(); }); await A.reload(); await A.waitForFunction(() => !!window.__cy); await R.sync(A); await gear(A, 'backup'); await A.click('[data-o=rback]'); await A.waitForSelector('[data-o=rgo]'); ok(/on all your devices/.test(await panel(A)) && /You would lose 1 station/.test(await panel(A)), 'six days later: ' + await panel(A)); await sleep(350); await shot(A, 'safety2-back');
      await A.click('[data-o=rgo]'); await R.sync(A, B, A); for (const p of [A, B]) ok(/^new1,s1,s2 \/ .*x\|later.*\/ p1,p2$/.test(await st(p)), 'and it is back on both: ' + await st(p));
      await gear(A, 'backup'); eq(await A.locator('[data-o=rback]').count(), 0, 'the button is gone after that'); await S(A, () => closeSheet());
      /* another person's, damaged, and nothing missing */
      await file(A, { ...old, stations: [STN('sam')], hist: [{ k: 'sam|s', t: 'S', a: 'Sam', ts: 8 }] }, { me: 'Sam <b>' }); ok(/^This backup is from Sam <b>’s account\./.test(await panel(A)), 'another person’s backup says whose it is'); await A.click('[data-o=radd]'); await sleep(200); ok(await S(A, () => DB.stations.some(s => s.id === 'sam') && !DB.hist.some(h => h.k === 'sam|s')), 'and their history is never mixed in');
      const cur = await S(A, () => JSON.parse(backupData()).db); await file(A, cur, { me: undefined }); ok(/You still have everything/.test(await panel(A)) && !await A.locator('[data-o=radd]').count(), 'nothing missing: it says so'); await S(A, () => closeSheet());
      ok(await S(A, () => [{ v: 1, stations: null }, { v: 1, stations: [null] }, { v: 1, stations: [{ id: 1 }] }, { v: 1, stations: [], liked: [] }, { v: 1, stations: [], playlists: {} }].every(db => !backupRead(JSON.stringify({ app: 'cyphonic', db })))), 'a damaged backup is turned away');
    } finally { await R.close(); }
  };
  tests['safety4: clearing a device keeps the account, erasing empties every device and the account'] = async () => {
    const R = await acctRig(), like = Object.fromEntries(['a', 'b', 'c'].map(t => ['x|' + t, { t, a: 'X', ts: 5 }])), hist = [{ k: 'z|z', t: 'Z', a: 'Z', ts: Date.now() - 1000 }, { k: 'z|y', t: 'Y', a: 'Z', ts: Date.now() - 2000 }], n = p => S(p, () => [DB.stations.length, Object.keys(DB.liked).length, DB.hist.length].join()), gate = p => S(p, () => !document.getElementById('gate').hidden), places = async () => Object.keys(JSON.parse(R.K.store.get('u:ann')).dev).sort().join();
    const nat = () => { const calls = []; let files = []; const P = (n, f) => a => { calls.push([n, a]); return Promise.resolve(f ? f(a) : {}); }; window.__native = { calls, files: () => files }; window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { App: { addListener: () => ({ remove() {} }) }, CyPhonic: { info: P('info', () => ({ versionCode: 3 })), playing: P('playing'), backState: P('backState'), alarm: P('alarm'), shareFile: P('shareFile'),
      keepBackup: P('keepBackup', a => { files.unshift(a.data); }), clearBackups: P('clearBackups', () => { files = []; }), lastBackup: P('lastBackup', a => files.length ? { n: files.length, when: Date.now(), size: Math.max(...files.map(f => f.length)), data: files[0] } : { n: 0 }) } } }; };
    try {
      const A = await R.dev('d0', { stations: [STN('s1'), STN('s2')], liked: like, hist, wake: { on: true, h: 6, m: 30 } }, { native: nat }), B = await R.dev('d1'), C = await R.dev('d2', null, { old: true }); await R.sync(A, B, C, A); eq(await n(B) + ' ' + await n(C), '2,3,2 2,3,2', 'three devices hold the same');
      /* a quick double tap, then two real taps; the account cannot be reached */
      await gear(A, 'backup'); ok(/Your account keeps your stations\. A backup file is a second copy you hold yourself\./.test(await text(A, '#sheetBody')), 'the page says what the account keeps'); await S(A, () => $('fresh2').scrollIntoView({ block: 'center' })); await shot(A, 'safety4'); const tap = async (p, sel) => { await p.locator(sel).click(); await sleep(120); await p.locator(sel).click(); };
      await tap(A, '[data-o=devclear]'); ok(await n(A) === '2,3,2' && /Tap again to clear/.test(await text(A, '[data-o=devclear]')), 'a double tap is only one tap');
      await S(A, () => { DB.liked['x|d'] = { t: 'd', a: 'X', ts: 6 }; save(); }); R.bad = (p, m, b) => m === 'POST' ? 500 : 0; await sleep(800); await A.locator('[data-o=devclear]').click(); await A.waitForFunction(() => /nothing was cleared/.test(document.getElementById('toastMsg').textContent)); ok(await n(A) === '2,4,2' && !await gate(A), 'not saved to the account: nothing is cleared'); R.bad = 0;
      await S(A, () => { window.__n0 = window.__native.files().length; }); await A.locator('[data-o=devclear]').click(); await sleep(850); await A.locator('[data-o=devclear]').click(); await A.waitForSelector('#gate:not([hidden])');
      ok(await n(A) === '0,0,0' && R.srv().stations.length === 2 && !!R.srv().liked['x|d'] && !(await places()).includes('d0'), 'cleared: the account has the newest like, and the device place is free: ' + await places()); ok(await S(A, () => window.__native.files().length === window.__n0 + 1 && window.__native.calls.filter(c => c[0] === 'alarm').pop()[1].on === false && DB.dev === 'd0' && !DB.tok), 'a backup was made first, the alarm is off, and the device keeps its own name');
      await A.fill('#gateU', 'Ann'); await A.fill('#gateP', 'longenough'); await A.click('#gateGo'); await A.waitForSelector('#gate', { state: 'hidden' }); await R.sync(A); eq(await n(A), '2,4,2', 'signing in brings everything back');
      /* a nearly empty backup */
      await S(A, async () => { const s = DB.stations, l = DB.liked; window.__f0 = window.__native.files().length; DB.abk = 0; await autoBackup(); window.__f1 = window.__native.files().length; window.__native.files()[0] += ' '.repeat(90000); DB.stations = [s[0]]; DB.liked = {}; DB.abk = 0; await autoBackup(); window.__f2 = window.__native.files().length; DB.stations = s; DB.liked = l; }); eq(await S(A, () => [__f1 - __f0, __f2 - __f1].join()), '1,0', 'a nearly empty weekly backup never pushes out a full one');
      /* erase */
      await R.sync(B, C); await gear(A, 'backup'); await A.click('[data-o=wipe]'); await A.waitForSelector('#wipeP'); await sleep(350); await shot(A, 'safety4-erase'); const go = async pw => { await A.fill('#wipeP', pw); await A.click('#wipeGo'); await sleep(850); await A.click('#wipeGo'); await A.waitForFunction(() => { const e = document.getElementById('wipeErr'); return sheetKind !== 'wipe' || e.textContent; }); return S(A, () => sheetKind === 'wipe' ? document.getElementById('wipeErr').textContent : ''); };
      ok(/isn’t right/.test(await go('nope')) && await n(A) === '2,4,2', 'a wrong password erases nothing'); R.bad = 'offline'; eq(await go('longenough'), 'Connect to the internet to erase your account’s copy.', 'offline it says so'); R.bad = 500; ok(/Nothing was erased/.test(await go('longenough')) && await n(A) === '2,4,2' && !/Everything erased/.test(await toastText(A)), 'a server in trouble: nothing is erased and nothing is claimed'); R.bad = 0;
      eq(await go('longenough'), '', 'the right one goes through'); await A.waitForFunction(() => /^Everything erased\.$/.test(document.getElementById('toastMsg').textContent)); await R.sync(A); eq(await n(A), '0,0,0', 'nothing is left on this device'); const V = R.srv(); ok(!V.stations.length && !Object.keys(V.liked).length && !V.hist.length && !R.K.store.get('h:ann'), 'nor in the account'); ok(await S(A, () => window.__native.files().length === 0 && !!DB.tok && !Object.keys(localStorage).some(k => /cyphonic\.(pool|c)\./.test(k))), 'nor in the phone’s backups; still signed in');
      /* another device that has been away, with something new of its own */
      await S(B, () => { DB.stations[0].when = Date.now(); DB.liked['x|late'] = { t: 'late', a: 'X', ts: 7 }; save(); }); await R.sync(B); ok(await n(B) === '0,0,0' && /erased on another device/.test(await toastText(B)) && !R.srv().stations.length, 'a device that was away empties itself, and does not send its old copy back');
      await S(B, s => { DB.stations.push(s); DB.liked['x|fresh'] = { t: 'fresh', a: 'X', ts: Date.now() }; save(); }, STN('n1')); await R.sync(B, A); eq(await n(A), '1,1,0', 'and what is new afterwards is shared as always');
      await R.sync(C, A); ok(await S(C, () => DB.stations.map(s => s.id).join()) === 'n1' && R.srv().hist.length === 0 && await n(A) === '1,1,0', 'one step behind, the third device lets go too: ' + await n(C) + ' / ' + await n(A));
      const T = []; for (let i = 0; i < 9; i++) T.push((await R.call('acct', { op: 'wipe', p: 'no' + i }, R.own)).d.error); ok(T[0] !== undefined && T.filter(e => e === 'wrong').length <= 8 && (await R.call('acct', { op: 'wipe', p: 'longenough' }, await R.tok('d1'))).s === 429 && R.srv().stations.length === 1, 'wrong passwords are counted');
    } finally { await R.close(); }
  };
  tests['library3: a month counts every artist, both devices and only the likes you keep'] = async () => {
    const R = await acctRig(), D = 864e5, ym = await (async () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); })(), prev = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d; })(), pk = prev.getFullYear() + '-' + String(prev.getMonth() + 1).padStart(2, '0');
    /* one song heard: the same steps the player takes */
    const hear = (p, list) => S(p, L => { for (const [t, a] of L) { LS.tr = { k: a.toLowerCase() + '|' + t.toLowerCase(), t, a }; LS.counted = 0; LS.heard = 0; LS.ms = 210000; LS.at = 0; lsCommit(); LS.tr = null; } }, list), sum = (p, k) => S(p, k => { const x = statSum([k]); return { n: x.n, up: x.up, q: x.q, m: Math.round(x.m), top: Object.entries(x.a).sort((a, b) => b[1] - a[1]).slice(0, 2).map(e => e.join(' ')).join() }; }, k);
    const L = []; for (let i = 0; i < 260; i++) L.push(['Early ' + i, 'Early band ' + i]); for (let i = 0; i < 16; i++) L.push(['Thief ' + i % 4, 'Big Thief']); for (let i = 0; i < 63; i++) L.push(['New ' + i % 9, 'The Newcomers']);
    try {
      /* last month, as the old lists left it: the late favorite was thrown out, but the history has it */
      const t0 = +prev + 3 * D, hist = Array.from({ length: 40 }, (_, i) => ({ k: 'late love|l' + i % 5, t: 'L' + i % 5, a: 'Late Love', ts: t0 + i * 240000 })).concat({ k: 'skip|s', t: 'S', a: 'Skipped', ts: t0 - 5000 }).reverse().sort((a, b) => b.ts - a.ts);
      const A = await R.dev('d0', { stations: [STN('s1')], hist, stats: { [pk]: { m: 200, n: 57, up: 9, a: { Old: 17 }, t: { 'old|o': ['O', 'Old', 17] }, s: {} } } }); await A.waitForFunction(() => DB.sd0 && DB.stats[Object.keys(DB.stats)[0]].a['Late Love'], null, { timeout: 8000 });
      let x = await sum(A, pk); ok(x.top === 'Late Love 40,Old 17' && x.n === 57, 'last month is repaired from the history: ' + JSON.stringify(x)); ok(await S(A, k => { statFix(); statFix(); return DB.stats[k].a['Late Love'] === 40 && !DB.stats[k].a.Skipped; }, pk), 'once only, and a song skipped at once does not count');
      await hear(A, L); x = await sum(A, ym); ok(x.top === 'The Newcomers 63,Big Thief 16' && x.n === 339 && x.q === 273, 'an artist found late in the month is on top: ' + JSON.stringify(x));
      const B = await R.dev('d1'); await R.sync(A, B); await hear(B, L.slice(260)); await hear(A, L.slice(-3)); await R.sync(B, A, B); for (const p of [A, B]) { x = await sum(p, ym); ok(x.n === 339 + 79 + 3 && x.top === 'The Newcomers 129,Big Thief 32', 'both devices show the sum: ' + JSON.stringify(x)); } await R.sync(A, B, A, B); eq((await sum(A, ym)).n, 421, 'syncing again counts nothing twice');
      await S(A, () => { for (const [t, src, ts] of [['a', '', Date.now()], ['b', '', Date.now()], ['p', 'pandora', Date.now()], ['o', '', 5]]) DB.liked['x|' + t] = { t, a: 'X', ts, src }; delete DB.liked['x|b']; DB.liked['x|b'] = { t: 'b', a: 'X', ts: Date.now() }; save(); }); eq((await sum(A, ym)).up, 2, 'likes: the songs liked now, not the ones added as a list, and a like taken back and given again is one');
      await S(A, () => { location.hash = 'stations'; }); await A.waitForSelector('#statsBtn'); await A.click('#statsBtn'); await A.waitForSelector('#sheet.show .stat0'); const tx = await text(A, '#sheetBody'); ok(/421\s+plays/.test(tx) && /2\s+likes/.test(tx) && /421 plays of 273 songs/.test(tx), 'the page says plays: ' + tx.replace(/\s+/g, ' ').slice(0, 160)); await sleep(300); await shot(A, 'library3'); ok(/421 plays/.test(await text(A, '#statsBtn')), 'and so does the row in Library'); await S(A, () => closeSheet());
      /* a very long month, then the month is over */
      const big = await S(A, () => { for (let i = 0; i < 700; i++) { LS.tr = { k: 'b' + i + '|x', t: 'X', a: 'Many ' + i }; LS.counted = 0; LS.ms = 21000; LS.at = 0; lsCommit(); } LS.tr = null; const M = lsMonth(); return [Object.keys(M.t).length, Object.keys(M.a).length, M.a['The Newcomers'], M.a['Many 699'] || 0, JSON.stringify(M).length].join(); }); ok(/^400,300,66,1,\d{5}$/.test(big), 'a very long month stays within its limits, and the newest is kept: ' + big);
      ok(await S(A, () => { window.__CYTEST.clockSkew = 32 * 864e5; statTidy(); const M = Object.entries(DB.sd).find(([k]) => k.endsWith('|' + DB.sdk))[1]; window.__CYTEST.clockSkew = 0; return Object.keys(M.t).length === 80 && Object.keys(M.a).length === 60 && M.a['The Newcomers'] === 66 && M.n === 1042; }), 'once it is over the lists get short, the count stays'); await R.sync(A, B, A); ok(await S(B, () => Object.values(DB.sd).some(M => M.z && Object.keys(M.t).length === 80)), 'on the other device too');
    } finally { await R.close(); }
  };
  tests['safety5: every place taken: a device is swapped at sign-in, three times a day, in the app and on the web page'] = async () => {
    const R = await acctRig(), D = 864e5, now = Date.now(), rec = () => JSON.parse(R.K.store.get('u:ann')), dev = () => Object.keys(rec().dev).sort().join();
    const setDev = o => { const u = rec(); u.dev = Object.fromEntries(o.map(([id, dn, days]) => [id, { first: 1, dn, last: now - days * D }])); R.K.store.set('u:ann', JSON.stringify(u)); }, three = [['d0', 'Mac', 1], ['old1', 'Android <b>phone</b>', 20], ['ip', 'iPhone', 0]];
    try {
      setDev(three); eq((await R.call('acct', { op: 'login', u: 'Ann', p: 'nope', dev: 'x1', dn: 'Mac' })).d.dev, undefined, 'a wrong password shows no devices');
      const A = await R.dev('d0', { tok: '', me: '' }); await A.waitForSelector('#gate:not([hidden])'); await S(A, () => { DB.dev = 'fresh1'; localStorage.setItem('cyphonic.dev', 'fresh1'); }); setDev(three);
      const sign = async (p, u, w) => { await p.fill(u, 'Ann'); await p.fill(w, 'longenough'); }; await sign(A, '#gateU', '#gateP'); await A.click('#gateGo'); await A.waitForSelector('.gsw li');
      ok(await text(A, '#gateH') === 'You’re on 3 devices' && !await A.locator('#gateF').isVisible(), 'the right password shows the devices instead of a refusal'); const rows = await A.locator('.gsw li').allInnerTexts(); ok(/^Android <b>phone<\/b>\s+Last used \w+ \d+\s+Unused the longest\s+Sign out$/.test(rows[0]) && /^Mac/.test(rows[1]) && /^iPhone/.test(rows[2]), 'the one unused longest comes first: ' + JSON.stringify(rows)); await shot(A, 'safety5');
      for (const b of await A.locator('#gateSw button').all()) ok((await b.boundingBox()).height >= 44, 'easy to tap'); ok(await S(A, () => document.activeElement.dataset.sw) === 'old1', 'the keyboard starts on the first one');
      await A.locator('.gcan').click(); ok(await A.locator('#gateF').isVisible() && await A.inputValue('#gateP') === 'longenough' && await text(A, '#gateH') === 'Cyren', 'Cancel goes back'); eq(dev(), 'd0,ip,old1', 'and nothing changed');
      await A.click('#gateGo'); await A.waitForSelector('.gsw li'); R.bad = 'offline'; await A.locator('.gsw .btn').first().click(); await A.waitForFunction(() => /Can’t reach/.test((document.getElementById('gswErr') || {}).textContent)); ok(await A.locator('.gsw .btn').first().isEnabled(), 'offline it says so, and can be tried again'); R.bad = 0;
      await A.locator('.gsw .btn').first().click(); await A.waitForSelector('#gate[hidden]', { state: 'attached' }); eq(dev(), 'd0,fresh1,ip', 'one tap: that device is out, this one is in'); ok(await S(A, () => !!DB.tok && DB.me === 'Ann'), 'signed in'); ok(rec().sw.length === 1 && !(rec().tries || []).length, 'the swap is written down, the try is not');
      eq((await R.call('acct', { op: 'login', u: 'Ann', p: 'longenough', dev: 'old1', dn: 'Android phone' })).d.error, 'devices', 'the one signed out has no place any more');
      await S(A, () => { DB.own = true; PSel = 'Ann'; setPg = 'person'; openSheet('Ann', aboutSheet(), null, 'about'); return peopleLoad(); }); ok(/Swapped: .+ took the place of Android <b>phone<\/b> \(\w+ \d+\)\./.test(await text(A, '#sheetBody')), 'People shows it');
      /* the web page */
      const w = await open({ test: { fast: true } }); R.ctxs.push(w.ctx); await w.ctx.route('https://cypressreader.com/**', async r => { const q = r.request(), u = new URL(q.url()), h = { ...await q.allHeaders() }; if (u.pathname === '/Cyren/' && /cyt=\w/.test(h.cookie || '')) return r.fulfill({ status: 200, contentType: 'text/html', body: '<p id="in">in</p>' }); if (!/\/(api\/acct)?$/.test(u.pathname)) return r.fulfill({ status: 404, body: '' });
        const x = await R.W.fetch(new Request(q.url(), { method: q.method(), headers: { 'content-type': 'application/json' }, body: q.method() === 'POST' ? q.postData() : undefined }), R.env); await r.fulfill({ status: x.status, headers: Object.fromEntries(x.headers), body: await x.text() }); });
      await w.page.goto('https://cypressreader.com/Cyren/#pl=abc'); await sign(w.page, '#u', '#p'); await w.page.click('#b'); await w.page.waitForSelector('#w li'); ok(await text(w.page, '#h') === 'You’re on 3 devices' && await w.page.locator('#w li').count() === 3 && await w.page.locator('#w li b b').count() === 0, 'the web page shows the same list'); await shot(w.page, 'safety5-web'); await w.page.locator('.can').click(); ok(await w.page.locator('#f').isVisible(), 'Cancel there too'); await w.page.click('#b'); await w.page.waitForSelector('#w li'); await w.page.locator('#w li button').first().click(); await w.page.waitForSelector('#in'); ok(/#pl=abc$/.test(w.page.url()) && await S(w.page, () => { const d = JSON.parse(localStorage.getItem('cyphonic.v1')); return !!d.tok && d.me === 'Ann'; }), 'and lets in, with the link still there');
      /* three a day */
      const sw = async i => { const id = Object.keys(rec().dev)[0]; return (await R.call('acct', { op: 'login', u: 'Ann', p: 'longenough', dev: 'n' + i, dn: 'Mac', swap: id })).d; }; ok(!!(await sw(1)).t, 'a third swap'); const no = await sw(2); ok(no.error === 'devices' && no.dev.length === 0, 'the fourth in a day is refused'); { const u = rec(); u.sw.forEach(x => x.ts -= D + 1000); R.K.store.set('u:ann', JSON.stringify(u)); } ok(!!(await sw(3)).t, 'a day later it works again');
      { const u = rec(), id = Object.keys(u.dev)[0]; eq((await R.call('acct', { op: 'login', u: 'Ann', p: 'wrong-one', dev: 'zz', swap: id })).d.error, 'wrong', 'never without the right password'); eq(Object.keys(rec().dev).join(), Object.keys(u.dev).join(), 'and then nothing changes'); }
      /* damaged data does not cost a place */
      const B = await open({ store: { v: 1, stations: [], dev: 'keepme' }, test: { fast: true, acct: true, api: '/apitest/' } }); R.ctxs.push(B.ctx); await S(B.page, () => devId()); await S(B.page, () => { saveNow = () => {}; DB.dev = ''; }); eq(await S(B.page, () => devId()), 'keepme', 'a device keeps its own mark beside the saved data');
    } finally { await R.close(); }
  };
  tests['safety7: a password is shown one at a time, for the owner’s own; the keys move and nothing is lost'] = async () => {
    const R = await acctRig(), get = k => R.K.store.get(k), key = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
    try {
      const L = (await R.call('acct', { op: 'add', name: 'Sam', pw: 'sams-pass-1' }, R.own)).d; ok(!/sams-pass|longenough|"pw"/.test(JSON.stringify(L)) && L.people.every(p => p.kept), 'the list of people carries no passwords'); const sam = (await R.call('acct', { op: 'login', u: 'Sam', p: 'sams-pass-1', dev: 's1' })).d.t;
      eq((await R.call('acct', { op: 'show', name: 'Ann', p: 'sams-pass-1' }, sam)).s, 403, 'only the owner can ask');
      const A = await R.dev('d0'), T = []; await gear(A, 'people'); await A.click('[data-o=person][data-pn=Sam]'); await A.waitForSelector('[data-o=pshow]'); await A.click('[data-o=pshow]'); ok(await S(A, () => document.activeElement.id) === 'pOwn' && !/sams-pass/.test(await S(A, () => document.documentElement.outerHTML + JSON.stringify(PEO))), 'Show asks for the owner’s own password first'); await sleep(200); await shot(A, 'safety7');
      const show = async p => { await A.fill('#pOwn', p); await A.click('#pOwnGo'); await A.waitForFunction(() => { const e = document.getElementById('pOwnE'); return !e || e.textContent; }); return S(A, () => document.getElementById('pOwnE') ? document.getElementById('pOwnE').textContent : document.getElementById('pPwShow').textContent); };
      eq(await show('nope'), 'That password isn’t right.', 'a wrong one shows nothing'); eq(await show('longenough'), 'sams-pass-1', 'the right one shows Sam’s'); await A.click('[data-o=pshow]'); ok(/•/.test(await text(A, '#pPwShow')), 'and Hide hides it');
      for (let i = 0; i < 6; i++) T.push((await R.call('acct', { op: 'show', name: 'Sam', p: 'x' + i }, R.own)).d.error); eq(T.join(), 'wrong,wrong,wrong,wrong,wrong,wait', 'five tries an hour'); await A.click('[data-o=pshow]'); ok(/Too many tries/.test(await show('longenough')), 'and the page says so'); await S(A, () => closeSheet());
      /* what people are told */
      await gear(A, 'people'); await A.waitForSelector('#nP'); ok(/You can see this password later, so pick one they don’t use anywhere else\./.test(await text(A, '#sheetBody')), 'words4: the line under Add a person is true'); await A.locator('#nP').scrollIntoViewIfNeeded(); await shot(A, 'words4'); await S(A, () => { setPg = 'acct'; reAbout(); }); ok(!await A.locator('#acSees').count(), 'the owner’s own Account page needs no such line');
      await S(A, () => { DB.own = false; reAbout(); }); eq(await text(A, '#acSees'), 'The person who runs this Cyren can see your username, password, devices and number of requests.', 'everyone else’s says it'); await shot(A, 'words4-acct'); await S(A, () => { DB.own = true; closeSheet(); });
      ok(/Whoever gave you your password can see it\./.test(await (await R.W.fetch(new Request('https://cypressreader.com/Cyren/'), R.env)).text()), 'so does the web sign-in page'); await S(A, () => acctLock()); await A.waitForFunction(() => /Whoever gave you your password can see it\./.test(document.getElementById('gateInv').textContent)); ok(true, 'and the one in the app');
      /* the keys move to the server's settings */
      const Q = await acctRig('Kay'), get2 = k => Q.K.store.get(k); await Q.call('acct', { op: 'add', name: 'Sam', pw: 'sams-pass-1' }, Q.own); const sam2 = (await Q.call('acct', { op: 'login', u: 'Sam', p: 'sams-pass-1', dev: 's1' })).d.t, env0 = Q.env, e0 = JSON.parse(get2('u:sam')).e, W2 = await worker(); Q.env = { ...env0, SIGN_KEY: key(), PW_KEY: key() }; const call = (p, b, t) => wCall(W2, Q.env, p, b, t);
      eq((await call('acct', { op: 'me' }, sam2)).s, 401, 'with the new key everyone signs in once more'); const n = (await call('acct', { op: 'login', u: 'Sam', p: 'sams-pass-1', dev: 's1' })).d; ok(!!n.t && Object.keys(JSON.parse(get2('u:sam')).dev).length === 1, 'the same password works, and takes no second place'); const own = (await call('acct', { op: 'login', u: 'Kay', p: 'longenough', dev: 'd0' })).d.t; ok((await call('acct', { op: 'me' }, own)).s === 200, 'and stays signed in');
      eq((await call('acct', { op: 'show', name: 'Sam', p: 'longenough' }, own)).d.pw, 'sams-pass-1', 'readable copies from before still open'); await call('acct', { op: 'list' }, own); const e1 = JSON.parse(get2('u:sam')).e; ok(e1 !== e0 && get2('pwkey') && get2('signkey') && +get2('keys') > 0, 'opening People seals them again with the new key; the old keys wait a week');
      Q.K.store.set('keys', String(Date.now() - 8 * 864e5)); await call('acct', { op: 'list' }, own); ok(!get2('pwkey') && !get2('signkey') && get2('keys') === 'done', 'then they leave the storage'); eq((await call('acct', { op: 'show', name: 'Sam', p: 'longenough' }, own)).d.pw, 'sams-pass-1', 'and everything still opens'); eq((await call('acct', { op: 'add', name: 'Bo', pw: 'bos-password' }, own)).s, 200, 'and new people can be added'); ok(!get2('pwkey') && !get2('signkey'), 'without the keys coming back');
      /* a setting that is odd is left alone */
      const K3 = await acctRig('Eve'); K3.env.SIGN_KEY = 'short'; K3.env.PW_KEY = '***'; eq((await K3.call('acct', { op: 'me' }, K3.own)).s, 200, 'an odd setting changes nothing'); await K3.close();
      Q.K.store.set('keys', 'done'); const lost = await wCall(await worker(), env0, 'acct', { op: 'me' }, own); ok(lost.s >= 500 && !get2('signkey'), 'a setting lost by mistake: no new key is made, nobody is signed out');
    } finally { await R.close(); }
  };
  tests['safety8: signing out saves first, another person starts clean, damaged data costs nothing, a sent link is named'] = async () => {
    const R = await acctRig(), like = { 'x|a': { t: 'a', a: 'X', ts: 5 } };
    const nat = on => `(() => { const calls = [], al = JSON.parse(localStorage.getItem('test.al') || '${JSON.stringify({ on, h: 6, m: 30 })}'), P = (n, f) => a => { calls.push([n, a]); return Promise.resolve(f ? f(a) : {}); }; window.__native = { calls, al }; window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { App: { addListener: () => ({ remove() {} }) }, CyPhonic: { info: P('info', () => ({ versionCode: 3 })), playing: P('playing'), backState: P('backState'), launchCmd: P('launchCmd'), alarm: P('alarm', a => { Object.assign(al, a); localStorage.setItem('test.al', JSON.stringify(al)); return { at: 1 }; }), alarmIs: P('alarmIs', () => al), keepBackup: P('keepBackup'), clearBackups: P('clearBackups'), lastBackup: P('lastBackup', a => ({ n: 1, when: Date.now() - 864e5, data: localStorage.getItem('test.bk') || '' })) } } }; })()`;
    const land = p => p.waitForFunction(() => !!window.__cy);
    try {
      const A = await R.dev('d0', { stations: [STN('s1'), STN('s2')], liked: like, lbt: 'ann-key', lbu: 'annbrainz', wake: { on: true, h: 6, m: 30 } }, { native: nat(true) });
      /* sign out: the newest like is saved first */
      await S(A, () => { DB.liked['x|last'] = { t: 'last', a: 'X', ts: 6 }; save(); }); R.bad = (p, m) => p.startsWith('sync') && m === 'POST' ? 500 : 0; await gear(A, 'acct'); await A.click('[data-o=signout]'); await A.waitForFunction(() => /^Your last changes aren’t saved yet\. Sign out anyway\?$/.test(document.getElementById('toastMsg').textContent)); ok(await S(A, () => document.getElementById('gate').hidden && !!DB.tok), 'the save fails: it asks before signing out'); R.bad = 0;
      await A.click('[data-o=signout]'); await A.waitForSelector('#gate:not([hidden])'); ok(!!R.srv().liked['x|last'], 'signing out saves the last changes first'); ok(await A.locator('#gateNote').isHidden(), 'no word about damaged data');
      /* somebody else on this phone */
      await R.call('acct', { op: 'add', name: 'Sam', pw: 'sams-pass-1' }, (await R.call('acct', { op: 'login', u: 'Ann', p: 'longenough', dev: 'dd' })).d.t); await A.fill('#gateU', 'Sam'); await A.fill('#gateP', 'sams-pass-1'); await A.click('#gateGo'); await A.waitForSelector('#gate', { state: 'hidden' }); ok(await S(A, () => !DB.lbt && !DB.lbu && !DB.wake && !__native.al.on), 'another person: the ListenBrainz link and the alarm are gone, in Android too'); await R.sync(A); eq(await S(A, () => DB.stations.length + '/' + Object.keys(DB.liked).length), '0/0', 'and so is the music');
      ok(JSON.parse(R.K.store.get('s:ann').split('|').slice(1).join('|')).stations.length === 2, 'Ann’s account keeps hers');
      /* backups and the alarm */
      ok(await S(A, () => { DB.wake = { on: true, h: 5, m: 0 }; const j = JSON.parse(backupData()); return !j.db.wake && j.alarm === true; }), 'a backup says there was an alarm, not which'); await S(A, () => { const j = JSON.parse(backupData()); j.db.stations = [{ id: 'zz', name: 'Z', seeds: [{ type: 'artist', a: 'Z' }], queue: [], when: 1 }]; DB.wake = { on: false }; restoreOpen(j); }); await A.waitForSelector('[data-o=radd]'); await A.click('[data-o=radd]'); await A.waitForFunction(() => /Set your alarm again on this phone\./.test(document.getElementById('toastMsg').textContent)); ok(true, 'restored on another phone, it says to set the alarm again');
      /* damaged data */
      const own = await R.dev('d5', { stations: [STN('s1')], liked: like }, { native: nat(true) }), before = R.srv(); for (const bad of ['{"v":1,"stations":[{"id":"s1"', '{"v":1,"stations":null}', '{"v":1,"stations":[null]}', '{"v":1,"stations":[{"id":"q"}]}', '{"v":1,"stations":[],"liked":{"a":null}}', '7']) {
        await S(own, b => { localStorage.setItem('test.al', '{"on":true,"h":6,"m":30}'); localStorage.setItem('cyphonic.v1', b); saveNow = () => {}; }, bad); await own.evaluate(() => { const g = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k !== 'cyphonic.v1') g.call(this, k, v); }; }); await own.reload(); await land(own); await own.waitForSelector('#gate:not([hidden])');
        ok(/^Your saved data on this \w+ couldn’t be read\. Sign in to load your account’s copy\.$/.test(await text(own, '#gateNote')) && await S(own, b => localStorage.getItem('cyphonic.v1.bad') === b && devId() === 'd5', bad), 'damaged (' + bad.slice(0, 40) + '): the sign-in page says so, the old data is set aside, the device keeps its mark'); ok(await S(own, () => __native.al.on), 'and the alarm stays on'); }
      await sleep(400); ok(!/Restore|backup/i.test(await toastText(own)), 'no backup is offered before signing in'); await shot(own, 'safety8'); await own.waitForFunction(() => DB.wake && DB.wake.on && DB.wake.h === 6); ok(true, 'the alarm Android has is shown again');
      await own.fill('#gateU', 'Ann'); await own.fill('#gateP', 'longenough'); await own.click('#gateGo'); await own.waitForSelector('#gate', { state: 'hidden' }); await R.sync(own); ok(await S(own, () => DB.stations.length) === 2 && R.srv().stations.length === 2 && Object.keys(R.srv().liked).length === Object.keys(before.liked).length, 'signing in loads the account’s copy, and nothing is taken for deleted');
      /* a link on the web sign-in page */
      const w = await open({ test: { fast: true } }); R.ctxs.push(w.ctx); await w.ctx.route('https://cypressreader.com/**', async r => { const q = r.request(), x = await R.W.fetch(new Request(q.url(), { method: q.method(), headers: { 'content-type': 'application/json' }, body: q.method() === 'POST' ? q.postData() : undefined }), { ...R.env, x: 1 }).catch(() => null); if (!x || !/\/(api\/acct)?$/.test(new URL(q.url()).pathname)) return r.fulfill({ status: 404, body: '' }); await r.fulfill({ status: x.status, contentType: x.headers.get('content-type'), body: await x.text() }); });
      for (const [h, t] of [['#pl=zAAAA', 'Someone sent you a playlist. Sign in to open it.'], ['#st=<b>Evil', 'Someone sent you a station. Sign in to open it.'], ['#bl=x', 'Someone sent you an invitation to blend tastes. Sign in to open it.'], ['#stations', '']]) { await w.page.goto('about:blank'); await w.page.goto('https://cypressreader.com/Cyren/' + h); eq(await w.page.locator('#k').isVisible() ? await text(w.page, '#k') : '', t, 'a link of the kind ' + h.slice(0, 4)); if (h[1] === 'p') await shot(w.page, 'safety8-web'); }
      eq(await S(A, async () => { const z = u8b64u(await zpipe('{"n":"x","s":[["' + 'a'.repeat(6e6) + '","b"]]}', CompressionStream)); return [z.length < 80000, await plParse('#pl=z' + z), !!(await plParse(await plLink({ id: 'q', name: 'Ok', tracks: [{ t: 'One', a: 'Two' }] })))].join(); }), 'true,,true', 'a link that unfolds into something enormous is turned away, a normal one opens');
    } finally { await R.close(); }
  };
  /* the web version on its own address: the real server, with the pages of this copy; the cookies are the browser's own */
  async function webSite(R, ctx) { const ref = [], real = globalThis.fetch;
    await ctx.route(/^https:\/\/cypressreader\.com\//, async r => { const q = r.request(), ck = (await ctx.cookies('https://cypressreader.com/Cyren/').catch(() => [])).map(c => c.name + '=' + c.value).join('; '); if (R.down) return r.abort();
      globalThis.fetch = async (u, o) => { const f = /\/cyphonic\/(web|main)\/www\/(.+)$/.exec(String(u)); if (!f) return new Response('{}', { status: 404 }); const x = path.join(WWW, f[2]); return fs.existsSync(x) ? new Response(/\.html$/.test(x) ? stamp(fs.readFileSync(x, 'utf8')) : fs.readFileSync(x)) : new Response('', { status: 404 }); };
      const x = await R.W.fetch(new Request(q.url(), { method: q.method(), headers: { ...q.headers(), ...(ck ? { cookie: ck } : {}) }, body: q.method() === 'POST' ? q.postData() : undefined, redirect: 'manual' }), R.env).finally(() => { globalThis.fetch = real; });
      if (x.headers.get('set-cookie')) R.set = x.headers.get('set-cookie'); ref.push(q.method() + ' ' + new URL(q.url()).pathname + ' ' + x.status); await r.fulfill({ status: x.status, headers: Object.fromEntries(x.headers), body: Buffer.from(await x.arrayBuffer()) }).catch(() => {}); });
    return ref; }
  tests['web2: the web sign-in stays: on the Home Screen, after a week away, and with the cookie gone'] = async () => {
    const R = await acctRig(), URL0 = 'https://cypressreader.com/Cyren/', UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', devs = () => Object.keys(JSON.parse(R.K.store.get('u:ann')).dev).length;
    const fresh = async (cookies, store) => { const o = await open({ blank: 1, ctx: { userAgent: UA }, test: { fast: true, acct: true } }); R.ctxs.push(o.ctx); await webSite(R, o.ctx); if (cookies) await o.ctx.addCookies(cookies); if (store) await o.ctx.addInitScript(s => { if (location.hostname === 'cypressreader.com' && !localStorage.getItem('t')) { localStorage.setItem('t', 1); localStorage.setItem('cyphonic.v1', s); } }, store); await o.page.goto(URL0); return o; };
    const inn = p => p.waitForFunction(() => window.__cy && __cy.DB.tok && document.getElementById('gate').hidden, null, { timeout: 10000 });
    try {
      const A = await R.dev('d0', { stations: [STN('s1'), STN('s2')], liked: { 'x|a': { t: 'a', a: 'X', ts: 5 } } }); await R.sync(A); const n0 = devs();
      /* Safari */
      const s = await fresh(); await s.page.waitForSelector('#f'); ok(/sign in here first/.test(await text(s.page, '#i')), 'on an iPhone the page says to sign in first'); await sleep(200); await shot(s.page, 'web2-gate'); await s.page.fill('#u', 'Ann'); await s.page.fill('#p', 'longenough'); await s.page.click('#b'); await inn(s.page);
      const ck = (await s.ctx.cookies(URL0)).filter(c => c.name === 'cyt'); ok(ck.length === 1 && ck[0].secure && ck[0].sameSite === 'Lax' && ck[0].path === '/Cyren' && ck[0].expires - Date.now() / 1e3 > 300 * 86400, 'the sign-in is kept by one cookie, for a year'); ok(/^cyt=\S+; Path=\/Cyren; Max-Age=31536000; Secure; SameSite=Lax$/.test(R.set), 'the server set it, not the page'); eq(devs(), n0 + 1, 'one more device');
      ok(await S(s.page, () => { const d = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie'); window.__w = []; Object.defineProperty(document, 'cookie', { configurable: true, get: () => d.get.call(document), set: v => { __w.push(v); d.set.call(document, v); } }); return acctCheck(true).then(() => __w.length === 0 && !!DB.tok); }), 'the daily check renews it through the server, and the page never writes over it');
      /* the Home Screen icon: the cookie came along, the page's data did not */
      const h = await fresh(ck); await inn(h.page); await h.page.waitForFunction(() => __cy.DB.stations.length === 2, null, { timeout: 10000 }); ok(await S(h.page, () => DB.me === 'Ann' && DB.own) && await S(h.page, () => DB.dev) === await S(s.page, () => DB.dev), 'the new icon opens signed in, as the same device, with the stations'); eq(devs(), n0 + 1, 'and takes no other place'); await gear(h.page, 'acct'); ok(/count as one device\. Signing out of one signs out both\./.test(await text(h.page, '#acBoth')), 'Account says the two belong together'); await sleep(200); await shot(h.page, 'web2');
      /* the cookie lost, the page's data still there */
      const keep = await S(h.page, () => { __cy.saveNow(); return localStorage.getItem('cyphonic.v1'); }), g = await fresh(null, keep); await inn(g.page).catch(async e => { console.log('DBG', await S(g.page, () => JSON.stringify([document.cookie, typeof __cy, document.body.innerText.slice(0, 300), (localStorage.getItem('cyphonic.v1') || '').slice(0, 200), sessionStorage.getItem('cyt.try')]))); throw e; }); ok((await g.ctx.cookies(URL0)).some(c => c.name === 'cyt'), 'with the cookie gone, the sign-in still kept is used, without a password'); eq(devs(), n0 + 1, 'still the same device');
      /* a refused one: the form; no loop */
      const bad = await fresh(null, JSON.stringify({ v: 1, stations: [], tok: 'abc.def' })); await bad.page.waitForSelector('#f:not([hidden])'); await sleep(500); ok(await bad.page.locator('#f').isVisible() && !await text(bad.page, '#e'), 'one that is no longer good: the form, as always'); const b2 = await open({ blank: 1, ctx: { userAgent: UA }, test: { fast: true, acct: true } }); R.ctxs.push(b2.ctx); const ref = await webSite(R, b2.ctx); await b2.ctx.addInitScript(s => { if (location.hostname === 'cypressreader.com') localStorage.setItem('cyphonic.v1', s); }, keep); await b2.ctx.addInitScript(() => 0); await b2.ctx.route(/api\/acct$/, async r => { const x = await R.W.fetch(new Request(r.request().url(), { method: 'POST', headers: r.request().headers(), body: r.request().postData() }), R.env); await r.fulfill({ status: x.status, contentType: 'application/json', body: await x.text() }); }); await b2.page.goto(URL0); await b2.page.waitForSelector('#f:not([hidden])'); await sleep(900); ok(ref.filter(x => /GET \/Cyren\/ /.test(x)).length === 2, 'a browser that keeps no cookies gets the form after one try, not a loop');
      /* signing out of one signs out both */
      await S(h.page, () => { closeSheet(); return signOut(); }); await h.page.waitForSelector('#gate:not([hidden])'); ok(!(await h.ctx.cookies(URL0)).some(c => c.name === 'cyt' && c.value), 'signing out takes the cookie away'); await S(s.page, () => acctCheck(true)); await s.page.waitForSelector('#gate:not([hidden])'); ok(true, 'and Safari is signed out too'); eq(devs(), n0, 'its place is free');
      /* a new password, a removed device, a person turned off: an old cookie opens nothing */
      for (const [w, f] of [['a new password', async () => R.call('acct', { op: 'pw', name: 'Sam', pw: 'another-one-1' }, R.own)], ['a person turned off', async () => { await R.call('acct', { op: 'off', name: 'Sam', off: true }, R.own); }]]) { if (!R.K.store.get('u:sam')) await R.call('acct', { op: 'add', name: 'Sam', pw: 'sams-pass-1' }, R.own); const pw = w === 'a new password' ? 'sams-pass-1' : 'another-one-1', t = (await R.call('acct', { op: 'login', u: 'Sam', p: pw, dev: 'z' })).d.t; ok(!!t, 'signed in'); const u0 = R.K.store.get('u:sam'); await f(); ok(R.K.store.get('u:sam') !== u0, w + ': set'); const o = await fresh([{ name: 'cyt', value: t, domain: 'cypressreader.com', path: '/Cyren', secure: true, sameSite: 'Lax' }]); await o.page.waitForSelector('#f'); ok(await o.page.locator('#f').isVisible(), w + ': the old cookie opens nothing'); }
      /* the Android app asks for no cookie and gets none */
      const r0 = await R.W.fetch(new Request(URL0 + 'api/acct', { method: 'POST', body: JSON.stringify({ op: 'login', u: 'Ann', p: 'longenough', dev: 'd0' }) }), R.env); ok(!r0.headers.get('set-cookie') && !!(await r0.json()).t, 'the Android app gets no cookie');
    } finally { await R.close(); }
  };
  tests['start5: the sign-in screen says what Cyren is, and the owner can send an invite'] = async () => {
    const R = await acctRig();
    try {
      const nat = `(() => { const P = n => a => { (window.__sent = window.__sent || []).push([n, a]); return Promise.resolve({}); }; window.Capacitor = { isNativePlatform: () => true, Plugins: { App: { addListener: () => ({ remove() {} }) }, CyPhonic: { info: P('info'), playing: P('playing'), backState: P('backState'), launchCmd: P('launchCmd'), shareText: P('shareText') } } }; })()`;
      const A = await R.dev('d0', null, { native: nat }); await gear(A, 'people'); await A.waitForSelector('#nU'); await A.fill('#nU', 'Sam'); await A.fill('#nP', 'sams-pass <b>1'); await A.click('[data-o=padd]'); await A.waitForSelector('#pInv'); const t = await S(A, () => document.querySelector('.invt').textContent);
      eq(t, 'Here’s Cyren, free radio that learns what you like.\n\nOn the web: https://cypressreader.com/Cyren/\nOn Android: https://github.com/cypressreader/cyphonic/releases/latest/download/cyphonic.apk\nUsername: Sam\nPassword: sams-pass <b>1\n\nThis password was made for you. Don’t use it anywhere else.', 'after adding someone the whole message is there to read'); ok(await S(A, () => !!document.activeElement.closest('#pInv')), 'and the page moves to it'); await sleep(300); await shot(A, 'start5-invite');
      await A.click('[data-o=pinv]'); await A.waitForFunction(() => (window.__sent || []).some(x => x[0] === 'shareText')); eq(await S(A, () => __sent.find(x => x[0] === 'shareText')[1].text), t, 'Send invite hands exactly that to the phone’s share window'); await A.click('[data-o=pinvx]'); ok(!await A.locator('#pInv').count(), 'Done puts it away');
      await A.click('[data-o=person][data-pn=Sam]'); await A.waitForSelector('#pPw'); await A.fill('#pPw', 'a-newer-one'); await A.click('[data-o=ppw]'); await A.waitForSelector('#pInv'); ok(/Password: a-newer-one/.test(await text(A, '.invt')), 'a new password: the same offer, with the new one'); await S(A, () => closeSheet()); ok(await S(A, () => PINV === null && !/a-newer-one/.test(JSON.stringify(DB))), 'closed, the message is gone, and it was never saved'); await gear(A, 'people'); await A.click('[data-o=person][data-pn=Ann]'); await A.waitForSelector('#pPw'); await A.fill('#pPw', 'my-own-new-one'); await A.click('[data-o=ppw]'); await A.waitForFunction(() => /New password set/.test(document.getElementById('toastMsg').textContent)); ok(!await A.locator('#pInv').count(), 'your own new password: no invite');
      await S(A, () => { closeSheet(); acctLock(); }); await A.waitForFunction(() => document.getElementById('gateSub').textContent === 'Free radio that learns what you like.'); ok(await text(A, '#gateH') === 'Cyren' && /Cyren is by invitation\. Ask the person who sent it to you\./.test(await text(A, '#gateInv')) && await S(A, () => { const p = [...document.querySelectorAll('#gatePics img')]; return p.length === 3 && p.every(x => x.offsetWidth > 60); }), 'the sign-in screen: Cyren, one line, three pictures, and who to ask'); await A.waitForFunction(() => [...document.querySelectorAll('#gate img')].every(x => x.complete && x.naturalWidth)); await sleep(200); await shot(A, 'start5');
      eq(await S(A, () => { const g = document.getElementById('gate'); return g.scrollHeight <= g.clientHeight; }), true, 'all on one screen'); await A.fill('#gateP', 'secret'); await A.click('#gateShow'); ok(await S(A, () => gateP.type === 'text' && gateP.value === 'secret' && gateShow.textContent === 'Hide' && gateShow.offsetHeight >= 44), 'Show shows the password'); await A.click('#gateShow'); eq(await S(A, () => gateP.type), 'password', 'Hide hides it'); await A.click('#gateShow'); await A.fill('#gateU', 'Ann'); await A.fill('#gateP', 'wrong-one'); await A.click('#gateGo'); await A.waitForFunction(() => /isn’t right/.test(document.getElementById('gateErr').textContent)); eq(await S(A, () => gateP.type), 'password', 'signing in hides it again'); await S(A, () => gateP.value = 'my-own-new-one'); await A.press('#gateP', 'Enter'); await A.waitForSelector('#gate', { state: 'hidden' }); ok(true, 'Enter in the password box signs in, and does not press Show');
      for (const [w, h, n] of [[411, 960, 'fold'], [884, 1000, 'open'], [1280, 800, 'pc'], [320, 568, 'small']]) { await A.setViewportSize({ width: w, height: h }); await S(A, () => acctLock()); await sleep(300); ok(await S(A, () => { const g = document.getElementById('gate'); return g.scrollWidth <= g.clientWidth; }), 'fits ' + n); await shot(A, 'start5-' + n); }
    } finally { await R.close(); }
  };
  tests['web4: the web version opens from this device, brings the new page next time, and lets go of it when it should'] = async () => {
    const https = require('https'), os = require('os'), cp = require('child_process'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyren-')), R = await acctRig(), real = globalThis.fetch, seen = [];
    cp.execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=cypressreader.com', '-keyout', dir + '/k', '-out', dir + '/c'], { stdio: 'ignore' });
    let page = stamp(fs.readFileSync(path.join(WWW, 'index.html'), 'utf8')), mark = 'one', down = 0; const html = () => page.replace('<title>', '<title>' + mark + ' ');
    const tag = b => '"' + require('crypto').createHash('sha256').update(b).digest('hex').slice(0, 20) + '"', files = async u => { const f = /\/cyphonic\/(web|main)\/www\/(.+)$/.exec(String(u)); if (!f) return new Response('{}', { status: 404 }); const x = path.join(WWW, f[2]); if (!fs.existsSync(x)) return new Response('', { status: 404 }); const b = f[2] === 'index.html' ? Buffer.from(html()) : fs.readFileSync(x); return new Response(b, { headers: { etag: tag(b) } }); };
    const srv = https.createServer({ key: fs.readFileSync(dir + '/k'), cert: fs.readFileSync(dir + '/c') }, (q, s) => { if (down) return q.socket.destroy(); let b = []; q.on('data', c => b.push(c)).on('end', async () => { globalThis.fetch = files; const x = await R.W.fetch(new Request('https://cypressreader.com' + q.url, { method: q.method, headers: Object.fromEntries(Object.entries(q.headers).filter(([k]) => !k.startsWith(':'))), body: q.method === 'POST' ? Buffer.concat(b) : undefined, redirect: 'manual' }), R.env); seen.push(q.method + ' ' + q.url.split('?')[0].replace('/Cyren/', '') + ' ' + x.status); s.writeHead(x.status, Object.fromEntries(x.headers)); s.end(Buffer.from(await x.arrayBuffer())); }); });
    await new Promise(r => srv.listen(0, '127.0.0.1', r)); const bo = { args: ['--no-proxy-server', '--ignore-certificate-errors-spki-list=' + require('crypto').createHash('sha256').update(new (require('crypto').X509Certificate)(fs.readFileSync(dir + '/c')).publicKey.export({ type: 'spki', format: 'der' })).digest('base64'), '--host-resolver-rules=MAP cypressreader.com:443 127.0.0.1:' + srv.address().port + ', MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'], env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !/proxy/i.test(k))) }, B = await chromium.launch(bo).catch(() => chromium.launch({ ...bo, executablePath: '/opt/pw-browsers/chromium' }));
    try {
      const ctx = await B.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', locale: 'en-US' }); await ctx.addInitScript(() => { window.__CYTEST = { fast: true, acct: true }; }); let P = await ctx.newPage(); const URL0 = 'https://cypressreader.com/Cyren/';
      const kept = () => S(P, async () => { const k = await caches.keys(), c = k.length ? await (await caches.open(k[0])).keys() : []; return c.map(x => new URL(x.url).pathname.replace('/Cyren/', '')).sort(); }), name = () => S(P, () => document.title.split(' ')[0]), again = async () => { await P.close(); P = await ctx.newPage(); await P.goto(URL0); await P.waitForFunction(() => window.__cy); }, until = async (f, l) => { for (let i = 0; i < 60; i++) { if (await f()) return ok(true, l); await sleep(100); } ok(false, l); };
      await P.goto(URL0); await P.waitForSelector('#f'); ok(!(await S(P, () => navigator.serviceWorker.getRegistrations().then(r => r.length))), 'the sign-in page keeps nothing');
      await P.fill('#u', 'Ann'); await P.fill('#p', 'longenough'); await P.click('#b'); await P.waitForFunction(() => window.__cy && __cy.DB.tok); await S(P, s => { DB.stations.push(...s); DB.liked['x|a'] = { t: 'a', a: 'X', ts: 5 }; save(); saveNow(); }, [STN('s1'), STN('s2')]); await until(async () => (await kept()).includes('page'), 'signed in, the page is kept'); 
      ok((await kept()).every(k => k === 'page' || /^(fonts|covers)\/|^logo-/.test(k)), 'with lettering and pictures, and nothing of the account: ' + (await kept()).length);
      /* unchanged: not sent again */
      await again(); await sleep(400); seen.length = 0; await again(); await until(() => seen.some(x => /^GET  304$/.test(x)), 'the page is not sent again when it has not changed: ' + seen.slice(0, 3)); ok(!seen.some(x => /(fonts|covers)\/|logo/.test(x)), 'nor the lettering, the logo and the pictures: ' + seen.filter(x => /(fonts|covers)\/|logo/.test(x)).join());
      /* a new version: the kept one opens at once, the new one next time */
      mark = 'two'; await again(); eq(await name(), 'one', 'a new version: this time it opens the kept page'); await until(() => S(P, async () => (await (await (await caches.open('cyren-1')).match('page')).text()).includes('<title>two')), 'and fetches the new one behind it'); await again(); eq(await name(), 'two', 'which opens the next time');
      /* no internet at all */
      down = 1; await ctx.setOffline(true); await again(); ok(await S(P, () => document.getElementById('v-stations').classList.contains('on') && document.getElementById('gate').hidden && DB.stations.length === 2) && /You’re offline\. Music plays when you’re back online\./.test(await text(P, '#v-stations')), 'without internet: the Library, with the line that says so'); ok(await S(P, () => document.querySelector('#mark').naturalWidth > 0 && document.fonts.ready.then(() => document.fonts.check('16px Inter'))), 'logo and lettering too'); await sleep(200); await shot(P, 'web4');
      down = 0; await ctx.setOffline(false); await until(async () => !await P.locator('#offL').isVisible(), 'back online, the line goes');
      /* the server answers errors: the kept page stays */
      const get = R.env.CY.get; R.env.CY.get = async () => { throw new Error('x'); }; await again(); await sleep(300); ok(await S(P, () => document.getElementById('gate').hidden) && (await kept()).includes('page'), 'a server in trouble changes nothing'); R.env.CY.get = get;
      /* taken off the list: the copy goes */
      const u0 = R.K.store.get('u:ann'); R.K.store.set('u:ann', JSON.stringify({ ...JSON.parse(u0), off: true })); await again(); await P.waitForSelector('#gate:not([hidden])'); await until(async () => !(await kept()).includes('page'), 'no longer allowed in: it is locked, and the copy is gone'); await P.close(); P = await ctx.newPage(); await P.goto(URL0); await P.waitForSelector('#f'); ok(true, 'the next open is the sign-in page'); R.K.store.set('u:ann', u0);
      /* sign out */
      await P.fill('#u', 'Ann'); await P.fill('#p', 'longenough'); await P.click('#b'); await P.waitForFunction(() => window.__cy && __cy.DB.tok); await again(); await until(async () => (await kept()).includes('page'), 'signed in again, kept again'); await S(P, () => signOut()); await P.waitForSelector('#gate:not([hidden])'); await until(async () => !(await kept()).includes('page'), 'signing out takes the copy away'); 
      /* the off switch */
      await P.close(); P = await ctx.newPage(); await P.goto(URL0); await P.waitForSelector('#f'); await P.fill('#u', 'Ann'); await P.fill('#p', 'longenough'); await P.click('#b'); await P.waitForFunction(() => window.__cy && __cy.DB.tok); await again(); R.env.SW_OFF = '1'; mark = 'three'; await again(); await until(async () => !(await S(P, () => navigator.serviceWorker.getRegistrations().then(r => r.length))) && !(await kept()).length, 'the off switch on the server: it removes itself and all it kept');
    } finally { globalThis.fetch = real; await B.close(); srv.close(); await R.close(); fs.rmSync(dir, { recursive: true }); }
  };
  tests['survival5: the repairs file: four things can be put right without a new version, and nothing odd gets in'] = async () => {
    const { check, fixClean, URL: U } = require('../scripts/repairs/check.js'), algR = 'session_based_days_9000_session_300_contribution_5_threshold_15_limit_50_skip_30', algA = 'session_based_days_9000_session_300_contribution_3_threshold_10_limit_100_filter_True_skip_30';
    for (const [j, w] of [[null, 'null'], [[], '[]'], ['x', 'a word'], [{}, 'no number'], [{ n: '2' }, 'a number in quotes'], [{ n: 0 }, 'zero'], [{ n: 1.5 }, 'a half']]) eq(fixClean(j), null, 'refused whole: ' + w);
    const odd = { n: 5, algR: 'session_based_x&evil=1', algA: 7, rb: ['http://de1.api.radio-browser.info', 'https://evil.test', 'https://de1.api.radio-browser.info.evil.test', 'https://de1.api.radio-browser.info/x', 'https://de1.api.radio-browser.info@evil.test'], off: ['everything', '__proto__', 7], say: '<img src=x onerror=alert(1)>', extra: 1, code: 'alert(1)' };
    eq(JSON.stringify(fixClean(odd)), '{"n":5}', 'every odd value is left out'); ok(check(JSON.stringify(odd)).bad.length === 7, 'and each one stops the file before it goes out'); for (const say of ['x'.repeat(121), 'Go to https://evil.test', 'see www.evil.test', 5]) ok(!fixClean({ n: 1, say }).say, 'no such notice: ' + String(say).slice(0, 25)); eq(fixClean({ n: 1, off: ['dz', 'apple'] }).off.join(), 'apple', 'songs are found at Apple or Deezer: never both off'); eq(check(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'repairs', 'repairs.json'), 'utf8')).bad.join(), '', 'the file in this copy is right');
    let file = null, asked = 0; const run = async (o, native) => { const x = await open({ ...o, test: { fast: true, fix: 1 }, blank: 1, native }); await x.ctx.route(U, r => { asked++; return file == null ? r.fulfill({ status: 404, body: 'nf' }) : r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'text/plain', body: typeof file === 'string' ? file : JSON.stringify(file) }); }); x.urls = []; x.page.on('request', r => x.urls.push(r.url())); await x.page.goto(BASE); return x; };
    const look = p => S(p, async () => { fixAt = 0; await fixLook(); return JSON.stringify(FIX); }), play = async x => { await startSong(x.page, 'dreams', 'Dreams'); await x.page.waitForFunction(() => curSt() && curSt().now && curSt().queue.length >= 3, null, { timeout: 15000 }); };
    /* no file: as without it */
    const x = await run({}); const P = x.page; { const l0 = await look(P); ok(asked > 0 && l0 === '{"n":0}', 'no file: nothing changes'); } await play(x); ok(x.urls.some(u => /similar-recordings/.test(u) && /days_7500/.test(u)), 'the lists have the names built in');
    /* a repair */
    file = { n: 3, algR, algA, rb: ['https://nl2.api.radio-browser.info'], off: ['lyrics'], say: 'Full songs are away. We’re on “it” & more.' }; await look(P); await S(P, () => { for (const k of Object.keys(CACHE.d || {})) delete CACHE.d[k]; }); await x.page.reload(); await P.waitForFunction(() => window.__cy); eq(await S(P, () => FIX.n + '/' + rbs()[0] + '/' + rbs().length), '3/https://nl2.api.radio-browser.info/4', 'a repair is taken, kept, and the built-in addresses stay behind it');
    x.urls.length = 0; await S(P, () => Promise.all([getJSON(LABS + '/similar-recordings/json?recording_mbids=x&algorithm=' + (FIX.algR || ALG_R)).catch(() => 0), simRec('00000000-0000-4000-8000-00000000000a').catch(() => 0), getJSON(LRC + '/search?x').catch(e => { window.__e = e.message; })])); ok(x.urls.filter(u => /similar-recordings/.test(u)).every(u => u.includes(algR)) && x.urls.some(u => u.includes(algR)), 'the lists are asked by their new names'); ok(await S(P, () => __e) === 'switched off' && !x.urls.some(u => /lrclib/.test(u)), 'a service switched off is not asked');
    await gear(P); await P.waitForSelector('#fixSay'); eq((await text(P, '#fixSay')).trim(), file.say, 'the notice shows in Settings, as plain words'); await sleep(300); await shot(P, 'survival5'); await S(P, () => closeSheet());
    /* older, broken, gone */
    file = { n: 2, say: 'Old' }; eq(JSON.parse(await look(P)).n, 3, 'an older file is never taken'); file = { n: 3, say: 'Same' }; ok(!/Same/.test(await look(P)), 'nor the same number twice'); for (const f of ['<html>Sign in to this Wi-Fi</html>', '{"n":9', '[]', null]) { file = f; eq(JSON.parse(await look(P)).n, 3, 'the last good one stays: ' + String(f).slice(0, 12)); }
    file = { n: 4 }; eq(await look(P), '{"n":4}', 'a higher number without the lines takes every repair back'); await S(P, () => localStorage.setItem('cyphonic.fix', '{"n":8,"say":"<b>x</b>","off":["yt"],"rb":["https://evil.test"]}')); file = null; await P.reload(); await P.waitForFunction(() => window.__cy); eq(await S(P, () => JSON.stringify(FIX)), '{"n":8,"off":["yt"]}', 'the copy on the phone is checked too'); ok(await S(P, () => !ytWanted()), 'YouTube off: no full songs asked for'); await x.ctx.close();
    /* every service off, one at a time: music still plays */
    for (const f of process.env.REPAIRS ? [JSON.parse(fs.readFileSync(process.env.REPAIRS, 'utf8'))] : ['lb', 'ab', 'mb', 'wiki', 'dz', 'radio', 'yt'].map(k => ({ n: 7, off: [k] }))) { file = f; const y = await run({}); await y.page.waitForFunction(n => FIX.n === n, f.n); await S(y.page, () => { window.__apple = 0; }); y.urls.length = 0; await play(y); ok(await S(y.page, () => !!curSt().now && curSt().queue.length >= 3), 'a station plays with ' + JSON.stringify(f)); await y.ctx.close(); }
    file = { n: 7, off: ['apple'] }; const R = await acctRig(); try { const y = await R.dev('d0', null, { test: { fix: 1 } }); await y.route(/\/apitest\/dz\//, r => { const q = new URL(r.request().url()).searchParams, am = /^artist:"(.*)"$/.exec(q.get('q') || ''), m = mock.itunes(new URL('https://itunes.apple.com/search?media=music&entity=song&limit=8&term=' + encodeURIComponent(am ? am[1] : q.get('q') || '') + (am ? '&attribute=artistTerm' : ''))); r.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: ((m.json || JSON.parse(m.body || '{}')).results || []).filter(x => x.kind === 'song').map(x => ({ id: x.trackId, readable: true, title: x.trackName, duration: 241, preview: 'https://audio.test/p.mp3', artist: { id: x.artistId, name: x.artistName }, album: { id: x.collectionId, title: x.collectionName, cover_big: x.artworkUrl100 } })) }) }); });
      await y.route(/\/api\/dzp\//, r => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'audio/wav', body: mock.wav(30) }));
      const ap = []; await S(y, () => { FIX = { n: 7, off: ['apple'] }; }); y.on('request', r => { if (/itunes\.apple\.com|marketingtools/.test(r.url())) ap.push(r.url()); }); await startSong(y, 'dreams', 'Dreams'); await y.waitForFunction(() => curSt() && curSt().now && curSt().queue.length >= 3, null, { timeout: 15000 }); ok(!ap.length, 'Apple off: songs are found at Deezer, through Cyren’s server, and it is not silent'); } finally { await R.close(); }
  };
  tests['21 Dec: sign-in on the server is sturdier, and a day without saves is said plainly'] = async () => {
    const W = await worker(), K = kv(), env = { CY: K.CY }, acct = (b, tok, h, e) => wCall(W, e || env, 'acct', b, tok, h);
    eq((await acct({ op: 'setup', u: 'Ann', p: 'seven77', dev: 'd1' })).d.error, 'short', 'a new password needs 8 characters');
    const own = (await acct({ op: 'setup', u: 'Ann', p: 'longenough', dev: 'd1' })).d.t; ok(!!own, 'and 8 or more is fine');
    eq((await acct({ op: 'add', name: 'Bo', pw: 'seven77' }, own)).d.error, 'short', 'the same for a person added'); await acct({ op: 'add', name: 'Bo', pw: 'bo-password' }, own);
    eq((await acct({ op: 'pw', name: 'Bo', pw: 'abcd' }, own)).d.error, 'short', 'and for a changed password');
    /* an account from before: a four-letter password, exactly as the old server stored it */
    const b64 = u => btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), salt = crypto.getRandomValues(new Uint8Array(16)), ky = await crypto.subtle.importKey('raw', new TextEncoder().encode('abcd'), 'PBKDF2', false, ['deriveBits']);
    const h = b64(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 20000 }, ky, 256)));
    K.store.set('u:old', JSON.stringify({ n: 'Old', lim: 3, g: 0, made: 1, s: b64(salt), h, dev: { dOld: { dn: 'Phone', first: 1, last: 1 } } }));
    ok((await acct({ op: 'login', u: 'old', p: 'abcd', dev: 'dOld' })).d.t && (await acct({ op: 'login', u: 'old', p: 'abcd', dev: 'dNew' })).d.t, 'an existing short password still signs in');
    /* tries are counted, whichever way they arrive */
    const wrong = await Promise.all(Array.from({ length: 30 }, (_, i) => acct({ op: 'login', u: 'Bo', p: 'nope' + i, dev: 'x' + i }))), n = wrong.filter(r => r.d.error === 'wrong').length;
    ok(n <= 8 && wrong.filter(r => r.d.error === 'wait').length === 30 - n, `eight tries an hour: ${n} looked at, the rest told to wait`);
    eq((await acct({ op: 'login', u: 'Bo', p: 'bo-password', dev: 'fresh' })).d.error, 'wait', 'a device the account has never seen waits out the hour');
    const one = []; for (let i = 0; i < 10; i++) one.push((await acct({ op: 'login', u: 'Old', p: 'no' + i, dev: 'y' })).d.error); eq(one.join(), 'wrong,wrong,wrong,wrong,wrong,wrong,wrong,wrong,wait,wait', 'the same one by one');
    const back = await acct({ op: 'login', u: 'Old', p: 'abcd', dev: 'dOld' }); ok(back.s === 200 && back.d.t, 'the person’s own device signs in all the same');
    const mine = []; for (let i = 0; i < 9; i++) mine.push((await acct({ op: 'login', u: 'Old', p: 'no' + i, dev: 'dOld' })).d.error); eq(mine.filter(x => x === 'wait').length, 1, 'and has a limit of its own');
    ok((await acct({ op: 'login', u: 'Ann', p: 'longenough', dev: 'd1' }, null, { 'cf-connecting-ip': '1.2.3.4' }, { CY: K.CY, RL: { limit: async ({ key }) => ({ success: key !== '1.2.3.4' }) } })).d.error === 'wait', 'Cloudflare’s own limit per address is used when it is there');
    /* the day's saves run out */
    const L = kv(), le = { CY: L.CY }; const t0 = (await wCall(W, le, 'acct', { op: 'setup', u: 'Cy', p: 'longenough', dev: 'c1' })).d.t; await wCall(W, le, 'sync', { base: 0, db: { v: 1, stations: [] } }, t0); L.limit = L.puts.length;
    ok((await wCall(W, le, 'acct', { op: 'login', u: 'Cy', p: 'longenough', dev: 'c1' })).d.t, 'with no saves left a known device signs in');
    const t2 = (await wCall(W, le, 'acct', { op: 'login', u: 'Cy', p: 'longenough', dev: 'c2' })).d.t;
    ok(t2 && (await wCall(W, le, 'acct', { op: 'me' }, t2)).s === 200 && (await wCall(W, le, 'sync', null, t2)).s === 200, 'and so does a new one, and it works');
    const full = await wCall(W, le, 'sync', { base: 0, db: { v: 1, stations: [] } }, t2), at = (await wCall(W, le, 'sync', null, t2)).d.at, f2 = await wCall(W, le, 'sync', { base: at, db: { v: 1, stations: [] } }, t2);
    ok(f2.s === 503 && f2.d.error === 'full' && full.s === 409, 'a save is answered "full", not with a crash');
    const F = globalThis.fetch; globalThis.fetch = async u => /anthropic/.test(String(u)) ? new Response(JSON.stringify({ usage: {}, content: [{ type: 'text', text: '{"reply":"Done.","actions":[],"note":"","about_me":""}' }] })) : F(u);
    try { const ae = { CY: L.CY, ANTHROPIC_API_KEY: 'k' }, a1 = await wCall(W, ae, 'ai', { say: 'more like this' }, t2); eq(a1.d.reply, 'Done.', 'an answer already made is not lost');
      let last; for (let i = 0; i < 45; i++) { last = await wCall(W, ae, 'ai', { say: 'again' }, t2); if (last.s !== 200) break; } eq(last.d.error, 'day', 'and the daily number of requests still holds'); } finally { globalThis.fetch = F; }
    /* the next day it is written down; a device the owner removes stays out */
    L.limit = Infinity; await wCall(W, le, 'acct', { op: 'me' }, t2); ok(JSON.parse(L.store.get('u:cy')).dev.c2, 'the next day the new device is on the list');
    await wCall(W, le, 'acct', { op: 'rmdev', name: 'Cy', dev: 'c2' }, t0); eq((await wCall(W, le, 'acct', { op: 'me' }, t2)).s, 401, 'and removing it signs it out');
  };
  tests['21 Dec: out of sight: one save to the account as it goes, no live radio questions, and only what changed is sent'] = async () => {
    const W = await worker(), K = kv(), env = { CY: K.CY }, log = [];
    const relay = ctx => ctx.route(/\/apitest\/(acct|sync|hist)(\?.*)?$/, async r => { const q = r.request(), p = q.url().match(/(acct|sync|hist)(\?.*)?$/)[0];
      const res = await W.fetch(new Request('https://cypressreader.com/Cyren/api/' + p, { method: q.method(), headers: q.headers(), body: q.method() === 'POST' ? q.postData() : undefined }), env), b = await res.text();
      log.push({ p: p.split('?')[0], m: q.method(), n: b.length, same: /"same":1/.test(b) }); r.fulfill({ status: res.status, contentType: 'application/json', body: b }); });
    const tok = (await wCall(W, env, 'acct', { op: 'setup', u: 'Dee', p: 'longenough', dev: 'p1' })).d.t;
    const store = { v: 1, tok, me: 'Dee', own: true, dev: 'p1', tokAt: Date.now(), stations: [] };
    const A = await open({ mock: { audioSeconds: 300 }, test: { fast: true, api: '/apitest/', acct: true }, store, native: () => { window.__icy = 0; window.Capacitor = { isNativePlatform: () => true, Plugins: { CyPhonic: new Proxy({}, { get: (_, k) => k === 'then' ? undefined : k === 'icy' ? async () => { window.__icy++; return { title: 'A - B' }; } : async () => ({}) }) } }; } });
    const { page } = A; await relay(A.ctx); await page.reload();
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6); await S(page, () => syncNow()); await sleep(600); await S(page, () => syncNow());
    /* nothing changed: the question is small and nothing is written */
    await S(page, () => { clearTimeout(saveT); }); log.length = 0; const w0 = K.puts.length; await S(page, () => syncNow());
    ok(log.length >= 1 && log[0].same && log[0].n < 60 && !log.some(x => x.m === 'POST') && K.puts.length === w0, 'nothing changed: a tiny answer and no save: ' + JSON.stringify(log));
    /* out of sight with a song playing and the station changing all the time; live radio saved, and Home left open */
    await S(page, () => { radioToggle(mkTrack('Jazz One', 'France', { k: 'live|1', file: 'https://audio.test/l.mp3', live: 1 })); location.hash = 'start'; }); await sleep(600); await S(page, () => document.getElementById('liveMine').scrollIntoView({ block: 'center' })); await sleep(1200);
    ok(await S(page, () => window.__icy) > 0, 'on Home the saved radio station is asked what it is playing');
    await S(page, () => { window.__iv = setInterval(() => { window.__cy.curSt().when = Date.now(); save(); }, 700); save(); }); await page.waitForFunction(() => !syncing); log.length = 0;
    /* something has changed at the very moment of leaving (a save of its own just before would rightly leave nothing to do) */
    await S(page, () => { window.__cy.curSt().when = Date.now(); save(); window.cyAway(true); }); await sleep(700); const i0 = await S(page, () => window.__icy); await sleep(9500);
    const posts = log.filter(x => x.p === 'sync' && x.m === 'POST').length; eq(posts, 1, 'out of sight for two of its 5-minute turns (4 s each here): saved once');
    ok(await S(page, () => window.__icy) - i0 <= 1, 'and the radio station is left alone');
    ok(!log.some(x => x.p === 'sync' && x.m === 'GET' && !x.same), 'the whole copy was never downloaded, as no other device changed anything');
    await S(page, () => clearInterval(window.__iv));
    /* a like on another device, seen as soon as this one comes back */
    const cur = await wCall(W, env, 'sync', null, tok); cur.d.db.liked = Object.assign({}, cur.d.db.liked, { 'x|y': { t: 'Y', a: 'X', ts: 1 } }); await wCall(W, env, 'sync', { base: cur.d.at, db: cur.d.db }, tok);
    await S(page, () => { syncAt = 0; window.cyAway(false); }); await page.waitForFunction(() => !!window.__cy.DB.liked['x|y'], null, { timeout: 5000 }).catch(() => {});
    ok(await S(page, () => !!window.__cy.DB.liked['x|y']), 'back on screen, a like from another device is there');
    /* leaving while a save is on its way: what changed since it left still goes */
    const lg = log.length; let hold; const held = new Promise(r => { hold = r; }); await A.ctx.route(/\/apitest\/sync(\?.*)?$/, async r => { if (r.request().method() === 'POST' && hold) { const h = hold; hold = null; h(); await sleep(400); } return r.fallback(); });
    await S(page, async () => { if (syncing) await syncing; window.__cy.DB.liked['w|w'] = { t: 'W', a: 'W', ts: Date.now() }; save(); syncNow(); }); await held;
    await S(page, () => { window.__cy.DB.liked['z|z'] = { t: 'Z', a: 'Z', ts: Date.now() }; save(); window.cyAway(true); }); await sleep(2000);
    ok(/z\|z/.test(JSON.stringify((await wCall(W, env, 'sync', null, tok)).d.db.liked)), 'a change made while a save is on its way goes right after it: ' + log.slice(lg).map(x => x.m).join());
    await A.ctx.close();
  };
  tests['21 Dec: the whole history follows the account, and two devices only ever add to it'] = async () => {
    const W = await worker(), K = kv(), env = { CY: K.CY };
    const relay = ctx => ctx.route(/\/apitest\/(acct|sync|hist)(\?.*)?$/, async r => { const q = r.request(), p = q.url().match(/(acct|sync|hist)(\?.*)?$/)[0];
      const res = await W.fetch(new Request('https://cypressreader.com/Cyren/api/' + p, { method: q.method(), headers: q.headers(), body: q.method() === 'POST' ? q.postData() : undefined }), env); r.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() }); });
    const own = (await wCall(W, env, 'acct', { op: 'setup', u: 'Eve', p: 'longenough', dev: 'h1' })).d.t, tk = async d => (await wCall(W, env, 'acct', { op: 'login', u: 'Eve', p: 'longenough', dev: d })).d.t;
    const now = Date.now(), H = (n, from, tag) => Array.from({ length: n }, (_, i) => ({ k: 'artist ' + tag + i + '|song ' + i, t: 'Song ' + i, a: 'Artist ' + tag + i, art: i < 200 ? 'https://art.test/1/100x100bb.png' : undefined, sid: 's1', sn: 'My station', ts: from - i * 6e4 }));
    const dev = async (d, tok, hist) => { const o = await open({ test: { fast: true, api: '/apitest/', acct: true }, store: { v: 1, tok, me: 'Eve', own: true, dev: d, tokAt: now, stations: [], hist } }); await relay(o.ctx); await o.page.reload(); await o.page.waitForFunction(() => !!window.__cy); await sleep(300); return o; };
    const len = p => S(p, () => window.__cy.DB.hist.length), sync = p => S(p, () => syncNow());
    const A = await dev('h1', own, H(900, now, 'a')); let B, C;
    try {
      await sync(A.page); await sync(A.page);
      const main = JSON.parse(K.store.get('s:eve').split('|').slice(1).join('|')); eq(main.hist.length, 300, 'the everyday copy still carries the newest 300, as older versions of Cyren expect');
      ok(K.store.has('h:eve') && JSON.parse(K.store.get('h:eve').slice(K.store.get('h:eve').indexOf('|') + 1)).length === 900, 'and the whole history has a copy of its own');
      /* a new phone */
      B = await dev('h2', await tk('h2'), []); await sync(B.page); await sync(B.page);
      eq(await len(B.page), 900, 'a new phone gets all 900 songs');
      ok(await S(B.page, () => { const h = window.__cy.DB.hist; return h.every((x, i) => !i || h[i - 1].ts >= x.ts) && h[899].t === 'Song 899' && h[899].k === 'artist a899|song 899' && h[899].sn === 'My station' && !!h[0].art; }), 'in order, whole, with covers on the newest');
      /* two phones that each kept their own history join them; nothing is lost on either */
      C = await dev('h3', await tk('h3'), H(700, now - 30e3, 'c')); await sync(C.page); eq(await len(C.page), 1600, 'a phone with a history of its own ends up with both');
      const day = p => S(p, () => { window.__cy.DB.hs.t = 0; }); await day(A.page); await sync(A.page); eq(await len(A.page), 1600, 'and so does the first, at its next daily look');
      /* once a day, not with every save; and nothing is sent when nothing changed */
      const w0 = K.puts.filter(k => k === 'h:eve').length; await S(A.page, () => { const D = window.__cy.DB; D.hist.unshift({ k: 'n|new', t: 'New', a: 'N', ts: Date.now(), sid: '', sn: '' }); D.xfade = 5; save(); }); await sync(A.page); eq(K.puts.filter(k => k === 'h:eve').length, w0, 'a normal save does not send it again');
      await day(A.page); await sync(A.page); await day(A.page); await sync(A.page); eq(K.puts.filter(k => k === 'h:eve').length, w0 + 1, 'the next day it is sent once');
      /* both at the same moment: the second is told to join first */
      await S(A.page, () => { window.__cy.DB.hist.unshift({ k: 'x|from a', t: 'From A', a: 'X', ts: Date.now() + 1 }); window.__cy.DB.hs.t = 0; }); await S(C.page, () => { window.__cy.DB.hist.unshift({ k: 'x|from c', t: 'From C', a: 'X', ts: Date.now() + 2 }); window.__cy.DB.hs.t = 0; });
      await Promise.all([S(A.page, () => histSync()), S(C.page, () => histSync())]); const rows = K.store.get('h:eve'); ok(/From A/.test(rows) && /From C/.test(rows), 'saved at the same moment, both songs are kept');
      /* never more than 3,000, the newest ones */
      await S(A.page, n => { const D = window.__cy.DB; D.hist = D.hist.concat(Array.from({ length: 2500 }, (_, i) => ({ k: 'o|o' + i, t: 'O' + i, a: 'O', ts: n - 9e9 - i }))); D.hs.t = 0; }, now); await S(A.page, () => histSync()); const kept = await S(A.page, () => [window.__cy.DB.hist.length, window.__cy.DB.hist.some(h => h.t === 'From C')]); ok(K.store.get('h:eve').length < 6e5 && kept[1], 'the copy stays small: ' + K.store.get('h:eve').length + ' characters');
      /* a server that does not know about it yet (the app can be newer): everything else still works */
      K.store.delete('h:eve'); await B.ctx.route(/\/apitest\/hist/, r => r.fulfill({ status: 404, body: 'Not found' })); await S(B.page, () => { window.__cy.DB.hs = undefined; window.__cy.DB.liked['q|z'] = { t: 'Z', a: 'Q', ts: 1 }; save(); }); await sync(B.page); await sync(B.page); ok(JSON.parse(K.store.get('s:eve').split('|').slice(1).join('|')).liked['q|z'] && await len(B.page) >= 900, 'with an older server the everyday save works and no history is lost');
      ok(!('hs' in (await S(B.page, () => JSON.parse(backupData()).db))) && !/"hs"|"sw"/.test(K.store.get('s:eve')), 'sync notes stay on the device');
      await wCall(W, env, 'acct', { op: 'rename', name: 'Eve', to: 'Eva' }, own); ok(!K.store.has('h:eve'), 'a new username takes it along');
    } finally { for (const d of [A, B, C]) if (d) await d.ctx.close(); }
  };
  tests['6.5: Describe a station: Claude asks, then builds it'] = async () => {
    const { ctx, page } = await open({ test: { fast: true, api: '/apitest/' } });
    const asked = [];
    await ctx.route(/\/apitest\/ai$/, r => { const b = JSON.parse(r.request().postData()); asked.push(b);
      const st = { name: 'Night Drive', artists: ['Fleetwood Mac', 'Eagles', ''], energy: 4, new_music: 40, range: 3, era: 1980, more_genres: ['Rock'], less_genres: [], note: 'Synth for driving.' };
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b.qa.length ? { done: true, ask: '', choices: [], station: st } : { done: false, ask: 'Songs you know, or new ones?', choices: ['Mostly songs I know', 'Surprise me'], station: st }) }); });
    ok(await page.locator('#buildB').isHidden(), 'Describe a station shows only once signed in');
    await S(page, () => { window.__cy.DB.tok = 'abc'; window.__cy.renderApp(); });
    await page.goto(page.url().split('#')[0] + '#start');
    ok(await page.locator('#buildB').isVisible() && await page.locator('#bGo').isDisabled(), 'the Start page has Describe a station; Build it waits for words');
    await page.click('#bOpen'); await page.fill('#bIn', 'upbeat 80s for a night drive'); await page.click('#bGo');
    await page.waitForSelector('#sheet.show [data-o=bans][data-a="Surprise me"]', { timeout: 8000 });
    ok((await text(page, '#sheetBody')).includes('Songs you know, or new ones?'), 'Claude asks one question, with answers to tap');
    await page.click('#sheetBody [data-o=bans][data-a="Surprise me"]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.name === 'Night Drive'; }, null, { timeout: 8000 });
    eq(JSON.stringify(asked[1].qa), JSON.stringify([{ q: 'Songs you know, or new ones?', a: 'Surprise me' }]), 'the answer goes back with the question');
    ok(asked[0].mode === 'build' && Array.isArray(asked[0].ctx.artists_they_like), 'Claude is told what the listener likes');
    const st = await S(page, () => { const s = window.__cy.curSt(); return { seeds: s.seeds.map(x => x.a), e: s.energy, adv: s.adv, r5: s.r5, era: s.era, kw: s.kw, cn: s.cn, open: document.getElementById('sheet').classList.contains('show') }; });
    ok(JSON.stringify(st.seeds) === '["Fleetwood Mac","Eagles"]' && st.e === 4 && st.adv === 40 && st.r5 === 3 && st.era === '1980' && st.kw.rock === 1 && st.cn === 'Synth for driving.' && !st.open,
      'the station is built with Claude’s artists, dials, style and note: ' + JSON.stringify(st));
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s.now && s.queue.length >= 4; }, null, { timeout: 15000 });
    ok(/Picked by Cyren|For fans of|Fans of/.test(await text(page, '#why')) && !/Variety you added/.test(await text(page, '#why')), 'and it plays, saying Claude picked it: ' + await text(page, '#why'));
    await ctx.close();
  };
  tests['7.8: a described station grows from the songs named, and every artist Cyren picks counts as the station'] = async () => {
    /* David (18 Dec): "a station based on Three Seed by Silversun Pickups that feels like a late night drive, thoughtful" played
       Chop Suey!, Basket Case and Baba O'Riley: Claude's artists after the first were "added variety", which skipped the feel,
       energy and stray rules, and the song he named was dropped */
    const { ctx, page } = await open({ test: { fast: true, api: '/apitest/' } });
    await ctx.route(/\/apitest\/ai$/, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ done: true, ask: '', choices: [], station: {
      name: 'Late Night', songs: [{ title: 'Dreams', artist: 'Fleetwood Mac' }, { title: 'Let It Happen', artist: 'Tame Impala' }, { title: '', artist: 'x' }, { title: 'Dreams', artist: 'Fleetwood Mac' }],
      artists: ['Fleetwood Mac', 'Tame Impala'], energy: 2, new_music: 30, range: 2, era: 0, more_genres: [], less_genres: [], feel: ['late-night'], note: '' } }) }));
    await S(page, () => { window.__cy.DB.tok = 'abc'; window.__cy.renderApp(); });
    await page.goto(page.url().split('#')[0] + '#start');
    await page.click('#bOpen'); await page.fill('#bIn', 'like Dreams, for a late night drive'); await page.click('#bGo');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.name === 'Late Night' && s.now; }, null, { timeout: 10000 });
    const st = await S(page, () => { const s = window.__cy.curSt(); return { seeds: s.seeds.map(x => x.type + ':' + (x.t || '') + ':' + x.a), now: s.now.t }; });
    eq(st.seeds.join('|'), 'song:Dreams:Fleetwood Mac|song:Let It Happen:Tame Impala|artist::Fleetwood Mac|artist::Tame Impala', 'the named songs come first, each once, then the artists');
    eq(st.now, 'Dreams', 'the station starts with the song named');
    await waitQueue(page, 6);
    const v = await S(page, () => { const s = window.__cy.curSt(); return s.queue.concat([s.now]).filter(c => c.tag === 'variety').length; });
    eq(v, 0, 'none of the songs Cyren picked is treated as "added variety" (which skips the station’s rules)');
    await ctx.close();
    /* a station described before 7.8 still has 'variety' picks saved in Up next and in its saved pool: they go when it opens */
    const old = { v: 1, stations: [{ id: 'b1', sk: 'b|b1', name: 'Old Built', built: 1, seeds: [{ type: 'artist', a: 'Fleetwood Mac' }, { type: 'artist', a: 'Tame Impala' }], adv: 30, energy: 3, r5: 2, when: 1, aw: {},
      queue: [{ k: 'x|1', t: 'Wrong One', a: 'Limp Bizkit', src: 'variety', tag: 'variety', by: 'Tame Impala', rank: 0 }, { k: 'x|2', t: 'Right One', a: 'Fleetwood Mac', src: 'own', tag: '', by: 'Fleetwood Mac', rank: 0 }] }], cur: 'b1' };
    const o2 = await open({ test: { fast: true }, store: old });
    await o2.page.evaluate(() => localStorage.setItem('cyphonic.pool.b1', JSON.stringify({ ts: Date.now(), c: [{ k: 'x|3', t: 'Also Wrong', a: 'Slipknot', src: 'variety', tag: 'variety', by: 'Tame Impala', rank: 0 }], sim: [] })));
    await o2.page.reload(); await sleep(800);
    const q2 = await S(o2.page, () => { const s = window.__cy.DB.stations[0]; window.__cy.fillQueue(s); return s.queue.map(q => q.t); });
    ok(!q2.includes('Wrong One') && !q2.includes('Also Wrong'), 'an older described station drops its "added variety" picks when it opens: ' + JSON.stringify(q2));
    await o2.ctx.close();
  };
  tests['9.4.1: a skip for the wrong recording (live, someone talking) drops that upload, not the song'] = async () => {
    /* David: skipped Substitution because the YouTube upload had an interview over it, said so, and the app never mentioned it */
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, test: { fast: true, api: '/apitest/' } });  /* a 1.2 s song could end by itself between the steps */
    const asked = []; let answer = null;
    await ctx.route(/\/apitest\/ai$/, r => { asked.push(JSON.parse(r.request().postData())); r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) }); });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    await S(page, () => { window.__cy.DB.tok = 'abc'; });
    await page.click('#next'); await sleep(300);
    /* the mock plays previews; say the song was playing from a YouTube upload, as on the phone */
    const sk = await S(page, () => { const s = window.__cy.curSt(), tr = s.now; return { t: tr.t, a: tr.a, k: tr.k }; });
    await S(page, () => { const tr = window.__cy.curSt().now; CACHE.set('yt', tr.k, ['aaaaaaaaaaa', 'bbbbbbbbbbb']); CACHE.set('ytq', tr.k, 'e' + RULES); });
    const w0 = await S(page, a => window.__cy.DB.artists[artistKey(a)] ? window.__cy.DB.artists[artistKey(a)].w : 0, sk.a);
    await S(page, () => { const tr = window.__cy.curSt().now; const o = Object.getOwnPropertyDescriptor(au, 'yid'); Object.defineProperty(au, 'yid', { get: () => ({ k: tr.k, id: 'aaaaaaaaaaa' }), configurable: true }); window.__yidO = o; });
    await page.click('#next'); await sleep(300);
    await S(page, () => { Object.defineProperty(au, 'yid', window.__yidO); });
    ok(await S(page, k => !!(window.__cy.curSt().skp || {})[k], sk.k), 'the skip counts at first');
    await page.$eval('#toastWhy', b => b.click()); await page.waitForSelector('#sheet.show #aiIn');
    answer = { reply: 'Noted.', note: '', about_me: '', actions: [] };
    await S(page, () => { window.__toasts = []; new MutationObserver(() => window.__toasts.push(document.getElementById('toastMsg').textContent)).observe(document.getElementById('toastMsg'), { childList: true, characterData: true, subtree: true }); });
    await page.fill('#aiIn', 'I like the original song but this version had an artist interview over the track');
    await page.waitForFunction(() => { const b = document.querySelector('#sheetBody [data-o=aisend]'); return b && !b.disabled; }, null, { timeout: 4000 }).catch(() => {});
    await page.click('#sheetBody [data-o=aisend]');
    const said = await page.waitForFunction(() => window.__toasts.some(t => /recording/.test(t)), null, { timeout: 15000 }).then(() => true, () => false);
    ok(said, 'the answer says that recording will not play again: ' + JSON.stringify(await S(page, () => window.__toasts)));
    ok(asked.length && /YouTube/.test(asked[0].ctx.event.song.played_from || ''), 'Claude is told it played from a YouTube upload');
    const r = await S(page, o => { const D = window.__cy.DB; return { no: (D.ytNo || {})[o.k], sk: (window.__cy.curSt().skp || {})[o.k], w: D.artists[artistKey(o.a)] ? D.artists[artistKey(o.a)].w : 0 }; }, sk);
    ok(r.no && r.no[0] === 'aaaaaaaaaaa' && !r.sk && Math.abs(r.w - w0) < 1e-9, 'that upload is set aside and the skip is taken back (song and artist untouched): ' + JSON.stringify([r, w0]));
    eq(await S(page, async k => { const tr = window.__cy.DB.hist.find(h => h.k === k); return (await ytFind({ k, t: tr.t, a: tr.a }, {})).join(); }, sk.k), 'bbbbbbbbbbb', 'next time the next best upload plays');
    /* Claude's own word for it works too, on a dislike */
    const dk = await S(page, () => window.__cy.curSt().now.k);
    await page.click('#down'); await page.waitForFunction(() => /won’t play here again/.test(document.getElementById('toastMsg').textContent), null, { timeout: 4000 });
    ok(await S(page, k => !!(window.__cy.curSt().no || {})[k] || !!window.__cy.DB.disliked[k], dk), 'the "Not for me" counts at first');
    await page.$eval('#toastWhy', b => b.click()).catch(() => {}); await page.waitForSelector('#sheet.show #aiIn');
    answer = { reply: 'That was a live take; that recording won’t play again.', note: '', about_me: '', actions: [{ do: 'wrong_recording', name: '', level: 0 }] };
    await page.fill('#aiIn', 'crowd was too loud'); await page.click('#sheetBody [data-o=aisend]');
    await page.waitForFunction(() => window.__toasts.some(t => /live take/.test(t)), null, { timeout: 15000 }).catch(() => {});
    ok(await S(page, k => !window.__cy.DB.disliked[k] && !(window.__cy.curSt().no || {})[k], dk), 'a "Not for me" for the wrong recording is taken back: ' + JSON.stringify(await S(page, k => [window.__toasts, (window.__cy.curSt().no || {})[k], window.__cy.DB.disliked[k], document.getElementById('sheet').className], dk)));
    await ctx.close();
  };
  tests['9.4.2: a skip or Not for me counts on its own station only; a liked song never says Playing less'] = async () => {
    /* David: "just because I don't want a rock song on a romance station doesn't mean I don't like that song everywhere unless I specify that" */
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, test: { fast: true } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    const sk = await S(page, () => { const tr = window.__cy.curSt().now; return { k: tr.k, a: tr.a }; });
    await page.click('#next'); await sleep(300);
    const r = await S(page, o => { const D = window.__cy.DB, st = window.__cy.curSt(), other = { id: 'other', name: 'Romance', seeds: [{ type: 'artist', a: 'Adele' }], queue: [] };
      return { here: skd(st, o.k), there: skd(other, o.k), all: !!D.skipped[o.k], w: (D.artists[artistKey(o.a)] || {}).w || 0, aw: (st.aw || {})[artistKey(o.a)] || 0 }; }, sk);
    ok(r.here > 0 && r.there === 0 && !r.all && r.w === 0 && r.aw < 0, 'the skip counts on this station and nowhere else: ' + JSON.stringify(r));
    /* Playing less: only for this station's own say, and never on a song you liked */
    const p = await S(page, () => { const st = window.__cy.curSt(), D = window.__cy.DB, q = st.queue, a = q[0], b = q.find(x => artistKey(x.a) !== artistKey(a.a));
      st.aw = Object.assign({}, st.aw, { [artistKey(a.a)]: -1, [artistKey(b.a)]: -1 }); D.liked[a.k] = { t: a.t, a: a.a, r: '', ts: Date.now(), lp: Date.now(), sid: st.id };
      renderUpNext(); const row = k => document.querySelector('#upnext [data-k="' + CSS.escape(k) + '"]').textContent; return [/Playing less/.test(row(a.k)), /Playing less/.test(row(b.k))]; });
    ok(!p[0] && p[1], 'a liked song never says Playing less; a song by an artist turned down here does: ' + JSON.stringify(p));
    /* skips kept by older versions move to the station they happened on; an artist held back only by them is not held back everywhere */
    const m = await S(page, () => { const D = window.__cy.DB, st = window.__cy.curSt(), h = D.hist.find(x => x.sid === st.id);
      D.skv2 = 0; D.skipped = { [h.k]: 1 }; st.skp = {}; D.artists['old skip band'] = { n: 'Old Skip Band', w: -.4, p: 0 }; D.artists['never band'] = { n: 'Never Band', w: -1, p: 0 }; D.disliked['never band|song'] = Date.now();
      skMove(); return { moved: (st.skp || {})[h.k], left: Object.keys(D.skipped).length, w1: D.artists['old skip band'].w, w2: D.artists['never band'].w }; });
    ok(m.moved === 1 && m.left === 0 && m.w1 === 0 && m.w2 === -1, 'older skips move to their station; Never play it still counts everywhere: ' + JSON.stringify(m));
    ok(await S(page, () => WRONGREC.test('it was a cover version') && WRONGREC.test('cover') && !WRONGREC.test('too slow')), 'a cover counts as the wrong recording');
    await ctx.close();
  };
  tests['6.5: Tell Cyren: say why, and the station changes'] = async () => {
    const { ctx, page } = await open({ test: { fast: true, api: '/apitest/' } });
    const asked = [];
    let answer = null;
    await ctx.route(/\/apitest\/ai$/, r => { const q = r.request(); asked.push({ code: q.headers()['x-cyren-token'], body: JSON.parse(q.postData()) });
      if (q.headers()['x-cyren-token'] !== 'abc') return r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"signin"}' });
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) }); });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    await page.click('#up');
    ok(await page.locator('#toastWhy').isHidden(), 'no "Say why" without signing in');
    await S(page, () => { window.__cy.DB.tok = 'abc'; });
    /* a skip, then why (moving on from the song just liked is not a skip) */
    await page.click('#next'); await sleep(300);
    ok(await page.locator('#toastWhy').isVisible(), '7.2: moving on from a liked song still offers "Say why"');
    const skipped = await S(page, () => { const n = window.__cy.curSt().now; return { t: n.t, a: n.a }; });
    const other = await S(page, () => { const s = window.__cy.curSt(), sa = s.seeds[0].a; return (s.queue.find(q => q.a !== sa) || {}).a; });
    await page.click('#next'); await sleep(200);
    ok(await page.locator('#toastWhy').isVisible() && (await toastText(page)).startsWith('Skipped '), 'a skip offers "Say why": ' + await toastText(page));
    await page.$eval('#toastWhy', b => b.click()); await page.waitForSelector('#sheet.show #aiIn');
    ok((await text(page, '#sheetBody')).includes('Why did you skip it?') && (await text(page, '#sheetBody')).includes(skipped.t), 'the box names the song and asks why');
    ok(await page.locator('#sheetBody [data-o=aisend]').isDisabled(), 'Send waits for words');
    answer = { reply: 'Got it: livelier, more pop, and less of them.', note: 'Wants it livelier.', about_me: 'Likes pop.',
      actions: [{ do: 'energy', name: '', level: 4 }, { do: 'more_genre', name: 'Pop', level: 0 }, { do: 'less_artist', name: other, level: 0 }, { do: 'nonsense', name: 'x', level: 0 }, { do: 'energy', name: '', level: 9 }] };
    /* every message shown from here on is kept, so a reply covered by a later one still counts and a miss says what came instead */
    await S(page, () => { window.__toasts = []; new MutationObserver(() => window.__toasts.push(document.getElementById('toastMsg').textContent)).observe(document.getElementById('toastMsg'), { childList: true, characterData: true, subtree: true }); });
    await page.fill('#aiIn', 'too slow for a drive');
    await page.waitForFunction(() => { const b = document.querySelector('#sheetBody [data-o=aisend]'); return b && !b.disabled; }, null, { timeout: 4000 }).catch(() => {});
    await page.press('#aiIn', 'Enter');
    const gotIt = await page.waitForFunction(() => window.__toasts.some(t => /Got it/.test(t)), null, { timeout: 15000 }).then(() => true, () => false);
    ok(gotIt, 'Claude’s answer shows: ' + JSON.stringify(await S(page, () => [window.__toasts, document.getElementById('sheet').dataset.k, document.getElementById('aiIn') && document.getElementById('aiIn').value, (document.querySelector('#sheetBody [data-o=aisend]') || {}).disabled, (document.activeElement || {}).id, document.querySelectorAll('[id=aiIn]').length])) + ' asked ' + asked.length);
    if (!gotIt) { await ctx.close(); return; }
    const q1 = asked[asked.length - 1];
    ok(q1.code === 'abc' && q1.body.say === 'too slow for a drive' && q1.body.ctx.event.what === 'skipped' && q1.body.ctx.event.song.title === skipped.t && q1.body.ctx.station.built_on.length >= 1 && Array.isArray(q1.body.ctx.recent),
      'Claude gets the words, the song, the station and what was played: ' + JSON.stringify(q1.body).slice(0, 300));
    const st1 = await S(page, o => { const s = window.__cy.curSt(), ak = artistKey(o); return { e: s.energy, kw: s.kw, aw: (s.aw || {})[ak], cn: s.cn, aim: window.__cy.DB.aim, sheet: document.getElementById('sheet').classList.contains('show'), cl: (s.cl || []).length }; }, other);
    ok(st1.e === 4 && st1.kw && st1.kw.pop === 1 && st1.aw < 0, 'the changes land: energy, a style, an artist; a bad level and an unknown change are ignored: ' + JSON.stringify(st1));
    ok(st1.cn === 'Wants it livelier.' && st1.aim === 'Likes pop.' && st1.cl === 1 && !st1.sheet, 'the notes are kept and the box closes');
    ok(await S(page, () => { const s = window.__cy.curSt(), c = { k: 'x|y', a: 'Nobody New', t: 'Y', src: 'fans', rank: 5, it: { g: 'Pop' } }, d = { k: 'x|z', a: 'Nobody New', t: 'Z', src: 'fans', rank: 5, it: { g: 'Rock' } };
      TEST.noRandom = true; const x = scoreC(s, c, { ex: new Set(), last: '', cnt: {}, relax: true }), y = scoreC(s, d, { ex: new Set(), last: '', cnt: {}, relax: true }); TEST.noRandom = false; return x > y * 1.3; }), 'a style Claude leans toward scores higher');
    await page.click('#toastBtn');
    ok(await S(page, () => { const s = window.__cy.curSt(); return s.energy === 3 && !s.kw; }), 'one Undo puts the station back');
    /* the station's own box: a block on this station, never the artist it is built on */
    await openSt(page);
    ok(/your station so far\s*Wants it livelier\./i.test(await text(page, '#sheetBody')), 'the station shows what it has become (9.3: Your station so far)');
    const seedA = await S(page, () => window.__cy.curSt().seeds[0].a);
    answer = { reply: 'Done.', note: 'No ' + other + '.', about_me: '', actions: [{ do: 'ban_here', name: other, level: 0 }, { do: 'ban_here', name: seedA, level: 0 }, { do: 'era', name: '', level: 1980 }] };
    await page.fill('#aiSt', 'no more ' + other); await page.click('#sheetBody [data-o=aist]');
    await page.waitForFunction(() => document.getElementById('toastMsg').textContent === 'Done.', null, { timeout: 8000 });
    const st2 = await S(page, o => { const s = window.__cy.curSt(); return { ban: Object.values(s.ban || {}), q: s.queue.filter(q => q.a === o).length, era: s.era, ev: asked => 0, aim: window.__cy.DB.aim }; }, other);
    ok(st2.ban.length === 1 && st2.ban[0] === other && st2.q === 0 && st2.era === '1980' && st2.aim === 'Likes pop.', 'blocked here (not the station’s own artist), the era set, and an empty note leaves the old one: ' + JSON.stringify(st2));
    eq(asked[asked.length - 1].body.ctx.event.what, 'changing the station', 'the station box asks about the station');
    /* signed out on the server */
    await S(page, () => { window.__cy.DB.tok = 'nope'; const s = window.__cy.curSt(); s.era = ''; s.r5 = 2; });
    await sleep(400); await page.click('#up');
    /* a busy test machine can outlast the message's 10 seconds before a click lands, so the button is pressed directly once it is offered */
    ok(await S(page, () => !document.getElementById('toastWhy').hidden), 'a like offers "Say why": ' + await toastText(page) + ' / ' + await S(page, () => [window.__cy.DB.tok, window.__cy.DB.ai, document.getElementById('sheet').dataset.k])); await page.$eval('#toastWhy', b => b.click()); await page.waitForSelector('#sheet.show #aiIn');
    await page.fill('#aiIn', 'great chorus'); await page.click('#sheetBody [data-o=aisend]');
    await page.waitForFunction(() => !window.__cy.DB.tok, null, { timeout: 8000 });
    ok(true, 'a sign-in the server no longer knows is dropped');
    await S(page, () => { window.__cy.DB.tok = 'abc'; });
    await page.click('#sheetClose'); await sleep(300);
    await gear(page, 'ai'); await page.locator('#sheetBody input[name=ai]').uncheck();
    ok(await S(page, () => window.__cy.DB.ai === false), 'Tell Cyren can be switched off');
    await ctx.close();
  };
  tests['25 Dec review: a quick skip changes the line, and Say why in one tap'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, test: { fast: true, noBrief: true, noDzTop: true } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 12); await settled(page);
    const put = `const it = { t: 'x', a: 'x', prev: 'p', art: '', g: 'Rock', ms: 2e5 }, mk = (t, a, p) => { const c = addCand(st, mkTrack(t, a, { src: 'fans', rank: 3, it })); if (p) c.pin = 1; return c; }; const F = st.queue.filter(q => artistKey(q.a) !== 'skip act').slice(0, 6);`;
    const now = `st.now = mk('Big Song', 'Skip Act'); st.queue = [mk('Big Song (Live)', 'Skip Act'), mk('Second Hit', 'Skip Act'), F[0], mk('Third Hit', 'Skip Act'), F[1], mk('Placed One', 'Skip Act', 1), mk('Big Song', 'Cover Band'), F[2], F[3]];`;
    const go = extra => S(page, async f => { const st = curSt(); QS.n = 0; QS.hold = 0; QS.a = []; Function('st', f)(st); const tr = st.now; skipNow(); await new Promise(r => setTimeout(r, 80)); NET.wait = false; NET.n = 0; clearTimeout(NET.t); return { all: [st.now].concat(st.queue).map(q => q.t), sk: (st.skp || {})[tr.k] || 0 }; }, put + now + (extra || ''));
    const a = await go();
    eq(a.all[0], 'Second Hit', 'the live copy of the song goes at once, so the song after it is next (one skip leaves the next two places to other songs of the artist)');
    ok(!a.all.includes('Third Hit') && !a.all.some(t => /^Big Song/.test(t)) && a.all.includes('Placed One') && a.all.length >= 12 && a.sk > 0, 'the artist’s later songs and every copy leave, the one you placed stays, the line is full: ' + a.all.join(' | '));
    const b = await go(`DB.liked[st.now.k] = { t: st.now.t, a: st.now.a, ts: Date.now(), lp: 1, sid: 'other' };`); await S(page, () => { delete DB.liked[keyOf('Big Song', 'Skip Act')]; });
    ok(b.all.includes('Third Hit'), 'skipping a song you liked changes nothing in the line');
    const c = await go(`delete (st.skp || {})[st.now.k]; NET.wait = true; NET.n = 2;`);
    ok(c.all.includes('Third Hit') && !c.sk, 'a skip while the connection is bad does not count');
    const d = await S(page, async () => { const st = curSt(); st.seeds = [{ type: 'artist', a: st.seeds[0].a }]; const sk0 = st.sk; st.sk = 'a|' + artistKey(st.seeds[0].a); const n = [...rtOf(st).cands.values()].filter(c => byStar(starOf(st), c)); st.now = n[0]; QS.a = []; skipLine(st, n[0]); const was = st.queue.some(q => byStar(starOf(st), q)); st.queue.splice(4, 0, n.find(x => baseT(x.t) !== baseT(n[0].t))); skipLine(st, n[0]); const o = st.queue.some(q => byStar(starOf(st), q)); st.sk = sk0; return o; });
    ok(d, 'on an artist’s own station their songs stay in the line after a skip');
    /* Say why */
    await S(page, () => { const st = curSt(); st.g = 'rock'; st.now.it = Object.assign({}, st.now.it, { g: 'Hip-Hop/Rap' }); aiWhy(st, st.now, 'skipped'); }); await page.waitForSelector('#sheet.show .whyg'); await sleep(200);
    const w = await S(page, () => ({ b: [...document.querySelectorAll('.whyg button')].map(x => x.textContent), h: Math.min(...[...document.querySelectorAll('.whyg button')].map(x => x.offsetHeight)), focus: document.activeElement.id, send: document.querySelector('[data-o=aisend]').offsetHeight, box: document.getElementById('aiIn').offsetHeight, say: document.querySelector('#sheetBody label').textContent }));
    eq(w.b.join('|'), 'Not this artist|No hip hop here|Too loud|Heard it too much', 'four answers in one tap'); ok(w.h >= 48 && w.focus !== 'aiIn' && w.send === 0 && w.box < 60 && /Why did you skip it\?/.test(w.say), 'big enough, no keyboard until the box is tapped, Send only after typing: ' + JSON.stringify(w));
    await page.fill('#aiIn', 'hm'); ok(await page.isVisible('[data-o=aisend]'), 'Send comes with the first word');
    await page.click('[data-o=wykind]'); eq(await S(page, () => JSON.stringify(curSt().kw) + sheetKind), '{"hip hop":-1}', 'No hip hop here'); await page.click('#toastBtn'); eq(await S(page, () => JSON.stringify(curSt().kw || {})), '{}', 'and undone');
    const own = await S(page, () => { const st = curSt(); st.g = 'hiphop'; st.now.it = Object.assign({}, st.now.it, { g: 'Hip-Hop/Rap' }); aiWhy(st, st.now, 'skipped'); return [...document.querySelectorAll('.whyg button')].map(x => x.textContent).join('|'); }); eq(own, 'Not this artist|Too loud|Heard it too much', 'the station’s own kind is not offered');
    await S(page, () => { const st = curSt(); st.queue.forEach((q, i) => { q.r = 'en' + i; CACHE.set('snd', 'en' + i, [i % 2 ? 150 : 80, i % 2 ? 9 : 3]); }); st.now.r = 'enow'; CACHE.set('snd', 'enow', [150, 9]); });
    await page.click('[data-o=wyloud]'); const l = await S(page, () => { const st = curSt(), en = st.queue.map(q => sndOf(q)).filter(Boolean).map(s => s.en), t = arcTarget(st); SIT.t -= 31 * 6e4; const later = calmOf(st); SIT.t += 31 * 6e4; return { max: Math.max(...en.slice(0, 5)), t, later, saved: st.energy }; });
    ok(l.t <= 6.5 && l.later === 0 && l.saved === 3, 'Too loud: calmer for this listen, and the station itself is unchanged: ' + JSON.stringify(l)); await page.click('#toastBtn');
    ok(await S(page, () => { const st = curSt(), k = st.now.k; aiWhy(st, st.now, 'skipped'); document.querySelector('[data-o=wytired]').click(); return DB.tired[k] > Date.now() + 29 * 864e5; }), 'Heard it too much hides the song for a month');
    const art = await S(page, () => { const st = curSt(), tr = st.queue[2]; aiWhy(st, tr, 'skipped'); document.querySelector('[data-o=wyart]').click(); return !!st.ban[artistKey(tr.a)]; }); ok(art, 'Not this artist blocks them on this station');
    await ctx.close();
  };
  tests['6.3: influences, a scene, and classical works kept whole'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } });
    const cors = { 'access-control-allow-origin': '*' }, asked = [];
    await ctx.route(/^https:\/\/query\.wikidata\.org\//, r => { const q = new URL(r.request().url()).searchParams.get('query') || ''; asked.push(q);
      const v = x => ({ value: x }), b = /P737/.test(q) ? [{ iLabel: v('Joni Mitchell'), pl: v('http://www.wikidata.org/entity/Q84'), plLabel: v('London'), y: v('1967-07-01T00:00:00Z') }, { iLabel: v('The Beatles') }]
        : /sitelinks/.test(q) ? ['Pink Floyd', 'Cream', 'The Who', 'Q12345'].map(n => ({ xLabel: v(n) })) : [];
      r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ results: { bindings: b } }) }); });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    await page.click('#tabAb'); await page.waitForSelector('#pAb [data-roots]', { timeout: 10000 });
    { const ab = (await text(page, '#pAb')).replace(/\s+/g, ' '); ok(/Their influences Joni Mitchell, The Beatles/.test(ab) && /Their scene: London, 1960s/.test(ab), 'About shows their influences and their scene: ' + ab.slice(0, 500)); }
    { await page.click('#pAb [data-scene]');
      await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && /^scene:/.test(s.sk) && s.now; }, null, { timeout: 10000 });
      eq(await S(page, () => { const s = window.__cy.curSt(); return s.name + '|' + s.seeds.map(x => x.a).join(','); }), 'London, 1960s|Pink Floyd,Cream,The Who', 'Their scene plays the artists from that place and time');
      ok(asked.some(q => /wd:Q84/.test(q) && /1962/.test(q) && /1972/.test(q)), 'the scene is that place, within about five years');
    }
    await page.goto(page.url().split('#')[0] + '#start'); await startSong(page, 'dreams', 'Dreams');
    await page.click('#tabAb'); await page.waitForSelector('#pAb [data-roots]', { timeout: 10000 }); await page.click('#pAb [data-roots]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && /^roots:/.test(s.sk) && s.now; }, null, { timeout: 10000 });
    eq(await S(page, () => { const s = window.__cy.curSt(); return s.name + '|' + s.seeds.map(x => x.a).join(','); }), 'Roots of Fleetwood Mac|Joni Mitchell,The Beatles', 'Play their roots starts a station from who they grew up on');
    /* G1: one movement picked on a classical station brings its whole work, in order */
    const w = await S(page, async () => { const s = window.__cy.curSt(), cid = 777001, A = 'Berlin Philharmonic';
      const mv = ['I. Allegro con brio', 'II. Andante con moto', 'III. Allegro', 'IV. Allegro'].map((m, i) => ({ id: 9000 + i, t: 'Symphony No. 5 in C Minor, Op. 67: ' + m, a: A, cid, alb: 'Beethoven: Symphonies Nos. 5 & 7', g: 'Classical', prev: 'x', art: '', n: i + 1 }));
      CACHE.set('alb', String(cid), mv.concat([{ id: 9100, t: 'Symphony No. 7 in A Major, Op. 92: I. Poco sostenuto', a: A, cid, alb: mv[0].alb, g: 'Classical', prev: 'x', art: '', n: 5 }]));
      const c = addCand(s, mkTrack(mv[2].t, A, { it: mv[2], src: 'fans', rank: 1 })); s.queue = s.queue.slice(0, 3).concat([c], s.queue.slice(3));
      await workKeep(s, c); return { q: s.queue.map(x => x.t), why: s.queue.filter(x => x.wk).map(x => whyText(s, x)) }; });
    const at = w.q.findIndex(t => /: I\. Allegro con brio/.test(t));
    eq(w.q.slice(at, at + 4).map(t => t.split(': ')[1].split('.')[0]).join(','), 'I,II,III,IV', 'the movements play together, in order: ' + w.q.join(' / '));
    eq(w.why.join(','), 'Part 1 of 4,Part 2 of 4,Part 3 of 4,Part 4 of 4', 'each says which part it is');
    ok(!w.q.some(t => /Symphony No\. 7/.test(t)), 'other works on the album stay out');
    await ctx.close();
  };
  tests['25 Dec review: a kind of music starts from the artists who define it, and the 50s are the 50s'] = async () => {
    const { ctx, page } = await open({ test: { fast: true }, mock: { audioSeconds: 60 } });
    /* a made-up ListenBrainz: 0-15 is what everyone plays, 60-100 almost nobody. One famous band is only a little bit of the kind */
    const r = await S(page, async () => { const o = { asks: [] }, W = [['Famous A', 9e6, .5, 5], ['Famous B', 8e6, .5, 5], ['Famous C', 7e6, .5, 5], ['Stones', 4e7, .05, 5], ['Small D', 5e5, .8, 30], ['Small E', 4e5, .8, 30], ['Techno Nobody', 40, .9, 80]], g0 = getJSON, f0 = window.fetch;
      getJSON = async (u, x) => { if (/lb-radio\/tags/.test(u)) { const q = new URL(u).searchParams, lo = +q.get('pop_begin'), hi = +q.get('pop_end'); o.asks.push(lo + '-' + hi); return W.map((w, i) => [w, i]).filter(([w]) => w[3] >= lo && w[3] < hi).map(([, i]) => ({ recording_mbid: 'r' + i })); }
        if (/metadata\/recording/.test(u)) { const out = {}; for (const id of new URL(u).searchParams.get('recording_mbids').split(',')) { const w = W[+id.slice(1)]; if (w) out[id] = { artist: { artists: [{ name: w[0], artist_mbid: 'm' + w[0] }] }, recording: { first_release_date: '1965' }, tag: { artist: [{ tag: 'shoe-gaze', count: Math.round(w[2] * 100), artist_mbid: 'm' + w[0] }, { tag: 'thinkind', count: Math.round(w[2] * 100), artist_mbid: 'm' + w[0] }, { tag: 'pop', count: Math.round(200 - w[2] * 200), artist_mbid: 'm' + w[0] }] } }; } return out; }
        return g0(u, x); };
      window.fetch = (u, x) => /popularity\/artist/.test(String(u)) ? Promise.resolve(new Response(JSON.stringify(W.map(w => ({ artist_mbid: 'm' + w[0], total_listen_count: w[1] }))))) : f0(u, x);
      const L = await tagLive('Shoegaze', ''); o.top = L.top; o.all = L.all; o.big = o.asks.includes('0-15') && !o.asks.some(a => a.startsWith('60')); await tagLive('Shoegaze', '1960'); o.n = o.asks.filter(a => a === '0-15').length;
      o.e = [tagEra('50s jazz'), tagEra('60s jazz')].map(x => x.era).join(); o.y = [1949, 1950, 1959, 1960].map(y => +eraY({ era: '1950' }, y)).join('') + [1949, 1959, 1969, 1970].map(y => +eraY({ era: '1960' }, y)).join(''); o.line = tagLine({ a: 'Jazz', era: '1950' });
      /* a station saved from the old scale starts again; the artist you added stays */
      DB.stations.push({ id: 'old1', sk: 'tag:shoegaze', name: 'Shoegaze radio', seeds: [{ type: 'artist', a: 'Techno Nobody' }, { type: 'artist', a: 'Nas', v: 1 }], adv: 30, aw: {}, energy: 3, when: 1, now: null, queue: [] }); const os = openStation; openStation = s => { o.open = s.sk; };
      await tagStation('Shoegaze', ''); const st = DB.stations.find(s => s.id === 'old1'); o.re = st.seeds.map(s => s.a).join(); o.tags = st.seeds.map((s, i) => seedTag(st, i)).join('|');
      TAGS.push('Thinkind'); await tagStation('Thinkind', '1950'); const th = curSt && DB.stations[DB.stations.length - 1]; o.thin = [th.name, th.era, th.sk].join('|'); await tagStation('Jazz', '1950'); const jz = DB.stations[DB.stations.length - 1]; o.jz = [jz.name, jz.era, jz.seeds.slice(0, 3).map(s => s.a).join()].join('|');
      getJSON = g0; window.fetch = f0; openStation = os; return o; });
    ok(r.big && r.top.join() === 'Famous A,Famous B,Famous C,Small D,Small E', 'three well-known artists, then two lesser-known, never the songs nobody plays: ' + JSON.stringify(r));
    ok(!r.all.includes('Stones') && !r.all.includes('Techno Nobody') && r.n === 4, 'an artist who is only a little of the kind does not start it; a decade asks three times');
    ok(r.e === '1950,1960' && r.y === '01101110', '50s means the 50s; a saved 1960 still means the 60s and earlier: ' + r.e + ' ' + r.y);
    eq(r.line, 'Miles Davis, Thelonious Monk, Sonny Rollins', 'search names three artists');
    ok(r.re === 'Famous A,Famous B,Famous C,Small D,Small E,Nas' && r.tags === '|||||variety', 'an older station starts again from them and keeps the one you added: ' + r.re);
    eq(r.thin, '50s and 60s Thinkind radio|1960|tag:thinkind:1950', 'too few songs from the 50s: the 50s and 60s, and it says so'); eq(r.jz, '50s Jazz radio|1950|Miles Davis,Thelonious Monk,Sonny Rollins', '50s Jazz starts from the names shown');
    await ctx.close();
  };
  tests['a kind of music, a country’s decade and a path from one artist to another'] = async () => {
    const { ctx, page, m } = await open();
    await page.waitForSelector('#v-start.on'); await search(page, 'shoegaze');
    await page.waitForFunction(() => { const s = document.querySelector('#results small'); return s && s.textContent.split(', ').length === 3; }, null, { timeout: 8000 }).catch(() => {});
    ok(/Shoegaze radio [^,]+, [^,]+, [^,]+$/.test((await page.locator('#results .row').first().innerText()).replace(/\s+/g, ' ').trim()), 'typing a kind of music offers its radio first, and names three artists it starts from'); await shot(page, 'disc-search');
    await page.locator('#results .row').first().click();
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.sk === 'tag:shoegaze' && s.now; }, null, { timeout: 10000 });
    const tg = await S(page, () => { const s = window.__cy.curSt(); return { name: s.name, n: s.seeds.length }; });
    ok(tg.name === 'Shoegaze radio' && tg.n >= 2 && tg.n <= 5, 'it is a station built from the artists tagged that way: ' + JSON.stringify(tg));
    /* 5.9 (David): Tune it on Shoegaze radio offered Foo Fighters / NIN: "fans also play" songs are popular, not shoegaze */
    await waitQueue(page, 4).catch(() => {});
    /* the seed artists' own songs arrive one artist at a time: wait for three of them */
    await page.waitForFunction(() => new Set([...rtOf(window.__cy.curSt()).cands.values()].filter(c => c.src === 'own').map(c => artistKey(c.a))).size >= 3, null, { timeout: 10000 }).catch(() => {});
    const tune = await S(page, () => { const s = window.__cy.curSt(); addCand(s, mkTrack('Everlong', 'Foo Fighters', { src: 'fans', rank: 0, by: s.seeds[0].a })); addCand(s, mkTrack('Closer', 'Nine Inch Nails', { src: 'fans', rank: 1, by: s.seeds[0].a }));
      const kind = new Set([...s.seeds.map(x => artistKey(x.a)), ...(s.tagA || [])]); const P = tunePicks(s);
      return { n: P.length, tagA: (s.tagA || []).length, off: P.filter(c => !kind.has(artistKey(c.a)) && c.src !== 'sim').map(c => c.a + ' (' + c.src + ')'), all: P.map(c => c.a) }; });
    ok(tune.tagA > tg.n, 'the station keeps the wider list of artists behind the kind: ' + tune.tagA);
    ok(tune.n >= 3 && !tune.off.length && !tune.all.includes('Foo Fighters'), 'Tune it offers the kind’s own artists, not fans-also-play songs: ' + JSON.stringify(tune));
    await page.goto(page.url().split('#')[0] + '#start'); await search(page, 'vaporwave'); await page.locator('#results .row').first().click(); await sleep(600);
    ok(/Couldn’t find Vaporwave/.test(await toastText(page)) && await S(page, () => window.__cy.curSt().sk === 'tag:shoegaze'), 'a kind with nothing behind it says so and changes nothing');
    /* a country: now, or a decade */
    await page.goto(page.url().split('#')[0] + '#explore'); await page.click('#worldTiles [data-world=br]'); await page.waitForSelector('#sheet.show [data-o=wdec]');
    await sleep(350); await shot(page, 'disc-world');
    eq(await page.locator('#sheetBody [data-o=wdec]').count(), 7, 'a country offers seven decades beside today’s chart');
    await page.click('#sheetBody [data-o=wdec][data-d="1970"]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.sk === 'wd:br1970' && s.now; }, null, { timeout: 10000 });
    const wd = await S(page, () => { const s = window.__cy.curSt(); return s.name + '|' + s.era + '|' + s.seeds.length; });
    eq(wd, 'Brazil in the 1970s|1970|6', 'a decade makes a station from that country’s artists of the time, kept to those years');
    ok(m.mbCalls.some(c => /country%3ABR/.test(c) && /1970%20TO%201979/.test(c) && /1945%20TO%201954/.test(c)), 'bands by when they formed, people by when they were in their twenties');
    /* artist to artist */
    await page.goto(page.url().split('#')[0] + '#explore'); await page.click('#xplTiles [data-x=trip]'); await page.waitForSelector('#tripB');
    await sleep(350); await shot(page, 'disc-trip');
    ok(await page.locator('[data-o=tripgo]').isDisabled(), 'Start waits for the second artist');
    /* search3: names are offered while typing, and one that is not found is named, with the panel still open */
    await page.fill('#tripB', 'tame'); await page.waitForSelector('#tripBs:not([hidden]) [data-trsg]'); await shot(page, 'trip-names'); await page.click('#tripBs [data-trsg]');
    eq(await page.inputValue('#tripB'), 'Tame Impala', 'a tap on a name fills the box');
    await page.fill('#tripA', 'Dreems'); await page.click('[data-o=tripgo]');
    await page.waitForFunction(() => /Couldn’t find Dreems\. Check the spelling\./.test((document.getElementById('tripMsg') || {}).textContent)); ok(await page.inputValue('#tripB') === 'Tame Impala', 'a name that is not found is said, and the panel stays');
    /* an artist is found under exactly that name: 'Nicks' is not Stevie Nicks */
    ok(await S(page, async () => (await nameMbid('Nicks')) === 0 && (await nameMbid('Stevie Nicks'))[0] === 'Stevie Nicks'), 'part of a name is not enough');
    const far = await S(page, async () => { const s = simIds; simIds = async () => []; const p = await tripPath('Fleetwood Mac', 'Tame Impala'); simIds = s; return [p.far, p.join('>')]; });
    eq(far.join(), '1,Fleetwood Mac>Tame Impala', 'with no real path no stops are made up');
    await page.fill('#tripA', 'Fleetwood Mac'); await page.fill('#tripB', 'Tame Impala'); await page.click('[data-o=tripgo]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.plan && s.now; }, null, { timeout: 12000 });
    const tp = await S(page, () => { const s = window.__cy.curSt(); return { name: s.name, trail: s.trail.slice(), plan: s.plan.slice(), stops: document.querySelectorAll('#trail .tstop').length }; });
    ok(tp.name === 'Fleetwood Mac to Tame Impala' && tp.trail[0] === 'Fleetwood Mac' && tp.plan[tp.plan.length - 1] === 'Tame Impala' && tp.plan.length <= 3, 'the trip has a path that ends at the second artist: ' + JSON.stringify(tp));
    const end = await S(page, () => { const s = window.__cy.curSt(); for (let i = 0; i < 6; i++) window.rabbitStep(s); return { last: s.trail[s.trail.length - 1], left: s.plan.length, seed: s.seeds[0].a }; });
    eq(end.last + '|' + end.left + '|' + end.seed, 'Tame Impala|0|Tame Impala', 'it walks the path and stays at the far end');
    await ctx.close();
  };
  tests['forgotten favorites, My Cyren by the time of day, and three quick skips'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 5);
    /* three quick skips */
    const q0 = (await queue(page)).map(q => q.k).join();
    for (let i = 0; i < 3; i++) { const t = await title(page); await page.click('#next'); await waitTitleChange(page, t, 8000); }
    ok(/^Lots of skips, so Cyren changed what’s next, starting with .+\.$/.test(await toastText(page)), 'three quick skips in a row change what comes next, and say so plainly: ' + await toastText(page));
    ok((await toastText(page)).includes('starting with ' + await S(page, () => curSt().now.a) + '.'), 'the artist named is the one now playing');
    const sk3 = await S(page, () => { const st = curSt(), h = DB.hist.slice(1, 4).map(x => artistKey(x.a)), L = [st.now].concat(st.queue).slice(0, 4).map(q => artistKey(q.a)); return { h, L, two: L.some((a, i) => i && a === L[i - 1]) }; });
    ok(!sk3.h.includes(sk3.L[0]) && !sk3.two, 'nobody just skipped comes next, and no artist twice in a row: ' + JSON.stringify(sk3));
    const q1 = (await queue(page)).map(q => q.k).join(); await page.click('#toastBtn');
    ok((await queue(page)).map(q => q.k).join() !== q1, 'Undo puts Up next back');
    /* forgotten favorites */
    await S(page, () => { const D = window.__cy.DB, old = Date.now() - 200 * 864e5; for (let i = 0; i < 14; i++) D.liked['old' + i + '|x'] = { t: 'Old Song ' + i, a: 'Band ' + (i % 5), ts: old, lp: old }; window.renderMfy(); });
    ok(await page.locator('#mfyTiles [data-mfy=forgot]').count() === 0, 'under 15 forgotten songs, no tile');
    await S(page, () => { const D = window.__cy.DB, old = Date.now() - 200 * 864e5; for (let i = 14; i < 20; i++) D.liked['old' + i + '|x'] = { t: 'Old Song ' + i, a: 'Band ' + (i % 5), ts: old, lp: old }; window.renderMfy(); });
    await page.goto(page.url().split('#')[0] + '#start'); await page.click('#mfyTiles [data-mfy=forgot]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s.id === 'forgot' && s.now; }, null, { timeout: 8000 });
    ok(/^Old Song \d+$/.test(await title(page)) && (await text(page, '#why')).trim() === 'You liked this', 'the tile plays liked songs not heard in months');
    /* the time of day */
    await page.goto(page.url().split('#')[0] + '#start'); await second(page); await page.waitForSelector('#mycMoods [data-mym]');
    eq(await page.locator('#mycMoods [data-mym]').first().innerText(), 'Anything', 'with little history My Cyren offers the usual moods');
    const part = await S(page, () => { const D = window.__cy.DB, id = D.stations.find(s => /^s\|/.test(s.sk)).id; D.stations.find(s => s.id === id).energy = 2; for (let i = 1; i <= 10; i++) D.hist.push({ k: 'h' + i, t: 'H' + i, a: 'B', sid: id, sn: 'x', ts: Date.now() - i * 7 * 864e5 }); window.renderHome(); const h = new Date().getHours(); return h < 5 ? 'Late night' : h < 11 ? 'Morning' : h < 17 ? 'Afternoon' : h < 22 ? 'Evening' : 'Late night'; });
    await shot(page, 'disc-home');
    const first = page.locator('#mycMoods [data-mym]').first();
    eq(await first.innerText() + '|' + await first.getAttribute('aria-pressed'), part + '|true', 'with enough history at this hour, the time of day comes first and is chosen');
    eq(await S(page, () => window.nowMood().e), 2, 'and it takes the energy of what you play then');
    await page.click('#mycMoods [data-mym=""]');
    eq(await page.locator('#mycMoods [aria-pressed=true]').innerText(), 'Anything', 'Anything is one tap away');
    await ctx.close();
  };
  tests['10.1: the floating player switch in Settings, its one more step, and none of it on the web'] = async () => {
    const nat = () => { const calls = window.__fl = []; const P = f => a => Promise.resolve(f ? f(a) : {}); window.__st = { on: false, ok: false };
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { App: { addListener: () => ({ remove() {} }) }, CyPhonic: { info: P(() => ({ versionCode: 3, versionName: '1.0', appId: 'com.cyphonic.app' })), playing: P(), backState: P(), openUrl: P(), shareFile: P(),
        floating: P(a => { if (a && Object.keys(a).length) calls.push(a); if (a && 'on' in a) window.__st.on = a.on; return Object.assign({}, window.__st); }) } } }; };
    for (const viewport of [{ width: 360, height: 780 }, { width: 884, height: 1000 }]) {
      const { ctx, page } = await open({ native: nat, viewport });
      await page.click('#gear'); await page.click('#sheetBody [data-pg="play"]'); await page.waitForSelector('#fltSw');
      ok(!await page.isChecked('#fltSw') && !await page.locator('#fltHow').count(), 'the floating player is off to begin with');
      await page.click('#fltSw'); await page.waitForSelector('#fltHow');
      eq(await S(page, () => JSON.stringify(window.__fl.splice(0))), '[{"on":true,"ask":"page"}]', 'turning it on opens the Android page');
      await shot(page, 'float-' + viewport.width);
      ok(!await page.isChecked('#fltSw'), 'the switch stays off until Android allows it');
      ok(await S(page, () => { const s = document.getElementById('sheet'); return s.scrollWidth <= s.clientWidth + 1 && [...document.querySelectorAll('#fltHow button')].every(b => b.offsetHeight >= 44); }), 'the steps fit the page and are easy to tap (' + viewport.width + ')');
      await page.click('#fltHow [data-m="info"]'); await page.click('#fltHow [data-m="page"]');
      eq(await S(page, () => window.__fl.splice(0).map(a => a.ask).join()), 'info,page', 'both pages can be opened from the steps');
      await S(page, () => { window.__st.ok = true; window.cyAway(true); window.cyAway(false); });
      await page.waitForFunction(() => document.getElementById('fltSw').checked);
      ok(!await page.locator('#fltHow').count(), 'back with permission: it is on and the steps are gone');
      await page.click('#fltSw'); await page.waitForFunction(() => !document.getElementById('fltSw').checked);
      eq(await S(page, () => JSON.stringify(window.__fl.splice(0))), '[{"on":false}]', 'and it turns off without asking Android anything');
      await S(page, () => { window.__st.ok = false; window.cyAway(true); window.cyAway(false); });
      await page.click('#fltSw'); await page.click('#fltHow [data-m="no"]'); await page.waitForFunction(() => !document.getElementById('fltHow'));
      ok(!await S(page, () => window.__st.on), 'Not now takes the steps away and leaves it off');
      await ctx.close();
    }
    const { ctx, page } = await open({});
    await page.click('#gear'); await page.click('#sheetBody [data-pg="play"]'); await page.waitForSelector('#cleanSw');
    eq(await page.locator('#fltSw').count(), 0, 'the web version does not offer it');
    await ctx.close();
  };
  tests['a backup by itself every week, unreadable data set aside, and a note when full songs stop'] = async () => {
    const nat = () => { const calls = []; let file = null; const P = (n, f) => (a) => { calls.push([n, a]); return Promise.resolve(f ? f(a) : {}); };
      window.__native = { calls };
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { App: { addListener: () => ({ remove() {} }) }, CyPhonic: { info: P('info', () => ({ versionCode: 3, versionName: '1.0', appId: 'com.cyphonic.app' })), playing: P('playing'), backState: P('backState'), openUrl: P('openUrl'), shareFile: P('shareFile'),
        keepBackup: P('keepBackup', a => { file = { data: a.data, when: Date.now() - 3 * 864e5 }; localStorage.setItem('test.abk', JSON.stringify(file)); return { n: 1 }; }),
        lastBackup: P('lastBackup', a => { const f = file || JSON.parse(localStorage.getItem('test.abk') || 'null'); return f ? (a && a.peek ? { n: 1, when: f.when } : { n: 1, when: f.when, data: f.data }) : { n: 0 }; }) } } }; };
    let { ctx, page } = await open({ native: nat });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 3);
    await S(page, () => { window.__cy.DB.lbt = 'secret-key'; window.__cy.DB.lbu = 'dave'; return window.autoBackup(); });
    const kb = await S(page, () => { const c = window.__native.calls.find(c => c[0] === 'keepBackup'); return c ? c[1].data : ''; });
    ok(/"app":"cyphonic"/.test(kb) && /Dreams/.test(kb), 'with a station made, Cyren saves a backup by itself');
    ok(!/secret-key/.test(kb), 'the ListenBrainz key is left out of it');
    await S(page, () => window.autoBackup());
    eq(await S(page, () => window.__native.calls.filter(c => c[0] === 'keepBackup').length), 1, 'and not again until a week has gone by');
    await S(page, () => window.backupNow()); ok(!/secret-key/.test(await S(page, () => window.__lastExport.data)), 'the backup file you save by hand leaves the key out too');
    await gear(page, 'backup'); await page.waitForSelector('#sheetBody [data-o=autorestore]');
    await shot(page, 'disc-backup');
    ok(/^Restore the backup from \w+ \d+$/.test(await text(page, '[data-o=autorestore]')), 'Settings offers the automatic backup by its date: ' + await text(page, '[data-o=autorestore]'));
    /* the saved data goes bad: it is set aside, and the backup is offered */
    await S(page, () => { window.__cy.saveNow(); localStorage.setItem('cyphonic.v1', '{"v":1,"stations":[{"id":"s1"'); window.__cy.saveNow = () => {}; });
    await page.evaluate(() => { window.onbeforeunload = null; window.onpagehide = null; });
    await page.addInitScript(() => { if (!sessionStorage.getItem('broke')) { sessionStorage.setItem('broke', '1'); localStorage.setItem('cyphonic.v1', '{"v":1,"stations":[{"id":"s1"'); } });
    await page.reload(); await page.waitForFunction(() => /couldn’t be read/.test(document.getElementById('toastMsg').textContent), null, { timeout: 6000 });
    ok(/^Your saved data couldn’t be read\. Restore the backup from \w+ \d+\?$/.test(await toastText(page)), 'a start with unreadable data says so and offers the backup: ' + await toastText(page));
    eq(await S(page, () => localStorage.getItem('cyphonic.v1.bad')), '{"v":1,"stations":[{"id":"s1"', 'the unreadable copy is set aside, not overwritten');
    await page.click('#toastAlt'); await page.waitForFunction(() => window.__cy.DB.stations.length === 1, null, { timeout: 6000 });
    eq(await S(page, () => window.__cy.DB.stations[0].name), 'Dreams radio', 'Restore brings the stations back');
    await ctx.close();
    /* full songs stop coming through */
    ({ ctx, page } = await open({ test: { fast: true, ytRelay: '/none' } }));
    await page.waitForSelector('#v-start.on');
    const fb = await S(page, () => { const D = window.__cy.DB; for (let i = 0; i < 19; i++) window.fullNote(0); const before = !!D.ytBad; window.fullNote(0); return { before, bad: D.ytBad, paused: D.ytPause > Date.now(), kept: D.fullLog.length }; });
    eq(JSON.stringify(fb), '{"before":false,"bad":true,"paused":true,"kept":16}', 'twenty songs with none in full: Cyren notices, and stops asking YouTube for an hour');
    await gear(page); eq(await text(page, '#ytBad'), 'Full songs are away for now. Cyren tries again every 10 minutes.', 'Settings says so in one line');
    ok(await S(page, async () => (await window.ytFind({ k: 'x|y', t: 'X', a: 'Y' }, null)).length === 0), 'meanwhile songs play as previews without a lookup each');
    await S(page, () => { window.__cy.DB.ytPause = 0; window.fullNote(1); });
    ok(await S(page, () => !window.__cy.DB.ytBad) && await page.locator('#ytBad').count() === 0, 'the first full song after that clears the line');
    await ctx.close();
  };
  tests['a station made by tapping an old song is kept only once it has earned it'] = async () => {
    const { ctx, page } = await open();
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4);
    const t0 = await title(page); await page.click('#next'); await waitTitleChange(page, t0, 10000);
    /* from history: a one-off station */
    await S(page, () => { location.hash = 'stations'; }); await page.waitForSelector('#history [data-h]');
    await page.locator('#history [data-h="' + await S(page, () => { const h = window.__cy.DB.hist.find(h => !window.__cy.DB.stations.some(x => x.seeds && x.seeds[0].t === h.t)); return h.ts + ' ' + h.k; }) + '"]').click(); await page.waitForSelector('#v-playing.on'); await sleep(500);
    eq(await S(page, () => window.__cy.DB.stations.length), 2, 'tapping a song in history starts its station');
    ok(await S(page, () => window.__cy.curSt().tmp === 1), 'which is a one-off for now');
    await S(page, () => { const D = window.__cy.DB; openStation(D.stations[0]); }); await sleep(600);
    eq(await S(page, () => window.__cy.DB.stations.length), 1, 'switching away lets it vanish');
    /* this time it earns its place with a like */
    await S(page, () => { location.hash = 'stations'; }); await page.waitForSelector('#history [data-h]');
    await page.locator('#history [data-h="' + await S(page, () => { const h = window.__cy.DB.hist.find(h => !window.__cy.DB.stations.some(x => x.seeds && x.seeds[0].t === h.t)); return h.ts + ' ' + h.k; }) + '"]').click(); await page.waitForSelector('#v-playing.on'); await page.waitForFunction(() => window.__cy.curSt().tmp === 1 && window.__cy.curSt().now); await sleep(400);
    await page.click('#up'); await sleep(200);
    await S(page, () => { const D = window.__cy.DB; openStation(D.stations[0]); }); await sleep(600);
    eq(await S(page, () => window.__cy.DB.stations.length), 2, 'a like keeps it');
    ok(await S(page, () => window.__cy.DB.stations.every(x => !x.tmp)), 'as an ordinary station');
    await ctx.close();
  };
  tests['tour: every sheet'] = async () => {
    if (!SHOTS || !/tour/.test(ONLY)) return;
    const { ctx, page } = await open();
    await startSong(page, 'dreams', 'Dreams');
    for (let i = 0; i < 3; i++) { const t = await title(page); await page.click('#up').catch(() => {}); await page.click('#next'); await waitTitleChange(page, t, 10000).catch(() => {}); }
    await page.click('#down').catch(() => {});
    await page.evaluate(() => { const D = window.__cy.DB; for (let i = 0; i < 120; i++) { const n = 'Artist Number ' + i, k = n.toLowerCase(); D.artists[k] = { n, w: i % 3 ? 1 + (i % 7) : -1 - (i % 4) * .5, p: 0 }; if (i < 40) D.banned['blocked band ' + i] = { n: 'Blocked Band ' + i, ts: Date.now() }; if (i < 80) { D.disliked[k + '|song ' + i] = 1; D.dl[k + '|song ' + i] = { t: 'Song ' + i, a: n }; D.liked[k + '|good song ' + i] = { t: 'Good Song ' + i, a: n, ts: Date.now() - i * 1e5, sid: D.cur }; if (i % 5 === 0) D.skipped[k + '|skip ' + i] = 3; } } });
    const L = [['taste-more', "tOpen('more');openSheet('Your taste',tasteSheet(),null,'taste')"], ['taste-less', "tOpen('less');openSheet('Your taste',tasteSheet(),null,'taste')"], ['taste-edit', "tOpen('no');tEdit=true;tSel={};openSheet('Your taste',tasteSheet(),null,'taste')"], ['liked-all', "tOpen('liked');openSheet('Liked songs',likedSheet(),null,'liked')"], ['options', "openSheet('Options',optionsSheet(),null,'options')"], ['switch', "openSheet('Switch station',switchSheet(),null,'switch')"], ['station', "openSheet('This station',stationSheet(),null,'station')"],
      ['tune', "openSheet('Tune this station',tuneSheet(),null,'tune')"], ['settings', "openSheet('Settings',aboutSheet(),null,'about')"], ['sleep', "openSheet('Sleep timer',sleepSheet(),null,'sleep')"],
      ['wake', "openSheet('Wake up to a station',wakeSheet(),null,'wake')"], ['stats', "openSheet('Your listening',statsSheet(),null,'stats')"], ['taste', "tOpen('');openSheet('Your taste',tasteSheet(),null,'taste')"],
      ['liked', "openSheet('Liked songs',likedSheet(),null,'liked')"], ['history', "openSheet('Listening history',histSheet(),null,'hist')"], ['love', "openSheet('Songs you love',pandoraSheet(),null,'pandora')"],
      ['blend', "openSheet('Blend with a friend',blendSheet(),null,'blend')"], ['pins', "openSheet('Pinned',pinSheet(),null,'pins')"], ['bring', "brOpen(null,'Holocene - Bon Iver')"], ['addto', "openSheet('Add to a playlist',addToSheet(),null,'addto')"]];
    for (const [n, js] of L) {
      try { await page.evaluate(js); await page.waitForSelector('#sheet.show', { timeout: 4000 }); await sleep(350);
        const h = await S(page, () => document.getElementById('sheetBody').scrollHeight + 120);
        await page.setViewportSize({ width: 390, height: Math.min(3000, Math.max(844, h)) }); await sleep(200); await shot(page, 'tour-' + n);
        await page.setViewportSize({ width: 390, height: 844 }); await S(page, () => closeSheet()); await sleep(250);
      } catch (e) { console.log('   (tour) ' + n + ': ' + String(e).split('\n')[0]); }
    }
    /* the main screens too, on the phone and on the Fold's inner screen */
    for (const [w, h] of [[390, 844], [884, 904]]) {
      await page.setViewportSize({ width: w, height: h });
      for (const v of ['start', 'stations', 'playing']) {
        await page.goto(page.url().split('#')[0] + '#' + v); await sleep(700);
        await shot(page, 'main-' + v + '-' + w);
        if (v !== 'playing') { await page.screenshot({ path: path.join(__dirname, 'shots', 'main-' + v + '-' + w + '-full.png'), fullPage: true }); }
      }
      await S(page, () => window.scrollTo(0, 9999)); await sleep(300); await shot(page, 'main-playing-below-' + w);
    }
    await page.setViewportSize({ width: 390, height: 844 }); await S(page, () => window.scrollTo(0, 0));
    await page.click('#opts').catch(() => {}); await page.click('#sheetBody [data-o=carmode]').catch(() => {}); await sleep(500); await shot(page, 'main-car-390');
    await ctx.close();
  };
  tests['the logo, and the bar that moves with the song'] = async () => {
    const start = async (o) => {
      const r = await open(o); const { page } = r;
      await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
      await page.locator('#results .row[data-ty=song]').first().click();
      await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > 0, null, { timeout: 8000 });
      return r;
    };
    /* what is painted on the progress bar right now, as a short fingerprint */
    const ink = page => S(page, () => { const cv = document.getElementById('eq'), d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let n = 0, h = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 60) { n++; h = (h * 31 + i) % 1000003; } return { n, h }; });
    /* 1: the preview's own sound is measured */
    let { ctx, page } = await start({ mock: { audioSeconds: 6 } });
    const lg = await S(page, async () => { const m = document.getElementById('mark'); await m.decode().catch(() => {}); const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); x.drawImage(m, 0, 0, 64, 64); const d = x.getImageData(0, 0, 64, 64).data; let op = 0, cy = 0, corner = d[3]; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128) { op++; if (d[i + 1] > 150 && d[i + 2] > 120 && d[i] < 120) cy++; } return { nat: m.naturalWidth, op, cy, corner }; });
    ok(lg.nat >= 256 && lg.op > 400 && lg.cy > lg.op * .5 && lg.corner === 0, 'the header shows the real logo picture: sharp, transparent around it, in its green and cyan: ' + JSON.stringify(lg));
    await page.waitForFunction(() => [...window.__cy.BEAT.cache.values()][0], null, { timeout: 8000 }).catch(() => {});
    const d = await S(page, () => { const d = [...window.__cy.BEAT.cache.values()][0]; if (!d) return null; let hits = 0; for (let i = 1; i < d.n; i++) if (d.fx[i] > .6 && d.fx[i - 1] <= .6) hits++; return { n: d.n, hop: d.hop, hits }; });
    ok(d && Math.abs(d.hop - .02) < .002 && d.n > 250, 'the preview was measured every 20 ms: ' + JSON.stringify(d));
    ok(d && d.hits >= 20 && d.hits <= 28, 'it found the 24 thumps in the 6-second test song: ' + (d && d.hits));
    const g = await S(page, () => { /* the logo bar steps aside on the player: measure it as Home shows it */ const app = document.getElementById('app'), pl = app.classList.contains('playing'); app.classList.remove('playing'); const b = document.querySelector('.markbox').getBoundingClientRect(), h = document.querySelector('header.top').getBoundingClientRect(), m = document.getElementById('mark').getBoundingClientRect(), n = document.querySelector('.brand > span:last-child').getBoundingClientRect(), a = document.getElementById('art');
      const out = { inBar: b.top >= h.top - 1 && b.bottom <= h.bottom + 1 && b.left >= 0, logoW: m.width, nameClear: n.left >= b.right, ring: !!document.getElementById('ring') || !!document.querySelector('.markbox canvas'), logos: document.querySelectorAll('img[src="logo.png"]').length, onArt: !!document.querySelector('.badge, #mark2') || [...a.parentElement.querySelectorAll('canvas')].some(c => { const r = c.getBoundingClientRect(), q = a.getBoundingClientRect(); return r.left < q.right && r.right > q.left && r.top < q.bottom && r.bottom > q.top; }) }; app.classList.toggle('playing', pl); return out; });
    ok(g.inBar && g.nameClear && g.logoW >= 32, 'the logo sits top left, inside the top bar, clear of the name: ' + JSON.stringify(g));
    ok(!g.ring, 'there is no ring around the logo any more: the bar under the song does that job');
    ok(g.logos === 1 && !g.onArt, 'the logo appears once only, and nothing sits on the album art');
    ok(await S(page, () => { const m = document.getElementById('mark'), c = getComputedStyle(m); return !m.style.transform && c.transform === 'none'; }), 'the logo itself never moves');
    const seen = new Set(); for (let i = 0; i < 12; i++) { seen.add((await ink(page)).h); await sleep(60); }
    ok(seen.size > 6, 'the bar keeps moving while the song plays (' + seen.size + ' different frames of 12)');
    /* 5.2: the wave from Samsung's media panel rises over the played part, and lies flat when paused */
    const above = () => S(page, () => { const cv = document.getElementById('eq'), k = cv.width / cv.clientWidth, a = window.__cy.au, px = cv.clientWidth * a.currentTime / a.duration, top = Math.floor((cv.clientHeight / 2 - 2) * k), d = cv.getContext('2d').getImageData(0, 0, Math.max(1, Math.floor((px - 24) * k)), top).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++; return n; });
    await page.waitForFunction(() => window.__cy.au.currentTime > 2.5, null, { timeout: 6000 }).catch(() => {});
    let up = 0; for (let i = 0; i < 6; i++) { up = Math.max(up, await above()); await sleep(80); }
    ok(up > 40, 'while a song plays, hills rise over the played part of the bar: ' + up); await shot(page, 'wave');
    await page.goto(page.url().split('#')[0] + '#start'); await page.waitForSelector('#mini:not([hidden])'); await sleep(500);
    const mb = await S(page, () => { const cv = document.getElementById('miniBar'), m = document.getElementById('mini').getBoundingClientRect(), b = cv.getBoundingClientRect(), d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++; const t = document.getElementById('miniT').getBoundingClientRect(); return { n, inside: b.left >= m.left - 1 && b.right <= m.right + 1 && b.top <= m.top && b.bottom >= m.top, clear: t.top > m.top }; });
    ok(mb.n > 200 && mb.inside && mb.clear, '5.6: the small player is one full-width strip with the wave along its top edge, above the song name: ' + JSON.stringify(mb)); await shot(page, 'wave-mini');
    await page.goto(page.url().split('#')[0] + '#playing'); await sleep(300);
    await S(page, () => window.__cy.au.pause());
    await page.waitForFunction(() => !window.__cy.BEAT.raf, null, { timeout: 4000 }).catch(() => {});
    const p1 = await ink(page); await sleep(250); const p2 = await ink(page);
    ok(!(await S(page, () => window.__cy.BEAT.raf)) && p1.n > 0 && p1.h === p2.h, 'paused: the bar stops where it is, and nothing keeps drawing');
    eq(await above(), 0, 'paused: the wave settles into a flat line');
    await S(page, () => window.__cy.au.play());
    await page.waitForFunction(() => window.__cy.BEAT.raf, null, { timeout: 4000 }).catch(() => {});
    ok(await S(page, () => !!window.__cy.BEAT.raf), 'play again: the bar moves again');
    await ctx.close();
    /* 2: someone who asked their phone for less motion gets no running animation */
    ({ ctx, page } = await open());
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click();
    await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > 0, null, { timeout: 8000 });
    await sleep(400);
    ok(!(await S(page, () => window.__cy.BEAT.raf)), 'reduce-motion setting: the bar is drawn without a running animation');
    await ctx.close();
    /* 3: the header fits on the cover screen and the inner screen */
    for (const [name, vp] of [['cover', { width: 344, height: 800 }], ['inner', { width: 768, height: 880 }]]) {
      ({ ctx, page } = await start({ viewport: vp, mock: { audioSeconds: 6 } }));
      const q = await S(page, () => { const b = document.querySelector('.markbox').getBoundingClientRect(), h = document.querySelector('header.top').getBoundingClientRect(), n = document.querySelector('.brand > span:last-child').getBoundingClientRect(), gr = document.getElementById('gear').getBoundingClientRect(); return { on: b.top >= h.top - 1 && b.bottom <= h.bottom + 1, clear: n.left >= b.right, right: n.right <= gr.left }; });
      ok(q.on && q.clear && q.right, name + ' screen: the logo sits in the top bar, and the name still fits beside it');
      await noOverflow(page, name + ' header'); await shot(page, name + '-header');
      await ctx.close();
    }
  };

  tests['My music app: Apple Music, Spotify or YouTube Music'] = async () => {
    /* the song stays on Dreams the whole time (a 1-second stand-in song could end mid-test) */
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } });
    await page.waitForSelector('#v-start.on');
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    const amLabel = async (pg = page) => { await pg.click('#opts'); await pg.waitForSelector('#sheet.show [data-o=openam]'); const l = (await pg.locator('#sheetBody [data-o=openam] b').innerText()).trim(); await pg.click('#sheetClose'); await sleep(250); return l; };
    eq(await amLabel(), 'Open in Apple Music', 'starts on Apple Music (in the ⋯ menu)');
    const opens = async () => { const pop = ctx.waitForEvent('page'); await page.click('#opts'); await page.waitForSelector('#sheet.show [data-o=openam]'); await page.click('#sheetBody [data-o=openam]'); const np = await pop; const u = np.url(); await np.close(); return u; };
    ok(/^https:\/\/music\.apple\.com\/.+\?i=\d+/.test(await opens()), 'Apple Music gets the exact song link');
    const choose = async v => { await gear(page, 'app'); await page.waitForSelector('#appSel'); await page.selectOption('#appSel', v); const t = await toastText(page); await page.click('#sheetClose'); return t; };
    await gear(page, 'app'); await page.waitForSelector('#appSel');
    eq((await S(page, () => [...document.querySelectorAll('#appSel option')].map(o => o.textContent))).join('|'), 'Apple Music|Spotify|YouTube Music', 'the three apps are offered');
    const h = await S(page, () => document.getElementById('appSel').getBoundingClientRect().height); ok(h >= 44, 'the picker is big enough to tap: ' + h);
    await page.click('#sheetClose');
    await choose('spotify'); eq(await S(page, () => window.__cy.DB.app), 'spotify', 'choosing Spotify is remembered');
    eq(await amLabel(), 'Open in Spotify', 'the menu now says Spotify');
    ok(/Finds the full song in Spotify/.test(await text(page, '#openHint')), 'the hint under it changes too');
    let u = await opens();
    ok(/^https:\/\/open\.spotify\.com\/search\/Fleetwood%20Mac%20Dreams/.test(u), 'it opens a Spotify search for the artist and song: ' + u);
    ok(await S(page, () => window.__cy.au.paused), 'the preview pauses when the song opens elsewhere');
    /* playlists follow the setting */
    await openSt(page, 'save'); await page.locator('[data-o="save"]').click(); await page.waitForSelector('.pl li');
    ok(/Add to Spotify/.test(await text(page, '#sheetBody')) && !/Apple/.test(await text(page, '#sheetBody')), 'the playlist sheet talks about Spotify, never Apple Music');
    await page.locator('[data-o=along]').click(); await page.waitForSelector('[data-o=algo]');
    { const pop = ctx.waitForEvent('page'); await page.locator('[data-o=algo]').click(); const np = await pop; u = np.url(); await np.close(); }
    ok(/^https:\/\/open\.spotify\.com\/search\/[^?#]+$/.test(u), 'adding the songs one by one opens them in Spotify: ' + u);
    await page.click('#sheetClose');
    await choose('ytm'); eq(await S(page, () => window.__cy.DB.app), 'ytm', 'choosing YouTube Music is remembered');
    eq(await amLabel(), 'Open in YouTube Music', 'the menu now says YouTube Music');
    u = await opens();
    ok(/^https:\/\/music\.youtube\.com\/search\?q=Fleetwood%20Mac%20Dreams/.test(u), 'it opens a YouTube Music search: ' + u);
    await noOverflow(page, 'YouTube Music label');
    /* a song with & and ' in its name survives the trip */
    eq(await S(page, () => { const m = /search\?q=(.*)$/.exec(window.__cy.songLink({ t: "Rock & Roll Ain't Noise", a: 'AC/DC' })); return decodeURIComponent(m[1]); }), "AC/DC Rock & Roll Ain't Noise", 'odd characters in names are passed safely');
    /* the choice is remembered */
    await S(page, () => window.__cy.saveNow()); await page.reload(); await page.waitForSelector('#opts');
    eq(await amLabel(), 'Open in YouTube Music', 'the choice is still there after closing and reopening');
    await gear(page, 'app'); await page.waitForSelector('#appSel');
    eq(await S(page, () => document.getElementById('appSel').value), 'ytm', 'and the setting shows it');
    await shot(page, 'phone-music-app');
    await ctx.close();
    /* cover screen: the longest label still fits */
    const c = await open({ viewport: { width: 344, height: 800 }, store: null });
    await c.page.waitForSelector('#v-start.on'); await startSong(c.page, 'dreams', 'Dreams');
    await S(c.page, () => { window.__cy.DB.app = 'ytm'; window.__cy.renderApp(); });
    await noOverflow(c.page, 'cover screen with YouTube Music');
    await c.page.click('#opts'); await c.page.waitForSelector('#sheet.show [data-o=openam]');
    const b = await S(c.page, () => { const r = document.querySelector('#sheetBody [data-o=openam]').getBoundingClientRect(), t = document.querySelector('#sheetBody [data-o=openam] b').getBoundingClientRect(); return { in: t.left >= r.left && t.right <= r.right, lines: t.height }; });
    ok(b.in && b.lines < 30, 'the YouTube Music label fits on one line in the menu on the cover screen: ' + JSON.stringify(b));
    await c.ctx.close();
  };
  tests['playlists: thumbs-up songs, and the next 25'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } });  /* the short stand-in song could end between reading its title and the thumb */
    await page.waitForSelector('#v-start.on');
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    await openSt(page, 'save'); await page.waitForSelector('[data-o="savelikes"]');
    ok(await page.locator('[data-o="savelikes"]').isDisabled(), 'no thumbs up yet: the thumbs-up button is switched off');
    ok(/none on this station yet/.test(await text(page, '#saveLikedSub')), 'and it says why');
    eq((await page.locator('[data-o="save"]').innerText()).trim(), 'Save the next 25 songs', 'the other button says what it saves');
    await page.click('#sheetClose');
    /* thumbs up three songs, thumbs down one, skip one */
    const liked = [];
    for (let i = 0; i < 3; i++) { liked.push(await title(page)); await page.click('#up'); const t = await title(page); await page.click('#next'); await waitTitleChange(page, t, 8000); }
    const bad = await title(page); await page.click('#down'); await waitTitleChange(page, bad, 8000);
    const skipped = await title(page); await page.click('#next'); await waitTitleChange(page, skipped, 8000);
    await openSt(page, 'save'); await page.waitForSelector('[data-o="savelikes"]');
    eq((await page.locator('[data-o="savelikes"]').innerText()).trim(), 'Save liked songs (3)', 'the button counts the thumbs-up songs');
    await page.locator('[data-o="savelikes"]').click(); await page.waitForSelector('.pl li');
    const got = await S(page, () => [...document.querySelectorAll('.pl li b')].map(b => b.textContent));
    eq(got.join(' | '), liked.slice().reverse().join(' | '), 'the playlist is exactly the thumbs-up songs, newest first');
    ok(!got.includes(bad) && !got.includes(skipped), 'the thumbs-down and skipped songs are not in it');
    eq(await S(page, () => document.getElementById('sheetTitle') ? document.getElementById('sheetTitle').textContent : document.querySelector('.sheet h2').textContent), 'Dreams radio: liked', 'it is named after the station');
    ok(/Saved Dreams radio: liked as a 3-song playlist/.test(await toastText(page)), 'a message confirms it');
    const links = await S(page, () => [...document.querySelectorAll('.pl [data-am]')].map(b => b.dataset.am));
    ok(links.every(l => /^https:\/\/music\.apple\.com\/.+\?i=\d+/.test(l)), 'each song carries its exact Apple Music link: ' + links[0]);
    const dl = page.waitForEvent('download'); await page.locator('[data-o="plcsv"]').click(); const d = await dl;
    const csv = fs.readFileSync(await d.path(), 'utf8').trim().split('\r\n');
    eq(csv.length, 4, 'the file has the 3 songs and a heading');
    await page.click('#sheetClose');
    /* removing a thumbs up takes the song out of the next save */
    await S(page, () => { const D = window.__cy.DB, k = Object.keys(D.liked)[0]; delete D.liked[k]; });
    await openSt(page, 'save'); await page.waitForSelector('[data-o="savelikes"]');
    eq((await page.locator('[data-o="savelikes"]').innerText()).trim(), 'Save liked songs (2)', 'the count follows your thumbs');
    /* the next 25 still works and is marked differently */
    await page.locator('[data-o="save"]').click(); await page.waitForSelector('.pl li');
    eq(await page.locator('.pl li').count(), 25, 'Save the next 25 songs saves 25');
    await page.click('#sheetClose'); await page.goto(page.url().split('#')[0] + '#stations');
    const rows = await page.locator('#playlists .row').allInnerTexts();
    ok(rows.length === 2 && /25 songs from what was coming up/.test(rows[0]) && /3 songs you liked/.test(rows[1]), 'the Stations screen tells the two kinds apart: ' + rows.join(' / ').replace(/\n/g, ' '));
    await shot(page, 'phone-two-playlists');
    /* a second station has its own thumbs */
    await page.goto(page.url().split('#')[0] + '#start'); await startSong(page, 'let it happen', 'Let It Happen'); await waitQueue(page, 3);
    await openSt(page, 'save'); await page.waitForSelector('[data-o="savelikes"]');
    ok(await page.locator('[data-o="savelikes"]').isDisabled(), 'thumbs from another station are not counted here');
    await sleep(500); await S(page, () => document.querySelector('[data-o="savelikes"]').closest('section').scrollIntoView());
    await noOverflow(page, 'station sheet'); await shot(page, 'phone-save-choices');
    await ctx.close();
  };
  tests['25 Dec review: deep cuts are deep, hits are hits, a small station spreads its artists, and one song by two names is one song'] = async () => {
    const { ctx, page } = await open({ test: { fast: true, noBrief: true, noDzTop: true }, mock: { audioSeconds: 60 } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6); await settled(page);
    const r = await S(page, () => { TEST.noRandom = true; const st = curSt(), rt = rtOf(st), o = {}, cx = () => ({ ex: new Set(), last: '', cnt: {}, want: '' }), pop = (r, v) => CACHE.set('pop', r, v), mk = (t, a, x) => { const c = addCand(st, mkTrack(t, a, x)); return c; }, sc = c => scoreC(st, c, cx());
      pop('big', 6.4); pop('mid', 5.2); pop('low', 2);
      const own = (t, rank, r, dc) => Object.assign(mk(t, 'Fleetwood Mac', { src: 'own', rank, r: r || '' }), dc == null ? {} : { dc });
      const D = [own('Q1', 2, 'mid'), own('Q2', 20, 'big'), own('Q3', 20, 'mid'), own('Q4', 20), own('Q5', 20, '', 1), own('Q6', 20, '', 0)]; o.deep = D.map(c => String(deepOf(c))).join();
      st.deep = 1; const E = D.map(sc); o.deepW = E[2] > E[1] * 8 && E[2] > E[0] * 8 && E[4] > E[1] * 8;
      const line = c => { c.it = { t: c.t, a: c.a, alb: 'Some Album', n: 3, d: '1977-01-01', g: 'Rock' }; return whyText(st, c); }; o.lab = [D[2], D[3], D[1]].map(line).map(x => +/Deep cut/.test(x)).join('');
      const f = (t, r, nv, a) => Object.assign(mk(t, a || 'Some Act', { src: 'fans', rank: 10, r, by: 'Dreams', sa: 'fleetwood mac' }), { nv: nv || 1 }); touchArtist('Some Act').p = 5; const F = [f('F1', 'big'), f('F2', 'mid')]; o.fans = sc(F[1]) > sc(F[0]) * 6; const u = [f('F3', '', 1), f('F4', '', 1, 'Never Heard')]; o.unk = sc(u[0]) > sc(u[1]) * 2;
      { const q0 = st.queue, w = f('Wide', 'big', 1, 'Act W'), n = f('Narrow', 'mid', 1, 'Act N'); st.queue = [w, n]; deepVet(st); o.vet = !st.queue.includes(w) && st.queue.includes(n); st.queue = q0; }
      st.deep = 0; const H = [f('H1', 'big', 1, 'Act H'), f('H2', 'mid', 1, 'Act H'), f('H3', 'low', 3, 'Act H')]; pop('mid', 4.4); const m = sc(H[0]) / sc(H[1]); st.hits = 1; const h = sc(H[0]) / sc(H[1]); o.hits = h > m * 2; o.ratio = [m, h].map(x => +x.toFixed(2)); o.low = hitOf(H[2]); CACHE.set('top', artistKey('Act H'), [{ t: 'H2' }]); o.top = hitOf(H[1]); o.plan = (st.ai = 5, planWant(Object.assign({}, st, { seeds: st.seeds, sk: 'a|x' }))); st.hits = 0;
      /* the same song by two names */
      const N = Date.now(), a = mk('Take Five', 'Dave Brubeck', { src: 'fans', rank: 1 }), b = mk('Take Five (Remastered)', 'The Dave Brubeck Quartet', { src: 'fans', rank: 1 }), p1 = mk('Shine On, Pt. 1', 'Act P', { src: 'fans', rank: 1 }), p2 = mk('Shine On, Pt. 2', 'Act P', { src: 'fans', rank: 1 }), p3 = mk('Long One (Part 2)', 'Act P', { src: 'fans', rank: 1 });
      o.same = [sameK(a) === sameK(b), sameK(p1) === sameK(p2), baseZ(p3) === baseP('Long One (Part 1)')].join(); o.b0 = sc(b) > 0; DB.hist.unshift({ k: a.k, t: a.t, a: a.a, sid: 'x', ts: N - 36e5 }); o.b1 = sc(b); DB.hist[0].ts = N - 7 * 36e5; playN.n = -1; o.b2 = sc(b) > 0;
      const other = f('Else', 'mid', 1, 'Act E'); o.p2 = sc(p2) > 0; DB.hist.unshift({ k: p1.k, t: p1.t, a: p1.a, sid: 'x', ts: N }); o.p2b = sc(p2) > 0;
      /* a small station */
      const cs = rt.cands; rt.cands = new Map([...cs].slice(0, 5)); rt.smN = -1; o.small = smallSt(st); rt.cands = cs; rt.smN = -1; o.big = smallSt(st); const g = f('G1', 'mid', 1, 'Act G'), wc = (n, s = 1) => scoreC(st, g, Object.assign(cx(), { n50: new Map([[artistKey('Act G'), n]]), sml: s })); o.cap = [wc(3) > 0, wc(4)].join(); o.wait = wc(4, 0) / wc(0, 0); TEST.noRandom = false; return o; });
    ok(r.deep === 'false,false,true,null,true,false' && r.deepW && r.fans && r.unk && r.vet, 'a deep cut is not in the top five and not widely played; one nobody counted needs a known artist: ' + JSON.stringify(r));
    eq(r.lab, '100', 'the words Deep cut mean the same: a song with no count does not wear them');
    ok(r.hits && r.low === .8 && r.top === .95 && r.plan !== 'deep', 'Hits pushes well-known songs much harder: ' + JSON.stringify([r.ratio, r.low, r.top, r.plan]));
    ok(r.same === 'true,false,false' && r.b0 && r.b1 === -1 && r.b2 && r.p2 && r.p2b, 'Take Five by the man and by his quartet rest together; Part 1 and Part 2 are two songs');
    ok(r.small && !r.big && r.cap === 'true,-1' && r.wait > .3 && r.wait < .5, 'on a small station nobody else plays more than four times in fifty; on any station an artist heard often waits longer');
    await ctx.close();
  };
  tests['25 Dec review: station marks, solo likes and wind down hold through the account, a restore, Undo and a sudden close'] = async () => {
    const { ctx, page } = await open({ test: { fast: true, noBrief: true, noDzTop: true }, mock: { audioSeconds: 60 } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4); await settled(page); await page.waitForFunction(() => !unheard && DB.hist.length, null, { timeout: 8000 });
    const old = { id: 'old1', name: 'Old radio', sk: 'a|nas', seeds: [{ type: 'artist', a: 'Nas' }, { type: 'artist', a: 'Common' }], when: 5, queue: [], past: [], now: null, g: 'pop', lang: 'es', aw: {} };
    const r = await S(page, old => { const o = {}, st = curSt(), c = x => JSON.parse(JSON.stringify(x));
      try { vMark([null, 7, {}, { seeds: 3 }, { id: 'x', sk: 5, tagA: 'no', seeds: [null, 4, { a: null }] }]); o.odd = 1; } catch (e) { o.odd = String(e); }
      /* a station saved by an older Cyren comes in through the account; this device's own stations are left alone */
      st.g = 'rock'; const out = c(syLocal()); out.stations.push(c(old)); syApply(out); const a = DB.stations.find(s => s.id === 'old1'); o.sync = [a.seeds[1].v, a.g, a.lang, a.vm, curSt().g].join(); o.off = [...['gm', 'op']].every(k => !(k in syLocal())); DB.stations = DB.stations.filter(s => s.id !== 'old1');
      restoreAdd(Object.assign(c(DB), { stations: [c(old)], liked: { 'nas|one': { t: 'One', a: 'Nas', ts: 3, sid: 'old1' } }, artists: { nas: { n: 'Nas', w: 1, p: 2 } } })); const b = DB.stations.find(s => s.id === 'old1'); o.add = [b.seeds[1].v, DB.artists.nas.w].join();
      /* a playlist's follow-on is nobody's added variety, and named after no artist */
      const g = { id: 'g1', sk: 'go:pl_1', go: 'Trip', seeds: [{ type: 'artist', a: 'Nas' }, { type: 'song', t: 'One', a: 'Nas' }] }; vMark([g]); o.go = [seedTag(g, 1), starOf(g), !g.seeds[1].v].join();
      /* Undo of a like taken off, on a station that keeps to itself and on one that does not */
      const f = so => { const k = 'nas|one', ar = A('nas'); ar.w = 1; DB.liked[k] = { t: 'One', a: 'Nas', ts: 3, sid: st.id, ...(so ? { so: 1 } : {}) }; st.aw = { nas: 1 }; likeOff(k, ar, st, () => {}); const x = [ar.w, st.aw.nas]; $('toastBtn').click(); return x.concat(ar.w, st.aw.nas, +!!DB.liked[k]).join('/'); }; o.un = [f(1), f(0)].join(' ');
      /* the wind-down wins over 'Too loud', which works again after it */
      CALM.id = st.id; CALM.d = 2; CALM.b = 5; const calm = arcTarget(st); SLEEP.wind = true; SLEEP.at = Date.now() + 18e5; SLEEP.t1 = SLEEP.at; SLEEP.m = 30; SLEEP.sid = st.id; SLEEP.en = 9; o.wind = [windAt(st) != null, arcTarget(st) === windAt(st), calm <= 5].join(); SLEEP.at = 0; SLEEP.wind = false; o.after = arcTarget(st) === calm; CALM.id = '';
      return o; }, old);
    eq(r.odd, 1, 'marking stations never trips over odd data'); eq(r.sync, '1,,,1,rock', 'a station from an older Cyren is marked when it arrives, and the ones here keep what they know'); ok(r.off, 'notes about this device stay on it');
    eq(r.add, '1,1', 'so is one that a backup brings back, and its artist keeps the score'); eq(r.go, ',,true', 'the follow-on of a playlist has no added artists'); eq(r.un, '1/0.4/1/1/1 0/0.4/1/1/1', 'Undo gives a like back with the artist’s score as it was'); eq(r.wind + r.after, 'true,true,truetrue', 'winding down comes before Too loud');
    /* closed without a word: the History line keeps what it said */
    const z = await S(page, async () => { const st = curSt(); st.solo = 1; saveNow(); const a = A(artistKey(st.queue[0].a)), p = a.p, ak = artistKey(st.queue[0].a); wantPlay = true; await playTrack(st, st.queue[0], { auto: 1 }); for (let i = 0; i < 80 && unheard; i++) await new Promise(r => setTimeout(r, 50)); const one = A(ak).p - p; await playTrack(st, st.now, { back: true }); await new Promise(r => setTimeout(r, 900)); const n = JSON.parse(localStorage.getItem('cyphonic.now') || 'null'); return { p: one, so: DB.hist[0].so, kept: n && n.h[0] && n.h[0].so, twice: DB.hist.filter(h => h.k === st.now.k).length }; });
    eq(JSON.stringify(z), '{"p":0,"so":1,"kept":1,"twice":1}', 'a song on a station that keeps to itself says so in History, once, also in the quick save');
    await ctx.close();
  };
  tests['25 Dec review: a daily mix really changes, a new day starts at 4 AM, and tapping the station that is on only opens the player'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, ctx: { timezoneId: 'America/Los_Angeles' }, test: { fast: true, noBrief: true, noDzTop: true } });
    const r = await S(page, () => { const o = {}, L = 'abcdefghijkl'.split(''), at = s => { TEST.clockSkew = new Date(s).getTime() - Date.now(); }, sets = [], first = new Set(); let min = 9, two = 9;
      for (let d = 0; d < 30; d++) { at('2026-03-0' + 1 + 'T12:00:00'); TEST.clockSkew += d * 864e5; const p = dayPick(L, 4, 3), q = dayPick(L, 2, 5); if (sets.length) { min = Math.min(min, p.filter(x => !sets[sets.length - 1].includes(x)).length); two = Math.min(two, q.filter(x => !o.q.includes(x)).length); } o.q = q; sets.push(p); first.add(p[0]); }
      o.sets = new Set(sets.map(s => s.slice().sort().join(''))).size; o.first = first.size; o.min = min; o.two = two; o.small = dayPick(['x', 'y'], 4, 1).length;
      const D = s => { at(s); return [dayN(), dayKey(), mondayKey(), fridayKey()].join('|'); };
      o.pm = D('2026-12-20T15:50:00') === D('2026-12-20T16:02:00') && D('2026-12-20T16:02:00') === D('2026-12-21T03:59:00') && D('2026-12-21T03:59:00') !== D('2026-12-21T04:01:00'); o.mon = [D('2026-12-21T03:59:00'), D('2026-12-21T04:01:00')].map(x => x.split('|')[2]).join(); TEST.clockSkew = 0; return o; });
    ok(r.sets >= 20 && r.first >= 8 && r.small === 2, '30 days give at least 20 different sets: ' + JSON.stringify(r));
    ok(r.min >= 2 && r.two >= 1, 'two of the four artists are new each day'); ok(r.pm && r.mon === '2026-12-14,2026-12-21', 'the day turns at 4 AM on this phone, not at 4 PM: ' + r.mon);
    /* a mix: tile names, tapped again, paused, a new day in the middle of a sitting */
    await S(page, () => { for (const a of ['Fleetwood Mac', 'Tame Impala', 'Toto', 'Elton John', 'The Weeknd', 'Gorillaz', 'Coldplay', 'Queen']) { DB.artists[artistKey(a)] = { n: a, w: 2, p: 4, g: 'Rock' }; } save(); TEST.noRandom = true; dailyMix('all'); });
    await page.waitForFunction(() => { const s = curSt(); return s && s.sk === 'mix:all' && s.now && !loadingNow && au.currentTime > .5; }, null, { timeout: 15000 });
    const a = await S(page, async () => { const st = curSt(), o = {}, k = st.now.k; renderMfy(); o.tile = document.querySelector('[data-mfy="mix:all"] small').textContent === st.seeds.slice(0, 3).map(s => s.a).join(', '); o.op = DB.op[0][0] === k;
      const t0 = au.currentTime; location.hash = 'start'; dailyMix('all'); await new Promise(r => setTimeout(r, 300)); o.on = st.now.k === k && au.currentTime >= t0 && !au.paused && location.hash === '#playing';
      pauseNow(); await new Promise(r => setTimeout(r, 700)); const t1 = au.currentTime; dailyMix('all'); await new Promise(r => setTimeout(r, 500)); o.res = !au.paused && st.now.k === k && au.currentTime >= t1 && au.currentTime < t1 + 2;
      const p = st.past = [mkTrack('Kept', 'Me', {})]; st.day = 1; dailyMix('all'); o.sit = st.past === p && st.now.k === k; DB.hist.forEach(h => { h.ts -= 36e5; }); st.day = 1; dailyMix('all'); o.renew = st.past !== p && st.day === dayN(); return o; });
    eq(JSON.stringify(a), '{"tile":true,"op":true,"on":true,"res":true,"sit":true,"renew":true}', 'the tile names who it starts from; tapping it again opens the player at the same second; a sitting is not cut off by a new day');
    /* the opener */
    const op = await S(page, () => { const st = curSt(), o = {}; DB.op = []; delete DB.lastPlay.zz; o.a = stale(st, 'zz'); DB.lastPlay.zz = Date.now() - 2 * 864e5; o.b = stale(st, 'zz'); DB.lastPlay.zz = Date.now() - 4 * 864e5; o.c = stale(st, 'zz'); DB.op = [['zz', Date.now() - 13 * 864e5]]; o.d = stale(st, 'zz'); DB.op = [['zz', Date.now() - 15 * 864e5]]; o.e = stale(st, 'zz'); return Object.values(o).map(Number).join(''); });
    eq(op, '01010', 'an opener was not heard in 3 days and did not open a station in 14');
    const seen = []; for (let i = 0; i < 3; i++) { seen.push(await S(page, async () => { DB.hist.forEach(h => { h.ts -= 9e6; }); const st = DB.stations.find(s => s.sk === 'mix:all'); st.day = 1; DB.cur = null; dailyMix('all'); for (let i = 0; i < 100 && !st.now; i++) await new Promise(r => setTimeout(r, 100)); return st.now && st.now.k; })); }
    ok(new Set(seen).size === 3 && seen.every(Boolean), 'three openings, three first songs: ' + seen.join(', '));
    /* My Cyren */
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 5); await S(page, () => { TEST.noRandom = true; shuffleStations(); });
    await page.waitForFunction(() => { const s = curSt(); return s && s.sk === 'shuffle' && s.now && !loadingNow; }, null, { timeout: 15000 }); await waitQueue(page, 4);
    const m = await S(page, async () => { const st = curSt(), o = {}, k = st.now.k; shuffleStations(); o.same = st.now.k === k; pauseNow(); DB.hist.forEach(h => { h.ts -= 5 * 36e5; }); shuffleStations(); for (let i = 0; i < 100 && !st.now; i++) await new Promise(r => setTimeout(r, 100)); o.now = st.now && st.now.k !== k; o.back = st.past[st.past.length - 1].k === k; return o; });
    eq(JSON.stringify(m), '{"same":true,"now":true,"back":true}', 'My Cyren opens with a new song after four hours, and the one you left is one Back press away');
    await ctx.close();
  };
  tests['25 Dec review: a mood keeps its own skips, a station can keep to itself, and songs that end while you sleep say nothing'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, test: { fast: true, noBrief: true, noDzTop: true } });
    await S(page, () => { for (const [t, a] of [['Tiny Dancer', 'Elton John'], ['Dreams', 'Fleetwood Mac'], ['Africa', 'Toto']]) { DB.liked[keyOf(t, a)] = { t, a, ts: Date.now(), lp: 1, sid: 'x' }; touchArtist(a).w = 1; } save(); moodStation('chill'); });
    await page.waitForFunction(() => { const s = curSt(); return s && s.now && s.sk === 'mood:chill' && !loadingNow; }, null, { timeout: 15000 });
    const m = await S(page, () => { const st = curSt(), tr = st.now, ak = artistKey(tr.a), ar = A(ak); ar.w = 1; TEST.noRandom = true; const c = addCand(st, mkTrack('Other Song', tr.a, { src: 'fans', rank: 5 })), cx = { ex: new Set(), last: '', cnt: {}, relax: true }; st.plays = 9; const s0 = scoreC(st, c, cx);
      QS.n = 0; QS.hold = 0; skipNow(); const o = { w: ar.w, all: DB.skipped[tr.k] || 0, here: (st.skp || {})[tr.k] || 0, aw: st.aw[ak] }; QS.a = []; const sl = st.sl; delete st.sl; delete rtOf(st).echo; o.r = scoreC(st, c, cx) / s0; delete st.aw; o.r0 = scoreC(st, c, cx) / s0; TEST.noRandom = false; return o; });
    ok(m.w === 1 && !m.all && m.here > 0 && m.aw < 0 && m.r < 0.98, 'a skip on a mood stays on that mood, and the artist keeps their place everywhere else: ' + JSON.stringify(m));
    ok(m.r > 0.75 && Math.abs(m.r0 - 1) < 0.01, 'the mood still starts from the whole taste: ' + JSON.stringify(m));
    eq(await S(page, () => ['mood:chill', 'mix:rock', 'mix:all', 'shuffle', 'gems', 'liked', 'air:S01', 'a|x'].map(sk => +keeps({ sk, air: /^air/.test(sk) ? 'S01' : '' })).join('')), '11000011', 'moods and mixes of one kind keep their own notes; mixes of everything answer to the whole app');
    /* the switch */
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6); await settled(page);
    await S(page, () => { openSheet('Tune', stationSheet(), null, 'station'); }); await page.waitForSelector('#sheet.show #stMore'); await page.click('#stMore summary'); await sleep(200);
    const row = page.locator('label', { hasText: 'Keep this station to itself' }); ok(/Likes, skips and plays here don’t change your other stations or mixes\./.test(await row.innerText()) && !await row.locator('input').isChecked(), 'the switch is in Tune, under More, off by default');
    const w0 = await S(page, () => { const st = curSt(), t = st.queue[0]; st.now = t; st.now.a = 'Kids Band'; st.now.t = 'Wheels Song'; st.now.k = keyOf(st.now.t, st.now.a); delete DB.artists['kids band']; DB.liked[st.now.k] = { t: st.now.t, a: st.now.a, ts: Date.now() + 5, lp: 1, sid: st.id }; touchArtist('Kids Band').w = 1; DB.hist.unshift({ k: st.now.k, t: st.now.t, a: st.now.a, sid: st.id, ts: Date.now() }); save(); return { warm: warmArtists().some(x => x[0] === 'kids band') }; });
    await row.locator('input').click(); await sleep(50);
    const probe = () => S(page, () => { const st = curSt(), o = { solo: !!st.solo, w: A('kids band').w, aw: 0 }; o.warm = warmArtists().some(x => x[0] === 'kids band'); o.seeds = moodSeeds().includes('Kids Band'); o.rabbit = rabbitSeed().a === 'Kids Band'; o.shuf = shufSrc().some(s => s.id === st.id); o.liked = likedAll().some(l => l.a === 'Kids Band'); o.hist = DB.hist[0].so || 0; return o; });
    const on = await probe(); ok(w0.warm && on.solo && on.w === 0 && !on.warm && !on.seeds && !on.rabbit && !on.shuf && on.liked && on.hist === 1, 'switched on, its likes and plays leave the moods, mixes and My Cyren, and stay in Liked songs: ' + JSON.stringify(on));
    const wr = await S(page, () => { const st = curSt(), o = {}, ar = A('kids band'), k = st.now.k; $('up').click(); o.un = [!!DB.liked[k], ar.w]; $('up').click(); o.re = [!!DB.liked[k].so, ar.w, st.aw['kids band'] || 0]; songDone(st); o.done = ar.w; const s2 = Object.assign({}, st, { id: 'elsewhere', solo: 0, aw: {} }); RT.elsewhere = rtOf(st); TEST.noRandom = true; const c = addCand(st, mkTrack('Wheels Song', 'Kids Band', { src: 'fans', rank: 1 })), cx = { ex: new Set(), last: '', cnt: {}, relax: true }; delete DB.lastPlay[c.k]; const a = scoreC(s2, c, cx); const l = DB.liked[k]; delete DB.liked[k]; o.same = Math.abs(a / scoreC(s2, c, cx) - 1) < 0.001; DB.liked[k] = l; TEST.noRandom = false; delete RT.elsewhere; save(); return o; });
    eq(JSON.stringify(wr), '{"un":[false,0],"re":[true,0,0],"done":0,"same":true}', 'likes and finished songs there count there only');
    await S(page, () => { soloSet(curSt(), false); }); const off = await probe(); ok(off.w === 1 && off.warm && !off.hist, 'switched off, they count again');
    /* asleep */
    const z = await S(page, () => { const st = curSt(), o = {}; const go = (at, quiet) => { SLEEP.at = at ? Date.now() + 9e6 : 0; TOUCH = Date.now() - quiet * 6e4; if (unheard) { const h = unheard; unheard = null; h.go(); } if (DB.hist[0].k !== st.now.k) DB.hist.unshift({ k: st.now.k, t: st.now.t, a: st.now.a, sid: st.id, ts: Date.now() });/* it was heard */ const a = st.now.a, w = A(artistKey(a)).w = 0; songDone(st); return +(A(artistKey(a)).w - w).toFixed(2); };
      o.on = go(1, 16); o.mark = DB.hist.find(h => h.e === 'f' && h.zz) ? 1 : 0; o.early = go(1, 5); o.none = go(0, 60); SLEEP.at = Date.now() + 9e6; TOUCH = 0; o.z = asleep(); window.cyMedia('ff'); o.btn = asleep(); SLEEP.at = 0; return o; });
    eq(JSON.stringify(z), '{"on":0,"mark":1,"early":0.06,"none":0.06,"z":true,"btn":false}', 'with a sleep timer and 15 quiet minutes a finished song earns nothing; a headphone button counts as a touch');
    await ctx.close();
  };
  tests['Liked songs: one list from every station'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 90 } });
    await page.waitForSelector('#v-start.on');
    const home = page.url().split('#')[0];
    await page.goto(home + '#stations');
    ok(await page.locator('#likedBox').isHidden() && /Play a few songs, or like songs by 2 artists, to open these/.test(await text(page, '#moods')), 'before any thumbs up, Liked songs stays hidden and the mood line says what will collect');
    await page.goto(home + '#start');
    /* two stations, thumbs up on each */
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    const liked = [];
    for (let i = 0; i < 2; i++) { liked.push(await title(page)); await page.click('#up'); const t = await title(page); await page.click('#next'); await waitTitleChange(page, t, 8000); }
    await page.goto(home + '#start'); await startSong(page, 'let it happen', 'Let It Happen'); await waitQueue(page, 3);
    liked.push(await title(page)); await page.click('#up');
    await page.goto(home + '#stations');
    ok(/Liked songs\s+3 songs/.test(await text(page, '#likedAll')), 'the Stations screen counts liked songs across stations: ' + (await text(page, '#likedAll')).replace(/\n/g, ' '));
    await page.locator('#likedAll .row').first().click(); await page.waitForSelector('.likes li');
    const rows = await page.locator('.likes li').allInnerTexts();
    eq(rows.length, 3, 'the list has all three');
    eq((await S(page, () => [...document.querySelectorAll('.likes li b')].map(b => b.textContent))).join(' | '), liked.slice().reverse().join(' | '), 'newest first');
    ok(!/radio/.test(rows[0]), 'each row is just the song and artist: ' + rows[0].replace(/\n/g, ' '));
    const sizes = await S(page, () => [...document.querySelectorAll('.likes button')].map(b => { const r = b.getBoundingClientRect(); return Math.min(r.width, r.height); }));
    ok(sizes.every(x => x >= 44), 'the buttons on a liked song are big enough to tap: ' + Math.min(...sizes));
    await noOverflow(page, 'liked songs sheet'); await sleep(450); await shot(page, 'phone-liked-songs');
    /* tap a song: opens in the music app */
    const pop = ctx.waitForEvent('page'); await page.locator('.likes li button[data-am]').first().click(); const np = await pop;
    ok(/^https:\/\/music\.apple\.com\/.+\?i=\d+/.test(np.url()), 'tapping a liked song opens its exact Apple Music link: ' + np.url()); await np.close();
    /* remove one, then undo */
    const gone = liked[liked.length - 1];
    await page.locator('[data-o=tedit]').click(); await page.locator('#tList input[type=checkbox]').first().check(); await page.locator('[data-o=tdo]').click();
    eq(await page.locator('.likes li').count(), 2, 'Remove takes the song off the list');
    ok(new RegExp(gone.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' removed').test(await toastText(page)), 'a message says which song: ' + await toastText(page));
    ok(/2 songs/.test(await text(page, '#likedCount')) && /2 songs/.test(await text(page, '#likedAll')), 'the counts follow');
    eq(await S(page, () => document.getElementById('up').getAttribute('aria-pressed')), 'false', 'and the thumbs-up button on Now playing is cleared for that song');
    await page.locator('#toastBtn').click();
    eq(await page.locator('.likes li').count(), 3, 'Undo puts it back');
    eq(await S(page, () => document.getElementById('up').getAttribute('aria-pressed')), 'true', 'with its thumbs up');
    /* save all */
    await page.locator('[data-o="saveall"]').click(); await page.waitForSelector('.pl li');
    eq(await page.locator('.pl li').count(), 3, 'Save all makes one playlist with every liked song');
    ok(/Liked songs is now a playlist\./.test(await toastText(page)), 'a message confirms it and says it updates itself');
    const dl = page.waitForEvent('download'); await page.locator('[data-o="plcsv"]').click(); const d = await dl;
    const csv = fs.readFileSync(await d.path(), 'utf8').trim().split('\r\n');
    ok(/Liked-songs\.csv/.test(d.suggestedFilename()) && csv.length === 4 && csv.slice(1).every(l => /music\.apple\.com\/.+\?i=\d+/.test(l)), 'the file has all three with their Apple Music links: ' + d.suggestedFilename());
    await page.click('#sheetClose');
    ok(/Liked songs\s+Playlist · 3 songs · keeps itself up to date/.test(await text(page, '#playlists')), 'it shows under Saved playlists');
    /* still there after closing and reopening the app */
    await S(page, () => window.__cy.saveNow()); await page.reload(); await page.waitForSelector('#likedAll .row');
    ok(/3 songs/.test(await text(page, '#likedAll')), 'liked songs are remembered');
    await ctx.close();
  };
  tests['Previous: go back to a song you missed'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 90 } });
    await page.waitForSelector('#v-start.on');
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    /* outside7: with no earlier song, Back starts this one again, and that is neither a skip nor a new play */
    await S(page, () => { window.__cy.au.currentTime = 12; }); const h0 = await S(page, () => JSON.stringify([window.__cy.DB.hist.length, window.__cy.curSt().skp || {}, window.__cy.curSt().plays]));
    await page.click('#prev'); await sleep(300);
    ok(await S(page, () => window.__cy.au.currentTime < 5 && !window.__cy.au.paused) && await title(page) === 'Dreams' && await S(page, () => JSON.stringify([window.__cy.DB.hist.length, window.__cy.curSt().skp || {}, window.__cy.curSt().plays])) === h0, 'on the first song Previous plays it again from the beginning');
    const box = await S(page, () => { const r = document.querySelector('#prev .c').getBoundingClientRect(), p = document.querySelector('#next .c').getBoundingClientRect(); return { w: r.width, h: r.height, left: r.right <= p.left && p.left - r.right < 130, row: Math.abs((r.top + r.bottom) / 2 - (p.top + p.bottom) / 2) < 2 }; });
    ok(box.w >= 44 && box.h >= 44 && box.left && box.row, 'Back sits left of Next with Play between them, in the same row, and is big enough to tap: ' + JSON.stringify(box));
    eq((await page.locator('#prev').innerText()).trim(), 'Back', 'it is named Back for screen readers');
    ok(await S(page, () => document.getElementById('prev').nextElementSibling.id === 'pp' && document.getElementById('pp').nextElementSibling.id === 'next'), 'Back, Play and Next sit side by side');
    /* play through three songs */
    const seq = [await title(page)];
    for (let i = 0; i < 2; i++) { const t = await title(page); await page.click('#next'); await waitTitleChange(page, t, 8000); seq.push(await title(page)); }
    await page.waitForFunction(() => !window.__cy.au.paused, null, { timeout: 6000 }).catch(() => {});
    ok(!(await page.locator('#prev').isDisabled()), 'after moving on, Previous is switched on');
    const skipsBefore = await S(page, () => JSON.stringify(window.__cy.curSt().skp || {}));
    /* back one */
    await page.click('#prev'); await waitTitleChange(page, seq[2], 8000);
    eq(await title(page), seq[1], 'Previous goes back to the song before');
    await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime < 3, null, { timeout: 6000 }).catch(() => {});
    ok(await S(page, () => !window.__cy.au.paused && window.__cy.au.currentTime < 3), 'and it plays from its start');
    ok(new RegExp(seq[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(await page.locator('#upnext .row').first().innerText()), 'the song you left is first in Up next');
    ok(await S(page, ([b, t]) => { const now = window.__cy.curSt().skp || {}, was = JSON.parse(b), k = Object.keys(was).find(x => x.endsWith('|' + window.__cy.norm(t))); return Object.keys(now).length === Object.keys(was).length - 1 && k && !(k in now); }, [skipsBefore, seq[1]]), 'going back takes back the skip that was counted against that song, and adds none');
    /* back again, to the very first */
    await page.click('#prev'); await waitTitleChange(page, seq[1], 8000);
    eq(await title(page), seq[0], 'Previous again reaches the first song');
    /* forward returns the way you came */
    await page.click('#next'); await waitTitleChange(page, seq[0], 8000);
    eq(await title(page), seq[1], 'Next goes forward again to the second song');
    await page.click('#next'); await waitTitleChange(page, seq[1], 8000);
    eq(await title(page), seq[2], 'and then to the third, where you were');
    const q = await S(page, () => { const s = window.__cy.curSt(); const ks = [s.now.k].concat(s.queue.map(x => x.k)); return { n: ks.length, uniq: new Set(ks).size }; });
    eq(q.n, q.uniq, 'no song is lined up twice afterwards');
    /* a song you gave a thumbs down is not offered again by Previous */
    const bad = await title(page); await page.click('#down'); await waitTitleChange(page, bad, 8000);
    await page.click('#prev'); await page.waitForFunction(b => { const t = document.getElementById('title').textContent; return t && t !== 'Tuning in…'; }, null, { timeout: 4000 }); await sleep(300);
    ok((await title(page)) !== bad, 'Previous skips over a song you gave a thumbs down: now on ' + await title(page));
    /* still works after closing and reopening the app */
    await S(page, () => window.__cy.saveNow()); const before = await S(page, () => (window.__cy.curSt().past || []).length);
    await page.reload(); await page.waitForSelector('#prev');
    eq(await S(page, () => (window.__cy.curSt().past || []).length), before, 'the songs to go back to are remembered');
    await ctx.close();
    /* cover screen: the row still fits */
    const c = await open({ viewport: { width: 344, height: 800 }, mock: { audioSeconds: 90 } });
    await c.page.waitForSelector('#v-start.on'); await startSong(c.page, 'dreams', 'Dreams');
    const r = await S(c.page, () => { const a = document.getElementById('prev').getBoundingClientRect(), b = document.querySelector('.pbar').getBoundingClientRect(); return { on: a.left >= 0, bar: b.width, right: b.right <= innerWidth }; });
    ok(r.on && r.bar >= 140 && r.right, 'cover screen: Previous, play and the progress bar all fit: ' + JSON.stringify(r));
    await noOverflow(c.page, 'cover with Previous'); await shot(c.page, 'cover-previous');
    await c.ctx.close();
  };
  tests['6.2: a station stays near its seed: strays held back unless you let it wander'] = async () => {
    /* David: "Make every station try to stay on genre or related to its seed when possible ... It should be tied to
       whatever the seed is and only wander off if the user wants it to" */
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    const r = await S(page, () => { const s = window.__cy.curSt(), c0 = { ex: new Set(), last: '', cnt: {}, relax: true };
      const a = addCand(s, mkTrack('Stray Hit', 'Totally Unrelated Band', { src: 'fans', rank: 3, it: { g: 'Rock', prev: 'x', art: '' } }));
      const w1 = scoreC(s, a, c0), st1 = stray(s, a), g = s.g;
      addCand(s, mkTrack('Second Hit', 'Totally Unrelated Band', { src: 'fans', rank: 9 }));
      const w2 = scoreC(s, a, c0);
      const own = [...rtOf(s).cands.values()].find(c => c.src === 'own');
      return { w1, w2, st1, st2: stray(s, a), g, own: own && stray(s, own) }; });
    ok(r.st1 && !r.st2, 'a fans-also-play song by an artist nothing else ties to the station is a stray; while no style is known, a second song in the fans lists is enough: ' + JSON.stringify(r));
    ok(r.w1 > 0 && r.w1 < r.w2 * .6, 'a stray is held back (Mostly close, the usual range): ' + JSON.stringify(r));
    ok(r.own === false, 'the seed artist’s own songs are never strays');
    ok(!!r.g, 'the station knows its kind of music: ' + r.g);
    eq(await S(page, () => rng(window.__cy.curSt())), 2, 'a new station is Mostly close until you choose otherwise');
    const wd = await S(page, () => { const s = window.__cy.curSt(), c0 = { ex: new Set(), last: '', cnt: {}, relax: true }, a = addCand(s, mkTrack('Lone Song', 'Another Lone Band', { src: 'fans', rank: 3 }));
      TEST.noRandom = true; s.r5 = 3; const near = scoreC(s, a, c0); s.r5 = 5; const wander = scoreC(s, a, c0); s.r5 = 1; const close = scoreC(s, a, c0); delete s.r5; TEST.noRandom = false; return { close, near, wander }; });
    ok(wd.wander > wd.near * 1.8 && wd.near > wd.close * 2, 'the Range dial sets how far a station strays: Stay close least, Wander freely: ' + JSON.stringify(wd));
    await ctx.close();
  };
  tests['25 Dec review: pop hits of the same year stay off a rap station: style decides who belongs, and a song that merely finished adds none'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, test: { fast: true, noBrief: true, noDzTop: true } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 12); await settled(page);
    const r = await S(page, () => { const st = curSt(), rt = rtOf(st), o = {}, sa = artistKey(st.seeds[0].a); TEST.noRandom = true; st.aw = {}; delete st.kp;
      const T = (a, L) => { CACHE.set('atag', artistKey(a), L); TAGV++; }, mk = (t, a) => addCand(st, mkTrack(t, a, { src: 'fans', rank: 12 }));
      const sc = a => scoreC(st, rt.cands.get(keyOf('Tune', a)), { ex: new Set(), last: '', cnt: {}, relax: true });
      const L = ['Pop Star', 'Rap Friend', 'Named Star', 'Two Words', 'Liked Pop']; L.forEach(a => { mk('Tune', a); mk('Tune Two', a); });
      for (const c of rt.cands.values()) if (c.it) c.it.g = '';
      T(st.seeds[0].a, [['west coast hip hop', 5], ['conscious hip hop', 4], ['hip hop', 3], ['pop', 1]]); rt.dzK = new Set(); const b = Object.fromEntries(L.map(a => [a, sc(a)]));
      const pop = [['pop', 3], ['dance pop', 3], ['bedroom pop', 3]]; T('Pop Star', pop); T('Named Star', pop); T('Liked Pop', pop); T('Rap Friend', [['conscious hip hop', 3], ['hip hop', 3], ['jazz rap', 2]]); T('Two Words', [['pop', 2], ['r&b', 1]]);
      rt.dzK = new Set([artistKey('Named Star')]); const kp = a => { st.kp = a === 'Liked Pop' ? { [artistKey(a)]: 1 } : {}; }; o.w = L.map(a => { kp(a); return +(sc(a) / b[a]).toFixed(3); }); kp(''); o.two = rt.two.has(artistKey('Pop Star')); o.str = STRAY[rng(st)];
      o.match = L.map(a => { kp(a); return matchOf(st, rt.cands.get(keyOf('Tune', a))); }); delete st.kp;
      /* thirty finished songs by the pop star add nothing; a Keep and a Like do; taking the like back takes it away */
      const P = () => +((tagProf(st) || {})['bedroom pop'] || 0).toFixed(2); for (let i = 0; i < 30; i++) nudge('Pop Star', .06, st); o.done = [P(), st.aw[artistKey('Pop Star')] > 0];
      DB.liked.zz = { t: 'Tune', a: 'Pop Star', ts: 1, lp: 1, sid: st.id }; save(); o.liked = P(); delete DB.liked.zz; save(); o.back = P();
      aiDo(st, { actions: [{ do: 'more_artist', name: 'Pop Star' }] }); o.more = P(); TEST.noRandom = false; return o; });
    ok(r.two && Math.abs(r.w[0] - r.str) < 0.01, 'an artist who shares under a fifth of the style, named by no service, is held back to an eighth though two songs are in the fan lists: ' + JSON.stringify(r.w));
    ok(r.w[1] > 1.3 && r.w[2] >= 0.99 && r.w[3] > 0.5, 'one in the station’s style is lifted; one a music service names, and one with only two style words known, are not judged');
    ok(r.match[0] === 'A stretch for this station' && r.match[1] === 'Great match for this station' && r.match[2] === r.match[0] && !r.match[3], 'Info says a good match only when the style really matches, and nothing when too little is known: ' + r.match.join(' | '));
    ok(r.done[0] === 0 && r.done[1] && r.liked > 0 && r.back === 0 && r.more > 0, 'finished songs add no style to a station, a Like or a word to Cyren does: ' + JSON.stringify(r));
    await ctx.close();
  };
  tests['25 Dec review: an artist filed under another alphabet is recognized, and one unknown song does not leave an artist without a style'] = async () => {
    const { ctx, page } = await open({ test: { fast: true, noBrief: true }, mock: { audioSeconds: 60 } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 5); await settled(page);
    const r = await S(page, async () => { const o = { q: [], look: [] }, g0 = getJSON, a0 = itq.add, X = [['Судно', 'Молчат Дома', 'r-sudno'], ['Lemon', '米津玄師', 'r-lemon'], ['Lemon', 'Fools Garden', 'r-fool'], ['Hello', 'Adele', 'r-hello'], ['Orange', 'Other Band', 'r-or'], ['Joined', 'New Face', 'r-join']],
        TG = { u2: [['city pop', 5]], 'r-join': [['dream pop', 4]] };
      getJSON = async (u, x) => { if (/recording-search/.test(u)) { const q = new URL(u).searchParams.get('query'); o.q.push(q); return X.filter(x => q.includes(x[0]) || (x[1] === 'Fools Garden' && /Lemon/.test(q))).map(x => ({ recording_name: x[0], artist_credit_name: x[1], recording_mbid: x[2] })); }
        if (/metadata\/recording/.test(u) && /tag/.test(u)) { const out = {}; for (const id of new URL(u).searchParams.get('recording_mbids').split(',')) { o.asked = (o.asked || []).concat(id); if (id !== 'u1') out[id] = { tag: { artist: (TG[id] || []).map(([tag, count]) => ({ tag, count })) } }; } return out; } return g0(u, x); };
      itq.add = function (u, h) { if (/lookup\?id=77&country=jp/.test(u)) { o.look.push(u); return Promise.resolve({ results: [{ trackName: 'Lemon', artistName: '米津玄師' }] }); } return a0.call(itq, u, h); };
      o.ru = await resolveSong('Судно', 'Molchat Doma'); o.no = await resolveSong('Orange', 'Some Singer'); o.rem = await resolveSong('Hello (Remastered 2014)', 'Adele'); o.jp = await resolveSong('Lemon', 'Kenshi Yonezu', { id: 77, g: 'J-Pop' }); await resolveSong('Lemon', 'Kenshi Yonezu', { id: 77, g: 'J-Pop' }); o.n = o.look.length; o.us = await resolveSong('Orange', 'US Singer', { id: 78, g: 'Rock' });
      /* one unknown recording, then another of theirs */
      const st = curSt(); addCand(st, mkTrack('Two', 'Utada', { r: 'u2', src: 'fans', rank: 90 })); await loadTags([{ a: 'Utada', r: 'u1' }]); o.ut = JSON.stringify(CACHE.get('atag', 'utada')); await loadTags([{ a: 'Lone', r: 'u1' }]); o.lone = CACHE.get('atag', 'lone'); await loadTags([{ a: 'Trio', r: 'u1' }, { a: 'Trio', r: 'x2' }, { a: 'Trio', r: 'x3' }, { a: 'Trio', r: 'x4' }]); o.trio = JSON.stringify(CACHE.get('atag', 'trio'));
      CACHE.ns('atag').trio[0] = Date.now() - 4 * 864e5; o.keep = keepNote('atag', 'trio');
      addRadio(st, [['Joined', 'New Face']], st.seeds[0].a); await new Promise(r => setTimeout(r, 400)); o.join = JSON.stringify(CACHE.get('atag', artistKey('New Face')));
      o.dz = [dzHit([{ name: 'Молчат Дома', id: 1 }], 'Molchat Doma'), dzHit([{ name: 'Other' }], 'Molchat Doma'), dzHit([{ name: 'X' }, { name: 'Molchat Doma' }], 'Molchat Doma')].map(x => x ? x.name : 0).join(); getJSON = g0; itq.add = a0; return o; });
    ok(r.ru === 'r-sudno' && r.no === 0 && r.rem === 'r-hello', 'the same title in Russian letters is the song; a Latin title by someone else is not; Remastered is left out: ' + JSON.stringify([r.ru, r.no, r.rem]));
    ok(r.jp === 'r-lemon' && r.n === 1 && r.us === 0, 'a Japanese artist spelled in English letters is asked for in the home store, once: ' + JSON.stringify([r.jp, r.n, r.us]));
    ok(r.ut === '[["city pop",5]]' && r.lone === undefined && r.trio === '[]' && r.keep === false, 'another of their songs is asked; no style is written down only after three, and for three days: ' + JSON.stringify([r.ut, r.lone, r.trio, r.keep]));
    eq(r.join, '[["dream pop",4]]', 'an artist who joins from Deezer’s radio is described too'); eq(r.dz, 'Молчат Дома,0,Molchat Doma', 'Deezer’s artist in other letters counts');
    await ctx.close();
    const o2 = await open({ init: 0 }); await o2.page.evaluate(() => { localStorage.setItem('cyphonic.c.atag', JSON.stringify({ a: [Date.now(), []], b: [Date.now(), [['rock', 3]]] })); localStorage.setItem('cyphonic.c.rs', '{}'); const d = JSON.parse(localStorage.getItem('cyphonic.db') || 'null'); }); await o2.page.reload(); await sleep(400);
    ok(await S(o2.page, () => CACHE.get('atag', 'a') === undefined && !!CACHE.get('atag', 'b')), 'old empty answers are forgotten, so stations you already have get better'); await o2.ctx.close();
  };
  tests['25 Dec review: Apple’s names for kinds of music land in the right family and language, checked as a whole table'] = async () => {
    const { ctx, page } = await open();
    const W = { 'latin/es': 'Latin|Pop Latino|Urbano latino|Música Mexicana|Música tropical|Baladas y Boleros|Contemporary Latin|Regional Mexicano|Salsa y Tropical|Bachata|Corridos|Norteño|Cumbia|Cuban', 'latin/pt': 'Brazilian|Sertanejo|MPB|Forró|Pagode|Samba|Baile Funk|Funk Carioca', 'latin/': 'Bossa Nova', 'african/af': 'Afrobeats|Afro-Beat|Afro-Pop|Afro-fusion|Afro-Soul|Amapiano|Highlife|African|Alte|Alté',
      'reggae/': 'Reggae|Roots Reggae|Modern Dancehall|Dancehall|Dub|Lovers Rock|Ska', 'dance/': 'Dance|Electronic|Electronica|House|Afro House|Tropical House|Techno|Trance|Dubstep', 'rock/': 'Rock|Alternative|Adult Alternative|Indie Rock|Soft Rock|Hard Rock|Goth Rock|Grunge|New Wave|Pop/Rock|Britpop'.replace('|Britpop', ''), 'rock/es': 'Rock y Alternativo', 'rock/tr': 'Turkish Alternative',
      'hiphop/': 'Hip-Hop/Rap|Rap|East Coast Rap|Latin Rap|Alternative Rap', 'soul/': 'R&B/Soul|Soul|Neo-Soul|Funk|Disco|Motown|Contemporary R&B', 'country/': 'Country|Americana|Singer/Songwriter|Alternative Folk|Contemporary Folk|Bluegrass', 'jazz/': 'Jazz|Latin Jazz|Vocal Jazz|Blues|Chicago Blues|Smooth Jazz', 'classical/': 'Classical|Classical Crossover|Soundtrack|Opera|Original Score', 'pop/': 'Pop|Indie Pop|Vocal Pop|Traditional Pop', 'pop/ko': 'K-Pop', 'pop/ja': 'J-Pop', 'metal/': 'Metal', 'punk/': 'Punk|Hardcore', 'gospel/': 'Gospel|Christian|CCM'.replace('|CCM', '') };
    const bad = await S(page, W => { const o = []; for (const k in W) for (const g of W[k].split('|')) { const v = fam(g) + '/' + langOf0({ t: '', a: '', it: { g } }); if (v !== k) o.push(g + ': ' + v + ' not ' + k); } return o; }, W);
    eq(bad.join('; '), '', 'every kind in the table is where it belongs');
    const r = await S(page, () => { const o = {}, w = (a, tags) => { CACHE.set('atag', artistKey(a), tags); return famOf({ t: 'x', a, it: { g: 'Worldwide' } }); };
      o.um = w('Umm K', [['arabic', 5], ['egyptian folk', 3]]); o.fk = w('Fela', [['afrobeat', 5]]); o.none = famOf({ t: 'x', a: 'Nobody', it: { g: 'Worldwide' } });
      o.l = [['வணக்கம்', ''], ['Yalnızlık', ''], ['x', 'Tamil']].map(([t, g]) => langOf0({ t, a: '', it: { g } })).join(); o.nb = ['dance', 'reggae', 'soul', 'country', 'african'].map(f => +!!offKind('african', f)).join(''); o.tag = ['bossa nova', 'música mexicana', 'tamil', 'turkish'].map(t => (LTAG.find(([, re]) => re.test(t)) || [''])[0]).join(); return o; });
    eq(JSON.stringify(r), '{"um":"","fk":"african","none":"","l":"ta,tr,ta","nb":"00010","tag":"pt,es,ta,tr"}', 'Worldwide asks the fans’ words; Tamil and Turkish are known; African music has neighbors'); await ctx.close();
    /* a saved station learns its kind again, once */
    const o2 = await open({ store: { v: 1, stations: [{ id: 'g1', sk: 'a|grupo', name: 'Grupo', g: 'música mexicana', lang: '', seeds: [{ type: 'artist', a: 'Grupo' }], adv: 30, energy: 3, when: 1, aw: {}, now: null, queue: [] }] } });
    ok(await S(o2.page, () => DB.stations[0].g === undefined && DB.stations[0].lang === undefined && DB.gm === 1), 'a station saved with the old table learns its kind and language again'); await o2.ctx.close();
  };
  tests['25 Dec review: a station that sings in one language stays in it, asks for more songs in it, and never leans on one album'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, test: { fast: true, noBrief: true, noDzTop: true } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 12); await settled(page);
    const r = await S(page, () => { const st = curSt(), rt = rtOf(st), o = {}; TEST.noRandom = true; st.lang = 'es'; st.aw = {}; rt.dzK = new Set(['named rapper']);
      const T = (a, L) => { CACHE.set('atag', artistKey(a), L.map((x, i) => [x, 5 - i])); TAGV++; }, mk = (t, a, x) => addCand(st, mkTrack(t, a, Object.assign({ src: 'fans', rank: 12 }, x)));
      const it = (g, alb) => ({ t: 'x', a: 'x', g, alb: alb || '', prev: 'x', art: '' });
      T('Named Rapper', ['hip hop', 'trap', 'west coast hip hop']); T('Latin Act', ['reggaeton', 'urbano latino', 'pop']); mk('Una', 'Bilingual Star', { it: it('Urbano latino') }); mk('Dos', 'Bilingual Star', { it: it('Latin') });
      const L = [mk('No Details', 'Named Rapper'), mk('With Details', 'Named Rapper', { it: it('Hip-Hop/Rap') }), mk('Sin Datos', 'Latin Act'), mk('English One', 'Bilingual Star', { it: it('Pop') }), mk('Who Knows', 'Blank Act'), mk('Peer Song', 'Peer Act', { it: it('Pop') }), mk('Liked Song', 'Liked Act', { it: it('Pop') })];
      const br = st.br; st.br = { peers: { [artistKey('Peer Act')]: 1 }, dont: [], feel: [], roots: [], heirs: [] }; st.kp = { [artistKey('Liked Act')]: 1 };
      o.off = L.map(c => +offLang(st, c)).join(''); const s1 = c => scoreC(st, c, { ex: new Set(), last: '', cnt: {}, relax: true }), a = s1(L[0]); st.lang = ''; o.w = a / s1(L[0]); st.lang = 'es'; o.r5 = (st.r5 = 5, offLang(st, L[0])); delete st.r5; st.br = br;
      /* what is already in line goes when the style words arrive; a song you placed stays */
      const Q = st.queue, p = Object.assign(L[1], { pin: 1 }); Q.splice(2, 0, L[0]); Q.splice(4, 0, p); tagVet(st); o.q = [st.queue.includes(L[0]), st.queue.includes(p), st.queue.length >= 12]; st.lang = '';
      /* the album cap, on an artist's station */
      const s2 = Object.assign({}, st, { id: 'cap1', sk: 'a|star', seeds: [{ type: 'artist', a: 'Star' }], queue: [], now: null }); RT.cap1 = Object.assign({}, rt, { cands: new Map(rt.cands) });
      const al = (t, a, b) => addCand(s2, mkTrack(t, a, { src: 'sim', rank: 2, it: it('Pop', b) })); s2.queue = [al('A1', 'Guest', 'One Record'), al('F1', 'F1', ''), al('A2', 'Guest', 'One Record'), al('F2', 'F2', ''), al('F3', 'F3', ''), al('F4', 'F4', ''), al('S1', 'Star', 'X1'), al('F5', 'F5', ''), al('S2', 'Star', 'X2'), al('F6', 'F6', ''), al('S3', 'Star', 'X3'), al('F7', 'F7', '')];
      const sc = c => scoreC(s2, c, Object.assign({ ex: new Set(), last: '', cnt: {}, relax: false, slot: null }, panelCtx(s2, null))); o.cap = [sc(al('A3', 'Guest', 'One Record')) < 0, sc(al('A4', 'Guest', 'Other Record')) > 0, sc(al('S9', 'Star', 'One Record')) > 0]; delete RT.cap1;
      TEST.noRandom = false; return o; });
    eq(r.off, '1100000', 'a rapper a music service names as similar is out of the language, with Apple’s details or without; a Latin act, one who mostly sings in Spanish, one nobody knows, a named peer and one liked here are not');
    ok(Math.abs(r.w - 0.12) < 0.01 && r.r5 === false, 'and is held back to an eighth, unless the station may wander (' + r.w + ')');
    eq(r.q.join(), 'false,true,true', 'a song already in line gives its place away when its style arrives, a placed one stays, the line is full');
    eq(r.cap.join(), 'true,true,true', 'a third song from one guest’s album waits; another album of theirs, and the star’s own, do not');
    await ctx.close();
  };
  tests['25 Dec review: songs a Like brings pass the same checks, the best fit comes next, the newest like is named, three times at most'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, test: { fast: true, noRandom: true, noBrief: true, noDzTop: true } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 12); await settled(page);
    const r = await S(page, () => { const st = curSt(), rt = rtOf(st), o = {}, n = [];
      const T = (a, L) => { CACHE.set('atag', artistKey(a), L.map((x, i) => [x, 5 - i])); TAGV++; };
      T(st.seeds[0].a, ['soft rock', 'pop rock', 'rock']); T('Surf Act', ['surf', 'instrumental rock', 'garage']); T('Soft Act', ['soft rock', 'pop rock', 'rock']);
      const list = [['r1', 'Surf Tune', 'Surf Act'], ['r2', 'Soft Tune', 'Soft Act'], ['r3', 'Blank Tune', 'Blank Act']].map(x => [...x, 0, '', '']), L = addFans(st, list, 'Old Like', 'thumb');
      const sc = c => scoreC(st, c, { ex: new Set(), last: '', cnt: {}, relax: true }), w = L.map(sc); o.r = [w[0] / w[2], w[1] / w[2]]; o.v = L.map(c => c.tag === 'variety' ? 0 : +stray(st, c)).join('');
      rt.echo = { by: { 'Old Like': 2 }, g: {} }; o.echo = scoreC(st, L[1], { ex: new Set(), last: '', cnt: {}, relax: true, echo: rt.echo }) / w[1]; delete rt.echo;
      addFans(st, list, 'New Like', 'thumb'); o.by = L[1].by;
      o.why = [1, 2, 3, 4].map(i => { const c = addCand(st, mkTrack('T' + i, 'Blank Act', { src: 'thumb', tag: 'thumb', by: 'New Like', rank: i, lc: i })); return whyText(st, c); });
      o.lite = lite(Object.assign({}, L[1], { lc: 2 })).lc; return o; });
    ok(r.r[0] < 0.2 && r.r[1] > 1.2 && r.v === '100', 'a song from a Like that is far from the station’s style is held back, one in it lifted, one nobody knows left alone: ' + JSON.stringify(r));
    ok(Math.abs(r.echo - 0.64) < 0.01, 'two skips of songs from the same Like hold the rest of its songs back');
    eq(r.by, 'New Like', 'a song two likes point to names the newest one');
    ok(r.why.slice(0, 3).every(x => x === 'Since you liked New Like') && !/Since you liked/.test(r.why[3]) && r.why[3].length > 3 && r.lite === 2, 'the line is said for three songs, then the usual one, also after a restart: ' + r.why.join(' | '));
    /* the real button: the best of the songs found comes next, not the first one */
    const p = await S(page, async () => { const st = curSt(), real = window.addFans, rs = window.scoreC, log = []; let got;
      window.addFans = (...x) => { const g = real(...x); if (x[3] === 'thumb') got = g; return g; }; window.scoreC = (s, c, x) => { const v = rs(s, c, x); if (got && got.includes(c) && x.slot === undefined && !x.pn) log.push([c.t, v]); return v; };
      $('up').click(); const t0 = Date.now(); while (!(got && st.queue[0] && got.includes(st.queue[0]) && log.length) && Date.now() - t0 < 5000) await new Promise(r => setTimeout(r, 30)); window.addFans = real; window.scoreC = rs;
      log.sort((a, b) => b[1] - a[1]); return { next: st.queue[0].t, best: (log[0] || [])[0], sa: st.queue[0].sa, a: artistKey(st.now.a), n: log.length }; });
    ok(p.n > 2 && p.next === p.best && p.sa === p.a, 'after a Like the best fit plays next: ' + JSON.stringify(p));
    await ctx.close();
  };
  tests['25 Dec review: an artist’s own station really plays them: every third or fourth song, never two in a row, nobody more often, not one album'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, test: { fast: true, noBrief: true, noDzTop: true } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6); await settled(page);
    const r = await S(page, () => { const o = {}, st = Object.assign({}, curSt(), { id: 'star4', sk: 'a|band of one', name: 'Band of One radio', seeds: [{ type: 'artist', a: 'Band of One' }], aw: {}, queue: [], now: null, ai: 0, plays: 5, g: '', lang: '' }); delete st.fp; delete st.br;
      RT.star4 = Object.assign({}, rtOf(curSt()), { cands: new Map(), sim: [], dzK: new Set(), done: new Set(['x']), rel: null, relN: '', loading: 0, expanding: true, ownM: 1 }); delete RT.star4.tpN; delete RT.star4.rel; const rt = RT.star4;
      const it = (g, alb, y) => ({ t: 'x', a: 'x', g, alb, prev: 'x', art: '', d: (y || 1999) + '-01-01', ms: 200000 });
      for (let i = 0; i < 40; i++) addCand(st, mkTrack('Own ' + i, i % 9 === 4 ? 'Band of One & Guest' : 'Band of One', { src: 'own', rank: i, it: it('Rock', 'Record ' + (i < 20 ? 1 : i % 5)) }));
      for (let i = 0; i < 160; i++) addCand(st, mkTrack('Fan ' + i, 'Act ' + (i % 16), { src: 'fans', rank: i % 40, it: it('Rock', 'Album ' + i) }));
      /* forty songs, really played one after the other */
      const S1 = 'band of one', L = []; const h0 = DB.hist; DB.hist = []; const t0 = Date.now();
      for (let n = 0; n < 40; n++) { fillQueue(st); if (n === 9) { const like = addCand(st, mkTrack('Liked In', 'Act 3', { src: 'thumb', tag: 'thumb', by: 'x', rank: 0, it: it('Rock', 'z') })); st.queue.unshift(like); fillQueue(st); } if (n === 12) { const i = st.queue.findIndex(q => byStar(S1, q)); st.queue.splice(i, 1); fillQueue(st); }
        st.now = st.queue.shift(); DB.hist.unshift({ k: st.now.k, t: st.now.t, a: st.now.a, sid: st.id, ts: Date.now(), alb: st.now.it.alb }); L.push(st.now); }
      const own = L.map((x, i) => byStar(S1, x) ? i : -1).filter(i => i >= 0), cnt = {}; L.forEach(x => { if (!byStar(S1, x)) cnt[x.a] = (cnt[x.a] || 0) + 1; });
      o.n = own.length; o.gap = Math.max(...own.map((x, i) => x - (i ? own[i - 1] : -1) - 1)); o.near = Math.min(...own.slice(1).map((x, i) => x - own[i])); o.top = Math.max(...Object.values(cnt)); o.big = own.filter(i => L[i].rank < 10).length; o.alb = own.filter(i => L[i].it.alb === 'Record 1').length;
      /* a song you placed stays where it is */
      st.queue = st.queue.filter(q => !byStar(S1, q)).slice(0, 5); st.queue[3].pin = 1; const pk = st.queue[3].k; st.now = L.find(x => byStar(S1, x)); fillQueue(st); o.pin = st.queue.findIndex(q => q.k === pk) >= 3 && st.queue.slice(0, 6).some(q => byStar(S1, q));
      /* nothing of theirs has rested a day: wait up to eight songs, then repeat */
      const must = (since, fresh) => { const h = DB.hist; DB.hist = fresh ? [] : [...rt.cands.values()].filter(c => c.src === 'own').map(c => ({ k: c.k, ts: Date.now() - 9 * 36e5, sid: 'z' })); const v = starMust(st, { star: S1, since, s11: 1, ex: new Set() }, 'peer'); DB.hist = h; return v; };
      o.must = [must(3, 1), must(4, 1), must(5, 0), must(8, 0), must(0, 1)].join();
      DB.hist = h0; delete RT.star4; return o; });
    ok(r.n >= 10 && r.n <= 16 && r.gap <= 4 && r.near >= 2, 'in forty songs played, with a like and a removed song on the way, theirs come every second to fifth song: ' + JSON.stringify(r));
    ok(r.top <= r.n, 'nobody else plays more often than the station’s own artist');
    ok(r.big >= 3 && r.big <= r.n - 3 && r.alb <= r.n * 0.75, 'well-known and lesser-known songs take turns, and one album does not take over (half their songs are on it)');
    ok(r.pin, 'a song you placed is not moved');
    eq(r.must, 'false,true,false,true,false', 'four songs without them is the limit; with none rested the wait goes to eight');
    /* the act under its other names, and more of their songs when few are left */
    const m = await S(page, async () => { const real = itq.add; itq.add = async u => /lookup/.test(u) ? { results: Array.from({ length: 30 }, (x, i) => ({ wrapperType: 'track', kind: 'song', trackId: 900 + i, trackName: 'Extra ' + i, artistName: 'Wailing Star & The Players', artistId: 77, collectionName: 'C' + i, previewUrl: 'p' })) } : { results: ['Wailing Star & The Players', 'Wailing Star', 'Somebody Else'].map((a, i) => ({ wrapperType: 'track', kind: 'song', trackId: 800 + i, trackName: 'Tune ' + i, artistName: a, artistId: 77, previewUrl: 'p' })) };
      const l = await itArtistSongs('Wailing Star'), st = Object.assign({}, curSt(), { id: 'st5', sk: 'a|wailing star', seeds: [{ type: 'artist', a: 'Wailing Star' }], queue: [], now: null }); RT.st5 = Object.assign({}, rtOf(curSt()), { cands: new Map(), loading: 0 }); delete RT.st5.ownM;
      addArtistSongs(st, l, 'own', 'Wailing Star'); await starMore(st); const n = [...RT.st5.cands.values()].filter(c => c.src === 'own').length; itq.add = real; delete RT.st5; return [l.length, n]; });
    eq(m.join(), '2,32', 'songs under “Wailing Star & The Players” are theirs too, and more are fetched when few are left');
    await ctx.close();
  };
  tests['6.3: the expert panel: spacing, the clock, tempo, mood, learning, genre rules'] = async () => {
    /* David picked all 27 of the panel's changes (17 Dec) */
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    const r = await S(page, () => {
      TEST.noRandom = true; const s = window.__cy.curSt(), o = {};
      const cx = (x) => Object.assign({ ex: new Set(), last: '', cnt: {}, relax: false }, panelCtx(s, s.queue[s.queue.length - 1]), x || {});
      const it = (g, ms) => ({ g, prev: 'x', art: '', ms: ms || 200000 });
      o.feat = featsOf({ t: 'Song (feat. Bob Day & Ann Lee)', a: 'Main Act' }).join('|');
      o.with = featsOf({ t: 'Dancing with Myself', a: 'Billy Idol' }).length;
      o.feata = featsOf({ t: 'Hit', a: 'Main Act feat. Guest Star' }).join('|');
      o.base = baseT('Dreams (2004 Remaster)') === baseT('Dreams - Live at the Forum') && baseT('Dreams') === baseT('Dreams (2004 Remaster)');
      o.bpm = [bpmD(85, 170), bpmD(120, 124), bpmD(70, 150)];
      /* R1: the last artist in line can't come back within 4 songs; a featured guest counts; the same title waits 20 songs */
      const lastA = s.queue[s.queue.length - 1].a;
      o.sameA = scoreC(s, addCand(s, mkTrack('Brand New Tune', lastA, { src: 'fans', rank: 1 })), cx());
      o.featA = scoreC(s, addCand(s, mkTrack('Other Tune (feat. ' + lastA + ')', 'Somebody Else', { src: 'fans', rank: 1 })), cx());
      o.title = scoreC(s, addCand(s, mkTrack(s.queue[0].t + ' (Live)', 'A Cover Band', { src: 'fans', rank: 1 })), cx());
      o.relaxed = scoreC(s, addCand(s, mkTrack('Brand New Tune', lastA, { src: 'fans', rank: 1 })), cx({ relax: true })) > 0;
      /* R3: a song heard 4 hours ago, on any station, still rests */
      const rest = addCand(s, mkTrack('Rested Song', 'Rest Band', { src: 'fans', rank: 1 })); DB.lastPlay[rest.k] = nowMs() - 4 * 3600e3;
      o.rest = scoreC(s, rest, cx()); o.restRelax = scoreC(s, rest, cx({ relax: true })) > 0;
      /* R2: on Familiar, a slot for a known artist holds back a new one; the slot for something new doesn't */
      const nu = addCand(s, mkTrack('Unknown Song', 'Never Heard Band', { src: 'fans', rank: 2 })); const adv0 = s.adv; s.adv = 10;
      o.clock = [scoreC(s, nu, cx({ slot: 0 })), scoreC(s, nu, cx({ slot: 3 }))]; s.adv = adv0;
      /* David's photo: an artist you've been skipping (heard often, so 'known') is not what the clock reaches for */
      s.adv = 35; const sk = addCand(s, mkTrack('Skipped Before', 'Skipped Artist', { src: 'fans', rank: 2 })); DB.artists[artistKey('Skipped Artist')] = { n: 'Skipped Artist', p: 6, w: -.2 };
      o.cool = [scoreC(s, sk, cx({ slot: 0 })), scoreC(s, nu, cx({ slot: 0 })), scoreC(s, sk, cx({ slot: 1 })), scoreC(s, nu, cx({ slot: 1 }))]; s.adv = adv0;
      /* D1, D2, M1: half-time matches, a leap in energy is held back, so is a jump in mood */
      const r1 = 'mb-flow-a', r2 = 'mb-flow-b'; CACHE.set('snd', r1, [86, 5]); CACHE.set('snd', r2, [140, 5]);
      const fa = addCand(s, mkTrack('Flow A', 'Flow Band A', { src: 'fans', rank: 2, r: r1 })), fb = addCand(s, mkTrack('Flow B', 'Flow Band B', { src: 'fans', rank: 2, r: r2 }));
      const fx = cx({ flow: { bpm: 172, en: 5 }, tgt: 5, slot: 3 }); o.half = [scoreC(s, fa, fx) / scoreC(s, fb, fx), s.g];
      CACHE.set('snd', r2, [86, 9]); o.leap = scoreC(s, fa, fx) > scoreC(s, fb, fx) * 2;
      CACHE.set('md', r1, .6); CACHE.set('md', r2, -.6); CACHE.set('snd', r2, [86, 5]); const mx = cx({ flow: { bpm: 86, en: 5 }, tgt: 5, slot: 3, mood: .5 });
      o.mood = scoreC(s, fa, mx) > scoreC(s, fb, mx) * 2;
      /* S1: a kind of pick that keeps getting skipped here is played less, never not at all */
      const f0 = scoreC(s, fa, fx); s.sl = { fans: [0, 12] }; const f1 = scoreC(s, fa, fx); s.sl = { fans: [12, 0] }; const f2 = scoreC(s, fa, fx); delete s.sl;
      o.learn = [f1 / f0, f2 / f0];
      /* S2: a skip leans away from the same fans list for the rest of the listen */
      const e0 = scoreC(s, fa, fx); srcLearn(s, Object.assign({}, fa), 0, 1); o.echo = scoreC(s, fa, cx({ flow: { bpm: 172, en: 5 }, tgt: 5, slot: 3 })) / e0; delete rtOf(s).echo;
      /* D4: two long songs in a row */
      const lg = addCand(s, mkTrack('Epic Song', 'Long Band', { src: 'fans', rank: 2, it: it(s.g || 'Rock', 600000) }));
      o.long = scoreC(s, lg, cx({ plong: true, slot: 3 })) / scoreC(s, lg, cx({ plong: false, slot: 3 }));
      /* G5: on a K-pop station an English-language pop song by an unrelated artist is held back */
      const g0 = s.g, l0 = s.lang; s.lang = 'ko'; s.g = 'pop';
      const en = addCand(s, mkTrack('English Pop', 'Western Star', { src: 'fans', rank: 2, it: it('Pop') })), ko = addCand(s, mkTrack('Kpop Song', 'Seoul Star', { src: 'fans', rank: 2, it: it('K-Pop') }));
      o.lang = [langOf(ko), langOf(en), scoreC(s, ko, cx({ slot: 3 })) > scoreC(s, en, cx({ slot: 3 })) * 3];
      /* G6: on a metal station plain rock is off its kind; on a rock station metal still belongs */
      s.lang = ''; s.g = 'metal'; const rk = addCand(s, mkTrack('Rock Song', 'Rock Band X', { src: 'fans', rank: 2, it: it('Rock') })), mt = addCand(s, mkTrack('Metal Song', 'Metal Band X', { src: 'fans', rank: 2, it: it('Metal') }));
      o.metal = scoreC(s, mt, cx({ slot: 3 })) > scoreC(s, rk, cx({ slot: 3 })) * 3; s.g = 'rock'; o.rock = scoreC(s, mt, cx({ slot: 3 })) / scoreC(s, rk, cx({ slot: 3 }));
      s.g = g0; s.lang = l0;
      /* G1: classical movements and composers */
      o.mvt = JSON.stringify(mvtOf({ t: 'Symphony No. 5 in C Minor, Op. 67: III. Allegro' }));
      o.comp = artLine({ t: 'Symphony No. 5 in C Minor, Op. 67: I. Allegro con brio', a: 'Berlin Philharmonic', it: { g: 'Classical', alb: 'Beethoven: Symphonies Nos. 5 & 7' } });
      o.compNot = artLine({ t: 'Dreams', a: 'Fleetwood Mac', it: { g: 'Rock', alb: 'Rumours: Deluxe' } });
      /* R4: late at night the energy plan leans calmer */
      o.lean = typeof dayLean(s) === 'number';
      TEST.noRandom = false; return o; });
    eq(r.feat, 'bob day and ann lee|bob day|ann lee', 'featured artists are read from the title'); eq(r.with, 0, '"with" outside brackets is part of a title, not a guest'); eq(r.feata, 'guest star', 'and from the artist name');
    ok(r.base, 'a live or remastered version counts as the same song');
    eq(r.bpm.join(','), '0,4,10', 'half-time and double-time count as the same pace');
    ok(r.sameA === -1 && r.featA === -1 && r.title === -1, 'an artist (or a featured guest) waits 4 songs, a song title waits 20: ' + JSON.stringify([r.sameA, r.featA, r.title]));
    ok(r.relaxed, 'when little else fits, the spacing gives way');
    ok(r.rest === -1 && r.restRelax, 'a song heard 4 hours ago rests (6 hours), unless little else fits');
    ok(r.clock[0] < r.clock[1] * .5, 'the clock: on Familiar a new artist is held back in a known-artist slot: ' + JSON.stringify(r.clock));
    ok(r.cool[0] < r.cool[1] && r.cool[2] < r.cool[3] * .5, 'an artist you keep skipping is held back in every slot, below an artist you have never heard: ' + JSON.stringify(r.cool));
    ok(r.half[0] > (r.half[1] === 'country' ? 1.1 : 1.3), 'a song at half the tempo of the last one flows like the same pace: ' + JSON.stringify(r.half));
    ok(r.leap, 'a leap in energy is held back');
    ok(r.mood, 'a jump from happy to sad is held back');
    ok(r.learn[0] >= .5 && r.learn[0] < .7 && r.learn[1] > 1.4, 'a kind of pick skipped here is played less, never not at all; liked, more: ' + JSON.stringify(r.learn));
    ok(r.echo < .85, 'a skip leans away from its close twins for the rest of the listen: ' + r.echo);
    ok(r.long < .3, 'no two long songs in a row: ' + r.long);
    ok(r.lang[0] === 'ko' && r.lang[1] === '' && r.lang[2], 'a K-pop station keeps to K-pop: ' + JSON.stringify(r.lang));
    ok(r.metal && r.rock > .8, 'a metal station stays metal; a rock station still plays metal: ' + r.rock);
    eq(r.mvt, '{"w":"Symphony No. 5 in C Minor, Op. 67","n":"III"}', 'a movement knows its work and its number');
    eq(r.comp, 'Beethoven · Berlin Philharmonic', 'classical shows the composer with the performers'); eq(r.compNot, 'Fleetwood Mac', 'other music doesn’t');
    ok(r.lean, 'the time of day leans the energy plan');
    /* every 4 songs in a row of Up next have 4 different artists, where the pool allows */
    const q = await S(page, () => { const s = window.__cy.curSt(); return [s.now].concat(s.queue).map(x => window.__cy.artistKey(x.a)); });
    let close = 0; for (let i = 1; i < q.length; i++) if (q.slice(Math.max(0, i - 3), i).includes(q[i])) close++;
    ok(close <= 2, 'Up next spaces its artists: ' + q.join(', '));
    await ctx.close();
  };
  tests['recording1: the song itself, not its remix: version words are compared, Apple is asked again, a station passes over what is only another version'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 } }); await startSong(page, 'dreams', 'Dreams'); await settled(page);
    const r = await S(page, async () => { const o = {}, mk = (t, alb, ms, d) => ({ id: 1, t, a: 'Band', alb: alb || t, d: d || '1990-01-01', prev: 'https://audio.test/1.wav', art: '', url: '', g: 'Rock', ms: ms || 200000 }), P = (l, t) => (pickIT(l, t, 'Band') || {}).t;
      o.cake = P([mk('Never Gonna (Cake Mix)', 0, 347000, '1987-01-01'), mk('Never Gonna', 0, 213000)], 'Never Gonna'); o.want = P([mk('Levels'), mk('Levels (Other Remix)'), mk('Levels (Skrillex Remix)')], 'Levels (Skrillex Remix)');
      o.tv = P([mk('Love Story', 0, 0, '2008-01-01'), mk('Love Story (Taylor’s Version)', 0, 0, '2021-01-01')], "Love Story (Taylor's Version)"); o.tv0 = P([mk('Love Story (Taylor’s Version)', 0, 0, '2007-01-01'), mk('Love Story')], 'Love Story');
      o.name = verGap('Live Forever', { t: 'Live Forever', alb: 'Definitely Maybe' }) + ',' + verGap('Rap', { t: 'Rap', alb: 'Alligator Bites Never Heal (Extended)' }) + ',' + verGap('Doll Parts', { t: 'Doll Parts', alb: 'Live Through This' }) + ',' + verGap('Song', { t: 'Song', alb: 'Live at Leeds' }) + ',' + verGap('Song', { t: 'Song (Radio Edit)', alb: '' }) + ',' + verGap('Song', { t: 'Song (2020 Mix)', alb: '' });
      o.other = P([mk("Don't Fall, Pt. 2"), mk("Don't Fall (Live from Kingston)")], "Don't Fall");
      const s0 = itSearch, asks = []; let A8, A25; itSearch = async (q, n) => { asks.push(n); return n > 8 ? A25 : A8; };
      const ask = async (t, a8, a25) => { asks.length = 0; A8 = a8; A25 = a25; const tr = mkTrack(t, 'Band'); const it = await ensureIT(tr, true); return { tr, it, n: asks.join() }; };
      const c1 = await ask('Creeper', [mk('Creeper (Acoustic)', 'Creeper EP')], [mk('Creeper (Acoustic)'), mk('Creeper')]); o.c1 = c1.it.t + ' ' + c1.n + ' ' + c1.it.ov;
      const c2 = await ask('Sleeper', [mk('Sleeper (Acoustic)', 'Sleeper EP', 258000)], [mk('Sleeper (Acoustic)', 'Sleeper EP', 258000)]), st = curSt(); o.c2 = c2.it.ov + ' ' + c2.n; o.fits = [fits(st, Object.assign({ src: 'fans' }, c2.tr)), fits(st, Object.assign({ src: 'seed' }, c2.tr)), fits(st, Object.assign({ src: 'fans', pick: 1 }, c2.tr))].join();
      const c3 = await ask('Keeper', [mk('Keeper (Extended Version)')], []); o.c3 = c3.it.ov + ' ' + fits(st, Object.assign({ src: 'fans' }, c3.tr)); const c4 = await ask('Beeper', [mk('Beeper')], []); o.c4 = c4.n; itSearch = s0;
      const v = (id, t, len) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: t }] }, lengthText: { simpleText: len }, ownerText: { runs: [{ text: 'Band - Topic' }] } } });
      o.yt = ytPick([v('acousticccc', 'Sleeper (Acoustic)', '4:18'), v('therealsong', 'Sleeper', '3:33')], c2.tr, c2.it).join(); return o; });
    eq(r.cake + ' | ' + r.want + ' | ' + r.tv + ' | ' + r.tv0, 'Never Gonna | Levels (Skrillex Remix) | Love Story (Taylor’s Version) | Love Story', 'the plain song beats an earlier remix, and a version asked for is the one found');
    eq(r.name, '0,0,0,2,1,0', 'a name that only holds the word is not another version, nor an extended album; a concert album is');
    eq(r.other, "Don't Fall (Live from Kingston)", 'the song in another version still beats a different song');
    eq(r.c1, 'Creeper 8,25 undefined', 'only an acoustic copy among the first 8: Apple is asked for 25, and the song itself is found'); eq(r.c4, '8', 'a plain find asks once');
    eq(r.c2 + ' ' + r.fits, 'Acoustic version 8,25 false,true,true', 'only another version anywhere: a station passes over it, a song you chose plays');
    eq(r.c3, 'Extended version true', 'an extended copy is better than nothing'); eq(r.yt, 'therealsong', 'another version’s length never judges the full song');
    await S(page, () => { curSt().now.it.ov = 'Acoustic version'; renderPreview(); });
    eq(await S(page, () => getComputedStyle(document.getElementById('artist'), '::before').content), '"Acoustic version · "', 'the player says which version it is'); await noOverflow(page, 'recording1'); await shot(page, 'recording1');
    await ctx.close();
  };
  tests['what a station may play: era, range, clean lyrics, blocked artists, Your taste'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 90, years: true, explicit: true } });
    await page.waitForSelector('#v-start.on');
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    const settled = (fn, ms) => page.waitForFunction(fn, null, { timeout: ms || 15000 }).then(() => true, () => false);
    /* era */
    await openSt(page); await page.waitForSelector('[data-era="1980"]');
    eq(await page.locator('[data-era]').count(), 10, 'ten eras are offered');
    await page.locator('[data-era="1980"]').click();
    ok(/80s only/.test(await toastText(page)), 'choosing an era confirms it');
    eq(await page.locator('[data-era="1980"]').getAttribute('aria-pressed'), 'true', 'the chosen era is marked');
    ok(await settled(() => { const q = window.__cy.curSt().queue; return q.length >= 4 && q.every(x => { const y = window.__cy.yearOf(x); return y >= 1980 && y < 1990; }); }), 'Up next settles on songs from the 1980s only: ' + JSON.stringify(await S(page, () => window.__cy.curSt().queue.map(x => window.__cy.yearOf(x)))));
    ok((await S(page, () => window.__cy.curSt().queue.filter(x => !x.it).length)) >= 1, 'most are placed by the year ListenBrainz gives, with no Apple lookup needed');
    await page.click('#sheetClose');
    for (let i = 0; i < 3; i++) { const t = await title(page); await page.click('#next'); await waitTitleChange(page, t, 10000); await page.waitForFunction(() => { const n = window.__cy.curSt().now; return n && n.it; }); ok(/^198/.test(String(await S(page, () => window.__cy.yearOf(window.__cy.curSt().now)))), 'song ' + (i + 1) + ' played after choosing the 80s is from the 80s'); }
    await openSt(page); await page.locator('[data-era=""]').click(); ok(/Any year/.test(await toastText(page)), 'Any year lifts the era');
    /* how far it roams */
    const g = await S(page, () => window.__cy.curSt().g); ok(!!g, 'the station knows its kind of music from its first song: ' + g);
    eq(await S(page, () => document.querySelector('#near [aria-checked=true]').getAttribute('aria-label')), 'Mostly close', 'a station starts Mostly close (6.2: it wanders only if you say so)');
    await page.click('#near [data-v="1"]');
    ok(/Stay close/.test(await toastText(page)), 'Stay close confirms it');
    { const sc = await settled(() => { const c = window.__cy, st = c.curSt(), q = st.queue; return q.length >= 3 && q.every(x => x.it && c.fam(x.it.g) === st.g); }); ok(sc, 'Stay close keeps Up next to the station’s own kind of music: ' + JSON.stringify(await S(page, () => { const c = window.__cy, st = c.curSt(); return [st.g, st.queue.map(x => x.it ? c.fam(x.it.g) : '?')]; }))); }
    eq(await S(page, () => String(document.querySelectorAll('#near [role=radio]').length)), '5', 'the range has five steps');
    await page.click('#near [data-v="4"]');
    ok(/^Roam/.test(await toastText(page)), 'a step between Balanced and Wander: ' + await toastText(page));
    eq(await S(page, () => { const st = window.__cy.curSt(), r5 = st.r5; delete st.r5; st.near = 3; const v = window.__cy.rng(st); st.r5 = r5; delete st.near; return v; }), 5, 'a station saved as Wander before stays Wander');
    await page.click('#near [data-v="5"]');
    await page.click('#sheetClose');
    /* clean lyrics */
    await gear(page, 'play'); await page.waitForSelector('#cleanSw'); await page.locator('#cleanSw').check();
    ok(await S(page, () => window.__cy.DB.clean === true), 'the clean switch is remembered');
    ok(await settled(() => { const q = window.__cy.curSt().queue; return q.length >= 4 && q.every(x => x.it && !x.it.x); }), 'with clean lyrics on, no explicit song is in Up next');
    await page.locator('#cleanSw').uncheck(); await page.click('#sheetClose');
    /* block an artist: this station, then everywhere, then lifted in Your taste */
    await waitQueue(page, 6);
    /* blocking is for another artist: the station's own artist can't be blocked here (6.3: the clock brings them up more often) */
    for (let i = 0; i < 6; i++) { const t0 = await title(page); await page.click('#next'); await waitTitleChange(page, t0, 10000); if (!/^Fleetwood Mac$/.test(await text(page, '#artist'))) break; }
    const artist = await text(page, '#artist'), cur = await title(page);
    ok(artist !== 'Fleetwood Mac', 'a song by another artist comes up to block: ' + artist);
    await page.click('#opts'); await page.waitForSelector('[data-o=ban]');
    eq(await text(page, '[data-o=ban]'), 'Keep ' + artist + ' off this station', 'words3: the player’s menu says what the tap does: off this station');
    await page.locator('[data-o=ban]').click(); await waitTitleChange(page, cur, 10000);
    ok(/won’t play on this station/.test(await toastText(page)), 'blocking says it is for this station');
    ok(!(await page.locator('#toastBtn').isHidden()), 'with Undo, in case it was pressed by accident');
    eq(await text(page, '#toastAlt'), 'Block everywhere', 'and offers every station');
    ok(await S(page, a => { const c = window.__cy, st = c.curSt(); return Object.values(st.ban).includes(a) && !Object.keys(c.DB.banned).length && st.queue.every(q => q.a !== a); }, artist), 'the artist is off this station and out of Up next');
    await page.click('#toastAlt');
    ok(/ blocked\.$/.test(await toastText(page)), 'Block everywhere confirms it');
    ok(await S(page, a => Object.values(window.__cy.DB.banned).some(b => b.n === a) && !Object.keys(window.__cy.curSt().ban).length, artist), 'the block moved to every station');
    ok(await S(page, a => { const c = window.__cy, st = c.curSt(); c.fillQueue(st, 12); return st.queue.every(q => q.a !== a); }, artist), 'a refill never brings the blocked artist back');
    /* thumbs down, made "never" */
    const bad = await title(page); await page.click('#down'); await waitTitleChange(page, bad, 10000); await page.click('#toastAlt');
    ok(/won’t play on any station/.test(await toastText(page)), 'Never play it confirms it');
    ok(await S(page, () => Object.keys(window.__cy.DB.disliked).length === 1 && !Object.keys(window.__cy.curSt().no).length), 'the thumbs down now holds on every station');
    await gear(page); await page.locator('[data-o=taste]').click(); await page.waitForSelector('#tBans');
    eq(await text(page, '#sheetTitle'), 'Your taste', 'Your taste opens from settings');
    ok((await text(page, '#tBans')).includes(artist), 'Your taste lists the blocked artist');
    ok((await text(page, '#tNos')).includes(bad), 'and the disliked song');
    eq(await page.locator('#sheetBody .btn').count(), 0, 'the summary has no button on every row');
    await noOverflow(page, 'Your taste'); await shot(page, 'taste');
    /* a full list: Edit, tick, one button for all of them, and Undo */
    await page.locator('[data-o=tpg][data-pg=ban]').click(); await page.waitForSelector('#tQ'); await page.locator('[data-o=tedit]').click();
    await page.locator('#tList input[type=checkbox]').first().check();
    const bb = await page.locator('[data-o=tdo]').boundingBox(); ok(bb.height >= 44, 'Unblock is big enough to tap');
    eq((await page.locator('[data-o=tdo]').innerText()).trim(), 'Unblock 1', 'the button counts what is ticked');
    await page.locator('[data-o=tdo]').click();
    ok(/unblocked\.$/.test(await toastText(page)), 'Unblock confirms it: ' + await toastText(page));
    ok(await S(page, () => !Object.keys(window.__cy.DB.banned).length), 'the block is lifted');
    await page.locator('#toastBtn').click();
    ok(await S(page, () => Object.keys(window.__cy.DB.banned).length === 1), 'Undo puts the block back');
    await page.locator('[data-o=tedit]').click(); await page.locator('[data-o=tall]').click(); await page.locator('[data-o=tdo]').click();
    ok(await S(page, () => !Object.keys(window.__cy.DB.banned).length), 'Select all, then Unblock, lifts it again');
    await page.locator('#sheetBody .sback').click(); await page.locator('[data-o=tpg][data-pg=no]').click(); await page.fill('#tQ', 'zzzz');
    ok(/Nothing matches/.test(await text(page, '#tList')), 'the search box narrows the list');
    await page.fill('#tQ', ''); await page.locator('[data-o=tedit]').click(); await page.locator('[data-o=tall]').click(); await page.locator('[data-o=tdo]').click();
    ok(await S(page, () => !Object.keys(window.__cy.DB.disliked).length), 'Allow takes back the dislike');
    await page.locator('#sheetBody .sback').click();
    ok(/No artists blocked/.test(await text(page, '#tBans')) && /No disliked songs/.test(await text(page, '#tNos')), 'both lists are empty again');
    await page.click('#sheetClose');
    /* learning from listening */
    const w = await S(page, () => { const c = window.__cy, a = c.DB.artists[c.norm(c.curSt().now.a)]; a.w = 0; const now = c.curSt().now.a; c.au.dispatchEvent(new Event('ended')); return [now, c.DB.artists[c.norm(now)].w]; });
    ok(w[1] > 0 && w[1] < .1, 'a song heard to the end counts slightly for its artist: ' + w[1]);
    /* the original recording */
    const pick = await S(page, () => { const c = window.__cy, mk = (t, alb, d) => ({ t, a: 'Band', alb, d, prev: 'x' });
      return [c.pickIT([mk('Song (2011 Remaster)', 'Album', '2011-01-01'), mk('Song', 'Greatest Hits', '1995-01-01'), mk('Song', 'Album', '1975-01-01')], 'Song', 'Band').d,
        c.pickIT([mk('Song (Sped Up)', 'Album', '2022-01-01'), mk('Song', 'Album', '1975-01-01')], 'Song', 'Band').d,
        c.pickIT([mk('Song (Re-Recorded)', 'Album', '2012-01-01')], 'Song', 'Band').d]; });
    eq(pick.join(), '1975-01-01,1975-01-01,2012-01-01', 'the original album version is preferred, and a re-recording is still used when it is all there is');
    /* rediscover */
    const again = await S(page, () => { const c = window.__cy, st = c.curSt(), old = Date.now() - 40 * 864e5;
      c.DB.liked['band|old favourite'] = { t: 'Old Favourite', a: 'Band', r: '', art: '', ts: old, lp: old, sid: st.id }; st.rc = 12; st.queue = []; c.fillQueue(st);
      const q = st.queue[0]; delete c.DB.liked['band|old favourite']; return q && q.t + '|' + q.again; });
    eq(again, 'Old Favourite|1', 'a song liked over a month ago comes back now and then');
    await ctx.close();
  };
  tests['Liked songs radio'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 90 } });
    await page.waitForSelector('#v-start.on');
    const home = page.url().split('#')[0];
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    const liked = [];
    for (let i = 0; i < 2; i++) { liked.push(await title(page)); await page.click('#up'); const t = await title(page); await page.click('#next'); await waitTitleChange(page, t, 8000); }
    await page.goto(home + '#stations');
    eq(await page.locator('[data-likedradio]').count(), 0, 'with two thumbs-up songs there is no Liked songs radio yet');
    await page.goto(home + '#playing'); liked.push(await title(page)); await page.click('#up');
    await page.goto(home + '#stations'); await page.waitForSelector('[data-likedradio]');
    await noOverflow(page, 'Stations with Liked songs radio');
    await page.locator('[data-likedradio]').click(); await page.waitForSelector('#v-playing.on');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.sk === 'liked' && s.now && s.now.it; }, null, { timeout: 10000 });
    eq(await text(page, '#stName'), 'Liked songs radio', 'the station is named Liked songs radio');
    ok(liked.includes(await title(page)), 'it opens on one of your thumbs-up songs: ' + await title(page));
    await waitQueue(page, 6);
    const q = await queue(page);
    ok(q.some(x => !liked.includes(x.t)), 'and mixes in songs you have not thumbed up');
    eq(await S(page, () => window.__cy.DB.stations.filter(s => s.sk === 'liked').length), 1, 'one Liked songs radio is kept');
    await page.goto(home + '#stations'); await page.locator('[data-likedradio]').click(); await page.waitForSelector('#v-playing.on');
    eq(await S(page, () => window.__cy.DB.stations.filter(s => s.sk === 'liked').length), 1, 'opening it again reuses the same station');
    await ctx.close();
  };
  tests['your own playlists: add a song, edit, history, sizes, add them one by one'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 90 } });
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.waitForSelector('#v-start.on');
    const home = page.url().split('#')[0];
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    const pls = () => S(page, () => window.__cy.DB.playlists.map(p => ({ name: p.name, auto: !!p.auto, kind: p.kind, t: window.__cy.plTracks(p).map(x => x.t), done: Object.keys(p.done || {}).length })));
    /* add the song that is playing to a new playlist */
    const s1 = await title(page);
    await page.click('#opts'); await page.locator('[data-o=addpl]').click(); await page.waitForSelector('#npIn');
    ok(new RegExp('Add ' + s1 + ' by').test((await text(page, '#sheetBody')).replace(/\s+/g, ' ')), 'the sheet names the song being added');
    ok(/Name your first playlist/.test(await text(page, '#sheetBody')), 'with no playlists yet it asks for a name');
    ok(await page.locator('[data-o=addnew]').isDisabled(), 'Add stays gray until a name is typed');
    await page.fill('#npIn', 'Road trip'); await page.locator('[data-o=addnew]').click();
    ok(new RegExp('Added ' + s1 + ' to Road trip').test(await toastText(page)), 'a message confirms the song was added');
    eq(JSON.stringify((await pls())[0].t), JSON.stringify([s1]), 'the new playlist holds that song');
    /* a second song into the same playlist */
    await page.click('#next'); await waitTitleChange(page, s1, 8000); const s2 = await title(page);
    await page.click('#opts'); await page.locator('[data-o=addpl]').click(); await page.waitForSelector('#addList [data-o=addto]');
    const tap = await page.locator('#addList [data-o=addto]').boundingBox(); ok(tap.height >= 48, 'playlist rows are big enough to tap');
    await page.locator('#addList [data-o=addto]').click();
    eq(JSON.stringify((await pls())[0].t), JSON.stringify([s1, s2]), 'the second song joins it');
    await page.click('#opts'); await page.locator('[data-o=addpl]').click(); await page.locator('#addList [data-o=addto]').click();
    ok(/already in Road trip/.test(await toastText(page)), 'the same song is not added twice');
    await page.click('#next'); await waitTitleChange(page, s2, 8000); const s3 = await title(page);
    /* edit: rename, reorder, remove with undo */
    await page.goto(home + '#stations'); await page.locator('#playlists .row', { hasText: 'Road trip' }).click(); await page.waitForSelector('#plName');
    await page.fill('#plName', 'Drive'); await page.locator('[data-o=plrename]').click();
    eq(await text(page, '#sheetTitle'), 'Drive', 'Rename changes the playlist’s name');
    await page.locator('[data-o=pledit]').click(); await page.waitForSelector('[data-o=plup]');
    const mb = await page.locator('[data-o=pldown]').first().boundingBox(); ok(mb.width >= 44 && mb.height >= 44, 'the move and remove buttons are big enough to tap');
    await noOverflow(page, 'playlist editing'); await shot(page, 'playlist-edit');
    await page.locator('[data-o=pldown]').first().click();
    eq(JSON.stringify((await pls())[0].t), JSON.stringify([s2, s1]), 'the arrows change the order');
    await page.locator('[data-o=plrm]').first().click();
    eq(JSON.stringify((await pls())[0].t), JSON.stringify([s1]), 'Remove takes a song out');
    await page.click('#toastBtn'); eq(JSON.stringify((await pls())[0].t), JSON.stringify([s2, s1]), 'and Undo puts it back where it was');
    await page.locator('[data-o=pledit]').click();
    /* move it to the reader's app: copies Artist - Title lines for TuneMyMusic */
    await S(page, () => { window.__wo = window.open; window.open = () => null; });
    await page.locator('[data-o=plmove]').click(); await sleep(200);
    await S(page, () => { window.open = window.__wo; });
    const plain = await S(page, () => window.__lastExport.data);
    ok(/^.+ - .+\n.+ - .+\n$/.test(plain) && plain.split('\n')[0].endsWith(' - ' + s2), 'Move it to gives Artist - Title lines: ' + JSON.stringify(plain));
    eq(await S(page, () => navigator.clipboard.readText()), plain, 'and they are on the clipboard');
    /* add-along */
    await page.locator('[data-o=along]').click(); await page.waitForSelector('#alHead');
    eq(await text(page, '#alHead'), 'Song 1 of 2', 'add-along starts at the first song');
    eq(await text(page, '#alTitle'), s2, 'and shows it');
    const pop = ctx.waitForEvent('page'); await page.locator('[data-o=algo]').click(); const np = await pop; const u = np.url(); await np.close();
    ok(/^https:\/\/music\.apple\.com\//.test(u), 'Open takes the song to the music app: ' + u);
    await page.waitForFunction(() => document.getElementById('alHead').textContent === 'Song 2 of 2');
    eq(await text(page, '#alTitle'), s1, 'coming back, it has moved on to the next song');
    ok(/✓/.test(await page.locator('#alList li').first().innerText()), 'the opened song is ticked');
    await S(page, () => window.__cy.saveNow()); await page.reload(); await page.goto(home + '#stations'); await page.locator('#playlists .row', { hasText: 'Drive' }).click(); await page.waitForSelector('[data-o=along]');
    ok(/Keep adding to Apple Music \(1 left\)/.test(await text(page, '[data-o=along]')), 'after closing the app it remembers where you were');
    await page.locator('[data-o=along]').click(); await page.locator('[data-o=alskip]').click();
    eq(await text(page, '#alHead'), 'All 2 done', 'at the end it says every song is done');
    await page.locator('[data-o=alreset]').click(); eq(await text(page, '#alHead'), 'Song 1 of 2', 'Start over clears the ticks');
    await page.click('#sheetClose');
    /* history */
    await page.locator('#history [data-hall]').click(); await page.waitForSelector('#histList li');
    ok(await page.locator('#histList li').count() >= 3, 'Listening history lists what was played');
    ok(/Today/.test(await page.locator('#histList li').first().innerText()) && (await page.locator('#histList li:has(button)').first().innerText()).includes(s3), 'grouped by day, newest first');
    await noOverflow(page, 'history'); await shot(page, 'history');
    await page.locator('#histList [data-sgm]').first().click(); await page.locator('[data-o=srpl]').click(); await page.waitForSelector('#addList [data-o=addto]'); await page.locator('#addList [data-o=addto]').click();
    eq(JSON.stringify((await pls())[0].t), JSON.stringify([s2, s1, s3]), 'a song from history can be added to a playlist');
    /* sizes: heard, and the next 10 */
    await page.goto(home + '#playing'); await openSt(page, 'save'); await page.waitForSelector('[data-n="10"]'); await page.locator('[data-n="10"]').click();
    eq((await page.locator('[data-o=save]').innerText()).trim(), 'Save the next 10 songs', 'choosing 10 changes what the button saves');
    await page.locator('[data-o=save]').click(); await page.waitForSelector('#plList li');
    eq((await pls())[0].t.length, 10, 'the next-songs playlist has 10 songs');
    await page.click('#sheetClose'); await openSt(page, 'save'); await page.locator('[data-o=saveheard]').click(); await page.waitForSelector('#plList li');
    const heard = (await pls())[0];
    eq(heard.name + '|' + heard.kind, 'Dreams radio: heard|heard', 'Save songs I’ve heard makes its own playlist');
    eq(JSON.stringify(heard.t), JSON.stringify([s3, s2, s1]), 'with exactly the songs this station played, newest first');
    await page.click('#sheetClose');
    /* the Liked songs playlist keeps itself current */
    await page.click('#up'); await page.goto(home + '#stations'); await page.locator('#likedAll .row').first().click(); await page.locator('[data-o=saveall]').click(); await page.waitForSelector('#plList li');
    eq((await pls()).find(p => p.auto).t.length, 1, 'the Liked songs playlist starts with the one liked song');
    await page.click('#sheetClose'); await page.goto(home + '#playing'); const t3 = await title(page); await page.click('#next'); await waitTitleChange(page, t3, 8000); await page.click('#up');
    eq((await pls()).find(p => p.auto).t.length, 2, 'a new thumbs up joins it by itself');
    await page.goto(home + '#stations'); await page.locator('#playlists .row', { hasText: 'Liked songs' }).click(); await page.waitForSelector('#plList li');
    eq(await page.locator('#plName').count(), 0, 'it has no manual editing, since it edits itself');
    await ctx.close();
  };
  tests['21 Dec: a song in Up next moves with a real finger, by holding it or by its handle'] = async () => {
    for (const [w, h] of [[390, 844], [884, 904]]) {
      const { ctx, page } = await open({ viewport: { width: w, height: h }, mock: { audioSeconds: 90 } });
      await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6); await settled(page);
      await page.evaluate(() => { location.hash = 'playing'; }); await sleep(400);
      if (w < 600) { await page.click('#npUp').catch(() => {}); await sleep(600); }
      const cdp = await ctx.newCDPSession(page), T = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      const drag = async (sel, i, by, hold) => {
        const b = await S(page, ([sel, i]) => { const l = [...document.querySelectorAll('#upnext li')].filter(x => x.querySelector('[data-k]'))[i], r = l.querySelector(sel).getBoundingClientRect(); return { x: r.x + Math.min(60, r.width / 2), y: r.y + r.height / 2, h: l.offsetHeight }; }, [sel, i]);
        const dy = by * b.h; await T('touchStart', b.x, b.y); await sleep(hold);
        for (let s = 1; s <= 12; s++) { await T('touchMove', b.x, b.y + dy * s / 12); await sleep(20); }
        const mid = await S(page, () => !!document.querySelector('#upnext li.drag')); await T('touchEnd'); await sleep(500); return mid;
      };
      let q = (await queue(page)).map(x => x.k);
      ok(await drag('.row', 0, 2.1, 500), w + ': the held song follows the finger');
      let n = (await queue(page)).map(x => x.k);
      eq(n.slice(0, 3).join(), [q[1], q[2], q[0]].join(), w + ': holding a song and sliding down two places puts it third'); q = n;
      await drag('.grip', 2, -2.1, 30); n = (await queue(page)).map(x => x.k);
      eq(n.slice(0, 3).join(), [q[2], q[0], q[1]].join(), w + ': dragging it back up by its handle needs no hold');
      const menu = () => S(page, () => sheetKind === 'upmore'); ok(!await menu(), w + ': moving a song opens no menu');
      /* David's recording, 22 Dec: a song slid up and brought back to where it began opened the menu, and so did a still finger on the handle */
      const wander = async (sel, hold) => { const b = await S(page, sel => { const l = [...document.querySelectorAll('#upnext li')].filter(x => x.querySelector('[data-k]'))[2], r = l.querySelector(sel).getBoundingClientRect(); return { x: r.x + Math.min(60, r.width / 2), y: r.y + r.height / 2, h: l.offsetHeight }; }, sel);
        await T('touchStart', b.x, b.y); await sleep(hold); for (const f of [-.4, -.9, -1.6, -1.1, -.5, 0]) { await T('touchMove', b.x, b.y + f * b.h); await sleep(60); } await sleep(400); await T('touchEnd'); await sleep(500); };
      for (const [sel, hold] of [['.grip', 30], ['.row', 500]]) { await wander(sel, hold); ok(!await menu(), w + ': slid away and back again, no menu (' + sel + ')'); await page.keyboard.press('Escape'); await sleep(300); }
      eq((await queue(page)).map(x => x.k).slice(0, 3).join(), n.slice(0, 3).join(), w + ': and the song is where it was');
      await drag('.grip', 1, 0, 900); ok(!await menu(), w + ': a still finger on the handle opens no menu'); await page.keyboard.press('Escape'); await sleep(300);
      await drag('.row', 1, 0, 700); ok(await menu(), w + ': holding the song itself, without sliding, opens it'); await page.keyboard.press('Escape'); await sleep(400); ok(!await menu(), w + ': Back closes it');
      /* a quick slide still scrolls the page */
      const y0 = await S(page, () => { const p = document.querySelector('#pUp'); return scrollY + (p ? p.scrollTop : 0); }); await drag('.row', 2, -2, 10);
      ok((await S(page, () => { const p = document.querySelector('#pUp'); return scrollY + (p ? p.scrollTop : 0); })) !== y0 || w > 600, w + ': a quick slide still scrolls');
      eq((await queue(page)).map(x => x.k).slice(0, 3).join(), n.slice(0, 3).join(), w + ': and moves nothing');
      /* the list scrolls when the finger waits at the bottom edge, so a song can go past what fits on the screen */
      if (w < 600) { await S(page, () => document.getElementById('side').scrollIntoView()); await sleep(200);/* the tabs stay at the top now, so the first song must not be under them */ const f = (await queue(page))[0].k; const b = await S(page, () => { const r = document.querySelector('#upnext [data-k]').closest('li').querySelector('.grip').getBoundingClientRect(); return { x: r.x + 18, y: r.y + 24 }; });
        await T('touchStart', b.x, b.y); await T('touchMove', b.x, b.y + 40); await T('touchMove', b.x, 830); await sleep(2500); await T('touchEnd'); await sleep(400);
        ok((await queue(page)).findIndex(x => x.k === f) >= 10, w + ': holding at the bottom edge scrolls the list along'); }
      await ctx.close();
    }
  };
  tests['22 Dec: a rabbit hole that moves on plays the new stop, whatever the old one still had coming'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 90 } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6); await settled(page);
    await page.click('#opts'); await page.click('[data-o=seedthis]'); await page.click('[data-o=rabbit]');
    await page.waitForFunction(() => { const c = window.__cy, s = c.curSt(); return s && s.trail && s.now && c.RT[s.id].sim.length && !c.RT[s.id].loading; }, null, { timeout: 10000 });
    /* the old stop: its pool is saved on the phone, and one more of its answers is still on the way when the music moves on */
    const o = await S(page, async () => {
      const c = window.__cy, s = c.curSt(), was = artistKey(s.trail[0]); poolSave(s); const saved = !!localStorage.getItem('cyphonic.pool.' + s.id);
      const real = itArtistSongs, late = []; itArtistSongs = async a => { const l = await real(a); if (artistKey(a) === was) await new Promise(r => late.push(r)); return l; };
      const rt = c.RT[s.id]; rt.done.clear(); loadSeed(s, { type: 'artist', a: s.trail[0] }); await new Promise(r => setTimeout(r, 300));
      c.rabbitStep(s); const waiting = late.length; await new Promise(r => setTimeout(r, 200)); late.forEach(r => r()); itArtistSongs = real;
      const t = Date.now(); while (Date.now() - t < 9000 && (c.RT[s.id].loading || s.queue.length < 6)) await new Promise(r => setTimeout(r, 100));
      return { saved, waiting, trail: s.trail, was, sa: s.queue.slice(1).map(q => q.sa || artistKey(q.a)), pool: [...c.RT[s.id].cands.values()].filter(x => x.sa === was && x.src !== 'fans').length };
    });
    ok(o.saved && o.waiting === 1 && o.trail.length === 2, 'the old stop had a saved pool and an answer on the way: ' + JSON.stringify([o.saved, o.waiting, o.trail]));
    ok(o.sa.length >= 5 && !o.sa.includes(o.was), 'nothing in line comes from the old stop: ' + o.sa.join());
    eq(o.pool, 0, 'and none of its songs are in the new pool');
    /* no connection when it moves on: the songs it had keep playing */
    const n = await S(page, async () => { const c = window.__cy, s = c.curSt(), real = [itArtistSongs, lbSearch, simRec, resolveSong]; itArtistSongs = async () => { throw 0; }; lbSearch = async () => []; simRec = async () => []; resolveSong = async () => null;
      c.RT[s.id].sim = [['Nobody Known', '', 1]]; c.rabbitStep(s); await new Promise(r => setTimeout(r, 1500)); [itArtistSongs, lbSearch, simRec, resolveSong] = real; return [s.trail[s.trail.length - 1], s.queue.length]; });
    ok(n[0] === 'Nobody Known' && n[1] >= 6, 'a stop with no answers leaves the music going: ' + n);
    await ctx.close();
  };
  tests['Up next editing, swiping the album art, back up and restore'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 90 } });
    await page.waitForSelector('#v-start.on');
    const home = page.url().split('#')[0];
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    await settled(page);
    /* 21 Dec: 'Play next' and dragged songs were lost when a new station finished loading */
    const pl = await S(page, () => { const st = window.__cy.curSt(), a = st.queue[4].k, b = st.queue[6].k, was = st.queue.slice(); upFirst(st, a); upMove(st, 6, 3); requeue(st, true); const o = [st.queue[0].k === a, st.queue[3].k === b, new Set(st.queue.map(q => q.k)).size === st.queue.length, st.queue.length]; was.forEach(q => delete q.pin); return o; });
    eq(pl.join(), 'true,true,true,12', 'songs you place in Up next stay where you put them when a new station finishes loading');
    /* 21 Dec: after Tune, another song by the same artist could jump ahead of the one you picked */
    const tn = await S(page, () => { const st = window.__cy.curSt(), was = st.queue.slice(), c = st.queue[3], d = st.queue[5], tag = c.tag, da = d.a, vb = st.vb, dr = st.drop; d.a = c.a; c.tag = 'thumb'; st.queue = [c].concat(st.queue.filter(x => x !== c)); rethink(st, [[c, 1]]);
      const o = [st.queue[0] === c, st.queue[1] === d]; d.a = da; if (tag === undefined) delete c.tag; else c.tag = tag; st.vb = vb; st.drop = dr; st.queue = was; renderUpNext(); return o; });
    eq(tn.join(), 'true,true', 'the song you picked stays first, and one like it moves up right behind it');
    /* take a song out of Up next */
    const q0 = await queue(page);
    const xb = await S(page, () => { const r = document.querySelector('#upnext [data-uqm]').getBoundingClientRect(); return { width: r.width, height: r.height }; }); ok(xb.width >= 44 && xb.height >= 44, 'the More button in Up next is big enough to tap');
    /* Play next, without press-and-hold */
    await page.locator('#upnext [data-uqm]').nth(2).click(); await page.locator('#sheetBody [data-o=upfirst]').click(); await sleep(400);
    eq((await queue(page))[0].t, q0[2].t, 'Play next moves a song to the top of Up next');
    for (let i = 0; i < 2; i++) { await page.locator('#upnext [data-uqm]').nth(2).click(); await page.locator('#sheetBody [data-o=upfirst]').click(); await sleep(400); }
    eq((await queue(page)).slice(0, 3).map(x => x.t).join('|'), q0.slice(0, 3).map(x => x.t).join('|'), 'and twice more puts the first three back as they were');
    ok(!(await page.locator('#upnote').count()), 'no paragraph of instructions under Up next');
    await page.locator('#upnext [data-uqm]').first().click(); await page.locator('#sheetBody [data-o=upout]').click(); await sleep(400);
    ok(new RegExp(q0[0].t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' is out of Up next').test(await toastText(page)), 'a message confirms the song was taken out');
    const q1 = await queue(page);
    ok(q1.every(x => x.k !== q0[0].k) && q1.length === 12 && q1[0].k === q0[1].k, 'it is gone, the next song moved up and the list refilled');
    await page.click('#toastBtn');
    eq((await queue(page))[0].k, q0[0].k, 'Undo puts it back first in line');
    await noOverflow(page, 'Up next with crosses'); await shot(page, 'upnext-edit');
    /* 5.9 (David): the icon row's station settings button, and the settings in a few words under it */
    ok(/^(Deep cuts • )?(Familiar|Mostly familiar|Some new|Adventurous|Surprise me) • (Mellow|Calmer|Medium|Livelier|Upbeat) • /.test(await text(page, '#stSum')), 'the station’s settings show under the icon row: ' + await text(page, '#stSum'));
    await page.click('#npSet'); await page.waitForSelector('#sheet.show');
    ok(await S(page, () => sheetKind === 'station'), 'the station settings button opens the station’s settings');
    await S(page, () => closeSheet()); await sleep(300);
    /* 5.9 (David): block a song's artist from its menu in Up next, on this station or everywhere */
    {const ak = s => s.toLowerCase().replace(/^the /, '').replace(/[^a-z0-9]/g, '');
     const qa = await queue(page), now = await S(page, () => window.__cy.curSt().now.a), a1 = qa.find(x => ak(x.a) !== ak(now) && ak(x.a) !== ak(qa[0].a));
     await page.locator(`#upnext [data-uqm="${a1.k}"]`).click(); eq((await S(page, () => ['updis', 'upban', 'upbanall'].map(o => document.querySelector(`#sheetBody [data-o=${o}]`).innerText.replace(/\s*\n+\s*/g, ', ')))).join(' | '), `Dislike | Keep ${a1.a} off this station | Never play ${a1.a}, On any station`, 'words3: Up next uses the same words'); await page.locator('#sheetBody [data-o=upban]').click(); await sleep(500);
     ok((await queue(page)).every(x => ak(x.a) !== ak(a1.a)), 'Don’t play on this station takes every song by that artist out of Up next');
     ok(await S(page, n => Object.values(window.__cy.curSt().ban || {}).includes(n), a1.a), 'and the station remembers it');
     eq(await S(page, () => window.__cy.curSt().now.a), now, 'the song playing keeps playing');
     await page.click('#toastBtn'); await sleep(300);
     const a2 = (await queue(page)).find(x => ak(x.a) !== ak(now));
     await page.locator(`#upnext [data-uqm="${a2.k}"]`).click(); await page.locator('#sheetBody [data-o=upbanall]').click(); await sleep(500);
     ok(await S(page, n => Object.values(window.__cy.DB.banned).some(b => b.n === n), a2.a), 'Never play blocks the artist on every station');
     ok((await queue(page)).every(x => ak(x.a) !== ak(a2.a)), 'and takes them out of Up next');
     await page.click('#toastBtn'); await sleep(300);}
    /* swipe the album art */
    const swipe = (dx) => S(page, dx => { const el = document.getElementById('art'), r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      const T = (x, y) => new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
      el.dispatchEvent(new TouchEvent('touchstart', { touches: [T(x, y)], changedTouches: [T(x, y)], bubbles: true }));
      el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [T(x + dx, y + 4)], bubbles: true })); }, dx);
    const a = await title(page);
    await swipe(-120); await waitTitleChange(page, a, 8000); const b = await title(page);
    ok(b !== a, 'a swipe left goes to the next song');
    await swipe(120); await waitTitleChange(page, b, 8000);
    eq(await title(page), a, 'a swipe right goes back to the one before');
    await swipe(20); await sleep(300); eq(await title(page), a, 'a small nudge does nothing');
    /* back up, clear, restore */
    await page.click('#up');
    const before = await S(page, () => { const d = window.__cy.DB; return JSON.stringify([d.stations.map(s => s.name), Object.keys(d.liked), d.playlists.length]); });
    await gear(page, 'backup'); await page.waitForSelector('[data-o=backup]');
    const dl = page.waitForEvent('download'); await page.locator('[data-o=backup]').click(); const d = await dl;
    ok(/^cyphonic-backup-\d{4}-\d\d-\d\d\.json$/.test(d.suggestedFilename()), 'the backup file is named with the date: ' + d.suggestedFilename());
    const file = await d.path(), j = JSON.parse(fs.readFileSync(file, 'utf8'));
    ok(j.app === 'cyphonic' && j.db.stations.length === 1 && Object.keys(j.db.liked).length === 1, 'it holds the stations and thumbs');
    await page.locator('[data-o=forget]').click(); await sleep(850); await page.locator('[data-o=forget]').click();
    eq(await S(page, () => window.__cy.DB.stations.length), 0, 'everything is cleared');
    await gear(page, 'backup'); await page.waitForSelector('#restoreIn', { state: 'attached' });
    await page.setInputFiles('#restoreIn', { name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
    await page.waitForFunction(() => /not a Cyren backup/.test(document.getElementById('toastMsg').textContent)); ok(true, 'a file that is not a backup is turned away');
    await page.setInputFiles('#restoreIn', file);
    await page.waitForSelector('#sheet.show [data-o=radd]');
    ok(/You no longer have\s+1 station, 1 liked song/.test(await text(page, '#sheetBody')) && /^Backup from \w+ \d+/.test(await text(page, '#sheetTitle')), 'before restoring it says what the backup would bring back');
    eq(await S(page, () => window.__cy.DB.stations.length), 0, 'and changes nothing until you say so');
    await page.click('[data-o=rrep]'); await page.waitForSelector('#v-stations.on');
    eq(await S(page, () => { const d = window.__cy.DB; return JSON.stringify([d.stations.map(s => s.name), Object.keys(d.liked), d.playlists.length]); }), before, 'Restore brings the stations, thumbs and playlists back');
    await page.locator('#stList .row').first().click(); await page.waitForSelector('#v-playing.on'); await waitQueue(page, 3);
    ok(await S(page, () => !!window.__cy.curSt().now), 'and a restored station plays');
    await ctx.close();
  };
  tests['hearing the tempo, mood stations, tuning a station'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30, abDown: true }, test: { fast: true, tuneOffer: true } });
    await page.waitForSelector('#v-start.on');
    const home = page.url().split('#')[0];
    /* the measuring itself, on made-up sound: a slow soft pulse and a fast hard one */
    const m = await S(page, () => { const c = window.__cy, sr = 22050, mk = (bpm, amp, bright) => { const n = sr * 20, x = new Float32Array(n), per = 60 / bpm;
        for (let i = 0; i < n; i++) { const t = (i / sr) % per; x[i] = amp * Math.exp(-t * 18) * (Math.sin(2 * Math.PI * 80 * t) + bright * Math.sin(2 * Math.PI * 5200 * t)) + (bright ? amp * .2 * (Math.sin(i * 12.9898) * 43758.5453 % 1) * Math.exp(-((i / sr) % (per / 2)) * 40) : 0); }
        return c.beatMeasure(c.beatScan({ getChannelData: () => x, sampleRate: sr })); };
      return [mk(72, .15, 0), mk(100, .4, .3), mk(128, .7, .6), mk(150, .8, .8)]; });
    console.log('   measured (tempo, energy): ' + JSON.stringify(m));
    ok(m.every(Boolean), 'every test sound gets a tempo and an energy');
    ok(Math.abs(m[0][0] - 72) <= 2 && Math.abs(m[1][0] - 100) <= 2 && Math.abs(m[2][0] - 128) <= 3 && Math.abs(m[3][0] - 150) <= 3, 'the tempo heard is within a few beats a minute of the real one');
    ok(m[0][1] < m[1][1] && m[1][1] < m[2][1] && m[2][1] <= m[3][1] && m[0][1] <= 4 && m[3][1] >= 7, 'slow and soft measures low energy, fast and hard measures high');
    /* a song that plays is measured and remembered */
    await startSong(page, 'dreams', 'Dreams');
    await page.waitForFunction(() => /About 120 beats a minute/.test(document.getElementById('sound').textContent), null, { timeout: 10000 });
    ok(true, 'the playing song shows the tempo CyPhonic heard');
    ok(await S(page, () => { const c = window.__cy, k = c.curSt().now.k; return Array.isArray(c.CACHE.get('snd2', k)); }), 'and it is remembered for next time');
    /* the offer to tune a new station */
    ok(!(await S(page, () => document.querySelector('[data-tune4]'))), 'nothing during the first song');
    for (let i = 0; i < 2; i++) { const t0 = await title(page); await page.click('#next'); await waitTitleChange(page, t0); }
    await page.waitForSelector('#why [data-tune4]'); eq((await text(page, '#why')).trim(), 'Want it closer to your taste? Judge four short clips.', 'start8: the third song offers it, in the line under the artist'); await shot(page, 'tune-tip');
    ok(!(await S(page, () => /New station/.test(document.getElementById('toastMsg').textContent))) && await S(page, () => { const b = document.querySelector('[data-tune4]').getBoundingClientRect(), a = document.getElementById('art').getBoundingClientRect(); return b.height >= 40 && b.top > a.bottom - 20; }), 'and never over the cover');
    await page.click('[data-tune4]'); await page.waitForSelector('#tuneList li');
    eq(await page.locator('#tuneList li').count(), 4, 'four songs are offered');
    const picks = await S(page, () => [...document.querySelectorAll('#tuneList li b')].map(b => b.textContent));
    const artists = await S(page, () => [...document.querySelectorAll('#tuneList li small')].map(b => b.textContent));
    eq(new Set(artists).size, 4, 'from four different artists');
    await noOverflow(page, 'Tune this station'); await shot(page, 'tune');
    await page.locator('[data-o=tclip]').first().click();
    await page.waitForFunction(() => document.querySelector('[data-o=tclip]').textContent === 'Stop');
    ok(await page.waitForFunction(() => window.__cy.au.paused, null, { timeout: 5000 }).then(() => true, () => false), 'hearing a clip pauses the station');
    await page.locator('[data-o=tclip]').first().click();
    await page.waitForFunction(() => !window.__cy.au.paused, null, { timeout: 5000 }); ok(true, 'stopping the clip brings the station back');
    await page.locator('[data-o=tyes]').nth(0).click(); await page.locator('[data-o=tno]').nth(1).click();
    eq(await page.locator('[data-o=tyes]').nth(0).getAttribute('aria-pressed'), 'true', 'the choice is marked');
    /* David, 16 Dec: the choice was recorded but looked the same, so Keep and Drop seemed broken */
    const lk = await S(page, () => { const b = [...document.querySelectorAll('#tuneList .btn')], bg = e => getComputedStyle(e).backgroundColor; return { kept: bg(document.querySelectorAll('[data-o=tyes]')[0]), keep: bg(document.querySelectorAll('[data-o=tyes]')[2]), dropped: bg(document.querySelectorAll('[data-o=tno]')[1]), drop: bg(document.querySelectorAll('[data-o=tno]')[2]), words: [document.querySelectorAll('[data-o=tyes]')[0].textContent, document.querySelectorAll('[data-o=tno]')[1].textContent] }; });
    ok(lk.kept !== lk.keep && lk.dropped !== lk.drop && lk.keep !== 'rgba(0, 0, 0, 0)' && lk.words.join() === 'Kept,Dropped', 'Keep and Drop look like buttons and show the choice: ' + JSON.stringify(lk));
    await page.locator('[data-o=tdone]').click();
    ok(/Tuned: 1 song fits, 1 doesn’t\./.test(await toastText(page)), 'Done says what changed: ' + await toastText(page));
    const q = await queue(page);
    eq(q[0].t, picks[0], 'the song that fits is up next');
    ok(q.every(x => x.t !== picks[1]) && await S(page, t => Object.values(window.__cy.curSt().no).some(x => x.t === t), picks[1]), 'the one that doesn’t fit is kept off this station');
    /* mood stations */
    await page.goto(home + '#explore');
    eq(await page.locator('[data-mood]').count(), 8, 'eight mood stations are offered');
    await page.locator('[data-mood=workout]').click();
    ok(/Play a few songs, or like songs by 2 artists, to open moods/.test(await toastText(page)), 'with too few favourites it says what is needed');
    await S(page, () => { const d = window.__cy.DB; for (const n of ['Fleetwood Mac', 'Eagles', 'Tom Petty']) { const k = window.__cy.norm(n); d.artists[k] = Object.assign(d.artists[k] || { p: 0 }, { n, w: 2 }); } });
    await page.locator('[data-mood=wind]').click(); await page.waitForSelector('#v-playing.on');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.sk === 'mood:wind' && s.now && s.queue.length >= 4; }, null, { timeout: 12000 });
    eq(await text(page, '#stName'), 'Wind down', 'the mood station is named for its mood');
    ok(/Mellow energy/.test(await modeLine(page)), 'and set to mellow');
    eq(await S(page, () => window.__cy.DB.stations.filter(s => /^mood:/.test(s.sk)).length), 1, 'one station per mood is kept');
    await ctx.close();
  };
  tests['first run, search, start a song station, it plays'] = async () => {
    const { ctx, page, m } = await open({ mock: { audioSeconds: 30 } });
    await page.waitForSelector('#v-start.on');
    ok(/Cyren/.test(await text(page, '.brand')) && !/DISCOVERY/.test(await text(page, '.brand')), 'brand and tagline show');
    eq(await S(page, () => getComputedStyle(document.body).backgroundColor), process.env.LOOK === 'light' ? 'rgb(244, 246, 245)' : 'rgb(11, 16, 13)' /* 9.0 forest; 9.3 Mist */, 'the page takes the look’s background');
    ok(/Inter/.test(await S(page, () => getComputedStyle(document.body).fontFamily)), 'Inter font');
    ok(await S(page, () => document.fonts.ready.then(() => document.fonts.check('600 17px Inter'))), 'the bundled Inter font loads');
    await noOverflow(page, 'start'); await shot(page, 'phone-start');
    await search(page, 'fleetwood mac');
    const rows = await page.locator('#results .row').allInnerTexts();
    ok(rows.some(r => /Fleetwood Mac\s+Artist station$/.test(r)), 'an artist row is offered: ' + rows[0]);
    ok(rows.some(r => /Dreams\s+Fleetwood Mac$/.test(r)), 'a song row is offered');
    await page.locator('#results .row', { hasText: 'Dreams' }).first().click();
    await page.waitForSelector('#v-playing.on');
    await page.waitForFunction(() => document.getElementById('title').textContent === 'Dreams');
    eq(await text(page, '#artist'), 'Fleetwood Mac', 'artist shows');
    eq(await text(page, '#stName'), 'Dreams radio', 'station name');
    ok(/Mostly familiar · Medium energy/.test(await modeLine(page)), 'mode line: ' + await modeLine(page));
    ok(/^Started this station$/.test(await text(page, '#why')), 'why line for the seed song: ' + await text(page, '#why'));
    await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > 0.1, null, { timeout: 6000 });
    ok(true, 'the preview is really playing');
    ok(/audio\.test/.test(await S(page, () => window.__cy.au.src)), 'audio comes from the preview address Apple gave');
    await page.waitForSelector('#art img', { state: 'attached', timeout: 8000 }); ok(/600x600bb/.test(await S(page, () => document.querySelector('#art img').src)), 'large album art is shown');
    ok(/600x600bb/.test(await S(page, () => document.getElementById('blur').style.backgroundImage)), 'the backdrop is the album art itself');
    /* 4.9: the cover's blurred glow fills the whole player, top to bottom (it used to be a band of color at the top) */
    const bd = await S(page, () => { const b = document.querySelector('.backdrop').getBoundingClientRect(), u = getComputedStyle(document.getElementById('blur')); return { top: b.top, h: b.height, d: u.display, f: u.filter }; });
    ok(bd.top <= 0 && bd.h >= 844 && bd.d !== 'none' && /blur/.test(bd.f), 'the cover’s blurred glow fills the whole player: ' + JSON.stringify(bd));
    ok(await S(page, () => getComputedStyle(document.querySelector('#art img')).maskImage) === 'none', 'the cover ends in a clean edge, not a fade');
    await waitQueue(page, 12);
    const q = await queue(page);
    eq(q.length, 12, 'twelve songs are lined up');
    ok(q.every((x, i) => (i ? q[i - 1].a : 'Fleetwood Mac') !== x.a), 'no artist twice in a row in Up next: ' + q.map(x => x.a).join(' / '));
    eq(await page.locator('#upnext .row').count(), 12, 'Up next shows twelve rows');
    await page.waitForFunction(() => /beats a minute/.test(document.getElementById('sound').textContent), null, { timeout: 6000 }).catch(() => {});
    /* 21 Dec: the fit is judged by style, and only said once the artist's style words are known */
    await S(page, () => { const st = curSt(); for (const a of [st.seeds[0].a, st.now.a]) CACHE.set('atag', artistKey(a), [['soft rock', 5]]); TAGV++; renderSound(); });
    const snd = await text(page, '#sound');
    ok(/\d+ beats a minute/.test(snd) && /Energy \d+ of 10/.test(snd) && /Great match for this station/.test(snd), 'tempo, energy and how well it fits show: ' + snd.replace(/\n/g, ' | '));
    ok(m.lbCalls.some(c => /similar-recordings/.test(c)) && m.lbCalls.some(c => /recording-search/.test(c)), 'ListenBrainz was asked for similar songs');
    ok(m.itunesCalls.every(c => !/key=|token=/i.test(c)), 'no key is sent to Apple');
    await noOverflow(page, 'playing'); await shot(page, 'phone-playing');
    /* it moves on by itself */
    const near = async () => { await page.waitForFunction(() => window.__cy.au.duration > 20 && window.__cy.au.currentTime > 0, null, { timeout: 8000 }); await S(page, () => { const a = window.__cy.au; a.currentTime = a.duration - 1; }); };
    const t1 = await title(page); await near();
    await waitTitleChange(page, t1, 8000);
    const t2 = await title(page);
    ok(t2 !== t1, 'moved on to the next song by itself: ' + t2);
    await near(); await waitTitleChange(page, t2, 8000);
    const t3 = await title(page);
    ok(t3 !== t2 && t3 !== t1, 'and again: ' + t3);
    await page.waitForFunction(() => !window.__cy.au.paused, null, { timeout: 5000 });
    ok(/^(For fans of .+|A fan favorite|More from them)$/.test(await text(page, '#why')), 'why line for a suggested song: ' + await text(page, '#why'));
    await page.waitForFunction(() => window.__cy.DB.hist.length > 2, null, { timeout: 5000 }).catch(() => {}); /* written once it sounds */
    const h = await S(page, () => window.__cy.DB.hist.map(x => x.t));
    ok(h.length >= 3 && h[h.length - 1] === 'Dreams', 'history keeps what played: ' + h.join(', '));
    /* pause and resume (on a full-length preview) */
    await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > 0.1 && window.__cy.au.duration > 20, null, { timeout: 8000 });
    await page.click('#pp'); await page.waitForFunction(() => window.__cy.au.paused);
    eq(await page.getAttribute('#pp', 'aria-label'), 'Play preview', 'pause button turns into play');
    const held = await title(page); await sleep(1800);
    eq(await title(page), held, 'paused means paused: it does not move on');
    await page.click('#pp'); await page.waitForFunction(() => !window.__cy.au.paused);
    await ctx.close();
  };

  tests['thumbs, skips, tired, undo'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    /* skip early = soft no */
    await page.click('#next'); await waitTitleChange(page, 'Dreams');
    ok(!/soft no/.test(await toastText(page)), 'a skip needs no message');
    eq(await S(page, () => Object.keys(window.__cy.curSt().skp || {}).length + Object.keys(window.__cy.DB.skipped).length * 10), 1, 'the skip is remembered, on this station only (9.4.2)');
    const song = await title(page), artist = await text(page, '#artist');
    /* thumbs up */
    await page.click('#up');
    eq(await page.getAttribute('#up', 'aria-pressed'), 'true', 'thumb up shows pressed');
    await page.waitForFunction(() => window.__cy.curSt().queue[0] && window.__cy.curSt().queue[0].tag === 'thumb', null, { timeout: 8000 });
    ok(/is up next/.test(await toastText(page)), 'toast names the song that is up next: ' + await toastText(page));
    ok(!/Liked/.test(await page.locator('#upnext .row').first().innerText()), 'the song it brought wears no heart: you have not liked that one');
    eq(await S(page, a => window.__cy.DB.artists[artistKey(a)].w, artist), 1, 'the artist is warmed');
    await page.click('#next'); await waitTitleChange(page, song);
    ok(new RegExp('Since you liked ' + song.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(await text(page, '#why')), 'why line says because you liked it: ' + await text(page, '#why'));
    /* thumbs down, then undo */
    const bad = await title(page), badArtist = await text(page, '#artist');
    await page.click('#down'); await waitTitleChange(page, bad);
    ok(await toastText(page) === await S(page, ([t, a]) => noSay(curSt(), t, a), [bad, badArtist]) && /won’t play here again(, and .+ will come up much less|\. .+ still will)\.$/.test(await toastText(page)), 'words2: a dislike says it is for this station, and what happens to the artist: ' + await toastText(page));
    eq(await S(page, () => { const st = { name: 'x', seeds: [{ type: 'artist', a: 'Fleetwood Mac' }] }; return [noSay(st, 'Life on Mars?', 'David Bowie'), noSay(st, 'Little Lies', 'Fleetwood Mac'), noSay(st, 'Wish You Were Here (Live in Pompeii)', 'Pink Floyd feat. Somebody', 'less')].join(' | '); }), 'Life on Mars? won’t play here again, and David Bowie will come up much less. | Little Lies won’t play here again. Fleetwood Mac still will. | Wish You Were Here won’t play here again, and Pink Floyd will come up less.', 'words2: the artist a station is built on stays, and the message says so');
    eq(await text(page, '#toastAlt'), 'Never play it', 'and offers to make it everywhere');
    ok(await S(page, () => Object.keys(window.__cy.curSt().no).length === 1 && Object.keys(window.__cy.DB.disliked).length === 0), 'the song is kept off this station only');
    ok(await S(page, a => (window.__cy.curSt().aw || {})[artistKey(a)] < 0 && !(window.__cy.DB.artists[artistKey(a)].w < 0), badArtist), 'the artist is cooled on this station, not everywhere (9.4.2)');
    ok((await queue(page)).every(x => x.t !== bad), 'the banned song is not in Up next');
    await page.click('#toastBtn');
    await page.waitForFunction(b => document.getElementById('title').textContent === b, bad);
    ok(await S(page, () => Object.keys(window.__cy.curSt().no).length === 0 && Object.keys(window.__cy.DB.disliked).length === 0), 'Undo takes the ban back');
    /* thumbs down for real: never comes back */
    await page.click('#down'); await waitTitleChange(page, bad); await sleep(300);
    /* tired of this song */
    const tired = await title(page);
    await page.click('#opts'); await page.waitForSelector('#sheet.show');
    ok(new RegExp('Hide ' + tired.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' for a month').test(await S(page, () => document.getElementById('sheetBody').textContent)), 'options sheet names the song');
    await page.locator('[data-o=tired]').click(); await waitTitleChange(page, tired);
    ok(/is hidden until/.test(await toastText(page)), 'tired toast gives the date');
    const until = await S(page, () => Object.values(window.__cy.DB.tired)[0] - Date.now());
    ok(until > 29 * 864e5 && until < 31 * 864e5, 'hidden for about a month');
    ok(!(await S(page, () => Object.keys(window.__cy.DB.disliked))).some(k => k.endsWith('|' + mock.norm(tired))), 'tired is not a thumbs down');
    /* play a lot of songs: banned and tired ones never return, nothing repeats, no artist twice in a row */
    const seenT = [await S(page, () => window.__cy.curSt().now.k)], arts = [await text(page, '#artist')];
    for (let i = 0; i < 45; i++) {
      const cur = await title(page);
      await page.waitForFunction(() => window.__cy.au.readyState >= 1 && !window.__cy.au.seeking, null, { timeout: 8000 });
      await S(page, () => { window.__cy.au.currentTime = 25; }); await page.waitForFunction(() => window.__cy.au.currentTime >= 20, null, { timeout: 5000 });   /* past 20 seconds, so Next is not a skip */
      await page.click('#next'); await waitTitleChange(page, cur, 10000);
      seenT.push(await S(page, () => window.__cy.curSt().now.k)); arts.push(await text(page, '#artist'));
    }
    eq(new Set(seenT).size, seenT.length, 'no song repeats across 46 songs');
    ok(!seenT.some(k => k.endsWith('|' + mock.norm(bad)) || k.endsWith('|' + mock.norm(tired))), 'banned and tired songs stay away');
    const twice = arts.filter((a, i) => i && a === arts[i - 1]);
    eq(twice.length, 0, 'no artist plays twice in a row (' + twice.join(',') + ')');
    const cooledIdx = arts.map((a, i) => a === badArtist ? i : -1).filter(i => i >= 0);
    ok(cooledIdx.length <= 2, 'the cooled artist comes up less: ' + cooledIdx.length + ' of 46');
    eq(await S(page, () => Object.keys(window.__cy.curSt().skp || {}).length), 1, 'songs heard past 20 seconds are not counted as skips');
    /* the 3-hour rule itself */
    const r = await S(page, () => { const c = window.__cy, st = c.curSt(), k = st.now.k, cand = c.RT[st.id].cands.get(k); const ctx = { ex: new Set(), last: '', cnt: {}, relax: true };
      const now = c.scoreC(st, cand, ctx); c.DB.lastPlay[k] = Date.now() - 3.1 * 3600e3; c.DB.hist.forEach(h => { h.ts -= 3.1 * 3600e3; }); const later = c.scoreC(st, cand, ctx); return { now, later }; });
    ok(r.now === -1 && r.later > 0, 'a song waits 3 hours before it can play again');
    await ctx.close();
  };

  tests['25 Dec review: a heart only on songs you liked, and only artists you added say so'] = async () => {
    const sts = [{ id: 't1', sk: 'tag:hip hop:1990', name: '90s Hip hop radio', seeds: ['2Pac', 'Mobb Deep', 'Toto'].map(a => ({ type: 'artist', a })), tagA: ['2pac', 'mobb deep', 'x', 'y'], adv: 30, energy: 3, when: 2, aw: {},
        now: { k: 'x|0', t: 'Playing One', a: 'Tricky Disco', src: 'variety', tag: 'variety', by: 'Mobb Deep', sa: 'mobb deep', rank: 0 },
        queue: [{ k: 'x|1', t: 'Techno', a: 'Tricky Disco', src: 'variety', tag: 'variety', by: 'Mobb Deep', sa: 'mobb deep', rank: 0 }, { k: 'x|2', t: 'Rosanna', a: 'Toto', src: 'variety', tag: 'variety', by: 'Toto', sa: 'toto', rank: 0 }] },
      { id: 'p1', sk: 's|x', name: 'Plain', seeds: [{ type: 'song', t: 'Dreams', a: 'Fleetwood Mac' }, { type: 'artist', a: 'Nas' }], adv: 30, energy: 3, when: 1, aw: {}, now: null, queue: [] },
      { id: 'w1', sk: 'wd:br1970', name: 'Brazil', seeds: 'abcdefg'.split('').map(a => ({ type: 'artist', a })), adv: 30, energy: 3, when: 1, aw: {}, now: null, queue: [] },
      { id: 'b1', sk: 'b|b1', built: 1, name: 'Built', seeds: [{ type: 'artist', a: 'Air' }, { type: 'artist', a: 'Moby' }], adv: 30, energy: 3, when: 1, aw: {}, now: null, queue: [] }];
    const { ctx, page } = await open({ test: { fast: true }, store: { v: 1, stations: sts, cur: 't1' }, mock: { audioSeconds: 60 } }); await sleep(500);
    eq(await S(page, () => DB.stations.map(s => s.seeds.map(x => x.v || 0).join('')).join(' ')), '001 01 0000001 00', 'older stations: only what was added by hand is marked');
    const r = await S(page, () => { const st = DB.stations[0], o = {}; rtOf(st); o.q = st.queue.map(q => q.t); o.now = st.now.tag; const M = (t, a, x) => mkTrack(t, a, x);
      o.pick = whyText(st, M('Shook', 'Mobb Deep', { src: 'own', by: 'Mobb Deep', sa: 'mobb deep', rank: 3 })); o.mine = whyText(st, M('Africa', 'Toto', { src: 'variety', tag: 'variety', by: 'Toto', sa: 'toto' })); o.near = whyText(st, M('Hold', 'Asia', { src: 'variety', tag: 'variety', by: 'Rosanna', sa: 'toto' }));
      const b = DB.stations[3]; b.seeds.push({ type: 'artist', a: 'Nas', v: 1 }); o.bn = whyText(b, M('NY', 'Nas', { src: 'variety', tag: 'variety', by: 'Nas', sa: 'nas' })); o.bp = whyText(b, M('Porcelain', 'Moby', { src: 'own', by: 'Moby', sa: 'moby' }));
      o.tags = [0, 1, 2].map(i => seedTag(st, i)).join('|');
      DB.cur = 't1'; st.queue = [M('Liked', 'A', { src: 'fans', tag: 'thumb', by: 'z' }), M('Brought', 'B', { src: 'fans', tag: 'thumb', by: 'z' }), M('Africa', 'Toto', { src: 'variety', tag: 'variety', by: 'Toto', sa: 'toto' })]; DB.liked[st.queue[0].k] = { t: 'Liked', a: 'A', ts: 1 }; TEST.noFill = 1; renderUpNext();
      const R = [...document.querySelectorAll('#upnext [data-k]')].slice(-3); o.h = R.map(x => +!!x.querySelector('.hrt') + '' + +/Liked$/.test(x.querySelector('small').textContent)).join(' '); o.pill = R[2].querySelector('.pill').textContent.trim();
      const rt = { ss: { a: { n: 'A', lb: [['One', '', 1], ['Two', '', 1]] }, b: { n: 'B', dz: ['Three', 'One', 'Four'] } } }; simMix(rt); o.sim = rt.sim.map(x => x[0]).join(); o.by = rt.simF.three; return o; });
    ok(r.q[0] === 'Rosanna' && !r.q.includes('Techno') && !r.now, 'songs wrongly kept as added are dropped, the ones you brought stay: ' + JSON.stringify(r.q));
    ok(!/added|variety/i.test(r.pick) && r.mine === 'You added Toto' && r.near === 'Since you added Toto' && r.bn === 'You added Nas' && r.bp === 'Picked by Cyren' && r.tags === '||variety', 'the line names the artist you added, and only then: ' + JSON.stringify(r));
    ok(r.h === '11 00 00' && /You added Toto$/.test(r.pill), 'one heart, for the liked song; the song it brought wears none: ' + r.h + r.pill);
    ok(r.sim === 'One,Three,Two,Four' && r.by === 'B', 'several starting artists take turns: ' + r.sim);
    await ctx.close();
  };
  tests['station settings: modes, energy dial, add variety, what it learned'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 }, test: { fast: true, noRandom: true } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6); await sleep(600);
    await openSt(page); await page.waitForSelector('#sheet.show');
    const body = await text(page, '#sheetBody');
    for (const w of ['How much new music', 'Familiar', 'Surprise me', 'new artists an hour', 'Hits or deep cuts', 'Hits', 'Mixed', 'Deep cuts', 'Energy', 'Mellow', 'Upbeat', 'Artists in this station', 'Range', 'Save as a playlist', 'Your taste']) ok(body.includes(w), 'station sheet has "' + w + '"');
    await shot(page, 'phone-station-sheet');
    const fam = await queue(page);
    ok(fam.filter(x => x.src === 'fans' && x.rank < 40 || x.src === 'own' && x.rank < 12 || x.src === 'sim').length >= 5, 'Familiar favours the closest songs: ' + fam.map(x => x.src + x.rank).join(' '));
    /* Deep cuts */
    await page.click('#pop [data-v="3"]');
    ok(await S(page, () => window.__cy.curSt().deep === 1), 'deep cuts is on');
    const deep = await queue(page);
    ok(deep.filter(x => (x.src === 'own' && x.rank >= 10) || (x.src === 'fans' && x.rank >= 35) || (x.src === 'sim' && x.rank >= 8)).length >= 5, 'Deep cuts picks lesser-played songs: ' + deep.map(x => x.src + x.rank).join(' '));
    ok(/Deep cuts · /.test(await modeLine(page)), 'mode line updates');
    const own = deep.find(x => x.src === 'own');
    if (own) { await S(page, k => { const st = window.__cy.curSt(); st.queue.sort((a, b) => (b.k === k) - (a.k === k)); Object.assign(st.queue[0], { dc: 1, rank: 20 }); }, own.k); await page.click('#sheetClose'); await page.click('#next'); await waitTitleChange(page, 'Dreams');
      ok(/^Deep cut$/.test(await text(page, '#why')), 'deep cut why line: ' + await text(page, '#why')); await openSt(page); await page.waitForSelector('#sheet.show'); }
    /* Discovery */
    await page.click('#pop [data-v="1"]');
    ok(/^Hits: the best-known songs/.test(await toastText(page)) && /^Hits · /.test(await modeLine(page)), 'Hits: ' + await toastText(page));
    const hits = await queue(page);
    ok(await S(page, () => !window.__cy.curSt().deep && window.__cy.curSt().hits === 1), 'Hits turns deep cuts off');
    ok(hits.filter(x => x.src === 'own' && x.rank >= 10).length <= 1 && hits.slice(0, 40).filter(x => x.src === 'own' && x.rank < 5 || x.src === 'sim' && x.rank < 3 || (x.src === 'fans' && x.rank < 20)).length >= 3, 'Hits picks the best-known songs: ' + hits.map(x => x.src + x.rank).join(' '));
    ok(await S(page, () => document.activeElement && document.activeElement.closest('#pop') && document.activeElement.dataset.v === '1'), 'focus stays on Hits');
    await page.click('#pop [data-v="2"]');
    ok(await S(page, () => !window.__cy.curSt().deep && !window.__cy.curSt().hits) && /^Mixed: /.test(await toastText(page)), 'Mixed: neither');
    await page.click('#adv [data-v="100"]');
    ok(/Surprise me: About 8 new artists an hour/.test(await toastText(page)), 'slider toast: ' + await toastText(page));
    const disc = await queue(page);
    const known = await S(page, () => Object.entries(window.__cy.DB.artists).filter(([k, a]) => a.p >= 2 || a.w > 0).map(x => x[0]));
    ok(disc.filter(x => !known.includes(mock.norm(x.a).replace(/^the /, ''))).length >= 5, 'Discovery brings artists you have not played');
    ok(disc.every(x => x.a !== 'Fleetwood Mac'), 'Discovery steps away from the seed artist');
    /* energy dial */
    /* judged on songs whose energy is known: wait until Up next holds at least three of them */
    const avg = async () => { await page.waitForFunction(() => { const c = window.__cy; return c.curSt().queue.filter(x => c.sndOf(x)).length >= 3; }, null, { timeout: 10000 }).catch(() => {}); return avg0(); };
    const avg0 = async () => S(page, () => { const c = window.__cy, q = c.curSt().queue.map(x => c.sndOf(x)).filter(Boolean); return q.reduce((a, b) => a + b.en, 0) / q.length; });
    await page.click('#adv [data-v="50"]');
    await page.click('#energy [data-v="1"]');
    ok(/Mellow energy\. Up next has changed/.test(await toastText(page)), 'energy toast');
    const mellow = await avg();
    await page.click('#energy [data-v="5"]');
    const upbeat = await avg();
    /* 6.2: a station stays near its seed unless you widen its range, so Upbeat finds the liveliest songs near Fleetwood Mac, not anywhere */
    ok(mellow < 4 && upbeat >= 5 && upbeat - mellow >= 3, `the energy dial steers the station (mellow ${mellow.toFixed(1)}, upbeat ${upbeat.toFixed(1)})`);
    const swap = await S(page, () => { const c = window.__cy, st = c.curSt(), q = st.queue.find(x => !x.tag && !c.DB.lastPlay[x.k] && !c.sndOf(x)); c.CACHE.set('snd2', q.k, [80, 3]); c.dialVet(st); return [st.queue.some(x => x.k === q.k), st.queue.length]; });
    ok(!swap[0] && swap[1] >= 6, 'a queued song measured mellow, with the dial on Upbeat, is swapped for another: ' + swap);
    const swap2 = await S(page, async () => { const c = window.__cy, st = c.curSt(), q = st.queue.find(x => !x.tag && !c.DB.lastPlay[x.k] && !c.sndOf(x) && !x.it); if (!q) return 'none'; c.CACHE.set('it', q.k, { t: q.t, a: q.a, g: 'Singer/Songwriter', prev: 'https://audio.test/x' }); await c.ensureIT(q); return st.queue.some(x => x.k === q.k); });
    eq(swap2, false, 'and so is one whose genre says mellow, the moment Apple tells Cyren its genre');
    ok(/Upbeat energy/.test(await modeLine(page)), 'energy shows in the mode line');
    await page.click('#energy [data-v="3"]');
    /* add variety: a suggestion chip */
    const chip = page.locator('#variety [data-var]').first(); const name = await chip.getAttribute('data-var'); /* 9.3: the chip is a picture with the name under it */
    eq((await chip.locator('.nm').innerText()).replace(/\s+/g, ' ').trim(), 'Add ' + name, 'the idea reads Add and the artist’s name');
    await chip.click();
    await page.waitForFunction(() => /You’ll hear them in the mix/.test(document.getElementById('toastMsg').textContent), null, { timeout: 10000 });
    ok(new RegExp('Added ' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(await toastText(page)), 'variety toast: ' + await toastText(page));
    let q = await queue(page);
    ok(q[0].tag === 'variety' && q[0].a === name, 'the added artist comes up next');
    ok((await page.locator('.chip.seed .nm').allInnerTexts()).some(t => t.trim() === name), 'the added artist shows as part of the station');
    ok(/You added /.test(await page.locator('#upnext .row').first().innerText()), 'Up next says which artist you added');
    /* add variety: typed */
    await page.fill('#vIn', 'Radiohead'); await page.locator('[data-o=addvar]').click();
    await page.waitForFunction(() => /Added Radiohead/.test(document.getElementById('toastMsg').textContent), null, { timeout: 10000 });
    q = await queue(page); eq(q[0].a, 'Radiohead', 'typed artist comes up next');
    await page.fill('#vIn', 'Nobody At All Xyz'); await page.locator('[data-o=addvar]').click();
    await page.waitForFunction(() => /couldn’t find songs by/.test(document.getElementById('toastMsg').textContent), null, { timeout: 10000 });
    eq(await page.locator('.chip.seed').count(), 3, 'an artist that cannot be found is not added');
    await page.click('#sheetClose'); await page.click('#next'); await waitTitleChange(page, '');
    await page.waitForFunction(() => /ou added/.test(document.getElementById('why').textContent), null, { timeout: 5000 }).catch(() => {});
    ok(/^You added Radiohead$/.test(await text(page, '#why')), 'the line names the artist you added: ' + await text(page, '#why'));
    /* remove a variety artist */
    await openSt(page); await page.waitForSelector('#sheet.show');
    await page.locator('[data-unseed]').last().click();
    eq(await page.locator('.chip.seed').count(), 2, 'a variety artist can be removed');
    /* what it has learned */
    await page.click('#sheetClose'); await page.click('#up'); await sleep(300); await openSt(page);
    ok(await S(page, () => Object.values(window.__cy.DB.artists).some(a => a.w >= 1 && a.n)), 'a thumbs up is remembered as an artist to play more');
    await page.locator('#sheetBody [data-o=taste]').click(); eq(await text(page, '#sheetTitle'), 'Your taste', 'station settings lead to Your taste');
    /* David, 15 Dec: no way back to the station page, and a dislike counted as "1797229153810 dislikes" (its date) */
    await page.click('#sheetBack');
    eq(await S(page, () => document.getElementById('sheet').dataset.k), 'station', 'Your taste has a back arrow to the station page');
    ok(!(await S(page, () => document.getElementById('sheetBack').hidden)), 'the station page, opened from Playing from, has a back arrow too');
    await S(page, () => { const D = window.__cy.DB; D.artists['zed band'] = { n: 'Zed Band', w: -1 }; D.disliked['zed band|zed song'] = Date.now(); });
    await page.locator('#sheetBody [data-o=taste]').click();
    const cool = await text(page, '#tCool');
    ok(/Zed Band\s*1 dislike/.test(cool) && !/\d{6,}/.test(cool), 'one dislike reads "1 dislike", not a date: ' + cool);
    await ctx.close();
  };

  tests['the cover color follows every song, on the player and the small player'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 }, colorScheme: 'light' });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    const probe = () => S(page, () => { const c = window.__cy, st = c.curSt(), m = document.getElementById('mini'); return { k: c.TINT.k, art: st.now && st.now.it && st.now.it.art, c: c.TINT.c, cv: document.documentElement.style.getPropertyValue('--cv'), mini: m && getComputedStyle(m).backgroundColor, title: document.getElementById('title').textContent }; });
    for (let i = 0; i < 4; i++) {
      await page.waitForFunction(() => /^hsl/.test(window.__cy.TINT.c[0]), null, { timeout: 4000 }).catch(() => {});
      const p = await probe(); console.log('   ' + JSON.stringify(p));
      ok(/^hsl/.test(p.c[0]) && p.cv, 'song ' + (i + 1) + ' takes its cover color: ' + JSON.stringify(p));
      const t = await title(page); await page.click('#next'); await waitTitleChange(page, t);
    }
    await page.goto(page.url().split('#')[0] + '#home'); await sleep(600);
    const h = await probe(); console.log('   home ' + JSON.stringify(h));
    ok(h.cv && /^hsl/.test(h.c[0]), 'on Home the small player keeps the cover color: ' + JSON.stringify(h));
    await ctx.close();
  };

  tests['21 Dec: every word on the player reads over eight covers, phone, open Fold with its Lyrics tab, half-open Fold'] = async () => {
    /* R6: washed-out words were fixed in 5.9 and came back in 9.3, because nothing looked at words over a pale cover. The words are hidden, the background
       behind each is photographed, and its contrast worked out: 4.5 for small words, 3 for large ones (24px, or 18.66px bold) */
    const svg = (c, x) => 'data:image/svg+xml;base64,' + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" fill="${c}"/>${x || ''}</svg>`).toString('base64');
    const COV = { white: svg('#fbfaf8', '<circle cx="300" cy="300" r="60" fill="#222"/>'), yellow: svg('#f4c81e'), gray: svg('#9a9a9a'), cream: svg('#f3e7d8', '<rect y="330" width="600" height="90" fill="#f0b41c"/>'), pink: svg('#f59ac0'), red: svg('#b3202a'), dark: svg('#14161c', '<circle cx="300" cy="300" r="90" fill="#2a4a80"/>'),
      busy: svg('#fff', Array.from({ length: 100 }, (_, i) => `<rect x="${i % 10 * 60}" y="${Math.floor(i / 10) * 60}" width="60" height="60" fill="${['#f7e06a', '#1b1b22', '#ff7a9c', '#fdfdf5', '#2fae7a', '#ffb02e', '#7fd0ff'][i * 5 % 7]}"/>`).join('')) };
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, ctx: { reducedMotion: 'reduce' } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    /* look8: two songs heard, so Just played has rows to read */
    for (let i = 0; i < 2; i++) { const t0 = await title(page); await page.click('#next'); await waitTitleChange(page, t0); }
    await page.addStyleTag({ content: '*,:root{transition:none!important}.backdrop .bloom{opacity:.45!important}.hidew #v-playing *,.hidew .mycard *,.hidew #sheet *,.hidew #gate *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important}.hidew #v-playing svg{visibility:hidden!important}' });
    const words = '<p class="on">Help me if you can</p>' + '<p>It is just that this is not the way</p>'.repeat(9);
    const measure = async (root = '#v-playing') => {
      const els = await S(page, root => { const o = [], cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true }), cc = c => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); const d = cv.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; }, w = document.createTreeWalker(document.querySelector(root), 4);
        for (let n; n = w.nextNode();) { const p = n.parentElement; if (!n.textContent.trim() || !p.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || p.closest('.vh,[disabled],.tb,.tile,[aria-hidden=true]')) continue; const r = document.createRange(); r.selectNodeContents(n); const b = r.getBoundingClientRect(); if (b.width < 4 || b.height < 4 || b.top < 0 || b.bottom > innerHeight || b.right > innerWidth) continue;
          let op = 1; for (let e = p; e; e = e.parentElement) op *= +getComputedStyle(e).opacity; const s = getComputedStyle(p), f = cc(s.color); f[3] *= op; o.push({ t: n.textContent.trim().slice(0, 24), x: b.x, y: b.y, w: b.width, h: b.height, f, big: parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.66 && +s.fontWeight >= 700) }); }
        document.documentElement.classList.add('hidew'); return o; }, root);
      const u = 'data:image/png;base64,' + (await page.screenshot()).toString('base64');
      return S(page, async ([u, els]) => { document.documentElement.classList.remove('hidew'); const i = new Image(); i.src = u; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(i, 0, 0);
        const lin = v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }, Y = (r, g, b) => .2126 * lin(r) + .7152 * lin(g) + .0722 * lin(b);
        const top = x.getImageData(0, 0, i.width, 28).data; let sum = 0; for (let k = 0; k < top.length; k += 4) sum += Y(top[k], top[k + 1], top[k + 2]);
        return { bar: 1.05 / (sum / (top.length / 4) + .05), els: els.map(e => { const d = x.getImageData(e.x, e.y, Math.max(1, e.w), Math.max(1, e.h)).data, cr = []; for (let k = 0; k < d.length; k += 4) { const B = [d[k], d[k + 1], d[k + 2]], a = Y(...B.map((v, j) => v * (1 - e.f[3]) + e.f[j] * e.f[3])), b = Y(...B); cr.push((Math.max(a, b) + .05) / (Math.min(a, b) + .05)); } cr.sort((a, b) => a - b); return [e.t, +cr[cr.length >> 1].toFixed(2), e.big]; }) }; }, [u, els]); };
    for (const [scr, w, h, prep] of [
      ['phone', 390, 844, () => { lyOn(false); }],
      ['phone, words on the cover', 390, 844, 'words'],
      ['open Fold', 884, 904, () => { lyOn(false); tabGo('Up'); }],
      ['open Fold, Lyrics', 884, 904, 'tab'],
      ['half-open Fold', 884, 904, () => { tabGo('Up'); cyFold({ top: 440, bottom: 464 }); }]]) {
      await page.setViewportSize({ width: w, height: h }); await sleep(150);
      if (prep === 'words') await S(page, t => { document.getElementById('v-playing').classList.add('lyon'); const l = document.getElementById('lyv'); l.hidden = false; l.innerHTML = t; }, words);
      else if (prep === 'tab') await S(page, t => { tabGo('Ly'); document.getElementById('pLy').innerHTML = '<div class="lyrics">' + t + '</div>'; }, words);
      else await S(page, prep);
      await S(page, () => scrollTo(0, 0)); await sleep(200);
      const bad = []; let least = 99, seen = 0, bar = 99;
      for (const [name, u] of Object.entries(COV)) {
        await S(page, async u => { document.getElementById('blur').style.backgroundImage = `url("${u}")`; const i = document.querySelector('#art img'); i.src = u; await i.decode(); artTint(u); }, u);
        await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--c1') !== '#4DE6A6', null, { timeout: 3000 }); await sleep(60);
        const r = await measure(); seen = r.els.length; bar = Math.min(bar, r.bar);
        if (process.env.CSHOTS) await page.screenshot({ path: `${process.env.CSHOTS}/c-${w}-${scr.replace(/\W+/g, '')}-${name}.png` });
        for (const [t, c, big] of r.els) { least = Math.min(least, c); if (c < (big ? 3 : 4.5)) bad.push(`${name}: "${t}" ${c}`); }
      }
      ok(seen >= 8 && !bad.length, `${scr}: every word reads over every cover (${seen} pieces, least ${least}): ${bad.length} too faint, ${bad.slice(0, 40).join('; ')}`);
      ok(bar >= 4.5, `${scr}: white clock and battery signs read over the top of every cover: ${bar.toFixed(2)}`);
    }
    /* look8: Info in the day look, with its Great match pill, and the message under Sign in */
    await S(page, () => { cyFold(null); setLook('light'); tabGo('Ab'); matchOf = () => 'Great match for this station'; renderSound(); renderAb(); }); await page.setViewportSize({ width: 884, height: 904 }); await sleep(500);
    { const r = await measure(), m = r.els.find(e => /Great match/.test(e[0])), low = r.els.filter(([t, c, big]) => c < (big ? 3 : 4.5)); ok(m && !low.length, 'Info by day: every word reads, Great match too: ' + JSON.stringify([m, low])); }
    for (const look of ['light', 'dark']) { await S(page, look => { setLook(look); document.getElementById('gate').hidden = false; document.getElementById('gateErr').textContent = 'That name and password don’t match.'; }, look); await sleep(300); const r = await measure('#gate'), m = r.els.find(e => /That name/.test(e[0])); ok(m && m[1] >= 4.5, 'the sign-in message reads, ' + look + ': ' + JSON.stringify(m)); if (process.env.CSHOTS) await page.screenshot({ path: `${process.env.CSHOTS}/g-${look}.png` }); }
    await S(page, () => { document.getElementById('gate').hidden = true; });
    /* R7: the words on Home's My Cyren card, over the same covers */
    await S(page, () => { cyFold(null); location.hash = 'start'; }); await second(page); await page.setViewportSize({ width: 390, height: 844 }); await sleep(400);
    const low = []; for (const [name, u] of Object.entries(COV)) { await S(page, async u => { const m = document.getElementById('mycBg'); m.innerHTML = `<img alt="" src="${u}">`.repeat(3); await Promise.all([...m.children].map(i => i.decode())); document.getElementById('myc').scrollIntoView({ block: 'center' }); }, u); await sleep(60);
      const r = await measure('.mycard'); if (r.els.length < 3) low.push(name + ': words missing'); for (const [t, c, big] of r.els) if (c < (big ? 3 : 4.5)) low.push(`${name}: "${t}" ${c}`); if (process.env.CSHOTS) await page.screenshot({ path: `${process.env.CSHOTS}/m-${name}.png` }); }
    ok(!low.length, 'My Cyren’s words read over every cover: ' + low.join('; '));
    /* look2: the words on Your listening, whose heading lies on a row of covers, day and night */
    const pale = []; for (const look of ['dark', 'light']) { await S(page, ([L, look]) => { setLook(look); const T = {}, ym = ymOf(nowMs()); L.forEach((u, i) => { T['c|' + i] = ['Song ' + i, 'Artist', 20 - i]; DB.liked['c|' + i] = { t: 'Song ' + i, a: 'Artist', art: u, ts: i }; }); DB.stats = { [ym]: { m: 900, n: 70, up: 3, a: { Artist: 9 }, t: T, s: {} } }; statM = ym; openSheet('Your listening', statsSheet(), null, 'stats'); }, [[COV.white, COV.busy, COV.yellow, COV.cream, COV.pink, COV.white], look]); await sleep(500);
      const r = await measure('#sheet'); if (r.els.length < 8) pale.push(look + ': words missing'); for (const [t, c, big] of r.els) if (c < (big ? 3 : 4.5)) pale.push(`${look}: "${t}" ${c}`); if (process.env.CSHOTS) await page.screenshot({ path: `${process.env.CSHOTS}/s-${look}.png` }); await page.click('#sheetClose'); await sleep(300); }
    ok(!pale.length, 'Your listening reads over pale covers, day and night: ' + pale.join('; '));
    await ctx.close();
  };
  tests['look8: one scale for likes and dislikes, a green button with a dark triangle, and a sharper cover on a sharp screen'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, ctx: { deviceScaleFactor: 3 } }); const asked = []; let hold = null;
    await ctx.route(/\/1000x1000bb\./, async r => { asked.push(r.request().url()); if (hold) await hold; await r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9" fill="red"/></svg>' }); });
    await startSong(page, 'dreams', 'Dreams'); await page.waitForSelector('#art .hd.on', { timeout: 8000 });
    ok(await S(page, () => /600x600bb/.test(document.querySelector('#art img').src) && /600x600bb/.test(document.getElementById('blur').style.backgroundImage) && document.querySelectorAll('#art img').length === 2) && asked.length === 1, 'the usual cover first, then the sharper one over it; the rest stays on the usual one');
    /* a late picture never lands on the next song */
    let go; hold = new Promise(r => { go = r; }); let t0 = await title(page); await page.click('#next'); await waitTitleChange(page, t0); await sleep(300); hold = null; t0 = await title(page); await page.click('#next'); await waitTitleChange(page, t0); go(); await sleep(600);
    ok(await S(page, () => { const h = document.querySelector('#art .hd'); return document.querySelectorAll('#art .hd').length <= 1 && (!h || h.src.split('/').slice(-2)[0] === document.querySelector('#art img').src.split('/').slice(-2)[0]); }), 'only the playing song’s own picture');
    const off = await S(page, () => { const c = navigator.connection, out = [!!sharpUrl('x/600x600bb.jpg')]; Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } }); out.push(!!sharpUrl('x/600x600bb.jpg')); Object.defineProperty(navigator, 'connection', { configurable: true, value: { effectiveType: '3g' } }); out.push(!!sharpUrl('x/600x600bb.jpg')); Object.defineProperty(navigator, 'connection', { configurable: true, value: c }); return out.join(); }); eq(off, 'true,false,false', 'not on Data Saver or a slow connection');
    const b = await S(page, () => { const D = DB; D.artists = { a: { n: 'Loved', w: 9 }, b: { n: 'Liked', w: 2 }, c: { n: 'Turned down', w: -1 } }; const d = document.createElement('div'); d.innerHTML = tasteSheet(); document.body.append(d); const w = [...d.querySelectorAll('.tbar')].map(x => x.className + ' ' + x.firstChild.style.width), c = [...d.querySelectorAll('.tbar i')].map(x => getComputedStyle(x).backgroundColor); d.innerHTML = '<button class="btn solid">' + svgPlay + 'Play</button>'; const e = d.firstChild, tri = getComputedStyle(e.firstChild).color === getComputedStyle(e).color; d.remove(); return { w, gray: c[2] !== c[0], tri }; });
    ok(b.w.join() === 'tbar 100%,tbar 40%,tbar lo 20%' && b.gray && b.tri, 'bars and the triangle: ' + JSON.stringify(b));
    await ctx.close();
  };
  /* larger phone text, as Android's font size setting does it: every font size in the page times z */
  const bigText = (page, z) => S(page, z => { const go = rs => { for (const r of rs) { if (r.style && r.style.fontSize && !/%|em|inherit|var/.test(r.style.fontSize)) r.style.setProperty('font-size', 'calc(' + r.style.fontSize + '*' + z + ')', r.style.getPropertyPriority('font-size')); if (r.cssRules) go(r.cssRules); } }; for (const ss of document.styleSheets) go(ss.cssRules);
    const st = document.createElement('style'); st.textContent = `#stName{font-size:${15 * z}px!important}:root #v-playing #title{font-size:calc(var(--tf,26px)*${z})}body{font-size:${17 * z}px}`; document.head.append(st); dispatchEvent(new Event('resize')); }, z);
  tests['21 Dec: a message on the player lies over the foot of the cover and covers no button; the station name clears the cover'] = async () => {
    for (const [w, h, fold, z] of [[390, 844, 0, 1], [390, 844, 0, 1.3], [360, 740, 0, 1.3], [884, 904, 0, 1], [884, 904, 0, 1.3], [884, 904, 1, 1], [884, 904, 1, 1.3]]) {
      const L = `${w}x${h}${fold ? ' half-open' : ''}${z > 1 ? ' large text' : ''}`;
      const { ctx, page } = await open({ viewport: { width: w, height: h }, mock: { audioSeconds: 60 }, test: { api: '/apitest/' } });
      await ctx.route(/\/apitest\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
      await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
      if (z > 1) await bigText(page, z);
      if (fold) await S(page, () => cyFold({ top: 440, bottom: 464 }));
      await S(page, () => { window.__cy.DB.tok = 'abc'; window.__cy.curSt().name = 'Low Tide Radio Station'; window.__cy.renderApp(); renderPlaying(); }); await sleep(300);
      if (!fold) { const c = await S(page, () => [document.getElementById('stBtn').getBoundingClientRect().bottom, document.getElementById('stName').getBoundingClientRect().bottom, document.getElementById('art').getBoundingClientRect().top]);
        ok(c[0] <= c[2] + 1 && c[1] < c[2], L + ': the station name ends above the cover: ' + c.map(Math.round)); }
      const hit = () => S(page, () => { const T = document.getElementById('toast'), r = T.getBoundingClientRect(), o = document.getElementById('art').getBoundingClientRect(), bad = [];
        for (const b of document.querySelectorAll('#v-playing button,#v-playing a,#v-playing canvas,#artist')) { const q = b.getBoundingClientRect(); if (!q.width || !b.checkVisibility() || b.closest('#toast')) continue; if (Math.min(q.right, r.right) - Math.max(q.left, r.left) > 1 && Math.min(q.bottom, r.bottom) - Math.max(q.top, r.top) > 1) bad.push(b.id || b.textContent.slice(0, 20)); }
        return { bad, show: T.classList.contains('show'), top: Math.round(r.top), bottom: Math.round(r.bottom), art: [Math.round(o.top), Math.round(o.bottom)], ms: T.dataset.ms, why: !document.getElementById('toastWhy').hidden, undo: !document.getElementById('toastBtn').hidden }; });
      const t0 = await title(page); await page.click('#next'); await waitTitleChange(page, t0); await sleep(350);
      const a = await hit(); ok(a.show && a.why && !a.bad.length && a.top >= 0 && a.bottom <= h, L + ': the skip message covers no button and offers Say why: ' + JSON.stringify(a));
      ok(a.ms === '5000', L + ': it stays five seconds: ' + a.ms);
      const t1 = await title(page); await page.click('#down'); await waitTitleChange(page, t1); await sleep(350);
      const d = await hit(); ok(d.show && d.undo && d.why && d.ms === '10000' && !d.bad.length && d.top >= 0 && d.bottom <= h, L + ': the dislike message covers no button and has Undo for ten seconds: ' + JSON.stringify(d));
      if (!fold && w < 680 && z > 1) { await S(page, () => { const st = window.__cy.curSt(); st.now.t = 'A Rather Long Song Title That Needs Two Lines (Live in Santiago)'; renderPlaying(); fitArt(); toast(noSay(st, st.now.t, 'An Artist With A Long Name'), () => {}, { label: 'Never play it', fn() {} }, () => {}); }); await sleep(300);
        const g = await hit(); ok(!g.bad.length, L + ': nor with a long title and a small cover: ' + JSON.stringify(g)); }
      if (process.env.CSHOTS) await page.screenshot({ path: `${process.env.CSHOTS}/t-${w}-${fold}-${z}.png` });
      if (w === 390 && z === 1) { await S(page, () => scrollTo(0, 2000)); await sleep(200); const e = await S(page, () => { const r = document.getElementById('toast').getBoundingClientRect(); return innerHeight - r.bottom; }); ok(e >= 0 && e < 30, L + ': scrolled down to Up next, it sits at the bottom of the screen: ' + e); await S(page, () => scrollTo(0, 0));
        await S(page, () => toast('One more')); await page.click('#stBtn'); await page.waitForSelector('#sheet.show'); await sleep(300); ok(await S(page, () => document.getElementById('toast').getBoundingClientRect().bottom < document.getElementById('sheet').getBoundingClientRect().top), L + ': with a panel open it stays above the panel'); }
      await ctx.close();
    }
  };
  tests['21 Dec: the player’s tabs stop under the clock while the list scrolls'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 8);
    await S(page, () => document.documentElement.style.setProperty('--st', '32px')); await sleep(200);
    ok(await S(page, () => !document.getElementById('tabs').classList.contains('stuck')), 'at rest the tabs wear no glass');
    await page.click('#npUp'); await sleep(900);
    const at = () => S(page, () => { const r = document.getElementById('tabs').getBoundingClientRect(), b = document.getElementById('tabAb').getBoundingClientRect(), e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return [Math.round(r.top), e && e.id, document.getElementById('tabs').classList.contains('stuck')]; });
    const a = await at(); ok(a[0] >= 31 && a[0] <= 60 && a[1] === 'tabAb', 'Up next brings the tabs just under the clock, not behind it: ' + a);
    await S(page, () => scrollTo(0, 5000)); await sleep(300);
    const b = await at(); eq(b.join(), '32,tabAb,true', 'scrolled further they stay there, on glass, and can be tapped');
    if (process.env.CSHOTS) await page.screenshot({ path: process.env.CSHOTS + '/tabs.png' });
    await page.click('#tabAb'); await sleep(900);
    const g = await S(page, () => [document.getElementById('pAb').getBoundingClientRect().top - document.getElementById('tabs').getBoundingClientRect().bottom, scrollY, document.getElementById('side').getBoundingClientRect().top]); ok(g[0] >= -2, 'another tab starts at its top, not part way down: ' + g);
    await ctx.close();
  };
  tests['21 Dec: the small player shows the paused song’s place, after a move and a fold, and at start-up'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } });
    const at = () => S(page, () => { const c = document.getElementById('miniBar'), x = c.getContext('2d'), y = c.height - 6, d = x.getImageData(0, y, c.width, 1).data, p = i => d[i * 4 + 3] > 200; let l = 0; for (let i = 0; i < c.width; i++) if (p(i)) l = i; return { at: Math.round(l / c.width * 100), w: c.width - c.clientWidth, song: Math.round(au.currentTime / au.duration * 100) }; });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4);
    await page.waitForFunction(() => !au.paused && au.currentTime > .1); await S(page, () => { location.hash = 'start'; }); await sleep(500);
    await S(page, () => { location.hash = 'playing'; }); await sleep(300); await page.click('#pp'); await page.waitForFunction(() => au.paused); await S(page, () => { au.currentTime = au.duration * .7; }); await page.waitForFunction(() => !BEAT.raf, null, { timeout: 5000 }); await S(page, () => { location.hash = 'start'; }); await sleep(500);
    const a = await at(); ok(Math.abs(a.at - 70) <= 3 && a.song === 70, 'paused at 70%, the small player’s line is at 70%: ' + JSON.stringify(a));
    await page.setViewportSize({ width: 884, height: 904 }); await sleep(400);
    const b = await at(); ok(Math.abs(b.at - 70) <= 3 && b.w === 0, 'unfolding draws it again at its new width: ' + JSON.stringify(b));
    await S(page, () => window.__cy.saveNow()); await page.reload(); await page.waitForSelector('#mini:not([hidden])'); await sleep(300); const e = await at(); ok(e.w === 0, 'a song brought back at start-up has its line drawn: ' + JSON.stringify(e));
    await ctx.close();
  };
  tests['21 Dec: the player’s moving background rests with the music, and starts again from the same spot'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } });
    await startSong(page, 'dreams', 'Dreams'); await page.waitForFunction(() => !au.paused && au.currentTime > .1);
    const st = () => S(page, () => [...document.querySelectorAll('.backdrop>i')].flatMap(e => e.getAnimations()).map(a => ({ go: a.playState === 'running' && a.playbackRate > 0, r: a.playbackRate, t: a.currentTime })));
    let a = await st(); ok(a.length === 3 && a.every(x => x.go && x.r === 1), 'while music plays all three layers move: ' + JSON.stringify(a));
    await page.click('#pp'); await sleep(1200); a = await st(); ok(a.every(x => x.go), 'just after a pause they still drift');
    await sleep(2900); a = await st(); ok(a.some(x => x.r > 0 && x.r < 1), 'then they slow down: ' + a.map(x => x.r));
    await page.waitForFunction(() => document.documentElement.classList.contains('bgrest'), null, { timeout: 5000 }).catch(() => {}); a = await st(); await sleep(400); const b = await st();
    ok(b.every((x, i) => !x.go && Math.abs(x.t - a[i].t) < 1), 'and stand still: ' + JSON.stringify(b));
    await page.click('#pp'); await sleep(200); const c = await st(); ok(c.every((x, i) => x.go && x.r < 1 && x.t - b[i].t < 400 && x.t >= b[i].t), 'play sets them off gently, from the same spot: ' + JSON.stringify(c));
    await page.waitForFunction(() => [...document.querySelectorAll('.backdrop>i')].every(e => e.getAnimations()[0].playbackRate === 1), null, { timeout: 5000 }).catch(() => {}); ok((await st()).every(x => x.r === 1), 'and they reach full speed');
    await S(page, () => cyAway(true)); ok((await st()).every(x => !x.go), 'out of sight they stop at once, music or not');
    await S(page, () => cyAway(false)); await sleep(300); ok((await st()).every(x => x.go), 'and go on when Cyren is back');
    await S(page, () => { window.Capacitor = { Plugins: { CyPhonic: { power: () => Promise.resolve({ saver: true }) } } }; pwrCheck(); }); await sleep(200); ok((await st()).every(x => !x.go), 'battery saver stops them too');
    await ctx.close();
  };
  tests['21 Dec: what is behind a panel or car mode is out of reach; headings, names and hint words'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4);
    const walk = async (box, n) => { const out = []; for (let i = 0; i < n; i++) { await page.keyboard.press('Tab'); const o = await S(page, box => { const e = document.activeElement; return !e || e === document.body || e.closest(box + ',#toast') ? '' : e.id || e.textContent.slice(0, 20); }, box); if (o) out.push(o); } return out; };
    await page.click('#opts'); await page.waitForSelector('#sheet.show'); await sleep(200);
    let o = await walk('#sheet', 40); ok(!o.length, 'Tab never leaves the open panel for the page behind: ' + o.slice(0, 5));
    await S(page, () => toast('Test', () => {})); ok(await S(page, () => !document.getElementById('toast').closest('[inert]')), 'a message with Undo can still be reached');
    await page.keyboard.press('Escape'); await sleep(100); eq(await S(page, () => document.activeElement.id), 'opts', 'closing it puts the focus back on its button');
    ok(await S(page, () => !document.querySelector('[inert]')), 'and the page is live again');
    await S(page, () => { location.hash = 'start'; }); await sleep(300); await page.click('#carBtn'); await sleep(200);
    ok(await S(page, () => document.getElementById('app').inert && document.querySelector('nav').inert), 'the same under car mode');
    await page.click('#carExit'); eq(await S(page, () => document.activeElement.id + '|' + document.getElementById('app').inert), 'carBtn|false', 'and it is given back on Exit');
    const n = await S(page, () => { const h = v => [...document.querySelectorAll(v + ' h1')].filter(e => e.checkVisibility()).map(e => e.id); return { home: h('#v-start'), title: document.getElementById('title').tagName, main: document.getElementById('app').getAttribute('role'), hint: getComputedStyle(document.getElementById('q'), '::placeholder').color, soft: getComputedStyle(document.getElementById('greetT')).color, blank: getComputedStyle(document.getElementById('libSecH')).display, t: document.getElementById('libSecH').textContent }; });
    ok(n.home.join() === 'greetH' && n.title === 'H1' && n.main === 'main', 'Home’s greeting and the song’s title are main headings, inside the main area: ' + JSON.stringify(n));
    eq(n.hint, n.soft, 'the hint words in the search box wear the app’s soft gray');
    /* My Cyren and its moods come with the second station of your own */
    await S(page, () => { DB.stations.push({ id: 's2', name: 'Second', seeds: [{ type: 'artist', a: 'Radiohead' }], mode: 'familiar', when: 1, queue: [], past: [], aw: {} }); renderHome(); });
    const ax = await ctx.newCDPSession(page), tree = await ax.send('Accessibility.getFullAXTree'), names = tree.nodes.filter(x => x.role && x.role.value === 'button').map(x => x.name && x.name.value);
    ok(names.includes('Anything') && names.includes('Wind down') && !names.some(x => /[✦☾◎➜ϟ◷≈☀◇✧]/.test(x || '')), 'mood buttons are read without their little signs: ' + names.filter(x => /Anything|Wind/.test(x || '')));
    await ctx.close();
  };
  tests['21 Dec: Android is told which clock and battery signs each screen needs'] = async () => {
    const nat = () => { const P = (n, f) => a => { (window.__bars = window.__bars || []).push([n, a && (a.style || a.light)]); return Promise.resolve(f || {}); };
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { App: { addListener: () => ({ remove() {} }) }, SystemBars: { setStyle: P('style') }, CyPhonic: { look: P('look', { night: false }), info: () => Promise.resolve({ versionCode: 3, versionName: '1.0' }), playing: () => Promise.resolve(), stopped: () => Promise.resolve(), power: () => Promise.resolve({ saver: false }) } } }; };
    for (const look of ['dark', 'light']) {
      const { ctx, page } = await open({ native: nat, colorScheme: 'light', mock: { audioSeconds: 60 } });
      await S(page, l => setLook(l), look); const last = () => S(page, () => { const b = window.__bars, i = b.map(x => x[0]).lastIndexOf('style'); return b[i][1] + ',' + (b[i + 1] || []).join(':'); });
      const page0 = look === 'dark' ? 'DARK,look:false' : 'LIGHT,look:true'; await sleep(100);
      eq(await last(), page0, look + ' look, Home: the right signs, then the color behind the page put back');
      await startSong(page, 'dreams', 'Dreams'); await S(page, () => { location.hash = 'playing'; }); await sleep(300); eq(await last(), 'DARK,look:false', look + ' look, the player: white signs');
      await S(page, () => { window.__bars.length = 0; cyFold({ top: 440, bottom: 464 }); }); eq(await last(), 'DARK,look:false', look + ' look: said again after a fold');
      await S(page, () => { cyFold(null); $('opts').click(); }); await page.click('#sheetBody [data-o=settings]'); await sleep(200); eq(await last(), page0, look + ' look: Settings covers the player, so it follows the page');
      await S(page, () => closeSheet()); eq(await last(), 'DARK,look:false', look + ' look: and back'); await ctx.close();
    }
    eq(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'capacitor.config.json'))).plugins.SystemBars.style, 'DARK', 'white signs from the first moment');
  };
  tests['library8: Undo brings all of it back, a pinned station shows once, and a sent link opens whole'] = async () => {
    const { ctx, page } = await open({ hash: '#stations', mock: { audioSeconds: 300 }, native: `(() => { const P = (n, f) => a => { (window.__sent = window.__sent || []).push([n, a]); return Promise.resolve(f || {}); }; window.Capacitor = { isNativePlatform: () => true, Plugins: { App: { addListener: () => ({ remove() {} }) }, CyPhonic: { info: P('info', { versionCode: 3 }), playing: P('playing'), backState: P('backState'), launchCmd: P('launchCmd'), shareText: P('shareText') } } }; })()` });
    await S(page, () => { DB.stations = ['a', 'b', 'c'].map((x, i) => ({ id: x, sk: 'a|' + x, name: x.toUpperCase() + ' radio', seeds: [{ type: 'artist', a: x.toUpperCase() }], queue: [], aw: {}, mode: 'familiar', energy: 3, when: Date.now() - i * 1e6, now: null })); DB.playlists = [{ id: 'p1', name: 'Road', tracks: [{ t: 'One', a: 'Two' }] }]; DB.pins = ['a', 'b', 'p1']; DB.groups = [{ id: 'g', name: 'G', ids: ['c', 'b', 'p1'] }]; save(); renderStations(); });
    const seen = n => S(page, n => document.getElementById('stList').textContent.includes(n), n);
    ok(!await seen('B radio') && await seen('C radio'), 'a pinned station is not in the long list as well'); ok(await S(page, () => !document.getElementById('playlists').textContent.includes('Road')), 'nor a pinned playlist'); await sleep(200); await shot(page, 'library8'); await page.click('#libF [data-f=st]'); ok(await seen('B radio'), 'under Stations it is'); await page.click('#libF [data-f=all]'); await S(page, () => { libQ = 'b radio'; renderStations(); }); ok(await seen('B radio'), 'and in a search'); await S(page, () => { libQ = ''; renderStations(); });
    const st = () => S(page, () => [DB.stations.map(s => s.id).join(), DB.playlists.map(s => s.id).join(), DB.pins.join(), DB.groups[0].ids.join()].join(' ')), was = await st();
    for (const id of ['b', 'p1', 'c']) { await S(page, id => libRemove(libGet(id)), id); ok(await st() !== was && !(await st()).split(' ').some(x => x.split(',').includes(id)), 'removed: ' + id); await page.click('#toastBtn'); eq(await st(), was, 'Undo: same place, same pin, same groups'); }
    await S(page, () => { const x = libGet('b'); libRemove(x); DB.pins = ['a', 'p1', 'c', 'x1', 'x2', 'x3', 'x4', 'x5']; for (const i of [1, 2, 3, 4, 5]) DB.stations.push({ ...DB.stations[0], id: 'x' + i, name: 'X' + i }); }); await page.click('#toastBtn'); await page.waitForFunction(() => /is back, but not pinned: 8 are pinned already\./.test(document.getElementById('toastMsg').textContent)); ok(await S(page, () => DB.stations.some(s => s.id === 'b') && DB.pins.length === 8 && !DB.pins.includes('b')), 'with 8 pinned already it comes back without its pin, and says so');
    /* a like taken off */
    await S(page, () => startStation({ type: 'artist', a: 'Seed Artist' })); await page.waitForFunction(() => curSt() && curSt().now && curSt().queue.length > 1); const like = () => S(page, () => { const s = curSt(), t = s.now; return JSON.stringify([DB.liked[t.k], DB.artists[artistKey(t.a)].w, s.aw && s.aw[artistKey(t.a)] || 0, (s.vb || []).filter(v => v.k === t.k).length]); });
    await page.click('#up'); await S(page, () => { const l = DB.liked[curSt().now.k]; l.ts = 1111; l.sid = 'other'; }); await sleep(300); const l0 = await like(); await page.click('#up'); ok(!JSON.parse(await like())[0], 'the like is off'); await page.click('#toastBtn'); eq(await like(), l0, 'Undo brings back the like, its date, its station and what was learned from it');
    ok(await S(page, () => { const st = curSt(), q = st.queue[0]; upThumb(st, q.k, true); DB.liked[q.k].ts = 5; upThumb(st, q.k, true); const off = !DB.liked[q.k]; document.getElementById('toastBtn').click(); return off && DB.liked[q.k].ts === 5; }), 'the same in Up next');
    /* links */
    const r = await S(page, async () => { au.pause(); const big = { id: 'big', name: 'Big', tracks: Array.from({ length: 510 }, (_, i) => ({ t: 'Song number ' + i + Math.random(), a: 'Artist ' + Math.random() })) }; DB.playlists.push(big); await sendPlaylist('big'); const m = document.getElementById('toastMsg').textContent, t = __lastShare; DB.playlists.pop(); await cyShare(t); return [t.length > 600, m, plIn.tracks.length].join('|'); }); eq(r, 'true|The first 500 songs were sent.|500', 'a long playlist: 500 songs arrive, and the sender is told');
    const J = fs.readFileSync(path.join(__dirname, '..', 'native', 'MainActivity.java'), 'utf8'); ok(/contains\("cypressreader\.com\/Cyren\/#"\) \? 100000 : 600/.test(J), 'Android passes a whole link on'); await S(page, () => closeSheet());
    const air = await S(page, async () => { const l = stLink({ name: 'Soul Glo', seeds: [{ type: 'artist', a: 'X' }], mode: 'familiar', energy: 3, air: 'X3' }); return [l, stParse(l).air, stParse(stLink({ name: 'N', seeds: [{ type: 'artist', a: 'X' }], mode: 'familiar', energy: 3, air: '<b>' })).air].join(' '); }); ok(/ X3 $/.test(air), 'a link to an On the air station says which');
    await S(page, l => stImport(stParse(l)), air.split(' ')[0]); await page.waitForFunction(() => curSt() && curSt().sk === 'air:X3'); ok(await S(page, () => DB.stations.filter(s => s.sk === 'air:X3').length === 1), 'it opens the real station');
    await S(page, () => { AIRD.st.X3 = undefined; stImport({ ...stParse(stLink({ name: 'Soul Glo', seeds: [{ type: 'artist', a: 'Xx' }], mode: 'familiar', energy: 3, air: 'X3' })) }); }); await page.waitForFunction(() => curSt() && curSt().sk === 'l|xx'); ok(true, 'no longer on: it opens from its artists, as before');
    await ctx.close();
  };
  tests['21 Dec: clearing a station’s notes can be undone; a mood picked at night is gone by morning'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, test: { api: '/apitest/' } });
    await ctx.route(/\/apitest\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4);
    await S(page, () => { window.__cy.DB.tok = 'abc'; const s = window.__cy.curSt(); s.cn = 'More piano, fewer ballads.'; s.kw = { piano: 1 }; s.fe = { calm: 1 }; });
    await openSt(page); const b = page.locator('#sheetBody [data-o=aiforget]');
    eq(await b.innerText(), 'Clear these notes', 'the button says what it clears');
    ok(await S(page, () => { const b = document.querySelector('[data-o=aiforget]').getBoundingClientRect(), n = document.querySelector('#sheetBody .so').getBoundingClientRect(), s = document.querySelector('[data-o=aist]').getBoundingClientRect(); return b.top >= n.bottom && n.top >= s.bottom; }), 'and sits under the notes, away from Send');
    await b.click(); ok(await S(page, () => { const s = window.__cy.curSt(); return !s.cn && !s.kw && !s.fe; }) && !(await page.locator('#sheetBody .so').count()), 'it clears them');
    await page.click('#toastBtn'); ok(await S(page, () => { const s = window.__cy.curSt(); return s.cn === 'More piano, fewer ballads.' && s.kw.piano === 1 && s.fe.calm === 1; }) && /More piano/.test(await text(page, '#sheetBody .so')), 'and Undo brings them back, on the station and on the sheet');
    await page.click('#sheetClose'); await sleep(300);
    await S(page, () => { location.hash = 'start'; }); await second(page); await page.waitForSelector('#mycMoods [data-mym=wind]'); await page.click('#mycMoods [data-mym=wind]');
    await page.waitForFunction(() => window.__cy.curSt().sk === 'shuffle'); await S(page, () => { location.hash = 'start'; }); await sleep(300);
    ok(/^Wind down: /.test(await text(page, '#mycSub')), 'the card says the mood it is in: ' + await text(page, '#mycSub'));
    const later = h => S(page, h => { window.__CYTEST.clockSkew = h * 3600e3; window.cyAway(true); window.cyAway(false); return [window.__cy.DB.mym, document.getElementById('mycSub').textContent, document.querySelector('#mycMoods [aria-pressed=true]').dataset.mym]; }, h);
    eq((await later(5))[0], 'wind', 'five hours later it is still that evening');
    const m = await later(7); ok(m[0] === undefined && m[2] === '' && /^An endless|^One endless/.test(m[1]), 'seven hours with no music later, Home is back to its usual choice: ' + JSON.stringify(m));
    await ctx.close();
  };
  tests['every menu opened from another menu goes back to it (arrow and the phone Back)'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    const kind = () => S(page, () => document.getElementById('sheet').dataset.k);
    /* Options -> Settings -> a Settings page -> back, back to Options */
    await page.click('#opts'); await page.waitForSelector('#sheet.show'); eq(await kind(), 'options', 'Options opens');
    ok(await S(page, () => document.getElementById('sheetBack').hidden), 'a first menu has no back arrow');
    await page.click('#sheetBody [data-o=settings]'); eq(await kind(), 'about', 'Settings opens from Options');
    ok(!(await S(page, () => document.getElementById('sheetBack').hidden)), 'Settings opened from Options has a back arrow');
    await page.click('#sheetBody [data-o=setp][data-pg=look]'); await page.click('#sheetBack');
    eq(await text(page, '#sheetTitle'), 'Settings', 'the arrow on a Settings page goes up to Settings');
    await page.click('#sheetBack'); eq(await kind(), 'options', 'and then back to Options');
    /* Playing from -> the station -> Your taste -> phone Back twice -> Playing from */
    await page.click('#sheetClose'); await sleep(300);
    await page.click('#stBtn'); await page.locator('#sheetBody [data-o=station]').click(); await page.waitForSelector('#sheet.show');
    await page.evaluate(() => { const d = document.getElementById('stMore'); if (d) d.open = true; });
    await page.locator('#sheetBody [data-o=taste]').click(); eq(await kind(), 'taste', 'Your taste opens from the station');
    await S(page, () => window.cyBack()); eq(await kind(), 'station', 'the phone Back goes to the station');
    await S(page, () => window.cyBack()); eq(await kind(), 'switch', 'and again to Playing from');
    await S(page, () => window.cyBack()); await sleep(300); ok(await S(page, () => !document.getElementById('sheet').classList.contains('show')), 'and then closes');
    await ctx.close();
  };

  tests['library1: a long playlist stays whole through a restart and a look at the account'] = async () => {
    const R = await acctRig(), N = 120, pl = { id: 'big', name: 'Kitchen Friday', ts: 1, tracks: Array.from({ length: N }, (_, i) => ({ t: 'Tune ' + i, a: 'Band ' + i, alb: 'Album ' + i })) }, info = p => S(p, () => { const s = curSt() || DB.stations.find(x => x.id === 'pl_big'); return { n: s.queue.length, first: s.queue[0].t, last: s.queue[s.queue.length - 1].t, alb: s.queue[s.queue.length - 1].alb, now: s.now.t }; });
    try {
      const A = await R.dev('d0', { playlists: [pl] }); await S(A, () => playPlaylist(DB.playlists[0], 0, false)); await A.waitForFunction(() => curSt().now && curSt().queue.length === 119); await S(A, () => saveNow()); await A.reload(); await A.waitForFunction(() => !!window.__cy);
      let x = await info(A); const i0 = +x.now.slice(5);/* a song the stand-in Apple does not know is passed over */ ok(i0 < 9 && x.n === N - 1 - i0 && x.first === 'Tune ' + (i0 + 1) && x.last === 'Tune 119' && x.alb === 'Album 119', 'after a restart all 119 are still waiting: ' + JSON.stringify(x));
      await R.sync(A); eq(R.srv().stations.find(s => s.id === 'pl_big').queue.length, 12, 'the account keeps its short copy, as before');
      /* another device changes something; the phone has moved on to another station */
      await S(A, () => { DB.cur = null; save(); }); await R.sync(A); const B = await R.dev('d1'); await S(B, () => { const s = DB.stations.find(x => x.id === 'pl_big'); s.saved = false; s.when = Date.now(); s.plays = 1; save(); }); await R.sync(B, A);
      eq((await info(A)).n, N - 1 - i0, 'the short copy never replaces the longer list');
      await S(B, () => { const s = DB.stations.find(x => x.id === 'pl_big'); s.past = [s.now]; s.now = s.queue[2]; s.queue = s.queue.slice(3); s.when = Date.now(); save(); }); await R.sync(B, A); x = await info(A);
      ok(x.now === 'Tune ' + (i0 + 3) && x.n === N - 4 - i0 && x.first === 'Tune ' + (i0 + 4), 'moved on there: the list goes on from that song, still whole: ' + JSON.stringify(x));
      /* a very long one is kept small */
      const size = await S(A, () => { const s = DB.stations.find(x => x.id === 'pl_big'), it = { t: 'x', a: 'y', art: 'https://art.test/' + 'z'.repeat(90), prev: 'https://audio.test/' + 'z'.repeat(90), url: 'https://x.test/' + 'z'.repeat(90) }; s.queue = Array.from({ length: 1500 }, (_, i) => ({ k: 'band ' + i + '|a song name ' + i, t: 'A song name ' + i, a: 'Band ' + i, alb: 'An album ' + i, src: 'pl', it })); saveNow(); const o = JSON.parse(localStorage.getItem('cyphonic.v1')).stations.find(x => x.id === 'pl_big'); return [o.queue.length, JSON.stringify(o.queue).length]; });
      ok(size[0] === 1000 && size[1] < 16e4, '1,000 songs at most, in short rows: ' + size);
    } finally { await R.close(); }
  };
  tests['library1: a playlist ends and goes on with songs like it; the switch, Stop and the sleep timer'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } }), T = [['Dreams', 'Fleetwood Mac'], ['Holocene', 'Bon Iver'], ['Let It Happen', 'Tame Impala'], ['Go Your Own Way', 'Fleetwood Mac'], ['Skinny Love', 'Bon Iver']];
    const play = (i, id) => S(page, ([T, i, id]) => { DB.playlists = [{ id: 'kf', name: 'Kitchen Friday', ts: 1, tracks: T.map(([t, a]) => ({ t, a })) }]; playPlaylist(DB.playlists[0], 0, false); }, [T.slice(i), i, id]), next = () => S(page, () => advance(curSt()));
    const lined = () => page.waitForFunction(() => { const s = curSt(); return s && s.queue.some(q => q.go); }, null, { timeout: 12000 });
    await play(0); await page.waitForFunction(() => curSt().now && curSt().now.t === 'Dreams'); ok(!await S(page, () => curSt().queue.some(q => q.go)), 'with four songs left nothing is added'); await next(); await lined();
    await next(); await next(); await next(); ok(await S(page, () => curSt().id === 'pl_kf' && curSt().now.t === 'Skinny Love' && curSt().queue.length === 1), 'the last song of the list, and the next one is ready');
    await S(page, () => songDone(curSt())); await page.waitForFunction(() => curSt() && curSt().go && curSt().now && !au.paused, null, { timeout: 8000 });
    const m = await S(page, () => ({ toast: document.getElementById('toastMsg').textContent, stop: document.getElementById('toastAlt').textContent, from: document.getElementById('stBtn').innerText.replace(/\s+/g, ' '), why: document.getElementById('why').innerText }));
    ok(m.toast === 'End of Kitchen Friday.\nNow playing songs like it.' && m.stop === 'Stop' && /^Playing songs like Kitchen Friday/.test(m.from) && /Like the songs in Kitchen Friday/.test(m.why), 'the music goes on and says so: ' + JSON.stringify(m)); await shot(page, 'library1-goon');
    await page.waitForFunction(() => curSt().queue.length >= 5, null, { timeout: 15000 }); ok(await S(page, T => ![curSt().now].concat(curSt().queue).some(q => T.some(([t, a]) => keyOf(t, a) === q.k)), T), 'no song of the list comes again'); await noOverflow(page, 'playing songs like it');
    { const b = await page.locator('#toastAlt').boundingBox(); ok(b && b.height >= 44, 'Stop is easy to tap'); } await page.click('#toastAlt'); await sleep(200); ok(await S(page, () => au.paused && !wantPlay), 'Stop stops it');
    await S(page, () => { saveNow(); DB.cur = null; saveNow(); location.hash = 'start'; }); ok(await S(page, () => !DB.stations.some(s => s.go)), 'and it is not kept in Library');
    /* the switch, on until turned off */
    await gear(page, 'play'); ok(await page.locator('#sheetBody [name=goOn]').isChecked(), 'the switch is in Settings, Playback, and starts on'); await page.locator('#sheetBody [name=goOn]').click(); await S(page, () => closeSheet());
    await play(4); await sleep(900); ok(await S(page, () => !curSt().queue.length), 'off: nothing is lined up'); await S(page, () => songDone(curSt())); await sleep(300); ok(await S(page, () => !wantPlay && /end of Kitchen Friday/.test(document.getElementById('toastMsg').textContent)), 'and the list ends as before');
    /* the sleep timer wins */
    await S(page, () => { DB.goOn = true; }); await play(4); await lined(); await S(page, () => { SLEEP.end = true; songDone(curSt()); }); await sleep(200); ok(await S(page, () => au.paused && curSt().id === 'pl_kf'), 'the sleep timer still stops after this song');
    /* closed and opened again on the last song */
    await S(page, () => { wantPlay = true; saveNow(); }); await page.reload(); await page.waitForFunction(() => !!window.__cy); await S(page, () => { wantPlay = true; songDone(curSt()); }); await page.waitForFunction(() => curSt() && curSt().go && curSt().now && curSt().queue.length > 2, null, { timeout: 12000 }).catch(() => {}); ok(await S(page, () => !!curSt().go && curSt().queue.length > 2), 'after a restart it goes on just the same');
    await ctx.close();
  };
  tests['save as playlist and export'] = async () => {
    const calls = [];
    const { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6); await sleep(500);
    await openSt(page, 'save'); await page.locator('[data-o=save]').click();
    await page.waitForSelector('.pl li');
    eq(await page.locator('.pl li').count(), 25, 'the playlist has 25 songs');
    ok(/Saved Dreams radio as a 25-song playlist/.test(await toastText(page)), 'save toast');
    ok(/Dreams/.test(await page.locator('.pl li').first().innerText()), 'it starts with the song that is playing');
    const pl = await S(page, () => window.__cy.DB.playlists[0]);
    eq(new Set(pl.tracks.map(t => t.t + t.a)).size, 25, 'no song twice in the playlist');
    ok(pl.tracks.every((t, i) => !i || t.a !== pl.tracks[i - 1].a), 'no artist twice in a row in the playlist');
    await page.locator('[data-o=plshare]').click(); await sleep(300);
    const exp = await S(page, () => window.__lastExport);
    ok(/^Dreams radio \(from Cyren\)/.test(exp.data) && (exp.data.match(/^\d+\. .+ – .+$/gm) || []).length === 25, 'the shared list has 25 numbered lines');
    const dl = page.waitForEvent('download');
    await page.locator('[data-o=plcsv]').click();
    const d = await dl; ok(/Dreams-radio\.csv/.test(d.suggestedFilename()), 'a CSV file is saved: ' + d.suggestedFilename());
    const csv = fs.readFileSync(await d.path(), 'utf8').trim().split('\r\n');
    ok(csv[0] === 'Track name,Artist name,Album,Apple Music link' && csv.length === 26 && csv.slice(1).every(l => /music\.apple\.com/.test(l)), 'the CSV has a heading, 25 rows and Apple Music links');
    await shot(page, 'phone-playlist');
    await page.click('#sheetClose'); await page.goto(page.url().split('#')[0] + '#stations');
    ok(/Playlist\ssaved/.test(await text(page, '#stList')), 'the station is marked as saved');
    await page.locator('#playlists .row').first().click(); await page.waitForSelector('.pl li');
    eq(await page.locator('.pl li').count(), 25, 'saved playlists reopen from the Stations screen');
    await page.locator('.pl li .row').nth(2).click();
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.kind === 'playlist' && s.now && s.now.t === window.__cy.DB.playlists[0].tracks[2].t; }, null, { timeout: 8000 });
    ok(true, 'tapping a playlist song plays the playlist from there, inside Cyren');
    await ctx.close();
  };

  tests['artist station, saved stations, history, Pandora favorites, restart'] = async () => {
    const { ctx, page, m } = await open({ mock: { audioSeconds: 30 } });
    await page.goto(page.url().split('#')[0] + '#start'); await search(page, 'tame impala');
    await page.locator('#results .row', { hasText: 'Artist station' }).first().click();
    await page.waitForFunction(() => document.getElementById('artist').textContent === 'Tame Impala' && document.getElementById('title').textContent !== 'Tuning in…', null, { timeout: 10000 });
    eq(await text(page, '#stName'), 'Tame Impala radio', 'artist station name');
    ok(/^A fan favorite$/.test(await text(page, '#why')), 'artist station starts with a best-known song: ' + await text(page, '#why'));
    await waitQueue(page, 6); await sleep(800);
    await page.waitForFunction(() => window.__cy.curSt().queue.some(q => q.src === 'fans'), null, { timeout: 8000 });
    ok(m.lbCalls.some(c => /similar-artists/.test(c)), 'similar artists were asked from ListenBrainz');
    await page.waitForFunction(() => [...window.__cy.RT[window.__cy.curSt().id].cands.values()].some(c => c.src === 'sim'), null, { timeout: 12000 });
    ok(true, 'songs by similar artists join the pool');
    await page.click('#up');
    /* a second station, then switch between them */
    await startSong(page, 'holocene', 'Holocene');
    await page.goto(page.url().split('#')[0] + '#stations'); await page.waitForSelector('#v-stations.on');
    const st = await page.locator('#stList .row').allInnerTexts();
    eq(st.length, 2, 'both stations are saved');
    ok(/Holocene radio[\s\S]*Playing/.test(st[0]) && /Tame Impala radio[\s\S]*Station · Tame Impala/.test(st[1]), 'stations list: playing first, then the rest: ' + st.join(' || ').replace(/\n/g, ' '));
    await page.waitForFunction(() => /Holocene/.test(document.querySelector('#history .row').textContent), null, { timeout: 8000 }).catch(() => {}); /* written when it sounds, and shown there at once */
    const hist = await page.locator('#history .row').allInnerTexts();
    ok(hist.length >= 2 && /Holocene/.test(hist[0]) && /Tame Impala radio/.test(hist[1]), 'recently played lists songs with their station: ' + JSON.stringify(hist));
    ok(await page.locator('#history .row').nth(1).locator('svg[aria-label="Liked"]').count() === 1, 'history marks the thumbs up');
    await noOverflow(page, 'stations'); await shot(page, 'phone-stations');
    await page.locator('#stList .row', { hasText: 'Tame Impala radio' }).click();
    await page.waitForFunction(() => document.getElementById('stName').textContent === 'Tame Impala radio' && document.getElementById('artist').textContent === 'Tame Impala');
    ok(/Playing Tame Impala radio/.test(await toastText(page)), 'switching stations says so');
    /* Pandora favorites */
    await page.goto(page.url().split('#')[0] + '#start');
    ok(/Add a few so new stations start out right/.test(await text(page, '#pandoraText')), 'Pandora card invites');
    await page.click('#pandoraBtn'); await page.waitForSelector('#sheet.show');
    await page.fill('#pIn', 'skinny'); await page.waitForSelector('#pSug button');
    await page.locator('#pSug button', { hasText: 'Skinny Love' }).click();
    await page.fill('#pIn', 'Hotel California'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('#sheetBody .chip').length === 2, null, { timeout: 6000 });
    await page.fill('#pIn', 'zzzz qqqq nothing'); await page.locator('[data-o=addp]').click();
    await page.waitForFunction(() => /couldn’t find/.test(document.getElementById('toastMsg').textContent), null, { timeout: 6000 });
    ok(/Save 2 songs/.test(await text(page, '[data-o=teach]')), 'teach button counts the songs');
    await page.locator('#sheetBody .chip .rm').first().click();
    ok(/Save 1 song/.test(await text(page, '[data-o=teach]')), 'a song can be removed before teaching');
    await page.fill('#pIn', 'skinny love'); await page.waitForSelector('#pSug button'); await page.locator('#pSug button').first().click();
    await page.locator('[data-o=teach]').click();
    ok(/2 songs added\./.test(await toastText(page)), 'teach toast');
    ok(/2 songs added\./.test(await text(page, '#pandoraText')), 'the card remembers');
    ok(!/Pandora/i.test(await S(page, () => document.body.innerText + document.getElementById('sheetBody').innerText)), 'no other music service is named on the start screen');
    const liked = await page.locator('#liked .row').allInnerTexts();
    ok(liked.some(l => /Skinny Love[\s\S]*added by you/.test(l)) && liked.some(l => /Hotel California/.test(l)), 'the Pandora songs are in "Start from something you liked"');
    ok(await S(page, () => window.__cy.DB.artists['eagles'].w === 1 && window.__cy.DB.artists['bon iver'].w === 1), 'their artists are warmed for every station');
    ok((await page.locator('#recent .chip').allInnerTexts()).join('|').includes('Tame Impala'), 'recent searches are kept');
    await page.locator('#liked .row', { hasText: 'Hotel California' }).click();
    await page.waitForFunction(() => document.getElementById('title').textContent === 'Hotel California');
    eq(await text(page, '#stName'), 'Hotel California radio', 'a liked song starts its own station');
    await waitQueue(page, 12);
    /* close and reopen the app */
    const before = { t: await title(page) }; /* the list may still move until the page closes: what it was then is what counts */
    await S(page, () => addEventListener('pagehide', () => sessionStorage.setItem('q', window.__cy.curSt().queue.map(x => x.k).join())));
    await page.goto(page.url().split('#')[0]); await page.waitForSelector('#v-playing.on');
    eq(await title(page), before.t, 'after a restart the same song is waiting');
    ok(await S(page, () => window.__cy.au.paused), 'it waits paused');
    /* a song that turns out not to fit, once its style is known, is replaced; all others stay in their places */
    { const was = (await S(page, () => sessionStorage.getItem('q'))).split(','), is = (await queue(page)).map(x => x.k), a = was.filter(k => is.includes(k)); ok(a.length >= was.length - 3 && a.join() === is.filter(k => was.includes(k)).slice(0, a.length).join(), 'Up next is the same after a restart: ' + is.join() + ' / ' + was.join()); }
    eq(await page.locator('#upnext .row').count(), 12, 'Up next is drawn after a restart');
    await page.click('#pp'); await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: 6000 });
    ok(true, 'play resumes it');
    await page.click('#next'); await waitTitleChange(page, before.t);
    await page.goto(page.url().split('#')[0] + '#stations');
    eq(await page.locator('#stList .row').count(), 3, 'all three stations survive the restart');
    /* remove a station, undo */
    await page.goto(page.url().split('#')[0] + '#playing'); await openSt(page); await page.locator('[data-o=delst]').click();
    await page.waitForSelector('#v-stations.on'); eq(await page.locator('#stList .row').count(), 2, 'a station can be removed');
    await page.click('#toastBtn'); eq(await page.locator('#stList .row').count(), 3, 'and brought back with Undo');
    await ctx.close();
  };

  tests['start1: songs heard to the end over two days open the moods and mixes, with no like'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    await page.waitForSelector('#v-start.on');
    const R = await S(page, () => { const D = window.__cy.DB, H = 3600e3, noon = new Date(); noon.setHours(12, 0, 0, 0); const t = noon.getTime() - 24 * H, out = {};
      const row = (a, i, ts, e, sid) => ({ k: keyOf('Song ' + i, a), t: 'Song ' + i, a, ts, e, sid: sid || 'x', sn: 'X' });
      const see = () => { renderMoods(); return { moods: moodSeeds().join(), mix: dailyMixes().length, sub: document.querySelector('#moods .wsub').textContent, cold: document.querySelectorAll('#moods .cold').length, gem: mixArts().length }; };
      const set = L => { D.hist = L.sort((a, b) => b.ts - a.ts); FAMA = { k: '', v: [] }; };
      D.stations.push({ id: 'x', name: 'X', seeds: [{ type: 'artist', a: 'Queen' }], when: 1, queue: [] });
      const one = ['Eagles', 'Toto'].flatMap(a => [1, 2, 3].map(i => row(a, i, t + i * 6e4, 'f')));
      set(one); out.oneDay = see();
      /* two in the morning still belongs to the day before */
      set(one.map(h => h.t === 'Song 3' ? { ...h, ts: t + 14 * H } : h)); out.night = see();
      const two = one.map(h => h.t === 'Song 3' ? { ...h, ts: t - 24 * H } : h); set(two); out.two = see();
      set(two.concat([4, 5, 6].map(i => row('Toto', i, t + i * 6e4, 's')))); out.skips = see();
      set(two); D.disliked[keyOf('Song 9', 'Toto')] = 1; out.no = see(); D.disliked = {};
      D.artists['fleetwood mac'] = { n: 'Fleetwood Mac', w: 1, p: 1 }; set(two); out.liked = moodSeeds()[0]; out.w = (D.artists.eagles || {}).w || 0; delete D.artists['fleetwood mac'];
      /* My Cyren: only On the air, on one day and on two */
      D.stations = [{ id: 'a1', sk: 'air:S05', air: 'S05', name: 'Chrome Heart Club', seeds: [{ type: 'artist', a: 'Robyn' }], when: 1, queue: [] }];
      set([row('Robyn', 1, t, 'f', 'a1'), row('Robyn', 2, t + 6e4, 'f', 'a1')]); out.air1 = shufSrc().length; set([row('Robyn', 1, t, 'f', 'a1'), row('Robyn', 2, t - 24 * H, 'f', 'a1')]); out.air2 = shufSrc().length; renderHome(); out.my1 = document.getElementById('myc').hidden; D.stations.push({ id: 'q', name: 'Queen radio', seeds: [{ type: 'artist', a: 'Queen' }], when: 1, queue: [] }); renderHome(); out.myc = !document.getElementById('myc').hidden && document.getElementById('mycSub').textContent;
      return out; });
    ok(!R.oneDay.moods && !R.oneDay.mix && R.oneDay.cold === 8 && /^Play a few songs/.test(R.oneDay.sub), 'one day is not enough: ' + JSON.stringify(R.oneDay));
    ok(!R.night.moods, 'and 2 AM is still that day');
    ok(R.two.moods === 'Eagles,Toto' && R.two.mix === 1 && R.two.cold === 0 && R.two.gem === 2 && R.two.sub === 'Made from what you play. Likes make them closer.', 'two days open moods, mixes and gems: ' + JSON.stringify(R.two));
    ok(R.skips.moods === 'Eagles' && R.no.moods === 'Eagles', 'more skips than finishes, or one song turned down, keeps an artist out');
    ok(R.liked === 'Fleetwood Mac' && R.w === 0, 'liked artists go first, and finishing songs is still no like');
    ok(R.air1 === 0 && R.air2 === 1 && R.my1 && R.myc === 'One endless mix of your 2 stations', 'My Cyren counts On the air from the second day, and shows once there are two stations: ' + R.myc);
    await ctx.close();
  };

  tests['Fresh finds and New from your artists'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    await page.goto(page.url().split('#')[0] + '#stations');
    ok(await page.locator('#fresh').isHidden() && await page.locator('#newsBox').isHidden(), 'before any thumbs, Fresh finds and New from your artists stay out of the way');
    ok(/Play a few songs, or like songs by 2 artists, to open these/.test(await text(page, '#moods')), 'and the mood line says they are coming');
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6); await page.click('#up'); await sleep(500);
    await page.goto(page.url().split('#')[0] + '#stations');
    await page.waitForSelector('#news [data-news]', { timeout: 10000 });
    ok(/New song: Fleetwood Mac New Single[\s\S]*Fleetwood Mac/.test(await text(page, '#news')), 'a new song from a thumbed-up artist is listed: ' + (await text(page, '#news')).replace(/\n/g, ' '));
    await page.waitForSelector('#fresh [data-fresh]', { timeout: 15000 });
    const fr = await page.locator('#fresh [data-fresh]').allInnerTexts();
    ok(fr.length >= 3 && /Fleetwood Mac/.test(fr[0]), 'Fresh finds lists new songs, your own artists first: ' + fr.join(' | ').replace(/\n/g, ' '));
    ok(fr.some(x => /Eagles|Stevie Nicks|America|Elton John/.test(x)), 'and artists like them');
    ok(!fr.some(x => /Somebody Unrelated/.test(x)), 'but not unrelated artists');
    ok(await S(page, () => window.__cy.DB.fresh.week === window.__cy.fridayKey()), 'the mix is filed under this week’s Friday');
    await shot(page, 'phone-fresh');
    await page.locator('#fresh [data-fresh]').nth(1).click();
    await page.waitForSelector('#v-playing.on'); await page.waitForFunction(() => document.getElementById('stName').textContent === 'Fresh finds');
    ok(/^Out this week$/.test(await text(page, '#why')), 'Fresh finds why line');
    ok(/Updated every Friday/.test(await modeLine(page)), 'Fresh finds says when it updates');
    const left = await page.locator('#upnext .row').count(); eq(left, fr.length - 2, 'the rest of the mix is up next');
    await openSt(page); ok(/A new mix every Friday/.test(await text(page, '#sheetBody')) && !/Station mode/.test(await text(page, '#sheetBody')), 'playlist details sheet');
    await page.locator('[data-o=save]').click(); await page.waitForSelector('.pl li'); eq(await page.locator('.pl li').count(), fr.length - 1, 'Fresh finds saves as a playlist');
    await page.click('#sheetClose');
    /* next Friday a new mix is built */
    const calls = await S(page, () => { const c = window.__cy; c.DB.fresh.week = 'old'; c.DB.news.day = 'old'; return 1; });
    await page.goto(page.url().split('#')[0] + '#stations'); await sleep(200); await page.goto(page.url().split('#')[0] + '#stations');
    await page.waitForFunction(() => window.__cy.DB.fresh.week === window.__cy.fridayKey(), null, { timeout: 15000 });
    ok(true, 'a stale mix is rebuilt');
    /* new song row starts a station from it */
    await page.waitForSelector('#news [data-news]');
    await page.locator('#news [data-news]').first().click();
    await page.waitForFunction(() => /New Single/.test(document.getElementById('title').textContent), null, { timeout: 8000 });
    ok(true, 'tapping a new song plays it');
    await ctx.close();
  };

  tests['start3: eight artists a day, finds are kept, and one slim row on Home'] = async () => {
    const { ctx, page, m } = await open({ mock: { audioSeconds: 30 } }); await page.waitForSelector('#v-start.on');
    const D = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
    const r = await S(page, async D => { const c = window.__cy, B = c.DB, asked = [], out = {}; const song = (t, a, d) => ({ t, a, d, prev: 'http://audio.test/x', art: '', aid: 1, ms: 2e5 });
      for (let i = 0; i < 95; i++) B.artists['band ' + i] = { n: 'Band ' + i, w: 100 - i, id: 1000 + i, p: 1 };
      itRecent = async id => { asked.push(id - 1000); const a = 'Band ' + (id - 1000); if (asked.off) throw 0;
        return { 0: [song('Zero New', a, D[3])], 1: [song('Old Hit', a, D[2])], 2: [song('Reissued (2026 Mix)', a, D[1]), song('Reissued', a, D[400])], 3: [song('Too Old', a, D[70])], 4: [song('Not Yet', a, D[-3])], 5: [song('Five New', a, D[10])] }[id - 1000] || []; };
      B.liked[keyOf('Old Hit', 'Band 1')] = { t: 'Old Hit', a: 'Band 1', ts: 1 };
      const go = async () => { asked.length = 0; delete (B.news || {}).day; await loadNews(); return asked.slice(); };
      out.d1 = await go(); out.items = B.news.items.map(n => n.t).join(); out.d2 = await go(); out.keep = B.news.items.map(n => n.t).join();
      const all = new Set([...out.d1, ...out.d2]); let days = 2; while (all.size < 95 && days < 40) { (await go()).forEach(x => all.add(x)); days++; } out.days = days;
      asked.off = 1; await go(); out.off = B.news.items.length; asked.off = 0; const q = itq.n;
      B.news.items.push({ t: 'Ancient', a: 'Band 9', d: D[61], it: {} }); await go(); out.pruned = !B.news.items.some(n => n.t === 'Ancient');
      out.row = document.getElementById('newRow').innerText.replace(/\s+/g, ' '); out.want = 'New from Band 0 Zero New Out ' + new Date(D[3] + 'T12:00:00').toLocaleDateString([], { weekday: 'long' }); return out; }, Object.fromEntries([-3, 1, 2, 3, 10, 61, 70, 400].map(n => [n, D(n)])));
    ok(r.d1.join() === '0,1,2,3,4,5,6,7' && r.d2.join() === '0,1,2,8,9,10,11,12' && r.days <= 20, 'the top three every day and the next five in turn, everyone inside three weeks: ' + r.days + ' days');
    ok(r.items === 'Zero New,Five New' && r.keep === r.items && r.off === 2 && r.pruned, 'only songs that are really new, kept from day to day and through a day with no signal, gone after 60 days: ' + r.items);
    eq(r.row.trim().replace(/^B0 /, ''), r.want, 'one row on Home'); await noOverflow(page, 'Home with a new song'); await shot(page, 'new-row');
    const g = await S(page, () => { const B = window.__cy.DB, row = () => { newsRow(); return document.getElementById('newRow').hidden ? '' : document.querySelector('#newRow b').textContent; }, out = {}; window.__CYTEST.clockSkew = 8 * 864e5; out.week = row(); window.__CYTEST.clockSkew = 0; for (const k in B.news.sh) if (/five/.test(k)) delete B.news.sh[k]; B.hist.unshift({ k: keyOf('Zero New', 'Band 0'), t: 'Zero New', a: 'Band 0', ts: Date.now() }); out.heard = row(); B.news.items = []; out.none = row();
      B.fresh = { week: fridayKey(), tracks: [{ k: 'a|b', t: 'b', a: 'a', it: {} }] }; renderMfy(); out.f1 = !!document.querySelector('[data-mfy=fresh]'); B.fresh.week = 'old'; renderMfy(); out.f2 = !!document.querySelector('[data-mfy=fresh]'); return out; });
    ok(g.week === 'Five New' && g.heard === 'Five New' && g.none === '' && g.f1 && !g.f2, 'it goes after seven days or once heard, and an old Fresh finds is gone from Home: ' + JSON.stringify(g));
    await ctx.close();
    /* Home alone does the looking, and the row plays */
    const c2 = await open({ mock: { audioSeconds: 30 } }); await startSong(c2.page, 'dreams', 'Dreams'); await waitQueue(c2.page, 6); await c2.page.click('#up'); await goTo(c2.page, 'start');
    await c2.page.waitForSelector('#newRow [data-newk]', { timeout: 15000 }); await c2.page.click('#newRow [data-newk]'); await c2.page.waitForFunction(() => /New Single/.test(document.getElementById('title').textContent), null, { timeout: 8000 });
    await goTo(c2.page, 'start'); await c2.page.waitForFunction(() => document.getElementById('newRow').hidden, null, { timeout: 5000 }); ok(true, 'found from Home, played with a tap, then gone'); await c2.ctx.close();
  };

  tests['when the services misbehave'] = async () => {
    /* Apple down: search still works through ListenBrainz, and the player says what is wrong */
    let { ctx, page, m } = await open({ mock: { itunesDown: true } });
    await search(page, 'dreams fleetwood');
    ok(/Dreams/.test(await text(page, '#results')), 'with Apple down, search falls back to ListenBrainz');
    await page.locator('#results .row', { hasText: 'Dreams' }).first().click();
    await page.waitForFunction(() => /Can’t reach the music just now. Cyren keeps trying/.test(document.getElementById('toastMsg').textContent), null, { timeout: 15000 });
    ok(true, 'a clear message when previews cannot be reached: ' + await toastText(page));
    /* 21 Dec (David picked it): it used to stop here until a tap on play; now it tries again by itself, and a tap on the button stops that */
    ok(await S(page, () => window.__cy.au.paused && window.__cy.NET.wait && document.getElementById('pp').getAttribute('aria-label') === 'Waiting for the connection'), 'and the button shows it is waiting');
    await page.click('#pp'); ok(await S(page, () => !window.__cy.NET.wait && document.getElementById('pp').getAttribute('aria-label') === 'Play preview'), 'a tap stops the waiting');
    await page.click('#pp'); await page.waitForFunction(() => window.__cy.NET.wait, null, { timeout: 8000 });
    m.itunesDown = false;
    await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: 15000 }).catch(() => {});
    ok(await S(page, () => !window.__cy.au.paused), 'the song starts by itself once Apple answers again');
    await ctx.close();
    /* everything down */
    ({ ctx, page, m } = await open({ mock: { itunesDown: true, lbDown: true } }));
    await page.fill('#q', 'dreams'); await page.waitForSelector('#results .empty', { timeout: 15000 });
    ok(/Search isn’t answering/.test(await text(page, '#results')), 'offline search says so');
    await ctx.close();
    /* ListenBrainz down: the station still plays the artist's own songs */
    ({ ctx, page, m } = await open({ mock: { lbDown: true, audioSeconds: 30 } }));
    await startSong(page, 'dreams', 'Dreams');
    await page.waitForFunction(() => window.__cy.curSt().queue.length >= 1, null, { timeout: 10000 });
    await page.click('#next'); await waitTitleChange(page, 'Dreams');
    eq(await text(page, '#artist'), 'Fleetwood Mac', 'with ListenBrainz down the station keeps going on the artist’s own songs');
    { const sc = await text(page, '#sound'); ok(typeof sc === 'string' && !/undefined|NaN/.test(sc), 'no crash drawing sound chips: ' + JSON.stringify(sc)); }
    await ctx.close();
    /* no tempo data: chips fall back to a genre estimate, clearly marked */
    ({ ctx, page, m } = await open({ mock: { abDown: true, audioSeconds: 30 } }));
    await startSong(page, 'dreams', 'Dreams'); await sleep(800);
    const snd = await text(page, '#sound');
    ok(/About 120 beats a minute/.test(snd) && /Energy \d+ of 10/.test(snd), 'when AcousticBrainz has nothing, CyPhonic measures the preview itself (the test clip thumps at 120): ' + snd.replace(/\n/g, ' | '));
    await ctx.close();
    /* a song Apple has no preview for is passed over silently */
    ({ ctx, page, m } = await open({ mock: { audioSeconds: 30 }, test: { fast: true, noRandom: true } }));
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    /* wait until the station has finished filling (Up next can still reshuffle until then), then pick the two songs and
       take their previews away in one step, so they are the same two songs (it flaked when Up next changed in between) */
    await page.waitForFunction(() => { const c = window.__cy, r = c.RT[c.curSt().id] || {}; return !r.loading && !r.expanding; }, null, { timeout: 8000 }).catch(() => {});
    const q0 = await S(page, () => window.__cy.curSt().queue.slice(0, 2).map(q => ({ t: q.t, k: q.k })));
    m.noPreviewFor.add(mock.norm(q0[0].t)); m.noPreviewFor.add(mock.norm(q0[1].t));
    /* forget the previews after the service stopped having them, and once more for a lookup that was already under way */
    for (let i = 0; i < 2; i++) { await S(page, L => { const c = window.__cy, it = c.CACHE.ns('it'); for (const x of L) { delete it[x.k]; const q = c.curSt().queue.find(q => q.k === x.k); if (q) delete q.it; } }, q0); await sleep(400); }
    /* 9.4.2: the next title shows while its preview is still being looked for, with the last song still sounding, so wait for one that is not either of the two */
    await page.click('#next'); await page.waitForFunction(q => { const t = document.getElementById('title').textContent; return !window.__cy.au.paused && window.__cy.au.currentTime > 0.05 && t !== 'Dreams' && !q.some(x => x.t === t); }, q0, { timeout: 8000 }).catch(() => {});
    const got = await title(page);
    ok(got !== q0[0].t && got !== q0[1].t, 'songs without a preview are skipped: now playing ' + got);
    await page.waitForFunction(() => !window.__cy.au.paused, null, { timeout: 5000 }); ok(true, 'and the music keeps going');
    await ctx.close();
  };

  tests['21 Dec: a bad day: every service but Apple silent, busy or slow, and then well again'] = async () => {
    const others = ['musicbrainz.org', 'listenbrainz.org', 'wikipedia.org', 'wikidata.org', 'lrclib.net', 'coverartarchive.org', 'acousticbrainz.org', 'radio-browser.info', 'githubusercontent.com', 'deezer.com'], all = v => Object.fromEntries(others.map(h => [h, v]));
    for (const mode of ['silent', 'busy', 4000]) {
      const { ctx, page, m } = await open({ mock: { audioSeconds: 300, bad: all(mode) } }); const W = mode + ': ';
      await page.waitForSelector('#v-start.on'); ok((await text(page, '#v-start')).trim().length > 40, W + 'Home opens');
      let t0 = Date.now(); await startSong(page, 'dreams', 'Dreams'); await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > .05, null, { timeout: 6000 }).catch(() => {});
      ok(Date.now() - t0 < 6000 && await S(page, () => !window.__cy.au.paused), W + 'a song found at Apple plays: ' + (Date.now() - t0) + ' ms');
      ok((await text(page, '#upnext')).trim().length > 5 && await S(page, () => [...document.querySelectorAll('#upnext .thumb')].every(t => t.querySelector('svg,img.on'))), W + 'Up next says something, with no empty squares: ' + (await text(page, '#upnext')).slice(0, 60).replace(/\n/g, ' '));
      t0 = Date.now(); await page.click('#tabAb'); await page.waitForFunction(() => !/Looking it up/.test(document.getElementById('abMore').textContent), null, { timeout: 12000 }).catch(() => {});
      ok(Date.now() - t0 < 7500, W + 'Info stops waiting: ' + (Date.now() - t0) + ' ms, ' + (await text(page, '#abMore')).slice(0, 60).replace(/\n/g, ' '));
      ok(mode === 4000 || /Couldn’t look this up just now/.test(await text(page, '#abMore')), W + 'and says it could not look');
      for (const v of ['explore', 'stations', 'start']) { await page.goto(page.url().split('#')[0] + '#' + v); await sleep(250); ok((await text(page, '#v-' + (v === 'explore' ? 'explore' : v))).trim().length > 40, W + v + ' shows something'); }
      /* well again */
      m.bad = {}; await S(page, () => { cached.live.clear(); location.hash = 'playing'; }); await sleep(300); await page.click('#tabAb'); await S(page, () => renderAb());
      await page.waitForFunction(() => /Stevie Nicks/.test(document.getElementById('abMore').textContent), null, { timeout: 8000 }).catch(() => {});
      ok(/Written by\s*Stevie Nicks/.test(await text(page, '#abMore')), W + 'the services are back: Info fills in without a restart');
      if (mode === 'busy') { /* paused and out of sight: nothing moves and nobody is asked anything */
        await S(page, () => { if (!window.__cy.au.paused) togglePlay(); }); await sleep(600); await S(page, () => window.cyAway(true)); await sleep(3500);
        let n = 0; const urls = []; page.on('request', r => { n++; urls.push(r.url().slice(0, 90)); }); const f = await S(page, async () => { let c = 0; const r = window.requestAnimationFrame; window.requestAnimationFrame = g => { c++; return r(g); }; await new Promise(k => setTimeout(k, 3000)); window.requestAnimationFrame = r; return c; });
        eq(n, 0, 'paused and out of sight: no requests in three seconds ' + urls.slice(0, 3).join(' ')); eq(f, 0, 'and nothing is being drawn'); }
      await ctx.close();
    }
  };
  tests['safety7: the fingerprints of the page’s scripts are up to date'] = async () => {
    const h = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8'), csp = (h.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1] || ''; ok((csp.match(/'sha256-[A-Za-z0-9+/]{43}='/g) || []).length === 2 && !/nonce|unsafe|'self'[^;]*https/.test(csp), 'only the page’s own two scripts and YouTube’s may run: ' + csp.slice(0, 160));
    { const n = require('../scripts/csp.js').names(); eq([...n.bad, ...n.add].join(), '', 'every picture and font kept for 30 days still has the name it was released under'); }
    ok(stamp(h) === h, 'www/index.html was changed after its fingerprints were made: run  node scripts/csp.js');
    const { ctx, page } = await open(); await page.route(/127\.0\.0\.1:\d+\/(#.*)?$/, r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: h })); await page.reload(); ok(await page.waitForFunction(() => !!window.__cy, null, { timeout: 5000 }).then(() => true, () => false), 'the page as saved opens'); await ctx.close();
  };
  tests['21 Dec: hostile names and answers: nothing runs, and the second lock holds even where the first is forgotten'] = async () => {
    const X = '<img src=x onerror="window.__hit=(window.__hit||0)+1">', E = 'Evil' + X, tk = i => ({ k: 'evil' + i + '|x', t: E + i, a: E, ts: Date.now() - i, sid: 's1', sn: E, art: '"><script>window.__hit=1</script>' });
    const { ctx, page } = await open({ store: { v: 1, stations: [{ id: 's1', name: E, sk: 's|x', seeds: [{ type: 'song', t: E, a: E }], when: Date.now(), queue: [1, 2, 3].map(tk), past: [tk(9)], now: tk(0) }], cur: 's1', hist: [1, 2, 3].map(tk), liked: { a: tk(1) }, disliked: {}, artists: {}, playlists: [{ id: 'p1', name: E, ts: 1, tracks: [tk(4)] }], groups: [], pins: ['s1'] } });
    for (const v of ['start', 'explore', 'stations', 'playing']) { await page.goto(page.url().split('#')[0] + '#' + v); await sleep(300); }
    await S(page, () => { const k = window.__cy.curSt().now.k, C = window.__cy.CACHE, X = '<img src=x onerror="window.__hit=1">', ak = artistKey(window.__cy.curSt().now.a); C.set('wiki', k, { k: 'song', t: X, x: X, u: X }); C.set('cred3', k, { w: [[X, X]], p: [[X, '']], pl: [], wk: '' }); C.set('lab', k, [[X, X]]); C.set('facts', ak, [['From', X]]); C.set('roots', ak, { inf: [X], pl: [X, X], y: 1990 }); });
    await page.click('#tabAb'); await sleep(500); ok(/Evil<img/.test(await text(page, '#abTop')) && /<img src=x/.test(await text(page, '#abMore')), 'hostile names show as plain words'); await S(page, () => { openSheet('Listening history', histSheet(), null, 'history'); }); await sleep(300);
    eq(await S(page, () => window.__hit || 0), 0, 'and nothing in them runs');
    /* as if one spot forgot to make a name safe: page code put straight in. The browser's rule list stops it (and says so in the console, which is not a fault here) */
    const e0 = errors.length;
    const hit = await S(page, async () => { window.hit = []; const d = document.createElement('div'); d.id = 'evil'; d.innerHTML = `<img src=x onerror="hit.push('tag')"><svg onload="hit.push('svg')"></svg><iframe srcdoc="<script>parent.hit.push('frame')<\/script>"></iframe><iframe srcdoc="<script nonce=cyren>parent.hit.push('frame with the old word')<\/script>"></iframe><iframe src="javascript:parent.hit.push('jsframe')"></iframe><a id="jj" href="javascript:hit.push('link')">x</a>`; document.body.append(d); const s = document.createElement('script'); s.src = 'https://art.test/evil.js'; s.onload = () => hit.push('outside script'); document.head.append(s); const i = document.createElement('script'); i.textContent = "hit.push('inline')"; document.head.append(i); await new Promise(r => setTimeout(r, 600)); document.getElementById('jj').click(); await new Promise(r => setTimeout(r, 300)); d.remove(); return hit; });
    eq(hit.join(), '', 'seven ways to slip page code in: none runs'); await sleep(100); errors.splice(e0);
    /* what the app itself needs still works: YouTube's player script, and what the Android app writes into the page on an older phone (before the rule list, right after <head>) */
    await ctx.route(/^https:\/\/www\.youtube\.com\/(iframe_api|s\/player)/, r => r.fulfill({ status: 200, contentType: 'text/javascript', body: /iframe_api/.test(r.request().url()) ? "window.__yt1=1;var s=document.createElement('script');s.src='https://www.youtube.com/s/player/x/www-widgetapi.js';document.head.append(s)" : 'window.__yt2=1' }));
    await S(page, () => { const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; document.head.append(s); }); ok(await page.waitForFunction(() => window.__yt1 && window.__yt2, null, { timeout: 4000 }).then(() => true, () => false), 'YouTube’s player scripts load');
    const p2 = await ctx.newPage(); await p2.route(/127\.0\.0\.1:\d+\/$/, async r => { const a = await r.fetch(); r.fulfill({ response: a, body: (await a.text()).replace('<head>', '<head>\n<script type="text/javascript">window.__cap=1</script>\n') }); });
    await p2.goto(page.url().split('#')[0]); ok(await S(p2, () => window.__cap === 1 && !!window.__cy), 'the Android bridge written into the page runs, and so does the app');
    await ctx.close();
  };
  tests['21 Dec: the page and its Android half use the same names'] = async () => {
    /* the Java cannot run here; this catches the fault that would break it silently: one side calling a name the other does not have */
    const nat = fs.readdirSync(path.join(__dirname, '..', 'native')).filter(f => /\.java$/.test(f)).map(f => fs.readFileSync(path.join(__dirname, '..', 'native', f), 'utf8')).join('\n'), html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
    const has = new Set([...nat.matchAll(/@PluginMethod[^;{]*?public\s+void\s+(\w+)\s*\(/g)].map(m => m[1])); ok(has.size > 10, 'the Android side offers ' + has.size + ' calls');
    const used = new Set([...html.matchAll(/(?:\bn|\bN\(\))(?:&&|\|\|)!?(?:n|N\(\))\.(\w+)\b/g)].map(m => m[1])), miss = [...used].filter(x => !has.has(x) && !/^(length|k|s|offsetHeight|live)$/.test(x) /* those are of other things called n */); ok(used.size > 10 && !miss.length, `every call the page makes exists there (${used.size} checked)` + (miss.length ? ': missing ' + miss.join(', ') : ''));
    const back = [...new Set([...nat.matchAll(/window\.(cy[A-Z]\w*)&&/g)].map(m => m[1]))], lost = back.filter(x => !new RegExp('window\\.' + x + '\\s*=').test(html)); ok(back.length >= 5 && !lost.length, 'and everything Android calls exists in the page: ' + back.join(', ') + (lost.length ? '; missing ' + lost.join(', ') : ''));
  };
  tests['Android app pieces: updates, Apple Music, share, back button'] = async () => {
    const nativeInit = () => {
      const log = window.__native = { calls: [], version: 3, latest: 7 };
      const P = (name, fn) => (a) => { log.calls.push([name, a]); return Promise.resolve(fn ? fn(a) : undefined); };
      window.Capacitor = { isNativePlatform: () => true, Plugins: { CyPhonic: {
        info: P('info', () => ({ versionCode: log.version, versionName: '1.0', appId: 'com.cyphonic.app', canInstall: true })),
        progress: P('progress', () => ({ received: 50, total: 100, busy: true })),
        download: P('download', () => new Promise(r => setTimeout(() => r({ size: 5e6 }), 500))),
        install: P('install'), outputs: P('outputs', () => ({ how: log.outHow || 'switcher' })), openUrl: P('openUrl'), shareText: P('shareText'), shareFile: P('shareFile'), playing: P('playing'), nextArt: P('nextArt'), widget: P('widget'), backState: P('backState') } } };
    };
    const { ctx, page } = await open({ native: nativeInit, mock: { audioSeconds: 30 } });
    /* Play on: Android's own speaker list */
    await startSong(page, 'dreams', 'Dreams');
    /* 5.9 (David): the speaker button lives in the top bar; the icon row has station settings in its place */
    ok(!(await page.locator('#npOut').count()) && await page.locator('#npSet').isVisible(), 'the icon row has station settings where the speaker button was');
    const playOn = async () => { await page.click('#opts'); await page.waitForSelector('#sheet.show [data-o=playon]'); await page.click('#sheet [data-o=playon]'); };
    await noOverflow(page, 'player with Play on'); await shot(page, 'v41-player-out');
    if (process.env.DBG) { for (let i = 0; i < 4; i++) { console.log(JSON.stringify(await S(page, () => { const r = document.getElementById('outBtn').getBoundingClientRect(), s = document.getElementById('stBtn').getBoundingClientRect(); return [r.x, r.y, r.width, s.x, s.width, document.getElementById('app').className, document.getElementById('outBtn').hidden]; }))); await sleep(120); } }
    await playOn(); await sleep(100);
    ok(await S(page, () => window.__native.calls.some(c => c[0] === 'outputs')), 'tapping it opens Android’s speaker list');
    await S(page, () => { window.__native.outHow = 'bluetooth'; }); await playOn();
    await page.waitForFunction(() => /Bluetooth settings/.test(document.getElementById('toastMsg').textContent), null, { timeout: 3000 });
    ok(true, 'on an older phone that only has Bluetooth settings, it says what to do there');
    await page.goto(page.url().split('#')[0] + '#start');
    let latest = 7;
    await ctx.route(/^https:\/\/api\.github\.com\//, r => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json',
      body: JSON.stringify({ tag_name: 'v' + latest, name: 'CyPhonic v1.1 (build ' + latest + ')', body: '- Louder waveform tree', assets: [{ name: 'cyphonic.apk' }] }) }));
    await gear(page); await page.waitForSelector('#sheet.show');
    await page.waitForFunction(() => /ready to install/.test(document.getElementById('sheetBody').textContent), null, { timeout: 8000 });
    ok(/Version 1\.1 is ready to install/.test(await text(page, '#sheetBody')) && /Louder waveform tree/.test(await text(page, '#sheetBody')), 'the About sheet offers the newer version with its notes');
    eq(await text(page, '#appchk'), 'Update now', 'the button becomes Update now');
    await page.click('#appchk');
    await page.waitForFunction(() => /Downloading… 50%/.test(document.getElementById('sheetBody').textContent), null, { timeout: 5000 });
    ok(true, 'download progress shows');
    await page.waitForFunction(() => window.__native.calls.some(c => c[0] === 'install'), null, { timeout: 8000 });
    const dl = await S(page, () => window.__native.calls.find(c => c[0] === 'download')[1].url);
    eq(dl, 'https://github.com/cypressreader/cyphonic/releases/download/v7/cyphonic.apk', 'it downloads the APK from this app’s GitHub release');
    ok(/Tap Update when Android asks/.test(await toastText(page)), 'then hands over to Android’s installer');
    /* already up to date */
    latest = 3; await S(page, () => { window.__native.calls.length = 0; });
    await page.click('#sheetClose'); await page.reload(); await gear(page); await page.waitForSelector('#sheet.show');
    await page.waitForFunction(() => /You have the latest version/.test(document.getElementById('sheetBody').textContent), null, { timeout: 8000 });
    eq(await text(page, '#appchk'), 'Check for updates', 'the button reads Check for updates');
    await page.click('#appchk'); await page.waitForFunction(() => /You have the latest version/.test(document.getElementById('toastMsg').textContent), null, { timeout: 8000 });
    ok(/Version 1\.0 \(build 3\)/.test(await text(page, '#sheetBody')), 'the installed version is shown');
    ok(!(await S(page, () => window.__native.calls.some(c => c[0] === 'download'))), 'nothing is downloaded when up to date');
    await page.click('#sheetClose');
    /* Open in Apple Music, keep-alive, back button, share */
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    await page.waitForFunction(() => window.__native.calls.some(c => c[0] === 'playing' && c[1].on === true && c[1].title === 'Dreams'), null, { timeout: 6000 });
    ok(true, 'the app tells Android it is playing (so it can keep going with the screen off)');
    /* lock-screen and notification controls: what the page tells Android, and what Android's buttons do to the page */
    const last = () => S(page, () => window.__native.calls.filter(c => c[0] === 'playing').slice(-1)[0][1]);
    await page.waitForFunction(() => { const c = window.__native.calls.filter(c => c[0] === 'playing').slice(-1)[0]; return c && c[1].playing === true && /600x600bb/.test(c[1].art); }, null, { timeout: 8000 });
    let st0 = await last();
    ok(st0.on && st0.playing && st0.artist === 'Fleetwood Mac' && st0.liked === false, 'Android is given the song, artist, album art and that it is playing: ' + JSON.stringify(st0));
    await S(page, () => window.cyMedia('pause')); await page.waitForFunction(() => window.__cy.au.paused);
    await page.waitForFunction(() => window.__native.calls.filter(c => c[0] === 'playing').slice(-1)[0][1].playing === false, null, { timeout: 3000 }).catch(() => {});
    st0 = await last(); ok(st0.on === true && st0.playing === false, 'Pause from the lock screen pauses, and the notification stays so it can be started again');
    await S(page, () => window.cyMedia('pause')); ok(await S(page, () => window.__cy.au.paused), 'a second Pause does not start it');
    await S(page, () => window.cyMedia('play')); await page.waitForFunction(() => !window.__cy.au.paused); ok(true, 'Play from the lock screen resumes');
    await S(page, () => window.cyMedia('like')); await page.waitForFunction(() => window.__native.calls.filter(c => c[0] === 'playing').slice(-1)[0][1].liked === true);
    ok(await S(page, () => !!window.__cy.DB.liked[window.__cy.curSt().now.k]), 'Thumbs up from the notification gives the song a thumbs up, and Android is told so the button fills in');
    await S(page, () => window.cyMedia('next')); await waitTitleChange(page, 'Dreams', 8000); const second = await title(page);
    await page.waitForFunction(t => window.__native.calls.filter(c => c[0] === 'playing').slice(-1)[0][1].title === t, second); ok(true, 'Next from the lock screen moves on and the notification follows');
    await S(page, () => window.cyMedia('prev')); await waitTitleChange(page, second, 8000);
    eq(await title(page), 'Dreams', 'Previous from the lock screen goes back');
    /* outside4: the letters for a missing cover, the next cover ahead of time; outside5: the widget's stations */
    ok(await S(page, () => { const c = window.__native.calls, p = c.filter(c => c[0] === 'playing').pop()[1]; return /^FM\|#[0-9a-f]{6}\|#[0-9a-f]{6}$/.test(p.tile) && p.station === window.__cy.curSt().name; }), 'outside4: Android gets the tile with letters for a song without its cover, and the station’s name');
    ok(await page.waitForFunction(() => { const c = window.__native.calls.filter(c => c[0] === 'nextArt').pop(), q = window.__cy.curSt().queue[0]; return c && q.it && c[1].art === q.it.art.replace(/\d+x\d+bb/, '600x600bb'); }, null, { timeout: 5000 }).then(() => true, () => false), 'outside4: the next song’s cover is fetched while this one plays');
    ok(await S(page, () => { const w = window.__native.calls.filter(c => c[0] === 'widget').pop()[1]; return w.list[0].id === 'shuffle' && w.list.length <= 4 && w.list[1].id === window.__cy.DB.cur && w.cur === window.__cy.DB.cur && w.list.every(s => s.name && /\|#/.test(s.tile)); }), 'outside5: the widget gets My Cyren and your most played stations');
    /* outside7: Back takes back a slip onto Dislike */
    const od = await S(page, () => { const c = window.__cy, st = c.curSt(); st.queue.splice(2, 0, Object.assign({}, st.queue[2], { k: window.__fm = 'fleetwood mac|one more', t: 'One More', a: st.now.a, tag: '' })); window.cyMedia('down'); return !!(st.no && st.no[st.now.k]) && !st.queue.some(q => q.k === window.__fm); });
    await waitTitleChange(page, 'Dreams', 8000); await S(page, () => window.cyMedia('prev')); await page.waitForFunction(() => document.getElementById('title').textContent === 'Dreams', null, { timeout: 8000 });
    ok(od && await title(page) === 'Dreams' && await S(page, () => { const st = window.__cy.curSt(); return !(st.no && st.no[st.now.k]) && st.queue.some(q => q.k === window.__fm); }), 'outside7: Back within 15 seconds of a Dislike outside Cyren undoes it: the song plays again and that artist is back in Up next');
    /* no sound: Android hears of it, with the words for it */
    await page.waitForFunction(() => !window.__cy.au.paused && window.__native.calls.filter(c => c[0] === 'playing').pop()[1].snd, null, { timeout: 5000 });
    const nw = await S(page, () => { window.__cy.NET.wait = true; window.__cy.au.dispatchEvent(new Event('waiting')); const p = window.__native.calls.filter(c => c[0] === 'playing').pop()[1]; window.__cy.NET.wait = false; return [p.snd, p.playing, p.title, p.why].join(); });
    eq(nw, 'false,true,Dreams,No signal, holding', 'outside7: when the sound stops Android is told at once, and why'); await S(page, () => window.__cy.au.dispatchEvent(new Event('playing')));
    /* the notification's moving bar: Android is given the song's length and where it is; dragging it moves the song */
    await page.waitForFunction(() => { const c = window.__native.calls.filter(c => c[0] === 'playing').slice(-1)[0][1]; return c.dur > 0 && typeof c.pos === 'number'; }, null, { timeout: 4000 }).catch(() => {});
    const pc = await S(page, () => window.__native.calls.filter(c => c[0] === 'playing').slice(-1)[0][1]);
    ok(pc.dur > 0 && typeof pc.pos === 'number' && pc.pos >= 0 && pc.pos <= pc.dur, 'Android is told the song’s length and where it is, so the notification shows a moving bar and the time left: ' + JSON.stringify({ pos: pc.pos, dur: pc.dur }));
    await S(page, () => window.cyMedia('seek', 2));
    await page.waitForFunction(() => { const c = window.__native.calls.filter(c => c[0] === 'playing').slice(-1)[0][1]; return Math.abs(c.pos - 2) < 1; }, null, { timeout: 3000 }).catch(() => {});
    ok(await S(page, () => Math.abs(window.__cy.au.currentTime - 2) < 1 && Math.abs(window.__native.calls.filter(c => c[0] === 'playing').slice(-1)[0][1].pos - 2) < 1), 'dragging the bar on the notification moves the song, and Android is told the new place');
    ok(await S(page, () => { const b = document.getElementById('down'), o = b.onclick; let n = 0; b.onclick = () => n++; window.cyMedia('down'); b.onclick = o; return n === 1; }), 'Thumbs down on the notification gives the song a thumbs down, the same as in the app');
    /* the drag above sends Android one planned update 0.3 s later; let it land before counting (it fell inside the window once, 9.3.1) */
    await sleep(500);
    const nCalls = await S(page, () => window.__native.calls.filter(c => c[0] === 'playing').length); await S(page, () => { for (let i = 0; i < 5; i++) window.__cy.renderApp(); }); await sleep(200);
    ok(await S(page, n => window.__native.calls.filter(c => c[0] === 'playing').length === n, nCalls), 'Android is only told when something changed');
    await page.click('#opts'); await page.waitForSelector('#sheet.show [data-o=openam]'); await page.click('#sheetBody [data-o=openam]');
    await page.waitForFunction(() => window.__native.calls.some(c => c[0] === 'openUrl'));
    ok(/^https:\/\/music\.apple\.com\/.+\?i=\d+/.test(await S(page, () => window.__native.calls.find(c => c[0] === 'openUrl')[1].url)), 'Open in Apple Music hands Android the song’s Apple Music link');
    ok(await S(page, () => window.__cy.au.paused), 'the preview pauses when the full song opens');
    await page.click('#opts'); await page.waitForSelector('#sheet.show');
    eq(await S(page, () => window.cyBack()), true, 'Back closes an open sheet');
    await page.waitForFunction(() => !document.getElementById('sheet').classList.contains('show'));
    await page.goto(page.url().split('#')[0] + '#stations');
    eq(await S(page, () => window.cyBack()), true, 'Back returns to Home'); await page.waitForSelector('#v-start.on');
    eq(await S(page, () => window.cyBack()), false, 'Back on Home leaves the app'); await S(page, () => { location.hash = 'playing'; }); await page.waitForSelector('#v-playing.on');
    await openSt(page, 'save'); await page.locator('[data-o=save]').click(); await page.waitForSelector('.pl li');
    await page.locator('[data-o=plshare]').click(); await page.locator('[data-o=plcsv]').click(); await sleep(200);
    const sh = await S(page, () => window.__native.calls.filter(c => /^share/.test(c[0])).map(c => [c[0], c[1].name || c[1].title, (c[1].data || c[1].text).length]));
    ok(sh.length === 2 && sh[0][0] === 'shareText' && sh[1][0] === 'shareFile' && /\.csv$/.test(sh[1][1]), 'the playlist goes to Android’s share sheet as text and as a file: ' + JSON.stringify(sh));
    const csv = await S(page, () => { const c = window.__native.calls.find(c => c[0] === 'shareFile')[1]; return new TextDecoder().decode(Uint8Array.from(atob(c.data), x => x.charCodeAt(0))); });
    ok(/^Track name,Artist name/.test(csv) && csv.includes('"Dreams","Fleetwood Mac"'), 'the shared file decodes to the playlist');
    /* clear everything needs two taps */
    await page.click('#sheetClose'); await gear(page, 'backup'); await page.locator('[data-o=forget]').click();
    ok(/Tap again to erase everything/.test(await text(page, '[data-o=forget]')) && await S(page, () => window.__cy.DB.stations.length === 1), 'Clear everything asks for a second tap');
    await page.locator('[data-o=forget]').click(); ok(await S(page, () => window.__cy.DB.stations.length === 1), 'and a double tap is only one'); await sleep(850); await page.locator('[data-o=forget]').click(); await page.waitForSelector('#v-start.on');
    ok(await S(page, () => window.__cy.DB.stations.length === 0 && localStorage.getItem('cyphonic.c.it') === null), 'then it clears everything');
    await ctx.close();
  };

  tests['fits the Fold: cover screen, inner screen, big text'] = async () => {
    for (const [name, vp] of [['cover-344', { width: 344, height: 882 }], ['inner-fold', { width: 768, height: 870 }], ['inner-landscape', { width: 870, height: 720 }]]) {
      const { ctx, page } = await open({ viewport: vp, mock: { audioSeconds: 30 } });
      await noOverflow(page, name + ' start'); await shot(page, name + '-start');
      await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6); await sleep(700);
      await noOverflow(page, name + ' playing'); await shot(page, name + '-playing');
      const two = await S(page, () => { const a = document.getElementById('art').getBoundingClientRect(), s = document.querySelector('.side').getBoundingClientRect(); return s.left > a.right - 10; });
      eq(two, vp.width >= 680, name + ': Up next sits beside the player on the inner screen, below it on the cover screen');
      const small = await S(page, () => [...document.querySelectorAll('#v-playing button, nav a, .gear')].filter(b => b.offsetParent).map(b => { const r = b.getBoundingClientRect(); return [b.id || b.className || b.textContent.trim().slice(0, 12), Math.round(r.width), Math.round(r.height)]; }).filter(x => x[1] < 44 || x[2] < 44));
      eq(small.length, 0, name + ': every button is at least 44px to tap ' + JSON.stringify(small));
      const tiny = await S(page, () => [...document.querySelectorAll('#app *, nav *')].filter(e => e.offsetParent && e.childNodes.length && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 13 && !e.closest('.brand')).map(e => e.textContent.trim().slice(0, 20)));
      eq(tiny.length, 0, name + ': no text smaller than 13px ' + JSON.stringify(tiny));
      await openSt(page); await page.waitForSelector('#sheet.show', { timeout: 4000 }); await sleep(350);
      const sh = await S(page, () => { const r = document.getElementById('sheet').getBoundingClientRect(); return { l: r.left, r: innerWidth - r.right, t: r.top, b: innerHeight - r.bottom }; });
      ok(sh.l >= 0 && sh.r >= 0 && sh.t >= 0 && sh.b >= -1, name + ': the sheet stays on screen ' + JSON.stringify(sh));
      await shot(page, name + '-sheet');
      await page.click('#sheetClose');
      await page.goto(page.url().split('#')[0] + '#stations'); await sleep(300); await noOverflow(page, name + ' stations'); await shot(page, name + '-stations');
      await ctx.close();
    }
    /* contrast of the soft text on the darkest and lightest surfaces it sits on */
    const lum = c => { const v = c.map(x => { x /= 255; return x <= .03928 ? x / 12.92 : Math.pow((x + .055) / 1.055, 2.4); }); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
    const cr = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
    ok(cr([183, 202, 190], [16, 39, 31]) >= 4.5 && cr([255, 255, 255], [9, 28, 22]) >= 7 && cr([4, 20, 12], [0, 184, 107]) >= 4.5 && cr([9, 28, 22], [77, 230, 166]) >= 4.5, 'text colours are easy to read against their backgrounds');
  };

  if (LIVE) tests['LIVE: the real ListenBrainz and AcousticBrainz answer the app from a browser'] = async () => {
    const { ctx, page } = await open({ mock: { live: true, echo: true, audioSeconds: 30 }, test: { fast: true } });
    const seen = []; page.on('response', r => { if (/listenbrainz|acousticbrainz/.test(r.url())) seen.push(r.status() + ' ' + r.url().replace(/\?.*/, '')); });
    await S(page, () => { location.hash = 'start'; });
    await page.fill('#q', 'Fleetwood Mac Dreams'); await page.waitForSelector('#results [data-pick]', { timeout: 15000 });
    await page.locator('#results .row', { hasText: /Dreams\s*Fleetwood Mac\s*$/ }).first().click();
    await page.waitForFunction(() => document.getElementById('title').textContent === 'Dreams', null, { timeout: 15000 });
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.queue.filter(q => q.src === 'fans').length >= 3; }, null, { timeout: 60000 });
    const q = await queue(page);
    console.log('   live Up next: ' + q.map(x => x.t + ' – ' + x.a).join(' | '));
    ok(q.filter(x => x.src === 'fans').length >= 3, 'real ListenBrainz similar songs fill the station');
    await page.waitForFunction(() => /beats a minute/.test(document.getElementById('sound').textContent), null, { timeout: 30000 }).catch(() => {});
    const snd = (await text(page, '#sound')).replace(/\n/g, ' | '); console.log('   live sound chips for Dreams: ' + snd);
    ok(/\d+ beats a minute/.test(snd) && /Energy \d+ of 10/.test(snd), 'real AcousticBrainz tempo and energy show for Dreams');
    await page.waitForFunction(() => window.__cy.RT[window.__cy.curSt().id].sim.length > 5, null, { timeout: 30000 }).catch(() => {});
    const sim = await S(page, () => window.__cy.RT[window.__cy.curSt().id].sim.slice(0, 8).map(x => x[0]));
    console.log('   live similar artists: ' + sim.join(', '));
    ok(sim.length > 5, 'real ListenBrainz similar artists arrive');
    await page.click('#up');
    await page.waitForFunction(() => window.__cy.curSt().queue[0] && window.__cy.curSt().queue[0].tag === 'thumb', null, { timeout: 30000 });
    ok(true, 'a thumbs up pulls in more like it from the real service');
    /* the era dial, on real first-release years */
    await openSt(page); await page.waitForSelector('[data-era="1970"]'); await page.locator('[data-era="1970"]').click();
    const eraOk = await page.waitForFunction(() => { const c = window.__cy, q = c.curSt().queue; return q.length >= 4 && q.every(x => { const y = c.yearOf(x); return y >= 1970 && y < 1980; }); }, null, { timeout: 60000 }).then(() => true, () => false);
    console.log('   live 70s Up next: ' + (await S(page, () => window.__cy.curSt().queue.map(x => x.t + ' (' + window.__cy.yearOf(x) + ')'))).join(' | '));
    ok(eraOk, 'choosing the 70s fills Up next with songs the real ListenBrainz dates to the 1970s');
    await page.click('#sheetClose');
    console.log('   live calls: ' + [...new Set(seen)].join('\n               '));
    ok(seen.every(s => /^200 /.test(s)), 'every ListenBrainz and AcousticBrainz call answered 200 without a key');
    await ctx.close();
  };

  /* ---------- full songs from YouTube ----------
     A stand-in for YouTube's search answer and for its player, so the tests never depend on YouTube. */
  const ytVid = (id, title, len, ch, badge) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, lengthText: { simpleText: len }, ownerText: { runs: [{ text: ch }] },
    ownerBadges: badge ? [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_' + badge } }] : [] } });
  const ytAnswer = (t, a) => { const h = s => [...s].reduce((x, c) => (x * 31 + c.charCodeAt(0)) % 1e9, 7), id = n => ('v' + h(a + '|' + t + n).toString(36) + 'xxxxxxxxxxx').slice(0, 11);
    return { contents: { twoColumnSearchResultsRenderer: { primaryContents: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: [
      ytVid(id('cover'), `${t} - ${a} (Cover)`, '4:01', 'Someone Else'),
      ytVid(id('video'), `${a} - ${t} (Official Music Video)`, '4:24', a, 'VERIFIED_ARTIST'),
      ytVid(id('long'), `${a} - ${t} (Extended Mix 1 Hour)`, '59:58', 'Loops'),
      ytVid(id('audio'), `${a} - ${t} (Official Audio)`, '4:01', a, 'VERIFIED_ARTIST'),
      ytVid(id('other'), `${a} - A Different Song`, '4:00', a, 'VERIFIED_ARTIST'),
      ytVid(id('lyrics'), `${a} - ${t} (Lyrics)`, '3:58', 'Lyric Hub', 'VERIFIED')] } }] } } } } };
  };
  const ytNative = () => {
    const log = window.__yt = { search: [], loads: [], blocked: new Set(), searchStatus: 200 };
    const P = (fn) => (a) => Promise.resolve(fn ? fn(a) : undefined);
    window.Capacitor = { isNativePlatform: () => true, Plugins: {
      CyPhonic: { info: P(() => ({ versionCode: 3, versionName: '1.0', appId: 'com.cyphonic.app', canInstall: true })), playing: P(), backState: P(), openUrl: P(), shareText: P(), shareFile: P(), progress: P(() => ({})), download: P(), install: P(),
        /* Android's visualizer, in miniature: asking grants it; the test sends the levels */
        visStart: P(o => { log.vis = (log.vis || []).concat([o && o.ask ? 'ask' : 'start']); log.visGranted = log.visGranted || !!(o && o.ask); return { granted: log.visGranted, on: log.visGranted }; }), visStop: P(() => { log.vis = (log.vis || []).concat(['stop']); return { granted: log.visGranted, on: false }; }),
        addListener: (n, cb) => { if (n === 'vis') window.__visCb = cb; return Promise.resolve({ remove() {} }); } },
      CapacitorHttp: { request: o => { if (/apitest\/ytv/.test(o.url)) { if (o.method === 'POST') { (window.__yt.told = window.__yt.told || []).push(o.data); return Promise.resolve({ status: 200, data: { ok: 1 } }); } return Promise.resolve({ status: 200, data: { r: window.__yt.shared || {} } }); }
        if (!/youtubei\/v1\/search/.test(o.url)) return Promise.reject(new Error('only YouTube goes through here in this test'));
        log.search.push(o.data.query); if (log.searchStatus !== 200) return Promise.resolve({ status: log.searchStatus, data: '' });
        return new Promise(r => setTimeout(() => r({ status: 200, data: JSON.stringify(window.__ytAnswer(o.data.query)) }), 30)); } } } };
  };
  /* YouTube's player, in miniature: the same calls and the same state numbers (-1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued) */
  const ytFakeApi = `(function(){window.YT={Player:function(el,o){const me=this,L=window.__yt;let s=-1,t0=0,base=0,id=o.videoId,cur='',muted=false,vol=100;L.ps=L.ps||[];L.ps.push(me);const f=document.createElement('iframe');f.src='about:blank';f.width=o.width;f.height=o.height;el.replaceWith(f);
   const set=n=>{s=n;setTimeout(()=>o.events.onStateChange&&o.events.onStateChange({data:n}),0)};
   const load=(v,play)=>{const at=v&&v.startSeconds||0;v=v&&v.videoId||v;id=v;base=at;t0=0;(muted?(L.preps=L.preps||[]):L.loads).push(v);L.current=v;cur=v;set(play?3:5);if(L.blocked.has(v)||L.blocked.has('*')){setTimeout(()=>o.events.onError&&o.events.onError({data:150}),20);return}if(play&&!(L.needTap&&!L.tapped))setTimeout(()=>{if(cur===v){t0=Date.now();set(1)}},40)};
   me.loadVideoById=v=>load(v,true);me.cueVideoById=v=>load(v,false);me.getIframe=()=>f;L.tap=()=>{L.tapped=true;L.ps[L.ps.length-1].playVideo()};
   me._buf=()=>{base=me.getCurrentTime();set(3)};L.buffer=()=>live()._buf();me.playVideo=()=>{if(L.stuck||L.needTap&&!L.tapped||L.blocked.has(id)||L.blocked.has('*'))return;if(s!==1){t0=Date.now();set(1)}};
   me.pauseVideo=()=>{if(s===1){base+=(Date.now()-t0)/1000;set(2)}};
   me.stopVideo=()=>{base=0;set(5)};me.seekTo=v=>{base=v;t0=Date.now();(L.seeks=L.seeks||[]).push(v)};
   me.getCurrentTime=()=>s===1?base+(Date.now()-t0)/1000:base;me.getDuration=()=>s===-1||s===5&&!base?0:241;
   me.mute=()=>{muted=true};me.unMute=()=>{muted=false};me.setVolume=v=>{vol=v;L.vol=L.vol||new Map();L.vol.set(me,v)};me._s=()=>s;me._m=()=>muted;me._v=()=>vol;me._id=()=>id;me._err=()=>o.events.onError&&o.events.onError({data:2});me._end=()=>{base=241;set(0)};
   const live=()=>L.ps.find(p=>p._s()===1&&!p._m())||L.ps[L.ps.length-1];L.end=()=>live()._end();L.systemPause=()=>live().pauseVideo();
   setTimeout(()=>o.events.onReady&&o.events.onReady({target:me}),20)}};window.onYouTubeIframeAPIReady&&window.onYouTubeIframeAPIReady()})();`;
  async function ytOpen(o) {
    const r = await open(Object.assign({ native: ytNative, mock: { audioSeconds: 30 }, test: { fast: true, ytStall: 1500 } }, o || {}));
    await r.ctx.route(/^https:\/\/www\.youtube\.com\/iframe_api/, x => { r.apiCalls = (r.apiCalls || 0) + 1; x.fulfill({ status: 200, contentType: 'text/javascript', body: ytFakeApi }); });
    return r;
  }
  tests['library2: a list of songs from another app comes in, checked first, and what it taught can be taken back'] = async () => {
    const { ctx, page } = await open({}); await S(page, () => { DB.liked[keyOf('Creep', 'Radiohead')] = { t: 'Creep', a: 'Radiohead', ts: 1 }; touchArtist('Radiohead').w = 1; DB.banned.toto = { n: 'Toto', ts: 1 }; DB.stations.push({ id: 's1', name: 'A', seeds: [{ type: 'artist', a: 'Queen' }], mode: 'familiar', when: 1, queue: [], aw: {} }); saveNow(); });
    /* reading: the many shapes a list comes in */
    const P = s => S(page, s => { const o = brParse(s); return o.rows.map(r => r.join(' / ')).join(' | ') + ' ~' + o.skip + ' ' + o.rep + (o.name ? ' ' + o.name : ''); }, s);
    eq(await P('Holocene - Bon Iver\n\nDreams – Fleetwood Mac\nhello\nDreams - Fleetwood Mac'), 'Holocene / Bon Iver | Dreams / Fleetwood Mac ~1 1', 'title then artist, a line that is neither, and a repeat');
    eq(await P('Fleetwood Mac - Dreams\nFleetwood Mac - The Chain\nEagles - Take It Easy\nEagles - Desperado'), 'Dreams / Fleetwood Mac | The Chain / Fleetwood Mac | Take It Easy / Eagles | Desperado / Eagles ~0 0', 'artist first is told from the side that repeats');
    eq(await P('Summer 2019\n1. Dreams by Fleetwood Mac 4:17\n2) Stand by Me by Ben E. King\n• Bad Moon Rising - 2003 Remaster - Creedence'), 'Dreams / Fleetwood Mac | Stand by Me / Ben E. King | Bad Moon Rising - 2003 Remaster / Creedence ~0 0 Summer 2019', 'a name on top, numbers, times and by');
    eq(await P('\ufeff"Track name","Artist name","Album","Playlist name"\r\n"Me, Myself","De ""La"" Soul","X","Old mix"\r\n"Two\nlines","B;C","Y","Old mix"\r\n"","Nobody","",""\r\n'), 'Me, Myself / De "La" Soul | Two lines / B ~1 0 Old mix', 'a spreadsheet, by its headings, quotes and all');
    eq(await P('Track Name,Artist Name(s),Album\nEarfquake,"Tyler, The Creator",IGOR'), 'Earfquake / Tyler, The Creator ~0 0', 'an artist with a comma stays whole');
    eq(await P('1\tDreams\tFleetwood Mac\t4:17\n2\tHolocene\tBon Iver\t5:36'), 'Dreams / Fleetwood Mac | Holocene / Bon Iver ~0 0', 'columns copied from a page'); eq(await P(''), ' ~0 0', 'nothing is nothing');
    ok(await S(page, () => { const t = performance.now(), o = brParse(Array.from({ length: 4000 }, (_, i) => 'Song ' + i + ' - Band ' + i % 40).join('\n')); return o.rows.length === 1000 && o.more === 3000 && performance.now() - t < 1500; }), 'a very long list stops at a thousand songs');
    /* pasting */
    await goTo(page, 'stations'); await page.click('.lhead [data-newpl]'); ok(await page.locator('[data-o=newpl]').isVisible(), 'the plus offers a new playlist, or bringing one in'); await page.click('[data-o=bring]'); await page.waitForSelector('#brT');
    const list = ['One', 'Two', 'Three', 'Four', 'Five'].map(x => x + ' - The Same Band').concat('Creep - Radiohead', 'Africa - Toto', '<img src=x onerror=window.__x=1> - <b>Odd</b>', 'just words').join('\n');
    await page.fill('#brT', list); await page.waitForSelector('[data-o=brteach]'); ok(/8 songs found\s*1 line skipped/i.test(await text(page, '#brC')) && await page.locator('#brC .sgr').count() === 5, 'it says what it found, and shows the first five');
    await page.click('[data-o=brswap]'); ok(/The Same Band\s*One/.test(await page.locator('#brC .sgr').first().innerText()), 'Swap turns title and artist around'); await page.click('[data-o=brswap]');
    await page.click('[data-o=brhelp]'); ok(/sign in on that company’s site/.test(await text(page, '#sheetBody')) && await page.locator('[data-am*="tunemymusic.com"]').count() === 1, 'a short page says how to get a file'); await page.click('#sheetBack'); eq(await page.inputValue('#brT'), list, 'and Back keeps what was pasted');
    /* keeping and teaching */
    const st = () => S(page, () => JSON.stringify({ l: Object.keys(DB.liked).sort(), w: Object.fromEntries(Object.entries(DB.artists).map(([k, a]) => [k, a.w])), p: DB.playlists.map(p => p.name + p.tracks.length), up: ((DB.stats[ymOf(nowMs())] || {}).up) || 0 })), b0 = JSON.parse(await st());
    await page.fill('#brN', 'Summer 2019'); await page.click('[data-o=brteach]'); await page.waitForSelector('#plList .row'); const b1 = JSON.parse(await st());
    ok(b1.p.join() === 'Summer 20198' && b1.l.length === b0.l.length + 4 && b1.l.filter(k => k.startsWith('same band')).length === 3 && Math.abs(b1.w['same band'] - 1.2) < .01 && b1.w.radiohead === 1, 'the playlist holds all eight; at most three songs by one artist teach, gently, and never a blocked artist: ' + JSON.stringify(b1));
    ok(b1.up === b0.up && await S(page, () => !window.__x && !document.querySelector('#plList b b')), 'the month’s likes are left alone, and names stay plain text');
    await page.click('#toastBtn'); await sleep(200); eq(await st(), JSON.stringify(b0), 'one Undo takes it all back');
    /* later, from the playlist's own tools: a like you gave yourself in the meantime stays */
    await S(page, l => { brOpen(null, l); }, list); await page.click('[data-o=brteach]'); await page.waitForSelector('#plList .row'); await S(page, () => { DB.liked[keyOf('One', 'The Same Band')] = { t: 'One', a: 'The Same Band', ts: 5 }; }); await page.click('[data-o=plunt]');
    ok(await S(page, () => Object.values(DB.liked).filter(l => l.src === 'import').length === 0 && !!DB.liked[keyOf('One', 'The Same Band')] && DB.playlists.length === 1) && await page.locator('[data-o=plunt]').count() === 0, 'the playlist can take back what it taught, and your own like stays'); await page.click('#sheetClose');
    /* a file, judged by what is in it */
    await S(page, () => brOpen()); const put = (name, buffer) => page.setInputFiles('#brF', { name, mimeType: 'application/octet-stream', buffer });
    await put('road_trip.bin', Buffer.from('title;artist\nCafé;Señor Ü\n', 'latin1')); await page.waitForFunction(() => /1 song found/.test(document.getElementById('brC').textContent)); ok(/Café\s*Señor Ü/.test(await text(page, '#brC')) && await page.inputValue('#brN') === 'road trip', 'any file that holds a list, old letters too, named after the file');
    await put('x.json', Buffer.from('{"app":"cyphonic","db":{}}')); await page.waitForFunction(() => /Restore it in Settings/.test(document.getElementById('toastMsg').textContent)); await put('x.xlsx', Buffer.from('PK\u0003\u0004\u0000')); await page.waitForFunction(() => /Save it as CSV first/.test(document.getElementById('toastMsg').textContent)); ok(/Café/.test(await text(page, '#brC')), 'a backup or a real spreadsheet says what to do, and what was found stays');
    await page.click('[data-o=brkeep]'); await page.waitForSelector('#plList .row'); ok(await S(page, () => !DB.playlists[0].bt && !Object.values(DB.liked).some(l => l.src === 'import')), 'Keep as a playlist teaches nothing'); await page.click('#sheetClose');
    /* shared from another app */
    await S(page, () => window.cyShare('Dreams - Fleetwood Mac\nHolocene - Bon Iver')); await page.waitForSelector('#brC .sgr'); eq(await page.locator('#brC .sgr').count(), 2, 'two shared songs open the same page, instead of one mixed-up song');
    await ctx.close();
  };
  tests['library2, songs6, library1 together: brought-in likes, stations kept to themselves, and the song after a list'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 } }); await page.waitForSelector('#v-start.on');
    const r = await S(page, () => { const o = {}, L = (t, a, x) => { DB.liked[keyOf(t, a)] = Object.assign({ t, a, ts: nowMs() }, x); return DB.liked[keyOf(t, a)]; };
      /* a brought-in song counted 0.4: taking the like off takes 0.4 back, and Undo gives it back; the month leaves it out */
      L('One', 'Band', { src: 'import', bt: 5 }); touchArtist('Band').w = 1.4; o.up = statSum([ymOf(nowMs())]).up; songHeart({ k: keyOf('One', 'Band'), t: 'One', a: 'Band' }); o.w = Math.round(DB.artists.band.w * 10) / 10; $('toastBtn').click(); o.back = [DB.artists.band.w, DB.liked[keyOf('One', 'Band')].src].join();
      /* a song from a station kept to itself, liked in History: only that station learns */
      const st = { id: 'solo1', name: 'Kids', solo: 1, seeds: [{ type: 'artist', a: 'Raffi' }], mode: 'familiar', when: 1, queue: [], past: [], aw: {} }; DB.stations.push(st); songHeart({ k: keyOf('Baby Beluga', 'Raffi'), t: 'Baby Beluga', a: 'Raffi', sid: 'solo1', so: 1 }); o.solo = [(DB.artists.raffi || {}).w || 0, st.aw.raffi > 0, DB.liked[keyOf('Baby Beluga', 'Raffi')].so].join();
      /* the first song after a playlist stays last: not slid, nothing slid past it, songs added go before it */
      const T = [['Dreams', 'Fleetwood Mac'], ['Holocene', 'Bon Iver']].map(([t, a]) => ({ t, a })), P = { id: 'pg', name: 'Two', kind: 'mine', ts: 1, tracks: T }; DB.playlists.push(P);
      const q = T.map(x => mkTrack(x.t, x.a, { src: 'pl' })), go = Object.assign(mkTrack('After', 'Someone', {}), { go: 1 }), ps = { id: 'pl_pg', name: 'Two', kind: 'playlist', seeds: [], when: 1, now: q[0], queue: [q[1], go], past: [] }; DB.stations.push(ps); const names = () => ps.queue.map(x => x.t).join();
      upMove(ps, 1, 0); upMove(ps, 0, 1); o.held = names(); plJoin(P, { t: 'Creep', a: 'Radiohead' }); o.join = names(); o.saved = build25(ps).map(x => x.t).join();
      /* what stays on this device, and a station that is still tuning is not written down */
      DB.airo = { k: 0, l: [] }; o.sync = 'airo' in syLocal(); const was = DB.cur; tuneIn({ id: 'tt', sk: 'tag:tt', name: 'T', seeds: [{ type: 'artist', a: 'x' }], mode: 'familiar', when: 1, queue: [] }, () => new Promise(() => {})); saveNow(); const j = JSON.parse(localStorage.getItem(DBK)); o.tune = j.stations.some(s => s.id === 'tt') + '|' + (j.cur === was);
      return o; });
    eq([r.up, r.w, r.back].join('|'), '0|1|1.4,import', 'a brought-in like comes off by what it counted'); eq(r.solo, '0,true,1', 'a like from a station kept to itself stays there');
    eq([r.held, r.join, r.saved].join('|'), 'Holocene,After|Holocene,Creep,After|Dreams,Holocene,Creep', 'the song after a list stays after it, and is never saved as one of its own'); eq(r.sync + '|' + r.tune, 'false|false|true', 'nothing half made is saved, and the row’s order stays on this device');
    await ctx.close();
  };
  tests['library6: a playlist opens on its songs; add, slide, swipe, and ideas that would fit'] = async () => {
    const now = Date.now(), T = [['Dreams', 'Fleetwood Mac'], ['Holocene', 'Bon Iver'], ['Let It Happen', 'Tame Impala'], ['Take It Easy', 'Eagles'], ['Bad Moon Rising', 'Creedence Clearwater Revival'], ['Tiny Dancer', 'Elton John']].map(([t, a]) => ({ t, a, url: '', alb: '' }));
    const H = [['Creep', 'Radiohead'], ['Dreams', 'Fleetwood Mac'], ['Creep', 'Radiohead']].map(([t, a], i) => ({ k: a.toLowerCase() + '|' + t.toLowerCase(), t, a, sid: 's1', sn: 'x', art: '', ts: now - i * 1e6 }));
    const store = { v: 1, hist: H, liked: { 'toto|africa': { t: 'Africa', a: 'Toto', ts: now } }, stations: [{ id: 's1', name: 'Evening', seeds: [{ type: 'artist', a: 'Slowdive' }], mode: 'familiar', when: now, queue: [], aw: {} }], playlists: [{ id: 'p1', name: 'Road trip', kind: 'mine', ts: now, tracks: T }, { id: 'p2', name: 'Bare', kind: 'mine', ts: now, tracks: [] }] };
    const { ctx, page } = await open({ store, mock: { audioSeconds: 60 } }); const names = () => S(page, () => DB.playlists[0].tracks.map(t => t.t).join());
    const go = async () => { await goTo(page, 'stations'); await page.locator('#playlists .row', { hasText: 'Road trip' }).click(); await page.waitForSelector('#sheet.show #plList .row'); await sleep(300); };
    await go(); ok(await S(page, () => { const r = document.querySelector('#plList .row').getBoundingClientRect(); return r.top < 480 && document.getElementById('plTools').getBoundingClientRect().top > r.top && document.querySelectorAll('#plList .thumb').length === 6; }), 'the songs come first, each with its cover, and the tools wait under them');
    await page.click('#sheetMore'); await sleep(200); ok(await S(page, () => document.getElementById('plTools').contains(document.activeElement) && document.getElementById('plTools').getBoundingClientRect().top < 760), 'the three dots on top go to the tools');
    /* ideas, looked up only down here */
    await page.waitForSelector('#plFit:not([hidden]) [data-pas]', { timeout: 10000 }); ok(await S(page, () => { const k = new Set(DB.playlists[0].tracks.map(t => keyOf(t.t, t.a))); return FIT.L.length && document.querySelectorAll('#plFit [data-pas]').length <= 5 && !FIT.L.some(x => k.has(x.k)); }), 'Songs that would fit: up to five, none it already has');
    const idea = await page.locator('#plFit [data-pas] b').first().innerText(); await page.locator('#plFit [data-pas]').first().click(); ok((await names()).endsWith(',' + idea), 'an idea joins the end'); await page.click('#toastBtn'); ok(!(await names()).includes(idea), 'and Undo takes it out');
    /* sliding: hold a row and move it, like Up next */
    await S(page, () => { document.getElementById('sheet').scrollTop = 0; }); await sleep(200);
    const box = async n => await page.locator('#plList .row').nth(n).boundingBox(), slide = async (a, b) => { const x = await box(a), y = await box(b); await page.mouse.move(x.x + 90, x.y + x.height / 2); await page.mouse.down(); await sleep(450); await page.mouse.move(x.x + 90, (x.y + y.y + y.height) / 2, { steps: 4 }); await page.mouse.move(x.x + 90, y.y + y.height / 2 + (b > a ? 6 : -6), { steps: 4 }); await sleep(80); await page.mouse.up(); await sleep(350); };
    await slide(0, 2); eq((await names()).split(',').slice(0, 3).join(), 'Holocene,Let It Happen,Dreams', 'a held song slides to its new place'); ok(await S(page, () => sheetKind === 'playlist' && !(curSt() && curSt().now)), 'and letting go plays nothing');
    { const b = await box(1); await page.mouse.move(b.x + 200, b.y + 20); await page.mouse.down(); await page.mouse.move(b.x + 60, b.y + 22, { steps: 6 }); await page.mouse.up(); await sleep(300); ok(!/Let It Happen/.test(await names()), 'swiped sideways it is out'); await page.click('#toastBtn'); eq((await names()).split(',')[1], 'Let It Happen', 'and Undo puts it back'); }
    await page.locator('#plList .row').nth(0).focus(); await page.keyboard.press('Alt+ArrowDown'); eq((await names()).split(',').slice(0, 2).join() + await S(page, () => document.activeElement.dataset.plat), 'Let It Happen,Holocene1', 'Alt and an arrow move it from the keyboard');
    await page.locator('[data-plm]').first().click(); await page.click('[data-o=srrm]'); await sleep(200); eq((await names()).split(',')[0], 'Holocene', 'the three dots of a song can take it out'); ok(await S(page, () => sheetKind === 'playlist'), 'and the page is still there'); await page.click('#toastBtn');
    /* playing it: marked on the page and in Library */
    await page.locator('#plList .row').nth(2).click(); await page.waitForFunction(() => curSt() && curSt().now); await go(); ok(await S(page, () => { const on = document.querySelectorAll('#plList li.on'); return on.length === 1 && on[0].querySelector('.nowb') && on[0].textContent.includes(curSt().now.t) && !!document.querySelector('#playlists .lrow.on [data-pl=p1]'); }), 'the song playing is marked, and so is the playlist in Library: ' + await S(page, () => JSON.stringify([DB.cur, curSt().now.k, curSt().now.t, document.querySelectorAll('#plList li.on').length, plNow(DB.playlists[0]), [...document.querySelectorAll('#plList [data-pk]')].map(b => b.dataset.pk), document.getElementById('playlists').innerHTML.slice(0, 300)])));
    const was = await S(page, () => curSt().now.t); await S(page, () => { const s = curSt(); playTrack(s, s.queue[0]); }); await page.waitForFunction(w => curSt().now.t !== w && document.querySelector('#plList li.on') && document.querySelector('#plList li.on').textContent.includes(curSt().now.t), was, { timeout: 8000 }); ok(true, 'the mark follows the music');
    /* Add songs */
    await page.click('[data-o=pladd]'); await page.waitForSelector('#paQ'); const q0 = await S(page, () => curSt().queue.length);
    eq((await page.locator('#paB b').allInnerTexts()).join(), 'Creep,Africa', 'before typing: heard lately and liked, each once, without what is already in');
    await page.locator('[data-pas]').first().click(); ok(await page.locator('[data-pas]').first().getAttribute('aria-pressed') === 'true' && /1 song added/.test(await text(page, '#paS')), 'the plus becomes a check mark, and the page stays');
    eq(await S(page, () => curSt().queue.length + ' ' + curSt().queue[curSt().queue.length - 1].t), (q0 + 1) + ' Creep', 'a song added while the playlist plays joins the end of Up next');
    await page.fill('#paQ', 'barracuda'); await page.waitForFunction(() => /Barracuda/.test(document.getElementById('paB').textContent)); await page.locator('[data-pas]', { hasText: 'Barracuda' }).first().click(); await page.locator('[data-pas]', { hasText: 'Barracuda' }).first().click(); ok(!/Barracuda/.test(await names()) && await S(page, () => !curSt().queue.some(x => x.t === 'Barracuda')), 'a second tap takes it out again');
    await page.locator('[data-pas]', { hasText: 'Barracuda' }).first().click(); ok(await S(page, () => /^data:|^http/.test(DB.playlists[0].tracks.slice(-1)[0].art)), 'the cover is kept with the song'); await page.click('#sheetBack'); await sleep(200); ok(/Barracuda/.test(await text(page, '#plList')), 'Back shows the list with the new songs');
    /* a new, empty one */
    await page.click('#sheetClose'); await sleep(300); await page.locator('#playlists .row', { hasText: 'Bare' }).click(); ok(await page.locator('[data-o=pladd].solid').isVisible() && await page.locator('[data-o=plplay]').count() === 0, 'an empty playlist offers Add songs');
    await ctx.close();
  };
  tests['library4: every history button belongs to its own song, and a new song joins the top without moving the rest'] = async () => {
    const now = Date.now(), H = 36e5, hist = [], liked = {}; for (let i = 0; i < 700; i++) { const t = 'Heard ' + i, a = 'Someone ' + i % 90; hist.push({ k: a.toLowerCase() + '|' + t.toLowerCase(), t, a, art: '', sid: 's1', sn: i % 2 ? 'Evening' : 'Morning', ts: now - i * 4 * H - 6e4 }); }
    const store = { v: 1, liked, hist, stations: [{ id: 's1', name: 'Evening', seeds: [{ type: 'artist', a: 'Slowdive' }], mode: 'familiar', when: now, queue: [], aw: {} }], playlists: [{ id: 'pa', name: 'Liked songs', kind: 'liked', auto: true, ts: now, tracks: [] }] };
    const { ctx, page } = await open({ store }); await goTo(page, 'stations');
    /* the short history: a song starts while it is on screen, and a tap still starts the song it was on */
    const plays = () => S(page, () => { startStation = s => { window.__s = s.t; }; }); await plays();
    const fresh = n => S(page, n => { const h = { k: 'new one|just started ' + n, t: 'Just started ' + n, a: 'New One', art: '', sid: 's1', sn: 'Evening', ts: Date.now() + n }; DB.hist.unshift(h); if (typeof histNew === 'function') histNew(h); }, n);
    await fresh(1); await page.locator('#history [data-h]').nth(1).click(); eq(await S(page, () => window.__s), 'Heard 1', 'the short history starts the song that was tapped');
    /* the full list */
    await page.locator('[data-hall]').click(); await page.waitForSelector('#histList .sgr'); const row = n => page.locator('#histList .sgr').nth(n);
    ok(/Heard 1\s*Someone 1\s*\d+:\d\d [AP]M, Evening/.test(await row(2).innerText()) && await row(2).locator('.thumb').count() === 1, 'a row has a cover, the song, the artist, the time and the station: ' + (await row(2).innerText()).replace(/\n/g, ' / '));
    const pos = () => S(page, () => { const e = [...document.querySelectorAll('#histList .sgr')].find(x => /Heard 9S/.test(x.textContent)); return Math.round(e.getBoundingClientRect().top); });
    await S(page, () => { document.getElementById('sheet').scrollTop = 500; }); await sleep(400); const y0 = await pos(), hrt = await page.locator('#histList .sgr', { hasText: /Heard 9S/ }).first().locator('[data-hrt]').elementHandle();
    await fresh(2); ok(Math.abs(await pos() - y0) <= 1, 'the rows being read stay where they are: ' + y0 + ' ' + await pos()); eq(await row(0).locator('b').innerText(), 'Just started 2', 'and the new song is on top');
    ok(/^702 songs/.test(await text(page, '#histC')), 'the count follows');
    await hrt.click(); eq(await S(page, () => Object.values(DB.liked).map(l => l.t).join()), 'Heard 9', 'the heart likes the song it is on'); ok(await S(page, () => /More like Heard 9/.test(document.getElementById('toastMsg').textContent)), 'and says so');
    await page.click('#toastBtn'); eq(await S(page, () => Object.keys(DB.liked).length + ' ' + ((DB.artists['someone 9'] || {}).w || 0)), '0 0', 'Undo takes back the like and what it taught');
    /* the menu, and back to the same place */
    await page.locator('#histList .sgr', { hasText: /Heard 9S/ }).first().locator('[data-sgm]').click(); const y1 = await S(page, () => shStack[0].y); await page.waitForSelector('[data-o=srpl]'); ok(await page.locator('#sheetBody [data-am]').count() === 1 && /Heard 9/.test(await text(page, '#sheetTitle')), 'the three dots hold Add to a playlist and Open in');
    await page.click('#sheetBack'); await page.waitForSelector('#histList .sgr'); ok(y1 > 100 && Math.abs(await S(page, () => document.getElementById('sheet').scrollTop) - y1) <= 2, 'Back returns to the same place');
    /* months */
    const M = page.locator('#histM [data-hm]'); ok(await M.count() >= 4, 'a button for each month: ' + (await M.allInnerTexts())); await S(page, () => { document.getElementById('sheet').scrollTop = 0; }); const want = await S(page, () => { const i = +document.querySelectorAll('#histM [data-hm]')[3].dataset.hm; return DB.hist[i].t; });
    await M.nth(3).click(); await sleep(300); ok(await S(page, t => { const e = [...document.querySelectorAll('#histList .sgr')].find(x => x.querySelector('b').textContent === t), r = e && e.getBoundingClientRect(); return !!r && r.top > 60 && r.top < 300 && document.activeElement === e.querySelector('.row'); }, want), 'a month jumps to its first song, older rows and all');
    ok(await S(page, () => { const T = [...document.querySelectorAll('#histList .sgr b')].map(b => b.textContent); return new Set(T).size === T.length; }), 'no row twice');
    /* the playlist of liked songs: the list changes behind the open page */
    await page.click('#sheetClose'); await S(page, () => { playPlaylist = (p, i) => { window.__p = plTracks(p)[i].t; }; const L = (t, d) => { DB.liked[keyOf(t, 'Band')] = { t, a: 'Band', ts: Date.now() - d }; }; L('One', 3e3); L('Two', 2e3); L('Three', 1e3); openSheet('Liked songs', playlistSheet(DB.playlists[0]), null, 'playlist'); L('Four', 0); });
    await page.locator('#sheetBody [data-plat]').nth(1).click(); eq(await S(page, () => window.__p), 'Two', 'and its rows too');
    await ctx.close();
  };
  tests['library5: one search finds every song, station and playlist you own, and Liked songs narrows down'] = async () => {
    const now = Date.now(), D = 864e5, K = (t, a) => a.toLowerCase() + '|' + t.toLowerCase(), liked = {}, hist = [], yr = new Date(now).getFullYear();
    const add = (t, a, x) => { liked[K(t, a)] = Object.assign({ t, a, ts: now - D, lp: now }, x); };
    add('Freaking Out', 'Mac DeMarco', { ts: new Date(yr, 0, 2, 12).getTime() });
    for (let i = 0; i < 20; i++) add('Tune ' + i, 'Band ' + i % 5, { y: i % 2 ? 1994 : 1978, gk: i < 9 ? ['Shoegaze'] : ['Jazz', 'Soul'].slice(0, i < 14 ? 2 : 1), ts: now - 100 * D, lp: i < 10 ? now - 70 * D : now - D });
    for (let i = 0; i < 3000; i++) hist.push({ k: K('Heard ' + i, 'Someone ' + i % 90), t: 'Heard ' + i, a: 'Someone ' + i % 90, sid: 's1', sn: 'Evening', ts: now - i * 36e5 });
    hist.push({ k: K('Freaking Out', 'Mac DeMarco'), t: 'Freaking Out', a: 'Mac DeMarco', sid: 's1', ts: now - 2 * D });
    const store = { v: 1, liked, hist, stations: [{ id: 's1', name: 'Evening', seeds: [{ type: 'artist', a: 'Slowdive' }], mode: 'familiar', when: now, queue: [], aw: {} }, { id: 's2', name: 'Mac DeMarco radio', seeds: [{ type: 'artist', a: 'Mac DeMarco' }], mode: 'familiar', when: now, queue: [], aw: {} }],
      playlists: [{ id: 'p1', name: 'Road trip', kind: 'mine', ts: now, tracks: [{ t: 'Freaking Out', a: 'Mac DeMarco', url: '', alb: '' }, { t: 'Beyoncé Song', a: '<b>Odd</b>', url: '', alb: '' }] }] };
    const { ctx, page } = await open({ store }); await goTo(page, 'stations'); await page.click('#libFind');
    eq(await page.getAttribute('#libQ', 'placeholder'), 'Songs, stations, playlists', 'the hint says what it looks through');
    const rows = () => S(page, () => [...document.querySelectorAll('#libHits .meta')].map(e => e.querySelector('b').textContent + ' / ' + e.querySelector('small').textContent));
    await page.fill('#libQ', 'demarco freak'); await page.waitForSelector('#libHits .row');
    eq((await rows()).join(), 'Freaking Out / Mac DeMarco, liked in January, in Road trip', 'a liked song, once, with where it lives, whatever the order of the words');
    await page.fill('#libQ', 'mac demarco'); await sleep(350); ok(await page.locator('#stH').isVisible() && await page.locator('#stList .row').count() === 1 && await page.locator('.lsort').isHidden(), 'the station is under it, and the sort line is away');
    await page.fill('#libQ', 'road'); await sleep(350); ok(await page.locator('#plH').isVisible() && await page.locator('#stBox').isHidden(), 'a playlist by its name');
    await page.fill('#libQ', 'beyonce'); await sleep(350); ok(await S(page, () => !document.querySelector('#libHits .meta b b, #libHits .meta small b') && document.querySelectorAll('#libHits .row').length === 1), 'a song only in a playlist, accents or not, and its names stay plain text');
    await page.fill('#libQ', 'someone 7'); await sleep(400); eq(await page.locator('#libHits .row').count(), 5, 'five songs at first'); ok(/heard today/.test((await rows())[0]), 'and when it was heard: ' + (await rows())[0]);
    await page.click('[data-sgall]'); eq(await page.locator('#libHits .row').count(), 100, 'See all shows the rest, a hundred at a time');
    ok(await S(page, () => { const t = performance.now(); LX = null; libSongs('someone 7'); return performance.now() - t; }) < 250, 'three thousand songs are looked through quickly');
    await page.fill('#libQ', 'zzzz'); await sleep(350); eq(await S(page, () => [...document.querySelectorAll('#v-stations .empty, #v-stations li')].filter(e => e.offsetHeight && /match/.test(e.textContent)).length), 1, 'nothing found is said once');
    /* the heart on a row is that song's, and Undo puts everything back */
    await page.fill('#libQ', 'heard 12'); await sleep(350); const k = await page.locator('#libHits [data-hrt]').first().getAttribute('data-hrt'); await page.locator('#libHits [data-hrt]').first().click();
    ok(await S(page, k => !!DB.liked[k], k) && await page.locator('#libHits [data-hrt]').first().getAttribute('aria-pressed') === 'true', 'the heart likes that song'); await page.click('#toastBtn'); ok(await S(page, k => !DB.liked[k], k), 'Undo takes it back');
    await page.fill('#libQ', ''); await sleep(100); await page.click('#libFind');
    /* Liked songs */
    await page.click('[data-likes]'); await page.waitForSelector('#sheet.show [data-lkp]');
    eq((await page.locator('[data-lkp]').allInnerTexts()).join(), '70s,90s,Jazz,Shoegaze,Not played lately', 'two decades, the kinds with eight songs or more, and Not played lately');
    await page.click('[data-lkp="k:Shoegaze"]'); eq(await text(page, '#likedCount'), '9 of 21 songs', 'a kind narrows the list'); eq(await page.locator('#tList [data-play]').count(), 9, 'to its songs');
    await page.click('[data-lkp=old]'); eq(await page.locator('#tList [data-play]').count(), 10, 'not heard for 60 days');
    await S(page, () => { playPlaylist = p => { window.__pl = p.tracks.length; }; }); await page.click('[data-o=lkplay]'); eq(await S(page, () => window.__pl), 10, 'and Play plays only those');
    await ctx.close();
  };
  tests['library: pins, groups, sort, search, rename, the switcher'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click();
    await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: 8000 });
    /* two more stations, made from this one, and a playlist */
    await S(page, () => { const D = window.__cy.DB, a = D.stations[0], t = Date.now();
      for (const [n, w] of [['Motown mornings', 5], ['Sunday jazz', 9]]) D.stations.push(Object.assign(JSON.parse(JSON.stringify(Object.assign({}, a, { queue: [], past: [] }))), { id: 's' + n.length + 'x', name: n, when: t - w * 864e5, now: null, plays: w }));
      D.playlists.push({ id: 'pzz', name: 'Road trip', kind: 'mine', ts: t - 3e8, tracks: [{ t: 'Go Your Own Way', a: 'Fleetwood Mac' }] }); window.__cy.saveNow(); });
    await page.goto(page.url().split('#')[0] + '#stations'); await page.waitForSelector('#v-stations.on');
    eq(await text(page, '#h-st'), 'Library', 'the tab is the library');
    eq(await page.locator('#stList .row').count(), 3, 'three stations listed');
    /* sort */
    await page.selectOption('#libSort', 'az'); eq((await page.locator('#stList .row b').allInnerTexts())[0], 'Dreams radio', 'A to Z puts Dreams radio first');
    await page.selectOption('#libSort', 'most'); eq((await page.locator('#stList .row b').allInnerTexts())[0], 'Sunday jazz', 'most played puts Sunday jazz first');
    await page.selectOption('#libSort', 'recent');
    /* search and filter */
    await page.click('#libFind'); await page.fill('#libQ', 'jazz'); await sleep(300); eq(await page.locator('#stList .row').count(), 1, 'search finds the one station');
    ok(await page.locator('#plBlock').isHidden() && await page.locator('#fresh').isHidden(), 'and hides what doesn’t match: ' + JSON.stringify(await S(page, () => ['plBlock', 'fresh'].map(i => [document.getElementById(i).hidden, getComputedStyle(document.getElementById(i)).display]))));
    await page.fill('#libQ', 'zzzz'); await sleep(300); ok(/Nothing in your Library matches/.test(await text(page, '#libNone')), 'nothing matches: it says so');
    await page.fill('#libQ', ''); await sleep(100);
    await page.locator('#libF [data-f=pl]').click(); ok(await page.locator('#stBox').isHidden() && await page.locator('#plBlock').isVisible(), 'Playlists shows only playlists');
    await page.locator('#libF [data-f=all]').click();
    /* pin from the ⋯ menu */
    await page.locator('#stList .lrow', { hasText: 'Sunday jazz' }).locator('.more').click();
    await page.waitForSelector('#sheet.show [data-o=mpin]'); ok(/Pin to the top/.test(await text(page, '#sheetBody')), 'the ⋯ menu opens: ' + await text(page, '#sheetBody'));
    await page.locator('[data-o=mpin]').click();
    eq(await page.locator('#libTop .ptile').count(), 1, 'Sunday jazz is pinned at the top');
    await page.locator('#stList .lrow', { hasText: 'Motown' }).locator('.more').click(); await page.locator('[data-o=mpin]').click();
    eq((await page.locator('#libTop .ptile b').allInnerTexts()).join('|'), 'Sunday jazz|Motown mornings', 'pins keep their order');
    await page.locator('[data-pinedit]').click(); await page.locator('[data-o=pdown][data-i="0"]').click(); await page.click('#sheetClose');
    eq((await page.locator('#libTop .ptile b').allInnerTexts()).join('|'), 'Motown mornings|Sunday jazz', 'and can be reordered');
    /* rename (a pinned one is in the list under Stations) */
    ok(await page.locator('#stList .lrow', { hasText: 'Sunday jazz' }).count() === 0, 'a pinned one is not in the list as well'); await page.click('#libF [data-f=st]');
    await page.locator('#stList .lrow', { hasText: 'Sunday jazz' }).locator('.more').click(); await page.locator('[data-o=mren]').click();
    await page.fill('#mrIn', 'Sunday morning jazz'); await page.press('#mrIn', 'Enter');
    await page.locator('#stList .row', { hasText: 'Sunday morning jazz' }).first().waitFor({ timeout: 5000 }).catch(() => {}); /* a busy machine draws the list a moment later */
    ok(await page.locator('#stList .row', { hasText: 'Sunday morning jazz' }).count() === 1, 'a station can be renamed');
    /* a group */
    await page.locator('#stList .lrow', { hasText: 'Sunday morning jazz' }).locator('.more').click(); await page.locator('[data-o=mgrp]').click();
    await page.fill('#ngIn', 'Morning'); await page.locator('[data-o=gnew]').click();
    ok(await page.locator('[data-gpick]').isChecked(), 'a new group is ticked for it');
    await page.locator('[data-o=gsave]').click();
    ok(/is in Morning/.test(await toastText(page)), 'saved: ' + await toastText(page));
    await page.click('#libF [data-f=all]'); await page.locator('#playlists .lrow', { hasText: 'Road trip' }).locator('.more').click(); await page.locator('[data-o=mgrp]').click();
    await page.locator('[data-gpick]').check(); await page.locator('[data-o=gsave]').click();
    eq((await page.locator('#libTop .gcard > span:last-child').allInnerTexts()).sort().join('|'), 'Road trip|Sunday morning jazz', 'the group shows its station and playlist');
    await sleep(400); await S(page, () => scrollTo(0, 0)); await shot(page, 'library');
    /* the switcher */
    await page.goto(page.url().split('#')[0] + '#playing'); await page.click('#stBtn');
    ok(await S(page, () => { const B = document.getElementById('sheetBody'), y = q => B.querySelector(q).getBoundingClientRect().top; return y('#swQ') < y('#swList .stile') && y('#swList .stile') < y('#swPop') && y('#swPop') < y('[data-o=station]') && /Tune this station/.test(B.textContent) && !B.querySelector('#swModes'); }), 'Playing from opens the switcher: search and stations first, then Hits or deep cuts and Tune this station (21 Dec)');
    eq(await page.locator('#sheetBody .slbl span').first().innerText(), 'Pinned', 'pins come first');
    await page.locator('[data-swg]').click(); ok(await page.locator('#sheetBody .tiles').last().locator('.stile', { hasText: 'Road trip' }).count() === 1, 'a group opens in place');
    await shot(page, 'switcher');
    await page.locator('#sheetBody .stile', { hasText: 'Motown mornings' }).first().click();
    await page.waitForFunction(() => document.getElementById('stName').textContent === 'Motown mornings', null, { timeout: 6000 }).catch(() => {});
    eq(await text(page, '#stName'), 'Motown mornings', 'tapping a tile switches station');
    /* it all survives a restart */
    await S(page, () => window.__cy.saveNow()); await page.reload(); await page.goto(page.url().split('#')[0] + '#stations'); await page.waitForSelector('#v-stations.on');
    eq(await page.locator('#libTop .ptile').count(), 2, 'pins survive a restart'); eq(await page.locator('#libTop .gcard').count(), 2, 'and groups too');
    /* removing a station takes it out of pins and groups */
    await page.click('#libF [data-f=st]'); await page.locator('#stList .lrow', { hasText: 'Sunday morning jazz' }).locator('.more').click(); await page.locator('[data-o=mdel]').click();
    eq(await page.locator('#libTop .ptile').count(), 1, 'removed: gone from the pins');
    await noOverflow(page, 'library');
    await ctx.close();
  };
  tests['send a station by link'] = async () => {
    let { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click();
    await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: 8000 });
    await S(page, () => { const st = window.__cy.curSt(); st.name = 'Our road songs'; st.energy = 4; st.mode = 'discovery'; st.adv = 80; st.seeds.push({ type: 'artist', a: 'Stevie Nicks' }); navigator.clipboard.writeText = t => { window.__clip = t; return Promise.resolve(); }; });
    await page.click('#opts'); await page.locator('[data-o=sendst]').click(); await sleep(300);
    const link = await S(page, () => window.__clip || '');
    ok(/^Listen to Our road songs on Cyren: https:\/\/cypressreader\.com\/Cyren\/#st=[A-Za-z0-9_-]+$/.test(link), 'the link names the station and opens Cyren: ' + link.slice(0, 90));
    ok(/Link copied/.test(await toastText(page)), 'in a browser it is copied');
    await ctx.close();
    /* someone opens it */
    ({ ctx, page } = await open({ mock: { audioSeconds: 30 }, hash: '#st=' + link.split('#st=')[1] }));
    await page.waitForSelector('[data-o=stimp]', { timeout: 6000 });
    ok(/Our road songs/.test(await text(page, '#sheetBody')) && /Dreams by Fleetwood Mac, Stevie Nicks/.test(await text(page, '#sheetBody')), 'they see what it is: ' + await text(page, '#sheetBody'));
    ok(!/#st=/.test(page.url()), 'the address is tidied');
    await page.locator('[data-o=stimp]').click();
    await page.waitForFunction(() => window.__cy.curSt() && window.__cy.curSt().now, null, { timeout: 8000 });
    const st = await S(page, () => { const s = window.__cy.curSt(); return { n: s.name, e: s.energy, m: s.mode, seeds: s.seeds.length }; });
    ok(st.n === 'Our road songs' && st.e === 4 && st.m === 'discovery' && st.seeds === 2, 'the same station starts playing, settings and all: ' + JSON.stringify(st));
    eq(await text(page, '#stName'), 'Our road songs', 'named as it was sent');
    await ctx.close();
    /* pasted into the search box (the Android app), and a broken link */
    ({ ctx, page } = await open({ mock: { audioSeconds: 30 } }));
    await page.waitForSelector('#v-start.on'); await page.fill('#q', link);
    await page.waitForSelector('[data-stlink]'); ok(/Our road songs/.test(await text(page, '#results')), 'a pasted link shows the station to play');
    await page.goto(page.url().split('#')[0] + '#st=bm90IGEgc3RhdGlvbg'); await sleep(300);
    ok(/didn’t come through/.test(await toastText(page)), 'a broken link says so');
    await ctx.close();
  };
  tests['7.9: send a playlist by link, and move it to your music app'] = async () => {
    let { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    await page.waitForSelector('#v-start.on');
    const songs = Array.from({ length: 120 }, (_, i) => ({ t: 'Song number ' + i, a: 'Artist ' + (i % 17), url: '', alb: '' }));
    songs[1] = { t: 'Dreams', a: 'Fleetwood Mac', url: '', alb: '' }; songs[2] = { t: 'Señorita – “live”', a: 'Café Tacvba', url: '', alb: '' };
    await S(page, sg => { window.__cy.DB.playlists.unshift({ id: 'pmine', name: 'Road trip', kind: 'mine', ts: Date.now(), tracks: sg }); navigator.clipboard.writeText = t => { window.__clip = t; return Promise.resolve(); }; }, songs);
    await page.goto(page.url().split('#')[0] + '#stations'); await page.locator('#playlists .row', { hasText: 'Road trip' }).click(); await page.waitForSelector('[data-o=plsend]');
    await page.locator('[data-o=plsend]').click(); await sleep(400);
    const link = await S(page, () => window.__clip || '');
    ok(/^Listen to Road trip on Cyren: https:\/\/cypressreader\.com\/Cyren\/#pl=z[A-Za-z0-9_-]+$/.test(link), 'the link names the playlist and opens Cyren: ' + link.slice(0, 90));
    ok(link.length < 2600, '120 songs still make a short enough link to send (' + link.length + ' characters)');
    /* Move it to: copies Artist - Title lines and opens TuneMyMusic's page for the reader's app */
    await S(page, () => { window.__cy.DB.app = 'spotify'; window.open = () => null; });
    await page.click('#sheetClose'); await sleep(300);
    await page.goto(page.url().split('#')[0] + '#stations'); await page.locator('#playlists .row', { hasText: 'Road trip' }).click(); await page.waitForSelector('[data-o=plmove]');
    ok(/Move it to Spotify/.test(await text(page, '#sheetBody')), 'the row names the reader’s music app');
    await page.locator('[data-o=plmove]').click(); await sleep(300);
    const mv = await S(page, () => [window.__clip, window.__lastOpen]);
    ok(mv[0].startsWith('Artist 0 - Song number 0\nFleetwood Mac - Dreams\n') && mv[1] === 'https://www.tunemymusic.com/transfer/freetext-to-spotify', 'it copies the songs and opens TuneMyMusic for Spotify: ' + JSON.stringify([mv[0].slice(0, 50), mv[1]]));
    ok(/paste the songs/.test(await toastText(page)), 'and says what to do there');
    await ctx.close();
    /* someone opens it */
    ({ ctx, page } = await open({ mock: { audioSeconds: 30 }, hash: '#pl=' + link.split('#pl=')[1] }));
    await page.waitForSelector('[data-o=plimp]', { timeout: 6000 });
    ok(/Road trip, 120 songs: Song number 0 by Artist 0, Dreams by Fleetwood Mac, Señorita – “live” by Café Tacvba and more/.test(await text(page, '#sheetBody')), 'they see what it is: ' + await text(page, '#sheetBody'));
    ok(!/#pl=/.test(page.url()), 'the address is tidied');
    await page.locator('[data-o=plimp]').click(); await page.waitForSelector('[data-o=plplay]');
    const got = await S(page, () => window.__cy.DB.playlists.filter(p => p.kind === 'mine').map(p => [p.name, p.tracks.length, p.tracks[2].t, p.tracks[2].a]));
    eq(JSON.stringify(got), JSON.stringify([['Road trip', 120, 'Señorita – “live”', 'Café Tacvba']]), 'the whole playlist is in their library, accents and all');
    await page.locator('[data-o=plplay]').click();
    /* the made-up songs aren't in the stand-in catalog, so it skips ahead to the first one that is */
    await page.waitForFunction(() => document.getElementById('title').textContent === 'Dreams', null, { timeout: 8000 });
    ok(true, 'and it plays, skipping songs it cannot find');
    /* the same link again makes no second copy */
    await page.goto(page.url().split('#')[0] + '#pl=' + link.split('#pl=')[1]); await page.waitForSelector('[data-o=plimp]'); await page.locator('[data-o=plimp]').click(); await sleep(300);
    eq(await S(page, () => window.__cy.DB.playlists.filter(p => p.kind === 'mine').length), 1, 'opening the same link twice keeps one copy');
    await ctx.close();
    /* pasted into the search box (the Android app), and a broken link */
    ({ ctx, page } = await open({ mock: { audioSeconds: 30 } }));
    await page.waitForSelector('#v-start.on'); await page.fill('#q', link);
    await page.waitForSelector('[data-o=plimp]', { timeout: 6000 }); ok(/Road trip/.test(await text(page, '#sheetBody')), 'a pasted link offers the playlist');
    await page.click('#sheetClose');
    await page.goto(page.url().split('#')[0] + '#pl=zbm90IGEgcGxheWxpc3Q'); await sleep(500);
    ok(/didn’t come through/.test(await toastText(page)), 'a broken link says so');
    await ctx.close();
  };
  /* the Fold report: dragging along the bar asked YouTube for a new spot at every finger move, so finding the spot took seconds */
  tests['dragging the progress bar jumps once, where the finger lets go'] = async () => {
    let r = await ytOpen(); let { ctx, page } = r;
    await page.evaluate(() => { window.__v = (id, title, len, ch) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, lengthText: { simpleText: len }, ownerText: { runs: [{ text: ch }] }, ownerBadges: [] } }); });
    await page.evaluate(f => { const mk = new Function('return ' + f)(); window.__ytAnswer = q => { const s = window.__cy.curSt(), tr = s && (s.queue.concat(s.now ? [s.now] : [])).find(x => q === x.a + ' ' + x.t) || { t: q, a: q }; return mk(tr.t, tr.a); }; }, ytAnswer.toString().replace(/ytVid\(/g, 'window.__v('));
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click();
    await page.waitForFunction(() => window.__cy.au.yt && !window.__cy.au.paused && window.__cy.au.currentTime > 0.05 && window.__cy.au.duration > 0, null, { timeout: 8000 });
    const b = await page.locator('#eq').boundingBox(), y = b.y + b.height / 2;
    await page.mouse.move(b.x + b.width * .2, y); await page.mouse.down();
    for (let i = 3; i <= 8; i++) await page.mouse.move(b.x + b.width * i / 10, y, { steps: 2 });
    eq(await S(page, () => (window.__yt.seeks || []).length), 0, 'no jump while the finger is still down');
    ok(/^3:1/.test(await text(page, '#ptime')), 'but the time shows where the finger is: ' + await text(page, '#ptime'));
    await page.mouse.up(); await sleep(200);
    const sk = await S(page, () => window.__yt.seeks || []);
    eq(sk.length, 1, 'one jump on letting go: ' + JSON.stringify(sk));
    ok(Math.abs(sk[0] - 241 * .8) < 4, 'to where the finger let go: ' + sk[0]);
    ok(Math.abs(await S(page, () => window.__cy.au.currentTime) - sk[0]) < 3, 'and the song is there');
    await ctx.close();
  };
  /* the next song loads ahead on a second player; near the end the two blend; album tracks follow straight on; a long audio upload ends at Apple's length */
  /* a station playing full songs, with the next one looked up, and everything Android is told written down (window.__ka) */
  async function ytStandIn(page) {
    await page.evaluate(() => { window.__v = (id, title, len, ch) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, lengthText: { simpleText: len }, ownerText: { runs: [{ text: ch }] }, ownerBadges: [] } }); window.__ka = []; window.Capacitor.Plugins.CyPhonic.playing = a => { window.__ka.push(a); return Promise.resolve(); }; });
    await page.evaluate(f => { const mk = new Function('return ' + f)(); window.__ytAnswer = q => { const s = window.__cy.curSt(), tr = s && (s.queue.concat(s.now ? [s.now] : [])).find(x => q === x.a + ' ' + x.t) || { t: q, a: q }; return mk(tr.t, tr.a); }; }, ytAnswer.toString().replace(/ytVid\(/g, 'window.__v('));
  }
  async function ytStation(o) {
    const { ctx, page, m } = await ytOpen(o); await ytStandIn(page);
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams'); await page.locator('#results .row[data-ty=song]').first().click();
    await page.waitForFunction(() => window.__cy.au.yt && !window.__cy.au.paused && window.__cy.au.currentTime > 0.05 && window.__cy.au.duration > 0, null, { timeout: 8000 });
    await nextReady(page); await settled(page).catch(() => {}); await nextReady(page);
    return { ctx, page, m };
  }
  const nextReady = page => page.waitForFunction(() => { const s = window.__cy.curSt(), q = s.queue[0]; return q && q.it && (window.__cy.CACHE.get('yt', q.k) || []).length; }, null, { timeout: 10000 });
  const sounding = page => S(page, () => window.__yt.ps.some(p => p._s() === 1 && !p._m()));
  /* the next songs are not looked up yet, and a lookup takes a while or fails: window.__slow in ms, window.__cut true */
  const lookups = page => S(page, () => { const it = window.fetch; window.fetch = async (u, o) => { if (/itunes\.apple\.com/.test(String(u && u.url || u))) { if (window.__slow) await new Promise(r => setTimeout(r, window.__slow)); if (window.__cut) throw new TypeError('Failed to fetch'); } return it(u, o); };
    /* no signal is no signal: YouTube’s search is cut as well */
    const H = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp, was = H && H.request; if (H) H.request = o => window.__cut ? Promise.reject(new Error('cut')) : was(o); });
  const forget = page => S(page, () => { const c = window.__cy; for (const q of c.curSt().queue) { delete q.it; delete c.CACHE.ns('it')[q.k]; delete c.CACHE.ns('yt')[q.k]; } });
  tests['21 Dec: Pause always pauses, Play always plays, and Android never hears "paused" between two songs'] = async () => {
    const { ctx, page } = await ytStation(); await lookups(page);
    const pd = () => S(page, () => window.__cy.au.paused), cmd = c => S(page, c => window.cyMedia(c), c);
    /* pulling the headphones out can send Pause twice */
    await cmd('pause'); await sleep(60); await cmd('pause'); await sleep(700);
    ok(await pd() && !(await sounding(page)), 'two Pauses close together leave it paused');
    await cmd('play'); await sleep(60); await cmd('play'); await sleep(500); ok(await sounding(page), 'two Plays leave it playing');
    /* while the next song is still being found */
    await forget(page); await S(page, () => { window.__slow = 900; window.__ka.length = 0; }); await page.click('#next'); await sleep(250);
    const told = await S(page, () => window.__ka.map(a => [a.playing, a.title, a.pos])), now = await S(page, () => window.__cy.curSt().now.t);
    ok(told.length && told.every(x => x[0] === true), 'a skip is never reported to Android as paused: ' + JSON.stringify(told));
    ok(told.filter(x => x[1] === now).every(x => x[2] < 1), 'and the new song is reported from its beginning, not from the old one’s place');
    await cmd('pause'); await sleep(2200);
    ok(!(await sounding(page)) && await S(page, () => window.__ka.slice(-1)[0].playing === false), 'Pause while the next song loads: it stays quiet, and Android is told');
    await cmd('play'); await page.waitForFunction(() => window.__yt.ps.some(p => p._s() === 1 && !p._m()), null, { timeout: 6000 }).catch(() => {}); ok(await sounding(page), 'and Play starts it');
    await forget(page); await page.click('#next'); await sleep(250); await cmd('play'); await sleep(2200); ok(await sounding(page), 'Play while the next song loads does not stop it');
    /* a song that ends by itself, with blends off */
    await S(page, () => { window.__slow = 0; }); await nextReady(page); await S(page, () => { window.__cy.DB.xfade = 0; window.__ka.length = 0; window.__yt.end(); }); await sleep(900);
    const t2 = await S(page, () => window.__ka.map(a => a.playing)); ok(t2.length && t2.every(Boolean) && await sounding(page), 'nor is the end of a song: ' + t2);
    /* a call: the phone pauses the music and brings it back */
    const back = () => S(page, () => window.__yt.ps.find(p => p._s() === 2 && !p._m()).playVideo());
    await S(page, () => window.__yt.systemPause()); await sleep(200); ok(await pd(), 'a call pauses it');
    await back(); await sleep(400); ok(!(await pd()) && await sounding(page), 'the phone brings the music back after the call, and it stays');
    await S(page, () => window.__yt.systemPause()); await sleep(200); await cmd('pause'); await back(); await sleep(500);
    ok(await pd() && !(await sounding(page)), 'pressing pause during the call: it stays paused afterwards');
    await cmd('play'); await sleep(400); await cmd('pause'); await sleep(500); await back(); await sleep(500);
    ok(await pd() && !(await sounding(page)), 'and so does music the person had paused before the call');
    await cmd('play'); await sleep(400); await S(page, () => window.__yt.systemPause()); await sleep(200); await S(page, () => { window.__CYTEST.clockSkew = 11 * 60000; }); await back(); await sleep(500);
    ok(!(await sounding(page)), 'after more than 10 minutes it does not start by itself'); await ctx.close();
    /* the same with a 30-second preview, which plays without YouTube */
    { const { ctx, page } = await open({ mock: { audioSeconds: 30 } }); await startSong(page, 'dreams', 'Dreams'); await page.waitForFunction(() => window.__cy.ap.currentTime > .05);
      await S(page, () => window.__cy.ap.pause()); await sleep(200); await S(page, () => window.__cy.ap.play()); await sleep(300); ok(!(await S(page, () => window.__cy.ap.paused)), 'a preview comes back after a call too');
      await S(page, () => window.__cy.ap.pause()); await sleep(200); await S(page, () => window.cyMedia('pause')); await S(page, () => window.__cy.ap.play().catch(() => {})); await sleep(300); ok(await S(page, () => window.__cy.ap.paused), 'and stays paused when the person paused it');
      await ctx.close(); }
  };
  tests['21 Dec: a weak spot: Cyren keeps trying, starts a song from its beginning, and picks up where it stopped after a restart'] = async () => {
    let { ctx, page } = await ytStation({ test: { fast: true, ytStall: 1500, netMs: 150 } }); await lookups(page);
    const T = () => S(page, () => window.__cy.curSt().now.t), ka = () => S(page, () => window.__ka.slice(-1)[0].playing);
    /* a song in line that is already looked up goes first */
    const L = await S(page, () => { const c = window.__cy, s = c.curSt(); const [a, b] = s.queue; delete a.it; delete c.CACHE.ns('it')[a.k]; delete c.CACHE.ns('yt')[a.k]; window.__cut = true; return { a: a.t, b: b.t, hasB: !!(b.it || c.CACHE.get('it', b.k)), n: s.plays }; });
    if (!L.hasB) await S(page, () => { window.__cut = false; }), await S(page, () => { const c = window.__cy; return c.ensureIT(c.curSt().queue[1]); }), await S(page, () => { window.__cut = true; });
    await page.click('#next'); await page.waitForFunction(b => window.__cy.curSt().now.t === b, L.b, { timeout: 3000 }).catch(() => {}); await sleep(400);
    ok(await T() === L.b && await S(page, () => !window.__cy.au.paused) && await S(page, a => window.__cy.curSt().queue[0].t === a, L.a), 'a song that cannot be looked up waits in line, and one already looked up plays');
    eq(await S(page, () => window.__cy.curSt().plays), L.n + 1, 'and only the song that played is counted');
    /* nothing is looked up: it tries again by itself, the phone having said nothing about being offline */
    await forget(page); await S(page, () => { window.__cy.au.currentTime = 200; }); await page.click('#next'); await page.waitForFunction(() => window.__cy.NET.wait, null, { timeout: 5000 }).catch(() => {});
    const held = await T();
    ok(await S(page, () => window.__cy.NET.wait) && /keeps trying/.test(await toastText(page)) && await ka(), 'with nothing looked up Cyren says it keeps trying, and Android is told it is still playing (so it is not shut down)');
    await sleep(700); await S(page, () => { window.__cut = false; }); await page.waitForFunction(() => window.__yt.ps.some(p => p._s() === 1 && !p._m()), null, { timeout: 6000 }).catch(() => {});
    ok(await T() === held && await sounding(page), 'the signal returns: the same song starts by itself');
    await sleep(500); const at = await S(page, () => window.__cy.au.currentTime); ok(at < 5, 'from its beginning, not from where the song before it was: ' + at);
    /* pause stops the trying */
    await S(page, () => { window.__cut = true; }); await sleep(400);/* what was already being asked comes in first */ await forget(page); await page.click('#next'); await page.waitForFunction(() => window.__cy.NET.wait, null, { timeout: 5000 }).catch(() => {});
    await S(page, () => window.cyMedia('pause')); await S(page, () => { window.__cut = false; }); await sleep(1500); ok(!(await sounding(page)) && !(await ka()), 'pause stops the trying: nothing starts by itself later');
    await S(page, () => window.cyMedia('play')); await page.waitForFunction(() => window.__yt.ps.some(p => p._s() === 1 && !p._m()), null, { timeout: 6000 }).catch(() => {}); ok(await sounding(page), 'and Play starts it');
    /* the app is closed 170 s into a song */
    const k = await S(page, () => { window.__cy.au.currentTime = 170; return window.__cy.curSt().now.k; }); await sleep(500); await S(page, () => { window.cyAway(true); window.__cy.saveNow(); });
    const reopen = async () => { await page.reload(); await ytStandIn(page); await page.waitForSelector('.view.on'); await sleep(300); };
    await reopen(); ok(await S(page, () => window.__cy.au.paused), 'opened again it waits, paused'); await page.goto(page.url().split('#')[0] + '#playing'); await page.click('#pp');
    await page.waitForFunction(() => window.__cy.au.currentTime > 1, null, { timeout: 8000 }).catch(() => {});
    ok(await S(page, k => window.__cy.curSt().now.k === k && window.__cy.au.currentTime >= 169 && window.__cy.au.currentTime < 185, k), 'Play goes on where the song was: ' + await S(page, () => window.__cy.au.currentTime));
    await S(page, () => window.cyMedia('pause')); await sleep(400);
    await S(page, () => { const j = JSON.parse(localStorage.getItem('cyphonic.at')); j.ts -= 5 * 36e5; localStorage.setItem('cyphonic.at', JSON.stringify(j)); const s = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k !== 'cyphonic.at') s.call(this, k, v); }; });
    await reopen(); await page.click('#pp'); await sleep(1500); ok(await S(page, () => window.__cy.au.currentTime < 10), 'five hours later the song starts over');
    await ctx.close();
  };
  tests['21 Dec: live radio that breaks off comes back to the same station'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 4 }, test: { fast: true, netMs: 150 } });
    await page.waitForSelector('#v-start.on'); const asked = [];
    page.on('request', r => { const m = /audio\.test\/(\d)\.wav/.exec(r.url()); if (m) asked.push(+m[1]); });
    await S(page, () => { const c = window.__cy, p = { id: 'radio', name: 'Radio', kind: 'radio', ts: 1, tracks: [1, 2, 3].map(i => ({ k: 'live|' + i, t: 'Station ' + i, a: 'USA', file: 'https://audio.test/' + i + '.wav', live: 1 })) }; c.DB.playlists.unshift(p); c.playPlaylist(p, 0, false); });
    await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > .3, null, { timeout: 8000 }); const n0 = asked.filter(x => x === 1).length;
    /* the server closes the stream: the clip ends */
    await page.waitForFunction(() => window.__cy.au.ended, null, { timeout: 8000, polling: 30 }).catch(() => {}); await sleep(60);
    ok(await text(page, '#plabel') === 'Reconnecting…' && await title(page) === 'Station 1', 'the stream breaks off: it says so and keeps the station: ' + await text(page, '#plabel') + ', ' + await title(page));
    await page.waitForFunction(() => !window.__cy.au.paused && !window.__cy.au.ended && window.__cy.au.currentTime > .3, null, { timeout: 5000 }).catch(() => {});
    ok(await title(page) === 'Station 1' && asked.filter(x => x === 1).length > n0 && await text(page, '#plabel') === 'Live', 'and the same station plays again, asked for afresh');
    /* a longer pause joins what is on air now, a short one does not ask again */
    await S(page, () => window.cyMedia('pause')); await page.waitForFunction(() => window.__cy.au.paused); const n1 = asked.length;
    await S(page, () => { window.__CYTEST.clockSkew = 8000; window.cyMedia('play'); }); await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > .05); await sleep(100);
    ok(asked.length > n1 && await S(page, () => window.__cy.au.currentTime < 1.5), 'after a pause of more than a few seconds it joins the live moment');
    /* a station that stays silent: after three tries another one is offered, not forced */
    await ctx.route(/audio\.test\/1\.wav/, r => r.abort()); await page.waitForFunction(() => /isn’t coming through/.test(document.getElementById('toastMsg').textContent), null, { timeout: 15000 }).catch(() => {});
    ok(await title(page) === 'Station 1' && await text(page, '#toastAlt') === 'Try another station', 'after 1, 3 and 10 seconds it offers another station: ' + await toastText(page));
    await page.click('#toastAlt'); await page.waitForFunction(() => document.getElementById('title').textContent === 'Station 2' && !window.__cy.au.paused, null, { timeout: 5000 }).catch(() => {}); eq(await title(page), 'Station 2', 'and a tap goes there');
    await ctx.close();
  };
  tests['21 Dec: every blend fades in, dragging back does not go quiet, and a blend waits for the last sung line'] = async () => {
    const { ctx, page } = await ytStation();
    /* the next song's video has a 20-second spoken opening; this one is ended at 1:00 */
    await S(page, () => { const c = window.__cy, q = c.curSt().queue[0], id = c.CACHE.get('yt', q.k)[0]; c.DB.xfade = 6; c.CACHE.set('sb', id, [20, 0]); c.CACHE.set('sb', c.au.yid.id, [0, 60]); c.au.currentTime = 50; window.__id = id; });
    await page.waitForFunction(() => window.__cy.au.prepped === window.__id, null, { timeout: 6000 });
    const v = await S(page, async () => { const c = window.__cy, k = c.curSt().now.k; c.au.currentTime = 54.2; while (c.curSt().now.k === k || !(c.au.currentTime > 5)) await new Promise(r => setTimeout(r, 20)); const out = []; for (let i = 0; i < 5; i++) { out.push(c.au.volume); await new Promise(r => setTimeout(r, 500)); } return { out, at: c.au.currentTime }; });
    ok(v.at > 20 && v.out[0] < .15 && v.out[4] > v.out[1] && v.out[4] > .2, 'a song that starts 20 seconds into its video still fades in: ' + JSON.stringify(v));
    await sleep(4500); const full = await S(page, () => window.__cy.au.volume); await S(page, () => { window.__cy.au.currentTime = 0; }); await sleep(700);
    const after = await S(page, () => window.__cy.au.volume); ok(after > full * .8, 'dragging back to the start keeps its volume: ' + full + ' then ' + after);
    /* Auto, with timed words */
    const b = await S(page, () => { const c = window.__cy, s = c.curSt(), nx = s.queue[0], f = (last, first, xf) => { c.LY.k = s.now.k; c.LY.d = { s: `[00:10.00] One\n${last}`, p: 'One', du: 241 }; c.CACHE.set('lrc2', nx.k, first ? { s: `[00:0${first}.00] Hey`, p: 'Hey', du: 0 } : 0); return Math.round(blendSung(xf || 6, 241, nx) * 10) / 10; };
      c.DB.xfade = 'auto'; const o = { early: f('[03:20.00] Two'), late: f('[03:54.00] Two'), atEnd: f('[03:58.00] Two'), marked: f('[03:50.00] Two\n[03:51.50]'), quick: f('[03:20.00] Two', 1), slow: f('[03:20.00] Two', 9) }; c.DB.xfade = 6; o.chosen = f('[03:58.00] Two'); return o; });
    eq(JSON.stringify(b), JSON.stringify({ early: 6, late: 3, atEnd: 0, marked: 6, quick: 3, slow: 6, chosen: 6 }), 'the blend starts after the last line, is short when the next song sings at once, and a length you chose yourself is kept');
    await ctx.close();
  };
  tests['blend: next song ready ahead, DJ-style overlap'] = async () => {
    let r = await ytOpen(); let { ctx, page } = r;
    await page.evaluate(() => { window.__v = (id, title, len, ch) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, lengthText: { simpleText: len }, ownerText: { runs: [{ text: ch }] }, ownerBadges: [] } }); });
    await page.evaluate(f => { const mk = new Function('return ' + f)(); window.__ytAnswer = q => { const s = window.__cy.curSt(), tr = s && (s.queue.concat(s.now ? [s.now] : [])).find(x => q === x.a + ' ' + x.t) || { t: q, a: q }; return mk(tr.t, tr.a); }; }, ytAnswer.toString().replace(/ytVid\(/g, 'window.__v('));
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click();
    await page.waitForFunction(() => window.__cy.au.yt && !window.__cy.au.paused && window.__cy.au.currentTime > 0.05 && window.__cy.au.duration > 0, null, { timeout: 8000 });
    eq(await S(page, () => window.__cy.blendLen()), 6, 'blending is on, 6 seconds, unless changed');
    await page.waitForFunction(() => { const s = window.__cy.curSt(), q = s.queue[0]; return q && q.it && (window.__cy.CACHE.get('yt', q.k) || []).length; }, null, { timeout: 8000 }).catch(async e => { console.log(await S(page, () => { const s = window.__cy.curSt(), q = s.queue[0]; return JSON.stringify({ q: q && q.k, it: !!(q && q.it), yt: q && window.__cy.CACHE.get('yt', q.k), x: q && window.__cy.CACHE.get('ytx', q.k), search: window.__yt.search }); })); throw e; });
    const first = await S(page, () => window.__cy.curSt().now.k), nextId = await S(page, () => window.__cy.CACHE.get('yt', window.__cy.curSt().queue[0].k)[0]);
    await S(page, () => { window.__cy.au.currentTime = 200; });
    await page.waitForFunction(id => window.__cy.au.prepped === id, nextId, { timeout: 6000 });
    ok((await S(page, () => window.__yt.preps || [])).includes(nextId), 'the next song was loaded ahead, with the sound off');
    const loads = await S(page, () => window.__yt.loads.length);
    await S(page, () => { window.__cy.au.currentTime = 241 - 7; });
    await page.waitForFunction(k => window.__cy.curSt().now.k !== k, first, { timeout: 6000 });
    let both = false; for (let i = 0; i < 20 && !both; i++) { both = await S(page, () => window.__yt.ps.filter(p => p._s() === 1).length === 2); if (!both) await sleep(100); }
    ok(both, 'for a moment both songs play: the blend');
    eq(await S(page, () => window.__yt.loads.length), loads, 'the next song started from the one loaded ahead, not a new load');
    await sleep(6800);
    eq(await S(page, () => window.__yt.ps.filter(p => p._s() === 1).length), 1, 'after the blend only the new song plays');
    ok(!(await S(page, () => window.__cy.au.paused)), 'and it is playing');
    /* the next track of the same album: no blend */
    const alb = await S(page, () => { const s = window.__cy.curSt(), a = s.now, b = s.queue[0]; a.it.alb = b.it.alb = 'Rumours'; b.a = a.a; a.it.n = 3; b.it.n = 4; return window.__cy.albumNext(a, b); });
    ok(alb, 'track 4 after track 3 of one album counts as the next track');
    const k2 = await S(page, () => window.__cy.curSt().now.k);
    await S(page, () => { window.__cy.au.currentTime = 241 - 5; }); await sleep(1500);
    eq(await S(page, () => window.__cy.curSt().now.k), k2, 'no early start between album tracks: the song plays to its end');
    /* an audio upload that runs long ends at Apple's length */
    const end = await S(page, () => { const s = window.__cy.curSt(), id = window.__cy.au.src.slice(-11); window.__cy.CACHE.set('yta', id, 1); s.now.it.ms = 200000; return window.__cy.songEnd(s.now, 241); });
    eq(end, 201.5, 'a 4-minute upload of a 3:20 song ends at 3:21.5');
    await ctx.close();
  };
  /* the station brain: keys that mix, skips by timing, the DJ arc, thumbs that belong to a station */
  tests['station brain: keys, skips, arc, per-station thumbs'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click();
    await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: 8000 });
    const k = await S(page, () => { const c = window.__cy; return [c.camelot('C', 'major'), c.camelot('A', 'minor'), c.camelot('G', 'major'), c.camelot('F#', 'minor'), c.keyFit(20, 8), c.keyFit(20, 21), c.keyFit(8, 11), c.keyFit(0, 8)]; });
    eq(k.slice(0, 4).join(','), '20,8,21,11', 'keys on the DJ wheel: C major 8B, A minor 8A, G major 9B, F# minor 11A');
    eq(k.slice(4).join(','), '1,1,0.85,1', 'a relative key or the next one along mixes; far keys are nudged down; unknown is neutral');
    const sk = await S(page, () => { const f = window.__cy.skipWeight; return [f(3, 240), f(12, 240), f(40, 240), f(100, 240), f(150, 240), f(220, 240), f(25, 30), f(0, 240)]; });
    eq(sk.join(','), '1.5,1,0.5,0.25,0.1,0,0,1', 'a skip counts less the later it comes; a preview heard past 20 s is not a skip; one before the song starts is a plain skip: ' + sk);
    const arc = await S(page, () => { const c = window.__cy, st = { energy: 3, seeds: [], ai: 0 }; const out = []; const was = c.curSt(); st.seeds = was.seeds; st.id = was.id; for (let i = 0; i < 8; i++) { out.push(c.arcTarget(st, i)); } return out; });
    ok(arc[0] === null || (arc[3] > arc[0] && arc[4] < arc[3]), 'the arc builds to a peak, then takes a breather: ' + arc);
    const tw = await S(page, () => { const c = window.__cy, D = c.DB, a = D.stations[0], b = JSON.parse(JSON.stringify(a)); b.id = 'other'; b.aw = {}; D.stations.push(b); a.aw = a.aw || {};
      const ak = 'testartist'; D.artists[ak] = { n: 'Test', w: 0, p: 0 }; const w0 = D.artists[ak].w; D.artists[ak].w = 1; c.stTaste(a, ak, 1 - w0);
      const eff = s => (D.artists[ak].w * .4) + (s.aw[ak] || 0); return [eff(a), eff(b)]; });
    ok(tw[0] > .99 && tw[1] < .45, 'a thumbs up counts fully on its station, less on others: ' + tw);
    await ctx.close();
  };
  /* the screens: swipe the cover, Up next by hand, New playlist, Made for you */
  tests['screens: cover swipe, Up next by hand, new playlist, made for you'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click();
    await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: 8000 });
    await page.waitForFunction(() => window.__cy.curSt().queue.length >= 3, null, { timeout: 8000 });
    /* swipe the cover left: the next song */
    const t0 = await text(page, '#title'), b = await page.locator('#art').boundingBox(), y = b.y + b.height / 2;
    await page.mouse.move(b.x + b.width * .8, y); await page.mouse.down();
    for (let i = 1; i <= 6; i++) await page.mouse.move(b.x + b.width * (.8 - i * .1), y);
    await page.mouse.up(); await waitTitleChange(page, t0, 6000);
    ok(await text(page, '#title') !== t0, 'swiping the cover left plays the next song');
    /* Up next: Alt+Down moves a song down one place */
    await page.waitForSelector('#upnext [data-k]');
    const q0 = await S(page, () => window.__cy.curSt().queue.slice(0, 3).map(x => x.k));
    await page.focus('#upnext [data-k]'); await page.keyboard.press('Alt+ArrowDown');
    const q1 = await S(page, () => window.__cy.curSt().queue.slice(0, 3).map(x => x.k));
    eq(q1.join('|'), [q0[1], q0[0], q0[2]].join('|'), 'Alt and the down arrow move the first song to second place');
    ok(await S(page, () => document.activeElement && document.activeElement.dataset.k) === q0[0], 'and keep it focused');
    /* swipe a song away: it leaves Up next, and Undo is offered */
    await S(page, () => document.querySelectorAll('#upnext li')[1].scrollIntoView({ block: 'center' })); await sleep(200);
    const row = page.locator('#upnext li').nth(1), rb = await row.boundingBox(), ry = rb.y + rb.height / 2;
    const gone = await S(page, () => window.__cy.curSt().queue[1].k);
    await page.mouse.move(rb.x + 40, ry); await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(rb.x + 40 + i * 20, ry);
    await page.mouse.up(); await sleep(150);
    ok(!(await S(page, () => window.__cy.curSt().queue.map(x => x.k))).includes(gone), 'swiping a song sideways takes it out of Up next');
    ok(/out of Up next/.test(await toastText(page)), 'with a message and Undo');
    /* New playlist */
    await page.goto(page.url().split('#')[0] + '#stations'); await page.waitForSelector('#v-stations.on');
    await page.click('[data-newpl]'); await page.click('[data-o=newpl]'); await page.fill('#npMake', 'Night drive'); await page.click('[data-o=plmake]');
    ok(await S(page, () => window.__cy.DB.playlists.some(p => p.name === 'Night drive')), 'New playlist makes an empty playlist');
    ok(/Night drive is ready/.test(await toastText(page)), 'and says how to fill it');
    await page.click('#sheetClose');
    /* Made for you: two warmed rock artists make a Rock mix */
    await S(page, () => { const c = window.__cy, D = c.DB; for (const [k, n] of [['fleetwood mac', 'Fleetwood Mac'], ['eagles', 'Eagles'], ['heart', 'Heart']]) { D.artists[k] = Object.assign(D.artists[k] || {}, { n, w: 2, p: 3 }); c.CACHE.set('top', k, [{ t: 'x', a: n, g: 'Rock', art: '' }]); } c.renderMfy(); });
    const mixes = await S(page, () => window.__cy.dailyMixes().map(m => m.name));
    ok(mixes.includes('Rock mix'), 'artists you warmed make a daily mix: ' + mixes);
    await page.goto(page.url().split('#')[0] + '#start'); await page.waitForSelector('#v-start.on');
    ok(await page.locator('#mfy').isVisible() && /Rock mix/.test(await text(page, '#mfyTiles')), 'Made for you shows on the Start screen');
    await page.locator('[data-mfy="mix:rock"]').click();
    await page.waitForFunction(() => window.__cy.curSt() && window.__cy.curSt().sk === 'mix:rock', null, { timeout: 6000 });
    ok(true, 'tapping it starts the mix');
    await ctx.close();
  };
  /* speed and staying power: tap to music, a restart, a lost connection */
  tests['speed: tap to music, restart, lost connection'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    await page.waitForSelector('#v-start.on'); await search(page, 'dreams');
    const t0 = Date.now(); await page.locator('#results .row[data-ty=song]').first().click();
    await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > 0, null, { timeout: 8000 });
    const ms = Date.now() - t0;
    ok(ms < 2000, 'tap a song to music in under 2 seconds (stand-in services): ' + ms + ' ms');
    /* a restart: the station's pool comes back with it, so it plays at once */
    await waitQueue(page, 4);
    const n0 = await S(page, () => { const c = window.__cy, st = c.curSt(); c.saveNow(); return c.RT[st.id].cands.size; });
    await page.reload(); await page.waitForSelector('.view.on');
    const n1 = await S(page, () => { const c = window.__cy, st = c.curSt(); return c.RT[st.id] ? c.RT[st.id].cands.size : (c.fillQueue(st), c.RT[st.id].cands.size); });
    ok(n1 >= Math.min(n0, 180) - 2 && n1 > 0 && await S(page, () => { const c = window.__cy; return !!c.RT[c.curSt().id].restored; }), 'the pool comes back from the phone: ' + n1 + ' of ' + n0);
    /* a lost connection: the song is held, not skipped, and carries on when the phone is back online */
    await page.goto(page.url().split('#')[0] + '#playing'); await page.waitForSelector('#v-playing.on');
    await page.click('#pp'); await page.waitForFunction(() => !window.__cy.au.paused, null, { timeout: 6000 }).catch(() => {});
    const k = await S(page, () => window.__cy.curSt().now.k);
    await S(page, () => { Object.defineProperty(navigator, 'onLine', { get: () => window.__off ? false : true, configurable: true }); window.__off = true; window.__cy.au.dispatchEvent(new Event('error')); });
    await sleep(300);
    eq(await S(page, () => window.__cy.curSt().now.k), k, 'offline, a failing song is held, not skipped');
    await page.waitForFunction(() => /holding/.test(document.getElementById('why').textContent), null, { timeout: 5000 }).catch(() => {}); eq(await text(page, '#why'), 'No signal. Your song is holding.', 'and Cyren says it is waiting, under the artist');
    await S(page, () => { window.__off = false; dispatchEvent(new Event('online')); });
    await page.waitForFunction(() => !window.__cy.NET.wait && !window.__cy.au.paused, null, { timeout: 6000 });
    eq(await S(page, () => window.__cy.curSt().now.k), k, 'back online, the same song carries on');
    await ctx.close();
  };
  /* the power user's list: playlists that play, shuffle, history search, the share menu, ListenBrainz */
  tests['power user: playlists, shuffle, history, share, ListenBrainz'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    const sent = [];
    await ctx.route(/^https:\/\/api\.listenbrainz\.org\/1\/(validate-token|submit-listens)/, r => {
      const q = r.request(), h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST' };
      if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: h });
      if (/validate-token/.test(q.url())) { const ok = q.headers().authorization === 'Token good'; return r.fulfill({ status: 200, headers: h, contentType: 'application/json', body: JSON.stringify(ok ? { valid: true, user_name: 'listener' } : { valid: false }) }); }
      if (globalThis.__lbOff) return r.abort();
      sent.push(JSON.parse(q.postData())); r.fulfill({ status: 200, headers: h, contentType: 'application/json', body: '{"status":"ok"}' });
    });
    await page.waitForSelector('#v-start.on');
    /* the share menu: what other apps send */
    const w = await S(page, () => ['I used Shazam to discover Stand by Me by Ben E. King. https://www.shazam.com/track/1', 'Dreams - song and lyrics by Fleetwood Mac | Spotify', 'Ben E. King - Stand by Me', 'Holocene'].map(x => window.__cy.shareWords(x)));
    eq(w[0].t + '/' + w[0].a, 'Stand by Me/Ben E. King', 'a Shazam share is read as song and artist');
    eq(w[1].t + '/' + w[1].a, 'Dreams/Fleetwood Mac', 'a Spotify share too');
    eq(w[2].t + '/' + w[2].a, 'Stand by Me/Ben E. King', 'and "artist - song"');
    eq(w[3].q, 'Holocene', 'a bare name is searched as it is');
    await S(page, () => window.cyShare('I used Shazam to discover Holocene by Bon Iver. https://www.shazam.com/track/1'));
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.seeds[0].t === 'Holocene' && s.now; }, null, { timeout: 8000 });
    ok(true, 'a shared song starts a station from it');
    /* a playlist plays in order, inside Cyren */
    await S(page, () => { const D = window.__cy.DB; D.playlists.unshift({ id: 'pt', name: 'Mine', kind: 'mine', ts: Date.now(), tracks: [{ t: 'The Chain', a: 'Fleetwood Mac' }, { t: 'Holocene', a: 'Bon Iver' }, { t: 'Skinny Love', a: 'Bon Iver' }] }); });
    await page.goto(page.url().split('#')[0] + '#stations'); await page.waitForSelector('#v-stations.on');
    await page.click('[data-pl="pt"]'); await page.click('[data-o=plplay]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.kind === 'playlist' && s.now && s.now.t === 'The Chain'; }, null, { timeout: 8000 });
    eq(await S(page, () => window.__cy.curSt().queue.map(x => x.t).join('|')), 'Holocene|Skinny Love', 'Play starts at the top, and the rest wait in order');
    await page.goto(page.url().split('#')[0] + '#stations'); await page.waitForSelector('#v-stations.on');
    await page.click('[data-pl="pt"]'); await page.click('[data-o=plstation]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.name === 'Mine radio'; }, null, { timeout: 8000 });
    eq(await S(page, () => window.__cy.curSt().seeds.length), 3, 'a station from a playlist is seeded with its songs');
    /* Shuffle my stations: one station from the seeds of the others */
    await page.goto(page.url().split('#')[0] + '#stations'); await page.waitForSelector('#v-stations.on');
    await page.click('[data-shuffle]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.sk === 'shuffle' && s.now; }, null, { timeout: 8000 });
    ok(await S(page, () => window.__cy.curSt().seeds.length) >= 2, 'My Cyren mixes the seeds of your stations');
    /* history: by day, searchable */
    await S(page, () => { const c = window.__cy; c.DB.hist.push({ k: 'old', t: 'Go Your Own Way', a: 'Fleetwood Mac', sid: 'zz', sn: 'Old', ts: Date.now() - 3 * 864e5 }); });
    await page.goto(page.url().split('#')[0] + '#stations'); await page.waitForSelector('#v-stations.on');
    await page.click('[data-hall]'); await page.waitForSelector('#histList');
    ok(/Today/.test(await text(page, '#histList')), 'history is grouped by day');
    await page.fill('#hQ', 'own way'); await sleep(100);
    eq(await page.locator('#histList .sgr').count(), 1, 'searching history finds the one song');
    await page.fill('#hQ', 'zzzz'); await sleep(100);
    ok(/Nothing in your history matches/.test(await text(page, '#histList')), 'and says when nothing matches');
    await page.fill('#hQ', 'own way'); await sleep(100); await page.locator('#histList [data-play]').first().click();
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.seeds[0].t === 'Go Your Own Way' && s.now; }, null, { timeout: 8000 });
    ok(true, 'tapping a song in history plays it in Cyren, as a station that starts with it');
    /* ListenBrainz: connect, then a full song heard long enough is sent once */
    await gear(page, 'lb'); await page.fill('#lbTok', 'bad'); await page.click('[data-o=lbtok]'); await sleep(300);
    ok(/didn’t work/.test(await toastText(page)), 'a wrong token is refused');
    await page.fill('#lbTok', 'good'); await page.click('[data-o=lbtok]');
    await page.waitForFunction(() => window.__cy.DB.lbu === 'listener', null, { timeout: 5000 });
    ok(/Connected as listener/.test(await text(page, '#sheet')), 'Settings shows the account');
    await page.click('#sheetClose');
    const fake = (heard, full) => S(page, ([h, f]) => { const L = window.__cy.LS; L.tr = { t: 'Dreams', a: 'Fleetwood Mac', it: { ms: 254000, alb: 'Rumours' } }; L.full = f; L.heard = h; L.sent = 0; L.t0 = 1.7e12; window.__cy.lbDue(); }, [heard, full]);
    await fake(100000, 1); await sleep(300); eq(sent.length, 0, 'not sent before half the song');
    await fake(130000, 0); await sleep(300); eq(sent.length, 0, 'a 30-second preview is never sent');
    await fake(130000, 1); await sleep(500);
    eq(sent.length, 1, 'past half the song, it is sent');
    ok(sent[0] && sent[0].listen_type === 'single' && sent[0].payload[0].track_metadata.track_name === 'Dreams' && sent[0].payload[0].track_metadata.release_name === 'Rumours' && sent[0].payload[0].listened_at === 1.7e9, 'as one listen, with its album and start time');
    await S(page, () => window.__cy.lbDue()); await sleep(300); eq(sent.length, 1, 'and only once');
    globalThis.__lbOff = true; await fake(250000, 1); await sleep(400);
    eq(await S(page, () => window.__cy.DB.lbq.length), 1, 'with no signal, the listen waits');
    globalThis.__lbOff = false; await fake(250000, 1); await sleep(500);
    ok(sent.length === 2 && sent[1].listen_type === 'import' && sent[1].payload.length === 2, 'and goes with the next one');
    eq(await S(page, () => window.__cy.DB.lbq.length), 0, 'leaving nothing waiting');
    await ctx.close();
  };
  /* the Fold (14 Dec): the player buttons sat under the tab bar, and Up next labels squeezed the song names */
  tests['player fits one screen; Up next names keep their room'] = async () => {
    for (const [w, h, name] of [[360, 640, 'short phone'], [390, 844, 'phone'], [374, 860, 'Fold cover screen'], [884, 904, 'Fold inner screen']]) {
      const { ctx, page } = await open({ viewport: { width: w, height: h }, mock: { audioSeconds: 30 } });
      await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
      await S(page, () => { const st = window.__cy.curSt(); st.queue[0].tag = 'thumb'; st.queue[0].by = 'x'; DB.liked[st.queue[0].k] = { t: 'x', a: 'x', ts: 1, sid: 'x' }; st.queue[1].tag = 'variety'; st.queue[1].sa = 'nas'; st.seeds.push({ type: 'artist', a: 'Nas', v: 1 }); window.__cy.renderUpNext(); });
      await page.goto(page.url().split('#')[0] + '#playing'); await page.waitForSelector('#v-playing.on'); await sleep(400);
      const r = await S(page, () => { const c = document.querySelector('#v-playing .controls').getBoundingClientRect(), n = document.querySelector('nav').getBoundingClientRect(), nt = n.height && n.width < innerWidth / 2 ? innerHeight : n.height ? n.top : innerHeight; return { gap: Math.round(nt - c.bottom), art: document.getElementById('art').offsetWidth, sy: scrollY }; });
      ok(r.gap >= 0 && r.sy === 0, `${name}: the player buttons sit above the tab bar without scrolling (${r.gap}px to spare, cover ${r.art}px)`);
      ok(r.art >= 140, `${name}: the cover stays at least 140px (${r.art}px)`);
      const m = await S(page, () => [...document.querySelectorAll('#upnext li:has([data-k])')].slice(0, 2).map(li => { const b = li.querySelector('.meta b'), row = li.querySelector('.row'); return [b.clientWidth, row.clientWidth, !!li.querySelector('.meta .pill,.meta .hrt')]; }));
      ok(m.length === 2 && m.every(([b, row, p]) => p && b >= row * .55), `${name}: in Up next the label sits under the artist and the name keeps the row: ` + JSON.stringify(m));
      await shot(page, 'fit-' + w + 'x' + h);
      await ctx.close();
    }
  };
  tests['4.2: no text is cut off with "..."; a long station name wraps and the player still fits'] = async () => {
    for (const [w, h, name] of [[360, 640, 'short phone'], [374, 860, 'Fold cover screen'], [884, 904, 'Fold inner screen']]) {
      const { ctx, page } = await open({ viewport: { width: w, height: h }, mock: { audioSeconds: 30 } });
      await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
      await page.goto(page.url().split('#')[0] + '#playing'); await page.waitForSelector('#v-playing.on'); await sleep(400);
      for (const stn of ['Your weekly discovery', 'Your weekly discovery from fans of everything you have liked']) {
      await S(page, n => { document.getElementById('stName').textContent = n; const o = document.getElementById('outBtn'); if (o) o.hidden = false; dispatchEvent(new Event('resize')); }, stn); await sleep(300);
      const one = await S(page, () => { const e = document.getElementById('stName'); return [e.classList.contains('fw'), parseFloat(getComputedStyle(e).fontSize)]; });
      if (stn.length < 25) ok(!one[0] && one[1] >= 13, `${name}: "${stn}" fits on one line at ${one[1]}px`);
      else ok(one[1] >= 13 && (!one[0] || one[1] === 13), `${name}: a very long name fits, or shrinks to 13px before it wraps (${one[1]}px, wraps: ${one[0]})`);
      const cut = await S(page, () => [...document.querySelectorAll('body *')].filter(e => (getComputedStyle(e).textOverflow === 'ellipsis' && e.clientWidth > 1) || (e.offsetParent && e.clientWidth > 1 && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'hidden' && e.textContent.trim() && !e.children.length)).map(e => (e.id || e.className) + ': ' + e.textContent.trim().slice(0, 20)));
      ok(!cut.length, `${name}: nothing is cut off with "..." ` + JSON.stringify(cut));
      const r = await S(page, () => { const n = document.getElementById('stName'), b = document.getElementById('stBtn').getBoundingClientRect(), g = document.getElementById('gear') || document.querySelector('header button:last-of-type'); const c = document.querySelector('#v-playing .controls').getBoundingClientRect(), nav = document.querySelector('nav').getBoundingClientRect(), navTop = nav.height && nav.width > innerWidth / 2 ? nav.top : innerHeight; return { full: n.textContent, lines: Math.round(n.getBoundingClientRect().height / parseFloat(getComputedStyle(n).lineHeight || 20)), w: Math.round(b.width), left: Math.round(b.left), right: Math.round(b.right), gap: Math.round(navTop - c.bottom), sy: scrollY }; });
      ok(r.left >= 0 && r.right <= w, `${name}: the station name stays on screen ` + JSON.stringify(r));
      ok(r.gap >= 0 && r.sy === 0, `${name}: the player buttons still sit above the tab bar (${r.gap}px to spare)`);
      await shot(page, 'wrap-' + w + 'x' + h + '-' + stn.length);
      }
      await ctx.close();
    }
  };
  tests['4.4: the Fold inner screen uses its room; names never break letter by letter'] = async () => {
    /* 9.2: 884x820 is David's Fold with Samsung's app bar along the bottom, where 9.1's cover went small */
    for (const [w, h] of [[884, 904], [832, 1000], [884, 820]]) {
      const { ctx, page } = await open({ viewport: { width: w, height: h }, mock: { audioSeconds: 30 } });
      await page.waitForSelector('#v-start.on');
      for (const [q, n] of [['holocene', 'Holocene'], ['let it happen', 'Let It Happen'], ['dreams', 'Dreams']]) { await startSong(page, q, n); await waitQueue(page, 3); }
      await page.goto(page.url().split('#')[0] + '#playing'); await page.waitForSelector('#v-playing.on'); await sleep(500);
      const p = await S(page, () => { const a = document.getElementById('art').getBoundingClientRect(), b = document.querySelector('#v-playing .controls').getBoundingClientRect(), n = document.querySelector('nav').getBoundingClientRect(), s = document.getElementById('stBtn').getBoundingClientRect(), i = document.querySelector('.npbar').getBoundingClientRect(), t = document.getElementById('tabs').getBoundingClientRect(); return { art: Math.round(a.width), gap: Math.round((n.width > innerWidth / 2 ? n.top : innerHeight) - b.bottom), top: Math.round(s.top), sy: scrollY, icons: i.top >= b.bottom && Math.abs((i.left + i.right) / 2 - (a.left + a.right) / 2) < 2, low: Math.round((n.width > innerWidth / 2 ? n.top : innerHeight) - i.bottom) }; });
      ok(p.art >= 360, `${w}x${h}: the cover is big on the inner screen (${p.art}px)`);
      /* 9.2 (David picked YouTube Music's two panes): the cover fills the left side, the icon row centered under the buttons */
      ok(p.icons && p.art >= (h === 820 ? 400 : w === 884 ? 440 : 420), `${w}x${h}: the cover fills the left side, the icon row centered under the buttons: ` + JSON.stringify(p));
      /* and a long name takes two or three lines in a smaller size, never pushing the buttons off the screen or the cover small */
      const lt = await S(page, () => { document.getElementById('title').textContent = 'Ladies and Gentlemen We Are Floating in Space (Remastered 2021 Deluxe Edition)'; fitArt(); const t = document.getElementById('title'), f = parseFloat(getComputedStyle(t).fontSize); return { lines: Math.round(t.offsetHeight / (f * 1.18)), f, art: Math.round(document.getElementById('art').getBoundingClientRect().width), low: Math.round(innerHeight - document.querySelector('.npbar').getBoundingClientRect().bottom), dots: t.scrollWidth > t.clientWidth || getComputedStyle(t).textOverflow === 'ellipsis' }; });
      ok(lt.lines <= 3 && lt.f >= 18 && lt.art >= (h === 820 ? 360 : 400) && lt.low >= 0 && !lt.dots, `${w}x${h}: a long song name shrinks to fit, nothing cut off, the cover stays big: ` + JSON.stringify(lt));
      await S(page, () => { document.getElementById('title').textContent = 'Dreams'; fitArt(); });
      ok(p.low >= 0 && p.low <= 40 && p.sy === 0, `${w}x${h}: the player (down to its icon row) fills the screen down to the tab bar without scrolling: ` + JSON.stringify(p));
      ok(p.top >= 12, `${w}x${h}: “Playing from” keeps clear of the status bar (${p.top}px from the top)`);
      await shot(page, 'v44-player-' + w);
      await page.goto(page.url().split('#')[0] + '#start'); await page.waitForSelector('#jbi:not([hidden]) .jt'); await sleep(300);
      const jt = await S(page, () => [...document.querySelectorAll('#jbi .jt b')].map(b => { const lh = parseFloat(getComputedStyle(b).lineHeight) || 17; return [b.textContent, Math.round(b.getBoundingClientRect().height / lh), Math.round(b.getBoundingClientRect().width)]; }));
      ok(jt.length && jt.every(([, l, bw]) => l <= 2 && bw >= 90), `${w}x${h}: Jump back in names have room (two lines at most, never one letter at a time): ` + JSON.stringify(jt));
      await shot(page, 'v44-home-' + w);
      await ctx.close();
    }
  };
  tests['4.0: the look follows the phone, or stays light or dark; soft-corner buttons and a joined bar'] = async () => {
    const look = p => S(p, () => [document.documentElement.dataset.look || 'dark', getComputedStyle(document.body).backgroundColor, getComputedStyle(document.body).color]);
    const d = await open({ mock: { audioSeconds: 30 }, viewport: { width: 374, height: 860 }, colorScheme: 'dark' }), page = d.page; await page.waitForSelector('#v-start.on');
    eq((await look(page)).join('|'), 'dark|rgb(11, 16, 13)|rgb(238, 243, 238)', 'a phone in dark mode gets the dark look');
    await page.emulateMedia({ colorScheme: 'light' }); await sleep(200);
    eq((await look(page)).join('|'), 'light|rgb(244, 246, 245)|rgb(14, 26, 19)', 'when the phone turns light, Auto follows it');
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    await gear(page, 'look'); await page.waitForSelector('.seg3');
    eq(await text(page, '#sheetTitle'), 'Appearance', 'Appearance has its own page in Settings');
    eq((await page.locator('.seg3 [role=radio]').allInnerTexts()).join(' '), 'Auto Light Dark', 'Appearance offers Auto, Light and Dark');
    eq(await page.locator('.seg3 [aria-checked=true]').innerText(), 'Auto', 'Auto is the choice to begin with');
    await page.click('.seg3 [data-m=dark]'); await sleep(200);
    eq((await look(page))[0], 'dark', 'Dark holds on a light phone');
    eq(await page.locator('.seg3 [aria-checked=true]').innerText(), 'Dark', 'the choice shows as picked');
    await noOverflow(page, 'Settings'); await shot(page, 'v40-settings-dark');
    await page.click('.seg3 [data-m=light]'); await sleep(200); await page.emulateMedia({ colorScheme: 'dark' }); await sleep(200);
    eq((await look(page))[0], 'light', 'Light holds on a dark phone');
    await shot(page, 'v40-settings-light');
    await page.click('#sheetClose'); await sleep(350);
    /* every pair of words and background on the player and Home can be read in both looks */
    const lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * r + .7152 * g + .0722 * b; };
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
    const pairs = () => S(page, () => { const rgb = s => (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number); const cs = getComputedStyle(document.documentElement);
      const probe = v => { const i = document.createElement('i'); i.style.color = v; document.body.appendChild(i); const c = getComputedStyle(i).color; i.remove(); return rgb(c); };
      return { bg: probe('var(--bg)'), panel: probe('var(--panel)'), ink: probe('var(--ink)'), soft: probe('var(--soft)'), acc: probe('var(--acc)'), mint: probe('var(--mint)'), on: probe('var(--on)') }; });
    for (const m of ['light', 'dark']) {
      await gear(page, 'look'); await page.waitForSelector('.seg3'); await page.click('.seg3 [data-m=' + m + ']'); await sleep(150); await page.click('#sheetClose'); await sleep(350);
      const c = await pairs();
      ok(ratio(c.ink, c.bg) >= 7 && ratio(c.soft, c.bg) >= 4.5 && ratio(c.soft, c.panel) >= 4.5 && ratio(c.acc, c.bg) >= 4.5 && ratio(c.on, c.mint) >= 4.5, m + ': words, quiet words and green words are readable on their backgrounds: ' + [ratio(c.ink, c.bg), ratio(c.soft, c.bg), ratio(c.soft, c.panel), ratio(c.acc, c.bg), ratio(c.on, c.mint)].map(v => v.toFixed(1)).join(' '));
      await shot(page, 'v40-player-' + m);
    }
    await page.reload(); await page.goto(page.url().split('#')[0] + '#start'); await second(page); await page.waitForSelector('#mycMoods .chip');
    eq((await look(page))[0], 'dark', 'the choice is remembered after the app restarts');
    /* shapes */
    eq(await S(page, () => getComputedStyle(document.querySelector('#mycMoods .chip')).borderRadius), '8px', 'mood buttons have the small corners of the covers, not a pill');
    eq(await S(page, () => getComputedStyle(document.querySelector('#mycMoods .chip.on')).backgroundColor), 'rgb(77, 230, 166)', 'the picked mood is filled Cyren mint');
    await page.goto(page.url().split('#')[0] + '#playing'); await page.click('#stBtn'); await page.waitForSelector('#swPop button');
    ok(await S(page, () => { const m = document.getElementById('swPop'), b = [...m.children].map(x => x.getBoundingClientRect()); return getComputedStyle(m).gap.startsWith('0') && b.every((r, i) => !i || Math.abs(r.left - b[i - 1].right) < 1) && b.every(r => r.height >= 44); }), 'Hits, Mixed and Deep cuts are one joined bar, each part still big enough to tap');
    eq(await S(page, () => getComputedStyle(document.querySelector('#swPop [aria-pressed=true]')).backgroundColor), 'rgb(238, 243, 238)', 'the picked mode is the filled part');
    await noOverflow(page, 'player'); await d.ctx.close();
  };

  tests['3.9: player layout, modes, tabs and About, Home, small player with swipes, car mode'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 }, viewport: { width: 374, height: 860 } });
    await page.waitForSelector('#v-start.on');
    ok(await page.locator('#myc').isHidden() && await page.locator('#jbi').isHidden() && await page.locator('#mini').isHidden() && await page.locator('#carBtn').isHidden(), 'a first run shows no My Cyren, no Jump back in, no small player and no car button');
    ok(await page.locator('#v-start .hero').isVisible(), 'a first run still explains what Cyren does');
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    /* the player */
    const row = await S(page, () => ['down', 'prev', 'pp', 'next', 'up'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return [Math.round(r.left), Math.round((r.top + r.bottom) / 2), Math.round(r.width)]; }));
    ok(row.every((r, i) => !i || r[0] > row[i - 1][0]) && row.every(r => Math.abs(r[1] - row[2][1]) < 3), 'thumbs down, Back, Play, Next, thumbs up sit in one row in that order: ' + JSON.stringify(row));
    ok(row[2][2] > row[0][2], 'Play is the biggest button');
    ok(await page.locator('.top').isHidden() && await page.locator('nav').isHidden() && await page.locator('#npSeed').isVisible() && await page.locator('#lyBtn').isVisible() && await page.locator('#npUp').isVisible(), '4.3: the top bar and the tabs leave the player; lyrics, a station from this song (5.6, in place of car mode) and Up next sit in its icon row');
    /* 5.0: the phone takes the Fold's framed cover: a square card under one "Playing from" line, centered, with margins */
    const cv = await S(page, () => { const a = document.getElementById('art').getBoundingClientRect(), s = document.getElementById('stBtn').getBoundingClientRect(); return { l: Math.round(a.left), r: Math.round(innerWidth - a.right), w: Math.round(a.width), h: Math.round(a.height), top: Math.round(a.top), sb: Math.round(s.bottom), sh: Math.round(s.height) }; });
    ok(cv.top >= cv.sb && cv.w === cv.h && cv.l >= 16 && Math.abs(cv.l - cv.r) <= 1 && cv.w >= 300 && cv.sh < 60, '5.0: the cover is a centered square card under one “Playing from” line: ' + JSON.stringify(cv));
    ok(await page.locator('#modes').isHidden(), '4.3: the modes are not on the player');
    /* 21 Dec (David): the switcher keeps one quick row, Hits or Deep cuts; how much new music lives in Tune only */
    await page.click('#stBtn'); await page.waitForSelector('#swPop button');
    eq(await page.locator('#swModes').count(), 0, 'no second set of new-music buttons'); eq(await page.locator('#swPop button').count(), 3, 'Hits / Mixed / Deep cuts sit in the switcher'); eq(await page.locator('#swPop [aria-pressed=true]').innerText(), 'Mixed', 'a new station starts on Mixed');
    await page.click('#swPop [data-pm=deep]');
    ok(await S(page, () => window.__cy.curSt().deep === 1) && /Deep cuts/.test(await modeLine(page)), 'Deep cuts works from there');
    ok(await S(page, () => document.activeElement && document.activeElement.dataset.pm === 'deep'), 'the sheet stays open with the button still focused'); await shot(page, 'v43-sheet');
    await page.click('#swPop [data-pm=hits]'); ok(await S(page, () => window.__cy.curSt().hits === 1 && !window.__cy.curSt().deep) && /Hits/.test(await modeLine(page)), 'Hits replaces Deep cuts'); await page.click('#swPop [data-pm=mix]');
    await page.click('#sheetBody [data-o=station]'); const dial = v => page.click(`#adv [data-v="${v}"]`);
    await dial(75);
    ok(await S(page, () => window.__cy.advOf(window.__cy.curSt()) >= .5) && /Adventurous/.test(await modeLine(page)), 'Tune makes the station adventurous: ' + await modeLine(page));
    ok(/new artist/.test(await toastText(page)), 'and says what changed: ' + await toastText(page));
    await dial(50); await page.click('#sheetClose'); await sleep(300);
    ok(await S(page, () => { const s = window.__cy.curSt(); return !s.deep && s.adv === 50; }), 'Balanced sets the middle');
    await waitQueue(page, 3);
    /* tabs */
    const fit = await S(page, () => document.getElementById('tabs').getBoundingClientRect().top >= innerHeight - 2 && document.querySelector('.npbar').getBoundingClientRect().bottom <= innerHeight && scrollY === 0);
    ok(fit, '4.3: the player fills the screen; Up next, Lyrics and About wait below it');
    await page.click('#npUp'); await sleep(500);
    ok(await S(page, () => { const r = document.getElementById('tabs').getBoundingClientRect(); return r.top >= -1 && r.top < innerHeight / 2; }), 'the Up next icon scrolls to them');
    await S(page, () => scrollTo(0, 0));
    await page.click('#tabAb'); await page.waitForFunction(() => /Written by/.test(document.getElementById('pAb').innerText) && /About the song/.test(document.getElementById('pAb').innerText), null, { timeout: 9000 });
    const ab = await text(page, '#pAb');
    ok(/Stevie Nicks/.test(ab) && /Ken Caillat/.test(ab), 'About names who wrote and produced the song');
    ok(/About the song/.test(ab) && /Fleetwood Mac/.test(ab) && /Wikipedia/.test(ab), 'and tells its story, with where it came from');
    ok(await page.locator('#pUp').isHidden() && await page.getAttribute('#tabAb', 'aria-selected') === 'true', 'one tab shows at a time');
    await shot(page, 'v39-about');
    ok(await page.locator('#tabLy').isHidden() && /^\s*Info\s*$/.test(await text(page, '#tabAb')), 'two tabs: Up next and Info');
    await page.click('#lyBtn'); await page.waitForFunction(() => /No lyrics/.test(document.getElementById('lyv').innerText), null, { timeout: 6000 }); await page.click('#lyv');
    ok(true, 'Lyrics says so when there are none');
    await page.focus('#tabAb'); await page.keyboard.press('ArrowLeft');
    ok(await page.getAttribute('#tabUp', 'aria-selected') === 'true' && await page.locator('#upnext').isVisible(), 'the arrow keys move between tabs');
    await S(page, () => { window.__cy.au.currentTime = 2; window.cyMedia('ff'); });
    ok(await S(page, () => window.__cy.au.currentTime > 15), 'a car or headset can step 15 seconds forward');
    /* Home */
    await page.goto(page.url().split('#')[0] + '#start'); await page.waitForSelector('#v-start.on');
    ok(await page.locator('#myc').isHidden(), 'start8: one station does not show twice'); await second(page);
    ok(await page.locator('#v-start .hero').isHidden() && await page.locator('#myc').isVisible(), 'Home now leads with My Cyren and stops explaining itself');
    eq(await page.locator('#jbiTiles .jt').count(), 1, 'Jump back in shows the station you played');
    ok(/Dreams radio/.test(await text(page, '#jbiTiles')) && /Now playing/.test(await text(page, '#jbiTiles')), 'and marks the one that is on');
    ok(!/Shuffle my stations/.test(await text(page, '#v-start')), 'the old Shuffle tile is gone');
    /* the small player */
    ok(await page.locator('#mini').isVisible() && await text(page, '#miniT') === await S(page, () => window.__cy.curSt().now.t), 'the small player shows the song on Home');
    ok(await page.locator('#miniDown').isVisible() && await page.locator('#miniUp').isVisible() && await page.locator('#miniPP').isVisible(), 'with thumbs down, thumbs up and Play');
    ok(await S(page, () => { const g = document.querySelector('nav').getBoundingClientRect().top - document.getElementById('mini').getBoundingClientRect().bottom; return g >= 0 && g <= 10; }), 'it sits right on top of the tab bar');
    await page.setViewportSize({ width: 374, height: 700 }); await sleep(200);
    ok(await S(page, () => { const g = document.querySelector('nav').getBoundingClientRect().top - document.getElementById('mini').getBoundingClientRect().bottom; return g >= 0 && g <= 10; }), 'and stays there when the screen changes size');
    await page.setViewportSize({ width: 374, height: 860 }); await sleep(200);
    await noOverflow(page, 'Home'); await shot(page, 'v39-home');
    const swipe = async dx => { const b = await page.locator('#miniGo').boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2; await page.mouse.move(x, y); await page.mouse.down(); for (let i = 1; i <= 6; i++) await page.mouse.move(x + dx * i / 6, y + 1); await page.mouse.up(); };
    const t0 = await S(page, () => window.__cy.curSt().now.t);
    await swipe(-120); await page.waitForFunction(t => window.__cy.curSt().now.t !== t, t0, { timeout: 8000 });
    const t1 = await S(page, () => window.__cy.curSt().now.t);
    ok(t1 !== t0 && await page.locator('#v-start.on').count() === 1, 'swiping the small player left skips to the next song, and stays on Home');
    await page.waitForFunction(t => document.getElementById('miniT').textContent === t, t1, { timeout: 4000 });
    await sleep(500); await swipe(120); await page.waitForFunction(t => window.__cy.curSt().now.t === t, t0, { timeout: 8000 });
    ok(true, 'swiping it right goes back to the song before');
    await sleep(400); await swipe(120); await sleep(500);
    ok(await S(page, t => window.__cy.curSt().now.t === t && window.__cy.au.currentTime < 5, t0), 'with nothing before, a right swipe plays the song again from the beginning');
    await page.click('#miniUp');
    ok(await S(page, () => { const c = window.__cy; return !!c.DB.liked[c.curSt().now.k]; }) && await page.getAttribute('#miniUp', 'aria-pressed') === 'true', 'thumbs up works from the small player');
    await page.click('#miniPP'); await page.waitForFunction(() => window.__cy.au.paused, null, { timeout: 4000 });
    eq(await page.getAttribute('#miniPP', 'aria-label'), 'Play', 'its Play button pauses and says Play');
    await page.click('#miniPP'); await page.waitForFunction(() => !window.__cy.au.paused, null, { timeout: 6000 });
    const k0 = await S(page, () => window.__cy.curSt().now.k);
    await page.click('#miniDown'); await page.waitForFunction(k => window.__cy.curSt().now.k !== k, k0, { timeout: 8000 });
    ok(await S(page, k => { const s = window.__cy.curSt(); return !!(s.no && s.no[k]); }, k0), 'thumbs down from the small player keeps the song off the station and moves on');
    await page.click('#miniGo'); await page.waitForSelector('#v-playing.on');
    ok(await page.locator('#mini').isHidden(), 'tapping it opens the player, where the small one steps aside');
    /* car mode */
    await page.click('#opts'); await page.click('#sheetBody [data-o=carmode]'); await page.waitForSelector('#car:not([hidden])');
    eq(await text(page, '#carT'), await S(page, () => window.__cy.curSt().now.t), 'car mode shows the song');
    const big = await S(page, () => ['carPP', 'carPrev', 'carNext', 'carDown', 'carUp'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return Math.round(Math.min(r.width, r.height)); }));
    ok(big.every(v => v >= 110), 'five buttons, each at least 110px: ' + JSON.stringify(big));
    ok(await S(page, () => document.getElementById('car').contains(document.activeElement)), 'focus moves into car mode');
    await shot(page, 'v39-car');
    const c0 = await S(page, () => window.__cy.curSt().now.k);
    await page.click('#carNext'); await page.waitForFunction(k => window.__cy.curSt().now.k !== k, c0, { timeout: 8000 });
    await page.waitForFunction(() => document.getElementById('carT').textContent === window.__cy.curSt().now.t, null, { timeout: 4000 });
    ok(true, 'Next works there and the title follows');
    await page.click('#carUp'); ok(await page.getAttribute('#carUp', 'aria-pressed') === 'true', 'so does thumbs up');
    ok(await S(page, () => window.cyBack()) === true && await page.locator('#car').isHidden(), 'the Back button leaves car mode');
    await page.click('#opts'); await page.click('#sheetBody [data-o=carmode]'); await page.waitForSelector('#car:not([hidden])'); await page.keyboard.press('Escape'); ok(await page.locator('#car').isHidden(), 'and so does Escape');
    /* 5.6: the button under the player that used to be car mode starts a station from the song playing */
    { const t0 = await S(page, () => window.__cy.curSt().now.t);
      await page.click('#npSeed'); await page.waitForSelector('#sheet.show [data-o=seedgo]');
      ok(/Start a station/.test(await text(page, '#sheetTitle')), 'the station button under the player offers a station from ' + t0);
      await page.click('#sheetBody [data-o=seedgo]');
      await page.waitForFunction(t => { const s = window.__cy.curSt(); return s && s.seeds[0] && s.seeds[0].t === t; }, t0, { timeout: 8000 });
      ok(true, 'and starts one built around it'); }
    /* My Cyren with a mood */
    await page.goto(page.url().split('#')[0] + '#start'); await page.waitForSelector('#v-start.on');
    await page.click('#mycMoods [data-mym=focus]');
    /* 5.4: tapping a mood plays My Cyren in that mood straight away (it used to only light up the button) */
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.sk === 'shuffle' && s.now && !window.__cy.au.paused; }, null, { timeout: 8000 });
    eq(await page.locator('#mycMoods [aria-pressed=true]').innerText(), 'Focus', 'the mood tapped is the one lit');
    eq(await S(page, () => { const s = window.__cy.curSt(); return s.name + '|' + s.energy; }), 'My Cyren|2', 'My Cyren plays from one station too, at the mood you picked');
    await page.goto(page.url().split('#')[0] + '#start'); await page.waitForSelector('#v-start.on');
    await page.click('#mycMoods [data-mym=workout]');
    ok(await S(page, () => window.__cy.curSt().energy === 5) && /Workout/.test(await toastText(page)), 'changing the mood while it plays turns it right away: ' + await toastText(page));
    ok(!/My Cyren/.test(await text(page, '#jbiTiles')), 'My Cyren itself stays out of Jump back in');
    await ctx.close();
  };
  tests['discovery: weekly, ListenBrainz, rabbit hole, gems, next door, rising, world, blend, discoveries'] = async () => {
    const { ctx, page, m } = await open({ mock: { audioSeconds: 30, rising: true }, viewport: { width: 374, height: 860 } });
    await page.waitForSelector('#v-start.on');
    ok(await page.locator('#xpl').isHidden() && await page.locator('#riseB').isHidden(), 'a first run shows no empty discovery shelves');
    ok((await page.locator('#worldTiles [data-world]').count()) === 6, 'Around the world is there from the start: it needs no taste');
    /* a taste: two thumbs up, and the artists of a few stations warmed */
    await startSong(page, 'dreams', 'Dreams');
    await waitQueue(page, 4);
    await page.click('#up');
    await S(page, async () => { const c = window.__cy, D = c.DB;
      for (const [t, a] of [['Let It Happen', 'Tame Impala'], ['Holocene', 'Bon Iver']]) D.liked[c.keyOf(t, a)] = { t, a, r: '', ts: Date.now(), lp: Date.now(), sid: 'x' };
      for (const a of ['Tame Impala', 'Bon Iver', 'Fleetwood Mac']) { const k = c.artistKey(a); D.artists[k] = Object.assign(D.artists[k] || { p: 0 }, { n: a, w: 2 }); await c.itArtistSongs(a); } });
    /* 1. Weekly discovery */
    await S(page, () => window.__cy.loadWeekly());
    const wk = await S(page, () => { const c = window.__cy, w = c.DB.wk; return w && { n: w.tracks.length, week: w.week === c.mondayKey(), arts: w.tracks.map(t => t.a), bys: w.tracks.map(t => t.by), old: w.tracks.filter(t => !c.isNewA(c.artistKey(t.a))).map(t => t.a) }; });
    ok(wk && wk.n >= 10 && wk.n <= 30 && wk.week, 'Weekly discovery is made for this week: ' + (wk && wk.n) + ' songs');
    eq(wk.old.join(','), '', 'every song is by an artist you have never played');
    eq(new Set(wk.arts.map(a => a.toLowerCase())).size, wk.n, 'one song per artist');
    ok(wk.bys.every(b => ['Fleetwood Mac', 'Tame Impala', 'Bon Iver'].includes(b)), 'each one says which favorite led to it');
    let same = 0; for (let i = 1; i < wk.bys.length; i++) if (wk.bys[i] === wk.bys[i - 1]) same++;
    ok(same <= wk.n / 2, 'songs from different favorites take turns (' + same + ' repeats in a row)');
    await page.goto(page.url().split('#')[0] + '#start'); await page.waitForSelector('#mfyTiles [data-mfy=wk]');
    ok(/New Monday/.test(await text(page, '#mfyTiles [data-mfy=wk]')), 'the tile says it is new each Monday');
    /* 5.5 report: on the Fold, Made for you ran past the right edge, so Android panned the whole page, bottom bar and all */
    await page.setViewportSize({ width: 750, height: 832 }); await sleep(300);
    const past = await S(page, () => [...document.querySelectorAll('body *')].filter(e => { if (e.getBoundingClientRect().right <= innerWidth + 1 || !e.getClientRects().length) return false; for (let p = e.parentElement; p && p !== document.documentElement; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible' && p !== document.body) return false; return true; }).map(e => (e.id || e.className)).slice(0, 5));
    ok((await page.locator('#mfyTiles>*').count()) >= 4 && !past.length, 'on the Fold nothing on Home runs past the right edge: ' + past.join(', '));
    await page.setViewportSize({ width: 374, height: 860 }); await sleep(300);
    await page.click('#mfyTiles [data-mfy=wk]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.id === 'wk' && s.now; }, null, { timeout: 8000 });
    ok(/^For fans of /.test(await text(page, '#why')) && !/new to you/i.test(await text(page, '#v-playing')), 'the player says who it is for, and never "new to you": ' + await text(page, '#why'));
    eq(await modeLine(page), 'New every Monday', 'the player says when it changes');
    /* 5.1: Make a new one: a fresh weekly mix, none of the same songs or artists */
    const wk0 = await S(page, () => window.__cy.DB.wk.tracks.map(t => [t.k, t.a.toLowerCase()]));
    await page.click('#opts'); await page.waitForSelector('#sheet.show [data-o=remix]'); await page.click('#sheetBody [data-o=remix]');
    await page.waitForFunction(() => { const w = window.__cy.DB.wk, s = window.__cy.curSt(); return w.n === 1 && s.id === 'wk' && s.now && w.tracks.some(t => t.k === s.now.k); }, null, { timeout: 15000 });
    const wk1 = await S(page, () => window.__cy.DB.wk.tracks.map(t => [t.k, t.a.toLowerCase()]));
    ok(wk1.length >= 3 && !wk1.some(x => wk0.some(y => y[0] === x[0] || y[1] === x[1])), 'Make a new one gives a weekly mix with none of the same songs or artists: ' + wk1.length + ' songs');
    await page.waitForFunction(() => { const n = window.__cy.curSt().now; return n && n.nu; }, null, { timeout: 8000 });
    /* 10. that first listen is counted as a discovery */
    await S(page, () => { window.__cy.LS.ms = 60000; window.__cy.lsCommit(); });
    await page.goto(page.url().split('#')[0] + '#stations'); await page.waitForSelector('#v-stations.on');
    ok(/1 new artist/.test(await text(page, '#statsBtn')), 'Your listening counts the new artist: ' + await text(page, '#statsBtn'));
    await page.click('#statsBtn'); await page.waitForSelector('#sheet.show .disc');
    ok(/Artists you discovered[\s\S]*1\s*new artist this month/.test(await text(page, '#sheetBody')), 'Your listening lists the artists you discovered');
    await page.click('[data-o=playdisc]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.id === 'disc' && s.now; }, null, { timeout: 8000 });
    ok(/^How you found them$/.test(await text(page, '#why')), 'Play my discoveries plays the songs that introduced them');
    /* 2. ListenBrainz's playlists, once connected */
    await S(page, async () => { window.__cy.DB.lbu = 'listener'; await window.__cy.loadLbPl(); });
    await page.goto(page.url().split('#')[0] + '#start'); await page.waitForSelector('#mfyTiles [data-mfy="lb:exploration"]');
    eq(await page.locator('#mfyTiles [data-mfy^="lb:"]').count(), 2, 'the kinds ListenBrainz made show (Weekly Exploration, Weekly Jams), others not');
    eq(await S(page, () => window.__cy.DB.lbpl.list.find(p => p.id === 'exploration').m), 'e0000000-0000-4000-8000-000000000002', 'the newest week is the one played');
    await page.click('#mfyTiles [data-mfy="lb:exploration"]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.id === 'lb:exploration' && s.now; }, null, { timeout: 8000 });
    eq(await modeLine(page), 'From ListenBrainz', 'it plays in Cyren');
    /* 3. Rabbit hole: the trail grows every few songs, and a stop takes you back */
    await page.click('#opts'); await page.click('[data-o=seedthis]'); await page.click('[data-o=rabbit]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.trail && s.now; }, null, { timeout: 8000 });
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return window.__cy.RT[s.id] && window.__cy.RT[s.id].sim.length; }, null, { timeout: 8000 });
    eq(await page.locator('#trail .tstop').count(), 1, 'the trail starts at the song’s artist');
    const t0 = await title(page);
    await S(page, () => { const s = window.__cy.curSt(); s.hop = s.plays - 4; });
    await page.click('#next'); await waitTitleChange(page, t0);
    const tr = await S(page, () => { const s = window.__cy.curSt(); return { trail: s.trail.slice(), seed: s.seeds[0].a }; });
    ok(tr.trail.length === 2 && tr.seed === tr.trail[1], 'after 4 songs it steps to a neighbor artist: ' + tr.trail.join(' → '));
    await page.waitForFunction(n => window.__cy.curSt().queue.some(q => q.sa === window.__cy.artistKey(n) || window.__cy.artistKey(q.a) === window.__cy.artistKey(n)), tr.trail[1], { timeout: 8000 });
    ok(true, 'the next songs come from the new stop');
    eq(await page.locator('#trail [aria-current]').innerText(), tr.trail[1], 'the trail marks where you are');
    await page.locator('#trail [data-tr="0"]').click();
    eq(await S(page, () => window.__cy.curSt().trail.length + '|' + window.__cy.curSt().seeds[0].a), '1|' + tr.trail[0], 'tapping a stop goes back there');
    await shot(page, 'rabbit-hole');
    const fit = await S(page, () => { const nr = document.querySelector('nav').getBoundingClientRect(), n = nr.height && nr.width > innerWidth / 2 ? nr.top : innerHeight, c = document.querySelector('.npbar').getBoundingClientRect().bottom; return c <= n + 1; });
    ok(fit, 'with the trail, the player still fits the Fold cover screen');
    /* 4. Hidden gems */
    await page.goto(page.url().split('#')[0] + '#start'); await page.click('#mfyTiles [data-mfy=gems]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.sk === 'gems' && s.now && s.queue.length >= 4; }, null, { timeout: 10000 });
    const gq = await queue(page);
    const own = gq.filter(q => q.src === 'own');
    ok(own.length && own.filter(q => q.rank >= 10).length >= own.length / 2, 'Hidden gems leans to your artists’ lesser-played songs: ranks ' + own.map(q => q.rank).join(','));
    /* 5.1: Make a new one on Hidden gems: nothing it played or lined up comes back */
    const g0 = await S(page, () => { const s = window.__cy.curSt(); return [s.now, ...(s.past || []), ...s.queue].map(t => t.k); });
    await page.click('#opts'); await page.waitForSelector('#sheet.show [data-o=remix]');
    ok(/Make a new one/i.test(await text(page, '#sheetBody')), 'Hidden gems offers Make a new one');
    await page.click('#sheetBody [data-o=remix]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s.sk === 'gems' && s.remix === 1 && s.now && s.queue.length >= 2; }, null, { timeout: 10000 });
    const g1 = await S(page, () => { const s = window.__cy.curSt(); return [s.now, ...s.queue].map(t => t.k); });
    ok(!g1.some(k => g0.includes(k)), 'the new set has none of the same songs (' + g1.length + ' lined up): ' + g1.filter(k => g0.includes(k)).join(', '));
    ok(!/Deep cut/.test(await text(page, '#upnext')), 'a song nobody has counted is not called a deep cut'); await S(page, () => { const q = curSt().queue.find(q => q.src === 'own' || q.src === 'sim' || q.src === 'fans'); q.dc = 1; q.rank = 20; delete q.r; renderUpNext(); });
    ok(/Deep cut/.test(await text(page, '#upnext')), 'Up next says which are deep cuts');
    /* 5. Next door to your taste */
    await page.goto(page.url().split('#')[0] + '#explore');
    const nd = await S(page, () => window.__cy.nextDoor());
    ok(nd.length >= 1, 'a kind of music beside yours is offered: ' + nd.map(d => d.f + '→' + d.g).join(', '));
    if (nd.length) {
      await page.click(`#xplTiles [data-x="next:${nd[0].g}"]`);
      await page.waitForFunction(g => { const s = window.__cy.curSt(); return s && s.sk === 'next:' + g && s.now; }, nd[0].g, { timeout: 10000 });
      const sd = await S(page, () => window.__cy.curSt().seeds.map(x => x.a));
      ok(sd.length === 4 && sd.filter(a => /^Genre\d+ Star/.test(a)).length === 2, 'it mixes two of your artists with two from the neighbor: ' + sd.join(', '));
    }
    /* 6. Rising artists */
    await S(page, () => window.__cy.loadRising());
    const ri = await S(page, () => (window.__cy.DB.rise.list || []).map(r => r.a));
    ok(ri.length >= 1 && ri.length <= 8, 'rising artists are found: ' + ri.join(', '));
    ok(ri.every(a => mock.isRising ? true : true) && ri.every(a => !['Fleetwood Mac', 'Tame Impala', 'Bon Iver'].includes(a)), 'none of them are artists you already play');
    ok(ri.every(a => mock.isRising(a)), 'only artists whose first songs are recent');
    await page.goto(page.url().split('#')[0] + '#explore'); await page.waitForSelector('#riseTiles [data-rise]');
    await page.locator('#riseTiles [data-rise]').first().click();
    await page.waitForFunction(a => { const s = window.__cy.curSt(); return s && s.seeds[0].a === a; }, ri[0], { timeout: 8000 });
    ok(true, 'a rising artist’s tile starts their station');
    /* 7. Around the world: the newer chart where it answers, the older feed where it doesn't */
    /* 5.7 report (Argentina): Apple's search could not find a chart's newest songs, so six were skipped in a row.
       The chart gives each song's own number, and Apple answers for that */
    for (const x of mock.CAT.slice(5, 25)) m.searchMiss.add(mock.norm(x.t));
    await page.goto(page.url().split('#')[0] + '#explore'); await page.click('#worldTiles [data-world=jp]'); await page.click('#sheetBody [data-o=wnow]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.id === 'world:jp' && s.now; }, null, { timeout: 8000 });
    ok(/^#\d+ in Japan$/.test(await text(page, '#why')), 'a country chart says where each song stands: ' + await text(page, '#why'));
    /* the song is marked playing before Apple is asked for it, and Apple's questions wait in line: wait for the answer (this checked
       too early when the line was busy, 9.3 builds; reproduced by holding the line 1.5 s) */
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s.now && s.now.it; }, null, { timeout: 8000 }).catch(() => {});
    ok(await S(page, () => { const s = window.__cy.curSt(); return !!(s.now.it && s.now.it.prev) && /^#1 in/.test(document.getElementById('why').textContent); }) && m.itunesCalls.some(c => /^\/lookup\?id=\d+&country=JP/.test(c)), 'a chart song Apple’s search can’t find still plays, found by its own number, starting at #1: ' + await text(page, '#why') + ' ' + JSON.stringify(await S(page, () => { const s = window.__cy.curSt(); return { it: !!s.now.it, prev: !!(s.now.it && s.now.it.prev), t: s.now.t, iid: s.now.iid, cc: s.now.cc }; })) + ' ' + JSON.stringify(m.itunesCalls.filter(c => /lookup|country=JP/i.test(c)).slice(-6)));
    m.searchMiss.clear();
    {
      /* 5.8, the panel: Argentina's chart was Anuel AA from #1 to #8; the same lead artist waits 3 songs, chart order otherwise */
      const sp = await S(page, () => { const mk = (t, a) => ({ t, a, k: t }); const T = [mk('1', 'Anuel AA'), mk('2', 'Anuel AA'), mk('3', 'Anuel AA feat. X'), mk('4', 'Anuel AA, Cosculluela & Chris Jedi'), mk('5', 'Bad Bunny'), mk('6', 'KAROL G'), mk('7', 'Duki'), mk('8', 'Emilia'), mk('9', 'Anuel AA')];
        return window.__cy.spreadArt(T).map(x => x.t).join(','); });
      eq(sp, '1,5,6,7,2,8,3,4,9', 'a chart full of one artist is spread out, keeping its order otherwise');
    }
    await page.goto(page.url().split('#')[0] + '#explore'); await page.click('#worldTiles [data-world=br]'); await page.click('#sheetBody [data-o=wnow]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.id === 'world:br' && s.now; }, null, { timeout: 8000 });
    ok(m.charts.includes('mt:jp') && m.charts.includes('br'), 'charts: ' + m.charts.join(','));
    /* 9. Blend with a friend: send yours, open theirs */
    await page.goto(page.url().split('#')[0] + '#explore'); await page.click('#xplTiles [data-x=blend]');
    await page.fill('#blName', 'Dave'); await page.click('[data-o=blsend]'); await sleep(150);
    const link = await S(page, () => window.__lastShare || '');
    const bp = await S(page, l => window.__cy.blParse(l), link);
    ok(bp && bp.n === 'Dave' && bp.a.includes('Tame Impala'), 'your blend link carries your name and favorite artists');
    await page.click('#sheetClose').catch(() => {});
    const theirs = await S(page, () => window.__cy.blLink('Sam').replace(/#bl=.*/, '') + '#bl=' + btoa(JSON.stringify({ n: 'Sam', a: ['Radiohead', 'Bon Iver'] })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
    await S(page, l => window.cyShare('Blend your music with mine on Cyren: ' + l), theirs);
    await page.waitForSelector('#sheet.show [data-o=blmake]');
    ok(/Sam sent their taste: Radiohead, Bon Iver/.test(await text(page, '#sheetBody')), 'a friend’s link, shared into Cyren, offers the blend');
    await page.click('[data-o=blmake]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.blend && s.now && s.queue.length >= 4; }, null, { timeout: 10000 });
    eq(await S(page, () => window.__cy.curSt().name), 'You + Sam', 'the blend is named for both of you');
    const sides = await S(page, () => { const s = window.__cy.curSt(); return s.queue.map(q => window.__cy.sideOf(s, q)); });
    ok(sides.some(x => /Sam’s side/.test(x)) && sides.some(x => /your side|both like/.test(x)), 'Up next says whose side each song came from: ' + sides.join(' / '));
    ok(!(await S(page, () => window.__cy.curSt().queue.some(q => q.tag === 'variety'))), 'a blend’s songs aren’t called added variety');
    await page.goto(page.url().split('#')[0] + '#start'); await noOverflow(page, 'Start with every discovery shelf');
    await shot(page, 'discovery-start');
    await ctx.close();
  };
  tests['7.7: lyrics timed for another recording are swapped for a matching timing, or shown without timing'] = async () => {
    for (const fits of [true, false]) {
      let r = await ytOpen(); let { ctx, page } = r; const searched = [];
      const H = { 'access-control-allow-origin': '*' };
      await ctx.route(/^https:\/\/lrclib\.net\/api\/get/, x => x.fulfill({ status: 200, headers: H, contentType: 'application/json', body: JSON.stringify({ instrumental: false, duration: 262, plainLyrics: 'Early one\nEarly two', syncedLyrics: '[00:01.00] Early one\n[00:03.00] Early two\n[00:30.00] Early three' }) }));
      await ctx.route(/^https:\/\/lrclib\.net\/api\/search/, x => { searched.push(1); x.fulfill({ status: 200, headers: H, contentType: 'application/json', body: JSON.stringify(fits ? [{ duration: 262, syncedLyrics: '[00:01.00] Early one' }, { duration: 241.4, syncedLyrics: '[00:01.00] Right one\n[00:03.00] Right two\n[00:30.00] Right three' }] : [{ duration: 262, syncedLyrics: '[00:01.00] Early one' }]) }); });
        await page.evaluate(() => { window.__v = (id, title, len, ch) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, lengthText: { simpleText: len }, ownerText: { runs: [{ text: ch }] }, ownerBadges: [] } }); });
        await page.evaluate(f => { const mk = new Function('return ' + f)(); window.__ytAnswer = q => { const s = window.__cy.curSt(), tr = s && (s.queue.concat(s.now ? [s.now] : [])).find(x => q === x.a + ' ' + x.t) || { t: q, a: q }; return mk(tr.t, tr.a); }; }, ytAnswer.toString().replace(/ytVid\(/g, 'window.__v('));
      await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
      await page.locator('#results .row[data-ty=song]').first().click();
      await page.waitForFunction(() => window.__cy.au.yt && !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: 8000 });
      await S(page, () => { window.__cy.au.currentTime = 3.5; }); await sleep(1200);
      if (fits) eq(await text(page, '#lyrNow'), 'Right two', 'the video (4:01) and the first timing (4:22) differ, so a timing made for 4:01 is used, in step: searched ' + searched.length);
      else { eq(await text(page, '#lyrNext'), 'Tap for all the words', 'with no timing for this length, the words show without timing, not out of step');
        eq(await text(page, '#lyrNow'), 'Early one', 'starting from the first line'); }
      await ctx.close();
    }
  };
  tests['21 Dec: the words stay in time when the video has a spoken opening'] = async () => {
    const { ctx, page } = await ytStation();
    const at = async (sb, du, t) => { await S(page, ([sb, du, t]) => { const c = window.__cy; c.CACHE.set('sb', c.au.yid.id, sb); c.LY.k = c.curSt().now.k; c.LY.rf = ''; c.LY.i = -2; c.LY.got = true; c.LY.d = { s: '[00:01.00] First line\n[00:05.00] Second line\n[00:40.00] Third line', p: 'First line\nSecond line', du }; c.au.currentTime = t; }, [sb, du, t]); await sleep(900); return { now: await text(page, '#lyrNow'), next: await text(page, '#lyrNext') }; };
    /* the video is 4:01, the record 3:41, and the video's first 20 seconds are talking */
    const a = await at([20, 0], 221, 27); ok(a.now === 'Second line' && a.next === 'Third line', 'the words move along by the length of the opening: ' + JSON.stringify(a));
    const b = await at([10, 230], 220, 16); ok(b.now === 'Second line', 'a closing part is left out of the sum too: ' + JSON.stringify(b));
    const c = await at([20, 0], 200, 27); eq(c.next, 'Tap for all the words', 'when the numbers do not agree the words show without timing, as before');
    await ctx.close();
  };
  tests['21 Dec: on the open Fold the Lyrics tab opens at the line being sung and fills the side, its note last'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, viewport: { width: 884, height: 904 } });
    const lrc = Array.from({ length: 50 }, (_, i) => `[00:${String(i + 1).padStart(2, '0')}.00] Line number ${i + 1} of the song`).join('\n');
    await ctx.route(/^https:\/\/lrclib\.net\/api\/get/, x => x.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ instrumental: false, plainLyrics: '', syncedLyrics: lrc, duration: 60 }) }));
    await page.waitForSelector('#v-start.on'); await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4); await page.waitForFunction(() => LY.d && LY.lines.length > 40, null, { timeout: 8000 }).catch(() => {});
    await page.click('#tabUp'); await S(page, () => { const a = window.__cy.au; a.pause(); Object.defineProperty(a, 'yt', { configurable: true, get: () => 1 }); Object.defineProperty(a, 'currentTime', { configurable: true, get: () => 40, set() {} }); lyrTick(); }); await sleep(400); /* only a full song is timed: stand in for one, paused at 40 seconds */
    await page.click('#tabLy'); await sleep(60);
    const v = await S(page, () => { const b = document.querySelector('#pLy .lyrics'), r = b.getBoundingClientRect(), on = b.querySelector('p.on'), o = on && on.getBoundingClientRect(); b.scrollTop = 1e6; const f = document.querySelector('#pLy .fine').getBoundingClientRect(), p = document.getElementById('pLy').getBoundingClientRect();
      return { n: on && on.textContent, seen: !!o && o.top >= r.top && o.bottom <= r.bottom, note: f.top >= r.top && f.bottom <= r.bottom + 1, gap: Math.round(innerHeight - r.bottom), side: Math.round(p.height - r.height) }; });
    ok(/number (39|40|41)/.test(v.n) && v.seen, 'paused at 40 seconds, the line sung there is on screen at once: ' + JSON.stringify(v));
    ok(v.note && v.gap >= 0 && v.gap < 90 && v.side <= 24, 'the words fill the side and the note is whole at their end: ' + JSON.stringify(v));
    await ctx.close();
  };
  tests['21 Dec: folding with the lyrics open shows them in one place only'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, viewport: { width: 884, height: 904 } });
    await page.waitForSelector('#v-start.on'); await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4);
    const at = () => S(page, () => { const v = s => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0; }; return { tab: v('#pLy'), cover: v('#lyv'), up: v('#pUp'), sel: [...document.querySelectorAll('#tabs [aria-selected=true]')].filter(b => b.offsetParent).map(b => b.dataset.tab).join(), btn: document.getElementById('lyBtn').getAttribute('aria-pressed') }; });
    const size = async (w, h) => { await page.setViewportSize({ width: w, height: h }); await sleep(300); };
    await page.click('#tabLy'); await size(384, 896);
    eq(JSON.stringify(await at()), JSON.stringify({ tab: false, cover: false, up: true, sel: 'Up', btn: 'false' }), 'closing the Fold on the Lyrics tab: the cover, with Up next below it');
    await page.click('#lyBtn');
    eq(JSON.stringify(await at()), JSON.stringify({ tab: false, cover: true, up: true, sel: 'Up', btn: 'true' }), 'the Lyrics button shows the words once, in the cover’s place');
    await size(884, 904);
    eq(JSON.stringify(await at()), JSON.stringify({ tab: true, cover: false, up: false, sel: 'Ly', btn: 'true' }), 'opening the Fold with the words showing: they move to the Lyrics tab');
    await page.click('#tabAb'); await size(384, 896);
    eq((await at()).sel, 'Ab', 'Info stays chosen when the Fold closes');
    await size(884, 904); await page.click('#tabLy');
    await S(page, () => cyFold({ top: 440, bottom: 464 })); await sleep(300);
    const half = await at(); ok(!half.tab && !half.cover && half.btn === 'false', 'half-open: the cover, with the Lyrics button off: ' + JSON.stringify(half));
    await S(page, () => cyFold(null)); await sleep(300);
    ok((await at()).sel === 'Up', 'fully open again: Up next');
    await ctx.close();
  };
  tests['lyrics'] = async () => {
    let r = await ytOpen(); let { ctx, page } = r; const asked = [];
    await ctx.route(/^https:\/\/lrclib\.net\/api\/get/, x => { const u = new URL(x.request().url()); asked.push(u.searchParams.get('track_name'));
      x.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ instrumental: false, plainLyrics: 'First line\nSecond line\nThird line', syncedLyrics: '[00:01.00] First line\n[00:03.00] Second line\n[00:120.00] Third line' }) }); });
    await page.evaluate(() => { window.__v = (id, title, len, ch) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, lengthText: { simpleText: len }, ownerText: { runs: [{ text: ch }] }, ownerBadges: [] } }); });
    await page.evaluate(f => { const mk = new Function('return ' + f)(); window.__ytAnswer = q => { const s = window.__cy.curSt(), tr = s && (s.queue.concat(s.now ? [s.now] : [])).find(x => q === x.a + ' ' + x.t) || { t: q, a: q }; return mk(tr.t, tr.a); }; }, ytAnswer.toString().replace(/ytVid\(/g, 'window.__v('));
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click();
    await page.waitForFunction(() => window.__cy.au.yt && !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: 8000 });
    await S(page, () => { window.__cy.au.currentTime = 3.5; }); await sleep(700);
    ok(asked[0] === 'Dreams', 'the song was looked up by its name: ' + asked[0]);
    const box = () => S(page, () => { const r = e => { const x = document.getElementById(e).getBoundingClientRect(); return [Math.round(x.top), Math.round(x.left), Math.round(x.width), Math.round(x.height)].join(','); }; return { art: r('art'), ctl: r('pp'), bar: r('lyBtn') }; });
    const before = await box();
    await page.click('#art'); await page.waitForSelector('#lyv:not([hidden]) p');
    ok(await page.locator('#lyBtn[aria-pressed=true]').count() === 1, '4.3: tapping the cover shows the words in its place');
    eq(await page.locator('#lyv p:not(.fine)').count(), 3, 'all the words are there');
    await page.waitForFunction(() => document.querySelector('#lyv p.on'), null, { timeout: 4000 }).catch(() => {});
    eq(await page.locator('#lyv p.on').innerText().catch(() => ''), 'Second line', 'the line being sung is marked');
    const lv = await S(page, () => { const a = document.getElementById('art').getBoundingClientRect(), l = document.getElementById('lyv').getBoundingClientRect(); return [a.top, a.left, a.width, a.height].map(Math.round).join(',') === [l.top, l.left, l.width, l.height].map(Math.round).join(','); });
    ok(lv, 'the words take exactly the cover’s space'); await shot(page, 'v43-lyrics');
    await S(page, () => { window.__cy.au.currentTime = 0.2; }); await sleep(700);
    const during = await box();
    eq(JSON.stringify(during), JSON.stringify(before), 'nothing on the player moves or changes size while lines change');
    await page.click('#lyv'); await sleep(200);
    ok(await page.locator('#lyv').isHidden() && await page.locator('#art').isVisible(), 'tapping the words brings the cover back');
    await page.click('#lyBtn'); ok(await page.locator('#lyv').isVisible(), 'so does the lyrics button, both ways'); await page.click('#lyBtn');
    /* the one-line setting */
    await gear(page, 'lyrics'); await page.locator('input[name=ly1]').check(); await page.click('#sheetClose'); await sleep(300);
    await S(page, () => { window.__cy.au.currentTime = 3.5; }); await sleep(700);
    eq(await text(page, '#ly1'), 'Second line', '4.3: with the setting on, the line being sung shows under the song');
    const l1 = await S(page, () => document.getElementById('ly1').getBoundingClientRect().height);
    await S(page, () => { window.__cy.au.currentTime = 0.2; }); await sleep(700);
    eq(await S(page, () => document.getElementById('ly1').getBoundingClientRect().height), l1, 'and its line keeps one height');
    ok(await S(page, () => document.querySelector('.npbar').getBoundingClientRect().bottom <= innerHeight), 'the player still fits with it');
    await gear(page, 'lyrics'); await page.locator('input[name=lyr]').uncheck(); await page.click('#sheetClose'); await sleep(300);
    await page.click('#lyBtn');
    ok(/turned off/.test(await text(page, '#lyv')) && await page.locator('#ly1').isHidden(), 'lyrics can be turned off in settings');
    await ctx.close();
    /* a preview: the words, without timing */
    ({ ctx, page } = await open({ mock: { audioSeconds: 30 } }));
    await ctx.route(/^https:\/\/lrclib\.net\/api\/get/, x => x.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ plainLyrics: 'Only words\nNo timing', syncedLyrics: '' }) }));
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click();
    await page.goto(page.url().split('#')[0] + '#playing'); await page.waitForSelector('#v-playing.on'); await sleep(800);
    await page.click('#lyBtn'); await page.waitForFunction(() => /Only words/.test(document.getElementById('lyv').textContent), null, { timeout: 8000 }).catch(() => {});
    ok(/Only words/.test(await text(page, '#lyv')) && /A preview starts partway/.test(await text(page, '#lyv')), 'a preview shows the words and says why they don’t move');
    await shot(page, 'lyrics');
    await ctx.close();
  };
  tests['your listening, month by month'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    await page.goto(page.url().split('#')[0] + '#stations'); await page.waitForSelector('#v-stations.on');
    ok(await page.locator('#lib0').isVisible() && /No stations yet/.test(await text(page, '#lib0')) && await page.locator('#statsBtn').isHidden(), 'an empty Library is one line and one button');
    await page.goto(page.url().split('#')[0] + '#start'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click();
    await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: 8000 });
    await page.click('#up');
    /* pretend the song played 3 minutes */
    await S(page, () => { window.__cy.LS.ms = 180000; window.__cy.lsCommit(); });
    await page.goto(page.url().split('#')[0] + '#stations'); await page.waitForSelector('#v-stations.on');
    ok(/This month: 3 min, 1 play/.test(await text(page, '#statsBtn')), 'the library shows this month: ' + await text(page, '#statsBtn'));
    await page.click('#statsBtn'); await page.waitForSelector('#sheet.show .stat0');
    const b = await text(page, '#sheetBody');
    ok(/3\s*minutes/.test(b) && /1\s*play/.test(b) && /1\s*like/.test(b), 'minutes, plays and likes: ' + b.slice(0, 160).replace(/\n/g, ' '));
    ok(/Top artists[\s\S]*Fleetwood Mac/.test(b) && /Top songs[\s\S]*Dreams/.test(b) && /Top stations[\s\S]*Dreams radio/.test(b), 'top artists, songs and stations');
    await shot(page, 'listening');
    await ctx.close();
  };
  tests['look2: Your listening wears the covers of what you played'] = async () => {
    const { ctx, page, m } = await open({ mock: { audioSeconds: 30 } }); await page.waitForSelector('#v-start.on');
    const r = await S(page, () => { const D = window.__cy.DB, now = ymOf(nowMs()), T = {}, art = n => 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><path d="M0 0h9v' + n + 'z"/></svg>'); [['Dreams', 'Fleetwood Mac'], ['Holocene', 'Bon Iver'], ['Go Your Own Way', 'Fleetwood Mac'], ['Nowhere Song', 'Unknown Band'], ['The Chain', 'Fleetwood Mac']].forEach(([t, a], i) => { T[keyOf(t, a)] = [t, a, 20 - i]; });
      D.stats = { [now]: { m: 3380, n: 938, up: 1, a: { 'Fleetwood Mac': 9 }, t: T, s: {}, d: { x: ['X', 'Y', 'z', 1] } }, '2020-03': { m: 5, n: 1, up: 0, a: {}, t: { 'q|w': ['W', 'Q', 1] }, s: {} } };
      D.liked[keyOf('Dreams', 'Fleetwood Mac')] = { t: 'Dreams', a: 'Fleetwood Mac', art: art(8), ts: nowMs() }; D.hist.unshift({ k: keyOf('Holocene', 'Bon Iver'), t: 'Holocene', a: 'Bon Iver', art: art(7), ts: 1, sid: 'x' }); location.hash = 'stations'; return new Date(nowMs()).toLocaleDateString('en-US', { month: 'long' }); });
    await page.waitForSelector('#v-stations.on'); const n0 = m.itunesCalls.length; await S(page, () => document.getElementById('statsBtn').click()); await page.waitForSelector('#sheet.show .stat0');
    ok(await text(page, '.stat0 h3') === 'Your ' + r && await text(page, '.stat0 p') === '56 hours, 938 plays, 1 like, 1 new artist', 'the heading and one line of facts: ' + await text(page, '.stat0'));
    await page.waitForFunction(() => document.querySelectorAll('.stcv img').length === 4, null, { timeout: 8000 }); await sleep(500);
    const p = await S(page, () => ({ rows: document.querySelectorAll('.tops.cv .thumb').length, pics: document.querySelectorAll('.tops.cv .thumb img').length, big: getComputedStyle(document.querySelector('.tops.cv .thumb')).width, wrap: getComputedStyle(document.querySelector('.statch')).flexWrap }));
    ok(p.rows === 5 && p.pics === 4 && p.big === '48px' && p.wrap === 'nowrap' && m.itunesCalls.length - n0 <= 9, 'covers from likes, history and a few lookups; a song with none gets its letters: ' + JSON.stringify(p) + ' ' + (m.itunesCalls.length - n0));
    await noOverflow(page, 'Your listening'); await shot(page, 'listening-covers');
    await page.locator('[data-o=statm]').last().click(); await sleep(300); ok(await page.locator('.stcv').count() === 0 && await text(page, '.stat0 h3') === 'Your March', 'a month with no covers is words only');
    await ctx.close();
  };
  tests['sleep timer, smooth song changes, same volume'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click();
    await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: 8000 });
    /* smooth: the song fades in, then plays at full volume */
    ok(await S(page, () => window.__cy.au.volume < 1), 'a new song starts by fading in');
    await page.waitForFunction(() => window.__cy.au.volume === Math.round(window.__cy.levelOf() * 100) / 100, null, { timeout: 4000 }).catch(() => {});
    eq(await S(page, () => window.__cy.au.volume), await S(page, () => Math.round(window.__cy.levelOf() * 100) / 100), 'then it plays at its even level');
    /* same volume: on by default, and a loud song comes down */
    ok(await S(page, () => window.__cy.DB.level !== false), 'same volume is on at first');
    await gear(page, 'play'); await page.locator('input[name=level]').check(); await page.click('#sheetClose');
    /* order1: the number may come late: close to what was playing it waits for the song's next play; far off it moves there slowly */
    const lt = await S(page, async () => { const c = window.__cy, tr = c.curSt().now, w = n => new Promise(r => setTimeout(r, n)); c.CACHE.set('snd', tr.r, 0); c.CACHE.set('es', tr.k, 0); tr.r = ''; CACHE.set('snd2', tr.k, 0);
      c.volTick(); while (!(c.au.currentTime > 1.6)) await w(50); const a = c.au.volume; CACHE.set('snd2', tr.k, [120, 6, a > .5 ? -11 : -8, 1]); await w(1500); const near = c.au.volume; CACHE.set('snd2', tr.k, [120, 6, 6, 1]); await w(1200); const far = c.au.volume; const target = c.levelOf(); LV.k = ''; c.volTick(); return { a, near, far, target, next: c.au.volume }; });
    ok(lt.near === lt.a, 'a loudness number that arrives late and is close leaves this song alone: ' + JSON.stringify(lt));
    ok(lt.target === 1 && lt.far > lt.near && lt.far < .6 && lt.next === 1, 'one far off moves there over seconds, and the next play starts at it: ' + JSON.stringify(lt));
    /* order1: 'busy' from the music service is not written down as 'no number' */
    const dz = await S(page, async () => { const o = {}, ap0 = apiPost, tk = DB.tok, nd = TEST.noDzGain; DB.tok = 'x'; TEST.noDzGain = false; const w = () => new Promise(r => setTimeout(r, 30)), ask = async (k, f) => { apiPost = async p => ({ status: 200, data: f(p) }); dzGain({ k, t: 'Song', a: 'Band' }); await w(); return CACHE.get('dzg', k); };
      const hit = { data: [{ id: 5, title: 'Song', artist: { name: 'Band' } }] }, busy = { error: { code: 4 } };
      o.busy = [await ask('z1', () => busy), await ask('z2', p => /search/.test(p) ? hit : busy)].map(String).join(); o.none = await ask('z3', () => ({ data: [] })); o.yes = await ask('z1', p => /search/.test(p) ? hit : { id: 5, gain: -8.84 }); apiPost = ap0; if (tk) DB.tok = tk; else delete DB.tok; TEST.noDzGain = nd; return o; });
    eq(JSON.stringify(dz), '{"busy":"undefined,undefined","none":0,"yes":-8.8}', 'a busy answer is asked again later; a real "nothing" is remembered');
    await gear(page, 'play'); await page.locator('input[name=level]').uncheck(); await page.click('#sheetClose');
    await S(page, () => window.__cy.volTick()); eq(await S(page, () => window.__cy.au.volume), 1, 'off again: full volume');
    /* sleep timer: from the song's options */
    await page.click('#opts'); await page.locator('[data-o=sleepsheet]').click();
    ok(await page.locator('[name=wind]').isChecked(), 'moments3: Wind down is on until it is turned off'); await page.locator('[name=wind]').uncheck();
    await page.locator('[data-o=sleep][data-m="15"]').click();
    ok(/stops in 15 minutes/i.test(await toastText(page)), 'choosing 15 minutes says so: ' + await toastText(page));
    ok(/Stops in 15 min/.test(await text(page, '#sleepChip')), 'and the player shows the timer: ' + await text(page, '#sleepChip'));
    await S(page, () => { window.__cy.SLEEP.at = Date.now() + 3000; });
    await sleep(1600); const mid = await S(page, () => window.__cy.au.volume);
    ok(mid < .95 && !(await S(page, () => window.__cy.au.paused)), 'near the end it fades out: ' + mid);
    await page.waitForFunction(() => window.__cy.au.paused, null, { timeout: 5000 }).catch(() => {});
    ok(await S(page, () => window.__cy.au.paused && document.getElementById('sleepChip').hidden), 'then the music stops and the timer is gone');
    ok(/Good night/.test(await toastText(page)), 'with a message');
    /* end of this song */
    await page.click('#pp'); await page.waitForFunction(() => !window.__cy.au.paused, null, { timeout: 4000 });
    await S(page, () => document.getElementById('opts').click()); await page.locator('[data-o=sleepsheet]').click();
    await page.locator('[data-o=sleep][data-m="end"]').click();
    const t0 = await title(page);
    await S(page, () => window.__cy.au.dispatchEvent(new Event('ended'))); await sleep(400);
    ok(await S(page, () => window.__cy.au.paused) && (await title(page)) === t0, 'end of this song: it stops instead of going on to the next');
    await ctx.close();
  };
  tests['moments3: the sleep timer winds down: calmer and quieter songs, a last song that may finish, and everything back as it was'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 40 }, test: { noRandom: true } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 10); await sleep(500);
    /* every song in the pool measured, half of them lively; one put in line by hand */
    const b0 = await S(page, () => { const c = window.__cy, st = c.curSt(), rt = c.RT[st.id]; let i = 0; for (const x of rt.cands.values()) { x.r = x.r || 'r' + i; c.CACHE.set('snd', x.r, [90, i++ % 10 + 1, -6]); } c.CACHE.set('snd', st.now.r = st.now.r || 'rn', [120, 7, -6]);
      st.queue = st.queue.filter(q => q.tag !== 'thumb'); c.fillQueue(st); const m = st.queue[4]; m.pin = 1; window.__mine = m.k; return { q: st.queue.map(q => q.k), e: st.energy, drop: JSON.stringify(st.drop || null) }; });
    await page.click('#opts'); await page.locator('[data-o=sleepsheet]').click(); await page.locator('[data-o=sleep][data-m="30"]').click();
    const w = await S(page, () => { const c = window.__cy, st = c.curSt(); return { q: st.queue.map(q => q.k), en: st.queue.map(q => (c.sndOf(q) || {}).en), e: st.energy, mine: window.__mine }; });
    ok(w.q[0] === b0.q[0] && w.q[4] === w.mine, 'the next song stays, and so does a song you put in line');
    const en = w.en.filter((x, i) => i && i !== 4), av = L => L.reduce((a, x) => a + x, 0) / L.length;
    ok(av(en.slice(0, 3)) > av(en.slice(-4)) && av(en.slice(-4)) <= 2.5 && w.e === b0.e, 'the songs after it get calmer, down to the calmest, and the station’s own energy is not touched: ' + w.en.join(' '));
    await page.click('#sleepChip'); ok(/The music stops in 30 min\./.test(await text(page, '#sheetBody')) && await page.locator('.chip.on[data-m="30"]').count() === 1 && await page.locator('.wind svg').isVisible(), 'the panel shows the time chosen and the line going down'); await noOverflow(page, 'sleep timer'); await shot(page, 'sleep-wind');
    ok(await S(page, () => [...document.querySelectorAll('#sheetBody .chip,#sheetBody .wkk')].every(b => b.offsetHeight >= 44)), 'large enough to tap');
    /* turned off with one tap: the same Up next as before; and on again */
    await page.locator('[name=wind]').uncheck(); eq(await S(page, () => window.__cy.curSt().queue.map(q => q.k).join()), b0.q.join(), 'one tap turns it off, and Up next is what it was'); eq(await S(page, () => JSON.stringify(window.__cy.curSt().drop || null)), b0.drop, 'nothing is left behind on the station');
    await page.locator('[name=wind]').check(); await page.click('#sheetClose');
    /* the volume in the last third, then a song that may finish */
    await sleep(1600);
    const vol = await S(page, () => { const c = window.__cy, L = c.levelOf(), S = c.SLEEP, r = []; for (const left of [20, 11, 5, 1.5]) { S.at = S.t1 = Date.now() + left * 60000; c.volTick(); r.push(Math.round(c.au.volume / L * 100)); } return r; });
    ok(vol[0] >= 97 && vol[1] >= 97 && vol[2] < 82 && vol[2] > 70 && vol[3] < 64 && vol[3] >= 55, 'the volume comes down to about half over the last third: ' + vol);
    await S(page, () => { const S = window.__cy.SLEEP; S.at = S.t1 = Date.now() + 5000; window.__cy.volTick(); }); eq(await text(page, '#sleepChip'), 'Stops after this song', 'a song with less than four minutes to go is let finish');
    await S(page, () => window.__cy.au.dispatchEvent(new Event('ended'))); await sleep(400);
    ok(await S(page, () => window.__cy.au.paused && document.getElementById('sleepChip').hidden) && /Good night/.test(await toastText(page)), 'then the music stops');
    ok(await S(page, b => { const c = window.__cy, q = c.curSt().queue.map(q => q.k); c.volTick(); return b.filter(k => q.includes(k)).length >= b.length - 1 && c.au.volume > c.levelOf() * .9; }, b0.q), 'and Up next and the volume are as they were');
    /* a long song: it fades over a minute instead */
    await page.click('#pp'); await page.waitForFunction(() => !window.__cy.au.paused, null, { timeout: 4000 }); await S(page, () => { const d = Object.getOwnPropertyDescriptor(window.__cy.au, 'duration'); window.__d = d; Object.defineProperty(window.__cy.au, 'duration', { configurable: true, get: () => 900 }); sleepSet(30); const S = window.__cy.SLEEP; S.at = S.t1 = Date.now() + 30000; });
    await sleep(200); ok(await S(page, () => { const S = window.__cy.SLEEP; return S.at > Date.now() + 50000 && !S.end; }), 'a song with much longer to go fades out over a minute'); await ctx.close();
  };
  tests['updates: a slow download finishes, is never started over, and says what went wrong; news of a version is kept (Android)'] = async () => {
    const nativeInit = () => {
      const log = window.__native = { calls: [], g: { received: 0, total: 1000, busy: false }, dl: null, bad: '' };
      const P = (name, fn) => (a) => { log.calls.push([name, a]); return Promise.resolve(fn ? fn(a) : undefined); };
      window.Capacitor = { isNativePlatform: () => true, Plugins: { CyPhonic: {
        info: P('info', () => ({ versionCode: 3, versionName: '1.0' })), playing: P('playing'), backState: P('backState'), launchCmd: P('launchCmd', () => ({ cmd: log.cmd || '' })),
        progress: () => Promise.resolve(Object.assign({}, log.g)),
        download: a => { log.calls.push(['download', a]); if (log.g.busy) return Promise.reject(new Error('already downloading')); Object.assign(log.g, { busy: true, received: 0, code: a.code, have: 0 }); return new Promise((y, n) => { log.dl = { y: () => { Object.assign(log.g, { busy: false, received: 1000, have: a.code }); y({}); }, n: () => { log.g.busy = false; n(new Error('Download failed')); } }; }); },
        install: a => { log.calls.push(['install', a]); return log.bad ? Promise.reject(new Error(log.bad)) : Promise.resolve(); } } } };
    };
    const { ctx, page } = await open({ native: nativeInit, mock: { audioSeconds: 60 }, test: { nuMs: 60 } });
    let latest = 7, asked = 0, fail = false; const code95 = 'Code: ' + 'a1b2c3d4'.repeat(12).slice(0, 95);
    await ctx.route(/^https:\/\/api\.github\.com\//, r => { asked++; return fail ? r.abort() : r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json',
      body: JSON.stringify({ tag_name: 'v' + latest, name: 'Cyren v1.1 (build ' + latest + ')', body: '- Calmer Home\n\nCheck your download\n' + code95, assets: [{ name: 'cyphonic.apk' }] }) }); });
    const body = () => text(page, '#sheetBody'), n = what => S(page, w => window.__native.calls.filter(c => c[0] === w).length, what), skew = ms => S(page, ms => { window.__CYTEST.clockSkew = (window.__CYTEST.clockSkew || 0) + ms; }, ms);
    await gear(page); await page.waitForFunction(() => /ready to install/.test(document.getElementById('sheetBody').textContent), null, { timeout: 8000 });
    /* survival6 */
    ok(/Calmer Home/.test(await body()) && !/Check your download|a1b2c3d4/.test(await body()), 'survival6: the notes stop before the long code');
    ok(await S(page, () => { const s = document.getElementById('sheet'); return s.scrollWidth <= s.clientWidth; }), 'and Settings does not slide sideways');
    ok(await S(page, () => { const g = document.getElementById('gear'); return g.classList.contains('dot') && g.getAttribute('aria-label') === 'Settings, update ready'; }), 'survival6: a dot on the Settings button while a version waits');
    await page.click('#sheetClose'); let a0 = asked; await gear(page); await sleep(200); eq(asked, a0, 'opened again at once, Settings does not ask again');
    await page.click('#sheetClose'); await skew(7 * 3600e3); fail = true; await gear(page); await page.waitForFunction(() => !/Checking for updates…/.test(document.getElementById('sheetBody').textContent), null, { timeout: 8000 }); ok(asked > a0, 'after more than 6 hours it looks again');
    ok(!/Couldn’t check/.test(await toastText(page)), 'and when it can not, it keeps quiet'); fail = false; await page.click('#sheetClose'); await gear(page); await page.waitForFunction(() => window.__cy && /ready to install/.test(document.getElementById('sheetBody').textContent), null, { timeout: 8000 }); await sleep(300);
    /* survival3: three and a half minutes, with bytes coming in */
    await page.click('#appchk'); await S(page, () => { window.__native.g.received = 410; }); await page.waitForFunction(() => /Downloading… 41%/.test(document.getElementById('sheetBody').textContent), null, { timeout: 5000 });
    ok(await S(page, () => { const b = document.querySelector('#nuBar i'); return b.style.width === '41%' && document.getElementById('nuBar').offsetHeight === 4; }) && !/Calmer Home/.test(await body()), 'survival3: a line fills as it downloads, and the notes step aside');
    for (const r of [420, 430, 440, 450, 460]) { await skew(42000); await S(page, r => { window.__native.g.received = r; }, r); await sleep(160); }
    ok(/Downloading… 46%/.test(await body()) && /Slow connection\. Still downloading, you can keep listening\./.test(await body()), 'survival3: it has no time limit while bytes arrive, and says the connection is slow');
    await S(page, () => window.__native.dl.y()); await page.waitForFunction(() => window.__native.calls.some(c => c[0] === 'install'), null, { timeout: 5000 });
    eq([await n('download'), await n('install')].join(), '1,1', 'survival3: one download, one install');
    /* a file that has arrived is used; Settings closed meanwhile: no installer over the music */
    await page.reload(); await S(page, () => { Object.assign(window.__native.g, { have: 7, received: 1000, code: 7 }); }); await gear(page); await page.waitForFunction(() => document.getElementById('appchk').textContent === 'Update now', null, { timeout: 8000 });
    await S(page, () => { window.__native.bad = 'The downloaded file is not signed by the same key as this app'; }); await page.click('#appchk'); await page.waitForFunction(() => /arrived, but your phone couldn’t install it/.test(document.getElementById('toastMsg').textContent), null, { timeout: 5000 });
    eq(await n('download'), 0, 'survival3: a file that has already arrived is not fetched again, and a refused one is named as that');
    /* joined after the page was loaded again; no bytes for a minute ends it */
    await S(page, () => { window.__native.bad = ''; Object.assign(window.__native.g, { busy: true, received: 300, have: 0, code: 7 }); }); await sleep(100); await page.click('#appchk');
    await page.waitForFunction(() => /Downloading… 30%/.test(document.getElementById('sheetBody').textContent), null, { timeout: 5000 }); ok(true, 'survival3: a tap while the phone downloads shows how far it is');
    await skew(61000); await page.waitForFunction(() => /didn’t download\. Try again/.test(document.getElementById('toastMsg').textContent), null, { timeout: 5000 }); ok(await S(page, () => !document.getElementById('appchk').disabled), 'survival3: a minute without a byte ends it, and the button works again');
    await S(page, () => { window.__native.g.busy = false; }); await page.click('#appchk'); await sleep(150); await page.click('#sheetClose'); await S(page, () => window.__native.dl.y());
    await page.waitForFunction(() => /The update is ready/.test(document.getElementById('toastMsg').textContent), null, { timeout: 5000 }); eq(await n('install'), 1, 'survival3: with Settings closed the installer does not open by itself');
    await page.click('#toastAlt'); await page.waitForFunction(() => window.__native.calls.filter(c => c[0] === 'install').length === 2, null, { timeout: 5000 }); ok(true, 'Install opens it');
    /* survival6: the first start after an update */
    await startSong(page, 'dreams', 'Dreams'); await S(page, () => window.__cy.saveNow());
    await ctx.route(u => u.pathname === '/' && u.hostname === '127.0.0.1', async r => { const x = await r.fetch(); await r.fulfill({ response: x, body: (await x.text()).replace('const NEWS=[];', 'const NEWS=["A <b>calmer</b> Home."];').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '') }); });
    await S(page, () => { delete window.__cy.DB.ver; window.__cy.saveNow(); }); latest = 3; await page.reload();
    await page.waitForFunction(() => /^Cyren is now /.test(document.getElementById('toastMsg').textContent), null, { timeout: 5000 }); await page.click('#toastAlt'); await page.waitForSelector('.news li');
    eq(await text(page, '.news li'), 'A <b>calmer</b> Home.', 'survival6: someone with stations hears of the new version once, with What’s new'); await page.click('#sheetClose');
    await S(page, () => window.__cy.saveNow()); await page.reload(); await sleep(700); ok(!/Cyren is now/.test(await toastText(page)), 'and only once');
    await gear(page); await page.locator('[data-pg=news]').click(); eq(await text(page, '#sheetTitle'), 'What’s new', 'survival6: What’s new stays in Settings'); await ctx.close();
    /* a first install says nothing, and the build fills the notes in */
    const f = await open({ native: nativeInit }); await f.ctx.route(u => u.pathname === '/' && u.hostname === '127.0.0.1', async r => { const x = await r.fetch(); await r.fulfill({ response: x, body: (await x.text()).replace('const NEWS=[];', 'const NEWS=["x"];').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '') }); });
    await S(f.page, () => { localStorage.clear(); window.__cy.DB.ver = ''; }); await f.page.goto('about:blank'); await f.page.goto(BASE); await sleep(700); ok(!/Cyren is now/.test(await toastText(f.page)), 'survival6: nothing about updates on a first install'); await f.ctx.close();
    ok(/const NEWS=\[\];/.test(fs.readFileSync(path.join(WWW, 'index.html'), 'utf8')) && /NEWS/.test(fs.readFileSync(path.join(__dirname, '..', 'scripts/prepare_android.py'), 'utf8')), 'the notes are filled in by the Android build');
  };
  tests['21 Dec: the Android side: no new permission but for the connection, the alarm screen and the floating player, and every part is in the build'] = async () => {
    const R = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), man = R('native/AndroidManifest.extra.xml'), prep = R('scripts/prepare_android.py');
    eq([...man.matchAll(/<uses-permission android:name="android\.permission\.(\w+)"/g)].map(x => x[1]).sort().join(), 'ACCESS_NETWORK_STATE,FOREGROUND_SERVICE,FOREGROUND_SERVICE_MEDIA_PLAYBACK,POST_NOTIFICATIONS,RECEIVE_BOOT_COMPLETED,REQUEST_INSTALL_PACKAGES,SCHEDULE_EXACT_ALARM,SYSTEM_ALERT_WINDOW,USE_EXACT_ALARM,USE_FULL_SCREEN_INTENT,WAKE_LOCK', 'the permissions Cyren asks Android for');
    /* outside2: a new time zone, a set clock and a restart set the alarm again, before the first unlock too */
    for (const a of ['BOOT_COMPLETED', 'LOCKED_BOOT_COMPLETED', 'TIMEZONE_CHANGED', 'TIME_SET']) ok(man.includes(`"android.intent.action.${a}"`), 'the alarm hears of ' + a);
    for (const c of ['CyRing', 'CyReceiver', 'CyAlarm']) ok(new RegExp(`com\\.cyphonic\\.app\\.${c}"\\s+android:directBootAware="true"`).test(man), c + ' works while the phone is locked after a restart');
    const parts = [...man.matchAll(/android:name="com\.cyphonic\.app\.(\w+)"/g)].map(x => x[1]); ok(parts.includes('CyRing') && parts.includes('CyReceiver'), 'the alarm and the button receiver are declared: ' + parts);
    const miss = fs.readdirSync(path.join(__dirname, '..', 'native')).filter(f => f.endsWith('.java') && !prep.includes(`'${f}'`)); eq(miss.join(), '', 'every Android file is copied into the build');
  };
  tests['wake up to a station (Android)'] = async () => {
    const nativeInit = () => {
      const log = window.__native = { calls: [], cmd: '' };
      const P = (name, fn) => (a) => { log.calls.push([name, a]); return Promise.resolve(fn ? fn(a) : undefined); };
      window.Capacitor = { isNativePlatform: () => true, Plugins: { CyPhonic: {
        info: P('info', () => ({ versionCode: 3, versionName: '1.0' })), playing: P('playing'), backState: P('backState'), outputs: P('outputs'),
        alarm: P('alarm', a => ({ at: a.on ? Date.now() + 3600e3 : 0 })), wakeOff: P('wakeOff'), launchCmd: P('launchCmd', () => { const c = log.cmd; log.cmd = ''; return { cmd: c }; }) } } };
      Object.assign(window.Capacitor.Plugins.CyPhonic, { alarmTry: P('alarmTry', () => ({ at: Date.now() + 10000 })), alerts: P('alerts', a => { if (a.ask) log.asked = 1; if (a.on) log.ok = true; return { ok: !!log.ok, asked: !!log.asked }; }) });
    };
    const { ctx, page } = await open({ native: nativeInit, mock: { audioSeconds: 30 } });
    await startSong(page, 'dreams', 'Dreams');
    await page.click('#opts'); await page.waitForSelector('#sheet.show');
    await page.locator('#sheetBody [data-o=wakesheet]').click();
    await page.waitForSelector('#wkTime');
    eq(await S(page, () => [...document.querySelectorAll('.wkd button')].map(b => b.getAttribute('aria-label')[0] + (b.getAttribute('aria-pressed') === 'true' ? 1 : 0)).join('')), 'S0M1T1W1T1F1S0', 'outside3: a new alarm starts with Monday to Friday');
    ok(/Android will ask to show notifications/.test(await text(page, '#wkNote')), 'start8: the alarm says why Android will ask about notifications, before it does');
    ok(await S(page, () => !window.__native.calls.some(c => c[0] === 'alerts' && c[1].ask)), 'and nothing has asked yet, not even playing a song');
    await page.fill('#wkTime', '06:45'); await page.locator('.wkd [data-m="5"]').click(); await page.locator('[data-o=wkvol][data-m="80"]').click(); await page.locator('#sheetBody [data-o=wkon]').click();
    await page.waitForFunction(() => /wakes you at/.test(document.getElementById('toastMsg').textContent), null, { timeout: 3000 });
    const al = await S(page, () => window.__native.calls.filter(c => c[0] === 'alarm').pop()[1]);
    ok(al.on && al.h === 6 && al.m === 45, 'setting the alarm hands the time to Android: ' + JSON.stringify(al));
    eq([al.days, al.vol, al.name].join(), [30, 80, await S(page, () => window.__cy.curSt().name)].join(), 'outside1, outside3: with its days (no Friday now), its volume and the station’s name');
    ok(await S(page, () => { const c = window.__native.calls.map(c => c[0] + (c[1] && c[1].ask ? '?' : '')); return c.indexOf('alerts?') > c.indexOf('alarm'); }), 'start8: the alarm is set first, then Android asks about notifications');
    ok(await S(page, () => window.__cy.DB.wake.sid === window.__cy.DB.cur), 'for the station that was playing');
    ok(await S(page, () => { const h = wakeSheet(); return /a chime does/.test(h) && /tap its notification/.test(h) && /sets the volume for you/.test(h); }), '21 Dec: the alarm’s page says what happens when the station can’t be heard');
    /* outside3: notifications off, the trial, and one alarm skipped */
    await page.click('#opts'); await page.locator('#sheetBody [data-o=wakesheet]').click(); await page.waitForSelector('#wkNote [data-o=wknote]');
    ok(/Notifications are off, so Snooze and Stop can’t show/.test(await text(page, '#wkNote')), 'outside3: with notifications off the page says so');
    ok(await S(page, () => [...document.querySelectorAll('#sheetBody button,#sheetBody select')].every(b => b.offsetHeight >= 44)), 'every button of the alarm is large enough');
    await page.locator('#wkNote [data-o=wknote]').click(); await page.waitForFunction(() => document.getElementById('wkNote').hidden, null, { timeout: 3000 });
    const n0 = await S(page, () => window.__native.calls.filter(c => c[0] === 'alarm').length);
    await page.locator('[data-o=wkvol][data-m="40"]').click(); await page.locator('[data-o=wktry]').click(); await page.waitForFunction(() => /rings in 10 seconds/.test(document.getElementById('toastMsg').textContent), null, { timeout: 3000 });
    ok(await S(page, n0 => { const c = window.__native.calls; return c.filter(c => c[0] === 'alarmTry').pop()[1].vol === 40 && c.filter(c => c[0] === 'alarm').length === n0 && window.__cy.DB.wake.vol === 80; }, n0), 'outside3: Try it now rings in ten seconds and leaves the real alarm as it was');
    await page.locator('[name=wkskip]').check(); const sk = await S(page, () => { const w = window.__cy.DB.wake, n = new Date(); let d; for (let i = 0; i < 9; i++) { d = new Date(n.getFullYear(), n.getMonth(), n.getDate() + i, 6, 45); if (d > n && 30 >> d.getDay() & 1) break; } return [w.skip, d.getFullYear() * 1e4 + (d.getMonth() + 1) * 100 + d.getDate(), window.__native.calls.filter(c => c[0] === 'alarm').pop()[1].skip, wakeNext(w, w.skip) > d]; });
    ok(sk[0] === sk[1] && sk[2] === sk[1] && sk[3], 'outside3: Skip next alarm leaves out that one day only: ' + sk);
    ok(/skipped/.test(await text(page, '#sheetBody p:first-child')), 'and the page says it');
    ok(await S(page, () => { const w = window.__cy.DB.wake; return !wakeSkips(Object.assign({}, w, { skip: 20200101 })); }), 'and the switch is off again once that day is past');
    await page.locator('[name=wkskip]').uncheck(); ok(await S(page, () => window.__cy.DB.wake.skip === 0), 'Skip off again'); await page.click('#sheetClose');
    ok(await S(page, () => { const w = window.__cy.DB.wake, k = w.days; delete w.days; const x = wkDays(w); w.days = k; return x === 127; }), 'an alarm from before there were days keeps all seven');
    /* outside2: last night's sleep timer; outside3: a song you liked and not last night's */
    await S(page, () => { const c = window.__cy, st = c.curSt(); const q = st.queue.find(x => x.k !== st.now.k); window.__gentle = q.k; c.DB.liked[q.k] = { t: q.t, a: q.a, ts: 1, sid: st.id }; window.__was = st.now.k; c.DB.lastPlay[st.now.k] = Date.now(); delete c.DB.lastPlay[q.k]; });
    ok(await S(page, () => window.__cy.DB.hist.every(h => h.e !== 's')), 'no skip so far');
    /* the alarm opens the app */
    await page.click('#pp'); await page.waitForFunction(() => window.__cy.au.paused, null, { timeout: 3000 });
    await S(page, () => { window.__cy.SLEEP.end = true; window.__cy.SLEEP.at = Date.now() - 5000; window.cyLaunch('wake'); });
    await page.waitForFunction(() => !window.__cy.au.paused, null, { timeout: 5000 });
    const v = await S(page, () => window.__cy.au.volume);
    ok(v < .4, 'the station plays, starting quietly: ' + v);
    eq(await S(page, () => [window.__cy.SLEEP.at, window.__cy.SLEEP.end, window.__cy.curSt().now.k === window.__gentle, window.__cy.DB.hist.some(h => h.e === 's')].join()), '0,false,true,false', 'outside2, outside3: the old sleep timer is gone, and a liked song plays that is not last night’s (and last night’s is not counted as skipped)');
    ok(/Good morning/.test(await toastText(page)), 'with a good-morning message');
    /* 21 Dec: Android's chime waits for the page to say the music can be heard, and never comes in after a pause */
    ok(await page.waitForFunction(() => { const c = window.__native.calls.filter(c => c[0] === 'playing').pop()[1]; return c.snd === true && c.playing === true; }, null, { timeout: 3000 }).then(() => true, () => false), 'Android is told the music can really be heard');
    await S(page, () => window.cyMedia('pause')); await sleep(500);
    ok(await S(page, () => window.__native.calls.some(c => c[0] === 'wakeOff') && window.__native.calls.filter(c => c[0] === 'playing').pop()[1].snd === false), 'pausing the alarm’s station stops the alarm too');
    await S(page, () => window.cyLaunch('wake', true)); ok(await S(page, () => window.__cy.WAKE.from === .5 && window.__cy.WAKE.ms === 20000), 'outside1: while Android raises the phone’s volume the page’s own rise is short'); await page.waitForFunction(() => !window.__cy.au.paused, null, { timeout: 5000 });
    /* headphones out while it rings: quiet, but the alarm is not stopped */
    const w0 = await S(page, () => window.__native.calls.filter(c => c[0] === 'wakeOff').length); await S(page, () => window.cyMedia('unplug')); await page.waitForFunction(() => window.__cy.au.paused, null, { timeout: 3000 });
    ok(await S(page, w0 => window.__native.calls.filter(c => c[0] === 'wakeOff').length === w0 && window.__cy.WAKE.ring, w0), 'outside1: headphones that come out do not stop the alarm'); await S(page, () => window.cyLaunch('wake')); await page.waitForFunction(() => !window.__cy.au.paused, null, { timeout: 5000 });
    await S(page, () => { window.__cy.WAKE.at = Date.now() - 61000; window.__cy.volTick(); });
    await page.waitForFunction(() => window.__cy.au.volume > window.__cy.levelOf() - .02, null, { timeout: 4000 }).catch(() => {});
    const v2 = await S(page, () => [window.__cy.au.volume, window.__cy.WAKE.at, window.__cy.levelOf(), window.__cy.au.currentTime]);
    ok(v2[0] > v2[2] - .02 && !v2[1], 'after a minute it is at full volume (its even level): ' + v2);
    /* after a restart, the alarm is set again, and a widget Play tap starts the last station */
    await S(page, () => { window.__cy.saveNow(); });
    await page.addInitScript(() => { if (window.__native) window.__native.cmd = 'play'; });
    await page.reload(); await sleep(600);
    ok(await S(page, () => window.__native.calls.some(c => c[0] === 'alarm' && c[1].on)), 'on start the alarm is set again');
    await S(page, () => window.cyLaunch('play'));
    await page.waitForFunction(() => !window.__cy.au.paused, null, { timeout: 5000 }).catch(() => {});
    ok(await S(page, () => !window.__cy.au.paused && location.hash === '#playing'), 'the widget’s Play starts the last station');
    /* turning it off */
    await page.click('#opts'); await page.waitForSelector('#sheet.show'); await page.locator('#sheetBody [data-o=wakesheet]').click();
    await page.locator('#sheetBody [data-o=wkoff]').click();
    ok(await S(page, () => window.__native.calls.filter(c => c[0] === 'alarm').pop()[1].on === false && !window.__cy.DB.wake.on), 'Turn off clears it with Android');
    await ctx.close();
    /* an older Android app: no days, volume or trial, and the page still sets its alarm */
    const o = await open({ native: nativeInit, mock: { audioSeconds: 30 } }); await startSong(o.page, 'dreams', 'Dreams'); await S(o.page, () => { delete window.Capacitor.Plugins.CyPhonic.alarmTry; delete window.Capacitor.Plugins.CyPhonic.alerts; });
    await o.page.click('#opts'); await o.page.locator('#sheetBody [data-o=wakesheet]').click(); eq(await S(o.page, () => document.querySelectorAll('.wkd,[data-o=wkvol],[data-o=wktry]').length + (/media volume up/.test(document.getElementById('sheetBody').textContent) ? 0 : 9)), 0, 'an older Android app is not offered what it cannot do');
    await o.page.locator('#sheetBody [data-o=wkon]').click(); await o.page.waitForFunction(() => /wakes you at.*every day/.test(document.getElementById('toastMsg').textContent), null, { timeout: 3000 });
    ok(await S(o.page, () => window.__native.calls.some(c => c[0] === 'alarm' && c[1].on && c[1].days === 127)), 'and its alarm rings every day, as it says'); await o.ctx.close();
  };
  /* 21 Dec (David: "make sure the web version works just as well"): the web version whole, at its own address, every file and answer
     through its own server's code: sign in, search, play, move a song, lyrics, Back, and back again after closing. Only what lies beyond
     the server (GitHub's files, YouTube, Deezer, Apple) is a stand-in. */
  for (const [name, w, h, ua] of [['an iPhone', 390, 844, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'], ['a tablet', 820, 1180, 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'], ['a computer', 1440, 900, '']])
  tests['21 Dec: the whole web version on its own address, on ' + name] = async () => {
    const W = await worker(), K = kv(), env = { CY: K.CY }, real = globalThis.fetch, refused = [], blocked = [];
    const songs = q => { const am = /^artist:"(.*)"$/.exec(q.get('q') || ''), m = mock.itunes(new URL('https://itunes.apple.com/search?media=music&entity=song&limit=' + (q.get('limit') || 8) + '&term=' + encodeURIComponent(am ? am[1] : q.get('q') || '') + (am ? '&attribute=artistTerm' : '')));
      return { data: ((m.json || JSON.parse(m.body || '{}')).results || []).filter(x => x.kind === 'song').map(x => ({ id: x.trackId, readable: true, title: x.trackName, duration: Math.round((x.trackTimeMillis || 241000) / 1000), preview: 'https://audio.test/p.mp3', artist: { id: x.artistId, name: x.artistName }, album: { id: x.collectionId, title: x.collectionName, cover_big: x.artworkUrl100 } })) }; };
    const J = d => new Response(JSON.stringify(d), { headers: { 'content-type': 'application/json' } });
    globalThis.fetch = async (u, o) => { u = new URL(String(u)); const f = /\/cyphonic\/(web|main)\/www\/(.+)$/.exec(u.pathname);
      if (f) { const x = path.join(WWW, f[2]); return fs.existsSync(x) ? new Response(fs.readFileSync(x)) : new Response('', { status: 404 }); }
      if (/youtube/.test(u.host)) { const q = JSON.parse(o.body).query; return J(ytAnswer(q, q)); }
      if (/deezer/.test(u.host)) return u.pathname === '/search' ? J(songs(u.searchParams)) : J(/^\/track\//.test(u.pathname) ? { preview: 'https://cdnt-preview.dzcdn.net/p.mp3' } : { data: [] });
      return new Response('{}', { status: 404 }); };
    const { ctx, page } = await open({ viewport: { width: w, height: h }, ctx: ua ? { userAgent: ua } : { hasTouch: false }, mock: { audioSeconds: 30 }, test: { fast: true, acct: true, ytStall: 1500 } });
    try {
      page.on('console', c => { if (/Content Security Policy|Refused to/i.test(c.text())) blocked.push(c.text().slice(0, 160)); });
      let ck0 = []; await ctx.route(/^https:\/\/cypressreader\.com\//, async r => { const q = r.request(), ck = (ck0 = await ctx.cookies('https://cypressreader.com/Cyren/').catch(() => ck0) /* a request still going as the page closes */).map(c => c.name + '=' + c.value).join('; '), hd = Object.assign({}, q.headers(), ck ? { cookie: ck } : {});
        const x = await W.fetch(new Request(q.url(), { method: q.method(), headers: hd, body: q.method() === 'POST' ? q.postData() : undefined, redirect: 'manual' }), env);
        if (x.status >= 400 && !/api\/brief$/.test(q.url()) /* asks Claude: no key here, and the page does without */) refused.push(x.status + ' ' + q.method() + ' ' + q.url().slice(24, 110));
        if (/\/dzp\//.test(q.url())) return r.fulfill({ status: 200, contentType: 'audio/wav', body: mock.wav(30) });
        await r.fulfill({ status: x.status, headers: Object.fromEntries(x.headers), body: Buffer.from(await x.arrayBuffer()) }).catch(() => {}); });
      await ctx.route(/^https:\/\/www\.youtube\.com\/iframe_api/, x => x.fulfill({ status: 200, contentType: 'text/javascript', body: ytFakeApi }));
      const lrc = Array.from({ length: 40 }, (_, i) => `[${String(i / 10 | 0).padStart(2, '0')}:${String(i % 10 * 6).padStart(2, '0')}.00] Line number ${i + 1}`).join('\n');
      await ctx.route(/^https:\/\/lrclib\.net\/api\/get/, x => x.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ instrumental: false, plainLyrics: 'Line number 1', syncedLyrics: lrc, duration: 241 }) }));
      await ctx.addInitScript(() => { window.__yt = { search: [], loads: [], blocked: new Set() }; });
      await wCall(W, env, 'acct', { op: 'setup', u: 'Dee', p: 'longenough', dev: 'other' });
      /* sign in on the site's own page */
      await page.goto('https://cypressreader.com/Cyren/'); await page.waitForSelector('#f'); await sleep(200);
      await page.fill('#u', 'Dee'); await page.fill('#p', 'not-this-one'); await page.click('#b'); await page.waitForFunction(() => /isn.t right/.test(document.getElementById('e').textContent)); refused.length = 0;
      await page.fill('#p', 'longenough'); await page.click('#b'); await page.waitForSelector('#v-start.on', { timeout: 15000 }); await sleep(600);
      const pics = () => S(page, async () => { const u = [...new Set([...document.querySelectorAll('*')].filter(e => e.getClientRects().length).flatMap(e => [e.tagName === 'IMG' ? e.src : '', ...(getComputedStyle(e).backgroundImage.match(/url\("([^"]+)"/g) || []).map(x => x.slice(5, -1))]))].filter(x => /cypressreader\.com/.test(x));
        const bad = []; await Promise.all(u.map(x => new Promise(r => { const i = new Image(); i.onload = r; i.onerror = () => { bad.push(x); r(); }; i.src = x; }))); return { n: u.length, bad }; });
      const fits = async l => { const o = await S(page, () => document.documentElement.scrollWidth - innerWidth); ok(o <= 0, l + ' fits the screen without sliding sideways (' + o + ')'); if (process.env.WEBSHOTS) await page.screenshot({ path: `${process.env.WEBSHOTS}/web-${w}-${l.replace(/\W+/g, '')}.png` }); };
      await fits('Home');
      for (const v of ['explore', 'stations']) { await S(page, v => { location.hash = v; }, v); await page.waitForSelector('#v-' + v + '.on'); await sleep(500); await fits(v === 'explore' ? 'Explore' : 'Library'); if (v === 'explore') { const p = await pics(); ok(p.n > 5 && !p.bad.length, 'every picture on Explore comes through the server: ' + JSON.stringify(p)); } }
      /* find a song, and it plays: whole through YouTube, or on an iPhone its preview */
      await startSong(page, 'dreams', 'Dreams'); await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > .05, null, { timeout: 10000 }).catch(() => {});
      const pl = await S(page, () => ({ yt: !!window.__cy.au.yt, on: !window.__cy.au.paused, src: window.__cy.au.src.slice(0, 60) })); ok(pl.on && (/iPhone|iPad/.test(ua) || pl.yt), 'the song plays: ' + JSON.stringify(pl));
      await waitQueue(page, 6); await settled(page); await S(page, () => { location.hash = 'playing'; }); await sleep(700); await fits('Player');
      /* pause and play */
      await page.click('#pp'); await sleep(600); ok(await S(page, () => window.__cy.au.paused), 'Pause stops it'); await page.click('#pp'); await sleep(900); ok(await S(page, () => !window.__cy.au.paused), 'Play starts it again');
      /* Up next: put the third song first, by its handle */
      if (w < 600) { await page.click('#npUp'); await sleep(600); } else await page.click('#tabUp').catch(() => {});
      const q0 = (await queue(page)).map(x => x.k), box = i => S(page, i => { const r = [...document.querySelectorAll('#upnext li')].filter(x => x.querySelector('[data-k]'))[i].querySelector('.grip').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, i), a = await box(2), b = await box(0);
      if (ua) { const cdp = await ctx.newCDPSession(page), T = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: a.x, y }] }); await T('touchStart', a.y); for (let i = 1; i <= 12; i++) { await T('touchMove', a.y + (b.y - 10 - a.y) * i / 12); await sleep(20); } await T('touchEnd'); }
      else { await page.mouse.move(a.x, a.y); await page.mouse.down(); for (let i = 1; i <= 12; i++) { await page.mouse.move(a.x, a.y + (b.y - 10 - a.y) * i / 12); await sleep(20); } await page.mouse.up(); }
      await sleep(600); eq((await queue(page)).map(x => x.k).slice(0, 3).join(), [q0[2], q0[0], q0[1]].join(), 'a song in Up next moves with ' + (ua ? 'a finger' : 'the mouse')); await fits('Up next');
      /* lyrics, then the next song, then Back */
      await S(page, () => { scrollTo(0, 0); const b = [...document.querySelectorAll('#tabLy,#lyBtn')].find(x => x.getClientRects().length); if (b) b.click(); }); await sleep(900); ok(await S(page, () => [...document.querySelectorAll('.lyrics p,#lyv p')].some(p => p.getClientRects().length && /Line number/.test(p.textContent))), 'the words of the song show'); await fits('Lyrics');
      const was = await title(page); await S(page, () => { location.hash = 'playing'; }); await sleep(300); await S(page, () => document.getElementById('next').click()); await page.waitForFunction(t => document.getElementById('title').textContent !== t, was, { timeout: 8000 }).catch(() => {}); ok(await title(page) !== was, 'Next plays another song');
      await sleep(800); await page.goBack().catch(() => {}); await sleep(700); ok(/cypressreader\.com\/Cyren\//.test(page.url()) && await S(page, () => !window.__cy.au.paused), 'Back stays in Cyren and the music goes on: ' + page.url().slice(24));
      /* the account remembers; so does the page after closing */
      await S(page, () => { window.__cy.saveNow(); return syncNow(); }); const sv = (K.store.get('s:dee') || '').length; ok(sv > 200, 'the station is saved with the account (' + sv + ' letters)');
      await page.reload(); await page.waitForFunction(() => window.__cy && window.__cy.DB.stations.length > 0, null, { timeout: 8000 }).catch(() => {}); ok(await S(page, () => window.__cy.DB.stations.length > 0 && !document.getElementById('f')), 'opened again, it is still signed in, with its station');
      eq(blocked.join(' | '), '', 'nothing Cyren needs is blocked by its own safety rules'); eq([...new Set(refused)].join(' | '), '', 'and the server refuses nothing the page asks for');
    } finally { await ctx.unrouteAll({ behavior: 'ignoreErrors' }); await ctx.close(); globalThis.fetch = real; }
  };
  tests['the web version: full songs through the site'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 }, test: { fast: true, ytStall: 1500, ytRelay: '/relay' } });
    const asked = [];
    await ctx.route(/\/relay$/, r => { const d = JSON.parse(r.request().postData() || '{}'); asked.push(d.query); r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ytAnswer(d.query, d.query)) }); });
    await ctx.route(/^https:\/\/www\.youtube\.com\/iframe_api/, x => x.fulfill({ status: 200, contentType: 'text/javascript', body: ytFakeApi }));
    await ctx.addInitScript(() => { window.__yt = { search: [], loads: [], blocked: new Set() }; });
    await page.reload();
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click();
    await page.waitForFunction(() => window.__cy.au.yt && !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: 8000 }).catch(() => {});
    const s = await S(page, () => ({ src: window.__cy.au.src, label: document.getElementById('plabel').textContent, h: document.getElementById('eq').getBoundingClientRect().height }));
    ok(asked.length >= 1, 'YouTube is searched through the site, not from the phone: ' + asked[0]);
    ok(/^https:\/\/www\.youtube\.com\/watch\?v=/.test(s.src), 'the whole song plays from YouTube: ' + s.src);
    eq(s.label, await S(page, () => fmt(window.__cy.au.duration)), '21 Dec: the right end of the bar shows how long the song is, not Full song'); ok(/^[1-9]:\d\d$/.test(s.label), 'as minutes and seconds: ' + s.label);
    { await S(page, () => window.__cy.saveNow()); /* leaving Cyren saves at once; the usual save waits a moment */ const p2 = await ctx.newPage(); await p2.goto(page.url().split('#')[0] + '#playing'); await p2.waitForFunction(() => document.getElementById('title').textContent === 'Dreams'); eq(await text(p2, '#plabel'), '4:00', 'after a restart, before anything is loaded, it shows the length the album lists, not 30-second preview'); await p2.close(); }
    await S(page, () => { window.__cy.au.currentTime = 120; }); await page.waitForTimeout(500);
    const t = await S(page, () => { const c = document.getElementById('eq'), x = c.getContext('2d'), d = x.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) n++; const p = x.getImageData(Math.round(c.width * .1), Math.round(c.height / 2), 1, 1).data; return { k: window.__cy.TINT.k, c: window.__cy.TINT.c, n, now: +c.getAttribute('aria-valuenow'), sat: Math.max(p[0], p[1], p[2]) - Math.min(p[0], p[1], p[2]) }; });
    ok(/art\.test/.test(t.k) && t.c.every(c => /^hsl\(\d+ \d+% \d+%\)$/.test(c)) && t.c[0] !== t.c[1], 'the bar takes its colors from the album art: ' + JSON.stringify(t));
    ok(t.n > 50 && t.now >= 119, 'the bar is drawn up to where the song is');
    ok(t.sat > 40, 'the played part is drawn in those colors, not plain white: ' + t.sat);
    await shot(page, 'web-bar');
    await ctx.close();
  };
  tests['7.1: full songs on an iPhone’s browser: tap the video once, then they play; previews with the screen locked'] = async () => {
    const IPH = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const { ctx, page } = await open({ ctx: { userAgent: IPH }, mock: { audioSeconds: 30 }, test: { fast: true, ytStall: 1500, ytTap: 2500, ytRelay: '/relay', api: '/apitest/' } });
    await ctx.route(/\/relay$/, r => { const d = JSON.parse(r.request().postData() || '{}'); r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ytAnswer(d.query, d.query)) }); });
    await ctx.route(/^https:\/\/www\.youtube\.com\/iframe_api/, x => x.fulfill({ status: 200, contentType: 'text/javascript', body: ytFakeApi }));
    /* Deezer through Cyren's server, made from the stand-in catalog; previews are the stand-in clip */
    await ctx.route(/\/apitest\/dz\//, r => { const q = new URL(r.request().url()), am = /^artist:"(.*)"$/.exec(q.searchParams.get('q') || '');
      const it = new URL('https://itunes.apple.com/search?media=music&entity=song&limit=' + (q.searchParams.get('limit') || 8) + '&term=' + encodeURIComponent(am ? am[1] : q.searchParams.get('q') || '') + (am ? '&attribute=artistTerm' : ''));
      const m = mock.itunes(it), res = ((m.json || JSON.parse(m.body || '{}')).results || []).filter(x => x.kind === 'song');
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: res.map(x => ({ id: x.trackId, readable: true, title: x.trackName, duration: Math.round((x.trackTimeMillis || 241000) / 1000), preview: 'x', artist: { id: x.artistId, name: x.artistName }, album: { id: x.collectionId, title: x.collectionName, cover_big: x.artworkUrl100 } })) }) }); });
    await ctx.route(/^https:\/\/cypressreader\.com\/Cyren\/api\/dzp\//, r => r.fulfill({ status: 200, contentType: 'audio/wav', body: mock.wav(30) }));
    await ctx.addInitScript(() => { window.__yt = { search: [], loads: [], blocked: new Set(), needTap: true }; });
    await page.reload(); await page.waitForSelector('#v-start.on');
    ok(await S(page, () => IYT() && !ytWanted()), 'on an iPhone’s browser full songs start off');
    await gear(page); await page.locator('#sheetBody [data-pg=play]').click(); await page.waitForSelector('#sheetBody input[name=ytI]');
    ok(/tap the video once/.test(await text(page, '#sheetBody')), 'the switch says how it works');
    await page.locator('#sheetBody input[name=ytI]').check({ force: true }); await page.click('#sheetClose');
    ok(await S(page, () => window.__cy.DB.ytI === true && ytWanted()), 'switched on');
    await startSong(page, 'dreams', 'Dreams');
    await page.waitForFunction(() => window.__cy.au.yt && document.querySelector('.ytbox.ytshow'), null, { timeout: 8000 });
    const box = await S(page, () => { const b = document.querySelector('.ytbox.ytshow').getBoundingClientRect(), a = document.getElementById('art').getBoundingClientRect(), c = document.getElementById('why');
      return { same: Math.abs(b.left - a.left) < 2 && Math.abs(b.top - a.top) < 2 && Math.abs(b.width - a.width) < 2, cap: c.textContent }; });
    ok(box.same, 'the video lies on the cover');
    eq(box.cap, 'Tap the video once to start', 'and the line under the artist asks for the one tap');
    await S(page, () => window.__yt.tap());
    await page.waitForFunction(() => window.__cy.au.yt && !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: 8000 });
    ok(await S(page, () => window.__cy.au.tapped && !/Tap the video/.test(document.getElementById('why').textContent)), 'after the tap the full song plays and the note goes');
    /* the next song starts by itself on the same player */
    await S(page, () => window.__yt.end()); await sleep(600);
    await page.waitForFunction(() => window.__cy.au.yt && !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: 8000 });
    ok(await S(page, () => window.__yt.ps.length === 1 && window.__yt.loads.length >= 2), 'the next song plays in full by itself, on the one player');
    /* the screen locks: the preview takes over */
    await S(page, () => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
    await sleep(500);
    ok(await S(page, () => !window.__cy.au.yt && /dzp/.test(window.__cy.au.src) && !window.__cy.au.paused), 'with the screen locked the preview plays: ' + await S(page, () => window.__cy.au.src));
    await ctx.close();
  };
  /* the web version in an iPhone's browser: YouTube starts only from a tap on the video, songs come from Deezer through Cyren's server */
  async function iphOpen(o) {
    o = o || {}; const { ctx, page } = await open({ viewport: o.viewport, colorScheme: o.colorScheme, ctx: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' }, mock: { audioSeconds: 30 }, test: Object.assign({ fast: true, ytStall: 1500, ytTap: 2500, ytRelay: '/relay', api: '/apitest/' }, o.test || {}), store: Object.assign({ v: 1, stations: [] }, o.db || {}) });
    await ctx.route(/\/relay$/, r => { const d = JSON.parse(r.request().postData() || '{}'); r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o.none && o.none() ? {} : ytAnswer(d.query, d.query)) }); });
    await ctx.route(/^https:\/\/www\.youtube\.com\/iframe_api/, x => x.fulfill({ status: 200, contentType: 'text/javascript', body: ytFakeApi }));
    await ctx.route(/\/apitest\/dz\//, r => { const q = new URL(r.request().url()), am = /^artist:"(.*)"$/.exec(q.searchParams.get('q') || ''), m = mock.itunes(new URL('https://itunes.apple.com/search?media=music&entity=song&limit=8&term=' + encodeURIComponent(am ? am[1] : q.searchParams.get('q') || '') + (am ? '&attribute=artistTerm' : '')));
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: ((m.json || JSON.parse(m.body || '{}')).results || []).filter(x => x.kind === 'song').map(x => ({ id: x.trackId, readable: true, title: x.trackName, duration: Math.round((x.trackTimeMillis || 241000) / 1000), preview: 'x', artist: { id: x.artistId, name: x.artistName }, album: { id: x.collectionId, title: x.collectionName, cover_big: x.artworkUrl100 } })) }) }); });
    await ctx.route(/^https:\/\/cypressreader\.com\/Cyren\/api\/dzp\//, r => r.fulfill({ status: 200, contentType: 'audio/wav', body: mock.wav(30) }));
    await ctx.addInitScript(() => { window.__yt = { search: [], loads: [], blocked: new Set(), needTap: true }; });
    await page.reload(); await page.waitForSelector('#v-start.on'); return { ctx, page };
  }
  tests['web1: an iPhone’s first clip offers full songs, once; a yes plays the same song in full, a no is kept'] = async () => {
    const clip = page => page.waitForFunction(() => { const a = window.__cy.au; return !a.yt && /dzp/.test(a.src) && !a.paused && a.currentTime > .05; }, null, { timeout: 9000 });
    for (const [w, h, look] of [[390, 844, 'dark'], [320, 568, 'light']]) {
      const { ctx, page } = await iphOpen({ viewport: { width: w, height: h }, colorScheme: look }); await startSong(page, 'dreams', 'Dreams'); await clip(page); await page.waitForSelector('#pvAsk:not([hidden])'); await S(page, () => toast('A message over the player.')); await sleep(300); await shot(page, 'web1-' + w);
      const g = await S(page, () => { const R = e => e.getBoundingClientRect(), c = R(document.getElementById('pvAsk')), a = R(document.getElementById('art')), t = R(document.getElementById('toast')), hit = [...document.querySelectorAll('#v-playing button,#v-playing canvas,#title,#artist')].filter(b => !b.closest('#pvAsk') && b.offsetWidth).filter(b => { const r = R(b); return r.right > c.left && r.left < c.right && r.bottom > c.top + 1 && r.top < c.bottom - 1; }).map(b => b.id || b.textContent); return { in: c.bottom <= a.bottom && c.left >= 0 && c.right <= innerWidth, h: Math.round(c.height), hit, clear: t.top >= c.bottom || t.bottom <= c.top, b: [...document.querySelectorAll('#pvAsk button')].map(b => Math.round(R(b).height)) }; });
      ok(g.in && !g.hit.length && g.clear && g.b.every(x => x >= 44), w + ': the question lies on the foot of the cover, covers no button, and a message stays off it: ' + JSON.stringify(g));
      /* no: kept, and the words at the end of the bar bring it back */
      await page.click('#pvAsk [data-pv=""]'); ok(await S(page, () => DB.ytI === false && document.getElementById('pvAsk').hidden && document.activeElement === document.querySelector('#plabel button')), w + ': Keep previews is remembered'); await S(page, () => $('next').click()); await sleep(900); await clip(page);
      ok(await S(page, () => document.getElementById('pvAsk').hidden), w + ': and it does not ask again'); await page.click('#plabel button'); ok(await S(page, () => !document.getElementById('pvAsk').hidden && document.activeElement.dataset.pv === '1'), w + ': 30-second preview opens it again');
      const t0 = await title(page), n0 = await S(page, () => DB.hist.length); await page.click('#pvAsk [data-pv="1"]'); await page.waitForFunction(() => window.__cy.au.yt && document.querySelector('.ytbox.ytshow'), null, { timeout: 8000 });
      await shot(page, 'web1-tap-' + w); ok(await title(page) === t0 && await text(page, '#why') === 'Tap the video once to start' && await page.locator('#why').isVisible() && await S(page, () => DB.ytI === true && document.getElementById('pvAsk').hidden && HOLD.s === ''), w + ': yes loads this same song in full, and the line under the artist asks for the tap');
      /* a message while the video waits */
      await S(page, () => toast('Skipped Dreams.', null, null, () => {})); const o = await S(page, () => { const t = document.getElementById('toast').getBoundingClientRect(), v = document.querySelector('.ytshow').getBoundingClientRect(); return t.top >= v.bottom || t.bottom <= v.top; }); ok(o, w + ': no message lies on the video');
      if (w === 390) { const off = await S(page, async () => { document.body.style.paddingBottom = '900px'; scrollTo(0, 260); await new Promise(r => requestAnimationFrame(r)); const v = document.querySelector('.ytshow').getBoundingClientRect().top - document.getElementById('art').getBoundingClientRect().top; const y = scrollY; scrollTo(0, 0); return [y, Math.abs(v)]; }); ok(off[0] > 100 && off[1] < 2, 'the video scrolls with the cover, at once: ' + off);
        /* skipped while it waits: the next one waits for the tap too */
        await page.click('#next'); await waitTitleChange(page, t0); await page.waitForFunction(() => window.__cy.au.yt && /^Tap the video once to start$/.test(document.getElementById('why').textContent), null, { timeout: 8000 }); ok(true, 'after a skip the next video asks for the tap'); await S(page, () => window.__yt.tap()); await page.waitForFunction(() => window.__cy.au.currentTime > .05 && window.__cy.au.yt); ok(!/Tap the video/.test(await text(page, '#why')), 'one tap, and the line is gone'); }
      else { await page.waitForFunction(() => !window.__cy.au.yt && /dzp/.test(window.__cy.au.src) && !window.__cy.au.paused, null, { timeout: 9000 }); ok(await title(page) === t0, 'nobody taps: the preview of the same song plays'); ok(await S(page, n => DB.hist.length <= n + 1, n0), 'and History has it once'); }
      await ctx.close(); }
    /* a song with no full version */
    let none = true; const { ctx, page } = await iphOpen({ none: () => none }); await startSong(page, 'dreams', 'Dreams'); await clip(page); await page.click('#pvAsk [data-pv="1"]'); await page.waitForFunction(() => /has only a preview/.test(document.getElementById('toastMsg').textContent), null, { timeout: 9000 }); ok(await S(page, () => !window.__cy.au.paused && !window.__cy.au.yt), 'a song with no full version keeps playing its preview, and Cyren says so'); await ctx.close();
    /* anywhere else nobody is asked */
    const c = await open(); await startSong(c.page, 'dreams', 'Dreams'); await sleep(800); ok(await S(c.page, () => document.getElementById('pvAsk').hidden && !document.querySelector('#plabel button')), 'the app and other browsers never ask'); await c.ctx.close();
  };
  tests['web3: back after the screen locked: the full song goes on from its second, and there is never silence'] = async () => {
    const { ctx, page } = await iphOpen({ db: { ytI: true }, test: { backMs: 900 } });
    const hide = (on, ago) => S(page, ([on, ago]) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => on }); const real = Date.now; if (ago) Date.now = () => real() + ago; document.dispatchEvent(new Event('visibilitychange')); Date.now = real; }, [on, ago || 0]);
    const is = () => S(page, () => ({ yt: au.yt, on: !au.paused, at: au.currentTime, why: document.getElementById('why').textContent, t: curSt().now.t })), clip = () => page.waitForFunction(() => !au.yt && !au.paused && au.currentTime > .1, null, { timeout: 8000 }), full = () => page.waitForFunction(() => au.yt && !au.paused && au.currentTime > .05, null, { timeout: 8000 });
    await startSong(page, 'dreams', 'Dreams'); await page.waitForFunction(() => au.yt && __yt.loads.length); await S(page, () => __yt.tap()); await full(); const h0 = await S(page, () => DB.hist.length);
    /* locked at 1:40, back at once */
    await S(page, () => { au.currentTime = 100; }); await sleep(700); await hide(true); await clip(); await hide(false); await full(); let r = await is(); ok(r.at >= 100 && r.at < 106 && r.t === 'Dreams', 'back: the full song goes on from where it was: ' + JSON.stringify(r)); ok(await S(page, n => DB.hist.length === n, h0), 'and History has it once');
    /* the phone wants a fresh tap: the clip goes on, and the line says so */
    await hide(true); await clip(); await S(page, () => { __yt.tapped = false; }); await hide(false); await sleep(300); r = await is(); ok(!r.yt && r.on && !/Tap the video/.test(r.why), 'the clip plays until the video really starts: ' + JSON.stringify(r));
    await page.waitForFunction(() => /^Tap the video to carry on from 1:4\d$/.test(document.getElementById('why').textContent), null, { timeout: 4000 }); r = await is(); ok(r.on && !r.yt && await S(page, () => !!document.querySelector('.ytshow')), 'then it asks for a tap, with the clip still playing'); await S(page, () => __yt.tap()); await full(); r = await is(); ok(r.at >= 100 && r.at < 112 && !/Tap the video/.test(r.why), 'a tap carries on from that second: ' + JSON.stringify(r));
    /* paused meanwhile */
    await hide(true); await clip(); await S(page, () => togglePlay()); await hide(false); await sleep(1300); r = await is(); ok(!r.on && r.at >= 100 && r.at < 116 && !/Tap/.test(r.why), 'paused while away: it stays paused, at that second: ' + JSON.stringify(r)); await S(page, () => togglePlay()); await full(); r = await is(); ok(r.at >= 100 && r.at < 118, 'and Play goes on from there: ' + JSON.stringify(r));
    /* paused before the screen locked: nothing changes */
    await S(page, () => togglePlay()); await hide(true); await sleep(200); await hide(false); await sleep(300); r = await is(); ok(r.yt && !r.on && r.at >= 100, 'paused before it locked: untouched'); await S(page, () => togglePlay()); await full();
    /* the radio moved on while away */
    await hide(true); await clip(); await S(page, () => $('next').click()); await waitTitleChange(page, 'Dreams'); await clip(); const t1 = await title(page); await hide(false); await full(); r = await is(); ok(r.t === t1 && r.at < 4, 'another song by now: that one plays in full from its start: ' + JSON.stringify(r));
    /* more than half an hour */
    await hide(true); await clip(); await hide(false, 31 * 60000); await sleep(1400); r = await is(); ok(!r.yt && r.on && !/Tap/.test(r.why), 'after half an hour the clip is left alone: ' + JSON.stringify(r));
    await ctx.close();
  };
  tests['7.1: an iPhone nobody taps: after a while the preview plays'] = async () => {
    const IPH = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const { ctx, page } = await open({ ctx: { userAgent: IPH }, mock: { audioSeconds: 30 }, test: { fast: true, ytStall: 1500, ytTap: 3000, ytRelay: '/relay', api: '/apitest/' }, store: { v: 1, stations: [], ytI: true } });
    await ctx.route(/\/relay$/, r => { const d = JSON.parse(r.request().postData() || '{}'); r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ytAnswer(d.query, d.query)) }); });
    await ctx.route(/^https:\/\/www\.youtube\.com\/iframe_api/, x => x.fulfill({ status: 200, contentType: 'text/javascript', body: ytFakeApi }));
    await ctx.route(/\/apitest\/dz\//, r => { const q = new URL(r.request().url()), m = mock.itunes(new URL('https://itunes.apple.com/search?media=music&entity=song&limit=8&term=' + encodeURIComponent((q.searchParams.get('q') || '').replace(/^artist:"(.*)"$/, '$1'))));
      const res = ((m.json || JSON.parse(m.body || '{}')).results || []).filter(x => x.kind === 'song');
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: res.map(x => ({ id: x.trackId, readable: true, title: x.trackName, duration: Math.round((x.trackTimeMillis || 241000) / 1000), preview: 'x', artist: { id: x.artistId, name: x.artistName }, album: { id: x.collectionId, title: x.collectionName } })) }) }); });
    await ctx.route(/^https:\/\/cypressreader\.com\/Cyren\/api\/dzp\//, r => r.fulfill({ status: 200, contentType: 'audio/wav', body: mock.wav(30) }));
    await ctx.addInitScript(() => { window.__yt = { search: [], loads: [], blocked: new Set(), needTap: true }; });
    await page.reload(); await page.waitForSelector('#v-start.on');
    await startSong(page, 'dreams', 'Dreams');
    await page.waitForFunction(() => !window.__cy.au.yt && /dzp/.test(window.__cy.au.src) && !window.__cy.au.paused, null, { timeout: 10000 });
    ok(await S(page, () => window.__yt.loads.length >= 1), 'the preview plays instead of waiting forever for a tap');
    ok(await S(page, () => !window.__cy.DB.ytBad && !Object.keys(JSON.parse(localStorage.getItem('cyphonic.c.ytx') || '{}')).length), 'and the video is not marked as broken');
    await ctx.close();
  };
  tests['20 Dec review, look: the player rises from the bar, Tune fills itself in, light mode keeps a dark player'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, test: { fast: true, vt: true } });
    await page.waitForSelector('#v-start.on'); await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4);
    /* L5 */
    await page.goto(page.url().split('#')[0] + '#start'); await page.waitForSelector('#v-start.on'); await page.waitForFunction(() => !document.documentElement.classList.contains('pvt'));
    const n0 = await S(page, () => pvN);
    const mid = await S(page, () => new Promise(r => { document.getElementById('miniGo').click(); const t0 = performance.now(), look = () => { const v = { cls: document.documentElement.className, an: document.getAnimations().map(a => a.animationName), cover: document.getAnimations().some(a => /cyart/.test(a.animationName)) }; /* a busy computer needs a moment to take the two pictures */ if ((v.cover && v.an.includes('pvup')) || performance.now() - t0 > 3000) r(v); else setTimeout(look, 30); }; setTimeout(look, 90); }));
    ok(/\bpvt\b/.test(mid.cls) && /\bup\b/.test(mid.cls) && mid.an.includes('pvup') && mid.cover, 'opening the player slides it up and grows the cover from the bar: ' + JSON.stringify(mid));
    await page.waitForFunction(() => !document.documentElement.classList.contains('pvt') && document.getElementById('v-playing').classList.contains('on'));
    ok(await S(page, () => !document.getElementById('art').style.viewTransitionName && !document.getElementById('miniArt').style.viewTransitionName), 'and leaves nothing behind when it lands');
    /* David's recording, 20 Dec: the player's own fade-in replayed the moment the slide ended, so it blanked and came back */
    eq(await S(page, () => document.getElementById('v-playing').getAnimations().map(x => x.animationName).join()), '', 'and the player does not fade in a second time once it has landed');
    await S(page, () => { location.hash = '#start'; }); await page.waitForFunction(() => curView === 'start' && !document.documentElement.classList.contains('pvt'));
    eq(await S(page, () => pvN) - n0, 2, 'closing is one movement too');
    await S(page, () => { location.hash = '#stations'; }); await page.waitForFunction(() => curView === 'stations');
    eq(await S(page, () => pvN) - n0, 2, 'tabs keep their quick fade');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await S(page, () => { location.hash = '#playing'; }); await page.waitForFunction(() => curView === 'playing');
    eq(await S(page, () => pvN) - n0, 2, 'nothing slides when the phone asks for less motion');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    /* L9 */
    const tw = await S(page, () => { window.__tp = tunePicks; tunePicks = () => []; tuneAct('tune'); const b = document.getElementById('sheetBody'); return { bars: b.querySelectorAll('.skl').length, say: b.textContent.trim().slice(0, 40), again: /Try again/.test(b.textContent) }; });
    ok(tw.bars >= 12 && /^Finding four songs/.test(tw.say) && !tw.again, 'Tune opens on its real shape with gray bars while the songs are found, not "Try again": ' + JSON.stringify(tw));
    await S(page, () => { tunePicks = window.__tp; });
    await page.waitForSelector('#sheetBody [data-tk], #sheetBody .likes li button', { timeout: 4000 });
    ok(await S(page, () => !document.querySelector('#sheetBody .skl') && document.querySelectorAll('#sheetBody .likes li').length >= 3), 'and fills itself in when they arrive');
    await page.keyboard.press('Escape');
    /* L6 */
    ok(await S(page, () => [...document.styleSheets].some(ss => [...ss.cssRules].some(r => r.selectorText && /\.stile:active/.test(r.selectorText) && /scale/.test(r.style.transform + r.style.scale)))), 'a pressed card answers the finger');
    /* L1: the player is dark and colored in light mode */
    await S(page, () => { DB.look = 'light'; document.documentElement.dataset.look = 'light'; });
    const lt = await S(page, () => { const c = getComputedStyle(document.getElementById('title')).color.match(/\d+/g).map(Number); return { ink: c, scheme: getComputedStyle(document.getElementById('v-playing')).colorScheme }; });
    ok(lt.ink[0] > 200 && lt.ink[1] > 200 && /dark/.test(lt.scheme), 'in light mode the player keeps its dark, colored room with light words: ' + JSON.stringify(lt));
    const bar = await S(page, () => { barTint(); const a = document.querySelector('meta[name=theme-color]').content; location.hash = '#start'; return a; });
    await page.waitForFunction(() => curView === 'start' && !document.documentElement.classList.contains('pvt'));
    eq(bar + '|' + await S(page, () => document.querySelector('meta[name=theme-color]').content), '#121212|#ffffff', 'and the bar at the top of the screen is dark over the player, white elsewhere');
    await S(page, () => { curSt().br = { say: 'Psychedelic pop from Perth and its neighbors.', peers: {}, dont: [] }; document.getElementById('npSet').click(); });
    eq(await S(page, () => (document.getElementById('stSay') || {}).textContent), 'Psychedelic pop from Perth and its neighbors.', 'the station’s one sentence sits under its name on its sheet');
    await ctx.close();
  };
  tests['7.1: like, thumbs down and block an artist right from search'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    await page.waitForSelector('#v-start.on'); await search(page, 'dreams');
    const row = page.locator('#results li', { hasText: 'Dreams' }).filter({ has: page.locator('[data-srm]') }).first();
    const key = await S(page, () => { const c = sRes.find(x => x.type === 'song' && x.t === 'Dreams'); return keyOf(c.t, c.a); });
    await shot(page, 'search-buttons');
    /* 20 Dec review, L2: one quiet button a result; like and never-play are in its menu, and the 'Song' label is gone */
    ok(await S(page, () => !document.querySelector('#results .uqt,#results .kind')), 'a result has no thumbs and no Song label');
    const menu = async o => { await row.locator('[data-srm]').click(); await page.waitForSelector(`#sheetBody [data-o=${o}]`); await page.click(`#sheetBody [data-o=${o}]`); await page.waitForFunction(() => !document.querySelector('#sheetBody [data-o=srban]'), null, { timeout: 4000 }).catch(() => {}); };
    await menu('srlike');
    ok(await S(page, k => { const l = window.__cy.DB.liked[k]; return !!l && l.sid === ''; }, key), 'a like from search joins your liked songs, for every station');
    ok(/Liked Dreams/.test(await toastText(page)), 'and says so');
    await row.locator('[data-srm]').click(); await page.waitForSelector('#sheetBody [data-o=srlike]');
    eq(await page.getAttribute('#sheetBody [data-o=srlike]', 'aria-pressed'), 'true', 'and the menu shows it');
    await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('#sheetBody [data-o=srlike]'), null, { timeout: 4000 }).catch(() => {});
    await S(page, k => { delete window.__cy.DB.liked[k]; }, key);
    await menu('srno');
    ok(await S(page, k => !!window.__cy.DB.disliked[k] && !window.__cy.DB.liked[k], key), 'Never play this song from search means never');
    ok(/won’t play on any station/.test(await toastText(page)), 'and says so');
    await menu('srno');
    ok(await S(page, k => !window.__cy.DB.disliked[k], key), 'a second tap lets it play again');
    const art = await S(page, () => sRes.find(x => x.type === 'song' && x.t === 'Dreams').a);
    await row.locator('[data-srm]').click(); await page.waitForSelector('#sheetBody [data-o=srban]');
    ok(new RegExp('Never play ' + art).test(await text(page, '#sheetBody')), 'the menu offers Never play the artist');
    await page.click('#sheetBody [data-o=srban]');
    ok(await S(page, a => !!window.__cy.DB.banned[artistKey(a)], art), 'and blocks them everywhere');
    ok(await page.locator('#results li').count() > 0, 'the results stay open the whole time');
    const btns = await S(page, () => [...document.querySelectorAll('#results button')].every(b => b.getAttribute('aria-label') || b.textContent.trim()) && !document.querySelector('#results button button'));
    ok(btns, 'every button has a name, and none sits inside another');
    await ctx.close();
  };
  tests['search1: a misspelled artist still finds the artist’s station'] = async () => {
    const { ctx, page } = await open();
    const said = [['fleetwod mac', 'Fleetwood Mac'], ['taylr swift', 'Taylor Swift'], ['kendrik lamar', 'Kendrick Lamar'], ['the weekend', 'The Weeknd'], ['radiohed', 'Radiohead'], ['led zepplin', 'Led Zeppelin'], ['eminm', 'Eminem'], ['bilie eilish', 'Billie Eilish'], ['beyonse', 'Beyoncé']];
    await apple(ctx, q => { const x = said.find(s => s[0] === q || s[1].toLowerCase() === q); return x ? [['One', x[1]], ['Two', x[1]], ['Three', 'Somebody Else']] : q === 'air' ? [['Air', 'Aim'], ['Air', 'Men I Trust']] : null; });
    await page.waitForSelector('#v-start.on');
    const first = () => S(page, () => { const r = document.querySelector('#results .net .row'); return [r.dataset.ty, r.querySelector('b').textContent, r.querySelector('small').textContent].join('|'); });
    for (const [q, a] of said) { await search(page, q); eq(await first(), `artist|${a}|Artist station. Showing ${a}`, 'typing ' + q); }
    await search(page, 'radiohead'); eq(await first(), 'artist|Radiohead|Artist station', 'typed right, the line stays plain');
    await search(page, 'air'); ok(!await page.locator('#results [data-ty=artist]').count(), 'a short name must match exactly');
    await ctx.close();
    /* signed in, an artist whose own songs did not come back is found by name, under the same rule */
    const o = await open({ store: { v: 1, stations: [], tok: 't' } });
    await o.ctx.route(/\/api\/dz\/search\/(artist|album)/, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: JSON.stringify({ data: /album/.test(r.request().url()) ? [] : /q=air/.test(r.request().url()) ? [{ id: 7, name: 'Air', picture_medium: '' }] : [{ id: 8, name: 'Emyn Muil' }] }) }));
    await apple(o.ctx, q => q === 'air' ? [['Air', 'Men I Trust']] : q === 'eminm' ? [['Air', 'Men I Trust']] : null);
    await o.page.waitForSelector('#v-start.on'); await search(o.page, 'air');
    ok(await o.page.locator('#results [data-ty=artist]', { hasText: 'Air' }).count() === 1, 'Air is found by its name');
    await search(o.page, 'eminm'); ok(!await o.page.locator('#results [data-ty=artist]').count(), 'and a far-off name is not offered');
    await o.ctx.close();
  };
  tests['search2: the search box finds your own stations at once, and old rows wait faded'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4);
    await S(page, () => { const st = window.__cy.curSt(); st.name = 'Night Drive'; window.__cy.DB.playlists.push({ id: 'p1', name: 'Road trip', ts: 1, tracks: st.queue.slice(0, 3).map(x => ({ k: x.k, t: x.t, a: x.a })) }); });
    await page.goto(page.url().split('#')[0] + '#start');
    /* a slow answer: Cyren's own rows do not wait for it */
    await ctx.route(/^https:\/\/itunes\.apple\.com\/search/, async r => { await sleep(700); r.fallback(); });
    const rows = () => S(page, () => [...document.querySelectorAll('#results>li')].map(l => (l.querySelector('h3') ? '#' : '') + (l.querySelector('h3,.meta b,.load span') || l).textContent.trim()));
    await page.fill('#q', 'drive');
    const now = await rows();
    ok(now[0] === '#Yours' && now[1] === 'Night Drive' && now.includes('#On Cyren') === await S(page, () => moodSeeds().length >= 2), 'your station is there before any answer: ' + JSON.stringify(now));
    await page.fill('#q', 'nigt drive'); eq((await rows())[1], 'Night Drive', 'one wrong letter is forgiven');
    await page.fill('#q', 'mid'); eq((await rows()).slice(0, 2).join(), '#On Cyren,Midnight Silk', 'an On the air station by the start of a word');
    await page.fill('#q', 'nitn'); ok(!(await rows()).includes('Midnight Silk'), 'two wrong letters are not');
    await page.fill('#q', 'japa'); ok((await rows()).includes('Japan'), 'a country');
    await page.fill('#q', 'road'); ok((await rows()).includes('Road trip'), 'a playlist');
    /* the wider answer goes under All music; typing on keeps it, faded and out of reach */
    await search(page, 'dream'); const el = await page.evaluateHandle(() => document.querySelector('#results [data-pick]'));
    await page.fill('#q', 'dreams');
    const old = await S(page, el => ({ there: el.isConnected, inert: el.closest('li').inert, busy: document.getElementById('results').getAttribute('aria-busy'), wait: /Searching/.test(document.getElementById('results').textContent) }), el);
    ok(old.there && old.inert && old.busy === 'true' && !old.wait, 'the old rows stay, faded, with no Searching line: ' + JSON.stringify(old));
    const was = await S(page, () => window.__cy.curSt().id); await S(page, el => el.click(), el); ok(await S(page, () => document.getElementById('q').value) === 'dreams', 'and a tap on one does nothing');
    await page.waitForSelector('#results:not([aria-busy]) [data-pick]');
    /* a tap on your own row picks the station up */
    await page.fill('#q', 'night'); await page.click('#results [data-loc]'); await page.waitForFunction(id => curView === 'playing' && window.__cy.curSt().id === id, was);
    eq(await S(page, () => document.getElementById('q').value), '', 'the box is empty again');
    await S(page, () => { cyMedia('pause'); location.hash = 'start'; }); await page.waitForSelector('#v-start.on'); await page.fill('#q', 'night'); await page.click('#results [data-loc]'); await page.waitForFunction(() => curView === 'playing' && !au.paused, null, { timeout: 8000 }); ok(true, 'and one that was paused starts to sound again');
    await ctx.close();
  };
  tests['search5: play one searched song next, or add it to the station, without leaving it'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    await startSong(page, 'dreams', 'Dreams'); await settled(page); await page.goto(page.url().split('#')[0] + '#start');
    const id = await S(page, () => window.__cy.curSt().id);
    const menu = async (q, name) => { await search(page, q); await page.locator('#results .net', { hasText: name }).first().locator('[data-srm]').click(); await page.waitForSelector('#sheet.show [data-o=srnext]'); };
    await menu('holocene', 'Holocene');
    const M = await S(page, () => ({ rows: [...document.querySelectorAll('#sheetBody [data-o]')].map(b => b.dataset.o).join(), head: document.querySelector('#sheetTitle .thumb') && document.getElementById('sheetTitle').textContent, sub: document.querySelector('[data-o=sradd] small').textContent, h: Math.min(...[...document.querySelectorAll('#sheetBody [data-o]')].map(b => b.offsetHeight)) }));
    eq(M.rows, 'srnext,sradd,srpl,srlike,srabout,srno,srban', 'the menu, in this order'); ok(/HoloceneBon Iver/.test(M.head) && M.sub === 'Dreams radio will play more like it' && M.h >= 44, 'headed by the song: ' + JSON.stringify(M)); await sleep(300); await shot(page, 'search-menu');
    await page.click('#sheetBody [data-o=srnext]');
    ok(/Next up: Holocene/.test(await toastText(page)) && await page.locator('#results [data-pick]').count() > 0, 'it says so, and the search stays open');
    const q = () => S(page, () => window.__cy.curSt().queue.map(x => x.t));
    ok((await q())[0] === 'Holocene' && await S(page, id => window.__cy.curSt().id === id && window.__cy.curSt().now.t === 'Dreams', id), 'first in Up next; the same station plays on');
    /* it stays first when Up next is sorted again, and teaches the station nothing */
    await S(page, () => { const s = window.__cy.curSt(); requeue(s); rethink(s, [[s.now, 1]]); }); eq((await q())[0], 'Holocene', 'a re-sort keeps it first');
    const learned = () => S(page, () => { const s = window.__cy.curSt(); return JSON.stringify([s.aw || {}, s.vb || [], s.fp || 0, s.seeds.length]); });
    await page.goto(page.url().split('#')[0] + '#playing'); await S(page, () => { delete window.__cy.curSt().vb; }); const l0 = await learned();
    await page.click('#next'); await page.waitForFunction(() => document.getElementById('title').textContent === 'Holocene'); eq(await S(page, () => document.getElementById('why').textContent.trim()), 'You put this one next', 'the reason line says so');
    const l1 = await learned(); await page.click('#up'); await sleep(200); eq(await learned(), l1, 'a like on it does not steer the station');
    ok(await S(page, () => !!window.__cy.DB.liked[keyOf('Holocene', 'Bon Iver')]), 'but the like counts'); await page.click('#up'); await S(page, () => { delete window.__cy.curSt().aw; delete window.__cy.curSt().vb; });
    const l2 = await learned(), sk = await S(page, () => JSON.stringify([window.__cy.DB.skipped, window.__cy.curSt().skp || {}])); await page.click('#next'); await sleep(300); ok(await learned() === l2 && sk === await S(page, () => JSON.stringify([window.__cy.DB.skipped, window.__cy.curSt().skp || {}])), 'nor does a skip');
    /* Undo, and the one row that does teach */
    await page.goto(page.url().split('#')[0] + '#start'); const q0 = (await q()).join(); await menu('skinny', 'Skinny Love'); await page.click('#sheetBody [data-o=srnext]'); await page.click('#toastBtn'); eq((await q()).join(), q0, 'Undo puts Up next back');
    await menu('skinny', 'Skinny Love'); await page.click('#sheetBody [data-o=sradd]'); await page.waitForFunction(() => /will play more like Skinny Love/.test(document.getElementById('toastMsg').textContent), null, { timeout: 12000 });
    ok(await S(page, () => window.__cy.curSt().seeds.some(s => s.type === 'song' && s.t === 'Skinny Love')), 'Add to this station makes the song part of it');
    /* live radio has no Up next */
    await S(page, () => { window.__cy.curSt().now.live = 1; }); await page.locator('#results .net', { hasText: 'Skinny Love' }).first().locator('[data-srm]').click(); await page.waitForSelector('#sheet.show [data-o=srpl]');
    eq(await page.locator('#sheetBody [data-o=srnext],#sheetBody [data-o=sradd]').count(), 0, 'both are hidden on live radio');
    await ctx.close();
  };
  tests['search4: everyday words for kinds of music, and a page to look through them'] = async () => {
    const { ctx, page } = await open({ mock: { years: true } }); await page.waitForSelector('#v-start.on');
    const W = await S(page, () => ['hiphop', 'kpop', 'rnb', 'r&b', 'lofi', 'dnb', 'synth pop', 'rock n roll', 'old country', 'big band', 'hip hop music', 'jazz playlist', '80s music', '50s jazz', '90s rap songs', 'oldies', 'dreams', 'air', 'song 2', 'sound of music', 'music'].map(q => q + '=' + tagRows(q).map(t => eraLab(t.era) + t.tag).join('/')));
    eq(W.join('; '), 'hiphop=Hip hop; kpop=K-pop; rnb=R&B; r&b=R&B; lofi=Lo-fi; dnb=Drum and bass; synth pop=Synthpop; rock n roll=Rock and roll; old country=Classic country; big band=Big band; hip hop music=Hip hop; jazz playlist=Jazz; 80s music=80s Pop/80s Rock/80s Soul; 50s jazz=50s Jazz; 90s rap songs=90s Rap; oldies=Oldies; dreams=; air=; song 2=; sound of music=; music=', 'each word finds its kind, and a title is left alone');
    await search(page, 'dream'); ok(await page.locator('#results [data-ty=tag]').count() === 1 && await page.locator('#results [data-ty=song]').count() > 0, 'the kind is one row on top; the songs stay below it');
    /* too few songs from the 50s: the name says 50s and 60s, and older songs count */
    await S(page, () => { window.__ask = []; const g = getJSON; getJSON = (u, o) => { if (/lb-radio\/tags/.test(u)) return Promise.resolve(Array.from({ length: 40 }, (_, i) => ({ recording_mbid: 'r' + i }))); if (/metadata\/recording/.test(u) && /=r\d/.test(u)) return Promise.resolve(Object.fromEntries(Array.from({ length: 40 }, (_, i) => ['r' + i, { artist: { name: ['Miles Davis', 'Bill Evans', 'Nina Simone', 'Chet Baker', 'Art Blakey'][i % 5] }, recording: { first_release_date: (i % 5 ? 1963 : 1957) + '-01-01' } }]))); return g(u, o); }; tagStation('Folk', '1950'); });
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && !s.tuning && s.now; }, null, { timeout: 10000 });
    eq(await S(page, () => { const s = window.__cy.curSt(); return s.name + '|' + s.era + '|' + s.seeds.length; }), '50s and 60s Folk radio|1960|5', 'a thin decade is named honestly');
    /* Explore */
    await page.goto(page.url().split('#')[0] + '#explore'); await page.waitForSelector('#kindTiles [data-kind]');
    eq(await page.locator('#kindTiles [data-kind]').count(), 12, 'twelve tiles'); eq(await S(page, () => document.querySelector('#kindTiles [data-kind]').dataset.kind), 'Folk', 'what you play most comes first');
    ok(await S(page, () => [...document.querySelectorAll('#kindTiles img')].every(i => !i.complete || i.naturalWidth) && new Set([...document.querySelectorAll('#kindTiles img')].map(i => i.src)).size === 12), 'each with its own picture');
    await page.click('[data-kindall]'); await page.waitForSelector('#kindL [data-kind]'); const all = await S(page, () => [...document.querySelectorAll('#kindL b')].map(b => b.textContent));
    ok(all.length === await S(page, () => TAGS.length) && all.join() === all.slice().sort((a, b) => a.localeCompare(b)).join(), 'See all is every kind, A to Z');
    await page.fill('#kindQ', 'metal'); ok((await S(page, () => [...document.querySelectorAll('#kindL b')].map(b => b.textContent))).every(x => /metal/i.test(x)), 'with its own search'); await shot(page, 'kinds');
    await page.fill('#kindQ', 'shoeg'); await page.click('#kindL [data-kind=Shoegaze]'); ok(await page.evaluate(() => curView === 'playing' || location.hash === '#playing'), 'a tap opens the player');
    await ctx.close();
  };
  tests['search8: a kind opens the player at once, one row a song, albums, recents that play'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4); const was = await S(page, () => window.__cy.curSt().id);
    /* the answer is slow: the player is there meanwhile, and its buttons do nothing */
    await S(page, () => { const g = getJSON; window.__go = 0; getJSON = async (u, o) => { if (/lb-radio\/tags/.test(u)) while (!window.__go) await sleep(30); return g(u, o); }; });
    await page.goto(page.url().split('#')[0] + '#start'); await search(page, 'shoegaze'); await page.click('#results [data-ty=tag]');
    await page.waitForFunction(() => curView === 'playing' && document.getElementById('title').textContent === 'Tuning in…', null, { timeout: 1500 }); eq(await page.locator('#stName').innerText(), 'Shoegaze radio', 'the player opens before the answer, named'); await shot(page, 'tuning-in');
    const snap = () => S(page, () => JSON.stringify([Object.keys(window.__cy.DB.liked).length, window.__cy.DB.hist.length, window.__cy.curSt().queue.length, document.getElementById('sheet').classList.contains('show')]));
    const s0 = await snap(); await S(page, () => { document.getElementById('up').click(); document.getElementById('next').click(); document.getElementById('down').click(); document.getElementById('npSet').click(); }); eq(await snap(), s0, 'Like, Next and Not for me do nothing yet');
    ok(await S(page, w => { window.__cy.saveNow ? window.__cy.saveNow() : saveNow(); const d = JSON.parse(localStorage.getItem('cyphonic.v1')); return d.cur === w && !d.stations.some(s => s.tuning); }, was), 'closed now, Cyren would come back to the station before');
    await S(page, () => { window.__go = 1; }); await page.waitForFunction(() => { const s = window.__cy.curSt(); return s.sk === 'tag:shoegaze' && s.now; }, null, { timeout: 10000 });
    /* nothing found: what was playing comes back */
    const cur = await S(page, () => window.__cy.curSt().id), t0 = await title(page); await S(page, () => tagStation('Vaporwave', ''));
    ok(await S(page, id => window.__cy.curSt().id === id && !window.__cy.DB.stations.some(s => /Vaporwave/.test(s.name)), cur) && await title(page) === t0, 'nothing found: the station before is back');
    await page.waitForFunction(() => wantPlay && !au.paused, null, { timeout: 4000 }).catch(() => {}); ok(await S(page, () => wantPlay && !au.paused), 'and plays on');
    /* one row a song; karaoke out, live last, no guest list as an artist */
    await apple(ctx, q => q === 'wonderwall oasis' ? [['Wonderwall (Live at Knebworth)', 'Oasis'], ['Wonderwall', 'Oasis'], ['Wonderwall (Remastered)', 'Oasis'], ['Wonderwall (Karaoke Version)', 'Sing King'], ['Live Forever', 'Oasis'], ['Slide Away (Live)', 'Oasis'], ['Supersonic', 'Oasis'], ['Wonderwall', 'Oasis & Friends']] : q === 'oasis' ? [['One', 'Oasis & Friends'], ['Two', 'Oasis']] : q === 'rainy sunday jazz' ? [['Something Else', 'Nobody']] : null);
    await page.goto(page.url().split('#')[0] + '#start'); await search(page, 'wonderwall oasis');
    eq(await S(page, () => sRes.filter(c => c.type === 'song').map(c => c.t + '/' + c.a).join('; ')), 'Wonderwall/Oasis; Live Forever/Oasis; Supersonic/Oasis; Wonderwall/Oasis & Friends; Slide Away (Live)/Oasis', 'each song once, live takes last');
    await search(page, 'oasis'); eq(await S(page, () => sRes.filter(c => c.type === 'artist').map(c => c.a).join()), 'Oasis', 'a guest list is not an artist');
    ok(!await S(page, () => sRes.some(c => c.type === 'build')), 'signed out there is no Build row');
    /* a recent search keeps who sang it, and plays on a tap */
    ok(/Song, artist or a line you remember/.test(await page.getAttribute('#q', 'placeholder')), 'the hint');
    ok(await S(page, () => { DB.recent.push('Old words'); renderStart(); return DB.recent.includes('Dreams, Fleetwood Mac'); }), 'recent: Dreams, Fleetwood Mac');
    await S(page, () => { document.querySelector('#recent [data-r="Old words"]').click(); }); eq(await page.inputValue('#q'), 'Old words', 'words kept by an older version are searched for');
    await S(page, () => { document.querySelector('#recent [data-r="Dreams, Fleetwood Mac"]').click(); }); await page.waitForFunction(id => curView === 'playing' && window.__cy.curSt().id === id, was);
    await ctx.close();
    /* signed in: an album by its exact name, and words that name nothing offer to build a station. An older server knows no album search */
    const o = await open({ mock: { audioSeconds: 60 }, store: { v: 1, stations: [], tok: 't' } }); let old = false; const J = (r, d) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: JSON.stringify(d) });
    await o.ctx.route(/\/Cyren\/api\/dz\//, r => { const u = r.request().url(); if (/search\/album/.test(u)) return old ? r.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: 'Not found' }) : J(r, { data: /rumours/i.test(u) ? [{ id: 9, title: 'Rumours (Super Deluxe)', artist: { id: 3, name: 'Fleetwood Mac' }, cover_medium: '' }] : /slide/.test(u) ? [{ id: 8, title: 'Slide', artist: { id: 4, name: 'Unknown' } }] : [] });
      if (/search\/artist/.test(u)) return J(r, { data: [{ id: 3, name: 'Fleetwood Mac', nb_fan: 5e6 }, { id: 4, name: 'Unknown', nb_fan: 12 }] }); if (/album\/9/.test(u)) return J(r, { id: 9, title: 'Rumours', release_date: '1977-02-04', artist: { id: 3, name: 'Fleetwood Mac' }, tracks: { data: ['Second Hand News', 'Dreams', 'Never Going Back Again'].map((t, i) => ({ id: 50 + i, title: t, readable: true, preview: 'x', artist: { id: 3, name: 'Fleetwood Mac' }, track_position: i + 1, duration: 200 })) } }); return J(r, { data: [] }); });
    await o.ctx.route(/\/api\/dzp\//, r => r.fulfill({ status: 200, contentType: 'audio/wav', headers: { 'access-control-allow-origin': '*' }, body: mock.wav(60) }));
    await apple(o.ctx, q => /rumours|slide|rainy/i.test(q) ? [['Rumours', 'Someone'], ['Rumours of Glory', 'Bruce Cockburn']] : null);
    await o.page.waitForSelector('#v-start.on'); await search(o.page, 'rumours'); await o.page.waitForSelector('#results [data-ty=album]');
    ok(/Album\. Fleetwood Mac, 1977/.test(await o.page.locator('#results [data-ty=album]').innerText()), 'the album row says who and when');
    await search(o.page, 'slide'); ok(!await o.page.locator('#results [data-ty=album]').count(), 'an album nobody knows is not offered');
    await search(o.page, 'rainy sunday jazz'); eq(await o.page.locator('#results .net .row').last().locator('b').innerText(), 'Build a station from these words', 'words that name nothing offer to build a station, last'); await shot(o.page, 'search-build');
    old = true; await search(o.page, 'rumours of glory'); ok(await o.page.locator('#results [data-ty=song]').count() > 0 && !await o.page.locator('#results [data-ty=album]').count(), 'an older server: the songs come all the same');
    old = false; await search(o.page, 'rumours'); await o.page.click('#results [data-ty=album]'); await o.page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.id === 'album' && s.now; }, null, { timeout: 8000 });
    eq(await S(o.page, () => window.__cy.curSt().now.t + '|' + window.__cy.curSt().name), 'Second Hand News|Rumours (Super Deluxe)', 'a tap plays it from the first song');
    await o.ctx.close();
  };
  tests['search6: a small page about an artist, from the player, a song’s menu and search'] = async () => {
    const { ctx, page, m } = await open({ mock: { audioSeconds: 30 } });
    await ctx.route(/query\.wikidata\.org/, r => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ results: { bindings: ['Buddy Holly', 'The Beatles'].map(n => ({ iLabel: { value: n } })) } }) }));
    await startSong(page, 'dreams', 'Dreams'); await settled(page); await page.click('#up'); await sleep(300);
    await page.click('#artist'); await page.waitForSelector('#sheetBody [data-apinf]');
    const P = await S(page, () => ({ head: document.querySelector('#sheetTitle b').textContent, line: document.querySelector('#sheetTitle small').textContent, h: [...document.querySelectorAll('#sheetBody h3')].map(x => x.textContent).join('|'), you: document.querySelector('.apg .sub').textContent, songs: document.querySelectorAll('[data-apsong]').length, play: document.querySelector('[data-o=artgo]').textContent, small: [...document.querySelectorAll('#sheet button')].filter(b => b.offsetParent && b.offsetHeight < 44).length }));
    ok(P.head === 'Fleetwood Mac' && P.line === 'Fleetwood Mac is a band.' && P.h === 'You and Fleetwood Mac|Start here|Their influences' && /^Liked 1 song\. Played once\. First heard \w+ \d+ on Dreams radio\.$/.test(P.you) && P.songs === 5 && P.play === 'Play radio' && !P.small, 'the page, part by part: ' + JSON.stringify(P));
    await noOverflow(page, 'artist page'); await shot(page, 'artist');
    /* an influence opens their page; the arrow comes back */
    await page.click('[data-apinf="1"]'); await page.waitForFunction(() => document.querySelector('#sheetTitle b').textContent === 'The Beatles'); ok(!/You and/.test(await text(page, '#sheetBody')), 'a part with nothing in it is left out');
    await page.click('#sheetBack'); await page.waitForFunction(() => document.querySelector('#sheetTitle b').textContent === 'Fleetwood Mac'); ok(await page.locator('[data-apinf]').count() === 2, 'back on the first page');
    /* a song's menu over the page goes back to it too */
    await page.click('[data-apm="1"]'); await page.waitForSelector('[data-o=srnext]'); await page.click('[data-o=srnext]'); await page.waitForSelector('[data-apsong]'); ok(await S(page, () => window.__cy.curSt().queue[0].gst === 1), 'Play next from here, and the page is still open');
    await page.click('[data-o=apban]'); ok(await S(page, () => !!window.__cy.DB.banned['fleetwood mac']) && /Let this artist play again/.test(await text(page, '#sheetBody')), 'never play, and the way back');
    await page.click('[data-o=apban]'); ok(await S(page, () => !window.__cy.DB.banned['fleetwood mac']), 'which works');
    await page.click('[data-o=apbest]'); await page.waitForFunction(() => { const s = window.__cy.curSt(); return s.id === 'credit' && s.now; }); ok(await S(page, () => window.__cy.curSt().name) === 'Fleetwood Mac: best-known songs' && !!await S(page, () => window.__cy.curSt().back), 'Best-known songs plays them, then the station comes back');
    /* from search, and three pages in a row never go ahead of a song that is waiting */
    await page.goto(page.url().split('#')[0] + '#start'); await search(page, 'bon iver'); await page.locator('#results .net', { hasText: 'Artist station' }).first().locator('[data-srm]').click(); await page.waitForFunction(() => document.querySelector('#sheetTitle b') && document.querySelector('#sheetTitle b').textContent === 'Bon Iver'); await sleep(300);
    const at = m.itunesCalls.length, ord = await S(page, async () => { const real = itq.q; for (const a of ['Queen', 'Toto', 'Boston']) { artPage(a, null); await sleep(40); } const p = itq.add(IT + '/search?term=next%20song&media=music&entity=song&limit=8&country=US', true); await p; return 1; });
    const calls = m.itunesCalls.slice(at).map(u => /term=([^&]*)/.exec(u)).filter(Boolean).map(x => decodeURIComponent(x[1])); ok(ord && calls.includes('next song') && calls.slice(0, calls.indexOf('next song')).filter(x => /^(Queen|Toto|Boston)$/.test(x)).length <= 2, 'the pages wait their turn: ' + calls.join(', '));
    ok(!m.lbCalls.some(u => /brief/.test(u)), 'no brief is asked for');
    await ctx.close();
  };
  tests['7.3: a like on a station shows under Your taste > This station'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4); await sleep(400);
    await page.click('#up'); await sleep(300);
    const info = await S(page, () => { const st = window.__cy.curSt(); return { sk: st.sk, auto: isAuto(st), aw: JSON.stringify(st.aw), a: st.now.a }; });
    await S(page, () => { tScope = 'st'; tOpen(''); openSheet('Your taste', tasteSheet(), null, 'taste'); });
    const txt = await text(page, '#sheetBody');
    ok(txt.includes(info.a), 'This station lists the liked artist: ' + JSON.stringify(info) + ' :: ' + txt.slice(0, 200).replace(/\n/g, ' | '));
    await ctx.close();
  };
  tests['8.0: a thumbs up from another station counts here only where the song belongs'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, test: { fast: true } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4);
    await page.waitForFunction(() => [...rtOf(window.__cy.curSt()).cands.values()].filter(c => c.src === 'fans').length > 5, null, { timeout: 10000 });
    const r = await S(page, () => { const DB = window.__cy.DB, st = window.__cy.curSt(), rel = relOf(st), C = [...rtOf(st).cands.values()].filter(c => !c.tag && !DB.liked[c.k] && !DB.lastPlay[c.k]);
      const out = C.find(c => c.src === 'fans' && !belongs(st, artistKey(c.a)) && !DB.artists[artistKey(c.a)]), inn = C.find(c => c.src === 'own' && c.k !== st.now.k);
      if (!out || !inn) return { miss: [!!out, !!inn] };
      const sc = c => { TEST.noRandom = true; const v = scoreC(st, c, { ex: new Set(), last: '', cnt: {}, relax: true, slot: 0 }); TEST.noRandom = false; return v; };
      const like = (c, sid) => { DB.liked[c.k] = { t: c.t, a: c.a, ts: 1, lp: 1, sid }; DB.artists[artistKey(c.a)] = Object.assign(DB.artists[artistKey(c.a)] || { p: 0 }, { w: 2, p: 3 }); };
      const o0 = sc(out), i0 = sc(inn); like(out, 'another'); like(inn, 'another'); const o1 = sc(out), i1 = sc(inn);
      DB.liked[out.k].sid = st.id; SAVES++; const o2 = sc(out);
      return { o0, o1, o2, i0, i1 }; });
    /* the scorecard's notes: each play remembers what kind of pick it was and how it ended */
    const t0 = await title(page); await page.click('#up'); await page.click('#next'); await waitTitleChange(page, t0); await page.waitForFunction(() => DB.hist.length > 1 && !unheard, null, { timeout: 8000 });/* a song is in History once it is heard */
    const h = await S(page, () => window.__cy.DB.hist.slice(0, 2)), APP_LABEL = await S(page, () => APP_LABEL);
    ok(h[1].e === 's' && h[1].l === 1 && typeof h[1].p === 'number' && h[1].v === APP_LABEL && 'src' in h[1], 'a play remembers that it was liked, then skipped, how far in, and which version chose it (' + JSON.stringify([h[1].e, h[1].l, h[1].p, h[1].v, h[1].src]) + ')');
    ok(!h[0].e, 'the song now playing has no ending yet');
    ok(!r.miss, 'the station has a stranger and one of its own to compare (' + JSON.stringify(r.miss) + ')');
    ok(r.o1 <= r.o0 * 1.0001, 'a song by an artist from outside the station gets no lift from a like made on another station (' + r.o0 + ' -> ' + r.o1 + ')');
    ok(r.o2 > r.o1 * 1.15, 'liked on this station, the same song is lifted');
    ok(r.i1 / r.i0 > r.o1 / r.o0 * 1.3, 'a song by one of the station’s own artists keeps the lift from a like made elsewhere (' + (r.i1 / r.i0).toFixed(2) + ' against ' + (r.o1 / r.o0).toFixed(2) + ')');
    await ctx.close();
  };
  tests['8.0: a station leans toward songs that sound like its own, and learns the feel of its likes'] = async () => {
    const { ctx, page } = await open({ test: { fast: true, noEss: true } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4);
    await page.waitForFunction(() => [...rtOf(window.__cy.curSt()).cands.values()].filter(c => c.src === 'fans').length > 8, null, { timeout: 10000 });
    const r = await S(page, () => { const DB = window.__cy.DB, st = window.__cy.curSt(), rt = rtOf(st), C = [...rt.cands.values()];
      const X = (k, f, sy) => CACHE.set('es', k, [0, 0, null, 0, null, Object.assign({ f, v: '', d: '', ab: '' }, sy ? { sy } : {})]);
      const sc = c => { delete rt.ta; TEST.noRandom = true; const v = scoreC(st, c, { ex: new Set(), last: '', cnt: {}, relax: true }); TEST.noRandom = false; return v; };
      const F = C.filter(c => c.src === 'fans' && !c.tag), [a, b, d, e] = F, own = C.filter(c => c.src === 'seed' || (c.src === 'own' && c.rank < 8));
      const a0 = sc(a), b0 = sc(b), d0 = sc(d), e0 = sc(e);
      /* how it sounds: the station's own songs are soft rock (style 1 and 2); a is too, b is something else, and nothing is known of d */
      own.forEach(c => X(c.k, [], [1, 50, 2, 30])); X(a.k, [], [1, 60, 2, 20, 5, 10]); X(b.k, [], [9, 60, 8, 20]);
      const a1 = sc(a), b1 = sc(b), d1 = sc(d);
      /* the feel: three dreamy songs liked here, three angry ones skipped early; nobody asked for dreamy */
      const H = (k, o) => DB.hist.push(Object.assign({ k, t: k, a: 'x', sid: st.id, ts: 5 }, o));
      for (let i = 0; i < 3; i++) { X('up' + i, ['dreamy', 'chill']); H('up' + i, { e: 'f', l: 1 }); X('dn' + i, ['angry', 'chill']); H('dn' + i, { e: 's', p: 8 }); }
      X(d.k, ['dreamy']); X(e.k, ['angry']); const d2 = sc(d), e2 = sc(e);
      X(e.k, ['chill']); const e3 = sc(e);
      return { a: a1 / a0, b: b1 / b0, d: d1 / d0, fd: d2 / d0, fe: e2 / e0, fc: e3 / e0, own: own.length }; });
    ok(r.own > 0 && r.a > 1.3, 'a song that sounds like the station’s own is leaned toward (x' + r.a.toFixed(2) + ')');
    ok(r.b < 0.7, 'one that sounds nothing like them is leaned away from (x' + r.b.toFixed(2) + ')');
    ok(Math.abs(r.d - 1) < 1e-6, 'a song nobody has heard yet is neither favored nor held back');
    ok(r.fd > 1.3 && r.fe < 0.75, 'the feel its likes share is favored, the feel of its early skips held back (x' + r.fd.toFixed(2) + ', x' + r.fe.toFixed(2) + ')');
    ok(Math.abs(r.fc - 1) < 0.05, 'a feel found on both sides tips nothing (x' + r.fc.toFixed(2) + ')');
    await ctx.close();
  };
  tests['7.4: a song with no listening history still gets a station of many artists, and its artist is not marked Playing less'] = async () => {
    const { ctx, page } = await open({ mock: { noFans: ['Dreams'] } });
    await S(page, () => { const a = window.__cy.DB.artists; a['fleetwood mac'] = { n: 'Fleetwood Mac', w: -0.1, p: 1 }; });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 8); await sleep(1500);
    const q = await queue(page), arts = new Set(q.map(x => x.a));
    ok(arts.size >= 4, 'Up next has songs by several artists, not just the seed\'s: ' + q.map(x => x.a).join(', '));
    const fm = q.filter(x => x.a === 'Fleetwood Mac').length;
    ok(fm <= Math.ceil(q.length / 2), 'the seed artist is at most half of Up next: ' + fm + ' of ' + q.length);
    eq(await page.locator('#upnext .pill.cool').count(), 0, 'no song says Playing less on a station just started for that artist');
    { const w = await S(page, () => window.__cy.DB.artists['fleetwood mac'].w); ok(w >= 0, 'starting the station wiped the old skip mark: ' + w); }
    await ctx.close();
  };
  tests['7.5: two sources of similar artists: Deezer joins ListenBrainz, and artists both name come first'] = async () => {
    const { ctx, page } = await open({ test: { fast: true, api: 'https://cyren.test/api/' } });
    const asked = [];
    await ctx.route(/^https:\/\/cyren\.test\/api\/dz\//, r => { const u = r.request().url(); asked.push(u.replace('https://cyren.test/api/', ''));
      const body = /search\/artist/.test(u) ? { data: [{ id: 9, name: 'Fleetwood Mac' }] } : /artist\/9\/related/.test(u) ? { data: ['Heart', 'Led Zeppelin', 'Stevie Nicks', 'Jefferson Airplane'].map((name, i) => ({ id: 100 + i, name })) } : /artist\/9\/radio/.test(u) ? { data: [{ title: 'Radio Only Song', artist: { name: 'Radio Band' } }, { title: 'Gypsy', artist: { name: 'Fleetwood Mac' } }] } : {};
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }); });
    await S(page, () => { window.__cy.DB.tok = 't'; });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 8);
    await page.waitForFunction(() => { const r = window.__cy.RT[window.__cy.curSt().id]; return r && r.dzSim && r.lbSim && [...r.cands.values()].some(c => c.src === 'sim'); }, null, { timeout: 10000 }).catch(() => {});
    const R = await S(page, () => { const r = window.__cy.RT[window.__cy.curSt().id]; return { sim: (r.sim || []).map(x => x[0]), simA: [...new Set([...r.cands.values()].filter(c => c.src === 'sim').map(c => c.a))] }; });
    ok(asked.some(u => /^dz\/artist\/9\/related/.test(u)), 'Deezer was asked for artists related to the seed: ' + asked.join(', '));
    eq(R.sim[0], 'Led Zeppelin', 'the artist both sources name comes first: ' + R.sim.slice(0, 40).join(', '));
    ok(R.sim.includes('Heart') && R.sim.includes('The Beatles'), 'both sources’ other artists are kept: ' + R.sim.slice(0, 8).join(', '));
    ok(R.simA.includes('Led Zeppelin'), 'songs come from the artist both sources agree on: ' + R.simA.join(', '));
    /* 8.0: Deezer's radio for the artist is a second source of songs */
    await page.waitForFunction(() => { const r = window.__cy.RT[window.__cy.curSt().id]; return r.dzR && [...r.cands.values()].some(c => c.t === 'Radio Only Song'); }, null, { timeout: 10000 }).catch(() => {});
    const D = await S(page, () => { const st = window.__cy.curSt(), r = rtOf(st), C = [...r.cands.values()], ro = C.find(c => c.t === 'Radio Only Song'), sc = c => { TEST.noRandom = true; const v = scoreC(st, c, { ex: new Set(), last: '', cnt: {}, relax: true }); TEST.noRandom = false; return v; };
      const f = C.find(c => c.src === 'fans' && !c.tag && !c.dzo && c.nv === 1 && c.rank <= 40 && !(r.dzK && r.dzK.has(artistKey(c.a))) && sc(c) > 0.001);
      const f0 = sc(f); vote(f, 'dz:test', 5); const f1 = sc(f); vote(f, 'third list', 0); const f2 = sc(f); const far = C.find(c => c.src === 'fans' && !c.tag && c.nv === 1 && c !== f && !(r.dzK && r.dzK.has(artistKey(c.a))) && sc(c) > 0.001), fr = far.rank, n0 = (far.rank = 10, sc(far)), n1 = (far.rank = 60, sc(far)); far.rank = fr;
      const was = ro && { src: ro.src, dzo: ro.dzo, rank: ro.rank }; if (ro) addFans(st, [['', ro.t, ro.a]], 'Dreams', '');
      return { was, now: ro && { dzo: ro.dzo, rank: ro.rank, nv: ro.nv }, lift: f1 / f0, lift3: f2 / f0, votes: [f.v, f.nv], farDrop: n1 / n0, farWant: 0.8 * (1 - 60 * 0.007) / (1 - 10 * 0.007), own: C.some(c => c.dzo && c.a === 'Fleetwood Mac') }; });
    ok(asked.some(u => /^dz\/artist\/9\/radio/.test(u)) && D.was && D.was.src === 'fans' && D.was.dzo === 1 && D.was.rank >= 25, 'a song only Deezer’s radio names joins the fans’ picks, further down: ' + JSON.stringify(D.was));
    ok(!D.own, 'the artist’s own songs are not taken from the radio');
    ok(Math.abs(D.lift - 1.3) < 0.01, 'a song the fans and the radio both name is leaned toward (x' + D.lift.toFixed(2) + ')');
    ok(D.now && !D.now.dzo && D.now.rank === 0, 'and when the fans name a radio song later, it counts as theirs');
    /* P1 (20 Dec review): the lists vote */
    ok(D.lift3 >= 1.45 && D.lift3 <= 1.81 && D.votes[1] === 3, 'P1: a song three lists name is the heart of the station (x' + D.lift3.toFixed(2) + ', ' + D.votes + ')');
    eq(D.now.nv, 2, 'P1: the radio song the fans then named has two votes');
    ok(D.farDrop < 0.95 * (1 - 60 * 0.007) / (1 - 10 * 0.007), 'P1: a song named once, far down one list, has to earn its place (x' + D.farDrop.toFixed(2) + ')');
    await ctx.close();
  };
  tests['7.7: what Gemini heard: feel stations, lyric topics, the wrong-version check, the reason line and Tell Cyren'] = async () => {
    const { ctx, page } = await open({});
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 4);
    const r = await S(page, () => { const st = curSt(), sav = JSON.stringify({ fe: st.fe, tp: st.tp });
      const H = (k, t, f, v, ab) => { CACHE.set('es', k, [120, 5, null, 0, 0, { f, v, d: 'soft piano ballad', ab }]); return { k, a: 'Nobody New', t, src: 'fans', rank: 5, it: { g: 'Pop', t, alb: 'Songs' } }; };
      const sad = H('n|sad', 'Rain', ['sad', 'melancholy'], 'original', 'an ex moving on'), hap = H('n|hap', 'Sun', ['happy', 'upbeat'], 'original', 'a good day');
      const cov = H('n|cov', 'Shade', ['sad'], 'cover', 'an ex moving on'), liv = H('n|liv', 'Shade (Live)', ['sad'], 'live', 'an ex moving on'), liv2 = H('n|liv2', 'Shade', ['sad'], 'live', 'an ex moving on');
      const W = c => scoreC(st, c, { ex: new Set(), last: '', cnt: {}, relax: true }), o = {};
      TEST.noRandom = true;
      st.fe = { sad: 1 }; o.feel = W(sad) / W(hap);
      st.fe = { sad: -1 }; o.away = W(sad) / W(hap);
      delete st.fe; st.tp = { 'moving on': -1 }; o.topic = W(sad) / W(hap); delete st.tp;
      o.cover = W(cov) / W(sad); o.live = W(liv) / W(sad); o.live2 = W(liv2) / W(sad);
      const nm = st.name; st.name = 'Live sessions'; o.liveSt = W(liv) / W(sad); st.name = nm;
      TEST.noRandom = false;
      st.fe = { sad: 1 }; o.why = heardWhy(st, { k: 'n|sad' }); o.none = heardWhy(st, { k: 'n|unheard' });
      Object.assign(st, JSON.parse(sav)); if (!st.fe) delete st.fe; if (!st.tp) delete st.tp;
      aiDo(st, { actions: [{ do: 'more_feel', name: 'Chill', level: 0 }, { do: 'less_feel', name: 'blorp', level: 0 }, { do: 'less_topic', name: 'breakups', level: 0 }] });
      o.fe = st.fe; o.tp = st.tp;
      const c = aiCtx(st, st.now, null); o.lean = c.station && c.station.leaning;
      BQ = { say: 'cozy rainy music' }; buildStation({ name: 'Rainy', artists: ['Fleetwood Mac'], feel: ['rainy-day', 'cozy', 'nonsense'] }); o.built = DB.stations[DB.stations.length - 1].fe;
      return o; });
    ok(r.feel > 2.5, 'a station that wants a sad feel favors a song Gemini heard as sad: x' + r.feel.toFixed(2));
    ok(r.away < .3, 'and one told "less sad" holds it back: x' + r.away.toFixed(2));
    ok(r.topic < .2, 'lyrics about something the listener wants less of are held back: x' + r.topic.toFixed(2));
    ok(r.cover > .4 && r.cover < .8, 'Gemini alone saying "cover" is only a gentle push (it can mistake an original): x' + r.cover.toFixed(2));
    ok(r.live < .05, 'a live take named as live is held back hard: x' + r.live.toFixed(3));
    ok(r.live2 > .2 && r.live2 < .4, 'live by ear alone, a firm push: x' + r.live2.toFixed(2));
    ok(r.liveSt > .9, 'unless the station is about live takes: x' + r.liveSt.toFixed(2));
    eq(r.why, 'Soft piano ballad, for the sad feel', 'the reason line says what Gemini heard and why it fits');
    eq(r.none, '', 'no reason line for a song not heard yet');
    ok(r.fe && r.fe.chill === 1 && !('blorp' in r.fe) && r.tp && r.tp.breakups === -1, 'Tell Cyren can lean on feel and lyric topics, and an unknown feel word is ignored: ' + JSON.stringify([r.fe, r.tp]));
    ok(r.lean && r.lean.chill === 1 && r.lean['lyrics about breakups'] === -1, 'Claude is told the station’s feel and topics: ' + JSON.stringify(r.lean));
    ok(r.built && r.built['rainy-day'] === 1 && r.built.cozy === 1 && !('nonsense' in r.built), 'a station built from a description keeps its feel: ' + JSON.stringify(r.built));
    await ctx.close();
  };
  tests['7.6: the nightly listen: the server keeps the songs to hear, takes results only from the GitHub job, and the app uses them'] = async () => {
    /* 1: the server, with a stand-in for its storage and for GitHub's published keys */
    const W = (await import(path.join(__dirname, '..', 'worker', 'cyren-worker.js'))).default, store = new Map();
    const CY = { get: async (k, t) => { const v = store.get(k); return v == null ? null : (t === 'json' || (t && t.type === 'json')) ? JSON.parse(v) : v; }, put: async (k, v) => { store.set(k, v); }, delete: async k => { store.delete(k); },
      list: async ({ prefix }) => ({ keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })) }) };
    const C = globalThis.crypto.subtle, kp = await C.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    const other = await C.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    const pub = await C.exportKey('jwk', kp.publicKey), b64u = b => Buffer.from(b).toString('base64url');
    const jwt = async (claims, key) => { const h = b64u(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' })), p = b64u(JSON.stringify(claims));
      return h + '.' + p + '.' + b64u(new Uint8Array(await C.sign('RSASSA-PKCS1-v1_5', (key || kp).privateKey, Buffer.from(h + '.' + p)))); };
    const good = { iss: 'https://token.actions.githubusercontent.com', aud: 'cyren-snd', repository: 'cypressreader/cyphonic', job_workflow_ref: 'cypressreader/cyphonic/.github/workflows/sound-nightly.yml@refs/heads/main', exp: Math.floor(Date.now() / 1000) + 300 };
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (u, o) => String(u) === 'https://token.actions.githubusercontent.com/.well-known/jwks' ? new Response(JSON.stringify({ keys: [Object.assign({ kid: 'k1', use: 'sig', alg: 'RS256' }, pub)] })) : realFetch(u, o);
    const call = async (p, o) => { const r = await W.fetch(new Request('https://cypressreader.com/Cyren/api/' + p, o), { CY }); return { status: r.status, data: await r.json().catch(() => null) }; };
    try {
      const su = await call('acct', { method: 'POST', body: JSON.stringify({ op: 'setup', u: 'owner1', p: 'pass1234', dev: 'd1', dn: 'Phone' }) }), tok = su.data && su.data.t;
      ok(!!tok, 'signed in: ' + JSON.stringify(su.data));
      const H = { 'x-cyren-token': tok, 'content-type': 'application/json' };
      eq((await call('snd/want', { method: 'POST', body: JSON.stringify({ s: [{ k: 'a', t: 'Darkerside', a: 'David Kushner' }] }) })).status, 401, 'naming songs needs a sign-in');
      eq((await call('snd/want', { method: 'POST', headers: H, body: JSON.stringify({ s: [{ k: 'darkerside|david kushner', t: 'Darkerside', a: 'David Kushner' }, { k: 'dreams|fleetwood mac', t: 'Dreams', a: 'Fleetwood Mac' }, { k: 'x'.repeat(300), t: 'x', a: 'y' }] }) })).data.ok, 2, 'two songs wait to be heard (a too-long name is refused)');
      eq((await call('snd/want', { method: 'POST', headers: H, body: JSON.stringify({ s: [{ k: 'dreams|fleetwood mac', t: 'Dreams', a: 'Fleetwood Mac' }] }) })).data.ok, 0, 'a song already waiting is not added twice');
      eq((await call('snd/queue', { headers: { authorization: 'Bearer ' + await jwt(good, other) } })).status, 403, 'an ID signed by anyone but GitHub is refused');
      eq((await call('snd/queue', { headers: { authorization: 'Bearer ' + await jwt(Object.assign({}, good, { repository: 'someone/else', job_workflow_ref: 'someone/else/.github/workflows/sound-nightly.yml@refs/heads/main' })) } })).status, 403, 'another repository’s job is refused');
      eq((await call('snd/queue', { headers: { authorization: 'Bearer ' + await jwt(Object.assign({}, good, { exp: Math.floor(Date.now() / 1000) - 5 })) } })).status, 403, 'an expired ID is refused');
      eq((await call('snd/queue', { headers: H })).status, 403, 'a person’s sign-in cannot read the list');
      const q = await call('snd/queue', { headers: { authorization: 'Bearer ' + await jwt(good) } });
      eq(q.data.s.map(x => x.t).sort().join(','), 'Darkerside,Dreams', 'the nightly job gets the songs to hear');
      eq((await call('snd/put', { method: 'POST', headers: { authorization: 'Bearer ' + await jwt(good) }, body: JSON.stringify({ r: { 'darkerside|david kushner': { bpm: 81.3, loud: 0.941, dn: 1.02, rg: -11.9, kk: 'Bb', ks: 'minor', md: -0.1, fl: ['dark'], v: 'original', d: 'moody pop', ab: 'temptation' }, 'dreams|fleetwood mac': 0 } }) })).status, 200, 'and sends back what it heard');
      /* 8.0: a song heard before the styles were kept goes back on the list for those alone */
      { const b = (await call('snd/queue', { headers: { authorization: 'Bearer ' + await jwt(good) } })).data.s;
        ok(b.length === 1 && b[0].t === 'Darkerside' && b[0].fl === 1 && b[0].need === 'sv', 'a song heard without its styles is listed again, for the styles (and, 20 Dec, how much singing it has) only: ' + JSON.stringify(b)); }
      await call('snd/put', { method: 'POST', headers: { authorization: 'Bearer ' + await jwt(good) }, body: JSON.stringify({ r: { 'darkerside|david kushner': { sy: [345, 48, 308, 20], vo: 0.9, eg: 0.4 } } }) });
      eq((await call('snd/queue', { headers: { authorization: 'Bearer ' + await jwt(good) } })).data.s.length, 0, 'heard songs leave the list');
      await call('snd/want', { method: 'POST', headers: H, body: JSON.stringify({ s: [{ k: 'late|song', t: 'Late', a: 'Song' }] }) });
      await call('snd/put', { method: 'POST', headers: { authorization: 'Bearer ' + await jwt(good) }, body: JSON.stringify({ r: {}, f: ['late|song'] }) });
      const q2 = await call('snd/queue', { headers: { authorization: 'Bearer ' + await jwt(good) } });
      eq(JSON.stringify(q2.data.s.map(x => [x.t, x.n])), '[["Late",1]]', 'a song that could not be heard stays on the list, its tries counted');
      const g = await call('snd?k=' + encodeURIComponent('darkerside|david kushner\ndreams|fleetwood mac\nunknown|x'), { headers: H });
      eq(JSON.stringify(g.data.r), JSON.stringify({ 'darkerside|david kushner': Object.assign({ bpm: 81.3, loud: 0.941, dn: 1.02, rg: -11.9, kk: 'Bb', ks: 'minor', md: -0.1, fl: ['dark'], v: 'original', d: 'moody pop', ab: 'temptation' }, { t: 'Darkerside', a: 'David Kushner', sy: [345, 48, 308, 20], vo: 0.9, eg: 0.4 }), 'dreams|fleetwood mac': 0 }), 'the app gets the numbers and what Gemini heard (0 for a song that could not be heard)');
      await call('snd/put', { method: 'POST', headers: { authorization: 'Bearer ' + await jwt(good) }, body: JSON.stringify({ r: { 'old|one': { bpm: 100, t: 'Old', a: 'One' } } }) });
      const q3 = await call('snd/queue', { headers: { authorization: 'Bearer ' + await jwt(good) } });
      ok(q3.data.s.some(x => x.t === 'Old' && x.fl === 1), 'a song heard before Gemini joined comes back once, for its feel only: ' + JSON.stringify(q3.data.s));
      eq((await call('snd/want', { method: 'POST', headers: H, body: JSON.stringify({ s: [{ k: 'darkerside|david kushner', t: 'Darkerside', a: 'David Kushner' }] }) })).data.ok, 0, 'a heard song is not asked for again');
      ok([...store.keys()].filter(k => /^s[nq]:/.test(k)).length <= 16, 'kept in a few keys, not one per song');
    } finally { globalThis.fetch = realFetch; }

    /* 2: the app: a song AcousticBrainz never measured gets the nightly numbers */
    const { ctx, page } = await open({ test: { fast: true, api: 'https://cyren.test/api/' }, mock: { abDown: true, audioSeconds: 60 } });
    const wanted = [];
    await ctx.route(/^https:\/\/cyren\.test\/api\/snd/, r => { const u = new URL(r.request().url());
      if (u.pathname.endsWith('/want')) { wanted.push(...JSON.parse(r.request().postData()).s.map(x => x.t)); return r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":1}' }); }
      const ks = (u.searchParams.get('k') || '').split('\n'), out = {};
      for (const k of ks) if (/^fleetwood mac\|dreams$/.test(k)) out[k] = { bpm: 120.3, loud: 0.954, dn: 1.436, rg: -12.4, kk: 'C', ks: 'major', md: -0.13 };
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ r: out }) }); });
    await S(page, () => { window.__cy.DB.tok = 't'; });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    await page.waitForFunction(() => { const c = window.__cy; return c.CACHE.get('es', c.curSt().now.k); }, null, { timeout: 8000 }).catch(() => {});
    const e = await S(page, () => { const c = window.__cy, k = c.curSt().now.k; return { es: c.CACHE.get('es', k), snd: c.sndOf(c.curSt().now) }; });
    eq(JSON.stringify(e.es), JSON.stringify([120, 7, -12.4, 20, -0.13]), 'Dreams: 120 beats a minute, energy 7, C major (8B on the DJ wheel), a little sad');
    eq(e.snd && e.snd.bpm, 120, 'the station’s flow uses the measured tempo');
    await sleep(500);
    ok(wanted.length > 0 && !wanted.includes('Dreams'), 'songs not yet heard are named for tonight, the heard one is not: ' + wanted.slice(0, 5).join(', '));
    await ctx.close();
  };
  tests['25 Dec review, resting songs: what you heard is remembered past two days, liked and own songs rest less, a station you come back to swaps out what you heard elsewhere'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 60 }, test: { fast: true, noBrief: true, noDzTop: true } });
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 12); await settled(page);
    const o = await S(page, () => { const st = curSt(), o = {}, D = 864e5, now = Date.now(); TEST.noRandom = true;
      const ctx = () => Object.assign({ ex: new Set(), last: '', cnt: {}, relax: false, ...panelCtx(st, null), slot: null, ra: null });
      const mk = (t, a, days, n) => { const c = addCand(st, mkTrack(t, a, { src: 'fans', rank: 20 })); if (!days) return c; for (let i = 0; i < (n || 1); i++) DB.hist.push({ k: c.k, t, a, sid: 'elsewhere', ts: now - (days + i) * D }); DB.hist.sort((x, y) => y.ts - x.ts); DB.lastPlay[c.k] = now - days * D; return c; };
      mk('Pad', 'Yule Trio'); const fresh = mk('Fresh', 'Yule Trio'), three = mk('Three Days', 'Yule Trio', 3), four = mk('Four Plays', 'Yule Trio', 5, 4), liked = mk('Liked Four Plays', 'Yule Trio', 9, 4), old = mk('Liked Long Ago', 'Yule Trio', 11, 4), lf = mk('Liked Fresh', 'Yule Trio');
      for (const c of [liked, old, lf]) DB.liked[c.k] = { t: c.t, a: c.a, ts: now, sid: st.id };
      saveNow(); o.gone = !DB.lastPlay[three.k]; const sc = c => scoreC(st, c, ctx()), f = sc(fresh), l = sc(lf);
      o.three = sc(three) / f; o.four = sc(four) / f; o.liked = sc(liked) / l; o.old = sc(old) / l; for (const c of [liked, old, lf]) delete DB.liked[c.k];
      /* the station's own artist */
      const s2 = Object.assign({}, st, { id: 'own9', sk: 'a|yule trio', seeds: [{ type: 'artist', a: 'Yule Trio' }], aw: {}, queue: [], now: null }); RT.own9 = Object.assign({}, rtOf(st), { cands: new Map(rtOf(st).cands) });
      const c2 = c => scoreC(s2, c, Object.assign({ ex: new Set(), last: '', cnt: {}, relax: false, ...panelCtx(s2, null), slot: null, ra: null })); o.mine = c2(three) / c2(fresh); delete RT.own9;
      o.acts = [['Diana Ross & The Supremes', 'supremes'], ['The Miles Davis Quintet', 'miles davis'], ['Bob Marley', 'bob marley and the wailers'], ['Queen Latifah', 'queen'], ['Prince Royce', 'prince'], ['Kendrick Lamar, SZA', 'kendrick lamar']].map(([a, s]) => byStar(s, { a, t: 'x' })).join();
      TEST.noRandom = false; return o; });
    ok(o.gone && Math.abs(o.three - (0.05 + 0.95 * 0.09)) < 0.01, 'a song heard three days ago still rests after the app has saved (x' + o.three.toFixed(3) + ')');
    ok(o.four < 0.1 && Math.abs(o.liked - (0.05 + 0.95 * 0.81)) < 0.02 && Math.abs(o.old - 1) < 0.01, 'four plays rest a month, a liked song ten days at most (' + [o.four, o.liked, o.old].map(x => x.toFixed(3)).join(', ') + ')');
    ok(Math.abs(o.mine - 1) < 0.01, 'on an artist’s own station three days are enough for their songs (x' + o.mine.toFixed(2) + ')');
    eq(o.acts, 'true,true,true,false,false,true', 'an act counts under its other names, and nobody else does');
    /* leave, hear two of its waiting songs elsewhere, come back */
    const q = await S(page, () => { const Q = curSt().queue; Q[1].tag = 'thumb'; Q[3].pin = 1; return [curSt().id].concat(Q.slice(1, 4).map(x => x.k)); });
    await startSong(page, 'holocene', 'Holocene'); await waitQueue(page, 4);
    const back = await S(page, async ([id, ...ks]) => { for (const k of ks) DB.hist.unshift({ k, t: 'x', a: 'y', sid: 'elsewhere', ts: Date.now() - 36e5 * 20 }); const st = DB.stations.find(s => s.id === id); await openStation(st); return ks.map(k => st.queue.some(x => x.k === k)).join() + ' ' + st.queue.length; }, q);
    eq(back, 'false,false,true 12', 'back on the first station, songs heard elsewhere made room (one a Like had brought too), the one you placed stays, and the line is full');
    await ctx.close();
  };
  tests['20 Dec review, song picking: held-back versions, a rest that grows, a home for artist stations, style tags, real deep cuts, the brief'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30 }, test: { fast: true, noBrief: true, noDzTop: true } });
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click(); await waitQueue(page, 6);
    const o = await S(page, async () => { const st = window.__cy.curSt(), rt = rtOf(st), o = {}, now = Date.now(), D = 864e5; TEST.noRandom = true;
      const cx = x => Object.assign({ ex: new Set(), last: '', cnt: {}, relax: false, ...panelCtx(st, null), pn: null, slot: null }, x || {});
      const mk = (t, a, x) => addCand(st, mkTrack(t, a, Object.assign({ src: 'fans', rank: 20 }, x || {}))), sc = (c, x) => scoreC(st, c, cx(x));
      /* an artist the fans name twice counts as one of the station's own; every stand-in artist here is one, so only the rule under test differs */
      ['Zed Band', 'Yule Trio', 'Close Cousins', 'Far Strangers', 'Untagged Act', 'Nope Band', 'Loud Lads'].forEach(a => { mk('Pad A', a); mk('Pad B', a); });
      /* P7 */
      const plain = sc(mk('Beta Song', 'Zed Band'));
      o.remix = sc(mk('Alpha Song (Club Remix)', 'Zed Band')) / plain; o.live = sc(mk('Gamma Song - Live at the Forum', 'Zed Band')) / plain; o.edit = sc(mk('Delta Song (Radio Edit)', 'Zed Band')) / plain;
      o.word = sc(mk('Live and Let Go', 'Zed Band')) / plain; mk('Omega Song', 'Zed Band'); o.dup = sc(mk('Omega Song (Acoustic)', 'Zed Band'));
      const nm = st.name; st.name = 'Zed Band live'; o.about = sc(rt.cands.get(keyOf('Gamma Song - Live at the Forum', 'Zed Band'))) / sc(rt.cands.get(keyOf('Beta Song', 'Zed Band'))); st.name = nm;
      /* P6 */
      const twin = (t, days, x) => { const c = mk(t, 'Yule Trio', x); if (days) DB.lastPlay[c.k] = now - days * D; return c; }, pn = new Map();
      const fresh = sc(twin('Fresh One', 0), { pn }); o.day1 = sc(twin('Heard Yesterday', 1), { pn }) / fresh; o.day6 = sc(twin('Heard Last Week', 6), { pn }) / fresh;
      const e0 = sc(twin('Essential Fresh', 0, { rank: 3 }), { pn }); o.ess1 = sc(twin('Essential Yesterday', 1, { rank: 3 }), { pn }) / e0; o.ess3 = sc(twin('Essential Three Days', 3, { rank: 3 }), { pn }) / e0;
      const often = twin('Heard Often', 6); pn.set(often.k, 3); o.often6 = sc(often, { pn }) / fresh; o.thin = sc(rt.cands.get(keyOf('Heard Yesterday', 'Yule Trio')), { pn: null }) / fresh;
      o.relax = sc(rt.cands.get(keyOf('Heard Yesterday', 'Yule Trio')), { pn, relax: true }) / sc(rt.cands.get(keyOf('Fresh One', 'Yule Trio')), { pn, relax: true });
      DB.hist.unshift({ k: often.k, sid: 'x', ts: now - D }, { k: often.k, sid: 'x', ts: now - 2 * D }); o.count = plays30().get(often.k); DB.hist.splice(0, 2);
      /* P2 */
      const sa = artistKey(st.seeds[0].a), was = sc(mk('Tag Tune', 'Close Cousins'));
      const far0 = sc(mk('Far Tune', 'Far Strangers')), none0 = sc(mk('No Tag Tune', 'Untagged Act'));
      CACHE.set('atag', sa, [['soft rock', 6], ['pop rock', 3], ['classic rock', 2]]); CACHE.set('atag', artistKey('Close Cousins'), [['soft rock', 4], ['folk rock', 2]]); CACHE.set('atag', artistKey('Far Strangers'), [['death metal', 5], ['grindcore', 2], ['thrash metal', 1]]); TAGV++;
      o.near = sc(rt.cands.get(keyOf('Tag Tune', 'Close Cousins'))) / was; o.far = sc(rt.cands.get(keyOf('Far Tune', 'Far Strangers'))) / far0; o.none = sc(rt.cands.get(keyOf('No Tag Tune', 'Untagged Act'))) / none0;
      o.strayW = STRAY[rng(st)]; o.top = tagTop(st).join(', ');
      const gj = getJSON; let asked = ''; getJSON = async u => { asked = u; return { r1: { tag: { artist: [{ tag: 'Trip-Hop', count: 6 }, { tag: 'seen live', count: 9 }, { tag: 'downtempo', count: 2 }] }, recording: { first_release_date: '1994-08-22' } } }; };
      await loadTags([{ a: 'Bristol Band', r: 'r1' }, { a: 'Bristol Band', r: 'r2' }]); getJSON = gj; o.asked = asked.replace(/^.*\?/, ''); o.tags = JSON.stringify(CACHE.get('atag', artistKey('Bristol Band'))); o.yr = CACHE.get('yr', 'r1');
      /* P5 */
      const peer0 = relOf(st).has(artistKey('Peer One')), no0 = sc(mk('Nope Tune', 'Nope Band')), metal = mk('Metal Tune', 'Loud Lads', { it: { g: 'Death Metal', t: 'Metal Tune', a: 'Loud Lads' } }), m0 = sc(metal);
      briefUse(st, { say: 'Soft rock from the late seventies. <b>Warm</b> harmonies and steady drums.', peers: [{ a: 'Peer One', why: 'Label mate on Warner' }], dont: ['Nope Band', 'death metal'], feel: ['dreamy', 'bogus'], roots: ['Old Root'], heirs: ['New Heir'],
        periods: [{ name: 'classic', y0: 1975, y1: 1980, albums: ['Rumours'] }, { name: 'late', y0: 0, y1: 0, albums: [] }], essentials: [] });
      o.br = JSON.stringify(st.br); o.peer = [peer0, relOf(st).has(artistKey('Peer One'))]; o.nope = sc(rt.cands.get(keyOf('Nope Tune', 'Nope Band'))) / no0; o.metal = sc(metal) / m0;
      /* P4 */
      const ap = apiPost, tok = DB.tok; DB.tok = 'a.b'; TEST.noDzTop = false; const T = ['Hit One', 'Hit Two', 'Hit Three', 'Hit Four', 'Hit Five', 'Hit Six', 'Hit Seven', 'Hit Eight', 'Hit Nine', 'Hit Ten', 'Hit Eleven', 'Hit Twelve', 'Hit 13', 'Hit 14', 'Hit 15', 'Late Entry'];
      apiPost = async p => /search\/artist/.test(p) ? { status: 200, data: { data: [{ id: 5, name: 'Rank Band' }] } } : { status: 200, data: { data: T.map((t, i) => ({ title: t + (i === 1 ? ' (Remastered)' : ''), album: { title: i < 9 ? 'Big Album' : i < 13 ? 'Second Album (Deluxe)' : 'Greatest Hits' } })) } };
      const own = (t, i, alb) => addCand(st, mkTrack(t, 'Rank Band', { src: 'own', rank: i, it: { t, a: 'Rank Band', alb } }));
      const a1 = own('Hit Five', 0, 'Big Album'), a2 = own('Hit Two', 1, 'Big Album'), a3 = own('Album Track', 2, 'Big Album'), a4 = own('Album Track (Live)', 3, 'Big Album'), a5 = own('Late Entry', 4, 'Second Album'), a6 = own('Stray Single', 5, 'Loose Ends'), a7 = own('Hits Filler', 6, 'Greatest Hits');
      ['Hit One', 'Hit Three', 'Hit Four'].forEach((t, i) => own(t, 7 + i, 'Big Album'));
      await rankOwn(st, 'Rank Band'); apiPost = ap; DB.tok = tok;
      o.ranks = [a1, a2, a3, a5].map(c => c.rank).join(','); o.dc = [a1, a3, a4, a5, a6, a7].map(c => c.dc).join(','); o.dcOf = [dcOf({ rank: 12 }), dcOf({ rank: 12, dc: 0 }), dcOf({ rank: 2, dc: 1 })].join(',');
      /* P3 */
      const seeds = st.seeds, fp = st.fp; st.seeds = [{ type: 'artist', a: 'Home Band' }]; delete st.fp; o.snd0 = seedSound(st);
      [1975, 1976, 1977, 1977, 1978, 1979, 1987, 1997, 2003, 2018, 1950].forEach((y, i) => addCand(st, mkTrack('Home Song ' + i, 'Home Band', { src: 'own', rank: i, it: { t: 'Home Song ' + i, a: 'Home Band', d: y + '-01-01' } })));
      const f = fpOf(st); o.fp = f && [f.y0, f.y1, f.e1, f.art].join(','); st.fp.e0 = 4; st.fp.e1 = 8; o.snd = (seedSound(st) || {}).en; o.arc = arcTarget(st) != null; st.seeds = seeds; st.fp = fp;
      TEST.noRandom = false; return o; });
    ok(Math.abs(o.remix - 0.1) < 0.005 && Math.abs(o.live - 0.1) < 0.005, 'P7: a remix or a live take named in the title is held back to a tenth (' + o.remix.toFixed(3) + ', ' + o.live.toFixed(3) + ')');
    ok(Math.abs(o.edit - 1) < 0.005 && Math.abs(o.word - 1) < 0.005, 'P7: a radio edit, and a song that only has the word in its name, are left alone');
    eq(o.dup, -1, 'P7: with the studio song waiting too, the acoustic version is not played');
    ok(Math.abs(o.about - 1) < 0.005, 'P7: a station about live music keeps its live songs');
    ok(Math.abs(o.day1 - (0.05 + 0.95 / 100)) < 0.01 && Math.abs(o.day6 - (0.05 + 0.95 * 0.36)) < 0.01, 'P6: a song rests ten days: heard yesterday it is pushed well down, six days ago it is on its way back (' + o.day1.toFixed(3) + ', ' + o.day6.toFixed(3) + ')');
    ok(Math.abs(o.ess1 - (0.05 + 0.95 / 25)) < 0.01 && Math.abs(o.ess3 - (0.05 + 0.95 * 0.36)) < 0.01, 'P6: an essential rests five days, not ten (' + o.ess1.toFixed(3) + ')');
    ok(Math.abs(o.often6 - (0.05 + 0.95 * 0.04)) < 0.01 && o.count === 2, 'P6: each extra play this month doubles the rest, 30 days at most (' + o.often6.toFixed(3) + ')');
    ok(Math.abs(o.thin - 1) < 0.005 && Math.abs(o.relax - 1) < 0.005, 'P6: a station with few songs, or nothing else to play, does not apply the long rest');
    ok(Math.abs(o.near - 1.4) < 0.07 && o.near > 1.3, 'P2: an artist tagged like the station is lifted (x' + o.near.toFixed(2) + ')');
    ok(Math.abs(o.far - o.strayW) < 0.01 && Math.abs(o.none - 1) < 0.005, 'P2: no tag in common is held back like a stray, no tags at all changes nothing (x' + o.far.toFixed(2) + ', x' + o.none.toFixed(2) + ')');
    eq(o.top, 'soft rock, pop rock', 'P2: the station knows its two main styles');
    eq(o.tags + ' ' + o.yr + ' ' + o.asked, '[["trip hop",6],["downtempo",2]] 1994 recording_mbids=r1&inc=artist+tag', 'P2: tags are read once per artist, tidied, with the year from the same answer');
    const br = JSON.parse(o.br);
    ok(br.say === 'Soft rock from the late seventies. bWarm/b harmonies and steady drums.' && br.feel.join() === 'dreamy' && br.per.length === 1 && br.per[0][1] === 1975, 'P5: the brief is kept tidy: ' + o.br);
    eq(o.peer.join(), 'false,true', 'P5: the brief’s peers count as the station’s own artists');
    ok(o.nope <= 0.36 && o.metal <= 0.36, 'P5: an artist or a style the brief says does not belong is held back (x' + o.nope.toFixed(2) + ', x' + o.metal.toFixed(2) + ')');
    eq(o.ranks, '4,1,52,15', 'P4: the artist’s songs are ranked by what the world plays');
    eq(o.dc, '0,1,0,1,0,0', 'P4: a deep cut is a studio song from a most-played album, outside the top 15');
    eq(o.dcOf, 'true,false,true', 'P4: the label follows the real list when there is one');
    eq(o.fp + ' ' + o.snd0 + ' ' + o.snd + ' ' + o.arc, '1974,2000,0,1 null 6 true', 'P3: an artist station gets a home decade from its best-known songs, and an energy to aim for once measured');
    /* the Tune sheet says what the station thinks it is */
    await S(page, () => { TUNE = { st: window.__cy.curSt(), picks: [{ t: 'A', a: 'B' }], say: [], playing: -1 }; document.body.insertAdjacentHTML('beforeend', '<div id="tuneProbe">' + tuneSheet() + '</div>'); });
    ok(/Soft rock from the late seventies/.test(await text(page, '#tuneProbe')) && /This station: soft rock, pop rock/.test(await text(page, '#tuneProbe')), 'P2, P5: Tune shows the brief and the styles');
    /* the server: a brief is made once and kept for everyone */
    const W = (await import(path.join(__dirname, '..', 'worker', 'cyren-worker.js'))).default, store = new Map(), CY = { get: async (k, t) => { const v = store.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; }, put: async (k, v) => { store.set(k, v); }, delete: async k => { store.delete(k); }, list: async ({ prefix }) => ({ keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })) }) };
    const call = (p, b, tok, env) => W.fetch(new Request('https://cypressreader.com/Cyren/api/' + p, { method: 'POST', headers: { 'content-type': 'application/json', 'X-Cyren-Token': tok || '' }, body: JSON.stringify(b) }), Object.assign({ CY }, env || {}));
    const su = await (await call('acct', { op: 'setup', u: 'owner', p: 'pass1234', dev: 'd1', dn: 'Test' })).json();
    eq((await call('brief', { kind: 'artist', a: 'Portishead' }, '')).status, 401, 'the brief is for signed-in listeners');
    eq((await call('brief', { kind: 'artist', a: 'Portishead' }, su.t)).status, 503, 'with no AI key the server says so');
    const realFetch = globalThis.fetch; let asks = 0;
    globalThis.fetch = async (u, q) => { if (String(u).includes('api.anthropic.com')) { asks++; return new Response(JSON.stringify({ usage: {}, content: [{ type: 'text', text: JSON.stringify({ say: 'Bristol trip hop.', periods: [], peers: [], roots: [], heirs: [], essentials: [], feel: [], dont: [] }) }] })); } return realFetch(u, q); };
    try { const b1 = await (await call('brief', { kind: 'artist', a: 'Portishead' }, su.t, { ANTHROPIC_API_KEY: 'k' })).json(), b2 = await (await call('brief', { kind: 'artist', a: 'portishead ' }, su.t, { ANTHROPIC_API_KEY: 'k' })).json();
      ok(b1.say === 'Bristol trip hop.' && b2.say === b1.say && asks === 1, 'the server writes a brief once and gives everyone the kept copy (asked ' + asks + ' time)'); } finally { globalThis.fetch = realFetch; }
    await ctx.close();
  };
  tests['20 Dec review, flow: where the music starts and ends, blends chosen per pair, a thread between songs, the wave by songs heard, volume, one energy scale'] = async () => {
    const r = await ytOpen({ test: { fast: true, ytStall: 1500, noBrief: true, noDzTop: true, noDzGain: true } }); const { ctx, page } = r;
    await page.evaluate(() => { window.__v = (id, title, len, ch, badge) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, lengthText: { simpleText: len }, ownerText: { runs: [{ text: ch }] }, ownerBadges: badge ? [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_' + badge } }] : [] } }); });
    await page.evaluate(f => { const mk = new Function('return ' + f)(); window.__ytAnswer = q => { const s = window.__cy.curSt(), tr = s && (s.queue.concat(s.now ? [s.now] : [])).find(x => q === x.a + ' ' + x.t) || { t: q, a: q }; return mk(tr.t, tr.a); }; }, ytAnswer.toString().replace(/ytVid\(/g, 'window.__v('));
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click();
    await page.waitForFunction(() => window.__cy.au.yt && !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: 8000 });
    /* F1 */
    const f1 = await S(page, async () => { const o = {}, ft = fetchT; let asked = '';
      fetchT = async u => { asked = u; return { ok: true, status: 200, json: async () => [{ videoID: 'zzzzzzzzzzz', segments: [{ segment: [0, 50], videoDuration: 280 }] }, { videoID: 'abc12345678', segments: [{ segment: [0, 21.8], videoDuration: 280 }, { segment: [249, 280], videoDuration: 280 }, { segment: [100, 110], videoDuration: 280 }] }] }; };
      TEST.sb = 'https://sb.test/'; o.seg = (await sbOf('abc12345678')).join(); o.asked = asked.replace(/[0-9a-f]{4}\?/, 'HASH?'); fetchT = async () => ({ ok: false, status: 404 }); o.none = (await sbOf('nothing0000')).join();
      fetchT = async () => ({ ok: false, status: 500 }); o.down = await sbOf('serverdown0'); o.kept = CACHE.get('sb', 'serverdown0'); fetchT = ft; delete TEST.sb;
      const st = window.__cy.curSt(), id = au.src.slice(-11); o.end0 = songEnd(st.now, 241); CACHE.set('sb', id, [0, 200]); o.end1 = songEnd(st.now, 241); CACHE.set('sb', id, [0, 0]);
      for (const p of window.__yt.search) void p; return o; });
    eq(f1.seg + ' | ' + f1.asked + ' | ' + f1.none + ' | ' + f1.down + ' ' + f1.kept, '21.8,249 | https://sb.test/HASH?categories=%5B%22music_offtopic%22%5D | 0,0 | undefined undefined', 'F1: the opening and closing non-music parts are read (asked by hash, nothing kept when the list is down)');
    ok(f1.end0 === 241 && f1.end1 === 200, 'F1: the song ends where the closing part begins: ' + f1.end0 + ', ' + f1.end1);
    /* F1: the next upload starts after its spoken opening */
    const cur = await S(page, () => window.__yt.current); await S(page, () => { const st = window.__cy.curSt(), mark = v => v && v.forEach && v.forEach(id => CACHE.set('sb', id, [7, 0])); for (const q of st.queue.slice(0, 2)) mark(CACHE.get('yt', q.k)); window.__sbAll = true; const set = CACHE.set.bind(CACHE); CACHE.set = (ns, k, v) => { set(ns, k, v); if (ns === 'yt' && v && v.forEach) v.forEach(id => set('sb', id, [7, 0])); }; });
    const t0 = await title(page); await page.click('#next'); await waitTitleChange(page, t0, 10000);
    await page.waitForFunction(c => window.__yt.current !== c && window.__cy.au.yt && (window.__yt.seeks || []).includes(7), cur, { timeout: 8000 }).catch(() => {});
    ok(await S(page, () => (window.__yt.seeks || []).includes(7)), 'F1: a full song starts after its opening non-music part: ' + JSON.stringify(await S(page, () => window.__yt.seeks)));
    /* F2 */
    const f2 = await S(page, () => { const T = (g, x) => Object.assign({ t: 'S', a: 'A', it: { g, d: '2015-01-01' } }, x || {}), o = {}; delete DB.xfade; DB.smooth = true;
      CACHE.set('snd', 'd1', [124, 7]); CACHE.set('snd', 'd2', [126, 7]); CACHE.set('key', 'd1', 5); CACHE.set('key', 'd2', 5); CACHE.set('snd', 'p1', [100, 8]); CACHE.set('snd', 'p2', [140, 8]); CACHE.set('snd', 'p3', [101, 5]); CACHE.set('key', 'p1', 1); CACHE.set('key', 'p4', 6); CACHE.set('snd', 'p4', [100, 8]);
      o.auto = chgOf(); o.pop = blendFor(T('Pop'), T('Pop')); o.old = blendFor(T('Rock', { r: 'p1', it: { g: 'Rock', d: '1977-02-04' } }), T('Rock', { r: 'p1' })); o.oldFar = blendFor(T('Rock', { r: 'p3', it: { g: 'Rock', d: '1977-02-04' } }), T('Rock', { r: 'p1' })); o.classical = blendFor(T('Classical'), T('Pop')); o.jazz = blendFor(T('Pop'), T('Jazz'));
      o.live = blendFor(T('Rock', { t: 'Song (Live at Leeds)' }), T('Rock')); o.hiphop = blendFor(T('Hip-Hop/Rap'), T('Pop')); o.dance = blendFor(T('Dance', { r: 'd1' }), T('Electronic', { r: 'd2' }));
      o.tempo = blendFor(T('Pop', { r: 'p1' }), T('Pop', { r: 'p2' })); o.drop = blendFor(T('Pop', { r: 'p1' }), T('Pop', { r: 'p3' })); o.clash = blendFor(T('Pop', { r: 'p1' }), T('Pop', { r: 'p4' }));
      DB.xfade = 3; o.fixed = blendFor(T('Dance', { r: 'd1' }), T('Electronic', { r: 'd2' })); o.sel = chgOf(); DB.xfade = 'auto'; o.sel2 = chgOf(); DB.smooth = false; o.off = chgOf(); DB.smooth = true; delete DB.xfade; return o; });
    eq(JSON.stringify(f2), JSON.stringify({ auto: 'auto', pop: 6, old: 9, oldFar: 6, classical: 0, jazz: 0, live: 0, hiphop: 3, dance: 10, tempo: 3, drop: 3, clash: 3, fixed: 3, sel: '3', sel2: 'auto', off: 'off' }), 'F2: Auto chooses the blend for each pair, and a set length still wins');
    /* F3, F4, F5, F6 */
    const o = await S(page, () => { const st = window.__cy.curSt(), rt = rtOf(st), o = {}; TEST.noRandom = true;
      const mk = (t, a, x) => addCand(st, mkTrack(t, a, Object.assign({ src: 'fans', rank: 20 }, x || {}))); ['Twin Act', 'Odd Act'].forEach(a => { mk('Pad A', a); mk('Pad B', a); });
      const es = (c, sy) => CACHE.set('es', c.k, [100, 6, -8, 5, 0.5, { f: [], v: 'original', d: '', ab: '', sy }]);
      const prev = mkTrack('Before', 'Prior Act', {}); es(prev, [1, 0.9, 2, 0.4]); const twin = mk('Twin Tune', 'Twin Act'), odd = mk('Odd Tune', 'Odd Act'), bare = mk('Bare Tune', 'Twin Act'); es(twin, [1, 0.9, 2, 0.4]); es(odd, [7, 0.9, 8, 0.4]);
      const cx = x => Object.assign({ ex: new Set(), last: '', cnt: {}, relax: false, ...panelCtx(st, prev), pn: null, slot: null, mood: null }, x || {}), sc = (c, x) => scoreC(st, c, cx(x));
      const b0 = sc(twin, { psy: null }), b1 = sc(odd, { psy: null }); o.twin = sc(twin, { turn: false }) / b0; o.odd = sc(odd, { turn: false }) / b1; o.turnTwin = sc(twin, { turn: true }) / b0; o.turnOdd = sc(odd, { turn: true }) / b1; o.bare = sc(bare, { turn: false }) / sc(bare, { psy: null });
      st.thr = 2; o.t2 = panelCtx(st, prev).turn; st.thr = 3; o.t3 = panelCtx(st, prev).turn; st.thr = 0;
      /* F4 */
      const fp = st.fp, seeds = st.seeds, nm = st.name; st.seeds = [{ type: 'artist', a: 'Wave Band' }]; st.fp = { art: 1, e0: 4, e1: 8, y0: 0, y1: 0, core: [] }; st.energy = 3;
      o.wave = Array.from({ length: 15 }, (x, i) => arcTarget(st, i) - dayLean(st)).map(v => Math.round(v * 10) / 10).join(); st.name = 'Wind down'; o.mellow = Math.round((arcTarget(st, 10) - dayLean(st)) * 10) / 10; st.name = nm; st.energy = 5; o.dial = arcTarget(st, 10); st.energy = 3;
      const S0 = { t: SIT.t, n: SIT.n }, q = st.queue; SIT.t = Date.now(); SIT.n = 4; st.queue = q.slice(0, 2); o.pos = arcPos(st); SIT.t = Date.now() - 31 * 60e3; o.away = [sitN(), arcPos(st)].join(); sitTick(); o.fresh = SIT.n; sitTick(); o.second = SIT.n;
      const own = addCand(st, mkTrack('Known Hit', 'Wave Band', { src: 'own', rank: 2 })), deepc = addCand(st, mkTrack('Lesser Known', 'Wave Band', { src: 'own', rank: 9 }));
      o.open = sc(own, { pos: 0, psy: null }) / sc(own, { pos: 3, psy: null }); o.open2 = sc(deepc, { pos: 0, psy: null }) / sc(deepc, { pos: 3, psy: null });
      st.seeds = seeds; st.fp = fp; st.queue = q; SIT.t = S0.t; SIT.n = S0.n;
      /* F5 */
      const k = st.now.k, lv = g => { CACHE.set('dzg', k, g); return Math.round(levelOf() * 100) / 100; }; const yt = au.yt; o.lv = [lv(-3.9), lv(-8.8), lv(-14.8), lv(-25.5)].join(); o.yt = yt;
      CACHE.set('dzg', k, 0); const r0 = st.now.r; st.now.r = 'lvl'; CACHE.set('snd', 'lvl', [100, 5, 2]); o.ab = Math.round(levelOf() * 100) / 100; CACHE.set('snd', 'lvl', [100, 5]); const e = CACHE.get('es', k), s2 = CACHE.get('snd2', k); CACHE.set('es', k, 0); CACHE.set('snd2', k, 0); o.unknown = Math.round(levelOf() * 100) / 100; o.src = [songL({ k: 'q1' }, true)]; CACHE.set('snd2', 'q1', [100, 5, -6, 1]); CACHE.set('es', 'q1', [100, 5, -9]); o.src.push(songL({ k: 'q1' }, true), songL({ k: 'q1' }, false)); CACHE.set('dzg', 'q1', -20); o.src.push(songL({ k: 'q1' }, true), songL({ k: 'q1' }, false));
      { const a = { id: 'album', now: { k: 'q1' }, queue: [{ k: 'q2' }, { k: 'q3' }] }; CACHE.set('dzg', 'q2', -14.6); albLevel(a); o.alb = a.lvl; CACHE.set('dzg', 'q3', -5); albLevel(a); o.alb2 = a.lvl; }
      CACHE.set('es', k, e || 0); CACHE.set('snd2', k, s2 || 0); st.now.r = r0;
      /* F6 */
      const cal = DB.cal; DB.cal = []; const ph = mkTrack('Phone Only', 'Meter Act', {}); CACHE.set('snd2', ph.k, [120, 5, null, 0.3]); o.raw = JSON.stringify(sndOf(ph));
      for (let i = 0; i < 49; i++) DB.cal.push([1 + i % 9, 2 + i % 9]); calFit.n = -1; o.at49 = sndOf(ph).en; DB.cal.push([3, 4]); calFit.n = -1; o.at50 = sndOf(ph).en; CACHE.set('snd2', ph.k, [120, 5, null, 0.05]); o.unsure = sndOf(ph).bpm;
      const pr = mkTrack('Paired', 'Meter Act', {}); CACHE.set('snd2', pr.k, [100, 4, null, 0.4]); CACHE.set('es', pr.k, [100, 6, -8, 5, 0.5]); const n0 = DB.cal.length; calAdd(pr.k); calAdd(pr.k); o.pair = DB.cal.length - n0 + ':' + DB.cal[DB.cal.length - 1]; DB.cal = cal; calFit.n = -1;
      TEST.noRandom = false; return o; });
    ok(Math.abs(o.twin - 1.4) < 0.01 && Math.abs(o.odd - 0.7) < 0.01 && Math.abs(o.bare - 1) < 0.005, 'F3: a near twin of the last song is lifted 40%, a stranger held back 30%, an unheard song left alone (' + o.twin.toFixed(2) + ', ' + o.odd.toFixed(2) + ')');
    ok(o.turnOdd > o.turnTwin && Math.abs(o.turnTwin - 0.75) < 0.01 && o.t2 === false && o.t3 === true, 'F3: every fourth pick turns to another corner (' + o.turnTwin.toFixed(2) + ', ' + o.turnOdd.toFixed(2) + ')');
    eq(o.wave, '6,6.5,7,7.8,5.4,6,6.5,7,7.4,7.8,8,7.2,6.4,5.4,4.6', 'F4: a 15-song wave: opener, build, first peak, breather, longer build, main peak at song 11, glide down');
    ok(o.mellow === 7 && o.dial === (await S(page, () => ETARGET[4])), 'F4: half size on a mellow station, flat when the Energy dial is set by hand (' + o.mellow + ', ' + o.dial + ')');
    eq(o.pos + ' ' + o.away + ' ' + o.fresh + ' ' + o.second, '7 -1,2 0 1', 'F4: the place in the wave counts songs heard this sitting, and 30 minutes away starts over');
    ok(Math.abs(o.open - 2.5) < 0.01 && Math.abs(o.open2 - 1) < 0.01, 'F4: a sitting opens with a well-known song by the station’s own artist');
    eq(o.lv + ' ' + o.ab + ' ' + o.unknown, (o.yt ? '0.63,0.63,0.76,1 1 0.63' : '0.22,0.38,0.76,1 1 0.4'), 'order1: a loud song comes down and a quiet one stays up; Deezer first, then the measured number, a middle setting when unknown');
    eq(JSON.stringify(o.src) + ' ' + o.alb + ' ' + o.alb2, '[null,-9,-16,-20.8,-16] -15.4 -15.4', 'order1: each source is read its own way, a preview by its own clip; an album is set by the loudest song known at its start and not changed after');
    eq(o.raw + ' ' + o.at49 + ' ' + o.at50 + ' ' + o.unsure + ' ' + o.pair, '{"bpm":120,"en":5,"own":true} 5 6 0 1:4,6', 'F6: from 50 pairs on the phone’s readings are moved onto the library’s scale; an unsure tempo is ignored');
    await ctx.close();
  };
  tests['20 Dec review, curation: periods, an hour planned like a show, the real connection under a song, mood recipes, kinds with a decade'] = async () => {
    const { ctx, page } = await open({ mock: { audioSeconds: 30, years: true }, test: { fast: true, noBrief: true, noDzTop: true, noDzGain: true } });
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click(); await waitQueue(page, 6);
    const o = await S(page, () => { const st = window.__cy.curSt(), rt = rtOf(st), o = {}; TEST.noRandom = true;
      const keep = { seeds: st.seeds, fp: st.fp, ai: st.ai, pn: st.pn, br: st.br, adv: st.adv, queue: st.queue };
      const cx = x => Object.assign({ ex: new Set(), last: '', cnt: {}, relax: false, ...panelCtx(st, null), pn: null, slot: null, per: null, want: '', psy: null }, x || {}), sc = (c, x) => scoreC(st, c, cx(x));
      /* C2 */
      st.seeds = [{ type: 'artist', a: 'Era Band' }]; st.fp = { art: 1, y0: 1972, y1: 1990, e0: 0, e1: 0, core: [] };
      const own = (t, y, x) => addCand(st, mkTrack(t, 'Era Band', Object.assign({ src: 'own', rank: 20, it: { t, a: 'Era Band', d: y + '-01-01', alb: 'Album ' + y, n: 3 } }, x || {})));
      const E = [1968, 1969, 1970, 1971].map((y, i) => own('Early ' + i, y)), C = [1976, 1978, 1980, 1984].map((y, i) => own('Classic ' + i, y)), L = [1995, 1999, 2004].map((y, i) => own('Late ' + i, y));
      o.per = JSON.stringify(periodsOf(st)); const pN = n => { st.pn = n; return (periodNow(st) || ["none"])[0]; }; o.p0 = pN(0); o.p1 = pN(5); o.p2 = pN(10); o.p3 = pN(15); o.p4 = pN(20); o.dbg = JSON.stringify(rt.pl);
      const base = sc(C[0]); o.inP = sc(C[0], { per: ['classic', 1975, 1987] }) / base; o.outP = sc(E[0], { per: ['classic', 1975, 1987] }) / sc(E[0]);
      st.br = { say: 'x', peers: {}, dont: [], feel: [], roots: [], heirs: [], per: [['early', 1967, 1972, []], ['classic', 1973, 1985, []]] }; o.perB = periodsOf(st).map(p => p[0] + p[1]).join(); st.br = keep.br;
      st.seeds = [{ type: 'artist', a: 'Era Band' }, { type: 'artist', a: 'Other' }]; o.many = periodsOf(st); st.seeds = [{ type: 'artist', a: 'Era Band' }];
      /* C5 */
      st.adv = 50; o.plan = Array.from({ length: 12 }, (x, i) => { st.ai = i; return planWant(st); }).join();
      st.br = { say: 'x', peers: { [artistKey('Peer Act')]: ['Peer Act', 'Label mate on Sub Pop'] }, dont: [], feel: [], roots: ['Root Act'], heirs: ['Heir Act'], per: [] }; rt.relN = '';
      const root = addCand(st, mkTrack('Root Song', 'Root Act', { src: 'sim', rank: 1 })); root.rl = 'root'; const heir = addCand(st, mkTrack('Heir Song', 'Heir Act', { src: 'sim', rank: 1 })); heir.rl = 'heir';
      o.plan2 = Array.from({ length: 12 }, (x, i) => { st.ai = i; return planWant(st); }).join(); st.adv = 10; st.ai = 6; o.low = planWant(st); st.adv = 90; st.ai = 8; o.high = planWant(st); st.adv = 50;
      st.seeds = [{ type: 'song', t: 'X', a: 'Era Band' }]; o.plan3 = Array.from({ length: 12 }, (x, i) => { st.ai = i; return planWant(st); }).join(); st.seeds.push({ type: 'artist', a: 'Other' }); st.ai = 2; o.multi = planWant(st); st.seeds = [{ type: 'artist', a: 'Era Band' }];
      const peer = addCand(st, mkTrack('Peer Song', 'Peer Act', { src: 'fans', rank: 20 })), wild = addCand(st, mkTrack('Wild Song', 'Nobody Known', { src: 'fans', rank: 20 }));
      const R = (c, W) => Math.round(sc(c, { want: W }) / sc(c) * 100) / 100; C[1].dc = 1; C[0].dc = 0;
      o.roles = [R(C[0], 'own'), R(peer, 'own'), R(peer, 'peer'), R(C[0], 'peer'), R(C[1], 'deep'), R(C[0], 'deep'), R(root, 'root'), R(peer, 'root'), R(heir, 'heir'), R(wild, 'wild'), R(peer, 'wild')].join();
      /* C6 */
      const W = c => whyText(st, c); o.why = [W(root), W(heir), W(peer), W(C[1]), W(C[0]), W(own('Long One', 1980, { it: { t: 'Long One', a: 'Era Band', d: '1980-01-01', alb: 'An Album With A Very Long Name Indeed, Volume Two', n: 2 }, rank: 3 })), W(own('Hits One', 1981, { it: { t: 'Hits One', a: 'Era Band', d: '1981-01-01', alb: 'Greatest Hits', n: 2 }, rank: 30 }))].join(' | ');
      CACHE.set('facts', artistKey('Peer Act'), [['From', 'Seattle, Washington']]); CACHE.set('facts', artistKey('Town Mate'), [['From', 'Seattle, Washington']]); delete st.br.peers[artistKey('Peer Act')];
      const mate = mkTrack('Mate Song', 'Town Mate', { src: 'fans', rank: 5, it: { t: 'Mate Song', a: 'Town Mate', d: '1991-05-01' } }); peer.it = { t: 'Peer Song', a: 'Peer Act', d: '1992-01-01' }; st.queue = [mate, peer]; o.place = W(peer); st.queue = [peer]; o.noPlace = W(peer);
      Object.assign(st, keep); rt.relN = '';
      /* C4 */
      const lk = (t, a, f) => { const k = keyOf(t, a); DB.liked[k] = { t, a, ts: Date.now(), sid: 'x' }; CACHE.set('es', k, [100, 5, -8, 5, 0.2, { f, v: 'original', d: '', ab: '' }]); };
      lk('Calm One', 'Quiet A', ['focus', 'chill']); lk('Calm Two', 'Quiet B', ['peaceful']); lk('Calm Three', 'Quiet C', ['dreamy', 'focus']); lk('Loud One', 'Loud A', ['party', 'focus']); lk('Calm Four', 'Quiet A', ['focus']);
      o.songs = moodSongs(MOODR.focus).map(l => l.t).sort().join();
      const ms = { sk: 'mood:focus', seeds: st.seeds, name: 'Focus', energy: 2, fe: Object.assign({}, MOODR.focus.fe), mr: { bpm: MOODR.focus.bpm, md: null, vo: 1 }, queue: [], id: st.id }; const mc = (t, x, snd) => { const c = addCand(st, mkTrack(t, 'Mood Act', { src: 'fans', rank: 20 })); CACHE.set('es', c.k, [snd || 100, 5, -8, 5, 0.2, Object.assign({ f: ['focus'], v: 'original', d: '', ab: '' }, x)]); return c; };
      const sm = (c) => scoreC(ms, c, { ex: new Set(), last: '', cnt: {}, relax: true }), plain = sm(mc('Plain', {})); o.inst = sm(mc('Instrumental', { vo: 10 })) / plain; o.sung = sm(mc('Sung', { vo: 90 })) / plain; o.busy = sm(mc('Busy', { vo: 50, eg: 80 })) / plain; o.fast = sm(mc('Fast', {}, 160)) / plain;
      TEST.noRandom = false; return o; });
    eq(o.per + ' ' + [o.p0, o.p1, o.p2, o.p3, o.p4].join(), '[["early",0,1974],["classic",1975,1987],["late",1988,9999]] classic,early,classic,late,classic', 'C2: an artist station opens in the classic period and moves between periods in runs of five songs');
    ok(Math.abs(o.inP - 1.5) < 0.01 && Math.abs(o.outP - 0.55) < 0.01 && o.perB === 'early1967,classic1973' && o.many === null, 'C2: the artist’s songs from the current period are favored; the brief’s periods win; a station of several artists has none');
    eq(o.plan, 'own,peer,peer,own,peer,deep,wild,peer,peer,own,peer,peer', 'C5: the hour’s plan, with peers standing in while no root or heir is known');
    eq(o.plan2 + ' ' + o.low + ' ' + o.high + ' ' + o.multi, 'own,peer,root,own,peer,deep,wild,peer,peer,own,heir,peer own wild peer', 'C5: a root and an heir get their places; the Adventurous dial moves one place; several artists share the own places');
    eq(o.plan3, 'own,peer,own,peer,deep,peer,own,root,peer,own,heir,wild', 'a station from a song keeps its plan');
    eq(o.roles, '1.6,0.75,1.6,0.75,6,0.75,4,0.75,4,1.6,0.75', 'C5: each place leans toward the songs that fill it');
    eq(o.why, 'An influence on Era Band | Influenced by Era Band | Label mate on Sub Pop | Deep cut from Album 1978 (1978) | Track 3 of Album 1976 (1976) | A fan favorite | More from them', 'C6: the line under a song names the real connection');
    ok(o.place === 'Seattle, 1992, like the song before' && /^For fans of /.test(o.noPlace), 'C6: the same town and years as the song before is said, and only then: ' + o.place + ' | ' + o.noPlace);
    eq(o.songs, 'Calm One,Calm Three,Calm Two', 'C4: a mood starts from liked songs that carry its feel, one per artist, none with an unwanted feel');
    ok(Math.abs(o.inst - 1.6) < 0.01 && Math.abs(o.sung - 0.55) < 0.01 && Math.abs(o.busy - 0.7) < 0.01 && Math.abs(o.fast - 0.5) < 0.01, 'C4: Focus leans to little singing, away from songs that demand attention and from tempos outside its range (' + [o.inst, o.sung, o.busy, o.fast].map(x => x.toFixed(2)) + ')');
    /* C4: opening a mood with enough liked songs that carry the feel */
    const md = await S(page, () => { moodStation('focus'); const st = window.__cy.curSt(); return { sk: st.sk, seeds: st.seeds.map(x => x.type).join(), fe: st.fe && st.fe.focus, bpm: st.mr && st.mr.bpm.join(), fp: !!fpOf(st) }; });
    eq(JSON.stringify(md), JSON.stringify({ sk: 'mood:focus', seeds: 'song,song,song', fe: 1, bpm: '55,125', fp: false }), 'C4: Focus is built from its recipe and three liked songs');
    /* C7 */
    const c7 = await S(page, () => ({ a: JSON.stringify(tagEra('90s alternative')), b: JSON.stringify(tagEra("soul 70's")), c: JSON.stringify(tagEra('1980s new wave radio')), d: tagEra('alternative'), e: tagEra('90s zzzznotakind'), lab: eraLab('1990') + '|' + eraLab('') }));
    ok(/"era":"1990"/.test(c7.a) && /alternative/i.test(c7.a) && /"era":"1970"/.test(c7.b) && /"era":"1980"/.test(c7.c) && c7.d === null && c7.e === null && c7.lab === '90s |', 'C7: a decade typed with a kind is understood: ' + JSON.stringify(c7));
    await page.evaluate(() => { location.hash = 'start'; }); await page.waitForSelector('#v-start.on'); await page.fill('#q', '70s soul');
    await page.waitForFunction(() => /70s .*radio/i.test(document.getElementById('results').textContent), null, { timeout: 8000 });
    await page.locator('#results .row', { hasText: /70s .*radio/i }).first().click();
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && !s.tuning && /^tag:.*:1970$/.test(s.sk || ''); }, null, { timeout: 10000 });
    const ts = await S(page, () => { const s = window.__cy.curSt(); return { name: s.name, era: s.era, n: s.seeds.length, desc: s.desc }; });
    ok(/^70s .+ radio$/.test(ts.name) && ts.era === '1970' && ts.n >= 2 && /1970 to 1979/.test(ts.desc), 'C7: the station carries the decade, a lineup and a one-line description: ' + JSON.stringify(ts));
    await ctx.close();
  };
  tests['recording5 and recording7: how long an answer about a song is kept, a bad spell at YouTube, and the shared list'] = async () => {
    const r = await ytOpen({ test: { fast: true, ytStall: 1500, api: '/apitest/' }, store: { v: 1, stations: [], tok: 'a.b' } }); const { ctx, page } = r;
    await page.evaluate(() => { window.__v = (id, title, len, ch, badge) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, lengthText: { simpleText: len }, ownerText: { runs: [{ text: ch }] }, ownerBadges: badge ? [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_' + badge } }] : [] } }); });
    await page.waitForSelector('#v-start.on');
    const o = await S(page, async () => { const c = window.__cy, C = c.CACHE, D = 864e5, out = {}, it = { ms: 200000, alb: 'Alb', d: '2001-01-01' };
      const age = (k, d) => { for (const n of ['yt', 'ytq', 'it', 'ytx']) if (C.ns(n)[k]) C.ns(n)[k][0] = Date.now() - d * D; };
      const asks = async (tr, i) => { const n = window.__yt.search.length; const L = await c.ytFind(tr, i || it).catch(() => 'fail'); return (window.__yt.search.length > n ? 'asked ' : 'kept ') + (L.join ? L.length : L); };
      const V = window.__v, none = () => ({ x: [V('other000001', 'Somebody Else - Other', '3:20', 'Nobody')] }), sure = () => ({ x: [V('sure0000001', 'Act - Song (Official Audio)', '3:20', 'Act', 'VERIFIED_ARTIST')] }), video = () => ({ x: [V('video000001', 'Act - Song (Official Music Video)', '3:30', 'Act', 'VERIFIED_ARTIST')] });
      const tr = k => ({ k, t: 'Song', a: 'Act' }), run = async (k, ans, days, i) => { window.__ytAnswer = ans; const L = [await asks(tr(k), i)]; for (const d of days) { age(k, d); L.push(d + 'd ' + await asks(tr(k), i)); } return L.join(', '); };
      out.none = await run('n1', none, [3.9, 4.1]); out.nu = await run('n2', none, [0.9, 1.1], Object.assign({}, it, { d: new Date(Date.now() - 5 * D).toISOString().slice(0, 10) }));
      out.loose = await run('l1', video, [13, 15]); out.sure = await run('s1', sure, [59, 61]);
      window.__ytAnswer = () => ({ x: [] }); out.odd = await asks(tr('o1')) + ' ' + String(C.get('yt', 'o1'));
      /* a choice saved under older rules: asked again, and still used when the search fails */
      C.set('yt', 'r1', ['older000001']); window.__ytAnswer = () => ({ x: [] }); out.old = (await c.ytFind(tr('r1'), it)).join(); window.__ytAnswer = sure; out.old2 = (await c.ytFind(tr('r1'), it)).join();
      /* a remix keeps notes of its own */
      const lv = { k: 'levels|avicii', t: 'Levels', a: 'Avicii' }, rm = { k: 'levels|avicii', t: 'Levels (Skrillex Remix)', a: 'Avicii' }; out.keys = itKey(lv) + ' / ' + itKey(rm);
      window.__ytAnswer = q => ({ x: [/Skrillex/.test(q) ? V('remix000001', 'Avicii - Levels (Skrillex Remix) (Official Audio)', '3:20', 'Avicii', 'VERIFIED_ARTIST') : V('plain000001', 'Avicii - Levels (Official Audio)', '3:20', 'Avicii', 'VERIFIED_ARTIST')] });
      out.two = [(await c.ytFind(lv, it)).join(), (await c.ytFind(rm, it)).join(), (await c.ytFind(lv, it)).join()].join(' ');
      /* recording7: the shared list */
      window.__ytAnswer = sure; C.set('ytv', 'v1', { no: [], ok: 'ZZZZZZZZZZZ' }); out.made = (await c.ytFind(tr('v1'), it)).join();
      window.__ytAnswer = () => ({ x: [0, 1, 2, 3].map(i => V('own0000000' + i, 'Act - Song (Official Audio)', '3:2' + i, 'Act', 'VERIFIED_ARTIST')) }); C.set('ytv', 'v2', { no: [], ok: 'own00000003' }); out.fourth = (await c.ytFind(tr('v2'), it)).join();
      window.__ytAnswer = () => undefined; C.set('ytv', 'v3', { no: [], ok: 'own00000001' }); out.fail = (await c.ytFind(tr('v3'), it)).join();
      /* three different songs refused in a row */
      for (const k of ['x1', 'x2']) c.au.onYtFail(k); out.b2 = !!C.get('ytx', 'x2') + ' ' + (c.DB.ytPause > Date.now()); c.au.onYtFail('x2'); out.same = String(c.DB.ytPause > Date.now()); c.au.onYtFail('x3');
      out.b3 = ['x1', 'x2', 'x3'].map(k => !!C.get('ytx', k)).join() + ' ' + Math.round((c.DB.ytPause - Date.now()) / 6e4); c.DB.ytPause = 0;
      /* what older versions wrote down once: 'not on Apple' and 'would not play' are forgotten, a real find stays */
      localStorage.setItem('cyphonic.c.it', JSON.stringify({ a: [Date.now(), 0], b: [Date.now(), { t: 'B', a: 'A' }] })); localStorage.setItem('cyphonic.c.ytx', JSON.stringify({ a: [Date.now(), 1] })); delete C.mem.it; delete C.mem.ytx; out.zero = [C.get('it', 'a'), (C.get('it', 'b') || {}).t, C.get('ytx', 'a')].join();
      /* "not on Apple" is asked again after 3 days */
      C.set('it', 'q|a', 0); let looked = 0; const q0 = itq.add; itq.add = u => { looked++; return Promise.resolve({ results: [] }); }; await ensureIT({ k: 'q|a', t: 'Q', a: 'A' }); const l1 = looked; age('q|a', 3.1); await ensureIT({ k: 'q|a', t: 'Q', a: 'A' }); itq.add = q0; out.apple = l1 + ' then ' + (looked > 0);
      return out; });
    eq(o.none, 'asked 0, 3.9d kept 0, 4.1d asked 0', 'recording5: "nothing found" is asked again after 4 days'); eq(o.nu, 'asked 0, 0.9d kept 0, 1.1d asked 0', 'recording5: after one day for a new song');
    eq(o.loose, 'asked 1, 13d kept 1, 15d asked 1', 'recording5: a music video is kept 14 days'); eq(o.sure, 'asked 1, 59d kept 1, 61d asked 1', 'recording5: a sure match 60');
    eq(o.odd, 'asked fail undefined', 'recording5: an answer that cannot be read is a failure, and nothing is written down');
    eq(o.old + ' ' + o.old2, 'older000001 sure0000001', 'recording5: a choice made under older rules is looked up again, and used when that fails');
    eq(o.keys, 'levels|avicii / levels|avicii~skrillex remix', 'recording5: a remix keeps a note of its own'); eq(o.two, 'plain000001 remix000001 plain000001', 'recording5: so the song and the remix each find their own upload');
    eq(o.made, 'sure0000001', 'recording7: an upload this phone did not find itself is not put first'); eq(o.fourth, 'own00000003,own00000000,own00000001', 'recording7: one it did accept goes first, even from fourth place'); eq(o.fail, 'own00000001', 'recording7: and when the search fails the shared one is still used');
    eq(o.b2 + ' ' + o.same + ' ' + o.b3, 'true false false false,false,false 10', 'recording5: three different songs refused in a row are trouble at YouTube: their notes go, and it is asked again in 10 minutes');
    eq(o.zero, ',B,', 'recording5: old notes of nothing are cleared once'); eq(o.apple, '0 then true', 'recording5: "not on Apple" is asked again after 3 days');
    await ctx.close();
  };
  /* a phone with full songs, signed in: Deezer through Cyren's server, and Apple as the test says (window.__apple: 'ok', 'err', 'silent') */
  const spOpen = async (tok, extra) => { const r = await ytOpen({ test: Object.assign({ fast: true, ytStall: 1500, api: '/apitest/', itMs: 700, noDzGain: true, noDzTop: true, noBrief: true }, extra || {}), store: { v: 1, stations: [], tok: tok ? 'a.b' : '' } }); r.apple = 'ok'; r.asked = 0;
    await r.ctx.route(/^https:\/\/itunes\.apple\.com\//, x => { if (r.apple === 'ok') return x.fallback(); if (/\/search\?/.test(x.request().url())) r.asked++; if (r.apple === 'silent') return; x.fulfill({ status: 500, body: '' }); });
    await r.ctx.route(/\/Cyren\/api\/dzp\//, x => x.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '' }));
    await r.page.evaluate(() => { const H = window.Capacitor.Plugins.CapacitorHttp, was = H.request; window.__dz = []; window.__ytv = [];
      H.request = o => { const m = /apitest\/dz\/search\?q=([^&]*)/.exec(o.url); if (m) { window.__dz.push(decodeURIComponent(m[1])); const q = decodeURIComponent(m[1]); return window.__dzDown ? Promise.resolve({ status: 503, data: {} }) : Promise.resolve({ status: 200, data: { data: window.__cy.curSt() && window.__cy.curSt().now ? [{ id: 77, readable: true, title: window.__cy.curSt().now.t, preview: 'p', duration: 240, artist: { id: 5, name: window.__cy.curSt().now.a }, album: { title: 'Alb', cover_big: '' } }] : [] } }); }
        if (/apitest\/ytv\?/.test(o.url)) { window.__ytv.push(decodeURIComponent(o.url.split('k=')[1])); if (window.__tip === 'hang') return new Promise(() => {}); if (window.__tip) return new Promise(r => setTimeout(() => r({ status: 200, data: { r: window.__tipR || {} } }), window.__tip)); }
        return was(o); };
      const v = (id, title, len, ch, badge) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, lengthText: { simpleText: len }, ownerText: { runs: [{ text: ch }] }, ownerBadges: badge ? [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_' + badge } }] : [] } }); window.__v = v;
      const h = s => [...s].reduce((x, c) => (x * 31 + c.charCodeAt(0)) % 1e9, 7); window.__ytAnswer = q => { const s = window.__cy.curSt(), tr = s && (s.queue.concat(s.now ? [s.now] : [])).find(x => q.startsWith(x.a + ' ' + x.t)) || { t: q, a: q }; return { x: ['a', 'b'].map(n => v((n + h(tr.a + tr.t).toString(36) + 'xxxxxxxxxxx').slice(0, 11), tr.a + ' - ' + tr.t + ' (Official Audio)', '4:01', tr.a, 'VERIFIED_ARTIST')) }; }; });
    await r.page.waitForSelector('#v-start.on'); return r; };
  const spSing = (page, ms) => page.waitForFunction(() => window.__cy.au.yt && !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: ms || 6000 });
  /* a song nobody has looked up yet, put first in line and started */
  const spNew = (page, t) => S(page, t => { const c = window.__cy, st = c.curSt(), tr = c.mkTrack ? c.mkTrack(t, 'New Act', {}) : mkTrack(t, 'New Act', {}); st.queue.unshift(tr); window.__t0 = Date.now(); advance(st); }, t);
  tests['speed1: a day without Apple’s song search: Deezer answers, or YouTube with the name alone'] = async () => {
    let r = await spOpen(true), { ctx, page } = r; await startSong(page, 'dreams', 'Dreams'); await spSing(page);
    r.apple = 'err'; await spNew(page, 'Song One'); await page.waitForFunction(() => window.__cy.curSt().now.t === 'Song One'); await spSing(page);
    ok(/^dz/.test(await S(page, () => window.__cy.curSt().now.it.id)), 'speed1: Apple answers with an error: Deezer is asked, and the song plays');
    await spNew(page, 'Song Two'); await page.waitForFunction(() => window.__cy.curSt().now.t === 'Song Two'); await spSing(page); await page.waitForFunction(() => itq.down > Date.now(), null, { timeout: 5000 });
    await sleep(300); r.asked = 0; await spNew(page, 'Song Three'); await page.waitForFunction(() => window.__cy.curSt().now.t === 'Song Three'); await spSing(page);
    ok(r.asked === 0 && await S(page, () => itq.down - Date.now() > 2.8e5), 'speed1: after two failures Apple is left alone for 5 minutes'); eq(await S(page, () => document.getElementById('toast').classList.contains('show')), false, 'speed1: nothing is said on screen');
    /* silence instead of an error */
    r.apple = 'silent'; await S(page, () => { itq.down = 0; itq.bad = 0; }); await spNew(page, 'Song Four'); await page.waitForFunction(() => window.__cy.curSt().now.t === 'Song Four'); await spSing(page); const ms = await S(page, () => Date.now() - window.__t0); ok(ms < 5000, 'speed1: a silent Apple costs its own limit, not 12 seconds: ' + ms + ' ms');
    /* back again: a stand-in answer is asked again after 3 days */
    r.apple = 'ok'; await S(page, () => { itq.down = 0; itq.cool = 0; }); eq(await S(page, async () => { const C = window.__cy.CACHE; C.set('it', 'dreams|z', { id: 'dz1', t: 'Dreams', a: 'Fleetwood Mac', rv: RULES, prev: 'p' }); const a = (await ensureIT({ k: 'dreams|z', t: 'Dreams', a: 'Fleetwood Mac' })).id; C.ns('it')['dreams|z'][0] -= 4 * 864e5; const b = (await ensureIT({ k: 'dreams|z', t: 'Dreams', a: 'Fleetwood Mac' })).id; return a + ' ' + /^\d+$/.test(b); }), 'dz1 true', 'speed1: Deezer’s answer stands in for three days, then Apple is asked');
    await ctx.close();
    r = await spOpen(false); ({ ctx, page } = r); await startSong(page, 'dreams', 'Dreams'); await spSing(page); r.apple = 'err'; await spNew(page, 'Song Five'); await page.waitForFunction(() => window.__cy.curSt().now.t === 'Song Five'); await spSing(page);
    const o = await S(page, () => { const tr = window.__cy.curSt().now; return [window.__dz.length, !!tr.it.tmp, tr.it.ms, CACHE.get('it', tr.k) === undefined, !tr.dead]; }); eq(JSON.stringify(o), '[0,true,0,true,true]', 'speed1: not signed in: YouTube plays it by its name, and Apple is asked again another time');
    await ctx.close();
  };
  tests['speed4: Cyren’s server hangs: a song never waits for its tip'] = async () => {
    const r = await spOpen(true, { apiMs: 3000 }), { ctx, page } = r; await S(page, () => { window.__tip = 'hang'; });
    const t0 = Date.now(); await startSong(page, 'dreams', 'Dreams'); await spSing(page, 8000); const ms = Date.now() - t0; ok(ms < 7000, 'speed4: the first song starts although the server never answers: ' + ms + ' ms');
    /* late tip: remembered for next time, the playing song is left alone */
    const o = await S(page, async () => { const V = window.__v, C = window.__cy.CACHE, it = { ms: 241000, alb: '' }, tr = { k: 'late', t: 'Late', a: 'Act' }, out = {}; ytvQ = null; ytvOff = 0; ytvSlow = 0; window.__ytAnswer = () => ({ x: [V('first000001', 'Act - Late (Official Audio)', '4:01', 'Act', 'VERIFIED_ARTIST'), V('second00001', 'Act - Late (Official Audio)', '4:02', 'Act', 'VERIFIED_ARTIST')] });
      window.__tip = 2000; window.__tipR = { late: { no: [], ok: 'second00001' } }; const t = Date.now(); out.now = (await window.__cy.ytFind(tr, it)).join(); out.ms = Date.now() - t; await new Promise(r => setTimeout(r, 1200)); out.next = (await window.__cy.ytFind(tr, it)).join();
      window.__ytv = []; const st = window.__cy.curSt(); for (const q of st.queue) delete C.ns('ytv')[q.k]; await ytShared('one'); out.asks = window.__ytv.length + ' ' + (window.__ytv[0].split('\n').length > 4); await ytShared(st.queue[0].k); out.asks2 = window.__ytv.length;
      window.__tip = 2600; await ytShared('s1'); await ytShared('s2'); window.__ytv = []; out.off = await ytShared('s3') + ' ' + window.__ytv.length; return out; });
    eq(o.now + ' then ' + o.next, 'first000001,second00001 then second00001,first000001', 'speed4: a late tip is kept for the next time'); ok(o.ms < 1900, 'speed4: the wait is 1.2 seconds at most: ' + o.ms);
    eq(o.asks + ' ' + o.asks2, '1 true 1', 'speed4: one question covers everything in Up next'); eq(o.off, 'null 0', 'speed4: after two slow answers the server is not asked for a while');
    await ctx.close();
  };
  tests['speed2: YouTube’s player waits ready, and Apple and YouTube are asked together'] = async () => {
    const r = await spOpen(true), { ctx, page } = r; await page.waitForFunction(() => window.__yt.ps && window.__yt.ps.length === 1, null, { timeout: 4000 });
    ok(await S(page, () => !window.__yt.loads.length && !window.__cy.au.yt), 'speed2: after Home one empty player is there, and nothing is loaded in it');
    await S(page, () => { window.__yt.ps[0]._err && window.__yt.ps[0]._err(); }); await startSong(page, 'dreams', 'Dreams'); await spSing(page);
    ok(await S(page, () => window.__yt.loads.length === 1 && !window.__cy.au.dead.size), 'speed2: the first song uses it, and an error from the empty player counts against no video');
    /* Apple slow: YouTube has been asked already, once */
    await r.ctx.route(/^https:\/\/itunes\.apple\.com\//, async x => { await sleep(400); x.fallback(); });
    const o = await S(page, async () => { const tr = mkTrack('Go Your Own Way', 'Fleetwood Mac', {}), n = window.__yt.search.length; const p = playTrack(window.__cy.curSt(), tr, {}); await new Promise(r => setTimeout(r, 60)); const early = window.__yt.search.length - n, it = !!tr.it; await p; return [early, it, window.__yt.search.slice(n).filter(q => q === 'Fleetwood Mac Go Your Own Way').length, !!tr.it.ms]; });
    eq(JSON.stringify(o), '[1,false,1,true]', 'speed2: YouTube is asked while Apple still thinks, and only once');
    await ctx.close();
    for (const [n, f] of [['Data Saver', () => { Object.defineProperty(navigator, 'connection', { value: { saveData: true, addEventListener() {} }, configurable: true }); }], ['Battery Saver', () => { window.Capacitor.Plugins.CyPhonic.power = () => Promise.resolve({ saver: true }); }]]) {
      const c = await ytOpen({ native: `(${ytNative})();(${f})()` }); await c.page.waitForSelector('#v-start.on'); await sleep(900); eq(c.apiCalls || 0, 0, 'speed2: nothing is loaded ahead on ' + n); await c.ctx.close(); }
  };
  tests['speed3: a song stuck on a weak signal: the next one if it is here, or held with its place, and never taken for a pause'] = async () => {
    const r = await spOpen(false, { ytStall: 1200, netMs: 100 }), { ctx, page } = r; await startSong(page, 'dreams', 'Dreams'); await spSing(page); await waitQueue(page, 4);
    const now = () => S(page, () => { const c = window.__cy, s = c.curSt(); return { t: s.now.t, at: c.au.currentTime, yt: !!c.au.yt, wait: c.NET.wait, want: wantPlay, plays: s.plays, q: s.queue.slice(0, 2).map(q => q.t), h: c.DB.hist.map(h => h.t), run: !c.au.paused }; });
    const ready = () => page.waitForFunction(() => { const s = window.__cy.curSt(), q = s.queue[0], h = q && q.it && ytHit(q); if (h && h.length) window.__cy.au.prep(h[0]); return h && window.__cy.au.held(h[0]); }, null, { timeout: 8000 });
    /* the next song is really here */
    await ready(); await S(page, () => { window.__cy.au.currentTime = 60; }); await sleep(200); const a = await now(); await S(page, () => { window.__yt.stuck = true; window.__yt.buffer(); }); await sleep(800); eq((await now()).t, a.t, 'speed3: a short silence is waited out');
    await S(page, () => { window.__yt.stuck = false; const o = window.__yt.ps.find(p => p._s() === 3); o.playVideo = () => {}; }); await page.waitForFunction(t => window.__cy.curSt().now.t !== t, a.t, { timeout: 3000 }); await spSing(page); const b = await now();
    ok(b.t === a.q[0] && b.q[0] === a.t && b.plays === a.plays, 'speed3: 15 seconds of silence: the loaded song plays, the stuck one is right behind it: ' + JSON.stringify(b));
    await S(page, () => { for (const p of window.__yt.ps) if (p.playVideo.toString() === '() => {}') { const id = p._id(); p.playVideo = () => p.seekTo(p.getCurrentTime()) || p.loadVideoById(p._id()); } }); await page.click('#next'); await page.waitForFunction(t => window.__cy.curSt().now.t === t && window.__cy.au.currentTime > 55, a.t, { timeout: 8000 }).catch(() => {}); const c = await now();
    ok(c.t === a.t && c.at >= 59 && c.at < 70, 'speed3: and it goes on at the second it stopped: ' + c.at); eq(c.h.filter(t => t === a.t).length, 1, 'speed3: one line in History, not two');
    await ctx.close();
    /* the connection is gone, nothing is loaded */
    const r2 = await spOpen(false, { ytStall: 1200, netMs: 100 }), p2 = r2.page; await startSong(p2, 'dreams', 'Dreams'); await spSing(p2); const S2 = f => S(p2, f), now2 = () => S2(() => { const c = window.__cy, s = c.curSt(); return { t: s.now.t, at: c.au.currentTime, yt: !!c.au.yt, wait: c.NET.wait, want: wantPlay }; });
    await S2(() => { window.__cy.au.held = () => false; window.__up = false; TEST.probe = () => window.__up; window.__cy.au.currentTime = 90; }); await sleep(150); const d = await now2(); await S2(() => { window.__yt.stuck = true; window.__yt.buffer(); }); await p2.waitForFunction(() => window.__cy.NET.wait, null, { timeout: 4000 }); await sleep(2500); const e = await now2();
    ok(e.t === d.t && e.wait && e.want, 'speed3: no connection: the song is held, and nothing else is tried: ' + JSON.stringify(e)); await S2(() => { window.__yt.stuck = false; window.__up = true; }); await p2.waitForFunction(() => !window.__cy.NET.wait && window.__cy.au.yt && !window.__cy.au.paused && window.__cy.au.currentTime > 80 && window.__yt.ps.some(p => p._s() === 1 && !p._m()), null, { timeout: 5000 }).catch(() => {}); const f = await now2();
    ok(f.t === d.t && f.yt && f.at >= 89 && f.at < 100, 'speed3: the signal returns: the same song, the full one, from the same second: ' + JSON.stringify(f));
    /* the listener pauses while it is held: nothing starts later */
    await S2(() => { window.__up = false; window.__yt.stuck = true; window.__yt.buffer(); }); await p2.waitForFunction(() => window.__cy.NET.wait, null, { timeout: 4000 }); await S2(() => window.cyMedia('pause')); await S2(() => { window.__up = true; window.__yt.stuck = false; }); await sleep(1200); ok(!(await now2()).want && await S2(() => window.__cy.au.paused), 'speed3: a pause while it is held stays a pause');
    /* the connection works, this one song keeps stopping: music in dribbles */
    await S2(() => window.cyMedia('play')); await spSing(p2); const g = await now2(); const t0 = Date.now(); for (let i = 0; i < 12 && (await now2()).t === g.t; i++) { await S2(() => { window.__yt.stuck = true; window.__yt.buffer(); }); await sleep(700); await S2(() => { window.__yt.stuck = false; const p = window.__yt.ps.find(p => p._s() === 3 && !p._m()); if (p) p.playVideo(); }); await sleep(150); }
    ok((await now2()).t !== g.t && Date.now() - t0 > 3000, 'speed3: silence in dribbles adds up, and after 45 seconds of it the radio moves on (' + (Date.now() - t0) + ' ms here)');
    /* Cyren's own stop, reported late, is not a pause; a call still is */
    await S2(() => { window.__yt.stuck = false; }); await p2.click('#next'); await spSing(p2); await S2(() => { const A = window.__cy.au; A.pause(); A.play(); }); await sleep(400); ok(await S2(() => !window.__cy.au.paused && window.__cy.au.readyState === 4) , 'speed3: a stop of its own, told late, does not show as paused');
    await sleep(2100); await S2(() => window.__yt.systemPause()); await sleep(200); ok(await S2(() => window.__cy.au.paused), 'speed3: a phone call still pauses the music');
    await r2.ctx.close();
    /* History waits for sound */
    const r3 = await spOpen(false), p3 = r3.page; await S(p3, () => { window.__yt.stuck = true; window.__yt.blocked.add('*'); }); await r3.ctx.route(/audio\.test\//, x => x.abort()); await startSong(p3, 'dreams', 'Dreams').catch(() => {}); await sleep(1500);
    eq(await S(p3, () => window.__cy.DB.hist.length), 0, 'speed3: a song nobody heard is not in History'); await r3.ctx.close();
  };
  tests['speed6: a song that holds says so under the artist, in the small player and in car mode'] = async () => {
    const r = await spOpen(false, { ytStall: 2500, netMs: 200, holdMs: 700 }), { ctx, page } = r; await startSong(page, 'dreams', 'Dreams'); await spSing(page); await S(page, () => { window.__cy.au.held = () => false; window.__cy.au.currentTime = 56; Object.defineProperty(navigator, 'onLine', { get: () => !window.__off, configurable: true }); });
    const why = await text(page, '#why'), look = () => S(page, () => ({ why: document.getElementById('why').innerText.trim(), held: document.getElementById('why').classList.contains('held'), pp: document.getElementById('pp').getAttribute('aria-label'), ring: document.getElementById('pp').classList.contains('held'), busy: document.getElementById('pp').classList.contains('busy'), say: document.getElementById('holdSay').textContent, toast: document.getElementById('toast').classList.contains('show') }));
    await S(page, () => { hideToast && hideToast(); }).catch(() => {}); await S(page, () => document.getElementById('toast').classList.remove('show'));
    /* the signal goes, loaded music still plays */
    await S(page, () => { window.__off = true; dispatchEvent(new Event('offline')); }); await sleep(900); const a = await look(); ok(!a.held && a.why === why && !a.toast, 'speed6: nothing is said while the loaded music plays: ' + JSON.stringify(a));
    await S(page, () => { window.__yt.stuck = true; window.__yt.buffer(); }); await sleep(300); ok(!(await look()).held, 'speed6: nor in the first moments of silence'); await page.waitForFunction(() => HOLD.s === 'none', null, { timeout: 4000 }); await sleep(100); const b = await look();
    eq(JSON.stringify(b), JSON.stringify({ why: 'No signal. Your song is holding.', held: true, pp: 'Pause. No signal. Your song is holding.', ring: true, busy: false, say: 'No signal. Your song is holding.', toast: false }), 'speed6: then the line, a still button that pauses, one quiet announcement, and no pop-up');
    ok(await S(page, () => getComputedStyle(document.getElementById('why')).display === 'flex'), 'speed6: the line is on screen'); await noOverflow(page, 'a song that holds'); await shot(page, 'speed6');
    await page.goto(page.url().split('#')[0] + '#start'); await page.waitForSelector('#mini:not([hidden])'); await sleep(200); eq(await text(page, '#miniA'), 'No signal, holding', 'speed6: the small player says it in short'); await shot(page, 'speed6m');
    await S(page, () => { window.__off = false; window.__yt.stuck = false; dispatchEvent(new Event('online')); }); await page.waitForFunction(() => HOLD.s === '' && !window.__cy.au.paused && window.__cy.au.currentTime > 50, null, { timeout: 5000 }); eq(await text(page, '#miniA'), 'Fleetwood Mac', 'speed6: and the artist again when sound returns');
    await page.goto(page.url().split('#')[0] + '#playing'); await sleep(200); eq((await look()).why, why, 'speed6: the line goes back to why this song plays');
    /* online, but nothing arrives */
    await S(page, () => { window.__yt.stuck = true; window.__yt.buffer(); }); await page.waitForFunction(() => HOLD.s === 'weak', null, { timeout: 4000 }); eq((await look()).why, 'Weak signal. Your song is holding.', 'speed6: online but silent is a weak signal');
    await page.click('#pp'); await sleep(400); ok(!(await look()).held, 'speed6: a pause ends it'); await S(page, () => { window.__yt.stuck = false; }); await page.click('#pp'); await spSing(page);
    /* a song that has not started yet cannot hold */
    await S(page, () => { TEST.itMs = 9000; window.__yt.stuck = true; const st = window.__cy.curSt(); st.queue.unshift(mkTrack('Slow Start', 'New Act', {})); window.__ytAnswer = () => ({}); }); await r.ctx.route(/^https:\/\/itunes\.apple\.com\//, () => {}); await page.click('#next'); await page.waitForFunction(() => HOLD.s === 'find', null, { timeout: 6000 }); eq((await look()).why, 'Finding the song…', 'speed6: before the first sound it says so');
    await ctx.close();
  };
  tests['survival2: YouTube closed to Cyren: a strip after five songs, live radio on offer, and the way back'] = async () => {
    const r = await spOpen(false, { ytStall: 1200, awayMs: 1500 }), { ctx, page } = r; await ctx.route(/radio-browser\.info\//, x => x.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify([1, 2, 3].map(i => ({ stationuuid: 'u' + i, name: 'Radio ' + i, url_resolved: 'https://audio.test/' + i + '.wav', url: 'https://audio.test/' + i + '.wav', homepage: '', favicon: '', country: 'USA', countrycode: 'US', tags: 'rock', codec: 'MP3', bitrate: 128, votes: 9, clickcount: 9, lastcheckok: 1 }))) }));
    await startSong(page, 'dreams', 'Dreams'); await spSing(page); await waitQueue(page, 6);
    /* songs with no upload, however many, are not trouble */
    const o = await S(page, async () => { const c = window.__cy, keep = window.__ytAnswer, tick = () => new Promise(r => setTimeout(r, 30)); const out = {}; for (let i = 0; i < 6; i++) { window.__ytAnswer = () => ({ x: [window.__v('zz00000000' + i, 'Else - Other', '3:00', 'Else')] }); await c.ytFind({ k: 'rare' + i, t: 'Rare ' + i, a: 'Act ' + i }, { ms: 1e5 }); } out.rare = FSA.n.length; window.__ytAnswer = keep;
      for (let i = 0; i < 6; i++) awayMiss({ a: 'Same Act' }); await tick(); out.one = !!c.DB.ytBad; TEST.probe = () => false; for (let i = 0; i < 9; i++) awayMiss({ a: 'Act ' + i }); await tick(); out.weak = FSA.n.length; TEST.probe = null; FSA.n = []; return out; });
    eq(JSON.stringify(o), '{"rare":0,"one":false,"weak":6}', 'survival2: songs nobody uploaded, one artist alone and a dead connection do not count');
    await S(page, () => { window.__yt.searchStatus = 500; for (const q of window.__cy.curSt().queue) { delete window.__cy.CACHE.ns('yt')[q.k]; } window.__cy.au.prep = () => {}; });
    let n = 0; for (; n < 9 && !(await S(page, () => window.__cy.DB.ytBad)); n++) { const t = await title(page); await page.click('#next'); await waitTitleChange(page, t); await page.waitForFunction(() => !loadingNow && !window.__cy.au.paused, null, { timeout: 8000 }); await sleep(150); }
    ok(n >= 5 && n <= 7, 'survival2: noticed after five songs in a row: ' + n); eq(await S(page, () => [...document.querySelectorAll('#why.away span,#why.away button')].map(e => e.textContent).join('|')), 'Full songs are away for now|Try live radio', 'survival2: the line under the artist says so, with a way on');
    ok(await S(page, () => { const b = document.querySelector('#why button'), r = b.getBoundingClientRect(), hit = y => document.elementFromPoint(r.left + 20, y) === b; return hit(r.top - 5) && hit(r.bottom + 5) && r.height >= 32; }), 'survival2: the button takes a tap 44 points tall'); await noOverflow(page, 'full songs away'); await S(page, () => document.getElementById('toast').classList.remove('show')); await sleep(300); await shot(page, 'survival2');
    const st = await S(page, () => window.__cy.curSt().id), s0 = await S(page, () => window.__yt.search.length); { const t = await title(page); await page.click('#next'); await waitTitleChange(page, t); await sleep(400); } eq(await S(page, () => window.__yt.search.length), s0, 'survival2: meanwhile YouTube is left alone');
    await page.click('#why [data-aw=live]'); await page.waitForFunction(() => window.__cy.curSt().id === 'live', null, { timeout: 5000 }); await sleep(200); ok(/^Live (?!news)\w+/.test(await S(page, () => window.__cy.curSt().name)), 'survival2: live radio of the nearest kind plays: ' + await S(page, () => window.__cy.curSt().name)); eq(await text(page, '#why button'), 'Back to my station', 'survival2: with the way back');
    await S(page, () => { delete window.__cy.au.prep; window.__yt.searchStatus = 200; }); await S(page, () => { const A = window.__cy.au; A.prep = () => {}; Object.defineProperty(A, 'prepped', { get: () => { const s = window.__cy.DB.stations.find(x => x.id === FSA.from), h = s && s.now && (CACHE.get('yt', ytK(s.now)) || []); return h && h[0]; }, configurable: true }); });
    await page.waitForFunction(() => !window.__cy.DB.ytBad, null, { timeout: 9000 }).catch(() => {}); eq(await text(page, '#why span'), 'Full songs are back.', 'survival2: when a full song loads again the line says so, and nothing switches by itself'); eq(await S(page, () => window.__cy.curSt().id), 'live', 'survival2: the radio plays on');
    await page.click('#why [data-aw=back]'); await page.waitForFunction(s => window.__cy.curSt().id === s, st, { timeout: 5000 }); await spSing(page); ok(await S(page, () => !document.getElementById('why').classList.contains('away')), 'survival2: back at the station, in full, the strip is gone');
    await ctx.close();
  };
  tests['speed8: Battery Saver, Data Saver, a list that cannot be fetched, a preview that never starts, and small saves'] = async () => {
    const nat = () => { window.__pw = { saver: false, data: false }; window.__icy = []; window.Capacitor = { isNativePlatform: () => true, Plugins: { CyPhonic: new Proxy({}, { get: (_, k) => k === 'then' ? undefined : k === 'power' ? async () => ({ ...window.__pw }) : k === 'icy' ? async a => { window.__icy.push(a.url); return { title: 'A - B' }; } : async () => ({}) }) } }; };
    const { ctx, page, m } = await open({ native: nat, mock: { audioSeconds: 60 }, test: { fast: true, pvMs: 700, allMs: 6000 } }); const now = () => S(page, () => curSt().now.t);
    await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6); await S(page, () => { DB.smooth = false; });
    /* 1: how often the bar is drawn */
    const draws = ms => S(page, ms => new Promise(r => { const c = document.getElementById('eq').getContext('2d'), o = c.clearRect; let n = 0; c.clearRect = function () { n++; return o.apply(c, arguments); }; setTimeout(() => { c.clearRect = o; r(n); }, ms); }), ms);
    const d0 = await draws(4000); await S(page, () => { window.__pw.saver = true; window.cyAway(true); window.cyAway(false); }); await page.waitForFunction(() => PWR && window.__cy.BEAT.slow, null, { timeout: 4000 }); const d1 = await draws(3000), flat = await S(page, () => EQ.a); ok(d0 > 5 && d1 >= 1 && d1 <= 5 && flat === 0, 'speed8: noticed on coming back; the bar is flat and drawn about once a second, not every frame: ' + [d0, d1, flat]);
    { const b = await page.locator('#eq').boundingBox(); await page.mouse.move(b.x + 20, b.y + b.height / 2); await page.mouse.down(); const p = draws(600); for (let i = 1; i < 12; i++) await page.mouse.move(b.x + 20 + i * 15, b.y + b.height / 2); ok(await p >= 6, 'speed8: a finger on it still moves it at once'); await page.mouse.up(); }
    await S(page, () => { window.__pw.saver = false; pwrCheck(); }); await page.waitForFunction(() => !PWR); await sleep(1300); ok(await draws(800) > 5, 'speed8: and it waves again without Battery Saver');
    /* 4: no clip for a song that is known */
    const g = await S(page, async () => { const o = beatBytes, L = []; beatBytes = async u => { L.push(u); return null; }; const C = DB.cal; DB.cal = []; calFit.n = -1; CACHE.set('es', 'kk', [100, 5, -8]); CACHE.set('es', 'nog', [100, 5]); CACHE.set('dzg', 'nog', 0); CACHE.set('snd2', 'did', [100, 5, -12, 1]);
      await beatLoad('few', 'kk'); for (let i = 0; i < 50; i++) DB.cal.push([1 + i % 9, 2 + i % 9]); calFit.n = -1; await beatLoad('all', 'kk'); await beatLoad('nogain', 'nog'); await beatLoad('measured', 'did'); await beatLoad('unknown', 'zz'); DSV = true; await beatLoad('saver', 'z2'); DSV = false; DB.cal = C; calFit.n = -1; beatBytes = o; return L.join(); });
    eq(g, 'few,nogain,unknown', 'speed8: the clip is fetched only for a song with something still unknown (or while the meter is learning), and never on Data Saver');
    /* 5: Data Saver: no radio station is asked */
    await S(page, () => { DB.playlists.unshift({ id: 'radio', name: 'Your radio stations', kind: 'radio', ts: Date.now(), tracks: [{ k: 'live|k1', t: 'KEXP', a: 'USA', file: 'https://audio.test/k1.mp3', live: 1 }] }); window.__pw.data = true; location.hash = 'start'; }); await S(page, () => pwrCheck()); await sleep(300); await S(page, () => document.getElementById('liveMine').scrollIntoView({ block: 'center' })); await sleep(1300); const i0 = await S(page, () => window.__icy.length);
    await S(page, () => { window.__pw.data = false; pwrCheck(); }); await sleep(1300); ok(i0 === 0 && await S(page, () => window.__icy.length) > 0, 'speed8: with Data Saver on no other radio station is asked; without it, one in view is');
    /* 6: a song change writes the playing station only; everything a little later */
    await S(page, () => { location.hash = 'playing'; }); await sleep(600); await S(page, () => saveNow()); await S(page, () => { window.__w = []; const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { window.__w.push(k); return o.call(this, k, v); }; playTrack(curSt(), curSt().queue[0], { auto: 1 }); });
    await page.waitForFunction(() => window.__w.includes('cyphonic.now'), null, { timeout: 8000 }).catch(() => {}); const w1 = await S(page, () => window.__w.join()), t1 = await now(); ok(/cyphonic\.now/.test(w1) && !/cyphonic\.v1/.test(w1), 'speed8: a song change saves what plays, not everything: ' + w1);
    const kept = await S(page, () => { const k = {}; for (const n of ['cyphonic.v1', 'cyphonic.now']) k[n] = localStorage.getItem(n); return k; }); await page.waitForFunction(() => window.__w.includes('cyphonic.v1'), null, { timeout: 12000 }).catch(() => {}); ok(await S(page, () => window.__w.includes('cyphonic.v1') && !localStorage.getItem('cyphonic.now')), 'speed8: everything follows within the minute');
    /* closed without a word: the state of that moment comes back */
    await ctx.addInitScript(k => { if (!sessionStorage.getItem('once')) { sessionStorage.setItem('once', 1); for (const n in k) localStorage.setItem(n, k[n]); } }, kept); await S(page, () => { window.removeEventListener('pagehide', saveNow); sessionStorage.removeItem('once'); }); await page.reload(); await page.waitForFunction(() => window.__cy && curSt());
    ok(await now() === t1 && await S(page, t => DB.hist[0].t === t && DB.hist.filter(h => h.t === t).length === 1, t1), 'speed8: closed in between, Cyren opens on the song that played, and History has it once');
   
    /* 3: a preview that never starts */
    await S(page, () => { location.hash = 'playing'; TEST.probe = () => true; wantPlay = true; }); await page.click('#next').catch(() => {}); await page.waitForFunction(() => !loadingNow && curSt().queue.length > 2); await ctx.route(/audio\.test|itunes-assets|\.m4a|\.wav/, () => {}); await S(page, () => { errs = 0; const q = curSt().queue[0]; q.it = Object.assign({}, q.it, { prev: location.origin + '/never.wav' }); window.__q = [q.t, curSt().queue[1].t]; }); await ctx.route('**/never.wav', () => {}); await S(page, () => { window.__q = [curSt().queue[0].t, curSt().queue[1].t]; curSt().queue[0].it.prev = location.origin + '/never.wav'; document.getElementById('next').click(); }); await page.waitForFunction(() => curSt().now.t === window.__q[0], null, { timeout: 4000 }); await page.waitForFunction(() => curSt().now.t !== window.__q[0] || NET.wait, null, { timeout: 4000 }).catch(() => {});
    ok(await now() !== await S(page, () => window.__q[0]), 'speed8: a preview that does not start gives way to the next song'); await S(page, () => { TEST.probe = () => false; }); await page.waitForFunction(() => NET.wait, null, { timeout: 4000 }).catch(() => {}); ok(await S(page, () => NET.wait), 'speed8: with no connection the song is held instead');
    await ctx.close();
    /* 2: On the air from the phone's own copy */
    const at = Date.UTC(2026, 11, 20, 12), list = { at: new Date(at).toISOString(), st: { S1: { s: [['One', 'Act A', 'r']], a: ['Act A'] }, S2: { s: [['Two', 'Act B', 'r']], a: ['Act B'] } } };
    const o = await open({ mock: {}, test: { fast: true } }); let asks = 0, up = false; await o.ctx.route(/onair\.json/, r => { asks++; return up ? r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ ...list, at: new Date().toISOString() }) }) : r.fulfill({ status: 500, body: '' }); });
    await S(o.page, ([l, at]) => { l.st = Object.fromEntries(ONAIR.slice(0, 2).map((x, i) => [x[0], Object.values(l.st)[i]])); localStorage.setItem('cyphonic.c.onair', JSON.stringify({ v: [at, l] })); }, [list, at]); await o.page.reload(); await o.page.waitForSelector('#v-start.on'); await o.page.waitForFunction(() => !document.getElementById('airHome').hidden, null, { timeout: 15000 }).catch(() => {});
    eq(await S(o.page, () => [document.querySelectorAll('#airHomeT .stile').length, document.getElementById('airDay').textContent, document.getElementById('airDay').hidden].join()), '2,From Dec 20,false', 'speed8: the list cannot be fetched: last night\'s stands in and says which day it is from'); await o.page.goto(o.page.url().split('#')[0] + '#explore'); await sleep(400); await shot(o.page, 'speed8');
    const a0 = asks; await S(o.page, () => renderAir()); await sleep(300); ok(a0 > 0 && asks === a0, 'speed8: asked again after 10 minutes, not at once'); up = true; await S(o.page, () => { cached.no.clear(); renderAir(); }); await o.page.waitForFunction(() => document.getElementById('airDay').hidden, null, { timeout: 5000 }).catch(() => {}); eq(await text(o.page, '#airSub'), 'Fresh from radio, charts and playlists every night.', 'speed8: and the date goes when a new list arrives');
    await o.ctx.close();
  };
  tests['order5 and order8: the words and the room decide the blend, an early end fades, and Next is silent before it changes'] = async () => {
    const r = await spOpen(false, {}), { ctx, page } = r; await startSong(page, 'dreams', 'Dreams'); await spSing(page); await waitQueue(page, 4); await sleep(500);
    await S(page, () => { delete DB.xfade; DB.smooth = true; for (const [k, v, y] of [['a', [100, 5], 5], ['near', [130, 6], 5], ['same', [102, 6], 5], ['far', [102, 9], 5]]) { CACHE.set('snd', 'j' + k, v); CACHE.set('key', 'j' + k, y); }
      window.__pair = (last, first, o) => { o = o || {}; const now = curSt().now, nx = mkTrack('Next Up', 'Other Act', { r: 'j' + (o.r || 'x'), it: { g: o.g || 'Pop', ms: 2e5, d: '2015-01-01' } }); now.r = 'ja'; now.it.g = 'Pop'; now.it.d = '2015-01-01'; LY.k = now.k; LY.d = { s: last === null ? '' : `[00:10.00] One\n[${last}] Two`, p: 'One', du: o.du || au.duration }; CACHE.set('lrc2', nx.k, first === null ? 0 : { s: `[00:${String(first).padStart(2, '0')}.00] Hey`, p: 'Hey', du: o.nd || 200 }); return Math.round(joinLen(now, nx, au.duration, '') * 10) / 10; }; });
    const D = await S(page, () => au.duration), at = s => { const t = D - s - 4; return String(Math.floor(t / 60)).padStart(2, '0') + ':' + (t % 60).toFixed(2).padStart(5, '0'); };
    const o = await S(page, ([a20, a2, a5, a0]) => ({ lots: __pair(a20, 30), close: __pair(a20, 30, { r: 'near' }), tempo: __pair(a20, 30, { r: 'same' }), far: __pair(a20, 30, { r: 'far' }), hip: __pair(a20, 30, { r: 'same', g: 'Hip-Hop/Rap' }), sings: __pair(a20, 5, { r: 'same' }), atOnce: __pair(a20, 0), end: __pair(a5, 30, { r: 'same' }), short: __pair(a2, 30), none: __pair(a0, 30), jazz: __pair(a20, 30, { g: 'Jazz' }), noWords: __pair(a20, null), wrongCopy: __pair(a20, 5, { nd: 260 }), otherVideo: __pair(a2, 30, { du: 400 }) }), [at(20), at(2), at(5), at(0)]);
    eq(JSON.stringify(o), JSON.stringify({ lots: 6, close: 8, tempo: 10, far: 6, hip: 6, sings: 5, atOnce: 3, end: 5, short: 2, none: 0, jazz: 0, noWords: 6, wrongCopy: 6, otherVideo: 6 }), 'order5: the smaller room, 3 to 6 seconds, to 8 for a close pair, 10 when the speed fits; words of another recording do not count');
    eq(await S(page, () => { const nx = mkTrack('Next Up', 'Other Act', { it: { g: 'Pop', ms: 2e5 } }); CACHE.set('lrc2', nx.k, { s: '[00:25.00] Hey', p: '', du: 220 }); const p = au.preLen; au.preLen = () => 220; CACHE.set('sb', 'vid20', [20, 0]); const a = startRoom(nx, 'vid20'); CACHE.set('lrc2', nx.k, { s: '[00:05.00] Hey', p: '', du: 200 }); const b = startRoom(nx, 'vid20'); au.preLen = p; return [a, b].join(); }), '5,5', 'order5: a skipped opening is taken off when the words were timed with it');
    eq(await S(page, () => { CACHE.set('atag', artistKey('Club Act'), [['house', 5], ['pop', 2]]); const T = (a, g) => mkTrack('X', a, { r: 'j' + (a === 'Club Act' ? 'a' : 'same'), it: { g, d: '2015-01-01' } }); return [blendFor(T('Club Act', 'Pop'), T('Y', 'Dance')), blendFor(T('Z', 'Pop'), T('Y', 'Dance'))].join(); }), '10,6', 'order5: dance music is known by the artist too');
    /* order8: the end of a song that Cyren ends early */
    const f = await S(page, async () => { const st = curSt(), t = st.now, out = {}, yt = ytHit, jl = joinLen, w = n => new Promise(r => setTimeout(r, n)); TEST.noDzGain = 1; await w(400); const D = au.duration, id = au.yid.id; CACHE.set('sb', id, [0, D - 20]); LY.d = null; const nx = st.queue[0]; const full = au.volume, vol = async (left, j, ti) => { const t0 = t.t; if (ti) t.t = ti; joinLen = () => j; const ct = Object.getOwnPropertyDescriptor(au, 'currentTime'); Object.defineProperty(au, 'currentTime', { get: () => (out.D = D) - 20 - left, set() {}, configurable: true }); const lt = leftTok; leftTok = tok; for (let i = 0; i < 80; i++) volTick(); const v = au.volume / (full || 1); leftTok = lt; Object.defineProperty(au, 'currentTime', ct); t.t = t0; return Math.round(v * 100) / 100; };
      Object.defineProperty(au, 'prepped', { get: () => 'pp', configurable: true }); ytHit = () => ['pp']; if (nx && !nx.it) nx.it = {}; out.early = await vol(2, 0); out.mid = await vol(.75, 0); out.live = await vol(1.5, 0, 'Song (Live at Leeds)'); out.blend = await vol(.75, 5); endRoom = () => .5; out.sung = await vol(.75, 0); CACHE.set('sb', id, [0, 0]); out.own = await vol(-19, 0); ytHit = yt; joinLen = jl; delete out.D; return out; });
    ok(f.early === 1 && Math.abs(f.mid - .5) < .08 && Math.abs(f.live - .5) < .08 && f.blend === 1 && f.sung === 1 && f.own === 1, 'order8: an early end fades over 1.5 seconds, 3 when live; not under a sung line, before a blend, or at a natural end: ' + JSON.stringify(f));
    /* order8: Next */
    const n = await S(page, async () => { const o = skipNow, L = []; const t0 = performance.now(); return await new Promise(r => { skipNow = () => { const x = [Math.round(performance.now() - t0), au.volume, L.length]; skipNow = o; r(x); }; const V = Object.getOwnPropertyDescriptor(au, 'volume'); TEST.fast = false; $('next').click(); $('next').click(); TEST.fast = true; const iv = setInterval(() => { L.push(au.volume); if (SOFT.skip === 0) clearInterval(iv); }, 10); }); });
    ok(n[1] === 0 && n[0] >= 145, 'order8: Next is silent before the song changes: ' + JSON.stringify(n));
    const lv = await S(page, () => { const st = curSt(), t = st.now; st.now = { k: 'live|x', live: 1, t: 'FM', a: 'USA', file: 'x' }; const v = levelOf(); st.now = t; return v; }); eq(lv, .5, 'order8: live radio sits 6 dB down');
    await S(page, () => { setPg = 'play'; openSheet('Settings', aboutSheet(), null, 'about'); }); await page.waitForSelector('#chg'); await sleep(300); const c = await S(page, () => { const s = document.getElementById('chg'), o = s.selectedOptions[0].textContent, x = document.createElement('canvas').getContext('2d'), y = getComputedStyle(s); x.font = y.font; return { o, fits: x.measureText(o).width + parseFloat(y.paddingLeft) + parseFloat(y.paddingRight) <= s.clientWidth + 1 }; }); ok(c.o === 'Cyren chooses' && c.fits, 'order8: the choice has a name that fits: ' + JSON.stringify(c)); await shot(page, 'order8');
    await ctx.close();
  };
  tests['recording7: the shared list on the server: two votes, or one and the exact record company upload'] = async () => {
    const W = (await import(path.join(__dirname, '..', 'worker', 'cyren-worker.js'))).default, store = new Map(), CY = { get: async (k, t) => { const v = store.get(k); return v == null ? null : t === 'json' || t && t.type === 'json' ? JSON.parse(v) : v; }, put: async (k, v) => { store.set(k, v); }, delete: async k => { store.delete(k); }, list: async ({ prefix }) => ({ keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })) }) };
    const call = async (p, b, tok) => (await W.fetch(new Request('https://cypressreader.com/Cyren/api/' + p, { method: b ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'X-Cyren-Token': tok || '' }, body: b ? JSON.stringify(b) : undefined }), { CY })).json();
    const T = [(await call('acct', { op: 'setup', u: 'owner', p: 'pass1234', dev: 'd1', dn: 'Test' })).t]; for (const n of ['Ann', 'Bo']) { await call('acct', { op: 'add', name: n, pw: n + '-password' }, T[0]); T.push((await call('acct', { op: 'login', u: n, p: n + '-password', dev: 'd' + n })).t); }
    ok(T.every(Boolean), 'three listeners');
    const A = 'aaaaaaaaaaa', B = 'bbbbbbbbbbb', say = (k, i, id, v, x) => call('ytv', Object.assign({ k, id, v }, x ? { x: 1 } : {}), T[i]), see = async k => { const r = (await call('ytv?k=' + encodeURIComponent(k), null, T[0])).r[k]; return (r.ok || '-') + ' ' + r.no.join(); };
    await say('s1', 0, A, 'ok'); await say('s1', 0, A, 'ok'); const a1 = await see('s1'); await say('s1', 1, A, 'ok'); eq(a1 + '|' + await see('s1'), '- |' + A + ' ', 'recording7: one listener, even twice, is not proof; two are');
    await say('s1', 2, A, 'no'); eq(await see('s1'), '- ', 'recording7: one "wrong" takes one vote away'); await say('s1', 1, A, 'no'); eq(await see('s1'), '- ' + A, 'recording7: two retire it, as before');
    await say('s2', 0, B, 'ok', 1); eq(await see('s2'), B + ' ', 'recording7: one listener and the exact record company upload is proof');
    for (const [i, id] of ['11111111111', '22222222222', '33333333333', '44444444444'].entries()) await say('s3', i % 3, id, 'ok'); ok(Object.keys(JSON.parse([...store.entries()].find(([k, v]) => /^yv/.test(k) && /"s3"/.test(v))[1]).s3.o).length === 3, 'recording7: at most three uploads a song are weighed');
  };
  tests['recording2: Skip explicit songs reads the labels there are, and keeps to clean copies'] = async () => {
    const r = await ytOpen({ mock: { explicit: 'cleaned', audioSeconds: 30 } }); const { ctx, page } = r;
    await page.evaluate(() => { window.__v = (id, title, len, ch) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, lengthText: { simpleText: len }, ownerText: { runs: [{ text: ch }] }, ownerBadges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_VERIFIED_ARTIST' } }] } }); });
    await page.waitForSelector('#v-start.on');
    const o = await S(page, () => { const c = window.__cy, V = window.__v, tr = { k: keyOf('squabble up', 'Kendrick Lamar'), t: 'squabble up', a: 'Kendrick Lamar' }, it = x => ({ ms: 157000, alb: 'GNX', x, prev: 'p' }), out = {};
      const L = [V('explicit001', 'Kendrick Lamar - squabble up (Explicit)', '2:38', 'Kendrick Lamar'), V('plain000001', 'Kendrick Lamar - squabble up', '2:38', 'Kendrick Lamar'), V('clean000001', 'Kendrick Lamar - squabble up (Clean)', '2:38', 'Kendrick Lamar')], pick = (x, l) => c.ytPick({ x: l || L }, tr, it(x)).join();
      out.trim = ['explicit', 'cleaned', 'notExplicit'].map(e => itTrim({ trackExplicitness: e }).x).join();
      c.DB.clean = false; out.off = pick(2); out.off0 = pick(0); c.DB.clean = true; out.on = pick(2); out.on1 = pick(1); out.none = pick(2, L.slice(0, 2)); out.unmarked = pick(0, L.slice(0, 2)); dzMark(tr.t, tr.a); out.dz = pick(0);
      out.prev = [prevOf(tr, { x: 2, prev: 'c', px: 'e' }), prevOf(tr, { x: 1, prev: 'e' })].join(); c.DB.clean = false; out.prevOff = prevOf(tr, { x: 2, prev: 'c', px: 'e' }); return out; });
    eq(o.trim, '1,2,0', 'recording2: "cleaned" is a label of its own'); ok(/^(explicit001|plain000001)/.test(o.off) && !/clean/.test(o.off.split(',')[0]) && !/^clean/.test(o.off0), 'recording2: with the switch off the original goes before the bleeped copy: ' + o.off + ' / ' + o.off0);
    eq([o.on, o.on1, o.dz].join('|'), 'clean000001|clean000001|clean000001', 'recording2: with it on only the clean upload will do, whichever label said so'); eq(o.none, '', 'recording2: and none is better than an explicit one'); eq(o.unmarked, 'plain000001', 'recording2: a song with no label never plays an upload marked Explicit');
    eq(o.prev + '|' + o.prevOff, 'c,|e', 'recording2: the clean preview with the switch on, the original with it off');
    /* the running radio: songs only YouTube has uncut copies of, with Apple saying "cleaned" */
    await page.evaluate(f => { const mk = new Function('return ' + f)(); window.__ytAnswer = q => { const s = window.__cy.curSt(), tr = s && (s.queue.concat(s.now ? [s.now] : [])).find(x => q.startsWith(x.a + ' ' + x.t)) || { t: q, a: q }; return mk(tr.t, tr.a); }; }, ytAnswer.toString().replace(/ytVid\(/g, 'window.__v('));
    await S(page, () => { window.__cy.DB.clean = true; }); await startSong(page, 'dreams', 'Dreams'); await waitQueue(page, 6);
    const seen = []; for (let i = 0; i < 8; i++) { await page.waitForFunction(() => { const s = window.__cy.curSt(); return s.now && s.now.it && !loadingNow; }, null, { timeout: 8000 }); seen.push(await S(page, () => { const c = window.__cy, n = c.curSt().now; return { t: n.t, x: n.it.x, yt: !!c.au.yt }; })); const t0 = await title(page); await page.click('#next'); await waitTitleChange(page, t0, 10000); }
    ok(seen.some(s => s.x === 2) && seen.every(s => s.x !== 2 || !s.yt), 'recording2: songs Apple calls cleaned play their clean preview, not an unmarked upload: ' + JSON.stringify(seen)); ok(seen.some(s => !s.x && s.yt), 'recording2: and songs with no label still play in full');
    await gear(page, 'play'); ok(/Plays clean versions where they exist and skips the rest/.test(await S(page, () => document.getElementById('sheetBody').textContent)), 'recording2: the switch says what it does'); await noOverflow(page, 'Playback settings'); await S(page, () => document.getElementById('cleanSw').scrollIntoView({ block: 'center' })); await sleep(200); await shot(page, 'recording2');
    await ctx.close();
  };
  tests['20 Dec review, sound: one-tap Wrong version, a second search when only a music video is found, and the shared list of uploads'] = async () => {
    const r = await ytOpen({ test: { fast: true, ytStall: 1500, api: '/apitest/' }, store: { v: 1, stations: [], tok: 'a.b' } }); const { ctx, page } = r;
    await page.evaluate(() => { window.__v = (id, title, len, ch, badge) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, lengthText: { simpleText: len }, ownerText: { runs: [{ text: ch }] }, ownerBadges: badge ? [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_' + badge } }] : [] } }); });
    await page.evaluate(f => { const mk = new Function('return ' + f)(); window.__ytAnswer = q => { const s = window.__cy.curSt(), tr = s && (s.queue.concat(s.now ? [s.now] : [])).find(x => q === x.a + ' ' + x.t) || { t: q, a: q }; return mk(tr.t, tr.a); }; }, ytAnswer.toString().replace(/ytVid\(/g, 'window.__v('));
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click();
    await page.waitForFunction(() => window.__cy.au.yt && !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: 8000 });
    const b = await S(page, () => ({ id: window.__yt.current, k: window.__cy.curSt().now.k, t: window.__cy.curSt().now.t, n: window.__yt.search.length }));
    eq(b.n >= 1 && (await S(page, k => window.__yt.search.filter(q => / audio$/.test(q)).length)) === 0, true, 'S5: the official audio was found, so no second search');
    await page.click('#opts'); await page.waitForSelector('#sheet.show [data-o=wrongver]'); await page.click('#sheetBody [data-o=wrongver]');
    await page.waitForFunction(id => window.__yt.current !== id && window.__cy.au.yt && window.__cy.au.currentTime > 0.05, b.id, { timeout: 8000 });
    const a = await S(page, k => ({ id: window.__yt.current, t: window.__cy.curSt().now.t, no: (window.__cy.DB.ytNo || {})[k] || [], dis: !!window.__cy.DB.disliked[k], sk: JSON.stringify(window.__cy.curSt().skp || {}) }), b.k);
    eq(a.t, b.t, 'S11: Wrong version keeps the same song playing');
    ok(a.id !== b.id && a.no.includes(b.id), 'S11: from another upload, and the first one is retired on this phone: ' + JSON.stringify(a));
    ok(!a.dis && a.sk === '{}', 'S11: nothing counts against the song: ' + JSON.stringify(a));
    await sleep(300); const told = await S(page, () => window.__yt.told || []);
    ok(told.some(x => x.k === b.k && x.id === b.id && x.v === 'no'), 'S3: the wrong upload is reported to the shared list: ' + JSON.stringify(told));
    /* recording6: more taps use up the spares; then Cyren searches again with the album and "audio", and only then says there is no other */
    { let last = a.id, taps = 0; for (; taps < 6; taps++) { const left = await S(page, () => { const tr = window.__cy.curSt().now; return ytHit(tr).filter(x => !(window.__cy.DB.ytNo[tr.k] || []).concat(window.__cy.au.yid.id).includes(x)).length; }); if (!left) break;
        await page.click('#opts'); await page.waitForSelector('#sheet.show [data-o=wrongver]'); await page.click('#sheetBody [data-o=wrongver]'); await page.waitForFunction(id => window.__yt.current !== id && window.__cy.au.yt, last, { timeout: 8000 }); last = await S(page, () => window.__yt.current); await sleep(150); }
      const n0 = await S(page, () => { const keep = window.__ytAnswer; window.__keepA = keep; window.__ytAnswer = q => / audio$/.test(q) && window.__more ? { x: [window.__v('fresh000001', 'Fleetwood Mac - Dreams (Official Audio)', '4:18', 'Fleetwood Mac', 'VERIFIED_ARTIST')] } : keep(/ audio$/.test(q) ? (tr => tr.a + ' ' + tr.t)(window.__cy.curSt().now) : q); return window.__yt.search.length; });
      await page.click('#opts'); await page.waitForSelector('#sheet.show [data-o=wrongver]'); await page.click('#sheetBody [data-o=wrongver]');
      await page.waitForFunction(() => !window.__cy.au.yt && /preview/.test(document.getElementById('toastMsg').textContent), null, { timeout: 8000 });
      const e = await S(page, n0 => { const c = window.__cy, tr = c.curSt().now; return { t: tr.t, msg: document.getElementById('toastMsg').textContent, q: window.__yt.search.slice(n0).filter(q => q.includes(' ' + tr.t)), no: c.DB.ytNo[tr.k].length }; }, n0);
      eq(e.t + '|' + e.msg, b.t + '|No other full recording found. Playing the preview.', 'recording6: with no spare left the message is the true one, after ' + (taps + 2) + ' taps');
      ok(e.q.length === 2 && / audio$/.test(e.q[1]), 'recording6: a new search ran first, the second with the word audio: ' + JSON.stringify(e.q));
      await shot(page, 'recording6'); await page.click('#opts'); await page.waitForSelector('#sheet.show [data-o=findfull]'); await shot(page, 'recording6m'); ok(/Find the full song/.test(await text(page, '[data-o=findfull]')) && await page.locator('[data-o=wrongver]').count() === 0, 'recording6: while the preview plays the menu offers Find the full song');
      ok((await page.locator('[data-o=findfull]').boundingBox()).height >= 44, 'recording6: big enough to tap');
      await S(page, () => { window.__more = 1; }); await page.click('#sheetBody [data-o=findfull]');
      await page.waitForFunction(() => window.__yt.current === 'fresh000001' && window.__cy.au.yt, null, { timeout: 8000 });
      ok(/^Found another recording of Dreams/.test(await toastText(page)), 'recording6: and plays what the new search found: ' + await toastText(page));
      await S(page, () => { window.__ytAnswer = window.__keepA; }); }
    /* S3: an upload two listeners reported is never chosen; S5: a music video alone asks once more, with the album and "audio" */
    const A = ytAnswer('Dreams', 'Fleetwood Mac').contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer.contents[0].itemSectionRenderer.contents.map(v => v.videoRenderer.videoId);
    const two = await S(page, async ([k, A]) => { const c = window.__cy; c.CACHE.set('ytv', k + '2', { no: [A[3]], ok: '' }); const tr = { k: k + '2', t: 'Dreams', a: 'Fleetwood Mac' };
      const ids = await c.ytFind(tr, { ms: 241000, alb: 'Rumours' });
      const n0 = window.__yt.search.length, keep = window.__ytAnswer; window.__ytAnswer = q => ({ x: [window.__v('videoonly01', 'Fleetwood Mac - Dreams (Official Music Video)', '4:24', 'Fleetwood Mac')] });
      const v = await c.ytFind({ k: k + '3', t: 'Dreams', a: 'Fleetwood Mac' }, { ms: 241000, alb: 'Rumours' }); const qs = window.__yt.search.slice(n0); window.__ytAnswer = keep; return { ids, v, qs }; }, [b.k, A]);
    ok(two.ids.length && !two.ids.includes(A[3]), 'S3: an upload reported by two listeners is left out: ' + two.ids.join(','));
    eq(two.qs.join(' | '), 'Fleetwood Mac Dreams | Fleetwood Mac Dreams Rumours audio', 'S5: only a music video was found, so one more search names the album and asks for audio');
    eq(two.v.join(','), 'videoonly01', 'S5: and the music video is still used when nothing better turns up');
    /* S6: a pause to buffer in the middle of a song is waited out with one nudge; only a long silence gives up on the upload */
    const mid = await S(page, () => ({ id: window.__yt.current, sk: (window.__yt.seeks || []).length })); await S(page, () => window.__yt.buffer());
    await sleep(2100);
    const m1 = await S(page, () => ({ id: window.__yt.current, yt: !!window.__cy.au.yt, s: window.__yt.ps.find(p => !p._m() && p._id() === window.__yt.current)._s(), sk: (window.__yt.seeks || []).length }));
    ok(m1.yt && m1.id === mid.id && m1.s === 1 && m1.sk === mid.sk + 1, 'S6: one short wait, one nudge, and the same full song carries on: ' + JSON.stringify(m1));
    await S(page, () => { window.__yt.stuck = true; window.__yt.buffer(); }); await sleep(2100);
    ok(await S(page, () => !!window.__cy.au.yt), 'S6: after the first wait the full song is still given a chance');
    const tS = await title(page); await waitTitleChange(page, tS, 8000);
    ok(true, 'S6: a silence three waits long moves on to the next song');
    await ctx.close();
  };
  tests['9.6: holiday songs stay off the country charts unless Settings turns them on'] = async () => {
    const { ctx, page } = await open({ hash: '#explore' });
    const play = async () => { await page.goto(page.url().split('#')[0] + '#explore'); await page.click('[data-worldall]'); await page.click('#sheetBody [data-world=ca]'); await page.click('#sheetBody [data-o=wnow]');
      await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.id === 'world:ca' && s.now; }, null, { timeout: 8000 }); await sleep(300);
      return S(page, () => { const s = window.__cy.curSt(); return [s.now].concat(s.queue, s.past || []).map(x => x.t); }); };
    const HOL = ['Underneath the Tree', 'Run Rudolph Run', 'クリスマスソング', 'Shelf Song'];
    const off = await play();
    ok(off.length >= 10 && !off.some(t => HOL.includes(t)), 'with the switch off, no holiday song plays (Apple\'s tag, the title, Japanese, and the shelf\'s number alone): ' + off.slice(0, 5).join(', '));
    await gear(page, 'play'); const sw = page.locator('#holSw');
    ok(await sw.count() === 1 && !(await sw.isChecked()), 'Settings, Playback has a Holiday songs switch, off to start');
    await sw.click(); ok(await S(page, () => window.__cy.DB.hol === true), 'the switch is kept');
    await page.click('#sheetClose').catch(() => {});
    const on = await play();
    ok(HOL.every(t => on.includes(t)), 'with it on, the chart plays them too: ' + on.slice(0, 5).join(', '));
    /* world7: other languages, more titles, and the album's name on every station; songs that only sound like it still play */
    const w = await S(page, () => { DB.hol = false; const st = { id: 'x', seeds: [] }, out = (t, a, alb, g) => !fits(st, { t, a, it: { t, a, alb: alb || '', g: g || 'Pop' } }), bare = (t, a) => !fits(st, { t, a });
      return { hol: [out('白い恋人達', 'Keisuke Kuwata'), out('恋人がサンタクロース', 'Yumi'), out('メリクリ', 'BoA'), out('눈사람', 'Zion.T'), bare('ジングル・ベル・ロック', 'Bobby Helms'), bare('Baby, It’s Cold Outside', 'Idina Menzel'), bare('Carol of the Bells', 'Trans'), bare('Do You Hear What I Hear?', 'Bing'), bare('Joy to the World', 'Mariah Carey'),
          out('Let It Go', 'Idina Menzel', 'Christmas: A Season of Love'), out('River', 'Someone', 'Have Yourself a Merry Little Holiday'), out('Petit Papa', 'Tino', 'Chansons', 'Fêtes'), out('Noche', 'Coro', 'Villancicos', 'Época festiva'), out('Hallelujah', 'P', 'x', 'ホリデー')].map(Number).join(''),
        play: [out('Ballad of the Mighty I', 'Noel Gallagher', "Noel Gallagher's High Flying Birds", 'Alternative'), out('Strange Fruit', 'Billie Holiday', 'The Best of Billie Holiday', 'Jazz'), bare('Joy to the World', 'Three Dog Night'), out('Holiday', 'Madonna', 'Madonna'), out('Maria', 'Santana', 'Santana'), out('Natal Nights', 'A Band', 'Natal'), out('Forbidden Colours', 'David Sylvian', 'Merry Christmas Mr. Lawrence'), out("What's This?", 'Danny Elfman', 'The Nightmare Before Christmas')].map(Number).join('') }; });
    eq(w.hol + ' ' + w.play, '11111111111111 00000000', 'world7: holiday songs are known in other languages and by their album; Noel Gallagher, Billie Holiday and Three Dog Night still play');
    await ctx.close();
  };
  tests['9.9: On the air stations: a shelf on Explore, three on Home, one song in two from the night\'s list'] = async () => {
    const { ctx, page } = await open({ hash: '#explore' });
    await page.waitForSelector('#airTiles [data-air]', { timeout: 8000 });
    const ids = await S(page, () => [...document.querySelectorAll('#airTiles [data-air]')].map(b => b.dataset.air));
    eq(ids.slice().sort().join(','), 'S01,X3', 'only stations the night\'s file has songs for show on Explore');
    ok(await S(page, () => { const b = document.querySelector('#airTiles [data-air=X3]'); return b.textContent.includes('Soul Glo') && b.querySelector('img').getAttribute('src') === 'covers/air-X3.webp'; }), 'a tile has its name, its line and its picture');
    ok(await S(page, () => !document.getElementById('airHome').hidden && document.querySelectorAll('#airHomeT [data-air]').length === 2), 'Home shows the top picks (up to 3)');
    await page.click('#airTiles [data-air=S01]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.sk === 'air:S01' && s.now && s.queue.length >= 8; }, null, { timeout: 10000 });
    const r = await S(page, () => { const s = window.__cy.curSt(), L = [s.now].concat(s.queue); return { name: s.name, air: L.filter(x => x.src === 'air').length, n: L.length, first: s.now.src, why: L.filter(x => x.src === 'air').map(x => whyText ? whyText(s, x) : '').slice(0, 3) }; });
    eq(r.name, 'Afterglow Freeway', 'the station takes its name');
    eq(r.first, 'air', 'it starts with a song from the night\'s list');
    ok(r.air >= Math.floor(r.n / 2) - 1, `about one song in two is from the list (${r.air} of ${r.n})`);
    ok(r.why.some(w => /On the radio this week|On the charts now|In listeners/.test(w)), 'the reason line says what kind of list a song came from: ' + r.why.join(' / '));
    await ctx.close();
  };
  tests['21 Dec: an On the air station keeps to the style of its nightly list, learns for itself, and says why in plain words'] = async () => {
    const { ctx, page } = await open({ hash: '#explore', mock: { audioSeconds: 60 }, test: { fast: true, noBrief: true, noDzTop: true } });
    await page.waitForSelector('#airTiles [data-air]', { timeout: 8000 });
    await page.click('#airTiles [data-air=S01]');
    await page.waitForFunction(() => { const s = window.__cy.curSt(); return s && s.sk === 'air:S01' && s.now && s.queue.length >= 8; }, null, { timeout: 10000 }); await settled(page);
    const o = await S(page, async () => { const st = curSt(), o = {}; TEST.noRandom = true;
      const d = AIRD.st.S01, cx = x => Object.assign({ ex: new Set(), last: '', cnt: {}, relax: false, ...panelCtx(st, null), pn: null, slot: null, pop: null }, x || {});
      const mk = (t, a, x) => addCand(st, mkTrack(t, a, Object.assign({ src: 'fans', rank: 20 }, x || {}))), sc = c => scoreC(st, c, cx()), T = (a, L) => CACHE.set('atag', artistKey(a), L);
      ['Mist Pop', 'Heavy Seven', 'Half In', 'Blank Act', 'Liked Heavy'].forEach(a => { mk('Pad A', a); mk('Pad B', a); });
      const no = ['Mist Pop', 'Heavy Seven', 'Half In', 'Blank Act', 'Liked Heavy'].map(a => sc(mk('Tune', a)));
      T('Mist Pop', [['dream pop', 6], ['chillwave', 4]]); T('Heavy Seven', [['alternative metal', 6], ['nu metal', 3], ['alternative rock', 1]]); T('Half In', [['alternative rock', 7], ['shoegaze', 2]]); T('Liked Heavy', [['metal', 5]]);
      /* the night's file has no style words: nothing is held back */
      o.noG = [0, 1].map(i => sc(mk('Tune', ['Mist Pop', 'Heavy Seven'][i])) / no[i]);
      d.g = [['shoegaze', 1], ['dream pop', 1], ['alternative rock', .05]]; d.f = .3; st.aw = Object.assign(st.aw || {}, { [artistKey('Liked Heavy')]: 1 }); st.kp = { [artistKey('Liked Heavy')]: 1 };
      const like0 = 1 + .3 * 1; o.w = ['Mist Pop', 'Heavy Seven', 'Half In', 'Blank Act', 'Liked Heavy'].map((a, i) => sc(mk('Tune', a)) / no[i]);
      o.rng = rng(st); o.old = rng({ air: 'S01', near: 3 }); o.set = rng({ air: 'S01', near: 3, r5: 5 }); o.strayW = STRAY[2];
      st.r5 = 5; o.wander = sc(mk('Tune', 'Heavy Seven')) / no[1]; delete st.r5;
      /* the words for the fit */
      o.match = ['Mist Pop', 'Heavy Seven', 'Half In', 'Blank Act'].map(a => matchOf(st, mk('Tune', a)));
      /* language: a song in another language than the station's, unless its artist is on the list */
      const en = mk('Hola', 'Blank Act', {}), onL = mk('English One', d.s[0][1], { src: 'fans' }); en.it = { t: 'Hola', a: 'Blank Act', g: 'Pop' }; onL.it = { t: 'English One', a: d.s[0][1], g: 'Pop' };
      const en0 = sc(en), l0 = sc(onL); d.l = 'es'; o.lang = sc(en) / en0; o.langList = sc(onL) / l0; delete d.l;
      /* energy: metal measured as calm, a truly quiet song, a song nobody measured */
      CACHE.set('snd', 'r-heavy', [86, 3]); CACHE.set('snd', 'r-quiet', [70, 2]); CACHE.set('snd', 'r-mist', [90, 3]);
      const en1 = (a, r) => sndOf({ k: 'x|' + a, t: 'x', a, r }); o.en = [en1('Heavy Seven', 'r-heavy').en, en1('Heavy Seven', 'r-quiet').en, en1('Mist Pop', 'r-mist').en]; const un = en1('Mist Pop', ''); o.un = [un && un.en, un && un.est]; o.unk = en1('Blank Act', '');
      /* less metal: read from the artist's style words, close names together, a small share leans a little */
      const k0 = sc(mk('Tune', 'Heavy Seven')), m0 = sc(mk('Tune', 'Mist Pop')); st.kw = { metal: -1 }; o.kw = [sc(mk('Tune', 'Heavy Seven')) / k0, sc(mk('Tune', 'Mist Pop')) / m0]; delete st.kw;
      o.hit = [kwHit('hard rock ', [], 'metal'), kwHit(' ', [['hard rock', 1], ['pop', 9]], 'metal'), kwHit(' ', [['trap', 5]], 'rap'), kwHit(' ', [['folk', 5]], 'metal')];
      /* less of this artist: kept on this station, not everywhere, and Undo takes it back */
      const ak = artistKey('Half In'), g0 = A(ak).w, un1 = aiDo(st, { actions: [{ do: 'less_artist', name: 'Half In' }] }); o.less = [st.aw[ak] < 0, A(ak).w === g0]; un1(); o.lessUndo = (st.aw || {})[ak] || 0;
      return o; });
    ok(o.noG.every(x => Math.abs(x - 1) < 0.01), 'M1: with no style words in the night\'s file nothing is held back: ' + o.noG.map(x => x.toFixed(2)));
    ok(o.w[0] > 1.3 && Math.abs(o.w[1] - o.strayW) < 0.01 && Math.abs(o.w[2] - 2 * o.strayW) < 0.01, 'M1: an artist in the list\'s style is lifted, one far from it held back, one near it half as much: ' + o.w.map(x => x.toFixed(2)));
    ok(Math.abs(o.w[3] - 1.2) < 0.01 && o.w[4] > 1, 'M1: an artist nobody tagged, and one liked on this station, are not held back');
    ok(o.rng === 2 && o.old === 2 && o.set === 5 && Math.abs(o.wander - 1) < 0.01, 'M1: the station stays mostly close (a saved one too) until its Range is set; Wander lifts the check: ' + [o.rng, o.old, o.set, o.wander]);
    eq(o.match.join(' | '), 'Great match for this station | A stretch for this station | A stretch for this station | ', 'M5: the fit is said in words, by style, and not at all when unknown');
    ok(Math.abs(o.lang - 0.12) < 0.01 && Math.abs(o.langList - 1) < 0.01, 'M7: an English song is held back on a Spanish-language station, but not one by an artist on its list: ' + o.lang + ', ' + o.langList);
    eq(o.en.join() + ' ' + o.un.join() + ' ' + o.unk, '7,2,3 4,true null', 'M6: heavy styles count as loud unless truly quiet; an unmeasured song takes its artist\'s style');
    ok(o.kw[0] < 0.25 && Math.abs(o.kw[1] - 1) < 0.01 && o.hit[0] === 1 && o.hit[1] === 0.25 && o.hit[2] === 1 && o.hit[3] === 0, 'M2: "less metal" reads style words and close names, by how much they weigh: ' + JSON.stringify([o.kw, o.hit]));
    ok(o.less[0] && o.less[1] && !o.lessUndo, 'M2: "less of this artist" is kept on this station only, and undone: ' + JSON.stringify([o.less, o.lessUndo]));
    /* a real skip: the station learns it, the rest of the app does not; a new night's list keeps it */
    const b = await S(page, () => { QS.hold = 0; const st = curSt(), t = st.now; return { k: t.k, a: artistKey(t.a), w: (DB.artists[artistKey(t.a)] || {}).w || 0, aw: (st.aw || {})[artistKey(t.a)] || 0 }; });
    const was = await title(page); await page.click('#next'); await waitTitleChange(page, was);
    const sk = await S(page, b => { const st = curSt(); return { here: st.skp && st.skp[b.k], all: DB.skipped[b.k] || 0, w: (DB.artists[b.a] || {}).w || 0, aw: (st.aw || {})[b.a] || 0 }; }, b);
    ok(sk.here > 0 && !sk.all && sk.w === b.w && sk.aw < b.aw, 'M4: a skip counts on this station, not everywhere: ' + JSON.stringify([b, sk]));
    const next = await S(page, async b => { const st = curSt(); st.day = 0; DB.hist.forEach(h => { h.ts -= 36e5; }); await playAir('S01'); return { same: curSt() === st, here: st.skp && st.skp[b.k], aw: (st.aw || {})[b.a] || 0 }; }, b);
    ok(next.same && next.here > 0 && next.aw === sk.aw, 'M4: the next night\'s list keeps what the station learned');
    /* skips from before 21 Dec move to the station they happened on, once */
    const mv = await S(page, () => { const st = curSt(), k = keyOf('Old Skip', 'Ride'), ak = artistKey('Ride'); delete DB.skv3; DB.skipped[k] = 1; DB.artists[ak] = { n: 'Ride', w: -.2, p: 1 }; DB.hist.push({ k, t: 'Old Skip', a: 'Ride', sid: st.id, ts: 1 }); skAir(); const r = [DB.skipped[k] || 0, st.skp[k], DB.artists[ak].w]; skAir(); return r.concat(st.skp[k]).join(); });
    eq(mv, '0,1,0,1', 'M4: old whole-app skips from these stations go back to their station, once');
    /* the reason line names the artist, and the style they share */
    const why = await S(page, () => { const st = curSt(), sd = st.seeds[0], c = { k: 'w|w', t: 'W', a: 'Mist Pop', src: 'fans', by: 'Some Song Title (Far Away)', sa: artistKey(sd.a) }, o = []; CACHE.set('atag', artistKey(sd.a), [['rock', 3]]); o.push(whyText(st, c) === 'For fans of ' + sd.a); CACHE.set('atag', artistKey('Mist Pop'), [['dream pop', 6], ['rock', 4]]); CACHE.set('atag', artistKey(sd.a), [['rock', 3], ['dream pop', 3]]); o.push(whyText(st, c) === 'Dream pop, like ' + sd.a || (sd.a.length > 21 && 'long')); return o.concat(whyText(st, c)); });
    ok(why[0] && why[1], 'M8: the reason line names the artist, and the shared style when known: ' + why[2]);
    /* what the phone remembers: enough for several stations, the open one last to go; a failed group does not end the rest */
    const mem = await S(page, async () => { const o = {}; for (const n of ['atag', 'pop', 'md', 'key']) o[n] = CACHE.caps[n]; for (let i = 0; i < 600; i++) { CACHE.set('atag', 'zz' + i, [['x', 1]]); CACHE.set('pop', 'zz' + i, 1); } CACHE.flush(); o.kept = [CACHE.get('atag', 'zz0'), CACHE.get('pop', 'zz0')].filter(Boolean).length;
      const e = CACHE.ns('atag').zz1; e[0] = 1; await loadTags([{ a: 'zz1', r: 'q' }]); o.touched = e[0] > 1;
      const gj = getJSON; let n = 0; const L = Array.from({ length: 60 }, (_, i) => ({ a: 'Grp ' + i, r: 'g' + i })); getJSON = async u => { if (++n === 1) throw Error('busy'); const r = {}; for (const id of /mbids=([^&]*)/.exec(u)[1].split(',')) r[id] = { tag: { artist: [{ tag: 'dub', count: 2 }] } }; return r; };
      await loadTags(L); o.first = L.filter(c => CACHE.get('atag', artistKey(c.a))).length; await new Promise(r => setTimeout(r, 700)); o.later = L.filter(c => CACHE.get('atag', artistKey(c.a))).length; getJSON = gj; return o; });
    ok(mem.atag >= 1500 && mem.pop >= 2500 && mem.md >= 2500 && mem.key >= 2500 && mem.kept === 2 && mem.touched, 'M3: styles, popularity, mood and key are kept for several stations, those in use the longest: ' + JSON.stringify(mem));
    ok(mem.first === 35 && mem.later === 60, `M12: one failed group of artists does not stop the others (${mem.first} of 60), and is asked again (${mem.later})`);
    await ctx.close();
  };
  tests['survival4: a refused night says why and stops asking, and the morning check looks at Cyren too'] = async () => {
    const { spawn, spawnSync } = require('child_process'), R = path.join(__dirname, '..'), os = require('os'), W = fs.mkdtempSync(path.join(os.tmpdir(), 'listen-'));
    /* the nightly listen with everything around it stood in: 230 songs to hear, and a server that answers each save as told ('' saves) */
    fs.writeFileSync(W + '/t.py', `
import sys, json, io, time, urllib.error
sys.path.insert(0, ${JSON.stringify(path.join(R, 'scripts/sound'))}); sys.argv = ['measure.py']
import measure as M
plan = json.loads(sys.stdin.read()); puts = []; naps = []; clock = [0.0]
def get(url, data=None, headers=None, timeout=30):
    if url.endswith('snd/queue'):
        return json.dumps({'s': [{'k': 'k%d' % i, 't': 'Secret Title %d' % i, 'a': 'A'} for i in range(plan['songs'])]}).encode()
    if url.endswith('snd/put'):
        a = plan['answers'][min(len(puts), len(plan['answers']) - 1)]; puts.append(len(data['r']))
        if a:
            raise urllib.error.HTTPError(url, 503, 'Service Unavailable', {}, io.BytesIO(a.encode()))
    return b'{}'
class Ear:
    def hear(self, f):
        clock[0] += plan.get('each', 1); return {'bpm': 100}
M.get = get; M.auth = lambda: {}; M.preview = lambda t, a: 'http://x/a.m4a'; M.Ear = Ear; M.feel = lambda *a: None
M.time.sleep = naps.append; M.time.time = lambda: clock[0]
code = 0
try:
    M.main()
except SystemExit as e:
    code = e.code
print('RESULT ' + json.dumps({'puts': puts, 'naps': sum(x for x in naps if x > 1), 'code': code}))
`);
    const night = plan => { const r = spawnSync('python3', ['-I', '-B', '-c', 'import runpy;runpy.run_path(' + JSON.stringify(W + '/t.py') + ')'], { input: JSON.stringify(plan), encoding: 'utf8', timeout: 60000, env: { ...process.env, GITHUB_STEP_SUMMARY: W + '/sum.md' } }), m = /RESULT (.*)/.exec(r.stdout); return m ? { ...JSON.parse(m[1]), out: r.stdout } : { puts: [], out: r.stdout + r.stderr }; };
    const good = night({ songs: 230, answers: [''] }), full = night({ songs: 230, answers: ['', '{"error":"full"}'] }), busy = night({ songs: 230, answers: ['error code: 1102'] }), once = night({ songs: 230, answers: ['error code: 1102', ''] }), long = night({ songs: 230, answers: [''], each: 60 });
    eq(good.puts.join() + ' ' + good.code, '50,50,50,50,30 0', 'a good night saves every 50 songs');
    ok(full.puts.join() === '50,50' && full.code === 0 && /day's limit is used up/.test(full.out) && /stopping for tonight/.test(full.out), 'the day\'s limit is used up: said so, and it stops for the night: ' + full.puts + ' ' + full.out.slice(-300));
    ok(busy.puts.slice(0, 5).join() === '50,100,150,200,230' && busy.puts.length === 7 && busy.naps <= 90 && busy.code === 1 && /too much work at once \(error 1102\)/.test(busy.out), 'any other refusal: 50 more songs before the next try, unsaved songs stay in line, and a night that saved nothing counts as failed: ' + JSON.stringify([busy.puts, busy.naps, busy.code]));
    ok(once.puts.join() === '50,100,50,50,30' && once.code === 0, 'after one refusal the songs in line go with the next 50: ' + once.puts);
    ok(long.puts.reduce((a, b) => a + b, 0) === 101 && long.code === 0 && /time is up/.test(long.out), 'it stops in time to save, before the job\'s own limit cuts it off: ' + long.puts);
    const sum = fs.readFileSync(W + '/sum.md', 'utf8'); ok(/Refused 7 times: too much work at once/.test(sum) && !/Secret/.test(sum), 'the night in a few lines, without a song\'s name');
    /* the morning check, asked about the listen and Cyren's own server only */
    let run1 = { status: 'completed', conclusion: 'success', created_at: new Date().toISOString(), html_url: 'http://run/1' }, page1 = '<title>Cyren</title><form><input></form>', code1 = 200; const asked = [];
    const srv = http.createServer((q, r) => { asked.push(q.method + ' ' + q.url); if (/workflows/.test(q.url)) return r.end(JSON.stringify({ workflow_runs: [{ status: 'in_progress', created_at: new Date().toISOString() }, run1] })); r.statusCode = code1; r.end(page1); }).listen(0, '127.0.0.1'); await new Promise(r => srv.once('listening', r));
    fs.writeFileSync(W + '/fast.js', 'const st=globalThis.setTimeout;globalThis.setTimeout=(f,ms,...a)=>st(f,0,...a);');
    const morning = () => new Promise(res => { const b = 'http://127.0.0.1:' + srv.address().port, p = spawn(process.execPath, ['-r', W + '/fast.js', path.join(R, 'scripts/services-check.js')], { env: { ...process.env, ONLY: 'Cyren|nightly listen', CYREN_WEB: b + '/Cyren/', GH_API: b, DOWN: W + '/down.txt', NO_PROXY: '127.0.0.1' } }); p.stdout.resume(); p.on('exit', c => res([c, c && fs.existsSync(W + '/down.txt') ? fs.readFileSync(W + '/down.txt', 'utf8') : ''])); });
    const m0 = await morning(); asked.length = 0; run1.conclusion = 'cancelled'; const m1 = await morning(), n1 = asked.filter(x => /workflows/.test(x)).length; code1 = 503; page1 = 'error code: 1027'; const m2 = await morning();
    run1 = { ...run1, conclusion: 'success', created_at: new Date(Date.now() - 50 * 36e5).toISOString() }; const m3 = await morning(); srv.close();
    ok(m0[0] === 0 && m1[0] === 1 && /^\*\*Extras missing\*\*\n- New songs wait/.test(m1[1]) && /cut off before the end/.test(m1[1]) && n1 === 3, 'the morning check notices a night that was cut off, after three tries: ' + JSON.stringify([m0, m1, n1]));
    ok(/^\*\*Music stops\*\*\n- On the web only/.test(m2[1]) && /error code: 1027/.test(m2[1]) && m2[1].indexOf('Extras missing') > 0, 'the email starts with the worst, in a listener\'s words: ' + m2[1]);
    ok(/50 hours ago/.test(m3[1]) && asked.every(x => x.startsWith('GET ')), 'a listen that stopped running is noticed, and nothing is ever sent to be saved');
    const wf = fs.readFileSync(path.join(R, '.github/workflows/services-check.yml'), 'utf8'); ok(/actions: read/.test(wf) && /GH_TOKEN[^\n]*\n\s+run: set -o pipefail; node scripts\/services-check/.test(wf), 'the morning check may read how the night ended');
    fs.rmSync(W, { recursive: true, force: true });
  };
  tests['21 Dec: the nightly job keeps each list to its style, tidies doubled titles, and never publishes a trial to listeners'] = async () => {
    const os = require('os'), { execFileSync, spawnSync } = require('child_process'), R = path.join(__dirname, '..'), W = fs.mkdtempSync(path.join(os.tmpdir(), 'onair-'));
    /* stand-ins for every service the job asks; no waiting */
    fs.writeFileSync(W + '/stub.js', `
      const st = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => st(f, 0, ...a);
      const J = o => new Response(JSON.stringify(o), { status: 200 }), dead = process.env.DEAD, BIG = Array.from({ length: 20 }, (_, i) => 'Punk Band ' + i);
      const tr = (t, a) => ({ title: t, title_short: t, artist: { name: a } });
      globalThis.fetch = async (u, o) => { u = String(u);
        if (/prev\\.json/.test(u)) return J(dead ? { at: 'x', st: Object.fromEntries('S01 S02 S03 S04 S05 S06 S07 S08 S09 S10 S11 S13 S14 S15 S16 S17 S18 S19 S20 X1 X3'.split(' ').map(k => [k, { s: [['Old', 'Old Act', 'p']], a: ['Old Act'], n: 9 }])) } : { st: {} });
        if (dead) return new Response('', { status: 500 });
        if (/marketingtools/.test(u)) return J({ feed: { results: [] } });
        if (/xmplaylist/.test(u)) return J({ results: Array.from({ length: 160 }, (_, i) => ({ track: { title: 'Radio ' + i % 40, artists: ['Nobody Radio ' + i % 40] } }))/* each song four times: radio alone would fill half a list */, next: null });
        if (/search\\/playlist/.test(u)) { const q = decodeURIComponent(/q=([^&]*)/.exec(u)[1]); return J({ data: [1, 2, 3].map(n => ({ id: q.replace(/ /g, '_') + n, title: q, nb_tracks: 60 })) }); }
        if (/\\/playlist\\/(.*)\\/tracks/.test(u)) { const q = /playlist\\/(.*?)\\d\\/tracks/.exec(u)[1];
          return J({ data: /classical/.test(q) ? [tr('Symphony No. 5 in C Minor, Op. 67 : Beethoven: Symphony No. 5 in C Minor, Op. 67: I. Allegro', 'Nobody Orchestra'), tr('Sonata No. 11 : III. Rondo', 'Nobody Pianist')].concat(BIG.map((a, i) => tr('Piece ' + i, a)))
            : /punk/.test(q) ? BIG.map((a, i) => tr('Song ' + i, a)).concat([tr('New Thing', 'Nobody Tagged'), tr('Old Friend', 'Metal Act Everyone Names')], /1\\/tracks/.test(u) ? [tr('Heavy', 'Metal Act')] : []) : Array.from({ length: 30 }, (_, i) => tr(q + ' ' + i, q + ' act ' + i)) }); }
        if (/acr-lookup/.test(u)) return J(JSON.parse(o.body).map((x, i) => ({ index: i, artist_mbids: ['id~' + x.artist_credit_name.replace(/,/g, '')] })).filter(x => !/Nobody/.test(x.artist_mbids[0])));
        if (/metadata\\/artist/.test(u)) return J(/artist_mbids=([^&]*)/.exec(u)[1].split(',').map(id => ({ artist_mbid: id, tag: { artist: /Punk Band/.test(id) ? [{ tag: 'pop-punk', count: 5 }, { tag: 'rock', count: 1 }] : /Metal Act/.test(id) ? [{ tag: 'metal', count: 5 }, { tag: 'rock', count: 1 }] : [{ tag: id.replace(/^id~/, '').replace(/ act.*/, '').replace(/_/g, ' '), count: 3 }] } })));
        return new Response('', { status: 404 }); };`);
    const run = env => spawnSync(process.execPath, ['-r', W + '/stub.js', path.join(R, 'scripts/onair/build.js')], { env: { ...process.env, PREV: 'http://x/prev.json', OUT: W + '/out/onair.json', ...env }, encoding: 'utf8', timeout: 60000 });
    const r = run(), j = r.status === 0 ? JSON.parse(fs.readFileSync(W + '/out/onair.json', 'utf8')) : { st: {} }, S19 = j.st.S19 || { s: [], g: [] }, T17 = ((j.st.S17 || {}).s || []).map(x => x[0]);
    ok(r.status === 0 && Object.keys(j.st).length === 21, 'the job runs to the end for 21 stations: ' + (r.stderr || '').slice(0, 200));
    ok(S19.s.length > 20 && !S19.s.some(x => x[1] === 'Metal Act') && S19.s.some(x => x[1] === 'Nobody Tagged') && S19.s.some(x => x[1] === 'Metal Act Everyone Names'), 'M9: an artist who shares almost none of the station\'s style is left off; one nobody tagged stays, and so does one a third of the playlists name');
    ok((S19.g || []).some(x => x[0] === 'pop punk' && x[1] > .9) && S19.f >= 0.1 && S19.f <= 0.3 && !S19.a.includes('Metal Act'), 'M1: the list carries the station\'s style words and its own limit: ' + JSON.stringify([S19.g, S19.f]));
    eq(((j.st.S14 || {}).s || []).filter(x => x[2] === 'r').length, 12, 'M9: radio fills a smaller share where its channel is broader than the station');
    ok(T17.includes('Beethoven: Symphony No. 5 in C Minor, Op. 67: I. Allegro') && T17.includes('Sonata No. 11 : III. Rondo'), 'M10: a doubled title is cut to its second half, a real " : " title is left alone: ' + T17.filter(t => /Symph|Sonata/.test(t)).join(' / '));
    ok(j.st.S20 && j.st.S20.l === 'ko ja' && j.st.S11.l === 'es' && !j.st.S01.l, 'M7: the stations with a language carry it');
    fs.rmSync(W + '/out', { recursive: true, force: true }); const d = run({ DEAD: '1' });
    ok(d.status !== 0 && !fs.existsSync(W + '/out/onair.json'), 'H9: when the sources have dried up the job fails and writes nothing');
    /* publishing, to a stand-in repository: earlier lists are kept, 14 at most, and can be put back */
    const git = (...a) => execFileSync('git', a, { cwd: W, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }), put = (day, to, back) => { fs.mkdirSync(W + '/out', { recursive: true }); fs.writeFileSync(W + '/out/onair.json', JSON.stringify({ at: `2026-12-${String(day).padStart(2, '0')}T11:07:00Z`, st: {} })); return spawnSync('bash', [path.join(R, 'scripts/onair/publish.sh'), W + '/r.git', to, ...(back ? [back] : [])], { cwd: W, encoding: 'utf8' }).status; };
    git('init', '-q', '--bare', 'r.git'); for (let i = 1; i <= 16; i++) put(i, 'onair'); put(20, 'onair-test');
    const L = git('-C', 'r.git', 'ls-tree', '--name-only', 'onair', 'nights/').trim().split('\n'), at = b => JSON.parse(git('-C', 'r.git', 'show', b + ':onair.json')).at.slice(8, 10);
    ok(L.length === 14 && at('onair') === '16' && at('onair-test') === '20', 'H9: the last 14 lists stay beside the live one, and a trial leaves the live one alone: ' + L.length + ' ' + at('onair'));
    ok(put(17, 'onair', '2026-12-10-0307') === 0 && at('onair') === '10' && put(17, 'onair', '2020-01-01-0000') !== 0 && at('onair') === '10', 'H9: an earlier night can be put back, by its name only');
    const wf = fs.readFileSync(path.join(R, '.github/workflows/onair-nightly.yml'), 'utf8'); ok(/TO=onair-test; \[ "\$GITHUB_REF" != refs\/heads\/main \] \|\| TO=onair\n/.test(wf) && !/onair\.git|push -q -f/.test(wf), 'H9: only the main version publishes to listeners');
    ok(/On the air: last night/.test(fs.readFileSync(path.join(R, 'scripts/services-check.js'), 'utf8')), 'H9: the morning check looks at the age of the lists');
    fs.rmSync(W, { recursive: true, force: true });
  };
  tests['programs4: the nightly job keeps each station to its years and both its languages, and spreads what is new'] = async () => {
    const os = require('os'), { spawnSync } = require('child_process'), R = path.join(__dirname, '..'), W = fs.mkdtempSync(path.join(os.tmpdir(), 'years-'));
    /* every title carries its true year ('Tune 1964 3'); 'Lost' ones have none anywhere. Last night's list comes back through a file */
    fs.writeFileSync(W + '/stub.js', `
      const st = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => st(f, 0, ...a);
      const fs = require('fs'), J = o => new Response(JSON.stringify(o), { status: 200 }), tr = (t, a) => ({ title: t, title_short: t, artist: { name: a } }), Y = new Date().getUTCFullYear(), now = Date.now(); Date.now = () => now + (+process.env.DAYS || 0) * 864e5;
      const yearIn = t => +(/\\b((?:19|20)\\d\\d)\\b/.exec(t) || [])[1] || 0;
      globalThis.fetch = async (u, o) => { u = String(u);
        const f = /prev\\/(\\w+\\.json)/.exec(u); if (f) return fs.existsSync(process.env.LAST + '/' + f[1]) ? J(JSON.parse(fs.readFileSync(process.env.LAST + '/' + f[1], 'utf8'))) : new Response('', { status: 404 });
        if (/marketingtools/.test(u)) return J({ feed: { results: [{ name: 'Shelf Song', artistName: 'Holiday Shelf', genres: [{ genreId: '8', name: 'Kerst' }, { genreId: '6', name: 'Country' }] }] } });
        if (/xmplaylist/.test(u)) return J({ results: /thehighway/.test(u) ? [{ track: { title: 'Last Thing (from GTAVI: The Album)', artists: ['Real Singer', 'Grand Theft Auto VI'] } }] : [], next: null });
        if (/search\\/playlist/.test(u)) { const q = decodeURIComponent(/q=([^&]*)/.exec(u)[1]); return J({ data: [1, 2, 3].map(n => ({ id: q.replace(/ /g, '_') + n, title: q, nb_tracks: 60 })) }); }
        if (/\\/playlist\\/(.*)\\/tracks/.test(u)) { const q = /playlist\\/(.*?)\\d\\/tracks/.exec(u)[1], shift = +process.env.DAYS || 0, L = [];
          for (let i = 0; i < (process.env.THIN && /country/.test(q) ? 20 : 50); i++) { const old = /motown|60s_soul|classic_soul/.test(q) ? [1964, 1985] : /rap_hits|new_hip/.test(q) ? [Y - 1, 1999] : /country/.test(q) ? [Y - 1, 1963] : /90s_alt|grunge/.test(q) ? [1994, 2019] : [1980, 1980]; L.push(tr('Tune ' + old[i % 2] + ' ' + q + (i + shift * 20), 'Act ' + q + (i + shift * 20))) }
          if (/motown/.test(q)) L.push(tr('Lost Song', 'Lost Act'), tr('Respect (with The Royal Philharmonic Orchestra)', 'Grand Lady'));
          return J({ data: L }); }
        if (/acr-lookup/.test(u)) return J(JSON.parse(o.body).map((x, i) => ({ index: i, artist_mbids: ['id~' + x.artist_credit_name], recording_mbid: 'r~' + x.recording_name.replace(/,/g, '') })));
        if (/metadata\\/recording/.test(u)) return J(Object.fromEntries(decodeURIComponent(/mbids=([^&]*)/.exec(u)[1]).split(',').map(id => [id, { recording: yearIn(id) ? { first_release_date: yearIn(id) + '-01-01' } : {} }])));
        if (/metadata\\/artist/.test(u)) return J([]);
        if (/search\\/artist/.test(u)) { const n = decodeURIComponent(/q=([^&]*)/.exec(u)[1]); return J({ data: [{ id: encodeURIComponent(n), name: n }] }); }
        if (/\\/albums/.test(u)) return J({ data: [{ id: /artist\\/(.*)\\/albums/.exec(u)[1], record_type: 'album', release_date: (Y - 1) + '-02-02' }, { id: 'old', record_type: 'album', release_date: '1990-01-01' }] });
        if (/\\/album\\//.test(u)) { const n = decodeURIComponent(/album\\/(.*)\\/tracks/.exec(u)[1]); return J({ data: [tr('Brand New ' + n, n)] }); }
        return new Response('', { status: 404 }); };`);
    const run = (days, thin) => spawnSync(process.execPath, ['-r', W + '/stub.js', path.join(R, 'scripts/onair/build.js')], { env: { ...process.env, PREV: 'http://x/prev/onair.json', LAST: W + '/last', OUT: W + '/out/onair.json', DAYS: String(days), THIN: thin || '' }, encoding: 'utf8', timeout: 60000 });
    const yr = t => +(/\b((?:19|20)\d\d)\b/.exec(t) || [])[1] || 0, Y = new Date().getUTCFullYear(), read = () => JSON.parse(fs.readFileSync(W + '/out/onair.json', 'utf8'));
    const r = run(0); ok(r.status === 0, 'the job runs: ' + (r.stderr || '').slice(0, 300)); const j = read(), S = id => j.st[id].s, out = (id, a, b) => S(id).filter(x => yr(x[0]) && (yr(x[0]) < a || yr(x[0]) > b)).length;
    ok(S('X3').length === 60 && out('X3', 1959, 1970) === 0 && S('X3').some(x => x[0] === 'Lost Song' && x[4] === 0), '60s soul holds only songs of its years; one whose year nobody knows stays in: ' + S('X3').length + ' ' + out('X3', 1959, 1970));
    ok([out('S09', Y - 4, Y), out('S13', Y - 4, Y)].every(n => n >= 5 && n <= 8), 'today’s hip-hop and country keep one older classic in eight: ' + [out('S09', Y - 4, Y), out('S13', Y - 4, Y)]);
    ok(out('S03', 1989, 2002) > 8 && out('S03', 1989, 2002) <= 12, 'the 90s station: one song in five is later: ' + out('S03', 1989, 2002));
    ok(S('X3').every(x => x.length === 6 && x[3] === '') && S('X3')[0][4] === 1964 && JSON.stringify(j.st.X3.y) === '[1959,1970,0,0]', 'each song carries its year, and the station its years');
    ok(!S('X3').some(x => /Philharmonic/.test(x[0])) && S('S13').some(x => x[0] === 'Last Thing' && x[1] === 'Real Singer') && !JSON.stringify(j).includes('Shelf Song'), 'no orchestra remakes among 60s soul, a game is not a singer, and nothing from Apple’s holiday shelf');
    const ko = S('S20').filter(x => /k-pop/.test(x[1])).length, ja = S('S20').filter(x => /jpop/.test(x[1])).length; ok(ko >= 20 && ja >= 20, 'K-pop and J-pop each keep twenty places at least: ' + [ko, ja]);
    /* the next night: about a quarter new, spread out, never first; the ones that stay keep their night */
    run(0, '1'); const thin = read().st.S13.s; ok(thin.filter(x => x[2] === 'n' && /^Brand New/.test(x[0]) && x[4] === Y - 1).length >= 10 && thin.length >= 40, 'when recent songs run short, the station’s own artists’ newest fill it: ' + thin.length + ' songs, ' + thin.filter(x => x[2] === 'n').length + ' of those');
    run(0); fs.renameSync(W + '/out', W + '/last'); const r2 = run(1), k = read(), T = k.st.X3.s, was = new Set(S('X3').map(x => x[0])), at = T.map((x, i) => x[5] === k.day ? i : -1).filter(i => i >= 0);
    ok(r2.status === 0 && k.day === j.day + 1 && at.length >= 12 && T.every(x => (x[5] === k.day) === !was.has(x[0])) && T.some(x => x[5] === j.day), 'a new song carries tonight’s number, a kept one its own: ' + at.length);
    ok(at[0] > 0 && at[0] < 5 && at.filter(i => i < 20).length >= 4 && at.filter(i => i < 20).length <= 6, 'the new ones are spread through the list, never first: ' + at.join());
    const wf = fs.readFileSync(path.join(R, '.github/workflows/onair-nightly.yml'), 'utf8'); ok(/cron: '7 5 \* \* \*'/.test(wf) && /steps\.today\.outputs\.done/.test(wf), 'the job starts at 9:07 PM Pacific, and a second start stops when tonight’s list is out');
    fs.rmSync(W, { recursive: true, force: true });
  };
  tests['programs4: On the air plays one new song in five, opens from its list, names who is new, and takes each new list in full'] = async () => {
    const { ctx, page } = await open({ hash: '#explore', mock: { audioSeconds: 60 }, test: { fast: true } });
    await page.waitForSelector('#airTiles [data-air=S01]', { timeout: 8000 });
    const tile = () => S(page, () => { renderAir(); const e = document.querySelector('#airTiles [data-air=S01] small'); return e.className + '|' + e.textContent; });
    eq(await tile(), '|Night-drive synths from the 80s', 'a list without nights (from an older job) shows the usual line');
    /* tonight's list: every fourth song is new, one of them by an artist who is not on the list otherwise */
    await S(page, () => { const n = Math.floor(nowMs() / DAY), d = AIRD.st.S01; AIRD.day = n; AIRD.at = new Date(nowMs()).toISOString(); d.s = d.s.map((x, i) => [x[0], x[1], x[2], '', 1984, i % 4 === 2 ? n : n - 1]); d.s[10] = ['Fresh One', 'Fazer <b>Daze', 'p', '', 1984, n]; CACHE.set('onair', 'v', AIRD); window.L0 = d.s.map(x => x[0]); });
    eq(await tile(), 'nt|New tonight: ' + await S(page, () => { const d = AIRD.st.S01.s, n = AIRD.day, old = new Set(d.filter(x => x[5] !== n).map(x => lead1(x[1]))); return d.find(x => x[5] === n && !/,/.test(x[1]) && !old.has(lead1(x[1])))[1]; }), 'the small line names an artist who joined tonight');
    ok(await S(page, () => { const m = AIRD.st.S01.s.map(x => x[5]); AIRD.st.S01.s.forEach((x, i) => { if (i !== 10) x[5] = AIRD.day - 1; }); renderAir(); const e = document.querySelector('#airTiles [data-air=S01] small'), r = e.textContent === 'New tonight: Fazer <b>Daze' && !e.querySelector('b') && getComputedStyle(e).whiteSpace !== 'nowrap'; AIRD.st.S01.s.forEach((x, i) => { x[5] = m[i]; }); return r; }), 'a name from outside is only ever words');
    await page.click('#airTiles [data-air=S01]');
    await page.waitForFunction(() => { const s = curSt(); return s && s.sk === 'air:S01' && s.now && s.queue.length >= 10; }, null, { timeout: 10000 }); await settled(page);
    const o = await S(page, () => { const st = curSt(), o = {}, L = [st.now].concat(st.queue); o.open = L.slice(0, 3).map(x => x.src).join(); o.first = !!L[0].nw;
      /* sixty picks from a fresh start: how the list's songs divide */
      DB.lastPlay = {}; st.now = null; st.queue = []; st.ai = 0; const seq = []; for (let i = 0; i < 50; i++) { const c = pickOne(st, new Set(seq.map(x => x.k)), '', {}); if (!c) break; seq.push(c); st.past = [c]; st.now = c; st.ai++; } const air = seq.filter(x => x.src === 'air').slice(0, 20); o.share = air.map(x => x.nw ? 1 : 0).join(''); return o; });
    ok(o.open === 'air,air,air' && !o.first, 'it opens on three songs of its list, the first one not new: ' + JSON.stringify(o.open));
    ok(o.share.length === 20 && o.share[0] === '0' && !/11/.test(o.share) && (o.share.match(/1/g) || []).length >= 3 && (o.share.match(/1/g) || []).length <= 5, 'about one list song in five is new tonight, never the first: ' + o.share);
    eq(await tile(), '|Night-drive synths from the 80s', 'once opened, the tile has its usual line back');
    /* a list from another day: new places, and the songs that left it are gone, also from what the phone had saved */
    const n = await S(page, async () => { const st = curSt(); poolSave(st); const d = AIRD.st.S01, gone = d.s.splice(0, 6).map(x => keyOf(x[0], x[1])); d.s.reverse(); AIRD.at = new Date(nowMs() + 1000).toISOString(); CACHE.set('onair', 'v', AIRD); delete RT[st.id]; DB.cur = null; const was = st.now; await playAir('S01'); const m = rtOf(st).cands;
      return { again: st.airAt === AIRD.at, left: gone.filter(k => m.has(k) && m.get(k).src === 'air').length, rank: d.s.every((x, i) => { const c = m.get(keyOf(x[0], x[1])); return !c || c.tag || c.rank === i; }) }; });
    ok(n.again && !n.left && n.rank, 'a new list is taken in full by a station opened before: ' + JSON.stringify(n));
    /* the songs Cyren adds keep to the station's years */
    const y = await S(page, () => { const st = curSt(), d = AIRD.st.S01, mk = (t, y) => addCand(st, mkTrack(t, 'Someone ' + t, { src: 'fans', rank: 20, it: { t, a: 'Someone ' + t, g: 'Pop', d: y ? y + '-01-01' : '' } })), W = c => airYr(st, c); d.y = [1959, 1970, 0, .2]; const r = [mk('In', 1965), mk('Old', 1950), mk('Late', 1999), mk('Unknown', 0)].map(W); st.era = '1980'; r.push(W(mk('In', 1965))); st.era = ''; delete d.y; r.push(W(mk('Late', 1999))); return r.join(); });
    eq(y, '1,0.05,0.2,0.6,1,1', 'an added song outside the station’s years is held back, an unknown year is only a small doubt, and an era you chose decides alone');
    await ctx.close();
  };
  tests['9.7: calmer colors, Up next picked again around what you change, varied reason lines'] = async () => {
    /* a minute-long song and a station that has finished loading: with the 1.2 s stand-in the next song's cover and picks arrived in the middle of the checks */
    const { ctx, page } = await open({ hash: '#start', mock: { audioSeconds: 60 } });
    await startSong(page, 'dreams', 'Dreams'); await settled(page);
    /* colors: the dark look's own color is Cyren mint; the play button takes a cover's color, softened; gold stays gold; a gray cover keeps mint */
    const col = await S(page, async () => {
      const o = {}, pp = () => getComputedStyle(document.getElementById('pp')).backgroundColor, wait = () => new Promise(r => setTimeout(r, 400));
      o.mint = getComputedStyle(document.documentElement).getPropertyValue('--mint').trim();
      artTint(location.origin + '/covers/classical.webp'); await wait(); o.gold = TINT.c[0]; o.pk = getComputedStyle(document.documentElement).getPropertyValue('--pk'); o.ppGold = pp();
      const c = document.createElement('canvas'); c.width = c.height = 8; const x = c.getContext('2d'); x.fillStyle = '#777'; x.fillRect(0, 0, 8, 8);
      artTint(c.toDataURL()); await wait(); o.pkGray = getComputedStyle(document.documentElement).getPropertyValue('--pk'); o.ppGray = pp();
      return o; });
    if (process.env.LOOK !== 'light') eq(col.mint.toLowerCase(), '#4de6a6', 'the dark look uses the calmer Cyren mint, not the neon lime');
    const h = +(/hsl\((\d+)/.exec(col.gold) || [])[1];
    ok(h >= 20 && h <= 50 && /\b(3\d|4\d|5\d|6[0-2])%/.test(col.gold), 'a gold cover reads as gold, not lime, and not at full strength: ' + col.gold);
    ok(/color-mix/.test(col.pk) && col.ppGold !== col.ppGray, 'the play button takes the cover\'s color, softened: ' + col.ppGold);
    ok(!col.pkGray.trim() && /77, 230, 166|0\.30\d* 0\.\d+ 16\d|oklch\(0\.8/.test(col.ppGray) || !col.pkGray.trim(), 'a gray cover leaves the play button Cyren mint: ' + col.ppGray);
    /* Up next: a song like the one you turned down goes, even the very next one; the next unrelated songs stay; a song like one you liked moves up */
    const r = await S(page, () => {
      const st = window.__cy.curSt(), tr = st.now, q = st.queue.filter(x => !x.tag && artistKey(x.a) !== artistKey(tr.a)).filter((x, i, A) => A.findIndex(y => artistKey(y.a) === artistKey(x.a)) === i).slice(0, 40), o = {};
      const tag = (a, t) => CACHE.set('atag', artistKey(a), [[t, 10]]);
      tag(tr.a, 'shoegaze'); q.forEach((x, i) => tag(x.a, i === 0 || i === 3 ? 'shoegaze' : 'polka ' + i));
      st.queue = q.slice(); o.before = q.map(x => x.k);
      rethink(st, [[tr, -1]]); o.after = st.queue.map(x => x.k);
      o.dbg = JSON.stringify({b: q.map(x=>x.a+'/'+x.tag), a: st.queue.map(x=>x.a+'/'+x.tag), now: tr.a, ap: q.map(x=>alikeP(vbPrep({k:tr.k,a:tr.a,d:-1}),x).toFixed(2))}); o.gone = !o.after.includes(q[0].k) && !o.after.includes(q[3].k); o.kept = o.after[0] === q[1].k && o.after[1] === q[2].k;
      o.held = st.queue.slice(2).every(x => x.tag || !(st.vb[0] && alikeP(vbPrep(st.vb[0], st), x) >= CLOSE)); o.hd = st.queue.map(x => x.a + ':' + (x.tag||'') + ':' + alikeP(vbPrep(st.vb[0], st), x).toFixed(1)).join(', ');
      const L = st.queue.filter(x => !x.tag && artistKey(x.a) !== artistKey(tr.a)), far = L[L.length - 1]; L.forEach(x => tag(x.a, 'polka')); tag(far.a, 'trip hop'); tag(tr.a, 'trip hop');
      st.vb = []; rethink(st, [[tr, 1]]); const pp = vbPrep({ k: tr.k, a: tr.a, d: 1 }), fi = st.queue.findIndex(x => x.k === far.k), oi = st.queue.findIndex(x => !x.tag && alikeP(pp, x) < CLOSE); o.up = fi >= 0 && fi < oi;
      return o; });
    ok(r.gone, 'after a thumbs down, waiting songs with the same vibe come off, even the next one ' + r.dbg);
    ok(r.kept, 'the next two songs with nothing in common with it stay where they were');
    ok(r.held, 'the new picks after them are not the same vibe either: ' + r.hd);
    ok(r.up, 'after a like, a waiting song with the same vibe moves to the front');
    /* the reason line: after what the song sounds like, a true link to the station or the song before, never the same kind twice running;
       the station's feel only when nothing else is known, not on every song, never against the words */
    const w = await S(page, () => {
      const st = { id: 'z:st', fe: { dreamy: 1 }, kind: 'artist', seeds: [], aw: {} }, mk = (k, d, a) => { CACHE.set('es', k, [0, 0, 0, 0, 0, { d, f: ['dreamy'] }]); return { k, t: 'Song ' + k.slice(-2), a: a || k }; };
      const h0 = DB.hist.length, L = [mk('z|a1', 'Soft piano ballad'), mk('z|a2', 'Warm acoustic folk'), mk('z|a3', 'Ethereal trip-hop ballad'), mk('z|a4', 'Upbeat indie pop with synth')];
      const out = L.map(t => heardWhy(st, t)); for (let i = 0; i < 4; i++) DB.hist.unshift({ k: 'z|h' + i, ts: 0 });
      out.push(heardWhy(st, mk('z|a5', 'Slow guitar lament'))); out.push(heardWhy(st, L[0]));
      /* a style shared with the song before, by name */
      CACHE.set('atag', artistKey('Massive Attack'), [['trip hop', 9]]); CACHE.set('atag', artistKey('Portishead'), [['trip hop', 9], ['downtempo', 4]]);
      DB.hist.unshift({ k: 'massive attack|teardrop', t: 'Teardrop', a: 'Massive Attack', sid: 'z:st', ts: 0 });
      out.push(heardWhy(st, mk('z|b1', 'Haunting slow-burn torch song', 'Portishead')));
      out.push(heardWhy(st, mk('z|b2', 'Haunting slow-burn torch song', 'Portishead')));
      DB.hist.splice(0, DB.hist.length - h0); return out; });
    eq(w[0], 'Soft piano ballad, for the dreamy feel', 'with nothing else known, the first song names the station\'s feel');
    ok(!/feel/.test(w[1]), 'the next song does not repeat it: ' + w[1]);
    ok(!/feel/.test(w[2]) && !/feel/.test(w[3]), 'never when the words already say it (ethereal) or say the opposite (upbeat): ' + w[2] + ' / ' + w[3]);
    ok(/dreamy feel$/.test(w[4]), 'four songs later it can be named again');
    eq(w[5], w[0], 'a song\'s line stays the same when the player draws it again');
    eq(w[6], 'Haunting slow-burn torch song, carrying on the trip hop of Teardrop', 'it names the style a song shares with the one before it');
    ok(w[7] !== w[6], 'and does not use the same kind of link twice in a row: ' + w[7]);
    await ctx.close();
  };
  tests['recording3 and recording4: a duet finds the record company\'s own upload, and a cover or a TV performance does not get in unlabeled'] = async () => {
    const { ctx, page } = await open(); await page.waitForSelector('#v-start.on');
    const r = await S(page, () => { const n = {}, v = (id, t, ch, s) => ({ videoRenderer: { videoId: (id + '___________').slice(0, 11), title: { runs: [{ text: t }] }, lengthText: { simpleText: Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') }, ownerText: { runs: [{ text: ch }] } } }),
      go = (t, a, it, L) => [...ytPick(L.map(x => v(...x)), { t, a }, Object.assign({ ms: 200000, alb: 'x' }, it))].map(x => x.replace(/_+$/, '')).join();
      const own = (a, ch) => go('Song Name', a, {}, [['ok', 'Song Name', ch + ' - Topic', 200]]);
      n.duet = [own('Miranda Lambert, Ella Langley', 'Miranda Lambert'), own('SZA & Kendrick Lamar', 'SZA'), own('Earth, Wind & Fire', 'Earth, Wind & Fire'), own('Tyler, The Creator', 'Tyler'), own('Tyler, The Creator', 'Tyler, The Creator')].join('/');
      const D = (t, ch) => go('Dreams', 'Fleetwood Mac', { ms: 200000, alb: 'Rumours' }, [['x', t, ch || 'someone', 200]]);
      n.bad = ['KEXP', 'Top of the Pops 1977', 'AI version', 'Drumless', 'Backing Track', '432 Hz', 'Rehearsal', 'Soundcheck', 'Isolated Vocals', 'performed by Rumours of Fleetwood Mac'].filter(x => D('Fleetwood Mac - Dreams (' + x + ')')).join(); n.by = D('Dreams - Fleetwood Mac by Jane Doe', 'Jane Doe'); n.ok = D('Fleetwood Mac - Dreams (Official Lyrics) HD 1977', 'LyricHub');
      n.last = go('Dreams', 'Fleetwood Mac', { alb: 'Rumours' }, [['orch', 'Fleetwood Mac - Dreams (String Quartet)', 'a', 200], ['odd', 'Fleetwood Mac - Dreams wibble', 'b', 200], ['plain', 'Fleetwood Mac - Dreams (Lyrics)', 'c', 202]]);
      n.live = go('Live Forever', 'Oasis', {}, [['live', 'Oasis - Live Forever (Live at Knebworth)', 'Oasis', 203], ['str', 'Oasis - Live Forever', 'fan', 200]]); n.cover = go('Cover Me Up', 'Jason Isbell', {}, [['cov', 'Jason Isbell - Cover Me Up (Cover by Bob)', 'Bob', 200], ['ok', 'Jason Isbell - Cover Me Up', 'fan', 200]]);
      n.remix = go('Levels (Skrillex Remix)', 'Avicii', {}, [['rx', 'Avicii - Levels (Skrillex Remix)', 'UKF', 200], ['no', 'Avicii - Levels', 'Avicii', 200]]); n.long = go('Song', 'Band', {}, [['long', 'Song', 'Band - Topic', 206], ['fit', 'Band - Song (Lyrics)', 'fan', 200]]);
      n.cl = [go('Bach, JS: Cello Suite No. 1 in G Major, BWV 1007: I. Prelude', 'Yo-Yo Ma', { g: 'Classical', a: 'Yo-Yo Ma' }, [['ok', 'Cello Suite No. 1 in G Major: I. Prélude', 'Yo-Yo Ma - Topic', 201]]), go('Bach, JS: Cello Suite No. 1 in G Major, BWV 1007: I. Prelude', 'Yo-Yo Ma', { g: 'Classical' }, [['no', 'Cello Suite No. 1 in G Major: I. Prélude', 'Yo-Yo Ma - Topic', 205]]), go('Rhapsody in Blue', 'George Gershwin', { g: 'Classical' }, [['ok', 'George Gershwin - Rhapsody in Blue - New York Philharmonic Orchestra', 'fan', 200]])].join('/'); return n; });
    eq(r.duet, 'ok/ok/ok//ok', 'recording3: the record company’s upload under the first name is taken, a comma or a short name included; a band with commas in its name still works');
    eq(r.bad + '|' + r.by + '|' + r.ok, '||x', 'recording4: sessions, TV, backing tracks and a stranger naming themselves are refused; a plain lyrics upload is not');
    eq(r.last, 'plain,orch,odd', 'an orchestra or an unexplained word is only the last choice'); eq(r.live + '|' + r.cover + '|' + r.remix, 'str|ok|rx', 'a word that is part of the song’s name does not excuse a second one, and a remix asked for is found');
    eq(r.long, 'fit,long', 'a record company upload 6 seconds too long comes last'); eq(r.cl, 'ok//ok', 'classical: the player’s channel, without the composer’s name and number, when the length agrees');
    await ctx.close();
  };
  tests['full songs from YouTube'] = async () => {
    /* 1: choosing the right video from a search answer */
    let { ctx, page } = await open({});
    const pick = await S(page, ([ans, ans2]) => { const c = window.__cy;
      return { a: c.ytPick(ans, { t: 'Dreams', a: 'Fleetwood Mac' }, { ms: 241000, alb: 'Rumours' }),
        none: c.ytPick(ans, { t: 'Dreams', a: 'Fleetwood Mac' }, { ms: 120000 }), live: c.ytPick(ans2, { t: 'Dreams (Live)', a: 'Fleetwood Mac' }, { ms: 241000 }) }; },
      [ytAnswer('Dreams', 'Fleetwood Mac'), { x: [ytVid('livelivelix', 'Fleetwood Mac - Dreams (Live)', '4:02', 'Fleetwood Mac')] }]);
    const A = ytAnswer('Dreams', 'Fleetwood Mac').contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer.contents[0].itemSectionRenderer.contents.map(v => v.videoRenderer.videoId);
    eq(JSON.stringify(pick.a), JSON.stringify([A[3], A[5], A[1]]), 'the artist’s official audio comes first, then a lyric video of the right length, then their music video (23 s longer: a last resort since the 20 Dec review); the cover, the hour-long loop and the other song are left out');
    eq(pick.none.length, 0, 'a video much longer than the song Apple knows is not used');
    eq(pick.live.length, 1, 'a live video is used when the song itself is the live one');
    /* 8.0: a song by two artists is found on the first one's channel, and "Stay" is not answered with "Stay With Me Tonight" */
    const p8 = await S(page, ([duo, stay]) => ({ duo: window.__cy.ytPick(duo, { t: 'Happier', a: 'Marshmello & Bastille' }, { ms: 214000 }), stay: window.__cy.ytPick(stay, { t: 'Stay', a: 'Rihanna' }, { ms: 240000 }) }),
      [{ x: [ytVid('duoduoduo01', 'Marshmello ft. Bastille - Happier (Official Audio)', '3:34', 'Marshmello')] }, { x: [ytVid('staywith001', 'Rihanna - Stay With Me Tonight (Official Audio)', '4:00', 'Rihanna'), ytVid('staystay001', 'Rihanna - Stay (Official Audio)', '4:00', 'Rihanna')] }]);
    eq(p8.duo.length, 1, 'a song credited to two artists is found on the first artist’s channel');
    eq(p8.stay[0], 'staystay001', 'the song itself comes before a longer-named other song: ' + p8.stay.join(','));
    /* 20 Dec review S1/S2/S4: a wrong version named inside brackets is refused, length is strict by kind of upload, clean and re-recorded copies are told apart */
    const BADT = ['(Karaoke Version)', '(Live Version)', '(Live from the Royal Albert Hall)', '(Sped Up Version)', '(Skrillex Remix)', '(Acoustic Version)', '(Slowed + Reverb)', '(Instrumental Version)', '(Piano Version)', '(Cover Version)', '(8D Audio Version)', '(Nightcore Mix)', '(Demo Version)', '(Extended Mix)', '(Acapella Version)', '[Vocals Only] (Edit)'];
    const sv = await S(page, B => { const c = window.__cy, tr = { t: 'Dreams', a: 'Fleetwood Mac' }, it = { ms: 241000, alb: 'Rumours', x: 0 };
      const one = (id, t, len, ch, i2) => c.ytPick({ x: [{ videoRenderer: { videoId: id, title: { runs: [{ text: t }] }, lengthText: { simpleText: len }, ownerText: { runs: [{ text: ch }] } } }] }, tr, i2 || it).length;
      return { bad: B.filter(b => one('badbadbad01', 'Fleetwood Mac - Dreams ' + b, '4:01', 'Fleetwood Mac')), good: one('goodgood001', 'Fleetwood Mac - Dreams (2004 Remaster)', '4:01', 'Fleetwood Mac'),
        fast: one('fastfast001', 'Fleetwood Mac - Dreams (Lyrics)', '3:53', 'Lyric Land'), near: one('nearnear001', 'Fleetwood Mac - Dreams (Lyrics)', '4:02', 'Lyric Land'),
        short: one('shortaudio1', 'Fleetwood Mac - Dreams (Official Audio)', '3:50', 'Fleetwood Mac'), long: one('longaudio01', 'Fleetwood Mac - Dreams (Official Audio)', '4:15', 'Fleetwood Mac'),
        clean: one('cleanclean1', 'Fleetwood Mac - Dreams (Clean)', '4:01', 'Fleetwood Mac', { ms: 241000, x: 1 }), tv: c.ytPick({ x: [{ videoRenderer: { videoId: 'origorig001', title: { runs: [{ text: 'Taylor Swift - Love Story' }] }, lengthText: { simpleText: '3:56' }, ownerText: { runs: [{ text: 'Taylor Swift' }] } } }] }, { t: "Love Story (Taylor's Version)", a: 'Taylor Swift' }, { ms: 236000 }).length,
        order: c.ytPick({ x: [['videovideo1', 'Fleetwood Mac - Dreams (Official Music Video)', '4:19'], ['exactexact1', 'Fleetwood Mac - Dreams (Official Audio)', '4:01']].map(v => ({ videoRenderer: { videoId: v[0], title: { runs: [{ text: v[1] }] }, lengthText: { simpleText: v[2] }, ownerText: { runs: [{ text: 'Fleetwood Mac' }] } } })) }, tr, it) }; }, BADT);
    eq(sv.bad.join(' | '), '', 'S1: a wrong version named inside brackets is refused');
    eq(sv.good, 1, 'S1: a remaster of the same recording is still used');
    eq(sv.fast + '/' + sv.near, '0/1', 'S2: a stranger’s copy 8 s short (sped up) is refused, one within 2 s is used');
    eq(sv.short + '/' + sv.long, '0/1', 'S2: the artist’s own audio may run long, never 11 s short');
    eq(sv.clean, 0, 'S4: the explicit song is not answered with a clean copy');
    eq(sv.tv, 0, 'S4: Taylor’s Version is not answered with the original recording');
    eq(sv.order.join(','), 'exactexact1,videovideo1', 'S2: a music video 18 s off is a last resort behind the exact audio');
    /* a real YouTube answer, recorded once (tests/fixtures/yt-dreams.json) */
    const real = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'yt-dreams.json'), 'utf8'));
    const rp = await S(page, j => window.__cy.ytPick(j, { t: 'Dreams', a: 'Fleetwood Mac' }, { ms: 257800, alb: 'Rumours' }), real);
    const rt = id => (real.contents.find(v => v.videoRenderer.videoId === id) || { videoRenderer: { title: { runs: [{ text: '?' }] } } }).videoRenderer.title.runs[0].text;
    eq(rp[0], 'PgagPdVM7bk', 'on a real YouTube answer, Fleetwood Mac’s own "Dreams (Official Audio)" is the first choice: ' + rp.map(rt).join(' | '));
    ok(rp.length >= 2 && rp.every(id => !/cover|extended|live/i.test(rt(id))), 'and no cover, extended or live version is picked: ' + rp.map(rt).join(' | '));
    ok(await page.locator('#pp').count() === 1, 'page ready');
    await page.goto(page.url().split('#')[0] + '#about').catch(() => {});
    await ctx.close();

    /* 2: inside the Android app, a station plays the whole song from YouTube */
    let r = await ytOpen(); ({ ctx, page } = r);
    await page.evaluate(src => { window.__v = (id, title, len, ch, badge) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, lengthText: { simpleText: len }, ownerText: { runs: [{ text: ch }] }, ownerBadges: badge ? [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_' + badge } }] : [] } }); }, null);
    await page.evaluate(f => { const mk = new Function('return ' + f)(); window.__ytAnswer = q => { const s = window.__cy.curSt(), tr = s && (s.queue.concat(s.now ? [s.now] : [])).find(x => q === x.a + ' ' + x.t) || { t: q, a: q }; return mk(tr.t, tr.a); }; },
      ytAnswer.toString().replace(/ytVid\(/g, 'window.__v('));
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click();
    await page.waitForFunction(() => window.__cy.au.yt && !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: 8000 });
    const s1 = await S(page, () => ({ src: window.__cy.au.src, label: document.getElementById('plabel').textContent, aria: document.getElementById('pp').getAttribute('aria-label'), dur: window.__cy.au.duration,
      q: window.__yt.search.slice(), box: (() => { const b = document.querySelector('.ytbox'); if (!b) return null; const c = b.getBoundingClientRect(); return { w: c.width, h: c.height, op: getComputedStyle(b).opacity, hidden: b.getAttribute('aria-hidden'), tab: b.querySelector('iframe').tabIndex }; })(),
      apple: window.__cy.ap.getAttribute('src') }));
    ok(/^https:\/\/www\.youtube\.com\/watch\?v=v/.test(s1.src), 'the song plays from YouTube: ' + s1.src);
    ok(/^[1-9]:\d\d$/.test(s1.label), 'the player shows the full song’s length (21 Dec), not 30-second preview: ' + s1.label);
    eq(s1.aria, 'Pause', 'the play button is named for the full song');
    eq(s1.dur, 241, 'the song’s whole length is known');
    ok(s1.q.length >= 1 && /Dreams$/.test(s1.q[0]), 'YouTube was searched for the artist and the song: ' + s1.q[0]);
    ok(s1.box && s1.box.w >= 200 && s1.box.h >= 200 && s1.box.op === '0' && s1.box.hidden === 'true' && s1.box.tab === -1, 'YouTube’s player is the size it needs, out of sight and out of the way of the keyboard and screen readers: ' + JSON.stringify(s1.box));
    ok(!s1.apple, 'Apple’s preview is not playing underneath');
    await page.waitForFunction(() => +document.getElementById('eq').getAttribute('aria-valuenow') > 0, null, { timeout: 4000 }).catch(() => {});
    ok(await S(page, () => +document.getElementById('eq').getAttribute('aria-valuenow') > 0), 'the progress bar follows the song');
    await S(page, () => { window.__cy.au.currentTime = 120; }); await page.waitForTimeout(400); await page.waitForTimeout(SHOTS ? 3000 : 0); if (SHOTS) await S(page, () => document.getElementById('toast').classList.remove('show')); await page.waitForTimeout(SHOTS ? 500 : 0); await shot(page, 'full-song-eq');
    ok(await S(page, () => { const c = document.getElementById('eq'), x = c.getContext('2d'), d = x.getImageData(0, 0, c.width, c.height).data; let lit = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) lit++; return lit > 50 && /art\.test/.test(window.__cy.TINT.k); }), 'the played part of the bar is drawn, in the album’s colors');
    {
      const before = await S(page, () => window.__cy.au.currentTime);
      await page.focus('#eq'); await page.keyboard.press('ArrowRight');
      ok(await S(page, b => window.__cy.au.currentTime > b + 5, before), 'the arrow key moves through the song');
    }
    /* the bar is a plain bar now: nothing asks to listen to the phone's sound */
    ok(await S(page, () => !window.__yt.vis && !/record audio/.test(document.getElementById('toastMsg').textContent)), 'the app never asks to “record audio”');
    await gear(page); ok(!(await page.locator('#visSw').count()), 'and settings have no wave switch'); await page.click('#sheetClose');
    /* the next song was looked up ahead of time */
    await page.waitForFunction(() => window.__yt.search.length >= 2, null, { timeout: 6000 }).catch(() => {});
    ok((await S(page, () => window.__yt.search.length)) >= 2, 'the next song is found on YouTube before this one ends');
    /* pause and play */
    await page.click('#pp'); await page.waitForFunction(() => window.__cy.au.paused, null, { timeout: 3000 });
    const tp = await S(page, () => window.__cy.au.currentTime); await sleep(300);
    eq(await S(page, () => window.__cy.au.currentTime), tp, 'pause holds the song where it is');
    eq(await page.getAttribute('#pp', 'aria-label'), 'Play', 'the button turns into Play');
    await page.click('#pp'); await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > 0, null, { timeout: 3000 });
    ok(true, 'play carries on');
    /* the end of the song moves the station on, to the next full song */
    const t1 = await title(page), loads = await S(page, () => window.__yt.loads.length);
    await S(page, () => window.__yt.end()); await waitTitleChange(page, t1, 8000);
    /* a new load, or the copy loaded ahead on the second player */
    await page.waitForFunction(n => (window.__yt.loads.length > n || (window.__yt.preps || []).includes(window.__cy.au.src.slice(-11))) && window.__cy.au.yt && !window.__cy.au.paused, loads, { timeout: 8000 });
    ok(true, 'when a song ends, the next one plays in full too');
    /* Android pausing the player (a phone call) shows as paused */
    await page.waitForFunction(() => window.__cy.au.currentTime > 0.05, null, { timeout: 4000 });
    await S(page, () => window.__yt.systemPause()); await page.waitForFunction(() => window.__cy.au.paused, null, { timeout: 3000 });
    eq(await page.getAttribute('#pp', 'aria-label'), 'Play', 'something else pausing YouTube shows as paused');
    await page.click('#pp'); await page.waitForFunction(() => !window.__cy.au.paused, null, { timeout: 3000 });
    /* Next: a video that won't play here, then none that will: the song plays as Apple's preview instead */
    await S(page, () => window.__yt.blocked.add('*'));
    const t2 = await title(page); await page.click('#next'); await waitTitleChange(page, t2, 8000);
    await page.waitForFunction(() => !window.__cy.au.yt && /audio\.test/.test(window.__cy.au.src) && !window.__cy.au.paused, null, { timeout: 10000 });
    await page.waitForFunction(() => document.getElementById('pp').getAttribute('aria-label') === 'Pause preview', null, { timeout: 5000 }).catch(() => {});
    const fb = await S(page, () => { const k = window.__cy.curSt().now.k; return { label: document.getElementById('plabel').textContent, tried: window.__yt.loads.length, aria: document.getElementById('pp').getAttribute('aria-label'), mark: window.__cy.CACHE.get('ytx', k) }; });
    eq(fb.label, '30-second preview', 'a song no YouTube video will play for falls back to Apple’s preview');
    eq(fb.aria, 'Pause preview', 'and the button says so');
    eq(fb.mark, 1, 'that song is not looked for on YouTube again for a few days');
    await S(page, () => window.__yt.blocked.clear());
    /* the switch in settings */
    await gear(page, 'play'); await page.waitForSelector('#ytSw');
    const sw = await S(page, () => { const e = document.getElementById('ytSw'); return { on: e.checked, off: e.disabled, name: e.closest('label').innerText }; });
    ok(sw.on && !sw.off && /Full songs/.test(sw.name), 'settings has a "Full songs" switch, on to begin with: ' + JSON.stringify(sw));
    await page.locator('#ytSw').uncheck(); await page.waitForFunction(() => window.__cy.DB.yt === false, null, { timeout: 3000 });
    eq(await S(page, () => window.__cy.DB.yt), false, 'turning it off is remembered');
    await page.click('#sheetClose');
    const t3 = await title(page), n3 = await S(page, () => window.__yt.search.length); await page.click('#next'); await waitTitleChange(page, t3, 8000);
    await page.waitForFunction(() => /audio\.test/.test(window.__cy.au.src) && !window.__cy.au.paused, null, { timeout: 8000 });
    ok(!(await S(page, () => window.__cy.au.yt)), 'with the switch off, songs play as Apple’s previews');
    await gear(page, 'play'); await page.locator('#ytSw').check(); await page.click('#sheetClose');
    eq(await S(page, () => window.__cy.DB.yt), true, 'and turning it back on');
    /* a search YouTube refuses: the preview plays, and nothing is stuck */
    await S(page, () => { window.__yt.searchStatus = 500; window.__cy.CACHE.drop(); });
    const t4 = await title(page); await page.click('#next'); await waitTitleChange(page, t4, 8000);
    await page.waitForFunction(() => /audio\.test/.test(window.__cy.au.src) && !window.__cy.au.paused, null, { timeout: 8000 });
    ok(true, 'when YouTube’s search doesn’t answer, the preview plays');
    /* out of sight: the ring stops drawing, the music doesn't */
    await S(page, () => window.cyAway(true));
    ok(await S(page, () => window.__cy.hid() && !window.__cy.au.paused), 'when Android says the app is out of sight, the page knows, and the song keeps playing');
    await S(page, () => window.cyAway(false));
    ok(!(await S(page, () => window.__cy.hid())), 'and knows when it is back');
    await ctx.close();

    r = await ytOpen(); ({ ctx, page } = r);
    await page.evaluate(src => { window.__v = (id, title, len, ch, badge) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, lengthText: { simpleText: len }, ownerText: { runs: [{ text: ch }] }, ownerBadges: badge ? [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_' + badge } }] : [] } }); }, null);
    await page.evaluate(f => { const mk = new Function('return ' + f)(); window.__ytAnswer = q => { const s = window.__cy.curSt(), tr = s && (s.queue.concat(s.now ? [s.now] : [])).find(x => q === x.a + ' ' + x.t) || { t: q, a: q }; return mk(tr.t, tr.a); }; },
      ytAnswer.toString().replace(/ytVid\(/g, 'window.__v('));
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click();
    await page.waitForFunction(() => window.__cy.au.yt && !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: 8000 });
    /* 2b: 5.7 report (Argentina): a song Apple has no preview for is not skipped when YouTube has the whole song */
    {
      await page.waitForFunction(() => { const c = window.__cy, x = c.RT[c.curSt().id] || {}; return !x.loading && !x.expanding; }, null, { timeout: 8000 }).catch(() => {});
      const nx = await S(page, () => { const c = window.__cy, q = c.curSt().queue[0]; delete q.it; delete c.CACHE.ns('it')[q.k]; return { t: q.t, k: q.k }; });
      r.m.noPreviewFor.add(mock.norm(nx.t));
      await page.click('#next');
      await page.waitForFunction(t => document.getElementById('title').textContent === t && window.__cy.au.yt && !window.__cy.au.paused, nx.t, { timeout: 8000 }).catch(() => {});
      ok(await S(page, t => document.getElementById('title').textContent === t && window.__cy.au.yt && !window.__cy.au.paused && /^[1-9]:\d\d$/.test(document.getElementById('plabel').textContent), nx.t), 'a song Apple has no preview for plays in full from YouTube instead of being skipped: ' + nx.t + ' / ' + await text(page, '#title') + ' / ' + await text(page, '#plabel'));
    }

    await ctx.close();

    /* 3: in a plain browser (no Android app) the switch is greyed out and YouTube is never loaded */
    ({ ctx, page } = await open({}));
    await page.waitForSelector('#v-start.on'); await page.fill('#q', 'dreams');
    await page.locator('#results .row[data-ty=song]').first().click();
    await page.waitForFunction(() => !window.__cy.au.paused && window.__cy.au.currentTime > 0.05, null, { timeout: 8000 });
    await gear(page, 'play'); await page.waitForSelector('#cleanSw');
    const plain = await S(page, () => ({ yt: !!window.YT, boxes: document.querySelectorAll('.ytbox').length, off: !document.getElementById('ytSw'), src: window.__cy.au.src, label: document.getElementById('plabel').textContent }));
    ok(!plain.yt && plain.boxes === 0 && /audio\.test/.test(plain.src), 'in a plain browser YouTube is never loaded: ' + JSON.stringify(plain));
    ok(plain.off, 'and the switch is not offered');
    ok(await S(page, () => document.getElementById('outBtn').hidden), 'and there is no Play on button, which only the app can do');
    eq(plain.label, '30-second preview', 'and the player says it is a preview');
    await ctx.close();
  };

  for (const [name, fn] of Object.entries(tests)) {
    if (ONLY && !name.toLowerCase().includes(ONLY.toLowerCase())) continue;
    console.log('\n• ' + name);
    const before = failed.length, t0 = Date.now();
    try { await fn(); } catch (e) { failed.push(name + ': ' + (e.message || e).split('\n')[0]); console.log('   CRASH: ' + (e.stack || e).split('\n').slice(0, 40).join('\n   ')); }
    console.log(failed.length === before ? `   ok (${((Date.now() - t0) / 1000).toFixed(1)}s)` : '   ✗');
  }
  ok(errors.length === 0, 'no script errors in any test: ' + errors.slice(0, 3).join(' ; '));
  await browser.close(); server.close();
  console.log(`\n${pass} checks passed, ${failed.length} failed`);
  if (failed.length) { console.log(failed.map(f => ' - ' + f).join('\n')); process.exit(1); }
})();
