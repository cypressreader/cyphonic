/* Draws CyPhonic's launcher icon (the Resonance Ribbon on CyPhonic Deep) at every size Android wants.
   Run once with `npm run icons`; the PNGs it writes to icons/ are committed and copied in at build time. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const OUT = path.join(__dirname, '..', 'icons');
/* the logo itself: the two PNG files supplied for CyPhonic (colour, and plain white), used exactly as they are */
const SRC = { color: 'data:image/png;base64,' + fs.readFileSync(path.join(OUT, 'src', 'ribbon-color.png')).toString('base64'), white: 'data:image/png;base64,' + fs.readFileSync(path.join(OUT, 'src', 'ribbon-white.png')).toString('base64') };
/* size: canvas px. scale: how much of the canvas the logo fills. shape: none | squircle | circle | full */
const svg = (size, scale, shape, mono) => {
  const m = size * scale, off = (size - m) / 2;
  const grad = `<defs><radialGradient id="bg" cx="50%" cy="45%" r="70%"><stop offset="0" stop-color="#12332A"/><stop offset="1" stop-color="#091C16"/></radialGradient></defs>`;
  const bg = shape === 'circle' ? `${grad}<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="url(#bg)"/>` : shape === 'squircle' ? `${grad}<rect width="${size}" height="${size}" rx="${size * .22}" fill="url(#bg)"/>` : shape === 'full' ? `${grad}<rect width="${size}" height="${size}" fill="url(#bg)"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${bg}<image href="${mono ? SRC.white : SRC.color}" x="${off}" y="${off}" width="${m}" height="${m}"/></svg>`;
};
(async () => {
  const b = await chromium.launch(), page = await b.newPage();
  const render = async (file, size, scale, shape, mono) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<body style="margin:0;background:transparent">${svg(size, scale, shape, mono)}</body>`);
    await page.waitForFunction(() => new Promise(r => { const i = new Image(); i.onload = () => r(true); i.onerror = () => r(true); i.src = document.querySelector('image').getAttribute('href'); }));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await page.screenshot({ path: file, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  };
  for (const [d, k] of [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]]) {
    const dir = path.join(OUT, 'res', 'mipmap-' + d);
    await render(path.join(dir, 'ic_launcher.png'), 48 * k, .74, 'squircle');
    await render(path.join(dir, 'ic_launcher_round.png'), 48 * k, .68, 'circle');
    /* adaptive icon layers are 108dp with only the middle 66dp always visible */
    await render(path.join(dir, 'ic_launcher_foreground.png'), 108 * k, .5, 'none');
    await render(path.join(dir, 'ic_launcher_monochrome.png'), 108 * k, .5, 'none', true);
  }
  await render(path.join(OUT, 'icon-512.png'), 512, .74, 'squircle');
  await render(path.join(OUT, 'icon-192.png'), 192, .74, 'squircle');
    /* the plain white logo for the "now playing" notification, 24dp */
  for (const [d, k] of [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]])
    await render(path.join(OUT, 'stat', 'drawable-' + d, 'ic_stat_cyphonic.png'), 24 * k, 1, 'none', true);
  await b.close();
  console.log('icons written to ' + OUT);
})();
