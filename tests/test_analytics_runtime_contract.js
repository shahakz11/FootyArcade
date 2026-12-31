/**
 * tests/test_analytics_runtime_contract.js
 * Deterministic offline Node VM runtime contract tests for games/footy-ui.js and google-apps-script.js:
 *  1. GA4 page_view deduplication (webhook receives page_view, gtag does not double-fire)
 *  2. trackEvent schema forwarding (outcome, locale, isBackInTime) to webhook and gtag
 *  3. game_start consent guard, interactive-only detectGameStart, restore guard, and gameplay-event auto-start
 *  4. google-apps-script.js buildEventsRow and ensureEventsHeaders mapping
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.join(__dirname, '..');
const FOOTY_UI_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
const FOOTY_I18N_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-i18n.js'), 'utf8');
const GAS_CODE = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');

function createMockElement(id = '', tagName = 'DIV') {
  const classes = new Set();
  const listeners = {};
  return {
    id,
    tagName: tagName.toUpperCase(),
    style: { setProperty: () => {} },
    dataset: {},
    innerHTML: '',
    textContent: '',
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
    getAttribute: () => null,
    setAttribute: () => {},
    querySelector: (sel) => createMockElement(sel || '', 'DIV'),
    querySelectorAll: () => [],
    addEventListener: (ev, fn, opts) => {
      if (!listeners[ev]) listeners[ev] = [];
      listeners[ev].push(fn);
      if (opts === true || (opts && opts.capture === true)) {
        if (!listeners[`__capture_${ev}`]) listeners[`__capture_${ev}`] = [];
        listeners[`__capture_${ev}`].push(fn);
      }
    },
    hasCaptureListener: (ev) => Boolean(listeners[`__capture_${ev}`]?.length),
    removeEventListener: (ev, fn) => {
      if (!listeners[ev]) return;
      listeners[ev] = listeners[ev].filter((h) => h !== fn);
    },
    dispatchEvent: (ev, eventObj) => {
      const list = (listeners[ev] || []).slice();
      for (const fn of list) fn(eventObj);
    },
    remove: () => {},
  };
}

function createRuntimeEnv({
  url = 'https://playmaker.best/games/linem_up.html',
  consent = null,
  puzzleNum = 42,
  puzzleId = 1042,
  puzzleDate = undefined,
  dayOffset = undefined,
  includeI18n = true,
  sendBeacon = undefined,
  standaloneMedia = false,
  navigatorStandalone = false,
  referrer = '',
  onLine = true,
  initialLocalStorage = {},
  sharedLocalStorage = null,
  sharedSessionStorage = null,
  rawBatch = false,
  disableWebhookDispatch = false,
  extraElements = {},
} = {}) {
  const parsedUrl = new URL(url);
  const isEs = parsedUrl.pathname === '/es' || parsedUrl.pathname.startsWith('/es/');
  const isPt = parsedUrl.pathname === '/pt' || parsedUrl.pathname.startsWith('/pt/');

  const localStorageStore = sharedLocalStorage || { ...initialLocalStorage };
  if (consent) {
    localStorageStore.playmaker_cookie_consent = consent;
  }
  const sessionStorageStore = sharedSessionStorage || {};

  const fetchCalls = [];
  const rawFetchCalls = [];
  const gtagCalls = [];
  const docListeners = {};
  const winListeners = {};
  let nextTimerId = 1;
  let fakeNow = 1000000;
  const activeTimers = new Map();

  const badgeEl = createMockElement('puzzle-badge', 'SPAN');
  badgeEl.textContent = `#${puzzleNum}`;

  const mockDoc = {
    readyState: 'complete',
    visibilityState: 'visible',
    referrer,
    documentElement: {
      lang: isPt ? 'pt-BR' : isEs ? 'es' : 'en',
      style: { setProperty: () => {} },
    },
    head: createMockElement('head', 'HEAD'),
    body: createMockElement('body', 'BODY'),
    createElement: (tag) => createMockElement('', tag),
    getElementById: (id) => {
      if (id === 'puzzle-badge') return badgeEl;
      if (extraElements[id]) return extraElements[id];
      return null;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (event, handler) => {
      if (!docListeners[event]) docListeners[event] = [];
      docListeners[event].push(handler);
    },
    removeEventListener: (event, handler) => {
      if (!docListeners[event]) return;
      docListeners[event] = docListeners[event].filter((h) => h !== handler);
    },
    dispatchDocumentEvent: (eventName, eventObj) => {
      const list = (docListeners[eventName] || []).slice();
      for (const handler of list) {
        handler(eventObj);
      }
    },
  };

  const mockFetch = (fetchUrl, opts) => {
    const parsedBody = opts && opts.body ? JSON.parse(opts.body) : null;
    rawFetchCalls.push({
      url: fetchUrl,
      opts,
      rawBody: opts && opts.body ? opts.body : null,
      body: parsedBody,
    });
    if (
      !rawBatch &&
      parsedBody &&
      parsedBody.type === 'analytics_batch' &&
      Array.isArray(parsedBody.events)
    ) {
      for (const ev of parsedBody.events) {
        fetchCalls.push({
          url: fetchUrl,
          opts,
          body: ev,
        });
      }
    } else {
      fetchCalls.push({
        url: fetchUrl,
        opts,
        body: parsedBody,
      });
    }
    return Promise.resolve({
      ok: true,
      text: () => Promise.resolve(JSON.stringify({ status: 'success' })),
      json: () => Promise.resolve({ status: 'success' }),
    });
  };

  const wrappedSendBeacon =
    typeof sendBeacon === 'function'
      ? function wrappedSendBeacon(beaconUrl, bodyStr) {
          if (!rawBatch && typeof bodyStr === 'string') {
            let parsed;
            try {
              parsed = JSON.parse(bodyStr);
            } catch {
              parsed = null;
            }
            if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
              let allOk = true;
              for (const ev of parsed.events) {
                if (sendBeacon.call(this, beaconUrl, JSON.stringify(ev)) === false) {
                  allOk = false;
                }
              }
              return allOk;
            }
          }
          return sendBeacon.call(this, beaconUrl, bodyStr);
        }
      : undefined;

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
    PUZZLE_NUMBER: puzzleNum,
    PUZZLE_ID: puzzleId,
    ...(puzzleDate !== undefined ? { PUZZLE_DATE: puzzleDate } : {}),
    ...(dayOffset !== undefined ? { DAY_OFFSET: dayOffset } : {}),
    ...(disableWebhookDispatch ? { __FA_DISABLE_WEBHOOK_DISPATCH__: true } : {}),
    gtag: mockGtag,
    dataLayer: [],
    fetch: mockFetch,
    addEventListener: (event, handler) => {
      if (!winListeners[event]) winListeners[event] = [];
      winListeners[event].push(handler);
    },
    removeEventListener: (event, handler) => {
      if (!winListeners[event]) return;
      winListeners[event] = winListeners[event].filter((h) => h !== handler);
    },
    dispatchWindowEvent: (eventName, eventObj) => {
      const list = (winListeners[eventName] || []).slice();
      for (const handler of list) {
        handler(eventObj);
      }
    },
    matchMedia: (q) => ({ matches: q === '(display-mode: standalone)' ? standaloneMedia : false }),
  };

  const mockSetTimeout = (fn, ms = 0) => {
    if (!rawBatch && ms === 5000 && typeof fn === 'function') {
      fn();
      return null;
    }
    if (rawBatch && typeof fn === 'function') {
      const id = nextTimerId++;
      const delay = Number(ms || 0);
      activeTimers.set(id, { fn, delay, fireAt: fakeNow + delay });
      return id;
    }
    return 0;
  };

  const mockClearTimeout = (id) => {
    if (rawBatch) {
      activeTimers.delete(id);
    }
  };

  const advanceTimers = (ms) => {
    fakeNow += Number(ms || 0);
    while (true) {
      let nextEntry = null;
      for (const [id, entry] of activeTimers.entries()) {
        if (entry.fireAt <= fakeNow && (!nextEntry || entry.fireAt < nextEntry.fireAt)) {
          nextEntry = { id, ...entry };
        }
      }
      if (!nextEntry) break;
      activeTimers.delete(nextEntry.id);
      nextEntry.fn();
    }
  };

  const sandbox = {
    window: mockWin,
    self: mockWin,
    document: mockDoc,
    localStorage: {
      getItem: (k) =>
        Object.prototype.hasOwnProperty.call(localStorageStore, k) ? localStorageStore[k] : null,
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
      getItem: (k) =>
        Object.prototype.hasOwnProperty.call(sessionStorageStore, k)
          ? sessionStorageStore[k]
          : null,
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
    navigator: {
      language: isPt ? 'pt-BR' : isEs ? 'es-ES' : 'en-US',
      userAgent: 'node-vm-test',
      standalone: navigatorStandalone,
      onLine,
      clipboard: { writeText: () => Promise.resolve() },
      ...(typeof wrappedSendBeacon === 'function' ? { sendBeacon: wrappedSendBeacon } : {}),
    },
    location: mockWin.location,
    gtag: mockGtag,
    dataLayer: mockWin.dataLayer,
    fetch: mockFetch,
    URL,
    URLSearchParams,
    TextEncoder,
    console,
    Date,
    Math,
    JSON,
    setTimeout: mockSetTimeout,
    clearTimeout: mockClearTimeout,
    crypto: {
      randomUUID: () => '11111111-2222-3333-4444-555555555555',
    },
  };
  sandbox.globalThis = sandbox;
  mockWin.window = mockWin;
  mockWin.navigator = sandbox.navigator;

  const context = vm.createContext(sandbox);
  if (includeI18n) {
    vm.runInContext(FOOTY_I18N_CODE, context);
    sandbox.FootyI18n = mockWin.FootyI18n;
  }
  vm.runInContext(FOOTY_UI_CODE, context);

  return {
    FootyUI: mockWin.FootyUI,
    FootyConsent: mockWin.FootyConsent,
    doc: mockDoc,
    win: mockWin,
    fetchCalls,
    rawFetchCalls,
    gtagCalls,
    docListeners,
    winListeners,
    localStorageStore,
    sessionStorageStore,
    advanceTimers,
    getActiveTimerCount: (delayMs) => {
      if (delayMs === undefined) return activeTimers.size;
      let count = 0;
      for (const entry of activeTimers.values()) {
        if (entry.delay === delayMs) count += 1;
      }
      return count;
    },
  };
}

console.log('▶ Running Analytics Runtime Contract Tests...\n');

// ── Test 1: GA4 page_view deduplication ──────────────────────────────────────
{
  const { FootyUI, fetchCalls, gtagCalls } = createRuntimeEnv({
    url: 'https://playmaker.best/games/linem_up.html',
    consent: 'granted',
  });

  const webhookPageViews = fetchCalls.filter((c) => c.body && c.body.eventName === 'page_view');
  const gtagPageViews = gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'page_view');

  assert.strictEqual(
    webhookPageViews.length,
    1,
    'Apps Script webhook should receive exactly 1 page_view on load'
  );
  assert.strictEqual(
    gtagPageViews.length,
    0,
    'GA4 gtag must NOT double-fire page_view (gtag config already sends it)'
  );
  assert.strictEqual(
    webhookPageViews[0].body.locale,
    'en',
    'page_view webhook payload must include locale=en'
  );
  assert.strictEqual(
    webhookPageViews[0].body.isBackInTime,
    false,
    'daily page_view must set isBackInTime=false'
  );

  // Explicit trackEvent('page_view') must also not emit gtag('event', 'page_view')
  FootyUI.trackEvent('page_view');
  const gtagPageViewsAfter = gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'page_view');
  assert.strictEqual(
    gtagPageViewsAfter.length,
    0,
    'Explicit trackEvent("page_view") must still skip gtag page_view'
  );
  console.log(
    '  ✓ Test 1 Passed: GA4 page_view is deduplicated while Apps Script webhook still receives page_view'
  );
}

// ── Test 2: trackEvent schema forwarding (outcome, locale, isBackInTime) ─────
{
  // 2a. English daily page
  const enEnv = createRuntimeEnv({
    url: 'https://playmaker.best/games/linem_up.html',
    consent: 'granted',
    puzzleNum: 77,
    puzzleId: 7701,
  });
  enEnv.fetchCalls.length = 0;
  enEnv.gtagCalls.length = 0;

  enEnv.FootyUI.trackGameEnd({
    won: false,
    outcome: 'partial',
    score: 4,
    maxScore: 6,
  });

  assert.deepStrictEqual(
    enEnv.fetchCalls.map((c) => c.body && c.body.eventName),
    ['game_start', 'game_end'],
    'trackGameEnd on a fresh session should emit game_start followed by game_end'
  );
  const webhookPayload = enEnv.fetchCalls[1].body;
  assert.strictEqual(webhookPayload.eventName, 'game_end');
  assert.strictEqual(webhookPayload.outcome, 'partial', 'webhook payload must forward outcome');
  assert.strictEqual(webhookPayload.locale, 'en', 'webhook payload must forward locale=en');
  assert.strictEqual(
    webhookPayload.isBackInTime,
    false,
    'webhook payload must forward isBackInTime=false'
  );

  const gtagGameEnd = enEnv.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'game_end');
  assert.ok(gtagGameEnd, 'gtag must receive game_end event');
  assert.strictEqual(gtagGameEnd[2].outcome, 'partial', 'gtag payload must forward outcome');
  assert.strictEqual(gtagGameEnd[2].locale, 'en', 'gtag payload must forward locale=en');
  assert.strictEqual(
    gtagGameEnd[2].is_back_in_time,
    false,
    'gtag payload must forward is_back_in_time=false'
  );

  // 2b. Spanish Back-In-Time archive page
  const esEnv = createRuntimeEnv({
    url: 'https://playmaker.best/es/games/top_transfers_d3.html',
    consent: 'granted',
    puzzleNum: 201,
    puzzleId: 9201,
  });
  esEnv.fetchCalls.length = 0;
  esEnv.gtagCalls.length = 0;

  esEnv.FootyUI.trackGuess({
    guess: 'Lionel Messi',
    isCorrect: true,
    outcome: 'win',
    score: 1,
    maxScore: 5,
  });

  assert.strictEqual(
    esEnv.fetchCalls.length,
    2,
    'trackGuess on a fresh session should emit game_start followed by guess'
  );
  assert.strictEqual(
    esEnv.fetchCalls[0].body.eventName,
    'game_start',
    'game_start must be dispatched before guess'
  );
  assert.strictEqual(
    esEnv.fetchCalls[0].body.locale,
    'es',
    'auto-emitted game_start must forward locale=es'
  );
  assert.strictEqual(
    esEnv.fetchCalls[0].body.isBackInTime,
    true,
    'auto-emitted game_start must forward isBackInTime=true'
  );

  const esWebhook = esEnv.fetchCalls[1].body;
  assert.strictEqual(esWebhook.eventName, 'guess');
  assert.strictEqual(esWebhook.outcome, 'win');
  assert.strictEqual(esWebhook.locale, 'es', 'Spanish route must forward locale=es');
  assert.strictEqual(esWebhook.isBackInTime, true, '_d3.html route must forward isBackInTime=true');

  const esGtagEvents = esEnv.gtagCalls.filter((c) => c[0] === 'event').map((c) => c[1]);
  assert.deepStrictEqual(
    esGtagEvents,
    ['game_start', 'guess'],
    'gtag must receive game_start before guess'
  );
  const esGtag = esEnv.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'guess');
  assert.ok(esGtag, 'gtag must receive guess event');
  assert.strictEqual(esGtag[2].outcome, 'win');
  assert.strictEqual(esGtag[2].locale, 'es');
  assert.strictEqual(esGtag[2].is_back_in_time, true);

  // 2c. cookie_consent_decision forwards consent_status to both GAS and GA4
  enEnv.fetchCalls.length = 0;
  enEnv.gtagCalls.length = 0;
  enEnv.FootyUI.FootyConsent.setConsent('granted');

  const consentWebhook = enEnv.fetchCalls.find(
    (c) => c.body && c.body.eventName === 'cookie_consent_decision'
  );
  assert.ok(consentWebhook, 'webhook must receive cookie_consent_decision');
  assert.strictEqual(
    consentWebhook.body.consent_status,
    'granted',
    'webhook payload must forward consent_status'
  );
  assert.strictEqual(
    consentWebhook.body.locale,
    'en',
    'cookie_consent_decision webhook must include locale'
  );

  const consentGtag = enEnv.gtagCalls.find(
    (c) => c[0] === 'event' && c[1] === 'cookie_consent_decision'
  );
  assert.ok(consentGtag, 'gtag must receive cookie_consent_decision');
  assert.strictEqual(
    consentGtag[2].consent_status,
    'granted',
    'gtag payload must forward consent_status'
  );
  assert.strictEqual(
    consentGtag[2].locale,
    'en',
    'cookie_consent_decision gtag must include locale'
  );

  // 2d. game_suggestion_click forwards from_game, to_game, target_status, sort_rank, and locale
  esEnv.fetchCalls.length = 0;
  esEnv.gtagCalls.length = 0;
  esEnv.FootyUI.trackEvent('game_suggestion_click', {
    from_game: 'top_transfers',
    to_game: 'linem_up',
    target_status: 'unplayed',
    sort_rank: 1,
    locale: 'es',
  });

  assert.strictEqual(
    esEnv.fetchCalls.length,
    1,
    'game_suggestion_click should send 1 webhook POST'
  );
  const sugWebhook = esEnv.fetchCalls[0].body;
  assert.strictEqual(
    sugWebhook.from_game,
    'top_transfers',
    'webhook payload must forward from_game'
  );
  assert.strictEqual(sugWebhook.to_game, 'linem_up', 'webhook payload must forward to_game');
  assert.strictEqual(
    sugWebhook.target_status,
    'unplayed',
    'webhook payload must forward target_status'
  );
  assert.strictEqual(sugWebhook.sort_rank, 1, 'webhook payload must forward sort_rank');
  assert.strictEqual(sugWebhook.locale, 'es', 'webhook payload must forward locale');

  const sugGtag = esEnv.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'game_suggestion_click');
  assert.ok(sugGtag, 'gtag must receive game_suggestion_click');
  assert.strictEqual(sugGtag[2].from_game, 'top_transfers', 'gtag payload must forward from_game');
  assert.strictEqual(sugGtag[2].to_game, 'linem_up', 'gtag payload must forward to_game');
  assert.strictEqual(
    sugGtag[2].target_status,
    'unplayed',
    'gtag payload must forward target_status'
  );
  assert.strictEqual(sugGtag[2].sort_rank, 1, 'gtag payload must forward sort_rank');
  assert.strictEqual(sugGtag[2].locale, 'es', 'gtag payload must forward locale');

  // 2e. Pathname-derived locale works even without FootyI18n loaded
  const esNoI18nEnv = createRuntimeEnv({
    url: 'https://playmaker.best/es/games/linem_up.html',
    consent: 'granted',
    includeI18n: false,
  });
  esNoI18nEnv.fetchCalls.length = 0;
  esNoI18nEnv.gtagCalls.length = 0;
  esNoI18nEnv.FootyUI.trackEvent('pwa_prompt_outcome', { outcome: 'accepted' });

  assert.strictEqual(
    esNoI18nEnv.fetchCalls[0].body.locale,
    'es',
    'webhook must derive locale=es from /es/ path without FootyI18n'
  );
  assert.strictEqual(
    esNoI18nEnv.fetchCalls[0].body.outcome,
    'accepted',
    'webhook must forward pwa_prompt_outcome outcome'
  );
  const pwaGtag = esNoI18nEnv.gtagCalls.find(
    (c) => c[0] === 'event' && c[1] === 'pwa_prompt_outcome'
  );
  assert.ok(pwaGtag, 'gtag must receive pwa_prompt_outcome');
  assert.strictEqual(
    pwaGtag[2].locale,
    'es',
    'gtag must derive locale=es from /es/ path without FootyI18n'
  );
  assert.strictEqual(
    pwaGtag[2].outcome,
    'accepted',
    'gtag must forward pwa_prompt_outcome outcome'
  );

  // 2f. share event forwards share_url and share_surface to both webhook and GA4 gtag
  enEnv.fetchCalls.length = 0;
  enEnv.gtagCalls.length = 0;
  const expectedShareUrl =
    'https://playmaker.best/games/linem_up_p77.html?utm_source=share&utm_medium=social_share&utm_campaign=linem_up';
  enEnv.FootyUI.trackEvent('share', {
    method: 'clipboard',
    shareChannel: 'share',
    shareUrl: expectedShareUrl,
    share_surface: 'result_modal_copy_btn',
  });
  const shareWebhook = enEnv.fetchCalls.find((c) => c.body && c.body.eventName === 'share');
  assert.ok(shareWebhook, 'webhook must receive share event');
  assert.strictEqual(
    shareWebhook.body.shareUrl,
    expectedShareUrl,
    'webhook payload must forward shareUrl'
  );
  assert.strictEqual(
    shareWebhook.body.share_surface,
    'result_modal_copy_btn',
    'webhook payload must forward share_surface'
  );
  const shareGtag = enEnv.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'share');
  assert.ok(shareGtag, 'gtag must receive share event');
  assert.strictEqual(
    shareGtag[2].share_url,
    expectedShareUrl,
    'gtag payload must forward share_url'
  );
  assert.strictEqual(
    shareGtag[2].share_surface,
    'result_modal_copy_btn',
    'gtag payload must forward share_surface'
  );
  assert.strictEqual(
    shareGtag[2].share_channel,
    'share',
    'gtag payload must forward share_channel'
  );

  console.log(
    '  ✓ Test 2 Passed: trackEvent forwards outcome, locale, isBackInTime, consent_status, share_url, share_surface, and suggestion fields to webhook and gtag'
  );
}

// ── Test 3: game_start consent guard, interactive-only detectGameStart, restore guard, & gameplay auto-start ─
{
  const makeGuessPanelEmptyClick = () => ({
    type: 'click',
    target: {
      closest: (sel) => (sel === '#fa-guess-panel' ? { id: 'fa-guess-panel' } : null),
    },
  });
  const makeGuessInputKeydown = (disabled = false) => ({
    type: 'keydown',
    key: 'a',
    target: {
      closest: (sel) => (sel === '#guess-input' ? { id: 'guess-input', disabled } : null),
    },
  });
  const makeMoreOrLessButtonClick = (disabled = false, id = 'btn-more') => ({
    type: 'click',
    target: {
      closest: (sel) =>
        sel === '#btn-more, #btn-less'
          ? {
              id,
              tagName: 'BUTTON',
              disabled,
              hasAttribute: (attr) => attr === 'disabled' && disabled,
              getAttribute: () => null,
            }
          : null,
    },
  });
  const makeLegacyRevealButtonClick = () => ({
    type: 'click',
    target: {
      closest: (sel) =>
        sel === 'button[onclick*="reveal"]'
          ? {
              tagName: 'BUTTON',
              disabled: false,
              hasAttribute: () => false,
              getAttribute: () => null,
            }
          : null,
    },
  });

  // 3a. Clicking empty space in #fa-guess-panel or disabled controls never queues/emits game_start;
  //     typing in #guess-input before consent queues 1 game_start in RAM without sending or detaching listeners,
  //     and granting consent flushes that game_start once and detaches listeners.
  {
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/games/anyone_but.html',
      consent: null,
    });

    // Empty panel click and keydown before consent -> 0 network/gtag calls, listeners remain attached
    env.doc.dispatchDocumentEvent('click', makeGuessPanelEmptyClick());
    env.doc.dispatchDocumentEvent('keydown', makeGuessInputKeydown(false));
    env.doc.dispatchDocumentEvent('keydown', makeGuessInputKeydown(false));
    assert.strictEqual(
      env.fetchCalls.filter((c) => c.body && c.body.eventName === 'game_start').length,
      0,
      'game_start must not fire when consent is unset'
    );
    assert.strictEqual(
      env.gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'game_start').length,
      0,
      'gtag game_start must not fire when consent is unset'
    );
    assert.ok(
      (env.docListeners.click || []).length > 0 && (env.docListeners.keydown || []).length > 0,
      'detectGameStart listeners must remain attached while consent is unset'
    );

    // Grant consent -> flushes queued game_start once and detaches listeners
    env.FootyUI.FootyConsent.setConsent('granted');
    assert.strictEqual(
      env.fetchCalls.filter((c) => c.body && c.body.eventName === 'game_start').length,
      1,
      'game_start queued before consent must flush once when consent is granted'
    );
    assert.strictEqual(
      env.gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'game_start').length,
      1,
      'gtag game_start must fire once when queued game_start flushes on grant'
    );
    assert.strictEqual(
      (env.docListeners.click || []).length,
      0,
      'click listener must detach after game_start flushes'
    );
    assert.strictEqual(
      (env.docListeners.keydown || []).length,
      1,
      'detectGameStart keydown listener must detach after game_start flushes (leaving only FootyShortcuts)'
    );

    // Subsequent interactions and explicit trackEvent('game_start') must NOT emit a second game_start
    env.doc.dispatchDocumentEvent('keydown', makeGuessInputKeydown(false));
    env.doc.dispatchDocumentEvent('click', makeMoreOrLessButtonClick(false));
    env.FootyUI.trackEvent('game_start');
    env.FootyUI.trackGuess({ guess: 'Pedri', isCorrect: true });
    assert.strictEqual(
      env.fetchCalls.filter((c) => c.body && c.body.eventName === 'game_start').length,
      1,
      'Must never emit more than 1 game_start per page load'
    );

    // Fresh granted session: non-qualifying clicks/disabled controls emit 0 game_start and keep listeners attached
    const grantedEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/anyone_but.html',
      consent: 'granted',
    });
    grantedEnv.fetchCalls.length = 0;
    grantedEnv.gtagCalls.length = 0;
    grantedEnv.doc.dispatchDocumentEvent('click', makeGuessPanelEmptyClick());
    grantedEnv.doc.dispatchDocumentEvent('click', makeLegacyRevealButtonClick());
    grantedEnv.doc.dispatchDocumentEvent('click', makeMoreOrLessButtonClick(true));
    grantedEnv.doc.dispatchDocumentEvent('keydown', makeGuessInputKeydown(true));
    assert.strictEqual(
      grantedEnv.fetchCalls.filter((c) => c.body && c.body.eventName === 'game_start').length,
      0,
      'Empty panel clicks and disabled controls must emit 0 game_start events'
    );
    assert.ok(
      (grantedEnv.docListeners.keydown || []).length > 0,
      'Listeners must remain attached after non-qualifying interactions'
    );
    grantedEnv.doc.dispatchDocumentEvent('keydown', makeGuessInputKeydown(false));
    assert.strictEqual(
      grantedEnv.fetchCalls.filter((c) => c.body && c.body.eventName === 'game_start').length,
      1,
      'game_start must fire once on #guess-input keydown after consent is granted'
    );
    assert.strictEqual(
      (grantedEnv.docListeners.click || []).length,
      0,
      'click listener must detach after game_start'
    );
    assert.strictEqual(
      (grantedEnv.docListeners.keydown || []).length,
      1,
      'detectGameStart keydown listener must detach after game_start (leaving only FootyShortcuts)'
    );
  }

  // 3b. Enabled #btn-more / #btn-less click before consent queues 1 game_start and flushes on grant;
  //     legacy button[onclick*="reveal"] never triggers game_start; when consent is denied, click does not queue anything.
  {
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/games/more_or_less.html',
      consent: null,
    });

    env.doc.dispatchDocumentEvent('click', makeLegacyRevealButtonClick());
    env.doc.dispatchDocumentEvent('click', makeMoreOrLessButtonClick(false, 'btn-more'));
    env.doc.dispatchDocumentEvent('click', makeMoreOrLessButtonClick(false, 'btn-less'));
    assert.strictEqual(
      env.fetchCalls.filter((c) => c.body && c.body.eventName === 'game_start').length,
      0,
      'Enabled #btn-more click before consent must not emit game_start immediately'
    );
    assert.ok(
      (env.docListeners.click || []).length > 0,
      'click listener must stay attached before consent'
    );

    env.FootyUI.FootyConsent.setConsent('granted');
    assert.strictEqual(
      env.fetchCalls.filter((c) => c.body && c.body.eventName === 'game_start').length,
      1,
      'Queued #btn-more game_start must flush once on grant'
    );
    assert.strictEqual(
      (env.docListeners.click || []).length,
      0,
      'click listener must detach after #btn-more game_start flushes'
    );

    // Denied consent must not queue game_start, keeping listeners attached for later grant
    const deniedEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/more_or_less.html',
      consent: 'denied',
    });
    deniedEnv.doc.dispatchDocumentEvent('click', makeMoreOrLessButtonClick(false, 'btn-less'));
    deniedEnv.FootyUI.FootyConsent.setConsent('granted');
    assert.strictEqual(
      deniedEnv.fetchCalls.filter((c) => c.body && c.body.eventName === 'game_start').length,
      0,
      'Reveal click while consent is denied must not queue game_start'
    );
    deniedEnv.doc.dispatchDocumentEvent('click', makeMoreOrLessButtonClick(false, 'btn-less'));
    assert.strictEqual(
      deniedEnv.fetchCalls.filter((c) => c.body && c.body.eventName === 'game_start').length,
      1,
      'Enabled #btn-less click after consent is granted must emit 1 game_start'
    );
    assert.strictEqual(
      (deniedEnv.docListeners.click || []).length,
      0,
      'click listener must detach after post-grant #btn-less game_start'
    );
  }

  // 3c. Restored completed puzzle via FootyModal.show({ isRestore: true }) emits 0 game_start events
  for (const initialConsent of [null, 'granted']) {
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/games/top_transfers.html',
      consent: initialConsent,
    });
    const modal = new env.FootyUI.FootyModal('end-game-modal');
    modal.show({ won: true, score: 5, maxScore: 5, isRestore: true });

    if (initialConsent !== 'granted') {
      env.FootyUI.FootyConsent.setConsent('granted');
    }
    env.fetchCalls.length = 0;
    env.gtagCalls.length = 0;

    env.doc.dispatchDocumentEvent('click', makeGuessPanelEmptyClick());
    env.doc.dispatchDocumentEvent('keydown', makeGuessInputKeydown(false));
    env.doc.dispatchDocumentEvent('click', makeMoreOrLessButtonClick(false));

    assert.strictEqual(
      env.fetchCalls.filter((c) => c.body && c.body.eventName === 'game_start').length,
      0,
      `Restored completed puzzle (initialConsent=${initialConsent}) must emit 0 game_start events`
    );
    assert.strictEqual(
      env.gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'game_start').length,
      0,
      `Restored completed puzzle (initialConsent=${initialConsent}) must emit 0 gtag game_start events`
    );

    // Reopening a restored modal without isRestore must still emit 0 game_end events
    modal.show({ won: false, outcome: 'loss', score: 4, maxScore: 7 });
    assert.strictEqual(
      env.fetchCalls.filter((c) => c.body && c.body.eventName === 'game_end').length,
      0,
      `Reopening restored modal (initialConsent=${initialConsent}) must emit 0 webhook game_end events`
    );
    assert.strictEqual(
      env.gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'game_end').length,
      0,
      `Reopening restored modal (initialConsent=${initialConsent}) must emit 0 gtag game_end events`
    );

    // Explicit resetTracking() must still allow a new round to emit game_end
    modal.resetTracking();
    modal.show({ won: true, outcome: 'win', score: 5, maxScore: 5 });
    assert.strictEqual(
      env.fetchCalls.filter((c) => c.body && c.body.eventName === 'game_end').length,
      1,
      `After resetTracking() (initialConsent=${initialConsent}), a new round must emit 1 webhook game_end event`
    );
    assert.strictEqual(
      env.gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'game_end').length,
      1,
      `After resetTracking() (initialConsent=${initialConsent}), a new round must emit 1 gtag game_end event`
    );
  }

  // 3d. Automatic game_start emission inside trackEvent for guess, hint, skip, give_up, extra_life, game_end
  const triggerCases = [
    ['guess', (ui) => ui.trackGuess({ guess: 'Kylian Mbappe', isCorrect: true })],
    ['hint', (ui) => ui.trackHint({ step: 1 })],
    ['skip', (ui) => ui.trackSkip({ step: 2 })],
    ['give_up', (ui) => ui.trackGiveUp({ score: 1, maxScore: 5 })],
    ['extra_life', (ui) => ui.trackExtraLife({ lives: 4 })],
    ['game_end', (ui) => ui.trackGameEnd({ won: false, outcome: 'loss', score: 0, maxScore: 5 })],
  ];

  for (const [eventName, triggerFn] of triggerCases) {
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/games/passport_fc.html',
      consent: null,
    });

    // Before consent: nothing sent over network, event queued in RAM, listeners stay attached
    triggerFn(env.FootyUI);
    assert.strictEqual(env.fetchCalls.length, 0, `${eventName} before consent must emit 0 events`);
    assert.ok(
      (env.docListeners.click || []).length > 0 && (env.docListeners.keydown || []).length > 0,
      'Listeners must remain attached before consent'
    );

    // Grant consent -> flushes queued gameplay event with synthesized game_start before cookie_consent_decision
    env.FootyUI.FootyConsent.setConsent('granted');
    const webhookNames = env.fetchCalls.map((c) => c.body && c.body.eventName);
    const gtagNames = env.gtagCalls.filter((c) => c[0] === 'event').map((c) => c[1]);

    assert.deepStrictEqual(
      webhookNames,
      ['page_view', 'game_start', eventName, 'cookie_consent_decision'],
      `Webhook must emit ['page_view', 'game_start', '${eventName}', 'cookie_consent_decision'] in order`
    );
    assert.deepStrictEqual(
      gtagNames,
      ['game_start', eventName, 'cookie_consent_decision'],
      `GA4 gtag must emit ['game_start', '${eventName}', 'cookie_consent_decision'] in order`
    );
    assert.strictEqual(
      (env.docListeners.click || []).length,
      0,
      'Auto game_start must detach click listener'
    );
    assert.strictEqual(
      (env.docListeners.keydown || []).length,
      1,
      'Auto game_start must detach detectGameStart keydown listener (leaving only FootyShortcuts)'
    );

    // Second gameplay event must not emit another game_start
    env.FootyUI.trackHint({ step: 2 });
    const gameStartCount = env.fetchCalls.filter(
      (c) => c.body && c.body.eventName === 'game_start'
    ).length;
    assert.strictEqual(
      gameStartCount,
      1,
      `Second gameplay event after ${eventName} must not re-emit game_start`
    );
  }

  // 3e. 1-life fatal wrong guess emits ['game_start', 'guess', 'game_end'] in strict order with lives: 0
  {
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/games/passport_fc.html',
      consent: 'granted',
      puzzleNum: 88,
      puzzleId: 8801,
    });
    env.fetchCalls.length = 0;
    env.gtagCalls.length = 0;

    const modal = new env.FootyUI.FootyModal('end-game-modal');
    const livesCtrl = new env.FootyUI.FootyLives({
      initial: 1,
      onDead: () => {
        modal.show({ won: false, outcome: 'loss', score: 2, maxScore: 5 });
      },
    });

    const remainingLives = Math.max(0, livesCtrl.get() - 1);
    env.FootyUI.trackGuess({
      guess: 'Wrong Player',
      isCorrect: false,
      lives: remainingLives,
      score: 2,
      maxScore: 5,
    });
    livesCtrl.lose(1);

    assert.strictEqual(livesCtrl.get(), 0, 'livesCtrl must be 0 after fatal wrong guess');
    assert.strictEqual(livesCtrl.isDead(), true, 'livesCtrl must be dead after fatal wrong guess');

    const webhookNames = env.fetchCalls.map((c) => c.body && c.body.eventName);
    const gtagNames = env.gtagCalls.filter((c) => c[0] === 'event').map((c) => c[1]);
    assert.deepStrictEqual(
      webhookNames,
      ['game_start', 'guess', 'game_end'],
      'Webhook must record game_start -> guess -> game_end in strict chronological order on fatal wrong guess'
    );
    assert.deepStrictEqual(
      gtagNames,
      ['game_start', 'guess', 'game_end'],
      'GA4 gtag must record game_start -> guess -> game_end in strict chronological order on fatal wrong guess'
    );

    const webhookGuess = env.fetchCalls[1].body;
    assert.strictEqual(webhookGuess.isCorrect, false, 'Webhook guess must report isCorrect=false');
    assert.strictEqual(
      webhookGuess.lives,
      0,
      'Webhook fatal wrong guess must report post-decrement lives=0'
    );

    const gtagGuess = env.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'guess');
    assert.ok(gtagGuess, 'GA4 gtag must receive guess event');
    assert.strictEqual(gtagGuess[2].is_correct, false, 'GA4 guess must report is_correct=false');
    assert.strictEqual(
      gtagGuess[2].lives,
      0,
      'GA4 fatal wrong guess must report post-decrement lives=0'
    );
  }

  console.log(
    '  ✓ Test 3 Passed: game_start respects consent, ignores whitespace/disabled/restored puzzles, and auto-emits before gameplay events'
  );
}

// ── Test 4: google-apps-script.js buildEventsRow & ensureEventsHeaders mapping ──
{
  const cacheStore = new Map();
  const mockCacheService = {
    getScriptCache: () => ({
      get: (key) => (cacheStore.has(key) ? cacheStore.get(key) : null),
      put: (key, value) => {
        cacheStore.set(key, value);
      },
      remove: (key) => {
        cacheStore.delete(key);
      },
      removeAll: (keys) => {
        keys.forEach((k) => cacheStore.delete(k));
      },
    }),
  };

  const gasContext = vm.createContext({ console, Date, CacheService: mockCacheService });
  vm.runInContext(
    GAS_CODE +
      '\nthis.buildEventsRow = buildEventsRow;\nthis.resolveEventTimestamp = resolveEventTimestamp;\nthis.doPost = doPost;\nthis.ensureEventsHeaders = ensureEventsHeaders;\nthis.sanitizeRow = sanitizeRow;\nthis.SHEET_HEADERS_CACHE_KEY_EVENTS = SHEET_HEADERS_CACHE_KEY_EVENTS;',
    gasContext
  );

  const expectedLegacy21Headers = [
    'Timestamp',
    'Event Name',
    'Game ID',
    'Puzzle Number',
    'Puzzle ID',
    'Score',
    'Max Score',
    'Lives Left',
    'Won',
    'Outcome',
    'Locale',
    'Is Back In Time',
    'Is Correct',
    'Guess',
    'Step',
    'Target',
    'Extra Details',
    'URL',
    'Visitor ID',
    'Session ID',
    'URL Source',
  ];
  const expectedNew12Headers = [
    'Consent Status',
    'From Game',
    'To Game',
    'Daily Completed',
    'Target Status',
    'Sort Rank',
    'Card Status',
    'Days Ago',
    'Streak',
    'Is Returning Player',
    'UTM Medium',
    'UTM Campaign',
  ];
  const expectedNew6ShareLocaleHeaders = [
    'Share Method',
    'Share Channel',
    'Share Surface',
    'Share URL',
    'Source Locale',
    'Target Locale',
  ];
  const expectedLegacy33Headers = [...expectedLegacy21Headers, ...expectedNew12Headers];
  const expectedLegacy39Headers = [...expectedLegacy33Headers, ...expectedNew6ShareLocaleHeaders];
  const expectedLegacy41Headers = [...expectedLegacy39Headers, 'Challenge Result', 'League ID'];
  const expectedNew4TelemetryHeaders = ['Is Auto Open', 'Duration Ms', 'Setting', 'Value'];
  const expectedNew2UtmHeaders = ['UTM Content', 'UTM Term'];
  const expectedLegacy47Headers = [
    ...expectedLegacy41Headers,
    ...expectedNew4TelemetryHeaders,
    ...expectedNew2UtmHeaders,
  ];
  const expectedNew3RarityHeaders = ['Rarity Score', 'Rarity Tier', 'Rarest Pick'];
  const expectedLegacy50Headers = [...expectedLegacy47Headers, ...expectedNew3RarityHeaders];
  const expectedLegacy51Headers = [...expectedLegacy50Headers, 'Display Mode'];
  const expectedNew7PassAndPlayHeaders = [
    'League Pack',
    'Lives Per Player',
    'Winner',
    'P1 Score',
    'P2 Score',
    'Reason',
    'Round Number',
  ];
  const expectedLegacy58Headers = [...expectedLegacy51Headers, ...expectedNew7PassAndPlayHeaders];
  const expectedNew10TelemetrySyncHeaders = [
    'Solve Time Sec',
    'Challenger Solve Time Sec',
    'Is Replay',
    'Tie Breaker',
    'Challenger Rarity',
    'Outcome Reason',
    'Platform',
    'Install Method',
    'Cached Game Count',
    'Challenge ID',
    'Entry Source',
    'Shot Clock Seconds',
    'First Visit Date',
    'Days Since Last Visit',
    'Is Returning Day',
    'Arcade Streak',
    'Session Games Completed',
    'Question Count',
    'Cached Count',
    'Total Count',
    'Ready',
    'Date Key',
    'Trigger Source',
    'Surface',
    'Slot Picks',
    'Streak Freezes Remaining',
    'Backup Source',
    'Is Live Rarity',
    'Parent Challenge ID',
    'Retry After Sec',
    'Retry Count',
    'CTA Slot',
    'Pick Rank',
    'iOS Browser',
    'Join Surface',
    'Rec Reason',
  ];
  const expectedAll68Headers = [...expectedLegacy58Headers, ...expectedNew10TelemetrySyncHeaders];

  assert.strictEqual(
    gasContext.SHEET_HEADERS_CACHE_KEY_EVENTS,
    'sheet_headers_v17_events',
    'SHEET_HEADERS_CACHE_KEY_EVENTS must be bumped to sheet_headers_v17_events'
  );

  // 4a. Empty sheet -> creates all headers in order and caches under sheet_headers_v17_events
  const appendedRows = [];
  const mockEmptySheet = {
    getLastColumn: () => 0,
    appendRow: (row) => appendedRows.push(row),
    getRange: () => ({
      setFontWeight: function () {
        return this;
      },
      setBackground: function () {
        return this;
      },
      setFontColor: function () {
        return this;
      },
    }),
  };

  const headers = gasContext.ensureEventsHeaders(mockEmptySheet);
  assert.strictEqual(
    appendedRows.length,
    1,
    'ensureEventsHeaders should initialize headers on empty sheet'
  );
  assert.deepStrictEqual(
    Array.from(headers),
    expectedAll68Headers,
    'ensureEventsHeaders on empty sheet must create all 68 headers in exact order'
  );
  assert.deepStrictEqual(
    JSON.parse(cacheStore.get('sheet_headers_v17_events')),
    expectedAll68Headers,
    'ensureEventsHeaders must cache all headers under sheet_headers_v17_events'
  );

  const ts = '2026-12-17T12:00:00.000Z';

  // 4b. Legacy game_end payload + retention fields (including falsy 0 and false)
  const payload = {
    eventName: 'game_end',
    gameId: 'linem_up',
    puzzleNum: 42,
    puzzleId: 1042,
    score: 4,
    maxScore: 6,
    lives: 0,
    won: false,
    outcome: 'partial',
    locale: 'es',
    isBackInTime: true,
    isCorrect: '',
    guess: '',
    step: 6,
    target: 'El Clasico',
    extraDetails: 'SOLID EFFORT! | source: instagram',
    url: 'https://playmaker.best/es/games/linem_up_d2.html',
    visitorId: 'v_abc',
    sessionId: 's_xyz',
    urlSource: 'instagram',
    streak: 0,
    is_returning_player: false,
  };

  const row = gasContext.buildEventsRow(headers, payload, ts);

  assert.strictEqual(row[headers.indexOf('Timestamp')], ts);
  assert.strictEqual(row[headers.indexOf('Event Name')], 'game_end');
  assert.strictEqual(row[headers.indexOf('Game ID')], 'linem_up');
  assert.strictEqual(row[headers.indexOf('Puzzle Number')], 42);
  assert.strictEqual(row[headers.indexOf('Puzzle ID')], 1042);
  assert.strictEqual(row[headers.indexOf('Score')], 4);
  assert.strictEqual(row[headers.indexOf('Max Score')], 6);
  assert.strictEqual(row[headers.indexOf('Lives Left')], 0);
  assert.strictEqual(row[headers.indexOf('Won')], false);
  assert.strictEqual(row[headers.indexOf('Outcome')], 'partial');
  assert.strictEqual(row[headers.indexOf('Locale')], 'es');
  assert.strictEqual(row[headers.indexOf('Is Back In Time')], true);
  assert.notStrictEqual(
    row[headers.indexOf('Is Back In Time')],
    ts,
    'Is Back In Time must never be clobbered by timestamp'
  );
  assert.strictEqual(row[headers.indexOf('Streak')], 0, 'Streak 0 must not be coerced to ""');
  assert.strictEqual(
    row[headers.indexOf('Is Returning Player')],
    false,
    'is_returning_player false must not be coerced to ""'
  );
  // Header collision guards: game_end has gameId & target, but From Game / To Game / Target Status must remain empty
  assert.strictEqual(row[headers.indexOf('From Game')], '', 'From Game must not capture gameId');
  assert.strictEqual(row[headers.indexOf('To Game')], '', 'To Game must not capture gameId');
  assert.strictEqual(
    row[headers.indexOf('Target Status')],
    '',
    'Target Status must not capture target'
  );

  const dailyRow = gasContext.buildEventsRow(
    headers,
    {
      ...payload,
      isBackInTime: false,
      locale: 'en',
      outcome: 'win',
      streak: 5,
      is_returning_player: true,
    },
    ts
  );
  assert.strictEqual(
    dailyRow[headers.indexOf('Is Back In Time')],
    false,
    'Daily play must write boolean false to Is Back In Time'
  );
  assert.strictEqual(dailyRow[headers.indexOf('Outcome')], 'win');
  assert.strictEqual(dailyRow[headers.indexOf('Locale')], 'en');
  assert.strictEqual(dailyRow[headers.indexOf('Streak')], 5);
  assert.strictEqual(dailyRow[headers.indexOf('Is Returning Player')], true);

  assert.strictEqual(row[headers.indexOf('Step')], 6);
  assert.strictEqual(row[headers.indexOf('Target')], 'El Clasico');
  assert.strictEqual(
    row[headers.indexOf('URL')],
    'https://playmaker.best/es/games/linem_up_d2.html'
  );
  assert.strictEqual(row[headers.indexOf('Visitor ID')], 'v_abc');
  assert.strictEqual(row[headers.indexOf('Session ID')], 's_xyz');
  assert.strictEqual(row[headers.indexOf('URL Source')], 'instagram');

  // 4c. Remaining 5 tracked events with all 10 structured fields (including 0 and false values)
  const eventCases = [
    {
      name: 'next_game_cta_click',
      payload: {
        eventName: 'next_game_cta_click',
        gameId: 'linem_up',
        target: 'top_transfers',
        from_game: 'linem_up',
        to_game: 'top_transfers',
        daily_completed: 0,
      },
      expected: {
        'Game ID': 'linem_up',
        Target: 'top_transfers',
        'From Game': 'linem_up',
        'To Game': 'top_transfers',
        'Daily Completed': 0,
        'Target Status': '',
      },
    },
    {
      name: 'archive_replay_click',
      payload: {
        eventName: 'archive_replay_click',
        gameId: 'club_connect',
        days_ago: 0,
      },
      expected: {
        'Game ID': 'club_connect',
        'Days Ago': 0,
        'From Game': '',
        'To Game': '',
      },
    },
    {
      name: 'cookie_consent_decision',
      payload: {
        eventName: 'cookie_consent_decision',
        gameId: 'lobby',
        consent_status: 'denied',
      },
      expected: {
        'Game ID': 'lobby',
        'Consent Status': 'denied',
      },
    },
    {
      name: 'game_suggestion_click',
      payload: {
        eventName: 'game_suggestion_click',
        gameId: 'passport_fc',
        target: 'who_am_i',
        from_game: 'passport_fc',
        to_game: 'who_am_i',
        target_status: 'unplayed',
        sort_rank: 0,
      },
      expected: {
        'Game ID': 'passport_fc',
        Target: 'who_am_i',
        'From Game': 'passport_fc',
        'To Game': 'who_am_i',
        'Target Status': 'unplayed',
        'Sort Rank': 0,
      },
    },
    {
      name: 'lobby_game_click',
      payload: {
        eventName: 'lobby_game_click',
        gameId: 'lobby',
        target: 'played_with',
        from_game: 'lobby',
        to_game: 'played_with',
        daily_completed: 3,
        card_status: 'in_progress',
      },
      expected: {
        'Game ID': 'lobby',
        Target: 'played_with',
        'From Game': 'lobby',
        'To Game': 'played_with',
        'Daily Completed': 3,
        'Card Status': 'in_progress',
      },
    },
    {
      name: 'share_and_locale_fields_no_collision',
      payload: {
        eventName: 'share',
        gameId: 'top_transfers',
        locale: 'en',
        target: 'Kylian Mbappe',
        urlSource: 'instagram',
        url: 'https://playmaker.best/games/top_transfers.html',
        method: 'clipboard',
        shareChannel: 'share',
        share_surface: 'result_modal_copy_btn',
        shareUrl:
          'https://playmaker.best/games/top_transfers_p97.html?utm_source=share&utm_medium=social_share&utm_campaign=top_transfers',
        source_locale: 'en',
        target_locale: 'es',
      },
      expected: {
        Locale: 'en',
        Target: 'Kylian Mbappe',
        'URL Source': 'instagram',
        URL: 'https://playmaker.best/games/top_transfers.html',
        'Share Method': 'clipboard',
        'Share Channel': 'share',
        'Share Surface': 'result_modal_copy_btn',
        'Share URL':
          'https://playmaker.best/games/top_transfers_p97.html?utm_source=share&utm_medium=social_share&utm_campaign=top_transfers',
        'Source Locale': 'en',
        'Target Locale': 'es',
      },
    },
  ];

  for (const tc of eventCases) {
    const built = gasContext.sanitizeRow(gasContext.buildEventsRow(headers, tc.payload, ts));
    for (const [colName, expectedVal] of Object.entries(tc.expected)) {
      assert.strictEqual(
        built[headers.indexOf(colName)],
        expectedVal,
        `${tc.name} must write ${JSON.stringify(expectedVal)} to "${colName}"`
      );
    }
  }

  // Formula injection protection on new string columns preserves numbers/booleans
  const formulaRow = gasContext.sanitizeRow(
    gasContext.buildEventsRow(
      headers,
      {
        eventName: 'cookie_consent_decision',
        consent_status: '=HYPERLINK("http://evil")',
        streak: 0,
        is_returning_player: false,
      },
      ts
    )
  );
  assert.strictEqual(
    formulaRow[headers.indexOf('Consent Status')],
    '\'=HYPERLINK("http://evil")',
    'sanitizeRow must neutralize formula strings in new columns'
  );
  assert.strictEqual(formulaRow[headers.indexOf('Streak')], 0);
  assert.strictEqual(formulaRow[headers.indexOf('Is Returning Player')], false);

  // 4d. Legacy 33-column sheet with warm sheet_headers_v2_events cache -> bypasses v2 cache and appends 6 columns in place
  cacheStore.clear();
  cacheStore.set('sheet_headers_v2_events', JSON.stringify(expectedLegacy33Headers));
  {
    const sheetHeaders = expectedLegacy33Headers.slice();
    const addedCols = [];
    const mock33ColSheet = {
      getLastColumn: () => sheetHeaders.length + addedCols.length,
      getRange: (_r, _c, _nr, nc) => {
        if (nc) {
          return { getValues: () => [sheetHeaders.slice()] };
        }
        return {
          setValue: function (val) {
            addedCols.push(val);
            return this;
          },
          setFontWeight: function () {
            return this;
          },
          setBackground: function () {
            return this;
          },
          setFontColor: function () {
            return this;
          },
        };
      },
    };
    const migrated = gasContext.ensureEventsHeaders(mock33ColSheet);
    assert.deepStrictEqual(
      Array.from(migrated.slice(0, 33)),
      expectedLegacy33Headers,
      'Legacy columns 1..33 must remain completely untouched'
    );
    assert.deepStrictEqual(
      addedCols,
      [
        ...expectedNew6ShareLocaleHeaders,
        'Challenge Result',
        'League ID',
        ...expectedNew4TelemetryHeaders,
        ...expectedNew2UtmHeaders,
        ...expectedNew3RarityHeaders,
        'Display Mode',
        ...expectedNew7PassAndPlayHeaders,
        ...expectedNew10TelemetrySyncHeaders,
      ],
      'Legacy 33-column sheet must append new columns in positions 34..68'
    );
    assert.deepStrictEqual(Array.from(migrated), expectedAll68Headers);
    assert.deepStrictEqual(
      JSON.parse(cacheStore.get('sheet_headers_v17_events')),
      expectedAll68Headers,
      'Migrated headers must be cached under sheet_headers_v17_events'
    );
  }

  // 4d1. Legacy 39-column sheet -> appends remaining columns including Display Mode without shifting
  cacheStore.clear();
  cacheStore.set('sheet_headers_v3_events', JSON.stringify(expectedLegacy39Headers));
  {
    const sheetHeaders = expectedLegacy39Headers.slice();
    const addedCols = [];
    const mock39ColSheet = {
      getLastColumn: () => sheetHeaders.length + addedCols.length,
      getRange: (_r, _c, _nr, nc) => {
        if (nc) {
          return { getValues: () => [sheetHeaders.slice()] };
        }
        return {
          setValue: function (val) {
            addedCols.push(val);
            return this;
          },
          setFontWeight: function () {
            return this;
          },
          setBackground: function () {
            return this;
          },
          setFontColor: function () {
            return this;
          },
        };
      },
    };
    const migrated = gasContext.ensureEventsHeaders(mock39ColSheet);
    assert.deepStrictEqual(
      Array.from(migrated.slice(0, 39)),
      expectedLegacy39Headers,
      'Legacy columns 1..39 must remain untouched'
    );
    assert.deepStrictEqual(
      addedCols,
      [
        'Challenge Result',
        'League ID',
        ...expectedNew4TelemetryHeaders,
        ...expectedNew2UtmHeaders,
        ...expectedNew3RarityHeaders,
        'Display Mode',
        ...expectedNew7PassAndPlayHeaders,
        ...expectedNew10TelemetrySyncHeaders,
      ],
      'Legacy 39-column sheet must append Challenge Result, League ID, telemetry, UTM, rarity, Display Mode, Pass & Play, and telemetry sync columns'
    );
    assert.deepStrictEqual(Array.from(migrated), expectedAll68Headers);
    assert.deepStrictEqual(
      JSON.parse(cacheStore.get('sheet_headers_v17_events')),
      expectedAll68Headers,
      'Migrated headers from 39-col sheet must be cached under sheet_headers_v17_events'
    );
  }

  // 4d1b. Legacy 47-column sheet -> appends Rarity Score, Rarity Tier, Rarest Pick, Display Mode in positions 48..51 without shifting
  cacheStore.clear();
  cacheStore.set('sheet_headers_v7_events', JSON.stringify(expectedLegacy47Headers));
  {
    const sheetHeaders = expectedLegacy47Headers.slice();
    const addedCols = [];
    const mock47ColSheet = {
      getLastColumn: () => sheetHeaders.length + addedCols.length,
      getRange: (_r, _c, _nr, nc) => {
        if (nc) {
          return { getValues: () => [sheetHeaders.slice()] };
        }
        return {
          setValue: function (val) {
            addedCols.push(val);
            return this;
          },
          setFontWeight: function () {
            return this;
          },
          setBackground: function () {
            return this;
          },
          setFontColor: function () {
            return this;
          },
        };
      },
    };
    const migrated = gasContext.ensureEventsHeaders(mock47ColSheet);
    assert.deepStrictEqual(
      Array.from(migrated.slice(0, 47)),
      expectedLegacy47Headers,
      'Legacy columns 1..47 must remain untouched'
    );
    assert.deepStrictEqual(
      addedCols,
      [
        ...expectedNew3RarityHeaders,
        'Display Mode',
        ...expectedNew7PassAndPlayHeaders,
        ...expectedNew10TelemetrySyncHeaders,
      ],
      'Legacy 47-column sheet must append Rarity Score, Rarity Tier, Rarest Pick, Display Mode, Pass & Play, and telemetry sync columns'
    );
    assert.deepStrictEqual(Array.from(migrated), expectedAll68Headers);
    assert.deepStrictEqual(
      JSON.parse(cacheStore.get('sheet_headers_v17_events')),
      expectedAll68Headers,
      'Migrated headers from 47-col sheet must be cached under sheet_headers_v17_events'
    );
  }

  // 4d1b2. Legacy 50-column sheet -> appends Display Mode in position 51 without shifting prior 50 columns
  cacheStore.clear();
  cacheStore.set('sheet_headers_v8_events', JSON.stringify(expectedLegacy50Headers));
  {
    const sheetHeaders = expectedLegacy50Headers.slice();
    const addedCols = [];
    const mock50ColSheet = {
      getLastColumn: () => sheetHeaders.length + addedCols.length,
      getRange: (_r, _c, _nr, nc) => {
        if (nc) {
          return { getValues: () => [sheetHeaders.slice()] };
        }
        return {
          setValue: function (val) {
            addedCols.push(val);
            return this;
          },
          setFontWeight: function () {
            return this;
          },
          setBackground: function () {
            return this;
          },
          setFontColor: function () {
            return this;
          },
        };
      },
    };
    const migrated = gasContext.ensureEventsHeaders(mock50ColSheet);
    assert.deepStrictEqual(
      Array.from(migrated.slice(0, 50)),
      expectedLegacy50Headers,
      'Legacy columns 1..50 must remain untouched'
    );
    assert.deepStrictEqual(addedCols, [
      'Display Mode',
      ...expectedNew7PassAndPlayHeaders,
      ...expectedNew10TelemetrySyncHeaders,
    ]);
    assert.deepStrictEqual(Array.from(migrated), expectedAll68Headers);
    assert.deepStrictEqual(
      JSON.parse(cacheStore.get('sheet_headers_v17_events')),
      expectedAll68Headers
    );

    const dmRow = gasContext.buildEventsRow(
      migrated,
      { eventName: 'page_view', gameId: 'lobby', display_mode: 'standalone' },
      ts
    );
    assert.strictEqual(dmRow[migrated.indexOf('Display Mode')], 'standalone');
    assert.strictEqual(dmRow[migrated.indexOf('Event Name')], 'page_view');
  }

  // 4d1b3. Legacy 51-column sheet with warm v9 cache -> appends 7 Pass & Play columns in positions 52..58 without colliding with Lives Left or Score
  cacheStore.clear();
  cacheStore.set('sheet_headers_v9_events', JSON.stringify(expectedLegacy51Headers));
  {
    const sheetHeaders = expectedLegacy51Headers.slice();
    const addedCols = [];
    const mock51ColSheet = {
      getLastColumn: () => sheetHeaders.length + addedCols.length,
      getRange: (_r, _c, _nr, nc) => {
        if (nc) {
          return { getValues: () => [sheetHeaders.slice()] };
        }
        return {
          setValue: function (val) {
            addedCols.push(val);
            return this;
          },
          setFontWeight: function () {
            return this;
          },
          setBackground: function () {
            return this;
          },
          setFontColor: function () {
            return this;
          },
        };
      },
    };
    const migrated = gasContext.ensureEventsHeaders(mock51ColSheet);
    assert.deepStrictEqual(
      Array.from(migrated.slice(0, 51)),
      expectedLegacy51Headers,
      'Legacy columns 1..51 must remain untouched'
    );
    assert.deepStrictEqual(addedCols, [
      ...expectedNew7PassAndPlayHeaders,
      ...expectedNew10TelemetrySyncHeaders,
    ]);
    assert.deepStrictEqual(Array.from(migrated), expectedAll68Headers);
    assert.deepStrictEqual(
      JSON.parse(cacheStore.get('sheet_headers_v17_events')),
      expectedAll68Headers
    );

    const pnpRow = gasContext.sanitizeRow(
      gasContext.buildEventsRow(
        migrated,
        {
          eventName: 'pass_and_play_complete',
          gameId: 'this_and_that',
          league_pack: 'champions-league',
          lives_per_player: 5,
          winner: 'player_2',
          p1_score: 0,
          p2_score: 4,
          reason: 'board_complete',
          round_number: 2,
        },
        ts
      )
    );
    assert.strictEqual(pnpRow[migrated.indexOf('League Pack')], 'champions-league');
    assert.strictEqual(pnpRow[migrated.indexOf('Lives Per Player')], 5);
    assert.strictEqual(pnpRow[migrated.indexOf('Winner')], 'player_2');
    assert.strictEqual(
      pnpRow[migrated.indexOf('P1 Score')],
      0,
      'P1 Score 0 must not be coerced to ""'
    );
    assert.strictEqual(pnpRow[migrated.indexOf('P2 Score')], 4);
    assert.strictEqual(pnpRow[migrated.indexOf('Reason')], 'board_complete');
    assert.strictEqual(pnpRow[migrated.indexOf('Round Number')], 2);
    assert.strictEqual(
      pnpRow[migrated.indexOf('Lives Left')],
      '',
      'Lives Left must not capture lives_per_player'
    );
    assert.strictEqual(
      pnpRow[migrated.indexOf('Score')],
      '',
      'Score must not capture p1_score or p2_score'
    );

    const soloNoCollisionRow = gasContext.buildEventsRow(
      migrated,
      {
        eventName: 'game_end',
        gameId: 'this_and_that',
        score: 6,
        lives: 2,
      },
      ts
    );
    assert.strictEqual(soloNoCollisionRow[migrated.indexOf('Score')], 6);
    assert.strictEqual(soloNoCollisionRow[migrated.indexOf('Lives Left')], 2);
    assert.strictEqual(
      soloNoCollisionRow[migrated.indexOf('Lives Per Player')],
      '',
      'Lives Per Player must not capture solo lives'
    );
    assert.strictEqual(
      soloNoCollisionRow[migrated.indexOf('P1 Score')],
      '',
      'P1 Score must not capture solo score'
    );
    assert.strictEqual(
      soloNoCollisionRow[migrated.indexOf('P2 Score')],
      '',
      'P2 Score must not capture solo score'
    );
  }

  // 4d1b4. Legacy 58-column sheet with warm v10 cache -> appends 10 telemetry sync columns in positions 59..68 without collisions or shifting
  cacheStore.clear();
  cacheStore.set('sheet_headers_v10_events', JSON.stringify(expectedLegacy58Headers));
  {
    const sheetHeaders = expectedLegacy58Headers.slice();
    const addedCols = [];
    const mock58ColSheet = {
      getLastColumn: () => sheetHeaders.length + addedCols.length,
      getRange: (_r, _c, _nr, nc) => {
        if (nc) {
          return { getValues: () => [sheetHeaders.slice()] };
        }
        return {
          setValue: function (val) {
            addedCols.push(val);
            return this;
          },
          setFontWeight: function () {
            return this;
          },
          setBackground: function () {
            return this;
          },
          setFontColor: function () {
            return this;
          },
        };
      },
    };
    const migrated = gasContext.ensureEventsHeaders(mock58ColSheet);
    assert.deepStrictEqual(
      Array.from(migrated.slice(0, 58)),
      expectedLegacy58Headers,
      'Legacy columns 1..58 must remain untouched'
    );
    assert.deepStrictEqual(addedCols, expectedNew10TelemetrySyncHeaders);
    assert.deepStrictEqual(Array.from(migrated), expectedAll68Headers);
    assert.deepStrictEqual(
      JSON.parse(cacheStore.get('sheet_headers_v17_events')),
      expectedAll68Headers
    );

    // Collision & falsy preservation verification
    const fullRow = gasContext.sanitizeRow(
      gasContext.buildEventsRow(
        migrated,
        {
          eventName: 'challenge_completed',
          gameId: 'top_transfers',
          outcome: 'win',
          outcome_reason: 'lives_exhausted',
          solve_time_sec: 47,
          challenger_solve_time_sec: 63,
          is_replay: false,
          tie_breaker: 'solve_time',
          challenger_rarity: 0,
          platform: 'ios',
          install_method: 'prompt',
          cached_game_count: 0,
          challenge_id: 'oc_1234abcd',
        },
        ts
      )
    );
    assert.strictEqual(fullRow[migrated.indexOf('Timestamp')], ts);
    assert.strictEqual(fullRow[migrated.indexOf('Game ID')], 'top_transfers');
    assert.strictEqual(fullRow[migrated.indexOf('Outcome')], 'win');
    assert.strictEqual(fullRow[migrated.indexOf('Solve Time Sec')], 47);
    assert.strictEqual(fullRow[migrated.indexOf('Challenger Solve Time Sec')], 63);
    assert.strictEqual(
      fullRow[migrated.indexOf('Is Replay')],
      false,
      'is_replay false must not be coerced to ""'
    );
    assert.strictEqual(fullRow[migrated.indexOf('Tie Breaker')], 'solve_time');
    assert.strictEqual(
      fullRow[migrated.indexOf('Challenger Rarity')],
      0,
      'challenger_rarity 0 must not be coerced to ""'
    );
    assert.strictEqual(fullRow[migrated.indexOf('Outcome Reason')], 'lives_exhausted');
    assert.strictEqual(fullRow[migrated.indexOf('Platform')], 'ios');
    assert.strictEqual(fullRow[migrated.indexOf('Install Method')], 'prompt');
    assert.strictEqual(
      fullRow[migrated.indexOf('Cached Game Count')],
      0,
      'cached_game_count 0 must not be coerced to ""'
    );
    assert.strictEqual(fullRow[migrated.indexOf('Challenge ID')], 'oc_1234abcd');

    // Empty new fields must NOT capture Timestamp, Game ID, or Outcome
    const minimalRow = gasContext.buildEventsRow(
      migrated,
      {
        eventName: 'game_end',
        gameId: 'linem_up',
        outcome: 'loss',
      },
      ts
    );
    assert.strictEqual(minimalRow[migrated.indexOf('Timestamp')], ts);
    assert.strictEqual(minimalRow[migrated.indexOf('Game ID')], 'linem_up');
    assert.strictEqual(minimalRow[migrated.indexOf('Outcome')], 'loss');
    assert.strictEqual(
      minimalRow[migrated.indexOf('Solve Time Sec')],
      '',
      'Solve Time Sec must not capture Timestamp'
    );
    assert.strictEqual(
      minimalRow[migrated.indexOf('Challenger Solve Time Sec')],
      '',
      'Challenger Solve Time Sec must not capture Timestamp'
    );
    assert.strictEqual(
      minimalRow[migrated.indexOf('Cached Game Count')],
      '',
      'Cached Game Count must not capture Game ID'
    );
    assert.strictEqual(
      minimalRow[migrated.indexOf('Outcome Reason')],
      '',
      'Outcome Reason must not capture Outcome'
    );

    // ensureEventsHeaders collision guard: Outcome Reason alone must NOT satisfy Outcome
    cacheStore.clear();
    const outcomeReasonOnlyHeaders = ['Timestamp', 'Event Name', 'Game ID', 'Outcome Reason'];
    const addedForOutcomeGuard = [];
    const mockOutcomeGuardSheet = {
      getLastColumn: () => outcomeReasonOnlyHeaders.length + addedForOutcomeGuard.length,
      getRange: (_r, _c, _nr, nc) => {
        if (nc) {
          return { getValues: () => [outcomeReasonOnlyHeaders.slice()] };
        }
        return {
          setValue: function (val) {
            addedForOutcomeGuard.push(val);
            return this;
          },
          setFontWeight: function () {
            return this;
          },
          setBackground: function () {
            return this;
          },
          setFontColor: function () {
            return this;
          },
        };
      },
    };
    gasContext.ensureEventsHeaders(mockOutcomeGuardSheet);
    assert.ok(
      addedForOutcomeGuard.includes('Outcome'),
      'ensureEventsHeaders must still append Outcome when only Outcome Reason exists'
    );
    assert.ok(
      !addedForOutcomeGuard.includes('Outcome Reason'),
      'ensureEventsHeaders must not duplicate existing Outcome Reason'
    );
  }

  // 4d1c. buildEventsRow maps rarity_score, rarity_tier, and rarest_pick without shifting existing columns
  {
    const rarityRow = gasContext.sanitizeRow(
      gasContext.buildEventsRow(
        headers,
        {
          eventName: 'game_end',
          gameId: 'passport_fc',
          score: 5,
          maxScore: 5,
          rarity_score: 42,
          rarity_tier: 'rarity_tier_unicorn',
          rarest_pick: 'Stole Dimitrievski',
        },
        ts
      )
    );
    assert.strictEqual(rarityRow[headers.indexOf('Score')], 5);
    assert.strictEqual(rarityRow[headers.indexOf('Rarity Score')], 42);
    assert.strictEqual(rarityRow[headers.indexOf('Rarity Tier')], 'rarity_tier_unicorn');
    assert.strictEqual(rarityRow[headers.indexOf('Rarest Pick')], 'Stole Dimitrievski');

    const zeroRarityRow = gasContext.buildEventsRow(
      headers,
      {
        eventName: 'share',
        gameId: 'anyone_but',
        rarity_score: 0,
        rarity_tier: 'rarity_tier_unicorn',
        rarest_pick: 'Obscure Pick',
      },
      ts
    );
    assert.strictEqual(
      zeroRarityRow[headers.indexOf('Rarity Score')],
      0,
      'Rarity Score 0 must not be coerced to ""'
    );
  }

  // 4d2. challenge_completed verdict mapping (win / tie / loss) into Challenge Result column
  for (const verdict of ['win', 'tie', 'loss']) {
    const challengeRow = gasContext.buildEventsRow(
      headers,
      {
        eventName: 'challenge_completed',
        gameId: 'top_transfers',
        puzzleNum: 97,
        score: 8,
        maxScore: 10,
        lives: 2,
        won: verdict === 'win',
        outcome: verdict === 'win' ? 'win' : 'partial',
        challenge_result: verdict,
      },
      ts
    );
    assert.strictEqual(
      challengeRow[headers.indexOf('Challenge Result')],
      verdict,
      `buildEventsRow must map challenge_result=${verdict} into Challenge Result column`
    );
  }

  // 4e. Stale 21-column entry under sheet_headers_v17_events -> rejected by expectedCols check and migrated
  cacheStore.clear();
  cacheStore.set('sheet_headers_v17_events', JSON.stringify(expectedLegacy21Headers));
  {
    const sheetHeaders = expectedLegacy21Headers.slice();
    const addedCols = [];
    const mockStaleV11Sheet = {
      getLastColumn: () => sheetHeaders.length + addedCols.length,
      getRange: (_r, _c, _nr, nc) => {
        if (nc) {
          return { getValues: () => [sheetHeaders.slice()] };
        }
        return {
          setValue: function (val) {
            addedCols.push(val);
            return this;
          },
          setFontWeight: function () {
            return this;
          },
          setBackground: function () {
            return this;
          },
          setFontColor: function () {
            return this;
          },
        };
      },
    };
    const migrated = gasContext.ensureEventsHeaders(mockStaleV11Sheet);
    assert.deepStrictEqual(
      addedCols,
      [
        ...expectedNew12Headers,
        ...expectedNew6ShareLocaleHeaders,
        'Challenge Result',
        'League ID',
        ...expectedNew4TelemetryHeaders,
        ...expectedNew2UtmHeaders,
        ...expectedNew3RarityHeaders,
        'Display Mode',
        ...expectedNew7PassAndPlayHeaders,
        ...expectedNew10TelemetrySyncHeaders,
      ],
      'Stale v11 cache missing expected columns must not short-circuit migration'
    );
    assert.deepStrictEqual(Array.from(migrated), expectedAll68Headers);
  }

  // 4e3. buildEventsRow preserves falsy false/0 for is_auto_open and duration_ms, and maps setting and value
  {
    const htpRow = gasContext.sanitizeRow(
      gasContext.buildEventsRow(
        headers,
        {
          eventName: 'how_to_play_close',
          gameId: 'linem_up',
          method: 'close_button',
          is_auto_open: false,
          duration_ms: 0,
        },
        ts
      )
    );
    assert.strictEqual(
      htpRow[headers.indexOf('Is Auto Open')],
      false,
      'buildEventsRow must preserve boolean false for is_auto_open'
    );
    assert.strictEqual(
      htpRow[headers.indexOf('Duration Ms')],
      0,
      'buildEventsRow must preserve numeric 0 for duration_ms'
    );

    const htpAutoRow = gasContext.sanitizeRow(
      gasContext.buildEventsRow(
        headers,
        {
          eventName: 'how_to_play_close',
          gameId: 'linem_up',
          method: 'escape',
          is_auto_open: true,
          duration_ms: 4120,
        },
        ts
      )
    );
    assert.strictEqual(htpAutoRow[headers.indexOf('Is Auto Open')], true);
    assert.strictEqual(htpAutoRow[headers.indexOf('Duration Ms')], 4120);

    const settingRow = gasContext.sanitizeRow(
      gasContext.buildEventsRow(
        headers,
        {
          eventName: 'display_setting_toggle',
          gameId: 'linem_up',
          setting: 'theme',
          value: 'dark',
        },
        ts
      )
    );
    assert.strictEqual(settingRow[headers.indexOf('Setting')], 'theme');
    assert.strictEqual(settingRow[headers.indexOf('Value')], 'dark');
  }

  // 4e2. buildEventsRow maps league_id / leagueId and utmContent / utmTerm to Events columns
  {
    const leagueRow = gasContext.buildEventsRow(
      headers,
      {
        eventName: 'page_view',
        gameId: 'top_scorers',
        puzzleNum: 1,
        puzzleId: 'pl-24-25',
        league_id: 'premier-league',
        utmContent: 'reel_hook_a',
        utmTerm: 'premier_league_trivia',
      },
      ts
    );
    assert.strictEqual(
      leagueRow[headers.indexOf('League ID')],
      'premier-league',
      'buildEventsRow must write league_id to the League ID column'
    );
    assert.strictEqual(
      leagueRow[headers.indexOf('UTM Content')],
      'reel_hook_a',
      'buildEventsRow must write utmContent to the UTM Content column'
    );
    assert.strictEqual(
      leagueRow[headers.indexOf('UTM Term')],
      'premier_league_trivia',
      'buildEventsRow must write utmTerm to the UTM Term column'
    );
    const camelLeagueRow = gasContext.buildEventsRow(
      headers,
      {
        eventName: 'league_hub_game_click',
        gameId: 'leagues',
        leagueId: 'world-cup',
        utm_content: 'bio_link',
        utm_term: 'world_cup_quiz',
      },
      ts
    );
    assert.strictEqual(
      camelLeagueRow[headers.indexOf('League ID')],
      'world-cup',
      'buildEventsRow must support camelCase leagueId fallback'
    );
    assert.strictEqual(
      camelLeagueRow[headers.indexOf('UTM Content')],
      'bio_link',
      'buildEventsRow must support snake_case utm_content fallback'
    );
    assert.strictEqual(
      camelLeagueRow[headers.indexOf('UTM Term')],
      'world_cup_quiz',
      'buildEventsRow must support snake_case utm_term fallback'
    );
  }

  // 4f. Disjoint header predicate guard: sheet with Target Status, Source Locale, Target Locale but without Locale, Target, URL Source still appends them
  cacheStore.clear();
  {
    const partialCols = [
      'Timestamp',
      'Event Name',
      'Game ID',
      'Puzzle Number',
      'Score',
      'Max Score',
      'Lives Left',
      'Won',
      'Target Status',
      'Source Locale',
      'Target Locale',
    ];
    const addedCols = [];
    const mockPartialSheet = {
      getLastColumn: () => partialCols.length + addedCols.length,
      getRange: (_r, _c, _nr, nc) => {
        if (nc) {
          return { getValues: () => [partialCols.slice()] };
        }
        return {
          setValue: function (val) {
            addedCols.push(val);
            return this;
          },
          setFontWeight: function () {
            return this;
          },
          setBackground: function () {
            return this;
          },
          setFontColor: function () {
            return this;
          },
        };
      },
    };
    const migratedHeaders = gasContext.ensureEventsHeaders(mockPartialSheet);
    assert.ok(migratedHeaders.includes('Outcome'), 'Legacy sheet migration must add Outcome');
    assert.ok(
      addedCols.includes('Locale'),
      'Source Locale / Target Locale must not prevent Locale from being appended'
    );
    assert.ok(
      migratedHeaders.includes('Is Back In Time'),
      'Legacy sheet migration must add Is Back In Time'
    );
    assert.ok(
      addedCols.includes('Target'),
      'Target Status / Target Locale must not prevent Target from being appended'
    );
    assert.ok(
      addedCols.includes('URL Source'),
      'Source Locale must not prevent URL Source from being appended'
    );
    assert.ok(
      !addedCols.includes('Target Status'),
      'Existing Target Status must not be duplicated'
    );
    assert.ok(
      !addedCols.includes('Source Locale'),
      'Existing Source Locale must not be duplicated'
    );
    assert.ok(
      !addedCols.includes('Target Locale'),
      'Existing Target Locale must not be duplicated'
    );
  }

  // 4g. resolveEventTimestamp & doPost validate payload.timestamp (+/- 24h ISO-8601 UTC window)
  {
    const fixedNow = new Date('2026-04-15T12:00:00.000Z');
    const serverIso = fixedNow.toISOString();

    // Valid timestamps within +/- 24 hours are accepted
    assert.strictEqual(
      gasContext.resolveEventTimestamp('2026-04-15T11:55:00.123Z', fixedNow),
      '2026-04-15T11:55:00.123Z',
      'Valid ISO-8601 UTC timestamp 5 minutes ago must be preserved'
    );
    assert.strictEqual(
      gasContext.resolveEventTimestamp('2026-04-15T11:55:00Z', fixedNow),
      '2026-04-15T11:55:00.000Z',
      'Valid ISO-8601 UTC timestamp without fractional seconds must be normalized and preserved'
    );
    assert.strictEqual(
      gasContext.resolveEventTimestamp('2026-04-14T12:00:00.000Z', fixedNow),
      '2026-04-14T12:00:00.000Z',
      'Timestamp exactly 24 hours before server time must be accepted'
    );
    assert.strictEqual(
      gasContext.resolveEventTimestamp('2026-04-16T12:00:00.000Z', fixedNow),
      '2026-04-16T12:00:00.000Z',
      'Timestamp exactly 24 hours after server time must be accepted'
    );

    // Invalid, malformed, rolled-over, non-UTC, formula-like, or out-of-window values fall back to server time
    const invalidInputs = [
      undefined,
      null,
      '',
      1776254400000,
      {},
      'not-a-timestamp',
      '2026-04-15T11:55:00+02:00',
      '2026-04-15 11:55:00Z',
      '2026-02-31T12:00:00.000Z',
      '2026-04-15T24:00:00.000Z',
      '=2026-04-15T11:55:00.000Z',
      '2026-04-14T11:59:59.999Z', // > 24h past
      '2026-04-16T12:00:00.001Z', // > 24h future
    ];
    for (const bad of invalidInputs) {
      assert.strictEqual(
        gasContext.resolveEventTimestamp(bad, fixedNow),
        serverIso,
        `Invalid/out-of-window timestamp (${JSON.stringify(bad)}) must fall back to server time`
      );
    }

    // Scoped 7-day past skew exclusively for offline telemetry allowlist events
    const threeDaysAgo = '2026-04-12T12:00:00.000Z';
    const sixDaysAgo = '2026-04-09T12:00:00.000Z';
    const sevenDaysAgo = '2026-04-08T12:00:00.000Z';
    const eightDaysAgo = '2026-04-07T12:00:00.000Z';
    const twoDaysAgo = '2026-04-13T12:00:00.000Z';
    const futureBeyond24h = '2026-04-16T12:00:00.001Z';

    for (const offlineEv of [
      'offline_fallback_shown',
      'offline_retry_click',
      'offline_cached_game_click',
    ]) {
      assert.strictEqual(
        gasContext.resolveEventTimestamp(threeDaysAgo, fixedNow, offlineEv),
        threeDaysAgo,
        `${offlineEv} 3-day-old timestamp must be preserved`
      );
      assert.strictEqual(
        gasContext.resolveEventTimestamp(sixDaysAgo, fixedNow, offlineEv),
        sixDaysAgo,
        `${offlineEv} 6-day-old timestamp must be preserved`
      );
      assert.strictEqual(
        gasContext.resolveEventTimestamp(sevenDaysAgo, fixedNow, offlineEv),
        sevenDaysAgo,
        `${offlineEv} exact 7-day-old timestamp must be preserved`
      );
      assert.strictEqual(
        gasContext.resolveEventTimestamp(eightDaysAgo, fixedNow, offlineEv),
        serverIso,
        `${offlineEv} 8-day-old timestamp must be clamped to server time`
      );
      assert.strictEqual(
        gasContext.resolveEventTimestamp(futureBeyond24h, fixedNow, offlineEv),
        serverIso,
        `${offlineEv} future timestamp > 24h must still be clamped to server time`
      );
    }

    for (const onlineEv of ['page_view', 'game_end', 'guess']) {
      assert.strictEqual(
        gasContext.resolveEventTimestamp(twoDaysAgo, fixedNow, onlineEv),
        serverIso,
        `Online event ${onlineEv} 2-day-old timestamp must be clamped to server time`
      );
    }

    // End-to-end doPost test writing to a mock Events sheet
    const appendedRows = [];
    const eventsSheetRows = [headers.slice()];
    const mockEventsSheet = {
      getLastRow: () => eventsSheetRows.length,
      getLastColumn: () => eventsSheetRows[0].length,
      getRange: (r, c, nr = 1, nc = 1) => ({
        getValues: () => {
          const out = [];
          for (let i = 0; i < nr; i++) {
            const row = eventsSheetRows[r - 1 + i] || [];
            out.push(row.slice(c - 1, c - 1 + nc));
          }
          return out;
        },
        setValue: () => {},
        setFontWeight: () => {},
      }),
      appendRow: (row) => {
        eventsSheetRows.push(row.slice());
        appendedRows.push(row.slice());
      },
    };
    const RealDate = Date;
    function FixedDate(...args) {
      if (!(this instanceof FixedDate)) return new FixedDate().toString();
      return args.length === 0 ? new RealDate(fixedNow.getTime()) : new RealDate(...args);
    }
    FixedDate.now = () => fixedNow.getTime();
    FixedDate.parse = RealDate.parse;
    FixedDate.UTC = RealDate.UTC;
    FixedDate.prototype = RealDate.prototype;

    const doPostSandbox = {
      console,
      Date: FixedDate,
      Math,
      JSON,
      CacheService: {
        getScriptCache: () => ({
          get: () => null,
          put: () => {},
        }),
      },
      SpreadsheetApp: {
        getActiveSpreadsheet: () => ({
          getSheetByName: (name) => (name === 'Events' ? mockEventsSheet : null),
          insertSheet: () => mockEventsSheet,
        }),
      },
      ContentService: {
        MimeType: { JSON: 'application/json' },
        createTextOutput: (text) => ({
          _text: text,
          setMimeType() {
            return this;
          },
          getContent() {
            return this._text;
          },
        }),
      },
    };
    const doPostCtx = vm.createContext(doPostSandbox);
    vm.runInContext(GAS_CODE + '\nthis.doPost = doPost;', doPostCtx);

    const tsColIdx = headers.indexOf('Timestamp');
    assert.ok(tsColIdx !== -1, 'Events headers must include Timestamp column');

    const validClientTs = '2026-04-15T11:42:10.500Z';
    doPostCtx.doPost({
      postData: {
        contents: JSON.stringify({
          type: 'event',
          eventName: 'game_start',
          gameId: 'anyone_but',
          url: 'https://playmaker.best/games/anyone_but.html',
          timestamp: validClientTs,
        }),
      },
    });
    assert.strictEqual(
      appendedRows[0][tsColIdx],
      validClientTs,
      'doPost must record valid payload.timestamp within +/- 24h into Events sheet'
    );

    // Out-of-window timestamp -> falls back to server time
    doPostCtx.doPost({
      postData: {
        contents: JSON.stringify({
          type: 'event',
          eventName: 'game_end',
          gameId: 'anyone_but',
          url: 'https://playmaker.best/games/anyone_but.html',
          timestamp: '2026-04-10T00:00:00.000Z',
        }),
      },
    });
    assert.strictEqual(
      appendedRows[1][tsColIdx],
      serverIso,
      'doPost must fall back to server timestamp when payload.timestamp exceeds 24h skew'
    );

    // Malformed timestamp -> falls back to server time
    doPostCtx.doPost({
      postData: {
        contents: JSON.stringify({
          type: 'event',
          eventName: 'guess',
          gameId: 'anyone_but',
          url: 'https://playmaker.best/games/anyone_but.html',
          timestamp: 'invalid-date',
        }),
      },
    });
    assert.strictEqual(
      appendedRows[2][tsColIdx],
      serverIso,
      'doPost must fall back to server timestamp when payload.timestamp is malformed'
    );
  }

  console.log(
    '  ✓ Test 4 Passed: google-apps-script.js buildEventsRow, ensureEventsHeaders, and doPost timestamp validation map all 39 schema fields, validate client timestamps, migrate legacy sheets, and guard against collisions'
  );
}

// ── Test 5: Non-game route classification across all 36 published pages ──────
{
  const expectedNonGamePages = {
    '404.html': { gameId: '404', locale: 'en' },
    'about.html': { gameId: 'about', locale: 'en' },
    'answers/index.html': { gameId: 'answers', locale: 'en' },
    'contact.html': { gameId: 'contact', locale: 'en' },
    'es/about.html': { gameId: 'about', locale: 'es' },
    'es/contact.html': { gameId: 'contact', locale: 'es' },
    'es/guias/como-jugar/index.html': { gameId: 'guides', locale: 'es' },
    'es/guias/index.html': { gameId: 'guides', locale: 'es' },
    'es/guias/juegos-wordle-futbol/index.html': { gameId: 'guides', locale: 'es' },
    'es/ligas/bundesliga/index.html': { gameId: 'leagues', locale: 'es' },
    'es/ligas/champions-league/index.html': { gameId: 'leagues', locale: 'es' },
    'es/ligas/la-liga/index.html': { gameId: 'leagues', locale: 'es' },
    'es/ligas/ligue-1/index.html': { gameId: 'leagues', locale: 'es' },
    'es/ligas/mundial/index.html': { gameId: 'leagues', locale: 'es' },
    'es/ligas/premier-league/index.html': { gameId: 'leagues', locale: 'es' },
    'es/ligas/serie-a/index.html': { gameId: 'leagues', locale: 'es' },
    'es/privacy.html': { gameId: 'privacy', locale: 'es' },
    'es/report-bug.html': { gameId: 'report_bug', locale: 'es' },
    'es/respuestas/index.html': { gameId: 'answers', locale: 'es' },
    'es/terms.html': { gameId: 'terms', locale: 'es' },
    'es/trivia/index.html': { gameId: 'trivia', locale: 'es' },
    'guides/football-wordle-games/index.html': { gameId: 'guides', locale: 'en' },
    'guides/how-to-play/index.html': { gameId: 'guides', locale: 'en' },
    'guides/index.html': { gameId: 'guides', locale: 'en' },
    'leagues/bundesliga/index.html': { gameId: 'leagues', locale: 'en' },
    'leagues/champions-league/index.html': { gameId: 'leagues', locale: 'en' },
    'leagues/la-liga/index.html': { gameId: 'leagues', locale: 'en' },
    'leagues/ligue-1/index.html': { gameId: 'leagues', locale: 'en' },
    'leagues/premier-league/index.html': { gameId: 'leagues', locale: 'en' },
    'leagues/serie-a/index.html': { gameId: 'leagues', locale: 'en' },
    'leagues/world-cup/index.html': { gameId: 'leagues', locale: 'en' },
    'marketing.html': { gameId: 'marketing', locale: 'en' },
    'privacy.html': { gameId: 'privacy', locale: 'en' },
    'report-bug.html': { gameId: 'report_bug', locale: 'en' },
    'terms.html': { gameId: 'terms', locale: 'en' },
    'trivia/index.html': { gameId: 'trivia', locale: 'en' },
  };

  assert.strictEqual(
    Object.keys(expectedNonGamePages).length,
    36,
    'Expected exactly 36 published non-game pages'
  );

  for (const [relFile, expected] of Object.entries(expectedNonGamePages)) {
    const fullPath = path.join(REPO_ROOT, relFile);
    assert.ok(fs.existsSync(fullPath), `Published non-game page must exist: ${relFile}`);
    const html = fs.readFileSync(fullPath, 'utf8');
    assert.ok(html.includes('footy-ui'), `Expected ${relFile} to load footy-ui`);

    // Test both /index.html and clean directory URL when applicable
    const candidatePaths = [`/${relFile}`];
    if (relFile.endsWith('/index.html')) {
      candidatePaths.push(`/${relFile.slice(0, -'index.html'.length)}`);
    }
    for (const pathname of candidatePaths) {
      const { FootyUI, fetchCalls } = createRuntimeEnv({
        url: `https://playmaker.best${pathname}`,
        consent: 'granted',
      });
      const meta = FootyUI.getActiveGameMetadata();
      assert.strictEqual(
        meta.gameId,
        expected.gameId,
        `Route ${pathname} should classify as ${expected.gameId}, got ${meta.gameId}`
      );
      assert.strictEqual(meta.locale, expected.locale, `Route ${pathname} locale mismatch`);
      assert.strictEqual(
        meta.isBackInTime,
        false,
        `Non-game route ${pathname} must not be archive`
      );

      const pv = fetchCalls.find((c) => c.body && c.body.eventName === 'page_view');
      assert.ok(pv, `Route ${pathname} must emit page_view under granted consent`);
      assert.strictEqual(
        pv.body.gameId,
        expected.gameId,
        `Route ${pathname} page_view gameId must be ${expected.gameId}`
      );
    }
  }

  // Lobby routes must remain 'lobby'
  for (const [pathname, expectedLocale] of [
    ['/', 'en'],
    ['/index.html', 'en'],
    ['/es', 'es'],
    ['/es/', 'es'],
    ['/es/index.html', 'es'],
  ]) {
    const { FootyUI } = createRuntimeEnv({
      url: `https://playmaker.best${pathname}`,
      consent: 'granted',
    });
    const meta = FootyUI.getActiveGameMetadata();
    assert.strictEqual(meta.gameId, 'lobby', `Lobby route ${pathname} must remain lobby`);
    assert.strictEqual(meta.locale, expectedLocale, `Lobby route ${pathname} locale mismatch`);
  }

  // Game routes (EN, ES, daily, archive _d1.._d7) must preserve exact slugs and isBackInTime
  for (const [pathname, expectedSlug, expectedBit, expectedLocale] of [
    ['/games/top_transfers.html', 'top_transfers', false, 'en'],
    ['/games/linem_up_d1.html', 'linem_up', true, 'en'],
    ['/es/games/club_connect.html', 'club_connect', false, 'es'],
    ['/es/games/teammates_d7.html', 'teammates', true, 'es'],
  ]) {
    const { FootyUI } = createRuntimeEnv({
      url: `https://playmaker.best${pathname}`,
      consent: 'granted',
    });
    const meta = FootyUI.getActiveGameMetadata();
    assert.strictEqual(meta.gameId, expectedSlug, `Game route ${pathname} slug mismatch`);
    assert.strictEqual(meta.isBackInTime, expectedBit, `Game route ${pathname} archive mismatch`);
    assert.strictEqual(meta.locale, expectedLocale, `Game route ${pathname} locale mismatch`);
  }

  console.log(
    '  ✓ Test 5 Passed: getActiveGameMetadata() classifies all 36 non-game routes, lobby routes, and EN/ES game & archive routes'
  );
}

// ── Test 6: #fa-modal-all-done-cta click tracking + consent gating ───────────
{
  function runAllDoneCtaScenario({ consent, url = 'https://playmaker.best/games/linem_up.html' }) {
    const parsed = new URL(url);
    const isEs = parsed.pathname.startsWith('/es/');
    const store = {};
    if (consent) store.playmaker_cookie_consent = consent;
    const fetchCalls = [];
    const gtagCalls = [];

    function makeNode(tag, id = '') {
      const classes = new Set();
      const listeners = {};
      let html = '';
      const node = {
        id,
        tagName: tag.toUpperCase(),
        style: { setProperty: () => {} },
        dataset: {},
        children: [],
        textContent: '',
        classList: {
          add: (...c) => c.forEach((x) => classes.add(x)),
          remove: (...c) => c.forEach((x) => classes.delete(x)),
          contains: (x) => classes.has(x),
        },
        appendChild(ch) {
          ch.parentNode = this;
          ch.parentElement = this;
          this.children.push(ch);
          return ch;
        },
        insertBefore(ch) {
          return this.appendChild(ch);
        },
        getAttribute: () => null,
        setAttribute: () => {},
        addEventListener(ev, fn) {
          if (!listeners[ev]) listeners[ev] = [];
          listeners[ev].push(fn);
        },
        removeEventListener: () => {},
        dispatchClick() {
          (listeners.click || []).forEach((fn) => fn({ target: this, preventDefault: () => {} }));
        },
        querySelector(sel) {
          if (sel.startsWith('#')) {
            const targetId = sel.slice(1);
            if (this.id === targetId) return this;
            for (const ch of this.children) {
              const found = ch.querySelector(sel);
              if (found) return found;
            }
            if (html.includes(`id="${targetId}"`)) {
              if (!this._virtual) this._virtual = {};
              if (!this._virtual[targetId]) {
                this._virtual[targetId] = makeNode('A', targetId);
              }
              return this._virtual[targetId];
            }
          }
          if (sel === '.fa-modal-card') {
            if (classes.has('fa-modal-card')) return this;
            for (const ch of this.children) {
              const found = ch.querySelector(sel);
              if (found) return found;
            }
          }
          return null;
        },
        querySelectorAll: () => [],
        remove: () => {},
      };
      Object.defineProperty(node, 'innerHTML', {
        get: () => html,
        set: (v) => {
          html = String(v || '');
          node._virtual = {};
        },
      });
      return node;
    }

    const byId = new Map();
    const reg = (n) => {
      if (n.id) byId.set(n.id, n);
      return n;
    };
    const modal = reg(makeNode('DIV', 'result-modal'));
    const card = makeNode('DIV');
    card.classList.add('fa-modal-card');
    modal.appendChild(card);
    ['modal-icon', 'modal-title', 'modal-message', 'modal-score', 'modal-streak'].forEach((id) =>
      card.appendChild(reg(makeNode('DIV', id)))
    );

    const doc = {
      readyState: 'loading',
      referrer: '',
      documentElement: { lang: isEs ? 'es' : 'en', style: { setProperty: () => {} } },
      head: makeNode('HEAD', 'head'),
      body: makeNode('BODY', 'body'),
      createElement: (t) => makeNode(t),
      getElementById: (id) => byId.get(id) || card.querySelector(`#${id}`) || null,
      querySelector: (sel) => card.querySelector(sel),
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    const mockFetch = (u, opts) => {
      const parsedBody = opts && opts.body ? JSON.parse(opts.body) : null;
      if (parsedBody && parsedBody.type === 'analytics_batch' && Array.isArray(parsedBody.events)) {
        for (const ev of parsedBody.events) {
          fetchCalls.push({ url: u, body: ev });
        }
      } else {
        fetchCalls.push({ url: u, body: parsedBody });
      }
      return Promise.resolve({
        ok: true,
        text: () => Promise.resolve('{}'),
        json: () => Promise.resolve({}),
      });
    };
    const mockGtag = (...args) => gtagCalls.push(args);
    const mockWin = {
      location: {
        href: url,
        hostname: parsed.hostname,
        pathname: parsed.pathname,
        search: '',
        hash: '',
      },
      document: doc,
      gtag: mockGtag,
      dataLayer: [],
      fetch: mockFetch,
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({ matches: false }),
    };
    const sb = {
      window: mockWin,
      self: mockWin,
      document: doc,
      localStorage: {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
        setItem: (k, v) => {
          store[k] = String(v);
        },
        removeItem: (k) => {
          delete store[k];
        },
      },
      sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      navigator: { language: isEs ? 'es-ES' : 'en-US', userAgent: 'node-vm-test' },
      location: mockWin.location,
      gtag: mockGtag,
      dataLayer: mockWin.dataLayer,
      fetch: mockFetch,
      URL,
      URLSearchParams,
      console,
      Date,
      Math,
      JSON,
      setTimeout: (fn, ms) => {
        if (ms === 5000 && typeof fn === 'function') {
          fn();
          return null;
        }
        return 0;
      },
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      crypto: { randomUUID: () => '11111111-2222-3333-4444-555555555555' },
    };
    sb.globalThis = sb;
    mockWin.window = mockWin;
    const ctx = vm.createContext(sb);
    vm.runInContext(FOOTY_I18N_CODE, ctx);
    sb.FootyI18n = mockWin.FootyI18n;
    vm.runInContext(FOOTY_UI_CODE, ctx);
    const FootyUI = mockWin.FootyUI;

    // Complete all daily games so #fa-modal-all-done-cta renders
    const todayIso = new Date().toISOString().slice(0, 10);
    FootyUI.GAMES_REGISTRY.forEach((g) => {
      new FootyUI.FootyStorage(g.id).recordResult(10, true, 5, 5, false, 'win', {
        puzzleDate: todayIso,
      });
    });

    const resultModal = new FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    resultModal.show({
      won: true,
      outcome: 'win',
      score: 5,
      maxScore: 5,
      streak: 3,
      gameId: 'linem_up',
      isRestore: true,
    });

    const allDoneBtn = card.querySelector('#fa-modal-all-done-cta');
    assert.ok(allDoneBtn, '#fa-modal-all-done-cta must render when all daily games are done');
    allDoneBtn.dispatchClick();
    return { fetchCalls, gtagCalls, totalGames: FootyUI.GAMES_REGISTRY.length };
  }

  const granted = runAllDoneCtaScenario({ consent: 'granted' });
  const whAllDone = granted.fetchCalls.filter(
    (c) => c.body && c.body.eventName === 'all_done_hub_cta_click'
  );
  assert.strictEqual(whAllDone.length, 1, 'Clicking #fa-modal-all-done-cta must emit 1 event');
  assert.strictEqual(whAllDone[0].body.from_game, 'linem_up');
  assert.strictEqual(whAllDone[0].body.to_game, 'lobby');
  assert.strictEqual(whAllDone[0].body.daily_completed, granted.totalGames);
  assert.strictEqual(whAllDone[0].body.locale, 'en');

  const gtagAllDone = granted.gtagCalls.filter(
    (a) => a[0] === 'event' && a[1] === 'all_done_hub_cta_click'
  );
  assert.strictEqual(gtagAllDone.length, 1, 'GA4 must receive all_done_hub_cta_click');
  assert.strictEqual(gtagAllDone[0][2].from_game, 'linem_up');
  assert.strictEqual(gtagAllDone[0][2].to_game, 'lobby');

  for (const deniedConsent of [null, 'denied']) {
    const blocked = runAllDoneCtaScenario({ consent: deniedConsent });
    const blockedEvents = blocked.fetchCalls.filter((c) => c.body && c.body.type === 'event');
    assert.strictEqual(
      blockedEvents.length,
      0,
      `#fa-modal-all-done-cta must emit 0 analytics events when consent=${deniedConsent}`
    );
    assert.strictEqual(
      blocked.gtagCalls.filter((a) => a[0] === 'event').length,
      0,
      `GA4 must emit 0 events when consent=${deniedConsent}`
    );
  }

  console.log(
    '  ✓ Test 6 Passed: #fa-modal-all-done-cta emits all_done_hub_cta_click under granted consent and 0 events when unset/denied'
  );
}

// ── Test 7: #lang-switcher (static + dynamic) & /answers/ archive links ──────
{
  function makeMockAnchor({ href, hreflang, lang, onclick, textContent, dataTargetLang, parent }) {
    const attrs = {
      href: href || '',
      hreflang: hreflang || null,
      lang: lang || null,
      onclick: onclick || null,
      'data-target-lang': dataTargetLang || null,
    };
    const listeners = {};
    const el = {
      tagName: 'A',
      href: href || '',
      textContent: textContent || '',
      dataset: dataTargetLang ? { targetLang: dataTargetLang } : {},
      parentNode: parent || null,
      parentElement: parent || null,
      getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
      addEventListener: (ev, fn) => {
        if (!listeners[ev]) listeners[ev] = [];
        listeners[ev].push(fn);
      },
      closest(sel) {
        if (sel === 'a[href]' && attrs.href) return this;
        if (sel === '#lang-switcher a' && this.parentNode && this.parentNode.id === 'lang-switcher')
          return this;
        return null;
      },
      dispatchDirectClick(eventObj) {
        (listeners.click || []).forEach((fn) => fn(eventObj));
      },
    };
    return el;
  }

  // 7a. Static #lang-switcher click on EN lobby (delegated) + ES guides hub (delegated)
  for (const scenario of [
    {
      url: 'https://playmaker.best/',
      expectedGameId: 'lobby',
      expectedSource: 'en',
      expectedTarget: 'es',
      linkProps: {
        href: '/es/',
        lang: 'es',
        onclick: "if(typeof FootyI18n!=='undefined')FootyI18n.setLang('es')",
        textContent: 'ES',
      },
    },
    {
      url: 'https://playmaker.best/es/guias/como-jugar/',
      expectedGameId: 'guides',
      expectedSource: 'es',
      expectedTarget: 'en',
      linkProps: {
        href: '/guides/how-to-play/',
        hreflang: 'en',
        onclick: "FootyI18n.setLang('en')",
        textContent: 'EN',
      },
    },
  ]) {
    const { doc, fetchCalls, gtagCalls } = createRuntimeEnv({
      url: scenario.url,
      consent: 'granted',
    });
    const switcher = createMockElement('lang-switcher', 'DIV');
    const link = makeMockAnchor({ ...scenario.linkProps, parent: switcher });
    doc.body.dispatchEvent('click', { target: link });

    const wh = fetchCalls.filter((c) => c.body && c.body.eventName === 'language_switch_click');
    assert.strictEqual(wh.length, 1, `Static #lang-switcher on ${scenario.url} must emit 1 event`);
    assert.strictEqual(wh[0].body.gameId, scenario.expectedGameId);
    assert.strictEqual(wh[0].body.source_locale, scenario.expectedSource);
    assert.strictEqual(wh[0].body.target_locale, scenario.expectedTarget);

    const gt = gtagCalls.filter((a) => a[0] === 'event' && a[1] === 'language_switch_click');
    assert.strictEqual(gt.length, 1);
    assert.strictEqual(gt[0][2].game_id, scenario.expectedGameId);
    assert.strictEqual(gt[0][2].source_locale, scenario.expectedSource);
    assert.strictEqual(gt[0][2].target_locale, scenario.expectedTarget);
  }

  // 7b. Dynamic initLanguageSwitcher() + bubbling does not double-fire
  {
    const { FootyUI, doc, fetchCalls } = createRuntimeEnv({
      url: 'https://playmaker.best/leagues/premier-league/',
      consent: 'granted',
    });
    const switcher = createMockElement('lang-switcher', 'DIV');
    const renderedLinks = [];
    switcher.querySelectorAll = (sel) => {
      if (sel === 'a') {
        const esLink = makeMockAnchor({
          href: '/es/ligas/premier-league/',
          hreflang: 'es',
          dataTargetLang: 'es',
          textContent: 'ES',
          parent: switcher,
        });
        renderedLinks.push(esLink);
        return renderedLinks;
      }
      return [];
    };
    const origGetById = doc.getElementById;
    doc.getElementById = (id) => (id === 'lang-switcher' ? switcher : origGetById(id));

    FootyUI.initLanguageSwitcher();
    assert.strictEqual(renderedLinks.length, 1, 'Dynamic lang switcher should bind link listeners');

    // Simulate click firing directly on the link AND bubbling to document.body with the same event object
    const clickEvent = { target: renderedLinks[0] };
    renderedLinks[0].dispatchDirectClick(clickEvent);
    doc.body.dispatchEvent('click', clickEvent);

    const wh = fetchCalls.filter((c) => c.body && c.body.eventName === 'language_switch_click');
    assert.strictEqual(wh.length, 1, 'Dynamic #lang-switcher must not double-fire on bubble');
    assert.strictEqual(wh[0].body.gameId, 'leagues');
    assert.strictEqual(wh[0].body.source_locale, 'en');
    assert.strictEqual(wh[0].body.target_locale, 'es');
  }

  // 7c. /answers/ and /es/respuestas/ delegated archive link tracking
  for (const scenario of [
    {
      url: 'https://playmaker.best/answers/',
      href: '/games/top_transfers_d1.html',
      expectedGame: 'top_transfers',
      expectedDays: 1,
      expectedLocale: 'en',
    },
    {
      url: 'https://playmaker.best/es/respuestas/',
      href: '/es/games/linem_up_d7.html',
      expectedGame: 'linem_up',
      expectedDays: 7,
      expectedLocale: 'es',
    },
  ]) {
    const { doc, fetchCalls, gtagCalls } = createRuntimeEnv({
      url: scenario.url,
      consent: 'granted',
    });
    const archiveAnchor = makeMockAnchor({ href: scenario.href });
    const todayAnchor = makeMockAnchor({ href: '/games/top_transfers.html' });

    doc.body.dispatchEvent('click', { target: todayAnchor });
    doc.body.dispatchEvent('click', { target: archiveAnchor });

    const wh = fetchCalls.filter((c) => c.body && c.body.eventName === 'archive_replay_click');
    assert.strictEqual(
      wh.length,
      1,
      `Answers hub ${scenario.url} must emit archive_replay_click only for _d<n>.html links`
    );
    assert.strictEqual(wh[0].body.gameId, scenario.expectedGame);
    assert.strictEqual(wh[0].body.days_ago, scenario.expectedDays);
    assert.strictEqual(wh[0].body.locale, scenario.expectedLocale);
    assert.ok(
      String(wh[0].body.extraDetails).includes('surface: answers_hub'),
      'Answers hub archive click must include surface: answers_hub'
    );

    const gt = gtagCalls.filter((a) => a[0] === 'event' && a[1] === 'archive_replay_click');
    assert.strictEqual(gt.length, 1);
    assert.strictEqual(gt[0][2].game_id, scenario.expectedGame);
    assert.strictEqual(gt[0][2].days_ago, scenario.expectedDays);
  }

  // 7d. Consent unset and denied block both #lang-switcher and /answers/ archive clicks
  for (const consent of [null, 'denied']) {
    const { doc, fetchCalls, gtagCalls } = createRuntimeEnv({
      url: 'https://playmaker.best/answers/',
      consent,
    });
    const switcher = createMockElement('lang-switcher', 'DIV');
    const langLink = makeMockAnchor({ href: '/es/respuestas/', hreflang: 'es', parent: switcher });
    const archiveLink = makeMockAnchor({ href: '/games/club_connect_d3.html' });
    doc.body.dispatchEvent('click', { target: langLink });
    doc.body.dispatchEvent('click', { target: archiveLink });
    assert.strictEqual(
      fetchCalls.length,
      0,
      `Delegated clicks must emit 0 webhook events when consent=${consent}`
    );
    assert.strictEqual(
      gtagCalls.filter((a) => a[0] === 'event').length,
      0,
      `Delegated clicks must emit 0 GA4 events when consent=${consent}`
    );
  }

  console.log(
    '  ✓ Test 7 Passed: #lang-switcher (static + dynamic) and /answers/ + /es/respuestas/ archive links track accurately and respect consent'
  );
}

// ── Test 8: contact.html, es/contact.html, report-bug.html, es/report-bug.html ─
async function runSupportFormTests() {
  for (const relFile of [
    'contact.html',
    'es/contact.html',
    'report-bug.html',
    'es/report-bug.html',
  ]) {
    const html = fs.readFileSync(path.join(REPO_ROOT, relFile), 'utf8');
    const inlineScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    for (const block of inlineScripts) {
      assert.ok(
        !block.includes('contact-form') &&
          !block.includes('report-bug-form') &&
          !block.includes('submitFeedbackPayload'),
        `${relFile} must not embed inline support form controller script`
      );
    }
  }

  // 8a. contact.html & es/contact.html
  for (const scenario of [
    {
      file: 'contact.html',
      url: 'https://playmaker.best/contact.html',
      expectedGameId: 'contact',
      expectedPuzzleNum: 0,
      category: 'General Contact',
      initialSubmitLabel: 'Send Message',
      expectedSubmittingLabel: 'SUBMITTING...',
      expectedStatus: 'Message received! Thank you for contacting Playmaker.',
      expectedPreviewNotice:
        'Preview mode: reports are only sent to the live sheet from playmaker.best.',
      expectedErrorStatus: 'Could not send your message right now. Please try again shortly.',
    },
    {
      file: 'es/contact.html',
      url: 'https://playmaker.best/es/contact.html?game=top_transfers&puzzle=143&category=Suggestion',
      expectedGameId: 'top_transfers',
      expectedPuzzleNum: 143,
      category: 'Suggestion',
      initialSubmitLabel: 'Enviar Mensaje',
      expectedSubmittingLabel: 'ENVIANDO...',
      expectedStatus: '¡Mensaje recibido! Gracias por contactar con Playmaker.',
      expectedPreviewNotice: 'Modo vista previa: los reportes solo se envían desde playmaker.best.',
      expectedErrorStatus:
        'No pudimos enviar tu mensaje ahora. Inténtalo de nuevo en unos instantes.',
    },
  ]) {
    const { FootyUI, doc, fetchCalls, gtagCalls } = createRuntimeEnv({
      url: scenario.url,
      consent: 'granted',
      puzzleNum: 0,
      puzzleId: 0,
    });
    const submitHandlers = [];
    const categoryEl = {
      value: 'General Contact',
      options: [{ value: 'General Contact' }, { value: 'Suggestion' }],
    };
    const emailEl = { value: 'fan@example.com' };
    const messageEl = { value: 'Great daily games!', focus: () => {} };
    const statusEl = createMockElement('contact-status', 'DIV');
    const iconSpan = { textContent: 'chat' };
    const labelSpan = { textContent: scenario.initialSubmitLabel };
    const submitBtn = {
      disabled: false,
      querySelector: (sel) => (sel === 'span:not([aria-hidden="true"])' ? labelSpan : null),
    };
    const formEl = {
      dataset: {},
      addEventListener: (ev, fn) => {
        if (ev === 'submit') submitHandlers.push(fn);
      },
    };
    const elements = {
      'contact-form': formEl,
      'contact-category': categoryEl,
      'contact-email': emailEl,
      'contact-message': messageEl,
      'contact-status': statusEl,
      'contact-submit': submitBtn,
    };
    const origGetById = doc.getElementById;
    doc.getElementById = (id) =>
      Object.prototype.hasOwnProperty.call(elements, id) ? elements[id] : origGetById(id);

    let resolveSubmit;
    FootyUI.submitFeedbackPayload = () =>
      new Promise((resolve) => {
        resolveSubmit = resolve;
      });

    FootyUI.initContactForm();
    FootyUI.initContactForm();
    assert.strictEqual(
      submitHandlers.length,
      1,
      `${scenario.file} must bind form submit handler exactly once`
    );
    assert.strictEqual(
      categoryEl.value,
      scenario.category,
      `${scenario.file} must hydrate category query param`
    );

    // Seed stale status banner and trigger live submission
    statusEl.textContent = 'Stale banner';
    statusEl.classList.remove('hidden');
    const liveSubmitPromise = submitHandlers[0]({ preventDefault: () => {} });

    assert.strictEqual(
      submitBtn.disabled,
      true,
      `${scenario.file} must disable submit button while submitting`
    );
    assert.strictEqual(
      labelSpan.textContent,
      scenario.expectedSubmittingLabel,
      `${scenario.file} must show localized submitting label during submission`
    );
    assert.strictEqual(
      iconSpan.textContent,
      'chat',
      `${scenario.file} must preserve aria-hidden icon span while submitting`
    );
    assert.strictEqual(
      statusEl.classList.contains('hidden'),
      true,
      `${scenario.file} must hide stale status banner when starting submission`
    );

    resolveSubmit({ ok: true });
    await liveSubmitPromise;

    assert.strictEqual(statusEl.textContent, scenario.expectedStatus);
    assert.strictEqual(statusEl.classList.contains('hidden'), false);
    assert.strictEqual(messageEl.value, '');
    assert.strictEqual(submitBtn.disabled, false);
    assert.strictEqual(labelSpan.textContent, scenario.initialSubmitLabel);
    assert.strictEqual(iconSpan.textContent, 'chat');

    const fbCalls = fetchCalls.filter((c) => c.body && c.body.eventName === 'feedback_submit');
    assert.strictEqual(fbCalls.length, 1, `${scenario.file} must emit feedback_submit`);
    assert.strictEqual(fbCalls[0].body.gameId, scenario.expectedGameId);
    assert.strictEqual(fbCalls[0].body.puzzleNum, scenario.expectedPuzzleNum);
    assert.ok(String(fbCalls[0].body.extraDetails).includes(scenario.category));

    const gtFb = gtagCalls.filter((a) => a[0] === 'event' && a[1] === 'feedback_submit');
    assert.strictEqual(gtFb.length, 1, `${scenario.file} must forward feedback_submit to GA4`);

    // Skipped and simulated responses show preview notice, preserve draft, and skip analytics
    for (const nonLiveRes of [
      { skipped: true, reason: 'non_production_host' },
      { ok: true, simulated: true },
    ]) {
      messageEl.value = 'Draft message that must stay intact';
      FootyUI.submitFeedbackPayload = () => Promise.resolve(nonLiveRes);
      await submitHandlers[0]({ preventDefault: () => {} });

      assert.strictEqual(
        statusEl.textContent,
        scenario.expectedPreviewNotice,
        `${scenario.file} must show preview notice for ${JSON.stringify(nonLiveRes)}`
      );
      assert.strictEqual(
        messageEl.value,
        'Draft message that must stay intact',
        `${scenario.file} must preserve draft for ${JSON.stringify(nonLiveRes)}`
      );
      assert.strictEqual(submitBtn.disabled, false);
      assert.strictEqual(labelSpan.textContent, scenario.initialSubmitLabel);
      assert.strictEqual(
        fetchCalls.filter((c) => c.body && c.body.eventName === 'feedback_submit').length,
        1,
        `${scenario.file} must not emit feedback_submit for ${JSON.stringify(nonLiveRes)}`
      );
      assert.strictEqual(
        gtagCalls.filter((a) => a[0] === 'event' && a[1] === 'feedback_submit').length,
        1,
        `${scenario.file} must not forward GA4 feedback_submit for ${JSON.stringify(nonLiveRes)}`
      );
    }

    // Async rejection and synchronous throw restore button state and preserve draft
    for (const failingFn of [
      () => Promise.reject(new Error('network error')),
      () => {
        throw new Error('sync submit error');
      },
    ]) {
      messageEl.value = 'Draft kept after error';
      FootyUI.submitFeedbackPayload = failingFn;
      await submitHandlers[0]({ preventDefault: () => {} });

      assert.strictEqual(statusEl.textContent, scenario.expectedErrorStatus);
      assert.strictEqual(messageEl.value, 'Draft kept after error');
      assert.strictEqual(submitBtn.disabled, false);
      assert.strictEqual(labelSpan.textContent, scenario.initialSubmitLabel);
      assert.strictEqual(iconSpan.textContent, 'chat');
    }

    // Minimal submitBtn mock without querySelector remains supported
    const minimalSubmitHandlers = [];
    const minimalBtn = { disabled: false };
    const minimalMessageEl = { value: 'Minimal mock test', focus: () => {} };
    const minimalStatusEl = createMockElement('contact-status', 'DIV');
    const minimalFormEl = {
      dataset: {},
      addEventListener: (ev, fn) => {
        if (ev === 'submit') minimalSubmitHandlers.push(fn);
      },
    };
    const minimalElements = {
      'contact-form': minimalFormEl,
      'contact-category': categoryEl,
      'contact-email': emailEl,
      'contact-message': minimalMessageEl,
      'contact-status': minimalStatusEl,
      'contact-submit': minimalBtn,
    };
    doc.getElementById = (id) =>
      Object.prototype.hasOwnProperty.call(minimalElements, id)
        ? minimalElements[id]
        : origGetById(id);
    let resolveMinimal;
    FootyUI.submitFeedbackPayload = () =>
      new Promise((resolve) => {
        resolveMinimal = resolve;
      });
    FootyUI.initContactForm();
    const minimalPromise = minimalSubmitHandlers[0]({ preventDefault: () => {} });
    assert.strictEqual(minimalBtn.disabled, true);
    assert.strictEqual(minimalBtn.textContent, scenario.expectedSubmittingLabel);
    resolveMinimal({ skipped: true });
    await minimalPromise;
    assert.strictEqual(minimalBtn.disabled, false);
    assert.strictEqual(minimalBtn.textContent, scenario.initialSubmitLabel);
    assert.strictEqual(minimalMessageEl.value, 'Minimal mock test');
    assert.strictEqual(minimalStatusEl.textContent, scenario.expectedPreviewNotice);
  }

  // 8b. report-bug.html & es/report-bug.html
  for (const scenario of [
    {
      file: 'report-bug.html',
      url: 'https://playmaker.best/report-bug.html?game=linem_up&puzzle=24&puzzleId=524&backInTime=1',
      selectedGame: 'linem_up',
      expectedGameId: 'linem_up',
      expectedPuzzleNum: 24,
      expectedPuzzleId: 524,
      expectedBit: true,
      expectedPill: "Lin'em Up · Puzzle #24 · Archive · Guess: Luka Modric",
      expectedStatus: 'Report submitted! Thank you for helping keep Playmaker accurate.',
      expectedSubmitLabel: 'SUBMIT REPORT',
    },
    {
      file: 'es/report-bug.html',
      url: 'https://playmaker.best/es/report-bug.html',
      selectedGame: '',
      expectedGameId: 'report_bug',
      expectedPuzzleNum: 0,
      expectedPuzzleId: 0,
      expectedBit: false,
      expectedPill: '',
      expectedStatus: '¡Reporte enviado! Muchas gracias por ayudarnos a mejorar Playmaker.',
      expectedSubmitLabel: 'ENVIAR REPORTE',
    },
  ]) {
    const { FootyUI, doc, fetchCalls, gtagCalls } = createRuntimeEnv({
      url: scenario.url,
      consent: 'granted',
      puzzleNum: 0,
      puzzleId: 0,
    });
    const submitHandlers = [];
    const gameOptions = [
      { value: 'lobby', textContent: 'General / Lobby' },
      { value: 'linem_up', textContent: "Lin'em Up" },
    ];
    const gameEl = {
      value: scenario.selectedGame,
      selectedIndex: scenario.selectedGame === 'linem_up' ? 1 : 0,
      options: gameOptions,
      addEventListener: () => {},
    };
    const puzzleEl = { value: '', addEventListener: () => {} };
    const categoryEl = {
      value: 'Wrong / Missing Answer',
      options: [{ value: 'Wrong / Missing Answer' }, { value: 'Bug Report' }],
    };
    const guessEl = { value: 'Luka Modric', addEventListener: () => {} };
    const messageEl = { value: 'Missing player entry' };
    const emailEl = { value: '' };
    const statusEl = createMockElement('rb-status', 'DIV');
    const pillEl = createMockElement('rb-context-pill', 'DIV');
    const submitBtn = { disabled: false, textContent: scenario.expectedSubmitLabel };
    const formEl = {
      dataset: {},
      addEventListener: (ev, fn) => {
        if (ev === 'submit') submitHandlers.push(fn);
      },
    };
    const elements = {
      'report-bug-form': formEl,
      'rb-game': gameEl,
      'rb-puzzle': puzzleEl,
      'rb-category': categoryEl,
      'rb-guess': guessEl,
      'rb-message': messageEl,
      'rb-email': emailEl,
      'rb-status': statusEl,
      'rb-context-pill': pillEl,
      'rb-submit': submitBtn,
    };
    const origGetById = doc.getElementById;
    doc.getElementById = (id) =>
      Object.prototype.hasOwnProperty.call(elements, id) ? elements[id] : origGetById(id);
    FootyUI.submitFeedbackPayload = () => Promise.resolve({ ok: true });

    FootyUI.initReportBugForm();
    FootyUI.initReportBugForm();
    assert.strictEqual(
      submitHandlers.length,
      1,
      `${scenario.file} must bind form submit handler exactly once`
    );
    assert.strictEqual(pillEl.textContent, scenario.expectedPill);
    await submitHandlers[0]({ preventDefault: () => {} });

    assert.strictEqual(statusEl.textContent, scenario.expectedStatus);
    assert.strictEqual(submitBtn.textContent, scenario.expectedSubmitLabel);
    assert.strictEqual(submitBtn.disabled, false);

    const fbCalls = fetchCalls.filter((c) => c.body && c.body.eventName === 'feedback_submit');
    assert.strictEqual(fbCalls.length, 1, `${scenario.file} must emit feedback_submit`);
    assert.strictEqual(fbCalls[0].body.gameId, scenario.expectedGameId);
    assert.strictEqual(fbCalls[0].body.puzzleNum, scenario.expectedPuzzleNum);
    assert.strictEqual(fbCalls[0].body.puzzleId, scenario.expectedPuzzleId);
    assert.strictEqual(fbCalls[0].body.isBackInTime, scenario.expectedBit);
    assert.ok(String(fbCalls[0].body.extraDetails).includes('Wrong / Missing Answer'));

    const gtFb = gtagCalls.filter((a) => a[0] === 'event' && a[1] === 'feedback_submit');
    assert.strictEqual(gtFb.length, 1, `${scenario.file} must forward feedback_submit to GA4`);
    assert.strictEqual(gtFb[0][2].game_id, scenario.expectedGameId);
    assert.strictEqual(gtFb[0][2].puzzle_num, scenario.expectedPuzzleNum);
    assert.strictEqual(gtFb[0][2].puzzle_id, scenario.expectedPuzzleId);
    assert.strictEqual(gtFb[0][2].is_back_in_time, scenario.expectedBit);
  }

  console.log(
    '  ✓ Test 8 Passed: contact.html, es/contact.html, report-bug.html, and es/report-bug.html emit accurate feedback_submit payloads'
  );

  // ── Test 9: Same-day vs next-day _p{N}.html classification, storage, progress, and telemetry ──
  {
    const todayUtc = new Date().toISOString().slice(0, 10);
    const yesterdayUtc = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

    // Probe today's live puzzle number for top_transfers
    const probeEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/top_transfers.html',
      consent: 'granted',
    });
    const todayNum = probeEnv.FootyUI.getGamePuzzleNum('top_transfers');
    assert.ok(todayNum > 0, 'top_transfers must have a positive live puzzle number');

    // 9a. Same-day EN & ES _p{todayNum}.html share URLs classify as live (isBackInTime: false)
    for (const [locale, prefix] of [
      ['en', '/games/'],
      ['es', '/es/games/'],
    ]) {
      const env = createRuntimeEnv({
        url: `https://playmaker.best${prefix}top_transfers_p${todayNum}.html?utm_source=whatsapp&utm_medium=social_share&utm_campaign=top_transfers`,
        consent: 'granted',
        puzzleNum: todayNum,
        puzzleId: todayNum,
      });
      const { FootyUI, fetchCalls, gtagCalls } = env;

      const meta = FootyUI.getActiveGameMetadata();
      assert.strictEqual(meta.gameId, 'top_transfers');
      assert.strictEqual(meta.locale, locale);
      assert.strictEqual(meta.puzzleNum, todayNum);
      assert.strictEqual(
        meta.isBackInTime,
        false,
        `${locale.toUpperCase()} same-day _p${todayNum}.html must classify as isBackInTime=false`
      );

      // Simulate a cached page calling FootyStorage with isBackInTime=true on same-day _p{N}.html
      const storage = new FootyUI.FootyStorage('top_transfers');
      storage.saveInProgress(todayNum, { guessed: ['Neymar'] }, true);
      assert.deepStrictEqual(
        storage.getInProgress(todayNum, true),
        { guessed: ['Neymar'] },
        'Same-day _p{N}.html in-progress state must normalize to live storage'
      );
      assert.strictEqual(storage.hasInProgressToday(), true);

      const stats = storage.recordResult(todayNum, true, 10, 10, true, 'win');
      assert.strictEqual(stats.played, 1, 'Same-day _p{N}.html win must increment played');
      assert.strictEqual(stats.won, 1, 'Same-day _p{N}.html win must increment won');
      assert.strictEqual(stats.streak, 1, 'Same-day _p{N}.html win must increment streak');
      assert.strictEqual(stats.bestStreak, 1, 'Same-day _p{N}.html win must update bestStreak');
      assert.ok(
        stats.history[String(todayNum)],
        'Same-day _p{N}.html must write to history[String(puzzleNum)]'
      );
      assert.strictEqual(
        stats.history[`bit_${todayNum}`],
        undefined,
        'Same-day _p{N}.html must NOT write to history["bit_" + puzzleNum]'
      );
      assert.strictEqual(storage.hasPlayedToday(), true);
      assert.strictEqual(storage.hasPlayedPuzzle(todayNum, true), true);
      assert.ok(storage.getPuzzleResult(todayNum, true));
      assert.strictEqual(
        FootyUI.FootyDailyProgress.getSnapshot().completed,
        1,
        'Same-day _p{N}.html completion must increment FootyDailyProgress.getSnapshot().completed'
      );

      // Telemetry forwards isBackInTime: false to webhook and is_back_in_time: false to GA4
      FootyUI.trackGameEnd({
        won: true,
        outcome: 'win',
        score: 10,
        maxScore: 10,
        streak: stats.streak,
        is_returning_player: false,
      });
      const endWebhook = fetchCalls.filter((c) => c.body && c.body.eventName === 'game_end').pop();
      assert.ok(endWebhook, 'game_end webhook call expected');
      assert.strictEqual(endWebhook.body.isBackInTime, false);
      assert.strictEqual(endWebhook.body.streak, 1);

      const endGtag = gtagCalls.filter((a) => a[0] === 'event' && a[1] === 'game_end').pop();
      assert.ok(endGtag, 'game_end gtag call expected');
      assert.strictEqual(endGtag[2].is_back_in_time, false);
      assert.strictEqual(endGtag[2].streak, 1);
    }

    // 9b. Next-day _p{todayNum}.html (PUZZLE_DATE = yesterday) classifies as archive replay
    {
      const envNext = createRuntimeEnv({
        url: `https://playmaker.best/games/top_transfers_p${todayNum}.html`,
        consent: 'granted',
        puzzleNum: todayNum,
        puzzleId: todayNum,
        puzzleDate: yesterdayUtc,
      });
      const { FootyUI, fetchCalls, gtagCalls } = envNext;

      assert.strictEqual(
        FootyUI.getActiveGameMetadata().isBackInTime,
        true,
        'Next-day _p{N}.html must classify as isBackInTime=true'
      );

      const storage = new FootyUI.FootyStorage('top_transfers');
      const stats = storage.recordResult(todayNum, true, 10, 10, true, 'win');
      assert.strictEqual(stats.played, 0, 'Next-day _p{N}.html must not increment played');
      assert.strictEqual(stats.streak, 0, 'Next-day _p{N}.html must not increment streak');
      assert.ok(
        stats.history[`bit_${todayNum}`],
        'Next-day _p{N}.html must write to history["bit_" + puzzleNum]'
      );
      assert.strictEqual(stats.history[String(todayNum)], undefined);
      assert.strictEqual(storage.hasPlayedToday(), false);
      assert.strictEqual(FootyUI.FootyDailyProgress.getSnapshot().completed, 0);

      FootyUI.trackGameEnd({ won: true, outcome: 'win', score: 10, maxScore: 10 });
      const endWebhook = fetchCalls.filter((c) => c.body && c.body.eventName === 'game_end').pop();
      const endGtag = gtagCalls.filter((a) => a[0] === 'event' && a[1] === 'game_end').pop();
      assert.strictEqual(endWebhook.body.isBackInTime, true);
      assert.strictEqual(endGtag[2].is_back_in_time, true);
    }

    // 9c. Rolling _d1.html archive always classifies as isBackInTime: true even with today's PUZZLE_DATE
    {
      const envD1 = createRuntimeEnv({
        url: 'https://playmaker.best/games/top_transfers_d1.html',
        consent: 'granted',
        puzzleNum: todayNum,
        puzzleId: todayNum,
        puzzleDate: todayUtc,
      });
      const { FootyUI } = envD1;
      assert.strictEqual(
        FootyUI.getActiveGameMetadata().isBackInTime,
        true,
        '_d1.html must always classify as isBackInTime=true'
      );
      const storage = new FootyUI.FootyStorage('top_transfers');
      const stats = storage.recordResult(todayNum, true, 10, 10, true, 'win');
      assert.strictEqual(stats.played, 0);
      assert.ok(stats.history[`bit_${todayNum}`]);
    }

    console.log(
      '  ✓ Test 9 Passed: Same-day vs next-day _p{N}.html classification, FootyStorage normalization, daily progress, and telemetry'
    );
  }

  // ── Test 10: Centralized header archive click tracking, surface tags, capture phase & keepalive ─
  {
    function makeNavControl({
      id,
      tagName = 'A',
      href = null,
      dataHref = null,
      disabled = false,
      ariaDisabled = null,
      hidden = false,
      classes = [],
      className = '',
      withClosest = true,
    }) {
      const classSet = new Set(classes);
      const attrs = {};
      if (href !== null) attrs.href = href;
      if (dataHref !== null) attrs['data-href'] = dataHref;
      if (disabled) attrs.disabled = '';
      if (ariaDisabled !== null) attrs['aria-disabled'] = ariaDisabled;
      if (hidden) attrs.hidden = '';

      const el = {
        id,
        tagName: tagName.toUpperCase(),
        href: href || '',
        disabled: Boolean(disabled),
        hidden: Boolean(hidden),
        dataset: dataHref !== null ? { href: dataHref } : {},
        className: className || classes.join(' '),
        classList: {
          contains: (c) => classSet.has(c),
        },
        getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
        hasAttribute: (k) => Object.prototype.hasOwnProperty.call(attrs, k),
        parentNode: null,
        parentElement: null,
      };
      if (withClosest) {
        el.closest = (sel) => {
          if (
            sel.includes('#nav-back-btn') &&
            ['nav-back-btn', 'nav-front-btn', 'prev-puzzle-btn', 'next-puzzle-btn'].includes(el.id)
          ) {
            return el;
          }
          if (sel === 'a[href]' && el.tagName === 'A' && el.getAttribute('href')) return el;
          return null;
        };
      }
      return el;
    }

    // 10a. Capture-phase listener registration on document.body + anchor-based _d<N>.html modes
    for (const scenario of [
      {
        label: 'Top Scorers today -> prev (_d1)',
        url: 'https://playmaker.best/games/top_scorers.html',
        control: { id: 'nav-back-btn', tagName: 'A', href: 'top_scorers_d1.html' },
        expectedGame: 'top_scorers',
        expectedDays: 1,
        expectedDir: 'prev',
        expectedLocale: 'en',
      },
      {
        label: 'Top Transfers _d2 -> next (_d1)',
        url: 'https://playmaker.best/games/top_transfers_d2.html',
        control: { id: 'nav-front-btn', tagName: 'A', href: 'top_transfers_d1.html' },
        expectedGame: 'top_transfers',
        expectedDays: 1,
        expectedDir: 'next',
        expectedLocale: 'en',
      },
      {
        label: 'Anyone But ES _d1 -> next (today, days_ago=0)',
        url: 'https://playmaker.best/es/games/anyone_but_d1.html',
        control: { id: 'nav-front-btn', tagName: 'A', href: 'anyone_but.html' },
        expectedGame: 'anyone_but',
        expectedDays: 0,
        expectedDir: 'next',
        expectedLocale: 'es',
      },
      {
        label: 'Linem Up _p10 (DAY_OFFSET=3) -> prev (_p9, days_ago=4)',
        url: 'https://playmaker.best/games/linem_up_p10.html',
        dayOffset: 3,
        control: { id: 'nav-back-btn', tagName: 'A', href: 'linem_up_p9.html' },
        expectedGame: 'linem_up',
        expectedDays: 4,
        expectedDir: 'prev',
        expectedLocale: 'en',
      },
      {
        label: 'Linem Up _p10 (DAY_OFFSET=3) -> next (_p11, days_ago=2)',
        url: 'https://playmaker.best/games/linem_up_p10.html',
        dayOffset: 3,
        control: { id: 'nav-front-btn', tagName: 'A', href: 'linem_up_p11.html' },
        expectedGame: 'linem_up',
        expectedDays: 2,
        expectedDir: 'next',
        expectedLocale: 'en',
      },
      {
        label: 'Linem Up _p12 (DAY_OFFSET=1) -> next (today, days_ago=0)',
        url: 'https://playmaker.best/games/linem_up_p12.html',
        dayOffset: 1,
        control: { id: 'nav-front-btn', tagName: 'A', href: 'linem_up.html' },
        expectedGame: 'linem_up',
        expectedDays: 0,
        expectedDir: 'next',
        expectedLocale: 'en',
      },
    ]) {
      const { doc, fetchCalls, gtagCalls } = createRuntimeEnv({
        url: scenario.url,
        consent: 'granted',
        dayOffset: scenario.dayOffset,
      });
      assert.strictEqual(
        doc.body.hasCaptureListener('click'),
        true,
        'Delegated analytics click listener must register in capture phase'
      );

      const navEl = makeNavControl(scenario.control);
      // Click a nested child icon inside the control to verify delegation
      const childIcon = {
        tagName: 'SPAN',
        parentNode: navEl,
        parentElement: navEl,
        closest: (sel) => navEl.closest(sel),
      };
      doc.body.dispatchEvent('click', { target: childIcon });

      const wh = fetchCalls.filter((c) => c.body && c.body.eventName === 'archive_replay_click');
      const gt = gtagCalls.filter((a) => a[0] === 'event' && a[1] === 'archive_replay_click');
      if (scenario.expectedDays === 0) {
        assert.strictEqual(
          wh.length,
          0,
          `${scenario.label} returning to today (days_ago=0) must emit 0 archive_replay_click webhook events`
        );
        assert.strictEqual(
          gt.length,
          0,
          `${scenario.label} returning to today (days_ago=0) must emit 0 archive_replay_click gtag events`
        );
        continue;
      }
      assert.strictEqual(wh.length, 1, `${scenario.label} must emit exactly 1 webhook event`);
      assert.strictEqual(wh[0].body.gameId, scenario.expectedGame);
      assert.strictEqual(wh[0].body.days_ago, scenario.expectedDays);
      assert.strictEqual(wh[0].body.locale, scenario.expectedLocale);
      assert.ok(
        String(wh[0].body.extraDetails).includes('surface: header_nav'),
        `${scenario.label} must include surface: header_nav`
      );
      assert.ok(
        String(wh[0].body.extraDetails).includes(`direction: ${scenario.expectedDir}`),
        `${scenario.label} must include direction: ${scenario.expectedDir}`
      );
      assert.strictEqual(
        wh[0].opts && wh[0].opts.keepalive,
        true,
        `${scenario.label} webhook fetch must use keepalive: true`
      );

      assert.strictEqual(gt.length, 1, `${scenario.label} must bridge to gtag`);
      assert.strictEqual(gt[0][2].game_id, scenario.expectedGame);
      assert.strictEqual(gt[0][2].days_ago, scenario.expectedDays);
      assert.ok(String(gt[0][2].extra_details).includes('surface: header_nav'));
      assert.ok(String(gt[0][2].extra_details).includes(`direction: ${scenario.expectedDir}`));
    }

    // 10b. Button-based This & That (EN + ES), without href/closest fallback, and capture-before-navigation
    for (const scenario of [
      {
        label:
          'This & That EN today -> #prev-puzzle-btn (no href, no closest, Tailwind disabled:pointer-events-none)',
        url: 'https://playmaker.best/games/this_and_that.html',
        control: {
          id: 'prev-puzzle-btn',
          tagName: 'BUTTON',
          classes: ['disabled:opacity-30', 'disabled:pointer-events-none'],
          withClosest: false,
        },
        expectedDays: 1,
        expectedDir: 'prev',
        expectedLocale: 'en',
      },
      {
        label: 'This & That ES _d1 -> #next-puzzle-btn (no href, returns to today=0)',
        url: 'https://playmaker.best/es/games/this_and_that_d1.html',
        control: {
          id: 'next-puzzle-btn',
          tagName: 'BUTTON',
          classes: ['disabled:opacity-30', 'disabled:pointer-events-none'],
          withClosest: false,
        },
        expectedDays: 0,
        expectedDir: 'next',
        expectedLocale: 'es',
      },
      {
        label: 'This & That EN _d2 -> #prev-puzzle-btn with data-href=_d3',
        url: 'https://playmaker.best/games/this_and_that_d2.html',
        control: {
          id: 'prev-puzzle-btn',
          tagName: 'BUTTON',
          dataHref: 'this_and_that_d3.html',
          withClosest: true,
        },
        expectedDays: 3,
        expectedDir: 'prev',
        expectedLocale: 'en',
      },
    ]) {
      const { doc, fetchCalls } = createRuntimeEnv({
        url: scenario.url,
        consent: 'granted',
      });
      const btn = makeNavControl(scenario.control);
      const childSpan = {
        tagName: 'SPAN',
        parentNode: btn,
        parentElement: btn,
      };
      const order = [];
      const origFetchPush = fetchCalls.push.bind(fetchCalls);
      fetchCalls.push = (...args) => {
        if (args[0] && args[0].body && args[0].body.eventName === 'archive_replay_click') {
          order.push('analytics_capture');
        }
        return origFetchPush(...args);
      };

      // Simulate capture phase on document.body firing before button target click navigation
      doc.body.dispatchEvent('click', { target: childSpan });
      order.push('button_navigation');

      const wh = fetchCalls.filter((c) => c.body && c.body.eventName === 'archive_replay_click');
      if (scenario.expectedDays === 0) {
        assert.strictEqual(
          wh.length,
          0,
          `${scenario.label} returning to today (days_ago=0) must emit 0 archive_replay_click events`
        );
        continue;
      }
      assert.strictEqual(wh.length, 1, `${scenario.label} must emit 1 archive_replay_click`);
      assert.deepStrictEqual(
        order,
        ['analytics_capture', 'button_navigation'],
        `${scenario.label} must emit analytics before navigation`
      );
      assert.strictEqual(wh[0].body.gameId, 'this_and_that');
      assert.strictEqual(wh[0].body.days_ago, scenario.expectedDays);
      assert.strictEqual(wh[0].body.locale, scenario.expectedLocale);
      assert.ok(String(wh[0].body.extraDetails).includes('surface: header_nav'));
      assert.ok(String(wh[0].body.extraDetails).includes(`direction: ${scenario.expectedDir}`));
      assert.strictEqual(wh[0].opts && wh[0].opts.keepalive, true);
    }

    // 10c. Disabled / inactive controls emit zero events
    {
      const { doc, fetchCalls, gtagCalls } = createRuntimeEnv({
        url: 'https://playmaker.best/games/linem_up.html',
        consent: 'granted',
      });
      fetchCalls.length = 0;
      gtagCalls.length = 0;

      const inactiveControls = [
        makeNavControl({ id: 'prev-puzzle-btn', tagName: 'BUTTON', disabled: true }),
        makeNavControl({
          id: 'next-puzzle-btn',
          tagName: 'BUTTON',
          ariaDisabled: 'true',
        }),
        makeNavControl({
          id: 'nav-back-btn',
          tagName: 'A',
          href: 'linem_up_d1.html',
          hidden: true,
        }),
        makeNavControl({
          id: 'nav-back-btn',
          tagName: 'A',
          href: 'linem_up_d1.html',
          classes: ['hidden'],
        }),
        makeNavControl({
          id: 'nav-front-btn',
          tagName: 'A',
          href: 'linem_up.html',
          classes: ['pointer-events-none'],
        }),
        makeNavControl({
          id: 'nav-front-btn',
          tagName: 'A',
          href: null,
        }),
        makeNavControl({
          id: 'nav-front-btn',
          tagName: 'A',
          href: '',
        }),
      ];

      for (const ctrl of inactiveControls) {
        doc.body.dispatchEvent('click', { target: ctrl });
      }
      assert.strictEqual(
        fetchCalls.filter((c) => c.body && c.body.eventName === 'archive_replay_click').length,
        0,
        'Inactive or disabled header archive controls must emit 0 webhook events'
      );
      assert.strictEqual(
        gtagCalls.filter((a) => a[0] === 'event' && a[1] === 'archive_replay_click').length,
        0,
        'Inactive or disabled header archive controls must emit 0 gtag events'
      );
    }

    // 10d. Consent unset or denied blocks header archive clicks
    for (const consent of [null, 'denied']) {
      const { doc, fetchCalls, gtagCalls } = createRuntimeEnv({
        url: 'https://playmaker.best/games/this_and_that.html',
        consent,
      });
      const prevBtn = makeNavControl({ id: 'prev-puzzle-btn', tagName: 'BUTTON' });
      const backAnchor = makeNavControl({
        id: 'nav-back-btn',
        tagName: 'A',
        href: 'this_and_that_d1.html',
      });
      doc.body.dispatchEvent('click', { target: prevBtn });
      doc.body.dispatchEvent('click', { target: backAnchor });
      assert.strictEqual(
        fetchCalls.length,
        0,
        `Header archive clicks must emit 0 webhook events when consent=${consent}`
      );
      assert.strictEqual(
        gtagCalls.filter((a) => a[0] === 'event').length,
        0,
        `Header archive clicks must emit 0 GA4 events when consent=${consent}`
      );
    }

    console.log(
      '  ✓ Test 10 Passed: Header archive tracking (anchor + button + _p/_d + capture + inactive guards + keepalive + consent)'
    );
  }

  // ── Test 11: Beacon & keepalive transport for navigation events & explicit opt-in flags ─
  {
    const NAV_EVENTS = [
      'lobby_game_click',
      'next_game_cta_click',
      'all_done_hub_cta_click',
      'archive_replay_click',
      'game_suggestion_click',
      'language_switch_click',
      'content_cta_click',
      'press_kit_download',
      'outbound_social_click',
    ];

    // 11a. When navigator.sendBeacon is available and returns true:
    //      each of the 6 navigation events uses sendBeacon once, 0 fetch calls, and GA4 transport_type: 'beacon'.
    {
      const beaconCalls = [];
      const { FootyUI, fetchCalls, gtagCalls } = createRuntimeEnv({
        url: 'https://playmaker.best/games/linem_up.html',
        consent: 'granted',
        sendBeacon(targetUrl, body) {
          beaconCalls.push({
            url: targetUrl,
            rawBody: body,
            body: typeof body === 'string' ? JSON.parse(body) : null,
            thisIsNavigator: this && typeof this.userAgent === 'string',
          });
          return true;
        },
      });
      const bootPageViews = fetchCalls.filter((c) => c.body && c.body.eventName === 'page_view');
      assert.strictEqual(
        bootPageViews.length,
        1,
        'Initial page_view must dispatch via fetch (not sendBeacon)'
      );
      assert.strictEqual(beaconCalls.length, 0, 'Initial page_view must not use sendBeacon');
      fetchCalls.length = 0;
      gtagCalls.length = 0;
      beaconCalls.length = 0;

      for (const eventName of NAV_EVENTS) {
        FootyUI.trackEvent(eventName, { to_game: 'top_transfers' });
      }

      assert.strictEqual(
        beaconCalls.length,
        NAV_EVENTS.length,
        'All 6 navigation events must dispatch via navigator.sendBeacon when available'
      );
      assert.strictEqual(
        fetchCalls.length,
        0,
        'Navigation events must issue 0 fetch calls when navigator.sendBeacon returns true'
      );

      for (let i = 0; i < NAV_EVENTS.length; i++) {
        const eventName = NAV_EVENTS[i];
        const call = beaconCalls[i];
        assert.strictEqual(
          typeof call.rawBody,
          'string',
          `${eventName} sendBeacon body must be a plain UTF-8 string`
        );
        assert.strictEqual(
          call.thisIsNavigator,
          true,
          `${eventName} sendBeacon must be invoked as a method on navigator`
        );
        assert.strictEqual(call.body.eventName, eventName);
        assert.strictEqual(call.body.to_game, 'top_transfers');

        const gtagCall = gtagCalls.find((c) => c[0] === 'event' && c[1] === eventName);
        assert.ok(gtagCall, `gtag must receive ${eventName}`);
        assert.strictEqual(
          gtagCall[2].transport_type,
          'beacon',
          `${eventName} gtag call must include transport_type: 'beacon'`
        );
      }

      // Non-navigation events (game_end) must NOT use sendBeacon or set transport_type: 'beacon'
      beaconCalls.length = 0;
      fetchCalls.length = 0;
      gtagCalls.length = 0;

      // Repeat page_view on the same page is deduplicated by hasTrackedPageView
      FootyUI.trackEvent('page_view');
      FootyUI.trackGameEnd({ won: true, outcome: 'win', score: 5, maxScore: 5 });

      assert.strictEqual(
        beaconCalls.length,
        0,
        'Non-navigation events must not use navigator.sendBeacon by default'
      );
      assert.deepStrictEqual(
        fetchCalls.map((c) => c.body && c.body.eventName),
        ['game_start', 'game_end'],
        'Non-navigation events must continue dispatching via fetch while duplicate page_view is suppressed'
      );
      const gtagPageViews = gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'page_view');
      assert.strictEqual(gtagPageViews.length, 0, 'page_view must remain deduplicated on gtag');
      const gtagGameEnd = gtagCalls.find((c) => c[0] === 'event' && c[1] === 'game_end');
      assert.ok(gtagGameEnd, 'gtag must receive game_end');
      assert.strictEqual(
        gtagGameEnd[2].transport_type,
        undefined,
        'Non-navigation game_end must not set transport_type: beacon'
      );
    }

    // 11b. Fallback to fetch with keepalive: true, mode: 'cors', text/plain;charset=UTF-8
    //      when navigator.sendBeacon is absent, returns false, or throws.
    for (const mode of ['absent', 'returns_false', 'throws']) {
      let beaconAttempts = 0;
      const sendBeacon =
        mode === 'absent'
          ? undefined
          : mode === 'returns_false'
            ? () => {
                beaconAttempts++;
                return false;
              }
            : () => {
                beaconAttempts++;
                throw new Error('Beacon queue full');
              };

      const { FootyUI, fetchCalls, gtagCalls } = createRuntimeEnv({
        url: 'https://playmaker.best/games/linem_up.html',
        consent: 'granted',
        sendBeacon,
      });
      fetchCalls.length = 0;
      gtagCalls.length = 0;

      for (const eventName of NAV_EVENTS) {
        FootyUI.trackEvent(eventName, { to_game: 'club_connect' });
      }

      assert.strictEqual(
        beaconAttempts,
        mode === 'absent' ? 0 : NAV_EVENTS.length,
        `Expected ${mode === 'absent' ? 0 : NAV_EVENTS.length} beacon attempts in mode=${mode}`
      );
      assert.strictEqual(
        fetchCalls.length,
        NAV_EVENTS.length,
        `All 6 navigation events must fall back to fetch when sendBeacon is ${mode}`
      );
      for (let i = 0; i < NAV_EVENTS.length; i++) {
        const eventName = NAV_EVENTS[i];
        const fc = fetchCalls[i];
        assert.strictEqual(fc.body.eventName, eventName);
        assert.strictEqual(fc.opts.method, 'POST');
        assert.strictEqual(fc.opts.mode, 'cors');
        assert.strictEqual(fc.opts.keepalive, true);
        assert.strictEqual(fc.opts.headers['Content-Type'], 'text/plain;charset=UTF-8');

        const gtagCall = gtagCalls.find((c) => c[0] === 'event' && c[1] === eventName);
        assert.ok(gtagCall, `gtag must receive ${eventName} in mode=${mode}`);
        assert.strictEqual(gtagCall[2].transport_type, 'beacon');
      }
    }

    // 11c. Explicit params.useBeacon and params.keepalive opt-in flags on non-navigation events
    {
      const beaconCalls = [];
      const { FootyUI, fetchCalls, gtagCalls } = createRuntimeEnv({
        url: 'https://playmaker.best/games/linem_up.html',
        consent: 'granted',
        sendBeacon: (targetUrl, body) => {
          beaconCalls.push({ url: targetUrl, body: JSON.parse(body) });
          return true;
        },
      });
      fetchCalls.length = 0;
      gtagCalls.length = 0;
      beaconCalls.length = 0;

      FootyUI.trackEvent('custom_outbound_click', { useBeacon: true, method: 'card' });
      FootyUI.trackEvent('custom_nav_click', { keepalive: true, method: 'link' });

      assert.strictEqual(
        beaconCalls.length,
        2,
        'Explicit opt-in flags must dispatch via sendBeacon'
      );
      assert.strictEqual(fetchCalls.length, 0, 'Explicit opt-in flags must issue 0 fetch calls');
      assert.strictEqual(
        beaconCalls[0].body.useBeacon,
        undefined,
        'useBeacon must not leak into payload'
      );
      assert.strictEqual(
        beaconCalls[1].body.keepalive,
        undefined,
        'keepalive must not leak into payload'
      );

      const g1 = gtagCalls.find((c) => c[0] === 'event' && c[1] === 'custom_outbound_click');
      const g2 = gtagCalls.find((c) => c[0] === 'event' && c[1] === 'custom_nav_click');
      assert.strictEqual(g1[2].transport_type, 'beacon');
      assert.strictEqual(g2[2].transport_type, 'beacon');
    }

    console.log(
      '  ✓ Test 11 Passed: Navigation events & opt-in flags use navigator.sendBeacon, keepalive fetch fallback, and GA4 transport_type: beacon'
    );
  }

  // ── Test 12: Gameplay telemetry forwarding (game_end lives, duplicate, hint, step/target, VAR refund) ──
  {
    // 12a. FootyModal.show forwards remaining lives (positive, zero, and undefined for non-lives games)
    {
      const env = createRuntimeEnv({
        url: 'https://playmaker.best/games/passport_fc.html',
        consent: 'granted',
      });
      env.fetchCalls.length = 0;
      env.gtagCalls.length = 0;

      const modal = new env.FootyUI.FootyModal('end-game-modal');
      modal.show({ won: true, score: 5, maxScore: 5, lives: 3 });

      const webhookEnd = env.fetchCalls.find((c) => c.body && c.body.eventName === 'game_end');
      const gtagEnd = env.gtagCalls.find((a) => a[0] === 'event' && a[1] === 'game_end');
      assert.ok(webhookEnd, 'webhook must receive game_end');
      assert.ok(gtagEnd, 'gtag must receive game_end');
      assert.strictEqual(webhookEnd.body.lives, 3, 'game_end webhook must forward lives=3');
      assert.strictEqual(gtagEnd[2].lives, 3, 'game_end gtagParams must forward lives=3');

      // Zero remaining lives must be preserved as 0
      env.fetchCalls.length = 0;
      env.gtagCalls.length = 0;
      modal.resetTracking();
      modal.show({ won: false, score: 2, maxScore: 5, lives: 0 });
      const webhookZero = env.fetchCalls.find((c) => c.body && c.body.eventName === 'game_end');
      const gtagZero = env.gtagCalls.find((a) => a[0] === 'event' && a[1] === 'game_end');
      assert.strictEqual(webhookZero.body.lives, 0, 'game_end webhook must preserve lives=0');
      assert.strictEqual(gtagZero[2].lives, 0, 'game_end gtagParams must preserve lives=0');

      // Omitted lives (non-lives games) must stay undefined rather than coercing to 0
      env.fetchCalls.length = 0;
      env.gtagCalls.length = 0;
      modal.resetTracking();
      modal.show({ won: true, score: 5, maxScore: 5 });
      const webhookOmitted = env.fetchCalls.find((c) => c.body && c.body.eventName === 'game_end');
      const gtagOmitted = env.gtagCalls.find((a) => a[0] === 'event' && a[1] === 'game_end');
      assert.strictEqual(
        webhookOmitted.body.lives,
        undefined,
        'game_end webhook must keep omitted lives undefined'
      );
      assert.strictEqual(
        gtagOmitted[2].lives,
        undefined,
        'game_end gtagParams must keep omitted lives undefined'
      );
    }

    // 12b. FootyUI.trackGuess forwards isDuplicate, step, and target to webhook, extraDetails, and GA4
    {
      const env = createRuntimeEnv({
        url: 'https://playmaker.best/games/teammates.html',
        consent: 'granted',
      });
      env.fetchCalls.length = 0;
      env.gtagCalls.length = 0;

      env.FootyUI.trackGuess({
        guess: 'Lionel Messi',
        isCorrect: false,
        isDuplicate: true,
        step: 2,
        target: 'Sergio Busquets',
      });

      const webhookGuess = env.fetchCalls.find((c) => c.body && c.body.eventName === 'guess');
      const gtagGuess = env.gtagCalls.find((a) => a[0] === 'event' && a[1] === 'guess');
      assert.ok(webhookGuess, 'webhook must receive guess');
      assert.ok(gtagGuess, 'gtag must receive guess');
      assert.strictEqual(
        webhookGuess.body.isDuplicate,
        true,
        'guess webhook must forward isDuplicate=true'
      );
      assert.strictEqual(webhookGuess.body.step, 2, 'guess webhook must forward step=2');
      assert.strictEqual(
        webhookGuess.body.target,
        'Sergio Busquets',
        'guess webhook must forward target'
      );
      assert.ok(
        webhookGuess.body.extraDetails.includes('duplicate: true'),
        'guess webhook extraDetails must include duplicate: true'
      );
      assert.strictEqual(
        gtagGuess[2].is_duplicate,
        true,
        'guess gtagParams must forward is_duplicate=true'
      );
      assert.strictEqual(gtagGuess[2].step, 2, 'guess gtagParams must forward step=2');
      assert.strictEqual(
        gtagGuess[2].target,
        'Sergio Busquets',
        'guess gtagParams must forward target'
      );

      // Non-duplicate guess with explicit isDuplicate: false must not append duplicate: true
      env.fetchCalls.length = 0;
      env.gtagCalls.length = 0;
      env.FootyUI.trackGuess({
        guess: 'Xavi',
        isCorrect: true,
        isDuplicate: false,
        step: 3,
        target: 'Andres Iniesta',
      });
      const nonDupWebhook = env.fetchCalls.find((c) => c.body && c.body.eventName === 'guess');
      const nonDupGtag = env.gtagCalls.find((a) => a[0] === 'event' && a[1] === 'guess');
      assert.strictEqual(nonDupWebhook.body.isDuplicate, false);
      assert.strictEqual(nonDupGtag[2].is_duplicate, false);
      assert.ok(
        !nonDupWebhook.body.extraDetails.includes('duplicate:'),
        'isDuplicate=false must not append duplicate token to extraDetails'
      );
    }

    // 12c. FootyUI.trackHint forwards hintType, hintText, step, and target to webhook, extraDetails, and GA4
    {
      const env = createRuntimeEnv({
        url: 'https://playmaker.best/games/this_and_that.html',
        consent: 'granted',
      });
      env.fetchCalls.length = 0;
      env.gtagCalls.length = 0;

      env.FootyUI.trackHint({
        step: 1,
        target: 'Pedri',
        hintType: 'card_hint',
        hintText: 'Pedri',
      });

      const webhookHint = env.fetchCalls.find((c) => c.body && c.body.eventName === 'hint');
      const gtagHint = env.gtagCalls.find((a) => a[0] === 'event' && a[1] === 'hint');
      assert.ok(webhookHint, 'webhook must receive hint');
      assert.ok(gtagHint, 'gtag must receive hint');
      assert.strictEqual(webhookHint.body.hintType, 'card_hint');
      assert.strictEqual(webhookHint.body.hintText, 'Pedri');
      assert.strictEqual(webhookHint.body.step, 1);
      assert.strictEqual(webhookHint.body.target, 'Pedri');
      assert.ok(webhookHint.body.extraDetails.includes('hintType: card_hint'));
      assert.ok(webhookHint.body.extraDetails.includes('hintText: Pedri'));
      assert.strictEqual(gtagHint[2].hint_type, 'card_hint');
      assert.strictEqual(gtagHint[2].hint_text, 'Pedri');
      assert.strictEqual(gtagHint[2].step, 1);
      assert.strictEqual(gtagHint[2].target, 'Pedri');

      // Already-present tokens in extraDetails must not be duplicated
      env.fetchCalls.length = 0;
      env.FootyUI.trackHint({
        step: 2,
        target: 'Gavi',
        hintType: 'manual_reveal',
        hintText: 'Gavi',
        extraDetails: 'hintType: manual_reveal | hintText: Gavi',
      });
      const dedupHint = env.fetchCalls.find((c) => c.body && c.body.eventName === 'hint');
      assert.strictEqual(
        dedupHint.body.extraDetails.split('hintType:').length - 1,
        1,
        'hintType token must not be duplicated in extraDetails'
      );
      assert.strictEqual(
        dedupHint.body.extraDetails.split('hintText:').length - 1,
        1,
        'hintText token must not be duplicated in extraDetails'
      );
    }

    // 12d. FootyLives.add(1, 'var') logs reason: var
    {
      const env = createRuntimeEnv({
        url: 'https://playmaker.best/games/passport_fc.html',
        consent: 'granted',
      });
      env.fetchCalls.length = 0;
      env.gtagCalls.length = 0;

      const livesCtrl = new env.FootyUI.FootyLives({ initial: 2 });
      livesCtrl.add(1, 'var');

      const webhookLife = env.fetchCalls.find((c) => c.body && c.body.eventName === 'extra_life');
      assert.ok(webhookLife, 'webhook must receive extra_life');
      assert.strictEqual(webhookLife.body.lives, 3);
      assert.ok(
        webhookLife.body.extraDetails.includes('reason: var'),
        'VAR life refund must log reason: var'
      );
      assert.ok(
        !webhookLife.body.extraDetails.includes('reason: bonus'),
        'VAR life refund must not log reason: bonus'
      );
    }

    console.log(
      '  ✓ Test 12 Passed: Gameplay telemetry forwards game_end lives, duplicate/hint/step/target fields, extraDetails tokens, and VAR refund reason'
    );
  }

  // ── Test 13: #c= challenge hash attribution fallback when UTMs are stripped ─
  {
    const seed = createRuntimeEnv({ consent: 'granted' });
    const validC = seed.FootyUI.encodeChallengePayload({
      score: 8,
      maxScore: 10,
      lives: 3,
      outcome: 'partial',
      name: 'Carlos',
    });

    // 13a. Stripped UTMs + valid #c= -> falls back to urlSource='challenge_link', utmMedium='social_share' (no PII)
    const strippedEnv = createRuntimeEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html#c=${validC}`,
      consent: 'granted',
    });
    assert.strictEqual(
      strippedEnv.FootyUI.getUrlSource(),
      'challenge_link',
      'Stripped UTMs with valid #c= must attribute to challenge_link'
    );
    const pv = strippedEnv.fetchCalls.find((c) => c.body && c.body.eventName === 'page_view');
    assert.ok(pv, 'page_view should be sent');
    assert.strictEqual(pv.body.urlSource, 'challenge_link');
    assert.strictEqual(pv.body.utmMedium, 'social_share');
    assert.ok(
      !JSON.stringify(pv.body.urlSource).includes('Carlos') && !pv.body.urlSource.includes(validC),
      'Attribution fallback must never include challenger name or raw #c= payload'
    );

    // 13b. Explicit UTMs take precedence over #c=
    const explicitUtmEnv = createRuntimeEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?utm_source=whatsapp&utm_medium=social_share&utm_campaign=top_transfers#c=${validC}`,
      consent: 'granted',
    });
    assert.strictEqual(
      explicitUtmEnv.FootyUI.getUrlSource(),
      'whatsapp',
      'Explicit utm_source must take precedence over #c= fallback'
    );

    // 13c. Malformed #c= does not trigger challenge_link fallback
    const badHashEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html#c=<script>alert(1)</script>',
      consent: 'granted',
    });
    assert.strictEqual(
      badHashEnv.FootyUI.getUrlSource(),
      '',
      'Malformed #c= must not trigger challenge_link attribution fallback'
    );

    // 13d. Denied consent returns empty attribution even when #c= is present
    const deniedEnv = createRuntimeEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html#c=${validC}`,
      consent: 'denied',
    });
    assert.strictEqual(
      deniedEnv.FootyUI.getUrlSource(),
      '',
      'Denied consent must return empty attribution for #c='
    );

    // 13e. Query-string ?c= fallback matches #c= when UTMs and referrer are absent
    const queryChallengeEnv = createRuntimeEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?c=${validC}`,
      consent: 'granted',
    });
    assert.strictEqual(
      queryChallengeEnv.FootyUI.getUrlSource(),
      'challenge_link',
      'Stripped UTMs with valid ?c= must attribute to challenge_link'
    );
    const queryPv = queryChallengeEnv.fetchCalls.find(
      (c) => c.body && c.body.eventName === 'page_view'
    );
    assert.ok(queryPv, 'page_view should be sent for ?c= challenge link');
    assert.strictEqual(queryPv.body.urlSource, 'challenge_link');
    assert.strictEqual(queryPv.body.utmMedium, 'social_share');

    // 13f. Explicit UTMs take precedence over ?c=, malformed ?c= does not match, denied consent stays empty
    const explicitQueryUtmEnv = createRuntimeEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?c=${validC}&utm_source=whatsapp&utm_medium=social_share`,
      consent: 'granted',
    });
    assert.strictEqual(
      explicitQueryUtmEnv.FootyUI.getUrlSource(),
      'whatsapp',
      'Explicit utm_source must take precedence over ?c= fallback'
    );
    const badQueryEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html?c=<script>alert(1)</script>',
      consent: 'granted',
    });
    assert.strictEqual(
      badQueryEnv.FootyUI.getUrlSource(),
      '',
      'Malformed ?c= must not trigger challenge_link attribution fallback'
    );
    const deniedQueryEnv = createRuntimeEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?c=${validC}`,
      consent: 'denied',
    });
    assert.strictEqual(
      deniedQueryEnv.FootyUI.getUrlSource(),
      '',
      'Denied consent must return empty attribution for ?c='
    );

    console.log(
      '  ✓ Test 13 Passed: #c= and ?c= attribution fallbacks work when UTMs are stripped while explicit UTMs and denied consent remain respected'
    );
  }

  // ── Test 14: League Mode league_id attribution across all 14 EN/ES hubs, game routes, GA4, webhook, and delegated hub clicks ──
  {
    const hubCases = [
      ['/leagues/premier-league/', 'premier-league', 'en'],
      ['/leagues/la-liga/', 'la-liga', 'en'],
      ['/leagues/champions-league/', 'champions-league', 'en'],
      ['/leagues/serie-a/', 'serie-a', 'en'],
      ['/leagues/bundesliga/', 'bundesliga', 'en'],
      ['/leagues/ligue-1/', 'ligue-1', 'en'],
      ['/leagues/world-cup/', 'world-cup', 'en'],
      ['/es/ligas/premier-league/', 'premier-league', 'es'],
      ['/es/ligas/la-liga/', 'la-liga', 'es'],
      ['/es/ligas/champions-league/', 'champions-league', 'es'],
      ['/es/ligas/serie-a/', 'serie-a', 'es'],
      ['/es/ligas/bundesliga/', 'bundesliga', 'es'],
      ['/es/ligas/ligue-1/', 'ligue-1', 'es'],
      ['/es/ligas/mundial/', 'world-cup', 'es'],
    ];
    for (const [hubPath, expectedLeague, expectedLocale] of hubCases) {
      const env = createRuntimeEnv({
        url: `https://playmaker.best${hubPath}`,
        consent: 'granted',
      });
      const meta = env.FootyUI.getActiveGameMetadata();
      assert.strictEqual(meta.gameId, 'leagues', `Hub ${hubPath} must keep gameId='leagues'`);
      assert.strictEqual(meta.locale, expectedLocale);
      assert.strictEqual(
        meta.league_id,
        expectedLeague,
        `Hub ${hubPath} must resolve league_id='${expectedLeague}'`
      );
      const pv = env.fetchCalls.find((c) => c.body && c.body.eventName === 'page_view');
      assert.ok(pv, `Hub ${hubPath} must emit page_view`);
      assert.strictEqual(pv.body.league_id, expectedLeague);
    }

    // Delegated click on a league hub game link emits league_hub_game_click with useBeacon & league_id
    {
      const beaconCalls = [];
      const env = createRuntimeEnv({
        url: 'https://playmaker.best/es/ligas/mundial/',
        consent: 'granted',
        sendBeacon: (u, b) => {
          beaconCalls.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      env.gtagCalls.length = 0;

      const anchor = {
        tagName: 'A',
        getAttribute: (k) =>
          k === 'href' ? '/es/games/top_transfers.html?league=world-cup' : null,
        closest(sel) {
          if (sel === 'a[href]') return this;
          return null;
        },
      };
      env.doc.body.dispatchEvent('click', { target: anchor });

      assert.strictEqual(beaconCalls.length, 1, 'League hub game click must send via sendBeacon');
      assert.strictEqual(beaconCalls[0].body.eventName, 'league_hub_game_click');
      assert.strictEqual(beaconCalls[0].body.from_game, 'leagues');
      assert.strictEqual(beaconCalls[0].body.to_game, 'top_transfers');
      assert.strictEqual(beaconCalls[0].body.league_id, 'world-cup');

      const gtagClick = env.gtagCalls.find(
        (c) => c[0] === 'event' && c[1] === 'league_hub_game_click'
      );
      assert.ok(gtagClick, 'GA4 must receive league_hub_game_click');
      assert.strictEqual(gtagClick[2].league_id, 'world-cup');
      assert.strictEqual(gtagClick[2].to_game, 'top_transfers');
      assert.strictEqual(gtagClick[2].transport_type, 'beacon');
    }

    // Delegated click on non-league daily game CTAs on league hubs emits content_cta_click via sendBeacon with active league_id
    for (const [hubUrl, href, expectedLeague, expectedGame] of [
      [
        'https://playmaker.best/leagues/premier-league/',
        '/games/linem_up.html',
        'premier-league',
        'linem_up',
      ],
      [
        'https://playmaker.best/leagues/la-liga/',
        '/games/more_or_less.html',
        'la-liga',
        'more_or_less',
      ],
      [
        'https://playmaker.best/es/ligas/mundial/',
        '/es/games/linem_up.html',
        'world-cup',
        'linem_up',
      ],
    ]) {
      const beaconCalls = [];
      const env = createRuntimeEnv({
        url: hubUrl,
        consent: 'granted',
        sendBeacon: (u, b) => {
          beaconCalls.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      env.gtagCalls.length = 0;

      const anchor = {
        tagName: 'A',
        href,
        getAttribute: (k) => (k === 'href' ? href : null),
        closest(sel) {
          if (sel === 'a[href]') return this;
          return null;
        },
      };
      env.doc.body.dispatchEvent('click', { target: anchor });

      assert.strictEqual(
        beaconCalls.length,
        1,
        `Non-league CTA ${href} on ${hubUrl} must dispatch via sendBeacon`
      );
      assert.strictEqual(beaconCalls[0].body.eventName, 'content_cta_click');
      assert.strictEqual(beaconCalls[0].body.from_game, 'leagues');
      assert.strictEqual(beaconCalls[0].body.to_game, expectedGame);
      assert.strictEqual(beaconCalls[0].body.target, expectedGame);
      assert.strictEqual(beaconCalls[0].body.league_id, expectedLeague);
      assert.ok(beaconCalls[0].body.extraDetails.includes('surface: leagues_cta'));

      const gtagCta = env.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'content_cta_click');
      assert.ok(gtagCta, `GA4 must receive content_cta_click for ${href} on ${hubUrl}`);
      assert.strictEqual(gtagCta[2].from_game, 'leagues');
      assert.strictEqual(gtagCta[2].to_game, expectedGame);
      assert.strictEqual(gtagCta[2].league_id, expectedLeague);
      assert.strictEqual(gtagCta[2].transport_type, 'beacon');
    }

    // Game page with ?league= attaches league_id to webhook payload and gtagParams
    {
      const env = createRuntimeEnv({
        url: 'https://playmaker.best/games/top_scorers.html?league=premier-league',
        consent: 'granted',
      });
      env.fetchCalls.length = 0;
      env.gtagCalls.length = 0;
      env.FootyUI.trackGuess({ guess: 'Alan Shearer', isCorrect: true });

      const webhookGuess = env.fetchCalls.find((c) => c.body && c.body.eventName === 'guess');
      assert.ok(webhookGuess, 'Webhook must receive guess event');
      assert.strictEqual(webhookGuess.body.league_id, 'premier-league');
      const gtagGuess = env.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'guess');
      assert.ok(gtagGuess, 'GA4 must receive guess event');
      assert.strictEqual(gtagGuess[2].league_id, 'premier-league');
    }

    console.log(
      '  ✓ Test 14 Passed: League Mode league_id attribution across all 14 EN/ES hubs, game events, GA4, webhook, and delegated hub game clicks'
    );
  }

  // ── Test 15: Delegated CTA clicks (guides, trivia, marketing), press-kit downloads, outbound social clicks, and guide slug attribution ─
  {
    const makeAnchor = (href, attrs = {}) => ({
      tagName: 'A',
      href,
      getAttribute: (k) => (k === 'href' ? href : k in attrs ? attrs[k] : null),
      hasAttribute: (k) => k === 'href' || k in attrs,
      closest(sel) {
        if (sel === 'a[href]') return this;
        return null;
      },
    });

    // 15a. Guide, trivia, and marketing game CTAs emit content_cta_click via sendBeacon with guide slug on guide routes
    for (const tc of [
      {
        url: 'https://playmaker.best/guides/top-transfers-strategy/',
        href: '/games/top_transfers.html',
        fromGame: 'guides',
        toGame: 'top_transfers',
        expectedGuideSlug: 'top-transfers-strategy',
      },
      {
        url: 'https://playmaker.best/es/guias/estrategia-top-fichajes/index.html',
        href: '/es/games/top_transfers.html',
        fromGame: 'guides',
        toGame: 'top_transfers',
        expectedGuideSlug: 'estrategia-top-fichajes',
      },
      {
        url: 'https://playmaker.best/trivia/',
        href: '/games/club_connect.html',
        fromGame: 'trivia',
        toGame: 'club_connect',
        expectedGuideSlug: '',
      },
      {
        url: 'https://playmaker.best/es/trivia/',
        href: '/es/games/passport_fc.html',
        fromGame: 'trivia',
        toGame: 'passport_fc',
        expectedGuideSlug: '',
      },
      {
        url: 'https://playmaker.best/marketing.html',
        href: 'games/linem_up.html',
        fromGame: 'marketing',
        toGame: 'linem_up',
        expectedGuideSlug: '',
      },
      {
        url: 'https://playmaker.best/es/marketing.html',
        href: 'games/more_or_less.html',
        fromGame: 'marketing',
        toGame: 'more_or_less',
        expectedGuideSlug: '',
      },
    ]) {
      const beaconCalls = [];
      const env = createRuntimeEnv({
        url: tc.url,
        consent: 'granted',
        sendBeacon: (u, b) => {
          beaconCalls.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      const pv = env.fetchCalls.find((c) => c.body && c.body.eventName === 'page_view');
      assert.strictEqual(pv.body.gameId, tc.fromGame);
      if (tc.expectedGuideSlug) {
        assert.ok(
          pv.body.extraDetails.includes(`guide: ${tc.expectedGuideSlug}`),
          `Guide page_view on ${tc.url} must include guide: ${tc.expectedGuideSlug}`
        );
      }

      env.gtagCalls.length = 0;
      env.doc.body.dispatchEvent('click', { target: makeAnchor(tc.href) });

      assert.strictEqual(beaconCalls.length, 1, `CTA on ${tc.url} must dispatch via sendBeacon`);
      assert.strictEqual(beaconCalls[0].body.eventName, 'content_cta_click');
      assert.strictEqual(beaconCalls[0].body.from_game, tc.fromGame);
      assert.strictEqual(beaconCalls[0].body.to_game, tc.toGame);
      assert.strictEqual(beaconCalls[0].body.target, tc.toGame);
      assert.ok(beaconCalls[0].body.extraDetails.includes(`surface: ${tc.fromGame}_cta`));
      if (tc.expectedGuideSlug) {
        assert.ok(
          beaconCalls[0].body.extraDetails.includes(`guide: ${tc.expectedGuideSlug}`),
          `CTA on ${tc.url} must include guide: ${tc.expectedGuideSlug}`
        );
      }

      const gtagCta = env.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'content_cta_click');
      assert.ok(gtagCta, `GA4 must receive content_cta_click for ${tc.url}`);
      assert.strictEqual(gtagCta[2].to_game, tc.toGame);
      assert.strictEqual(gtagCta[2].transport_type, 'beacon');
    }

    // 15a2. All 12 daily game CTAs on /answers/ and /es/respuestas/ emit content_cta_click via sendBeacon while _d1 links keep archive_replay_click
    const all12Games = [
      'anyone_but',
      'club_connect',
      'linem_up',
      'more_or_less',
      'passport_fc',
      'played_with',
      'player_chain',
      'teammates',
      'this_and_that',
      'top_scorers',
      'top_transfers',
      'transfer_destination',
    ];
    for (const [hubUrl, gamePrefix] of [
      ['https://playmaker.best/answers/', '/games/'],
      ['https://playmaker.best/es/respuestas/', '/es/games/'],
    ]) {
      const beaconCalls = [];
      const env = createRuntimeEnv({
        url: hubUrl,
        consent: 'granted',
        sendBeacon: (u, b) => {
          beaconCalls.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      for (const gameId of all12Games) {
        beaconCalls.length = 0;
        env.gtagCalls.length = 0;
        env.doc.body.dispatchEvent('click', { target: makeAnchor(`${gamePrefix}${gameId}.html`) });

        assert.strictEqual(
          beaconCalls.length,
          1,
          `Daily CTA ${gameId} on ${hubUrl} must dispatch via sendBeacon`
        );
        assert.strictEqual(beaconCalls[0].body.eventName, 'content_cta_click');
        assert.strictEqual(beaconCalls[0].body.from_game, 'answers');
        assert.strictEqual(beaconCalls[0].body.to_game, gameId);
        assert.strictEqual(beaconCalls[0].body.target, gameId);
        assert.ok(beaconCalls[0].body.extraDetails.includes('surface: answers_cta'));

        const gtagCta = env.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'content_cta_click');
        assert.ok(gtagCta, `GA4 must receive content_cta_click for ${gameId} on ${hubUrl}`);
        assert.strictEqual(gtagCta[2].from_game, 'answers');
        assert.strictEqual(gtagCta[2].to_game, gameId);
        assert.strictEqual(gtagCta[2].transport_type, 'beacon');
      }

      // _d1 archive link still emits archive_replay_click
      beaconCalls.length = 0;
      env.gtagCalls.length = 0;
      env.doc.body.dispatchEvent('click', { target: makeAnchor(`${gamePrefix}linem_up_d1.html`) });
      assert.strictEqual(beaconCalls.length, 1);
      assert.strictEqual(beaconCalls[0].body.eventName, 'archive_replay_click');
      assert.strictEqual(beaconCalls[0].body.gameId, 'linem_up');
      assert.strictEqual(beaconCalls[0].body.days_ago, 1);
    }

    // 15b. Press-kit download links on EN and ES marketing pages emit press_kit_download with asset filename
    for (const [pageUrl, href, expectedAsset] of [
      [
        'https://playmaker.best/marketing.html',
        'assets/marketing/banner_ad_16_9.webp',
        'banner_ad_16_9.webp',
      ],
      ['https://playmaker.best/es/marketing.html', '../assets/logo.png', 'logo.png'],
    ]) {
      const beaconCalls = [];
      const env = createRuntimeEnv({
        url: pageUrl,
        consent: 'granted',
        sendBeacon: (u, b) => {
          beaconCalls.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      env.gtagCalls.length = 0;
      env.doc.body.dispatchEvent('click', { target: makeAnchor(href, { download: '' }) });

      assert.strictEqual(beaconCalls.length, 1, `Download on ${pageUrl} must send via sendBeacon`);
      assert.strictEqual(beaconCalls[0].body.eventName, 'press_kit_download');
      assert.strictEqual(beaconCalls[0].body.from_game, 'marketing');
      assert.strictEqual(beaconCalls[0].body.target, expectedAsset);
      assert.strictEqual(beaconCalls[0].body.method, 'download');
      assert.ok(beaconCalls[0].body.extraDetails.includes(`asset: ${expectedAsset}`));

      const gtagDl = env.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'press_kit_download');
      assert.ok(gtagDl, 'GA4 must receive press_kit_download');
      assert.strictEqual(gtagDl[2].target, expectedAsset);
      assert.strictEqual(gtagDl[2].transport_type, 'beacon');
    }

    // 15b-2. Press kit mailto:press@playmaker.best clicks (granted & denied consent)
    for (const pageUrl of [
      'https://playmaker.best/marketing.html',
      'https://playmaker.best/es/marketing.html',
    ]) {
      const beaconCalls = [];
      const env = createRuntimeEnv({
        url: pageUrl,
        consent: 'granted',
        sendBeacon: (u, b) => {
          beaconCalls.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      env.gtagCalls.length = 0;
      env.doc.body.dispatchEvent('click', {
        target: makeAnchor('mailto:press@playmaker.best'),
      });

      assert.strictEqual(
        beaconCalls.length,
        1,
        `Press email mailto on ${pageUrl} must send via sendBeacon`
      );
      assert.strictEqual(beaconCalls[0].body.eventName, 'press_contact_click');
      assert.strictEqual(beaconCalls[0].body.from_game, 'marketing');
      assert.strictEqual(beaconCalls[0].body.target, 'press_email');
      assert.strictEqual(beaconCalls[0].body.method, 'mailto');
      assert.ok(
        !JSON.stringify(beaconCalls[0].body).includes('press@playmaker.best'),
        'press_contact_click payload must stay PII-free (no raw email address)'
      );

      const gtagMail = env.gtagCalls.find(
        (c) => c[0] === 'event' && c[1] === 'press_contact_click'
      );
      assert.ok(gtagMail, 'GA4 must receive press_contact_click');
      assert.strictEqual(gtagMail[2].target, 'press_email');
      assert.strictEqual(gtagMail[2].method, 'mailto');
      assert.strictEqual(gtagMail[2].transport_type, 'beacon');

      const deniedBeacons = [];
      const deniedEnv = createRuntimeEnv({
        url: pageUrl,
        consent: 'denied',
        sendBeacon: (u, b) => {
          deniedBeacons.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      deniedEnv.gtagCalls.length = 0;
      deniedEnv.doc.body.dispatchEvent('click', {
        target: makeAnchor('mailto:press@playmaker.best'),
      });
      assert.strictEqual(
        deniedBeacons.length,
        0,
        `Press email mailto on ${pageUrl} must not emit when consent denied`
      );
      assert.strictEqual(
        deniedEnv.gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'press_contact_click')
          .length,
        0
      );
    }

    // 15c. Outbound Instagram, TikTok, and YouTube clicks across lobbies, guides, and hubs
    for (const [pageUrl, socialHref, expectedPlatform, expectedSurface] of [
      [
        'https://playmaker.best/',
        'https://www.instagram.com/playmaker.best1',
        'instagram',
        'lobby',
      ],
      ['https://playmaker.best/es/', 'https://www.tiktok.com/@playmaker.best', 'tiktok', 'lobby'],
      [
        'https://playmaker.best/guides/index.html',
        'https://www.youtube.com/@best.playmaker',
        'youtube',
        'guides',
      ],
      ['https://playmaker.best/trivia/', 'https://youtu.be/abc123', 'youtube', 'trivia'],
    ]) {
      const beaconCalls = [];
      const env = createRuntimeEnv({
        url: pageUrl,
        consent: 'granted',
        sendBeacon: (u, b) => {
          beaconCalls.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      env.gtagCalls.length = 0;
      env.doc.body.dispatchEvent('click', { target: makeAnchor(socialHref) });

      assert.strictEqual(
        beaconCalls.length,
        1,
        `Social link ${socialHref} must send via sendBeacon`
      );
      assert.strictEqual(beaconCalls[0].body.eventName, 'outbound_social_click');
      assert.strictEqual(beaconCalls[0].body.from_game, expectedSurface);
      assert.strictEqual(beaconCalls[0].body.target, expectedPlatform);
      assert.strictEqual(beaconCalls[0].body.method, 'outbound_social');
      assert.ok(beaconCalls[0].body.extraDetails.includes(`platform: ${expectedPlatform}`));

      const gtagSoc = env.gtagCalls.find(
        (c) => c[0] === 'event' && c[1] === 'outbound_social_click'
      );
      assert.ok(gtagSoc, 'GA4 must receive outbound_social_click');
      assert.strictEqual(gtagSoc[2].target, expectedPlatform);
      assert.strictEqual(gtagSoc[2].transport_type, 'beacon');
    }

    // Spoofed/non-social hosts must NOT emit outbound_social_click
    {
      const beaconCalls = [];
      const env = createRuntimeEnv({
        url: 'https://playmaker.best/',
        consent: 'granted',
        sendBeacon: (u, b) => {
          beaconCalls.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      env.doc.body.dispatchEvent('click', { target: makeAnchor('https://evilinstagram.com/foo') });
      env.doc.body.dispatchEvent('click', {
        target: makeAnchor('https://tiktok.com.evil.org/bar'),
      });
      assert.strictEqual(beaconCalls.length, 0, 'Spoofed social domains must emit 0 events');
    }

    // 15d. marketing.html and es/marketing.html wrap their language link inside id="lang-switcher" and emit language_switch_click
    for (const [relFile, pageUrl, linkHref, expectedFrom, expectedTo] of [
      ['marketing.html', 'https://playmaker.best/marketing.html', 'es/marketing.html', 'en', 'es'],
      [
        'es/marketing.html',
        'https://playmaker.best/es/marketing.html',
        '../marketing.html',
        'es',
        'en',
      ],
    ]) {
      const html = fs.readFileSync(path.join(REPO_ROOT, relFile), 'utf8');
      assert.ok(
        /id="lang-switcher"[^>]*data-preserve="1"/.test(html),
        `${relFile} must wrap language link inside id="lang-switcher" data-preserve="1"`
      );

      const beaconCalls = [];
      const env = createRuntimeEnv({
        url: pageUrl,
        consent: 'granted',
        sendBeacon: (u, b) => {
          beaconCalls.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      const langAnchor = {
        tagName: 'A',
        href: linkHref,
        textContent: expectedTo === 'es' ? 'Español' : 'English',
        getAttribute: (k) => (k === 'href' ? linkHref : null),
        closest(sel) {
          if (sel === '#lang-switcher a') return this;
          return null;
        },
      };
      env.doc.body.dispatchEvent('click', { target: langAnchor });
      assert.strictEqual(
        beaconCalls.length,
        1,
        `${relFile} language click must dispatch via sendBeacon`
      );
      assert.strictEqual(beaconCalls[0].body.eventName, 'language_switch_click');
      assert.strictEqual(beaconCalls[0].body.gameId, 'marketing');
      assert.strictEqual(beaconCalls[0].body.source_locale, expectedFrom);
      assert.strictEqual(beaconCalls[0].body.target_locale, expectedTo);
    }

    console.log(
      '  ✓ Test 15 Passed: Delegated CTA clicks, press-kit downloads, outbound social clicks, guide slug attribution, and marketing lang-switcher tracking'
    );
  }

  // ── Test 16: Full UTM persistence (utm_content & utm_term), source-change clearing, consent denial, and GA4 forwarding ─
  {
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/games/top_transfers.html?utm_source=tiktok&utm_medium=short&utm_campaign=daily_hook&utm_content=Clip_07&utm_term=Transfer_Quiz',
      consent: 'granted',
    });

    const pv = env.fetchCalls.find((c) => c.body && c.body.eventName === 'page_view');
    assert.ok(pv, 'Landing page_view must be emitted');
    assert.strictEqual(pv.body.utmContent, 'clip_07', 'utm_content must be normalized and sent');
    assert.strictEqual(pv.body.utmTerm, 'transfer_quiz', 'utm_term must be normalized and sent');

    env.fetchCalls.length = 0;
    env.gtagCalls.length = 0;
    env.FootyUI.trackEvent('share', { method: 'clipboard' });
    const shareWh = env.fetchCalls.find((c) => c.body && c.body.eventName === 'share');
    const shareGt = env.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'share');
    assert.strictEqual(shareWh.body.utmContent, 'clip_07');
    assert.strictEqual(shareWh.body.utmTerm, 'transfer_quiz');
    assert.strictEqual(shareGt[2].utm_content, 'clip_07', 'GA4 must forward utm_content');
    assert.strictEqual(shareGt[2].utm_term, 'transfer_quiz', 'GA4 must forward utm_term');

    // Navigation without query params in same tab preserves utm_content & utm_term from sessionStorage
    env.doc.referrer = 'https://playmaker.best/games/top_transfers.html';
    const nextEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/top_transfers.html?utm_source=tiktok&utm_medium=short&utm_campaign=daily_hook&utm_content=hook_a&utm_term=term_a',
      consent: 'granted',
    });
    // Simulate changing source without utm_content / utm_term -> clears stale content & term
    nextEnv.fetchCalls.length = 0;
    nextEnv.gtagCalls.length = 0;
    // Update location.search via FootyUI's window context by testing source-change clearing in a fresh VM with shared sessionStorage
    {
      const sharedSS = {};
      const makeUtmVm = (url, consent, ssStore = sharedSS) => {
        const parsed = new URL(url);
        const fc = [];
        const gc = [];
        const ls = consent ? { playmaker_cookie_consent: consent } : {};
        const doc = {
          readyState: 'complete',
          referrer: '',
          documentElement: { lang: 'en', style: { setProperty: () => {} } },
          head: createMockElement('head', 'HEAD'),
          body: createMockElement('body', 'BODY'),
          createElement: (t) => createMockElement('', t),
          getElementById: () => null,
          querySelector: () => null,
          querySelectorAll: () => [],
          addEventListener: () => {},
          removeEventListener: () => {},
        };
        const mockWin = {
          location: {
            href: url,
            origin: parsed.origin,
            hostname: parsed.hostname,
            pathname: parsed.pathname,
            search: parsed.search,
            hash: parsed.hash,
          },
          document: doc,
          gtag: (...a) => gc.push(a),
          dataLayer: [],
          fetch: (u, o) => {
            const parsedBody = o && o.body ? JSON.parse(o.body) : null;
            if (
              parsedBody &&
              parsedBody.type === 'analytics_batch' &&
              Array.isArray(parsedBody.events)
            ) {
              parsedBody.events.forEach((ev) => fc.push({ url: u, body: ev }));
            } else {
              fc.push({ url: u, body: parsedBody });
            }
            return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
          },
          addEventListener: () => {},
          removeEventListener: () => {},
        };
        const sb = {
          window: mockWin,
          self: mockWin,
          document: doc,
          localStorage: {
            getItem: (k) => (k in ls ? ls[k] : null),
            setItem: (k, v) => {
              ls[k] = String(v);
            },
            removeItem: (k) => {
              delete ls[k];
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
          navigator: { language: 'en-US', userAgent: 'node-vm-test' },
          location: mockWin.location,
          gtag: mockWin.gtag,
          dataLayer: mockWin.dataLayer,
          fetch: mockWin.fetch,
          URL,
          URLSearchParams,
          console,
          Date,
          Math,
          JSON,
          setTimeout: (fn, ms) => {
            if (ms === 5000 && typeof fn === 'function') {
              fn();
              return null;
            }
            return 0;
          },
          clearTimeout: () => {},
          crypto: { randomUUID: () => '11111111-2222-3333-4444-555555555555' },
        };
        sb.globalThis = sb;
        mockWin.window = mockWin;
        vm.runInNewContext(FOOTY_UI_CODE, sb);
        return { fc, gc };
      };

      // 1. Land with utm_content & utm_term
      makeUtmVm(
        'https://playmaker.best/?utm_source=tiktok&utm_medium=social&utm_campaign=c1&utm_content=video_9&utm_term=futbol',
        'granted'
      );
      assert.strictEqual(sharedSS.fa_utm_content, 'video_9');
      assert.strictEqual(sharedSS.fa_utm_term, 'futbol');

      // 2. Navigate internally without UTMs -> persists
      const step2 = makeUtmVm('https://playmaker.best/games/top_transfers.html', 'granted');
      assert.strictEqual(step2.fc[0].body.utmContent, 'video_9');
      assert.strictEqual(step2.fc[0].body.utmTerm, 'futbol');

      // 3. New explicit source without utm_content/utm_term -> clears stale values
      const step3 = makeUtmVm(
        'https://playmaker.best/?utm_source=instagram&utm_campaign=c2',
        'granted'
      );
      assert.strictEqual(
        sharedSS.fa_utm_content,
        undefined,
        'Source change must clear fa_utm_content'
      );
      assert.strictEqual(sharedSS.fa_utm_term, undefined, 'Source change must clear fa_utm_term');
      assert.strictEqual(step3.fc[0].body.utmContent, '');
      assert.strictEqual(step3.fc[0].body.utmTerm, '');

      // 4. Denied consent -> never writes fa_utm_content or fa_utm_term
      const deniedSS = {};
      const step4 = makeUtmVm(
        'https://playmaker.best/?utm_source=tiktok&utm_content=denied_clip&utm_term=denied_term',
        'denied',
        deniedSS
      );
      assert.strictEqual(step4.fc.length, 0, 'Denied consent must not send telemetry');
      assert.strictEqual(
        deniedSS.fa_utm_content,
        undefined,
        'Denied consent must not persist fa_utm_content'
      );
      assert.strictEqual(
        deniedSS.fa_utm_term,
        undefined,
        'Denied consent must not persist fa_utm_term'
      );
    }

    console.log(
      '  ✓ Test 16 Passed: utm_content and utm_term capture, session persistence, source-change clearing, consent denial, and GA4 forwarding'
    );
  }

  // ── Test 17: FootyModal.show daily_completed & cross-game is_returning_player ──
  {
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/games/linem_up.html',
      consent: 'granted',
    });

    // Player completed top_transfers today (1 play) and now completes linem_up (1 play)
    const otherStorage = new env.FootyUI.FootyStorage('top_transfers');
    otherStorage.recordResult(100, true, 10, 10, false, 'win');
    const activeStorage = new env.FootyUI.FootyStorage('linem_up');
    activeStorage.recordResult(42, true, 6, 6, false, 'win');

    env.fetchCalls.length = 0;
    const modal = new env.FootyUI.FootyModal({ modalId: 'result-modal' });
    modal.show({
      gameId: 'linem_up',
      won: true,
      outcome: 'win',
      score: 6,
      maxScore: 6,
      lives: 3,
      title: 'VICTORY',
    });

    const gameEnd = env.fetchCalls.find((c) => c.body && c.body.eventName === 'game_end');
    assert.ok(gameEnd, 'FootyModal.show must emit game_end');
    assert.strictEqual(
      gameEnd.body.daily_completed,
      2,
      'game_end must include daily_completed count from FootyDailyProgress.getSnapshot'
    );
    assert.strictEqual(
      gameEnd.body.is_returning_player,
      true,
      'is_returning_player must be true when total plays across all live games > 1'
    );

    // Fresh player with only 1 total play across all games
    const freshEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/linem_up.html',
      consent: 'granted',
    });
    const freshStorage = new freshEnv.FootyUI.FootyStorage('linem_up');
    freshStorage.recordResult(42, true, 6, 6, false, 'win');
    freshEnv.fetchCalls.length = 0;
    const freshModal = new freshEnv.FootyUI.FootyModal({ modalId: 'result-modal' });
    freshModal.show({
      gameId: 'linem_up',
      won: true,
      outcome: 'win',
      score: 6,
      maxScore: 6,
      lives: 3,
      title: 'VICTORY',
    });
    const freshEnd = freshEnv.fetchCalls.find((c) => c.body && c.body.eventName === 'game_end');
    assert.ok(freshEnd, 'Fresh player FootyModal.show must emit game_end');
    assert.strictEqual(freshEnd.body.daily_completed, 1);
    assert.strictEqual(freshEnd.body.is_returning_player, false);

    console.log(
      '  ✓ Test 17 Passed: FootyModal.show emits daily_completed and cross-game is_returning_player on game_end'
    );
  }

  // ── Test 18: var_decision emits after opts.onVarAccepted with client rejection context ──
  {
    async function runVarCase({ fetchBehavior, onVarAccepted }) {
      const env = createRuntimeEnv({
        url: 'https://playmaker.best/games/club_connect.html',
        consent: 'granted',
      });
      const events = [];
      const sandboxFetch = (u, o) => {
        const body = o && o.body ? JSON.parse(o.body) : null;
        if (body && body.type === 'analytics_batch' && Array.isArray(body.events)) {
          body.events.forEach((ev) => events.push(ev));
          return Promise.resolve({
            ok: true,
            text: () => Promise.resolve(JSON.stringify({ status: 'success' })),
          });
        }
        if (body && body.type === 'event') {
          events.push(body);
          return Promise.resolve({
            ok: true,
            text: () => Promise.resolve(JSON.stringify({ status: 'success' })),
          });
        }
        return fetchBehavior(u, o);
      };
      // Patch global fetch in the VM via a fresh context using custom fetch
      const parsedUrl = new URL('https://playmaker.best/games/club_connect.html');
      const mockDoc = env.doc;
      const sb = {
        window: {
          location: {
            href: parsedUrl.href,
            hostname: parsedUrl.hostname,
            pathname: parsedUrl.pathname,
            search: '',
            hash: '',
          },
          document: mockDoc,
          PUZZLE_NUMBER: 10,
          PUZZLE_ID: 1010,
          gtag: () => {},
          dataLayer: [],
          fetch: sandboxFetch,
          addEventListener: () => {},
          removeEventListener: () => {},
          matchMedia: () => ({ matches: false }),
        },
        document: mockDoc,
        localStorage: {
          _s: { playmaker_cookie_consent: 'granted' },
          getItem(k) {
            return Object.prototype.hasOwnProperty.call(this._s, k) ? this._s[k] : null;
          },
          setItem(k, v) {
            this._s[k] = String(v);
          },
          removeItem(k) {
            delete this._s[k];
          },
        },
        sessionStorage: {
          _s: {},
          getItem(k) {
            return Object.prototype.hasOwnProperty.call(this._s, k) ? this._s[k] : null;
          },
          setItem(k, v) {
            this._s[k] = String(v);
          },
          removeItem(k) {
            delete this._s[k];
          },
        },
        navigator: { language: 'en-US', userAgent: 'node-vm-test' },
        location: {
          href: parsedUrl.href,
          hostname: parsedUrl.hostname,
          pathname: parsedUrl.pathname,
          search: '',
          hash: '',
        },
        fetch: sandboxFetch,
        URL,
        URLSearchParams,
        console: { log: () => {}, warn: () => {}, error: () => {} },
        Date,
        Math,
        JSON,
        setTimeout: (fn, ms) => {
          if (ms === 5000 && typeof fn === 'function') {
            fn();
            return null;
          }
          return 0;
        },
        clearTimeout: () => {},
        setInterval: () => 0,
        clearInterval: () => {},
        crypto: { randomUUID: () => '22222222-3333-4444-5555-666666666666' },
      };
      sb.self = sb.window;
      sb.globalThis = sb;
      sb.window.window = sb.window;
      const ctx = vm.createContext(sb);
      vm.runInContext(FOOTY_I18N_CODE, ctx);
      sb.FootyI18n = sb.window.FootyI18n;
      vm.runInContext(FOOTY_UI_CODE, ctx);

      sb.window.FootyUI.trackGuess({
        gameId: 'club_connect',
        puzzleNum: 10,
        puzzleId: 1010,
        guess: 'Arsenal',
        isCorrect: false,
        lives: 0,
      });
      events.length = 0;

      sb.window.FootyUI.startVarReview({
        gameId: 'club_connect',
        puzzleNum: 10,
        puzzleId: 1010,
        guess: 'Arsenal',
        theme: 'Club Connect',
        context: 'test',
        onVarAccepted:
          typeof onVarAccepted === 'function'
            ? (res) => onVarAccepted(res, sb.window.FootyUI)
            : onVarAccepted,
      });
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      return events;
    }

    // 1. Server accepts, client callback rejects -> isCorrect: false + client_rejected: true, 0 var_error
    const rejectedEvents = await runVarCase({
      fetchBehavior: () =>
        Promise.resolve({
          ok: true,
          text: () =>
            Promise.resolve(JSON.stringify({ accepted: true, reason: 'Verified', stat: '5/5' })),
        }),
      onVarAccepted: () => false,
    });
    const rejectedDecisions = rejectedEvents.filter((e) => e.eventName === 'var_decision');
    assert.strictEqual(rejectedDecisions.length, 1, 'Client-rejected VAR must emit 1 var_decision');
    assert.strictEqual(
      rejectedEvents.filter((e) => e.eventName === 'var_error').length,
      0,
      'Client-rejected VAR must not emit var_error'
    );
    assert.strictEqual(rejectedDecisions[0].isCorrect, false);
    assert.ok(
      rejectedDecisions[0].extraDetails.includes('client_rejected: true'),
      `Expected client_rejected context, got: ${rejectedDecisions[0].extraDetails}`
    );

    // 2. Server accepts, client callback triggers extra_life + game_end -> var_decision precedes both
    const acceptedEvents = await runVarCase({
      fetchBehavior: () =>
        Promise.resolve({
          ok: true,
          text: () =>
            Promise.resolve(JSON.stringify({ accepted: true, reason: 'Verified', stat: '5/5' })),
        }),
      onVarAccepted: (_res, ui) => {
        const lives = new ui.FootyLives({ initial: 0 });
        lives.add(1, 'var');
        ui.trackGameEnd({ won: true, outcome: 'win', score: 3, maxScore: 5 });
        return true;
      },
    });
    assert.deepStrictEqual(
      acceptedEvents.map((e) => e.eventName),
      ['var_appeal', 'var_decision', 'extra_life', 'game_end'],
      `Accepted VAR must emit var_decision before extra_life and game_end, got: ${JSON.stringify(acceptedEvents.map((e) => e.eventName))}`
    );
    const acceptedDecision = acceptedEvents.find((e) => e.eventName === 'var_decision');
    assert.strictEqual(acceptedDecision.isCorrect, true);

    // 3. Server rejects -> single var_decision with isCorrect: false, 0 var_error
    const serverRejectedEvents = await runVarCase({
      fetchBehavior: () =>
        Promise.resolve({
          ok: true,
          text: () =>
            Promise.resolve(JSON.stringify({ accepted: false, reason: 'Did not play for club' })),
        }),
      onVarAccepted: () => true,
    });
    const serverRejectedDecisions = serverRejectedEvents.filter(
      (e) => e.eventName === 'var_decision'
    );
    assert.strictEqual(serverRejectedDecisions.length, 1);
    assert.strictEqual(serverRejectedDecisions[0].isCorrect, false);
    assert.strictEqual(serverRejectedEvents.filter((e) => e.eventName === 'var_error').length, 0);

    // 4. Network timeout -> single var_error with error: timeout, 0 var_decision
    const timeoutEvents = await runVarCase({
      fetchBehavior: () => {
        const err = new Error('Aborted');
        err.name = 'AbortError';
        return Promise.reject(err);
      },
      onVarAccepted: () => true,
    });
    assert.strictEqual(
      timeoutEvents.filter((e) => e.eventName === 'var_decision').length,
      0,
      'Timeout VAR must not emit var_decision'
    );
    const timeoutErrors = timeoutEvents.filter((e) => e.eventName === 'var_error');
    assert.strictEqual(timeoutErrors.length, 1, 'Timeout VAR must emit exactly 1 var_error');
    assert.strictEqual(timeoutErrors[0].isCorrect, undefined);
    assert.ok(timeoutErrors[0].extraDetails.includes('error: timeout'));

    // 5. Network failure -> single var_error with connection error, 0 var_decision
    const netFailEvents = await runVarCase({
      fetchBehavior: () => Promise.reject(new TypeError('Failed to fetch')),
      onVarAccepted: () => true,
    });
    assert.strictEqual(netFailEvents.filter((e) => e.eventName === 'var_decision').length, 0);
    const netFailErrors = netFailEvents.filter((e) => e.eventName === 'var_error');
    assert.strictEqual(netFailErrors.length, 1, 'Network error VAR must emit exactly 1 var_error');
    assert.strictEqual(netFailErrors[0].isCorrect, undefined);
    assert.ok(netFailErrors[0].extraDetails.includes('error: unable to reach VAR review server'));

    // 6. Invalid JSON -> single var_error with error: invalid_json, 0 var_decision
    const invalidJsonEvents = await runVarCase({
      fetchBehavior: () =>
        Promise.resolve({
          ok: true,
          text: () => Promise.resolve('<html>502 Bad Gateway</html>'),
        }),
      onVarAccepted: () => true,
    });
    assert.strictEqual(invalidJsonEvents.filter((e) => e.eventName === 'var_decision').length, 0);
    const invalidJsonErrors = invalidJsonEvents.filter((e) => e.eventName === 'var_error');
    assert.strictEqual(
      invalidJsonErrors.length,
      1,
      'Invalid JSON VAR response must emit exactly 1 var_error'
    );
    assert.strictEqual(invalidJsonErrors[0].isCorrect, undefined);
    assert.ok(invalidJsonErrors[0].extraDetails.includes('error: invalid_json'));

    // 7. Rate-limited response -> single var_error with error: rate_limited, 0 var_decision
    const rateLimitedEvents = await runVarCase({
      fetchBehavior: () =>
        Promise.resolve({
          ok: true,
          text: () =>
            Promise.resolve(
              JSON.stringify({
                accepted: false,
                rateLimited: true,
                rateLimitScope: 'window',
                retryAfterSec: 45,
                reason: 'Too many VAR appeals',
              })
            ),
        }),
      onVarAccepted: () => true,
    });
    assert.strictEqual(rateLimitedEvents.filter((e) => e.eventName === 'var_decision').length, 0);
    const rateLimitedErrors = rateLimitedEvents.filter((e) => e.eventName === 'var_error');
    assert.strictEqual(
      rateLimitedErrors.length,
      1,
      'Rate-limited VAR response must emit exactly 1 var_error'
    );
    assert.strictEqual(rateLimitedErrors[0].isCorrect, undefined);
    assert.ok(rateLimitedErrors[0].extraDetails.includes('error: rate_limited'));

    console.log(
      '  ✓ Test 18 Passed: var_decision precedes extra_life/game_end on approval, preserves client rejection context, and emits var_error on technical failures'
    );
  }

  // ── Test 17: display_setting_toggle, /answers/ _p{N}.html archive_replay_click, and how_to_play_close forwarding ──
  {
    // 17a. display_setting_toggle forwards setting and value to both webhook and GA4 gtag
    {
      const env = createRuntimeEnv({
        url: 'https://playmaker.best/games/linem_up.html',
        consent: 'granted',
      });
      env.fetchCalls.length = 0;
      env.gtagCalls.length = 0;

      env.FootyUI.trackEvent('display_setting_toggle', { setting: 'theme', value: 'dark' });

      const webhookEv = env.fetchCalls.find(
        (c) => c.body && c.body.eventName === 'display_setting_toggle'
      );
      const gtagEv = env.gtagCalls.find(
        (c) => c[0] === 'event' && c[1] === 'display_setting_toggle'
      );
      assert.ok(webhookEv, 'Webhook must receive display_setting_toggle');
      assert.ok(gtagEv, 'GA4 gtag must receive display_setting_toggle');
      assert.strictEqual(webhookEv.body.setting, 'theme');
      assert.strictEqual(webhookEv.body.value, 'dark');
      assert.strictEqual(gtagEv[2].setting, 'theme');
      assert.strictEqual(gtagEv[2].value, 'dark');
    }

    // 17b. Clicking a _p42.html link on /answers/ sends puzzleNum: 42 in webhook and puzzle_num: 42 in gtag
    {
      const beaconCalls = [];
      const env = createRuntimeEnv({
        url: 'https://playmaker.best/answers/',
        consent: 'granted',
        puzzleNum: 0,
        puzzleId: 0,
        sendBeacon: (u, b) => {
          beaconCalls.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      env.fetchCalls.length = 0;
      env.gtagCalls.length = 0;

      const anchor = {
        tagName: 'A',
        getAttribute: (k) => (k === 'href' ? '/games/top_transfers_p42.html' : null),
        closest(sel) {
          if (sel === 'a[href]') return this;
          return null;
        },
      };
      env.doc.body.dispatchEvent('click', { target: anchor });

      const replayWebhook =
        beaconCalls.find((c) => c.body && c.body.eventName === 'archive_replay_click') ||
        env.fetchCalls.find((c) => c.body && c.body.eventName === 'archive_replay_click');
      const replayGtag = env.gtagCalls.find(
        (c) => c[0] === 'event' && c[1] === 'archive_replay_click'
      );
      assert.ok(replayWebhook, 'Webhook must receive archive_replay_click from /answers/');
      assert.ok(replayGtag, 'GA4 gtag must receive archive_replay_click from /answers/');
      assert.strictEqual(
        replayWebhook.body.puzzleNum,
        42,
        '/answers/ _p42.html click must send puzzleNum: 42 in webhook payload'
      );
      assert.strictEqual(
        replayGtag[2].puzzle_num,
        42,
        '/answers/ _p42.html click must send puzzle_num: 42 to window.gtag'
      );

      // Direct trackEvent with snake_case puzzle_num must also resolve puzzleNum and puzzle_num
      beaconCalls.length = 0;
      env.fetchCalls.length = 0;
      env.gtagCalls.length = 0;
      env.FootyUI.trackEvent('archive_replay_click', { game_id: 'linem_up', puzzle_num: 99 });
      const snakeWebhook =
        beaconCalls.find((c) => c.body && c.body.eventName === 'archive_replay_click') ||
        env.fetchCalls.find((c) => c.body && c.body.eventName === 'archive_replay_click');
      const snakeGtag = env.gtagCalls.find(
        (c) => c[0] === 'event' && c[1] === 'archive_replay_click'
      );
      assert.strictEqual(snakeWebhook.body.puzzleNum, 99);
      assert.strictEqual(snakeGtag[2].puzzle_num, 99);
    }

    // 17c. how_to_play_close forwards falsy is_auto_open: false and duration_ms: 0 to webhook and gtag
    {
      const env = createRuntimeEnv({
        url: 'https://playmaker.best/games/linem_up.html',
        consent: 'granted',
      });
      env.fetchCalls.length = 0;
      env.gtagCalls.length = 0;

      env.FootyUI.trackEvent('how_to_play_close', {
        method: 'close_button',
        is_auto_open: false,
        duration_ms: 0,
      });

      const htpWebhook = env.fetchCalls.find(
        (c) => c.body && c.body.eventName === 'how_to_play_close'
      );
      const htpGtag = env.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'how_to_play_close');
      assert.ok(htpWebhook, 'Webhook must receive how_to_play_close');
      assert.ok(htpGtag, 'GA4 gtag must receive how_to_play_close');
      assert.strictEqual(htpWebhook.body.is_auto_open, false);
      assert.strictEqual(htpWebhook.body.duration_ms, 0);
      assert.strictEqual(htpGtag[2].is_auto_open, false);
      assert.strictEqual(htpGtag[2].duration_ms, 0);
    }

    console.log(
      '  ✓ Test 17 Passed: display_setting_toggle, /answers/ _p{N}.html archive_replay_click, and how_to_play_close forward all parameters cleanly'
    );
  }

  // Test 18: league_daily_cta_click uses sendBeacon navigation transport and forwards league_id & locale
  {
    const beaconCalls = [];
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/games/top_transfers.html?league=world-cup&p=1',
      consent: 'granted',
      sendBeacon: (u, b) => {
        beaconCalls.push({ url: u, body: JSON.parse(b) });
        return true;
      },
    });
    env.fetchCalls.length = 0;
    env.gtagCalls.length = 0;

    env.FootyUI.trackEvent('league_daily_cta_click', {
      from_game: 'top_transfers',
      to_game: 'top_transfers',
      league_id: 'world-cup',
      locale: 'en',
      extraDetails: 'world-cup->daily',
    });

    const ctaBeacon = beaconCalls.find(
      (c) => c.body && c.body.eventName === 'league_daily_cta_click'
    );
    const ctaGtag = env.gtagCalls.find(
      (c) => c[0] === 'event' && c[1] === 'league_daily_cta_click'
    );
    assert.ok(ctaBeacon, 'league_daily_cta_click must be dispatched via navigator.sendBeacon');
    assert.strictEqual(ctaBeacon.body.from_game, 'top_transfers');
    assert.strictEqual(ctaBeacon.body.to_game, 'top_transfers');
    assert.strictEqual(ctaBeacon.body.league_id, 'world-cup');
    assert.strictEqual(ctaBeacon.body.locale, 'en');
    assert.ok(ctaGtag, 'GA4 gtag must receive league_daily_cta_click');
    assert.strictEqual(ctaGtag[2].league_id, 'world-cup');
    assert.strictEqual(ctaGtag[2].from_game, 'top_transfers');
    assert.strictEqual(ctaGtag[2].to_game, 'top_transfers');

    console.log(
      '  ✓ Test 18 Passed: league_daily_cta_click uses sendBeacon navigation transport and forwards league_id/locale'
    );
  }

  // ── Test 19: hasTrackedPageView re-entry guard (footy-ui + footy-shell) and League Mode early-consent deduplication ──
  {
    // 19a. hasTrackedPageView re-entry guard suppresses repeat page_view calls in footy-ui.js and footy-shell.js
    const FOOTY_SHELL_CODE = fs.readFileSync(
      path.join(REPO_ROOT, 'games', 'footy-shell.js'),
      'utf8'
    );
    const uiEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/linem_up.html',
      consent: 'granted',
    });
    uiEnv.FootyUI.trackEvent('page_view');
    uiEnv.FootyUI.trackEvent('page_view', { puzzleNum: 999 });
    assert.strictEqual(
      uiEnv.fetchCalls.filter((c) => c.body && c.body.eventName === 'page_view').length,
      1,
      'footy-ui.js must emit page_view at most once per page load'
    );

    const shellFetchCalls = [];
    const shellStore = { playmaker_cookie_consent: 'granted' };
    const shellDoc = {
      readyState: 'complete',
      referrer: '',
      documentElement: { lang: 'en', style: { setProperty: () => {} } },
      head: createMockElement('head', 'HEAD'),
      body: createMockElement('body', 'BODY'),
      createElement: (tag) => createMockElement('', tag),
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const shellWin = {
      location: {
        href: 'https://playmaker.best/',
        hostname: 'playmaker.best',
        pathname: '/',
        search: '',
        hash: '',
      },
      document: shellDoc,
      gtag: () => {},
      dataLayer: [],
      fetch: (u, opts) => {
        const parsedBody = opts && opts.body ? JSON.parse(opts.body) : null;
        if (
          parsedBody &&
          parsedBody.type === 'analytics_batch' &&
          Array.isArray(parsedBody.events)
        ) {
          parsedBody.events.forEach((ev) => shellFetchCalls.push({ url: u, body: ev }));
        } else {
          shellFetchCalls.push({ url: u, body: parsedBody });
        }
        return Promise.resolve({ ok: true, text: () => Promise.resolve('{}') });
      },
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({ matches: false }),
    };
    shellWin.window = shellWin;
    const shellSandbox = {
      window: shellWin,
      self: shellWin,
      globalThis: shellWin,
      document: shellDoc,
      location: shellWin.location,
      localStorage: {
        getItem: (k) => (k in shellStore ? shellStore[k] : null),
        setItem: (k, v) => {
          shellStore[k] = String(v);
        },
        removeItem: (k) => {
          delete shellStore[k];
        },
      },
      sessionStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
      navigator: { language: 'en-US', userAgent: 'node-vm-test' },
      fetch: shellWin.fetch,
      gtag: shellWin.gtag,
      dataLayer: shellWin.dataLayer,
      URL,
      URLSearchParams,
      console,
      Date,
      Math,
      JSON,
      setTimeout: (fn, ms) => {
        if (ms === 5000 && typeof fn === 'function') {
          fn();
          return null;
        }
        return 0;
      },
      clearTimeout: () => {},
      crypto: { randomUUID: () => '33333333-4444-5555-6666-777777777777' },
    };
    vm.runInNewContext(FOOTY_SHELL_CODE, shellSandbox);
    shellWin.FootyUI.trackEvent('page_view');
    shellWin.FootyUI.trackEvent('page_view');
    assert.strictEqual(
      shellFetchCalls.filter((c) => c.body && c.body.eventName === 'page_view').length,
      1,
      'footy-shell.js must emit page_view at most once per page load'
    );

    // 19b. League Mode early-consent deduplication (consent granted while async pack fetch is in flight)
    const PERMALINK_CODE = fs.readFileSync(
      path.join(REPO_ROOT, 'games', 'footy-permalink.js'),
      'utf8'
    );
    const LEAGUE_MODE_CODE = fs.readFileSync(
      path.join(REPO_ROOT, 'games', 'footy-league-mode.js'),
      'utf8'
    );

    const runEarlyConsentLeagueCase = async ({ packOk }) => {
      const ls = {};
      const ss = {};
      const tracked = [];
      const docListeners = {};
      let resolvePackFetch = null;
      const head = createMockElement('head', 'HEAD');
      const main = createMockElement('main', 'MAIN');
      const body = createMockElement('body', 'BODY');
      const doc = {
        readyState: 'loading',
        referrer: '',
        documentElement: { lang: 'en', style: { setProperty: () => {} } },
        head,
        body,
        scripts: [],
        createElement: (tag) => createMockElement('', tag),
        getElementById: () => null,
        querySelector: (sel) => (sel === 'main' ? main : null),
        querySelectorAll: () => [],
        addEventListener: (ev, fn) => {
          if (!docListeners[ev]) docListeners[ev] = [];
          docListeners[ev].push(fn);
        },
        removeEventListener: () => {},
      };
      const win = {
        location: {
          href: 'https://playmaker.best/games/top_scorers.html?league=premier-league',
          origin: 'https://playmaker.best',
          hostname: 'playmaker.best',
          pathname: '/games/top_scorers.html',
          search: '?league=premier-league',
          hash: '',
        },
        document: doc,
        PUZZLE_NUMBER: 99,
        PUZZLE_ID: 99,
        gtag: () => {},
        dataLayer: [],
        fetch: (u, opts) => {
          if (opts && opts.body) {
            const parsedBody = JSON.parse(opts.body);
            if (
              parsedBody &&
              parsedBody.type === 'analytics_batch' &&
              Array.isArray(parsedBody.events)
            ) {
              parsedBody.events.forEach((ev) => tracked.push(ev));
            } else {
              tracked.push(parsedBody);
            }
            return Promise.resolve({
              ok: true,
              text: () => Promise.resolve('{"status":"success"}'),
              json: () => Promise.resolve({ status: 'success' }),
            });
          }
          if (String(u).includes('/index.json')) {
            return new Promise((resolve) => {
              resolvePackFetch = () => {
                if (!packOk) {
                  resolve({ ok: false, status: 500 });
                  return;
                }
                resolve({
                  ok: true,
                  json: async () => ({
                    league: 'premier-league',
                    name_en: 'Premier League',
                    hub_en: '/leagues/premier-league/',
                    game_id: 'top_scorers',
                    count: 1,
                    chunk_size: 10,
                    chunks: ['v1'],
                  }),
                });
              };
            });
          }
          return Promise.resolve({
            ok: true,
            json: async () => ({
              puzzles: [{ id: 'pl-2025', puzzle_num: 1, data: { name: 'PL 24/25', scorers: [] } }],
            }),
          });
        },
        addEventListener: () => {},
        removeEventListener: () => {},
        matchMedia: () => ({ matches: false }),
      };
      win.window = win;
      const sb = {
        window: win,
        self: win,
        globalThis: win,
        document: doc,
        location: win.location,
        localStorage: {
          getItem: (k) => (k in ls ? ls[k] : null),
          setItem: (k, v) => {
            ls[k] = String(v);
          },
          removeItem: (k) => {
            delete ls[k];
          },
        },
        sessionStorage: {
          getItem: (k) => (k in ss ? ss[k] : null),
          setItem: (k, v) => {
            ss[k] = String(v);
          },
          removeItem: (k) => {
            delete ss[k];
          },
        },
        navigator: { language: 'en-US', userAgent: 'node-vm-test' },
        fetch: win.fetch,
        gtag: win.gtag,
        dataLayer: win.dataLayer,
        URL,
        URLSearchParams,
        encodeURIComponent,
        decodeURIComponent,
        console,
        Date,
        Math,
        JSON,
        setTimeout: (fn, ms) => {
          if (ms === 5000 && typeof fn === 'function') {
            fn();
            return null;
          }
          return 0;
        },
        clearTimeout: () => {},
        crypto: { randomUUID: () => '44444444-5555-6666-7777-888888888888' },
      };
      const ctx = vm.createContext(sb);
      vm.runInContext(FOOTY_UI_CODE, ctx);
      vm.runInContext(PERMALINK_CODE, ctx);
      vm.runInContext(LEAGUE_MODE_CODE, ctx);

      // Fire DOMContentLoaded with consent=null -> marks pendingLoad, defers page_view
      doc.readyState = 'complete';
      (docListeners.DOMContentLoaded || []).forEach((fn) => fn());
      assert.strictEqual(win.FootyLeagueMode.pendingLoad, true);
      assert.strictEqual(tracked.length, 0);

      // Start async League Mode boot (fetch is still pending)
      const bootPromise = win.FootyUI.bootGamePermalink(
        {
          gameId: 'top_scorers',
          embeddedData: { name: 'Daily', scorers: [] },
          embeddedPuzzleNum: 99,
        },
        () => {}
      );

      // Visitor accepts cookies BEFORE the league pack resolves
      win.FootyUI.FootyConsent.setConsent('granted');
      const pageViewsBeforeResolve = tracked.filter((e) => e.eventName === 'page_view');
      assert.strictEqual(
        pageViewsBeforeResolve.length,
        0,
        'Granting consent while League Mode pack is pending must NOT emit premature daily page_view'
      );

      // Now resolve the async pack fetch
      resolvePackFetch();
      await bootPromise;
      return { win, tracked };
    };

    const okCase = await runEarlyConsentLeagueCase({ packOk: true });
    const okPageViews = okCase.tracked.filter((e) => e.eventName === 'page_view');
    assert.strictEqual(
      okPageViews.length,
      1,
      'League Mode must emit exactly one page_view once pack resolves after early consent'
    );
    assert.strictEqual(okPageViews[0].puzzleNum, 1);
    assert.strictEqual(okPageViews[0].puzzleId, 'league:premier-league:pl-2025');
    assert.strictEqual(okPageViews[0].league_id, 'premier-league');
    assert.strictEqual(okCase.win.FootyLeagueMode.pendingLoad, false);

    const errCase = await runEarlyConsentLeagueCase({ packOk: false });
    assert.strictEqual(
      errCase.win.FootyLeagueMode.pendingLoad,
      false,
      'League Mode .catch() must clear pendingLoad flag'
    );
    // Once pendingLoad is cleared, granting consent or fallback trackEvent('page_view') emits once
    errCase.win.FootyUI.FootyConsent.setConsent('granted');
    const errPageViews = errCase.tracked.filter((e) => e.eventName === 'page_view');
    assert.strictEqual(
      errPageViews.length,
      1,
      'After pack failure clears pendingLoad, fallback page_view fires once'
    );

    console.log(
      '  ✓ Test 19 Passed: hasTrackedPageView guards footy-ui/footy-shell and League Mode early consent emits single league page_view'
    );
  }

  // ── Test 20: Rarity telemetry forwarding on game_end and share (GA4 + webhook), omitted on non-rarity modes ──
  {
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/es/games/passport_fc.html',
      consent: 'granted',
    });
    env.fetchCalls.length = 0;
    env.gtagCalls.length = 0;

    const modal = new env.FootyUI.FootyModal('result-modal');
    const rarityOpts = {
      gameId: 'passport_fc',
      puzzleNum: 42,
      won: true,
      outcome: 'win',
      score: 5,
      maxScore: 5,
      lives: 3,
      rarityScore: 84.6,
      rarityTierKey: 'rarity_tier_unicorn',
      rarityTier: 'Unicornio',
      rarestPick: { name: 'Stole Dimitrievski', weight: 15 },
    };
    modal.show(rarityOpts);

    const gameEndWebhook = env.fetchCalls.find((c) => c.body && c.body.eventName === 'game_end');
    assert.ok(gameEndWebhook, 'game_end webhook must fire');
    assert.strictEqual(gameEndWebhook.body.rarity_score, 85);
    assert.strictEqual(
      gameEndWebhook.body.rarity_tier,
      'rarity_tier_unicorn',
      'game_end must prefer canonical language-neutral rarityTierKey over localized rarityTier'
    );
    assert.strictEqual(gameEndWebhook.body.rarest_pick, 'Stole Dimitrievski');

    const gameEndGtag = env.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'game_end');
    assert.ok(gameEndGtag, 'GA4 must receive game_end');
    assert.strictEqual(gameEndGtag[2].rarity_score, 85);
    assert.strictEqual(gameEndGtag[2].rarity_tier, 'rarity_tier_unicorn');
    assert.strictEqual(gameEndGtag[2].rarest_pick, 'Stole Dimitrievski');

    // share() forwards rarity fields to both webhook and GA4, falling back to rarityTier when rarityTierKey is absent
    env.fetchCalls.length = 0;
    env.gtagCalls.length = 0;
    env.FootyUI.share({
      gameId: 'anyone_but',
      puzzleNum: 42,
      won: true,
      outcome: 'win',
      score: 5,
      maxScore: 5,
      lives: 2,
      rarityScore: 110,
      rarityTier: 'Deep Cut',
      rarestPick: { name: 'Obscure Striker', weight: 12 },
    });
    await new Promise((resolve) => setImmediate(resolve));

    const shareWebhook = env.fetchCalls.find((c) => c.body && c.body.eventName === 'share');
    assert.ok(shareWebhook, 'share webhook must fire');
    assert.strictEqual(shareWebhook.body.rarity_score, 110);
    assert.strictEqual(shareWebhook.body.rarity_tier, 'Deep Cut');
    assert.strictEqual(shareWebhook.body.rarest_pick, 'Obscure Striker');

    const shareGtag = env.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'share');
    assert.ok(shareGtag, 'GA4 must receive share');
    assert.strictEqual(shareGtag[2].rarity_score, 110);
    assert.strictEqual(shareGtag[2].rarity_tier, 'Deep Cut');
    assert.strictEqual(shareGtag[2].rarest_pick, 'Obscure Striker');

    // Non-rarity mode omits rarity_score, rarity_tier, rarest_pick from both game_end and share
    const nonRarityEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/linem_up.html',
      consent: 'granted',
    });
    nonRarityEnv.fetchCalls.length = 0;
    nonRarityEnv.gtagCalls.length = 0;
    const nonRarityModal = new nonRarityEnv.FootyUI.FootyModal('result-modal');
    nonRarityModal.show({
      gameId: 'linem_up',
      puzzleNum: 42,
      won: true,
      outcome: 'win',
      score: 11,
      maxScore: 11,
      lives: 3,
    });
    nonRarityEnv.FootyUI.share({
      gameId: 'linem_up',
      puzzleNum: 42,
      won: true,
      outcome: 'win',
      score: 11,
      maxScore: 11,
      lives: 3,
    });
    await new Promise((resolve) => setImmediate(resolve));

    for (const evName of ['game_end', 'share']) {
      const wh = nonRarityEnv.fetchCalls.find((c) => c.body && c.body.eventName === evName);
      assert.ok(wh, `${evName} webhook must fire for non-rarity mode`);
      assert.strictEqual(wh.body.rarity_score, undefined);
      assert.strictEqual(wh.body.rarity_tier, undefined);
      assert.strictEqual(wh.body.rarest_pick, undefined);
      const gt = nonRarityEnv.gtagCalls.find((c) => c[0] === 'event' && c[1] === evName);
      assert.ok(gt, `GA4 must receive ${evName} for non-rarity mode`);
      assert.strictEqual(gt[2].rarity_score, undefined);
      assert.strictEqual(gt[2].rarity_tier, undefined);
      assert.strictEqual(gt[2].rarest_pick, undefined);
    }

    console.log(
      '  ✓ Test 20 Passed: Rarity fields (rarity_score, rarity_tier, rarest_pick) forward on game_end and share and are omitted for non-rarity modes'
    );
  }

  // ── Test 21: getDisplayMode() & display_mode + PWA EXTRA_EVENT_KEYS forwarding ─
  {
    const browserEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/top_transfers.html',
      consent: 'granted',
    });
    assert.strictEqual(browserEnv.FootyUI.getDisplayMode(), 'browser');
    const pvBrowser = browserEnv.fetchCalls.find((c) => c.body?.eventName === 'page_view');
    assert.strictEqual(pvBrowser.body.display_mode, 'browser');

    browserEnv.fetchCalls.length = 0;
    browserEnv.gtagCalls.length = 0;
    browserEnv.FootyUI.trackEvent('pwa_banner_shown', {
      platform: 'android',
      install_method: 'native_prompt',
      cached_game_count: 3,
    });
    const wh = browserEnv.fetchCalls.find((c) => c.body?.eventName === 'pwa_banner_shown');
    const gt = browserEnv.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'pwa_banner_shown');
    assert.strictEqual(wh.body.display_mode, 'browser');
    assert.strictEqual(wh.body.platform, 'android');
    assert.strictEqual(wh.body.install_method, 'native_prompt');
    assert.strictEqual(wh.body.cached_game_count, 3);
    assert.strictEqual(gt[2].display_mode, 'browser');
    assert.strictEqual(gt[2].platform, 'android');
    assert.strictEqual(gt[2].install_method, 'native_prompt');
    assert.strictEqual(gt[2].cached_game_count, 3);

    for (const [label, opts] of [
      ['matchMedia standalone', { standaloneMedia: true }],
      ['navigator.standalone', { navigatorStandalone: true }],
      ['android-app referrer', { referrer: 'android-app://com.playmaker.twa/' }],
    ]) {
      const env = createRuntimeEnv({
        url: 'https://playmaker.best/?utm_source=pwa&utm_medium=homescreen',
        consent: 'granted',
        ...opts,
      });
      assert.strictEqual(env.FootyUI.getDisplayMode(), 'standalone', `${label} -> standalone`);
      const pv = env.fetchCalls.find((c) => c.body?.eventName === 'page_view');
      assert.strictEqual(pv.body.display_mode, 'standalone', `${label} webhook display_mode`);
      assert.strictEqual(pv.body.urlSource, 'pwa');
      assert.strictEqual(pv.body.utmMedium, 'homescreen');

      env.gtagCalls.length = 0;
      env.FootyUI.trackEvent('game_start');
      const gsGt = env.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'game_start');
      assert.strictEqual(gsGt[2].display_mode, 'standalone', `${label} gtag display_mode`);
    }

    console.log(
      '  ✓ Test 21 Passed: getDisplayMode() detects standalone/browser and forwards display_mode + PWA keys to webhook and gtag'
    );
  }

  // ── Test 22: Offline telemetry queue replay & consent/offline guards ─────────
  {
    const recentTs = new Date(Date.now() - 60 * 1000).toISOString();
    const expiredTs = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    const seededQueue = JSON.stringify([
      {
        eventName: 'offline_fallback_shown',
        params: { cached_game_count: 2 },
        timestamp: recentTs,
        gameId: 'offline',
        puzzleNum: 0,
        puzzleId: 0,
        url: 'https://playmaker.best/es/offline.html',
        locale: 'es',
        display_mode: 'standalone',
      },
      {
        eventName: 'offline_retry_click',
        params: { cached_game_count: 2 },
        timestamp: expiredTs,
        gameId: 'offline',
        puzzleNum: 0,
        puzzleId: 0,
        url: 'https://playmaker.best/es/offline.html',
        locale: 'es',
        display_mode: 'standalone',
      },
    ]);

    // 22a. Granted + online: replays non-expired entry preserving offline origin metadata
    // without inheriting active online game page metadata (gameId, puzzleNum, puzzleId, isBackInTime, league_id, url)
    const envOnline = createRuntimeEnv({
      url: 'https://playmaker.best/games/club_connect.html?league=premier-league',
      consent: 'granted',
      onLine: true,
      puzzleNum: 42,
      puzzleId: 99,
      isBackInTime: true,
      initialLocalStorage: { playmaker_offline_telemetry_queue: seededQueue },
    });
    const replayedWh = envOnline.fetchCalls.filter(
      (c) => c.body?.eventName === 'offline_fallback_shown'
    );
    assert.strictEqual(replayedWh.length, 1, 'Online load must replay valid offline event once');
    assert.strictEqual(replayedWh[0].body.timestamp, recentTs);
    assert.strictEqual(replayedWh[0].body.gameId, 'offline');
    assert.strictEqual(replayedWh[0].body.puzzleNum, 0);
    assert.strictEqual(replayedWh[0].body.puzzleId, 0);
    assert.strictEqual(replayedWh[0].body.isBackInTime, false);
    assert.strictEqual(replayedWh[0].body.league_id, undefined);
    assert.strictEqual(replayedWh[0].body.url, 'https://playmaker.best/es/offline.html');
    assert.strictEqual(replayedWh[0].body.locale, 'es');
    assert.strictEqual(replayedWh[0].body.display_mode, 'standalone');
    assert.strictEqual(replayedWh[0].body.cached_game_count, 2);
    assert.strictEqual(
      envOnline.fetchCalls.some((c) => c.body?.eventName === 'offline_retry_click'),
      false,
      'Expired (>7d) offline queue entries must be dropped'
    );
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      envOnline.localStorageStore.playmaker_offline_telemetry_queue,
      undefined,
      'Flushed offline queue must be cleared from localStorage after delivery succeeds'
    );

    // 22b. Granted + offline: does NOT flush or clear queue
    const envOffline = createRuntimeEnv({
      url: 'https://playmaker.best/games/club_connect.html',
      consent: 'granted',
      onLine: false,
      initialLocalStorage: { playmaker_offline_telemetry_queue: seededQueue },
    });
    assert.strictEqual(
      envOffline.fetchCalls.some((c) => c.body?.eventName === 'offline_fallback_shown'),
      false,
      'Must not replay offline queue while navigator.onLine === false'
    );
    assert.ok(
      envOffline.localStorageStore.playmaker_offline_telemetry_queue,
      'Offline queue must remain intact while offline'
    );

    // 22c. Denied consent: clears queue without replaying
    const envDenied = createRuntimeEnv({
      url: 'https://playmaker.best/games/club_connect.html',
      consent: 'denied',
      onLine: true,
      initialLocalStorage: { playmaker_offline_telemetry_queue: seededQueue },
    });
    assert.strictEqual(envDenied.fetchCalls.length, 0, 'Denied consent must never replay events');
    assert.strictEqual(
      envDenied.localStorageStore.playmaker_offline_telemetry_queue,
      undefined,
      'Denied consent must clear playmaker_offline_telemetry_queue'
    );

    console.log(
      '  ✓ Test 22 Passed: Offline telemetry queue replays online with preserved timestamp/locale/display_mode and respects consent/TTL/offline guards'
    );
  }

  // ── Test 23: Hub & archive delegated tracking (spoiler_reveal, archive_date, archive_date_nav, lobby_hero CTAs) ──
  {
    const makeDomNode = (tagName, { className = '', attrs = {}, open = false } = {}) => {
      const classes = new Set(className.split(/\s+/).filter(Boolean));
      const attrMap = Object.assign({}, attrs);
      const node = {
        tagName: tagName.toUpperCase(),
        className,
        classList: { contains: (c) => classes.has(c) },
        open,
        parentNode: null,
        parentElement: null,
        children: [],
        getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrMap, k) ? attrMap[k] : null),
        hasAttribute: (k) => Object.prototype.hasOwnProperty.call(attrMap, k),
        appendChild(child) {
          child.parentNode = this;
          child.parentElement = this;
          this.children.push(child);
          return child;
        },
        querySelectorAll(sel) {
          const out = [];
          const walk = (n) => {
            for (const ch of n.children || []) {
              if (sel === 'a[href]' && ch.tagName === 'A' && (ch.getAttribute('href') || ch.href)) {
                out.push(ch);
              }
              walk(ch);
            }
          };
          walk(this);
          return out;
        },
      };
      if (attrs.href) node.href = attrs.href;
      return node;
    };

    // 21a. Answers hub & dated archive: spoiler_reveal on <details class="fa-adetails">, archive_date in extraDetails,
    //      answers_archive vs answers_hub surface, dated archive nav clicks, and <details class="fa-faq"> exclusion
    for (const tc of [
      {
        url: 'https://playmaker.best/answers/',
        gameHref: '/games/top_transfers.html',
        replayHref: '/games/top_transfers_d1.html',
        navHref: '/answers/2026-12-20/',
        expectedSurface: 'answers_hub',
        expectedArchiveDate: '',
        expectedNavTarget: '2026-12-20',
      },
      {
        url: 'https://playmaker.best/es/respuestas/',
        gameHref: '/es/games/linem_up.html',
        replayHref: '/es/games/linem_up_d1.html',
        navHref: '/es/respuestas/2026-12-21/',
        expectedSurface: 'answers_hub',
        expectedArchiveDate: '',
        expectedNavTarget: '2026-12-21',
      },
      {
        url: 'https://playmaker.best/answers/2026-12-20/',
        gameHref: '/games/player_chain.html',
        replayHref: '/games/player_chain_d2.html',
        navHref: '/answers/2026-12-19/',
        expectedSurface: 'answers_archive',
        expectedArchiveDate: '2026-12-20',
        expectedNavTarget: '2026-12-19',
      },
      {
        url: 'https://playmaker.best/es/respuestas/2026-12-20/',
        gameHref: '/es/games/club_connect.html',
        replayHref: '/es/games/club_connect_d2.html',
        navHref: '/es/respuestas/2026-12-21/',
        expectedSurface: 'answers_archive',
        expectedArchiveDate: '2026-12-20',
        expectedNavTarget: '2026-12-21',
      },
    ]) {
      const beaconCalls = [];
      const env = createRuntimeEnv({
        url: tc.url,
        consent: 'granted',
        sendBeacon: (u, b) => {
          beaconCalls.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      assert.strictEqual(
        env.doc.body.hasCaptureListener('toggle'),
        true,
        `Capture-phase toggle listener must be registered on ${tc.url}`
      );

      // page_view on dated archive includes archive_date, while hub does not
      const pv = env.fetchCalls.find((c) => c.body && c.body.eventName === 'page_view');
      assert.ok(pv, `page_view must fire on ${tc.url}`);
      if (tc.expectedArchiveDate) {
        assert.ok(
          pv.body.extraDetails.includes(`archive_date: ${tc.expectedArchiveDate}`),
          `page_view on ${tc.url} must include archive_date: ${tc.expectedArchiveDate}`
        );
      } else {
        assert.ok(
          !pv.body.extraDetails.includes('archive_date:'),
          `page_view on ${tc.url} must not include archive_date`
        );
      }

      const expectedMode = tc.gameHref.match(/games\/([\w-]+)\.html/)[1];
      const card = makeDomNode('article', { className: 'fa-acard' });
      const details = makeDomNode('details', { className: 'fa-adetails', open: true });
      const playLink = makeDomNode('a', { attrs: { href: tc.gameHref } });
      const replayLink = makeDomNode('a', { attrs: { href: tc.replayHref } });
      card.appendChild(details);
      card.appendChild(playLink);
      card.appendChild(replayLink);

      // Opening <details class="fa-adetails"> emits spoiler_reveal once
      env.fetchCalls.length = 0;
      env.gtagCalls.length = 0;
      env.doc.body.dispatchEvent('toggle', { target: details });
      const reveals = env.fetchCalls.filter((c) => c.body && c.body.eventName === 'spoiler_reveal');
      assert.strictEqual(
        reveals.length,
        1,
        `Opening fa-adetails on ${tc.url} must emit 1 spoiler_reveal`
      );
      assert.strictEqual(reveals[0].body.from_game, 'answers');
      assert.strictEqual(reveals[0].body.to_game, expectedMode);
      assert.strictEqual(reveals[0].body.target, expectedMode);
      assert.strictEqual(reveals[0].body.method, 'details_toggle');
      assert.ok(reveals[0].body.extraDetails.includes(`surface: ${tc.expectedSurface}`));
      if (tc.expectedArchiveDate) {
        assert.ok(reveals[0].body.extraDetails.includes(`archive_date: ${tc.expectedArchiveDate}`));
      }

      // Closing <details class="fa-adetails"> emits nothing
      env.fetchCalls.length = 0;
      details.open = false;
      env.doc.body.dispatchEvent('toggle', { target: details });
      assert.strictEqual(
        env.fetchCalls.length,
        0,
        `Closing fa-adetails on ${tc.url} must emit nothing`
      );

      // Opening <details class="fa-faq"> emits nothing
      const faqDetails = makeDomNode('details', { className: 'fa-faq', open: true });
      card.appendChild(faqDetails);
      env.doc.body.dispatchEvent('toggle', { target: faqDetails });
      assert.strictEqual(env.fetchCalls.length, 0, `Opening fa-faq on ${tc.url} must emit nothing`);

      // Archive replay link emits archive_replay_click with answers_archive on dated archives and answers_hub on hubs
      beaconCalls.length = 0;
      env.doc.body.dispatchEvent('click', { target: replayLink });
      assert.strictEqual(
        beaconCalls.length,
        1,
        `Replay click on ${tc.url} must dispatch via sendBeacon`
      );
      assert.strictEqual(beaconCalls[0].body.eventName, 'archive_replay_click');
      assert.strictEqual(beaconCalls[0].body.gameId, expectedMode);
      assert.ok(
        beaconCalls[0].body.extraDetails.includes(`surface: ${tc.expectedSurface}`),
        `archive_replay_click on ${tc.url} must report surface: ${tc.expectedSurface}`
      );
      if (tc.expectedArchiveDate) {
        assert.ok(
          beaconCalls[0].body.extraDetails.includes(`archive_date: ${tc.expectedArchiveDate}`),
          `archive_replay_click on ${tc.url} must include archive_date: ${tc.expectedArchiveDate}`
        );
      }

      // Dated archive navigation link emits content_cta_click via sendBeacon with target date slug
      beaconCalls.length = 0;
      const navLink = makeDomNode('a', { attrs: { href: tc.navHref } });
      env.doc.body.dispatchEvent('click', { target: navLink });
      assert.strictEqual(
        beaconCalls.length,
        1,
        `Archive nav click ${tc.navHref} must dispatch via sendBeacon`
      );
      assert.strictEqual(beaconCalls[0].body.eventName, 'content_cta_click');
      assert.strictEqual(beaconCalls[0].body.from_game, 'answers');
      assert.strictEqual(beaconCalls[0].body.target, tc.expectedNavTarget);
      assert.strictEqual(beaconCalls[0].body.method, 'archive_date_nav');
      assert.ok(beaconCalls[0].body.extraDetails.includes(`surface: ${tc.expectedSurface}`));
    }

    // 21b. Trivia hubs (EN & ES): Q&A <details> inside article.fa-qcard emits spoiler_reveal with surface: trivia_hub
    for (const [triviaUrl, gameHref, expectedMode] of [
      ['https://playmaker.best/trivia/', '/games/top_scorers.html', 'top_scorers'],
      ['https://playmaker.best/es/trivia/', '/es/games/passport_fc.html', 'passport_fc'],
    ]) {
      const env = createRuntimeEnv({ url: triviaUrl, consent: 'granted' });
      const qcard = makeDomNode('article', { className: 'fa-qcard' });
      const qlink = makeDomNode('a', { attrs: { href: gameHref } });
      const qdetails = makeDomNode('details', { open: true });
      qcard.appendChild(qlink);
      qcard.appendChild(qdetails);

      env.fetchCalls.length = 0;
      env.doc.body.dispatchEvent('toggle', { target: qdetails });
      const reveals = env.fetchCalls.filter((c) => c.body && c.body.eventName === 'spoiler_reveal');
      assert.strictEqual(
        reveals.length,
        1,
        `Opening Q&A details on ${triviaUrl} must emit 1 spoiler_reveal`
      );
      assert.strictEqual(reveals[0].body.from_game, 'trivia');
      assert.strictEqual(reveals[0].body.to_game, expectedMode);
      assert.strictEqual(reveals[0].body.target, expectedMode);
      assert.strictEqual(reveals[0].body.method, 'details_toggle');
      assert.ok(reveals[0].body.extraDetails.includes('surface: trivia_hub'));

      // Closing emits nothing; fa-faq emits nothing
      env.fetchCalls.length = 0;
      qdetails.open = false;
      env.doc.body.dispatchEvent('toggle', { target: qdetails });
      const faqDetails = makeDomNode('details', { className: 'fa-faq', open: true });
      qcard.appendChild(faqDetails);
      env.doc.body.dispatchEvent('toggle', { target: faqDetails });
      assert.strictEqual(
        env.fetchCalls.length,
        0,
        `Closing Q&A or opening fa-faq on ${triviaUrl} must emit nothing`
      );
    }

    // 21c. Lobby hero CTAs (/ and /es/) inside <main> outside breadcrumbs emit content_cta_click with to_game='lobby',
    //      while <header>, <footer>, and EN/ES breadcrumb nav links emit nothing
    for (const tc of [
      {
        url: 'https://playmaker.best/guides/daily-football-trivia-alternatives/',
        lobbyHref: '/',
        breadcrumbLabel: 'Breadcrumb',
        expectedFrom: 'guides',
        expectedGuide: 'daily-football-trivia-alternatives',
      },
      {
        url: 'https://playmaker.best/es/guias/alternativas-trivia-futbol-diaria/',
        lobbyHref: '/es/?ref=hero',
        breadcrumbLabel: 'Ruta de navegación',
        expectedFrom: 'guides',
        expectedGuide: 'alternativas-trivia-futbol-diaria',
      },
      {
        url: 'https://playmaker.best/answers/',
        lobbyHref: '/#modes',
        breadcrumbLabel: 'Breadcrumb',
        expectedFrom: 'answers',
        expectedGuide: '',
      },
    ]) {
      const beaconCalls = [];
      const env = createRuntimeEnv({
        url: tc.url,
        consent: 'granted',
        sendBeacon: (u, b) => {
          beaconCalls.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      const header = makeDomNode('header');
      const headerLink = makeDomNode('a', { attrs: { href: tc.lobbyHref } });
      header.appendChild(headerLink);

      const footer = makeDomNode('footer');
      const footerLink = makeDomNode('a', { attrs: { href: tc.lobbyHref } });
      footer.appendChild(footerLink);

      const main = makeDomNode('main');
      const crumbNav = makeDomNode('nav', { attrs: { 'aria-label': tc.breadcrumbLabel } });
      const crumbLink = makeDomNode('a', { attrs: { href: tc.lobbyHref } });
      crumbNav.appendChild(crumbLink);
      main.appendChild(crumbNav);

      const heroSection = makeDomNode('section');
      const heroLink = makeDomNode('a', { attrs: { href: tc.lobbyHref } });
      heroSection.appendChild(heroLink);
      main.appendChild(heroSection);

      // Header, footer, and breadcrumb links to / or /es/ must emit 0 events
      env.doc.body.dispatchEvent('click', { target: headerLink });
      env.doc.body.dispatchEvent('click', { target: footerLink });
      env.doc.body.dispatchEvent('click', { target: crumbLink });
      assert.strictEqual(
        beaconCalls.length,
        0,
        `Header, footer, and ${tc.breadcrumbLabel} lobby links on ${tc.url} must emit nothing`
      );

      // Hero CTA inside <main> emits content_cta_click with to_game='lobby' via sendBeacon
      env.doc.body.dispatchEvent('click', { target: heroLink });
      assert.strictEqual(
        beaconCalls.length,
        1,
        `Hero lobby CTA on ${tc.url} must dispatch via sendBeacon`
      );
      assert.strictEqual(beaconCalls[0].body.eventName, 'content_cta_click');
      assert.strictEqual(beaconCalls[0].body.from_game, tc.expectedFrom);
      assert.strictEqual(beaconCalls[0].body.to_game, 'lobby');
      assert.strictEqual(beaconCalls[0].body.target, 'lobby');
      assert.ok(
        beaconCalls[0].body.extraDetails.includes(
          `surface: ${tc.expectedFrom}_cta | cta: lobby_hero`
        ),
        `Hero lobby CTA on ${tc.url} must include surface and cta: lobby_hero`
      );
      if (tc.expectedGuide) {
        assert.ok(
          beaconCalls[0].body.extraDetails.includes(`guide: ${tc.expectedGuide}`),
          `Hero lobby CTA on ${tc.url} must include guide: ${tc.expectedGuide}`
        );
      }
    }

    console.log(
      '  ✓ Test 23 Passed: Hub & archive delegated tracking (spoiler_reveal, archive_date, archive_date_nav, lobby_hero CTAs) verified across EN/ES routes'
    );
  }

  // Helper: create a mock GAS doPost VM environment recording setValues, appendRow, Sheets v4 get/append, and LockService calls
  function createGasBatchHarness({
    withLockService = true,
    documentLockReturnsNull = false,
    tryLockResult = true,
    throwOnSetValues = false,
    throwOnAppendRow = false,
    withSheetsApi = false,
    withSheetsGet = withSheetsApi,
    throwOnSheetsAppend = false,
    throwOnSheetsGet = false,
    sheetsValuesByRange = null,
    warmCachedHeaders = null,
    warmFeedbackCachedHeaders = null,
    persistedSpreadsheetId = '',
    initialSheets = null,
  } = {}) {
    const sheets = {};
    const setValuesCalls = [];
    const appendRowCalls = [];
    const sheetsGetCalls = [];
    const sheetsAppendCalls = [];
    const lockCalls = [];
    const opOrder = [];
    const warnLogs = [];
    const cacheStore = new Map();
    const cacheTtls = new Map();
    if (persistedSpreadsheetId) {
      cacheStore.set('sheet_spreadsheet_id_v1', JSON.stringify({ id: persistedSpreadsheetId }));
    }
    if (Array.isArray(warmCachedHeaders)) {
      cacheStore.set('sheet_headers_v17_events', JSON.stringify(warmCachedHeaders));
    }
    if (Array.isArray(warmFeedbackCachedHeaders)) {
      cacheStore.set('sheet_headers_v1_feedback', JSON.stringify(warmFeedbackCachedHeaders));
    }
    let openByIdCalls = 0;
    let getDocumentLockCalls = 0;
    let getScriptLockCalls = 0;

    function makeSheet(name, seedRows = []) {
      const rows = seedRows.map((r) => r.slice());
      return {
        _name: name,
        _rows: rows,
        getLastRow: () => rows.length,
        getLastColumn: () => {
          opOrder.push('sheet.getLastColumn');
          return rows.length > 0 ? rows[0].length : 0;
        },
        getRange: (r, c, numRows = 1, numCols = 1) => ({
          getValues: () => {
            const out = [];
            for (let i = 0; i < numRows; i++) {
              const row = rows[r - 1 + i] || [];
              out.push(row.slice(c - 1, c - 1 + numCols));
            }
            return out;
          },
          setValue(val) {
            if (!rows[r - 1]) {
              rows[r - 1] = [];
            }
            rows[r - 1][c - 1] = val;
            return this;
          },
          setValues: (vals) => {
            opOrder.push('sheet.setValues');
            if (throwOnSetValues && r > 1) {
              throw new Error('Simulated setValues failure');
            }
            setValuesCalls.push({ sheet: name, startRow: r, startCol: c, numRows, numCols, vals });
            for (let i = 0; i < vals.length; i++) {
              rows[r - 1 + i] = vals[i].slice();
            }
          },
          setFontWeight() {
            return this;
          },
          setBackground() {
            return this;
          },
          setFontColor() {
            return this;
          },
        }),
        setFrozenRows: () => {},
        appendRow: (row) => {
          opOrder.push('sheet.appendRow');
          if (throwOnAppendRow && row[0] !== 'Timestamp') {
            throw new Error('Simulated appendRow failure');
          }
          appendRowCalls.push({ sheet: name, row });
          rows.push(row.slice());
        },
      };
    }

    if (initialSheets && typeof initialSheets === 'object') {
      for (const [sheetName, seedRows] of Object.entries(initialSheets)) {
        sheets[sheetName] = makeSheet(sheetName, seedRows);
      }
    }

    const mockSpreadsheet = {
      getId: () => persistedSpreadsheetId || 'mock-sheet-id',
      getSheetByName: (name) => sheets[name] || null,
      insertSheet: (name) => {
        sheets[name] = makeSheet(name);
        return sheets[name];
      },
    };

    const mockConsole = {
      log: (...args) => console.log(...args),
      error: (...args) => console.error(...args),
      warn: (...args) => {
        warnLogs.push(args.map((a) => String(a)).join(' '));
      },
    };

    const sheetsValuesMock = {};
    if (withSheetsApi) {
      sheetsValuesMock.append = (resource, spreadsheetId, range, options) => {
        opOrder.push('Sheets.Values.append');
        if (throwOnSheetsAppend) {
          throw new Error('Simulated Sheets v4 append failure');
        }
        sheetsAppendCalls.push({ resource, spreadsheetId, range, options });
      };
      if (withSheetsGet) {
        sheetsValuesMock.get = (spreadsheetId, range) => {
          opOrder.push('Sheets.Values.get');
          sheetsGetCalls.push({ spreadsheetId, range });
          if (throwOnSheetsGet) {
            throw new Error('Simulated Sheets v4 get failure');
          }
          const vals =
            sheetsValuesByRange && Object.prototype.hasOwnProperty.call(sheetsValuesByRange, range)
              ? sheetsValuesByRange[range]
              : [];
          return { values: Array.isArray(vals) ? vals.map((r) => r.slice()) : [] };
        };
      }
    }

    const sandbox = {
      console: mockConsole,
      Date,
      Math,
      JSON,
      SpreadsheetApp: {
        getActiveSpreadsheet: () => {
          opOrder.push('SpreadsheetApp.open');
          openByIdCalls += 1;
          return mockSpreadsheet;
        },
        openById: () => {
          opOrder.push('SpreadsheetApp.open');
          openByIdCalls += 1;
          return mockSpreadsheet;
        },
      },
      ContentService: {
        MimeType: { JSON: 'application/json' },
        createTextOutput: (txt) => ({
          _text: txt,
          setMimeType() {
            return this;
          },
        }),
      },
      CacheService: {
        getScriptCache: () => ({
          get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
          put: (k, v, ttl) => {
            cacheStore.set(k, v);
            if (ttl !== undefined) {
              cacheTtls.set(k, ttl);
            }
          },
        }),
      },
      ...(withSheetsApi
        ? {
            Sheets: {
              Spreadsheets: {
                Values: sheetsValuesMock,
              },
            },
          }
        : {}),
      ...(withLockService
        ? {
            LockService: {
              getDocumentLock: () => {
                getDocumentLockCalls += 1;
                if (documentLockReturnsNull) {
                  return null;
                }
                return {
                  tryLock: (ms) => {
                    opOrder.push('LockService.tryLock');
                    lockCalls.push({ op: 'tryLock', ms, lockType: 'document' });
                    return Boolean(tryLockResult);
                  },
                  waitLock: (ms) => lockCalls.push({ op: 'waitLock', ms, lockType: 'document' }),
                  releaseLock: () => {
                    opOrder.push('LockService.releaseLock');
                    lockCalls.push({ op: 'releaseLock', lockType: 'document' });
                  },
                };
              },
              getScriptLock: () => {
                getScriptLockCalls += 1;
                return {
                  tryLock: (ms) => {
                    opOrder.push('LockService.tryLock');
                    lockCalls.push({ op: 'tryLock', ms, lockType: 'script' });
                    return Boolean(tryLockResult);
                  },
                  waitLock: (ms) => lockCalls.push({ op: 'waitLock', ms, lockType: 'script' }),
                  releaseLock: () => {
                    opOrder.push('LockService.releaseLock');
                    lockCalls.push({ op: 'releaseLock', lockType: 'script' });
                  },
                };
              },
            },
          }
        : {}),
    };
    const ctx = vm.createContext(sandbox);
    vm.runInContext(
      GAS_CODE +
        '\nthis.doPost = doPost;\nthis.ensureEventsHeaders = ensureEventsHeaders;\nthis.SHEET_HEADERS_CACHE_KEY_EVENTS = SHEET_HEADERS_CACHE_KEY_EVENTS;',
      ctx
    );

    return {
      sandbox: ctx,
      post(payloadObj) {
        const res = ctx.doPost({ postData: { contents: JSON.stringify(payloadObj) } });
        return JSON.parse(res._text);
      },
      sheets,
      setValuesCalls,
      appendRowCalls,
      sheetsGetCalls,
      sheetsAppendCalls,
      lockCalls,
      opOrder,
      warnLogs,
      cacheStore,
      cacheTtls,
      getOpenByIdCalls: () => openByIdCalls,
      getDocumentLockCalls: () => getDocumentLockCalls,
      getScriptLockCalls: () => getScriptLockCalls,
    };
  }

  // ── Test 24: Outbound analytics batching (16-event daily puzzle, count/timer/byte thresholds, immediate gtag) ──
  {
    // 24a. 16-event 11-guess daily puzzle emits <= 3 HTTP POSTs and writes all 16 rows via setValues
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/games/linem_up.html',
      consent: 'granted',
      rawBatch: true,
    });
    // page_view is buffered on load (event #1)
    assert.strictEqual(
      env.rawFetchCalls.length,
      0,
      'page_view must buffer in outbound batch queue until flush threshold'
    );

    // 11 guesses (first guess auto-emits game_start = event #2, guesses #1..#11 = events #3..#13)
    for (let i = 1; i <= 11; i++) {
      env.FootyUI.trackGuess({
        guess: `Player ${i}`,
        isCorrect: i % 2 === 0,
        score: Math.floor(i / 2),
        maxScore: 11,
      });
    }
    // At event #10 (page_view + game_start + 8 guesses), count threshold must have flushed batch 1
    assert.strictEqual(
      env.rawFetchCalls.length,
      1,
      'Reaching 10 buffered events must flush batch 1 automatically'
    );
    assert.strictEqual(env.rawFetchCalls[0].body.type, 'analytics_batch');
    assert.strictEqual(env.rawFetchCalls[0].body.action, 'analytics_batch');
    assert.strictEqual(env.rawFetchCalls[0].body.events.length, 10);

    // Events #14, #15, #16: hint, skip, game_end (flush trigger)
    env.FootyUI.trackHint({ step: 1 });
    env.FootyUI.trackSkip({ step: 2 });
    env.FootyUI.trackGameEnd({ won: true, outcome: 'win', score: 11, maxScore: 11, lives: 3 });

    assert.ok(
      env.rawFetchCalls.length <= 3,
      `16-event 11-guess puzzle must emit <= 3 HTTP POSTs (got ${env.rawFetchCalls.length})`
    );
    assert.strictEqual(
      env.rawFetchCalls.length,
      2,
      '16-event puzzle ending in game_end should emit 2 batched HTTP POSTs (10 + 6)'
    );

    // Feed every POST directly into GAS doPost and verify all 16 rows are written via setValues
    const gas = createGasBatchHarness();
    let totalWritten = 0;
    for (const req of env.rawFetchCalls) {
      assert.strictEqual(req.body.type, 'analytics_batch');
      assert.strictEqual(req.body.action, 'analytics_batch');
      const result = gas.post(req.body);
      assert.strictEqual(result.status, 'success');
      totalWritten += result.written;
    }
    assert.strictEqual(totalWritten, 16, 'GAS analytics_batch must write all 16 events');
    const dataAppendRows = gas.appendRowCalls.filter((c) => c.row[0] !== 'Timestamp');
    assert.strictEqual(
      dataAppendRows.length,
      0,
      'analytics_batch must use setValues instead of appendRow for event rows'
    );
    const dataSetValues = gas.setValuesCalls.filter((c) => c.sheet === 'Events' && c.startRow > 1);
    assert.strictEqual(dataSetValues.length, 2, '2 batches must execute 2 setValues data writes');
    assert.strictEqual(
      gas.sheets.Events._rows.length,
      17,
      'Events sheet must contain 1 header row + 16 event rows'
    );

    // GA4 gtag must have received all 15 non-page_view events immediately
    const gtagEvents = env.gtagCalls.filter((c) => c[0] === 'event').map((c) => c[1]);
    assert.strictEqual(
      gtagEvents.length,
      15,
      'gtag must receive all 15 non-page_view events immediately regardless of batching'
    );
    assert.strictEqual(gtagEvents[0], 'game_start');
    assert.strictEqual(gtagEvents[gtagEvents.length - 1], 'game_end');

    // 24b. 5000 ms timer flush
    const timerEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/top_transfers.html',
      consent: 'granted',
      rawBatch: true,
    });
    timerEnv.FootyUI.trackEvent('share', { method: 'clipboard' });
    assert.strictEqual(
      timerEnv.rawFetchCalls.length,
      0,
      'Buffered events must wait for 5000ms timer'
    );
    timerEnv.advanceTimers(4999);
    assert.strictEqual(timerEnv.rawFetchCalls.length, 0, 'Timer must not flush before 5000ms');
    timerEnv.advanceTimers(1);
    assert.strictEqual(timerEnv.rawFetchCalls.length, 1, 'Timer must flush at 5000ms');
    assert.deepStrictEqual(
      timerEnv.rawFetchCalls[0].body.events.map((e) => e.eventName),
      ['page_view', 'share']
    );

    // 24c. 50 KB payload byte-cap chunking keeps every POST strictly under 50 KB
    const byteEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/club_connect.html',
      consent: 'granted',
      rawBatch: true,
    });
    const bigDetails = 'x'.repeat(22000);
    byteEnv.FootyUI.trackEvent('how_to_play_close', { extraDetails: bigDetails });
    byteEnv.FootyUI.trackEvent('how_to_play_close', { extraDetails: bigDetails });
    byteEnv.FootyUI.trackEvent('how_to_play_close', { extraDetails: bigDetails });
    byteEnv.FootyUI.flushAnalyticsBatch();
    assert.ok(
      byteEnv.rawFetchCalls.length >= 2,
      'Large payloads exceeding 50 KB must split across multiple batches'
    );
    let totalEventsSent = 0;
    for (const req of byteEnv.rawFetchCalls) {
      const byteLen = Buffer.byteLength(req.rawBody, 'utf8');
      assert.ok(
        byteLen <= 50000,
        `Every serialized batch payload must be <= 50000 bytes (got ${byteLen})`
      );
      totalEventsSent += req.body.events.length;
    }
    assert.strictEqual(totalEventsSent, 4, 'Splitting by byte cap must not drop any events');

    console.log(
      '  ✓ Test 24 Passed: Outbound batch queue (16-event daily puzzle <= 3 POSTs + setValues, 10-event count, 5000ms timer, 50KB split, immediate gtag)'
    );
  }

  // ── Test 25: 20-event pre-consent queue + cookie_consent_decision flushes in 1 HTTP POST + 1 setValues (21 rows) ──
  {
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/games/top_scorers.html',
      consent: null,
      rawBatch: true,
    });
    // Load queued page_view (1). Queue 19 more pre-consent events (game_start + 18 guesses = 20 total).
    for (let i = 1; i <= 18; i++) {
      env.FootyUI.trackGuess({ guess: `Scorer ${i}`, isCorrect: true, score: i, maxScore: 20 });
    }
    assert.strictEqual(env.rawFetchCalls.length, 0, 'Pre-consent events must emit 0 HTTP POSTs');

    // Grant consent -> flushes 20 pre-consent events + cookie_consent_decision in 1 HTTP POST
    env.FootyConsent.setConsent('granted');
    assert.strictEqual(
      env.rawFetchCalls.length,
      1,
      'Granting consent with 20 queued pre-consent events must emit exactly 1 HTTP POST'
    );
    const batch = env.rawFetchCalls[0].body;
    assert.strictEqual(batch.type, 'analytics_batch');
    assert.strictEqual(batch.action, 'analytics_batch');
    assert.strictEqual(
      batch.events.length,
      21,
      'Single consent-grant batch must contain 20 pre-consent events + cookie_consent_decision'
    );
    assert.strictEqual(batch.events[0].eventName, 'page_view');
    assert.strictEqual(batch.events[20].eventName, 'cookie_consent_decision');

    const gas = createGasBatchHarness();
    const res = gas.post(batch);
    assert.strictEqual(res.status, 'success');
    assert.strictEqual(res.written, 21);
    const dataWrites = gas.setValuesCalls.filter((c) => c.sheet === 'Events' && c.startRow > 1);
    assert.strictEqual(dataWrites.length, 1, 'All 21 rows must be written in 1 setValues call');
    assert.strictEqual(dataWrites[0].numRows, 21);
    const consentDataAppendRows = gas.appendRowCalls.filter((c) => c.row[0] !== 'Timestamp');
    assert.strictEqual(consentDataAppendRows.length, 0);

    console.log(
      '  ✓ Test 25 Passed: 20-event pre-consent queue + cookie_consent_decision flushes in 1 HTTP POST and 1 setValues (21 rows)'
    );
  }

  // ── Test 26: visibilitychange/pagehide sendBeacon + fetch keepalive fallback & setConsent("denied") queue clearing ──
  {
    // 26a. visibilitychange (visible ignored, hidden flushes via sendBeacon and clears queue)
    const beaconCalls = [];
    const visEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/linem_up.html',
      consent: 'granted',
      rawBatch: true,
      sendBeacon: (u, bodyStr) => {
        beaconCalls.push({ url: u, rawBody: bodyStr, body: JSON.parse(bodyStr) });
        return true;
      },
    });
    visEnv.FootyUI.trackEvent('display_setting_toggle', { target: 'dark_mode' });
    assert.strictEqual(beaconCalls.length, 0);

    visEnv.doc.visibilityState = 'visible';
    visEnv.doc.dispatchDocumentEvent('visibilitychange', {});
    assert.strictEqual(beaconCalls.length, 0, 'visibilitychange while visible must not flush');

    visEnv.doc.visibilityState = 'hidden';
    visEnv.doc.dispatchDocumentEvent('visibilitychange', {});
    assert.strictEqual(beaconCalls.length, 1, 'visibilitychange hidden must flush via sendBeacon');
    assert.strictEqual(beaconCalls[0].body.type, 'analytics_batch');
    assert.deepStrictEqual(
      beaconCalls[0].body.events.map((e) => e.eventName),
      ['page_view', 'display_setting_toggle']
    );

    // Subsequent pagehide with empty queue must emit nothing
    visEnv.win.dispatchWindowEvent('pagehide', {});
    assert.strictEqual(beaconCalls.length, 1, 'Queue must be empty after visibilitychange flush');

    // 26b. pagehide flushes buffered events via sendBeacon
    visEnv.FootyUI.trackEvent('how_to_play_close', { method: 'button' });
    visEnv.win.dispatchWindowEvent('pagehide', {});
    assert.strictEqual(beaconCalls.length, 2, 'pagehide must flush buffered events via sendBeacon');
    assert.deepStrictEqual(
      beaconCalls[1].body.events.map((e) => e.eventName),
      ['how_to_play_close']
    );

    // 26c. pagehide falls back to fetch(mode: 'cors', keepalive: true) when sendBeacon is absent
    const fallbackEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/linem_up.html',
      consent: 'granted',
      rawBatch: true,
    });
    fallbackEnv.win.dispatchWindowEvent('pagehide', {});
    assert.strictEqual(
      fallbackEnv.rawFetchCalls.length,
      1,
      'pagehide without sendBeacon must fall back to fetch'
    );
    assert.strictEqual(fallbackEnv.rawFetchCalls[0].opts.mode, 'cors');
    assert.strictEqual(fallbackEnv.rawFetchCalls[0].opts.keepalive, true);
    assert.strictEqual(fallbackEnv.rawFetchCalls[0].body.type, 'analytics_batch');

    // 26d. setConsent('denied') while events are buffered clears queue, cancels timer, emits 0 HTTP requests
    const denyEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/linem_up.html',
      consent: 'granted',
      rawBatch: true,
    });
    denyEnv.FootyUI.trackHint({ step: 1 });
    assert.strictEqual(
      denyEnv.getActiveTimerCount(5000),
      1,
      '5000ms analytics flush timer should be scheduled while buffered'
    );
    denyEnv.FootyConsent.setConsent('denied');
    assert.strictEqual(
      denyEnv.rawFetchCalls.length,
      0,
      'Denying consent while events are buffered must emit 0 HTTP requests'
    );
    assert.strictEqual(
      denyEnv.getActiveTimerCount(5000),
      0,
      'Denying consent must cancel the pending 5000ms analytics flush timer'
    );
    denyEnv.advanceTimers(10000);
    denyEnv.win.dispatchWindowEvent('pagehide', {});
    assert.strictEqual(
      denyEnv.rawFetchCalls.length,
      0,
      'No buffered events may flush after consent is denied'
    );

    console.log(
      '  ✓ Test 26 Passed: visibilitychange/pagehide flush via sendBeacon (with keepalive fetch fallback) and setConsent("denied") clears buffered queue'
    );
  }

  // ── Test 27: google-apps-script.js analytics_batch server contract & legacy compatibility ──
  {
    const gas = createGasBatchHarness({ withLockService: true });
    const nowIso = new Date().toISOString();
    const staleIso = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();

    // 27a. URL validation, formula sanitization, and timestamp validation in analytics_batch
    const mixedRes = gas.post({
      type: 'analytics_batch',
      action: 'analytics_batch',
      events: [
        {
          type: 'event',
          eventName: 'guess',
          gameId: 'linem_up',
          url: 'https://playmaker.best/games/linem_up.html',
          guess: '=SUM(A1:A5)',
          timestamp: nowIso,
        },
        {
          type: 'event',
          eventName: 'guess',
          gameId: 'linem_up',
          url: 'https://evil.example/games/linem_up.html',
          guess: 'Blocked Host',
        },
        {
          type: 'event',
          eventName: 'guess',
          gameId: 'linem_up',
          url: 'https://playmaker.best/templates/game.html',
          guess: 'Blocked Template Dir',
        },
        {
          type: 'event',
          eventName: 'guess',
          gameId: 'linem_up',
          url: 'https://playmaker.best/games/foo_template.html',
          guess: 'Blocked Template Suffix',
        },
        {
          type: 'event',
          eventName: 'hint',
          gameId: 'linem_up',
          url: 'https://playmaker.best/es/games/linem_up.html',
          timestamp: staleIso,
        },
      ],
    });
    assert.strictEqual(mixedRes.status, 'success');
    assert.strictEqual(mixedRes.written, 2, 'Only 2 valid production events should be written');
    assert.strictEqual(
      gas.sheets.Events._rows.length,
      3,
      'Events sheet should contain 1 header row + 2 valid event rows (3 invalid/template skipped)'
    );
    assert.strictEqual(
      gas.lockCalls.filter((c) => c.op === 'tryLock').length,
      1,
      'LockService.getDocumentLock().tryLock must guard batch write'
    );
    assert.strictEqual(
      gas.lockCalls.filter((c) => c.op === 'releaseLock').length,
      1,
      'LockService lock must be released after batch write'
    );
    const writtenRow1 = gas.sheets.Events._rows[1];
    const writtenRow2 = gas.sheets.Events._rows[2];
    const headers = gas.sheets.Events._rows[0];
    assert.strictEqual(
      writtenRow1[headers.indexOf('Guess')],
      "'=SUM(A1:A5)",
      'Formula injection must be sanitized in analytics_batch rows'
    );
    assert.strictEqual(
      writtenRow1[headers.indexOf('Timestamp')],
      nowIso,
      'Valid recent client timestamp must be preserved'
    );
    assert.notStrictEqual(
      writtenRow2[headers.indexOf('Timestamp')],
      staleIso,
      'Stale >24h client timestamp must be replaced by server timestamp'
    );

    // 27b. Server-side 50-event cap
    const capGas = createGasBatchHarness({ withLockService: true });
    const sixtyFive = Array.from({ length: 65 }, (_, idx) => ({
      type: 'event',
      eventName: 'guess',
      gameId: 'top_transfers',
      url: 'https://playmaker.best/games/top_transfers.html',
      guess: `P${idx + 1}`,
    }));
    const capRes = capGas.post({
      type: 'analytics_batch',
      action: 'analytics_batch',
      events: sixtyFive,
    });
    assert.strictEqual(capRes.status, 'success');
    assert.strictEqual(capRes.written, 50, 'Server must cap analytics_batch at 50 events');
    assert.strictEqual(capGas.sheets.Events._rows.length, 51, '1 header row + 50 capped rows');

    // 27c. Empty / all-invalid batch is ignored cleanly without writing
    const emptyRes = capGas.post({
      type: 'analytics_batch',
      action: 'analytics_batch',
      events: [],
    });
    assert.strictEqual(emptyRes.status, 'ignored');

    // 27d. Lock release in finally when setValues throws
    const throwGas = createGasBatchHarness({ withLockService: true, throwOnSetValues: true });
    const errRes = throwGas.post({
      type: 'analytics_batch',
      action: 'analytics_batch',
      events: [
        {
          type: 'event',
          eventName: 'page_view',
          gameId: 'linem_up',
          url: 'https://playmaker.best/games/linem_up.html',
        },
      ],
    });
    assert.strictEqual(errRes.status, 'error');
    assert.strictEqual(
      throwGas.lockCalls.filter((c) => c.op === 'releaseLock').length,
      1,
      'Lock must still be released in finally when setValues throws'
    );

    // 27e. Graceful fallback when LockService is absent in offline VM
    const noLockGas = createGasBatchHarness({ withLockService: false });
    const noLockRes = noLockGas.post({
      type: 'analytics_batch',
      action: 'analytics_batch',
      events: [
        {
          type: 'event',
          eventName: 'page_view',
          gameId: 'linem_up',
          url: 'https://playmaker.best/games/linem_up.html',
        },
      ],
    });
    assert.strictEqual(noLockRes.status, 'success');
    assert.strictEqual(noLockRes.written, 1);

    // 27f. Legacy single-event { type: 'event' } and { type: 'feedback' } remain preserved
    const legacyGas = createGasBatchHarness({ withLockService: true });
    const legacyEventRes = legacyGas.post({
      type: 'event',
      eventName: 'page_view',
      gameId: 'linem_up',
      url: 'https://playmaker.best/games/linem_up.html',
    });
    assert.strictEqual(legacyEventRes.status, 'success');
    assert.strictEqual(
      legacyGas.appendRowCalls.filter((c) => c.sheet === 'Events' && c.row[0] !== 'Timestamp')
        .length,
      1,
      'Legacy single-event payload must still append 1 row via appendRow'
    );

    const legacyFeedbackRes = legacyGas.post({
      type: 'feedback',
      gameId: 'linem_up',
      category: 'bug',
      message: 'Test feedback',
      url: 'https://playmaker.best/games/linem_up.html',
    });
    assert.strictEqual(legacyFeedbackRes.status, 'success');
    assert.strictEqual(
      legacyGas.appendRowCalls.filter((c) => c.sheet === 'Feedback' && c.row[0] !== 'Timestamp')
        .length,
      1,
      'Legacy feedback payload must still append 1 row to Feedback sheet'
    );

    // 27g. Sheets API v4 fast batch append on warm header cache (no SpreadsheetApp open, no DocumentLock)
    const warmHeaders = gas.sheets.Events._rows[0].slice();
    const fastGas = createGasBatchHarness({
      withLockService: true,
      withSheetsApi: true,
      warmCachedHeaders: warmHeaders,
      persistedSpreadsheetId: 'sheet-v4-fast-id',
    });
    const fastRes = fastGas.post({
      type: 'analytics_batch',
      action: 'analytics_batch',
      events: [
        {
          type: 'event',
          eventName: 'game_end',
          gameId: 'linem_up',
          url: 'https://playmaker.best/games/linem_up.html',
          outcome: 'win',
          outcome_reason: 'all_correct',
          solve_time_sec: 54,
          is_replay: false,
          cached_game_count: 0,
          guess: '=1+1',
        },
        {
          type: 'event',
          eventName: 'challenge_completed',
          gameId: 'linem_up',
          url: 'https://playmaker.best/games/linem_up.html',
          outcome: 'win',
          solve_time_sec: 54,
          challenger_solve_time_sec: 72,
          tie_breaker: 'solve_time',
        },
      ],
    });
    assert.strictEqual(fastRes.status, 'success');
    assert.strictEqual(fastRes.written, 2);
    assert.strictEqual(
      fastGas.sheetsGetCalls.length,
      0,
      'Warm cache hit must make 0 Sheets.Spreadsheets.Values.get calls'
    );
    assert.strictEqual(
      fastGas.sheetsAppendCalls.length,
      1,
      'Warm cache hit must append multi-row batch via Sheets.Spreadsheets.Values.append'
    );
    assert.strictEqual(fastGas.sheetsAppendCalls[0].spreadsheetId, 'sheet-v4-fast-id');
    assert.strictEqual(fastGas.sheetsAppendCalls[0].range, "'Events'!A1");
    assert.strictEqual(fastGas.sheetsAppendCalls[0].options.valueInputOption, 'RAW');
    assert.strictEqual(fastGas.sheetsAppendCalls[0].options.insertDataOption, 'INSERT_ROWS');
    assert.strictEqual(fastGas.sheetsAppendCalls[0].resource.values.length, 2);
    assert.strictEqual(
      fastGas.getOpenByIdCalls(),
      0,
      'Warm Sheets v4 batch append must not open SpreadsheetApp'
    );
    assert.strictEqual(
      fastGas.getDocumentLockCalls(),
      0,
      'Warm Sheets v4 batch append must not call LockService.getDocumentLock()'
    );
    assert.strictEqual(
      fastGas.lockCalls.length,
      0,
      'Warm Sheets v4 batch append must not acquire DocumentLock'
    );
    const fastRow0 = fastGas.sheetsAppendCalls[0].resource.values[0];
    const fastRow1 = fastGas.sheetsAppendCalls[0].resource.values[1];
    assert.strictEqual(fastRow0[warmHeaders.indexOf('Solve Time Sec')], 54);
    assert.strictEqual(fastRow0[warmHeaders.indexOf('Outcome Reason')], 'all_correct');
    assert.strictEqual(fastRow0[warmHeaders.indexOf('Is Replay')], false);
    assert.strictEqual(fastRow0[warmHeaders.indexOf('Cached Game Count')], 0);
    assert.strictEqual(fastRow0[warmHeaders.indexOf('Guess')], "'=1+1");
    assert.strictEqual(fastRow1[warmHeaders.indexOf('Challenger Solve Time Sec')], 72);
    assert.strictEqual(fastRow1[warmHeaders.indexOf('Tie Breaker')], 'solve_time');

    // 27h. Fallback on Sheets v4 error acquires DocumentLock BEFORE ensureEventsHeaders and setValues
    const fallbackGas = createGasBatchHarness({
      withLockService: true,
      withSheetsApi: true,
      throwOnSheetsAppend: true,
      warmCachedHeaders: warmHeaders,
      persistedSpreadsheetId: 'sheet-v4-fallback-id',
    });
    const fbRes = fallbackGas.post({
      type: 'analytics_batch',
      action: 'analytics_batch',
      events: [
        {
          type: 'event',
          eventName: 'game_end',
          gameId: 'linem_up',
          url: 'https://playmaker.best/games/linem_up.html',
          solve_time_sec: 33,
        },
      ],
    });
    assert.strictEqual(fbRes.status, 'success');
    assert.strictEqual(fbRes.written, 1);
    const tryLockIdx = fallbackGas.opOrder.indexOf('LockService.tryLock');
    const openIdx = fallbackGas.opOrder.indexOf('SpreadsheetApp.open');
    const setValuesIdx = fallbackGas.opOrder.indexOf('sheet.setValues');
    const releaseIdx = fallbackGas.opOrder.indexOf('LockService.releaseLock');
    assert.ok(tryLockIdx !== -1, 'Fallback must call DocumentLock.tryLock');
    assert.ok(
      tryLockIdx < openIdx && openIdx < setValuesIdx && setValuesIdx < releaseIdx,
      `Fallback must acquire DocumentLock before opening sheet/ensureEventsHeaders/setValues and release after (got ${JSON.stringify(fallbackGas.opOrder)})`
    );
    assert.ok(
      fallbackGas.warnLogs.some((msg) => msg.includes('Sheets v4 fast batch append failed')),
      'Fallback on Sheets v4 append error must log a warning'
    );

    // 27i. Cold-cache analytics_batch with complete Events Row 1 warms cache via 1 Values.get,
    //      appends via 1 Values.append (0 SpreadsheetApp, 0 DocumentLock), and subsequent batch makes 0 Values.get
    const coldGas = createGasBatchHarness({
      withLockService: true,
      withSheetsApi: true,
      persistedSpreadsheetId: 'sheet-v4-cold-id',
      sheetsValuesByRange: {
        "'Events'!1:1": [warmHeaders],
      },
    });
    assert.strictEqual(
      coldGas.cacheStore.has('sheet_headers_v17_events'),
      false,
      'Precondition: Events header cache must start cold'
    );
    const coldRes1 = coldGas.post({
      type: 'analytics_batch',
      action: 'analytics_batch',
      events: [
        {
          type: 'event',
          eventName: 'game_start',
          gameId: 'linem_up',
          url: 'https://playmaker.best/games/linem_up.html',
          entry_source: 'daily_hub',
        },
        {
          type: 'event',
          eventName: 'guess',
          gameId: 'linem_up',
          url: 'https://playmaker.best/games/linem_up.html',
          guess: '=HYPERLINK("http://bad")',
        },
      ],
    });
    assert.strictEqual(coldRes1.status, 'success');
    assert.strictEqual(coldRes1.written, 2);
    assert.strictEqual(
      coldGas.sheetsGetCalls.length,
      1,
      'Cold-cache analytics_batch must call Values.get once'
    );
    assert.deepStrictEqual(coldGas.sheetsGetCalls[0], {
      spreadsheetId: 'sheet-v4-cold-id',
      range: "'Events'!1:1",
    });
    assert.strictEqual(
      coldGas.sheetsAppendCalls.length,
      1,
      'Cold-cache analytics_batch must call Values.append once'
    );
    assert.strictEqual(coldGas.sheetsAppendCalls[0].range, "'Events'!A1");
    assert.strictEqual(coldGas.sheetsAppendCalls[0].options.valueInputOption, 'RAW');
    assert.strictEqual(coldGas.sheetsAppendCalls[0].options.insertDataOption, 'INSERT_ROWS');
    assert.strictEqual(coldGas.sheetsAppendCalls[0].resource.values.length, 2);
    assert.strictEqual(
      coldGas.sheetsAppendCalls[0].resource.values[0][warmHeaders.indexOf('Entry Source')],
      'daily_hub'
    );
    assert.strictEqual(
      coldGas.sheetsAppendCalls[0].resource.values[1][warmHeaders.indexOf('Guess')],
      '\'=HYPERLINK("http://bad")'
    );
    assert.strictEqual(
      coldGas.getOpenByIdCalls(),
      0,
      'Cold-cache valid-schema analytics_batch must make 0 SpreadsheetApp calls'
    );
    assert.strictEqual(
      coldGas.getDocumentLockCalls(),
      0,
      'Cold-cache valid-schema analytics_batch must make 0 LockService.getDocumentLock() calls'
    );
    assert.deepStrictEqual(
      JSON.parse(coldGas.cacheStore.get('sheet_headers_v17_events')),
      Array.from(warmHeaders),
      'Cold-cache warming must repopulate SHEET_HEADERS_CACHE_KEY_EVENTS'
    );
    assert.strictEqual(
      coldGas.cacheTtls.get('sheet_headers_v17_events'),
      21600,
      'Cold-cache warming must cache Events headers for 21600s'
    );

    // Steady-state warm batch immediately after cold warming: 0 Values.get, +1 Values.append, 0 SpreadsheetApp, 0 DocumentLock
    const coldRes2 = coldGas.post({
      type: 'analytics_batch',
      action: 'analytics_batch',
      events: [
        {
          type: 'event',
          eventName: 'game_end',
          gameId: 'linem_up',
          url: 'https://playmaker.best/games/linem_up.html',
          outcome: 'win',
        },
      ],
    });
    assert.strictEqual(coldRes2.status, 'success');
    assert.strictEqual(coldRes2.written, 1);
    assert.strictEqual(
      coldGas.sheetsGetCalls.length,
      1,
      'Steady-state batch after cold-cache warming must make 0 additional Values.get calls'
    );
    assert.strictEqual(coldGas.sheetsAppendCalls.length, 2);
    assert.strictEqual(coldGas.getOpenByIdCalls(), 0);
    assert.strictEqual(coldGas.getDocumentLockCalls(), 0);

    // 27j. Cold-cache analytics_batch against legacy sheet missing expectedCols:
    //      must NOT call Values.append; must fall back to SpreadsheetApp + DocumentLock + ensureEventsHeaders() migration
    const legacyIncompleteHeaders = warmHeaders.slice(0, warmHeaders.length - 2);
    const legacySchemaGas = createGasBatchHarness({
      withLockService: true,
      withSheetsApi: true,
      persistedSpreadsheetId: 'sheet-v4-legacy-id',
      sheetsValuesByRange: {
        "'Events'!1:1": [legacyIncompleteHeaders],
      },
      initialSheets: {
        Events: [legacyIncompleteHeaders],
      },
    });
    const legacySchemaRes = legacySchemaGas.post({
      type: 'analytics_batch',
      action: 'analytics_batch',
      events: [
        {
          type: 'event',
          eventName: 'game_end',
          gameId: 'linem_up',
          url: 'https://playmaker.best/games/linem_up.html',
          challenge_id: 'oc_legacy1',
          entry_source: 'challenge_link',
        },
      ],
    });
    assert.strictEqual(legacySchemaRes.status, 'success');
    assert.strictEqual(legacySchemaRes.written, 1);
    assert.strictEqual(
      legacySchemaGas.sheetsGetCalls.length,
      1,
      'Legacy cold-cache batch should inspect Row 1 via Values.get'
    );
    assert.strictEqual(
      legacySchemaGas.sheetsAppendCalls.length,
      0,
      'Legacy cold-cache batch missing expectedCols must NOT call Values.append before migration'
    );
    assert.strictEqual(
      legacySchemaGas.getOpenByIdCalls(),
      1,
      'Legacy cold-cache batch must fall back to SpreadsheetApp'
    );
    assert.strictEqual(
      legacySchemaGas.getDocumentLockCalls(),
      1,
      'Legacy cold-cache batch fallback must acquire DocumentLock'
    );
    assert.strictEqual(
      legacySchemaGas.setValuesCalls.length,
      1,
      'Legacy cold-cache batch fallback must write via setValues()'
    );
    assert.strictEqual(
      legacySchemaGas.sheets.Events._rows[0].length,
      warmHeaders.length,
      'Legacy sheet Row 1 must be migrated by ensureEventsHeaders() with missing columns appended'
    );
    assert.strictEqual(
      legacySchemaGas.sheets.Events._rows[1][warmHeaders.indexOf('Challenge ID')],
      'oc_legacy1'
    );
    assert.strictEqual(
      legacySchemaGas.sheets.Events._rows[1][warmHeaders.indexOf('Entry Source')],
      'challenge_link'
    );

    // 27k. Cold-cache Values.get error logs warning and falls back to SpreadsheetApp + DocumentLock without dropping events
    const getErrGas = createGasBatchHarness({
      withLockService: true,
      withSheetsApi: true,
      throwOnSheetsGet: true,
      persistedSpreadsheetId: 'sheet-v4-geterr-id',
    });
    const getErrRes = getErrGas.post({
      type: 'analytics_batch',
      action: 'analytics_batch',
      events: [
        {
          type: 'event',
          eventName: 'page_view',
          gameId: 'linem_up',
          url: 'https://playmaker.best/games/linem_up.html',
        },
      ],
    });
    assert.strictEqual(getErrRes.status, 'success');
    assert.strictEqual(getErrRes.written, 1);
    assert.strictEqual(getErrGas.sheetsGetCalls.length, 1);
    assert.strictEqual(getErrGas.sheetsAppendCalls.length, 0);
    assert.strictEqual(getErrGas.getOpenByIdCalls(), 1);
    assert.strictEqual(getErrGas.getDocumentLockCalls(), 1);
    assert.ok(
      getErrGas.warnLogs.some((msg) => msg.includes('Sheets v4 header fetch failed')),
      'Values.get error must log a warning before falling back'
    );

    // 27l. Single-event type: 'event' and type: 'feedback' share the Sheets v4 helper
    //      (cold-cache Row 1 warming, steady-state warm append, and error fallback)
    const feedbackHeaders = legacyGas.sheets.Feedback._rows[0].slice();
    const singleV4Gas = createGasBatchHarness({
      withLockService: true,
      withSheetsApi: true,
      persistedSpreadsheetId: 'sheet-v4-single-id',
      sheetsValuesByRange: {
        "'Events'!1:1": [warmHeaders],
        "'Feedback'!1:1": [feedbackHeaders],
      },
    });
    const singleColdEventRes = singleV4Gas.post({
      type: 'event',
      eventName: 'game_start',
      gameId: 'top_transfers',
      url: 'https://playmaker.best/games/top_transfers.html',
      entry_source: 'direct',
    });
    assert.strictEqual(singleColdEventRes.status, 'success');
    assert.strictEqual(singleV4Gas.sheetsGetCalls.length, 1);
    assert.strictEqual(singleV4Gas.sheetsGetCalls[0].range, "'Events'!1:1");
    assert.strictEqual(singleV4Gas.sheetsAppendCalls.length, 1);
    assert.strictEqual(singleV4Gas.sheetsAppendCalls[0].range, "'Events'!A1");
    assert.strictEqual(singleV4Gas.getOpenByIdCalls(), 0);
    assert.strictEqual(singleV4Gas.getDocumentLockCalls(), 0);

    // Second single event hits warm cache (0 additional Values.get)
    const singleWarmEventRes = singleV4Gas.post({
      type: 'event',
      eventName: 'guess',
      gameId: 'top_transfers',
      url: 'https://playmaker.best/games/top_transfers.html',
      guess: '=1+2',
    });
    assert.strictEqual(singleWarmEventRes.status, 'success');
    assert.strictEqual(singleV4Gas.sheetsGetCalls.length, 1);
    assert.strictEqual(singleV4Gas.sheetsAppendCalls.length, 2);
    assert.strictEqual(
      singleV4Gas.sheetsAppendCalls[1].resource.values[0][warmHeaders.indexOf('Guess')],
      "'=1+2"
    );

    // Cold-cache single feedback warms Feedback headers via Values.get and appends via Values.append
    const singleColdFeedbackRes = singleV4Gas.post({
      type: 'feedback',
      gameId: 'top_transfers',
      category: 'bug',
      message: 'Sheets v4 single feedback test',
      url: 'https://playmaker.best/games/top_transfers.html',
    });
    assert.strictEqual(singleColdFeedbackRes.status, 'success');
    assert.strictEqual(singleV4Gas.sheetsGetCalls.length, 2);
    assert.strictEqual(singleV4Gas.sheetsGetCalls[1].range, "'Feedback'!1:1");
    assert.strictEqual(singleV4Gas.sheetsAppendCalls.length, 3);
    assert.strictEqual(singleV4Gas.sheetsAppendCalls[2].range, "'Feedback'!A1");
    assert.strictEqual(singleV4Gas.getOpenByIdCalls(), 0);
    assert.strictEqual(singleV4Gas.getDocumentLockCalls(), 0);
    assert.deepStrictEqual(
      JSON.parse(singleV4Gas.cacheStore.get('sheet_headers_v1_feedback')),
      Array.from(feedbackHeaders)
    );

    // Single-event Values.append error falls back cleanly to SpreadsheetApp + appendRow()
    const singleFallbackGas = createGasBatchHarness({
      withLockService: true,
      withSheetsApi: true,
      throwOnSheetsAppend: true,
      warmCachedHeaders: warmHeaders,
      warmFeedbackCachedHeaders: feedbackHeaders,
      persistedSpreadsheetId: 'sheet-v4-single-fb-id',
    });
    const singleEvFbRes = singleFallbackGas.post({
      type: 'event',
      eventName: 'page_view',
      gameId: 'linem_up',
      url: 'https://playmaker.best/games/linem_up.html',
    });
    assert.strictEqual(singleEvFbRes.status, 'success');
    assert.strictEqual(
      singleFallbackGas.appendRowCalls.filter(
        (c) => c.sheet === 'Events' && c.row[0] !== 'Timestamp'
      ).length,
      1,
      'Single event fallback must append 1 row via SpreadsheetApp.appendRow()'
    );
    const singleFbRes = singleFallbackGas.post({
      type: 'feedback',
      gameId: 'linem_up',
      category: 'idea',
      message: 'Fallback feedback',
      url: 'https://playmaker.best/games/linem_up.html',
    });
    assert.strictEqual(singleFbRes.status, 'success');
    assert.strictEqual(
      singleFallbackGas.appendRowCalls.filter(
        (c) => c.sheet === 'Feedback' && c.row[0] !== 'Timestamp'
      ).length,
      1,
      'Single feedback fallback must append 1 row via SpreadsheetApp.appendRow()'
    );

    // 27m. handleAnalyticsBatch_ standalone fallback: getDocumentLock() === null falls back to getScriptLock()
    //      with finally release (including on error) and rejects cleanly on lock timeout without mutating sheets
    const batchScriptLockGas = createGasBatchHarness({
      withLockService: true,
      documentLockReturnsNull: true,
    });
    const batchScriptRes = batchScriptLockGas.post({
      type: 'analytics_batch',
      action: 'analytics_batch',
      events: [
        {
          type: 'event',
          eventName: 'page_view',
          gameId: 'linem_up',
          url: 'https://playmaker.best/games/linem_up.html',
        },
      ],
    });
    assert.strictEqual(batchScriptRes.status, 'success');
    assert.strictEqual(batchScriptRes.written, 1);
    assert.strictEqual(batchScriptLockGas.getDocumentLockCalls(), 1);
    assert.strictEqual(batchScriptLockGas.getScriptLockCalls(), 1);
    assert.deepStrictEqual(
      batchScriptLockGas.lockCalls,
      [
        { op: 'tryLock', ms: 10000, lockType: 'script' },
        { op: 'releaseLock', lockType: 'script' },
      ],
      'handleAnalyticsBatch_ must fall back to ScriptLock(10000) and release in finally when getDocumentLock() returns null'
    );
    assert.ok(
      batchScriptLockGas.opOrder.indexOf('LockService.tryLock') <
        batchScriptLockGas.opOrder.indexOf('SpreadsheetApp.open') &&
        batchScriptLockGas.opOrder.indexOf('sheet.setValues') <
          batchScriptLockGas.opOrder.indexOf('LockService.releaseLock'),
      `Batch ScriptLock fallback must wrap SpreadsheetApp open and setValues (got ${JSON.stringify(batchScriptLockGas.opOrder)})`
    );

    const batchScriptThrowGas = createGasBatchHarness({
      withLockService: true,
      documentLockReturnsNull: true,
      throwOnSetValues: true,
    });
    const batchScriptThrowRes = batchScriptThrowGas.post({
      type: 'analytics_batch',
      action: 'analytics_batch',
      events: [
        {
          type: 'event',
          eventName: 'page_view',
          gameId: 'linem_up',
          url: 'https://playmaker.best/games/linem_up.html',
        },
      ],
    });
    assert.strictEqual(batchScriptThrowRes.status, 'error');
    assert.strictEqual(
      batchScriptThrowGas.lockCalls.filter((c) => c.op === 'releaseLock' && c.lockType === 'script')
        .length,
      1,
      'Batch ScriptLock fallback must still release lock in finally when setValues throws'
    );

    const batchTimeoutGas = createGasBatchHarness({
      withLockService: true,
      documentLockReturnsNull: true,
      tryLockResult: false,
    });
    const batchTimeoutRes = batchTimeoutGas.post({
      type: 'analytics_batch',
      action: 'analytics_batch',
      events: [
        {
          type: 'event',
          eventName: 'page_view',
          gameId: 'linem_up',
          url: 'https://playmaker.best/games/linem_up.html',
        },
      ],
    });
    assert.strictEqual(batchTimeoutRes.status, 'error');
    assert.strictEqual(batchTimeoutRes.message, 'Document lock timeout');
    assert.strictEqual(batchTimeoutGas.getOpenByIdCalls(), 0);
    assert.strictEqual(batchTimeoutGas.setValuesCalls.length, 0);
    assert.strictEqual(Object.keys(batchTimeoutGas.sheets).length, 0);
    assert.strictEqual(
      batchTimeoutGas.lockCalls.filter((c) => c.op === 'releaseLock').length,
      0,
      'Failed tryLock must not call releaseLock'
    );

    // 27n. doPost SpreadsheetApp fallback for single event and feedback acquires write lock
    //      (ScriptLock fallback when getDocumentLock() returns null) and releases in finally
    const doPostScriptLockGas = createGasBatchHarness({
      withLockService: true,
      documentLockReturnsNull: true,
    });
    const doPostEvRes = doPostScriptLockGas.post({
      type: 'event',
      eventName: 'page_view',
      gameId: 'linem_up',
      url: 'https://playmaker.best/games/linem_up.html',
    });
    assert.strictEqual(doPostEvRes.status, 'success');
    assert.strictEqual(doPostScriptLockGas.getDocumentLockCalls(), 1);
    assert.strictEqual(doPostScriptLockGas.getScriptLockCalls(), 1);
    assert.deepStrictEqual(
      doPostScriptLockGas.lockCalls,
      [
        { op: 'tryLock', ms: 10000, lockType: 'script' },
        { op: 'releaseLock', lockType: 'script' },
      ],
      'doPost single-event fallback must acquire ScriptLock(10000) and release in finally when getDocumentLock() returns null'
    );
    assert.ok(
      doPostScriptLockGas.opOrder.indexOf('LockService.tryLock') <
        doPostScriptLockGas.opOrder.indexOf('SpreadsheetApp.open') &&
        doPostScriptLockGas.opOrder.indexOf('sheet.appendRow') <
          doPostScriptLockGas.opOrder.indexOf('LockService.releaseLock'),
      `doPost single-event fallback must wrap SpreadsheetApp open and appendRow with lock (got ${JSON.stringify(doPostScriptLockGas.opOrder)})`
    );

    const doPostFbThrowGas = createGasBatchHarness({
      withLockService: true,
      documentLockReturnsNull: true,
      throwOnAppendRow: true,
    });
    const doPostFbThrowRes = doPostFbThrowGas.post({
      type: 'feedback',
      gameId: 'linem_up',
      category: 'bug',
      message: 'Trigger appendRow error',
      url: 'https://playmaker.best/games/linem_up.html',
    });
    assert.strictEqual(doPostFbThrowRes.status, 'error');
    assert.strictEqual(
      doPostFbThrowGas.lockCalls.filter((c) => c.op === 'releaseLock' && c.lockType === 'script')
        .length,
      1,
      'doPost feedback fallback must still release ScriptLock in finally when appendRow throws'
    );

    // 27o. doPost fallback lock timeout returns error JSON without opening SpreadsheetApp or mutating sheets
    for (const timeoutPayload of [
      {
        type: 'event',
        eventName: 'page_view',
        gameId: 'linem_up',
        url: 'https://playmaker.best/games/linem_up.html',
      },
      {
        type: 'feedback',
        gameId: 'linem_up',
        category: 'bug',
        message: 'Timeout test',
        url: 'https://playmaker.best/games/linem_up.html',
      },
    ]) {
      const doPostTimeoutGas = createGasBatchHarness({
        withLockService: true,
        documentLockReturnsNull: true,
        tryLockResult: false,
      });
      const timeoutRes = doPostTimeoutGas.post(timeoutPayload);
      assert.strictEqual(timeoutRes.status, 'error');
      assert.strictEqual(timeoutRes.message, 'Document lock timeout');
      assert.strictEqual(
        doPostTimeoutGas.getOpenByIdCalls(),
        0,
        `doPost ${timeoutPayload.type} lock timeout must not open SpreadsheetApp`
      );
      assert.strictEqual(doPostTimeoutGas.appendRowCalls.length, 0);
      assert.strictEqual(Object.keys(doPostTimeoutGas.sheets).length, 0);
      assert.strictEqual(
        doPostTimeoutGas.lockCalls.filter((c) => c.op === 'releaseLock').length,
        0
      );
    }

    // 27p. doPost requires isValidProductionAnalyticsUrl_ for single type: 'event' (rejecting missing, empty, or non-string url)
    //      while keeping non-event routes compatible when url is omitted
    const urlGuardGas = createGasBatchHarness({ withLockService: true });
    for (const badEventPayload of [
      { type: 'event', eventName: 'page_view', gameId: 'linem_up' },
      { type: 'event', eventName: 'page_view', gameId: 'linem_up', url: '' },
      { type: 'event', eventName: 'page_view', gameId: 'linem_up', url: null },
      { type: 'event', eventName: 'page_view', gameId: 'linem_up', url: 12345 },
      {
        type: 'event',
        eventName: 'page_view',
        gameId: 'linem_up',
        url: { href: 'https://playmaker.best' },
      },
      {
        type: 'event',
        eventName: 'page_view',
        gameId: 'linem_up',
        url: 'https://localhost:8000/games/linem_up.html',
      },
      {
        type: 'event',
        eventName: 'page_view',
        gameId: 'linem_up',
        url: 'https://playmaker.best/templates/linem_up_template.html',
      },
    ]) {
      const res = urlGuardGas.post(badEventPayload);
      assert.strictEqual(
        res.status,
        'ignored',
        `Single event with invalid url (${JSON.stringify(badEventPayload.url)}) must be ignored`
      );
      assert.strictEqual(res.reason, 'Non-production or template URL');
    }
    assert.strictEqual(
      urlGuardGas.getOpenByIdCalls(),
      0,
      'Rejected single events must not open SpreadsheetApp'
    );
    assert.strictEqual(urlGuardGas.appendRowCalls.length, 0);

    // Feedback without url stays compatible
    const feedbackNoUrlRes = urlGuardGas.post({
      type: 'feedback',
      gameId: 'linem_up',
      category: 'idea',
      message: 'Feedback without url remains accepted',
    });
    assert.strictEqual(feedbackNoUrlRes.status, 'success');
    assert.strictEqual(
      urlGuardGas.appendRowCalls.filter((c) => c.sheet === 'Feedback' && c.row[0] !== 'Timestamp')
        .length,
      1,
      'Feedback omitting url must remain compatible'
    );

    console.log(
      '  ✓ Test 27 Passed: google-apps-script.js analytics_batch URL validation, 50-event cap, unified Sheets v4 fast path + cold-cache warming, lock-ordered fallback, ScriptLock fallback, single-event URL guard, sanitization, and legacy compatibility'
    );
  }

  // ── Test 28: Pass & Play centralized mode gate, SFX guard, 7 custom params, and exitToSolo restoration ─
  {
    // 28a. Granted consent: active Pass & Play suppresses all 7 solo gameplay events across detectGameStart and trackEvent,
    //      suppresses FootyUI.trackGuess correct-guess SFX, and allows all pass_and_play_* events with 7 custom params.
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/games/this_and_that.html',
      consent: 'granted',
    });
    const sfxCalls = [];
    env.win.FootySfx = { play: (name) => sfxCalls.push(name) };

    let pnpActive = true;
    env.win.FootyPassAndPlay = {
      isActive: () => pnpActive,
      exitToSolo: () => {
        env.FootyUI.trackEvent('pass_and_play_exit', {
          game_id: 'this_and_that',
          league_pack: 'champions-league',
          round_number: 2,
          p1_score: 0,
          p2_score: 3,
          reason: 'mid_match',
        });
        pnpActive = false;
      },
    };

    // Clear initial page_view
    env.fetchCalls.length = 0;
    env.gtagCalls.length = 0;

    // detectGameStart must not fire game_start or detach listeners while Pass & Play is active
    const guessInputTarget = {
      closest: (sel) =>
        sel === '#guess-input'
          ? { disabled: false, hasAttribute: () => false, getAttribute: () => null }
          : null,
    };
    const moreOrLessBtnTarget = {
      closest: (sel) =>
        sel === '#btn-more, #btn-less'
          ? { disabled: false, hasAttribute: () => false, getAttribute: () => null }
          : null,
    };
    env.doc.dispatchDocumentEvent('keydown', { type: 'keydown', target: guessInputTarget });
    env.doc.dispatchDocumentEvent('click', { type: 'click', target: moreOrLessBtnTarget });

    // All 7 solo gameplay events must be dropped without synthesizing game_start
    env.FootyUI.trackEvent('game_start', { gameId: 'this_and_that' });
    env.FootyUI.trackGuess({
      gameId: 'this_and_that',
      isCorrect: true,
      isDuplicate: false,
      guess: 'Messi',
    });
    env.FootyUI.trackHint({ gameId: 'this_and_that', hintType: 'letter' });
    env.FootyUI.trackSkip({ gameId: 'this_and_that', step: 1 });
    env.FootyUI.trackGiveUp({ gameId: 'this_and_that', score: 1 });
    env.FootyUI.trackExtraLife({ gameId: 'this_and_that', lives: 1 });
    env.FootyUI.trackGameEnd({ gameId: 'this_and_that', score: 1, maxScore: 5, won: false });

    assert.strictEqual(
      env.fetchCalls.length,
      0,
      'Active Pass & Play must suppress all 7 solo gameplay events from webhook payloads'
    );
    assert.strictEqual(
      env.gtagCalls.length,
      0,
      'Active Pass & Play must suppress all 7 solo gameplay events from GA4 gtag'
    );
    assert.strictEqual(
      sfxCalls.length,
      0,
      'FootyUI.trackGuess must not play correct-guess SFX while Pass & Play is active'
    );

    // pass_and_play_* events must pass through with all 7 custom parameters in both GA4 and webhook
    env.FootyUI.trackEvent('pass_and_play_setup_open', {
      game_id: 'this_and_that',
      league_pack: 'premier-league',
    });
    env.FootyUI.trackEvent('pass_and_play_start', {
      game_id: 'this_and_that',
      league_pack: 'premier-league',
      lives_per_player: 3,
    });
    env.FootyUI.trackEvent('pass_and_play_complete', {
      game_id: 'this_and_that',
      league_pack: 'premier-league',
      winner: 'player_1',
      p1_score: 5,
      p2_score: 0,
      reason: 'board_complete',
    });
    env.FootyUI.trackEvent('pass_and_play_rematch', {
      game_id: 'this_and_that',
      league_pack: 'premier-league',
      round_number: 2,
    });

    const pnpWebhookEvents = env.fetchCalls.map((c) => c.body);
    assert.deepStrictEqual(
      pnpWebhookEvents.map((e) => e.eventName),
      [
        'pass_and_play_setup_open',
        'pass_and_play_start',
        'pass_and_play_complete',
        'pass_and_play_rematch',
      ],
      'All pass_and_play_* lifecycle events must be dispatched while Pass & Play is active'
    );
    assert.strictEqual(pnpWebhookEvents[1].league_pack, 'premier-league');
    assert.strictEqual(pnpWebhookEvents[1].lives_per_player, 3);
    assert.strictEqual(pnpWebhookEvents[2].winner, 'player_1');
    assert.strictEqual(pnpWebhookEvents[2].p1_score, 5);
    assert.strictEqual(pnpWebhookEvents[2].p2_score, 0);
    assert.strictEqual(pnpWebhookEvents[2].reason, 'board_complete');
    assert.strictEqual(pnpWebhookEvents[3].round_number, 2);

    const gtagByName = Object.fromEntries(env.gtagCalls.map(([, name, params]) => [name, params]));
    assert.strictEqual(gtagByName.pass_and_play_setup_open.league_pack, 'premier-league');
    assert.strictEqual(gtagByName.pass_and_play_start.lives_per_player, 3);
    assert.strictEqual(gtagByName.pass_and_play_complete.winner, 'player_1');
    assert.strictEqual(gtagByName.pass_and_play_complete.p1_score, 5);
    assert.strictEqual(gtagByName.pass_and_play_complete.p2_score, 0);
    assert.strictEqual(gtagByName.pass_and_play_complete.reason, 'board_complete');
    assert.strictEqual(gtagByName.pass_and_play_rematch.round_number, 2);

    // 28b. Exiting Pass & Play emits pass_and_play_exit and restores solo detectGameStart, trackEvent, and SFX
    env.fetchCalls.length = 0;
    env.gtagCalls.length = 0;
    env.win.FootyPassAndPlay.exitToSolo();

    assert.strictEqual(env.fetchCalls.length, 1);
    assert.strictEqual(env.fetchCalls[0].body.eventName, 'pass_and_play_exit');
    assert.strictEqual(env.fetchCalls[0].body.reason, 'mid_match');
    assert.strictEqual(env.fetchCalls[0].body.p1_score, 0);
    assert.strictEqual(env.fetchCalls[0].body.p2_score, 3);
    assert.strictEqual(env.fetchCalls[0].body.round_number, 2);

    // Now solo detectGameStart must still be attached and fire game_start on #guess-input keydown
    env.doc.dispatchDocumentEvent('keydown', { type: 'keydown', target: guessInputTarget });
    env.FootyUI.trackGuess({
      gameId: 'this_and_that',
      isCorrect: true,
      isDuplicate: false,
      guess: 'Pedri',
    });
    env.FootyUI.trackGameEnd({ gameId: 'this_and_that', score: 1, maxScore: 5, won: false });

    const soloEventNames = env.fetchCalls.slice(1).map((c) => c.body.eventName);
    assert.deepStrictEqual(
      soloEventNames,
      ['game_start', 'guess', 'game_end'],
      'After exitToSolo(), solo detectGameStart and solo trackEvent must resume firing normally'
    );
    assert.deepStrictEqual(
      sfxCalls,
      ['correct'],
      'After exitToSolo(), FootyUI.trackGuess must resume playing correct-guess SFX'
    );

    // 28c. Pre-consent (consent === null): solo gameplay events during active Pass & Play must NOT be queued
    const preConsentEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/this_and_that.html',
      consent: null,
    });
    preConsentEnv.win.FootyPassAndPlay = { isActive: () => true };
    preConsentEnv.FootyUI.trackEvent('game_start', { gameId: 'this_and_that' });
    preConsentEnv.FootyUI.trackGuess({ gameId: 'this_and_that', isCorrect: true, guess: 'Messi' });
    preConsentEnv.FootyUI.trackEvent('pass_and_play_start', {
      game_id: 'this_and_that',
      league_pack: 'current',
      lives_per_player: 5,
    });

    // Grant consent and flush pre-consent queue -> only page_view + pass_and_play_start should flush (zero solo events)
    preConsentEnv.FootyConsent.setConsent('granted');
    const flushedNames = preConsentEnv.fetchCalls.map((c) => c.body.eventName);
    assert.ok(
      !flushedNames.includes('game_start') && !flushedNames.includes('guess'),
      `Pre-consent queue must not contain solo gameplay events emitted during Pass & Play, got: ${JSON.stringify(flushedNames)}`
    );
    assert.ok(
      flushedNames.includes('pass_and_play_start'),
      'Pre-consent queue must still flush pass_and_play_start when consent is granted'
    );

    console.log(
      '  ✓ Test 28 Passed: Pass & Play centralized mode gate, SFX guard, 7 custom params forwarding, pre-consent drop, and exitToSolo restoration'
    );
  }

  // 29. Open Challenge ?oc= dark-social attribution, pre-consent protection, and EXTRA_EVENT_KEYS forwarding
  {
    // 29a. Valid ?oc= without UTMs or referrer -> urlSource: open_challenge_link, utmMedium: social_share
    const ocEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/linem_up.html?oc=oc_ab12cd34',
      consent: 'granted',
    });
    assert.strictEqual(
      ocEnv.FootyUI.getUrlSource(),
      'open_challenge_link',
      'Valid ?oc= must attribute urlSource as open_challenge_link'
    );
    assert.strictEqual(
      ocEnv.sessionStorageStore.fa_utm_medium,
      'social_share',
      'Valid ?oc= must attribute utmMedium as social_share'
    );
    const pvCall = ocEnv.fetchCalls.find((c) => c.body && c.body.eventName === 'page_view');
    assert.ok(pvCall, 'page_view must be emitted');
    assert.strictEqual(pvCall.body.urlSource, 'open_challenge_link');
    assert.strictEqual(pvCall.body.utmMedium, 'social_share');

    // 29b. Malformed ?oc= does not trigger open_challenge_link attribution
    const badOcEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/linem_up.html?oc=x!',
      consent: 'granted',
    });
    assert.strictEqual(badOcEnv.FootyUI.getUrlSource(), '');

    // 29c. Denied consent never writes attribution storage for ?oc=
    const deniedOcEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/linem_up.html?oc=oc_ab12cd34',
      consent: 'denied',
    });
    assert.strictEqual(deniedOcEnv.FootyUI.getUrlSource(), '');
    assert.strictEqual(deniedOcEnv.sessionStorageStore.fa_url_source, undefined);
    assert.strictEqual(deniedOcEnv.sessionStorageStore.fa_utm_medium, undefined);

    // 29d. Pre-consent queue (>20 events) never evicts any of the 11 Open Challenge events
    const preEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/linem_up.html?oc=oc_ab12cd34',
      consent: null,
    });
    const protectedOcEvents = [
      'open_challenge_created',
      'open_challenge_create_opened',
      'open_challenge_create_failed',
      'open_challenge_opened',
      'open_challenge_joined',
      'open_challenge_completed',
      'open_challenge_sync_failed',
      'open_challenge_sync_retry',
      'open_challenge_leaderboard_viewed',
      'open_challenge_shared',
      'challenge_link_invalid',
    ];
    for (const evName of protectedOcEvents) {
      preEnv.FootyUI.trackEvent(evName, {
        challenge_id: 'oc_ab12cd34',
        solve_time_sec: 42,
        rarity_score: 77,
        reason: 'transient',
        outcome_reason: 'pending_sync',
        entry_source: 'header_btn',
        share_surface: 'oc_dashboard',
        method: 'manual_retry',
      });
    }
    // Flood with 25 non-protected guess events (>20 total)
    for (let i = 0; i < 25; i += 1) {
      preEnv.FootyUI.trackEvent('guess', { guess: `Player ${i}`, isCorrect: false });
    }
    preEnv.FootyUI.FootyConsent.setConsent('granted');
    const flushedNames = preEnv.fetchCalls
      .filter((c) => c.body && c.body.eventName)
      .map((c) => c.body.eventName);
    for (const evName of protectedOcEvents) {
      assert.ok(
        flushedNames.includes(evName),
        `Pre-consent queue must not evict protected event ${evName}`
      );
    }

    // 29e. GA4 gtag receives challenge_id, solve_time_sec, reason, outcome_reason, entry_source, share_surface, and method directly
    const gtagCompleted = preEnv.gtagCalls.find(
      (args) => args[0] === 'event' && args[1] === 'open_challenge_completed'
    );
    assert.ok(gtagCompleted, 'gtag must receive open_challenge_completed');
    assert.strictEqual(gtagCompleted[2].challenge_id, 'oc_ab12cd34');
    assert.strictEqual(gtagCompleted[2].solve_time_sec, 42);
    assert.strictEqual(gtagCompleted[2].rarity_score, 77);

    const gtagSyncRetry = preEnv.gtagCalls.find(
      (args) => args[0] === 'event' && args[1] === 'open_challenge_sync_retry'
    );
    assert.ok(gtagSyncRetry, 'gtag must receive open_challenge_sync_retry');
    assert.strictEqual(gtagSyncRetry[2].challenge_id, 'oc_ab12cd34');
    assert.strictEqual(gtagSyncRetry[2].reason, 'transient');
    assert.strictEqual(gtagSyncRetry[2].outcome_reason, 'pending_sync');
    assert.strictEqual(gtagSyncRetry[2].share_surface, 'oc_dashboard');
    assert.strictEqual(gtagSyncRetry[2].method, 'manual_retry');

    const gtagCreateOpened = preEnv.gtagCalls.find(
      (args) => args[0] === 'event' && args[1] === 'open_challenge_create_opened'
    );
    assert.ok(gtagCreateOpened, 'gtag must receive open_challenge_create_opened');
    assert.strictEqual(gtagCreateOpened[2].entry_source, 'header_btn');

    console.log(
      '  ✓ Test 29 Passed: ?oc= dark-social attribution, pre-consent protection for all 11 Open Challenge events, and Open Challenge GA4 forwarding'
    );
  }

  // ── Test 30: solve_time_sec & challenger_solve_time_sec on game_end, challenge_completed, and challenge_link_opened ──
  {
    // 30a. game_end receives solve_time_sec from opts.solveTimeSec, active _solveTimer, and stored puzzle result
    const makeModalEnv = (url = 'https://playmaker.best/games/linem_up.html') => {
      const modalEl = createMockElement('game-over-modal', 'DIV');
      const cardEl = createMockElement('modal-card', 'DIV');
      cardEl.classList.add('fa-modal-card');
      modalEl.appendChild(cardEl);
      modalEl.firstElementChild = cardEl;
      modalEl.querySelector = (sel) => (sel === '.fa-modal-card' ? cardEl : null);
      const h2hEl = createMockElement('fa-modal-h2h', 'DIV');
      cardEl.appendChild(h2hEl);
      return createRuntimeEnv({
        url,
        consent: 'granted',
        extraElements: {
          'game-over-modal': modalEl,
          'modal-icon': createMockElement('modal-icon', 'SPAN'),
          'modal-title': createMockElement('modal-title', 'H2'),
          'modal-message': createMockElement('modal-message', 'P'),
          'modal-score': createMockElement('modal-score', 'SPAN'),
          'modal-streak': createMockElement('modal-streak', 'SPAN'),
          'fa-modal-h2h': h2hEl,
        },
      });
    };

    // From opts.solveTimeSec
    {
      const env = makeModalEnv();
      const modal = new env.FootyUI.FootyModal({ modalId: 'game-over-modal' });
      modal.show({ won: true, score: 11, maxScore: 11, lives: 3, streak: 2, solveTimeSec: 64 });
      const ge = env.fetchCalls.find((c) => c.body && c.body.eventName === 'game_end');
      assert.ok(ge, 'game_end must be emitted');
      assert.strictEqual(ge.body.solve_time_sec, 64);
      const gtagGe = env.gtagCalls.find((a) => a[0] === 'event' && a[1] === 'game_end');
      assert.strictEqual(gtagGe[2].solve_time_sec, 64);
    }

    // From active _solveTimer.getFinalSec()
    {
      const env = makeModalEnv();
      const modal = new env.FootyUI.FootyModal({ modalId: 'game-over-modal' });
      modal._solveTimer = { getFinalSec: () => 88 };
      modal.show({ won: true, score: 11, maxScore: 11, lives: 3, streak: 2 });
      const ge = env.fetchCalls.find((c) => c.body && c.body.eventName === 'game_end');
      assert.ok(ge, 'game_end must be emitted with _solveTimer');
      assert.strictEqual(ge.body.solve_time_sec, 88);
    }

    // From stored puzzle result
    {
      const env = makeModalEnv();
      const st = new env.FootyUI.FootyStorage('linem_up');
      st.recordResult(42, true, 11, 11, false, 'win', { solveTimeSec: 105 });
      const modal = new env.FootyUI.FootyModal({ modalId: 'game-over-modal' });
      modal.show({ won: true, puzzleNum: 42, score: 11, maxScore: 11, lives: 3, streak: 2 });
      const ge = env.fetchCalls.find((c) => c.body && c.body.eventName === 'game_end');
      assert.ok(ge, 'game_end must be emitted with stored solveTimeSec');
      assert.strictEqual(ge.body.solve_time_sec, 105);
    }

    // 30b. challenge_link_opened and challenge_completed forward solve_time_sec & challenger_solve_time_sec
    {
      const baseEnv = makeModalEnv();
      const encoded = baseEnv.FootyUI.encodeChallengePayload({
        score: 11,
        maxScore: 11,
        lives: 3,
        outcome: 'win',
        name: 'Leo',
        solveTimeSec: 71,
      });
      const modalEl = createMockElement('game-over-modal', 'DIV');
      const cardEl = createMockElement('modal-card', 'DIV');
      cardEl.classList.add('fa-modal-card');
      modalEl.appendChild(cardEl);
      modalEl.firstElementChild = cardEl;
      modalEl.querySelector = (sel) => (sel === '.fa-modal-card' ? cardEl : null);
      const h2hEl = createMockElement('fa-modal-h2h', 'DIV');
      cardEl.appendChild(h2hEl);
      const env = createRuntimeEnv({
        url: `https://playmaker.best/games/linem_up.html?c=${encodeURIComponent(encoded)}`,
        consent: 'granted',
        extraElements: {
          'game-over-modal': modalEl,
          'modal-icon': createMockElement('modal-icon', 'SPAN'),
          'modal-title': createMockElement('modal-title', 'H2'),
          'modal-message': createMockElement('modal-message', 'P'),
          'modal-score': createMockElement('modal-score', 'SPAN'),
          'modal-streak': createMockElement('modal-streak', 'SPAN'),
          'fa-modal-h2h': h2hEl,
        },
      });
      env.FootyUI.initChallenge();
      const opened = env.fetchCalls.find(
        (c) => c.body && c.body.eventName === 'challenge_link_opened'
      );
      assert.ok(opened, 'challenge_link_opened must be emitted');
      assert.strictEqual(opened.body.challenger_solve_time_sec, 71);
      const gtagOpened = env.gtagCalls.find(
        (a) => a[0] === 'event' && a[1] === 'challenge_link_opened'
      );
      assert.strictEqual(gtagOpened[2].challenger_solve_time_sec, 71);

      const modal = new env.FootyUI.FootyModal({ modalId: 'game-over-modal' });
      modal.show({ won: true, score: 11, maxScore: 11, lives: 3, streak: 1, solveTimeSec: 52 });
      await new Promise((r) => setImmediate(r));
      env.FootyUI.flushAnalyticsBatch();
      const completed = env.fetchCalls.find(
        (c) => c.body && c.body.eventName === 'challenge_completed'
      );
      assert.ok(completed, 'challenge_completed must be emitted');
      assert.strictEqual(completed.body.solve_time_sec, 52);
      assert.strictEqual(completed.body.challenger_solve_time_sec, 71);
      const gtagCompleted = env.gtagCalls.find(
        (a) => a[0] === 'event' && a[1] === 'challenge_completed'
      );
      assert.strictEqual(gtagCompleted[2].solve_time_sec, 52);
      assert.strictEqual(gtagCompleted[2].challenger_solve_time_sec, 71);
    }

    console.log(
      '  ✓ Test 30 Passed: solve_time_sec and challenger_solve_time_sec emitted on game_end, challenge_completed, and challenge_link_opened'
    );
  }

  // ── Test 31: Pass & Play v2 telemetry runtime & GAS contract ─────────────────
  {
    // 31a. NAVIGATION_EVENTS includes pass_and_play_switch_game -> immediate beacon flush & GA4 transport_type='beacon'
    const beaconCalls = [];
    const navEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/this_and_that.html',
      consent: 'granted',
      rawBatch: true,
      sendBeacon: (beaconUrl, bodyStr) => {
        beaconCalls.push({ url: beaconUrl, body: JSON.parse(bodyStr) });
        return true;
      },
    });
    // Flush initial page_view batch first so beaconCalls captures only pass_and_play_switch_game
    navEnv.advanceTimers(5000);
    beaconCalls.length = 0;
    navEnv.gtagCalls.length = 0;

    // Emit WITHOUT explicit useBeacon to verify NAVIGATION_EVENTS membership forces beacon + immediate flush
    navEnv.FootyUI.trackEvent('pass_and_play_switch_game', {
      from_game: 'this_and_that',
      to_game: 'linem_up',
      league_pack: 'premier-league',
      round_number: 2,
    });

    assert.strictEqual(
      beaconCalls.length,
      1,
      'pass_and_play_switch_game must immediately flush via navigator.sendBeacon via NAVIGATION_EVENTS'
    );
    const beaconPayload =
      beaconCalls[0].body.type === 'analytics_batch'
        ? beaconCalls[0].body.events[0]
        : beaconCalls[0].body;
    assert.strictEqual(beaconPayload.eventName, 'pass_and_play_switch_game');
    assert.strictEqual(beaconPayload.from_game, 'this_and_that');
    assert.strictEqual(beaconPayload.to_game, 'linem_up');
    assert.strictEqual(beaconPayload.league_pack, 'premier-league');
    assert.strictEqual(beaconPayload.round_number, 2);

    const gtagSwitch = navEnv.gtagCalls.find(
      (a) => a[0] === 'event' && a[1] === 'pass_and_play_switch_game'
    );
    assert.ok(gtagSwitch, 'GA4 gtag must receive pass_and_play_switch_game');
    assert.strictEqual(
      gtagSwitch[2].transport_type,
      'beacon',
      'pass_and_play_switch_game must set GA4 transport_type=beacon'
    );
    assert.strictEqual(gtagSwitch[2].from_game, 'this_and_that');
    assert.strictEqual(gtagSwitch[2].to_game, 'linem_up');
    assert.strictEqual(gtagSwitch[2].league_pack, 'premier-league');
    assert.strictEqual(gtagSwitch[2].round_number, 2);

    // 31b. EXTRA_EVENT_KEYS forwards shot_clock_seconds (both 0 and 30) to webhook and gtag
    const scEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/this_and_that.html',
      consent: 'granted',
    });
    scEnv.fetchCalls.length = 0;
    scEnv.gtagCalls.length = 0;

    scEnv.FootyUI.trackEvent('pass_and_play_start', {
      game_id: 'this_and_that',
      league_pack: 'current',
      lives_per_player: 3,
      shot_clock_seconds: 0,
    });
    scEnv.FootyUI.trackEvent('pass_and_play_turn_timeout', {
      game_id: 'this_and_that',
      league_pack: 'champions-league',
      round_number: 1,
      shot_clock_seconds: 30,
      lives: 1,
    });

    const webhookStart = scEnv.fetchCalls.find((c) => c.body?.eventName === 'pass_and_play_start');
    const webhookTimeout = scEnv.fetchCalls.find(
      (c) => c.body?.eventName === 'pass_and_play_turn_timeout'
    );
    assert.strictEqual(
      webhookStart.body.shot_clock_seconds,
      0,
      'Webhook payload must preserve shot_clock_seconds=0'
    );
    assert.strictEqual(
      webhookTimeout.body.shot_clock_seconds,
      30,
      'Webhook payload must forward shot_clock_seconds=30'
    );
    assert.strictEqual(webhookTimeout.body.lives, 1);
    assert.strictEqual(webhookTimeout.body.round_number, 1);

    const gtagStart = scEnv.gtagCalls.find(
      (a) => a[0] === 'event' && a[1] === 'pass_and_play_start'
    );
    const gtagTimeout = scEnv.gtagCalls.find(
      (a) => a[0] === 'event' && a[1] === 'pass_and_play_turn_timeout'
    );
    assert.strictEqual(gtagStart[2].shot_clock_seconds, 0);
    assert.strictEqual(gtagTimeout[2].shot_clock_seconds, 30);
    assert.strictEqual(gtagTimeout[2].lives, 1);

    // 31c. preConsentQueue protects pass_and_play_* events under 20-event queue overflow
    const overflowEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/this_and_that.html',
      consent: null,
    });
    overflowEnv.FootyUI.trackEvent('pass_and_play_start', {
      game_id: 'this_and_that',
      shot_clock_seconds: 15,
    });
    overflowEnv.FootyUI.trackEvent('pass_and_play_turn_timeout', {
      game_id: 'this_and_that',
      shot_clock_seconds: 15,
      lives: 1,
    });
    overflowEnv.FootyUI.trackEvent('pass_and_play_complete', {
      game_id: 'this_and_that',
      tie_breaker: 'lives',
      round_number: 1,
    });
    overflowEnv.FootyUI.trackEvent('pass_and_play_switch_game', {
      from_game: 'this_and_that',
      to_game: 'linem_up',
      round_number: 1,
    });
    // Flood the 20-event pre-consent queue with 25 non-protected events
    for (let i = 0; i < 25; i++) {
      overflowEnv.FootyUI.trackEvent(`non_protected_noise_${i}`, { value: String(i) });
    }
    overflowEnv.FootyConsent.setConsent('granted');
    const flushedEventNames = overflowEnv.fetchCalls.map((c) => c.body.eventName);
    for (const protectedName of [
      'pass_and_play_start',
      'pass_and_play_turn_timeout',
      'pass_and_play_complete',
      'pass_and_play_switch_game',
    ]) {
      assert.ok(
        flushedEventNames.includes(protectedName),
        `preConsentQueue must never evict ${protectedName} under queue overflow, got: ${JSON.stringify(flushedEventNames)}`
      );
    }

    // 31d. google-apps-script.js ensureEventsHeaders_ & buildEventsRow_ map Shot Clock Seconds (including 0)
    const gasCache = new Map();
    const gasSandbox = {
      console,
      Logger: { log: () => {} },
      CacheService: {
        getScriptCache: () => ({
          get: (k) => (gasCache.has(k) ? gasCache.get(k) : null),
          put: (k, v) => gasCache.set(k, v),
        }),
      },
    };
    const gasCtx = vm.createContext(gasSandbox);
    vm.runInContext(
      GAS_CODE +
        '\nthis.ensureEventsHeaders = ensureEventsHeaders; this.buildEventsRow = buildEventsRow; this.SHEET_HEADERS_CACHE_KEY_EVENTS = SHEET_HEADERS_CACHE_KEY_EVENTS;',
      gasCtx
    );
    assert.strictEqual(gasCtx.SHEET_HEADERS_CACHE_KEY_EVENTS, 'sheet_headers_v17_events');

    const emptySheet = {
      getLastColumn: () => 0,
      appendRow: () => {},
      getRange: () => ({
        setFontWeight() {
          return this;
        },
        setBackground() {
          return this;
        },
        setFontColor() {
          return this;
        },
      }),
    };
    const fullHeaders = Array.from(gasCtx.ensureEventsHeaders(emptySheet));
    assert.ok(fullHeaders.includes('Shot Clock Seconds'));
    assert.ok(fullHeaders.includes('Surface'));
    assert.ok(fullHeaders.includes('Slot Picks'));
    assert.ok(fullHeaders.includes('Streak Freezes Remaining'));
    assert.ok(fullHeaders.includes('Backup Source'));
    assert.ok(fullHeaders.includes('Is Live Rarity'));
    assert.ok(fullHeaders.includes('Parent Challenge ID'));
    assert.ok(fullHeaders.includes('Retry After Sec'));
    assert.ok(fullHeaders.includes('Retry Count'));
    assert.ok(fullHeaders.includes('CTA Slot'));
    assert.ok(fullHeaders.includes('Pick Rank'));
    assert.ok(fullHeaders.includes('iOS Browser'));
    assert.ok(fullHeaders.includes('Join Surface'));
    assert.strictEqual(fullHeaders[fullHeaders.length - 1], 'Rec Reason');
    gasCache.clear();
    const shotClockIdx = fullHeaders.indexOf('Shot Clock Seconds');
    const legacy68Headers = fullHeaders.slice(0, shotClockIdx);
    const appendedCols = [];
    const mock68Sheet = {
      getLastColumn: () => legacy68Headers.length + appendedCols.length,
      getRange: (_r, _c, _nr, nc) => {
        if (nc) return { getValues: () => [legacy68Headers.slice()] };
        return {
          setValue(v) {
            appendedCols.push(v);
            return this;
          },
          setFontWeight() {
            return this;
          },
          setBackground() {
            return this;
          },
          setFontColor() {
            return this;
          },
        };
      },
    };
    const migrated69 = gasCtx.ensureEventsHeaders(mock68Sheet);
    assert.deepStrictEqual(
      appendedCols,
      [
        'Shot Clock Seconds',
        'First Visit Date',
        'Days Since Last Visit',
        'Is Returning Day',
        'Arcade Streak',
        'Session Games Completed',
        'Question Count',
        'Cached Count',
        'Total Count',
        'Ready',
        'Date Key',
        'Trigger Source',
        'Surface',
        'Slot Picks',
        'Streak Freezes Remaining',
        'Backup Source',
        'Is Live Rarity',
        'Parent Challenge ID',
        'Retry After Sec',
        'Retry Count',
        'CTA Slot',
        'Pick Rank',
        'iOS Browser',
        'Join Surface',
        'Rec Reason',
      ],
      'ensureEventsHeaders must append Shot Clock Seconds, retention, and quiz/offline columns to a 68-col sheet'
    );
    assert.ok(migrated69.includes('Shot Clock Seconds'));

    const rowZero = gasCtx.buildEventsRow(
      migrated69,
      {
        eventName: 'pass_and_play_start',
        gameId: 'this_and_that',
        shot_clock_seconds: 0,
        rec_reason: 'resume',
      },
      '2026-12-24T00:00:00.000Z'
    );
    assert.strictEqual(
      rowZero[migrated69.indexOf('Shot Clock Seconds')],
      0,
      'buildEventsRow must preserve shot_clock_seconds=0'
    );
    assert.strictEqual(
      rowZero[migrated69.indexOf('Rec Reason')],
      'resume',
      'buildEventsRow must map rec_reason to Rec Reason column'
    );

    const row30 = gasCtx.buildEventsRow(
      migrated69,
      {
        eventName: 'pass_and_play_turn_timeout',
        gameId: 'this_and_that',
        shot_clock_seconds: 30,
        tie_breaker: 'lives',
        round_number: 2,
      },
      '2026-12-24T00:00:00.000Z'
    );
    assert.strictEqual(row30[migrated69.indexOf('Shot Clock Seconds')], 30);
    assert.strictEqual(row30[migrated69.indexOf('Tie Breaker')], 'lives');
    assert.strictEqual(row30[migrated69.indexOf('Round Number')], 2);

    console.log(
      '  ✓ Test 31 Passed: Pass & Play v2 NAVIGATION_EVENTS beacon, shot_clock_seconds forwarding, preConsentQueue protection, and GAS Shot Clock Seconds mapping'
    );
  }

  // ── Test 32: Delegated lobby explore grid (#explore-leagues / #explora-ligas) tracking (EN & ES) ──
  {
    const enExploreCases = [
      ['/leagues/', 'leagues', undefined],
      ['/leagues/premier-league/', 'premier-league', 'premier-league'],
      ['/leagues/la-liga/', 'la-liga', 'la-liga'],
      ['/leagues/champions-league/', 'champions-league', 'champions-league'],
      ['/leagues/europa-league/', 'europa-league', 'europa-league'],
      ['/leagues/serie-a/', 'serie-a', 'serie-a'],
      ['/leagues/bundesliga/', 'bundesliga', 'bundesliga'],
      ['/leagues/ligue-1/', 'ligue-1', 'ligue-1'],
      ['/leagues/world-cup/', 'world-cup', 'world-cup'],
      ['/guides/football-wordle-games/', 'football-wordle-games', undefined],
      ['/guides/how-to-play/', 'how-to-play', undefined],
      ['/trivia/', 'trivia', undefined],
      ['/answers/', 'answers', undefined],
    ];
    const esExploreCases = [
      ['/es/ligas/', 'leagues', undefined],
      ['/es/ligas/premier-league/', 'premier-league', 'premier-league'],
      ['/es/ligas/la-liga/', 'la-liga', 'la-liga'],
      ['/es/ligas/champions-league/', 'champions-league', 'champions-league'],
      ['/es/ligas/europa-league/', 'europa-league', 'europa-league'],
      ['/es/ligas/serie-a/', 'serie-a', 'serie-a'],
      ['/es/ligas/bundesliga/', 'bundesliga', 'bundesliga'],
      ['/es/ligas/ligue-1/', 'ligue-1', 'ligue-1'],
      ['/es/ligas/mundial/', 'world-cup', 'world-cup'],
      ['/es/guias/juegos-wordle-futbol/', 'football-wordle-games', undefined],
      ['/es/guias/como-jugar/', 'how-to-play', undefined],
      ['/es/trivia/', 'trivia', undefined],
      ['/es/respuestas/', 'answers', undefined],
    ];

    // Verify the 13 test hrefs match the committed index.html and es/index.html grids
    const enHtml = fs.readFileSync(path.join(REPO_ROOT, 'index.html'), 'utf8');
    const esHtml = fs.readFileSync(path.join(REPO_ROOT, 'es', 'index.html'), 'utf8');
    const extractSectionHrefs = (html, sectionId) => {
      const m = html.match(new RegExp(`<section[^>]+id="${sectionId}"[^>]*>[\\s\\S]*?</section>`));
      assert.ok(m, `Expected section #${sectionId} in lobby HTML`);
      return Array.from(m[0].matchAll(/<a[^>]+href="([^"]+)"/g), (x) => x[1]);
    };
    assert.deepStrictEqual(
      extractSectionHrefs(enHtml, 'explore-leagues'),
      enExploreCases.map(([href]) => href),
      'index.html #explore-leagues must contain the 13 expected card hrefs'
    );
    assert.deepStrictEqual(
      extractSectionHrefs(esHtml, 'explora-ligas'),
      esExploreCases.map(([href]) => href),
      'es/index.html #explora-ligas must contain the 13 expected card hrefs'
    );

    const makeSectionAnchorTarget = (sectionId, href) => {
      const section = { id: sectionId, tagName: 'SECTION', parentNode: null };
      const grid = { id: '', tagName: 'DIV', parentNode: section };
      const anchor = {
        tagName: 'A',
        href,
        parentNode: grid,
        getAttribute: (k) => (k === 'href' ? href : null),
        closest(sel) {
          if (sel === 'a[href]') return this;
          if (
            sel === '#explore-leagues, #explora-ligas' &&
            (sectionId === 'explore-leagues' || sectionId === 'explora-ligas')
          ) {
            return section;
          }
          return null;
        },
      };
      const childSpan = {
        tagName: 'SPAN',
        parentNode: anchor,
        closest: (sel) => anchor.closest(sel),
      };
      return childSpan;
    };

    for (const [locale, url, sectionId, cases] of [
      ['en', 'https://playmaker.best/', 'explore-leagues', enExploreCases],
      ['es', 'https://playmaker.best/es/', 'explora-ligas', esExploreCases],
    ]) {
      const beaconCalls = [];
      const env = createRuntimeEnv({
        url,
        consent: 'granted',
        sendBeacon: (u, b) => {
          beaconCalls.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      for (const [href, expectedTarget, expectedLeagueId] of cases) {
        beaconCalls.length = 0;
        env.gtagCalls.length = 0;

        env.doc.body.dispatchEvent('click', {
          target: makeSectionAnchorTarget(sectionId, href),
        });

        assert.strictEqual(
          beaconCalls.length,
          1,
          `${locale} explore card ${href} must emit 1 beacon-backed event`
        );
        const ev = beaconCalls[0].body;
        assert.strictEqual(ev.eventName, 'content_cta_click');
        assert.strictEqual(ev.from_game, 'lobby');
        assert.strictEqual(ev.method, 'lobby_explore_grid');
        assert.strictEqual(ev.target, expectedTarget);
        assert.strictEqual(ev.locale, locale);
        assert.strictEqual(
          ev.league_id,
          expectedLeagueId,
          `${locale} explore card ${href} league_id mismatch`
        );
        assert.ok(
          ev.extraDetails.includes('surface: lobby_explore'),
          `${locale} explore card ${href} extraDetails must include surface: lobby_explore`
        );

        const gtagCta = env.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'content_cta_click');
        assert.ok(gtagCta, `GA4 must receive content_cta_click for ${locale} ${href}`);
        assert.strictEqual(gtagCta[2].from_game, 'lobby');
        assert.strictEqual(gtagCta[2].method, 'lobby_explore_grid');
        assert.strictEqual(gtagCta[2].target, expectedTarget);
        assert.strictEqual(gtagCta[2].league_id, expectedLeagueId);
        assert.strictEqual(gtagCta[2].transport_type, 'beacon');
      }

      // Clicking a game card inside #games-grid must NOT emit content_cta_click
      beaconCalls.length = 0;
      env.gtagCalls.length = 0;
      env.doc.body.dispatchEvent('click', {
        target: makeSectionAnchorTarget(
          'games-grid',
          locale === 'es' ? '/es/games/linem_up.html' : '/games/linem_up.html'
        ),
      });
      assert.strictEqual(
        beaconCalls.length,
        0,
        `${locale} #games-grid card click must not emit delegated content_cta_click`
      );
      assert.strictEqual(
        env.gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'content_cta_click').length,
        0,
        `${locale} #games-grid card click must not emit GA4 content_cta_click`
      );
    }

    // Consent gating: denied consent emits 0 events on lobby explore clicks
    const deniedBeacons = [];
    const deniedEnv = createRuntimeEnv({
      url: 'https://playmaker.best/',
      consent: 'denied',
      sendBeacon: (u, b) => {
        deniedBeacons.push({ url: u, body: JSON.parse(b) });
        return true;
      },
    });
    deniedEnv.doc.body.dispatchEvent('click', {
      target: makeSectionAnchorTarget('explore-leagues', '/leagues/premier-league/'),
    });
    assert.strictEqual(deniedBeacons.length, 0, 'Denied consent must block explore card beacons');
    assert.strictEqual(
      deniedEnv.gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'content_cta_click').length,
      0,
      'Denied consent must block explore card gtag events'
    );

    console.log(
      '  ✓ Test 32 Passed: All 12 EN (#explore-leagues) and 12 ES (#explora-ligas) lobby explore cards emit beacon-backed content_cta_click without duplicating #games-grid'
    );
  }

  // ── Test 33: Client retention telemetry (Day-0 vs returning day), cross-page preConsentQueue sessionStorage persistence, and GAS retention column mapping ──
  {
    const mkMoreOrLessClick = (id = 'btn-more') => ({
      type: 'click',
      target: {
        closest: (sel) =>
          sel === '#btn-more, #btn-less'
            ? {
                id,
                tagName: 'BUTTON',
                disabled: false,
                hasAttribute: () => false,
                getAttribute: () => null,
              }
            : null,
      },
    });
    const mkGuessKeydown = () => ({
      type: 'keydown',
      key: 'a',
      target: {
        closest: (sel) => (sel === '#guess-input' ? { id: 'guess-input', disabled: false } : null),
      },
    });
    const todayIso = new Date().toISOString().slice(0, 10);
    const shiftDate = (days) =>
      new Date(Date.parse(`${todayIso}T00:00:00.000Z`) + days * 86400000)
        .toISOString()
        .slice(0, 10);

    // 33a. Day-0 visitor finishes 2 games in one browser session -> is_returning_day: false, days_since_last_visit: 0, session_games_completed: 2
    const day0LS = {};
    const day0SS = {};
    const g1Env = createRuntimeEnv({
      url: 'https://playmaker.best/games/top_transfers.html',
      consent: 'granted',
      sharedLocalStorage: day0LS,
      sharedSessionStorage: day0SS,
    });
    new g1Env.FootyUI.FootyStorage('top_transfers').recordResult(100, true, 10, 10, false, 'win');
    g1Env.fetchCalls.length = 0;
    g1Env.gtagCalls.length = 0;
    new g1Env.FootyUI.FootyModal({ modalId: 'result-modal' }).show({
      gameId: 'top_transfers',
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
      lives: 3,
      title: 'COMPLETED!',
    });
    const g1End = g1Env.fetchCalls.find((c) => c.body && c.body.eventName === 'game_end');
    assert.ok(g1End, 'Day-0 Game 1 must emit game_end');
    assert.strictEqual(g1End.body.first_visit_date, todayIso);
    assert.strictEqual(g1End.body.days_since_last_visit, 0);
    assert.strictEqual(g1End.body.is_returning_day, false);
    assert.strictEqual(g1End.body.session_games_completed, 1);
    assert.strictEqual(g1End.body.arcade_streak, 1);

    // Navigate to Game 2 on the same Day 0
    const g2Env = createRuntimeEnv({
      url: 'https://playmaker.best/games/linem_up.html',
      consent: 'granted',
      sharedLocalStorage: day0LS,
      sharedSessionStorage: day0SS,
    });
    new g2Env.FootyUI.FootyStorage('linem_up').recordResult(42, true, 6, 6, false, 'win');
    g2Env.fetchCalls.length = 0;
    g2Env.gtagCalls.length = 0;
    new g2Env.FootyUI.FootyModal({ modalId: 'result-modal' }).show({
      gameId: 'linem_up',
      won: true,
      outcome: 'win',
      score: 6,
      maxScore: 6,
      lives: 3,
      title: 'COMPLETED!',
    });
    const g2End = g2Env.fetchCalls.find((c) => c.body && c.body.eventName === 'game_end');
    const g2Gtag = g2Env.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'game_end');
    assert.ok(g2End, 'Day-0 Game 2 must emit game_end');
    assert.strictEqual(g2End.body.first_visit_date, todayIso);
    assert.strictEqual(g2End.body.days_since_last_visit, 0);
    assert.strictEqual(g2End.body.is_returning_day, false);
    assert.strictEqual(g2End.body.session_games_completed, 2);
    assert.strictEqual(g2End.body.arcade_streak, 1);
    assert.ok(g2Gtag, 'Day-0 Game 2 must forward game_end to gtag');
    assert.strictEqual(g2Gtag[2].is_returning_day, false);
    assert.strictEqual(g2Gtag[2].days_since_last_visit, 0);
    assert.strictEqual(g2Gtag[2].session_games_completed, 2);
    assert.strictEqual(g2Gtag[2].first_visit_date, todayIso);
    assert.strictEqual(g2Gtag[2].arcade_streak, 1);

    // 33b. Returning player on a later UTC date emits is_returning_day: true, positive days_since_last_visit, and current arcade_streak
    const firstDate = shiftDate(-5);
    const yesterday = shiftDate(-1);
    const retLS = {
      footy_v2_first_visit_date: firstDate,
      footy_v2_last_visit_date: yesterday,
      footy_v2_top_transfers: JSON.stringify({
        played: 2,
        won: 2,
        streak: 2,
        bestStreak: 2,
        lastPlayedDate: yesterday,
        lastPuzzleNum: 99,
        history: {
          98: { date: shiftDate(-2), won: true, outcome: 'win', score: 10, maxScore: 10 },
          99: { date: yesterday, won: true, outcome: 'win', score: 10, maxScore: 10 },
        },
      }),
    };
    const retEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/linem_up.html',
      consent: 'granted',
      sharedLocalStorage: retLS,
    });
    new retEnv.FootyUI.FootyStorage('linem_up').recordResult(42, true, 6, 6, false, 'win');
    retEnv.fetchCalls.length = 0;
    new retEnv.FootyUI.FootyModal({ modalId: 'result-modal' }).show({
      gameId: 'linem_up',
      won: true,
      outcome: 'win',
      score: 6,
      maxScore: 6,
      lives: 3,
      title: 'COMPLETED!',
    });
    const retEnd = retEnv.fetchCalls.find((c) => c.body && c.body.eventName === 'game_end');
    assert.ok(retEnd, 'Returning player must emit game_end');
    assert.strictEqual(retEnd.body.first_visit_date, firstDate);
    assert.strictEqual(retEnd.body.days_since_last_visit, 1);
    assert.strictEqual(retEnd.body.is_returning_day, true);
    assert.strictEqual(retEnd.body.arcade_streak, 3);
    assert.strictEqual(retEnd.body.session_games_completed, 1);
    assert.strictEqual(retLS.footy_v2_last_visit_date, todayIso);

    // 33c. Pre-consent events queued on Game 1 survive navigation to Game 2 via sessionStorage and flush on consent grant
    const navLS = {};
    const navSS = {};
    const preGame1Url = 'https://playmaker.best/games/more_or_less.html';
    const preGame2Url = 'https://playmaker.best/games/linem_up.html';
    const preGame1 = createRuntimeEnv({
      url: preGame1Url,
      consent: null,
      sharedLocalStorage: navLS,
      sharedSessionStorage: navSS,
    });
    preGame1.doc.dispatchDocumentEvent('click', mkMoreOrLessClick('btn-more'));
    preGame1.FootyUI.trackEvent('game_end', {
      gameId: 'more_or_less',
      won: true,
      outcome: 'win',
      score: 5,
      maxScore: 5,
    });
    assert.strictEqual(
      preGame1.fetchCalls.length,
      0,
      'Pre-consent events must not send before grant'
    );
    assert.ok(navSS.fa_pre_consent_queue, 'Pre-consent queue must persist in sessionStorage');

    const preGame2 = createRuntimeEnv({
      url: preGame2Url,
      consent: null,
      sharedLocalStorage: navLS,
      sharedSessionStorage: navSS,
    });
    preGame2.doc.dispatchDocumentEvent('keydown', mkGuessKeydown());
    preGame2.FootyUI.FootyConsent.setConsent('granted');
    const flushedNames = preGame2.fetchCalls.map((c) => `${c.body.gameId}:${c.body.eventName}`);
    assert.ok(
      flushedNames.includes('more_or_less:page_view'),
      `Game 1 page_view must survive navigation and flush, got: ${JSON.stringify(flushedNames)}`
    );
    assert.ok(
      flushedNames.includes('more_or_less:game_start'),
      `Game 1 game_start must survive navigation and flush, got: ${JSON.stringify(flushedNames)}`
    );
    assert.ok(
      flushedNames.includes('more_or_less:game_end'),
      `Game 1 game_end must survive navigation and flush, got: ${JSON.stringify(flushedNames)}`
    );
    assert.ok(
      flushedNames.includes('linem_up:page_view'),
      `Game 2 destination page_view must flush after Game 1 replay, got: ${JSON.stringify(flushedNames)}`
    );
    assert.ok(
      flushedNames.includes('linem_up:game_start'),
      `Game 2 game_start must also flush, got: ${JSON.stringify(flushedNames)}`
    );
    const flushedGame1Pv = preGame2.fetchCalls.find(
      (c) => c.body.gameId === 'more_or_less' && c.body.eventName === 'page_view'
    );
    const flushedGame1End = preGame2.fetchCalls.find(
      (c) => c.body.gameId === 'more_or_less' && c.body.eventName === 'game_end'
    );
    const flushedGame2Pv = preGame2.fetchCalls.find(
      (c) => c.body.gameId === 'linem_up' && c.body.eventName === 'page_view'
    );
    assert.strictEqual(flushedGame1Pv.body.url, preGame1Url);
    assert.strictEqual(flushedGame1End.body.url, preGame1Url);
    assert.strictEqual(flushedGame2Pv.body.url, preGame2Url);
    const gtagGame1End = preGame2.gtagCalls.find(
      (c) => c[0] === 'event' && c[1] === 'game_end' && c[2]?.game_id === 'more_or_less'
    );
    assert.ok(gtagGame1End, 'Replayed Game 1 game_end must forward to GA4');
    assert.strictEqual(
      gtagGame1End[2].page_location,
      preGame1Url,
      'Replayed Game 1 GA4 page_location must preserve originating URL'
    );
    assert.strictEqual(
      navSS.fa_pre_consent_queue,
      undefined,
      'sessionStorage pre-consent queue must clear immediately after consent grant flush'
    );

    // 33c-2. Cross-page localized navigation preserves sanitized prior URL, locale, guide/archive_date metadata, and destination page_view
    const esNavLS = {};
    const esNavSS = {};
    const esHubRawUrl =
      'https://playmaker.best/es/jugar/pasa-y-juega/?gclid=test_click_id&c=secret_payload&league=abc123&mode=hub';
    const esHubCleanUrl = 'https://playmaker.best/es/jugar/pasa-y-juega/?mode=hub';
    const esDestUrl = 'https://playmaker.best/games/club_connect.html?mode=pass-and-play';
    const esHubEnv = createRuntimeEnv({
      url: esHubRawUrl,
      consent: null,
      sharedLocalStorage: esNavLS,
      sharedSessionStorage: esNavSS,
    });
    esHubEnv.FootyUI.trackEvent('content_cta_click', {
      to_game: 'club_connect',
      cta_slot: 'hub_card',
    });
    assert.ok(
      esNavSS.fa_pre_consent_queue && !esNavSS.fa_pre_consent_queue.includes('gclid'),
      'Pre-consent queue must sanitize click IDs before persisting to sessionStorage'
    );
    assert.ok(
      !esNavSS.fa_pre_consent_queue.includes('secret_payload') &&
        !esNavSS.fa_pre_consent_queue.includes('abc123'),
      'Pre-consent queue must scrub challenge payloads and private league codes before persisting'
    );
    const esDestEnv = createRuntimeEnv({
      url: esDestUrl,
      consent: null,
      sharedLocalStorage: esNavLS,
      sharedSessionStorage: esNavSS,
    });
    esDestEnv.FootyUI.FootyConsent.setConsent('granted');
    const esHubPv = esDestEnv.fetchCalls.find(
      (c) => c.body.eventName === 'page_view' && c.body.gameId === 'play'
    );
    const esHubCta = esDestEnv.fetchCalls.find((c) => c.body.eventName === 'content_cta_click');
    const esDestPv = esDestEnv.fetchCalls.find(
      (c) => c.body.eventName === 'page_view' && c.body.gameId === 'club_connect'
    );
    assert.ok(esHubPv, 'Prior localized hub page_view must replay on consent grant');
    assert.strictEqual(esHubPv.body.url, esHubCleanUrl);
    assert.strictEqual(esHubPv.body.locale, 'es');
    assert.ok(esHubCta, 'Prior localized hub content_cta_click must replay on consent grant');
    assert.strictEqual(esHubCta.body.url, esHubCleanUrl);
    assert.strictEqual(esHubCta.body.locale, 'es');
    assert.ok(esDestPv, 'Destination club_connect page_view must emit after prior replay');
    assert.strictEqual(esDestPv.body.url, esDestUrl);
    assert.strictEqual(esDestPv.body.locale, 'en');

    // 33c-3. Prior-page guide and archive_date extraDetails derive from replayed URL pathname, and legacy queue entries without url/locale still hydrate safely
    const metaSS = {};
    const guideEnv = createRuntimeEnv({
      url: 'https://playmaker.best/es/guias/como-jugar/',
      consent: null,
      sharedSessionStorage: metaSS,
    });
    guideEnv.FootyUI.trackEvent('content_cta_click', { to_game: 'top_transfers' });
    const ansEnv = createRuntimeEnv({
      url: 'https://playmaker.best/es/respuestas/2026-12-20/',
      consent: null,
      sharedSessionStorage: metaSS,
    });
    ansEnv.FootyUI.trackEvent('archive_replay_click', { gameId: 'top_transfers' });
    // Inject a legacy queue entry lacking url and locale to verify backward-compatible hydration
    const legacyArr = JSON.parse(metaSS.fa_pre_consent_queue);
    legacyArr.push(['how_to_play_open', { gameId: 'top_transfers' }, '2026-12-20T12:00:00.000Z']);
    metaSS.fa_pre_consent_queue = JSON.stringify(legacyArr);

    const destMetaEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/top_transfers.html',
      consent: null,
      sharedSessionStorage: metaSS,
    });
    destMetaEnv.FootyUI.FootyConsent.setConsent('granted');
    const replayedGuideCta = destMetaEnv.fetchCalls.find(
      (c) => c.body.eventName === 'content_cta_click'
    );
    const replayedArchiveClick = destMetaEnv.fetchCalls.find(
      (c) => c.body.eventName === 'archive_replay_click'
    );
    const replayedLegacy = destMetaEnv.fetchCalls.find(
      (c) => c.body.eventName === 'how_to_play_open'
    );
    assert.ok(
      replayedGuideCta && replayedGuideCta.body.extraDetails.includes('guide: como-jugar'),
      `Replayed guide event must derive guide slug from prior URL, got: ${replayedGuideCta?.body?.extraDetails}`
    );
    assert.ok(
      replayedArchiveClick &&
        replayedArchiveClick.body.extraDetails.includes('archive_date: 2026-12-20'),
      `Replayed archive event must derive archive_date from prior URL, got: ${replayedArchiveClick?.body?.extraDetails}`
    );
    assert.ok(replayedLegacy, 'Legacy pre-consent queue entry without url/locale must still flush');
    assert.strictEqual(replayedLegacy.body.url, 'https://playmaker.best/games/top_transfers.html');
    assert.strictEqual(replayedLegacy.body.locale, 'en');
    assert.strictEqual(replayedLegacy.body.referrer, '');
    assert.strictEqual(replayedLegacy.body.league_id, undefined);
    assert.strictEqual(replayedLegacy.body.is_replay, undefined);

    // 33c-4. League + replay visitor navigates to a daily game before consenting -> preserves league_id, is_replay, and sanitized referrer on replayed prior events while omitting them on destination daily events
    const leagueToDailyLS = {};
    const leagueToDailySS = {};
    const leagueReplayUrl =
      'https://playmaker.best/games/top_transfers.html?league=premier-league&replay=1';
    const rawExternalRef =
      'https://www.google.com/search?q=playmaker&gclid=drop_gclid&fbclid=drop_fbclid&c=secret_ch&league=priv999';
    const cleanExternalRef = 'https://www.google.com/search?q=playmaker';
    const dailyDestUrl = 'https://playmaker.best/games/linem_up.html';
    const leaguePageEnv = createRuntimeEnv({
      url: leagueReplayUrl,
      referrer: rawExternalRef,
      consent: null,
      sharedLocalStorage: leagueToDailyLS,
      sharedSessionStorage: leagueToDailySS,
    });
    leaguePageEnv.FootyUI.trackEvent('game_end', {
      gameId: 'top_transfers',
      won: true,
      outcome: 'win',
      score: 5,
      maxScore: 5,
    });
    assert.ok(
      leagueToDailySS.fa_pre_consent_queue,
      'League/replay pre-consent events must persist to sessionStorage'
    );
    assert.ok(
      !leagueToDailySS.fa_pre_consent_queue.includes('drop_gclid') &&
        !leagueToDailySS.fa_pre_consent_queue.includes('drop_fbclid') &&
        !leagueToDailySS.fa_pre_consent_queue.includes('secret_ch') &&
        !leagueToDailySS.fa_pre_consent_queue.includes('priv999'),
      'Pre-consent queue must scrub click IDs, challenge payloads, and private league codes from snapshotted referrer before writing to sessionStorage'
    );
    const dailyDestEnv = createRuntimeEnv({
      url: dailyDestUrl,
      referrer: leagueReplayUrl,
      consent: null,
      sharedLocalStorage: leagueToDailyLS,
      sharedSessionStorage: leagueToDailySS,
    });
    dailyDestEnv.FootyUI.FootyConsent.setConsent('granted');
    const replayedLeaguePv = dailyDestEnv.fetchCalls.find(
      (c) => c.body.eventName === 'page_view' && c.body.gameId === 'top_transfers'
    );
    const replayedLeagueEnd = dailyDestEnv.fetchCalls.find(
      (c) => c.body.eventName === 'game_end' && c.body.gameId === 'top_transfers'
    );
    const destDailyPv = dailyDestEnv.fetchCalls.find(
      (c) => c.body.eventName === 'page_view' && c.body.gameId === 'linem_up'
    );
    assert.ok(replayedLeaguePv, 'Prior league/replay page_view must replay on consent grant');
    assert.strictEqual(replayedLeaguePv.body.league_id, 'premier-league');
    assert.strictEqual(replayedLeaguePv.body.is_replay, true);
    assert.strictEqual(replayedLeaguePv.body.referrer, cleanExternalRef);
    assert.ok(replayedLeagueEnd, 'Prior league/replay game_end must replay on consent grant');
    assert.strictEqual(replayedLeagueEnd.body.league_id, 'premier-league');
    assert.strictEqual(replayedLeagueEnd.body.is_replay, true);
    assert.strictEqual(replayedLeagueEnd.body.referrer, cleanExternalRef);
    const gtagReplayedLeagueEnd = dailyDestEnv.gtagCalls.find(
      (c) => c[0] === 'event' && c[1] === 'game_end' && c[2]?.game_id === 'top_transfers'
    );
    assert.ok(gtagReplayedLeagueEnd, 'Replayed league/replay game_end must forward to GA4');
    assert.strictEqual(gtagReplayedLeagueEnd[2].league_id, 'premier-league');
    assert.strictEqual(gtagReplayedLeagueEnd[2].is_replay, true);
    assert.ok(destDailyPv, 'Destination daily page_view must emit on consent grant');
    assert.strictEqual(destDailyPv.body.league_id, undefined);
    assert.strictEqual(destDailyPv.body.is_replay, undefined);
    assert.strictEqual(destDailyPv.body.referrer, leagueReplayUrl);

    // 33c-5. External landing visitor navigates to a league/replay page before consenting -> landing event keeps sanitized external referrer and omits destination league_id/is_replay, while legacy queue entries also stay isolated
    const dailyToLeagueLS = {};
    const dailyToLeagueSS = {};
    const extLandingUrl = 'https://playmaker.best/';
    const extLandingRef = 'https://t.co/abc123?fbclid=scrub_me&league=secret_code';
    const extLandingCleanRef = 'https://t.co/abc123';
    const destLeagueReplayUrl =
      'https://playmaker.best/games/more_or_less.html?league=la-liga&replay=1';
    const extLandingEnv = createRuntimeEnv({
      url: extLandingUrl,
      referrer: extLandingRef,
      consent: null,
      sharedLocalStorage: dailyToLeagueLS,
      sharedSessionStorage: dailyToLeagueSS,
    });
    assert.strictEqual(extLandingEnv.fetchCalls.length, 0);
    // Also inject a legacy tuple missing url, locale, referrer, league_id, and is_replay
    const mixedQueue = JSON.parse(dailyToLeagueSS.fa_pre_consent_queue);
    mixedQueue.push(['how_to_play_open', { gameId: 'lobby' }, '2026-12-20T12:05:00.000Z']);
    dailyToLeagueSS.fa_pre_consent_queue = JSON.stringify(mixedQueue);

    const destLeagueEnv = createRuntimeEnv({
      url: destLeagueReplayUrl,
      referrer: extLandingUrl,
      consent: null,
      sharedLocalStorage: dailyToLeagueLS,
      sharedSessionStorage: dailyToLeagueSS,
    });
    destLeagueEnv.FootyUI.FootyConsent.setConsent('granted');
    const replayedLandingPv = destLeagueEnv.fetchCalls.find(
      (c) => c.body.eventName === 'page_view' && c.body.gameId === 'lobby'
    );
    const replayedLegacyOnLeague = destLeagueEnv.fetchCalls.find(
      (c) => c.body.eventName === 'how_to_play_open'
    );
    const destLeaguePv = destLeagueEnv.fetchCalls.find(
      (c) => c.body.eventName === 'page_view' && c.body.gameId === 'more_or_less'
    );
    assert.ok(replayedLandingPv, 'Prior landing page_view must replay on consent grant');
    assert.strictEqual(replayedLandingPv.body.referrer, extLandingCleanRef);
    assert.strictEqual(
      replayedLandingPv.body.league_id,
      undefined,
      'Destination league_id must not leak onto prior landing page_view'
    );
    assert.strictEqual(
      replayedLandingPv.body.is_replay,
      undefined,
      'Destination is_replay must not leak onto prior landing page_view'
    );
    assert.ok(replayedLegacyOnLeague, 'Legacy queue entry must flush safely on league destination');
    assert.strictEqual(
      replayedLegacyOnLeague.body.referrer,
      '',
      'Legacy queue entry must not inherit destination referrer'
    );
    assert.strictEqual(
      replayedLegacyOnLeague.body.league_id,
      undefined,
      'Legacy queue entry must not inherit destination league_id'
    );
    assert.strictEqual(
      replayedLegacyOnLeague.body.is_replay,
      undefined,
      'Legacy queue entry must not inherit destination is_replay'
    );
    const gtagLegacyOnLeague = destLeagueEnv.gtagCalls.find(
      (c) => c[0] === 'event' && c[1] === 'how_to_play_open'
    );
    assert.ok(
      gtagLegacyOnLeague,
      'Legacy queue entry must forward to GA4 without destination leaks'
    );
    assert.strictEqual(gtagLegacyOnLeague[2].league_id, undefined);
    assert.strictEqual(gtagLegacyOnLeague[2].is_replay, undefined);
    assert.ok(destLeaguePv, 'Destination league/replay page_view must emit on consent grant');
    assert.strictEqual(destLeaguePv.body.league_id, 'la-liga');
    assert.strictEqual(destLeaguePv.body.is_replay, true);
    assert.strictEqual(destLeaguePv.body.referrer, extLandingUrl);

    // 33d. Consent denial immediately clears persisted sessionStorage pre-consent queue
    const denySS = {};
    const denyGame1 = createRuntimeEnv({
      url: 'https://playmaker.best/games/more_or_less.html',
      consent: null,
      sharedSessionStorage: denySS,
    });
    denyGame1.doc.dispatchDocumentEvent('click', mkMoreOrLessClick('btn-less'));
    assert.ok(denySS.fa_pre_consent_queue);
    denyGame1.FootyUI.FootyConsent.setConsent('denied');
    assert.strictEqual(
      denySS.fa_pre_consent_queue,
      undefined,
      'sessionStorage pre-consent queue must clear immediately on consent denial'
    );

    // 33e. GAS buildEventsRow maps all 5 retention fields without colliding with Timestamp, Game ID, or Session ID
    const retGasCtx = vm.createContext({
      console,
      Logger: { log: () => {} },
      CacheService: {
        getScriptCache: () => ({ get: () => null, put: () => {} }),
      },
    });
    vm.runInContext(
      GAS_CODE +
        '\nthis.ensureEventsHeaders = ensureEventsHeaders; this.buildEventsRow = buildEventsRow;',
      retGasCtx
    );
    const retEmptySheet = {
      getLastColumn: () => 0,
      appendRow: () => {},
      getRange: () => ({
        setFontWeight() {
          return this;
        },
        setBackground() {
          return this;
        },
        setFontColor() {
          return this;
        },
      }),
    };
    const retHeaders = Array.from(retGasCtx.ensureEventsHeaders(retEmptySheet));
    const retRow = retGasCtx.buildEventsRow(
      retHeaders,
      {
        eventName: 'game_end',
        gameId: 'linem_up',
        sessionId: 's_abc123',
        first_visit_date: '2026-12-19',
        days_since_last_visit: 5,
        is_returning_day: true,
        arcade_streak: 4,
        session_games_completed: 2,
      },
      '2026-12-24T12:00:00.000Z'
    );
    assert.strictEqual(retRow[retHeaders.indexOf('Timestamp')], '2026-12-24T12:00:00.000Z');
    assert.strictEqual(retRow[retHeaders.indexOf('Game ID')], 'linem_up');
    assert.strictEqual(retRow[retHeaders.indexOf('Session ID')], 's_abc123');
    assert.strictEqual(retRow[retHeaders.indexOf('First Visit Date')], '2026-12-19');
    assert.strictEqual(retRow[retHeaders.indexOf('Days Since Last Visit')], 5);
    assert.strictEqual(retRow[retHeaders.indexOf('Is Returning Day')], true);
    assert.strictEqual(retRow[retHeaders.indexOf('Arcade Streak')], 4);
    assert.strictEqual(retRow[retHeaders.indexOf('Session Games Completed')], 2);

    console.log(
      '  ✓ Test 33 Passed: Retention fields (Day-0 vs returning day), cross-page preConsentQueue sessionStorage persistence, and GAS retention column mapping'
    );
  }

  // ── Test 34: League quiz lifecycle (start/complete/replay), league spoiler_reveal, and GAS v14 columns ──
  {
    const LEAGUE_QUIZ_CODE = fs.readFileSync(
      path.join(__dirname, '..', 'games', 'league-quiz.js'),
      'utf8'
    );

    // 34a. Delegated spoiler_reveal on <details data-quiz-crawlable="true"> across EN & ES league hubs
    for (const tc of [
      {
        url: 'https://playmaker.best/leagues/premier-league/',
        expectedLeague: 'premier-league',
      },
      {
        url: 'https://playmaker.best/es/ligas/la-liga/',
        expectedLeague: 'la-liga',
      },
      {
        url: 'https://playmaker.best/es/ligas/mundial/',
        expectedLeague: 'world-cup',
      },
    ]) {
      const env = createRuntimeEnv({ url: tc.url, consent: 'granted' });
      const mkDetails = ({ attrs = {}, className = '', open = false } = {}) => ({
        tagName: 'DETAILS',
        nodeType: 1,
        open,
        className,
        classList: { contains: (c) => className.split(/\s+/).includes(c) },
        getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
        hasAttribute: (k) => Object.prototype.hasOwnProperty.call(attrs, k),
        dataset: {},
        parentElement: null,
        parentNode: null,
      });
      const crawlDetails = mkDetails({
        attrs: { 'data-quiz-crawlable': 'true' },
        open: true,
      });
      env.fetchCalls.length = 0;
      env.doc.body.dispatchEvent('toggle', { target: crawlDetails });
      const reveals = env.fetchCalls.filter((c) => c.body && c.body.eventName === 'spoiler_reveal');
      assert.strictEqual(
        reveals.length,
        1,
        `Opening crawlable quiz details on ${tc.url} must emit 1 spoiler_reveal`
      );
      assert.strictEqual(reveals[0].body.from_game, 'leagues');
      assert.strictEqual(reveals[0].body.league_id, tc.expectedLeague);
      assert.strictEqual(reveals[0].body.method, 'details_toggle');
      assert.ok(
        reveals[0].body.extraDetails.includes('surface: league_quiz'),
        `League spoiler_reveal extraDetails must include surface: league_quiz, got: ${reveals[0].body.extraDetails}`
      );

      // Closing, FAQ details, or non-crawlable details must emit nothing
      env.fetchCalls.length = 0;
      crawlDetails.open = false;
      env.doc.body.dispatchEvent('toggle', { target: crawlDetails });
      const plainDetails = mkDetails({ open: true });
      env.doc.body.dispatchEvent('toggle', { target: plainDetails });
      const faqDetails = mkDetails({
        className: 'fa-faq',
        attrs: { 'data-quiz-crawlable': 'true' },
        open: true,
      });
      env.doc.body.dispatchEvent('toggle', { target: faqDetails });
      assert.strictEqual(
        env.fetchCalls.length,
        0,
        `Closing or non-crawlable/FAQ details on ${tc.url} must emit nothing`
      );
    }

    // 34b. Interactive league-quiz.js lifecycle on EN and ES hubs (bounded to start/complete/replay)
    for (const tc of [
      {
        url: 'https://playmaker.best/leagues/premier-league/',
        lang: 'en',
        league: 'Premier League',
        expectedLeagueId: 'premier-league',
      },
      {
        url: 'https://playmaker.best/es/ligas/la-liga/',
        lang: 'es',
        league: 'La Liga',
        expectedLeagueId: 'la-liga',
      },
    ]) {
      const makeQuizEl = (tag = 'DIV') => {
        const classes = new Set();
        const listeners = {};
        const children = [];
        return {
          tagName: tag.toUpperCase(),
          className: '',
          textContent: '',
          disabled: false,
          dataset: {},
          children,
          classList: {
            add: (...cs) => cs.forEach((c) => classes.add(c)),
            remove: (...cs) => cs.forEach((c) => classes.delete(c)),
            contains: (c) => classes.has(c),
          },
          set innerHTML(v) {
            if (v === '') children.length = 0;
          },
          appendChild(c) {
            children.push(c);
            return c;
          },
          querySelectorAll(sel) {
            if (sel === 'button') return children.filter((c) => c.tagName === 'BUTTON');
            return [];
          },
          addEventListener(type, fn) {
            if (!listeners[type]) listeners[type] = [];
            listeners[type].push(fn);
          },
          click() {
            if (this.disabled) return;
            (listeners.click || []).forEach((fn) => fn({ target: this }));
          },
        };
      };

      const statusEl = makeQuizEl('SPAN');
      const scoreEl = makeQuizEl('SPAN');
      const promptEl = makeQuizEl('H3');
      const optionsEl = makeQuizEl('DIV');
      const feedbackEl = makeQuizEl('DIV');
      const nextBtn = makeQuizEl('BUTTON');
      const stageEl = makeQuizEl('DIV');
      const summaryEl = makeQuizEl('DIV');
      const finalScoreEl = makeQuizEl('DIV');
      const replayBtn = makeQuizEl('BUTTON');
      const rootEl = {
        querySelector(sel) {
          return (
            {
              '[data-quiz-status]': statusEl,
              '[data-quiz-score]': scoreEl,
              '[data-quiz-prompt]': promptEl,
              '[data-quiz-options]': optionsEl,
              '[data-quiz-feedback]': feedbackEl,
              '[data-quiz-next]': nextBtn,
              '[data-quiz-stage]': stageEl,
              '[data-quiz-summary]': summaryEl,
              '[data-quiz-final-score]': finalScoreEl,
              '[data-quiz-replay]': replayBtn,
            }[sel] || null
          );
        },
      };
      const payload = {
        lang: tc.lang,
        league: tc.league,
        questions: [
          {
            id: `${tc.expectedLeagueId}-q1`,
            prompt: 'Q1',
            options: ['A', 'B'],
            correctIndex: 0,
            explanation: 'E1',
          },
          {
            id: `${tc.expectedLeagueId}-q2`,
            prompt: 'Q2',
            options: ['C', 'D'],
            correctIndex: 1,
            explanation: 'E2',
          },
        ],
      };
      const dataEl = { textContent: JSON.stringify(payload) };

      const tracked = [];
      const u = new URL(tc.url);
      const quizSandbox = {
        window: {
          location: { pathname: u.pathname, href: tc.url },
          FootyUI: {
            getActiveGameMetadata: () => ({
              gameId: 'leagues',
              league_id: tc.expectedLeagueId,
              locale: tc.lang,
            }),
            trackEvent: (name, params) => tracked.push({ name, params }),
          },
        },
        document: {
          getElementById(id) {
            if (id === 'fa-league-quiz') return rootEl;
            if (id === 'fa-league-quiz-data') return dataEl;
            return null;
          },
          createElement: (tag) => makeQuizEl(tag),
        },
      };
      quizSandbox.globalThis = quizSandbox;
      vm.runInNewContext(LEAGUE_QUIZ_CODE, quizSandbox);

      // Answer Q1 (correct) -> league_quiz_start fires once
      optionsEl.children[0].click();
      assert.strictEqual(tracked.length, 1);
      assert.strictEqual(tracked[0].name, 'league_quiz_start');
      assert.strictEqual(tracked[0].params.league_id, tc.expectedLeagueId);
      assert.strictEqual(tracked[0].params.locale, tc.lang);
      assert.strictEqual(tracked[0].params.question_count, 2);

      // Advance to Q2 and answer (wrong) -> NO second start or per-question event
      nextBtn.click();
      optionsEl.children[0].click();
      assert.strictEqual(tracked.length, 1, 'Must not emit per-question answer events');

      // Finish quiz -> league_quiz_complete fires with score=1, question_count=2
      nextBtn.click();
      assert.strictEqual(tracked.length, 2);
      assert.strictEqual(tracked[1].name, 'league_quiz_complete');
      assert.strictEqual(tracked[1].params.score, 1);
      assert.strictEqual(tracked[1].params.maxScore, 2);
      assert.strictEqual(tracked[1].params.question_count, 2);
      assert.strictEqual(tracked[1].params.league_id, tc.expectedLeagueId);
      assert.strictEqual(tracked[1].params.locale, tc.lang);

      // Click replay -> league_quiz_replay fires and resets startTracked
      replayBtn.click();
      assert.strictEqual(tracked.length, 3);
      assert.strictEqual(tracked[2].name, 'league_quiz_replay');
      assert.strictEqual(tracked[2].params.league_id, tc.expectedLeagueId);
      assert.strictEqual(tracked[2].params.locale, tc.lang);

      // Answering Q1 on run #2 emits league_quiz_start again
      optionsEl.children[0].click();
      assert.strictEqual(tracked.length, 4);
      assert.strictEqual(tracked[3].name, 'league_quiz_start');
    }

    // 34c. GAS v14 columns preserve falsy 0 and false values (ready=false, cached_count=0)
    const v14Cache = new Map();
    const v14GasCtx = vm.createContext({
      console,
      Logger: { log: () => {} },
      CacheService: {
        getScriptCache: () => ({
          get: (k) => (v14Cache.has(k) ? v14Cache.get(k) : null),
          put: (k, v) => v14Cache.set(k, v),
        }),
      },
    });
    vm.runInContext(
      GAS_CODE +
        '\nthis.ensureEventsHeaders = ensureEventsHeaders; this.buildEventsRow = buildEventsRow;',
      v14GasCtx
    );
    const v14EmptySheet = {
      getLastColumn: () => 0,
      appendRow: () => {},
      getRange: () => ({
        setFontWeight() {
          return this;
        },
        setBackground() {
          return this;
        },
        setFontColor() {
          return this;
        },
      }),
    };
    const v14Headers = Array.from(v14GasCtx.ensureEventsHeaders(v14EmptySheet));
    const v14Row = v14GasCtx.buildEventsRow(
      v14Headers,
      {
        eventName: 'offline_pack_ready',
        question_count: 15,
        cached_count: 0,
        total_count: 12,
        ready: false,
        date_key: '2026-12-26',
        trigger_source: 'manual',
      },
      '2026-12-26T00:00:05.000Z'
    );
    assert.strictEqual(v14Row[v14Headers.indexOf('Question Count')], 15);
    assert.strictEqual(v14Row[v14Headers.indexOf('Cached Count')], 0);
    assert.strictEqual(v14Row[v14Headers.indexOf('Total Count')], 12);
    assert.strictEqual(v14Row[v14Headers.indexOf('Ready')], false);
    assert.strictEqual(v14Row[v14Headers.indexOf('Date Key')], '2026-12-26');
    assert.strictEqual(v14Row[v14Headers.indexOf('Trigger Source')], 'manual');

    console.log(
      '  ✓ Test 34 Passed: League quiz lifecycle, league crawlable spoiler_reveal, and GAS v14 event columns verified'
    );
  }

  // =========================================================================
  // TEST 36: Mobile Header Overflow Attribution, Language Switches & Toggles
  // =========================================================================
  {
    const makeDomNode = (tagName, id = '', className = '') => {
      const attrs = {};
      const listeners = {};
      const classes = new Set(
        String(className || '')
          .split(/\s+/)
          .filter(Boolean)
      );
      const children = [];
      const node = {
        nodeType: 1,
        tagName: String(tagName || 'DIV').toUpperCase(),
        id,
        children,
        parentNode: null,
        parentElement: null,
        textContent: '',
        _innerHTML: '',
        style: { setProperty: () => {} },
        dataset: {},
        get className() {
          return Array.from(classes).join(' ');
        },
        set className(v) {
          classes.clear();
          String(v || '')
            .split(/\s+/)
            .filter(Boolean)
            .forEach((c) => classes.add(c));
        },
        get innerHTML() {
          return this._innerHTML;
        },
        set innerHTML(v) {
          this._innerHTML = String(v || '');
          children.length = 0;
          const idMatches = this._innerHTML.matchAll(/\bid="([^"]+)"/g);
          for (const m of idMatches) {
            const stub = makeDomNode('DIV', m[1]);
            stub.parentNode = node;
            stub.parentElement = node;
            children.push(stub);
          }
          if (node.id === 'lang-switcher' && this._innerHTML.includes('<a ')) {
            const aMatches = this._innerHTML.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi);
            for (const m of aMatches) {
              const a = makeDomNode('A');
              const attrStr = m[1] || '';
              for (const am of attrStr.matchAll(/([a-z0-9-]+)="([^"]*)"/gi)) {
                a.setAttribute(am[1], am[2]);
              }
              a.textContent = (m[2] || '').replace(/<[^>]+>/g, '').trim();
              a.parentNode = node;
              a.parentElement = node;
              children.push(a);
            }
          }
        },
        get firstChild() {
          return children[0] || null;
        },
        get nextSibling() {
          if (!this.parentNode) return null;
          const idx = this.parentNode.children.indexOf(this);
          return idx >= 0 ? this.parentNode.children[idx + 1] || null : null;
        },
        classList: {
          add: (...cs) => cs.forEach((c) => classes.add(c)),
          remove: (...cs) => cs.forEach((c) => classes.delete(c)),
          contains: (c) => classes.has(c),
          toggle: (c) => {
            if (classes.has(c)) {
              classes.delete(c);
              return false;
            }
            classes.add(c);
            return true;
          },
        },
        setAttribute: (k, v) => {
          attrs[k] = String(v);
          if (k === 'id') node.id = String(v);
          if (k === 'href') node.href = String(v);
          if (k === 'data-target-lang') node.dataset.targetLang = String(v);
        },
        getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
        hasAttribute: (k) => Object.prototype.hasOwnProperty.call(attrs, k),
        removeAttribute: (k) => {
          delete attrs[k];
        },
        appendChild: (child) => {
          child.parentNode = node;
          child.parentElement = node;
          children.push(child);
          return child;
        },
        insertBefore: (child, ref) => {
          child.parentNode = node;
          child.parentElement = node;
          const idx = ref ? children.indexOf(ref) : -1;
          if (idx >= 0) children.splice(idx, 0, child);
          else children.push(child);
          return child;
        },
        contains: (other) => {
          for (let cur = other; cur; cur = cur.parentNode) {
            if (cur === node) return true;
          }
          return false;
        },
        focus: () => {},
        matches: (sel) => {
          const s = String(sel || '').trim();
          if (s.startsWith('#')) return node.id === s.slice(1);
          if (s.startsWith('.')) return classes.has(s.slice(1));
          if (s === '[data-action="open-feedback"]') {
            return attrs['data-action'] === 'open-feedback';
          }
          if (s === '[role="menuitem"]') return attrs.role === 'menuitem';
          if (s.includes('.')) {
            const [tag, cls] = s.split('.');
            return (!tag || node.tagName === tag.toUpperCase()) && classes.has(cls);
          }
          return node.tagName === s.toUpperCase();
        },
        closest: (sel) => {
          const parts = String(sel || '')
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean);
          for (const p of parts) {
            if (p === '#lang-switcher a' || p === '#fa-header-overflow-menu a') {
              const parentId = p.split(' ')[0].slice(1);
              for (let cur = node; cur; cur = cur.parentNode) {
                if (cur.tagName === 'A') {
                  for (let anc = cur.parentNode; anc; anc = anc.parentNode) {
                    if (anc.id === parentId) return cur;
                  }
                }
              }
              continue;
            }
            for (let cur = node; cur; cur = cur.parentNode) {
              if (cur.matches(p)) return cur;
            }
          }
          return null;
        },
        querySelectorAll: (sel) => {
          const out = [];
          const walk = (el) => {
            for (const c of el.children) {
              if (c.matches(sel)) out.push(c);
              walk(c);
            }
          };
          walk(node);
          return out;
        },
        querySelector: (sel) => node.querySelectorAll(sel)[0] || null,
        addEventListener: (ev, fn) => {
          if (!listeners[ev]) listeners[ev] = [];
          listeners[ev].push(fn);
        },
        removeEventListener: (ev, fn) => {
          if (!listeners[ev]) return;
          listeners[ev] = listeners[ev].filter((h) => h !== fn);
        },
        click: (evObj) => {
          const event = evObj || {
            target: node,
            preventDefault: () => {
              event.defaultPrevented = true;
            },
          };
          if (!event.target) event.target = node;
          // Propagate capture phase on document.body if attached
          let root = node;
          while (root.parentNode) root = root.parentNode;
          if (root._dispatchCapture) root._dispatchCapture('click', event);
          for (const fn of (listeners.click || []).slice()) fn(event);
          return event;
        },
      };
      return node;
    };

    const createOverflowEnv = ({ dynamicLang = true } = {}) => {
      const fetchCalls = [];
      const gtagCalls = [];
      const body = makeDomNode('BODY', 'body');
      const bodyCapture = {};
      const bodyAdd = body.addEventListener;
      body.addEventListener = (ev, fn, useCapture) => {
        if (useCapture) {
          if (!bodyCapture[ev]) bodyCapture[ev] = [];
          bodyCapture[ev].push(fn);
        } else {
          bodyAdd(ev, fn);
        }
      };
      body._dispatchCapture = (ev, eventObj) => {
        for (const fn of (bodyCapture[ev] || []).slice()) fn(eventObj);
      };

      const header = makeDomNode('HEADER', '', 'fa-game-header');
      const controls = makeDomNode('DIV', '', 'fa-game-header-controls');
      const htpBtn = makeDomNode('BUTTON', 'how-to-play-btn');
      const reportBtn = makeDomNode('BUTTON', '', 'fa-header-report-btn');
      reportBtn.setAttribute('data-action', 'open-feedback');
      const switcher = makeDomNode('DIV', 'lang-switcher');
      if (!dynamicLang) switcher.setAttribute('data-preserve', '1');
      const esAnchor = makeDomNode('A');
      esAnchor.setAttribute('href', '/es/games/linem_up.html');
      esAnchor.setAttribute('lang', 'es');
      if (dynamicLang) esAnchor.setAttribute('data-target-lang', 'es');
      esAnchor.textContent = 'ES';
      switcher.appendChild(esAnchor);

      controls.appendChild(htpBtn);
      controls.appendChild(reportBtn);
      controls.appendChild(switcher);
      header.appendChild(controls);

      const noteBar = makeDomNode('DIV', 'game-note-bar');
      const noteText = makeDomNode('SPAN', 'game-note-text');
      noteBar.appendChild(noteText);
      const badge = makeDomNode('SPAN', 'puzzle-badge');
      badge.textContent = '#42';

      body.appendChild(header);
      body.appendChild(noteBar);
      body.appendChild(badge);

      const docListeners = {};
      const mockDoc = {
        readyState: 'loading',
        visibilityState: 'visible',
        referrer: '',
        documentElement: {
          lang: 'en',
          style: { setProperty: () => {} },
          classList: { add: () => {}, remove: () => {}, contains: () => false },
          setAttribute: () => {},
          removeAttribute: () => {},
        },
        head: makeDomNode('HEAD', 'head'),
        body,
        createElement: (tag) => makeDomNode(tag),
        getElementById: (id) => {
          const walk = (el) => {
            if (el.id === id) return el;
            for (const c of el.children) {
              const found = walk(c);
              if (found) return found;
            }
            return null;
          };
          return walk(body);
        },
        querySelector: (sel) => body.querySelector(sel),
        querySelectorAll: (sel) => body.querySelectorAll(sel),
        addEventListener: (ev, fn) => {
          if (!docListeners[ev]) docListeners[ev] = [];
          docListeners[ev].push(fn);
        },
        removeEventListener: () => {},
      };

      const localStorageStore = { playmaker_cookie_consent: 'granted' };
      const sessionStorageStore = {};
      const mockLocalStorage = {
        getItem: (k) =>
          Object.prototype.hasOwnProperty.call(localStorageStore, k) ? localStorageStore[k] : null,
        setItem: (k, v) => {
          localStorageStore[k] = String(v);
        },
        removeItem: (k) => {
          delete localStorageStore[k];
        },
      };
      const mockSessionStorage = {
        getItem: (k) =>
          Object.prototype.hasOwnProperty.call(sessionStorageStore, k)
            ? sessionStorageStore[k]
            : null,
        setItem: (k, v) => {
          sessionStorageStore[k] = String(v);
        },
        removeItem: (k) => {
          delete sessionStorageStore[k];
        },
        key: (i) => Object.keys(sessionStorageStore)[i] || null,
        get length() {
          return Object.keys(sessionStorageStore).length;
        },
      };
      const mockNavigator = {
        userAgent: 'node-test',
        onLine: true,
        sendBeacon: (u, bodyStr) => {
          const parsed = JSON.parse(bodyStr);
          if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
            parsed.events.forEach((ev) => fetchCalls.push(ev));
          } else {
            fetchCalls.push(parsed);
          }
          return true;
        },
      };
      const mockSetTimeout = (fn, ms) => {
        if (ms === 5000 && typeof fn === 'function') {
          fn();
          return null;
        }
        return 0;
      };
      const mockWin = {
        location: {
          href: 'https://playmaker.best/games/linem_up.html',
          hostname: 'playmaker.best',
          pathname: '/games/linem_up.html',
          search: '',
          hash: '',
          origin: 'https://playmaker.best',
        },
        document: mockDoc,
        localStorage: mockLocalStorage,
        sessionStorage: mockSessionStorage,
        navigator: mockNavigator,
        setTimeout: mockSetTimeout,
        clearTimeout: () => {},
        PUZZLE_NUMBER: 42,
        PUZZLE_ID: 1042,
        gtag: (...args) => gtagCalls.push(args),
        dataLayer: [],
        fetch: (u, opts) => {
          const parsed = opts && opts.body ? JSON.parse(opts.body) : null;
          if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
            parsed.events.forEach((ev) => fetchCalls.push(ev));
          } else if (parsed) {
            fetchCalls.push(parsed);
          }
          return Promise.resolve({
            ok: true,
            text: () => Promise.resolve(JSON.stringify({ status: 'success' })),
            json: () => Promise.resolve({ status: 'success' }),
          });
        },
        addEventListener: () => {},
        removeEventListener: () => {},
        matchMedia: () => ({ matches: false }),
        FootyI18n: {
          lang: 'en',
          getLang: () => 'en',
          setLang: () => {},
          t: (k, fb) => fb || k,
          getCounterpartUrl: (c) =>
            c === 'es' ? '/es/games/linem_up.html' : '/games/linem_up.html',
        },
      };

      const ctx = vm.createContext({
        window: mockWin,
        self: mockWin,
        globalThis: mockWin,
        document: mockDoc,
        location: mockWin.location,
        navigator: mockNavigator,
        localStorage: mockLocalStorage,
        sessionStorage: mockSessionStorage,
        fetch: mockWin.fetch,
        FootyI18n: mockWin.FootyI18n,
        URL,
        URLSearchParams,
        console,
        setTimeout: mockSetTimeout,
        clearTimeout: () => {},
        setInterval: () => ({ unref: () => {} }),
        clearInterval: () => {},
        requestAnimationFrame: (fn) => fn(),
        Date,
        Math,
        JSON,
        Intl,
        Map,
        Set,
        Promise,
      });

      vm.runInContext(FOOTY_UI_CODE, ctx);
      for (const fn of (docListeners.DOMContentLoaded || []).slice()) fn();

      return { mockDoc, fetchCalls, gtagCalls, FootyUI: mockWin.FootyUI, reportBtn, esAnchor };
    };

    // 34a. Dynamic switcher: overflow menu open, data info toggle, language switch deduplication, proxied actions & desktop preservation
    {
      const env = createOverflowEnv({ dynamicLang: true });
      const { mockDoc, fetchCalls, reportBtn } = env;

      // Info drawer toggle (.fa-note-toggle) emits data_info_toggle with expanded/collapsed
      const noteToggle = mockDoc.querySelector('.fa-note-toggle');
      assert.ok(noteToggle, '.fa-note-toggle must be mounted in #game-note-bar');
      noteToggle.click();
      noteToggle.click();
      const infoEvents = fetchCalls.filter((e) => e.eventName === 'data_info_toggle');
      assert.strictEqual(infoEvents.length, 2, 'Expected 2 data_info_toggle events');
      assert.strictEqual(infoEvents[0].value, 'expanded');
      assert.strictEqual(infoEvents[0].entry_source, 'note_toggle_btn');
      assert.strictEqual(infoEvents[1].value, 'collapsed');

      // Open overflow menu (#fa-header-more-btn) emits header_overflow_open on open only
      const moreBtn = mockDoc.getElementById('fa-header-more-btn');
      assert.ok(moreBtn, '#fa-header-more-btn must be mounted');
      moreBtn.click(); // open
      moreBtn.click(); // close
      moreBtn.click(); // open again
      const overflowOpens = fetchCalls.filter((e) => e.eventName === 'header_overflow_open');
      assert.strictEqual(overflowOpens.length, 2, 'header_overflow_open must fire only on open');
      assert.strictEqual(overflowOpens[0].entry_source, 'header_more_btn');

      // Dynamic overflow language link copies data-target-lang and fires exactly 1 language_switch_click
      const menu = mockDoc.getElementById('fa-header-overflow-menu');
      const overflowEsLink = menu
        .querySelectorAll('a')
        .find((a) => a.getAttribute('data-target-lang') === 'es');
      assert.ok(overflowEsLink, 'Overflow language link must copy data-target-lang="es"');
      const clickEv = overflowEsLink.click();
      assert.strictEqual(
        clickEv.defaultPrevented,
        true,
        'Dynamic overflow link must preventDefault and proxy'
      );
      const dynLangEvents = fetchCalls.filter((e) => e.eventName === 'language_switch_click');
      assert.strictEqual(
        dynLangEvents.length,
        1,
        'Dynamic overflow language click must not double-fire'
      );
      assert.strictEqual(dynLangEvents[0].entry_source, 'mobile_overflow_menu');
      assert.strictEqual(dynLangEvents[0].source_locale, 'en');
      assert.strictEqual(dynLangEvents[0].target_locale, 'es');

      // Direct desktop #lang-switcher click keeps desktop attribution (no mobile_overflow_menu)
      const desktopEsLink = mockDoc
        .getElementById('lang-switcher')
        .querySelectorAll('a')
        .find((a) => a.getAttribute('data-target-lang') === 'es');
      desktopEsLink.click();
      const allLangEvents = fetchCalls.filter((e) => e.eventName === 'language_switch_click');
      assert.strictEqual(allLangEvents.length, 2);
      assert.strictEqual(allLangEvents[1].entry_source, undefined);

      // Proxied overflow actions emit mobile_overflow_menu
      const clickOverflowItem = (predicate) => {
        moreBtn.click(); // open menu
        const m = mockDoc.getElementById('fa-header-overflow-menu');
        const btn = m.querySelectorAll('button').find(predicate);
        assert.ok(btn, 'Expected overflow menu button');
        btn.click();
      };

      clickOverflowItem((b) => b.getAttribute('data-source-id') === 'stats-btn');
      clickOverflowItem((b) => b.getAttribute('data-source-id') === 'fa-settings-btn');
      clickOverflowItem((b) => b.getAttribute('data-source-id') === 'fa-open-challenge-btn');
      clickOverflowItem((b) => !b.getAttribute('data-source-id')); // Report Issue

      assert.strictEqual(
        fetchCalls.find((e) => e.eventName === 'stats_modal_open')?.entry_source,
        'mobile_overflow_menu'
      );
      assert.strictEqual(
        fetchCalls.find((e) => e.eventName === 'settings_modal_open')?.entry_source,
        'mobile_overflow_menu'
      );
      assert.strictEqual(
        fetchCalls.find((e) => e.eventName === 'open_challenge_create_opened')?.entry_source,
        'mobile_overflow_menu'
      );
      assert.strictEqual(
        fetchCalls.find((e) => e.eventName === 'feedback_open')?.entry_source,
        'mobile_overflow_menu'
      );

      // Direct desktop clicks afterward preserve desktop entry_source values
      mockDoc.getElementById('stats-btn').click();
      mockDoc.getElementById('fa-settings-btn').click();
      mockDoc.getElementById('fa-open-challenge-btn').click();
      reportBtn.click();

      const statsOpens = fetchCalls.filter((e) => e.eventName === 'stats_modal_open');
      const settingsOpens = fetchCalls.filter((e) => e.eventName === 'settings_modal_open');
      const ocOpens = fetchCalls.filter((e) => e.eventName === 'open_challenge_create_opened');
      const fbOpens = fetchCalls.filter((e) => e.eventName === 'feedback_open');

      assert.strictEqual(statsOpens.length, 2);
      assert.strictEqual(statsOpens[1].entry_source, undefined);
      assert.strictEqual(settingsOpens.length, 2);
      assert.strictEqual(settingsOpens[1].entry_source, 'header_settings_btn');
      assert.strictEqual(ocOpens.length, 2);
      assert.strictEqual(ocOpens[1].entry_source, 'header_btn');
      assert.strictEqual(fbOpens.length, 2);
      assert.strictEqual(fbOpens[1].entry_source, undefined);

      // Throwing click handler must still clear _faEntrySourceOverride in finally
      const settingsBtn = mockDoc.getElementById('fa-settings-btn');
      let shouldThrow = true;
      settingsBtn.addEventListener('click', () => {
        if (shouldThrow) {
          shouldThrow = false;
          throw new Error('simulated click failure');
        }
      });
      moreBtn.click();
      const settingsOverflowBtn = mockDoc
        .getElementById('fa-header-overflow-menu')
        .querySelectorAll('button')
        .find((b) => b.getAttribute('data-source-id') === 'fa-settings-btn');
      assert.throws(() => settingsOverflowBtn.click(), /simulated click failure/);
      assert.strictEqual(
        settingsBtn._faEntrySourceOverride,
        undefined,
        '_faEntrySourceOverride must be cleared in finally even when click throws'
      );
      settingsBtn.click();
      const afterThrowSettings = fetchCalls.filter((e) => e.eventName === 'settings_modal_open');
      assert.strictEqual(
        afterThrowSettings[afterThrowSettings.length - 1].entry_source,
        'header_settings_btn'
      );
    }

    // 34b. Static/preserved #lang-switcher (no data-target-lang) in mobile overflow emits language_switch_click with entry_source: mobile_overflow_menu
    {
      const env = createOverflowEnv({ dynamicLang: false });
      const { mockDoc, fetchCalls } = env;
      mockDoc.getElementById('fa-header-more-btn').click();
      const menu = mockDoc.getElementById('fa-header-overflow-menu');
      const staticOverflowLink = menu.querySelectorAll('a')[0];
      assert.ok(staticOverflowLink, 'Static overflow language link must exist');
      assert.strictEqual(
        staticOverflowLink.getAttribute('data-target-lang'),
        'es',
        'Static overflow language link must receive data-target-lang'
      );
      const ev = staticOverflowLink.click();
      assert.strictEqual(
        ev.defaultPrevented,
        undefined,
        'Static overflow language link must allow direct navigation'
      );
      const langEvents = fetchCalls.filter((e) => e.eventName === 'language_switch_click');
      assert.strictEqual(langEvents.length, 1, 'Static overflow language link must emit 1 event');
      assert.strictEqual(langEvents[0].entry_source, 'mobile_overflow_menu');
      assert.strictEqual(langEvents[0].source_locale, 'en');
      assert.strictEqual(langEvents[0].target_locale, 'es');
    }

    console.log(
      '  ✓ Test 36 Passed: Mobile overflow menu open, data info toggle, static/dynamic language switches, proxied actions, try/finally cleanup, and desktop attribution preservation'
    );
  }

  // ── Test 35: Daily leaderboard preConsentQueue protection, beacon CTA, & surface forwarding ──
  {
    // 35a. Pre-consent queue saturation (>20 items) preserves daily_leaderboard_* events
    const satEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/top_transfers.html',
      consent: null,
    });
    satEnv.FootyUI.trackEvent('daily_leaderboard_modal_open', {
      entry_source: 'lobby_card',
      surface: 'full_modal',
      value: 'daily',
      locale: 'en',
    });
    for (let i = 0; i < 25; i++) {
      satEnv.FootyUI.trackEvent('stats_modal_game_select', { to_game: `g_${i}` });
    }
    satEnv.FootyUI.trackEvent('daily_leaderboard_sync', {
      entry_source: 'post_game_modal',
      method: 'manual_submit',
      daily_completed: 2,
      locale: 'en',
    });
    satEnv.FootyConsent.setConsent('granted');

    const flushedNames = satEnv.fetchCalls.map((c) => c.body?.eventName);
    assert.ok(
      flushedNames.includes('daily_leaderboard_modal_open'),
      'daily_leaderboard_modal_open must survive preConsentQueue saturation'
    );
    assert.ok(
      flushedNames.includes('daily_leaderboard_sync'),
      'daily_leaderboard_sync must evict unprotected events and survive preConsentQueue saturation'
    );

    // 35b. daily_leaderboard_cta_click uses beacon transport (NAVIGATION_EVENTS)
    const beaconCalls = [];
    const ctaEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/top_transfers.html',
      consent: 'granted',
      sendBeacon: (url, body) => {
        beaconCalls.push({ url, body: JSON.parse(body) });
        return true;
      },
    });
    ctaEnv.fetchCalls.length = 0;
    ctaEnv.gtagCalls.length = 0;
    ctaEnv.FootyUI.trackEvent('daily_leaderboard_cta_click', {
      entry_source: 'post_game_modal',
      surface: 'post_game_modal',
      locale: 'en',
    });
    const beaconEv = beaconCalls.find((b) => b.body?.eventName === 'daily_leaderboard_cta_click');
    assert.ok(beaconEv, 'daily_leaderboard_cta_click must dispatch via navigator.sendBeacon');
    assert.strictEqual(beaconEv.body.entry_source, 'post_game_modal');
    assert.strictEqual(beaconEv.body.surface, 'post_game_modal');
    const ctaGtag = ctaEnv.gtagCalls.find(
      (c) => c[0] === 'event' && c[1] === 'daily_leaderboard_cta_click'
    );
    assert.ok(ctaGtag, 'daily_leaderboard_cta_click must forward to gtag');
    assert.strictEqual(ctaGtag[2].transport_type, 'beacon');
    assert.strictEqual(ctaGtag[2].surface, 'post_game_modal');

    // 35c. surface forwards to webhook, gtag, and GAS buildEventsRow without colliding with Share Surface
    ctaEnv.FootyUI.trackEvent('community_benchmark_render', {
      gameId: 'passport_fc',
      puzzleNum: 105,
      surface: 'post_game_modal',
      reason: 'ready',
      method: 'cache_hit',
      locale: 'en',
    });
    const benchWebhook = ctaEnv.fetchCalls.find(
      (c) => c.body?.eventName === 'community_benchmark_render'
    );
    assert.ok(benchWebhook, 'community_benchmark_render must dispatch to webhook');
    assert.strictEqual(benchWebhook.body.surface, 'post_game_modal');
    assert.strictEqual(benchWebhook.body.reason, 'ready');
    assert.strictEqual(benchWebhook.body.method, 'cache_hit');
    const benchGtag = ctaEnv.gtagCalls.find(
      (c) => c[0] === 'event' && c[1] === 'community_benchmark_render'
    );
    assert.ok(benchGtag, 'community_benchmark_render must forward to gtag');
    assert.strictEqual(benchGtag[2].surface, 'post_game_modal');
    assert.strictEqual(benchGtag[2].reason, 'ready');

    const surfGasCtx = vm.createContext({
      console,
      Logger: { log: () => {} },
      CacheService: { getScriptCache: () => ({ get: () => null, put: () => {} }) },
    });
    vm.runInContext(
      GAS_CODE +
        '\nthis.ensureEventsHeaders = ensureEventsHeaders; this.buildEventsRow = buildEventsRow;',
      surfGasCtx
    );
    const surfEmptySheet = {
      getLastColumn: () => 0,
      appendRow: () => {},
      getRange: () => ({
        setFontWeight() {
          return this;
        },
        setBackground() {
          return this;
        },
        setFontColor() {
          return this;
        },
      }),
    };
    const surfHeaders = Array.from(surfGasCtx.ensureEventsHeaders(surfEmptySheet));
    const surfRow = surfGasCtx.buildEventsRow(
      surfHeaders,
      {
        eventName: 'community_benchmark_render',
        surface: 'stats_modal',
        share_surface: 'result_modal_share_btn',
      },
      '2026-12-25T12:00:00.000Z'
    );
    assert.strictEqual(surfRow[surfHeaders.indexOf('Surface')], 'stats_modal');
    assert.strictEqual(surfRow[surfHeaders.indexOf('Share Surface')], 'result_modal_share_btn');

    console.log(
      '  ✓ Test 35 Passed: Daily leaderboard preConsentQueue protection, beacon CTA navigation, and surface EXTRA_EVENT_KEYS + GAS mapping'
    );
  }

  // Test 37: Private league invite URL scrubbing (client + GAS), attribution fallback, and preConsentQueue protection
  {
    // 37a. EN lobby with ?league=AB12CD strips league from payload.url and sets private_league_invite + social_share
    const inviteEn = createRuntimeEnv({
      url: 'https://playmaker.best/?league=AB12CD',
      consent: 'granted',
    });
    inviteEn.FootyUI.trackEvent('page_view');
    const enPv = inviteEn.fetchCalls.find((c) => c.body?.eventName === 'page_view');
    assert.ok(enPv, 'EN private league invite must emit page_view');
    assert.strictEqual(
      enPv.body.url,
      'https://playmaker.best/',
      '6-char private invite code must be stripped from payload.url'
    );
    assert.ok(!enPv.body.url.includes('AB12CD'), 'payload.url must never contain raw invite code');
    assert.strictEqual(enPv.body.urlSource, 'private_league_invite');
    assert.strictEqual(enPv.body.utmMedium, 'social_share');

    // 37b. ES lobby with ?league=XY98ZW&foo=1#league=XY98ZW strips query & hash invite codes while preserving other params
    const inviteEs = createRuntimeEnv({
      url: 'https://playmaker.best/es/?league=XY98ZW&foo=1#league=XY98ZW',
      consent: 'granted',
    });
    inviteEs.FootyUI.trackEvent('page_view');
    const esPv = inviteEs.fetchCalls.find((c) => c.body?.eventName === 'page_view');
    assert.ok(esPv, 'ES private league invite must emit page_view');
    assert.strictEqual(esPv.body.url, 'https://playmaker.best/es/?foo=1');
    assert.ok(!esPv.body.url.includes('XY98ZW'));
    assert.strictEqual(esPv.body.urlSource, 'private_league_invite');
    assert.strictEqual(esPv.body.utmMedium, 'social_share');

    // 37c. Explicit UTM or external referrer takes precedence over private_league_invite fallback, while URL is still scrubbed
    const inviteWithUtm = createRuntimeEnv({
      url: 'https://playmaker.best/?league=AB12CD&utm_source=whatsapp&utm_medium=social',
      consent: 'granted',
    });
    inviteWithUtm.FootyUI.trackEvent('page_view');
    const utmPv = inviteWithUtm.fetchCalls.find((c) => c.body?.eventName === 'page_view');
    assert.strictEqual(
      utmPv.body.url,
      'https://playmaker.best/?utm_source=whatsapp&utm_medium=social'
    );
    assert.strictEqual(utmPv.body.urlSource, 'whatsapp');
    assert.strictEqual(utmPv.body.utmMedium, 'social');

    // 37d. Public League Mode slugs (?league=premier-league, ?league=mundial) remain intact in payload.url and do not trigger private_league_invite
    const pubEn = createRuntimeEnv({
      url: 'https://playmaker.best/games/top_transfers.html?league=premier-league',
      consent: 'granted',
    });
    pubEn.FootyUI.trackEvent('page_view');
    const pubEnPv = pubEn.fetchCalls.find((c) => c.body?.eventName === 'page_view');
    assert.strictEqual(
      pubEnPv.body.url,
      'https://playmaker.best/games/top_transfers.html?league=premier-league'
    );
    assert.strictEqual(pubEnPv.body.urlSource, '');
    assert.strictEqual(pubEnPv.body.utmMedium, '');

    const pubEs = createRuntimeEnv({
      url: 'https://playmaker.best/es/games/top_transfers.html?league=mundial',
      consent: 'granted',
    });
    pubEs.FootyUI.trackEvent('page_view');
    const pubEsPv = pubEs.fetchCalls.find((c) => c.body?.eventName === 'page_view');
    assert.strictEqual(
      pubEsPv.body.url,
      'https://playmaker.best/es/games/top_transfers.html?league=mundial'
    );
    assert.strictEqual(pubEsPv.body.urlSource, '');
    assert.strictEqual(pubEsPv.body.utmMedium, '');

    // 37e. preConsentQueue protects private_league_* events when queue reaches PRE_CONSENT_QUEUE_MAX (20)
    const preEnv = createRuntimeEnv({
      url: 'https://playmaker.best/?league=AB12CD',
      consent: null,
    });
    for (let i = 0; i < 20; i++) {
      preEnv.FootyUI.trackEvent('guess', { guess: `unprotected_${i}` });
    }
    preEnv.FootyUI.trackEvent('private_league_join', {
      entry_source: 'deep_link',
      locale: 'en',
    });
    assert.strictEqual(
      preEnv.fetchCalls.length,
      0,
      'Pre-consent events must not send before grant'
    );
    preEnv.FootyConsent.setConsent('granted');
    const flushedNames = preEnv.fetchCalls.map((c) => c.body?.eventName);
    assert.ok(
      flushedNames.includes('private_league_join'),
      'private_league_join must survive 20-event pre-consent queue eviction and flush on grant'
    );
    const joinEv = preEnv.fetchCalls.find((c) => c.body?.eventName === 'private_league_join');
    assert.strictEqual(joinEv.body.url, 'https://playmaker.best/');

    // 37f. google-apps-script.js server-side URL scrubbing removes legacy ?league=AB12CD and preserves public slugs
    const gasCtx = vm.createContext({
      console,
      Logger: { log: () => {} },
      CacheService: { getScriptCache: () => ({ get: () => null, put: () => {} }) },
    });
    vm.runInContext(
      GAS_CODE +
        '\nthis.ensureEventsHeaders = ensureEventsHeaders; this.buildEventsRow = buildEventsRow;',
      gasCtx
    );
    const emptySheet = {
      getLastColumn: () => 0,
      appendRow: () => {},
      getRange: () => ({
        setFontWeight() {
          return this;
        },
        setBackground() {
          return this;
        },
        setFontColor() {
          return this;
        },
      }),
    };
    const headers = Array.from(gasCtx.ensureEventsHeaders(emptySheet));
    const urlIdx = headers.indexOf('URL');
    assert.ok(urlIdx >= 0, 'Expected URL header column in Events sheet');

    const rowScrubbed = gasCtx.buildEventsRow(
      headers,
      { eventName: 'page_view', url: 'https://playmaker.best/?league=AB12CD' },
      '2026-12-26T12:00:00.000Z'
    );
    assert.strictEqual(rowScrubbed[urlIdx], 'https://playmaker.best/');

    const rowScrubbedKeepUtm = gasCtx.buildEventsRow(
      headers,
      {
        eventName: 'page_view',
        url: 'https://playmaker.best/es/?utm_source=whatsapp&league=AB12CD&utm_medium=social_share#league=AB12CD',
      },
      '2026-12-26T12:00:00.000Z'
    );
    assert.strictEqual(
      rowScrubbedKeepUtm[urlIdx],
      'https://playmaker.best/es/?utm_source=whatsapp&utm_medium=social_share'
    );

    const rowPublicEn = gasCtx.buildEventsRow(
      headers,
      {
        eventName: 'page_view',
        url: 'https://playmaker.best/games/top_transfers.html?league=premier-league',
      },
      '2026-12-26T12:00:00.000Z'
    );
    assert.strictEqual(
      rowPublicEn[urlIdx],
      'https://playmaker.best/games/top_transfers.html?league=premier-league'
    );

    const rowPublicEs = gasCtx.buildEventsRow(
      headers,
      {
        eventName: 'page_view',
        url: 'https://playmaker.best/es/games/top_transfers.html?league=mundial#section',
      },
      '2026-12-26T12:00:00.000Z'
    );
    assert.strictEqual(
      rowPublicEs[urlIdx],
      'https://playmaker.best/es/games/top_transfers.html?league=mundial#section'
    );

    console.log(
      '  ✓ Test 37 Passed: Private league URL scrubbing (client + GAS), private_league_invite attribution, and preConsentQueue protection'
    );
  }

  // ── Test 38: Single-segment league hub CTAs and 404 recovery CTAs ──
  {
    const makeDomNode = (tagName, { className = '', attrs = {} } = {}) => {
      const classes = new Set(className.split(/\s+/).filter(Boolean));
      const attrMap = Object.assign({}, attrs);
      const node = {
        tagName: tagName.toUpperCase(),
        className,
        classList: { contains: (c) => classes.has(c) },
        parentNode: null,
        parentElement: null,
        children: [],
        getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrMap, k) ? attrMap[k] : null),
        hasAttribute: (k) => Object.prototype.hasOwnProperty.call(attrMap, k),
        appendChild(child) {
          child.parentNode = this;
          child.parentElement = this;
          this.children.push(child);
          return child;
        },
      };
      if (attrs.href) node.href = attrs.href;
      return node;
    };

    // 38a. Single-segment EN & ES league hub cards inside <main> emit content_cta_click,
    //      while header, footer, breadcrumb, unknown league slug, and unknown two-segment mode slug links emit nothing
    for (const tc of [
      {
        url: 'https://playmaker.best/play/practice/',
        expectedFrom: 'play',
        hubHref: '/leagues/premier-league/',
        expectedLeague: 'premier-league',
        breadcrumbLabel: 'Breadcrumb',
        unknownLeagueHref: '/leagues/unknown-league/',
        unknownModeHref: '/leagues/premier-league/unknown-mode/',
      },
      {
        url: 'https://playmaker.best/es/jugar/practica/',
        expectedFrom: 'play',
        hubHref: '/es/ligas/mundial/',
        expectedLeague: 'world-cup',
        breadcrumbLabel: 'Ruta de navegación',
        unknownLeagueHref: '/es/ligas/desconocida/',
        unknownModeHref: '/es/ligas/mundial/modo-desconocido/',
      },
      {
        url: 'https://playmaker.best/leagues/',
        expectedFrom: 'leagues',
        hubHref: '/leagues/champions-league/',
        expectedLeague: 'champions-league',
        breadcrumbLabel: 'Breadcrumb',
        unknownLeagueHref: '/leagues/not-a-league/',
        unknownModeHref: '/leagues/champions-league/not-a-mode/',
      },
      {
        url: 'https://playmaker.best/nations/',
        expectedFrom: 'nations',
        hubHref: '/leagues/world-cup/',
        expectedLeague: 'world-cup',
        breadcrumbLabel: 'Breadcrumb',
        unknownLeagueHref: '/leagues/fictional-cup/',
        unknownModeHref: '/leagues/world-cup/not-a-mode/',
      },
    ]) {
      const beaconCalls = [];
      const env = createRuntimeEnv({
        url: tc.url,
        consent: 'granted',
        sendBeacon: (u, b) => {
          beaconCalls.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      env.fetchCalls.length = 0;
      env.gtagCalls.length = 0;

      const header = makeDomNode('header');
      const headerLink = makeDomNode('a', { attrs: { href: tc.hubHref } });
      header.appendChild(headerLink);

      const footer = makeDomNode('footer');
      const footerLink = makeDomNode('a', { attrs: { href: tc.hubHref } });
      footer.appendChild(footerLink);

      const main = makeDomNode('main');
      const crumbNav = makeDomNode('nav', { attrs: { 'aria-label': tc.breadcrumbLabel } });
      const crumbLink = makeDomNode('a', { attrs: { href: tc.hubHref } });
      crumbNav.appendChild(crumbLink);
      main.appendChild(crumbNav);

      const cardSection = makeDomNode('section');
      const hubCardLink = makeDomNode('a', { attrs: { href: tc.hubHref } });
      const unknownLeagueLink = makeDomNode('a', { attrs: { href: tc.unknownLeagueHref } });
      const unknownModeLink = makeDomNode('a', { attrs: { href: tc.unknownModeHref } });
      cardSection.appendChild(hubCardLink);
      cardSection.appendChild(unknownLeagueLink);
      cardSection.appendChild(unknownModeLink);
      main.appendChild(cardSection);

      // Header, footer, breadcrumb, unknown-slug, and unknown two-segment links must emit nothing
      for (const ignored of [
        headerLink,
        footerLink,
        crumbLink,
        unknownLeagueLink,
        unknownModeLink,
      ]) {
        env.doc.body.dispatchEvent('click', { target: ignored });
      }
      assert.strictEqual(
        beaconCalls.length,
        0,
        `Header, footer, breadcrumb, and unknown-slug league links on ${tc.url} must emit no beacon events`
      );
      assert.strictEqual(
        env.fetchCalls.length,
        0,
        `Header, footer, breadcrumb, and unknown-slug league links on ${tc.url} must emit no fetch events`
      );

      // Primary <main> single-segment league hub card emits content_cta_click
      env.doc.body.dispatchEvent('click', { target: hubCardLink });
      assert.strictEqual(
        beaconCalls.length,
        1,
        `Single-segment league hub card ${tc.hubHref} on ${tc.url} must dispatch via sendBeacon`
      );
      assert.strictEqual(beaconCalls[0].body.eventName, 'content_cta_click');
      assert.strictEqual(beaconCalls[0].body.from_game, tc.expectedFrom);
      assert.strictEqual(beaconCalls[0].body.to_game, 'leagues');
      assert.strictEqual(beaconCalls[0].body.target, tc.expectedLeague);
      assert.strictEqual(beaconCalls[0].body.league_id, tc.expectedLeague);
      assert.ok(
        beaconCalls[0].body.extraDetails.includes(
          `surface: ${tc.expectedFrom}_cta | cta: league_hub`
        ),
        `League hub CTA on ${tc.url} must include surface: ${tc.expectedFrom}_cta | cta: league_hub`
      );

      const gtagCta = env.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'content_cta_click');
      assert.ok(gtagCta, `GA4 must receive content_cta_click for ${tc.hubHref} on ${tc.url}`);
      assert.strictEqual(gtagCta[2].from_game, tc.expectedFrom);
      assert.strictEqual(gtagCta[2].to_game, 'leagues');
      assert.strictEqual(gtagCta[2].league_id, tc.expectedLeague);
      assert.strictEqual(gtagCta[2].transport_type, 'beacon');
    }

    // 38b. <main> recovery CTAs on /404.html and /es/404.html emit content_cta_click with from_game='404',
    //      while header, footer, and breadcrumb links emit nothing
    for (const tc of [
      {
        url: 'https://playmaker.best/404.html',
        expectedLocale: 'en',
        lobbyHref: '/',
        topTransfersHref: '/games/top_transfers.html',
        passportHref: '/games/passport_fc.html',
        aboutHref: '/about.html',
        breadcrumbLabel: 'Breadcrumb',
      },
      {
        url: 'https://playmaker.best/es/404.html',
        expectedLocale: 'es',
        lobbyHref: '/es/',
        topTransfersHref: '/es/games/top_transfers.html',
        passportHref: '/es/games/passport_fc.html',
        aboutHref: '/es/about.html',
        breadcrumbLabel: 'Ruta de navegación',
      },
    ]) {
      const beaconCalls = [];
      const env = createRuntimeEnv({
        url: tc.url,
        consent: 'granted',
        sendBeacon: (u, b) => {
          beaconCalls.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      env.fetchCalls.length = 0;
      env.gtagCalls.length = 0;

      const header = makeDomNode('header');
      const headerLobbyLink = makeDomNode('a', { attrs: { href: tc.lobbyHref } });
      header.appendChild(headerLobbyLink);

      const footer = makeDomNode('footer');
      const footerLobbyLink = makeDomNode('a', { attrs: { href: tc.lobbyHref } });
      const footerAboutLink = makeDomNode('a', { attrs: { href: tc.aboutHref } });
      footer.appendChild(footerLobbyLink);
      footer.appendChild(footerAboutLink);

      const main = makeDomNode('main');
      const crumbNav = makeDomNode('nav', { attrs: { 'aria-label': tc.breadcrumbLabel } });
      const crumbLobbyLink = makeDomNode('a', { attrs: { href: tc.lobbyHref } });
      crumbNav.appendChild(crumbLobbyLink);
      main.appendChild(crumbNav);

      const ctaContainer = makeDomNode('div');
      const mainLobbyLink = makeDomNode('a', { attrs: { href: tc.lobbyHref } });
      const topTransfersLink = makeDomNode('a', { attrs: { href: tc.topTransfersHref } });
      const passportLink = makeDomNode('a', { attrs: { href: tc.passportHref } });
      ctaContainer.appendChild(mainLobbyLink);
      ctaContainer.appendChild(topTransfersLink);
      ctaContainer.appendChild(passportLink);
      main.appendChild(ctaContainer);

      // Header, footer, and breadcrumb links on 404 must emit nothing
      for (const ignored of [headerLobbyLink, footerLobbyLink, footerAboutLink, crumbLobbyLink]) {
        env.doc.body.dispatchEvent('click', { target: ignored });
      }
      assert.strictEqual(
        beaconCalls.length,
        0,
        `Header, footer, and breadcrumb links on ${tc.url} must emit no beacon events`
      );
      assert.strictEqual(
        env.fetchCalls.length,
        0,
        `Header, footer, and breadcrumb links on ${tc.url} must emit no fetch events`
      );

      // <main> lobby recovery CTA
      env.doc.body.dispatchEvent('click', { target: mainLobbyLink });
      assert.strictEqual(
        beaconCalls.length,
        1,
        `Main lobby recovery CTA on ${tc.url} must dispatch via sendBeacon`
      );
      assert.strictEqual(beaconCalls[0].body.eventName, 'content_cta_click');
      assert.strictEqual(beaconCalls[0].body.from_game, '404');
      assert.strictEqual(beaconCalls[0].body.to_game, 'lobby');
      assert.strictEqual(beaconCalls[0].body.target, 'lobby');
      assert.strictEqual(beaconCalls[0].body.locale, tc.expectedLocale);
      assert.ok(
        beaconCalls[0].body.extraDetails.includes('surface: 404_cta | cta: lobby_hero'),
        `Main lobby recovery CTA on ${tc.url} must include surface: 404_cta | cta: lobby_hero`
      );

      // <main> daily game recovery CTAs
      for (const [linkNode, expectedGame] of [
        [topTransfersLink, 'top_transfers'],
        [passportLink, 'passport_fc'],
      ]) {
        beaconCalls.length = 0;
        env.gtagCalls.length = 0;
        env.doc.body.dispatchEvent('click', { target: linkNode });
        assert.strictEqual(
          beaconCalls.length,
          1,
          `Daily game recovery CTA (${expectedGame}) on ${tc.url} must dispatch via sendBeacon`
        );
        assert.strictEqual(beaconCalls[0].body.eventName, 'content_cta_click');
        assert.strictEqual(beaconCalls[0].body.from_game, '404');
        assert.strictEqual(beaconCalls[0].body.to_game, expectedGame);
        assert.strictEqual(beaconCalls[0].body.target, expectedGame);
        assert.strictEqual(beaconCalls[0].body.locale, tc.expectedLocale);
        assert.ok(
          beaconCalls[0].body.extraDetails.includes('surface: 404_cta'),
          `Daily game recovery CTA (${expectedGame}) on ${tc.url} must include surface: 404_cta`
        );

        const gtagCta = env.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'content_cta_click');
        assert.ok(gtagCta, `GA4 must receive content_cta_click for ${expectedGame} on ${tc.url}`);
        assert.strictEqual(gtagCta[2].from_game, '404');
        assert.strictEqual(gtagCta[2].to_game, expectedGame);
        assert.strictEqual(gtagCta[2].transport_type, 'beacon');
      }
    }

    console.log(
      '  ✓ Test 38 Passed: Single-segment league hub CTAs and 404 recovery CTAs verified across EN/ES routes'
    );
  }

  // ── Test 39: End-to-end URL canonicalization, shareUrl scrubbing, GA4 page_location, and GAS defense-in-depth ──
  {
    // 39a. Private league invite + fbclid + /index.html scrubbed in both GA4 gtag and webhook payloads
    const privEnv = createRuntimeEnv({
      url: 'https://playmaker.best/index.html?league=AB12CD&fbclid=fb123&gclid=g456',
      consent: 'granted',
    });
    privEnv.fetchCalls.length = 0;
    privEnv.gtagCalls.length = 0;

    privEnv.FootyUI.trackEvent('share', {
      method: 'clipboard',
      shareChannel: 'share',
      shareUrl:
        'https://playmaker.best/index.html?league=AB12CD&c=secretTok&fbclid=999&utm_source=copy',
      share_surface: 'lb_card',
    });

    const whEv = privEnv.fetchCalls.find((c) => c.body && c.body.eventName === 'share');
    assert.ok(whEv, 'Webhook must receive share event');
    assert.strictEqual(
      whEv.body.url,
      'https://playmaker.best/',
      'Webhook url must strip private league code, ad click IDs, and /index.html'
    );
    assert.strictEqual(
      whEv.body.shareUrl,
      'https://playmaker.best/?utm_source=copy',
      'Webhook shareUrl must strip private league code, challenge token, ad click IDs, and /index.html'
    );

    const gaEv = privEnv.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'share');
    assert.ok(gaEv, 'GA4 must receive share event');
    assert.strictEqual(
      gaEv[2].page_location,
      'https://playmaker.best/',
      'GA4 event must include scrubbed page_location'
    );
    assert.strictEqual(
      gaEv[2].share_url,
      'https://playmaker.best/?utm_source=copy',
      'GA4 event must include scrubbed share_url'
    );
    assert.ok(
      !JSON.stringify(gaEv[2]).includes('AB12CD'),
      'GA4 event params must not contain private league code'
    );

    // 39b. Public competition pack slugs (ligue-1, europa-league, mundial) remain intact
    const pubEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/top_scorers.html?league=ligue-1&ttclid=tt1',
      consent: 'granted',
    });
    pubEnv.fetchCalls.length = 0;
    pubEnv.gtagCalls.length = 0;
    pubEnv.FootyUI.trackEvent('share', {
      method: 'whatsapp',
      shareUrl: 'https://playmaker.best/es/index.html?league=mundial&twclid=tw2',
    });

    const pubWh = pubEnv.fetchCalls.find((c) => c.body && c.body.eventName === 'share');
    const pubGa = pubEnv.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'share');
    assert.strictEqual(
      pubWh.body.url,
      'https://playmaker.best/games/top_scorers.html?league=ligue-1',
      'Public league slug must remain intact in webhook url'
    );
    assert.strictEqual(
      pubGa[2].page_location,
      'https://playmaker.best/games/top_scorers.html?league=ligue-1',
      'Public league slug must remain intact in GA4 page_location'
    );
    assert.strictEqual(
      pubWh.body.shareUrl,
      'https://playmaker.best/es/?league=mundial',
      'Spanish /es/index.html must normalize to /es/ while keeping mundial slug'
    );
    assert.strictEqual(
      pubGa[2].share_url,
      'https://playmaker.best/es/?league=mundial',
      'GA4 share_url must normalize /es/index.html to /es/ while keeping mundial slug'
    );

    // 39c. GAS buildEventsRow defense-in-depth scrubbing for legacy cached clients
    const gasSandbox = {
      console,
      Date,
      Math,
      JSON,
      Utilities: {},
      Logger: { log: () => {} },
    };
    const gasCtx = vm.createContext(gasSandbox);
    vm.runInContext(GAS_CODE, gasCtx);

    const headers = ['League ID', 'Extra Details', 'Share URL', 'URL'];
    const legacyRow = gasCtx.buildEventsRow(headers, {
      league_id: 'AB12CD',
      extraDetails: 'period: daily | scope: private | league_code: AB12CD | share_channel: text',
      shareUrl: 'https://playmaker.best/index.html?league=AB12CD&fbclid=55&utm_source=copy',
      url: 'https://playmaker.best/es/index.html?league=AB12CD&c=tok99&msclkid=88',
    });
    assert.strictEqual(legacyRow[0], '', 'GAS must scrub 6-char private league_id');
    assert.strictEqual(
      legacyRow[1],
      'period: daily | scope: private | share_channel: text',
      'GAS must strip league_code from extraDetails while preserving scope: private'
    );
    assert.strictEqual(
      legacyRow[2],
      'https://playmaker.best/?utm_source=copy',
      'GAS must scrub private league code, click IDs, and /index.html from shareUrl'
    );
    assert.strictEqual(
      legacyRow[3],
      'https://playmaker.best/es/',
      'GAS must scrub private league code, challenge token, click IDs, and /es/index.html from url'
    );

    const publicRow = gasCtx.buildEventsRow(headers, {
      league_id: 'europa-league',
      extraDetails: 'period: daily | scope: global',
      shareUrl: 'https://playmaker.best/games/top_scorers.html?league=europa-league',
      url: 'https://playmaker.best/games/top_scorers.html?league=ligue-1',
    });
    assert.strictEqual(
      publicRow[0],
      'europa-league',
      'GAS must preserve public europa-league slug'
    );
    assert.strictEqual(publicRow[1], 'period: daily | scope: global');
    assert.strictEqual(
      publicRow[2],
      'https://playmaker.best/games/top_scorers.html?league=europa-league'
    );
    assert.strictEqual(
      publicRow[3],
      'https://playmaker.best/games/top_scorers.html?league=ligue-1'
    );

    console.log(
      '  ✓ Test 39 Passed: End-to-end URL canonicalization, GA4 page_location/share_url scrubbing, and GAS defense-in-depth verified'
    );
  }

  // ── Test 40: Offline batch persistence, failed-fetch re-queueing, full metadata replay, & guard isolation ──
  {
    const sharedLs = {};
    let beaconCalls = 0;

    // 40a. Offline gameplay persists page_view, game_start, guess, game_end, share, streak_* without fetch/sendBeacon
    const offEnv = createRuntimeEnv({
      url: 'https://playmaker.best/es/games/top_transfers_d2.html',
      consent: 'granted',
      onLine: false,
      puzzleNum: 88,
      puzzleId: 8802,
      sharedLocalStorage: sharedLs,
      sendBeacon: () => {
        beaconCalls++;
        return true;
      },
    });
    offEnv.FootyUI.trackGuess({ guess: 'Pedri', isCorrect: true, score: 1, maxScore: 5 });
    offEnv.FootyUI.trackGameEnd({ won: true, outcome: 'win', score: 5, maxScore: 5 });
    offEnv.FootyUI.trackEvent('share', { method: 'clipboard', share_surface: 'result_modal' });
    offEnv.FootyUI.trackEvent('streak_milestone_reached', { streak: 7 });

    assert.strictEqual(
      offEnv.fetchCalls.length,
      0,
      'Offline gameplay must not dispatch fetch() calls'
    );
    assert.strictEqual(beaconCalls, 0, 'Offline gameplay must not dispatch sendBeacon() calls');
    const persisted = JSON.parse(sharedLs.playmaker_offline_telemetry_queue || '[]');
    assert.deepStrictEqual(
      persisted.map((e) => e.eventName),
      ['page_view', 'game_start', 'guess', 'game_end', 'share', 'streak_milestone_reached'],
      'All offline gameplay events must be persisted in playmaker_offline_telemetry_queue'
    );
    const persistedGuess = persisted.find((e) => e.eventName === 'guess');
    assert.strictEqual(persistedGuess.gameId, 'top_transfers');
    assert.strictEqual(persistedGuess.puzzleNum, 88);
    assert.strictEqual(persistedGuess.puzzleId, 8802);
    assert.strictEqual(persistedGuess.isBackInTime, true);
    assert.strictEqual(persistedGuess.locale, 'es');
    assert.strictEqual(persistedGuess.url, 'https://playmaker.best/es/games/top_transfers_d2.html');

    // 40b. Reconnect on a DIFFERENT online page replays all offline events with original metadata
    //      WITHOUT blocking the active page's own page_view or game_start
    const onEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/linem_up.html',
      consent: 'granted',
      onLine: true,
      puzzleNum: 99,
      puzzleId: 9901,
      sharedLocalStorage: sharedLs,
    });
    const replayedEvents = onEnv.fetchCalls.filter((c) => c.body?.gameId === 'top_transfers');
    assert.deepStrictEqual(
      replayedEvents.map((c) => c.body.eventName),
      ['page_view', 'game_start', 'guess', 'game_end', 'share', 'streak_milestone_reached'],
      'Online load must replay all queued offline gameplay events'
    );
    const replayedGameEnd = replayedEvents.find((c) => c.body.eventName === 'game_end').body;
    assert.strictEqual(replayedGameEnd.puzzleNum, 88);
    assert.strictEqual(replayedGameEnd.puzzleId, 8802);
    assert.strictEqual(replayedGameEnd.isBackInTime, true);
    assert.strictEqual(replayedGameEnd.locale, 'es');
    assert.strictEqual(replayedGameEnd.score, 5);
    assert.strictEqual(replayedGameEnd.won, true);
    assert.strictEqual(
      replayedGameEnd.timestamp,
      persisted.find((e) => e.eventName === 'game_end').timestamp
    );

    // Active page's own page_view must NOT have been blocked by replayed offline page_view
    const activePageViews = onEnv.fetchCalls.filter(
      (c) => c.body?.eventName === 'page_view' && c.body?.gameId === 'linem_up'
    );
    assert.strictEqual(
      activePageViews.length,
      1,
      'Active page page_view must still fire after replaying offline page_view'
    );

    // Active page's own game_start must NOT have been blocked by replayed offline game_start
    onEnv.FootyUI.trackEvent('game_start');
    const activeStarts = onEnv.fetchCalls.filter(
      (c) => c.body?.eventName === 'game_start' && c.body?.gameId === 'linem_up'
    );
    assert.strictEqual(
      activeStarts.length,
      1,
      'Active page game_start must still fire after replaying offline game_start'
    );
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      sharedLs.playmaker_offline_telemetry_queue,
      undefined,
      'Offline queue must clear after successful replay'
    );

    // 40c. Online event fires AFTER active page already tracked page_view and game_start ->
    //      queued offline page_view and game_start still replay cleanly
    const lateTs = new Date(Date.now() - 5000).toISOString();
    sharedLs.playmaker_offline_telemetry_queue = JSON.stringify([
      {
        eventName: 'page_view',
        params: {},
        timestamp: lateTs,
        gameId: 'club_connect',
        puzzleNum: 12,
        puzzleId: 1200,
        isBackInTime: false,
        url: 'https://playmaker.best/games/club_connect.html',
        locale: 'en',
        display_mode: 'browser',
      },
      {
        eventName: 'game_start',
        params: {},
        timestamp: lateTs,
        gameId: 'club_connect',
        puzzleNum: 12,
        puzzleId: 1200,
        isBackInTime: false,
        url: 'https://playmaker.best/games/club_connect.html',
        locale: 'en',
        display_mode: 'browser',
      },
    ]);
    onEnv.fetchCalls.length = 0;
    onEnv.win.dispatchWindowEvent('online');
    assert.deepStrictEqual(
      onEnv.fetchCalls.map((c) => `${c.body.gameId}:${c.body.eventName}`),
      ['club_connect:page_view', 'club_connect:game_start'],
      'Replayed offline page_view/game_start must not be dropped when active page already tracked them'
    );
    await new Promise((r) => setImmediate(r));

    // 40d. Rejected fetch() re-queues failed batch into playmaker_offline_telemetry_queue
    const rejectLs = {};
    const rejectSandbox = {
      window: {
        location: {
          href: 'https://playmaker.best/games/passport_fc.html',
          hostname: 'playmaker.best',
          pathname: '/games/passport_fc.html',
          search: '',
          hash: '',
          origin: 'https://playmaker.best',
        },
        PUZZLE_NUMBER: 55,
        PUZZLE_ID: 5500,
        addEventListener: () => {},
        removeEventListener: () => {},
        matchMedia: () => ({ matches: false }),
      },
      document: {
        readyState: 'complete',
        visibilityState: 'visible',
        referrer: '',
        documentElement: { lang: 'en', style: { setProperty: () => {} } },
        head: createMockElement('head', 'HEAD'),
        body: createMockElement('body', 'BODY'),
        createElement: (tag) => createMockElement('', tag),
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {},
        removeEventListener: () => {},
      },
      localStorage: {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(rejectLs, k) ? rejectLs[k] : null),
        setItem: (k, v) => {
          rejectLs[k] = String(v);
        },
        removeItem: (k) => {
          delete rejectLs[k];
        },
      },
      sessionStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
      navigator: { onLine: true, language: 'en-US', userAgent: 'node-vm-test' },
      fetch: () => Promise.reject(new Error('simulated network error')),
      URL,
      URLSearchParams,
      TextEncoder,
      console: { ...console, error: () => {} },
      Date,
      Math,
      JSON,
      setTimeout: (fn, ms) => {
        if (ms === 5000 && typeof fn === 'function') {
          fn();
          return null;
        }
        return 0;
      },
      clearTimeout: () => {},
      crypto: { randomUUID: () => '22222222-2222-3333-4444-555555555555' },
    };
    rejectLs.playmaker_cookie_consent = 'granted';
    rejectSandbox.window.window = rejectSandbox.window;
    rejectSandbox.window.document = rejectSandbox.document;
    rejectSandbox.window.navigator = rejectSandbox.navigator;
    rejectSandbox.self = rejectSandbox.window;
    rejectSandbox.location = rejectSandbox.window.location;
    rejectSandbox.globalThis = rejectSandbox;
    vm.runInNewContext(FOOTY_UI_CODE, rejectSandbox);
    rejectSandbox.window.FootyUI.trackEvent('share', { method: 'copy' });
    await new Promise((r) => setImmediate(r));
    const requeued = JSON.parse(rejectLs.playmaker_offline_telemetry_queue || '[]');
    assert.ok(
      requeued.some((e) => e.eventName === 'share' && e.gameId === 'passport_fc'),
      'Rejected fetch() must re-queue unsent chunk into playmaker_offline_telemetry_queue'
    );

    // 40e. Queue cap (100) and 7-day TTL pruning on write
    const oldTs = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    const freshTs = new Date(Date.now() - 1000).toISOString();
    const capStore = {
      playmaker_cookie_consent: 'granted',
      playmaker_offline_telemetry_queue: JSON.stringify([
        { eventName: 'expired_ev', params: {}, timestamp: oldTs, gameId: 'offline' },
        ...Array.from({ length: 100 }, (_, i) => ({
          eventName: `seeded_${i}`,
          params: {},
          timestamp: freshTs,
          gameId: 'linem_up',
          puzzleNum: 1,
          puzzleId: 1,
        })),
      ]),
    };
    const capEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/linem_up.html',
      consent: 'granted',
      onLine: false,
      sharedLocalStorage: capStore,
    });
    capEnv.FootyUI.trackEvent('share', { method: 'copy' });
    const capped = JSON.parse(capStore.playmaker_offline_telemetry_queue || '[]');
    assert.strictEqual(capped.length, 100, 'Offline queue must enforce 100-item cap on write');
    assert.strictEqual(
      capped.some((e) => e.eventName === 'expired_ev'),
      false,
      'Expired (>7d) entries must be pruned on write'
    );
    assert.strictEqual(capped[capped.length - 1].eventName, 'share');

    // 40f. Consent denied clears queue immediately and prevents writes
    capEnv.FootyUI.FootyConsent.setConsent('denied');
    assert.strictEqual(
      capStore.playmaker_offline_telemetry_queue,
      undefined,
      'Denying consent must clear playmaker_offline_telemetry_queue immediately'
    );
    capEnv.FootyUI.trackEvent('share', { method: 'copy' });
    assert.strictEqual(
      capStore.playmaker_offline_telemetry_queue,
      undefined,
      'Events fired after consent denial must never write to playmaker_offline_telemetry_queue'
    );

    // 40g. setConsent('granted') outer withBatchHold replays queued offline events,
    //      strips internal _oqId/_oqRaw metadata, clears queue, and releases replay lease
    const grantLs = {
      playmaker_offline_telemetry_queue: JSON.stringify([
        {
          eventName: 'offline_fallback_shown',
          params: { cached_game_count: 3 },
          timestamp: freshTs,
          gameId: 'offline',
          puzzleNum: 0,
          puzzleId: 0,
          url: 'https://playmaker.best/offline.html',
          locale: 'en',
          display_mode: 'browser',
        },
      ]),
    };
    const grantEnv = createRuntimeEnv({
      url: 'https://playmaker.best/games/linem_up.html',
      consent: null,
      onLine: true,
      rawBatch: true,
      sharedLocalStorage: grantLs,
    });
    grantEnv.FootyConsent.setConsent('granted');
    assert.strictEqual(
      grantEnv.rawFetchCalls.length,
      1,
      'setConsent(granted) outer withBatchHold must combine offline replay and live consent events into 1 batch'
    );
    const combinedEvents = grantEnv.rawFetchCalls[0].body.events;
    assert.strictEqual(
      combinedEvents.some((e) => e.eventName === 'offline_fallback_shown'),
      true,
      'Combined grant batch must include replayed offline event'
    );
    assert.strictEqual(
      combinedEvents.some((e) => e.eventName === 'cookie_consent_decision'),
      true,
      'Combined grant batch must include live cookie_consent_decision event'
    );
    assert.strictEqual(
      combinedEvents.some((e) => '_oqId' in e || '_oqRaw' in e),
      false,
      'Combined grant batch must strip internal offline queue metadata'
    );
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      grantLs.playmaker_offline_telemetry_queue,
      undefined,
      'Queue must clear after outer withBatchHold replay succeeds'
    );
    assert.strictEqual(
      grantLs.playmaker_offline_telemetry_replay_lock,
      undefined,
      'Replay lease must be released after outer withBatchHold replay settles'
    );

    console.log(
      '  ✓ Test 40 Passed: Offline batch persistence, failed-fetch re-queueing, full metadata replay, guard isolation, cap/TTL, and consent denial cleanup verified'
    );
  }

  // ── Test 41: Client-side __FA_DISABLE_WEBHOOK_DISPATCH__ sentinel suppresses webhook while keeping gtag active ──
  {
    const beaconCalls = [];
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/games/played_with.html?oc=oc_err1en',
      consent: 'granted',
      disableWebhookDispatch: true,
      sendBeacon: (u, body) => {
        beaconCalls.push({ url: u, body });
        return true;
      },
    });
    env.FootyUI.trackEvent('open_challenge_sync_failed', {
      challenge_id: 'oc_err1en',
      reason: 'transient',
      outcome_reason: 'pending_sync',
    });
    env.advanceTimers(5000);
    env.win.dispatchWindowEvent('pagehide');
    const analyticsPosts = env.rawFetchCalls.filter(
      (c) =>
        (c.opts && c.opts.method === 'POST') ||
        (c.body && (c.body.type === 'analytics_batch' || c.body.type === 'event'))
    );
    assert.strictEqual(
      analyticsPosts.length,
      0,
      `__FA_DISABLE_WEBHOOK_DISPATCH__=true must suppress fetch webhook dispatch, got: ${JSON.stringify(analyticsPosts)}`
    );
    assert.strictEqual(
      beaconCalls.length,
      0,
      '__FA_DISABLE_WEBHOOK_DISPATCH__=true must suppress navigator.sendBeacon webhook dispatch'
    );
    assert.ok(
      env.gtagCalls.some((c) => c[0] === 'event' && c[1] === 'open_challenge_sync_failed'),
      '__FA_DISABLE_WEBHOOK_DISPATCH__=true must keep gtag/dataLayer recording active'
    );

    // Real production dispatch remains active when sentinel is absent or false on playmaker.best & www.playmaker.best
    for (const prodUrl of [
      'https://playmaker.best/games/played_with.html',
      'https://www.playmaker.best/games/played_with.html',
    ]) {
      const prodBeacons = [];
      const prodEnv = createRuntimeEnv({
        url: prodUrl,
        consent: 'granted',
        sendBeacon: (u, body) => {
          prodBeacons.push({ url: u, body });
          return true;
        },
      });
      prodEnv.FootyUI.trackEvent('share', { method: 'copy', useBeacon: true });
      assert.ok(
        prodBeacons.length >= 1 || prodEnv.fetchCalls.length >= 1,
        `Production dispatch on ${prodUrl} must remain enabled when sentinel is not set`
      );
    }

    console.log(
      '  ✓ Test 41 Passed: window.__FA_DISABLE_WEBHOOK_DISPATCH__ sentinel suppresses webhook fetch/sendBeacon while preserving gtag/dataLayer and production dispatch'
    );
  }

  // ── Test 42: GAS rejects synthetic oc=oc_err* URLs and explicit test-mode payload flags ──
  {
    const gas = createGasBatchHarness({ withLockService: true });
    assert.strictEqual(
      gas.sandbox.isValidProductionAnalyticsUrl_(
        'https://playmaker.best/games/played_with.html?oc=oc_err1en'
      ),
      false,
      'oc=oc_err1en URL must be rejected'
    );
    assert.strictEqual(
      gas.sandbox.isValidProductionAnalyticsUrl_(
        'https://playmaker.best/es/games/played_with.html?foo=1&oc=oc_err3es#top'
      ),
      false,
      'oc=oc_err3es URL must be rejected'
    );
    assert.strictEqual(
      gas.sandbox.isValidProductionAnalyticsUrl_(
        'https://playmaker.best/games/played_with.html?oc=oc_ab23cd45'
      ),
      true,
      'Legitimate production Open Challenge URL oc_ab23cd45 must be accepted'
    );

    // Batch-level test flags must reject entire batch without opening spreadsheet
    for (const flagPayload of [
      { isTest: true },
      { testMode: true },
      { disableWebhookDispatch: true },
      { synthetic: true },
    ]) {
      const batchRes = gas.post({
        type: 'analytics_batch',
        ...flagPayload,
        events: [
          {
            eventName: 'page_view',
            gameId: 'played_with',
            url: 'https://playmaker.best/games/played_with.html',
          },
        ],
      });
      assert.strictEqual(batchRes.status, 'ignored');
      assert.strictEqual(batchRes.written, 0);
      assert.strictEqual(batchRes.reason, 'Synthetic test traffic');
    }

    // Single doPost event/OC writes with oc_err* or test flags must be ignored
    for (const syntheticPayload of [
      {
        type: 'event',
        eventName: 'open_challenge_sync_failed',
        url: 'https://playmaker.best/games/played_with.html?oc=oc_err1en',
      },
      {
        type: 'event',
        eventName: 'open_challenge_sync_failed',
        challengeId: 'oc_err2es',
        url: 'https://playmaker.best/games/played_with.html',
      },
      {
        type: 'event',
        eventName: 'share',
        isTest: true,
        url: 'https://playmaker.best/games/played_with.html',
      },
      {
        type: 'create_open_challenge',
        testMode: true,
        gameId: 'played_with',
        puzzleNum: 10,
      },
    ]) {
      const res = gas.post(syntheticPayload);
      assert.strictEqual(
        res.status,
        'ignored',
        `Synthetic payload ${JSON.stringify(syntheticPayload)} must be ignored`
      );
    }
    assert.strictEqual(
      gas.getOpenByIdCalls(),
      0,
      'Rejected synthetic payloads must not open SpreadsheetApp'
    );

    // Mixed batch keeps legitimate production events and drops synthetic oc_err* / testMode items
    const mixedRes = gas.post({
      type: 'analytics_batch',
      events: [
        {
          eventName: 'open_challenge_sync_failed',
          url: 'https://playmaker.best/games/played_with.html?oc=oc_err1en',
        },
        {
          eventName: 'community_benchmark_fetch_error',
          testMode: true,
          url: 'https://playmaker.best/games/played_with.html',
        },
        {
          eventName: 'game_start',
          gameId: 'played_with',
          url: 'https://playmaker.best/games/played_with.html?oc=oc_ab23cd45',
        },
      ],
    });
    assert.strictEqual(mixedRes.status, 'success');
    assert.strictEqual(
      mixedRes.written,
      1,
      'Mixed analytics_batch must write only the 1 legitimate production event'
    );

    console.log(
      '  ✓ Test 42 Passed: GAS isValidProductionAnalyticsUrl_, handleAnalyticsBatch_, and doPost reject oc_err* URLs and test-mode flags while preserving production Open Challenge traffic'
    );
  }

  // ── Test 43: Editor-only cleanupSyntheticTestSheetRows dry-run & execute modes ──
  {
    function makeCleanupSheet(rows) {
      const data = rows.map((r) => r.slice());
      return {
        _rows: data,
        getLastRow: () => data.length,
        getLastColumn: () => (data[0] ? data[0].length : 0),
        getDataRange: () => ({
          getValues: () => data.map((r) => r.slice()),
        }),
        getRange: (r, c, numRows, numCols) => ({
          setValues: (vals) => {
            for (let i = 0; i < vals.length; i++) {
              data[r - 1 + i] = vals[i].slice(0, numCols);
            }
          },
        }),
        deleteRows: (startRow, howMany) => {
          data.splice(startRow - 1, howMany);
        },
      };
    }

    const eventsHeader = [
      'Timestamp',
      'Event Name',
      'Game ID',
      'Extra Details',
      'URL',
      'Visitor ID',
      'Reason',
      'Challenge ID',
    ];
    const eventsSheet = makeCleanupSheet([
      eventsHeader,
      // Real player row (keep)
      [
        '2026-12-24T10:00:00Z',
        'game_end',
        'played_with',
        '{}',
        'https://playmaker.best/games/played_with.html?oc=oc_ab23cd45',
        'real-vis-1',
        '',
        'oc_ab23cd45',
      ],
      // Single genuine production benchmark timeout error (keep)
      [
        '2026-12-24T12:00:00Z',
        'community_benchmark_fetch_error',
        'played_with',
        '{"reason":"timeout"}',
        'https://playmaker.best/games/played_with.html',
        'real-vis-2',
        'timeout',
        '',
      ],
      // Synthetic oc_err* URL row (remove: ocErr)
      [
        '2026-12-25T01:00:00Z',
        'open_challenge_sync_failed',
        'played_with',
        '{}',
        'https://playmaker.best/games/played_with.html?oc=oc_err1en',
        'ci-vis-1',
        'transient',
        'oc_err1en',
      ],
      // Linked synthetic visitor error row (remove: linkedSyntheticVisitor)
      [
        '2026-12-25T01:00:05Z',
        'community_benchmark_fetch_error',
        'played_with',
        '{}',
        'https://playmaker.best/games/played_with.html',
        'ci-vis-1',
        'network_error',
        '',
      ],
      // Localhost URL row (remove: nonProdUrl)
      [
        '2026-12-25T02:00:00Z',
        'page_view',
        'played_with',
        '{}',
        'http://localhost:8000/games/played_with.html',
        'dev-vis-1',
        '',
        '',
      ],
      // HTTP 204 invalid_payload benchmark error (remove: syntheticErrorBurst)
      [
        '2026-12-25T03:00:00Z',
        'community_benchmark_fetch_error',
        'played_with',
        '{"reason":"invalid_payload"}',
        'https://playmaker.best/games/played_with.html',
        'ci-vis-2',
        'invalid_payload',
        '',
      ],
      // 5-row synthetic CI error burst within 1 minute (remove: syntheticErrorBurst)
      ...[0, 1, 2, 3, 4].map((idx) => [
        `2026-12-26T04:00:0${idx}Z`,
        'open_challenge_sync_failed',
        'played_with',
        '{}',
        'https://playmaker.best/games/played_with.html',
        `ci-burst-vis-${idx}`,
        'transient',
        '',
      ]),
    ]);

    const ocHeader = [
      'Challenge ID',
      'Created At',
      'Game ID',
      'Puzzle Number',
      'League Slug',
      'Creator Name',
      'Creator Participant ID',
      'Puzzle URL',
      'Lang',
    ];
    const ocSheet = makeCleanupSheet([
      ocHeader,
      [
        'oc_ab23cd45',
        '2026-12-24T10:00:00Z',
        'played_with',
        10,
        '',
        'RealPlayer',
        'p_real',
        'https://playmaker.best/games/played_with.html',
        'en',
      ],
      [
        'oc_local111',
        '2026-12-25T01:00:00Z',
        'played_with',
        10,
        '',
        'LocalTester',
        'p_loc',
        'http://localhost:8000/games/played_with.html',
        'en',
      ],
      [
        'oc_err1en',
        '2026-12-25T01:05:00Z',
        'played_with',
        10,
        '',
        'ErrTester',
        'p_err',
        'https://playmaker.best/games/played_with.html?oc=oc_err1en',
        'en',
      ],
    ]);

    const entriesHeader = ['Challenge ID', 'Participant ID', 'Player Name'];
    const entriesSheet = makeCleanupSheet([
      entriesHeader,
      ['oc_ab23cd45', 'p_real', 'RealPlayer'],
      ['oc_local111', 'p_loc', 'LocalTester'],
      ['oc_err1en', 'p_err', 'ErrTester'],
    ]);

    const removedCacheKeys = [];
    const cleanupSheets = {
      Events: eventsSheet,
      Open_Challenges: ocSheet,
      Open_Challenge_Entries: entriesSheet,
    };
    const cleanupSandbox = {
      console,
      Logger: { log: () => {} },
      ContentService: {
        MimeType: { JSON: 'application/json' },
        createTextOutput: (txt) => ({
          _txt: txt,
          setMimeType() {
            return this;
          },
        }),
      },
      SpreadsheetApp: {
        getActiveSpreadsheet: () => ({
          getId: () => 'sheet-cleanup-test-id',
          getSheetByName: (name) => cleanupSheets[name] || null,
        }),
      },
      CacheService: {
        getScriptCache: () => ({
          get: () => null,
          put: () => {},
          remove: (k) => removedCacheKeys.push(k),
          removeAll: (keys) => removedCacheKeys.push(...keys),
        }),
      },
      LockService: {
        getDocumentLock: () => ({
          tryLock: () => true,
          releaseLock: () => {},
        }),
      },
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: () => null,
          setProperty: () => {},
        }),
      },
    };
    vm.runInNewContext(GAS_CODE, cleanupSandbox);

    // 1. Default dry-run reports exact counts without modifying any sheet
    const dryRes = cleanupSandbox.cleanupSyntheticTestSheetRows();
    assert.strictEqual(dryRes.status, 'success');
    assert.strictEqual(dryRes.dryRun, true);
    assert.strictEqual(dryRes.events.scanned, 11);
    assert.strictEqual(dryRes.events.matched, 9);
    assert.strictEqual(dryRes.events.deleted, 0);
    assert.strictEqual(dryRes.events.kept, 2);
    assert.strictEqual(dryRes.events.byReason.ocErr, 1);
    assert.strictEqual(dryRes.events.byReason.nonProdUrl, 1);
    assert.strictEqual(dryRes.events.byReason.linkedSyntheticVisitor, 1);
    assert.strictEqual(dryRes.events.byReason.syntheticErrorBurst, 6);
    assert.strictEqual(dryRes.openChallenges.scanned, 3);
    assert.strictEqual(dryRes.openChallenges.matched, 2);
    assert.strictEqual(dryRes.openChallenges.deleted, 0);
    assert.strictEqual(dryRes.openChallengeEntries.matched, 2);
    assert.strictEqual(eventsSheet._rows.length, 12, 'Dry run must not mutate Events');
    assert.strictEqual(ocSheet._rows.length, 4, 'Dry run must not mutate Open_Challenges');

    // 2. Verify not exposed over HTTP doGet or doPost
    const getRes = JSON.parse(
      cleanupSandbox.doGet({ parameter: { action: 'cleanup_synthetic_test_sheet_rows' } })._txt
    );
    assert.notStrictEqual(getRes.dryRun, false);
    assert.strictEqual(eventsSheet._rows.length, 12, 'doGet must never trigger cleanup');

    // 3. Execute mode via editor-only wrapper removes synthetic rows and preserves genuine rows
    const applyRes = cleanupSandbox.cleanupSyntheticTestSheetRowsApply();
    assert.strictEqual(applyRes.status, 'success');
    assert.strictEqual(applyRes.dryRun, false);
    assert.strictEqual(applyRes.events.deleted, 9);
    assert.strictEqual(applyRes.events.kept, 2);
    assert.strictEqual(eventsSheet._rows.length, 3, 'Header + 2 genuine Events rows must remain');
    assert.strictEqual(eventsSheet._rows[1][1], 'game_end');
    assert.strictEqual(eventsSheet._rows[2][1], 'community_benchmark_fetch_error');
    assert.strictEqual(eventsSheet._rows[2][6], 'timeout');
    assert.strictEqual(applyRes.openChallenges.deleted, 2);
    assert.strictEqual(
      ocSheet._rows.length,
      2,
      'Header + 1 genuine Open_Challenges row must remain'
    );
    assert.strictEqual(ocSheet._rows[1][0], 'oc_ab23cd45');
    assert.strictEqual(applyRes.openChallengeEntries.deleted, 2);
    assert.strictEqual(entriesSheet._rows.length, 2, 'Header + 1 genuine entry must remain');
    assert.ok(removedCacheKeys.includes('open_challenge_v1_oc_local111'));
    assert.ok(removedCacheKeys.includes('open_challenge_v1_oc_err1en'));

    console.log(
      '  ✓ Test 43 Passed: Editor-only cleanupSyntheticTestSheetRows dry-run & apply remove synthetic Events/Open_Challenges rows while preserving genuine records'
    );
  }

  // ── Test 44: Stateful watermark shifting on synthetic cleanup, incremental rollups, boundary-mismatch recovery, and time-budget guard ──
  {
    function makeStatefulSheet(name, initialRows) {
      const data = initialRows.map((r) => r.slice());
      return {
        _name: name,
        _rows: data,
        getName: () => name,
        getLastRow: () => data.length,
        getLastColumn: () => (data[0] ? data[0].length : 0),
        getMaxRows: () => Math.max(data.length, 100),
        getMaxColumns: () => Math.max(data[0] ? data[0].length : 1, 20),
        getDataRange: () => ({
          getValues: () => data.map((r) => r.slice()),
        }),
        getRange: (r, c, numRows = 1, numCols = 1) => {
          const rangeObj = {
            getValues: () => {
              const out = [];
              for (let i = 0; i < numRows; i++) {
                const row = data[r - 1 + i] || [];
                const slice = [];
                for (let j = 0; j < numCols; j++) {
                  slice.push(row[c - 1 + j] !== undefined ? row[c - 1 + j] : '');
                }
                out.push(slice);
              }
              return out;
            },
            setValues: (vals) => {
              for (let i = 0; i < vals.length; i++) {
                const rowIdx = r - 1 + i;
                if (!data[rowIdx]) data[rowIdx] = [];
                for (let j = 0; j < vals[i].length; j++) {
                  data[rowIdx][c - 1 + j] = vals[i][j];
                }
              }
              return rangeObj;
            },
            setFontWeight: () => rangeObj,
            setBackground: () => rangeObj,
            setFontColor: () => rangeObj,
            clearContent: () => rangeObj,
          };
          return rangeObj;
        },
        deleteRows: (startRow, howMany) => {
          data.splice(startRow - 1, howMany);
        },
        appendRow: (row) => {
          data.push(row.slice());
        },
        clearContents: () => {
          data.length = 0;
        },
        setFrozenRows: () => {},
      };
    }

    const eventsHeader = [
      'Timestamp',
      'Event Name',
      'Game ID',
      'Puzzle #',
      'Score',
      'Max Score',
      'Won',
      'Outcome',
      'Solve Time (s)',
      'Slot Picks',
      'URL Source',
      'UTM Medium',
      'UTM Campaign',
      'UTM Content',
      'URL',
      'Visitor ID',
      'Extra Details',
    ];
    const makeRow = (o) => [
      o.ts || '2026-12-20T10:00:00.000Z',
      o.eventName || 'page_view',
      o.gameId || '',
      o.puzzleNum !== undefined ? o.puzzleNum : '',
      o.score !== undefined ? o.score : '',
      o.maxScore !== undefined ? o.maxScore : '',
      o.won !== undefined ? o.won : '',
      o.outcome || '',
      o.solveTimeSec !== undefined ? o.solveTimeSec : '',
      o.slotPicks || '',
      o.utmSource || '',
      o.utmMedium || '',
      o.utmCampaign || '',
      o.utmContent || '',
      o.url || 'https://playmaker.best/',
      o.visitorId || 'vis-real',
      o.extraDetails || '{}',
    ];

    const benchmarkHeaders = [
      'Game ID',
      'Puzzle Number',
      'Sample Count',
      'Win Count',
      'Partial Count',
      'Loss Count',
      'Score Sum',
      'Max Score',
      'Solve Time Sum',
      'Solve Time Count',
      'Score Histogram JSON',
      'Slot Picks JSON',
      'Updated At',
    ];

    const propsStore = Object.create(null);
    const cacheStore = Object.create(null);
    const sheets = Object.create(null);
    // Seed Events with rows 2..5 initially (row 2 synthetic, row 3 real outreach, row 4 real benchmark, row 5 synthetic AT outreach watermark)
    sheets.Events = makeStatefulSheet('Events', [
      eventsHeader,
      // Row 2: synthetic BEFORE both watermarks
      makeRow({
        ts: '2026-12-20T10:00:00.000Z',
        eventName: 'open_challenge_sync_failed',
        url: 'https://playmaker.best/?oc=oc_err_before',
        visitorId: 'ci-v1',
      }),
      // Row 3: real outreach page_view (keep)
      makeRow({
        ts: '2026-12-20T10:01:00.000Z',
        eventName: 'page_view',
        utmSource: 'panenka',
        utmMedium: 'outreach_email',
        utmCampaign: 'winter',
        utmContent: 'cta1',
        url: 'https://playmaker.best/',
      }),
      // Row 4: real benchmark game_end (keep)
      makeRow({
        ts: '2026-12-20T10:02:00.000Z',
        eventName: 'game_end',
        gameId: 'club_connect',
        puzzleNum: 100,
        score: 6,
        maxScore: 6,
        won: true,
        outcome: 'win',
        solveTimeSec: 35,
      }),
      // Row 5: synthetic AT outreach watermark (5) and BEFORE benchmark watermark (7)
      makeRow({
        ts: '2026-12-20T10:03:00.000Z',
        eventName: 'page_view',
        url: 'http://localhost:8000/games/club_connect.html',
        visitorId: 'dev-v1',
      }),
    ]);

    // Pre-seed Daily_Puzzle_Benchmarks with a >30-day historical row (puzzle #10)
    sheets.Daily_Puzzle_Benchmarks = makeStatefulSheet('Daily_Puzzle_Benchmarks', [
      benchmarkHeaders,
      [
        'club_connect',
        10,
        42,
        30,
        8,
        4,
        210,
        6,
        1260,
        42,
        '{"6":30,"4":12}',
        '{}',
        '2026-10-01T00:00:00.000Z',
      ],
    ]);

    const doc = {
      getId: () => 'sheet-wm-shift-test-id',
      getSpreadsheetTimeZone: () => 'UTC',
      getSheetByName: (name) => sheets[name] || null,
      insertSheet: (name) => {
        sheets[name] = makeStatefulSheet(name, []);
        return sheets[name];
      },
    };

    const wmSandbox = {
      console,
      Logger: { log: () => {} },
      SpreadsheetApp: {
        getActiveSpreadsheet: () => doc,
        flush: () => {},
      },
      CacheService: {
        getScriptCache: () => ({
          get: (k) => (Object.prototype.hasOwnProperty.call(cacheStore, k) ? cacheStore[k] : null),
          put: (k, v) => {
            cacheStore[k] = v;
          },
          putAll: (obj) => {
            Object.assign(cacheStore, obj);
          },
          remove: (k) => {
            delete cacheStore[k];
          },
          removeAll: (keys) => {
            keys.forEach((k) => delete cacheStore[k]);
          },
        }),
      },
      LockService: {
        getDocumentLock: () => ({
          tryLock: () => true,
          releaseLock: () => {},
        }),
      },
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: (k) =>
            Object.prototype.hasOwnProperty.call(propsStore, k) ? propsStore[k] : null,
          setProperty: (k, v) => {
            propsStore[k] = String(v);
          },
          deleteProperty: (k) => {
            delete propsStore[k];
          },
        }),
      },
    };
    vm.runInNewContext(GAS_CODE, wmSandbox);

    // 1. Establish Outreach watermark at row 5
    const outRun1 = wmSandbox.runOutreachAttributionRollup();
    assert.strictEqual(outRun1.watermark, 5);
    assert.strictEqual(propsStore.OUTREACH_ROLLUP_EVENTS_WATERMARK, '5');

    // Append Row 6 (real game_end) and Row 7 (synthetic AT benchmark watermark)
    sheets.Events.appendRow(
      makeRow({
        ts: '2026-12-20T10:04:00.000Z',
        eventName: 'game_end',
        gameId: 'club_connect',
        puzzleNum: 101,
        score: 5,
        maxScore: 6,
        won: true,
        outcome: 'win',
        solveTimeSec: 40,
      })
    );
    sheets.Events.appendRow(
      makeRow({
        ts: '2026-12-20T10:05:00.000Z',
        eventName: 'open_challenge_sync_failed',
        url: 'https://playmaker.best/?oc=oc_err_at_bench',
        visitorId: 'ci-v2',
      })
    );

    // 2. Establish Daily Benchmark watermark at row 7 (preserving pre-TTL puzzle #10)
    const benchRun1 = wmSandbox.runDailyBenchmarkRollup();
    assert.strictEqual(benchRun1.watermark, 7);
    assert.strictEqual(propsStore.BENCHMARK_ROLLUP_EVENTS_WATERMARK, '7');
    assert.ok(
      sheets.Daily_Puzzle_Benchmarks._rows.some((r) => r[0] === 'club_connect' && r[1] === 10),
      'Pre-TTL historical benchmark row must be preserved'
    );

    // Append Row 8 (synthetic AFTER both watermarks), Row 9 (real outreach game_start AFTER both), Row 10 (real benchmark game_end AFTER both)
    sheets.Events.appendRow(
      makeRow({
        ts: '2026-12-20T10:06:00.000Z',
        eventName: 'page_view',
        url: 'http://localhost:8000/after',
        visitorId: 'dev-v2',
      })
    );
    sheets.Events.appendRow(
      makeRow({
        ts: '2026-12-20T10:07:00.000Z',
        eventName: 'game_start',
        utmSource: 'panenka',
        utmMedium: 'outreach_email',
        utmCampaign: 'winter',
        utmContent: 'cta1',
      })
    );
    sheets.Events.appendRow(
      makeRow({
        ts: '2026-12-20T10:08:00.000Z',
        eventName: 'game_end',
        gameId: 'club_connect',
        puzzleNum: 102,
        score: 4,
        maxScore: 6,
        won: false,
        outcome: 'loss',
        solveTimeSec: 55,
      })
    );

    // 3. Dry run must not mutate sheet or any watermark property
    const propsBeforeDry = JSON.stringify(propsStore);
    const dryRes = wmSandbox.cleanupSyntheticTestSheetRows();
    assert.strictEqual(dryRes.status, 'success');
    assert.strictEqual(dryRes.dryRun, true);
    assert.strictEqual(dryRes.events.matched, 4);
    assert.strictEqual(dryRes.events.deleted, 0);
    assert.strictEqual(sheets.Events._rows.length, 10);
    assert.strictEqual(JSON.stringify(propsStore), propsBeforeDry, 'Dry run must not mutate props');

    // 4. Time-budget exceeded before mutation returns safe skipped/partial result with zero mutations
    const budgetRes = wmSandbox.cleanupSyntheticTestSheetRows({
      dryRun: false,
      timer: { isExpired: () => true, elapsedMs: () => 270001 },
    });
    assert.strictEqual(budgetRes.status, 'success');
    assert.strictEqual(budgetRes.skipped, true);
    assert.strictEqual(budgetRes.partial, true);
    assert.strictEqual(budgetRes.reason, 'time_budget_exceeded');
    assert.strictEqual(sheets.Events._rows.length, 10, 'Time-budget abort must not mutate Events');
    assert.strictEqual(
      JSON.stringify(propsStore),
      propsBeforeDry,
      'Time-budget abort must not mutate watermark properties'
    );

    // 5. Apply removes rows [2, 5, 7, 8] and shifts each watermark by its exact <= count
    //    Outreach watermark 5: deleted <= 5 are [2, 5] (2 rows) -> 5 - 2 = 3 (old Row 4)
    //    Benchmark watermark 7: deleted <= 7 are [2, 5, 7] (3 rows) -> 7 - 3 = 4 (old Row 6)
    const applyRes = wmSandbox.cleanupSyntheticTestSheetRowsApply();
    assert.strictEqual(applyRes.status, 'success');
    assert.strictEqual(applyRes.dryRun, false);
    assert.strictEqual(applyRes.events.deleted, 4);
    assert.strictEqual(applyRes.events.kept, 5);
    assert.strictEqual(applyRes.events.outreachWatermark, 3);
    assert.strictEqual(applyRes.events.outreachWatermarkShiftedBy, 2);
    assert.strictEqual(applyRes.events.benchmarkWatermark, 4);
    assert.strictEqual(applyRes.events.benchmarkWatermarkShiftedBy, 3);
    assert.strictEqual(propsStore.OUTREACH_ROLLUP_EVENTS_WATERMARK, '3');
    assert.strictEqual(propsStore.BENCHMARK_ROLLUP_EVENTS_WATERMARK, '4');

    const outMeta = JSON.parse(propsStore.OUTREACH_ROLLUP_WATERMARK_V1);
    assert.strictEqual(outMeta.lastProcessedRow, 3);
    assert.strictEqual(outMeta.boundaryTimestamp, '2026-12-20T10:02:00.000Z');
    assert.strictEqual(outMeta.boundaryEventName, 'game_end');

    const benchMeta = JSON.parse(propsStore.DAILY_BENCHMARK_ROLLUP_WATERMARK_V1);
    assert.strictEqual(benchMeta.lastProcessedRow, 4);
    assert.strictEqual(benchMeta.boundaryTimestamp, '2026-12-20T10:04:00.000Z');
    assert.strictEqual(benchMeta.boundaryEventName, 'game_end');

    // 6. Daily Benchmark rollup after cleanup stays incremental and preserves pre-TTL puzzle #10
    const benchCheck = wmSandbox.computeDailyBenchmarkRollup_(doc);
    assert.strictEqual(
      benchCheck.incremental,
      true,
      'Daily Benchmark rollup must remain incremental after synthetic cleanup'
    );
    assert.strictEqual(benchCheck.startRow, 5);
    const benchRun2 = wmSandbox.runDailyBenchmarkRollup();
    assert.strictEqual(benchRun2.incremental, true);
    assert.strictEqual(benchRun2.watermark, 6);
    assert.ok(
      sheets.Daily_Puzzle_Benchmarks._rows.some((r) => r[0] === 'club_connect' && r[1] === 10),
      'Pre-TTL historical benchmark row (puzzle #10) must be retained after cleanup + rollup'
    );
    assert.ok(
      sheets.Daily_Puzzle_Benchmarks._rows.some((r) => r[0] === 'club_connect' && r[1] === 102),
      'New post-cleanup puzzle #102 must be aggregated incrementally'
    );

    // 7. Outreach rollup after cleanup stays incremental and processes shifted real game_start (now row 5)
    const outCheck = wmSandbox.computeOutreachAttributionRollup(doc);
    assert.strictEqual(
      outCheck.incremental,
      true,
      'Outreach rollup must remain incremental after synthetic cleanup'
    );
    assert.strictEqual(outCheck.eventsStartRow, 4);
    const outRun2 = wmSandbox.runOutreachAttributionRollup();
    assert.strictEqual(outRun2.watermark, 6);
    assert.strictEqual(outRun2.totals.consented_visits, 1);
    assert.strictEqual(
      outRun2.totals.game_starts,
      1,
      'Shifted real outreach game_start event must be processed without skipping'
    );

    // 8. Out-of-band Events row deletion causes Outreach rollup to detect boundary mismatch and full-scan
    sheets.Events.deleteRows(2, 1); // manual UI delete outside coordinator
    sheets.Events.appendRow(
      makeRow({
        ts: '2026-12-21T09:00:00.000Z',
        eventName: 'press_kit_download',
        utmSource: 'panenka',
        utmMedium: 'outreach_email',
        utmCampaign: 'winter',
        utmContent: 'cta1',
      })
    );
    const mismatchCheck = wmSandbox.computeOutreachAttributionRollup(doc);
    assert.strictEqual(
      mismatchCheck.incremental,
      false,
      'Out-of-band deletion must trigger Outreach boundary-mismatch full-scan fallback'
    );
    assert.strictEqual(mismatchCheck.eventsStartRow, 2);
    assert.strictEqual(mismatchCheck.totals.press_kit_downloads, 1);

    // 9. Deleting all rows at/before watermarks clamps both watermarks to 1
    sheets.Events._rows.length = 1;
    sheets.Events.appendRow(
      makeRow({
        ts: '2026-12-22T01:00:00.000Z',
        eventName: 'open_challenge_sync_failed',
        url: 'https://playmaker.best/?oc=oc_err_all1',
      })
    );
    sheets.Events.appendRow(
      makeRow({
        ts: '2026-12-22T01:01:00.000Z',
        eventName: 'open_challenge_sync_failed',
        url: 'http://localhost:8000/all2',
      })
    );
    propsStore.BENCHMARK_ROLLUP_EVENTS_WATERMARK = '3';
    propsStore.OUTREACH_ROLLUP_EVENTS_WATERMARK = '2';
    const clampRes = wmSandbox.cleanupSyntheticTestSheetRowsApply();
    assert.strictEqual(clampRes.events.deleted, 2);
    assert.strictEqual(clampRes.events.benchmarkWatermark, 1);
    assert.strictEqual(clampRes.events.outreachWatermark, 1);
    assert.strictEqual(propsStore.BENCHMARK_ROLLUP_EVENTS_WATERMARK, '1');
    assert.strictEqual(propsStore.OUTREACH_ROLLUP_EVENTS_WATERMARK, '1');
    assert.strictEqual(
      JSON.parse(propsStore.DAILY_BENCHMARK_ROLLUP_WATERMARK_V1).lastProcessedRow,
      1
    );
    assert.strictEqual(JSON.parse(propsStore.OUTREACH_ROLLUP_WATERMARK_V1).lastProcessedRow, 1);

    console.log(
      '  ✓ Test 44 Passed: Synthetic cleanup shifts watermarks accurately (before/at/after + clamp-to-1), preserves incremental rollups & pre-TTL benchmarks, recovers from out-of-band deletion, and honors MAX_EXECUTION_MS guard'
    );
  }

  // ── Test 45: South American leagues (brasileirao, copa-libertadores), PT-BR switcher/lobby/explore CTAs, and allowlist parity ──
  {
    const CONSENT_INIT_CODE = fs.readFileSync(
      path.join(REPO_ROOT, 'games', 'footy-consent-init.js'),
      'utf8'
    );
    const LOCALES_JSON = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'data', 'locales.json'), 'utf8')
    );

    // 45a. getActiveGameMetadata & URL sanitization preserve brasileirao and copa-libertadores across EN/ES/PT while stripping private/unknown codes
    const saHubs = [
      ['https://playmaker.best/leagues/brasileirao/', 'en', 'brasileirao'],
      ['https://playmaker.best/es/ligas/brasileirao/', 'es', 'brasileirao'],
      ['https://playmaker.best/pt/ligas/brasileirao/', 'pt', 'brasileirao'],
      ['https://playmaker.best/leagues/copa-libertadores/', 'en', 'copa-libertadores'],
      ['https://playmaker.best/es/ligas/copa-libertadores/', 'es', 'copa-libertadores'],
      ['https://playmaker.best/pt/ligas/copa-libertadores/', 'pt', 'copa-libertadores'],
    ];
    for (const [hubUrl, expectedLocale, expectedLeague] of saHubs) {
      const env = createRuntimeEnv({ url: hubUrl, consent: 'granted' });
      const meta = env.FootyUI.getActiveGameMetadata();
      assert.strictEqual(meta.gameId, 'leagues', `Expected gameId=leagues on ${hubUrl}`);
      assert.strictEqual(
        meta.locale,
        expectedLocale,
        `Expected locale=${expectedLocale} on ${hubUrl}`
      );
      assert.strictEqual(
        meta.league_id,
        expectedLeague,
        `Expected league_id=${expectedLeague} on ${hubUrl}`
      );
      const pv = env.fetchCalls.find((c) => c.body && c.body.eventName === 'page_view');
      assert.ok(pv, `Expected page_view on ${hubUrl}`);
      assert.strictEqual(pv.body.league_id, expectedLeague);
      assert.strictEqual(pv.body.locale, expectedLocale);
    }

    // Daily game URLs with ?league=brasileirao / ?league=copa-libertadores vs private/unknown codes
    for (const [gameUrl, expectedLeague, expectedPreserved] of [
      [
        'https://playmaker.best/games/linem_up.html?league=brasileirao&utm_source=ig',
        'brasileirao',
        true,
      ],
      [
        'https://playmaker.best/es/games/top_transfers.html?league=copa-libertadores',
        'copa-libertadores',
        true,
      ],
      ['https://playmaker.best/pt/games/passport_fc.html?league=brasileirao', 'brasileirao', true],
      [
        'https://playmaker.best/pt/games/more_or_less.html?league=copa-libertadores',
        'copa-libertadores',
        true,
      ],
      [
        'https://playmaker.best/pt/games/linem_up.html?league=AB12CD&utm_source=whatsapp',
        '',
        false,
      ],
      ['https://playmaker.best/pt/games/linem_up.html?league=unknown-league', '', false],
    ]) {
      const env = createRuntimeEnv({ url: gameUrl, consent: 'granted' });
      const meta = env.FootyUI.getActiveGameMetadata();
      assert.strictEqual(meta.league_id, expectedLeague, `league_id mismatch for ${gameUrl}`);
      const pv = env.fetchCalls.find((c) => c.body && c.body.eventName === 'page_view');
      assert.ok(pv, `page_view missing for ${gameUrl}`);
      if (expectedPreserved) {
        assert.ok(
          pv.body.url.includes(`league=${expectedLeague}`),
          `Client sanitizeAnalyticsUrl must preserve league=${expectedLeague} in ${pv.body.url}`
        );
      } else {
        assert.ok(
          !pv.body.url.includes('league='),
          `Client sanitizeAnalyticsUrl must strip private/unknown league param from ${pv.body.url}`
        );
      }

      // Pre-gtag footy-consent-init.js parity check in isolated VM
      const consentDataLayer = [];
      const consentWin = {
        location: { href: gameUrl },
        document: {
          documentElement: {
            setAttribute: () => {},
            classList: { add: () => {}, remove: () => {} },
          },
          querySelector: () => null,
          head: null,
        },
        dataLayer: consentDataLayer,
      };
      const consentCtx = vm.createContext({
        window: consentWin,
        localStorage: { getItem: () => null },
        URL,
        URLSearchParams,
        Date,
      });
      vm.runInContext(CONSENT_INIT_CODE, consentCtx);
      const cfgCall = consentDataLayer.find((args) => args[0] === 'config');
      assert.ok(
        cfgCall && cfgCall[2] && cfgCall[2].page_location,
        'consent-init must emit page_location'
      );
      if (expectedPreserved) {
        assert.ok(
          cfgCall[2].page_location.includes(`league=${expectedLeague}`),
          `footy-consent-init.js must preserve league=${expectedLeague}`
        );
      } else {
        assert.ok(
          !cfgCall[2].page_location.includes('league='),
          `footy-consent-init.js must strip private/unknown league param`
        );
      }
    }

    // 45b. handleLanguageSwitcherClick() emits exact target_locale across EN, ES, PT, and future locales
    const makeLangLink = ({
      href = '',
      hreflang = '',
      lang = '',
      onclick = '',
      text = '',
      parent = null,
    } = {}) => ({
      tagName: 'A',
      href,
      textContent: text,
      parentNode: parent,
      parentElement: parent,
      dataset: {},
      getAttribute: (k) => {
        if (k === 'href') return href || null;
        if (k === 'hreflang') return hreflang || null;
        if (k === 'lang') return lang || null;
        if (k === 'onclick') return onclick || null;
        return null;
      },
    });

    const langScenarios = [
      // EN -> PT via hreflang="pt-BR"
      {
        url: 'https://playmaker.best/leagues/brasileirao/',
        link: {
          href: '/pt/ligas/brasileirao/',
          hreflang: 'pt-BR',
          onclick: "FootyI18n.setLang('pt')",
          text: 'PT',
        },
        expectedSource: 'en',
        expectedTarget: 'pt',
      },
      // ES -> PT via onclick setLang('pt') only
      {
        url: 'https://playmaker.best/es/ligas/copa-libertadores/',
        link: { href: '#', onclick: "FootyI18n.setLang('pt')", text: 'Português' },
        expectedSource: 'es',
        expectedTarget: 'pt',
      },
      // EN -> PT via /pt/ URL prefix only
      {
        url: 'https://playmaker.best/',
        link: { href: '/pt/', text: 'Português' },
        expectedSource: 'en',
        expectedTarget: 'pt',
      },
      // ES -> PT via link text "PT" only
      {
        url: 'https://playmaker.best/es/',
        link: { href: '#', text: 'PT' },
        expectedSource: 'es',
        expectedTarget: 'pt',
      },
      // PT -> EN via hreflang="en"
      {
        url: 'https://playmaker.best/pt/ligas/brasileirao/',
        link: {
          href: '/leagues/brasileirao/',
          hreflang: 'en',
          onclick: "FootyI18n.setLang('en')",
          text: 'EN',
        },
        expectedSource: 'pt',
        expectedTarget: 'en',
      },
      // PT -> ES via hreflang="es"
      {
        url: 'https://playmaker.best/pt/ligas/brasileirao/',
        link: {
          href: '/es/ligas/brasileirao/',
          hreflang: 'es',
          onclick: "FootyI18n.setLang('es')",
          text: 'ES',
        },
        expectedSource: 'pt',
        expectedTarget: 'es',
      },
    ];
    for (const sc of langScenarios) {
      const env = createRuntimeEnv({ url: sc.url, consent: 'granted' });
      const switcher = createMockElement('lang-switcher', 'DIV');
      const link = makeLangLink({ ...sc.link, parent: switcher });
      env.fetchCalls.length = 0;
      env.gtagCalls.length = 0;
      env.doc.body.dispatchEvent('click', { target: link });
      const wh = env.fetchCalls.filter(
        (c) => c.body && c.body.eventName === 'language_switch_click'
      );
      assert.strictEqual(
        wh.length,
        1,
        `Expected 1 language_switch_click for ${sc.url} -> ${sc.expectedTarget}`
      );
      assert.strictEqual(wh[0].body.source_locale, sc.expectedSource);
      assert.strictEqual(wh[0].body.target_locale, sc.expectedTarget);
      const gt = env.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'language_switch_click');
      assert.ok(gt, `Expected gtag language_switch_click for ${sc.url}`);
      assert.strictEqual(gt[2].target_locale, sc.expectedTarget);
    }

    // Future locale registered in FootyI18n.SUPPORTED_LOCALES (e.g., 'fr') works without code edits
    {
      const env = createRuntimeEnv({ url: 'https://playmaker.best/', consent: 'granted' });
      env.win.FootyI18n.SUPPORTED_LOCALES.push('fr');
      const switcher = createMockElement('lang-switcher', 'DIV');
      const frLink = makeLangLink({ href: '/fr/', text: 'Français', parent: switcher });
      env.fetchCalls.length = 0;
      env.doc.body.dispatchEvent('click', { target: frLink });
      const wh = env.fetchCalls.filter(
        (c) => c.body && c.body.eventName === 'language_switch_click'
      );
      assert.strictEqual(wh.length, 1);
      assert.strictEqual(wh[0].body.target_locale, 'fr');
    }

    // 45c. /pt/ lobby return CTAs inside <main> emit content_cta_click (to_game: 'lobby', cta: lobby_hero), breadcrumbs excluded
    for (const ptHubUrl of [
      'https://playmaker.best/pt/ligas/brasileirao/',
      'https://playmaker.best/pt/clubes/flamengo/',
      'https://playmaker.best/pt/selecoes/brasil/',
    ]) {
      const beaconCalls = [];
      const env = createRuntimeEnv({
        url: ptHubUrl,
        consent: 'granted',
        sendBeacon: (u, b) => {
          beaconCalls.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      const mainEl = {
        tagName: 'MAIN',
        parentNode: null,
        parentElement: null,
        getAttribute: () => null,
      };
      const ptLobbyLink = makeLangLink({ href: '/pt/', text: 'Voltar ao Arcade', parent: mainEl });
      env.doc.body.dispatchEvent('click', { target: ptLobbyLink });
      assert.strictEqual(
        beaconCalls.length,
        1,
        `/pt/ lobby CTA inside <main> on ${ptHubUrl} must fire`
      );
      assert.strictEqual(beaconCalls[0].body.eventName, 'content_cta_click');
      assert.strictEqual(beaconCalls[0].body.to_game, 'lobby');
      assert.ok(
        beaconCalls[0].body.extraDetails.includes('cta: lobby_hero'),
        `Expected cta: lobby_hero on ${ptHubUrl}, got: ${beaconCalls[0].body.extraDetails}`
      );

      // PT breadcrumb nav ("Trilha de navegação") must NOT fire lobby_hero
      beaconCalls.length = 0;
      const bcNav = {
        tagName: 'NAV',
        parentNode: mainEl,
        parentElement: mainEl,
        getAttribute: (k) => (k === 'aria-label' ? 'Trilha de navegação' : null),
      };
      const bcLink = makeLangLink({ href: '/pt/', text: 'Início', parent: bcNav });
      env.doc.body.dispatchEvent('click', { target: bcLink });
      assert.strictEqual(
        beaconCalls.length,
        0,
        `PT breadcrumb /pt/ link on ${ptHubUrl} must not emit lobby_hero`
      );
    }

    // 45d. PT-BR lobby explore grids (pt/index.html) emit content_cta_click with method: lobby_explore_grid
    {
      const ptHtml = fs.readFileSync(path.join(REPO_ROOT, 'pt', 'index.html'), 'utf8');
      const extractByHeading = (headingId) => {
        const m = ptHtml.match(
          new RegExp(`<section[^>]+aria-labelledby="${headingId}"[^>]*>[\\s\\S]*?</section>`)
        );
        assert.ok(m, `Expected section aria-labelledby="${headingId}" in pt/index.html`);
        return Array.from(m[0].matchAll(/<a[^>]+href="([^"]+)"/g), (x) => x[1]);
      };
      const ptLatamCases = [
        ['/pt/ligas/', 'leagues', undefined],
        ['/pt/ligas/brasileirao/', 'brasileirao', 'brasileirao'],
        ['/pt/ligas/copa-libertadores/', 'copa-libertadores', 'copa-libertadores'],
        ['/pt/ligas/copa-do-mundo/', 'world-cup', 'world-cup'],
        ['/pt/ligas/champions-league/', 'champions-league', 'champions-league'],
        ['/pt/ligas/premier-league/', 'premier-league', 'premier-league'],
        ['/pt/ligas/la-liga/', 'la-liga', 'la-liga'],
        ['/pt/ligas/serie-a/', 'serie-a', 'serie-a'],
        ['/pt/ligas/bundesliga/', 'bundesliga', 'bundesliga'],
        ['/pt/ligas/ligue-1/', 'ligue-1', 'ligue-1'],
        ['/pt/ligas/europa-league/', 'europa-league', 'europa-league'],
      ];
      const ptLusophoneCases = [
        ['/pt/clubes/', 'clubs', undefined],
        ['/pt/selecoes/', 'nations', undefined],
        ['/pt/selecoes/brasil/', 'brazil', undefined],
        ['/pt/selecoes/portugal/', 'portugal', undefined],
        ['/pt/clubes/flamengo/', 'flamengo', undefined],
        ['/pt/clubes/palmeiras/', 'palmeiras', undefined],
        ['/pt/clubes/benfica/', 'benfica', undefined],
        ['/pt/clubes/porto/', 'porto', undefined],
        ['/pt/clubes/sporting-cp/', 'sporting-cp', undefined],
      ];
      assert.deepStrictEqual(
        extractByHeading('pt-latam-heading'),
        ptLatamCases.map(([h]) => h),
        'pt/index.html LatAm competition cards must match expected hrefs'
      );
      assert.deepStrictEqual(
        extractByHeading('pt-lusophone-heading'),
        ptLusophoneCases.map(([h]) => h),
        'pt/index.html Lusophone club/nation cards must match expected hrefs'
      );

      const beaconCalls = [];
      const env = createRuntimeEnv({
        url: 'https://playmaker.best/pt/',
        consent: 'granted',
        sendBeacon: (u, b) => {
          beaconCalls.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      for (const [headingId, cases] of [
        ['pt-latam-heading', ptLatamCases],
        ['pt-lusophone-heading', ptLusophoneCases],
      ]) {
        for (const [href, expectedTarget, expectedLeagueId] of cases) {
          beaconCalls.length = 0;
          // Test with aria-labelledby only (no id) to prove resilience even without section id
          const section = {
            id: '',
            tagName: 'SECTION',
            parentNode: null,
            getAttribute: (k) => (k === 'aria-labelledby' ? headingId : null),
          };
          const anchor = makeLangLink({ href, parent: section });
          env.doc.body.dispatchEvent('click', { target: anchor });
          assert.strictEqual(
            beaconCalls.length,
            1,
            `PT lobby explore card ${href} must emit 1 event`
          );
          assert.strictEqual(beaconCalls[0].body.eventName, 'content_cta_click');
          assert.strictEqual(beaconCalls[0].body.from_game, 'lobby');
          assert.strictEqual(beaconCalls[0].body.method, 'lobby_explore_grid');
          assert.strictEqual(beaconCalls[0].body.target, expectedTarget);
          assert.strictEqual(beaconCalls[0].body.league_id, expectedLeagueId);
          assert.strictEqual(beaconCalls[0].body.locale, 'pt');
        }
      }
    }

    // 45e. League mode clicks & crawlable spoiler_reveal on all 6 Brasileirão and Copa Libertadores hubs
    for (const [hubUrl, expectedLocale, expectedLeague] of saHubs) {
      const beaconCalls = [];
      const env = createRuntimeEnv({
        url: hubUrl,
        consent: 'granted',
        sendBeacon: (u, b) => {
          beaconCalls.push({ url: u, body: JSON.parse(b) });
          return true;
        },
      });
      const gamePrefix = expectedLocale === 'en' ? '/games' : `/${expectedLocale}/games`;
      const modeLink = makeLangLink({
        href: `${gamePrefix}/top_transfers.html?league=${expectedLeague}`,
      });
      env.doc.body.dispatchEvent('click', { target: modeLink });
      assert.strictEqual(
        beaconCalls.length,
        1,
        `Mode link on ${hubUrl} must emit league_hub_game_click`
      );
      assert.strictEqual(beaconCalls[0].body.eventName, 'league_hub_game_click');
      assert.strictEqual(beaconCalls[0].body.to_game, 'top_transfers');
      assert.strictEqual(beaconCalls[0].body.league_id, expectedLeague);
      assert.strictEqual(beaconCalls[0].body.locale, expectedLocale);

      env.fetchCalls.length = 0;
      const detailsEl = {
        tagName: 'DETAILS',
        open: true,
        className: '',
        classList: { contains: () => false },
        dataset: {},
        getAttribute: (k) => (k === 'data-quiz-crawlable' ? 'true' : null),
      };
      env.doc.body.dispatchEvent('toggle', { target: detailsEl });
      const reveals = env.fetchCalls.filter((c) => c.body && c.body.eventName === 'spoiler_reveal');
      assert.strictEqual(
        reveals.length,
        1,
        `Crawlable quiz toggle on ${hubUrl} must emit spoiler_reveal`
      );
      assert.strictEqual(reveals[0].body.league_id, expectedLeague);
      assert.strictEqual(reveals[0].body.locale, expectedLocale);
    }

    // 45f. Locale registry parity sanity check against data/locales.json
    const registryCodes = LOCALES_JSON.locales.map((l) => l.code);
    const parityEnv = createRuntimeEnv({ url: 'https://playmaker.best/', consent: 'granted' });
    assert.deepStrictEqual(
      [...parityEnv.win.FootyI18n.SUPPORTED_LOCALES].sort(),
      [...registryCodes].sort(),
      'FootyI18n.SUPPORTED_LOCALES must match data/locales.json'
    );

    console.log(
      '  ✓ Test 45 Passed: Brasileirão & Copa Libertadores attribution, PT-BR switcher/lobby/explore CTAs, hub/quiz events, and cross-surface allowlist parity verified'
    );
  }

  // ── Test 46: Retention click events in NAVIGATION_EVENTS & structured reason forwarding ──
  {
    const beaconCalls = [];
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/games/top_transfers.html',
      consent: 'granted',
      rawBatch: true,
      sendBeacon: (beaconUrl, bodyStr) => {
        beaconCalls.push({ url: beaconUrl, body: JSON.parse(bodyStr) });
        return true;
      },
    });
    // Flush initial page_view batch first so beaconCalls captures only our retention clicks
    env.advanceTimers(5000);
    beaconCalls.length = 0;
    env.gtagCalls.length = 0;

    // 46a. daily_reminder_push_click without explicit useBeacon must immediately flush via beacon
    env.FootyUI.trackEvent('daily_reminder_push_click', {
      method: 'web_push',
      entry_source: 'push_notification',
    });
    assert.strictEqual(
      beaconCalls.length,
      1,
      'daily_reminder_push_click must immediately flush via navigator.sendBeacon via NAVIGATION_EVENTS'
    );
    const pushBeaconPayload =
      beaconCalls[0].body.type === 'analytics_batch'
        ? beaconCalls[0].body.events[0]
        : beaconCalls[0].body;
    assert.strictEqual(pushBeaconPayload.eventName, 'daily_reminder_push_click');
    assert.strictEqual(pushBeaconPayload.method, 'web_push');
    assert.strictEqual(pushBeaconPayload.entry_source, 'push_notification');

    const gtagPush = env.gtagCalls.find(
      (a) => a[0] === 'event' && a[1] === 'daily_reminder_push_click'
    );
    assert.ok(gtagPush, 'GA4 gtag must receive daily_reminder_push_click');
    assert.strictEqual(
      gtagPush[2].transport_type,
      'beacon',
      'daily_reminder_push_click must set GA4 transport_type=beacon'
    );

    // 46b. streak_repair_cta_click without explicit useBeacon must immediately flush via beacon and forward structured reason
    beaconCalls.length = 0;
    env.gtagCalls.length = 0;
    env.FootyUI.trackEvent('streak_repair_cta_click', {
      surface: 'end_modal',
      reason: 'repair_available',
      arcade_streak: 4,
      to_game: 'top_transfers',
      extraDetails: 'comeback_status: repair_available',
    });
    assert.strictEqual(
      beaconCalls.length,
      1,
      'streak_repair_cta_click must immediately flush via navigator.sendBeacon via NAVIGATION_EVENTS'
    );
    const repairBeaconPayload =
      beaconCalls[0].body.type === 'analytics_batch'
        ? beaconCalls[0].body.events[0]
        : beaconCalls[0].body;
    assert.strictEqual(repairBeaconPayload.eventName, 'streak_repair_cta_click');
    assert.strictEqual(repairBeaconPayload.surface, 'end_modal');
    assert.strictEqual(repairBeaconPayload.reason, 'repair_available');
    assert.strictEqual(repairBeaconPayload.extraDetails, 'comeback_status: repair_available');

    const gtagRepair = env.gtagCalls.find(
      (a) => a[0] === 'event' && a[1] === 'streak_repair_cta_click'
    );
    assert.ok(gtagRepair, 'GA4 gtag must receive streak_repair_cta_click');
    assert.strictEqual(
      gtagRepair[2].transport_type,
      'beacon',
      'streak_repair_cta_click must set GA4 transport_type=beacon'
    );
    assert.strictEqual(
      gtagRepair[2].reason,
      'repair_available',
      'streak_repair_cta_click must forward structured reason to GA4'
    );

    console.log(
      '  ✓ Test 46 Passed: daily_reminder_push_click and streak_repair_cta_click immediately flush via beacon with GA4 transport_type=beacon and structured reason forwarding'
    );
  }

  // ── Test 47: 7-day consented localStorage UTM persistence, expiry, explicit overwrite, and consent revocation cleanup ──
  {
    const sharedLS = { playmaker_cookie_consent: 'granted' };
    let fakeNowMs = Date.parse('2026-12-28T10:00:00.000Z');
    const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

    const bootTab = (url, lsStore, ssStore = {}) => {
      const fetchCalls = [];
      const gtagCalls = [];
      const mockLocation = new URL(url);
      const makeStore = (backing) => ({
        getItem: (k) => (Object.prototype.hasOwnProperty.call(backing, k) ? backing[k] : null),
        setItem: (k, v) => {
          backing[k] = String(v);
        },
        removeItem: (k) => {
          delete backing[k];
        },
      });
      const localStorage = makeStore(lsStore);
      const sessionStorage = makeStore(ssStore);
      const RealDate = Date;
      class FakeDate extends RealDate {
        constructor(...args) {
          super(...(args.length === 0 ? [fakeNowMs] : args));
        }
        static now() {
          return fakeNowMs;
        }
      }
      const mockDoc = {
        referrer: '',
        cookie: '',
        visibilityState: 'visible',
        readyState: 'complete',
        documentElement: { lang: 'en', style: { setProperty() {} } },
        body: createMockElement('body', 'BODY'),
        head: createMockElement('head', 'HEAD'),
        createElement: (t) => createMockElement('', t),
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
        removeEventListener() {},
      };
      const mockWin = {
        location: mockLocation,
        document: mockDoc,
        localStorage,
        sessionStorage,
        navigator: { language: 'en-US', userAgent: 'Mozilla/5.0' },
        matchMedia: () => ({ matches: false, addEventListener() {} }),
        addEventListener() {},
        removeEventListener() {},
        dataLayer: [],
        gtag: (...args) => gtagCalls.push(args),
        fetch: (_u, opts) => {
          try {
            fetchCalls.push(JSON.parse(opts.body));
          } catch (_) {}
          return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
        },
      };
      const sb = {
        window: mockWin,
        document: mockDoc,
        localStorage,
        sessionStorage,
        navigator: mockWin.navigator,
        location: mockLocation,
        gtag: mockWin.gtag,
        dataLayer: mockWin.dataLayer,
        fetch: mockWin.fetch,
        URL,
        URLSearchParams,
        console,
        Date: FakeDate,
        Math,
        JSON,
        setTimeout: (fn, ms) => {
          if (ms === 5000 && typeof fn === 'function') {
            fn();
            return null;
          }
          return 0;
        },
        clearTimeout: () => {},
        crypto: { randomUUID: () => '47474747-2222-3333-4444-555555555555' },
      };
      sb.globalThis = sb;
      mockWin.window = mockWin;
      vm.runInNewContext(FOOTY_UI_CODE, sb);
      return {
        FootyUI: mockWin.FootyUI,
        fetchCalls,
        gtagCalls,
        lsStore,
        ssStore,
      };
    };

    // 47a. Consented landing writes fa_url_source, fa_utm_*, and 7-day expiry to localStorage
    const tab1 = bootTab(
      'https://playmaker.best/?utm_source=men_in_blazers&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=game_more_or_less&utm_term=newsletter',
      sharedLS
    );
    tab1.FootyUI.trackEvent('page_view');
    assert.strictEqual(sharedLS.fa_url_source, 'men_in_blazers');
    assert.strictEqual(sharedLS.fa_utm_medium, 'outreach_email');
    assert.strictEqual(sharedLS.fa_utm_campaign, 'partner_outreach_en');
    assert.strictEqual(sharedLS.fa_utm_content, 'game_more_or_less');
    assert.strictEqual(sharedLS.fa_utm_term, 'newsletter');
    const initialExpiry = Number(sharedLS.fa_attr_expires_at);
    assert.strictEqual(initialExpiry, fakeNowMs + SEVEN_DAYS_MS);

    // 47b. Returning in a new tab 2 days later (empty sessionStorage, no UTMs in URL) retains partner UTMs without extending expiry
    fakeNowMs += 2 * 24 * 60 * 60 * 1000;
    const tab2 = bootTab('https://playmaker.best/games/more_or_less.html', sharedLS, {});
    tab2.FootyUI.trackEvent('page_view');
    tab2.FootyUI.trackEvent('game_start', { gameId: 'more_or_less' });
    const tab2Events = tab2.fetchCalls.flatMap((b) =>
      b.type === 'analytics_batch' ? b.events : [b]
    );
    const returningPv = tab2Events.find((e) => e.eventName === 'page_view');
    const returningGs = tab2Events.find((e) => e.eventName === 'game_start');
    assert.ok(returningPv && returningGs, 'Returning tab must emit page_view and game_start');
    assert.strictEqual(returningPv.trafficSource, 'men_in_blazers');
    assert.strictEqual(returningPv.utmMedium, 'outreach_email');
    assert.strictEqual(returningPv.utmCampaign, 'partner_outreach_en');
    assert.strictEqual(returningPv.utmContent, 'game_more_or_less');
    assert.strictEqual(returningGs.trafficSource, 'men_in_blazers');
    assert.strictEqual(returningGs.utmCampaign, 'partner_outreach_en');
    assert.strictEqual(
      Number(sharedLS.fa_attr_expires_at),
      initialExpiry,
      'Passive localStorage fallback must not slide the 7-day expiry window'
    );

    // 47c. After 7 days, localStorage UTMs expire cleanly and clear stale keys
    fakeNowMs = initialExpiry + 1000;
    const tab3 = bootTab('https://playmaker.best/', sharedLS, {});
    tab3.FootyUI.trackEvent('page_view');
    const tab3Events = tab3.fetchCalls.flatMap((b) =>
      b.type === 'analytics_batch' ? b.events : [b]
    );
    const expiredPv = tab3Events.find((e) => e.eventName === 'page_view');
    assert.strictEqual(expiredPv.trafficSource, '');
    assert.strictEqual(expiredPv.utmMedium, '');
    assert.strictEqual(expiredPv.utmCampaign, '');
    assert.strictEqual(sharedLS.fa_url_source, undefined, 'Expired fa_url_source must be cleared');
    assert.strictEqual(
      sharedLS.fa_attr_expires_at,
      undefined,
      'Expired fa_attr_expires_at must be cleared'
    );

    // 47d. New explicit campaign UTMs overwrite localStorage and clear stale utm_content/utm_term
    const tab4 = bootTab(
      'https://playmaker.best/?utm_source=men_in_blazers&utm_medium=outreach_email&utm_campaign=partner_outreach_en&utm_content=old_cta&utm_term=old_kw',
      sharedLS,
      {}
    );
    tab4.FootyUI.trackEvent('page_view');
    assert.strictEqual(sharedLS.fa_url_source, 'men_in_blazers');
    assert.strictEqual(sharedLS.fa_utm_content, 'old_cta');

    const tab5 = bootTab(
      'https://playmaker.best/?utm_source=the_athletic&utm_medium=outreach_email&utm_campaign=partner_outreach_en_v2',
      sharedLS,
      {}
    );
    tab5.FootyUI.trackEvent('page_view');
    assert.strictEqual(sharedLS.fa_url_source, 'the_athletic');
    assert.strictEqual(sharedLS.fa_utm_campaign, 'partner_outreach_en_v2');
    assert.strictEqual(
      sharedLS.fa_utm_content,
      undefined,
      'New explicit UTM source must clear stale fa_utm_content from localStorage'
    );
    assert.strictEqual(
      sharedLS.fa_utm_term,
      undefined,
      'New explicit UTM source must clear stale fa_utm_term from localStorage'
    );

    // 47e. FootyConsent.setConsent('denied') immediately clears both sessionStorage and localStorage attribution keys
    tab5.FootyUI.FootyConsent.setConsent('denied');
    for (const k of [
      'fa_url_source',
      'fa_utm_medium',
      'fa_utm_campaign',
      'fa_utm_content',
      'fa_utm_term',
      'fa_attr_expires_at',
    ]) {
      assert.strictEqual(
        sharedLS[k],
        undefined,
        `setConsent("denied") must remove ${k} from localStorage`
      );
      assert.strictEqual(
        tab5.ssStore[k],
        undefined,
        `setConsent("denied") must remove ${k} from sessionStorage`
      );
    }

    // 47f. Undecided (null) consent must NEVER write attribution keys to localStorage
    const undecidedLS = {};
    const undecidedSS = {};
    bootTab(
      'https://playmaker.best/?utm_source=puzzmo&utm_medium=outreach_email&utm_campaign=partner_outreach_en',
      undecidedLS,
      undecidedSS
    );
    assert.strictEqual(undecidedSS.fa_url_source, 'puzzmo');
    assert.strictEqual(
      undecidedLS.fa_url_source,
      undefined,
      'Undecided (null) consent must never write fa_url_source to localStorage'
    );
    assert.strictEqual(
      undecidedLS.fa_attr_expires_at,
      undefined,
      'Undecided (null) consent must never write fa_attr_expires_at to localStorage'
    );

    console.log(
      '  ✓ Test 47 Passed: 7-day consented localStorage UTM persistence, clean expiry, explicit overwrite, GDPR undecided boundary, and immediate denial cleanup verified'
    );
  }

  console.log('\n🎉 ALL ANALYTICS RUNTIME CONTRACT TESTS PASSED!\n');
}

runSupportFormTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
