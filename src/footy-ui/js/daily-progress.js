// Shared Daily Progress, UTC Midnight Countdown, and Game Suggestions
import {
  $el,
  $id,
  ICON_CLOSE,
  escapeStatsHtml,
  faIconSvg,
  getLocale,
  getLocalePrefix,
  todayStr,
  uiT,
  _tKey,
} from './core.js';
import { GAMES_REGISTRY, getGamePuzzleNum, isNewGame } from './registry.js';
import { FootyStorage } from './storage.js';
import { trackEvent } from './analytics.js';

function getActiveLeagueContext() {
  const lm = typeof window < 'u' && window.FootyLeagueMode;
  const slug = lm?.active?.slug;
  if (!slug) return null;
  const modes = lm.LEAGUE_MODES?.[slug];
  return { slug, hubUrl: lm.active.hubUrl || '', modes: Array.isArray(modes) ? modes : null };
}

function cmpNewOrder(a, b, key = 'isNew') {
  const aNew = !!a[key];
  if (aNew !== !!b[key]) return aNew ? -1 : 1;
  return aNew && a.puzzleNum !== b.puzzleNum
    ? a.puzzleNum - b.puzzleNum
    : a.originalIndex - b.originalIndex;
}

const STATUS_PRIORITY = { unplayed: 1, in_progress: 2, won: 3, partial: 4, loss: 5 };

// ────────────────────────────────────────────────────────
// Shared Daily Progress & UTC Midnight Countdown Helper
// ────────────────────────────────────────────────────────
export const FootyDailyProgress = (() => {
  const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);

  function getMsUntilUtcMidnight(nowInput) {
    const now =
      nowInput instanceof Date || typeof nowInput === 'number' ? new Date(nowInput) : new Date();
    return Math.max(
      0,
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) - now
    );
  }

  function formatUtcCountdown(nowInput) {
    const s = Math.floor(getMsUntilUtcMidnight(nowInput) / 1000);
    return [s / 3600, (s % 3600) / 60, s % 60].map((n) => String(n | 0).padStart(2, '0')).join(':');
  }

  function startUtcCountdown(onTick, opts = 1000, onRollover = null) {
    const rawMs = opts?.intervalMs ?? opts;
    const rolloverCb = typeof opts === 'function' ? opts : (opts?.onRollover ?? onRollover);

    let lastDateStr = todayStr();
    onTick?.(formatUtcCountdown());
    if (typeof setInterval !== 'function') return () => {};
    const timerId = setInterval(
      () => {
        const now = new Date();
        const cur = utcDay(now);
        onTick?.(formatUtcCountdown(now));
        if (cur !== lastDateStr) {
          const prev = lastDateStr;
          lastDateStr = cur;
          if (typeof rolloverCb === 'function') rolloverCb(cur, prev);
        }
      },
      typeof rawMs === 'number' ? rawMs : 1000
    );
    timerId?.unref?.();
    return () => clearInterval?.(timerId);
  }

  const resolveLocale = (opts = {}) => getLocale(opts.lang || opts.locale);

  const winPath = () => (typeof window < 'u' && String(window.location?.pathname || '')) || '';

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
    if (context === 'game') {
      return `${/^\/(?:[a-z]{2}\/ligas|leagues)\//i.test(winPath()) ? `${prefix}/games/` : ''}${file}${suffix}`;
    }
    return `${prefix}/games/${file}${suffix}`;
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
        lang === 'es' && game.name_es
          ? game.name_es
          : game.nameKey
            ? _tKey(game.nameKey, fallbackTitle, {}, lang)
            : fallbackTitle;
      return {
        id: game.id,
        title,
        icon: game.icon || 'sports_soccer',
        color: game.color || game.accentHex || '#059669',
        file: extractGameFile(game),
        url: resolveGameUrl(game, { lang, context, league: leagueCtx?.slug || '' }),
        status,
        todayStatus: todayStatus || { status },
        isCompleted: (STATUS_PRIORITY[status] || 0) > 2,
        isNew: isNewGame(game, targetDate),
        isNewBoost: isNewGame(game, targetDate, 7),
        puzzleNum: getGamePuzzleNum(game, targetDate),
        originalIndex,
      };
    });

    const total = enriched.length;
    const completed = enriched.filter((g) => g.isCompleted).length;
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
    resolveGameUrl,
    resolveHubUrl,
    initRolloverBanner: (opts) => initDailyRolloverBanner(opts),
  };
})();

const ROLLOVER_ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ICON_REFRESH = 'M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6';
let stopDailyRolloverMonitor = null;

/* global IS_BACK_IN_TIME */
function isLiveDailyGameRoute() {
  if (typeof window > 'u' || typeof document > 'u') return false;
  const loc = window.location || {};
  const pathname = String(loc.pathname || '');
  const search = String(loc.search || '');
  if (!pathname.includes('/games/')) return false;
  if (/_d\d+\.html$/i.test(pathname)) return false;
  if (
    window.IS_BACK_IN_TIME === true ||
    (typeof IS_BACK_IN_TIME < 'u' && IS_BACK_IN_TIME === true)
  ) {
    return false;
  }
  if (window.FootyLeagueMode?.active || /[?&]league=/.test(search)) return false;
  return true;
}

function readStampedPuzzleDate(explicitDate) {
  if (typeof explicitDate === 'string' && ROLLOVER_ISO_DATE_RE.test(explicitDate)) {
    return explicitDate;
  }
  const winDate =
    (typeof window < 'u' && typeof window.PUZZLE_DATE === 'string' && window.PUZZLE_DATE) ||
    (typeof PUZZLE_DATE < 'u' && typeof PUZZLE_DATE === 'string' ? PUZZLE_DATE : '');
  return winDate && ROLLOVER_ISO_DATE_RE.test(winDate) ? winDate : '';
}

export function initDailyRolloverBanner(opts = {}) {
  if (typeof stopDailyRolloverMonitor === 'function') {
    try {
      stopDailyRolloverMonitor();
    } catch (_) {}
    stopDailyRolloverMonitor = null;
  }
  if (typeof document > 'u' || typeof window > 'u') return () => {};
  const explicitStamped = readStampedPuzzleDate(opts.puzzleDate);
  const mainEl = opts.container || document.querySelector?.('main') || null;
  if (!opts.force && (!isLiveDailyGameRoute() || (!explicitStamped && !mainEl))) {
    $id('fa-daily-rollover-banner')?.remove?.();
    return () => {};
  }

  const stampedDate = explicitStamped || todayStr();
  let dismissedForDate = '';

  const removeBanner = () => {
    const existing = $id('fa-daily-rollover-banner');
    if (existing) {
      if (typeof existing.remove === 'function') existing.remove();
      else existing.parentNode?.removeChild?.(existing);
    }
  };

  const renderBanner = (liveDate) => {
    if ($id('fa-daily-rollover-banner')) return;
    const title = uiT('rollover_title', "Today's new puzzle is live!");
    const desc = uiT('rollover_desc', "Refresh to play today's daily puzzle.");
    const ctaLabel = uiT('rollover_cta', "Play Today's Puzzle");
    const dismissAria = uiT('rollover_dismiss', 'Dismiss');

    const banner = $el('aside');
    banner.id = 'fa-daily-rollover-banner';
    banner.className = 'fa-rollover-banner';
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');
    banner.setAttribute('data-stamped-date', stampedDate);
    banner.setAttribute('data-live-date', liveDate);
    banner.innerHTML =
      `<div class="fa-rollover-banner-copy">` +
      `<strong class="fa-rollover-banner-title">${escapeStatsHtml(title)}</strong>` +
      `<span class="fa-rollover-banner-desc">${escapeStatsHtml(desc)}</span>` +
      `</div>` +
      `<div class="fa-rollover-banner-actions">` +
      `<button type="button" id="fa-rollover-refresh-btn" class="fa-rollover-banner-cta">${faIconSvg(ICON_REFRESH, 15, 'shrink-0')}<span>${escapeStatsHtml(ctaLabel)}</span></button>` +
      `<button type="button" id="fa-rollover-dismiss-btn" class="fa-rollover-banner-dismiss" aria-label="${escapeStatsHtml(dismissAria)}">${faIconSvg(ICON_CLOSE, 16, 'shrink-0')}</button>` +
      `</div>`;

    const refreshBtn = banner.querySelector?.('#fa-rollover-refresh-btn');
    refreshBtn?.addEventListener?.('click', () => {
      trackEvent('daily_rollover_banner_refresh', {
        date_key: stampedDate,
        extraDetails: `stamped_date: ${stampedDate} | live_date: ${liveDate}`,
        locale: getLocale(),
      });
      if (typeof opts.onRefresh === 'function') {
        opts.onRefresh(liveDate, stampedDate);
      } else {
        window.location?.reload?.();
      }
    });

    const dismissBtn = banner.querySelector?.('#fa-rollover-dismiss-btn');
    dismissBtn?.addEventListener?.('click', () => {
      dismissedForDate = liveDate;
      removeBanner();
    });

    const mountTarget = opts.container || document.querySelector?.('main') || document.body;
    const suggestionsEl = !opts.container && mountTarget?.querySelector?.('#fa-game-suggestions');
    if (suggestionsEl && suggestionsEl.parentNode === mountTarget && mountTarget?.insertBefore) {
      mountTarget.insertBefore(banner, suggestionsEl);
    } else if (mountTarget?.appendChild) {
      mountTarget.appendChild(banner);
    } else if (mountTarget?.insertBefore) {
      mountTarget.insertBefore(banner, mountTarget.firstChild || null);
    }
  };

  const checkRollover = () => {
    if (!opts.force && !isLiveDailyGameRoute()) {
      removeBanner();
      return false;
    }
    const liveDate = todayStr();
    if (liveDate > stampedDate && dismissedForDate !== liveDate) {
      renderBanner(liveDate);
      return true;
    }
    return false;
  };

  checkRollover();

  const stopCountdown = FootyDailyProgress.startUtcCountdown(
    null,
    typeof opts.intervalMs === 'number' ? opts.intervalMs : 1000,
    () => {
      checkRollover();
    }
  );

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      checkRollover();
    }
  };
  document.addEventListener?.('visibilitychange', onVisibilityChange);

  const stop = () => {
    stopCountdown?.();
    document.removeEventListener?.('visibilitychange', onVisibilityChange);
  };
  stopDailyRolloverMonitor = stop;
  return stop;
}

let stopSuggestionsRollover = null;

export function initGameSuggestions(opts = {}) {
  const containerId = opts.containerId || 'fa-game-suggestions';
  const container = $id(containerId);
  if (!container) return;

  const currentGame =
    opts.currentGame ||
    container.getAttribute?.('data-current-game') ||
    (typeof window < 'u' ? window.GAME_ID : '') ||
    '';
  const lang = getLocale();
  const ctxOpts = { context: 'game', lang };
  const snap = opts.snapshot || FootyDailyProgress.getSnapshot(ctxOpts);
  const homeUrl = FootyDailyProgress.resolveHubUrl(ctxOpts);
  const newText = uiT('badge_new', 'NEW ✨');
  const statusBadges = {
    won: ['solved', uiT('badge_solved', 'SOLVED ✅')],
    partial: ['partial', uiT('badge_partial', 'PARTIAL ⚡')],
    loss: ['failed', uiT('badge_failed', 'MISSED ❌')],
    in_progress: ['inprogress', uiT('badge_in_progress', 'IN PROGRESS ⏳')],
  };

  const otherGames = snap.games
    .filter((g) => g.id !== currentGame)
    .map((g) => ({ ...GAMES_REGISTRY.find((r) => r.id === g.id), ...g }))
    .sort(
      (a, b) =>
        (STATUS_PRIORITY[a.status] || 1) - (STATUS_PRIORITY[b.status] || 1) || cmpNewOrder(a, b)
    );

  const cardsHtml = otherGames
    .map((game) => {
      const sb = statusBadges[game.status];
      return (
        `<a href="${game.url}" class="fa-suggestion-card" data-game-id="${game.id}" data-status="${game.status}" data-is-new="${!!game.isNew}">` +
        `<div class="fa-suggestion-icon-wrap" style="color: ${game.color}"><span class="material-symbols-outlined fa-suggestion-icon" aria-hidden="true">${game.icon}</span></div>` +
        `<div class="fa-suggestion-content"><div class="fa-suggestion-title-row"><span class="fa-suggestion-title" style="color: ${game.color}">${uiT(game.nameKey, game.defaultName)}</span>` +
        `<div class="fa-suggestion-badges">${game.isNew ? `<span class="fa-suggestion-badge-new fa-new-game-tag">${newText}</span>` : ''}${sb ? `<span class="fa-suggestion-badge-${sb[0]}">${sb[1]}</span>` : ''}</div></div><p class="fa-suggestion-tagline">${uiT(game.taglineKey, game.defaultTagline)}</p></div></a>`
      );
    })
    .join('');

  const leaguesStripHtml = container.querySelector?.('.fa-suggestions-leagues')?.outerHTML || '';

  container.innerHTML =
    `<section class="fa-suggestions-wrapper"><div class="fa-suggestions-header"><span class="material-symbols-outlined text-sm text-accent" aria-hidden="true">grid_view</span><h3>${uiT('more_daily_challenges', 'MORE DAILY CHALLENGES')}</h3></div>` +
    `<div class="fa-suggestions-grid">${cardsHtml}</div>${leaguesStripHtml}<div class="fa-suggestions-back mt-4 text-center"><a href="${homeUrl}" class="inline-flex items-center justify-center min-w-[24px] min-h-[28px] py-1 px-1.5">${uiT('back_to_playmaker', '← Back to Playmaker')}</a></div></section>`;

  container.querySelectorAll('.fa-suggestion-card').forEach((card, index) => {
    card.addEventListener('click', () => {
      trackEvent('game_suggestion_click', {
        from_game: currentGame,
        to_game: card.getAttribute('data-game-id'),
        target_status: card.getAttribute('data-status') || 'unplayed',
        sort_rank: index + 1,
        locale: lang,
      });
    });
  });

  stopSuggestionsRollover?.();
  stopSuggestionsRollover = FootyDailyProgress.startUtcCountdown(null, 60000, () =>
    initGameSuggestions({ containerId, currentGame })
  );
}

export const autoInitSuggestions = () => initGameSuggestions();
