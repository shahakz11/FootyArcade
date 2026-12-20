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
    const nextMidnightUtc = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + 1,
      0,
      0,
      0,
      0
    );
    return Math.max(0, nextMidnightUtc - now.getTime());
  }

  function formatUtcCountdown(nowInput) {
    const totalSeconds = Math.max(0, Math.floor(getMsUntilUtcMidnight(nowInput) / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }

  function startUtcCountdown(onTick, intervalMs = 1000) {
    if (typeof onTick === 'function') {
      onTick(formatUtcCountdown());
    }
    if (typeof setInterval !== 'function') {
      return () => {};
    }
    const timerId = setInterval(() => {
      if (typeof onTick === 'function') {
        onTick(formatUtcCountdown());
      }
    }, intervalMs);
    if (timerId && typeof timerId.unref === 'function') {
      timerId.unref();
    }
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      if (typeof clearInterval === 'function') {
        clearInterval(timerId);
      }
    };
  }

  function resolveLocale(opts = {}) {
    if (opts.lang === 'es' || opts.locale === 'es') return 'es';
    if (opts.lang === 'en' || opts.locale === 'en') return 'en';
    const isI18nEs =
      typeof FootyI18n !== 'undefined' &&
      typeof FootyI18n.getLang === 'function' &&
      FootyI18n.getLang() === 'es';
    const isPathEs =
      typeof window !== 'undefined' &&
      window.location &&
      typeof window.location.pathname === 'string' &&
      (window.location.pathname === '/es' ||
        window.location.pathname.startsWith('/es/') ||
        window.location.pathname.includes('/es/'));
    return isI18nEs || isPathEs ? 'es' : 'en';
  }

  function inferContext(opts = {}) {
    if (opts.context === 'hub' || opts.context === 'game') return opts.context;
    const pathname =
      typeof window !== 'undefined' &&
      window.location &&
      typeof window.location.pathname === 'string'
        ? window.location.pathname
        : '';
    if (pathname.includes('/games/')) return 'game';
    if (
      pathname === '/' ||
      pathname === '/index.html' ||
      pathname === '/es' ||
      pathname === '/es/' ||
      pathname === '/es/index.html'
    ) {
      return 'hub';
    }
    return 'root';
  }

  function extractGameFile(gameOrFile) {
    if (!gameOrFile) return '';
    if (typeof gameOrFile === 'string') {
      return gameOrFile.replace(/^.*\//, '');
    }
    if (gameOrFile.file) return String(gameOrFile.file).replace(/^.*\//, '');
    if (gameOrFile.link) return String(gameOrFile.link).replace(/^.*\//, '');
    if (gameOrFile.id) return `${gameOrFile.id}.html`;
    return '';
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
      return `${file}${suffix}`;
    }
    if (context === 'hub') {
      return `games/${file}${suffix}`;
    }
    return `${lang === 'es' ? `/es/games/${file}` : `../games/${file}`}${suffix}`;
  }

  function resolveHubUrl(opts = {}) {
    const lang = resolveLocale(opts);
    const context = inferContext(opts);
    if (context === 'game') {
      const leagueCtx = getActiveLeagueContext();
      if (leagueCtx && leagueCtx.hubUrl) return leagueCtx.hubUrl;
      return lang === 'es' ? '../../es/' : '/';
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
          const storage = new FootyStorage(game.id, { dailyOnly: true });
          todayStatus = storage.getTodayStatus();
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
      .map((g) => Object.assign({}, g, { rank: NEXT_PRIORITY[g.status] || 1 }));

    candidates.sort((a, b) => {
      const newA = a.isNew ? 0 : 1;
      const newB = b.isNew ? 0 : 1;
      if (newA !== newB) return newA - newB;
      if (a.isNew && b.isNew && a.rank === b.rank && a.puzzleNum !== b.puzzleNum) {
        return a.puzzleNum - b.puzzleNum;
      }
      return a.rank - b.rank || a.originalIndex - b.originalIndex;
    });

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
    (typeof container.getAttribute === 'function'
      ? container.getAttribute('data-current-game')
      : '') ||
    (typeof window !== 'undefined' ? window.GAME_ID : '') ||
    '';
  const leagueCtx = getActiveLeagueContext();
  const rawOtherGames = GAMES_REGISTRY.filter(
    (g) => g.id !== currentGame && (!leagueCtx?.modes || leagueCtx.modes.includes(g.id))
  );

  const currentLang = typeof FootyI18n !== 'undefined' ? FootyI18n.getLang() : 'en';
  const isSpanishPath = isSpanishLocale() || currentLang === 'es';
  const homeUrl = leagueCtx?.hubUrl || (isSpanishPath ? '../../es/' : '/');
  const leagueQuery = leagueCtx ? `?league=${encodeURIComponent(leagueCtx.slug)}` : '';
  const sectionTitle = uiT('more_daily_challenges', 'MORE DAILY CHALLENGES');
  const backText = uiT('back_to_playmaker', '← Back to Playmaker');
  const newText = uiT('badge_new', 'NEW ✨');
  const statusBadges = {
    won: ['solved', uiT('badge_solved', 'SOLVED ✅')],
    partial: ['partial', uiT('badge_partial', 'PARTIAL ⚡')],
    loss: ['failed', uiT('badge_failed', 'MISSED ❌')],
    in_progress: ['inprogress', uiT('badge_in_progress', 'IN PROGRESS ⏳')],
  };

  const STATUS_PRIORITY = {
    unplayed: 1,
    in_progress: 2,
    won: 3,
    partial: 4,
    loss: 5,
  };

  const otherGames = rawOtherGames.map((game, originalIndex) => {
    let todayStatus = { status: 'unplayed' };
    try {
      const storage = new FootyStorage(game.id, { dailyOnly: true });
      todayStatus = storage.getTodayStatus();
    } catch (_) {}
    const rank = STATUS_PRIORITY[todayStatus.status] || 1;
    const isNew = isNewGame(game);
    const puzzleNum = getGamePuzzleNum(game);
    return {
      ...game,
      todayStatus,
      rank,
      isNew,
      puzzleNum,
      originalIndex,
    };
  });

  // Sort by daily completion rank first, then boost new games (puzzles #1 to #30) within each rank.
  // Ties break by newer puzzle (lower puzzleNum), then original order.
  otherGames.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    const newA = a.isNew ? 0 : 1;
    const newB = b.isNew ? 0 : 1;
    if (newA !== newB) return newA - newB;
    if (a.isNew && b.isNew && a.puzzleNum !== b.puzzleNum) {
      return a.puzzleNum - b.puzzleNum;
    }
    return a.originalIndex - b.originalIndex;
  });

  let cardsHtml = '';
  otherGames.forEach((game) => {
    const gameTitle = uiT(game.nameKey, game.defaultName);
    const gameTagline = uiT(game.taglineKey, game.defaultTagline);
    const statusKey = game.todayStatus ? game.todayStatus.status : 'unplayed';
    const sb = statusBadges[statusKey];
    const statusBadge = sb ? `<span class="fa-suggestion-badge-${sb[0]}">${sb[1]}</span>` : '';

    const isNew = game.isNew;
    const newBadge = isNew
      ? `<span class="fa-suggestion-badge-new fa-new-game-tag">${newText}</span>`
      : '';

    cardsHtml +=
      `<a href="${game.file}${leagueQuery}" class="fa-suggestion-card" data-game-id="${game.id}" data-status="${statusKey}" data-is-new="${isNew ? 'true' : 'false'}">` +
      `<div class="fa-suggestion-icon-wrap" style="color: ${game.color}"><span class="material-symbols-outlined fa-suggestion-icon" aria-hidden="true">${game.icon}</span></div>` +
      `<div class="fa-suggestion-content"><div class="fa-suggestion-title-row"><span class="fa-suggestion-title" style="color: ${game.color}">${gameTitle}</span>` +
      `<div class="fa-suggestion-badges">${newBadge}${statusBadge}</div></div><p class="fa-suggestion-tagline">${gameTagline}</p></div></a>`;
  });

  container.innerHTML =
    `<section class="fa-suggestions-wrapper"><div class="fa-suggestions-header"><span class="material-symbols-outlined text-sm text-accent" aria-hidden="true">grid_view</span><h3>${sectionTitle}</h3></div>` +
    `<div class="fa-suggestions-grid">${cardsHtml}</div><div class="fa-suggestions-back"><a href="${homeUrl}">${backText}</a></div></section>`;

  const cardLinks = container.querySelectorAll('.fa-suggestion-card');
  cardLinks.forEach((card, index) => {
    card.addEventListener('click', () => {
      const targetGame = card.getAttribute('data-game-id');
      const targetStatus = card.getAttribute('data-status') || 'unplayed';
      trackEvent('game_suggestion_click', {
        from_game: currentGame,
        to_game: targetGame,
        target_status: targetStatus,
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
