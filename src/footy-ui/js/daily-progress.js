// Shared Daily Progress, UTC Midnight Countdown, and Game Suggestions
import { $id, isSpanishLocale, uiT, _tKey } from './core.js';
import { GAMES_REGISTRY, getGamePuzzleNum, isNewGame } from './registry.js';
import { FootyStorage } from './storage.js';
import { getActiveGameMetadata, trackEvent } from './analytics.js';

// ────────────────────────────────────────────────────────
// 7. buildBackInTimeLinks — Generate back-in-time hrefs
// ────────────────────────────────────────────────────────
/**
 * Generates link objects for the modal's "play past puzzles" section.
 * @param {string} gameId    — e.g. "top_transfers"
 * @param {number} maxDays   — how many past days to offer (default 7)
 * @param {FootyStorage} storage
 * @param {number} [currentPuzzleNum] — current puzzle number
 * @returns {Array<{label, href}>}
 */
export function buildBackInTimeLinks(gameId, maxDays, storage, currentPuzzleNum) {
  maxDays = maxDays || 7;
  const isEs = isSpanishLocale();
  const resolvedPuzzleNum =
    typeof currentPuzzleNum === 'number' && currentPuzzleNum > 0
      ? currentPuzzleNum
      : getActiveGameMetadata().puzzleNum;
  const links = [];
  for (let d = 1; d <= maxDays; d++) {
    if (resolvedPuzzleNum > 0) {
      const targetPuzzleNum = resolvedPuzzleNum - d;
      if (targetPuzzleNum < 1) break;
      links.push({
        label: _tKey(
          'puzzle_pill',
          `Puzzle #${targetPuzzleNum}`,
          { num: targetPuzzleNum },
          isEs ? 'es' : 'en'
        ),
        href: `${gameId}_p${targetPuzzleNum}.html`,
        gameId,
        daysAgo: d,
      });
    } else {
      links.push({
        label: d === 1 ? (isEs ? 'Ayer' : 'Yesterday') : isEs ? `Hace ${d} días` : `${d} days ago`,
        href: `${gameId}_d${d}.html`,
        gameId,
        daysAgo: d,
      });
    }
  }
  return links;
}

function getActiveLeagueContext() {
  const lm = typeof window !== 'undefined' && window.FootyLeagueMode;
  const active = lm?.active?.slug ? lm.active : null;
  if (!active) return null;
  const modes = Array.isArray(lm.LEAGUE_MODES?.[active.slug]) ? lm.LEAGUE_MODES[active.slug] : null;
  return { slug: active.slug, hubUrl: active.hubUrl || '', modes };
}

function cmpNewOrder(a, b) {
  if (a.isNew !== b.isNew) return a.isNew ? -1 : 1;
  if (a.isNew && a.rank === b.rank && a.puzzleNum !== b.puzzleNum) {
    return a.puzzleNum - b.puzzleNum;
  }
  return a.originalIndex - b.originalIndex;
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
      nowInput instanceof Date
        ? nowInput
        : typeof nowInput === 'number'
          ? new Date(nowInput)
          : new Date();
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

  function startUtcCountdown(onTick, intervalMs = 1000) {
    onTick?.(formatUtcCountdown());
    if (typeof setInterval !== 'function') return () => {};
    const timerId = setInterval(() => onTick?.(formatUtcCountdown()), intervalMs);
    timerId?.unref?.();
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      if (typeof clearInterval === 'function') clearInterval(timerId);
    };
  }

  const resolveLocale = (opts = {}) =>
    opts.lang === 'es' || opts.locale === 'es'
      ? 'es'
      : opts.lang === 'en' || opts.locale === 'en'
        ? 'en'
        : isSpanishLocale()
          ? 'es'
          : 'en';

  function inferContext(opts = {}) {
    if (opts.context === 'hub' || opts.context === 'game') return opts.context;
    const p = typeof window !== 'undefined' ? String(window.location?.pathname || '') : '';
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
      const path =
        typeof window !== 'undefined' && window.location && window.location.pathname
          ? window.location.pathname
          : '';
      if (/^\/(?:es\/ligas|leagues)\//i.test(path)) {
        return `${lang === 'es' ? `/es/games/${file}` : `/games/${file}`}${suffix}`;
      }
      return `${file}${suffix}`;
    }
    if (context === 'hub') {
      return `games/${file}${suffix}`;
    }
    return `${lang === 'es' ? `/es/games/${file}` : `../games/${file}`}${suffix}`;
  }

  function resolveHubUrl(opts = {}) {
    const lang = resolveLocale(opts);
    if (inferContext(opts) === 'game') {
      return getActiveLeagueContext()?.hubUrl || (lang === 'es' ? '../../es/' : '/');
    }
    return lang === 'es' ? '/es/' : '/';
  }

  function getLocalizedGameTitle(game, lang) {
    if (!game) return '';
    if (lang === 'es' && game.name_es) return game.name_es;
    const fallback = game.defaultName || game.name || game.id || '';
    return game.nameKey ? _tKey(game.nameKey, fallback, {}, lang) : fallback;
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
      let todayStatus = { status: 'unplayed' };
      if (
        statusByGameId &&
        typeof statusByGameId.get === 'function' &&
        statusByGameId.has(game.id)
      ) {
        todayStatus = statusByGameId.get(game.id);
      } else if (statusByGameId && Object.prototype.hasOwnProperty.call(statusByGameId, game.id)) {
        todayStatus = statusByGameId[game.id];
      } else {
        try {
          todayStatus = new FootyStorage(
            game.id,
            leagueCtx ? undefined : { dailyOnly: true }
          ).getTodayStatus();
        } catch (_) {}
      }
      const status = (todayStatus && todayStatus.status) || 'unplayed';
      const isCompleted = COMPLETED_STATUSES.has(status);
      const isNew = isNewGame(game);
      const puzzleNum = getGamePuzzleNum(game);
      const title = getLocalizedGameTitle(game, lang);
      const url = resolveGameUrl(game, { lang, context, league: leagueCtx ? leagueCtx.slug : '' });

      return {
        id: game.id,
        title,
        icon: game.icon || 'sports_soccer',
        color: game.color || game.accentHex || '#39ff14',
        file: extractGameFile(game),
        url,
        status,
        todayStatus,
        isCompleted,
        isNew,
        puzzleNum,
        originalIndex,
      };
    });

    const total = enriched.length;
    const completed = enriched.filter((g) => g.isCompleted).length;
    const remaining = Math.max(0, total - completed);
    const allCompleted = total > 0 && remaining === 0;
    const percent = total > 0 ? Math.round((completed / total) * 100) : 0;

    const candidates = enriched
      .filter((g) => !g.isCompleted && g.id !== excludeGameId)
      .map((g) => ({ ...g, rank: NEXT_PRIORITY[g.status] || 1 }));

    candidates.sort((a, b) =>
      a.isNew !== b.isNew
        ? a.isNew
          ? -1
          : 1
        : a.rank !== b.rank
          ? a.rank - b.rank
          : cmpNewOrder(a, b)
    );

    const nextGame = candidates.length > 0 ? candidates[0] : null;

    return {
      completed,
      total,
      remaining,
      percent,
      allCompleted,
      nextGame,
      games: enriched,
      locale: lang,
      league: leagueCtx ? leagueCtx.slug : '',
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
    (typeof window !== 'undefined' ? window.GAME_ID : '') ||
    '';
  const currentLang = typeof FootyI18n !== 'undefined' ? FootyI18n.getLang() : 'en';
  const lang = isSpanishLocale() || currentLang === 'es' ? 'es' : 'en';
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
        `<a href="${game.url}" class="fa-suggestion-card" data-game-id="${game.id}" data-status="${game.status}" data-is-new="${game.isNew ? 'true' : 'false'}">` +
        `<div class="fa-suggestion-icon-wrap" style="color: ${game.color}"><span class="material-symbols-outlined fa-suggestion-icon" aria-hidden="true">${game.icon}</span></div>` +
        `<div class="fa-suggestion-content"><div class="fa-suggestion-title-row"><span class="fa-suggestion-title" style="color: ${game.color}">${gameTitle}</span>` +
        `<div class="fa-suggestion-badges">${newBadge}${statusBadge}</div></div><p class="fa-suggestion-tagline">${gameTagline}</p></div></a>`
      );
    })
    .join('');

  const existingLeaguesEl = container.querySelector?.('.fa-suggestions-leagues');
  const leaguesStripHtml = existingLeaguesEl ? existingLeaguesEl.outerHTML : '';

  container.innerHTML =
    `<section class="fa-suggestions-wrapper"><div class="fa-suggestions-header"><span class="material-symbols-outlined text-sm text-accent" aria-hidden="true">grid_view</span><h3>${sectionTitle}</h3></div>` +
    `<div class="fa-suggestions-grid">${cardsHtml}</div>${leaguesStripHtml}<div class="fa-suggestions-back"><a href="${homeUrl}">${backText}</a></div></section>`;

  container.querySelectorAll('.fa-suggestion-card').forEach((card, index) => {
    card.addEventListener('click', () => {
      trackEvent('game_suggestion_click', {
        from_game: currentGame,
        to_game: card.getAttribute('data-game-id'),
        target_status: card.getAttribute('data-status') || 'unplayed',
        sort_rank: index + 1,
        locale: currentLang,
      });
    });
  });
}

export function autoInitSuggestions() {
  const el = $id('fa-game-suggestions');
  if (el) {
    initGameSuggestions({ containerId: 'fa-game-suggestions' });
  }
}
