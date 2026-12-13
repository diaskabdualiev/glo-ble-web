// Offline cache for the site's own files. Nothing from other origins is cached or fetched.
// Bump VERSION whenever a file below changes.

const VERSION = 'glo-stats-v1';
const FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'css/components.css',
  'css/charts.css',
  'js/app.js',
  'js/ble.js',
  'js/charts.js',
  'js/demo.js',
  'js/dom.js',
  'js/i18n.js',
  'js/log.js',
  'js/protocol.js',
  'js/state.js',
  'js/stats.js',
  'js/store.js',
  'js/sync.js',
  'js/ui-cards.js',
  'js/ui-connect.js',
  'js/ui-data.js',
  'js/ui-device.js',
  'js/ui-settings.js',
  'js/ui-stats.js',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('glo-stats-') && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Network first (so updates arrive), cache as the offline fallback. Same-origin GET only.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          const path = url.pathname.replace(/\/+$/, '/');
          const own = FILES.some((f) => path.endsWith(f === './' ? '/' : '/' + f));
          if (own) caches.open(VERSION).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('index.html'))),
  );
});
