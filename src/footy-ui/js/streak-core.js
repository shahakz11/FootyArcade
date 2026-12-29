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
const _UTC_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const _MS_DAY = 864e5;
export const parseUtcDate = (s) => {
  const m = typeof s === 'string' && _UTC_RE.exec(s);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
};
export const utcDayDiff = (a, b) => {
  const fa = parseUtcDate(a),
    fb = parseUtcDate(b);
  return fa !== null && fb !== null ? Math.round((fb - fa) / _MS_DAY) : null;
};
export const shiftUtcDateStr = (s, d) => {
  const ms = parseUtcDate(s);
  return ms === null ? null : new Date(ms + d * _MS_DAY).toISOString().slice(0, 10);
};
export const isDateProtected = (d, allowBanked) => {
  const s = d && _st().readCached?.(_ARCADE_KEY)?.d;
  return !!(
    s &&
    (s.frozenDates?.includes(d) ||
      s.repairedDates?.includes(d) ||
      (allowBanked && Number(s.freezes) > 0))
  );
};
export const getActiveStreak = (d) => {
  const t = todayStr(),
    k = d?.streak ? utcDayDiff(d.lastPlayedDate, t) : null;
  return k !== null &&
    ((k >= 0 && k <= 1) || (k === 2 && isDateProtected(shiftUtcDateStr(t, -1), 1)))
    ? d.streak
    : 0;
};
const _GAME_IDS = new Set(GAMES_REGISTRY.map((g) => g.id));
const _isObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
const _trackStreakEvent = (name, saved, date_key, trigger_source) => {
  try {
    trackEvent(name, {
      arcade_streak: saved.current,
      streak_freezes_remaining: saved.freezes,
      date_key,
      trigger_source,
    });
  } catch (_) {}
};
const _addFreeze = (s) =>
  s.freezes < MAX_STREAK_FREEZES &&
  ((s.freezes = Math.min(MAX_STREAK_FREEZES, s.freezes + 1)), true);
const _isUtc = (v) => parseUtcDate(v) !== null;
const _refDate = (d) => (_isUtc(d) ? d : todayStr());
const _int = (v) => Math.max(0, Math.floor(Number(v) || 0));
const _clone = (s) => ({
  ...s,
  frozenDates: [...s.frozenDates],
  repairedDates: [...s.repairedDates],
});
const _dates = (arr) =>
  Array.isArray(arr) ? [...new Set(arr.filter(_isUtc))].sort().slice(-90) : [];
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

function _readAllDailyGameEntries() {
  const { readCached: rc, normalizeMain: nm } = _st();
  const entries = [];
  if (typeof localStorage === 'undefined' || !rc) return entries;
  const seen = new Set([
    _ARCADE_KEY,
    ...'streak_risk_dismissed,display_prefs,reminder_prefs,milestones'
      .split(',')
      .map((k) => `footy_v2_${k}`),
  ]);
  for (const id of _GAME_IDS) {
    const key = `footy_v2_${id}`;
    seen.add(key);
    const e = rc(key, nm);
    if (e?.d) entries.push({ key, d: e.d });
  }
  try {
    for (let i = 0; i < (localStorage.length || 0); i++) {
      const key = localStorage.key?.(i);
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
        entries.push({ key, d });
      }
    }
  } catch (_) {}
  return entries;
}

export function readAllDailyGameRecords() {
  return _readAllDailyGameEntries().map((e) => e.d);
}

const _historyOutcome = (v) =>
  v?.won || v?.outcome === 'win' ? 'win' : v?.outcome === 'partial' ? 'partial' : 'loss';

function _recalculateDailyGameStreak(record, today, protectedDates) {
  if (!_isObj(record?.history)) return 0;
  const byDate = new Map();
  for (const [k, v] of Object.entries(record.history)) {
    if (k.startsWith('bit_') || !_isObj(v) || !_isUtc(v.date)) continue;
    const outcome = _historyOutcome(v);
    const prev = byDate.get(v.date);
    if (!prev || outcome === 'win' || (outcome === 'partial' && prev === 'loss')) {
      byDate.set(v.date, outcome);
    }
  }
  let count = 0;
  let cursor = today;
  let prevWasGap = false;
  while (cursor) {
    const outcome = byDate.get(cursor);
    if (outcome === 'win') {
      count++;
      prevWasGap = false;
    } else if (outcome === 'partial') {
      prevWasGap = false;
    } else if (outcome === 'loss') {
      break;
    } else if (cursor !== today && !prevWasGap && protectedDates.has(cursor)) {
      prevWasGap = true;
    } else {
      break;
    }
    cursor = shiftUtcDateStr(cursor, -1);
  }
  return count;
}

function _reconcileDailyGameStreaks(entries, today, state) {
  const wc = _st().writeCached;
  if (!wc || !Array.isArray(entries) || !entries.length) return;
  const protectedDates = new Set([...(state?.frozenDates || []), ...(state?.repairedDates || [])]);
  for (const { key, d } of entries) {
    if (!d || d.lastPlayedDate !== today) continue;
    const recalculated = _recalculateDailyGameStreak(d, today, protectedDates);
    const nextStreak = Math.max(_int(d.streak), recalculated);
    const nextBestStreak = Math.max(_int(d.bestStreak), nextStreak);
    if (nextStreak !== d.streak || nextBestStreak !== d.bestStreak) {
      const updated = {
        ...d,
        streak: nextStreak,
        bestStreak: nextBestStreak,
        history: { ...d.history },
      };
      wc(key, updated, { ...updated, history: { ...updated.history } });
    }
  }
}

function _longestRun(playedSet, frozenSet) {
  const all = [...playedSet].sort();
  if (!all.length) return 0;
  let best = 1;
  let run = 1;
  for (let i = 1; i < all.length; i++) {
    const diff = utcDayDiff(all[i - 1], all[i]);
    if (diff === 1) run++;
    else if (diff === 2) run = frozenSet.has(shiftUtcDateStr(all[i - 1], 1)) ? run + 1 : 1;
    else if (diff > 2) run = 1;
    if (run > best) best = run;
  }
  return best;
}

function _walkStreak(cursor, playedSet, frozenSet) {
  let count = 0;
  while (cursor && (playedSet.has(cursor) || frozenSet.has(cursor))) {
    if (playedSet.has(cursor)) count++;
    cursor = shiftUtcDateStr(cursor, -1);
  }
  return count;
}

export function computeArcadeStreakMetrics(records, referenceDate, arcadeStateOverride) {
  const today = _refDate(referenceDate);
  const state = arcadeStateOverride
    ? normalizeArcadeStreakState(arcadeStateOverride)
    : getArcadeStreakState();
  const playedSet = new Set(state.repairedDates);
  if (Array.isArray(records)) for (const rec of records) _collectDates(rec, playedSet);
  const frozenSet = new Set(state.frozenDates.filter((d) => !playedSet.has(d)));

  const yesterday = shiftUtcDateStr(today, -1);
  const twoDaysAgo = shiftUtcDateStr(today, -2);
  const playedToday = playedSet.has(today);
  const playedYesterday = Boolean(yesterday && playedSet.has(yesterday));
  const frozenYesterday = Boolean(yesterday && !playedYesterday && frozenSet.has(yesterday));

  let currentArcadeStreak =
    playedToday || playedYesterday
      ? _walkStreak(playedToday ? today : yesterday, playedSet, frozenSet)
      : 0;
  if (!currentArcadeStreak && state.current > 0 && state.lastPlayedDate) {
    const diff = utcDayDiff(state.lastPlayedDate, today);
    if (diff === 0 || diff === 1) currentArcadeStreak = state.current;
  }

  let comebackStatus = 'none';
  let recoverableStreak = 0;
  let missedDate = null;
  let isRecoverable = false;

  if (!playedYesterday && yesterday) {
    let gapStreak = twoDaysAgo ? _walkStreak(twoDaysAgo, playedSet, frozenSet) : 0;
    if (!playedToday && gapStreak === 0 && state.current > 0 && state.lastPlayedDate) {
      const diff = utcDayDiff(state.lastPlayedDate, today);
      if (diff === 2) gapStreak = state.current;
    }
    if (gapStreak > 0 && (!playedToday || (!frozenYesterday && state.freezes === 0))) {
      missedDate = yesterday;
      recoverableStreak = gapStreak;
      isRecoverable = true;
      if (!playedToday && frozenYesterday) {
        currentArcadeStreak = gapStreak;
        comebackStatus = 'frozen_grace';
      } else if (!playedToday && state.freezes > 0) {
        comebackStatus = 'freeze_ready';
      } else {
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
  const sortedPlayed = [...playedSet].sort();
  const isAtRisk = currentArcadeStreak >= 1 && !playedToday;
  const riskTier = isAtRisk ? (currentArcadeStreak >= 2 ? 'at_risk' : 'day1_nudge') : 'none';
  return {
    currentArcadeStreak,
    bestArcadeStreak,
    freezes: state.freezes,
    maxFreezes: MAX_STREAK_FREEZES,
    frozenDates: [...frozenSet].sort(),
    repairedDates: [...state.repairedDates],
    lastPlayedDate: sortedPlayed[sortedPlayed.length - 1] || state.lastPlayedDate || null,
    playedToday,
    isAtRisk,
    riskTier,
    comebackStatus,
    recoverableStreak,
    missedDate,
    isRecoverable,
  };
}

function _awardFreeze(state, useStep) {
  const step = useStep
    ? Math.floor(state.current / FREEZE_EARN_INTERVAL) * FREEZE_EARN_INTERVAL
    : state.current;
  if (
    step >= FREEZE_EARN_INTERVAL &&
    (useStep
      ? step > state.lastEarnedAtStreak
      : step % FREEZE_EARN_INTERVAL === 0 && state.lastEarnedAtStreak !== step)
  ) {
    state.lastEarnedAtStreak = step;
    return _addFreeze(state);
  }
  return false;
}

export function recordArcadeDailyPlay(referenceDate) {
  const today = _refDate(referenceDate);
  const yesterday = shiftUtcDateStr(today, -1);
  const hasStored = Boolean(_st().readCached?.(_ARCADE_KEY, normalizeArcadeStreakState));
  const state = getArcadeStreakState();

  if (!hasStored) {
    const prior = computeArcadeStreakMetrics(readAllDailyGameRecords(), yesterday, state);
    if (prior.currentArcadeStreak > 0) {
      state.current = prior.currentArcadeStreak;
      state.best = Math.max(state.best, prior.bestArcadeStreak);
      state.lastPlayedDate = prior.lastPlayedDate;
    }
  }

  const diff = state.lastPlayedDate ? utcDayDiff(state.lastPlayedDate, today) : null;
  if (state.lastPlayedDate === today) {
    return _emit(state, {
      alreadyCounted: true,
      milestone: STREAK_MILESTONES.includes(state.current) ? state.current : null,
    });
  }
  if (diff !== null && diff < 0) {
    const prevCurrent = state.current;
    const prevBest = state.best;
    let freezeRefunded = false;
    if (state.frozenDates.includes(today)) {
      state.frozenDates = state.frozenDates.filter((d) => d !== today);
      freezeRefunded = _addFreeze(state);
    }
    const records = [...readAllDailyGameRecords(), { lastPlayedDate: today, history: {} }];
    const metrics = computeArcadeStreakMetrics(records, state.lastPlayedDate, state);
    state.current = Math.max(prevCurrent, metrics.currentArcadeStreak);
    state.best = Math.max(prevBest, metrics.bestArcadeStreak, state.current);
    const freezeEarned = state.current > prevCurrent && _awardFreeze(state, true);
    const changed =
      state.current > prevCurrent || state.best > prevBest || freezeEarned || freezeRefunded;
    if (!changed) {
      return _emit(state, {
        alreadyCounted: true,
        milestone: null,
      });
    }
    const saved = saveArcadeStreakState(state);
    if (freezeEarned) _trackStreakEvent('streak_freeze_earned', saved, today, 'daily_play');
    const milestone =
      saved.current > prevCurrent
        ? STREAK_MILESTONES.includes(saved.current)
          ? saved.current
          : [...STREAK_MILESTONES].reverse().find((m) => m > prevBest && m <= saved.current) || null
        : null;
    return _emit(saved, {
      alreadyCounted: saved.current === prevCurrent && !freezeEarned && !freezeRefunded,
      freezeEarned,
      freezeRefunded,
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
    if (diff === 1 && state.current < state.lastEarnedAtStreak) {
      state.lastEarnedAtStreak = 0;
    }
  } else if (diff === 2 && state.freezes > 0 && yesterday) {
    const { recoverableStreak } = computeArcadeStreakMetrics(
      readAllDailyGameRecords(),
      today,
      state
    );
    state.freezes = Math.max(0, state.freezes - 1);
    state.frozenDates = _dates([...state.frozenDates, yesterday]);
    state.current = Math.max(1, Math.max(state.current, recoverableStreak) + 1);
    freezeUsed = true;
  } else {
    state.current = 1;
    if (diff !== 2 || !yesterday) state.lastEarnedAtStreak = 0;
  }

  const freezeEarned = _awardFreeze(state);
  state.lastPlayedDate = today;
  state.best = Math.max(state.best, state.current);
  const saved = saveArcadeStreakState(state);
  if (freezeUsed) _trackStreakEvent('streak_freeze_used', saved, yesterday, 'daily_play');
  if (freezeEarned) _trackStreakEvent('streak_freeze_earned', saved, today, 'daily_play');
  return _emit(saved, {
    freezeUsed,
    freezeEarned,
    milestone: STREAK_MILESTONES.includes(saved.current) ? saved.current : null,
  });
}

export function isYesterdayArchivePlay(gameId, puzzleNum, referenceDate, extra) {
  const today = _refDate(referenceDate);
  const w = typeof window < 'u' ? window : null;
  const d = [extra?.puzzleDate, w?.PUZZLE_DATE].find(_isUtc);
  if (d) return utcDayDiff(d, today) === 1;
  const m = (w?.location?.pathname || '').match(/_d([1-9]\d*)\.html$/);
  if (m) return m[1] === '1';
  const liveNum = getGamePuzzleNum(gameId, today);
  return liveNum > 1 && Number(puzzleNum) === liveNum - 1;
}

export function recordYesterdayRepair(referenceDate) {
  const today = _refDate(referenceDate);
  const yesterday = shiftUtcDateStr(today, -1);
  if (!yesterday) return null;

  const state = getArcadeStreakState();
  const entries = _readAllDailyGameEntries();
  const records = entries.map((e) => e.d);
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
    freezeRefunded = _addFreeze(state);
  }

  state.repairedDates = _dates([...state.repairedDates, yesterday]);
  const metrics = computeArcadeStreakMetrics(records, today, state);
  const retain =
    prevLast &&
    (utcDayDiff(prevLast, yesterday) === 1 ||
      (prevLast === today &&
        (wasFrozen || alreadyRepaired || metrics.currentArcadeStreak > prevCur)) ||
      (prevLast === yesterday && alreadyRepaired));
  state.current = retain
    ? Math.max(metrics.currentArcadeStreak, prevCur || 1)
    : metrics.currentArcadeStreak;
  if (!retain) state.lastEarnedAtStreak = 0;
  state.best = Math.max(state.best, metrics.bestArcadeStreak, state.current);
  if (!state.lastPlayedDate || utcDayDiff(state.lastPlayedDate, yesterday) > 0) {
    state.lastPlayedDate = metrics.playedToday ? today : yesterday;
  }

  const freezeEarned = !alreadyRepaired && _awardFreeze(state, true);

  const saved = saveArcadeStreakState(state);
  _reconcileDailyGameStreaks(entries, today, saved);
  if (!alreadyRepaired) _trackStreakEvent('streak_repaired', saved, yesterday, 'yesterday_archive');
  if (freezeEarned) _trackStreakEvent('streak_freeze_earned', saved, today, 'yesterday_archive');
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
