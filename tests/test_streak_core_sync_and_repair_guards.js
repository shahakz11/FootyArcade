'use strict';

/**
 * test_streak_core_sync_and_repair_guards.js
 * Verifies synchronous streak-core execution in storage.js when modal.js and
 * arcade-streak.js are completely unloaded (e.g. cold boot / offline), plus
 * all four streak state-corruption edge cases.
 */

const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');

function shiftUtc(iso, delta) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    clear() {
      map.clear();
    },
    get length() {
      return map.size;
    },
    key(i) {
      return Array.from(map.keys())[i] ?? null;
    },
    _map: map,
  };
}

async function run() {
  const ls = createMemoryStorage();
  const ss = createMemoryStorage();
  globalThis.localStorage = ls;
  globalThis.sessionStorage = ss;
  globalThis.window = globalThis;
  globalThis.location = { pathname: '/games/top_transfers.html', search: '' };
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: false, language: 'en-US' },
    configurable: true,
  });
  globalThis.document = {
    documentElement: { lang: 'en', getAttribute: () => null },
  };

  // Import ONLY storage.js and streak-core.js — modal.js & arcade-streak.js are NOT loaded
  const { runtimeState } = await import(
    pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'state.js')).href
  );
  const { FootyStorage } = await import(
    pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'storage.js')).href
  );
  const {
    getArcadeStreakState,
    recordYesterdayRepair,
    computeArcadeStreakMetrics,
    readAllDailyGameRecords,
  } = await import(pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'streak-core.js')).href);

  // Ensure modal/milestones are unloaded and lazy loader is never invoked
  let lazyLoadCount = 0;
  runtimeState._st.m = undefined;
  runtimeState._st.l = () => {
    lazyLoadCount++;
    return Promise.reject(new Error('offline'));
  };

  const today = new Date().toISOString().slice(0, 10);
  const d1 = shiftUtc(today, -1);
  const d2 = shiftUtc(today, -2);
  const d3 = shiftUtc(today, -3);
  const d16 = shiftUtc(today, -16);

  const resetEnv = (pathname, initial) => {
    ls.clear();
    for (const [k, v] of Object.entries(initial || {})) {
      ls.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
    }
    runtimeState._st.clearStorageCache();
    globalThis.location.pathname = pathname;
  };

  let passed = 0;
  const test = (name, fn) => {
    fn();
    passed++;
    console.log(`  PASS: ${name}`);
  };

  console.log('Running synchronous streak-core and repair guard unit tests...');

  // Bug 1: 1-day gap with freezes >= 1 and modal.js unloaded (offline)
  test('Bug 1: preserves per-game streak, consumes 1 freeze, and returns arcadeStreakUpdate synchronously with modal.js unloaded', () => {
    resetEnv('/games/top_transfers.html', {
      footy_v2_top_transfers: {
        played: 5,
        won: 5,
        streak: 5,
        bestStreak: 5,
        lastPlayedDate: d2,
        lastPuzzleNum: 8,
        history: {
          8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
        },
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 5,
        best: 5,
        freezes: 1,
        lastPlayedDate: d2,
        lastEarnedAtStreak: 5,
        frozenDates: [],
        repairedDates: [],
      },
    });

    const storage = new FootyStorage('top_transfers');
    const result = storage.recordResult(10, true, 5, 5, false, 'win', { puzzleDate: today });

    assert.strictEqual(result.streak, 6, 'Per-game streak must increment from 5 to 6');
    assert.strictEqual(result.bestStreak, 6);
    assert.ok(result.arcadeStreakUpdate, 'arcadeStreakUpdate must be returned synchronously');
    assert.strictEqual(result.arcadeStreakUpdate.freezeUsed, true);
    assert.strictEqual(result.arcadeStreakUpdate.freezes, 0);
    assert.strictEqual(result.arcadeStreakUpdate.current, 6);
    assert.ok(result.arcadeStreakUpdate.frozenDates.includes(d1));

    const persistedGame = JSON.parse(ls.getItem('footy_v2_top_transfers'));
    assert.strictEqual(persistedGame.streak, 6, 'Persisted per-game streak must be 6');
    assert.strictEqual(getArcadeStreakState().freezes, 0);
    assert.ok(
      typeof runtimeState._st.h?.p === 'function',
      'runtimeState._st.h must stay populated for backward compatibility'
    );
  });

  // Bug 2: Stale 16-day streak of 10 must not resurrect on yesterday repair
  test('Bug 2: recordYesterdayRepair on a 16-day stale streak of 10 does not resurrect current to 10 or 11', () => {
    resetEnv('/archive/top_transfers_d1.html', {
      footy_v2_arcade_streak: {
        version: 1,
        current: 10,
        best: 10,
        freezes: 0,
        lastPlayedDate: d16,
        lastEarnedAtStreak: 10,
        frozenDates: [],
        repairedDates: [],
      },
    });

    const update = recordYesterdayRepair(today);
    assert.ok(update);
    assert.strictEqual(update.repaired, true);
    assert.strictEqual(update.current, 1, 'Expired streak must not resurrect to 10 or 11');
    assert.strictEqual(update.best, 10, 'Historical best streak must be retained');
    assert.strictEqual(update.lastPlayedDate, d1);
    assert.strictEqual(update.lastEarnedAtStreak, 0);
  });

  // Bug 3: Playing today (consuming freeze) then completing _d1 refunds the freeze
  test('Bug 3: completing _d1 after today used a freeze clears frozenDates and refunds freezes back to 1', () => {
    resetEnv('/games/top_transfers.html', {
      footy_v2_top_transfers: {
        played: 5,
        won: 5,
        streak: 5,
        bestStreak: 5,
        lastPlayedDate: d2,
        lastPuzzleNum: 8,
        history: {
          8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
        },
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 5,
        best: 5,
        freezes: 1,
        lastPlayedDate: d2,
        lastEarnedAtStreak: 5,
        frozenDates: [],
        repairedDates: [],
      },
    });

    const liveStorage = new FootyStorage('top_transfers');
    const liveRes = liveStorage.recordResult(10, true, 5, 5, false, 'win', { puzzleDate: today });
    assert.strictEqual(liveRes.arcadeStreakUpdate.freezeUsed, true);
    assert.strictEqual(liveRes.arcadeStreakUpdate.freezes, 0);

    globalThis.location.pathname = '/archive/top_transfers_d1.html';
    const d1Storage = new FootyStorage('top_transfers');
    const repairRes = d1Storage.recordResult(9, true, 5, 5, true, 'win', { puzzleDate: d1 });

    assert.ok(repairRes.arcadeStreakUpdate, 'arcadeStreakUpdate must be returned synchronously');
    assert.strictEqual(repairRes.arcadeStreakUpdate.repaired, true);
    assert.strictEqual(repairRes.arcadeStreakUpdate.freezeRefunded, true);
    assert.strictEqual(repairRes.arcadeStreakUpdate.freezes, 1);
    assert.strictEqual(repairRes.arcadeStreakUpdate.frozenDates.includes(d1), false);
    assert.ok(repairRes.arcadeStreakUpdate.repairedDates.includes(d1));
    assert.strictEqual(repairRes.arcadeStreakUpdate.lastPlayedDate, today);
  });

  // Bug 4: Completing _d1 when yesterday was already played returns repaired: false
  test('Bug 4: completing _d1 when yesterday was already played returns repaired: false and leaves repairedDates empty', () => {
    resetEnv('/archive/club_connect_d1.html', {
      footy_v2_top_transfers: {
        played: 2,
        won: 2,
        streak: 2,
        bestStreak: 2,
        lastPlayedDate: d1,
        lastPuzzleNum: 9,
        history: {
          8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
          9: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d1 },
        },
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 2,
        best: 2,
        freezes: 0,
        lastPlayedDate: d1,
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: [],
      },
    });

    const d1Storage = new FootyStorage('club_connect');
    const res = d1Storage.recordResult(9, true, 5, 5, true, 'win', { puzzleDate: d1 });

    assert.ok(res.arcadeStreakUpdate);
    assert.strictEqual(res.arcadeStreakUpdate.repaired, false);
    assert.strictEqual(res.arcadeStreakUpdate.alreadyCounted, true);
    assert.strictEqual(res.arcadeStreakUpdate.freezeRefunded, false);
    assert.deepStrictEqual(getArcadeStreakState().repairedDates, []);
  });

  // Requirement 8: Per-game streak continuity on _d1 repair (0 freezes, missed yesterday)
  test('Requirement 8: _d1 repair preserves per-game streak continuity synchronously in recordResult', () => {
    resetEnv('/archive/top_transfers_d1.html', {
      footy_v2_top_transfers: {
        played: 2,
        won: 2,
        streak: 2,
        bestStreak: 2,
        lastPlayedDate: d2,
        lastPuzzleNum: 8,
        history: {
          7: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
          8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
        },
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 2,
        best: 2,
        freezes: 0,
        lastPlayedDate: d2,
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: [],
      },
    });

    const d1Storage = new FootyStorage('top_transfers');
    const repairRes = d1Storage.recordResult(9, true, 5, 5, true, 'win', { puzzleDate: d1 });
    assert.strictEqual(repairRes.arcadeStreakUpdate.repaired, true);
    assert.strictEqual(
      repairRes.streak,
      2,
      'Per-game streak must remain active (2) immediately after _d1 repair'
    );

    // Completing today's puzzle next continues per-game streak to 3
    globalThis.location.pathname = '/games/top_transfers.html';
    const liveStorage = new FootyStorage('top_transfers');
    const liveRes = liveStorage.recordResult(10, true, 5, 5, false, 'win', { puzzleDate: today });
    assert.strictEqual(liveRes.streak, 3, 'Per-game streak must continue to 3 after repair');
    assert.strictEqual(liveRes.arcadeStreakUpdate.current, 4);
  });

  // Post-today comeback persistence & freeze deduplication guards
  test('Post-today play after missed yesterday with 0 freezes keeps repair_available and prevents duplicate freeze award on repair', () => {
    const d4 = shiftUtc(today, -4);
    const d5 = shiftUtc(today, -5);
    const d6 = shiftUtc(today, -6);

    resetEnv('/games/top_transfers.html', {
      footy_v2_top_transfers: {
        played: 5,
        won: 5,
        streak: 5,
        bestStreak: 5,
        lastPlayedDate: d2,
        lastPuzzleNum: 8,
        history: {
          4: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d6 },
          5: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d5 },
          6: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d4 },
          7: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
          8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
        },
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 5,
        best: 5,
        freezes: 0,
        lastPlayedDate: d2,
        lastEarnedAtStreak: 5,
        frozenDates: [],
        repairedDates: [],
      },
    });

    // 1) Play today's puzzle first -> current drops to 1, lastEarnedAtStreak stays 5
    const liveStorage = new FootyStorage('top_transfers');
    const liveRes = liveStorage.recordResult(10, true, 5, 5, false, 'win', { puzzleDate: today });
    assert.strictEqual(liveRes.arcadeStreakUpdate.current, 1);
    assert.strictEqual(liveRes.arcadeStreakUpdate.lastEarnedAtStreak, 5);

    const postPlayMetrics = computeArcadeStreakMetrics(readAllDailyGameRecords(), today);
    assert.strictEqual(postPlayMetrics.playedToday, true);
    assert.strictEqual(postPlayMetrics.currentArcadeStreak, 1);
    assert.strictEqual(postPlayMetrics.comebackStatus, 'repair_available');
    assert.strictEqual(postPlayMetrics.isRecoverable, true);
    assert.strictEqual(postPlayMetrics.missedDate, d1);
    assert.strictEqual(postPlayMetrics.recoverableStreak, 5);

    // 2) Repair yesterday -> bridges to 7, must NOT double-award freeze at step 5
    globalThis.location.pathname = '/games/top_transfers_d1.html';
    const d1Storage = new FootyStorage('top_transfers');
    const repairRes = d1Storage.recordResult(9, true, 5, 5, true, 'win', { puzzleDate: d1 });
    assert.strictEqual(repairRes.arcadeStreakUpdate.repaired, true);
    assert.strictEqual(repairRes.arcadeStreakUpdate.current, 7);
    assert.strictEqual(
      repairRes.arcadeStreakUpdate.freezeEarned,
      false,
      'Post-today repair must not double-award freeze when no new 5-day step is crossed'
    );
    assert.strictEqual(repairRes.arcadeStreakUpdate.freezes, 0);

    const afterRepairMetrics = computeArcadeStreakMetrics(readAllDailyGameRecords(), today);
    assert.strictEqual(afterRepairMetrics.comebackStatus, 'none');
    assert.strictEqual(afterRepairMetrics.currentArcadeStreak, 7);
  });

  test('Post-today repair awards a freeze when bridged streak crosses a new 5-day multiple', () => {
    const d4 = shiftUtc(today, -4);
    const d5 = shiftUtc(today, -5);
    resetEnv('/games/top_transfers.html', {
      footy_v2_top_transfers: {
        played: 4,
        won: 4,
        streak: 4,
        bestStreak: 4,
        lastPlayedDate: d2,
        lastPuzzleNum: 8,
        history: {
          5: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d5 },
          6: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d4 },
          7: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
          8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
        },
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 4,
        best: 4,
        freezes: 0,
        lastPlayedDate: d2,
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: [],
      },
    });

    new FootyStorage('top_transfers').recordResult(10, true, 5, 5, false, 'win', {
      puzzleDate: today,
    });
    globalThis.location.pathname = '/games/top_transfers_d1.html';
    const repairRes = new FootyStorage('top_transfers').recordResult(9, true, 5, 5, true, 'win', {
      puzzleDate: d1,
    });
    assert.strictEqual(repairRes.arcadeStreakUpdate.current, 6);
    assert.strictEqual(
      repairRes.arcadeStreakUpdate.freezeEarned,
      true,
      'Bridging 4 -> 6 crosses 5-day multiple and must award 1 freeze'
    );
    assert.strictEqual(repairRes.arcadeStreakUpdate.freezes, 1);
    assert.strictEqual(repairRes.arcadeStreakUpdate.lastEarnedAtStreak, 5);
  });

  assert.ok(lazyLoadCount >= 1, 'Lazy milestone hook should still attempt modal load on live play');
  console.log(`\nAll ${passed} synchronous streak-core and repair guard tests passed!`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
