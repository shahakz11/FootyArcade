// Persistent localStorage state, streaks, and archive in-progress tracking
import { todayStr } from './core.js';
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
  let mainRaw, mainData, ipRaw, ipData;
  const resetMain = () => (mainRaw = mainData = undefined);
  const resetIp = () => (ipRaw = ipData = undefined);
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

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (mainData && raw === mainRaw) return cloneMain(mainData);
      mainRaw = raw;
      if (raw) {
        mainData = normalizeMain(JSON.parse(raw));
        return cloneMain(mainData);
      }
      mainData = null;
    } catch (_) {
      resetMain();
    }
    return normalizeMain();
  }

  function save(data) {
    resetMain();
    try {
      const s = JSON.stringify(data);
      localStorage.setItem(KEY, s);
      mainRaw = s;
      mainData = cloneMain(data);
    } catch (_) {
      resetMain();
    }
  }

  function loadInProgressData() {
    try {
      const raw = localStorage.getItem(INPROGRESS_KEY);
      if (ipRaw !== undefined && raw === ipRaw) return ipData;
      ipRaw = raw;
      return (ipData = raw ? JSON.parse(raw) : null);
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
    const d = load();
    return d.lastPlayedDate === todayStr() || Boolean(resolveTodayResult(d));
  };

  function resolveTodayResult(d) {
    const today = todayStr();
    const lk =
      d.lastPlayedDate === today && d.lastPuzzleNum !== null ? String(d.lastPuzzleNum) : '';
    if (lk && !isArchiveKey(lk) && d.history[lk]) return d.history[lk];
    return (
      Object.entries(d.history || {}).find(
        ([k, v]) => !isArchiveKey(k) && v?.date === today
      )?.[1] || null
    );
  }

  function writeRawInProgress(payload) {
    resetIp();
    try {
      const s = payload ? JSON.stringify(payload) : null;
      if (s) localStorage.setItem(INPROGRESS_KEY, s);
      else localStorage.removeItem(INPROGRESS_KEY);
      ipRaw = s;
      ipData = payload || null;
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

  function resolveTodayStatus(d) {
    let res = resolveTodayResult(d);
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
    if (res && !archiveMode && !isPersistentPack && res.date !== todayStr()) {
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

  const normalizeSec = (v, min = 0) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    const r = Math.round(n);
    return r >= min ? Math.min(3600, r) : null;
  };

  /** Save mid-game in-progress state for today's puzzle or a Back-in-Time archive puzzle */
  this.saveInProgress = (puzzleNum, state, isBackInTime = false) => {
    const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
    if (this.hasPlayedPuzzle(puzzleNum, archiveMode)) return;
    let payloadState = state;
    if (state && typeof state === 'object' && !Array.isArray(state)) {
      const explicitSec = state.elapsedSec !== undefined ? normalizeSec(state.elapsedSec, 0) : null;
      const timerSec =
        explicitSec === null &&
        (this._solveTimer?.isStarted?.() || (this._solveTimer?.getElapsedSec?.() || 0) > 0)
          ? normalizeSec(this._solveTimer.getElapsedSec?.(), 0)
          : null;
      const elapsedSec = explicitSec !== null ? explicitSec : timerSec;
      if (elapsedSec !== null) {
        payloadState = { ...state, elapsedSec };
      }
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
  this.getTodayStatus = () => resolveTodayStatus(load());

  const withActiveStreak = (d) => ({ ...d, streak: getActiveStreak(d) });

  /** Returns today's status and full stats in a single storage read pass */
  this.getLobbyState = () => {
    const d = load();
    return { todayStatus: resolveTodayStatus(d), stats: withActiveStreak(d) };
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
    const explicitSolveSec =
      extra && typeof extra === 'object' && !Array.isArray(extra) && extra.solveTimeSec != null
        ? normalizeSec(extra.solveTimeSec, 1)
        : null;
    const timerSolveSec =
      this._solveTimer && typeof this._solveTimer.stop === 'function'
        ? normalizeSec(this._solveTimer.stop(), 1)
        : null;
    const solveTimeSec = explicitSolveSec !== null ? explicitSolveSec : timerSolveSec;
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
      ...(solveTimeSec !== null ? { solveTimeSec } : {}),
    };
    d.history[histKey] =
      extra && typeof extra === 'object' && !Array.isArray(extra) ? { ...extra, ...base } : base;
    save(d);
    return withActiveStreak(d);
  };

  /** Get full stats object */
  this.getStats = () => withActiveStreak(load());

  /** Get streak from stored data */
  this.getStreak = () => getActiveStreak(load());

  /** Get best streak */
  this.getBestStreak = () => load().bestStreak;
}

FootyStorage.setScopeResolver = setStorageScopeResolver;

const PAUSE_DIALOG_IDS = new Set([
  'how-to-play-modal',
  'fa-settings-modal',
  'stats-modal',
  'fa-feedback-modal',
]);

function isPauseDialogOpen() {
  const stack =
    typeof window !== 'undefined' && window.FootyUI?.FootyDialog?.getStack
      ? window.FootyUI.FootyDialog.getStack()
      : [];
  return Array.isArray(stack) && stack.some((item) => PAUSE_DIALOG_IDS.has(item?.el?.id || ''));
}

export function createSolveTimer(opts) {
  const cfg = opts || {};
  const maxSec = Number.isFinite(cfg.maxSec) && cfg.maxSec > 0 ? Math.round(cfg.maxSec) : 3600;
  const maxMs = maxSec * 1000;
  const now = typeof cfg.now === 'function' ? cfg.now : () => Date.now();
  let onPauseSave = typeof cfg.onPauseSave === 'function' ? cfg.onPauseSave : null;
  let accumMs = 0;
  let startedAt = null;
  let started = false;
  let stopped = false;
  let finalSec = null;
  let pausedByVis = false;
  let pausedByDlg = false;
  let bound = false;
  let firstActionBound = false;

  const flush = () => {
    if (startedAt !== null) {
      accumMs = Math.min(maxMs, accumMs + Math.max(0, now() - startedAt));
      startedAt = null;
    }
  };

  const syncRunState = () => {
    if (!started || stopped || pausedByVis || pausedByDlg) {
      flush();
      return;
    }
    if (startedAt === null) startedAt = now();
  };

  const unbindFirstAction = () => {
    if (!firstActionBound || typeof document === 'undefined' || !document.removeEventListener) {
      return;
    }
    firstActionBound = false;
    document.removeEventListener('focusin', onFirstAction, true);
    document.removeEventListener('pointerdown', onFirstAction, true);
    document.removeEventListener('keydown', onFirstAction, true);
  };

  const start = () => {
    if (stopped) return false;
    if (!started) {
      started = true;
      unbindFirstAction();
    }
    pausedByVis = Boolean(typeof document !== 'undefined' && document.hidden);
    pausedByDlg = isPauseDialogOpen();
    syncRunState();
    return true;
  };

  const isGameplayTarget = (target) => {
    if (!target || typeof target.closest !== 'function') return true;
    if (target.closest('header, [role="dialog"], #fa-cookie-consent-banner')) return false;
    return Boolean(target.id === 'guess-input' || target.closest('main'));
  };

  function onFirstAction(e) {
    if (started || stopped || isPauseDialogOpen()) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (!isGameplayTarget(e?.target)) return;
    start();
  }

  const onVisibilityChange = () => {
    pausedByVis = Boolean(typeof document !== 'undefined' && document.hidden);
    if (pausedByVis) {
      flush();
      if (started && !stopped && onPauseSave) onPauseSave();
    } else {
      syncRunState();
    }
  };

  const onDialogChange = () => {
    pausedByDlg = isPauseDialogOpen();
    if (pausedByDlg) {
      flush();
      if (started && !stopped && onPauseSave) onPauseSave();
    } else {
      syncRunState();
    }
  };

  const onPageHide = () => {
    flush();
    if (started && !stopped && onPauseSave) onPauseSave();
  };

  const detach = () => {
    unbindFirstAction();
    if (!bound) return;
    bound = false;
    if (typeof document !== 'undefined' && document.removeEventListener) {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    if (typeof window !== 'undefined' && window.removeEventListener) {
      window.removeEventListener('footy:dialog-change', onDialogChange);
      window.removeEventListener('pagehide', onPageHide);
    }
  };

  if (cfg.autoBind !== false && typeof document !== 'undefined' && document.addEventListener) {
    bound = true;
    firstActionBound = true;
    document.addEventListener('visibilitychange', onVisibilityChange);
    document.addEventListener('focusin', onFirstAction, true);
    document.addEventListener('pointerdown', onFirstAction, true);
    document.addEventListener('keydown', onFirstAction, true);
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('footy:dialog-change', onDialogChange);
      window.addEventListener('pagehide', onPageHide);
    }
  }

  const getElapsedSec = () => {
    if (finalSec !== null) return finalSec;
    const liveMs = startedAt !== null ? Math.max(0, now() - startedAt) : 0;
    return Math.min(maxSec, Math.round(Math.min(maxMs, accumMs + liveMs) / 1000));
  };

  return {
    start,
    pause: () => flush(),
    resume: () => {
      if (started && !stopped && !pausedByVis && !pausedByDlg && startedAt === null) {
        startedAt = now();
      }
    },
    restore: (sec) => {
      const n = Number(sec);
      if (stopped || !Number.isFinite(n) || n <= 0) return;
      accumMs = Math.max(accumMs, Math.min(maxMs, Math.round(n) * 1000));
    },
    stop: () => {
      if (stopped) return finalSec;
      flush();
      stopped = true;
      detach();
      finalSec =
        started || accumMs > 0 ? Math.max(1, Math.min(maxSec, Math.round(accumMs / 1000))) : null;
      return finalSec;
    },
    getElapsedSec,
    getFinalSec: () => finalSec,
    isStarted: () => started,
    isRunning: () => started && !stopped && startedAt !== null,
    setPauseSave: (fn) => {
      onPauseSave = typeof fn === 'function' ? fn : null;
    },
    destroy: () => {
      stopped = true;
      flush();
      detach();
    },
  };
}
