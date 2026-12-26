// Arcade streak metrics, freezes, yesterday repair, and streak-at-risk banner dismissal
import { todayStr } from './core.js';
import { runtimeState } from './state.js';
import { GAMES_REGISTRY, getGamePuzzleNum } from './registry.js';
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

export function resolveComebackCtaTarget(comebackStatus, opts) {
  if (!comebackStatus || comebackStatus === 'none') return null;
  const cfg = opts || {};
  const isEs = cfg.lang === 'es';
  const { readCached: rc, normalizeMain: nm, shiftUtcDateStr: shift } = runtimeState._st || {};
  const today =
    typeof cfg.referenceDate === 'string' && _RISK_UTC_RE.test(cfg.referenceDate)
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
