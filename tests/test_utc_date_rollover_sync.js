/**
 * tests/test_utc_date_rollover_sync.js
 * Deterministic unit tests for:
 *  - getGamePuzzleDate() UTC date derivation and explicit / window.PUZZLE_DATE overrides
 *  - FootyStorage Day D puzzle completion at 00:02 UTC preserving streak & Day D+1 unplayed status
 *  - getActiveStreak() rejecting negative day diffs (device clock behind UTC)
 *  - resetPuzzle() decrementing played/won and restoring lastPlayedDate/lastPuzzleNum from history
 *  - Cross-tab window 'storage' event invalidation of the module-level FootyStorage cache
 *  - FootyDailyProgress.startUtcCountdown() onRollover callback firing once per UTC date change
 *  - Open FootyModal refreshing its daily progress bar on 00:00 UTC rollover
 *  - FootyLobby live refresh on onRollover, pageshow (bfcache), visibilitychange, and storage events
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const I18N_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const LOBBY_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-lobby.js'), 'utf8');

function makeEl(tag = 'DIV', id = '') {
  const classes = new Set();
  const attrs = new Map();
  const listeners = {};
  const children = [];
  let htmlContent = '';
  const el = {
    tagName: String(tag).toUpperCase(),
    nodeType: 1,
    style: { cssText: '', setProperty() {} },
    dataset: {},
    children,
    parentNode: null,
    parentElement: null,
    get nextSibling() {
      const p = el.parentNode;
      if (!p || !Array.isArray(p.children)) return null;
      const idx = p.children.indexOf(el);
      return idx >= 0 && idx + 1 < p.children.length ? p.children[idx + 1] : null;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) {
        children.splice(idx, 1);
        child.parentNode = null;
        child.parentElement = null;
      }
      return child;
    },
    remove() {
      el.parentNode?.removeChild?.(el);
    },
    get innerHTML() {
      return htmlContent;
    },
    set innerHTML(v) {
      htmlContent = String(v ?? '');
      el._virtualEls = {};
    },
    textContent: '',
    href: '',
    get id() {
      return attrs.get('id') || '';
    },
    set id(v) {
      attrs.set('id', String(v));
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
      if (k === 'href') this.href = String(v);
    },
    getAttribute(k) {
      if (k === 'href') return this.href || attrs.get('href') || null;
      return attrs.has(k) ? attrs.get(k) : null;
    },
    hasAttribute(k) {
      return attrs.has(k);
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    appendChild(child) {
      if (!child) return child;
      if (child._isFragment) {
        child.children.forEach((c) => {
          c.parentNode = el;
          c.parentElement = el;
          children.push(c);
        });
      } else {
        child.parentNode = el;
        child.parentElement = el;
        children.push(child);
      }
      return child;
    },
    insertBefore(child, ref) {
      if (!child) return child;
      child.parentNode = el;
      child.parentElement = el;
      const idx = children.indexOf(ref);
      if (idx >= 0) children.splice(idx, 0, child);
      else children.push(child);
      return child;
    },
    querySelector(sel) {
      if (!sel) return null;
      if (sel === '.fa-modal-card') return children[0] || null;
      if (sel.startsWith('#')) {
        const targetId = sel.slice(1);
        for (const c of children) {
          if (c.id === targetId) return c;
          const nested = c.querySelector?.(sel);
          if (nested) return nested;
        }
        if (el.innerHTML && el.innerHTML.includes(`id="${targetId}"`)) {
          if (!el._virtualEls) el._virtualEls = {};
          if (!el._virtualEls[targetId]) el._virtualEls[targetId] = makeEl('SPAN', targetId);
          return el._virtualEls[targetId];
        }
      }
      return null;
    },
    querySelectorAll() {
      return [];
    },
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter((h) => h !== fn);
    },
    click() {
      (listeners.click || [])
        .slice()
        .forEach((fn) => fn({ target: el, currentTarget: el, preventDefault() {} }));
    },
    focus() {},
    closest() {
      return null;
    },
  };
  if (id) el.id = id;
  return el;
}

function createHarness({
  pathname = '/',
  nowIso = '2026-12-23T23:55:00.000Z',
  loadLobby = false,
  fetchImpl = null,
  serviceWorker = null,
} = {}) {
  let currentNowMs = Date.parse(nowIso);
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

  const store = new Map();
  const winListeners = {};
  const docListeners = {};
  const intervals = new Map();
  let nextIntervalId = 1;
  const elementsById = new Map();

  const registerEl = (tag, id) => {
    const el = makeEl(tag, id);
    elementsById.set(id, el);
    return el;
  };

  const body = registerEl('body', 'body');
  const modal = registerEl('div', 'result-modal');
  const modalCard = makeEl('div', 'modal-card');
  modalCard.className = 'fa-modal-card';
  modal.appendChild(modalCard);
  body.appendChild(modal);

  const grid = registerEl('div', 'games-grid');
  const strip = registerEl('section', 'fa-daily-progress-strip');
  const globalPlayed = registerEl('span', 'global-played');
  const globalWins = registerEl('span', 'global-wins');
  const globalStreak = registerEl('span', 'global-streak');
  const globalArcadeStreak = registerEl('span', 'global-arcade-streak');

  const doc = {
    readyState: 'complete',
    visibilityState: 'visible',
    body,
    documentElement: { lang: 'en', style: { setProperty() {} } },
    head: makeEl('head'),
    getElementById: (id) =>
      elementsById.get(id) || body.querySelector(`#${id}`) || strip.querySelector(`#${id}`) || null,
    createElement: (tag) => makeEl(tag),
    createDocumentFragment: () => ({
      _isFragment: true,
      children: [],
      appendChild(c) {
        this.children.push(c);
        return c;
      },
    }),
    querySelector: (sel) => (sel.startsWith('#') ? elementsById.get(sel.slice(1)) || null : null),
    querySelectorAll: () => [],
    addEventListener(type, fn) {
      if (!docListeners[type]) docListeners[type] = [];
      docListeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!docListeners[type]) return;
      docListeners[type] = docListeners[type].filter((h) => h !== fn);
    },
  };

  const sandbox = {
    console,
    Date: FakeDate,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    RegExp,
    Error,
    Promise,
    URL,
    URLSearchParams,
    JSON,
    setTimeout,
    clearTimeout,
    setInterval(fn, ms) {
      const id = nextIntervalId++;
      intervals.set(id, { fn, ms });
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
    fetch:
      fetchImpl ||
      (() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve([]),
        })),
    navigator: {
      userAgent: 'node-test',
      onLine: true,
      ...(serviceWorker ? { serviceWorker } : {}),
    },
    document: doc,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear(),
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
    location: {
      href: `https://playmaker.best${pathname}`,
      pathname,
      hostname: 'playmaker.best',
      search: '',
    },
    addEventListener(type, fn) {
      if (!winListeners[type]) winListeners[type] = [];
      winListeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!winListeners[type]) return;
      winListeners[type] = winListeners[type].filter((h) => h !== fn);
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(I18N_CODE, sandbox);
  vm.runInContext(UI_CODE, sandbox);
  if (loadLobby) {
    vm.runInContext(LOBBY_CODE, sandbox);
  }

  return {
    sandbox,
    store,
    FootyUI: sandbox.window.FootyUI,
    FootyLobby: sandbox.window.FootyLobby,
    elements: {
      grid,
      strip,
      modal,
      modalCard,
      globalPlayed,
      globalWins,
      globalStreak,
      globalArcadeStreak,
    },
    setNowIso(iso) {
      currentNowMs = Date.parse(iso);
    },
    tickIntervals() {
      for (const entry of Array.from(intervals.values())) {
        entry.fn();
      }
    },
    intervalCount() {
      return intervals.size;
    },
    dispatchWindowEvent(type, ev = {}) {
      for (const fn of [...(winListeners[type] || [])]) fn(ev);
    },
    dispatchDocEvent(type, ev = {}) {
      for (const fn of [...(docListeners[type] || [])]) fn(ev);
    },
  };
}

async function run() {
  console.log('▶ Running UTC Date Rollover & Live Sync Unit Tests...');

  // 1. getGamePuzzleDate() derivation and explicit / window.PUZZLE_DATE overrides
  {
    const env = createHarness({ nowIso: '2026-12-24T00:02:00.000Z' });
    const { getGamePuzzleDate, getGamePuzzleNum, GAMES_REGISTRY } = env.FootyUI;

    assert.strictEqual(
      getGamePuzzleDate('top_transfers', 1),
      '2026-07-27',
      'Puzzle #1 must map to exact launchDate'
    );
    assert.strictEqual(
      getGamePuzzleDate('top_transfers', 150),
      '2026-12-23',
      'top_transfers #150 must map to 2026-12-23'
    );
    assert.strictEqual(
      getGamePuzzleDate('top_transfers', 151),
      '2026-12-24',
      'top_transfers #151 must map to 2026-12-24'
    );

    // Round-trip parity with getGamePuzzleNum across all 12 games
    for (const game of GAMES_REGISTRY) {
      const pNum = getGamePuzzleNum(game.id, '2026-12-23');
      assert.ok(pNum >= 1, `${game.id} should have valid puzzleNum on 2026-12-23`);
      assert.strictEqual(
        getGamePuzzleDate(game.id, pNum),
        '2026-12-23',
        `${game.id} getGamePuzzleDate must invert getGamePuzzleNum`
      );
    }

    // Explicit puzzleDate override
    assert.strictEqual(
      getGamePuzzleDate('top_transfers', 150, '2026-12-20'),
      '2026-12-20',
      'Explicit puzzleDate string override must win'
    );
    assert.strictEqual(
      getGamePuzzleDate('top_transfers', 150, { puzzleDate: '2026-12-21' }),
      '2026-12-21',
      'Explicit { puzzleDate } override must win'
    );

    // window.PUZZLE_DATE override scoped to GAME_ID / PUZZLE_NUMBER
    env.sandbox.PUZZLE_DATE = '2026-12-22';
    env.sandbox.GAME_ID = 'top_transfers';
    env.sandbox.PUZZLE_NUMBER = 150;
    assert.strictEqual(
      getGamePuzzleDate('top_transfers', 150),
      '2026-12-22',
      'Matching window.PUZZLE_DATE override must apply'
    );
    assert.strictEqual(
      getGamePuzzleDate('top_transfers', 151),
      '2026-12-24',
      'Non-matching PUZZLE_NUMBER must ignore window.PUZZLE_DATE'
    );
    assert.strictEqual(
      getGamePuzzleDate('club_connect', 146),
      '2026-12-23',
      'Different GAME_ID must ignore window.PUZZLE_DATE'
    );
    console.log('✓ 1. getGamePuzzleDate() derives canonical UTC dates and honors scoped overrides');
  }

  // 2. Day D puzzle finished at 00:02 UTC preserves streak (5 -> 6), keeps Day D+1 unplayed, and Day D+1 win -> 7 without double-counting
  {
    const env = createHarness({
      pathname: '/games/top_transfers.html',
      nowIso: '2026-12-23T23:55:00.000Z',
    });
    const storage = new env.FootyUI.FootyStorage('top_transfers');
    env.sandbox.localStorage.setItem(
      'footy_v2_top_transfers',
      JSON.stringify({
        played: 5,
        won: 5,
        streak: 5,
        bestStreak: 5,
        lastPlayedDate: '2026-12-22',
        lastPuzzleNum: 149,
        history: {
          149: { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-22' },
        },
      })
    );

    // Start Day D puzzle #150 at 23:55 UTC
    storage.saveInProgress(150, { step: 2, lives: 4 }, false);
    assert.deepStrictEqual(storage.getInProgress(150, false), { step: 2, lives: 4 });

    // Cross 00:00 UTC to Day D+1 (2026-12-24 00:01 UTC)
    env.setNowIso('2026-12-24T00:01:00.000Z');
    assert.deepStrictEqual(
      storage.getInProgress(150, false),
      { step: 2, lives: 4 },
      'Day D in-progress state must survive 00:00 UTC for puzzle #150'
    );
    assert.strictEqual(
      storage.hasInProgressToday(),
      false,
      'Day D in-progress puzzle must not show as in-progress for Day D+1'
    );

    // Finish Day D puzzle #150 at 00:02 UTC
    env.setNowIso('2026-12-24T00:02:00.000Z');
    const dayDStats = storage.recordResult(150, true, 5, 5, false, 'win');
    assert.strictEqual(dayDStats.played, 6, 'Day D completion must increment played to 6');
    assert.strictEqual(dayDStats.won, 6, 'Day D completion must increment won to 6');
    assert.strictEqual(
      dayDStats.streak,
      6,
      'Day D completion at 00:02 UTC must increment streak 5 -> 6'
    );
    assert.strictEqual(dayDStats.bestStreak, 6);
    assert.strictEqual(
      dayDStats.lastPlayedDate,
      '2026-12-23',
      'lastPlayedDate must be anchored to Day D'
    );
    assert.strictEqual(dayDStats.lastPuzzleNum, 150);
    assert.strictEqual(
      storage.getPuzzleResult(150, false)?.date,
      '2026-12-23',
      'history[150].date must be Day D (2026-12-23)'
    );

    // Duplicate completion of puzzle #150 after midnight must not double-count
    const dupDayD = storage.recordResult(150, true, 5, 5, false, 'win');
    assert.strictEqual(
      dupDayD.played,
      6,
      'Duplicate Day D recordResult must not double-count played'
    );
    assert.strictEqual(dupDayD.won, 6, 'Duplicate Day D recordResult must not double-count won');

    // Day D+1 must remain unplayed until puzzle #151 is played
    assert.strictEqual(storage.hasPlayedToday(), false, 'Day D+1 must remain unplayed');
    assert.strictEqual(storage.getTodayResult(), null, 'getTodayResult() must be null on Day D+1');
    assert.strictEqual(
      storage.getTodayStatus().status,
      'unplayed',
      'Day D+1 status must be unplayed'
    );
    assert.strictEqual(
      storage.getPuzzleResult(151, false),
      null,
      'Puzzle #151 must not be marked played'
    );
    assert.strictEqual(storage.getStreak(), 6, 'Active streak on Day D+1 must remain 6');

    // Play and win Day D+1 puzzle #151 at 00:05 UTC
    env.setNowIso('2026-12-24T00:05:00.000Z');
    const dayD1Stats = storage.recordResult(151, true, 5, 5, false, 'win');
    assert.strictEqual(dayD1Stats.played, 7, 'Day D+1 win must increment played to 7');
    assert.strictEqual(dayD1Stats.won, 7, 'Day D+1 win must increment won to 7');
    assert.strictEqual(dayD1Stats.streak, 7, 'Day D+1 win must increment streak 6 -> 7');
    assert.strictEqual(dayD1Stats.bestStreak, 7);
    assert.strictEqual(dayD1Stats.lastPlayedDate, '2026-12-24');
    assert.strictEqual(dayD1Stats.lastPuzzleNum, 151);
    assert.strictEqual(storage.hasPlayedToday(), true, 'Day D+1 must now be played');
    assert.strictEqual(storage.getTodayStatus().status, 'won');
    console.log(
      '✓ 2. Day D puzzle finished at 00:02 UTC preserves streak (5->6->7), keeps Day D+1 unplayed, and avoids double-counting'
    );
  }

  // 3. Skewed device clock (negative utcDayDiff) returns active streak 0
  {
    const env = createHarness({ nowIso: '2026-12-23T23:00:00.000Z' });
    const storage = new env.FootyUI.FootyStorage('top_transfers');
    env.sandbox.localStorage.setItem(
      'footy_v2_top_transfers',
      JSON.stringify({
        played: 4,
        won: 4,
        streak: 4,
        bestStreak: 4,
        lastPlayedDate: '2026-12-25',
        lastPuzzleNum: 152,
        history: {
          152: { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-25' },
        },
      })
    );
    assert.strictEqual(
      storage.getStreak(),
      0,
      'getActiveStreak must return 0 when utcDayDiff(lastPlayedDate, todayStr()) is negative'
    );
    assert.strictEqual(storage.getStats().streak, 0);
    console.log('✓ 3. getActiveStreak() returns 0 for negative day diffs (skewed device clock)');
  }

  // 4. resetPuzzle() decrements played/won and restores lastPlayedDate & lastPuzzleNum from remaining daily history
  {
    const env = createHarness({ nowIso: '2026-12-24T12:00:00.000Z' });
    const storage = new env.FootyUI.FootyStorage('top_transfers');
    env.sandbox.localStorage.setItem(
      'footy_v2_top_transfers',
      JSON.stringify({
        played: 3,
        won: 2,
        streak: 1,
        bestStreak: 2,
        lastPlayedDate: '2026-12-24',
        lastPuzzleNum: 151,
        history: {
          149: { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-22' },
          150: { won: false, outcome: 'loss', score: 1, maxScore: 5, date: '2026-12-23' },
          151: { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-24' },
          bit_10: { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-24' },
        },
      })
    );

    // Resetting archive entry must not decrement daily counters or lastPlayedDate
    const afterBitReset = storage.resetPuzzle(10, true);
    assert.strictEqual(afterBitReset.played, 3);
    assert.strictEqual(afterBitReset.won, 2);
    assert.strictEqual(afterBitReset.lastPlayedDate, '2026-12-24');
    assert.strictEqual(afterBitReset.lastPuzzleNum, 151);

    // Resetting daily win #151 decrements played & won and restores #150 (2026-12-23)
    const afterWinReset = storage.resetPuzzle(151, false);
    assert.strictEqual(afterWinReset.played, 2, 'played must decrement from 3 to 2');
    assert.strictEqual(afterWinReset.won, 1, 'won must decrement from 2 to 1');
    assert.strictEqual(
      afterWinReset.lastPlayedDate,
      '2026-12-23',
      'lastPlayedDate must restore to 2026-12-23'
    );
    assert.strictEqual(afterWinReset.lastPuzzleNum, 150, 'lastPuzzleNum must restore to 150');

    // Resetting daily loss #150 decrements played only and restores #149 (2026-12-22)
    const afterLossReset = storage.resetPuzzle(150, false);
    assert.strictEqual(afterLossReset.played, 1, 'played must decrement from 2 to 1');
    assert.strictEqual(afterLossReset.won, 1, 'won must stay 1 when resetting a loss');
    assert.strictEqual(afterLossReset.lastPlayedDate, '2026-12-22');
    assert.strictEqual(afterLossReset.lastPuzzleNum, 149);

    // Resetting final daily entry sets lastPlayedDate & lastPuzzleNum to null
    const afterLastReset = storage.resetPuzzle(149, false);
    assert.strictEqual(afterLastReset.played, 0);
    assert.strictEqual(afterLastReset.won, 0);
    assert.strictEqual(afterLastReset.lastPlayedDate, null);
    assert.strictEqual(afterLastReset.lastPuzzleNum, null);
    console.log(
      '✓ 4. resetPuzzle() decrements played/won and restores prior daily lastPlayedDate & lastPuzzleNum'
    );
  }

  // 5. Cross-tab window 'storage' event invalidates FootyStorage module-level cache
  {
    const env = createHarness({ nowIso: '2026-12-24T12:00:00.000Z' });
    const storage = new env.FootyUI.FootyStorage('top_transfers');
    assert.strictEqual(storage.hasPlayedToday(), false);

    // Simulate another tab writing to localStorage and firing window 'storage'
    const key = 'footy_v2_top_transfers';
    env.store.set(
      key,
      JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: '2026-12-24',
        lastPuzzleNum: 151,
        history: {
          151: { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-24' },
        },
      })
    );
    env.dispatchWindowEvent('storage', { key });
    assert.strictEqual(
      storage.hasPlayedToday(),
      true,
      'Cross-tab storage event must expose updated state'
    );
    assert.strictEqual(storage.getTodayStatus().status, 'won');

    // Simulate another tab clearing localStorage (key: null)
    env.store.clear();
    env.dispatchWindowEvent('storage', { key: null });
    assert.strictEqual(
      storage.hasPlayedToday(),
      false,
      'storage clear event (key: null) must invalidate cache'
    );
    console.log(
      '✓ 5. window storage event invalidates FootyStorage cache for key updates and clear()'
    );
  }

  // 6. startUtcCountdown() fires onRollover once when UTC date changes between ticks
  {
    const env = createHarness({ nowIso: '2026-12-23T23:59:58.000Z' });
    const ticks = [];
    const rollovers = [];
    const stop = env.FootyUI.FootyDailyProgress.startUtcCountdown(
      (formatted) => ticks.push(formatted),
      1000,
      (nextDate, prevDate) => rollovers.push({ nextDate, prevDate })
    );

    assert.strictEqual(ticks.length, 1);
    assert.strictEqual(ticks[0], '00:00:02');
    assert.strictEqual(rollovers.length, 0);

    // Still on 2026-12-23
    env.setNowIso('2026-12-23T23:59:59.000Z');
    env.tickIntervals();
    assert.strictEqual(rollovers.length, 0, 'Must not fire onRollover before 00:00 UTC');

    // Cross midnight to 2026-12-24
    env.setNowIso('2026-12-24T00:00:01.000Z');
    env.tickIntervals();
    assert.strictEqual(rollovers.length, 1, 'Must fire onRollover once on UTC date change');
    assert.deepStrictEqual(rollovers[0], { nextDate: '2026-12-24', prevDate: '2026-12-23' });

    // Subsequent ticks on 2026-12-24 must not re-fire onRollover
    env.setNowIso('2026-12-24T00:00:02.000Z');
    env.tickIntervals();
    assert.strictEqual(rollovers.length, 1, 'Must not re-fire onRollover on same UTC date');

    stop();
    assert.strictEqual(env.intervalCount(), 0);
    console.log(
      '✓ 6. FootyDailyProgress.startUtcCountdown() fires onRollover once per UTC rollover'
    );
  }

  // 7. Open FootyModal refreshes its daily progress bar on 00:00 UTC rollover
  {
    const env = createHarness({
      pathname: '/games/top_transfers.html',
      nowIso: '2026-12-23T23:59:58.000Z',
    });
    new env.FootyUI.FootyStorage('top_transfers').recordResult(150, true, 5, 5, false, 'win');
    const modal = new env.FootyUI.FootyModal({ modalId: 'result-modal' });
    modal.show({
      gameId: 'top_transfers',
      puzzleNum: 150,
      won: true,
      score: 5,
      maxScore: 5,
      streak: 1,
    });

    const progressEl = env.elements.modalCard.querySelector('#fa-modal-daily-progress');
    assert.ok(progressEl, 'Daily progress bar must render inside result modal');
    assert.ok(
      progressEl.innerHTML.includes('1 / 14'),
      `Expected 1 / 14 before midnight, got: ${progressEl.innerHTML}`
    );

    // Cross 00:00 UTC while modal is still open
    env.setNowIso('2026-12-24T00:00:01.000Z');
    env.tickIntervals();

    assert.ok(
      progressEl.innerHTML.includes('0 / 14'),
      `Expected modal daily progress bar to refresh to 0 / 14 after rollover, got: ${progressEl.innerHTML}`
    );
    modal.hide();
    assert.strictEqual(
      env.intervalCount(),
      0,
      'modal.hide() must clean up refreshed countdown interval'
    );
    console.log(
      '✓ 7. Open FootyModal refreshes daily progress bar at 00:00 UTC without leaking intervals'
    );
  }

  // 8. FootyLobby refreshes on onRollover, pageshow (bfcache), visibilitychange, and storage events
  {
    let fetchCalls = 0;
    const sampleGames = JSON.parse(fs.readFileSync(path.join(ROOT, 'games.json'), 'utf8'));
    const env = createHarness({
      pathname: '/index.html',
      nowIso: '2026-12-23T23:59:58.000Z',
      loadLobby: true,
      fetchImpl: () => {
        fetchCalls++;
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(sampleGames),
        });
      },
    });

    // Seed 1 completed game on Day D
    new env.FootyUI.FootyStorage('top_transfers').recordResult(150, true, 5, 5, false, 'win');
    const loaded = env.FootyLobby.loadGames({ lang: 'en', gamesJsonUrl: 'games.json' });
    await loaded.refreshPromise;

    assert.strictEqual(
      fetchCalls,
      0,
      'Initial loadGames uses build-synced inline catalog without fetching games.json'
    );
    assert.ok(
      env.elements.strip.innerHTML.includes('1 / 14'),
      'Lobby strip should show 1 / 14 before midnight'
    );

    // 8a. Cross-tab storage write updates Lobby strip & global stats immediately
    new env.FootyUI.FootyStorage('club_connect').recordResult(146, true, 5, 5, false, 'win');
    env.dispatchWindowEvent('storage', { key: 'footy_v2_club_connect' });
    assert.ok(
      env.elements.strip.innerHTML.includes('2 / 14'),
      'Lobby strip must refresh to 2 / 14 on cross-tab storage event'
    );
    assert.strictEqual(env.elements.globalPlayed.textContent, 2);

    // 8b. bfcache pageshow restore picks up new play written while away
    new env.FootyUI.FootyStorage('top_scorers').recordResult(150, true, 10, 10, false, 'win');
    env.dispatchWindowEvent('pageshow', { persisted: true });
    assert.ok(
      env.elements.strip.innerHTML.includes('3 / 14'),
      'Lobby strip must refresh to 3 / 14 on pageshow (persisted: true)'
    );
    assert.strictEqual(env.elements.globalPlayed.textContent, 3);

    // 8c. visibilitychange hidden -> visible picks up new play
    env.sandbox.document.visibilityState = 'hidden';
    env.dispatchDocEvent('visibilitychange');
    new env.FootyUI.FootyStorage('player_chain').recordResult(104, true, 5, 5, false, 'win');
    env.sandbox.document.visibilityState = 'visible';
    env.dispatchDocEvent('visibilitychange');
    assert.ok(
      env.elements.strip.innerHTML.includes('4 / 14'),
      'Lobby strip must refresh to 4 / 14 on visibilitychange return'
    );

    // 8d. 00:00 UTC rollover triggers onRollover -> re-fetches games.json & resets strip to 0 / 14
    const fetchesBeforeRollover = fetchCalls;
    env.setNowIso('2026-12-24T00:00:01.000Z');
    env.tickIntervals();
    await new Promise((r) => setTimeout(r, 10));

    assert.ok(
      fetchCalls > fetchesBeforeRollover,
      '00:00 UTC rollover must trigger fresh games.json fetch'
    );
    assert.ok(
      env.elements.strip.innerHTML.includes('0 / 14'),
      `Lobby strip must refresh to 0 / 14 after 00:00 UTC rollover, got: ${env.elements.strip.innerHTML}`
    );

    // 8e. Save Offline pill is manual opt-in (zero auto-prefetch on boot), stays ready across
    //     00:00 UTC rollover within the same release, preserves cross-tab ready state,
    //     blocks duplicate clicks while saving/ready, and resets on asset version bump
    {
      const swMessages = [];
      const swListeners = [];
      let autoReply = false;
      const dispatchSwMessage = (data) => {
        swListeners.slice().forEach((fn) => fn({ data }));
      };
      const mockSw = {
        controller: null,
        register: () => Promise.resolve({}),
        addEventListener(type, fn) {
          if (type === 'message') swListeners.push(fn);
        },
        ready: Promise.resolve({
          active: {
            postMessage(msg) {
              swMessages.push(msg);
              if (autoReply && msg?.type === 'CACHE_DAILY_PACK') {
                dispatchSwMessage({
                  type: 'DAILY_PACK_STATUS',
                  ready: true,
                  dateKey: msg.dateKey,
                });
              }
            },
          },
        }),
      };

      const offlineEnv = createHarness({
        pathname: '/index.html',
        nowIso: '2026-12-23T23:59:58.000Z',
        loadLobby: true,
        serviceWorker: mockSw,
        fetchImpl: () =>
          Promise.resolve({
            ok: true,
            json: () => Promise.resolve(sampleGames),
          }),
      });
      offlineEnv.sandbox.document.scripts = [
        { getAttribute: (attr) => (attr === 'src' ? '/games/footy-ui.min.js?v=79' : null) },
      ];
      offlineEnv.sandbox.requestIdleCallback = (cb) => cb();

      const offlineLoaded = offlineEnv.FootyLobby.loadGames({
        lang: 'en',
        gamesJsonUrl: 'games.json',
      });
      await offlineLoaded.refreshPromise;
      await new Promise((r) => setTimeout(r, 15));

      assert.strictEqual(
        swMessages.length,
        0,
        'Lobby boot must send zero automatic CACHE_DAILY_PACK messages before user opt-in'
      );
      const dayDPill = offlineEnv.elements.strip.querySelector('#fa-hub-offline-pill');
      assert.strictEqual(
        dayDPill.getAttribute('data-offline-state'),
        'save',
        'Initial pill must render in save state before user clicks Save Offline'
      );
      assert.ok(dayDPill.innerHTML.includes('Save Offline'));

      // Manual click transitions to saving and posts CACHE_DAILY_PACK
      dayDPill.click();
      await new Promise((r) => setTimeout(r, 15));
      assert.strictEqual(
        swMessages.length,
        1,
        'Manual click on #fa-hub-offline-pill must post CACHE_DAILY_PACK once'
      );
      assert.strictEqual(swMessages[0].type, 'CACHE_DAILY_PACK');
      assert.strictEqual(swMessages[0].dateKey, '2026-12-23');
      assert.strictEqual(
        dayDPill.getAttribute('data-offline-state'),
        'saving',
        'Pill must transition to saving while CACHE_DAILY_PACK is in flight'
      );

      // Duplicate click during saving must be blocked
      dayDPill.click();
      await new Promise((r) => setTimeout(r, 10));
      assert.strictEqual(swMessages.length, 1, 'Duplicate click while saving must be blocked');

      // Service worker replies ready -> pill updates to Offline Ready and stores per-locale UTC-date-keyed stamp
      dispatchSwMessage({
        type: 'DAILY_PACK_STATUS',
        ready: true,
        dateKey: '2026-12-23',
      });
      assert.strictEqual(
        dayDPill.getAttribute('data-offline-state'),
        'ready',
        'Day D pill must be ready after DAILY_PACK_STATUS'
      );
      assert.ok(dayDPill.innerHTML.includes('Offline Ready'));
      assert.deepStrictEqual(
        JSON.parse(offlineEnv.store.get('footy_offline_pack_v1')),
        { en: 'en|79|2026-12-23' },
        'localStorage pack stamp must be a per-locale JSON map keyed by locale, asset version, and UTC date'
      );

      // Click while ready on the same UTC day must remain a no-op
      dayDPill.click();
      await new Promise((r) => setTimeout(r, 10));
      assert.strictEqual(swMessages.length, 1, 'Click when ready must not re-post');

      // Rollover to Day D+1 (2026-12-24) within same release -> pill resets to Save Offline with zero background downloads
      offlineEnv.setNowIso('2026-12-24T00:00:01.000Z');
      offlineEnv.tickIntervals();
      await new Promise((r) => setTimeout(r, 15));

      assert.strictEqual(
        swMessages.length,
        1,
        'UTC midnight rollover within the same release must not trigger background CACHE_DAILY_PACK'
      );
      assert.ok(
        offlineEnv.elements.strip.innerHTML.includes('data-offline-state="save"') &&
          offlineEnv.elements.strip.innerHTML.includes('Save Offline'),
        'Post-rollover strip must reset to Save Offline after UTC midnight even with the same ASSET_VERSION'
      );

      const dayD1Pill = offlineEnv.elements.strip.querySelector('#fa-hub-offline-pill');
      autoReply = true;
      dayD1Pill.click();
      await new Promise((r) => setTimeout(r, 15));
      assert.strictEqual(
        swMessages.length,
        2,
        'Click after UTC rollover must dispatch a new CACHE_DAILY_PACK'
      );
      assert.strictEqual(
        swMessages[1].dateKey,
        '2026-12-24',
        'Post-rollover CACHE_DAILY_PACK must carry the new UTC dateKey'
      );
      assert.deepStrictEqual(
        JSON.parse(offlineEnv.store.get('footy_offline_pack_v1')),
        { en: 'en|79|2026-12-24' },
        'localStorage pack stamp must update to Day D+1 UTC date (en|79|2026-12-24)'
      );
      autoReply = false;

      // Asset version bump (v=79 -> v=80) invalidates footy_offline_pack_v1 and resets pill to save
      offlineEnv.sandbox.document.scripts = [
        { getAttribute: (attr) => (attr === 'src' ? '/games/footy-ui.min.js?v=80' : null) },
      ];
      offlineEnv.setNowIso('2026-12-25T00:00:01.000Z');
      offlineEnv.tickIntervals();
      await new Promise((r) => setTimeout(r, 15));

      assert.ok(
        offlineEnv.elements.strip.innerHTML.includes('data-offline-state="save"') &&
          offlineEnv.elements.strip.innerHTML.includes('Save Offline'),
        'Incrementing asset version must invalidate footy_offline_pack_v1 and reset pill to Save Offline'
      );
      assert.strictEqual(
        swMessages.length,
        2,
        'Asset version invalidation must not auto-prefetch before user clicks'
      );

      const bumpedPill = offlineEnv.elements.strip.querySelector('#fa-hub-offline-pill');
      autoReply = true;
      bumpedPill.click();
      await new Promise((r) => setTimeout(r, 15));
      assert.strictEqual(
        swMessages.length,
        3,
        'Manual click after asset version bump must post CACHE_DAILY_PACK'
      );
      assert.deepStrictEqual(
        JSON.parse(offlineEnv.store.get('footy_offline_pack_v1')),
        { en: 'en|80|2026-12-25' },
        'localStorage pack stamp must update to the new release version and UTC date (en|80|2026-12-25)'
      );

      // Legacy scalar stamp without UTC date is parsed safely and treated as stale
      offlineEnv.sandbox.document.scripts = [
        { getAttribute: (attr) => (attr === 'src' ? '/games/footy-ui.min.js?v=81' : null) },
      ];
      offlineEnv.store.set('footy_offline_pack_v1', 'en|81');
      offlineEnv.sandbox.document.visibilityState = 'hidden';
      offlineEnv.dispatchDocEvent('visibilitychange');
      offlineEnv.setNowIso('2026-12-26T00:00:01.000Z');
      offlineEnv.sandbox.document.visibilityState = 'visible';
      offlineEnv.dispatchDocEvent('visibilitychange');
      await new Promise((r) => setTimeout(r, 15));
      assert.ok(
        offlineEnv.elements.strip.innerHTML.includes('data-offline-state="save"') &&
          offlineEnv.elements.strip.innerHTML.includes('Save Offline'),
        'Legacy scalar footy_offline_pack_v1 without UTC date must be treated as stale'
      );

      // Cross-tab pre-cached map for v=81 on 2026-12-26: visibility refresh picks up ready state
      offlineEnv.store.set('footy_offline_pack_v1', JSON.stringify({ en: 'en|81|2026-12-26' }));
      offlineEnv.sandbox.document.visibilityState = 'hidden';
      offlineEnv.dispatchDocEvent('visibilitychange');
      offlineEnv.sandbox.document.visibilityState = 'visible';
      offlineEnv.dispatchDocEvent('visibilitychange');
      await new Promise((r) => setTimeout(r, 15));
      assert.ok(
        offlineEnv.elements.strip.innerHTML.includes('data-offline-state="ready"') &&
          offlineEnv.elements.strip.innerHTML.includes('Offline Ready'),
        'Cross-tab per-locale UTC-date pack stamp must render Offline Ready'
      );

      // Bilingual locale isolation: saving ES pack after EN pack preserves both stamps in footy_offline_pack_v1
      const esSwMessages = [];
      const esSwListeners = [];
      const esEnv = createHarness({
        pathname: '/es/',
        nowIso: '2026-12-26T12:00:00.000Z',
        loadLobby: true,
        fetchImpl: async () => ({ ok: true, status: 200, json: async () => [] }),
      });
      esEnv.store.set('footy_offline_pack_v1', offlineEnv.store.get('footy_offline_pack_v1'));
      esEnv.sandbox.document.scripts = [
        { getAttribute: (attr) => (attr === 'src' ? '/games/footy-ui.min.js?v=81' : null) },
      ];
      const esWorker = {
        postMessage(msg) {
          esSwMessages.push(msg);
          esSwListeners.forEach((fn) =>
            fn({ data: { type: 'DAILY_PACK_STATUS', ready: true, dateKey: msg.dateKey } })
          );
        },
      };
      esEnv.sandbox.navigator = {
        serviceWorker: {
          ready: Promise.resolve({ active: esWorker }),
          controller: esWorker,
          addEventListener(type, fn) {
            if (type === 'message') esSwListeners.push(fn);
          },
        },
        onLine: true,
        connection: { saveData: false, effectiveType: '4g' },
      };
      esEnv.sandbox.window.navigator = esEnv.sandbox.navigator;
      const esLoaded = esEnv.FootyLobby.loadGames({ lang: 'es', gamesJsonUrl: '../games.json' });
      await esLoaded.refreshPromise;
      await new Promise((r) => setTimeout(r, 15));
      const esPill = esEnv.elements.strip.querySelector('#fa-hub-offline-pill');
      assert.strictEqual(
        esPill.getAttribute('data-offline-state'),
        'save',
        'ES pill must start as save when only EN pack was saved'
      );
      esPill.click();
      await new Promise((r) => setTimeout(r, 15));
      assert.strictEqual(esSwMessages.length, 1);
      assert.deepStrictEqual(
        JSON.parse(esEnv.store.get('footy_offline_pack_v1')),
        { en: 'en|81|2026-12-26', es: 'es|81|2026-12-26' },
        'Saving ES pack after EN pack must preserve both EN and ES locale stamps in footy_offline_pack_v1'
      );
      // Sync shared storage back to EN lobby on the same UTC day -> EN stays ready
      offlineEnv.store.set('footy_offline_pack_v1', esEnv.store.get('footy_offline_pack_v1'));
      offlineEnv.sandbox.document.visibilityState = 'hidden';
      offlineEnv.dispatchDocEvent('visibilitychange');
      offlineEnv.sandbox.document.visibilityState = 'visible';
      offlineEnv.dispatchDocEvent('visibilitychange');
      await new Promise((r) => setTimeout(r, 15));
      assert.ok(
        offlineEnv.elements.strip.innerHTML.includes('data-offline-state="ready"') &&
          offlineEnv.elements.strip.innerHTML.includes('Offline Ready'),
        'Returning to EN lobby on the same UTC day after saving ES pack must keep EN Offline Ready'
      );
    }
    console.log(
      '✓ 8. FootyLobby refreshes strip, cards, stats, offline pack state, and games.json on storage, pageshow, visibilitychange, and 00:00 UTC rollover'
    );
  }

  // ── 9. Offline pack lifecycle across UTC midnight rollover + release bump telemetry ───────
  {
    const trackedEvents = [];
    const swMessages = [];
    const swMessageListeners = [];
    const mockWorker = {
      state: 'activated',
      postMessage(msg) {
        swMessages.push(msg);
      },
    };

    const env = createHarness({
      pathname: '/',
      nowIso: '2026-12-23T23:59:58.000Z',
      loadLobby: true,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => [],
      }),
    });

    // Wire FootyUI.trackEvent spy and mock navigator.serviceWorker on normal 4g connection
    env.FootyUI.trackEvent = (name, params) => trackedEvents.push({ name, params });
    env.sandbox.document.scripts = [
      { getAttribute: (attr) => (attr === 'src' ? '/games/footy-ui.min.js?v=79' : null) },
    ];
    env.sandbox.navigator = {
      serviceWorker: {
        controller: mockWorker,
        ready: Promise.resolve({ active: mockWorker }),
        addEventListener(type, fn) {
          if (type === 'message') swMessageListeners.push(fn);
        },
      },
      connection: { saveData: false, effectiveType: '4g' },
    };
    env.sandbox.window.navigator = env.sandbox.navigator;

    // Make virtual #fa-hub-offline-pill clickable in makeEl
    const origQuerySelector = env.elements.strip.querySelector.bind(env.elements.strip);
    let lastPillEl = null;
    env.elements.strip.querySelector = (sel) => {
      const el = origQuerySelector(sel);
      if (sel === '#fa-hub-offline-pill' && el) {
        lastPillEl = el;
        if (!el._faClickBound) {
          el._faClickBound = true;
          const origAdd = el.addEventListener.bind(el);
          const clickHandlers = [];
          el.addEventListener = (t, fn) => {
            if (t === 'click') clickHandlers.push(fn);
            origAdd(t, fn);
          };
          el.click = () => clickHandlers.forEach((fn) => fn({ target: el }));
        }
      }
      return el;
    };

    const loaded = env.FootyLobby.loadGames({ lang: 'en', gamesJsonUrl: 'games.json' });
    await loaded.refreshPromise;
    await new Promise((r) => setTimeout(r, 10));

    assert.strictEqual(
      swMessageListeners.length,
      1,
      'scheduleDailyOfflinePrefetch must register exactly 1 SW message listener'
    );
    assert.strictEqual(
      swMessages.length,
      0,
      'Normal 4g lobby boot must send zero automatic CACHE_DAILY_PACK messages'
    );
    assert.ok(lastPillEl, '#fa-hub-offline-pill must be rendered');

    // Day 1 manual save click -> Saving... -> DAILY_PACK_STATUS -> Offline Ready
    lastPillEl.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(swMessages.length, 1);
    assert.strictEqual(swMessages[0].type, 'CACHE_DAILY_PACK');
    assert.strictEqual(swMessages[0].dateKey, '2026-12-23');
    assert.strictEqual(trackedEvents.filter((e) => e.name === 'offline_pack_save_click').length, 1);

    swMessageListeners.forEach((fn) =>
      fn({
        data: {
          type: 'DAILY_PACK_STATUS',
          cachedCount: swMessages[0].urls.length,
          totalCount: swMessages[0].urls.length,
          ready: true,
          dateKey: '2026-12-23',
        },
      })
    );
    const day1Ready = trackedEvents.filter((e) => e.name === 'offline_pack_ready');
    assert.strictEqual(day1Ready.length, 1);
    assert.strictEqual(day1Ready[0].params.ready, true);
    assert.strictEqual(day1Ready[0].params.cached_count, swMessages[0].urls.length);
    assert.strictEqual(day1Ready[0].params.total_count, swMessages[0].urls.length);
    assert.strictEqual(day1Ready[0].params.date_key, '2026-12-23');
    assert.strictEqual(day1Ready[0].params.trigger_source, 'manual');

    // Simulate UTC midnight rollover to 2026-12-24 within same release (v=79)
    env.elements.strip._virtualEls = {};
    env.setNowIso('2026-12-24T00:00:02.000Z');
    env.tickIntervals();
    await new Promise((r) => setTimeout(r, 10));

    assert.strictEqual(
      swMessageListeners.length,
      1,
      'handleRollover must NOT register duplicate SW message listeners'
    );
    assert.strictEqual(
      swMessages.length,
      1,
      'handleRollover must NOT trigger background CACHE_DAILY_PACK downloads'
    );
    assert.ok(
      env.elements.strip.innerHTML.includes('data-offline-state="save"'),
      'After UTC rollover within the same release, offline pill must reset to Save Offline'
    );

    // Day 2 manual click refreshes pack for 2026-12-24
    lastPillEl.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(
      swMessages.length,
      2,
      'Manual click after UTC midnight rollover must post CACHE_DAILY_PACK for the new UTC date'
    );
    assert.strictEqual(swMessages[1].dateKey, '2026-12-24');
    assert.strictEqual(
      trackedEvents.filter((e) => e.name === 'offline_pack_save_click').length,
      2,
      'Manual click after UTC rollover must emit offline_pack_save_click'
    );

    swMessageListeners.forEach((fn) =>
      fn({
        data: {
          type: 'DAILY_PACK_STATUS',
          cachedCount: swMessages[1].urls.length,
          totalCount: swMessages[1].urls.length,
          ready: true,
          dateKey: '2026-12-24',
        },
      })
    );
    const day2Ready = trackedEvents.filter(
      (e) => e.name === 'offline_pack_ready' && e.params.date_key === '2026-12-24'
    );
    assert.strictEqual(day2Ready.length, 1);
    assert.strictEqual(day2Ready[0].params.ready, true);
    assert.strictEqual(day2Ready[0].params.trigger_source, 'manual');

    // Simulate new release (v=80) -> pill resets to Save Offline and manual click re-caches
    env.elements.strip._virtualEls = {};
    env.sandbox.document.scripts = [
      { getAttribute: (attr) => (attr === 'src' ? '/games/footy-ui.min.js?v=80' : null) },
    ];
    env.setNowIso('2026-12-25T00:00:02.000Z');
    env.tickIntervals();
    await new Promise((r) => setTimeout(r, 10));

    assert.ok(
      env.elements.strip.innerHTML.includes('data-offline-state="save"'),
      'After asset version bump, offline pill must reset to Save Offline'
    );

    lastPillEl.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(
      swMessages.length,
      3,
      'Manual click after asset version bump must post CACHE_DAILY_PACK for the new release'
    );
    assert.strictEqual(swMessages[2].dateKey, '2026-12-25');
    assert.strictEqual(
      trackedEvents.filter((e) => e.name === 'offline_pack_save_click').length,
      3,
      'Manual click after release bump must emit offline_pack_save_click'
    );

    // Deliver DAILY_PACK_STATUS for new release
    swMessageListeners.forEach((fn) =>
      fn({
        data: {
          type: 'DAILY_PACK_STATUS',
          cachedCount: swMessages[2].urls.length,
          totalCount: swMessages[2].urls.length,
          ready: true,
          dateKey: '2026-12-25',
        },
      })
    );
    const release2Ready = trackedEvents.filter(
      (e) => e.name === 'offline_pack_ready' && e.params.date_key === '2026-12-25'
    );
    assert.strictEqual(release2Ready.length, 1);
    assert.strictEqual(release2Ready[0].params.ready, true);
    assert.strictEqual(release2Ready[0].params.trigger_source, 'manual');

    console.log(
      '✓ 9. Offline pack stays manual-only on boot, resets on UTC rollover and version bump, and emits offline_pack_save_click + offline_pack_ready'
    );
  }

  // 10. 4-day-old suspended tab with window.PUZZLE_DATE records under historical date and leaves hasPlayedToday() false
  {
    const env = createHarness({
      pathname: '/games/top_transfers.html',
      nowIso: '2026-12-24T10:00:00.000Z',
    });
    env.sandbox.window.GAME_ID = 'top_transfers';
    env.sandbox.window.PUZZLE_NUMBER = 151;
    env.sandbox.window.PUZZLE_DATE = '2026-12-20';
    const st = new env.FootyUI.FootyStorage('top_transfers');
    st.recordResult(151, true, 5, 5, false, 'win');

    const raw = JSON.parse(env.sandbox.localStorage.getItem('footy_v2_top_transfers'));
    assert.strictEqual(
      raw.history['151'].date,
      '2026-12-20',
      '4-day-old suspended tab with window.PUZZLE_DATE must record under stamped historical date'
    );
    assert.strictEqual(
      st.hasPlayedToday(),
      false,
      'Completing a 4-day-old suspended tab must leave hasPlayedToday() === false'
    );
    console.log(
      '✓ 10. 4-day-old suspended tab honors window.PUZZLE_DATE and leaves hasPlayedToday() false'
    );
  }

  // 11. Shared rollover banner appears on 00:00 UTC rollover and visibilitychange, dismisses cleanly, and is suppressed on archive/league routes
  {
    const env = createHarness({
      pathname: '/games/top_transfers.html',
      nowIso: '2026-12-23T23:59:58.000Z',
    });
    env.sandbox.window.PUZZLE_DATE = '2026-12-23';
    let refreshClicks = 0;
    const stopBanner = env.FootyUI.FootyDailyProgress.initRolloverBanner({
      container: env.sandbox.document.body,
      onRefresh: () => {
        refreshClicks++;
      },
    });
    assert.strictEqual(
      env.sandbox.document.body.querySelector('#fa-daily-rollover-banner'),
      null,
      'Rollover banner must not show before 00:00 UTC'
    );

    // Cross 00:00 UTC and tick interval
    env.setNowIso('2026-12-24T00:00:01.000Z');
    env.tickIntervals();
    const banner = env.sandbox.document.body.querySelector('#fa-daily-rollover-banner');
    assert.ok(banner, 'Rollover banner must appear on live game page after 00:00 UTC');
    assert.strictEqual(banner.getAttribute('data-stamped-date'), '2026-12-23');
    assert.strictEqual(banner.getAttribute('data-live-date'), '2026-12-24');

    // Clicking refresh button triggers callback without automatic reload
    assert.strictEqual(refreshClicks, 0, 'Must never auto-reload mid-game');
    const refreshBtn = banner.querySelector('#fa-rollover-refresh-btn');
    assert.ok(refreshBtn, 'Rollover banner must include refresh button');
    refreshBtn.click();
    assert.strictEqual(refreshClicks, 1, 'Clicking refresh CTA must trigger reload handler');

    // Archive route (_d1.html) must suppress rollover banner
    const archiveEnv = createHarness({
      pathname: '/games/top_transfers_d1.html',
      nowIso: '2026-12-24T00:05:00.000Z',
    });
    archiveEnv.sandbox.window.PUZZLE_DATE = '2026-12-23';
    const stopArchive = archiveEnv.FootyUI.FootyDailyProgress.initRolloverBanner({
      container: archiveEnv.sandbox.document.body,
    });
    assert.strictEqual(
      archiveEnv.sandbox.document.body.querySelector('#fa-daily-rollover-banner'),
      null,
      'Archive _d{N}.html pages must never show rollover banner'
    );
    stopArchive();

    // Permalink routes (_pN.html) across EN, ES, and PT must suppress rollover banner
    for (const permalinkPath of [
      '/games/top_transfers_p12.html',
      '/es/games/top_transfers_p12.html',
      '/pt/games/top_transfers_p12.html',
    ]) {
      const pEnv = createHarness({
        pathname: permalinkPath,
        nowIso: '2026-12-24T00:05:00.000Z',
      });
      pEnv.sandbox.window.PUZZLE_DATE = '2026-12-23';
      assert.strictEqual(
        pEnv.FootyUI.FootyDailyProgress.isLiveDailyGameRoute(),
        false,
        `isLiveDailyGameRoute() must return false for ${permalinkPath}`
      );
      const stopPermalink = pEnv.FootyUI.FootyDailyProgress.initRolloverBanner({
        container: pEnv.sandbox.document.body,
      });
      assert.strictEqual(
        pEnv.sandbox.document.body.querySelector('#fa-daily-rollover-banner'),
        null,
        `Permalink route ${permalinkPath} must never mount rollover banner`
      );
      stopPermalink();
    }

    // Offline suppression, online recovery, offline removal, refresh guard, dismissed state, and stop() cleanup
    {
      const offEnv = createHarness({
        pathname: '/games/top_transfers.html',
        nowIso: '2026-12-24T00:05:00.000Z',
      });
      offEnv.sandbox.window.PUZZLE_DATE = '2026-12-23';
      offEnv.sandbox.navigator.onLine = false;
      let offlineRefreshCalls = 0;
      let reloadCalls = 0;
      offEnv.sandbox.location.reload = () => {
        reloadCalls++;
      };
      const stopOffline = offEnv.FootyUI.FootyDailyProgress.initRolloverBanner({
        container: offEnv.sandbox.document.body,
        onRefresh: () => {
          offlineRefreshCalls++;
        },
      });
      assert.strictEqual(
        offEnv.sandbox.document.body.querySelector('#fa-daily-rollover-banner'),
        null,
        'Offline stale live daily route must not mount rollover banner'
      );

      // Reconnecting via window online event mounts banner cleanly
      offEnv.sandbox.navigator.onLine = true;
      offEnv.dispatchWindowEvent('online');
      const recoveredBanner = offEnv.sandbox.document.body.querySelector(
        '#fa-daily-rollover-banner'
      );
      assert.ok(
        recoveredBanner,
        'Dispatching window online with navigator.onLine === true must mount rollover banner'
      );

      // Clicking refresh while offline removes banner and skips reload/onRefresh
      offEnv.sandbox.navigator.onLine = false;
      recoveredBanner.querySelector('#fa-rollover-refresh-btn').click();
      assert.strictEqual(
        offlineRefreshCalls,
        0,
        'Refresh click while offline must not invoke onRefresh'
      );
      assert.strictEqual(
        reloadCalls,
        0,
        'Refresh click while offline must not invoke window.location.reload()'
      );
      assert.strictEqual(
        offEnv.sandbox.document.body.querySelector('#fa-daily-rollover-banner'),
        null,
        'Refresh click while offline must remove the banner'
      );

      // Going online again remounts banner, and offline event removes visible banner
      offEnv.sandbox.navigator.onLine = true;
      offEnv.dispatchWindowEvent('online');
      const liveBanner = offEnv.sandbox.document.body.querySelector('#fa-daily-rollover-banner');
      assert.ok(liveBanner, 'Re-dispatching online must remount banner when not dismissed');
      offEnv.sandbox.navigator.onLine = false;
      offEnv.dispatchWindowEvent('offline');
      assert.strictEqual(
        offEnv.sandbox.document.body.querySelector('#fa-daily-rollover-banner'),
        null,
        'Dispatching window offline must immediately remove visible rollover banner'
      );

      // Online again mounts banner; refresh works when online; dismiss persists across offline -> online
      offEnv.sandbox.navigator.onLine = true;
      offEnv.dispatchWindowEvent('online');
      const bannerForActions = offEnv.sandbox.document.body.querySelector(
        '#fa-daily-rollover-banner'
      );
      assert.ok(bannerForActions, 'Banner must remount on online after offline removal');
      bannerForActions.querySelector('#fa-rollover-refresh-btn').click();
      assert.strictEqual(
        offlineRefreshCalls,
        1,
        'Refresh click while online must invoke onRefresh'
      );
      bannerForActions.querySelector('#fa-rollover-dismiss-btn').click();
      assert.strictEqual(
        offEnv.sandbox.document.body.querySelector('#fa-daily-rollover-banner'),
        null,
        'Dismiss click must remove rollover banner'
      );

      // Dismissed banner must stay hidden across offline -> online for the same UTC day
      offEnv.sandbox.navigator.onLine = false;
      offEnv.dispatchWindowEvent('offline');
      offEnv.sandbox.navigator.onLine = true;
      offEnv.dispatchWindowEvent('online');
      assert.strictEqual(
        offEnv.sandbox.document.body.querySelector('#fa-daily-rollover-banner'),
        null,
        'dismissedForDate must be preserved across offline -> online transitions for the same UTC day'
      );

      // Calling stop() must remove online and offline listeners cleanly
      stopOffline();
      offEnv.setNowIso('2026-12-25T00:05:00.000Z');
      offEnv.dispatchWindowEvent('online');
      assert.strictEqual(
        offEnv.sandbox.document.body.querySelector('#fa-daily-rollover-banner'),
        null,
        'stop() must remove online listener so subsequent online events do not mount banner'
      );
    }

    // League pack route (?league=premier_league) must suppress rollover banner
    const leagueEnv = createHarness({
      pathname: '/games/top_transfers.html',
      nowIso: '2026-12-24T00:05:00.000Z',
    });
    leagueEnv.sandbox.window.location.search = '?league=premier_league';
    leagueEnv.sandbox.window.PUZZLE_DATE = '2026-12-23';
    const stopLeague = leagueEnv.FootyUI.FootyDailyProgress.initRolloverBanner({
      container: leagueEnv.sandbox.document.body,
    });
    assert.strictEqual(
      leagueEnv.sandbox.document.body.querySelector('#fa-daily-rollover-banner'),
      null,
      'League pack pages must never show rollover banner'
    );
    stopLeague();

    // Pass-and-Play route (?mode=pass-and-play) must suppress rollover banner
    const pnpEnv = createHarness({
      pathname: '/games/more_or_less.html',
      nowIso: '2026-12-24T00:05:00.000Z',
    });
    pnpEnv.sandbox.window.location.search = '?mode=pass-and-play';
    pnpEnv.sandbox.window.PUZZLE_DATE = '2026-12-23';
    const stopPnp = pnpEnv.FootyUI.FootyDailyProgress.initRolloverBanner({
      container: pnpEnv.sandbox.document.body,
    });
    assert.strictEqual(
      pnpEnv.sandbox.document.body.querySelector('#fa-daily-rollover-banner'),
      null,
      'Pass-and-Play pages must never show rollover banner'
    );
    stopPnp();
    stopBanner();

    // visibilitychange on a stale tab must show rollover banner immediately
    const visEnv = createHarness({
      pathname: '/games/top_transfers.html',
      nowIso: '2026-12-23T12:00:00.000Z',
    });
    visEnv.sandbox.window.PUZZLE_DATE = '2026-12-23';
    const stopVis = visEnv.FootyUI.FootyDailyProgress.initRolloverBanner({
      container: visEnv.sandbox.document.body,
    });
    assert.strictEqual(
      visEnv.sandbox.document.body.querySelector('#fa-daily-rollover-banner'),
      null
    );
    visEnv.setNowIso('2026-12-27T08:00:00.000Z');
    visEnv.sandbox.document.visibilityState = 'visible';
    visEnv.dispatchDocEvent('visibilitychange');
    assert.ok(
      visEnv.sandbox.document.body.querySelector('#fa-daily-rollover-banner'),
      'visibilitychange returning to a 4-day-old stale tab must show rollover banner'
    );
    stopVis();

    console.log(
      '✓ 11. Rollover banner triggers on 00:00 UTC + visibilitychange and stays excluded on archive/league pages'
    );
  }

  // 12. Open Result Modal un-hides activeGameId, refreshes #modal-arcade-streak-row, and surfaces refresh button at 00:00 UTC
  {
    const env = createHarness({
      pathname: '/games/top_transfers.html',
      nowIso: '2026-12-23T23:59:58.000Z',
    });
    new env.FootyUI.FootyStorage('top_transfers').recordResult(150, true, 5, 5, false, 'win');
    const modal = new env.FootyUI.FootyModal({ modalId: 'result-modal' });
    modal.show({
      gameId: 'top_transfers',
      puzzleNum: 150,
      won: true,
      score: 5,
      maxScore: 5,
      streak: 1,
    });

    const progressEl = env.elements.modalCard.querySelector('#fa-modal-daily-progress');
    assert.ok(progressEl.innerHTML.includes('1 / 14'));
    assert.strictEqual(
      progressEl.innerHTML.includes('fa-modal-rollover-refresh-btn'),
      false,
      'Refresh button must not show before midnight rollover'
    );

    // Cross 00:00 UTC while modal is open
    env.setNowIso('2026-12-24T00:00:01.000Z');
    env.tickIntervals();

    assert.ok(progressEl.innerHTML.includes('0 / 14'));
    assert.ok(
      progressEl.innerHTML.includes('id="fa-modal-rollover-refresh-btn"'),
      'Result Modal must surface #fa-modal-rollover-refresh-btn after 00:00 UTC rollover'
    );
    const arcadeRow = env.elements.modalCard.querySelector('#modal-arcade-streak-row');
    assert.ok(
      arcadeRow && arcadeRow.innerHTML.includes('modal-arcade-streak-val'),
      'Result Modal must refresh #modal-arcade-streak-row after 00:00 UTC rollover'
    );
    modal.hide();
    console.log(
      '✓ 12. Open Result Modal refreshes #modal-arcade-streak-row and surfaces refresh CTA at 00:00 UTC'
    );
  }

  // 13. Open Lobby and Game Stats Modals re-render daily progress and streak state at 00:00 UTC
  {
    const env = createHarness({
      pathname: '/index.html',
      nowIso: '2026-12-23T23:59:58.000Z',
    });
    // Seed 3-day streak ending 2026-12-23
    env.sandbox.localStorage.setItem(
      'footy_v2_top_transfers',
      JSON.stringify({
        played: 3,
        won: 3,
        streak: 3,
        bestStreak: 3,
        lastPlayedDate: '2026-12-23',
        lastPuzzleNum: 150,
        history: {
          148: { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-21' },
          149: { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-22' },
          150: { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-23' },
        },
      })
    );
    env.sandbox.localStorage.setItem(
      'footy_v2_arcade_streak',
      JSON.stringify({
        version: 1,
        current: 3,
        best: 3,
        freezes: 0,
        lastPlayedDate: '2026-12-23',
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: [],
      })
    );

    // 13a. Lobby Stats Modal
    env.FootyUI.openStatsModal('lobby');
    const statsModal = env.sandbox.document.body.querySelector('#stats-modal');
    assert.ok(statsModal, 'Stats modal must be mounted');
    assert.strictEqual(
      statsModal.innerHTML.includes('id="stats-streak-risk-banner"'),
      false,
      'At-risk banner must not show before midnight when played today'
    );

    env.setNowIso('2026-12-24T00:00:02.000Z');
    env.tickIntervals();
    assert.ok(
      statsModal.innerHTML.includes('id="stats-streak-risk-banner"'),
      'Lobby Stats Modal must re-render and show at-risk streak banner after 00:00 UTC rollover'
    );
    env.FootyUI.closeStatsModal();

    // 13b. Single-game Stats Modal
    env.setNowIso('2026-12-23T23:59:58.000Z');
    env.FootyUI.openStatsModal('top_transfers');
    assert.strictEqual(
      statsModal.innerHTML.includes('class="fa-stats-footer"'),
      true,
      'Game Stats Modal footer must be visible when played today'
    );
    env.setNowIso('2026-12-24T00:00:02.000Z');
    env.tickIntervals();
    assert.ok(
      statsModal.innerHTML.includes('class="fa-stats-footer hidden"'),
      'Game Stats Modal must re-render and hide played-today footer after 00:00 UTC rollover'
    );
    env.FootyUI.closeStatsModal();

    console.log(
      '✓ 13. Open Lobby and Game Stats Modals re-render daily stats and at-risk banners at 00:00 UTC'
    );
  }

  // 14. Closed Result Modal stops #fa-modal-reset-timer but still refreshes #fa-post-game-bar, template CTA, and inline summary CTA at 00:00 UTC and on visibilitychange/pageshow
  {
    const env = createHarness({
      pathname: '/games/top_transfers.html',
      nowIso: '2026-12-23T23:59:58.000Z',
    });
    env.sandbox.window.GAME_ID = 'top_transfers';
    env.sandbox.window.PUZZLE_DATE = '2026-12-23';

    // Mount #fa-lives-bar inside body so ensurePostGameBar renders #fa-post-game-bar
    const livesBar = env.sandbox.document.createElement('div');
    livesBar.id = 'fa-lives-bar';
    env.sandbox.document.body.appendChild(livesBar);

    // Complete all 12 games on 2026-12-23 so post-game bar starts in ALL DONE state
    for (const g of env.FootyUI.GAMES_REGISTRY) {
      const pNum = env.FootyUI.getGamePuzzleNum(g.id, '2026-12-23');
      new env.FootyUI.FootyStorage(g.id).recordResult(pNum, true, 5, 5, false, 'win', {
        puzzleDate: '2026-12-23',
      });
    }

    const modal = new env.FootyUI.FootyModal({ modalId: 'result-modal' });
    modal.show({
      gameId: 'top_transfers',
      puzzleNum: 150,
      won: true,
      score: 5,
      maxScore: 5,
      streak: 1,
    });

    const timerEl = env.elements.modalCard.querySelector('#fa-modal-reset-timer');
    assert.ok(timerEl, 'Modal countdown timer must render while modal is open');
    const barBefore = env.sandbox.document.getElementById('fa-post-game-bar');
    assert.ok(barBefore, '#fa-post-game-bar must be mounted on game end');
    assert.ok(
      barBefore.innerHTML.includes('ALL DONE'),
      `Expected ALL DONE before midnight, got: ${barBefore.innerHTML}`
    );

    // Close the modal -> visible countdown timer must stop updating
    modal.hide();
    const timerTextAtClose = timerEl.textContent;
    env.setNowIso('2026-12-23T23:59:59.000Z');
    env.tickIntervals();
    assert.strictEqual(
      timerEl.textContent,
      timerTextAtClose,
      'Closing result modal must stop #fa-modal-reset-timer updates'
    );

    // Cross 00:00 UTC while modal remains closed -> post-game bar must update to today's unplayed next game
    const progressBefore = env.elements.modalCard.querySelector(
      '#fa-modal-daily-progress'
    ).innerHTML;
    env.setNowIso('2026-12-24T00:00:01.000Z');
    env.tickIntervals();

    const barAfter = env.sandbox.document.getElementById('fa-post-game-bar');
    assert.ok(
      barAfter.innerHTML.includes('PLAY NEXT:'),
      `Closed-modal #fa-post-game-bar must refresh to PLAY NEXT after 00:00 UTC, got: ${barAfter.innerHTML}`
    );
    assert.strictEqual(
      env.elements.modalCard.querySelector('#fa-modal-daily-progress').innerHTML,
      progressBefore,
      'Closed modal DOM must not be mutated during background rollover'
    );
    assert.strictEqual(
      timerEl.textContent,
      timerTextAtClose,
      'Closed modal countdown timer must stay stopped after rollover'
    );

    // Complete all OTHER 11 games on 2026-12-25 and cross to 2026-12-25 -> post-game bar must pick top_transfers (not ALL DONE)
    for (const g of env.FootyUI.GAMES_REGISTRY) {
      if (g.id === 'top_transfers') continue;
      const pNum = env.FootyUI.getGamePuzzleNum(g.id, '2026-12-25');
      new env.FootyUI.FootyStorage(g.id).recordResult(pNum, true, 5, 5, false, 'win', {
        puzzleDate: '2026-12-25',
      });
    }
    env.setNowIso('2026-12-25T00:00:01.000Z');
    env.tickIntervals();
    assert.ok(
      barAfter.innerHTML.includes('data-game-id="top_transfers"'),
      `Post-game bar rollover must not exclude current game (top_transfers) when it is the only unplayed game, got: ${barAfter.innerHTML}`
    );

    // 14b. Template reopen CTA (#reopen-modal-btn) updates on visibilitychange catch-up when modal is closed
    const tplEnv = createHarness({
      pathname: '/games/top_transfers.html',
      nowIso: '2026-12-23T23:59:50.000Z',
    });
    tplEnv.sandbox.window.GAME_ID = 'top_transfers';
    tplEnv.sandbox.window.PUZZLE_DATE = '2026-12-23';
    const reopenRow = tplEnv.sandbox.document.createElement('div');
    const reopenBtn = tplEnv.sandbox.document.createElement('button');
    reopenBtn.id = 'reopen-modal-btn';
    reopenRow.appendChild(reopenBtn);
    tplEnv.sandbox.document.body.appendChild(reopenRow);

    for (const g of tplEnv.FootyUI.GAMES_REGISTRY) {
      const pNum = tplEnv.FootyUI.getGamePuzzleNum(g.id, '2026-12-23');
      new tplEnv.FootyUI.FootyStorage(g.id).recordResult(pNum, true, 5, 5, false, 'win', {
        puzzleDate: '2026-12-23',
      });
    }
    const tplModal = new tplEnv.FootyUI.FootyModal({ modalId: 'result-modal' });
    tplModal.show({
      gameId: 'top_transfers',
      puzzleNum: 150,
      won: true,
      score: 5,
      maxScore: 5,
      streak: 1,
    });
    tplModal.hide();
    assert.ok(
      tplEnv.sandbox.document
        .getElementById('fa-template-next-game-cta')
        .innerHTML.includes('ALL DONE'),
      'Template post-game CTA must start as ALL DONE before midnight'
    );
    // Simulate waking tab after midnight via visibilitychange (without ticking interval)
    tplEnv.setNowIso('2026-12-24T00:05:00.000Z');
    tplEnv.sandbox.document.visibilityState = 'visible';
    tplEnv.dispatchDocEvent('visibilitychange');
    const tplCtaAfter = tplEnv.sandbox.document.getElementById('fa-template-next-game-cta');
    assert.ok(
      tplCtaAfter && tplCtaAfter.innerHTML.includes('PLAY NEXT:'),
      `visibilitychange after midnight must refresh template post-game CTA, got: ${tplCtaAfter?.innerHTML}`
    );

    // 14c. Inline summary CTA (#inline-summary-card) updates on pageshow catch-up when modal is closed
    const inlineEnv = createHarness({
      pathname: '/games/top_transfers.html',
      nowIso: '2026-12-23T23:59:50.000Z',
    });
    inlineEnv.sandbox.window.GAME_ID = 'top_transfers';
    inlineEnv.sandbox.window.PUZZLE_DATE = '2026-12-23';
    const inlineCard = inlineEnv.sandbox.document.createElement('div');
    inlineCard.id = 'inline-summary-card';
    const inlineShare = inlineEnv.sandbox.document.createElement('button');
    inlineShare.id = 'inline-share-btn';
    inlineCard.appendChild(inlineShare);
    inlineEnv.sandbox.document.body.appendChild(inlineCard);

    for (const g of inlineEnv.FootyUI.GAMES_REGISTRY) {
      const pNum = inlineEnv.FootyUI.getGamePuzzleNum(g.id, '2026-12-23');
      new inlineEnv.FootyUI.FootyStorage(g.id).recordResult(pNum, true, 5, 5, false, 'win', {
        puzzleDate: '2026-12-23',
      });
    }
    const inlineModal = new inlineEnv.FootyUI.FootyModal({ modalId: 'result-modal' });
    inlineModal.show({
      gameId: 'top_transfers',
      puzzleNum: 150,
      won: true,
      score: 5,
      maxScore: 5,
      streak: 1,
    });
    inlineModal.hide();
    assert.ok(
      inlineEnv.sandbox.document
        .getElementById('fa-inline-next-game-cta')
        .innerHTML.includes('ALL DONE'),
      'Inline summary CTA must start as ALL DONE before midnight'
    );
    inlineEnv.setNowIso('2026-12-24T00:05:00.000Z');
    inlineEnv.dispatchWindowEvent('pageshow', { persisted: true });
    const inlineCtaAfter = inlineEnv.sandbox.document.getElementById('fa-inline-next-game-cta');
    assert.ok(
      inlineCtaAfter && inlineCtaAfter.innerHTML.includes('PLAY NEXT:'),
      `pageshow after midnight must refresh inline summary CTA, got: ${inlineCtaAfter?.innerHTML}`
    );

    console.log(
      '✓ 14. Closed modal stops #fa-modal-reset-timer while #fa-post-game-bar, template CTA, and inline CTA refresh on midnight/visibilitychange/pageshow'
    );
  }

  // 15. Shared rollover coordinator deduplicates per UTC date transition and runs a single monitor timer
  {
    const env = createHarness({
      pathname: '/games/top_transfers.html',
      nowIso: '2026-12-23T23:59:58.000Z',
    });
    env.sandbox.window.PUZZLE_DATE = '2026-12-23';
    const events = [];
    const unsub1 = env.FootyUI.FootyDailyProgress.subscribeRollover((next, prev, stamped) => {
      events.push({ sub: 1, next, prev, stamped });
    });
    const unsub2 = env.FootyUI.FootyDailyProgress.subscribeRollover((next, prev, stamped) => {
      events.push({ sub: 2, next, prev, stamped });
    });
    assert.strictEqual(
      env.intervalCount(),
      1,
      'Multiple rollover subscribers must share exactly 1 monitor interval'
    );

    // Cross midnight and trigger visibilitychange, pageshow, and interval ticks -> each fires ONCE
    env.setNowIso('2026-12-24T00:00:01.000Z');
    env.sandbox.document.visibilityState = 'visible';
    env.dispatchDocEvent('visibilitychange');
    env.dispatchWindowEvent('pageshow', { persisted: true });
    env.tickIntervals();

    assert.strictEqual(
      events.length,
      2,
      'Each subscriber must fire exactly once per UTC date transition across visibilitychange + pageshow + interval'
    );
    assert.deepStrictEqual(events[0], {
      sub: 1,
      next: '2026-12-24',
      prev: '2026-12-23',
      stamped: '2026-12-23',
    });
    assert.deepStrictEqual(events[1], {
      sub: 2,
      next: '2026-12-24',
      prev: '2026-12-23',
      stamped: '2026-12-23',
    });

    unsub1();
    assert.strictEqual(
      env.intervalCount(),
      1,
      'Monitor interval must stay active while subscribers remain'
    );
    unsub2();
    assert.strictEqual(
      env.intervalCount(),
      0,
      'Monitor interval must stop once last subscriber unsubscribes'
    );
    console.log(
      '✓ 15. Shared rollover coordinator deduplicates per UTC transition and cleans up its single monitor interval'
    );
  }

  // 16. initGameSuggestions({ currentGame: null }) and 00:00 UTC rollover reveal current game as unplayed on live daily pages only
  {
    const env = createHarness({
      pathname: '/games/top_transfers.html',
      nowIso: '2026-12-23T23:59:58.000Z',
    });
    env.sandbox.window.GAME_ID = 'top_transfers';
    env.sandbox.window.PUZZLE_DATE = '2026-12-23';
    const sug = env.sandbox.document.createElement('div');
    sug.id = 'fa-game-suggestions';
    sug.setAttribute('data-current-game', 'top_transfers');
    env.sandbox.document.body.appendChild(sug);

    new env.FootyUI.FootyStorage('top_transfers').recordResult(150, true, 5, 5, false, 'win', {
      puzzleDate: '2026-12-23',
    });

    // Normal init before midnight excludes top_transfers
    env.FootyUI.initGameSuggestions();
    assert.strictEqual(
      sug.innerHTML.includes('data-game-id="top_transfers"'),
      false,
      'Current game must be excluded before midnight rollover'
    );

    // Explicit { currentGame: null } must NOT fall back to data-current-game or window.GAME_ID
    env.FootyUI.initGameSuggestions({ currentGame: null });
    assert.strictEqual(
      sug.innerHTML.includes('data-game-id="top_transfers"'),
      true,
      'initGameSuggestions({ currentGame: null }) must include the current game card'
    );

    // Re-init normally + mount rollover banner -> both share 1 monitor interval
    env.FootyUI.initGameSuggestions();
    const stopBanner = env.FootyUI.FootyDailyProgress.initRolloverBanner({
      container: env.sandbox.document.body,
    });
    assert.strictEqual(
      env.intervalCount(),
      1,
      'initGameSuggestions and initDailyRolloverBanner must share 1 rollover monitor interval'
    );
    assert.strictEqual(
      sug.innerHTML.includes('data-game-id="top_transfers"'),
      false,
      'Current game must stay excluded before 00:00 UTC'
    );

    // Cross 00:00 UTC -> current game reappears as unplayed in #fa-game-suggestions
    env.setNowIso('2026-12-24T00:00:01.000Z');
    env.tickIntervals();
    assert.ok(
      sug.innerHTML.includes('data-game-id="top_transfers" data-status="unplayed"'),
      `Crossing 00:00 UTC on a live daily page must reveal top_transfers as unplayed, got: ${sug.innerHTML}`
    );
    assert.ok(
      env.sandbox.document.body.querySelector('#fa-daily-rollover-banner'),
      'Shared rollover must also mount #fa-daily-rollover-banner on live daily page'
    );
    stopBanner();

    // Archive route (_d1.html) must NOT reveal current game on rollover
    const archEnv = createHarness({
      pathname: '/games/top_transfers_d1.html',
      nowIso: '2026-12-23T23:59:58.000Z',
    });
    archEnv.sandbox.window.GAME_ID = 'top_transfers';
    const archSug = archEnv.sandbox.document.createElement('div');
    archSug.id = 'fa-game-suggestions';
    archSug.setAttribute('data-current-game', 'top_transfers');
    archEnv.sandbox.document.body.appendChild(archSug);
    archEnv.FootyUI.initGameSuggestions();
    archEnv.setNowIso('2026-12-24T00:00:01.000Z');
    archEnv.tickIntervals();
    assert.strictEqual(
      archSug.innerHTML.includes('data-game-id="top_transfers"'),
      false,
      'Archive _d1.html route must keep current game excluded after rollover'
    );

    console.log(
      '✓ 16. initGameSuggestions honors { currentGame: null } and reveals current game as unplayed on live daily rollover without redundant timers'
    );
  }

  // 17. isYesterdayArchivePlay checks canonical puzzleDate before _d1.html fallback and blocks stale _d1.html streak repair
  {
    const { pathToFileURL } = require('url');
    const prevWindow = globalThis.window;
    const prevLocation = globalThis.location;
    const prevDocument = globalThis.document;
    const prevStorage = globalThis.localStorage;
    try {
      const mockWin = {
        location: { pathname: '/games/top_transfers_d1.html', search: '' },
        PUZZLE_DATE: '2026-12-22',
      };
      globalThis.window = mockWin;
      globalThis.location = mockWin.location;
      globalThis.document = { documentElement: { lang: 'en', getAttribute: () => null } };
      globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

      await import(pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'storage.js')).href);
      const { isYesterdayArchivePlay } = await import(
        pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'streak-core.js')).href
      );

      // Stale _d1.html opened on 2026-12-23 (stamped puzzleDate = 2026-12-22), completed on 2026-12-24 (2-day gap) -> false
      mockWin.PUZZLE_DATE = '2026-12-22';
      assert.strictEqual(
        isYesterdayArchivePlay('top_transfers', 149, '2026-12-24'),
        false,
        'Stale _d1.html with window.PUZZLE_DATE two days behind referenceDate must return false'
      );

      // Valid _d1.html with window.PUZZLE_DATE one day behind referenceDate -> true
      mockWin.PUZZLE_DATE = '2026-12-23';
      assert.strictEqual(
        isYesterdayArchivePlay('top_transfers', 150, '2026-12-24'),
        true,
        '_d1.html with window.PUZZLE_DATE one day behind referenceDate must return true'
      );

      // Explicit extra.puzzleDate takes precedence over window.PUZZLE_DATE and _d1.html pathname
      assert.strictEqual(
        isYesterdayArchivePlay('top_transfers', 149, '2026-12-24', {
          puzzleDate: '2026-12-22',
        }),
        false,
        'extra.puzzleDate two days behind must override window.PUZZLE_DATE and _d1.html'
      );

      // Fallback to _dN.html filename when neither extra.puzzleDate nor window.PUZZLE_DATE is valid
      mockWin.PUZZLE_DATE = '';
      assert.strictEqual(
        isYesterdayArchivePlay('top_transfers', 150, '2026-12-24'),
        true,
        '_d1.html filename fallback must still return true when no valid puzzleDate is stamped'
      );
      mockWin.location.pathname = '/games/top_transfers_d2.html';
      assert.strictEqual(
        isYesterdayArchivePlay('top_transfers', 149, '2026-12-24'),
        false,
        '_d2.html filename fallback must return false when no valid puzzleDate is stamped'
      );
    } finally {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
      if (prevLocation === undefined) delete globalThis.location;
      else globalThis.location = prevLocation;
      if (prevDocument === undefined) delete globalThis.document;
      else globalThis.document = prevDocument;
      if (prevStorage === undefined) delete globalThis.localStorage;
      else globalThis.localStorage = prevStorage;
    }

    // End-to-end: completing stale _d1.html at 00:05 UTC with 2-day-old window.PUZZLE_DATE must NOT trigger recordYesterdayRepair()
    const env = createHarness({
      pathname: '/games/top_transfers_d1.html',
      nowIso: '2026-12-24T00:05:00.000Z',
    });
    env.sandbox.window.PUZZLE_DATE = '2026-12-22';
    env.sandbox.localStorage.setItem(
      'footy_v2_arcade_streak',
      JSON.stringify({
        version: 1,
        current: 4,
        best: 4,
        freezes: 0,
        lastPlayedDate: '2026-12-22',
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: [],
      })
    );
    const st = new env.FootyUI.FootyStorage('top_transfers');
    st.recordResult(149, true, 5, 5, true, 'win');
    const arcadeState = JSON.parse(env.sandbox.localStorage.getItem('footy_v2_arcade_streak'));
    assert.deepStrictEqual(
      arcadeState.repairedDates,
      [],
      'Stale _d1.html archive completion after 00:00 UTC must not record a yesterday streak repair'
    );

    console.log(
      '✓ 17. isYesterdayArchivePlay prioritizes canonical puzzleDate over _d1.html and blocks stale streak repairs'
    );
  }

  console.log('\n✅ ALL UTC DATE ROLLOVER & LIVE SYNC TESTS PASSED!');
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
