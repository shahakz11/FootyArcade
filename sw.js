/**
 * Playmaker Service Worker (sw.js)
 * Caching strategy:
 *  - Network-First with localized offline fallback for HTML navigation
 *  - Stale-While-Revalidate keyed by canonical pathname for games.json
 *  - Network-First with pathname cache fallback and structured HTTP 503 for dynamic JSON/CSV data
 *  - Stale-While-Revalidate for https://fonts.googleapis.com CSS stylesheets
 *  - Cache-First for immutable https://fonts.gstatic.com WOFF2 font files
 *  - Exact query-keyed Cache-First with network fallback for static assets and /games/catalog/ shards
 */

const CACHE_NAME = 'playmaker-v18';
const PRECACHE_ASSETS = [
  './',
  './es/',
  './games.json',
  './offline.html',
  './es/offline.html',
  './manifest.json',
  './favicon.ico',
  './assets/favicon.png',
  './assets/favicon-192.png',
  './games/tailwind.min.css?v=18',
  './games/footy-ui.min.css?v=18',
  './games/footy-i18n.min.js?v=18',
  './games/footy-ui.min.js?v=18',
  './games/footy-permalink.min.js?v=18',
  './games/footy-league-mode.min.js?v=18',
  './games/footy-engine-kit.min.js?v=18',
  './games/footy-top10-engine.min.js?v=18',
  './games/footy-lobby.min.js?v=18',
  './games/more_or_less.html',
  './es/games/more_or_less.html',
  './games/engines/more_or_less.min.js?v=18',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => {
        return cache.addAll(PRECACHE_ASSETS).catch((err) => {
          console.warn('[SW] Pre-caching partial failure:', err);
        });
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) => {
        return Promise.all(
          cacheNames.map((name) => {
            if (name !== CACHE_NAME) {
              return caches.delete(name);
            }
          })
        );
      })
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;

  // Ignore non-GET or chrome-extension / non-http requests
  if (request.method !== 'GET' || !request.url.startsWith('http')) {
    return;
  }

  const url = new URL(request.url);

  // Allowlist Google Fonts cross-origin caching; bypass all other cross-origin requests (analytics, APIs)
  if (url.origin === 'https://fonts.googleapis.com') {
    // Stale-While-Revalidate for Google Fonts CSS stylesheets
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) => {
        return cache.match(request).then((cachedResponse) => {
          const networkFetch = fetch(request)
            .then((networkResponse) => {
              if (
                networkResponse &&
                (networkResponse.status === 200 || networkResponse.type === 'opaque')
              ) {
                cache.put(request, networkResponse.clone());
              }
              return networkResponse;
            })
            .catch(() => null);

          if (cachedResponse) {
            if (typeof event.waitUntil === 'function') {
              event.waitUntil(networkFetch);
            }
            return cachedResponse;
          }

          return networkFetch.then((networkResponse) => {
            if (networkResponse) {
              return networkResponse;
            }
            return new Response('', {
              status: 503,
              statusText: 'Service Unavailable',
              headers: { 'Content-Type': 'text/css; charset=utf-8' },
            });
          });
        });
      })
    );
    return;
  }

  if (url.origin === 'https://fonts.gstatic.com') {
    // Cache-First for immutable Google Fonts WOFF2 font files
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) => {
        return cache.match(request).then((cachedResponse) => {
          if (cachedResponse) {
            return cachedResponse;
          }
          return fetch(request)
            .then((networkResponse) => {
              if (
                networkResponse &&
                (networkResponse.status === 200 || networkResponse.type === 'opaque')
              ) {
                cache.put(request, networkResponse.clone());
              }
              return networkResponse;
            })
            .catch(() => {
              return new Response('', {
                status: 503,
                statusText: 'Service Unavailable',
              });
            });
        });
      })
    );
    return;
  }

  // Let the browser handle all other cross-origin requests directly (analytics, APIs)
  if (url.origin !== self.location.origin) {
    return;
  }

  // Versioned catalog shards under /games/catalog/, published puzzle JSONs under /games/puzzles/,
  // and static league packs under /games/league-packs/ are immutable -> Cache-First
  const isCatalogShard =
    (url.pathname.includes('/games/catalog/') ||
      url.pathname.includes('/games/puzzles/') ||
      url.pathname.includes('/games/league-packs/')) &&
    url.pathname.endsWith('.json');

  // 1. Network-First for HTML navigations and document requests
  const isNavigation =
    request.mode === 'navigate' ||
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
                headers: { 'Content-Type': 'text/plain; charset=utf-8' },
              });
            });
          });
        })
    );
    return;
  }

  // 2. Stale-While-Revalidate keyed by canonical pathname for games.json
  const isGamesCatalog = url.pathname === '/games.json' || url.pathname.endsWith('/games.json');

  if (isGamesCatalog) {
    const canonicalCatalogKey = url.origin + url.pathname;
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) => {
        return cache.match(canonicalCatalogKey).then((cachedResponse) => {
          const networkFetch = fetch(request)
            .then((networkResponse) => {
              if (networkResponse && networkResponse.status === 200) {
                cache.put(canonicalCatalogKey, networkResponse.clone());
              }
              return networkResponse;
            })
            .catch(() => null);

          if (cachedResponse) {
            if (typeof event.waitUntil === 'function') {
              event.waitUntil(networkFetch);
            }
            return cachedResponse;
          }

          return networkFetch.then((networkResponse) => {
            if (networkResponse) {
              return networkResponse;
            }
            return new Response(
              JSON.stringify({
                error: 'offline',
                message: 'Network unavailable and no cached data found.',
              }),
              {
                status: 503,
                statusText: 'Service Unavailable',
                headers: { 'Content-Type': 'application/json; charset=utf-8' },
              }
            );
          });
        });
      })
    );
    return;
  }

  // 3. Network-First for dynamic JSON/CSV data (excluding immutable catalog shards and games.json)
  const isData =
    !isCatalogShard && (url.pathname.endsWith('.json') || url.pathname.endsWith('.csv'));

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
          return caches
            .match(request)
            .then((exactCached) => {
              if (exactCached) {
                return exactCached;
              }
              return caches.match(canonicalDataKey);
            })
            .then((cached) => {
              if (cached) {
                return cached;
              }
              if (url.pathname.endsWith('.json')) {
                return new Response(
                  JSON.stringify({
                    error: 'offline',
                    message: 'Network unavailable and no cached data found.',
                  }),
                  {
                    status: 503,
                    statusText: 'Service Unavailable',
                    headers: { 'Content-Type': 'application/json; charset=utf-8' },
                  }
                );
              }
              return new Response('Service Unavailable: offline and no cached CSV data found.', {
                status: 503,
                statusText: 'Service Unavailable',
                headers: { 'Content-Type': 'text/plain; charset=utf-8' },
              });
            });
        })
    );
    return;
  }

  // 4. Exact query-keyed Cache-First for static assets (CSS, JS, images, fonts), /games/catalog/ shards, /games/puzzles/ archive JSONs, and /games/league-packs/ packs
  const isVersionedAsset = url.searchParams.has('v');
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      if (cachedResponse) {
        if (!isCatalogShard && !isVersionedAsset) {
          // Fetch in background to revalidate non-immutable, unversioned static assets
          fetch(request)
            .then((networkResponse) => {
              if (networkResponse && networkResponse.status === 200) {
                caches.open(CACHE_NAME).then((cache) => cache.put(request, networkResponse));
              }
            })
            .catch(() => {});
        }
        return cachedResponse;
      }

      return fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseClone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, responseClone));
          }
          return networkResponse;
        })
        .catch(() => {
          if (isCatalogShard) {
            return new Response(
              JSON.stringify({ error: 'offline', message: 'Catalog shard unavailable offline.' }),
              {
                status: 503,
                statusText: 'Service Unavailable',
                headers: { 'Content-Type': 'application/json; charset=utf-8' },
              }
            );
          }
          return new Response('Offline', {
            status: 503,
            statusText: 'Service Unavailable',
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        });
    })
  );
});
