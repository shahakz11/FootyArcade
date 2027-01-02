// Daily rollover banner & game suggestions UI helpers (lazy-loaded on non-game shell pages)
import {
  $el,
  $id,
  ICON_CLOSE,
  escapeStatsHtml,
  faIconSvg,
  getLocale,
  todayStr,
  uiT,
} from './core.js';
import { runtimeState } from './state.js';
import { GAMES_REGISTRY } from './registry.js';
import { trackEvent } from './analytics.js';
import {
  FootyDailyProgress,
  STATUS_PRIORITY,
  cmpNewOrder,
  isLiveDailyGameRoute,
  readStampedPuzzleDate,
  toggleEv,
} from './daily-progress.js';

const _dpWin = () => (typeof window < 'u' ? window : null);
const ICON_REFRESH = 'M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6';
const _dpNoop = () => {};
const B_ID = 'fa-daily-rollover-banner';

let stopDailyRolloverMonitor = null;

export function initDailyRolloverBanner(opts = {}) {
  try {
    stopDailyRolloverMonitor?.();
  } catch (_) {}
  stopDailyRolloverMonitor = null;
  const w = _dpWin();
  if (typeof document > 'u' || !w) return _dpNoop;
  const isOffline = () => w.navigator?.onLine === false;
  const removeBanner = () => {
    const el = $id(B_ID);
    el?.remove ? el.remove() : el?.parentNode?.removeChild?.(el);
  };
  const explicitStamped = readStampedPuzzleDate(opts.puzzleDate);
  const getMain = () => opts.container || document.querySelector?.('main');
  if (!opts.force && (!isLiveDailyGameRoute() || (!explicitStamped && !getMain()))) {
    removeBanner();
    return _dpNoop;
  }

  const stampedDate = explicitStamped || todayStr();
  let dismissedForDate = '';

  const renderBanner = (liveDate) => {
    if ($id(B_ID)) return;
    const b = $el('aside');
    b.id = B_ID;
    b.className = 'fa-rollover-banner';
    b.setAttribute('role', 'status');
    b.setAttribute('aria-live', 'polite');
    b.setAttribute('data-stamped-date', stampedDate);
    b.setAttribute('data-live-date', liveDate);
    b.innerHTML =
      `<div class="fa-rollover-banner-copy"><strong class="fa-rollover-banner-title">${escapeStatsHtml(uiT('rollover_title', "Today's new puzzle is live!"))}</strong><span class="fa-rollover-banner-desc">${escapeStatsHtml(uiT('rollover_desc', "Refresh to play today's daily puzzle."))}</span></div>` +
      `<div class="fa-rollover-banner-actions"><button type="button" id="fa-rollover-refresh-btn" class="fa-rollover-banner-cta">${faIconSvg(ICON_REFRESH, 15, 'shrink-0')}<span>${escapeStatsHtml(uiT('rollover_cta', "Play Today's Puzzle"))}</span></button>` +
      `<button type="button" id="fa-rollover-dismiss-btn" class="fa-rollover-banner-dismiss" aria-label="${escapeStatsHtml(uiT('rollover_dismiss', 'Dismiss'))}">${faIconSvg(ICON_CLOSE, 16, 'shrink-0')}</button></div>`;

    const on = (sel, fn) => toggleEv(b.querySelector?.(sel), 1, 'click', fn);
    on('#fa-rollover-refresh-btn', () => {
      if (isOffline()) return removeBanner();
      trackEvent('daily_rollover_banner_refresh', {
        date_key: stampedDate,
        extraDetails: `stamped_date: ${stampedDate} | live_date: ${liveDate}`,
        locale: getLocale(),
      });
      opts.onRefresh ? opts.onRefresh(liveDate, stampedDate) : w.location?.reload?.();
    });
    on('#fa-rollover-dismiss-btn', () => {
      dismissedForDate = liveDate;
      removeBanner();
    });

    (getMain() || document.body)?.appendChild?.(b);
  };

  const checkRollover = () => {
    if ((!opts.force && !isLiveDailyGameRoute()) || isOffline()) return removeBanner();
    const liveDate = todayStr();
    if (liveDate > stampedDate && dismissedForDate !== liveDate) renderBanner(liveDate);
  };

  checkRollover();

  const unsubscribeRollover = FootyDailyProgress.subscribeRollover(checkRollover, {
    puzzleDate: stampedDate,
  });
  const bindNet = (on) => {
    toggleEv(w, on, 'online', checkRollover);
    toggleEv(w, on, 'offline', removeBanner);
  };
  bindNet(1);

  const stop = () => {
    unsubscribeRollover?.();
    bindNet();
    if (stopDailyRolloverMonitor === stop) stopDailyRolloverMonitor = null;
  };
  return (stopDailyRolloverMonitor = stop);
}

const SUGGESTION_ACCENT_HUE_BY_HEX = {
  '#00f0ff': 'cyan',
  '#059669': 'green',
  '#39ff14': 'green',
  '#f59e0b': 'amber',
  '#a3e635': 'lime',
  '#e879f9': 'fuchsia',
  '#0ea5e9': 'cyan',
  '#38bdf8': 'sky',
  '#f97316': 'orange',
  '#10b981': 'emerald',
  '#c084fc': 'purple',
  '#a855f7': 'purple',
  '#ff6699': 'pink',
  '#ff94b8': 'pink',
  '#ec4899': 'pink',
  '#06b6d4': 'teal',
  '#f43f5e': 'rose',
  '#fb7185': 'rose',
  '#0284c7': 'blue',
  '#a5b4fc': 'indigo',
  '#818cf8': 'indigo',
  '#6366f1': 'indigo',
  '#4338ca': 'indigo',
};

const suggestionAccentClass = (game) => {
  const hue =
    game?.hue ||
    SUGGESTION_ACCENT_HUE_BY_HEX[
      String(game?.color || '')
        .trim()
        .toLowerCase()
    ] ||
    'emerald';
  return `fa-accent-${hue}`;
};

let stopSuggestionsRollover = null;

export function initGameSuggestions(opts = {}) {
  if (typeof document > 'u') return;
  const containerId = opts.containerId || 'fa-game-suggestions';
  const container = $id(containerId);
  if (!container) return;

  const resolvedCurrentGame =
    (typeof opts.currentGame === 'string' && opts.currentGame) ||
    container.getAttribute?.('data-current-game') ||
    _dpWin()?.GAME_ID ||
    '';
  const excludedGame =
    opts.excludeCurrentGame === false || opts.currentGame === null || opts.currentGame === ''
      ? ''
      : resolvedCurrentGame;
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
    .filter((g) => !excludedGame || g.id !== excludedGame)
    .map((g) => ({ ...GAMES_REGISTRY.find((r) => r.id === g.id), ...g }))
    .sort(
      (a, b) =>
        (STATUS_PRIORITY[a.status] || 1) - (STATUS_PRIORITY[b.status] || 1) || cmpNewOrder(a, b)
    );

  const cardsHtml = otherGames
    .map((game) => {
      const sb = statusBadges[game.status];
      const accentClass = suggestionAccentClass(game);
      return (
        `<a href="${game.url}" class="fa-suggestion-card" data-game-id="${game.id}" data-status="${game.status}" data-is-new="${!!game.isNew}">` +
        `<div class="fa-suggestion-icon-wrap ${accentClass}"><span class="material-symbols-outlined fa-suggestion-icon" aria-hidden="true">${game.icon}</span></div>` +
        `<div class="fa-suggestion-content"><div class="fa-suggestion-title-row"><span class="fa-suggestion-title ${accentClass}">${uiT(game.nameKey, game.defaultName)}</span>` +
        `<div class="fa-suggestion-badges">${game.isNew ? `<span class="fa-suggestion-badge-new fa-new-game-tag">${newText}</span>` : ''}${sb ? `<span class="fa-suggestion-badge-${sb[0]}">${sb[1]}</span>` : ''}</div></div><p class="fa-suggestion-tagline">${uiT(game.taglineKey, game.defaultTagline)}</p></div></a>`
      );
    })
    .join('');

  const leaguesStripHtml = container.querySelector?.('.fa-suggestions-leagues')?.outerHTML || '';

  container.innerHTML =
    `<section class="fa-suggestions-wrapper"><div class="fa-suggestions-header"><span class="material-symbols-outlined text-sm text-accent" aria-hidden="true">grid_view</span><h3>${uiT('more_daily_challenges', 'MORE DAILY CHALLENGES')}</h3></div>` +
    `<div class="fa-suggestions-grid">${cardsHtml}</div>${leaguesStripHtml}<div class="fa-suggestions-back mt-4 text-center"><a href="${homeUrl}" class="inline-flex items-center justify-center min-w-[24px] min-h-[28px] py-1 px-1.5">${uiT('back_to_playmaker', '← Back to Playmaker')}</a></div></section>`;

  container.querySelectorAll('.fa-suggestion-card').forEach((card, index) => {
    toggleEv(card, 1, 'click', () => {
      trackEvent('game_suggestion_click', {
        from_game: resolvedCurrentGame,
        to_game: card.getAttribute('data-game-id'),
        target_status: card.getAttribute('data-status') || 'unplayed',
        sort_rank: index + 1,
        locale: lang,
      });
    });
  });

  stopSuggestionsRollover?.();
  stopSuggestionsRollover = FootyDailyProgress.subscribeRollover(() =>
    initGameSuggestions({
      containerId,
      currentGame: isLiveDailyGameRoute() ? null : excludedGame,
    })
  );
}

export function bootDailyProgressUi() {
  initGameSuggestions();
  initDailyRolloverBanner();
}

runtimeState._initRolloverBanner = initDailyRolloverBanner;
