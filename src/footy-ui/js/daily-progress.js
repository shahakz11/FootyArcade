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
    const targetDate = opts.targetDate;
    const storageOpts = leagueCtx ? undefined : { dailyOnly: true };

    let completed = 0;
    const enriched = liveGames.map((game, originalIndex) => {
      let todayStatus =
        statusByGameId?.get?.(game.id) ??
        (statusByGameId && Object.hasOwn(statusByGameId, game.id) ? statusByGameId[game.id] : null);
      if (!todayStatus) {
        try {
          todayStatus = new FootyStorage(game.id, storageOpts).getTodayStatus();
        } catch (_) {}
      }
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
        originalIndex,
      };
    });

    const total = enriched.length;
    const remaining = total - completed;
    const nextCandidates = enriched
      .filter((g) => !g.isCompleted && g.id !== excludeGameId)
      .sort(
        (a, b) =>
          (a.status !== 'unplayed') - (b.status !== 'unplayed') || cmpNewOrder(a, b, 'isNewBoost')
      )
      .slice(0, 3);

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
