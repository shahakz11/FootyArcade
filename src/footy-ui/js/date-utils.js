// Minimal shared UTC date and active-streak read helpers
import { todayStr } from './core.js';
import { runtimeState } from './state.js';

const _DATE_ARCADE_KEY = 'footy_v2_arcade_streak';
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
  const s = d && runtimeState._st?.readCached?.(_DATE_ARCADE_KEY)?.d;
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
