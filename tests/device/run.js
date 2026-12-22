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

/* never hangs: says where it was after nine minutes */
setTimeout(() => { console.log('  FAIL ran out of time'); try { fs.writeFileSync(OUT + '/log.txt', execSync('adb logcat -d', { maxBuffer: 2e8, timeout: 30000 })) } catch (e) {} console.log(`${pass} passed, ${fail + 1} failed`); process.exit(1) }, 9 * 60e3);

(async () => {
  const [dev] = await _android.devices(); dev.setDefaultTimeout(60000);
  sh('settings put secure immersive_mode_confirmations confirmed'); sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`); execSync('adb logcat -c');
  const attach = async () => { page = await (await dev.webView({ pkg: PKG })).page(); await page.waitForFunction(() => window.Capacitor && window.cyAway && document.getElementById('gear')); await page.evaluate(() => { window.keepAlive = () => {}; window.__c = []; window.cyMedia = c => { window.__c.push(c) } }) };
  /* a phone that has just started can rebuild Cyren's screen a few seconds in; the page this holds is then the closed one, and its calls are never answered */
  const answers = () => Promise.race([page.evaluate(() => window.Capacitor.Plugins.CyPhonic.floating({}).then(() => true, () => true)), sleep(5000).then(() => false)]).catch(() => false);
  await until(() => /StatusBar/.test(sh('dumpsys window windows')), 40000); await cyren(); await attach(); await sleep(3000);
  for (let i = 0; i < 4 && !await answers(); i++) { console.log('  Android rebuilt the screen: starting Cyren again'); sh(`am force-stop ${PKG}`); await sleep(4000); await cyren(); await attach(); await sleep(3000) }
  ok(await answers(), 'Cyren is up and answers');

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
  sh('wm size reset'); sh('wm density reset'); await sleep(4500); await calm(); if (player()) { await home() } b = await until(bubble); ok(b && b[0] < 6 && Math.abs(b[1] - kept[1]) < 8, 'closed again, it is where it was: ' + b);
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
  const log = execSync('adb logcat -d', { maxBuffer: 2e8 }).toString(); fs.writeFileSync(OUT + '/log.txt', log);
  ok(!/FATAL EXCEPTION/.test(log), 'no crash'); ok(!/no floating player:/.test(log), 'Android never refused a window'); const lk = log.split('\n').filter(l => /WindowLeaked|has leaked window/.test(l)); ok(!lk.length, 'no window left behind ' + (lk[0] || ''));
})().catch(async e => { fail++; console.log('  FAIL stopped: ' + (e.stack || e)); try { await shot('stopped'); fs.writeFileSync(OUT + '/log.txt', execSync('adb logcat -d', { maxBuffer: 2e8 })) } catch (_) {} }).then(() => { console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0) });
