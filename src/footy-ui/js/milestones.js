// Shared Milestone Badge Engine, One-Time Backfill, and Shareable Milestone Card Helpers
import { todayStr, getLocale, getLocalePrefix, uiT, getDisplayPrefs } from './core.js';
import { runtimeState } from './state.js';
import { GAMES_REGISTRY, getActiveDailyGameCount } from './registry.js';
import { computeArcadeStreakMetrics } from './arcade-streak.js';
import { toast } from './notifications.js';
import { trackEvent, isPassAndPlayActive } from './analytics.js';

export const MILESTONES_STORAGE_KEY = 'footy_v2_milestones';

const _MS_UTC_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const _MS_CLUE_GAMES = new Set(['club_connect', 'played_with']);
const _MS_COMPLETED_OUTCOMES = new Set(['win', 'partial', 'loss']);
const _MS_DAILY_GAME_IDS = GAMES_REGISTRY.filter((g) => g && g.status !== 'coming_soon').map(
  (g) => g.id
);

const _msSt = () => runtimeState._st || {};
const _msIsPlainObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));

export const MILESTONE_CATALOG = Object.freeze([
  // Arcade Streak (3, 7, 14, 30, 100 days)
  { id: 'streak_3', category: 'streak', target: 3, accent: 'amber', icon: 'flame', priority: 20 },
  { id: 'streak_7', category: 'streak', target: 7, accent: 'amber', icon: 'flame', priority: 21 },
  { id: 'streak_14', category: 'streak', target: 14, accent: 'amber', icon: 'flame', priority: 22 },
  { id: 'streak_30', category: 'streak', target: 30, accent: 'amber', icon: 'flame', priority: 23 },
  {
    id: 'streak_100',
    category: 'streak',
    target: 100,
    accent: 'amber',
    icon: 'flame',
    priority: 24,
  },
  // Total Wins (10, 25, 50, 100, 250)
  { id: 'wins_10', category: 'wins', target: 10, accent: 'green', icon: 'trophy', priority: 10 },
  { id: 'wins_25', category: 'wins', target: 25, accent: 'green', icon: 'trophy', priority: 11 },
  { id: 'wins_50', category: 'wins', target: 50, accent: 'green', icon: 'trophy', priority: 12 },
  { id: 'wins_100', category: 'wins', target: 100, accent: 'green', icon: 'trophy', priority: 13 },
  { id: 'wins_250', category: 'wins', target: 250, accent: 'green', icon: 'trophy', priority: 14 },
  // Clean Sweep (1, 3, 7, 30 days with all 12 modes completed)
  { id: 'sweep_1', category: 'sweep', target: 1, accent: 'green', icon: 'shield', priority: 30 },
  { id: 'sweep_3', category: 'sweep', target: 3, accent: 'green', icon: 'shield', priority: 31 },
  { id: 'sweep_7', category: 'sweep', target: 7, accent: 'green', icon: 'shield', priority: 32 },
  { id: 'sweep_30', category: 'sweep', target: 30, accent: 'green', icon: 'shield', priority: 33 },
  // Precision Master (5, 15, 50 perfect scores or 1-clue wins)
  {
    id: 'precision_5',
    category: 'precision',
    target: 5,
    accent: 'green',
    icon: 'target',
    priority: 15,
  },
  {
    id: 'precision_15',
    category: 'precision',
    target: 15,
    accent: 'green',
    icon: 'target',
    priority: 16,
  },
  {
    id: 'precision_50',
    category: 'precision',
    target: 50,
    accent: 'green',
    icon: 'target',
    priority: 17,
  },
  // Mode Explorer (win all 12 daily modes)
  {
    id: 'explorer_12',
    category: 'explorer',
    target: _MS_DAILY_GAME_IDS.length || 12,
    accent: 'green',
    icon: 'compass',
    priority: 25,
  },
]);

const _MILESTONE_BY_ID = new Map(MILESTONE_CATALOG.map((b) => [b.id, b]));
const _MS_CATEGORIES = ['streak', 'sweep', 'wins', 'precision', 'explorer'];

const _MS_SVG_PATHS = {
  flame:
    '<path d="M12 2.2c.6 3.1-2.2 5-2.2 8 0 1.4.9 2.5 2.1 2.8-.4-1.3.3-2.6 1.4-3.4.5 2 2.5 3.3 2.5 5.7A5.6 5.6 0 0 1 10.2 21a5.6 5.6 0 0 1-5.6-5.6c0-3.7 3.2-6 4.7-9.6.6-1.3 1.5-2.6 2.7-3.6z" fill="currentColor" opacity="0.22"/><path d="M12 2.2c.6 3.1-2.2 5-2.2 8 0 1.4.9 2.5 2.1 2.8-.4-1.3.3-2.6 1.4-3.4.5 2 2.5 3.3 2.5 5.7A5.6 5.6 0 0 1 10.2 21a5.6 5.6 0 0 1-5.6-5.6c0-3.7 3.2-6 4.7-9.6.6-1.3 1.5-2.6 2.7-3.6z"/>',
  trophy:
    '<path d="M7 4h10v5a5 5 0 0 1-10 0V4z" fill="currentColor" opacity="0.2"/><path d="M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3M12 14v4M8 21h8M10 18h4"/>',
  shield:
    '<path d="M12 3l7 3v5.5c0 4.4-3 8.1-7 9.5-4-1.4-7-5.1-7-9.5V6l7-3z" fill="currentColor" opacity="0.2"/><path d="M12 3l7 3v5.5c0 4.4-3 8.1-7 9.5-4-1.4-7-5.1-7-9.5V6l7-3z"/><path d="M9 12l2 2 4-4"/>',
  target:
    '<circle cx="12" cy="12" r="8.5" fill="currentColor" opacity="0.14"/><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/>',
  compass:
    '<circle cx="12" cy="12" r="9" fill="currentColor" opacity="0.14"/><circle cx="12" cy="12" r="9"/><polygon points="15.8,8.2 13.7,13.7 8.2,15.8 10.3,10.3" fill="currentColor" opacity="0.35"/><polygon points="15.8,8.2 13.7,13.7 8.2,15.8 10.3,10.3"/>',
};

export function getMilestoneIconSvg(icon, size = 22, cls = '') {
  const body = _MS_SVG_PATHS[icon] || _MS_SVG_PATHS.trophy;
  const c = cls ? ` class="${cls}"` : '';
  return `<svg${c} width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

let _lastMilestoneUnlocks = [];

function _isPassAndPlayUrl() {
  if (typeof window === 'undefined') return false;
  return /[?&]mode=pass-and-play(?:&|$)/i.test(String(window.location?.search || ''));
}

function normalizeMilestonesState(raw) {
  const s = _msIsPlainObj(raw) ? raw : {};
  const unlocked = {};
  if (_msIsPlainObj(s.unlocked)) {
    for (const [id, entry] of Object.entries(s.unlocked)) {
      if (!_MILESTONE_BY_ID.has(id) || !_msIsPlainObj(entry)) continue;
      const unlockedAt =
        typeof entry.unlockedAt === 'string' && _MS_UTC_DATE_RE.test(entry.unlockedAt)
          ? entry.unlockedAt
          : todayStr();
      unlocked[id] = {
        unlockedAt,
        ...(entry.backfilled ? { backfilled: true } : {}),
      };
    }
  }
  const sweepSet = new Set();
  if (Array.isArray(s.cleanSweepDates)) {
    for (const d of s.cleanSweepDates) {
      if (typeof d === 'string' && _MS_UTC_DATE_RE.test(d)) sweepSet.add(d);
    }
  }
  return {
    version: 1,
    backfilledAt: typeof s.backfilledAt === 'string' && s.backfilledAt ? s.backfilledAt : null,
    unlocked,
    cleanSweepDates: Array.from(sweepSet).sort(),
  };
}

function _readRawStoredState() {
  const rc = _msSt().readCached;
  if (rc) return rc(MILESTONES_STORAGE_KEY, normalizeMilestonesState)?.d || null;
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(MILESTONES_STORAGE_KEY);
    return raw ? normalizeMilestonesState(JSON.parse(raw)) : null;
  } catch (_) {
    return null;
  }
}

function getMilestonesState() {
  const stored = _readRawStoredState();
  return stored
    ? {
        ...stored,
        unlocked: { ...stored.unlocked },
        cleanSweepDates: [...stored.cleanSweepDates],
      }
    : normalizeMilestonesState(null);
}

function saveMilestonesState(state) {
  const normalized = normalizeMilestonesState(state);
  const wc = _msSt().writeCached;
  if (wc) {
    wc(MILESTONES_STORAGE_KEY, normalized, normalized);
  } else {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(MILESTONES_STORAGE_KEY, JSON.stringify(normalized));
      }
    } catch (_) {}
  }
  return {
    ...normalized,
    unlocked: { ...normalized.unlocked },
    cleanSweepDates: [...normalized.cleanSweepDates],
  };
}

function _readDailyRecordsMap(preSaveRecord) {
  const { readCached: rc, normalizeMain: nm } = _msSt();
  const map = new Map();
  let storage;
  try {
    storage = typeof localStorage !== 'undefined' ? localStorage : null;
  } catch (_) {
    return map;
  }
  if (!storage) return map;
  const overrideId = _msIsPlainObj(preSaveRecord) ? preSaveRecord.gameId : null;
  for (const id of _MS_DAILY_GAME_IDS) {
    if (overrideId && id === overrideId) {
      if (_msIsPlainObj(preSaveRecord.record)) map.set(id, preSaveRecord.record);
      continue;
    }
    const key = `footy_v2_${id}`;
    let rec = null;
    if (rc) {
      rec = rc(key, nm)?.d || null;
    } else {
      try {
        const raw = storage.getItem(key);
        if (raw) rec = JSON.parse(raw);
      } catch (_) {}
    }
    if (rec && _msIsPlainObj(rec)) map.set(id, rec);
  }
  return map;
}

function isPrecisionWinEntry(gameId, entry) {
  if (!_msIsPlainObj(entry) || !entry.won || entry.outcome === 'loss') return false;
  if (_MS_CLUE_GAMES.has(gameId)) {
    if (Number(entry.cluesUsed) === 1) return true;
    const score = Number(entry.score);
    const maxScore = Number(entry.maxScore);
    if (!Number.isFinite(score)) return false;
    const maxS = Number.isFinite(maxScore) && maxScore > 0 ? maxScore : 5;
    const clues = Math.round(gameId === 'played_with' ? maxS + 1 - score : score);
    return clues === 1;
  }
  const score = Number(entry.score);
  const maxScore = Number(entry.maxScore);
  return Number.isFinite(score) && Number.isFinite(maxScore) && maxScore > 0 && score >= maxScore;
}

function computeMilestoneMetrics(referenceDate, opts = {}) {
  const today =
    typeof referenceDate === 'string' && _MS_UTC_DATE_RE.test(referenceDate)
      ? referenceDate
      : referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime())
        ? referenceDate.toISOString().slice(0, 10)
        : todayStr();
  const preSave = _msIsPlainObj(opts?.preSaveRecord) ? opts.preSaveRecord : null;
  const recordsMap = _readDailyRecordsMap(preSave);
  const recordsArr = Array.from(recordsMap.values());
  const streakMetrics = computeArcadeStreakMetrics(recordsArr, today, preSave?.arcadeStreak);

  let totalWins = 0;
  let maxGameBestStreak = 0;
  let precisionWins = 0;
  let explorerModesWon = 0;
  const completedByDate = new Map();
  let latestPlayDate = streakMetrics.lastPlayedDate || null;

  for (const [gameId, rec] of recordsMap.entries()) {
    const wonCount = Math.max(0, Math.floor(Number(rec.won) || 0));
    totalWins += wonCount;
    maxGameBestStreak = Math.max(maxGameBestStreak, Math.floor(Number(rec.bestStreak) || 0));
    let modeWon = wonCount > 0;
    if (
      typeof rec.lastPlayedDate === 'string' &&
      _MS_UTC_DATE_RE.test(rec.lastPlayedDate) &&
      (!latestPlayDate || rec.lastPlayedDate > latestPlayDate)
    ) {
      latestPlayDate = rec.lastPlayedDate;
    }
    const history = _msIsPlainObj(rec.history) ? rec.history : {};
    for (const [histKey, entry] of Object.entries(history)) {
      if (histKey.startsWith('bit_') || !_msIsPlainObj(entry)) continue;
      if (entry.won) modeWon = true;
      if (isPrecisionWinEntry(gameId, entry)) precisionWins++;
      const d = entry.date;
      const isCompleted = Boolean(entry.won) || _MS_COMPLETED_OUTCOMES.has(entry.outcome);
      if (isCompleted && typeof d === 'string' && _MS_UTC_DATE_RE.test(d)) {
        let set = completedByDate.get(d);
        if (!set) {
          set = new Set();
          completedByDate.set(d, set);
        }
        set.add(gameId);
        if (!latestPlayDate || d > latestPlayDate) latestPlayDate = d;
      }
    }
    if (modeWon) explorerModesWon++;
  }

  const totalModes = getActiveDailyGameCount() || _MS_DAILY_GAME_IDS.length || 14;
  const derivedSweepDates = [];
  for (const [dateStr, set] of completedByDate.entries()) {
    if (set.size >= totalModes) derivedSweepDates.push(dateStr);
  }
  derivedSweepDates.sort();

  const bestArcadeStreak = Math.max(
    streakMetrics.bestArcadeStreak || 0,
    streakMetrics.currentArcadeStreak || 0,
    maxGameBestStreak
  );

  return {
    currentArcadeStreak: streakMetrics.currentArcadeStreak || 0,
    bestArcadeStreak,
    totalWins,
    derivedSweepDates,
    precisionWins,
    explorerModesWon,
    totalModes,
    latestPlayDate: latestPlayDate || today,
  };
}

function _categoryValue(category, metrics, sweepCount) {
  switch (category) {
    case 'streak':
      return metrics.bestArcadeStreak;
    case 'wins':
      return metrics.totalWins;
    case 'sweep':
      return sweepCount;
    case 'precision':
      return metrics.precisionWins;
    case 'explorer':
      return metrics.explorerModesWon;
    default:
      return 0;
  }
}

export function ensureMilestonesBackfilled(referenceDate, opts = {}) {
  const existing = _readRawStoredState();
  if (existing && existing.backfilledAt) {
    return {
      ...existing,
      unlocked: { ...existing.unlocked },
      cleanSweepDates: [...existing.cleanSweepDates],
    };
  }

  const today =
    typeof referenceDate === 'string' && _MS_UTC_DATE_RE.test(referenceDate)
      ? referenceDate
      : todayStr();
  const state = existing ? normalizeMilestonesState(existing) : normalizeMilestonesState(null);
  const metrics = computeMilestoneMetrics(today, opts);

  const sweepSet = new Set([...state.cleanSweepDates, ...metrics.derivedSweepDates]);
  state.cleanSweepDates = Array.from(sweepSet).sort();
  const sweepCount = state.cleanSweepDates.length;

  for (const badge of MILESTONE_CATALOG) {
    if (state.unlocked[badge.id]) continue;
    const val = _categoryValue(badge.category, metrics, sweepCount);
    if (val >= badge.target) {
      const earnedDate =
        badge.category === 'sweep' && state.cleanSweepDates[badge.target - 1]
          ? state.cleanSweepDates[badge.target - 1]
          : metrics.latestPlayDate || today;
      state.unlocked[badge.id] = { unlockedAt: earnedDate, backfilled: true };
    }
  }
  state.backfilledAt = new Date().toISOString();
  return saveMilestonesState(state);
}

export function evaluateMilestonesAfterPlay(referenceDate, opts = {}) {
  const isYesterdayRepairArchive = Boolean(opts?.repairedYesterday);
  if (
    (opts?.archiveMode && !isYesterdayRepairArchive) ||
    opts?.isPersistentPack ||
    opts?.passAndPlay ||
    _isPassAndPlayUrl() ||
    isPassAndPlayActive()
  ) {
    return [];
  }
  const today =
    typeof referenceDate === 'string' && _MS_UTC_DATE_RE.test(referenceDate)
      ? referenceDate
      : todayStr();
  const hadStored = Boolean(_readRawStoredState()?.backfilledAt);
  const metrics = computeMilestoneMetrics(today);
  if (isYesterdayRepairArchive && !hadStored) {
    const preBest = opts?.preSaveRecord
      ? computeMilestoneMetrics(today, { preSaveRecord: opts.preSaveRecord }).bestArcadeStreak
      : 0;
    const hasNewStreakMilestone = MILESTONE_CATALOG.some(
      (badge) =>
        badge.category === 'streak' &&
        metrics.bestArcadeStreak >= badge.target &&
        preBest < badge.target
    );
    if (!hasNewStreakMilestone) return [];
  }
  const state = hadStored ? getMilestonesState() : ensureMilestonesBackfilled(today, opts);

  const sweepSet = new Set([...state.cleanSweepDates, ...metrics.derivedSweepDates]);
  const sweepDates = Array.from(sweepSet).sort();
  const sweepChanged = sweepDates.length !== state.cleanSweepDates.length;
  state.cleanSweepDates = sweepDates;
  const sweepCount = sweepDates.length;

  const newlyUnlocked = [];
  for (const badge of MILESTONE_CATALOG) {
    if (state.unlocked[badge.id]) continue;
    if (isYesterdayRepairArchive && badge.category !== 'streak') continue;
    const val = _categoryValue(badge.category, metrics, sweepCount);
    if (val >= badge.target) {
      state.unlocked[badge.id] = { unlockedAt: today };
      newlyUnlocked.push({
        ...badge,
        unlockedAt: today,
        current: val,
        cleanSweepCount: sweepCount,
      });
    }
  }

  if (newlyUnlocked.length > 0 || sweepChanged) {
    saveMilestonesState(state);
  }

  if (newlyUnlocked.length > 0) {
    newlyUnlocked.sort((a, b) => b.priority - a.priority);
    _lastMilestoneUnlocks = newlyUnlocked.map((b) => ({ ...b }));
    const totalUnlocked = Object.keys(state.unlocked).length;
    const gameId = opts?.preSaveRecord?.gameId;
    for (const badge of newlyUnlocked) {
      trackEvent('milestone_unlocked', {
        ...(gameId ? { gameId } : {}),
        target: badge.id,
        total_count: totalUnlocked,
        extraDetails: `category: ${badge.category}`,
      });
    }
  }
  return newlyUnlocked;
}

export function getLastMilestoneUnlocks() {
  return _lastMilestoneUnlocks.map((b) => ({ ...b }));
}

export function consumeLastMilestoneUnlocks() {
  const out = _lastMilestoneUnlocks.map((b) => ({ ...b }));
  _lastMilestoneUnlocks = [];
  return out;
}

export function resetMilestoneRuntimeStateForTest() {
  _lastMilestoneUnlocks = [];
}

const _MONTHS_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const _MONTHS_ES = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
];

const _MONTHS_PT = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
];

function formatMilestoneDate(dateStr, langOrIsEs) {
  if (typeof dateStr !== 'string' || !_MS_UTC_DATE_RE.test(dateStr)) return '';
  const m = Number(dateStr.slice(5, 7)) - 1;
  const d = Number(dateStr.slice(8, 10));
  const lang = typeof langOrIsEs === 'boolean' ? (langOrIsEs ? 'es' : 'en') : getLocale(langOrIsEs);
  const months = lang === 'pt' ? _MONTHS_PT : lang === 'es' ? _MONTHS_ES : _MONTHS_EN;
  return lang === 'en' ? `${months[m] || ''} ${d}` : `${d} ${months[m] || ''}`;
}

export function getMilestoneCopy(badge, opts = {}) {
  const lang = getLocale(opts.lang);
  const pick = (en, es, pt) => (lang === 'pt' ? pt : lang === 'es' ? es : en);
  const def = badge.target == null ? MILESTONE_CATALOG.find((d) => d.id === badge.id) : null;
  const t = badge.target ?? badge.threshold ?? badge.tier ?? def?.target;
  const sweepCount = opts.cleanSweepCount ?? badge.cleanSweepCount ?? 0;

  if (badge.category === 'streak') {
    return {
      title: uiT('m_s', { count: t }, `${t}-Day Streak`),
      criteria: pick(`${t} consecutive days`, `${t} días seguidos`, `${t} dias seguidos`),
      unit: pick('days', 'días', 'dias'),
    };
  }
  if (badge.category === 'wins') {
    return {
      title: uiT('m_w', { count: t }, `${t} Wins`),
      criteria: pick(`${t} daily wins`, `${t} victorias diarias`, `${t} vitórias diárias`),
      unit: pick('wins', 'victorias', 'vitórias'),
    };
  }
  const modeCount = getActiveDailyGameCount() || _MS_DAILY_GAME_IDS.length || 14;
  if (badge.category === 'sweep') {
    const title =
      t === 1 ? uiT('m_sw', 'Clean Sweep') : uiT('m_swn', { count: t }, `Clean Sweep ×${t}`);
    const baseDesc =
      t === 1
        ? pick(
            `All ${modeCount} modes in 1 day`,
            `Los ${modeCount} modos en 1 día`,
            `Todos os ${modeCount} modos em 1 dia`
          )
        : pick(
            `All ${modeCount} modes on ${t} days`,
            `Los ${modeCount} modos en ${t} días`,
            `Todos os ${modeCount} modos em ${t} dias`
          );
    const criteria = t === 1 && sweepCount > 1 ? `${baseDesc} · ${sweepCount}x` : baseDesc;
    return {
      title,
      criteria,
      unit: pick('sweeps', 'plenos', 'gabaritos'),
    };
  }
  if (badge.category === 'precision') {
    return {
      title: uiT('m_p', { count: t }, `Precision ×${t}`),
      criteria: pick(
        `${t} perfect or 1-clue wins`,
        `${t} perfectos o en 1 pista`,
        `${t} perfeitos ou em 1 dica`
      ),
      unit: pick('perfect', 'perfectos', 'perfeitos'),
    };
  }
  return {
    title: uiT('m_ex', 'Mode Explorer'),
    criteria: pick(
      `Won all ${modeCount} daily modes`,
      `Ganaste los ${modeCount} modos diarios`,
      `Venceu todos os ${modeCount} modos diários`
    ),
    unit: pick('modes', 'modos', 'modos'),
  };
}

export function getTrophyShelfData(opts = {}) {
  const lang = getLocale(opts.lang);
  const state = ensureMilestonesBackfilled(opts.referenceDate);
  const metrics = computeMilestoneMetrics(opts.referenceDate);
  const sweepCount = state.cleanSweepDates.length;

  const unlockedCards = [];
  const nextLockedCards = [];
  const allBadges = [];

  for (const cat of _MS_CATEGORIES) {
    const catBadges = MILESTONE_CATALOG.filter((b) => b.category === cat);
    let addedLockedForCat = false;
    for (const badge of catBadges) {
      const record = state.unlocked[badge.id];
      const current = _categoryValue(cat, metrics, sweepCount);
      const copy = getMilestoneCopy(badge, {
        lang,
        cleanSweepCount: sweepCount,
      });
      const percent = Math.min(
        100,
        Math.round((Math.min(current, badge.target) / badge.target) * 100)
      );
      const item = {
        ...badge,
        unlocked: Boolean(record),
        unlockedAt: record?.unlockedAt || null,
        earnedLabel: record
          ? uiT(
              'm_er',
              { date: formatMilestoneDate(record.unlockedAt, lang) },
              `Earned ${formatMilestoneDate(record.unlockedAt, lang)}`
            )
          : '',
        title: copy.title,
        criteria: copy.criteria,
        unit: copy.unit,
        current: Math.min(current, badge.target),
        rawCurrent: current,
        percent,
        progressLabel: `${Math.min(current, badge.target)} / ${badge.target} ${copy.unit}`,
        cleanSweepCount: sweepCount,
      };
      allBadges.push(item);
      if (record) {
        unlockedCards.push(item);
      } else if (!addedLockedForCat) {
        nextLockedCards.push(item);
        addedLockedForCat = true;
      }
    }
  }

  // Show highest unlocked tier per category first, then other unlocked badges, then next locked tiers
  unlockedCards.sort((a, b) => b.priority - a.priority);
  const shelfCards = [...unlockedCards, ...nextLockedCards];

  return {
    unlockedCount: unlockedCards.length,
    totalCount: MILESTONE_CATALOG.length,
    cleanSweepCount: sweepCount,
    cleanSweepDates: state.cleanSweepDates,
    metrics,
    unlockedCards,
    nextLockedCards,
    shelfCards,
    allBadges,
  };
}

let _milestoneRendererPromise = null;
function _loadMilestoneRenderer() {
  if (
    typeof globalThis !== 'undefined' &&
    globalThis.FootyScorecardImage?.renderMilestoneCardCanvas
  ) {
    return Promise.resolve(globalThis.FootyScorecardImage);
  }
  return (_milestoneRendererPromise ??= import('./scorecard-image.js').catch((err) => {
    _milestoneRendererPromise = null;
    throw err;
  }));
}

export async function shareMilestoneCard(badgeOrId, opts = {}) {
  const lang = getLocale(opts.lang);
  const shelf = getTrophyShelfData({ lang });
  const badgeId = typeof badgeOrId === 'string' ? badgeOrId : badgeOrId?.id;
  const resolved =
    shelf.allBadges.find((b) => b.id === badgeId) || (_msIsPlainObj(badgeOrId) ? badgeOrId : null);
  if (!resolved) return { method: 'error', reason: 'not_found' };

  const copy = getMilestoneCopy(resolved, { lang, cleanSweepCount: shelf.cleanSweepCount });
  const cardData = {
    id: resolved.id,
    category: resolved.category,
    icon: resolved.icon,
    accent: resolved.accent,
    title: resolved.title || copy.title,
    criteria: resolved.criteria || copy.criteria,
    earnedLabel:
      resolved.earnedLabel ||
      (resolved.unlockedAt
        ? uiT(
            'm_er',
            { date: formatMilestoneDate(resolved.unlockedAt, lang) },
            `Earned ${formatMilestoneDate(resolved.unlockedAt, lang)}`
          )
        : ''),
    unlockedCount: shelf.unlockedCount,
    totalCount: shelf.totalCount,
    cleanSweepCount: shelf.cleanSweepCount,
    totalDailyModes: getActiveDailyGameCount(),
    lang,
    displayPrefs: opts.displayPrefs || getDisplayPrefs(),
  };

  try {
    const renderer =
      typeof opts.loadRenderer === 'function'
        ? await opts.loadRenderer()
        : await _loadMilestoneRenderer();
    const baseUrl = `https://playmaker.best${getLocalePrefix(lang)}/`;
    const shareUrl = `${baseUrl}?utm_source=milestone_badge&utm_medium=social_share&utm_campaign=${encodeURIComponent(resolved.id)}`;
    const shareText = `🏆 ${
      lang === 'pt'
        ? `Desbloqueei "${cardData.title}" no Playmaker! (${cardData.unlockedCount}/${cardData.totalCount} conquistas)`
        : lang === 'es'
          ? `¡Desbloqueé "${cardData.title}" en Playmaker! (${cardData.unlockedCount}/${cardData.totalCount} logros)`
          : `I unlocked "${cardData.title}" on Playmaker! (${cardData.unlockedCount}/${cardData.totalCount} badges)`
    }\n${shareUrl}`;
    const result = await renderer.renderAndShareMilestoneCard(cardData, {
      filename: `playmaker-badge-${resolved.id}.png`,
      title: `Playmaker · ${cardData.title}`,
      text: shareText,
      canvasFactory: opts.canvasFactory,
      navigatorObj: opts.navigatorObj,
      FileCtor: opts.FileCtor,
      downloadImpl: opts.downloadImpl,
    });
    const shareSurface = opts.shareSurface || 'trophy_shelf';
    const baseTelemetry = {
      target: resolved.id,
      extraDetails: `category: ${resolved.category}`,
      share_surface: shareSurface,
      locale: lang,
    };
    if (result.method === 'cancelled') {
      trackEvent('native_share_cancelled', {
        ...baseTelemetry,
        method: 'cancelled',
      });
    } else if (result.method === 'web_share_image' || result.downloaded !== false) {
      if (result.method !== 'web_share_image') {
        toast(uiT('img_ok', 'PNG saved!'), 'success');
      }
      trackEvent('milestone_badge_share', {
        ...baseTelemetry,
        method: result.method || 'image_download',
      });
    } else {
      toast(uiT('img_err', 'PNG error.'), 'error');
      trackEvent('image_download_failed', {
        ...baseTelemetry,
        method: result.method || 'image_download',
        outcome_reason: 'download_unavailable',
      });
    }
    return result;
  } catch (err) {
    const outcome_reason =
      String(err?.name || 'unknown_error')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 48) || 'unknown_error';
    toast(uiT('img_err', 'PNG error.'), 'error');
    trackEvent('image_error', {
      target: resolved.id,
      extraDetails: `category: ${resolved.category}`,
      method: 'image_error',
      outcome_reason,
      share_surface: opts.shareSurface || 'trophy_shelf',
      locale: lang,
    });
    return { method: 'error', error: err };
  }
}

runtimeState._st = Object.assign(runtimeState._st || {}, {
  m: {
    e: evaluateMilestonesAfterPlay,
    b: ensureMilestonesBackfilled,
  },
});
