/**
 * test_stats_modal.js
 * Unit tests verifying the shared runtime statistics button (#stats-btn) and
 * FootyDialog-managed statistics modal (#stats-modal) in games/footy-ui.js.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT_DIR = path.resolve(__dirname, '..');
const i18nCode = fs.readFileSync(path.join(ROOT_DIR, 'games/footy-i18n.js'), 'utf8');
const uiCode = fs.readFileSync(path.join(ROOT_DIR, 'games/footy-ui.js'), 'utf8');

function createHarness(pathname, opts = {}) {
  const elementsById = new Map();
  const docListeners = new Map();
  const localStore = new Map();
  const pendingTimeouts = new Map();
  let nextTimeoutId = 1;

  function createEl(tagName, id = '') {
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: String(tagName || 'DIV').toUpperCase(),
      nodeType: 1,
      style: {},
      dataset: {},
      children,
      parentNode: null,
      parentElement: null,
      _innerHTML: '',
      _textContent: '',
      get id() {
        return attrs.get('id') || '';
      },
      set id(v) {
        if (v) {
          attrs.set('id', String(v));
          elementsById.set(String(v), el);
        }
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
      classList: {
        add: (...cls) => cls.forEach((c) => classes.add(c)),
        remove: (...cls) => cls.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
      },
      get innerHTML() {
        return el._innerHTML;
      },
      set innerHTML(v) {
        el._innerHTML = String(v || '');
      },
      get textContent() {
        return el._textContent;
      },
      set textContent(v) {
        el._textContent = String(v || '');
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') elementsById.set(String(v), el);
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      appendChild(child) {
        child.parentNode = el;
        child.parentElement = el;
        children.push(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      insertBefore(newNode, refNode) {
        newNode.parentNode = el;
        newNode.parentElement = el;
        const idx = children.indexOf(refNode);
        if (idx >= 0) children.splice(idx, 0, newNode);
        else children.push(newNode);
        if (newNode.id) elementsById.set(newNode.id, newNode);
        return newNode;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      dispatchEvent(evt) {
        const list = listeners.get(evt.type) || [];
        list.forEach((fn) => fn(evt));
      },
      click() {
        el.dispatchEvent({ type: 'click', target: el, preventDefault() {}, stopPropagation() {} });
      },
      focus() {
        document.activeElement = el;
      },
      querySelector(sel) {
        if (sel && sel.startsWith('#')) {
          const targetId = sel.slice(1);
          if (elementsById.has(targetId)) return elementsById.get(targetId);
          if (el._innerHTML.includes(`id="${targetId}"`)) {
            const stub = createEl('button', targetId);
            stub.parentNode = el;
            return stub;
          }
        }
        return null;
      },
      querySelectorAll() {
        return [];
      },
    };
    if (id) el.id = id;
    return el;
  }

  const body = createEl('body', 'body');
  const header = createEl('header', 'site-header');
  const headerControls = createEl('div', 'header-controls');
  const isLobbyRoute =
    pathname === '/' ||
    pathname === '/index.html' ||
    pathname === '/es/' ||
    pathname === '/es/index.html';
  const langSwitcher = createEl('div', 'lang-switcher');
  const htpBtn = createEl('button', 'how-to-play-btn');
  if (isLobbyRoute) {
    headerControls.appendChild(langSwitcher);
  } else {
    headerControls.appendChild(htpBtn);
  }
  header.appendChild(headerControls);
  body.appendChild(header);

  const document = {
    readyState: 'loading',
    documentElement: {
      lang: pathname.startsWith('/es/') ? 'es' : pathname.startsWith('/pt/') ? 'pt-BR' : 'en',
    },
    body,
    activeElement: null,
    getElementById(id) {
      return elementsById.get(id) || null;
    },
    createElement(tag) {
      return createEl(tag);
    },
    querySelector(sel) {
      if (sel === 'header') return header;
      return null;
    },
    querySelectorAll() {
      return [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  const localStorage = {
    getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
    setItem: (k, v) => localStore.set(k, String(v)),
    removeItem: (k) => localStore.delete(k),
  };

  const gtagCalls = [];
  const beaconCalls = [];
  function FakeHTMLElement() {}
  FakeHTMLElement.prototype.inert = false;
  const windowObj = {
    document,
    innerWidth: typeof opts.innerWidth === 'number' ? opts.innerWidth : 1280,
    location: {
      pathname,
      hostname: 'playmaker.best',
      href: `https://playmaker.best${pathname}`,
      search: '',
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false }),
    gtag: (...args) => gtagCalls.push(args),
    navigator: {
      clipboard: { writeText: () => Promise.resolve() },
      sendBeacon: (url, data) => {
        beaconCalls.push({ url, data });
        return true;
      },
    },
  };

  const sandbox = {
    window: windowObj,
    document,
    location: windowObj.location,
    navigator: windowObj.navigator,
    gtag: windowObj.gtag,
    console,
    HTMLElement: FakeHTMLElement,
    setTimeout: (fn) => {
      const id = nextTimeoutId++;
      pendingTimeouts.set(id, fn);
      return id;
    },
    clearTimeout: (id) => {
      pendingTimeouts.delete(id);
    },
    setInterval,
    clearInterval,
    Date,
    Math,
    JSON,
    Set,
    Map,
    Array,
    Object,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    Promise,
  };
  if (opts.throwingStorage) {
    const makeStorageErr = () => {
      const err = new Error('Access is denied for this document.');
      err.name = 'SecurityError';
      return err;
    };
    for (const target of [windowObj, sandbox]) {
      for (const prop of ['localStorage', 'sessionStorage']) {
        Object.defineProperty(target, prop, {
          configurable: true,
          get() {
            throw makeStorageErr();
          },
        });
      }
    }
  } else {
    windowObj.localStorage = localStorage;
    windowObj.sessionStorage = localStorage;
    sandbox.localStorage = localStorage;
    sandbox.sessionStorage = localStorage;
  }
  windowObj.window = windowObj;

  vm.createContext(sandbox);
  vm.runInContext(i18nCode, sandbox);
  sandbox.FootyI18n = windowObj.FootyI18n;
  vm.runInContext(uiCode, sandbox);

  function fireDOMContentLoaded() {
    document.readyState = 'complete';
    (docListeners.get('DOMContentLoaded') || []).forEach((fn) => fn());
  }

  function flushTimeouts() {
    const callbacks = Array.from(pendingTimeouts.values());
    pendingTimeouts.clear();
    callbacks.forEach((fn) => fn());
  }

  return {
    window: windowObj,
    document,
    localStorage,
    header,
    headerControls,
    htpBtn,
    gtagCalls,
    beaconCalls,
    fireDOMContentLoaded,
    flushTimeouts,
    FootyUI: windowObj.FootyUI,
    FootyI18n: windowObj.FootyI18n,
  };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

console.log('Running shared runtime stats modal unit tests...');

test('injects #stats-btn before #how-to-play-btn on game pages and is idempotent', () => {
  const h = createHarness('/games/top_transfers.html');
  h.fireDOMContentLoaded();
  const statsBtn = h.document.getElementById('stats-btn');
  assert.ok(statsBtn, '#stats-btn should be injected');
  assert.strictEqual(
    h.headerControls.children[0],
    statsBtn,
    '#stats-btn should be placed before #how-to-play-btn'
  );
  assert.strictEqual(
    h.headerControls.children[1],
    h.htpBtn,
    '#how-to-play-btn should follow #stats-btn'
  );
  assert.strictEqual(statsBtn.getAttribute('aria-label'), 'View statistics');

  const countBefore = h.headerControls.children.length;
  h.FootyUI.initStatsModal();
  assert.strictEqual(
    h.headerControls.children.length,
    countBefore,
    'initStatsModal must be idempotent'
  );
});

test('mounts #stats-btn beside #fa-settings-btn on lobby pages and opens lobby overview modal', () => {
  const h = createHarness('/index.html');
  h.fireDOMContentLoaded();
  const statsBtn = h.document.getElementById('stats-btn');
  const settingsBtn = h.document.getElementById('fa-settings-btn');
  assert.ok(statsBtn, '#stats-btn should mount in the lobby header');
  assert.ok(settingsBtn, '#fa-settings-btn should mount in the lobby header');
  assert.strictEqual(
    h.headerControls.children.indexOf(statsBtn) + 1,
    h.headerControls.children.indexOf(settingsBtn),
    '#stats-btn should mount immediately before #fa-settings-btn on the lobby'
  );

  statsBtn.click();
  const modal = h.document.getElementById('stats-modal');
  assert.ok(modal && !modal.classList.contains('hidden'), '#stats-modal should open on lobby');
  assert.ok(
    modal.innerHTML.includes('data-stats-game="lobby"'),
    'lobby modal should render in lobby overview mode'
  );
  assert.ok(
    modal.innerHTML.includes('Arcade Statistics'),
    'lobby modal should display Arcade Statistics heading'
  );
  assert.ok(
    modal.innerHTML.includes('id="stats-lobby-empty-state"'),
    'first-time visitor with 0 played should see empty state prompt'
  );
  assert.ok(
    modal.innerHTML.includes(
      '<h3 id="stats-lobby-detail-title" class="font-headline fa-lobby-stats-empty-title">'
    ),
    'empty-state heading must expose id="stats-lobby-detail-title" for aria-labelledby'
  );
  assert.ok(
    modal.innerHTML.includes(
      'id="stats-lobby-detail" role="region" aria-labelledby="stats-lobby-detail-title"'
    ),
    '#stats-lobby-detail must be a named region via aria-labelledby'
  );
  assert.ok(
    !modal.innerHTML.includes('id="stats-lobby-detail" role="region" aria-live="polite"') &&
      !modal.innerHTML.includes('aria-live="polite"'),
    '#stats-lobby-detail must not set aria-live="polite"'
  );
  assert.ok(
    !modal.innerHTML.includes('fa-lobby-row-streak" aria-label=') &&
      !modal.innerHTML.includes('fa-lobby-row-streak is-active" aria-label='),
    '.fa-lobby-row-streak generic span must not set prohibited aria-label'
  );
  assert.ok(
    modal.innerHTML.includes(
      '<span aria-hidden="true">🔥</span> <span class="fa-sr-only">Streak: </span>0</span>'
    ),
    '.fa-lobby-row-streak should expose localized .fa-sr-only streak text beside aria-hidden flame'
  );
  for (const game of h.FootyUI.GAMES_REGISTRY) {
    assert.ok(
      modal.innerHTML.includes(`data-lobby-game-id="${game.id}"`),
      `lobby modal must list ${game.id}`
    );
  }
  h.FootyUI.closeStatsModal();
});

test('computes lobby aggregate metrics, arcade streak, per-game rows, and drill-down distributions', () => {
  const h = createHarness('/index.html');
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

  h.localStorage.setItem(
    'footy_v2_top_transfers',
    JSON.stringify({
      played: 4,
      won: 3,
      streak: 2,
      bestStreak: 3,
      lastPlayedDate: today,
      lastPuzzleNum: 150,
      history: {
        150: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today },
        149: { won: true, outcome: 'partial', score: 8, maxScore: 10, date: yesterday },
      },
    })
  );
  h.localStorage.setItem(
    'footy_v2_club_connect',
    JSON.stringify({
      played: 2,
      won: 1,
      streak: 1,
      bestStreak: 1,
      lastPlayedDate: today,
      lastPuzzleNum: 80,
      history: {
        80: { won: true, outcome: 'win', score: 2, maxScore: 5, date: today },
        79: { won: false, outcome: 'loss', score: 5, maxScore: 5, date: yesterday },
      },
    })
  );

  const lobbyData = h.FootyUI.computeLobbyStatsData(today);
  assert.strictEqual(lobbyData.totalGames, 14);
  assert.strictEqual(lobbyData.totalPlayed, 6);
  assert.strictEqual(lobbyData.totalWon, 4);
  assert.strictEqual(lobbyData.winPct, 67);
  assert.strictEqual(lobbyData.arcadeStreak, 2);
  assert.strictEqual(lobbyData.bestGameStreak, 3);
  assert.strictEqual(lobbyData.playedTodayCount, 2);

  h.FootyUI.openStatsModal('lobby');
  const modal = h.document.getElementById('stats-modal');
  assert.ok(modal.innerHTML.includes('id="stats-val-played"'), 'summary strip played metric');
  assert.ok(modal.innerHTML.includes('id="stats-val-arcadestreak"'), 'summary strip arcade streak');
  assert.ok(
    modal.innerHTML.includes('id="stats-val-bestgamestreak"'),
    'summary strip best game streak'
  );
  assert.ok(modal.innerHTML.includes('id="stats-countdown-timer"'), 'UTC countdown footer');

  // Drill down into club_connect (clue distribution) without closing the modal
  assert.strictEqual(typeof modal._faLobbySelectGame, 'function');
  modal._faLobbySelectGame('club_connect');
  const detailEl = modal.querySelector('#stats-lobby-detail');
  assert.ok(detailEl, 'detail container should exist');
  assert.ok(
    detailEl.innerHTML.includes('Club Connect') &&
      detailEl.innerHTML.includes('Clue Distribution') &&
      detailEl.innerHTML.includes('id="stats-lobby-back-btn"'),
    'drill-down should render selected game clue distribution and back button'
  );
  assert.ok(!modal.classList.contains('hidden'), 'modal must stay open during drill-down');

  // Return to overview without closing modal
  modal._faLobbyReturnToOverview();
  assert.ok(!modal.classList.contains('hidden'), 'modal must stay open after clicking back');
  h.FootyUI.closeStatsModal();
});

test('localizes lobby stats modal completely in Spanish on /es/', () => {
  const h = createHarness('/es/');
  h.fireDOMContentLoaded();
  const statsBtn = h.document.getElementById('stats-btn');
  assert.ok(statsBtn, '#stats-btn should mount on /es/');
  assert.strictEqual(statsBtn.getAttribute('aria-label'), 'Ver estadísticas');

  statsBtn.click();
  const modal = h.document.getElementById('stats-modal');
  assert.ok(modal.innerHTML.includes('Estadísticas Arcade'), 'Spanish lobby modal title');
  assert.ok(modal.innerHTML.includes('Los 14 Modos Diarios'), 'Spanish lobby modal subtitle');
  assert.ok(modal.innerHTML.includes('Racha Jugada'), 'Spanish played streak label');
  assert.ok(modal.innerHTML.includes('Mejor Racha Jugada'), 'Spanish best played streak label');
  assert.ok(modal.innerHTML.includes('Mejor Racha Ganada'), 'Spanish best win streak label');
  assert.ok(modal.innerHTML.includes('Top Fichajes'), 'Spanish localized game name');
  assert.ok(modal.innerHTML.includes('Jugar'), 'Spanish play action label');
  assert.ok(modal.innerHTML.includes('Aún no has completado puzzles'), 'Spanish empty state');
  assert.ok(
    modal.innerHTML.includes(
      'id="stats-lobby-detail" role="region" aria-labelledby="stats-lobby-detail-title"'
    ),
    'Spanish #stats-lobby-detail must use aria-labelledby without aria-live'
  );
  assert.ok(
    modal.innerHTML.includes(
      '<span aria-hidden="true">🔥</span> <span class="fa-sr-only">Racha: </span>0</span>'
    ),
    'Spanish .fa-lobby-row-streak must use .fa-sr-only Racha label'
  );
  h.FootyUI.closeStatsModal();
});

test('keeps #fa-live-polite and #fa-live-assertive non-inert while modal is open and announces desktop vs mobile game switches in EN and ES', () => {
  const today = new Date().toISOString().slice(0, 10);
  const seedStats = (h) => {
    h.localStorage.setItem(
      'footy_v2_top_transfers',
      JSON.stringify({
        played: 4,
        won: 3,
        streak: 2,
        bestStreak: 3,
        lastPlayedDate: today,
        lastPuzzleNum: 150,
        history: {
          150: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today },
        },
      })
    );
    h.localStorage.setItem(
      'footy_v2_club_connect',
      JSON.stringify({
        played: 2,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: today,
        lastPuzzleNum: 80,
        history: {
          80: { won: true, outcome: 'win', score: 2, maxScore: 5, date: today },
        },
      })
    );
  };

  // English desktop (1280px): live regions stay non-inert and game switch announces concisely
  const hEnDesktop = createHarness('/index.html', { innerWidth: 1280 });
  seedStats(hEnDesktop);
  hEnDesktop.fireDOMContentLoaded();
  hEnDesktop.FootyUI.openStatsModal('lobby');

  const politeEn = hEnDesktop.document.getElementById('fa-live-polite');
  const assertiveEn = hEnDesktop.document.getElementById('fa-live-assertive');
  assert.ok(politeEn && assertiveEn, 'FootyAnnouncer live regions must exist');
  assert.strictEqual(
    hEnDesktop.header.inert,
    true,
    'background header should be marked inert while dialog is open'
  );
  assert.ok(!politeEn.inert, '#fa-live-polite must NOT be marked inert while dialog is open');
  assert.ok(!assertiveEn.inert, '#fa-live-assertive must NOT be marked inert while dialog is open');
  assert.strictEqual(
    politeEn.getAttribute('aria-hidden'),
    null,
    '#fa-live-polite must not be aria-hidden while dialog is open'
  );

  const modalEnDesktop = hEnDesktop.document.getElementById('stats-modal');
  modalEnDesktop._faLobbySelectGame('club_connect');
  hEnDesktop.flushTimeouts();
  assert.strictEqual(
    politeEn.textContent,
    'Club Connect statistics: 2 played, 50% win rate, Won',
    'desktop English game switch should announce concise localized summary'
  );
  hEnDesktop.FootyUI.closeStatsModal();

  // Spanish desktop (1280px): announces concise Spanish summary
  const hEsDesktop = createHarness('/es/', { innerWidth: 1280 });
  seedStats(hEsDesktop);
  hEsDesktop.fireDOMContentLoaded();
  hEsDesktop.FootyUI.openStatsModal('lobby');
  const politeEs = hEsDesktop.document.getElementById('fa-live-polite');
  assert.ok(!politeEs.inert, 'Spanish #fa-live-polite must remain non-inert while dialog is open');
  const modalEsDesktop = hEsDesktop.document.getElementById('stats-modal');
  modalEsDesktop._faLobbySelectGame('club_connect');
  hEsDesktop.flushTimeouts();
  assert.strictEqual(
    politeEs.textContent,
    'Estadísticas de Conexión de Clubes: 2 jugadas, 50% victoria, Ganado',
    'desktop Spanish game switch should announce concise localized summary'
  );
  hEsDesktop.FootyUI.closeStatsModal();

  // English mobile (375px): focuses #stats-lobby-back-btn and skips live announcement
  const hEnMobile = createHarness('/index.html', { innerWidth: 375 });
  seedStats(hEnMobile);
  hEnMobile.fireDOMContentLoaded();
  hEnMobile.FootyUI.openStatsModal('lobby');
  const politeEnMobile = hEnMobile.document.getElementById('fa-live-polite');
  politeEnMobile.textContent = '';
  const modalEnMobile = hEnMobile.document.getElementById('stats-modal');
  modalEnMobile._faLobbySelectGame('club_connect');
  hEnMobile.flushTimeouts();
  assert.strictEqual(
    hEnMobile.document.activeElement?.id,
    'stats-lobby-back-btn',
    'mobile drill-down should move focus to #stats-lobby-back-btn'
  );
  assert.strictEqual(
    politeEnMobile.textContent,
    '',
    'mobile drill-down must skip live announcement to avoid double-speaking'
  );
  hEnMobile.FootyUI.closeStatsModal();

  // Spanish mobile (375px): focuses #stats-lobby-back-btn and skips live announcement
  const hEsMobile = createHarness('/es/', { innerWidth: 375 });
  seedStats(hEsMobile);
  hEsMobile.fireDOMContentLoaded();
  hEsMobile.FootyUI.openStatsModal('lobby');
  const politeEsMobile = hEsMobile.document.getElementById('fa-live-polite');
  politeEsMobile.textContent = '';
  const modalEsMobile = hEsMobile.document.getElementById('stats-modal');
  modalEsMobile._faLobbySelectGame('club_connect');
  hEsMobile.flushTimeouts();
  assert.strictEqual(
    hEsMobile.document.activeElement?.id,
    'stats-lobby-back-btn',
    'Spanish mobile drill-down should move focus to #stats-lobby-back-btn'
  );
  assert.strictEqual(
    politeEsMobile.textContent,
    '',
    'Spanish mobile drill-down must skip live announcement'
  );
  hEsMobile.FootyUI.closeStatsModal();
});

test('computes board-game metrics, Win %, score tiers, excludes bit_* archives, and highlights today', () => {
  const h = createHarness('/games/top_transfers.html');
  const today = new Date().toISOString().slice(0, 10);
  h.localStorage.setItem(
    'footy_v2_top_transfers',
    JSON.stringify({
      played: 6,
      won: 4,
      streak: 2,
      bestStreak: 5,
      lastPlayedDate: today,
      lastPuzzleNum: 140,
      history: {
        140: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today },
        139: { won: true, outcome: 'partial', score: 8, maxScore: 10, date: '2026-12-16' },
        138: { won: true, outcome: 'partial', score: 6, maxScore: 10, date: '2026-12-15' },
        137: { won: false, outcome: 'loss', score: 2, maxScore: 10, date: '2026-12-14' },
        136: { won: false, outcome: 'loss', score: 0, maxScore: 10, date: '2026-12-13' },
        135: { won: true, outcome: 'win', score: 10, maxScore: 10, date: '2026-12-12' },
        bit_101: { won: true, outcome: 'win', score: 10, maxScore: 10, date: '2026-12-11' },
      },
    })
  );

  const data = h.FootyUI.computeGameStatsData('top_transfers');
  assert.strictEqual(data.played, 6);
  assert.strictEqual(data.winPct, 67);
  assert.strictEqual(data.streak, 2);
  assert.strictEqual(data.bestStreak, 5);
  assert.strictEqual(data.hasPlayedToday, true);
  assert.strictEqual(data.totalDistributed, 6, 'bit_* archive keys must be excluded');
  assert.strictEqual(data.todayBucket, '100%');

  const byKey = Object.fromEntries(data.distribution.map((r) => [r.key, r]));
  assert.strictEqual(byKey['100%'].count, 2);
  assert.strictEqual(byKey['100%'].isToday, true);
  assert.strictEqual(byKey['75-99%'].count, 1);
  assert.strictEqual(byKey['50-74%'].count, 1);
  assert.strictEqual(byKey['1-49%'].count, 1);
  assert.strictEqual(byKey['missed'].count, 1);
});

test('computes clue-game buckets accurately for both club_connect and played_with', () => {
  const h = createHarness('/games/club_connect.html');
  const today = new Date().toISOString().slice(0, 10);

  // club_connect: score = clues needed (1..5)
  h.localStorage.setItem(
    'footy_v2_club_connect',
    JSON.stringify({
      played: 3,
      won: 2,
      streak: 1,
      bestStreak: 2,
      lastPlayedDate: today,
      lastPuzzleNum: 50,
      history: {
        50: { won: true, outcome: 'win', score: 1, maxScore: 5, date: today },
        49: { won: true, outcome: 'win', score: 4, maxScore: 5, date: '2026-12-16' },
        48: { won: false, outcome: 'loss', score: 5, maxScore: 5, date: '2026-12-15' },
      },
    })
  );
  const cc = h.FootyUI.computeGameStatsData('club_connect');
  const ccMap = Object.fromEntries(cc.distribution.map((r) => [r.key, r]));
  assert.strictEqual(cc.isClueGame, true);
  assert.strictEqual(ccMap['1'].count, 1);
  assert.strictEqual(ccMap['1'].isToday, true);
  assert.strictEqual(ccMap['4'].count, 1);
  assert.strictEqual(ccMap['missed'].count, 1);

  // played_with: score = 6 - cluesNeeded (5 -> 1 clue, 2 -> 4 clues, 0 -> missed)
  h.localStorage.setItem(
    'footy_v2_played_with',
    JSON.stringify({
      played: 3,
      won: 2,
      streak: 1,
      bestStreak: 1,
      lastPlayedDate: today,
      lastPuzzleNum: 60,
      history: {
        60: { won: true, outcome: 'win', score: 5, maxScore: 5, date: today },
        59: { won: true, outcome: 'win', score: 2, maxScore: 5, date: '2026-12-16' },
        58: { won: false, outcome: 'loss', score: 0, maxScore: 5, date: '2026-12-15' },
      },
    })
  );
  const pw = h.FootyUI.computeGameStatsData('played_with');
  const pwMap = Object.fromEntries(pw.distribution.map((r) => [r.key, r]));
  assert.strictEqual(pw.isClueGame, true);
  assert.strictEqual(pwMap['1'].count, 1);
  assert.strictEqual(pwMap['1'].isToday, true);
  assert.strictEqual(pwMap['4'].count, 1);
  assert.strictEqual(pwMap['missed'].count, 1);
});

test('renders zero-history empty state and hides countdown footer when today is unplayed', () => {
  const h = createHarness('/games/top_transfers.html');
  h.fireDOMContentLoaded();
  const statsBtn = h.document.getElementById('stats-btn');
  statsBtn.click();

  const modal = h.document.getElementById('stats-modal');
  assert.ok(modal && !modal.classList.contains('hidden'), '#stats-modal should open');
  assert.ok(
    modal.innerHTML.includes('id="stats-empty-state"'),
    'empty state should render for 0 played'
  );
  assert.ok(
    modal.innerHTML.includes('fa-stats-footer hidden'),
    'footer should be hidden before today is completed'
  );
  assert.ok(h.FootyUI.FootyDialog.isOpen(modal), 'FootyDialog should track #stats-modal as open');

  h.FootyUI.closeStatsModal();
  assert.ok(modal.classList.contains('hidden'), '#stats-modal should hide on close');
  assert.strictEqual(h.document.activeElement, statsBtn, 'focus should restore to #stats-btn');
});

test('renders Spanish copy on /es/games/* including % Victoria and Estadísticas', () => {
  const h = createHarness('/es/games/top_transfers.html');
  h.fireDOMContentLoaded();
  const statsBtn = h.document.getElementById('stats-btn');
  assert.strictEqual(statsBtn.getAttribute('aria-label'), 'Ver estadísticas');

  statsBtn.click();
  const modal = h.document.getElementById('stats-modal');
  assert.ok(modal.innerHTML.includes('Top Fichajes'), 'should localize game title to Spanish');
  assert.ok(modal.innerHTML.includes('Estadísticas'), 'should localize subtitle to Spanish');
  assert.ok(modal.innerHTML.includes('% Victoria'), 'should render % Victoria');
  assert.ok(
    modal.innerHTML.includes('Distribución de Puntuación'),
    'should localize distribution heading'
  );
  assert.ok(modal.innerHTML.includes('Completa el puzzle de hoy'), 'should localize empty state');
  h.FootyUI.closeStatsModal();
});

test('scopes stats modal to active league storage, shows league subtitle, and hides UTC countdown', () => {
  const h = createHarness('/games/top_scorers.html');
  const today = new Date().toISOString().slice(0, 10);
  // Seed Daily Mode stats (must NOT leak into League Mode)
  h.localStorage.setItem(
    'footy_v2_top_scorers',
    JSON.stringify({
      played: 15,
      won: 10,
      streak: 5,
      bestStreak: 8,
      lastPlayedDate: today,
      lastPuzzleNum: 42,
      history: {
        42: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today },
      },
    })
  );
  // Seed League Mode stats
  h.localStorage.setItem(
    'footy_v2_top_scorers_league_premier-league',
    JSON.stringify({
      played: 3,
      won: 3,
      streak: 3,
      bestStreak: 3,
      lastPlayedDate: today,
      lastPuzzleNum: 3,
      history: {
        1: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today },
        2: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today },
        3: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today },
      },
    })
  );

  h.window.FootyLeagueMode = {
    active: {
      slug: 'premier-league',
      gameId: 'top_scorers',
      leagueName: 'Premier League',
      storageGameId: 'top_scorers_league_premier-league',
    },
  };

  h.fireDOMContentLoaded();
  const data = h.FootyUI.computeGameStatsData('top_scorers');
  assert.strictEqual(data.played, 3, 'must read league-scoped played count, not daily 15');
  assert.strictEqual(data.won, 3, 'must read league-scoped won count');
  assert.strictEqual(data.winPct, 100);
  assert.strictEqual(data.streak, 3);

  h.FootyUI.openStatsModal('top_scorers');
  const modal = h.document.getElementById('stats-modal');
  assert.ok(
    modal.innerHTML.includes('Premier League • Statistics'),
    'subtitle must display active league name'
  );
  assert.ok(
    modal.innerHTML.includes('data-league="premier-league"'),
    'stats card must carry data-league attribute'
  );
  assert.ok(
    modal.innerHTML.includes('fa-stats-footer hidden'),
    'UTC daily countdown footer must be hidden in League Mode'
  );
  h.FootyUI.closeStatsModal();
});

test('tracks all three lobby modal game CTAs with useBeacon: true (empty_state, row, and post-drill-down detail)', () => {
  const h = createHarness('/index.html');
  h.localStorage.setItem('playmaker_cookie_consent', 'granted');
  h.fireDOMContentLoaded();

  h.FootyUI.openStatsModal('lobby');
  const modal = h.document.getElementById('stats-modal');
  const firstGameId = h.FootyUI.GAMES_REGISTRY[0].id;

  // Verify markup carries data-lobby-cta-game and data-lobby-cta-surface on empty_state and row CTAs
  assert.ok(
    modal.innerHTML.includes(
      `id="stats-lobby-start-btn" data-lobby-cta-game="${firstGameId}" data-lobby-cta-surface="empty_state"`
    ),
    '#stats-lobby-start-btn must carry data-lobby-cta-game and data-lobby-cta-surface="empty_state"'
  );
  assert.ok(
    modal.innerHTML.includes(
      'class="fa-lobby-stats-play-link" data-lobby-cta-game="top_transfers" data-lobby-cta-surface="row"'
    ),
    '.fa-lobby-stats-play-link must carry data-lobby-cta-game and data-lobby-cta-surface="row"'
  );

  // Drill down into club_connect and verify .fa-lobby-detail-play-btn carries detail CTA attributes
  modal._faLobbySelectGame('club_connect');
  const detailEl = modal.querySelector('#stats-lobby-detail');
  assert.ok(
    detailEl.innerHTML.includes(
      'class="fa-lobby-detail-play-btn" data-lobby-cta-game="club_connect" data-lobby-cta-surface="detail"'
    ),
    '.fa-lobby-detail-play-btn must carry data-lobby-cta-game and data-lobby-cta-surface="detail"'
  );

  const bodyEl = h.document.getElementById('stats-lobby-body');
  assert.ok(bodyEl, '#stats-lobby-body must exist for delegated CTA tracking');

  const cases = [
    { gameId: firstGameId, surface: 'empty_state' },
    { gameId: 'top_transfers', surface: 'row' },
    { gameId: 'club_connect', surface: 'detail' },
  ];

  for (const { gameId, surface } of cases) {
    const prevBeaconCount = h.beaconCalls.length;
    const prevGtagCount = h.gtagCalls.length;
    const fakeAnchor = {
      getAttribute: (k) =>
        k === 'data-lobby-cta-game' ? gameId : k === 'data-lobby-cta-surface' ? surface : null,
    };
    const fakeChildTarget = {
      closest: (sel) => (sel === 'a[data-lobby-cta-game]' ? fakeAnchor : null),
    };
    bodyEl.dispatchEvent({ type: 'click', target: fakeChildTarget });

    const newGtagEvents = h.gtagCalls
      .slice(prevGtagCount)
      .filter((args) => args[0] === 'event' && args[1] === 'stats_modal_game_click');
    assert.strictEqual(
      newGtagEvents.length,
      1,
      `stats_modal_game_click should fire once for ${surface} CTA`
    );
    const gtagParams = newGtagEvents[0][2];
    assert.strictEqual(gtagParams.game_id, 'lobby');
    assert.strictEqual(gtagParams.from_game, 'lobby');
    assert.strictEqual(gtagParams.to_game, gameId);
    assert.strictEqual(gtagParams.extra_details, `surface: ${surface}`);
    assert.strictEqual(
      gtagParams.transport_type,
      'beacon',
      `stats_modal_game_click for ${surface} must set beacon transport`
    );
    assert.strictEqual(
      h.beaconCalls.length,
      prevBeaconCount + 1,
      `stats_modal_game_click for ${surface} must flush immediately via navigator.sendBeacon`
    );
  }

  h.FootyUI.closeStatsModal();
});

test('keeps computeLobbyStatsData daily-only even when a custom scope resolver is active', () => {
  const h = createHarness('/index.html');
  const today = new Date().toISOString().slice(0, 10);

  h.localStorage.setItem(
    'footy_v2_top_transfers',
    JSON.stringify({
      played: 4,
      won: 3,
      streak: 2,
      bestStreak: 3,
      lastPlayedDate: today,
      lastPuzzleNum: 150,
      history: {
        150: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today },
      },
    })
  );
  h.localStorage.setItem(
    'footy_v2_top_transfers_league_premier-league',
    JSON.stringify({
      played: 9,
      won: 9,
      streak: 9,
      bestStreak: 9,
      lastPlayedDate: today,
      lastPuzzleNum: 9,
      history: {
        9: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today },
      },
    })
  );

  h.FootyUI.FootyStorage.setScopeResolver((gid) =>
    gid === 'top_transfers' ? 'top_transfers_league_premier-league' : gid
  );

  try {
    const lobbyData = h.FootyUI.computeLobbyStatsData(today);
    const ttEntry = lobbyData.games.find((g) => g.id === 'top_transfers');
    assert.strictEqual(
      lobbyData.totalPlayed,
      4,
      'computeLobbyStatsData must use daily-only stats and ignore custom scope resolver'
    );
    assert.strictEqual(lobbyData.totalWon, 3);
    assert.strictEqual(lobbyData.bestGameStreak, 3);
    assert.strictEqual(ttEntry.data.played, 4);

    const scopedData = h.FootyUI.computeGameStatsData('top_transfers');
    assert.strictEqual(
      scopedData.played,
      9,
      'computeGameStatsData without dailyOnly must still honor active scope resolver'
    );
  } finally {
    h.FootyUI.FootyStorage.setScopeResolver(null);
  }
});

test('renders Best Time and Avg Time in lobby detail matching in-game modal in English with -- fallback', () => {
  const h = createHarness('/index.html');
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

  h.localStorage.setItem(
    'footy_v2_top_transfers',
    JSON.stringify({
      played: 3,
      won: 3,
      streak: 3,
      bestStreak: 3,
      lastPlayedDate: today,
      lastPuzzleNum: 150,
      history: {
        150: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today, solveTimeSec: 42 },
        149: {
          won: true,
          outcome: 'win',
          score: 10,
          maxScore: 10,
          date: yesterday,
          solveTimeSec: 94,
        },
        148: {
          won: true,
          outcome: 'partial',
          score: 8,
          maxScore: 10,
          date: '2026-12-15',
          solveTimeSec: 68,
        },
      },
    })
  );
  h.localStorage.setItem(
    'footy_v2_player_chain',
    JSON.stringify({
      played: 1,
      won: 0,
      streak: 0,
      bestStreak: 0,
      lastPlayedDate: today,
      lastPuzzleNum: 40,
      history: {
        40: { won: false, outcome: 'loss', score: 0, maxScore: 10, date: today },
      },
    })
  );

  // Compare in-game stats modal speed row against lobby detail speed row
  h.FootyUI.openStatsModal('top_transfers');
  const gameModal = h.document.getElementById('stats-modal');
  assert.ok(
    gameModal.innerHTML.includes('id="stats-val-besttime"') &&
      gameModal.innerHTML.includes('>0:42<'),
    'in-game stats modal should format Best Time as 0:42'
  );
  assert.ok(
    gameModal.innerHTML.includes('id="stats-val-avgtime"') &&
      gameModal.innerHTML.includes('>1:08<'),
    'in-game stats modal should format Avg Time as 1:08'
  );
  h.FootyUI.closeStatsModal();

  h.FootyUI.openStatsModal('lobby');
  const lobbyModal = h.document.getElementById('stats-modal');
  const html = lobbyModal.innerHTML;
  assert.ok(
    html.includes('id="stats-lobby-speed-row"'),
    'lobby detail should render shared speed row'
  );
  assert.ok(
    html.includes('id="stats-lobby-val-besttime"') && html.includes('>0:42<'),
    'lobby detail should display Best Time matching in-game modal'
  );
  assert.ok(
    html.includes('id="stats-lobby-val-avgtime"') && html.includes('>1:08<'),
    'lobby detail should display Avg Time matching in-game modal'
  );
  assert.ok(html.includes('Best Time'), 'lobby detail should render English Best Time label');
  assert.ok(html.includes('Avg Time'), 'lobby detail should render English Avg Time label');
  assert.ok(
    html.indexOf('fa-lobby-mini-grid') < html.indexOf('stats-lobby-speed-row') &&
      html.indexOf('stats-lobby-speed-row') < html.indexOf('fa-lobby-detail-dist'),
    'lobby speed row must render between .fa-lobby-mini-grid and .fa-lobby-detail-dist'
  );
  assert.ok(
    html.includes('<div class="fa-lobby-detail-nav">') &&
      !html.includes('fa-lobby-detail-nav has-play-action') &&
      html.includes('id="stats-lobby-back-btn"'),
    'completed game detail nav should omit has-play-action while keeping #stats-lobby-back-btn in DOM'
  );

  // Untimed completed game falls back to --
  lobbyModal._faLobbySelectGame('player_chain');
  const detailEl = lobbyModal.querySelector('#stats-lobby-detail');
  assert.ok(
    detailEl.innerHTML.includes(
      'id="stats-lobby-val-besttime" class="font-headline fa-stats-speed-val is-accent">--<'
    ) &&
      detailEl.innerHTML.includes(
        'id="stats-lobby-val-avgtime" class="font-headline fa-stats-speed-val">--<'
      ),
    'lobby detail should fall back to -- when no timed wins exist'
  );

  // Unplayed game marks detail nav with has-play-action
  lobbyModal._faLobbySelectGame('top_scorers');
  assert.ok(
    detailEl.innerHTML.includes('class="fa-lobby-detail-nav has-play-action"'),
    'unplayed game detail nav should include has-play-action'
  );
  h.FootyUI.closeStatsModal();
});

test('renders localized Mejor Tiempo and Tiempo Medio in Spanish lobby detail modal', () => {
  const h = createHarness('/es/');
  const today = new Date().toISOString().slice(0, 10);

  h.localStorage.setItem(
    'footy_v2_top_transfers',
    JSON.stringify({
      played: 2,
      won: 2,
      streak: 2,
      bestStreak: 2,
      lastPlayedDate: today,
      lastPuzzleNum: 150,
      history: {
        150: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today, solveTimeSec: 42 },
        149: {
          won: true,
          outcome: 'win',
          score: 10,
          maxScore: 10,
          date: '2026-12-16',
          solveTimeSec: 94,
        },
      },
    })
  );

  h.FootyUI.openStatsModal('lobby');
  const modal = h.document.getElementById('stats-modal');
  assert.ok(
    modal.innerHTML.includes('Mejor Tiempo'),
    'Spanish lobby detail should render Mejor Tiempo'
  );
  assert.ok(
    modal.innerHTML.includes('Tiempo Medio'),
    'Spanish lobby detail should render Tiempo Medio'
  );
  assert.ok(modal.innerHTML.includes('>0:42<'), 'Spanish lobby detail should format Best Time');
  assert.ok(modal.innerHTML.includes('>1:08<'), 'Spanish lobby detail should format Avg Time');

  modal._faLobbySelectGame('club_connect');
  const detailEl = modal.querySelector('#stats-lobby-detail');
  assert.ok(
    detailEl.innerHTML.includes('Mejor Tiempo') &&
      detailEl.innerHTML.includes('Tiempo Medio') &&
      detailEl.innerHTML.includes('>--<'),
    'Spanish lobby detail should render -- fallback when game has no timed wins'
  );
  h.FootyUI.closeStatsModal();
});

test('keeps repair_available comeback CTA and recoverableStreak visible after today first play', () => {
  const today = new Date().toISOString().slice(0, 10);
  const shift = (iso, delta) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
  };
  const days = [-5, -4, -3, -2].map((delta) => shift(today, delta));

  const h = createHarness('/index.html');
  const todayNum = h.FootyUI.getGamePuzzleNum('top_transfers', today);
  h.localStorage.setItem(
    'footy_v2_top_transfers',
    JSON.stringify({
      played: 5,
      won: 5,
      streak: 1,
      bestStreak: 4,
      lastPlayedDate: today,
      lastPuzzleNum: todayNum,
      history: {
        ...Object.fromEntries(
          days.map((date, idx) => [String(50 + idx), { won: true, score: 5, maxScore: 5, date }])
        ),
        [String(todayNum)]: { won: true, outcome: 'win', score: 5, maxScore: 5, date: today },
      },
    })
  );
  h.localStorage.setItem(
    'footy_v2_arcade_streak',
    JSON.stringify({
      version: 1,
      current: 1,
      best: 4,
      freezes: 0,
      lastPlayedDate: today,
      lastEarnedAtStreak: 0,
      frozenDates: [],
      repairedDates: [],
    })
  );

  const summary = h.FootyUI.computeLobbyStatsData();
  assert.strictEqual(summary.playedTodayCount, 1);
  assert.strictEqual(summary.comebackStatus, 'repair_available');
  assert.strictEqual(summary.recoverableStreak, 4);
  assert.strictEqual(summary.displayArcadeStreak, 4);
  assert.ok(summary.comebackCta?.href?.endsWith('_d1.html'));

  h.FootyUI.openStatsModal('lobby');
  const modal = h.document.getElementById('stats-modal');
  assert.ok(modal.innerHTML.includes('id="stats-val-comeback-tag"'));
  assert.ok(modal.innerHTML.includes('id="stats-streak-comeback-cta"'));
  assert.ok(modal.innerHTML.includes('Your 4-day Played Streak can be repaired!'));
  h.FootyUI.closeStatsModal();
});

test('computeLobbyStatsData emits root-relative URLs and localized Spanish titles on nested EN/ES routes', () => {
  const enH = createHarness('/awards/ballon-dor/');
  const enData = enH.FootyUI.computeLobbyStatsData();
  assert.strictEqual(enData.games.length, 14);
  for (const g of enData.games) {
    assert.strictEqual(
      g.href,
      `/games/${g.id}.html`,
      `EN nested route must emit root-relative /games/${g.id}.html`
    );
  }

  const esH = createHarness('/es/premios/balon-de-oro/');
  // Load the actual built compact Spanish shell i18n bundle to verify game_<id> keys are present
  const esShellI18nCode = fs.readFileSync(
    path.join(ROOT_DIR, 'games/footy-i18n-shell.es.min.js'),
    'utf8'
  );
  const esShellSb = {
    window: {},
    document: {},
    location: { pathname: '/es/premios/balon-de-oro/' },
  };
  vm.runInNewContext(esShellI18nCode, esShellSb);
  const esShellDict = esShellSb.window.FootyI18n.TRANSLATIONS.es;
  const esData = esH.FootyUI.computeLobbyStatsData();
  assert.strictEqual(esData.games.length, 14);
  for (const g of esData.games) {
    assert.strictEqual(
      g.href,
      `/es/games/${g.id}.html`,
      `ES nested route must emit root-relative /es/games/${g.id}.html`
    );
    const expectedName = esShellDict[`game_${g.id}`];
    assert.ok(
      typeof expectedName === 'string' && expectedName.length > 0,
      `footy-i18n-shell.es.min.js must include game_${g.id}`
    );
    assert.strictEqual(
      g.name,
      expectedName,
      `ES nested route must localize ${g.id} to "${expectedName}"`
    );
  }
  assert.strictEqual(
    esData.games.find((g) => g.id === 'top_transfers')?.name,
    'Top Fichajes',
    'top_transfers should render as Top Fichajes on Spanish routes'
  );
});

test('opens lobby and game statistics modals without error when storage throws SecurityError', () => {
  const lobbyH = createHarness('/index.html', { throwingStorage: true });
  lobbyH.fireDOMContentLoaded();
  const lobbyBtn = lobbyH.document.getElementById('stats-btn');
  assert.ok(lobbyBtn, '#stats-btn should mount on lobby even when storage is restricted');

  assert.doesNotThrow(() => lobbyBtn.click(), 'opening lobby stats must not throw SecurityError');
  const lobbyModal = lobbyH.document.getElementById('stats-modal');
  assert.ok(
    lobbyModal && !lobbyModal.classList.contains('hidden'),
    '#stats-modal should open cleanly on lobby with restricted storage'
  );
  assert.ok(
    lobbyModal.innerHTML.includes('Arcade Statistics'),
    'lobby modal should render overview content when storage is restricted'
  );
  lobbyH.FootyUI.closeStatsModal();

  const gameH = createHarness('/games/top_transfers.html', { throwingStorage: true });
  gameH.fireDOMContentLoaded();
  const gameBtn = gameH.document.getElementById('stats-btn');
  assert.ok(gameBtn, '#stats-btn should mount on game page even when storage is restricted');

  assert.doesNotThrow(() => gameBtn.click(), 'opening game stats must not throw SecurityError');
  const gameModal = gameH.document.getElementById('stats-modal');
  assert.ok(
    gameModal && !gameModal.classList.contains('hidden'),
    '#stats-modal should open cleanly on game page with restricted storage'
  );
  gameH.FootyUI.closeStatsModal();
});

test('handles corrupted localStorage stats records gracefully and clamps winPct to 0..100', () => {
  const h = createHarness('/index.html');
  const today = new Date().toISOString().slice(0, 10);

  h.localStorage.setItem(
    'footy_v2_top_transfers',
    JSON.stringify({
      played: 5,
      won: 4,
      streak: 2,
      bestStreak: 3,
      lastPlayedDate: today,
      lastPuzzleNum: 150,
      history: {
        150: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today, solveTimeSec: 38 },
        bad: null,
        strEntry: 'corrupt',
      },
    })
  );
  h.localStorage.setItem('footy_v2_club_connect', 'null');
  h.localStorage.setItem(
    'footy_v2_top_scorers',
    JSON.stringify({
      played: -5,
      won: 99,
      streak: 'bad',
      bestStreak: null,
      lastPlayedDate: 123,
      history: 'not-an-object',
    })
  );
  h.localStorage.setItem('footy_v2_player_chain', '{broken json');

  const summary = h.FootyUI.computeLobbyStatsData();
  assert.strictEqual(summary.totalPlayed, 5, 'corrupted negative played must clamp to 0');
  assert.strictEqual(summary.totalWon, 4, 'corrupted won > played must clamp to played');
  assert.strictEqual(summary.winPct, 80, 'overall lobby winPct must stay within 0..100');

  const tsData = h.FootyUI.computeGameStatsData('top_scorers');
  assert.strictEqual(tsData.played, 0);
  assert.strictEqual(tsData.won, 0);
  assert.strictEqual(tsData.winPct, 0);

  assert.doesNotThrow(
    () => h.FootyUI.openStatsModal('lobby'),
    'opening lobby stats modal with corrupted storage records must not throw'
  );
  const modal = h.document.getElementById('stats-modal');
  assert.ok(modal && !modal.classList.contains('hidden'), '#stats-modal should open cleanly');
  assert.ok(modal.innerHTML.includes('80%'), 'lobby modal should display clamped 80% win rate');
  assert.ok(!modal.innerHTML.includes('NaN'), 'lobby modal must never render NaN');
  h.FootyUI.closeStatsModal();
});

test('exposes date arrays and renders Monthly Streak Calendar tab with state precedence, ARIA labels, and bounds', () => {
  const h = createHarness('/index.html');
  h.localStorage.setItem('playmaker_cookie_consent', 'granted');
  const refDate = '2026-12-28';

  h.localStorage.setItem(
    'footy_v2_top_transfers',
    JSON.stringify({
      played: 4,
      won: 3,
      streak: 3,
      bestStreak: 3,
      lastPlayedDate: refDate,
      lastPuzzleNum: 150,
      history: {
        147: { won: true, outcome: 'win', score: 10, maxScore: 10, date: '2026-12-10' },
        148: { won: true, outcome: 'win', score: 10, maxScore: 10, date: '2026-12-27' },
        149: { won: true, outcome: 'win', score: 10, maxScore: 10, date: refDate },
      },
    })
  );
  h.localStorage.setItem(
    'footy_v2_arcade_streak',
    JSON.stringify({
      version: 1,
      current: 3,
      best: 5,
      freezes: 1,
      lastPlayedDate: refDate,
      lastEarnedAtStreak: 5,
      frozenDates: ['2026-12-16'],
      repairedDates: ['2026-12-10'],
    })
  );

  const lobbyData = h.FootyUI.computeLobbyStatsData(refDate);
  assert.strictEqual(lobbyData.todayDate, refDate);
  assert.deepStrictEqual(Array.from(lobbyData.playedDates), [
    '2026-12-10',
    '2026-12-27',
    '2026-12-28',
  ]);
  assert.deepStrictEqual(Array.from(lobbyData.frozenDates), ['2026-12-16']);
  assert.deepStrictEqual(Array.from(lobbyData.repairedDates), ['2026-12-10']);

  h.FootyUI.openStatsModal('lobby', null, { view: 'calendar', referenceDate: refDate });
  const modal = h.document.getElementById('stats-modal');
  assert.ok(
    modal && !modal.classList.contains('hidden'),
    '#stats-modal must open on calendar view'
  );
  assert.ok(
    modal.innerHTML.includes('id="stats-tab-calendar"') &&
      modal.innerHTML.includes('aria-selected="true" aria-controls="stats-streak-calendar"'),
    'Calendar tab must be active when opened with view: calendar'
  );
  assert.ok(
    modal.innerHTML.includes('id="stats-streak-calendar"'),
    '#stats-streak-calendar panel must render'
  );
  // Semantic HTML table with 7 visible <th scope="col"> weekday headers and 7-column <tr> rows
  assert.ok(
    modal.innerHTML.includes(
      '<table class="fa-cal-table" id="stats-cal-grid" aria-labelledby="stats-cal-month-title">'
    ),
    '#stats-cal-grid must render as a semantic <table> labeled by the month title'
  );
  assert.ok(
    !modal.innerHTML.includes('role="grid"') && !modal.innerHTML.includes('role="gridcell"'),
    'Calendar must not use role="grid" or role="gridcell"'
  );
  const weekdayThMatches =
    modal.innerHTML.match(/<th scope="col" class="fa-cal-weekday">[^<]+<\/th>/g) || [];
  assert.strictEqual(
    weekdayThMatches.length,
    7,
    'Calendar <thead> must contain seven visible <th scope="col"> weekday headers'
  );
  assert.ok(
    !modal.innerHTML.includes('class="fa-cal-weekday" aria-hidden="true"'),
    'Weekday headers must not be hidden from assistive technologies'
  );
  const tbodyMatch = modal.innerHTML.match(/<tbody>([\s\S]*?)<\/tbody>/);
  assert.ok(tbodyMatch, 'Calendar table must contain a <tbody>');
  const weekRowMatches = tbodyMatch[1].match(/<tr>[\s\S]*?<\/tr>/g) || [];
  assert.strictEqual(
    weekRowMatches.length,
    5,
    'December 2026 (starts Tuesday, 31 days) must render 5 week rows'
  );
  for (const rowHtml of weekRowMatches) {
    const tdCount = (rowHtml.match(/<td\b/g) || []).length;
    assert.strictEqual(tdCount, 7, 'Every calendar week row must contain exactly 7 <td> cells');
  }
  // Repaired takes precedence over played when date is in both arrays
  assert.ok(
    modal.innerHTML.includes('data-cal-date="2026-12-10" data-cal-state="repaired"'),
    '2026-12-10 in both playedDates and repairedDates must classify as repaired'
  );
  assert.ok(
    modal.innerHTML.includes('data-cal-date="2026-12-16" data-cal-state="frozen"'),
    '2026-12-16 must classify as frozen'
  );
  assert.ok(
    modal.innerHTML.includes('data-cal-date="2026-12-27" data-cal-state="played"'),
    '2026-12-27 must classify as played'
  );
  assert.ok(
    modal.innerHTML.includes(
      'data-cal-date="2026-12-28" data-cal-state="played" data-cal-today="true"'
    ),
    'Today cell must carry is-today / data-cal-today="true"'
  );
  assert.ok(
    modal.innerHTML.includes('data-cal-date="2026-12-29" data-cal-state="future"'),
    'Future days must classify as future'
  );
  assert.ok(
    modal.innerHTML.includes('data-cal-date="2026-12-03" data-cal-state="missed"'),
    'Unplayed past days must classify as missed'
  );
  // Localized UTC ARIA labels
  assert.ok(
    modal.innerHTML.includes('aria-label="December 28, 2026, Today, Played"'),
    'Today played cell must include full UTC date, Today, and Played in ARIA label'
  );
  assert.ok(
    modal.innerHTML.includes('aria-label="December 10, 2026, Repaired"'),
    'Repaired cell must include full UTC date and Repaired in ARIA label'
  );
  assert.ok(
    modal.innerHTML.includes('aria-label="December 16, 2026, Frozen"'),
    'Frozen cell must include full UTC date and Frozen in ARIA label'
  );
  // Next month button disabled on current UTC month
  assert.ok(
    modal.innerHTML.includes(
      'id="stats-cal-next" type="button" class="fa-cal-nav-btn" aria-label="Next month" disabled'
    ),
    'Next month button must be disabled on the current UTC month'
  );
  // Monthly totals: 2 played (27, 28), 1 frozen (16), 1 repaired (10)
  assert.ok(modal.innerHTML.includes('2 Played'), 'Summary must count non-repaired played days');
  assert.ok(modal.innerHTML.includes('1 Frozen'), 'Summary must count frozen days');
  assert.ok(modal.innerHTML.includes('1 Repaired'), 'Summary must count repaired days');

  // Navigating backward to an empty month shows empty-month note and enables Next month
  modal._faLobbySetCalendarMonth(2026, 10); // November 2026
  const calEl = h.document.getElementById('stats-streak-calendar');
  assert.ok(calEl.innerHTML.includes('id="stats-cal-empty"'), 'Empty month must render empty note');
  assert.ok(
    !calEl.innerHTML.includes('aria-label="Next month" disabled'),
    'Next month button must be enabled when viewing a past month'
  );

  // Clamping backward navigation to 12 months back disables Prev button
  modal._faLobbySetCalendarMonth(2024, 0);
  assert.ok(
    calEl.innerHTML.includes('data-cal-year="2025" data-cal-month="11"'),
    'Backward navigation must clamp to 12 months before todayDate when no older dates exist'
  );
  assert.ok(
    calEl.innerHTML.includes('aria-label="Previous month" disabled'),
    'Previous month button must be disabled at lower bound'
  );

  // 3-tab switching via _faLobbySetView
  const prevSwitchCount = h.gtagCalls.filter(
    (a) => a[0] === 'event' && a[1] === 'stats_modal_view_switch'
  ).length;
  modal._faLobbySetView('trophies');
  modal._faLobbySetView('overview');
  modal._faLobbySetView('calendar');
  const nextSwitchCount = h.gtagCalls.filter(
    (a) => a[0] === 'event' && a[1] === 'stats_modal_view_switch'
  ).length;
  assert.strictEqual(
    nextSwitchCount,
    prevSwitchCount + 3,
    'Switching across trophies, overview, and calendar must track 3 stats_modal_view_switch events'
  );

  h.FootyUI.closeStatsModal();
});

test('localizes Monthly Streak Calendar tab and ARIA labels in ES and PT-BR', () => {
  for (const [pathname, expectedTab, expectedEmpty, expectedPlayed] of [
    ['/es/index.html', 'Calendario', 'Sin actividad de racha en este mes.', 'Jugado'],
    ['/pt/index.html', 'Calendário', 'Sem atividade de sequência neste mês.', 'Jogado'],
  ]) {
    const h = createHarness(pathname);
    h.FootyUI.openStatsModal('lobby', null, { view: 'calendar', referenceDate: '2026-12-28' });
    const modal = h.document.getElementById('stats-modal');
    assert.ok(
      modal.innerHTML.includes(`>${expectedTab}<`),
      `${pathname}: expected ${expectedTab} tab`
    );
    assert.ok(
      modal.innerHTML.includes(expectedEmpty),
      `${pathname}: expected localized empty-month note`
    );
    assert.ok(
      modal.innerHTML.includes(expectedPlayed),
      `${pathname}: expected localized Played label`
    );
    h.FootyUI.closeStatsModal();
  }
});

test('stats streak-risk remind button falls back to Settings when push is unavailable', () => {
  const h = createHarness('/index.html');
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  h.localStorage.setItem(
    'footy_v2_arcade_streak',
    JSON.stringify({
      version: 1,
      current: 3,
      best: 5,
      lastPlayedDate: yesterday,
      freezes: 0,
      maxFreezes: 2,
      lastEarnedAtStreak: 0,
      frozenDates: [],
      repairedDates: [],
    })
  );
  h.localStorage.setItem(
    'footy_v2_top_transfers',
    JSON.stringify({
      played: 3,
      won: 3,
      streak: 3,
      bestStreak: 3,
      lastPlayedDate: yesterday,
      lastPuzzleNum: 99,
      history: { 99: { won: true, outcome: 'win', score: 5, maxScore: 5, date: yesterday } },
    })
  );
  let openedSettingsOpts = null;
  h.FootyUI.openSettingsModal = (_trigger, opts) => {
    openedSettingsOpts = opts;
  };
  h.FootyUI.openStatsModal('lobby');
  const statsModal = h.document.getElementById('stats-modal');
  const remindBtn = statsModal.querySelector('#stats-streak-risk-remind-btn');
  assert.ok(remindBtn, 'Expected #stats-streak-risk-remind-btn when streak is at risk');
  remindBtn.click();
  assert.strictEqual(
    statsModal.classList.contains('hidden'),
    true,
    'Stats modal must close when falling back to Settings on non-push browser'
  );
  assert.deepStrictEqual(
    { ...openedSettingsOpts },
    {
      focusSection: 'reminders',
      entrySource: 'stats_streak_risk_banner',
    }
  );
});

test('interactive streak calendar renders buttons in 90-day window, static future/old cells, and updates day-detail strip', () => {
  const h = createHarness('/index.html');
  h.localStorage.setItem('playmaker_cookie_consent', 'granted');
  const refDate = '2026-12-28';
  h.localStorage.setItem(
    'footy_v2_arcade_streak',
    JSON.stringify({
      version: 1,
      current: 0,
      best: 5,
      lastPlayedDate: '2026-12-26',
      freezes: 0,
      maxFreezes: 2,
      lastEarnedAtStreak: 0,
      frozenDates: ['2026-12-16'],
      repairedDates: ['2026-12-10'],
      playedDates: ['2026-12-10', '2026-12-25', '2026-12-26'],
      previousStreak: 5,
    })
  );
  h.localStorage.setItem(
    'footy_v2_top_transfers',
    JSON.stringify({
      played: 2,
      won: 1,
      streak: 0,
      bestStreak: 1,
      lastPlayedDate: '2026-12-26',
      lastPuzzleNum: 153,
      history: {
        152: { date: '2026-12-25', won: false, outcome: 'loss', score: 2, maxScore: 5 },
        153: { date: '2026-12-26', won: true, outcome: 'win', score: 5, maxScore: 5 },
      },
    })
  );
  h.localStorage.setItem(
    'footy_v2_club_connect',
    JSON.stringify({
      played: 1,
      won: 1,
      streak: 0,
      bestStreak: 1,
      lastPlayedDate: '2026-12-26',
      lastPuzzleNum: 149,
      history: {
        149: { date: '2026-12-26', won: true, outcome: 'win', score: 2, maxScore: 5 },
      },
    })
  );

  const lobbyData = h.FootyUI.computeLobbyStatsData(refDate);
  assert.ok(lobbyData.activityByDate, 'computeLobbyStatsData must expose activityByDate map');
  assert.strictEqual(
    lobbyData.activityByDate['2026-12-26'].length,
    2,
    '2026-12-26 must index both played games'
  );
  assert.deepStrictEqual(
    Array.from(lobbyData.activityByDate['2026-12-26'], (e) => `${e.gameId}:${e.outcome}`),
    ['top_transfers:won', 'club_connect:won']
  );

  h.FootyUI.openStatsModal('lobby', null, { view: 'calendar', referenceDate: refDate });
  const modal = h.document.getElementById('stats-modal');
  const calEl = h.document.getElementById('stats-streak-calendar');
  const getDetailHtml = () => {
    const d = h.document.getElementById('stats-cal-day-detail');
    return d && d.innerHTML ? d.innerHTML : calEl.innerHTML;
  };

  // Playable dates within 90-day window render as <button type="button" class="fa-cal-cell ..."> with aria-pressed
  assert.ok(
    modal.innerHTML.includes(
      '<button type="button" class="fa-cal-cell is-missed is-interactive" data-cal-date="2026-12-27" data-cal-state="missed" aria-pressed="false"'
    ),
    'Yesterday missed date inside 90-day window must render as an interactive button with aria-pressed="false"'
  );
  assert.ok(
    modal.innerHTML.includes(
      '<button type="button" class="fa-cal-cell is-played is-interactive" data-cal-date="2026-12-26" data-cal-state="played" aria-pressed="false"'
    ),
    'Played date inside 90-day window must render as an interactive button'
  );
  // Future dates remain static <div>
  assert.ok(
    modal.innerHTML.includes(
      'data-cal-date="2026-12-29" data-cal-state="future" aria-label="December 29, 2026, Upcoming" title="December 29, 2026, Upcoming"><div class="fa-cal-cell is-future">'
    ),
    'Future date must render as a static <div>'
  );
  assert.ok(
    modal.innerHTML.includes('id="stats-cal-day-detail"'),
    '#stats-cal-day-detail container must render below #stats-cal-grid'
  );

  // Select yesterday (2026-12-27) when repair_available -> shows repair CTA (_d1.html)
  modal._faLobbySelectCalendarDate('2026-12-27');
  const yesterdayHtml = getDetailHtml();
  assert.ok(
    yesterdayHtml.includes('id="stats-cal-repair-cta"') && yesterdayHtml.includes('_d1.html'),
    'Selecting yesterday with repair_available must surface streak-repair _d1.html CTA'
  );
  assert.ok(
    !yesterdayHtml.includes('id="stats-cal-browse-archive-btn"'),
    'Archive Browser button must stay hidden when window.FootyUI.openArchiveBrowser is not loaded'
  );

  // Select played date (2026-12-26) -> shows played game activity chips and archive permalinks
  modal._faLobbySelectCalendarDate('2026-12-26');
  const playedHtml = getDetailHtml();
  assert.ok(
    playedHtml.includes('data-cal-entry-game="top_transfers"') &&
      playedHtml.includes('data-cal-entry-game="club_connect"'),
    'Selecting a played date must render recorded game chips from activityByDate'
  );
  assert.ok(
    playedHtml.includes('data-cal-launch="archive"') && /_p\d+\.html/.test(playedHtml),
    'Selecting a date within 90 days must render unplayed archive permalink links'
  );
  // Toggling the same date clears the detail strip
  modal._faLobbySelectCalendarDate('2026-12-26');
  const collapsedEl = h.document.getElementById('stats-cal-day-detail');
  assert.ok(
    !collapsedEl || collapsedEl.innerHTML === '',
    'Clicking the already-selected date must collapse the day-detail strip'
  );

  // Select date older than 90 days (August 2026) -> missed cells render as static <div>
  modal._faLobbySetCalendarMonth(2026, 7); // August 2026 (> 90 days before 2026-12-28)
  assert.ok(
    calEl.innerHTML.includes(
      'data-cal-date="2026-08-10" data-cal-state="missed" aria-label="August 10, 2026, Missed" title="August 10, 2026, Missed"><div class="fa-cal-cell is-missed">'
    ),
    'Missed dates older than 90 days without recorded activity must render as static <div>'
  );

  // Switching months clears selectedCalDate so stale detail strips do not persist
  modal._faLobbySetCalendarMonth(2026, 11); // back to December 2026
  modal._faLobbySelectCalendarDate('2026-12-26');
  assert.ok(
    getDetailHtml().includes('2026-12-26'),
    'Detail strip should render for 2026-12-26 before month switch'
  );
  modal._faLobbySetCalendarMonth(2026, 10); // November 2026
  assert.ok(
    calEl.innerHTML.includes('id="stats-cal-day-detail" class="fa-cal-day-detail is-empty"'),
    'Switching months must clear selectedCalDate and collapse the detail strip'
  );

  // Games not yet launched on a date (e.g., 2026-10-01: footy_grid launched 2026-12-23) must be excluded
  modal._faLobbySetCalendarMonth(2026, 9); // October 2026 (within 90 days of 2026-12-28)
  modal._faLobbySelectCalendarDate('2026-10-01');
  const octDetailHtml = getDetailHtml();
  assert.ok(
    !octDetailHtml.includes('footy_grid_p'),
    'Games launched after the selected date must be excluded from archive links'
  );

  // When openArchiveBrowser is loaded, detail strip shows Archive Browser button
  let openedArchiveArgs = null;
  h.FootyUI.openArchiveBrowser = (gid, opts) => {
    openedArchiveArgs = { gid, opts };
  };
  modal._faLobbySelectCalendarDate('2026-10-02');
  const octDetailWithAbHtml = getDetailHtml();
  assert.ok(
    octDetailWithAbHtml.includes('id="stats-cal-browse-archive-btn"') &&
      octDetailWithAbHtml.includes('data-cal-archive-date="2026-10-02"'),
    'Archive Browser button must render when window.FootyUI.openArchiveBrowser exists'
  );
  const selectEvents = h.gtagCalls.filter(
    (a) => a[0] === 'event' && a[1] === 'stats_calendar_day_select'
  );
  assert.ok(
    selectEvents.length >= 1,
    'Selecting calendar days must track stats_calendar_day_select'
  );
  assert.strictEqual(openedArchiveArgs, null);

  h.FootyUI.closeStatsModal();
});

test('localizes calendar day-detail strip in ES and PT-BR', () => {
  for (const [pathname, expectedRepairCta, expectedArchivePrefix] of [
    ['/es/index.html', 'Reparar Racha de Ayer', '/es/games/'],
    ['/pt/index.html', 'Reparar Sequência de Ontem', '/pt/games/'],
  ]) {
    const h = createHarness(pathname);
    const refDate = '2026-12-28';
    h.localStorage.setItem(
      'footy_v2_arcade_streak',
      JSON.stringify({
        version: 1,
        current: 0,
        best: 4,
        lastPlayedDate: '2026-12-26',
        freezes: 0,
        maxFreezes: 2,
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: [],
        playedDates: ['2026-12-25', '2026-12-26'],
        previousStreak: 4,
      })
    );
    h.localStorage.setItem(
      'footy_v2_top_transfers',
      JSON.stringify({
        played: 2,
        won: 2,
        streak: 0,
        bestStreak: 2,
        lastPlayedDate: '2026-12-26',
        lastPuzzleNum: 153,
        history: {
          152: { date: '2026-12-25', won: true, outcome: 'win', score: 5, maxScore: 5 },
          153: { date: '2026-12-26', won: true, outcome: 'win', score: 5, maxScore: 5 },
        },
      })
    );
    h.FootyUI.openStatsModal('lobby', null, { view: 'calendar', referenceDate: refDate });
    const modal = h.document.getElementById('stats-modal');
    const calEl = h.document.getElementById('stats-streak-calendar');
    modal._faLobbySelectCalendarDate('2026-12-27');
    const detailEl = h.document.getElementById('stats-cal-day-detail');
    const detailHtml = detailEl && detailEl.innerHTML ? detailEl.innerHTML : calEl.innerHTML;
    assert.ok(
      detailHtml.includes(expectedRepairCta),
      `${pathname}: expected localized repair CTA "${expectedRepairCta}"`
    );
    assert.ok(
      detailHtml.includes(`href="${expectedArchivePrefix}`),
      `${pathname}: expected locale-prefixed archive/repair href "${expectedArchivePrefix}"`
    );
    h.FootyUI.closeStatsModal();
  }
});

console.log(`\nAll ${passed} tests passed!`);
