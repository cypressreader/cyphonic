/* Draws CyPhonic's launcher icon (the Resonance Ribbon on CyPhonic Deep) at every size Android wants.
   Run once with `npm run icons`; the PNGs it writes to icons/ are committed and copied in at build time. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const OUT = path.join(__dirname, '..', 'icons');
/* the ribbon is drawn by the same code the app uses, lifted straight out of www/index.html */
const html = fs.readFileSync(path.join(__dirname, '..', 'www', 'index.html'), 'utf8');
const ribbon = new Function(html.split('/*RIBBON*/')[1].split('/*END RIBBON*/')[0] + '\nreturn ribbon;')();
const mark = (mono, n, sw) => `<defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="20" y1="5" x2="85" y2="95"><stop offset="0" stop-color="#00E5D0"/><stop offset=".5" stop-color="#4DE6A6"/><stop offset="1" stop-color="#00B86B"/></linearGradient></defs>
 <g stroke="${mono ? '#fff' : 'url(#g)'}" stroke-width="${sw}" stroke-linejoin="round" fill="none">${ribbon({ n }).map(d => `<path d="${d}"/>`).join('')}</g>`;
/* size: canvas px. scale: how much of the canvas the 100-unit mark fills. shape: none | squircle | circle | full */
const svg = (size, scale, shape, mono) => {
  const m = size * scale / 100, off = (size - 100 * m) / 2;
  /* fewer, heavier lines on small icons so they stay crisp */
  const px = size * scale, n = px < 60 ? 5 : px < 110 ? 7 : 9, sw = Math.max(.8, 1.15 / m);
  const grad = `<defs><radialGradient id="bg" cx="50%" cy="45%" r="70%"><stop offset="0" stop-color="#12332A"/><stop offset="1" stop-color="#091C16"/></radialGradient></defs>`;
  const bg = shape === 'circle' ? `${grad}<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="url(#bg)"/>` : shape === 'squircle' ? `${grad}<rect width="${size}" height="${size}" rx="${size * .22}" fill="url(#bg)"/>` : shape === 'full' ? `${grad}<rect width="${size}" height="${size}" fill="url(#bg)"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${bg}<g transform="translate(${off} ${off}) scale(${m})">${mark(mono, n, sw)}</g></svg>`;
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
  fs.writeFileSync(path.join(OUT, 'cyphonic-mark.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${mark(false, 9, 1)}</svg>\n`);
  /* the one-colour ribbon for the "now playing" notification */
  fs.writeFileSync(path.join(__dirname, '..', 'native', 'ic_stat_cyphonic.xml'), `<?xml version="1.0" encoding="utf-8"?>
<!-- The Resonance Ribbon, one colour, for the "now playing" notification. Written by scripts/make_icons.js. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="100" android:viewportHeight="100">
${ribbon({ n: 3 }).map(d => `    <path android:strokeColor="#FFFFFFFF" android:strokeWidth="4.5" android:strokeLineJoin="round" android:pathData="${d.replace(/L/g, ' L').replace(/ (-?[\d.]+) (-?[\d.]+)/g, ' $1,$2').replace(/^M(-?[\d.]+) /, 'M$1,')}" />`).join('\n')}
</vector>
`);
  await b.close();
  console.log('icons written to ' + OUT);
})();
