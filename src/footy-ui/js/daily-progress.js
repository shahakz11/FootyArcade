// Shared Daily Progress, UTC Midnight Countdown, and Game Suggestions
import { $id, _once, getLocale, getLocalePrefix, todayStr, _tKey } from './core.js';
import { runtimeState } from './state.js';
import { GAMES_REGISTRY, getGamePuzzleNum, isNewGame } from './registry.js';
import { FootyStorage } from './storage.js';
import { parseUtcDate } from './date-utils.js';

const win = () => (typeof window < 'u' ? window : null);

const getActiveLeagueContext = () => {
  const lm = win()?.FootyLeagueMode;
  const slug = lm?.active?.slug;
  const modes = slug && lm.LEAGUE_MODES?.[slug];
  return slug
    ? { slug, hubUrl: lm.active.hubUrl || '', modes: Array.isArray(modes) ? modes : null }
    : null;
};

export const cmpNewOrder = (a, b, k = 'isNew') =>
  !!b[k] - !!a[k] || (a[k] && a.puzzleNum - b.puzzleNum) || a.originalIndex - b.originalIndex;

export const STATUS_PRIORITY = { unplayed: 1, in_progress: 2, won: 3, partial: 4, loss: 5 };

/* global IS_BACK_IN_TIME */
export function isLiveDailyGameRoute() {
  const w = win();
  if (!w || typeof document > 'u') return false;
  const { pathname = '', search = '' } = w.location || {};
  return (
    `${pathname}`.includes('/games/') &&
    !/_[dp]\d+\.html$/i.test(pathname) &&
    w.IS_BACK_IN_TIME !== true &&
    (typeof IS_BACK_IN_TIME > 'u' || IS_BACK_IN_TIME !== true) &&
    !w.FootyLeagueMode?.active &&
    !w.FootyPassAndPlay?.active &&
    !/[?&](?:league=|mode=pass-and-play\b)/i.test(search)
  );
}

export const readStampedPuzzleDate = (d) =>
  [d, win()?.PUZZLE_DATE, typeof PUZZLE_DATE < 'u' && PUZZLE_DATE].find(
    (v) => parseUtcDate(v) !== null
  ) || '';

const noop = () => {};
const isFn = (v) => typeof v === 'function';
export const toggleEv = (t, on, ev, fn) => t?.[`${on ? 'add' : 'remove'}EventListener`]?.(ev, fn);

// ────────────────────────────────────────────────────────
// Shared Daily Progress & UTC Midnight Countdown Helper
// ────────────────────────────────────────────────────────
export const FootyDailyProgress = (() => {
  const toNow = (v) => new Date(v instanceof Date || typeof v === 'number' ? v : Date.now());
  const utcDay = (d) => toNow(d).toISOString().slice(0, 10);
  let bootDate = '';
  const rolloverSubscribers = new Set();
  let activeCountdownCount = 0;
  let lastCountdownSetIntervalRef = null;
  let monitorTimerId = null;
  let monitorSetIntervalRef = null;
  let listenersBound = false;

  const getStampedDate = (explicitDate) =>
    readStampedPuzzleDate(explicitDate) || bootDate || (bootDate = todayStr());

  const hasRolledOver = (explicitDate, nowInput) => utcDay(nowInput) > getStampedDate(explicitDate);

  function notifyEntry(entry, liveDate) {
    if (liveDate <= entry.l) return false;
    const prev = entry.l;
    entry.l = liveDate;
    try {
      entry.c(liveDate, prev, entry.s);
    } catch (_) {}
    return true;
  }

  function checkRollover(nowInput) {
    const liveDate = utcDay(nowInput);
    return [...rolloverSubscribers].reduce((n, e) => notifyEntry(e, liveDate) || n, false);
  }

  const handleVisibilityChange = () => {
    if (typeof document < 'u' && document.visibilityState === 'visible') checkRollover();
  };

  function syncMonitor(clearOnly) {
    const busy =
      clearOnly ||
      (activeCountdownCount > 0 && lastCountdownSetIntervalRef === setInterval) ||
      !rolloverSubscribers.size ||
      typeof setInterval !== 'function';
    if (monitorTimerId !== null && (busy || monitorSetIntervalRef !== setInterval)) {
      clearInterval?.(monitorTimerId);
      monitorTimerId = monitorSetIntervalRef = null;
    }
    if (!busy && monitorTimerId === null) {
      monitorSetIntervalRef = setInterval;
      (monitorTimerId = setInterval(checkRollover, 1000))?.unref?.();
    }
  }

  function setLifecycleListeners(on) {
    if (listenersBound === on) return;
    listenersBound = on;
    if (typeof document < 'u') toggleEv(document, on, 'visibilitychange', handleVisibilityChange);
    toggleEv(win(), on, 'pageshow', checkRollover);
  }

  function subscribeRollover(cb, opts = {}) {
    if (!isFn(cb)) return noop;
    const stampedDate = getStampedDate(opts.puzzleDate);
    const liveDate = todayStr();
    const entry = { c: cb, s: stampedDate, l: opts.immediate ? stampedDate : liveDate };
    rolloverSubscribers.add(entry);
    setLifecycleListeners(true);
    syncMonitor();
    if (opts.immediate) notifyEntry(entry, liveDate);
    return () => {
      if (!rolloverSubscribers.delete(entry) || rolloverSubscribers.size) return;
      syncMonitor(1);
      setLifecycleListeners(false);
    };
  }

  const getMsUntilUtcMidnight = (nowInput) => 864e5 - (+toNow(nowInput) % 864e5);

  function formatUtcCountdown(nowInput) {
    const s = (getMsUntilUtcMidnight(nowInput) / 1e3) | 0;
    return [s / 3600, (s % 3600) / 60, s % 60].map((n) => String(n | 0).padStart(2, '0')).join(':');
  }

  function startUtcCountdown(onTick, opts = 1000, onRollover = null) {
    const rawMs = opts?.intervalMs ?? opts;
    const rolloverCb = isFn(opts) ? opts : (opts?.onRollover ?? onRollover);

    let lastDateStr = todayStr();
    onTick?.(formatUtcCountdown());
    if (typeof setInterval !== 'function') return noop;
    activeCountdownCount++;
    lastCountdownSetIntervalRef = setInterval;
    syncMonitor(1);
    const timerId = setInterval(
      () => {
        const now = Date.now();
        const cur = utcDay(now);
        onTick?.(formatUtcCountdown(now));
        if (cur !== lastDateStr) {
          const prev = lastDateStr;
          lastDateStr = cur;
          if (isFn(rolloverCb)) rolloverCb(cur, prev);
        }
        if (rolloverSubscribers.size) checkRollover(now);
      },
      typeof rawMs === 'number' ? rawMs : 1000
    );
    timerId?.unref?.();
    let stopped;
    return () => {
      if (stopped) return;
      stopped = 1;
      clearInterval?.(timerId);
      activeCountdownCount && activeCountdownCount--;
      syncMonitor();
    };
  }

  const resolveLocale = (opts = {}) => getLocale(opts.lang || opts.locale);

  const winPath = () => String(win()?.location?.pathname || '');

  function inferContext(opts = {}) {
    if (opts.context === 'hub' || opts.context === 'game') return opts.context;
    const p = winPath();
    return p.includes('/games/')
      ? 'game'
      : /^\/(?:index\.html|[a-z]{2}(?:\/(?:index\.html)?)?)?$/i.test(p)
        ? 'hub'
        : 'root';
  }

  const extractGameFile = (g) =>
    g
      ? String(
          typeof g === 'string' ? g : g.file || g.link || (g.id ? `${g.id}.html` : '')
        ).replace(/^.*\//, '')
      : '';

  function resolveGameUrl(gameOrFile, opts = {}) {
    const file = extractGameFile(gameOrFile);
    if (!file) return '#';
    const lang = resolveLocale(opts);
    const prefix = getLocalePrefix(lang);
    const context = inferContext(opts);
    const leagueSlug =
      opts.league ?? (context === 'game' ? getActiveLeagueContext()?.slug || '' : '');
    const suffix =
      leagueSlug && !file.includes('?') ? `?league=${encodeURIComponent(leagueSlug)}` : '';
    const gamesBase =
      context === 'game' && !/^\/(?:[a-z]{2}\/ligas|leagues)\//i.test(winPath())
        ? ''
        : `${prefix}/games/`;
    return `${gamesBase}${file}${suffix}`;
  }

  function resolveHubUrl(opts = {}) {
    const lang = resolveLocale(opts);
    const prefix = getLocalePrefix(lang);
    return inferContext(opts) === 'game'
      ? getActiveLeagueContext()?.hubUrl || (prefix ? `../..${prefix}/` : '/')
      : `${prefix}/`;
  }

  const REGISTRY_BY_ID = new Map(GAMES_REGISTRY.map((g) => [g.id, g]));

  const readMapOrObj = (container, key) =>
    container?.get?.(key) ?? (container && Object.hasOwn(container, key) ? container[key] : null);

  const computeAffinityScore = (stats) => {
    if (!stats || typeof stats !== 'object') return 0;
    const played = Math.max(0, Math.floor(Number(stats.played) || 0));
    const won = Math.max(0, Math.floor(Number(stats.won) || 0));
    const streak = Math.max(0, Math.floor(Number(stats.streak) || 0));
    return played * 2 + won * 3 + streak * 4;
  };

  const resolveDayNumber = (targetDate) => {
    const iso =
      targetDate instanceof Date
        ? utcDay(targetDate)
        : typeof targetDate === 'string' && parseUtcDate(targetDate) !== null
          ? targetDate
          : todayStr();
    const utcMs = parseUtcDate(iso);
    return Math.floor((utcMs !== null ? utcMs : Date.now()) / 864e5);
  };

  function selectNextCandidates(enriched, { excludeGameId, excludedMechanic, dayNum }) {
    const pool = enriched.filter((g) => !g.isCompleted && g.id !== excludeGameId);
    if (!pool.length) return [];

    // Assign deterministic daily rotation order within each friction tier
    // so consecutive UTC days rotate the top cold-start pick and never lock
    // onto static GAMES_REGISTRY order.
    const lowIds = pool.filter((g) => g.friction === 'low').map((g) => g.id);
    const stdIds = pool.filter((g) => g.friction !== 'low').map((g) => g.id);
    const dailyRankById = new Map();
    const assignRotatedRanks = (ids) => {
      const n = ids.length;
      if (!n) return;
      const offset = ((dayNum % n) + n) % n;
      ids.forEach((id, idx) => {
        dailyRankById.set(id, (idx - offset + n) % n);
      });
    };
    assignRotatedRanks(lowIds);
    assignRotatedRanks(stdIds);

    const getTier = (g) => {
      if (g.status === 'in_progress') return 0;
      if (g.isNewBoost) return 1;
      if (g.affinityScore > 0) return 2;
      return 3;
    };

    const baseCompare = (a, b) => {
      const tierDiff = getTier(a) - getTier(b);
      if (tierDiff) return tierDiff;
      const tier = getTier(a);
      if (tier === 0) {
        return (
          !!b.isNewBoost - !!a.isNewBoost ||
          b.affinityScore - a.affinityScore ||
          (dailyRankById.get(a.id) ?? a.originalIndex) -
            (dailyRankById.get(b.id) ?? b.originalIndex)
        );
      }
      if (tier === 1) {
        return (
          a.puzzleNum - b.puzzleNum ||
          b.affinityScore - a.affinityScore ||
          (dailyRankById.get(a.id) ?? a.originalIndex) -
            (dailyRankById.get(b.id) ?? b.originalIndex)
        );
      }
      if (tier === 2) {
        return (
          b.affinityScore - a.affinityScore ||
          (a.friction !== 'low') - (b.friction !== 'low') ||
          (dailyRankById.get(a.id) ?? a.originalIndex) -
            (dailyRankById.get(b.id) ?? b.originalIndex)
        );
      }
      return (
        (a.friction !== 'low') - (b.friction !== 'low') ||
        (dailyRankById.get(a.id) ?? a.originalIndex) - (dailyRankById.get(b.id) ?? b.originalIndex)
      );
    };

    const remaining = pool.slice().sort(baseCompare);
    const picked = [];
    const pickedMechanics = new Set();

    const deriveReason = (cand, usedDiversity) => {
      if (cand.status === 'in_progress') return 'resume';
      if (cand.isNewBoost) return 'new_launch';
      if (cand.affinityScore > 0) return 'affinity';
      if (usedDiversity) return 'diverse_pair';
      return 'daily_rotation';
    };

    while (picked.length < 3 && remaining.length > 0) {
      const top = remaining[0];
      const topTier = getTier(top);
      let chosenIdx = 0;
      let usedDiversity = false;

      if (picked.length === 0) {
        // Primary pick: apply mechanic diversity within the top tier when excludeGameId is present
        // (except resume, where the paused puzzle always wins first).
        if (excludedMechanic && topTier > 0 && top.mechanic === excludedMechanic) {
          const altIdx = remaining.findIndex(
            (g) => getTier(g) === topTier && g.mechanic !== excludedMechanic
          );
          if (altIdx >= 0) {
            chosenIdx = altIdx;
            usedDiversity = true;
          }
        } else if (excludedMechanic && topTier === 3 && top.mechanic !== excludedMechanic) {
          usedDiversity = true;
        }
      } else if (topTier > 0) {
        // Quick picks: prefer a mechanic not yet represented among already-picked candidates
        // within the same tier (or across cold-start standard/low tiers if all picked share one mechanic).
        if (pickedMechanics.has(top.mechanic)) {
          let altIdx = remaining.findIndex(
            (g) =>
              getTier(g) === topTier &&
              g.friction === top.friction &&
              !pickedMechanics.has(g.mechanic)
          );
          if (altIdx < 0 && topTier === 3) {
            altIdx = remaining.findIndex(
              (g) => getTier(g) === topTier && !pickedMechanics.has(g.mechanic)
            );
          }
          if (altIdx >= 0) {
            chosenIdx = altIdx;
            usedDiversity = true;
          }
        }
      }

      const [chosen] = remaining.splice(chosenIdx, 1);
      pickedMechanics.add(chosen.mechanic);
      picked.push({ ...chosen, recReason: deriveReason(chosen, usedDiversity) });
    }

    return picked;
  }

  function getSnapshot(opts = {}) {
    const lang = resolveLocale(opts);
    const context = inferContext(opts);
    const excludeGameId = opts.excludeGameId || '';
    const leagueCtx = context === 'game' ? getActiveLeagueContext() : null;
    const liveGames = (
      Array.isArray(opts.games) && opts.games.length ? opts.games : GAMES_REGISTRY
    ).filter(
      (g) =>
        g && g.status !== 'coming_soon' && (!leagueCtx?.modes || leagueCtx.modes.includes(g.id))
    );
    const statusByGameId = opts.statusByGameId;
    const statsByGameId = opts.statsByGameId;
    const targetDate = opts.targetDate;
    const storageOpts = leagueCtx ? undefined : { dailyOnly: true };

    let completed = 0;
    const enriched = liveGames.map((game, originalIndex) => {
      let todayStatus = readMapOrObj(statusByGameId, game.id);
      let stats = readMapOrObj(statsByGameId, game.id);
      if (!todayStatus || !stats) {
        try {
          const storage = new FootyStorage(game.id, storageOpts);
          if (!todayStatus && !stats && typeof storage.getLobbyState === 'function') {
            const state = storage.getLobbyState();
            todayStatus = state.todayStatus;
            stats = state.stats;
          } else {
            if (!todayStatus) todayStatus = storage.getTodayStatus();
            if (!stats && typeof storage.getStats === 'function') stats = storage.getStats();
          }
        } catch (_) {}
      }
      const regEntry = REGISTRY_BY_ID.get(game.id);
      const mechanic = game.mechanic || regEntry?.mechanic || 'player_search';
      const friction = game.friction || regEntry?.friction || 'standard';
      const status = todayStatus?.status || 'unplayed';
      const fallbackTitle = game.defaultName || game.name || game.id || '';
      const title =
        lang === 'pt' && game.name_pt
          ? game.name_pt
          : lang === 'es' && game.name_es
            ? game.name_es
            : game.nameKey
              ? _tKey(game.nameKey, fallbackTitle, {}, lang)
              : fallbackTitle;
      const isCompleted = (STATUS_PRIORITY[status] || 0) > 2;
      if (isCompleted) completed++;
      return {
        id: game.id,
        title,
        icon: game.icon || 'sports_soccer',
        color: game.color || game.accentHex || '#059669',
        file: extractGameFile(game),
        url: resolveGameUrl(game, { lang, context, league: leagueCtx?.slug || '' }),
        status,
        todayStatus: todayStatus || { status },
        isCompleted,
        isNew: isNewGame(game, targetDate),
        isNewBoost: isNewGame(game, targetDate, 7),
        puzzleNum: getGamePuzzleNum(game, targetDate),
        mechanic,
        friction,
        affinityScore: computeAffinityScore(stats),
        originalIndex,
      };
    });

    const total = enriched.length;
    const remaining = total - completed;
    const excludedEntry = excludeGameId
      ? enriched.find((g) => g.id === excludeGameId) || REGISTRY_BY_ID.get(excludeGameId)
      : null;
    const nextCandidates = selectNextCandidates(enriched, {
      excludeGameId,
      excludedMechanic: excludedEntry?.mechanic || '',
      dayNum: resolveDayNumber(targetDate),
    });

    return {
      completed,
      total,
      remaining,
      percent: total ? Math.round((completed / total) * 100) : 0,
      allCompleted: total > 0 && !remaining,
      nextGame: nextCandidates[0] || null,
      nextCandidates,
      games: enriched,
      locale: lang,
      league: leagueCtx?.slug || '',
    };
  }

  return {
    getSnapshot,
    getMsUntilUtcMidnight,
    formatUtcCountdown,
    startUtcCountdown,
    subscribeRollover,
    checkRollover,
    hasRolledOver,
    isLiveDailyGameRoute,
    resolveGameUrl,
    resolveHubUrl,
    initRolloverBanner: (opts) =>
      runtimeState._initRolloverBanner ? runtimeState._initRolloverBanner(opts) : noop,
  };
})();

const loadDailyProgressUi = _once(() => import('./daily-progress-ui.js'));

export const autoInitSuggestions = () => {
  if ($id('fa-game-suggestions') && globalThis.navigator?.onLine !== false) {
    loadDailyProgressUi().then(
      (m) => m.initGameSuggestions(),
      () => {}
    );
  }
};
