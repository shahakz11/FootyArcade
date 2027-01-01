'use strict';

/**
 * test_sw_lifecycle_and_caching.js — Service Worker Lifecycle & Caching Suite
 * ============================================================================
 * Verifies sw.js lifecycle handlers and caching strategies in an isolated Node.js VM:
 *  1. install: precaches every entry in PRECACHE_ASSETS under CACHE_NAME and calls skipWaiting().
 *  2. activate: deletes all stale caches != CACHE_NAME, keeps CACHE_NAME, and calls clients.claim().
 *  3. HTML navigation: Network-First caching with canonical key, offline cache replay,
 *     EN/ES offline fallback pages, and HTTP 503 when fallback is unavailable.
 *  4. Dynamic JSON/CSV, games.json, league-pack manifests & puzzle JSONs: Network-First for
 *     games.json and dynamic .json/.csv, canonical-pathname SWR for league-pack index.json and
 *     /games/puzzles/*.json (both versioned and unversioned), and structured HTTP 503 misses.
 *  5. Static assets: Cache-First with background revalidation for unversioned assets,
 *     no background revalidation for versioned (?v=...) or immutable catalog/pool/chunk assets,
 *     and HTTP 503 offline miss handling.
 *  6. Request filtering: ignores non-GET and non-HTTP requests.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.resolve(__dirname, '..');
const SW_CODE = fs.readFileSync(path.join(REPO_ROOT, 'sw.js'), 'utf8');

function createMockResponse(body, init = {}) {
  return {
    _body: body,
    status: init.status !== undefined ? init.status : 200,
    statusText: init.statusText || 'OK',
    headers: init.headers || {},
    type: init.type || 'basic',
    clone() {
      return Object.assign({}, this);
    },
  };
}

function createSwHarness(fetchImpl, options = {}) {
  const cachesByName = new Map();
  const listeners = {};
  const deletedCaches = [];
  let skipWaitingCalls = 0;
  let clientsClaimCalls = 0;

  if (options.initialCaches) {
    for (const [name, entries] of Object.entries(options.initialCaches)) {
      const store = new Map();
      for (const [k, v] of Object.entries(entries)) {
        store.set(k, v);
      }
      cachesByName.set(name, store);
    }
  }

  function getCacheMap(name) {
    if (!cachesByName.has(name)) {
      cachesByName.set(name, new Map());
    }
    return cachesByName.get(name);
  }

  const sandbox = {
    self: {
      location: { origin: 'https://playmaker.best' },
      skipWaiting() {
        skipWaitingCalls += 1;
        return Promise.resolve();
      },
      clients: {
        claim() {
          clientsClaimCalls += 1;
          return Promise.resolve();
        },
      },
      addEventListener(type, fn) {
        listeners[type] = fn;
      },
    },
    caches: {
      open: async (name) => {
        if (typeof options.cachesOpenImpl === 'function') {
          return options.cachesOpenImpl(name);
        }
        const store = getCacheMap(name);
        return {
          match: async (req) => store.get(typeof req === 'string' ? req : req.url) || undefined,
          put: async (req, res) => {
            if (typeof options.cachePutImpl === 'function') {
              return options.cachePutImpl(req, res, store);
            }
            store.set(typeof req === 'string' ? req : req.url, res);
          },
          addAll: async () => {},
        };
      },
      match: async (req) => {
        const key = typeof req === 'string' ? req : req.url;
        for (const store of cachesByName.values()) {
          if (store.has(key)) return store.get(key);
        }
        return undefined;
      },
      keys: async () => Array.from(cachesByName.keys()),
      delete: async (name) => {
        deletedCaches.push(name);
        return cachesByName.delete(name);
      },
    },
    fetch: fetchImpl,
    Response: function MockResponse(body, init) {
      return createMockResponse(body, init);
    },
    URL,
    Set,
    console: {
      warn() {},
      error() {},
      log() {},
    },
  };

  vm.runInNewContext(SW_CODE, sandbox, { filename: 'sw.js' });

  async function dispatchInstall() {
    let waitPromise = null;
    listeners.install({
      waitUntil(p) {
        waitPromise = p;
      },
    });
    assert.ok(waitPromise, 'install listener must call event.waitUntil');
    return waitPromise;
  }

  async function dispatchActivate() {
    let waitPromise = null;
    listeners.activate({
      waitUntil(p) {
        waitPromise = p;
      },
    });
    assert.ok(waitPromise, 'activate listener must call event.waitUntil');
    return waitPromise;
  }

  async function dispatchFetch(url, extraReq = {}) {
    let responsePromise = null;
    const waitUntilPromises = [];
    listeners.fetch({
      request: Object.assign(
        {
          method: 'GET',
          url,
          mode: 'cors',
          destination: '',
        },
        extraReq
      ),
      respondWith(p) {
        responsePromise = p;
      },
      waitUntil(p) {
        waitUntilPromises.push(p);
      },
    });
    const intercepted = responsePromise !== null;
    const response = intercepted ? await responsePromise : null;
    if (waitUntilPromises.length > 0) {
      await Promise.all(waitUntilPromises);
    }
    return { intercepted, response, waitUntilCount: waitUntilPromises.length };
  }

  async function dispatchMessage(data, msgOptions = {}) {
    const replies = [];
    const waitUntilPromises = [];
    const event = {
      data,
      waitUntil(p) {
        waitUntilPromises.push(p);
      },
    };
    if (msgOptions.usePort) {
      event.ports = [
        {
          postMessage(msg) {
            replies.push(msg);
          },
        },
      ];
      event.source = null;
    } else {
      event.source = {
        postMessage(msg) {
          replies.push(msg);
        },
      };
    }
    if (typeof listeners.message === 'function') {
      listeners.message(event);
    }
    if (waitUntilPromises.length > 0) {
      await Promise.all(waitUntilPromises);
    }
    return { replies, waitUntilCount: waitUntilPromises.length };
  }

  return {
    dispatchInstall,
    dispatchActivate,
    dispatchFetch,
    dispatchMessage,
    cachesByName,
    deletedCaches,
    getSkipWaitingCalls: () => skipWaitingCalls,
    getClientsClaimCalls: () => clientsClaimCalls,
  };
}

async function runTests() {
  const cacheNameMatch = SW_CODE.match(/const\s+CACHE_NAME\s*=\s*'([^']+)'/);
  assert.ok(cacheNameMatch, 'CACHE_NAME must be defined in sw.js');
  const activeCacheName = cacheNameMatch[1];

  const precacheMatch = SW_CODE.match(/const\s+PRECACHE_ASSETS\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(precacheMatch, 'PRECACHE_ASSETS must be defined in sw.js');
  const precacheAssets = [...precacheMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(precacheAssets.length >= 10, 'PRECACHE_ASSETS should list core app shell assets');

  // 1. install: precaches every asset in PRECACHE_ASSETS (including static footy-ui ESM chunks) and calls self.skipWaiting()
  {
    const footyUiMinCode = fs.readFileSync(
      path.join(__dirname, '..', 'games', 'footy-ui.min.js'),
      'utf8'
    );
    const staticChunks = [
      ...new Set(
        [...footyUiMinCode.matchAll(/(?:\bfrom|\bimport)\s*["']\.\/chunks\/([^"']+\.js)["']/g)].map(
          (m) => m[1]
        )
      ),
    ].sort();
    assert.ok(staticChunks.length >= 1, 'Expected at least one static chunk in footy-ui.min.js');
    for (const chunkName of staticChunks) {
      assert.ok(
        precacheAssets.includes(`./games/chunks/${chunkName}`),
        `PRECACHE_ASSETS must include static footy-ui.min.js chunk ./games/chunks/${chunkName}`
      );
    }

    const fetchedAssets = [];
    const fetchedOptions = [];
    let online = true;
    const harness = createSwHarness(async (asset, options) => {
      if (!online) throw new Error('Network offline');
      fetchedAssets.push(asset);
      fetchedOptions.push(options);
      return createMockResponse(`precached:${asset}`, { status: 200 });
    });

    await harness.dispatchInstall();
    const store = harness.cachesByName.get(activeCacheName);
    assert.ok(store, 'install must open active CACHE_NAME');
    assert.deepStrictEqual(
      fetchedAssets,
      precacheAssets,
      'install must fetch every precache asset'
    );
    for (let i = 0; i < precacheAssets.length; i += 1) {
      assert.strictEqual(
        fetchedOptions[i]?.cache,
        'reload',
        `install must pass { cache: 'reload' } to fetch for ${precacheAssets[i]}`
      );
    }
    for (const asset of precacheAssets) {
      assert.strictEqual(
        store.get(asset)._body,
        `precached:${asset}`,
        `Precached response missing for ${asset}`
      );
    }
    assert.strictEqual(harness.getSkipWaitingCalls(), 1, 'install must invoke self.skipWaiting()');

    // Simulate offline startup after lobby SW install: static chunk serves directly from precache with 0 network fetches
    online = false;
    const callsBeforeOfflineChunk = fetchedAssets.length;
    for (const chunkName of staticChunks) {
      const chunkUrl = `https://playmaker.best/games/chunks/${chunkName}`;
      store.set(chunkUrl, store.get(`./games/chunks/${chunkName}`));
      const offlineChunkRes = await harness.dispatchFetch(chunkUrl, { destination: 'script' });
      assert.strictEqual(offlineChunkRes.response.status, 200);
      assert.strictEqual(
        offlineChunkRes.response._body,
        `precached:./games/chunks/${chunkName}`,
        `Offline fetch for static chunk ${chunkName} must resolve from precache`
      );
    }
    assert.strictEqual(
      fetchedAssets.length,
      callsBeforeOfflineChunk,
      'Offline precached static chunks must not trigger network fetches'
    );
    console.log(
      '✓ 1. sw.js install precaches all PRECACHE_ASSETS (including static ESM chunks) and invokes skipWaiting()'
    );
  }

  // 2. activate: deletes stale caches, preserves active CACHE_NAME, and calls self.clients.claim()
  {
    const harness = createSwHarness(async () => createMockResponse('ok'), {
      initialCaches: {
        'playmaker-v17': { '/old.js': createMockResponse('old17') },
        'playmaker-v18': { '/old.css': createMockResponse('old18') },
        [activeCacheName]: { './offline.html': createMockResponse('current') },
        'legacy-runtime-cache': { '/legacy': createMockResponse('legacy') },
      },
    });

    await harness.dispatchActivate();
    assert.deepStrictEqual(
      harness.deletedCaches.sort(),
      ['legacy-runtime-cache', 'playmaker-v17', 'playmaker-v18'],
      'activate must delete every cache except active CACHE_NAME'
    );
    assert.deepStrictEqual(
      Array.from(harness.cachesByName.keys()),
      [activeCacheName],
      'activate must retain active CACHE_NAME'
    );
    assert.strictEqual(
      harness.cachesByName.get(activeCacheName).get('./offline.html')._body,
      'current'
    );
    assert.strictEqual(
      harness.getClientsClaimCalls(),
      1,
      'activate must call self.clients.claim()'
    );
    console.log('✓ 2. sw.js activate purges stale caches and calls clients.claim()');
  }

  // 3. HTML navigation: Network-First caching, offline cache replay, EN/ES fallbacks, and 503 fallback
  {
    let online = true;
    const harness = createSwHarness(async (req) => {
      const url = typeof req === 'string' ? req : req.url;
      if (!online) throw new Error('Network offline');
      return createMockResponse(`live:${url}`, { status: 200 });
    });

    await harness.dispatchInstall();

    // Online navigation stores under canonical pathname without query string
    const onlineNav = await harness.dispatchFetch(
      'https://playmaker.best/games/player_chain.html?utm_source=test',
      { mode: 'navigate', destination: 'document' }
    );
    assert.strictEqual(onlineNav.intercepted, true);
    assert.strictEqual(onlineNav.response.status, 200);
    assert.strictEqual(
      onlineNav.response._body,
      'live:https://playmaker.best/games/player_chain.html?utm_source=test'
    );
    assert.ok(
      harness.cachesByName
        .get(activeCacheName)
        .has('https://playmaker.best/games/player_chain.html'),
      'Navigation must cache under canonical pathname'
    );

    // Offline replay for cached HTML page
    online = false;
    const offlineReplay = await harness.dispatchFetch(
      'https://playmaker.best/games/player_chain.html',
      { mode: 'navigate', destination: 'document' }
    );
    assert.strictEqual(offlineReplay.response.status, 200);
    assert.strictEqual(
      offlineReplay.response._body,
      'live:https://playmaker.best/games/player_chain.html?utm_source=test'
    );

    // Offline uncached EN route -> ./offline.html
    const enFallback = await harness.dispatchFetch('https://playmaker.best/games/uncached.html', {
      mode: 'navigate',
      destination: 'document',
    });
    assert.strictEqual(enFallback.response.status, 200);
    assert.strictEqual(enFallback.response._body, 'live:./offline.html');

    // Offline uncached /es and /es/... routes -> ./es/offline.html
    for (const esUrl of [
      'https://playmaker.best/es',
      'https://playmaker.best/es/games/uncached.html',
    ]) {
      const esFallback = await harness.dispatchFetch(esUrl, {
        mode: 'navigate',
        destination: 'document',
      });
      assert.strictEqual(esFallback.response.status, 200);
      assert.strictEqual(esFallback.response._body, 'live:./es/offline.html');
    }

    // Offline uncached /pt and /pt/... routes -> ./pt/offline.html
    for (const ptUrl of [
      'https://playmaker.best/pt',
      'https://playmaker.best/pt/games/uncached.html',
    ]) {
      const ptFallback = await harness.dispatchFetch(ptUrl, {
        mode: 'navigate',
        destination: 'document',
      });
      assert.strictEqual(ptFallback.response.status, 200);
      assert.strictEqual(ptFallback.response._body, 'live:./pt/offline.html');
    }

    // If offline fallback itself is absent from cache, return HTTP 503 plain text
    harness.cachesByName.get(activeCacheName).delete('./offline.html');
    const bare503 = await harness.dispatchFetch('https://playmaker.best/games/missing.html', {
      mode: 'navigate',
      destination: 'document',
    });
    assert.strictEqual(bare503.response.status, 503);
    assert.strictEqual(bare503.response._body, 'Offline');

    harness.cachesByName.get(activeCacheName).delete('./pt/offline.html');
    const ptBare503 = await harness.dispatchFetch('https://playmaker.best/pt/games/missing.html', {
      mode: 'navigate',
      destination: 'document',
    });
    assert.strictEqual(ptBare503.response.status, 503);
    assert.strictEqual(ptBare503.response._body, 'Offline');
    console.log(
      '✓ 3. sw.js HTML navigation handles Network-First, replay, EN/ES/PT fallback, and 503'
    );
  }

  // 4. Dynamic JSON/CSV Network-First + HTTP 503 fallback, and games.json / league-pack manifest SWR
  {
    let online = true;
    let fetchCounter = 0;
    const harness = createSwHarness(async (req) => {
      const url = typeof req === 'string' ? req : req.url;
      fetchCounter += 1;
      if (!online) throw new Error('Network offline');
      return createMockResponse(`data-${fetchCounter}:${url}`, { status: 200 });
    });

    // Dynamic JSON online fetch caches under canonical pathname (stripping query params)
    const jsonLive = await harness.dispatchFetch(
      'https://playmaker.best/data/daily_puzzle.json?cb=123'
    );
    assert.strictEqual(jsonLive.intercepted, true);
    assert.strictEqual(jsonLive.response.status, 200);
    assert.ok(
      harness.cachesByName.get(activeCacheName).has('https://playmaker.best/data/daily_puzzle.json')
    );

    // Dynamic CSV online fetch caches under canonical pathname
    const csvLive = await harness.dispatchFetch('https://playmaker.best/data/transfers.csv?v=1');
    assert.strictEqual(csvLive.response.status, 200);
    assert.ok(
      harness.cachesByName.get(activeCacheName).has('https://playmaker.best/data/transfers.csv')
    );

    // games.json Network-First: caches under canonical pathname, repeat online fetch returns fresh payload immediately
    const gamesFirst = await harness.dispatchFetch('https://playmaker.best/games.json?v=19');
    assert.strictEqual(gamesFirst.response.status, 200);
    const gamesFirstBody = gamesFirst.response._body;
    const gamesSecond = await harness.dispatchFetch('https://playmaker.best/games.json?v=20');
    assert.strictEqual(gamesSecond.response.status, 200);
    assert.notStrictEqual(
      gamesSecond.response._body,
      gamesFirstBody,
      'games.json Network-First must serve fresh network response immediately when online'
    );
    assert.strictEqual(
      harness.cachesByName.get(activeCacheName).get('https://playmaker.best/games.json')._body,
      gamesSecond.response._body,
      'games.json Network-First must update canonical cache key with fresh response'
    );
    const gamesLatestBody = gamesSecond.response._body;

    // Offline fallback for games.json serves the last cached canonical payload
    online = false;
    const gamesOffline = await harness.dispatchFetch('https://playmaker.best/games.json?v=21');
    assert.strictEqual(gamesOffline.response.status, 200);
    assert.strictEqual(
      gamesOffline.response._body,
      gamesLatestBody,
      'games.json Network-First must fall back to cached canonical payload when offline'
    );
    online = true;

    // league-pack manifest (/games/league-packs/*/index.json) SWR: cold fetch caches under canonical pathname, repeat serves cached + revalidates
    const lpManifestCanonical =
      'https://playmaker.best/games/league-packs/premier-league/club_connect/index.json';
    const lpManifestFirst = await harness.dispatchFetch(`${lpManifestCanonical}?v=19`);
    assert.strictEqual(lpManifestFirst.response.status, 200);
    const lpManifestFirstBody = lpManifestFirst.response._body;
    assert.ok(
      harness.cachesByName.get(activeCacheName).has(lpManifestCanonical),
      'League-pack index.json must cache under canonical pathname without query string'
    );
    const lpManifestSecond = await harness.dispatchFetch(`${lpManifestCanonical}?v=20`);
    assert.strictEqual(
      lpManifestSecond.response._body,
      lpManifestFirstBody,
      'League-pack index.json SWR must serve cached response immediately'
    );
    assert.notStrictEqual(
      harness.cachesByName.get(activeCacheName).get(lpManifestCanonical)._body,
      lpManifestFirstBody,
      'League-pack index.json SWR must revalidate and update cache in background'
    );

    // puzzle JSON (/games/puzzles/*/*.json) canonical-pathname SWR:
    // versioned (?v=66) and unversioned requests share a single canonical cache entry, serve cached immediately, and revalidate in background
    const puzzleCanonical = 'https://playmaker.best/games/puzzles/played_with/p42.json';
    const puzzleVersionedUrl = `${puzzleCanonical}?v=66`;
    const puzzleFirst = await harness.dispatchFetch(puzzleVersionedUrl);
    assert.strictEqual(puzzleFirst.response.status, 200);
    const puzzleFirstBody = puzzleFirst.response._body;
    const cacheStore = harness.cachesByName.get(activeCacheName);
    assert.ok(
      cacheStore.has(puzzleCanonical),
      'Versioned puzzle JSON must cache under canonical pathname without query string'
    );
    assert.ok(
      !cacheStore.has(puzzleVersionedUrl),
      'Versioned puzzle JSON must not fragment cache with ?v= query key'
    );

    // Warm hit with versioned URL serves cached response immediately and revalidates in background
    const callsBeforeVersionedWarm = fetchCounter;
    const puzzleSecondVersioned = await harness.dispatchFetch(puzzleVersionedUrl);
    assert.strictEqual(
      puzzleSecondVersioned.response._body,
      puzzleFirstBody,
      'Versioned puzzle JSON SWR must serve cached response immediately'
    );
    assert.strictEqual(
      fetchCounter,
      callsBeforeVersionedWarm + 1,
      'Versioned (?v=66) puzzle JSON warm hit must trigger background revalidation'
    );
    assert.ok(
      puzzleSecondVersioned.waitUntilCount >= 1,
      'Versioned (?v=66) puzzle JSON warm hit must register background revalidation via event.waitUntil'
    );
    const puzzleUpdatedAfterVersioned = cacheStore.get(puzzleCanonical)._body;
    assert.notStrictEqual(
      puzzleUpdatedAfterVersioned,
      puzzleFirstBody,
      'Versioned (?v=66) puzzle JSON SWR must update canonical cache entry in background'
    );

    // Warm hit with unversioned URL shares the same canonical cache entry, receives the updated payload, and also revalidates
    const callsBeforeUnversionedWarm = fetchCounter;
    const puzzleThirdUnversioned = await harness.dispatchFetch(puzzleCanonical);
    assert.strictEqual(
      puzzleThirdUnversioned.response._body,
      puzzleUpdatedAfterVersioned,
      'Unversioned puzzle JSON must share canonical cache entry and receive background-updated payload'
    );
    assert.strictEqual(
      fetchCounter,
      callsBeforeUnversionedWarm + 1,
      'Unversioned puzzle JSON warm hit must trigger background revalidation'
    );
    assert.ok(
      puzzleThirdUnversioned.waitUntilCount >= 1,
      'Unversioned puzzle JSON warm hit must register background revalidation via event.waitUntil'
    );
    const puzzleLatestBody = cacheStore.get(puzzleCanonical)._body;
    assert.notStrictEqual(
      puzzleLatestBody,
      puzzleUpdatedAfterVersioned,
      'Unversioned puzzle JSON SWR must update canonical cache entry in background'
    );

    // Go offline: cached dynamic JSON, CSV, and puzzle JSON replay from canonical cache key
    online = false;
    const puzzleOfflineVersioned = await harness.dispatchFetch(`${puzzleCanonical}?v=66`);
    assert.strictEqual(puzzleOfflineVersioned.response.status, 200);
    assert.strictEqual(
      puzzleOfflineVersioned.response._body,
      puzzleLatestBody,
      'Offline versioned puzzle JSON request must replay from canonical cache key'
    );
    const puzzleOfflineUnversioned = await harness.dispatchFetch(puzzleCanonical);
    assert.strictEqual(puzzleOfflineUnversioned.response.status, 200);
    assert.strictEqual(
      puzzleOfflineUnversioned.response._body,
      puzzleLatestBody,
      'Offline unversioned puzzle JSON request must replay from canonical cache key'
    );
    const jsonCached = await harness.dispatchFetch(
      'https://playmaker.best/data/daily_puzzle.json?cb=999'
    );
    assert.strictEqual(jsonCached.response.status, 200);
    assert.strictEqual(jsonCached.response._body, jsonLive.response._body);

    const csvCached = await harness.dispatchFetch('https://playmaker.best/data/transfers.csv?v=2');
    assert.strictEqual(csvCached.response.status, 200);
    assert.strictEqual(csvCached.response._body, csvLive.response._body);

    // Offline cache misses return structured HTTP 503 responses
    const jsonMiss = await harness.dispatchFetch('https://playmaker.best/data/uncached.json');
    assert.strictEqual(jsonMiss.response.status, 503);
    assert.strictEqual(
      jsonMiss.response.headers['Content-Type'],
      'application/json; charset=utf-8'
    );
    assert.deepStrictEqual(JSON.parse(jsonMiss.response._body), {
      error: 'offline',
      message: 'Network unavailable and no cached data found.',
    });

    const csvMiss = await harness.dispatchFetch('https://playmaker.best/data/uncached.csv');
    assert.strictEqual(csvMiss.response.status, 503);
    assert.strictEqual(csvMiss.response.headers['Content-Type'], 'text/plain; charset=utf-8');
    assert.strictEqual(
      csvMiss.response._body,
      'Service Unavailable: offline and no cached CSV data found.'
    );

    const manifestMiss = await harness.dispatchFetch(
      'https://playmaker.best/games/league-packs/la-liga/club_connect/index.json'
    );
    assert.strictEqual(manifestMiss.response.status, 503);
    assert.strictEqual(
      manifestMiss.response.headers['Content-Type'],
      'application/json; charset=utf-8'
    );
    assert.deepStrictEqual(JSON.parse(manifestMiss.response._body), {
      error: 'offline',
      message: 'Network unavailable and no cached data found.',
    });

    for (const [label, missingPuzzleUrl] of [
      ['versioned puzzle JSON', 'https://playmaker.best/games/puzzles/played_with/p9999.json?v=66'],
      ['unversioned puzzle JSON', 'https://playmaker.best/games/puzzles/played_with/p9999.json'],
    ]) {
      const puzzleMiss = await harness.dispatchFetch(missingPuzzleUrl);
      assert.strictEqual(puzzleMiss.response.status, 503, `${label}: expected HTTP 503 offline`);
      assert.strictEqual(
        puzzleMiss.response.headers['Content-Type'],
        'application/json; charset=utf-8',
        `${label}: expected JSON Content-Type offline`
      );
      assert.deepStrictEqual(JSON.parse(puzzleMiss.response._body), {
        error: 'offline',
        message: 'Network unavailable and no cached data found.',
      });
    }
    console.log(
      '✓ 4. sw.js handles dynamic JSON/CSV caching, games.json, league-pack manifest & puzzle JSON SWR, and HTTP 503 misses'
    );
  }

  // 5. Static assets: Cache-First with background revalidation vs immutable/versioned skip & 503
  {
    let online = true;
    let fetchCalls = 0;
    const harness = createSwHarness(async (req) => {
      const url = typeof req === 'string' ? req : req.url;
      fetchCalls += 1;
      if (!online) throw new Error('Network offline');
      return createMockResponse(`asset-${fetchCalls}:${url}`, { status: 200 });
    });

    // Unversioned static asset: cold miss fetches & caches, warm hit serves cached AND revalidates
    const unversionedUrl = 'https://playmaker.best/assets/favicon-192.png';
    const uvFirst = await harness.dispatchFetch(unversionedUrl, { destination: 'image' });
    assert.strictEqual(uvFirst.response._body, `asset-1:${unversionedUrl}`);
    assert.strictEqual(fetchCalls, 1);

    const uvSecond = await harness.dispatchFetch(unversionedUrl, { destination: 'image' });
    assert.strictEqual(
      uvSecond.response._body,
      `asset-1:${unversionedUrl}`,
      'Cache-First must immediately return cached unversioned asset'
    );
    assert.strictEqual(fetchCalls, 2, 'Unversioned static asset must revalidate in background');
    assert.strictEqual(
      harness.cachesByName.get(activeCacheName).get(unversionedUrl)._body,
      `asset-2:${unversionedUrl}`,
      'Background revalidation must update cached unversioned asset'
    );

    // Versioned static asset (?v=19): warm hit must NOT trigger background network fetch
    const versionedUrl = 'https://playmaker.best/games/footy-ui.min.js?v=19';
    const vFirst = await harness.dispatchFetch(versionedUrl, { destination: 'script' });
    assert.strictEqual(vFirst.response.status, 200);
    const callsAfterVersionedMiss = fetchCalls;

    const vSecond = await harness.dispatchFetch(versionedUrl, { destination: 'script' });
    assert.strictEqual(vSecond.response._body, vFirst.response._body);
    assert.strictEqual(
      fetchCalls,
      callsAfterVersionedMiss,
      'Versioned (?v=...) static asset must skip background revalidation'
    );

    // Versioned SFX bundle (?v=...): warm hit must NOT trigger background network fetch
    const sfxPrecacheEntry = precacheAssets.find((asset) => asset.includes('footy-sfx.min.js'));
    assert.ok(
      sfxPrecacheEntry && /\?v=\d+$/.test(sfxPrecacheEntry),
      `PRECACHE_ASSETS must include versioned footy-sfx.min.js?v=... (got ${sfxPrecacheEntry})`
    );
    const versionedSfxUrl = `https://playmaker.best/${sfxPrecacheEntry.replace(/^\.\//, '')}`;
    const sfxFirst = await harness.dispatchFetch(versionedSfxUrl, { destination: 'script' });
    assert.strictEqual(sfxFirst.response.status, 200);
    const callsAfterSfxMiss = fetchCalls;

    const sfxSecond = await harness.dispatchFetch(versionedSfxUrl, { destination: 'script' });
    assert.strictEqual(sfxSecond.response._body, sfxFirst.response._body);
    assert.strictEqual(
      fetchCalls,
      callsAfterSfxMiss,
      'Versioned footy-sfx.min.js?v=... must skip background revalidation on warm hits'
    );

    // Immutable shard prefixes (/games/catalog/*.json, /games/pools/*.json):
    // warm hits must serve Cache-First without background revalidation
    for (const [label, shardUrl] of [
      ['catalog shard', 'https://playmaker.best/games/catalog/players_a.json'],
      ['pool shard', 'https://playmaker.best/games/pools/played_with_pool.json'],
    ]) {
      const shardFirst = await harness.dispatchFetch(shardUrl);
      assert.strictEqual(shardFirst.response.status, 200);
      const callsAfterShardMiss = fetchCalls;

      const shardSecond = await harness.dispatchFetch(shardUrl);
      assert.strictEqual(shardSecond.response._body, shardFirst.response._body);
      assert.strictEqual(
        fetchCalls,
        callsAfterShardMiss,
        `${label} (${shardUrl}) must skip background revalidation`
      );
    }

    // Versioned league-pack JSON (?v=...): Cache-First warm hit skips background revalidation
    const versionedPackUrl =
      'https://playmaker.best/games/league-packs/premier-league/club_connect/c0.json?v=abc123';
    const vPackFirst = await harness.dispatchFetch(versionedPackUrl);
    assert.strictEqual(vPackFirst.response.status, 200);
    const callsAfterVPackMiss = fetchCalls;

    const vPackSecond = await harness.dispatchFetch(versionedPackUrl);
    assert.strictEqual(vPackSecond.response._body, vPackFirst.response._body);
    assert.strictEqual(
      fetchCalls,
      callsAfterVPackMiss,
      'Versioned (?v=...) league-pack JSON must skip background revalidation'
    );

    // Unversioned league-pack JSON: Cache-First warm hit serves cached response AND revalidates in background
    const unversionedPackUrl =
      'https://playmaker.best/games/league-packs/_pools/premier_league.json';
    const uvPackFirst = await harness.dispatchFetch(unversionedPackUrl);
    assert.strictEqual(uvPackFirst.response.status, 200);
    const callsAfterUvPackMiss = fetchCalls;

    const uvPackSecond = await harness.dispatchFetch(unversionedPackUrl);
    assert.strictEqual(
      uvPackSecond.response._body,
      uvPackFirst.response._body,
      'Unversioned league-pack JSON must immediately return cached response'
    );
    assert.strictEqual(
      fetchCalls,
      callsAfterUvPackMiss + 1,
      'Unversioned league-pack JSON must revalidate in background'
    );
    assert.strictEqual(
      harness.cachesByName.get(activeCacheName).get(unversionedPackUrl)._body,
      `asset-${fetchCalls}:${unversionedPackUrl}`,
      'Background revalidation must update cached unversioned league-pack JSON'
    );

    // Immutable esbuild ESM chunks (/games/chunks/*.js): warm hits must skip background revalidation
    const staticChunkUrl = 'https://playmaker.best/games/chunks/chunk-D6CWH6CC.js';
    const chunkFirst = await harness.dispatchFetch(staticChunkUrl, { destination: 'script' });
    assert.strictEqual(chunkFirst.response.status, 200);
    const callsAfterChunkMiss = fetchCalls;

    const chunkSecond = await harness.dispatchFetch(staticChunkUrl, { destination: 'script' });
    assert.strictEqual(chunkSecond.response._body, chunkFirst.response._body);
    assert.strictEqual(
      fetchCalls,
      callsAfterChunkMiss,
      'Immutable /games/chunks/*.js static chunk must skip background revalidation'
    );

    const lazyModalChunkUrl = 'https://playmaker.best/games/chunks/var-UZP6ZHM2.js';
    const lazyFirst = await harness.dispatchFetch(lazyModalChunkUrl, { destination: 'script' });
    assert.strictEqual(lazyFirst.response.status, 200);
    const callsAfterLazyMiss = fetchCalls;

    const lazySecond = await harness.dispatchFetch(lazyModalChunkUrl, { destination: 'script' });
    assert.strictEqual(lazySecond.response._body, lazyFirst.response._body);
    assert.strictEqual(
      fetchCalls,
      callsAfterLazyMiss,
      'Immutable /games/chunks/*.js lazy modal chunk must skip background revalidation'
    );

    // Offline misses on static assets and Cache-First shard prefixes return HTTP 503
    online = false;
    for (const [label, missingUrl] of [
      ['catalog shard', 'https://playmaker.best/games/catalog/missing_shard.json'],
      ['pool shard', 'https://playmaker.best/games/pools/missing_pool.json'],
      [
        'versioned league-pack shard',
        'https://playmaker.best/games/league-packs/premier-league/club_connect/c9.json?v=abc123',
      ],
      [
        'unversioned league-pack shard',
        'https://playmaker.best/games/league-packs/_pools/missing_pool.json',
      ],
    ]) {
      const shardOffline = await harness.dispatchFetch(missingUrl);
      assert.strictEqual(shardOffline.response.status, 503, `${label}: expected HTTP 503 offline`);
      assert.strictEqual(
        shardOffline.response.headers['Content-Type'],
        'application/json; charset=utf-8',
        `${label}: expected JSON Content-Type offline`
      );
      assert.deepStrictEqual(JSON.parse(shardOffline.response._body), {
        error: 'offline',
        message: 'Catalog shard unavailable offline.',
      });
    }

    const assetOffline = await harness.dispatchFetch(
      'https://playmaker.best/assets/missing-badge.png',
      { destination: 'image' }
    );
    assert.strictEqual(assetOffline.response.status, 503);
    assert.strictEqual(assetOffline.response._body, 'Offline');
    console.log(
      '✓ 5. sw.js static Cache-First revalidates unversioned assets/league-packs and skips versioned/catalog/pools/chunks'
    );
  }

  // 6. Non-GET and non-HTTP requests are ignored
  {
    const harness = createSwHarness(async () => {
      throw new Error('Should not fetch ignored requests');
    });

    const postRes = await harness.dispatchFetch('https://playmaker.best/api/submit', {
      method: 'POST',
    });
    assert.strictEqual(postRes.intercepted, false, 'POST requests must be ignored');

    const extRes = await harness.dispatchFetch('chrome-extension://abcdef/script.js');
    assert.strictEqual(extRes.intercepted, false, 'chrome-extension:// requests must be ignored');
    console.log('✓ 6. sw.js ignores non-GET and non-HTTP requests');
  }

  // 7. CACHE_DAILY_PACK message handler caches same-origin HTML and /games.json under canonical keys, refreshes them with cache: 'no-cache', reuses cached immutable assets, ignores cross-origin/failures, and replies with DAILY_PACK_STATUS
  {
    let inFlight = 0;
    let maxConcurrent = 0;
    let dayTag = 'day1';
    let failTopTransfers = false;
    let failGamesCatalogMode = null;
    const fetchedUrls = [];
    const fetchedRequests = [];
    const harness = createSwHarness(async (url, options) => {
      fetchedUrls.push(url);
      fetchedRequests.push({ url, options });
      inFlight += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      if (url.includes('/games.json')) {
        if (failGamesCatalogMode === '500') {
          return createMockResponse('Catalog Error', { status: 500 });
        }
        if (failGamesCatalogMode === 'network') {
          throw new Error('Catalog network failure');
        }
      }
      if (url.includes('fail_game') || (failTopTransfers && url.includes('top_transfers.html'))) {
        return createMockResponse('Error', { status: 500 });
      }
      return createMockResponse(`body:${dayTag}:${url}`, { status: 200 });
    });

    const urls = [
      '/games/top_transfers.html?utm_source=test',
      '/games/club_connect.html',
      '/games.json?utm_source=daily_pack',
      '/games/engines/top_transfers.min.js?v=41',
      '/games/engines/club_connect.min.js?v=41',
      '/games/footy-engine-kit.min.js?v=41',
      '/games/catalog/players/_seed.json?v=41',
      '/games/chunks/modal-IKRWIHBK.js',
      '/assets/playmaker_header_logo.png',
      'https://evil.example/steal.js',
    ];
    const res = await harness.dispatchMessage({
      type: 'CACHE_DAILY_PACK',
      urls,
      dateKey: '2026-12-24',
    });

    assert.strictEqual(res.replies.length, 1, 'CACHE_DAILY_PACK must reply with DAILY_PACK_STATUS');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(res.replies[0])), {
      type: 'DAILY_PACK_STATUS',
      cachedCount: 9,
      totalCount: 9,
      ready: true,
      dateKey: '2026-12-24',
    });
    assert.ok(maxConcurrent <= 4, `Batch concurrency must be <= 4, got ${maxConcurrent}`);
    assert.ok(
      !fetchedUrls.some((u) => u.includes('evil.example')),
      'Cross-origin URLs must be rejected by CACHE_DAILY_PACK'
    );

    const cacheMap = harness.cachesByName.get(activeCacheName);
    assert.ok(
      cacheMap.has('https://playmaker.best/games/top_transfers.html'),
      'HTML page must be stored under canonicalHtmlKey (stripping query string)'
    );
    assert.strictEqual(
      cacheMap.get('https://playmaker.best/games/top_transfers.html')._body,
      'body:day1:https://playmaker.best/games/top_transfers.html?utm_source=test',
      'Initial HTML cache entry must store Day 1 response body'
    );
    assert.ok(
      cacheMap.has('https://playmaker.best/games.json'),
      '/games.json must be stored under canonical pathname key (stripping query string)'
    );
    assert.strictEqual(
      cacheMap.has('https://playmaker.best/games.json?utm_source=daily_pack'),
      false,
      '/games.json must not be stored under a query-qualified cache key'
    );
    assert.strictEqual(
      cacheMap.get('https://playmaker.best/games.json')._body,
      'body:day1:https://playmaker.best/games.json?utm_source=daily_pack',
      'Initial /games.json cache entry must store Day 1 response body'
    );
    assert.ok(
      cacheMap.has('https://playmaker.best/games/engines/top_transfers.min.js?v=41'),
      'Versioned engine JS must be stored under exact query key'
    );
    assert.ok(
      cacheMap.has('https://playmaker.best/games/catalog/players/_seed.json?v=41'),
      'Versioned catalog seed JSON must be stored under exact query key'
    );
    assert.ok(
      cacheMap.has('https://playmaker.best/games/chunks/modal-IKRWIHBK.js'),
      'Immutable lazy chunk must be stored under bare URL key without ?v='
    );
    assert.ok(
      cacheMap.has('https://playmaker.best/assets/playmaker_header_logo.png'),
      'Header logo must be stored under exact URL in active CACHE_NAME'
    );

    // Repeat CACHE_DAILY_PACK on Day D+1 must fetch HTML routes and /games.json from network with
    // cache: 'no-cache' and update CACHE_NAME, while making zero network fetches for already-cached immutable assets
    dayTag = 'day2';
    const fetchedBeforeRepeat = fetchedRequests.length;
    const repeatRes = await harness.dispatchMessage({
      type: 'CACHE_DAILY_PACK',
      urls: [
        '/games/top_transfers.html',
        '/games/club_connect.html',
        '/games.json',
        '/assets/playmaker_header_logo.png',
        '/games/chunks/modal-IKRWIHBK.js',
        '/games/engines/top_transfers.min.js?v=41',
      ],
      dateKey: '2026-12-25',
    });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(repeatRes.replies[0])), {
      type: 'DAILY_PACK_STATUS',
      cachedCount: 6,
      totalCount: 6,
      ready: true,
      dateKey: '2026-12-25',
    });
    const repeatFetches = fetchedRequests.slice(fetchedBeforeRepeat);
    assert.deepStrictEqual(
      repeatFetches.map((r) => r.url).sort(),
      [
        'https://playmaker.best/games.json',
        'https://playmaker.best/games/club_connect.html',
        'https://playmaker.best/games/top_transfers.html',
      ],
      'Repeat CACHE_DAILY_PACK must refresh HTML routes and /games.json from network and make zero network fetches for already-cached ?v= assets, /games/chunks/*.js, and /assets/playmaker_header_logo.png'
    );
    for (const req of repeatFetches) {
      assert.strictEqual(
        req.options?.cache,
        'no-cache',
        `Daily-mutable refresh fetch for ${req.url} must use cache: 'no-cache'`
      );
    }
    assert.strictEqual(
      cacheMap.get('https://playmaker.best/games/top_transfers.html')._body,
      'body:day2:https://playmaker.best/games/top_transfers.html',
      'Repeat CACHE_DAILY_PACK must overwrite cached HTML with Day D+1 response'
    );
    assert.strictEqual(
      cacheMap.get('https://playmaker.best/games/club_connect.html')._body,
      'body:day2:https://playmaker.best/games/club_connect.html',
      'Repeat CACHE_DAILY_PACK must overwrite club_connect HTML with Day D+1 response'
    );
    assert.strictEqual(
      cacheMap.get('https://playmaker.best/games.json')._body,
      'body:day2:https://playmaker.best/games.json',
      'Repeat CACHE_DAILY_PACK must overwrite cached /games.json with Day D+1 response'
    );

    // Partial failure (HTTP 500) during daily-mutable refresh must not overwrite existing cached HTML or /games.json and reports ready: false
    failTopTransfers = true;
    failGamesCatalogMode = '500';
    const partialRes = await harness.dispatchMessage({
      type: 'CACHE_DAILY_PACK',
      urls: [
        '/games/top_transfers.html',
        '/games.json',
        '/games/fail_game.html',
        '/games/played_with.html',
      ],
      dateKey: '2026-12-26',
    });
    failTopTransfers = false;
    failGamesCatalogMode = null;
    assert.deepStrictEqual(JSON.parse(JSON.stringify(partialRes.replies[0])), {
      type: 'DAILY_PACK_STATUS',
      cachedCount: 1,
      totalCount: 4,
      ready: false,
      dateKey: '2026-12-26',
    });
    assert.strictEqual(
      cacheMap.get('https://playmaker.best/games/top_transfers.html')._body,
      'body:day2:https://playmaker.best/games/top_transfers.html',
      'Failed HTML refresh must preserve existing cached HTML instead of overwriting with an error response'
    );
    assert.strictEqual(
      cacheMap.get('https://playmaker.best/games.json')._body,
      'body:day2:https://playmaker.best/games.json',
      'Failed /games.json HTTP 500 refresh must preserve existing cached /games.json'
    );
    assert.ok(
      cacheMap.has('https://playmaker.best/games/played_with.html'),
      'Partial failure must not prevent other games from being cached'
    );

    // Network error during /games.json refresh must preserve cached /games.json, report ready: false, and remain readable offline
    failGamesCatalogMode = 'network';
    const networkErrRes = await harness.dispatchMessage({
      type: 'CACHE_DAILY_PACK',
      urls: ['/games.json', '/games/played_with.html'],
      dateKey: '2026-12-27',
    });
    assert.strictEqual(
      networkErrRes.replies[0].ready,
      false,
      'Network error must report ready: false'
    );
    assert.strictEqual(networkErrRes.replies[0].cachedCount, 1);
    assert.strictEqual(networkErrRes.replies[0].totalCount, 2);
    assert.ok(
      networkErrRes.replies[0].error.includes('Catalog network failure'),
      'Network error must be reported in DAILY_PACK_STATUS.error'
    );
    assert.strictEqual(
      cacheMap.get('https://playmaker.best/games.json')._body,
      'body:day2:https://playmaker.best/games.json',
      'Failed /games.json network refresh must preserve existing cached /games.json'
    );
    const offlineCatalogRes = await harness.dispatchFetch('https://playmaker.best/games.json?v=99');
    assert.strictEqual(offlineCatalogRes.response.status, 200);
    assert.strictEqual(
      offlineCatalogRes.response._body,
      'body:day2:https://playmaker.best/games.json',
      'Preserved /games.json must remain readable offline via canonical pathname key'
    );
    failGamesCatalogMode = null;

    console.log(
      '✓ 7. sw.js CACHE_DAILY_PACK refreshes HTML and /games.json with cache: no-cache, reuses cached immutable assets, filters cross-origin, and preserves cached entries on partial failure'
    );
  }

  // 8. CACHE_DAILY_PACK treats directory routes ('/' and '/es/') as HTML, strips query params into canonical keys,
  //    replays them offline for manifest start_url navigations, and FootyLobby.buildDailyPackUrls includes the active locale lobby route
  {
    let offline = false;
    const harness = createSwHarness(
      async (url) => {
        if (offline) {
          throw new Error('Network offline');
        }
        return createMockResponse(`<html>lobby:${url}</html>`, { status: 200 });
      },
      {
        initialCaches: {
          [activeCacheName]: {
            './offline.html': createMockResponse('<html>EN OFFLINE FALLBACK</html>', {
              status: 200,
            }),
            './es/offline.html': createMockResponse('<html>ES OFFLINE FALLBACK</html>', {
              status: 200,
            }),
            './pt/offline.html': createMockResponse('<html>PT OFFLINE FALLBACK</html>', {
              status: 200,
            }),
          },
        },
      }
    );

    // Cache both bare directory routes and query-parameterized manifest start_url variants
    const lobbyRes = await harness.dispatchMessage({
      type: 'CACHE_DAILY_PACK',
      urls: [
        '/?utm_source=pwa&utm_medium=homescreen',
        '/es/?utm_source=pwa&utm_medium=homescreen',
        '/pt/?utm_source=pwa&utm_medium=homescreen',
      ],
      dateKey: '2026-12-26',
    });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(lobbyRes.replies[0])), {
      type: 'DAILY_PACK_STATUS',
      cachedCount: 3,
      totalCount: 3,
      ready: true,
      dateKey: '2026-12-26',
    });

    const cacheMap = harness.cachesByName.get(activeCacheName);
    assert.ok(
      cacheMap.has('https://playmaker.best/'),
      'EN lobby route must be stored under canonical key https://playmaker.best/'
    );
    assert.ok(
      cacheMap.has('https://playmaker.best/es/'),
      'ES lobby route must be stored under canonical key https://playmaker.best/es/'
    );
    assert.ok(
      cacheMap.has('https://playmaker.best/pt/'),
      'PT lobby route must be stored under canonical key https://playmaker.best/pt/'
    );
    assert.ok(
      !cacheMap.has('https://playmaker.best/?utm_source=pwa&utm_medium=homescreen'),
      'EN lobby route cache key must strip query parameters'
    );
    assert.ok(
      !cacheMap.has('https://playmaker.best/es/?utm_source=pwa&utm_medium=homescreen'),
      'ES lobby route cache key must strip query parameters'
    );
    assert.ok(
      !cacheMap.has('https://playmaker.best/pt/?utm_source=pwa&utm_medium=homescreen'),
      'PT lobby route cache key must strip query parameters'
    );

    // Go offline and verify manifest start_url and bare directory navigations replay the cached lobbies
    offline = true;
    const enStartNav = await harness.dispatchFetch(
      'https://playmaker.best/?utm_source=pwa&utm_medium=homescreen',
      { mode: 'navigate', destination: 'document' }
    );
    assert.strictEqual(enStartNav.response.status, 200);
    assert.ok(
      enStartNav.response._body.includes('lobby:https://playmaker.best/'),
      `Expected cached EN lobby HTML for offline start_url, got ${enStartNav.response._body}`
    );

    const esStartNav = await harness.dispatchFetch(
      'https://playmaker.best/es/?utm_source=pwa&utm_medium=homescreen',
      { mode: 'navigate', destination: 'document' }
    );
    assert.strictEqual(esStartNav.response.status, 200);
    assert.ok(
      esStartNav.response._body.includes('lobby:https://playmaker.best/es/'),
      `Expected cached ES lobby HTML for offline start_url, got ${esStartNav.response._body}`
    );

    const ptStartNav = await harness.dispatchFetch(
      'https://playmaker.best/pt/?utm_source=pwa&utm_medium=homescreen',
      { mode: 'navigate', destination: 'document' }
    );
    assert.strictEqual(ptStartNav.response.status, 200);
    assert.ok(
      ptStartNav.response._body.includes('lobby:https://playmaker.best/pt/'),
      `Expected cached PT lobby HTML for offline start_url, got ${ptStartNav.response._body}`
    );

    // Verify both source and minified FootyLobby.buildDailyPackUrls include only the active localized lobby route, /games.json, and active locale footy-i18n-modals.<locale>.min.js (66 URLs)
    for (const relPath of ['games/footy-lobby.js', 'games/footy-lobby.min.js']) {
      const lobbyCode = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      const lobbySandbox = {
        window: {},
        globalThis: {},
        document: {
          scripts: [
            {
              getAttribute: (attr) => (attr === 'src' ? '/games/footy-shell.min.js?v=174' : null),
              src: '/games/footy-shell.min.js?v=174',
            },
          ],
          querySelector: () => null,
        },
        URL,
        URLSearchParams,
        console,
        setTimeout,
        clearTimeout,
      };
      lobbySandbox.window = lobbySandbox;
      lobbySandbox.globalThis = lobbySandbox;
      vm.runInNewContext(lobbyCode, lobbySandbox, { filename: relPath });

      const enPack = lobbySandbox.FootyLobby.buildDailyPackUrls(
        lobbySandbox.FootyLobby.FALLBACK_GAMES,
        'en'
      );
      const esPack = lobbySandbox.FootyLobby.buildDailyPackUrls(
        lobbySandbox.FootyLobby.FALLBACK_GAMES,
        'es'
      );
      const ptPack = lobbySandbox.FootyLobby.buildDailyPackUrls(
        lobbySandbox.FootyLobby.FALLBACK_GAMES,
        'pt'
      );
      assert.ok(enPack.includes('/'), `${relPath}: EN daily pack must include '/'`);
      assert.ok(!enPack.includes('/es/'), `${relPath}: EN daily pack must not include '/es/'`);
      assert.ok(!enPack.includes('/pt/'), `${relPath}: EN daily pack must not include '/pt/'`);
      assert.ok(
        enPack.includes('/games.json'),
        `${relPath}: EN daily pack must include '/games.json'`
      );
      assert.ok(
        enPack.includes('/games/footy-i18n-modals.en.min.js?v=174'),
        `${relPath}: EN daily pack must include /games/footy-i18n-modals.en.min.js?v=174`
      );
      assert.ok(
        !enPack.some(
          (u) =>
            u.startsWith('/games/footy-i18n-modals.es.min.js') ||
            u.startsWith('/games/footy-i18n-modals.pt.min.js')
        ),
        `${relPath}: EN daily pack must not include ES or PT modal i18n bundles`
      );
      assert.ok(
        enPack.some((u) => u.startsWith('/games/footy-lobby-critical.min.css')),
        `${relPath}: EN daily pack must include footy-lobby-critical.min.css`
      );
      assert.ok(
        enPack.some((u) => u.startsWith('/games/footy-gameplay-deferred.min.css')),
        `${relPath}: EN daily pack must include footy-gameplay-deferred.min.css`
      );
      assert.ok(
        enPack.some((u) => /^\/games\/chunks\/daily-scorecard-share-[^/]+\.js$/.test(u)),
        `${relPath}: EN daily pack must include /games/chunks/daily-scorecard-share-*.js`
      );
      assert.ok(
        enPack.some((u) => /^\/games\/chunks\/shell-i18n-[^/]+\.js$/.test(u)),
        `${relPath}: EN daily pack must include /games/chunks/shell-i18n-*.js`
      );
      assert.ok(
        enPack.some((u) => /^\/games\/chunks\/pwa-[^/]+\.js$/.test(u)),
        `${relPath}: EN daily pack must include /games/chunks/pwa-*.js`
      );
      assert.ok(
        enPack.some((u) => /^\/games\/chunks\/shortcuts-[^/]+\.js$/.test(u)),
        `${relPath}: EN daily pack must include /games/chunks/shortcuts-*.js`
      );
      assert.strictEqual(
        enPack.length,
        74,
        `${relPath}: EN daily pack must contain 74 URLs, got ${enPack.length}`
      );
      assert.ok(esPack.includes('/es/'), `${relPath}: ES daily pack must include '/es/'`);
      assert.ok(!esPack.includes('/'), `${relPath}: ES daily pack must not include '/'`);
      assert.ok(!esPack.includes('/pt/'), `${relPath}: ES daily pack must not include '/pt/'`);
      assert.ok(
        esPack.includes('/games.json'),
        `${relPath}: ES daily pack must include '/games.json'`
      );
      assert.ok(
        esPack.includes('/games/footy-i18n-modals.es.min.js?v=174'),
        `${relPath}: ES daily pack must include /games/footy-i18n-modals.es.min.js?v=174`
      );
      assert.ok(
        !esPack.some(
          (u) =>
            u.startsWith('/games/footy-i18n-modals.en.min.js') ||
            u.startsWith('/games/footy-i18n-modals.pt.min.js')
        ),
        `${relPath}: ES daily pack must not include EN or PT modal i18n bundles`
      );
      assert.ok(
        esPack.some((u) => u.startsWith('/games/footy-lobby-critical.min.css')),
        `${relPath}: ES daily pack must include footy-lobby-critical.min.css`
      );
      assert.ok(
        esPack.some((u) => u.startsWith('/games/footy-gameplay-deferred.min.css')),
        `${relPath}: ES daily pack must include footy-gameplay-deferred.min.css`
      );
      assert.ok(
        esPack.some((u) => /^\/games\/chunks\/daily-scorecard-share-[^/]+\.js$/.test(u)),
        `${relPath}: ES daily pack must include /games/chunks/daily-scorecard-share-*.js`
      );
      assert.ok(
        esPack.some((u) => /^\/games\/chunks\/shell-i18n-[^/]+\.js$/.test(u)),
        `${relPath}: ES daily pack must include /games/chunks/shell-i18n-*.js`
      );
      assert.ok(
        esPack.some((u) => /^\/games\/chunks\/pwa-[^/]+\.js$/.test(u)),
        `${relPath}: ES daily pack must include /games/chunks/pwa-*.js`
      );
      assert.ok(
        esPack.some((u) => /^\/games\/chunks\/shortcuts-[^/]+\.js$/.test(u)),
        `${relPath}: ES daily pack must include /games/chunks/shortcuts-*.js`
      );
      assert.strictEqual(
        esPack.length,
        74,
        `${relPath}: ES daily pack must contain 74 URLs, got ${esPack.length}`
      );
      assert.ok(ptPack.includes('/pt/'), `${relPath}: PT daily pack must include '/pt/'`);
      assert.ok(!ptPack.includes('/'), `${relPath}: PT daily pack must not include '/'`);
      assert.ok(!ptPack.includes('/es/'), `${relPath}: PT daily pack must not include '/es/'`);
      assert.ok(
        ptPack.includes('/games.json'),
        `${relPath}: PT daily pack must include '/games.json'`
      );
      assert.ok(
        ptPack.some((u) => u.startsWith('/games/footy-i18n.pt.min.js')),
        `${relPath}: PT daily pack must include footy-i18n.pt.min.js`
      );
      assert.ok(
        ptPack.includes('/games/footy-i18n-modals.pt.min.js?v=174'),
        `${relPath}: PT daily pack must include /games/footy-i18n-modals.pt.min.js?v=174`
      );
      assert.ok(
        !ptPack.some(
          (u) =>
            u.startsWith('/games/footy-i18n.en.min.js') ||
            u.startsWith('/games/footy-i18n.es.min.js') ||
            u.startsWith('/games/footy-i18n-modals.en.min.js') ||
            u.startsWith('/games/footy-i18n-modals.es.min.js')
        ),
        `${relPath}: PT daily pack must not include EN or ES i18n bundles`
      );
      assert.ok(
        ptPack.some((u) => u.startsWith('/games/footy-gameplay-deferred.min.css')),
        `${relPath}: PT daily pack must include footy-gameplay-deferred.min.css`
      );
      assert.ok(
        ptPack.some((u) => /^\/games\/chunks\/daily-scorecard-share-[^/]+\.js$/.test(u)),
        `${relPath}: PT daily pack must include /games/chunks/daily-scorecard-share-*.js`
      );
      for (const g of lobbySandbox.FootyLobby.FALLBACK_GAMES) {
        assert.ok(
          ptPack.includes(`/pt/games/${g.id}.html`),
          `${relPath}: PT daily pack missing /pt/games/${g.id}.html`
        );
      }
      assert.ok(
        ptPack.some((u) => /^\/games\/chunks\/shell-i18n-[^/]+\.js$/.test(u)),
        `${relPath}: PT daily pack must include /games/chunks/shell-i18n-*.js`
      );
      assert.ok(
        ptPack.some((u) => /^\/games\/chunks\/pwa-[^/]+\.js$/.test(u)),
        `${relPath}: PT daily pack must include /games/chunks/pwa-*.js`
      );
      assert.ok(
        ptPack.some((u) => /^\/games\/chunks\/shortcuts-[^/]+\.js$/.test(u)),
        `${relPath}: PT daily pack must include /games/chunks/shortcuts-*.js`
      );
      assert.strictEqual(
        ptPack.length,
        74,
        `${relPath}: PT daily pack must contain 74 URLs, got ${ptPack.length}`
      );
      const ptToastGeneric = lobbySandbox.FootyLobby.getOfflinePackErrorToast('pt', 'network');
      const ptToastQuota = lobbySandbox.FootyLobby.getOfflinePackErrorToast(
        'pt',
        'QuotaExceededError'
      );
      assert.ok(
        ptToastGeneric.includes('Não foi possível salvar offline'),
        `${relPath}: PT offline pack error toast must be localized in Portuguese`
      );
      assert.ok(
        ptToastQuota.includes('armazenamento do navegador'),
        `${relPath}: PT quota error toast must reference browser storage in Portuguese`
      );
    }

    console.log(
      '✓ 8. sw.js CACHE_DAILY_PACK caches /, /es/, and /pt/ under canonical keys, replays offline start_url navigations, and buildDailyPackUrls emits 66 localized URLs including footy-i18n-modals.<locale>.min.js'
    );
  }

  // 9. CACHE_DAILY_PACK catches caches.open (SecurityError) and cache.put (QuotaExceededError)
  //    failures and always replies with DAILY_PACK_STATUS over event.source or event.ports[0]
  {
    const openErrHarness = createSwHarness(
      async (url) => createMockResponse(`body:${url}`, { status: 200 }),
      {
        cachesOpenImpl: async () => {
          const err = new Error('Storage access denied');
          err.name = 'SecurityError';
          throw err;
        },
      }
    );

    const openErrRes = await openErrHarness.dispatchMessage({
      type: 'CACHE_DAILY_PACK',
      urls: ['/', '/games/top_transfers.html'],
      dateKey: '2026-12-26',
    });
    assert.strictEqual(
      openErrRes.replies.length,
      1,
      'caches.open SecurityError must still emit DAILY_PACK_STATUS'
    );
    const openErrPayload = JSON.parse(JSON.stringify(openErrRes.replies[0]));
    assert.strictEqual(openErrPayload.type, 'DAILY_PACK_STATUS');
    assert.strictEqual(openErrPayload.ready, false);
    assert.strictEqual(openErrPayload.cachedCount, 0);
    assert.strictEqual(openErrPayload.totalCount, 2);
    assert.strictEqual(openErrPayload.dateKey, '2026-12-26');
    assert.ok(
      typeof openErrPayload.error === 'string' && openErrPayload.error.includes('SecurityError'),
      `Expected SecurityError in payload.error, got ${openErrPayload.error}`
    );

    // Same SecurityError delivered via MessageChannel event.ports[0]
    const portErrRes = await openErrHarness.dispatchMessage(
      {
        type: 'CACHE_DAILY_PACK',
        urls: ['/'],
        dateKey: '2026-12-26',
      },
      { usePort: true }
    );
    assert.strictEqual(
      portErrRes.replies.length,
      1,
      'DAILY_PACK_STATUS error reply must be delivered via event.ports[0]'
    );
    assert.strictEqual(portErrRes.replies[0].ready, false);
    assert.ok(
      String(portErrRes.replies[0].error || '').includes('SecurityError'),
      'Port reply must include SecurityError'
    );

    // cache.put QuotaExceededError must report ready: false and include QuotaExceededError
    const putErrHarness = createSwHarness(
      async (url) => createMockResponse(`body:${url}`, { status: 200 }),
      {
        cachePutImpl: async (req, res, store) => {
          const key = typeof req === 'string' ? req : req.url;
          if (key.includes('club_connect')) {
            const err = new Error('Cache storage quota exceeded');
            err.name = 'QuotaExceededError';
            throw err;
          }
          store.set(key, res);
        },
      }
    );

    const putErrRes = await putErrHarness.dispatchMessage(
      {
        type: 'CACHE_DAILY_PACK',
        urls: ['/games/top_transfers.html', '/games/club_connect.html'],
        dateKey: '2026-12-26',
      },
      { usePort: true }
    );
    assert.strictEqual(
      putErrRes.replies.length,
      1,
      'cache.put QuotaExceededError must still emit DAILY_PACK_STATUS via event.ports[0]'
    );
    const putErrPayload = JSON.parse(JSON.stringify(putErrRes.replies[0]));
    assert.strictEqual(putErrPayload.type, 'DAILY_PACK_STATUS');
    assert.strictEqual(putErrPayload.ready, false);
    assert.strictEqual(putErrPayload.cachedCount, 1);
    assert.strictEqual(putErrPayload.totalCount, 2);
    assert.strictEqual(putErrPayload.dateKey, '2026-12-26');
    assert.ok(
      typeof putErrPayload.error === 'string' && putErrPayload.error.includes('QuotaExceededError'),
      `Expected QuotaExceededError in payload.error, got ${putErrPayload.error}`
    );

    console.log(
      '✓ 9. sw.js CACHE_DAILY_PACK handles SecurityError (caches.open), QuotaExceededError (cache.put), and event.ports[0] replies'
    );
  }

  // 10. Lobby #fa-hub-offline-pill recovers to clickable idle state and shows bilingual error toasts
  //     on DAILY_PACK_STATUS failure, safety timeout (without duplicate late toast), and sw.ready rejection
  {
    function createFakeEl(id) {
      const attrs = {};
      const classes = new Set();
      const listeners = {};
      const children = [];
      return {
        id: id || '',
        disabled: false,
        innerHTML: '',
        textContent: '',
        className: '',
        href: '',
        style: {},
        dataset: {},
        attrs,
        children,
        classList: {
          add: (...names) => names.forEach((n) => classes.add(n)),
          remove: (...names) => names.forEach((n) => classes.delete(n)),
          toggle: (name, force) => {
            if (force === undefined) {
              if (classes.has(name)) classes.delete(name);
              else classes.add(name);
            } else if (force) {
              classes.add(name);
            } else {
              classes.delete(name);
            }
          },
          contains: (name) => classes.has(name),
        },
        setAttribute(k, v) {
          attrs[k] = String(v);
        },
        getAttribute(k) {
          return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
        },
        removeAttribute(k) {
          delete attrs[k];
        },
        appendChild(child) {
          children.push(child);
          return child;
        },
        addEventListener(type, fn) {
          listeners[type] = listeners[type] || [];
          listeners[type].push(fn);
        },
        removeEventListener() {},
        click() {
          for (const fn of listeners.click || []) fn({});
        },
        querySelector() {
          return null;
        },
        querySelectorAll() {
          return [];
        },
      };
    }

    for (const relPath of ['games/footy-lobby.js', 'games/footy-lobby.min.js']) {
      const lobbyCode = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');

      for (const lang of ['en', 'es', 'pt']) {
        const expectedIdleLabel =
          lang === 'pt' ? 'Salvar Offline' : lang === 'es' ? 'Guardar Offline' : 'Save Offline';
        const expectedSavingLabel =
          lang === 'pt' ? 'Salvando...' : lang === 'es' ? 'Guardando...' : 'Saving...';
        const expectedStorageSubstr =
          lang === 'pt' ? 'armazenamento' : lang === 'es' ? 'almacenamiento' : 'storage';
        const expectedRetrySubstr =
          lang === 'pt' ? 'Tente novamente' : lang === 'es' ? 'Inténtalo de nuevo' : 'try again';

        const pillEl = createFakeEl('fa-hub-offline-pill');
        const stripEl = createFakeEl('fa-daily-progress-strip');
        stripEl.querySelector = (sel) => (sel === '#fa-hub-offline-pill' ? pillEl : null);
        const gridEl = createFakeEl('games-grid');

        const toasts = [];
        const trackedEvents = [];
        const postedMessages = [];
        const swMessageListeners = [];
        let nextTimerId = 1;
        const activeTimers = new Map();
        let swReadyFactory = () =>
          Promise.resolve({
            active: {
              postMessage(msg) {
                postedMessages.push(msg);
              },
            },
          });

        const storage = new Map();
        const lobbySandbox = {
          window: {},
          globalThis: {},
          URL,
          URLSearchParams,
          console,
          Date,
          setTimeout(fn, ms) {
            const id = nextTimerId++;
            activeTimers.set(id, { id, fn, ms });
            return id;
          },
          clearTimeout(id) {
            activeTimers.delete(id);
          },
          localStorage: {
            getItem: (k) => (storage.has(k) ? storage.get(k) : null),
            setItem: (k, v) => storage.set(k, String(v)),
            removeItem: (k) => storage.delete(k),
          },
          sessionStorage: (() => {
            const ss = new Map();
            return {
              getItem: (k) => (ss.has(k) ? ss.get(k) : null),
              setItem: (k, v) => ss.set(k, String(v)),
              removeItem: (k) => ss.delete(k),
            };
          })(),
          document: {
            scripts: [{ getAttribute: () => '/games/footy-ui.min.js?v=90' }],
            createElement: (tag) => createFakeEl(tag),
            createDocumentFragment: () => createFakeEl('fragment'),
            getElementById: (id) => {
              if (id === 'fa-hub-offline-pill') return pillEl;
              if (id === 'fa-daily-progress-strip') return stripEl;
              if (id === 'games-grid') return gridEl;
              return null;
            },
            querySelector: () => null,
            querySelectorAll: () => [],
            addEventListener() {},
            removeEventListener() {},
          },
          navigator: {
            onLine: true,
            serviceWorker: {
              get ready() {
                return swReadyFactory();
              },
              addEventListener(type, fn) {
                if (type === 'message') swMessageListeners.push(fn);
              },
            },
          },
          FootyUI: {
            toast(msg, type) {
              toasts.push({ msg, type });
            },
            trackEvent(name, payload) {
              trackedEvents.push({ name, payload });
            },
            FootyDailyProgress: {
              getSnapshot() {
                return {
                  completed: 0,
                  total: 12,
                  remaining: 12,
                  allCompleted: false,
                  games: [],
                  nextGame: null,
                };
              },
              startUtcCountdown() {
                return () => {};
              },
              formatUtcCountdown() {
                return '02:00:00';
              },
            },
          },
        };
        lobbySandbox.window = lobbySandbox;
        lobbySandbox.globalThis = lobbySandbox;
        lobbySandbox.window.addEventListener = () => {};
        lobbySandbox.window.removeEventListener = () => {};

        vm.runInNewContext(lobbyCode, lobbySandbox, { filename: relPath });

        // Initialize lobby (or lightweight PT offline pill mount) containing #fa-hub-offline-pill
        if (lang === 'pt') {
          lobbySandbox.FootyLobby.initOfflinePackPill({ lang: 'pt' });
        } else {
          lobbySandbox.FootyLobby.loadGames({ lang, gamesJsonUrl: '' });
        }
        await Promise.resolve();
        await Promise.resolve();

        // 10a. Manual click -> DAILY_PACK_STATUS { ready: false, error: QuotaExceededError }
        pillEl.click();
        assert.strictEqual(pillEl.getAttribute('data-offline-state'), 'saving');
        assert.strictEqual(pillEl.getAttribute('aria-busy'), 'true');
        assert.strictEqual(pillEl.disabled, true);
        assert.ok(pillEl.innerHTML.includes(expectedSavingLabel));
        await new Promise((resolve) => setImmediate(resolve));
        assert.strictEqual(postedMessages.length, 1);

        for (const fn of swMessageListeners) {
          fn({
            data: {
              type: 'DAILY_PACK_STATUS',
              ready: false,
              cachedCount: 0,
              totalCount: 52,
              dateKey: '2026-12-26',
              error: 'QuotaExceededError: Storage full',
            },
          });
        }

        assert.strictEqual(
          pillEl.getAttribute('data-offline-state'),
          'save',
          `${relPath} (${lang}): pill must reset to save on DAILY_PACK_STATUS failure`
        );
        assert.strictEqual(pillEl.getAttribute('aria-busy'), 'false');
        assert.strictEqual(pillEl.disabled, false);
        assert.ok(
          pillEl.innerHTML.includes(expectedIdleLabel),
          `${relPath} (${lang}): expected idle label ${expectedIdleLabel}, got ${pillEl.innerHTML}`
        );
        assert.strictEqual(toasts.length, 1, `${relPath} (${lang}): expected 1 error toast`);
        assert.strictEqual(toasts[0].type, 'error');
        assert.ok(
          toasts[0].msg.toLowerCase().includes(expectedStorageSubstr),
          `${relPath} (${lang}): expected storage error toast, got "${toasts[0].msg}"`
        );
        const getSafetyTimers = () => [...activeTimers.values()].filter((t) => t.ms >= 10000);
        assert.strictEqual(
          getSafetyTimers().length,
          0,
          `${relPath} (${lang}): safety timer must be cleared when DAILY_PACK_STATUS arrives`
        );
        const quotaPackEvent = trackedEvents.find(
          (e) => e.name === 'offline_pack_ready' && e.payload?.ready === false
        );
        assert.ok(quotaPackEvent, `${relPath} (${lang}): expected offline_pack_ready on failure`);
        assert.strictEqual(quotaPackEvent.payload.outcome_reason, 'quota_exceeded_error');

        // 10a2. Partial cache without explicit error -> outcome_reason: 'partial_cache'
        trackedEvents.length = 0;
        for (const fn of swMessageListeners) {
          fn({
            data: {
              type: 'DAILY_PACK_STATUS',
              ready: false,
              cachedCount: 12,
              totalCount: 52,
              dateKey: '2026-12-26',
            },
          });
        }
        const partialPackEvent = trackedEvents.find((e) => e.name === 'offline_pack_ready');
        assert.ok(
          partialPackEvent,
          `${relPath} (${lang}): expected offline_pack_ready on partial cache`
        );
        assert.strictEqual(partialPackEvent.payload.ready, false);
        assert.strictEqual(partialPackEvent.payload.outcome_reason, 'partial_cache');

        // 10b. Manual click -> safety timeout fires -> pill resets, shows retry toast, emits outcome_reason='timeout';
        //      late DAILY_PACK_STATUS { ready: false } does NOT emit a duplicate toast or duplicate failure event
        toasts.length = 0;
        trackedEvents.length = 0;
        pillEl.click();
        assert.strictEqual(pillEl.getAttribute('data-offline-state'), 'saving');
        assert.strictEqual(pillEl.disabled, true);
        const safetyTimers = getSafetyTimers();
        assert.strictEqual(safetyTimers.length, 1, 'Expected one active safety timer');
        const [timerEntry] = safetyTimers;
        assert.ok(timerEntry.ms >= 10000, 'Safety timeout should be bounded (e.g. 30s)');
        activeTimers.delete(timerEntry.id);
        timerEntry.fn();

        assert.strictEqual(pillEl.getAttribute('data-offline-state'), 'save');
        assert.strictEqual(pillEl.getAttribute('aria-busy'), 'false');
        assert.strictEqual(pillEl.disabled, false);
        assert.ok(pillEl.innerHTML.includes(expectedIdleLabel));
        assert.strictEqual(toasts.length, 1, `${relPath} (${lang}): expected 1 timeout toast`);
        assert.strictEqual(toasts[0].type, 'error');
        assert.ok(
          toasts[0].msg.toLowerCase().includes(expectedRetrySubstr.toLowerCase()),
          `${relPath} (${lang}): expected retry error toast, got "${toasts[0].msg}"`
        );
        const timeoutPackEvents = trackedEvents.filter((e) => e.name === 'offline_pack_ready');
        assert.strictEqual(
          timeoutPackEvents.length,
          1,
          `${relPath} (${lang}): timeout must emit 1 offline_pack_ready event`
        );
        assert.strictEqual(timeoutPackEvents[0].payload.ready, false);
        assert.strictEqual(timeoutPackEvents[0].payload.outcome_reason, 'timeout');

        // Stale DAILY_PACK_STATUS arriving after timeout must NOT show a duplicate error toast or duplicate failure event
        for (const fn of swMessageListeners) {
          fn({
            data: {
              type: 'DAILY_PACK_STATUS',
              ready: false,
              cachedCount: 0,
              totalCount: 52,
              dateKey: '2026-12-26',
            },
          });
        }
        assert.strictEqual(
          toasts.length,
          1,
          `${relPath} (${lang}): stale DAILY_PACK_STATUS after timeout must not show a duplicate toast`
        );
        assert.strictEqual(
          trackedEvents.filter((e) => e.name === 'offline_pack_ready').length,
          1,
          `${relPath} (${lang}): stale DAILY_PACK_STATUS after timeout must not emit duplicate failure telemetry`
        );

        // 10c. sw.ready rejection during manual click resets pill, shows error toast, and emits normalized outcome_reason
        toasts.length = 0;
        trackedEvents.length = 0;
        swReadyFactory = () => {
          const err = new Error('Storage access blocked');
          err.name = 'SecurityError';
          return Promise.reject(err);
        };
        pillEl.click();
        await new Promise((resolve) => setImmediate(resolve));
        assert.strictEqual(pillEl.getAttribute('data-offline-state'), 'save');
        assert.strictEqual(pillEl.getAttribute('aria-busy'), 'false');
        assert.strictEqual(pillEl.disabled, false);
        assert.strictEqual(
          getSafetyTimers().length,
          0,
          'Safety timer must be cleared on sw.ready reject'
        );
        assert.strictEqual(toasts.length, 1, 'Manual sw.ready rejection must show error toast');
        assert.strictEqual(toasts[0].type, 'error');
        const rejectPackEvents = trackedEvents.filter((e) => e.name === 'offline_pack_ready');
        assert.strictEqual(
          rejectPackEvents.length,
          1,
          `${relPath} (${lang}): sw.ready rejection must emit offline_pack_ready`
        );
        assert.strictEqual(rejectPackEvents[0].payload.ready, false);
        assert.strictEqual(rejectPackEvents[0].payload.outcome_reason, 'security_error');

        // 10d. Returning visit with valid daily pack stamp emits cache_reuse once per session
        //      and preserves cross-locale isolation (EN/ES stamps do not mark PT ready)
        trackedEvents.length = 0;
        const todayUtc = new Date().toISOString().slice(0, 10);
        if (lang === 'pt') {
          storage.set(
            'footy_offline_pack_v1',
            JSON.stringify({ en: `en|90|${todayUtc}`, es: `es|90|${todayUtc}` })
          );
          swReadyFactory = () => Promise.resolve({ active: { postMessage: () => {} } });
          lobbySandbox.FootyLobby.initOfflinePackPill({ lang: 'pt' });
          await new Promise((resolve) => setImmediate(resolve));
          assert.strictEqual(
            pillEl.getAttribute('data-offline-state'),
            'save',
            `${relPath}: EN/ES stamps must not mark PT-BR offline pack as ready`
          );
        }
        storage.set(
          'footy_offline_pack_v1',
          JSON.stringify({
            ...(lang === 'pt' ? { en: `en|90|${todayUtc}`, es: `es|90|${todayUtc}` } : {}),
            [lang]: `${lang}|90|${todayUtc}`,
          })
        );
        swReadyFactory = () => Promise.resolve({ active: { postMessage: () => {} } });
        if (lang === 'pt') {
          lobbySandbox.FootyLobby.initOfflinePackPill({ lang: 'pt' });
          await new Promise((resolve) => setImmediate(resolve));
          lobbySandbox.FootyLobby.initOfflinePackPill({ lang: 'pt' });
          await new Promise((resolve) => setImmediate(resolve));
        } else {
          lobbySandbox.FootyLobby.loadGames({ lang, gamesJsonUrl: '' });
          await new Promise((resolve) => setImmediate(resolve));
          lobbySandbox.FootyLobby.loadGames({ lang, gamesJsonUrl: '' });
          await new Promise((resolve) => setImmediate(resolve));
        }
        const reuseEvents = trackedEvents.filter(
          (e) => e.name === 'offline_pack_ready' && e.payload?.trigger_source === 'cache_reuse'
        );
        assert.strictEqual(
          reuseEvents.length,
          1,
          `${relPath} (${lang}): cache_reuse must emit exactly once per session`
        );
        assert.strictEqual(reuseEvents[0].payload.ready, true);
        assert.strictEqual(reuseEvents[0].payload.method, 'cache_reuse');
        assert.strictEqual(reuseEvents[0].payload.date_key, todayUtc);
        assert.strictEqual(reuseEvents[0].payload.locale, lang);
        assert.strictEqual(
          typeof lobbySandbox.FootyLobby.getOfflinePackState,
          'function',
          `${relPath} (${lang}): FootyLobby must expose getOfflinePackState`
        );
        assert.strictEqual(
          typeof lobbySandbox.FootyLobby.triggerOfflinePackSave,
          'function',
          `${relPath} (${lang}): FootyLobby must expose triggerOfflinePackSave`
        );
        const readyState = lobbySandbox.FootyLobby.getOfflinePackState(lang);
        assert.strictEqual(readyState.status, 'ready');
        assert.strictEqual(readyState.ready, true);
        assert.strictEqual(pillEl.getAttribute('aria-label'), readyState.label);
        assert.strictEqual(pillEl.getAttribute('title'), readyState.label);
        assert.strictEqual(
          lobbySandbox.FootyLobby.triggerOfflinePackSave({ lang, surface: 'settings_modal' }),
          false,
          `${relPath} (${lang}): triggerOfflinePackSave must no-op when already ready`
        );
      }
    }

    console.log(
      '✓ 10. FootyLobby #fa-hub-offline-pill resets to clickable EN/ES/PT idle state and emits error toasts on failure, timeout, and sw.ready rejection'
    );
  }

  // 11. CACHE_DAILY_PACK caches players/_seed.json and clubs/_seed.json so offline requests resolve
  //     from Cache Storage for both exact ?v= matches and mismatched/unversioned query params
  {
    let offline = false;
    const harness = createSwHarness(async (url) => {
      if (offline) throw new Error('Network offline');
      return createMockResponse(`seed:${url}`, {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    });

    const packRes = await harness.dispatchMessage({
      type: 'CACHE_DAILY_PACK',
      urls: ['/games/catalog/players/_seed.json?v=194', '/games/catalog/clubs/_seed.json?v=194'],
      dateKey: '2026-12-30',
    });
    assert.strictEqual(packRes.replies[0].ready, true, 'Daily pack seed caching must report ready');
    assert.strictEqual(packRes.replies[0].cachedCount, 2);

    const cacheMap = harness.cachesByName.get(activeCacheName);
    assert.ok(
      cacheMap.has('https://playmaker.best/games/catalog/players/_seed.json?v=194'),
      'Exact versioned players/_seed.json must be cached'
    );
    assert.ok(
      cacheMap.has('https://playmaker.best/games/catalog/players/_seed.json'),
      'Canonical pathname players/_seed.json must also be cached'
    );
    assert.ok(
      cacheMap.has('https://playmaker.best/games/catalog/clubs/_seed.json?v=194'),
      'Exact versioned clubs/_seed.json must be cached'
    );
    assert.ok(
      cacheMap.has('https://playmaker.best/games/catalog/clubs/_seed.json'),
      'Canonical pathname clubs/_seed.json must also be cached'
    );

    offline = true;
    // Exact version match offline
    const exactPlayers = await harness.dispatchFetch(
      'https://playmaker.best/games/catalog/players/_seed.json?v=194'
    );
    assert.strictEqual(exactPlayers.response.status, 200);
    assert.strictEqual(
      exactPlayers.response._body,
      'seed:https://playmaker.best/games/catalog/players/_seed.json?v=194'
    );

    const exactClubs = await harness.dispatchFetch(
      'https://playmaker.best/games/catalog/clubs/_seed.json?v=194'
    );
    assert.strictEqual(exactClubs.response.status, 200);
    assert.strictEqual(
      exactClubs.response._body,
      'seed:https://playmaker.best/games/catalog/clubs/_seed.json?v=194'
    );

    // Mismatched asset version (?v=195) and unversioned requests fall back to canonical pathname
    const skewedPlayers = await harness.dispatchFetch(
      'https://playmaker.best/games/catalog/players/_seed.json?v=195'
    );
    assert.strictEqual(skewedPlayers.response.status, 200);
    assert.strictEqual(
      skewedPlayers.response._body,
      'seed:https://playmaker.best/games/catalog/players/_seed.json?v=194',
      'Mismatched ?v= players/_seed.json must resolve via canonical pathname fallback'
    );

    const unversionedClubs = await harness.dispatchFetch(
      'https://playmaker.best/games/catalog/clubs/_seed.json'
    );
    assert.strictEqual(unversionedClubs.response.status, 200);
    assert.strictEqual(
      unversionedClubs.response._body,
      'seed:https://playmaker.best/games/catalog/clubs/_seed.json?v=194',
      'Unversioned clubs/_seed.json must resolve via canonical pathname fallback'
    );

    // Uncached non-seed catalog shard still returns HTTP 503 offline
    const uncachedShard = await harness.dispatchFetch(
      'https://playmaker.best/games/catalog/players/mes.json?v=194'
    );
    assert.strictEqual(uncachedShard.response.status, 503);

    console.log(
      '✓ 11. sw.js resolves offline players/_seed.json and clubs/_seed.json from Cache Storage after CACHE_DAILY_PACK across exact and mismatched ?v= queries'
    );
  }

  console.log('\nAll Service Worker lifecycle and caching tests passed.');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
