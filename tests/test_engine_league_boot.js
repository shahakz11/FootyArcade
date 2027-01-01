'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const ENGINES_DIR = path.join(ROOT, 'src', 'engines');

const I18N_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const ENGINE_KIT_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-engine-kit.js'), 'utf8');
const TOP10_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-top10-engine.js'), 'utf8');
const PERMALINK_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-permalink.js'), 'utf8');
const LEAGUE_MODE_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-league-mode.js'), 'utf8');

const SAMPLE_PLAYERS = [
  {
    Name: 'Kevin De Bruyne',
    Nationality: 'Belgium',
    Position: 'Midfielder',
    MarketValue: 80000000,
    player_id: 88755,
  },
  {
    Name: 'Erling Haaland',
    Nationality: 'Norway',
    Position: 'Forward',
    MarketValue: 180000000,
    player_id: 418560,
  },
  {
    Name: 'Phil Foden',
    Nationality: 'England',
    Position: 'Midfielder',
    MarketValue: 130000000,
    player_id: 406635,
  },
  {
    Name: 'Rodri',
    Nationality: 'Spain',
    Position: 'Midfielder',
    MarketValue: 120000000,
    player_id: 357565,
  },
];

const SAMPLE_CLUBS = [
  { Name: 'Manchester City', Country: 'England', club_id: 281 },
  { Name: 'Chelsea FC', Country: 'England', club_id: 631 },
  { Name: 'Real Madrid', Country: 'Spain', club_id: 418 },
];

const SAMPLE_PLAYED_WITH_PUZZLE = {
  mystery_player: 'Kevin De Bruyne',
  mystery_id: 88755,
  mystery_player_id: 88755,
  mystery_nationality: 'Belgium',
  mystery_position: 'Midfielder',
  mystery_peak_value: 150000000,
  steps: [
    { teammate_name: 'Phil Foden', appearances_together: 120 },
    { teammate_name: 'Rodri', appearances_together: 150 },
    { teammate_name: 'Bernardo Silva', appearances_together: 210 },
    { teammate_name: 'Ederson', appearances_together: 240 },
    { teammate_name: 'Kyle Walker', appearances_together: 260 },
  ],
};

function loadEmbeddedFixtureForEngine(gameId) {
  const htmlPath = path.join(ROOT, 'games', `${gameId}.html`);
  const html = fs.readFileSync(htmlPath, 'utf8');
  const match = html.match(/const\s+(DAILY_[A-Z_]+|TEAMMATES_DATA)\s*=\s*(\{[\s\S]*?\});/);
  assert.ok(match, `Expected embedded puzzle JSON in games/${gameId}.html`);
  return { [match[1]]: JSON.parse(match[2]) };
}

function makeElement(tag, id = '') {
  const attrs = {};
  const classes = new Set();
  const children = [];
  const listeners = {};
  const dataset = {};
  let _innerHTML = '';

  const el = {
    tagName: String(tag || 'DIV').toUpperCase(),
    id,
    value: '',
    textContent: '',
    disabled: false,
    checked: false,
    dataset,
    style: {
      setProperty() {},
      removeProperty() {},
    },
    children,
    parentNode: null,
    get firstChild() {
      return children[0] || null;
    },
    get innerHTML() {
      return _innerHTML;
    },
    set innerHTML(v) {
      _innerHTML = String(v);
      if (_innerHTML === '') {
        children.length = 0;
      }
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
      if (k === 'id') el.id = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
    },
    removeAttribute(k) {
      delete attrs[k];
    },
    hasAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k);
    },
    appendChild(child) {
      if (child) {
        child.parentNode = el;
        children.push(child);
      }
      return child;
    },
    insertBefore(child, ref) {
      if (!child) return child;
      child.parentNode = el;
      const idx = children.indexOf(ref);
      if (idx === -1) children.push(child);
      else children.splice(idx, 0, child);
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx !== -1) children.splice(idx, 1);
      if (child) child.parentNode = null;
      return child;
    },
    remove() {
      if (el.parentNode) el.parentNode.removeChild(el);
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    closest() {
      return null;
    },
    contains(other) {
      return other === el || children.includes(other);
    },
    focus() {},
    blur() {},
    scrollIntoView() {},
    getBoundingClientRect() {
      return { top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 };
    },
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter((f) => f !== fn);
    },
    dispatchEvent(ev) {
      const type = typeof ev === 'string' ? ev : ev && ev.type;
      (listeners[type] || []).forEach((fn) => fn(ev));
      return true;
    },
    classList: {
      add(...cls) {
        cls.forEach((c) => {
          if (c) classes.add(c);
        });
      },
      remove(...cls) {
        cls.forEach((c) => classes.delete(c));
      },
      toggle(c, force) {
        if (force === undefined) {
          if (classes.has(c)) {
            classes.delete(c);
            return false;
          }
          classes.add(c);
          return true;
        }
        if (force) classes.add(c);
        else classes.delete(c);
        return Boolean(force);
      },
      contains(c) {
        return classes.has(c);
      },
    },
  };
  return el;
}

function findInTree(node, id) {
  if (!node) return null;
  if (node.id === id) return node;
  for (const ch of node.children || []) {
    const found = findInTree(ch, id);
    if (found) return found;
  }
  return null;
}

function createEngineSandbox({
  pathname = '/games/played_with.html',
  search = '',
  lang = 'en',
  readyState = 'complete',
  lazyElements = true,
  initialStorage = {},
  fetchImpl = null,
  globals = {},
  loadLeagueMode = true,
} = {}) {
  const store = { ...initialStorage };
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
    key: (i) => Object.keys(store)[i] || null,
    get length() {
      return Object.keys(store).length;
    },
  };

  const head = makeElement('head');
  const main = makeElement('main');
  const body = makeElement('body');
  body.appendChild(main);

  const elementCache = new Map();
  // IDs that must NOT be auto-created by lazyElements because runtime code
  // checks their presence to detect dynamically mounted banners/bars.
  const dynamicOnlyIds = new Set([
    'fa-league-mode-bar',
    'fa-league-error-banner',
    'fa-reopen-modal-bar',
  ]);

  const doc = {
    readyState,
    title: 'Playmaker',
    documentElement: {
      lang,
      style: { setProperty() {}, removeProperty() {} },
      setAttribute() {},
      getAttribute() {
        return null;
      },
      classList: makeElement('html').classList,
    },
    head,
    body,
    scripts: [],
    activeElement: null,
    addEventListener() {},
    removeEventListener() {},
    querySelector(sel) {
      if (sel === 'main') return main;
      if (sel === 'head') return head;
      if (sel === 'body') return body;
      if (sel && sel.startsWith('#')) {
        return doc.getElementById(sel.slice(1));
      }
      return null;
    },
    querySelectorAll() {
      return [];
    },
    getElementById(id) {
      const mounted = findInTree(head, id) || findInTree(body, id);
      if (mounted) return mounted;
      if (elementCache.has(id)) return elementCache.get(id);
      if (!lazyElements || dynamicOnlyIds.has(id)) return null;
      const stub = makeElement('div', id);
      elementCache.set(id, stub);
      return stub;
    },
    createElement(tag) {
      return makeElement(tag);
    },
    createDocumentFragment() {
      return makeElement('fragment');
    },
    createTextNode(text) {
      return { nodeType: 3, textContent: String(text || '') };
    },
  };

  const timers = [];
  const sandbox = {
    console,
    setTimeout: (fn, _ms) => {
      timers.push(fn);
      return timers.length;
    },
    clearTimeout() {},
    setInterval: () => 0,
    clearInterval() {},
    requestAnimationFrame: (fn) => {
      fn(0);
      return 0;
    },
    cancelAnimationFrame() {},
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    document: doc,
    localStorage,
    sessionStorage: localStorage,
    navigator: {
      language: lang === 'es' ? 'es-ES' : 'en-US',
      userAgent: 'node-test',
      clipboard: { writeText: async () => {} },
    },
    location: {
      pathname,
      search,
      hash: '',
      origin: 'https://playmaker.best',
      href: `https://playmaker.best${pathname}${search}`,
      assign() {},
      replace() {},
      reload() {},
    },
    history: {
      replaceState(_s, _t, nextUrl) {
        const parsed = new URL(nextUrl, 'https://playmaker.best');
        sandbox.location.pathname = parsed.pathname;
        sandbox.location.search = parsed.search;
        sandbox.location.hash = parsed.hash;
        sandbox.location.href = parsed.href;
      },
      pushState() {},
    },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    scrollTo() {},
    innerWidth: 1280,
    innerHeight: 800,
    fetch: fetchImpl || (async () => ({ ok: false, status: 404, json: async () => ({}) })),
    ALL_PLAYERS: SAMPLE_PLAYERS,
    ALL_CLUBS: SAMPLE_CLUBS,
    PUZZLE_NUMBER: 1,
    PUZZLE_ID: 1,
    IS_BACK_IN_TIME: false,
    DAY_OFFSET: 0,
    MAX_BACK_DAYS: 7,
    GAME_NOTE: '',
    ...globals,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(I18N_CODE, sandbox);
  vm.runInContext(UI_CODE, sandbox);
  vm.runInContext(ENGINE_KIT_CODE, sandbox);
  vm.runInContext(TOP10_CODE, sandbox);
  vm.runInContext(PERMALINK_CODE, sandbox);
  if (loadLeagueMode) {
    vm.runInContext(LEAGUE_MODE_CODE, sandbox);
  }
  doc.readyState = readyState;

  return { sandbox, doc, store, main, elementCache, timers };
}

function makePlayedWithLeagueFetch(pack) {
  const manifest = {
    league: pack.league,
    name_en: pack.name_en,
    name_es: pack.name_es,
    hub_en: pack.hub_en,
    hub_es: pack.hub_es,
    game_id: 'played_with',
    count: pack.puzzles.length,
    chunk_size: 10,
    chunks: ['h0abcdef12'],
    version: 'vtest1234',
  };
  return async (url) => {
    const cleanPath = String(url).split('?')[0];
    if (cleanPath.endsWith('/index.json')) {
      return { ok: true, status: 200, json: async () => manifest };
    }
    if (cleanPath.endsWith('/c0.json')) {
      return { ok: true, status: 200, json: async () => ({ puzzles: pack.puzzles }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
}

async function flushAsync(turns = 10) {
  for (let i = 0; i < turns; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

(async () => {
  const engineFiles = fs
    .readdirSync(ENGINES_DIR)
    .filter((f) => f.endsWith('.js'))
    .sort();

  assert.strictEqual(
    engineFiles.length,
    14,
    `Expected 14 game engines under src/engines/, found ${engineFiles.length}`
  );

  // 1. Synchronous boot test for all 12 engines with document.readyState === 'complete'
  for (const fileName of engineFiles) {
    const gameId = fileName.replace(/\.js$/, '');
    const code = fs.readFileSync(path.join(ENGINES_DIR, fileName), 'utf8');
    const fixtures = loadEmbeddedFixtureForEngine(gameId);

    const { sandbox } = createEngineSandbox({
      pathname: `/games/${gameId}.html`,
      search: '',
      readyState: 'complete',
      globals: fixtures,
    });

    assert.doesNotThrow(() => {
      vm.runInContext(code, sandbox, { filename: `src/engines/${fileName}` });
    }, `Engine ${fileName} threw during synchronous boot with document.readyState === 'complete'`);
  }
  console.log(`PASS: All ${engineFiles.length} engines booted synchronously without errors`);

  // 2. Static + dynamic guard: const persistence must be declared before FootyEngineKit.onReady
  for (const fileName of engineFiles) {
    const code = fs.readFileSync(path.join(ENGINES_DIR, fileName), 'utf8');
    const persistenceIdx = code.search(
      /const\s+persistence\s*=\s*FootyEngineKit\.createPersistenceLifecycle\(/
    );
    const onReadyIdx = code.indexOf('FootyEngineKit.onReady(');
    if (persistenceIdx !== -1 && onReadyIdx !== -1) {
      assert.ok(
        persistenceIdx < onReadyIdx,
        `${fileName} declares \`const persistence\` after \`FootyEngineKit.onReady(\` — causes TDZ ReferenceError on synchronous boot`
      );
    }
  }

  // Negative self-test: verify that moving const persistence after onReady reproduces the TDZ crash
  {
    const playedWithCode = fs.readFileSync(path.join(ENGINES_DIR, 'played_with.js'), 'utf8');
    const match = playedWithCode.match(
      /(\n {4}const persistence = FootyEngineKit\.createPersistenceLifecycle\(\{[\s\S]*?\n {4}\}\);\n)/
    );
    assert.ok(match, 'Expected top-level const persistence block in src/engines/played_with.js');
    const brokenCode = playedWithCode
      .replace(match[1], '\n')
      .replace(
        '\n    function getRevealedPlayerInfo(',
        `${match[1]}\n    function getRevealedPlayerInfo(`
      );
    const { sandbox } = createEngineSandbox({
      pathname: '/games/played_with.html',
      search: '',
      readyState: 'complete',
      globals: { DAILY_PLAYEDWITH_GAME: SAMPLE_PLAYED_WITH_PUZZLE },
    });
    assert.throws(
      () => vm.runInContext(brokenCode, sandbox, { filename: 'played_with_broken.js' }),
      { name: 'ReferenceError', message: /Cannot access 'persistence' before initialization/ },
      'Relocating const persistence after FootyEngineKit.onReady must throw a TDZ ReferenceError'
    );
  }
  console.log('PASS: Persistence initialization order guard verified across all engines');

  // 3. Played With League Mode boot in EN and ES: active stays populated, no error banner
  const leaguePack = {
    league: 'premier-league',
    name_en: 'Premier League',
    name_es: 'Premier League',
    hub_en: '/leagues/premier-league/',
    hub_es: '/es/leagues/premier-league/',
    puzzles: [
      { id: 'pl-pw-1', puzzle_num: 1, data: SAMPLE_PLAYED_WITH_PUZZLE },
      { id: 'pl-pw-2', puzzle_num: 2, data: SAMPLE_PLAYED_WITH_PUZZLE },
    ],
  };
  const playedWithCode = fs.readFileSync(path.join(ENGINES_DIR, 'played_with.js'), 'utf8');

  for (const { lang, pathname } of [
    { lang: 'en', pathname: '/games/played_with.html' },
    { lang: 'es', pathname: '/es/games/played_with.html' },
  ]) {
    const { sandbox, doc } = createEngineSandbox({
      pathname,
      search: '?league=premier-league',
      lang,
      readyState: 'complete',
      fetchImpl: makePlayedWithLeagueFetch(leaguePack),
      globals: { DAILY_PLAYEDWITH_GAME: SAMPLE_PLAYED_WITH_PUZZLE },
    });

    vm.runInContext(playedWithCode, sandbox, { filename: 'src/engines/played_with.js' });
    await flushAsync();

    assert.ok(
      sandbox.FootyLeagueMode && sandbox.FootyLeagueMode.active,
      `Expected window.FootyLeagueMode.active to stay populated in ${lang}`
    );
    assert.strictEqual(sandbox.FootyLeagueMode.active.slug, 'premier-league');
    assert.strictEqual(
      sandbox.FootyLeagueMode.active.storageGameId,
      'played_with_league_premier-league'
    );
    assert.ok(
      doc.getElementById('fa-league-mode-bar'),
      `Expected #fa-league-mode-bar to mount in ${lang}`
    );
    assert.strictEqual(
      doc.getElementById('fa-league-error-banner'),
      null,
      `Expected #fa-league-error-banner NOT to mount in ${lang}`
    );
    assert.strictEqual(
      doc.getElementById('clue-cards-section').children.length,
      5,
      `Expected 5 clue cards rendered in ${lang}`
    );
  }
  console.log('PASS: Played With League Mode boots cleanly in EN and ES without error banner');

  // 4. Played With in-progress and already-played restoration in Daily Mode and League Mode
  const inProgressState = {
    revealedClues: [0, 1],
    revealedMatchHints: [0],
    revealedMysteryHints: ['nat'],
    wrongGuessesList: [{ name: 'Phil Foden', player_id: 406635 }],
    lives: 4,
  };

  // 4a. Daily Mode in-progress restore
  {
    const { sandbox, doc } = createEngineSandbox({
      pathname: '/games/played_with.html',
      search: '',
      readyState: 'complete',
      globals: { DAILY_PLAYEDWITH_GAME: SAMPLE_PLAYED_WITH_PUZZLE },
    });
    const seedStore = new sandbox.FootyUI.FootyStorage('played_with');
    seedStore.saveInProgress(1, inProgressState, false);

    vm.runInContext(playedWithCode, sandbox, { filename: 'src/engines/played_with.js' });
    assert.strictEqual(String(doc.getElementById('progress-step').textContent), '2');
    assert.strictEqual(String(doc.getElementById('lives-counter').textContent), '4');
    assert.ok(doc.getElementById('hint-nat-btn').classList.contains('hidden'));
    assert.ok(!doc.getElementById('player-nat-badge').classList.contains('hidden'));
  }

  // 4b. Daily Mode already-played restore
  {
    const { sandbox, doc } = createEngineSandbox({
      pathname: '/games/played_with.html',
      search: '',
      readyState: 'complete',
      globals: { DAILY_PLAYEDWITH_GAME: SAMPLE_PLAYED_WITH_PUZZLE },
    });
    const seedStore = new sandbox.FootyUI.FootyStorage('played_with');
    seedStore.recordResult(1, true, 5, 5, false, 'win');

    vm.runInContext(playedWithCode, sandbox, { filename: 'src/engines/played_with.js' });
    assert.strictEqual(doc.getElementById('mystery-player-display').textContent, 'Kevin De Bruyne');
    assert.ok(doc.getElementById('fa-guess-panel').classList.contains('hidden'));
    assert.strictEqual(doc.getElementById('modal-mystery-player').textContent, 'Kevin De Bruyne');
  }

  // 4c. League Mode in-progress restore
  {
    const { sandbox, doc, store } = createEngineSandbox({
      pathname: '/games/played_with.html',
      search: '?league=premier-league',
      readyState: 'complete',
      fetchImpl: makePlayedWithLeagueFetch(leaguePack),
      globals: { DAILY_PLAYEDWITH_GAME: SAMPLE_PLAYED_WITH_PUZZLE },
    });
    const seedStore = new sandbox.FootyUI.FootyStorage('played_with_league_premier-league');
    seedStore.saveInProgress(1, inProgressState, false);
    assert.ok(
      Object.keys(store).some((k) => k.includes('_league_premier-league')),
      'Expected league-scoped localStorage key for in-progress state'
    );

    vm.runInContext(playedWithCode, sandbox, { filename: 'src/engines/played_with.js' });
    await flushAsync();
    assert.ok(sandbox.FootyLeagueMode.active, 'League Mode active should stay set on restore');
    assert.strictEqual(doc.getElementById('fa-league-error-banner'), null);
    assert.strictEqual(String(doc.getElementById('progress-step').textContent), '2');
    assert.strictEqual(String(doc.getElementById('lives-counter').textContent), '4');
  }

  // 4d. League Mode already-played restore
  {
    const { sandbox, doc, store } = createEngineSandbox({
      pathname: '/games/played_with.html',
      search: '?league=premier-league',
      readyState: 'complete',
      fetchImpl: makePlayedWithLeagueFetch(leaguePack),
      globals: { DAILY_PLAYEDWITH_GAME: SAMPLE_PLAYED_WITH_PUZZLE },
    });
    const seedStore = new sandbox.FootyUI.FootyStorage('played_with_league_premier-league');
    seedStore.recordResult(1, true, 5, 5, false, 'win');
    assert.ok(
      Object.keys(store).some((k) => k.includes('_league_premier-league')),
      'Expected league-scoped localStorage key for completed result'
    );

    vm.runInContext(playedWithCode, sandbox, { filename: 'src/engines/played_with.js' });
    await flushAsync();
    assert.ok(
      sandbox.FootyLeagueMode.active,
      'League Mode active should stay set on already-played'
    );
    assert.strictEqual(doc.getElementById('fa-league-error-banner'), null);
    assert.strictEqual(doc.getElementById('mystery-player-display').textContent, 'Kevin De Bruyne');
    assert.ok(doc.getElementById('fa-guess-panel').classList.contains('hidden'));
  }

  console.log(
    'PASS: Played With in-progress and already-played restoration verified (Daily + League)'
  );

  // 5. Anyone But trilingual table label lookup (ES, PT, and EN/daily fallback)
  const anyoneButCode = fs.readFileSync(path.join(ENGINES_DIR, 'anyone_but.js'), 'utf8');
  const trilingualAbPuzzle = {
    excluded_player: 'Andy Cole',
    excluded_player_id: 3207,
    total_tables: 2,
    tables: [
      {
        table_number: 1,
        label: 'Played for BOTH Arsenal & Manchester City',
        label_es: 'Jugó tanto en Arsenal como en Manchester City',
        label_pt: 'Jogou tanto por Arsenal quanto por Manchester City',
        answer_count: 1,
        answers: ['Kevin De Bruyne'],
        answer_player_ids: [88755],
      },
      {
        table_number: 2,
        label: 'Brazilian who played for Chelsea',
        label_es: 'Brasileño que jugó en Chelsea',
        label_pt: 'Brasileiro que jogou por Chelsea',
        answer_count: 1,
        answers: ['Phil Foden'],
        answer_player_ids: [406635],
      },
    ],
  };

  function collectTextByTag(node, tagName, out = []) {
    if (!node) return out;
    if (node.tagName === tagName) out.push(node);
    for (const child of node.children || []) {
      collectTextByTag(child, tagName, out);
    }
    return out;
  }

  for (const tc of [
    {
      name: 'ES League Mode',
      pathname: '/es/games/anyone_but.html',
      expected: ['Jugó tanto en Arsenal como en Manchester City', 'Brasileño que jugó en Chelsea'],
      puzzle: trilingualAbPuzzle,
    },
    {
      name: 'PT League Mode',
      pathname: '/pt/games/anyone_but.html',
      expected: [
        'Jogou tanto por Arsenal quanto por Manchester City',
        'Brasileiro que jogou por Chelsea',
      ],
      puzzle: trilingualAbPuzzle,
    },
    {
      name: 'Daily HTML fallback (no label_es/label_pt)',
      pathname: '/pt/games/anyone_but.html',
      expected: ['Jogou tanto por Arsenal quanto por Chelsea'],
      puzzle: {
        excluded_player: 'Andy Cole',
        excluded_player_id: 3207,
        total_tables: 1,
        tables: [
          {
            table_number: 1,
            label: 'Jogou tanto por Arsenal quanto por Chelsea',
            answer_count: 1,
            answers: ['Kevin De Bruyne'],
            answer_player_ids: [88755],
          },
        ],
      },
    },
  ]) {
    const { sandbox, doc } = createEngineSandbox({
      pathname: tc.pathname,
      search: '',
      readyState: 'complete',
      globals: { DAILY_ANYONEBUT_GAME: JSON.parse(JSON.stringify(tc.puzzle)) },
    });
    vm.runInContext(anyoneButCode, sandbox, { filename: 'src/engines/anyone_but.js' });
    const container = doc.getElementById('tables-container');
    const headings = collectTextByTag(container, 'H3').map((el) => el.textContent);
    assert.deepStrictEqual(headings, tc.expected, `${tc.name}: expected localized headings`);
    const hintButtons = collectTextByTag(container, 'BUTTON').filter(
      (btn) => btn.getAttribute('data-pnp-hint-btn') === 'true'
    );
    assert.ok(hintButtons.length > 0, `${tc.name}: expected hint buttons`);
    assert.ok(
      hintButtons[0].getAttribute('aria-label').includes(tc.expected[0]),
      `${tc.name}: expected hint ARIA label to include localized heading (${hintButtons[0].getAttribute('aria-label')})`
    );
  }
  console.log('PASS: Anyone But trilingual label lookup (ES, PT, and daily fallback) verified');

  // 6. bootGamePermalink bare lexical global fallback resolution & maxBackDays delivery
  {
    const clearBootGlobals = (sb) => {
      delete sb.PUZZLE_NUMBER;
      delete sb.PUZZLE_ID;
      delete sb.IS_BACK_IN_TIME;
      delete sb.DAY_OFFSET;
      delete sb.MAX_BACK_DAYS;
    };

    // 6a. Bare top-level const bindings are resolved when opts omits those fields
    const { sandbox: lexicalSb } = createEngineSandbox({
      pathname: '/games/played_with.html',
      search: '',
      readyState: 'complete',
    });
    clearBootGlobals(lexicalSb);
    vm.runInContext(
      `
        const PUZZLE_NUMBER = 42;
        const PUZZLE_ID = 9001;
        const IS_BACK_IN_TIME = true;
        const DAY_OFFSET = 3;
        const MAX_BACK_DAYS = 14;
      `,
      lexicalSb,
      { filename: 'embedded-globals.js' }
    );
    assert.strictEqual(lexicalSb.window.PUZZLE_NUMBER, undefined);
    assert.strictEqual(lexicalSb.window.PUZZLE_ID, undefined);
    assert.strictEqual(lexicalSb.window.IS_BACK_IN_TIME, undefined);
    assert.strictEqual(lexicalSb.window.DAY_OFFSET, undefined);
    assert.strictEqual(lexicalSb.window.MAX_BACK_DAYS, undefined);
    let lexicalPayload = null;
    lexicalSb.FootyUI.bootGamePermalink(
      { gameId: 'played_with', embeddedData: { ok: true } },
      (payload) => {
        lexicalPayload = payload;
      }
    );
    assert.deepStrictEqual(JSON.parse(JSON.stringify(lexicalPayload)), {
      gameData: { ok: true },
      puzzleNum: 42,
      puzzleId: 9001,
      isBackInTime: true,
      dayOffset: 3,
      maxBackDays: 14,
    });

    // 6b. Missing bare globals default to puzzleNum=1, puzzleId=1, isBackInTime=false, dayOffset=0, maxBackDays=7
    const { sandbox: defaultSb } = createEngineSandbox({
      pathname: '/games/played_with.html',
      search: '',
      readyState: 'complete',
    });
    clearBootGlobals(defaultSb);
    let defaultPayload = null;
    defaultSb.FootyUI.bootGamePermalink(
      { gameId: 'played_with', embeddedData: { ok: 'default' } },
      (payload) => {
        defaultPayload = payload;
      }
    );
    assert.deepStrictEqual(JSON.parse(JSON.stringify(defaultPayload)), {
      gameData: { ok: 'default' },
      puzzleNum: 1,
      puzzleId: 1,
      isBackInTime: false,
      dayOffset: 0,
      maxBackDays: 7,
    });

    // 6c. Explicit opts.embeddedPuzzleNum override (e.g. linem_up.js DAILY_LINEMUP_GAME.game_day)
    let overridePayload = null;
    defaultSb.FootyUI.bootGamePermalink(
      { gameId: 'linem_up', embeddedData: { game_day: 17 }, embeddedPuzzleNum: 17 },
      (payload) => {
        overridePayload = payload;
      }
    );
    assert.strictEqual(overridePayload.puzzleNum, 17);
    assert.strictEqual(overridePayload.puzzleId, 17);
    assert.strictEqual(overridePayload.maxBackDays, 7);

    // 6d. Permalink route delivers resolved maxBackDays in launch payload
    const { sandbox: permalinkSb } = createEngineSandbox({
      pathname: '/games/played_with_p42.html',
      search: '',
      readyState: 'complete',
    });
    vm.runInContext(
      `
        const PUZZLE_NUMBER = 42;
        const PUZZLE_ID = 42;
        const MAX_BACK_DAYS = 11;
      `,
      permalinkSb,
      { filename: 'permalink-globals.js' }
    );
    let permalinkPayload = null;
    permalinkSb.FootyUI.bootGamePermalink(
      { gameId: 'played_with', embeddedData: { ok: 'permalink' } },
      (payload) => {
        permalinkPayload = payload;
      }
    );
    assert.strictEqual(permalinkPayload.puzzleNum, 42);
    assert.strictEqual(permalinkPayload.maxBackDays, 11);

    // 6e. League Mode wrappedBootGamePermalink delivers maxBackDays (bare const, opts override, default 7)
    for (const tc of [
      { label: 'default', opts: {}, constMaxBack: null, expected: 7 },
      { label: 'bare const', opts: {}, constMaxBack: 12, expected: 12 },
      { label: 'opts override', opts: { maxBackDays: 9 }, constMaxBack: 12, expected: 9 },
    ]) {
      const { sandbox: leagueSb } = createEngineSandbox({
        pathname: '/games/played_with.html',
        search: '?league=premier-league',
        readyState: 'complete',
        fetchImpl: makePlayedWithLeagueFetch(leaguePack),
      });
      clearBootGlobals(leagueSb);
      if (tc.constMaxBack !== null) {
        vm.runInContext(`const MAX_BACK_DAYS = ${tc.constMaxBack};`, leagueSb, {
          filename: 'league-max-back.js',
        });
      }
      let leaguePayload = null;
      await leagueSb.FootyUI.bootGamePermalink(
        { gameId: 'played_with', embeddedData: SAMPLE_PLAYED_WITH_PUZZLE, ...tc.opts },
        (payload) => {
          leaguePayload = payload;
        }
      );
      await flushAsync();
      assert.strictEqual(
        leaguePayload.maxBackDays,
        tc.expected,
        `League Mode maxBackDays mismatch for ${tc.label}`
      );
    }

    // 6f. Static guard: direct persistence & centralized boot defaults across all engines
    const nonTop10 = engineFiles.filter((f) => f !== 'top_scorers.js' && f !== 'top_transfers.js');
    const bannedWrappers =
      /\bfunction\s+(saveCurrentProgress|saveGameProgress|saveInProgressState|savePendingLossProgress|restoreInProgressState|checkAlreadyPlayed)\s*\(/;
    for (const fileName of engineFiles) {
      const code = fs.readFileSync(path.join(ENGINES_DIR, fileName), 'utf8');
      assert.ok(
        !/\bconst\s+maxBackDays\s*=/.test(code),
        `${fileName} must destructure maxBackDays from bootGamePermalink instead of re-declaring it`
      );
      assert.ok(
        !/\b(embeddedPuzzleId|embeddedIsBackInTime|embeddedDayOffset)\s*:/.test(code),
        `${fileName} must not duplicate embedded global fields in bootGamePermalink`
      );
      if (nonTop10.includes(fileName)) {
        assert.ok(
          code.includes('persistence.hydrate()'),
          `${fileName} must call persistence.hydrate() at boot`
        );
        assert.ok(
          !bannedWrappers.test(code),
          `${fileName} must not define thin persistence wrapper functions`
        );
        const lifecycleCalls = code.match(/FootyEngineKit\.createPersistenceLifecycle\(/g) || [];
        assert.strictEqual(
          lifecycleCalls.length,
          1,
          `${fileName} must call FootyEngineKit.createPersistenceLifecycle exactly once`
        );
      }
    }
  }
  console.log(
    'PASS: bootGamePermalink global defaults, maxBackDays, and direct persistence verified'
  );
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
