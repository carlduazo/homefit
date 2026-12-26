const CACHE = 'homefit-v10';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png',
  'img/armcircle-0.jpg','img/armcircle-1.jpg','img/bwsquat-0.jpg','img/bwsquat-1.jpg','img/curl-0.jpg','img/curl-1.jpg','img/deadbug-0.jpg','img/deadbug-1.jpg','img/floor-0.jpg','img/floor-1.jpg','img/goblet-0.jpg','img/goblet-1.jpg','img/hipstretch-0.jpg','img/hipstretch-1.jpg','img/lunge-0.jpg','img/lunge-1.jpg','img/plank-0.jpg','img/plank-1.jpg','img/press-0.jpg','img/press-1.jpg','img/rdl-0.jpg','img/rdl-1.jpg','img/revcrunch-0.jpg','img/revcrunch-1.jpg','img/row-0.jpg','img/row-1.jpg','img/shrug-0.jpg','img/shrug-1.jpg','img/shstretch-0.jpg','img/shstretch-1.jpg'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
// Serve from cache instantly (works offline), refresh the cache in the background so updates arrive on the next open.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(
    caches.match(e.request).then(hit => {
      const net = fetch(e.request).then(res => {
        if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
        return res;
      }).catch(() => hit || caches.match('index.html'));
      return hit || net;
    })
  );
});
