/**
 * tests/test_ga4_pageview_deduplication.js
 *
 * Runtime unit tests verifying that games/footy-ui.js does NOT bridge `page_view`
 * to window.gtag (preventing duplicate GA4 page_view events alongside inline
 * gtag("config", "G-8BC1041NX3")), while preserving:
 *   1. Webhook `page_view` delivery to FEEDBACK_WEBHOOK_URL when consent is granted
 *   2. GA4 + webhook bridging for all non-page_view gameplay/funnel events
 *   3. Strict GDPR Consent Mode v2 gating when consent is unset or denied
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const footyUiCode = fs.readFileSync(path.join(__dirname, '../games/footy-ui.js'), 'utf8');

function createMockElement(tag = 'div', id = '') {
  const classes = new Set();
  return {
    tagName: String(tag).toUpperCase(),
    id,
    className: '',
    innerHTML: '',
    textContent: '',
    style: { setProperty: () => {} },
    dataset: {},
    attributes: {},
    children: [],
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    getAttribute(name) {
      return this.attributes[name] || null;
    },
    setAttribute(name, val) {
      this.attributes[name] = String(val);
    },
    querySelector: (sel) => createMockElement('div', sel),
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
    remove: () => {},
  };
}

function createRuntimeEnv({
  url = 'https://playmaker.best/',
  consent = 'granted',
  readyState = 'loading',
  gaMeasurementId = 'G-8BC1041NX3',
} = {}) {
  const parsedUrl = new URL(url);
  const localStorageStore = {};
  const sessionStorageStore = {};
  if (consent !== null && consent !== undefined) {
    localStorageStore.playmaker_cookie_consent = consent;
  }

  const gtagCalls = [];
  const fetchCalls = [];
  const docListeners = {};

  const mockDoc = {
    readyState,
    referrer: '',
    documentElement: {
      lang: parsedUrl.pathname.startsWith('/es') ? 'es' : 'en',
      style: { setProperty: () => {} },
    },
    head: createMockElement('head'),
    body: createMockElement('body'),
    createElement: (tag) => createMockElement(tag),
    getElementById(id) {
      for (const child of mockDoc.body.children) {
        if (child.id === id) return child;
        if (child.innerHTML && child.innerHTML.includes(`id="${id}"`)) {
          return createMockElement('div', id);
        }
      }
      return null;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener(event, handler) {
      if (!docListeners[event]) docListeners[event] = [];
      docListeners[event].push(handler);
    },
    removeEventListener: () => {},
  };

  const mockFetch = (targetUrl, opts) => {
    fetchCalls.push({ url: targetUrl, opts });
    return Promise.resolve({
      ok: true,
      text: () => Promise.resolve('{}'),
      json: () => Promise.resolve({}),
    });
  };

  const mockGtag = (...args) => {
    gtagCalls.push(args);
  };

  const mockWin = {
    location: {
      href: url,
      hostname: parsedUrl.hostname,
      pathname: parsedUrl.pathname,
      search: parsedUrl.search,
      hash: parsedUrl.hash,
    },
    document: mockDoc,
    localStorage: {
      getItem: (k) => (k in localStorageStore ? localStorageStore[k] : null),
      setItem: (k, v) => {
        localStorageStore[k] = String(v);
      },
      removeItem: (k) => {
        delete localStorageStore[k];
      },
      clear: () => {
        Object.keys(localStorageStore).forEach((k) => delete localStorageStore[k]);
      },
    },
    sessionStorage: {
      getItem: (k) => (k in sessionStorageStore ? sessionStorageStore[k] : null),
      setItem: (k, v) => {
        sessionStorageStore[k] = String(v);
      },
      removeItem: (k) => {
        delete sessionStorageStore[k];
      },
      clear: () => {
        Object.keys(sessionStorageStore).forEach((k) => delete sessionStorageStore[k]);
      },
    },
    fetch: mockFetch,
    gtag: mockGtag,
    dataLayer: [],
    navigator: {
      userAgent: 'Mozilla/5.0 (Node Test)',
      language: 'en-US',
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    URL,
    URLSearchParams,
    console,
    Date,
    Math,
    JSON,
    setTimeout,
    clearTimeout,
    crypto: {
      randomUUID: () => '11111111-2222-3333-4444-555555555555',
    },
  };

  mockWin.window = mockWin;
  mockWin.self = mockWin;
  mockWin.globalThis = mockWin;
  mockDoc.defaultView = mockWin;

  // Simulate inline GA4 head snippet before games/footy-ui.js loads
  mockWin.gtag('consent', 'default', {
    analytics_storage: 'denied',
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
  });
  mockWin.gtag('js', new Date());
  mockWin.gtag('config', gaMeasurementId);

  const context = vm.createContext(mockWin);
  vm.runInContext(footyUiCode, context, { filename: 'games/footy-ui.js' });

  const fireDOMContentLoaded = () => {
    mockDoc.readyState = 'interactive';
    (docListeners['DOMContentLoaded'] || []).forEach((fn) => fn());
  };

  return {
    FootyUI: mockWin.FootyUI,
    gtagCalls,
    fetchCalls,
    fireDOMContentLoaded,
  };
}

function getWebhookEvents(fetchCalls) {
  const out = [];
  for (const c of fetchCalls) {
    if (!c.opts || c.opts.method !== 'POST' || typeof c.opts.body !== 'string') continue;
    const body = JSON.parse(c.opts.body);
    if (body && body.type === 'analytics_batch' && Array.isArray(body.events)) {
      for (const ev of body.events) {
        out.push({ url: c.url, body: ev });
      }
    } else if (body && body.type === 'event') {
      out.push({ url: c.url, body });
    }
  }
  return out;
}

console.log('=== Running GA4 page_view Deduplication Runtime Tests ===\n');

// Test 1: Consented page load (readyState === 'loading' + DOMContentLoaded) on EN lobby
{
  const { FootyUI, gtagCalls, fetchCalls, fireDOMContentLoaded } = createRuntimeEnv({
    url: 'https://playmaker.best/',
    consent: 'granted',
    readyState: 'loading',
  });
  fireDOMContentLoaded();
  FootyUI.flushAnalyticsBatch();

  const configCalls = gtagCalls.filter((c) => c[0] === 'config' && c[1] === 'G-8BC1041NX3');
  const manualPageViewCalls = gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'page_view');
  const webhookPageViews = getWebhookEvents(fetchCalls).filter(
    (e) => e.body.eventName === 'page_view'
  );

  assert.strictEqual(
    configCalls.length,
    1,
    'Inline gtag("config", "G-8BC1041NX3") should be recorded once'
  );
  assert.strictEqual(
    manualPageViewCalls.length,
    0,
    'footy-ui.js must emit 0 manual gtag("event", "page_view") calls'
  );
  assert.strictEqual(
    webhookPageViews.length,
    1,
    'footy-ui.js must emit exactly 1 webhook page_view call'
  );
  console.log(
    '✓ Test 1 Passed: Consented EN lobby load (DOMContentLoaded) fires 0 manual gtag page_view and 1 webhook page_view'
  );
}

// Test 2: Consented page load (readyState === 'complete') on ES game page
{
  const { FootyUI, gtagCalls, fetchCalls } = createRuntimeEnv({
    url: 'https://playmaker.best/es/games/top_transfers.html',
    consent: 'granted',
    readyState: 'complete',
  });
  FootyUI.flushAnalyticsBatch();

  const manualPageViewCalls = gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'page_view');
  const webhookPageViews = getWebhookEvents(fetchCalls).filter(
    (e) => e.body.eventName === 'page_view'
  );

  assert.strictEqual(
    manualPageViewCalls.length,
    0,
    'ES game page must emit 0 manual gtag("event", "page_view") calls'
  );
  assert.strictEqual(
    webhookPageViews.length,
    1,
    'ES game page must emit exactly 1 webhook page_view call'
  );
  console.log(
    '✓ Test 2 Passed: Consented ES game load (readyState=complete) fires 0 manual gtag page_view and 1 webhook page_view'
  );
}

// Test 3: Direct FootyUI.trackEvent('page_view') still sends to webhook only, not gtag (and deduplicates repeat calls)
{
  const { FootyUI, gtagCalls, fetchCalls } = createRuntimeEnv({
    url: 'https://playmaker.best/games/top_scorers.html',
    consent: 'granted',
    readyState: 'loading',
  });
  gtagCalls.length = 0;
  fetchCalls.length = 0;

  FootyUI.trackEvent('page_view');
  FootyUI.trackEvent('page_view');
  FootyUI.flushAnalyticsBatch();

  const manualPageViewCalls = gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'page_view');
  const webhookPageViews = getWebhookEvents(fetchCalls).filter(
    (e) => e.body.eventName === 'page_view'
  );

  assert.strictEqual(
    manualPageViewCalls.length,
    0,
    'Direct trackEvent("page_view") must not call gtag'
  );
  assert.strictEqual(
    webhookPageViews.length,
    1,
    'Direct trackEvent("page_view") must POST to webhook once and deduplicate repeats'
  );
  console.log(
    '✓ Test 3 Passed: Direct trackEvent("page_view") skips gtag and posts once to webhook'
  );
}

// Test 4: Core gameplay & funnel events continue bridging to both GA4 and webhook
{
  const { FootyUI, gtagCalls, fetchCalls } = createRuntimeEnv({
    url: 'https://playmaker.best/games/top_transfers.html',
    consent: 'granted',
    readyState: 'complete',
  });
  gtagCalls.length = 0;
  fetchCalls.length = 0;

  const events = ['game_start', 'guess', 'hint', 'give_up', 'game_end', 'share'];
  for (const ev of events) {
    FootyUI.trackEvent(ev, { gameId: 'top_transfers', puzzleNum: 100 });
  }
  FootyUI.flushAnalyticsBatch();

  for (const ev of events) {
    const gaCount = gtagCalls.filter((c) => c[0] === 'event' && c[1] === ev).length;
    const whCount = getWebhookEvents(fetchCalls).filter((e) => e.body.eventName === ev).length;
    assert.strictEqual(gaCount, 1, `Expected 1 gtag('event', '${ev}') call, got ${gaCount}`);
    assert.strictEqual(whCount, 1, `Expected 1 webhook '${ev}' call, got ${whCount}`);
  }
  console.log(
    '✓ Test 4 Passed: game_start, guess, hint, give_up, game_end, and share still bridge to both GA4 and webhook'
  );
}

// Test 5: Consent Mode v2 gating — unset or denied consent fires 0 gtag events and 0 webhook events
for (const consentState of [null, 'denied']) {
  const { FootyUI, gtagCalls, fetchCalls, fireDOMContentLoaded } = createRuntimeEnv({
    url: 'https://playmaker.best/games/top_transfers.html',
    consent: consentState,
    readyState: 'loading',
  });
  fireDOMContentLoaded();
  FootyUI.trackEvent('page_view');
  FootyUI.trackEvent('game_start');

  const gtagEvents = gtagCalls.filter((c) => c[0] === 'event');
  const webhookEvents = getWebhookEvents(fetchCalls);

  assert.strictEqual(gtagEvents.length, 0, `Consent=${consentState} must emit 0 gtag events`);
  assert.strictEqual(webhookEvents.length, 0, `Consent=${consentState} must emit 0 webhook events`);
}
console.log('✓ Test 5 Passed: Consent unset and denied emit 0 gtag events and 0 webhook events');

console.log('\n🎉 ALL GA4 PAGE_VIEW DEDUPLICATION TESTS PASSED!\n');
setImmediate(() => process.exit(0));
