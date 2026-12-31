/**
 * Unit tests for Traffic Source collection & Events Sheet mapping.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function createMockElement(id = 'elem', tagName = 'div') {
  const classes = new Set();
  const children = [];
  return {
    id,
    tagName,
    style: {},
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    innerHTML: '',
    textContent: '',
    appendChild: (child) => children.push(child),
    querySelector: (sel) => createMockElement(sel),
    querySelectorAll: () => [],
    getAttribute: () => null,
    setAttribute: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    remove: () => {},
  };
}

// Mock browser environment
function createMockWindow(url = 'https://playmaker.best/games/top_transfers.html', referrer = '') {
  const sessionStorageStore = {};
  const localStorageStore = {};

  const parsedUrl = new URL(url);

  const mockDoc = {
    referrer: referrer,
    getElementById: (id) => createMockElement(id),
    querySelector: (sel) => createMockElement(sel),
    querySelectorAll: () => [],
    addEventListener: () => {},
    readyState: 'complete',
    createElement: (tag) => createMockElement(tag, tag),
    body: createMockElement('body', 'body'),
  };

  const mockWin = {
    location: {
      href: url,
      hostname: parsedUrl.hostname,
      pathname: parsedUrl.pathname,
      search: parsedUrl.search,
    },
    document: mockDoc,
    sessionStorage: {
      getItem: (k) => sessionStorageStore[k] || null,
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
    localStorage: {
      getItem: (k) => localStorageStore[k] || null,
      setItem: (k, v) => {
        localStorageStore[k] = String(v);
      },
      removeItem: (k) => {
        delete localStorageStore[k];
      },
    },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
    navigator: {
      clipboard: { writeText: () => Promise.resolve() },
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    URL: URL,
    URLSearchParams: URLSearchParams,
    console: console,
    Date: Date,
    Math: Math,
    JSON: JSON,
    crypto: {
      randomUUID: () => '11111111-2222-3333-4444-555555555555',
    },
  };

  mockDoc.defaultView = mockWin;
  mockWin.window = mockWin;
  mockWin.global = mockWin;

  return { mockWin, sessionStorageStore };
}

// Load and evaluate footy-ui.js in a mocked context
function loadFootyUI(mockWin) {
  const code = fs.readFileSync(path.join(__dirname, '../games/footy-ui.js'), 'utf8');
  const context = vm.createContext(mockWin);
  vm.runInContext(code, context);
  return mockWin.FootyUI;
}

console.log('▶ Running Traffic Source Tracking & Analytics Tests...');

// Test 1: Query param utm_source (e.g. utm_source=instagram)
{
  const { mockWin } = createMockWindow(
    'https://playmaker.best/games/top_transfers.html?utm_source=instagram'
  );
  const FootyUI = loadFootyUI(mockWin);
  assert.strictEqual(FootyUI.getUrlSource(), 'instagram', 'Should extract utm_source=instagram');
  console.log('  ✓ Extracts utm_source=instagram from query params');
}

// Test 2: Query param ref (e.g. ref=tiktok)
{
  const { mockWin } = createMockWindow(
    'https://playmaker.best/games/top_transfers.html?ref=tiktok'
  );
  const FootyUI = loadFootyUI(mockWin);
  assert.strictEqual(FootyUI.getUrlSource(), 'tiktok', 'Should extract ref=tiktok');
  console.log('  ✓ Extracts ref=tiktok from query params');
}

// Test 3: Query param source (e.g. source=youtube)
{
  const { mockWin } = createMockWindow(
    'https://playmaker.best/games/top_transfers.html?source=youtube'
  );
  const FootyUI = loadFootyUI(mockWin);
  assert.strictEqual(FootyUI.getUrlSource(), 'youtube', 'Should extract source=youtube');
  console.log('  ✓ Extracts source=youtube from query params');
}

// Test 4: Referrer from Google (e.g. https://www.google.com/)
{
  const { mockWin } = createMockWindow(
    'https://playmaker.best/games/top_transfers.html',
    'https://www.google.com/search?q=playmaker+football'
  );
  const FootyUI = loadFootyUI(mockWin);
  assert.strictEqual(FootyUI.getUrlSource(), 'google', 'Should detect google from referrer');
  console.log('  ✓ Detects google from document.referrer');
}

// Test 5: Referrer from Google International (e.g. https://www.google.co.uk/)
{
  const { mockWin } = createMockWindow(
    'https://playmaker.best/games/top_transfers.html',
    'https://www.google.co.uk/'
  );
  const FootyUI = loadFootyUI(mockWin);
  assert.strictEqual(
    FootyUI.getUrlSource(),
    'google',
    'Should detect google from google.co.uk referrer'
  );
  console.log('  ✓ Detects google from google.co.uk referrer');
}

// Test 6: Referrer from TikTok (e.g. https://www.tiktok.com/)
{
  const { mockWin } = createMockWindow(
    'https://playmaker.best/games/top_transfers.html',
    'https://www.tiktok.com/@playmaker.best'
  );
  const FootyUI = loadFootyUI(mockWin);
  assert.strictEqual(FootyUI.getUrlSource(), 'tiktok', 'Should detect tiktok from referrer');
  console.log('  ✓ Detects tiktok from document.referrer');
}

// Test 7: Referrer from YouTube (e.g. https://www.youtube.com/)
{
  const { mockWin } = createMockWindow(
    'https://playmaker.best/games/top_transfers.html',
    'https://www.youtube.com/@best.playmaker'
  );
  const FootyUI = loadFootyUI(mockWin);
  assert.strictEqual(FootyUI.getUrlSource(), 'youtube', 'Should detect youtube from referrer');
  console.log('  ✓ Detects youtube from document.referrer');
}

// Test 8: Referrer from Instagram (e.g. https://l.instagram.com/)
{
  const { mockWin } = createMockWindow(
    'https://playmaker.best/games/top_transfers.html',
    'https://l.instagram.com/'
  );
  const FootyUI = loadFootyUI(mockWin);
  assert.strictEqual(FootyUI.getUrlSource(), 'instagram', 'Should detect instagram from referrer');
  console.log('  ✓ Detects instagram from document.referrer');
}

// Test 9: Ad click IDs (e.g. gclid, ttclid)
{
  const { mockWin: winGoogleAds } = createMockWindow(
    'https://playmaker.best/games/top_transfers.html?gclid=xyz123'
  );
  const FootyUI1 = loadFootyUI(winGoogleAds);
  assert.strictEqual(FootyUI1.getUrlSource(), 'google_ads', 'Should detect google_ads from gclid');

  const { mockWin: winTiktokAds } = createMockWindow(
    'https://playmaker.best/games/top_transfers.html?ttclid=abc456'
  );
  const FootyUI2 = loadFootyUI(winTiktokAds);
  assert.strictEqual(FootyUI2.getUrlSource(), 'tiktok', 'Should detect tiktok from ttclid');
  console.log('  ✓ Detects ad platform click IDs (gclid, ttclid)');
}

// Test 10: Session persistence across pages
{
  const { mockWin } = createMockWindow(
    'https://playmaker.best/games/top_transfers.html?utm_source=tiktok'
  );
  const FootyUI = loadFootyUI(mockWin);
  assert.strictEqual(FootyUI.getUrlSource(), 'tiktok');

  // Simulate navigating to another page without URL parameters or referrer
  mockWin.location.href = 'https://playmaker.best/games/passport_fc.html';
  mockWin.location.search = '';
  mockWin.document.referrer = 'https://playmaker.best/games/top_transfers.html';
  assert.strictEqual(
    FootyUI.getUrlSource(),
    'tiktok',
    'Session storage should persist traffic source across navigation'
  );
  console.log('  ✓ Persists traffic source across page navigation via sessionStorage');
}

// Test 11: Google Apps Script buildEventsRow mapping
{
  const gasCode = fs.readFileSync(path.join(__dirname, '../google-apps-script.js'), 'utf8');
  const gasContext = vm.createContext({
    console: console,
    Date: Date,
  });
  vm.runInContext(
    gasCode +
      '\nthis.buildEventsRow = buildEventsRow;\nthis.ensureEventsHeaders = ensureEventsHeaders;',
    gasContext
  );

  const headers = [
    'Timestamp',
    'Event Name',
    'Game ID',
    'Puzzle Number',
    'Puzzle ID',
    'Score',
    'Max Score',
    'Lives Left',
    'Won',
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

  const payload = {
    eventName: 'guess',
    gameId: 'top_transfers',
    puzzleNum: 234,
    puzzleId: 'tt_234',
    score: 3,
    maxScore: 10,
    lives: 2,
    won: false,
    isCorrect: true,
    guess: 'Erling Haaland',
    step: 1,
    target: 'Manchester City',
    extraDetails: 'source: tiktok',
    url: 'https://playmaker.best/games/top_transfers.html',
    visitorId: 'v_123',
    sessionId: 's_456',
    urlSource: 'tiktok',
    source: 'tiktok',
  };

  const row = gasContext.buildEventsRow(headers, payload, '2026-09-23T18:00:00.000Z');
  const urlSourceIndex = headers.indexOf('URL Source');
  assert.strictEqual(
    row[urlSourceIndex],
    'tiktok',
    'GAS buildEventsRow should populate URL Source column with tiktok'
  );

  // Also test alternate column name: "Traffic Source" or "Source"
  const altHeaders = ['Timestamp', 'Event Name', 'Traffic Source'];
  const altRow = gasContext.buildEventsRow(altHeaders, payload, '2026-09-23T18:00:00.000Z');
  assert.strictEqual(
    altRow[2],
    'tiktok',
    'GAS buildEventsRow should populate Traffic Source column'
  );

  console.log(
    '  ✓ GAS buildEventsRow correctly maps traffic source to URL Source / Traffic Source column'
  );
}

// Helper for richer DOM + consent + analytics capture
function createAnalyticsTestEnv(opts = {}) {
  const url = opts.url || 'https://playmaker.best/games/linem_up.html';
  const parsedUrl = new URL(url);
  const localStorageStore = Object.assign({}, opts.localStorage || {});
  if (opts.consent) {
    localStorageStore.playmaker_cookie_consent = opts.consent;
  }
  const sessionStorageStore = {};
  const fetchCalls = [];
  const gtagCalls = [];
  const elementsById = new Map();

  function makeEl(id = '', tagName = 'div') {
    const attrs = {};
    const classes = new Set();
    const listeners = {};
    const children = [];
    const el = {
      id,
      tagName: String(tagName || 'div').toUpperCase(),
      nodeType: 1,
      style: { setProperty: () => {} },
      className: '',
      innerHTML: '',
      textContent: '',
      href: '',
      children,
      firstElementChild: null,
      parentElement: null,
      parentNode: null,
      classList: {
        add: (...cls) => cls.forEach((c) => classes.add(c)),
        remove: (...cls) => cls.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
      },
      setAttribute: (k, v) => {
        attrs[k] = String(v);
      },
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      hasAttribute: (k) => k in attrs,
      removeAttribute: (k) => {
        delete attrs[k];
      },
      appendChild: (child) => {
        child.parentElement = el;
        child.parentNode = el;
        children.push(child);
        if (!el.firstElementChild) el.firstElementChild = child;
        return child;
      },
      insertBefore: (newNode, refNode) => {
        newNode.parentElement = el;
        newNode.parentNode = el;
        children.push(newNode);
        return newNode;
      },
      addEventListener: (ev, fn) => {
        if (!listeners[ev]) listeners[ev] = [];
        listeners[ev].push(fn);
      },
      removeEventListener: () => {},
      dispatchEvent: (ev, eventObj = {}) => {
        const payload = Object.assign({ type: ev, target: el, preventDefault: () => {} }, eventObj);
        (listeners[ev] || []).forEach((fn) => fn(payload));
      },
      closest: (selector) => {
        let cur = el;
        while (cur) {
          if (
            selector === 'a[data-game-id]' &&
            cur.tagName === 'A' &&
            cur.getAttribute('data-game-id')
          ) {
            return cur;
          }
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector: () => null,
      querySelectorAll: () => [],
      focus: () => {},
      remove: () => {},
    };
    if (id) elementsById.set(id, el);
    return el;
  }

  const body = makeEl('body', 'body');
  const mockDoc = {
    nodeType: 9,
    referrer: '',
    documentElement: { lang: opts.lang || 'en', style: { setProperty: () => {} } },
    body,
    readyState: 'loading',
    getElementById: (id) => elementsById.get(id) || null,
    querySelector: (sel) =>
      sel && sel.startsWith('#') ? elementsById.get(sel.slice(1)) || null : null,
    querySelectorAll: () => [],
    createElement: (tag) => makeEl('', tag),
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
      hash: '',
    },
    document: mockDoc,
    localStorage: {
      get length() {
        return Object.keys(localStorageStore).length;
      },
      key: (i) => Object.keys(localStorageStore)[i] || null,
      getItem: (k) => (k in localStorageStore ? localStorageStore[k] : null),
      setItem: (k, v) => {
        localStorageStore[k] = String(v);
      },
      removeItem: (k) => {
        delete localStorageStore[k];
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
    },
    gtag: (...args) => {
      gtagCalls.push(args);
    },
    fetch: (u, init) => {
      let bodyObj = null;
      if (init && typeof init.body === 'string') {
        try {
          bodyObj = JSON.parse(init.body);
        } catch (_) {}
      }
      if (bodyObj && bodyObj.type === 'analytics_batch' && Array.isArray(bodyObj.events)) {
        for (const ev of bodyObj.events) {
          fetchCalls.push({ url: u, init, body: ev });
        }
      } else {
        fetchCalls.push({ url: u, init, body: bodyObj });
      }
      if (typeof u === 'string' && u.includes('games.json')) {
        return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve([]) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    },
    navigator: {
      clipboard: { writeText: () => Promise.resolve() },
      userAgent: 'Mozilla/5.0',
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    URL,
    URLSearchParams,
    console,
    Date,
    Math,
    JSON,
    Promise,
    crypto: { randomUUID: () => '11111111-2222-3333-4444-555555555555' },
  };

  mockDoc.defaultView = mockWin;
  mockWin.window = mockWin;
  mockWin.global = mockWin;

  const uiCode = fs.readFileSync(path.join(__dirname, '../games/footy-ui.js'), 'utf8');
  const context = vm.createContext(mockWin);
  vm.runInContext(uiCode, context);

  if (opts.loadLobby) {
    const lobbyCode = fs.readFileSync(path.join(__dirname, '../games/footy-lobby.js'), 'utf8');
    vm.runInContext(lobbyCode, context);
  }

  return {
    mockWin,
    mockDoc,
    makeEl,
    fetchCalls,
    gtagCalls,
    FootyUI: mockWin.FootyUI,
    FootyLobby: mockWin.FootyLobby,
  };
}

// Test 12: buildShareUrl emits utm_source, utm_medium=social_share, utm_campaign=<gameId> and strips prior UTMs without PII
{
  const env = createAnalyticsTestEnv({ url: 'https://playmaker.best/games/linem_up.html' });
  const shared = env.FootyUI.buildShareUrl(
    'https://playmaker.best/games/linem_up.html?utm_source=tiktok&utm_medium=video&utm_campaign=old_campaign&utm_content=hero&utm_term=daily_quiz&ref=xyz',
    'whatsapp',
    'linem_up'
  );
  const parsed = new URL(shared);
  assert.strictEqual(parsed.searchParams.get('utm_source'), 'whatsapp');
  assert.strictEqual(parsed.searchParams.get('utm_medium'), 'social_share');
  assert.strictEqual(parsed.searchParams.get('utm_campaign'), 'linem_up');
  assert.strictEqual(
    parsed.searchParams.get('utm_content'),
    null,
    'Prior utm_content param must be stripped'
  );
  assert.strictEqual(
    parsed.searchParams.get('utm_term'),
    null,
    'Prior utm_term param must be stripped'
  );
  assert.strictEqual(parsed.searchParams.get('ref'), null, 'Prior ref param must be stripped');
  assert.deepStrictEqual(
    Array.from(parsed.searchParams.keys()).sort(),
    ['utm_campaign', 'utm_medium', 'utm_source'],
    'Share URL must not include personal identifiers, leaked utm_content/utm_term, or score params'
  );

  // Also infers gameId from archive URL when gameId arg is omitted
  const archiveShared = env.FootyUI.buildShareUrl(
    'https://playmaker.best/es/games/top_transfers_d3.html',
    'share'
  );
  const parsedArchive = new URL(archiveShared);
  assert.strictEqual(parsedArchive.searchParams.get('utm_source'), 'share');
  assert.strictEqual(parsedArchive.searchParams.get('utm_medium'), 'social_share');
  assert.strictEqual(parsedArchive.searchParams.get('utm_campaign'), 'top_transfers');
  console.log(
    '  ✓ buildShareUrl sets utm_source, utm_medium=social_share, utm_campaign=<gameId> and strips prior UTMs (including utm_content & utm_term)'
  );
}

// Test 13: FootyModal.show includes streak and is_returning_player on game_end, and emits archive_replay_click on Back-in-Time links
{
  const today = new Date().toISOString().slice(0, 10);
  // 13a. First-time player (played === 1) -> is_returning_player: false
  const firstEnv = createAnalyticsTestEnv({
    url: 'https://playmaker.best/games/linem_up.html',
    consent: 'granted',
    localStorage: {
      footy_v2_linem_up: JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: today,
        lastPuzzleNum: 19,
        history: {},
      }),
    },
  });
  const modalEl1 = firstEnv.makeEl('result-modal', 'div');
  const modalCard1 = firstEnv.makeEl('modal-card-1', 'div');
  modalEl1.appendChild(modalCard1);
  const bitContainer1 = firstEnv.makeEl('back-in-time-container', 'div');
  modalCard1.appendChild(bitContainer1);
  const modal1 = new firstEnv.FootyUI.FootyModal({
    modalId: 'result-modal',
    backInTimeContainerId: 'back-in-time-container',
  });
  const bitLinks1 = firstEnv.FootyUI.buildBackInTimeLinks('linem_up', 3, null, 19);
  assert.strictEqual(bitLinks1[0].gameId, 'linem_up');
  assert.strictEqual(bitLinks1[0].daysAgo, 1);

  modal1.show({
    gameId: 'linem_up',
    won: true,
    outcome: 'win',
    score: 6,
    maxScore: 6,
    streak: 1,
    backInTimeLinks: bitLinks1,
  });

  const gameEndWebhook1 = firstEnv.fetchCalls.find(
    (c) => c.body && c.body.eventName === 'game_end'
  );
  assert.ok(gameEndWebhook1, 'game_end webhook should fire when consent is granted');
  assert.strictEqual(gameEndWebhook1.body.streak, 1, 'game_end webhook should include streak=1');
  assert.strictEqual(
    gameEndWebhook1.body.is_returning_player,
    false,
    'played=1 should set is_returning_player=false'
  );

  const gameEndGtag1 = firstEnv.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'game_end');
  assert.ok(gameEndGtag1, 'game_end gtag should fire when consent is granted');
  assert.strictEqual(gameEndGtag1[2].streak, 1);
  assert.strictEqual(gameEndGtag1[2].is_returning_player, false);

  // Click the second Back-in-Time link (2 days ago) -> archive_replay_click
  assert.strictEqual(bitContainer1.children.length, 3, 'Should render 3 archive links');
  bitContainer1.children[1].dispatchEvent('click');

  const archiveWebhook = firstEnv.fetchCalls.find(
    (c) => c.body && c.body.eventName === 'archive_replay_click'
  );
  assert.ok(archiveWebhook, 'Clicking Back-in-Time link must emit archive_replay_click');
  assert.strictEqual(archiveWebhook.body.gameId, 'linem_up');
  assert.strictEqual(archiveWebhook.body.days_ago, 2);
  assert.ok(
    String(archiveWebhook.body.extraDetails).includes('surface: end_modal'),
    'End-game modal Back-in-Time click must include surface: end_modal'
  );

  const archiveGtag = firstEnv.gtagCalls.find(
    (c) => c[0] === 'event' && c[1] === 'archive_replay_click'
  );
  assert.ok(archiveGtag, 'archive_replay_click must bridge to gtag');
  assert.strictEqual(archiveGtag[2].game_id, 'linem_up');
  assert.strictEqual(archiveGtag[2].days_ago, 2);
  assert.ok(
    String(archiveGtag[2].extra_details).includes('surface: end_modal'),
    'End-game modal Back-in-Time gtag call must include surface: end_modal'
  );

  // 13b. Returning player (played === 4) -> is_returning_player: true
  const returningEnv = createAnalyticsTestEnv({
    url: 'https://playmaker.best/games/linem_up.html',
    consent: 'granted',
    localStorage: {
      footy_v2_linem_up: JSON.stringify({
        played: 4,
        won: 3,
        streak: 3,
        bestStreak: 3,
        lastPlayedDate: today,
        lastPuzzleNum: 19,
        history: {},
      }),
    },
  });
  const modalEl2 = returningEnv.makeEl('result-modal', 'div');
  modalEl2.appendChild(returningEnv.makeEl('modal-card-2', 'div'));
  const modal2 = new returningEnv.FootyUI.FootyModal({ modalId: 'result-modal' });
  modal2.show({
    gameId: 'linem_up',
    won: true,
    outcome: 'win',
    score: 6,
    maxScore: 6,
    streak: 3,
  });
  const gameEndWebhook2 = returningEnv.fetchCalls.find(
    (c) => c.body && c.body.eventName === 'game_end'
  );
  assert.strictEqual(gameEndWebhook2.body.streak, 3, 'game_end should include opts.streak=3');
  assert.strictEqual(
    gameEndWebhook2.body.is_returning_player,
    true,
    'played > 1 should set is_returning_player=true'
  );

  // 13c. Denied consent blocks both game_end and archive_replay_click
  const deniedEnv = createAnalyticsTestEnv({
    url: 'https://playmaker.best/games/linem_up.html',
    consent: 'denied',
  });
  const deniedModalEl = deniedEnv.makeEl('result-modal', 'div');
  const deniedCard = deniedEnv.makeEl('modal-card-denied', 'div');
  deniedModalEl.appendChild(deniedCard);
  const deniedBit = deniedEnv.makeEl('back-in-time-container', 'div');
  deniedCard.appendChild(deniedBit);
  const deniedModal = new deniedEnv.FootyUI.FootyModal({
    modalId: 'result-modal',
    backInTimeContainerId: 'back-in-time-container',
  });
  deniedModal.show({
    gameId: 'linem_up',
    won: true,
    score: 6,
    maxScore: 6,
    streak: 2,
    backInTimeLinks: deniedEnv.FootyUI.buildBackInTimeLinks('linem_up', 2, null, 19),
  });
  deniedBit.children[0].dispatchEvent('click');
  const deniedEventWebhooks = deniedEnv.fetchCalls.filter((c) => c.body && c.body.type === 'event');
  assert.strictEqual(
    deniedEventWebhooks.length,
    0,
    'Denied consent must block game_end and archive_replay_click webhooks'
  );
  assert.strictEqual(
    deniedEnv.gtagCalls.length,
    0,
    'Denied consent must block game_end and archive_replay_click gtag calls'
  );
  console.log(
    '  ✓ FootyModal.show tracks streak + is_returning_player on game_end and archive_replay_click on Back-in-Time links'
  );
}

// Test 14: FootyLobby delegated click listener emits lobby_game_click with to_game, card_status, and locale (consent-gated)
async function runLobbyTrackingTests() {
  // 14a. Consented Spanish lobby click
  const esLobby = createAnalyticsTestEnv({
    url: 'https://playmaker.best/es/',
    lang: 'es',
    consent: 'granted',
    loadLobby: true,
  });
  const grid = esLobby.makeEl('games-grid', 'div');
  await esLobby.FootyLobby.loadGames({ lang: 'es', gamesJsonUrl: '../games.json' });
  assert.ok(grid.children.length > 0, 'Lobby should render game cards');

  const linemUpCard = grid.children.find((c) => c.getAttribute('data-game-id') === 'linem_up');
  assert.ok(linemUpCard, 'Lobby must render linem_up card with data-game-id');
  assert.strictEqual(linemUpCard.getAttribute('data-card-status'), 'unplayed');

  // Simulate click bubbling from child element inside card
  const childSpan = esLobby.makeEl('', 'span');
  linemUpCard.appendChild(childSpan);
  grid.dispatchEvent('click', { target: childSpan });

  const lobbyWebhook = esLobby.fetchCalls.find(
    (c) => c.body && c.body.eventName === 'lobby_game_click'
  );
  assert.ok(lobbyWebhook, 'Clicking lobby card must emit lobby_game_click');
  assert.strictEqual(lobbyWebhook.body.to_game, 'linem_up');
  assert.strictEqual(lobbyWebhook.body.card_status, 'unplayed');
  assert.strictEqual(lobbyWebhook.body.locale, 'es');

  const lobbyGtag = esLobby.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'lobby_game_click');
  assert.ok(lobbyGtag, 'lobby_game_click must bridge to gtag');
  assert.strictEqual(lobbyGtag[2].to_game, 'linem_up');
  assert.strictEqual(lobbyGtag[2].card_status, 'unplayed');
  assert.strictEqual(lobbyGtag[2].locale, 'es');

  // 14b. Denied consent blocks lobby_game_click
  const deniedLobby = createAnalyticsTestEnv({
    url: 'https://playmaker.best/',
    lang: 'en',
    consent: 'denied',
    loadLobby: true,
  });
  const deniedGrid = deniedLobby.makeEl('games-grid', 'div');
  await deniedLobby.FootyLobby.loadGames({ lang: 'en', gamesJsonUrl: 'games.json' });
  deniedLobby.fetchCalls.length = 0; // clear games.json fetch
  const firstCard = deniedGrid.children.find((c) => c.getAttribute('data-game-id'));
  deniedGrid.dispatchEvent('click', { target: firstCard });
  assert.strictEqual(
    deniedLobby.fetchCalls.length,
    0,
    'Denied consent must block lobby_game_click webhook'
  );
  assert.strictEqual(
    deniedLobby.gtagCalls.length,
    0,
    'Denied consent must block lobby_game_click gtag'
  );

  console.log(
    '  ✓ FootyLobby delegated click listener emits consent-gated lobby_game_click (to_game, card_status, locale)'
  );
}

// Test 15: Multi-page UTM preservation (utm_source, utm_medium, utm_campaign, utm_content, utm_term) into webhook & GA4
{
  const landingEnv = createAnalyticsTestEnv({
    url: 'https://playmaker.best/?utm_source=tiktok&utm_medium=social_share&utm_campaign=top_transfers&utm_content=Hero&utm_term=Daily_Quiz',
    consent: 'granted',
  });
  assert.strictEqual(landingEnv.FootyUI.getUrlSource(), 'tiktok');
  assert.strictEqual(landingEnv.mockWin.sessionStorage.getItem('fa_utm_medium'), 'social_share');
  assert.strictEqual(landingEnv.mockWin.sessionStorage.getItem('fa_utm_campaign'), 'top_transfers');
  assert.strictEqual(landingEnv.mockWin.sessionStorage.getItem('fa_utm_content'), 'hero');
  assert.strictEqual(landingEnv.mockWin.sessionStorage.getItem('fa_utm_term'), 'daily_quiz');

  landingEnv.FootyUI.trackEvent('guess', { guess: 'Messi', isCorrect: true });
  landingEnv.FootyUI.flushAnalyticsBatch();

  const guessWebhook = landingEnv.fetchCalls.find((c) => c.body && c.body.eventName === 'guess');
  assert.ok(guessWebhook, 'guess webhook should fire');
  assert.strictEqual(guessWebhook.body.urlSource, 'tiktok');
  assert.strictEqual(guessWebhook.body.utmMedium, 'social_share');
  assert.strictEqual(guessWebhook.body.utmCampaign, 'top_transfers');
  assert.strictEqual(guessWebhook.body.utmContent, 'hero');
  assert.strictEqual(guessWebhook.body.utmTerm, 'daily_quiz');

  const guessGtag = landingEnv.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'guess');
  assert.ok(guessGtag, 'guess gtag should fire');
  assert.strictEqual(guessGtag[2].traffic_source, 'tiktok');
  assert.strictEqual(guessGtag[2].utm_medium, 'social_share');
  assert.strictEqual(guessGtag[2].utm_campaign, 'top_transfers');
  assert.strictEqual(guessGtag[2].utm_content, 'hero');
  assert.strictEqual(guessGtag[2].utm_term, 'daily_quiz');

  console.log(
    '  ✓ Extracts and forwards utm_source, utm_medium, utm_campaign, utm_content, and utm_term to webhook and GA4'
  );
}

// Test 16: share() and shareWhatsApp() preserve acquisition trafficSource/urlSource and record shareChannel + method
async function runShareAttributionTests() {
  const shareEnv = createAnalyticsTestEnv({
    url: 'https://playmaker.best/games/top_transfers.html?utm_source=tiktok&utm_medium=social_share&utm_campaign=top_transfers',
    consent: 'granted',
  });
  shareEnv.mockWin.open = () => ({ closed: false, opener: shareEnv.mockWin });
  shareEnv.fetchCalls.length = 0;
  shareEnv.gtagCalls.length = 0;

  shareEnv.FootyUI.share({
    gameId: 'top_transfers',
    puzzleNum: 100,
    won: true,
    score: 5,
    maxScore: 5,
  });
  await new Promise((resolve) => setImmediate(resolve));
  shareEnv.FootyUI.flushAnalyticsBatch();

  const clipWebhook = shareEnv.fetchCalls.find((c) => c.body && c.body.eventName === 'share');
  assert.ok(clipWebhook, 'share() must emit share webhook event');
  assert.strictEqual(clipWebhook.body.trafficSource, 'tiktok');
  assert.strictEqual(clipWebhook.body.urlSource, 'tiktok');
  assert.strictEqual(clipWebhook.body.shareChannel, 'share');
  assert.strictEqual(clipWebhook.body.method, 'clipboard');
  assert.strictEqual(clipWebhook.body.utmMedium, 'social_share');
  assert.strictEqual(clipWebhook.body.utmCampaign, 'top_transfers');

  const clipGtag = shareEnv.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'share');
  assert.ok(clipGtag, 'share() must emit share gtag event');
  assert.strictEqual(clipGtag[2].traffic_source, 'tiktok');
  assert.strictEqual(clipGtag[2].share_channel, 'share');
  assert.strictEqual(clipGtag[2].method, 'clipboard');

  shareEnv.fetchCalls.length = 0;
  shareEnv.gtagCalls.length = 0;

  shareEnv.FootyUI.shareWhatsApp({
    gameId: 'top_transfers',
    puzzleNum: 100,
    won: true,
    score: 5,
    maxScore: 5,
  });
  shareEnv.FootyUI.flushAnalyticsBatch();

  const waWebhook = shareEnv.fetchCalls.find((c) => c.body && c.body.eventName === 'share');
  assert.ok(waWebhook, 'shareWhatsApp() must emit share webhook event');
  assert.strictEqual(waWebhook.body.trafficSource, 'tiktok');
  assert.strictEqual(waWebhook.body.urlSource, 'tiktok');
  assert.strictEqual(waWebhook.body.shareChannel, 'whatsapp');
  assert.strictEqual(waWebhook.body.method, 'whatsapp');

  const waGtag = shareEnv.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'share');
  assert.ok(waGtag, 'shareWhatsApp() must emit share gtag event');
  assert.strictEqual(waGtag[2].traffic_source, 'tiktok');
  assert.strictEqual(waGtag[2].share_channel, 'whatsapp');
  assert.strictEqual(waGtag[2].method, 'whatsapp');

  // trackEvent() must not allow params.urlSource to clobber session acquisition source
  shareEnv.fetchCalls.length = 0;
  shareEnv.FootyUI.trackEvent('share', { urlSource: 'clobber_attempt', shareChannel: 'copy' });
  shareEnv.FootyUI.flushAnalyticsBatch();
  assert.strictEqual(shareEnv.fetchCalls[0].body.urlSource, 'tiktok');
  assert.strictEqual(shareEnv.fetchCalls[0].body.trafficSource, 'tiktok');
  assert.strictEqual(shareEnv.fetchCalls[0].body.shareChannel, 'copy');

  console.log(
    '  ✓ share() and shareWhatsApp() preserve acquisition trafficSource while recording shareChannel and method'
  );
}

// Test 17: GAS buildEventsRow filters internal playmaker.best referrers and maps UTM Medium & UTM Campaign columns
{
  const gasCode = fs.readFileSync(path.join(__dirname, '../google-apps-script.js'), 'utf8');
  const gasContext = vm.createContext({
    console: console,
    Date: Date,
  });
  vm.runInContext(
    gasCode +
      '\nthis.buildEventsRow = buildEventsRow;\nthis.ensureEventsHeaders = ensureEventsHeaders;',
    gasContext
  );

  // Verify ensureEventsHeaders appends UTM Medium and UTM Campaign at the end of default headers
  const appended = [];
  const mockEmptySheet = {
    getLastColumn: () => 0,
    appendRow: (r) => appended.push(r),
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
  assert.strictEqual(headers[20], 'URL Source');
  assert.strictEqual(headers[30], 'Is Returning Player');
  assert.strictEqual(headers[31], 'UTM Medium');
  assert.strictEqual(headers[32], 'UTM Campaign');
  assert.deepStrictEqual(Array.from(headers.slice(33)), [
    'Share Method',
    'Share Channel',
    'Share Surface',
    'Share URL',
    'Source Locale',
    'Target Locale',
    'Challenge Result',
    'League ID',
    'Is Auto Open',
    'Duration Ms',
    'Setting',
    'Value',
    'UTM Content',
    'UTM Term',
    'Rarity Score',
    'Rarity Tier',
    'Rarest Pick',
    'Display Mode',
    'League Pack',
    'Lives Per Player',
    'Winner',
    'P1 Score',
    'P2 Score',
    'Reason',
    'Round Number',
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
  ]);

  // Verify ?c= query challenge link attributes to challenge_link / social_share
  {
    const { mockWin } = createMockWindow(
      'https://playmaker.best/games/top_transfers.html?c=eyJ2IjoxLCJzIjo4LCJtIjoxMCwibCI6MiwibyI6InAiLCJuIjoiQ2FybG9zIn0'
    );
    const FootyUI = loadFootyUI(mockWin);
    assert.strictEqual(
      FootyUI.getUrlSource(),
      'challenge_link',
      'Valid ?c= challenge link must attribute urlSource to challenge_link'
    );
    assert.strictEqual(
      mockWin.sessionStorage.getItem('fa_utm_medium'),
      'social_share',
      'Valid ?c= challenge link must set fa_utm_medium to social_share'
    );
  }

  // Verify buildEventsRow maps Rarity Score, Rarity Tier, and Rarest Pick
  {
    const rarityRow = gasContext.buildEventsRow(
      headers,
      {
        eventName: 'game_end',
        gameId: 'passport_fc',
        rarity_score: 75,
        rarity_tier: 'rarity_tier_deep_cut',
        rarest_pick: 'Stole Dimitrievski',
      },
      '2026-12-18T00:00:00.000Z'
    );
    assert.strictEqual(rarityRow[headers.indexOf('Rarity Score')], 75);
    assert.strictEqual(rarityRow[headers.indexOf('Rarity Tier')], 'rarity_tier_deep_cut');
    assert.strictEqual(rarityRow[headers.indexOf('Rarest Pick')], 'Stole Dimitrievski');
  }

  // Internal playmaker.best / www.playmaker.best referrers must return '' for URL Source
  for (const internalRef of [
    'https://playmaker.best/',
    'https://www.playmaker.best/games/top_transfers.html',
  ]) {
    const internalRow = gasContext.buildEventsRow(
      headers,
      {
        eventName: 'page_view',
        urlSource: '',
        referrer: internalRef,
      },
      '2026-12-18T00:00:00.000Z'
    );
    assert.strictEqual(
      internalRow[headers.indexOf('URL Source')],
      '',
      `Internal referrer ${internalRef} must not be written into URL Source`
    );
  }

  // External referrer still works as fallback when urlSource is empty
  const externalRow = gasContext.buildEventsRow(
    headers,
    {
      eventName: 'page_view',
      urlSource: '',
      referrer: 'https://www.google.com/search?q=playmaker',
    },
    '2026-12-18T00:00:00.000Z'
  );
  assert.strictEqual(
    externalRow[headers.indexOf('URL Source')],
    'https://www.google.com/search?q=playmaker'
  );

  // CamelCase and snake_case UTM Medium / Campaign / Content / Term map cleanly
  const camelRow = gasContext.buildEventsRow(
    headers,
    {
      eventName: 'page_view',
      urlSource: 'tiktok',
      utmMedium: 'social_share',
      utmCampaign: 'top_transfers',
      utmContent: 'hero',
      utmTerm: 'daily_quiz',
    },
    '2026-12-18T00:00:00.000Z'
  );
  assert.strictEqual(camelRow[headers.indexOf('URL Source')], 'tiktok');
  assert.strictEqual(camelRow[headers.indexOf('UTM Medium')], 'social_share');
  assert.strictEqual(camelRow[headers.indexOf('UTM Campaign')], 'top_transfers');
  assert.strictEqual(camelRow[headers.indexOf('UTM Content')], 'hero');
  assert.strictEqual(camelRow[headers.indexOf('UTM Term')], 'daily_quiz');

  const snakeRow = gasContext.buildEventsRow(
    headers,
    {
      eventName: 'page_view',
      urlSource: 'whatsapp',
      utm_medium: 'social_share',
      utm_campaign: 'linem_up',
      utm_content: 'game_link',
      utm_term: 'lineups',
    },
    '2026-12-18T00:00:00.000Z'
  );
  assert.strictEqual(snakeRow[headers.indexOf('UTM Medium')], 'social_share');
  assert.strictEqual(snakeRow[headers.indexOf('UTM Campaign')], 'linem_up');
  assert.strictEqual(snakeRow[headers.indexOf('UTM Content')], 'game_link');
  assert.strictEqual(snakeRow[headers.indexOf('UTM Term')], 'lineups');

  console.log(
    '  ✓ GAS buildEventsRow ignores internal playmaker.best referrers and populates UTM Medium, Campaign, Content & Term columns'
  );
}

runShareAttributionTests()
  .then(() => runLobbyTrackingTests())
  .then(() => {
    console.log('\n🎉 ALL TRAFFIC SOURCE & EVENTS SHEET TESTS PASSED!\n');
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
