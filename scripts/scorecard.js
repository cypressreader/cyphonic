#!/usr/bin/env node
/* The scorecard: how did the songs Cyren chose turn out?
   Reads one person's saved copy (the text Cloudflare keeps under s:<name>, or the bare JSON) from a file and prints, for each
   app version, kind of pick and station: how many plays finished, were liked, were skipped, and were skipped in the first 20 seconds.
   From 8.0 each play records its own ending (see histEnd in www/index.html). Older plays have none: they are counted from the
   likes and skips lists instead and shown as "before 8.0 (estimated)".
   A person's listening is private: keep the file outside the repository and never commit it or this script's output.
     node scripts/scorecard.js /path/to/copy.json [--since=8.0] [--min=8] */
const fs = require('fs');
const file = process.argv[2], arg = n => (process.argv.find(a => a.startsWith('--' + n + '=')) || '').split('=')[1];
if (!file) { console.error('usage: node scripts/scorecard.js <saved copy> [--since=<version>] [--min=<plays>]'); process.exit(2); }
let raw = fs.readFileSync(file, 'utf8'); if (/^\d+\|/.test(raw)) raw = raw.slice(raw.indexOf('|') + 1);
let db = JSON.parse(raw); if (db.db) db = db.db;
const MIN = +(arg('min') || 8), since = arg('since');
const vnum = v => String(v || '0').split('.').map(Number).reduce((a, x, i) => a + (x || 0) / Math.pow(1000, i), 0);
const names = new Map(db.stations.map(s => [s.id, s]));
const rows = [];
for (const h of db.hist || []) {
  const st = names.get(h.sid) || {};
  if (st.kind === 'playlist') continue; /* a playlist's songs were chosen by a person, not by Cyren */
  let e = h.e, est = false;
  if (!e) { est = true; e = (db.disliked || {})[h.k] || (st.no && st.no[h.k]) ? 'd' : db.skipped[h.k] > 0 ? 's' : 'f'; }
  const L = db.liked[h.k];
  rows.push({ v: est ? 'before 8.0 (estimated)' : h.v || '?', est, src: h.src || (est ? '?' : 'fans'), sn: h.sn || h.sid, e, liked: est ? !!L && L.sid === h.sid : !!h.l,
    early: e === 's' && !est && (h.p || 0) < 20, away: !!L && !!L.sid && L.sid !== h.sid });
}
const use = rows.filter(r => !since || (!r.est && vnum(r.v) >= vnum(since)));
const pct = (n, d) => d ? String(Math.round(100 * n / d)).padStart(3) + '%' : '   -';
function table(title, key) {
  const G = new Map(); for (const r of use) { const k = key(r); if (!G.has(k)) G.set(k, []); G.get(k).push(r); }
  console.log('\n' + title);
  console.log('  ' + 'plays'.padStart(5) + '  finished  liked  skipped  early skip  thumbs down');
  for (const [k, R] of [...G].sort((a, b) => b[1].length - a[1].length)) {
    if (R.length < MIN) continue; const n = R.length, c = f => R.filter(f).length;
    console.log('  ' + String(n).padStart(5) + '      ' + pct(c(r => r.e === 'f'), n) + '   ' + pct(c(r => r.liked), n) + '     ' + pct(c(r => r.e === 's'), n) + '        ' + (R[0].est ? '   ?' : pct(c(r => r.early), n)) + '         ' + pct(c(r => r.e === 'd'), n) + '   ' + k);
  }
}
console.log(use.length + ' plays Cyren chose (' + use.filter(r => !r.est).length + ' with their ending recorded)');
table('By version', r => r.v);
table('By kind of pick (seed/own = the station\'s artist, sim = artists like them, fans = what their fans play)', r => r.est ? '(not recorded before 8.0)' : r.src);
table('By station', r => r.sn);
const lk = use.filter(r => r.away).length;
console.log('\nPlays of a liked song on a station other than the one it was liked on: ' + lk + ' of ' + use.length + ' (' + pct(lk, use.length).trim() + ')');
