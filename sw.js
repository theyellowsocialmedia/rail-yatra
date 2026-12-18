// Offline support: the game shell is cached on install, sounds as they are first played.
const CACHE = 'rail-yatra-v2';
const SHELL = ['./', 'index.html', 'main.js', 'progression.js', 'world.js', 'track.js', 'train.js', 'geo.js', 'data.js',
  'vendor/three.module.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'sounds/manifest.json'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.origin !== location.origin) {           // web fonts: use the network, fall back to the cache
    e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
    return;
  }
  // own files: network first so updates arrive, cache when offline
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
