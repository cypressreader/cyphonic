/* The floating player on a real Android system (an emulator): run by .github/workflows/device-test.yml.
   Android's own window list says where the bubble and the player are; taps and drags go through "adb shell input";
   what a button does is read in the page (window.cyMedia). Songs are pretended: the page tells the app one is playing. */
const { _android } = require('playwright'), { execSync } = require('child_process'), fs = require('fs');
const PKG = 'com.cyphonic.app', OUT = 'device-out', sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
const sh = c => { try { return execSync(`adb shell "${c}"`, { maxBuffer: 6e7, timeout: 45000 }).toString() } catch (e) { return String(e.stdout || '') } };
let pass = 0, fail = 0, page, n = 0;
const ok = (c, t) => { c ? pass++ : fail++; console.log((c ? '  ok   ' : '  FAIL ') + t) };
const shot = async t => { await sleep(500); execSync(`adb exec-out screencap -p > ${OUT}/${String(++n).padStart(2, '0')}-${t}.png`, { shell: '/bin/bash', timeout: 45000 }) };
/* every window of the floating player: [left, top, right, bottom] */
const wins = () => sh('dumpsys window windows').split(/\n\s*Window #\d+ /).filter(b => /^Window\{[^}]*Cyren floating player/.test(b)).map(b => { const m = b.match(/\bframe=\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/); return m ? m.slice(1).map(Number) : null }).filter(Boolean);
const dens = () => +(sh('wm density').match(/(\d+)\s*$/) || [0, 420])[1] / 160;
const size = () => { const m = sh('dumpsys display').match(/mOverrideDisplayInfo=DisplayInfo\{.*?real (\d+) x (\d+)/) || sh('wm size').match(/(\d+)x(\d+)\s*$/); return [+m[1], +m[2]] };
const until = async (f, ms = 8000) => { const t = Date.now(); let v; while (!(v = await f()) && Date.now() - t < ms) await sleep(250); return v };
const isBubble = w => Math.abs((w[2] - w[0]) - 72 * dens()) < 4, bubble = () => wins().find(isBubble), player = () => wins().find(w => Math.abs((w[2] - w[0]) - 264 * dens()) < 4);
const mid = w => [Math.round((w[0] + w[2]) / 2), Math.round((w[1] + w[3]) / 2)];
const tap = (x, y) => sh(`input tap ${Math.round(x)} ${Math.round(y)}`), home = async () => { sh('input keyevent 3'); await sleep(1500) };
const drag = (a, b) => sh(`input swipe ${a[0]} ${a[1]} ${b[0]} ${b[1]} 900`);
/* while Android animates a change of screen size, a picture of the old screen lies over everything and touches are thrown away */
const calm = async () => { await until(() => !/transition snapshot/.test(sh('dumpsys input')), 15000); await sleep(1000) };
const front = () => sh('dumpsys activity activities').match(/(?:topResumedActivity|mResumedActivity|ResumedActivity)[=:].*/)?.[0] || '';
const cyren = async () => { sh(`am start -n ${PKG}/.MainActivity`); await until(() => front().includes(PKG)); await sleep(1500) };
const ART = 'https://raw.githubusercontent.com/cypressreader/cyphonic/main/www/covers/air-S01.webp';
const play = (o = {}) => page.evaluate(m => window.Capacitor.Plugins.CyPhonic.playing(m), Object.assign({ on: true, playing: true, snd: true, pos: 62, dur: 200, title: 'Neon Off-Ramp', artist: 'Afterglow Freeway', album: '', art: ART, liked: false }, o));
const calls = () => page.evaluate(() => window.__c.splice(0));

/* what is on the screen, found by its words: the middle of the first match */
const ui = () => { sh('uiautomator dump /sdcard/u.xml'); return sh('cat /sdcard/u.xml') };
const find = (x, re) => { for (const m of x.matchAll(/<node [^>]*>/g)) { const t = (m[0].match(/ text=\"([^\"]*)\"/) || [])[1] || (m[0].match(/ content-desc=\"([^\"]*)\"/) || [])[1] || '', d = (m[0].match(/ content-desc=\"([^\"]*)\"/) || [])[1] || '', b = m[0].match(/bounds=\"\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]\"/); if (b && (re.test(t) || re.test(d))) return mid(b.slice(1).map(Number)) } return null };
const tapOn = async (re, ms = 8000) => { const at = await until(() => find(ui(), re), ms); if (at) { tap(...at); await sleep(1200) } return !!at };
const vol = () => +(sh('cmd media_session volume --stream 3 --get').match(/volume is (\d+)/) || [0, -1])[1];
const notes = () => sh('dumpsys notification --noredact');

/* never hangs: says where it was after sixteen minutes (nine for the floating player, seven for the alarm, the lock screen and the widget) */
setTimeout(() => { console.log('  FAIL ran out of time'); try { fs.writeFileSync(OUT + '/log.txt', execSync('adb logcat -d', { maxBuffer: 2e8, timeout: 30000 })) } catch (e) {} console.log(`${pass} passed, ${fail + 1} failed`); process.exit(1) }, 16 * 60e3);

(async () => {
  const [dev] = await _android.devices(); dev.setDefaultTimeout(60000);
  sh('settings put secure immersive_mode_confirmations confirmed'); sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`); execSync('adb logcat -c');
  const attach = async () => { page = await (await dev.webView({ pkg: PKG })).page(); await page.waitForFunction(() => window.Capacitor && window.cyAway && document.getElementById('gear')); await page.evaluate(() => { window.keepAlive = () => {}; window.__c = []; window.cyMedia = c => { window.__c.push(c) } }) };
  /* a phone that has just started can rebuild Cyren's screen a few seconds in; the page this holds is then the closed one, and its calls are never answered */
  const answers = () => Promise.race([page.evaluate(() => window.Capacitor.Plugins.CyPhonic.floating({}).then(() => true, () => true)), sleep(5000).then(() => false)]).catch(() => false);
  await until(() => /StatusBar/.test(sh('dumpsys window windows')), 40000); await cyren(); await attach(); await sleep(3000);
  for (let i = 0; i < 4 && !await answers(); i++) { console.log('  Android rebuilt the screen: starting Cyren again'); sh(`am force-stop ${PKG}`); await sleep(4000); await cyren(); await attach(); await sleep(3000) }
  ok(await answers(), 'Cyren is up and answers');

  console.log('a link a friend sent');
  { const U = 'https://cypressreader.com/Cyren/#lt=' + 'a'.repeat(22) + '.' + 'b'.repeat(22) + '.RGF2ZQ', view = u => sh(`am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d '${u}' ${PKG}`), offer = () => until(() => page.evaluate(() => /Dave wants/.test(document.getElementById('sheetBody').innerText)).catch(() => false), 15000);
    const who = u => sh(`cmd package query-activities --brief -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d '${u}'`); ok(who('https://cypressreader.com/Cyren/').includes(PKG), 'Android knows Cyren opens its links'); ok(!who('https://cypressreader.com/Cyren/api/acct').includes(PKG) && !who('https://cypressreader.com/s/x').includes(PKG), 'and nothing else on the site');
    console.log('  ' + sh(`pm get-app-links ${PKG}`).replace(/\s+/g, ' ').slice(0, 300));
    await home(); view(U); ok(await offer(), 'tapped while Cyren runs: the invitation opens in the app'); await shot('link-warm'); await page.evaluate(() => document.getElementById('sheetClose').click());
    await home(); await cyren(); ok(!await page.evaluate(() => sheetOpen()), 'coming back later does not open it again');
    sh(`am force-stop ${PKG}`); await sleep(3000); view(U); await until(() => front().includes(PKG)); await attach(); ok(await offer(), 'and when Cyren was closed'); await shot('link-cold'); await sleep(2500); ok(await page.evaluate(() => { const f = window.cyShare; window.__sh = 0; window.cyShare = x => { __sh++; return f(x) }; return true }) && (await sleep(2500), await page.evaluate(() => __sh) === 0), 'handed over once, not again and again');
    sh(`am force-stop ${PKG}`); await sleep(3000); sh(`am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT 'https://cypressreader.com/Cyren/#lt=${'c'.repeat(22)}.${'d'.repeat(22)}.RGF2ZQ' ${PKG}`); await until(() => front().includes(PKG)); await attach(); ok(await offer(), 'something shared to Cyren while it was closed arrives too'); await page.evaluate(() => document.getElementById('sheetClose').click()); await sleep(1000) }

  console.log('turning it on');
  const toPlayback = () => page.evaluate(() => { if (!document.getElementById('fltSw')) { document.getElementById('gear').click(); document.querySelector('[data-pg=play]').click() } });
  await toPlayback(); await page.waitForSelector('#fltSw', { state: 'attached' });
  ok(!await page.isChecked('#fltSw'), 'the switch is off to begin with'); await page.evaluate(() => document.getElementById('fltSw').scrollIntoView({ block: 'center' })); await shot('switch');
  await play(); await home(); ok(!(await until(bubble, 3000)), 'nothing floats while it is off'); await cyren();
  await page.evaluate(() => document.getElementById('fltSw').click());
  ok(await until(() => /settings/i.test(front())), 'turning it on opens Android’s own page: ' + front().slice(0, 120)); await sleep(3000); await shot('android-page');
  await cyren(); ok(await page.isVisible('#fltHow'), 'back without allowing it: Cyren shows the steps'); await page.evaluate(() => document.getElementById('fltHow').scrollIntoView({ block: 'end' })); await shot('steps');
  await home(); ok(!(await until(bubble, 2500)), 'and nothing floats');
  sh(`appops set ${PKG} SYSTEM_ALERT_WINDOW allow`); await cyren();
  ok(await until(() => page.isChecked('#fltSw')), 'allowed: the switch is on'); ok(!await page.isVisible('#fltHow'), 'and the steps are gone'); ok(!wins().length, 'nothing floats over Cyren itself');

  console.log('the bubble');
  await home(); let b = await until(bubble), [W, H] = size(); ok(b, 'leaving Cyren with music on brings the bubble'); ok(b && W - b[2] < 6, `at the right edge (${b} of ${W}x${H})`); await sleep(2500); await shot('home');
  /* not Android's Settings: it hides whatever floats over it */ sh('am start -a android.intent.action.DIAL'); await sleep(5000); ok(bubble(), 'it stays over another app'); const other = front(); await shot('over-phone');
  b = bubble(); drag(mid(b), [mid(b)[0] - Math.round(W * .7), mid(b)[1] + 400]); await sleep(900); b = bubble();
  ok(b && b[0] < 6, 'dragged across, it snaps to the left edge: ' + b); ok(!player(), 'a drag does not open it'); ok(front() === other, 'and Android did not take it for Back');
  /* a flick: down, one far point, up. The bubble goes where the finger left it */
  sh(`input swipe ${mid(b).join(' ')} ${W - 60} ${mid(b)[1]} 60`); await sleep(900); b = bubble(); ok(b && W - b[2] < 6, 'a quick flick takes it to the other edge: ' + b);
  sh(`input swipe ${mid(b).join(' ')} 60 ${mid(b)[1]} 60`); await sleep(900); b = bubble(); ok(b && b[0] < 6, 'and back: ' + b);
  const kept = b; await shot('left');

  console.log('the player');
  const D = dens(); tap(...mid(b)); let p = await until(player); ok(p, 'a tap opens the player: ' + p); ok(!bubble(), 'in place of the bubble'); ok(p && p[0] >= 0 && p[3] <= H, 'all of it on the screen'); await sleep(2500); await shot('player'); await calls();
  const by = p[3] - 38 * D, bx = i => p[0] + (14 + [22.5, 67.5, 118, 168.5, 213.5][i]) * D;
  for (const [i, c] of [[0, 'down'], [1, 'prev'], [2, 'toggle'], [3, 'next'], [4, 'like']]) { tap(bx(i), by); const got = []; await until(async () => { got.push(...await calls()); return got.length }); await sleep(300); got.push(...await calls()); ok(got.join() === c, `button ${i + 1} says ${c}: ${got}`) }
  await play({ liked: true, title: 'A Much Longer Song Name Than Will Ever Fit On One Line', artist: 'Low Tide Radio', playing: false, art: ART.replace('S01', 'S06') }); await sleep(3500); await shot('player-paused-liked'); ok(player(), 'paused, it stays');
  tap(W / 2, 60 * D + (p[1] > 200 * D ? 0 : H - 200 * D)); ok(await until(bubble) && !player(), 'a tap outside shrinks it'); ok((bubble() || [])[1] === kept[1], 'to where the bubble was');
  await play(); tap(...mid(bubble())); await until(player); await home(); ok(await until(bubble) && !player(), 'Home shrinks it too');

  console.log('fold, turn, larger text');
  sh('wm size 1840x2160'); sh('wm density 336'); await sleep(4500); await calm(); b = await until(bubble); const S2 = size(), down = (x, h, d) => (x[1] - 24 * d) / (h - 48 * d - 72 * d), was = down(kept, H, D), now = b && down(b, S2[1], dens());
  ok(b && b[0] < 6 && Math.abs(now - was) < .06, `unfolded, it is on the same side and as far down: ${b} of ${S2} (${was.toFixed(2)}, ${now && now.toFixed(2)})`); await shot('fold'); if (b) { tap(...mid(b)); await until(player); p = player(); ok(p && p[2] <= S2[0] && p[3] <= S2[1], 'its player is on the screen: ' + p); await sleep(1500); await shot('fold-player') }
  /* a slow machine can take long to fold back, or not hear it the first time */ for (let i = 0; i < 3; i++) { sh('wm size reset'); sh('wm density reset'); if (await until(() => size()[0] === W, 15000)) break; }
  await sleep(4500); await calm(); if (player()) { await home() } /* Android tells the height of the new bars late; the bubble looks again after 2.5 s */ b = await until(() => { const x = bubble(); return x && x[0] < 6 && Math.abs(x[1] - kept[1]) < 8 && x }) || bubble(); ok(b && b[0] < 6 && Math.abs(b[1] - kept[1]) < 8, 'closed again, it is where it was: ' + b + ' / ' + kept);
  /* David, 22 Dec: moved to the upper left on the open Fold, it was on the upper right of the closed one */
  sh('wm size 1840x2160'); sh('wm density 336'); await sleep(4500); await calm(); b = await until(bubble); drag(mid(b), [mid(b)[0] + 900, 420]); await sleep(900); b = bubble(); ok(b && S2[0] - b[2] < 6, 'moved to the upper right while open: ' + b); const up = b && down(b, S2[1], dens());
  sh('wm size reset'); sh('wm density reset'); await sleep(4500); await calm(); b = await until(bubble); ok(b && W - b[2] < 6 && Math.abs(down(b, H, D) - up) < .06, 'closed, it is on the upper right there too: ' + b); drag(mid(b), [60, mid(b)[1]]); await sleep(900); ok((bubble() || [9])[0] < 6, 'and back to the left');
  sh('wm size 2400x1080'); await sleep(4500); await calm(); b = await until(bubble); const S3 = size(); ok(b && b[3] <= S3[1], `on its side: ${b} of ${S3}`); if (b) { tap(...mid(b)); p = await until(player); ok(p && p[1] >= 0 && p[3] <= S3[1], 'the player fits a short screen: ' + p); await sleep(1500); await shot('side') }
  sh('settings put system font_scale 1.3'); await sleep(4500); p = await until(player, 3000); if (!p) { b = await until(bubble); tap(...mid(b)); p = await until(player) } ok(p && p[1] >= 0 && p[3] <= S3[1], 'also with larger text: ' + p); await shot('side-large-text');
  sh('settings put system font_scale 1.0'); sh('wm size reset'); await sleep(4500); await home();

  console.log('lock, open, put away, stop');
  ok(await until(bubble), 'the bubble is there'); /* a slow emulator tells apps about it seconds late */ sh('input keyevent 223'); ok(await until(() => !wins().length, 15000), 'screen off: gone'); sh('input keyevent 224'); await sleep(500); sh('wm dismiss-keyguard'); ok(await until(bubble), 'unlocked: back');
  tap(...mid(bubble())); p = await until(player); await sleep(500); tap(mid(p)[0], p[1] + 100 * D); ok(await until(() => front().includes(PKG)), 'the cover opens Cyren'); await sleep(1200); ok(!wins().length, 'and nothing floats over it');
  await play({ playing: false }); await home(); ok(!(await until(bubble, 2500)), 'left while paused: no bubble'); await play(); ok(await until(bubble), 'playing again: the bubble comes');
  await play({ playing: false }); await sleep(1500); ok(bubble(), 'paused outside Cyren: it stays, to play again'); await play();
  b = bubble(); const X = [Math.round(W / 2), Math.round(H - 24 * D - 72 * D)];
  execSync(`adb shell "input motionevent DOWN ${mid(b).join(' ')}; input motionevent MOVE ${mid(b)[0] + 80} ${mid(b)[1] + 80}; input motionevent MOVE ${X.join(' ')}"`); await sleep(400); await shot('drop'); sh(`input motionevent UP ${X.join(' ')}`);
  await sleep(800); ok(!wins().length, 'dropped on the X: put away, with nothing left behind: ' + JSON.stringify(wins())); await play({ title: 'Undertow Letters' }); ok(!(await until(bubble, 2500)), 'the next song does not bring it back'); ok(!(await calls()).includes('pause'), 'the music was not touched');
  await cyren(); await home(); ok(await until(bubble), 'leaving Cyren again does');
  await play({ on: false }); await sleep(1500); ok(!wins().length, 'the music has ended: gone'); await play(); await sleep(500);
  await cyren(); await play(); await toPlayback(); await page.evaluate(() => document.getElementById('fltSw').click()); await home(); ok(!(await until(bubble, 2500)), 'turned off in Settings: gone for good');
  console.log('the alarm: days, a trial, the volume, snooze');
  await cyren(); await page.evaluate(() => { window.__l = []; window.cyLaunch = (...a) => { window.__l.push(a) } });
  const alarm = o => page.evaluate(o => window.Capacitor.Plugins.CyPhonic.alarm(o).then(r => { const d = new Date(r.at); return r.at ? [d.getDay(), d.getHours(), d.getMinutes(), Math.round((d - Date.now()) / 864e5 * 10) / 10, d.getFullYear() * 1e4 + (d.getMonth() + 1) * 100 + d.getDate()] : 0 }), o);
  const wd = await page.evaluate(() => (new Date().getDay() + 2) % 7), set = { on: true, h: 6, m: 45, days: 1 << wd, vol: 60, name: 'Dreams radio' };
  const a1 = await alarm(set); ok(a1 && a1[0] === wd && a1[1] === 6 && a1[2] === 45 && a1[3] < 3, 'an alarm for one weekday is set for that day: ' + a1);
  const a2 = await alarm(Object.assign({ skip: a1[4] }, set)); ok(a2 && a2[0] === wd && a2[3] > 6, 'skipped once, it rings a week later: ' + a2);
  await alarm(set); const real = () => /com\.cyphonic\.app/.test(sh('dumpsys alarm | grep -A3 RTC_WAKEUP')); ok(real(), 'Android has it');
  sh('cmd media_session volume --stream 3 --set 1'); await sleep(800); const v0 = vol(); await play({ title: 'Undertow Letters' });
  await page.evaluate(() => window.Capacitor.Plugins.CyPhonic.alarmTry({ name: 'Dreams radio', vol: 60 })); sh('input keyevent 223');
  ok(await until(() => /Waking you with Dreams radio/.test(notes()), 25000), 'the trial rings within seconds, with the phone locked, and names the station'); await sleep(1500); ok(/Snooze 10 min/.test(notes()), 'with Snooze and Stop on its notification');
  const v1 = vol(); await sleep(65000); const v2 = vol(); ok(v0 >= 0 && v1 < v2 && v2 >= 8, `the volume rises over a minute, to about 60%: ${v0}, ${v1}, ${v2}`);
  ok(await page.evaluate(() => window.__l.some(a => a[0] === 'wake' && a[1] === true)), 'and the page was told to play, and that Android does the volume');
  sh('input keyevent 224'); await sleep(800); await shot('lock-screen'); ok(/Undertow Letters/.test(sh('dumpsys media_session')), 'the lock screen has the song'); sh('wm dismiss-keyguard'); await sleep(1500);
  /* 27 Dec: the alarm and the screen Android opens for it both ask for the music, and so does a tap on "Good morning" (the same request as here): while it plays, only the first one counts */
  const wakes = () => page.evaluate(() => window.__l.filter(a => a[0] === 'wake').length), again = () => sh(`am start -n ${PKG}/.MainActivity -f 0x30000000 --es cy_cmd wake`); ok(await wakes() === 1, 'the alarm started the music exactly once: ' + await wakes());
  await play({ title: 'Undertow Letters' }); again(); await sleep(2500); ok(await wakes() === 1 && front().includes(PKG), 'a tap on its notification only opens Cyren: ' + await wakes());
  const act = o => page.evaluate(o => window.Capacitor.Plugins.CyPhonic.alarmAct(o), o); ok((await act({})).left === 3, 'three snoozes are left for the player’s own button');
  /* the moving line of Android's own music card keeps uiautomator from reading the screen: without sound it stands still */ await play({ title: 'Undertow Letters', snd: false }); again(); ok(await until(async () => await wakes() === 2), 'an alarm that has fallen silent may be started again'); await sleep(2500);
  sh('cmd statusbar expand-notifications'); await sleep(1500); await shot('alarm-note'); let napped = await tapOn(/^Snooze 10 min$/i, 6000); if (!napped && await tapOn(/Good morning/, 4000)) napped = await tapOn(/^Snooze 10 min$/i, 4000); sh('cmd statusbar collapse');
  ok(napped && await until(() => /Snoozing until/.test(notes())), 'Snooze: the notification says until when'); ok(await until(() => vol() === v0), `and the volume is back: ${vol()}`); ok((await calls()).includes('pause'), 'and the music pauses');
  sh('cmd statusbar expand-notifications'); await sleep(1500); await tapOn(/^Stop$/i, 6000); sh('cmd statusbar collapse'); ok(await until(() => !/Snoozing until/.test(notes())), 'Stop ends the snooze'); ok(real(), 'and the real alarm is still set');
  const nap = await act({ do: 'snooze' }); ok(nap.left === 2 && Math.abs(nap.at - Date.now() - 6e5) < 9e4 && await until(() => /Snoozing until/.test(notes())), 'Snooze in the player does the same: ' + JSON.stringify(nap)); await alarm({ on: false, h: 6, m: 45 });

  console.log('the radio globe');
  await cyren(); await page.evaluate(() => { /* the practice list, until main has made the real one */ const f = window.fetch; window.fetch = (u, o) => f(typeof u === 'string' ? u.replace('/cyphonic/radio/', '/cyphonic/radio-test/') : u, o); gbOpen(); });
  ok(await until(() => page.evaluate(() => !!(GB && /places, [\d,]+ stations/.test(document.getElementById('gb_ph').innerText) && document.getElementById('gb_cv').width > 300)), 40000), 'the globe opens with its lines and its list of stations'); await sleep(2500); await shot('globe');
  const fps = await page.evaluate(() => new Promise(r => { let n = 0; const t = performance.now(), b = document.getElementById('gb_zi'); b.click(); setTimeout(() => b.click(), 500); setTimeout(() => b.click(), 1000); const f = () => { n++; performance.now() - t < 2500 ? requestAnimationFrame(f) : r(Math.round(n / 2.5)) }; requestAnimationFrame(f) })); console.log('  frames a second while it moves (an emulator without a graphics card): ' + fps); await shot('globe-near');
  ok(await page.evaluate(() => { const r = document.getElementById('gb_cv').getBoundingClientRect(), l = document.getElementById('gb_ls').getBoundingClientRect(); return r.width > 200 && r.height > 180 && l.height > 80 && document.documentElement.scrollWidth <= innerWidth }), 'the globe and the list both fit');
  /* real stations are other people’s machines: what they do is told, never a failure */
  console.log('  real stations on this phone: ' + JSON.stringify(await page.evaluate(async () => { const one = (n, u) => new Promise(r => { const a = new Audio(); a.muted = true; const end = x => { r([n, x]); a.src = '' }; a.oncanplay = () => end('plays'); a.onerror = () => end('error ' + (a.error && a.error.code)); setTimeout(() => end('no answer'), 15000); a.src = u; a.play().catch(() => {}) }); const out = [['says it can play HLS', new Audio().canPlayType('application/vnd.apple.mpegurl')]]; const l = [['Berrotarán', 'https://server3.livecastradio.com:7072/stream']]; try { const w = await (await fetch('https://raw.githubusercontent.com/cypressreader/cyphonic/radio/world.json')).json(); for (const c of ['Buenos Aires', 'Córdoba', 'London', 'Paris', 'New York City', 'Madrid']) { const i = w.p.findIndex(p => p[0] === c); if (i < 0) continue; const s = (await (await fetch('https://raw.githubusercontent.com/cypressreader/cyphonic/radio/' + (w.d || '') + 's/' + w.p[i][3] + '.json')).json()).p[i] || []; for (const x of [s.find(x => x[2] & 256), s.find(x => !(x[2] & 256))]) if (x) l.push([(x[2] & 256 ? 'HLS ' : '') + x[0], x[1]]) } } catch (e) { out.push(['list', String(e)]) } return out.concat(await Promise.all(l.map(x => one(...x)))) })));
  console.log('  the songs they name: ' + JSON.stringify(await page.evaluate(async () => { const N = window.Capacitor.Plugins.CyPhonic, L = ['https://liveradio.mediainbox.net/radio3.mp3', 'https://server3.livecastradio.com:7072/stream', 'https://14843.live.streamtheworld.com/KATYFM_SC']; try { const w = await (await fetch('https://raw.githubusercontent.com/cypressreader/cyphonic/radio/world.json')).json(); for (const c of ['Paris', 'Santiago', 'Bogotá', 'Chicago', 'Nashville', 'Hamburg']) { const i = w.p.findIndex(p => p[0] === c); if (i < 0) continue; const s = (await (await fetch('https://raw.githubusercontent.com/cypressreader/cyphonic/radio/' + (w.d || '') + 's/' + w.p[i][3] + '.json')).json()).p[i] || []; for (const x of s.filter(x => !(x[2] & 256)).slice(0, 3)) L.push(x[1]) } } catch (e) {} return Promise.all(L.map(async u => [u.slice(8, 50), (await N.icy({ url: u })).title || ''])) })));
  await page.evaluate(() => closeSheet()); await sleep(800);

  console.log('no sound, and the cover');
  await cyren(); await play({ title: 'First', art: ART }); await sleep(3000); await play({ title: 'Second', art: 'https://127.0.0.1/none.jpg', tile: 'AF|#3d7bf0|#4b2bb8' }); await sleep(2500); sh('input keyevent 223'); sh('input keyevent 224'); await sleep(2500); await shot('lock-screen-letters'); sh('wm dismiss-keyguard'); await sleep(1500);
  await play({ snd: false, why: 'No signal, holding' }); await sleep(3500); const ms = sh('dumpsys media_session'); ok(/No signal, holding/.test(ms), 'without sound for two seconds the artist’s line says why'); ok(/state=(PLAYING\(3\)|3)[^\n]*speed=0/.test(ms), 'and the bar stands still, with Pause still there'); await play(); await sleep(800);

  console.log('the widget');
  await page.evaluate(() => window.Capacitor.Plugins.CyPhonic.widget({ cur: 's1', list: [{ id: 'shuffle', name: 'My Cyren', art: 'covers/x-ribbon.webp', tile: 'MC|#3d7bf0|#4b2bb8' }, { id: 's1', name: 'Dreams radio', art: '', tile: 'DR|#16a37a|#0b5a62' }, { id: 's2', name: 'Afterglow Freeway', art: '', tile: 'AF|#e0583b|#8e1f3c' }, { id: 's3', name: 'Tame Impala radio', art: '', tile: 'TI|#c77dff|#5a189a' }], quick: [{ id: 'shuffle', name: 'My Cyren', art: 'covers/x-ribbon.webp', tile: 'MC|#3d7bf0|#4b2bb8' }, { id: 's2', name: 'Afterglow Freeway', art: '', tile: 'AF|#e0583b|#8e1f3c' }, { id: 'car', name: 'Car mode' }] }));
  const icons = () => { const x = sh(`dumpsys shortcut ${PKG}`); return ['shuffle', 's2', 'car'].filter(i => new RegExp(`\\bid=${i}\\b`).test(x)).join() }; ok(await until(() => icons() === 'shuffle,s2,car'), '27 Dec: holding the icon offers My Cyren, a pinned station and Car mode: ' + icons());
  await page.evaluate(() => { window.__l = [] }); sh(`am start -n ${PKG}/.MainActivity -a android.intent.action.MAIN -f 0x30000000 --es cy_cmd car`); ok(await until(() => page.evaluate(() => window.__l.some(a => a[0] === 'car'))), 'and the page is told which one was chosen');
  await home(); const placed = () => (sh('dumpsys appwidget').split('Widgets:')[1] || '').includes('CyWidget');
  /* 28 Dec: on a slow emulator the finger came down before the Home Screen took touches (Android's log: 'No new touched window'), so no menu opened: held again until it is there */
  let menu = null; for (let i = 0; i < 4 && !menu; i++) { sh(`input swipe ${Math.round(W / 2)} ${Math.round(H * .45)} ${Math.round(W / 2)} ${Math.round(H * .45)} 1200`); await sleep(1500); menu = await until(() => find(ui(), /^Widgets$/), 4000); if (!menu) await shot('no-menu') }
  if (menu && await tapOn(/^Widgets$/)) { await sleep(2500); if (await tapOn(/^Search/)) { sh('input text Cyren'); await sleep(2500) } await tapOn(/^Cyren$/); await sleep(1500); await shot('widget-picker');
    const at = find(ui(), /Cyren.*(widget|4 ?[x×] ?2)|4 ?[x×] ?2/i); if (at) { tap(at[0], at[1] - 90 * D); await sleep(1200); if (!await tapOn(/^Add$/, 3000)) { /* Android 14: held, then dragged onto the screen */ sh(`input draganddrop ${at[0]} ${Math.round(at[1] - 90 * D)} ${Math.round(W / 2)} ${Math.round(H * .4)} 4000`); await sleep(2500) } } }
  ok(await until(placed), 'the widget is on the Home Screen'); await home(); await sleep(1500); await shot('widget');
  if (placed()) { const x = ui(); ok(find(x, /^Pause$/), 'placed while music plays, it shows Pause'); ok(find(x, /^Neon Off-Ramp$/), 'and the song'); await calls(); await tapOn(/^Pause$/); ok((await calls()).join().includes('toggle'), 'and its button works');
    /* ended the way Android ends it when it needs the memory: without a word, and with the buttons still on the widget */ sh(`run-as ${PKG} kill -9 ${sh('pidof ' + PKG).trim()}`); await sleep(2500); await home(); await sleep(1000); await shot('widget-closed'); ok(find(ui(), /^Neon Off-Ramp$/), 'Cyren closed: the song’s name stays'); await tapOn(/^(Play|Pause)$/); ok(await until(() => front().includes(PKG), 12000), 'one tap opens Cyren') }
  const log = execSync('adb logcat -d', { maxBuffer: 2e8 }).toString(); fs.writeFileSync(OUT + '/log.txt', log);
  ok(!/FATAL EXCEPTION/.test(log), 'no crash'); ok(!/no floating player:/.test(log), 'Android never refused a window'); const lk = log.split('\n').filter(l => /WindowLeaked|has leaked window/.test(l)); ok(!lk.length, 'no window left behind ' + (lk[0] || ''));
})().catch(async e => { fail++; console.log('  FAIL stopped: ' + (e.stack || e)); try { await shot('stopped'); fs.writeFileSync(OUT + '/log.txt', execSync('adb logcat -d', { maxBuffer: 2e8 })) } catch (_) {} }).then(() => { console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0) });
