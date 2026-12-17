/**
 * Playmaker Service Worker (sw.js)
 * Caching strategy:
 *  - Network-First with localized offline fallback for HTML navigation
 *  - Network-First with pathname cache fallback and structured HTTP 503 for dynamic JSON/CSV data
 *  - Exact query-keyed Cache-First with network fallback for static assets and /games/catalog/ shards
 */

const CACHE_NAME = 'playmaker-v15';
const PRECACHE_ASSETS = [
  './',
  './index.html',
  './es/',
  './offline.html',
  './es/offline.html',
  './manifest.json',
  './favicon.ico',
  './assets/favicon.png',
  './assets/favicon-192.png',
  './games/tailwind.min.css?v=15',
  './games/footy-ui.min.css?v=15',
  './games/footy-i18n.min.js?v=15',
  './games/footy-ui.min.js?v=15',
  './games/footy-lobby.min.js?v=15'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(PRECACHE_ASSETS).catch((err) => {
        console.warn('[SW] Pre-caching partial failure:', err);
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
  const request = event.request;

  // Ignore non-GET or chrome-extension / non-http requests
  if (request.method !== 'GET' || !request.url.startsWith('http')) {
    return;
  }

  const url = new URL(request.url);

  // Let the browser handle cross-origin requests directly (analytics, fonts, APIs)
  if (url.origin !== self.location.origin) {
    return;
  }

  // Versioned catalog shards under /games/catalog/ are immutable -> Cache-First
  const isCatalogShard = url.pathname.includes('/games/catalog/') && url.pathname.endsWith('.json');

  // 1. Network-First for HTML navigations and document requests
  const isNavigation = request.mode === 'navigate' ||
                       request.destination === 'document' ||
                       url.pathname.endsWith('.html');

  if (isNavigation) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const responseClone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, responseClone));
          }
          return response;
        })
        .catch(() => {
          return caches.match(request).then((cached) => {
            if (cached) {
              return cached;
            }
            const isEsRoute = url.pathname === '/es' || url.pathname.startsWith('/es/');
            const offlineFallbackUrl = isEsRoute ? './es/offline.html' : './offline.html';
            return caches.match(offlineFallbackUrl).then((fallback) => {
              if (fallback) {
                return fallback;
              }
              return new Response('Offline', {
                status: 503,
                statusText: 'Service Unavailable',
                headers: { 'Content-Type': 'text/plain; charset=utf-8' }
              });
            });
          });
        })
    );
    return;
  }

  // 2. Network-First for dynamic JSON/CSV data (excluding immutable catalog shards)
  const isData = !isCatalogShard && (
                 url.pathname.endsWith('.json') ||
                 url.pathname.endsWith('.csv'));

  if (isData) {
    const canonicalDataKey = url.origin + url.pathname;
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const responseClone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(canonicalDataKey, responseClone));
          }
          return response;
        })
        .catch(() => {
          return caches.match(request).then((exactCached) => {
            if (exactCached) {
              return exactCached;
            }
            return caches.match(canonicalDataKey);
          }).then((cached) => {
            if (cached) {
              return cached;
            }
            if (url.pathname.endsWith('.json')) {
              return new Response(
                JSON.stringify({ error: 'offline', message: 'Network unavailable and no cached data found.' }),
                {
                  status: 503,
                  statusText: 'Service Unavailable',
                  headers: { 'Content-Type': 'application/json; charset=utf-8' }
                }
              );
            }
            return new Response('Service Unavailable: offline and no cached CSV data found.', {
              status: 503,
              statusText: 'Service Unavailable',
              headers: { 'Content-Type': 'text/plain; charset=utf-8' }
            });
          });
        })
    );
    return;
  }

  // 3. Exact query-keyed Cache-First for static assets (CSS, JS, images, fonts) and /games/catalog/ JSON shards
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      if (cachedResponse) {
        if (!isCatalogShard) {
          // Fetch in background to revalidate non-immutable static assets
          fetch(request).then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              caches.open(CACHE_NAME).then((cache) => cache.put(request, networkResponse));
            }
          }).catch(() => {});
        }
        return cachedResponse;
      }

      return fetch(request).then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200) {
          const responseClone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, responseClone));
        }
        return networkResponse;
      }).catch(() => {
        if (isCatalogShard) {
          return new Response(
            JSON.stringify({ error: 'offline', message: 'Catalog shard unavailable offline.' }),
            {
              status: 503,
              statusText: 'Service Unavailable',
              headers: { 'Content-Type': 'application/json; charset=utf-8' }
            }
          );
        }
        return new Response('Offline', {
          status: 503,
          statusText: 'Service Unavailable',
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      });
    })
  );
});
