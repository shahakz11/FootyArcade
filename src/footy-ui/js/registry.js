// Live daily games registry and puzzle cycle date math
import { todayStr } from './core.js';
import { parseUtcDate, shiftUtcDateStr } from './date-utils.js';

// ────────────────────────────────────────────────────────
// More Daily Challenges Suggestions Component
// ────────────────────────────────────────────────────────
const DEFAULT_LAUNCH_DATE = '2026-07-27';

export const GAMES_REGISTRY = [
  {
    id: 'top_transfers',
    icon: 'payments',
    color: '#0ea5e9',
    defaultName: 'Top Transfers',
    defaultTagline: 'Guess the record signings',
    launchDate: '2026-07-27',
    cycleDays: 360,
    mechanic: 'player_search',
    friction: 'standard',
    maxScore: 10,
  },
  {
    id: 'transfer_destination',
    icon: 'alt_route',
    color: '#059669',
    defaultName: 'Transfer Destination',
    defaultTagline: "Guess a player's career path",
    launchDate: '2026-07-27',
    cycleDays: 360,
    mechanic: 'club_search',
    friction: 'standard',
    maxScore: 10,
  },
  {
    id: 'top_scorers',
    icon: 'sports_soccer',
    color: '#f59e0b',
    defaultName: 'Top Scorers',
    defaultTagline: 'Name the top goalscorers',
    launchDate: '2026-07-27',
    cycleDays: 360,
    mechanic: 'player_search',
    friction: 'standard',
    maxScore: 10,
  },
  {
    id: 'club_connect',
    icon: 'hub',
    color: '#e879f9',
    defaultName: 'Club Connect',
    defaultTagline: '5 players, 1 club signed them all',
    launchDate: '2026-07-31',
    cycleDays: 360,
    mechanic: 'club_search',
    friction: 'standard',
    maxScore: 5,
  },
  {
    id: 'player_chain',
    icon: 'link',
    color: '#38bdf8',
    defaultName: 'Player Chain',
    defaultTagline: 'Connect consecutive clubs through shared teammates',
    launchDate: '2026-09-11',
    cycleDays: 360,
    mechanic: 'player_search',
    friction: 'standard',
    maxScore: 8,
  },
  {
    id: 'played_with',
    icon: 'group',
    color: '#f97316',
    defaultName: 'Played With',
    defaultTagline: '5 teammates revealed by appearances together',
    launchDate: '2026-09-27',
    cycleDays: 365,
    mechanic: 'player_search',
    friction: 'standard',
    maxScore: 5,
  },
  {
    id: 'passport_fc',
    icon: 'public',
    color: '#10b981',
    defaultName: 'Passport FC',
    defaultTagline: 'Collect nationality stamps for a mystery club',
    launchDate: '2026-09-14',
    cycleDays: 360,
    mechanic: 'grid_lineup',
    friction: 'standard',
    maxScore: 6,
  },
  {
    id: 'this_and_that',
    icon: 'join_inner',
    color: '#c084fc',
    defaultName: 'This & That',
    defaultTagline: 'Name footballers who match BOTH statements',
    launchDate: '2026-11-02',
    cycleDays: 360,
    mechanic: 'grid_lineup',
    friction: 'low',
    maxScore: 12,
  },
  {
    id: 'anyone_but',
    icon: 'person_off',
    color: '#ff94b8',
    defaultName: 'Anyone But',
    defaultTagline: 'Inverse trivia: guess anyone except the star',
    launchDate: '2026-10-31',
    cycleDays: 360,
    mechanic: 'grid_lineup',
    friction: 'standard',
    maxScore: 60,
  },
  {
    id: 'linem_up',
    icon: 'scoreboard',
    color: '#a3e635',
    defaultName: "Lin'em Up",
    defaultTagline: 'Guess the missing 6 starters from historic matches',
    launchDate: '2026-11-23',
    cycleDays: 360,
    mechanic: 'grid_lineup',
    friction: 'standard',
    maxScore: 11,
  },
  {
    id: 'teammates',
    icon: 'diversity_3',
    color: '#06b6d4',
    defaultName: 'Teammates',
    defaultTagline: 'Identify 10 teammates from photos and shared clubs',
    launchDate: '2026-12-16',
    cycleDays: 365,
    mechanic: 'quick_tap',
    friction: 'low',
    maxScore: 10,
  },
  {
    id: 'more_or_less',
    icon: 'leaderboard',
    color: '#fb7185',
    defaultName: 'More or Less',
    defaultTagline: 'Compare career stats across a sliding chain of stars',
    launchDate: '2026-12-19',
    cycleDays: 365,
    mechanic: 'quick_tap',
    friction: 'low',
    maxScore: 10,
  },
  {
    id: 'footy_grid',
    icon: 'grid_view',
    color: '#a5b4fc',
    defaultName: 'Footy Grid',
    defaultTagline: 'Solve the 3x3 football grid in 9 guesses or duel in Pass & Play',
    launchDate: '2026-12-23',
    cycleDays: 360,
    mechanic: 'grid_lineup',
    friction: 'low',
    maxScore: 9,
  },
  {
    id: 'career_flight',
    icon: 'flight_takeoff',
    color: '#0284c7',
    defaultName: 'Career Flight',
    defaultTagline: 'Deduce a mystery star from their chronological flight map',
    launchDate: '2026-12-23',
    cycleDays: 360,
    mechanic: 'player_search',
    friction: 'standard',
    maxScore: 5,
  },
];
GAMES_REGISTRY.forEach((g) => {
  g.nameKey = `game_${g.id}`;
  g.taglineKey = `tagline_${g.id}`;
  g.file = `${g.id}.html`;
});

const findGame = (id) => GAMES_REGISTRY.find((g) => g.id === id);

export function getActiveDailyGames() {
  return GAMES_REGISTRY.filter((g) => g && g.id && g.status !== 'coming_soon');
}

export function getActiveDailyGameCount() {
  return getActiveDailyGames().length;
}

export function getGameMaxScore(gameId, fallback = 10) {
  const maxScore = findGame(gameId)?.maxScore;
  return Number.isInteger(maxScore) && maxScore > 0 ? maxScore : fallback;
}

export function isVarSupportedGame(gameId) {
  return Boolean(findGame(gameId)?.supportsVar);
}

const getWin = () => (typeof window < 'u' ? window : null);
const isIso = (s) => parseUtcDate(s) !== null;
const posInt = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

function getLaunchDaysDiff(launchStr, targetDate) {
  const launchUtc = parseUtcDate(launchStr);
  if (launchUtc === null) return null;
  const targetUtc =
    targetDate instanceof Date
      ? Date.UTC(targetDate.getUTCFullYear(), targetDate.getUTCMonth(), targetDate.getUTCDate())
      : (parseUtcDate(targetDate) ?? parseUtcDate(todayStr()));
  return Math.floor((targetUtc - launchUtc) / 864e5);
}

/**
 * Calculates the monotonic chronological puzzle number (1-based) for a given game.
 * Matches the Python schedule_resolver.py arithmetic: (target_date - launch_date).days + 1
 */
export function getGamePuzzleNum(game, targetDate) {
  if (!game) return 0;
  if (typeof game === 'string') {
    const found = findGame(game);
    return found ? getGamePuzzleNum(found, targetDate) : 0;
  }
  if (typeof game.puzzleNum === 'number' && game.puzzleNum > 0) return game.puzzleNum;
  const daysDiff = getLaunchDaysDiff(game.launchDate || DEFAULT_LAUNCH_DATE, targetDate);
  return daysDiff === null || daysDiff < 0 ? 0 : daysDiff + 1;
}

/**
 * Rolling retention window (in days) for staged games/puzzles/{gameId}/p{N}.json files.
 * Matches `PUZZLE_ARCHIVE_RETENTION_DAYS` in `scripts/stage_hosting_dist.py`.
 */
export const PUZZLE_ARCHIVE_RETENTION_DAYS = 90;

/**
 * Returns the minimum retained 1-based puzzle number for a game's rolling archive window.
 * Matches `_compute_puzzle_retention_min` in `scripts/stage_hosting_dist.py`.
 */
export function getMinArchivePuzzleNum(
  gameOrTodayNum,
  targetDate,
  retentionDays = PUZZLE_ARCHIVE_RETENTION_DAYS
) {
  const todayNum =
    typeof gameOrTodayNum === 'number'
      ? posInt(gameOrTodayNum)
      : getGamePuzzleNum(gameOrTodayNum, targetDate);
  const ret = posInt(retentionDays);
  return todayNum < 1 || !ret ? 1 : Math.max(1, todayNum - ret);
}

/**
 * Derives a puzzle's canonical UTC release date (YYYY-MM-DD) from `launchDate + (puzzleNum - 1)` days,
 * with an optional explicit `puzzleDate` or matching `window.PUZZLE_DATE` override.
 */
export function getGamePuzzleDate(game, puzzleNum, puzzleDate) {
  const explicit = typeof puzzleDate === 'string' ? puzzleDate : puzzleDate?.puzzleDate;
  if (isIso(explicit)) return explicit;

  const gameId = typeof game === 'string' ? game : game?.id || '';
  const n = posInt(Number(puzzleNum));

  const win = getWin();
  const winDate =
    (typeof win?.PUZZLE_DATE === 'string' && win.PUZZLE_DATE) ||
    (typeof PUZZLE_DATE === 'string' ? PUZZLE_DATE : '');
  if (isIso(winDate)) {
    const winGameId = win?.GAME_ID || '';
    const winNum = posInt(Number(win?.PUZZLE_NUMBER));
    const today = todayStr();
    const liveNum = game && n ? getGamePuzzleNum(game, today) : 0;
    const staleToday = winDate === today && liveNum > 0 && n !== liveNum;
    if (
      !staleToday &&
      (!winGameId || !gameId || winGameId === gameId) &&
      (!winNum || !n || n === winNum)
    )
      return winDate;
  }

  if (!game || !n) return null;
  const entry = typeof game === 'string' ? findGame(game) : game;
  return entry ? shiftUtcDateStr(entry.launchDate || DEFAULT_LAUNCH_DATE, n - 1) : null;
}

/**
 * Checks if a game is newly released (default first 30 calendar days from launchDate, without modulo wrapping).
 */
export function isNewGame(game, targetDate, windowDays = 30) {
  if (!game) return false;
  if (typeof game === 'string') return isNewGame(findGame(game), targetDate, windowDays);
  if (game.status === 'coming_soon') return false;
  if (typeof game.isNew === 'boolean') return game.isNew;
  if (!game.launchDate && typeof game.puzzleNum === 'number' && game.puzzleNum > 0)
    return game.puzzleNum <= windowDays;
  const daysDiff = getLaunchDaysDiff(game.launchDate || DEFAULT_LAUNCH_DATE, targetDate);
  return daysDiff !== null && daysDiff >= 0 && daysDiff < windowDays;
}

export function getGameDisplayName(gameId) {
  if (!gameId || gameId === 'lobby') return '';
  const entry = findGame(gameId);
  if (entry)
    return typeof FootyI18n < 'u' && FootyI18n.t
      ? FootyI18n.t(entry.nameKey, entry.defaultName)
      : entry.defaultName;
  return gameId.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Resolves effective `isBackInTime` status for any game route:
 * - `_d{N}.html` rolling archives always return `true`.
 * - `_p{N}.html` permalinks return `false` on their live UTC release day
 *   (`PUZZLE_DATE` match, falling back to `getGamePuzzleNum(gameId)`), else `true`.
 * - Live non-archive routes return `false`.
 */
export function resolveIsBackInTime(path, gameId, puzzleNum) {
  const win = getWin();
  path = path ?? win?.location?.pathname ?? '';
  if (/_d\d+\.html$/.test(path)) return true;
  const pm = path.match(/(?:\/games\/([\w-]+?))?_p(\d+)\.html$/);
  if (!pm) return false;
  const pathGid = pm[1] || '';
  const permNum = +pm[2];
  const gid = gameId || pathGid;
  if (pathGid && gid && pathGid !== gid) return true;
  const pNum = +puzzleNum > 0 ? +puzzleNum : permNum;
  const today = todayStr();
  const liveNum = gid ? getGamePuzzleNum(gid, today) : 0;
  if (liveNum > 0 && pNum !== liveNum) return true;
  const winNum = posInt(Number(win?.PUZZLE_NUMBER));
  const pDate =
    pNum === permNum && (!winNum || winNum === permNum)
      ? win?.PUZZLE_DATE || (typeof PUZZLE_DATE === 'string' ? PUZZLE_DATE : '')
      : '';
  return isIso(pDate) ? pDate !== today : !(liveNum > 0);
}
