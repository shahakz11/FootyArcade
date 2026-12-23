/**
 * footy-lobby.js — Playmaker Shared Lobby Module
 *
 * Powers both the English (index.html) and Spanish (es/index.html) lobby pages.
 * Handles game catalog loading with bilingual fallback, status priority sorting,
 * new-game boosting, localized card rendering, and global stats aggregation.
 */

(function (global) {
  'use strict';

  const DEFAULT_LAUNCH_DATE = '2026-07-27';

  const CATEGORIES = [
    'all',
    'transfers',
    'connections',
    'records',
    'logic',
    'two_player',
    'open_challenge',
  ];

  // ── Fallback game list (matches games.json) ──────────────────
  const FALLBACK_GAMES = [
    {
      id: 'top_transfers',
      category: 'transfers',
      name: 'Top Transfers',
      name_es: 'Top Fichajes',
      description:
        'Guess the top 10 record football and soccer signings for a specific club or nationality before your lives run out.',
      description_es:
        'Adivina los fichajes récord para un club o nacionalidad antes de quedarte sin vidas.',
      link: 'games/top_transfers.html',
      link_es: 'es/games/top_transfers.html',
      icon: 'payments',
      accentHex: '#00f0ff',
      initialLives: 5,
      launchDate: '2026-07-27',
      cycleDays: 360,
      supportsPassAndPlay: true,
    },
    {
      id: 'transfer_destination',
      category: 'transfers',
      name: 'Transfer Destination',
      name_es: 'Destino de Fichaje',
      description:
        'Guess the football and soccer career path of a star player step-by-step in reverse chronological order.',
      description_es:
        'Adivina la trayectoria de un futbolista paso a paso en orden cronológico inverso.',
      link: 'games/transfer_destination.html',
      link_es: 'es/games/transfer_destination.html',
      icon: 'alt_route',
      accentHex: '#39ff14',
      initialLives: 5,
      launchDate: '2026-07-27',
      cycleDays: 360,
    },
    {
      id: 'top_scorers',
      category: 'records',
      name: 'Top Scorers',
      name_es: 'Máximos Goleadores',
      description:
        "Guess the top 10 soccer scorers across Europe's top five leagues, UEFA competitions, and post-2012 club-era leaderboards (2012/13–2025/26) before your lives run out.",
      description_es:
        'Adivina los 10 máximos goleadores en las cinco grandes ligas europeas, competiciones UEFA y rankings de clubes desde 2012 (2012/13–2025/26).',
      link: 'games/top_scorers.html',
      link_es: 'es/games/top_scorers.html',
      icon: 'sports_soccer',
      accentHex: '#f59e0b',
      initialLives: 6,
      launchDate: '2026-07-27',
      cycleDays: 360,
      supportsPassAndPlay: true,
    },
    {
      id: 'club_connect',
      category: 'transfers',
      name: 'Club Connect',
      name_es: 'Conexión de Clubes',
      description:
        '5 players. 1 mystery soccer club signed them all. Guess the football club before all players are revealed.',
      description_es:
        '5 jugadores. 1 club los fichó a todos. Adivina el club antes de revelar a todos los futbolistas.',
      link: 'games/club_connect.html',
      link_es: 'es/games/club_connect.html',
      icon: 'hub',
      accentHex: '#e879f9',
      initialLives: 3,
      launchDate: '2026-07-31',
      cycleDays: 360,
    },
    {
      id: 'player_chain',
      category: 'connections',
      name: 'Player Chain',
      name_es: 'Cadena de Jugadores',
      description:
        'Guess the Mystery Player of the Day by naming players who match an expanding chain of career clubs.',
      description_es:
        'Adivina al Jugador Misterioso del Día nombrando futbolistas que conecten la cadena de clubes.',
      link: 'games/player_chain.html',
      link_es: 'es/games/player_chain.html',
      icon: 'link',
      accentHex: '#38bdf8',
      initialLives: 5,
      launchDate: '2026-09-11',
      cycleDays: 360,
    },
    {
      id: 'played_with',
      category: 'connections',
      name: 'Played With',
      name_es: 'Jugó Con',
      description:
        '5 teammates revealed by appearances together from least to most frequent. Guess the mystery player!',
      description_es:
        '5 compañeros revelados por partidos juntos de menor a mayor. ¡Adivina el jugador misterioso!',
      link: 'games/played_with.html',
      link_es: 'es/games/played_with.html',
      icon: 'group',
      accentHex: '#f97316',
      initialLives: 5,
      launchDate: '2026-09-27',
      cycleDays: 365,
    },
    {
      id: 'passport_fc',
      category: 'logic',
      name: 'Passport FC',
      name_es: 'Pasaporte FC',
      description:
        "Complete today's club passport by unlocking 4 progressive nationality stamps — from massive pools to rare 1-player unicorns.",
      description_es:
        'Completa el pasaporte del club desbloqueando 4 sellos progresivos de nacionalidades.',
      link: 'games/passport_fc.html',
      link_es: 'es/games/passport_fc.html',
      icon: 'public',
      accentHex: '#10b981',
      initialLives: 5,
      launchDate: '2026-09-14',
      cycleDays: 360,
      supportsPassAndPlay: true,
    },
    {
      id: 'this_and_that',
      category: 'logic',
      name: 'This & That',
      name_es: 'Esto y Aquello',
      description:
        'Name all players who match BOTH statements — e.g. played for Real Madrid & Bayern Munich, or won the Champions League & played for Chelsea.',
      description_es: 'Nombra todos los jugadores que cumplen AMBAS condiciones simultáneamente.',
      link: 'games/this_and_that.html',
      link_es: 'es/games/this_and_that.html',
      icon: 'join_inner',
      accentHex: '#c084fc',
      initialLives: 5,
      launchDate: '2026-11-02',
      cycleDays: 360,
      supportsPassAndPlay: true,
    },
    {
      id: 'anyone_but',
      category: 'logic',
      name: 'Anyone But',
      name_es: 'Cualquiera Menos',
      description:
        'Guess all players who fit 3 specific criteria EXCEPT for the key player. Solve 3 tables of criteria simultaneously.',
      description_es:
        'Adivina futbolistas que cumplen los criterios excepto para el jugador clave.',
      link: 'games/anyone_but.html',
      link_es: 'es/games/anyone_but.html',
      icon: 'person_off',
      accentHex: '#ff6699',
      initialLives: 5,
      launchDate: '2026-10-31',
      cycleDays: 360,
      supportsPassAndPlay: true,
    },
    {
      id: 'linem_up',
      category: 'records',
      name: "Lin'em Up",
      name_es: 'Once Inicial',
      description:
        'Guess the 6 missing starters (3 per team) from iconic historic football matches.',
      description_es:
        'Adivina los 6 titulares faltantes (3 por equipo) de partidos históricos legendarios.',
      link: 'games/linem_up.html',
      link_es: 'es/games/linem_up.html',
      icon: 'scoreboard',
      accentHex: '#a3e635',
      initialLives: 5,
      launchDate: '2026-11-23',
      cycleDays: 360,
    },
    {
      id: 'teammates',
      category: 'connections',
      name: 'Teammates',
      name_es: 'Compañeros',
      description:
        "Identify 10 teammates of today's star player from their photos and shared clubs — from easiest to hardest.",
      description_es:
        'Identifica a 10 compañeros de la estrella de hoy a partir de sus fotos y clubes compartidos, de más fácil a más difícil.',
      link: 'games/teammates.html',
      link_es: 'es/games/teammates.html',
      icon: 'diversity_3',
      accentHex: '#06b6d4',
      initialLives: 0,
      livesLabel: 'Unlimited (10 rounds)',
      livesLabel_es: 'Sin límite (10 rondas)',
      launchDate: '2026-12-16',
      cycleDays: 365,
    },
    {
      id: 'more_or_less',
      category: 'records',
      name: 'More or Less',
      name_es: 'Más o Menos',
      description:
        'Play our daily football Higher or Lower stats quiz — compare verified career stats across a 10-round sliding chain and predict More or Less with 5 lives.',
      description_es:
        'Juega al quiz diario de fútbol Mayor o Menor: compara estadísticas verificadas en una cadena deslizante de 10 rondas y predice Más o Menos con 5 vidas.',
      link: 'games/more_or_less.html',
      link_es: 'es/games/more_or_less.html',
      icon: 'leaderboard',
      accentHex: '#fb7185',
      initialLives: 5,
      launchDate: '2026-12-19',
      cycleDays: 365,
      supportsPassAndPlay: true,
    },
  ];

  const LOCALE_STRINGS = {
    en: {
      fallbackLog: 'Using fallback game list:',
      renderErrorLog: 'Error rendering games grid:',
      newBadge: 'New',
      playCta: 'PLAY CHALLENGE',
      play2pCta: 'PLAY 2P PASS & PLAY',
      playOcCta: 'CREATE OPEN CHALLENGE',
      badge2pTitle: '2-Player Pass & Play',
      ocCalloutText: 'Share a link & live leaderboard on any puzzle.',
      ocCalloutCta: 'Challenge Friends',
      ocCalloutResetCta: 'Show All',
      comingSoonBadge: 'Coming Soon',
      comingSoonCta: 'IN DEVELOPMENT',
      comingSoonTitle: 'Coming soon — stay tuned!',
      solvedBadge: 'Solved',
      partialBadge: 'Partial',
      missedBadge: 'Missed',
      inProgressBadge: 'In Progress',
      viewResultCta: 'VIEW RESULT',
      continueCta: 'CONTINUE',
      streakText: (n) => `🔥 ${n} streak`,
      filterCategoriesAria: 'Challenge categories',
      categories: {
        all: 'All',
        transfers: 'Transfers',
        connections: 'Connections',
        records: 'Stats & Lineups',
        logic: 'Criteria & Logic',
        two_player: '2-Player',
        open_challenge: 'Open Challenge',
      },
      unplayedOnly: 'Unplayed only',
      showingCount: (shown, total) => `Showing ${shown} of ${total}`,
      emptyTitle: 'No challenges match these filters.',
      emptySubtitle: "You've completed all challenges in this view.",
      resetFilters: 'Reset filters',
      livesMany: (n) => `${n} lives`,
      livesOne: '1 life',
    },
    es: {
      fallbackLog: 'Using fallback Spanish games:',
      renderErrorLog: 'Error rendering Spanish games grid:',
      newBadge: 'Nuevo',
      playCta: 'JUGAR RETO',
      play2pCta: 'JUGAR 2J PASAR Y JUGAR',
      playOcCta: 'CREAR RETO ABIERTO',
      badge2pTitle: '2 Jugadores Pasar y Jugar',
      ocCalloutText: 'Comparte enlace y ranking en vivo en cualquier juego.',
      ocCalloutCta: 'Retar Amigos',
      ocCalloutResetCta: 'Ver Todos',
      comingSoonBadge: 'Próximamente',
      comingSoonCta: 'EN DESARROLLO',
      comingSoonTitle: 'Próximamente disponible',
      solvedBadge: 'Completado',
      partialBadge: 'Parcial',
      missedBadge: 'No superado',
      inProgressBadge: 'En curso',
      viewResultCta: 'VER RESULTADO',
      continueCta: 'CONTINUAR',
      streakText: (n) => `🔥 racha de ${n}`,
      filterCategoriesAria: 'Categorías de retos',
      categories: {
        all: 'Todos',
        transfers: 'Fichajes',
        connections: 'Conexiones',
        records: 'Estadísticas y Onces',
        logic: 'Criterios y Lógica',
        two_player: '2 Jugadores',
        open_challenge: 'Reto Abierto',
      },
      unplayedOnly: 'Solo sin jugar',
      showingCount: (shown, total) => `Mostrando ${shown} de ${total}`,
      emptyTitle: 'No hay retos que coincidan con estos filtros.',
      emptySubtitle: 'Ya completaste todos los retos de esta vista.',
      resetFilters: 'Restablecer filtros',
      livesMany: (n) => `${n} vidas`,
      livesOne: '1 vida',
    },
  };

  const STATUS_PRIORITY = {
    unplayed: 1,
    in_progress: 2,
    won: 3,
    partial: 4,
    loss: 5,
  };

  const ui = () => (typeof FootyUI !== 'undefined' ? FootyUI : null);
  const findFallback = (id) => (id ? FALLBACK_GAMES.find((g) => g.id === id) : null);
  const isCompletedStatus = (s) => s === 'won' || s === 'partial' || s === 'loss';

  function localizeGame(game, lang) {
    const fb = findFallback(game?.id);
    const category = game?.category !== undefined ? game.category : fb?.category;
    const initialLives =
      typeof game?.initialLives === 'number'
        ? game.initialLives
        : typeof fb?.initialLives === 'number'
          ? fb.initialLives
          : undefined;
    const rawLivesLabel =
      lang === 'es'
        ? game?.livesLabel_es || game?.livesLabel || fb?.livesLabel_es || fb?.livesLabel
        : game?.livesLabel || fb?.livesLabel;
    const supportsPassAndPlay =
      typeof game?.supportsPassAndPlay === 'boolean'
        ? game.supportsPassAndPlay
        : Boolean(fb?.supportsPassAndPlay);
    const base = {
      ...game,
      ...(category !== undefined ? { category } : {}),
      ...(initialLives !== undefined ? { initialLives } : {}),
      ...(rawLivesLabel ? { livesLabel: rawLivesLabel } : {}),
      ...(supportsPassAndPlay ? { supportsPassAndPlay: true } : {}),
    };
    return lang !== 'es'
      ? base
      : {
          ...base,
          name: game.name_es || game.name,
          description: game.description_es || game.description,
          link: game.link_es ? game.link_es.replace(/^es\//, '') : game.link,
        };
  }

  function formatCardMeta(game, lang, copy) {
    const c = copy || LOCALE_STRINGS[lang === 'es' ? 'es' : 'en'] || LOCALE_STRINGS.en;
    const parts = [];
    if (game?.category && game.category !== 'all' && CATEGORIES.includes(game.category)) {
      parts.push(
        typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function'
          ? FootyI18n.tr(`lobby_cat_${game.category}`, c.categories[game.category], null, lang)
          : c.categories[game.category]
      );
    }
    if (typeof game?.initialLives === 'number' && game.initialLives > 0) {
      parts.push(
        game.initialLives === 1
          ? typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function'
            ? FootyI18n.tr('lobby_lives_one', c.livesOne, null, lang)
            : c.livesOne
          : typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function'
            ? FootyI18n.tr(
                'lobby_lives_many',
                c.livesMany(game.initialLives),
                { count: game.initialLives },
                lang
              )
            : c.livesMany(game.initialLives)
      );
    } else if (game?.livesLabel) {
      const raw = String(game.livesLabel).trim();
      const m = raw.match(/\(([^)]+)\)/);
      parts.push(m ? m[1].trim() : raw);
    }
    return parts.filter(Boolean).join(' · ');
  }

  let stopDailyStripCountdown = null;
  const UTC_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  function parseUtcDateMs(str) {
    if (!str) return null;
    const p = String(str).split('-').map(Number);
    return p.length === 3 && !p.some(Number.isNaN) ? Date.UTC(p[0], p[1] - 1, p[2]) : null;
  }

  function getLaunchDaysDiff(launchStr, targetDate) {
    const launchUtc = parseUtcDateMs(launchStr);
    if (launchUtc === null) return null;
    let targetUtc;
    if (targetDate instanceof Date) {
      targetUtc = Date.UTC(
        targetDate.getUTCFullYear(),
        targetDate.getUTCMonth(),
        targetDate.getUTCDate()
      );
    } else if (typeof targetDate === 'string' && UTC_DATE_RE.test(targetDate)) {
      targetUtc = parseUtcDateMs(targetDate);
    } else {
      const now = new Date();
      targetUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    }
    return Math.floor((targetUtc - launchUtc) / 86400000);
  }

  function isNewGameFn(game, targetDate) {
    try {
      if (typeof FootyUI !== 'undefined' && typeof FootyUI.isNewGame === 'function') {
        return targetDate !== undefined
          ? FootyUI.isNewGame(game, targetDate)
          : FootyUI.isNewGame(game);
      }
    } catch (_) {}
    if (!game) return false;
    if (typeof game === 'string') {
      const found = findFallback(game);
      return found ? isNewGameFn(found, targetDate) : false;
    }
    if (game.status === 'coming_soon') return false;
    if (typeof game.isNew === 'boolean') return game.isNew;
    if (!game.launchDate && typeof game.puzzleNum === 'number' && game.puzzleNum > 0) {
      return game.puzzleNum >= 1 && game.puzzleNum <= 30;
    }
    const daysDiff = getLaunchDaysDiff(game.launchDate || DEFAULT_LAUNCH_DATE, targetDate);
    return daysDiff !== null && daysDiff >= 0 && daysDiff < 30;
  }

  function getPuzzleNumFn(g, targetDate) {
    try {
      if (typeof FootyUI !== 'undefined' && typeof FootyUI.getGamePuzzleNum === 'function') {
        return targetDate !== undefined
          ? FootyUI.getGamePuzzleNum(g, targetDate)
          : FootyUI.getGamePuzzleNum(g);
      }
    } catch (_) {}
    if (!g) return 0;
    if (typeof g === 'string') {
      const found = findFallback(g);
      return found ? getPuzzleNumFn(found, targetDate) : 0;
    }
    if (typeof g.puzzleNum === 'number' && g.puzzleNum > 0) return g.puzzleNum;
    const daysDiff = getLaunchDaysDiff(g.launchDate || DEFAULT_LAUNCH_DATE, targetDate);
    return daysDiff === null || daysDiff < 0 ? 0 : daysDiff + 1;
  }

  function getUtcTodayStr(referenceDate) {
    if (typeof referenceDate === 'string' && UTC_DATE_RE.test(referenceDate)) return referenceDate;
    const d =
      referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime())
        ? referenceDate
        : new Date();
    return d.toISOString().slice(0, 10);
  }

  function shiftUtcDateStr(dateStr, deltaDays) {
    const ms = parseUtcDateMs(dateStr);
    return ms === null ? '' : new Date(ms + deltaDays * 86400000).toISOString().slice(0, 10);
  }

  function collectPlayedDatesFromRecord(data, dateSet) {
    if (!data || typeof data !== 'object') return;
    if (typeof data.lastPlayedDate === 'string' && UTC_DATE_RE.test(data.lastPlayedDate)) {
      dateSet.add(data.lastPlayedDate);
    }
    if (data.history && typeof data.history === 'object') {
      for (const k of Object.keys(data.history)) {
        if (k.startsWith('bit_')) continue;
        const d = data.history[k]?.date;
        if (typeof d === 'string' && UTC_DATE_RE.test(d)) dateSet.add(d);
      }
    }
  }

  function forEachStatRecord(preloadedStats, fn) {
    if (preloadedStats?.forEach && (preloadedStats.size > 0 || preloadedStats.length > 0)) {
      preloadedStats.forEach(fn);
    } else if (typeof localStorage !== 'undefined' && typeof localStorage.length === 'number') {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (
          !key?.startsWith('footy_v2_') ||
          key.includes('_inprogress') ||
          key.includes('_league_')
        ) {
          continue;
        }
        try {
          fn(JSON.parse(localStorage.getItem(key) || '{}'));
        } catch (_) {}
      }
    }
  }

  function calculateArcadeStreak(preloadedStats, referenceDate) {
    const dates = new Set();
    try {
      forEachStatRecord(preloadedStats, (data) => collectPlayedDatesFromRecord(data, dates));
    } catch (_) {
      return 0;
    }

    const today = getUtcTodayStr(referenceDate);
    const yesterday = shiftUtcDateStr(today, -1);
    let cursor = dates.has(today) ? today : dates.has(yesterday) ? yesterday : null;
    if (!cursor) return 0;

    let streak = 0;
    while (cursor && dates.has(cursor)) {
      streak++;
      cursor = shiftUtcDateStr(cursor, -1);
    }
    return streak;
  }

  function buildDailyScorecardUrl(lang, utmSource) {
    const base = lang === 'es' ? 'https://playmaker.best/es/' : 'https://playmaker.best/';
    return `${base}?utm_source=${encodeURIComponent(utmSource || 'clipboard')}&utm_medium=social_share&utm_campaign=daily_scorecard`;
  }

  function resolveScorecardContext(cfg) {
    const lang = cfg.lang === 'es' ? 'es' : 'en';
    const snapshot = cfg.snapshot ||
      ui()?.FootyDailyProgress?.getSnapshot?.({ context: 'hub', lang }) || {
        completed: 0,
        total: 12,
        games: [],
      };
    const arcadeStreak =
      typeof cfg.arcadeStreak === 'number' ? cfg.arcadeStreak : calculateArcadeStreak();
    return { lang, snapshot, arcadeStreak };
  }

  function buildDailyScorecardText(opts) {
    const cfg = opts || {};
    const { lang, snapshot, arcadeStreak } = resolveScorecardContext(cfg);
    const isEs = lang === 'es';
    const dateStr = getUtcTodayStr(cfg.dateStr);
    const hasTr = typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function';

    const titleFb = isEs ? 'Resumen Diario de Playmaker' : 'Playmaker Daily Scorecard';
    const title = hasTr ? FootyI18n.tr('daily_scorecard_title', titleFb, null, lang) : titleFb;
    const completedFb = `${snapshot.completed}/${snapshot.total} ${isEs ? 'Completados' : 'Completed'}`;
    const completedLine = hasTr
      ? FootyI18n.tr(
          'daily_scorecard_completed',
          completedFb,
          { completed: snapshot.completed, total: snapshot.total },
          lang
        )
      : completedFb;

    const rawGrid = (snapshot.games || [])
      .map((g) => ({ won: '🟩', partial: '🟨', loss: '🟥' })[g?.status] || '⬛')
      .join('');
    const emojiGrid = ui()?.remapEmojiGrid ? ui().remapEmojiGrid(rawGrid) : rawGrid;

    const lines = [`⚽ ${title} · ${dateStr}`, completedLine, emojiGrid];
    if (arcadeStreak > 0) {
      const streakOneFb = isEs ? 'Racha Arcade de 1 día' : '1-day Arcade Streak';
      const streakManyFb = isEs
        ? `Racha Arcade de ${arcadeStreak} días`
        : `${arcadeStreak}-day Arcade Streak`;
      const streakLine =
        arcadeStreak === 1
          ? hasTr
            ? FootyI18n.tr('daily_scorecard_streak_one', streakOneFb, null, lang)
            : streakOneFb
          : hasTr
            ? FootyI18n.tr('daily_scorecard_streak', streakManyFb, { count: arcadeStreak }, lang)
            : streakManyFb;
      lines.push(`🔥 ${streakLine}`);
    }
    if (cfg.includeUrl !== false) {
      lines.push(buildDailyScorecardUrl(lang, cfg.utmSource || 'clipboard'));
    }
    return lines.join('\n');
  }

  function copyScorecardText(text) {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      return Promise.resolve(navigator.clipboard.writeText(text)).then(() => true);
    }
    try {
      if (typeof document !== 'undefined' && document.body && document.createElement) {
        const ta = document.createElement('textarea');
        ta.value = text;
        if (ta.style) ta.style.cssText = 'position:fixed;opacity:0';
        document.body.appendChild(ta);
        ta.select?.();
        const ok = document.execCommand ? Boolean(document.execCommand('copy')) : true;
        ta.remove ? ta.remove() : document.body.removeChild?.(ta);
        return Promise.resolve(ok);
      }
    } catch (_) {}
    return Promise.resolve(false);
  }

  function shareDailyScorecard(opts) {
    const cfg = opts || {};
    const { lang, snapshot, arcadeStreak } = resolveScorecardContext(cfg);
    const isEs = lang === 'es';
    const hasTr = typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function';

    const trackShare = (method, shareChannel, shareUrl) => {
      if (typeof FootyUI !== 'undefined') {
        FootyUI.trackEvent?.('daily_scorecard_share', {
          method,
          shareChannel,
          share_surface: 'lobby_daily_scorecard',
          shareUrl,
          daily_completed: snapshot.completed,
          streak: arcadeStreak,
          locale: lang,
        });
      }
    };

    const copiedFb = isEs
      ? '¡Resumen diario copiado al portapapeles! 📋'
      : 'Daily scorecard copied to clipboard! 📋';
    const copiedMsg = hasTr
      ? FootyI18n.tr('daily_scorecard_copied', copiedFb, null, lang)
      : copiedFb;

    const mkText = (utmSource, includeUrl) =>
      buildDailyScorecardText({
        snapshot,
        arcadeStreak,
        lang,
        dateStr: cfg.dateStr,
        utmSource,
        includeUrl,
      });

    const performClipboardFallback = () => {
      const clipboardUrl = buildDailyScorecardUrl(lang, 'clipboard');
      const text = mkText('clipboard', true);
      return copyScorecardText(text).then((copied) => {
        if (copied) {
          ui()?.toast?.(copiedMsg, 'success');
          trackShare('clipboard', 'clipboard', clipboardUrl);
        }
        return { method: 'clipboard', copied, text };
      });
    };

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      const shareUrl = buildDailyScorecardUrl(lang, 'web_share');
      const shareBody = mkText('web_share', false);
      const shareTitleFb = isEs ? 'Resumen Diario de Playmaker' : 'Playmaker Daily Scorecard';
      const title = hasTr
        ? FootyI18n.tr('daily_scorecard_title', shareTitleFb, null, lang)
        : shareTitleFb;
      return Promise.resolve()
        .then(() => navigator.share({ title, text: shareBody, url: shareUrl }))
        .then(() => {
          trackShare('web_share', 'web_share', shareUrl);
          return { method: 'web_share', text: shareBody, url: shareUrl };
        })
        .catch((err) => {
          if (err?.name === 'AbortError') {
            trackShare('native_share_cancelled', 'web_share', shareUrl);
            return { method: 'cancelled' };
          }
          return performClipboardFallback();
        });
    }

    return performClipboardFallback();
  }

  let _lobbyScorecardPromise = null;
  function resolveScorecardImageUrl() {
    let baseUrl = '';
    if (typeof document !== 'undefined') {
      const scripts = document.querySelectorAll?.('script[src]') || [];
      for (const s of scripts) {
        const src = s.getAttribute?.('src') || s.src || '';
        if (/footy-(?:lobby|shell)(?:\.min)?\.js/i.test(src)) {
          baseUrl = src;
          break;
        }
      }
    }
    if (baseUrl) {
      const replaced = baseUrl.replace(
        /footy-(?:lobby|shell)(?:\.min)?\.js/i,
        'footy-scorecard-image.min.js'
      );
      try {
        return new URL(replaced, global.location?.href || 'https://playmaker.best/').href;
      } catch (_) {
        return replaced;
      }
    }
    const isEsPath = Boolean(global.location?.pathname?.includes('/es/'));
    return isEsPath
      ? '../games/footy-scorecard-image.min.js'
      : 'games/footy-scorecard-image.min.js';
  }

  function loadScorecardImageModule(customLoader) {
    if (typeof customLoader === 'function') return Promise.resolve(customLoader());
    if (global.FootyScorecardImage) return Promise.resolve(global.FootyScorecardImage);
    return (_lobbyScorecardPromise ??= import(resolveScorecardImageUrl()).catch((err) => {
      _lobbyScorecardPromise = null;
      throw err;
    }));
  }

  async function shareDailyScorecardImage(opts) {
    const cfg = opts || {};
    const { lang, snapshot, arcadeStreak } = resolveScorecardContext(cfg);
    const isEs = lang === 'es';
    const dateStr = getUtcTodayStr(cfg.dateStr);
    const hasTr = typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function';
    const shareUrl = buildDailyScorecardUrl(lang, 'image');
    const filename = `playmaker-daily-${dateStr}.png`;

    const trackShare = (method) => {
      if (typeof FootyUI !== 'undefined') {
        FootyUI.trackEvent?.('daily_scorecard_share', {
          method,
          shareChannel: 'image',
          share_surface: 'lobby_daily_scorecard_image',
          shareUrl,
          daily_completed: snapshot.completed,
          streak: arcadeStreak,
          locale: lang,
        });
      }
    };

    try {
      const renderer = await loadScorecardImageModule(cfg.loadRenderer);
      const titleFb = isEs ? 'Resumen Diario de Playmaker' : 'Playmaker Daily Scorecard';
      const title = hasTr ? FootyI18n.tr('daily_scorecard_title', titleFb, null, lang) : titleFb;
      const shareBody = buildDailyScorecardText({
        snapshot,
        arcadeStreak,
        lang,
        dateStr,
        utmSource: 'image',
        includeUrl: true,
      });
      const result = await renderer.renderAndShareDailyScorecard(
        {
          games: snapshot.games || [],
          completed: snapshot.completed,
          total: snapshot.total,
          arcadeStreak,
          dateStr,
          lang,
          displayPrefs: cfg.displayPrefs || ui()?.getDisplayPrefs?.(),
        },
        {
          filename,
          title,
          text: shareBody,
          canvasFactory: cfg.canvasFactory,
          navigatorObj: cfg.navigatorObj,
          FileCtor: cfg.FileCtor,
          downloadImpl: cfg.downloadImpl,
        }
      );

      if (result.method === 'web_share_image') {
        trackShare('web_share_image');
      } else if (result.method === 'cancelled') {
        trackShare('native_share_cancelled');
      } else {
        const savedFb = isEs ? '¡PNG listo!' : 'PNG saved!';
        const savedMsg = hasTr ? FootyI18n.tr('img_ok', savedFb, null, lang) : savedFb;
        ui()?.toast?.(savedMsg, 'success');
        trackShare('image_download');
      }
      return result;
    } catch (err) {
      const errFb = isEs ? 'Error PNG.' : 'PNG error.';
      const errMsg = hasTr ? FootyI18n.tr('img_err', errFb, null, lang) : errFb;
      ui()?.toast?.(errMsg, 'error');
      return { method: 'error', error: err };
    }
  }

  function renderDailyProgressStrip(opts) {
    const cfg = opts || {};
    const lang = cfg.lang === 'es' ? 'es' : 'en';
    const isEs = lang === 'es';
    const strip =
      typeof document !== 'undefined' ? document.getElementById('fa-daily-progress-strip') : null;
    if (!strip) return null;

    if (typeof stopDailyStripCountdown === 'function') {
      try {
        stopDailyStripCountdown();
      } catch (_) {}
      stopDailyStripCountdown = null;
    }

    const progressApi = ui()?.FootyDailyProgress;
    if (!progressApi || typeof progressApi.getSnapshot !== 'function') {
      return null;
    }

    const hasTr = typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function';

    const snapshot = progressApi.getSnapshot({
      games: Array.isArray(cfg.games) && cfg.games.length ? cfg.games : undefined,
      statusByGameId: cfg.statusByGameId || undefined,
      context: 'hub',
      lang,
    });
    const arcadeStreak =
      typeof cfg.arcadeStreak === 'number'
        ? cfg.arcadeStreak
        : calculateArcadeStreak(cfg.statsByGameId);

    const completedFb = `${snapshot.completed} / ${snapshot.total} COMPLETED`;
    const playedFb = `${snapshot.completed} / ${snapshot.total} PLAYED TODAY`;
    const playedLabel = snapshot.allCompleted
      ? hasTr
        ? FootyI18n.tr(
            'daily_progress_completed',
            completedFb,
            { completed: snapshot.completed, total: snapshot.total },
            lang
          )
        : completedFb
      : hasTr
        ? FootyI18n.tr(
            'daily_progress_played',
            playedFb,
            { completed: snapshot.completed, total: snapshot.total },
            lang
          )
        : playedFb;
    const streakOnePillFb = isEs ? 'RACHA DE 1 DÍA' : '1-DAY STREAK';
    const streakManyPillFb = isEs ? `RACHA DE ${arcadeStreak} DÍAS` : `${arcadeStreak}-DAY STREAK`;
    const streakPillHtml =
      arcadeStreak > 0
        ? `<span id="fa-hub-arcade-streak-pill" class="fa-daily-strip-streak">${
            arcadeStreak === 1
              ? hasTr
                ? FootyI18n.tr('daily_streak_pill_one', streakOnePillFb, null, lang)
                : streakOnePillFb
              : hasTr
                ? FootyI18n.tr('daily_streak_pill', streakManyPillFb, { count: arcadeStreak }, lang)
                : streakManyPillFb
          }</span>`
        : '';
    const resetFb = isEs ? 'REINICIO EN' : 'NEXT RESET IN';
    const resetLabel = hasTr ? FootyI18n.tr('daily_reset_in', resetFb, null, lang) : resetFb;
    const initialCountdown = progressApi.formatUtcCountdown();

    const segmentsHtml = snapshot.games
      .map(
        (g) =>
          `<span class="fa-daily-strip-seg fa-daily-strip-seg--${g.status || 'unplayed'}" title="${g.title}"></span>`
      )
      .join('');

    const shareLabelFb = isEs ? 'COMPARTIR RESUMEN' : 'SHARE SCORECARD';
    const shareLabel = hasTr
      ? FootyI18n.tr('daily_share_scorecard_btn', shareLabelFb, null, lang)
      : shareLabelFb;
    const imageLabelFb = isEs ? 'IMAGEN' : 'IMAGE';
    const imageLabel = hasTr ? FootyI18n.tr('img_btn', imageLabelFb, null, lang) : imageLabelFb;
    const downloadSvg =
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>';
    const buildShareBtnHtml = (isPrimary) =>
      `<button id="fa-hub-share-scorecard-btn" type="button" class="fa-daily-strip-share-btn${isPrimary ? ' fa-daily-strip-share-btn--primary' : ''}"><span class="material-symbols-outlined" aria-hidden="true">share</span><span>${shareLabel}</span></button>` +
      `<button id="fa-hub-share-image-btn" type="button" class="fa-daily-strip-share-btn fa-daily-strip-share-image-btn">${downloadSvg}<span>${imageLabel}</span></button>`;

    let actionHtml;
    if (!snapshot.allCompleted && snapshot.nextGame) {
      const nextGame = snapshot.nextGame;
      const playNextFb = `${isEs ? 'SIGUIENTE' : 'PLAY NEXT'}: ${nextGame.title}`;
      const playNextText = hasTr
        ? FootyI18n.tr('play_next_game', playNextFb, { game: nextGame.title }, lang)
        : playNextFb;
      const leftOneFb = isEs ? '1 RESTANTE' : '1 LEFT';
      const leftManyFb = isEs ? `${snapshot.remaining} RESTANTES` : `${snapshot.remaining} LEFT`;
      const leftText =
        snapshot.remaining === 1
          ? hasTr
            ? FootyI18n.tr('daily_left_one', leftOneFb, null, lang)
            : leftOneFb
          : hasTr
            ? FootyI18n.tr('daily_left_count', leftManyFb, { count: snapshot.remaining }, lang)
            : leftManyFb;
      const shareBtnHtml = snapshot.completed > 0 ? buildShareBtnHtml(false) : '';
      actionHtml = `${shareBtnHtml}<a id="fa-hub-next-game-cta" href="${nextGame.url}" class="fa-daily-strip-cta" data-game-id="${nextGame.id}"><span class="fa-daily-strip-cta-title">${playNextText}</span><span class="fa-daily-strip-cta-pill"><span>${leftText}</span><span class="material-symbols-outlined fa-daily-strip-cta-arrow" aria-hidden="true">arrow_forward</span></span></a>`;
    } else {
      const allDoneFb = isEs
        ? `TODOS LOS ${snapshot.total} COMPLETADOS`
        : `ALL ${snapshot.total} COMPLETED`;
      const allDoneBadge = hasTr
        ? FootyI18n.tr('daily_all_done_badge', allDoneFb, { total: snapshot.total }, lang)
        : allDoneFb;
      const shareBtnHtml = snapshot.completed > 0 ? buildShareBtnHtml(true) : '';
      actionHtml = `<div id="fa-hub-all-done-badge" class="fa-daily-strip-done-badge"><span class="material-symbols-outlined" style="font-size:16px" aria-hidden="true">check_circle</span><span>${allDoneBadge}</span></div>${shareBtnHtml}`;
    }

    strip.innerHTML = `<div class="fa-daily-strip-main"><div class="fa-daily-strip-meta"><span class="fa-daily-strip-count-group"><span class="fa-daily-strip-count">${playedLabel}</span>${streakPillHtml}</span><span class="fa-daily-strip-reset"><span class="material-symbols-outlined fa-daily-strip-clock" aria-hidden="true">schedule</span><span>${resetLabel}</span><span id="fa-hub-reset-timer" class="fa-daily-strip-timer">${initialCountdown}</span></span></div><div class="fa-daily-strip-segments" role="progressbar" aria-label="${playedLabel}" aria-valuemin="0" aria-valuemax="${snapshot.total}" aria-valuenow="${snapshot.completed}">${segmentsHtml}</div></div><div class="fa-daily-strip-action">${actionHtml}</div>`;

    strip.classList?.remove?.('hidden');

    const findEl = (id) => strip.querySelector?.(`#${id}`) || document.getElementById(id);
    const timerEl = findEl('fa-hub-reset-timer');
    if (timerEl && progressApi.startUtcCountdown) {
      stopDailyStripCountdown = progressApi.startUtcCountdown((formatted) => {
        timerEl.textContent = formatted;
      });
    }

    const shareBtnEl = findEl('fa-hub-share-scorecard-btn');
    const shareImageBtnEl = findEl('fa-hub-share-image-btn');
    if (snapshot.completed > 0) {
      shareBtnEl?.addEventListener?.('click', () => {
        shareDailyScorecard({ snapshot, arcadeStreak, lang });
      });
      shareImageBtnEl?.addEventListener?.('click', () => {
        if (shareImageBtnEl.disabled) return;
        const defaultHtml = shareImageBtnEl.innerHTML;
        const genFb = isEs ? 'CREANDO...' : 'CREATING...';
        const genLabel = hasTr ? FootyI18n.tr('img_wait', genFb, null, lang) : genFb;
        const savedBtnLabel = isEs ? '¡LISTO!' : 'SAVED!';
        shareImageBtnEl.disabled = true;
        shareImageBtnEl.innerHTML = `${downloadSvg}<span>${genLabel}</span>`;
        Promise.resolve(shareDailyScorecardImage({ snapshot, arcadeStreak, lang }))
          .then((res) => {
            if (res && (res.method === 'image_download' || res.method === 'web_share_image')) {
              shareImageBtnEl.innerHTML = `${downloadSvg}<span>${savedBtnLabel}</span>`;
              setTimeout(() => {
                shareImageBtnEl.innerHTML = defaultHtml;
                shareImageBtnEl.disabled = false;
              }, 1400);
            } else {
              shareImageBtnEl.innerHTML = defaultHtml;
              shareImageBtnEl.disabled = false;
            }
          })
          .catch(() => {
            shareImageBtnEl.innerHTML = defaultHtml;
            shareImageBtnEl.disabled = false;
          });
      });
    }

    const nextCtaEl = findEl('fa-hub-next-game-cta');
    if (snapshot.nextGame) {
      nextCtaEl?.addEventListener?.('click', () => {
        if (typeof FootyUI !== 'undefined') {
          FootyUI.trackEvent?.('next_game_cta_click', {
            from_game: 'lobby',
            to_game: snapshot.nextGame.id,
            daily_completed: snapshot.completed,
            locale: lang,
          });
        }
      });
    }

    return snapshot;
  }

  function getCatalogSignature(games) {
    return JSON.stringify(
      (games || []).map((g) => [
        g.id || '',
        g.category || '',
        g.name || '',
        g.description || '',
        g.link || '',
        g.icon || '',
        g.accentHex || '',
        typeof g.initialLives === 'number' ? g.initialLives : '',
        g.livesLabel || '',
        g.status || '',
        g.launchDate || '',
        typeof g.puzzleNum === 'number' ? g.puzzleNum : '',
        Boolean(g.supportsPassAndPlay),
      ])
    );
  }

  function withQueryMode(href, modeVal, enabled) {
    const raw = String(href || '');
    if (!raw) return raw;
    const hashIdx = raw.indexOf('#');
    const hash = hashIdx >= 0 ? raw.slice(hashIdx) : '';
    const withoutHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
    const queryIdx = withoutHash.indexOf('?');
    const basePath = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
    const params = new URLSearchParams(queryIdx >= 0 ? withoutHash.slice(queryIdx + 1) : '');
    if (enabled) {
      params.set('mode', modeVal);
    } else if (params.get('mode') === modeVal) {
      params.delete('mode');
    }
    const qs = params.toString();
    return `${basePath}${qs ? `?${qs}` : ''}${hash}`;
  }

  function withPassAndPlayMode(href, enabled) {
    return withQueryMode(href, 'pass-and-play', enabled);
  }

  function withOpenChallengeMode(href, enabled) {
    return withQueryMode(href, 'open-challenge', enabled);
  }

  function syncFilterPillsOverflow(filterEl) {
    if (!filterEl) return;
    const nodes = filterEl._faFilterNodes;
    const wrap =
      nodes?.pillsWrap ||
      (typeof filterEl.querySelector === 'function'
        ? filterEl.querySelector('.fa-filter-pills-wrap')
        : null);
    const pills =
      nodes?.pillsEl ||
      (typeof filterEl.querySelector === 'function'
        ? filterEl.querySelector('.fa-filter-pills')
        : null);
    if (!wrap || !pills || !wrap.classList) return;

    const update = () => {
      const remaining =
        (pills.scrollWidth || 0) - (pills.clientWidth || 0) - (pills.scrollLeft || 0);
      const hasOverflow = remaining > 2;
      if (typeof wrap.classList.toggle === 'function') {
        wrap.classList.toggle('has-overflow-right', hasOverflow);
      } else if (hasOverflow) {
        wrap.classList.add('has-overflow-right');
      } else {
        wrap.classList.remove('has-overflow-right');
      }
    };

    const scheduleUpdate = () => {
      if (typeof global !== 'undefined' && typeof global.requestAnimationFrame === 'function') {
        if (filterEl._faOverflowRafId) return;
        filterEl._faOverflowRafId = global.requestAnimationFrame(() => {
          filterEl._faOverflowRafId = 0;
          update();
        });
      } else {
        update();
      }
    };

    filterEl._faSyncFilterOverflow = scheduleUpdate;
    if (!pills._faOverflowScrollBound && typeof pills.addEventListener === 'function') {
      pills._faOverflowScrollBound = true;
      pills.addEventListener(
        'scroll',
        () => {
          if (typeof filterEl._faSyncFilterOverflow === 'function') {
            filterEl._faSyncFilterOverflow();
          }
        },
        { passive: true }
      );
    }
    if (
      !filterEl._faFilterResizeBound &&
      typeof global !== 'undefined' &&
      typeof global.addEventListener === 'function'
    ) {
      filterEl._faFilterResizeBound = true;
      global.addEventListener(
        'resize',
        () => {
          if (typeof filterEl._faSyncFilterOverflow === 'function') {
            filterEl._faSyncFilterOverflow();
          }
        },
        { passive: true }
      );
    }

    scheduleUpdate();
  }

  const chipCls = (cat) =>
    cat === 'two_player'
      ? 'fa-filter-chip fa-filter-chip-2p'
      : cat === 'open_challenge'
        ? 'fa-filter-chip fa-filter-chip-oc'
        : 'fa-filter-chip';

  function mountFilterBar(filterEl) {
    const pillsWrap = document.createElement('div');
    pillsWrap.className = 'fa-filter-pills-wrap';

    const pillsEl = document.createElement('div');
    pillsEl.className = 'fa-filter-pills';
    if (typeof pillsEl.setAttribute === 'function') {
      pillsEl.setAttribute('role', 'group');
    }

    const OC_ICON =
      '<span class="material-symbols-outlined fa-oc-ico" aria-hidden="true">emoji_events</span>';
    const chipsByCat = {};
    const chipLabelsByCat = {};
    CATEGORIES.forEach((cat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = chipCls(cat);
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('type', 'button');
        btn.setAttribute('data-category', cat);
      }
      if (cat === 'two_player' || cat === 'open_challenge') {
        const iconWrap = document.createElement('span');
        iconWrap.className = 'inline-flex items-center';
        if (typeof iconWrap.setAttribute === 'function') {
          iconWrap.setAttribute('aria-hidden', 'true');
        }
        iconWrap.innerHTML =
          cat === 'two_player'
            ? '<svg class="fa-filter-chip-2p-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M17 20h5v-2a3 3 0 0 0-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 0 1 5.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 0 1 9.288 0M15 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"/></svg>'
            : OC_ICON;
        const labelEl = document.createElement('span');
        btn.appendChild(iconWrap);
        btn.appendChild(labelEl);
        chipLabelsByCat[cat] = labelEl;
      } else {
        chipLabelsByCat[cat] = btn;
      }
      pillsEl.appendChild(btn);
      chipsByCat[cat] = btn;
    });

    const cueEl = document.createElement('span');
    cueEl.className = 'fa-filter-pills-cue';
    if (typeof cueEl.setAttribute === 'function') {
      cueEl.setAttribute('aria-hidden', 'true');
    }
    cueEl.innerHTML =
      '<svg class="fa-filter-pills-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m9 18 6-6-6-6"/></svg>';

    pillsWrap.appendChild(pillsEl);
    pillsWrap.appendChild(cueEl);

    const metaEl = document.createElement('div');
    metaEl.className = 'fa-filter-meta';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'fa-filter-toggle';
    if (typeof toggleBtn.setAttribute === 'function') {
      toggleBtn.setAttribute('type', 'button');
      toggleBtn.setAttribute('data-filter-unplayed', 'true');
    }

    const checkIcon = document.createElement('span');
    checkIcon.className = 'material-symbols-outlined fa-filter-check';
    if (typeof checkIcon.setAttribute === 'function') {
      checkIcon.setAttribute('aria-hidden', 'true');
    }
    checkIcon.textContent = 'check';

    const toggleLabelEl = document.createElement('span');
    toggleBtn.appendChild(checkIcon);
    toggleBtn.appendChild(toggleLabelEl);

    const countEl = document.createElement('span');
    countEl.className = 'fa-filter-count';
    if (typeof countEl.setAttribute === 'function') {
      countEl.setAttribute('aria-live', 'polite');
    }

    metaEl.appendChild(toggleBtn);
    metaEl.appendChild(countEl);

    const ocCalloutEl = document.createElement('div');
    ocCalloutEl.id = 'fa-lobby-oc-callout';
    ocCalloutEl.className =
      'flex items-center flex-wrap justify-between gap-3 rounded-xl px-3.5 py-2.5';
    ocCalloutEl.innerHTML = `<div class="flex items-center flex-wrap gap-2"><span class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold uppercase">${OC_ICON}<b></b></span><span class="text-xs"></span></div><button type="button" class="fa-filter-chip fa-filter-chip-oc" data-oc-callout-toggle="true"></button>`;
    const ocBadgeLabel = ocCalloutEl.querySelector?.('b') || null;
    const ocDescEl = ocCalloutEl.querySelector?.('div>span:last-child') || null;
    const ocActionBtn = ocCalloutEl.querySelector?.('button') || null;

    filterEl.innerHTML = '';
    filterEl.appendChild(pillsWrap);
    filterEl.appendChild(metaEl);
    filterEl.appendChild(ocCalloutEl);

    const nodes = {
      pillsWrap,
      pillsEl,
      chipsByCat,
      chipLabelsByCat,
      toggleBtn,
      toggleLabelEl,
      countEl,
      ocCalloutEl,
      ocBadgeLabel,
      ocDescEl,
      ocActionBtn,
    };
    filterEl._faFilterNodes = nodes;
    return nodes;
  }

  function setButtonActiveState(btn, baseClass, active) {
    const nextClass = active ? `${baseClass} is-active` : baseClass;
    const nextPressed = active ? 'true' : 'false';
    if (btn.className !== nextClass) {
      btn.className = nextClass;
      if (btn.classList) {
        if (active) btn.classList.add('is-active');
        else btn.classList.remove('is-active');
      }
    }
    if (
      typeof btn.setAttribute === 'function' &&
      (typeof btn.getAttribute !== 'function' || btn.getAttribute('aria-pressed') !== nextPressed)
    ) {
      btn.setAttribute('aria-pressed', nextPressed);
    }
  }

  function renderFilterBar({
    filterEl,
    lang,
    copy,
    activeCategory,
    unplayedOnly,
    shownCount,
    totalCount,
  }) {
    if (!filterEl) return;
    let nodes = filterEl._faFilterNodes;
    const isMounted =
      nodes &&
      nodes.pillsWrap &&
      (typeof filterEl.contains === 'function'
        ? filterEl.contains(nodes.pillsWrap)
        : Array.isArray(filterEl.children)
          ? filterEl.children.includes(nodes.pillsWrap)
          : true);
    if (!isMounted) {
      nodes = mountFilterBar(filterEl);
    }
    const langChanged = nodes.lang !== lang;
    nodes.lang = lang;

    const hasTr = typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function';
    const catAria = hasTr
      ? FootyI18n.tr('lobby_filter_categories_aria', copy.filterCategoriesAria, null, lang)
      : copy.filterCategoriesAria;
    if (
      typeof nodes.pillsEl.setAttribute === 'function' &&
      (typeof nodes.pillsEl.getAttribute !== 'function' ||
        nodes.pillsEl.getAttribute('aria-label') !== catAria)
    ) {
      nodes.pillsEl.setAttribute('aria-label', catAria);
    }

    CATEGORIES.forEach((cat) => {
      const btn = nodes.chipsByCat[cat];
      if (!btn) return;
      const active = activeCategory === cat;
      const label = hasTr
        ? FootyI18n.tr(`lobby_cat_${cat}`, copy.categories[cat], null, lang)
        : copy.categories[cat];
      setButtonActiveState(btn, chipCls(cat), active);
      const labelTarget = (nodes.chipLabelsByCat && nodes.chipLabelsByCat[cat]) || btn;
      if (labelTarget.textContent !== label) labelTarget.textContent = label;
    });

    if (nodes.ocCalloutEl) {
      const isOcActive = activeCategory === 'open_challenge';
      nodes.ocCalloutEl.classList?.toggle?.('is-active', isOcActive);
      const ocLabel = hasTr
        ? FootyI18n.tr('lobby_cat_open_challenge', copy.categories.open_challenge, null, lang)
        : copy.categories.open_challenge;
      if (nodes.ocBadgeLabel) nodes.ocBadgeLabel.textContent = ocLabel;
      if (nodes.ocDescEl) nodes.ocDescEl.textContent = copy.ocCalloutText;
      if (nodes.ocActionBtn) {
        setButtonActiveState(nodes.ocActionBtn, 'fa-filter-chip fa-filter-chip-oc', isOcActive);
        nodes.ocActionBtn.textContent = isOcActive ? copy.ocCalloutResetCta : copy.ocCalloutCta;
      }
    }

    const unplayedLabel = hasTr
      ? FootyI18n.tr('lobby_unplayed_only', copy.unplayedOnly, null, lang)
      : copy.unplayedOnly;
    setButtonActiveState(nodes.toggleBtn, 'fa-filter-toggle', unplayedOnly);
    if (nodes.toggleLabelEl.textContent !== unplayedLabel) {
      nodes.toggleLabelEl.textContent = unplayedLabel;
    }

    const showingLabel = hasTr
      ? FootyI18n.tr(
          'lobby_showing_count',
          copy.showingCount(shownCount, totalCount),
          { shown: shownCount, total: totalCount },
          lang
        )
      : copy.showingCount(shownCount, totalCount);
    if (nodes.countEl.textContent !== showingLabel) {
      nodes.countEl.textContent = showingLabel;
    }

    if (!isMounted || langChanged) {
      syncFilterPillsOverflow(filterEl);
    }
  }

  function appendCardsBatched(grid, cards) {
    if (typeof document !== 'undefined' && typeof document.createDocumentFragment === 'function') {
      const fragment = document.createDocumentFragment();
      cards.forEach((card) => fragment.appendChild(card));
      grid.appendChild(fragment);
    } else {
      cards.forEach((card) => grid.appendChild(card));
    }
  }

  const ACCENT_HEX_TO_HUE = {
    '#00f0ff': 'cyan',
    '#39ff14': 'green',
    '#f59e0b': 'amber',
    '#a3e635': 'lime',
    '#e879f9': 'fuchsia',
    '#38bdf8': 'sky',
    '#f97316': 'orange',
    '#10b981': 'emerald',
    '#c084fc': 'purple',
    '#a855f7': 'purple',
    '#ff6699': 'pink',
    '#ec4899': 'pink',
    '#06b6d4': 'teal',
    '#f43f5e': 'rose',
    '#fb7185': 'rose',
  };

  function resolveAccentHue(hex) {
    return ACCENT_HEX_TO_HUE[(hex || '').toLowerCase()] || 'green';
  }

  function buildEmptyStateNode(lang, copy) {
    const emptyEl = document.createElement('div');
    emptyEl.className = 'fa-lobby-empty col-span-full';
    const hasTr = typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function';
    const emptyTitle = hasTr
      ? FootyI18n.tr('lobby_empty_title', copy.emptyTitle, null, lang)
      : copy.emptyTitle;
    const emptySubtitle = hasTr
      ? FootyI18n.tr('lobby_empty_subtitle', copy.emptySubtitle, null, lang)
      : copy.emptySubtitle;
    const resetFilters = hasTr
      ? FootyI18n.tr('lobby_reset_filters', copy.resetFilters, null, lang)
      : copy.resetFilters;
    emptyEl.innerHTML = `<p class="fa-lobby-empty-title">${emptyTitle}</p><p class="fa-lobby-empty-subtitle">${emptySubtitle}</p><button type="button" class="fa-filter-reset-btn" data-filter-reset="true">${resetFilters}</button>`;
    emptyEl.hidden = true;
    return emptyEl;
  }

  function buildGameCard(game, lang, copy) {
    const hue = resolveAccentHue(game.accentHex || '#39ff14');
    const isComingSoon = game.status === 'coming_soon';
    const todayStatus = game.todayStatus || { status: 'unplayed' };
    const stats = game.stats || { streak: 0 };
    const isNew =
      !isComingSoon && (typeof game.isNew === 'boolean' ? game.isNew : isNewGameFn(game));
    const metaCue = formatCardMeta(game, lang, copy);

    const renderBadge = (cls, icon, label, iconCls) =>
      `<span class="font-mono text-[10px] font-bold ${cls} rounded-full uppercase tracking-wider flex items-center gap-1"><span class="material-symbols-outlined${iconCls ? ' ' + iconCls : ''}" style="font-size:11px" aria-hidden="true">${icon}</span> ${label}</span>`;
    const pnpBadgeHtml =
      !isComingSoon && game.supportsPassAndPlay
        ? `<span class="fa-2p-badge font-mono text-[10px] font-bold rounded-full uppercase tracking-wider px-2.5 py-1 shadow-sm" data-pnp-badge="true" title="${copy.badge2pTitle}">2P</span>`
        : '';
    const newBadgeHtml = isNew
      ? renderBadge(
          'fa-new-game-tag fa-accent-badge-cyan border px-2.5 py-1 shadow-sm',
          'auto_awesome',
          copy.newBadge,
          'fa-accent-cyan'
        )
      : '';

    let badgeHtml = '';
    let ctaText = copy.playCta;
    let ctaColorClass = `fa-accent-${hue}`;
    let ctaStyleAttr = '';
    const scoreStr =
      todayStatus.score !== undefined && todayStatus.maxScore !== undefined
        ? ` (${todayStatus.score}/${todayStatus.maxScore})`
        : '';

    const statusCfg = {
      won: [
        'won',
        'bg-[#39ff14]/15 border border-[#39ff14]/30 text-[#39ff14]',
        'check_circle',
        `${copy.solvedBadge}${scoreStr}`,
        'text-[#39ff14]',
      ],
      partial: [
        'partial',
        'bg-amber-500/15 border border-amber-500/30 text-amber-400',
        'military_tech',
        `${copy.partialBadge}${scoreStr}`,
        'text-amber-400',
      ],
      loss: [
        'loss',
        'bg-[#ff4d4d]/15 border border-[#ff4d4d]/30 text-[#ff4d4d]',
        'dangerous',
        copy.missedBadge,
        'text-[#ff4d4d]',
      ],
      in_progress: [
        'in-progress',
        'bg-orange-500/15 border border-orange-500/35 text-orange-400 animate-pulse',
        'timelapse',
        copy.inProgressBadge,
        'text-orange-400',
      ],
    }[todayStatus.status];

    if (isComingSoon) {
      badgeHtml = renderBadge(
        'bg-white/5 border border-white/10 text-on-surface-variant/60 px-3 py-1',
        'schedule',
        copy.comingSoonBadge
      );
      ctaText = copy.comingSoonCta;
    } else if (statusCfg) {
      badgeHtml = renderBadge(
        `fa-status-badge-${statusCfg[0]} ${statusCfg[1]} px-3 py-1 shadow-sm`,
        statusCfg[2],
        statusCfg[3],
        statusCfg[4]
      );
      if (todayStatus.status === 'in_progress') {
        ctaText = copy.continueCta;
        ctaColorClass = '';
        ctaStyleAttr = ' style="color:var(--fa-in-progress-text, #fb923c);"';
      } else {
        ctaText = copy.viewResultCta;
      }
    }

    const card = document.createElement(isComingSoon ? 'div' : 'a');
    if (!isComingSoon) {
      card.href = game.link;
      if (typeof card.setAttribute === 'function') {
        card.setAttribute('data-game-id', game.id);
        card.setAttribute('data-card-status', todayStatus.status || 'unplayed');
        if (game.category) card.setAttribute('data-category', game.category);
        if (game.supportsPassAndPlay) card.setAttribute('data-supports-pass-and-play', 'true');
      }
    }
    card.className = `glass-card rounded-2xl p-6 flex flex-col justify-between min-h-[220px] ${isComingSoon ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer group'} block`;
    if (isComingSoon) card.title = copy.comingSoonTitle;
    card._faBaseHref = game.link;
    card._faBaseCtaText = ctaText;

    const metaCueHtml = metaCue ? `<div class="fa-card-format-cue">${metaCue}</div>` : '';
    const ctaCls = `text-xs font-mono uppercase tracking-wider font-bold${ctaColorClass ? ' ' + ctaColorClass : ''}`;
    card.innerHTML = `<div class="space-y-4"><div class="flex items-center justify-between"><span class="material-symbols-outlined text-4xl p-2 rounded-xl fa-lobby-card-icon fa-accent-badge-${hue}" aria-hidden="true">${game.icon}</span><div class="flex items-center gap-2 flex-wrap justify-end">${pnpBadgeHtml}${newBadgeHtml}${badgeHtml}</div></div><div class="space-y-1"><h4 class="font-headline text-2xl uppercase italic tracking-wide fa-accent-${hue} ${isComingSoon ? '' : 'group-hover:transition-colors'}">${game.name}</h4><p class="text-on-surface-variant text-sm fa-wrap-card-copy">${game.description}</p>${metaCueHtml}</div></div><div class="flex items-center justify-between border-t border-white/5 pt-4 mt-4"><div class="flex items-center gap-3"><span class="${ctaCls}" data-card-cta="true"${ctaStyleAttr}>${ctaText}</span>${stats.streak > 0 ? `<span class="text-[10px] font-mono text-on-surface-variant">${copy.streakText(stats.streak)}</span>` : ''}</div><span class="material-symbols-outlined text-on-surface-variant ${isComingSoon ? '' : 'group-hover:translate-x-1 transition-transform'}" aria-hidden="true">${isComingSoon ? 'lock' : 'arrow_forward'}</span></div>`;
    return card;
  }

  function applyCatalogFilter(catalogState, { filterEl, lang, copy, filterState }) {
    const activeCategory =
      filterState && CATEGORIES.includes(filterState.category) ? filterState.category : 'all';
    const unplayedOnly = Boolean(filterState && filterState.unplayedOnly);
    const is2pFilter = activeCategory === 'two_player';
    const isOcFilter = activeCategory === 'open_challenge';

    let shownCount = 0;
    let visibleTotal = 0;
    let playableRank = 0;

    catalogState.cardEntries.forEach((entry) => {
      let isVisible;
      if (entry.isComingSoon) {
        isVisible = activeCategory === 'all' && !unplayedOnly;
      } else if (is2pFilter) {
        isVisible =
          Boolean(entry.game.supportsPassAndPlay) && (!unplayedOnly || !entry.isCompleted);
      } else if (isOcFilter) {
        isVisible = !unplayedOnly || !entry.isCompleted;
      } else {
        isVisible =
          (activeCategory === 'all' || entry.game.category === activeCategory) &&
          (!unplayedOnly || !entry.isCompleted);
      }

      if (!entry.isComingSoon) {
        const baseHref = entry.baseHref || entry.card._faBaseHref || entry.game.link;
        const nextHref =
          is2pFilter && entry.game.supportsPassAndPlay
            ? withPassAndPlayMode(baseHref, true)
            : isOcFilter
              ? withOpenChallengeMode(baseHref, true)
              : baseHref;
        if (entry.card.href !== nextHref) {
          entry.card.href = nextHref;
        }
        if (
          typeof entry.card.setAttribute === 'function' &&
          (typeof entry.card.getAttribute !== 'function' ||
            entry.card.getAttribute('href') !== nextHref)
        ) {
          entry.card.setAttribute('href', nextHref);
        }
        const ctaEl =
          typeof entry.card.querySelector === 'function'
            ? entry.card.querySelector('[data-card-cta]')
            : null;
        if (ctaEl) {
          const baseCta = entry.baseCtaText || entry.card._faBaseCtaText || copy.playCta;
          const nextCta =
            is2pFilter && entry.game.supportsPassAndPlay
              ? copy.play2pCta
              : isOcFilter
                ? copy.playOcCta
                : baseCta;
          if (ctaEl.textContent !== nextCta) {
            ctaEl.textContent = nextCta;
          }
        }
      }

      const nextHidden = !isVisible;
      if (Boolean(entry.card.hidden) !== nextHidden) {
        entry.card.hidden = nextHidden;
      }

      if (isVisible) {
        visibleTotal += 1;
        if (!entry.isComingSoon) {
          shownCount += 1;
          playableRank += 1;
          const nextRank = String(playableRank);
          if (
            typeof entry.card.setAttribute === 'function' &&
            (typeof entry.card.getAttribute !== 'function' ||
              entry.card.getAttribute('data-sort-rank') !== nextRank)
          ) {
            entry.card.setAttribute('data-sort-rank', nextRank);
          }
        }
      }
    });

    if (catalogState.emptyEl) {
      const nextEmptyHidden = visibleTotal > 0;
      if (Boolean(catalogState.emptyEl.hidden) !== nextEmptyHidden) {
        catalogState.emptyEl.hidden = nextEmptyHidden;
      }
    }

    const totalCount = catalogState.liveGames.length;
    renderFilterBar({
      filterEl,
      lang,
      copy,
      activeCategory,
      unplayedOnly,
      shownCount,
      totalCount,
    });

    return {
      shownCount,
      totalCount,
      dailyCompleted: catalogState.dailyCompleted,
    };
  }

  function renderGamesCatalog(games, { lang, grid, copy, storageMap, filterEl, filterState }) {
    const statsByGameId = new Map();
    const statusByGameId = new Map();
    let shownCount;
    let totalCount;
    let dailyCompleted = 0;
    let catalogState;

    try {
      // Separate live vs coming-soon for ordering (live first, sorted by status)
      const rawLiveGames = games.filter((g) => g.status !== 'coming_soon');
      const futureGames = games.filter((g) => g.status === 'coming_soon');

      const Storage = ui()?.FootyStorage;
      const liveGames = rawLiveGames.map((game, originalIndex) => {
        let todayStatus = { status: 'unplayed' };
        let stats = { played: 0, won: 0, streak: 0, bestStreak: 0 };
        try {
          if (typeof Storage === 'function') {
            let storage = storageMap.get(game.id);
            if (!storage) {
              storage = new Storage(game.id);
              storageMap.set(game.id, storage);
            }
            if (typeof storage.getLobbyState === 'function') {
              const state = storage.getLobbyState();
              todayStatus = state.todayStatus || todayStatus;
              stats = state.stats || stats;
            } else {
              todayStatus = storage.getTodayStatus();
              stats = typeof storage.getStats === 'function' ? storage.getStats() : stats;
            }
          }
        } catch (_) {}
        statusByGameId.set(game.id, todayStatus);
        statsByGameId.set(game.id, stats);
        if (isCompletedStatus(todayStatus.status)) dailyCompleted++;

        const rank = STATUS_PRIORITY[todayStatus.status] || 1;
        const isNew = isNewGameFn(game);
        const puzzleNum = getPuzzleNumFn(game);
        return {
          ...game,
          todayStatus,
          stats,
          rank,
          isNew,
          puzzleNum,
          originalIndex,
        };
      });

      try {
        renderDailyProgressStrip({ lang, games: rawLiveGames, statusByGameId, statsByGameId });
      } catch (_) {}

      // Sort by daily completion rank first, then boost new games (puzzles #1 to #30) within each rank.
      liveGames.sort((a, b) => {
        if (a.rank !== b.rank) return a.rank - b.rank;
        const newA = a.isNew ? 0 : 1;
        const newB = b.isNew ? 0 : 1;
        if (newA !== newB) return newA - newB;
        if (a.isNew && b.isNew && a.puzzleNum !== b.puzzleNum) {
          return a.puzzleNum - b.puzzleNum;
        }
        return a.originalIndex - b.originalIndex;
      });

      const cardEntries = [];
      const nodesToMount = [];

      liveGames.forEach((game) => {
        const card = buildGameCard(game, lang, copy);
        cardEntries.push({
          card,
          game,
          baseHref: game.link,
          baseCtaText: card._faBaseCtaText,
          isComingSoon: false,
          isCompleted: isCompletedStatus(game.todayStatus?.status || 'unplayed'),
        });
        nodesToMount.push(card);
      });

      futureGames.forEach((game) => {
        const card = buildGameCard(game, lang, copy);
        cardEntries.push({
          card,
          game,
          isComingSoon: true,
          isCompleted: false,
        });
        nodesToMount.push(card);
      });

      let emptyEl = null;
      if (filterEl || nodesToMount.length === 0) {
        emptyEl = buildEmptyStateNode(lang, copy);
        nodesToMount.push(emptyEl);
      }

      catalogState = {
        liveGames,
        futureGames,
        cardEntries,
        emptyEl,
        dailyCompleted,
      };

      const filtered = applyCatalogFilter(catalogState, { filterEl, lang, copy, filterState });
      shownCount = filtered.shownCount;
      totalCount = filtered.totalCount;

      grid.innerHTML = '';
      appendCardsBatched(grid, nodesToMount);
    } catch (renderError) {
      console.error(copy.renderErrorLog, renderError);
      catalogState = null;
      const fallbackCards = FALLBACK_GAMES.map((rawGame, idx) => {
        const game = localizeGame(rawGame, lang);
        const card = document.createElement('a');
        card.href = game.link;
        if (typeof card.setAttribute === 'function') {
          card.setAttribute('data-game-id', game.id);
          card.setAttribute('data-card-status', 'unplayed');
          card.setAttribute('data-sort-rank', String(idx + 1));
        }
        card.className =
          'glass-card rounded-2xl p-6 flex flex-col justify-between min-h-[220px] cursor-pointer group block';
        card.innerHTML = `<div class="space-y-4"><span class="material-symbols-outlined text-4xl p-2 bg-black/30 rounded-xl text-accent" aria-hidden="true">${game.icon}</span><div><h4 class="font-headline text-2xl uppercase italic text-accent">${game.name}</h4><p class="text-on-surface-variant text-sm fa-wrap-card-copy">${game.description}</p></div></div>`;
        return card;
      });
      shownCount = fallbackCards.length;
      totalCount = fallbackCards.length;
      grid.innerHTML = '';
      appendCardsBatched(grid, fallbackCards);
    }

    return {
      storageMap,
      statsByGameId,
      statusByGameId,
      shownCount,
      totalCount,
      dailyCompleted,
      catalogState,
    };
  }

  function findClickTarget(target, selector, attr) {
    if (!target) return null;
    if (typeof target.closest === 'function') return target.closest(selector);
    if (typeof target.getAttribute === 'function' && target.getAttribute(attr) !== null) {
      return target;
    }
    return null;
  }

  function loadGames(config) {
    const opts = config || {};
    const lang = opts.lang === 'es' ? 'es' : 'en';
    const gamesJsonUrl = opts.gamesJsonUrl || (lang === 'es' ? '../games.json' : 'games.json');
    const copy = LOCALE_STRINGS[lang] || LOCALE_STRINGS.en;

    const grid = document.getElementById('games-grid');
    if (!grid) return null;
    const filterEl = document.getElementById('fa-lobby-filters');

    const storageMap = new Map();
    const filterState = { category: 'all', unplayedOnly: false };
    let currentGames = FALLBACK_GAMES.map((g) => localizeGame(g, lang));
    let renderedSignature = getCatalogSignature(currentGames);

    let catalogState = null;

    const renderCurrent = () => {
      const rendered = renderGamesCatalog(currentGames, {
        lang,
        grid,
        copy,
        storageMap,
        filterEl,
        filterState,
      });
      catalogState = rendered.catalogState || null;
      return rendered;
    };

    const initialRender = renderCurrent();

    const filterCtx = (f) =>
      `category: ${CATEGORIES.includes(f?.category) ? f.category : 'all'} | unplayed_only: ${Boolean(f?.unplayedOnly)}`;

    const applyFilterChange = (setting, value) => {
      const r = catalogState
        ? applyCatalogFilter(catalogState, { filterEl, lang, copy, filterState })
        : renderCurrent();
      if (typeof FootyUI !== 'undefined') {
        FootyUI.trackEvent?.('lobby_filter_change', {
          setting,
          value,
          locale: lang,
          daily_completed: r?.dailyCompleted || 0,
          extraDetails: `shown: ${r?.shownCount || 0}/${r?.totalCount || 0} | ${filterCtx(filterState)}`,
        });
      }
    };

    grid._faLobbyResetFilters = () => {
      filterState.category = 'all';
      filterState.unplayedOnly = false;
      applyFilterChange('reset', 'all');
      const allChip =
        filterEl?._faFilterNodes?.chipsByCat?.all ||
        (typeof filterEl?.querySelector === 'function'
          ? filterEl.querySelector('button[data-category="all"]')
          : null);
      if (allChip && typeof allChip.focus === 'function') {
        allChip.focus();
      }
    };

    if (filterEl && typeof filterEl.addEventListener === 'function') {
      filterEl._faLobbyOnClick = (event) => {
        const catBtn = findClickTarget(event?.target, 'button[data-category]', 'data-category');
        if (catBtn && typeof catBtn.getAttribute === 'function') {
          const nextCat = catBtn.getAttribute('data-category');
          if (CATEGORIES.includes(nextCat) && filterState.category !== nextCat) {
            filterState.category = nextCat;
            applyFilterChange('category', nextCat);
          }
          return;
        }
        if (
          findClickTarget(event?.target, 'button[data-oc-callout-toggle]', 'data-oc-callout-toggle')
        ) {
          const nextCat = filterState.category === 'open_challenge' ? 'all' : 'open_challenge';
          filterState.category = nextCat;
          applyFilterChange('category', nextCat);
          return;
        }
        if (
          findClickTarget(event?.target, 'button[data-filter-unplayed]', 'data-filter-unplayed')
        ) {
          filterState.unplayedOnly = !filterState.unplayedOnly;
          applyFilterChange('unplayed_only', String(filterState.unplayedOnly));
        }
      };
      if (!filterEl._faLobbyFilterBound) {
        filterEl._faLobbyFilterBound = true;
        filterEl.addEventListener('click', (event) => {
          if (typeof filterEl._faLobbyOnClick === 'function') {
            filterEl._faLobbyOnClick(event);
          }
        });
      }
    }

    // Delegated click listener for lobby game cards (consent-gated via FootyUI.trackEvent) and empty-state reset
    grid._faLobbyLang = lang;
    grid._faF = filterState;
    if (!grid._faLobbyClickBound && typeof grid.addEventListener === 'function') {
      grid._faLobbyClickBound = true;
      grid.addEventListener('click', (event) => {
        const resetBtn = findClickTarget(
          event && event.target,
          'button[data-filter-reset]',
          'data-filter-reset'
        );
        if (resetBtn) {
          if (typeof grid._faLobbyResetFilters === 'function') {
            grid._faLobbyResetFilters();
          }
          return;
        }
        const card = findClickTarget(event?.target, 'a[data-game-id]', 'data-game-id');
        if (
          !card ||
          typeof card.getAttribute !== 'function' ||
          (typeof event?.target?.closest !== 'function' &&
            String(card.tagName || '').toUpperCase() !== 'A')
        ) {
          return;
        }
        const toGame = card.getAttribute('data-game-id');
        if (!toGame) return;
        const cardStatus = card.getAttribute('data-card-status') || 'unplayed';
        const parsedRank = parseInt(card.getAttribute('data-sort-rank'), 10);
        if (typeof FootyUI !== 'undefined') {
          const eventParams = {
            to_game: toGame,
            card_status: cardStatus,
            locale: grid._faLobbyLang || lang,
            extraDetails: filterCtx(grid._faF || filterState),
          };
          if (Number.isInteger(parsedRank) && parsedRank > 0) {
            eventParams.sort_rank = parsedRank;
          }
          FootyUI.trackEvent?.('lobby_game_click', eventParams);
        }
      });
    }

    // Non-blocking background revalidation against canonical games.json URL (no ?t= cache-buster)
    let refreshPromise = Promise.resolve(false);
    if (typeof fetch === 'function') {
      refreshPromise = Promise.resolve()
        .then(() => fetch(gamesJsonUrl))
        .then((res) => {
          if (!res || !res.ok) return null;
          return res.json();
        })
        .then((rawGames) => {
          if (!Array.isArray(rawGames) || rawGames.length === 0) return false;
          const fetchedGames = rawGames.map((g) => localizeGame(g, lang));
          const nextSignature = getCatalogSignature(fetchedGames);
          if (nextSignature === renderedSignature) {
            return false;
          }
          renderedSignature = nextSignature;
          currentGames = fetchedGames;
          const updated = renderCurrent();
          calculateGlobalStats(updated.statsByGameId);
          return true;
        })
        .catch((e) => {
          console.log(copy.fallbackLog, e);
          return false;
        });
    }

    return {
      rendered: true,
      signature: renderedSignature,
      storageMap,
      filterState,
      statsByGameId: initialRender.statsByGameId,
      refreshPromise,
    };
  }

  function calculateGlobalStats(preloadedStats) {
    let totalPlayed = 0,
      totalWins = 0,
      bestStreak = 0;

    try {
      forEachStatRecord(preloadedStats, (data) => {
        if (!data) return;
        totalPlayed += data.played || 0;
        totalWins += data.won || 0;
        bestStreak = Math.max(bestStreak, data.bestStreak || 0);
      });
    } catch (e) {
      console.error('Stats error:', e);
    }

    const arcadeStreak = calculateArcadeStreak(preloadedStats);
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    setVal('global-played', totalPlayed);
    setVal('global-wins', totalWins);
    setVal('global-streak', bestStreak);
    setVal('global-arcade-streak', arcadeStreak);
  }

  function init(config) {
    const opts = config || {};
    const lang = opts.lang === 'es' ? 'es' : 'en';
    const gamesJsonUrl = opts.gamesJsonUrl || (lang === 'es' ? '../games.json' : 'games.json');
    const accentColor = opts.accentColor || '#39ff14';
    if (lang === 'es' && typeof FootyI18n !== 'undefined') FootyI18n.setLang?.('es');
    const applyAccent = () => {
      if (typeof ui()?.initAccentColor === 'function') {
        ui().initAccentColor(accentColor);
        return true;
      }
      return false;
    };
    let accentApplied = applyAccent();
    const startApp = () => {
      if (!accentApplied) accentApplied = applyAccent();
      calculateGlobalStats(loadGames({ lang, gamesJsonUrl })?.statsByGameId);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startApp);
    else startApp();
  }

  global.FootyLobby = {
    init,
    loadGames,
    calculateGlobalStats,
    calculateArcadeStreak,
    buildDailyScorecardUrl,
    buildDailyScorecardText,
    shareDailyScorecard,
    shareDailyScorecardImage,
    renderDailyProgressStrip,
    getCatalogSignature,
    withPassAndPlayMode,
    withOpenChallengeMode,
    formatCardMeta,
    isNewGame: isNewGameFn,
    getPuzzleNum: getPuzzleNumFn,
    CATEGORIES,
    FALLBACK_GAMES,
    LOCALE_STRINGS,
  };
})(typeof window !== 'undefined' ? window : globalThis);
