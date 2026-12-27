// Live daily games registry and puzzle cycle date math

// ────────────────────────────────────────────────────────
// More Daily Challenges Suggestions Component
// ────────────────────────────────────────────────────────
export const DEFAULT_LAUNCH_DATE = '2026-07-27';

export const GAMES_REGISTRY = [
  {
    id: 'top_transfers',
    icon: 'payments',
    color: '#00f0ff',
    defaultName: 'Top Transfers',
    defaultTagline: 'Guess the record signings',
    launchDate: '2026-07-27',
    cycleDays: 360,
  },
  {
    id: 'transfer_destination',
    icon: 'alt_route',
    color: '#059669',
    defaultName: 'Transfer Destination',
    defaultTagline: "Guess a player's career path",
    launchDate: '2026-07-27',
    cycleDays: 360,
  },
  {
    id: 'top_scorers',
    icon: 'sports_soccer',
    color: '#f59e0b',
    defaultName: 'Top Scorers',
    defaultTagline: 'Name the top goalscorers',
    launchDate: '2026-07-27',
    cycleDays: 360,
  },
  {
    id: 'club_connect',
    icon: 'hub',
    color: '#e879f9',
    defaultName: 'Club Connect',
    defaultTagline: '5 players, 1 club signed them all',
    launchDate: '2026-07-31',
    cycleDays: 360,
  },
  {
    id: 'player_chain',
    icon: 'link',
    color: '#38bdf8',
    defaultName: 'Player Chain',
    defaultTagline: 'Connect consecutive clubs through shared teammates',
    launchDate: '2026-09-11',
    cycleDays: 360,
  },
  {
    id: 'played_with',
    icon: 'group',
    color: '#f97316',
    defaultName: 'Played With',
    defaultTagline: '5 teammates revealed by appearances together',
    launchDate: '2026-09-27',
    cycleDays: 365,
  },
  {
    id: 'passport_fc',
    icon: 'public',
    color: '#10b981',
    defaultName: 'Passport FC',
    defaultTagline: 'Collect nationality stamps for a mystery club',
    launchDate: '2026-09-14',
    cycleDays: 360,
  },
  {
    id: 'this_and_that',
    icon: 'join_inner',
    color: '#c084fc',
    defaultName: 'This & That',
    defaultTagline: 'Name footballers who match BOTH statements',
    launchDate: '2026-11-02',
    cycleDays: 360,
  },
  {
    id: 'anyone_but',
    icon: 'person_off',
    color: '#ff94b8',
    defaultName: 'Anyone But',
    defaultTagline: 'Inverse trivia: guess anyone except the star',
    launchDate: '2026-10-31',
    cycleDays: 360,
  },
  {
    id: 'linem_up',
    icon: 'scoreboard',
    color: '#a3e635',
    defaultName: "Lin'em Up",
    defaultTagline: 'Guess the missing 6 starters from historic matches',
    launchDate: '2026-11-23',
    cycleDays: 360,
  },
  {
    id: 'teammates',
    icon: 'diversity_3',
    color: '#06b6d4',
    defaultName: 'Teammates',
    defaultTagline: 'Identify 10 teammates from photos and shared clubs',
    launchDate: '2026-12-16',
    cycleDays: 365,
  },
  {
    id: 'more_or_less',
    icon: 'leaderboard',
    color: '#fb7185',
    defaultName: 'More or Less',
    defaultTagline: 'Compare career stats across a sliding chain of stars',
    launchDate: '2026-12-19',
    cycleDays: 365,
  },
];
GAMES_REGISTRY.forEach((g) => {
  g.nameKey = `game_${g.id}`;
  g.taglineKey = `tagline_${g.id}`;
  g.file = `${g.id}.html`;
});

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const findGame = (id) => GAMES_REGISTRY.find((g) => g.id === id);
const parseParts = (s) => {
  const p = String(s || '')
    .split('-')
    .map(Number);
  return p.length === 3 && !p.some(isNaN) ? p : null;
};
const winPuzzleDate = () =>
  (typeof window !== 'undefined' && typeof window.PUZZLE_DATE === 'string' && window.PUZZLE_DATE) ||
  (typeof PUZZLE_DATE === 'string' ? PUZZLE_DATE : '');

export function isVarSupportedGame(gameId) {
  return Boolean(findGame(gameId)?.supportsVar);
}

export function getLaunchDaysDiff(launchStr, targetDate) {
  const lp = launchStr && parseParts(launchStr);
  if (!lp) return null;
  const launchUtc = Date.UTC(lp[0], lp[1] - 1, lp[2]);
  let targetUtc;
  if (typeof targetDate === 'string' && ISO_DATE_RE.test(targetDate)) {
    const tp = parseParts(targetDate);
    targetUtc = Date.UTC(tp[0], tp[1] - 1, tp[2]);
  } else {
    const d = targetDate instanceof Date ? targetDate : new Date();
    targetUtc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }
  return Math.floor((targetUtc - launchUtc) / 864e5);
}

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

export function getGamePuzzleDate(game, puzzleNum, puzzleDate) {
  const explicit = typeof puzzleDate === 'string' ? puzzleDate : puzzleDate?.puzzleDate;
  if (typeof explicit === 'string' && ISO_DATE_RE.test(explicit)) return explicit;

  const gameId = typeof game === 'string' ? game : game?.id || '';
  const n = Number(puzzleNum);
  const hasValidNum = Number.isFinite(n) && n >= 1;

  const win = typeof window !== 'undefined' ? window : null;
  const winDate = winPuzzleDate();
  if (winDate && ISO_DATE_RE.test(winDate)) {
    const winGameId = win?.GAME_ID || '';
    const winPuzzleNum = Number(win?.PUZZLE_NUMBER);
    if (
      (!winGameId || !gameId || winGameId === gameId) &&
      (!Number.isFinite(winPuzzleNum) ||
        winPuzzleNum <= 0 ||
        !hasValidNum ||
        Math.floor(n) === Math.floor(winPuzzleNum))
    ) {
      return winDate;
    }
  }

  if (!game || !hasValidNum) return null;
  const entry = typeof game === 'string' ? findGame(game) : game;
  const parts = entry && parseParts(entry.launchDate || DEFAULT_LAUNCH_DATE);
  if (!parts) return null;
  return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + (Math.floor(n) - 1)))
    .toISOString()
    .slice(0, 10);
}

export function isNewGame(game, targetDate) {
  if (!game) return false;
  if (typeof game === 'string') {
    const found = findGame(game);
    return found ? isNewGame(found, targetDate) : false;
  }
  if (game.status === 'coming_soon') return false;
  if (typeof game.isNew === 'boolean') return game.isNew;
  if (!game.launchDate && typeof game.puzzleNum === 'number' && game.puzzleNum > 0) {
    return game.puzzleNum >= 1 && game.puzzleNum <= 30;
  }
  const daysDiff = getLaunchDaysDiff(game.launchDate || DEFAULT_LAUNCH_DATE, targetDate);
  return daysDiff !== null && daysDiff >= 0 && daysDiff < 30;
}

export function getGameDisplayName(gameId) {
  if (!gameId || gameId === 'lobby') return '';
  const entry = Array.isArray(GAMES_REGISTRY) ? findGame(gameId) : null;
  if (entry) {
    return typeof FootyI18n !== 'undefined' && FootyI18n.t
      ? FootyI18n.t(entry.nameKey, entry.defaultName)
      : entry.defaultName;
  }
  return gameId.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function resolveIsBackInTime(path, gameId, puzzleNum) {
  path = path ?? (typeof window !== 'undefined' && window.location?.pathname) ?? '';
  if (/_d\d+\.html$/.test(path)) return true;
  const pm = path.match(/(?:\/games\/([\w-]+?))?_p(\d+)\.html$/);
  if (!pm) return false;
  const pathGid = pm[1] || '';
  const permNum = +pm[2];
  const gid = gameId || pathGid;
  if (pathGid && gid && pathGid !== gid) return true;
  const pNum = +puzzleNum > 0 ? +puzzleNum : permNum;
  const today = new Date().toISOString().slice(0, 10);
  const pDate = pNum === permNum ? winPuzzleDate() : '';
  if (pDate && ISO_DATE_RE.test(pDate)) return pDate !== today;
  const liveNum = gid ? getGamePuzzleNum(gid, today) : 0;
  return liveNum > 0 ? pNum !== liveNum : true;
}
