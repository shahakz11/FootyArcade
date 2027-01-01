'use strict';

/**
 * tests/test_engine_homonym_override_score_state.js
 *
 * Regression tests covering four engine state fixes:
 * 1. anyone_but.js: slot-indexed solvedAnswers, homonym VAR completion -> endGame(true),
 *    slot-indexed hints/rarity, answer_player_ids persistence, and legacy snapshot migration.
 * 2. this_and_that.js: boot-synced and VAR-approved overrides mirrored to initialPuzzleData
 *    so exitToSolo preserves them while Pass and Play remains isolated.
 * 3. footy-top10-engine.js: cloud override eviction recomputes score & #score-counter and
 *    persists progress; setRowPlayerName renders VAR names safely via textContent (no innerHTML).
 * 4. top_scorers.js: parseCloudOverride resolves allPlayersPool by normalized ov.player_id
 *    first and includes player_id on poolEntry.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');
const footyUiCode = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
const footyI18nCode = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-i18n.js'), 'utf8');
const footyEngineKitCode = fs.readFileSync(
  path.join(REPO_ROOT, 'games', 'footy-engine-kit.js'),
  'utf8'
);
const footyTop10Code = fs.readFileSync(
  path.join(REPO_ROOT, 'games', 'footy-top10-engine.js'),
  'utf8'
);
const anyoneButCode = fs.readFileSync(
  path.join(REPO_ROOT, 'src', 'engines', 'anyone_but.js'),
  'utf8'
);
const thisAndThatCode = fs.readFileSync(
  path.join(REPO_ROOT, 'src', 'engines', 'this_and_that.js'),
  'utf8'
);
const topScorersCode = fs.readFileSync(
  path.join(REPO_ROOT, 'src', 'engines', 'top_scorers.js'),
  'utf8'
);

function createMockElement(id = '', tagName = 'div', registry = null, opts = {}) {
  const classes = new Set();
  const children = [];
  const attrs = {};
  const listeners = {};
  let text = '';
  let innerHtml = '';
  const el = {
    id,
    tagName: tagName.toUpperCase(),
    value: '',
    disabled: false,
    dataset: {},
    style: {
      display: '',
      setProperty: function (k, v) {
        this[k] = v;
      },
    },
    classList: {
      add: (...cls) => cls.forEach((c) => c && classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
      toggle: (c, force) => {
        if (force === undefined) classes.has(c) ? classes.delete(c) : classes.add(c);
        else if (force) classes.add(c);
        else classes.delete(c);
      },
    },
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(str) {
      classes.clear();
      String(str || '')
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    get textContent() {
      if (children.length > 0 && !text) {
        return children.map((c) => c.textContent || '').join('');
      }
      return text;
    },
    set textContent(val) {
      text = String(val);
      children.length = 0;
    },
    get innerHTML() {
      return innerHtml;
    },
    set innerHTML(val) {
      if (opts.onInnerHtmlSet) opts.onInnerHtmlSet(el, val);
      innerHtml = String(val);
      if (innerHtml === '') children.length = 0;
    },
    children,
    appendChild(child) {
      children.push(child);
      if (registry && child && child.id) registry[child.id] = child;
      return child;
    },
    insertBefore(child) {
      children.unshift(child);
      if (registry && child && child.id) registry[child.id] = child;
      return child;
    },
    querySelector(sel) {
      if (sel.startsWith('.')) {
        const cls = sel.slice(1);
        const found = findByClass(el, cls);
        if (found) return found;
      }
      return createMockElement(`sub_${sel}`, 'div', registry, opts);
    },
    querySelectorAll(sel) {
      if (sel.startsWith('.')) {
        const cls = sel.slice(1);
        const acc = [];
        collectByClass(el, cls, acc);
        return acc;
      }
      return [];
    },
    getAttribute: (a) => attrs[a] ?? null,
    setAttribute: (a, v) => {
      attrs[a] = String(v);
    },
    removeAttribute: (a) => {
      delete attrs[a];
    },
    addEventListener: (ev, fn) => {
      (listeners[ev] = listeners[ev] || []).push(fn);
    },
    removeEventListener: () => {},
    remove: () => {},
    focus: () => {},
    scrollIntoView: () => {},
    click: () => {
      (listeners.click || []).forEach((fn) =>
        fn({ preventDefault: () => {}, stopPropagation: () => {}, target: el })
      );
    },
  };
  return el;
}

function findByClass(node, cls) {
  if (!node || !node.children) return null;
  for (const c of node.children) {
    if (c.classList && c.classList.contains(cls)) return c;
    const deeper = findByClass(c, cls);
    if (deeper) return deeper;
  }
  return null;
}

function collectByClass(node, cls, acc) {
  if (!node || !node.children) return;
  for (const c of node.children) {
    if (c.classList && c.classList.contains(cls)) acc.push(c);
    collectByClass(c, cls, acc);
  }
}

function loadRealFootyUI() {
  const registry = {};
  const win = {
    location: {
      pathname: '/games/anyone_but.html',
      search: '',
      href: 'https://playmaker.best/games/anyone_but.html',
      hostname: 'playmaker.best',
      origin: 'https://playmaker.best',
    },
    addEventListener: () => {},
  };
  const sandbox = {
    window: win,
    location: win.location,
    document: {
      readyState: 'loading',
      referrer: '',
      documentElement: { lang: 'en', style: { setProperty: () => {} } },
      head: createMockElement('head', 'head', registry),
      body: createMockElement('body', 'body', registry),
      createElement: (tag) => createMockElement('', tag, registry),
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: 'node-test' },
    console: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
    URL,
    URLSearchParams,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(footyUiCode, sandbox);
  return win.FootyUI;
}

const realFootyUI = loadRealFootyUI();

// ============================================================================
// TEST 1: anyone_but.js — homonym VAR approval, independent slots, win state,
//         slot-indexed hints, answer_player_ids persistence, legacy migration
// ============================================================================
(function testAnyoneButHomonymAndLegacyHydration() {
  function bootAnyoneBut({ gameData, allPlayers, preseedStorage = {} }) {
    const registry = {};
    const getEl = (id) => {
      if (!registry[id]) registry[id] = createMockElement(id, 'div', registry);
      return registry[id];
    };
    const localStore = { ...preseedStorage };
    let selectedItem = null;
    let syncCallback = null;
    let lastVarAccepted = null;
    const modalShows = [];
    const recordedResults = [];
    let wrongList = [];

    const domListeners = [];
    const win = {
      location: {
        pathname: '/games/anyone_but.html',
        search: '',
        href: 'https://playmaker.best/games/anyone_but.html',
      },
      addEventListener: () => {},
    };

    const sandbox = {
      window: win,
      location: win.location,
      console: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
      setTimeout: (fn) => (typeof fn === 'function' ? fn() : 0),
      clearTimeout: () => {},
      Date,
      Math,
      JSON,
      Array,
      Object,
      String,
      Number,
      Boolean,
      Set,
      Map,
      RegExp,
      Promise,
      parseInt,
      parseFloat,
      isNaN,
      DAILY_ANYONEBUT_GAME: JSON.parse(JSON.stringify(gameData)),
      ALL_PLAYERS: JSON.parse(JSON.stringify(allPlayers)),
      PUZZLE_NUMBER: 77,
      PUZZLE_ID: 77,
      IS_BACK_IN_TIME: false,
      MAX_BACK_DAYS: 7,
      document: {
        readyState: 'loading',
        documentElement: { lang: 'en', style: { setProperty: () => {} } },
        body: createMockElement('body', 'body', registry),
        getElementById: getEl,
        createElement: (tag) =>
          createMockElement(`dyn_${Math.random().toString(36).slice(2)}`, tag, registry),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: (ev, fn) => {
          if (ev === 'DOMContentLoaded') domListeners.push(fn);
        },
        removeEventListener: () => {},
      },
      localStorage: {
        getItem: (k) => (k in localStore ? localStore[k] : null),
        setItem: (k, v) => {
          localStore[k] = String(v);
        },
        removeItem: (k) => {
          delete localStore[k];
        },
      },
      sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      FootyI18n: {
        t: (_k, fb) => (typeof fb === 'string' ? fb : ''),
        tr: (_k, fb) => fb,
        isSpanish: () => false,
        getLang: () => 'en',
        translateCountry: (c) => c || '',
      },
      FootyUI: {
        normalizeStr: realFootyUI.normalizeStr,
        isPlayerMatch: realFootyUI.isPlayerMatch,
        resolveOverridePlayerId: realFootyUI.resolveOverridePlayerId,
        upsertOverridePlayer: realFootyUI.upsertOverridePlayer,
        isSpanishLocale: () => false,
        toast: () => {},
        showFeedback: (opts) => {
          if (opts && opts.onVarAccepted) lastVarAccepted = opts.onVarAccepted;
        },
        announceHint: () => {},
        initGameNote: () => {},
        initDayNavigation: () => {},
        initGameSuggestions: () => {},
        buildBackInTimeLinks: () => [],
        bootGamePermalink: (opts, cb) => {
          cb({
            gameData: opts.embeddedData,
            puzzleNum: opts.embeddedPuzzleNum ?? 1,
            puzzleId: opts.embeddedPuzzleId ?? opts.embeddedPuzzleNum ?? 1,
            isBackInTime: false,
            dayOffset: 0,
            maxBackDays: 7,
          });
        },
        syncPuzzleOverrides: (_gid, _pid, cb) => {
          syncCallback = cb;
        },
        FootyDropdown: function () {
          return {
            getSelected: () => selectedItem,
            clearSelection: () => {
              selectedItem = null;
            },
            reset: () => {
              selectedItem = null;
              getEl('guess-input').value = '';
            },
            setData: () => {},
          };
        },
        FootyLives: function (opts) {
          let lives = opts.initial || 5;
          return {
            get: () => lives,
            set: (v) => {
              lives = v;
            },
            lose: () => {
              lives = Math.max(0, lives - 1);
              return lives;
            },
            add: (n) => {
              lives += n;
            },
          };
        },
        FootyWrongGuesses: function () {
          return {
            add: (item, opts) => {
              wrongList.push(item);
              if (opts && opts.onVarAccepted) lastVarAccepted = opts.onVarAccepted;
            },
            has: (item) =>
              wrongList.some((w) =>
                w && typeof w === 'object' && item && typeof item === 'object'
                  ? w.player_id === item.player_id
                  : w === item
              ),
            delete: (item) => {
              wrongList = wrongList.filter((w) => w !== item);
            },
            clear: () => {
              wrongList = [];
            },
            getAll: () => wrongList.slice(),
            restore: (arr) => {
              wrongList = Array.isArray(arr) ? arr.slice() : [];
            },
            refreshVarButtons: () => {},
          };
        },
        FootyModal: function () {
          return {
            show: (opts) => modalShows.push(opts),
          };
        },
        FootyStorage: function (gameId) {
          const progressKey = `footy_v2_${gameId}_progress_77`;
          return {
            saveProgress: (_pNum, state) => {
              localStore[progressKey] = JSON.stringify(state);
            },
            loadProgress: () =>
              localStore[progressKey] ? JSON.parse(localStore[progressKey]) : null,
            clearProgress: () => {
              delete localStore[progressKey];
            },
            getResult: () => null,
            recordResult: (pNum, won, score, maxScore, _isBit, outcome) => {
              recordedResults.push({ pNum, won, score, maxScore, outcome });
              return { streak: won ? 1 : 0 };
            },
          };
        },
      },
      FootyEngineKit: {
        onReady: (fn) => fn(),
        isPassAndPlayActive: () => false,
        getLeagueScope: () => '',
        bindPassAndPlay: () => {},
        bindGuessEnter: () => {},
        bindGiveUpButton: () => {},
        writeJsonStorage: (k, v) => {
          localStore[k] = JSON.stringify(v);
        },
        readJsonStorage: (k) => (localStore[k] ? JSON.parse(localStore[k]) : null),
        createPersistenceLifecycle: (cfg) => {
          const save = () => {
            if (!cfg.isGameOver()) cfg.storage().saveProgress(cfg.puzzleNum(), cfg.buildState());
          };
          const restore = () => {
            const saved = cfg.storage().loadProgress();
            if (saved) cfg.onRestoreInProgress(saved);
          };
          const checkPlayed = () => false;
          const hydrate = () => {
            const played = checkPlayed();
            if (!played && !cfg.isGameOver?.()) restore();
            return played;
          };
          return { save, restore, checkPlayed, hydrate };
        },
        createStandardUI: (opts) => ({
          storage: new sandbox.FootyUI.FootyStorage(opts.gameId),
          wrongGuesses: new sandbox.FootyUI.FootyWrongGuesses(),
          livesCtrl: new sandbox.FootyUI.FootyLives(opts.lives),
          modal: new sandbox.FootyUI.FootyModal(),
        }),
        getRarityWeightAtIndex: (idx, weights) => (Array.isArray(weights) ? weights[idx] : null),
        computeRaritySummary: (picks) => ({ avgRarity: picks.length }),
      },
    };
    sandbox.globalThis = sandbox;
    win.FootyUI = sandbox.FootyUI;
    win.FootyEngineKit = sandbox.FootyEngineKit;

    vm.runInNewContext(anyoneButCode, sandbox);
    domListeners.forEach((fn) => fn());

    return {
      getEl,
      localStore,
      modalShows,
      recordedResults,
      setSelected: (item) => {
        selectedItem = item;
        getEl('guess-input').value = item ? item.Name : '';
      },
      submit: () => getEl('submit-btn').click(),
      triggerSync: (overrides) => syncCallback && syncCallback(overrides),
      triggerLastVarAccepted: (res) => lastVarAccepted && lastVarAccepted(res),
    };
  }

  // Sub-test 1a: Two homonyms with distinct player_ids; one pre-existing, one VAR-approved
  const gabrielA = { Name: 'Gabriel', player_id: '101', Nationality: 'Brazil' };
  const gabrielB = { Name: 'Gabriel', player_id: '202', Nationality: 'Spain' };
  const h = bootAnyoneBut({
    gameData: {
      excluded_player: 'Test Excluded',
      tables: [
        {
          label: 'Table 1',
          answers: ['Gabriel'],
          answer_player_ids: ['101'],
          answer_count: 1,
          rarity_weights: [0.5, 0.2],
        },
      ],
    },
    allPlayers: [gabrielA, gabrielB],
  });

  // Guess Gabriel B (not yet in table) -> wrong guess -> VAR approves Gabriel B
  h.setSelected(gabrielB);
  h.submit();
  assert.strictEqual(h.getEl('solved-count').textContent, '0');
  const varOk = h.triggerLastVarAccepted({ accepted: true, player_id: '202', table_numbers: [1] });
  assert.strictEqual(varOk, true, 'VAR approval of homonym B should succeed');

  // Now table has 2 slots (index 0: Gabriel 101 unsolved, index 1: Gabriel 202 solved)
  assert.strictEqual(h.getEl('solved-count').textContent, '1', 'Only homonym B slot is solved');
  assert.strictEqual(h.getEl('total-target-count').textContent, '2', 'Table now has 2 slots');
  assert.strictEqual(h.recordedResults.length, 0, 'Game must not end before both homonyms solved');

  const slotsWrap = h.getEl('table-slots-0');
  assert.strictEqual(slotsWrap.children.length, 2, 'Two distinct DOM slots rendered');
  assert.strictEqual(
    slotsWrap.children[0].className.includes('slot-solved'),
    false,
    'Slot 0 (Gabriel 101) must remain unsolved when only Gabriel 202 is solved'
  );
  assert.strictEqual(
    slotsWrap.children[1].className.includes('slot-solved'),
    true,
    'Slot 1 (Gabriel 202) must be marked solved'
  );

  // Verify saved progress persists integer slot index and answer_player_ids
  const savedMid = JSON.parse(h.localStore['footy_v2_anyone_but_progress_77']);
  assert.deepStrictEqual(
    savedMid.solvedAnswers['0'],
    [1],
    'solvedAnswers stores integer slot index'
  );
  assert.deepStrictEqual(
    savedMid.tables[0].answer_player_ids,
    ['101', '202'],
    'buildState persists answer_player_ids'
  );

  // Now solve Gabriel A -> slot 0 solved -> 2/2 -> triggers endGame(true)!
  h.setSelected(gabrielA);
  h.submit();
  assert.strictEqual(h.getEl('solved-count').textContent, '2', 'Both homonym slots solved');
  assert.strictEqual(h.recordedResults.length, 1, 'endGame(true) must fire once board is full');
  assert.strictEqual(h.recordedResults[0].won, true, 'Outcome must be a full win');
  assert.strictEqual(h.modalShows.length, 1, 'Win modal must be displayed');

  // Sub-test 1b: Legacy localStorage snapshot with raw display name strings migrates cleanly
  const legacyProgress = {
    solvedAnswers: { 0: ['Gabriel'] },
    guessedPlayers: ['101'],
    hints: ['0_Gabriel'],
    lives: 4,
    wrongGuesses: [],
    tables: [
      { label: 'Table 1', answers: ['Gabriel', 'Gabriel'], answer_player_ids: ['101', '202'] },
    ],
  };
  const hLegacy = bootAnyoneBut({
    gameData: {
      excluded_player: 'Test Excluded',
      tables: [
        {
          label: 'Table 1',
          answers: ['Gabriel', 'Gabriel'],
          answer_player_ids: ['101', '202'],
          answer_count: 2,
        },
      ],
    },
    allPlayers: [gabrielA, gabrielB],
    preseedStorage: {
      footy_v2_anyone_but_progress_77: JSON.stringify(legacyProgress),
    },
  });

  assert.strictEqual(
    hLegacy.getEl('solved-count').textContent,
    '1',
    'Legacy snapshot with name string migrates to 1 solved slot'
  );
  const legacySlots = hLegacy.getEl('table-slots-0');
  assert.strictEqual(
    legacySlots.children[0].className.includes('slot-solved'),
    true,
    'Legacy name migrates to first unsolved matching slot (index 0)'
  );
  assert.strictEqual(
    legacySlots.children[1].className.includes('slot-solved'),
    false,
    'Second homonym slot (index 1) remains unsolved after migrating single legacy string'
  );

  // Solving second homonym after legacy hydration completes the game
  hLegacy.setSelected(gabrielB);
  hLegacy.submit();
  assert.strictEqual(hLegacy.getEl('solved-count').textContent, '2');
  assert.strictEqual(hLegacy.recordedResults.length, 1);
  assert.strictEqual(hLegacy.recordedResults[0].won, true);

  console.log('PASS: Test 1 (anyone_but.js homonym VAR slots + legacy snapshot migration)');
})();

// ============================================================================
// TEST 2: this_and_that.js — boot-synced & VAR overrides survive exitToSolo
//         while Pass and Play remains isolated
// ============================================================================
(function testThisAndThatExitToSoloOverrideRetention() {
  const registry = {};
  const getEl = (id) => {
    if (!registry[id]) registry[id] = createMockElement(id, 'div', registry);
    return registry[id];
  };
  let pnpActive = false;
  let syncCallback = null;
  let pnpAdapterFactory = null;
  let lastVarAccepted = null;
  let selectedItem = null;
  const localStore = {};

  const initialGameData = {
    category: 'club_club',
    statement_a: 'Played for Club A',
    statement_b: 'Played for Club B',
    total_answers: 2,
    answer_names: ['Alpha One', 'Beta Two'],
    valid_player_ids: [null, '200'],
    answer_details: [],
  };

  const win = {
    location: {
      pathname: '/games/this_and_that.html',
      search: '',
      href: 'https://playmaker.best/games/this_and_that.html',
    },
    addEventListener: () => {},
  };

  const sandbox = {
    window: win,
    location: win.location,
    console: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    setTimeout: (fn) => (typeof fn === 'function' ? fn() : 0),
    clearTimeout: () => {},
    Date,
    Math,
    JSON,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Set,
    Map,
    RegExp,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    DAILY_THISANDTHAT_GAME: JSON.parse(JSON.stringify(initialGameData)),
    ALL_PLAYERS: [
      { Name: 'Alpha One', player_id: '100', Nationality: 'Spain' },
      { Name: 'Beta Two', player_id: '200', Nationality: 'France' },
      { Name: 'Cloud Override', player_id: '300', Nationality: 'Brazil' },
      { Name: 'Var Override', player_id: '400', Nationality: 'Argentina' },
      { Name: 'PnP Exclusive', player_id: '999', Nationality: 'Germany' },
    ],
    PUZZLE_NUMBER: 55,
    PUZZLE_ID: 55,
    IS_BACK_IN_TIME: false,
    MAX_BACK_DAYS: 7,
    document: {
      readyState: 'complete',
      documentElement: { lang: 'en', style: { setProperty: () => {} } },
      body: createMockElement('body', 'body', registry),
      getElementById: getEl,
      createElement: (tag) =>
        createMockElement(`dyn_${Math.random().toString(36).slice(2)}`, tag, registry),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    localStorage: {
      getItem: (k) => (k in localStore ? localStore[k] : null),
      setItem: (k, v) => {
        localStore[k] = String(v);
      },
      removeItem: (k) => {
        delete localStore[k];
      },
    },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    FootyI18n: {
      t: (_k, fb) => (typeof fb === 'string' ? fb : ''),
      tr: (_k, fb) => fb,
      isSpanish: () => false,
      getLang: () => 'en',
      translateCountry: (c) => c || '',
    },
    FootyUI: {
      normalizeStr: realFootyUI.normalizeStr,
      isPlayerMatch: realFootyUI.isPlayerMatch,
      resolveOverridePlayerId: realFootyUI.resolveOverridePlayerId,
      upsertOverridePlayer: realFootyUI.upsertOverridePlayer,
      isSpanishLocale: () => false,
      toast: () => {},
      showFeedback: (opts) => {
        if (opts && opts.onVarAccepted) lastVarAccepted = opts.onVarAccepted;
      },
      initGameNote: () => {},
      initDayNavigation: () => {},
      initGameSuggestions: () => {},
      buildBackInTimeLinks: () => [],
      bootGamePermalink: (opts, cb) => {
        cb({
          gameData: opts.embeddedData,
          puzzleNum: opts.embeddedPuzzleNum,
          puzzleId: opts.embeddedPuzzleId,
          isBackInTime: false,
          dayOffset: 0,
        });
      },
      syncPuzzleOverrides: (_gid, _pid, cb) => {
        syncCallback = cb;
      },
      FootyDropdown: function () {
        return {
          getSelected: () => selectedItem,
          clearSelection: () => {
            selectedItem = null;
          },
          reset: () => {
            selectedItem = null;
            getEl('guess-input').value = '';
          },
          setData: () => {},
        };
      },
      FootyLives: function (opts) {
        let lives = opts.initial || 5;
        return {
          get: () => lives,
          set: (v) => {
            lives = v;
          },
          lose: () => {
            lives = Math.max(0, lives - 1);
            return lives;
          },
          add: (n) => {
            lives += n;
          },
        };
      },
      FootyWrongGuesses: function () {
        let list = [];
        return {
          add: (item, opts) => {
            list.push(item);
            if (opts && opts.onVarAccepted) lastVarAccepted = opts.onVarAccepted;
          },
          has: () => false,
          delete: () => {},
          clear: () => {
            list = [];
          },
          getAll: () => list.slice(),
          restore: () => {},
          refreshVarButtons: () => {},
        };
      },
      FootyModal: function () {
        return { show: () => {} };
      },
      FootyStorage: function () {
        return {
          saveProgress: () => {},
          loadProgress: () => null,
          clearProgress: () => {},
          getResult: () => null,
          recordResult: () => ({ streak: 1 }),
        };
      },
    },
    FootyEngineKit: {
      onReady: (fn) => fn(),
      isPassAndPlayActive: () => pnpActive,
      getLeagueScope: () => '',
      bindPassAndPlay: (factory) => {
        pnpAdapterFactory = factory;
      },
      bindGuessEnter: () => {},
      bindGiveUpButton: () => {},
      writeJsonStorage: () => {},
      readJsonStorage: () => null,
      createPersistenceLifecycle: () => ({
        save: () => {},
        restore: () => {},
        checkPlayed: () => false,
        hydrate: () => false,
      }),
      createStandardUI: (opts) => ({
        storage: new sandbox.FootyUI.FootyStorage(opts.gameId),
        wrongGuesses: new sandbox.FootyUI.FootyWrongGuesses(),
        livesCtrl: new sandbox.FootyUI.FootyLives(opts.lives),
        modal: new sandbox.FootyUI.FootyModal(),
      }),
    },
  };
  sandbox.globalThis = sandbox;
  win.FootyUI = sandbox.FootyUI;
  win.FootyEngineKit = sandbox.FootyEngineKit;

  const pnpCode = fs.readFileSync(
    path.join(__dirname, '..', 'games', 'footy-pass-and-play.js'),
    'utf8'
  );
  vm.runInNewContext(pnpCode, sandbox);
  const loadedPnp = win.FootyPassAndPlay || sandbox.FootyPassAndPlay;
  win.FootyPassAndPlay = loadedPnp;
  sandbox.FootyPassAndPlay = loadedPnp;

  vm.runInNewContext(thisAndThatCode, sandbox);

  assert.strictEqual(typeof syncCallback, 'function', 'syncPuzzleOverrides must register callback');
  assert.strictEqual(typeof pnpAdapterFactory, 'function', 'bindPassAndPlay must register factory');

  // 1. Boot-synced cloud overrides arrive on Solo puzzle:
  //    - Backfills player_id '100' onto existing 'Alpha One'
  //    - Appends new 'Cloud Override' with player_id '300'
  syncCallback([
    { player_name: 'Alpha One', player_id: '100' },
    { player_name: 'Cloud Override', player_id: '300' },
  ]);

  assert.strictEqual(getEl('total-count').textContent, '3', 'Solo total-count updated to 3');
  assert.strictEqual(
    sandbox.DAILY_THISANDTHAT_GAME.answer_names.includes('Cloud Override'),
    true,
    'initialPuzzleData.answer_names includes boot-synced override'
  );
  assert.strictEqual(
    sandbox.DAILY_THISANDTHAT_GAME.valid_player_ids[0],
    '100',
    'initialPuzzleData.valid_player_ids backfilled for Alpha One'
  );
  assert.strictEqual(
    sandbox.DAILY_THISANDTHAT_GAME.valid_player_ids[2],
    '300',
    'initialPuzzleData.valid_player_ids includes Cloud Override player_id'
  );
  assert.strictEqual(
    sandbox.DAILY_THISANDTHAT_GAME.total_answers,
    3,
    'initialPuzzleData.total_answers updated to 3'
  );

  // 2. Also approve a Solo VAR override via handleVarApproved
  selectedItem = { Name: 'Var Override', player_id: '400', Nationality: 'Argentina' };
  getEl('guess-input').value = 'Var Override';
  getEl('submit-btn').click();
  assert.strictEqual(typeof lastVarAccepted, 'function', 'Wrong guess registers VAR callback');
  lastVarAccepted({
    accepted: true,
    player_id: '400',
    reason: 'Verified career appearances for both clubs.',
    statement_a_evidence: 'Played 25 matches for Club A',
    statement_b_evidence: 'Played 30 matches for Club B',
  });
  assert.strictEqual(
    getEl('total-count').textContent,
    '4',
    'Solo total-count updated to 4 after VAR'
  );
  assert.strictEqual(
    sandbox.DAILY_THISANDTHAT_GAME.answer_names.includes('Var Override'),
    true,
    'initialPuzzleData.answer_names includes VAR-approved override'
  );

  // 3. Enter Pass and Play with an isolated puzzle
  const adapter = pnpAdapterFactory();
  pnpActive = true;
  adapter.resetBoardForMatch(
    {
      category: 'club_club',
      statement_a: 'PnP A',
      statement_b: 'PnP B',
      total_answers: 1,
      answer_names: ['PnP Exclusive'],
      valid_player_ids: ['999'],
      answer_details: [],
    },
    { puzzleId: 'pnp_999', puzzleNum: 999 }
  );
  assert.strictEqual(getEl('total-count').textContent, '1', 'PnP board has 1 answer');

  // Verify PnP data did NOT leak into initialPuzzleData
  assert.strictEqual(
    sandbox.DAILY_THISANDTHAT_GAME.answer_names.includes('PnP Exclusive'),
    false,
    'PnP puzzle must remain isolated from initialPuzzleData'
  );

  // 4. Exit Pass and Play back to Solo
  pnpActive = false;
  adapter.exitToSolo();

  assert.strictEqual(
    getEl('total-count').textContent,
    '4',
    'exitToSolo retains all boot-synced and VAR-approved overrides (4 answers)'
  );
  assert.strictEqual(
    getEl('answers-grid').children.length,
    4,
    'Answers grid rebuilds all 4 cards after exitToSolo'
  );

  // Verify Cloud Override is still guessable on Solo board after exitToSolo
  selectedItem = { Name: 'Cloud Override', player_id: '300', Nationality: 'Brazil' };
  getEl('guess-input').value = 'Cloud Override';
  getEl('submit-btn').click();
  assert.strictEqual(
    getEl('found-count').textContent,
    '1',
    'Boot-synced Cloud Override remains solvable after exitToSolo'
  );

  console.log('PASS: Test 2 (this_and_that.js exitToSolo retains overrides & isolates PnP)');
})();

// ============================================================================
// TEST 3: footy-top10-engine.js — eviction recomputes score & #score-counter,
//         calls saveCurrentProgress(), and setRowPlayerName avoids innerHTML
// ============================================================================
(function testTop10EvictionScoreAndSafeVarName() {
  const registry = {};
  const innerHtmlWrites = [];
  const elOpts = {
    onInnerHtmlSet: (el, val) => {
      if (
        el &&
        (el.classList.contains('player-name') || String(val).includes('var-approved-badge'))
      ) {
        innerHtmlWrites.push({ id: el.id, val });
      }
    },
  };
  const getEl = (id) => {
    if (!registry[id]) registry[id] = createMockElement(id, 'div', registry, elOpts);
    return registry[id];
  };

  let syncCallback = null;
  let saveCalls = 0;
  let savedState = null;
  let selectedItem = null;
  const domListeners = [];

  const scorers = [];
  const allPlayers = [];
  for (let i = 1; i <= 10; i++) {
    const p = {
      player_id: String(1000 + i),
      player_name: `Player ${i}`,
      club_name: 'Club X',
      goals: 30 - i,
      appearances: 20,
      nationality: 'Spain',
    };
    scorers.push(p);
    allPlayers.push({ Name: p.player_name, player_id: p.player_id, Nationality: p.nationality });
  }
  const xssName = '<img src=x onerror=alert(1)>';
  allPlayers.push({ Name: xssName, player_id: '9001', Nationality: 'Brazil' });

  const sandbox = {
    location: {
      pathname: '/games/top_scorers.html',
      search: '',
      href: 'https://playmaker.best/games/top_scorers.html',
    },
    addEventListener: () => {},
    navigator: { userAgent: 'node-test' },
    URL,
    URLSearchParams,
    console: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    setTimeout: (fn) => (typeof fn === 'function' ? fn() : 0),
    clearTimeout: () => {},
    requestAnimationFrame: (fn) => fn(),
    Date,
    Math,
    JSON,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Set,
    Map,
    RegExp,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    DAILY_SCORERS_GAME: {
      name: 'La Liga 2024',
      scorers,
    },
    ALL_PLAYERS: allPlayers,
    PUZZLE_NUMBER: 88,
    PUZZLE_ID: 88,
    IS_BACK_IN_TIME: false,
    MAX_BACK_DAYS: 7,
    GAME_NOTE: '',
    document: {
      readyState: 'loading',
      documentElement: { lang: 'en', style: { setProperty: () => {} } },
      head: createMockElement('head', 'head', registry, elOpts),
      body: createMockElement('body', 'body', registry, elOpts),
      getElementById: getEl,
      createElement: (tag) =>
        createMockElement(`dyn_${Math.random().toString(36).slice(2)}`, tag, registry, elOpts),
      createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
      createDocumentFragment: () => createMockElement('frag', 'div', registry, elOpts),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: (ev, fn) => {
        if (ev === 'DOMContentLoaded') domListeners.push(fn);
      },
      removeEventListener: () => {},
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  vm.runInNewContext(footyI18nCode, sandbox);
  vm.runInNewContext(footyUiCode, sandbox);
  vm.runInNewContext(footyEngineKitCode, sandbox);

  // Override syncPuzzleOverrides, bootGamePermalink, FootyDropdown, and FootyStorage on FootyUI
  sandbox.FootyUI.bootGamePermalink = (opts, cb) => {
    cb({
      gameData: opts.embeddedData,
      puzzleNum: opts.embeddedPuzzleNum,
      puzzleId: opts.embeddedPuzzleId,
      isBackInTime: false,
      dayOffset: 0,
    });
  };
  sandbox.FootyUI.initDayNavigation = () => {};
  sandbox.FootyUI.initGameNote = () => {};
  sandbox.FootyUI.initGameSuggestions = () => {};
  sandbox.FootyUI.syncPuzzleOverrides = (_gid, _pid, cb) => {
    syncCallback = cb;
  };
  sandbox.FootyUI.toast = () => {};
  sandbox.FootyUI.scrollToElement = () => {};
  sandbox.FootyUI.FootyDropdown = function () {
    return {
      getSelected: () => selectedItem,
      clearSelection: () => {
        selectedItem = null;
      },
      reset: () => {
        selectedItem = null;
        getEl('guess-input').value = '';
      },
      setData: () => {},
    };
  };
  const OrigStorage = sandbox.FootyUI.FootyStorage;
  sandbox.FootyUI.FootyStorage = function (gid) {
    const inst = new OrigStorage(gid);
    inst.saveInProgress = (_pNum, state) => {
      saveCalls++;
      savedState = JSON.parse(JSON.stringify(state));
    };
    inst.loadInProgress = () => null;
    inst.getResult = () => null;
    return inst;
  };

  vm.runInNewContext(footyTop10Code, sandbox);
  vm.runInNewContext(topScorersCode, sandbox);
  domListeners.forEach((fn) => fn());

  // 1. Player guesses the 10th-place player (Player 10, 20 goals)
  selectedItem = { Name: 'Player 10', player_id: '1010', Nationality: 'Spain' };
  getEl('guess-input').value = 'Player 10';
  getEl('submit-btn').click();

  assert.strictEqual(
    getEl('score-counter').textContent,
    '1',
    'Score is 1 after guessing 10th place'
  );
  const saveCallsBeforeSync = saveCalls;

  // 2. Cloud override inserts a higher-ranked VAR player with HTML-like name (35 goals), evicting Player 10!
  syncCallback([
    {
      player_name: xssName,
      player_id: '9001',
      goals: 35,
      club: 'Real Test',
      reason: 'VAR verified',
    },
  ]);

  assert.strictEqual(
    getEl('score-counter').textContent,
    '0',
    'Score counter must drop to 0 immediately when guessed 10th-place player is evicted'
  );
  assert.ok(
    saveCalls > saveCallsBeforeSync,
    'saveCurrentProgress() must be called when a guessed item is evicted'
  );
  assert.strictEqual(savedState.score, 0, 'Persisted progress must reflect recomputed score 0');

  // 3. Guess the newly inserted VAR player with XSS payload name -> verify safe DOM textContent rendering
  selectedItem = { Name: xssName, player_id: '9001', Nationality: 'Brazil' };
  getEl('guess-input').value = xssName;
  getEl('submit-btn').click();

  assert.strictEqual(
    getEl('score-counter').textContent,
    '1',
    'Score increments to 1 for VAR player'
  );
  assert.strictEqual(
    innerHtmlWrites.length,
    0,
    'setRowPlayerName must never write innerHTML for VAR player names'
  );

  const row0 = getEl('row-0');
  const nameEl = row0.querySelector('.player-name');
  const badgeEl = nameEl.querySelector('.var-approved-badge');
  assert.ok(badgeEl && badgeEl.textContent === 'VAR', 'VAR badge element rendered via DOM API');
  assert.strictEqual(
    nameEl.textContent.includes(xssName),
    true,
    'Raw XSS string rendered safely as textContent'
  );

  console.log('PASS: Test 3 (footy-top10-engine.js eviction score recomputation + safe VAR DOM)');
})();

// ============================================================================
// TEST 4: top_scorers.js — parseCloudOverride resolves homonyms by ov.player_id
//         first and includes player_id in poolEntry
// ============================================================================
(function testTopScorersParseCloudOverridePlayerId() {
  let capturedConfig = null;
  const win = {
    location: {
      pathname: '/games/top_scorers.html',
      search: '',
      href: 'https://playmaker.best/games/top_scorers.html',
    },
    addEventListener: () => {},
  };
  const sandbox = {
    window: win,
    location: win.location,
    console: { log: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    FootyUI: {
      normalizeStr: realFootyUI.normalizeStr,
      FootyCatalog: { findCached: () => null },
      bootGamePermalink: (opts, cb) => {
        cb({
          gameData: opts.embeddedData,
          puzzleNum: opts.embeddedPuzzleNum,
          puzzleId: opts.embeddedPuzzleId,
          isBackInTime: false,
          dayOffset: 0,
        });
      },
    },
    FootyI18n: {
      tr: (_k, fb) => fb,
      isSpanish: () => false,
    },
    FootyTop10: {
      init: (cfg) => {
        capturedConfig = cfg;
      },
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(topScorersCode, sandbox);

  assert.ok(capturedConfig && typeof capturedConfig.parseCloudOverride === 'function');

  const activeGameData = {
    name: 'Serie A 2024',
    scorers: [{ player_name: 'Tenth Place', goals: 12 }],
  };
  const allPlayersPool = [
    { Name: 'Wanderson', player_id: '111', Nationality: 'Brazil' },
    { Name: 'Wanderson', player_id: '222', Nationality: 'Belgium' },
  ];

  // 1. Override specifies player_id '222' -> must select the Belgian Wanderson, NOT the first Brazilian one
  const parsedById = capturedConfig.parseCloudOverride(
    { player_name: 'Wanderson', player_id: '222', goals: 18, club: 'Inter' },
    activeGameData,
    allPlayersPool
  );
  assert.ok(parsedById, 'parseCloudOverride must return parsed object');
  assert.strictEqual(
    parsedById.record.nationality,
    'Belgium',
    'parseCloudOverride must resolve homonym nationality from matching ov.player_id'
  );
  assert.strictEqual(parsedById.record.player_id, '222');
  assert.strictEqual(
    parsedById.poolEntry.player_id,
    '222',
    'poolEntry must include resolved player_id'
  );
  assert.strictEqual(parsedById.poolEntry.Nationality, 'Belgium');

  // 2. Fallback when ov.player_id is omitted -> resolves by normalized playerName
  const parsedByName = capturedConfig.parseCloudOverride(
    { player_name: 'Wanderson', goals: 15, club: 'Milan' },
    activeGameData,
    allPlayersPool
  );
  assert.ok(parsedByName);
  assert.strictEqual(parsedByName.record.nationality, 'Brazil');
  assert.strictEqual(parsedByName.record.player_id, '111');
  assert.strictEqual(parsedByName.poolEntry.player_id, '111');

  console.log('PASS: Test 4 (top_scorers.js parseCloudOverride player_id homonym lookup)');
})();
