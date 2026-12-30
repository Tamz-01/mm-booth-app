// Keeps a copy of the pages on the phone so the app still opens without internet.
// The newest version is always tried first. Database calls are never stored here.
const CACHE = 'mm-booth-1';
const FILES = ['./', 'index.html', 'css/app.css', 'manifest.webmanifest', 'icons/icon-192.png',
  'js/booth.js', 'js/api.js', 'js/calc.js', 'js/config.js', 'js/lo.js'];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)));
});
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  const font = /fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (e.request.method !== 'GET' || (url.origin !== location.origin && !font)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(e.request, { ignoreSearch: !font });
    if (font && saved) return saved;
    const fresh = fetch(e.request).then(r => {
      if (r.ok || r.type === 'opaque') cache.put(font ? e.request : url.origin + url.pathname, r.clone());
      return r;
    });
    if (!saved) return fresh;
    // on a very slow line, do not keep staff waiting for a newer copy
    const slow = new Promise(ok => setTimeout(ok, 4000, saved));
    return Promise.race([fresh.catch(() => saved), slow]);
  })());
});
