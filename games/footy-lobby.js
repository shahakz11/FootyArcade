/**
 * footy-lobby.js — Playmaker Shared Lobby Module
 *
 * Powers the English (index.html), Spanish (es/index.html), and Portuguese (pt/index.html) lobby pages.
 * Handles game catalog loading with trilingual fallback, status priority sorting,
 * new-game boosting, localized card rendering, and global stats aggregation.
 */

(function (global) {
  'use strict';

  const DEFAULT_LAUNCH_DATE = '2026-07-27';
  const SUPPORTED_LOCALES = ['en', 'es', 'pt'];
  const normalizeLocale = (l) => {
    const s = String(l || '').toLowerCase();
    if (s === 'es' || s.startsWith('es-')) return 'es';
    if (s === 'pt' || s.startsWith('pt-')) return 'pt';
    return 'en';
  };
  const localePrefix = (l) => (l === 'es' ? '/es' : l === 'pt' ? '/pt' : '');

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
      name_pt: 'Top Transferências',
      description:
        'Guess the top 10 record football and soccer signings for a specific club or nationality before your lives run out.',
      description_es:
        'Adivina los fichajes récord para un club o nacionalidad antes de quedarte sin vidas.',
      description_pt: 'Adivinhe as 10 maiores contratações em euros (€) de um clube ou seleção.',
      link: 'games/top_transfers.html',
      link_es: 'es/games/top_transfers.html',
      link_pt: 'pt/games/top_transfers.html',
      icon: 'payments',
      accentHex: '#0ea5e9',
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
      name_pt: 'Destino da Transferência',
      description:
        'Guess the football and soccer career path of a star player step-by-step in reverse chronological order.',
      description_es:
        'Adivina la trayectoria de un futbolista paso a paso en orden cronológico inverso.',
      description_pt: 'Reconstrua a carreira de um craque clube a clube em ordem inversa.',
      link: 'games/transfer_destination.html',
      link_es: 'es/games/transfer_destination.html',
      link_pt: 'pt/games/transfer_destination.html',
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
      name_pt: 'Artilheiros',
      description:
        "Guess the top 10 soccer scorers across Europe's top five leagues, UEFA competitions, and post-2012 top-flight & UEFA club-era leaderboards (2012/13–2025/26) before your lives run out.",
      description_es:
        'Adivina los 10 máximos goleadores en las cinco grandes ligas europeas, competiciones UEFA y rankings de clubes en primera división y UEFA desde 2012 (2012/13–2025/26).',
      description_pt:
        'Nomeie os 10 maiores artilheiros das grandes ligas europeias, torneios UEFA e rankings de clubes na primeira divisão e UEFA desde 2012 (2012/13–2025/26).',
      link: 'games/top_scorers.html',
      link_es: 'es/games/top_scorers.html',
      link_pt: 'pt/games/top_scorers.html',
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
      name_pt: 'Conexão de Clubes',
      description:
        '5 players. 1 mystery soccer club signed them all. Guess the football club before all players are revealed.',
      description_es:
        '5 jugadores. 1 club los fichó a todos. Adivina el club antes de revelar a todos los futbolistas.',
      description_pt: '5 jogadores, 1 clube misterioso contratou todos. Adivinhe qual clube é.',
      link: 'games/club_connect.html',
      link_es: 'es/games/club_connect.html',
      link_pt: 'pt/games/club_connect.html',
      icon: 'hub',
      accentHex: '#e879f9',
      initialLives: 3,
      launchDate: '2026-07-31',
      cycleDays: 360,
      supportsPassAndPlay: true,
    },
    {
      id: 'player_chain',
      category: 'connections',
      name: 'Player Chain',
      name_es: 'Cadena de Jugadores',
      name_pt: 'Cadeia de Jogadores',
      description:
        'Guess the Mystery Player of the Day by naming players who match an expanding chain of career clubs.',
      description_es:
        'Adivina al Jugador Misterioso del Día nombrando futbolistas que conecten la cadena de clubes.',
      description_pt: 'Adivinhe o Jogador Misterioso conectando uma cadeia crescente de clubes.',
      link: 'games/player_chain.html',
      link_es: 'es/games/player_chain.html',
      link_pt: 'pt/games/player_chain.html',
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
      name_pt: 'Jogou Com',
      description:
        '5 teammates revealed by appearances together from least to most frequent. Guess the mystery player!',
      description_es:
        '5 compañeros revelados por partidos juntos de menor a mayor. ¡Adivina el jugador misterioso!',
      description_pt: '5 companheiros revelados por jogos juntos. Descubra o craque misterioso.',
      link: 'games/played_with.html',
      link_es: 'es/games/played_with.html',
      link_pt: 'pt/games/played_with.html',
      icon: 'group',
      accentHex: '#f97316',
      initialLives: 5,
      launchDate: '2026-09-27',
      cycleDays: 365,
      supportsPassAndPlay: true,
    },
    {
      id: 'passport_fc',
      category: 'logic',
      name: 'Passport FC',
      name_es: 'Pasaporte FC',
      name_pt: 'Passaporte FC',
      description:
        "Complete today's club passport by unlocking 4 progressive nationality stamps — from massive pools to rare 1-player unicorns.",
      description_es:
        'Completa el pasaporte del club desbloqueando 4 sellos progresivos de nacionalidades.',
      description_pt: 'Complete 4 níveis de nacionalidades verificadas até O Unicórnio.',
      link: 'games/passport_fc.html',
      link_es: 'es/games/passport_fc.html',
      link_pt: 'pt/games/passport_fc.html',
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
      name_pt: 'Isso e Aquilo',
      description:
        'Name all players who match BOTH statements — e.g. played for Real Madrid & Bayern Munich, or won the Champions League & played for Chelsea.',
      description_es: 'Nombra todos los jugadores que cumplen AMBAS condiciones simultáneamente.',
      description_pt: 'Nomeie todos os jogadores que cumprem ambas as condições na grade diária.',
      link: 'games/this_and_that.html',
      link_es: 'es/games/this_and_that.html',
      link_pt: 'pt/games/this_and_that.html',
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
      name_pt: 'Qualquer Um Menos',
      description:
        'Guess all players who fit 3 specific criteria EXCEPT for the key player. Solve 3 tables of criteria simultaneously.',
      description_es:
        'Adivina futbolistas que cumplen los criterios excepto para el jugador clave.',
      description_pt: 'Trivia inversa: preencha 3 tabelas evitando o craque excluído do dia.',
      link: 'games/anyone_but.html',
      link_es: 'es/games/anyone_but.html',
      link_pt: 'pt/games/anyone_but.html',
      icon: 'person_off',
      accentHex: '#ff94b8',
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
      name_pt: 'Escalação',
      description:
        'Guess the 6 missing starters (3 per team) from iconic historic football matches.',
      description_es:
        'Adivina los 6 titulares faltantes (3 por equipo) de partidos históricos legendarios.',
      description_pt: 'Monte os 11 titulares de finais e clássicos inesquecíveis no campo tático.',
      link: 'games/linem_up.html',
      link_es: 'es/games/linem_up.html',
      link_pt: 'pt/games/linem_up.html',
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
      name_pt: 'Companheiros',
      description:
        "Identify 10 teammates of today's star player from their photos and shared clubs — from easiest to hardest.",
      description_es:
        'Identifica a 10 compañeros de la estrella de hoy a partir de sus fotos y clubes compartidos, de más fácil a más difícil.',
      description_pt: 'Identifique 10 companheiros do craque do dia por fotos e clubes em comum.',
      link: 'games/teammates.html',
      link_es: 'es/games/teammates.html',
      link_pt: 'pt/games/teammates.html',
      icon: 'diversity_3',
      accentHex: '#06b6d4',
      initialLives: 0,
      livesLabel: 'Unlimited (10 rounds)',
      livesLabel_es: 'Sin límite (10 rondas)',
      livesLabel_pt: 'Sem limite (10 rodadas)',
      launchDate: '2026-12-16',
      cycleDays: 365,
      supportsPassAndPlay: true,
    },
    {
      id: 'more_or_less',
      category: 'records',
      name: 'More or Less',
      name_es: 'Más o Menos',
      name_pt: 'Mais ou Menos',
      description:
        'Play our daily football Higher or Lower stats quiz — compare verified career stats across a 10-round sliding chain and predict More or Less with 5 lives.',
      description_es:
        'Juega al quiz diario de fútbol Mayor o Menor: compara estadísticas verificadas en una cadena deslizante de 10 rondas y predice Más o Menos con 5 vidas.',
      description_pt: 'Compare valores de transferência, gols e marcas de carreira em 10 rodadas.',
      link: 'games/more_or_less.html',
      link_es: 'es/games/more_or_less.html',
      link_pt: 'pt/games/more_or_less.html',
      icon: 'leaderboard',
      accentHex: '#fb7185',
      initialLives: 5,
      launchDate: '2026-12-19',
      cycleDays: 365,
      supportsPassAndPlay: true,
    },
    {
      id: 'footy_grid',
      category: 'logic',
      name: 'Footy Grid',
      name_es: 'Cuadrícula Fútbol',
      name_pt: 'Grade Futebol',
      description:
        "Solve today's 3x3 football grid in 9 guesses using unique players for the lowest rarity score — or battle a friend in Pass & Play Tiki-Taka-Toe.",
      description_es:
        'Completa la cuadrícula 3x3 de fútbol en 9 intentos con jugadores únicos para lograr la menor rareza, o juega 3 en raya en Pasar y Jugar.',
      description_pt:
        'Complete a grade 3x3 de futebol em 9 palpites com jogadores únicos pela menor pontuação de raridade, ou jogue 3 em linha no Passar e Jogar.',
      link: 'games/footy_grid.html',
      link_es: 'es/games/footy_grid.html',
      link_pt: 'pt/games/footy_grid.html',
      icon: 'grid_view',
      accentHex: '#a5b4fc',
      initialLives: 9,
      launchDate: '2026-12-23',
      cycleDays: 360,
      supportsPassAndPlay: true,
    },
    {
      id: 'career_flight',
      category: 'transfers',
      name: 'Career Flight',
      name_es: 'Vuelo de Carrera',
      name_pt: 'Voo de Carreira',
      description:
        "Trace a mystery footballer's chronological flight map across cities and countries and guess the hidden player within 5 lives.",
      description_es:
        'Sigue el mapa cronológico de vuelos y traslados de un futbolista misterioso por ciudades y países y adivina quién es con 5 vidas.',
      description_pt:
        'Acompanhe o mapa cronológico de voos e viagens de um craque misterioso por cidades e países e adivinhe quem é com 5 vidas.',
      link: 'games/career_flight.html',
      link_es: 'es/games/career_flight.html',
      link_pt: 'pt/games/career_flight.html',
      icon: 'flight_takeoff',
      accentHex: '#0284c7',
      initialLives: 5,
      launchDate: '2026-12-23',
      cycleDays: 360,
    },
  ];

  const LOCALE_STRINGS = {
    en: {
      newBadge: 'New',
      matchdayBadge: 'Matchday',
      matchdayBadgeTitle: "Aligned with today's featured matchday fixture",
      playCta: 'PLAY CHALLENGE',
      play2pCta: 'PLAY 2P PASS & PLAY',
      playOcCta: 'CREATE OPEN CHALLENGE',
      badge2pTitle: '2-Player Pass & Play',
      ocCalloutText: 'Share a link & live leaderboard on any puzzle.',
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
      compactCount: (shown, total) => `${shown}/${total}`,
      emptyTitle: 'No challenges match these filters.',
      emptySubtitle: "You've completed all challenges in this view.",
      resetFilters: 'Reset filters',
      livesMany: (n) => `${n} lives`,
      livesOne: '1 life',
      archiveLabel: '90-Day Archive',
    },
    es: {
      newBadge: 'Nuevo',
      matchdayBadge: 'Jornada',
      matchdayBadgeTitle: 'Alineado con el partido destacado de hoy',
      playCta: 'JUGAR RETO',
      play2pCta: 'JUGAR 2J PASAR Y JUGAR',
      playOcCta: 'CREAR RETO ABIERTO',
      badge2pTitle: '2 Jugadores Pasar y Jugar',
      ocCalloutText: 'Comparte enlace y ranking en vivo en cualquier juego.',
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
      compactCount: (shown, total) => `${shown} de ${total}`,
      emptyTitle: 'No hay retos que coincidan con estos filtros.',
      emptySubtitle: 'Ya completaste todos los retos de esta vista.',
      resetFilters: 'Restablecer filtros',
      livesMany: (n) => `${n} vidas`,
      livesOne: '1 vida',
      archiveLabel: 'Archivo 90 días',
    },
    pt: {
      newBadge: 'Novo',
      matchdayBadge: 'Rodada',
      matchdayBadgeTitle: 'Alinhado ao grande jogo de hoje',
      playCta: 'JOGAR DESAFIO',
      play2pCta: 'JOGAR 2J PASSA E JOGA',
      playOcCta: 'CRIAR DESAFIO ABERTO',
      badge2pTitle: '2 Jogadores Passa e Joga',
      ocCalloutText: 'Compartilhe um link e ranking ao vivo em qualquer jogo.',
      comingSoonBadge: 'Em breve',
      comingSoonCta: 'EM DESENVOLVIMENTO',
      comingSoonTitle: 'Em breve — fique ligado!',
      solvedBadge: 'Resolvido',
      partialBadge: 'Parcial',
      missedBadge: 'Não acertou',
      inProgressBadge: 'Em andamento',
      viewResultCta: 'VER RESULTADO',
      continueCta: 'CONTINUAR',
      streakText: (n) => `🔥 sequência de ${n}`,
      filterCategoriesAria: 'Categorias de desafios',
      categories: {
        all: 'Todos',
        transfers: 'Transferências',
        connections: 'Conexões',
        records: 'Stats e Escalações',
        logic: 'Critérios e Lógica',
        two_player: '2 Jogadores',
        open_challenge: 'Desafio Aberto',
      },
      unplayedOnly: 'Só não jogados',
      showingCount: (shown, total) => `Mostrando ${shown} de ${total}`,
      compactCount: (shown, total) => `${shown} de ${total}`,
      emptyTitle: 'Nenhum desafio corresponde a estes filtros.',
      emptySubtitle: 'Você completou todos os desafios desta seleção.',
      resetFilters: 'Limpar filtros',
      livesMany: (n) => `${n} vidas`,
      livesOne: '1 vida',
      archiveLabel: 'Arquivo 90 dias',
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
    const l = normalizeLocale(lang);
    const fb = findFallback(game?.id);
    const category = game?.category !== undefined ? game.category : fb?.category;
    const initialLives =
      typeof game?.initialLives === 'number'
        ? game.initialLives
        : typeof fb?.initialLives === 'number'
          ? fb.initialLives
          : undefined;
    const rawLivesLabel =
      l === 'es'
        ? game?.livesLabel_es || fb?.livesLabel_es || game?.livesLabel || fb?.livesLabel
        : l === 'pt'
          ? game?.livesLabel_pt || fb?.livesLabel_pt || game?.livesLabel || fb?.livesLabel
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
    if (l === 'es') {
      return {
        ...base,
        name: game.name_es || fb?.name_es || game.name,
        description: game.description_es || fb?.description_es || game.description,
        link: game.link_es ? game.link_es.replace(/^es\//, '') : game.link,
      };
    }
    if (l === 'pt') {
      const ptLink = game.link_pt || fb?.link_pt;
      return {
        ...base,
        name: game.name_pt || fb?.name_pt || game.name,
        description: game.description_pt || fb?.description_pt || game.description,
        link: ptLink
          ? `/${String(ptLink).replace(/^\/+/, '')}`
          : game.id
            ? `/pt/games/${game.id}.html`
            : game.link,
      };
    }
    return base;
  }

  function formatCardMeta(game, lang, copy) {
    const l = normalizeLocale(lang);
    const c = copy || LOCALE_STRINGS[l] || LOCALE_STRINGS.en;
    const parts = [];
    if (game?.category && game.category !== 'all' && CATEGORIES.includes(game.category)) {
      parts.push(tr(`lobby_cat_${game.category}`, c.categories[game.category], null, l));
    }
    if (typeof game?.initialLives === 'number' && game.initialLives > 0) {
      parts.push(
        game.initialLives === 1
          ? tr('lobby_lives_one', c.livesOne, null, l)
          : tr('lobby_lives_many', c.livesMany(game.initialLives), { count: game.initialLives }, l)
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
  const OFFLINE_PACK_TIMEOUT_MS = 30000;
  const svgIcon = (attrs, body) =>
    `<svg ${attrs} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
  const cloudSvg = (inner) =>
    svgIcon(
      'width="12" height="12" stroke-width="2.2"',
      `<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>${inner}`
    );
  const CLOUD_CHECK_SVG = cloudSvg('<path d="m9.5 14 2 2 4-4"/>');
  const CLOUD_SAVE_SVG = cloudSvg('<path d="M12 12v6"/><path d="m9.5 15.5 2.5 2.5 2.5-2.5"/>');
  let offlinePackState = { status: 'save', lang: 'en', version: '', dateKey: '' };
  let offlinePackTrigger = null;
  let offlineSwListenerBound = false;
  let offlinePackLastSource = 'manual';
  let offlinePackTimer = null;
  let offlinePackRequestId = 0;
  let offlinePackActiveRequestId = 0;
  let offlinePackTimedOut = false;

  function clearOfflinePackTimer() {
    if (offlinePackTimer !== null) {
      clearTimeout(offlinePackTimer);
      offlinePackTimer = null;
    }
  }

  function isOfflineStorageError(err) {
    return /quota|security|storage|notallowed/i.test(String(err || ''));
  }

  function getOfflinePackErrorToast(lang, err) {
    const l = normalizeLocale(lang);
    const isStorage = isOfflineStorageError(err);
    if (l === 'es') {
      return `No se pudo guardar sin conexión. ${isStorage ? 'Revisa el almacenamiento del navegador.' : 'Inténtalo de nuevo.'}`;
    }
    if (l === 'pt') {
      return `Não foi possível salvar offline. ${isStorage ? 'Verifique o armazenamento do navegador ou libere espaço.' : 'Tente novamente.'}`;
    }
    return `Couldn't save offline. ${isStorage ? 'Check browser storage settings or free space.' : 'Please try again.'}`;
  }

  function resolveAssetVersion() {
    if (typeof document === 'undefined') return '';
    try {
      let fb = '';
      const qv = (u) => (u || '').match(/[?&]v=([^&]+)/)?.[1];
      for (let s = document.scripts || [], i = s.length - 1; i >= 0; i--) {
        const src = s[i]?.getAttribute?.('src') || s[i]?.src || '',
          m = qv(src);
        if (!m) continue;
        if (/(?:^|\/)footy-ui(?:\.min)?\.js(?:\?|$)/.test(src)) return decodeURIComponent(m);
        if (!fb && /(?:^|\/)footy-(?:lobby|shell)(?:\.min)?\.js(?:\?|$)/.test(src)) fb = m;
      }
      const cm =
        fb || qv(document.querySelector?.('link[href*="footy-ui"]')?.getAttribute?.('href'));
      return cm ? decodeURIComponent(cm) : '';
    } catch (_) {
      return '';
    }
  }

  // BEGIN GENERATED: DAILY_PACK_LAZY_CHUNKS (from games/footy-ui.min.js — run `npm run build:runtime`)
  const DAILY_PACK_LAZY_CHUNKS = [
    'chunk-34UAUCON.js',
    'chunk-6YWW3JYV.js',
    'chunk-FWWD7NFM.js',
    'chunk-IRD4DWI6.js',
    'chunk-J344KZ37.js',
    'chunk-JAB2ULI3.js',
    'chunk-MZ3B2SOL.js',
    'chunk-NKWQVJ6X.js',
    'chunk-NWOGPJ3Z.js',
    'chunk-OS7GAGEE.js',
    'chunk-SAJLN3N5.js',
    'chunk-T754VD4T.js',
    'chunk-V2ORLEHK.js',
    'chunk-W4HHM62O.js',
    'chunk-X5PMZB7M.js',
    'chunk-YSBPHTJZ.js',
    'daily-scorecard-share-46S7KDZO.js',
    'modal-CQX7UAPK.js',
    'onboarding-4STNHZNF.js',
    'pwa-JPN5E7LO.js',
    'settings-7SHDIMLY.js',
    'share-RNM2B6UU.js',
    'shell-i18n-32KEFNF2.js',
    'shortcuts-Y2CYPL4P.js',
    'stats-D7O62DNN.js',
    'var-5UI5HUNH.js',
  ];
  // END GENERATED: DAILY_PACK_LAZY_CHUNKS

  function buildDailyPackUrls(games, lang) {
    const l = normalizeLocale(lang);
    const prefix = localePrefix(l);
    const v = resolveAssetVersion();
    const q = v ? `?v=${encodeURIComponent(v)}` : '';
    const urls = [];
    const seen = new Set();
    const add = (u) => u && !seen.has(u) && (seen.add(u), urls.push(u));
    add(prefix ? `${prefix}/` : '/');
    add('/games.json');
    (Array.isArray(games) && games.length ? games : FALLBACK_GAMES).forEach((g) => {
      if (!g?.id || g.status === 'coming_soon') return;
      add(`${prefix}/games/${g.id}.html`);
      add(`/games/engines/${g.id}.min.js${q}`);
    });
    [
      'footy-lobby-critical.min.css',
      'footy-ui-deferred.min.css',
      'footy-lobby-deferred.min.css',
      'footy-gameplay-deferred.min.css',
      'fonts/barlow-condensed-700-italic.woff2',
      'fonts/barlow-condensed-700.woff2',
      'fonts/barlow-condensed-800-italic.woff2',
      'fonts/barlow-condensed-800.woff2',
      'fonts/plus-jakarta-sans-400.woff2',
      'fonts/plus-jakarta-sans-600.woff2',
      'fonts/plus-jakarta-sans-700.woff2',
      'footy-engine-kit.min.js',
      'footy-pass-and-play.min.js',
      'footy-top10-engine.min.js',
      'footy-permalink.min.js',
      `footy-i18n.${l}.min.js`,
      `footy-i18n-modals.${l}.min.js`,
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

  const packStamp = (l, v, dateKey = getUtcTodayStr()) =>
    `${l}|${v || ''}|${getUtcTodayStr(dateKey)}`;
  function readOfflinePackMap() {
    try {
      const p = JSON.parse(String(global.localStorage?.getItem?.(OFFLINE_PACK_KEY) || '').trim());
      if (!p || typeof p !== 'object' || Array.isArray(p)) return {};
      const m = {};
      for (const k of SUPPORTED_LOCALES) if (typeof p[k] === 'string' && p[k]) m[k] = p[k];
      return m;
    } catch (_) {
      return {};
    }
  }
  function writeOfflinePackStamp(l, v, dateKey = getUtcTodayStr()) {
    try {
      const k = normalizeLocale(l),
        m = readOfflinePackMap();
      m[k] = packStamp(k, v, dateKey);
      global.localStorage?.setItem?.(OFFLINE_PACK_KEY, JSON.stringify(m));
    } catch (_) {}
  }
  const isPackReady = (l, v, dateKey = getUtcTodayStr()) => {
    const k = normalizeLocale(l);
    return readOfflinePackMap()[k] === packStamp(k, v, dateKey);
  };

  function syncOfflinePackStateForToday(lang) {
    const l = lang ? normalizeLocale(lang) : normalizeLocale(offlinePackState.lang),
      v = resolveAssetVersion(),
      today = getUtcTodayStr(),
      s = offlinePackState,
      same = s.lang === l && s.version === v && s.dateKey === today,
      nextStatus = isPackReady(l, v, today)
        ? 'ready'
        : same && s.status === 'saving'
          ? 'saving'
          : 'save';
    if (!same || s.status !== nextStatus) {
      offlinePackState = { status: nextStatus, lang: l, version: v, dateKey: today };
      return true;
    }
    return false;
  }

  const OFFLINE_PILL_FALLBACKS = {
    ready: { en: 'Offline Ready', es: 'Listo Offline', pt: 'Pronto Offline' },
    saving: { en: 'Saving...', es: 'Guardando...', pt: 'Salvando...' },
    save: { en: 'Save Offline', es: 'Guardar Offline', pt: 'Salvar Offline' },
  };

  const getOfflinePillMeta = (st, lang) => {
    const l = normalizeLocale(lang);
    return st === 'ready'
      ? [
          tr('lobby_offline_ready', OFFLINE_PILL_FALLBACKS.ready[l] || 'Offline Ready', null, l),
          CLOUD_CHECK_SVG,
          true,
          false,
        ]
      : st === 'saving'
        ? [
            tr('lobby_offline_saving', OFFLINE_PILL_FALLBACKS.saving[l] || 'Saving...', null, l),
            CLOUD_SAVE_SVG,
            false,
            true,
          ]
        : [
            tr('lobby_offline_save', OFFLINE_PILL_FALLBACKS.save[l] || 'Save Offline', null, l),
            CLOUD_SAVE_SVG,
            false,
            false,
          ];
  };

  function getOfflinePackState(lang) {
    const l = normalizeLocale(lang || offlinePackState.lang);
    const currentVersion = resolveAssetVersion();
    const today = getUtcTodayStr();
    let status = 'save';
    if (
      offlinePackState.lang === l &&
      offlinePackState.version === currentVersion &&
      offlinePackState.dateKey === today
    ) {
      status = offlinePackState.status;
    } else if (isPackReady(l, currentVersion, today)) {
      status = 'ready';
    }
    const [label, , ready, saving] = getOfflinePillMeta(status, l);
    return {
      status,
      label,
      ready,
      saving,
      lang: l,
      dateKey: today,
      version: currentVersion,
      supported: Boolean(typeof navigator !== 'undefined' && navigator.serviceWorker?.ready),
    };
  }

  function broadcastOfflinePackState(lang) {
    try {
      if (typeof global.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        global.dispatchEvent(
          new CustomEvent('fa-offline-pack-state', {
            detail: getOfflinePackState(lang),
          })
        );
      }
    } catch (_) {}
  }

  function syncOfflinePillDom(lang) {
    const l = normalizeLocale(lang || offlinePackState.lang);
    const btn = typeof document !== 'undefined' && document.getElementById('fa-hub-offline-pill');
    if (btn) {
      const [label, icon, ready, saving] = getOfflinePillMeta(offlinePackState.status, l);
      btn.classList?.toggle?.('is-ready', ready);
      setAttr(btn, 'data-offline-state', offlinePackState.status);
      setAttr(btn, 'aria-label', label);
      setAttr(btn, 'title', label);
      setAttr(btn, 'aria-busy', saving ? 'true' : 'false');
      btn.disabled = saving;
      btn.innerHTML = `${icon}<span>${label}</span>`;
    }
    broadcastOfflinePackState(l);
  }

  function triggerOfflinePackSave(opts) {
    const cfg = opts && typeof opts === 'object' ? opts : {};
    const l = normalizeLocale(cfg.lang || offlinePackState.lang);
    const surface = cfg.surface || 'lobby_offline_pill';
    const currentVersion = resolveAssetVersion();
    const today = getUtcTodayStr();
    if (
      offlinePackState.lang === l &&
      offlinePackState.version === currentVersion &&
      offlinePackState.dateKey === today &&
      (offlinePackState.status === 'saving' || offlinePackState.status === 'ready')
    ) {
      return false;
    }
    if (typeof offlinePackTrigger === 'function' && offlinePackTrigger('manual') !== false) {
      ui()?.trackEvent?.('offline_pack_save_click', {
        locale: l,
        date_key: today,
        trigger_source: 'manual',
        method: 'manual',
        extraDetails: `surface: ${surface}`,
      });
      return true;
    }
    return false;
  }

  function bindOfflinePillClick(offlinePillEl, lang) {
    if (!offlinePillEl || offlinePillEl._faOfflineBound) return;
    offlinePillEl._faOfflineBound = true;
    const l = normalizeLocale(lang);
    offlinePillEl.addEventListener?.('click', () => {
      triggerOfflinePackSave({ lang: l, surface: 'lobby_offline_pill' });
    });
  }

  function scheduleDailyOfflinePrefetch(getGames, lang) {
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : null;
    if (!sw?.ready) return;
    const l = normalizeLocale(lang);
    const v = resolveAssetVersion();
    const initialDateKey = getUtcTodayStr();
    offlinePackState = {
      status: isPackReady(l, v, initialDateKey) ? 'ready' : 'save',
      lang: l,
      version: v,
      dateKey: initialDateKey,
    };

    const normReason = (e, fb) =>
      String(typeof e === 'string' ? e : (e?.name !== 'Error' && e?.name) || e?.message || '')
        .split(':')[0]
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 64) || fb;
    const emitPack = (locale, ready, dateKey, source, extra) =>
      ui()?.trackEvent?.('offline_pack_ready', {
        locale,
        ready,
        date_key: dateKey,
        trigger_source: source,
        method: source,
        ...extra,
        extraDetails: 'surface: lobby_offline_pack',
      });

    if (!offlineSwListenerBound && sw.addEventListener) {
      offlineSwListenerBound = true;
      sw.addEventListener('message', (ev) => {
        const m = ev?.data;
        if (m?.type !== 'DAILY_PACK_STATUS') return;
        clearOfflinePackTimer();
        offlinePackActiveRequestId = 0;
        const wasTimedOut = offlinePackTimedOut;
        offlinePackTimedOut = false;
        const today = getUtcTodayStr();
        const currentVersion = resolveAssetVersion();
        const ready = Boolean(m.ready);
        const cachedCount = Number.isFinite(Number(m.cachedCount)) ? Number(m.cachedCount) : 0;
        const totalCount = Number.isFinite(Number(m.totalCount)) ? Number(m.totalCount) : 0;
        const dateKey =
          typeof m.dateKey === 'string' && UTC_DATE_RE.test(m.dateKey) ? m.dateKey : today;
        const triggerSource = offlinePackLastSource === 'manual' ? 'manual' : 'auto_prefetch';
        if (ready) {
          writeOfflinePackStamp(offlinePackState.lang, currentVersion, dateKey);
        }
        offlinePackState = {
          ...offlinePackState,
          status: ready && dateKey === today ? 'ready' : 'save',
          version: currentVersion,
          dateKey: today,
        };
        syncOfflinePillDom(offlinePackState.lang);
        if (!ready && triggerSource === 'manual' && !wasTimedOut) {
          ui()?.toast?.(getOfflinePackErrorToast(offlinePackState.lang, m.error), 'error');
        }
        if (ready || !wasTimedOut) {
          emitPack(offlinePackState.lang, ready, dateKey, triggerSource, {
            cached_count: cachedCount,
            total_count: totalCount,
            ...(!ready
              ? {
                  outcome_reason: normReason(
                    m.error,
                    cachedCount < totalCount ? 'partial_cache' : 'cache_failed'
                  ),
                }
              : null),
          });
        }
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
      clearOfflinePackTimer();
      const requestId = ++offlinePackRequestId;
      offlinePackActiveRequestId = requestId;
      offlinePackTimedOut = false;
      offlinePackLastSource = triggerSource;
      const setSaveState = (status) => {
        offlinePackState = { status, lang: l, version: currentVersion, dateKey: today };
        syncOfflinePillDom(l);
      };
      setSaveState('saving');
      const resetSave = (err, reason) => {
        setSaveState('save');
        if (triggerSource === 'manual') ui()?.toast?.(getOfflinePackErrorToast(l, err), 'error');
        emitPack(l, false, today, triggerSource, {
          cached_count: 0,
          total_count: urls.length,
          outcome_reason: reason,
        });
      };
      offlinePackTimer = setTimeout(() => {
        if (offlinePackActiveRequestId !== requestId) return;
        offlinePackTimer = null;
        offlinePackActiveRequestId = 0;
        offlinePackTimedOut = true;
        if (offlinePackState.status !== 'saving') return;
        resetSave(undefined, 'timeout');
      }, OFFLINE_PACK_TIMEOUT_MS);
      Promise.resolve(sw.ready)
        .then((reg) => {
          if (offlinePackActiveRequestId !== requestId) return;
          const target = reg?.active || sw.controller;
          if (!target?.postMessage) throw 0;
          target.postMessage({ type: 'CACHE_DAILY_PACK', urls, dateKey: today });
        })
        .catch((err) => {
          if (offlinePackActiveRequestId !== requestId) return;
          clearOfflinePackTimer();
          offlinePackActiveRequestId = 0;
          offlinePackTimedOut = false;
          resetSave(
            err?.name || err?.message || err,
            normReason(err, 'service_worker_unavailable')
          );
        });
      return true;
    };

    offlinePackTrigger = trigger;

    Promise.resolve(sw.ready)
      .then(() => {
        const currentVersion = resolveAssetVersion();
        const today = getUtcTodayStr();
        if (isPackReady(l, currentVersion, today)) {
          offlinePackState = { status: 'ready', lang: l, version: currentVersion, dateKey: today };
          const stamp = packStamp(l, currentVersion, today);
          if (scheduleDailyOfflinePrefetch._rk !== stamp) {
            let tracked = false;
            try {
              const ss = global.sessionStorage;
              if (ss?.getItem?.('fa_pack_reuse') === stamp) tracked = true;
              else ss?.setItem?.('fa_pack_reuse', stamp);
            } catch (_) {}
            scheduleDailyOfflinePrefetch._rk = stamp;
            if (!tracked) emitPack(l, true, today, 'cache_reuse');
          }
        } else {
          syncOfflinePackStateForToday(l);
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
    const d = targetDate instanceof Date ? targetDate : new Date(),
      targetUtc =
        typeof targetDate === 'string' && UTC_DATE_RE.test(targetDate)
          ? parseUtcDateMs(targetDate)
          : Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    return Math.floor((targetUtc - launchUtc) / 864e5);
  }

  function isNewGameFn(game, targetDate) {
    try {
      if (typeof window !== 'undefined' && window.FootyUI?.isNewGame) {
        return targetDate !== undefined
          ? window.FootyUI.isNewGame(game, targetDate)
          : window.FootyUI.isNewGame(game);
      }
    } catch (_) {}
    if (!game) return false;
    if (typeof game === 'string') {
      return !!(game = findFallback(game)) && isNewGameFn(game, targetDate);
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
      const fn = ui()?.getGamePuzzleNum;
      if (fn) return targetDate !== undefined ? fn(g, targetDate) : fn(g);
    } catch (_) {}
    if (!g) return 0;
    if (typeof g === 'string') {
      const f = findFallback(g);
      return f ? getPuzzleNumFn(f, targetDate) : 0;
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
    const add = (d) => typeof d === 'string' && UTC_DATE_RE.test(d) && dateSet.add(d);
    add(data.lastPlayedDate);
    if (data.history && typeof data.history === 'object') {
      for (const k of Object.keys(data.history)) {
        if (!k.startsWith('bit_')) add(data.history[k]?.date);
      }
    }
  }

  function forEachStatRecord(preloadedStats, fn) {
    if (preloadedStats?.forEach && (preloadedStats.size > 0 || preloadedStats.length > 0)) {
      preloadedStats.forEach(fn);
    } else {
      try {
        if (typeof localStorage !== 'undefined' && typeof localStorage.length === 'number') {
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (!key?.startsWith('footy_v2_') || /_(?:inprogress|league_)/.test(key)) continue;
            try {
              fn(JSON.parse(localStorage.getItem(key) || '{}'));
            } catch (_) {}
          }
        }
      } catch (_) {}
    }
  }

  function readArcadeStreakStateLocal() {
    const fn = ui()?.getArcadeStreakState;
    if (fn) return fn();
    try {
      const raw =
        typeof localStorage !== 'undefined' && localStorage.getItem('footy_v2_arcade_streak');
      const p = raw && JSON.parse(raw);
      if (p && typeof p === 'object') return p;
    } catch (_) {}
    return null;
  }

  function computeLongestRunFromSets(playedSet, frozenSet) {
    const sorted = Array.from(playedSet).sort();
    if (!sorted.length) return 0;
    let best = 1,
      run = 1;
    for (let i = 1; i < sorted.length; i++) {
      const prevMs = parseUtcDateMs(sorted[i - 1]),
        currMs = parseUtcDateMs(sorted[i]);
      if (prevMs === null || currMs === null) continue;
      const diff = Math.round((currMs - prevMs) / 864e5);
      if (diff === 1) run++;
      else if (diff === 2) run = frozenSet.has(shiftUtcDateStr(sorted[i - 1], 1)) ? run + 1 : 1;
      else if (diff > 2) run = 1;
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
      return {
        currentArcadeStreak: 0,
        bestArcadeStreak: 0,
        freezes: 0,
        playedToday: false,
        isAtRisk: false,
        riskTier: 'none',
      };
    }

    const stored = readArcadeStreakStateLocal(),
      isUtc = (d) => typeof d === 'string' && UTC_DATE_RE.test(d),
      repairedDates = Array.isArray(stored?.repairedDates)
        ? stored.repairedDates.filter(isUtc)
        : [];
    for (const rd of repairedDates) dates.add(rd);

    const frozenSet = new Set(
      (Array.isArray(stored?.frozenDates) ? stored.frozenDates : []).filter(
        (d) => isUtc(d) && !dates.has(d)
      )
    );

    const today = getUtcTodayStr(referenceDate),
      yesterday = shiftUtcDateStr(today, -1),
      twoDaysAgo = shiftUtcDateStr(today, -2),
      playedToday = dates.has(today),
      playedYesterday = Boolean(yesterday && dates.has(yesterday)),
      frozenYesterday = Boolean(yesterday && !playedYesterday && frozenSet.has(yesterday));

    const walkFrom = (cur) => {
      let count = 0;
      while (cur && (dates.has(cur) || frozenSet.has(cur))) {
        if (dates.has(cur)) count++;
        cur = shiftUtcDateStr(cur, -1);
      }
      return count;
    };

    const todayMs = parseUtcDateMs(today),
      storedLastMs = parseUtcDateMs(stored?.lastPlayedDate),
      storedDiff =
        todayMs !== null && storedLastMs !== null
          ? Math.round((todayMs - storedLastMs) / 864e5)
          : null,
      storedCurrent = Math.max(0, Math.floor(Number(stored?.current) || 0));

    let streak = playedToday || playedYesterday ? walkFrom(playedToday ? today : yesterday) : 0;
    if (!streak && storedCurrent > 0 && (storedDiff === 0 || storedDiff === 1)) {
      streak = storedCurrent;
    }

    const freezes = Math.max(0, Math.min(2, Math.floor(Number(stored?.freezes) || 0)));

    let comebackStatus = 'none';
    let recoverableStreak = 0;
    let missedDate = null;
    let isRecoverable = false;

    if (!playedYesterday && yesterday) {
      let gapStreak = twoDaysAgo ? walkFrom(twoDaysAgo) : 0;
      if (!playedToday && gapStreak === 0 && storedCurrent > 0 && storedDiff === 2) {
        gapStreak = storedCurrent;
      }
      if (gapStreak > 0 && (!playedToday || (!frozenYesterday && freezes === 0))) {
        missedDate = yesterday;
        recoverableStreak = gapStreak;
        isRecoverable = true;
        if (!playedToday && frozenYesterday) {
          streak = gapStreak;
          comebackStatus = 'frozen_grace';
        } else {
          comebackStatus = !playedToday && freezes > 0 ? 'freeze_ready' : 'repair_available';
        }
      }
    }

    const longestRun = computeLongestRunFromSets(dates, frozenSet);
    const storedBest = Math.max(0, Math.floor(Number(stored?.best) || 0));
    const bestArcadeStreak = Math.max(storedBest, streak, recoverableStreak, longestRun);

    const isAtRisk = streak >= 1 && !playedToday;
    const riskTier = isAtRisk ? (streak >= 2 ? 'at_risk' : 'day1_nudge') : 'none';

    const result = {
      currentArcadeStreak: streak,
      bestArcadeStreak,
      freezes,
      playedToday,
      isAtRisk,
      riskTier,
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

  function formatLocalResetLabel(langOrBool) {
    const resolvedLang =
      typeof langOrBool === 'string'
        ? normalizeLocale(langOrBool)
        : langOrBool === true
          ? 'es'
          : 'en';
    const helper = ui()?.formatLocalUtcResetTime;
    if (typeof helper === 'function') {
      try {
        const res = helper({ lang: resolvedLang });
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
      const localeTag = resolvedLang === 'pt' ? 'pt-BR' : resolvedLang === 'es' ? 'es-ES' : 'en-US';
      const localTime = new Intl.DateTimeFormat(localeTag, {
        hour: '2-digit',
        minute: '2-digit',
      }).format(nextUtc);
      return tr(
        'lobby_reset_local_time',
        `00:00 UTC (${localTime} local)`,
        { time: localTime },
        resolvedLang
      );
    } catch (_) {
      return '00:00 UTC';
    }
  }

  const STREAK_RISK_KEY = 'footy_v2_streak_risk_dismissed';
  function isStreakRiskDismissedTodayLocal() {
    const today = getUtcTodayStr();
    try {
      return (
        (typeof sessionStorage !== 'undefined' &&
          sessionStorage.getItem(STREAK_RISK_KEY) === today) ||
        (typeof localStorage !== 'undefined' && localStorage.getItem(STREAK_RISK_KEY) === today)
      );
    } catch (_) {
      return false;
    }
  }

  function dismissStreakRiskTodayLocal() {
    const today = getUtcTodayStr();
    try {
      if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(STREAK_RISK_KEY, today);
    } catch (_) {}
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(STREAK_RISK_KEY, today);
    } catch (_) {}
  }

  function resolveLocaleGamesPrefix(lang) {
    const resolved = normalizeLocale(lang);
    const prefix =
      typeof global.FootyI18n?.getLocalePrefix === 'function'
        ? global.FootyI18n.getLocalePrefix(resolved)
        : localePrefix(resolved);
    return `${prefix}/games/`;
  }

  function resolveLobbyComebackCtaTarget(comebackStatus, opts) {
    if (!comebackStatus || comebackStatus === 'none') return null;
    const cfg = opts || {},
      prefix = resolveLocaleGamesPrefix(cfg.lang),
      snapshot = cfg.snapshot || null,
      statsByGameId = cfg.statsByGameId || null,
      registry = ui()?.GAMES_REGISTRY || [],
      gameList =
        Array.isArray(snapshot?.games) && snapshot.games.length ? snapshot.games : registry,
      getPuzzleNum = ui()?.getGamePuzzleNum,
      today = getUtcTodayStr(cfg.referenceDate),
      yesterday = shiftUtcDateStr(today, -1),
      mk = (gameId, kind) => ({
        gameId,
        href: `${prefix}${gameId}${kind === 'repair' ? '_d1' : ''}.html`,
        kind,
      }),
      readGameRecord = (id) => {
        if (statsByGameId && Object.hasOwn(statsByGameId, id)) return statsByGameId[id];
        try {
          const raw = typeof localStorage !== 'undefined' && localStorage.getItem(`footy_v2_${id}`);
          if (raw) return JSON.parse(raw);
        } catch (_) {}
        return null;
      },
      fallbackId = gameList[0]?.id || 'top_transfers';

    if (comebackStatus === 'repair_available') {
      for (const g of gameList) {
        const id = g?.id;
        if (!id) continue;
        const regEntry = registry.find((r) => r.id === id) || g,
          yNum =
            typeof getPuzzleNum === 'function'
              ? yesterday
                ? getPuzzleNum(regEntry, yesterday)
                : getPuzzleNum(regEntry, today) - 1
              : 1;
        if (yNum < 1) continue;
        const hist = readGameRecord(id)?.history || {};
        if (!hist[`bit_${yNum}`] && !hist[String(yNum)]) return mk(id, 'repair');
      }
      return mk(fallbackId, 'repair');
    }

    if (snapshot?.nextGame?.id) return mk(snapshot.nextGame.id, 'play_today');
    const done = new Set(['won', 'partial', 'loss']);
    for (const g of gameList) {
      const id = g?.id;
      if (!id || (g.status && done.has(g.status))) continue;
      if (readGameRecord(id)?.lastPlayedDate !== today) return mk(id, 'play_today');
    }
    return mk(fallbackId, 'play_today');
  }

  function hasActiveReminderLocal() {
    try {
      const raw = localStorage.getItem('footy_v2_reminder_prefs');
      const p = ui()?.getReminderPrefs?.() || (raw ? JSON.parse(raw) : null);
      return Boolean((typeof p?.addedAt === 'string' && p.addedAt) || p?.pushEnabled);
    } catch (_) {
      return false;
    }
  }

  function bindRemindCta(btn, completed, lang, source, stopProp) {
    btn?.addEventListener?.('click', (e) => {
      if (stopProp) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
      }
      ui()?.trackEvent?.('reminder_cta_click', {
        from_game: 'lobby',
        daily_completed: completed,
        locale: normalizeLocale(lang),
        entry_source: source,
      });
      ui()?.openSettingsModal?.(btn, { focusSection: 'reminders', entrySource: source });
    });
  }

  let streakRiskBannerCssLoaded = false;
  let streakRiskBannerRenderSeq = 0;

  function renderLobbyStreakRiskBanner(strip, opts) {
    if (!strip || typeof document === 'undefined') return;
    const seq = ++streakRiskBannerRenderSeq;
    const existing = document.getElementById('fa-streak-risk-banner');
    const {
      arcadeStreak,
      completed,
      freezes,
      lang,
      comebackStatus = 'none',
      recoverableStreak = 0,
      riskTier = 'none',
      hasActiveReminder: explicitHasActiveReminder,
      snapshot = null,
      nextGame: explicitNextGame = null,
      statsByGameId = null,
    } = opts;
    const l = normalizeLocale(lang);
    const isRepairAvailable = comebackStatus === 'repair_available' && recoverableStreak > 0;
    const displayStreak = isRepairAvailable
      ? recoverableStreak
      : arcadeStreak > 0
        ? arcadeStreak
        : recoverableStreak;
    const isComeback = comebackStatus !== 'none' && displayStreak > 0;
    const effectiveRiskTier =
      !isComeback && completed === 0 && arcadeStreak >= 1
        ? riskTier && riskTier !== 'none'
          ? riskTier
          : arcadeStreak >= 2
            ? 'at_risk'
            : 'day1_nudge'
        : 'none';

    if (
      (!isComeback && effectiveRiskTier === 'none') ||
      (completed > 0 && !isRepairAvailable) ||
      isStreakRiskDismissedTodayLocal()
    ) {
      existing?.remove?.();
      return;
    }
    const ensureCss = ui()?.ensureStreakRiskBannerCss;
    if (!streakRiskBannerCssLoaded && typeof ensureCss === 'function') {
      const pendingCss = ensureCss();
      if (pendingCss && typeof pendingCss.then === 'function') {
        const finishRender = () => {
          streakRiskBannerCssLoaded = true;
          if (seq === streakRiskBannerRenderSeq) {
            renderLobbyStreakRiskBanner(strip, opts);
          }
        };
        pendingCss.then(finishRender, finishRender);
        return;
      }
      streakRiskBannerCssLoaded = true;
    }
    const banner = existing || document.createElement('div');
    banner.id = 'fa-streak-risk-banner';
    banner.setAttribute('role', 'status');

    const resetLabel = formatLocalResetLabel(l);
    const shortResetLabel = resetLabel.replace(/\s*\([^)]*\)$/, '');
    const dismissAria = tr('streak_risk_dismiss_aria', 'Dismiss streak alert', null, l);

    const hasActiveReminder =
      typeof explicitHasActiveReminder === 'boolean'
        ? explicitHasActiveReminder
        : hasActiveReminderLocal();
    const remindCtaText = tr('streak_risk_cta', 'Remind Me', null, l);
    const remindBtnId = isComeback ? 'fa-streak-comeback-remind-btn' : 'fa-streak-risk-remind-btn';
    const remindBtnHtml = hasActiveReminder
      ? ''
      : `<button type="button" id="${remindBtnId}" class="fa-streak-risk-cta fa-streak-risk-remind-cta">${remindCtaText}</button>`;
    const isDay1Nudge = !isComeback && effectiveRiskTier === 'day1_nudge';
    const bannerVariant = isComeback ? comebackStatus : effectiveRiskTier;
    const bannerFreezes = Number.isFinite(freezes) ? freezes : 0;
    let titleHtml;
    let descHtml;
    let actionsHtml;
    let comebackTarget = null;
    let riskNextGame = null;
    if (isComeback) {
      const isRepair = comebackStatus === 'repair_available';
      const variant = isRepair ? 'repair' : 'frost';
      banner.className = `fa-streak-risk-banner fa-streak-risk-banner--comeback fa-streak-risk-banner--${variant} mb-3`;
      banner.setAttribute('data-comeback-status', comebackStatus);
      banner.removeAttribute?.('data-risk-tier');

      const titleText = isRepair
        ? tr(
            'streak_comeback_repair_title',
            `Your ${displayStreak}-day Played Streak can be repaired!`,
            { count: displayStreak },
            lang
          )
        : tr(
            'streak_comeback_freeze_title',
            `Your ${displayStreak}-day Played Streak is protected!`,
            { count: displayStreak },
            lang
          );
      descHtml = isRepair
        ? tr(
            'streak_comeback_repair_desc',
            `Complete 1 yesterday archive puzzle before ${resetLabel} to restore your streak.`,
            { resetTime: resetLabel },
            lang
          )
        : comebackStatus === 'frozen_grace'
          ? tr(
              'streak_comeback_frozen_desc',
              `Yesterday is covered by a Streak Freeze. Complete 1 game today before ${resetLabel} to extend your streak.`,
              { resetTime: resetLabel },
              lang
            )
          : tr(
              'streak_comeback_freeze_desc',
              `Play 1 game today before ${resetLabel} to apply your Streak Freeze and keep it alive.`,
              { resetTime: resetLabel },
              lang
            );
      const ctaText = isRepair
        ? tr('streak_comeback_repair_cta', "Repair Yesterday's Puzzle", null, lang)
        : tr('streak_comeback_play_cta', 'Play Today to Save', null, lang);
      const shortCtaText = isRepair
        ? tr('streak_comeback_repair_cta_short', 'Repair', null, l)
        : tr('streak_comeback_play_cta_short', 'Play', null, l);
      comebackTarget = resolveLobbyComebackCtaTarget(comebackStatus, {
        lang: l,
        snapshot,
        statsByGameId,
      });
      const ctaHref = comebackTarget?.href || `${resolveLocaleGamesPrefix(l)}top_transfers.html`;

      const shortTitleText = isRepair
        ? tr(
            'streak_comeback_repair_short_title',
            `${displayStreak}-day streak repairable`,
            { count: displayStreak },
            l
          )
        : tr(
            'streak_comeback_freeze_short_title',
            `${displayStreak}-day streak protected`,
            { count: displayStreak },
            l
          );
      const shortDescText = isRepair
        ? tr(
            'streak_comeback_repair_short_desc',
            `1 yesterday puzzle · ${shortResetLabel}`,
            { resetTime: shortResetLabel },
            l
          )
        : tr(
            'streak_comeback_freeze_short_desc',
            `1 game today · ${shortResetLabel}`,
            { resetTime: shortResetLabel },
            l
          );
      titleHtml = `<span aria-hidden="true">${isRepair ? '🛠️' : '❄️'}</span> <span class="fa-streak-risk-cta-full">${titleText}</span><span class="fa-streak-risk-cta-short">${shortTitleText}</span>`;
      descHtml = `<span class="fa-streak-risk-cta-full">${descHtml}</span><span class="fa-streak-risk-cta-short">${shortDescText}</span>`;
      actionsHtml = `<a id="fa-streak-comeback-cta" href="${ctaHref}" class="fa-streak-risk-cta fa-streak-risk-cta--${variant}" data-comeback-action="${comebackTarget?.kind || ''}" aria-label="${ctaText}"><span class="fa-streak-risk-cta-full">${ctaText}</span><span class="fa-streak-risk-cta-short" aria-hidden="true">${shortCtaText}</span></a>${remindBtnHtml}`;
    } else {
      banner.className = isDay1Nudge
        ? 'fa-streak-risk-banner fa-streak-risk-banner--day1 mb-3'
        : 'fa-streak-risk-banner mb-3';
      banner.removeAttribute?.('data-comeback-status');
      banner.setAttribute('data-risk-tier', effectiveRiskTier);

      if (isDay1Nudge) {
        const fullTitleText = tr(
          'streak_day1_nudge_title',
          'Make it a 2-day streak today!',
          null,
          l
        );
        const shortTitleText = tr(
          'streak_day1_nudge_short_title',
          'Make it a 2-day streak!',
          null,
          l
        );
        titleHtml = `<span aria-hidden="true">✨</span> <span class="fa-streak-risk-cta-full">${fullTitleText}</span><span class="fa-streak-risk-cta-short">${shortTitleText}</span>`;
      } else {
        const fullTitleText = tr(
          'streak_risk_title',
          `Your ${arcadeStreak}-day Played Streak is at risk!`,
          { count: arcadeStreak },
          l
        );
        const shortTitleText = tr(
          'streak_risk_short_title',
          `${arcadeStreak}-day streak at risk`,
          { count: arcadeStreak },
          l
        );
        titleHtml = `<span aria-hidden="true">🔥</span> <span class="fa-streak-risk-cta-full">${fullTitleText}</span><span class="fa-streak-risk-cta-short">${shortTitleText}</span>`;
      }
      const descText = isDay1Nudge
        ? tr(
            'streak_day1_nudge_desc',
            `You started a 1-day streak yesterday. Complete 1 game before ${resetLabel} to reach Day 2.`,
            { resetTime: resetLabel },
            l
          )
        : tr(
            'streak_risk_desc',
            `Complete 1 game today before ${resetLabel}.`,
            { resetTime: resetLabel },
            l
          );
      const freezeText =
        freezes > 0
          ? ` · ❄️ ${tr(
              'streak_risk_freeze_note',
              `${freezes} freeze ready`,
              { count: freezes },
              l
            )}`
          : '';
      const shortDescText = isDay1Nudge
        ? tr(
            'streak_day1_nudge_short_desc',
            `1 game today · ${shortResetLabel}`,
            { resetTime: shortResetLabel },
            l
          )
        : tr(
            'streak_risk_short_desc',
            `1 game today · ${shortResetLabel}`,
            { resetTime: shortResetLabel },
            l
          );
      descHtml = `<span class="fa-streak-risk-cta-full">${descText}${freezeText}</span><span class="fa-streak-risk-cta-short">${shortDescText}</span>`;
      riskNextGame = explicitNextGame || snapshot?.nextGame || null;
      const escAttr = (val) =>
        String(val ?? '').replace(
          /[&<>"']/g,
          (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
        );
      const playLabel = riskNextGame?.title
        ? tr('streak_risk_play_cta', `Play ${riskNextGame.title}`, { game: riskNextGame.title }, l)
        : tr('streak_risk_play_fallback', 'Play Next Game', null, l);
      const shortPlayLabel = tr('streak_risk_play_cta_short', 'Play', null, l);
      const playBtnHtml =
        riskNextGame && riskNextGame.url
          ? `<a id="fa-streak-risk-play-btn" href="${escAttr(riskNextGame.url)}" class="fa-streak-risk-cta fa-streak-risk-play-cta" aria-label="${escAttr(playLabel)}"><span class="fa-streak-risk-cta-full">${escAttr(playLabel)} <span aria-hidden="true">→</span></span><span class="fa-streak-risk-cta-short" aria-hidden="true">${escAttr(shortPlayLabel)}</span></a>`
          : '';
      actionsHtml = `${playBtnHtml}${remindBtnHtml}`;
    }
    banner.innerHTML =
      `<div class="fa-streak-risk-copy"><strong class="fa-streak-risk-title">${titleHtml}</strong>` +
      `<span class="fa-streak-risk-desc">${descHtml}</span></div>` +
      `<div class="fa-streak-risk-actions">${actionsHtml}` +
      `<button type="button" id="fa-streak-risk-dismiss-btn" class="fa-streak-risk-dismiss" aria-label="${dismissAria}">✕</button></div>`;

    if (!existing && strip.parentNode) {
      strip.parentNode.insertBefore(banner, strip);
    }
    const todayKey = getUtcTodayStr();
    const bannerEvt = {
      surface: 'lobby',
      reason: bannerVariant,
      arcade_streak: displayStreak,
      streak_freezes_remaining: bannerFreezes,
      date_key: todayKey,
    };
    const bannerViewKey = 'fa_streak_risk_banner_viewed_lobby';
    let alreadyViewedToday = false;
    try {
      if (typeof sessionStorage !== 'undefined') {
        alreadyViewedToday = sessionStorage.getItem(bannerViewKey) === todayKey;
        if (!alreadyViewedToday) sessionStorage.setItem(bannerViewKey, todayKey);
      }
    } catch (_) {}
    if (!alreadyViewedToday) {
      ui()?.trackEvent?.('streak_risk_banner_view', bannerEvt);
    }
    banner
      .querySelector(isComeback ? '#fa-streak-comeback-cta' : '#fa-streak-risk-play-btn')
      ?.addEventListener('click', () => {
        ui()?.trackEvent?.('streak_risk_banner_click', {
          ...bannerEvt,
          useBeacon: true,
          from_game: 'lobby',
          to_game: isComeback ? comebackTarget?.gameId || 'top_transfers' : riskNextGame?.id || '',
          ...(isComeback && comebackTarget?.kind
            ? { extraDetails: `comeback_action: ${comebackTarget.kind}` }
            : {}),
        });
      });
    banner.querySelector('#fa-streak-risk-dismiss-btn')?.addEventListener('click', () => {
      dismissStreakRiskTodayLocal();
      ui()?.trackEvent?.('streak_risk_banner_dismiss', bannerEvt);
      banner.remove?.();
      document.getElementById('stats-streak-risk-banner')?.remove?.();
    });
    bindRemindCta(
      banner.querySelector(`#${remindBtnId}`),
      completed,
      lang,
      isComeback ? 'lobby_comeback_banner' : 'lobby_streak_risk_banner'
    );
  }

  function buildDailyScorecardUrl(lang, utmSource) {
    return ui()?.buildDailyScorecardUrl?.(lang, utmSource);
  }

  function _withLobbyScorecardDefaults(opts, defaultSurface) {
    const cfg = opts || {};
    return {
      ...cfg,
      arcadeStreak:
        typeof cfg.arcadeStreak === 'number' ? cfg.arcadeStreak : calculateArcadeStreak(),
      ...(defaultSurface ? { shareSurface: cfg.shareSurface || defaultSurface } : {}),
    };
  }

  function buildDailyScorecardText(opts) {
    return ui()?.buildDailyScorecardText?.(_withLobbyScorecardDefaults(opts));
  }

  function shareDailyScorecard(opts) {
    return ui()?.shareDailyScorecard?.(_withLobbyScorecardDefaults(opts, 'lobby_daily_scorecard'));
  }

  function shareDailyScorecardImage(opts) {
    return ui()?.shareDailyScorecardImage?.(
      _withLobbyScorecardDefaults(opts, 'lobby_daily_scorecard_image')
    );
  }

  const LOBBY_SWEEP_CONFETTI_DURATION_MS = 1800;
  const LOBBY_SWEEP_CONFETTI_PIECES = [
    { x: -112, y: -26, r: -48, d: 0, c: '#059669', w: 9, h: 9, rad: 2 },
    { x: -86, y: -48, r: 35, d: 40, c: '#F59E0B', w: 8, h: 8, rad: 99 },
    { x: -64, y: -16, r: -72, d: 20, c: '#10b981', w: 12, h: 5, rad: 99 },
    { x: -42, y: -56, r: 64, d: 60, c: '#fcca66', w: 8, h: 8, rad: 2 },
    { x: -20, y: -38, r: -28, d: 30, c: '#059669', w: 10, h: 5, rad: 99 },
    { x: 18, y: -54, r: 52, d: 50, c: '#F59E0B', w: 9, h: 9, rad: 2 },
    { x: 44, y: -34, r: -60, d: 15, c: '#10b981', w: 8, h: 8, rad: 99 },
    { x: 68, y: -50, r: 42, d: 70, c: '#fcca66', w: 12, h: 5, rad: 99 },
    { x: 92, y: -22, r: -35, d: 35, c: '#059669', w: 9, h: 9, rad: 2 },
    { x: 116, y: -36, r: 78, d: 85, c: '#F59E0B', w: 7, h: 7, rad: 99 },
    { x: -102, y: 18, r: 54, d: 90, c: '#fcca66', w: 10, h: 5, rad: 99 },
    { x: -74, y: 36, r: -44, d: 55, c: '#059669', w: 8, h: 8, rad: 2 },
    { x: -48, y: 24, r: 28, d: 110, c: '#F59E0B', w: 7, h: 7, rad: 99 },
    { x: 48, y: 26, r: -52, d: 95, c: '#10b981', w: 10, h: 5, rad: 99 },
    { x: 76, y: 38, r: 66, d: 65, c: '#F59E0B', w: 9, h: 9, rad: 2 },
    { x: 106, y: 16, r: -30, d: 105, c: '#059669', w: 8, h: 8, rad: 99 },
    { x: -58, y: -62, r: 82, d: 120, c: '#059669', w: 7, h: 7, rad: 2 },
    { x: 58, y: -64, r: -84, d: 130, c: '#fcca66', w: 8, h: 8, rad: 99 },
    { x: -28, y: 42, r: 46, d: 80, c: '#10b981', w: 9, h: 4, rad: 99 },
    { x: 30, y: 44, r: -40, d: 75, c: '#F59E0B', w: 9, h: 4, rad: 99 },
  ];

  function isReducedMotionPreferred() {
    const uiApi = ui();
    if (typeof uiApi?.prefersReducedMotion === 'function') {
      return Boolean(uiApi.prefersReducedMotion());
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        return Boolean(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      } catch (_) {}
    }
    return false;
  }

  function triggerLobbySweepConfetti(strip, utcDateKey) {
    if (!strip || typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return false;
    }
    if (isReducedMotionPreferred()) return false;
    const dateKey = utcDateKey || getUtcTodayStr();
    const latchKey = `fa_lobby_sweep_confetti_${dateKey}`;
    try {
      if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(latchKey) === '1') {
        return false;
      }
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(latchKey, '1');
      }
    } catch (_) {}
    const existing =
      strip.querySelector?.('#fa-lobby-sweep-confetti') ||
      document.getElementById?.('fa-lobby-sweep-confetti');
    existing?.remove?.();
    const layer = document.createElement('div');
    layer.id = 'fa-lobby-sweep-confetti';
    layer.className = 'fa-lobby-sweep-confetti';
    layer.setAttribute?.('aria-hidden', 'true');
    layer.innerHTML = LOBBY_SWEEP_CONFETTI_PIECES.map(
      (p) =>
        `<span class="fa-lobby-confetti-piece" style="--fa-cx:${p.x}px;--fa-cy:${p.y}px;--fa-rot:${p.r}deg;--fa-delay:${p.d}ms;background:${p.c};width:${p.w}px;height:${p.h}px;border-radius:${p.rad}px;"></span>`
    ).join('');
    if (strip.insertBefore && strip.firstChild) {
      strip.insertBefore(layer, strip.firstChild);
    } else {
      strip.appendChild?.(layer);
    }
    if (typeof setTimeout === 'function') {
      const tid = setTimeout(() => {
        layer.remove?.();
      }, LOBBY_SWEEP_CONFETTI_DURATION_MS);
      tid?.unref?.();
    }
    return true;
  }

  function renderDailyProgressStrip(opts) {
    const cfg = opts || {};
    const lang = normalizeLocale(cfg.lang);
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
      statsByGameId: cfg.statsByGameId || undefined,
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
    const isRepairAvailable = comebackStatus === 'repair_available' && recoverableStreak > 0;
    const displayStreak = isRepairAvailable
      ? recoverableStreak
      : arcadeStreak > 0
        ? arcadeStreak
        : recoverableStreak;
    const riskTier =
      typeof cfg.arcadeStreak === 'number'
        ? snapshot.completed === 0 && arcadeStreak >= 1
          ? arcadeStreak >= 2
            ? 'at_risk'
            : 'day1_nudge'
          : 'none'
        : streakSummary.riskTier || 'none';
    const hasActiveReminder = hasActiveReminderLocal();
    renderLobbyStreakRiskBanner(strip, {
      arcadeStreak,
      completed: snapshot.completed,
      freezes: streakSummary.freezes,
      comebackStatus,
      recoverableStreak,
      riskTier,
      hasActiveReminder,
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
      comebackStatus !== 'none' &&
      displayStreak > 0 &&
      (snapshot.completed === 0 || isRepairAvailable);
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
        ? svgIcon(
            'class="fa-daily-strip-streak-icon" width="13" height="13" stroke-width="2.2"',
            '<path d="M12 2c.5 3.2-2.5 5.2-2.5 8.2 0 1.4.9 2.5 2.1 2.8-.4-1.3.3-2.6 1.4-3.4.5 2 2.5 3.3 2.5 5.7A5.5 5.5 0 0 1 10 21a5.5 5.5 0 0 1-5.5-5.5c0-3.7 3.2-6 4.7-9.6.6-1.4 1.6-2.8 2.8-3.9z"/>'
          )
        : '';
    const streakBaseText =
      displayStreak === 1
        ? tr('daily_streak_pill_one', '1-DAY STREAK', null, lang)
        : tr('daily_streak_pill', `${displayStreak}-DAY STREAK`, { count: displayStreak }, lang);
    const streakGraceSuffix = isComebackPill
      ? ` · ${
          isRepairPill
            ? tr('streak_pill_repairable', 'REPAIRABLE', null, lang)
            : comebackStatus === 'frozen_grace'
              ? tr('streak_pill_frozen_grace', 'PROTECTED', null, lang)
              : tr('streak_pill_freeze_ready', 'FREEZE READY', null, lang)
        }`
      : '';
    const streakPillHtml =
      displayStreak > 0
        ? `<button id="fa-hub-arcade-streak-pill" type="button" class="fa-daily-strip-streak${streakTierCls}"${streakTierAttr} data-action="open-lobby-stats" data-view="calendar" data-entry-source="lobby_streak_pill">${streakFlameHtml}${streakBaseText}${streakGraceSuffix}</button>`
        : '';

    const badgeDefaultText = tr('lobby_trophy_shelf', 'Trophy Shelf', null, lang);
    const badgeTrophySvg = svgIcon(
      'class="fa-badges-chip-icon" width="13" height="13" stroke-width="2.1"',
      '<path d="M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3M12 14v4M8 21h8M10 18h4"/>'
    );
    const badgeChipHtml = `<button id="fa-hub-badges-chip" type="button" class="fa-daily-strip-badges-chip" data-action="open-lobby-stats" data-view="trophies" data-entry-source="lobby_badges_chip">${badgeTrophySvg}<span class="fa-badges-chip-count">${badgeDefaultText}</span></button>`;

    const hydrateBadgesChip = () => {
      const chip =
        typeof document !== 'undefined' ? document.getElementById('fa-hub-badges-chip') : null;
      const valEl = chip?.querySelector?.('.fa-badges-chip-count');
      if (!valEl) return;
      const setCount = (count) => {
        valEl.textContent = tr('lobby_badges_count', `${count} Badges`, { count }, lang);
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

    const resetLabel = tr('daily_reset_in', 'NEXT RESET IN', null, lang);
    const initialCountdown = progressApi.formatUtcCountdown();

    const segmentsHtml = snapshot.games
      .map(
        (g, idx) =>
          `<span class="fa-daily-strip-seg fa-daily-strip-seg--${g.status || 'unplayed'}" style="--fa-seg-idx:${idx}" title="${g.title}"></span>`
      )
      .join('');

    const shareLabel = tr('daily_share_scorecard_btn', 'SHARE SCORECARD', null, lang);
    const imageLabel = tr('img_btn', 'IMAGE', null, lang);
    const downloadSvg = svgIcon(
      'width="15" height="15" stroke-width="2.2"',
      '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>'
    );
    const buildShareBtnHtml = (isPrimary) =>
      `<div class="fa-daily-strip-share-row">` +
      `<button id="fa-hub-share-scorecard-btn" type="button" class="fa-daily-strip-share-btn${isPrimary ? ' fa-daily-strip-share-btn--primary' : ''}"><span class="material-symbols-outlined" aria-hidden="true">share</span><span>${shareLabel}</span></button>` +
      `<button id="fa-hub-share-image-btn" type="button" class="fa-daily-strip-share-btn fa-daily-strip-share-image-btn" aria-label="${imageLabel}">${downloadSvg}<span class="fa-daily-strip-share-image-label">${imageLabel}</span></button>` +
      `</div>`;

    let actionHtml;
    if (!snapshot.allCompleted && snapshot.nextGame) {
      const nextGame = snapshot.nextGame;
      const isResume = nextGame.status === 'in_progress';
      const playNextText = isResume
        ? tr('resume_next_game', `RESUME: ${nextGame.title}`, { game: nextGame.title }, lang)
        : tr('play_next_game', `PLAY NEXT: ${nextGame.title}`, { game: nextGame.title }, lang);
      const leftText =
        snapshot.remaining === 1
          ? tr('daily_left_one', '1 LEFT', null, lang)
          : tr(
              'daily_left_count',
              `${snapshot.remaining} LEFT`,
              { count: snapshot.remaining },
              lang
            );
      const shareBtnHtml = snapshot.completed > 0 ? buildShareBtnHtml(false) : '';
      actionHtml = `<a id="fa-hub-next-game-cta" href="${nextGame.url}" class="fa-daily-strip-cta" data-game-id="${nextGame.id}"${isResume ? ' data-cta-mode="resume"' : ''}><span class="fa-daily-strip-cta-title">${playNextText}</span><span class="fa-daily-strip-cta-pill"><span>${leftText}</span><span class="material-symbols-outlined fa-daily-strip-cta-arrow" aria-hidden="true">arrow_forward</span></span></a>${shareBtnHtml}`;
    } else {
      const sweepBadgeText = tr(
        'lobby_daily_sweep',
        `DAILY SWEEP ${snapshot.total}/${snapshot.total}`,
        { completed: snapshot.total, total: snapshot.total },
        lang
      );
      const shareBtnHtml = snapshot.completed > 0 ? buildShareBtnHtml(true) : '';
      actionHtml = `<div id="fa-hub-all-done-badge" class="fa-daily-strip-done-badge fa-daily-sweep-banner"><span class="material-symbols-outlined fa-daily-sweep-badge-icon" aria-hidden="true">emoji_events</span><span>${sweepBadgeText}</span></div>${shareBtnHtml}`;
    }

    const offlineVersion = resolveAssetVersion();
    const offlineDateKey = getUtcTodayStr();
    const currentOfflineStatus =
      offlinePackState.lang === lang &&
      offlinePackState.version === offlineVersion &&
      offlinePackState.dateKey === offlineDateKey
        ? offlinePackState.status
        : 'save';
    const [oLabel, oIcon, oReady, oSaving] = getOfflinePillMeta(currentOfflineStatus, lang);
    const offlinePillHtml = `<button id="fa-hub-offline-pill" type="button" class="fa-offline-pill${oReady ? ' is-ready' : ''}" data-offline-state="${currentOfflineStatus}" aria-label="${oLabel}" title="${oLabel}" aria-live="polite" aria-busy="${oSaving ? 'true' : 'false'}"${oSaving ? ' disabled' : ''}>${oIcon}<span>${oLabel}</span></button>`;
    const reminderChipLabel = tr('lobby_remind_chip', 'Remind', null, lang);
    const reminderChipAriaLabel = tr('lobby_remind_chip_aria', 'Remind me daily', null, lang);
    const reminderChipHtml = hasActiveReminder
      ? ''
      : `<button id="fa-hub-reminder-chip" type="button" class="fa-daily-strip-reminder-chip" aria-label="${reminderChipAriaLabel}"><span class="material-symbols-outlined fa-daily-strip-clock" aria-hidden="true">schedule</span><span>${reminderChipLabel}</span></button>`;

    strip.classList?.[snapshot.allCompleted ? 'add' : 'remove']?.('is-daily-sweep');
    strip.innerHTML = `<div class="fa-daily-strip-main"><div class="fa-daily-strip-meta"><span class="fa-daily-strip-count-group"><span class="fa-daily-strip-count">${playedLabel}</span>${streakPillHtml}</span><div class="fa-daily-strip-utils">${badgeChipHtml}${reminderChipHtml}${offlinePillHtml}</div><span class="fa-daily-strip-reset"><span class="material-symbols-outlined fa-daily-strip-clock" aria-hidden="true">schedule</span><span class="fa-sr-only">${resetLabel} </span><span class="fa-daily-strip-reset-label" aria-hidden="true">${resetLabel}</span><span id="fa-hub-reset-timer" class="fa-daily-strip-timer">${initialCountdown}</span></span></div><div class="fa-daily-strip-segments" role="progressbar" aria-label="${playedLabel}" aria-valuemin="0" aria-valuemax="${snapshot.total}" aria-valuenow="${snapshot.completed}">${segmentsHtml}</div></div><div class="fa-daily-strip-action">${actionHtml}</div>`;

    strip.classList?.remove?.('hidden');

    if (snapshot.allCompleted) {
      triggerLobbySweepConfetti(strip, offlineDateKey);
    }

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
    const streakPillEl = findEl('fa-hub-arcade-streak-pill');
    streakPillEl?.addEventListener?.('click', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      ui()?.openStatsModal?.('lobby', streakPillEl, {
        view: 'calendar',
        entrySource: 'lobby_streak_pill',
      });
    });
    bindRemindCta(
      findEl('fa-hub-reminder-chip'),
      snapshot.completed,
      lang,
      'lobby_progress_strip',
      true
    );
    bindOfflinePillClick(findEl('fa-hub-offline-pill'), lang);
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
        shareDailyScorecard({ snapshot, arcadeStreak, lang, triggerEl: shareBtnEl });
      });
      shareImageBtnEl?.addEventListener?.('click', () => {
        if (shareImageBtnEl.disabled) return;
        const defaultHtml = shareImageBtnEl.innerHTML;
        const genLabel = tr('img_wait', 'CREATING...', null, lang);
        const savedBtnLabel = tr('lobby_saved_btn', 'SAVED!', null, lang);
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
            rec_reason: snapshot.nextGame.recReason || 'daily_rotation',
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
            ? svgIcon(
                'class="fa-filter-chip-2p-icon" stroke-width="2"',
                '<path d="M17 20h5v-2a3 3 0 0 0-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 0 1 5.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 0 1 9.288 0M15 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"/>'
              )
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
    cueEl.innerHTML = svgIcon(
      'class="fa-filter-pills-chevron" stroke-width="2.5"',
      '<path d="m9 18 6-6-6-6"/>'
    );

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
    const ocCallout = tr('lobby_oc_callout', copy.ocCalloutText, null, lang);
    if (ocChip) {
      setAttr(ocChip, 'title', ocCallout);
    }
    if (nodes.ocHintEl) {
      nodes.ocHintEl.hidden = !isOcActive;
      if (isOcActive) {
        nodes.ocHintEl.removeAttribute?.('hidden');
        if (nodes.ocHintEl.textContent !== ocCallout) {
          nodes.ocHintEl.textContent = ocCallout;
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
    const compactLabel =
      typeof copy.compactCount === 'function'
        ? copy.compactCount(shownCount, totalCount)
        : `${shownCount}/${totalCount}`;
    setAttr(nodes.countEl, 'data-compact-count', compactLabel);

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
    '#0ea5e9': 'sky',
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
    const uiApi = ui();
    const minArchiveNum =
      typeof uiApi?.getMinArchivePuzzleNum === 'function'
        ? uiApi.getMinArchivePuzzleNum(puzzleNum)
        : Math.max(1, puzzleNum - 90);
    const total = Math.max(0, puzzleNum - minArchiveNum);
    if (total < 1) return null;
    let completed = 0;
    let firstUnplayedDay = 0;
    const hasHistMap = Boolean(archiveHistory && typeof archiveHistory === 'object');
    if (hasHistMap || (storage && typeof storage.getPuzzleResult === 'function')) {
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
    const daysAgo = firstUnplayedDay || 1;
    const href =
      firstUnplayedDay > 7
        ? String(game.link).replace(/\.html$/i, `_p${puzzleNum - firstUnplayedDay}.html`)
        : String(game.link).replace(/\.html$/i, `_d${daysAgo}.html`);
    return { completed, total, daysAgo, href };
  }

  function getMatchdayAlignedGames() {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') {
      return new Set();
    }
    const banner = document.getElementById('fa-matchday-banner');
    const raw = banner?.getAttribute?.('data-matchday-games') || '';
    if (!raw.trim()) return new Set();
    return new Set(
      raw
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
    );
  }

  function buildGameCard(game, lang, copy, matchdayGames) {
    const hue = resolveAccentHue(game.accentHex || '#059669');
    const isComingSoon = game.status === 'coming_soon';
    const todayStatus = game.todayStatus || { status: 'unplayed' };
    const stats = game.stats || { streak: 0 };
    const isNew =
      !isComingSoon && (typeof game.isNew === 'boolean' ? game.isNew : isNewGameFn(game));
    const alignedSet = matchdayGames instanceof Set ? matchdayGames : getMatchdayAlignedGames();
    const isMatchdayAligned = !isComingSoon && Boolean(game.id) && alignedSet.has(game.id);
    const metaCue = formatCardMeta(game, lang, copy);

    const renderBadge = (cls, icon, label, iconCls) =>
      `<span class="font-mono text-[10px] font-bold ${cls} rounded-full uppercase tracking-wider flex items-center gap-1"><span class="material-symbols-outlined${iconCls ? ' ' + iconCls : ''}" style="font-size:11px" aria-hidden="true">${icon}</span> ${label}</span>`;
    const matchdayBadgeHtml = isMatchdayAligned
      ? `<span class="fa-matchday-card-badge font-mono text-[10px] font-bold border px-2.5 py-1 rounded-full uppercase tracking-wider flex items-center gap-1 shadow-sm" data-matchday-badge="true" title="${copy.matchdayBadgeTitle}"><span class="material-symbols-outlined" style="font-size:11px" aria-hidden="true">sports_soccer</span> ${copy.matchdayBadge}</span>`
      : '';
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
    const cardBodyHtml = `<div class="space-y-4"><div class="flex items-center justify-between"><span class="material-symbols-outlined text-4xl p-2 rounded-xl fa-lobby-card-icon fa-accent-badge-${hue}" aria-hidden="true">${game.icon}</span><div class="flex items-center gap-2 flex-wrap justify-end">${matchdayBadgeHtml}${pnpBadgeHtml}${newBadgeHtml}${badgeHtml}</div></div><div class="space-y-1"><h4 class="font-headline text-2xl uppercase italic tracking-wide fa-wrap-card-copy fa-accent-${hue} ${isComingSoon ? '' : 'group-hover:transition-colors'}">${game.name}</h4><p class="text-on-surface-variant text-sm fa-wrap-card-copy">${game.description}</p>${metaCueHtml}</div></div><div class="flex items-center justify-between border-t border-white/5 pt-4 mt-4"><div class="flex items-center gap-3"><span class="${ctaCls}" data-card-cta="true"${ctaStyleAttr}>${ctaText}</span>${stats.streak > 0 ? `<span class="text-[10px] font-mono text-on-surface-variant">${copy.streakText(stats.streak)}</span>` : ''}</div><span class="material-symbols-outlined text-on-surface-variant ${isComingSoon ? '' : 'group-hover:translate-x-1 transition-transform'}" aria-hidden="true">${isComingSoon ? 'lock' : 'arrow_forward'}</span></div>`;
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
      const { card, game, isComingSoon } = entry;
      const isVisible = isComingSoon
        ? activeCategory === 'all' && !unplayedOnly
        : (!unplayedOnly || !entry.isCompleted) &&
          (is2pFilter
            ? !!game.supportsPassAndPlay
            : isOcFilter || activeCategory === 'all' || game.category === activeCategory);

      const nextHidden = !isVisible;
      const primaryLink =
        !isComingSoon &&
        (card.querySelector?.('a[data-card-primary]') ||
          card.querySelector?.('a[data-game-id]') ||
          null);

      if (!isComingSoon) {
        const mode2p = is2pFilter && game.supportsPassAndPlay;
        const baseHref = entry.baseHref || card._faBaseHref || game.link;
        const nextHref = mode2p
          ? withPassAndPlayMode(baseHref, true)
          : isOcFilter
            ? withOpenChallengeMode(baseHref, true)
            : baseHref;
        if (card.href !== nextHref) card.href = nextHref;
        if (primaryLink) {
          if (primaryLink.href !== nextHref) primaryLink.href = nextHref;
          setAttr(primaryLink, 'href', nextHref);
          if (Boolean(primaryLink.hidden) !== nextHidden) primaryLink.hidden = nextHidden;
        }
        const ctaEl = card.querySelector?.('[data-card-cta]');
        if (ctaEl) {
          const nextCta = mode2p
            ? copy.play2pCta
            : isOcFilter
              ? copy.playOcCta
              : entry.baseCtaText || card._faBaseCtaText || copy.playCta;
          if (ctaEl.textContent !== nextCta) ctaEl.textContent = nextCta;
        }
      }

      const wasHidden = Boolean(card.hidden);
      if (wasHidden !== nextHidden) card.hidden = nextHidden;

      if (nextHidden) {
        card.classList?.remove?.('fa-card-reveal');
      } else if (wasHidden && !ui()?.prefersReducedMotion?.() && card.classList?.add) {
        card.classList.remove('fa-card-reveal');
        card.classList.add('fa-card-reveal');
        if (!card._faRevealBound && typeof card.addEventListener === 'function') {
          card._faRevealBound = true;
          card.addEventListener('animationend', (ev) => {
            if (!ev || ev.animationName === 'fa-card-reveal-in') {
              card.classList?.remove?.('fa-card-reveal');
            }
          });
        }
      }

      if (isVisible) {
        visibleTotal += 1;
        if (!isComingSoon) {
          shownCount += 1;
          const rank = String(++playableRank);
          setAttr(card, 'data-sort-rank', rank);
          if (primaryLink) setAttr(primaryLink, 'data-sort-rank', rank);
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
      console.error('render:', renderError);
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
    const lang = normalizeLocale(opts.lang);
    const gamesJsonUrl = opts.gamesJsonUrl || (lang === 'en' ? 'games.json' : '../games.json');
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
          console.log('fallback:', e);
          return false;
        });
    };

    const refreshLobbyState = ({ refetchCatalog = false } = {}) => {
      lastRenderedDate = getUtcTodayStr();
      syncOfflinePackStateForToday(lang);
      storageMap.clear();
      calculateGlobalStats(renderCurrent().statsByGameId);
      return refetchCatalog ? fetchAndRefreshCatalog() : Promise.resolve(true);
    };

    const handleRollover = () => refreshLobbyState({ refetchCatalog: true });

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
      ui()?.trackEvent?.('lobby_filter_change', {
        setting,
        value,
        locale: lang,
        daily_completed: r?.dailyCompleted || 0,
        extraDetails: `shown: ${r?.shownCount || 0}/${r?.totalCount || 0} | ${filterCtx(filterState)}`,
      });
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
          const activeLang = grid._faLobbyLang || lang;
          const trackLobbyArchiveReplay = () => {
            if (archiveGameId && typeof FootyUI !== 'undefined') {
              const daysAgo = parseInt(archiveLink.getAttribute('data-days-ago'), 10) || 1;
              FootyUI.trackEvent?.('archive_replay_click', {
                game_id: archiveGameId,
                days_ago: daysAgo,
                locale: activeLang,
                extraDetails: 'surface: lobby_card',
              });
            }
          };
          const isDirectNav = Boolean(
            event?.metaKey ||
            event?.ctrlKey ||
            event?.shiftKey ||
            event?.altKey ||
            event?.button === 1
          );
          if (archiveGameId && !isDirectNav) {
            event?.preventDefault?.();
            const openBrowser = () => {
              const fn =
                typeof FootyUI !== 'undefined' && typeof FootyUI.openArchiveBrowser === 'function'
                  ? FootyUI.openArchiveBrowser
                  : null;
              if (fn) {
                fn(archiveGameId, {
                  source: 'lobby_card',
                  lang: activeLang,
                  triggerEl: archiveLink,
                });
                return true;
              }
              return false;
            };
            const fallbackHref = archiveLink.getAttribute('href');
            const redirectFallback = () => {
              if (fallbackHref && global.location) {
                trackLobbyArchiveReplay();
                global.location.href = fallbackHref;
              }
            };
            if (!openBrowser()) {
              if (typeof document !== 'undefined' && document.head) {
                const v = resolveAssetVersion();
                const src = `/games/footy-permalink.min.js${v ? `?v=${encodeURIComponent(v)}` : ''}`;
                const existing = document.querySelector?.('script[src*="footy-permalink"]');
                if (existing) {
                  existing.addEventListener?.(
                    'load',
                    () => {
                      if (!openBrowser()) redirectFallback();
                    },
                    { once: true }
                  );
                } else {
                  const s = document.createElement('script');
                  s.src = src;
                  s.async = true;
                  s.onload = () => {
                    if (!openBrowser()) redirectFallback();
                  };
                  s.onerror = () => {
                    redirectFallback();
                  };
                  document.head.appendChild(s);
                }
              } else {
                redirectFallback();
              }
            }
          } else if (archiveGameId) {
            trackLobbyArchiveReplay();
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
    const syncIfNeeded = (force) => {
      const dateChanged = getUtcTodayStr() !== lastRenderedDate;
      if (force || pageWasHidden || dateChanged) {
        pageWasHidden = false;
        refreshLobbyState({ refetchCatalog: dateChanged });
      }
    };
    const cleanups = [];
    const bind = (target, ev, fn) => {
      if (target?.addEventListener) {
        target.addEventListener(ev, fn);
        cleanups.push(() => target.removeEventListener?.(ev, fn));
      }
    };
    if (typeof window !== 'undefined') {
      bind(window, 'pagehide', () => {
        pageWasHidden = true;
      });
      bind(window, 'pageshow', (e) => syncIfNeeded(e?.persisted));
      bind(window, 'storage', (e) => {
        if (!e || e.key === null || String(e.key).startsWith('footy_v2_')) syncIfNeeded(true);
      });
    }
    if (typeof document !== 'undefined') {
      bind(document, 'visibilitychange', () => {
        if (document.visibilityState === 'hidden') pageWasHidden = true;
        else if (document.visibilityState === 'visible') syncIfNeeded(false);
      });
    }
    cleanupLobbySyncListeners = () => cleanups.forEach((fn) => fn());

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
    const lbId = 'fa-daily-leaderboard-section';
    const section = document.getElementById(lbId);
    if (!section) return;

    const w = typeof window !== 'undefined' ? window : null;
    const lbSel = '[data-lb-action],[data-lb-period],[data-lb-scope]';
    const lbAttr = (el, k) => el.getAttribute?.(`data-lb-${k}`) || '';
    let hydrated = false;
    let observer = null;
    let pointerInteracting = false;

    const clearPointer = () => {
      pointerInteracting = false;
    };

    const cleanup = () => {
      observer?.disconnect();
      observer = null;
      section.removeEventListener?.('pointerdown', onPointerDown);
      section.removeEventListener?.('click', onSectionClick);
      section.removeEventListener?.('focusin', onSectionFocusIn);
      w?.removeEventListener?.('hashchange', onHashChange);
      w?.removeEventListener?.('pointerup', clearPointer);
      w?.removeEventListener?.('pointercancel', clearPointer);
    };

    const trigger = (onReady) => {
      if (hydrated) return;
      hydrated = true;
      pointerInteracting = false;
      cleanup();
      return ui()?.initLobbyLeaderboard?.(
        typeof onReady === 'function' ? { lang, onReady } : { lang }
      );
    };

    const onPointerDown = () => {
      pointerInteracting = true;
      w?.addEventListener?.('pointerup', clearPointer, { once: true });
      w?.addEventListener?.('pointercancel', clearPointer, { once: true });
    };

    const onSectionFocusIn = () => {
      if (!pointerInteracting) trigger();
    };

    const findReplayTarget = (meta) => {
      for (const el of section.querySelectorAll?.(lbSel) || []) {
        if (meta.action && lbAttr(el, 'action') === meta.action) {
          if (!meta.code || lbAttr(el, 'code') === meta.code) return el;
        } else if (
          (meta.period && lbAttr(el, 'period') === meta.period) ||
          (meta.scope && lbAttr(el, 'scope') === meta.scope)
        ) {
          return el;
        }
      }
      return null;
    };

    const onSectionClick = (e) => {
      const replayTarget = e?.target?.closest?.(lbSel) || null;
      const meta = replayTarget
        ? {
            action: lbAttr(replayTarget, 'action'),
            period: lbAttr(replayTarget, 'period'),
            scope: lbAttr(replayTarget, 'scope'),
            code: lbAttr(replayTarget, 'code'),
          }
        : null;
      const wasHydrated = hydrated;
      let replayed = false;
      const replayClick = () => {
        if (replayed || !replayTarget) return;
        replayed = true;
        (replayTarget.isConnected !== false ? replayTarget : findReplayTarget(meta))?.click?.();
      };
      const initResult = trigger(replayTarget ? replayClick : null);
      if (!wasHydrated && replayTarget && !replayed && typeof initResult?.then !== 'function') {
        replayClick();
      }
    };

    const isLbHash = () => w?.location?.hash === `#${lbId}`;
    const onHashChange = () => {
      if (isLbHash()) trigger();
    };

    if (
      (typeof w?.location?.search === 'string' && /[?&]league=[^&]+/i.test(w.location.search)) ||
      isLbHash()
    ) {
      trigger();
      return;
    }

    section.addEventListener?.('pointerdown', onPointerDown, { passive: true });
    section.addEventListener?.('click', onSectionClick, { passive: true });
    section.addEventListener?.('focusin', onSectionFocusIn);
    w?.addEventListener?.('hashchange', onHashChange);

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
    const lang = normalizeLocale(opts.lang);
    const gamesJsonUrl = opts.gamesJsonUrl || (lang === 'en' ? 'games.json' : '../games.json');
    const accentColor = opts.accentColor || '#059669';
    if (lang !== 'en' && typeof FootyI18n !== 'undefined') FootyI18n.setLang?.(lang);
    const applyAccent = () => {
      if (typeof ui()?.initAccentColor === 'function') {
        ui().initAccentColor(accentColor);
        return true;
      }
      return false;
    };
    let accentApplied = applyAccent();
    const startApp = () => {
      if (lang !== 'en' && typeof FootyI18n !== 'undefined') FootyI18n.setLang?.(lang);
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

  function initOfflinePackPill(config) {
    const opts = config || {};
    const l = normalizeLocale(opts.lang || 'pt');
    const pillId = opts.pillId || 'fa-hub-offline-pill';
    const getGames =
      typeof opts.getGames === 'function'
        ? opts.getGames
        : () => (Array.isArray(opts.games) && opts.games.length ? opts.games : FALLBACK_GAMES);
    const mount = () => {
      scheduleDailyOfflinePrefetch(getGames, l);
      syncOfflinePackStateForToday(l);
      syncOfflinePillDom(l);
      const pillEl = typeof document !== 'undefined' && document.getElementById(pillId);
      bindOfflinePillClick(pillEl, l);
    };
    if (typeof document !== 'undefined' && document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', mount);
    } else {
      mount();
    }
  }

  global.FootyLobby = {
    init,
    initOfflinePackPill,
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
    getOfflinePackState,
    triggerOfflinePackSave,
    getOfflinePackErrorToast,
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
