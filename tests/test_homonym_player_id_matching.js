/**
 * tests/test_homonym_player_id_matching.js
 *
 * End-to-end unit tests verifying ID-first homonym disambiguation and legacy
 * localStorage hydration across all four upgraded game engines plus the shared
 * FootyTop10 engine fallback:
 *  1. Top Transfers (src/engines/top_transfers.js + games/footy-top10-engine.js)
 *  2. Player Chain (src/engines/player_chain.js)
 *  3. Anyone But (src/engines/anyone_but.js)
 *  4. This & That (src/engines/this_and_that.js)
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const footyI18nCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const footyUiCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const footyEngineKitCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-engine-kit.js'), 'utf8');
const footyPermalinkCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-permalink.js'), 'utf8');
const footyTop10Code = fs.readFileSync(path.join(ROOT, 'games', 'footy-top10-engine.js'), 'utf8');
const topTransfersCode = fs.readFileSync(
  path.join(ROOT, 'src', 'engines', 'top_transfers.js'),
  'utf8'
);
const playerChainCode = fs.readFileSync(
  path.join(ROOT, 'src', 'engines', 'player_chain.js'),
  'utf8'
);
const anyoneButCode = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'anyone_but.js'), 'utf8');
const thisAndThatCode = fs.readFileSync(
  path.join(ROOT, 'src', 'engines', 'this_and_that.js'),
  'utf8'
);

function createMockElement(id, tagName = 'div', registry = {}) {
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
      setProperty(k, v) {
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
    appendChild(child) {
      children.push(child);
      if (child && child.id) registry[child.id] = child;
      return child;
    },
    insertBefore(child) {
      children.unshift(child);
      if (child && child.id) registry[child.id] = child;
      return child;
    },
    querySelector(sel) {
      if (sel && sel.startsWith('.')) {
        const found = findByClass(el, sel.slice(1));
        if (found) return found;
      }
      return createMockElement(`sub_${sel}`, 'div', registry);
    },
    querySelectorAll() {
      return [];
    },
    getAttribute: (a) => attrs[a] ?? null,
    setAttribute: (a, v) => {
      attrs[a] = String(v);
    },
    removeAttribute: (a) => {
      delete attrs[a];
    },
    addEventListener(ev, fn) {
      (listeners[ev] = listeners[ev] || []).push(fn);
    },
    removeEventListener() {},
    remove() {},
    focus() {},
    scrollIntoView() {},
    click() {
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

function createHarness({ globals = {}, preseedLocalStorage = {}, pathname = '/games/test.html' }) {
  const registry = {};
  const getEl = (id) => {
    if (!registry[id]) registry[id] = createMockElement(id, 'div', registry);
    return registry[id];
  };
  const domListeners = {};
  const toasts = [];
  const feedbacks = [];
  const modalShows = [];
  const localStore = { ...preseedLocalStorage };
  const sessionStore = {};
  let capturedDropdown = null;
  let capturedDropdownOpts = null;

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
    PUZZLE_NUMBER: 7,
    PUZZLE_ID: 7,
    IS_BACK_IN_TIME: false,
    MAX_BACK_DAYS: 7,
    GAME_NOTE: '',
    ...globals,
    document: {
      documentElement: { lang: 'en', style: { setProperty: () => {} } },
      body: createMockElement('body', 'body', registry),
      scripts: [],
      getElementById: getEl,
      createElement: (tag) =>
        createMockElement(`dyn_${Math.random().toString(36).slice(2)}`, tag, registry),
      createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
      createDocumentFragment: () => createMockElement('frag', 'div', registry),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener(ev, fn) {
        (domListeners[ev] = domListeners[ev] || []).push(fn);
      },
      removeEventListener: () => {},
    },
    window: {
      location: {
        href: `https://playmaker.best${pathname}`,
        pathname,
        hostname: 'playmaker.best',
        search: '',
      },
      open: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    },
    location: {
      href: `https://playmaker.best${pathname}`,
      pathname,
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
  vm.runInContext(footyEngineKitCode, sandbox);
  vm.runInContext(footyPermalinkCode, sandbox);
  sandbox.FootyUI = sandbox.window.FootyUI;
  sandbox.FootyEngineKit = sandbox.window.FootyEngineKit;

  // Wrap FootyDropdown so we can inspect isUsedFn & drive selections deterministically
  const OrigDropdown = sandbox.FootyUI.FootyDropdown;
  sandbox.FootyUI.FootyDropdown = function WrappedFootyDropdown(opts) {
    capturedDropdownOpts = opts;
    const inst = new OrigDropdown(opts);
    capturedDropdown = inst;
    return inst;
  };

  // Wrap FootyModal so we can assert game-end wins/losses deterministically
  const OrigModal = sandbox.FootyUI.FootyModal;
  sandbox.FootyUI.FootyModal = function WrappedFootyModal(opts) {
    const inst = new OrigModal(opts);
    const origShow = inst.show.bind(inst);
    inst.show = (showOpts) => {
      modalShows.push(showOpts);
      return origShow(showOpts);
    };
    return inst;
  };

  const origToast = sandbox.FootyUI.toast;
  sandbox.FootyUI.toast = (msg, type, opts) => {
    toasts.push({ msg, type });
    if (origToast) origToast(msg, type, opts);
  };
  sandbox.FootyUI.showFeedback = (type, title, msg) => {
    feedbacks.push({ type, title, msg });
  };
  sandbox.FootyUI.trackGuess = () => {};
  sandbox.FootyUI.trackHint = () => {};
  sandbox.FootyUI.syncPuzzleOverrides = null;
  sandbox.FootyUI.ensurePlayersReady = async () => sandbox.ALL_PLAYERS || [];
  sandbox.FootyUI.loadPlayerCatalog = async () => sandbox.ALL_PLAYERS || [];

  return {
    sandbox,
    getEl,
    toasts,
    feedbacks,
    modalShows,
    localStore,
    fireDOMContentLoaded: async () => {
      (domListeners.DOMContentLoaded || []).forEach((fn) => fn());
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
    },
    submitPlayer: async (playerObj, btnId = 'submit-btn', inputId = 'guess-input') => {
      if (!capturedDropdown) throw new Error('FootyDropdown not initialized');
      const input = getEl(inputId);
      input.value = playerObj.Name;
      capturedDropdown.getSelected = () => playerObj;
      getEl(btnId).click();
      await new Promise((r) => setImmediate(r));
    },
    isUsed: (playerObj) => {
      if (!capturedDropdownOpts || typeof capturedDropdownOpts.isUsedFn !== 'function') {
        return false;
      }
      return Boolean(capturedDropdownOpts.isUsedFn(playerObj));
    },
  };
}

// =========================================================================
// 1. TOP TRANSFERS + FOOTY-TOP10-ENGINE HOMONYM & LEGACY RESTORE TESTS
// =========================================================================
async function testTopTransfers() {
  console.log('▶ Testing Top Transfers player_id matching & legacy restore...');
  const allPlayers = [
    { Name: 'João Moutinho', player_id: 29364, Nationality: 'Portugal', Position: 'Midfield' },
    { Name: 'João Moutinho', player_id: 461906, Nationality: 'Portugal', Position: 'Defender' },
    { Name: 'Rodrigo', player_id: 131505, Nationality: 'Spain', Position: 'Attack' },
    { Name: 'Rodrigo', player_id: 999001, Nationality: 'Brazil', Position: 'Defender' },
  ];
  const gameData = {
    mode: 'club',
    target_name: 'AS Monaco',
    transfers: [
      {
        player_name: 'João Moutinho',
        player_id: 29364,
        from_club_name: 'FC Porto',
        to_club_name: 'AS Monaco',
        transfer_fee: 25000000,
        transfer_date: '2013-07-01',
      },
      {
        player_name: 'Rodrigo',
        player_id: 131505,
        from_club_name: 'Valencia CF',
        to_club_name: 'AS Monaco',
        transfer_fee: 30000000,
        transfer_date: '2020-08-29',
      },
    ],
  };

  const h = createHarness({
    globals: { DAILY_TRANSFER_GAME: gameData, ALL_PLAYERS: allPlayers, PUZZLE_NUMBER: 7 },
    pathname: '/games/top_transfers.html',
  });
  vm.runInContext(footyTop10Code, h.sandbox);
  h.sandbox.FootyTop10 = h.sandbox.window.FootyTop10;
  vm.runInContext(topTransfersCode, h.sandbox);
  await h.fireDOMContentLoaded();

  const getScore = (harness) => harness.sandbox.window.__footyTop10Instance.getState().score;

  // Wrong João Moutinho (Defender 461906) must be rejected and lose 1 life
  await h.submitPlayer(allPlayers[1]);
  assert.strictEqual(getScore(h), 0, 'Wrong João Moutinho must not solve row');
  assert.strictEqual(h.getEl('lives-counter').textContent, '4', 'Wrong homonym must cost 1 life');
  assert.strictEqual(h.isUsed(allPlayers[1]), true, 'Wrong homonym ID must be marked used');
  assert.strictEqual(
    h.isUsed(allPlayers[0]),
    false,
    'Correct João Moutinho ID must stay selectable'
  );

  // Right João Moutinho (Midfielder 29364) must solve row
  await h.submitPlayer(allPlayers[0]);
  assert.strictEqual(getScore(h), 1, 'Correct João Moutinho must solve row');

  // Wrong Rodrigo (999001) rejected, right Rodrigo (131505) completes board (2)
  await h.submitPlayer(allPlayers[3]);
  assert.strictEqual(getScore(h), 1, 'Wrong Rodrigo must not solve row');
  await h.submitPlayer(allPlayers[2]);
  assert.strictEqual(getScore(h), 2, 'Correct Rodrigo must complete board');

  // Legacy localStorage hydration (player_name string -> player_id key)
  const today = new Date().toISOString().slice(0, 10);
  const legacyKey = 'footy_v2_top_transfers_inprogress';
  const hLegacy = createHarness({
    globals: { DAILY_TRANSFER_GAME: gameData, ALL_PLAYERS: allPlayers, PUZZLE_NUMBER: 7 },
    preseedLocalStorage: {
      [legacyKey]: JSON.stringify({
        date: today,
        puzzleNum: 7,
        state: {
          score: 1,
          lives: 5,
          guessedPlayers: ['João Moutinho'],
          wrongGuesses: [],
          manuallyRevealed: [],
          revealedHints: [],
        },
      }),
    },
    pathname: '/games/top_transfers.html',
  });
  vm.runInContext(footyTop10Code, hLegacy.sandbox);
  hLegacy.sandbox.FootyTop10 = hLegacy.sandbox.window.FootyTop10;
  vm.runInContext(topTransfersCode, hLegacy.sandbox);
  await hLegacy.fireDOMContentLoaded();
  assert.strictEqual(
    getScore(hLegacy),
    1,
    'Legacy Top Transfers player_name save must hydrate solved slot'
  );
  assert.strictEqual(
    hLegacy.isUsed(allPlayers[0]),
    true,
    'Hydrated João Moutinho 29364 must be marked used'
  );
  assert.strictEqual(
    hLegacy.isUsed(allPlayers[1]),
    false,
    'Distinct homonym 461906 must not be marked used'
  );

  console.log('  ✓ Top Transfers homonym disambiguation & legacy restore passed');
}

// =========================================================================
// 2. PLAYER CHAIN HOMONYM TESTS
// =========================================================================
async function testPlayerChain() {
  console.log('▶ Testing Player Chain player_id matching...');
  const allPlayers = [
    { Name: 'Ronaldo', player_id: 3140, Nationality: 'Brazil', Position: 'Attack' },
    { Name: 'Ronaldo', player_id: 387925, Nationality: 'Brazil', Position: 'Goalkeeper' },
    { Name: 'Iker Casillas', player_id: 3979, Nationality: 'Spain', Position: 'Goalkeeper' },
  ];
  const gameData = {
    target_player: 'Ronaldo',
    target_player_id: 3140,
    target_nationality: 'Brazil',
    target_position: 'Attack',
    steps: [
      {
        step_number: 1,
        club: 'Real Madrid',
        active_clubs: ['Real Madrid'],
        valid_players: ['Ronaldo', 'Iker Casillas'],
        valid_player_ids: [3140, 3979],
      },
      {
        step_number: 2,
        club: 'FC Barcelona',
        active_clubs: ['Real Madrid', 'FC Barcelona'],
        valid_players: ['Ronaldo'],
        valid_player_ids: [3140],
      },
    ],
  };

  const h = createHarness({
    globals: { DAILY_CHAIN_GAME: gameData, ALL_PLAYERS: allPlayers, PUZZLE_NUMBER: 1 },
    pathname: '/games/player_chain.html',
  });
  vm.runInContext(playerChainCode, h.sandbox);
  await h.fireDOMContentLoaded();

  // Guessing Goalkeeper Ronaldo (387925) MUST NOT trigger Instant Win or pass Step 1
  await h.submitPlayer(allPlayers[1]);
  assert.strictEqual(h.modalShows.length, 0, 'Goalkeeper Ronaldo must NOT trigger Instant Win');
  assert.strictEqual(
    h.getEl('lives-counter').textContent,
    '4',
    'Wrong Ronaldo homonym must lose 1 life'
  );

  // Guessing Striker Ronaldo (3140) MUST trigger Instant Win
  await h.submitPlayer(allPlayers[0]);
  assert(
    h.modalShows.some((m) => m && m.won === true),
    'Correct Ronaldo (3140) must trigger Instant Win'
  );

  console.log('  ✓ Player Chain homonym disambiguation passed');
}

// =========================================================================
// 3. ANYONE BUT HOMONYM NON-TRAP & ANSWER MATCHING TESTS
// =========================================================================
async function testAnyoneBut() {
  console.log('▶ Testing Anyone But excluded_player_id trap & answer_player_ids...');
  const allPlayers = [
    { Name: 'Rodri', player_id: 357565, Nationality: 'Spain', Position: 'Midfield' },
    { Name: 'Rodri', player_id: 1004017, Nationality: 'Spain', Position: 'Defender' },
    { Name: 'João Moutinho', player_id: 29364, Nationality: 'Portugal', Position: 'Midfield' },
    { Name: 'João Moutinho', player_id: 461906, Nationality: 'Portugal', Position: 'Defender' },
    { Name: 'Raúl Albiol', player_id: 15452, Nationality: 'Spain', Position: 'Defender' },
  ];
  const gameData = {
    excluded_player: 'Rodri',
    excluded_player_id: 357565,
    tables: [
      {
        table_number: 1,
        label: 'Played for Manchester City',
        quota: 2,
        answers: ['João Moutinho', 'Raúl Albiol'],
        answer_player_ids: [29364, 15452],
      },
    ],
  };

  const h = createHarness({
    globals: { DAILY_ANYONEBUT_GAME: gameData, ALL_PLAYERS: allPlayers, PUZZLE_NUMBER: 148 },
    pathname: '/games/anyone_but.html',
  });
  vm.runInContext(anyoneButCode, h.sandbox);
  await h.fireDOMContentLoaded();

  // Guessing Defender Rodri (1004017) must NOT trigger Excluded Player Trap
  await h.submitPlayer(allPlayers[1]);
  assert(
    !h.feedbacks.some((f) => /EXCLUDED|FORBIDDEN|TRAP/i.test(`${f.title} ${f.msg}`)) &&
      !h.toasts.some((t) => /EXCLUDED|FORBIDDEN|TRAP/i.test(`${t.msg}`)),
    'Wrong Rodri homonym (1004017) must NOT trigger Excluded Player Trap'
  );
  assert.strictEqual(
    h.getEl('lives-counter').textContent,
    '4',
    'Wrong Rodri homonym should cost 1 life'
  );

  // Guessing wrong João Moutinho (461906) must NOT solve table 1
  await h.submitPlayer(allPlayers[3]);
  assert.strictEqual(
    h.getEl('lives-counter').textContent,
    '3',
    'Wrong João Moutinho must cost 1 life'
  );
  assert.strictEqual(
    h.isUsed(allPlayers[2]),
    false,
    'Right João Moutinho (29364) must remain selectable'
  );

  // Guessing right João Moutinho (29364) MUST solve a slot
  await h.submitPlayer(allPlayers[2]);
  assert.strictEqual(
    h.getEl('lives-counter').textContent,
    '3',
    'Right João Moutinho must not lose a life'
  );
  assert.strictEqual(
    h.isUsed(allPlayers[2]),
    true,
    'Solved João Moutinho (29364) must be marked used'
  );

  // Guessing real excluded Midfielder Rodri (357565) MUST trigger Excluded Player Trap (no life lost)
  await h.submitPlayer(allPlayers[0]);
  assert(
    h.toasts.some((t) => /player of the day|Anyone but/i.test(`${t.msg}`)),
    'Actual excluded Rodri (357565) must trigger Excluded Player Trap toast'
  );
  assert.strictEqual(
    h.getEl('lives-counter').textContent,
    '3',
    'Excluded Player Trap is a friendly reminder with no life lost'
  );

  console.log('  ✓ Anyone But excluded_player_id & answer_player_ids passed');
}

// =========================================================================
// 4. THIS & THAT HOMONYM & LEGACY RESTORE TESTS
// =========================================================================
async function testThisAndThat() {
  console.log('▶ Testing This & That valid_player_ids matching & legacy restore...');
  const allPlayers = [
    { Name: 'Miguel Gutiérrez', player_id: 525299, Nationality: 'Spain', Position: 'Defender' },
    { Name: 'Miguel Gutiérrez', player_id: 107678, Nationality: 'Mexico', Position: 'Defender' },
    { Name: 'Raúl Albiol', player_id: 15452, Nationality: 'Spain', Position: 'Defender' },
  ];
  const gameData = {
    statement_a: 'Played for Real Madrid',
    statement_b: 'Played for Napoli',
    quota: 2,
    answer_names: ['Miguel Gutiérrez', 'Raúl Albiol'],
    valid_player_ids: [525299, 15452],
    answer_details: [
      {
        name: 'Miguel Gutiérrez',
        player_id: 525299,
        nationality: 'Spain',
        detail_a: 'Real Madrid',
        detail_b: 'Napoli',
      },
      {
        name: 'Raúl Albiol',
        player_id: 15452,
        nationality: 'Spain',
        detail_a: 'Real Madrid',
        detail_b: 'Napoli',
      },
    ],
  };

  const h = createHarness({
    globals: { DAILY_THISANDTHAT_GAME: gameData, ALL_PLAYERS: allPlayers, PUZZLE_NUMBER: 4 },
    pathname: '/games/this_and_that.html',
  });
  vm.runInContext(thisAndThatCode, h.sandbox);
  await h.fireDOMContentLoaded();

  // Wrong Miguel Gutiérrez (Mexico 107678) must be rejected
  await h.submitPlayer(allPlayers[1]);
  assert.strictEqual(
    h.getEl('lives-counter').textContent,
    '4',
    'Wrong Miguel Gutiérrez must cost 1 life'
  );
  assert.strictEqual(h.isUsed(allPlayers[1]), true, 'Wrong Miguel Gutiérrez (107678) marked used');
  assert.strictEqual(
    h.isUsed(allPlayers[0]),
    false,
    'Right Miguel Gutiérrez (525299) remains selectable'
  );

  // Right Miguel Gutiérrez (Spain 525299) must be accepted
  await h.submitPlayer(allPlayers[0]);
  assert.strictEqual(
    h.getEl('lives-counter').textContent,
    '4',
    'Right Miguel Gutiérrez must not lose life'
  );
  assert.strictEqual(h.isUsed(allPlayers[0]), true, 'Solved Miguel Gutiérrez (525299) marked used');

  // Legacy localStorage hydration
  const today = new Date().toISOString().slice(0, 10);
  const legacyKey = 'footy_v2_this_and_that_inprogress';
  const hLegacy = createHarness({
    globals: { DAILY_THISANDTHAT_GAME: gameData, ALL_PLAYERS: allPlayers, PUZZLE_NUMBER: 4 },
    preseedLocalStorage: {
      [legacyKey]: JSON.stringify({
        date: today,
        puzzleNum: 4,
        state: {
          lives: 5,
          guessed: ['miguel gutierrez'],
          wrongGuesses: [],
        },
      }),
    },
    pathname: '/games/this_and_that.html',
  });
  vm.runInContext(thisAndThatCode, hLegacy.sandbox);
  await hLegacy.fireDOMContentLoaded();
  assert.strictEqual(
    hLegacy.isUsed(allPlayers[0]),
    true,
    'Legacy save must hydrate Miguel Gutiérrez (525299)'
  );
  assert.strictEqual(
    hLegacy.isUsed(allPlayers[1]),
    false,
    'Legacy save must not block wrong homonym (107678)'
  );

  console.log('  ✓ This & That homonym disambiguation & legacy restore passed');
}

// =========================================================================
// 5. ALL-CATALOG MIXED & CUSTOM-ONLY HOMONYM STRICT ID EQUALITY TESTS
// =========================================================================
async function testAllCatalogMixedAndCustomHomonyms() {
  console.log('▶ Testing strict ID equality across all catalog mixed & custom-only homonyms...');
  const h = createHarness({ globals: {}, pathname: '/games/top_transfers.html' });
  const FootyUI = h.sandbox.FootyUI;
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'all_players.json'), 'utf8'));

  const byNormName = new Map();
  for (const p of catalog) {
    if (!p || !p.Name || p.player_id == null || p.player_id === '') continue;
    const key = FootyUI.normalizeStr(p.Name);
    if (!key) continue;
    if (!byNormName.has(key)) byNormName.set(key, []);
    byNormName.get(key).push(p);
  }

  let mixedGroups = 0;
  let customOnlyGroups = 0;
  let checkedPairs = 0;

  for (const [, group] of byNormName.entries()) {
    const distinctIds = new Set(group.map((p) => String(p.player_id)));
    if (distinctIds.size < 2) continue;
    const hasCustom = group.some((p) => String(p.player_id).startsWith('custom:player:'));
    const hasNumeric = group.some((p) => /^\d+$/.test(String(p.player_id)));
    if (!hasCustom) continue;

    if (hasNumeric) mixedGroups++;
    else customOnlyGroups++;

    for (let i = 0; i < group.length; i++) {
      assert.strictEqual(
        FootyUI.isPlayerMatch(group[i], group[i]),
        true,
        `Self-match must return true for ${group[i].Name} (${group[i].player_id})`
      );
      for (let j = i + 1; j < group.length; j++) {
        if (String(group[i].player_id) === String(group[j].player_id)) continue;
        checkedPairs++;
        assert.strictEqual(
          FootyUI.isPlayerMatch(group[i], group[j]),
          false,
          `Distinct IDs ${group[i].player_id} and ${group[j].player_id} for ${group[i].Name} must NOT match`
        );
        // Also verify when target omits Nationality (defense against missing metadata)
        assert.strictEqual(
          FootyUI.isPlayerMatch(group[i], {
            Name: group[j].Name,
            player_id: group[j].player_id,
          }),
          false,
          `Distinct IDs ${group[i].player_id} vs ${group[j].player_id} without target Nationality must NOT match`
        );
      }
    }
  }

  assert.ok(
    mixedGroups >= 100,
    `Expected >= 100 mixed custom/numeric homonym groups, got ${mixedGroups}`
  );
  assert.ok(
    customOnlyGroups >= 1,
    `Expected >= 1 custom-only multi-ID homonym groups, got ${customOnlyGroups}`
  );
  console.log(
    `  ✓ Verified ${mixedGroups} mixed + ${customOnlyGroups} custom-only homonym groups (${checkedPairs} distinct pairs)`
  );
}

// =========================================================================
// 6. MIXED CUSTOM vs NUMERIC WRONG-NAMESAKE REGRESSION TESTS ACROSS ENGINES
// =========================================================================
async function testMixedCustomVsNumericNamesakesAcrossEngines() {
  console.log(
    '▶ Testing mixed custom:player:* vs numeric namesakes across Anyone But, This & That, and Top Transfers...'
  );

  const pairs = [
    {
      label: 'Sergio Agüero (Argentina 26399 vs Malaysia custom)',
      correct: {
        Name: 'Sergio Agüero',
        player_id: 26399,
        Nationality: 'Argentina',
        Position: 'Attack',
      },
      wrong: {
        Name: 'Sergio Aguero',
        player_id: 'custom:player:sergio-aguero-malaysia-midfield',
        Nationality: 'Malaysia',
        Position: 'Midfield',
      },
    },
    {
      label: 'Pelé (Brazil custom vs Guinea-Bissau 99189)',
      correct: {
        Name: 'Pelé',
        player_id: 'custom:player:pele-brazil-attack',
        Nationality: 'Brazil',
        Position: 'Attack',
      },
      wrong: { Name: 'Pelé', player_id: 99189, Nationality: 'Guinea-Bissau', Position: 'Midfield' },
    },
    {
      label: 'Luís Figo (Portugal 3446 vs Timor-Leste custom)',
      correct: { Name: 'Luis Figo', player_id: 3446, Nationality: 'Portugal', Position: 'Attack' },
      wrong: {
        Name: 'Luís Figo',
        player_id: 'custom:player:luis-figo-timor-leste-attack',
        Nationality: 'Timor-Leste',
        Position: 'Attack',
      },
    },
    {
      label: 'Ibrahim Sangaré (Ivory Coast 375885 vs France custom)',
      correct: {
        Name: 'Ibrahim Sangaré',
        player_id: 375885,
        Nationality: 'Ivory Coast',
        Position: 'Midfield',
      },
      wrong: {
        Name: 'Ibrahim Sangaré',
        player_id: 'custom:player:ibrahim-sangare-france-attack',
        Nationality: 'France',
        Position: 'Attack',
      },
    },
  ];

  const allPlayers = pairs.flatMap((p) => [p.correct, p.wrong]);

  // A. Anyone But
  {
    const gameData = {
      excluded_player: 'Lionel Messi',
      excluded_player_id: 28003,
      tables: [
        {
          table_number: 1,
          label: 'Homonym Regression Table',
          quota: 4,
          answers: pairs.map((p) => p.correct.Name),
          answer_player_ids: pairs.map((p) => p.correct.player_id),
        },
      ],
    };
    const h = createHarness({
      globals: { DAILY_ANYONEBUT_GAME: gameData, ALL_PLAYERS: allPlayers, PUZZLE_NUMBER: 201 },
      pathname: '/games/anyone_but.html',
    });
    vm.runInContext(anyoneButCode, h.sandbox);
    await h.fireDOMContentLoaded();

    let expectedLives = 5;
    for (const pair of pairs) {
      await h.submitPlayer(pair.wrong);
      expectedLives--;
      assert.strictEqual(
        h.getEl('lives-counter').textContent,
        String(expectedLives),
        `Anyone But: wrong namesake ${pair.label} must lose 1 life`
      );
      assert.strictEqual(
        h.isUsed(pair.correct),
        false,
        `Anyone But: correct ${pair.label} must stay selectable`
      );
    }
    for (const pair of pairs) {
      await h.submitPlayer(pair.correct);
      assert.strictEqual(
        h.getEl('lives-counter').textContent,
        String(expectedLives),
        `Anyone But: correct ${pair.label} must not lose a life`
      );
      assert.strictEqual(
        h.isUsed(pair.correct),
        true,
        `Anyone But: correct ${pair.label} must be marked used`
      );
    }
  }

  // B. This and That
  {
    const gameData = {
      statement_a: 'Played in Europe',
      statement_b: 'International Cap',
      quota: 4,
      answer_names: pairs.map((p) => p.correct.Name),
      valid_player_ids: pairs.map((p) => p.correct.player_id),
      answer_details: pairs.map((p) => ({
        name: p.correct.Name,
        player_id: p.correct.player_id,
        nationality: p.correct.Nationality,
        detail_a: 'Yes',
        detail_b: 'Yes',
      })),
    };
    const h = createHarness({
      globals: { DAILY_THISANDTHAT_GAME: gameData, ALL_PLAYERS: allPlayers, PUZZLE_NUMBER: 202 },
      pathname: '/games/this_and_that.html',
    });
    vm.runInContext(thisAndThatCode, h.sandbox);
    await h.fireDOMContentLoaded();

    let expectedLives = 5;
    for (const pair of pairs) {
      await h.submitPlayer(pair.wrong);
      expectedLives--;
      assert.strictEqual(
        h.getEl('lives-counter').textContent,
        String(expectedLives),
        `This & That: wrong namesake ${pair.label} must lose 1 life`
      );
      assert.strictEqual(
        h.isUsed(pair.correct),
        false,
        `This & That: correct ${pair.label} must stay selectable`
      );
    }
    for (const pair of pairs) {
      await h.submitPlayer(pair.correct);
      assert.strictEqual(
        h.getEl('lives-counter').textContent,
        String(expectedLives),
        `This & That: correct ${pair.label} must not lose a life`
      );
      assert.strictEqual(
        h.isUsed(pair.correct),
        true,
        `This & That: correct ${pair.label} must be marked used`
      );
    }
  }

  // C. Top Transfers
  {
    const gameData = {
      mode: 'club',
      target_name: 'Regression FC',
      transfers: pairs.map((p, idx) => ({
        player_name: p.correct.Name,
        player_id: p.correct.player_id,
        nationality: p.correct.Nationality,
        from_club_name: 'Club A',
        to_club_name: 'Regression FC',
        transfer_fee: (4 - idx) * 10000000,
        transfer_date: '2020-07-01',
      })),
    };
    const h = createHarness({
      globals: { DAILY_TRANSFER_GAME: gameData, ALL_PLAYERS: allPlayers, PUZZLE_NUMBER: 203 },
      pathname: '/games/top_transfers.html',
    });
    vm.runInContext(footyTop10Code, h.sandbox);
    h.sandbox.FootyTop10 = h.sandbox.window.FootyTop10;
    vm.runInContext(topTransfersCode, h.sandbox);
    await h.fireDOMContentLoaded();

    const getScore = () => h.sandbox.window.__footyTop10Instance.getState().score;
    let expectedLives = 5;
    for (const pair of pairs) {
      await h.submitPlayer(pair.wrong);
      expectedLives--;
      assert.strictEqual(
        getScore(),
        0,
        `Top Transfers: wrong namesake ${pair.label} must not score`
      );
      assert.strictEqual(
        h.getEl('lives-counter').textContent,
        String(expectedLives),
        `Top Transfers: wrong namesake ${pair.label} must lose 1 life`
      );
      assert.strictEqual(
        h.isUsed(pair.correct),
        false,
        `Top Transfers: correct ${pair.label} must stay selectable`
      );
    }
    let expectedScore = 0;
    for (const pair of pairs) {
      await h.submitPlayer(pair.correct);
      expectedScore++;
      assert.strictEqual(
        getScore(),
        expectedScore,
        `Top Transfers: correct ${pair.label} must solve row`
      );
    }
  }

  console.log(
    '  ✓ All 4 mixed custom/numeric namesake pairs passed across Anyone But, This & That, and Top Transfers'
  );
}

(async () => {
  await testTopTransfers();
  await testPlayerChain();
  await testAnyoneBut();
  await testThisAndThat();
  await testAllCatalogMixedAndCustomHomonyms();
  await testMixedCustomVsNumericNamesakesAcrossEngines();
  console.log('\n✅ ALL HOMONYM PLAYER_ID MATCHING TESTS PASSED!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
