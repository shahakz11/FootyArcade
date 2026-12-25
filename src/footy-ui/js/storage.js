// Persistent localStorage state, streaks, and archive in-progress tracking
import { todayStr } from './core.js';
import { runtimeState, getLatchedBootIsBackInTime } from './state.js';
import { getGamePuzzleDate, getGamePuzzleNum, resolveIsBackInTime } from './registry.js';

// ────────────────────────────────────────────────────────
// 5. FootyStorage — Namespaced localStorage per game
// ────────────────────────────────────────────────────────
const ARCADE_STREAK_STORAGE_KEY = 'footy_v2_arcade_streak';

let storageScopeResolver = null;
const cache = new Map();

const runStreakHook = (fn) => {
  const st = runtimeState._st;
  if (st?.h) return fn(st.h);
  st?.l?.()
    .then(() => st.h && fn(st.h))
    .catch(() => {});
  return null;
};

const clearStorageCache = () => cache.clear();

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e) => {
    if (!e || e.key === null || e.key === undefined) {
      cache.clear();
    } else {
      cache.delete(e.key);
    }
  });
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
const isPlainObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
const isArchiveKey = (k) => k.startsWith('bit_');
const getHistKey = (n, bit) => (bit ? `bit_${n}` : String(n));
const parseUtcDate = (s) => {
  const m = typeof s === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
};
const utcDayDiff = (fromDateStr, toDateStr) => {
  const fromMs = parseUtcDate(fromDateStr);
  const toMs = parseUtcDate(toDateStr);
  return fromMs !== null && toMs !== null ? Math.round((toMs - fromMs) / 86400000) : null;
};
const shiftUtcDateStr = (dateStr, deltaDays) => {
  const ms = parseUtcDate(dateStr);
  return ms === null ? null : new Date(ms + deltaDays * 86400000).toISOString().slice(0, 10);
};
const isDateProtected = (d) => {
  if (!d) return false;
  const s = readCached(ARCADE_STREAK_STORAGE_KEY)?.d;
  return Boolean(s && (s.frozenDates?.includes(d) || s.repairedDates?.includes(d)));
};

const getActiveStreak = (d) => {
  const t = todayStr();
  const k = d?.streak ? utcDayDiff(d.lastPlayedDate, t) : null;
  return k !== null && ((k >= 0 && k <= 1) || (k === 2 && isDateProtected(shiftUtcDateStr(t, -1))))
    ? d.streak
    : 0;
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
const normalizeMain = (p = {}) => ({
  played: p.played || 0,
  won: p.won || 0,
  streak: p.streak || 0,
  bestStreak: p.bestStreak || 0,
  lastPlayedDate: p.lastPlayedDate || null,
  lastPuzzleNum: p.lastPuzzleNum ?? null,
  history: { ...p.history },
});

export function setStorageScopeResolver(fn) {
  storageScopeResolver = typeof fn === 'function' ? fn : null;
}

/**
 * @param {string} gameId — e.g. "top_transfers"
 * @param {{ dailyOnly?: boolean, persistentPack?: boolean }} [opts]
 */
export function FootyStorage(gameId, opts) {
  const isDailyOnly = Boolean(opts?.dailyOnly);
  const lm = !isDailyOnly && typeof window !== 'undefined' ? window.FootyLeagueMode : null;
  const activeLeague = lm?.active;
  const slug = activeLeague?.slug;
  const scopedGameId =
    (!isDailyOnly && storageScopeResolver?.(gameId)) ||
    (slug && (activeLeague.gameId === gameId || lm.LEAGUE_MODES?.[slug]?.includes(gameId))
      ? (activeLeague.gameId === gameId && activeLeague.storageGameId) || `${gameId}_league_${slug}`
      : gameId);
  const isLeagueScoped = Boolean(scopedGameId && String(scopedGameId).includes('_league_'));
  const isPersistentPack = Boolean(opts?.persistentPack ?? isLeagueScoped);
  const KEY = `footy_v2_${scopedGameId}`;
  const INPROGRESS_KEY = `footy_v2_${scopedGameId}_inprogress`;
  const IP_BIT_KEY = `${INPROGRESS_KEY}_bit`;
  const loadRef = () => readCached(KEY, normalizeMain) || { d: normalizeMain() };
  const load = () => cloneMain(loadRef().d);
  const save = (data) => writeCached(KEY, data, cloneMain(data));
  const loadInProgressData = () => readCached(INPROGRESS_KEY)?.d ?? null;
  const writeRawInProgress = (payload) => writeCached(INPROGRESS_KEY, payload, payload);

  const resolvePuzzleDate = (puzzleNum, explicitDate) => {
    const today = todayStr();
    if (isPersistentPack) return today;
    const explicit = typeof explicitDate === 'string' ? explicitDate : explicitDate?.puzzleDate;
    if (typeof explicit === 'string' && parseUtcDate(explicit) !== null) return explicit;
    const win = typeof window !== 'undefined' ? window : null;
    const winDate =
      (win && typeof win.PUZZLE_DATE === 'string' && win.PUZZLE_DATE) ||
      (typeof PUZZLE_DATE === 'string' ? PUZZLE_DATE : '');
    const derived = getGamePuzzleDate(gameId, puzzleNum, explicitDate);
    if (!derived) return today;
    if (winDate && derived === winDate) return derived;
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
    const p = (typeof window !== 'undefined' && window.location?.pathname) || '';
    const pm = p.match(/_p(\d+)\.html$/);
    if (pm) {
      const permNum = +pm[1];
      const n = Number(puzzleNum);
      if (!Number.isFinite(n) || n <= 0 || n === permNum) {
        const latched = getLatchedBootIsBackInTime(p);
        if (latched !== null) return latched;
      }
      return resolveIsBackInTime(p, gameId, puzzleNum);
    }
    if (/_d\d+\.html$/.test(p)) return true;
    const n = Number(puzzleNum);
    return !Number.isFinite(n) || n <= 0 || n !== getGamePuzzleNum(gameId);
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
    const todayKey = todayNum > 0 ? String(todayNum) : '';
    const todayEntry = todayKey && d.history[todayKey];
    const lk =
      d.lastPlayedDate === today && d.lastPuzzleNum !== null ? String(d.lastPuzzleNum) : '';
    entry.td = today;
    return (entry.tr =
      todayEntry && todayEntry.date === today
        ? todayEntry
        : lk && !isArchiveKey(lk) && d.history[lk] && d.history[lk].date === today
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
  this.hasPlayedPuzzle = (puzzleNum, isBackInTime = false) =>
    Boolean(this.getPuzzleResult(puzzleNum, isBackInTime));

  /** Get stored puzzle result or null */
  this.getPuzzleResult = (puzzleNum, isBackInTime = false) => {
    const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
    const res = loadRef().d.history[getHistKey(puzzleNum, archiveMode)] || null;
    // Strict date verification: match the puzzle's canonical UTC release date (or today for legacy/unregistered fixtures)
    if (res && !archiveMode && !isPersistentPack) {
      const expectedDate = getGamePuzzleDate(gameId, puzzleNum) || resolvePuzzleDate(puzzleNum);
      if (res.date !== expectedDate && res.date !== todayStr()) {
        return null;
      }
    }
    return res ? { ...res } : null;
  };

  /** Reset a specific puzzle from history (e.g. for replay / practice mode or recovering corrupt state) */
  this.resetPuzzle = (puzzleNum, isBackInTime = false) => {
    const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
    const d = load();
    const histKey = getHistKey(puzzleNum, archiveMode);
    if (d.history[histKey]) {
      const removed = d.history[histKey];
      delete d.history[histKey];
      if (!archiveMode) {
        d.played = Math.max(0, (d.played || 0) - 1);
        if (removed?.won) d.won = Math.max(0, (d.won || 0) - 1);
        if (String(d.lastPuzzleNum) === String(puzzleNum)) {
          let latestDate = null;
          let latestNum = null;
          let latestMs = -Infinity;
          for (const [k, v] of Object.entries(d.history)) {
            if (isArchiveKey(k) || !v) continue;
            const ms = parseUtcDate(v.date);
            const num = Number(k);
            if (ms !== null) {
              if (
                ms > latestMs ||
                (ms === latestMs && Number.isFinite(num) && (latestNum === null || num > latestNum))
              ) {
                latestMs = ms;
                latestDate = v.date;
                latestNum = Number.isFinite(num) ? num : k;
              }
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

  function loadInProgressMap(archiveMode) {
    const p = readCached(archiveMode ? IP_BIT_KEY : INPROGRESS_KEY)?.d;
    if (!isPlainObj(p)) return {};
    if (!archiveMode && p.puzzleNum != null && p.state) {
      return {
        [String(p.puzzleNum)]: {
          puzzleNum: Number(p.puzzleNum),
          date: p.date || todayStr(),
          updatedAt: Date.parse(p.date) || 0,
          state: p.state,
        },
      };
    }
    return { ...p };
  }

  function saveInProgressMap(map, archiveMode) {
    const nonEmpty = map && Object.keys(map).length ? map : null;
    writeCached(archiveMode ? IP_BIT_KEY : INPROGRESS_KEY, nonEmpty, nonEmpty);
  }

  function pruneInProgressMap(map, archiveMode) {
    const today = todayStr();
    const ts = (e) => (Number.isFinite(e.updatedAt) ? e.updatedAt : Date.parse(e.date) || 0);
    return Object.fromEntries(
      Object.entries(map || {})
        .filter(([, e]) => {
          if (!e || typeof e !== 'object' || !e.state) return false;
          if (!archiveMode) return true;
          const d = utcDayDiff(e.date, today);
          return d !== null && d <= 14;
        })
        .sort(([, a], [, b]) => ts(b) - ts(a))
        .slice(0, archiveMode ? 10 : 50)
    );
  }

  /** Clear any mid-game in-progress state */
  this.clearInProgress = (puzzleNum, isBackInTime = false) => {
    const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
    if (archiveMode || isPersistentPack) {
      if (puzzleNum == null) return;
      const map = loadInProgressMap(archiveMode);
      const key = String(puzzleNum);
      if (Object.prototype.hasOwnProperty.call(map, key)) {
        delete map[key];
        saveInProgressMap(map, archiveMode);
      }
      return;
    }
    writeRawInProgress(null);
  };

  /** Save mid-game in-progress state for today's puzzle or a Back-in-Time archive puzzle */
  this.saveInProgress = (puzzleNum, state, isBackInTime = false) => {
    const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
    if (this.hasPlayedPuzzle(puzzleNum, archiveMode)) return;
    let payloadState = state;
    if (isPlainObj(state)) {
      const t = this._solveTimer;
      const es = normSec(
        state.elapsedSec ?? (t?.isStarted?.() || t?.getElapsedSec?.() > 0 ? t.getElapsedSec() : NaN)
      );
      if (es !== null) payloadState = { ...state, elapsedSec: es };
    }
    if (archiveMode || isPersistentPack) {
      if (puzzleNum == null) return;
      try {
        const map = loadInProgressMap(archiveMode);
        const nowTs = Math.max(Date.now(), lastMapWriteTs + 1);
        lastMapWriteTs = nowTs;
        map[String(puzzleNum)] = {
          puzzleNum: Number(puzzleNum),
          date: todayStr(),
          updatedAt: nowTs,
          state: payloadState,
        };
        saveInProgressMap(pruneInProgressMap(map, archiveMode), archiveMode);
      } catch (_) {}
      return;
    }
    const puzzleDate = resolvePuzzleDate(puzzleNum);
    writeRawInProgress({ puzzleNum: Number(puzzleNum), date: puzzleDate, state: payloadState });
  };

  /** Retrieve in-progress state for current or archive puzzle, discarding if stale/mismatched */
  this.getInProgress = (puzzleNum, isBackInTime = false) => {
    const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
    if (this.hasPlayedPuzzle(puzzleNum, archiveMode)) return null;
    if (archiveMode || isPersistentPack) {
      if (puzzleNum == null) return null;
      const map = loadInProgressMap(archiveMode);
      const key = String(puzzleNum);
      const entry = map[key];
      if (!entry || typeof entry !== 'object') return null;
      if (archiveMode) {
        const daysOld = utcDayDiff(entry.date, todayStr());
        if (daysOld === null || daysOld > 14) {
          delete map[key];
          saveInProgressMap(map, true);
          return null;
        }
      }
      return entry.state || null;
    }
    const data = loadInProgressData();
    if (!data) return null;
    const expectedDate = resolvePuzzleDate(puzzleNum);
    if (
      (data.date !== expectedDate && data.date !== todayStr()) ||
      Number(data.puzzleNum) !== Number(puzzleNum)
    ) {
      // Stale or different day / different puzzle -> clean up to prevent spoilers
      this.clearInProgress();
      return null;
    }
    return data.state || null;
  };

  /** Returns true if there is an active mid-game in-progress session for today */
  this.hasInProgressToday = () => !this.hasPlayedToday() && Boolean(getActiveInProgress());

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
  this.recordResult = (
    puzzleNum,
    won,
    score,
    maxScore,
    isBackInTime = false,
    outcome = null,
    extra = null
  ) => {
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
    const resolvedOutcome = outcome || (won ? 'win' : 'loss');
    const isPartial = resolvedOutcome === 'partial';

    let arcadeStreakUpdate = null;

    if (!archiveMode) {
      if (!isPersistentPack) {
        arcadeStreakUpdate = runStreakHook((m) => m.p(recordDate));
      }
      const dayDiff = utcDayDiff(d.lastPlayedDate, recordDate);
      const isConsecutiveDay =
        dayDiff === 1 ||
        (dayDiff === 2 && !isPersistentPack && isDateProtected(shiftUtcDateStr(recordDate, -1))) ||
        (isPersistentPack && dayDiff === 0);
      d.played++;
      if (won) d.won++;
      if (dayDiff === null || dayDiff >= 0) {
        d.streak = won
          ? isConsecutiveDay
            ? d.streak + 1
            : 1
          : isPartial && isConsecutiveDay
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
      ...(solveTimeSec ? { solveTimeSec } : {}),
    };
    d.history[histKey] = isPlainObj(extra) ? { ...extra, ...base } : base;
    save(d);
    if (archiveMode && !isPersistentPack) {
      arcadeStreakUpdate = runStreakHook((m) =>
        m.y(gameId, puzzleNum, today, extra) ? m.r(today) : null
      );
    }
    const result = withActiveStreak(d);
    if (arcadeStreakUpdate) result.arcadeStreakUpdate = arcadeStreakUpdate;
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
