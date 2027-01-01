'use strict';

/**
 * test_sw_routing_and_offline_recovery.js — Service Worker Hardening & Offline Recovery Suite
 * ===========================================================================================
 * Verifies sw.js and offline.html / es/offline.html behavior in isolated Node.js VMs:
 *  1. Partial precache failure (non-critical favicon.ico fails) caches all remaining assets
 *     (without ./games.json) and calls self.skipWaiting() cleanly.
 *  2. Critical precache failure (./offline.html or ./es/offline.html fails)
 *     rejects the install promise and never calls self.skipWaiting().
 *  3. Canonical HTML navigation caching & offline fallback resolves ?league=...&p=2,
 *     ?utm_source=..., and _p42.html permalink rewrites (EN & ES) to cached canonical game shells.
 *  4. Every runtime cache.put() call in sw.js registers its promise with event.waitUntil(...).
 *  5. offline.html and es/offline.html inline scripts list cached localized game links from
 *     CacheStorage using their embedded build-time title map (without /games.json in CacheStorage)
 *     and hide #lobby-btn when uncached.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.resolve(__dirname, '..');
const SW_CODE = fs.readFileSync(path.join(REPO_ROOT, 'sw.js'), 'utf8');
const OFFLINE_EN_HTML = fs.readFileSync(path.join(REPO_ROOT, 'offline.html'), 'utf8');
const OFFLINE_ES_HTML = fs.readFileSync(path.join(REPO_ROOT, 'es', 'offline.html'), 'utf8');
const OFFLINE_PT_HTML = fs.readFileSync(path.join(REPO_ROOT, 'pt', 'offline.html'), 'utf8');

function createResponse(body, init = {}) {
  return {
    _body: body,
    status: init.status !== undefined ? init.status : 200,
    statusText: init.statusText || 'OK',
    headers: init.headers || {},
    type: init.type || 'basic',
    clone() {
      return Object.assign({}, this);
    },
    async json() {
      return typeof this._body === 'string' ? JSON.parse(this._body) : this._body;
    },
  };
}

function createSwHarness(fetchImpl, options = {}) {
  const cachesByName = new Map();
  const listeners = {};
  let skipWaitingCalls = 0;
  const putHooks = [];

  function getCacheMap(name) {
    if (!cachesByName.has(name)) {
      cachesByName.set(name, new Map());
    }
    return cachesByName.get(name);
  }

  const sandbox = {
    self: {
      location: { origin: 'https://playmaker.best' },
      skipWaiting: () => {
        skipWaitingCalls++;
        return Promise.resolve();
      },
      clients: { claim: () => Promise.resolve() },
      addEventListener(type, fn) {
        listeners[type] = fn;
      },
    },
    caches: {
      open: async (name) => {
        const store = getCacheMap(name);
        return {
          match: async (req) => store.get(typeof req === 'string' ? req : req.url) || undefined,
          put: async (req, res) => {
            const key = typeof req === 'string' ? req : req.url;
            if (options.delayPutMs) {
              await new Promise((resolve) => setTimeout(resolve, options.delayPutMs));
            }
            store.set(key, res);
            putHooks.push({ name, key });
          },
          addAll: async () => {
            throw new Error('cache.addAll must not be used for precaching');
          },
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
      delete: async (name) => cachesByName.delete(name),
    },
    fetch: fetchImpl,
    Response: function MockResponse(body, init) {
      return createResponse(body, init);
    },
    URL,
    Set,
    console: {
      warn: () => {},
      error: () => {},
      log: () => {},
    },
  };

  vm.runInNewContext(SW_CODE, sandbox);

  async function dispatchInstall() {
    let installPromise = null;
    listeners.install({
      waitUntil(p) {
        installPromise = p;
      },
    });
    assert.ok(installPromise, 'install handler must call event.waitUntil');
    return installPromise;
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
    const waitUntilCount = waitUntilPromises.length;
    if (waitUntilCount) {
      await Promise.all(waitUntilPromises);
    }
    return { intercepted, response, waitUntilCount };
  }

  return {
    dispatchInstall,
    dispatchFetch,
    cachesByName,
    putHooks,
    getSkipWaitingCalls: () => skipWaitingCalls,
  };
}

function extractInlineBodyScript(html) {
  const matches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(matches.length >= 2, 'Expected head theme script and body recovery script');
  return matches[matches.length - 1][1];
}

async function runOfflinePageScript(
  html,
  {
    cachedUrls,
    gamesCatalog,
    initialStorage = {},
    standaloneMedia = false,
    navigatorStandalone = false,
    referrer = '',
    href = '',
  }
) {
  const scriptCode = extractInlineBodyScript(html);
  const store = { ...initialStorage };
  let reloadCount = 0;

  function createElement(tag) {
    return {
      tagName: tag.toUpperCase(),
      className: '',
      href: '',
      textContent: '',
      hidden: false,
      attributes: {},
      children: [],
      listeners: {},
      setAttribute(k, v) {
        this.attributes[k] = v;
      },
      appendChild(child) {
        this.children.push(child);
        return child;
      },
      addEventListener(type, fn) {
        if (!this.listeners[type]) this.listeners[type] = [];
        this.listeners[type].push(fn);
      },
      click() {
        for (const fn of this.listeners.click || []) fn({});
      },
    };
  }

  const retryBtn = createElement('button');
  const lobbyBtn = createElement('a');
  const cachedWrap = createElement('div');
  cachedWrap.hidden = true;
  const cachedList = createElement('div');

  const elementsById = {
    'retry-btn': retryBtn,
    'lobby-btn': lobbyBtn,
    'cached-games': cachedWrap,
    'cached-list': cachedList,
  };

  const cacheEntries = cachedUrls.map((u) => ({ url: u }));
  let gamesJsonMatchCalls = 0;

  const mockCaches = {
    keys: async () => ['playmaker-v20', 'playmaker-v21'],
    open: async (name) => {
      assert.strictEqual(
        name,
        'playmaker-v21',
        'Offline page must open highest playmaker-v* cache'
      );
      return {
        keys: async () => cacheEntries,
        match: async (req) => {
          if (req === '/games.json') {
            gamesJsonMatchCalls += 1;
            if (gamesCatalog) {
              return { json: async () => gamesCatalog };
            }
          }
          return undefined;
        },
      };
    },
  };

  const localStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => {
      store[k] = String(v);
    },
    removeItem: (k) => {
      delete store[k];
    },
  };

  const locObj = {
    origin: 'https://playmaker.best',
    ...(href ? { href } : {}),
    reload() {
      reloadCount += 1;
    },
  };
  const sandbox = {
    window: {
      caches: mockCaches,
      location: locObj,
      navigator: { standalone: navigatorStandalone },
      matchMedia: (q) => ({
        matches: q === '(display-mode: standalone)' ? standaloneMedia : false,
      }),
      addEventListener() {},
    },
    location: locObj,
    caches: mockCaches,
    localStorage,
    document: {
      referrer,
      getElementById: (id) => elementsById[id] || null,
      createElement,
    },
    URL,
    URLSearchParams,
    Promise,
    Date,
    JSON,
  };

  vm.runInNewContext(scriptCode, sandbox);
  // Flush microtask queue for async CacheStorage chain
  for (let i = 0; i < 10; i++) {
    await Promise.resolve();
  }

  return {
    lobbyBtn,
    retryBtn,
    cachedWrap,
    cachedList,
    store,
    getReloadCount: () => reloadCount,
    getGamesJsonMatchCalls: () => gamesJsonMatchCalls,
  };
}

async function runTests() {
  const cacheNameMatch = SW_CODE.match(/const\s+CACHE_NAME\s*=\s*'([^']+)'/);
  assert.ok(cacheNameMatch, 'CACHE_NAME must be defined in sw.js');
  const activeCacheName = cacheNameMatch[1];

  const precacheMatch = SW_CODE.match(/const\s+PRECACHE_ASSETS\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(precacheMatch, 'PRECACHE_ASSETS must be defined in sw.js');
  const precacheAssets = [...precacheMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.strictEqual(
    precacheAssets.includes('./games.json'),
    false,
    'sw.js PRECACHE_ASSETS must not include ./games.json'
  );
  const criticalMatch = SW_CODE.match(
    /const\s+CRITICAL_PRECACHE_ASSETS\s*=\s*new\s+Set\(\[([\s\S]*?)\]\);/
  );
  assert.ok(criticalMatch, 'CRITICAL_PRECACHE_ASSETS must be defined in sw.js');
  const criticalAssets = [...criticalMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.strictEqual(
    criticalAssets.includes('./games.json'),
    false,
    'sw.js CRITICAL_PRECACHE_ASSETS must not include ./games.json'
  );

  // 1. Non-critical precache failure (favicon.ico) still caches remaining assets (without ./games.json) and calls skipWaiting()
  {
    const fetchedAssets = [];
    const harness = createSwHarness(async (asset) => {
      fetchedAssets.push(asset);
      if (asset === './favicon.ico') {
        throw new Error('Flaky network on favicon.ico');
      }
      return createResponse(`body:${asset}`, { status: 200 });
    });

    await harness.dispatchInstall();
    const store = harness.cachesByName.get(activeCacheName);
    assert.strictEqual(
      store.size,
      precacheAssets.length - 1,
      'All remaining non-failing precache assets must be cached'
    );
    assert.ok(store.has('./offline.html'), './offline.html must be cached');
    assert.ok(store.has('./es/offline.html'), './es/offline.html must be cached');
    assert.ok(store.has('./pt/offline.html'), './pt/offline.html must be cached');
    assert.strictEqual(store.has('./games.json'), false, './games.json must not be precached');
    assert.strictEqual(
      fetchedAssets.includes('./games.json'),
      false,
      'sw.js install must not fetch ./games.json'
    );
    assert.strictEqual(store.has('./favicon.ico'), false, 'Failed favicon.ico must not be cached');
    assert.strictEqual(
      harness.getSkipWaitingCalls(),
      1,
      'self.skipWaiting() must be called when only a non-critical asset fails'
    );
    console.log('✓ 1. Non-critical precache failure caches remaining assets and activates cleanly');
  }

  // 2. Critical precache failure rejects install and never calls self.skipWaiting()
  for (const criticalAsset of ['./offline.html', './es/offline.html', './pt/offline.html']) {
    const harness = createSwHarness(async (asset) => {
      if (asset === criticalAsset) {
        return createResponse('Server Error', { status: 500 });
      }
      return createResponse(`body:${asset}`, { status: 200 });
    });

    let rejected = false;
    try {
      await harness.dispatchInstall();
    } catch (err) {
      rejected = true;
    }
    assert.strictEqual(
      rejected,
      true,
      `Install must reject when critical asset ${criticalAsset} fails`
    );
    assert.strictEqual(
      harness.getSkipWaitingCalls(),
      0,
      `self.skipWaiting() must not be called when critical asset ${criticalAsset} fails`
    );
  }
  console.log('✓ 2. Critical precache failures reject install and skip self.skipWaiting()');

  // 3. Canonical HTML navigation caching & offline fallback (League Mode, UTM, _pN permalinks, EN & ES)
  {
    let online = true;
    const harness = createSwHarness(async (req) => {
      const url = typeof req === 'string' ? req : req.url;
      if (!online) {
        throw new Error('Offline');
      }
      return createResponse(`html:${url}`, { status: 200 });
    });

    // Seed offline fallback pages via install
    await harness.dispatchInstall();

    // Online visit to League Mode puzzle 1 caches under canonical /games/top_transfers.html
    const enOnline = await harness.dispatchFetch(
      'https://playmaker.best/games/top_transfers.html?league=premier-league&p=1',
      { mode: 'navigate', destination: 'document' }
    );
    assert.strictEqual(enOnline.response.status, 200);
    assert.ok(
      harness.cachesByName
        .get(activeCacheName)
        .has('https://playmaker.best/games/top_transfers.html'),
      'HTML navigation response must be cached under canonical pathname key'
    );

    // Online visit to Spanish game caches under canonical /es/games/club_connect.html
    await harness.dispatchFetch('https://playmaker.best/es/games/club_connect.html?utm_source=x', {
      mode: 'navigate',
      destination: 'document',
    });

    // Online visit to Portuguese game caches under canonical /pt/games/top_transfers.html
    await harness.dispatchFetch(
      'https://playmaker.best/pt/games/top_transfers.html?utm_source=pt',
      {
        mode: 'navigate',
        destination: 'document',
      }
    );

    // Go offline and verify canonical fallback for League Mode, UTM, _pN permalinks, and _dN archive rewrites
    online = false;
    const enOfflineRoutes = [
      'https://playmaker.best/games/top_transfers.html?league=premier-league&p=2',
      'https://playmaker.best/games/top_transfers.html?utm_source=share',
      'https://playmaker.best/games/top_transfers_p42.html',
      'https://playmaker.best/games/top_transfers_d1.html',
      'https://playmaker.best/games/top_transfers_d7.html',
    ];
    for (const route of enOfflineRoutes) {
      const res = await harness.dispatchFetch(route, { mode: 'navigate', destination: 'document' });
      assert.strictEqual(res.response.status, 200, `Expected cached shell for ${route}`);
      assert.strictEqual(
        res.response._body,
        'html:https://playmaker.best/games/top_transfers.html?league=premier-league&p=1',
        `Expected cached top_transfers shell for ${route}`
      );
    }

    const esOfflineRoutes = [
      'https://playmaker.best/es/games/club_connect_p15.html',
      'https://playmaker.best/es/games/club_connect_d3.html',
      'https://playmaker.best/es/games/club_connect.html?league=la-liga&p=3',
    ];
    for (const route of esOfflineRoutes) {
      const res = await harness.dispatchFetch(route, { mode: 'navigate', destination: 'document' });
      assert.strictEqual(res.response.status, 200, `Expected cached ES shell for ${route}`);
      assert.strictEqual(
        res.response._body,
        'html:https://playmaker.best/es/games/club_connect.html?utm_source=x',
        `Expected cached ES club_connect shell for ${route}`
      );
    }

    // Uncached offline routes still fall back to localized offline pages
    const enFallback = await harness.dispatchFetch(
      'https://playmaker.best/games/never_visited.html',
      { mode: 'navigate', destination: 'document' }
    );
    assert.strictEqual(enFallback.response._body, 'html:./offline.html');

    const esFallback = await harness.dispatchFetch(
      'https://playmaker.best/es/games/never_visited.html',
      { mode: 'navigate', destination: 'document' }
    );
    assert.strictEqual(esFallback.response._body, 'html:./es/offline.html');

    const ptOfflineRoutes = [
      'https://playmaker.best/pt/games/top_transfers_p42.html',
      'https://playmaker.best/pt/games/top_transfers_d1.html',
      'https://playmaker.best/pt/games/top_transfers_d7.html',
      'https://playmaker.best/pt/games/top_transfers.html?utm_source=share',
    ];
    for (const route of ptOfflineRoutes) {
      const res = await harness.dispatchFetch(route, { mode: 'navigate', destination: 'document' });
      assert.strictEqual(res.response.status, 200, `Expected cached PT shell for ${route}`);
      assert.strictEqual(
        res.response._body,
        'html:https://playmaker.best/pt/games/top_transfers.html?utm_source=pt',
        `Expected cached PT top_transfers shell for ${route}`
      );
    }

    const ptFallback = await harness.dispatchFetch(
      'https://playmaker.best/pt/games/never_visited.html',
      { mode: 'navigate', destination: 'document' }
    );
    assert.strictEqual(ptFallback.response._body, 'html:./pt/offline.html');

    const ptRootFallback = await harness.dispatchFetch('https://playmaker.best/pt/', {
      mode: 'navigate',
      destination: 'document',
    });
    assert.strictEqual(ptRootFallback.response._body, 'html:./pt/offline.html');
    console.log(
      '✓ 3. Canonical HTML navigation resolves League Mode, UTM, and permalink rewrites offline (EN/ES/PT)'
    );
  }

  // 4. All 6 runtime cache.put() sites register their promises with event.waitUntil(...)
  {
    const harness = createSwHarness(
      async (req) => {
        const url = typeof req === 'string' ? req : req.url;
        return createResponse(`net:${url}`, { status: 200 });
      },
      { delayPutMs: 15 }
    );

    const runtimeCases = [
      {
        label: 'fonts.googleapis.com SWR',
        url: 'https://fonts.googleapis.com/css2?family=Anton&display=swap',
        extra: { mode: 'no-cors', destination: 'style' },
        expectedKey: 'https://fonts.googleapis.com/css2?family=Anton&display=swap',
      },
      {
        label: 'fonts.gstatic.com Cache-First',
        url: 'https://fonts.gstatic.com/s/anton/v25/font.woff2',
        extra: { mode: 'cors', destination: 'font' },
        expectedKey: 'https://fonts.gstatic.com/s/anton/v25/font.woff2',
      },
      {
        label: 'HTML navigation Network-First',
        url: 'https://playmaker.best/games/more_or_less.html?utm_medium=social',
        extra: { mode: 'navigate', destination: 'document' },
        expectedKey: 'https://playmaker.best/games/more_or_less.html',
      },
      {
        label: 'games.json Network-First',
        url: 'https://playmaker.best/games.json?v=19',
        extra: { mode: 'cors', destination: '' },
        expectedKey: 'https://playmaker.best/games.json',
      },
      {
        label: 'Dynamic JSON Network-First',
        url: 'https://playmaker.best/data/daily_stats.json?cb=1',
        extra: { mode: 'cors', destination: '' },
        expectedKey: 'https://playmaker.best/data/daily_stats.json',
      },
      {
        label: 'Static asset Cache-First miss',
        url: 'https://playmaker.best/games/footy-ui.min.css?v=19',
        extra: { mode: 'cors', destination: 'style' },
        expectedKey: 'https://playmaker.best/games/footy-ui.min.css?v=19',
      },
    ];

    for (const tc of runtimeCases) {
      const res = await harness.dispatchFetch(tc.url, tc.extra);
      assert.strictEqual(res.intercepted, true, `${tc.label} must be intercepted`);
      assert.ok(
        res.waitUntilCount >= 1,
        `${tc.label} must register cache.put() with event.waitUntil()`
      );
      assert.ok(
        harness.cachesByName.get(activeCacheName).has(tc.expectedKey),
        `${tc.label} delayed cache.put() must complete before waitUntil resolves`
      );
    }
    console.log('✓ 4. All 6 runtime cache.put() paths register promises with event.waitUntil()');
  }

  // 5. offline.html and es/offline.html inline recovery UI behavior
  {
    const sampleCatalog = [
      { id: 'top_transfers', name: 'Top Transfers', name_es: 'Top Fichajes' },
      { id: 'club_connect', name: 'Club Connect', name_es: 'Conecta Clubes' },
    ];

    const RECOVERY_QS = '?utm_source=offline_fallback&utm_medium=cached_game';

    // Undecided (null) consent must NOT write anything to playmaker_offline_telemetry_queue
    const undecidedRes = await runOfflinePageScript(OFFLINE_EN_HTML, {
      cachedUrls: ['https://playmaker.best/games/top_transfers.html'],
      gamesCatalog: sampleCatalog,
      href: 'https://playmaker.best/offline.html',
    });
    undecidedRes.retryBtn.click();
    undecidedRes.cachedList.children[0].click();
    assert.strictEqual(
      undecidedRes.store.playmaker_offline_telemetry_queue,
      undefined,
      'Null/undecided consent must not write to playmaker_offline_telemetry_queue'
    );

    // EN without cached lobby + granted consent (and without /games.json in CacheStorage):
    // hides #lobby-btn, renders localized titles from embedded title map + slug fallback, queues offline telemetry
    const enRes = await runOfflinePageScript(OFFLINE_EN_HTML, {
      cachedUrls: [
        'https://playmaker.best/games/top_transfers.html',
        'https://playmaker.best/games/custom_mystery.html',
        'https://playmaker.best/es/games/club_connect.html',
      ],
      gamesCatalog: null,
      standaloneMedia: true,
      initialStorage: { playmaker_cookie_consent: 'granted' },
      href: 'https://playmaker.best/offline.html?c=secret_challenge&utm_source=test#c=hash_secret',
    });
    assert.strictEqual(
      enRes.getGamesJsonMatchCalls(),
      0,
      'offline.html must resolve titles from inline map without calling ca.match("/games.json")'
    );
    assert.strictEqual(enRes.lobbyBtn.hidden, true, 'EN uncached lobby button must be hidden');
    assert.strictEqual(enRes.cachedWrap.hidden, false, 'EN cached games section must be visible');
    assert.strictEqual(enRes.cachedList.children.length, 2, 'EN must list only EN cached games');
    assert.strictEqual(
      enRes.cachedList.children[0].href,
      `/games/top_transfers.html${RECOVERY_QS}`
    );
    assert.strictEqual(enRes.cachedList.children[0].children[0].textContent, 'Top Transfers');
    assert.strictEqual(
      enRes.cachedList.children[1].href,
      `/games/custom_mystery.html${RECOVERY_QS}`
    );
    assert.strictEqual(enRes.cachedList.children[1].children[0].textContent, 'Custom Mystery');

    // Click retry and cached game link -> queues offline_retry_click and offline_cached_game_click
    enRes.retryBtn.click();
    enRes.cachedList.children[0].click();
    const enQueue = JSON.parse(enRes.store.playmaker_offline_telemetry_queue);
    assert.deepStrictEqual(
      enQueue.map((e) => e.eventName),
      ['offline_fallback_shown', 'offline_retry_click', 'offline_cached_game_click']
    );
    assert.strictEqual(enQueue[0].locale, 'en');
    assert.strictEqual(enQueue[0].display_mode, 'standalone');
    assert.strictEqual(enQueue[0].gameId, 'offline');
    assert.strictEqual(enQueue[0].puzzleNum, 0);
    assert.strictEqual(enQueue[0].puzzleId, 0);
    assert.strictEqual(enQueue[0].url, 'https://playmaker.best/offline.html?utm_source=test');
    assert.strictEqual(enQueue[0].params.cached_game_count, 2);
    assert.strictEqual(enQueue[2].params.to_game, 'top_transfers');
    assert.strictEqual(enQueue[2].gameId, 'offline');
    assert.strictEqual(enQueue[2].puzzleNum, 0);
    assert.strictEqual(enQueue[2].puzzleId, 0);

    // Legacy footy_consent='accepted' also permits enqueuing with offline metadata
    const legacyAcceptedRes = await runOfflinePageScript(OFFLINE_EN_HTML, {
      cachedUrls: ['https://playmaker.best/games/top_transfers.html'],
      gamesCatalog: sampleCatalog,
      initialStorage: { footy_consent: 'accepted' },
      href: 'https://playmaker.best/offline.html',
    });
    const legacyQueue = JSON.parse(legacyAcceptedRes.store.playmaker_offline_telemetry_queue);
    assert.strictEqual(legacyQueue.length, 1);
    assert.strictEqual(legacyQueue[0].eventName, 'offline_fallback_shown');
    assert.strictEqual(legacyQueue[0].gameId, 'offline');
    assert.strictEqual(legacyQueue[0].puzzleNum, 0);
    assert.strictEqual(legacyQueue[0].puzzleId, 0);
    assert.strictEqual(legacyQueue[0].url, 'https://playmaker.best/offline.html');

    // Consent denied (and denied overriding legacy accepted) must not write any offline telemetry queue entries
    for (const deniedStorage of [
      { playmaker_cookie_consent: 'denied' },
      { playmaker_cookie_consent: 'denied', footy_consent: 'accepted' },
      { footy_consent: 'declined' },
    ]) {
      const deniedRes = await runOfflinePageScript(OFFLINE_EN_HTML, {
        cachedUrls: ['https://playmaker.best/games/top_transfers.html'],
        gamesCatalog: sampleCatalog,
        initialStorage: deniedStorage,
      });
      deniedRes.retryBtn.click();
      assert.strictEqual(
        deniedRes.store.playmaker_offline_telemetry_queue,
        undefined,
        `Denied consent (${JSON.stringify(deniedStorage)}) must not write to playmaker_offline_telemetry_queue`
      );
    }

    // Queue respects 100-item cap
    const prefilled = Array.from({ length: 100 }, (_, i) => ({
      eventName: `ev_${i}`,
      params: {},
      timestamp: new Date().toISOString(),
      locale: 'en',
      display_mode: 'browser',
    }));
    const cappedRes = await runOfflinePageScript(OFFLINE_EN_HTML, {
      cachedUrls: ['https://playmaker.best/games/top_transfers.html'],
      gamesCatalog: sampleCatalog,
      initialStorage: {
        playmaker_cookie_consent: 'granted',
        playmaker_offline_telemetry_queue: JSON.stringify(prefilled),
      },
    });
    const cappedQueue = JSON.parse(cappedRes.store.playmaker_offline_telemetry_queue);
    assert.strictEqual(cappedQueue.length, 100, 'Offline queue must be capped at 100 items');
    assert.strictEqual(cappedQueue[99].eventName, 'offline_fallback_shown');

    // ES with cached /es/ lobby (and without /games.json in CacheStorage): keeps #lobby-btn visible, renders Spanish titles with recovery UTM
    const esRes = await runOfflinePageScript(OFFLINE_ES_HTML, {
      cachedUrls: [
        'https://playmaker.best/es/',
        'https://playmaker.best/es/games/top_transfers.html',
        'https://playmaker.best/es/games/club_connect_p9.html',
      ],
      gamesCatalog: null,
      initialStorage: { playmaker_cookie_consent: 'granted' },
      href: 'https://playmaker.best/es/offline.html',
    });
    assert.strictEqual(
      esRes.getGamesJsonMatchCalls(),
      0,
      'es/offline.html must resolve titles from inline map without calling ca.match("/games.json")'
    );
    assert.strictEqual(esRes.lobbyBtn.hidden, false, 'ES cached lobby button must remain visible');
    assert.strictEqual(esRes.cachedWrap.hidden, false, 'ES cached games section must be visible');
    assert.strictEqual(esRes.cachedList.children.length, 2, 'ES must list both ES cached games');
    assert.strictEqual(
      esRes.cachedList.children[0].href,
      `/es/games/top_transfers.html${RECOVERY_QS}`
    );
    assert.strictEqual(esRes.cachedList.children[0].children[0].textContent, 'Top Fichajes');
    assert.strictEqual(
      esRes.cachedList.children[1].href,
      `/es/games/club_connect.html${RECOVERY_QS}`
    );
    assert.strictEqual(esRes.cachedList.children[1].children[0].textContent, 'Conexión de Clubes');
    const esQueue = JSON.parse(esRes.store.playmaker_offline_telemetry_queue);
    assert.strictEqual(esQueue[0].locale, 'es');
    assert.strictEqual(esQueue[0].display_mode, 'browser');
    assert.strictEqual(esQueue[0].gameId, 'offline');
    assert.strictEqual(esQueue[0].puzzleNum, 0);
    assert.strictEqual(esQueue[0].puzzleId, 0);
    assert.strictEqual(esQueue[0].url, 'https://playmaker.best/es/offline.html');

    // PT with cached /pt/ lobby (and without /games.json in CacheStorage): keeps #lobby-btn visible,
    // renders Portuguese titles with recovery UTM, and records pt-BR telemetry
    const ptRes = await runOfflinePageScript(OFFLINE_PT_HTML, {
      cachedUrls: [
        'https://playmaker.best/pt/',
        'https://playmaker.best/pt/games/top_transfers.html',
        'https://playmaker.best/pt/games/club_connect_p9.html',
        'https://playmaker.best/pt/games/top_scorers_d1.html',
      ],
      gamesCatalog: null,
      initialStorage: { playmaker_cookie_consent: 'granted' },
      href: 'https://playmaker.best/pt/offline.html',
    });
    assert.strictEqual(
      ptRes.getGamesJsonMatchCalls(),
      0,
      'pt/offline.html must resolve titles from inline map without calling ca.match("/games.json")'
    );
    assert.strictEqual(ptRes.lobbyBtn.hidden, false, 'PT cached lobby button must remain visible');
    assert.strictEqual(ptRes.cachedWrap.hidden, false, 'PT cached games section must be visible');
    assert.strictEqual(ptRes.cachedList.children.length, 3, 'PT must list all PT cached games');
    assert.strictEqual(
      ptRes.cachedList.children[0].href,
      `/pt/games/top_transfers.html${RECOVERY_QS}`
    );
    assert.strictEqual(ptRes.cachedList.children[0].children[0].textContent, 'Top Transferências');
    assert.strictEqual(
      ptRes.cachedList.children[1].href,
      `/pt/games/club_connect.html${RECOVERY_QS}`
    );
    assert.strictEqual(ptRes.cachedList.children[1].children[0].textContent, 'Conexão de Clubes');
    assert.strictEqual(
      ptRes.cachedList.children[2].href,
      `/pt/games/top_scorers_d1.html${RECOVERY_QS}`
    );
    assert.strictEqual(ptRes.cachedList.children[2].children[0].textContent, 'Artilheiros');
    const ptQueue = JSON.parse(ptRes.store.playmaker_offline_telemetry_queue);
    assert.strictEqual(ptQueue[0].locale, 'pt-BR');
    assert.strictEqual(ptQueue[0].display_mode, 'browser');
    assert.strictEqual(ptQueue[0].gameId, 'offline');
    assert.strictEqual(ptQueue[0].puzzleNum, 0);
    assert.strictEqual(ptQueue[0].puzzleId, 0);
    assert.strictEqual(ptQueue[0].url, 'https://playmaker.best/pt/offline.html');

    // EN archive suffix grouping: _d1-_d7 and combined _dN_pM archive entries map to base game IDs
    // with localized titles, prefer canonical daily routes when present, never create duplicates,
    // and never emit archive slugs in to_game
    const archiveCatalog = [
      ...sampleCatalog,
      { id: 'top_scorers', name: 'Top Scorers', name_es: 'Máximos Goleadores' },
      { id: 'linem_up', name: "Lin'em Up", name_es: 'Once Inicial' },
    ];
    const enArchiveRes = await runOfflinePageScript(OFFLINE_EN_HTML, {
      cachedUrls: [
        'https://playmaker.best/games/top_transfers.html',
        'https://playmaker.best/games/club_connect_p9.html',
        'https://playmaker.best/games/top_transfers_d1.html',
        'https://playmaker.best/games/top_transfers_d2.html',
        'https://playmaker.best/games/top_transfers_d3.html',
        'https://playmaker.best/games/top_scorers_d4.html',
        'https://playmaker.best/games/top_scorers_d5.html',
        'https://playmaker.best/games/club_connect_d6.html',
        'https://playmaker.best/games/club_connect_d7.html',
        'https://playmaker.best/games/top_scorers_d1_p9.html',
      ],
      gamesCatalog: archiveCatalog,
      initialStorage: { playmaker_cookie_consent: 'granted' },
      href: 'https://playmaker.best/offline.html',
    });
    assert.strictEqual(enArchiveRes.cachedWrap.hidden, false);
    assert.strictEqual(
      enArchiveRes.cachedList.children.length,
      3,
      'EN must group _d1-_d7 and _dN_pM archive routes under base game IDs without duplicates'
    );
    assert.strictEqual(
      enArchiveRes.cachedList.children[0].href,
      `/games/top_transfers.html${RECOVERY_QS}`
    );
    assert.strictEqual(
      enArchiveRes.cachedList.children[0].children[0].textContent,
      'Top Transfers'
    );
    assert.strictEqual(
      enArchiveRes.cachedList.children[1].href,
      `/games/club_connect.html${RECOVERY_QS}`
    );
    assert.strictEqual(enArchiveRes.cachedList.children[1].children[0].textContent, 'Club Connect');
    assert.strictEqual(
      enArchiveRes.cachedList.children[2].href,
      `/games/top_scorers_d4.html${RECOVERY_QS}`
    );
    assert.strictEqual(enArchiveRes.cachedList.children[2].children[0].textContent, 'Top Scorers');
    enArchiveRes.cachedList.children[0].click();
    enArchiveRes.cachedList.children[1].click();
    enArchiveRes.cachedList.children[2].click();
    const enArchiveQueue = JSON.parse(enArchiveRes.store.playmaker_offline_telemetry_queue);
    assert.strictEqual(enArchiveQueue[0].params.cached_game_count, 3);
    assert.strictEqual(enArchiveQueue[1].params.to_game, 'top_transfers');
    assert.strictEqual(enArchiveQueue[2].params.to_game, 'club_connect');
    assert.strictEqual(enArchiveQueue[3].params.to_game, 'top_scorers');
    for (const ev of enArchiveQueue) {
      if (ev.params && ev.params.to_game) {
        assert.ok(
          !/_d\d+$/.test(ev.params.to_game),
          `EN to_game must never contain archive suffix: ${ev.params.to_game}`
        );
      }
    }

    // Archive-only cache entry links directly to cached archive page with localized base title
    const enArchiveOnlyRes = await runOfflinePageScript(OFFLINE_EN_HTML, {
      cachedUrls: [
        'https://playmaker.best/games/top_scorers_d1.html',
        'https://playmaker.best/games/top_scorers_d1_p9.html',
      ],
      gamesCatalog: archiveCatalog,
      initialStorage: { playmaker_cookie_consent: 'granted' },
      href: 'https://playmaker.best/offline.html',
    });
    assert.strictEqual(enArchiveOnlyRes.cachedWrap.hidden, false);
    assert.strictEqual(enArchiveOnlyRes.cachedList.children.length, 1);
    assert.strictEqual(
      enArchiveOnlyRes.cachedList.children[0].href,
      `/games/top_scorers_d1.html${RECOVERY_QS}`
    );
    assert.strictEqual(
      enArchiveOnlyRes.cachedList.children[0].children[0].textContent,
      'Top Scorers'
    );
    const enArchiveOnlyQueue = JSON.parse(enArchiveOnlyRes.store.playmaker_offline_telemetry_queue);
    assert.strictEqual(enArchiveOnlyQueue[0].params.cached_game_count, 1);

    // ES archive suffix grouping: _d1-_d7 and combined _dN_pM map to localized Spanish titles
    const esArchiveRes = await runOfflinePageScript(OFFLINE_ES_HTML, {
      cachedUrls: [
        'https://playmaker.best/es/',
        'https://playmaker.best/es/games/top_transfers.html',
        'https://playmaker.best/es/games/club_connect_p9.html',
        'https://playmaker.best/es/games/top_transfers_d1.html',
        'https://playmaker.best/es/games/top_transfers_d2.html',
        'https://playmaker.best/es/games/top_transfers_d3.html',
        'https://playmaker.best/es/games/top_scorers_d4.html',
        'https://playmaker.best/es/games/top_scorers_d5.html',
        'https://playmaker.best/es/games/club_connect_d6.html',
        'https://playmaker.best/es/games/club_connect_d7.html',
        'https://playmaker.best/es/games/club_connect_d1_p9.html',
      ],
      gamesCatalog: archiveCatalog,
      initialStorage: { playmaker_cookie_consent: 'granted' },
      href: 'https://playmaker.best/es/offline.html',
    });
    assert.strictEqual(esArchiveRes.lobbyBtn.hidden, false);
    assert.strictEqual(esArchiveRes.cachedWrap.hidden, false);
    assert.strictEqual(
      esArchiveRes.cachedList.children.length,
      3,
      'ES must group _d1-_d7 and _dN_pM archive routes under localized base game IDs'
    );
    assert.strictEqual(
      esArchiveRes.cachedList.children[0].href,
      `/es/games/top_transfers.html${RECOVERY_QS}`
    );
    assert.strictEqual(esArchiveRes.cachedList.children[0].children[0].textContent, 'Top Fichajes');
    assert.strictEqual(
      esArchiveRes.cachedList.children[1].href,
      `/es/games/club_connect.html${RECOVERY_QS}`
    );
    assert.strictEqual(
      esArchiveRes.cachedList.children[1].children[0].textContent,
      'Conexión de Clubes'
    );
    assert.strictEqual(
      esArchiveRes.cachedList.children[2].href,
      `/es/games/top_scorers_d4.html${RECOVERY_QS}`
    );
    assert.strictEqual(
      esArchiveRes.cachedList.children[2].children[0].textContent,
      'Máximos Goleadores'
    );
    esArchiveRes.cachedList.children[0].click();
    esArchiveRes.cachedList.children[1].click();
    esArchiveRes.cachedList.children[2].click();
    const esArchiveQueue = JSON.parse(esArchiveRes.store.playmaker_offline_telemetry_queue);
    assert.strictEqual(esArchiveQueue[0].params.cached_game_count, 3);
    assert.strictEqual(esArchiveQueue[1].params.to_game, 'top_transfers');
    assert.strictEqual(esArchiveQueue[2].params.to_game, 'club_connect');
    assert.strictEqual(esArchiveQueue[3].params.to_game, 'top_scorers');
    for (const ev of esArchiveQueue) {
      if (ev.params && ev.params.to_game) {
        assert.ok(
          !/_d\d+$/.test(ev.params.to_game),
          `ES to_game must never contain archive suffix: ${ev.params.to_game}`
        );
      }
    }

    // EN & ES League Mode route discovery (all 12 promoted modes, optional index.html suffix,
    // hub exclusion, LaLiga/Mundial labels, and world-cup/mundial club_connect exclusion)
    const leagueCatalog = [
      ...archiveCatalog,
      { id: 'this_and_that', name: 'This & That', name_es: 'Esto y Aquello' },
      { id: 'player_chain', name: 'Player Chain', name_es: 'Cadena de Jugadores' },
      { id: 'transfer_destination', name: 'Transfer Destination', name_es: 'Destino de Fichaje' },
      { id: 'more_or_less', name: 'More or Less', name_es: 'Más o Menos' },
    ];
    const enLeagueRes = await runOfflinePageScript(OFFLINE_EN_HTML, {
      cachedUrls: [
        'https://playmaker.best/leagues/index.html',
        'https://playmaker.best/leagues/premier-league/index.html',
        'https://playmaker.best/leagues/premier-league/top-transfers/',
        'https://playmaker.best/leagues/premier-league/top-transfers/index.html',
        'https://playmaker.best/leagues/premier-league/this-and-that/',
        'https://playmaker.best/leagues/la-liga/player-chain/index.html',
        'https://playmaker.best/leagues/world-cup/transfer-destination/',
        'https://playmaker.best/leagues/world-cup/linem-up/index.html',
        'https://playmaker.best/leagues/world-cup/club-connect/',
        'https://playmaker.best/es/ligas/la-liga/top-fichajes/',
      ],
      gamesCatalog: leagueCatalog,
      initialStorage: { playmaker_cookie_consent: 'granted' },
      href: 'https://playmaker.best/offline.html',
    });
    assert.strictEqual(enLeagueRes.cachedWrap.hidden, false);
    assert.strictEqual(enLeagueRes.cachedList.children.length, 5);
    assert.strictEqual(
      enLeagueRes.cachedList.children[0].href,
      `/leagues/premier-league/top-transfers/${RECOVERY_QS}`
    );
    assert.strictEqual(
      enLeagueRes.cachedList.children[0].children[0].textContent,
      'Premier League · Top Transfers'
    );
    assert.strictEqual(
      enLeagueRes.cachedList.children[1].href,
      `/leagues/premier-league/this-and-that/${RECOVERY_QS}`
    );
    assert.strictEqual(
      enLeagueRes.cachedList.children[1].children[0].textContent,
      'Premier League · This & That'
    );
    assert.strictEqual(
      enLeagueRes.cachedList.children[2].href,
      `/leagues/la-liga/player-chain/${RECOVERY_QS}`
    );
    assert.strictEqual(
      enLeagueRes.cachedList.children[2].children[0].textContent,
      'La Liga · Player Chain'
    );
    assert.strictEqual(
      enLeagueRes.cachedList.children[3].href,
      `/leagues/world-cup/transfer-destination/${RECOVERY_QS}`
    );
    assert.strictEqual(
      enLeagueRes.cachedList.children[3].children[0].textContent,
      'World Cup · Transfer Destination'
    );
    assert.strictEqual(
      enLeagueRes.cachedList.children[4].href,
      `/leagues/world-cup/linem-up/${RECOVERY_QS}`
    );
    assert.strictEqual(
      enLeagueRes.cachedList.children[4].children[0].textContent,
      "World Cup · Lin'em Up"
    );
    enLeagueRes.cachedList.children[1].click();
    const enLeagueQueue = JSON.parse(enLeagueRes.store.playmaker_offline_telemetry_queue);
    assert.strictEqual(enLeagueQueue[0].params.cached_game_count, 5);
    assert.strictEqual(enLeagueQueue[1].params.to_game, 'premier-league/this_and_that');

    const esLeagueRes = await runOfflinePageScript(OFFLINE_ES_HTML, {
      cachedUrls: [
        'https://playmaker.best/es/ligas/index.html',
        'https://playmaker.best/es/ligas/mundial/index.html',
        'https://playmaker.best/es/ligas/mundial/destino-de-fichaje/',
        'https://playmaker.best/es/ligas/mundial/destino-de-fichaje/index.html',
        'https://playmaker.best/es/ligas/world-cup/top-fichajes/',
        'https://playmaker.best/es/ligas/la-liga/esto-y-aquello/',
        'https://playmaker.best/es/ligas/la-liga/once-inicial/index.html',
        'https://playmaker.best/es/ligas/mundial/conexion-de-clubes/',
        'https://playmaker.best/es/ligas/world-cup/conexion-de-clubes/',
        'https://playmaker.best/leagues/la-liga/top-transfers/',
      ],
      gamesCatalog: leagueCatalog,
      initialStorage: { playmaker_cookie_consent: 'granted' },
      href: 'https://playmaker.best/es/offline.html',
    });
    assert.strictEqual(esLeagueRes.cachedWrap.hidden, false);
    assert.strictEqual(esLeagueRes.cachedList.children.length, 4);
    assert.strictEqual(
      esLeagueRes.cachedList.children[0].href,
      `/es/ligas/mundial/destino-de-fichaje/${RECOVERY_QS}`
    );
    assert.strictEqual(
      esLeagueRes.cachedList.children[0].children[0].textContent,
      'Mundial · Destino de Fichaje'
    );
    assert.strictEqual(
      esLeagueRes.cachedList.children[1].href,
      `/es/ligas/world-cup/top-fichajes/${RECOVERY_QS}`
    );
    assert.strictEqual(
      esLeagueRes.cachedList.children[1].children[0].textContent,
      'Mundial · Top Fichajes'
    );
    assert.strictEqual(
      esLeagueRes.cachedList.children[2].href,
      `/es/ligas/la-liga/esto-y-aquello/${RECOVERY_QS}`
    );
    assert.strictEqual(
      esLeagueRes.cachedList.children[2].children[0].textContent,
      'LaLiga · Esto y Aquello'
    );
    assert.strictEqual(
      esLeagueRes.cachedList.children[3].href,
      `/es/ligas/la-liga/once-inicial/${RECOVERY_QS}`
    );
    assert.strictEqual(
      esLeagueRes.cachedList.children[3].children[0].textContent,
      'LaLiga · Once Inicial'
    );
    esLeagueRes.cachedList.children[0].click();
    const esLeagueQueue = JSON.parse(esLeagueRes.store.playmaker_offline_telemetry_queue);
    assert.strictEqual(esLeagueQueue[0].params.cached_game_count, 4);
    assert.strictEqual(esLeagueQueue[1].params.to_game, 'mundial/transfer_destination');

    const ptLeagueRes = await runOfflinePageScript(OFFLINE_PT_HTML, {
      cachedUrls: [
        'https://playmaker.best/pt/ligas/index.html',
        'https://playmaker.best/pt/ligas/brasileirao/',
        'https://playmaker.best/pt/ligas/brasileirao/index.html',
        'https://playmaker.best/pt/ligas/copa-libertadores/',
        'https://playmaker.best/pt/ligas/copa-libertadores/index.html',
        'https://playmaker.best/pt/ligas/brasileirao/maiores-transferencias/',
        'https://playmaker.best/pt/ligas/brasileirao/maiores-transferencias/index.html',
        'https://playmaker.best/pt/ligas/copa-libertadores/conexao-de-clubes/',
        'https://playmaker.best/pt/ligas/copa-do-mundo/destino-da-transferencia/',
        'https://playmaker.best/pt/ligas/world-cup/escalacao-historica/index.html',
        'https://playmaker.best/pt/ligas/copa-do-mundo/conexao-de-clubes/',
        'https://playmaker.best/pt/ligas/world-cup/conexao-de-clubes/',
        'https://playmaker.best/pt/ligas/brasileirao/top-fichajes/',
        'https://playmaker.best/leagues/la-liga/top-transfers/',
      ],
      gamesCatalog: null,
      initialStorage: { playmaker_cookie_consent: 'granted' },
      href: 'https://playmaker.best/pt/offline.html',
    });
    assert.strictEqual(ptLeagueRes.cachedWrap.hidden, false);
    assert.strictEqual(ptLeagueRes.cachedList.children.length, 4);
    assert.strictEqual(
      ptLeagueRes.cachedList.children[0].href,
      `/pt/ligas/brasileirao/maiores-transferencias/${RECOVERY_QS}`
    );
    assert.strictEqual(
      ptLeagueRes.cachedList.children[0].children[0].textContent,
      'Brasileirão Série A · Top Transferências'
    );
    assert.strictEqual(
      ptLeagueRes.cachedList.children[1].href,
      `/pt/ligas/copa-libertadores/conexao-de-clubes/${RECOVERY_QS}`
    );
    assert.strictEqual(
      ptLeagueRes.cachedList.children[1].children[0].textContent,
      'Copa Libertadores · Conexão de Clubes'
    );
    assert.strictEqual(
      ptLeagueRes.cachedList.children[2].href,
      `/pt/ligas/copa-do-mundo/destino-da-transferencia/${RECOVERY_QS}`
    );
    assert.strictEqual(
      ptLeagueRes.cachedList.children[2].children[0].textContent,
      'Copa do Mundo · Destino da Transferência'
    );
    assert.strictEqual(
      ptLeagueRes.cachedList.children[3].href,
      `/pt/ligas/world-cup/escalacao-historica/${RECOVERY_QS}`
    );
    assert.strictEqual(
      ptLeagueRes.cachedList.children[3].children[0].textContent,
      'Copa do Mundo · Escalação'
    );
    ptLeagueRes.cachedList.children[0].click();
    const ptLeagueQueue = JSON.parse(ptLeagueRes.store.playmaker_offline_telemetry_queue);
    assert.strictEqual(ptLeagueQueue[0].locale, 'pt-BR');
    assert.strictEqual(ptLeagueQueue[0].params.cached_game_count, 4);
    assert.strictEqual(ptLeagueQueue[1].params.to_game, 'brasileirao/top_transfers');

    // 6. SW offline canonical matching preserves manifest UTM URLs
    const swHarness = createSwHarness(() => Promise.reject(new Error('offline')));
    const swCache = new Map([
      ['https://playmaker.best/', createResponse('<html>EN Lobby</html>', { status: 200 })],
      ['https://playmaker.best/es/', createResponse('<html>ES Lobby</html>', { status: 200 })],
      ['https://playmaker.best/pt/', createResponse('<html>PT Lobby</html>', { status: 200 })],
      [
        'https://playmaker.best/games/top_transfers.html',
        createResponse('<html>Top Transfers</html>', { status: 200 }),
      ],
      [
        'https://playmaker.best/es/games/top_transfers.html',
        createResponse('<html>Top Fichajes</html>', { status: 200 }),
      ],
      [
        'https://playmaker.best/pt/games/top_transfers.html',
        createResponse('<html>Maiores Transferências</html>', { status: 200 }),
      ],
    ]);
    swHarness.cachesByName.set(activeCacheName, swCache);
    for (const [utmUrl, expectedBody] of [
      ['https://playmaker.best/?utm_source=pwa&utm_medium=homescreen', '<html>EN Lobby</html>'],
      ['https://playmaker.best/es/?utm_source=pwa&utm_medium=homescreen', '<html>ES Lobby</html>'],
      ['https://playmaker.best/pt/?utm_source=pwa&utm_medium=homescreen', '<html>PT Lobby</html>'],
      [
        'https://playmaker.best/games/top_transfers.html?utm_source=pwa&utm_medium=shortcut&utm_content=top_transfers',
        '<html>Top Transfers</html>',
      ],
      [
        'https://playmaker.best/es/games/top_transfers.html?utm_source=offline_fallback&utm_medium=cached_game',
        '<html>Top Fichajes</html>',
      ],
      [
        'https://playmaker.best/pt/games/top_transfers.html?utm_source=offline_fallback&utm_medium=cached_game',
        '<html>Maiores Transferências</html>',
      ],
    ]) {
      const r = await swHarness.dispatchFetch(utmUrl, {
        mode: 'navigate',
        destination: 'document',
      });
      assert.strictEqual(r.response._body, expectedBody, `${utmUrl} must resolve offline`);
    }

    console.log(
      '✓ 5. offline.html and es/offline.html render cached games, queue bounded offline telemetry, and sw.js resolves UTM URLs offline'
    );
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
