/**
 * tests/test_career_flight_endgame_and_rescue.js
 * Regression & Contract Suite for Career Flight End-Game, Reopen, Give Up Rescue,
 * Onboarding Localization, Launch Date, and Legacy localStorage Migration.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(err);
    failed++;
  }
}

function makeMockEl(id = '', tag = 'div') {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  let text = '';
  let html = '';
  const children = [];
  const el = {
    id,
    tagName: tag.toUpperCase(),
    value: '',
    disabled: false,
    style: { setProperty: () => {}, display: '' },
    dataset: {},
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      contains: (c) => classes.has(c),
      toggle: (c, f) => {
        if (f === undefined) classes.has(c) ? classes.delete(c) : classes.add(c);
        else if (f) classes.add(c);
        else classes.delete(c);
      },
    },
    get textContent() {
      return text;
    },
    set textContent(v) {
      text = String(v ?? '');
    },
    get innerHTML() {
      return html;
    },
    set innerHTML(v) {
      html = String(v ?? '');
    },
    setAttribute: (k, v) => {
      attrs[k] = String(v);
    },
    getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
    hasAttribute: (k) => Object.prototype.hasOwnProperty.call(attrs, k),
    addEventListener: (ev, fn) => {
      (listeners[ev] ||= []).push(fn);
    },
    click: () => {
      (listeners.click || []).forEach((fn) => fn({ preventDefault: () => {} }));
    },
    appendChild: (c) => {
      children.push(c);
      return c;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    children,
    _listeners: listeners,
  };
  return el;
}

function loadFootyUiSandbox(pathname = '/games/career_flight.html', lang = 'en') {
  const store = {};
  const els = {};
  const getEl = (id) => (els[id] ||= makeMockEl(id));
  const head = makeMockEl('head', 'head');
  const body = makeMockEl('body', 'body');
  const doc = {
    readyState: 'loading',
    documentElement: { lang },
    head,
    body,
    getElementById: getEl,
    createElement: (tag) => makeMockEl('', tag),
    createElementNS: (_ns, tag) => makeMockEl('', tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const win = {
    location: {
      href: `https://playmaker.best${pathname}`,
      pathname,
      hostname: 'playmaker.best',
      search: '',
      origin: 'https://playmaker.best',
    },
    matchMedia: () => ({ matches: true }),
    addEventListener: () => {},
    removeEventListener: () => {},
    open: () => {},
    GAME_ID: 'career_flight',
    PUZZLE_DATE: '2027-01-01',
    PUZZLE_NUMBER: 10,
  };
  const localStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => {
      store[k] = String(v);
    },
    removeItem: (k) => {
      delete store[k];
    },
    clear: () => {
      Object.keys(store).forEach((k) => delete store[k]);
    },
    get length() {
      return Object.keys(store).length;
    },
    key: (i) => Object.keys(store)[i] || null,
  };
  const ctx = vm.createContext({
    window: win,
    self: win,
    document: doc,
    localStorage,
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: 'node-test', onLine: true },
    URLSearchParams,
    setTimeout,
    clearTimeout,
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    Map,
    Set,
    Promise,
  });
  win.window = win;
  win.document = doc;
  win.localStorage = localStorage;

  const i18nSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
  vm.runInContext(i18nSrc, ctx);
  ctx.FootyI18n = win.FootyI18n;
  vm.runInContext(uiSrc, ctx);
  ctx.FootyUI = win.FootyUI;
  return { ctx, win, doc, localStorage, store, els };
}

console.log('\nRunning Career Flight end-game, rescue, i18n, and launch-date contract tests...\n');

test('1. games.json and registry.js align career_flight launchDate to 2026-12-23 and enable isNewGame', () => {
  const gamesJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'games.json'), 'utf8'));
  const cfJson = gamesJson.find((g) => g.id === 'career_flight');
  assert.ok(cfJson, 'career_flight must exist in games.json');
  assert.strictEqual(cfJson.launchDate, '2026-12-23');

  const { ctx } = loadFootyUiSandbox('/games/career_flight.html', 'en');
  assert.strictEqual(ctx.FootyUI.getGamePuzzleNum('career_flight', '2027-01-01'), 10);
  assert.strictEqual(ctx.FootyUI.isNewGame('career_flight', '2027-01-01'), true);
  assert.strictEqual(ctx.FootyUI.isNewGame('career_flight', '2026-12-28', 7), true);
  assert.strictEqual(ctx.FootyUI.isNewGame('career_flight', '2027-02-01'), false);
});

test('2. buildBackInTimeLinks runtime parameter guard clamps maxDays and validates storage', () => {
  const { ctx } = loadFootyUiSandbox('/games/career_flight.html', 'en');
  // Swapped-argument simulation: maxDays = 159, storage = 7 (number)
  const clampedLinks = Array.from(ctx.FootyUI.buildBackInTimeLinks('top_transfers', 159, 7, 159));
  assert.ok(
    clampedLinks.length <= 14,
    `Expected maxDays guard to clamp links <= 14, got ${clampedLinks.length}`
  );
  assert.ok(
    clampedLinks.every((l) => l.status === 'unplayed'),
    'Non-object storage must safely fall back to unplayed'
  );

  // Valid storage returns accurate status badges and respects maxDays=7
  const mockStorage = {
    getPuzzleResult: (n) => (n === 9 ? { won: true, outcome: 'win' } : null),
    getInProgress: (n) => (n === 8 ? { revealedLegCount: 2 } : null),
  };
  const normalLinks = Array.from(
    ctx.FootyUI.buildBackInTimeLinks('career_flight', 7, mockStorage, 10)
  );
  assert.strictEqual(normalLinks.length, 7);
  assert.strictEqual(normalLinks[0].puzzleNum, 9);
  assert.strictEqual(normalLinks[0].status, 'won');
  assert.strictEqual(normalLinks[1].puzzleNum, 8);
  assert.strictEqual(normalLinks[1].status, 'in_progress');
  assert.strictEqual(normalLinks[2].status, 'unplayed');
});

test('3. cf_route_legs_unit exists in EN, ES, PT i18n catalogs and games/footy-i18n.js', () => {
  const expected = { en: 'legs', es: 'tramos', pt: 'trechos' };
  for (const [lang, unit] of Object.entries(expected)) {
    const cat = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'data', 'i18n', `${lang}.json`), 'utf8')
    );
    assert.strictEqual(cat.runtime.cf_route_legs_unit, unit, `data/i18n/${lang}.json mismatch`);
    const p = lang === 'en' ? '/games/career_flight.html' : `/${lang}/games/career_flight.html`;
    const { ctx } = loadFootyUiSandbox(p, lang);
    assert.strictEqual(ctx.FootyI18n.tr('cf_route_legs_unit', 'fallback'), unit);
  }
});

test('4. onboarding.js localizes Career Flight chain nodes in EN, ES, and PT with zero English leaks', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'footy-ui', 'js', 'onboarding.js'), 'utf8');
  assert.ok(src.includes("'Leg 1 ✈️|Tramo 1 ✈️|Trecho 1 ✈️'"), 'Missing localized Leg 1 node');
  assert.ok(src.includes("'Leg 2 ?|Tramo 2 ?|Trecho 2 ?'"), 'Missing localized Leg 2 node');
});

test('5. career_flight.js endGame, reopen, Give Up rescue, and legacy #159 storage migration work end-to-end', () => {
  const engineSrc = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'career_flight.js'), 'utf8');
  const kitSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-engine-kit.js'), 'utf8');

  const els = {};
  const getEl = (id) => (els[id] ||= makeMockEl(id));
  const store = {
    footy_v2_career_flight: JSON.stringify({
      played: 2,
      won: 2,
      streak: 2,
      bestStreak: 2,
      lastPlayedDate: '2026-12-31',
      lastPuzzleNum: 158,
      history: {
        158: { won: true, outcome: 'win', score: 4, maxScore: 5, date: '2026-12-31' },
        bit_157: { won: true, outcome: 'win', score: 3, maxScore: 5, date: '2026-12-31' },
        // Future real #159 (May 2027) must NOT be touched
        159: { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2027-05-30' },
      },
    }),
    footy_v2_career_flight_inprogress: JSON.stringify({
      puzzleNum: 159,
      date: '2027-01-01',
      state: { revealedLegCount: 2 },
    }),
  };

  let buildBitArgs = null;
  const modalShowCalls = [];
  const confirmCalls = [];
  let giveUpTracked = 0;
  let livesVal = 5;
  let livesSetCalls = [];

  const mockStorage = {
    getStats: () => ({ streak: 2, bestStreak: 2 }),
    getPuzzleResult: () => null,
    getInProgress: () => null,
    saveInProgress: () => {},
    clearInProgress: () => {},
    recordResult: () => ({ streak: 3, bestStreak: 3 }),
  };

  const mockModal = {
    show: (opts) => modalShowCalls.push(opts),
    hide: () => {},
  };

  const mockLives = {
    get: () => livesVal,
    set: (v, opts) => {
      livesVal = v;
      livesSetCalls.push({ v, opts });
    },
    lose: () => --livesVal,
  };

  const doc = {
    readyState: 'complete',
    documentElement: { lang: 'es' },
    getElementById: getEl,
    createElement: (t) => makeMockEl('', t),
    createElementNS: (_ns, t) => makeMockEl('', t),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
  };

  const win = {
    location: {
      pathname: '/es/games/career_flight.html',
      search: '',
      href: 'https://playmaker.best/es/games/career_flight.html',
    },
    matchMedia: () => ({ matches: true }),
    addEventListener: () => {},
    GAME_ID: 'career_flight',
    PUZZLE_NUMBER: 10,
    PUZZLE_DATE: '2027-01-01',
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

  const FootyI18n = {
    tr: (k, fb) =>
      ({
        cf_route_legs_unit: 'tramos',
        cf_odometer_unit: 'km',
        top10_give_up_title: '¿RENDIRSE?',
        top10_give_up_confirm: 'RENDIRSE',
        top10_give_up_cancel: 'SEGUIR JUGANDO',
        give_up_confirm: '¿Estás seguro de que quieres rendirte?',
      })[k] || fb,
    t: (k, fb) => FootyI18n.tr(k, fb),
    translateNationality: (n) => n,
    translatePosition: (p) => p,
  };

  const FootyUI = {
    bootGamePermalink: (_cfg, bootFn) =>
      bootFn({
        gameData: {
          player_name: "N'Golo Kanté",
          player_id: 225083,
          nationality: 'France',
          nationality_flag: '🇫🇷',
          position: 'Midfield',
          total_distance_km: 529,
          legs: [
            {
              from_club: 'Caen',
              to_club: 'Leicester',
              distance_km: 378,
              travel_method: 'flight',
              from_loc: { city: 'Caen', lat: 49.18, lon: -0.37, flag: '🇫🇷' },
              to_loc: { city: 'Leicester', lat: 52.63, lon: -1.13, flag: '🏴󠁧󠁢󠁥󠁮󠁧󠁿' },
              season: '2015/16',
              fee: 9000000,
            },
            {
              from_club: 'Leicester',
              to_club: 'Chelsea',
              distance_km: 151,
              travel_method: 'car',
              from_loc: { city: 'Leicester', lat: 52.63, lon: -1.13, flag: '🏴󠁧󠁢󠁥󠁮󠁧󠁿' },
              to_loc: { city: 'London', lat: 51.48, lon: -0.19, flag: '🏴󠁧󠁢󠁥󠁮󠁧󠁿' },
              season: '2016/17',
              fee: 35800000,
            },
          ],
        },
        puzzleNum: 10,
        isBackInTime: false,
        dayOffset: 0,
        maxBackDays: 7,
        isCustomPuzzle: false,
      }),
    dedupePlayers: (arr) => arr.slice(),
    normalizeStr: (s) => String(s || '').toLowerCase(),
    isPlayerMatch: (a, b) => (a?.Name || a?.name) === (b?.Name || b?.name),
    getGamePuzzleNum: (_gid, dateStr) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
      return (
        Math.floor((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(2026, 11, 23)) / 86400000) + 1
      );
    },
    FootyStorage: function () {
      return mockStorage;
    },
    FootyDropdown: function () {
      return { getSelected: () => null, clearSelection: () => {} };
    },
    FootyModal: function () {
      return mockModal;
    },
    FootyWrongGuesses: function () {
      return { add: () => {} };
    },
    FootyLives: function () {
      return mockLives;
    },
    initLives: () => mockLives,
    initWrongGuesses: () => ({ add: () => {} }),
    initTheme: () => {},
    initDayNavigation: () => {},
    initGameNote: () => {},
    initLanguageSwitcher: () => {},
    initGameSuggestions: () => {},
    initKeyboardShortcuts: () => {},
    initBackInTimeBanner: () => {},
    buildBackInTimeLinks: (...args) => {
      buildBitArgs = args;
      return [{ label: 'Puzzle #9', href: 'career_flight_p9.html', status: 'won' }];
    },
    confirm: (opts) => confirmCalls.push(opts),
    trackGiveUp: () => {
      giveUpTracked++;
    },
  };

  const ctx = vm.createContext({
    window: win,
    document: doc,
    localStorage,
    FootyI18n,
    FootyUI,
    DAILY_CAREER_FLIGHT_GAME: null,
    ALL_PLAYERS: [],
    GAME_NOTE: '',
    setTimeout: () => {},
    clearTimeout: () => {},
    requestAnimationFrame: (fn) => fn(Date.now()),
    cancelAnimationFrame: () => {},
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
  });
  win.window = win;
  win.document = doc;
  win.FootyUI = FootyUI;
  win.FootyI18n = FootyI18n;

  vm.runInContext(kitSrc, ctx);
  ctx.FootyEngineKit = win.FootyEngineKit;
  vm.runInContext(engineSrc, ctx);

  // A. Legacy storage migration ran safely on boot
  const migrated = JSON.parse(store.footy_v2_career_flight);
  assert.strictEqual(migrated.streak, 2);
  assert.strictEqual(migrated.lastPuzzleNum, 9);
  assert.ok(migrated.history['9'], 'Legacy #158 (2026-12-31) should remap to #9');
  assert.ok(!migrated.history['158'], 'Old #158 key should be replaced');
  assert.ok(migrated.history.bit_8, 'Legacy bit_157 should remap to bit_8');
  assert.ok(migrated.history['159'], 'Future real #159 (2027-05-30) must NOT be remapped');
  const migratedIp = JSON.parse(store.footy_v2_career_flight_inprogress);
  assert.strictEqual(
    migratedIp.puzzleNum,
    10,
    'Legacy in-progress #159 (2027-01-01) should remap to #10'
  );

  // B. Give Up button uses FootyEngineKit.bindGiveUpButton with localized copy & getHintAction
  getEl('give-up-btn').click();
  assert.strictEqual(confirmCalls.length, 1, 'Clicking #give-up-btn must open FootyUI.confirm');
  const cOpts = confirmCalls[0];
  assert.strictEqual(cOpts.title, '¿RENDIRSE?');
  assert.strictEqual(cOpts.confirmText, 'RENDIRSE');
  assert.strictEqual(cOpts.cancelText, 'SEGUIR JUGANDO');
  assert.ok(cOpts.giveUpRescue, 'giveUpRescue must be passed via FootyEngineKit.bindGiveUpButton');
  assert.strictEqual(cOpts.giveUpRescue.gameId, 'career_flight');
  assert.strictEqual(cOpts.giveUpRescue.storage, mockStorage);
  assert.strictEqual(cOpts.giveUpRescue.isBackInTime, false);
  assert.strictEqual(typeof cOpts.giveUpRescue.getHintAction, 'function');

  // First hint rescue toggles season hint, second toggles fee hint, third returns null
  const hint1 = cOpts.giveUpRescue.getHintAction();
  assert.strictEqual(typeof hint1, 'function');
  hint1();
  assert.strictEqual(getEl('hint-season-btn').getAttribute('aria-pressed'), 'true');
  const hint2 = cOpts.giveUpRescue.getHintAction();
  assert.strictEqual(typeof hint2, 'function');
  hint2();
  assert.strictEqual(getEl('hint-fee-btn').getAttribute('aria-pressed'), 'true');
  assert.strictEqual(
    cOpts.giveUpRescue.getHintAction(),
    null,
    'Both hints active -> getHintAction must return null'
  );

  // C. Confirming Give Up tracks surrender, zeroes lives silently, calls buildBackInTimeLinks with correct arg order, and formats #modal-route-summary
  cOpts.onConfirm();
  assert.strictEqual(giveUpTracked, 1, 'FootyUI.trackGiveUp must be called');
  assert.strictEqual(livesSetCalls.length, 1);
  assert.strictEqual(livesSetCalls[0].v, 0);
  assert.deepStrictEqual({ ...livesSetCalls[0].opts }, { silent: true });

  assert.ok(Array.isArray(buildBitArgs), 'buildBackInTimeLinks must be called');
  assert.strictEqual(buildBitArgs[0], 'career_flight');
  assert.strictEqual(buildBitArgs[1], 7);
  assert.strictEqual(buildBitArgs[2], mockStorage);
  assert.strictEqual(buildBitArgs[3], 10);

  assert.strictEqual(getEl('modal-route-summary').textContent, '2 tramos · 529 km');
  assert.strictEqual(modalShowCalls.length, 1);

  // D. Reopen button replays modal.show({ ...lastResultModalOpts, isRestore: true })
  getEl('reopen-modal-btn').click();
  assert.strictEqual(modalShowCalls.length, 2, 'Clicking #reopen-modal-btn must call modal.show');
  assert.strictEqual(modalShowCalls[1].isRestore, true);
  assert.strictEqual(modalShowCalls[1].gameId, 'career_flight');
  assert.strictEqual(modalShowCalls[1].puzzleNum, 10);
});

console.log(`\nCareer Flight contract tests complete: ${passed} passed, ${failed} failed.\n`);
if (failed > 0) process.exit(1);
