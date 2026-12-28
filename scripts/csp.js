/* The page's own rule list lets only its own scripts run, each named by its fingerprint (the rule at the top of www/index.html).
   Change a script and the fingerprint must follow:  node scripts/csp.js          writes it
                                                     node scripts/csp.js --check  only looks (the tests do this too) */
/* web4: lettering and pictures are kept for 30 days on the web, so one that changes must get a new name (cover.webp -> cover-2.webp). names.json
   holds what every name stands for; new names are added here by themselves. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const PAGE = path.join(__dirname, '..', 'www', 'index.html');
const stamp = h => {
  const sums = [...h.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => `'sha256-${crypto.createHash('sha256').update(m[1], 'utf8').digest('base64')}'`);
  return h.replace(/(http-equiv="Content-Security-Policy" content="script-src)(?: '(?:sha256-[^']*|self|nonce-[^']*)')*/, (m, a) => a + ' ' + sums.join(' '));
};
const LIST = path.join(__dirname, 'names.json');
const names = () => { const now = {}, www = path.dirname(PAGE); for (const d of ['fonts', 'covers', 'globe', '.']) for (const f of fs.readdirSync(path.join(www, d)).sort()) if (d !== '.' || /^logo-\d/.test(f)) { const n = path.posix.join(d, f); now[n] = crypto.createHash('sha256').update(fs.readFileSync(path.join(www, n))).digest('hex').slice(0, 12); }
  const old = fs.existsSync(LIST) ? JSON.parse(fs.readFileSync(LIST, 'utf8')) : {}; return { now, old, bad: Object.keys(now).filter(n => old[n] && old[n] !== now[n]), add: Object.keys(now).filter(n => !old[n]) }; };
module.exports = { stamp, names };
if (require.main === module) {
  const h = fs.readFileSync(PAGE, 'utf8'), s = stamp(h);
  if (s === h) console.log('The fingerprints in www/index.html are right.');
  else if (process.argv.includes('--check')) { console.log('::error title=Fingerprint out of date::www/index.html was changed after its fingerprints were made. Run: node scripts/csp.js'); process.exit(1); }
  else { fs.writeFileSync(PAGE, s); console.log('www/index.html has new fingerprints.'); }
  const n = names();
  if (n.bad.length && !process.argv.includes('--reset')) { console.log('::error title=A picture or font changed under its old name::' + n.bad.join(', ') + '. Give it a new name: browsers keep the old one for 30 days. (--reset accepts it, right only for a file that was never released.)'); process.exit(1); }
  if (n.add.length || n.bad.length) if (process.argv.includes('--check')) { console.log('::error title=New names::' + n.add.join(', ') + ' missing from scripts/names.json. Run: node scripts/csp.js'); process.exit(1); } else { fs.writeFileSync(LIST, JSON.stringify({ ...n.old, ...n.now }, null, 1) + '\n'); console.log(n.add.length + ' new names in scripts/names.json.'); }
}
