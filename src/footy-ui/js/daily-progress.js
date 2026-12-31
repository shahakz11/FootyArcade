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

  const reg = (id) => GAMES_REGISTRY.find((g) => g.id === id);
  const read = (c, k) => c?.get?.(k) ?? (c && Object.hasOwn(c, k) ? c[k] : null);
  const pos = (v) => Math.max(0, Math.floor(+v || 0));
  const affinity = (s) =>
    s && typeof s === 'object' ? pos(s.played) * 2 + pos(s.won) * 3 + pos(s.streak) * 4 : 0;
  const dayNumber = (d) =>
    Math.floor(((typeof d === 'string' ? parseUtcDate(d) : null) ?? +toNow(d)) / 864e5);

  function selectNextCandidates(enriched, excludeGameId, excludedMechanic, dayNum) {
    const rem = enriched.filter((g) => !g.isCompleted && g.id !== excludeGameId);
    if (!rem.length) return [];

    const rank = {};
    for (const low of [1, 0]) {
      const b = rem.filter((g) => (g.friction === 'low') === !!low);
      const n = b.length;
      b.forEach((g, i) => {
        rank[g.id] = (((i - dayNum) % n) + n) % n;
      });
    }

    const tier = (g) =>
      g.status === 'in_progress' ? 0 : g.isNewBoost ? 1 : g.affinityScore > 0 ? 2 : 3;

    rem.sort((a, b) => {
      const t = tier(a);
      return (
        t - tier(b) ||
        (t ? (t === 1 ? a.puzzleNum - b.puzzleNum : 0) : !!b.isNewBoost - !!a.isNewBoost) ||
        b.affinityScore - a.affinityScore ||
        (t > 1 ? (a.friction !== 'low') - (b.friction !== 'low') : 0) ||
        rank[a.id] - rank[b.id]
      );
    });

    const picked = [];
    const seen = (m) => picked.some((p) => p.mechanic === m);
    while (picked.length < 3 && rem.length) {
      const top = rem[0];
      const t = tier(top);
      const findAlt = (fn) => rem.findIndex((g) => tier(g) === t && fn(g));
      let div =
        !picked.length && !!excludedMechanic && t === 3 && top.mechanic !== excludedMechanic;
      const alt =
        t > 0
          ? !picked.length
            ? excludedMechanic && top.mechanic === excludedMechanic
              ? findAlt((g) => g.mechanic !== excludedMechanic)
              : -1
            : seen(top.mechanic)
              ? (findAlt((g) => g.friction === top.friction && !seen(g.mechanic)) + 1 ||
                  (t === 3 ? findAlt((g) => !seen(g.mechanic)) + 1 : 0)) - 1
              : -1
          : -1;
      if (alt >= 0) div = true;
      const [c] = rem.splice(alt >= 0 ? alt : 0, 1);
      picked.push({
        ...c,
        recReason: ['resume', 'new_launch', 'affinity', div ? 'diverse_pair' : 'daily_rotation'][t],
      });
    }

    return picked;
  }

  function getSnapshot(opts = {}) {
    const lang = resolveLocale(opts);
    const context = inferContext(opts);
    const { excludeGameId = '', games, statusByGameId, statsByGameId, targetDate } = opts;
    const leagueCtx = context === 'game' ? getActiveLeagueContext() : null;
    const liveGames = (Array.isArray(games) && games.length ? games : GAMES_REGISTRY).filter(
      (g) =>
        g && g.status !== 'coming_soon' && (!leagueCtx?.modes || leagueCtx.modes.includes(g.id))
    );
    const storageOpts = leagueCtx ? undefined : { dailyOnly: true };

    let completed = 0;
    const enriched = liveGames.map((game, originalIndex) => {
      let todayStatus = read(statusByGameId, game.id);
      let stats = read(statsByGameId, game.id);
      if (!todayStatus || !stats) {
        try {
          const st = new FootyStorage(game.id, storageOpts);
          const ls = !todayStatus && !stats && st.getLobbyState?.();
          todayStatus ||= ls ? ls.todayStatus : st.getTodayStatus();
          stats ||= ls ? ls.stats : st.getStats?.();
        } catch (_) {}
      }
      const regEntry = reg(game.id);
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
        mechanic: game.mechanic || regEntry?.mechanic || 'player_search',
        friction: game.friction || regEntry?.friction || 'standard',
        affinityScore: affinity(stats),
        originalIndex,
      };
    });

    const total = enriched.length;
    const remaining = total - completed;
    const excludedEntry = excludeGameId
      ? enriched.find((g) => g.id === excludeGameId) || reg(excludeGameId)
      : null;
    const nextCandidates = selectNextCandidates(
      enriched,
      excludeGameId,
      excludedEntry?.mechanic || '',
      dayNumber(targetDate)
    );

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
