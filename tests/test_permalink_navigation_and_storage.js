'use strict';

/**
 * Unit tests for permalink bootstrap, unified Prev/Next header navigation,
 * dynamic same-day _p{today}.html daily streak/stats credit, onboarding/analytics
 * permalink matching, and ES/EN counterpart URL preservation.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const I18N_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const PERMALINK_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-permalink.js'), 'utf8');

function makeElement(tagName = 'A') {
  const attrs = {};
  const classes = new Set();
  return {
    tagName,
    style: {},
    disabled: false,
    onclick: null,
    innerHTML: '',
    textContent: '',
    children: [],
    get href() {
      return attrs.href;
    },
    set href(val) {
      attrs.href = val;
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
    },
    hasAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k);
    },
    removeAttribute(k) {
      delete attrs[k];
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    addEventListener() {},
    classList: {
      add(...cls) {
        cls.forEach((c) => classes.add(c));
      },
      remove(...cls) {
        cls.forEach((c) => classes.delete(c));
      },
      contains(c) {
        return classes.has(c);
      },
    },
  };
}

function createSandbox(opts = {}) {
  const pathname = opts.pathname || '/games/club_connect.html';
  const scriptSrc =
    opts.scriptSrc ||
    (pathname.startsWith('/es/')
      ? '../../games/footy-ui.min.js?v=18'
      : '../games/footy-ui.min.js?v=18');
  const store = opts.store || {};
  const storage = {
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
  };

  const elements = opts.elements || {};
  const headChildren = [];
  const mainEl = makeElement('MAIN');
  const bodyEl = makeElement('BODY');
  let robotsMeta = null;

  const doc = {
    readyState: 'loading',
    title: opts.title || 'Club Connect | Playmaker',
    documentElement: {
      lang: pathname.startsWith('/es/') ? 'es' : 'en',
      style: { setProperty() {} },
    },
    head: {
      appendChild(el) {
        headChildren.push(el);
        if (el.getAttribute && el.getAttribute('name') === 'robots') robotsMeta = el;
      },
    },
    body: bodyEl,
    scripts: [{ getAttribute: (a) => (a === 'src' ? scriptSrc : null), src: scriptSrc }],
    currentScript: null,
    addEventListener() {},
    getElementById(id) {
      return elements[id] || null;
    },
    querySelector(sel) {
      if (sel === 'meta[name="robots"]') return robotsMeta;
      if (sel === 'main') return mainEl;
      return null;
    },
    querySelectorAll() {
      return [];
    },
    createElement(tag) {
      return makeElement(tag.toUpperCase());
    },
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Set,
    Map,
    Promise,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout,
    clearTimeout,
    document: doc,
    localStorage: storage,
    sessionStorage: storage,
    navigator: {
      language: pathname.startsWith('/es/') ? 'es-ES' : 'en-US',
      userAgent: 'node-test',
    },
    location: {
      pathname,
      search: '',
      origin: 'https://playmaker.best',
      href: `https://playmaker.best${pathname}`,
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(I18N_CODE, sandbox);
  vm.runInContext(UI_CODE, sandbox);
  doc.readyState = 'complete';
  vm.runInContext(PERMALINK_CODE, sandbox);

  return { sandbox, store, mainEl, getRobotsMeta: () => robotsMeta };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

async function run() {
  console.log('Running permalink navigation, storage, and bootstrap tests...');

  await test('initDayNavigation handles daily, _d{N}, _p{today}, _p{today-1}, _p{N}, _p1, and <button>', () => {
    const backA = makeElement('A');
    const frontA = makeElement('A');
    const { sandbox } = createSandbox({
      pathname: '/games/club_connect_p10.html',
      elements: { 'nav-back-btn': backA, 'nav-front-btn': frontA },
    });

    // Historical permalink p10 when today is p25 -> prev p9, next p11
    let res = sandbox.FootyUI.initDayNavigation({
      gameId: 'club_connect',
      puzzleNum: 10,
      todayPuzzleNum: 25,
      pathname: '/games/club_connect_p10.html',
    });
    assert.strictEqual(res.mode, 'permalink');
    assert.strictEqual(res.backHref, 'club_connect_p9.html');
    assert.strictEqual(res.frontHref, 'club_connect_p11.html');
    assert.strictEqual(backA.getAttribute('href'), 'club_connect_p9.html');
    assert.strictEqual(frontA.getAttribute('href'), 'club_connect_p11.html');
    assert.strictEqual(frontA.classList.contains('opacity-30'), false);

    // Yesterday permalink p24 when today is p25 -> prev p23, next club_connect.html
    res = sandbox.FootyUI.initDayNavigation({
      gameId: 'club_connect',
      puzzleNum: 24,
      todayPuzzleNum: 25,
      pathname: '/games/club_connect_p24.html',
    });
    assert.strictEqual(res.backHref, 'club_connect_p23.html');
    assert.strictEqual(res.frontHref, 'club_connect.html');

    // Today permalink p25 when today is p25 -> prev p24, next disabled
    res = sandbox.FootyUI.initDayNavigation({
      gameId: 'club_connect',
      puzzleNum: 25,
      todayPuzzleNum: 25,
      pathname: '/games/club_connect_p25.html',
    });
    assert.strictEqual(res.backHref, 'club_connect_p24.html');
    assert.strictEqual(res.frontHref, null);
    assert.strictEqual(frontA.hasAttribute('href'), false);
    assert.strictEqual(frontA.getAttribute('aria-disabled'), 'true');
    assert.strictEqual(frontA.classList.contains('opacity-30'), true);

    // First puzzle p1 -> prev disabled, next p2
    res = sandbox.FootyUI.initDayNavigation({
      gameId: 'club_connect',
      puzzleNum: 1,
      todayPuzzleNum: 25,
      pathname: '/games/club_connect_p1.html',
    });
    assert.strictEqual(res.backHref, null);
    assert.strictEqual(res.frontHref, 'club_connect_p2.html');
    assert.strictEqual(backA.hasAttribute('href'), false);
    assert.strictEqual(backA.classList.contains('opacity-30'), true);

    // Button controls (this_and_that) wire onclick and disabled state
    const prevBtn = makeElement('BUTTON');
    const nextBtn = makeElement('BUTTON');
    sandbox.FootyUI.initDayNavigation({
      gameId: 'this_and_that',
      puzzleNum: 10,
      todayPuzzleNum: 25,
      pathname: '/games/this_and_that_p10.html',
      backBtn: prevBtn,
      frontBtn: nextBtn,
    });
    assert.strictEqual(prevBtn.disabled, false);
    assert.strictEqual(nextBtn.disabled, false);
    assert.strictEqual(prevBtn.getAttribute('data-href'), 'this_and_that_p9.html');
    assert.strictEqual(nextBtn.getAttribute('data-href'), 'this_and_that_p11.html');
    prevBtn.onclick();
    assert.strictEqual(sandbox.location.href, 'this_and_that_p9.html');
  });

  await test('FootyStorage credits daily streak/stats/lobby on same-day _p{today}.html and isolates older _p{N}.html', () => {
    const store = {};
    const { sandbox } = createSandbox({ pathname: '/games/club_connect_p10.html', store });
    const todayNum = sandbox.FootyUI.getGamePuzzleNum('club_connect');
    assert.ok(todayNum >= 1, `Expected live today puzzle number >= 1, got ${todayNum}`);

    const storage = new sandbox.FootyUI.FootyStorage('club_connect');

    // Historical puzzle (todayNum - 5) with isBackInTime=true resolves to archive mode
    if (todayNum > 5) {
      const oldNum = todayNum - 5;
      storage.saveInProgress(oldNum, { step: 2 }, true);
      assert.deepStrictEqual(storage.getInProgress(oldNum, true), { step: 2 });
      storage.recordResult(oldNum, true, 8, 8, true);
      const statsAfterOld = storage.getStats();
      assert.strictEqual(
        statsAfterOld.played,
        0,
        'Historical puzzle must not increment daily played'
      );
      assert.strictEqual(
        statsAfterOld.streak,
        0,
        'Historical puzzle must not increment daily streak'
      );
      assert.strictEqual(storage.getTodayStatus().status, 'unplayed');
      assert.ok(
        storage.getPuzzleResult(oldNum, true),
        'Historical puzzle must be stored under bit_ key'
      );
    }

    // Same-day puzzle played via _p{today}.html (even if caller passed isBackInTime=true)
    storage.saveInProgress(todayNum, { guesses: ['Arsenal'] }, true);
    // Daily route (club_connect.html, isBackInTime=false) reads the SAME in-progress state!
    assert.deepStrictEqual(storage.getInProgress(todayNum, false), { guesses: ['Arsenal'] });

    storage.recordResult(todayNum, true, 9, 9, true);
    const statsAfterToday = storage.getStats();
    assert.strictEqual(statsAfterToday.played, 1, 'Same-day _p{today} must increment played');
    assert.strictEqual(statsAfterToday.won, 1, 'Same-day _p{today} must increment won');
    assert.strictEqual(statsAfterToday.streak, 1, 'Same-day _p{today} must increment streak');
    assert.strictEqual(statsAfterToday.bestStreak, 1);
    assert.strictEqual(storage.getTodayStatus().status, 'won');
    assert.strictEqual(storage.hasPlayedPuzzle(todayNum, false), true);
    assert.strictEqual(storage.hasPlayedPuzzle(todayNum, true), true);

    // Re-recording same-day puzzle from daily URL must not double-credit
    storage.recordResult(todayNum, true, 9, 9, false);
    const statsAfterReplay = storage.getStats();
    assert.strictEqual(statsAfterReplay.played, 1, 'Same-day replay must not double-credit');
    assert.strictEqual(statsAfterReplay.streak, 1);
  });

  await test('bootGamePermalink launches synchronously with zero fetch on same-day _p{today}.html', () => {
    const { sandbox, getRobotsMeta } = createSandbox({
      pathname: '/games/club_connect_p42.html',
      title: 'Club Connect | Playmaker',
    });
    let fetchCalls = 0;
    let launched = null;
    sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'club_connect',
        embeddedData: { grid: 'today' },
        embeddedPuzzleNum: 42,
        embeddedPuzzleId: 42,
        embeddedIsBackInTime: false,
        embeddedDayOffset: 0,
        todayPuzzleNum: 42,
        fetchFn: () => {
          fetchCalls += 1;
          throw new Error('Should not fetch for same-day permalink');
        },
      },
      (cfg) => {
        launched = cfg;
      }
    );
    assert.strictEqual(fetchCalls, 0);
    assert.deepStrictEqual(launched.gameData, { grid: 'today' });
    assert.strictEqual(launched.puzzleNum, 42);
    assert.strictEqual(launched.isBackInTime, false);
    assert.strictEqual(launched.dayOffset, 0);
    assert.strictEqual(getRobotsMeta().getAttribute('content'), 'noindex, follow');
    assert.ok(sandbox.document.title.includes('Puzzle #42'));
  });

  await test('bootGamePermalink fetches compact JSON for historical _p{N}.html in EN and ES', async () => {
    const { sandbox } = createSandbox({ pathname: '/es/games/club_connect_p10.html' });
    const fetchedUrls = [];
    let launched = null;
    await sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'club_connect',
        embeddedData: { grid: 'today' },
        embeddedPuzzleNum: 42,
        embeddedPuzzleId: 42,
        todayPuzzleNum: 42,
        fetchFn: async (url) => {
          fetchedUrls.push(url);
          return {
            ok: true,
            status: 200,
            json: async () => ({ puzzleNum: 10, puzzleId: 10, data: { grid: 'puzzle-10' } }),
          };
        },
      },
      (cfg) => {
        launched = cfg;
      }
    );
    assert.strictEqual(fetchedUrls.length, 1);
    assert.strictEqual(fetchedUrls[0], '../../games/puzzles/club_connect/p10.json');
    assert.deepStrictEqual(launched.gameData, { grid: 'puzzle-10' });
    assert.strictEqual(launched.puzzleNum, 10);
    assert.strictEqual(launched.isBackInTime, true);
    assert.strictEqual(launched.dayOffset, 32);
  });

  await test('bootGamePermalink renders localized recovery UI for future/invalid/missing puzzles in EN & ES', async () => {
    // Future puzzle in EN
    const enEnv = createSandbox({ pathname: '/games/club_connect_p999.html' });
    let started = false;
    enEnv.sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'club_connect',
        embeddedData: { grid: 'today' },
        embeddedPuzzleNum: 42,
        todayPuzzleNum: 42,
      },
      () => {
        started = true;
      }
    );
    assert.strictEqual(started, false);
    assert.strictEqual(enEnv.mainEl.children.length, 1);
    assert.strictEqual(enEnv.mainEl.children[0].id, 'fa-permalink-recovery');
    assert.ok(enEnv.mainEl.children[0].innerHTML.includes("isn't available yet"));
    assert.ok(enEnv.mainEl.children[0].innerHTML.includes('href="club_connect.html"'));

    // 404 puzzle in ES
    const esEnv = createSandbox({ pathname: '/es/games/club_connect_p12.html' });
    await esEnv.sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'club_connect',
        embeddedData: { grid: 'today' },
        embeddedPuzzleNum: 42,
        todayPuzzleNum: 42,
        fetchFn: async () => ({ ok: false, status: 404 }),
      },
      () => {
        started = true;
      }
    );
    assert.strictEqual(started, false);
    assert.strictEqual(esEnv.mainEl.children.length, 1);
    assert.ok(esEnv.mainEl.children[0].innerHTML.includes('Jugar el puzzle de hoy'));
    assert.ok(!esEnv.mainEl.children[0].innerHTML.includes('fa-permalink-retry'));
  });

  await test('bootGamePermalink renders localized EN & ES offline recovery UI on HTTP 503, network TypeError, and offline prefetch rejection', async () => {
    // 1. HTTP 503 in EN (online flag true, SW returned 503 offline JSON)
    const enBadge = makeElement('SPAN');
    enBadge.id = 'puzzle-badge';
    const enRetryListeners = {};
    const enTodayListeners = {};
    const enRetryEl = {
      addEventListener(evt, fn) {
        enRetryListeners[evt] = fn;
      },
    };
    const enTodayEl = {
      addEventListener(evt, fn) {
        enTodayListeners[evt] = fn;
      },
    };
    const enEnv = createSandbox({
      pathname: '/games/club_connect_p12.html',
      elements: {
        'puzzle-badge': enBadge,
        'fa-permalink-retry': enRetryEl,
        'fa-permalink-today': enTodayEl,
      },
    });
    let reloadCount = 0;
    const windowListeners = {};
    enEnv.sandbox.navigator.onLine = true;
    enEnv.sandbox.location.reload = () => {
      reloadCount += 1;
    };
    enEnv.sandbox.addEventListener = (evt, fn, opts) => {
      windowListeners[evt] = { fn, opts };
    };

    let started = false;
    await enEnv.sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'club_connect',
        embeddedData: { grid: 'today' },
        embeddedPuzzleNum: 42,
        todayPuzzleNum: 42,
        fetchFn: async () => ({
          ok: false,
          status: 503,
          json: async () => ({ error: 'offline' }),
        }),
      },
      () => {
        started = true;
      }
    );
    assert.strictEqual(started, false);
    assert.strictEqual(enBadge.textContent, 'PUZZLE #12 — OFFLINE');
    assert.strictEqual(enEnv.mainEl.children.length, 1);
    const enHtml = enEnv.mainEl.children[0].innerHTML;
    assert.ok(enHtml.includes("Puzzle #12 isn't available offline"));
    assert.ok(enHtml.includes('Archive puzzle #12'));
    assert.ok(enHtml.includes('id="fa-permalink-retry"'));
    assert.ok(enHtml.includes('Try Again'));
    assert.ok(enHtml.includes('href="club_connect.html"'));
    assert.ok(enHtml.includes('href="/"'));
    assert.ok(enHtml.includes('Back to Hub'));
    assert.ok(enHtml.includes('<svg'));
    assert.ok(enHtml.includes('>sync<'));
    assert.ok(enHtml.includes('>arrow_forward<'));
    assert.ok(enHtml.includes('>grid_view<'));
    assert.ok(typeof enRetryListeners.click === 'function');
    enRetryListeners.click();
    assert.strictEqual(reloadCount, 1);
    assert.ok(windowListeners.online && windowListeners.online.opts?.once === true);
    windowListeners.online.fn();
    assert.strictEqual(reloadCount, 2);

    // Clicking Today's Puzzle suppresses subsequent online auto-reload
    enTodayListeners.click();
    windowListeners.online.fn();
    assert.strictEqual(reloadCount, 2);

    // 2. HTTP 503 in ES
    const esBadge = makeElement('SPAN');
    esBadge.id = 'puzzle-badge';
    const esEnv = createSandbox({
      pathname: '/es/games/club_connect_p7.html',
      elements: { 'puzzle-badge': esBadge },
    });
    esEnv.sandbox.navigator.onLine = true;
    await esEnv.sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'club_connect',
        embeddedData: { grid: 'today' },
        embeddedPuzzleNum: 42,
        todayPuzzleNum: 42,
        fetchFn: async () => ({ ok: false, status: 503 }),
      },
      () => {
        started = true;
      }
    );
    assert.strictEqual(started, false);
    assert.strictEqual(esBadge.textContent, 'PUZZLE #7 — SIN CONEXIÓN');
    const esHtml = esEnv.mainEl.children[0].innerHTML;
    assert.ok(esHtml.includes('El Puzzle #7 no está disponible sin conexión'));
    assert.ok(esHtml.includes('id="fa-permalink-retry"'));
    assert.ok(esHtml.includes('Reintentar'));
    assert.ok(esHtml.includes('href="club_connect.html"'));
    assert.ok(esHtml.includes('href="/es/"'));
    assert.ok(esHtml.includes('Volver al inicio'));

    // 3. Network TypeError while navigator.onLine === true
    const netErrEnv = createSandbox({ pathname: '/games/club_connect_p5.html' });
    netErrEnv.sandbox.navigator.onLine = true;
    await netErrEnv.sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'club_connect',
        embeddedData: { grid: 'today' },
        embeddedPuzzleNum: 42,
        todayPuzzleNum: 42,
        fetchFn: async () => {
          throw new TypeError('Failed to fetch');
        },
      },
      () => {
        started = true;
      }
    );
    assert.strictEqual(started, false);
    assert.ok(netErrEnv.mainEl.children[0].innerHTML.includes('id="fa-permalink-retry"'));
    assert.ok(netErrEnv.mainEl.children[0].innerHTML.includes("Puzzle #5 isn't available offline"));

    // 4. navigator.onLine === false with rejected window.__faRoutePrefetch (throws 0 like footy-route-prefetch.js)
    const prefetchOfflineEnv = createSandbox({ pathname: '/games/club_connect_p3.html' });
    prefetchOfflineEnv.sandbox.navigator.onLine = false;
    const rejectedPrefetch = Promise.reject(0);
    rejectedPrefetch.catch(() => {});
    prefetchOfflineEnv.sandbox.__faRoutePrefetch = {
      type: 'permalink',
      url: '../games/puzzles/club_connect/p3.json',
      jsonPromise: rejectedPrefetch,
    };
    await prefetchOfflineEnv.sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'club_connect',
        embeddedData: { grid: 'today' },
        embeddedPuzzleNum: 42,
        todayPuzzleNum: 42,
      },
      () => {
        started = true;
      }
    );
    assert.strictEqual(started, false);
    assert.ok(prefetchOfflineEnv.mainEl.children[0].innerHTML.includes('id="fa-permalink-retry"'));
    assert.ok(
      prefetchOfflineEnv.mainEl.children[0].innerHTML.includes("Puzzle #3 isn't available offline")
    );

    // 5. HTTP 404 online still shows unavailable (not offline)
    const online404Env = createSandbox({ pathname: '/games/club_connect_p9.html' });
    online404Env.sandbox.navigator.onLine = true;
    await online404Env.sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'club_connect',
        embeddedData: { grid: 'today' },
        embeddedPuzzleNum: 42,
        todayPuzzleNum: 42,
        fetchFn: async () => ({ ok: false, status: 404 }),
      },
      () => {
        started = true;
      }
    );
    assert.strictEqual(started, false);
    assert.ok(online404Env.mainEl.children[0].innerHTML.includes('Puzzle #9 could not be found'));
    assert.ok(!online404Env.mainEl.children[0].innerHTML.includes('fa-permalink-retry'));

    // 6. Invalid JSON payload online still shows unavailable (not offline)
    const invalidJsonEnv = createSandbox({ pathname: '/games/club_connect_p8.html' });
    invalidJsonEnv.sandbox.navigator.onLine = true;
    await invalidJsonEnv.sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'club_connect',
        embeddedData: { grid: 'today' },
        embeddedPuzzleNum: 42,
        todayPuzzleNum: 42,
        fetchFn: async () => ({ ok: true, status: 200, json: async () => null }),
      },
      () => {
        started = true;
      }
    );
    assert.strictEqual(started, false);
    assert.ok(invalidJsonEnv.mainEl.children[0].innerHTML.includes('Puzzle #8 could not be found'));
    assert.ok(!invalidJsonEnv.mainEl.children[0].innerHTML.includes('fa-permalink-retry'));
  });

  await test('FootyCatalog.getConfig ignores engine bundle document.currentScript and resolves catalog/puzzle URLs from footy-ui script', () => {
    const engineSrc = '../games/engines/played_with.min.js?v=19';
    const uiSrc = '../games/footy-ui.min.js?v=19';
    const { sandbox } = createSandbox({
      pathname: '/games/played_with_p1.html',
      scriptSrc: uiSrc,
    });
    // Simulate synchronous engine bundle evaluation where document.currentScript is the engine script
    sandbox.document.scripts.push({
      getAttribute: (a) => (a === 'src' ? engineSrc : null),
      src: engineSrc,
    });
    sandbox.document.currentScript = {
      getAttribute: (a) => (a === 'src' ? engineSrc : null),
      src: engineSrc,
    };

    const cfg = sandbox.FootyUI.FootyCatalog.getConfig();
    assert.strictEqual(cfg.baseUrl, '../games/catalog');
    assert.strictEqual(cfg.version, '19');
    assert.strictEqual(
      sandbox.FootyUI.resolvePuzzleJsonUrl('played_with', 1),
      '../games/puzzles/played_with/p1.json'
    );
  });

  await test('renderPermalinkRecovery preserves <main> header section containing #puzzle-badge and day navigation', () => {
    const badgeEl = makeElement('SPAN');
    badgeEl.id = 'puzzle-badge';
    const backBtn = makeElement('A');
    backBtn.id = 'nav-back-btn';
    const frontBtn = makeElement('A');
    frontBtn.id = 'nav-front-btn';

    const { sandbox, mainEl } = createSandbox({
      pathname: '/games/played_with_p99999.html',
      elements: {
        'puzzle-badge': badgeEl,
        'nav-back-btn': backBtn,
        'nav-front-btn': frontBtn,
      },
    });

    const headerSection = makeElement('SECTION');
    headerSection.querySelector = (sel) => (sel.includes('#puzzle-badge') ? badgeEl : null);
    const boardSection = makeElement('SECTION');
    boardSection.id = 'clue-cards-section';
    boardSection.remove = () => {
      const idx = mainEl.children.indexOf(boardSection);
      if (idx !== -1) mainEl.children.splice(idx, 1);
    };
    mainEl.appendChild(headerSection);
    mainEl.appendChild(boardSection);

    sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'played_with',
        embeddedData: { mystery_player: 'Test' },
        embeddedPuzzleNum: 42,
        todayPuzzleNum: 42,
      },
      () => {
        throw new Error('Future puzzle must not launch game');
      }
    );

    assert.strictEqual(mainEl.children.length, 2);
    assert.strictEqual(mainEl.children[0], headerSection);
    assert.strictEqual(mainEl.children[1].id, 'fa-permalink-recovery');
    assert.strictEqual(badgeEl.textContent, 'PUZZLE #99999 — UNAVAILABLE');
    assert.strictEqual(backBtn.getAttribute('href'), 'played_with_p41.html');
  });

  await test('resolveOnboardingGameId and FootyI18n.getCounterpartUrl preserve _p{N}.html permalinks', () => {
    const enEnv = createSandbox({ pathname: '/games/club_connect_p10.html' });
    assert.strictEqual(enEnv.sandbox.FootyUI.resolveOnboardingGameId(), 'club_connect');
    assert.strictEqual(
      enEnv.sandbox.FootyI18n.getCounterpartUrl('es'),
      '/es/games/club_connect_p10.html'
    );

    const esEnv = createSandbox({ pathname: '/es/games/club_connect_p10.html' });
    assert.strictEqual(esEnv.sandbox.FootyUI.resolveOnboardingGameId(), 'club_connect');
    assert.strictEqual(
      esEnv.sandbox.FootyI18n.getCounterpartUrl('en'),
      '/games/club_connect_p10.html'
    );
  });

  await test('bootGamePermalink consumes matching window.__faRoutePrefetch without duplicate fetches', async () => {
    const PREFETCH_CODE = fs.readFileSync(
      path.join(ROOT, 'games', 'footy-route-prefetch.js'),
      'utf8'
    );
    const fetchedUrls = [];
    const env = createSandbox({ pathname: '/games/club_connect_p10.html' });
    env.sandbox.fetch = async (url) => {
      fetchedUrls.push(url);
      return {
        ok: true,
        json: async () => ({ puzzleId: 1010, data: { grid: 'prefetched-p10' } }),
      };
    };

    // Execute head route prefetcher
    vm.runInContext(PREFETCH_CODE, env.sandbox);
    assert.ok(env.sandbox.__faRoutePrefetch, 'Prefetcher must populate window.__faRoutePrefetch');
    assert.strictEqual(env.sandbox.__faRoutePrefetch.type, 'permalink');
    assert.strictEqual(fetchedUrls.length, 1);

    let launched = null;
    await env.sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'club_connect',
        embeddedData: { grid: 'today' },
        embeddedPuzzleNum: 42,
        todayPuzzleNum: 42,
      },
      (cfg) => {
        launched = cfg;
      }
    );

    assert.strictEqual(fetchedUrls.length, 1, 'bootGamePermalink must not issue a duplicate fetch');
    assert.strictEqual(
      env.sandbox.__faRoutePrefetch,
      null,
      'Consumed prefetch entry must be cleared after handoff'
    );
    assert.deepStrictEqual(launched.gameData, { grid: 'prefetched-p10' });
    assert.strictEqual(launched.puzzleId, 1010);
    assert.strictEqual(launched.puzzleNum, 10);

    // Mismatched URL or custom opts.fetchFn must fall back to fetchFn
    const customFetched = [];
    env.sandbox.__faRoutePrefetch = {
      type: 'permalink',
      url: '../games/puzzles/club_connect/p99.json',
      jsonPromise: Promise.resolve({ data: { grid: 'wrong' } }),
    };
    let launched2 = null;
    await env.sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'club_connect',
        embeddedData: { grid: 'today' },
        embeddedPuzzleNum: 42,
        todayPuzzleNum: 42,
        fetchFn: async (url) => {
          customFetched.push(url);
          return { ok: true, json: async () => ({ data: { grid: 'custom-p10' } }) };
        },
      },
      (cfg) => {
        launched2 = cfg;
      }
    );
    assert.strictEqual(customFetched.length, 1);
    assert.deepStrictEqual(launched2.gameData, { grid: 'custom-p10' });
  });

  await test('footy-route-prefetch preserves HTTP 503 as offline and 404 as unavailable when online', async () => {
    const PREFETCH_CODE = fs.readFileSync(
      path.join(ROOT, 'games', 'footy-route-prefetch.js'),
      'utf8'
    );

    // 1. HTTP 503 from head prefetcher while navigator.onLine === true -> offline recovery with retry
    const env503 = createSandbox({ pathname: '/games/played_with_p1.html' });
    env503.sandbox.navigator.onLine = true;
    env503.sandbox.fetch = async () => ({ ok: false, status: 503 });
    vm.runInContext(PREFETCH_CODE, env503.sandbox);
    assert.ok(
      env503.sandbox.__faRoutePrefetch,
      'Prefetcher must populate window.__faRoutePrefetch'
    );
    let started503 = false;
    await env503.sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'played_with',
        embeddedData: { mystery_player: 'Today' },
        embeddedPuzzleNum: 42,
        todayPuzzleNum: 42,
      },
      () => {
        started503 = true;
      }
    );
    assert.strictEqual(started503, false);
    assert.strictEqual(env503.sandbox.__faRoutePrefetch, null);
    assert.ok(env503.mainEl.children[0].innerHTML.includes('id="fa-permalink-retry"'));
    assert.ok(env503.mainEl.children[0].innerHTML.includes("Puzzle #1 isn't available offline"));

    // 2. HTTP 404 from head prefetcher while navigator.onLine === true -> unavailable without retry
    const env404 = createSandbox({ pathname: '/games/played_with_p2.html' });
    env404.sandbox.navigator.onLine = true;
    env404.sandbox.fetch = async () => ({ ok: false, status: 404 });
    vm.runInContext(PREFETCH_CODE, env404.sandbox);
    let started404 = false;
    await env404.sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'played_with',
        embeddedData: { mystery_player: 'Today' },
        embeddedPuzzleNum: 42,
        todayPuzzleNum: 42,
      },
      () => {
        started404 = true;
      }
    );
    assert.strictEqual(started404, false);
    assert.strictEqual(env404.sandbox.__faRoutePrefetch, null);
    assert.ok(env404.mainEl.children[0].innerHTML.includes('Puzzle #2 could not be found'));
    assert.ok(!env404.mainEl.children[0].innerHTML.includes('fa-permalink-retry'));
  });

  await test('FootyUI runtime merges via Object.assign and preserves pre-existing footy-permalink methods', () => {
    const backBtn = makeElement('A');
    const frontBtn = makeElement('A');
    const env = createSandbox({
      pathname: '/games/top_transfers.html',
      elements: { 'nav-back-btn': backBtn, 'nav-front-btn': frontBtn },
    });

    // Simulate fresh boot where footy-permalink.js executes BEFORE footy-ui.js
    delete env.sandbox.FootyUI;
    env.sandbox.document.readyState = 'loading';
    vm.runInContext(PERMALINK_CODE, env.sandbox);
    assert.strictEqual(typeof env.sandbox.FootyUI.initDayNavigation, 'function');
    assert.strictEqual(typeof env.sandbox.FootyUI.bootGamePermalink, 'function');

    vm.runInContext(UI_CODE, env.sandbox);
    assert.strictEqual(
      typeof env.sandbox.FootyUI.initDayNavigation,
      'function',
      'footy-ui.js must preserve pre-existing FootyUI.initDayNavigation'
    );
    assert.strictEqual(
      typeof env.sandbox.FootyUI.bootGamePermalink,
      'function',
      'footy-ui.js must preserve pre-existing FootyUI.bootGamePermalink'
    );
    assert.strictEqual(
      typeof env.sandbox.FootyUI.initAccentColor,
      'function',
      'footy-ui.js must still attach its own public API methods'
    );

    const nav = env.sandbox.FootyUI.initDayNavigation({
      gameId: 'top_transfers',
      dayOffset: 0,
      maxBackDays: 7,
      puzzleNum: 150,
    });
    assert.strictEqual(nav.backHref, 'top_transfers_d1.html');
    assert.strictEqual(backBtn.getAttribute('href'), 'top_transfers_d1.html');

    // Also verify shared runtime bootstrap uses Object.assign(global.FootyUI || {}, ...)
    // and both modular ESM entrypoints delegate to bootstrapFootyRuntime
    const bootstrapSrc = fs.readFileSync(
      path.join(ROOT, 'src', 'footy-ui', 'js', 'runtime-bootstrap.js'),
      'utf8'
    );
    const uiIndexSrc = fs.readFileSync(
      path.join(ROOT, 'src', 'footy-ui', 'js', 'index.js'),
      'utf8'
    );
    const shellSrc = fs.readFileSync(path.join(ROOT, 'src', 'footy-ui', 'js', 'shell.js'), 'utf8');
    assert.ok(
      /global\.FootyUI\s*=\s*Object\.assign\(\s*global\.FootyUI\s*\|\|\s*\{\},/.test(bootstrapSrc),
      'src/footy-ui/js/runtime-bootstrap.js must merge global.FootyUI with Object.assign'
    );
    assert.ok(
      uiIndexSrc.includes('bootstrapFootyRuntime('),
      'src/footy-ui/js/index.js must delegate FootyUI bootstrap to bootstrapFootyRuntime'
    );
    assert.ok(
      shellSrc.includes('bootstrapFootyRuntime('),
      'src/footy-ui/js/shell.js must delegate FootyUI bootstrap to bootstrapFootyRuntime'
    );
  });

  await test('Cycle boundary (2027-07-21..2027-07-23) keeps puzzle numbers monotonic across getGamePuzzleNum, initDayNavigation, bootGamePermalink, and buildBackInTimeLinks', async () => {
    const backBtn = makeElement('A');
    const frontBtn = makeElement('A');
    const { sandbox } = createSandbox({
      pathname: '/games/top_transfers.html',
      elements: { 'nav-back-btn': backBtn, 'nav-front-btn': frontBtn },
    });

    // 1. getGamePuzzleNum across 2027-07-21, 2027-07-22, and 2027-07-23
    const expectedByDate = [
      ['2027-07-21', 360],
      ['2027-07-22', 361],
      ['2027-07-23', 362],
    ];
    for (const [dateStr, expectedNum] of expectedByDate) {
      for (const gid of ['top_transfers', 'transfer_destination', 'top_scorers']) {
        assert.strictEqual(
          sandbox.FootyUI.getGamePuzzleNum(gid, dateStr),
          expectedNum,
          `${gid} on ${dateStr} must resolve monotonic puzzle #${expectedNum}`
        );
      }
    }

    // 2. initDayNavigation on day 361 (2027-07-22) daily page keeps prev-day link enabled
    const dailyNav = sandbox.FootyUI.initDayNavigation({
      gameId: 'top_transfers',
      dayOffset: 0,
      maxBackDays: 7,
      puzzleNum: 361,
      pathname: '/games/top_transfers.html',
    });
    assert.strictEqual(dailyNav.mode, 'daily');
    assert.strictEqual(dailyNav.backHref, 'top_transfers_d1.html');
    assert.strictEqual(dailyNav.frontHref, null);
    assert.strictEqual(backBtn.getAttribute('href'), 'top_transfers_d1.html');
    assert.strictEqual(backBtn.getAttribute('aria-disabled'), null);
    assert.strictEqual(backBtn.classList.contains('opacity-30'), false);

    // Permalink navigation on day 361 for #360 -> prev #359, next daily top_transfers.html
    const permNav = sandbox.FootyUI.initDayNavigation({
      gameId: 'top_transfers',
      puzzleNum: 360,
      todayPuzzleNum: 361,
      pathname: '/games/top_transfers_p360.html',
    });
    assert.strictEqual(permNav.mode, 'permalink');
    assert.strictEqual(permNav.backHref, 'top_transfers_p359.html');
    assert.strictEqual(permNav.frontHref, 'top_transfers.html');

    // 3. buildBackInTimeLinks on day 361 emits 7 links (#360 down to #354)
    const links361 = sandbox.FootyUI.buildBackInTimeLinks('top_transfers', 7, null, 361);
    assert.strictEqual(links361.length, 7, 'Day 361 must emit 7 Back-in-Time links');
    assert.deepStrictEqual(
      Array.from(links361, (l) => l.href),
      [
        'top_transfers_p360.html',
        'top_transfers_p359.html',
        'top_transfers_p358.html',
        'top_transfers_p357.html',
        'top_transfers_p356.html',
        'top_transfers_p355.html',
        'top_transfers_p354.html',
      ]
    );
    assert.deepStrictEqual(
      Array.from(links361, (l) => l.label),
      [
        'Puzzle #360',
        'Puzzle #359',
        'Puzzle #358',
        'Puzzle #357',
        'Puzzle #356',
        'Puzzle #355',
        'Puzzle #354',
      ]
    );

    // Day 362 emits 7 links (#361 down to #355)
    const links362 = sandbox.FootyUI.buildBackInTimeLinks('top_transfers', 7, null, 362);
    assert.strictEqual(links362.length, 7);
    assert.strictEqual(links362[0].href, 'top_transfers_p361.html');
    assert.strictEqual(links362[6].href, 'top_transfers_p355.html');

    // 4. bootGamePermalink on day 361 accepts retained permalinks (p271 and p360) without 'future' or 'archived' error
    for (const oldNum of [271, 360]) {
      let started = null;
      await sandbox.FootyUI.bootGamePermalink(
        {
          gameId: 'top_transfers',
          pathname: `/games/top_transfers_p${oldNum}.html`,
          todayPuzzleNum: 361,
          embeddedPuzzleNum: 361,
          embeddedPuzzleId: 1,
          embeddedData: { club: 'Today Club' },
          fetchFn: async () => ({
            ok: true,
            json: async () => ({
              puzzleNum: oldNum,
              puzzleId: oldNum,
              data: { club: `Archive #${oldNum}` },
            }),
          }),
        },
        (payload) => {
          started = payload;
        }
      );
      assert.ok(started, `Permalink p${oldNum} must boot on day 361`);
      assert.strictEqual(started.puzzleNum, oldNum);
      assert.strictEqual(started.isBackInTime, true);
      assert.strictEqual(started.dayOffset, 361 - oldNum);
    }
  });

  await test('resolvePuzzleJsonUrl and footy-route-prefetch append ?v= from asset tags and stay aligned', async () => {
    const PREFETCH_CODE = fs.readFileSync(
      path.join(ROOT, 'games', 'footy-route-prefetch.js'),
      'utf8'
    );

    // 1. Reads ?v= from footy-permalink script tag
    const scriptEnv = createSandbox({ pathname: '/games/club_connect_p10.html' });
    const origQuerySelector1 = scriptEnv.sandbox.document.querySelector;
    scriptEnv.sandbox.document.querySelector = (sel) => {
      if (sel === 'script[src*="footy-permalink"]') {
        return {
          getAttribute: (a) => (a === 'src' ? '../games/footy-permalink.min.js?v=60' : null),
        };
      }
      return origQuerySelector1(sel);
    };
    assert.strictEqual(
      scriptEnv.sandbox.FootyUI.resolvePuzzleJsonUrl('club_connect', 10),
      '../games/puzzles/club_connect/p10.json?v=60'
    );

    // 2. Falls back to link[href*="footy-ui.min.css"] and aligns with footy-route-prefetch.js
    const cssEnv = createSandbox({ pathname: '/es/games/club_connect_p10.html' });
    const origQuerySelector2 = cssEnv.sandbox.document.querySelector;
    cssEnv.sandbox.document.querySelector = (sel) => {
      if (sel === 'link[href*="footy-ui.min.css"]') {
        return { getAttribute: (a) => (a === 'href' ? '../../games/footy-ui.min.css?v=60' : null) };
      }
      return origQuerySelector2(sel);
    };
    assert.strictEqual(
      cssEnv.sandbox.FootyUI.resolvePuzzleJsonUrl('club_connect', 10),
      '../../games/puzzles/club_connect/p10.json?v=60'
    );

    const fetchedUrls = [];
    cssEnv.sandbox.fetch = async (url) => {
      fetchedUrls.push(url);
      return {
        ok: true,
        json: async () => ({ puzzleId: 10, data: { grid: 'versioned-p10' } }),
      };
    };

    vm.runInContext(PREFETCH_CODE, cssEnv.sandbox);
    assert.ok(cssEnv.sandbox.__faRoutePrefetch);
    assert.strictEqual(
      cssEnv.sandbox.__faRoutePrefetch.url,
      '../../games/puzzles/club_connect/p10.json?v=60'
    );
    assert.strictEqual(fetchedUrls.length, 1);

    let launched = null;
    await cssEnv.sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'club_connect',
        embeddedData: { grid: 'today' },
        embeddedPuzzleNum: 42,
        todayPuzzleNum: 42,
      },
      (cfg) => {
        launched = cfg;
      }
    );
    assert.strictEqual(
      fetchedUrls.length,
      1,
      'Versioned prefetch must be consumed without duplicate fetch'
    );
    assert.strictEqual(cssEnv.sandbox.__faRoutePrefetch, null);
    assert.deepStrictEqual(launched.gameData, { grid: 'versioned-p10' });

    // 3. Omits ?v= when neither footy-permalink script nor footy-ui.min.css link has ?v=
    const unversionedEnv = createSandbox({ pathname: '/games/club_connect_p10.html' });
    assert.strictEqual(
      unversionedEnv.sandbox.FootyUI.resolvePuzzleJsonUrl('club_connect', 10),
      '../games/puzzles/club_connect/p10.json'
    );
  });

  await test('buildBackInTimeLinks treats same-day _p{today}.html as live in EN and ES while preserving archive behavior on past _p{N}.html and _d{N}.html', () => {
    const probeEnv = createSandbox({ pathname: '/games/top_transfers.html' });
    const liveTodayNum = probeEnv.sandbox.FootyUI.getGamePuzzleNum('top_transfers');
    assert.ok(liveTodayNum > 10, `Expected liveTodayNum > 10, got ${liveTodayNum}`);

    // 1. EN & ES same-day permalinks with window.IS_BACK_IN_TIME = false
    for (const [pathname, expectedPrefix] of [
      [`/games/top_transfers_p${liveTodayNum}.html`, 'Puzzle #'],
      [`/es/games/top_transfers_p${liveTodayNum}.html`, 'Puzzle #'],
    ]) {
      const env = createSandbox({ pathname });
      env.sandbox.IS_BACK_IN_TIME = false;
      env.sandbox.DAY_OFFSET = 0;
      const links = env.sandbox.FootyUI.buildBackInTimeLinks(
        'top_transfers',
        7,
        null,
        liveTodayNum
      );
      assert.strictEqual(links.length, 7, `${pathname}: must emit 7 archive pills`);
      assert.strictEqual(
        links.some((l) => l.isToday),
        false,
        `${pathname}: must omit redundant Today pill`
      );
      assert.deepStrictEqual(
        Array.from(links, (l) => l.daysAgo),
        [1, 2, 3, 4, 5, 6, 7],
        `${pathname}: daysAgo must be 1..7`
      );
      assert.deepStrictEqual(
        Array.from(links, (l) => l.puzzleNum),
        [1, 2, 3, 4, 5, 6, 7].map((d) => liveTodayNum - d),
        `${pathname}: puzzleNum must be today-1..today-7`
      );
      assert.ok(links[0].label.startsWith(expectedPrefix));
      assert.strictEqual(links[0].href, `top_transfers_p${liveTodayNum - 1}.html`);
      assert.strictEqual(links[6].href, `top_transfers_p${liveTodayNum - 7}.html`);
    }

    // 2. Cold load without window.IS_BACK_IN_TIME resolves same-day _p{today}.html as live via resolveIsBackInTime
    for (const pathname of [
      `/games/top_transfers_p${liveTodayNum}.html`,
      `/es/games/top_transfers_p${liveTodayNum}.html`,
    ]) {
      const env = createSandbox({ pathname });
      delete env.sandbox.IS_BACK_IN_TIME;
      const links = env.sandbox.FootyUI.buildBackInTimeLinks(
        'top_transfers',
        7,
        null,
        liveTodayNum
      );
      assert.strictEqual(links.length, 7, `Cold load ${pathname}: must emit 7 archive pills`);
      assert.strictEqual(
        links.some((l) => l.isToday),
        false,
        `Cold load ${pathname}: must omit redundant Today pill`
      );
      assert.deepStrictEqual(
        Array.from(links, (l) => l.daysAgo),
        [1, 2, 3, 4, 5, 6, 7]
      );
    }

    // 3. Past _p{old}.html without window.IS_BACK_IN_TIME still behaves as archive and includes Today link
    const oldNum = liveTodayNum - 2;
    for (const [pathname, expectedTodayLabel] of [
      [`/games/top_transfers_p${oldNum}.html`, "Today's Puzzle"],
      [`/es/games/top_transfers_p${oldNum}.html`, 'Puzzle de Hoy'],
    ]) {
      const env = createSandbox({ pathname });
      delete env.sandbox.IS_BACK_IN_TIME;
      const links = env.sandbox.FootyUI.buildBackInTimeLinks('top_transfers', 7, null, oldNum);
      assert.strictEqual(links[0].isToday, true, `${pathname}: must prepend Today pill`);
      assert.strictEqual(links[0].label, expectedTodayLabel);
      assert.strictEqual(links[0].href, 'top_transfers.html');
      assert.strictEqual(
        links.some((l) => l.puzzleNum === oldNum),
        false,
        `${pathname}: must omit active archive puzzle #${oldNum}`
      );
    }

    // 4. Rolling _d{N}.html routes always classify as archives and keep the Today link
    for (const [pathname, expectedTodayLabel] of [
      ['/games/top_transfers_d1.html', "Today's Puzzle"],
      ['/es/games/top_transfers_d1.html', 'Puzzle de Hoy'],
    ]) {
      const env = createSandbox({ pathname });
      env.sandbox.IS_BACK_IN_TIME = false;
      const links = env.sandbox.FootyUI.buildBackInTimeLinks(
        'top_transfers',
        7,
        null,
        liveTodayNum - 1
      );
      assert.strictEqual(links[0].isToday, true, `${pathname}: _d1 must always prepend Today pill`);
      assert.strictEqual(links[0].label, expectedTodayLabel);
      assert.strictEqual(links[0].href, 'top_transfers.html');
    }
  });

  await test('initDayNavigation renders storage-backed status dots, localized labels, and degrades gracefully on storage errors', () => {
    const withVisibleSpan = (el, text) => {
      const span = makeElement('SPAN');
      span.textContent = text;
      el.appendChild(span);
      return el;
    };

    // 1. EN permalink with in_progress back target and won front target (fallback without spans)
    {
      const backA = makeElement('A');
      const frontA = makeElement('A');
      const { sandbox } = createSandbox({
        pathname: '/games/player_chain_p42.html',
        elements: { 'nav-back-btn': backA, 'nav-front-btn': frontA },
      });
      const st = new sandbox.FootyUI.FootyStorage('player_chain');
      st.saveInProgress(41, { step: 2 }, true);
      st.recordResult(43, true, 4, 4, true, 'win');

      const res = sandbox.FootyUI.initDayNavigation({
        gameId: 'player_chain',
        puzzleNum: 42,
        todayPuzzleNum: 50,
        pathname: '/games/player_chain_p42.html',
      });
      assert.strictEqual(res.backStatus, 'in_progress');
      assert.strictEqual(res.frontStatus, 'won');
      assert.strictEqual(backA.getAttribute('data-nav-status'), 'in_progress');
      assert.strictEqual(frontA.getAttribute('data-nav-status'), 'won');
      assert.strictEqual(backA.getAttribute('aria-label'), 'Prev: puzzle #41 (In progress)');
      assert.strictEqual(backA.getAttribute('title'), 'Prev: puzzle #41 (In progress)');
      assert.strictEqual(frontA.getAttribute('aria-label'), 'Next: puzzle #43 (Solved)');
      assert.strictEqual(frontA.getAttribute('title'), 'Next: puzzle #43 (Solved)');

      const backDots = backA.children.filter((c) => c.classList.contains('fa-nav-status-dot'));
      assert.strictEqual(backDots.length, 1, 'Back button must have exactly 1 status dot');
      assert.strictEqual(backDots[0].getAttribute('aria-hidden'), 'true');
      assert.strictEqual(backDots[0].classList.contains('fa-nav-status-dot--in_progress'), true);

      // Re-running initDayNavigation must be idempotent (no duplicate dots)
      sandbox.FootyUI.initDayNavigation({
        gameId: 'player_chain',
        puzzleNum: 42,
        todayPuzzleNum: 50,
        pathname: '/games/player_chain_p42.html',
      });
      assert.strictEqual(
        backA.children.filter((c) => c.classList.contains('fa-nav-status-dot')).length,
        1,
        'Repeated initDayNavigation calls must not duplicate status dots'
      );

      // Disabled button (at today) must remove data-nav-status and dot
      sandbox.FootyUI.initDayNavigation({
        gameId: 'player_chain',
        puzzleNum: 50,
        todayPuzzleNum: 50,
        pathname: '/games/player_chain_p50.html',
      });
      assert.strictEqual(frontA.getAttribute('data-nav-status'), null);
      assert.strictEqual(
        frontA.children.filter((c) => c.classList.contains('fa-nav-status-dot')).length,
        0,
        'Disabled front button must not keep a status dot'
      );
    }

    // 2. ES offset route (_d1.html) with visible Ant./Sig. spans resolves partial back status and today's loss front status
    {
      const backA = withVisibleSpan(makeElement('A'), 'Ant.');
      const frontA = withVisibleSpan(makeElement('A'), 'Sig.');
      const { sandbox } = createSandbox({
        pathname: '/es/games/player_chain_d1.html',
        elements: { 'nav-back-btn': backA, 'nav-front-btn': frontA },
      });
      const st = new sandbox.FootyUI.FootyStorage('player_chain');
      st.recordResult(98, false, 2, 4, true, 'partial');
      st.recordResult(100, false, 0, 4, false, 'loss');

      const res = sandbox.FootyUI.initDayNavigation({
        gameId: 'player_chain',
        puzzleNum: 99,
        dayOffset: 1,
        pathname: '/es/games/player_chain_d1.html',
      });
      assert.strictEqual(res.mode, 'offset');
      assert.strictEqual(res.backStatus, 'partial');
      assert.strictEqual(res.frontStatus, 'loss');
      assert.strictEqual(backA.getAttribute('aria-label'), 'Ant.: puzzle #98 (Parcial)');
      assert.strictEqual(backA.getAttribute('title'), 'Ant.: puzzle #98 (Parcial)');
      assert.strictEqual(frontA.getAttribute('aria-label'), 'Sig.: Puzzle de hoy (Fallado)');
      assert.strictEqual(frontA.getAttribute('title'), 'Sig.: Puzzle de hoy (Fallado)');
    }

    // 3. EN daily + _d1 archive (isToday) with visible Prev/Next spans and ES daily with Ant. span
    {
      const enBackDaily = withVisibleSpan(makeElement('A'), 'Prev');
      const enFrontDaily = withVisibleSpan(makeElement('A'), 'Next');
      const enDailyEnv = createSandbox({
        pathname: '/games/player_chain.html',
        elements: { 'nav-back-btn': enBackDaily, 'nav-front-btn': enFrontDaily },
      });
      enDailyEnv.sandbox.FootyUI.initDayNavigation({
        gameId: 'player_chain',
        puzzleNum: 100,
        pathname: '/games/player_chain.html',
      });
      assert.strictEqual(enBackDaily.getAttribute('aria-label'), 'Prev: puzzle #99 (Unplayed)');
      assert.ok(enBackDaily.getAttribute('aria-label').startsWith('Prev'));
      assert.strictEqual(enFrontDaily.getAttribute('aria-disabled'), 'true');

      const enBackD1 = withVisibleSpan(makeElement('A'), 'Prev');
      const enFrontD1 = withVisibleSpan(makeElement('A'), 'Next');
      const enD1Env = createSandbox({
        pathname: '/games/player_chain_d1.html',
        elements: { 'nav-back-btn': enBackD1, 'nav-front-btn': enFrontD1 },
      });
      const stEn = new enD1Env.sandbox.FootyUI.FootyStorage('player_chain');
      stEn.recordResult(100, true, 4, 4, false, 'win');
      enD1Env.sandbox.FootyUI.initDayNavigation({
        gameId: 'player_chain',
        puzzleNum: 99,
        dayOffset: 1,
        pathname: '/games/player_chain_d1.html',
      });
      assert.strictEqual(enBackD1.getAttribute('aria-label'), 'Prev: puzzle #98 (Unplayed)');
      assert.strictEqual(enFrontD1.getAttribute('aria-label'), "Next: Today's puzzle (Solved)");
      assert.ok(enFrontD1.getAttribute('aria-label').startsWith('Next'));

      const esBackDaily = withVisibleSpan(makeElement('A'), 'Ant.');
      const esFrontDaily = withVisibleSpan(makeElement('A'), 'Sig.');
      const esDailyEnv = createSandbox({
        pathname: '/es/games/player_chain.html',
        elements: { 'nav-back-btn': esBackDaily, 'nav-front-btn': esFrontDaily },
      });
      esDailyEnv.sandbox.FootyUI.initDayNavigation({
        gameId: 'player_chain',
        puzzleNum: 100,
        pathname: '/es/games/player_chain.html',
      });
      assert.strictEqual(esBackDaily.getAttribute('aria-label'), 'Ant.: puzzle #99 (Sin jugar)');
      assert.ok(esBackDaily.getAttribute('aria-label').startsWith('Ant.'));
    }

    // 4. Private browsing / throwing localStorage degrades gracefully without status dots
    {
      const backA = makeElement('A');
      const frontA = makeElement('A');
      const { sandbox } = createSandbox({
        pathname: '/games/player_chain.html',
        elements: { 'nav-back-btn': backA, 'nav-front-btn': frontA },
      });
      sandbox.localStorage = {
        getItem() {
          throw new Error('SecurityError: storage disabled');
        },
      };
      const res = sandbox.FootyUI.initDayNavigation({
        gameId: 'player_chain',
        puzzleNum: 50,
        pathname: '/games/player_chain.html',
      });
      assert.strictEqual(res.backHref, 'player_chain_d1.html');
      assert.strictEqual(res.backStatus, null);
      assert.strictEqual(backA.getAttribute('href'), 'player_chain_d1.html');
      assert.strictEqual(backA.getAttribute('data-nav-status'), null);
      assert.strictEqual(
        backA.children.filter((c) => c.classList.contains('fa-nav-status-dot')).length,
        0
      );
    }
  });

  await test('bootGamePermalink syncs window.PUZZLE_DATE across payload, registry derivation, fallback shift, same-day, and historical permalinks', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const shiftIso = (iso, delta) => {
      const [y, m, d] = iso.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
    };
    const yesterday = shiftIso(today, -1);
    const twoDaysAgo = shiftIso(today, -2);

    // 1. Yesterday permalink with stale shell window.PUZZLE_DATE === today derives canonical yesterday date via registry
    {
      const probe = createSandbox({ pathname: '/games/top_transfers.html' });
      const todayNum = probe.sandbox.FootyUI.getGamePuzzleNum('top_transfers');
      const yestNum = todayNum - 1;
      const { sandbox } = createSandbox({ pathname: `/games/top_transfers_p${yestNum}.html` });
      sandbox.PUZZLE_NUMBER = todayNum;
      sandbox.PUZZLE_ID = todayNum;
      sandbox.PUZZLE_DATE = today;
      sandbox.GAME_ID = 'top_transfers';

      let launched = null;
      await sandbox.FootyUI.bootGamePermalink(
        {
          gameId: 'top_transfers',
          embeddedData: { items: ['today'] },
          embeddedPuzzleNum: todayNum,
          embeddedPuzzleId: todayNum,
          embeddedIsBackInTime: false,
          embeddedDayOffset: 0,
          todayPuzzleNum: todayNum,
          fetchFn: async () => ({
            ok: true,
            json: async () => ({
              puzzleNum: yestNum,
              puzzleId: yestNum,
              data: { items: ['yest'] },
            }),
          }),
        },
        (cfg) => {
          launched = cfg;
        }
      );

      assert.strictEqual(sandbox.PUZZLE_NUMBER, yestNum);
      assert.strictEqual(sandbox.PUZZLE_DATE, yesterday);
      assert.strictEqual(sandbox.IS_BACK_IN_TIME, true);
      assert.strictEqual(sandbox.DAY_OFFSET, 1);
      assert.strictEqual(launched.puzzleDate, yesterday);
    }

    // 2. Explicit payload.puzzleDate / payload.date takes precedence over registry derivation
    {
      const { sandbox } = createSandbox({ pathname: '/games/top_transfers_p100.html' });
      sandbox.PUZZLE_NUMBER = 156;
      sandbox.PUZZLE_DATE = today;
      let launched = null;
      await sandbox.FootyUI.bootGamePermalink(
        {
          gameId: 'top_transfers',
          embeddedData: { items: ['today'] },
          embeddedPuzzleNum: 156,
          todayPuzzleNum: 156,
          fetchFn: async () => ({
            ok: true,
            json: async () => ({
              puzzleNum: 100,
              puzzleId: 100,
              puzzleDate: '2026-08-05',
              data: { items: ['p100'] },
            }),
          }),
        },
        (cfg) => {
          launched = cfg;
        }
      );
      assert.strictEqual(sandbox.PUZZLE_DATE, '2026-08-05');
      assert.strictEqual(launched.puzzleDate, '2026-08-05');
    }

    // 3. Unregistered game falls back to shifting embedded UTC date by -dayOffset
    {
      const { sandbox } = createSandbox({ pathname: '/games/custom_mode_p8.html' });
      sandbox.PUZZLE_NUMBER = 10;
      sandbox.PUZZLE_DATE = today;
      let launched = null;
      await sandbox.FootyUI.bootGamePermalink(
        {
          gameId: 'custom_mode',
          embeddedData: { items: ['today'] },
          embeddedPuzzleNum: 10,
          todayPuzzleNum: 10,
          fetchFn: async () => ({
            ok: true,
            json: async () => ({ puzzleNum: 8, puzzleId: 8, data: { items: ['p8'] } }),
          }),
        },
        (cfg) => {
          launched = cfg;
        }
      );
      assert.strictEqual(sandbox.PUZZLE_DATE, twoDaysAgo);
      assert.strictEqual(launched.puzzleDate, twoDaysAgo);
      assert.strictEqual(launched.dayOffset, 2);
    }

    // 4. Same-day _p{today}.html keeps window.PUZZLE_DATE equal to today and isBackInTime === false
    {
      const probe = createSandbox({ pathname: '/games/top_transfers.html' });
      const todayNum = probe.sandbox.FootyUI.getGamePuzzleNum('top_transfers');
      const { sandbox } = createSandbox({ pathname: `/games/top_transfers_p${todayNum}.html` });
      sandbox.PUZZLE_NUMBER = todayNum;
      sandbox.PUZZLE_DATE = today;
      let launched = null;
      sandbox.FootyUI.bootGamePermalink(
        {
          gameId: 'top_transfers',
          embeddedData: { items: ['today'] },
          embeddedPuzzleNum: todayNum,
          embeddedPuzzleId: todayNum,
          embeddedIsBackInTime: false,
          embeddedDayOffset: 0,
          todayPuzzleNum: todayNum,
        },
        (cfg) => {
          launched = cfg;
        }
      );
      assert.strictEqual(sandbox.PUZZLE_DATE, today);
      assert.strictEqual(launched.puzzleDate, today);
      assert.strictEqual(launched.isBackInTime, false);
      assert.strictEqual(launched.dayOffset, 0);
    }
  });

  await test('Early boot page_view on rewritten _p{yesterday}.html reports is_back_in_time: true and getGamePuzzleDate ignores stale today date', () => {
    const today = new Date().toISOString().slice(0, 10);
    const shiftIso = (iso, delta) => {
      const [y, m, d] = iso.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
    };
    const yesterday = shiftIso(today, -1);

    const probe = createSandbox({ pathname: '/games/top_transfers.html' });
    const todayNum = probe.sandbox.FootyUI.getGamePuzzleNum('top_transfers');
    const yestNum = todayNum - 1;

    // Simulate Firebase rewrite: URL is _p{yesterday}.html, shell globals still stamped with today's values
    const { sandbox } = createSandbox({ pathname: `/games/top_transfers_p${yestNum}.html` });
    sandbox.GAME_ID = 'top_transfers';
    sandbox.PUZZLE_NUMBER = todayNum;
    sandbox.PUZZLE_ID = todayNum;
    sandbox.PUZZLE_DATE = today;

    const meta = sandbox.FootyUI.getActiveGameMetadata();
    assert.strictEqual(meta.gameId, 'top_transfers');
    assert.strictEqual(
      meta.puzzleNum,
      yestNum,
      'URL _p{N} must override stale shell PUZZLE_NUMBER'
    );
    assert.strictEqual(meta.puzzleId, yestNum, 'URL _p{N} must override stale shell PUZZLE_ID');
    assert.strictEqual(
      meta.isBackInTime,
      true,
      'Early boot on rewritten _p{yesterday}.html must classify as isBackInTime: true'
    );

    // Even if PUZZLE_NUMBER was already updated to yestNum while PUZZLE_DATE is still stale today,
    // getGamePuzzleDate must ignore the stale today shell date and return canonical yesterday UTC date.
    sandbox.PUZZLE_NUMBER = yestNum;
    assert.strictEqual(
      sandbox.FootyUI.getGamePuzzleDate('top_transfers', yestNum),
      yesterday,
      'getGamePuzzleDate must ignore stale window.PUZZLE_DATE === today when n !== liveNum'
    );
    assert.strictEqual(
      sandbox.FootyUI.getGamePuzzleDate('top_transfers', todayNum),
      today,
      'getGamePuzzleDate must still return today for todayNum'
    );
  });

  await test('90-day archive floor helper, navigation, permalink recovery, archive pills, and modal chaining', async () => {
    // 1. PUZZLE_ARCHIVE_RETENTION_DAYS and getMinArchivePuzzleNum contract
    {
      const { sandbox } = createSandbox({ pathname: '/games/top_transfers.html' });
      const ui = sandbox.FootyUI;
      assert.strictEqual(ui.PUZZLE_ARCHIVE_RETENTION_DAYS, 90);
      assert.strictEqual(ui.getMinArchivePuzzleNum(150), 60);
      assert.strictEqual(ui.getMinArchivePuzzleNum(92), 2);
      assert.strictEqual(ui.getMinArchivePuzzleNum(91), 1);
      assert.strictEqual(ui.getMinArchivePuzzleNum(50), 1);
      assert.strictEqual(ui.getMinArchivePuzzleNum(0), 1);
      assert.strictEqual(ui.getMinArchivePuzzleNum(-10), 1);
      assert.strictEqual(ui.getMinArchivePuzzleNum(150, undefined, 0), 1);
      assert.strictEqual(ui.getMinArchivePuzzleNum(150, undefined, -5), 1);
      assert.strictEqual(ui.getMinArchivePuzzleNum('top_transfers', '2026-12-23'), 60);
      assert.strictEqual(ui.getMinArchivePuzzleNum('unknown_game'), 1);
    }

    // 2. initDayNavigation clamps Prev button at minArchiveNum in permalink and offset modes
    {
      const backA = makeElement('A');
      const frontA = makeElement('A');
      const { sandbox } = createSandbox({
        pathname: '/games/top_transfers_p60.html',
        elements: { 'nav-back-btn': backA, 'nav-front-btn': frontA },
      });
      // At oldest retained puzzle (60 when today is 150) -> Prev disabled, Next active
      let res = sandbox.FootyUI.initDayNavigation({
        gameId: 'top_transfers',
        puzzleNum: 60,
        todayPuzzleNum: 150,
        pathname: '/games/top_transfers_p60.html',
      });
      assert.strictEqual(res.mode, 'permalink');
      assert.strictEqual(res.backHref, null);
      assert.strictEqual(res.frontHref, 'top_transfers_p61.html');
      assert.strictEqual(backA.getAttribute('aria-disabled'), 'true');
      assert.strictEqual(backA.getAttribute('href'), null);

      // One step newer (61 when today is 150) -> Prev links to p60
      res = sandbox.FootyUI.initDayNavigation({
        gameId: 'top_transfers',
        puzzleNum: 61,
        todayPuzzleNum: 150,
        pathname: '/games/top_transfers_p61.html',
      });
      assert.strictEqual(res.backHref, 'top_transfers_p60.html');
      assert.strictEqual(res.frontHref, 'top_transfers_p62.html');

      // Offset mode at floor (curNum === minArchiveNum) -> Prev disabled
      res = sandbox.FootyUI.initDayNavigation({
        gameId: 'top_transfers',
        puzzleNum: 60,
        todayPuzzleNum: 150,
        dayOffset: 90,
        maxBackDays: 7,
        pathname: '/games/top_transfers_d90.html',
      });
      assert.strictEqual(res.mode, 'offset');
      assert.strictEqual(res.backHref, null);

      // Young game (< 90 days, today = 30 -> minArchiveNum = 1) keeps Prev active down to p2 -> p1
      res = sandbox.FootyUI.initDayNavigation({
        gameId: 'teammates',
        puzzleNum: 2,
        todayPuzzleNum: 30,
        pathname: '/games/teammates_p2.html',
      });
      assert.strictEqual(res.backHref, 'teammates_p1.html');
    }

    // 3. bootGamePermalink fails fast with 'archived' before fetch() for pruned puzzles and boots minArchiveNum
    {
      let fetchCount = 0;
      const badge = makeElement('SPAN');
      const { sandbox, mainEl } = createSandbox({
        pathname: '/games/top_transfers_p59.html',
        elements: { 'puzzle-badge': badge },
      });
      let started = null;
      await sandbox.FootyUI.bootGamePermalink(
        {
          gameId: 'top_transfers',
          pathname: '/games/top_transfers_p59.html',
          todayPuzzleNum: 150,
          embeddedPuzzleNum: 150,
          embeddedData: { club: 'Today' },
          fetchFn: async () => {
            fetchCount += 1;
            throw new Error('fetch must not be called for pruned puzzles');
          },
        },
        (p) => {
          started = p;
        }
      );
      assert.strictEqual(started, null);
      assert.strictEqual(fetchCount, 0, 'Pruned permalink must fail fast before fetch()');
      assert.strictEqual(badge.textContent, 'PUZZLE #59 — ARCHIVED');
      const card = mainEl.children.find((c) => c.id === 'fa-permalink-recovery');
      assert.ok(card, 'Recovery card must render for archived permalink');
      assert.ok(card.innerHTML.includes('90 days'));
      assert.ok(card.innerHTML.includes('href="top_transfers.html"'));
      assert.ok(card.innerHTML.includes('href="top_transfers_p60.html"'));
      assert.ok(card.innerHTML.includes('id="fa-permalink-oldest"'));

      // Exactly minArchiveNum (60) is allowed to fetch and boot
      const env60 = createSandbox({ pathname: '/games/top_transfers_p60.html' });
      let booted60 = null;
      await env60.sandbox.FootyUI.bootGamePermalink(
        {
          gameId: 'top_transfers',
          pathname: '/games/top_transfers_p60.html',
          todayPuzzleNum: 150,
          embeddedPuzzleNum: 150,
          embeddedData: { club: 'Today' },
          fetchFn: async () => ({
            ok: true,
            json: async () => ({ puzzleNum: 60, puzzleId: 60, data: { club: 'Retained #60' } }),
          }),
        },
        (p) => {
          booted60 = p;
        }
      );
      assert.ok(booted60, 'Oldest retained puzzle p60 must boot');
      assert.strictEqual(booted60.puzzleNum, 60);

      // Unknown todayNum (<= 0) falls back to minArchiveNum = 1 so valid permalinks are never falsely blocked
      const envUnknown = createSandbox({ pathname: '/games/unknown_game_p1.html' });
      let bootedUnknown = null;
      await envUnknown.sandbox.FootyUI.bootGamePermalink(
        {
          gameId: 'unknown_game',
          pathname: '/games/unknown_game_p1.html',
          todayPuzzleNum: 0,
          embeddedPuzzleNum: 0,
          embeddedData: null,
          fetchFn: async () => ({
            ok: true,
            json: async () => ({ puzzleNum: 1, puzzleId: 1, data: { ok: true } }),
          }),
        },
        (p) => {
          bootedUnknown = p;
        }
      );
      assert.ok(bootedUnknown, 'When todayNum cannot be resolved, p1 must not be falsely blocked');
    }

    // 4. renderPermalinkRecovery localized ES & PT copy for 'archived' and omits oldest CTA when minArchiveNum >= todayPuzzleNum
    for (const [pathname, expectedBadge, expectedTitle, expectedDays, expectedOldest] of [
      [
        '/es/games/top_transfers_p1.html',
        'PUZZLE #1 — ARCHIVADO',
        'ya no está en el archivo',
        '90 días',
        'Jugar el más antiguo (#60)',
      ],
      [
        '/pt/games/top_transfers_p1.html',
        'DESAFIO #1 — ARQUIVADO',
        'não está mais no arquivo',
        '90 dias',
        'Jogar o mais antigo (#60)',
      ],
    ]) {
      const badge = makeElement('SPAN');
      const { sandbox, mainEl } = createSandbox({ pathname, elements: { 'puzzle-badge': badge } });
      sandbox.FootyUI.renderPermalinkRecovery({
        gameId: 'top_transfers',
        puzzleNum: 1,
        todayPuzzleNum: 150,
        minArchiveNum: 60,
        reason: 'archived',
      });
      assert.strictEqual(badge.textContent, expectedBadge);
      const card = mainEl.children.find((c) => c.id === 'fa-permalink-recovery');
      assert.ok(card.innerHTML.includes(expectedTitle));
      assert.ok(card.innerHTML.includes(expectedDays));
      assert.ok(card.innerHTML.includes(expectedOldest));
      assert.ok(card.innerHTML.includes('href="top_transfers_p60.html"'));
    }

    {
      const { sandbox, mainEl } = createSandbox({ pathname: '/games/top_transfers_p1.html' });
      sandbox.FootyUI.renderPermalinkRecovery({
        gameId: 'top_transfers',
        puzzleNum: 1,
        todayPuzzleNum: 60,
        minArchiveNum: 60,
        reason: 'archived',
      });
      const card = mainEl.children.find((c) => c.id === 'fa-permalink-recovery');
      assert.ok(card.innerHTML.includes('href="top_transfers.html"'));
      assert.ok(
        !card.innerHTML.includes('fa-permalink-oldest'),
        'Must omit oldest-available button when minArchiveNum >= todayPuzzleNum'
      );
    }

    // 5. buildBackInTimeLinks clamps deep archive pills at minArchiveNum while keeping newer pills
    {
      const { sandbox } = createSandbox({ pathname: '/games/top_transfers_p60.html' });
      sandbox.PUZZLE_NUMBER = 60;
      sandbox.IS_BACK_IN_TIME = true;
      sandbox.DAY_OFFSET = 90;
      const links = sandbox.FootyUI.buildBackInTimeLinks('top_transfers', 7, null, 60);
      assert.strictEqual(links[0].isToday, true);
      const nums = Array.from(links.slice(1), (l) => l.puzzleNum);
      assert.deepStrictEqual(
        nums,
        [62, 61],
        'At minArchiveNum=60 (today=150), pill strip must show [62, 61] and zero pills < 60'
      );
    }

    // 6. Post-game modal archive chaining stops at minArchiveNum and falls back to ALL DONE — BACK TO HUB
    {
      const modalEl = makeElement('DIV');
      modalEl.id = 'result-modal';
      const modalCard = makeElement('DIV');
      modalCard.classList.add('modal-card');
      const titleEl = makeElement('H3');
      titleEl.id = 'modal-title';
      const ctaWrap = makeElement('DIV');
      ctaWrap.id = 'fa-modal-next-game-wrap';
      modalCard.appendChild(titleEl);
      modalCard.appendChild(ctaWrap);
      modalEl.appendChild(modalCard);
      modalEl.firstElementChild = modalCard;
      modalEl.querySelector = (sel) =>
        sel === '.modal-card' ? modalCard : sel === '#fa-modal-next-game-wrap' ? ctaWrap : null;

      const { sandbox } = createSandbox({
        pathname: '/games/top_transfers_p60.html',
        elements: {
          'result-modal': modalEl,
          'modal-title': titleEl,
          'fa-modal-next-game-wrap': ctaWrap,
        },
      });
      const ui = sandbox.FootyUI;
      const todayStr = new Date().toISOString().slice(0, 10);
      for (const g of ui.GAMES_REGISTRY) {
        if (g.status === 'coming_soon') continue;
        const n = ui.getGamePuzzleNum(g.id) || 10;
        const st = new ui.FootyStorage(g.id);
        st.recordResult(n, true, 5, 5, false, 'win', { puzzleDate: todayStr });
      }
      const todayNum = ui.getGamePuzzleNum('top_transfers');
      const minArchiveNum = ui.getMinArchivePuzzleNum(todayNum);
      assert.ok(minArchiveNum > 1, 'top_transfers should have minArchiveNum > 1 for boundary test');
      sandbox.location.pathname = `/games/top_transfers_p${minArchiveNum}.html`;
      const storage = new ui.FootyStorage('top_transfers');
      for (let p = minArchiveNum; p < todayNum; p++) {
        storage.recordResult(p, true, 10, 10, true, 'win');
      }
      const modal = new ui.FootyModal({
        modalId: 'result-modal',
        titleId: 'modal-title',
        gameId: 'top_transfers',
        storage,
      });
      modal.show({
        gameId: 'top_transfers',
        puzzleNum: minArchiveNum,
        won: true,
        score: 10,
        maxScore: 10,
        isBackInTime: true,
        isRestore: true,
      });
      assert.ok(
        !ctaWrap.innerHTML.includes('fa-modal-next-archive-cta'),
        'When all retained archive puzzles are played, modal must not chain to a pruned puzzle'
      );
      assert.ok(
        ctaWrap.innerHTML.includes('fa-modal-all-done-cta') &&
          ctaWrap.innerHTML.includes('ALL DONE — BACK TO HUB'),
        `Expected ALL DONE — BACK TO HUB fallback CTA, got: ${ctaWrap.innerHTML}`
      );
    }
  });

  await test('Dynamic _d{k}.html archive routes hydrate from puzzle JSON, enforce noindex, integrate with route-prefetch, and recover on invalid offsets/offline', async () => {
    const PREFETCH_CODE = fs.readFileSync(
      path.join(ROOT, 'games', 'footy-route-prefetch.js'),
      'utf8'
    );

    // 1. parsePermalinkRoute parses EN/ES/PT _d{k}.html routes and ignores daily shells like transfer_destination.html
    {
      const env = createSandbox({ pathname: '/games/transfer_destination.html' });
      assert.strictEqual(
        env.sandbox.FootyUI.parsePermalinkRoute('/games/transfer_destination.html'),
        null,
        'Daily shell transfer_destination.html must not match _d route parser'
      );
      assert.deepStrictEqual(
        { ...env.sandbox.FootyUI.parsePermalinkRoute('/games/club_connect_d1.html') },
        { gameId: 'club_connect', dayOffset: 1 }
      );
      assert.deepStrictEqual(
        { ...env.sandbox.FootyUI.parsePermalinkRoute('/es/games/top_transfers_d7.html') },
        { gameId: 'top_transfers', dayOffset: 7 }
      );
      assert.deepStrictEqual(
        { ...env.sandbox.FootyUI.parsePermalinkRoute('/pt/games/career_flight_d3.html') },
        { gameId: 'career_flight', dayOffset: 3 }
      );
    }

    // 2. Hydrating EN/ES/PT _d{k}.html loads p{today - k}.json, sets globals, robots=noindex,follow, and title
    for (const [pathname, dayOffset] of [
      ['/games/club_connect_d1.html', 1],
      ['/es/games/club_connect_d2.html', 2],
      ['/pt/games/club_connect_d7.html', 7],
    ]) {
      const env = createSandbox({ pathname });
      const fetchedUrls = [];
      let launched = null;
      await env.sandbox.FootyUI.bootGamePermalink(
        {
          gameId: 'club_connect',
          embeddedData: { grid: 'today' },
          embeddedPuzzleNum: 50,
          todayPuzzleNum: 50,
          maxBackDays: 7,
          fetchFn: async (url) => {
            fetchedUrls.push(url);
            return {
              ok: true,
              json: async () => ({
                puzzleNum: 50 - dayOffset,
                puzzleId: 500 + (50 - dayOffset),
                puzzleDate: '2026-04-01',
                data: { grid: `archive-d${dayOffset}` },
              }),
            };
          },
        },
        (cfg) => {
          launched = cfg;
        }
      );
      assert.strictEqual(fetchedUrls.length, 1, `${pathname}: must fetch target puzzle JSON once`);
      assert.ok(
        fetchedUrls[0].endsWith(`/p${50 - dayOffset}.json`),
        `${pathname}: expected p${50 - dayOffset}.json, got ${fetchedUrls[0]}`
      );
      assert.ok(launched, `${pathname}: must launch game`);
      assert.strictEqual(launched.puzzleNum, 50 - dayOffset);
      assert.strictEqual(launched.dayOffset, dayOffset);
      assert.strictEqual(launched.isBackInTime, true);
      assert.deepStrictEqual(launched.gameData, { grid: `archive-d${dayOffset}` });
      assert.strictEqual(env.sandbox.DAY_OFFSET, dayOffset);
      assert.strictEqual(env.sandbox.IS_BACK_IN_TIME, true);
      assert.strictEqual(env.sandbox.PUZZLE_NUMBER, 50 - dayOffset);
      assert.strictEqual(env.sandbox.PUZZLE_DATE, '2026-04-01');
      assert.strictEqual(
        env.sandbox.document.querySelector('meta[name="robots"]').getAttribute('content'),
        'noindex, follow',
        `${pathname}: _d route must enforce meta robots noindex, follow`
      );
      assert.ok(
        env.sandbox.document.title.includes(`#${50 - dayOffset}`),
        `${pathname}: document.title must include #${50 - dayOffset}, got ${env.sandbox.document.title}`
      );
    }

    // 3. footy-route-prefetch.js on _d1.html defers cleanly when PUZZLE_NUMBER is unavailable,
    //    and prefetches without duplicate fetches when PUZZLE_NUMBER is already present
    {
      const deferEnv = createSandbox({ pathname: '/games/club_connect_d1.html' });
      deferEnv.sandbox.PUZZLE_NUMBER = undefined;
      deferEnv.sandbox.FootyUI = undefined;
      const deferFetches = [];
      deferEnv.sandbox.fetch = async (url) => {
        deferFetches.push(url);
        return { ok: true, json: async () => ({}) };
      };
      vm.runInContext(PREFETCH_CODE, deferEnv.sandbox);
      assert.strictEqual(
        deferFetches.length,
        0,
        'Prefetcher must defer when current PUZZLE_NUMBER is not yet known'
      );
      assert.strictEqual(deferEnv.sandbox.__faRoutePrefetch, undefined);

      const prefetchEnv = createSandbox({ pathname: '/games/club_connect_d2.html' });
      prefetchEnv.sandbox.PUZZLE_NUMBER = 42;
      const fetchedUrls = [];
      prefetchEnv.sandbox.fetch = async (url) => {
        fetchedUrls.push(url);
        return {
          ok: true,
          json: async () => ({ puzzleId: 40, data: { grid: 'prefetched-d2' } }),
        };
      };
      vm.runInContext(PREFETCH_CODE, prefetchEnv.sandbox);
      assert.ok(prefetchEnv.sandbox.__faRoutePrefetch);
      assert.strictEqual(
        prefetchEnv.sandbox.__faRoutePrefetch.url,
        '../games/puzzles/club_connect/p40.json'
      );
      assert.strictEqual(fetchedUrls.length, 1);

      let launched = null;
      await prefetchEnv.sandbox.FootyUI.bootGamePermalink(
        {
          gameId: 'club_connect',
          embeddedData: { grid: 'today' },
          embeddedPuzzleNum: 42,
          todayPuzzleNum: 42,
          maxBackDays: 7,
        },
        (cfg) => {
          launched = cfg;
        }
      );
      assert.strictEqual(
        fetchedUrls.length,
        1,
        'bootGamePermalink must reuse _d prefetch without duplicate fetch'
      );
      assert.deepStrictEqual(launched.gameData, { grid: 'prefetched-d2' });
      assert.strictEqual(launched.dayOffset, 2);
      assert.strictEqual(launched.puzzleNum, 40);
    }

    // 4. Out-of-range offsets (_d0, _d8, requestedNum < 1) and offline errors render recovery card
    for (const [pathname, todayNum] of [
      ['/games/club_connect_d0.html', 42],
      ['/games/club_connect_d8.html', 42],
      ['/games/club_connect_d5.html', 3],
    ]) {
      const env = createSandbox({ pathname });
      let started = false;
      await env.sandbox.FootyUI.bootGamePermalink(
        {
          gameId: 'club_connect',
          embeddedData: { grid: 'today' },
          embeddedPuzzleNum: todayNum,
          todayPuzzleNum: todayNum,
          maxBackDays: 7,
          fetchFn: async () => {
            throw new Error('Out-of-range _d route must fail fast before fetching');
          },
        },
        () => {
          started = true;
        }
      );
      assert.strictEqual(started, false, `${pathname} (today=${todayNum}) must not launch`);
      assert.strictEqual(env.mainEl.children[0].id, 'fa-permalink-recovery');
      assert.strictEqual(
        env.sandbox.document.querySelector('meta[name="robots"]').getAttribute('content'),
        'noindex, follow'
      );
    }

    const offlineEnv = createSandbox({ pathname: '/games/club_connect_d1.html' });
    offlineEnv.sandbox.navigator.onLine = false;
    let offlineStarted = false;
    await offlineEnv.sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'club_connect',
        embeddedData: { grid: 'today' },
        embeddedPuzzleNum: 42,
        todayPuzzleNum: 42,
        maxBackDays: 7,
        fetchFn: async () => {
          throw new TypeError('Failed to fetch');
        },
      },
      () => {
        offlineStarted = true;
      }
    );
    assert.strictEqual(offlineStarted, false);
    assert.strictEqual(offlineEnv.mainEl.children[0].id, 'fa-permalink-recovery');
    assert.ok(offlineEnv.mainEl.children[0].innerHTML.includes('id="fa-permalink-retry"'));
  });

  console.log(`\nAll ${passed} permalink/navigation/storage tests passed!`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
