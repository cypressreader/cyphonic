/* Draws CyPhonic's launcher icon (the waveform tree on Cypress Deep) at every size Android wants.
   Run once with `npm run icons`; the PNGs it writes to icons/ are committed and copied in at build time. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const OUT = path.join(__dirname, '..', 'icons');
const BARS = [[2, 12.5, 15.5], [4.5, 11.5, 16.5], [7, 10, 18], [9.5, 8.5, 19.5], [12, 6.5, 21.5], [14.5, 4.5, 23.5], [17, 2, 26], [19.5, 4.5, 23.5], [22, 6.5, 21.5], [24.5, 8.5, 19.5], [27, 10, 18], [29.5, 11.5, 16.5], [32, 12.5, 15.5]];
const mark = (mono) => `<defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="2" x2="0" y2="32"><stop offset="0" stop-color="#4DE6A6"/><stop offset=".55" stop-color="#00B86B"/><stop offset="1" stop-color="#1aa39a"/></linearGradient></defs>
 <g stroke="${mono ? '#fff' : 'url(#g)'}" stroke-width="1.6" stroke-linecap="round" fill="none">${BARS.map(b => `<path d="M${b[0]} ${b[1]}V${b[2]}"/>`).join('')}</g>
 <path d="M17 22c0 4-.6 7-3.5 9.5h7C17.600 29 17 26 17 22Z" fill="${mono ? '#fff' : 'url(#g)'}"/>`;
/* size: canvas px. scale: how much of the canvas the 34-unit mark fills. shape: none | squircle | circle */
const svg = (size, scale, shape, mono) => {
  const m = size * scale / 34, off = (size - 34 * m) / 2;
  const bg = shape === 'circle' ? `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#0A2216"/>` : shape === 'squircle' ? `<rect width="${size}" height="${size}" rx="${size * .22}" fill="#0A2216"/>` : shape === 'full' ? `<rect width="${size}" height="${size}" fill="#0A2216"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${bg}<g transform="translate(${off} ${off - size * .01}) scale(${m})">${mark(mono)}</g></svg>`;
};
(async () => {
  const b = await chromium.launch(), page = await b.newPage();
  const render = async (file, size, scale, shape, mono) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<body style="margin:0;background:transparent">${svg(size, scale, shape, mono)}</body>`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await page.screenshot({ path: file, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  };
  for (const [d, k] of [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]]) {
    const dir = path.join(OUT, 'res', 'mipmap-' + d);
    await render(path.join(dir, 'ic_launcher.png'), 48 * k, .7, 'squircle');
    await render(path.join(dir, 'ic_launcher_round.png'), 48 * k, .64, 'circle');
    /* adaptive icon layers are 108dp with only the middle 66dp always visible */
    await render(path.join(dir, 'ic_launcher_foreground.png'), 108 * k, .46, 'none');
    await render(path.join(dir, 'ic_launcher_monochrome.png'), 108 * k, .46, 'none', true);
  }
  await render(path.join(OUT, 'icon-512.png'), 512, .7, 'squircle');
  await render(path.join(OUT, 'icon-192.png'), 192, .7, 'squircle');
  fs.writeFileSync(path.join(OUT, 'cyphonic-mark.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 34 34">${mark(false)}</svg>\n`);
  await b.close();
  console.log('icons written to ' + OUT);
})();
