/**
 * tests/test_mixpanel_integration.js
 *
 * Offline Node VM & ESM unit tests verifying Playmaker's Mixpanel Analytics +
 * Session Replay integration across both games/footy-ui.{js,min.js} and
 * games/footy-shell.{js,min.js}:
 *   1. Strict consent gating (no script injection or init when consent is null/denied)
 *   2. EU data residency (api_host: https://api-eu.mixpanel.com) & Session Replay config
 *   3. Event & page_view forwarding with consistent snake_case properties
 *   4. Pre-load __SV=1.2 stub queueing, queue cap, ad-blocker onerror & offline resilience
 *   5. Consent revocation (stop_session_recording, opt_out_tracking, reset) & re-grant
 *   6. Non-production host (localhost / 127.0.0.1) suppression
 *   7. Lazy ESM chunk loading parity in games/footy-ui.min.js and games/footy-shell.min.js
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const FOOTY_UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const FOOTY_SHELL_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-shell.js'), 'utf8');

const EXPECTED_TOKEN = '07822ab42facd43a603781563a60cd68';
const EXPECTED_API_HOST = 'https://api-eu.mixpanel.com';
const EXPECTED_CDN_URL = 'https://cdn.mxpnl.com/libs/mixpanel-2-latest.min.js';

function createCompatEnv({
  bundle = 'ui',
  url = 'https://playmaker.best/games/top_transfers.html',
  consent = null,
  onLine = true,
  predefinedMixpanel = undefined,
} = {}) {
  const parsedUrl = new URL(url);
  const lsStore = {};
  const ssStore = {};
  if (consent !== null && consent !== undefined) {
    lsStore.playmaker_cookie_consent = consent;
  }

  const injectedScripts = [];
  const headChildren = [];

  const makeEl = (tag = 'div', id = '') => ({
    tagName: String(tag).toUpperCase(),
    id,
    className: '',
    innerHTML: '',
    textContent: '',
    style: { setProperty: () => {} },
    dataset: {},
    attributes: {},
    children: [],
    classList: { add: () => {}, remove: () => {}, contains: () => false },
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
    querySelector: (sel) => (String(sel).includes('fa-feedback-') ? makeEl('div') : null),
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
    remove: () => {},
  });

  const mockDoc = {
    readyState: 'complete',
    visibilityState: 'visible',
    referrer: '',
    documentElement: {
      lang: parsedUrl.pathname.startsWith('/es')
        ? 'es'
        : parsedUrl.pathname.startsWith('/pt')
          ? 'pt-BR'
          : 'en',
      style: { setProperty: () => {} },
    },
    head: {
      children: headChildren,
      appendChild(el) {
        headChildren.push(el);
        if (el && el.tagName === 'SCRIPT') injectedScripts.push(el);
        return el;
      },
    },
    body: makeEl('body'),
    createElement: (tag) => makeEl(tag),
    getElementById: () => null,
    querySelector: (sel) => {
      if (typeof sel === 'string' && sel.includes(EXPECTED_CDN_URL)) {
        return injectedScripts.find((s) => s.src === EXPECTED_CDN_URL) || null;
      }
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const mockWin = {
    location: {
      href: url,
      origin: parsedUrl.origin,
      hostname: parsedUrl.hostname,
      pathname: parsedUrl.pathname,
      search: parsedUrl.search,
      hash: parsedUrl.hash,
    },
    document: mockDoc,
    localStorage: {
      getItem: (k) => (k in lsStore ? lsStore[k] : null),
      setItem: (k, v) => {
        lsStore[k] = String(v);
      },
      removeItem: (k) => {
        delete lsStore[k];
      },
    },
    sessionStorage: {
      getItem: (k) => (k in ssStore ? ssStore[k] : null),
      setItem: (k, v) => {
        ssStore[k] = String(v);
      },
      removeItem: (k) => {
        delete ssStore[k];
      },
    },
    navigator: {
      userAgent: 'Mozilla/5.0 (Node Test)',
      language: 'en-US',
      onLine,
    },
    fetch: () =>
      Promise.resolve({
        ok: true,
        text: () => Promise.resolve('{}'),
        json: () => Promise.resolve({}),
      }),
    gtag: () => {},
    dataLayer: [],
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    URL,
    URLSearchParams,
    console,
    Date,
    Math,
    JSON,
    setTimeout: () => 0,
    clearTimeout: () => {},
    crypto: {
      randomUUID: () => '11111111-2222-3333-4444-555555555555',
    },
  };
  if (predefinedMixpanel !== undefined) {
    mockWin.mixpanel = predefinedMixpanel;
  }

  mockWin.window = mockWin;
  mockWin.self = mockWin;
  mockWin.globalThis = mockWin;
  mockDoc.defaultView = mockWin;

  const context = vm.createContext(mockWin);
  const code = bundle === 'shell' ? FOOTY_SHELL_CODE : FOOTY_UI_CODE;
  vm.runInContext(code, context, {
    filename: bundle === 'shell' ? 'games/footy-shell.js' : 'games/footy-ui.js',
  });

  return {
    win: mockWin,
    FootyUI: mockWin.FootyUI,
    FootyConsent: mockWin.FootyConsent,
    injectedScripts,
  };
}

console.log('=== Running Mixpanel Analytics & Session Replay Integration Tests ===\n');

// Test 1: Strict consent gating (unset & denied) — zero script injection, zero init, zero events
for (const consentState of [null, 'denied']) {
  const { win, FootyUI, injectedScripts } = createCompatEnv({
    consent: consentState,
    url: 'https://playmaker.best/games/top_transfers.html',
  });
  FootyUI.trackEvent('page_view');
  FootyUI.trackEvent('game_start', { gameId: 'top_transfers', puzzleNum: 101 });
  assert.strictEqual(
    injectedScripts.length,
    0,
    `Consent=${consentState}: must not inject Mixpanel CDN script`
  );
  assert.strictEqual(
    win.mixpanel,
    undefined,
    `Consent=${consentState}: must not initialize window.mixpanel`
  );
}
console.log(
  '✓ Test 1 Passed: Consent unset/denied injects 0 Mixpanel scripts and leaves window.mixpanel undefined'
);

// Test 2: Consented boot initializes Mixpanel with EU api_host, token, Session Replay config, and async CDN loader
{
  const { win, injectedScripts } = createCompatEnv({
    consent: 'granted',
    url: 'https://playmaker.best/es/games/top_transfers.html',
  });
  assert.strictEqual(injectedScripts.length, 1, 'Consented boot must inject Mixpanel script once');
  assert.strictEqual(injectedScripts[0].src, EXPECTED_CDN_URL);
  assert.strictEqual(injectedScripts[0].async, true);

  assert.ok(Array.isArray(win.mixpanel), 'Stub window.mixpanel must be an Array');
  assert.strictEqual(win.mixpanel.__SV, 1.2, 'Stub must advertise Mixpanel __SV = 1.2');
  assert.strictEqual(win.mixpanel._i.length, 1, 'Mixpanel init must be queued exactly once');

  const [token, config] = win.mixpanel._i[0];
  assert.strictEqual(token, EXPECTED_TOKEN, 'Mixpanel project token must match Playmaker token');
  assert.strictEqual(
    config.api_host,
    EXPECTED_API_HOST,
    'Mixpanel api_host MUST target EU residency endpoint'
  );
  assert.strictEqual(config.persistence, 'localStorage');
  assert.strictEqual(config.track_pageview, false, 'Disable auto pageview to avoid double-fire');
  assert.strictEqual(config.record_sessions_percent, 100);
  assert.strictEqual(config.record_heatmap_data, true);
  assert.ok(
    typeof config.record_mask_text_selector === 'string' &&
      config.record_mask_text_selector.includes('[data-mp-mask]') &&
      config.record_mask_text_selector.includes('#contact-form') &&
      config.record_mask_text_selector.includes('#report-bug-form'),
    'Session Replay must include privacy-friendly text masking selectors'
  );
  assert.ok(
    typeof config.record_block_selector === 'string' &&
      config.record_block_selector.includes('[data-mp-block]'),
    'Session Replay must include privacy block selector'
  );

  // Boot should have queued page_view with ES locale and game_id
  const pageViews = win.mixpanel.filter((c) => c[0] === 'track' && c[1] === 'page_view');
  assert.strictEqual(pageViews.length, 1, 'Consented boot must forward page_view to Mixpanel once');
  assert.strictEqual(pageViews[0][2].game_id, 'top_transfers');
  assert.strictEqual(pageViews[0][2].locale, 'es');
  assert.strictEqual(
    pageViews[0][2].page_location,
    'https://playmaker.best/es/games/top_transfers.html'
  );
  for (const [k, v] of Object.entries(pageViews[0][2])) {
    assert.notStrictEqual(v, undefined, `Mixpanel property ${k} must not be undefined`);
  }
}
console.log(
  '✓ Test 2 Passed: Consented boot initializes EU Mixpanel + Session Replay config and forwards enriched page_view'
);

// Test 3: Gameplay & retention events forward cleanly to Mixpanel with consistent snake_case properties
{
  const mpCalls = [];
  const mockMixpanel = {
    init: (...args) => mpCalls.push(['init', ...args]),
    track: (...args) => mpCalls.push(['track', ...args]),
    opt_in_tracking: () => mpCalls.push(['opt_in_tracking']),
    opt_out_tracking: () => mpCalls.push(['opt_out_tracking']),
    start_session_recording: () => mpCalls.push(['start_session_recording']),
    stop_session_recording: () => mpCalls.push(['stop_session_recording']),
    reset: () => mpCalls.push(['reset']),
  };
  const { FootyUI, FootyConsent } = createCompatEnv({
    consent: 'granted',
    url: 'https://playmaker.best/games/top_scorers.html',
    predefinedMixpanel: mockMixpanel,
  });

  FootyUI.trackEvent('game_start', { gameId: 'top_scorers', puzzleNum: 55, puzzleId: 55 });
  FootyUI.trackEvent('guess', {
    gameId: 'top_scorers',
    puzzleNum: 55,
    isCorrect: true,
    step: 1,
  });
  FootyUI.trackEvent('game_end', {
    gameId: 'top_scorers',
    puzzleNum: 55,
    won: true,
    outcome: 'win',
    score: 10,
    maxScore: 10,
    lives: 3,
  });

  const trackEvents = mpCalls.filter((c) => c[0] === 'track');
  const names = trackEvents.map((c) => c[1]);
  assert.ok(names.includes('page_view'), 'page_view must be forwarded');
  assert.ok(names.includes('game_start'), 'game_start must be forwarded');
  assert.ok(names.includes('guess'), 'guess must be forwarded');
  assert.ok(names.includes('game_end'), 'game_end must be forwarded');

  const endCall = trackEvents.find((c) => c[1] === 'game_end');
  assert.strictEqual(endCall[2].game_id, 'top_scorers');
  assert.strictEqual(endCall[2].puzzle_num, 55);
  assert.strictEqual(endCall[2].won, true);
  assert.strictEqual(endCall[2].outcome, 'win');
  assert.strictEqual(endCall[2].score, 10);
  assert.strictEqual(endCall[2].locale, 'en');

  // Test 4: Consent revocation stops recording, opts out, resets, and blocks further events
  mpCalls.length = 0;
  FootyConsent.setConsent('denied');
  assert.ok(
    mpCalls.some((c) => c[0] === 'stop_session_recording'),
    'Revoking consent must call stop_session_recording()'
  );
  assert.ok(
    mpCalls.some((c) => c[0] === 'opt_out_tracking'),
    'Revoking consent must call opt_out_tracking()'
  );
  assert.ok(
    mpCalls.some((c) => c[0] === 'reset'),
    'Revoking consent must call reset()'
  );

  mpCalls.length = 0;
  FootyUI.trackEvent('guess', { gameId: 'top_scorers', puzzleNum: 55, isCorrect: false });
  assert.strictEqual(
    mpCalls.filter((c) => c[0] === 'track').length,
    0,
    'No Mixpanel events may fire after consent revocation'
  );

  // Re-granting consent opts back in and restarts session recording
  mpCalls.length = 0;
  FootyConsent.setConsent('granted');
  assert.ok(
    mpCalls.some((c) => c[0] === 'opt_in_tracking'),
    'Re-granting consent must call opt_in_tracking()'
  );
  assert.ok(
    mpCalls.some((c) => c[0] === 'start_session_recording'),
    'Re-granting consent must call start_session_recording()'
  );
}
console.log(
  '✓ Test 3 & 4 Passed: Gameplay events forward cleanly, consent revocation opts out/stops replay, and re-grant resumes'
);

// Test 5: Pre-consent -> grant transition initializes Mixpanel once & flushes pre-consent queue;
// revoking before CDN load clears queued stub tracks and disables stub replay config
{
  const { win, FootyConsent, injectedScripts } = createCompatEnv({
    consent: null,
    url: 'https://playmaker.best/',
    bundle: 'shell',
  });
  assert.strictEqual(injectedScripts.length, 0);
  assert.strictEqual(win.mixpanel, undefined);

  FootyConsent.setConsent('granted');
  assert.strictEqual(injectedScripts.length, 1, 'Granting consent must inject Mixpanel CDN once');
  assert.ok(
    win.mixpanel.some((c) => c[0] === 'track' && c[1] === 'page_view'),
    'Pre-consent page_view must flush to Mixpanel on grant'
  );

  // Revoke while still a stub
  FootyConsent.setConsent('denied');
  assert.strictEqual(
    win.mixpanel.filter((c) => c[0] === 'track').length,
    0,
    'Revoking while stub must drop queued track calls'
  );
  assert.strictEqual(win.mixpanel._i[0][1].opt_out_tracking_by_default, true);
  assert.strictEqual(win.mixpanel._i[0][1].record_sessions_percent, 0);
}
console.log(
  '✓ Test 5 Passed: Pre-consent grant flushes to Mixpanel and stub revocation clears queued events'
);

// Test 6: Ad-blocker onerror, queue cap, offline mode, and non-prod localhost suppression
{
  const { win, FootyUI, injectedScripts } = createCompatEnv({
    consent: 'granted',
    url: 'https://playmaker.best/games/linem_up.html',
  });
  // Flood beyond cap to verify bounded queue
  for (let i = 0; i < 150; i++) {
    FootyUI.trackEvent('guess', { gameId: 'linem_up', step: i });
  }
  assert.ok(win.mixpanel.length <= 100, `Stub queue must stay capped (got ${win.mixpanel.length})`);

  // Simulate ad-blocker script load error
  assert.doesNotThrow(() => injectedScripts[0].onerror());
  const lenAfterErr = win.mixpanel.length;
  assert.doesNotThrow(() => FootyUI.trackEvent('share', { gameId: 'linem_up' }));
  assert.strictEqual(
    win.mixpanel.length,
    lenAfterErr,
    'Events after CDN load failure must safely no-op'
  );

  // Offline mode skips script injection without throwing
  const offlineEnv = createCompatEnv({
    consent: 'granted',
    onLine: false,
    url: 'https://playmaker.best/games/linem_up.html',
  });
  assert.strictEqual(
    offlineEnv.injectedScripts.length,
    0,
    'Offline mode must not inject Mixpanel CDN script'
  );

  // Localhost / 127.0.0.1 suppression
  for (const localUrl of [
    'http://localhost:8000/games/top_transfers.html',
    'http://127.0.0.1:8000/',
  ]) {
    const localEnv = createCompatEnv({ consent: 'granted', url: localUrl });
    assert.strictEqual(
      localEnv.injectedScripts.length,
      0,
      `Must not inject Mixpanel script on ${localUrl}`
    );
    assert.strictEqual(
      localEnv.win.mixpanel,
      undefined,
      `Must not initialize window.mixpanel on ${localUrl}`
    );
  }
}
console.log(
  '✓ Test 6 Passed: Queue cap, ad-blocker onerror, offline no-op, and localhost suppression verified'
);

// Test 7: ESM lazy-loaded bundles (games/footy-ui.min.js and games/footy-shell.min.js)
for (const [relPath, pathname] of [
  ['games/footy-ui.min.js', '/games/top_transfers.html'],
  ['games/footy-shell.min.js', '/'],
]) {
  const entryUrl = pathToFileURL(path.join(ROOT, relPath)).href;
  const runner = `
    const injectedScripts = [];
    const store = { playmaker_cookie_consent: 'granted' };
    const storage = {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    };
    const makeEl = (tag = 'div') => ({
      tagName: String(tag).toUpperCase(),
      style: { setProperty() {} },
      dataset: {},
      attributes: {},
      children: [],
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      appendChild(c) { this.children.push(c); return c; },
      insertBefore(c) { this.children.push(c); return c; },
      setAttribute(k, v) { this.attributes[k] = String(v); },
      getAttribute(k) { return this.attributes[k] || null; },
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
      remove() {},
    });
    const doc = {
      readyState: 'complete',
      visibilityState: 'visible',
      referrer: '',
      documentElement: { lang: 'en', style: { setProperty() {} } },
      head: {
        appendChild(el) {
          if (el && el.tagName === 'SCRIPT') injectedScripts.push({ src: el.src, async: el.async });
          return el;
        },
      },
      body: makeEl('body'),
      createElement: (tag) => makeEl(tag),
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
    };
    const mockWin = {
      document: doc,
      localStorage: storage,
      sessionStorage: storage,
      location: {
        hostname: 'playmaker.best',
        pathname: ${JSON.stringify(pathname)},
        search: '',
        hash: '',
        origin: 'https://playmaker.best',
        href: 'https://playmaker.best' + ${JSON.stringify(pathname)},
      },
      gtag: () => {},
      dataLayer: [],
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      addEventListener() {},
      removeEventListener() {},
    };
    globalThis.window = mockWin;
    globalThis.self = mockWin;
    globalThis.document = doc;
    globalThis.localStorage = storage;
    globalThis.sessionStorage = storage;
    globalThis.location = mockWin.location;
    globalThis.gtag = mockWin.gtag;
    globalThis.dataLayer = mockWin.dataLayer;
    globalThis.matchMedia = mockWin.matchMedia;
    globalThis.addEventListener = mockWin.addEventListener;
    globalThis.removeEventListener = mockWin.removeEventListener;
    globalThis.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve('{}'), json: () => Promise.resolve({}) });
    Object.defineProperty(globalThis, 'navigator', {
      value: { language: 'en-US', userAgent: 'node-test', onLine: true },
      configurable: true,
      writable: true,
    });
    await import(${JSON.stringify(entryUrl)});
    await new Promise((r) => setTimeout(r, 60));
    mockWin.FootyUI.trackEvent('share', { gameId: 'top_transfers', shareChannel: 'whatsapp' });
    await new Promise((r) => setTimeout(r, 20));
    process.stdout.write(JSON.stringify({
      scripts: injectedScripts,
      initCall: mockWin.mixpanel?._i?.[0] || null,
      tracks: Array.isArray(mockWin.mixpanel) ? mockWin.mixpanel.filter((c) => c[0] === 'track') : [],
    }));
  `;
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', runner], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.strictEqual(res.status, 0, `ESM Mixpanel test failed for ${relPath}:\n${res.stderr}`);
  const out = JSON.parse(res.stdout);
  assert.strictEqual(out.scripts.length, 1, `${relPath}: must inject Mixpanel CDN script once`);
  assert.strictEqual(out.scripts[0].src, EXPECTED_CDN_URL);
  assert.strictEqual(out.scripts[0].async, true);
  assert.ok(out.initCall, `${relPath}: must initialize Mixpanel`);
  assert.strictEqual(out.initCall[0], EXPECTED_TOKEN);
  assert.strictEqual(out.initCall[1].api_host, EXPECTED_API_HOST);
  assert.strictEqual(out.initCall[1].record_sessions_percent, 100);
  assert.strictEqual(out.initCall[1].record_heatmap_data, true);
  assert.ok(
    out.tracks.some((c) => c[1] === 'page_view'),
    `${relPath}: must forward page_view to Mixpanel`
  );
  assert.ok(
    out.tracks.some((c) => c[1] === 'share'),
    `${relPath}: must forward share event to Mixpanel`
  );
}
console.log(
  '✓ Test 7 Passed: ESM lazy-loaded footy-ui.min.js and footy-shell.min.js initialize EU Mixpanel and forward events'
);

console.log('\n🎉 ALL MIXPANEL ANALYTICS & SESSION REPLAY TESTS PASSED!\n');
setImmediate(() => process.exit(0));
