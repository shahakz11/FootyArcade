/**
 * tests/test_top_scorers_player_id.js
 *
 * Unit tests verifying:
 * 1. Top Scorers tracks guessedPlayers, manuallyRevealed, and revealedHints by player_id.
 * 2. Two same-name homonym players (two Wandersons with distinct player_ids) can both be
 *    guessed separately to reach the 10/10 win state without false duplicate blocks.
 * 3. Guessing the same player_id twice is blocked as a duplicate guess.
 * 4. Guessing a third homonym not on the board loses a life without blocking valid homonyms.
 * 5. restoreInProgressState preserves backward compatibility with legacy localStorage saves
 *    storing player_name strings as well as modern player_id keys.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const templateHtml = fs.readFileSync(
  path.join(__dirname, '..', 'templates', 'top_scorers_template.html'),
  'utf8'
);
const footyI18nCode = fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-i18n.js'), 'utf8');
const footyUiCode = fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-ui.js'), 'utf8');
const footyTop10EngineCode = fs.readFileSync(
  path.join(__dirname, '..', 'games', 'footy-top10-engine.js'),
  'utf8'
);

// Verify template loads externalized Top Scorers engine and read engine source
assert(
  templateHtml.includes('engines/top_scorers.min.js?v='),
  'top_scorers_template.html must load versioned engines/top_scorers.min.js'
);
const mainScript = fs.readFileSync(
  path.join(__dirname, '..', 'src', 'engines', 'top_scorers.js'),
  'utf8'
);
assert(
  mainScript.includes('FootyTop10.init(') && mainScript.includes("gameId: 'top_scorers'"),
  'Could not locate FootyTop10.init for top_scorers in src/engines/top_scorers.js'
);

function createMockElement(id, tagName = 'div') {
  const classes = new Set();
  const children = [];
  const attrs = {};
  const listeners = {};
  let text = '';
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
      (str || '')
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    get textContent() {
      return text;
    },
    set textContent(val) {
      text = String(val);
      if (val === '') children.length = 0;
    },
    innerHTML: '',
    children,
    appendChild: (child) => {
      children.push(child);
      if (child && child.id) elementRegistry[child.id] = child;
      return child;
    },
    insertBefore: (child) => {
      children.unshift(child);
      if (child && child.id) elementRegistry[child.id] = child;
      return child;
    },
    querySelector: (sel) => {
      if (sel === '.player-name')
        return findByClass(el, 'player-name') || createMockElement('player-name');
      if (sel === '.redacted-box')
        return findByClass(el, 'redacted-box') || createMockElement('redacted-box');
      return createMockElement(`sub_${sel}`);
    },
    querySelectorAll: () => [],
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
    click: () => {
      (listeners.click || []).forEach((fn) =>
        fn({ preventDefault: () => {}, stopPropagation: () => {} })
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

let elementRegistry = {};

function createHarness(gameData, allPlayers, preseedLocalStorage = {}) {
  elementRegistry = {};
  const getEl = (id) => {
    if (!elementRegistry[id]) elementRegistry[id] = createMockElement(id);
    return elementRegistry[id];
  };

  const domListeners = {};
  const toasts = [];
  const modalShows = [];

  const localStore = { ...preseedLocalStorage };
  const sessionStore = {};

  const sandbox = {
    console,
    setTimeout: (fn) => fn(),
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
    Error,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    DAILY_SCORERS_GAME: JSON.parse(JSON.stringify(gameData)),
    ALL_PLAYERS: JSON.parse(JSON.stringify(allPlayers)),
    PUZZLE_NUMBER: 236,
    PUZZLE_ID: 236,
    IS_BACK_IN_TIME: false,
    MAX_BACK_DAYS: 7,
    GAME_NOTE: '',
    document: {
      documentElement: { lang: 'en', style: { setProperty: () => {} } },
      body: createMockElement('body'),
      scripts: [],
      getElementById: getEl,
      createElement: (tag) => createMockElement(`dyn_${Math.random().toString(36).slice(2)}`, tag),
      createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
      createDocumentFragment: () => createMockElement('frag'),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: (ev, fn) => {
        (domListeners[ev] = domListeners[ev] || []).push(fn);
      },
      removeEventListener: () => {},
    },
    window: {
      location: {
        href: 'https://playmaker.best/games/top_scorers.html',
        pathname: '/games/top_scorers.html',
        hostname: 'playmaker.best',
        search: '',
      },
      open: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    },
    location: {
      href: 'https://playmaker.best/games/top_scorers.html',
      pathname: '/games/top_scorers.html',
      hostname: 'playmaker.best',
      search: '',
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
    sessionStorage: {
      getItem: (k) => (k in sessionStore ? sessionStore[k] : null),
      setItem: (k, v) => {
        sessionStore[k] = String(v);
      },
      removeItem: (k) => {
        delete sessionStore[k];
      },
    },
    navigator: { userAgent: 'node-test' },
    fetch: async () => ({ ok: false, json: async () => ({}) }),
  };
  sandbox.window.localStorage = sandbox.localStorage;
  sandbox.window.sessionStorage = sandbox.sessionStorage;
  sandbox.window.document = sandbox.document;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(footyI18nCode, sandbox);
  sandbox.FootyI18n = sandbox.window.FootyI18n;
  vm.runInContext(footyUiCode, sandbox);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-permalink.js'), 'utf8'),
    sandbox
  );
  sandbox.FootyUI = sandbox.window.FootyUI;
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-engine-kit.js'), 'utf8'),
    sandbox
  );
  sandbox.FootyEngineKit = sandbox.window.FootyEngineKit;
  vm.runInContext(footyTop10EngineCode, sandbox);
  sandbox.FootyTop10 = sandbox.window.FootyTop10;

  // Spy on toast and modal.show
  const origToast = sandbox.FootyUI.toast;
  sandbox.FootyUI.toast = (msg, type, opts) => {
    toasts.push({ msg, type });
    if (origToast) origToast(msg, type, opts);
  };
  sandbox.FootyUI.showFeedback = () => {};
  sandbox.FootyUI.trackGuess = () => {};
  sandbox.FootyUI.trackHint = () => {};
  sandbox.FootyUI.syncPuzzleOverrides = null;

  // Expose internal state helpers via the shared FootyTop10 engine instance
  const instrumentedScript =
    mainScript +
    `
        this.__testHooks = {
            getState: () => window.__footyTop10Instance.getState(),
            getControls: () => window.__footyTop10Instance.getControls(),
            selectAndSubmit: async (playerObj) => {
                const input = document.getElementById('guess-input');
                input.value = playerObj.Name;
                const { dropdown } = window.__footyTop10Instance.getControls();
                dropdown.getSelected = () => playerObj;
                await window.__footyTop10Instance.submitGuess();
            },
            typeAndSubmit: async (text) => {
                const input = document.getElementById('guess-input');
                input.value = text;
                const { dropdown } = window.__footyTop10Instance.getControls();
                dropdown.getSelected = () => null;
                await window.__footyTop10Instance.submitGuess();
            },
            getModalCalls: () => modalShows,
        };
    `;
  sandbox.modalShows = modalShows;
  vm.runInContext(instrumentedScript, sandbox);

  // Trigger DOMContentLoaded
  (domListeners.DOMContentLoaded || []).forEach((fn) => fn());

  // Spy on modal.show after DOMContentLoaded instantiated modal
  vm.runInContext(
    `
        const _modal = window.__footyTop10Instance.getControls().modal;
        const _origModalShow = _modal.show.bind(_modal);
        _modal.show = (opts) => { modalShows.push(opts); _origModalShow(opts); };
    `,
    sandbox
  );

  return {
    hooks: sandbox.__testHooks,
    toasts,
    modalShows,
    localStore,
    getEl,
  };
}

const homonymBoard = {
  name: 'Krasnodar (2012–2026)',
  scorers: [
    {
      player_id: 1001,
      player_name: 'Ari',
      club_name: 'Krasnodar',
      goals: 9,
      appearances: 27,
      nationality: 'Russia',
    },
    {
      player_id: 1002,
      player_name: 'Fedor Smolov',
      club_name: 'Krasnodar',
      goals: 5,
      appearances: 14,
      nationality: 'Russia',
    },
    {
      player_id: 1003,
      player_name: 'Viktor Claesson',
      club_name: 'Krasnodar',
      goals: 5,
      appearances: 19,
      nationality: 'Sweden',
    },
    {
      player_id: 1004,
      player_name: 'Marcus Berg',
      club_name: 'Krasnodar',
      goals: 4,
      appearances: 11,
      nationality: 'Sweden',
    },
    {
      player_id: 236202,
      player_name: 'Wanderson',
      club_name: 'Krasnodar',
      goals: 4,
      appearances: 14,
      nationality: 'Brazil',
    },
    {
      player_id: 1006,
      player_name: 'Joãozinho',
      club_name: 'Krasnodar',
      goals: 4,
      appearances: 15,
      nationality: 'Russia',
    },
    {
      player_id: 1007,
      player_name: 'Shapi Suleymanov',
      club_name: 'Krasnodar',
      goals: 4,
      appearances: 22,
      nationality: 'Russia',
    },
    {
      player_id: 1008,
      player_name: 'Pavel Mamaev',
      club_name: 'Krasnodar',
      goals: 2,
      appearances: 17,
      nationality: 'Russia',
    },
    {
      player_id: 130535,
      player_name: 'Wanderson',
      club_name: 'Krasnodar',
      goals: 2,
      appearances: 19,
      nationality: 'Brazil',
    },
    {
      player_id: 1010,
      player_name: 'Ricardo Laborde',
      club_name: 'Krasnodar',
      goals: 2,
      appearances: 21,
      nationality: 'Colombia',
    },
  ],
};

const catalogPlayers = [
  ...homonymBoard.scorers.map((s) => ({
    player_id: s.player_id,
    Name: s.player_name,
    Nationality: s.nationality,
    Position: s.player_id === 236202 ? 'Attack' : s.player_id === 130535 ? 'Midfield' : 'Attack',
    MarketValue: 5000000,
  })),
  {
    player_id: 214144,
    Name: 'Wanderson',
    Nationality: 'Brazil',
    Position: 'Defender',
    MarketValue: 0,
  },
];

(async () => {
  console.log('=== Testing Top Scorers player_id slot tracking & legacy restore ===');

  // Test 1: Solve both Wanderson homonyms and reach 10/10 win state
  {
    const env = createHarness(homonymBoard, catalogPlayers);

    // Wrong homonym Wanderson (Defender, player_id 214144) loses a life but must NOT block valid Wandersons
    await env.hooks.selectAndSubmit({
      player_id: 214144,
      Name: 'Wanderson',
      Nationality: 'Brazil',
      Position: 'Defender',
    });
    assert.strictEqual(env.hooks.getState().lives, 5, 'Wrong Wanderson should lose 1 life');
    assert.strictEqual(env.hooks.getState().score, 0, 'Wrong Wanderson should not increment score');

    // Guess first valid Wanderson (Attack, player_id 236202)
    await env.hooks.selectAndSubmit({
      player_id: 236202,
      Name: 'Wanderson',
      Nationality: 'Brazil',
      Position: 'Attack',
    });
    assert.strictEqual(env.hooks.getState().score, 1, 'First valid Wanderson should solve row 4');
    assert.deepStrictEqual(env.hooks.getState().guessedPlayers, ['236202']);

    // Guessing the SAME Wanderson (236202) again must trigger duplicate toast and not solve row 8
    const toastCountBefore = env.toasts.length;
    await env.hooks.selectAndSubmit({
      player_id: 236202,
      Name: 'Wanderson',
      Nationality: 'Brazil',
      Position: 'Attack',
    });
    assert.strictEqual(
      env.hooks.getState().score,
      1,
      'Duplicate Wanderson 236202 must not increment score'
    );
    assert.strictEqual(
      env.toasts.length,
      toastCountBefore + 1,
      'Duplicate Wanderson 236202 must show toast'
    );
    assert(env.toasts[env.toasts.length - 1].msg.includes('already guessed'));

    // Guess second valid Wanderson (Midfield, player_id 130535) — must succeed!
    await env.hooks.selectAndSubmit({
      player_id: 130535,
      Name: 'Wanderson',
      Nationality: 'Brazil',
      Position: 'Midfield',
    });
    assert.strictEqual(env.hooks.getState().score, 2, 'Second valid Wanderson should solve row 8');
    assert.deepStrictEqual(env.hooks.getState().guessedPlayers.sort(), ['130535', '236202']);

    // Solve the remaining 8 players to reach 10/10 GOLDEN BOOT win state
    for (const s of homonymBoard.scorers) {
      if (s.player_id === 236202 || s.player_id === 130535) continue;
      await env.hooks.selectAndSubmit({
        player_id: s.player_id,
        Name: s.player_name,
        Nationality: s.nationality,
      });
    }
    const finalState = env.hooks.getState();
    assert.strictEqual(finalState.score, 10, 'Final score must reach 10/10');
    assert.strictEqual(finalState.gameOver, true, 'Game must end on 10/10');
    assert.strictEqual(env.modalShows.length, 1, 'Win modal must be shown');
    assert.strictEqual(env.modalShows[0].won, true, 'Modal must indicate a win');
    assert.strictEqual(env.modalShows[0].title, 'GOLDEN BOOT');
    console.log('  ✓ Test 1 passed: Both Wanderson homonyms solved cleanly to 10/10 win state');
  }

  // Test 2: Legacy localStorage save storing player_name strings restores cleanly
  {
    const todayStr = new Date().toISOString().slice(0, 10);
    const legacySave = {
      puzzleNum: 236,
      date: todayStr,
      state: {
        score: 2,
        lives: 5,
        guessedPlayers: ['Ari', 'Fedor Smolov'],
        manuallyRevealed: [],
        revealedHints: ['Marcus Berg'],
        wrongGuesses: ['Lionel Messi'],
      },
    };
    const env = createHarness(homonymBoard, catalogPlayers, {
      footy_v2_top_scorers_inprogress: JSON.stringify(legacySave),
    });
    const state = env.hooks.getState();
    assert.strictEqual(state.score, 2);
    assert.strictEqual(state.lives, 5);
    assert.deepStrictEqual(
      state.guessedPlayers.sort(),
      ['1001', '1002'],
      'Legacy player_name entries must map to canonical player_ids'
    );
    assert.deepStrictEqual(state.revealedHints.sort(), ['1001', '1002', '1004']);
    console.log(
      '  ✓ Test 2 passed: Legacy localStorage player_name save restored cleanly to player_id keys'
    );
  }

  // Test 3: Modern localStorage save with one Wanderson player_id restores only that row
  {
    const todayStr = new Date().toISOString().slice(0, 10);
    const modernSave = {
      puzzleNum: 236,
      date: todayStr,
      state: {
        score: 1,
        lives: 6,
        guessedPlayers: ['236202'],
        manuallyRevealed: [],
        revealedHints: ['236202'],
        wrongGuesses: [],
      },
    };
    const env = createHarness(homonymBoard, catalogPlayers, {
      footy_v2_top_scorers_inprogress: JSON.stringify(modernSave),
    });
    assert.deepStrictEqual(env.hooks.getState().guessedPlayers, ['236202']);
    // Guessing the second Wanderson after restore still works
    await env.hooks.selectAndSubmit({
      player_id: 130535,
      Name: 'Wanderson',
      Nationality: 'Brazil',
      Position: 'Midfield',
    });
    assert.strictEqual(env.hooks.getState().score, 2);
    assert.deepStrictEqual(env.hooks.getState().guessedPlayers.sort(), ['130535', '236202']);
    console.log(
      '  ✓ Test 3 passed: Modern player_id save restores specific homonym row and allows guessing the other'
    );
  }

  // Test 4: Guessing a wrong homonym disables only that player_id and leaves board homonyms selectable
  {
    const env = createHarness(homonymBoard, catalogPlayers);
    const wrongWanderson = {
      player_id: 999999,
      Name: 'Wanderson',
      Nationality: 'Brazil',
      Position: 'Defender',
    };
    const validWanderson = {
      player_id: 236202,
      Name: 'Wanderson',
      Nationality: 'Brazil',
      Position: 'Attack',
    };
    await env.hooks.selectAndSubmit(wrongWanderson);
    assert.strictEqual(env.hooks.getState().lives, 5, 'Wrong homonym loses 1 life');

    const controls = env.hooks.getControls();
    assert.strictEqual(
      controls.wrongGuesses.has(wrongWanderson),
      true,
      'Guessed wrong homonym player_id must be marked used in wrongGuesses'
    );
    assert.strictEqual(
      controls.wrongGuesses.has(validWanderson),
      false,
      'Distinct valid homonym player_id must NOT be marked used in wrongGuesses'
    );

    // Selecting the valid homonym afterwards succeeds
    await env.hooks.selectAndSubmit(validWanderson);
    assert.strictEqual(env.hooks.getState().score, 1, 'Valid homonym must still be guessable');
    assert.deepStrictEqual(env.hooks.getState().guessedPlayers, ['236202']);
    console.log(
      '  ✓ Test 4 passed: Wrong homonym guess disables only its player_id and keeps distinct homonyms selectable'
    );
  }

  // Test 5: Typing a catalog player alias ("Ronaldo Nazário") without dropdown selection
  // resolves via FootyUI.resolveBoardAwarePlayer to unsolved board target Ronaldo (player_id=3140)
  {
    const aliasBoard = {
      name: 'All-Time Top Scorers',
      scorers: [
        { player_id: 3140, player_name: 'Ronaldo', nationality: 'Brazil', goals: 104 },
        { player_id: 1001, player_name: 'Ari', nationality: 'Russia', goals: 54 },
      ],
    };
    const aliasCatalog = [
      {
        player_id: 9993140,
        Name: 'Ronaldo',
        Nationality: 'Portugal',
        Position: 'Attack',
      },
      {
        player_id: 3140,
        Name: 'Ronaldo',
        Nationality: 'Brazil',
        Position: 'Attack',
        Aliases: ['Ronaldo Nazário'],
      },
      {
        player_id: 1001,
        Name: 'Ari',
        Nationality: 'Russia',
        Position: 'Attack',
      },
    ];
    const env = createHarness(aliasBoard, aliasCatalog);
    await env.hooks.typeAndSubmit('Ronaldo Nazário');
    const state = env.hooks.getState();
    assert.strictEqual(state.score, 1, 'Typed alias "Ronaldo Nazário" must solve Ronaldo (3140)');
    assert.deepStrictEqual(state.guessedPlayers, ['3140']);
    assert.strictEqual(state.lives, 6, 'Valid typed alias must not lose a life');
    console.log(
      '  ✓ Test 5 passed: Typed catalog alias "Ronaldo Nazário" resolves to board target player_id=3140'
    );
  }

  console.log('\n✅ ALL TOP SCORERS PLAYER_ID TESTS PASSED!');
})().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});
