/* world3 (27 Dec 2026): draws seven pictures of the "Top songs around the world" tiles in the look of the others (one sign of the country in fine glowing lines).
   Run: node scripts/world-covers.js [cc ...]   writes www/covers/w-<cc>.webp, 480 x 480. The other tiles are pictures David made. */
const path = require('path'), OUT = path.join(__dirname, '..', 'www', 'covers');
const f = n => +n.toFixed(1), P = (pts, z) => 'M' + pts.map(p => f(p[0]) + ' ' + f(p[1])).join('L') + (z ? 'Z' : ''), seq = (n, g) => Array.from({ length: n }, (_, i) => g(i, n > 1 ? i / (n - 1) : 0));
const rect = (x, y, w, h) => `M${f(x)} ${f(y)}h${f(w)}v${f(h)}h${f(-w)}Z`, line = (a, b, c, d) => `M${f(a)} ${f(b)}L${f(c)} ${f(d)}`, circ = (x, y, r) => `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`;
const arch = (x, y, w, h) => `M${f(x)} ${f(y)}v${f(-(h - w / 2))}a${f(w / 2)} ${f(w / 2)} 0 0 1 ${f(w)} 0v${f(h - w / 2)}`;
const star = (x, y, r, a = 0) => P(seq(10, i => { const q = i % 2 ? r * .42 : r, t = a - Math.PI / 2 + i * Math.PI / 5; return [x + q * Math.cos(t), y + q * Math.sin(t)]; }), 1);
/* every picture: [background tint, [[color, line width, path], ...]] */
const ART = {
  de() { /* the Brandenburg Gate */
    const a = [], b = [], c = [], top = 236, bot = 362;
    [92, 146, 200, 262, 316, 370].forEach(x => { for (let i = 0; i < 6; i++) a.push(line(x + i * 3.6, top + 8, x + i * 3.6, bot - 8)); b.push(rect(x - 3, top, 24, 7), rect(x - 3, bot - 8, 24, 8)); });
    b.push(rect(76, 218, 328, 16), rect(68, 208, 344, 9)); for (let x = 84; x < 398; x += 13) a.push(line(x, 219, x, 233), line(x + 3.5, 219, x + 3.5, 233));
    b.push(rect(112, 178, 256, 28)); for (let i = 1; i < 5; i++) a.push(line(116, 178 + i * 5.6, 364, 178 + i * 5.6)); b.push(rect(104, 170, 272, 7), rect(168, 152, 144, 17)); a.push(line(172, 158, 308, 158), line(172, 163, 308, 163));
    for (let i = 0; i < 4; i++) a.push(line(62 - i * 5, bot + 3 + i * 5, 418 + i * 5, bot + 3 + i * 5));
    /* the four horses and the rider */
    [-45, -17, 11, 39].forEach(d => { const x = 240 + d; c.push(`M${x - 6} 150v-17q0 -9 -5 -13l3 -8q3 -8 10 -9l3 -5l3 6l5 9l-5 3l-4 -2q-1 8 5 14q4 5 3 12v10M${x - 1} 150v-13M${x + 3} 150v-12`); });
    c.push('M240 101q-9 -3 -9 -14q0 -10 9 -10q9 0 9 10q0 11 -9 14M240 77v-22M231 63h18M233 52a7 7 0 1 0 14 0a7 7 0 1 0 -14 0M231 85q-22 -14 -28 4q14 -3 27 7M249 85q22 -14 28 4q-14 -3 -27 7');
    return ['#2a1c06', [['#f0a63a', 1.1, a], ['#ffc65a', 1.8, b], ['#ff5a4e', 1.6, c]]];
  },
  it() { /* the Colosseum: a whole outer wall on the left, broken away on the right */
    const g = [], w = [], r = [], rows = [[352, 58, 1], [288, 54, 1], [228, 50, .62], [174, 44, .42]];
    const X = t => 240 - 176 * Math.cos(t), sag = t => 16 * Math.sin(t);
    rows.forEach(([y, h, to], k) => { const T = Math.PI * to, n = Math.round(17 * to), at = (t, dy) => [X(t), y + sag(t) + dy], cur = dy => P(seq(40, (i, u) => at(T * u, dy)));
      w.push(cur(0), cur(-h)); g.push(cur(-4), cur(-h + 4), cur(-h + 8));
      for (let i = 0; i < n; i++) { const p = at(T * i / n, 0), q = at(T * (i + 1) / n, 0), W = q[0] - p[0], x = p[0] + W * .2, ww = W * .6; g.push(line(p[0], p[1] - 4, p[0], p[1] - h + 8)); if (W > 5 && k < 3) for (let j = 0; j < 3; j++) { const m = j * Math.min(3, ww * .16); (j ? g : r).push(arch(x + m, p[1] - 5, ww - 2 * m, h - 20 - j * 3)); } if (W > 9 && k === 3) r.push(rect(x + ww * .2, p[1] - 28, ww * .6, 11)); }
      const e = at(T, 0); w.push(line(e[0], e[1], e[0], e[1] - h)); });
    w.push(line(64, 352, 64, 130), line(416, 352, 416, 234)); /* the slope where the outer wall ends */
    { const E = [.42, .62, 1].map((t, i) => [X(Math.PI * t), [174 - 44, 228 - 50, 288 - 54][i] + sag(Math.PI * t)]); w.push(P(E));
      for (let k = 0; k < 2; k++) for (let i = 1; i < 14; i++) { const u = i / 14, x = E[k][0] + (E[k + 1][0] - E[k][0]) * u, t = Math.acos((240 - x) / 176); g.push(line(x, E[k][1] + (E[k + 1][1] - E[k][1]) * u, x, [178, 234][k] + sag(t))); } }
    for (let i = 0; i < 4; i++) g.push(`M${52 - i * 6} ${358 + i * 5}Q240 ${392 + i * 5} ${428 + i * 6} ${358 + i * 5}`);
    return ['#0a2412', [['#2fbf62', 1.05, g], ['#e9f7ec', 1.5, w], ['#ff5a5f', 1.3, r]]];
  },
  co() { /* the accordion of vallenato and cumbia, half open */
    const y = [], b = [], r = [], C = [240, 560], n = 13, pt = (t, R) => [C[0] + R * Math.sin(t), C[1] - R * Math.cos(t)], S = .2;
    const zig = R => P(seq(2 * n + 1, (i, u) => pt(-S + 2 * S * u, R + (i % 2 ? 7 : 0))));
    y.push(zig(414), zig(222)); for (let i = 0; i <= 2 * n; i++) { const t = -S + 2 * S * i / (2 * n), o = i % 2 ? 7 : 0; (i % 2 ? y : b).push(P([pt(t, 222 + o), pt(t, 414 + o)])); }
    [262, 318, 374].forEach(R => r.push(zig(R)));
    const box = (s) => { const q = (u, v) => { const t = s * S, p = pt(t, 206 + v); return [p[0] + s * u * Math.cos(t), p[1] + u * Math.sin(t * s) ]; }, poly = m => P([q(m, m), q(74 - m, m), q(74 - m, 226 - m), q(m, 226 - m)], 1);
      [0, 5, 10].forEach((m, i) => (i ? r : y).push(poly(m)));
      if (s < 0) for (let k = 0; k < 2; k++) for (let i = 0; i < 9; i++) { const p = q(29 + k * 17, 27 + i * 21 + k * 6); b.push(circ(p[0], p[1], 6)); y.push(circ(p[0], p[1], 2.6)); }
      else { for (let i = 0; i < 9; i++) y.push(P([q(20, 22 + i * 10), q(54, 22 + i * 10)])); for (let k = 0; k < 2; k++) for (let i = 0; i < 4; i++) { const p = q(29 + k * 17, 132 + i * 21); b.push(circ(p[0], p[1], 6)); } } };
    box(-1); box(1);
    return ['#06182c', [['#4f9bff', 1.2, b], ['#ffd23f', 1.35, y], ['#ff4d5a', 1.4, r]]];
  },
  tr() { /* the tulip */
    const r = [], w = [], g = [], pet = (k) => { const s = 1 - k * .115, top = 82 + k * 17, x = 46 * s; return `M240 ${top}C${240 + x * .9} ${top + 44} ${240 + x * 1.35} ${190 + k * 2} 240 ${262 - k * 9}C${240 - x * 1.35} ${190 + k * 2} ${240 - x * .9} ${top + 44} 240 ${top}Z`; };
    for (let k = 0; k < 7; k++) (k ? r : w).push(pet(k));
    for (const s of [-1, 1]) { for (let k = 0; k < 8; k++) { const o = k * 5.6; (k === 0 ? w : r).push(`M${240 + s * 6} ${264 - k * 1.5}C${240 + s * (78 - o)} ${258 - o * .6} ${240 + s * (104 - o)} ${186 - o * .1} ${240 + s * (94 - o * 1.02)} ${92 + o * 1.5}C${240 + s * (70 - o * .55)} ${122 + o * .9} ${240 + s * (58 - o * .3)} ${140 + o * .8} ${240 + s * (50 - o * .12)} ${160 + o * .9}`); }
      const A = [3, 404, 62, 392, 116, 330, 104, 226], B = [3, 392, 24, 350, 74, 322, 104, 226]; for (let k = 0; k < 8; k++) { const q = A.map((v, i) => f(v + (B[i] - v) * k / 7)); g.push(`M${240 + s * q[0]} ${q[1]}C${240 + s * q[2]} ${q[3]} ${240 + s * q[4]} ${q[5]} ${240 + s * q[6]} ${q[7]}`); } }
    for (const x of [-4, 0, 4]) g.push(`M${240 + x} 264V404`);
    return ['#2a080c', [['#2fbf62', 1.2, g], ['#ff4a55', 1.25, r], ['#fff0f0', 1.6, w]]];
  },
  eg() { /* the pyramids and the sun */
    const g = [], w = [], r = [], py = (ax, ay, l, e, rt, base, n) => { w.push(P([[l, base], [ax, ay], [rt, base]]), line(ax, ay, e, base)); for (let i = 1; i < n; i++) { const u = i / n, y = ay + (base - ay) * u; g.push(line(ax + (l - ax) * u, y, ax + (e - ax) * u, y)); if (i % 2) g.push(line(ax + (e - ax) * u, y, ax + (rt - ax) * u, y)); } };
    py(196, 158, 58, 226, 318, 340, 26); py(338, 226, 262 + 47, 356, 420, 340, 16);
    g.push(line(262 + 24, 291, 338, 226)); w.push(line(304, 268, 338, 226));
    [30, 25, 20, 15, 10, 5].forEach((q, i) => (i ? r : w).push(circ(318, 128, q))); for (let i = 0; i < 16; i++) { const t = i * Math.PI / 8; r.push(line(318 + 36 * Math.cos(t), 128 + 36 * Math.sin(t), 318 + (i % 2 ? 43 : 50) * Math.cos(t), 128 + (i % 2 ? 43 : 50) * Math.sin(t))); }
    for (let i = 0; i < 6; i++) g.push(`M${50 - i * 5} ${346 + i * 8}C${140} ${338 + i * 8} ${190} ${362 + i * 8} ${270} ${350 + i * 8}S${380} ${340 + i * 8} ${430 + i * 5} ${348 + i * 8}`);
    return ['#2a1b05', [['#e8a63a', 1.1, g], ['#ff6a4a', 1.4, r], ['#ffe3a0', 1.7, w]]];
  },
  id() { /* Borobudur: a great bell on its terraces, small ones around it */
    const r = [], w = [], bell = (x, base, W, H, n) => { const pro = (m) => { const a = W * m, y = base; return `M${f(x - a)} ${f(y)}C${f(x - a * 1.02)} ${f(y - H * .62)} ${f(x - a * .72)} ${f(y - H)} ${f(x)} ${f(y - H)}C${f(x + a * .72)} ${f(y - H)} ${f(x + a * 1.02)} ${f(y - H * .62)} ${f(x + a)} ${f(y)}`; }; w.push(pro(1)); for (let i = 1; i < n; i++) r.push(pro(1 - i / n)); };
    const spire = (x, y, s) => { w.push(rect(x - 9 * s, y - 9 * s, 18 * s, 9 * s), `M${f(x - 5 * s)} ${f(y - 9 * s)}L${f(x)} ${f(y - 46 * s)}L${f(x + 5 * s)} ${f(y - 9 * s)}`); for (let i = 1; i < 6; i++) r.push(line(x - 5 * s * (1 - i / 6), y - (9 + 6 * i) * s, x + 5 * s * (1 - i / 6), y - (9 + 6 * i) * s)); };
    bell(240, 250, 62, 94, 9); spire(240, 156, 1.35); w.push(rect(170, 250, 140, 9)); r.push(line(172, 254.5, 308, 254.5));
    const T = [[259, 118, 26], [285, 150, 26], [311, 176, 24], [335, 198, 24]]; T.forEach(([y, h, H], k) => { const b = y + H; w.push(line(240 - h, y, 240 + h, y), line(240 - h, b, 240 + h, b), line(240 - h, y, 240 - h, b), line(240 + h, y, 240 + h, b)); for (let i = 1; i < 4; i++) r.push(line(240 - h, y + H * i / 4, 240 + h, y + H * i / 4)); });
    /* the stair, then the small bells on each terrace */
    for (let i = 0; i < 20; i++) w.push(line(226, 262 + i * 5, 254, 262 + i * 5)); r.push(line(222, 259, 222, 359), line(258, 259, 258, 359));
    [[285, [132]], [311, [163]], [259, [98]], [335, [187]]].forEach(([y, D]) => D.forEach(d => [-1, 1].forEach(s => { bell(240 + s * d, y, 10, 20, 4); w.push(line(240 + s * d, y - 20, 240 + s * d, y - 30)); })));
    return ['#28070b', [['#ff4a4f', 1.1, r], ['#fff1ee', 1.4, w]]];
  },
  ph() { /* the sun of eight rays and the three stars */
    const y = [], b = [], r = [], C = [240, 240]; [52, 46, 40, 34, 28, 22, 16, 10, 4].forEach((q, i) => (i ? y : r).push(circ(...C, q)));
    for (let i = 0; i < 8; i++) { const t = i * Math.PI / 4, p = (R, a) => [240 + R * Math.sin(t + a), 240 - R * Math.cos(t + a)]; for (let k = -1; k <= 1; k++) { const L = k ? 112 : 128; for (let m = 0; m < 3; m++) y.push(P([p(60 + m * 4, k * .235 - .085 + m * .022), p(L - m * 11, k * .2), p(60 + m * 4, k * .235 + .085 - m * .022)], 1)); } }
    [[240, 66, 0], [90, 326, 2 * Math.PI / 3 * 2], [390, 326, 2 * Math.PI / 3]].forEach(([x, Y, a]) => { [30, 24, 18, 12, 6].forEach((q, i) => (i ? b : r).push(star(x, Y, q, a))); });
    return ['#06142e', [['#5b9dff', 1.2, b], ['#ffd040', 1.25, y], ['#ff5560', 1.6, r]]];
  }
};
const svg = k => { const [bg, L] = ART[k](), g = L.map(([c, w, d]) => `<path d="${d.join('')}" stroke="${c}" stroke-width="${w}"/>`).join(''); return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480" viewBox="0 0 480 480"><defs><radialGradient id="b" r=".72"><stop offset="0" stop-color="${bg}"/><stop offset=".55" stop-color="${bg}" stop-opacity=".6"/><stop offset="1" stop-color="${bg}" stop-opacity=".2"/></radialGradient><filter id="h" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="9"/></filter><filter id="n"><feGaussianBlur stdDeviation="2.2"/></filter></defs><rect width="480" height="480" fill="#040507"/><rect width="480" height="480" fill="url(#b)"/><g fill="none" stroke-linejoin="round" stroke-linecap="round"><g filter="url(#h)" opacity=".5">${g}</g><g filter="url(#n)" opacity=".6">${g}</g><g opacity=".88">${g}</g></g></svg>`; };
(async () => { const { chromium } = require('playwright'), b = await chromium.launch(), p = await b.newPage({ viewport: { width: 480, height: 480 } });
  for (const k of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(ART)) { const u = await p.evaluate(async s => { const i = new Image(); i.src = 'data:image/svg+xml,' + encodeURIComponent(s); await i.decode(); const c = document.createElement('canvas'); c.width = c.height = 480; c.getContext('2d').drawImage(i, 0, 0); return c.toDataURL('image/webp', .82); }, svg(k)); const B = Buffer.from(u.split(',')[1], 'base64'); require('fs').writeFileSync(path.join(OUT, 'w-' + k + '.webp'), B); console.log(k, B.length); }
  await b.close(); })();
