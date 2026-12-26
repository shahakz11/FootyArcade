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
    'open_challenge',
    'two_player',
    'transfers',
    'connections',
    'records',
    'logic',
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
      accentHex: '#059669',
      initialLives: 5,
      launchDate: '2026-07-27',
      cycleDays: 360,
      supportsPassAndPlay: true,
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
      supportsPassAndPlay: true,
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
      supportsPassAndPlay: true,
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
      supportsPassAndPlay: true,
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
      archiveLabel: '7-Day Archive',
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
      archiveLabel: 'Archivo 7 días',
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
  const tr = (k, fb, p, l) =>
    typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function'
      ? FootyI18n.tr(k, fb, p, l)
      : fb;
  const setAttr = (el, k, v) => {
    if (el?.setAttribute && (!el.getAttribute || el.getAttribute(k) !== v)) el.setAttribute(k, v);
  };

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
      parts.push(tr(`lobby_cat_${game.category}`, c.categories[game.category], null, lang));
    }
    if (typeof game?.initialLives === 'number' && game.initialLives > 0) {
      parts.push(
        game.initialLives === 1
          ? tr('lobby_lives_one', c.livesOne, null, lang)
          : tr(
              'lobby_lives_many',
              c.livesMany(game.initialLives),
              { count: game.initialLives },
              lang
            )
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
  const OFFLINE_PACK_KEY = 'footy_offline_pack_v1';
  const cloudSvg = (inner) =>
    `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>${inner}</svg>`;
  const CLOUD_CHECK_SVG = cloudSvg('<path d="m9.5 14 2 2 4-4"/>');
  const CLOUD_SAVE_SVG = cloudSvg('<path d="M12 12v6"/><path d="m9.5 15.5 2.5 2.5 2.5-2.5"/>');
  let offlinePackState = { status: 'save', lang: 'en', version: '' };
  let offlinePackTrigger = null;
  let offlineSwListenerBound = false;
  let offlinePackLastSource = 'manual';

  function resolveAssetVersion() {
    if (typeof document === 'undefined') return '';
    try {
      let fb = '';
      for (let s = document.scripts || [], i = s.length - 1; i >= 0; i--) {
        const src = s[i]?.getAttribute?.('src') || s[i]?.src || '';
        const m = src.match(/[?&]v=([^&]+)/);
        if (!m) continue;
        if (/(?:^|\/)footy-ui(?:\.min)?\.js(?:\?|$)/.test(src)) return decodeURIComponent(m[1]);
        if (!fb && /(?:^|\/)footy-(?:lobby|shell)(?:\.min)?\.js(?:\?|$)/.test(src))
          fb = decodeURIComponent(m[1]);
      }
      if (fb) return fb;
      const cm = (
        document.querySelector?.('link[href*="footy-ui"]')?.getAttribute?.('href') || ''
      ).match(/[?&]v=([^&]+)/);
      return cm ? decodeURIComponent(cm[1]) : '';
    } catch (_) {
      return '';
    }
  }

  // BEGIN GENERATED: DAILY_PACK_LAZY_CHUNKS (from games/footy-ui.min.js — run `npm run build:runtime`)
  const DAILY_PACK_LAZY_CHUNKS = [
    'chunk-2R7W2UI6.js',
    'chunk-D5AEM6ST.js',
    'chunk-HHMCCGHL.js',
    'chunk-KJIIW75D.js',
    'chunk-NWOGPJ3Z.js',
    'chunk-OS7GAGEE.js',
    'chunk-SBPUZCH6.js',
    'chunk-SOCTYQA5.js',
    'chunk-WBZD5W2V.js',
    'modal-7VVAA43T.js',
    'onboarding-XOZFVKXZ.js',
    'settings-SYHG3VHC.js',
    'share-PLXGCN5T.js',
    'stats-DFNLMMBM.js',
    'var-CDUZD74V.js',
  ];
  // END GENERATED: DAILY_PACK_LAZY_CHUNKS

  function buildDailyPackUrls(games, lang) {
    const l = lang === 'es' ? 'es' : 'en';
    const v = resolveAssetVersion();
    const q = v ? `?v=${encodeURIComponent(v)}` : '';
    const urls = [];
    const seen = new Set();
    const add = (u) => u && !seen.has(u) && (seen.add(u), urls.push(u));
    add(l === 'es' ? '/es/' : '/');
    (Array.isArray(games) && games.length ? games : FALLBACK_GAMES).forEach((g) => {
      if (!g?.id || g.status === 'coming_soon') return;
      add(`${l === 'es' ? '/es' : ''}/games/${g.id}.html`);
      add(`/games/engines/${g.id}.min.js${q}`);
    });
    [
      'footy-ui-deferred.min.css',
      'footy-lobby-deferred.min.css',
      'footy-engine-kit.min.js',
      'footy-pass-and-play.min.js',
      'footy-top10-engine.min.js',
      'footy-permalink.min.js',
      `footy-i18n.${l}.min.js`,
      'catalog/players/_seed.json',
      'catalog/clubs/_seed.json',
    ].forEach((p) => add(`/games/${p}${q}`));
    DAILY_PACK_LAZY_CHUNKS.forEach((chunk) => add(`/games/chunks/${chunk}`));
    add('/assets/playmaker_header_logo.png');
    return urls;
  }

  function shouldAutoPrefetchDailyPack() {
    if (typeof navigator === 'undefined' || navigator.onLine === false) return false;
    const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (c?.saveData === true) return false;
    const e = String(c?.effectiveType || '').toLowerCase();
    return e !== '2g' && e !== 'slow-2g';
  }

  const packStamp = (l, v) => `${l}|${v || ''}`;
  const isPackReady = (l, v) => {
    try {
      return global.localStorage?.getItem?.(OFFLINE_PACK_KEY) === packStamp(l, v);
    } catch (_) {
      return false;
    }
  };

  function syncOfflinePackStateForToday(lang) {
    const l = lang === 'es' ? 'es' : offlinePackState.lang === 'es' ? 'es' : 'en';
    const v = resolveAssetVersion();
    const ready = isPackReady(l, v);
    const nextStatus = ready
      ? 'ready'
      : offlinePackState.lang === l &&
          offlinePackState.version === v &&
          offlinePackState.status === 'saving'
        ? 'saving'
        : 'save';
    if (
      offlinePackState.lang !== l ||
      offlinePackState.version !== v ||
      offlinePackState.status !== nextStatus
    ) {
      offlinePackState = {
        status: nextStatus,
        lang: l,
        version: v,
      };
      return true;
    }
    return false;
  }

  function getOfflinePillMeta(status, lang) {
    const isEs = lang === 'es';
    if (status === 'ready')
      return [isEs ? 'Listo Sin Conexión' : 'Offline Ready', CLOUD_CHECK_SVG, true, false];
    if (status === 'saving')
      return [isEs ? 'Guardando...' : 'Saving...', CLOUD_SAVE_SVG, false, true];
    return [isEs ? 'Guardar Offline' : 'Save Offline', CLOUD_SAVE_SVG, false, false];
  }

  function syncOfflinePillDom(lang) {
    const btn = typeof document !== 'undefined' && document.getElementById('fa-hub-offline-pill');
    if (!btn) return;
    const [label, icon, ready, saving] = getOfflinePillMeta(
      offlinePackState.status,
      lang || offlinePackState.lang
    );
    btn.classList?.toggle?.('is-ready', ready);
    setAttr(btn, 'data-offline-state', offlinePackState.status);
    setAttr(btn, 'aria-busy', saving ? 'true' : 'false');
    btn.disabled = saving;
    btn.innerHTML = `${icon}<span>${label}</span>`;
  }

  function scheduleDailyOfflinePrefetch(getGames, lang) {
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : null;
    if (!sw?.ready) return;
    const l = lang === 'es' ? 'es' : 'en';
    const v = resolveAssetVersion();
    offlinePackState = {
      status: isPackReady(l, v) ? 'ready' : 'save',
      lang: l,
      version: v,
    };

    if (!offlineSwListenerBound && sw.addEventListener) {
      offlineSwListenerBound = true;
      sw.addEventListener('message', (ev) => {
        const m = ev?.data;
        if (m?.type !== 'DAILY_PACK_STATUS') return;
        const today = getUtcTodayStr();
        const currentVersion = resolveAssetVersion();
        const ready = Boolean(m.ready);
        const cachedCount = Number.isFinite(Number(m.cachedCount)) ? Number(m.cachedCount) : 0;
        const totalCount = Number.isFinite(Number(m.totalCount)) ? Number(m.totalCount) : 0;
        const dateKey = m.dateKey || today;
        const triggerSource = offlinePackLastSource === 'manual' ? 'manual' : 'auto_prefetch';
        offlinePackState = {
          ...offlinePackState,
          status: ready ? 'ready' : 'save',
          version: currentVersion,
        };
        if (ready) {
          try {
            global.localStorage?.setItem?.(
              OFFLINE_PACK_KEY,
              packStamp(offlinePackState.lang, currentVersion)
            );
          } catch (_) {}
        }
        syncOfflinePillDom(offlinePackState.lang);
        ui()?.trackEvent?.('offline_pack_ready', {
          locale: offlinePackState.lang,
          ready,
          cached_count: cachedCount,
          total_count: totalCount,
          date_key: dateKey,
          trigger_source: triggerSource,
          method: triggerSource,
          extraDetails: 'surface: lobby_offline_pack',
        });
      });
    }

    const trigger = (source = 'manual') => {
      const triggerSource = source === 'manual' ? 'manual' : 'auto_prefetch';
      const today = getUtcTodayStr();
      const currentVersion = resolveAssetVersion();
      const urls = buildDailyPackUrls(
        typeof getGames === 'function' ? getGames() : FALLBACK_GAMES,
        l
      );
      if (!urls.length) return false;
      offlinePackLastSource = triggerSource;
      offlinePackState = { status: 'saving', lang: l, version: currentVersion };
      syncOfflinePillDom(l);
      Promise.resolve(sw.ready)
        .then((reg) => {
          const target = reg?.active || sw.controller;
          if (!target?.postMessage) throw 0;
          target.postMessage({ type: 'CACHE_DAILY_PACK', urls, dateKey: today });
        })
        .catch(() => {
          offlinePackState.status = 'save';
          syncOfflinePillDom(l);
        });
      return true;
    };

    offlinePackTrigger = trigger;

    Promise.resolve(sw.ready)
      .then(() => {
        const currentVersion = resolveAssetVersion();
        const ready = isPackReady(l, currentVersion);
        if (ready) {
          offlinePackState = { status: 'ready', lang: l, version: currentVersion };
        } else if (
          offlinePackState.lang !== l ||
          offlinePackState.version !== currentVersion ||
          offlinePackState.status !== 'saving'
        ) {
          offlinePackState = { status: 'save', lang: l, version: currentVersion };
        }
        syncOfflinePillDom(l);
      })
      .catch(() => {});
  }

  function parseUtcDateMs(str) {
    if (!str) return null;
    const p = String(str).split('-').map(Number);
    return p.length === 3 && !p.some(Number.isNaN) ? Date.UTC(p[0], p[1] - 1, p[2]) : null;
  }

  function getLaunchDaysDiff(launchStr, targetDate) {
    const launchUtc = parseUtcDateMs(launchStr);
    if (launchUtc === null) return null;
    const targetUtc =
      typeof targetDate === 'string' && UTC_DATE_RE.test(targetDate)
        ? parseUtcDateMs(targetDate)
        : (() => {
            const d = targetDate instanceof Date ? targetDate : new Date();
            return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
          })();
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

  function readArcadeStreakStateLocal() {
    if (
      typeof window !== 'undefined' &&
      window.FootyUI &&
      typeof window.FootyUI.getArcadeStreakState === 'function'
    ) {
      return window.FootyUI.getArcadeStreakState();
    }
    try {
      const raw =
        typeof localStorage !== 'undefined' && localStorage.getItem('footy_v2_arcade_streak');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch (_) {}
    return null;
  }

  function computeLongestRunFromSets(playedSet, frozenSet) {
    const sorted = Array.from(playedSet).sort();
    if (!sorted.length) return 0;
    let best = 1;
    let run = 1;
    for (let i = 1; i < sorted.length; i++) {
      const prevMs = parseUtcDateMs(sorted[i - 1]);
      const currMs = parseUtcDateMs(sorted[i]);
      if (prevMs === null || currMs === null) continue;
      const diff = Math.round((currMs - prevMs) / 86400000);
      if (diff === 1) {
        run++;
      } else if (diff === 2) {
        const gapDay = shiftUtcDateStr(sorted[i - 1], 1);
        if (gapDay && frozenSet.has(gapDay)) run++;
        else run = 1;
      } else if (diff > 2) {
        run = 1;
      }
      if (run > best) best = run;
    }
    return best;
  }

  const _arcadeStreakSummaryCache = typeof WeakMap === 'function' ? new WeakMap() : null;

  function calculateArcadeStreakSummary(preloadedStats, referenceDate) {
    if (
      _arcadeStreakSummaryCache &&
      preloadedStats &&
      typeof preloadedStats === 'object' &&
      referenceDate === undefined &&
      _arcadeStreakSummaryCache.has(preloadedStats)
    ) {
      return _arcadeStreakSummaryCache.get(preloadedStats);
    }
    const dates = new Set();
    try {
      forEachStatRecord(preloadedStats, (data) => collectPlayedDatesFromRecord(data, dates));
    } catch (_) {
      return { currentArcadeStreak: 0, bestArcadeStreak: 0, freezes: 0, playedToday: false };
    }

    const stored = readArcadeStreakStateLocal();
    const repairedDates = Array.isArray(stored?.repairedDates)
      ? stored.repairedDates.filter((d) => typeof d === 'string' && UTC_DATE_RE.test(d))
      : [];
    for (const rd of repairedDates) dates.add(rd);

    const frozenSet = new Set(
      (Array.isArray(stored?.frozenDates) ? stored.frozenDates : []).filter(
        (d) => typeof d === 'string' && UTC_DATE_RE.test(d) && !dates.has(d)
      )
    );

    const today = getUtcTodayStr(referenceDate);
    const yesterday = shiftUtcDateStr(today, -1);
    const twoDaysAgo = shiftUtcDateStr(today, -2);
    const playedToday = dates.has(today);
    const playedYesterday = Boolean(yesterday && dates.has(yesterday));
    const frozenYesterday = Boolean(yesterday && !playedYesterday && frozenSet.has(yesterday));

    const walkFrom = (startDate) => {
      let cur = startDate;
      let count = 0;
      while (cur) {
        if (dates.has(cur)) {
          count++;
          cur = shiftUtcDateStr(cur, -1);
        } else if (frozenSet.has(cur)) {
          cur = shiftUtcDateStr(cur, -1);
        } else {
          break;
        }
      }
      return count;
    };

    const todayMs = parseUtcDateMs(today);
    const storedLastMs = parseUtcDateMs(stored?.lastPlayedDate);
    const storedDiff =
      todayMs !== null && storedLastMs !== null
        ? Math.round((todayMs - storedLastMs) / 86400000)
        : null;
    const storedCurrent = Math.max(0, Math.floor(Number(stored?.current) || 0));

    let streak = 0;
    if (playedToday) {
      streak = walkFrom(today);
    } else if (playedYesterday) {
      streak = walkFrom(yesterday);
    }
    if (streak === 0 && storedCurrent > 0 && (storedDiff === 0 || storedDiff === 1)) {
      streak = storedCurrent;
    }

    const freezes = Math.max(0, Math.min(2, Math.floor(Number(stored?.freezes) || 0)));

    let comebackStatus = 'none';
    let recoverableStreak = 0;
    let missedDate = null;
    let isRecoverable = false;

    if (!playedToday && !playedYesterday && yesterday) {
      let gapStreak = twoDaysAgo ? walkFrom(twoDaysAgo) : 0;
      if (gapStreak === 0 && storedCurrent > 0 && storedDiff === 2) {
        gapStreak = storedCurrent;
      }
      if (gapStreak > 0) {
        missedDate = yesterday;
        recoverableStreak = gapStreak;
        isRecoverable = true;
        if (frozenYesterday) {
          streak = gapStreak;
          comebackStatus = 'frozen_grace';
        } else if (freezes > 0) {
          comebackStatus = 'freeze_ready';
        } else {
          comebackStatus = 'repair_available';
        }
      }
    }

    const longestRun = computeLongestRunFromSets(dates, frozenSet);
    const storedBest = Math.max(0, Math.floor(Number(stored?.best) || 0));
    const bestArcadeStreak = Math.max(storedBest, streak, recoverableStreak, longestRun);

    const result = {
      currentArcadeStreak: streak,
      bestArcadeStreak,
      freezes,
      playedToday,
      comebackStatus,
      recoverableStreak,
      missedDate,
      isRecoverable,
    };
    if (
      _arcadeStreakSummaryCache &&
      preloadedStats &&
      typeof preloadedStats === 'object' &&
      referenceDate === undefined
    ) {
      _arcadeStreakSummaryCache.set(preloadedStats, result);
    }
    return result;
  }

  function calculateArcadeStreak(preloadedStats, referenceDate) {
    return calculateArcadeStreakSummary(preloadedStats, referenceDate).currentArcadeStreak;
  }

  function formatLocalResetLabel(isEs) {
    const helper = ui()?.formatLocalUtcResetTime;
    if (typeof helper === 'function') {
      try {
        const res = helper({ isEs });
        if (res && typeof res.label === 'string' && res.label) {
          return res.label;
        }
      } catch (_) {}
    }
    try {
      const now = new Date();
      const nextUtc = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0)
      );
      const localTime = new Intl.DateTimeFormat(isEs ? 'es-ES' : 'en-US', {
        hour: '2-digit',
        minute: '2-digit',
      }).format(nextUtc);
      return isEs ? `00:00 UTC (${localTime} hora local)` : `00:00 UTC (${localTime} local)`;
    } catch (_) {
      return '00:00 UTC';
    }
  }

  function isStreakRiskDismissedTodayLocal() {
    const today = getUtcTodayStr();
    try {
      if (
        typeof sessionStorage !== 'undefined' &&
        sessionStorage.getItem('footy_v2_streak_risk_dismissed') === today
      ) {
        return true;
      }
      if (
        typeof localStorage !== 'undefined' &&
        localStorage.getItem('footy_v2_streak_risk_dismissed') === today
      ) {
        return true;
      }
    } catch (_) {}
    return false;
  }

  function dismissStreakRiskTodayLocal() {
    const today = getUtcTodayStr();
    try {
      if (typeof sessionStorage !== 'undefined')
        sessionStorage.setItem('footy_v2_streak_risk_dismissed', today);
    } catch (_) {}
    try {
      if (typeof localStorage !== 'undefined')
        localStorage.setItem('footy_v2_streak_risk_dismissed', today);
    } catch (_) {}
  }

  function resolveLobbyComebackCtaTarget(comebackStatus, opts) {
    if (!comebackStatus || comebackStatus === 'none') return null;
    const cfg = opts || {};
    const isEs = cfg.lang === 'es';
    const prefix = isEs ? '/es/games/' : '/games/';
    const snapshot = cfg.snapshot || null;
    const statsByGameId = cfg.statsByGameId || null;
    const registry = ui()?.GAMES_REGISTRY || [];
    const gameList =
      Array.isArray(snapshot?.games) && snapshot.games.length ? snapshot.games : registry;
    const getPuzzleNum = ui()?.getGamePuzzleNum;
    const today = getUtcTodayStr(cfg.referenceDate);
    const yesterday = shiftUtcDateStr(today, -1);

    const readGameRecord = (id) => {
      if (statsByGameId && Object.hasOwn(statsByGameId, id)) return statsByGameId[id];
      try {
        const raw = typeof localStorage !== 'undefined' && localStorage.getItem(`footy_v2_${id}`);
        if (raw) return JSON.parse(raw);
      } catch (_) {}
      return null;
    };

    if (comebackStatus === 'repair_available') {
      for (const g of gameList) {
        const id = g?.id;
        if (!id) continue;
        const regEntry = registry.find((r) => r.id === id) || g;
        const yNum =
          typeof getPuzzleNum === 'function'
            ? yesterday
              ? getPuzzleNum(regEntry, yesterday)
              : getPuzzleNum(regEntry, today) - 1
            : 1;
        if (yNum < 1) continue;
        const rec = readGameRecord(id);
        const hist = rec?.history || {};
        if (!hist[`bit_${yNum}`] && !hist[String(yNum)]) {
          return { gameId: id, href: `${prefix}${id}_d1.html`, kind: 'repair' };
        }
      }
      const fallbackId = gameList[0]?.id || 'top_transfers';
      return { gameId: fallbackId, href: `${prefix}${fallbackId}_d1.html`, kind: 'repair' };
    }

    if (snapshot?.nextGame?.id) {
      return {
        gameId: snapshot.nextGame.id,
        href: `${prefix}${snapshot.nextGame.id}.html`,
        kind: 'play_today',
      };
    }
    const completedStatuses = new Set(['won', 'partial', 'loss']);
    for (const g of gameList) {
      const id = g?.id;
      if (!id) continue;
      if (g?.status && completedStatuses.has(g.status)) continue;
      const rec = readGameRecord(id);
      if (rec?.lastPlayedDate !== today) {
        return { gameId: id, href: `${prefix}${id}.html`, kind: 'play_today' };
      }
    }
    const fallbackId = gameList[0]?.id || 'top_transfers';
    return { gameId: fallbackId, href: `${prefix}${fallbackId}.html`, kind: 'play_today' };
  }

  function renderLobbyStreakRiskBanner(strip, opts) {
    if (!strip || typeof document === 'undefined') return;
    const existing = document.getElementById('fa-streak-risk-banner');
    const {
      arcadeStreak,
      completed,
      freezes,
      lang,
      comebackStatus = 'none',
      recoverableStreak = 0,
      snapshot = null,
      nextGame: explicitNextGame = null,
      statsByGameId = null,
    } = opts;
    const isEs = lang === 'es';
    const displayStreak = arcadeStreak > 0 ? arcadeStreak : recoverableStreak;
    const isComeback = comebackStatus !== 'none' && displayStreak > 0;

    if ((!isComeback && arcadeStreak < 2) || completed > 0 || isStreakRiskDismissedTodayLocal()) {
      existing?.remove?.();
      return;
    }
    const banner = existing || document.createElement('div');
    banner.id = 'fa-streak-risk-banner';
    banner.setAttribute('role', 'status');

    const resetLabel = formatLocalResetLabel(isEs);
    const dismissAria = tr(
      'streak_risk_dismiss_aria',
      isEs ? 'Ocultar aviso de racha' : 'Dismiss streak alert',
      null,
      lang
    );

    if (isComeback) {
      const isRepair = comebackStatus === 'repair_available';
      const variantCls = isRepair
        ? 'fa-streak-risk-banner--repair'
        : 'fa-streak-risk-banner--frost';
      banner.className = `fa-streak-risk-banner fa-streak-risk-banner--comeback ${variantCls} mb-3`;
      banner.setAttribute('data-comeback-status', comebackStatus);

      const iconText = isRepair ? '🛠️' : '❄️';
      const titleText = isRepair
        ? tr(
            'streak_comeback_repair_title',
            isEs
              ? `¡Tu Racha Jugada de ${displayStreak} días se puede reparar!`
              : `Your ${displayStreak}-day Played Streak can be repaired!`,
            { count: displayStreak },
            lang
          )
        : tr(
            'streak_comeback_freeze_title',
            isEs
              ? `¡Tu Racha Jugada de ${displayStreak} días está protegida!`
              : `Your ${displayStreak}-day Played Streak is protected!`,
            { count: displayStreak },
            lang
          );
      const descText = isRepair
        ? tr(
            'streak_comeback_repair_desc',
            isEs
              ? `Completa 1 puzzle del archivo de ayer antes de ${resetLabel} para restaurar tu racha.`
              : `Complete 1 yesterday archive puzzle before ${resetLabel} to restore your streak.`,
            { resetTime: resetLabel },
            lang
          )
        : comebackStatus === 'frozen_grace'
          ? tr(
              'streak_comeback_frozen_desc',
              isEs
                ? `Ayer está cubierto por un Escudo de Racha. Completa 1 juego hoy antes de ${resetLabel} para extender tu racha.`
                : `Yesterday is covered by a Streak Freeze. Complete 1 game today before ${resetLabel} to extend your streak.`,
              { resetTime: resetLabel },
              lang
            )
          : tr(
              'streak_comeback_freeze_desc',
              isEs
                ? `Juega 1 partida hoy antes de ${resetLabel} para aplicar tu Escudo de Racha y mantenerla viva.`
                : `Play 1 game today before ${resetLabel} to apply your Streak Freeze and keep it alive.`,
              { resetTime: resetLabel },
              lang
            );
      const ctaText = isRepair
        ? tr(
            'streak_comeback_repair_cta',
            isEs ? 'Reparar puzzle de ayer' : "Repair Yesterday's Puzzle",
            null,
            lang
          )
        : tr(
            'streak_comeback_play_cta',
            isEs ? 'Jugar hoy para salvar' : 'Play Today to Save',
            null,
            lang
          );
      const target = resolveLobbyComebackCtaTarget(comebackStatus, {
        lang,
        snapshot,
        statsByGameId,
      });
      const ctaHref =
        target?.href || (isEs ? '/es/games/top_transfers.html' : '/games/top_transfers.html');
      const ctaCls = isRepair
        ? 'fa-streak-risk-cta fa-streak-risk-cta--repair'
        : 'fa-streak-risk-cta fa-streak-risk-cta--frost';

      banner.innerHTML =
        `<div class="fa-streak-risk-copy"><strong class="fa-streak-risk-title"><span aria-hidden="true">${iconText}</span> ${titleText}</strong>` +
        `<span class="fa-streak-risk-desc">${descText}</span></div>` +
        `<div class="fa-streak-risk-actions">` +
        `<a id="fa-streak-comeback-cta" href="${ctaHref}" class="${ctaCls}" data-comeback-action="${target?.kind || ''}">${ctaText}</a>` +
        `<button type="button" id="fa-streak-risk-dismiss-btn" class="fa-streak-risk-dismiss" aria-label="${dismissAria}">✕</button>` +
        `</div>`;
    } else {
      banner.className = 'fa-streak-risk-banner mb-3';
      banner.removeAttribute?.('data-comeback-status');

      const titleText = tr(
        'streak_risk_title',
        isEs
          ? `¡Tu Racha Jugada de ${arcadeStreak} días está en riesgo!`
          : `Your ${arcadeStreak}-day Played Streak is at risk!`,
        { count: arcadeStreak },
        lang
      );
      const descText = tr(
        'streak_risk_desc',
        isEs
          ? `Completa 1 juego hoy antes de ${resetLabel}.`
          : `Complete 1 game today before ${resetLabel}.`,
        { resetTime: resetLabel },
        lang
      );
      const freezeText =
        freezes > 0
          ? ` · ❄️ ${tr(
              'streak_risk_freeze_note',
              isEs
                ? `${freezes} escudo${freezes > 1 ? 's' : ''} listo${freezes > 1 ? 's' : ''}`
                : `${freezes} freeze${freezes > 1 ? 's' : ''} ready`,
              { count: freezes },
              lang
            )}`
          : '';
      const nextGame = explicitNextGame || snapshot?.nextGame || null;
      const escAttr = (val) =>
        String(val ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      const playLabel = nextGame?.title
        ? tr(
            'streak_risk_play_cta',
            isEs ? `Jugar ${nextGame.title}` : `Play ${nextGame.title}`,
            { game: nextGame.title },
            lang
          )
        : tr('streak_risk_play_fallback', isEs ? 'Jugar Siguiente' : 'Play Next Game', null, lang);
      const playBtnHtml =
        nextGame && nextGame.url
          ? `<a id="fa-streak-risk-play-btn" href="${escAttr(nextGame.url)}" class="fa-streak-risk-cta fa-streak-risk-play-cta">${escAttr(playLabel)} <span aria-hidden="true">→</span></a>`
          : '';
      const ctaText = tr('streak_risk_cta', isEs ? 'Recordatorio' : 'Remind Me', null, lang);

      banner.innerHTML =
        `<div class="fa-streak-risk-copy"><strong class="fa-streak-risk-title">🔥 ${titleText}</strong>` +
        `<span class="fa-streak-risk-desc">${descText}${freezeText}</span></div>` +
        `<div class="fa-streak-risk-actions">` +
        playBtnHtml +
        `<button type="button" id="fa-streak-risk-remind-btn" class="fa-streak-risk-cta fa-streak-risk-remind-cta">${ctaText}</button>` +
        `<button type="button" id="fa-streak-risk-dismiss-btn" class="fa-streak-risk-dismiss" aria-label="${dismissAria}">✕</button>` +
        `</div>`;
    }

    if (!existing && strip.parentNode) {
      strip.parentNode.insertBefore(banner, strip);
    }
    const todayKey = getUtcTodayStr();
    const bannerFreezes = Number.isFinite(freezes) ? freezes : 0;
    const bannerViewKey = 'fa_streak_risk_banner_viewed_lobby';
    let alreadyViewedToday = false;
    try {
      if (typeof sessionStorage !== 'undefined') {
        alreadyViewedToday = sessionStorage.getItem(bannerViewKey) === todayKey;
        if (!alreadyViewedToday) sessionStorage.setItem(bannerViewKey, todayKey);
      }
    } catch (_) {}
    if (!alreadyViewedToday) {
      ui()?.trackEvent?.('streak_risk_banner_view', {
        surface: 'lobby',
        arcade_streak: displayStreak,
        streak_freezes_remaining: bannerFreezes,
        date_key: todayKey,
      });
    }
    banner.querySelector('#fa-streak-risk-dismiss-btn')?.addEventListener('click', () => {
      dismissStreakRiskTodayLocal();
      ui()?.trackEvent?.('streak_risk_banner_dismiss', {
        surface: 'lobby',
        arcade_streak: displayStreak,
        streak_freezes_remaining: bannerFreezes,
        date_key: todayKey,
      });
      banner.remove?.();
      document.getElementById('stats-streak-risk-banner')?.remove?.();
    });
    const remindBtn = banner.querySelector('#fa-streak-risk-remind-btn');
    remindBtn?.addEventListener('click', () => {
      ui()?.trackEvent?.('reminder_cta_click', {
        from_game: 'lobby',
        daily_completed: completed,
        locale: lang || (isEs ? 'es' : 'en'),
        entry_source: 'lobby_streak_risk_banner',
      });
      ui()?.openSettingsModal?.(remindBtn, { focusSection: 'reminders' });
    });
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

  const scTitle = (l) =>
    tr(
      'daily_scorecard_title',
      l === 'es' ? 'Resumen Diario de Playmaker' : 'Playmaker Daily Scorecard',
      null,
      l
    );
  const trackScShare = (
    method,
    shareChannel,
    share_surface,
    shareUrl,
    snapshot,
    streak,
    locale,
    extra
  ) =>
    ui()?.trackEvent?.('daily_scorecard_share', {
      method,
      shareChannel,
      share_surface,
      shareUrl,
      daily_completed: snapshot.completed,
      streak,
      locale,
      ...extra,
    });

  function buildDailyScorecardText(opts) {
    const cfg = opts || {};
    const { lang, snapshot, arcadeStreak } = resolveScorecardContext(cfg);
    const isEs = lang === 'es';
    const dateStr = getUtcTodayStr(cfg.dateStr);
    const title = scTitle(lang);
    const completedLine = tr(
      'daily_scorecard_completed',
      isEs
        ? `${snapshot.completed}/${snapshot.total} Completados`
        : `${snapshot.completed}/${snapshot.total} Completed`,
      { completed: snapshot.completed, total: snapshot.total },
      lang
    );

    const rawGrid = (snapshot.games || [])
      .map((g) => ({ won: '🟩', partial: '🟨', loss: '🟥' })[g?.status] || '⬛')
      .join('');
    const emojiGrid = ui()?.remapEmojiGrid ? ui().remapEmojiGrid(rawGrid) : rawGrid;

    const lines = [`⚽ ${title} · ${dateStr}`, completedLine, emojiGrid];
    if (arcadeStreak > 0) {
      const streakLine =
        arcadeStreak === 1
          ? tr(
              'daily_scorecard_streak_one',
              isEs ? 'Racha Arcade de 1 día' : '1-day Arcade Streak',
              null,
              lang
            )
          : tr(
              'daily_scorecard_streak',
              isEs ? `Racha Arcade de ${arcadeStreak} días` : `${arcadeStreak}-day Arcade Streak`,
              { count: arcadeStreak },
              lang
            );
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
    const trackShare = (method, ch, url) =>
      trackScShare(method, ch, 'lobby_daily_scorecard', url, snapshot, arcadeStreak, lang);
    const copiedMsg = tr(
      'daily_scorecard_copied',
      isEs
        ? '¡Resumen diario copiado al portapapeles! 📋'
        : 'Daily scorecard copied to clipboard! 📋',
      null,
      lang
    );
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
      return Promise.resolve()
        .then(() => navigator.share({ title: scTitle(lang), text: shareBody, url: shareUrl }))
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
    const re = /footy-(?:lobby|shell)(?:\.min)?\.js/i;
    const scripts =
      (typeof document !== 'undefined' && document.querySelectorAll?.('script[src]')) || [];
    let baseUrl = '';
    for (const s of scripts) {
      const src = s.getAttribute?.('src') || s.src || '';
      if (re.test(src)) {
        baseUrl = src;
        break;
      }
    }
    if (baseUrl) {
      const replaced = baseUrl.replace(re, 'footy-scorecard-image.min.js');
      try {
        return new URL(replaced, global.location?.href || 'https://playmaker.best/').href;
      } catch (_) {
        return replaced;
      }
    }
    return `${global.location?.pathname?.includes('/es/') ? '../' : ''}games/footy-scorecard-image.min.js`;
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
    const shareUrl = buildDailyScorecardUrl(lang, 'image');
    const trackShare = (method, extra) =>
      trackScShare(
        method,
        'image',
        'lobby_daily_scorecard_image',
        shareUrl,
        snapshot,
        arcadeStreak,
        lang,
        extra
      );

    const errToast = () =>
      ui()?.toast?.(tr('img_err', isEs ? 'Error PNG.' : 'PNG error.', null, lang), 'error');

    try {
      const renderer = await loadScorecardImageModule(cfg.loadRenderer);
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
          filename: `playmaker-daily-${dateStr}.png`,
          title: scTitle(lang),
          text: buildDailyScorecardText({
            snapshot,
            arcadeStreak,
            lang,
            dateStr,
            utmSource: 'image',
            includeUrl: true,
          }),
          canvasFactory: cfg.canvasFactory,
          navigatorObj: cfg.navigatorObj,
          FileCtor: cfg.FileCtor,
          downloadImpl: cfg.downloadImpl,
        }
      );

      if (result.method === 'web_share_image' || result.method === 'cancelled') {
        trackShare(result.method === 'cancelled' ? 'native_share_cancelled' : result.method);
      } else if (result.downloaded === false) {
        errToast();
        trackShare('image_download_failed', { outcome_reason: 'download_unavailable' });
      } else {
        ui()?.toast?.(tr('img_ok', isEs ? '¡PNG listo!' : 'PNG saved!', null, lang), 'success');
        trackShare('image_download');
      }
      return result;
    } catch (err) {
      const outcome_reason =
        String(err?.name || 'unknown_error')
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 48) || 'unknown_error';
      errToast();
      trackShare('image_error', { outcome_reason });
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

    const snapshot = progressApi.getSnapshot({
      games: Array.isArray(cfg.games) && cfg.games.length ? cfg.games : undefined,
      statusByGameId: cfg.statusByGameId || undefined,
      context: 'hub',
      lang,
    });
    const streakSummary = calculateArcadeStreakSummary(cfg.statsByGameId);
    const arcadeStreak =
      typeof cfg.arcadeStreak === 'number' ? cfg.arcadeStreak : streakSummary.currentArcadeStreak;
    const comebackStatus =
      typeof cfg.comebackStatus === 'string'
        ? cfg.comebackStatus
        : streakSummary.comebackStatus || 'none';
    const recoverableStreak =
      typeof cfg.recoverableStreak === 'number'
        ? cfg.recoverableStreak
        : streakSummary.recoverableStreak || 0;
    const displayStreak = arcadeStreak > 0 ? arcadeStreak : recoverableStreak;
    renderLobbyStreakRiskBanner(strip, {
      arcadeStreak,
      completed: snapshot.completed,
      freezes: streakSummary.freezes,
      comebackStatus,
      recoverableStreak,
      snapshot,
      nextGame: snapshot.nextGame,
      statsByGameId: cfg.statsByGameId,
      lang,
    });

    const playedLabel = tr(
      snapshot.allCompleted ? 'daily_progress_completed' : 'daily_progress_played',
      `${snapshot.completed} / ${snapshot.total} ${snapshot.allCompleted ? 'COMPLETED' : 'PLAYED TODAY'}`,
      { completed: snapshot.completed, total: snapshot.total },
      lang
    );
    const isComebackPill =
      comebackStatus !== 'none' && displayStreak > 0 && snapshot.completed === 0;
    const isRepairPill = isComebackPill && comebackStatus === 'repair_available';
    const milestoneTier =
      !isComebackPill && displayStreak >= 30
        ? 30
        : !isComebackPill && displayStreak >= 14
          ? 14
          : !isComebackPill && displayStreak >= 7
            ? 7
            : !isComebackPill && displayStreak >= 3
              ? 3
              : null;
    const streakTierCls = isComebackPill
      ? isRepairPill
        ? ' fa-daily-strip-streak--repair'
        : ' fa-daily-strip-streak--frost'
      : milestoneTier
        ? ` fa-daily-strip-streak--milestone fa-streak-tier-${milestoneTier}`
        : '';
    const streakTierAttr = isComebackPill
      ? ` data-comeback-status="${comebackStatus}"`
      : milestoneTier
        ? ` data-milestone-tier="${milestoneTier}"`
        : '';
    const streakFlameHtml = isComebackPill
      ? ''
      : milestoneTier
        ? '<svg class="fa-daily-strip-streak-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 2c.5 3.2-2.5 5.2-2.5 8.2 0 1.4.9 2.5 2.1 2.8-.4-1.3.3-2.6 1.4-3.4.5 2 2.5 3.3 2.5 5.7A5.5 5.5 0 0 1 10 21a5.5 5.5 0 0 1-5.5-5.5c0-3.7 3.2-6 4.7-9.6.6-1.4 1.6-2.8 2.8-3.9z"/></svg>'
        : '';
    const streakBaseText =
      displayStreak === 1
        ? tr('daily_streak_pill_one', isEs ? 'RACHA DE 1 DÍA' : '1-DAY STREAK', null, lang)
        : tr(
            'daily_streak_pill',
            isEs ? `RACHA DE ${displayStreak} DÍAS` : `${displayStreak}-DAY STREAK`,
            { count: displayStreak },
            lang
          );
    const streakGraceSuffix = isComebackPill
      ? ` · ${
          isRepairPill
            ? tr('streak_pill_repairable', isEs ? 'REPARABLE' : 'REPAIRABLE', null, lang)
            : tr('streak_pill_freeze_ready', isEs ? 'ESCUDO LISTO' : 'FREEZE READY', null, lang)
        }`
      : '';
    const streakPillHtml =
      displayStreak > 0
        ? `<span id="fa-hub-arcade-streak-pill" class="fa-daily-strip-streak${streakTierCls}"${streakTierAttr}>${streakFlameHtml}${streakBaseText}${streakGraceSuffix}</span>`
        : '';

    const badgeDefaultText = tr('m_tr', isEs ? 'Vitrina' : 'Trophy Shelf', null, lang);
    const badgeChipAria = badgeDefaultText;
    const badgeTrophySvg =
      '<svg class="fa-badges-chip-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3M12 14v4M8 21h8M10 18h4"/></svg>';
    const badgeChipHtml = `<button id="fa-hub-badges-chip" type="button" class="fa-daily-strip-badges-chip" data-action="open-lobby-stats" data-view="trophies" data-entry-source="lobby_badges_chip" aria-label="${badgeChipAria}">${badgeTrophySvg}<span class="fa-badges-chip-count">${badgeDefaultText}</span></button>`;

    const hydrateBadgesChip = () => {
      const chip =
        typeof document !== 'undefined' ? document.getElementById('fa-hub-badges-chip') : null;
      const valEl = chip?.querySelector?.('.fa-badges-chip-count');
      if (!valEl) return;
      const setCount = (count) => {
        valEl.textContent = tr(
          'm_ch',
          isEs ? `${count} Logros` : `${count} Badges`,
          { count },
          lang
        );
      };
      let hasMs = false;
      let count = 0;
      try {
        const rawMs =
          typeof localStorage !== 'undefined' && localStorage.getItem('footy_v2_milestones');
        if (rawMs) {
          const parsedMs = JSON.parse(rawMs);
          hasMs = Boolean(parsedMs && parsedMs.backfilledAt);
          if (parsedMs && parsedMs.unlocked && typeof parsedMs.unlocked === 'object') {
            count = Object.keys(parsedMs.unlocked).length;
          }
        }
      } catch (_) {}
      if (hasMs) {
        setCount(count);
        return;
      }
      const hasAnyHistory =
        snapshot.completed > 0 ||
        arcadeStreak > 0 ||
        Boolean(
          cfg.statsByGameId &&
          Object.values(cfg.statsByGameId).some((s) => s && (s.played > 0 || s.won > 0))
        );
      if (!hasAnyHistory) {
        setCount(0);
      }
    };
    if (typeof setTimeout === 'function') {
      const tid = setTimeout(hydrateBadgesChip, 0);
      tid?.unref?.();
    }

    const resetLabel = tr('daily_reset_in', isEs ? 'REINICIO EN' : 'NEXT RESET IN', null, lang);
    const initialCountdown = progressApi.formatUtcCountdown();

    const segmentsHtml = snapshot.games
      .map(
        (g, idx) =>
          `<span class="fa-daily-strip-seg fa-daily-strip-seg--${g.status || 'unplayed'}" style="--fa-seg-idx:${idx}" title="${g.title}"></span>`
      )
      .join('');

    const shareLabel = tr(
      'daily_share_scorecard_btn',
      isEs ? 'COMPARTIR RESUMEN' : 'SHARE SCORECARD',
      null,
      lang
    );
    const imageLabel = tr('img_btn', isEs ? 'IMAGEN' : 'IMAGE', null, lang);
    const downloadSvg =
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>';
    const buildShareBtnHtml = (isPrimary) =>
      `<button id="fa-hub-share-scorecard-btn" type="button" class="fa-daily-strip-share-btn${isPrimary ? ' fa-daily-strip-share-btn--primary' : ''}"><span class="material-symbols-outlined" aria-hidden="true">share</span><span>${shareLabel}</span></button>` +
      `<button id="fa-hub-share-image-btn" type="button" class="fa-daily-strip-share-btn fa-daily-strip-share-image-btn">${downloadSvg}<span>${imageLabel}</span></button>`;

    let actionHtml;
    if (!snapshot.allCompleted && snapshot.nextGame) {
      const nextGame = snapshot.nextGame;
      const isResume = nextGame.status === 'in_progress';
      const playNextText = isResume
        ? tr(
            'resume_next_game',
            isEs ? `REANUDAR: ${nextGame.title}` : `RESUME: ${nextGame.title}`,
            { game: nextGame.title },
            lang
          )
        : tr(
            'play_next_game',
            isEs ? `SIGUIENTE: ${nextGame.title}` : `PLAY NEXT: ${nextGame.title}`,
            { game: nextGame.title },
            lang
          );
      const leftText =
        snapshot.remaining === 1
          ? tr('daily_left_one', isEs ? '1 RESTANTE' : '1 LEFT', null, lang)
          : tr(
              'daily_left_count',
              isEs ? `${snapshot.remaining} RESTANTES` : `${snapshot.remaining} LEFT`,
              { count: snapshot.remaining },
              lang
            );
      const shareBtnHtml = snapshot.completed > 0 ? buildShareBtnHtml(false) : '';
      actionHtml = `${shareBtnHtml}<a id="fa-hub-next-game-cta" href="${nextGame.url}" class="fa-daily-strip-cta" data-game-id="${nextGame.id}"${isResume ? ' data-cta-mode="resume"' : ''}><span class="fa-daily-strip-cta-title">${playNextText}</span><span class="fa-daily-strip-cta-pill"><span>${leftText}</span><span class="material-symbols-outlined fa-daily-strip-cta-arrow" aria-hidden="true">arrow_forward</span></span></a>`;
    } else {
      const sweepBadgeText = isEs
        ? `PLENO DIARIO ${snapshot.total}/${snapshot.total}`
        : `DAILY SWEEP ${snapshot.total}/${snapshot.total}`;
      const shareBtnHtml = snapshot.completed > 0 ? buildShareBtnHtml(true) : '';
      actionHtml = `<div id="fa-hub-all-done-badge" class="fa-daily-strip-done-badge fa-daily-sweep-banner"><span class="material-symbols-outlined fa-daily-sweep-badge-icon" aria-hidden="true">emoji_events</span><span>${sweepBadgeText}</span></div>${shareBtnHtml}`;
    }

    const offlineVersion = resolveAssetVersion();
    const currentOfflineStatus =
      offlinePackState.lang === lang && offlinePackState.version === offlineVersion
        ? offlinePackState.status
        : 'save';
    const [oLabel, oIcon, oReady, oSaving] = getOfflinePillMeta(currentOfflineStatus, lang);
    const offlinePillHtml = `<button id="fa-hub-offline-pill" type="button" class="fa-offline-pill${oReady ? ' is-ready' : ''}" data-offline-state="${currentOfflineStatus}" aria-live="polite" aria-busy="${oSaving ? 'true' : 'false'}"${oSaving ? ' disabled' : ''}>${oIcon}<span>${oLabel}</span></button>`;

    strip.classList?.[snapshot.allCompleted ? 'add' : 'remove']?.('is-daily-sweep');
    strip.innerHTML = `<div class="fa-daily-strip-main"><div class="fa-daily-strip-meta"><span class="fa-daily-strip-count-group"><span class="fa-daily-strip-count">${playedLabel}</span>${streakPillHtml}${badgeChipHtml}</span>${offlinePillHtml}<span class="fa-daily-strip-reset"><span class="material-symbols-outlined fa-daily-strip-clock" aria-hidden="true">schedule</span><span class="fa-sr-only">${resetLabel} </span><span class="fa-daily-strip-reset-label" aria-hidden="true">${resetLabel}</span><span id="fa-hub-reset-timer" class="fa-daily-strip-timer">${initialCountdown}</span></span></div><div class="fa-daily-strip-segments" role="progressbar" aria-label="${playedLabel}" aria-valuemin="0" aria-valuemax="${snapshot.total}" aria-valuenow="${snapshot.completed}">${segmentsHtml}</div></div><div class="fa-daily-strip-action">${actionHtml}</div>`;

    strip.classList?.remove?.('hidden');

    const findEl = (id) => strip.querySelector?.(`#${id}`) || document.getElementById(id);
    const badgesChipEl = findEl('fa-hub-badges-chip');
    badgesChipEl?.addEventListener?.('click', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      ui()?.openStatsModal?.('lobby', badgesChipEl, {
        view: 'trophies',
        entrySource: 'lobby_badges_chip',
      });
    });
    const offlinePillEl = findEl('fa-hub-offline-pill');
    offlinePillEl?.addEventListener?.('click', () => {
      const currentVersion = resolveAssetVersion();
      if (
        offlinePackState.lang === lang &&
        offlinePackState.version === currentVersion &&
        (offlinePackState.status === 'saving' || offlinePackState.status === 'ready')
      ) {
        return;
      }
      const today = getUtcTodayStr();
      if (typeof offlinePackTrigger === 'function' && offlinePackTrigger('manual') !== false) {
        ui()?.trackEvent?.('offline_pack_save_click', {
          locale: lang,
          date_key: today,
          trigger_source: 'manual',
          method: 'manual',
          extraDetails: 'surface: lobby_offline_pill',
        });
      }
    });
    const timerEl = findEl('fa-hub-reset-timer');
    if (timerEl && progressApi.startUtcCountdown) {
      stopDailyStripCountdown = progressApi.startUtcCountdown(
        (formatted) => {
          timerEl.textContent = formatted;
        },
        1000,
        typeof cfg.onRollover === 'function' ? cfg.onRollover : null
      );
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
        const genLabel = tr('img_wait', isEs ? 'CREANDO...' : 'CREATING...', null, lang);
        const savedBtnLabel = isEs ? '¡LISTO!' : 'SAVED!';
        const restore = () => {
          shareImageBtnEl.innerHTML = defaultHtml;
          shareImageBtnEl.disabled = false;
        };
        shareImageBtnEl.disabled = true;
        shareImageBtnEl.innerHTML = `${downloadSvg}<span>${genLabel}</span>`;
        Promise.resolve(shareDailyScorecardImage({ snapshot, arcadeStreak, lang }))
          .then((res) => {
            if (
              res &&
              (res.method === 'web_share_image' ||
                (res.method === 'image_download' && res.downloaded !== false))
            ) {
              shareImageBtnEl.innerHTML = `${downloadSvg}<span>${savedBtnLabel}</span>`;
              setTimeout(restore, 1400);
            } else {
              restore();
            }
          })
          .catch(restore);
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
    const wrap = nodes?.pillsWrap || filterEl.querySelector?.('.fa-filter-pills-wrap') || null;
    const pills = nodes?.pillsEl || filterEl.querySelector?.('.fa-filter-pills') || null;
    if (!wrap?.classList || !pills) return;

    const update = () => {
      const hasOverflow =
        (pills.scrollWidth || 0) - (pills.clientWidth || 0) - (pills.scrollLeft || 0) > 2;
      if (wrap.classList.toggle) wrap.classList.toggle('has-overflow-right', hasOverflow);
      else wrap.classList[hasOverflow ? 'add' : 'remove']('has-overflow-right');
    };

    const scheduleUpdate = () => {
      if (global?.requestAnimationFrame) {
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
    const onSync = () => filterEl._faSyncFilterOverflow?.();
    if (!pills._faOverflowScrollBound && pills.addEventListener) {
      pills._faOverflowScrollBound = true;
      pills.addEventListener('scroll', onSync, { passive: true });
    }
    if (!filterEl._faFilterResizeBound && global?.addEventListener) {
      filterEl._faFilterResizeBound = true;
      global.addEventListener('resize', onSync, { passive: true });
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
    const mk = (tag, cls) => {
      const el = document.createElement(tag);
      if (cls) el.className = cls;
      return el;
    };
    const pillsWrap = mk('div', 'fa-filter-pills-wrap');
    const pillsEl = mk('div', 'fa-filter-pills');
    pillsEl.setAttribute?.('role', 'group');

    const OC_ICON =
      '<span class="material-symbols-outlined fa-oc-ico" aria-hidden="true">emoji_events</span>';
    const chipsByCat = {};
    const chipLabelsByCat = {};
    CATEGORIES.forEach((cat) => {
      const btn = mk('button', chipCls(cat));
      btn.type = 'button';
      btn.setAttribute?.('type', 'button');
      btn.setAttribute?.('data-category', cat);
      if (cat === 'two_player' || cat === 'open_challenge') {
        const iconWrap = mk('span', 'inline-flex items-center');
        iconWrap.setAttribute?.('aria-hidden', 'true');
        iconWrap.innerHTML =
          cat === 'two_player'
            ? '<svg class="fa-filter-chip-2p-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M17 20h5v-2a3 3 0 0 0-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 0 1 5.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 0 1 9.288 0M15 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"/></svg>'
            : OC_ICON;
        const labelEl = mk('span');
        btn.appendChild(iconWrap);
        btn.appendChild(labelEl);
        chipLabelsByCat[cat] = labelEl;
      } else {
        chipLabelsByCat[cat] = btn;
      }
      pillsEl.appendChild(btn);
      chipsByCat[cat] = btn;
    });

    const cueEl = mk('span', 'fa-filter-pills-cue');
    cueEl.setAttribute?.('aria-hidden', 'true');
    cueEl.innerHTML =
      '<svg class="fa-filter-pills-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m9 18 6-6-6-6"/></svg>';

    pillsWrap.appendChild(pillsEl);
    pillsWrap.appendChild(cueEl);

    const existingHeading = filterEl.querySelector?.('#fa-lobby-heading, h3') || null;
    const metaEl = mk('div', 'fa-filter-meta');
    if (existingHeading) metaEl.appendChild(existingHeading);

    const metaControls = mk('div', 'fa-filter-meta-controls');
    const toggleBtn = mk('button', 'fa-filter-toggle');
    toggleBtn.type = 'button';
    toggleBtn.setAttribute?.('type', 'button');
    toggleBtn.setAttribute?.('data-filter-unplayed', 'true');

    const checkIcon = mk('span');
    checkIcon.className = 'material-symbols-outlined fa-filter-check';
    checkIcon.setAttribute?.('aria-hidden', 'true');
    checkIcon.textContent = 'check';

    const toggleLabelEl = mk('span');
    toggleBtn.appendChild(checkIcon);
    toggleBtn.appendChild(toggleLabelEl);

    const countEl = mk('span', 'fa-filter-count');
    countEl.setAttribute?.('aria-live', 'polite');

    metaControls.appendChild(toggleBtn);
    metaControls.appendChild(countEl);
    metaEl.appendChild(metaControls);

    const ocHintEl = mk('p', 'fa-oc-active-hint');
    ocHintEl.hidden = true;
    ocHintEl.setAttribute?.('hidden', '');

    filterEl.innerHTML = '';
    filterEl.appendChild(metaEl);
    filterEl.appendChild(pillsWrap);
    filterEl.appendChild(ocHintEl);

    const nodes = {
      pillsWrap,
      pillsEl,
      chipsByCat,
      chipLabelsByCat,
      toggleBtn,
      toggleLabelEl,
      countEl,
      ocHintEl,
    };
    filterEl._faFilterNodes = nodes;
    return nodes;
  }

  function setButtonActiveState(btn, baseClass, active) {
    const nextClass = active ? `${baseClass} is-active` : baseClass;
    if (btn.className !== nextClass) {
      btn.className = nextClass;
      btn.classList?.[active ? 'add' : 'remove']?.('is-active');
    }
    setAttr(btn, 'aria-pressed', active ? 'true' : 'false');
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
      nodes?.pillsWrap &&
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

    setAttr(
      nodes.pillsEl,
      'aria-label',
      tr('lobby_filter_categories_aria', copy.filterCategoriesAria, null, lang)
    );

    CATEGORIES.forEach((cat) => {
      const btn = nodes.chipsByCat[cat];
      if (!btn) return;
      const label = tr(`lobby_cat_${cat}`, copy.categories[cat], null, lang);
      setButtonActiveState(btn, chipCls(cat), activeCategory === cat);
      const labelTarget = nodes.chipLabelsByCat?.[cat] || btn;
      if (labelTarget.textContent !== label) labelTarget.textContent = label;
    });

    const isOcActive = activeCategory === 'open_challenge';
    const ocChip = nodes.chipsByCat?.open_challenge;
    if (ocChip) {
      setAttr(ocChip, 'title', copy.ocCalloutText);
    }
    if (nodes.ocHintEl) {
      nodes.ocHintEl.hidden = !isOcActive;
      if (isOcActive) {
        nodes.ocHintEl.removeAttribute?.('hidden');
        if (nodes.ocHintEl.textContent !== copy.ocCalloutText) {
          nodes.ocHintEl.textContent = copy.ocCalloutText;
        }
      } else {
        nodes.ocHintEl.setAttribute?.('hidden', '');
      }
    }

    const unplayedLabel = tr('lobby_unplayed_only', copy.unplayedOnly, null, lang);
    setButtonActiveState(nodes.toggleBtn, 'fa-filter-toggle', unplayedOnly);
    if (nodes.toggleLabelEl.textContent !== unplayedLabel) {
      nodes.toggleLabelEl.textContent = unplayedLabel;
    }

    const showingLabel = tr(
      'lobby_showing_count',
      copy.showingCount(shownCount, totalCount),
      { shown: shownCount, total: totalCount },
      lang
    );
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
    '#059669': 'emerald',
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
    emptyEl.innerHTML = `<p class="fa-lobby-empty-title">${tr('lobby_empty_title', copy.emptyTitle, null, lang)}</p><p class="fa-lobby-empty-subtitle">${tr('lobby_empty_subtitle', copy.emptySubtitle, null, lang)}</p><button type="button" class="fa-filter-reset-btn" data-filter-reset="true">${tr('lobby_reset_filters', copy.resetFilters, null, lang)}</button>`;
    emptyEl.hidden = true;
    return emptyEl;
  }

  function computeArchiveProgress(game, storage, puzzleNum, archiveHistory) {
    if (!(puzzleNum > 1) || !game?.link) return null;
    const total = Math.min(7, puzzleNum - 1);
    let completed = 0;
    let firstUnplayedDay = 0;
    const hasHistMap = Boolean(archiveHistory && typeof archiveHistory === 'object');
    if (hasHistMap || (storage && typeof storage.getPuzzleResult === 'function')) {
      const uiApi = ui();
      const todayIso = uiApi?.todayStr?.() || new Date().toISOString().slice(0, 10);
      const dateTarget = game.launchDate ? game : game.id;
      for (let d = 1; d <= total; d++) {
        const pNum = puzzleNum - d;
        let res = null;
        if (hasHistMap) {
          res = archiveHistory[`bit_${pNum}`] || null;
          if (!res) {
            const liveRes = archiveHistory[String(pNum)] || null;
            if (liveRes && typeof liveRes === 'object' && typeof liveRes.date === 'string') {
              const expectedDate = uiApi?.getGamePuzzleDate?.(dateTarget, pNum);
              if (liveRes.date === expectedDate || liveRes.date === todayIso) {
                res = liveRes;
              }
            }
          }
        } else {
          try {
            res = storage.getPuzzleResult(pNum, true) || storage.getPuzzleResult(pNum, false);
          } catch (_) {}
        }
        if (res) {
          completed += 1;
        } else if (!firstUnplayedDay) {
          firstUnplayedDay = d;
        }
      }
    }
    const daysAgo = firstUnplayedDay || (puzzleNum > 8 ? 8 : 1);
    const href =
      firstUnplayedDay === 0 && puzzleNum > 8
        ? String(game.link).replace(/\.html$/i, `_p${puzzleNum - 8}.html`)
        : String(game.link).replace(/\.html$/i, `_d${daysAgo}.html`);
    return { completed, total, daysAgo, href };
  }

  function buildGameCard(game, lang, copy) {
    const hue = resolveAccentHue(game.accentHex || '#059669');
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
        'bg-emerald-500/15 border border-emerald-500/30 text-emerald-400',
        'check_circle',
        `${copy.solvedBadge}${scoreStr}`,
        'text-emerald-400',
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

    const card = document.createElement('div');
    if (!isComingSoon) {
      card.href = game.link;
      setAttr(card, 'data-game-id', game.id);
      setAttr(card, 'data-card-status', todayStatus.status || 'unplayed');
      if (game.category) setAttr(card, 'data-category', game.category);
      if (game.supportsPassAndPlay) setAttr(card, 'data-supports-pass-and-play', 'true');
    }
    card.className = `glass-card fa-lobby-game-card rounded-2xl flex flex-col justify-between min-h-[220px] ${isComingSoon ? 'opacity-50 cursor-not-allowed' : ''}`;
    if (isComingSoon) card.title = copy.comingSoonTitle;
    card._faBaseHref = game.link;
    card._faBaseCtaText = ctaText;

    const metaCueHtml = metaCue ? `<div class="fa-card-format-cue">${metaCue}</div>` : '';
    const ctaCls = `text-xs font-mono uppercase tracking-wider font-bold${ctaColorClass ? ' ' + ctaColorClass : ''}`;
    const cardBodyHtml = `<div class="space-y-4"><div class="flex items-center justify-between"><span class="material-symbols-outlined text-4xl p-2 rounded-xl fa-lobby-card-icon fa-accent-badge-${hue}" aria-hidden="true">${game.icon}</span><div class="flex items-center gap-2 flex-wrap justify-end">${pnpBadgeHtml}${newBadgeHtml}${badgeHtml}</div></div><div class="space-y-1"><h4 class="font-headline text-2xl uppercase italic tracking-wide fa-wrap-card-copy fa-accent-${hue} ${isComingSoon ? '' : 'group-hover:transition-colors'}">${game.name}</h4><p class="text-on-surface-variant text-sm fa-wrap-card-copy">${game.description}</p>${metaCueHtml}</div></div><div class="flex items-center justify-between border-t border-white/5 pt-4 mt-4"><div class="flex items-center gap-3"><span class="${ctaCls}" data-card-cta="true"${ctaStyleAttr}>${ctaText}</span>${stats.streak > 0 ? `<span class="text-[10px] font-mono text-on-surface-variant">${copy.streakText(stats.streak)}</span>` : ''}</div><span class="material-symbols-outlined text-on-surface-variant ${isComingSoon ? '' : 'group-hover:translate-x-1 transition-transform'}" aria-hidden="true">${isComingSoon ? 'lock' : 'arrow_forward'}</span></div>`;
    if (isComingSoon) {
      card.innerHTML = `<div class="p-6 flex flex-col justify-between flex-1">${cardBodyHtml}</div>`;
    } else {
      const archiveInfo = game.archiveInfo || null;
      const archiveHtml = archiveInfo
        ? `<div class="fa-card-archive-row"><a href="${archiveInfo.href}" class="fa-card-archive-link" data-archive-game-id="${game.id}" data-days-ago="${archiveInfo.daysAgo}"><span class="fa-card-archive-label"><span class="material-symbols-outlined fa-card-archive-icon" aria-hidden="true">history</span><span>${copy.archiveLabel}</span></span><span class="fa-card-archive-progress${archiveInfo.completed >= archiveInfo.total ? ' is-complete' : ''}" data-archive-progress="true">${archiveInfo.completed}/${archiveInfo.total}</span></a></div>`
        : '';
      const primaryCategoryAttr =
        game.category && CATEGORIES.includes(game.category)
          ? ` data-category="${game.category}"`
          : '';
      const primaryPnpAttr = game.supportsPassAndPlay ? ' data-supports-pass-and-play="true"' : '';
      card.innerHTML = `<a href="${game.link}" class="fa-card-primary-link cursor-pointer group" data-game-id="${game.id}" data-card-primary="true" data-card-status="${todayStatus.status || 'unplayed'}"${primaryCategoryAttr}${primaryPnpAttr}>${cardBodyHtml}</a>${archiveHtml}`;
    }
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

      const nextHidden = !isVisible;
      const primaryLink =
        !entry.isComingSoon &&
        (entry.card.querySelector?.('a[data-card-primary]') ||
          entry.card.querySelector?.('a[data-game-id]') ||
          null);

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
        if (primaryLink) {
          if (primaryLink.href !== nextHref) {
            primaryLink.href = nextHref;
          }
          setAttr(primaryLink, 'href', nextHref);
          if (Boolean(primaryLink.hidden) !== nextHidden) {
            primaryLink.hidden = nextHidden;
          }
        }
        const ctaEl = entry.card.querySelector?.('[data-card-cta]') || null;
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

      const wasHidden = Boolean(entry.card.hidden);
      if (wasHidden !== nextHidden) {
        entry.card.hidden = nextHidden;
      }

      if (nextHidden) {
        entry.card.classList?.remove?.('fa-card-reveal');
      } else if (wasHidden) {
        const reduced =
          typeof window !== 'undefined' &&
          typeof window.FootyUI?.prefersReducedMotion === 'function' &&
          window.FootyUI.prefersReducedMotion();
        if (!reduced && entry.card.classList?.add) {
          entry.card.classList.remove('fa-card-reveal');
          entry.card.classList.add('fa-card-reveal');
          if (!entry.card._faRevealBound && typeof entry.card.addEventListener === 'function') {
            entry.card._faRevealBound = true;
            entry.card.addEventListener('animationend', (ev) => {
              if (!ev || ev.animationName === 'fa-card-reveal-in') {
                entry.card.classList?.remove?.('fa-card-reveal');
              }
            });
          }
        }
      }

      if (isVisible) {
        visibleTotal += 1;
        if (!entry.isComingSoon) {
          shownCount += 1;
          playableRank += 1;
          setAttr(entry.card, 'data-sort-rank', String(playableRank));
          if (primaryLink) setAttr(primaryLink, 'data-sort-rank', String(playableRank));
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

  function renderGamesCatalog(
    games,
    { lang, grid, copy, storageMap, filterEl, filterState, onRollover }
  ) {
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
        let storage = null;
        let archiveHistory = null;
        try {
          if (typeof Storage === 'function') {
            storage = storageMap.get(game.id);
            if (!storage) {
              storage = new Storage(game.id);
              storageMap.set(game.id, storage);
            }
            if (typeof storage.getLobbyState === 'function') {
              const state = storage.getLobbyState();
              todayStatus = state.todayStatus || todayStatus;
              stats = state.stats || stats;
              archiveHistory = state.archiveHistory || null;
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
        const archiveInfo = computeArchiveProgress(game, storage, puzzleNum, archiveHistory);
        return {
          ...game,
          todayStatus,
          stats,
          rank,
          isNew,
          puzzleNum,
          archiveInfo,
          originalIndex,
        };
      });

      try {
        renderDailyProgressStrip({
          lang,
          games: rawLiveGames,
          statusByGameId,
          statsByGameId,
          onRollover,
        });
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
      const mountGroup = (list, isComingSoon) => {
        list.forEach((game) => {
          const card = buildGameCard(game, lang, copy);
          cardEntries.push(
            isComingSoon
              ? { card, game, isComingSoon: true, isCompleted: false }
              : {
                  card,
                  game,
                  baseHref: game.link,
                  baseCtaText: card._faBaseCtaText,
                  isComingSoon: false,
                  isCompleted: isCompletedStatus(game.todayStatus?.status || 'unplayed'),
                }
          );
          nodesToMount.push(card);
        });
      };
      mountGroup(liveGames, false);
      mountGroup(futureGames, true);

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
        const card = buildGameCard(localizeGame(rawGame, lang), lang, copy);
        setAttr(card, 'data-sort-rank', String(idx + 1));
        return card;
      });
      shownCount = totalCount = fallbackCards.length;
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
    if (typeof target.closest === 'function') {
      const match = target.closest(selector);
      if (match) return match;
    }
    let cur = target;
    while (cur) {
      if (cur.getAttribute?.(attr) != null) return cur;
      cur = cur.parentElement || cur.parentNode || null;
    }
    return null;
  }

  let cleanupLobbySyncListeners = null;

  function loadGames(config) {
    const opts = config || {};
    const lang = opts.lang === 'es' ? 'es' : 'en';
    const gamesJsonUrl = opts.gamesJsonUrl || (lang === 'es' ? '../games.json' : 'games.json');
    const revalidateCatalog = opts.revalidateCatalog === true;
    const copy = LOCALE_STRINGS[lang] || LOCALE_STRINGS.en;

    const grid = document.getElementById('games-grid');
    if (!grid) return null;
    const filterEl = document.getElementById('fa-lobby-filters');

    if (typeof cleanupLobbySyncListeners === 'function') {
      try {
        cleanupLobbySyncListeners();
      } catch (_) {}
      cleanupLobbySyncListeners = null;
    }

    const storageMap = new Map();
    let initialCategory = 'all';
    try {
      const catParam = new URLSearchParams(global.location?.search || '').get('cat');
      if (catParam && CATEGORIES.includes(catParam)) {
        initialCategory = catParam;
      }
    } catch (_) {}
    const filterState = { category: initialCategory, unplayedOnly: false };
    let currentGames = FALLBACK_GAMES.map((g) => localizeGame(g, lang));
    let renderedSignature = getCatalogSignature(currentGames);
    let lastRenderedDate = getUtcTodayStr();
    let pageWasHidden = false;

    let catalogState = null;

    const fetchAndRefreshCatalog = () => {
      if (typeof fetch !== 'function') return Promise.resolve(false);
      return Promise.resolve()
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
    };

    const refreshLobbyState = ({ refetchCatalog = false } = {}) => {
      lastRenderedDate = getUtcTodayStr();
      syncOfflinePackStateForToday(lang);
      storageMap.clear();
      const updated = renderCurrent();
      calculateGlobalStats(updated.statsByGameId);
      if (refetchCatalog) {
        return fetchAndRefreshCatalog();
      }
      return Promise.resolve(true);
    };

    const handleRollover = () => {
      refreshLobbyState({ refetchCatalog: true });
    };

    const renderCurrent = () => {
      lastRenderedDate = getUtcTodayStr();
      const rendered = renderGamesCatalog(currentGames, {
        lang,
        grid,
        copy,
        storageMap,
        filterEl,
        filterState,
        onRollover: handleRollover,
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
      (
        filterEl?._faFilterNodes?.chipsByCat?.all ||
        filterEl?.querySelector?.('button[data-category="all"]')
      )?.focus?.();
    };

    if (filterEl?.addEventListener) {
      filterEl._faLobbyOnClick = (event) => {
        const catBtn = findClickTarget(event?.target, 'button[data-category]', 'data-category');
        if (catBtn?.getAttribute) {
          const nextCat = catBtn.getAttribute('data-category');
          if (CATEGORIES.includes(nextCat) && filterState.category !== nextCat) {
            filterState.category = nextCat;
            applyFilterChange('category', nextCat);
          }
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
        filterEl.addEventListener('click', (event) => filterEl._faLobbyOnClick?.(event));
      }
    }

    // Delegated click listener for lobby game cards (consent-gated via FootyUI.trackEvent) and empty-state reset
    grid._faLobbyLang = lang;
    grid._faF = filterState;
    if (!grid._faLobbyClickBound && grid.addEventListener) {
      grid._faLobbyClickBound = true;
      grid.addEventListener('click', (event) => {
        if (findClickTarget(event?.target, 'button[data-filter-reset]', 'data-filter-reset')) {
          grid._faLobbyResetFilters?.();
          return;
        }
        const archiveLink = findClickTarget(
          event?.target,
          'a[data-archive-game-id]',
          'data-archive-game-id'
        );
        if (archiveLink?.getAttribute) {
          const archiveGameId = archiveLink.getAttribute('data-archive-game-id');
          if (archiveGameId && typeof FootyUI !== 'undefined') {
            const daysAgo = parseInt(archiveLink.getAttribute('data-days-ago'), 10) || 1;
            FootyUI.trackEvent?.('archive_replay_click', {
              game_id: archiveGameId,
              days_ago: daysAgo,
              locale: grid._faLobbyLang || lang,
              extraDetails: 'surface: lobby_card',
            });
          }
          return;
        }
        const card = findClickTarget(event?.target, 'a[data-game-id]', 'data-game-id');
        if (!card?.getAttribute) {
          return;
        }
        const toGame = card.getAttribute('data-game-id');
        if (!toGame) return;
        const parsedRank = parseInt(card.getAttribute('data-sort-rank'), 10);
        if (typeof FootyUI !== 'undefined') {
          const ev = {
            to_game: toGame,
            card_status: card.getAttribute('data-card-status') || 'unplayed',
            locale: grid._faLobbyLang || lang,
            extraDetails: filterCtx(grid._faF || filterState),
          };
          if (Number.isInteger(parsedRank) && parsedRank > 0) ev.sort_rank = parsedRank;
          FootyUI.trackEvent?.('lobby_game_click', ev);
        }
      });
    }

    // Default homepage boots render from build-synced inline FALLBACK_GAMES without fetching games.json.
    // Callers can opt into background revalidation against canonical games.json via { revalidateCatalog: true }.
    const refreshPromise = revalidateCatalog ? fetchAndRefreshCatalog() : Promise.resolve(false);

    // Live sync listeners: bfcache/Back navigation (pageshow), tab visibility return, and cross-tab storage writes
    const cleanups = [];
    const onPageHide = () => {
      pageWasHidden = true;
    };
    const onPageShow = (event) => {
      const dateChanged = getUtcTodayStr() !== lastRenderedDate;
      if (event?.persisted || pageWasHidden || dateChanged) {
        pageWasHidden = false;
        refreshLobbyState({ refetchCatalog: dateChanged });
      }
    };
    const onVisibilityChange = () => {
      if (typeof document === 'undefined') return;
      if (document.visibilityState === 'hidden') {
        pageWasHidden = true;
        return;
      }
      if (document.visibilityState === 'visible') {
        const dateChanged = getUtcTodayStr() !== lastRenderedDate;
        if (dateChanged || pageWasHidden) {
          pageWasHidden = false;
          refreshLobbyState({ refetchCatalog: dateChanged });
        }
      }
    };
    const onStorage = (event) => {
      if (!event || event.key === null || String(event.key).startsWith('footy_v2_')) {
        const dateChanged = getUtcTodayStr() !== lastRenderedDate;
        refreshLobbyState({ refetchCatalog: dateChanged });
      }
    };

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', onPageHide);
      window.addEventListener('pageshow', onPageShow);
      window.addEventListener('storage', onStorage);
      cleanups.push(() => {
        window.removeEventListener?.('pagehide', onPageHide);
        window.removeEventListener?.('pageshow', onPageShow);
        window.removeEventListener?.('storage', onStorage);
      });
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
      cleanups.push(() => {
        document.removeEventListener?.('visibilitychange', onVisibilityChange);
      });
    }
    cleanupLobbySyncListeners = () => {
      cleanups.forEach((fn) => fn());
    };

    scheduleDailyOfflinePrefetch(() => currentGames, lang);

    return {
      rendered: true,
      signature: renderedSignature,
      storageMap,
      filterState,
      statsByGameId: initialRender.statsByGameId,
      refreshPromise,
      refreshLobbyState,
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

    const streakSummary = calculateArcadeStreakSummary(preloadedStats);
    const arcadeStreak =
      streakSummary.currentArcadeStreak > 0
        ? streakSummary.currentArcadeStreak
        : streakSummary.recoverableStreak || 0;
    const bestArcadeStreak = streakSummary.bestArcadeStreak;
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    setVal('global-played', totalPlayed);
    setVal('global-wins', totalWins);
    setVal('global-streak', bestStreak);
    setVal('global-arcade-streak', arcadeStreak);
    setVal('global-best-arcade-streak', bestArcadeStreak);
  }

  function scheduleLobbyLeaderboardHydration(lang) {
    if (typeof document === 'undefined') return;
    const section = document.getElementById('fa-daily-leaderboard-section');
    if (!section) return;

    let hydrated = false;
    let observer = null;
    let pointerInteracting = false;

    const clearPointer = () => {
      pointerInteracting = false;
    };

    const cleanup = () => {
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      section.removeEventListener?.('pointerdown', onPointerDown);
      section.removeEventListener?.('click', onSectionClick);
      section.removeEventListener?.('focusin', onSectionFocusIn);
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('hashchange', onHashChange);
        window.removeEventListener('pointerup', clearPointer);
        window.removeEventListener('pointercancel', clearPointer);
      }
    };

    const trigger = (onReady) => {
      if (hydrated) return;
      hydrated = true;
      pointerInteracting = false;
      cleanup();
      const opts = typeof onReady === 'function' ? { lang, onReady } : { lang };
      return ui()?.initLobbyLeaderboard?.(opts);
    };

    const onPointerDown = () => {
      pointerInteracting = true;
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('pointerup', clearPointer, { once: true });
        window.addEventListener('pointercancel', clearPointer, { once: true });
      }
    };

    const onSectionFocusIn = () => {
      if (pointerInteracting) return;
      trigger();
    };

    const findReplayTarget = (meta) => {
      const candidates = section.querySelectorAll?.(
        '[data-lb-action],[data-lb-period],[data-lb-scope]'
      );
      if (!candidates) return null;
      for (let i = 0; i < candidates.length; i++) {
        const el = candidates[i];
        if (meta.action && el.getAttribute?.('data-lb-action') === meta.action) {
          if (!meta.code || el.getAttribute?.('data-lb-code') === meta.code) return el;
        } else if (meta.period && el.getAttribute?.('data-lb-period') === meta.period) {
          return el;
        } else if (meta.scope && el.getAttribute?.('data-lb-scope') === meta.scope) {
          return el;
        }
      }
      return null;
    };

    const onSectionClick = (e) => {
      const replayTarget = e?.target?.closest
        ? e.target.closest('[data-lb-action],[data-lb-period],[data-lb-scope]')
        : null;
      const meta = replayTarget
        ? {
            action: replayTarget.getAttribute?.('data-lb-action') || '',
            period: replayTarget.getAttribute?.('data-lb-period') || '',
            scope: replayTarget.getAttribute?.('data-lb-scope') || '',
            code: replayTarget.getAttribute?.('data-lb-code') || '',
          }
        : null;
      const wasHydrated = hydrated;
      let replayed = false;
      const replayClick = () => {
        if (replayed || !replayTarget) return;
        replayed = true;
        const nextTarget =
          replayTarget.isConnected !== false ? replayTarget : findReplayTarget(meta);
        nextTarget?.click?.();
      };
      const initResult = trigger(replayTarget ? replayClick : null);
      if (!wasHydrated && replayTarget && !replayed && typeof initResult?.then !== 'function') {
        replayClick();
      }
    };

    const onHashChange = () => {
      if (
        typeof window !== 'undefined' &&
        window.location?.hash === '#fa-daily-leaderboard-section'
      ) {
        trigger();
      }
    };

    const hasLeagueDeepLink =
      typeof window !== 'undefined' &&
      typeof window.location?.search === 'string' &&
      /[?&]league=[^&]+/i.test(window.location.search);

    if (
      hasLeagueDeepLink ||
      (typeof window !== 'undefined' && window.location?.hash === '#fa-daily-leaderboard-section')
    ) {
      trigger();
      return;
    }

    section.addEventListener?.('pointerdown', onPointerDown, { passive: true });
    section.addEventListener?.('click', onSectionClick, { passive: true });
    section.addEventListener?.('focusin', onSectionFocusIn);
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('hashchange', onHashChange);
    }

    if (typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries && entries.some((entry) => entry && entry.isIntersecting)) {
            trigger();
          }
        },
        { rootMargin: '250px 0px' }
      );
      observer.observe(section);
    } else if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(trigger, { timeout: 2000 });
    } else {
      setTimeout(trigger, 300);
    }
  }

  function init(config) {
    const opts = config || {};
    const lang = opts.lang === 'es' ? 'es' : 'en';
    const gamesJsonUrl = opts.gamesJsonUrl || (lang === 'es' ? '../games.json' : 'games.json');
    const accentColor = opts.accentColor || '#059669';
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
      calculateGlobalStats(
        loadGames({
          lang,
          gamesJsonUrl,
          ...(opts.revalidateCatalog === true ? { revalidateCatalog: true } : {}),
        })?.statsByGameId
      );
      scheduleLobbyLeaderboardHydration(lang);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startApp);
    else startApp();
  }

  global.FootyLobby = {
    init,
    loadGames,
    calculateGlobalStats,
    calculateArcadeStreak,
    calculateArcadeStreakSummary,
    buildDailyScorecardUrl,
    buildDailyScorecardText,
    shareDailyScorecard,
    shareDailyScorecardImage,
    renderDailyProgressStrip,
    buildDailyPackUrls,
    DAILY_PACK_LAZY_CHUNKS,
    shouldAutoPrefetchDailyPack,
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
