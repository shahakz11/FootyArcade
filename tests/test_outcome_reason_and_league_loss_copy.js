'use strict';

/**
 * Unit tests for explicit outcomeReason propagation ('give_up' vs 'out_of_lives')
 * and League Mode-aware loss copy across EN & ES (live end-game + reload restore).
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const FOOTY_I18N_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const FOOTY_UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const FOOTY_PERMALINK_CODE = fs.readFileSync(
  path.join(ROOT, 'games', 'footy-permalink.js'),
  'utf8'
);
const ENGINE_KIT_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-engine-kit.js'), 'utf8');
const MORE_OR_LESS_CODE = fs.readFileSync(
  path.join(ROOT, 'src', 'engines', 'more_or_less.js'),
  'utf8'
);
const PASSPORT_FC_CODE = fs.readFileSync(
  path.join(ROOT, 'src', 'engines', 'passport_fc.js'),
  'utf8'
);
const CLUB_CONNECT_CODE = fs.readFileSync(
  path.join(ROOT, 'src', 'engines', 'club_connect.js'),
  'utf8'
);
const PLAYER_CHAIN_CODE = fs.readFileSync(
  path.join(ROOT, 'src', 'engines', 'player_chain.js'),
  'utf8'
);
const PLAYED_WITH_CODE = fs.readFileSync(
  path.join(ROOT, 'src', 'engines', 'played_with.js'),
  'utf8'
);

function makeElement(id = '', tagName = 'div') {
  const classes = new Set();
  const attrs = new Map();
  const listeners = {};
  const children = [];
  const el = {
    id,
    tagName: tagName.toUpperCase(),
    style: {},
    disabled: false,
    textContent: '',
    innerHTML: '',
    value: '',
    alt: '',
    src: '',
    offsetWidth: 100,
    parentNode: null,
    get parentElement() {
      return el.parentNode;
    },
    children,
    get firstElementChild() {
      return children[0] || null;
    },
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) {
          classes.add(c);
        } else {
          classes.delete(c);
        }
      },
      contains: (c) => classes.has(c),
    },
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(s) {
      classes.clear();
      String(s || '')
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
      if (k === 'id') el.id = String(v);
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    appendChild(child) {
      child.parentNode = el;
      children.push(child);
      return child;
    },
    insertBefore(child) {
      child.parentNode = el;
      children.push(child);
      return child;
    },
    remove() {},
    focus() {},
    select() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener(ev, fn) {
      if (!listeners[ev]) listeners[ev] = [];
      listeners[ev].push(fn);
    },
    removeEventListener() {},
    click() {
      if (el.disabled) return;
      (listeners.click || []).forEach((fn) => fn({ target: el, preventDefault() {} }));
    },
  };
  return el;
}

function createBaseSandbox({
  url = 'https://playmaker.best/games/more_or_less.html',
  lang = 'en',
  localStore = null,
  leagueActive = null,
  extraGlobals = {},
} = {}) {
  const parsed = new URL(url);
  const byId = new Map();
  const getOrMake = (id) => {
    if (!byId.has(id)) {
      const el = makeElement(id, id.includes('btn') ? 'button' : 'div');
      if (id === 'how-to-play-modal' || id === 'result-modal') el.classList.add('hidden');
      byId.set(id, el);
    }
    return byId.get(id);
  };

  const store = localStore || { footy_lang: lang };
  if (!store.footy_lang) store.footy_lang = lang;
  const sessionStore = {};
  const timers = [];

  const document = {
    readyState: 'complete',
    referrer: '',
    documentElement: { lang, style: { setProperty() {} } },
    head: makeElement('head', 'head'),
    body: makeElement('body', 'body'),
    getElementById: (id) => getOrMake(id),
    createElement: (tag) => makeElement('', tag),
    createTextNode: (txt) => ({ nodeType: 3, textContent: String(txt) }),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    console,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    Date,
    Math,
    JSON,
    Promise,
    Set,
    Map,
    Array,
    Object,
    Number,
    String,
    Boolean,
    RegExp,
    setTimeout: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    document,
    location: {
      href: url,
      origin: parsed.origin,
      hostname: parsed.hostname,
      pathname: parsed.pathname,
      search: parsed.search,
      hash: parsed.hash,
    },
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => {
        store[k] = String(v);
      },
      removeItem: (k) => {
        delete store[k];
      },
    },
    sessionStorage: {
      getItem: (k) =>
        Object.prototype.hasOwnProperty.call(sessionStore, k) ? sessionStore[k] : null,
      setItem: (k, v) => {
        sessionStore[k] = String(v);
      },
      removeItem: (k) => {
        delete sessionStore[k];
      },
    },
    navigator: {
      language: lang === 'es' ? 'es-ES' : 'en-US',
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64)',
      clipboard: { writeText: () => Promise.resolve() },
    },
    matchMedia: () => ({ matches: true }),
    addEventListener: () => {},
    removeEventListener: () => {},
    history: { replaceState: () => {} },
    fetch: () => Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) }),
    ...extraGlobals,
  };
  if (leagueActive) {
    sandbox.FootyLeagueMode = {
      active: leagueActive,
      getStorageScope: () => `_league_${leagueActive.slug}`,
    };
  }
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(FOOTY_I18N_CODE, sandbox, { filename: 'footy-i18n.js' });
  vm.runInContext(FOOTY_UI_CODE, sandbox, { filename: 'footy-ui.js' });
  vm.runInContext(FOOTY_PERMALINK_CODE, sandbox, { filename: 'footy-permalink.js' });
  vm.runInContext(ENGINE_KIT_CODE, sandbox, { filename: 'footy-engine-kit.js' });

  const modalShowCalls = [];
  const confirmCalls = [];
  sandbox.FootyUI.confirm = (opts) => confirmCalls.push(opts);
  sandbox.FootyUI.trackGiveUp = () => {};
  sandbox.FootyUI.initDayNavigation = () => {};
  sandbox.FootyUI.initGameNote = () => {};
  sandbox.FootyUI.toast = () => {};
  sandbox.FootyUI.showFeedback = () => {};
  sandbox.FootyUI.FootyModal = function SpyModal() {
    return {
      show(opts) {
        modalShowCalls.push(opts);
      },
      hide() {},
    };
  };

  const flushTimers = () => {
    while (timers.length) timers.shift()();
  };

  return { sandbox, store, byId, getOrMake, modalShowCalls, confirmCalls, flushTimers };
}

// ---------------------------------------------------------------------------
// 1. Club Connect share.js: give_up vs out_of_lives (EN & ES)
// ---------------------------------------------------------------------------
for (const lang of ['en', 'es']) {
  const env = createBaseSandbox({
    url: `https://playmaker.best/${lang === 'es' ? 'es/' : ''}games/club_connect.html`,
    lang,
  });
  const surrenderShare = env.sandbox.FootyUI.buildShareText({
    gameId: 'club_connect',
    puzzleNum: 10,
    won: false,
    outcome: 'loss',
    outcomeReason: 'give_up',
    score: 5,
    maxScore: 5,
    lives: 3,
    initialLives: 3,
  });
  assert.ok(
    surrenderShare.includes(lang === 'es' ? '🏳️ Rendición · ❤️ 3 vidas' : '🏳️ Gave up · ❤️ 3 left'),
    `[${lang}] Club Connect surrender share must include surrender text + remaining lives:\n${surrenderShare}`
  );
  assert.ok(
    !surrenderShare.includes('Out of lives') && !surrenderShare.includes('Sin vidas'),
    `[${lang}] Club Connect surrender share must not claim Out of lives:\n${surrenderShare}`
  );

  const zeroLifeShare = env.sandbox.FootyUI.buildShareText({
    gameId: 'club_connect',
    puzzleNum: 10,
    won: false,
    outcome: 'loss',
    outcomeReason: 'out_of_lives',
    score: 5,
    maxScore: 5,
    lives: 0,
    initialLives: 3,
  });
  assert.ok(
    zeroLifeShare.includes(
      lang === 'es'
        ? '❌ Conexión Fallida · 💔 Sin vidas'
        : '❌ Connection Missed · 💔 Out of lives'
    ),
    `[${lang}] Club Connect 0-life loss share must preserve Out of lives:\n${zeroLifeShare}`
  );
}
console.log('✓ 1. Club Connect share.js distinguishes surrender vs out-of-lives in EN & ES');

// ---------------------------------------------------------------------------
// 2. More or Less: Give Up before first guess (no Round 0) + reload restore (EN & ES)
// ---------------------------------------------------------------------------
const MOL_CHAIN = [
  {
    player_id: 1,
    name: 'A',
    nationality: 'Spain',
    flag: '🇪🇸',
    position: 'MF',
    stat_key: 'club.goals',
    stat_value: 50,
  },
  {
    player_id: 2,
    name: 'B',
    nationality: 'France',
    flag: '🇫🇷',
    position: 'FW',
    stat_key: 'club.goals',
    stat_value: 80,
  },
  {
    player_id: 3,
    name: 'C',
    nationality: 'Brazil',
    flag: '🇧🇷',
    position: 'FW',
    stat_key: 'club.goals',
    stat_value: 30,
  },
];
for (const lang of ['en', 'es']) {
  const sharedStore = { footy_lang: lang };
  const url = `https://playmaker.best/${lang === 'es' ? 'es/' : ''}games/more_or_less.html`;
  const env1 = createBaseSandbox({
    url,
    lang,
    localStore: sharedStore,
    extraGlobals: {
      DAILY_MOREORLESS_GAME: { game_day: 12, total_rounds: 2, chain: MOL_CHAIN },
      PUZZLE_NUMBER: 12,
      PUZZLE_ID: 12,
      IS_BACK_IN_TIME: false,
      MAX_BACK_DAYS: 7,
      DAY_OFFSET: 0,
      GAME_NOTE: '',
    },
  });
  vm.runInContext(MORE_OR_LESS_CODE, env1.sandbox, { filename: 'more_or_less.js' });
  env1.getOrMake('give-up-btn').click();
  env1.confirmCalls[0].onConfirm();

  const liveModal = env1.modalShowCalls[0];
  assert.strictEqual(liveModal.outcomeReason, 'give_up');
  assert.strictEqual(liveModal.title, lang === 'es' ? 'TE RENDISTE' : 'GAVE UP');
  assert.ok(
    !/Round 0|Ronda 0/i.test(liveModal.message),
    `Must not contain Round 0: ${liveModal.message}`
  );
  assert.ok(
    !/Out of lives|Sin vidas/i.test(liveModal.message),
    `Must not claim out of lives: ${liveModal.message}`
  );

  // Reload from persisted localStorage
  const env2 = createBaseSandbox({
    url,
    lang,
    localStore: sharedStore,
    extraGlobals: {
      DAILY_MOREORLESS_GAME: { game_day: 12, total_rounds: 2, chain: MOL_CHAIN },
      PUZZLE_NUMBER: 12,
      PUZZLE_ID: 12,
      IS_BACK_IN_TIME: false,
      MAX_BACK_DAYS: 7,
      DAY_OFFSET: 0,
      GAME_NOTE: '',
    },
  });
  vm.runInContext(MORE_OR_LESS_CODE, env2.sandbox, { filename: 'more_or_less.js' });
  env2.getOrMake('inline-modal-btn').click();
  const restoredModal = env2.modalShowCalls[0];
  assert.strictEqual(restoredModal.outcomeReason, 'give_up');
  assert.strictEqual(restoredModal.title, liveModal.title);
  assert.strictEqual(restoredModal.message, liveModal.message);
}
console.log('✓ 2. More or Less Give Up before first guess and reload restore in EN & ES');

// ---------------------------------------------------------------------------
// 3. Passport FC: Give Up with lives left + reload restore (EN & ES)
// ---------------------------------------------------------------------------
const PASSPORT_GAME = {
  club: 'Arsenal',
  total_steps: 4,
  steps: [
    {
      nationality: 'France',
      difficulty: 'Easy',
      pool_size: 2,
      valid_players: ['Thierry Henry', 'Robert Pires'],
    },
    {
      nationality: 'Spain',
      difficulty: 'Medium',
      pool_size: 2,
      valid_players: ['Cesc Fabregas', 'Santi Cazorla'],
    },
    {
      nationality: 'Brazil',
      difficulty: 'Hard',
      pool_size: 2,
      valid_players: ['Gilberto Silva', 'Gabriel Jesus'],
    },
    {
      nationality: 'Japan',
      difficulty: 'The Unicorn',
      pool_size: 1,
      valid_players: ['Takehiro Tomiyasu'],
    },
  ],
};
for (const lang of ['en', 'es']) {
  const sharedStore = { footy_lang: lang };
  const url = `https://playmaker.best/${lang === 'es' ? 'es/' : ''}games/passport_fc.html`;
  const env1 = createBaseSandbox({
    url,
    lang,
    localStore: sharedStore,
    extraGlobals: {
      DAILY_PASSPORT_GAME: PASSPORT_GAME,
      ALL_PLAYERS: [],
      PUZZLE_NUMBER: 21,
      PUZZLE_ID: 21,
      IS_BACK_IN_TIME: false,
      MAX_BACK_DAYS: 7,
      DAY_OFFSET: 0,
      GAME_NOTE: '',
    },
  });
  vm.runInContext(PASSPORT_FC_CODE, env1.sandbox, { filename: 'passport_fc.js' });
  env1.getOrMake('give-up-btn').click();
  env1.confirmCalls[0].onConfirm();

  const liveModal = env1.modalShowCalls[0];
  assert.strictEqual(liveModal.outcomeReason, 'give_up');
  assert.strictEqual(liveModal.title, lang === 'es' ? 'TE RENDISTE' : 'GAVE UP');
  assert.ok(
    !/OUT OF LIVES|SIN VIDAS/i.test(liveModal.title),
    `Title must not say OUT OF LIVES: ${liveModal.title}`
  );

  // Reload
  const env2 = createBaseSandbox({
    url,
    lang,
    localStore: sharedStore,
    extraGlobals: {
      DAILY_PASSPORT_GAME: PASSPORT_GAME,
      ALL_PLAYERS: [],
      PUZZLE_NUMBER: 21,
      PUZZLE_ID: 21,
      IS_BACK_IN_TIME: false,
      MAX_BACK_DAYS: 7,
      DAY_OFFSET: 0,
      GAME_NOTE: '',
    },
  });
  vm.runInContext(PASSPORT_FC_CODE, env2.sandbox, { filename: 'passport_fc.js' });
  const restoredModal = env2.modalShowCalls[0];
  assert.strictEqual(restoredModal.outcomeReason, 'give_up');
  assert.strictEqual(restoredModal.title, liveModal.title);
  assert.strictEqual(restoredModal.message, liveModal.message);
}
console.log('✓ 3. Passport FC Give Up with lives left and reload restore in EN & ES');

// ---------------------------------------------------------------------------
// 4. Club Connect: Give Up + League Mode loss copy + reload + archive exclusion (EN & ES)
// ---------------------------------------------------------------------------
const CC_GAME = {
  club: 'Liverpool',
  players: [
    { name: 'Mohamed Salah', years: '2017–', apps: 300, goals: 200 },
    { name: 'Virgil van Dijk', years: '2018–', apps: 250, goals: 20 },
    { name: 'Alisson', years: '2018–', apps: 250, goals: 1 },
    { name: 'Trent Alexander-Arnold', years: '2016–', apps: 300, goals: 19 },
    { name: 'Andy Robertson', years: '2017–', apps: 290, goals: 11 },
  ],
};
for (const lang of ['en', 'es']) {
  const sharedStore = { footy_lang: lang };
  const leagueActive = {
    slug: 'premier-league',
    leagueName: 'Premier League',
    gameId: 'club_connect',
  };
  const url = `https://playmaker.best/${lang === 'es' ? 'es/' : ''}games/club_connect.html?league=premier-league&p=1`;
  const env1 = createBaseSandbox({
    url,
    lang,
    localStore: sharedStore,
    leagueActive,
    extraGlobals: {
      DAILY_CLUBCONNECT_GAME: CC_GAME,
      ALL_CLUBS: ['Liverpool', 'Arsenal'],
      PUZZLE_NUMBER: 1,
      PUZZLE_ID: 1,
      IS_BACK_IN_TIME: false,
      MAX_BACK_DAYS: 7,
      DAY_OFFSET: 0,
      GAME_NOTE: '',
    },
  });
  vm.runInContext(CLUB_CONNECT_CODE, env1.sandbox, { filename: 'club_connect.js' });
  env1.getOrMake('give-up-btn').click();
  env1.confirmCalls[0].onConfirm();
  env1.flushTimers();

  const liveModal = env1.modalShowCalls[0];
  assert.strictEqual(liveModal.outcomeReason, 'give_up');
  assert.strictEqual(liveModal.lives, 3);
  assert.ok(
    !/Today's|tomorrow|de hoy|mañana/i.test(liveModal.message),
    `League msg must omit daily phrasing: ${liveModal.message}`
  );

  const shareText = env1.sandbox.FootyUI.buildShareText(liveModal);
  assert.ok(!shareText.includes('Out of lives') && !shareText.includes('Sin vidas'));
  assert.ok(
    shareText.includes(lang === 'es' ? '🏳️ Rendición · ❤️ 3 vidas' : '🏳️ Gave up · ❤️ 3 left')
  );

  // Reload in League Mode
  const env2 = createBaseSandbox({
    url,
    lang,
    localStore: sharedStore,
    leagueActive,
    extraGlobals: {
      DAILY_CLUBCONNECT_GAME: CC_GAME,
      ALL_CLUBS: ['Liverpool', 'Arsenal'],
      PUZZLE_NUMBER: 1,
      PUZZLE_ID: 1,
      IS_BACK_IN_TIME: false,
      MAX_BACK_DAYS: 7,
      DAY_OFFSET: 0,
      GAME_NOTE: '',
    },
  });
  vm.runInContext(CLUB_CONNECT_CODE, env2.sandbox, { filename: 'club_connect.js' });
  const restoredModal = env2.modalShowCalls[0];
  assert.strictEqual(restoredModal.outcomeReason, 'give_up');
  assert.strictEqual(restoredModal.lives, 3);
  assert.strictEqual(restoredModal.message, liveModal.message);

  // Archive _p route must NOT use League Mode loss copy even if FootyLeagueMode.active exists
  const ccArchiveNum = Math.max(
    1,
    (env2.sandbox.FootyUI?.getGamePuzzleNum?.('club_connect') || 2) - 1
  );
  const envArchive = createBaseSandbox({
    url: `https://playmaker.best/${lang === 'es' ? 'es/' : ''}games/club_connect_p${ccArchiveNum}.html`,
    lang,
    leagueActive,
    extraGlobals: {
      DAILY_CLUBCONNECT_GAME: CC_GAME,
      ALL_CLUBS: ['Liverpool', 'Arsenal'],
      PUZZLE_NUMBER: ccArchiveNum,
      PUZZLE_ID: ccArchiveNum,
      IS_BACK_IN_TIME: true,
      MAX_BACK_DAYS: 7,
      DAY_OFFSET: 1,
      GAME_NOTE: '',
    },
  });
  vm.runInContext(CLUB_CONNECT_CODE, envArchive.sandbox, { filename: 'club_connect.js' });
  envArchive.getOrMake('give-up-btn').click();
  envArchive.confirmCalls[0].onConfirm();
  envArchive.flushTimers();
  const archiveModal = envArchive.modalShowCalls[0];
  assert.ok(
    /Today's|de hoy/i.test(archiveModal.message),
    `Archive route must not use League Mode loss copy: ${archiveModal.message}`
  );
}
console.log(
  '✓ 4. Club Connect Give Up, League Mode loss copy, reload restore, and archive exclusion in EN & ES'
);

// ---------------------------------------------------------------------------
// 5. Player Chain & Played With: League Mode loss copy (live + restore, EN & ES)
// ---------------------------------------------------------------------------
const PC_GAME = {
  target_player: 'Bukayo Saka',
  target_nationality: 'England',
  target_position: 'Forward',
  total_steps: 2,
  steps: [
    {
      step_number: 1,
      club: 'Arsenal',
      active_clubs: ['Arsenal'],
      valid_players: ['Martin Odegaard'],
    },
    {
      step_number: 2,
      club: 'England',
      active_clubs: ['Arsenal', 'England'],
      valid_players: ['Declan Rice'],
    },
  ],
};
const PW_GAME = {
  mystery_player: 'Kevin De Bruyne',
  mystery_nationality: 'Belgium',
  mystery_position: 'Midfielder',
  mystery_peak_value: 150000000,
  clues: [
    { name: 'Ederson', matches: 200, nationality: 'Brazil', position: 'Goalkeeper' },
    { name: 'Bernardo Silva', matches: 210, nationality: 'Portugal', position: 'Midfielder' },
    { name: 'Kyle Walker', matches: 220, nationality: 'England', position: 'Defender' },
    { name: 'Phil Foden', matches: 190, nationality: 'England', position: 'Midfielder' },
    { name: 'Raheem Sterling', matches: 230, nationality: 'England', position: 'Forward' },
  ],
};
for (const lang of ['en', 'es']) {
  // Player Chain
  const pcStore = { footy_lang: lang };
  const pcLeague = { slug: 'premier-league', leagueName: 'Premier League', gameId: 'player_chain' };
  const pcUrl = `https://playmaker.best/${lang === 'es' ? 'es/' : ''}games/player_chain.html?league=premier-league&p=1`;
  const pc1 = createBaseSandbox({
    url: pcUrl,
    lang,
    localStore: pcStore,
    leagueActive: pcLeague,
    extraGlobals: {
      DAILY_CHAIN_GAME: PC_GAME,
      ALL_PLAYERS: [],
      PUZZLE_NUMBER: 1,
      PUZZLE_ID: 1,
      IS_BACK_IN_TIME: false,
      MAX_BACK_DAYS: 7,
      DAY_OFFSET: 0,
      GAME_NOTE: '',
    },
  });
  vm.runInContext(PLAYER_CHAIN_CODE, pc1.sandbox, { filename: 'player_chain.js' });
  pc1.getOrMake('give-up-btn').click();
  pc1.confirmCalls[0].onConfirm();
  const pcLive = pc1.modalShowCalls[0];
  assert.ok(
    !/Today's|tomorrow|de hoy|mañana/i.test(pcLive.message),
    `[${lang}] Player Chain League msg: ${pcLive.message}`
  );

  const pc2 = createBaseSandbox({
    url: pcUrl,
    lang,
    localStore: pcStore,
    leagueActive: pcLeague,
    extraGlobals: {
      DAILY_CHAIN_GAME: PC_GAME,
      ALL_PLAYERS: [],
      PUZZLE_NUMBER: 1,
      PUZZLE_ID: 1,
      IS_BACK_IN_TIME: false,
      MAX_BACK_DAYS: 7,
      DAY_OFFSET: 0,
      GAME_NOTE: '',
    },
  });
  vm.runInContext(PLAYER_CHAIN_CODE, pc2.sandbox, { filename: 'player_chain.js' });
  const pcRestored = pc2.modalShowCalls[0];
  assert.strictEqual(pcRestored.message, pcLive.message);

  // Played With
  const pwStore = { footy_lang: lang };
  const pwLeague = { slug: 'premier-league', leagueName: 'Premier League', gameId: 'played_with' };
  const pwUrl = `https://playmaker.best/${lang === 'es' ? 'es/' : ''}games/played_with.html?league=premier-league&p=1`;
  const pw1 = createBaseSandbox({
    url: pwUrl,
    lang,
    localStore: pwStore,
    leagueActive: pwLeague,
    extraGlobals: {
      DAILY_PLAYEDWITH_GAME: PW_GAME,
      ALL_PLAYERS: [],
      PUZZLE_NUMBER: 1,
      PUZZLE_ID: 1,
      IS_BACK_IN_TIME: false,
      MAX_BACK_DAYS: 7,
      DAY_OFFSET: 0,
      GAME_NOTE: '',
    },
  });
  vm.runInContext(PLAYED_WITH_CODE, pw1.sandbox, { filename: 'played_with.js' });
  pw1.getOrMake('give-up-btn').click();
  pw1.confirmCalls[0].onConfirm();
  const pwLive = pw1.modalShowCalls[0];
  assert.ok(
    !/Today's|tomorrow|de hoy|mañana/i.test(pwLive.message),
    `[${lang}] Played With League msg: ${pwLive.message}`
  );

  const pw2 = createBaseSandbox({
    url: pwUrl,
    lang,
    localStore: pwStore,
    leagueActive: pwLeague,
    extraGlobals: {
      DAILY_PLAYEDWITH_GAME: PW_GAME,
      ALL_PLAYERS: [],
      PUZZLE_NUMBER: 1,
      PUZZLE_ID: 1,
      IS_BACK_IN_TIME: false,
      MAX_BACK_DAYS: 7,
      DAY_OFFSET: 0,
      GAME_NOTE: '',
    },
  });
  vm.runInContext(PLAYED_WITH_CODE, pw2.sandbox, { filename: 'played_with.js' });
  const pwRestored = pw2.modalShowCalls[0];
  assert.strictEqual(pwRestored.message, pwLive.message);
}
console.log('✓ 5. Player Chain & Played With League Mode loss copy (live + restore) in EN & ES');

console.log('ALL OUTCOME REASON & LEAGUE LOSS COPY TESTS PASSED!');
