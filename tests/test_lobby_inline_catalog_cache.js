/**
 * tests/test_lobby_inline_catalog_cache.js
 * Regression tests for:
 *  - Synchronous inline lobby rendering (EN & ES) without blocking on games.json
 *  - Spanish link normalization (games/<id>.html without duplicated es/ prefix)
 *  - Canonical games.json background fetch (no ?t= timestamp query string)
 *  - Catalog signature diffing (no re-render flicker when matching, updates when changed)
 *  - FootyStorage in-memory parsed cache & invalidation (save, resetPuzzle, saveInProgress, clearInProgress)
 *  - Single FootyStorage instantiation per live game & batched DocumentFragment insertion
 *  - sw.js precaching + Stale-While-Revalidate for games.json and firebase.json Cache-Control header
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.join(__dirname, '..');
const I18N_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-i18n.js'), 'utf8');
const UI_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
const LOBBY_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-lobby.js'), 'utf8');
const SW_CODE = fs.readFileSync(path.join(REPO_ROOT, 'sw.js'), 'utf8');
const GAMES_JSON = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'games.json'), 'utf8'));
const FIREBASE_JSON = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'firebase.json'), 'utf8'));

function makeEl(tag, id = '') {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  const el = {
    tagName: tag.toUpperCase(),
    id,
    className: '',
    href: '',
    innerHTML: '',
    textContent: '',
    style: { cssText: '', setProperty() {} },
    children: [],
    _appendCalls: 0,
    _listeners: listeners,
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      contains: (c) => classes.has(c),
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
    },
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    dispatchClick(target) {
      (listeners.click || []).forEach((fn) => fn({ target }));
    },
    querySelector() {
      return null;
    },
    appendChild(child) {
      this._appendCalls++;
      if (child && child._isFragment) {
        child.children.forEach((c) => this.children.push(c));
      } else if (child) {
        this.children.push(child);
      }
      return child;
    },
  };
  return el;
}

function createLobbySandbox({
  lang = 'en',
  fetchImpl = null,
  withDocumentFragment = true,
  withFilterBar = false,
  initialStore = {},
} = {}) {
  const store = Object.assign({}, initialStore);
  const metrics = {
    getItemCalls: 0,
    jsonParseCalls: 0,
    storageInstantiations: 0,
    setIntervalCalls: 0,
    clearIntervalCalls: 0,
    fetchedUrls: [],
  };

  const grid = makeEl('div', 'games-grid');
  grid.innerHTML = '<div id="games-loading">Loading...</div>';
  const filterBar = withFilterBar ? makeEl('div', 'fa-lobby-filters') : null;
  const strip = makeEl('section', 'fa-daily-progress-strip');
  const globalPlayed = makeEl('span', 'global-played');
  const globalWins = makeEl('span', 'global-wins');
  const globalStreak = makeEl('span', 'global-streak');

  const els = {
    'games-grid': grid,
    'fa-daily-progress-strip': strip,
    'global-played': globalPlayed,
    'global-wins': globalWins,
    'global-streak': globalStreak,
  };
  if (filterBar) {
    els['fa-lobby-filters'] = filterBar;
  }

  const doc = {
    readyState: 'loading',
    documentElement: { lang, style: { setProperty() {} } },
    head: makeEl('head'),
    body: makeEl('body'),
    getElementById: (id) => els[id] || null,
    createElement: (tag) => makeEl(tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
  };
  if (withDocumentFragment) {
    doc.createDocumentFragment = () => ({
      _isFragment: true,
      children: [],
      appendChild(c) {
        this.children.push(c);
        return c;
      },
    });
  }

  const origParse = JSON.parse;
  const trackedJSON = {
    stringify: JSON.stringify,
    parse(str, rev) {
      metrics.jsonParseCalls++;
      return origParse(str, rev);
    },
  };

  const sandbox = {
    console: { log() {}, warn() {}, error: console.error },
    document: doc,
    localStorage: {
      getItem(k) {
        metrics.getItemCalls++;
        return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null;
      },
      setItem(k, v) {
        store[k] = String(v);
      },
      removeItem(k) {
        delete store[k];
      },
      get length() {
        return Object.keys(store).length;
      },
      key(i) {
        return Object.keys(store)[i] || null;
      },
    },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {
      language: lang === 'es' ? 'es-ES' : lang === 'pt' ? 'pt-BR' : 'en-US',
      userAgent: 'node-test',
    },
    location: {
      href:
        lang === 'es'
          ? 'https://playmaker.best/es/'
          : lang === 'pt'
            ? 'https://playmaker.best/pt/'
            : 'https://playmaker.best/',
      pathname: lang === 'es' ? '/es/' : lang === 'pt' ? '/pt/' : '/',
      hostname: 'playmaker.best',
      origin: 'https://playmaker.best',
      search: '',
    },
    fetch: (url) => {
      metrics.fetchedUrls.push(String(url));
      if (fetchImpl) return fetchImpl(url);
      return Promise.resolve({ ok: true, json: async () => GAMES_JSON });
    },
    URL,
    URLSearchParams,
    Date,
    Math,
    JSON: trackedJSON,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => {
      metrics.setIntervalCalls++;
      return metrics.setIntervalCalls;
    },
    clearInterval: () => {
      metrics.clearIntervalCalls++;
    },
    matchMedia: () => ({ matches: false }),
    addEventListener() {},
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(I18N_CODE, ctx);
  vm.runInContext(UI_CODE, ctx);
  vm.runInContext(LOBBY_CODE, ctx);

  const OrigStorage = sandbox.FootyUI.FootyStorage;
  sandbox.FootyUI.FootyStorage = function TrackedFootyStorage(id) {
    metrics.storageInstantiations++;
    return new OrigStorage(id);
  };

  return {
    sandbox,
    grid,
    filterBar,
    strip,
    globalPlayed,
    globalWins,
    globalStreak,
    metrics,
    store,
  };
}

function getVisibleCards(grid) {
  return grid.children.filter((c) => c.getAttribute('data-game-id') && !c.hidden);
}

function getEmptyStateNode(grid) {
  return grid.children.find((c) => String(c.className || '').includes('fa-lobby-empty')) || null;
}

async function runTests() {
  console.log('▶ Running Lobby Inline Catalog, Background Refresh & Cache Regression Tests...\n');

  const liveCount = GAMES_JSON.filter((g) => g.status !== 'coming_soon').length;

  // 1. Default homepage boot renders all 12 live games synchronously with ZERO fetch calls
  {
    for (const lang of ['en', 'es']) {
      const neverResolvingFetch = () => new Promise(() => {});
      const env = createLobbySandbox({ lang, fetchImpl: neverResolvingFetch });
      const url = lang === 'es' ? '../games.json' : 'games.json';
      const res = env.sandbox.FootyLobby.loadGames({ lang, gamesJsonUrl: url });
      env.sandbox.FootyLobby.calculateGlobalStats(res && res.statsByGameId);
      const didRerender = await res.refreshPromise;

      assert.strictEqual(
        env.grid.children.length,
        liveCount,
        `[${lang}] Expected ${liveCount} cards rendered synchronously from build-synced FALLBACK_GAMES`
      );
      assert.strictEqual(
        env.grid._appendCalls,
        1,
        `[${lang}] Expected 1 batched DocumentFragment append`
      );
      assert.deepStrictEqual(
        env.metrics.fetchedUrls,
        [],
        `[${lang}] Default homepage boot must issue zero games.json fetch calls`
      );
      assert.strictEqual(
        didRerender,
        false,
        `[${lang}] Default homepage boot refreshPromise must resolve to false without fetching`
      );

      if (lang === 'es') {
        for (const card of env.grid.children) {
          assert.ok(
            /^games\/[a-z0-9_]+\.html$/.test(card.href),
            `Spanish inline card href must resolve to games/<id>.html, got: ${card.href}`
          );
          assert.ok(
            !card.href.startsWith('es/'),
            `Spanish href must not have duplicated es/ prefix: ${card.href}`
          );
        }
      }
    }
    console.log(
      '✓ 1. EN and ES lobbies render all live cards synchronously with zero default games.json fetches and clean ES links'
    );
  }

  // 2. Opt-in revalidateCatalog: true fetches canonical URL (no ?t=) with zero re-render flicker when payload matches
  {
    for (const lang of ['en', 'es']) {
      const url = lang === 'es' ? '../games.json' : 'games.json';
      const env = createLobbySandbox({ lang });
      const res = env.sandbox.FootyLobby.loadGames({
        lang,
        gamesJsonUrl: url,
        revalidateCatalog: true,
      });
      const didRerender = await res.refreshPromise;

      assert.deepStrictEqual(
        env.metrics.fetchedUrls,
        [url],
        `[${lang}] Opt-in revalidateCatalog must fetch canonical URL without ?t=`
      );
      assert.ok(
        !env.metrics.fetchedUrls[0].includes('?t='),
        'Fetch URL must not contain ?t= cache buster'
      );
      assert.strictEqual(
        didRerender,
        false,
        `[${lang}] Matching games.json must not trigger a re-render`
      );
      assert.strictEqual(
        env.grid._appendCalls,
        1,
        `[${lang}] #games-grid must remain at 1 append (no flicker)`
      );
    }
    console.log(
      '✓ 2. Opt-in revalidateCatalog fetches canonical games.json (no ?t=) with zero re-render flicker when catalog matches'
    );
  }

  // 3. Opt-in revalidateCatalog: true with changed background games.json payload updates #games-grid
  {
    const modified = GAMES_JSON.map((g, idx) =>
      idx === 0 ? Object.assign({}, g, { description: 'Updated live description from server!' }) : g
    );
    const env = createLobbySandbox({
      lang: 'en',
      fetchImpl: async () => ({ ok: true, json: async () => modified }),
    });
    const res = env.sandbox.FootyLobby.loadGames({
      lang: 'en',
      gamesJsonUrl: 'games.json',
      revalidateCatalog: true,
    });
    assert.strictEqual(env.grid._appendCalls, 1);
    const didRerender = await res.refreshPromise;
    assert.strictEqual(didRerender, true, 'Changed games.json payload must trigger re-render');
    assert.strictEqual(
      env.grid._appendCalls,
      2,
      'Changed payload should perform a second batched append'
    );
    assert.ok(
      env.grid.children.some((c) => c.innerHTML.includes('Updated live description from server!')),
      'Updated description must appear in rendered cards'
    );
    console.log(
      '✓ 3. Opt-in revalidateCatalog with changed games.json payload cleanly re-renders #games-grid'
    );
  }

  // 4. Offline / rejected opt-in fetch preserves synchronously rendered inline cards
  {
    const env = createLobbySandbox({
      lang: 'en',
      fetchImpl: async () => {
        throw new Error('Network offline');
      },
    });
    const res = env.sandbox.FootyLobby.loadGames({
      lang: 'en',
      gamesJsonUrl: 'games.json',
      revalidateCatalog: true,
    });
    const didRerender = await res.refreshPromise;
    assert.strictEqual(didRerender, false);
    assert.strictEqual(env.grid.children.length, liveCount);
    assert.strictEqual(env.grid._appendCalls, 1);
    console.log(
      '✓ 4. Offline/rejected opt-in fetch preserves inline rendered cards with zero flicker'
    );
  }

  // 5. Storage read counts, instantiation counts, and batched DOM append across all 3 user states
  {
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

    for (const state of ['completed_today', 'unplayed_with_history', 'in_progress_today']) {
      const initialStore = {};
      for (const g of GAMES_JSON) {
        if (state === 'completed_today') {
          initialStore[`footy_v2_${g.id}`] = JSON.stringify({
            played: 5,
            won: 4,
            streak: 2,
            bestStreak: 3,
            lastPlayedDate: today,
            lastPuzzleNum: 10,
            history: { 10: { won: true, outcome: 'win', score: 5, maxScore: 5, date: today } },
          });
        } else if (state === 'unplayed_with_history') {
          initialStore[`footy_v2_${g.id}`] = JSON.stringify({
            played: 4,
            won: 3,
            streak: 1,
            bestStreak: 3,
            lastPlayedDate: yesterday,
            lastPuzzleNum: 9,
            history: { 9: { won: true, outcome: 'win', score: 5, maxScore: 5, date: yesterday } },
          });
        } else {
          initialStore[`footy_v2_${g.id}`] = JSON.stringify({
            played: 4,
            won: 3,
            streak: 1,
            bestStreak: 3,
            lastPlayedDate: yesterday,
            lastPuzzleNum: 9,
            history: { 9: { won: true, outcome: 'win', score: 5, maxScore: 5, date: yesterday } },
          });
          initialStore[`footy_v2_${g.id}_inprogress`] = JSON.stringify({
            puzzleNum: 10,
            date: today,
            state: { lives: 3 },
          });
        }
      }

      const env = createLobbySandbox({ lang: 'en', initialStore });
      const res = env.sandbox.FootyLobby.loadGames({ lang: 'en', gamesJsonUrl: 'games.json' });
      env.sandbox.FootyLobby.calculateGlobalStats(res && res.statsByGameId);
      await res.refreshPromise;

      // unplayed_with_history and in_progress_today seed yesterday's play (1-day streak),
      // so the Day-2 habit nudge banner now renders (+3 reads: dismiss check + banner_view telemetry).
      const maxGetItems = state === 'completed_today' ? liveCount + 2 : liveCount * 2 + 5;
      const maxParses = state === 'in_progress_today' ? liveCount * 2 : liveCount;

      assert.strictEqual(
        env.metrics.storageInstantiations,
        liveCount,
        `[${state}] Expected ${liveCount} FootyStorage instantiations, got ${env.metrics.storageInstantiations}`
      );
      assert.ok(
        env.metrics.getItemCalls <= maxGetItems,
        `[${state}] Expected <= ${maxGetItems} localStorage.getItem calls, got ${env.metrics.getItemCalls}`
      );
      assert.ok(
        env.metrics.jsonParseCalls <= maxParses,
        `[${state}] Expected <= ${maxParses} JSON.parse calls (1 per key), got ${env.metrics.jsonParseCalls}`
      );
      assert.strictEqual(
        env.grid._appendCalls,
        1,
        `[${state}] Expected 1 batched grid.appendChild call`
      );
    }
    console.log(
      '✓ 5. Storage instantiations, localStorage.getItem, JSON.parse, and batched append bounds verified across all 3 states'
    );
  }

  // 6. Safe fallback when document.createDocumentFragment is absent in test mocks
  {
    const env = createLobbySandbox({ lang: 'en', withDocumentFragment: false });
    const res = env.sandbox.FootyLobby.loadGames({ lang: 'en', gamesJsonUrl: 'games.json' });
    await res.refreshPromise;
    assert.strictEqual(env.grid.children.length, liveCount);
    assert.strictEqual(env.grid._appendCalls, liveCount);
    console.log('✓ 6. Safe fallback works when document.createDocumentFragment is absent');
  }

  // 7. FootyStorage in-memory cache hit & invalidation on save, resetPuzzle, saveInProgress, clearInProgress
  {
    const today = new Date().toISOString().slice(0, 10);
    const env = createLobbySandbox({
      lang: 'en',
      initialStore: {
        footy_v2_cache_test: JSON.stringify({
          played: 2,
          won: 2,
          streak: 2,
          bestStreak: 2,
          lastPlayedDate: today,
          lastPuzzleNum: 10,
          history: { 10: { won: true, outcome: 'win', score: 5, maxScore: 5, date: today } },
        }),
      },
    });
    const storage = new env.sandbox.FootyUI.FootyStorage('cache_test');
    env.metrics.jsonParseCalls = 0;

    storage.getTodayStatus();
    storage.getStats();
    storage.getStreak();
    storage.getBestStreak();
    storage.hasPlayedToday();
    assert.strictEqual(
      env.metrics.jsonParseCalls,
      1,
      `Repeated FootyStorage reads for unchanged key must run JSON.parse once, got ${env.metrics.jsonParseCalls}`
    );

    // Invalidation via resetPuzzle -> saveInProgress -> clearInProgress -> recordResult
    storage.resetPuzzle(10, false);
    assert.strictEqual(storage.getTodayStatus().status, 'unplayed');

    storage.saveInProgress(10, { lives: 4 }, false);
    assert.strictEqual(storage.getTodayStatus().status, 'in_progress');

    storage.clearInProgress(10, false);
    assert.strictEqual(storage.getTodayStatus().status, 'unplayed');

    storage.recordResult(10, true, 5, 5, false, 'win');
    assert.strictEqual(storage.getTodayStatus().status, 'won');
    console.log(
      '✓ 7. FootyStorage in-memory cache avoids duplicate JSON.parse and invalidates cleanly on all mutations'
    );
  }

  // 8. sw.js does NOT precache ./games.json, while still serving Network-First keyed by canonical pathname with offline fallback
  {
    assert.strictEqual(
      SW_CODE.includes("'./games.json'"),
      false,
      'sw.js PRECACHE_ASSETS and CRITICAL_PRECACHE_ASSETS must not include ./games.json'
    );

    // Simulate sw.js fetch handler in a VM
    const cacheStore = new Map();
    cacheStore.set('https://playmaker.best/games.json', {
      status: 200,
      _body: 'cached-catalog',
      clone() {
        return Object.assign({}, this);
      },
    });
    const listeners = {};
    let fetchCount = 0;
    let isOnline = true;
    let waitUntilPromise = null;

    const swSandbox = {
      self: {
        location: { origin: 'https://playmaker.best' },
        skipWaiting: () => Promise.resolve(),
        clients: { claim: () => Promise.resolve() },
        addEventListener(type, fn) {
          listeners[type] = fn;
        },
      },
      caches: {
        open: async () => ({
          match: async (key) =>
            cacheStore.get(typeof key === 'string' ? key : key.url) || undefined,
          put: async (key, val) => {
            cacheStore.set(typeof key === 'string' ? key : key.url, val);
          },
          addAll: async () => {},
        }),
        match: async (key) => cacheStore.get(typeof key === 'string' ? key : key.url) || undefined,
        keys: async () => [],
        delete: async () => true,
      },
      fetch: async () => {
        fetchCount++;
        if (!isOnline) throw new Error('offline');
        return {
          status: 200,
          _body: 'fresh-catalog',
          clone() {
            return Object.assign({}, this);
          },
        };
      },
      Response: function MockResponse(body, init) {
        this.body = body;
        this.status = (init && init.status) || 200;
      },
      URL,
      console,
    };
    vm.runInNewContext(SW_CODE, swSandbox);

    let respondedWith = null;
    listeners.fetch({
      request: {
        method: 'GET',
        url: 'https://playmaker.best/games.json?t=12345',
        mode: 'cors',
        destination: '',
      },
      respondWith(p) {
        respondedWith = p;
      },
      waitUntil(p) {
        waitUntilPromise = p;
      },
    });

    const firstResp = await respondedWith;
    assert.strictEqual(
      firstResp._body,
      'fresh-catalog',
      'Network-First must return fresh games.json immediately when online'
    );
    if (waitUntilPromise) await waitUntilPromise;
    assert.strictEqual(fetchCount, 1, 'Network-First must fetch games.json from network');
    assert.strictEqual(
      cacheStore.get('https://playmaker.best/games.json')._body,
      'fresh-catalog',
      'Network-First must update canonical cache key with fresh response'
    );

    // Offline fallback returns cached canonical games.json
    isOnline = false;
    respondedWith = null;
    listeners.fetch({
      request: {
        method: 'GET',
        url: 'https://playmaker.best/games.json?t=99999',
        mode: 'cors',
        destination: '',
      },
      respondWith(p) {
        respondedWith = p;
      },
      waitUntil() {},
    });
    const offlineResp = await respondedWith;
    assert.strictEqual(
      offlineResp._body,
      'fresh-catalog',
      'Network-First must fall back to cached canonical games.json when offline'
    );
    console.log(
      '✓ 8. sw.js omits ./games.json from precache while serving Network-First keyed by canonical pathname with offline fallback'
    );
  }

  // 9. firebase.json Cache-Control rule for /games.json
  {
    const headers = FIREBASE_JSON.hosting.headers || [];
    const rule = headers.find((h) => h.source === '/games.json');
    assert.ok(rule, 'firebase.json must define a header rule for /games.json');
    const cc = (rule.headers || []).find((h) => h.key === 'Cache-Control');
    assert.ok(
      cc && cc.value.includes('max-age=') && cc.value.includes('stale-while-revalidate='),
      `firebase.json /games.json Cache-Control must include max-age and stale-while-revalidate, got: ${cc && cc.value}`
    );
    console.log('✓ 9. firebase.json sets Cache-Control header for /games.json');
  }

  // 10. FALLBACK_GAMES parity with games.json (category, initialLives, livesLabel)
  {
    const env = createLobbySandbox({ lang: 'en' });
    const fallbackById = new Map(env.sandbox.FootyLobby.FALLBACK_GAMES.map((g) => [g.id, g]));
    const validCategories = new Set(['transfers', 'connections', 'records', 'logic']);

    for (const g of GAMES_JSON.filter((item) => item.status !== 'coming_soon')) {
      assert.ok(
        validCategories.has(g.category),
        `games.json entry ${g.id} must have a valid category, got: ${g.category}`
      );
      const fb = fallbackById.get(g.id);
      assert.ok(fb, `FALLBACK_GAMES missing live game ${g.id}`);
      assert.strictEqual(
        fb.category,
        g.category,
        `FALLBACK_GAMES.${g.id}.category must match games.json`
      );
      assert.strictEqual(
        fb.initialLives,
        g.initialLives,
        `FALLBACK_GAMES.${g.id}.initialLives must match games.json`
      );
      if (g.livesLabel) {
        assert.strictEqual(
          fb.livesLabel,
          g.livesLabel,
          `FALLBACK_GAMES.${g.id}.livesLabel must match games.json`
        );
      }
      if (g.livesLabel_es) {
        assert.strictEqual(
          fb.livesLabel_es,
          g.livesLabel_es,
          `FALLBACK_GAMES.${g.id}.livesLabel_es must match games.json`
        );
      }
    }
    console.log(
      '✓ 10. FALLBACK_GAMES mirrors category, initialLives, and livesLabel from games.json'
    );
  }

  // 11. Category filtering, persistent DOM nodes & bilingual aria-pressed labels (EN & ES)
  {
    for (const lang of ['en', 'es']) {
      const env = createLobbySandbox({ lang, withFilterBar: true });
      const res = env.sandbox.FootyLobby.loadGames({
        lang,
        gamesJsonUrl: lang === 'es' ? '../games.json' : 'games.json',
      });
      await res.refreshPromise;

      const nodes = env.filterBar._faFilterNodes;
      assert.ok(nodes, `[${lang}] Filter bar must cache mounted node references`);
      const initialPills = nodes.pillsEl;
      const initialAllChip = nodes.chipsByCat.all;
      const initialConnChip = nodes.chipsByCat.connections;
      const initialToggleBtn = nodes.toggleBtn;
      const initialCountEl = nodes.countEl;

      const expectedAll =
        lang === 'es'
          ? `Mostrando ${liveCount} de ${liveCount}`
          : `Showing ${liveCount} of ${liveCount}`;
      assert.strictEqual(
        initialCountEl.getAttribute('aria-live'),
        'polite',
        `[${lang}] Filter count must declare aria-live="polite"`
      );
      assert.strictEqual(
        initialCountEl.textContent,
        expectedAll,
        `[${lang}] Initial filter count must equal "${expectedAll}"`
      );
      assert.strictEqual(
        initialAllChip.getAttribute('aria-pressed'),
        'true',
        `[${lang}] "All" chip must start with aria-pressed="true"`
      );
      assert.ok(
        initialAllChip.classList.contains('is-active') &&
          initialAllChip.className.includes('is-active'),
        `[${lang}] "All" chip must start with .is-active`
      );

      // Click Connections chip (cards stay mounted; visibility toggles in place)
      const initialCards = env.grid.children.filter((c) => c.getAttribute('data-game-id'));
      const initialAppends = env.grid._appendCalls;
      env.filterBar.dispatchClick(initialConnChip);

      const expectedConnIds = GAMES_JSON.filter((g) => g.category === 'connections').map(
        (g) => g.id
      );
      const visibleCards = getVisibleCards(env.grid);
      const shownIds = visibleCards.map((c) => c.getAttribute('data-game-id'));
      assert.strictEqual(
        env.grid._appendCalls,
        initialAppends,
        `[${lang}] Filter click must not recreate/re-append cards in #games-grid`
      );
      assert.strictEqual(
        env.grid.children.filter((c) => c.getAttribute('data-game-id')).length,
        initialCards.length,
        `[${lang}] All game cards must remain mounted in #games-grid`
      );
      assert.strictEqual(
        shownIds.length,
        expectedConnIds.length,
        `[${lang}] Connections filter should show ${expectedConnIds.length} cards, got ${shownIds.length}`
      );
      assert.deepStrictEqual(
        [...shownIds].sort(),
        [...expectedConnIds].sort(),
        `[${lang}] Connections filter must render exact connection games`
      );
      const expectedConnCount =
        lang === 'es'
          ? `Mostrando ${expectedConnIds.length} de ${liveCount}`
          : `Showing ${expectedConnIds.length} of ${liveCount}`;
      assert.strictEqual(
        env.filterBar._faFilterNodes.pillsEl,
        initialPills,
        `[${lang}] .fa-filter-pills node must stay mounted across filter clicks`
      );
      assert.strictEqual(
        env.filterBar._faFilterNodes.chipsByCat.connections,
        initialConnChip,
        `[${lang}] Active chip node must stay mounted across filter clicks`
      );
      assert.strictEqual(
        env.filterBar._faFilterNodes.toggleBtn,
        initialToggleBtn,
        `[${lang}] Unplayed toggle node must stay mounted across filter clicks`
      );
      assert.strictEqual(
        env.filterBar._faFilterNodes.countEl,
        initialCountEl,
        `[${lang}] .fa-filter-count live region node must stay mounted across filter clicks`
      );
      assert.strictEqual(
        initialCountEl.textContent,
        expectedConnCount,
        `[${lang}] Filtered count must equal "${expectedConnCount}"`
      );
      assert.strictEqual(
        initialConnChip.getAttribute('aria-pressed'),
        'true',
        `[${lang}] Active category chip must have aria-pressed="true"`
      );
      assert.ok(
        initialConnChip.classList.contains('is-active') &&
          initialConnChip.className.includes('is-active'),
        `[${lang}] Active category chip must have .is-active`
      );
      assert.strictEqual(
        initialAllChip.getAttribute('aria-pressed'),
        'false',
        `[${lang}] Inactive "All" chip must have aria-pressed="false"`
      );
      assert.ok(
        !initialAllChip.classList.contains('is-active') &&
          !initialAllChip.className.includes('is-active'),
        `[${lang}] Inactive "All" chip must remove .is-active`
      );
    }

    // Background games.json refresh (opt-in) must also reuse mounted filter bar nodes
    const updatedCatalog = GAMES_JSON.map((g, idx) =>
      idx === 0 ? Object.assign({}, g, { description: `${g.description} (Updated)` }) : g
    );
    const bgEnv = createLobbySandbox({
      lang: 'en',
      withFilterBar: true,
      fetchImpl: async () => ({ ok: true, json: async () => updatedCatalog }),
    });
    const bgRes = bgEnv.sandbox.FootyLobby.loadGames({
      lang: 'en',
      gamesJsonUrl: 'games.json',
      revalidateCatalog: true,
    });
    const bgInitialCountEl = bgEnv.filterBar._faFilterNodes.countEl;
    const bgInitialAllChip = bgEnv.filterBar._faFilterNodes.chipsByCat.all;
    const refreshed = await bgRes.refreshPromise;
    assert.strictEqual(refreshed, true, 'Background refresh with changed catalog should re-render');
    assert.strictEqual(
      bgEnv.filterBar._faFilterNodes.countEl,
      bgInitialCountEl,
      'Background refresh must keep .fa-filter-count mounted'
    );
    assert.strictEqual(
      bgEnv.filterBar._faFilterNodes.chipsByCat.all,
      bgInitialAllChip,
      'Background refresh must keep filter chips mounted'
    );

    console.log(
      '✓ 11. Category filtering & background refresh preserve DOM nodes and update counts, .is-active, and aria-pressed in EN & ES'
    );
  }

  // 12. Unplayed-only toggle filters completed games while keeping unplayed & in_progress
  {
    const today = new Date().toISOString().slice(0, 10);
    const initialStore = {
      footy_v2_top_transfers: JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: today,
        lastPuzzleNum: 10,
        history: { 10: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today } },
      }),
      footy_v2_club_connect_inprogress: JSON.stringify({
        puzzleNum: 10,
        date: today,
        state: { lives: 2 },
      }),
    };
    const env = createLobbySandbox({ lang: 'en', withFilterBar: true, initialStore });
    const res = env.sandbox.FootyLobby.loadGames({ lang: 'en', gamesJsonUrl: 'games.json' });
    await res.refreshPromise;

    const initialToggleBtn = env.filterBar._faFilterNodes.toggleBtn;
    const initialCountEl = env.filterBar._faFilterNodes.countEl;
    const initialAppends = env.grid._appendCalls;

    env.filterBar.dispatchClick(initialToggleBtn);

    const shownIds = getVisibleCards(env.grid).map((c) => c.getAttribute('data-game-id'));
    assert.strictEqual(
      env.grid._appendCalls,
      initialAppends,
      'Unplayed-only toggle must not recreate cards in #games-grid'
    );
    assert.strictEqual(
      shownIds.length,
      liveCount - 1,
      'Completed game must be hidden by Unplayed only'
    );
    assert.ok(!shownIds.includes('top_transfers'), 'Won game must be hidden');
    assert.ok(shownIds.includes('club_connect'), 'In-progress game must remain visible');
    assert.strictEqual(
      env.filterBar._faFilterNodes.toggleBtn,
      initialToggleBtn,
      'Unplayed toggle node must stay mounted when toggled'
    );
    assert.strictEqual(
      env.filterBar._faFilterNodes.countEl,
      initialCountEl,
      '.fa-filter-count live region node must stay mounted when toggled'
    );
    assert.strictEqual(
      initialToggleBtn.getAttribute('aria-pressed'),
      'true',
      'Unplayed toggle must set aria-pressed="true"'
    );
    assert.ok(
      initialToggleBtn.classList.contains('is-active') &&
        initialToggleBtn.className.includes('is-active'),
      'Unplayed toggle must set .is-active'
    );
    assert.strictEqual(
      initialCountEl.textContent,
      `Showing ${liveCount - 1} of ${liveCount}`,
      'Live region count must update in place on unplayed toggle'
    );
    console.log(
      '✓ 12. Unplayed-only toggle hides completed games, preserves DOM nodes, and updates live count'
    );
  }

  // 13. Combined empty state & one-click reset button with focus restoration
  {
    const today = new Date().toISOString().slice(0, 10);
    const connGames = GAMES_JSON.filter((g) => g.category === 'connections');
    const initialStore = {};
    for (const g of connGames) {
      initialStore[`footy_v2_${g.id}`] = JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: today,
        lastPuzzleNum: 10,
        history: { 10: { won: true, outcome: 'win', score: 5, maxScore: 5, date: today } },
      });
    }

    const env = createLobbySandbox({ lang: 'es', withFilterBar: true, initialStore });
    const res = env.sandbox.FootyLobby.loadGames({ lang: 'es', gamesJsonUrl: '../games.json' });
    await res.refreshPromise;

    const allChip = env.filterBar._faFilterNodes.chipsByCat.all;
    const connChip = env.filterBar._faFilterNodes.chipsByCat.connections;
    const toggleBtn = env.filterBar._faFilterNodes.toggleBtn;
    const countEl = env.filterBar._faFilterNodes.countEl;
    const emptyEl = getEmptyStateNode(env.grid);
    assert.ok(emptyEl && emptyEl.hidden === true, 'Persistent empty-state node must start hidden');

    // Filter to connections + unplayed only -> 0 matches
    env.filterBar.dispatchClick(connChip);
    env.filterBar.dispatchClick(toggleBtn);

    assert.strictEqual(
      getVisibleCards(env.grid).length,
      0,
      'Empty state should hide all game cards'
    );
    assert.strictEqual(
      emptyEl.hidden,
      false,
      'Persistent empty-state element must become visible when 0 games match'
    );
    assert.ok(
      emptyEl.innerHTML.includes('Restablecer filtros'),
      'Spanish empty state must include localized reset button copy'
    );
    assert.strictEqual(
      countEl.textContent,
      `Mostrando 0 de ${liveCount}`,
      'Empty state count must read Mostrando 0 de 12'
    );

    // Click reset button with stubbed focus() -> restores all cards and focuses All chip
    let allChipFocusCalls = 0;
    allChip.focus = () => {
      allChipFocusCalls++;
    };
    const resetBtn = makeEl('button');
    resetBtn.setAttribute('data-filter-reset', 'true');
    env.grid.dispatchClick(resetBtn);

    assert.strictEqual(
      getVisibleCards(env.grid).length,
      liveCount,
      'Reset must restore all live cards'
    );
    assert.strictEqual(emptyEl.hidden, true, 'Reset must hide the empty-state node');
    assert.strictEqual(res.filterState.category, 'all');
    assert.strictEqual(res.filterState.unplayedOnly, false);
    assert.strictEqual(allChipFocusCalls, 1, 'Reset must restore focus to the "All" chip');
    assert.strictEqual(
      env.filterBar._faFilterNodes.chipsByCat.all,
      allChip,
      '"All" chip must remain the same mounted node after reset'
    );
    assert.strictEqual(
      env.filterBar._faFilterNodes.countEl,
      countEl,
      '.fa-filter-count must remain the same mounted node after reset'
    );
    assert.strictEqual(
      allChip.getAttribute('aria-pressed'),
      'true',
      '"All" chip must have aria-pressed="true" after reset'
    );
    assert.strictEqual(
      toggleBtn.getAttribute('aria-pressed'),
      'false',
      'Unplayed toggle must have aria-pressed="false" after reset'
    );
    assert.strictEqual(
      countEl.textContent,
      `Mostrando ${liveCount} de ${liveCount}`,
      'Live region count must restore to full total after reset'
    );

    // Reset must not throw when minimal DOM stub lacks .focus()
    delete allChip.focus;
    env.grid.dispatchClick(resetBtn);
    assert.strictEqual(getVisibleCards(env.grid).length, liveCount);

    console.log(
      '✓ 13. Combined empty state renders localized reset button, restores full grid, preserves nodes, and focuses All chip'
    );
  }

  // 14. Bilingual card format cues and unknown category fallback under All
  {
    const enEnv = createLobbySandbox({ lang: 'en', withFilterBar: true });
    const enRes = enEnv.sandbox.FootyLobby.loadGames({ lang: 'en', gamesJsonUrl: 'games.json' });
    await enRes.refreshPromise;

    const teammatesCardEn = enEnv.grid.children.find(
      (c) => c.getAttribute('data-game-id') === 'teammates'
    );
    const playedWithCardEn = enEnv.grid.children.find(
      (c) => c.getAttribute('data-game-id') === 'played_with'
    );
    assert.ok(
      teammatesCardEn.innerHTML.includes('Connections · 10 rounds'),
      `EN teammates card must show "Connections · 10 rounds", got: ${teammatesCardEn.innerHTML}`
    );
    assert.ok(
      playedWithCardEn.innerHTML.includes('Connections · 5 lives'),
      `EN played_with card must show "Connections · 5 lives"`
    );

    const esEnv = createLobbySandbox({ lang: 'es', withFilterBar: true });
    const esRes = esEnv.sandbox.FootyLobby.loadGames({
      lang: 'es',
      gamesJsonUrl: '../games.json',
    });
    await esRes.refreshPromise;

    const teammatesCardEs = esEnv.grid.children.find(
      (c) => c.getAttribute('data-game-id') === 'teammates'
    );
    const playedWithCardEs = esEnv.grid.children.find(
      (c) => c.getAttribute('data-game-id') === 'played_with'
    );
    assert.ok(
      teammatesCardEs.innerHTML.includes('Conexiones · 10 rondas'),
      `ES teammates card must show "Conexiones · 10 rondas"`
    );
    assert.ok(
      playedWithCardEs.innerHTML.includes('Conexiones · 5 vidas'),
      `ES played_with card must show "Conexiones · 5 vidas"`
    );

    // Unknown category from games.json still appears under All
    const withUnknown = GAMES_JSON.map((g, i) =>
      i === 0 ? Object.assign({}, g, { category: 'mystery_bucket' }) : g
    );
    const unkEnv = createLobbySandbox({
      lang: 'en',
      withFilterBar: true,
      fetchImpl: async () => ({ ok: true, json: async () => withUnknown }),
    });
    const unkRes = unkEnv.sandbox.FootyLobby.loadGames({
      lang: 'en',
      gamesJsonUrl: 'games.json',
      revalidateCatalog: true,
    });
    unkEnv.grid.children = [];
    await unkRes.refreshPromise;
    assert.strictEqual(
      getVisibleCards(unkEnv.grid).length,
      liveCount,
      'Unknown category game must still appear under All'
    );
    const unkCard = unkEnv.grid.children.find(
      (c) => c.getAttribute('data-game-id') === withUnknown[0].id
    );
    assert.ok(
      unkCard &&
        unkCard.innerHTML.includes('5 lives') &&
        !unkCard.innerHTML.includes('mystery_bucket'),
      'Unknown category must not leak raw key into card format cue'
    );
    console.log('✓ 14. Bilingual card format cues and unknown-category fallback verified');
  }

  // 15. data-sort-rank (1-based) on rendered cards and lobby_game_click sort_rank + filter context
  {
    const env = createLobbySandbox({ lang: 'en', withFilterBar: true });
    const trackedEvents = [];
    env.sandbox.FootyUI.trackEvent = (name, params) => {
      trackedEvents.push({ name, params });
    };
    const res = env.sandbox.FootyLobby.loadGames({ lang: 'en', gamesJsonUrl: 'games.json' });
    await res.refreshPromise;

    const initialVisible = getVisibleCards(env.grid);
    assert.strictEqual(initialVisible.length, liveCount);
    initialVisible.forEach((card, idx) => {
      assert.strictEqual(
        card.getAttribute('data-sort-rank'),
        String(idx + 1),
        `Card #${idx + 1} must have 1-based data-sort-rank`
      );
    });

    // Filter to connections, then click the 2nd visible card
    const connBtn = makeEl('button');
    connBtn.setAttribute('data-category', 'connections');
    env.filterBar.dispatchClick(connBtn);

    const connVisible = getVisibleCards(env.grid);
    assert.ok(connVisible.length >= 2, 'Connections filter must show at least 2 cards');
    assert.strictEqual(connVisible[0].getAttribute('data-sort-rank'), '1');
    assert.strictEqual(connVisible[1].getAttribute('data-sort-rank'), '2');

    const secondCard = connVisible[1];
    env.grid.dispatchClick(secondCard);

    const clickEv = trackedEvents.find((e) => e.name === 'lobby_game_click');
    assert.ok(clickEv, 'Clicking a lobby card must emit lobby_game_click');
    assert.strictEqual(clickEv.params.to_game, secondCard.getAttribute('data-game-id'));
    assert.strictEqual(clickEv.params.card_status, 'unplayed');
    assert.strictEqual(clickEv.params.sort_rank, 2);
    assert.strictEqual(clickEv.params.locale, 'en');
    assert.ok(
      clickEv.params.extraDetails.includes('category: connections') &&
        clickEv.params.extraDetails.includes('unplayed_only: false'),
      `lobby_game_click extraDetails must include active filter context, got: ${clickEv.params.extraDetails}`
    );
    console.log(
      '✓ 15. Playable cards set 1-based data-sort-rank and lobby_game_click emits sort_rank + active filter context'
    );
  }

  // 16. lobby_filter_change emitted on category click, unplayed toggle, and empty-state reset
  {
    const today = new Date().toISOString().slice(0, 10);
    const connGames = GAMES_JSON.filter((g) => g.category === 'connections');
    const initialStore = {};
    for (const g of connGames) {
      initialStore[`footy_v2_${g.id}`] = JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: today,
        lastPuzzleNum: 10,
        history: { 10: { won: true, outcome: 'win', score: 5, maxScore: 5, date: today } },
      });
    }

    const env = createLobbySandbox({ lang: 'es', withFilterBar: true, initialStore });
    const trackedEvents = [];
    env.sandbox.FootyUI.trackEvent = (name, params) => {
      trackedEvents.push({ name, params });
    };
    const res = env.sandbox.FootyLobby.loadGames({ lang: 'es', gamesJsonUrl: '../games.json' });
    await res.refreshPromise;

    // 16a. Category chip click
    const connBtn = makeEl('button');
    connBtn.setAttribute('data-category', 'connections');
    env.filterBar.dispatchClick(connBtn);

    // Clicking the already-active category should NOT emit a duplicate event
    env.filterBar.dispatchClick(connBtn);

    // 16b. Unplayed-only toggle -> 0 matches
    const toggleBtn = makeEl('button');
    toggleBtn.setAttribute('data-filter-unplayed', 'true');
    env.filterBar.dispatchClick(toggleBtn);

    // 16c. Empty-state reset button -> restores all cards
    const resetBtn = makeEl('button');
    resetBtn.setAttribute('data-filter-reset', 'true');
    env.grid.dispatchClick(resetBtn);

    const filterEvents = trackedEvents.filter((e) => e.name === 'lobby_filter_change');
    assert.strictEqual(
      filterEvents.length,
      3,
      `Expected 3 lobby_filter_change events (category, unplayed_only, reset), got ${filterEvents.length}`
    );

    assert.strictEqual(filterEvents[0].params.setting, 'category');
    assert.strictEqual(filterEvents[0].params.value, 'connections');
    assert.strictEqual(filterEvents[0].params.locale, 'es');
    assert.strictEqual(filterEvents[0].params.daily_completed, connGames.length);
    assert.ok(
      filterEvents[0].params.extraDetails.includes(`shown: ${connGames.length}/${liveCount}`),
      `Category filter extraDetails must include shown count, got: ${filterEvents[0].params.extraDetails}`
    );

    assert.strictEqual(filterEvents[1].params.setting, 'unplayed_only');
    assert.strictEqual(filterEvents[1].params.value, 'true');
    assert.strictEqual(filterEvents[1].params.locale, 'es');
    assert.strictEqual(filterEvents[1].params.daily_completed, connGames.length);
    assert.ok(
      filterEvents[1].params.extraDetails.includes(`shown: 0/${liveCount}`),
      `Unplayed filter extraDetails must include shown: 0/${liveCount}, got: ${filterEvents[1].params.extraDetails}`
    );

    assert.strictEqual(filterEvents[2].params.setting, 'reset');
    assert.strictEqual(filterEvents[2].params.value, 'all');
    assert.strictEqual(filterEvents[2].params.locale, 'es');
    assert.strictEqual(filterEvents[2].params.daily_completed, connGames.length);
    assert.ok(
      filterEvents[2].params.extraDetails.includes(`shown: ${liveCount}/${liveCount}`),
      `Reset filter extraDetails must include shown: ${liveCount}/${liveCount}, got: ${filterEvents[2].params.extraDetails}`
    );
    console.log(
      '✓ 16. lobby_filter_change emits setting, value, locale, daily_completed, and shown counts on category, toggle, and reset'
    );
  }

  // 17. daily_scorecard_share emits share_surface, shareChannel, shareUrl, streak + arcade_streak, logs AbortError & clipboard_failed
  {
    const env = createLobbySandbox({ lang: 'en' });
    const trackedEvents = [];
    env.sandbox.FootyUI.trackEvent = (name, params) => {
      trackedEvents.push({ name, params });
    };
    const snapshot = { completed: 4, total: liveCount, games: [] };

    // 17a. Native web share success (mobile/touch device)
    env.sandbox.navigator.maxTouchPoints = 5;
    env.sandbox.navigator.share = async () => {};
    await env.sandbox.FootyLobby.shareDailyScorecard({
      snapshot,
      arcadeStreak: 5,
      lang: 'en',
      dateStr: '2026-12-21',
    });

    // 17b. Native web share AbortError cancellation
    env.sandbox.navigator.share = async () => {
      const err = new Error('Cancelled');
      err.name = 'AbortError';
      throw err;
    };
    const cancelRes = await env.sandbox.FootyLobby.shareDailyScorecard({
      snapshot,
      arcadeStreak: 5,
      lang: 'en',
      dateStr: '2026-12-21',
    });
    assert.strictEqual(cancelRes.method, 'cancelled');

    // 17c. Clipboard fallback
    delete env.sandbox.navigator.share;
    env.sandbox.navigator.clipboard = { writeText: async () => {} };
    await env.sandbox.FootyLobby.shareDailyScorecard({
      snapshot,
      arcadeStreak: 5,
      lang: 'es',
      dateStr: '2026-12-21',
    });

    // 17d. Clipboard failure (writeText rejects and execCommand fails)
    env.sandbox.navigator.clipboard = {
      writeText: () => Promise.reject(new Error('NotAllowedError')),
    };
    env.sandbox.document.execCommand = () => false;
    const failRes = await env.sandbox.FootyLobby.shareDailyScorecard({
      snapshot,
      arcadeStreak: 5,
      lang: 'en',
      dateStr: '2026-12-21',
    });
    assert.strictEqual(failRes.copied, false);

    const shareEvents = trackedEvents.filter((e) => e.name === 'daily_scorecard_share');
    assert.strictEqual(shareEvents.length, 4, 'Expected 4 daily_scorecard_share events');

    for (const ev of shareEvents) {
      assert.strictEqual(
        ev.params.arcade_streak,
        5,
        'daily_scorecard_share must emit arcade_streak alongside streak'
      );
      assert.strictEqual(ev.params.share_surface, 'lobby_daily_scorecard');
      assert.strictEqual(ev.params.daily_completed, 4);
      assert.strictEqual(ev.params.streak, 5);
    }

    assert.strictEqual(shareEvents[0].params.method, 'web_share');
    assert.strictEqual(shareEvents[0].params.shareChannel, 'web_share');
    assert.strictEqual(
      shareEvents[0].params.shareUrl,
      'https://playmaker.best/?utm_source=web_share&utm_medium=social_share&utm_campaign=daily_scorecard'
    );

    assert.strictEqual(shareEvents[1].params.method, 'native_share_cancelled');
    assert.strictEqual(shareEvents[1].params.shareChannel, 'web_share');
    assert.strictEqual(
      shareEvents[1].params.shareUrl,
      'https://playmaker.best/?utm_source=web_share&utm_medium=social_share&utm_campaign=daily_scorecard'
    );

    assert.strictEqual(shareEvents[2].params.method, 'clipboard');
    assert.strictEqual(shareEvents[2].params.shareChannel, 'clipboard');
    assert.strictEqual(shareEvents[2].params.locale, 'es');
    assert.strictEqual(
      shareEvents[2].params.shareUrl,
      'https://playmaker.best/es/?utm_source=clipboard&utm_medium=social_share&utm_campaign=daily_scorecard'
    );

    assert.strictEqual(shareEvents[3].params.method, 'clipboard_failed');
    assert.strictEqual(shareEvents[3].params.shareChannel, 'clipboard');
    assert.strictEqual(shareEvents[3].params.outcome_reason, 'clipboard_write_failed');
    assert.strictEqual(shareEvents[3].params.locale, 'en');
    assert.strictEqual(
      shareEvents[3].params.shareUrl,
      'https://playmaker.best/?utm_source=clipboard&utm_medium=social_share&utm_campaign=daily_scorecard'
    );
    console.log(
      '✓ 17. daily_scorecard_share includes share_surface, shareChannel, shareUrl, streak + arcade_streak, and tracks AbortError & clipboard_failed'
    );
  }

  // 18. calculateArcadeStreak and calculateGlobalStats ignore footy_v2_*_league_* keys without preloadedStats
  {
    const today = '2026-12-21';
    const yesterday = '2026-12-20';
    const twoDaysAgo = '2026-12-19';
    const initialStore = {
      // Daily record: only played today (1-day streak, 2 played, 1 win, bestStreak 1)
      footy_v2_top_transfers: JSON.stringify({
        played: 2,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: today,
        lastPuzzleNum: 10,
        history: {
          10: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today },
        },
      }),
      // League Mode records: must be ignored during fallback localStorage scan
      footy_v2_top_transfers_league_premier_league: JSON.stringify({
        played: 25,
        won: 20,
        streak: 12,
        bestStreak: 15,
        lastPlayedDate: today,
        lastPuzzleNum: 5,
        history: {
          3: { won: true, outcome: 'win', score: 10, maxScore: 10, date: twoDaysAgo },
          4: { won: true, outcome: 'win', score: 10, maxScore: 10, date: yesterday },
          5: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today },
        },
      }),
      footy_v2_linem_up_league_la_liga: JSON.stringify({
        played: 10,
        won: 9,
        streak: 4,
        bestStreak: 8,
        lastPlayedDate: yesterday,
        lastPuzzleNum: 2,
        history: {
          2: { won: true, outcome: 'win', score: 11, maxScore: 11, date: yesterday },
        },
      }),
      footy_v2_top_transfers_inprogress: JSON.stringify({
        puzzleNum: 11,
        date: today,
        state: { lives: 3 },
      }),
    };

    const env = createLobbySandbox({ lang: 'en', initialStore });
    const streak = env.sandbox.FootyLobby.calculateArcadeStreak(null, today);
    assert.strictEqual(
      streak,
      1,
      `calculateArcadeStreak() without preloadedStats must ignore _league_ keys (expected 1, got ${streak})`
    );

    env.sandbox.FootyLobby.calculateGlobalStats();
    assert.strictEqual(
      env.globalPlayed.textContent,
      2,
      `calculateGlobalStats() without preloadedStats must ignore _league_ played count (got ${env.globalPlayed.textContent})`
    );
    assert.strictEqual(
      env.globalWins.textContent,
      1,
      `calculateGlobalStats() without preloadedStats must ignore _league_ win count (got ${env.globalWins.textContent})`
    );
    assert.strictEqual(
      env.globalStreak.textContent,
      1,
      `calculateGlobalStats() without preloadedStats must ignore _league_ bestStreak (got ${env.globalStreak.textContent})`
    );
    console.log(
      '✓ 18. calculateArcadeStreak() and calculateGlobalStats() ignore footy_v2_*_league_* keys without preloadedStats'
    );
  }

  // 19. Regression: filter clicks trigger 0 localStorage reads, 0 interval churn, 0 card recreations, and async coalesced rAF overflow checks
  {
    const today = new Date().toISOString().slice(0, 10);
    const connGames = GAMES_JSON.filter((g) => g.category === 'connections');
    const initialStore = {};
    for (const g of connGames) {
      initialStore[`footy_v2_${g.id}`] = JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: today,
        lastPuzzleNum: 10,
        history: { 10: { won: true, outcome: 'win', score: 5, maxScore: 5, date: today } },
      });
    }

    const env = createLobbySandbox({ lang: 'en', withFilterBar: true, initialStore });
    // Stub trackEvent so we measure pure lobby filter storage reads (0)
    env.sandbox.FootyUI.trackEvent = () => {};

    // Instrument requestAnimationFrame and pills geometry getters to prove zero synchronous layout flush
    const rafQueue = [];
    env.sandbox.requestAnimationFrame = (cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    };

    const origCreateElement = env.sandbox.document.createElement;
    let syncGeometryReads = 0;
    let inRaf = false;
    let pillsRef = null;
    env.sandbox.document.createElement = (tag) => {
      const el = origCreateElement(tag);
      let _className = '';
      Object.defineProperty(el, 'className', {
        get() {
          return _className;
        },
        set(val) {
          _className = String(val);
          if (_className === 'fa-filter-pills' && !pillsRef) {
            pillsRef = el;
            for (const prop of ['scrollWidth', 'clientWidth', 'scrollLeft']) {
              Object.defineProperty(el, prop, {
                get() {
                  if (!inRaf) syncGeometryReads++;
                  if (prop === 'scrollWidth') return 520;
                  if (prop === 'clientWidth') return 360;
                  return 0;
                },
                configurable: true,
              });
            }
          }
        },
        configurable: true,
      });
      return el;
    };

    // Provide a mock reset timer element so startUtcCountdown exercises setInterval on mount
    const origGetEl = env.sandbox.document.getElementById;
    const timerEl = makeEl('span', 'fa-hub-reset-timer');
    env.sandbox.document.getElementById = (id) =>
      id === 'fa-hub-reset-timer' ? timerEl : origGetEl(id);

    const res = env.sandbox.FootyLobby.loadGames({ lang: 'en', gamesJsonUrl: 'games.json' });
    await res.refreshPromise;

    assert.strictEqual(
      syncGeometryReads,
      0,
      `syncFilterPillsOverflow must not synchronously read scroll geometry on mount, got ${syncGeometryReads} reads`
    );
    assert.strictEqual(
      rafQueue.length,
      1,
      `Expected 1 coalesced rAF callback queued on mount, got ${rafQueue.length}`
    );

    // Flush rAF and verify .has-overflow-right is applied
    inRaf = true;
    rafQueue.shift()();
    inRaf = false;
    assert.ok(
      env.filterBar._faFilterNodes.pillsWrap.classList.contains('has-overflow-right'),
      'Overflow cue class .has-overflow-right must be added when rAF runs'
    );

    // Snapshot baseline counters and DOM node references after initial mount
    const initialCards = env.grid.children.filter((c) => c.getAttribute('data-game-id'));
    const initialEmptyEl = getEmptyStateNode(env.grid);
    const initialStripHtml = env.strip.innerHTML;
    const baseGetItem = env.metrics.getItemCalls;
    const baseStorageInst = env.metrics.storageInstantiations;
    const baseSetInterval = env.metrics.setIntervalCalls;
    const baseClearInterval = env.metrics.clearIntervalCalls;
    const baseAppends = env.grid._appendCalls;

    const nodes = env.filterBar._faFilterNodes;
    env.filterBar.dispatchClick(nodes.chipsByCat.transfers);
    env.filterBar.dispatchClick(nodes.chipsByCat.connections);
    env.filterBar.dispatchClick(nodes.toggleBtn); // 0 matches -> empty state
    assert.strictEqual(getVisibleCards(env.grid).length, 0);
    assert.strictEqual(initialEmptyEl.hidden, false);

    const resetBtn = makeEl('button');
    resetBtn.setAttribute('data-filter-reset', 'true');
    env.grid.dispatchClick(resetBtn); // reset -> all 12 visible
    assert.strictEqual(getVisibleCards(env.grid).length, liveCount);
    assert.strictEqual(initialEmptyEl.hidden, true);

    assert.strictEqual(
      env.metrics.getItemCalls - baseGetItem,
      0,
      `Filter clicks must trigger 0 localStorage.getItem calls, got ${env.metrics.getItemCalls - baseGetItem}`
    );
    assert.strictEqual(
      env.metrics.storageInstantiations - baseStorageInst,
      0,
      'Filter clicks must trigger 0 FootyStorage instantiations'
    );
    assert.strictEqual(
      env.metrics.setIntervalCalls - baseSetInterval,
      0,
      'Filter clicks must trigger 0 setInterval calls'
    );
    assert.strictEqual(
      env.metrics.clearIntervalCalls - baseClearInterval,
      0,
      'Filter clicks must trigger 0 clearInterval calls'
    );
    assert.strictEqual(
      env.grid._appendCalls - baseAppends,
      0,
      'Filter clicks must trigger 0 grid.appendChild calls'
    );
    assert.strictEqual(
      env.strip.innerHTML,
      initialStripHtml,
      'Filter clicks must not rewrite #fa-daily-progress-strip'
    );
    const currentCards = env.grid.children.filter((c) => c.getAttribute('data-game-id'));
    assert.strictEqual(currentCards.length, initialCards.length);
    for (let i = 0; i < initialCards.length; i++) {
      assert.strictEqual(
        currentCards[i],
        initialCards[i],
        `Card #${i} DOM node must remain identical across filter clicks`
      );
    }
    assert.strictEqual(
      syncGeometryReads,
      0,
      'Filter clicks must trigger 0 synchronous scroll geometry reads'
    );
    console.log(
      '✓ 19. Filter clicks trigger 0 localStorage reads, 0 interval churn, 0 card recreations, and async coalesced rAF overflow checks'
    );
  }

  // 20. FALLBACK_GAMES in games/footy-lobby.js matches games.json runtime metadata (no drift)
  {
    const env = createLobbySandbox({ lang: 'en' });
    const fallbackGames = JSON.parse(JSON.stringify(env.sandbox.FootyLobby.FALLBACK_GAMES));
    assert.strictEqual(
      fallbackGames.length,
      GAMES_JSON.length,
      `FALLBACK_GAMES length (${fallbackGames.length}) must match games.json (${GAMES_JSON.length})`
    );
    const runtimeFields = [
      'id',
      'category',
      'name',
      'name_es',
      'name_pt',
      'description',
      'description_es',
      'description_pt',
      'link',
      'link_es',
      'link_pt',
      'icon',
      'accentHex',
      'initialLives',
      'launchDate',
      'cycleDays',
    ];
    for (let i = 0; i < GAMES_JSON.length; i++) {
      const src = GAMES_JSON[i];
      const fb = fallbackGames[i];
      for (const field of runtimeFields) {
        assert.strictEqual(
          fb[field],
          src[field],
          `FALLBACK_GAMES[${i}] (${src.id}).${field} drifted from games.json`
        );
      }
      assert.strictEqual(
        Boolean(fb.supportsPassAndPlay),
        Boolean(src.supportsPassAndPlay),
        `FALLBACK_GAMES[${i}] (${src.id}).supportsPassAndPlay drifted from games.json`
      );
      if (src.livesLabel) {
        assert.strictEqual(fb.livesLabel, src.livesLabel);
      }
      if (src.livesLabel_es) {
        assert.strictEqual(fb.livesLabel_es, src.livesLabel_es);
      }
      if (src.livesLabel_pt) {
        assert.strictEqual(fb.livesLabel_pt, src.livesLabel_pt);
      }
    }
    console.log('✓ 20. FALLBACK_GAMES in games/footy-lobby.js is strictly synced with games.json');
  }

  // 21. Portuguese (pt) trilingual lobby rendering, comeback CTA routing, and separate PT offline pack
  {
    const env = createLobbySandbox({ lang: 'pt', withFilterBar: true });
    const res = env.sandbox.FootyLobby.loadGames({ lang: 'pt', gamesJsonUrl: '../games.json' });
    await res.refreshPromise;

    const cards = env.grid.children.filter((c) => c.getAttribute('data-game-id'));
    assert.strictEqual(
      cards.length,
      liveCount,
      `PT lobby must render all ${liveCount} live game cards`
    );
    const byId = new Map(GAMES_JSON.map((g) => [g.id, g]));
    for (const card of cards) {
      const gid = card.getAttribute('data-game-id');
      const expected = byId.get(gid);
      assert.ok(expected, `Unexpected game id in PT lobby: ${gid}`);
      assert.ok(
        card.innerHTML.includes(`href="/pt/games/${gid}.html"`),
        `PT card ${gid} must link to /pt/games/${gid}.html`
      );
      assert.ok(
        card.innerHTML.includes(expected.name_pt),
        `PT card ${gid} must render Portuguese title "${expected.name_pt}"`
      );
    }

    // Filter bar uses Portuguese strings
    const filterNodes = env.filterBar._faFilterNodes;
    assert.strictEqual(
      filterNodes.countEl.textContent,
      `Mostrando ${liveCount} de ${liveCount}`,
      'PT filter count must render in Portuguese'
    );
    assert.strictEqual(filterNodes.chipsByCat.all.textContent, 'Todos');
    assert.strictEqual(filterNodes.chipsByCat.transfers.textContent, 'Transferências');
    const toggleTexts = (filterNodes.toggleBtn.children || []).map((c) => c.textContent).join(' ');
    assert.ok(
      toggleTexts.includes('Só não jogados'),
      `PT unplayed toggle must render "Só não jogados", got: ${toggleTexts}`
    );

    // Offline Daily Pack URLs for PT include /pt/, all 12 /pt/games/<id>.html, and /games/footy-i18n.pt.min.js
    const ptPackUrls = env.sandbox.FootyLobby.buildDailyPackUrls(GAMES_JSON, 'pt');
    assert.ok(ptPackUrls.includes('/pt/'), 'PT offline pack must include /pt/');
    assert.ok(
      ptPackUrls.includes('/games/footy-i18n.pt.min.js'),
      'PT offline pack must include /games/footy-i18n.pt.min.js'
    );
    assert.ok(
      !ptPackUrls.includes('/games/footy-i18n.en.min.js') &&
        !ptPackUrls.includes('/games/footy-i18n.es.min.js'),
      'PT offline pack must not include EN or ES i18n bundles'
    );
    for (const g of GAMES_JSON.filter((item) => item.status !== 'coming_soon')) {
      assert.ok(
        ptPackUrls.includes(`/pt/games/${g.id}.html`),
        `PT offline pack missing /pt/games/${g.id}.html`
      );
    }

    // Separate pt stamp in footy_offline_pack_v1 renders PT "Pronto Offline" pill without affecting EN/ES
    const todayIso = new Date().toISOString().slice(0, 10);
    const ptStamp = `pt||${todayIso}`;
    const ptReadyEnv = createLobbySandbox({
      lang: 'pt',
      initialStore: {
        footy_offline_pack_v1: JSON.stringify({ pt: ptStamp }),
      },
    });
    ptReadyEnv.sandbox.navigator.serviceWorker = { ready: new Promise(() => {}) };
    const ptResReady = ptReadyEnv.sandbox.FootyLobby.loadGames({
      lang: 'pt',
      gamesJsonUrl: '../games.json',
    });
    await ptResReady.refreshPromise;
    ptReadyEnv.sandbox.FootyLobby.renderDailyProgressStrip({
      games: GAMES_JSON,
      lang: 'pt',
      statsByGameId: ptResReady.statsByGameId,
    });
    assert.ok(
      ptReadyEnv.strip.innerHTML.includes('Pronto Offline'),
      'PT lobby must render "Pronto Offline" when pt stamp is set for today'
    );
    const enEnv = createLobbySandbox({
      lang: 'en',
      initialStore: {
        footy_offline_pack_v1: JSON.stringify({ pt: ptStamp }),
      },
    });
    enEnv.sandbox.navigator.serviceWorker = { ready: new Promise(() => {}) };
    const enResNotReady = enEnv.sandbox.FootyLobby.loadGames({
      lang: 'en',
      gamesJsonUrl: 'games.json',
    });
    await enResNotReady.refreshPromise;
    enEnv.sandbox.FootyLobby.renderDailyProgressStrip({
      games: GAMES_JSON,
      lang: 'en',
      statsByGameId: enResNotReady.statsByGameId,
    });
    assert.ok(
      enEnv.strip.innerHTML.includes('Save Offline'),
      'EN lobby must not treat PT offline pack stamp as EN ready'
    );

    // Share URL for PT uses /pt/
    const shareEvents = [];
    env.sandbox.FootyUI.trackEvent = (name, params) => shareEvents.push({ name, params });
    delete env.sandbox.navigator.share;
    env.sandbox.navigator.clipboard = { writeText: async () => {} };
    await env.sandbox.FootyLobby.shareDailyScorecard({
      snapshot: { completed: 3, total: liveCount, games: [] },
      arcadeStreak: 2,
      lang: 'pt',
      dateStr: '2026-12-28',
    });
    const ptShareEv = shareEvents.find((e) => e.name === 'daily_scorecard_share');
    assert.ok(ptShareEv, 'Expected daily_scorecard_share event for PT');
    assert.strictEqual(ptShareEv.params.locale, 'pt');
    assert.strictEqual(
      ptShareEv.params.shareUrl,
      'https://playmaker.best/pt/?utm_source=clipboard&utm_medium=social_share&utm_campaign=daily_scorecard'
    );
    console.log(
      '✓ 21. Portuguese (pt) lobby renders localized cards, PT filter bar, PT share URL, and separate PT offline pack'
    );
  }

  // 22. localizeGame prefers locale-specific fallback livesLabel over English during catalog revalidation
  {
    const strippedCatalog = GAMES_JSON.map((g) => {
      const copy = Object.assign({}, g);
      delete copy.livesLabel_pt;
      delete copy.livesLabel_es;
      return copy;
    });
    const catalogWithEdgeCases = strippedCatalog.concat([
      {
        id: 'custom_english_lives_only',
        category: 'connections',
        name: 'Custom English Lives',
        name_es: 'Custom ES Lives',
        name_pt: 'Custom PT Lives',
        description: 'Desc',
        description_es: 'Desc ES',
        description_pt: 'Desc PT',
        link: 'games/custom.html',
        link_es: 'es/games/custom.html',
        link_pt: 'pt/games/custom.html',
        icon: 'sports_soccer',
        accentHex: '#059669',
        livesLabel: '3 attempts',
        launchDate: '2026-01-01',
        cycleDays: 365,
      },
      {
        id: 'custom_no_lives',
        category: 'connections',
        name: 'Custom No Lives',
        name_es: 'Custom ES No Lives',
        name_pt: 'Custom PT No Lives',
        description: 'Desc',
        description_es: 'Desc ES',
        description_pt: 'Desc PT',
        link: 'games/custom_no_lives.html',
        link_es: 'es/games/custom_no_lives.html',
        link_pt: 'pt/games/custom_no_lives.html',
        icon: 'sports_soccer',
        accentHex: '#059669',
        launchDate: '2026-01-01',
        cycleDays: 365,
      },
    ]);

    const makeFetch = (payload) => async () => ({ ok: true, json: async () => payload });

    // PT-BR revalidation against stripped catalog keeps Portuguese livesLabel fallback ("10 rodadas")
    const ptEnv = createLobbySandbox({ lang: 'pt', fetchImpl: makeFetch(catalogWithEdgeCases) });
    const ptRes = ptEnv.sandbox.FootyLobby.loadGames({
      lang: 'pt',
      gamesJsonUrl: '../games.json',
      revalidateCatalog: true,
    });
    await ptRes.refreshPromise;
    const ptTeammates = ptEnv.grid.children.find(
      (c) => c.getAttribute('data-game-id') === 'teammates'
    );
    assert.ok(ptTeammates, 'PT teammates card must be rendered after revalidation');
    assert.ok(
      ptTeammates.innerHTML.includes('10 rodadas'),
      `PT teammates card must use Portuguese fallback livesLabel, got: ${ptTeammates.innerHTML}`
    );
    assert.ok(
      !ptTeammates.innerHTML.includes('10 rounds') && !ptTeammates.innerHTML.includes('Unlimited'),
      `PT teammates card must not revert to English livesLabel, got: ${ptTeammates.innerHTML}`
    );
    const ptEnglishOnly = ptEnv.grid.children.find(
      (c) => c.getAttribute('data-game-id') === 'custom_english_lives_only'
    );
    assert.ok(
      ptEnglishOnly && ptEnglishOnly.innerHTML.includes('3 attempts'),
      'Games without localized livesLabel must fall back cleanly to English livesLabel'
    );
    const ptNoLives = ptEnv.grid.children.find(
      (c) => c.getAttribute('data-game-id') === 'custom_no_lives'
    );
    assert.ok(
      ptNoLives && !ptNoLives.innerHTML.includes('undefined'),
      'Games without any livesLabel must not render "undefined"'
    );

    // ES revalidation against stripped catalog keeps Spanish livesLabel fallback ("10 rondas")
    const esEnv = createLobbySandbox({ lang: 'es', fetchImpl: makeFetch(catalogWithEdgeCases) });
    const esRes = esEnv.sandbox.FootyLobby.loadGames({
      lang: 'es',
      gamesJsonUrl: '../games.json',
      revalidateCatalog: true,
    });
    await esRes.refreshPromise;
    const esTeammates = esEnv.grid.children.find(
      (c) => c.getAttribute('data-game-id') === 'teammates'
    );
    assert.ok(esTeammates, 'ES teammates card must be rendered after revalidation');
    assert.ok(
      esTeammates.innerHTML.includes('10 rondas'),
      `ES teammates card must use Spanish fallback livesLabel, got: ${esTeammates.innerHTML}`
    );
    assert.ok(
      !esTeammates.innerHTML.includes('10 rounds') && !esTeammates.innerHTML.includes('Unlimited'),
      `ES teammates card must not revert to English livesLabel, got: ${esTeammates.innerHTML}`
    );

    // When fetched catalog provides updated localized livesLabel_pt / livesLabel_es, it overrides fallback
    const updatedCatalog = GAMES_JSON.map((g) =>
      g.id === 'teammates'
        ? Object.assign({}, g, {
            livesLabel_pt: 'Sem limite (12 rodadas)',
            livesLabel_es: 'Sin límite (12 rondas)',
          })
        : g
    );
    const ptOverrideEnv = createLobbySandbox({
      lang: 'pt',
      fetchImpl: makeFetch(updatedCatalog),
    });
    const ptOverrideRes = ptOverrideEnv.sandbox.FootyLobby.loadGames({
      lang: 'pt',
      gamesJsonUrl: '../games.json',
      revalidateCatalog: true,
    });
    await ptOverrideRes.refreshPromise;
    const ptOverrideTeammates = ptOverrideEnv.grid.children
      .filter((c) => c.getAttribute('data-game-id') === 'teammates')
      .at(-1);
    assert.ok(
      ptOverrideTeammates && ptOverrideTeammates.innerHTML.includes('12 rodadas'),
      'Fetched livesLabel_pt must override inline fallback when present'
    );

    console.log(
      '✓ 22. localizeGame checks PT/ES fallback livesLabel before English and handles missing localized labels cleanly'
    );
  }

  console.log('\n✅ ALL LOBBY INLINE CATALOG, BACKGROUND REFRESH & CACHE TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
