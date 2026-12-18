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
    addEventListener: () => {},
    removeEventListener: () => {},
    remove: () => {},
  };
}

function createRuntimeEnv({
  url = 'https://playmaker.best/games/linem_up.html',
  consent = null,
  puzzleNum = 42,
  puzzleId = 1042,
  includeI18n = true,
} = {}) {
  const parsedUrl = new URL(url);
  const isEs = parsedUrl.pathname === '/es' || parsedUrl.pathname.startsWith('/es/');

  const localStorageStore = {};
  if (consent) {
    localStorageStore.playmaker_cookie_consent = consent;
  }
  const sessionStorageStore = {};

  const fetchCalls = [];
  const gtagCalls = [];
  const docListeners = {};

  const badgeEl = createMockElement('puzzle-badge', 'SPAN');
  badgeEl.textContent = `#${puzzleNum}`;

  const mockDoc = {
    readyState: 'complete',
    referrer: '',
    documentElement: {
      lang: isEs ? 'es' : 'en',
      style: { setProperty: () => {} },
    },
    head: createMockElement('head', 'HEAD'),
    body: createMockElement('body', 'BODY'),
    createElement: (tag) => createMockElement('', tag),
    getElementById: (id) => {
      if (id === 'puzzle-badge') return badgeEl;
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
    fetchCalls.push({
      url: fetchUrl,
      opts,
      body: opts && opts.body ? JSON.parse(opts.body) : null,
    });
    return Promise.resolve({
      ok: true,
      text: () => Promise.resolve(JSON.stringify({ status: 'success' })),
      json: () => Promise.resolve({ status: 'success' }),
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
    PUZZLE_NUMBER: puzzleNum,
    PUZZLE_ID: puzzleId,
    gtag: mockGtag,
    dataLayer: [],
    fetch: mockFetch,
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false }),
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
      language: isEs ? 'es-ES' : 'en-US',
      userAgent: 'node-vm-test',
      clipboard: { writeText: () => Promise.resolve() },
    },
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
    setTimeout: () => 0,
    clearTimeout: () => {},
    crypto: {
      randomUUID: () => '11111111-2222-3333-4444-555555555555',
    },
  };
  sandbox.globalThis = sandbox;
  mockWin.window = mockWin;

  const context = vm.createContext(sandbox);
  if (includeI18n) {
    vm.runInContext(FOOTY_I18N_CODE, context);
    sandbox.FootyI18n = mockWin.FootyI18n;
  }
  vm.runInContext(FOOTY_UI_CODE, context);

  return {
    FootyUI: mockWin.FootyUI,
    doc: mockDoc,
    fetchCalls,
    gtagCalls,
    docListeners,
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

  assert.strictEqual(enEnv.fetchCalls.length, 1, 'trackGameEnd should send 1 webhook POST');
  const webhookPayload = enEnv.fetchCalls[0].body;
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

  console.log(
    '  ✓ Test 2 Passed: trackEvent forwards outcome, locale, isBackInTime, consent_status, and suggestion fields to webhook and gtag'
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
  const makeRevealButtonClick = (disabled = false) => ({
    type: 'click',
    target: {
      closest: (sel) =>
        sel === 'button[onclick*="reveal"]'
          ? {
              tagName: 'BUTTON',
              disabled,
              hasAttribute: (attr) => attr === 'disabled' && disabled,
              getAttribute: () => null,
            }
          : null,
    },
  });

  // 3a. Clicking empty space in #fa-guess-panel or disabled reveal button never emits game_start;
  //     typing in #guess-input before consent does not detach listeners, and after consent emits exactly 1 game_start.
  {
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/games/anyone_but.html',
      consent: null,
    });

    // Empty panel click and keydown before consent -> 0 game_start, listeners remain attached
    env.doc.dispatchDocumentEvent('click', makeGuessPanelEmptyClick());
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

    // Grant consent
    env.FootyUI.FootyConsent.setConsent('granted');
    env.fetchCalls.length = 0;
    env.gtagCalls.length = 0;

    // Empty space inside #fa-guess-panel must emit 0 game_start even after consent
    env.doc.dispatchDocumentEvent('click', makeGuessPanelEmptyClick());
    // Disabled reveal button must emit 0 game_start even after consent
    env.doc.dispatchDocumentEvent('click', makeRevealButtonClick(true));
    // Disabled #guess-input keydown must emit 0 game_start even after consent
    env.doc.dispatchDocumentEvent('keydown', makeGuessInputKeydown(true));
    assert.strictEqual(
      env.fetchCalls.filter((c) => c.body && c.body.eventName === 'game_start').length,
      0,
      'Empty panel clicks and disabled controls must emit 0 game_start events'
    );
    assert.ok(
      (env.docListeners.keydown || []).length > 0,
      'Listeners must remain attached after non-qualifying interactions'
    );

    // Real interactive keydown on enabled #guess-input -> emits 1 game_start and detaches listeners
    env.doc.dispatchDocumentEvent('keydown', makeGuessInputKeydown(false));
    assert.strictEqual(
      env.fetchCalls.filter((c) => c.body && c.body.eventName === 'game_start').length,
      1,
      'game_start must fire once on #guess-input keydown after consent is granted'
    );
    assert.strictEqual(
      env.gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'game_start').length,
      1,
      'gtag game_start must fire once after consent is granted'
    );
    assert.strictEqual(
      (env.docListeners.click || []).length,
      0,
      'click listener must detach after game_start'
    );
    assert.strictEqual(
      (env.docListeners.keydown || []).length,
      0,
      'keydown listener must detach after game_start'
    );

    // Subsequent interactions and explicit trackEvent('game_start') must NOT emit a second game_start
    env.doc.dispatchDocumentEvent('keydown', makeGuessInputKeydown(false));
    env.doc.dispatchDocumentEvent('click', makeRevealButtonClick(false));
    env.FootyUI.trackEvent('game_start');
    env.FootyUI.trackGuess({ guess: 'Pedri', isCorrect: true });
    assert.strictEqual(
      env.fetchCalls.filter((c) => c.body && c.body.eventName === 'game_start').length,
      1,
      'Must never emit more than 1 game_start per page load'
    );
  }

  // 3b. Enabled button[onclick*="reveal"] click before consent -> kept attached; after consent -> fires 1 game_start
  {
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/games/club_connect.html',
      consent: null,
    });

    env.doc.dispatchDocumentEvent('click', makeRevealButtonClick(false));
    assert.strictEqual(
      env.fetchCalls.filter((c) => c.body && c.body.eventName === 'game_start').length,
      0,
      'Enabled reveal click before consent must not emit game_start'
    );
    assert.ok(
      (env.docListeners.click || []).length > 0,
      'click listener must stay attached before consent'
    );

    env.FootyUI.FootyConsent.setConsent('granted');
    env.fetchCalls.length = 0;
    env.gtagCalls.length = 0;

    env.doc.dispatchDocumentEvent('click', makeRevealButtonClick(false));
    assert.strictEqual(
      env.fetchCalls.filter((c) => c.body && c.body.eventName === 'game_start').length,
      1,
      'Enabled reveal click after consent must emit 1 game_start'
    );
    assert.strictEqual(
      (env.docListeners.click || []).length,
      0,
      'click listener must detach after reveal game_start'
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
    env.doc.dispatchDocumentEvent('click', makeRevealButtonClick(false));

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

  // 3d. Automatic game_start emission inside trackEvent for guess, hint, skip, give_up, extra_life
  const triggerCases = [
    ['guess', (ui) => ui.trackGuess({ guess: 'Kylian Mbappe', isCorrect: true })],
    ['hint', (ui) => ui.trackHint({ step: 1 })],
    ['skip', (ui) => ui.trackSkip({ step: 2 })],
    ['give_up', (ui) => ui.trackGiveUp({ score: 1, maxScore: 5 })],
    ['extra_life', (ui) => ui.trackExtraLife({ lives: 4 })],
  ];

  for (const [eventName, triggerFn] of triggerCases) {
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/games/passport_fc.html',
      consent: null,
    });

    // Before consent: nothing emitted, flag not latched
    triggerFn(env.FootyUI);
    assert.strictEqual(env.fetchCalls.length, 0, `${eventName} before consent must emit 0 events`);

    // Grant consent mid-page, then trigger gameplay event
    env.FootyUI.FootyConsent.setConsent('granted');
    env.fetchCalls.length = 0;
    env.gtagCalls.length = 0;

    triggerFn(env.FootyUI);
    const webhookNames = env.fetchCalls.map((c) => c.body && c.body.eventName);
    const gtagNames = env.gtagCalls.filter((c) => c[0] === 'event').map((c) => c[1]);

    assert.deepStrictEqual(
      webhookNames,
      ['game_start', eventName],
      `Webhook must emit ['game_start', '${eventName}'] in order`
    );
    assert.deepStrictEqual(
      gtagNames,
      ['game_start', eventName],
      `GA4 gtag must emit ['game_start', '${eventName}'] in order`
    );
    assert.strictEqual(
      (env.docListeners.click || []).length,
      0,
      'Auto game_start must detach click listener'
    );
    assert.strictEqual(
      (env.docListeners.keydown || []).length,
      0,
      'Auto game_start must detach keydown listener'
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
      '\nthis.buildEventsRow = buildEventsRow;\nthis.ensureEventsHeaders = ensureEventsHeaders;\nthis.sanitizeRow = sanitizeRow;\nthis.SHEET_HEADERS_CACHE_KEY_EVENTS = SHEET_HEADERS_CACHE_KEY_EVENTS;',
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
  const expectedNew10Headers = [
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
  ];
  const expectedAll31Headers = [...expectedLegacy21Headers, ...expectedNew10Headers];

  assert.strictEqual(
    gasContext.SHEET_HEADERS_CACHE_KEY_EVENTS,
    'sheet_headers_v2_events',
    'SHEET_HEADERS_CACHE_KEY_EVENTS must be bumped to sheet_headers_v2_events'
  );

  // 4a. Empty sheet -> creates all 31 headers in order and caches under sheet_headers_v2_events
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
    expectedAll31Headers,
    'ensureEventsHeaders on empty sheet must create all 31 headers in exact order'
  );
  assert.deepStrictEqual(
    JSON.parse(cacheStore.get('sheet_headers_v2_events')),
    expectedAll31Headers,
    'ensureEventsHeaders must cache all 31 headers under sheet_headers_v2_events'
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

  // 4d. Legacy 21-column sheet with warm sheet_headers_v1_events cache -> bypasses v1 cache and appends 10 columns in place
  cacheStore.clear();
  cacheStore.set('sheet_headers_v1_events', JSON.stringify(expectedLegacy21Headers));
  {
    const sheetHeaders = expectedLegacy21Headers.slice();
    const addedCols = [];
    const mock21ColSheet = {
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
    const migrated = gasContext.ensureEventsHeaders(mock21ColSheet);
    assert.deepStrictEqual(
      Array.from(migrated.slice(0, 21)),
      expectedLegacy21Headers,
      'Legacy columns 1..21 must remain completely untouched'
    );
    assert.deepStrictEqual(
      addedCols,
      expectedNew10Headers,
      'Legacy 21-column sheet must append exactly the 10 new columns in positions 22..31'
    );
    assert.deepStrictEqual(Array.from(migrated), expectedAll31Headers);
    assert.deepStrictEqual(
      JSON.parse(cacheStore.get('sheet_headers_v2_events')),
      expectedAll31Headers,
      'Migrated 31 headers must be cached under sheet_headers_v2_events'
    );
  }

  // 4e. Stale 21-column entry under sheet_headers_v2_events -> rejected by expectedCols check and migrated
  cacheStore.clear();
  cacheStore.set('sheet_headers_v2_events', JSON.stringify(expectedLegacy21Headers));
  {
    const sheetHeaders = expectedLegacy21Headers.slice();
    const addedCols = [];
    const mockStaleV2Sheet = {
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
    const migrated = gasContext.ensureEventsHeaders(mockStaleV2Sheet);
    assert.deepStrictEqual(
      addedCols,
      expectedNew10Headers,
      'Stale v2 cache missing expected columns must not short-circuit migration'
    );
    assert.deepStrictEqual(Array.from(migrated), expectedAll31Headers);
  }

  // 4f. Disjoint header predicate guard: sheet with Target Status but without Target still appends Target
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
    assert.ok(migratedHeaders.includes('Locale'), 'Legacy sheet migration must add Locale');
    assert.ok(
      migratedHeaders.includes('Is Back In Time'),
      'Legacy sheet migration must add Is Back In Time'
    );
    assert.ok(
      addedCols.includes('Target'),
      'Target Status must not prevent Target from being appended'
    );
    assert.ok(
      !addedCols.includes('Target Status'),
      'Existing Target Status must not be duplicated'
    );
  }

  console.log(
    '  ✓ Test 4 Passed: google-apps-script.js buildEventsRow and ensureEventsHeaders map all 31 schema fields, migrate legacy sheets, and guard against collisions'
  );
}

console.log('\n🎉 ALL ANALYTICS RUNTIME CONTRACT TESTS PASSED!\n');
