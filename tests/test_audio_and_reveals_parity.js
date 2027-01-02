/**
 * tests/test_audio_and_reveals_parity.js
 * Contract & regression tests for Career Flight and Footy Grid:
 * - Single-fire playSfx('correct') and playSfx('wrong') cues (zero FootyUI.sfx refs)
 * - Pass-and-Play audio delegation preserved in Footy Grid
 * - Shared .fa-reveal-slot / .fa-reveal-glow / .fa-reveal-hero classes on live reveals only
 * - No replay on persisted reload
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

function makeEl(id = '', tag = 'div') {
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
    get textContent() {
      return text;
    },
    set textContent(v) {
      text = String(v ?? '');
      if (text === '') children.length = 0;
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
    focus: () => {},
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

function runCareerFlightHarness({
  withLivesCtrl = true,
  withTrackGuess = true,
  alreadyPlayed = null,
} = {}) {
  const sfxCalls = [];
  const els = {};
  const getEl = (id) => (els[id] ||= makeEl(id));
  const docListeners = {};
  const doc = {
    readyState: 'complete',
    documentElement: { lang: 'en', getAttribute: () => null },
    getElementById: getEl,
    createElement: (tag) => makeEl('', tag),
    createElementNS: (_ns, tag) => makeEl('', tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (ev, fn) => {
      (docListeners[ev] ||= []).push(fn);
    },
  };

  let lives = 5;
  let selectedPlayer = null;
  let persistenceHooks = null;

  const FootyUI = {
    bootGamePermalink: (opts, cb) =>
      cb({
        gameData: opts.embeddedData,
        puzzleNum: 10,
        isBackInTime: false,
        dayOffset: 0,
        maxBackDays: 7,
        isCustomPuzzle: false,
      }),
    dedupePlayers: (arr) => (Array.isArray(arr) ? arr.slice() : []),
    normalizeStr: (s) =>
      String(s || '')
        .toLowerCase()
        .trim(),
    playSfx: (cue) => sfxCalls.push(cue),
    FootyStorage: function FootyStorage() {
      return {
        getStats: () => ({ streak: 1, bestStreak: 1 }),
        recordResult: () => ({ streak: 1, bestStreak: 1 }),
        getPuzzleResult: () => alreadyPlayed,
        clearInProgress: () => {},
      };
    },
    isPlayerMatch: (a, b) =>
      String(a?.Name || a?.name || '').toLowerCase() ===
      String(b?.Name || b?.name || '').toLowerCase(),
    createStorage: () => ({
      getStats: () => ({ streak: 1, bestStreak: 1 }),
      recordResult: () => ({ streak: 1, bestStreak: 1 }),
      getPuzzleResult: () => alreadyPlayed,
      clearInProgress: () => {},
    }),
    initLives: () =>
      withLivesCtrl
        ? {
            get: () => lives,
            set: (n) => {
              lives = n;
            },
            lose: () => {
              lives = Math.max(0, lives - 1);
              FootyUI.playSfx('wrong');
              return lives;
            },
          }
        : null,
    initWrongGuesses: () => ({ add: () => {}, getGuesses: () => [] }),
    initResultModal: () => ({ show: () => {}, hide: () => {} }),
    initAutocomplete: () => ({
      getSelected: () => selectedPlayer,
      clearSelection: () => {
        selectedPlayer = null;
      },
      reset: () => {
        selectedPlayer = null;
      },
    }),
    buildBackInTimeLinks: () => [],
    renderPlayerProfileLink: (name) => `<a>${name}</a>`,
    initGameNote: () => {},
    initLanguageSwitcher: () => {},
    initGameSuggestions: () => {},
    FootyDropdown: function FootyDropdown() {
      return {
        getSelected: () => selectedPlayer,
        clearSelection: () => {
          selectedPlayer = null;
        },
        reset: () => {
          selectedPlayer = null;
        },
      };
    },
    toast: () => {},
    announce: () => {},
  };

  if (withTrackGuess) {
    FootyUI.trackGuess = (p) => {
      if (!p?.isDuplicate) {
        if (p?.isCorrect) FootyUI.playSfx('correct');
        else if (p?.isCorrect === false && !withLivesCtrl) FootyUI.playSfx('wrong');
      }
    };
  }

  const FootyEngineKit = {
    onReady: (fn) => fn(),
    createStandardUI: () => ({
      storage: new FootyUI.FootyStorage(),
      wrongGuesses: FootyUI.initWrongGuesses(),
      livesCtrl: FootyUI.initLives(),
      modal: FootyUI.initResultModal(),
    }),
    createPersistenceLifecycle: (cfg) => {
      persistenceHooks = cfg;
      const runHydrate = () => {
        if (alreadyPlayed && typeof cfg.onAlreadyPlayed === 'function') {
          cfg.onAlreadyPlayed(alreadyPlayed, {
            isRestore: true,
            stats: { streak: 1 },
            bitLinks: [],
          });
          return true;
        }
        return false;
      };
      return {
        save: () => {},
        clear: () => {},
        restore: runHydrate,
        restoreOrInit: runHydrate,
        hydrate: runHydrate,
      };
    },
    setupDailyArchiveNav: () => {},
    setupGiveUpModal: () => {},
    bindGiveUpButton: () => {},
    setupBackInTimeNav: () => {},
    wireStandardGameBoot: () => {},
    normalizeGuessHistory: (arr) => arr,
    initArchiveNavigation: () => {},
    updateBackInTimeUI: () => {},
    registerCustomStudio: () => {},
  };

  const gameData = {
    player_name: 'Kylian Mbappe',
    player_id: 342229,
    nationality: 'France',
    position: 'Forward',
    total_distance_km: 1200,
    legs: [
      {
        from_club: 'Monaco',
        to_club: 'Paris SG',
        from_loc: { city: 'Monaco', flag: '🇲🇨', lat: 43.7, lon: 7.4 },
        to_loc: { city: 'Paris', flag: '🇫🇷', lat: 48.8, lon: 2.3 },
        distance_km: 689,
        travel_method: 'flight',
      },
      {
        from_club: 'Paris SG',
        to_club: 'Real Madrid',
        from_loc: { city: 'Paris', flag: '🇫🇷', lat: 48.8, lon: 2.3 },
        to_loc: { city: 'Madrid', flag: '🇪🇸', lat: 40.4, lon: -3.7 },
        distance_km: 1053,
        travel_method: 'flight',
      },
    ],
  };

  const win = {
    location: {
      href: 'https://playmaker.best/games/career_flight.html',
      pathname: '/games/career_flight.html',
      search: '',
    },
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
    FootyUI,
    FootyEngineKit,
    ALL_PLAYERS_DATA: [
      { Name: 'Kylian Mbappe', player_id: 342229 },
      { Name: 'Lionel Messi', player_id: 28003 },
    ],
    DAILY_CAREER_FLIGHT_GAME: gameData,
    PUZZLE_NUMBER: 10,
    PUZZLE_DATE: '2027-01-01',
    MAX_BACK_DAYS: 7,
  };

  const ctx = vm.createContext({
    window: win,
    self: win,
    document: doc,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    URLSearchParams,
    setTimeout: () => 0,
    clearTimeout: () => {},
    requestAnimationFrame: () => 0,
    performance: { now: () => 0 },
    console,
    Date,
    Math,
    JSON,
    FootyUI,
    FootyEngineKit,
    ALL_PLAYERS_DATA: win.ALL_PLAYERS_DATA,
    DAILY_CAREER_FLIGHT_GAME: gameData,
    PUZZLE_NUMBER: 10,
    PUZZLE_DATE: '2027-01-01',
    MAX_BACK_DAYS: 7,
  });

  const code = fs.readFileSync(path.join(ROOT, 'src/engines/career_flight.js'), 'utf8');
  vm.runInContext(code, ctx);
  (docListeners.DOMContentLoaded || []).forEach((fn) => fn());

  return {
    sfxCalls,
    els,
    persistenceHooks,
    guess: (player) => {
      selectedPlayer = player;
      els['submit-btn'].click();
    },
  };
}

function runFootyGridHarness({ isPnp = false, withTrackGuess = true } = {}) {
  const sfxCalls = [];
  const pnpCalls = [];
  const els = {};
  const getEl = (id) => (els[id] ||= makeEl(id));
  const docListeners = {};
  const doc = {
    readyState: 'complete',
    documentElement: { lang: 'en', getAttribute: () => null },
    getElementById: getEl,
    createElement: (tag) => makeEl('', tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (ev, fn) => {
      (docListeners[ev] ||= []).push(fn);
    },
  };

  let lives = 9;
  let selectedPlayer = null;
  let persistenceHooks = null;

  const FootyUI = {
    bootGamePermalink: (opts, cb) =>
      cb({
        gameData: opts.embeddedData,
        puzzleNum: 10,
        isBackInTime: false,
        dayOffset: 0,
        maxBackDays: 7,
        isCustomPuzzle: false,
      }),
    dedupePlayers: (arr) => (Array.isArray(arr) ? arr.slice() : []),
    normalizeStr: (s) =>
      String(s || '')
        .toLowerCase()
        .trim(),
    playSfx: (cue) => sfxCalls.push(cue),
    FootyStorage: function FootyStorage() {
      return {
        getStats: () => ({ streak: 1, bestStreak: 1 }),
        recordResult: () => ({ streak: 1, bestStreak: 1 }),
        getPuzzleResult: () => null,
        clearInProgress: () => {},
      };
    },
    FootyLives: function FootyLives() {
      return {
        get: () => lives,
        set: (n) => {
          lives = n;
        },
        lose: () => {
          lives = Math.max(0, lives - 1);
          FootyUI.playSfx('wrong');
          return lives;
        },
      };
    },
    FootyWrongGuesses: function FootyWrongGuesses() {
      return { add: () => {}, getGuesses: () => [], clear: () => {} };
    },
    FootyModal: function FootyModal() {
      return { show: () => {}, hide: () => {} };
    },
    FootyDropdown: function FootyDropdown() {
      return {
        getSelected: () => selectedPlayer,
        clearSelection: () => {
          selectedPlayer = null;
        },
        reset: () => {
          selectedPlayer = null;
        },
      };
    },
    createStorage: () => ({
      getStats: () => ({ streak: 1, bestStreak: 1 }),
      recordResult: () => ({ streak: 1, bestStreak: 1 }),
      getPuzzleResult: () => null,
      clearInProgress: () => {},
    }),
    initLives: () => ({
      get: () => lives,
      set: (n) => {
        lives = n;
      },
      lose: () => {
        lives = Math.max(0, lives - 1);
        FootyUI.playSfx('wrong');
        return lives;
      },
    }),
    initWrongGuesses: () => ({ add: () => {}, getGuesses: () => [], clear: () => {} }),
    initResultModal: () => ({ show: () => {}, hide: () => {} }),
    initAutocomplete: () => ({
      getSelected: () => selectedPlayer,
      clearSelection: () => {
        selectedPlayer = null;
      },
      reset: () => {
        selectedPlayer = null;
      },
    }),
    buildBackInTimeLinks: () => [],
    toast: () => {},
    announce: () => {},
  };

  if (withTrackGuess) {
    FootyUI.trackGuess = (p) => {
      if (!p?.isDuplicate && !isPnp) {
        if (p?.isCorrect) FootyUI.playSfx('correct');
      }
    };
  }

  const FootyEngineKit = {
    onReady: (fn) => fn(),
    isPassAndPlayActive: () => isPnp,
    onMatchEnd: () => {},
    writeJsonStorage: () => {},
    createPersistenceLifecycle: (cfg) => {
      persistenceHooks = cfg;
      return {
        save: () => {},
        clear: () => {},
        restore: () => {},
        restoreOrInit: () => false,
        hydrate: () => false,
      };
    },
    setupDailyArchiveNav: () => {},
    bindGiveUpButton: () => {},
    bindPassAndPlay: () => {},
    bindGuessEnter: () => {},
    setupPassAndPlayTrigger: () => {},
    registerPassAndPlayAdapter: () => {},
    initArchiveNavigation: () => {},
    updateBackInTimeUI: () => {},
  };

  const FootyPassAndPlay = {
    getActivePlayer: () => ({ index: 0, name: 'P1' }),
    onGuessResult: (payload) => pnpCalls.push(payload),
  };

  const makeCell = (r, c, pids) => ({
    r,
    c,
    pids,
    rw: '11',
    total: pids.length,
    top: ['Hugo Lloris'],
  });
  const puzzleData = {
    game_day: 10,
    rows: [
      { id: 'r0', type: 'club', label_en: 'Lyon' },
      { id: 'r1', type: 'club', label_en: 'Barcelona' },
      { id: 'r2', type: 'nation', label_en: 'Brazil' },
    ],
    cols: [
      { id: 'c0', type: 'club', label_en: 'Tottenham' },
      { id: 'c1', type: 'league', label_en: 'Libertadores' },
      { id: 'c2', type: 'nation', label_en: 'Netherlands' },
    ],
    rarity_buckets: [5, 10, 15, 25, 35, 50, 65, 75, 85, 95],
    cells: [
      makeCell(0, 0, [101]),
      makeCell(0, 1, [102]),
      makeCell(0, 2, [103]),
      makeCell(1, 0, [104]),
      makeCell(1, 1, [105]),
      makeCell(1, 2, [106]),
      makeCell(2, 0, [107]),
      makeCell(2, 1, [108]),
      makeCell(2, 2, [109]),
    ],
  };

  const win = {
    location: {
      href: 'https://playmaker.best/games/footy_grid.html',
      pathname: '/games/footy_grid.html',
      search: '',
    },
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
    FootyUI,
    FootyEngineKit,
    FootyPassAndPlay,
    ALL_PLAYERS_DATA: [
      { Name: 'Hugo Lloris', player_id: 101 },
      { Name: 'Memphis Depay', player_id: 102 },
      { Name: 'Wrong Player', player_id: 999 },
    ],
    DAILY_FOOTYGRID_GAME: puzzleData,
    PUZZLE_NUMBER: 10,
    PUZZLE_DATE: '2027-01-01',
    MAX_BACK_DAYS: 7,
  };

  const ctx = vm.createContext({
    window: win,
    self: win,
    document: doc,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    URLSearchParams,
    setTimeout: () => 0,
    clearTimeout: () => {},
    console,
    Date,
    Math,
    JSON,
    FootyUI,
    FootyEngineKit,
    FootyPassAndPlay,
    ALL_PLAYERS_DATA: win.ALL_PLAYERS_DATA,
    DAILY_FOOTYGRID_GAME: puzzleData,
    PUZZLE_NUMBER: 10,
    PUZZLE_DATE: '2027-01-01',
    MAX_BACK_DAYS: 7,
  });

  const code = fs.readFileSync(path.join(ROOT, 'src/engines/footy_grid.js'), 'utf8');
  vm.runInContext(code, ctx);
  (docListeners.DOMContentLoaded || []).forEach((fn) => fn());

  const getCellBtns = () => {
    const out = [];
    const walk = (node) => {
      for (const c of node?.children || []) {
        if (c.tagName === 'BUTTON') out.push(c);
        walk(c);
      }
    };
    walk(els['fg-grid-board']);
    return out;
  };

  return {
    sfxCalls,
    pnpCalls,
    els,
    persistenceHooks,
    getCellBtns,
    guess: (player) => {
      selectedPlayer = player;
      els['submit-btn'].click();
    },
  };
}

console.log('Audio & Editorial Reveal Parity Suite:');

test('career_flight.js has zero references to undefined FootyUI.sfx', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/engines/career_flight.js'), 'utf8');
  assert.strictEqual(/FootyUI\??\.sfx\b/.test(src), false, 'Found undefined FootyUI.sfx reference');
});

test('Career Flight fires playSfx("correct") once on win and applies fa-reveal-hero', () => {
  const h = runCareerFlightHarness();
  h.guess({ Name: 'Kylian Mbappe', player_id: 342229 });
  assert.deepStrictEqual(h.sfxCalls, ['correct']);
  assert.strictEqual(h.els['mystery-player-display'].classList.contains('fa-reveal-hero'), true);
});

test('Career Flight fires playSfx("wrong") once on miss and applies fa-reveal-slot only to newly unlocked leg', () => {
  const h = runCareerFlightHarness();
  h.guess({ Name: 'Lionel Messi', player_id: 28003 });
  assert.deepStrictEqual(h.sfxCalls, ['wrong']);
  const html = h.els['flight-legs-container'].innerHTML;
  const matches = html.match(/fa-reveal-slot/g) || [];
  assert.strictEqual(
    matches.length,
    1,
    'Expected exactly one newly unlocked leg with fa-reveal-slot'
  );
  assert.strictEqual(
    html.includes('cf-leg-card-enter'),
    false,
    'Legacy cf-leg-card-enter should not be used'
  );
});

test('Career Flight guarded playSfx fallbacks fire once when controllers are absent', () => {
  const hWin = runCareerFlightHarness({ withTrackGuess: false, withLivesCtrl: false });
  hWin.guess({ Name: 'Kylian Mbappe', player_id: 342229 });
  assert.deepStrictEqual(hWin.sfxCalls, ['correct']);

  const hMiss = runCareerFlightHarness({ withTrackGuess: false, withLivesCtrl: false });
  hMiss.guess({ Name: 'Lionel Messi', player_id: 28003 });
  assert.deepStrictEqual(hMiss.sfxCalls, ['wrong']);
});

test('Career Flight persisted reload does not replay fa-reveal-slot or fa-reveal-hero', () => {
  const h = runCareerFlightHarness({
    alreadyPlayed: { won: true, outcome: 'win', score: 4, lives: 4 },
  });
  assert.strictEqual(h.els['mystery-player-display'].classList.contains('fa-reveal-hero'), false);
  assert.strictEqual(h.els['flight-legs-container'].innerHTML.includes('fa-reveal-slot'), false);
});

test('Footy Grid solo mode fires playSfx("correct") once per solve and playSfx("wrong") once per miss', () => {
  const h = runFootyGridHarness();
  h.guess({ Name: 'Hugo Lloris', player_id: 101 });
  assert.deepStrictEqual(h.sfxCalls, ['correct']);

  h.guess({ Name: 'Wrong Player', player_id: 999 });
  assert.deepStrictEqual(h.sfxCalls, ['correct', 'wrong']);
});

test('Footy Grid applies fa-reveal-slot & fa-reveal-glow only to newly solved cell and not on reload', () => {
  const h = runFootyGridHarness();
  h.guess({ Name: 'Hugo Lloris', player_id: 101 });
  let cells = h.getCellBtns();
  assert.strictEqual(cells[0].classList.contains('fa-reveal-slot'), true);
  assert.strictEqual(cells[0].classList.contains('fa-reveal-glow'), true);

  // Solving cell 1 should animate cell 1 only, leaving cell 0 static
  h.guess({ Name: 'Memphis Depay', player_id: 102 });
  cells = h.getCellBtns();
  assert.strictEqual(cells[0].classList.contains('fa-reveal-slot'), false);
  assert.strictEqual(cells[0].classList.contains('fa-reveal-glow'), false);
  assert.strictEqual(cells[1].classList.contains('fa-reveal-slot'), true);
  assert.strictEqual(cells[1].classList.contains('fa-reveal-glow'), true);

  // Simulated reload restore should not replay reveal classes on any cell
  h.persistenceHooks.onRestoreInProgress({
    cellStates: [
      { name: 'Hugo Lloris', pid: '101', weight: 10, elite: true, missed: false, ownerIndex: null },
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ],
    usedPlayerIds: ['101'],
    usedPlayerNormNames: ['hugo lloris'],
    guessesLeft: 8,
    selectedCellIdx: 1,
    wrongGuesses: [],
  });
  cells = h.getCellBtns();
  assert.strictEqual(cells[0].classList.contains('fa-reveal-slot'), false);
  assert.strictEqual(cells[0].classList.contains('fa-reveal-glow'), false);
});

test('Footy Grid Pass-and-Play keeps FootyPassAndPlay.onGuessResult delegation intact', () => {
  const h = runFootyGridHarness({ isPnp: true });
  h.guess({ Name: 'Hugo Lloris', player_id: 101 });
  assert.deepStrictEqual(h.sfxCalls, [], 'Solo playSfx should not fire during Pass-and-Play');
  assert.strictEqual(h.pnpCalls.length, 1);
  assert.strictEqual(h.pnpCalls[0].isCorrect, true);
  assert.strictEqual(h.getCellBtns()[0].classList.contains('fa-reveal-slot'), true);
  assert.strictEqual(h.getCellBtns()[0].classList.contains('fa-reveal-glow'), true);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
