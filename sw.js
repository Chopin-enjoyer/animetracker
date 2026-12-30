// Lets the app open without a connection. `web/build.sh` fills in the version and the file list.
const CACHE = 'app-9844ef9b4e84';
const FILES = ['./', './app.js', './config.js', './engine/engine.js', './engine/engine_bg.wasm', './icon-192.png', './icon-512.png', './icon-maskable.png', './icon.svg', './index.html', './manifest.webmanifest', './style.css', './worker.js'];
const COVERS = 'covers';
const MOST_COVERS = 800;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('app-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin === location.origin) {
    e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(hit => hit || fetch(e.request)));
  } else if (url.hostname === 's4.anilist.co') {
    e.respondWith(cover(e.request));
  }
});

async function cover(request) {
  const cache = await caches.open(COVERS);
  const hit = await cache.match(request.url);
  if (hit) return hit;
  const answer = await fetch(request.url, { mode: 'cors', credentials: 'omit' }).catch(() => fetch(request));
  // Only readable answers: browsers count unreadable ones as several megabytes each.
  if (answer.ok && answer.type === 'cors') {
    await cache.put(request.url, answer.clone()).catch(() => {});
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - MOST_COVERS)).map(k => cache.delete(k)));
  }
  return answer;
}
