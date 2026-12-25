#!/usr/bin/env node
/* Looks at a repairs file before anyone gets it (survival5). The file is read by the app's own piece of code (between the repairs marks in
 * www/index.html), so what passes here is what the phones will do. A value the app would leave out is an error here.
 *   node scripts/repairs/check.js scripts/repairs/repairs.json [--live]     --live: its number n must also be higher than the one out now
 * What a file may hold, all of it optional but n:
 *   { "n": 2, "algR": "session_based_…", "algA": "session_based_…", "rb": ["https://de1.api.radio-browser.info"], "off": ["lyrics"], "say": "Full songs are away. We’re on it." }
 * off: yt apple dz lb ab mb wiki lyrics radio. To take a repair back, publish a file with a higher n and without that line. */
const fs = require('fs'), path = require('path');
const app = fs.readFileSync(path.join(__dirname, '..', '..', 'www', 'index.html'), 'utf8'), code = /\/\* repairs:begin \*\/([\s\S]*?)\/\* repairs:end \*\//.exec(app);
const fixClean = new Function(code[1] + ';return fixClean')(), URL = /FIXURL='([^']+)'/.exec(app)[1];
function check(text) {
  let j; if (text.length > 4000) return { bad: ['the file is over 4,000 letters'] }; try { j = JSON.parse(text); } catch (e) { return { bad: ['it is not readable: ' + e.message] }; }
  const o = fixClean(j); if (!o) return { bad: ['n must be a whole number from 1'] };
  const bad = Object.keys(j).filter(k => JSON.stringify(j[k]) !== JSON.stringify(o[k]) && !(k === 'off' && Array.isArray(j.off) && o.off && j.off.length === o.off.length && j.off.every(x => o.off.includes(x)))).map(k => `"${k}" would not be taken as written: ${JSON.stringify(j[k])}`);
  return { bad, o };
}
module.exports = { check, fixClean, URL };
if (require.main === module) (async () => {
  const { bad, o } = check(fs.readFileSync(process.argv[2], 'utf8'));
  if (!bad.length && process.argv.includes('--live')) { const r = await fetch(URL + '?' + Date.now(), { signal: AbortSignal.timeout(20000) }); if (r.status !== 404) { if (!r.ok) bad.push('the file that is out now could not be read (' + r.status + '), so nothing goes out'); else { const n = (fixClean(await r.json()) || { n: 0 }).n; if (o.n <= n) bad.push(`n is ${o.n}; the one out now is ${n}. Phones only take a higher number`); } } }
  if (bad.length) { console.log('::error title=Repairs file::' + bad.join('; ')); process.exit(1); }
  console.log('The repairs file is right: ' + JSON.stringify(o));
})().catch(e => { console.log('::error title=Repairs file::' + e.message); process.exit(1); });
