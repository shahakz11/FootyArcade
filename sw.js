/**
 * Playmaker Service Worker (sw.js)
 * Caching strategy:
 *  - Network-First with localized offline fallback for HTML navigation
 *  - Network-First keyed by canonical pathname for games.json
 *  - Stale-While-Revalidate keyed by canonical pathname for /games/puzzles/ JSONs and /games/league-packs/ manifests
 *  - Network-First with pathname cache fallback and structured HTTP 503 for dynamic JSON/CSV data
 *  - Stale-While-Revalidate for https://fonts.googleapis.com CSS stylesheets
 *  - Cache-First for immutable https://fonts.gstatic.com WOFF2 font files
 *  - Exact query-keyed Cache-First with network fallback for static assets and /games/catalog/ shards
 */

const CACHE_NAME = 'playmaker-v229';
const PRECACHE_ASSETS = [
  './offline.html',
  './es/offline.html',
  './pt/offline.html',
  './manifest.json',
  './es/manifest.json',
  './pt/manifest.json',
  './favicon.ico',
  './assets/favicon-192.png',
  './games/tailwind.min.css?v=229',
  './games/footy-ui.min.css?v=229',
  './games/fonts/material-symbols-outlined.woff2?v=229',
  './games/footy-i18n-shell.en.min.js?v=229',
  './games/footy-i18n-shell.es.min.js?v=229',
  './games/footy-i18n-shell.pt.min.js?v=229',
  './games/footy-shell.min.js?v=229',
  './games/footy-ui.min.js?v=229',
  './games/chunks/chunk-7FHDMKOI.js',
  './games/chunks/chunk-DSUES6BP.js',
  './games/chunks/chunk-FWWD7NFM.js',
  './games/chunks/chunk-K2CNC35N.js',
  './games/chunks/chunk-L5NNIYO5.js',
  './games/chunks/chunk-LRO5U376.js',
  './games/chunks/chunk-TNX2WZG2.js',
  './games/chunks/chunk-W6CXWXHT.js',
  './games/chunks/chunk-YSBPHTJZ.js',
  './games/chunks/delegated-analytics-2YHIKOD5.js',
  './games/chunks/focus-handoff-5OFSIZOY.js',
  './games/chunks/header-overflow-YH5BPS3I.js',
  './games/footy-lobby.min.js?v=229',
  './games/footy-sfx.min.js?v=229',
];
const CRITICAL_PRECACHE_ASSETS = new Set([
  './offline.html',
  './es/offline.html',
  './pt/offline.html',
]);

function getCanonicalHtmlPathname(pathname) {
  return pathname.replace(/^(\/(?:(?:es|pt)\/)?games\/[a-z0-9_-]+)_(?:p|d)\d+\.html$/, '$1.html');
}

function isGamesCatalogPathname(pathname) {
  return pathname === '/games.json' || pathname.endsWith('/games.json');
}

function trackCacheWrite(event, promise) {
  if (typeof event.waitUntil === 'function') {
    event.waitUntil(promise.catch(() => {}));
  }
  return promise;
}

function isCacheableResponse(response) {
  return Boolean(response && response.status === 200 && !response.redirected);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return Promise.allSettled(
        PRECACHE_ASSETS.map((asset) =>
          fetch(asset, { cache: 'reload' }).then((response) => {
            if (!response || response.status !== 200) {
              throw new Error(
                `Failed to precache ${asset}: HTTP ${response ? response.status : 'no response'}`
              );
            }
            return cache.put(asset, response);
          })
        )
      ).then((results) => {
        const criticalFailures = [];
        results.forEach((result, index) => {
          if (result.status === 'rejected') {
            const asset = PRECACHE_ASSETS[index];
            console.warn(`[SW] Pre-cache failed for ${asset}:`, result.reason);
            if (CRITICAL_PRECACHE_ASSETS.has(asset)) {
              criticalFailures.push(asset);
            }
          }
        });
        if (criticalFailures.length > 0) {
          throw new Error(`[SW] Critical precache assets failed: ${criticalFailures.join(', ')}`);
        }
        return self.skipWaiting();
      });
    })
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

const DAILY_PACK_BATCH_SIZE = 4;

function formatCacheDailyPackError(err) {
  if (!err) return 'CacheError';
  const name = typeof err.name === 'string' ? err.name.trim() : '';
  const message = typeof err.message === 'string' ? err.message.trim() : '';
  if (name && message && !message.startsWith(name)) {
    return `${name}: ${message}`;
  }
  return name || message || String(err);
}

function isCatalogSeedPathname(pathname) {
  return (
    typeof pathname === 'string' &&
    pathname.includes('/games/catalog/') &&
    pathname.endsWith('/_seed.json')
  );
}

async function handleCacheDailyPack(data, event) {
  const rawUrls = Array.isArray(data.urls) ? data.urls : [];
  const dateKey = typeof data.dateKey === 'string' ? data.dateKey : '';
  const seen = new Set();
  const normalized = [];

  for (const raw of rawUrls) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    let parsed;
    try {
      parsed = new URL(raw, self.location.origin);
    } catch {
      continue;
    }
    if (
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      parsed.origin !== self.location.origin
    ) {
      continue;
    }
    if (seen.has(parsed.href)) continue;
    seen.add(parsed.href);
    normalized.push(parsed);
  }

  let cachedCount = 0;
  let error = '';
  if (normalized.length > 0) {
    try {
      const cache = await caches.open(CACHE_NAME);
      for (let i = 0; i < normalized.length; i += DAILY_PACK_BATCH_SIZE) {
        const batch = normalized.slice(i, i + DAILY_PACK_BATCH_SIZE);
        const results = await Promise.allSettled(
          batch.map(async (urlObj) => {
            const isHtml = urlObj.pathname.endsWith('.html') || urlObj.pathname.endsWith('/');
            const isGamesCatalog = isGamesCatalogPathname(urlObj.pathname);
            const isCatalogSeed = isCatalogSeedPathname(urlObj.pathname);
            const isDailyMutable = isHtml || isGamesCatalog;
            const canonicalSeedKey = isCatalogSeed ? urlObj.origin + urlObj.pathname : null;
            const cacheKey = isHtml
              ? urlObj.origin + getCanonicalHtmlPathname(urlObj.pathname)
              : isGamesCatalog
                ? urlObj.origin + urlObj.pathname
                : urlObj.href;
            if (!isDailyMutable) {
              const existing = await cache.match(cacheKey);
              if (existing && existing.status === 200) {
                if (canonicalSeedKey && cacheKey !== canonicalSeedKey) {
                  const canonicalExisting = await cache.match(canonicalSeedKey);
                  if (!canonicalExisting) {
                    await cache.put(canonicalSeedKey, existing.clone());
                  }
                }
                return true;
              }
            }
            const response = await fetch(
              urlObj.href,
              isDailyMutable ? { cache: 'no-cache' } : undefined
            );
            if (!response || response.status !== 200) {
              return false;
            }
            if (canonicalSeedKey && cacheKey !== canonicalSeedKey) {
              await cache.put(cacheKey, response.clone());
              await cache.put(canonicalSeedKey, response);
            } else {
              await cache.put(cacheKey, response);
            }
            return true;
          })
        );
        for (const result of results) {
          if (result.status === 'fulfilled' && result.value === true) {
            cachedCount += 1;
          } else if (result.status === 'rejected' && !error) {
            error = formatCacheDailyPackError(result.reason);
          }
        }
      }
    } catch (err) {
      error = formatCacheDailyPackError(err);
    }
  }

  const payload = {
    type: 'DAILY_PACK_STATUS',
    cachedCount,
    totalCount: normalized.length,
    ready: !error && normalized.length > 0 && cachedCount === normalized.length,
    dateKey,
  };
  if (error) {
    payload.error = error;
  }
  if (event.ports && event.ports[0] && typeof event.ports[0].postMessage === 'function') {
    event.ports[0].postMessage(payload);
  } else if (event.source && typeof event.source.postMessage === 'function') {
    event.source.postMessage(payload);
  }
}

self.addEventListener('message', (event) => {
  const data = event && event.data;
  if (!data || data.type !== 'CACHE_DAILY_PACK') {
    return;
  }
  const work = handleCacheDailyPack(data, event);
  if (typeof event.waitUntil === 'function') {
    event.waitUntil(work.catch(() => {}));
  }
});

const DEFAULT_PUSH_ICON = '/assets/favicon-192.png';
const PUSH_API_ORIGIN = 'https://push.playmaker.best';
const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function decodeBase64UrlToUint8Array(base64String) {
  const clean = String(base64String || '')
    .trim()
    .replace(/=+$/, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  if (!clean) return new Uint8Array(0);
  if (typeof atob === 'function') {
    const padding = '='.repeat((4 - (clean.length % 4)) % 4);
    const raw = atob((clean + padding).replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) {
      out[i] = raw.charCodeAt(i);
    }
    return out;
  }
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const val = BASE64URL_ALPHABET.indexOf(clean[i]);
    if (val === -1) return new Uint8Array(0);
    buffer = (buffer << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >>> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

function toKeyUint8Array(value) {
  if (!value) return null;
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  return null;
}

function applicationServerKeysMatch(existingKey, expectedBytes) {
  const existingBytes = toKeyUint8Array(existingKey);
  if (!existingBytes || !expectedBytes || existingBytes.length === 0) return false;
  if (existingBytes.length !== expectedBytes.length) return false;
  for (let i = 0; i < expectedBytes.length; i += 1) {
    if (existingBytes[i] !== expectedBytes[i]) return false;
  }
  return true;
}

function serializePushSubscription(sub) {
  const json = sub && typeof sub.toJSON === 'function' ? sub.toJSON() : null;
  const endpoint = String((json && json.endpoint) || (sub && sub.endpoint) || '').trim();
  const p256dh = String((json && json.keys && json.keys.p256dh) || '').trim();
  const auth = String((json && json.keys && json.keys.auth) || '').trim();
  return { endpoint, keys: { p256dh, auth } };
}

function resolvePushApiOrigin() {
  const override =
    typeof self.__FA_PUSH_API_URL__ === 'string' ? self.__FA_PUSH_API_URL__.trim() : '';
  return (override || PUSH_API_ORIGIN).replace(/\/+$/, '');
}

const PUSH_DEFAULT_COPY = {
  en: {
    title: 'Playmaker Daily Kickoff ⚽',
    body: "Today's 14 daily football puzzles are live before the 00:00 UTC reset.",
    url: '/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
    prefix: '/',
  },
  es: {
    title: 'Playmaker · Retos Diarios ⚽',
    body: 'Los 14 juegos diarios de fútbol ya están listos antes del reinicio 00:00 UTC.',
    url: '/es/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
    prefix: '/es/',
  },
  pt: {
    title: 'Playmaker · Desafios Diários ⚽',
    body: 'Os 14 jogos diários de futebol já estão no ar antes do reinício às 00:00 UTC.',
    url: '/pt/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
    prefix: '/pt/',
  },
};

const NON_DEFAULT_PUSH_LOCALES = Object.keys(PUSH_DEFAULT_COPY).filter((code) => code !== 'en');

function normalizePushLocale(rawLocale) {
  if (typeof rawLocale !== 'string') return 'en';
  const base = rawLocale.trim().toLowerCase().split(/[-_]/)[0];
  return Object.prototype.hasOwnProperty.call(PUSH_DEFAULT_COPY, base) ? base : 'en';
}

function matchesPushLocalePath(pathname, locale) {
  const normalized = normalizePushLocale(locale);
  if (normalized !== 'en') {
    const root = `/${normalized}`;
    return pathname === root || pathname.startsWith(`${root}/`);
  }
  return !NON_DEFAULT_PUSH_LOCALES.some((code) => {
    const root = `/${code}`;
    return pathname === root || pathname.startsWith(`${root}/`);
  });
}

function isActiveGameRoute(pathname) {
  const p = String(pathname || '');
  if (/^\/(?:(?:es|pt)\/)?games\/[^/]+(?:\.html)?$/i.test(p)) {
    return true;
  }
  const normalized = p.replace(/\/+$/, '').replace(/\/index\.html$/i, '');
  return /^\/(?:leagues|(?:es|pt)\/ligas)\/[^/]+\/[^/]+$/i.test(normalized);
}

function isLobbyRoute(pathname) {
  const p = String(pathname || '/');
  return /^\/(?:(?:es|pt)(?:\/(?:index\.html)?)?|index\.html)?$/i.test(p);
}

function resolveSafePushAssetPath(rawPath, fallback = DEFAULT_PUSH_ICON) {
  if (typeof rawPath !== 'string') return fallback;
  const candidate = rawPath.trim();
  if (
    !candidate ||
    !candidate.startsWith('/') ||
    candidate.startsWith('//') ||
    candidate.includes('\\')
  ) {
    return fallback;
  }
  try {
    const parsed = new URL(candidate, self.location.origin);
    if (parsed.origin === self.location.origin) {
      return candidate;
    }
  } catch {
    // Fall back to default same-origin icon below
  }
  return fallback;
}

function resolveSafePushUrl(rawUrl, locale) {
  const normalized = normalizePushLocale(locale);
  const fallback =
    (PUSH_DEFAULT_COPY[normalized] && PUSH_DEFAULT_COPY[normalized].url) ||
    PUSH_DEFAULT_COPY.en.url;
  const candidate = typeof rawUrl === 'string' && rawUrl.trim() ? rawUrl.trim() : fallback;
  try {
    const parsed = new URL(candidate, self.location.origin);
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      parsed.origin === self.location.origin
    ) {
      return parsed.href;
    }
  } catch {
    // Fall back to localized lobby URL below
  }
  return new URL(fallback, self.location.origin).href;
}

function buildPushLaunchUrl(rawUrl, locale) {
  const safeHref = resolveSafePushUrl(rawUrl, locale);
  try {
    const parsed = new URL(safeHref);
    if (isLobbyRoute(parsed.pathname) && !parsed.searchParams.has('next_unplayed')) {
      parsed.searchParams.set('next_unplayed', '1');
    }
    return parsed.href;
  } catch {
    return safeHref;
  }
}

self.addEventListener('push', (event) => {
  let payload = {};
  if (event && event.data) {
    try {
      payload = event.data.json() || {};
    } catch {
      try {
        const text = typeof event.data.text === 'function' ? event.data.text() : '';
        if (text) payload = { body: text };
      } catch {
        payload = {};
      }
    }
  }

  const locale = normalizePushLocale(payload && payload.locale);
  const defaults = PUSH_DEFAULT_COPY[locale] || PUSH_DEFAULT_COPY.en;
  const title =
    typeof payload.title === 'string' && payload.title.trim()
      ? payload.title.trim()
      : defaults.title;
  const body =
    typeof payload.body === 'string' && payload.body.trim() ? payload.body.trim() : defaults.body;
  const targetUrl = resolveSafePushUrl(payload.url, locale);
  const icon = resolveSafePushAssetPath(payload.icon, DEFAULT_PUSH_ICON);
  const badge = resolveSafePushAssetPath(payload.badge, DEFAULT_PUSH_ICON);
  const tag =
    typeof payload.tag === 'string' && payload.tag.trim()
      ? payload.tag.trim()
      : 'playmaker-daily-reminder';

  const work =
    self.registration && typeof self.registration.showNotification === 'function'
      ? self.registration.showNotification(title, {
          body,
          icon,
          badge,
          tag,
          renotify: false,
          data: {
            url: targetUrl,
            locale,
          },
        })
      : Promise.resolve();

  if (event && typeof event.waitUntil === 'function') {
    event.waitUntil(work);
  }
});

self.addEventListener('notificationclick', (event) => {
  const notification = event && event.notification;
  if (notification && typeof notification.close === 'function') {
    notification.close();
  }

  const data = (notification && notification.data) || {};
  const locale = normalizePushLocale(data.locale);
  const launchUrl = buildPushLaunchUrl(data.url, locale);
  const localePrefix = (PUSH_DEFAULT_COPY[locale] && PUSH_DEFAULT_COPY[locale].prefix) || '/';

  const work = (async () => {
    if (self.clients && typeof self.clients.matchAll === 'function') {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      const sameOrigin = Array.isArray(windowClients)
        ? windowClients.filter((client) => {
            try {
              return new URL(client.url).origin === self.location.origin;
            } catch {
              return false;
            }
          })
        : [];
      const matchingClient = sameOrigin.find((client) => {
        try {
          const p = new URL(client.url).pathname;
          return matchesPushLocalePath(p, locale);
        } catch {
          return false;
        }
      });

      if (matchingClient) {
        let onActiveGame;
        try {
          onActiveGame = isActiveGameRoute(new URL(matchingClient.url).pathname);
        } catch {
          onActiveGame = false;
        }
        if (!onActiveGame && typeof matchingClient.navigate === 'function') {
          try {
            await matchingClient.navigate(launchUrl);
          } catch {
            // Focus existing client even if navigate is unavailable or rejected
          }
        }
        if (typeof matchingClient.focus === 'function') {
          return matchingClient.focus();
        }
        return matchingClient;
      }
    }

    if (self.clients && typeof self.clients.openWindow === 'function') {
      return self.clients.openWindow(launchUrl || buildPushLaunchUrl(localePrefix, locale));
    }
    return null;
  })();

  if (event && typeof event.waitUntil === 'function') {
    event.waitUntil(work);
  }
});

self.addEventListener('pushsubscriptionchange', (event) => {
  const work = (async () => {
    const apiOrigin = resolvePushApiOrigin();
    let vapidPublicKey = '';
    try {
      const configRes = await fetch(`${apiOrigin}/api/push/config`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (configRes && configRes.ok && typeof configRes.json === 'function') {
        const configData = await configRes.json();
        vapidPublicKey =
          typeof configData?.vapidPublicKey === 'string' ? configData.vapidPublicKey.trim() : '';
      }
    } catch {
      return;
    }

    const expectedKeyBytes = decodeBase64UrlToUint8Array(vapidPublicKey);
    if (!vapidPublicKey || expectedKeyBytes.length === 0) {
      return;
    }

    let newSub = (event && event.newSubscription) || null;
    let serialized = serializePushSubscription(newSub);
    const hasValidNewSub =
      Boolean(serialized.endpoint && serialized.keys.p256dh && serialized.keys.auth) &&
      applicationServerKeysMatch(
        newSub && newSub.options ? newSub.options.applicationServerKey : null,
        expectedKeyBytes
      );

    if (!hasValidNewSub) {
      if (newSub && typeof newSub.unsubscribe === 'function') {
        try {
          await newSub.unsubscribe();
        } catch {
          // Proceed with fresh subscribe even if stale unsubscribe fails
        }
      }
      const pushManager = self.registration && self.registration.pushManager;
      if (!pushManager || typeof pushManager.subscribe !== 'function') {
        return;
      }
      try {
        newSub = await pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: expectedKeyBytes,
        });
      } catch {
        return;
      }
      serialized = serializePushSubscription(newSub);
      if (!serialized.endpoint || !serialized.keys.p256dh || !serialized.keys.auth) {
        return;
      }
    }

    const oldEndpoint = String(
      (event && event.oldSubscription && event.oldSubscription.endpoint) || ''
    ).trim();
    if (!oldEndpoint) {
      return;
    }

    let rotateRes;
    try {
      rotateRes = await fetch(`${apiOrigin}/api/push/rotate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          oldEndpoint,
          endpoint: serialized.endpoint,
          keys: serialized.keys,
        }),
      });
    } catch {
      return;
    }

    if (!rotateRes || !rotateRes.ok) {
      return;
    }

    if (self.clients && typeof self.clients.matchAll === 'function') {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      if (Array.isArray(windowClients)) {
        for (const client of windowClients) {
          try {
            if (
              new URL(client.url).origin === self.location.origin &&
              typeof client.postMessage === 'function'
            ) {
              client.postMessage({
                type: 'PUSH_SUBSCRIPTION_ROTATED',
                endpoint: serialized.endpoint,
                oldEndpoint,
              });
            }
          } catch {
            // Ignore clients with invalid URLs or closed message ports
          }
        }
      }
    }
  })();

  if (event && typeof event.waitUntil === 'function') {
    event.waitUntil(work.catch(() => {}));
  }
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
                trackCacheWrite(event, cache.put(request, networkResponse.clone()));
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
                trackCacheWrite(event, cache.put(request, networkResponse.clone()));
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

  // Versioned catalog/pool shards under /games/catalog/ and /games/pools/,
  // and content-hashed esbuild ESM chunks under /games/chunks/ are immutable -> Cache-First without
  // background revalidation.
  // Published puzzle JSONs under /games/puzzles/ and /games/league-packs/ manifests (index.json)
  // use canonical-pathname Stale-While-Revalidate so VAR overrides and daily fixes reach returning
  // players without query-string cache fragmentation. /games/league-packs/ chunks/pools skip
  // background revalidation only when versioned (?v=...).
  const isCatalogShard =
    (url.pathname.includes('/games/catalog/') || url.pathname.includes('/games/pools/')) &&
    url.pathname.endsWith('.json');
  const isPuzzleJson = url.pathname.includes('/games/puzzles/') && url.pathname.endsWith('.json');
  const isImmutableChunk = url.pathname.includes('/games/chunks/') && url.pathname.endsWith('.js');
  const isLeaguePackJson =
    url.pathname.includes('/games/league-packs/') && url.pathname.endsWith('.json');
  const isLeaguePackManifest = isLeaguePackJson && url.pathname.endsWith('/index.json');

  // 1. Network-First for HTML navigations and document requests
  const isNavigation =
    request.mode === 'navigate' ||
    request.destination === 'document' ||
    url.pathname.endsWith('.html');

  if (isNavigation) {
    const canonicalHtmlKey = url.origin + getCanonicalHtmlPathname(url.pathname);
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (isCacheableResponse(response)) {
            const responseClone = response.clone();
            trackCacheWrite(
              event,
              caches.open(CACHE_NAME).then((cache) => cache.put(canonicalHtmlKey, responseClone))
            );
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
              return caches.match(canonicalHtmlKey);
            })
            .then((cached) => {
              if (cached) {
                return cached;
              }
              const isEsRoute = url.pathname === '/es' || url.pathname.startsWith('/es/');
              const isPtRoute = url.pathname === '/pt' || url.pathname.startsWith('/pt/');
              const offlineFallbackUrl = isEsRoute
                ? './es/offline.html'
                : isPtRoute
                  ? './pt/offline.html'
                  : './offline.html';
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

  // 2a. Network-First keyed by canonical pathname for games.json so UTC midnight rollovers
  // serve fresh daily catalog metadata immediately while preserving offline cache fallback.
  const isGamesCatalog = isGamesCatalogPathname(url.pathname);

  if (isGamesCatalog) {
    const canonicalCatalogKey = url.origin + url.pathname;
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (isCacheableResponse(networkResponse)) {
            const responseClone = networkResponse.clone();
            trackCacheWrite(
              event,
              caches.open(CACHE_NAME).then((cache) => cache.put(canonicalCatalogKey, responseClone))
            );
          }
          return networkResponse;
        })
        .catch(() => {
          return caches.open(CACHE_NAME).then((cache) =>
            cache.match(canonicalCatalogKey).then((cachedResponse) => {
              if (cachedResponse) {
                return cachedResponse;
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
            })
          );
        })
    );
    return;
  }

  // 2b. Stale-While-Revalidate keyed by canonical pathname for league-pack index.json manifests and /games/puzzles/ JSONs
  if (isLeaguePackManifest || isPuzzleJson) {
    const canonicalSwrKey = url.origin + url.pathname;
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) => {
        return cache.match(canonicalSwrKey).then((cachedResponse) => {
          const networkFetch = fetch(request)
            .then((networkResponse) => {
              if (isCacheableResponse(networkResponse)) {
                trackCacheWrite(event, cache.put(canonicalSwrKey, networkResponse.clone()));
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

  // 3. Network-First for dynamic JSON/CSV data (excluding immutable catalog shards, puzzle archives, league-pack assets, and games.json)
  const isData =
    !isCatalogShard &&
    !isPuzzleJson &&
    !isLeaguePackJson &&
    (url.pathname.endsWith('.json') || url.pathname.endsWith('.csv'));

  if (isData) {
    const canonicalDataKey = url.origin + url.pathname;
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (isCacheableResponse(response)) {
            const responseClone = response.clone();
            trackCacheWrite(
              event,
              caches.open(CACHE_NAME).then((cache) => cache.put(canonicalDataKey, responseClone))
            );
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

  // 4. Exact query-keyed Cache-First for static assets (CSS, JS, images, fonts), /games/catalog/ shards, and versioned /games/league-packs/ chunks/pools
  //    For /games/catalog/*/_seed.json, fall back to a canonical pathname lookup on exact query miss so Offline Daily Pack seeds stay readable across asset version skew.
  const isVersionedAsset = url.searchParams.has('v');
  const isCatalogSeed = isCatalogSeedPathname(url.pathname);
  const canonicalSeedKey = isCatalogSeed ? url.origin + url.pathname : null;
  event.respondWith(
    caches
      .match(request)
      .then(
        (exactCached) =>
          exactCached || (canonicalSeedKey ? caches.match(canonicalSeedKey) : undefined)
      )
      .then((cachedResponse) => {
        if (cachedResponse) {
          if (!isCatalogShard && !isVersionedAsset && !isImmutableChunk) {
            // Fetch in background to revalidate non-immutable, unversioned static assets and unversioned league packs
            const bgRevalidate = fetch(request)
              .then((networkResponse) => {
                if (isCacheableResponse(networkResponse)) {
                  return caches
                    .open(CACHE_NAME)
                    .then((cache) => cache.put(request, networkResponse));
                }
              })
              .catch(() => {});
            if (typeof event.waitUntil === 'function') {
              event.waitUntil(bgRevalidate);
            }
          }
          return cachedResponse;
        }

        return fetch(request)
          .then((networkResponse) => {
            if (isCacheableResponse(networkResponse)) {
              const responseClone = networkResponse.clone();
              const canonicalClone =
                canonicalSeedKey && request.url !== canonicalSeedKey
                  ? networkResponse.clone()
                  : null;
              trackCacheWrite(
                event,
                caches.open(CACHE_NAME).then((cache) => {
                  const writeExact = cache.put(request, responseClone);
                  return canonicalClone
                    ? Promise.all([writeExact, cache.put(canonicalSeedKey, canonicalClone)])
                    : writeExact;
                })
              );
            }
            return networkResponse;
          })
          .catch(() => {
            if (isCatalogShard || isLeaguePackJson) {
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
