// Arcade streak metrics, freezes, yesterday repair, and streak-at-risk banner dismissal
import { todayStr } from './core.js';
export {
  MAX_STREAK_FREEZES,
  FREEZE_EARN_INTERVAL,
  STREAK_MILESTONES,
  normalizeArcadeStreakState,
  getArcadeStreakState,
  saveArcadeStreakState,
  readAllDailyGameRecords,
  computeArcadeStreakMetrics,
  recordArcadeDailyPlay,
  isYesterdayArchivePlay,
  recordYesterdayRepair,
  getLastArcadeStreakUpdate,
} from './streak-core.js';

export const STREAK_RISK_DISMISSED_KEY = 'footy_v2_streak_risk_dismissed';

const _RISK_UTC_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isStreakRiskDismissedToday(referenceDate) {
  const today =
    typeof referenceDate === 'string' && _RISK_UTC_RE.test(referenceDate)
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
    typeof referenceDate === 'string' && _RISK_UTC_RE.test(referenceDate)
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
