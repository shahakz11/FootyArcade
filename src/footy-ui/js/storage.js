// Persistent localStorage state, streaks, and archive in-progress tracking
import { getGamePuzzleNum, resolveIsBackInTime } from './registry.js';

// ────────────────────────────────────────────────────────
// 5. FootyStorage — Namespaced localStorage per game
// ────────────────────────────────────────────────────────
let storageScopeResolver = null;

export function setStorageScopeResolver(fn) {
  storageScopeResolver = typeof fn === 'function' ? fn : null;
}

/**
 * @param {string} gameId — e.g. "top_transfers"
 * @param {{ dailyOnly?: boolean }} [opts]
 */
export function FootyStorage(gameId, opts) {
  const isDailyOnly = Boolean(opts && opts.dailyOnly);
  const activeLeague =
    !isDailyOnly &&
    typeof window !== 'undefined' &&
    window.FootyLeagueMode &&
    window.FootyLeagueMode.active;
  const resolverScopedId =
    !isDailyOnly && typeof storageScopeResolver === 'function' && storageScopeResolver(gameId);
  const isNativeLeagueScoped = Boolean(
    activeLeague && activeLeague.gameId === gameId && activeLeague.slug
  );
  const scopedGameId =
    resolverScopedId ||
    (isNativeLeagueScoped
      ? activeLeague.storageGameId || `${gameId}_league_${activeLeague.slug}`
      : gameId);
  const isLeagueScoped =
    isNativeLeagueScoped ||
    (Boolean(scopedGameId) && String(scopedGameId).indexOf('_league_') !== -1);
  const KEY = `footy_v2_${scopedGameId}`;
  const INPROGRESS_KEY = `footy_v2_${scopedGameId}_inprogress`;
  let cachedMainRaw = undefined;
  let cachedMainData = null;
  let cachedInProgressRaw = undefined;
  let cachedInProgressData = null;

  function invalidateMainCache() {
    cachedMainRaw = undefined;
    cachedMainData = null;
  }

  function invalidateInProgressCache() {
    cachedInProgressRaw = undefined;
    cachedInProgressData = null;
  }

  function cloneMainData(d) {
    return {
      played: d.played,
      won: d.won,
      streak: d.streak,
      bestStreak: d.bestStreak,
      lastPlayedDate: d.lastPlayedDate,
      lastPuzzleNum: d.lastPuzzleNum,
      history: Object.assign({}, d.history),
    };
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (cachedMainData !== null && raw === cachedMainRaw) {
        return cloneMainData(cachedMainData);
      }
      if (raw) {
        const parsed = JSON.parse(raw);
        const normalized = {
          played: parsed.played || 0,
          won: parsed.won || 0,
          streak: parsed.streak || 0,
          bestStreak: parsed.bestStreak || 0,
          lastPlayedDate: parsed.lastPlayedDate || null,
          lastPuzzleNum: parsed.lastPuzzleNum !== undefined ? parsed.lastPuzzleNum : null,
          history: parsed.history ? Object.assign({}, parsed.history) : {},
        };
        cachedMainRaw = raw;
        cachedMainData = normalized;
        return cloneMainData(normalized);
      }
      cachedMainRaw = raw;
      cachedMainData = null;
    } catch (_) {
      invalidateMainCache();
    }
    return {
      played: 0,
      won: 0,
      streak: 0,
      bestStreak: 0,
      lastPlayedDate: null,
      lastPuzzleNum: null,
      history: {},
    };
  }

  function save(data) {
    invalidateMainCache();
    try {
      const serialized = JSON.stringify(data);
      localStorage.setItem(KEY, serialized);
      cachedMainRaw = serialized;
      cachedMainData = cloneMainData(data);
    } catch (_) {
      invalidateMainCache();
    }
  }

  function loadInProgressData() {
    try {
      const raw = localStorage.getItem(INPROGRESS_KEY);
      if (cachedInProgressRaw !== undefined && raw === cachedInProgressRaw) {
        return cachedInProgressData;
      }
      if (!raw) {
        cachedInProgressRaw = raw;
        cachedInProgressData = null;
        return null;
      }
      const parsed = JSON.parse(raw);
      cachedInProgressRaw = raw;
      cachedInProgressData = parsed;
      return parsed;
    } catch (_) {
      invalidateInProgressCache();
      return null;
    }
  }

  /** Returns today's ISO date string "YYYY-MM-DD" */
  function todayStr() {
    return new Date().toISOString().slice(0, 10);
  }

  /** Returns true if a history key belongs to a Back-in-Time archive puzzle */
  function isArchiveKey(key) {
    return typeof key === 'string' && key.startsWith('bit_');
  }

  /**
   * Dynamically resolves whether a puzzle interaction should use archive ('bit_') storage
   * or today's live daily storage. Same-day _p{today} links resolve to daily mode even if
   * the caller passed isBackInTime=true.
   */
  function resolveArchiveMode(puzzleNum, isBackInTime) {
    if (!isBackInTime) return false;
    const p = (typeof window !== 'undefined' && window.location?.pathname) || '';
    if (/_p\d+\.html$/.test(p)) {
      return resolveIsBackInTime(p, gameId, puzzleNum);
    }
    if (/_d\d+\.html$/.test(p)) return true;
    const numericPuzzle = Number(puzzleNum);
    if (!Number.isFinite(numericPuzzle) || numericPuzzle <= 0) return true;
    const liveTodayNum = getGamePuzzleNum(gameId);
    if (liveTodayNum > 0 && numericPuzzle === liveTodayNum) {
      return false;
    }
    return true;
  }

  /**
   * Computes whole UTC calendar days between two "YYYY-MM-DD" strings (toDateStr - fromDateStr).
   * Returns null if either input is missing or malformed.
   */
  function utcDayDiff(fromDateStr, toDateStr) {
    if (typeof fromDateStr !== 'string' || typeof toDateStr !== 'string') return null;
    const fromMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fromDateStr);
    const toMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(toDateStr);
    if (!fromMatch || !toMatch) return null;
    const fromMs = Date.UTC(Number(fromMatch[1]), Number(fromMatch[2]) - 1, Number(fromMatch[3]));
    const toMs = Date.UTC(Number(toMatch[1]), Number(toMatch[2]) - 1, Number(toMatch[3]));
    return Math.round((toMs - fromMs) / 86400000);
  }

  /** Returns active streak or 0 if lastPlayedDate is older than yesterday in UTC */
  function getActiveStreak(data) {
    if (!data || !data.streak) return 0;
    const daysSinceLast = utcDayDiff(data.lastPlayedDate, todayStr());
    if (daysSinceLast === null || daysSinceLast > 1) {
      return 0;
    }
    return data.streak;
  }

  /** Returns true if the user has already completed today's puzzle */
  this.hasPlayedToday = () => {
    const d = load();
    const today = todayStr();
    if (d.lastPlayedDate === today) return true;
    for (const k in d.history || {}) {
      if (isArchiveKey(k)) continue;
      if (d.history[k] && d.history[k].date === today) {
        return true;
      }
    }
    return false;
  };

  function resolveTodayResult(d) {
    const today = todayStr();
    if (d.lastPlayedDate === today && d.lastPuzzleNum !== null) {
      const lastKey = String(d.lastPuzzleNum);
      if (!isArchiveKey(lastKey)) {
        const res = d.history[lastKey];
        if (res) return res;
      }
    }
    for (const k in d.history || {}) {
      if (isArchiveKey(k)) continue;
      if (d.history[k] && d.history[k].date === today) {
        return d.history[k];
      }
    }
    return null;
  }

  function resolveTodayStatus(d) {
    const res = resolveTodayResult(d);
    if (res) {
      const outcome =
        res.won || res.outcome === 'win' ? 'win' : res.outcome === 'partial' ? 'partial' : 'loss';
      return {
        status: outcome === 'win' ? 'won' : outcome,
        score: res.score,
        maxScore: res.maxScore,
        outcome,
      };
    }
    const data = loadInProgressData();
    if (data && data.date === todayStr() && data.state) {
      return { status: 'in_progress', state: data.state, puzzleNum: data.puzzleNum };
    }
    return { status: 'unplayed' };
  }

  /** Returns today's completed result if present */
  this.getTodayResult = () => resolveTodayResult(load());

  /** Returns true if this specific puzzleNum is already in history */
  this.hasPlayedPuzzle = (puzzleNum, isBackInTime = false) =>
    Boolean(this.getPuzzleResult(puzzleNum, isBackInTime));

  /** Get stored puzzle result or null */
  this.getPuzzleResult = (puzzleNum, isBackInTime = false) => {
    const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
    const d = load();
    const histKey = archiveMode ? `bit_${puzzleNum}` : String(puzzleNum);
    const res = d.history[histKey] || null;
    // Strict date verification: ignore stale results from previous calendar dates or missing dates
    if (res && !archiveMode && !isLeagueScoped && res.date !== todayStr()) {
      return null;
    }
    return res;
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
      invalidateMainCache();
    }
    return d;
  };

  const ARCHIVE_INPROGRESS_MAX_AGE_DAYS = 14;
  const ARCHIVE_INPROGRESS_MAX_ENTRIES = 10;
  let lastArchiveWriteTs = 0;

  function getArchiveInProgressKey() {
    return `footy_v2_${scopedGameId}_inprogress_bit`;
  }

  function loadArchiveInProgressMap() {
    try {
      const raw = localStorage.getItem(getArchiveInProgressKey());
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      return parsed;
    } catch (_) {
      return {};
    }
  }

  function saveArchiveInProgressMap(map) {
    try {
      const key = getArchiveInProgressKey();
      const keys = map && typeof map === 'object' ? Object.keys(map) : [];
      if (keys.length === 0) {
        localStorage.removeItem(key);
      } else {
        localStorage.setItem(key, JSON.stringify(map));
      }
    } catch (_) {}
  }

  function pruneArchiveInProgressMap(map) {
    const today = todayStr();
    const validEntries = [];
    for (const k of Object.keys(map || {})) {
      const entry = map[k];
      if (!entry || typeof entry !== 'object' || !entry.state) continue;
      const daysOld = utcDayDiff(entry.date, today);
      if (daysOld === null || daysOld > ARCHIVE_INPROGRESS_MAX_AGE_DAYS) continue;
      const sortTs =
        typeof entry.updatedAt === 'number' && !Number.isNaN(entry.updatedAt)
          ? entry.updatedAt
          : Date.parse(entry.date) || 0;
      validEntries.push({ key: k, entry, sortTs });
    }
    validEntries.sort((a, b) => b.sortTs - a.sortTs);
    const pruned = {};
    const limit = Math.min(validEntries.length, ARCHIVE_INPROGRESS_MAX_ENTRIES);
    for (let i = 0; i < limit; i++) {
      pruned[validEntries[i].key] = validEntries[i].entry;
    }
    return pruned;
  }

  /** Clear any mid-game in-progress state */
  this.clearInProgress = (puzzleNum, isBackInTime = false) => {
    const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
    if (archiveMode) {
      if (puzzleNum === undefined || puzzleNum === null) return;
      const map = loadArchiveInProgressMap();
      const key = String(puzzleNum);
      if (Object.prototype.hasOwnProperty.call(map, key)) {
        delete map[key];
        saveArchiveInProgressMap(map);
      }
      return;
    }
    invalidateInProgressCache();
    try {
      localStorage.removeItem(INPROGRESS_KEY);
      cachedInProgressRaw = null;
      cachedInProgressData = null;
    } catch (_) {
      invalidateInProgressCache();
    }
  };

  /** Save mid-game in-progress state for today's puzzle or a Back-in-Time archive puzzle */
  this.saveInProgress = (puzzleNum, state, isBackInTime = false) => {
    const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
    if (this.hasPlayedPuzzle(puzzleNum, archiveMode)) return;
    if (archiveMode) {
      if (puzzleNum === undefined || puzzleNum === null) return;
      try {
        const map = loadArchiveInProgressMap();
        const nowTs = Math.max(Date.now(), lastArchiveWriteTs + 1);
        lastArchiveWriteTs = nowTs;
        map[String(puzzleNum)] = {
          puzzleNum: Number(puzzleNum),
          date: todayStr(),
          updatedAt: nowTs,
          state: state,
        };
        saveArchiveInProgressMap(pruneArchiveInProgressMap(map));
      } catch (_) {}
      return;
    }
    invalidateInProgressCache();
    try {
      const payload = {
        puzzleNum: Number(puzzleNum),
        date: todayStr(),
        state: state,
      };
      const serialized = JSON.stringify(payload);
      localStorage.setItem(INPROGRESS_KEY, serialized);
      cachedInProgressRaw = serialized;
      cachedInProgressData = payload;
    } catch (_) {
      invalidateInProgressCache();
    }
  };

  /** Retrieve in-progress state for current or archive puzzle, discarding if stale/mismatched */
  this.getInProgress = (puzzleNum, isBackInTime = false) => {
    const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
    if (this.hasPlayedPuzzle(puzzleNum, archiveMode)) return null;
    if (archiveMode) {
      if (puzzleNum === undefined || puzzleNum === null) return null;
      try {
        const map = loadArchiveInProgressMap();
        const key = String(puzzleNum);
        const entry = map[key];
        if (!entry || typeof entry !== 'object') return null;
        const daysOld = utcDayDiff(entry.date, todayStr());
        if (daysOld === null || daysOld > ARCHIVE_INPROGRESS_MAX_AGE_DAYS) {
          delete map[key];
          saveArchiveInProgressMap(map);
          return null;
        }
        return entry.state || null;
      } catch (_) {
        return null;
      }
    }
    try {
      const data = loadInProgressData();
      if (!data) return null;
      if (data.date !== todayStr() || Number(data.puzzleNum) !== Number(puzzleNum)) {
        // Stale or different day / different puzzle -> clean up to prevent spoilers
        this.clearInProgress();
        return null;
      }
      return data.state || null;
    } catch (_) {
      return null;
    }
  };

  /** Returns true if there is an active mid-game in-progress session for today */
  this.hasInProgressToday = () => {
    if (this.hasPlayedToday()) return false;
    const data = loadInProgressData();
    return Boolean(data && data.date === todayStr() && data.state);
  };

  /** Returns comprehensive today status: 'won' | 'partial' | 'loss' | 'in_progress' | 'unplayed' */
  this.getTodayStatus = () => resolveTodayStatus(load());

  /** Returns today's status and full stats in a single storage read pass */
  this.getLobbyState = () => {
    const d = load();
    const todayStatus = resolveTodayStatus(d);
    const stats = Object.assign({}, d, { streak: getActiveStreak(d) });
    return { todayStatus, stats };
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
    this.clearInProgress(puzzleNum, archiveMode);
    const d = load();
    const today = todayStr();
    const histKey = archiveMode ? `bit_${puzzleNum}` : String(puzzleNum);
    const existing = d.history[histKey];
    if (existing && (archiveMode || isLeagueScoped || existing.date === today)) {
      return Object.assign({}, d, { streak: getActiveStreak(d) });
    }
    const resolvedOutcome = outcome || (won ? 'win' : 'loss');
    const isPartial = resolvedOutcome === 'partial';

    if (!archiveMode) {
      const dayDiff = utcDayDiff(d.lastPlayedDate, today);
      const isConsecutiveDay = dayDiff === 1 || (isLeagueScoped && dayDiff === 0);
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
    const base = { won, outcome: resolvedOutcome, score, maxScore, date: today };
    d.history[histKey] =
      extra && typeof extra === 'object' && !Array.isArray(extra)
        ? Object.assign({}, extra, base)
        : base;
    save(d);
    return Object.assign({}, d, { streak: getActiveStreak(d) });
  };

  /** Get full stats object */
  this.getStats = () => {
    const d = load();
    d.streak = getActiveStreak(d);
    return d;
  };

  /** Get streak from stored data */
  this.getStreak = () => getActiveStreak(load());

  /** Get best streak */
  this.getBestStreak = () => load().bestStreak;
}

FootyStorage.setScopeResolver = setStorageScopeResolver;
