'use strict';

/**
 * test_sw_google_fonts_cache.js — Service Worker Google Fonts Caching Suite
 * =========================================================================
 * Verifies sw.js cross-origin caching rules in an isolated VM:
 *  1. https://fonts.googleapis.com uses Stale-While-Revalidate (caches both
 *     HTTP 200 and opaque responses, serves cached immediately on repeat visit,
 *     revalidates in background via event.waitUntil).
 *  2. https://fonts.gstatic.com uses Cache-First (fetches and caches on miss,
 *     serves cached immediately with zero network fetches on repeat visit).
 *  3. Unrelated cross-origin requests (e.g. GA4, Apps Script) are bypassed
 *     (event.respondWith is never called).
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.resolve(__dirname, '..');
const SW_CODE = fs.readFileSync(path.join(REPO_ROOT, 'sw.js'), 'utf8');

function createSwHarness(fetchImpl) {
  const cachesByName = new Map();
  const listeners = {};
  const openedCaches = [];

  function getCacheMap(name) {
    if (!cachesByName.has(name)) {
      cachesByName.set(name, new Map());
    }
    return cachesByName.get(name);
  }

  const sandbox = {
    self: {
      location: { origin: 'https://playmaker.best' },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
      addEventListener(type, fn) {
        listeners[type] = fn;
      },
    },
    caches: {
      open: async (name) => {
        openedCaches.push(name);
        const store = getCacheMap(name);
        return {
          match: async (req) => store.get(typeof req === 'string' ? req : req.url) || undefined,
          put: async (req, res) => {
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
      delete: async (name) => cachesByName.delete(name),
    },
    fetch: fetchImpl,
    Response: function MockResponse(body, init) {
      this.body = body;
      this.status = (init && init.status) || 200;
      this.statusText = (init && init.statusText) || '';
      this.headers = (init && init.headers) || {};
      this.type = 'default';
      this.clone = () => Object.assign({}, this);
    },
    URL,
    console,
  };

  vm.runInNewContext(SW_CODE, sandbox);

  async function dispatchFetch(url, extraReq = {}) {
    let responsePromise = null;
    const waitUntilPromises = [];
    listeners.fetch({
      request: Object.assign(
        {
          method: 'GET',
          url,
          mode: 'no-cors',
          destination: 'style',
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
    if (waitUntilPromises.length) {
      await Promise.all(waitUntilPromises);
    }
    return { intercepted, response };
  }

  return { dispatchFetch, cachesByName, openedCaches };
}

async function runTests() {
  const cacheNameMatch = SW_CODE.match(/const\s+CACHE_NAME\s*=\s*'([^']+)'/);
  assert.ok(cacheNameMatch, 'CACHE_NAME must be defined in sw.js');
  const activeCacheName = cacheNameMatch[1];

  // 1. https://fonts.googleapis.com — Stale-While-Revalidate (handles opaque & 200 responses)
  {
    let fetchCount = 0;
    const responses = [
      {
        status: 0,
        type: 'opaque',
        _body: 'css-v1-opaque',
        clone() {
          return Object.assign({}, this);
        },
      },
      {
        status: 200,
        type: 'cors',
        _body: 'css-v2-fresh',
        clone() {
          return Object.assign({}, this);
        },
      },
    ];
    const harness = createSwHarness(async () => {
      const res = responses[fetchCount];
      fetchCount++;
      return res;
    });

    const cssUrl =
      'https://fonts.googleapis.com/css2?family=Anton&family=Space+Grotesk:wght@300..700&display=swap';

    // Cold visit: fetches from network and stores opaque CSS response under active CACHE_NAME
    const first = await harness.dispatchFetch(cssUrl);
    assert.strictEqual(first.intercepted, true, 'fonts.googleapis.com must be intercepted');
    assert.strictEqual(first.response._body, 'css-v1-opaque');
    assert.strictEqual(fetchCount, 1);
    assert.strictEqual(
      harness.cachesByName.get(activeCacheName).get(cssUrl)._body,
      'css-v1-opaque',
      'Opaque Google Fonts CSS response must be cached under active CACHE_NAME'
    );

    // Repeat visit: serves cached v1 immediately and revalidates v2 in background
    const second = await harness.dispatchFetch(cssUrl);
    assert.strictEqual(second.intercepted, true);
    assert.strictEqual(
      second.response._body,
      'css-v1-opaque',
      'SWR must serve cached Google Fonts CSS immediately'
    );
    assert.strictEqual(fetchCount, 2, 'SWR must revalidate Google Fonts CSS in background');
    assert.strictEqual(
      harness.cachesByName.get(activeCacheName).get(cssUrl)._body,
      'css-v2-fresh',
      'SWR background revalidation must update the cached CSS response'
    );
    console.log('✓ 1. sw.js caches https://fonts.googleapis.com with Stale-While-Revalidate');
  }

  // 2. https://fonts.gstatic.com — Cache-First (zero network requests on repeat visit)
  {
    let fetchCount = 0;
    const harness = createSwHarness(async () => {
      fetchCount++;
      return {
        status: 200,
        type: 'cors',
        _body: 'woff2-binary-v1',
        clone() {
          return Object.assign({}, this);
        },
      };
    });

    const fontUrl = 'https://fonts.gstatic.com/s/anton/v25/1Ptgg87LROyAm3Kz-C8.woff2';

    // Cold visit: fetches and caches
    const first = await harness.dispatchFetch(fontUrl, { mode: 'cors', destination: 'font' });
    assert.strictEqual(first.intercepted, true, 'fonts.gstatic.com must be intercepted');
    assert.strictEqual(first.response._body, 'woff2-binary-v1');
    assert.strictEqual(fetchCount, 1);
    assert.strictEqual(
      harness.cachesByName.get(activeCacheName).get(fontUrl)._body,
      'woff2-binary-v1',
      'WOFF2 font must be cached under active CACHE_NAME'
    );

    // Repeat visit: served from cache with ZERO network fetches
    const second = await harness.dispatchFetch(fontUrl, { mode: 'cors', destination: 'font' });
    assert.strictEqual(second.intercepted, true);
    assert.strictEqual(second.response._body, 'woff2-binary-v1');
    assert.strictEqual(
      fetchCount,
      1,
      'Cache-First must not hit network for cached fonts.gstatic.com WOFF2'
    );
    console.log('✓ 2. sw.js caches https://fonts.gstatic.com with Cache-First');
  }

  // 3. Unrelated cross-origin requests remain bypassed
  {
    let fetchCount = 0;
    const harness = createSwHarness(async () => {
      fetchCount++;
      throw new Error('Unexpected fetch call for bypassed cross-origin request');
    });

    const bypassedUrls = [
      'https://www.googletagmanager.com/gtag/js?id=G-8BC1041NX3',
      'https://www.google-analytics.com/g/collect?v=2',
      'https://script.google.com/macros/s/AKfycb/exec',
      'https://evil-fonts.googleapis.com.example.com/css2',
    ];

    for (const url of bypassedUrls) {
      const res = await harness.dispatchFetch(url);
      assert.strictEqual(res.intercepted, false, `Cross-origin URL must be bypassed: ${url}`);
    }
    assert.strictEqual(fetchCount, 0);
    console.log('✓ 3. sw.js bypasses all non-Google-Fonts cross-origin requests');
  }

  // 4. Offline miss on Google Fonts returns 503 gracefully without throwing
  {
    const harness = createSwHarness(async () => {
      throw new Error('Network offline');
    });

    const cssOffline = await harness.dispatchFetch(
      'https://fonts.googleapis.com/css2?family=Anton&display=swap'
    );
    assert.strictEqual(cssOffline.intercepted, true);
    assert.strictEqual(cssOffline.response.status, 503);

    const fontOffline = await harness.dispatchFetch(
      'https://fonts.gstatic.com/s/anton/v25/offline.woff2'
    );
    assert.strictEqual(fontOffline.intercepted, true);
    assert.strictEqual(fontOffline.response.status, 503);
    console.log('✓ 4. sw.js returns HTTP 503 cleanly on offline Google Fonts cache miss');
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
