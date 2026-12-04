// ==============================================================================
// ARTS ALIVE 2026 - Unified Judge Adjudication Service Worker
// Offline resiliency, app-shell caching, and standalone PC/Mobile PWA support
// ==============================================================================

const CACHE_NAME = 'artsalive-judge-v1';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './manifest.json',
  './square.png',
  './arts_alive_brand.png',
  './ARTS_ALIVE_LOGO.png',
  './arts-alive-logo-white.png',
  './css/base.css',
  './css/components.css',
  './css/timer.css',
  './css/judge-native.css',
  './js/config.js',
  './js/supabase.js',
  './js/timer-engine.js',
  './js/pdf-engine.js',
  './js/rules-engine.js',
  './js/custom-select.js',
  './js/judge.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE).catch((err) => {
        console.warn('[Judge SW] Non-critical asset cache failure:', err);
      });
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((name) => {
          if (name !== CACHE_NAME) {
            return caches.delete(name);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (!event.request || !event.request.url || event.request.url.startsWith('file:')) {
    return;
  }

  const url = new URL(event.request.url);

  if (url.protocol === 'file:' || event.request.method !== 'GET' || url.hostname.includes('supabase.co')) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200 && url.origin === self.location.origin) {
          const responseClone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseClone);
          });
        }
        return networkResponse;
      })
      .catch(() => {
        return caches.match(event.request).then((cachedResponse) => {
          if (cachedResponse) return cachedResponse;
          if (event.request.mode === 'navigate') {
            return caches.match('./index.html');
          }
        });
      })
  );
});
