// Persistent localStorage state, streaks, and archive in-progress tracking
import { todayStr } from './core.js';
import { GAMES_REGISTRY, getGamePuzzleNum, resolveIsBackInTime } from './registry.js';

// ────────────────────────────────────────────────────────
// 5. FootyStorage — Namespaced localStorage per game
// ────────────────────────────────────────────────────────
export const ARCADE_STREAK_STORAGE_KEY = 'footy_v2_arcade_streak';
export const STREAK_RISK_DISMISSED_KEY = 'footy_v2_streak_risk_dismissed';
export const MAX_STREAK_FREEZES = 2;
export const FREEZE_EARN_INTERVAL = 5;
export const STREAK_MILESTONES = Object.freeze([3, 7, 14, 30, 50, 100]);

const UTC_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_TRACKED_DATES = 90;
const GAME_ID_SET = new Set(GAMES_REGISTRY.map((g) => g.id));

let storageScopeResolver = null;
let lastArcadeStreakUpdate = null;
const cache = new Map();

export function clearStorageCache() {
  cache.clear();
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
export const utcDayDiff = (fromDateStr, toDateStr) => {
  const fromMs = parseUtcDate(fromDateStr);
  const toMs = parseUtcDate(toDateStr);
  return fromMs !== null && toMs !== null ? Math.round((toMs - fromMs) / 86400000) : null;
};
export const shiftUtcDateStr = (dateStr, deltaDays) => {
  const ms = parseUtcDate(dateStr);
  return ms === null ? null : new Date(ms + deltaDays * 86400000).toISOString().slice(0, 10);
};
const sanitizeDateList = (arr) => {
  if (!Array.isArray(arr)) return [];
  const unique = new Set();
  for (const d of arr) {
    if (typeof d === 'string' && UTC_DATE_RE.test(d)) unique.add(d);
  }
  return Array.from(unique).sort().slice(-MAX_TRACKED_DATES);
};
const normalizeArcadeStreakState = (raw) => {
  const s = isPlainObj(raw) ? raw : {};
  const freezesRaw = Number(s.freezes);
  const freezes = Number.isFinite(freezesRaw)
    ? Math.max(0, Math.min(MAX_STREAK_FREEZES, Math.floor(freezesRaw)))
    : 0;
  const current = Math.max(0, Math.floor(Number(s.current) || 0));
  const best = Math.max(current, Math.floor(Number(s.best) || 0));
  const lastEarnedAtStreak = Math.max(0, Math.floor(Number(s.lastEarnedAtStreak) || 0));
  const lastPlayedDate =
    typeof s.lastPlayedDate === 'string' && UTC_DATE_RE.test(s.lastPlayedDate)
      ? s.lastPlayedDate
      : null;
  const frozenDates = sanitizeDateList(s.frozenDates);
  const repairedDates = sanitizeDateList(s.repairedDates);
  return {
    version: 1,
    current,
    best,
    freezes,
    maxFreezes: MAX_STREAK_FREEZES,
    lastPlayedDate,
    lastEarnedAtStreak,
    frozenDates,
    repairedDates,
  };
};

export function collectPlayedDatesFromRecord(data, dateSet) {
  if (!isPlainObj(data)) return;
  if (typeof data.lastPlayedDate === 'string' && UTC_DATE_RE.test(data.lastPlayedDate)) {
    dateSet.add(data.lastPlayedDate);
  }
  if (isPlainObj(data.history)) {
    for (const k of Object.keys(data.history)) {
      if (isArchiveKey(k)) continue;
      const d = data.history[k]?.date;
      if (typeof d === 'string' && UTC_DATE_RE.test(d)) dateSet.add(d);
    }
  }
}

export function readAllDailyGameRecords() {
  const records = [];
  if (typeof localStorage === 'undefined') return records;
  const seen = new Set();
  for (const id of GAME_ID_SET) {
    const key = `footy_v2_${id}`;
    seen.add(key);
    const entry = readCached(key, normalizeMain);
    if (entry?.d) records.push(entry.d);
  }
  try {
    if (typeof localStorage.length === 'number' && typeof localStorage.key === 'function') {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (
          !key ||
          seen.has(key) ||
          !key.startsWith('footy_v2_') ||
          key === ARCADE_STREAK_STORAGE_KEY ||
          key === STREAK_RISK_DISMISSED_KEY ||
          key === 'footy_v2_display_prefs' ||
          key === 'footy_v2_reminder_prefs' ||
          key.includes('_inprogress') ||
          key.includes('_league_') ||
          key.endsWith('_htp_seen')
        ) {
          continue;
        }
        const entry = readCached(key, normalizeMain);
        if (
          entry?.d &&
          (entry.d.played > 0 || entry.d.lastPlayedDate || Object.keys(entry.d.history).length > 0)
        ) {
          records.push(entry.d);
        }
      }
    }
  } catch (_) {}
  return records;
}

export function getArcadeStreakState() {
  const cached = readCached(ARCADE_STREAK_STORAGE_KEY, normalizeArcadeStreakState);
  return cached
    ? {
        ...cached.d,
        frozenDates: [...cached.d.frozenDates],
        repairedDates: [...cached.d.repairedDates],
      }
    : normalizeArcadeStreakState(null);
}

export function saveArcadeStreakState(state) {
  const normalized = normalizeArcadeStreakState(state);
  writeCached(ARCADE_STREAK_STORAGE_KEY, normalized, normalized);
  return {
    ...normalized,
    frozenDates: [...normalized.frozenDates],
    repairedDates: [...normalized.repairedDates],
  };
}

function computeLongestHistoricalRun(playedSet, frozenSet) {
  const allPlayed = Array.from(playedSet).sort();
  if (!allPlayed.length) return 0;
  let best = 1;
  let run = 1;
  for (let i = 1; i < allPlayed.length; i++) {
    const prev = allPlayed[i - 1];
    const curr = allPlayed[i];
    const diff = utcDayDiff(prev, curr);
    if (diff === 1) {
      run++;
    } else if (diff === 2) {
      const gapDay = shiftUtcDateStr(prev, 1);
      if (gapDay && frozenSet.has(gapDay)) {
        run++;
      } else {
        run = 1;
      }
    } else if (diff > 2) {
      run = 1;
    }
    if (run > best) best = run;
  }
  return best;
}

export function computeArcadeStreakMetrics(records, referenceDate, arcadeStateOverride) {
  const today =
    typeof referenceDate === 'string' && UTC_DATE_RE.test(referenceDate)
      ? referenceDate
      : todayStr();
  const state = arcadeStateOverride
    ? normalizeArcadeStreakState(arcadeStateOverride)
    : getArcadeStreakState();
  const playedSet = new Set();
  if (Array.isArray(records)) {
    for (const rec of records) collectPlayedDatesFromRecord(rec, playedSet);
  }
  for (const rd of state.repairedDates) playedSet.add(rd);
  const frozenSet = new Set(state.frozenDates.filter((d) => !playedSet.has(d)));

  const yesterday = shiftUtcDateStr(today, -1);
  const playedToday = playedSet.has(today);
  let cursor = playedToday ? today : yesterday && playedSet.has(yesterday) ? yesterday : null;

  let currentFromDates = 0;
  while (cursor) {
    if (playedSet.has(cursor)) {
      currentFromDates++;
      cursor = shiftUtcDateStr(cursor, -1);
    } else if (frozenSet.has(cursor)) {
      cursor = shiftUtcDateStr(cursor, -1);
    } else {
      break;
    }
  }

  let currentArcadeStreak = currentFromDates;
  if (currentArcadeStreak === 0 && state.current > 0 && state.lastPlayedDate) {
    const diff = utcDayDiff(state.lastPlayedDate, today);
    if (diff === 0 || diff === 1) {
      currentArcadeStreak = state.current;
    }
  }

  const longestRun = computeLongestHistoricalRun(playedSet, frozenSet);
  const bestArcadeStreak = Math.max(state.best, currentArcadeStreak, longestRun);
  const sortedPlayed = Array.from(playedSet).sort();
  const latestPlayed = sortedPlayed.length
    ? sortedPlayed[sortedPlayed.length - 1]
    : state.lastPlayedDate;

  return {
    currentArcadeStreak,
    bestArcadeStreak,
    freezes: state.freezes,
    maxFreezes: MAX_STREAK_FREEZES,
    frozenDates: Array.from(frozenSet).sort(),
    repairedDates: [...state.repairedDates],
    lastPlayedDate: latestPlayed || null,
    playedToday,
    isAtRisk: currentArcadeStreak >= 2 && !playedToday,
  };
}

function maybeAwardFreeze(state) {
  let freezeEarned = false;
  if (
    state.current >= FREEZE_EARN_INTERVAL &&
    state.current % FREEZE_EARN_INTERVAL === 0 &&
    state.lastEarnedAtStreak !== state.current
  ) {
    if (state.freezes < MAX_STREAK_FREEZES) {
      state.freezes = Math.min(MAX_STREAK_FREEZES, state.freezes + 1);
      freezeEarned = true;
    }
    state.lastEarnedAtStreak = state.current;
  }
  return freezeEarned;
}

export function recordArcadeDailyPlay(referenceDate) {
  const today =
    typeof referenceDate === 'string' && UTC_DATE_RE.test(referenceDate)
      ? referenceDate
      : todayStr();
  const yesterday = shiftUtcDateStr(today, -1);
  const hasStored = Boolean(readCached(ARCADE_STREAK_STORAGE_KEY, normalizeArcadeStreakState));
  let state = getArcadeStreakState();

  if (!hasStored) {
    const records = readAllDailyGameRecords();
    const prior = computeArcadeStreakMetrics(records, yesterday, state);
    if (prior.currentArcadeStreak > 0) {
      state.current = prior.currentArcadeStreak;
      state.best = Math.max(state.best, prior.bestArcadeStreak);
      state.lastPlayedDate = prior.lastPlayedDate;
    }
  }

  if (state.lastPlayedDate === today) {
    const milestone = STREAK_MILESTONES.includes(state.current) ? state.current : null;
    const summary = {
      ...state,
      alreadyCounted: true,
      freezeUsed: false,
      freezeEarned: false,
      repaired: false,
      milestone,
    };
    lastArcadeStreakUpdate = summary;
    return summary;
  }

  const diff = state.lastPlayedDate ? utcDayDiff(state.lastPlayedDate, today) : null;
  let freezeUsed = false;
  const repairedSet = new Set(state.repairedDates);
  const frozenSet = new Set(state.frozenDates);

  if (
    diff === 1 ||
    (diff === 2 && yesterday && (repairedSet.has(yesterday) || frozenSet.has(yesterday)))
  ) {
    state.current = Math.max(1, state.current + 1);
  } else if (diff === 2 && state.freezes > 0 && yesterday) {
    state.freezes = Math.max(0, state.freezes - 1);
    frozenSet.add(yesterday);
    state.frozenDates = sanitizeDateList(Array.from(frozenSet));
    state.current = Math.max(1, state.current + 1);
    freezeUsed = true;
  } else {
    state.current = 1;
    state.lastEarnedAtStreak = 0;
  }

  const freezeEarned = maybeAwardFreeze(state);
  state.lastPlayedDate = today;
  state.best = Math.max(state.best, state.current);
  const saved = saveArcadeStreakState(state);
  const milestone = STREAK_MILESTONES.includes(saved.current) ? saved.current : null;
  const summary = {
    ...saved,
    alreadyCounted: false,
    freezeUsed,
    freezeEarned,
    repaired: false,
    milestone,
  };
  lastArcadeStreakUpdate = summary;
  return summary;
}

export function isYesterdayArchivePlay(gameId, puzzleNum, referenceDate, extra) {
  const today =
    typeof referenceDate === 'string' && UTC_DATE_RE.test(referenceDate)
      ? referenceDate
      : todayStr();
  const pathname = (typeof window !== 'undefined' && window.location?.pathname) || '';
  if (/_d1\.html$/.test(pathname)) return true;
  if (/_d([2-9]|\d{2,})\.html$/.test(pathname)) return false;

  const extraDate = isPlainObj(extra) ? extra.puzzleDate : null;
  if (typeof extraDate === 'string' && UTC_DATE_RE.test(extraDate)) {
    return utcDayDiff(extraDate, today) === 1;
  }
  const winDate =
    typeof window !== 'undefined' && typeof window.PUZZLE_DATE === 'string'
      ? window.PUZZLE_DATE
      : '';
  if (winDate && UTC_DATE_RE.test(winDate)) {
    return utcDayDiff(winDate, today) === 1;
  }
  const liveNum = getGamePuzzleNum(gameId, today);
  const n = Number(puzzleNum);
  return liveNum > 1 && Number.isFinite(n) && n === liveNum - 1;
}

export function recordYesterdayRepair(referenceDate) {
  const today =
    typeof referenceDate === 'string' && UTC_DATE_RE.test(referenceDate)
      ? referenceDate
      : todayStr();
  const yesterday = shiftUtcDateStr(today, -1);
  if (!yesterday) return null;

  const state = getArcadeStreakState();
  const repairedSet = new Set(state.repairedDates);
  const alreadyRepaired = repairedSet.has(yesterday);
  repairedSet.add(yesterday);
  state.repairedDates = sanitizeDateList(Array.from(repairedSet));
  state.frozenDates = state.frozenDates.filter((d) => d !== yesterday);

  const metrics = computeArcadeStreakMetrics(readAllDailyGameRecords(), today, state);
  state.current = Math.max(metrics.currentArcadeStreak, state.current > 0 ? state.current : 1);
  state.best = Math.max(state.best, metrics.bestArcadeStreak, state.current);
  if (!state.lastPlayedDate || utcDayDiff(state.lastPlayedDate, yesterday) > 0) {
    state.lastPlayedDate = metrics.playedToday ? today : yesterday;
  }

  let freezeEarned = false;
  if (!alreadyRepaired) {
    const milestoneStep = Math.floor(state.current / FREEZE_EARN_INTERVAL) * FREEZE_EARN_INTERVAL;
    if (milestoneStep >= FREEZE_EARN_INTERVAL && milestoneStep > state.lastEarnedAtStreak) {
      if (state.freezes < MAX_STREAK_FREEZES) {
        state.freezes = Math.min(MAX_STREAK_FREEZES, state.freezes + 1);
        freezeEarned = true;
      }
      state.lastEarnedAtStreak = milestoneStep;
    }
  }

  const saved = saveArcadeStreakState(state);
  const milestone =
    !alreadyRepaired && STREAK_MILESTONES.includes(saved.current) ? saved.current : null;
  const summary = {
    ...saved,
    alreadyCounted: alreadyRepaired,
    freezeUsed: false,
    freezeEarned,
    repaired: true,
    repairedDate: yesterday,
    milestone,
  };
  lastArcadeStreakUpdate = summary;
  return summary;
}

export function getLastArcadeStreakUpdate() {
  return lastArcadeStreakUpdate ? { ...lastArcadeStreakUpdate } : null;
}

export function isStreakRiskDismissedToday(referenceDate) {
  const today =
    typeof referenceDate === 'string' && UTC_DATE_RE.test(referenceDate)
      ? referenceDate
      : todayStr();
  try {
    if (
      typeof sessionStorage !== 'undefined' &&
      sessionStorage.getItem(STREAK_RISK_DISMISSED_KEY) === today
    ) {
      return true;
    }
    if (
      typeof localStorage !== 'undefined' &&
      localStorage.getItem(STREAK_RISK_DISMISSED_KEY) === today
    ) {
      return true;
    }
  } catch (_) {}
  return false;
}

export function dismissStreakRiskBanner(referenceDate) {
  const today =
    typeof referenceDate === 'string' && UTC_DATE_RE.test(referenceDate)
      ? referenceDate
      : todayStr();
  try {
    if (typeof sessionStorage !== 'undefined')
      sessionStorage.setItem(STREAK_RISK_DISMISSED_KEY, today);
  } catch (_) {}
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STREAK_RISK_DISMISSED_KEY, today);
  } catch (_) {}
}

const isDateProtected = (dateStr) => {
  if (!dateStr) return false;
  const st = getArcadeStreakState();
  return st.frozenDates.includes(dateStr) || st.repairedDates.includes(dateStr);
};

const getActiveStreak = (data) => {
  if (!data?.streak) return 0;
  const today = todayStr();
  const diff = utcDayDiff(data.lastPlayedDate, today);
  if (diff !== null && diff <= 1) return data.streak;
  if (diff === 2 && isDateProtected(shiftUtcDateStr(today, -1))) return data.streak;
  return 0;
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

  /** Returns true if the user has already completed today's puzzle */
  this.hasPlayedToday = () => {
    const entry = loadRef();
    return entry.d.lastPlayedDate === todayStr() || Boolean(resolveTodayResult(entry));
  };

  function resolveTodayResult(entry) {
    const today = todayStr();
    if (entry.td === today) return entry.tr;
    const d = entry.d;
    const lk =
      d.lastPlayedDate === today && d.lastPuzzleNum !== null ? String(d.lastPuzzleNum) : '';
    entry.td = today;
    return (entry.tr =
      lk && !isArchiveKey(lk) && d.history[lk]
        ? d.history[lk]
        : Object.entries(d.history).find(([k, v]) => !isArchiveKey(k) && v?.date === today)?.[1] ||
          null);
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
    const histKey = getHistKey(puzzleNum, archiveMode);
    if (d.history[histKey]) {
      delete d.history[histKey];
      if (!archiveMode && String(d.lastPuzzleNum) === String(puzzleNum)) {
        d.lastPlayedDate = null;
        d.lastPuzzleNum = null;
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

  /** Returns today's status and full stats in a single storage read pass */
  this.getLobbyState = () => {
    const entry = loadRef();
    return {
      todayStatus: resolveTodayStatus(entry),
      stats: withActiveStreak(cloneMain(entry.d)),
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
    const histKey = getHistKey(puzzleNum, archiveMode);
    const existing = d.history[histKey];
    if (existing && (archiveMode || isPersistentPack || existing.date === today)) {
      return withActiveStreak(d);
    }
    const resolvedOutcome = outcome || (won ? 'win' : 'loss');
    const isPartial = resolvedOutcome === 'partial';

    const yesterday = shiftUtcDateStr(today, -1);
    let arcadeStreakUpdate = null;

    if (!archiveMode) {
      if (!isPersistentPack) {
        arcadeStreakUpdate = recordArcadeDailyPlay(today);
      }
      const dayDiff = utcDayDiff(d.lastPlayedDate, today);
      const isConsecutiveDay =
        dayDiff === 1 ||
        (dayDiff === 2 && !isPersistentPack && isDateProtected(yesterday)) ||
        (isPersistentPack && dayDiff === 0);
      d.played++;
      if (won) d.won++;
      d.streak = won
        ? isConsecutiveDay
          ? d.streak + 1
          : 1
        : isPartial && isConsecutiveDay
          ? d.streak
          : 0;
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
    d.history[histKey] = isPlainObj(extra) ? { ...extra, ...base } : base;
    save(d);
    if (
      archiveMode &&
      !isPersistentPack &&
      isYesterdayArchivePlay(gameId, puzzleNum, today, extra)
    ) {
      arcadeStreakUpdate = recordYesterdayRepair(today);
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
