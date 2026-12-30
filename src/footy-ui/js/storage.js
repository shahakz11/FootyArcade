// Persistent localStorage state, streaks, and archive in-progress tracking
import { todayStr } from './core.js';
import { runtimeState, getBootBit } from './state.js';
import { getGamePuzzleDate, getGamePuzzleNum, resolveIsBackInTime } from './registry.js';
import {
  parseUtcDate,
  utcDayDiff,
  shiftUtcDateStr,
  isDateProtected,
  getActiveStreak,
} from './date-utils.js';

const loadStreakCore = () =>
  (runtimeState._st._ls ||= import('./streak-core.js').catch(() => {
    runtimeState._st._ls = null;
    return null;
  }));

// ────────────────────────────────────────────────────────
// 5. FootyStorage — Namespaced localStorage per game
// ────────────────────────────────────────────────────────
let storageScopeResolver = null;
const cache = new Map();

const runMilestoneHook = (fn) => {
  const st = runtimeState._st;
  if (st?.m) return fn(st.m);
  st?.l?.().then(
    () => st.m && fn(st.m),
    () => {}
  );
  return null;
};

const clearStorageCache = () => cache.clear();

const getStorageWin = () => (typeof window < 'u' ? window : null);

if (typeof getStorageWin()?.addEventListener === 'function') {
  getStorageWin().addEventListener('storage', (e) =>
    e?.key == null ? cache.clear() : cache.delete(e.key)
  );
}
const cloneMain = (d) => ({ ...d, history: { ...d.history } });
const readCached = (key, parse) => {
  try {
    const r = localStorage.getItem(key);
    if (r) {
      const c = cache.get(key);
      if (c?.r === r) return c;
      const d = JSON.parse(r);
      const e = { r, d: parse ? parse(d) : d };
      cache.set(key, e);
      return e;
    }
  } catch (_) {}
  cache.delete(key);
  return null;
};
const isStr = (v) => typeof v === 'string';
const isPlainObj = (v) => !!(v && typeof v === 'object' && !Array.isArray(v));
const isArchiveKey = (k) => k.startsWith('bit_');
const getHistKey = (n, bit) => (bit ? `bit_${n}` : String(n));
const isBitExpired = (date, t = todayStr()) => {
  const d = utcDayDiff(date, t);
  return d === null || d > 14;
};
const withActiveStreak = (d) => ({ ...d, streak: getActiveStreak(d) });
const normSec = (v, min = 0) => {
  const r = Math.round(Number(v));
  return Number.isFinite(r) && r >= min ? Math.min(3600, r) : null;
};
const writeCached = (key, data, cachedData) => {
  cache.delete(key);
  try {
    const s = data ? JSON.stringify(data) : null;
    if (s) {
      localStorage.setItem(key, s);
      cache.set(key, { r: s, d: cachedData });
    } else {
      localStorage.removeItem(key);
    }
  } catch (_) {}
};
const normCount = (v) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const normalizeMain = (p) => {
  const o = isPlainObj(p) ? p : {};
  const played = normCount(o.played);
  return {
    played,
    won: Math.min(played, normCount(o.won)),
    streak: normCount(o.streak),
    bestStreak: normCount(o.bestStreak),
    lastPlayedDate: isStr(o.lastPlayedDate) && o.lastPlayedDate ? o.lastPlayedDate : null,
    lastPuzzleNum: o.lastPuzzleNum ?? null,
    history: isPlainObj(o.history) ? { ...o.history } : {},
  };
};

export function setStorageScopeResolver(fn) {
  storageScopeResolver = typeof fn === 'function' ? fn : null;
}

/**
 * @param {string} gameId — e.g. "top_transfers"
 * @param {{ dailyOnly?: boolean, persistentPack?: boolean }} [opts]
 */
export function FootyStorage(gameId, opts) {
  const isDailyOnly = !!opts?.dailyOnly;
  const lm = !isDailyOnly ? getStorageWin()?.FootyLeagueMode || null : null;
  const activeLeague = lm?.active;
  const slug = activeLeague?.slug;
  const scopedGameId =
    (!isDailyOnly && storageScopeResolver?.(gameId)) ||
    (slug && (activeLeague.gameId === gameId || lm.LEAGUE_MODES?.[slug]?.includes(gameId))
      ? (activeLeague.gameId === gameId && activeLeague.storageGameId) || `${gameId}_league_${slug}`
      : gameId);
  const isPersistentPack = !!(
    opts?.persistentPack ?? String(scopedGameId || '').includes('_league_')
  );
  const KEY = `footy_v2_${scopedGameId}`;
  const INPROGRESS_KEY = `${KEY}_inprogress`;
  const IP_BIT_KEY = `${INPROGRESS_KEY}_bit`;
  const loadRef = () => readCached(KEY, normalizeMain) || { d: normalizeMain() };
  const load = () => cloneMain(loadRef().d);
  const save = (data) => writeCached(KEY, data, cloneMain(data));
  const loadInProgressData = () => readCached(INPROGRESS_KEY)?.d ?? null;
  const writeRawInProgress = (payload) => writeCached(INPROGRESS_KEY, payload, payload);

  const resolvePuzzleDate = (puzzleNum, explicitDate) => {
    const today = todayStr();
    if (isPersistentPack) return today;
    const explicit = isStr(explicitDate) ? explicitDate : explicitDate?.puzzleDate;
    if (parseUtcDate(explicit) !== null) return explicit;
    const win = getStorageWin();
    const winDate =
      (isStr(win?.PUZZLE_DATE) && win.PUZZLE_DATE) ||
      (typeof PUZZLE_DATE < 'u' && isStr(PUZZLE_DATE) ? PUZZLE_DATE : '');
    const validWinDate = winDate && parseUtcDate(winDate) !== null;
    if (validWinDate) {
      const winGameId = isStr(win?.GAME_ID) ? win.GAME_ID : '';
      const winPuzzleNum = Number(win?.PUZZLE_NUMBER);
      const n = Number(puzzleNum);
      const numMatches =
        !Number.isFinite(winPuzzleNum) ||
        winPuzzleNum <= 0 ||
        !Number.isFinite(n) ||
        n <= 0 ||
        Math.floor(n) === Math.floor(winPuzzleNum);
      if ((!winGameId || winGameId === gameId) && numMatches) {
        return winDate;
      }
    }
    const derived = getGamePuzzleDate(gameId, puzzleNum, explicitDate);
    if (!derived) return today;
    if (validWinDate && derived === winDate) return derived;
    const offset = utcDayDiff(derived, today);
    return offset !== null && offset >= 0 && offset <= 3 ? derived : today;
  };

  /**
   * Dynamically resolves whether a puzzle interaction should use archive ('bit_') storage
   * or daily storage. Same-day _p{today} links resolve to daily mode even if the caller
   * passed isBackInTime=true, while live daily play (isBackInTime=false) stays in daily mode
   * and anchors its date to the puzzle's canonical UTC release date rather than live todayStr().
   */
  function resolveArchiveMode(puzzleNum, isBackInTime) {
    if (!isBackInTime) return false;
    const p = getStorageWin()?.location?.pathname || '';
    const n = Number(puzzleNum);
    const bad = !Number.isFinite(n) || n <= 0;
    const pm = p.match(/_p(\d+)\.html$/);
    if (pm) {
      return (
        (bad || n === +pm[1] ? getBootBit(p) : null) ?? resolveIsBackInTime(p, gameId, puzzleNum)
      );
    }
    return /_d\d+\.html$/.test(p) || bad || n !== getGamePuzzleNum(gameId);
  }

  /** Returns true if the user has already completed today's puzzle */
  this.hasPlayedToday = () => {
    const entry = loadRef();
    if (resolveTodayResult(entry)) return true;
    return entry.d.lastPlayedDate === todayStr() && Object.keys(entry.d.history).length === 0;
  };

  function resolveTodayResult(entry) {
    const today = todayStr();
    if (entry.td === today) return entry.tr;
    const d = entry.d;
    const todayNum = !isPersistentPack ? getGamePuzzleNum(gameId, today) : 0;
    const todayEntry = todayNum > 0 && d.history[todayNum];
    const lk =
      d.lastPlayedDate === today && d.lastPuzzleNum !== null ? String(d.lastPuzzleNum) : '';
    entry.td = today;
    return (entry.tr =
      todayEntry?.date === today
        ? todayEntry
        : lk && !isArchiveKey(lk) && d.history[lk]?.date === today
          ? d.history[lk]
          : Object.entries(d.history).find(
              ([k, v]) => !isArchiveKey(k) && v?.date === today
            )?.[1] || null);
  }

  function getActiveInProgress() {
    const data = isPersistentPack
      ? Object.values(loadInProgressMap(false)).find((e) => e?.state)
      : loadInProgressData();
    return data?.state && (isPersistentPack || data.date === todayStr()) ? data : null;
  }

  function resolveTodayStatus(entry) {
    const d = entry.d;
    let res = resolveTodayResult(entry);
    if (!res) {
      const data = getActiveInProgress();
      if (data) return { status: 'in_progress', state: data.state, puzzleNum: data.puzzleNum };
      if (isPersistentPack) {
        const lk = d.lastPuzzleNum != null ? String(d.lastPuzzleNum) : '';
        res =
          (!isArchiveKey(lk) && d.history[lk]) ||
          Object.entries(d.history).find(([k, v]) => !isArchiveKey(k) && v)?.[1];
      }
    }
    if (!res) return { status: 'unplayed' };
    const outcome =
      res.won || res.outcome === 'win' ? 'win' : res.outcome === 'partial' ? 'partial' : 'loss';
    return {
      status: outcome === 'win' ? 'won' : outcome,
      score: res.score,
      maxScore: res.maxScore,
      outcome,
    };
  }

  /** Returns today's completed result if present */
  this.getTodayResult = () => {
    const res = resolveTodayResult(loadRef());
    return res ? { ...res } : null;
  };

  /** Returns true if this specific puzzleNum is already in history */
  this.hasPlayedPuzzle = (puzzleNum, isBackInTime) =>
    !!this.getPuzzleResult(puzzleNum, isBackInTime);

  /** Get stored puzzle result or null */
  this.getPuzzleResult = (puzzleNum, isBackInTime) => {
    const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
    const res = loadRef().d.history[getHistKey(puzzleNum, archiveMode)] || null;
    // Strict date verification: match the puzzle's canonical UTC release date (or today for legacy/unregistered fixtures)
    if (
      res &&
      !archiveMode &&
      !isPersistentPack &&
      res.date !== (getGamePuzzleDate(gameId, puzzleNum) || resolvePuzzleDate(puzzleNum)) &&
      res.date !== todayStr()
    ) {
      return null;
    }
    return res ? { ...res } : null;
  };

  /** Reset a specific puzzle from history (e.g. for replay / practice mode or recovering corrupt state) */
  this.resetPuzzle = (puzzleNum, isBackInTime) => {
    const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
    const d = load();
    const histKey = getHistKey(puzzleNum, archiveMode);
    if (d.history[histKey]) {
      const removed = d.history[histKey];
      delete d.history[histKey];
      if (!archiveMode) {
        d.played = Math.max(0, d.played - 1);
        if (removed.won) d.won = Math.max(0, d.won - 1);
        if (String(d.lastPuzzleNum) === String(puzzleNum)) {
          let latestDate = null,
            latestNum = null,
            latestMs = -Infinity;
          for (const [k, v] of Object.entries(d.history)) {
            const ms = !isArchiveKey(k) && v ? parseUtcDate(v.date) : null;
            const num = Number(k);
            if (
              ms !== null &&
              (ms > latestMs ||
                (ms === latestMs &&
                  Number.isFinite(num) &&
                  (latestNum === null || num > latestNum)))
            ) {
              latestMs = ms;
              latestDate = v.date;
              latestNum = Number.isFinite(num) ? num : k;
            }
          }
          d.lastPlayedDate = latestDate;
          d.lastPuzzleNum = latestNum;
        }
      }
      save(d);
    } else {
      cache.delete(KEY);
    }
    return d;
  };

  let lastMapWriteTs = 0;
  const mapKey = (archiveMode) => (archiveMode ? IP_BIT_KEY : INPROGRESS_KEY);

  function loadInProgressMap(archiveMode) {
    const p = readCached(mapKey(archiveMode))?.d;
    if (!isPlainObj(p)) return {};
    if (!archiveMode && p.puzzleNum != null && p.state) {
      return {
        [p.puzzleNum]: {
          puzzleNum: Number(p.puzzleNum),
          date: p.date || todayStr(),
          updatedAt: Date.parse(p.date) || 0,
          state: p.state,
        },
      };
    }
    return { ...p };
  }

  const saveInProgressMap = (m, am) =>
    writeCached(mapKey(am), (m = m && Object.keys(m).length ? m : null), m);

  function pruneInProgressMap(map, archiveMode) {
    const today = todayStr();
    const ts = (e) => (Number.isFinite(e.updatedAt) ? e.updatedAt : Date.parse(e.date) || 0);
    return Object.fromEntries(
      Object.entries(map || {})
        .filter(
          ([, e]) => isPlainObj(e) && e.state && (!archiveMode || !isBitExpired(e.date, today))
        )
        .sort(([, a], [, b]) => ts(b) - ts(a))
        .slice(0, archiveMode ? 10 : 50)
    );
  }

  const withIp = (n, am, fn, fb) => (n == null ? fb : fn(loadInProgressMap(am), n));

  /** Clear any mid-game in-progress state */
  this.clearInProgress = (puzzleNum, isBackInTime) => {
    const am = resolveArchiveMode(puzzleNum, isBackInTime);
    if (am || isPersistentPack) {
      withIp(puzzleNum, am, (map, key) => {
        if (Object.hasOwn(map, key)) {
          delete map[key];
          saveInProgressMap(map, am);
        }
      });
      return;
    }
    writeRawInProgress(null);
  };

  /** Save mid-game in-progress state for today's puzzle or a Back-in-Time archive puzzle */
  this.saveInProgress = (puzzleNum, state, isBackInTime) => {
    const am = resolveArchiveMode(puzzleNum, isBackInTime);
    if (this.hasPlayedPuzzle(puzzleNum, am)) return;
    let payloadState = state;
    if (isPlainObj(state)) {
      const t = this._solveTimer;
      const es = normSec(
        state.elapsedSec ?? (t?.isStarted?.() || t?.getElapsedSec?.() > 0 ? t.getElapsedSec() : NaN)
      );
      const p = state.pendingLoss;
      const lv = state.lives;
      const delP = p === false || (p !== undefined && p !== true && lv > 0);
      const keepP =
        p !== true &&
        p !== false &&
        typeof lv === 'number' &&
        lv <= 0 &&
        this.getInProgress(puzzleNum, am)?.pendingLoss;
      if (es !== null || delP || keepP) {
        payloadState = { ...state };
        if (es !== null) payloadState.elapsedSec = es;
        if (delP) delete payloadState.pendingLoss;
        else if (keepP) payloadState.pendingLoss = true;
      }
    }
    if (am || isPersistentPack) {
      withIp(puzzleNum, am, (map, key) => {
        try {
          lastMapWriteTs = Math.max(Date.now(), lastMapWriteTs + 1);
          map[key] = {
            puzzleNum: Number(puzzleNum),
            date: todayStr(),
            updatedAt: lastMapWriteTs,
            state: payloadState,
          };
          saveInProgressMap(pruneInProgressMap(map, am), am);
        } catch (_) {}
      });
      return;
    }
    writeRawInProgress({
      puzzleNum: Number(puzzleNum),
      date: resolvePuzzleDate(puzzleNum),
      state: payloadState,
    });
  };

  this.markPendingLoss = (puzzleNum, state, isBackInTime) => {
    const am = resolveArchiveMode(puzzleNum, isBackInTime);
    if (this.hasPlayedPuzzle(puzzleNum, am)) return false;
    const base = isPlainObj(state) ? state : this.getInProgress(puzzleNum, am) || {};
    this.saveInProgress(
      puzzleNum,
      { ...base, lives: base.lives < 0 ? base.lives : 0, pendingLoss: true },
      am
    );
    return true;
  };

  this.clearPendingLoss = (puzzleNum, isBackInTime) => {
    if (getStorageWin()?.FootyPassAndPlay?.isActive?.()) return false;
    const am = resolveArchiveMode(puzzleNum, isBackInTime),
      cur = this.getInProgress(puzzleNum, am);
    return !!(
      isPlainObj(cur) &&
      cur.pendingLoss &&
      (this.saveInProgress(puzzleNum, { ...cur, pendingLoss: false }, am), 1)
    );
  };

  this.hasPendingLoss = (puzzleNum, isBackInTime) =>
    !!this.getInProgress(puzzleNum, isBackInTime)?.pendingLoss;

  /** Retrieve in-progress state for current or archive puzzle, discarding if stale/mismatched */
  this.getInProgress = (puzzleNum, isBackInTime) => {
    const am = resolveArchiveMode(puzzleNum, isBackInTime);
    if (this.hasPlayedPuzzle(puzzleNum, am)) return null;
    if (am || isPersistentPack) {
      return withIp(
        puzzleNum,
        am,
        (map, key) => {
          const entry = map[key];
          if (!isPlainObj(entry)) return null;
          if (am && isBitExpired(entry.date)) {
            delete map[key];
            saveInProgressMap(map, true);
            return null;
          }
          return entry.state || null;
        },
        null
      );
    }
    const data = loadInProgressData();
    if (!data) return null;
    if (
      (data.date !== resolvePuzzleDate(puzzleNum) && data.date !== todayStr()) ||
      Number(data.puzzleNum) !== Number(puzzleNum)
    ) {
      this.clearInProgress();
      return null;
    }
    return data.state || null;
  };

  /** Returns true if there is an active mid-game in-progress session for today */
  this.hasInProgressToday = () => !this.hasPlayedToday() && !!getActiveInProgress();

  /** Returns comprehensive today status: 'won' | 'partial' | 'loss' | 'in_progress' | 'unplayed' */
  this.getTodayStatus = () => resolveTodayStatus(loadRef());

  /** Returns today's status and full stats in a single storage read pass */
  this.getLobbyState = () => {
    const entry = loadRef();
    return {
      todayStatus: resolveTodayStatus(entry),
      stats: withActiveStreak(cloneMain(entry.d)),
      archiveHistory: entry.d.history || {},
    };
  };

  /** Record a completed game result */
  this.recordResult = (puzzleNum, won, score, maxScore, isBackInTime, outcome, extra) => {
    const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
    const tmSec = this._solveTimer?.stop?.();
    const solveTimeSec = normSec(extra?.solveTimeSec, 1) ?? normSec(tmSec, 1);
    this.clearInProgress(puzzleNum, archiveMode);
    const d = load();
    const today = todayStr();
    const recordDate = archiveMode ? today : resolvePuzzleDate(puzzleNum, extra?.puzzleDate);
    const histKey = getHistKey(puzzleNum, archiveMode);
    const existing = d.history[histKey];
    if (
      existing &&
      (archiveMode || isPersistentPack || existing.date === recordDate || existing.date === today)
    ) {
      return withActiveStreak(d);
    }
    const streakHooks = runtimeState._st?.h,
      resolvedOutcome = outcome || (won ? 'win' : 'loss'),
      isDaily = !isPersistentPack && !archiveMode,
      isRepair =
        !isPersistentPack &&
        archiveMode &&
        Boolean(streakHooks?.y?.(gameId, puzzleNum, today, extra)),
      preSaveMilestoneOpts =
        isDaily || isRepair
          ? {
              preSaveRecord: {
                gameId: scopedGameId,
                record: cloneMain(d),
                arcadeStreak: streakHooks?.g?.() || null,
              },
              repairedYesterday: isRepair,
            }
          : null;

    let arcadeStreakUpdate = null;

    if (!archiveMode) {
      if (isDaily) {
        if (streakHooks?.p) arcadeStreakUpdate = streakHooks.p(recordDate);
        else loadStreakCore().then((m) => m?.recordArcadeDailyPlay?.(recordDate));
      }
      const dayDiff = utcDayDiff(d.lastPlayedDate, recordDate),
        isConsecutiveDay =
          dayDiff === 1 ||
          (dayDiff === 2 &&
            !isPersistentPack &&
            isDateProtected(shiftUtcDateStr(recordDate, -1))) ||
          (isPersistentPack && dayDiff === 0);
      d.played++;
      if (won) d.won++;
      if (dayDiff === null || dayDiff >= 0) {
        d.streak = won
          ? isConsecutiveDay
            ? d.streak + 1
            : 1
          : resolvedOutcome === 'partial' && isConsecutiveDay
            ? d.streak
            : 0;
        d.bestStreak = Math.max(d.bestStreak, d.streak);
        d.lastPlayedDate = recordDate;
        d.lastPuzzleNum = puzzleNum;
      }
    }
    // Always record in history (even back-in-time, separately keyed)
    const base = {
      won,
      outcome: resolvedOutcome,
      score,
      maxScore,
      date: recordDate,
    };
    if (solveTimeSec) base.solveTimeSec = solveTimeSec;
    const sanitizedExtra = isPlainObj(extra)
      ? Array.isArray(extra.guessHistory) && extra.guessHistory.length > 40
        ? { ...extra, guessHistory: extra.guessHistory.slice(-40) }
        : extra
      : null;
    const preSaveFallback =
      !isPersistentPack && archiveMode && !streakHooks?.y ? cloneMain(d) : null;
    d.history[histKey] = sanitizedExtra ? { ...sanitizedExtra, ...base } : base;
    save(d);
    if (isRepair) arcadeStreakUpdate = streakHooks?.r?.(today) || null;
    else if (preSaveFallback) {
      loadStreakCore().then((m) => {
        if (!m?.isYesterdayArchivePlay?.(gameId, puzzleNum, today, extra)) return;
        const preArcade = m.getArcadeStreakState?.() || null;
        const upd = m.recordYesterdayRepair?.(today);
        if (upd?.repaired && !upd.alreadyCounted && upd.current >= 3) {
          runMilestoneHook((mh) =>
            mh.e?.(recordDate, {
              preSaveRecord: {
                gameId: scopedGameId,
                record: preSaveFallback,
                arcadeStreak: preArcade,
              },
              repairedYesterday: true,
            })
          );
        }
      });
    }
    const result = withActiveStreak(arcadeStreakUpdate?.repaired ? load() : d);
    if (
      isDaily ||
      (arcadeStreakUpdate?.repaired &&
        !arcadeStreakUpdate.alreadyCounted &&
        arcadeStreakUpdate.current >= 3)
    ) {
      const u = runMilestoneHook((m) => m.e?.(recordDate, preSaveMilestoneOpts));
      if (u?.length) result.newlyUnlockedMilestones = u;
    }
    if (isDaily) {
      try {
        const rawRem = localStorage.getItem('footy_v2_reminder_prefs');
        if (rawRem?.includes('"pushEnabled":true')) {
          const rem = JSON.parse(rawRem);
          if (rem?.pushEnabled && rem.lastSyncedPlayedUtcDate !== recordDate) {
            Promise.resolve(getStorageWin()?.FootyUI?.syncPushPlayedToday?.(recordDate)).catch(
              () => {}
            );
          }
        }
      } catch (_) {}
    }
    if (arcadeStreakUpdate) result.arcadeStreakUpdate = arcadeStreakUpdate;
    runtimeState._pc?.();
    return result;
  };

  /** Get full stats object */
  this.getStats = () => withActiveStreak(load());

  /** Get streak from stored data */
  this.getStreak = () => getActiveStreak(loadRef().d);

  /** Get best streak */
  this.getBestStreak = () => loadRef().d.bestStreak;
}

FootyStorage.setScopeResolver = setStorageScopeResolver;

runtimeState._st = Object.assign(runtimeState._st || {}, {
  readCached,
  writeCached,
  normalizeMain,
  clearStorageCache,
  utcDayDiff,
  shiftUtcDateStr,
});
