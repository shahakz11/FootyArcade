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
  const DEFAULT_CYCLE_DAYS = 180;

  const CATEGORIES = ['all', 'transfers', 'connections', 'records', 'logic'];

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
      accentHex: '#f43f5e',
      initialLives: 5,
      launchDate: '2026-12-19',
      cycleDays: 365,
    },
  ];

  const LOCALE_STRINGS = {
    en: {
      fallbackLog: 'Using fallback game list:',
      renderErrorLog: 'Error rendering games grid:',
      newBadge: 'New',
      playCta: 'PLAY CHALLENGE',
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

  function localizeGame(game, lang) {
    const fb = game && game.id ? FALLBACK_GAMES.find((item) => item.id === game.id) : null;
    const category = game && game.category !== undefined ? game.category : fb && fb.category;
    const initialLives =
      game && typeof game.initialLives === 'number'
        ? game.initialLives
        : fb && typeof fb.initialLives === 'number'
          ? fb.initialLives
          : undefined;
    const rawLivesLabel =
      lang === 'es'
        ? (game && (game.livesLabel_es || game.livesLabel)) ||
          (fb && (fb.livesLabel_es || fb.livesLabel))
        : (game && game.livesLabel) || (fb && fb.livesLabel);
    if (lang !== 'es') {
      return {
        ...game,
        ...(category !== undefined ? { category } : {}),
        ...(initialLives !== undefined ? { initialLives } : {}),
        ...(rawLivesLabel ? { livesLabel: rawLivesLabel } : {}),
      };
    }
    return {
      ...game,
      ...(category !== undefined ? { category } : {}),
      ...(initialLives !== undefined ? { initialLives } : {}),
      ...(rawLivesLabel ? { livesLabel: rawLivesLabel } : {}),
      name: game.name_es || game.name,
      description: game.description_es || game.description,
      link: game.link_es ? game.link_es.replace(/^es\//, '') : game.link,
    };
  }

  function translateLobby(k, lang, paramsOrFallback, fb) {
    if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function') {
      const hasParams = paramsOrFallback && typeof paramsOrFallback === 'object';
      const res = hasParams ? FootyI18n.t(k, paramsOrFallback, lang) : FootyI18n.t(k, {}, lang);
      if (res && res !== k) return res;
    }
    return typeof paramsOrFallback === 'string' ? paramsOrFallback : fb || k;
  }

  function formatCardMeta(game, lang, copy) {
    const resolvedCopy = copy || LOCALE_STRINGS[lang === 'es' ? 'es' : 'en'] || LOCALE_STRINGS.en;
    const parts = [];
    if (game && game.category && game.category !== 'all' && CATEGORIES.includes(game.category)) {
      parts.push(
        translateLobby(
          `lobby_cat_${game.category}`,
          lang,
          null,
          resolvedCopy.categories[game.category]
        )
      );
    }
    if (game && typeof game.initialLives === 'number' && game.initialLives > 0) {
      parts.push(
        game.initialLives === 1
          ? translateLobby('lobby_lives_one', lang, null, resolvedCopy.livesOne)
          : translateLobby(
              'lobby_lives_many',
              lang,
              { count: game.initialLives },
              resolvedCopy.livesMany(game.initialLives)
            )
      );
    } else if (game && game.livesLabel) {
      const rawLabel = String(game.livesLabel).trim();
      const parenMatch = rawLabel.match(/\(([^)]+)\)/);
      parts.push(parenMatch ? parenMatch[1].trim() : rawLabel);
    }
    return parts.filter(Boolean).join(' · ');
  }

  function getLaunchDaysDiff(launchStr, targetDate) {
    if (!launchStr) return null;
    const parts = String(launchStr).split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return null;
    const launchUtc = Date.UTC(parts[0], parts[1] - 1, parts[2]);

    let targetUtc;
    if (targetDate instanceof Date) {
      targetUtc = Date.UTC(
        targetDate.getUTCFullYear(),
        targetDate.getUTCMonth(),
        targetDate.getUTCDate()
      );
    } else if (typeof targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
      const tParts = targetDate.split('-').map(Number);
      targetUtc = Date.UTC(tParts[0], tParts[1] - 1, tParts[2]);
    } else {
      const now = new Date();
      targetUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    }
    return Math.floor((targetUtc - launchUtc) / (86400 * 1000));
  }

  function resolveCycleDays(game) {
    const rawCycle = game && game.cycleDays !== undefined ? parseInt(game.cycleDays, 10) : NaN;
    if (Number.isFinite(rawCycle) && rawCycle > 0) return rawCycle;
    if (game && game.id) {
      const fallbackEntry = FALLBACK_GAMES.find((g) => g.id === game.id);
      const fallbackCycle =
        fallbackEntry && fallbackEntry.cycleDays !== undefined
          ? parseInt(fallbackEntry.cycleDays, 10)
          : NaN;
      if (Number.isFinite(fallbackCycle) && fallbackCycle > 0) return fallbackCycle;
    }
    return DEFAULT_CYCLE_DAYS;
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
      const found = FALLBACK_GAMES.find((g) => g.id === game);
      return found ? isNewGameFn(found, targetDate) : false;
    }
    if (game.status === 'coming_soon') return false;
    if (typeof game.isNew === 'boolean') return game.isNew;
    if (!game.launchDate && typeof game.puzzleNum === 'number' && game.puzzleNum > 0) {
      return game.puzzleNum >= 1 && game.puzzleNum <= 30;
    }
    const launchStr = game.launchDate || DEFAULT_LAUNCH_DATE;
    const daysDiff = getLaunchDaysDiff(launchStr, targetDate);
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
      const found = FALLBACK_GAMES.find((item) => item.id === g);
      return found ? getPuzzleNumFn(found, targetDate) : 0;
    }
    if (typeof g.puzzleNum === 'number' && g.puzzleNum > 0) return g.puzzleNum;
    const launchStr = g.launchDate || DEFAULT_LAUNCH_DATE;
    const daysDiff = getLaunchDaysDiff(launchStr, targetDate);
    if (daysDiff === null || daysDiff < 0) return 0;
    const effectiveCycle = resolveCycleDays(g);
    return (daysDiff % effectiveCycle) + 1;
  }

  let stopDailyStripCountdown = null;
  const UTC_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  function getUtcTodayStr(referenceDate) {
    if (typeof referenceDate === 'string' && UTC_DATE_RE.test(referenceDate)) {
      return referenceDate;
    }
    if (referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime())) {
      return referenceDate.toISOString().slice(0, 10);
    }
    return new Date().toISOString().slice(0, 10);
  }

  function shiftUtcDateStr(dateStr, deltaDays) {
    const parts = String(dateStr).split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return '';
    const ms = Date.UTC(parts[0], parts[1] - 1, parts[2]) + deltaDays * 86400000;
    return new Date(ms).toISOString().slice(0, 10);
  }

  function collectPlayedDatesFromRecord(data, dateSet) {
    if (!data || typeof data !== 'object') return;
    if (typeof data.lastPlayedDate === 'string' && UTC_DATE_RE.test(data.lastPlayedDate)) {
      dateSet.add(data.lastPlayedDate);
    }
    if (data.history && typeof data.history === 'object') {
      const histKeys = Object.keys(data.history);
      for (let i = 0; i < histKeys.length; i++) {
        const histKey = histKeys[i];
        if (histKey.startsWith('bit_')) continue;
        const entry = data.history[histKey];
        if (entry && typeof entry.date === 'string' && UTC_DATE_RE.test(entry.date)) {
          dateSet.add(entry.date);
        }
      }
    }
  }

  function calculateArcadeStreak(preloadedStats, referenceDate) {
    const dates = new Set();
    try {
      if (
        preloadedStats &&
        typeof preloadedStats.forEach === 'function' &&
        preloadedStats.size > 0
      ) {
        preloadedStats.forEach((data) => collectPlayedDatesFromRecord(data, dates));
      } else if (Array.isArray(preloadedStats) && preloadedStats.length > 0) {
        preloadedStats.forEach((data) => collectPlayedDatesFromRecord(data, dates));
      } else if (typeof localStorage !== 'undefined' && typeof localStorage.length === 'number') {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (!key || !key.startsWith('footy_v2_') || key.includes('_inprogress')) continue;
          try {
            const data = JSON.parse(localStorage.getItem(key) || '{}');
            collectPlayedDatesFromRecord(data, dates);
          } catch (_) {}
        }
      }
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
    const source = utmSource || 'clipboard';
    return `${base}?utm_source=${encodeURIComponent(source)}&utm_medium=social_share&utm_campaign=daily_scorecard`;
  }

  function buildDailyScorecardText(opts) {
    const cfg = opts || {};
    const lang = cfg.lang === 'es' ? 'es' : 'en';
    const progressApi =
      typeof FootyUI !== 'undefined' && FootyUI.FootyDailyProgress
        ? FootyUI.FootyDailyProgress
        : null;
    const snapshot =
      cfg.snapshot ||
      (progressApi && typeof progressApi.getSnapshot === 'function'
        ? progressApi.getSnapshot({ context: 'hub', lang })
        : { completed: 0, total: 12, games: [] });
    const dateStr = getUtcTodayStr(cfg.dateStr);
    const arcadeStreak =
      typeof cfg.arcadeStreak === 'number' ? cfg.arcadeStreak : calculateArcadeStreak();

    const title = translateLobby(
      'daily_scorecard_title',
      lang,
      lang === 'es' ? 'Resumen Diario de Playmaker' : 'Playmaker Daily Scorecard'
    );
    const completedLine = translateLobby(
      'daily_scorecard_completed',
      lang,
      { completed: snapshot.completed, total: snapshot.total },
      lang === 'es'
        ? `${snapshot.completed}/${snapshot.total} Completados`
        : `${snapshot.completed}/${snapshot.total} Completed`
    );

    const rawGrid = (snapshot.games || [])
      .map((g) => {
        const st = g && g.status;
        if (st === 'won') return '🟩';
        if (st === 'partial') return '🟨';
        if (st === 'loss') return '🟥';
        return '⬛';
      })
      .join('');
    const emojiGrid =
      typeof FootyUI !== 'undefined' && typeof FootyUI.remapEmojiGrid === 'function'
        ? FootyUI.remapEmojiGrid(rawGrid)
        : rawGrid;

    const lines = [`⚽ ${title} · ${dateStr}`, completedLine, emojiGrid];
    if (arcadeStreak > 0) {
      const streakLine =
        arcadeStreak === 1
          ? translateLobby(
              'daily_scorecard_streak_one',
              lang,
              lang === 'es' ? 'Racha Arcade de 1 día' : '1-day Arcade Streak'
            )
          : translateLobby(
              'daily_scorecard_streak',
              lang,
              { count: arcadeStreak },
              lang === 'es'
                ? `Racha Arcade de ${arcadeStreak} días`
                : `${arcadeStreak}-day Arcade Streak`
            );
      lines.push(`🔥 ${streakLine}`);
    }
    if (cfg.includeUrl !== false) {
      lines.push(buildDailyScorecardUrl(lang, cfg.utmSource || 'clipboard'));
    }
    return lines.join('\n');
  }

  function copyScorecardText(text) {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      return Promise.resolve(navigator.clipboard.writeText(text)).then(() => true);
    }
    try {
      if (typeof document !== 'undefined' && document.body && document.createElement) {
        const ta = document.createElement('textarea');
        ta.value = text;
        if (ta.style) {
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
        }
        document.body.appendChild(ta);
        if (typeof ta.select === 'function') ta.select();
        const ok =
          typeof document.execCommand === 'function' ? Boolean(document.execCommand('copy')) : true;
        if (typeof ta.remove === 'function') {
          ta.remove();
        } else if (document.body.removeChild) {
          document.body.removeChild(ta);
        }
        return Promise.resolve(ok);
      }
    } catch (_) {}
    return Promise.resolve(false);
  }

  function shareDailyScorecard(opts) {
    const cfg = opts || {};
    const lang = cfg.lang === 'es' ? 'es' : 'en';
    const progressApi =
      typeof FootyUI !== 'undefined' && FootyUI.FootyDailyProgress
        ? FootyUI.FootyDailyProgress
        : null;
    const snapshot =
      cfg.snapshot ||
      (progressApi && typeof progressApi.getSnapshot === 'function'
        ? progressApi.getSnapshot({ context: 'hub', lang })
        : { completed: 0, total: 12, games: [] });
    const arcadeStreak =
      typeof cfg.arcadeStreak === 'number' ? cfg.arcadeStreak : calculateArcadeStreak();

    const trackShare = (method) => {
      if (typeof FootyUI !== 'undefined' && typeof FootyUI.trackEvent === 'function') {
        FootyUI.trackEvent('daily_scorecard_share', {
          method,
          daily_completed: snapshot.completed,
          arcade_streak: arcadeStreak,
          streak: arcadeStreak,
          locale: lang,
        });
      }
    };

    const copiedMsg = translateLobby(
      'daily_scorecard_copied',
      lang,
      lang === 'es'
        ? '¡Resumen diario copiado al portapapeles! 📋'
        : 'Daily scorecard copied to clipboard! 📋'
    );

    const performClipboardFallback = () => {
      const text = buildDailyScorecardText({
        snapshot,
        arcadeStreak,
        lang,
        dateStr: cfg.dateStr,
        utmSource: 'clipboard',
        includeUrl: true,
      });
      return copyScorecardText(text).then((copied) => {
        if (copied) {
          if (typeof FootyUI !== 'undefined' && typeof FootyUI.toast === 'function') {
            FootyUI.toast(copiedMsg, 'success');
          }
          trackShare('clipboard');
        }
        return { method: 'clipboard', copied, text };
      });
    };

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      const shareUrl = buildDailyScorecardUrl(lang, 'web_share');
      const shareBody = buildDailyScorecardText({
        snapshot,
        arcadeStreak,
        lang,
        dateStr: cfg.dateStr,
        utmSource: 'web_share',
        includeUrl: false,
      });
      const title = translateLobby(
        'daily_scorecard_title',
        lang,
        lang === 'es' ? 'Resumen Diario de Playmaker' : 'Playmaker Daily Scorecard'
      );
      try {
        return Promise.resolve(navigator.share({ title, text: shareBody, url: shareUrl }))
          .then(() => {
            trackShare('web_share');
            return { method: 'web_share', text: shareBody, url: shareUrl };
          })
          .catch((err) => {
            if (err && err.name === 'AbortError') {
              return { method: 'cancelled' };
            }
            return performClipboardFallback();
          });
      } catch (err) {
        if (err && err.name === 'AbortError') {
          return Promise.resolve({ method: 'cancelled' });
        }
      }
    }

    return performClipboardFallback();
  }

  function renderDailyProgressStrip(opts) {
    const cfg = opts || {};
    const lang = cfg.lang === 'es' ? 'es' : 'en';
    const strip =
      typeof document !== 'undefined' ? document.getElementById('fa-daily-progress-strip') : null;
    if (!strip) return null;

    if (typeof stopDailyStripCountdown === 'function') {
      try {
        stopDailyStripCountdown();
      } catch (_) {}
      stopDailyStripCountdown = null;
    }

    const progressApi =
      typeof FootyUI !== 'undefined' && FootyUI.FootyDailyProgress
        ? FootyUI.FootyDailyProgress
        : null;
    if (!progressApi || typeof progressApi.getSnapshot !== 'function') {
      return null;
    }

    const t = (k, paramsOrFallback, fb) => translateLobby(k, lang, paramsOrFallback, fb);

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

    const playedLabel = snapshot.allCompleted
      ? t(
          'daily_progress_completed',
          { completed: snapshot.completed, total: snapshot.total },
          `${snapshot.completed} / ${snapshot.total} COMPLETED`
        )
      : t(
          'daily_progress_played',
          { completed: snapshot.completed, total: snapshot.total },
          `${snapshot.completed} / ${snapshot.total} PLAYED TODAY`
        );
    const streakPillHtml =
      arcadeStreak > 0
        ? `<span id="fa-hub-arcade-streak-pill" class="fa-daily-strip-streak">${
            arcadeStreak === 1
              ? t('daily_streak_pill_one', lang === 'es' ? 'RACHA DE 1 DÍA' : '1-DAY STREAK')
              : t(
                  'daily_streak_pill',
                  { count: arcadeStreak },
                  lang === 'es' ? `RACHA DE ${arcadeStreak} DÍAS` : `${arcadeStreak}-DAY STREAK`
                )
          }</span>`
        : '';
    const resetLabel = t('daily_reset_in', lang === 'es' ? 'REINICIO EN' : 'NEXT RESET IN');
    const initialCountdown = progressApi.formatUtcCountdown();

    const segmentsHtml = snapshot.games
      .map((g) => {
        const segStatus = g.status || 'unplayed';
        return `<span class="fa-daily-strip-seg fa-daily-strip-seg--${segStatus}" title="${g.title}"></span>`;
      })
      .join('');

    const shareLabel = t(
      'daily_share_scorecard_btn',
      lang === 'es' ? 'COMPARTIR RESUMEN' : 'SHARE SCORECARD'
    );
    const buildShareBtnHtml = (isPrimary) =>
      `<button id="fa-hub-share-scorecard-btn" type="button" class="fa-daily-strip-share-btn${isPrimary ? ' fa-daily-strip-share-btn--primary' : ''}"><span class="material-symbols-outlined" aria-hidden="true">share</span><span>${shareLabel}</span></button>`;

    let actionHtml;
    if (!snapshot.allCompleted && snapshot.nextGame) {
      const nextGame = snapshot.nextGame;
      const playNextText = t(
        'play_next_game',
        { game: nextGame.title },
        `${lang === 'es' ? 'SIGUIENTE' : 'PLAY NEXT'}: ${nextGame.title}`
      );
      const leftText =
        snapshot.remaining === 1
          ? t('daily_left_one', lang === 'es' ? '1 RESTANTE' : '1 LEFT')
          : t(
              'daily_left_count',
              { count: snapshot.remaining },
              lang === 'es' ? `${snapshot.remaining} RESTANTES` : `${snapshot.remaining} LEFT`
            );
      const shareBtnHtml = snapshot.completed > 0 ? buildShareBtnHtml(false) : '';
      actionHtml = `${shareBtnHtml}<a id="fa-hub-next-game-cta" href="${nextGame.url}" class="fa-daily-strip-cta" data-game-id="${nextGame.id}"><span class="fa-daily-strip-cta-title">${playNextText}</span><span class="fa-daily-strip-cta-pill"><span>${leftText}</span><span class="material-symbols-outlined fa-daily-strip-cta-arrow" aria-hidden="true">arrow_forward</span></span></a>`;
    } else {
      const allDoneBadge = t(
        'daily_all_done_badge',
        { total: snapshot.total },
        lang === 'es'
          ? `TODOS LOS ${snapshot.total} COMPLETADOS`
          : `ALL ${snapshot.total} COMPLETED`
      );
      const shareBtnHtml = snapshot.completed > 0 ? buildShareBtnHtml(true) : '';
      actionHtml = `<div id="fa-hub-all-done-badge" class="fa-daily-strip-done-badge"><span class="material-symbols-outlined" style="font-size:16px" aria-hidden="true">check_circle</span><span>${allDoneBadge}</span></div>${shareBtnHtml}`;
    }

    strip.innerHTML = `<div class="fa-daily-strip-main"><div class="fa-daily-strip-meta"><span class="fa-daily-strip-count-group"><span class="fa-daily-strip-count">${playedLabel}</span>${streakPillHtml}</span><span class="fa-daily-strip-reset"><span class="material-symbols-outlined fa-daily-strip-clock" aria-hidden="true">schedule</span><span>${resetLabel}</span><span id="fa-hub-reset-timer" class="fa-daily-strip-timer">${initialCountdown}</span></span></div><div class="fa-daily-strip-segments" role="progressbar" aria-label="${playedLabel}" aria-valuemin="0" aria-valuemax="${snapshot.total}" aria-valuenow="${snapshot.completed}">${segmentsHtml}</div></div><div class="fa-daily-strip-action">${actionHtml}</div>`;

    if (strip.classList && typeof strip.classList.remove === 'function') {
      strip.classList.remove('hidden');
    }

    const timerEl =
      (typeof strip.querySelector === 'function'
        ? strip.querySelector('#fa-hub-reset-timer')
        : null) || document.getElementById('fa-hub-reset-timer');
    if (timerEl && typeof progressApi.startUtcCountdown === 'function') {
      stopDailyStripCountdown = progressApi.startUtcCountdown((formatted) => {
        timerEl.textContent = formatted;
      });
    }

    const shareBtnEl =
      (typeof strip.querySelector === 'function'
        ? strip.querySelector('#fa-hub-share-scorecard-btn')
        : null) || document.getElementById('fa-hub-share-scorecard-btn');
    if (shareBtnEl && typeof shareBtnEl.addEventListener === 'function' && snapshot.completed > 0) {
      shareBtnEl.addEventListener('click', () => {
        shareDailyScorecard({ snapshot, arcadeStreak, lang });
      });
    }

    const nextCtaEl =
      (typeof strip.querySelector === 'function'
        ? strip.querySelector('#fa-hub-next-game-cta')
        : null) || document.getElementById('fa-hub-next-game-cta');
    if (nextCtaEl && typeof nextCtaEl.addEventListener === 'function' && snapshot.nextGame) {
      nextCtaEl.addEventListener('click', () => {
        if (typeof FootyUI !== 'undefined' && typeof FootyUI.trackEvent === 'function') {
          FootyUI.trackEvent('next_game_cta_click', {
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
      ])
    );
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
    const catAria = translateLobby(
      'lobby_filter_categories_aria',
      lang,
      null,
      copy.filterCategoriesAria
    );
    const pillsHtml = CATEGORIES.map((cat) => {
      const active = activeCategory === cat;
      const label = translateLobby(`lobby_cat_${cat}`, lang, null, copy.categories[cat]);
      return `<button type="button" class="fa-filter-chip${active ? ' is-active' : ''}" data-category="${cat}" aria-pressed="${active ? 'true' : 'false'}">${label}</button>`;
    }).join('');
    const unplayedLabel = translateLobby('lobby_unplayed_only', lang, null, copy.unplayedOnly);
    const showingLabel = translateLobby(
      'lobby_showing_count',
      lang,
      { shown: shownCount, total: totalCount },
      copy.showingCount(shownCount, totalCount)
    );
    filterEl.innerHTML = `<div class="fa-filter-pills" role="group" aria-label="${catAria}">${pillsHtml}</div><div class="fa-filter-meta"><button type="button" class="fa-filter-toggle${unplayedOnly ? ' is-active' : ''}" data-filter-unplayed="true" aria-pressed="${unplayedOnly ? 'true' : 'false'}"><span class="material-symbols-outlined fa-filter-check" aria-hidden="true">check</span><span>${unplayedLabel}</span></button><span class="fa-filter-count" aria-live="polite">${showingLabel}</span></div>`;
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

  function renderGamesCatalog(games, { lang, grid, copy, storageMap, filterEl, filterState }) {
    const statsByGameId = new Map();
    const statusByGameId = new Map();
    const activeCategory =
      filterState && CATEGORIES.includes(filterState.category) ? filterState.category : 'all';
    const unplayedOnly = Boolean(filterState && filterState.unplayedOnly);

    try {
      // Separate live vs coming-soon for ordering (live first, sorted by status)
      const rawLiveGames = games.filter((g) => g.status !== 'coming_soon');
      const futureGames = games.filter((g) => g.status === 'coming_soon');

      const liveGames = rawLiveGames.map((game, originalIndex) => {
        let todayStatus = { status: 'unplayed' };
        let stats = { played: 0, won: 0, streak: 0, bestStreak: 0 };
        try {
          if (typeof FootyUI !== 'undefined' && typeof FootyUI.FootyStorage === 'function') {
            let storage = storageMap.get(game.id);
            if (!storage) {
              storage = new FootyUI.FootyStorage(game.id);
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

      const filteredLiveGames = liveGames.filter((game) => {
        if (activeCategory !== 'all' && game.category !== activeCategory) {
          return false;
        }
        if (unplayedOnly) {
          const st = (game.todayStatus && game.todayStatus.status) || 'unplayed';
          if (st === 'won' || st === 'partial' || st === 'loss') return false;
        }
        return true;
      });

      const visibleFutureGames = activeCategory === 'all' && !unplayedOnly ? futureGames : [];
      const orderedGames = [...filteredLiveGames, ...visibleFutureGames];

      renderFilterBar({
        filterEl,
        lang,
        copy,
        activeCategory,
        unplayedOnly,
        shownCount: filteredLiveGames.length,
        totalCount: liveGames.length,
      });

      const cards = [];
      if (orderedGames.length === 0) {
        const emptyEl = document.createElement('div');
        emptyEl.className = 'fa-lobby-empty col-span-full';
        const emptyTitle = translateLobby('lobby_empty_title', lang, null, copy.emptyTitle);
        const emptySubtitle = translateLobby(
          'lobby_empty_subtitle',
          lang,
          null,
          copy.emptySubtitle
        );
        const resetLabel = translateLobby('lobby_reset_filters', lang, null, copy.resetFilters);
        emptyEl.innerHTML = `<p class="fa-lobby-empty-title">${emptyTitle}</p><p class="fa-lobby-empty-subtitle">${emptySubtitle}</p><button type="button" class="fa-filter-reset-btn" data-filter-reset="true">${resetLabel}</button>`;
        cards.push(emptyEl);
      }

      orderedGames.forEach((game) => {
        // Derive Tailwind-like inline styles from accentHex
        const hex = game.accentHex || '#39ff14';
        const r = parseInt(hex.slice(1, 3), 16);
        const g = parseInt(hex.slice(3, 5), 16);
        const b = parseInt(hex.slice(5, 7), 16);
        const rgb = `${r},${g},${b}`;

        const isComingSoon = game.status === 'coming_soon';
        const todayStatus = game.todayStatus || { status: 'unplayed' };
        const stats = game.stats || { streak: 0 };
        const isNew =
          !isComingSoon && (typeof game.isNew === 'boolean' ? game.isNew : isNewGameFn(game));
        const metaCue = formatCardMeta(game, lang, copy);

        const renderBadge = (cls, icon, label, iconCls) =>
          `<span class="font-mono text-[10px] font-bold ${cls} rounded-full uppercase tracking-wider flex items-center gap-1"><span class="material-symbols-outlined${iconCls ? ' ' + iconCls : ''}" style="font-size:11px" aria-hidden="true">${icon}</span> ${label}</span>`;
        const newBadgeHtml = isNew
          ? renderBadge(
              'fa-new-game-tag bg-[#00f0ff]/15 border border-[#00f0ff]/40 text-[#00f0ff] px-2.5 py-1 shadow-sm shadow-[#00f0ff]/10',
              'auto_awesome',
              copy.newBadge,
              'text-[#00f0ff]'
            )
          : '';

        let badgeHtml = '';
        let ctaText = copy.playCta;
        let ctaStyle = `color:rgb(${rgb});`;
        const scoreStr =
          todayStatus.score !== undefined && todayStatus.maxScore !== undefined
            ? ` (${todayStatus.score}/${todayStatus.maxScore})`
            : '';

        if (isComingSoon) {
          badgeHtml = renderBadge(
            'bg-white/5 border border-white/10 text-on-surface-variant/60 px-3 py-1',
            'schedule',
            copy.comingSoonBadge
          );
          ctaText = copy.comingSoonCta;
        } else if (todayStatus.status === 'won') {
          badgeHtml = renderBadge(
            'fa-status-badge-won bg-[#39ff14]/15 border border-[#39ff14]/30 text-[#39ff14] px-3 py-1 shadow-sm',
            'check_circle',
            `${copy.solvedBadge}${scoreStr}`,
            'text-[#39ff14]'
          );
          ctaText = copy.viewResultCta;
        } else if (todayStatus.status === 'partial') {
          badgeHtml = renderBadge(
            'fa-status-badge-partial bg-amber-500/15 border border-amber-500/30 text-amber-400 px-3 py-1 shadow-sm',
            'military_tech',
            `${copy.partialBadge}${scoreStr}`,
            'text-amber-400'
          );
          ctaText = copy.viewResultCta;
        } else if (todayStatus.status === 'loss') {
          badgeHtml = renderBadge(
            'fa-status-badge-loss bg-[#ff4d4d]/15 border border-[#ff4d4d]/30 text-[#ff4d4d] px-3 py-1 shadow-sm',
            'dangerous',
            copy.missedBadge,
            'text-[#ff4d4d]'
          );
          ctaText = copy.viewResultCta;
        } else if (todayStatus.status === 'in_progress') {
          badgeHtml = renderBadge(
            'fa-status-badge-in-progress bg-orange-500/15 border border-orange-500/35 text-orange-400 px-3 py-1 shadow-sm animate-pulse',
            'timelapse',
            copy.inProgressBadge,
            'text-orange-400'
          );
          ctaText = copy.continueCta;
          ctaStyle = 'color:var(--fa-in-progress-text, #fb923c);';
        }

        const card = document.createElement(isComingSoon ? 'div' : 'a');
        if (!isComingSoon) {
          card.href = game.link;
          if (typeof card.setAttribute === 'function') {
            card.setAttribute('data-game-id', game.id);
            card.setAttribute('data-card-status', todayStatus.status || 'unplayed');
            if (game.category) card.setAttribute('data-category', game.category);
          }
        }
        card.className = `glass-card rounded-2xl p-6 flex flex-col justify-between min-h-[220px] ${isComingSoon ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer group'} block`;
        card.style.cssText = `--fa-accent-rgb:${rgb};`;
        if (isComingSoon) card.title = copy.comingSoonTitle;

        const metaCueHtml = metaCue ? `<div class="fa-card-format-cue">${metaCue}</div>` : '';
        card.innerHTML = `<div class="space-y-4"><div class="flex items-center justify-between"><span class="material-symbols-outlined text-4xl p-2 bg-black/30 rounded-xl" style="color:rgb(${rgb})" aria-hidden="true">${game.icon}</span><div class="flex items-center gap-2 flex-wrap justify-end">${newBadgeHtml}${badgeHtml}</div></div><div class="space-y-1"><h4 class="font-headline text-2xl uppercase italic tracking-wide ${isComingSoon ? '' : 'group-hover:transition-colors'}" style="color:rgb(${rgb})">${game.name}</h4><p class="text-on-surface-variant text-sm fa-wrap-card-copy">${game.description}</p>${metaCueHtml}</div></div><div class="flex items-center justify-between border-t border-white/5 pt-4 mt-4"><div class="flex items-center gap-3"><span class="text-xs font-mono uppercase tracking-wider font-bold" style="${ctaStyle}">${ctaText}</span>${stats.streak > 0 ? `<span class="text-[10px] font-mono text-on-surface-variant">${copy.streakText(stats.streak)}</span>` : ''}</div><span class="material-symbols-outlined text-on-surface-variant ${isComingSoon ? '' : 'group-hover:translate-x-1 transition-transform'}" aria-hidden="true">${isComingSoon ? 'lock' : 'arrow_forward'}</span></div>`;
        cards.push(card);
      });

      grid.innerHTML = '';
      appendCardsBatched(grid, cards);
    } catch (renderError) {
      console.error(copy.renderErrorLog, renderError);
      const fallbackCards = FALLBACK_GAMES.map((rawGame) => {
        const game = localizeGame(rawGame, lang);
        const card = document.createElement('a');
        card.href = game.link;
        if (typeof card.setAttribute === 'function') {
          card.setAttribute('data-game-id', game.id);
          card.setAttribute('data-card-status', 'unplayed');
        }
        card.className =
          'glass-card rounded-2xl p-6 flex flex-col justify-between min-h-[220px] cursor-pointer group block';
        card.innerHTML = `<div class="space-y-4"><span class="material-symbols-outlined text-4xl p-2 bg-black/30 rounded-xl text-accent" aria-hidden="true">${game.icon}</span><div><h4 class="font-headline text-2xl uppercase italic text-accent">${game.name}</h4><p class="text-on-surface-variant text-sm fa-wrap-card-copy">${game.description}</p></div></div>`;
        return card;
      });
      grid.innerHTML = '';
      appendCardsBatched(grid, fallbackCards);
    }

    return { storageMap, statsByGameId, statusByGameId };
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

    const renderCurrent = () =>
      renderGamesCatalog(currentGames, {
        lang,
        grid,
        copy,
        storageMap,
        filterEl,
        filterState,
      });

    const initialRender = renderCurrent();

    grid._faLobbyResetFilters = () => {
      filterState.category = 'all';
      filterState.unplayedOnly = false;
      renderCurrent();
    };

    if (filterEl && typeof filterEl.addEventListener === 'function') {
      filterEl._faLobbyOnClick = (event) => {
        const catBtn = findClickTarget(
          event && event.target,
          'button[data-category]',
          'data-category'
        );
        if (catBtn && typeof catBtn.getAttribute === 'function') {
          const nextCat = catBtn.getAttribute('data-category');
          if (CATEGORIES.includes(nextCat) && filterState.category !== nextCat) {
            filterState.category = nextCat;
            renderCurrent();
          }
          return;
        }
        const toggleBtn = findClickTarget(
          event && event.target,
          'button[data-filter-unplayed]',
          'data-filter-unplayed'
        );
        if (toggleBtn) {
          filterState.unplayedOnly = !filterState.unplayedOnly;
          renderCurrent();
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
        let card = null;
        if (event && event.target) {
          if (typeof event.target.closest === 'function') {
            card = event.target.closest('a[data-game-id]');
          } else if (
            typeof event.target.getAttribute === 'function' &&
            event.target.getAttribute('data-game-id') &&
            String(event.target.tagName || '').toUpperCase() === 'A'
          ) {
            card = event.target;
          }
        }
        if (!card || typeof card.getAttribute !== 'function') return;
        const toGame = card.getAttribute('data-game-id');
        if (!toGame) return;
        const cardStatus = card.getAttribute('data-card-status') || 'unplayed';
        if (typeof FootyUI !== 'undefined' && typeof FootyUI.trackEvent === 'function') {
          FootyUI.trackEvent('lobby_game_click', {
            to_game: toGame,
            card_status: cardStatus,
            locale: grid._faLobbyLang || lang,
          });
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
      if (
        preloadedStats &&
        typeof preloadedStats.forEach === 'function' &&
        preloadedStats.size > 0
      ) {
        preloadedStats.forEach((data) => {
          if (!data) return;
          totalPlayed += data.played || 0;
          totalWins += data.won || 0;
          bestStreak = Math.max(bestStreak, data.bestStreak || 0);
        });
      } else if (Array.isArray(preloadedStats) && preloadedStats.length > 0) {
        preloadedStats.forEach((data) => {
          if (!data) return;
          totalPlayed += data.played || 0;
          totalWins += data.won || 0;
          bestStreak = Math.max(bestStreak, data.bestStreak || 0);
        });
      } else {
        // Fallback: scan all footy_v2_* keys in localStorage (excluding in-progress keys)
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (!key?.startsWith('footy_v2_') || key.includes('_inprogress')) continue;
          const data = JSON.parse(localStorage.getItem(key) || '{}');
          totalPlayed += data.played || 0;
          totalWins += data.won || 0;
          bestStreak = Math.max(bestStreak, data.bestStreak || 0);
        }
      }
    } catch (e) {
      console.error('Stats error:', e);
    }

    const arcadeStreak = calculateArcadeStreak(preloadedStats);

    const playedEl = document.getElementById('global-played');
    const winsEl = document.getElementById('global-wins');
    const streakEl = document.getElementById('global-streak');
    const arcadeStreakEl = document.getElementById('global-arcade-streak');
    if (playedEl) playedEl.textContent = totalPlayed;
    if (winsEl) winsEl.textContent = totalWins;
    if (streakEl) streakEl.textContent = bestStreak;
    if (arcadeStreakEl) arcadeStreakEl.textContent = arcadeStreak;
  }

  function init(config) {
    const opts = config || {};
    const lang = opts.lang === 'es' ? 'es' : 'en';
    const gamesJsonUrl = opts.gamesJsonUrl || (lang === 'es' ? '../games.json' : 'games.json');
    const accentColor = opts.accentColor || '#39ff14';

    if (
      lang === 'es' &&
      typeof FootyI18n !== 'undefined' &&
      typeof FootyI18n.setLang === 'function'
    ) {
      FootyI18n.setLang('es');
    }
    if (typeof FootyUI !== 'undefined' && typeof FootyUI.initAccentColor === 'function') {
      FootyUI.initAccentColor(accentColor);
    }

    const startApp = () => {
      const renderResult = loadGames({ lang, gamesJsonUrl });
      calculateGlobalStats(renderResult && renderResult.statsByGameId);
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', startApp);
    } else {
      startApp();
    }
  }

  global.FootyLobby = {
    init,
    loadGames,
    calculateGlobalStats,
    calculateArcadeStreak,
    buildDailyScorecardUrl,
    buildDailyScorecardText,
    shareDailyScorecard,
    renderDailyProgressStrip,
    getCatalogSignature,
    formatCardMeta,
    isNewGame: isNewGameFn,
    getPuzzleNum: getPuzzleNumFn,
    CATEGORIES,
    FALLBACK_GAMES,
    LOCALE_STRINGS,
  };
})(typeof window !== 'undefined' ? window : globalThis);
