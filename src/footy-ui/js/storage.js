// Persistent localStorage state, streaks, and archive in-progress tracking
import { todayStr } from './core.js';
import { getGamePuzzleNum, resolveIsBackInTime } from './registry.js';

// ────────────────────────────────────────────────────────
// 5. FootyStorage — Namespaced localStorage per game
// ────────────────────────────────────────────────────────
let storageScopeResolver = null;
const mainCache = new Map();
const ipCache = new Map();
const cloneMain = (d) => ({ ...d, history: { ...d.history } });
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
  const activeLeague =
    !isDailyOnly && typeof window !== 'undefined' && window.FootyLeagueMode?.active;
  const slug = activeLeague?.slug;
  const scopedGameId =
    (!isDailyOnly && storageScopeResolver?.(gameId)) ||
    (slug &&
    (activeLeague.gameId === gameId ||
      window.FootyLeagueMode?.LEAGUE_MODES?.[slug]?.includes(gameId))
      ? (activeLeague.gameId === gameId && activeLeague.storageGameId) || `${gameId}_league_${slug}`
      : gameId);
  const isLeagueScoped = Boolean(scopedGameId && String(scopedGameId).includes('_league_'));
  const isPersistentPack =
    opts && 'persistentPack' in opts ? Boolean(opts.persistentPack) : isLeagueScoped;
  const KEY = `footy_v2_${scopedGameId}`;
  const INPROGRESS_KEY = `footy_v2_${scopedGameId}_inprogress`;
  const resetMain = () => mainCache.delete(KEY);
  const resetIp = () => ipCache.delete(INPROGRESS_KEY);

  function loadRef() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) {
        resetMain();
        return { raw: null, data: normalizeMain(), todayDate: null, todayResult: null };
      }
      const cached = mainCache.get(KEY);
      if (cached && cached.raw === raw) return cached;
      const entry = {
        raw,
        data: normalizeMain(JSON.parse(raw)),
        todayDate: null,
        todayResult: null,
      };
      mainCache.set(KEY, entry);
      return entry;
    } catch (_) {
      resetMain();
    }
    return { raw: null, data: normalizeMain(), todayDate: null, todayResult: null };
  }

  function load() {
    return cloneMain(loadRef().data);
  }

  function save(data) {
    resetMain();
    try {
      const s = JSON.stringify(data);
      localStorage.setItem(KEY, s);
      mainCache.set(KEY, {
        raw: s,
        data: cloneMain(data),
        todayDate: null,
        todayResult: null,
      });
    } catch (_) {
      resetMain();
    }
  }

  function loadInProgressData() {
    try {
      const raw = localStorage.getItem(INPROGRESS_KEY);
      if (!raw) {
        resetIp();
        return null;
      }
      const cached = ipCache.get(INPROGRESS_KEY);
      if (cached && cached.raw === raw) return cached.data;
      const data = JSON.parse(raw);
      ipCache.set(INPROGRESS_KEY, { raw, data });
      return data;
    } catch (_) {
      resetIp();
      return null;
    }
  }

  /** Returns true if a history key belongs to a Back-in-Time archive puzzle */
  const isArchiveKey = (key) => typeof key === 'string' && key.startsWith('bit_');

  /**
   * Dynamically resolves whether a puzzle interaction should use archive ('bit_') storage
   * or today's live daily storage. Same-day _p{today} links resolve to daily mode even if
   * the caller passed isBackInTime=true.
   */
  function resolveArchiveMode(puzzleNum, isBackInTime) {
    if (!isBackInTime) return false;
    const p = (typeof window !== 'undefined' && window.location?.pathname) || '';
    if (/_p\d+\.html$/.test(p)) return resolveIsBackInTime(p, gameId, puzzleNum);
    if (/_d\d+\.html$/.test(p)) return true;
    const n = Number(puzzleNum);
    return !Number.isFinite(n) || n <= 0 || n !== getGamePuzzleNum(gameId);
  }

  /**
   * Computes whole UTC calendar days between two "YYYY-MM-DD" strings (toDateStr - fromDateStr).
   * Returns null if either input is missing or malformed.
   */
  function utcDayDiff(fromDateStr, toDateStr) {
    const parse = (s) => {
      const m = typeof s === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
      return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
    };
    const fromMs = parse(fromDateStr);
    const toMs = parse(toDateStr);
    return fromMs !== null && toMs !== null ? Math.round((toMs - fromMs) / 86400000) : null;
  }

  /** Returns active streak or 0 if lastPlayedDate is older than yesterday in UTC */
  function getActiveStreak(data) {
    const diff = data?.streak ? utcDayDiff(data.lastPlayedDate, todayStr()) : null;
    return diff !== null && diff <= 1 ? data.streak : 0;
  }

  /** Returns true if the user has already completed today's puzzle */
  this.hasPlayedToday = () => {
    const entry = loadRef();
    return entry.data.lastPlayedDate === todayStr() || Boolean(resolveTodayResult(entry));
  };

  function resolveTodayResult(entry) {
    const today = todayStr();
    if (entry.todayDate === today) return entry.todayResult;
    const d = entry.data;
    const lk =
      d.lastPlayedDate === today && d.lastPuzzleNum !== null ? String(d.lastPuzzleNum) : '';
    const res =
      lk && !isArchiveKey(lk) && d.history[lk]
        ? d.history[lk]
        : Object.entries(d.history || {}).find(
            ([k, v]) => !isArchiveKey(k) && v?.date === today
          )?.[1] || null;
    entry.todayDate = today;
    entry.todayResult = res;
    return res;
  }

  function writeRawInProgress(payload) {
    resetIp();
    try {
      const s = payload ? JSON.stringify(payload) : null;
      if (s) {
        localStorage.setItem(INPROGRESS_KEY, s);
        ipCache.set(INPROGRESS_KEY, { raw: s, data: payload });
      } else {
        localStorage.removeItem(INPROGRESS_KEY);
      }
    } catch (_) {
      resetIp();
    }
  }

  function getActiveInProgress() {
    const data = isPersistentPack
      ? Object.values(loadInProgressMap(false)).find((e) => e?.state)
      : loadInProgressData();
    return data?.state && (isPersistentPack || data.date === todayStr()) ? data : null;
  }

  function resolveTodayStatus(entry) {
    const d = entry.data;
    let res = resolveTodayResult(entry);
    if (!res) {
      const data = getActiveInProgress();
      if (data) return { status: 'in_progress', state: data.state, puzzleNum: data.puzzleNum };
      if (isPersistentPack) {
        const lk = d.lastPuzzleNum != null ? String(d.lastPuzzleNum) : '';
        res =
          (!isArchiveKey(lk) && d.history[lk]) ||
          Object.entries(d.history || {}).find(([k, v]) => !isArchiveKey(k) && v)?.[1];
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
    const d = loadRef().data;
    const histKey = archiveMode ? `bit_${puzzleNum}` : String(puzzleNum);
    const res = d.history[histKey] || null;
    // Strict date verification: ignore stale results from previous calendar dates or missing dates
    if (res && !archiveMode && !isPersistentPack && res.date !== todayStr()) {
      return null;
    }
    return res ? { ...res } : null;
  };

  /** Reset a specific puzzle from history (e.g. for replay / practice mode or recovering corrupt state) */
  this.resetPuzzle = (puzzleNum, isBackInTime = false) => {
    const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
    const d = load();
    const histKey = archiveMode ? `bit_${puzzleNum}` : String(puzzleNum);
    if (d.history[histKey]) {
      delete d.history[histKey];
      if (!archiveMode && String(d.lastPuzzleNum) === String(puzzleNum)) {
        d.lastPlayedDate = null;
        d.lastPuzzleNum = null;
      }
      save(d);
    } else {
      resetMain();
    }
    return d;
  };

  let lastMapWriteTs = 0;

  function loadInProgressMap(archiveMode) {
    try {
      const p = archiveMode
        ? JSON.parse(localStorage.getItem(`${INPROGRESS_KEY}_bit`) || 'null')
        : loadInProgressData();
      if (!p || typeof p !== 'object' || Array.isArray(p)) return {};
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
    } catch (_) {
      return {};
    }
  }

  function saveInProgressMap(map, archiveMode) {
    const nonEmpty = map && Object.keys(map).length ? map : null;
    if (!archiveMode) return writeRawInProgress(nonEmpty);
    try {
      const k = `${INPROGRESS_KEY}_bit`;
      if (nonEmpty) localStorage.setItem(k, JSON.stringify(nonEmpty));
      else localStorage.removeItem(k);
    } catch (_) {}
  }

  function pruneInProgressMap(map, archiveMode) {
    const today = todayStr();
    const ts = (e) =>
      typeof e.updatedAt === 'number' && !Number.isNaN(e.updatedAt)
        ? e.updatedAt
        : Date.parse(e.date) || 0;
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

  const normSec = (v, min = 0) => {
    const r = Math.round(Number(v));
    return Number.isFinite(r) && r >= min ? Math.min(3600, r) : null;
  };

  /** Save mid-game in-progress state for today's puzzle or a Back-in-Time archive puzzle */
  this.saveInProgress = (puzzleNum, state, isBackInTime = false) => {
    const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
    if (this.hasPlayedPuzzle(puzzleNum, archiveMode)) return;
    let payloadState = state;
    if (state && typeof state === 'object' && !Array.isArray(state)) {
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
    writeRawInProgress({ puzzleNum: Number(puzzleNum), date: todayStr(), state: payloadState });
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
    if (data.date !== todayStr() || Number(data.puzzleNum) !== Number(puzzleNum)) {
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

  const withActiveStreak = (d) => ({ ...d, streak: getActiveStreak(d) });

  /** Returns today's status and full stats in a single storage read pass */
  this.getLobbyState = () => {
    const entry = loadRef();
    return {
      todayStatus: resolveTodayStatus(entry),
      stats: withActiveStreak(cloneMain(entry.data)),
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
    const histKey = archiveMode ? `bit_${puzzleNum}` : String(puzzleNum);
    const existing = d.history[histKey];
    if (existing && (archiveMode || isPersistentPack || existing.date === today)) {
      return withActiveStreak(d);
    }
    const resolvedOutcome = outcome || (won ? 'win' : 'loss');
    const isPartial = resolvedOutcome === 'partial';

    if (!archiveMode) {
      const dayDiff = utcDayDiff(d.lastPlayedDate, today);
      const isConsecutiveDay = dayDiff === 1 || (isPersistentPack && dayDiff === 0);
      d.played++;
      if (won) {
        d.won++;
        d.streak = isConsecutiveDay ? d.streak + 1 : 1;
      } else if (isPartial) {
        // Partial success preserves streak only on consecutive UTC days
        d.streak = isConsecutiveDay ? d.streak : 0;
      } else {
        d.streak = 0;
      }
      d.bestStreak = Math.max(d.bestStreak, d.streak);
      d.lastPlayedDate = today;
      d.lastPuzzleNum = puzzleNum;
    }
    // Always record in history (even back-in-time, separately keyed)
    const base = {
      won,
      outcome: resolvedOutcome,
      score,
      maxScore,
      date: today,
      ...(solveTimeSec ? { solveTimeSec } : {}),
    };
    d.history[histKey] =
      extra && typeof extra === 'object' && !Array.isArray(extra) ? { ...extra, ...base } : base;
    save(d);
    return withActiveStreak(d);
  };

  /** Get full stats object */
  this.getStats = () => withActiveStreak(load());

  /** Get streak from stored data */
  this.getStreak = () => getActiveStreak(loadRef().data);

  /** Get best streak */
  this.getBestStreak = () => loadRef().data.bestStreak;
}

FootyStorage.setScopeResolver = setStorageScopeResolver;
