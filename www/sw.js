/* web4: Cyren's page, kept on the device (web version only), so it opens at once and without internet. The newest page is fetched behind it and
   used at the next open. The sign-in page, the account, music data and sound are never kept. Off switch: the setting SW_OFF on the server.
   web1: CyPress lives at the same address and keeps copies of its own: only names that begin with 'cyren-' are ever deleted here. */
const C = 'cyren-1', PAGE = 'page';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => /^cyren-/.test(x) && x !== C).map(x => caches.delete(x)))).then(() => self.clients.claim()).then(() => fresh('./').catch(() => {}))
  .then(() => caches.open(C)).then(c => Promise.all(['fonts/inter-latin-wght-normal.woff2', 'fonts/fraunces-latin.woff2', 'logo-1.webp'].map(f => c.add(f).catch(() => {})))).catch(() => {})));
const tell = async t => { for (const c of await self.clients.matchAll({ includeUncontrolled: true })) c.postMessage({ cyren: t }); };
/* the page itself (the server marks it x-cyren-app); anything else in its place means this device is not signed in */
async function fresh(url, give) {
  const r = await fetch(url, { credentials: 'same-origin', cache: 'no-cache', signal: AbortSignal.timeout(60000) }), out = give ? r.clone() : null;
  if (r.ok) try { const c = await caches.open(C); if (r.headers.get('x-cyren-app')) await c.put(PAGE, r); else { await c.delete(PAGE); await tell('out'); } } catch (e) { /* a browser that keeps nothing */ }
  return out;
}
self.addEventListener('fetch', e => {
  const q = e.request, u = new URL(q.url), p = u.pathname.replace(/^\/Cyren\//, '');
  if (q.method !== 'GET' || u.origin !== location.origin || p === u.pathname) return;
  if (q.mode === 'navigate' && (p === '' || p === 'index.html')) {
    const c = caches.open(C).then(c => c.match(PAGE)).catch(() => null);
    e.respondWith(c.then(r => r || fresh(q.url, 1)));
    e.waitUntil(c.then(r => r ? fresh(q.url) : 0).catch(() => {}));
  } else if (/^(fonts|covers|globe)\/[\w-]+\.(woff2|webp|json)$|^logo-\d+\.webp$/.test(p) && !u.search) {
    /* a picture, font or table that changes gets a new name, so a kept one is always right */
    e.respondWith(caches.open(C).then(async c => { const h = await c.match(p); if (h) return h; const r = await fetch(q); if (r.ok) c.put(p, r.clone()).catch(() => {}); return r; }).catch(() => fetch(q)));
  }
});
