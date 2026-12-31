#!/usr/bin/env node
/* The DJ order (30 Dec, David: 'someone to tune in and feel like a music expert is playing the songs'). build.js chooses tonight's songs and says what is new; this puts the
   same songs in the order a DJ would: each one close to the last in energy, speed, key, mood and sound, the energy rising and easing in waves, and the end leading back into the start,
   since the list goes round all day. What hear.py heard comes from sound.json; a song not heard yet sits at the station's middle.
     node dj.js want  onair.json want.json     the songs to hear
     node dj.js order onair.json sound.json    puts onair.json in order; song field 7 = [beats a minute, energy, key], or 0 when not heard; field 8 = its rank tonight, for your own version of the station (older apps leave both) */
const fs = require('fs'), { key, norm, lead, ST } = require('./build.js');
const WAVE = 12, RISE = 8;  /* songs in a wave (about 45 minutes): eight up, four down */
const bpmD = (a, b) => Math.min(Math.abs(a - b), Math.abs(2 * a - b), Math.abs(a - 2 * b));  /* 85 and 170 beats a minute feel the same pace */
/* the app's keyFit(): the same place on the wheel, or next door in the same mode */
const keyOk = (a, b) => { const x = (a - 1) % 12, y = (b - 1) % 12, d = Math.min((x - y + 12) % 12, (y - x + 12) % 12); return d === 0 || (d === 1 && (a > 12) === (b > 12)) };
function sim(a, b) { if (!a || !b || !a.length || !b.length) return .5; const m = new Map(); let na = 0, nb = 0, d = 0; for (let i = 0; i < a.length; i += 2) { m.set(a[i], a[i + 1]); na += a[i + 1] ** 2 } for (let i = 0; i < b.length; i += 2) { nb += b[i + 1] ** 2; d += b[i + 1] * (m.get(b[i]) || 0) } return d / Math.sqrt(na * nb) }
/* how much speed and key count: most where people dance, least where songs breathe */
const PULSE = { S05: 2, X5: 2.5, S08: 1.8, S11: 1.8, S20: 1.3, S09: 1.3, S10: 1.3, X8: 1.4, X9: 1.5, X12: 1.2, X13: 1.4, S02: .5, S13: .6, S17: .3, S16: .5, X10: .6, X11: .6, X14: .4, X16: 1.3, X17: 1.2 };
/* what it costs to play b after a */
function join(a, b, p) {
  if (!a.h || !b.h) return .9; const g = Math.abs(a.en - b.en);
  let c = g * .35 + (g > 2.5 ? (g - 2.5) * 1.2 : 0) + Math.abs(a.md - b.md) * .6 + (1 - sim(a.sy, b.sy)) * .7;
  if (a.bpm && b.bpm) c += p * Math.min(1.2, bpmD(a.bpm, b.bpm) / Math.min(a.bpm, b.bpm) * 5);
  if (a.key && b.key && !keyOk(a.key, b.key)) c += .45 * p; if (a.y && b.y) c += Math.min(.4, Math.abs(a.y - b.y) / 50); return c;
}
/* where the wave stands at place i: 0 the station's calmest songs, 1 its biggest */
const wave = i => { const w = i % WAVE; return w < RISE ? .5 - .5 * Math.cos(Math.PI * (w + .5) / RISE) : .5 + .5 * Math.cos(Math.PI * (w - RISE + .5) / (WAVE - RISE)) };
function rng(s) { let x = s >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 2 ** 32 } }
/* side: which songs may not come in the first ten; part: the piece of the station's promise a song is (salsa, bachata, merengue), at most three of one piece running */
function order(V, o = {}) {
  const n = V.length, p = o.pulse || 1, near = 4; if (n < 8) return V;
  const E = V.filter(v => v.h).map(v => v.en).sort((a, b) => a - b), mid = E[E.length >> 1] || 5; for (const v of V) if (!v.h) v.en = mid;
  const want = Array.from({ length: n }, (_, i) => E.length ? E[Math.round(wave(i) * (E.length - 1))] : mid);
  const J = V.map(a => V.map(b => join(a, b, p))), L = V.map((_, i) => i);
  /* place i: its join to the song before, how far it is from the wave, and what a listener would notice: an artist back too soon, two new or two far-off years close together, one part going on */
  const at = i => { const a = V[L[i]]; let c = J[L[(i + n - 1) % n]][L[i]] + (a.h ? .3 * Math.abs(a.en - want[i]) : 0) + (a.no && i < 10 ? 8 : 0) + (i ? 0 : a.top ? 0 : 3);
    let run = 1; for (let k = 1; k <= near; k++) { const b = V[L[(i + n - k) % n]]; if (b.who === a.who) c += 12; if (b.nw && a.nw && k === 1) c += 1; if (b.old && a.old && k < 4) c += .8; if (run === k && a.part && b.part === a.part) run++ }
    return run > 3 ? c + 2.5 * (run - 3) : c };
  const R = rng(o.seed || n), around = (i, j) => { const S = new Set(); for (const q of [i, j]) for (let k = 0; k <= near; k++) S.add((q + k) % n); return S };
  const sum = S => { let c = 0; for (const i of S) c += at(i); return c }, all = new Set(L.keys()); let best = L.slice(), cur = sum(all), low = cur; const N = 60000;
  for (let s = 0; s < N; s++) { const T = 1.2 * (1 - s / N) ** 2 + .01, i = Math.floor(R() * n), j = Math.floor(R() * n); if (i === j) continue;
    const S = around(i, j), was = sum(S); [L[i], L[j]] = [L[j], L[i]]; const d = sum(S) - was;
    if (d < 0 || R() < Math.exp(-d / T)) { cur += d; if (cur < low - 1e-9) { low = cur; best = L.slice() } } else [L[i], L[j]] = [L[j], L[i]] }
  return best.map(i => V[i]);
}
const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch (e) { return null } };
/* how a list flows, for the log: the share of joins with a big jump in energy, a near speed, keys that mix */
function flow(V) { let j = 0, b = 0, k = 0, n = 0; V.forEach((v, i) => { const a = V[(i + V.length - 1) % V.length]; if (!a.h || !v.h) return; n++; j += Math.abs(a.en - v.en) >= 2; b += a.bpm && v.bpm && bpmD(a.bpm, v.bpm) <= Math.min(a.bpm, v.bpm) * .06; k += keyOk(a.key || 1, v.key || 1) }); const pc = x => n ? Math.round(x / n * 100) : 0; return [pc(j), pc(b), pc(k)] }
function songs(id, d, snd, lay = {}) {
  const Y = (d.y || []), day = lay.day; return d.s.map((x, i) => { const k = key(x[0], x[1]), h = snd[k] && snd[k].length > 1 ? snd[k] : null;
    return { x, rank: i, h: !!h, bpm: h ? h[1] : 0, en: h ? h[2] : 0, key: h ? h[3] : 0, md: h ? h[4] : 0, sy: h ? h[5] : null, y: x[4], who: norm(lead(x[1])), nw: x[5] === day, old: !!(x[4] && Y.length && (x[4] < Y[0] || x[4] > Y[1])), top: i < 15, no: !!((lay.no || {})[id] || {})[k], part: ((lay.part || {})[id] || {})[k] || '' } });
}
function main([what, a, b]) {
  const j = read(a); if (!j || !j.st) throw new Error('no list at ' + a);
  if (what === 'want') { const m = new Map(); for (const d of Object.values(j.st)) for (const x of d.s) m.set(key(x[0], x[1]), [key(x[0], x[1]), x[0], x[1]]); fs.writeFileSync(b, JSON.stringify([...m.values()])); return }
  const snd = read(b) || {}, lay = Object.assign(read(a.replace(/[^/]*$/, 'lay.json')) || {}, { day: j.day });
  for (const [id, d] of Object.entries(j.st)) { const V = songs(id, d, snd, lay), was = flow(V), heard = V.filter(v => v.h).length;
    /* too little heard: the order build.js gave stays */
    if (heard < V.length / 2) { console.log(`${id}: ${heard} of ${V.length} heard, left as it was`); continue }
    /* Tune in passes over a song without a length (or a very short or long one), so those stand at the end and the flow is between songs that are really played */
    const on = v => v.x[6] >= 45 && v.x[6] <= 900, T = V.filter(on).length >= 20 ? V.filter(on) : V, O = order(T, { pulse: PULSE[id], seed: j.day * 31 + id.length * 7 + id.charCodeAt(id.length - 1) }), now = flow(O); if (T !== V) O.push(...V.filter(v => !on(v)));
    d.s = O.map(v => v.x.slice(0, 7).concat([v.h ? [Math.round(v.bpm), v.en, v.key] : 0, v.rank]));
    console.log(`${id}: ${heard} of ${V.length} heard; big jumps ${was[0]}% -> ${now[0]}%, near speed ${was[1]}% -> ${now[1]}%, keys that mix ${was[2]}% -> ${now[2]}%`) }
  fs.writeFileSync(a, JSON.stringify(j));
}
if (require.main === module) main(process.argv.slice(2));
module.exports = { order, join, wave, keyOk, bpmD, songs, flow, WAVE };
