/**
 * test_storage_cache_and_single_pass.js
 * Regression tests verifying module-level raw-validated caching in FootyStorage,
 * per-day resolveTodayResult() memoization, single-pass FootyModal.show() and
 * computeLobbyStatsData()/computeGameStatsData() reads, and cache invalidation.
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT_DIR = path.resolve(__dirname, '..');
const uiCode = fs.readFileSync(path.join(ROOT_DIR, 'games/footy-ui.js'), 'utf8');

function createSeededStore(gameIds, todayIso, historyDays = 250, playedTodayCount = 2) {
  const store = new Map();
  const [y, m, day] = todayIso.split('-').map(Number);

  gameIds.forEach((gameId, idx) => {
    const history = {};
    for (let d = 1; d <= historyDays; d++) {
      const dt = new Date(Date.UTC(y, m - 1, day - d));
      const iso = dt.toISOString().slice(0, 10);
      history[String(1000 - d)] = {
        won: d % 4 !== 0,
        outcome: d % 4 !== 0 ? 'win' : 'loss',
        score: d % 4 !== 0 ? 5 : 2,
        maxScore: 5,
        date: iso,
        solveTimeSec: 20 + (d % 45),
      };
    }
    const playedToday = idx < playedTodayCount;
    if (playedToday) {
      history['1000'] = {
        won: true,
        outcome: 'win',
        score: 5,
        maxScore: 5,
        date: todayIso,
        solveTimeSec: 37,
      };
    }
    const yesterdayIso = new Date(Date.UTC(y, m - 1, day - 1)).toISOString().slice(0, 10);
    store.set(
      `footy_v2_${gameId}`,
      JSON.stringify({
        played: historyDays + (playedToday ? 1 : 0),
        won: Math.floor(historyDays * 0.75) + (playedToday ? 1 : 0),
        streak: playedToday ? 4 : 3,
        bestStreak: 12,
        lastPlayedDate: playedToday ? todayIso : yesterdayIso,
        lastPuzzleNum: playedToday ? 1000 : 999,
        history,
      })
    );
  });

  return store;
}

function createHarness({ pathname = '/games/top_transfers.html', seedStore = new Map(), nowIso }) {
  const elementsById = new Map();
  const makeEl = (tag, id = '') => {
    const classes = new Set();
    const attrs = new Map();
    const children = [];
    const el = {
      tagName: String(tag || 'DIV').toUpperCase(),
      nodeType: 1,
      style: {},
      dataset: {},
      children,
      parentNode: null,
      parentElement: null,
      innerHTML: '',
      textContent: '',
      get id() {
        return attrs.get('id') || '';
      },
      set id(v) {
        attrs.set('id', String(v));
        if (v) elementsById.set(String(v), el);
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
        add: (...c) => c.forEach((x) => classes.add(x)),
        remove: (...c) => c.forEach((x) => classes.delete(x)),
        contains: (c) => classes.has(c),
        toggle: (c, f) => {
          if (f === undefined) {
            if (classes.has(c)) classes.delete(c);
            else classes.add(c);
          } else if (f) {
            classes.add(c);
          } else {
            classes.delete(c);
          }
        },
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') elementsById.set(String(v), el);
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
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
      insertBefore(child, ref) {
        child.parentNode = el;
        child.parentElement = el;
        const i = children.indexOf(ref);
        if (i >= 0) children.splice(i, 0, child);
        else children.push(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      querySelector(sel) {
        if (sel.startsWith('#')) return elementsById.get(sel.slice(1)) || null;
        if (sel === '.fa-modal-card') return children[0] || null;
        return null;
      },
      querySelectorAll() {
        return [];
      },
      addEventListener() {},
      removeEventListener() {},
      focus() {},
      closest() {
        return null;
      },
    };
    if (id) el.id = id;
    return el;
  };

  const body = makeEl('body', 'body');
  const modal = makeEl('div', 'result-modal');
  const card = makeEl('div', 'modal-card');
  card.className = 'fa-modal-card';
  modal.appendChild(card);
  body.appendChild(modal);

  const localStore = new Map(seedStore);
  let currentNowMs = Date.parse(nowIso || '2026-12-23T12:00:00.000Z');
  let parseCount = 0;
  let getItemCount = 0;
  let entriesScanCount = 0;

  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(currentNowMs);
      else super(...args);
    }
    static now() {
      return currentNowMs;
    }
  }

  const origParse = JSON.parse;
  const wrappedJSON = {
    stringify: JSON.stringify,
    parse(text, reviver) {
      parseCount++;
      return origParse.call(JSON, text, reviver);
    },
  };

  const origEntries = Object.entries;
  const wrappedObject = Object.create(null);
  for (const key of Object.getOwnPropertyNames(Object)) {
    wrappedObject[key] = Object[key];
  }
  wrappedObject.entries = function trackedEntries(obj) {
    if (obj && typeof obj === 'object' && Object.keys(obj).length >= 50) {
      entriesScanCount++;
    }
    return origEntries(obj);
  };

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date: FakeDate,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object: wrappedObject,
    Map,
    Set,
    RegExp,
    Error,
    Promise,
    URL,
    URLSearchParams,
    JSON: wrappedJSON,
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [] }) }),
    navigator: { userAgent: 'node-test' },
    document: {
      readyState: 'loading',
      body,
      documentElement: makeEl('html'),
      getElementById: (id) => elementsById.get(id) || null,
      createElement: (tag) => makeEl(tag),
      querySelector: (sel) => (sel.startsWith('#') ? elementsById.get(sel.slice(1)) || null : null),
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
    },
    localStorage: {
      getItem(k) {
        getItemCount++;
        return localStore.has(k) ? localStore.get(k) : null;
      },
      setItem(k, v) {
        localStore.set(k, String(v));
      },
      removeItem(k) {
        localStore.delete(k);
      },
      clear() {
        localStore.clear();
      },
    },
    sessionStorage: {
      _m: new Map(),
      getItem(k) {
        return this._m.has(k) ? this._m.get(k) : null;
      },
      setItem(k, v) {
        this._m.set(k, String(v));
      },
      removeItem(k) {
        this._m.delete(k);
      },
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.location = {
    href: `https://playmaker.best${pathname}`,
    pathname,
    hostname: 'playmaker.best',
    search: '',
  };
  sandbox.addEventListener = () => {};
  sandbox.removeEventListener = () => {};
  sandbox.GAME_ID = pathname.includes('/games/') ? 'top_transfers' : 'lobby';

  vm.createContext(sandbox);
  vm.runInContext(uiCode, sandbox);

  return {
    sandbox,
    FootyUI: sandbox.window.FootyUI,
    setNowIso(iso) {
      currentNowMs = Date.parse(iso);
    },
    resetCounters() {
      parseCount = 0;
      getItemCount = 0;
      entriesScanCount = 0;
    },
    getCounters() {
      return { parseCount, getItemCount, entriesScanCount };
    },
  };
}

const TODAY = '2026-12-23';
const probe = createHarness({ pathname: '/', nowIso: `${TODAY}T12:00:00.000Z` });
const LIVE_GAME_IDS = probe.FootyUI.GAMES_REGISTRY.filter(
  (g) => g && g.status !== 'coming_soon'
).map((g) => g.id);
assert.strictEqual(LIVE_GAME_IDS.length, 12, 'Expected 12 active daily games in GAMES_REGISTRY');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

console.log('Running shared storage cache & single-pass read regression tests...');

test('cold FootyModal.show() parses <= 12 times, calls getSnapshot once, and warm re-open parses 0 times', () => {
  const seedStore = createSeededStore(LIVE_GAME_IDS, TODAY, 250);
  const env = createHarness({
    pathname: '/games/top_transfers.html',
    seedStore,
    nowIso: `${TODAY}T12:00:00.000Z`,
  });

  let snapshotCalls = 0;
  const origGetSnapshot = env.FootyUI.FootyDailyProgress.getSnapshot;
  env.FootyUI.FootyDailyProgress.getSnapshot = function wrappedSnapshot(opts) {
    snapshotCalls++;
    return origGetSnapshot(opts);
  };

  const modal = new env.FootyUI.FootyModal({ modalId: 'result-modal' });
  env.resetCounters();
  modal.show({
    gameId: 'top_transfers',
    puzzleNum: 1000,
    won: true,
    score: 5,
    maxScore: 5,
    streak: 4,
  });

  const cold = env.getCounters();
  assert.ok(
    cold.parseCount <= 12,
    `Expected cold FootyModal.show() <= 12 JSON.parse calls, got ${cold.parseCount}`
  );
  assert.strictEqual(
    snapshotCalls,
    1,
    `Expected FootyDailyProgress.getSnapshot() to run once per modal open, got ${snapshotCalls}`
  );

  // Warm re-open with unchanged localStorage must do 0 JSON.parse calls
  snapshotCalls = 0;
  env.resetCounters();
  modal.show({
    gameId: 'top_transfers',
    puzzleNum: 1000,
    won: true,
    score: 5,
    maxScore: 5,
    streak: 4,
    isRestore: true,
  });
  const warm = env.getCounters();
  assert.strictEqual(
    warm.parseCount,
    0,
    `Expected warm FootyModal.show() to run 0 JSON.parse calls, got ${warm.parseCount}`
  );
  assert.strictEqual(snapshotCalls, 1, 'Expected warm restore to call getSnapshot() once');
});

test('cold computeLobbyStatsData() parses <= 12 times and warm re-open parses 0 times', () => {
  const seedStore = createSeededStore(LIVE_GAME_IDS, TODAY, 250);
  const env = createHarness({
    pathname: '/',
    seedStore,
    nowIso: `${TODAY}T12:00:00.000Z`,
  });

  env.resetCounters();
  const first = env.FootyUI.computeLobbyStatsData();
  const cold = env.getCounters();
  assert.strictEqual(first.totalGames, 12);
  assert.strictEqual(first.playedTodayCount, 2);
  assert.ok(
    cold.parseCount <= 12,
    `Expected cold computeLobbyStatsData() <= 12 JSON.parse calls, got ${cold.parseCount}`
  );

  env.resetCounters();
  const second = env.FootyUI.computeLobbyStatsData();
  const warm = env.getCounters();
  assert.strictEqual(
    warm.parseCount,
    0,
    `Expected warm computeLobbyStatsData() to run 0 JSON.parse calls, got ${warm.parseCount}`
  );
  assert.deepStrictEqual(second.totalPlayed, first.totalPlayed);
  assert.deepStrictEqual(second.arcadeStreak, first.arcadeStreak);
  assert.deepStrictEqual(second.playedTodayCount, first.playedTodayCount);
});

test('unplayed games skip repeated Object.entries(history) scans within the same UTC day across instances', () => {
  const unplayedId = LIVE_GAME_IDS[3];
  const seedStore = createSeededStore([unplayedId], TODAY, 250, 0);
  const env = createHarness({
    pathname: `/games/${unplayedId}.html`,
    seedStore,
    nowIso: `${TODAY}T12:00:00.000Z`,
  });

  env.resetCounters();
  const s1 = new env.FootyUI.FootyStorage(unplayedId);
  assert.strictEqual(s1.hasPlayedToday(), false);
  const firstCounters = env.getCounters();
  assert.strictEqual(firstCounters.parseCount, 1, 'First read parses once');
  assert.strictEqual(firstCounters.entriesScanCount, 1, 'First unplayed check scans history once');

  // Repeated reads across fresh FootyStorage instances on the same UTC date
  env.resetCounters();
  const s2 = new env.FootyUI.FootyStorage(unplayedId);
  assert.strictEqual(s2.hasPlayedToday(), false);
  assert.strictEqual(s2.getTodayResult(), null);
  assert.strictEqual(s2.getTodayStatus().status, 'unplayed');
  assert.strictEqual(s2.getStreak(), 3);
  assert.strictEqual(s2.getBestStreak(), 12);
  assert.strictEqual(s2.getPuzzleResult(1000), null);

  const repeatCounters = env.getCounters();
  assert.strictEqual(repeatCounters.parseCount, 0, 'Repeated reads should hit shared cache');
  assert.strictEqual(
    repeatCounters.entriesScanCount,
    0,
    'Repeated unplayed reads on same UTC day should skip Object.entries(history) scans'
  );
});

test('direct localStorage mutations, clear(), corrupt JSON, and UTC date rollover invalidate cache', () => {
  const gameId = LIVE_GAME_IDS[0];
  const seedStore = createSeededStore([gameId], TODAY, 50);
  const env = createHarness({
    pathname: `/games/${gameId}.html`,
    seedStore,
    nowIso: `${TODAY}T12:00:00.000Z`,
  });

  const s1 = new env.FootyUI.FootyStorage(gameId);
  assert.strictEqual(s1.hasPlayedToday(), true);
  assert.strictEqual(s1.getTodayResult().score, 5);

  // 1. Direct localStorage.setItem() invalidation (cross-tab / external write)
  const key = `footy_v2_${gameId}`;
  const updated = JSON.parse(env.sandbox.localStorage.getItem(key));
  updated.history['1000'].score = 3;
  updated.streak = 9;
  env.sandbox.localStorage.setItem(key, JSON.stringify(updated));

  const s2 = new env.FootyUI.FootyStorage(gameId);
  assert.strictEqual(s2.getTodayResult().score, 3, 'External setItem must invalidate cache');
  assert.strictEqual(s2.getStreak(), 9, 'External setItem must update streak');

  // 2. UTC date rollover invalidates cached resolveTodayResult() without changing localStorage
  env.setNowIso('2026-12-24T00:05:00.000Z');
  assert.strictEqual(s2.hasPlayedToday(), false, 'UTC rollover must invalidate hasPlayedToday');
  assert.strictEqual(s2.getTodayResult(), null, 'UTC rollover must invalidate getTodayResult');
  assert.strictEqual(s2.getTodayStatus().status, 'unplayed', 'UTC rollover resets today status');
  assert.strictEqual(s2.getStreak(), 9, 'Yesterday streak remains active on next UTC day');

  // Advance 2 more days -> streak expires
  env.setNowIso('2026-12-26T00:05:00.000Z');
  assert.strictEqual(s2.getStreak(), 0, 'Streak expires after 2-day UTC gap');

  // 3. Corrupt JSON clears cache entry cleanly and recovers on valid write
  env.setNowIso(`${TODAY}T12:00:00.000Z`);
  env.sandbox.localStorage.setItem(key, '{bad json');
  assert.strictEqual(s2.hasPlayedToday(), false);
  assert.strictEqual(s2.getStats().played, 0);

  env.sandbox.localStorage.setItem(key, JSON.stringify(updated));
  assert.strictEqual(s2.hasPlayedToday(), true);
  assert.strictEqual(s2.getTodayResult().score, 3);

  // 4. localStorage.clear() invalidates cache
  env.sandbox.localStorage.clear();
  assert.strictEqual(s2.hasPlayedToday(), false);
  assert.strictEqual(s2.getTodayStatus().status, 'unplayed');
  assert.strictEqual(s2.getStats().played, 0);

  // 5. In-progress cache shares across instances and invalidates on external setItem/removeItem
  const ipKey = `footy_v2_${gameId}_inprogress`;
  env.sandbox.localStorage.setItem(
    ipKey,
    JSON.stringify({ puzzleNum: 1000, date: TODAY, state: { step: 1 } })
  );
  env.resetCounters();
  assert.deepStrictEqual(s1.getInProgress(1000), { step: 1 });
  assert.strictEqual(env.getCounters().parseCount, 1);
  assert.deepStrictEqual(s2.getInProgress(1000), { step: 1 });
  assert.strictEqual(env.getCounters().parseCount, 1, 'Second instance hits shared ipCache');

  env.sandbox.localStorage.setItem(
    ipKey,
    JSON.stringify({ puzzleNum: 1000, date: TODAY, state: { step: 2 } })
  );
  assert.deepStrictEqual(s2.getInProgress(1000), { step: 2 });
  env.sandbox.localStorage.removeItem(ipKey);
  assert.strictEqual(s2.getInProgress(1000), null);
});

test('mutating objects returned by getStats, getLobbyState, getTodayResult, and getPuzzleResult does not corrupt cache', () => {
  const gameId = LIVE_GAME_IDS[0];
  const seedStore = createSeededStore([gameId], TODAY, 10);
  const env = createHarness({
    pathname: `/games/${gameId}.html`,
    seedStore,
    nowIso: `${TODAY}T12:00:00.000Z`,
  });

  const st = new env.FootyUI.FootyStorage(gameId);
  const stats = st.getStats();
  stats.played = 9999;
  stats.history['1000'] = { won: false, score: 0, maxScore: 5, date: TODAY };

  const lobby = st.getLobbyState();
  lobby.stats.bestStreak = 9999;
  delete lobby.stats.history['1000'];

  const todayRes = st.getTodayResult();
  todayRes.score = 0;
  todayRes.won = false;

  const puzzleRes = st.getPuzzleResult(1000);
  puzzleRes.score = 0;

  // Fresh reads must still see original cached values
  assert.strictEqual(st.getStats().played, 11);
  assert.strictEqual(st.getBestStreak(), 12);
  assert.strictEqual(st.getTodayResult().score, 5);
  assert.strictEqual(st.getTodayResult().won, true);
  assert.strictEqual(st.getPuzzleResult(1000).score, 5);
});

console.log(`\nAll ${passed} shared storage cache & single-pass tests passed!`);
