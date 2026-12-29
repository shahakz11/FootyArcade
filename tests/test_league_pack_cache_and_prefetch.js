/**
 * Regression tests for shared league pack cache (window.__faLeaguePackCache),
 * parallel cold-start manifest+chunk loading, request deduplication,
 * rejected-promise eviction, non-default chunk_size fallback, and rematch/modal prefetching.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const PNP_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-pass-and-play.js'), 'utf8');
const UI_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const PERMALINK_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-permalink.js'), 'utf8');
const LEAGUE_MODE_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-league-mode.js'), 'utf8');

const REAL_CL_PASSPORT_DIR = path.join(
  ROOT,
  'games',
  'league-packs',
  'champions-league',
  'passport_fc'
);
const REAL_CL_MANIFEST = fs.readFileSync(path.join(REAL_CL_PASSPORT_DIR, 'index.json'), 'utf8');
const REAL_CL_C0 = fs.readFileSync(path.join(REAL_CL_PASSPORT_DIR, 'c0.json'), 'utf8');

function createFakeElement(tag) {
  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    id: '',
    className: '',
    textContent: '',
    innerHTML: '',
    value: '',
    type: '',
    disabled: false,
    style: {},
    dataset: {},
    attributes: {},
    children: [],
    parentNode: null,
    listeners: {},
    classList: {
      _set: new Set(),
      add(...cls) {
        cls.forEach((c) => this._set.add(c));
      },
      remove(...cls) {
        cls.forEach((c) => this._set.delete(c));
      },
      contains(c) {
        return this._set.has(c);
      },
      toggle(c, force) {
        if (force === undefined) {
          if (this._set.has(c)) this._set.delete(c);
          else this._set.add(c);
        } else if (force) {
          this._set.add(c);
        } else {
          this._set.delete(c);
        }
      },
    },
    setAttribute(k, v) {
      this.attributes[k] = String(v);
      if (k === 'id') this.id = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
    },
    removeAttribute(k) {
      delete this.attributes[k];
    },
    appendChild(child) {
      if (!child) return child;
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      if (!child) return child;
      child.parentNode = this;
      const idx = this.children.indexOf(ref);
      if (idx === -1) this.children.push(child);
      else this.children.splice(idx, 0, child);
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) this.children.splice(idx, 1);
      if (child) child.parentNode = null;
      return child;
    },
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    },
    addEventListener(evt, fn) {
      if (!this.listeners[evt]) this.listeners[evt] = [];
      this.listeners[evt].push(fn);
    },
    removeEventListener(evt, fn) {
      if (!this.listeners[evt]) return;
      this.listeners[evt] = this.listeners[evt].filter((f) => f !== fn);
    },
    dispatchEvent(evt, payload) {
      (this.listeners[evt] || []).forEach((fn) =>
        fn(payload || { type: evt, target: el, preventDefault() {} })
      );
    },
    focus() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
  return el;
}

function createSandbox(opts = {}) {
  const head = createFakeElement('head');
  const body = createFakeElement('body');
  const main = createFakeElement('main');
  body.appendChild(main);

  const byId = new Map();
  if (opts.elements) {
    for (const [id, el] of Object.entries(opts.elements)) {
      el.id = id;
      byId.set(id, el);
    }
  }

  let lsWrites = 0;
  let ssWrites = 0;
  const lsData = Object.create(null);
  const ssData = Object.create(null);
  if (opts.sessionStorageData) {
    Object.assign(ssData, opts.sessionStorageData);
  }

  const localStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(lsData, k) ? lsData[k] : null),
    setItem: (k, v) => {
      lsWrites++;
      lsData[k] = String(v);
    },
    removeItem: (k) => {
      lsWrites++;
      delete lsData[k];
    },
  };

  const sessionStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(ssData, k) ? ssData[k] : null),
    setItem: (k, v) => {
      ssWrites++;
      ssData[k] = String(v);
    },
    removeItem: (k) => {
      ssWrites++;
      delete ssData[k];
    },
  };

  const assetLink = opts.assetVersion
    ? { getAttribute: () => `../games/footy-ui.min.css?v=${opts.assetVersion}` }
    : null;

  const document = {
    readyState: opts.withLeagueMode ? 'loading' : 'complete',
    visibilityState: 'visible',
    head,
    body,
    documentElement: { lang: 'en', style: { setProperty() {} } },
    scripts: [],
    createElement: createFakeElement,
    getElementById: (id) => {
      if (byId.has(id)) return byId.get(id);
      for (const ch of body.children) {
        if (ch.id === id) return ch;
      }
      return null;
    },
    querySelector: (sel) => {
      if (sel.includes('footy-ui.min.css')) return assetLink;
      if (sel === 'main') return main;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };

  const fetched = [];
  const fetchFn = (url) => {
    fetched.push(String(url));
    return opts.fetch(String(url));
  };

  const sb = {
    document,
    location: {
      hostname: 'playmaker.best',
      pathname: opts.pathname || '/games/passport_fc.html',
      search: opts.search || '',
      hash: '',
      href: `https://playmaker.best${opts.pathname || '/games/passport_fc.html'}${opts.search || ''}`,
      assign() {},
    },
    history: { replaceState() {} },
    navigator: { userAgent: 'node-test' },
    localStorage,
    sessionStorage,
    fetch: fetchFn,
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    URLSearchParams,
    console,
    performance,
  };

  if (opts.noWindow) {
    // Intentionally omit `window` to test headless localPackCache fallback
  } else {
    sb.window = sb;
  }

  if (opts.routePrefetch && !opts.noWindow) {
    sb.window.__faRoutePrefetch = opts.routePrefetch;
  }

  if (opts.withLeagueMode) {
    vm.runInNewContext(UI_SRC, sb);
    vm.runInNewContext(PERMALINK_SRC, sb);
    vm.runInNewContext(LEAGUE_MODE_SRC, sb);
  }
  vm.runInNewContext(PNP_SRC, sb);

  return {
    sb,
    pnp: sb.FootyPassAndPlay,
    leagueMode: sb.FootyLeagueMode,
    fetched,
    byId,
    getLsWrites: () => lsWrites,
    getSsWrites: () => ssWrites,
    ssData,
  };
}

function makePackPuzzles(prefix, count) {
  const puzzles = [];
  for (let i = 0; i < count; i++) {
    puzzles.push({
      id: `${prefix}-${i + 1}`,
      puzzle_num: i + 1,
      data: {
        answer: `Player ${prefix} ${i + 1}`,
        clues: [`Clue ${i + 1}`],
      },
    });
  }
  return puzzles;
}

async function flushMicrotasks(ticks = 6) {
  for (let i = 0; i < ticks; i++) {
    await new Promise((r) => setImmediate(r));
  }
}

(async () => {
  const unhandledRejections = [];
  const onUnhandled = (reason) => {
    unhandledRejections.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);

  try {
    // 1. Cold-start manifest-first loading (puzzleIndex === 0) against real champions-league/passport_fc
    {
      const rtt = 30;
      const timings = [];
      const t0 = performance.now();
      const manifestObj = JSON.parse(REAL_CL_MANIFEST);
      const expectedChunkVer = manifestObj.chunks?.[0] || manifestObj.version || '';
      const expectedChunkUrl = expectedChunkVer
        ? `../games/league-packs/champions-league/passport_fc/c0.json?v=${encodeURIComponent(expectedChunkVer)}`
        : '../games/league-packs/champions-league/passport_fc/c0.json';
      const { pnp, fetched, getLsWrites, getSsWrites } = createSandbox({
        assetVersion: 'vtest123',
        fetch: (url) => {
          const start = performance.now() - t0;
          const file = url.split('?')[0].split('/').pop();
          return new Promise((resolve) =>
            setTimeout(() => {
              const end = performance.now() - t0;
              timings.push({ url, file, start, end });
              if (file === 'index.json') {
                resolve({ ok: true, json: async () => JSON.parse(REAL_CL_MANIFEST) });
              } else if (file === 'c0.json') {
                resolve({ ok: true, json: async () => JSON.parse(REAL_CL_C0) });
              } else {
                resolve({ ok: false, status: 404 });
              }
            }, rtt)
          );
        },
      });

      const result = await pnp.loadLeaguePackPuzzle('champions-league', 'passport_fc', 0);

      assert.strictEqual(fetched.length, 2, 'Cold start should issue exactly 2 fetches');
      assert.strictEqual(
        fetched[0],
        '../games/league-packs/champions-league/passport_fc/index.json?v=vtest123',
        'index.json must be fetched first and include resolveAssetVersionQuery()'
      );
      assert.strictEqual(
        fetched[1],
        expectedChunkUrl,
        'c0.json must use the manifest chunk hash instead of resolveAssetVersionQuery()'
      );
      assert.strictEqual(
        fetched.includes('../games/league-packs/champions-league/passport_fc/c0.json?v=vtest123'),
        false,
        'Cold start must never speculatively fetch c0.json with the global asset version'
      );
      assert.strictEqual(result.meta.packSlug, 'champions-league');
      assert.strictEqual(result.meta.packIndex, 0);
      assert.strictEqual(result.meta.puzzleNum, 1);
      assert.ok(
        timings[1].start >= timings[0].end - 1,
        'c0.json must wait for index.json to resolve before fetching'
      );
      assert.strictEqual(getLsWrites(), 0, 'Pack cache must never write to localStorage');
      assert.strictEqual(getSsWrites(), 0, 'Pack cache must never write to sessionStorage');
    }

    // 2. Manifest-first chunk selection for puzzleIndex > 0 (default chunk_size=10 and non-default chunk_size=5)
    {
      // 2a. Default chunk_size = 10, puzzleIndex = 12 -> fetches index.json then exact c1.json
      const puzzles = makePackPuzzles('pl', 20);
      const rtt = 20;
      const timings = [];
      const t0 = performance.now();
      const { pnp, fetched } = createSandbox({
        fetch: (url) => {
          const start = performance.now() - t0;
          const file = url.split('?')[0].split('/').pop();
          return new Promise((resolve) =>
            setTimeout(() => {
              const end = performance.now() - t0;
              timings.push({ file, start, end });
              if (file === 'index.json') {
                resolve({ ok: true, json: async () => ({ count: 20, chunk_size: 10 }) });
              } else if (file === 'c1.json') {
                resolve({ ok: true, json: async () => ({ puzzles: puzzles.slice(10, 20) }) });
              } else {
                resolve({ ok: false, status: 404 });
              }
            }, rtt)
          );
        },
      });

      const res = await pnp.loadLeaguePackPuzzle('premier-league', 'passport_fc', 12);
      assert.strictEqual(
        fetched.length,
        2,
        'Should issue exactly 2 fetches (index.json + c1.json)'
      );
      assert.strictEqual(res.meta.packIndex, 12);
      assert.strictEqual(res.meta.puzzleNum, 13);
      assert.ok(
        timings[1].start >= timings[0].end - 1,
        'c1.json must wait for index.json to resolve'
      );
    }

    {
      // 2b. Non-default chunk_size = 5, puzzleIndex = 12 -> fetches index.json then directly c2.json?v=v5 (no wasted c1.json)
      const puzzles = makePackPuzzles('sa', 15);
      const { pnp, fetched } = createSandbox({
        fetch: async (url) => {
          const file = url.split('?')[0].split('/').pop();
          if (file === 'index.json') {
            return { ok: true, json: async () => ({ count: 15, chunk_size: 5, version: 'v5' }) };
          }
          if (file === 'c2.json') {
            return { ok: true, json: async () => ({ puzzles: puzzles.slice(10, 15) }) };
          }
          return { ok: false, status: 404 };
        },
      });

      const res = await pnp.loadLeaguePackPuzzle('serie-a', 'passport_fc', 12);
      assert.strictEqual(res.meta.packIndex, 12);
      assert.strictEqual(res.meta.puzzleNum, 13);
      assert.strictEqual(res.puzzleData.answer, 'Player sa 13');
      assert.strictEqual(
        fetched.some((u) => u.includes('/c1.json')),
        false,
        'Must not waste a speculative c1.json fetch when chunk_size=5'
      );
      assert.ok(
        fetched.some((u) => u.includes('/c2.json?v=v5')),
        'Should directly fetch exact c2.json after discovering chunk_size=5'
      );
      await flushMicrotasks();
    }

    // 3. Shared cache reuse with FootyLeagueMode (direct boot + window.__faRoutePrefetch boot)
    {
      const { sb, pnp, fetched } = createSandbox({
        withLeagueMode: true,
        pathname: '/games/passport_fc.html',
        search: '?league=champions-league',
        fetch: async (url) => {
          const file = url.split('?')[0].split('/').pop();
          if (file === 'index.json') {
            return { ok: true, json: async () => JSON.parse(REAL_CL_MANIFEST) };
          }
          if (file === 'c0.json') {
            return { ok: true, json: async () => JSON.parse(REAL_CL_C0) };
          }
          return { ok: false, status: 404 };
        },
      });

      let bootedPuzzle = null;
      await sb.FootyUI.bootGamePermalink(
        {
          gameId: 'passport_fc',
          search: '?league=champions-league',
          pathname: '/games/passport_fc.html',
        },
        (data) => {
          bootedPuzzle = data;
        }
      );
      assert.ok(bootedPuzzle, 'FootyLeagueMode should boot solo puzzle');
      assert.ok(
        sb.window.__faLeaguePackCache &&
          sb.window.__faLeaguePackCache['champions-league:passport_fc']?.manifest &&
          sb.window.__faLeaguePackCache['champions-league:passport_fc']?.chunks?.[0],
        'FootyLeagueMode must populate window.__faLeaguePackCache with manifest and chunk 0'
      );

      const fetchesAfterLeagueBoot = fetched.length;
      const pnpLoaded = await pnp.loadLeaguePackPuzzle('champions-league', 'passport_fc', 0);
      assert.strictEqual(
        fetched.length,
        fetchesAfterLeagueBoot,
        'FootyPassAndPlay must issue 0 additional fetches when FootyLeagueMode already cached the pack'
      );
      assert.strictEqual(pnpLoaded.meta.packSlug, 'champions-league');
      assert.strictEqual(pnpLoaded.meta.packIndex, 0);
    }

    {
      // 3b. FootyLeagueMode consuming window.__faRoutePrefetch also populates window.__faLeaguePackCache
      const manifestObj = JSON.parse(REAL_CL_MANIFEST);
      const chunk0Obj = JSON.parse(REAL_CL_C0);
      const manifestUrl = '../games/league-packs/champions-league/passport_fc/index.json';
      const chunkUrl = `../games/league-packs/champions-league/passport_fc/c0.json?v=${manifestObj.chunks[0]}`;
      const { sb, pnp, fetched } = createSandbox({
        withLeagueMode: true,
        pathname: '/games/passport_fc.html',
        search: '?league=champions-league',
        routePrefetch: {
          type: 'league',
          manifestUrl,
          manifestPromise: Promise.resolve(manifestObj),
          chunkUrl,
          chunkPromise: Promise.resolve(chunk0Obj),
          poolUrl: '',
          poolPromise: Promise.resolve(null),
        },
        fetch: async () => {
          throw new Error('fetch should not be called when route prefetch and shared cache hit');
        },
      });

      await sb.FootyUI.bootGamePermalink(
        {
          gameId: 'passport_fc',
          search: '?league=champions-league',
          pathname: '/games/passport_fc.html',
        },
        () => {}
      );
      const pnpLoaded = await pnp.loadLeaguePackPuzzle('champions-league', 'passport_fc', 0);
      assert.strictEqual(
        fetched.length,
        0,
        'Both LeagueMode and PassAndPlay must reuse route prefetch with 0 fetches'
      );
      assert.strictEqual(pnpLoaded.meta.puzzleNum, 1);
    }

    // 4. Deduplication of simultaneous prefetchLeaguePackPuzzle + loadLeaguePackPuzzle
    {
      const { pnp, fetched } = createSandbox({
        fetch: (url) =>
          new Promise((resolve) =>
            setTimeout(() => {
              const file = url.split('?')[0].split('/').pop();
              if (file === 'index.json') {
                resolve({ ok: true, json: async () => JSON.parse(REAL_CL_MANIFEST) });
              } else if (file === 'c0.json') {
                resolve({ ok: true, json: async () => JSON.parse(REAL_CL_C0) });
              } else {
                resolve({ ok: false, status: 404 });
              }
            }, 30)
          ),
      });

      const [prefetched, loaded] = await Promise.all([
        pnp.prefetchLeaguePackPuzzle('champions-league', 'passport_fc', 0),
        pnp.loadLeaguePackPuzzle('champions-league', 'passport_fc', 0),
      ]);

      assert.strictEqual(
        fetched.length,
        2,
        'Simultaneous prefetch + load must issue only 1 index.json + 1 c0.json'
      );
      assert.strictEqual(
        fetched.filter((u) => u.includes('/index.json')).length,
        1,
        'index.json must be fetched once'
      );
      assert.strictEqual(
        fetched.filter((u) => u.includes('/c0.json')).length,
        1,
        'c0.json must be fetched once'
      );
      assert.ok(prefetched && loaded, 'Both calls should resolve with puzzle payload');
      assert.strictEqual(loaded.meta.puzzleNum, 1);
    }

    // 5. Rejected-promise eviction on retry & no unhandled rejections (including empty pack)
    {
      let attempt = 0;
      const { sb, pnp, fetched } = createSandbox({
        fetch: async (url) => {
          const file = url.split('?')[0].split('/').pop();
          if (attempt === 0) {
            return { ok: false, status: 503 };
          }
          if (file === 'index.json') {
            return { ok: true, json: async () => JSON.parse(REAL_CL_MANIFEST) };
          }
          if (file === 'c0.json') {
            return { ok: true, json: async () => JSON.parse(REAL_CL_C0) };
          }
          return { ok: false, status: 404 };
        },
      });

      await assert.rejects(
        () => pnp.loadLeaguePackPuzzle('champions-league', 'passport_fc', 0),
        /HTTP 503/
      );
      await flushMicrotasks();
      const entry = sb.window.__faLeaguePackCache['champions-league:passport_fc'];
      assert.strictEqual(entry.manifestPromise, null, 'Rejected manifestPromise must be evicted');
      assert.strictEqual(
        entry.chunkPromises[0],
        undefined,
        'Rejected chunkPromise must be evicted'
      );

      // prefetchLeaguePackPuzzle must swallow errors silently
      const silentFail = await pnp.prefetchLeaguePackPuzzle('champions-league', 'passport_fc', 0);
      assert.strictEqual(
        silentFail,
        null,
        'prefetchLeaguePackPuzzle must swallow errors and return null'
      );

      // Retry after network recovers
      attempt = 1;
      const recovered = await pnp.loadLeaguePackPuzzle('champions-league', 'passport_fc', 0);
      assert.strictEqual(recovered.meta.puzzleNum, 1);
      assert.ok(fetched.length >= 4);
    }

    {
      // 5b. Empty pack throws 'Empty pack' without requesting any chunk
      const { pnp, fetched } = createSandbox({
        fetch: async (url) => {
          const file = url.split('?')[0].split('/').pop();
          if (file === 'index.json') {
            return { ok: true, json: async () => ({ count: 0, chunk_size: 10 }) };
          }
          return { ok: false, status: 404 };
        },
      });
      await assert.rejects(
        () => pnp.loadLeaguePackPuzzle('bundesliga', 'passport_fc', 0),
        /Empty pack/
      );
      assert.strictEqual(
        fetched.length,
        1,
        'Empty pack must not issue any chunk fetch after reading index.json'
      );
      await flushMicrotasks();
    }

    // 6. Prefetch triggers: openSetup, #fa-pnp-pack-select change, onMatchEnd (daily + league), #fa-pnp-result-pack-select change
    {
      // 6a. Daily puzzle -> onMatchEnd prefetches champions-league index 0 -> rematch() makes 0 new fetches
      const { pnp, fetched } = createSandbox({
        fetch: async (url) => {
          const file = url.split('?')[0].split('/').pop();
          if (url.includes('champions-league') && file === 'index.json') {
            return { ok: true, json: async () => JSON.parse(REAL_CL_MANIFEST) };
          }
          if (url.includes('champions-league') && file === 'c0.json') {
            return { ok: true, json: async () => JSON.parse(REAL_CL_C0) };
          }
          return { ok: false, status: 404 };
        },
      });

      let resetCount = 0;
      const adapter = {
        gameId: 'passport_fc',
        initialLives: 5,
        getPuzzleNum: () => 42,
        resetBoardForMatch() {
          resetCount++;
        },
        exitToSolo() {},
      };

      pnp.startMatch(adapter, { p1Name: 'A', p2Name: 'B', livesPerPlayer: 5 });
      assert.strictEqual(
        fetched.length,
        0,
        'Daily startMatch should not eagerly fetch champions-league'
      );

      pnp.onMatchEnd('all_found');
      await flushMicrotasks();
      assert.ok(
        fetched.some((u) => u.includes('champions-league/passport_fc/index.json')),
        'onMatchEnd on daily puzzle must prefetch champions-league manifest'
      );
      assert.ok(
        fetched.some((u) => u.includes('champions-league/passport_fc/c0.json')),
        'onMatchEnd on daily puzzle must prefetch champions-league chunk 0'
      );

      const fetchesBeforeRematch = fetched.length;
      await pnp.rematch();
      assert.strictEqual(
        fetched.length,
        fetchesBeforeRematch,
        'rematch() after daily onMatchEnd prefetch must issue 0 new fetches'
      );
      assert.strictEqual(pnp.getState().packSlug, 'champions-league');
      assert.strictEqual(pnp.getState().packIndex, 0);
      assert.strictEqual(resetCount, 2);
      pnp.exitToSolo();
    }

    {
      // 6b. openSetup default pack + #fa-pnp-pack-select change + #fa-pnp-result-pack-select change -> 0-fetch rematch
      const setupPackSelect = createFakeElement('select');
      const resultPackSelect = createFakeElement('select');
      const setupForm = createFakeElement('form');
      const plPuzzles = makePackPuzzles('pl', 12);
      const llPuzzles = makePackPuzzles('ll', 12);

      const { pnp, fetched } = createSandbox({
        sessionStorageData: {
          fa_pnp_session_prefs_v1: JSON.stringify({ packSlug: 'premier-league' }),
        },
        elements: {
          'fa-pnp-pack-select': setupPackSelect,
          'fa-pnp-result-pack-select': resultPackSelect,
          'fa-pnp-setup-form': setupForm,
        },
        fetch: async (url) => {
          const file = url.split('?')[0].split('/').pop();
          if (url.includes('premier-league')) {
            if (file === 'index.json') {
              return { ok: true, json: async () => ({ count: 12, chunk_size: 10 }) };
            }
            if (file === 'c0.json') {
              return { ok: true, json: async () => ({ puzzles: plPuzzles.slice(0, 10) }) };
            }
            if (file === 'c1.json') {
              return { ok: true, json: async () => ({ puzzles: plPuzzles.slice(10, 12) }) };
            }
          }
          if (url.includes('la-liga')) {
            if (file === 'index.json') {
              return { ok: true, json: async () => ({ count: 12, chunk_size: 10 }) };
            }
            if (file === 'c0.json') {
              return { ok: true, json: async () => ({ puzzles: llPuzzles.slice(0, 10) }) };
            }
          }
          return { ok: false, status: 404 };
        },
      });

      const adapter = {
        gameId: 'passport_fc',
        initialLives: 5,
        getPuzzleNum: () => 1,
        resetBoardForMatch() {},
        exitToSolo() {},
      };

      // openSetup with saved defaultPackSlug='premier-league' triggers prefetch
      pnp.openSetup(adapter);
      await flushMicrotasks();
      assert.ok(
        fetched.some((u) => u.includes('premier-league/passport_fc/index.json')),
        'openSetup must prefetch default pack manifest'
      );
      assert.ok(
        fetched.some((u) => u.includes('premier-league/passport_fc/c0.json')),
        'openSetup must prefetch default pack chunk 0'
      );

      // Changing #fa-pnp-pack-select to la-liga triggers prefetch
      setupPackSelect.value = 'la-liga';
      setupPackSelect.dispatchEvent('change');
      await flushMicrotasks();
      assert.ok(
        fetched.some((u) => u.includes('la-liga/passport_fc/index.json')),
        'Changing #fa-pnp-pack-select must prefetch newly selected pack manifest'
      );
      assert.ok(
        fetched.some((u) => u.includes('la-liga/passport_fc/c0.json')),
        'Changing #fa-pnp-pack-select must prefetch newly selected pack chunk 0'
      );

      // Start match at premier-league index 9 (chunk boundary!) -> onMatchEnd prefetches index 10 (c1.json)
      const loaded9 = await pnp.loadLeaguePackPuzzle('premier-league', 'passport_fc', 9);
      pnp.startMatch(adapter, { packSlug: 'premier-league', loadedPuzzle: loaded9 });
      pnp.onMatchEnd('all_found');
      await flushMicrotasks();
      assert.ok(
        fetched.some((u) => u.includes('premier-league/passport_fc/c1.json')),
        'League pack match on index 9 must prefetch next unplayed index 10 (c1.json)'
      );

      const fetchesBeforeChunk1Rematch = fetched.length;
      await pnp.rematch();
      assert.strictEqual(
        fetched.length,
        fetchesBeforeChunk1Rematch,
        'rematch() into prefetched c1.json must issue 0 new fetches'
      );
      assert.strictEqual(pnp.getState().packIndex, 10);

      // Changing #fa-pnp-result-pack-select to la-liga prefetches la-liga (already cached -> 0 fetches)
      pnp.onMatchEnd('all_found');
      await flushMicrotasks();
      resultPackSelect.value = 'la-liga';
      resultPackSelect.dispatchEvent('change');
      await flushMicrotasks();

      const fetchesBeforePackSwitch = fetched.length;
      await pnp.rematch(null, { packSlug: 'la-liga' });
      assert.strictEqual(
        fetched.length,
        fetchesBeforePackSwitch,
        'rematch() switching to prefetched pack must issue 0 new fetches'
      );
      assert.strictEqual(pnp.getState().packSlug, 'la-liga');
      assert.strictEqual(pnp.getState().packIndex, 0);
      pnp.exitToSolo();
    }

    // 7. Local cache fallback when window is absent
    {
      const { pnp, fetched } = createSandbox({
        noWindow: true,
        fetch: async (url) => {
          const file = url.split('?')[0].split('/').pop();
          if (file === 'index.json') {
            return { ok: true, json: async () => JSON.parse(REAL_CL_MANIFEST) };
          }
          if (file === 'c0.json') {
            return { ok: true, json: async () => JSON.parse(REAL_CL_C0) };
          }
          return { ok: false, status: 404 };
        },
      });

      const first = await pnp.loadLeaguePackPuzzle('champions-league', 'passport_fc', 0);
      assert.strictEqual(fetched.length, 2);
      const second = await pnp.loadLeaguePackPuzzle('champions-league', 'passport_fc', 1);
      assert.strictEqual(
        fetched.length,
        2,
        'Local fallback cache must serve subsequent puzzles without fetching'
      );
      assert.strictEqual(first.meta.puzzleNum, 1);
      assert.strictEqual(second.meta.puzzleNum, 2);
    }

    // 8. Build-time shared helper single-source-of-truth & hub bundle isolation
    {
      const srcLeagueMode = fs.readFileSync(path.join(ROOT, 'src', 'footy-league-mode.js'), 'utf8');
      const srcPassAndPlay = fs.readFileSync(
        path.join(ROOT, 'src', 'footy-pass-and-play.js'),
        'utf8'
      );
      const srcLeagueHub = fs.readFileSync(path.join(ROOT, 'src', 'footy-league-hub.js'), 'utf8');
      const srcPackPool = fs.readFileSync(
        path.join(ROOT, 'src', 'league-shared', 'pack-pool.js'),
        'utf8'
      );
      const srcLeagueStorage = fs.readFileSync(
        path.join(ROOT, 'src', 'league-shared', 'league-storage.js'),
        'utf8'
      );
      const allSrc = [
        srcLeagueMode,
        srcPassAndPlay,
        srcLeagueHub,
        srcPackPool,
        srcLeagueStorage,
      ].join('\n');

      for (const fnName of [
        'readLeagueStorage',
        'getSolvedPuzzleNums',
        'getSharedPackEntry',
        'resolveLeaguePoolUrl',
        'isCompactPoolPayload',
        'isValidPoolPayload',
        'hydrateStep0Pool',
      ]) {
        const matches = allSrc.match(new RegExp(`\\bfunction\\s+${fnName}\\s*\\(`, 'g')) || [];
        assert.strictEqual(
          matches.length,
          1,
          `Expected exactly 1 source definition of ${fnName}, found ${matches.length}`
        );
      }

      const packCacheInits =
        allSrc.match(/window\.__faLeaguePackCache\s*=\s*Object\.create\(null\)/g) || [];
      assert.strictEqual(
        packCacheInits.length,
        1,
        `Expected exactly 1 source initialization of window.__faLeaguePackCache, found ${packCacheInits.length}`
      );

      for (const relHub of ['games/footy-league-hub.js', 'games/footy-league-hub.min.js']) {
        const hubBundle = fs.readFileSync(path.join(ROOT, relHub), 'utf8');
        for (const forbidden of [
          '__faLeaguePackCache',
          'valid_id_deltas',
          'valid_players_pool',
          'hydrateStep0Pool',
        ]) {
          assert.ok(
            !hubBundle.includes(forbidden),
            `${relHub} must remain standalone without pack hydration code (${forbidden})`
          );
        }
      }
    }

    // 9. Prefetched numeric HTTP status preservation in FootyLeagueMode (league_pack_load_error)
    {
      const makePrefetchRejection = (value) => {
        const p = Promise.reject(value);
        p.catch(() => {});
        return p;
      };

      const runPrefetchErrorCase = async ({ stage, rejection }) => {
        const poolId = 'pool_cl_0';
        const poolHash = 'phash01';
        const manifestObj = {
          league: 'champions-league',
          name_en: 'Champions League',
          game_id: 'player_chain',
          count: 1,
          chunk_size: 10,
          chunks: ['chash01'],
          version: 'v1',
          pools: { [poolId]: poolHash },
          puzzle_pools: [poolId],
        };
        const chunkObj = {
          puzzles: [
            {
              id: 'cl-pc-1',
              puzzle_num: 1,
              data: {
                steps: [{ valid_players_pool: { id: poolId, v: poolHash } }],
              },
            },
          ],
        };
        const manifestUrl = '../games/league-packs/champions-league/player_chain/index.json';
        const chunkUrl = '../games/league-packs/champions-league/player_chain/c0.json?v=chash01';
        const poolUrl = `../games/league-packs/_pools/${poolId}.json?v=${poolHash}`;

        const routePrefetch = {
          type: 'league',
          manifestUrl,
          manifestPromise:
            stage === 'manifest' ? makePrefetchRejection(rejection) : Promise.resolve(manifestObj),
          chunkUrl,
          chunkPromise:
            stage === 'chunk' ? makePrefetchRejection(rejection) : Promise.resolve(chunkObj),
          poolUrl,
          poolPromise: stage === 'pool' ? makePrefetchRejection(rejection) : Promise.resolve(null),
        };

        const { sb, fetched } = createSandbox({
          withLeagueMode: true,
          pathname: '/games/player_chain.html',
          search: '?league=champions-league',
          routePrefetch,
          fetch: async () => {
            throw new Error('fetch should not be called when routePrefetch is consumed');
          },
        });
        sb.document.readyState = 'complete';

        const tracked = [];
        sb.FootyUI.trackEvent = (name, payload) => {
          tracked.push({ name, payload });
        };

        await sb.FootyUI.bootGamePermalink(
          {
            gameId: 'player_chain',
            search: '?league=champions-league',
            pathname: '/games/player_chain.html',
          },
          () => {
            throw new Error('startFn must not run when prefetch fails');
          }
        );

        assert.strictEqual(
          fetched.length,
          0,
          `${stage} prefetch failure must not issue fallback fetch`
        );
        const errEvents = tracked.filter((e) => e.name === 'league_pack_load_error');
        assert.strictEqual(
          errEvents.length,
          1,
          `Expected 1 league_pack_load_error event for ${stage} rejection (${String(rejection)})`
        );
        return errEvents[0].payload.reason;
      };

      // HTTP 3-digit integer statuses across all three prefetch stages
      assert.strictEqual(
        await runPrefetchErrorCase({ stage: 'manifest', rejection: 503 }),
        'manifest_http_503'
      );
      assert.strictEqual(
        await runPrefetchErrorCase({ stage: 'chunk', rejection: 404 }),
        'chunk_http_404'
      );
      assert.strictEqual(
        await runPrefetchErrorCase({ stage: 'pool', rejection: 500 }),
        'pool_http_500'
      );

      // Numeric 0 maps to stage-prefixed http_error across all three stages
      assert.strictEqual(
        await runPrefetchErrorCase({ stage: 'manifest', rejection: 0 }),
        'manifest_http_error'
      );
      assert.strictEqual(
        await runPrefetchErrorCase({ stage: 'chunk', rejection: 0 }),
        'chunk_http_error'
      );
      assert.strictEqual(
        await runPrefetchErrorCase({ stage: 'pool', rejection: 0 }),
        'pool_http_error'
      );

      // Non-HTTP primitives and invalid numbers still fall back to stage_load_failed
      for (const badPrimitive of [NaN, 99, 1000, 503.5, -1, Infinity, 'bad', null, undefined]) {
        assert.strictEqual(
          await runPrefetchErrorCase({ stage: 'manifest', rejection: badPrimitive }),
          'manifest_load_failed',
          `Expected manifest_load_failed for non-HTTP rejection ${String(badPrimitive)}`
        );
      }
      assert.strictEqual(
        await runPrefetchErrorCase({ stage: 'chunk', rejection: NaN }),
        'chunk_load_failed'
      );
      assert.strictEqual(
        await runPrefetchErrorCase({ stage: 'pool', rejection: 42 }),
        'pool_load_failed'
      );
    }

    await flushMicrotasks();
    assert.strictEqual(
      unhandledRejections.length,
      0,
      `Expected 0 unhandled promise rejections, got: ${unhandledRejections.map(String).join('; ')}`
    );

    console.log('test_league_pack_cache_and_prefetch.js: all checks passed');
  } finally {
    process.removeListener('unhandledRejection', onUnhandled);
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
