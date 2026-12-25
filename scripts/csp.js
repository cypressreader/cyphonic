/* The page's own rule list lets only its own two scripts run, each named by its fingerprint (the rule at the top of www/index.html).
   Change a script and the fingerprint must follow:  node scripts/csp.js          writes it
                                                     node scripts/csp.js --check  only looks (the tests do this too) */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const PAGE = path.join(__dirname, '..', 'www', 'index.html');
const stamp = h => {
  const sums = [...h.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => `'sha256-${crypto.createHash('sha256').update(m[1], 'utf8').digest('base64')}'`);
  return h.replace(/(http-equiv="Content-Security-Policy" content="script-src)(?: '(?:sha256-[^']*|self|nonce-[^']*)')*/, (m, a) => a + ' ' + sums.join(' '));
};
module.exports = { stamp };
if (require.main === module) {
  const h = fs.readFileSync(PAGE, 'utf8'), s = stamp(h);
  if (s === h) console.log('The fingerprints in www/index.html are right.');
  else if (process.argv.includes('--check')) { console.log('::error title=Fingerprint out of date::www/index.html was changed after its fingerprints were made. Run: node scripts/csp.js'); process.exit(1); }
  else { fs.writeFileSync(PAGE, s); console.log('www/index.html has new fingerprints.'); }
}
