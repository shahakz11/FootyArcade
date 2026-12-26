// Arcade streak metrics, freezes, yesterday repair, and streak-at-risk banner dismissal
import { todayStr } from './core.js';
import { runtimeState } from './state.js';
import { GAMES_REGISTRY, getGamePuzzleNum } from './registry.js';

const _ARCADE_KEY = 'footy_v2_arcade_streak';
export const STREAK_RISK_DISMISSED_KEY = 'footy_v2_streak_risk_dismissed';
export const MAX_STREAK_FREEZES = 2;
export const FREEZE_EARN_INTERVAL = 5;
export const STREAK_MILESTONES = Object.freeze([3, 7, 14, 30, 50, 100]);

const _st = () => runtimeState._st || {};

const _STREAK_UTC_RE = /^\d{4}-\d{2}-\d{2}$/;
const _STREAK_GAME_IDS = new Set(GAMES_REGISTRY.map((g) => g.id));
const _streakIsPlainObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
const _streakSanitizeDates = (arr) => {
  if (!Array.isArray(arr)) return [];
  const u = new Set();
  for (const d of arr) if (typeof d === 'string' && _STREAK_UTC_RE.test(d)) u.add(d);
  return Array.from(u).sort().slice(-90);
};
let _lastArcadeStreakUpdate = null;

export const normalizeArcadeStreakState = (raw) => {
  const s = _streakIsPlainObj(raw) ? raw : {};
  const fr = Number(s.freezes);
  const current = Math.max(0, Math.floor(Number(s.current) || 0));
  return {
    version: 1,
    current,
    best: Math.max(current, Math.floor(Number(s.best) || 0)),
    freezes: Number.isFinite(fr) ? Math.max(0, Math.min(MAX_STREAK_FREEZES, Math.floor(fr))) : 0,
    maxFreezes: MAX_STREAK_FREEZES,
    lastPlayedDate:
      typeof s.lastPlayedDate === 'string' && _STREAK_UTC_RE.test(s.lastPlayedDate)
        ? s.lastPlayedDate
        : null,
    lastEarnedAtStreak: Math.max(0, Math.floor(Number(s.lastEarnedAtStreak) || 0)),
    frozenDates: _streakSanitizeDates(s.frozenDates),
    repairedDates: _streakSanitizeDates(s.repairedDates),
  };
};

export function getArcadeStreakState() {
  const c = _st().readCached?.(_ARCADE_KEY, normalizeArcadeStreakState);
  return c
    ? { ...c.d, frozenDates: [...c.d.frozenDates], repairedDates: [...c.d.repairedDates] }
    : normalizeArcadeStreakState(null);
}

export function saveArcadeStreakState(state) {
  const n = normalizeArcadeStreakState(state);
  _st().writeCached?.(_ARCADE_KEY, n, n);
  return { ...n, frozenDates: [...n.frozenDates], repairedDates: [...n.repairedDates] };
}

function _collectArcadePlayedDates(data, dateSet) {
  if (!_streakIsPlainObj(data)) return;
  if (typeof data.lastPlayedDate === 'string' && _STREAK_UTC_RE.test(data.lastPlayedDate)) {
    dateSet.add(data.lastPlayedDate);
  }
  if (_streakIsPlainObj(data.history)) {
    for (const k of Object.keys(data.history)) {
      if (k.startsWith('bit_')) continue;
      const d = data.history[k]?.date;
      if (typeof d === 'string' && _STREAK_UTC_RE.test(d)) dateSet.add(d);
    }
  }
}

export function readAllDailyGameRecords() {
  const { readCached: rc, normalizeMain: nm } = _st();
  const records = [];
  if (typeof localStorage === 'undefined' || !rc) return records;
  const seen = new Set([
    _ARCADE_KEY,
    STREAK_RISK_DISMISSED_KEY,
    'footy_v2_display_prefs',
    'footy_v2_reminder_prefs',
    'footy_v2_milestones',
  ]);
  for (const id of _STREAK_GAME_IDS) {
    const key = `footy_v2_${id}`;
    seen.add(key);
    const entry = rc(key, nm);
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
          key.includes('_inprogress') ||
          key.includes('_league_') ||
          key.endsWith('_htp_seen')
        ) {
          continue;
        }
        const entry = rc(key, nm);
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

function computeLongestHistoricalRun(playedSet, frozenSet) {
  const { utcDayDiff: udiff, shiftUtcDateStr: shift } = _st();
  const allPlayed = Array.from(playedSet).sort();
  if (!allPlayed.length) return 0;
  let best = 1;
  let run = 1;
  for (let i = 1; i < allPlayed.length; i++) {
    const prev = allPlayed[i - 1];
    const diff = udiff(prev, allPlayed[i]);
    if (diff === 1) {
      run++;
    } else if (diff === 2) {
      const gapDay = shift(prev, 1);
      run = gapDay && frozenSet.has(gapDay) ? run + 1 : 1;
    } else if (diff > 2) {
      run = 1;
    }
    if (run > best) best = run;
  }
  return best;
}

function walkStreakFromCursor(startDate, playedSet, frozenSet, shift) {
  let cursor = startDate;
  let count = 0;
  while (cursor) {
    if (playedSet.has(cursor)) {
      count++;
      cursor = shift(cursor, -1);
    } else if (frozenSet.has(cursor)) {
      cursor = shift(cursor, -1);
    } else {
      break;
    }
  }
  return count;
}

export function computeArcadeStreakMetrics(records, referenceDate, arcadeStateOverride) {
  const { utcDayDiff: udiff, shiftUtcDateStr: shift } = _st();
  const today =
    typeof referenceDate === 'string' && _STREAK_UTC_RE.test(referenceDate)
      ? referenceDate
      : todayStr();
  const state = arcadeStateOverride
    ? normalizeArcadeStreakState(arcadeStateOverride)
    : getArcadeStreakState();
  const playedSet = new Set();
  if (Array.isArray(records)) {
    for (const rec of records) _collectArcadePlayedDates(rec, playedSet);
  }
  for (const rd of state.repairedDates) playedSet.add(rd);
  const frozenSet = new Set(state.frozenDates.filter((d) => !playedSet.has(d)));

  const yesterday = shift(today, -1);
  const twoDaysAgo = shift(today, -2);
  const playedToday = playedSet.has(today);
  const playedYesterday = Boolean(yesterday && playedSet.has(yesterday));
  const frozenYesterday = Boolean(yesterday && !playedYesterday && frozenSet.has(yesterday));

  let currentFromDates = 0;
  if (playedToday) {
    currentFromDates = walkStreakFromCursor(today, playedSet, frozenSet, shift);
  } else if (playedYesterday) {
    currentFromDates = walkStreakFromCursor(yesterday, playedSet, frozenSet, shift);
  }

  let currentArcadeStreak = currentFromDates;
  if (currentArcadeStreak === 0 && state.current > 0 && state.lastPlayedDate) {
    const diff = udiff(state.lastPlayedDate, today);
    if (diff === 0 || diff === 1) {
      currentArcadeStreak = state.current;
    }
  }

  let comebackStatus = 'none';
  let recoverableStreak = 0;
  let missedDate = null;
  let isRecoverable = false;

  if (!playedToday && !playedYesterday && yesterday) {
    let gapStreak = twoDaysAgo ? walkStreakFromCursor(twoDaysAgo, playedSet, frozenSet, shift) : 0;
    if (gapStreak === 0 && state.current > 0 && state.lastPlayedDate) {
      const diff = udiff(state.lastPlayedDate, today);
      if (diff === 2) {
        gapStreak = state.current;
      }
    }
    if (gapStreak > 0) {
      missedDate = yesterday;
      recoverableStreak = gapStreak;
      isRecoverable = true;
      if (frozenYesterday) {
        currentArcadeStreak = gapStreak;
        comebackStatus = 'frozen_grace';
      } else if (state.freezes > 0) {
        comebackStatus = 'freeze_ready';
      } else {
        comebackStatus = 'repair_available';
      }
    }
  }

  const longestRun = computeLongestHistoricalRun(playedSet, frozenSet);
  const bestArcadeStreak = Math.max(state.best, currentArcadeStreak, recoverableStreak, longestRun);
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
    comebackStatus,
    recoverableStreak,
    missedDate,
    isRecoverable,
  };
}

export function resolveComebackCtaTarget(comebackStatus, opts) {
  if (!comebackStatus || comebackStatus === 'none') return null;
  const cfg = opts || {};
  const isEs = cfg.lang === 'es';
  const { readCached: rc, normalizeMain: nm, shiftUtcDateStr: shift } = _st();
  const today =
    typeof cfg.referenceDate === 'string' && _STREAK_UTC_RE.test(cfg.referenceDate)
      ? cfg.referenceDate
      : todayStr();
  const yesterday = shift ? shift(today, -1) : null;
  const games = Array.isArray(cfg.games) && cfg.games.length ? cfg.games : GAMES_REGISTRY;
  const recordsByGameId = cfg.recordsByGameId || null;
  const completedStatuses = new Set(['won', 'partial', 'loss']);

  const getRecord = (gameId) => {
    if (recordsByGameId && Object.hasOwn(recordsByGameId, gameId)) {
      return recordsByGameId[gameId];
    }
    return rc ? rc(`footy_v2_${gameId}`, nm)?.d || null : null;
  };

  const prefix = isEs ? '/es/games/' : '/games/';

  if (comebackStatus === 'repair_available') {
    for (const g of games) {
      const id = g?.id;
      if (!id) continue;
      const yNum = yesterday ? getGamePuzzleNum(g, yesterday) : getGamePuzzleNum(g, today) - 1;
      if (!yNum || yNum < 1) continue;
      const rec = getRecord(id);
      const hist = rec?.history || {};
      if (!hist[`bit_${yNum}`] && !hist[String(yNum)]) {
        return {
          gameId: id,
          href: `${prefix}${id}_d1.html`,
          kind: 'repair',
        };
      }
    }
    const fallbackId = games[0]?.id || 'top_transfers';
    return {
      gameId: fallbackId,
      href: `${prefix}${fallbackId}_d1.html`,
      kind: 'repair',
    };
  }

  for (const g of games) {
    const id = g?.id;
    if (!id) continue;
    const status = g?.status || g?.todayStatus?.status;
    if (status && completedStatuses.has(status)) continue;
    const rec = getRecord(id);
    const todayNum = getGamePuzzleNum(g, today);
    const hist = rec?.history || {};
    const playedTodayEntry =
      (todayNum > 0 && hist[String(todayNum)]?.date === today) || rec?.lastPlayedDate === today;
    if (!playedTodayEntry) {
      return {
        gameId: id,
        href: `${prefix}${id}.html`,
        kind: 'play_today',
      };
    }
  }
  const fallbackId = games[0]?.id || 'top_transfers';
  return {
    gameId: fallbackId,
    href: `${prefix}${fallbackId}.html`,
    kind: 'play_today',
  };
}

function maybeAwardFreeze(state) {
  if (
    state.current >= FREEZE_EARN_INTERVAL &&
    state.current % FREEZE_EARN_INTERVAL === 0 &&
    state.lastEarnedAtStreak !== state.current
  ) {
    state.lastEarnedAtStreak = state.current;
    if (state.freezes < MAX_STREAK_FREEZES) {
      state.freezes = Math.min(MAX_STREAK_FREEZES, state.freezes + 1);
      return true;
    }
  }
  return false;
}

export function recordArcadeDailyPlay(referenceDate) {
  const { utcDayDiff: udiff, shiftUtcDateStr: shift, readCached: rc } = _st();
  const today =
    typeof referenceDate === 'string' && _STREAK_UTC_RE.test(referenceDate)
      ? referenceDate
      : todayStr();
  const yesterday = shift(today, -1);
  const hasStored = Boolean(rc?.(_ARCADE_KEY, normalizeArcadeStreakState));
  const state = getArcadeStreakState();

  if (!hasStored) {
    const prior = computeArcadeStreakMetrics(readAllDailyGameRecords(), yesterday, state);
    if (prior.currentArcadeStreak > 0) {
      state.current = prior.currentArcadeStreak;
      state.best = Math.max(state.best, prior.bestArcadeStreak);
      state.lastPlayedDate = prior.lastPlayedDate;
    }
  }

  const diff = state.lastPlayedDate ? udiff(state.lastPlayedDate, today) : null;
  if (state.lastPlayedDate === today || (diff !== null && diff < 0)) {
    const milestone =
      state.lastPlayedDate === today && STREAK_MILESTONES.includes(state.current)
        ? state.current
        : null;
    return (_lastArcadeStreakUpdate = {
      ...state,
      alreadyCounted: true,
      freezeUsed: false,
      freezeEarned: false,
      repaired: false,
      milestone,
    });
  }

  let freezeUsed = false;
  if (
    diff === 1 ||
    (diff === 2 &&
      yesterday &&
      (state.repairedDates.includes(yesterday) || state.frozenDates.includes(yesterday)))
  ) {
    state.current = Math.max(1, state.current + 1);
  } else if (diff === 2 && state.freezes > 0 && yesterday) {
    state.freezes = Math.max(0, state.freezes - 1);
    state.frozenDates = _streakSanitizeDates([...state.frozenDates, yesterday]);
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
  return (_lastArcadeStreakUpdate = {
    ...saved,
    alreadyCounted: false,
    freezeUsed,
    freezeEarned,
    repaired: false,
    milestone: STREAK_MILESTONES.includes(saved.current) ? saved.current : null,
  });
}

export function isYesterdayArchivePlay(gameId, puzzleNum, referenceDate, extra) {
  const { utcDayDiff: udiff } = _st();
  const today =
    typeof referenceDate === 'string' && _STREAK_UTC_RE.test(referenceDate)
      ? referenceDate
      : todayStr();
  const pathname = (typeof window !== 'undefined' && window.location?.pathname) || '';
  if (/_d1\.html$/.test(pathname)) return true;
  if (/_d([2-9]|\d{2,})\.html$/.test(pathname)) return false;
  const d =
    (_streakIsPlainObj(extra) && typeof extra.puzzleDate === 'string' && extra.puzzleDate) ||
    (typeof window !== 'undefined' && typeof window.PUZZLE_DATE === 'string' && window.PUZZLE_DATE);
  if (d && _STREAK_UTC_RE.test(d)) return udiff(d, today) === 1;
  const liveNum = getGamePuzzleNum(gameId, today);
  const n = Number(puzzleNum);
  return liveNum > 1 && Number.isFinite(n) && n === liveNum - 1;
}

export function recordYesterdayRepair(referenceDate) {
  const { utcDayDiff: udiff, shiftUtcDateStr: shift } = _st();
  const today =
    typeof referenceDate === 'string' && _STREAK_UTC_RE.test(referenceDate)
      ? referenceDate
      : todayStr();
  const yesterday = shift(today, -1);
  if (!yesterday) return null;

  const state = getArcadeStreakState();
  const alreadyRepaired = state.repairedDates.includes(yesterday);
  state.repairedDates = _streakSanitizeDates([...state.repairedDates, yesterday]);
  state.frozenDates = state.frozenDates.filter((d) => d !== yesterday);

  const metrics = computeArcadeStreakMetrics(readAllDailyGameRecords(), today, state);
  state.current = Math.max(metrics.currentArcadeStreak, state.current > 0 ? state.current : 1);
  state.best = Math.max(state.best, metrics.bestArcadeStreak, state.current);
  if (!state.lastPlayedDate || udiff(state.lastPlayedDate, yesterday) > 0) {
    state.lastPlayedDate = metrics.playedToday ? today : yesterday;
  }

  let freezeEarned = false;
  if (!alreadyRepaired) {
    const step = Math.floor(state.current / FREEZE_EARN_INTERVAL) * FREEZE_EARN_INTERVAL;
    if (step >= FREEZE_EARN_INTERVAL && step > state.lastEarnedAtStreak) {
      if (state.freezes < MAX_STREAK_FREEZES) {
        state.freezes = Math.min(MAX_STREAK_FREEZES, state.freezes + 1);
        freezeEarned = true;
      }
      state.lastEarnedAtStreak = step;
    }
  }

  const saved = saveArcadeStreakState(state);
  return (_lastArcadeStreakUpdate = {
    ...saved,
    alreadyCounted: alreadyRepaired,
    freezeUsed: false,
    freezeEarned,
    repaired: true,
    repairedDate: yesterday,
    milestone: !alreadyRepaired && STREAK_MILESTONES.includes(saved.current) ? saved.current : null,
  });
}

export function getLastArcadeStreakUpdate() {
  return _lastArcadeStreakUpdate ? { ..._lastArcadeStreakUpdate } : null;
}

export function isStreakRiskDismissedToday(referenceDate) {
  const today =
    typeof referenceDate === 'string' && _STREAK_UTC_RE.test(referenceDate)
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
    typeof referenceDate === 'string' && _STREAK_UTC_RE.test(referenceDate)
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

runtimeState._st = Object.assign(runtimeState._st || {}, {
  h: {
    p: recordArcadeDailyPlay,
    y: isYesterdayArchivePlay,
    r: recordYesterdayRepair,
  },
});
