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

  // Test 6: Tied-at-10th scorer fills unsolved cutoff slot, swaps displaced #10 back into
  // tied_valid_scorers, and accepts bonus ties with 0 life loss once cutoff slots are filled
  {
    const pl2017Board = {
      name: 'Premier League 2017/18',
      scope_type: 'season',
      competition_scope: '',
      scorers: [
        {
          player_id: 148455,
          player_name: 'Mohamed Salah',
          club_name: 'Liverpool',
          goals: 32,
          appearances: 36,
          nationality: 'Egypt',
        },
        {
          player_id: 132098,
          player_name: 'Harry Kane',
          club_name: 'Tottenham',
          goals: 30,
          appearances: 37,
          nationality: 'England',
        },
        {
          player_id: 26399,
          player_name: 'Sergio Agüero',
          club_name: 'Man City',
          goals: 21,
          appearances: 25,
          nationality: 'Argentina',
        },
        {
          player_id: 197838,
          player_name: 'Jamie Vardy',
          club_name: 'Leicester',
          goals: 20,
          appearances: 37,
          nationality: 'England',
        },
        {
          player_id: 134425,
          player_name: 'Raheem Sterling',
          club_name: 'Man City',
          goals: 18,
          appearances: 33,
          nationality: 'England',
        },
        {
          player_id: 96341,
          player_name: 'Romelu Lukaku',
          club_name: 'Man Utd',
          goals: 16,
          appearances: 34,
          nationality: 'Belgium',
        },
        {
          player_id: 131789,
          player_name: 'Roberto Firmino',
          club_name: 'Liverpool',
          goals: 15,
          appearances: 37,
          nationality: 'Brazil',
        },
        {
          player_id: 93720,
          player_name: 'Alexandre Lacazette',
          club_name: 'Arsenal',
          goals: 14,
          appearances: 32,
          nationality: 'France',
        },
        {
          player_id: 363205,
          player_name: 'Gabriel Jesus',
          club_name: 'Man City',
          goals: 13,
          appearances: 29,
          nationality: 'Brazil',
        },
        {
          player_id: 50202,
          player_name: 'Eden Hazard',
          club_name: 'Chelsea',
          goals: 12,
          appearances: 34,
          nationality: 'Belgium',
        },
      ],
      tied_valid_scorers: [
        {
          player_id: 171424,
          player_name: 'Riyad Mahrez',
          club_name: 'Leicester',
          goals: 12,
          appearances: 36,
          nationality: 'Algeria',
        },
        {
          player_id: 91845,
          player_name: 'Heung-min Son',
          club_name: 'Tottenham',
          goals: 12,
          appearances: 37,
          nationality: 'South Korea',
        },
      ],
    };
    const plCatalog = [
      { player_id: 50202, Name: 'Eden Hazard', Nationality: 'Belgium', Position: 'Attack' },
      { player_id: 171424, Name: 'Riyad Mahrez', Nationality: 'Algeria', Position: 'Attack' },
      { player_id: 91845, Name: 'Heung-min Son', Nationality: 'South Korea', Position: 'Attack' },
    ];
    const env = createHarness(pl2017Board, plCatalog);

    // Scope subtitle must stay hidden on seasonal boards
    const scopeEl = env.getEl('target-scope');
    if (scopeEl) {
      assert.strictEqual(
        scopeEl.classList.contains('hidden'),
        true,
        'Seasonal board must keep #target-scope hidden'
      );
    }

    // 1. Guess Riyad Mahrez (tied at 12 goals) -> fills #10 slot without losing a life
    await env.hooks.selectAndSubmit({
      player_id: 171424,
      Name: 'Riyad Mahrez',
      Nationality: 'Algeria',
      Position: 'Attack',
    });
    let st = env.hooks.getState();
    assert.strictEqual(st.score, 1, 'Tied #10 scorer must fill unsolved cutoff slot');
    assert.strictEqual(st.lives, 6, 'Tied #10 scorer must not lose a life');
    assert.deepStrictEqual(st.guessedPlayers, ['171424']);
    const row9 = env.getEl('row-9');
    assert.ok(row9, 'Board must render 10th row (#row-9)');
    assert.strictEqual(
      env.getEl('row-10').children.length,
      0,
      'Board must remain strictly 10 rows'
    );

    // 2. Displaced #10 (Eden Hazard) is now in tied_valid_scorers and accepted as bonus tie (0 life loss)
    await env.hooks.selectAndSubmit({
      player_id: 50202,
      Name: 'Eden Hazard',
      Nationality: 'Belgium',
      Position: 'Attack',
    });
    st = env.hooks.getState();
    assert.strictEqual(st.score, 1, 'Bonus tie must not inflate score past solved slots');
    assert.strictEqual(st.lives, 6, 'Displaced #10 guessed after slot fill must not lose a life');
    assert.ok(
      st.bonusTiedPlayers.includes('50202'),
      'Eden Hazard should be tracked in bonusTiedPlayers'
    );

    // 3. Second tied scorer (Heung-min Son) also accepted as bonus tie with 0 life loss
    await env.hooks.selectAndSubmit({
      player_id: 91845,
      Name: 'Heung-min Son',
      Nationality: 'South Korea',
      Position: 'Attack',
    });
    st = env.hooks.getState();
    assert.strictEqual(st.lives, 6, 'Heung-min Son bonus tie must not lose a life');
    assert.ok(st.bonusTiedPlayers.includes('91845'));

    // 4. Re-guessing Heung-min Son is blocked as duplicate without losing a life
    await env.hooks.selectAndSubmit({
      player_id: 91845,
      Name: 'Heung-min Son',
      Nationality: 'South Korea',
      Position: 'Attack',
    });
    assert.strictEqual(env.hooks.getState().lives, 6, 'Duplicate bonus tie must not lose a life');
    console.log(
      '  ✓ Test 6 passed: Tied-at-10th scorer swaps into cutoff slot, preserves displaced #10, and accepts bonus ties'
    );
  }

  // Test 7: Remaining live-override tied-at-10th scorers (Mohamed Salah UCL 18/19,
  // Robert Lewandowski & Harry Kane) succeed without life loss
  {
    const uclBoard = {
      name: 'UEFA Champions League 2018/19',
      scope_type: 'season',
      scorers: [
        {
          player_id: 28003,
          player_name: 'Lionel Messi',
          club_name: 'Barcelona',
          goals: 12,
          appearances: 10,
          nationality: 'Argentina',
        },
        {
          player_id: 1,
          player_name: 'Cutoff Player',
          club_name: 'Ajax',
          goals: 5,
          appearances: 10,
          nationality: 'Netherlands',
        },
      ],
      tied_valid_scorers: [
        {
          player_id: 148455,
          player_name: 'Mohamed Salah',
          club_name: 'Liverpool',
          goals: 5,
          appearances: 12,
          nationality: 'Egypt',
        },
        {
          player_id: 38253,
          player_name: 'Robert Lewandowski',
          club_name: 'Bayern Munich',
          goals: 5,
          appearances: 8,
          nationality: 'Poland',
        },
        {
          player_id: 132098,
          player_name: 'Harry Kane',
          club_name: 'Tottenham',
          goals: 5,
          appearances: 9,
          nationality: 'England',
        },
      ],
    };
    const uclCatalog = [
      { player_id: 148455, Name: 'Mohamed Salah', Nationality: 'Egypt', Position: 'Attack' },
      { player_id: 38253, Name: 'Robert Lewandowski', Nationality: 'Poland', Position: 'Attack' },
      { player_id: 132098, Name: 'Harry Kane', Nationality: 'England', Position: 'Attack' },
    ];
    const env = createHarness(uclBoard, uclCatalog);
    for (const p of uclCatalog) {
      await env.hooks.selectAndSubmit(p);
    }
    const st = env.hooks.getState();
    assert.strictEqual(
      st.score,
      1,
      'First tied scorer fills cutoff slot; others accepted as bonus ties'
    );
    assert.strictEqual(st.lives, 6, 'All live-override tied scorers must succeed with 0 life loss');
    assert.deepStrictEqual(st.guessedPlayers, ['148455']);
    assert.deepStrictEqual(st.bonusTiedPlayers.sort(), ['132098', '38253']);
    console.log(
      '  ✓ Test 7 passed: Mohamed Salah, Robert Lewandowski, and Harry Kane tied-at-cutoff guesses succeed with 0 life loss'
    );
  }

  // Test 8: Saved progress with tied scorer in guessedPlayers & bonusTiedPlayers restores cleanly
  {
    const restoreBoard = {
      name: 'Premier League 2017/18',
      scope_type: 'season',
      scorers: [
        {
          player_id: 148455,
          player_name: 'Mohamed Salah',
          club_name: 'Liverpool',
          goals: 32,
          appearances: 36,
          nationality: 'Egypt',
        },
        {
          player_id: 50202,
          player_name: 'Eden Hazard',
          club_name: 'Chelsea',
          goals: 12,
          appearances: 34,
          nationality: 'Belgium',
        },
      ],
      tied_valid_scorers: [
        {
          player_id: 171424,
          player_name: 'Riyad Mahrez',
          club_name: 'Leicester',
          goals: 12,
          appearances: 36,
          nationality: 'Algeria',
        },
        {
          player_id: 91845,
          player_name: 'Heung-min Son',
          club_name: 'Tottenham',
          goals: 12,
          appearances: 37,
          nationality: 'South Korea',
        },
      ],
    };
    const restoreCatalog = [
      { player_id: 171424, Name: 'Riyad Mahrez', Nationality: 'Algeria', Position: 'Attack' },
      { player_id: 91845, Name: 'Heung-min Son', Nationality: 'South Korea', Position: 'Attack' },
    ];
    const todayStr = new Date().toISOString().slice(0, 10);
    const savedState = {
      puzzleNum: 236,
      date: todayStr,
      state: {
        score: 1,
        lives: 6,
        guessedPlayers: ['171424'],
        bonusTiedPlayers: ['91845'],
        manuallyRevealed: [],
        revealedHints: [],
        wrongGuesses: [],
      },
    };
    const env = createHarness(restoreBoard, restoreCatalog, {
      footy_v2_top_scorers_inprogress: JSON.stringify(savedState),
    });
    const st = env.hooks.getState();
    assert.deepStrictEqual(st.guessedPlayers, ['171424']);
    assert.deepStrictEqual(st.bonusTiedPlayers, ['91845']);
    // Guessing the displaced original #10 (Eden Hazard) after restore is accepted as a bonus tie (0 life loss)
    await env.hooks.selectAndSubmit({
      player_id: 50202,
      Name: 'Eden Hazard',
      Nationality: 'Belgium',
      Position: 'Attack',
    });
    assert.strictEqual(
      env.hooks.getState().lives,
      6,
      'Displaced #10 after reload must be accepted as bonus tie'
    );
    assert.ok(env.hooks.getState().bonusTiedPlayers.includes('50202'));
    console.log(
      '  ✓ Test 8 passed: Saved progress restores tied-at-cutoff swapped slot and bonusTiedPlayers'
    );
  }

  // Test 9: Club-era board displays top-flight & UEFA scope subtitle in #target-scope
  {
    const clubEraBoard = {
      name: 'Thonon Évian Grand Genève (2012–2026)',
      scope_type: 'club_era',
      competition_scope:
        'Top-flight leagues & UEFA main tournaments only (2012/13–2025/26) · Excludes 2nd tier & domestic cups',
      scorers: [
        {
          player_id: 1001,
          player_name: 'Player One',
          club_name: 'Thonon Évian',
          goals: 20,
          appearances: 60,
          nationality: 'France',
        },
      ],
      tied_valid_scorers: [],
    };
    const env = createHarness(clubEraBoard, []);
    const scopeEl = env.getEl('target-scope');
    assert.ok(scopeEl, '#target-scope element must exist in harness');
    assert.strictEqual(
      scopeEl.classList.contains('hidden'),
      false,
      'Club-era board must display #target-scope'
    );
    assert.ok(
      scopeEl.textContent.includes('Top-flight') && scopeEl.textContent.includes('UEFA'),
      `Expected top-flight & UEFA scope copy, got: ${scopeEl.textContent}`
    );
    console.log(
      '  ✓ Test 9 passed: Club-era board renders visible top-flight & UEFA scope subtitle in #target-scope'
    );
  }

  // Test 10: Completed-board reload persists guessed tied-at-10th scorer with TIED badge
  {
    const makeBoard = () => ({
      name: 'Premier League 2017/18',
      scope_type: 'season',
      scorers: [
        {
          player_id: 148455,
          player_name: 'Mohamed Salah',
          club_name: 'Liverpool',
          goals: 32,
          appearances: 36,
          nationality: 'Egypt',
        },
        {
          player_id: 50202,
          player_name: 'Eden Hazard',
          club_name: 'Chelsea',
          goals: 12,
          appearances: 34,
          nationality: 'Belgium',
        },
      ],
      tied_valid_scorers: [
        {
          player_id: 171424,
          player_name: 'Riyad Mahrez',
          club_name: 'Leicester',
          goals: 12,
          appearances: 36,
          nationality: 'Algeria',
        },
      ],
    });
    const completedCatalog = [
      { player_id: 148455, Name: 'Mohamed Salah', Nationality: 'Egypt', Position: 'Attack' },
      { player_id: 171424, Name: 'Riyad Mahrez', Nationality: 'Algeria', Position: 'Attack' },
    ];
    const env1 = createHarness(makeBoard(), completedCatalog);
    await env1.hooks.selectAndSubmit(completedCatalog[0]);
    await env1.hooks.selectAndSubmit(completedCatalog[1]);
    assert.strictEqual(env1.hooks.getState().gameOver, true, 'Board must complete on 2/2');

    const persistedStorage = { ...env1.localStore };
    const env2 = createHarness(makeBoard(), completedCatalog, persistedStorage);
    assert.strictEqual(env2.hooks.getState().gameOver, true, 'Reloaded board must be gameOver');
    const row1 = env2.getEl('row-1');
    const collectText = (node) => {
      if (!node) return '';
      const self = node.textContent || '';
      const kids = Array.isArray(node.children) ? node.children.map(collectText).join(' ') : '';
      return `${self} ${kids}`.trim();
    };
    const row1Text = collectText(row1);
    assert.ok(
      row1Text.includes('Riyad Mahrez'),
      `Expected completed-board reload row-1 to display Riyad Mahrez, got: ${row1Text}`
    );
    assert.ok(
      row1Text.includes('TIED'),
      `Expected completed-board reload row-1 to display TIED badge, got: ${row1Text}`
    );
    console.log(
      '  ✓ Test 10 passed: Completed-board reload restores guessed tied-at-10th scorer with TIED badge'
    );
  }

  console.log('\n✅ ALL TOP SCORERS PLAYER_ID TESTS PASSED!');
})().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});
