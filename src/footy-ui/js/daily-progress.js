// Shared Daily Progress, UTC Midnight Countdown, and Game Suggestions
import { $id, isSpanishLocale, uiT, _tKey } from './core.js';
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
  return aNew && a.rank === b.rank && a.puzzleNum !== b.puzzleNum
    ? a.puzzleNum - b.puzzleNum
    : a.originalIndex - b.originalIndex;
}

// ────────────────────────────────────────────────────────
// Shared Daily Progress & UTC Midnight Countdown Helper
// ────────────────────────────────────────────────────────
export const FootyDailyProgress = (() => {
  const COMPLETED_STATUSES = new Set(['won', 'partial', 'loss']);
  const NEXT_PRIORITY = {
    unplayed: 1,
    in_progress: 2,
  };

  function getMsUntilUtcMidnight(nowInput) {
    const now =
      nowInput instanceof Date || typeof nowInput === 'number' ? new Date(nowInput) : new Date();
    return Math.max(
      0,
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) - now.getTime()
    );
  }

  function formatUtcCountdown(nowInput) {
    const s = Math.max(0, Math.floor(getMsUntilUtcMidnight(nowInput) / 1000));
    const p = (n) => String(n).padStart(2, '0');
    return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
  }

  function startUtcCountdown(onTick, opts = 1000, onRollover = null) {
    const isObj = opts && typeof opts === 'object';
    const rawMs = isObj ? opts.intervalMs : opts;
    const resolvedInterval = typeof rawMs === 'number' ? rawMs : 1000;
    const rawCb = typeof opts === 'function' ? opts : isObj ? opts.onRollover : onRollover;
    const rolloverCb = typeof rawCb === 'function' ? rawCb : null;

    let lastDateStr = new Date().toISOString().slice(0, 10);
    onTick?.(formatUtcCountdown());
    if (typeof setInterval !== 'function') return () => {};
    const timerId = setInterval(() => {
      const now = new Date();
      const currentDateStr = now.toISOString().slice(0, 10);
      onTick?.(formatUtcCountdown(now));
      if (currentDateStr !== lastDateStr) {
        const prevDateStr = lastDateStr;
        lastDateStr = currentDateStr;
        rolloverCb?.(currentDateStr, prevDateStr);
      }
    }, resolvedInterval);
    timerId?.unref?.();
    return () => {
      if (typeof clearInterval === 'function') clearInterval(timerId);
    };
  }

  const resolveLocale = (opts = {}) => {
    const l = opts.lang || opts.locale;
    return l === 'es' || l === 'en' ? l : isSpanishLocale() ? 'es' : 'en';
  };

  function inferContext(opts = {}) {
    if (opts.context === 'hub' || opts.context === 'game') return opts.context;
    const p = typeof window < 'u' ? String(window.location?.pathname || '') : '';
    return p.includes('/games/')
      ? 'game'
      : /^\/(?:index\.html|es(?:\/(?:index\.html)?)?)?$/.test(p)
        ? 'hub'
        : 'root';
  }

  function extractGameFile(g) {
    if (!g) return '';
    const raw = typeof g === 'string' ? g : g.file || g.link || (g.id ? `${g.id}.html` : '');
    return raw ? String(raw).replace(/^.*\//, '') : '';
  }

  function resolveGameUrl(gameOrFile, opts = {}) {
    const file = extractGameFile(gameOrFile);
    if (!file) return '#';
    const lang = resolveLocale(opts);
    const context = inferContext(opts);
    const leagueSlug =
      opts.league !== undefined
        ? opts.league
        : context === 'game'
          ? getActiveLeagueContext()?.slug || ''
          : '';
    const suffix =
      leagueSlug && !file.includes('?') ? `?league=${encodeURIComponent(leagueSlug)}` : '';
    if (context === 'game') {
      const path = (typeof window < 'u' && window.location?.pathname) || '';
      return `${/^\/(?:es\/ligas|leagues)\//i.test(path) ? `${lang === 'es' ? '/es' : ''}/games/` : ''}${file}${suffix}`;
    }
    if (context === 'hub') return `games/${file}${suffix}`;
    return `${lang === 'es' ? '/es' : '..'}/games/${file}${suffix}`;
  }

  function resolveHubUrl(opts = {}) {
    const lang = resolveLocale(opts);
    if (inferContext(opts) === 'game') {
      return getActiveLeagueContext()?.hubUrl || (lang === 'es' ? '../../es/' : '/');
    }
    return lang === 'es' ? '/es/' : '/';
  }

  function getSnapshot(opts = {}) {
    const lang = resolveLocale(opts);
    const context = inferContext(opts);
    const excludeGameId = opts.excludeGameId || '';
    const leagueCtx = context === 'game' ? getActiveLeagueContext() : null;
    const sourceList = Array.isArray(opts.games) && opts.games.length ? opts.games : GAMES_REGISTRY;
    const liveGames = sourceList.filter(
      (g) =>
        g &&
        g.status !== 'coming_soon' &&
        (!leagueCtx || !leagueCtx.modes || leagueCtx.modes.includes(g.id))
    );
    const statusByGameId = opts.statusByGameId || null;

    const enriched = liveGames.map((game, originalIndex) => {
      let todayStatus =
        statusByGameId?.get?.(game.id) ??
        (statusByGameId && Object.hasOwn(statusByGameId, game.id) ? statusByGameId[game.id] : null);
      if (!todayStatus) {
        try {
          todayStatus = new FootyStorage(
            game.id,
            leagueCtx ? undefined : { dailyOnly: true }
          ).getTodayStatus();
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
        isCompleted: COMPLETED_STATUSES.has(status),
        isNew: isNewGame(game, opts.targetDate),
        isNewBoost: isNewGame(game, opts.targetDate, 7),
        puzzleNum: getGamePuzzleNum(game, opts.targetDate),
        originalIndex,
      };
    });

    const total = enriched.length;
    const completed = enriched.filter((g) => g.isCompleted).length;
    const remaining = Math.max(0, total - completed);
    const nextCandidates = enriched
      .filter((g) => !g.isCompleted && g.id !== excludeGameId)
      .map((g) => ({ ...g, rank: NEXT_PRIORITY[g.status] || 2 }))
      .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : cmpNewOrder(a, b, 'isNewBoost')))
      .slice(0, 3);

    return {
      completed,
      total,
      remaining,
      percent: total > 0 ? Math.round((completed / total) * 100) : 0,
      allCompleted: total > 0 && remaining === 0,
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
  };
})();

export function initGameSuggestions(opts = {}) {
  const container = $id(opts.containerId || 'fa-game-suggestions');
  if (!container) return;

  const currentGame =
    opts.currentGame ||
    container.getAttribute?.('data-current-game') ||
    (typeof window < 'u' ? window.GAME_ID : '') ||
    '';
  const lang = isSpanishLocale() ? 'es' : 'en';
  const snap = FootyDailyProgress.getSnapshot({ context: 'game', lang });
  const homeUrl = FootyDailyProgress.resolveHubUrl({ context: 'game', lang });
  const sectionTitle = uiT('more_daily_challenges', 'MORE DAILY CHALLENGES');
  const backText = uiT('back_to_playmaker', '← Back to Playmaker');
  const newText = uiT('badge_new', 'NEW ✨');
  const statusBadges = {
    won: ['solved', uiT('badge_solved', 'SOLVED ✅')],
    partial: ['partial', uiT('badge_partial', 'PARTIAL ⚡')],
    loss: ['failed', uiT('badge_failed', 'MISSED ❌')],
    in_progress: ['inprogress', uiT('badge_in_progress', 'IN PROGRESS ⏳')],
  };
  const STATUS_PRIORITY = { unplayed: 1, in_progress: 2, won: 3, partial: 4, loss: 5 };

  const otherGames = snap.games
    .filter((g) => g.id !== currentGame)
    .map((g) => ({
      ...GAMES_REGISTRY.find((r) => r.id === g.id),
      ...g,
      rank: STATUS_PRIORITY[g.status] || 1,
    }))
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : cmpNewOrder(a, b)));

  const cardsHtml = otherGames
    .map((game) => {
      const gameTitle = uiT(game.nameKey, game.defaultName);
      const gameTagline = uiT(game.taglineKey, game.defaultTagline);
      const sb = statusBadges[game.status];
      const statusBadge = sb ? `<span class="fa-suggestion-badge-${sb[0]}">${sb[1]}</span>` : '';
      const newBadge = game.isNew
        ? `<span class="fa-suggestion-badge-new fa-new-game-tag">${newText}</span>`
        : '';
      return (
        `<a href="${game.url}" class="fa-suggestion-card" data-game-id="${game.id}" data-status="${game.status}" data-is-new="${!!game.isNew}">` +
        `<div class="fa-suggestion-icon-wrap" style="color: ${game.color}"><span class="material-symbols-outlined fa-suggestion-icon" aria-hidden="true">${game.icon}</span></div>` +
        `<div class="fa-suggestion-content"><div class="fa-suggestion-title-row"><span class="fa-suggestion-title" style="color: ${game.color}">${gameTitle}</span>` +
        `<div class="fa-suggestion-badges">${newBadge}${statusBadge}</div></div><p class="fa-suggestion-tagline">${gameTagline}</p></div></a>`
      );
    })
    .join('');

  const leaguesStripHtml = container.querySelector?.('.fa-suggestions-leagues')?.outerHTML || '';

  container.innerHTML =
    `<section class="fa-suggestions-wrapper"><div class="fa-suggestions-header"><span class="material-symbols-outlined text-sm text-accent" aria-hidden="true">grid_view</span><h3>${sectionTitle}</h3></div>` +
    `<div class="fa-suggestions-grid">${cardsHtml}</div>${leaguesStripHtml}<div class="fa-suggestions-back mt-4 text-center"><a href="${homeUrl}" class="inline-flex items-center justify-center min-w-[24px] min-h-[28px] py-1 px-1.5">${backText}</a></div></section>`;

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
}

export const autoInitSuggestions = () => initGameSuggestions();
