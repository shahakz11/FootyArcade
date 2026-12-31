'use strict';

/**
 * test_streak_core_sync_and_repair_guards.js
 * Verifies synchronous streak-core execution in storage.js when modal.js and
 * arcade-streak.js are completely unloaded (e.g. cold boot / offline), plus
 * all four streak state-corruption edge cases.
 */

const assert = require('assert');
const { execFileSync } = require('child_process');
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
    recordArcadeDailyPlay,
    recordYesterdayRepair,
    isYesterdayArchivePlay,
    computeArcadeStreakMetrics,
    readAllDailyGameRecords,
  } = await import(pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'streak-core.js')).href);
  const { getGamePuzzleNum } = await import(
    pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'registry.js')).href
  );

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

  // Out-of-order stale-tab live completion recomputes full continuous streak (12 instead of 1)
  test('Out-of-order stale-tab completion recomputes continuous streak to 12 and awards 5-day freeze + milestone', () => {
    const history = {};
    for (let i = 2; i <= 11; i++) {
      history[20 - i] = {
        won: true,
        outcome: 'win',
        score: 5,
        maxScore: 5,
        date: shiftUtc(today, -i),
      };
    }
    resetEnv('/games/top_transfers.html', {
      footy_v2_top_transfers: {
        played: 10,
        won: 10,
        streak: 10,
        bestStreak: 10,
        lastPlayedDate: d2,
        lastPuzzleNum: 18,
        history,
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 10,
        best: 10,
        freezes: 0,
        lastPlayedDate: d2,
        lastEarnedAtStreak: 10,
        frozenDates: [],
        repairedDates: [],
      },
    });

    // Step 1: Complete today's puzzle first (resets current to 1 because d1 is missing and freezes=0)
    const todayRes = new FootyStorage('top_transfers').recordResult(20, true, 5, 5, false, 'win', {
      puzzleDate: today,
    });
    assert.strictEqual(todayRes.arcadeStreakUpdate.current, 1);

    // Step 2: Finish yesterday's open tab (live play anchored to d1 -> diff = -1)
    const staleRes = new FootyStorage('club_connect').recordResult(19, true, 5, 5, false, 'win', {
      puzzleDate: d1,
    });
    assert.ok(staleRes.arcadeStreakUpdate, 'Stale-tab completion must return arcadeStreakUpdate');
    assert.strictEqual(
      staleRes.arcadeStreakUpdate.current,
      12,
      'Continuous 12-day history must recompute current to 12 instead of 1'
    );
    assert.strictEqual(staleRes.arcadeStreakUpdate.best, 12);
    assert.strictEqual(staleRes.arcadeStreakUpdate.alreadyCounted, false);
    assert.strictEqual(getArcadeStreakState().current, 12);
    assert.strictEqual(getArcadeStreakState().best, 12);
  });

  // Out-of-order stale-tab completion crossing a 5-day freeze threshold and 14-day milestone
  test('Out-of-order stale-tab completion crossing 14-day milestone and 15-day freeze threshold awards both', () => {
    const history14 = {};
    for (let i = 2; i <= 13; i++) {
      history14[30 - i] = {
        won: true,
        outcome: 'win',
        score: 5,
        maxScore: 5,
        date: shiftUtc(today, -i),
      };
    }
    resetEnv('/games/top_transfers.html', {
      footy_v2_top_transfers: {
        played: 12,
        won: 12,
        streak: 12,
        bestStreak: 12,
        lastPlayedDate: d2,
        lastPuzzleNum: 28,
        history: history14,
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 12,
        best: 12,
        freezes: 0,
        lastPlayedDate: d2,
        lastEarnedAtStreak: 10,
        frozenDates: [],
        repairedDates: [],
      },
    });
    new FootyStorage('top_transfers').recordResult(30, true, 5, 5, false, 'win', {
      puzzleDate: today,
    });
    const res14 = new FootyStorage('club_connect').recordResult(29, true, 5, 5, false, 'win', {
      puzzleDate: d1,
    });
    assert.strictEqual(res14.arcadeStreakUpdate.current, 14);
    assert.strictEqual(res14.arcadeStreakUpdate.milestone, 14);

    // Now test crossing 15-day freeze threshold
    const history15 = {};
    for (let i = 2; i <= 14; i++) {
      history15[40 - i] = {
        won: true,
        outcome: 'win',
        score: 5,
        maxScore: 5,
        date: shiftUtc(today, -i),
      };
    }
    resetEnv('/games/top_transfers.html', {
      footy_v2_top_transfers: {
        played: 13,
        won: 13,
        streak: 13,
        bestStreak: 13,
        lastPlayedDate: d2,
        lastPuzzleNum: 38,
        history: history15,
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 13,
        best: 13,
        freezes: 0,
        lastPlayedDate: d2,
        lastEarnedAtStreak: 10,
        frozenDates: [],
        repairedDates: [],
      },
    });
    new FootyStorage('top_transfers').recordResult(40, true, 5, 5, false, 'win', {
      puzzleDate: today,
    });
    const res15 = new FootyStorage('club_connect').recordResult(39, true, 5, 5, false, 'win', {
      puzzleDate: d1,
    });
    assert.strictEqual(res15.arcadeStreakUpdate.current, 15);
    assert.strictEqual(res15.arcadeStreakUpdate.freezeEarned, true);
    assert.strictEqual(res15.arcadeStreakUpdate.freezes, 1);
    assert.strictEqual(res15.arcadeStreakUpdate.lastEarnedAtStreak, 15);
  });

  // Hardened freeze redemption: recovers full pre-gap streak even if stored state.current was zeroed
  test('recordArcadeDailyPlay recovers full streak when stored state.current is 0 with freezes > 0', () => {
    const history = {};
    for (let i = 2; i <= 11; i++) {
      history[50 - i] = {
        won: true,
        outcome: 'win',
        score: 5,
        maxScore: 5,
        date: shiftUtc(today, -i),
      };
    }
    resetEnv('/games/top_transfers.html', {
      footy_v2_top_transfers: {
        played: 10,
        won: 10,
        streak: 10,
        bestStreak: 10,
        lastPlayedDate: d2,
        lastPuzzleNum: 48,
        history,
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 0,
        best: 10,
        freezes: 1,
        lastPlayedDate: d2,
        lastEarnedAtStreak: 10,
        frozenDates: [],
        repairedDates: [],
      },
    });

    const todayRes = recordArcadeDailyPlay(today);
    assert.strictEqual(todayRes.freezeUsed, true, 'Must consume banked freeze on diff === 2');
    assert.strictEqual(todayRes.freezes, 0);
    assert.strictEqual(
      todayRes.current,
      11,
      'Must recover 10-day streak from daily records and increment to 11'
    );
    assert.strictEqual(todayRes.best, 11);
    assert.strictEqual(todayRes.lastEarnedAtStreak, 10);
    assert.ok(todayRes.frozenDates.includes(d1));

    const tomorrowRes = recordArcadeDailyPlay(shiftUtc(today, 1));
    assert.strictEqual(tomorrowRes.current, 12);
    assert.strictEqual(
      tomorrowRes.lastEarnedAtStreak,
      10,
      'Next-day play must keep lastEarnedAtStreak at 10'
    );
  });

  // Per-game streak reconciliation after yesterday archive repair
  test('Per-game streak parity: same-game repair-after-today matches repair-before-today', () => {
    const d4 = shiftUtc(today, -4);
    const makeInitial = () => ({
      footy_v2_top_transfers: {
        played: 3,
        won: 3,
        streak: 3,
        bestStreak: 3,
        lastPlayedDate: d2,
        lastPuzzleNum: 8,
        history: {
          6: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d4 },
          7: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
          8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
        },
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 3,
        best: 3,
        freezes: 0,
        lastPlayedDate: d2,
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: [],
      },
    });

    // Flow A: repair before today
    resetEnv('/archive/top_transfers_d1.html', makeInitial());
    new FootyStorage('top_transfers').recordResult(9, true, 5, 5, true, 'win', { puzzleDate: d1 });
    globalThis.location.pathname = '/games/top_transfers.html';
    const beforeTodayRes = new FootyStorage('top_transfers').recordResult(
      10,
      true,
      5,
      5,
      false,
      'win',
      { puzzleDate: today }
    );

    // Flow B: play today first, then repair yesterday
    resetEnv('/games/top_transfers.html', makeInitial());
    const todayRes = new FootyStorage('top_transfers').recordResult(10, true, 5, 5, false, 'win', {
      puzzleDate: today,
    });
    assert.strictEqual(todayRes.streak, 1, 'Before repair, today play resets per-game streak to 1');

    globalThis.location.pathname = '/archive/top_transfers_d1.html';
    const afterTodayRes = new FootyStorage('top_transfers').recordResult(
      9,
      true,
      5,
      5,
      true,
      'win',
      { puzzleDate: d1 }
    );
    assert.strictEqual(afterTodayRes.arcadeStreakUpdate.repaired, true);
    assert.strictEqual(
      afterTodayRes.streak,
      beforeTodayRes.streak,
      'recordResult must return reconciled per-game streak matching repair-before-today'
    );
    assert.strictEqual(afterTodayRes.streak, 4);
    assert.strictEqual(afterTodayRes.bestStreak, beforeTodayRes.bestStreak);
    assert.strictEqual(afterTodayRes.bestStreak, 4);

    const persisted = JSON.parse(ls.getItem('footy_v2_top_transfers'));
    assert.strictEqual(persisted.streak, 4);
    assert.strictEqual(persisted.bestStreak, 4);
  });

  test('Per-game streak parity: cross-game repair-after-today reconciles another game played today', () => {
    const makeInitial = () => ({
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

    // Flow A: repair via club_connect _d1, then play today's top_transfers
    resetEnv('/archive/club_connect_d1.html', makeInitial());
    new FootyStorage('club_connect').recordResult(9, true, 5, 5, true, 'win', { puzzleDate: d1 });
    globalThis.location.pathname = '/games/top_transfers.html';
    const beforeTodayStats = new FootyStorage('top_transfers').recordResult(
      10,
      true,
      5,
      5,
      false,
      'win',
      { puzzleDate: today }
    );

    // Flow B: play today's top_transfers first, then repair via club_connect _d1
    resetEnv('/games/top_transfers.html', makeInitial());
    const todayRes = new FootyStorage('top_transfers').recordResult(10, true, 5, 5, false, 'win', {
      puzzleDate: today,
    });
    assert.strictEqual(todayRes.streak, 1);

    globalThis.location.pathname = '/archive/club_connect_d1.html';
    const repairRes = new FootyStorage('club_connect').recordResult(9, true, 5, 5, true, 'win', {
      puzzleDate: d1,
    });
    assert.strictEqual(repairRes.arcadeStreakUpdate.repaired, true);

    const afterTodayStats = new FootyStorage('top_transfers').getStats();
    assert.strictEqual(afterTodayStats.streak, beforeTodayStats.streak);
    assert.strictEqual(afterTodayStats.streak, 3);
    assert.strictEqual(afterTodayStats.bestStreak, beforeTodayStats.bestStreak);
    assert.strictEqual(afterTodayStats.bestStreak, 3);
  });

  test('Per-game streak parity: partial outcomes on today or earlier days preserve continuity on repair', () => {
    // Subcase 1: partial on today after wins on d3 and d2
    const makePartialToday = () => ({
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

    resetEnv('/archive/top_transfers_d1.html', makePartialToday());
    new FootyStorage('top_transfers').recordResult(9, true, 5, 5, true, 'win', { puzzleDate: d1 });
    globalThis.location.pathname = '/games/top_transfers.html';
    const beforeTodayPartial = new FootyStorage('top_transfers').recordResult(
      10,
      false,
      3,
      5,
      false,
      'partial',
      { puzzleDate: today }
    );

    resetEnv('/games/top_transfers.html', makePartialToday());
    const todayPartial = new FootyStorage('top_transfers').recordResult(
      10,
      false,
      3,
      5,
      false,
      'partial',
      { puzzleDate: today }
    );
    assert.strictEqual(todayPartial.streak, 1);
    globalThis.location.pathname = '/archive/top_transfers_d1.html';
    const afterTodayPartial = new FootyStorage('top_transfers').recordResult(
      9,
      true,
      5,
      5,
      true,
      'win',
      { puzzleDate: d1 }
    );
    assert.strictEqual(afterTodayPartial.streak, beforeTodayPartial.streak);
    assert.strictEqual(afterTodayPartial.streak, 2);
    assert.strictEqual(afterTodayPartial.bestStreak, 2);

    // Subcase 2: partial on d2 between d3 win and today win
    const makePartialEarlier = () => ({
      footy_v2_top_transfers: {
        played: 2,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: d2,
        lastPuzzleNum: 8,
        history: {
          7: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
          8: { won: false, outcome: 'partial', score: 3, maxScore: 5, date: d2 },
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

    resetEnv('/archive/top_transfers_d1.html', makePartialEarlier());
    new FootyStorage('top_transfers').recordResult(9, true, 5, 5, true, 'win', { puzzleDate: d1 });
    globalThis.location.pathname = '/games/top_transfers.html';
    const beforeEarlierPartial = new FootyStorage('top_transfers').recordResult(
      10,
      true,
      5,
      5,
      false,
      'win',
      { puzzleDate: today }
    );

    resetEnv('/games/top_transfers.html', makePartialEarlier());
    new FootyStorage('top_transfers').recordResult(10, true, 5, 5, false, 'win', {
      puzzleDate: today,
    });
    globalThis.location.pathname = '/archive/top_transfers_d1.html';
    const afterEarlierPartial = new FootyStorage('top_transfers').recordResult(
      9,
      true,
      5,
      5,
      true,
      'win',
      { puzzleDate: d1 }
    );
    assert.strictEqual(afterEarlierPartial.streak, beforeEarlierPartial.streak);
    assert.strictEqual(afterEarlierPartial.streak, 2);
    assert.strictEqual(afterEarlierPartial.bestStreak, 2);
  });

  test('Per-game streak parity: loss on today keeps streak at 0 and earlier loss stops walk', () => {
    // Subcase 1: loss on today
    const makeLossToday = () => ({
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

    resetEnv('/archive/top_transfers_d1.html', makeLossToday());
    new FootyStorage('top_transfers').recordResult(9, true, 5, 5, true, 'win', { puzzleDate: d1 });
    globalThis.location.pathname = '/games/top_transfers.html';
    const beforeLossToday = new FootyStorage('top_transfers').recordResult(
      10,
      false,
      0,
      5,
      false,
      'loss',
      { puzzleDate: today }
    );

    resetEnv('/games/top_transfers.html', makeLossToday());
    new FootyStorage('top_transfers').recordResult(10, false, 0, 5, false, 'loss', {
      puzzleDate: today,
    });
    globalThis.location.pathname = '/archive/top_transfers_d1.html';
    const afterLossToday = new FootyStorage('top_transfers').recordResult(
      9,
      true,
      5,
      5,
      true,
      'win',
      { puzzleDate: d1 }
    );
    assert.strictEqual(afterLossToday.streak, beforeLossToday.streak);
    assert.strictEqual(afterLossToday.streak, 0);
    assert.strictEqual(afterLossToday.bestStreak, 2);

    // Subcase 2: loss on d2 stops backward walk before d3 win
    const makeEarlierLoss = () => ({
      footy_v2_top_transfers: {
        played: 2,
        won: 1,
        streak: 0,
        bestStreak: 1,
        lastPlayedDate: d2,
        lastPuzzleNum: 8,
        history: {
          7: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
          8: { won: false, outcome: 'loss', score: 0, maxScore: 5, date: d2 },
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

    resetEnv('/games/top_transfers.html', makeEarlierLoss());
    new FootyStorage('top_transfers').recordResult(10, true, 5, 5, false, 'win', {
      puzzleDate: today,
    });
    globalThis.location.pathname = '/archive/top_transfers_d1.html';
    const afterEarlierLoss = new FootyStorage('top_transfers').recordResult(
      9,
      true,
      5,
      5,
      true,
      'win',
      { puzzleDate: d1 }
    );
    assert.strictEqual(afterEarlierLoss.streak, 1);
    assert.strictEqual(afterEarlierLoss.bestStreak, 1);
  });

  test('Per-game streak reconciliation guards: multi-day gaps, sparse legacy history, and league pack exclusion', () => {
    const d4 = shiftUtc(today, -4);

    // 1) Multi-day unprotected gap before yesterday does not resurrect d4 win
    resetEnv('/games/top_transfers.html', {
      footy_v2_top_transfers: {
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: d4,
        lastPuzzleNum: 6,
        history: {
          6: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d4 },
        },
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 1,
        best: 1,
        freezes: 0,
        lastPlayedDate: d4,
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: [],
      },
    });
    new FootyStorage('top_transfers').recordResult(10, true, 5, 5, false, 'win', {
      puzzleDate: today,
    });
    globalThis.location.pathname = '/archive/top_transfers_d1.html';
    const multiGapRes = new FootyStorage('top_transfers').recordResult(9, true, 5, 5, true, 'win', {
      puzzleDate: d1,
    });
    assert.strictEqual(
      multiGapRes.streak,
      1,
      'Multi-day unprotected gap must not resurrect streak'
    );

    // 2) Consecutive protected days (frozen d2 + repaired d1) do not bridge a 2-day per-game gap
    resetEnv('/games/top_transfers.html', {
      footy_v2_top_transfers: {
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: d3,
        lastPuzzleNum: 7,
        history: {
          7: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
        },
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 2,
        best: 2,
        freezes: 0,
        lastPlayedDate: d3,
        lastEarnedAtStreak: 0,
        frozenDates: [d2],
        repairedDates: [],
      },
    });
    new FootyStorage('top_transfers').recordResult(10, true, 5, 5, false, 'win', {
      puzzleDate: today,
    });
    globalThis.location.pathname = '/archive/top_transfers_d1.html';
    const twoProtectedRes = new FootyStorage('top_transfers').recordResult(
      9,
      true,
      5,
      5,
      true,
      'win',
      { puzzleDate: d1 }
    );
    assert.strictEqual(
      twoProtectedRes.streak,
      1,
      'Only single-day protected gaps preserve per-game streak continuity'
    );

    // 3) Legacy sparse history preserves existing higher streak and ignores _league_ pack records
    resetEnv('/archive/club_connect_d1.html', {
      footy_v2_top_transfers: {
        played: 3,
        won: 3,
        streak: 3,
        bestStreak: 3,
        lastPlayedDate: today,
        lastPuzzleNum: 10,
        history: {
          10: { won: true, outcome: 'win', score: 5, maxScore: 5, date: today },
        },
      },
      footy_v2_top_transfers_league_premier: {
        played: 3,
        won: 3,
        streak: 1,
        bestStreak: 2,
        lastPlayedDate: today,
        lastPuzzleNum: 10,
        history: {
          8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
          10: { won: true, outcome: 'win', score: 5, maxScore: 5, date: today },
        },
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 1,
        best: 3,
        freezes: 0,
        lastPlayedDate: today,
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: [],
      },
    });
    new FootyStorage('club_connect').recordResult(9, true, 5, 5, true, 'win', { puzzleDate: d1 });
    assert.strictEqual(
      JSON.parse(ls.getItem('footy_v2_top_transfers')).streak,
      3,
      'Legacy sparse history must not lower existing valid streak'
    );
    assert.strictEqual(
      JSON.parse(ls.getItem('footy_v2_top_transfers_league_premier')).streak,
      1,
      '_league_ persistent pack records must not be modified by yesterday repair'
    );
  });

  test('isYesterdayArchivePlay falls through on stale today window.PUZZLE_DATE and _p{yesterday}.html triggers recordYesterdayRepair', () => {
    const liveNum = getGamePuzzleNum('top_transfers', today);
    const yestNum = liveNum - 1;
    const prevDate = globalThis.PUZZLE_DATE;
    const prevNum = globalThis.PUZZLE_NUMBER;
    try {
      // Stale shell date equal to today on _p{yesterday}.html must fall through to puzzleNum === liveNum - 1
      const d4 = shiftUtc(today, -4);
      const d5 = shiftUtc(today, -5);
      resetEnv(`/games/top_transfers_p${yestNum}.html`, {
        footy_v2_top_transfers: {
          played: 4,
          won: 4,
          streak: 4,
          bestStreak: 4,
          lastPlayedDate: d2,
          lastPuzzleNum: liveNum - 2,
          history: {
            [liveNum - 5]: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d5 },
            [liveNum - 4]: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d4 },
            [liveNum - 3]: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
            [liveNum - 2]: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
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
      globalThis.PUZZLE_DATE = today;
      globalThis.PUZZLE_NUMBER = yestNum;

      assert.strictEqual(
        isYesterdayArchivePlay('top_transfers', yestNum, today),
        true,
        'Stale window.PUZZLE_DATE === today must fall through and match yestNum === liveNum - 1'
      );
      assert.strictEqual(
        isYesterdayArchivePlay('top_transfers', liveNum - 2, today),
        false,
        'Historical _p{today-2}.html with stale today date must still return false'
      );
      assert.strictEqual(
        isYesterdayArchivePlay('top_transfers', liveNum, today),
        false,
        'Same-day _p{today}.html with stale today date must return false'
      );
      assert.strictEqual(
        isYesterdayArchivePlay('top_transfers', yestNum, today, { puzzleDate: today }),
        false,
        'Explicit extra.puzzleDate === today keeps top priority and returns false'
      );
      assert.strictEqual(
        isYesterdayArchivePlay('top_transfers', yestNum, today, { puzzleDate: d1 }),
        true,
        'Explicit extra.puzzleDate === yesterday keeps top priority and returns true'
      );

      // Stale 2-day-old _d1.html tab after UTC rollover must still return false
      globalThis.location.pathname = '/games/top_transfers_d1.html';
      globalThis.PUZZLE_DATE = d2;
      assert.strictEqual(
        isYesterdayArchivePlay('top_transfers', yestNum, today),
        false,
        'utcDayDiff(window.PUZZLE_DATE, today) > 1 must keep returning false'
      );

      // Completing _p{yesterday}.html triggers recordYesterdayRepair() and restores the streak
      globalThis.location.pathname = `/games/top_transfers_p${yestNum}.html`;
      globalThis.PUZZLE_DATE = today;
      const beforeMetrics = computeArcadeStreakMetrics(
        readAllDailyGameRecords(),
        today,
        getArcadeStreakState()
      );
      assert.strictEqual(beforeMetrics.currentArcadeStreak, 0);
      assert.strictEqual(beforeMetrics.comebackStatus, 'repair_available');

      const st = new FootyStorage('top_transfers');
      const res = st.recordResult(yestNum, true, 5, 5, true, 'win');
      assert.ok(res.arcadeStreakUpdate, 'arcadeStreakUpdate must be returned synchronously');
      assert.strictEqual(res.arcadeStreakUpdate.repaired, true);
      assert.ok(
        res.arcadeStreakUpdate.repairedDates.includes(d1),
        'repairedDates must include yesterday'
      );
      assert.strictEqual(res.arcadeStreakUpdate.lastPlayedDate, d1);
      assert.strictEqual(
        res.arcadeStreakUpdate.current,
        5,
        'Yesterday permalink repair must restore and extend the 4-day streak through yesterday to 5'
      );
      const afterMetrics = computeArcadeStreakMetrics(
        readAllDailyGameRecords(),
        today,
        getArcadeStreakState()
      );
      assert.strictEqual(afterMetrics.currentArcadeStreak, 5);
      assert.strictEqual(afterMetrics.comebackStatus, 'none');
    } finally {
      if (prevDate === undefined) delete globalThis.PUZZLE_DATE;
      else globalThis.PUZZLE_DATE = prevDate;
      if (prevNum === undefined) delete globalThis.PUZZLE_NUMBER;
      else globalThis.PUZZLE_NUMBER = prevNum;
    }
  });

  test('recordArcadeDailyPlay reconciles per-game streak drift when freezeUsed is true', () => {
    const d4 = shiftUtc(today, -4);
    const d5 = shiftUtc(today, -5);
    const d6 = shiftUtc(today, -6);
    resetEnv('/games/top_transfers.html', {
      footy_v2_top_transfers: {
        played: 6,
        won: 6,
        streak: 1,
        bestStreak: 5,
        lastPlayedDate: today,
        lastPuzzleNum: 10,
        history: {
          4: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d6 },
          5: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d5 },
          6: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d4 },
          7: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
          8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
          10: { won: true, outcome: 'win', score: 5, maxScore: 5, date: today },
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

    const update = recordArcadeDailyPlay(today);
    assert.strictEqual(update.freezeUsed, true);
    assert.strictEqual(update.current, 6);
    assert.strictEqual(update.freezes, 0);
    const reconciled = JSON.parse(ls.getItem('footy_v2_top_transfers'));
    assert.strictEqual(
      reconciled.streak,
      6,
      'recordArcadeDailyPlay must reconcile per-game streak drift when freezeUsed is true'
    );
    assert.strictEqual(reconciled.bestStreak, 6);
  });

  // Standalone loadStreakCore() fallback invokes runMilestoneHook on yesterday repair when current >= 3
  {
    const d4 = shiftUtc(today, -4);
    const d5 = shiftUtc(today, -5);
    const d6 = shiftUtc(today, -6);
    resetEnv('/games/top_transfers_d1.html', {
      footy_v2_top_transfers: {
        played: 6,
        won: 6,
        streak: 1,
        bestStreak: 5,
        lastPlayedDate: today,
        lastPuzzleNum: 10,
        history: {
          4: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d6 },
          5: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d5 },
          6: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d4 },
          7: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
          8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
          10: { won: true, outcome: 'win', score: 5, maxScore: 5, date: today },
        },
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 1,
        best: 5,
        freezes: 0,
        lastPlayedDate: today,
        lastEarnedAtStreak: 5,
        frozenDates: [],
        repairedDates: [],
      },
    });
    const savedHooks = runtimeState._st.h;
    const savedM = runtimeState._st.m;
    const milestoneCalls = [];
    try {
      runtimeState._st.h = undefined;
      runtimeState._st._ls = null;
      runtimeState._st.m = {
        e: (dateArg, optsArg) => {
          milestoneCalls.push({ dateArg, optsArg });
          return ['streak_7'];
        },
      };
      new FootyStorage('top_transfers').recordResult(9, true, 5, 5, true, 'win', {
        puzzleDate: d1,
      });
      await runtimeState._st._ls;
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(
        milestoneCalls.length,
        1,
        'Standalone loadStreakCore() fallback must invoke runMilestoneHook after yesterday repair'
      );
      assert.strictEqual(milestoneCalls[0].optsArg?.repairedYesterday, true);
      assert.strictEqual(milestoneCalls[0].optsArg?.preSaveRecord?.gameId, 'top_transfers');
      assert.strictEqual(milestoneCalls[0].optsArg?.preSaveRecord?.arcadeStreak?.current, 1);
      assert.strictEqual(getArcadeStreakState().current, 7);
    } finally {
      runtimeState._st.h = savedHooks;
      runtimeState._st.m = savedM;
    }
    passed++;
    console.log(
      '  PASS: Standalone loadStreakCore() fallback invokes runMilestoneHook on yesterday repair'
    );
  }

  // Cold-boot regression tests on built games/footy-ui.min.js without scheduleModalPrefetch or loadModal
  test('Cold-boot games/footy-ui.min.js preserves Streak Freeze offline and unlocks streak_7 on Yesterday Repair', () => {
    const uiMinUrl = pathToFileURL(path.join(ROOT, 'games', 'footy-ui.min.js')).href;
    const coldBootScript = `
      const assert = require('assert');
      const shiftUtc = (iso, delta) => {
        const [y, m, d] = iso.split('-').map(Number);
        return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
      };
      const makeStorage = () => {
        const map = new Map();
        return {
          getItem: (k) => (map.has(k) ? map.get(k) : null),
          setItem: (k, v) => map.set(k, String(v)),
          removeItem: (k) => map.delete(k),
          clear: () => map.clear(),
          get length() { return map.size; },
          key: (i) => Array.from(map.keys())[i] ?? null,
        };
      };
      const ls = makeStorage();
      const ss = makeStorage();
      let fetchCount = 0;
      globalThis.localStorage = ls;
      globalThis.sessionStorage = ss;
      globalThis.window = globalThis;
      globalThis.location = { pathname: '/games/top_transfers.html', search: '', href: 'https://playmaker.local/games/top_transfers.html' };
      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: false, language: 'en-US', userAgent: 'node-test' },
        configurable: true,
      });
      globalThis.document = {
        readyState: 'loading',
        documentElement: { lang: 'en', getAttribute: () => null, dataset: {} },
        head: { appendChild: () => {} },
        body: { appendChild: () => {} },
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {},
        removeEventListener: () => {},
        createElement: () => ({ style: {}, setAttribute: () => {}, classList: { add: () => {}, remove: () => {} } }),
      };
      globalThis.fetch = () => { fetchCount++; return Promise.reject(new Error('offline')); };

      (async () => {
        await import(${JSON.stringify(uiMinUrl)});
        const { FootyStorage } = globalThis.FootyUI;
        assert.ok(typeof FootyStorage === 'function', 'FootyStorage must be exposed by footy-ui.min.js');

        const today = new Date().toISOString().slice(0, 10);
        const d1 = shiftUtc(today, -1);
        const d2 = shiftUtc(today, -2);
        const d3 = shiftUtc(today, -3);
        const d4 = shiftUtc(today, -4);
        const d5 = shiftUtc(today, -5);
        const d6 = shiftUtc(today, -6);

        // 1) Cold-boot offline daily play with 5-day streak + 1 freeze
        ls.clear();
        ls.setItem('footy_v2_top_transfers', JSON.stringify({
          played: 5, won: 5, streak: 5, bestStreak: 5, lastPlayedDate: d2, lastPuzzleNum: 8,
          history: {
            4: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d6 },
            5: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d5 },
            6: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d4 },
            7: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
            8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
          },
        }));
        ls.setItem('footy_v2_arcade_streak', JSON.stringify({
          version: 1, current: 5, best: 5, freezes: 1, lastPlayedDate: d2, lastEarnedAtStreak: 5,
          frozenDates: [], repairedDates: [],
        }));

        const freezeRes = new FootyStorage('top_transfers').recordResult(10, true, 5, 5, false, 'win', { puzzleDate: today });
        assert.strictEqual(freezeRes.streak, 6, 'Cold-boot freeze must preserve per-game streak to 6');
        assert.strictEqual(freezeRes.bestStreak, 6);
        assert.ok(freezeRes.arcadeStreakUpdate, 'Cold-boot freeze must return arcadeStreakUpdate synchronously');
        assert.strictEqual(freezeRes.arcadeStreakUpdate.freezeUsed, true);
        assert.strictEqual(freezeRes.arcadeStreakUpdate.current, 6);
        assert.strictEqual(freezeRes.arcadeStreakUpdate.freezes, 0);
        assert.strictEqual(JSON.parse(ls.getItem('footy_v2_top_transfers')).streak, 6);
        assert.strictEqual(JSON.parse(ls.getItem('footy_v2_arcade_streak')).current, 6);
        assert.strictEqual(fetchCount, 0, 'Offline cold-boot streak freeze must make zero network requests');

        // 2) Cold-boot yesterday archive repair reaching 7-day streak unlocks streak_7 in footy_v2_milestones
        ls.clear();
        globalThis.location.pathname = '/games/top_transfers_d1.html';
        ls.setItem('footy_v2_top_transfers', JSON.stringify({
          played: 6, won: 6, streak: 1, bestStreak: 5, lastPlayedDate: today, lastPuzzleNum: 10,
          history: {
            4: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d6 },
            5: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d5 },
            6: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d4 },
            7: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d3 },
            8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
            10: { won: true, outcome: 'win', score: 5, maxScore: 5, date: today },
          },
        }));
        ls.setItem('footy_v2_arcade_streak', JSON.stringify({
          version: 1, current: 1, best: 5, freezes: 0, lastPlayedDate: today, lastEarnedAtStreak: 5,
          frozenDates: [], repairedDates: [],
        }));
        ls.setItem('footy_v2_milestones', JSON.stringify({
          version: 1, backfilled: true, unlocked: { first_win: { unlockedAt: d6 }, streak_3: { unlockedAt: d4 } },
        }));

        const repairRes = new FootyStorage('top_transfers').recordResult(9, true, 5, 5, true, 'win', { puzzleDate: d1 });
        assert.ok(repairRes.arcadeStreakUpdate, 'Cold-boot repair must return arcadeStreakUpdate synchronously');
        assert.strictEqual(repairRes.arcadeStreakUpdate.repaired, true);
        assert.strictEqual(repairRes.arcadeStreakUpdate.current, 7);
        assert.strictEqual(repairRes.streak, 6, 'Cold-boot repair must reconcile per-game streak to 6');

        // Wait for lazy milestone hook (queued on loadModal by runMilestoneHook) to settle
        await new Promise((r) => setTimeout(r, 150));
        const milestones = JSON.parse(ls.getItem('footy_v2_milestones') || '{}');
        assert.ok(
          milestones.unlocked && milestones.unlocked.streak_7,
          'Cold-boot 7-day yesterday repair must unlock streak_7 in footy_v2_milestones'
        );
      })().catch((err) => {
        console.error(err);
        process.exit(1);
      });
    `;
    execFileSync(process.execPath, ['-e', coldBootScript], {
      cwd: ROOT,
      stdio: 'pipe',
    });
  });

  test('Partial outcome preserves active streak on consecutive and protected days and starts at 1 from 0', () => {
    // Consecutive day partial preserves active streak (5 -> 5)
    resetEnv('/games/top_transfers.html', {
      footy_v2_top_transfers: {
        played: 5,
        won: 5,
        streak: 5,
        bestStreak: 5,
        lastPlayedDate: d1,
        lastPuzzleNum: 9,
        history: {
          9: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d1 },
        },
      },
    });
    const consecRes = new FootyStorage('top_transfers').recordResult(
      10,
      false,
      2,
      10,
      false,
      'partial',
      {
        puzzleDate: today,
      }
    );
    assert.strictEqual(consecRes.streak, 5, 'Consecutive partial must preserve active streak');
    assert.strictEqual(consecRes.bestStreak, 5);

    // Protected day (dayDiff === 2 with freeze covering yesterday) preserves active streak (4 -> 4)
    resetEnv('/games/top_transfers.html', {
      footy_v2_top_transfers: {
        played: 4,
        won: 4,
        streak: 4,
        bestStreak: 4,
        lastPlayedDate: d2,
        lastPuzzleNum: 8,
        history: {
          8: { won: true, outcome: 'win', score: 5, maxScore: 5, date: d2 },
        },
      },
      footy_v2_arcade_streak: {
        version: 1,
        current: 4,
        best: 4,
        freezes: 1,
        lastPlayedDate: d2,
        lastEarnedAtStreak: 0,
        frozenDates: [],
        repairedDates: [],
      },
    });
    const protectedRes = new FootyStorage('top_transfers').recordResult(
      10,
      false,
      1,
      10,
      false,
      'partial',
      {
        puzzleDate: today,
      }
    );
    assert.strictEqual(protectedRes.streak, 4, 'Protected-day partial must preserve active streak');

    // Consecutive day after loss (streak === 0) starts new streak at 1
    resetEnv('/games/top_transfers.html', {
      footy_v2_top_transfers: {
        played: 2,
        won: 1,
        streak: 0,
        bestStreak: 1,
        lastPlayedDate: d1,
        lastPuzzleNum: 9,
        history: {
          9: { won: false, outcome: 'loss', score: 0, maxScore: 10, date: d1 },
        },
      },
    });
    const fromZeroConsec = new FootyStorage('top_transfers').recordResult(
      10,
      false,
      1,
      10,
      false,
      'partial',
      {
        puzzleDate: today,
      }
    );
    assert.strictEqual(
      fromZeroConsec.streak,
      1,
      'Partial from 0 streak on consecutive day must set streak to 1'
    );

    // First-ever play with partial starts streak at 1
    resetEnv('/games/top_transfers.html', {});
    const freshPartial = new FootyStorage('top_transfers').recordResult(
      10,
      false,
      1,
      10,
      false,
      'partial',
      {
        puzzleDate: today,
      }
    );
    assert.strictEqual(freshPartial.streak, 1, 'First-ever partial play must set streak to 1');
    assert.strictEqual(freshPartial.bestStreak, 1);
  });

  assert.ok(lazyLoadCount >= 1, 'Lazy milestone hook should still attempt modal load on live play');
  console.log(`\nAll ${passed} synchronous streak-core and repair guard tests passed!`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
