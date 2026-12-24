// Service worker — caches the app shell so the tracker works offline.
// Network-first for all requests: always try the network, fall back to cache.
const CACHE_NAME = 'ledger-v7';

const APP_SHELL = [
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.1/dist/umd/supabase.min.js',
  './',
  './index.html',
  './style.css',
  './lib.js',
  './sync.js',
  './auth.js',
  './chart.js',
  './calendar.js',
  './transactions.js',
  './goals.js',
  './supabase.js',
  './overview.js',
  './app.js',
  './icon.svg',
  './manifest.json'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL.map(url => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  if(event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if(url.origin !== location.origin && !APP_SHELL.includes(url.href)) return;

  event.respondWith(
    fetch(event.request)
      .then(res => {
        if(res.ok){
          const clone = res.clone();
          caches.open(CACHE_NAME).then(c => c.put(event.request, clone));
        }
        return res;
      })
      .catch(async () => {
        // Pages ask for lib.js?v=33, the shell is stored as lib.js.
        const saved = await caches.match(event.request) || await caches.match(event.request, { ignoreSearch: true });
        return saved || Response.error();
      })
  );
});

self.addEventListener('message', event => {
  if(event.data === 'skipWaiting') self.skipWaiting();
});
