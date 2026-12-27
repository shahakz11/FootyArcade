// Pure synchronous arcade streak state, freezes, and yesterday repair logic
import { todayStr } from './core.js';
import { runtimeState } from './state.js';
import { GAMES_REGISTRY, getGamePuzzleNum } from './registry.js';
import { trackEvent } from './analytics.js';

const _ARCADE_KEY = 'footy_v2_arcade_streak';
export const MAX_STREAK_FREEZES = 2;
export const FREEZE_EARN_INTERVAL = 5;
export const STREAK_MILESTONES = Object.freeze([3, 7, 14, 30, 50, 100]);

const _st = () => runtimeState._st || {};
const _UTC_RE = /^\d{4}-\d{2}-\d{2}$/;
const _GAME_IDS = new Set(GAMES_REGISTRY.map((g) => g.id));
const _isObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
const _trackStreakEvent = (name, params) => {
  try {
    trackEvent(name, params);
  } catch (_) {}
};
const _isUtc = (v) => typeof v === 'string' && _UTC_RE.test(v);
const _refDate = (d) => (_isUtc(d) ? d : todayStr());
const _int = (v) => Math.max(0, Math.floor(Number(v) || 0));
const _clone = (s) => ({
  ...s,
  frozenDates: [...s.frozenDates],
  repairedDates: [...s.repairedDates],
});
const _dates = (arr) => {
  if (!Array.isArray(arr)) return [];
  const u = new Set();
  for (const d of arr) if (_isUtc(d)) u.add(d);
  return Array.from(u).sort().slice(-90);
};
let _lastUpdate = null;
const _emit = (base, extra) =>
  (_lastUpdate = {
    ...base,
    alreadyCounted: false,
    freezeUsed: false,
    freezeEarned: false,
    repaired: false,
    milestone: null,
    ...extra,
  });

export const normalizeArcadeStreakState = (raw) => {
  const s = _isObj(raw) ? raw : {};
  const fr = Number(s.freezes);
  const current = _int(s.current);
  return {
    version: 1,
    current,
    best: Math.max(current, _int(s.best)),
    freezes: Number.isFinite(fr) ? Math.max(0, Math.min(MAX_STREAK_FREEZES, Math.floor(fr))) : 0,
    maxFreezes: MAX_STREAK_FREEZES,
    lastPlayedDate: _isUtc(s.lastPlayedDate) ? s.lastPlayedDate : null,
    lastEarnedAtStreak: _int(s.lastEarnedAtStreak),
    frozenDates: _dates(s.frozenDates),
    repairedDates: _dates(s.repairedDates),
  };
};

export function getArcadeStreakState() {
  const c = _st().readCached?.(_ARCADE_KEY, normalizeArcadeStreakState);
  return c ? _clone(c.d) : normalizeArcadeStreakState(null);
}

export function saveArcadeStreakState(state) {
  const n = normalizeArcadeStreakState(state);
  _st().writeCached?.(_ARCADE_KEY, n, n);
  return _clone(n);
}

function _collectDates(data, set) {
  if (!_isObj(data)) return;
  if (_isUtc(data.lastPlayedDate)) set.add(data.lastPlayedDate);
  if (_isObj(data.history)) {
    for (const k of Object.keys(data.history)) {
      if (!k.startsWith('bit_') && _isUtc(data.history[k]?.date)) set.add(data.history[k].date);
    }
  }
}

export function readAllDailyGameRecords() {
  const { readCached: rc, normalizeMain: nm } = _st();
  const records = [];
  if (typeof localStorage === 'undefined' || !rc) return records;
  const seen = new Set([
    _ARCADE_KEY,
    'footy_v2_streak_risk_dismissed',
    'footy_v2_display_prefs',
    'footy_v2_reminder_prefs',
    'footy_v2_milestones',
  ]);
  for (const id of _GAME_IDS) {
    const key = `footy_v2_${id}`;
    seen.add(key);
    const e = rc(key, nm);
    if (e?.d) records.push(e.d);
  }
  try {
    if (typeof localStorage.length === 'number' && typeof localStorage.key === 'function') {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (
          !key ||
          seen.has(key) ||
          !key.startsWith('footy_v2_') ||
          /_(inprogress|league_)|_htp_seen$/.test(key)
        ) {
          continue;
        }
        const d = rc(key, nm)?.d;
        if (d && (d.played > 0 || d.lastPlayedDate || Object.keys(d.history).length > 0)) {
          records.push(d);
        }
      }
    }
  } catch (_) {}
  return records;
}

function _longestRun(playedSet, frozenSet) {
  const { utcDayDiff: udiff, shiftUtcDateStr: shift } = _st();
  const all = Array.from(playedSet).sort();
  if (!all.length) return 0;
  let best = 1;
  let run = 1;
  for (let i = 1; i < all.length; i++) {
    const diff = udiff(all[i - 1], all[i]);
    if (diff === 1) run++;
    else if (diff === 2) run = frozenSet.has(shift(all[i - 1], 1)) ? run + 1 : 1;
    else if (diff > 2) run = 1;
    if (run > best) best = run;
  }
  return best;
}

function _walkStreak(startDate, playedSet, frozenSet, shift) {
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
  const today = _refDate(referenceDate);
  const state = arcadeStateOverride
    ? normalizeArcadeStreakState(arcadeStateOverride)
    : getArcadeStreakState();
  const playedSet = new Set(state.repairedDates);
  if (Array.isArray(records)) for (const rec of records) _collectDates(rec, playedSet);
  const frozenSet = new Set(state.frozenDates.filter((d) => !playedSet.has(d)));

  const yesterday = shift(today, -1);
  const twoDaysAgo = shift(today, -2);
  const playedToday = playedSet.has(today);
  const playedYesterday = Boolean(yesterday && playedSet.has(yesterday));
  const frozenYesterday = Boolean(yesterday && !playedYesterday && frozenSet.has(yesterday));

  let currentArcadeStreak = 0;
  if (playedToday) {
    currentArcadeStreak = _walkStreak(today, playedSet, frozenSet, shift);
  } else if (playedYesterday) {
    currentArcadeStreak = _walkStreak(yesterday, playedSet, frozenSet, shift);
  }
  if (!currentArcadeStreak && state.current > 0 && state.lastPlayedDate) {
    const diff = udiff(state.lastPlayedDate, today);
    if (diff === 0 || diff === 1) currentArcadeStreak = state.current;
  }

  let comebackStatus = 'none';
  let recoverableStreak = 0;
  let missedDate = null;
  let isRecoverable = false;

  if (!playedYesterday && yesterday) {
    let gapStreak = twoDaysAgo ? _walkStreak(twoDaysAgo, playedSet, frozenSet, shift) : 0;
    if (!playedToday && gapStreak === 0 && state.current > 0 && state.lastPlayedDate) {
      const diff = udiff(state.lastPlayedDate, today);
      if (diff === 2) gapStreak = state.current;
    }
    if (gapStreak > 0) {
      if (!playedToday) {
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
      } else if (!frozenYesterday && state.freezes === 0) {
        missedDate = yesterday;
        recoverableStreak = gapStreak;
        isRecoverable = true;
        comebackStatus = 'repair_available';
      }
    }
  }

  const bestArcadeStreak = Math.max(
    state.best,
    currentArcadeStreak,
    recoverableStreak,
    _longestRun(playedSet, frozenSet)
  );
  const sortedPlayed = Array.from(playedSet).sort();
  return {
    currentArcadeStreak,
    bestArcadeStreak,
    freezes: state.freezes,
    maxFreezes: MAX_STREAK_FREEZES,
    frozenDates: Array.from(frozenSet).sort(),
    repairedDates: [...state.repairedDates],
    lastPlayedDate: sortedPlayed[sortedPlayed.length - 1] || state.lastPlayedDate || null,
    playedToday,
    isAtRisk: currentArcadeStreak >= 2 && !playedToday,
    comebackStatus,
    recoverableStreak,
    missedDate,
    isRecoverable,
  };
}

function _awardFreeze(state) {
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
  const today = _refDate(referenceDate);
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
    return _emit(state, {
      alreadyCounted: true,
      milestone:
        state.lastPlayedDate === today && STREAK_MILESTONES.includes(state.current)
          ? state.current
          : null,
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
    if (diff === 1 && state.current < state.lastEarnedAtStreak) {
      state.lastEarnedAtStreak = 0;
    }
  } else if (diff === 2 && state.freezes > 0 && yesterday) {
    state.freezes = Math.max(0, state.freezes - 1);
    state.frozenDates = _dates([...state.frozenDates, yesterday]);
    state.current = Math.max(1, state.current + 1);
    freezeUsed = true;
  } else if (diff === 2 && yesterday) {
    state.current = 1;
  } else {
    state.current = 1;
    state.lastEarnedAtStreak = 0;
  }

  const freezeEarned = _awardFreeze(state);
  state.lastPlayedDate = today;
  state.best = Math.max(state.best, state.current);
  const saved = saveArcadeStreakState(state);
  if (freezeUsed) {
    _trackStreakEvent('streak_freeze_used', {
      arcade_streak: saved.current,
      streak_freezes_remaining: saved.freezes,
      date_key: yesterday,
      trigger_source: 'daily_play',
    });
  }
  if (freezeEarned) {
    _trackStreakEvent('streak_freeze_earned', {
      arcade_streak: saved.current,
      streak_freezes_remaining: saved.freezes,
      date_key: today,
      trigger_source: 'daily_play',
    });
  }
  return _emit(saved, {
    freezeUsed,
    freezeEarned,
    milestone: STREAK_MILESTONES.includes(saved.current) ? saved.current : null,
  });
}

export function isYesterdayArchivePlay(gameId, puzzleNum, referenceDate, extra) {
  const today = _refDate(referenceDate);
  const pathname = (typeof window !== 'undefined' && window.location?.pathname) || '';
  if (/_d1\.html$/.test(pathname)) return true;
  if (/_d([2-9]|\d{2,})\.html$/.test(pathname)) return false;
  const d =
    (_isObj(extra) && _isUtc(extra.puzzleDate) && extra.puzzleDate) ||
    (typeof window !== 'undefined' && _isUtc(window.PUZZLE_DATE) && window.PUZZLE_DATE);
  if (d) return _st().utcDayDiff(d, today) === 1;
  const liveNum = getGamePuzzleNum(gameId, today);
  const n = Number(puzzleNum);
  return liveNum > 1 && Number.isFinite(n) && n === liveNum - 1;
}

export function recordYesterdayRepair(referenceDate) {
  const { utcDayDiff: udiff, shiftUtcDateStr: shift } = _st();
  const today = _refDate(referenceDate);
  const yesterday = shift(today, -1);
  if (!yesterday) return null;

  const state = getArcadeStreakState();
  const records = readAllDailyGameRecords();
  const wasFrozen = state.frozenDates.includes(yesterday);
  const alreadyRepaired = state.repairedDates.includes(yesterday);

  const playedDates = new Set();
  for (const rec of records) _collectDates(rec, playedDates);
  if (
    !wasFrozen &&
    !alreadyRepaired &&
    (playedDates.has(yesterday) || state.lastPlayedDate === yesterday)
  ) {
    return _emit(state, {
      alreadyCounted: true,
      freezeRefunded: false,
      repairedDate: null,
    });
  }

  const prevLast = state.lastPlayedDate;
  const prevCur = state.current;
  let freezeRefunded = false;
  if (wasFrozen) {
    state.frozenDates = state.frozenDates.filter((d) => d !== yesterday);
    if (state.freezes < MAX_STREAK_FREEZES) {
      state.freezes = Math.min(MAX_STREAK_FREEZES, state.freezes + 1);
      freezeRefunded = true;
    }
  }

  state.repairedDates = _dates([...state.repairedDates, yesterday]);
  const metrics = computeArcadeStreakMetrics(records, today, state);
  const retain = Boolean(
    prevLast &&
    (udiff(prevLast, yesterday) === 1 ||
      (prevLast === today &&
        (wasFrozen || alreadyRepaired || metrics.currentArcadeStreak > prevCur)) ||
      (prevLast === yesterday && alreadyRepaired))
  );
  if (retain) {
    state.current = Math.max(metrics.currentArcadeStreak, prevCur > 0 ? prevCur : 1);
  } else {
    state.current = metrics.currentArcadeStreak;
    state.lastEarnedAtStreak = 0;
  }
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
  if (!alreadyRepaired) {
    _trackStreakEvent('streak_repaired', {
      arcade_streak: saved.current,
      streak_freezes_remaining: saved.freezes,
      date_key: yesterday,
      trigger_source: 'yesterday_archive',
    });
  }
  if (freezeEarned) {
    _trackStreakEvent('streak_freeze_earned', {
      arcade_streak: saved.current,
      streak_freezes_remaining: saved.freezes,
      date_key: today,
      trigger_source: 'yesterday_archive',
    });
  }
  return _emit(saved, {
    alreadyCounted: alreadyRepaired,
    freezeEarned,
    freezeRefunded,
    repaired: true,
    repairedDate: yesterday,
    milestone: !alreadyRepaired && STREAK_MILESTONES.includes(saved.current) ? saved.current : null,
  });
}

export function getLastArcadeStreakUpdate() {
  return _lastUpdate ? { ..._lastUpdate } : null;
}

runtimeState._st = Object.assign(runtimeState._st || {}, {
  h: {
    p: recordArcadeDailyPlay,
    y: isYesterdayArchivePlay,
    r: recordYesterdayRepair,
  },
});
