/*
 * Generated from src/footy-pass-and-play.js and shared modules via `npm run build:runtime` — edit modular sources, not this file.
 */
(function () {
  'use strict';

  // ── Module: src/league-shared/pack-pool.js ──
  /*
   * Playmaker / FootyArcade — Shared League Pack Cache & Step-0 Pool Hydration Helpers
   * Bundled into footy-league-mode and footy-pass-and-play at build time.
   */

  const COMPACT_POOL_KEYS = ['valid_id_deltas', 'valid_custom_ids', 'valid_names_no_id'];

  function getSharedPackCache(fallbackCache) {
    if (typeof window !== 'undefined' && window) {
      if (!window.__faLeaguePackCache || typeof window.__faLeaguePackCache !== 'object') {
        window.__faLeaguePackCache = Object.create(null);
      }
      return window.__faLeaguePackCache;
    }
    return fallbackCache || Object.create(null);
  }

  function getSharedPackEntry(leagueSlug, gameId, fallbackCache) {
    const cache = getSharedPackCache(fallbackCache);
    const cacheKey = `${leagueSlug}:${gameId}`;
    let entry = cache[cacheKey];
    if (!entry || typeof entry !== 'object') {
      entry = {
        manifest: null,
        manifestPromise: null,
        chunks: Object.create(null),
        chunkPromises: Object.create(null),
      };
      cache[cacheKey] = entry;
    } else {
      if (!entry.chunks || typeof entry.chunks !== 'object') {
        entry.chunks = Object.create(null);
      }
      if (!entry.chunkPromises || typeof entry.chunkPromises !== 'object') {
        entry.chunkPromises = Object.create(null);
      }
    }
    return entry;
  }

  function resolveLeaguePoolUrl(packsBase, poolId, poolHash) {
    const base = String(packsBase || '').replace(/\/+$/, '');
    const q = poolHash ? `?v=${encodeURIComponent(poolHash)}` : '';
    return `${base}/_pools/${encodeURIComponent(poolId)}.json${q}`;
  }

  function isCompactPoolPayload(poolData) {
    return Boolean(
      poolData &&
      typeof poolData === 'object' &&
      !Array.isArray(poolData) &&
      COMPACT_POOL_KEYS.some((k) => Array.isArray(poolData[k]))
    );
  }

  function isValidPoolPayload(poolData) {
    return (
      isCompactPoolPayload(poolData) ||
      Array.isArray(poolData) ||
      Array.isArray(poolData?.valid_players)
    );
  }

  function hydrateStep0Pool(step0, poolData) {
    if (!step0 || !isValidPoolPayload(poolData)) {
      return false;
    }
    if (isCompactPoolPayload(poolData)) {
      for (const k of COMPACT_POOL_KEYS) {
        if (Array.isArray(poolData[k])) step0[k] = poolData[k];
      }
      if (typeof poolData.valid_players_count === 'number') {
        step0.valid_players_count = poolData.valid_players_count;
      }
      if (poolData.valid_names_pool) {
        step0.valid_names_pool = poolData.valid_names_pool;
      }
      if (typeof poolData.rarity_weights === 'string') {
        step0.rarity_weights = poolData.rarity_weights;
      }
      if (poolData.rarity_benchmarks && typeof poolData.rarity_benchmarks === 'object') {
        step0.rarity_benchmarks = poolData.rarity_benchmarks;
      }
    } else {
      step0.valid_players = Array.isArray(poolData) ? poolData : poolData.valid_players;
      if (!Array.isArray(poolData) && Array.isArray(poolData.valid_player_ids)) {
        step0.valid_player_ids = poolData.valid_player_ids;
      }
    }
    delete step0.valid_players_pool;
    return true;
  }

  // ── Module: src/footy-ui/js/dom-visibility.js ──
  // Zero-dependency DOM visibility helper shared across footy-ui, footy-shell, and footy-pass-and-play.
  const isHiddenStyle = (s) => s?.display === 'none' || s?.visibility === 'hidden';
  const hasHiddenAttr = (el) =>
    typeof el.hasAttribute === 'function'
      ? el.hasAttribute('hidden')
      : el.getAttribute?.('hidden') !== null && el.getAttribute?.('hidden') !== undefined;

  function isElementVisible(el, boundary) {
    if (!el || el.disabled || el.hidden === true || hasHiddenAttr(el)) return false;
    const gcs =
      typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
        ? window.getComputedStyle
        : null;
    const hasHtmlEl = typeof HTMLElement !== 'undefined';
    for (let cur = el; cur && cur !== boundary; cur = cur.parentNode) {
      if (
        cur.hidden === true ||
        cur.classList?.contains?.('hidden') ||
        hasHiddenAttr(cur) ||
        cur.getAttribute?.('aria-hidden') === 'true' ||
        isHiddenStyle(cur.style) ||
        (gcs && hasHtmlEl && cur instanceof HTMLElement && isHiddenStyle(gcs(cur)))
      ) {
        return false;
      }
    }
    return true;
  }

  // ── Module: src/footy-pass-and-play.js ──
  /**
   * FootyPassAndPlay — Standalone lazy-loaded local 2-player Pass & Play controller.
   *
   * Loaded on demand when the user clicks "Pass & Play" or visits ?mode=pass-and-play
   * on any of the 12 turn-friendly modes:
   *   this_and_that, anyone_but, passport_fc, top_transfers, top_scorers, more_or_less,
   *   linem_up, teammates, player_chain, transfer_destination, club_connect, played_with
   *
   * Holds all match state strictly in memory — never mutates FootyStorage / localStorage.
   */

  const global = typeof window !== 'undefined' ? window : globalThis;

  const MAX_NAME_LEN = 16;
  const DEFAULT_LIVES_OPTIONS = [3, 5, 7];
  const SHOT_CLOCK_OPTIONS = [0, 15, 30, 45];
  const SHOT_CLOCK_URGENT_SEC = 5;
  const SHOT_CLOCK_ANNOUNCE_THRESHOLDS = [10, 5];
  const SESSION_STORAGE_KEY = 'fa_pnp_session_prefs_v1';
  const HINTS_PER_PLAYER_PER_ROUND = 1;
  const LIVE_ROOM_PARTICIPANT_KEY = 'fa_oc_participant_id';
  const LIVE_ROOM_DEFAULT_API_URL =
    'https://script.google.com/macros/s/AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA/exec';
  const LIVE_ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const LIVE_POLL_INTERVAL_MS = 2000;
  const LIVE_ENDED_POLL_INTERVAL_MS = 4000;
  const LIVE_POLL_MAX_BACKOFF_MS = 15000;
  let _fallbackLiveParticipantId = '';
  const SUPPORTED_GAMES = [
    { id: 'this_and_that', en: 'This & That', es: 'Esto y Aquello', pt: 'Isso ou Aquilo' },
    { id: 'anyone_but', en: 'Anyone But', es: 'Cualquiera Menos', pt: 'Qualquer Um Menos' },
    { id: 'passport_fc', en: 'Passport FC', es: 'Pasaporte FC', pt: 'Passaporte FC' },
    { id: 'top_transfers', en: 'Top Transfers', es: 'Top Fichajes', pt: 'Top Transferências' },
    { id: 'top_scorers', en: 'Top Scorers', es: 'Máximos Goleadores', pt: 'Maiores Artilheiros' },
    { id: 'more_or_less', en: 'More or Less', es: 'Más o Menos', pt: 'Mais ou Menos' },
    { id: 'linem_up', en: "Lin'em Up", es: 'Once Inicial', pt: 'Escalação' },
    { id: 'teammates', en: 'Teammates', es: 'Compañeros', pt: 'Companheiros' },
    {
      id: 'player_chain',
      en: 'Player Chain',
      es: 'Cadena de Jugadores',
      pt: 'Corrente de Jogadores',
    },
    {
      id: 'transfer_destination',
      en: 'Transfer Destination',
      es: 'Destino de Fichaje',
      pt: 'Destino da Transferência',
    },
    { id: 'club_connect', en: 'Club Connect', es: 'Conexión de Clubes', pt: 'Conexão de Clubes' },
    { id: 'played_with', en: 'Played With', es: 'Jugó Con', pt: 'Jogou Com' },
    { id: 'footy_grid', en: 'Footy Grid', es: 'Cuadrícula Fútbol', pt: 'Grade Futebol' },
  ];
  const LEAGUE_PACKS = [
    ['', 'Current Puzzle', 'Reto Actual', 'Desafio Atual'],
    ['champions-league', 'Champions League'],
    ['europa-league', 'Europa League'],
    ['premier-league', 'Premier League'],
    ['la-liga', 'La Liga'],
    ['serie-a', 'Serie A'],
    ['bundesliga', 'Bundesliga'],
    ['ligue-1', 'Ligue 1'],
    ['world-cup', 'World Cup Pack', 'Pack Mundial', 'Pack Copa do Mundo'],
    ['brasileirao', 'Brasileirão'],
    ['copa-libertadores', 'Copa Libertadores'],
  ].map(([slug, en, es, pt]) => ({
    slug,
    en: es ? en : `${en} Pack`,
    es: es || `Pack ${en}`,
    pt: pt || `Pack ${en}`,
  }));

  const PLAYER_STYLES = [
    {
      index: 0,
      accent: '#b76dff',
      text: '#ddb7ff',
      bg: 'rgba(183, 109, 255, 0.2)',
      border: 'rgba(183, 109, 255, 0.55)',
      glow: '0 0 18px rgba(183, 109, 255, 0.28)',
      cls: 'fa-pnp-owner-p1',
    },
    {
      index: 1,
      accent: '#4edea3',
      text: '#4edea3',
      bg: 'rgba(78, 222, 163, 0.16)',
      border: 'rgba(78, 222, 163, 0.5)',
      glow: '0 0 18px rgba(78, 222, 163, 0.24)',
      cls: 'fa-pnp-owner-p2',
    },
  ];

  const STRINGS = {
    en: {
      badge: 'Pass & Play',
      setupTitle: 'PASS & PLAY',
      setupSubtitle: '2-Player Local Match · Same Device',
      setupNote: 'Solo daily streaks & archive progress stay untouched.',
      p1Label: 'Player 1 Name',
      p2Label: 'Player 2 Name',
      p1Default: 'Player 1',
      p2Default: 'Player 2',
      livesLabel: 'Lives Per Player',
      shotClockLabel: 'Turn Shot Clock (Optional)',
      shotClockOff: 'Off',
      shotClockSec: '{n}s',
      timerAria: '{n} seconds remaining',
      timeoutToast: "Time's up for {name}! -1 life.",
      packLabel: 'Puzzle Source (Optional League Pack)',
      startBtn: 'START MATCH',
      cancelBtn: 'Cancel',
      turnSuffix: "'S TURN",
      waiting: 'WAITING',
      out: 'OUT',
      soloExit: 'Solo Exit',
      endMatch: 'End Match',
      viewResults: 'View Results',
      confirmEndTitle: 'END MATCH?',
      confirmEndMsg: 'End this round early and reveal all remaining answers?',
      confirmEndOk: 'END MATCH',
      confirmEndCancel: 'KEEP PLAYING',
      confirmExitTitle: 'EXIT TO SOLO?',
      confirmExitMsg: 'Leave Pass & Play? Your current match and series score will be cleared.',
      confirmExitOk: 'EXIT TO SOLO',
      confirmExitCancel: 'STAY IN MATCH',
      dailyPuzzle: 'Daily Puzzle',
      puzzleHash: 'Puzzle #',
      promptSuffix: 'ENTER A QUALIFYING FOOTBALLER:',
      promptMoreOrLess: 'MORE OR LESS?',
      turnAnnounce: '{name} — your turn!',
      winsTitle: '{name} WINS!',
      drawTitle: "IT'S A DRAW!",
      matchOverSub: 'Pass & Play Match Complete',
      livesLeftLabel: 'Lives Left',
      tiebreakerLives: 'Tie-Breaker: More Lives Left',
      tiebreakerHints: 'Tie-Breaker: Fewer Hints Used',
      seriesBadge: 'Series {p1}-{p2}',
      seriesBadgeDraws: 'Series {p1}-{p2} ({d}D)',
      seriesModal: 'Series (Round {r}): {p1Name} {p1} – {p2} {p2Name}',
      seriesModalDraws: 'Series (Round {r}): {p1Name} {p1} – {p2} {p2Name} · {d}D',
      switchPackLabel: 'Next Rematch Pack',
      switchGameLabel: 'Play Another 2P Game',
      switchGameBtn: 'Play',
      dailyToPackToast: 'Daily match complete — continuing with {pack}!',
      rematchBtn: 'Rematch (Next Puzzle)',
      backToSoloBtn: 'Back to Solo',
      shareResultBtn: 'Share Result',
      whatsappBtn: 'WhatsApp',
      saveImageBtn: 'Save Image',
      savingImageBtn: 'Generating...',
      loadingNext: 'Loading next puzzle...',
      packLoadErr: 'Could not load League Pack. Using current puzzle.',
      noMorePuzzles: 'No more unplayed puzzles in this pack — starting fresh!',
      heartsAria: '{n} lives remaining',
      hintBadge: '💡 {rem}/{max}',
      hintAriaAvail: '{n} hint remaining this round',
      hintAriaUsed: 'Hint used this round',
      hintLimitReached: '{name} already used their 1 hint this round.',
      winnerTag: 'WINNER',
      drawTag: 'DRAW',
      tabLocal: 'Local Pass & Play',
      tabLive: 'Live 1v1 Room',
      modeTablistAria: '2-Player Mode',
      liveBadge: 'LIVE',
      liveTitle: 'LIVE 1V1 ROOM',
      liveSubtitle: 'Invite a friend · Separate devices · Zero sign-up',
      liveNote: 'Solo daily streaks & archive progress stay untouched.',
      yourNameLabel: 'Your Name',
      createRoomBtn: 'CREATE ROOM',
      creatingRoomBtn: 'Creating room...',
      joinRoomBtn: 'Join',
      joiningRoomBtn: 'Joining...',
      roomCodeLabel: 'ROOM CODE',
      joinCodeLabel: 'Join Another Code',
      joinCodeHeading: 'Join a Room by Code',
      joinCodePlaceholder: 'e.g. K7M-4PX',
      copyLinkBtn: 'Copy Link',
      copiedBtn: 'Copied!',
      liveStatusWaiting: 'Waiting for Player 2 to join...',
      liveStatusActive: 'Syncing turns · Room Active',
      liveStatusSyncing: 'Submitting turn...',
      liveStatusReconnecting: 'Reconnecting · Retrying...',
      liveStatusEnded: 'Match complete · Ready for rematch',
      liveYourTurn: 'YOUR TURN',
      liveWaitingFor: "WAITING FOR {name}'S TURN...",
      liveWaitingOpponent: 'Waiting for opponent...',
      liveRoomJoined: 'Joined room {code}!',
      liveOpponentJoined: '{name} joined the room — match started!',
      liveTurnConflict: 'Board synced with latest move.',
      liveRoomNotFound: 'Room not found or expired (rooms expire after 2 hours idle).',
      liveRoomFull: 'This room already has 2 players.',
      liveInvalidCode: 'Enter a valid 6-character room code.',
      liveNetworkErr: 'Connection issue — retrying automatically.',
      liveWrongGame: 'Room {code} is for {game}.',
      liveOpenGameBtn: 'Open {game}',
      liveModeLabel: 'Mode',
      liveLivesLabel: 'Lives',
      liveShotClockLabel: 'Shot Clock',
      liveLeaveRoom: 'Leave Room',
      liveWrongGuessToast: '{name} missed ({guess})',
      liveCorrectGuessToast: '{name} solved {guess}!',
      liveRematchSynced: 'Rematch started — Round {r}!',
      liveWhatsappShare: 'Play me live 1v1 on Playmaker ({game})! Room code: {code} — {url}',
      stickyHudAria: 'Jump to scoreboard',
    },
    es: {
      badge: 'Pasar y Jugar',
      setupTitle: 'PASAR Y JUGAR',
      setupSubtitle: 'Duelo Local 2 Jugadores · Mismo Dispositivo',
      setupNote: 'Tus rachas diarias y el archivo en solitario no cambian.',
      p1Label: 'Nombre Jugador 1',
      p2Label: 'Nombre Jugador 2',
      p1Default: 'Jugador 1',
      p2Default: 'Jugador 2',
      livesLabel: 'Vidas por Jugador',
      shotClockLabel: 'Reloj de Turno (Opcional)',
      shotClockOff: 'Sin reloj',
      timerAria: '{n} segundos restantes',
      timeoutToast: '¡Se acabó el tiempo para {name}! -1 vida.',
      packLabel: 'Fuente de Retos (Pack de Liga Opcional)',
      startBtn: 'EMPEZAR DUELO',
      cancelBtn: 'Cancelar',
      turnPrefix: 'TURNO DE ',
      waiting: 'ESPERANDO',
      out: 'ELIMINADO',
      soloExit: 'Salir a Solo',
      endMatch: 'Terminar',
      viewResults: 'Ver Resultados',
      confirmEndTitle: '¿TERMINAR DUELO?',
      confirmEndMsg: '¿Terminar esta ronda antes y revelar todas las respuestas restantes?',
      confirmEndOk: 'TERMINAR',
      confirmEndCancel: 'SEGUIR JUGANDO',
      confirmExitTitle: '¿SALIR A SOLO?',
      confirmExitMsg:
        '¿Salir de Pasar y Jugar? Se perderá el duelo actual y el marcador de la serie.',
      confirmExitOk: 'SALIR A SOLO',
      confirmExitCancel: 'SEGUIR EN DUELO',
      dailyPuzzle: 'Reto Diario',
      puzzleHash: 'Reto #',
      promptSuffix: 'ESCRIBE UN FUTBOLISTA VÁLIDO:',
      promptMoreOrLess: '¿MÁS O MENOS?',
      turnAnnounce: '¡Turno de {name}!',
      winsTitle: '¡GANA {name}!',
      drawTitle: '¡EMPATE!',
      matchOverSub: 'Duelo Pasar y Jugar Finalizado',
      livesLeftLabel: 'Vidas',
      tiebreakerLives: 'Desempate: Más Vidas Restantes',
      tiebreakerHints: 'Desempate: Menos Pistas Usadas',
      seriesBadge: 'Serie {p1}-{p2}',
      seriesBadgeDraws: 'Serie {p1}-{p2} ({d}E)',
      seriesModal: 'Serie (Ronda {r}): {p1Name} {p1} – {p2} {p2Name}',
      seriesModalDraws: 'Serie (Ronda {r}): {p1Name} {p1} – {p2} {p2Name} · {d}E',
      switchPackLabel: 'Pack de Siguiente Revancha',
      switchGameLabel: 'Jugar Otro Modo 2J',
      switchGameBtn: 'Jugar',
      dailyToPackToast: 'Reto diario completado — ¡continuamos con {pack}!',
      rematchBtn: 'Revancha (Siguiente Reto)',
      backToSoloBtn: 'Volver a Solo',
      shareResultBtn: 'Compartir Resultado',
      saveImageBtn: 'Guardar Imagen',
      savingImageBtn: 'Generando...',
      loadingNext: 'Cargando siguiente reto...',
      packLoadErr: 'No se pudo cargar el Pack de Liga. Usando el reto actual.',
      noMorePuzzles: '¡No quedan retos sin jugar en este pack — empezando de nuevo!',
      heartsAria: '{n} vidas restantes',
      hintAriaAvail: '{n} pista restante esta ronda',
      hintAriaUsed: 'Pista usada esta ronda',
      hintLimitReached: '{name} ya usó su pista en esta ronda.',
      winnerTag: 'GANADOR',
      drawTag: 'EMPATE',
      tabLocal: 'Local (1 Dispositivo)',
      tabLive: 'Sala 1v1 En Vivo',
      modeTablistAria: 'Modo 2 Jugadores',
      liveBadge: 'EN VIVO',
      liveTitle: 'SALA 1V1 EN VIVO',
      liveSubtitle: 'Invita a un amigo · Dispositivos separados · Sin registro',
      liveNote: 'Tus rachas diarias y el archivo en solitario no cambian.',
      yourNameLabel: 'Tu Nombre',
      createRoomBtn: 'CREAR SALA',
      creatingRoomBtn: 'Creando sala...',
      joinRoomBtn: 'Unirse',
      joiningRoomBtn: 'Uniéndose...',
      roomCodeLabel: 'CÓDIGO DE SALA',
      joinCodeLabel: 'Unirse a Otro Código',
      joinCodeHeading: 'Unirse con Código',
      joinCodePlaceholder: 'ej. K7M-4PX',
      copyLinkBtn: 'Copiar Enlace',
      copiedBtn: '¡Copiado!',
      liveStatusWaiting: 'Esperando a que se una Jugador 2...',
      liveStatusActive: 'Sincronizando turnos · Sala Activa',
      liveStatusSyncing: 'Enviando turno...',
      liveStatusReconnecting: 'Reconectando · Reintentando...',
      liveStatusEnded: 'Duelo finalizado · Listo para revancha',
      liveYourTurn: 'TU TURNO',
      liveWaitingFor: 'ESPERANDO TURNO DE {name}...',
      liveWaitingOpponent: 'Esperando rival...',
      liveRoomJoined: '¡Te uniste a la sala {code}!',
      liveOpponentJoined: '¡{name} se unió a la sala — comienza el duelo!',
      liveTurnConflict: 'Tablero sincronizado con el último turno.',
      liveRoomNotFound: 'Sala no encontrada o expirada (expiran tras 2 horas inactivas).',
      liveRoomFull: 'Esta sala ya tiene 2 jugadores.',
      liveInvalidCode: 'Introduce un código válido de 6 caracteres.',
      liveNetworkErr: 'Problema de conexión — reintentando automáticamente.',
      liveWrongGame: 'La sala {code} es de {game}.',
      liveOpenGameBtn: 'Abrir {game}',
      liveModeLabel: 'Modo',
      liveLivesLabel: 'Vidas',
      liveShotClockLabel: 'Reloj',
      liveLeaveRoom: 'Salir de Sala',
      liveWrongGuessToast: '{name} falló ({guess})',
      liveCorrectGuessToast: '¡{name} acertó {guess}!',
      liveRematchSynced: '¡Revancha iniciada — Ronda {r}!',
      liveWhatsappShare: '¡Juega 1v1 en vivo conmigo en Playmaker ({game})! Código: {code} — {url}',
      stickyHudAria: 'Ir al marcador',
    },
    pt: {
      badge: 'Passar e Jogar',
      setupTitle: 'PASSAR E JOGAR',
      setupSubtitle: 'Duelo Local 2 Jogadores · Mesmo Dispositivo',
      setupNote: 'Suas sequências diárias e o progresso solo permanecem intactos.',
      p1Label: 'Nome do Jogador 1',
      p2Label: 'Nome do Jogador 2',
      p1Default: 'Jogador 1',
      p2Default: 'Jogador 2',
      livesLabel: 'Vidas por Jogador',
      shotClockLabel: 'Relógio de Turno (Opcional)',
      shotClockOff: 'Sem relógio',
      timerAria: '{n} segundos restantes',
      timeoutToast: 'Acabou o tempo de {name}! -1 vida.',
      packLabel: 'Fonte de Desafios (Pack de Liga Opcional)',
      startBtn: 'INICIAR DUELO',
      cancelBtn: 'Cancelar',
      turnPrefix: 'VEZ DE ',
      waiting: 'AGUARDANDO',
      out: 'ELIMINADO',
      soloExit: 'Sair para Solo',
      endMatch: 'Encerrar',
      viewResults: 'Ver Resultados',
      stickyHudAria: 'Ir para o placar',
      confirmEndTitle: 'ENCERRAR DUELO?',
      confirmEndMsg: 'Encerrar esta rodada mais cedo e revelar todas as respostas restantes?',
      confirmEndOk: 'ENCERRAR',
      confirmEndCancel: 'CONTINUAR JOGANDO',
      confirmExitTitle: 'SAIR PARA SOLO?',
      confirmExitMsg: 'Sair do Passar e Jogar? A partida atual e o placar da série serão apagados.',
      confirmExitOk: 'SAIR PARA SOLO',
      confirmExitCancel: 'FICAR NO DUELO',
      dailyPuzzle: 'Desafio Diário',
      puzzleHash: 'Desafio #',
      promptSuffix: 'DIGITE UM JOGADOR VÁLIDO:',
      promptMoreOrLess: 'MAIS OU MENOS?',
      turnAnnounce: 'Vez de {name}!',
      winsTitle: '{name} VENCEU!',
      drawTitle: 'EMPATE!',
      matchOverSub: 'Duelo Passar e Jogar Finalizado',
      livesLeftLabel: 'Vidas',
      tiebreakerLives: 'Desempate: Mais Vidas Restantes',
      tiebreakerHints: 'Desempate: Menos Dicas Usadas',
      seriesBadge: 'Série {p1}-{p2}',
      seriesBadgeDraws: 'Série {p1}-{p2} ({d}E)',
      seriesModal: 'Série (Rodada {r}): {p1Name} {p1} – {p2} {p2Name}',
      seriesModalDraws: 'Série (Rodada {r}): {p1Name} {p1} – {p2} {p2Name} · {d}E',
      switchPackLabel: 'Pack da Próxima Revanche',
      switchGameLabel: 'Jogar Outro Modo 2J',
      switchGameBtn: 'Jogar',
      dailyToPackToast: 'Desafio diário concluído — continuando com {pack}!',
      rematchBtn: 'Revanche (Próximo Desafio)',
      backToSoloBtn: 'Voltar ao Solo',
      shareResultBtn: 'Compartilhar Resultado',
      saveImageBtn: 'Salvar Imagem',
      savingImageBtn: 'Gerando...',
      loadingNext: 'Carregando próximo desafio...',
      packLoadErr: 'Não foi possível carregar o Pack de Liga. Usando o desafio atual.',
      noMorePuzzles: 'Não há mais desafios não jogados neste pack — recomeçando!',
      heartsAria: '{n} vidas restantes',
      hintAriaAvail: '{n} dica restante nesta rodada',
      hintAriaUsed: 'Dica usada nesta rodada',
      hintLimitReached: '{name} já usou sua dica nesta rodada.',
      winnerTag: 'VENCEDOR',
      drawTag: 'EMPATE',
      tabLocal: 'Local (1 Aparelho)',
      tabLive: 'Sala 1v1 Ao Vivo',
      modeTablistAria: 'Modo 2 Jogadores',
      liveBadge: 'AO VIVO',
      liveTitle: 'SALA 1V1 AO VIVO',
      liveSubtitle: 'Convide um amigo · Aparelhos separados · Sem cadastro',
      liveNote: 'Suas sequências diárias e o progresso solo permanecem intactos.',
      yourNameLabel: 'Seu Nome',
      createRoomBtn: 'CRIAR SALA',
      creatingRoomBtn: 'Criando sala...',
      joinRoomBtn: 'Entrar',
      joiningRoomBtn: 'Entrando...',
      roomCodeLabel: 'CÓDIGO DA SALA',
      joinCodeLabel: 'Entrar em Outro Código',
      joinCodeHeading: 'Entrar com Código',
      joinCodePlaceholder: 'ex. K7M-4PX',
      copyLinkBtn: 'Copiar Link',
      copiedBtn: 'Copiado!',
      liveStatusWaiting: 'Aguardando Jogador 2 entrar...',
      liveStatusActive: 'Sincronizando turnos · Sala Ativa',
      liveStatusSyncing: 'Enviando turno...',
      liveStatusReconnecting: 'Reconectando · Tentando novamente...',
      liveStatusEnded: 'Duelo encerrado · Pronto para revanche',
      liveYourTurn: 'SUA VEZ',
      liveWaitingFor: 'AGUARDANDO VEZ DE {name}...',
      liveWaitingOpponent: 'Aguardando oponente...',
      liveRoomJoined: 'Entrou na sala {code}!',
      liveOpponentJoined: '{name} entrou na sala — partida iniciada!',
      liveTurnConflict: 'Tabuleiro sincronizado com a última jogada.',
      liveRoomNotFound: 'Sala não encontrada ou expirada (expira após 2h inativa).',
      liveRoomFull: 'Esta sala já está cheia.',
      liveInvalidCode: 'Digite um código válido de 6 caracteres.',
      liveNetworkErr: 'Problema de conexão — tentando novamente.',
      liveWrongGame: 'A sala {code} é de {game}.',
      liveOpenGameBtn: 'Abrir {game}',
      liveModeLabel: 'Modo',
      liveLivesLabel: 'Vidas',
      liveShotClockLabel: 'Relógio',
      liveLeaveRoom: 'Sair da Sala',
      liveWrongGuessToast: '{name} errou ({guess})',
      liveCorrectGuessToast: '{name} acertou {guess}!',
      liveRematchSynced: 'Revanche iniciada — Rodada {r}!',
      liveWhatsappShare: 'Jogue 1v1 ao vivo comigo no Playmaker ({game})! Código: {code} — {url}',
    },
  };

  function getLang() {
    if (global.FootyI18n && typeof global.FootyI18n.getLang === 'function') {
      const l = global.FootyI18n.getLang();
      if (l === 'es' || l === 'pt') return l;
      return 'en';
    }
    if (global.FootyUI && typeof global.FootyUI.getLocale === 'function') {
      const l = global.FootyUI.getLocale();
      if (l === 'es' || l === 'pt') return l;
      return 'en';
    }
    if (typeof document !== 'undefined') {
      const docLang = String(document.documentElement?.lang || '').toLowerCase();
      if (docLang.startsWith('es')) return 'es';
      if (docLang.startsWith('pt')) return 'pt';
    }
    const p = (global.location && global.location.pathname) || '';
    const m = p.match(/^\/(es|pt)(?:\/|$)/i);
    return m ? m[1].toLowerCase() : 'en';
  }

  function t(key, vars) {
    const lang = getLang();
    let str = (STRINGS[lang] && STRINGS[lang][key]) ?? STRINGS.en[key] ?? key;
    if (vars) {
      Object.keys(vars).forEach((k) => {
        str = str.replace(new RegExp(`\\{${k}\\}`, 'g'), String(vars[k]));
      });
    }
    return str;
  }

  /**
   * Sanitize player name using the exact 16-character rule from src/footy-ui/js/challenge.js.
   */
  function sanitizePlayerName(raw, fallback) {
    if (raw == null) return fallback || '';
    const cleaned = String(raw)
      .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
      .replace(/<[^>]*>/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/[<>"'`\u0000-\u001F\u007F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_NAME_LEN)
      .trim();
    return cleaned || fallback || '';
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  }

  function te(key, vars) {
    return escapeHtml(t(key, vars));
  }

  function resolveGamesBase() {
    try {
      const assetPrefix =
        typeof document !== 'undefined' &&
        document.body &&
        typeof document.body.getAttribute === 'function'
          ? document.body.getAttribute('data-asset-prefix') || ''
          : '';
      if (assetPrefix) {
        return `${assetPrefix.endsWith('/') ? assetPrefix : `${assetPrefix}/`}games/`;
      }
    } catch (_) {}
    const path = (global.location && global.location.pathname) || '';
    if (/\/[a-z]{2}\/ligas\//i.test(path)) return '../../../../games/';
    if (path.includes('/leagues/')) return '../../../games/';
    if (/\/[a-z]{2}\/games\//i.test(path)) return '../../games/';
    return '../games/';
  }

  function resolveGamePageUrl(gameId, packSlug) {
    const game = SUPPORTED_GAMES.find((g) => g.id === gameId);
    if (!game) return '';
    const gamesBase = resolveGamesBase();
    const rootBase = gamesBase.replace(/games\/$/, '');
    const file = `${game.id}.html`;
    const lang = getLang();
    const pageBase = lang === 'en' ? `${gamesBase}${file}` : `${rootBase}${lang}/games/${file}`;
    const params = ['mode=pass-and-play'];
    const safePackSlug = sanitizePackForGame(packSlug, gameId);
    if (safePackSlug) params.push(`league=${encodeURIComponent(safePackSlug)}`);
    return `${pageBase}?${params.join('&')}`;
  }

  function readSessionPrefs() {
    try {
      if (!global.sessionStorage || typeof global.sessionStorage.getItem !== 'function') {
        return null;
      }
      const raw = global.sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function saveSessionPrefs(prefs) {
    try {
      if (!global.sessionStorage || typeof global.sessionStorage.setItem !== 'function') return;
      const existing = readSessionPrefs() || {};
      const next = {
        p1Name: sanitizePlayerName(prefs?.p1Name ?? existing.p1Name, ''),
        p2Name: sanitizePlayerName(prefs?.p2Name ?? existing.p2Name, ''),
        livesPerPlayer: DEFAULT_LIVES_OPTIONS.includes(Number(prefs?.livesPerPlayer))
          ? Number(prefs.livesPerPlayer)
          : DEFAULT_LIVES_OPTIONS.includes(Number(existing.livesPerPlayer))
            ? Number(existing.livesPerPlayer)
            : 5,
        shotClockSeconds: SHOT_CLOCK_OPTIONS.includes(Number(prefs?.shotClockSeconds))
          ? Number(prefs.shotClockSeconds)
          : SHOT_CLOCK_OPTIONS.includes(Number(existing.shotClockSeconds))
            ? Number(existing.shotClockSeconds)
            : 0,
        packSlug:
          typeof prefs?.packSlug === 'string'
            ? prefs.packSlug
            : typeof existing.packSlug === 'string'
              ? existing.packSlug
              : '',
      };
      global.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(next));
    } catch (_) {}
  }

  function unwrapPuzzlePayload(payload) {
    return payload && payload.data !== undefined ? payload.data : payload;
  }

  function resolvePuzzleId(payload, fallback) {
    if (!payload || typeof payload !== 'object') return fallback;
    return payload.puzzle_id ?? payload.puzzleId ?? payload.id ?? fallback;
  }

  function getActiveLeagueSession(gameId) {
    const lm = global.FootyLeagueMode?.active;
    if (!lm || !lm.slug) return null;
    if (gameId && lm.gameId && lm.gameId !== gameId) return null;
    return lm;
  }

  function formatPackName(slug, fallbackName) {
    const packObj = LEAGUE_PACKS.find((p) => p.slug === slug);
    if (packObj) return packObj[getLang()] || packObj.en;
    return fallbackName || slug;
  }

  function resolveAssetVersionQuery() {
    if (typeof document === 'undefined') return '';
    const link = document.querySelector?.('link[href*="footy-ui.min.css"]');
    const href = link?.getAttribute?.('href') || '';
    const m = href.match(/[?&]v=([^&]+)/);
    return m ? `?v=${encodeURIComponent(m[1])}` : '';
  }

  function track(eventName, params) {
    if (global.FootyUI && typeof global.FootyUI.trackEvent === 'function') {
      global.FootyUI.trackEvent(eventName, params || {});
    }
  }

  function injectStyles() {
    if (typeof document === 'undefined' || document.getElementById('fa-pnp-styles')) return;
    const style = document.createElement('style');
    style.id = 'fa-pnp-styles';
    style.textContent = `
      :root {
        --fa-pnp-surface: var(--fa-surface-bg, #ffffff);
        --fa-pnp-tile-bg: var(--fa-surface-bg, #ffffff);
        --fa-pnp-tile-waiting-bg: var(--fa-surface-bg, #ffffff);
        --fa-pnp-dialog-bg: var(--fa-surface-bg, #ffffff);
        --fa-pnp-control-bg: rgb(var(--fa-surface-low-rgb, 241, 244, 248));
        --fa-pnp-control-hover-bg: rgb(var(--fa-surface-container-rgb, 234, 238, 244));
        --fa-pnp-border: var(--fa-border-default, rgba(15, 23, 42, 0.16));
        --fa-pnp-border-subtle: var(--fa-border-subtle, rgba(15, 23, 42, 0.1));
        --fa-pnp-border-strong: var(--fa-border-strong, rgba(15, 23, 42, 0.3));
        --fa-pnp-dialog-border: rgba(var(--fa-accent-purple-rgb, 126, 34, 206), 0.28);
        --fa-pnp-backdrop: rgba(15, 23, 42, 0.56);
        --fa-pnp-dialog-shadow: 0 20px 44px -12px rgba(15, 23, 42, 0.25);

        --fa-pnp-text-strong: var(--fa-text-strong, #0f172a);
        --fa-pnp-text-primary: var(--fa-text-primary, #111827);
        --fa-pnp-text-secondary: var(--fa-text-secondary, #334155);
        --fa-pnp-text-muted: var(--fa-text-muted, #475569);
        --fa-pnp-waiting-name: var(--fa-text-secondary, #334155);

        --fa-pnp-pack-bg: var(--fa-surface-bg, #ffffff);
        --fa-pnp-pack-border: var(--fa-border-default, rgba(15, 23, 42, 0.16));
        --fa-pnp-pack-text: var(--fa-text-strong, #0f172a);
        --fa-pnp-live-dot: var(--fa-accent-purple, #7e22ce);
        --fa-pnp-live-dot-glow: none;

        --fa-pnp-link-text: var(--fa-text-strong, #0f172a);
        --fa-pnp-link-hover-text: var(--fa-accent-purple, #7e22ce);
        --fa-pnp-link-hover-bg: rgba(15, 23, 42, 0.06);

        --fa-pnp-p1-accent: var(--fa-accent-purple, #7e22ce);
        --fa-pnp-p1-tint: #f5f3ff;
        --fa-pnp-p1-border: rgba(var(--fa-accent-purple-rgb, 126, 34, 206), 0.45);
        --fa-pnp-p1-border-strong: var(--fa-accent-purple, #7e22ce);
        --fa-pnp-p1-glow: 0 4px 14px rgba(126, 34, 206, 0.12);
        --fa-pnp-p1-pill-bg: #f3e8ff;
        --fa-pnp-p1-pill-text: #581c87;

        --fa-pnp-p2-accent: var(--fa-accent-emerald, #04684b);
        --fa-pnp-p2-tint: #ecfdf5;
        --fa-pnp-p2-border: rgba(var(--fa-accent-emerald-rgb, 4, 104, 75), 0.45);
        --fa-pnp-p2-border-strong: var(--fa-accent-emerald, #04684b);
        --fa-pnp-p2-glow: 0 4px 14px rgba(4, 104, 75, 0.12);
        --fa-pnp-p2-pill-bg: #ecfdf5;
        --fa-pnp-p2-pill-text: #065f46;

        --fa-pnp-draw-accent: var(--fa-partial-text, #92400e);

        --fa-pnp-pill-bg: #f1f5f9;
        --fa-pnp-pill-border: #cbd5e1;
        --fa-pnp-pill-text: #334155;

        --fa-pnp-out-pill-bg: var(--fa-badge-missed-bg, #fef2f2);
        --fa-pnp-out-pill-border: var(--fa-badge-missed-border, rgba(185, 28, 28, 0.38));
        --fa-pnp-out-pill-text: var(--fa-badge-missed-text, #991b1b);

        --fa-pnp-heart: #be123c;
        --fa-pnp-heart-lost-opacity: 0.25;

        --fa-pnp-hint-bg: #fef3c7;
        --fa-pnp-hint-border: #f59e0b;
        --fa-pnp-hint-text: #78350f;
        --fa-pnp-hint-used-bg: #f1f5f9;
        --fa-pnp-hint-used-border: #cbd5e1;
        --fa-pnp-hint-used-text: #475569;

        --fa-pnp-input-bg: var(--fa-surface-input-bg, #ffffff);
        --fa-pnp-input-border: var(--fa-border-strong, rgba(15, 23, 42, 0.3));
        --fa-pnp-input-focus-border: var(--fa-accent-purple, #7e22ce);
        --fa-pnp-input-focus-ring: rgba(var(--fa-accent-purple-rgb, 126, 34, 206), 0.2);

        --fa-pnp-life-opt-text: #1e293b;
        --fa-pnp-life-selected-bg: #f3e8ff;
        --fa-pnp-life-selected-border: var(--fa-accent-purple, #7e22ce);
        --fa-pnp-life-selected-text: #581c87;

        --fa-pnp-btn-primary-bg: var(--fa-accent-purple, #7e22ce);
        --fa-pnp-btn-primary-text: #ffffff;
        --fa-pnp-btn-secondary-bg: rgb(var(--fa-surface-low-rgb, 241, 244, 248));
        --fa-pnp-btn-secondary-hover-bg: rgb(var(--fa-surface-container-rgb, 234, 238, 244));
        --fa-pnp-btn-secondary-border: var(--fa-border-strong, rgba(15, 23, 42, 0.3));
        --fa-pnp-btn-secondary-text: var(--fa-text-strong, #0f172a);
        --fa-pnp-btn-share-bg: var(--fa-accent-emerald, #04684b);
        --fa-pnp-btn-share-text: #ffffff;

        --fa-pnp-btn-wa-bg: #ecfdf5;
        --fa-pnp-btn-wa-hover-bg: #d1fae5;
        --fa-pnp-btn-wa-border: rgba(21, 128, 61, 0.45);
        --fa-pnp-btn-wa-text: #166534;

        --fa-pnp-btn-img-bg: #f5f3ff;
        --fa-pnp-btn-img-hover-bg: #ede9fe;
        --fa-pnp-btn-img-border: rgba(126, 34, 206, 0.45);
        --fa-pnp-btn-img-text: #6b21a8;

        --fa-pnp-focus-ring: var(--fa-text-strong, #0f172a);
      }

      html[data-theme="dark"] {
        --fa-pnp-surface: var(--fa-surface-bg, #131313);
        --fa-pnp-tile-bg: rgba(var(--fa-surface-low-rgb, 28, 27, 27), 0.94);
        --fa-pnp-tile-waiting-bg: rgba(var(--fa-surface-rgb, 19, 19, 19), 0.9);
        --fa-pnp-dialog-bg: rgb(var(--fa-surface-low-rgb, 28, 27, 27));
        --fa-pnp-control-bg: rgb(var(--fa-surface-container-rgb, 32, 31, 31));
        --fa-pnp-control-hover-bg: var(--fa-surface-subtle-hover-bg, rgba(255, 255, 255, 0.1));
        --fa-pnp-border: var(--fa-border-default, rgba(255, 255, 255, 0.14));
        --fa-pnp-border-subtle: var(--fa-border-subtle, rgba(255, 255, 255, 0.08));
        --fa-pnp-border-strong: var(--fa-border-strong, rgba(255, 255, 255, 0.25));
        --fa-pnp-dialog-border: rgba(var(--fa-accent-purple-rgb, 192, 132, 252), 0.38);
        --fa-pnp-backdrop: rgba(8, 8, 12, 0.78);
        --fa-pnp-dialog-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);

        --fa-pnp-text-strong: var(--fa-text-strong, #ffffff);
        --fa-pnp-text-primary: var(--fa-text-primary, #e5e2e1);
        --fa-pnp-text-secondary: var(--fa-text-secondary, #d1d5db);
        --fa-pnp-text-muted: var(--fa-text-muted, #a3a3a3);
        --fa-pnp-waiting-name: var(--fa-text-secondary, #d1d5db);

        --fa-pnp-pack-bg: var(--fa-surface-subtle-bg, rgba(255, 255, 255, 0.04));
        --fa-pnp-pack-border: var(--fa-border-default, rgba(255, 255, 255, 0.14));
        --fa-pnp-pack-text: var(--fa-text-secondary, #d1d5db);
        --fa-pnp-live-dot: var(--fa-accent-purple, #c084fc);
        --fa-pnp-live-dot-glow: 0 0 8px rgba(var(--fa-accent-purple-rgb, 192, 132, 252), 0.75);

        --fa-pnp-link-text: var(--fa-text-secondary, #d1d5db);
        --fa-pnp-link-hover-text: var(--fa-text-strong, #ffffff);
        --fa-pnp-link-hover-bg: var(--fa-surface-subtle-hover-bg, rgba(255, 255, 255, 0.1));

        --fa-pnp-p1-accent: var(--fa-accent-purple, #c084fc);
        --fa-pnp-p1-tint: rgba(var(--fa-accent-purple-rgb, 192, 132, 252), 0.18);
        --fa-pnp-p1-border: rgba(var(--fa-accent-purple-rgb, 192, 132, 252), 0.55);
        --fa-pnp-p1-border-strong: var(--fa-accent-purple, #c084fc);
        --fa-pnp-p1-glow: 0 0 18px rgba(var(--fa-accent-purple-rgb, 192, 132, 252), 0.25);
        --fa-pnp-p1-pill-bg: rgba(var(--fa-accent-purple-rgb, 192, 132, 252), 0.22);
        --fa-pnp-p1-pill-text: #ecd3ff;

        --fa-pnp-p2-accent: var(--fa-positive-text, #6ee7b7);
        --fa-pnp-p2-tint: rgba(var(--fa-accent-emerald-rgb, 16, 185, 129), 0.16);
        --fa-pnp-p2-border: rgba(var(--fa-positive-border-rgb, 52, 211, 153), 0.52);
        --fa-pnp-p2-border-strong: var(--fa-positive-text, #6ee7b7);
        --fa-pnp-p2-glow: 0 0 18px rgba(var(--fa-accent-emerald-rgb, 16, 185, 129), 0.22);
        --fa-pnp-p2-pill-bg: rgba(var(--fa-accent-emerald-rgb, 16, 185, 129), 0.18);
        --fa-pnp-p2-pill-text: #86f7c8;

        --fa-pnp-draw-accent: var(--fa-partial-text, #fbbf24);

        --fa-pnp-pill-bg: rgba(255, 255, 255, 0.08);
        --fa-pnp-pill-border: var(--fa-border-default, rgba(255, 255, 255, 0.14));
        --fa-pnp-pill-text: var(--fa-text-secondary, #d1d5db);

        --fa-pnp-out-pill-bg: var(--fa-badge-missed-bg, rgba(239, 68, 68, 0.16));
        --fa-pnp-out-pill-border: var(--fa-badge-missed-border, rgba(248, 113, 113, 0.48));
        --fa-pnp-out-pill-text: var(--fa-badge-missed-text, #fca5a5);

        --fa-pnp-heart: #ff5451;
        --fa-pnp-heart-lost-opacity: 0.22;

        --fa-pnp-hint-bg: rgba(var(--fa-partial-rgb, 245, 158, 11), 0.16);
        --fa-pnp-hint-border: rgba(var(--fa-partial-rgb, 245, 158, 11), 0.42);
        --fa-pnp-hint-text: var(--fa-partial-text, #fbbf24);
        --fa-pnp-hint-used-bg: rgba(255, 255, 255, 0.06);
        --fa-pnp-hint-used-border: var(--fa-border-default, rgba(255, 255, 255, 0.14));
        --fa-pnp-hint-used-text: var(--fa-text-muted, #a3a3a3);

        --fa-pnp-input-bg: var(--fa-surface-input-bg, #0e0e0e);
        --fa-pnp-input-border: var(--fa-border-default, rgba(255, 255, 255, 0.14));
        --fa-pnp-input-focus-border: var(--fa-accent-purple, #c084fc);
        --fa-pnp-input-focus-ring: rgba(var(--fa-accent-purple-rgb, 192, 132, 252), 0.28);

        --fa-pnp-life-opt-text: var(--fa-pnp-text-secondary);
        --fa-pnp-life-selected-bg: rgba(var(--fa-accent-purple-rgb, 192, 132, 252), 0.24);
        --fa-pnp-life-selected-border: var(--fa-accent-purple, #c084fc);
        --fa-pnp-life-selected-text: var(--fa-text-strong, #ffffff);

        --fa-pnp-btn-primary-bg: #b76dff;
        --fa-pnp-btn-primary-text: #140524;
        --fa-pnp-btn-secondary-bg: rgba(255, 255, 255, 0.06);
        --fa-pnp-btn-secondary-hover-bg: rgba(255, 255, 255, 0.12);
        --fa-pnp-btn-secondary-border: var(--fa-border-default, rgba(255, 255, 255, 0.14));
        --fa-pnp-btn-secondary-text: var(--fa-text-primary, #e5e2e1);
        --fa-pnp-btn-share-bg: #4edea3;
        --fa-pnp-btn-share-text: #062116;

        --fa-pnp-btn-wa-bg: rgba(var(--fa-whatsapp-rgb, 28, 232, 118), 0.14);
        --fa-pnp-btn-wa-hover-bg: rgba(var(--fa-whatsapp-rgb, 28, 232, 118), 0.24);
        --fa-pnp-btn-wa-border: rgba(var(--fa-whatsapp-rgb, 28, 232, 118), 0.45);
        --fa-pnp-btn-wa-text: #86efac;

        --fa-pnp-btn-img-bg: rgba(var(--fa-accent-purple-rgb, 192, 132, 252), 0.16);
        --fa-pnp-btn-img-hover-bg: rgba(var(--fa-accent-purple-rgb, 192, 132, 252), 0.26);
        --fa-pnp-btn-img-border: rgba(var(--fa-accent-purple-rgb, 192, 132, 252), 0.48);
        --fa-pnp-btn-img-text: #ecd3ff;

        --fa-pnp-focus-ring: var(--fa-text-strong, #ffffff);
      }

      html[data-contrast="high"] {
        --fa-pnp-surface: #ffffff;
        --fa-pnp-tile-bg: #ffffff;
        --fa-pnp-tile-waiting-bg: #ffffff;
        --fa-pnp-dialog-bg: #ffffff;
        --fa-pnp-control-bg: #f1f5f9;
        --fa-pnp-control-hover-bg: #e2e8f0;
        --fa-pnp-border: rgba(15, 23, 42, 0.45);
        --fa-pnp-border-subtle: rgba(15, 23, 42, 0.28);
        --fa-pnp-border-strong: rgba(15, 23, 42, 0.65);
        --fa-pnp-dialog-border: var(--fa-accent-purple, #6b21a8);

        --fa-pnp-text-strong: #0f172a;
        --fa-pnp-text-primary: #0f172a;
        --fa-pnp-text-secondary: #1e293b;
        --fa-pnp-text-muted: #334155;
        --fa-pnp-waiting-name: #1e293b;

        --fa-pnp-pack-bg: #ffffff;
        --fa-pnp-pack-border: rgba(15, 23, 42, 0.5);
        --fa-pnp-pack-text: #0f172a;
        --fa-pnp-live-dot: var(--fa-accent-purple, #6b21a8);
        --fa-pnp-live-dot-glow: none;

        --fa-pnp-link-text: #0f172a;
        --fa-pnp-link-hover-text: var(--fa-accent-purple, #6b21a8);
        --fa-pnp-link-hover-bg: rgba(15, 23, 42, 0.1);

        --fa-pnp-p1-accent: var(--fa-accent-purple, #6b21a8);
        --fa-pnp-p1-tint: #f3e8ff;
        --fa-pnp-p1-border: var(--fa-accent-purple, #6b21a8);
        --fa-pnp-p1-border-strong: var(--fa-accent-purple, #6b21a8);
        --fa-pnp-p1-glow: none;
        --fa-pnp-p1-pill-bg: #f3e8ff;
        --fa-pnp-p1-pill-text: #4c1d95;

        --fa-pnp-p2-accent: var(--fa-accent-emerald, #065f46);
        --fa-pnp-p2-tint: #ecfdf5;
        --fa-pnp-p2-border: var(--fa-accent-emerald, #065f46);
        --fa-pnp-p2-border-strong: var(--fa-accent-emerald, #065f46);
        --fa-pnp-p2-glow: none;
        --fa-pnp-p2-pill-bg: #ecfdf5;
        --fa-pnp-p2-pill-text: #064e3b;

        --fa-pnp-draw-accent: var(--fa-accent-amber, #78350f);

        --fa-pnp-pill-bg: #f1f5f9;
        --fa-pnp-pill-border: #475569;
        --fa-pnp-pill-text: #0f172a;

        --fa-pnp-out-pill-bg: var(--fa-rarity-missed-bg, #e0f2fe);
        --fa-pnp-out-pill-border: var(--fa-rarity-missed-border, #075985);
        --fa-pnp-out-pill-text: var(--fa-rarity-missed-text, #0c4a6e);

        --fa-pnp-heart: var(--fa-accent-rose, #9f1239);

        --fa-pnp-hint-bg: #fef3c7;
        --fa-pnp-hint-border: var(--fa-accent-amber, #78350f);
        --fa-pnp-hint-text: var(--fa-accent-amber, #78350f);
        --fa-pnp-hint-used-bg: #f1f5f9;
        --fa-pnp-hint-used-border: #475569;
        --fa-pnp-hint-used-text: #1e293b;

        --fa-pnp-input-bg: #ffffff;
        --fa-pnp-input-border: #334155;
        --fa-pnp-input-focus-border: var(--fa-accent-purple, #6b21a8);
        --fa-pnp-input-focus-ring: rgba(var(--fa-accent-purple-rgb, 107, 33, 168), 0.25);

        --fa-pnp-life-selected-bg: #f3e8ff;
        --fa-pnp-life-selected-border: var(--fa-accent-purple, #6b21a8);
        --fa-pnp-life-selected-text: #4c1d95;

        --fa-pnp-btn-primary-bg: var(--fa-accent-purple, #6b21a8);
        --fa-pnp-btn-primary-text: #ffffff;
        --fa-pnp-btn-secondary-bg: #f1f5f9;
        --fa-pnp-btn-secondary-hover-bg: #e2e8f0;
        --fa-pnp-btn-secondary-border: #334155;
        --fa-pnp-btn-secondary-text: #0f172a;
        --fa-pnp-btn-share-bg: var(--fa-accent-emerald, #065f46);
        --fa-pnp-btn-share-text: #ffffff;

        --fa-pnp-btn-wa-bg: #ecfdf5;
        --fa-pnp-btn-wa-hover-bg: #d1fae5;
        --fa-pnp-btn-wa-border: #065f46;
        --fa-pnp-btn-wa-text: #064e3b;

        --fa-pnp-btn-img-bg: #f3e8ff;
        --fa-pnp-btn-img-hover-bg: #e9d5ff;
        --fa-pnp-btn-img-border: #6b21a8;
        --fa-pnp-btn-img-text: #4c1d95;

        --fa-pnp-focus-ring: #0f172a;
      }

      html[data-theme="dark"][data-contrast="high"] {
        --fa-pnp-tile-bg: #131313;
        --fa-pnp-tile-waiting-bg: #131313;
        --fa-pnp-dialog-bg: #131313;
        --fa-pnp-control-bg: #1c1b1b;
        --fa-pnp-border: rgba(255, 255, 255, 0.38);
        --fa-pnp-border-strong: rgba(255, 255, 255, 0.55);
        --fa-pnp-dialog-border: var(--fa-correct-hex, #f5793a);

        --fa-pnp-text-strong: #ffffff;
        --fa-pnp-text-primary: #ffffff;
        --fa-pnp-text-secondary: #e5e7eb;
        --fa-pnp-text-muted: #d1d5db;
        --fa-pnp-waiting-name: #e5e7eb;

        --fa-pnp-pack-bg: #1c1b1b;
        --fa-pnp-pack-border: rgba(255, 255, 255, 0.42);
        --fa-pnp-pack-text: #ffffff;
        --fa-pnp-live-dot: var(--fa-correct-hex, #f5793a);
        --fa-pnp-live-dot-glow: none;

        --fa-pnp-link-text: #ffffff;
        --fa-pnp-link-hover-text: var(--fa-positive-text, #ffcfb3);
        --fa-pnp-link-hover-bg: rgba(255, 255, 255, 0.14);

        --fa-pnp-p1-accent: var(--fa-positive-text, #ffcfb3);
        --fa-pnp-p1-tint: #24160e;
        --fa-pnp-p1-border: var(--fa-correct-hex, #f5793a);
        --fa-pnp-p1-border-strong: var(--fa-correct-hex, #f5793a);
        --fa-pnp-p1-glow: none;
        --fa-pnp-p1-pill-bg: #24160e;
        --fa-pnp-p1-pill-text: var(--fa-positive-text, #ffcfb3);

        --fa-pnp-p2-accent: var(--fa-negative-text, #bae6fd);
        --fa-pnp-p2-tint: #0c1b29;
        --fa-pnp-p2-border: var(--fa-error-hex, #38bdf8);
        --fa-pnp-p2-border-strong: var(--fa-error-hex, #38bdf8);
        --fa-pnp-p2-glow: none;
        --fa-pnp-p2-pill-bg: #0c1b29;
        --fa-pnp-p2-pill-text: var(--fa-negative-text, #bae6fd);

        --fa-pnp-draw-accent: var(--fa-partial-text, #85c0f9);

        --fa-pnp-pill-bg: #1c1b1b;
        --fa-pnp-pill-border: rgba(255, 255, 255, 0.42);
        --fa-pnp-pill-text: #ffffff;

        --fa-pnp-out-pill-bg: var(--fa-rarity-missed-bg, #0c1b29);
        --fa-pnp-out-pill-border: var(--fa-rarity-missed-border, rgba(56, 189, 248, 0.65));
        --fa-pnp-out-pill-text: var(--fa-rarity-missed-text, #bae6fd);

        --fa-pnp-heart: var(--fa-correct-hex, #f5793a);

        --fa-pnp-hint-bg: #18110c;
        --fa-pnp-hint-border: var(--fa-correct-hex, #f5793a);
        --fa-pnp-hint-text: var(--fa-positive-text, #ffcfb3);
        --fa-pnp-hint-used-bg: #1c1b1b;
        --fa-pnp-hint-used-border: rgba(255, 255, 255, 0.35);
        --fa-pnp-hint-used-text: #d1d5db;

        --fa-pnp-input-bg: #0b0d0e;
        --fa-pnp-input-border: rgba(255, 255, 255, 0.45);
        --fa-pnp-input-focus-border: var(--fa-correct-hex, #f5793a);
        --fa-pnp-input-focus-ring: rgba(var(--fa-correct-rgb, 245, 121, 58), 0.35);

        --fa-pnp-life-selected-bg: #24160e;
        --fa-pnp-life-selected-border: var(--fa-correct-hex, #f5793a);
        --fa-pnp-life-selected-text: #ffffff;

        --fa-pnp-btn-primary-bg: var(--fa-cta-start, #f5793a);
        --fa-pnp-btn-primary-text: var(--fa-cta-text, #0b0d0e);
        --fa-pnp-btn-secondary-bg: #1c1b1b;
        --fa-pnp-btn-secondary-hover-bg: #2a2a2a;
        --fa-pnp-btn-secondary-border: rgba(255, 255, 255, 0.48);
        --fa-pnp-btn-secondary-text: #ffffff;
        --fa-pnp-btn-share-bg: var(--fa-whatsapp-bg, #85c0f9);
        --fa-pnp-btn-share-text: var(--fa-whatsapp-text, #0b0d0e);

        --fa-pnp-btn-wa-bg: #0c1b29;
        --fa-pnp-btn-wa-hover-bg: #12293d;
        --fa-pnp-btn-wa-border: var(--fa-error-hex, #38bdf8);
        --fa-pnp-btn-wa-text: var(--fa-negative-text, #bae6fd);

        --fa-pnp-btn-img-bg: #24160e;
        --fa-pnp-btn-img-hover-bg: #362014;
        --fa-pnp-btn-img-border: var(--fa-correct-hex, #f5793a);
        --fa-pnp-btn-img-text: var(--fa-positive-text, #ffcfb3);

        --fa-pnp-focus-ring: #ffffff;
      }

      .fa-pnp-hud {
        margin: 0 auto 1rem;
        max-width: 42rem;
        width: 100%;
        display: flex;
        flex-direction: column;
        gap: 0.6rem;
        scroll-margin-top: 4.25rem;
      }
      .fa-pnp-sticky-strip {
        display: none;
        position: fixed;
        top: 3.5rem;
        left: 0;
        right: 0;
        z-index: 45;
        width: 100%;
        max-width: 100vw;
        min-height: 44px;
        height: auto;
        box-sizing: border-box;
        margin: 0;
        padding: 0.35rem 0.75rem;
        border: 0;
        border-bottom: 2px solid var(--fa-pnp-p1-border-strong);
        background: var(--fa-pnp-tile-bg);
        color: var(--fa-pnp-text-strong);
        box-shadow: 0 2px 8px rgba(15, 23, 42, 0.1);
        align-items: center;
        justify-content: space-between;
        gap: 0.4rem;
        overflow: hidden;
        cursor: pointer;
        text-align: left;
        font-family: inherit;
        transition: background-color 0.15s ease, border-color 0.15s ease;
      }
      .fa-pnp-sticky-strip.is-active-p2 {
        border-bottom-color: var(--fa-pnp-p2-border-strong);
      }
      .fa-pnp-sticky-strip:focus-visible {
        outline: 2px solid var(--fa-pnp-focus-ring);
        outline-offset: -2px;
      }
      .fa-pnp-sticky-left {
        display: flex;
        align-items: center;
        gap: 0.35rem;
        min-width: 0;
        flex: 1 1 auto;
        overflow: hidden;
      }
      .fa-pnp-sticky-dot {
        width: 0.5rem;
        height: 0.5rem;
        border-radius: 9999px;
        flex-shrink: 0;
        background: var(--fa-pnp-p1-accent);
      }
      .fa-pnp-sticky-strip.is-active-p2 .fa-pnp-sticky-dot {
        background: var(--fa-pnp-p2-accent);
      }
      .fa-pnp-sticky-name {
        font-family: var(--fa-font-display, 'Space Grotesk', sans-serif);
        font-size: 0.78rem;
        font-weight: 800;
        line-height: 1.1;
        text-transform: uppercase;
        letter-spacing: 0.02em;
        color: var(--fa-pnp-text-strong);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        min-width: 0;
      }
      .fa-pnp-sticky-right {
        display: flex;
        align-items: center;
        gap: 0.4rem;
        flex-shrink: 0;
      }
      .fa-pnp-sticky-score {
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.78rem;
        font-weight: 800;
        font-variant-numeric: tabular-nums;
        color: var(--fa-pnp-text-strong);
        white-space: nowrap;
      }
      .fa-pnp-sticky-lives {
        display: inline-flex;
        align-items: center;
        gap: 0.14rem;
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.72rem;
        font-weight: 800;
        font-variant-numeric: tabular-nums;
        color: var(--fa-pnp-text-primary);
        white-space: nowrap;
      }
      .fa-pnp-sticky-lives .fa-pnp-heart {
        color: var(--fa-pnp-heart);
      }
      .fa-pnp-sticky-strip .fa-pnp-timer-pill {
        padding: 0.08rem 0.4rem;
        font-size: 0.66rem;
        line-height: 1.25;
      }
      .fa-pnp-sticky-chevron {
        font-size: 0.65rem;
        line-height: 1;
        color: var(--fa-pnp-text-muted);
        flex-shrink: 0;
      }
      html[data-theme="dark"] .fa-pnp-sticky-strip {
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.42);
      }
      html[data-contrast="high"] .fa-pnp-sticky-strip,
      html[data-theme="dark"][data-contrast="high"] .fa-pnp-sticky-strip {
        box-shadow: none;
        border-bottom-width: 2px;
      }
      @media (max-width: 639px) {
        .fa-pnp-sticky-strip.is-visible {
          display: flex;
        }
      }
      @media (max-width: 360px) {
        .fa-pnp-sticky-strip {
          min-height: 44px;
          height: auto;
          padding: 0.3rem 0.5rem;
          gap: 0.3rem;
        }
        .fa-pnp-sticky-name {
          font-size: 0.72rem;
        }
        .fa-pnp-sticky-right {
          gap: 0.28rem;
        }
        .fa-pnp-sticky-score,
        .fa-pnp-sticky-lives {
          font-size: 0.7rem;
        }
        .fa-pnp-sticky-strip .fa-pnp-timer-pill {
          padding: 0.06rem 0.34rem;
          font-size: 0.62rem;
        }
      }
      @media (min-width: 640px) {
        .fa-pnp-sticky-strip {
          display: none !important;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .fa-pnp-sticky-strip {
          transition: none;
        }
      }
      .fa-pnp-meta-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.4rem;
        flex-wrap: wrap;
      }
      .fa-pnp-pack-pill {
        display: inline-flex;
        align-items: center;
        gap: 0.4rem;
        min-width: 0;
        max-width: 100%;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        padding: 0.35rem 0.75rem;
        border-radius: 9999px;
        background: var(--fa-pnp-pack-bg);
        border: 1px solid var(--fa-pnp-pack-border);
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.72rem;
        font-weight: 700;
        color: var(--fa-pnp-pack-text);
      }
      #fa-pnp-pack-label {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .fa-pnp-meta-left {
        display: inline-flex;
        align-items: center;
        gap: 0.45rem;
        flex-wrap: wrap;
        min-width: 0;
      }
      .fa-pnp-series-pill {
        display: inline-flex;
        align-items: center;
        gap: 0.3rem;
        padding: 0.28rem 0.65rem;
        border-radius: 9999px;
        background: var(--fa-pnp-p2-pill-bg);
        border: 1px solid var(--fa-pnp-p2-border);
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.7rem;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        color: var(--fa-pnp-p2-pill-text);
      }
      .fa-pnp-timer-pill {
        display: inline-flex;
        align-items: center;
        gap: 0.2rem;
        padding: 0.12rem 0.45rem;
        border-radius: 9999px;
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.68rem;
        font-weight: 800;
        font-variant-numeric: tabular-nums;
        background: #e0f2fe;
        border: 1px solid #0284c7;
        color: #0c4a6e;
        white-space: nowrap;
      }
      .fa-pnp-timer-pill.is-urgent {
        background: rgba(220, 38, 38, 0.14);
        border-color: #dc2626;
        color: #991b1b;
        animation: fa-pnp-timer-pulse 0.85s ease-in-out infinite;
      }
      .fa-pnp-timer-pill.is-paused {
        background: rgba(100, 116, 139, 0.14);
        border-color: rgba(71, 85, 105, 0.5);
        color: #334155;
        animation: none;
      }
      @keyframes fa-pnp-timer-pulse {
        0%, 100% { transform: scale(1); box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.45); }
        50% { transform: scale(1.04); box-shadow: 0 0 0 4px rgba(239, 68, 68, 0); }
      }
      @media (prefers-reduced-motion: reduce) {
        .fa-pnp-timer-pill.is-urgent {
          animation: none;
          border-width: 2px;
          background: rgba(220, 38, 38, 0.2);
          color: #7f1d1d;
        }
        .fa-pnp-timer-pill.is-paused {
          animation: none;
          border-style: dashed;
          background: rgba(100, 116, 139, 0.2);
          color: #1e293b;
        }
      }
      .fa-pnp-sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        border: 0;
      }
      .fa-pnp-live-dot {
        width: 0.48rem;
        height: 0.48rem;
        border-radius: 9999px;
        background: var(--fa-pnp-live-dot);
        box-shadow: var(--fa-pnp-live-dot-glow);
        flex-shrink: 0;
      }
      .fa-pnp-meta-actions {
        display: flex;
        align-items: center;
        gap: 0.35rem;
      }
      .fa-pnp-link-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-height: 44px;
        min-width: 44px;
        padding: 0.45rem 0.55rem;
        border-radius: 0.5rem;
        background: transparent;
        border: 1px solid transparent;
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.75rem;
        font-weight: 700;
        color: var(--fa-pnp-link-text);
        text-decoration: underline;
        text-underline-offset: 4px;
        cursor: pointer;
        transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;
      }
      .fa-pnp-link-btn:hover {
        color: var(--fa-pnp-link-hover-text);
        background: var(--fa-pnp-link-hover-bg);
      }
      .fa-pnp-link-btn:focus-visible {
        outline: 2px solid var(--fa-pnp-focus-ring);
        outline-offset: 2px;
        box-shadow: 0 0 0 2px var(--fa-focus-ring-inner, #0b0d0e);
      }
      .fa-pnp-link-btn.is-view-results {
        background: var(--fa-pnp-btn-img-bg);
        border-color: var(--fa-pnp-btn-img-border);
        color: var(--fa-pnp-btn-img-text);
        text-decoration: none;
        white-space: nowrap;
      }
      .fa-pnp-link-btn.is-view-results:hover {
        background: var(--fa-pnp-btn-img-hover-bg);
        border-color: var(--fa-pnp-btn-img-border);
        color: var(--fa-pnp-btn-img-text);
      }
      .fa-pnp-slot {
        display: contents;
      }
      .fa-pnp-board {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 0.75rem;
      }
      .fa-pnp-tile {
        border-radius: 0.9rem;
        background: var(--fa-pnp-tile-bg);
        border: 1px solid var(--fa-pnp-border);
        padding: 0.8rem 0.9rem;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 0.55rem;
        transition: border-color 0.2s ease, box-shadow 0.2s ease, background-color 0.2s ease;
      }
      .fa-pnp-tile.is-waiting {
        background: var(--fa-pnp-tile-waiting-bg);
        border-color: var(--fa-pnp-border);
      }
      .fa-pnp-tile.is-active-p1 {
        border-width: 2px;
        border-color: var(--fa-pnp-p1-border-strong);
        box-shadow: var(--fa-pnp-p1-glow);
      }
      .fa-pnp-tile.is-active-p2 {
        border-width: 2px;
        border-color: var(--fa-pnp-p2-border-strong);
        box-shadow: var(--fa-pnp-p2-glow);
      }
      .fa-pnp-tile-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.35rem;
        min-width: 0;
      }
      .fa-pnp-tile-ident {
        display: inline-flex;
        align-items: center;
        gap: 0.45rem;
        min-width: 0;
        flex: 1 1 auto;
        overflow: hidden;
      }
      .fa-pnp-turn-pill {
        display: inline-flex;
        align-items: center;
        padding: 0.16rem 0.48rem;
        border-radius: 9999px;
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.625rem;
        font-weight: 800;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        min-width: 0;
        max-width: 100%;
        background: var(--fa-pnp-pill-bg);
        border: 1px solid var(--fa-pnp-pill-border);
        color: var(--fa-pnp-pill-text);
      }
      .fa-pnp-tile.is-active-p1 .fa-pnp-turn-pill {
        background: var(--fa-pnp-p1-pill-bg);
        border-color: var(--fa-pnp-p1-border);
        color: var(--fa-pnp-p1-pill-text);
      }
      .fa-pnp-tile.is-active-p2 .fa-pnp-turn-pill {
        background: var(--fa-pnp-p2-pill-bg);
        border-color: var(--fa-pnp-p2-border);
        color: var(--fa-pnp-p2-pill-text);
      }
      .fa-pnp-tile.is-out .fa-pnp-turn-pill {
        background: var(--fa-pnp-out-pill-bg);
        border-color: var(--fa-pnp-out-pill-border);
        color: var(--fa-pnp-out-pill-text);
      }
      .fa-pnp-score {
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 1.05rem;
        font-weight: 800;
        font-variant-numeric: tabular-nums;
        color: var(--fa-pnp-text-strong);
        flex-shrink: 0;
      }
      .fa-pnp-tile-bottom {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.35rem;
        min-width: 0;
      }
      .fa-pnp-name {
        font-family: var(--fa-font-display, 'Space Grotesk', sans-serif);
        font-size: 1rem;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.03em;
        color: var(--fa-pnp-text-strong);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
      }
      .fa-pnp-tile.is-waiting .fa-pnp-name {
        color: var(--fa-pnp-waiting-name);
      }
      .fa-pnp-hearts {
        display: inline-flex;
        align-items: center;
        gap: 0.1rem;
        color: var(--fa-pnp-heart);
        font-size: 0.85rem;
        line-height: 1;
        flex-shrink: 0;
      }
      .fa-pnp-heart-lost {
        opacity: var(--fa-pnp-heart-lost-opacity);
      }
      .fa-pnp-tile-stats {
        display: inline-flex;
        align-items: center;
        gap: 0.45rem;
        flex-shrink: 0;
      }
      .fa-pnp-hint-pill {
        display: inline-flex;
        align-items: center;
        gap: 0.15rem;
        padding: 0.12rem 0.42rem;
        border-radius: 9999px;
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.65rem;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        background: var(--fa-pnp-hint-bg);
        border: 1px solid var(--fa-pnp-hint-border);
        color: var(--fa-pnp-hint-text);
        white-space: nowrap;
      }
      .fa-pnp-hint-pill.is-used {
        background: var(--fa-pnp-hint-used-bg);
        border-color: var(--fa-pnp-hint-used-border);
        color: var(--fa-pnp-hint-used-text);
      }
      body[data-pnp-can-hint="false"] button[id^="hint-btn-"]:not(:disabled),
      body[data-pnp-can-hint="false"] #hint-btn:not(:disabled),
      body[data-pnp-can-hint="false"] [data-pnp-hint-btn]:not(:disabled) {
        opacity: 0.42;
      }
      .fa-pnp-owner-badge {
        display: inline-flex;
        align-items: center;
        padding: 0.12rem 0.5rem;
        border-radius: 9999px;
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.625rem;
        font-weight: 700;
        letter-spacing: 0.05em;
        text-transform: uppercase;
        line-height: 1.3;
        white-space: nowrap;
      }
      .fa-pnp-owner-p1 {
        background: var(--fa-pnp-p1-pill-bg);
        border: 1px solid var(--fa-pnp-p1-border);
        color: var(--fa-pnp-p1-pill-text);
      }
      .fa-pnp-owner-p2 {
        background: var(--fa-pnp-p2-pill-bg);
        border: 1px solid var(--fa-pnp-p2-border);
        color: var(--fa-pnp-p2-pill-text);
      }
      .fa-pnp-slot-p1 {
        border-color: var(--fa-pnp-p1-border) !important;
      }
      .fa-pnp-slot-p2 {
        border-color: var(--fa-pnp-p2-border) !important;
      }
      .fa-pnp-backdrop {
        position: fixed;
        inset: 0;
        z-index: 90;
        background: var(--fa-pnp-backdrop);
        backdrop-filter: blur(6px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 1rem;
      }
      .fa-pnp-dialog {
        position: relative;
        width: 100%;
        max-width: 26rem;
        max-height: 94vh;
        overflow-y: auto;
        overflow-x: hidden;
        border-radius: 1.25rem;
        background: var(--fa-pnp-dialog-bg);
        border: 1px solid var(--fa-pnp-dialog-border);
        box-shadow: var(--fa-pnp-dialog-shadow);
        padding: 1.25rem;
        color: var(--fa-pnp-text-primary);
        display: flex;
        flex-direction: column;
        gap: 0.72rem;
      }
      .fa-pnp-setup-tabpanel {
        display: flex;
        flex-direction: column;
        gap: 0.72rem;
      }
      .fa-pnp-dialog-header {
        text-align: center;
        display: flex;
        flex-direction: column;
        gap: 0.25rem;
      }
      .fa-pnp-dialog-title {
        margin: 0;
        font-family: var(--fa-font-display, 'Space Grotesk', sans-serif);
        font-size: 1.55rem;
        font-weight: 800;
        font-style: italic;
        letter-spacing: 0.04em;
        color: var(--fa-pnp-p1-accent);
      }
      .fa-pnp-dialog-subtitle {
        margin: 0;
        font-size: 0.8rem;
        font-weight: 600;
        color: var(--fa-pnp-text-secondary);
      }
      .fa-pnp-dialog-note {
        margin: 0;
        font-size: 0.72rem;
        color: var(--fa-pnp-text-muted);
      }
      .fa-pnp-setup-form {
        display: flex;
        flex-direction: column;
        gap: 0.85rem;
      }
      .fa-pnp-dialog-actions {
        display: flex;
        flex-direction: column;
        gap: 0.5rem;
        margin-top: 0.25rem;
      }
      .fa-pnp-field {
        display: flex;
        flex-direction: column;
        gap: 0.35rem;
      }
      .fa-pnp-label {
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.7rem;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.07em;
        color: var(--fa-pnp-text-secondary);
      }
      .fa-pnp-input, .fa-pnp-select {
        width: 100%;
        border-radius: 0.75rem;
        background: var(--fa-pnp-input-bg);
        border: 1px solid var(--fa-pnp-input-border);
        padding: 0.65rem 0.85rem;
        font-size: 0.92rem;
        font-weight: 600;
        color: var(--fa-pnp-text-strong);
      }
      .fa-pnp-input:focus, .fa-pnp-select:focus {
        border-color: var(--fa-pnp-input-focus-border);
      }
      .fa-pnp-input:focus-visible, .fa-pnp-select:focus-visible {
        outline: 2px solid var(--fa-pnp-focus-ring);
        outline-offset: 2px;
        box-shadow: 0 0 0 2px var(--fa-focus-ring-inner, #0b0d0e);
      }
      .fa-pnp-lives-group {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 0.5rem;
      }
      .fa-pnp-timer-group {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 0.45rem;
      }
      .fa-pnp-tiebreaker-pill {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        align-self: center;
        padding: 0.22rem 0.65rem;
        border-radius: 9999px;
        background: var(--fa-pnp-hint-bg);
        border: 1px solid var(--fa-pnp-hint-border);
        color: var(--fa-pnp-hint-text);
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.68rem;
        font-weight: 700;
        letter-spacing: 0.03em;
      }
      .fa-pnp-series-bar {
        text-align: center;
        padding: 0.4rem 0.7rem;
        border-radius: 0.7rem;
        background: var(--fa-pnp-control-bg);
        border: 1px solid var(--fa-pnp-border);
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.72rem;
        font-weight: 700;
        color: var(--fa-pnp-text-primary);
      }
      .fa-pnp-switcher-box {
        display: flex;
        flex-direction: column;
        gap: 0.55rem;
        padding: 0.75rem;
        border-radius: 0.85rem;
        background: var(--fa-pnp-control-bg);
        border: 1px solid var(--fa-pnp-border);
      }
      .fa-pnp-switcher-row {
        display: flex;
        gap: 0.45rem;
        align-items: center;
      }
      .fa-pnp-switcher-row .fa-pnp-select {
        flex: 1 1 auto;
        min-width: 0;
        min-height: 44px;
        padding: 0.5rem 0.7rem;
        font-size: 0.82rem;
      }
      .fa-pnp-btn-go {
        flex: 0 0 auto;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 44px;
        min-height: 44px;
        border-radius: 0.75rem;
        background: var(--fa-pnp-p2-pill-bg);
        border: 1px solid var(--fa-pnp-p2-border);
        color: var(--fa-pnp-p2-pill-text);
        padding: 0.52rem 0.85rem;
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.75rem;
        font-weight: 700;
        text-transform: uppercase;
        cursor: pointer;
      }
      .fa-pnp-btn-go:hover { filter: brightness(1.08); }
      .fa-pnp-btn-go:focus-visible {
        outline: 2px solid var(--fa-pnp-focus-ring);
        outline-offset: 2px;
        box-shadow: 0 0 0 2px var(--fa-focus-ring-inner, #0b0d0e);
      }
      .fa-pnp-life-opt {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-height: 44px;
        border-radius: 0.7rem;
        padding: 0.55rem 0.5rem;
        background: var(--fa-pnp-control-bg);
        border: 1.5px solid var(--fa-pnp-border);
        color: var(--fa-pnp-life-opt-text);
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.8rem;
        font-weight: 700;
        cursor: pointer;
        transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
      }
      .fa-pnp-life-opt.is-selected {
        background: var(--fa-pnp-life-selected-bg);
        border-color: var(--fa-pnp-life-selected-border);
        color: var(--fa-pnp-life-selected-text);
        box-shadow: 0 0 0 1px var(--fa-pnp-life-selected-border);
      }
      .fa-pnp-btn-primary {
        width: 100%;
        min-height: 44px;
        border-radius: 0.85rem;
        background: var(--fa-pnp-btn-primary-bg);
        color: var(--fa-pnp-btn-primary-text);
        border: none;
        padding: 0.8rem 1rem;
        font-family: var(--fa-font-display, 'Space Grotesk', sans-serif);
        font-size: 1rem;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        cursor: pointer;
      }
      .fa-pnp-btn-primary:hover { filter: brightness(1.08); }
      .fa-pnp-btn-primary:disabled { opacity: 0.6; cursor: wait; }
      .fa-pnp-btn-secondary {
        width: 100%;
        min-height: 44px;
        border-radius: 0.85rem;
        background: var(--fa-pnp-btn-secondary-bg);
        color: var(--fa-pnp-btn-secondary-text);
        border: 1px solid var(--fa-pnp-btn-secondary-border);
        padding: 0.7rem 1rem;
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.8rem;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        cursor: pointer;
      }
      .fa-pnp-btn-secondary:hover { background: var(--fa-pnp-btn-secondary-hover-bg); }
      .fa-pnp-btn-primary:focus-visible,
      .fa-pnp-btn-secondary:focus-visible,
      .fa-pnp-btn-share:focus-visible,
      .fa-pnp-btn-wa:focus-visible,
      .fa-pnp-btn-img:focus-visible,
      .fa-pnp-life-opt:focus-visible {
        outline: 2px solid var(--fa-pnp-focus-ring);
        outline-offset: 2px;
        box-shadow: 0 0 0 2px var(--fa-focus-ring-inner, #0b0d0e);
      }
      .fa-pnp-share-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 0.5rem;
      }
      .fa-pnp-btn-share {
        grid-column: 1 / -1;
        width: 100%;
        min-height: 44px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 0.45rem;
        border-radius: 0.85rem;
        background: var(--fa-pnp-btn-share-bg);
        color: var(--fa-pnp-btn-share-text);
        border: none;
        padding: 0.72rem 1rem;
        font-family: var(--fa-font-display, 'Space Grotesk', sans-serif);
        font-size: 0.92rem;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        cursor: pointer;
      }
      .fa-pnp-btn-share:hover { filter: brightness(1.06); }
      .fa-pnp-btn-wa,
      .fa-pnp-btn-img {
        width: 100%;
        min-height: 44px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 0.4rem;
        border-radius: 0.85rem;
        padding: 0.65rem 0.75rem;
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.75rem;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        cursor: pointer;
      }
      .fa-pnp-btn-wa {
        background: var(--fa-pnp-btn-wa-bg);
        border: 1px solid var(--fa-pnp-btn-wa-border);
        color: var(--fa-pnp-btn-wa-text);
      }
      .fa-pnp-btn-wa:hover { background: var(--fa-pnp-btn-wa-hover-bg); }
      .fa-pnp-btn-img {
        background: var(--fa-pnp-btn-img-bg);
        border: 1px solid var(--fa-pnp-btn-img-border);
        color: var(--fa-pnp-btn-img-text);
      }
      .fa-pnp-btn-img:hover { background: var(--fa-pnp-btn-img-hover-bg); }
      .fa-pnp-btn-img:disabled { opacity: 0.6; cursor: wait; }
      .fa-pnp-result-kicker {
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.68rem;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.1em;
        color: var(--fa-pnp-text-muted);
      }
      .fa-pnp-result-title {
        margin: 0;
        font-family: var(--fa-font-display, 'Space Grotesk', sans-serif);
        font-size: 1.75rem;
        font-weight: 800;
        font-style: italic;
        letter-spacing: 0.04em;
        color: var(--fa-pnp-p1-accent);
      }
      .fa-pnp-result-title.is-draw { color: var(--fa-pnp-draw-accent); }
      .fa-pnp-result-title.is-p1 { color: var(--fa-pnp-p1-accent); }
      .fa-pnp-result-title.is-p2 { color: var(--fa-pnp-p2-accent); }
      .fa-pnp-result-sub {
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.72rem;
        font-weight: 600;
        color: var(--fa-pnp-text-secondary);
      }
      .fa-pnp-result-answer {
        margin-top: 0.35rem;
        padding: 0.45rem 0.75rem;
        border-radius: 0.75rem;
        background: var(--fa-pnp-control-bg);
        border: 1px solid var(--fa-pnp-border);
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 0.125rem;
      }
      .fa-pnp-result-answer-label {
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.62rem;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.09em;
        color: var(--fa-pnp-text-muted);
      }
      .fa-pnp-result-answer-value {
        font-family: var(--fa-font-display, 'Space Grotesk', sans-serif);
        font-size: 1.05rem;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.03em;
        color: var(--fa-pnp-text-strong);
      }
      .fa-pnp-dialog.is-pnp-win {
        border-top: 3px solid #059669;
      }
      .fa-pnp-dialog.is-pnp-win > *:not(.fa-win-confetti) {
        position: relative;
        z-index: 1;
      }
      .fa-pnp-trophy-crest {
        width: 3rem;
        height: 3rem;
        margin: 0 auto 0.25rem;
        border-radius: 9999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: #0b6e4f;
        color: #fcca66;
        box-shadow:
          0 0 0 3px #ffffff,
          0 8px 16px -4px rgba(11, 110, 79, 0.35);
        animation: fa-pnp-trophy-reveal 0.65s cubic-bezier(0.16, 1, 0.3, 1) 1 both;
      }
      html[data-theme="dark"] .fa-pnp-trophy-crest {
        background: linear-gradient(145deg, #059669 0%, #047857 100%);
        color: #fcca66;
        box-shadow:
          0 0 0 3px rgba(245, 158, 11, 0.28),
          0 8px 18px -4px rgba(5, 150, 105, 0.5);
      }
      .fa-pnp-dialog.is-pnp-win-static .fa-pnp-trophy-crest {
        animation: none !important;
      }
      @keyframes fa-pnp-trophy-reveal {
        0% {
          opacity: 0;
          transform: scale(0.72) translateY(8px);
        }
        65% {
          opacity: 1;
          transform: scale(1.07) translateY(-2px);
        }
        100% {
          opacity: 1;
          transform: scale(1) translateY(0);
        }
      }
      .fa-pnp-dialog .fa-win-confetti {
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        height: 150px;
        pointer-events: none;
        overflow: hidden;
        z-index: 2;
      }
      .fa-pnp-dialog .fa-confetti-piece {
        position: absolute;
        top: 44px;
        left: 50%;
        opacity: 0;
        transform: translate(-50%, -50%) scale(0.4);
        animation: fa-pnp-confetti-burst 1.55s cubic-bezier(0.16, 0.88, 0.32, 1) 1 forwards;
        animation-delay: var(--fa-delay, 0ms);
        will-change: transform, opacity;
      }
      @keyframes fa-pnp-confetti-burst {
        0% {
          opacity: 0;
          transform: translate(-50%, -50%) scale(0.4) rotate(0deg);
        }
        18% {
          opacity: 1;
          transform: translate(
              calc(-50% + var(--fa-cx, 0px) * 0.72),
              calc(-50% + var(--fa-cy, 0px) * 0.72)
            )
            scale(1.05) rotate(calc(var(--fa-rot, 0deg) * 0.6));
        }
        72% {
          opacity: 0.95;
          transform: translate(calc(-50% + var(--fa-cx, 0px)), calc(-50% + var(--fa-cy, 0px) + 18px))
            scale(1) rotate(var(--fa-rot, 0deg));
        }
        100% {
          opacity: 0;
          transform: translate(
              calc(-50% + var(--fa-cx, 0px) * 1.08),
              calc(-50% + var(--fa-cy, 0px) + 46px)
            )
            scale(0.7) rotate(calc(var(--fa-rot, 0deg) * 1.35));
        }
      }
      .fa-pnp-res-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 0.75rem;
      }
      .fa-pnp-res-card {
        border-radius: 0.85rem;
        background: var(--fa-pnp-control-bg);
        border: 1.5px solid var(--fa-pnp-border);
        color: var(--fa-pnp-text-strong);
        padding: 0.85rem;
        text-align: center;
        display: flex;
        flex-direction: column;
        gap: 0.2rem;
      }
      .fa-pnp-res-card.is-winner-p1 {
        border-color: var(--fa-pnp-p1-border-strong);
        background: var(--fa-pnp-p1-tint);
      }
      .fa-pnp-res-card.is-winner-p2 {
        border-color: var(--fa-pnp-p2-border-strong);
        background: var(--fa-pnp-p2-tint);
      }
      .fa-pnp-res-tag {
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.65rem;
        font-weight: 700;
        text-transform: uppercase;
        color: var(--fa-pnp-text-muted);
      }
      .fa-pnp-res-card.is-winner-p1 .fa-pnp-res-tag {
        color: var(--fa-pnp-p1-pill-text);
      }
      .fa-pnp-res-card.is-winner-p2 .fa-pnp-res-tag {
        color: var(--fa-pnp-p2-pill-text);
      }
      .fa-pnp-res-name {
        font-size: 1.05rem;
        font-weight: 800;
        text-transform: uppercase;
        color: var(--fa-pnp-text-strong);
      }
      .fa-pnp-res-score {
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 1.75rem;
        font-weight: 800;
        font-variant-numeric: tabular-nums;
        color: var(--fa-pnp-text-strong);
      }
      .fa-pnp-res-lives {
        font-size: 0.72rem;
        font-weight: 600;
        color: var(--fa-pnp-text-muted);
      }
      @media (max-width: 639px) {
        .fa-pnp-hud {
          margin: 0 auto 0.6rem;
          gap: 0.3rem;
        }
        .fa-pnp-meta-bar {
          flex-wrap: nowrap;
          gap: 0.25rem;
        }
        .fa-pnp-meta-left {
          flex: 1 1 auto;
          flex-wrap: nowrap;
          gap: 0.3rem;
          min-width: 0;
          overflow: hidden;
        }
        .fa-pnp-pack-pill {
          padding: 0.24rem 0.5rem;
          font-size: 0.68rem;
          gap: 0.3rem;
        }
        .fa-pnp-series-pill {
          flex-shrink: 0;
          white-space: nowrap;
          padding: 0.2rem 0.45rem;
          font-size: 0.64rem;
        }
        .fa-pnp-meta-actions {
          flex-shrink: 0;
          gap: 0.15rem;
        }
        .fa-pnp-link-btn {
          min-height: 44px;
          min-width: 44px;
          padding: 0.25rem 0.35rem;
          font-size: 0.7rem;
          white-space: nowrap;
        }
      }
      @media (max-width: 520px) {
        .fa-pnp-board {
          gap: 0.45rem;
        }
        .fa-pnp-tile {
          padding: 0.42rem 0.5rem;
          gap: 0.25rem;
          border-radius: 0.7rem;
        }
        .fa-pnp-tile-top {
          flex-wrap: nowrap;
          align-items: center;
          justify-content: space-between;
          gap: 0.25rem;
        }
        .fa-pnp-tile-ident {
          gap: 0.3rem;
        }
        .fa-pnp-turn-pill {
          width: 0.5rem;
          height: 0.5rem;
          padding: 0;
          border: 0;
          border-radius: 9999px;
          flex-shrink: 0;
          font-size: 0;
          line-height: 0;
          text-indent: -9999px;
          overflow: hidden;
        }
        .fa-pnp-tile.is-active-p1 .fa-pnp-turn-pill {
          background: var(--fa-pnp-p1-accent);
        }
        .fa-pnp-tile.is-active-p2 .fa-pnp-turn-pill {
          background: var(--fa-pnp-p2-accent);
        }
        .fa-pnp-tile.is-waiting .fa-pnp-turn-pill {
          width: 0;
          height: 0;
          margin: 0;
        }
        .fa-pnp-tile.is-out .fa-pnp-turn-pill {
          width: 0.45rem;
          height: 0.45rem;
          background: var(--fa-pnp-out-pill-text);
        }
        .fa-pnp-name {
          font-size: 0.85rem;
          line-height: 1.2;
        }
        .fa-pnp-score {
          font-size: 0.92rem;
          line-height: 1.2;
        }
        .fa-pnp-tile-bottom {
          flex-direction: row;
          flex-wrap: nowrap;
          align-items: center;
          justify-content: space-between;
          gap: 0.2rem;
        }
        .fa-pnp-tile-bottom .fa-pnp-tile-stats {
          min-width: 0;
          flex-shrink: 1;
          gap: 0.25rem;
        }
        .fa-pnp-hearts {
          font-size: 0.72rem;
          gap: 0.04rem;
        }
        .fa-pnp-hint-pill {
          font-size: 0.6rem;
          padding: 0.06rem 0.28rem;
        }
        .fa-pnp-tile .fa-pnp-timer-pill {
          font-size: 0.62rem;
          padding: 0.06rem 0.32rem;
          line-height: 1.2;
        }
      }
      @media (max-width: 360px) {
        .fa-pnp-board {
          gap: 0.38rem;
        }
        .fa-pnp-tile {
          padding: 0.36rem 0.42rem;
          gap: 0.22rem;
        }
        .fa-pnp-name {
          font-size: 0.8rem;
        }
        .fa-pnp-score {
          font-size: 0.86rem;
        }
        .fa-pnp-hearts {
          font-size: 0.64rem;
          gap: 0.02rem;
        }
        .fa-pnp-hint-pill {
          font-size: 0.56rem;
          padding: 0.04rem 0.22rem;
        }
        .fa-pnp-tile .fa-pnp-timer-pill {
          font-size: 0.58rem;
          padding: 0.04rem 0.24rem;
        }
        .fa-pnp-pack-pill {
          padding: 0.2rem 0.42rem;
          font-size: 0.64rem;
        }
        .fa-pnp-link-btn {
          padding: 0.2rem 0.28rem;
          font-size: 0.66rem;
        }
      }
      html[data-theme="dark"] .fa-pnp-timer-pill {
        background: rgba(56, 189, 248, 0.16);
        border-color: rgba(56, 189, 248, 0.45);
        color: #7dd3fc;
      }
      html[data-theme="dark"] .fa-pnp-timer-pill.is-urgent {
        background: rgba(239, 68, 68, 0.22);
        border-color: #ef4444;
        color: #fca5a5;
      }
      html[data-theme="dark"] .fa-pnp-timer-pill.is-paused {
        background: rgba(148, 163, 184, 0.18);
        border-color: rgba(148, 163, 184, 0.55);
        color: #cbd5e1;
      }
      html[data-contrast="high"] .fa-pnp-timer-pill {
        background: #e0f2fe;
        border-color: #075985;
        color: #0c4a6e;
      }
      html[data-contrast="high"] .fa-pnp-timer-pill.is-urgent {
        background: #ffedd5;
        border-color: #8c2d0b;
        color: #7c2d12;
      }
      html[data-contrast="high"] .fa-pnp-timer-pill.is-paused {
        background: #e2e8f0;
        border-color: #1e293b;
        color: #0f172a;
      }
      html[data-theme="dark"][data-contrast="high"] .fa-pnp-timer-pill {
        background: #0c1b29;
        border-color: var(--fa-error-hex, #38bdf8);
        color: var(--fa-negative-text, #bae6fd);
      }
      html[data-theme="dark"][data-contrast="high"] .fa-pnp-timer-pill.is-urgent {
        background: #24160e;
        border-color: var(--fa-correct-hex, #f5793a);
        color: var(--fa-positive-text, #ffcfb3);
      }
      html[data-theme="dark"][data-contrast="high"] .fa-pnp-timer-pill.is-paused {
        background: #1e293b;
        border-color: #cbd5e1;
        color: #f8fafc;
      }
      @media (prefers-reduced-motion: reduce) {
        .fa-pnp-trophy-crest,
        .fa-pnp-dialog .fa-confetti-piece {
          animation: none !important;
        }
        .fa-pnp-dialog .fa-win-confetti {
          display: none !important;
        }
        html[data-theme="dark"] .fa-pnp-timer-pill.is-urgent {
          background: rgba(239, 68, 68, 0.3);
          color: #ffffff;
        }
        html[data-theme="dark"] .fa-pnp-timer-pill.is-paused {
          background: rgba(148, 163, 184, 0.18);
          color: #cbd5e1;
        }
      }
      /* ── Live 1v1 Room UI (Light & Dark themes) ────────────── */
      .fa-pnp-mode-tabs {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 6px;
        padding: 4px;
        border-radius: 12px;
        background: #f1f5f9;
        border: 1px solid #cbd5e1;
        margin-bottom: 14px;
      }
      html[data-theme="dark"] .fa-pnp-mode-tabs {
        background: rgba(15, 23, 42, 0.72);
        border-color: rgba(255, 255, 255, 0.12);
      }
      .fa-pnp-mode-tab {
        appearance: none;
        border: 1px solid transparent;
        background: transparent;
        color: #475569;
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 0.03em;
        padding: 8px 10px;
        border-radius: 9px;
        cursor: pointer;
        min-height: 44px;
        transition: background 140ms ease, color 140ms ease, border-color 140ms ease;
      }
      html[data-theme="dark"] .fa-pnp-mode-tab {
        color: #94a3b8;
      }
      .fa-pnp-mode-tab.is-active {
        background: #ffffff;
        color: #006948;
        border-color: #bccac0;
        box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
      }
      html[data-theme="dark"] .fa-pnp-mode-tab.is-active {
        background: rgba(16, 185, 129, 0.16);
        color: #6ee7b7;
        border-color: rgba(16, 185, 129, 0.45);
      }
      .fa-pnp-live-badge {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 3px 10px;
        border-radius: 999px;
        background: rgba(133, 248, 196, 0.5);
        color: #005137;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.06em;
        text-transform: uppercase;
      }
      html[data-theme="dark"] .fa-pnp-live-badge {
        background: rgba(16, 185, 129, 0.18);
        color: #6ee7b7;
      }
      .fa-pnp-live-badge-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        background: #006948;
      }
      html[data-theme="dark"] .fa-pnp-live-badge-dot {
        background: #34d399;
      }
      .fa-pnp-live-code-box {
        background: #f2f3ff;
        border: 1px solid #bccac0;
        border-radius: 12px;
        padding: 14px 16px;
        text-align: center;
        margin-bottom: 12px;
      }
      html[data-theme="dark"] .fa-pnp-live-code-box {
        background: rgba(30, 41, 59, 0.72);
        border-color: rgba(148, 163, 184, 0.25);
      }
      .fa-pnp-live-code-label {
        display: block;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.08em;
        color: #3d4a42;
        margin-bottom: 4px;
        text-transform: uppercase;
      }
      html[data-theme="dark"] .fa-pnp-live-code-label {
        color: #94a3b8;
      }
      .fa-pnp-live-code-value {
        font-family: 'Barlow Condensed', var(--fa-font-display, system-ui), sans-serif;
        font-size: 38px;
        line-height: 1.05;
        font-weight: 800;
        letter-spacing: 0.16em;
        color: #131b2e;
        user-select: all;
      }
      html[data-theme="dark"] .fa-pnp-live-code-value {
        color: #f8fafc;
      }
      .fa-pnp-live-share-row {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 10px;
        margin-bottom: 12px;
      }
      .fa-pnp-live-copy-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        background: #ffffff;
        color: #131b2e;
        border: 1px solid #bccac0;
        border-radius: 10px;
        padding: 10px 12px;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        min-height: 42px;
      }
      html[data-theme="dark"] .fa-pnp-live-copy-btn {
        background: rgba(30, 41, 59, 0.9);
        color: #f8fafc;
        border-color: rgba(148, 163, 184, 0.35);
      }
      .fa-pnp-live-wa-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        background: #006948;
        color: #ffffff;
        border: 1px solid #005137;
        border-radius: 10px;
        padding: 10px 12px;
        font-size: 13px;
        font-weight: 600;
        text-decoration: none;
        cursor: pointer;
        min-height: 42px;
      }
      .fa-pnp-live-wa-btn:hover {
        background: #005137;
      }
      .fa-pnp-live-settings {
        border-top: 1px solid #e2e8f0;
        padding-top: 10px;
        margin-bottom: 10px;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      html[data-theme="dark"] .fa-pnp-live-settings {
        border-top-color: rgba(255, 255, 255, 0.1);
      }
      .fa-pnp-live-setting-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 13px;
        color: #3d4a42;
      }
      html[data-theme="dark"] .fa-pnp-live-setting-row {
        color: #cbd5e1;
      }
      .fa-pnp-live-setting-row strong {
        color: #131b2e;
        font-variant-numeric: tabular-nums;
      }
      html[data-theme="dark"] .fa-pnp-live-setting-row strong {
        color: #f8fafc;
      }
      .fa-pnp-live-status-bar {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 12px;
        font-weight: 600;
        color: #3d4a42;
        background: #f2f3ff;
        border: 1px solid #d5dce6;
        border-radius: 10px;
        padding: 8px 12px;
        margin-bottom: 12px;
      }
      html[data-theme="dark"] .fa-pnp-live-status-bar {
        color: #cbd5e1;
        background: rgba(15, 23, 42, 0.7);
        border-color: rgba(148, 163, 184, 0.2);
      }
      .fa-pnp-live-join-section {
        border-top: 1px solid #e2e8f0;
        padding-top: 12px;
        margin-top: 12px;
      }
      html[data-theme="dark"] .fa-pnp-live-join-section {
        border-top-color: rgba(255, 255, 255, 0.1);
      }
      .fa-pnp-live-join-row {
        display: flex;
        gap: 8px;
      }
      .fa-pnp-live-join-row .fa-pnp-input {
        flex: 1;
        text-transform: uppercase;
        letter-spacing: 0.1em;
        font-family: var(--fa-font-mono, monospace);
      }
      .fa-pnp-live-error {
        margin-top: 8px;
        font-size: 12px;
        font-weight: 600;
        color: #b91c1c;
        background: #fef2f2;
        border: 1px solid #fecaca;
        border-radius: 8px;
        padding: 8px 10px;
      }
      html[data-theme="dark"] .fa-pnp-live-error {
        color: #fca5a5;
        background: rgba(239, 68, 68, 0.14);
        border-color: rgba(239, 68, 68, 0.35);
      }
      /* Compact active Live 1v1 Room bar inside HUD */
      .fa-pnp-live-hud-strip {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 8px 12px;
        margin-bottom: 10px;
        border-radius: 12px;
        background: #f2f3ff;
        border: 1px solid #bccac0;
        color: #131b2e;
      }
      html[data-theme="dark"] .fa-pnp-live-hud-strip {
        background: rgba(15, 23, 42, 0.72);
        border-color: rgba(16, 185, 129, 0.32);
        color: #f8fafc;
      }
      .fa-pnp-live-hud-left {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
      }
      .fa-pnp-live-hud-code {
        font-family: 'Barlow Condensed', var(--fa-font-display, system-ui), sans-serif;
        font-size: 19px;
        font-weight: 800;
        letter-spacing: 0.12em;
        color: #131b2e;
        background: #ffffff;
        border: 1px solid #bccac0;
        border-radius: 8px;
        padding: 2px 9px;
        user-select: all;
      }
      html[data-theme="dark"] .fa-pnp-live-hud-code {
        color: #f8fafc;
        background: rgba(30, 41, 59, 0.9);
        border-color: rgba(148, 163, 184, 0.35);
      }
      .fa-pnp-live-hud-sync {
        font-size: 12px;
        font-weight: 600;
        color: #3d4a42;
      }
      html[data-theme="dark"] .fa-pnp-live-hud-sync {
        color: #94a3b8;
      }
      .fa-pnp-live-hud-actions {
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .fa-pnp-live-mini-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 12px;
        font-weight: 600;
        padding: 5px 10px;
        border-radius: 8px;
        border: 1px solid #bccac0;
        background: #ffffff;
        color: #131b2e;
        text-decoration: none;
        cursor: pointer;
        min-height: 32px;
      }
      html[data-theme="dark"] .fa-pnp-live-mini-btn {
        background: rgba(30, 41, 59, 0.9);
        color: #f8fafc;
        border-color: rgba(148, 163, 184, 0.3);
      }
      .fa-pnp-live-mini-btn.is-wa {
        background: #006948;
        color: #ffffff;
        border-color: #005137;
      }
      .fa-pnp-remote-locked {
        opacity: 0.72;
      }
      .fa-pnp-remote-locked input,
      .fa-pnp-remote-locked button {
        cursor: not-allowed !important;
      }
      .fa-pnp-live-turn-banner {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        padding: 7px 12px;
        border-radius: 10px;
        margin-bottom: 8px;
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        background: #f1f5f9;
        color: #334155;
        border: 1px solid #cbd5e1;
      }
      html[data-theme="dark"] .fa-pnp-live-turn-banner {
        background: rgba(30, 41, 59, 0.78);
        color: #cbd5e1;
        border-color: rgba(148, 163, 184, 0.25);
      }
      .fa-pnp-live-turn-banner.is-your-turn {
        background: rgba(113, 46, 221, 0.1);
        color: #5b00c5;
        border-color: rgba(113, 46, 221, 0.35);
      }
      html[data-theme="dark"] .fa-pnp-live-turn-banner.is-your-turn {
        background: rgba(183, 109, 255, 0.18);
        color: #e9d5ff;
        border-color: rgba(183, 109, 255, 0.45);
      }
      .fa-pnp-live-turn-banner.is-your-turn.is-seat-1 {
        background: rgba(0, 105, 72, 0.12);
        color: #005137;
        border-color: rgba(0, 105, 72, 0.35);
      }
      html[data-theme="dark"] .fa-pnp-live-turn-banner.is-your-turn.is-seat-1 {
        background: rgba(78, 222, 163, 0.16);
        color: #a7f3d0;
        border-color: rgba(78, 222, 163, 0.45);
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  // ── Internal State (Strictly In-Memory) ───────────────────
  let activeAdapter = null;
  let matchState = null;
  let soloVarSnapshot = null;

  function captureSoloVarState() {
    if (soloVarSnapshot) return;
    const vs = global.FootyUI?.getVarState?.();
    if (!vs) return;
    soloVarSnapshot = {
      checkedPlayers: vs.checkedPlayers ? Array.from(vs.checkedPlayers) : [],
      tokens: typeof vs.tokens === 'number' ? vs.tokens : 1,
      successfulUses: typeof vs.successfulUses === 'number' ? vs.successfulUses : 0,
      maxSuccess: typeof vs.maxSuccess === 'number' ? vs.maxSuccess : 3,
    };
  }

  function applyVarState(snap) {
    if (typeof global.FootyUI?.resetVarState === 'function') {
      global.FootyUI.resetVarState(snap);
      return;
    }
    const vs = global.FootyUI?.getVarState?.();
    if (!vs) return;
    if (vs.checkedPlayers && typeof vs.checkedPlayers.clear === 'function') {
      vs.checkedPlayers.clear();
      snap?.checkedPlayers?.forEach((p) => vs.checkedPlayers.add(p));
    }
    vs.tokens = snap ? snap.tokens : 1;
    vs.successfulUses = snap ? snap.successfulUses : 0;
    vs.maxSuccess = snap ? snap.maxSuccess : 3;
  }

  function resetVarStateForMatch() {
    applyVarState();
  }

  function restoreSoloVarState() {
    if (!soloVarSnapshot) return;
    const snap = soloVarSnapshot;
    soloVarSnapshot = null;
    applyVarState(snap);
  }
  let localPackCache = Object.create(null); // fallback when window is absent
  let poolCache = Object.create(null); // poolUrl -> Promise<poolData>
  let originalPromptText = null;
  let hiddenSoloNodes = [];
  let shotClockInterval = null;
  let visibilityHandler = null;
  let dialogChangeHandler = null;
  let liveRoomState = null;
  let isReplayingRemoteMove = false;
  let pendingReplayResolve = null;
  let hudConfirmOpen = false;
  let stickyStripObserver = null;
  let stickyStripScrollHandler = null;
  let stickyStripResizeHandler = null;
  let stickyStripObservedTarget = null;
  let stickyStripVisible = false;

  function hasRecordedSeriesRounds() {
    const s = matchState?.series;
    if (!s) return false;
    return (Number(s.p1Wins) || 0) + (Number(s.p2Wins) || 0) + (Number(s.draws) || 0) > 0;
  }

  function confirmHudAction({ titleKey, msgKey, okKey, cancelKey, onConfirm }) {
    if (hudConfirmOpen) return;
    const confirmFn = global.FootyUI?.confirm;
    if (typeof confirmFn !== 'function') {
      onConfirm?.();
      return;
    }
    hudConfirmOpen = true;
    const clearOpen = () => {
      hudConfirmOpen = false;
      if (matchState && matchState.active && !matchState.ended) {
        updateTimerBadge();
      }
    };
    try {
      confirmFn({
        title: t(titleKey),
        message: t(msgKey),
        confirmText: t(okKey),
        cancelText: t(cancelKey),
        onConfirm: () => {
          clearOpen();
          onConfirm?.();
        },
        onCancel: clearOpen,
      });
    } catch (_) {
      clearOpen();
    }
  }

  function isLiveRoomActive() {
    return Boolean(liveRoomState && liveRoomState.code);
  }

  function isLocalPlayersTurn() {
    if (!isLiveRoomActive()) return true;
    if (!matchState || matchState.ended) return false;
    if (liveRoomState.status !== 'active') return false;
    if (liveRoomState.submitInFlight) return false;
    return Number(matchState.activeIndex) === Number(liveRoomState.seatIndex);
  }

  function getLiveParticipantId() {
    if (typeof global.FootyUI?.getOpenChallengeParticipantId === 'function') {
      try {
        const uiPid = global.FootyUI.getOpenChallengeParticipantId();
        if (typeof uiPid === 'string' && /^[a-zA-Z0-9_-]{6,64}$/.test(uiPid)) {
          return uiPid;
        }
      } catch (_) {}
    }
    try {
      const existing = global.localStorage?.getItem(LIVE_ROOM_PARTICIPANT_KEY);
      if (existing && /^[a-zA-Z0-9_-]{6,64}$/.test(existing)) return existing;
    } catch (_) {}
    if (_fallbackLiveParticipantId) return _fallbackLiveParticipantId;
    const generated =
      'p_' +
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
        : Math.random().toString(36).slice(2, 10) + Date.now().toString(36));
    try {
      global.localStorage?.setItem(LIVE_ROOM_PARTICIPANT_KEY, generated);
    } catch (_) {
      _fallbackLiveParticipantId = generated;
    }
    return generated;
  }

  function normalizeRoomCode(raw) {
    const cleaned = String(raw || '')
      .toUpperCase()
      .replace(/[\s-]+/g, '')
      .trim();
    if (cleaned.length !== 6) return '';
    for (let i = 0; i < cleaned.length; i++) {
      if (LIVE_ROOM_CODE_ALPHABET.indexOf(cleaned[i]) === -1) return '';
    }
    return cleaned;
  }

  function formatRoomCode(code) {
    const norm = normalizeRoomCode(code);
    if (!norm) return String(code || '').toUpperCase();
    return `${norm.slice(0, 3)}-${norm.slice(3)}`;
  }

  function getLiveRoomApiUrl() {
    if (typeof global.__FA_LIVE_ROOM_API_URL === 'string' && global.__FA_LIVE_ROOM_API_URL.trim()) {
      return global.__FA_LIVE_ROOM_API_URL.trim();
    }
    if (
      typeof global.__FA_OPEN_CHALLENGE_API_URL === 'string' &&
      global.__FA_OPEN_CHALLENGE_API_URL.trim()
    ) {
      return global.__FA_OPEN_CHALLENGE_API_URL.trim();
    }
    if (
      typeof global.FootyUI?.FEEDBACK_WEBHOOK_URL === 'string' &&
      global.FootyUI.FEEDBACK_WEBHOOK_URL.trim()
    ) {
      return global.FootyUI.FEEDBACK_WEBHOOK_URL.trim();
    }
    return LIVE_ROOM_DEFAULT_API_URL;
  }

  function buildLiveRoomUrl(code, gameId) {
    const norm = normalizeRoomCode(code);
    const gid = gameId || matchState?.gameId || activeAdapter?.gameId || 'top_transfers';
    const loc = global.location;
    if (loc && loc.href) {
      try {
        const parsed = new URL(loc.href);
        if (gameId && !parsed.pathname.includes(`${gid}.html`)) {
          const lang = getLang();
          const prefix = lang === 'es' ? '/es/games/' : lang === 'pt' ? '/pt/games/' : '/games/';
          parsed.pathname = `${prefix}${gid}.html`;
        }
        parsed.searchParams.delete('mode');
        parsed.searchParams.set('room', norm);
        parsed.hash = '';
        return parsed.toString();
      } catch (_) {}
    }
    const lang = getLang();
    const prefix = lang === 'es' ? '/es/games/' : lang === 'pt' ? '/pt/games/' : '/games/';
    return `https://playmaker.best${prefix}${gid}.html?room=${encodeURIComponent(norm)}`;
  }

  function updateUrlWithRoomCode(code) {
    if (typeof global.history?.replaceState !== 'function' || !global.location) return;
    try {
      const parsed = new URL(global.location.href);
      if (code) {
        parsed.searchParams.delete('mode');
        parsed.searchParams.set('room', normalizeRoomCode(code));
      } else {
        parsed.searchParams.delete('room');
      }
      global.history.replaceState(null, '', parsed.toString());
    } catch (_) {}
  }

  async function liveApiRequest(url, opts) {
    if (typeof global.FootyUI?.fetchGasJson === 'function') {
      return global.FootyUI.fetchGasJson(url, opts);
    }
    const fetchFn = global.fetch;
    if (typeof fetchFn !== 'function') {
      return { ok: false, status: 0, code: 'fetch_unavailable', message: 'Fetch unavailable' };
    }
    try {
      const init = { method: opts?.method || 'GET' };
      if (init.method === 'POST' && opts?.body !== undefined) {
        init.headers = { 'Content-Type': 'text/plain;charset=utf-8' };
        init.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
      }
      const res = await fetchFn(url, init);
      if (!res || !res.ok) {
        return { ok: false, status: Number(res?.status) || 0, code: 'http_error' };
      }
      const text =
        typeof res.text === 'function' ? await res.text() : JSON.stringify(await res.json());
      const data = JSON.parse(text);
      return { ok: true, status: Number(res.status) || 200, data };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        code: 'network_error',
        message: err?.message || 'Network error',
      };
    }
  }

  async function liveApiPost(payload) {
    return liveApiRequest(getLiveRoomApiUrl(), {
      method: 'POST',
      body: payload,
      timeoutMs: 10000,
      maxRetries: 1,
    });
  }

  async function liveApiGet(params) {
    const qs = Object.keys(params || {})
      .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')
      .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`)
      .join('&');
    return liveApiRequest(`${getLiveRoomApiUrl()}?${qs}`, {
      method: 'GET',
      timeoutMs: 8000,
      maxRetries: 0,
    });
  }

  function getGameDisplayName(gameId) {
    const lang = getLang();
    const found = SUPPORTED_GAMES.find((g) => g.id === gameId);
    return found ? found[lang] || found.en : gameId;
  }

  function syncRemoteControlLocks() {
    if (typeof document === 'undefined') return;
    const isRemote = isLiveRoomActive();
    const unlocked = !isRemote || isLocalPlayersTurn();
    const activePlayer = getActivePlayer();
    const waitingPlaceholder =
      isRemote && !unlocked && activePlayer ? t('liveWaitingFor', { name: activePlayer.name }) : '';

    const guessPanel = document.getElementById('fa-guess-panel');
    if (guessPanel) {
      guessPanel.classList?.toggle?.('fa-pnp-remote-locked', isRemote && !unlocked);
    }
    const input = document.getElementById('guess-input');
    if (input) {
      if (isRemote) {
        if (input.dataset && input.dataset.faOrigPlaceholder === undefined) {
          input.dataset.faOrigPlaceholder = input.placeholder || '';
        }
        input.disabled = !unlocked;
        if (!unlocked && waitingPlaceholder) {
          input.placeholder = waitingPlaceholder;
        } else if (input.dataset && input.dataset.faOrigPlaceholder !== undefined) {
          input.placeholder = input.dataset.faOrigPlaceholder;
        }
      } else {
        input.disabled = false;
        if (input.dataset && input.dataset.faOrigPlaceholder !== undefined) {
          input.placeholder = input.dataset.faOrigPlaceholder;
          delete input.dataset.faOrigPlaceholder;
        }
      }
    }
    const submitBtn = document.getElementById('submit-btn');
    if (submitBtn) submitBtn.disabled = isRemote ? !unlocked : false;

    const btnMore = document.getElementById('btn-more');
    const btnLess = document.getElementById('btn-less');
    if (btnMore) btnMore.disabled = isRemote ? !unlocked : false;
    if (btnLess) btnLess.disabled = isRemote ? !unlocked : false;

    if (typeof document.querySelectorAll === 'function') {
      const hintAndRevealBtns = document.querySelectorAll(
        '[id^="hint-btn-"], [id^="reveal-btn-"], #hint-btn, #reveal-btn, #skip-clue-btn, #skip-step-btn, #skip-btn, [data-hint-btn], .fa-hint-btn'
      );
      hintAndRevealBtns.forEach((btn) => {
        if (!btn) return;
        if (isRemote && !unlocked) {
          if (btn.dataset && btn.dataset.faRemotePrevDisabled === undefined) {
            btn.dataset.faRemotePrevDisabled = btn.disabled ? 'true' : 'false';
          }
          btn.disabled = true;
        } else if (btn.dataset && btn.dataset.faRemotePrevDisabled !== undefined) {
          btn.disabled = btn.dataset.faRemotePrevDisabled === 'true';
          delete btn.dataset.faRemotePrevDisabled;
        }
      });
    }
  }

  function stopLivePolling() {
    if (!liveRoomState) return;
    if (liveRoomState.pollTimer !== null && typeof clearTimeout === 'function') {
      clearTimeout(liveRoomState.pollTimer);
    }
    liveRoomState.pollTimer = null;
    if (liveRoomState.pollVisibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener?.('visibilitychange', liveRoomState.pollVisibilityHandler);
      liveRoomState.pollVisibilityHandler = null;
    }
  }

  function isResultModalOpen() {
    return (
      typeof document !== 'undefined' && Boolean(document.getElementById('fa-pnp-result-modal'))
    );
  }

  function getLivePollBaseIntervalMs() {
    return liveRoomState?.status === 'ended' ? LIVE_ENDED_POLL_INTERVAL_MS : LIVE_POLL_INTERVAL_MS;
  }

  function shouldPollLiveRoom() {
    if (!isLiveRoomActive()) return false;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
    if (liveRoomState.status === 'waiting') return true;
    if (liveRoomState.status === 'ended') return isResultModalOpen();
    if (!isLocalPlayersTurn()) return true;
    return false;
  }

  function scheduleLivePoll(delayMs) {
    if (!isLiveRoomActive()) return;
    if (liveRoomState.pollTimer !== null && typeof clearTimeout === 'function') {
      clearTimeout(liveRoomState.pollTimer);
      liveRoomState.pollTimer = null;
    }
    if (!shouldPollLiveRoom()) return;
    const baseInterval = getLivePollBaseIntervalMs();
    const wait = Number.isFinite(delayMs)
      ? delayMs
      : Math.max(baseInterval, liveRoomState.pollBackoffMs || baseInterval);
    if (typeof setTimeout === 'function') {
      liveRoomState.pollTimer = setTimeout(() => {
        if (liveRoomState) liveRoomState.pollTimer = null;
        pollLiveRoomOnce();
      }, wait);
    }
  }

  function startLivePolling() {
    if (!isLiveRoomActive()) return;
    if (!liveRoomState.pollVisibilityHandler && typeof document !== 'undefined') {
      liveRoomState.pollVisibilityHandler = () => {
        if (!isLiveRoomActive()) return;
        if (document.visibilityState === 'hidden') {
          if (liveRoomState.pollTimer !== null && typeof clearTimeout === 'function') {
            clearTimeout(liveRoomState.pollTimer);
            liveRoomState.pollTimer = null;
          }
        } else if (shouldPollLiveRoom()) {
          pollLiveRoomOnce();
        }
      };
      document.addEventListener?.('visibilitychange', liveRoomState.pollVisibilityHandler);
    }
    scheduleLivePoll(getLivePollBaseIntervalMs());
  }

  async function pollLiveRoomOnce() {
    if (!isLiveRoomActive() || liveRoomState.pollInFlight) return null;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return null;
    liveRoomState.pollInFlight = true;
    try {
      const res = await liveApiGet({
        action: 'get_live_room',
        code: liveRoomState.code,
        participantId: getLiveParticipantId(),
      });
      if (!isLiveRoomActive()) return null;
      if (!res.ok || !res.data || res.data.status === 'error' || res.data.code === 'rate_limited') {
        const baseInterval = getLivePollBaseIntervalMs();
        const nextBackoff = Math.min(
          LIVE_POLL_MAX_BACKOFF_MS,
          Math.max(baseInterval * 2, (liveRoomState.pollBackoffMs || baseInterval) * 2)
        );
        liveRoomState.pollBackoffMs = nextBackoff;
        liveRoomState.connectionState = 'reconnecting';
        updateLiveHudStatusText();
        scheduleLivePoll(nextBackoff);
        return null;
      }
      if (res.data.status === 'not_found') {
        stopLivePolling();
        toastInfo(t('liveRoomNotFound'));
        return null;
      }
      liveRoomState.connectionState = 'connected';
      const room = res.data.room;
      if (room) {
        await applyRemoteRoomSnapshot(room, { fromPoll: true });
      }
      const nextInterval = getLivePollBaseIntervalMs();
      liveRoomState.pollBackoffMs = nextInterval;
      scheduleLivePoll(nextInterval);
      return room || null;
    } finally {
      if (liveRoomState) liveRoomState.pollInFlight = false;
    }
  }

  function getLiveStatusText() {
    if (!liveRoomState) return '';
    if (liveRoomState.connectionState === 'reconnecting') {
      return t('liveStatusReconnecting');
    }
    if (liveRoomState.submitInFlight) {
      return t('liveStatusSyncing');
    }
    if (liveRoomState.status === 'waiting') {
      return t('liveStatusWaiting');
    }
    if (liveRoomState.status === 'ended' || matchState?.ended) {
      return t('liveStatusEnded');
    }
    return t('liveStatusActive');
  }

  function updateLiveHudStatusText() {
    if (typeof document === 'undefined' || !isLiveRoomActive()) return;
    const statusText = getLiveStatusText();
    const hudSyncEl = document.getElementById('fa-pnp-live-hud-sync');
    if (hudSyncEl && hudSyncEl.textContent !== statusText) {
      hudSyncEl.textContent = statusText;
    }
    const lobbyStatusEl = document.getElementById('fa-pnp-live-lobby-status');
    if (lobbyStatusEl && lobbyStatusEl.textContent !== statusText) {
      lobbyStatusEl.textContent = statusText;
    }
  }

  async function replaySingleRemoteMove(move) {
    if (!move || typeof document === 'undefined') return;
    if (move.kind !== 'guess' && move.kind !== 'reveal') return;
    const guessText = String(move.guessText || '').trim();
    if (move.kind === 'reveal') {
      if (typeof activeAdapter?.replayReveal === 'function') {
        isReplayingRemoteMove = true;
        if (matchState) matchState.activeIndex = Number(move.playerIndex) || 0;
        try {
          await activeAdapter.replayReveal(move);
        } finally {
          isReplayingRemoteMove = false;
          pendingReplayResolve = null;
        }
        return;
      }
      if (!guessText) return;
    }
    if (!guessText) return;
    if (
      move.kind === 'guess' &&
      !move.isCorrect &&
      matchState?.gameId !== 'club_connect' &&
      matchState?.gameId !== 'more_or_less' &&
      matchState?.gameId !== 'played_with'
    ) {
      return;
    }

    isReplayingRemoteMove = true;
    if (matchState) matchState.activeIndex = Number(move.playerIndex) || 0;
    try {
      const donePromise = new Promise((resolve) => {
        pendingReplayResolve = resolve;
        if (typeof setTimeout === 'function') {
          setTimeout(() => {
            if (pendingReplayResolve === resolve) {
              pendingReplayResolve = null;
              resolve();
            }
          }, 450);
        } else {
          pendingReplayResolve = null;
          resolve();
        }
      });

      if (matchState?.gameId === 'more_or_less') {
        const btnId = guessText.toLowerCase() === 'less' ? 'btn-less' : 'btn-more';
        const btn = document.getElementById(btnId);
        if (btn) {
          const prevDis = btn.disabled;
          btn.disabled = false;
          btn.click();
          btn.disabled = prevDis;
        }
      } else {
        const input = document.getElementById('guess-input');
        const submitBtn = document.getElementById('submit-btn');
        if (input && submitBtn) {
          const prevInDis = input.disabled;
          const prevBtnDis = submitBtn.disabled;
          input.disabled = false;
          submitBtn.disabled = false;
          input.value = guessText;
          submitBtn.click();
          input.disabled = prevInDis;
          submitBtn.disabled = prevBtnDis;
        }
      }
      await donePromise;
    } finally {
      isReplayingRemoteMove = false;
      pendingReplayResolve = null;
    }
  }

  async function ensurePuzzleLoadedForRoom(room) {
    if (!room || !activeAdapter) return null;
    const packSlug = String(room.packSlug || '').trim();
    const packIndex = Number(room.packIndex) || 0;
    if (packSlug) {
      try {
        return await loadLeaguePackPuzzle(packSlug, activeAdapter.gameId, packIndex);
      } catch (_) {
        toastInfo(t('packLoadErr'));
        return null;
      }
    }
    return null;
  }

  async function applyRemoteRoomSnapshot(room, opts) {
    if (!room || !isLiveRoomActive()) return;
    const prevStatus = liveRoomState.status;
    const prevRound = matchState ? matchState.roundNumber : 0;
    const prevVersion = Number(liveRoomState.turnVersion) || 0;
    const incomingVersion = Number(room.turnVersion) || 0;

    if (room.seatIndex >= 0) {
      liveRoomState.seatIndex = room.seatIndex;
    }
    liveRoomState.status = room.status;
    liveRoomState.roomSnapshot = room;

    if (room.status === 'waiting') {
      liveRoomState.turnVersion = incomingVersion;
      updateLiveHudStatusText();
      return;
    }

    // Waiting -> Active transition (Player 2 joined!)
    if (prevStatus === 'waiting' && (room.status === 'active' || room.status === 'ended')) {
      closeLiveWaitingLobby({ restoreFocus: false });
      const p2Name = room.players?.[1]?.name || t('p2Default');
      if (opts?.fromPoll) {
        toastInfo(t('liveOpponentJoined', { name: p2Name }));
      }
      if (!matchState) {
        const loaded = await ensurePuzzleLoadedForRoom(room);
        startMatch({
          p1Name: room.players?.[0]?.name || t('p1Default'),
          p2Name,
          livesPerPlayer: room.livesPerPlayer,
          shotClockSeconds: room.shotClockSeconds,
          packSlug: room.packSlug || '',
          loadedPuzzle: loaded,
          skipTrack: false,
        });
      }
    }

    // Rematch transition (roundNumber increased on remote)
    if (matchState && prevRound > 0 && Number(room.roundNumber) > prevRound) {
      const loaded = await ensurePuzzleLoadedForRoom(room);
      matchState.roundNumber = Number(room.roundNumber) || matchState.roundNumber + 1;
      matchState.startingIndex = Number(room.startingIndex) || 0;
      matchState.activeIndex = Number(room.activeIndex) || 0;
      matchState.ended = false;
      matchState.packSlug = room.packSlug || '';
      matchState.packIndex = Number(room.packIndex) || 0;
      matchState.packCount = Number(room.packCount) || 0;
      matchState.puzzleNum = Number(room.puzzleNum) || matchState.puzzleNum;
      matchState.puzzleLabel = room.puzzleLabel || matchState.puzzleLabel;
      if (matchState.packSlug) {
        matchState.playedKeys?.add?.(`league:${matchState.packSlug}:${matchState.packIndex}`);
      }
      matchState.slotOwners = Object.create(null);
      liveRoomState.lastAppliedVersion = 0;
      closeResultModal({ restoreFocus: false });
      restoreGuessPanelVisibility();
      resetVarStateForMatch();
      activeAdapter?.resetBoardForMatch?.(loaded ? loaded.puzzleData : null, {
        puzzleNum: matchState.puzzleNum,
        puzzleId: room.puzzleId || matchState.puzzleNum,
        livesPerPlayer: room.livesPerPlayer,
        isRematch: true,
      });
      if (opts?.fromPoll) {
        toastInfo(t('liveRematchSynced', { r: matchState.roundNumber }));
      }
    }

    if (!matchState) return;

    // Replay any unseen moves onto this browser's board
    const moves = Array.isArray(room.moves) ? room.moves : [];
    const lastApplied = Number(liveRoomState.lastAppliedVersion) || 0;
    const unseenMoves = moves.filter((m) => Number(m.version) > lastApplied);
    for (const mv of unseenMoves) {
      const isRemoteMove = Number(mv.playerIndex) !== Number(liveRoomState.seatIndex);
      if (isRemoteMove || opts?.isRejoin) {
        await replaySingleRemoteMove(mv);
        if (opts?.fromPoll && isRemoteMove) {
          if (mv.kind === 'timeout') {
            toastInfo(t('timeoutToast', { name: mv.playerName || '' }));
          } else if (mv.kind === 'guess' && mv.guessText) {
            toastInfo(
              t(mv.isCorrect ? 'liveCorrectGuessToast' : 'liveWrongGuessToast', {
                name: mv.playerName || '',
                guess: mv.guessText,
              })
            );
          }
        }
      }
      liveRoomState.lastAppliedVersion = Math.max(
        Number(liveRoomState.lastAppliedVersion) || 0,
        Number(mv.version) || 0
      );
    }

    // Authoritative state reconciliation from server snapshot
    liveRoomState.turnVersion = incomingVersion;
    matchState.activeIndex = Number(room.activeIndex) || 0;
    matchState.roundNumber = Number(room.roundNumber) || matchState.roundNumber;
    matchState.startingIndex = Number(room.startingIndex) || 0;
    if (room.series) {
      matchState.series = {
        p1Wins: Number(room.series.p1Wins) || 0,
        p2Wins: Number(room.series.p2Wins) || 0,
        draws: Number(room.series.draws) || 0,
      };
    }
    if (Array.isArray(room.players)) {
      for (let i = 0; i < 2; i++) {
        const rp = room.players[i];
        if (rp && matchState.players[i]) {
          matchState.players[i].name = rp.name || matchState.players[i].name;
          matchState.players[i].score = Number(rp.score) || 0;
          matchState.players[i].lives = Number(rp.lives) || 0;
          matchState.players[i].maxLives = Number(rp.maxLives) || matchState.livesPerPlayer;
          matchState.players[i].hintsUsed = Number(rp.hintsUsed) || 0;
          matchState.players[i].maxHints = Number(rp.maxHints) || HINTS_PER_PLAYER_PER_ROUND;
        }
      }
    }
    matchState.slotOwners = Object.create(null);
    if (room.slotOwners && typeof room.slotOwners === 'object') {
      Object.keys(room.slotOwners).forEach((sid) => {
        const owner = room.slotOwners[sid];
        if (owner) {
          matchState.slotOwners[String(sid)] = owner;
          activeAdapter?.tagSlot?.(isNaN(Number(sid)) ? sid : Number(sid), owner);
        }
      });
    }

    if (room.status === 'ended') {
      if (!matchState.ended) {
        onMatchEnd({ reason: room.endReason || 'completed', fromRemote: true });
      }
      if (isResultModalOpen()) {
        startLivePolling();
      } else {
        stopLivePolling();
      }
      return;
    }

    if (incomingVersion !== prevVersion || opts?.forceRender) {
      matchState.turnTimeRemaining = matchState.shotClockSeconds || 0;
      renderHud();
      syncRemoteControlLocks();
      if (isLocalPlayersTurn()) {
        startTurnTimer();
        focusMatchControl();
      } else {
        clearTurnTimer(false);
        startLivePolling();
      }
    } else {
      syncRemoteControlLocks();
    }
  }

  async function submitLiveTurnToServer(turnPayload) {
    if (!isLiveRoomActive() || !matchState) return null;
    liveRoomState.submitInFlight = true;
    clearTurnTimer(false);
    updateLiveHudStatusText();
    syncRemoteControlLocks();
    try {
      const res = await liveApiPost({
        type: 'submit_live_turn',
        code: liveRoomState.code,
        participantId: getLiveParticipantId(),
        expectedTurnVersion: Number(liveRoomState.turnVersion) || 0,
        ...turnPayload,
      });
      if (!isLiveRoomActive()) return null;
      if (!res.ok || !res.data) {
        toastInfo(t('liveNetworkErr'));
        liveRoomState.connectionState = 'reconnecting';
        startLivePolling();
        return null;
      }
      if (res.data.status === 'conflict' && res.data.room) {
        toastInfo(t('liveTurnConflict'));
        await applyRemoteRoomSnapshot(res.data.room, { forceRender: true });
        return res.data;
      }
      if (res.data.status === 'success' && res.data.room) {
        liveRoomState.lastAppliedVersion =
          Number(res.data.room.turnVersion) || liveRoomState.lastAppliedVersion;
        await applyRemoteRoomSnapshot(res.data.room, { forceRender: true });
        return res.data;
      }
      return res.data;
    } finally {
      if (liveRoomState) {
        liveRoomState.submitInFlight = false;
        updateLiveHudStatusText();
        syncRemoteControlLocks();
      }
    }
  }

  function closeLiveWaitingLobby(opts) {
    closeModal('live-lobby', opts);
  }

  function openLiveWaitingLobby(room) {
    if (typeof document === 'undefined' || !room) return;
    injectStyles();
    closeSetupModal({ restoreFocus: false });
    closeLiveWaitingLobby({ restoreFocus: false });

    const backdrop = createModalBackdrop('fa-pnp-live-lobby-modal', 'fa-pnp-live-lobby-title');
    const formattedCode = formatRoomCode(room.code);
    const shareUrl = buildLiveRoomUrl(room.code, room.gameId);
    const gameName = getGameDisplayName(room.gameId);
    const waText = t('liveWhatsappShare', { game: gameName, code: formattedCode, url: shareUrl });
    const waUrl = `https://wa.me/?text=${encodeURIComponent(waText)}`;
    const clockLabel =
      room.shotClockSeconds > 0
        ? t('shotClockSec', { n: room.shotClockSeconds })
        : t('shotClockOff');

    backdrop.innerHTML = `
      <div class="fa-pnp-dialog">
        <div class="fa-pnp-dialog-header" style="text-align:left;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <h2 id="fa-pnp-live-lobby-title" class="fa-pnp-dialog-title" style="margin:0;">${te('liveTitle')}</h2>
            <span class="fa-pnp-live-badge"><span class="fa-pnp-live-badge-dot" aria-hidden="true"></span>${te('liveBadge')}</span>
          </div>
          <p class="fa-pnp-dialog-subtitle" style="margin-top:6px;">${te('liveSubtitle')}</p>
        </div>
        <div class="fa-pnp-live-code-box">
          <span class="fa-pnp-live-code-label">${te('roomCodeLabel')}</span>
          <div class="fa-pnp-live-code-value" id="fa-pnp-live-code-display">${escapeHtml(formattedCode)}</div>
        </div>
        <div class="fa-pnp-live-share-row">
          <button type="button" id="fa-pnp-live-copy-btn" class="fa-pnp-live-copy-btn">📋 <span id="fa-pnp-live-copy-text">${te('copyLinkBtn')}</span></button>
          <a id="fa-pnp-live-wa-btn" class="fa-pnp-live-wa-btn" href="${escapeHtml(waUrl)}" target="_blank" rel="noopener noreferrer">💬 ${te('whatsappBtn')}</a>
        </div>
        <div class="fa-pnp-live-settings">
          <div class="fa-pnp-live-setting-row"><span>${te('liveModeLabel')}</span><strong>${escapeHtml(gameName)}</strong></div>
          <div class="fa-pnp-live-setting-row"><span>${te('liveLivesLabel')}</span><strong>${room.livesPerPlayer}</strong></div>
          <div class="fa-pnp-live-setting-row"><span>${te('liveShotClockLabel')}</span><strong>${escapeHtml(clockLabel)}</strong></div>
        </div>
        <div class="fa-pnp-live-status-bar" role="status" aria-live="polite">
          <span class="fa-pnp-live-badge-dot" aria-hidden="true"></span>
          <span id="fa-pnp-live-lobby-status">${te('liveStatusWaiting')}</span>
        </div>
        <div class="fa-pnp-live-join-section">
          <label class="fa-pnp-label" for="fa-pnp-lobby-join-input">${te('joinCodeLabel')}</label>
          <form id="fa-pnp-lobby-join-form" class="fa-pnp-live-join-row">
            <input id="fa-pnp-lobby-join-input" class="fa-pnp-input" type="text" maxlength="7" placeholder="${te('joinCodePlaceholder')}" autocomplete="off" />
            <button type="submit" id="fa-pnp-lobby-join-btn" class="fa-pnp-live-copy-btn" style="padding:8px 14px;">${te('joinRoomBtn')}</button>
          </form>
          <div id="fa-pnp-lobby-join-err" class="fa-pnp-live-error" style="display:none;" role="alert"></div>
        </div>
        <div class="fa-pnp-dialog-actions" style="margin-top:14px;">
          <button type="button" id="fa-pnp-live-cancel-btn" class="fa-pnp-btn-secondary">${te('liveLeaveRoom')}</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);

    const copyBtn = document.getElementById('fa-pnp-live-copy-btn');
    const copyText = document.getElementById('fa-pnp-live-copy-text');
    copyBtn?.addEventListener('click', () => {
      if (global.navigator?.clipboard?.writeText) {
        global.navigator.clipboard.writeText(shareUrl).catch(() => {});
      }
      if (copyText) {
        copyText.textContent = t('copiedBtn');
        setTimeout(() => {
          if (copyText) copyText.textContent = t('copyLinkBtn');
        }, 1600);
      }
    });

    document.getElementById('fa-pnp-lobby-join-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = document.getElementById('fa-pnp-lobby-join-input');
      const errEl = document.getElementById('fa-pnp-lobby-join-err');
      const nextCode = normalizeRoomCode(inp?.value);
      if (!nextCode) {
        if (errEl) {
          errEl.textContent = t('liveInvalidCode');
          errEl.style.display = 'block';
        }
        return;
      }
      if (errEl) errEl.style.display = 'none';
      const hostName = room.players?.[0]?.name || t('p1Default');
      const joinRes = await joinLiveRoom(nextCode, { playerName: hostName });
      if (joinRes?.error && errEl) {
        errEl.textContent = joinRes.error;
        errEl.style.display = 'block';
      }
    });

    document.getElementById('fa-pnp-live-cancel-btn')?.addEventListener('click', () => {
      exitToSolo();
    });

    openModalDialog('live-lobby', backdrop, copyBtn, null);
  }

  async function createLiveRoom(opts) {
    if (!activeAdapter) return { error: 'No active game adapter' };
    const cfg = opts || {};
    const playerName = sanitizePlayerName(cfg.playerName, t('p1Default'));
    const livesPerPlayer = Math.max(
      1,
      Number(cfg.livesPerPlayer) || activeAdapter.initialLives || 5
    );
    const shotClockSeconds = SHOT_CLOCK_OPTIONS.includes(Number(cfg.shotClockSeconds))
      ? Number(cfg.shotClockSeconds)
      : 0;
    const packSlug = String(cfg.packSlug || '').trim();
    const activeLeague = getActiveLeagueSession(activeAdapter.gameId);
    let loaded = cfg.loadedPuzzle || null;
    if (!loaded && packSlug) {
      const startIdx =
        activeLeague &&
        packSlug === activeLeague.slug &&
        Number.isFinite(Number(activeLeague.index))
          ? Number(activeLeague.index)
          : 0;
      try {
        loaded = await loadLeaguePackPuzzle(packSlug, activeAdapter.gameId, startIdx);
      } catch (_) {
        toastInfo(t('packLoadErr'));
      }
    }
    const initialPuzzleNum = Number(activeAdapter.getPuzzleNum?.()) || 1;
    const puzzleNum =
      loaded?.meta?.puzzleNum || Number(activeLeague?.puzzleNum) || initialPuzzleNum;
    const puzzleId = loaded?.meta?.puzzleId ?? activeLeague?.puzzleId ?? puzzleNum;
    const packIndex = loaded ? Number(loaded.meta?.packIndex) || 0 : 0;
    const packCount = loaded ? Number(loaded.meta?.packCount) || 0 : 0;
    const puzzleLabel = loaded?.meta?.label || `${t('dailyPuzzle')} #${puzzleNum}`;

    const res = await liveApiPost({
      type: 'create_live_room',
      participantId: getLiveParticipantId(),
      playerName,
      gameId: activeAdapter.gameId,
      livesPerPlayer,
      shotClockSeconds,
      packSlug: loaded ? packSlug : '',
      packIndex,
      packCount,
      puzzleNum,
      puzzleId: String(puzzleId),
      puzzleLabel,
    });
    if (!res.ok || !res.data || res.data.status !== 'success' || !res.data.room) {
      return { error: res.data?.message || t('liveNetworkErr') };
    }

    const room = res.data.room;
    stopLivePolling();
    liveRoomState = {
      code: room.code,
      seatIndex: 0,
      turnVersion: Number(room.turnVersion) || 0,
      lastAppliedVersion: 0,
      status: room.status,
      submitInFlight: false,
      pollInFlight: false,
      pollTimer: null,
      pollBackoffMs: LIVE_POLL_INTERVAL_MS,
      pollVisibilityHandler: null,
      connectionState: 'connected',
      roomSnapshot: room,
    };
    updateUrlWithRoomCode(room.code);
    openLiveWaitingLobby(room);
    startLivePolling();
    track('live_1v1_room_create', {
      game_id: activeAdapter.gameId,
      league_pack: room.packSlug || 'current',
      lives_per_player: livesPerPlayer,
      shot_clock_seconds: shotClockSeconds,
    });
    return { ok: true, room };
  }

  async function joinLiveRoom(rawCode, opts) {
    const code = normalizeRoomCode(rawCode);
    if (!code) return { error: t('liveInvalidCode') };
    const cfg = opts || {};
    const playerName = sanitizePlayerName(cfg.playerName, t('p2Default'));

    const res = await liveApiPost({
      type: 'join_live_room',
      code,
      participantId: getLiveParticipantId(),
      playerName,
    });
    if (!res.ok || !res.data) {
      return { error: t('liveNetworkErr') };
    }
    if (res.data.status === 'not_found' || res.data.code === 'room_not_found') {
      return { error: t('liveRoomNotFound') };
    }
    if (res.data.code === 'room_full') {
      return { error: t('liveRoomFull') };
    }
    if (res.data.status !== 'success' || !res.data.room) {
      return { error: res.data.message || t('liveNetworkErr') };
    }

    const room = res.data.room;
    if (activeAdapter && room.gameId && room.gameId !== activeAdapter.gameId) {
      const targetUrl = buildLiveRoomUrl(room.code, room.gameId);
      if (global.location) {
        if (typeof global.location.assign === 'function') global.location.assign(targetUrl);
        else global.location.href = targetUrl;
      }
      return { ok: true, redirected: true, room };
    }

    stopLivePolling();
    liveRoomState = {
      code: room.code,
      seatIndex: Number.isInteger(res.data.seatIndex) ? res.data.seatIndex : room.seatIndex,
      turnVersion: Number(room.turnVersion) || 0,
      lastAppliedVersion: 0,
      status: room.status,
      submitInFlight: false,
      pollInFlight: false,
      pollTimer: null,
      pollBackoffMs: LIVE_POLL_INTERVAL_MS,
      pollVisibilityHandler: null,
      connectionState: 'connected',
      roomSnapshot: room,
    };
    updateUrlWithRoomCode(room.code);
    closeSetupModal({ restoreFocus: false });
    closeLiveWaitingLobby({ restoreFocus: false });

    if (room.status === 'waiting') {
      openLiveWaitingLobby(room);
      startLivePolling();
      return { ok: true, room };
    }

    const loaded = await ensurePuzzleLoadedForRoom(room);
    startMatch({
      p1Name: room.players?.[0]?.name || t('p1Default'),
      p2Name: room.players?.[1]?.name || t('p2Default'),
      livesPerPlayer: room.livesPerPlayer,
      shotClockSeconds: room.shotClockSeconds,
      packSlug: room.packSlug || '',
      loadedPuzzle: loaded,
    });
    await applyRemoteRoomSnapshot(room, { isRejoin: true, forceRender: true });
    toastInfo(t('liveRoomJoined', { code: formatRoomCode(room.code) }));
    track('live_1v1_room_join', {
      game_id: room.gameId,
      extraDetails: `seat:${liveRoomState.seatIndex}`,
    });
    return { ok: true, room };
  }

  const NON_MODAL_OVERLAY_IDS = new Set(['fa-toast-container', 'fa-cookie-consent-banner']);
  const LEGACY_MODAL_IDS = [
    'fa-pnp-setup-modal',
    'fa-pnp-live-lobby-modal',
    'fa-pnp-result-modal',
    'how-to-play-modal',
    'result-modal',
    'fa-confirm-modal',
    'fa-settings-modal',
    'stats-modal',
    'fa-open-challenge-modal',
    'fa-feedback-modal',
  ];

  function isDialogElementVisible(el) {
    if (!el) return false;
    const footyDialog = global.FootyUI?.FootyDialog;
    const boundary = typeof document !== 'undefined' ? document.body || null : null;
    if (typeof footyDialog?.isElementVisible === 'function') {
      return Boolean(footyDialog.isElementVisible(el, boundary));
    }
    return isElementVisible(el, boundary);
  }

  function isAnyModalOpen() {
    if (global.FootyUI?.FootyDialog?.isOpen?.()) return true;
    if (typeof document === 'undefined') return false;
    if (typeof document.querySelectorAll === 'function') {
      const dialogs = document.querySelectorAll('[aria-modal="true"], [role="dialog"]');
      for (const el of dialogs) {
        if (
          !el ||
          NON_MODAL_OVERLAY_IDS.has(el.id) ||
          el.closest?.('#fa-toast-container, #fa-cookie-consent-banner')
        ) {
          continue;
        }
        if (isDialogElementVisible(el)) return true;
      }
    }
    for (const id of LEGACY_MODAL_IDS) {
      const el = document.getElementById(id);
      if (el && isDialogElementVisible(el)) return true;
    }
    return false;
  }

  function isTimerPaused() {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return true;
    if (isLiveRoomActive() && (liveRoomState.submitInFlight || !isLocalPlayersTurn())) return true;
    return isAnyModalOpen();
  }

  function clearTurnTimer(detachVisibility) {
    if (shotClockInterval !== null && typeof clearInterval === 'function') {
      clearInterval(shotClockInterval);
    }
    shotClockInterval = null;
    if (detachVisibility) {
      if (visibilityHandler && typeof document !== 'undefined') {
        document.removeEventListener?.('visibilitychange', visibilityHandler);
        visibilityHandler = null;
      }
      if (dialogChangeHandler && typeof global !== 'undefined') {
        global.removeEventListener?.('footy:dialog-change', dialogChangeHandler);
        dialogChangeHandler = null;
      }
    }
  }

  function updateTimerBadge() {
    if (!matchState || typeof document === 'undefined') return;
    const sec = Math.max(0, Number(matchState.turnTimeRemaining) || 0);
    const paused = isTimerPaused();
    const text = paused ? `⏸ ${sec}s` : `⏱ ${sec}s`;
    const urgent = !paused && sec <= SHOT_CLOCK_URGENT_SEC;
    const badges = [
      document.getElementById('fa-pnp-timer-badge'),
      document.getElementById('fa-pnp-sticky-timer'),
    ];
    for (const badge of badges) {
      if (!badge) continue;
      badge.textContent = text;
      badge.setAttribute('data-seconds', String(sec));
      badge.setAttribute('data-paused', paused ? 'true' : 'false');
      badge.classList?.toggle?.('is-paused', paused);
      badge.classList?.toggle?.('is-urgent', urgent);
    }
  }

  function announceTimerThreshold(sec) {
    const msg = t('timerAria', { n: sec });
    if (typeof document !== 'undefined') {
      const sr = document.getElementById('fa-pnp-timer-sr');
      if (sr) sr.textContent = msg;
    }
    if (global.FootyUI?.announce) {
      global.FootyUI.announce(msg);
    }
  }

  function onTurnTimeout() {
    clearTurnTimer(false);
    if (!isActive() || matchState.ended) return;
    if (isLiveRoomActive()) {
      if (!isLocalPlayersTurn()) return;
      const activePlayer = matchState.players[matchState.activeIndex];
      global.FootyUI?.playSfx?.('wrong');
      if (activePlayer) toastInfo(t('timeoutToast', { name: activePlayer.name }));
      submitLiveTurnToServer({ kind: 'timeout' });
      return;
    }
    const activePlayer = matchState.players[matchState.activeIndex];
    if (!activePlayer) return;
    activePlayer.lives = Math.max(0, activePlayer.lives - 1);
    track('pass_and_play_turn_timeout', {
      game_id: matchState.gameId,
      league_pack: matchState.packSlug || 'current',
      round_number: matchState.roundNumber,
      shot_clock_seconds: matchState.shotClockSeconds || 0,
      lives: activePlayer.lives,
    });
    global.FootyUI?.playSfx?.('wrong');
    toastInfo(t('timeoutToast', { name: activePlayer.name }));
    const bothOut = matchState.players.every((p) => p.lives <= 0);
    if (bothOut) {
      onMatchEnd({ reason: 'timeout' });
    } else {
      onTurnAdvance();
    }
  }

  function onTimerTick() {
    if (!isActive() || matchState.ended || !(matchState.shotClockSeconds > 0)) {
      clearTurnTimer(true);
      return;
    }
    if (isTimerPaused()) {
      updateTimerBadge();
      return;
    }
    matchState.turnTimeRemaining = Math.max(0, (Number(matchState.turnTimeRemaining) || 0) - 1);
    updateTimerBadge();
    if (SHOT_CLOCK_ANNOUNCE_THRESHOLDS.includes(matchState.turnTimeRemaining)) {
      announceTimerThreshold(matchState.turnTimeRemaining);
    }
    if (matchState.turnTimeRemaining <= 0) {
      onTurnTimeout();
    }
  }

  function startTurnTimer() {
    clearTurnTimer(false);
    if (!isActive() || matchState.ended || !(matchState.shotClockSeconds > 0)) return;
    matchState.turnTimeRemaining = matchState.shotClockSeconds;
    updateTimerBadge();
    if (!visibilityHandler && typeof document !== 'undefined') {
      visibilityHandler = () => {
        if (matchState && matchState.active && !matchState.ended) {
          updateTimerBadge();
        }
      };
      document.addEventListener?.('visibilitychange', visibilityHandler);
    }
    if (!dialogChangeHandler && typeof global !== 'undefined') {
      dialogChangeHandler = () => {
        if (matchState && matchState.active && !matchState.ended) {
          updateTimerBadge();
        }
      };
      global.addEventListener?.('footy:dialog-change', dialogChangeHandler);
    }
    if (typeof setInterval === 'function') {
      shotClockInterval = setInterval(onTimerTick, 1000);
    }
  }

  function isActive() {
    return Boolean(matchState && matchState.active);
  }

  function getActivePlayer() {
    if (!matchState) return null;
    const p = matchState.players[matchState.activeIndex];
    const style = PLAYER_STYLES[matchState.activeIndex] || PLAYER_STYLES[0];
    return p ? { ...p, ...style } : null;
  }

  function getOwner(slotId) {
    if (!matchState) return null;
    return matchState.slotOwners[String(slotId)] || null;
  }

  function createOwnerBadgeElement(owner) {
    if (!owner || typeof document === 'undefined') return null;
    const span = document.createElement('span');
    const st = PLAYER_STYLES[owner.index] || PLAYER_STYLES[0];
    span.className = `fa-pnp-owner-badge ${st.cls}`;
    span.setAttribute('data-pnp-owner', String(owner.index));
    span.textContent = owner.name;
    return span;
  }

  function renderOwnerBadgeHtml(owner) {
    if (!owner) return '';
    const st = PLAYER_STYLES[owner.index] || PLAYER_STYLES[0];
    return `<span class="fa-pnp-owner-badge ${st.cls}" data-pnp-owner="${owner.index}">${escapeHtml(owner.name)}</span>`;
  }

  function resetHiddenSoloNodes() {
    hiddenSoloNodes.forEach(({ el, prevDisplay }) => {
      if (el) el.style.display = prevDisplay || '';
    });
    hiddenSoloNodes = [];
  }

  function setTriggerActive(active) {
    const triggerBtn = document.getElementById('pnp-trigger-btn');
    if (!triggerBtn) return;
    triggerBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    triggerBtn.classList.toggle('fa-pnp-trigger-active', active);
  }

  function hideSoloControls() {
    resetHiddenSoloNodes();
    if (typeof document === 'undefined') return;
    const hideEl = (el) => {
      if (!el) return;
      hiddenSoloNodes.push({ el, prevDisplay: el.style.display });
      el.style.display = 'none';
    };
    hideEl(
      document.getElementById('fa-lives-bar') ||
        document.getElementById('status-hud')?.querySelector?.('[data-fa-heart]')
    );
    hideEl(document.getElementById('fa-league-mode-bar'));
    hideEl(document.getElementById('fa-oc-lobby-btn'));
    hideEl(document.getElementById('fa-game-matchday-pill'));
    hideEl(document.getElementById('give-up-btn'));
    hideEl(document.getElementById('pnp-trigger-btn'));
    setTriggerActive(true);
  }

  function restoreGuessPanelVisibility() {
    if (typeof document === 'undefined') return;
    const gp = document.getElementById('fa-guess-panel');
    if (gp) gp.style.display = '';
  }

  function restoreSoloControls() {
    resetHiddenSoloNodes();
    restoreGuessPanelVisibility();
    if (typeof document === 'undefined') return;
    const promptEl =
      document.getElementById('active-step-label') ||
      document.querySelector?.('#fa-guess-panel label') ||
      document.getElementById('comparison-prompt');
    if (promptEl && originalPromptText !== null) {
      promptEl.textContent = originalPromptText;
      originalPromptText = null;
    }
    setTriggerActive(false);
  }

  function updatePromptLabel() {
    if (!matchState || typeof document === 'undefined') return;
    const active = getActivePlayer();
    if (!active) return;
    const promptEl =
      document.getElementById('active-step-label') ||
      document.querySelector?.('#fa-guess-panel label') ||
      document.getElementById('comparison-prompt');
    if (!promptEl) return;
    if (originalPromptText === null) {
      originalPromptText = promptEl.textContent;
    }
    const basePrompt =
      activeAdapter?.gameId === 'more_or_less'
        ? t('promptMoreOrLess')
        : promptEl.id === 'active-step-label'
          ? String(promptEl.textContent || originalPromptText || t('promptSuffix')).replace(
              new RegExp(
                `^(?:${matchState.players.map((p) => p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\s*—\\s*`,
                'i'
              ),
              ''
            )
          : originalPromptText || t('promptSuffix');
    promptEl.textContent = `${active.name.toUpperCase()} — ${
      promptEl.id === 'active-step-label' ? basePrompt : basePrompt.replace(/^[^—]+—\s*/, '')
    }`;
  }

  function supportsHints() {
    if (!matchState) return false;
    if (activeAdapter && activeAdapter.supportsHints === false) return false;
    return matchState.gameId !== 'more_or_less';
  }

  function getHintsRemaining(playerIndex) {
    if (!matchState) return 0;
    const idx = playerIndex !== undefined ? playerIndex : matchState.activeIndex;
    const p = matchState.players[idx];
    if (!p) return 0;
    const max = Number.isFinite(p.maxHints) ? p.maxHints : HINTS_PER_PLAYER_PER_ROUND;
    const used = Number.isFinite(p.hintsUsed) ? p.hintsUsed : 0;
    return Math.max(0, max - used);
  }

  function canUseHint(playerIndex) {
    if (!isActive()) return true;
    if (matchState.ended) return false;
    if (isLiveRoomActive() && !isLocalPlayersTurn()) return false;
    return getHintsRemaining(playerIndex) > 0;
  }

  function consumeHint(opts) {
    if (!isActive()) return { allowed: true, pnp: false };
    if (matchState.ended) return { allowed: false, remaining: 0, pnp: true };
    if (isLiveRoomActive() && !isLocalPlayersTurn()) {
      return { allowed: false, remaining: getHintsRemaining(), pnp: true };
    }
    const activePlayer = matchState.players[matchState.activeIndex];
    if (!activePlayer) return { allowed: false, remaining: 0, pnp: true };
    const max = Number.isFinite(activePlayer.maxHints)
      ? activePlayer.maxHints
      : HINTS_PER_PLAYER_PER_ROUND;
    const used = Number.isFinite(activePlayer.hintsUsed) ? activePlayer.hintsUsed : 0;
    const allowed = used < max;
    if (!allowed) {
      if (!opts?.silent) toastInfo(t('hintLimitReached', { name: activePlayer.name }));
    } else {
      activePlayer.hintsUsed = used + 1;
      renderHud();
      if (isLiveRoomActive() && !isReplayingRemoteMove) {
        submitLiveTurnToServer({ kind: 'hint' });
      }
    }
    const nextUsed = allowed ? activePlayer.hintsUsed : used;
    return {
      allowed,
      remaining: allowed ? Math.max(0, max - nextUsed) : 0,
      used: nextUsed,
      max,
      playerIndex: activePlayer.index,
      pnp: true,
    };
  }

  function buildHintPillHtml(player, idx) {
    if (!supportsHints()) return '';
    const max = Number.isFinite(player.maxHints) ? player.maxHints : HINTS_PER_PLAYER_PER_ROUND;
    const used = Number.isFinite(player.hintsUsed) ? player.hintsUsed : 0;
    const rem = Math.max(0, max - used);
    const aria = rem > 0 ? t('hintAriaAvail', { n: rem }) : t('hintAriaUsed');
    const cls = rem > 0 ? 'fa-pnp-hint-pill' : 'fa-pnp-hint-pill is-used';
    return `<span class="${cls}" id="fa-pnp-hint-${idx}" data-pnp-hints-remaining="${rem}" title="${escapeHtml(aria)}"><span aria-hidden="true">${escapeHtml(t('hintBadge', { rem, max }))}</span><span class="fa-sr-only fa-pnp-sr-only">${escapeHtml(aria)}</span></span>`;
  }

  function buildHeartsHtml(lives, maxLives) {
    const cap = Math.max(lives, maxLives || 5);
    const items = [];
    for (let i = 0; i < cap; i++) {
      const lost = i >= lives ? ' fa-pnp-heart-lost' : '';
      items.push(`<span class="fa-pnp-heart${lost}" aria-hidden="true">♥</span>`);
    }
    return `<div class="fa-pnp-hearts" role="img" aria-label="${escapeHtml(t('heartsAria', { n: lives }))}">${items.join('')}</div>`;
  }

  function getTurnPillText(player, isTurn) {
    if (player.lives <= 0) return t('out');
    if (!isTurn) return t('waiting');
    if (isLiveRoomActive() && Number(player.index) === Number(liveRoomState.seatIndex)) {
      return t('liveYourTurn');
    }
    const lang = getLang();
    return lang === 'es' || lang === 'pt'
      ? `${t('turnPrefix')}${player.name.toUpperCase()}`
      : `${player.name.toUpperCase()}${t('turnSuffix')}`;
  }

  function buildTimerBadgeHtml(isActiveTile, id = 'fa-pnp-timer-badge') {
    if (!isActiveTile || !matchState || matchState.ended || !(matchState.shotClockSeconds > 0)) {
      return '';
    }
    const sec = Math.max(
      0,
      Number.isFinite(matchState.turnTimeRemaining)
        ? matchState.turnTimeRemaining
        : matchState.shotClockSeconds
    );
    const paused = isTimerPaused();
    const urgentCls = !paused && sec <= SHOT_CLOCK_URGENT_SEC ? ' is-urgent' : '';
    const pausedCls = paused ? ' is-paused' : '';
    const icon = paused ? '⏸' : '⏱';
    return `<span class="fa-pnp-timer-pill${urgentCls}${pausedCls}" id="${id}" data-seconds="${sec}" data-paused="${paused ? 'true' : 'false'}" aria-live="off" aria-hidden="true">${icon} ${sec}s</span>`;
  }

  function buildSeriesBadgeHtml() {
    if (!matchState || !matchState.series) return '';
    const { p1Wins, p2Wins, draws } = matchState.series;
    const total = p1Wins + p2Wins + draws;
    if (total === 0 && matchState.roundNumber <= 1) return '';
    const label = t(draws > 0 ? 'seriesBadgeDraws' : 'seriesBadge', {
      p1: p1Wins,
      p2: p2Wins,
      d: draws,
    });
    return `<span class="fa-pnp-series-pill" id="fa-pnp-series-badge">${escapeHtml(label)}</span>`;
  }

  function formatTiebreakerLabel(tiebreaker) {
    if (tiebreaker === 'lives') return t('tiebreakerLives');
    if (tiebreaker === 'hints') return t('tiebreakerHints');
    return '';
  }

  function isMobileStickyViewport() {
    return typeof global.innerWidth !== 'number' || global.innerWidth <= 639;
  }

  function getStickyStripHeight(strip) {
    const measured = strip && typeof strip.offsetHeight === 'number' ? strip.offsetHeight : 0;
    if (measured > 0) return measured;
    return 44;
  }

  function syncStickyOffsetDataset(strip) {
    if (typeof document === 'undefined' || !document.documentElement?.dataset) return;
    const ds = document.documentElement.dataset;
    if (strip && isMobileStickyViewport()) {
      const h = String(getStickyStripHeight(strip));
      ds.pnpSticky = h;
      if (stickyStripVisible) {
        ds.pnpStickyOffset = h;
      } else {
        delete ds.pnpStickyOffset;
      }
    } else {
      delete ds.pnpStickyOffset;
      delete ds.pnpSticky;
    }
  }

  function setStickyStripVisible(visible) {
    stickyStripVisible = Boolean(visible);
    if (typeof document === 'undefined') return;
    const strip = document.getElementById('fa-pnp-sticky-strip');
    if (strip) {
      const show = stickyStripVisible && isMobileStickyViewport();
      strip.classList?.toggle?.('is-visible', show);
      if (show) {
        strip.removeAttribute?.('hidden');
        strip.setAttribute?.('aria-hidden', 'false');
      } else {
        strip.setAttribute?.('hidden', '');
        strip.setAttribute?.('aria-hidden', 'true');
      }
      syncStickyOffsetDataset(strip);
    } else {
      syncStickyOffsetDataset(null);
    }
  }

  function disconnectStickyStripObserver() {
    if (stickyStripObserver) {
      try {
        stickyStripObserver.disconnect?.();
      } catch (_) {}
      stickyStripObserver = null;
    }
    stickyStripObservedTarget = null;
    if (stickyStripScrollHandler && typeof global !== 'undefined') {
      global.removeEventListener?.('scroll', stickyStripScrollHandler);
      stickyStripScrollHandler = null;
    }
    if (stickyStripResizeHandler && typeof global !== 'undefined') {
      global.removeEventListener?.('resize', stickyStripResizeHandler);
      stickyStripResizeHandler = null;
    }
  }

  function removeStickyStrip() {
    disconnectStickyStripObserver();
    stickyStripVisible = false;
    removeModal('fa-pnp-sticky-strip');
    if (typeof document !== 'undefined' && document.documentElement?.dataset) {
      delete document.documentElement.dataset.pnpStickyOffset;
      delete document.documentElement.dataset.pnpSticky;
    }
  }

  function scrollToPnpHud() {
    if (typeof document === 'undefined') return;
    const hudEl = document.getElementById('fa-pnp-hud');
    const reduced = Boolean(global.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    const behavior = reduced ? 'auto' : 'smooth';
    if (
      hudEl &&
      typeof hudEl.getBoundingClientRect === 'function' &&
      typeof global.scrollTo === 'function'
    ) {
      const rect = hudEl.getBoundingClientRect();
      const targetTop = Math.max(0, Math.round((global.scrollY || 0) + rect.top - 64));
      global.scrollTo({ top: targetTop, behavior });
      return;
    }
    if (hudEl && typeof hudEl.scrollIntoView === 'function') {
      hudEl.scrollIntoView({ behavior, block: 'start' });
      return;
    }
    if (typeof global.scrollTo === 'function') {
      global.scrollTo({ top: 0, behavior });
    }
  }

  function bindStickyStripObserver(hud) {
    if (typeof document === 'undefined' || !hud) return;
    const board = hud.querySelector?.('.fa-pnp-board') || hud;
    if (!board || stickyStripObservedTarget === board) return;
    disconnectStickyStripObserver();
    stickyStripObservedTarget = board;

    const evaluateFromRect = () => {
      if (!matchState || matchState.ended) {
        removeStickyStrip();
        return;
      }
      if (typeof board.getBoundingClientRect === 'function') {
        const rect = board.getBoundingClientRect();
        if (rect && Number.isFinite(rect.top)) {
          setStickyStripVisible(rect.top < 56);
        }
      }
    };

    const IO =
      typeof global.IntersectionObserver === 'function'
        ? global.IntersectionObserver
        : typeof IntersectionObserver === 'function'
          ? IntersectionObserver
          : null;

    if (IO) {
      try {
        stickyStripObserver = new IO(
          (entries) => {
            if (!matchState || matchState.ended) {
              removeStickyStrip();
              return;
            }
            const entry = entries && entries.length ? entries[entries.length - 1] : null;
            if (!entry) return;
            const rect = entry.boundingClientRect;
            const hasTop = rect && Number.isFinite(rect.top);
            const hiddenBehindHeader = hasTop ? rect.top < 56 : !entry.isIntersecting;
            setStickyStripVisible(hiddenBehindHeader);
          },
          { rootMargin: '-56px 0px 0px 0px', threshold: [0, 0.99, 1] }
        );
        stickyStripObserver.observe?.(board);
      } catch (_) {
        stickyStripObserver = null;
      }
    }

    if (!stickyStripObserver && typeof global.addEventListener === 'function') {
      stickyStripScrollHandler = evaluateFromRect;
      global.addEventListener('scroll', stickyStripScrollHandler, { passive: true });
      evaluateFromRect();
    }

    if (typeof global.addEventListener === 'function') {
      stickyStripResizeHandler = () => {
        const strip = document.getElementById('fa-pnp-sticky-strip');
        if (!strip) return;
        if (strip.dataset) strip.dataset.pnpStripHeight = String(getStickyStripHeight(strip));
        setStickyStripVisible(stickyStripVisible);
      };
      global.addEventListener('resize', stickyStripResizeHandler, { passive: true });
    }
  }

  function renderStickyStrip(hud) {
    if (typeof document === 'undefined' || !matchState || matchState.ended) {
      removeStickyStrip();
      return;
    }
    const activeIdx = Number(matchState.activeIndex) || 0;
    const activePlayer = matchState.players?.[activeIdx];
    if (!activePlayer) {
      removeStickyStrip();
      return;
    }
    let strip = document.getElementById('fa-pnp-sticky-strip');
    if (!strip) {
      strip = document.createElement('button');
      strip.id = 'fa-pnp-sticky-strip';
      strip.type = 'button';
      strip.className = 'fa-pnp-sticky-strip';
      strip.setAttribute('hidden', '');
      strip.setAttribute('aria-hidden', 'true');
      strip.addEventListener('click', scrollToPnpHud);
      if (document.body) {
        document.body.appendChild(strip);
      }
    }
    syncStickyOffsetDataset(strip);
    const isP2 = activeIdx === 1;
    strip.classList?.toggle?.('is-active-p1', !isP2);
    strip.classList?.toggle?.('is-active-p2', isP2);
    strip.setAttribute('data-pnp-active-index', String(activeIdx));
    const turnLabel = getTurnPillText(activePlayer, true);
    const livesAria = t('heartsAria', { n: activePlayer.lives });
    strip.setAttribute(
      'aria-label',
      `${turnLabel} · ${activePlayer.score} · ${livesAria} — ${t('stickyHudAria')}`
    );
    strip.innerHTML = `
    <span class="fa-pnp-sticky-left">
      <span class="fa-pnp-sticky-dot" aria-hidden="true"></span>
      <span class="fa-pnp-sticky-name" id="fa-pnp-sticky-name">${escapeHtml(activePlayer.name)}</span>
    </span>
    <span class="fa-pnp-sticky-right">
      <span class="fa-pnp-sticky-score" id="fa-pnp-sticky-score" aria-hidden="true">${activePlayer.score}</span>
      <span class="fa-pnp-sticky-lives" id="fa-pnp-sticky-lives" aria-hidden="true"><span class="fa-pnp-heart">♥</span>${activePlayer.lives}</span>
      <span class="fa-pnp-slot" id="fa-pnp-sticky-timer-slot">${buildTimerBadgeHtml(true, 'fa-pnp-sticky-timer')}</span>
      <span class="fa-pnp-sticky-chevron" aria-hidden="true">▲</span>
    </span>
  `;
    bindStickyStripObserver(hud);
    setStickyStripVisible(stickyStripVisible);
  }

  function renderHud() {
    if (!matchState || typeof document === 'undefined') return;
    let hud = document.getElementById('fa-pnp-hud');
    if (!hud) {
      hud = document.createElement('section');
      hud.id = 'fa-pnp-hud';
      hud.className = 'fa-pnp-hud';
      hud.setAttribute('aria-label', t('badge'));
      let anchor = null;
      if (activeAdapter?.anchorSelector && typeof document.querySelector === 'function') {
        try {
          anchor = document.querySelector(activeAdapter.anchorSelector);
        } catch (_) {
          anchor = null;
        }
      }
      if (!anchor) {
        anchor =
          document.getElementById('fa-guess-panel') ||
          document.getElementById('arena-section') ||
          document.querySelector?.('main');
      }
      if (anchor && String(anchor.tagName || '').toUpperCase() === 'MAIN') {
        anchor.insertBefore(hud, anchor.firstChild || anchor.children?.[0] || null);
      } else if (anchor && anchor.parentNode) {
        anchor.parentNode.insertBefore(hud, anchor);
      } else if (document.body) {
        document.body.appendChild(hud);
      }
    }

    const packLabel = matchState.puzzleLabel || `${t('dailyPuzzle')} #${matchState.puzzleNum || 1}`;
    const players = matchState.players.map((player, idx) => ({
      idx,
      player,
      active: !matchState.ended && matchState.activeIndex === idx,
    }));

    const tileClass = (idx, active, player) => {
      const parts = ['fa-pnp-tile'];
      if (player.lives <= 0) parts.push('is-out', 'is-waiting');
      else if (active) parts.push(idx === 0 ? 'is-active-p1' : 'is-active-p2');
      else parts.push('is-waiting');
      return parts.join(' ');
    };

    const buildTileHtml = ({ idx, player, active }) => `
        <div class="${tileClass(idx, active, player)}" id="fa-pnp-tile-${idx}" data-pnp-active="${active ? 'true' : 'false'}">
          <div class="fa-pnp-tile-top">
            <span class="fa-pnp-tile-ident">
              <span class="fa-pnp-turn-pill" id="fa-pnp-turn-${idx}">${escapeHtml(getTurnPillText(player, active))}</span>
              <span class="fa-pnp-name" id="fa-pnp-name-${idx}">${escapeHtml(player.name)}</span>
            </span>
            <span class="fa-pnp-score" id="fa-pnp-score-${idx}">${player.score}</span>
          </div>
          <div class="fa-pnp-tile-bottom">
            <div class="fa-pnp-tile-stats">
              <span class="fa-pnp-slot" id="fa-pnp-hearts-slot-${idx}">${buildHeartsHtml(player.lives, player.maxLives)}</span>
              <span class="fa-pnp-slot" id="fa-pnp-hint-slot-${idx}">${buildHintPillHtml(player, idx)}</span>
            </div>
            <span class="fa-pnp-slot" id="fa-pnp-timer-slot-${idx}">${buildTimerBadgeHtml(active)}</span>
          </div>
        </div>`;

    const isEnded = Boolean(matchState.ended);
    const endBtnAction = isEnded ? 'view-results' : 'end-match';
    const endBtnClass = isEnded ? 'fa-pnp-link-btn is-view-results' : 'fa-pnp-link-btn';
    const endBtnLabel = t(isEnded ? 'viewResults' : 'endMatch');

    const getLiveHudViewModel = () => {
      if (!isLiveRoomActive()) return null;
      const formattedCode = formatRoomCode(liveRoomState.code);
      const shareUrl = buildLiveRoomUrl(liveRoomState.code, matchState.gameId);
      const gameName = getGameDisplayName(matchState.gameId);
      const waText = t('liveWhatsappShare', { game: gameName, code: formattedCode, url: shareUrl });
      const waUrl = `https://wa.me/?text=${encodeURIComponent(waText)}`;
      const syncLabel = getLiveStatusText();
      const myTurn = isLocalPlayersTurn();
      const activePlayer = getActivePlayer();
      const bannerText = matchState.ended
        ? t('liveStatusEnded')
        : myTurn
          ? `${t('liveYourTurn')} · ${activePlayer?.name || ''}`
          : t('liveWaitingFor', { name: activePlayer?.name || '' });
      const bannerCls = `fa-pnp-live-turn-banner${myTurn && !matchState.ended ? ` is-your-turn is-seat-${liveRoomState.seatIndex}` : ''}`;
      return { formattedCode, waUrl, syncLabel, bannerText, bannerCls };
    };

    const buildLiveHudStripHtml = () => {
      const vm = getLiveHudViewModel();
      if (!vm) return '';
      return `
      <div class="fa-pnp-live-hud-strip" id="fa-pnp-live-hud-strip">
        <div class="fa-pnp-live-hud-left">
          <span class="fa-pnp-live-badge"><span class="fa-pnp-live-badge-dot" aria-hidden="true"></span>${te('liveBadge')}</span>
          <span class="fa-pnp-live-hud-code" id="fa-pnp-live-hud-code">${escapeHtml(vm.formattedCode)}</span>
          <span class="fa-pnp-live-hud-sync" id="fa-pnp-live-hud-sync" role="status" aria-live="polite">${escapeHtml(vm.syncLabel)}</span>
        </div>
        <div class="fa-pnp-live-hud-actions">
          <button type="button" id="fa-pnp-live-hud-copy" class="fa-pnp-live-mini-btn">${te('copyLinkBtn')}</button>
          <a id="fa-pnp-live-hud-wa" class="fa-pnp-live-mini-btn is-wa" href="${escapeHtml(vm.waUrl)}" target="_blank" rel="noopener noreferrer">${te('whatsappBtn')}</a>
        </div>
      </div>
      <div class="${vm.bannerCls}" id="fa-pnp-live-turn-banner" role="status" aria-live="polite">${escapeHtml(vm.bannerText)}</div>
    `;
    };

    const buildHudHtml = () => `
      <div id="fa-pnp-live-hud-slot">${buildLiveHudStripHtml()}</div>
      <div class="fa-pnp-meta-bar">
        <div class="fa-pnp-meta-left">
          <span class="fa-pnp-pack-pill" id="fa-pnp-pack-badge">
            <span class="fa-pnp-live-dot" aria-hidden="true"></span>
            <span id="fa-pnp-pack-label">${escapeHtml(packLabel)}</span>
          </span>
          <span class="fa-pnp-slot" id="fa-pnp-series-slot">${buildSeriesBadgeHtml()}</span>
        </div>
        <div class="fa-pnp-meta-actions">
          <button type="button" id="fa-pnp-end-btn" class="${endBtnClass}" data-pnp-action="${endBtnAction}">${escapeHtml(endBtnLabel)}</button>
          <button type="button" id="fa-pnp-exit-btn" class="fa-pnp-link-btn">${te(isLiveRoomActive() ? 'liveLeaveRoom' : 'soloExit')}</button>
        </div>
      </div>
      <span id="fa-pnp-timer-sr" class="fa-pnp-sr-only" aria-live="polite" aria-atomic="true"></span>
      <div class="fa-pnp-board">${players.map(buildTileHtml).join('')}</div>
    `;

    const bindLiveHudCopy = () => {
      if (!isLiveRoomActive()) return;
      const copyBtn = q('#fa-pnp-live-hud-copy');
      if (copyBtn && !copyBtn._faBound) {
        copyBtn._faBound = true;
        copyBtn.addEventListener('click', () => {
          const shareUrl = buildLiveRoomUrl(liveRoomState.code, matchState.gameId);
          if (global.navigator?.clipboard?.writeText) {
            global.navigator.clipboard.writeText(shareUrl).catch(() => {});
          }
          copyBtn.textContent = t('copiedBtn');
          setTimeout(() => {
            copyBtn.textContent = t('copyLinkBtn');
          }, 1600);
        });
      }
    };

    const q = (sel) => hud.querySelector?.(sel);
    const existingPackLabel = hud._faMounted ? q('#fa-pnp-pack-label') : null;
    if (existingPackLabel) {
      const liveSlot = q('#fa-pnp-live-hud-slot');
      if (liveSlot) {
        if (!isLiveRoomActive()) {
          if (liveSlot.innerHTML) liveSlot.innerHTML = '';
        } else {
          const existingStrip = q('#fa-pnp-live-hud-strip');
          if (!existingStrip) {
            liveSlot.innerHTML = buildLiveHudStripHtml();
            bindLiveHudCopy();
          } else {
            const vm = getLiveHudViewModel();
            const codeEl = q('#fa-pnp-live-hud-code');
            if (codeEl && codeEl.textContent !== vm.formattedCode) {
              codeEl.textContent = vm.formattedCode;
            }
            const syncEl = q('#fa-pnp-live-hud-sync');
            if (syncEl && syncEl.textContent !== vm.syncLabel) {
              syncEl.textContent = vm.syncLabel;
            }
            const waEl = q('#fa-pnp-live-hud-wa');
            if (waEl && waEl.getAttribute?.('href') !== vm.waUrl) {
              waEl.setAttribute('href', vm.waUrl);
            }
            const bannerEl = q('#fa-pnp-live-turn-banner');
            if (bannerEl) {
              if (bannerEl.className !== vm.bannerCls) {
                bannerEl.className = vm.bannerCls;
              }
              if (bannerEl.textContent !== vm.bannerText) {
                bannerEl.textContent = vm.bannerText;
              }
            }
            bindLiveHudCopy();
          }
        }
      }
      existingPackLabel.textContent = packLabel;
      const seriesSlot = q('#fa-pnp-series-slot');
      if (seriesSlot) seriesSlot.innerHTML = buildSeriesBadgeHtml();
      const endBtn = q('#fa-pnp-end-btn');
      if (endBtn) {
        endBtn.textContent = endBtnLabel;
        endBtn.className = endBtnClass;
        endBtn.classList?.toggle?.('is-view-results', isEnded);
        endBtn.setAttribute('data-pnp-action', endBtnAction);
      }

      players.forEach(({ idx, player, active }) => {
        const tile = q(`#fa-pnp-tile-${idx}`);
        if (tile) {
          tile.className = tileClass(idx, active, player);
          tile.setAttribute('data-pnp-active', active ? 'true' : 'false');
        }
        const turnEl = q(`#fa-pnp-turn-${idx}`);
        if (turnEl) turnEl.textContent = getTurnPillText(player, active);
        const timerSlot = q(`#fa-pnp-timer-slot-${idx}`);
        if (timerSlot) timerSlot.innerHTML = buildTimerBadgeHtml(active);
        const scoreEl = q(`#fa-pnp-score-${idx}`);
        if (scoreEl) scoreEl.textContent = String(player.score);
        const nameEl = q(`#fa-pnp-name-${idx}`);
        if (nameEl) nameEl.textContent = player.name;
        const hintSlot = q(`#fa-pnp-hint-slot-${idx}`);
        if (hintSlot) hintSlot.innerHTML = buildHintPillHtml(player, idx);
        const heartsSlot = q(`#fa-pnp-hearts-slot-${idx}`);
        if (heartsSlot) heartsSlot.innerHTML = buildHeartsHtml(player.lives, player.maxLives);
      });
    } else {
      hud.innerHTML = buildHudHtml();
      hud._faMounted = Boolean(q('#fa-pnp-pack-label'));
      bindLiveHudCopy();
      const exitBtn = q('#fa-pnp-exit-btn') || document.getElementById('fa-pnp-exit-btn');
      const endBtn = q('#fa-pnp-end-btn') || document.getElementById('fa-pnp-end-btn');
      exitBtn?.addEventListener('click', () => {
        if (!matchState || (matchState.ended && !hasRecordedSeriesRounds())) {
          exitToSolo();
          return;
        }
        confirmHudAction({
          titleKey: 'confirmExitTitle',
          msgKey: 'confirmExitMsg',
          okKey: 'confirmExitOk',
          cancelKey: 'confirmExitCancel',
          onConfirm: () => {
            if (!matchState) return;
            exitToSolo();
          },
        });
      });
      endBtn?.addEventListener('click', () => {
        if (!matchState) return;
        if (matchState.ended) {
          reopenResultModal();
          return;
        }
        confirmHudAction({
          titleKey: 'confirmEndTitle',
          msgKey: 'confirmEndMsg',
          okKey: 'confirmEndOk',
          cancelKey: 'confirmEndCancel',
          onConfirm: () => {
            if (!matchState || matchState.ended) return;
            if (isLiveRoomActive()) submitLiveTurnToServer({ kind: 'end_match' });
            else onMatchEnd({ reason: 'manual_end' });
          },
        });
      });
    }
    if (document.body?.dataset) {
      if (supportsHints() && !matchState.ended) {
        document.body.dataset.pnpCanHint = canUseHint() ? 'true' : 'false';
      } else {
        delete document.body.dataset.pnpCanHint;
      }
    }
    updatePromptLabel();
    if (matchState.ended) {
      removeStickyStrip();
    } else {
      renderStickyStrip(hud);
    }
  }

  function removeModal(id) {
    if (typeof document === 'undefined') return;
    const el = document.getElementById(id);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function removeHud() {
    removeStickyStrip();
    removeModal('fa-pnp-hud');
    if (typeof document !== 'undefined' && document.body?.dataset) {
      delete document.body.dataset.pnpCanHint;
    }
  }

  const toastInfo = (msg) => global.FootyUI?.toast?.(msg, 'info');
  const fallbackKeyHandlers = Object.create(null);

  function getFootyDialog() {
    const dlg = global.FootyUI?.FootyDialog;
    return dlg && typeof dlg.open === 'function' && typeof dlg.close === 'function' ? dlg : null;
  }

  function clearFallbackKeyHandler(which) {
    if (fallbackKeyHandlers[which]) {
      if (typeof document !== 'undefined') {
        document.removeEventListener?.('keydown', fallbackKeyHandlers[which]);
      }
      fallbackKeyHandlers[which] = null;
    }
  }

  function closeModal(which, opts) {
    clearFallbackKeyHandler(which);
    if (typeof document === 'undefined') return;
    const el = document.getElementById(`fa-pnp-${which}-modal`);
    if (el) {
      getFootyDialog()?.close(el, opts);
      if (el.parentNode) el.parentNode.removeChild(el);
    }
  }

  function openModalDialog(which, backdrop, initialFocus, triggerEl) {
    const onClose = () => (which === 'result' ? closeResultModal() : closeModal(which));
    const dialog = getFootyDialog();
    const bindFallback = () => {
      clearFallbackKeyHandler(which);
      fallbackKeyHandlers[which] = (e) => {
        if (e.key === 'Escape') onClose();
      };
      document.addEventListener?.('keydown', fallbackKeyHandlers[which]);
      initialFocus?.focus?.();
    };
    if (dialog) {
      const openOpts = { initialFocus, triggerEl, onRequestClose: onClose };
      const res = dialog.open(backdrop, openOpts);
      if (res && typeof res.then === 'function') {
        bindFallback();
        const onPendingFocusIn = (e) => {
          if (e?.target && e.target !== backdrop && backdrop.contains?.(e.target)) {
            openOpts.initialFocus = e.target;
          }
        };
        backdrop.addEventListener?.('focusin', onPendingFocusIn);
        res.then(
          () => {
            clearFallbackKeyHandler(which);
            backdrop.removeEventListener?.('focusin', onPendingFocusIn);
            if (backdrop.isConnected === false || !backdrop.parentNode) {
              getFootyDialog()?.close(backdrop, { restoreFocus: false });
            }
          },
          () => {
            backdrop.removeEventListener?.('focusin', onPendingFocusIn);
          }
        );
      }
    } else {
      bindFallback();
    }
  }

  let activeResultConfetti = null;
  let resultConfettiSeq = 0;

  function isReducedMotionPreferred() {
    if (typeof global.FootyUI?.prefersReducedMotion === 'function') {
      return Boolean(global.FootyUI.prefersReducedMotion());
    }
    try {
      return Boolean(global.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    } catch (_) {
      return false;
    }
  }

  function clearResultConfetti() {
    resultConfettiSeq += 1;
    if (activeResultConfetti) {
      activeResultConfetti.cleanup?.();
      activeResultConfetti = null;
    }
    if (typeof document !== 'undefined') {
      document.getElementById('fa-pnp-win-confetti')?.remove?.();
    }
  }

  const closeSetupModal = (opts) => closeModal('setup', opts);
  const closeResultModal = (opts) => {
    clearResultConfetti();
    closeModal('result', opts);
    if (isLiveRoomActive() && liveRoomState.status === 'ended') {
      stopLivePolling();
    }
  };

  function isControlFocusable(el) {
    if (!el || typeof el.focus !== 'function' || el.disabled || el.isConnected === false) {
      return false;
    }
    const boundary = typeof document !== 'undefined' ? document.body : null;
    const dlg = getFootyDialog();
    if (dlg && typeof dlg.isElementVisible === 'function') {
      return dlg.isElementVisible(el, boundary);
    }
    for (let cur = el; cur && cur !== boundary; cur = cur.parentNode) {
      if (cur.inert) return false;
    }
    return isElementVisible(el, boundary);
  }

  function findFirstMatchControl() {
    if (typeof document === 'undefined') return null;
    const hud = document.getElementById('fa-pnp-hud');
    const isInsideHud = (el) => {
      if (!el || !hud) return false;
      if (el === hud) return true;
      if (typeof hud.contains === 'function') return hud.contains(el);
      let cur = el.parentNode;
      while (cur) {
        if (cur === hud) return true;
        cur = cur.parentNode;
      }
      return false;
    };
    const containers = [
      document.getElementById('arena-section'),
      document.querySelector?.('main'),
    ].filter(Boolean);

    for (const container of containers) {
      if (typeof container.querySelectorAll !== 'function') continue;
      let candidates;
      try {
        candidates = Array.from(container.querySelectorAll('input:not([type="hidden"]), button'));
      } catch (_) {
        candidates = [];
      }
      for (const el of candidates) {
        if (
          !el ||
          isInsideHud(el) ||
          el.getAttribute?.('tabindex') === '-1' ||
          !isControlFocusable(el)
        ) {
          continue;
        }
        return el;
      }
    }
    return null;
  }

  function tryFocusElement(el) {
    if (!el || !isControlFocusable(el)) return null;
    const moveFocusSafely = global.FootyUI?.moveFocusSafely;
    if (typeof moveFocusSafely === 'function') {
      return moveFocusSafely(el, []);
    }
    try {
      el.focus({ preventScroll: true });
    } catch (_) {
      try {
        el.focus();
      } catch (_) {
        return null;
      }
    }
    return el;
  }

  function focusMatchControl() {
    if (typeof document === 'undefined') return null;
    const guessInput = document.getElementById('guess-input');
    const mainControl = findFirstMatchControl();
    const moveFocusSafely = global.FootyUI?.moveFocusSafely;

    const primaryTargets = [guessInput, mainControl].filter(Boolean);
    if (primaryTargets.length > 0) {
      if (typeof moveFocusSafely === 'function') {
        const focused = moveFocusSafely(primaryTargets, []);
        if (focused) return focused;
      } else {
        for (const el of primaryTargets) {
          const focused = tryFocusElement(el);
          if (focused) return focused;
        }
      }
    }

    const hud = document.getElementById('fa-pnp-hud');
    if (hud) {
      if (hud.getAttribute?.('tabindex') === null) {
        hud.setAttribute?.('tabindex', '-1');
      }
      return tryFocusElement(hud);
    }
    return null;
  }

  // ── League Pack & Archive Puzzle Loader (In-Memory) ───────
  async function fetchJson(url) {
    if (typeof fetch !== 'function') throw new Error('no fetch');
    const res = await fetch(url);
    if (!res || !res.ok) throw new Error(`HTTP ${res?.status || 0}`);
    return res.json();
  }

  function clonePuzzlePayload(payload) {
    if (typeof structuredClone === 'function') {
      return structuredClone(payload);
    }
    return JSON.parse(JSON.stringify(payload));
  }

  function fetchLeaguePool(poolId, poolHash) {
    const url = resolveLeaguePoolUrl(`${resolveGamesBase()}league-packs`, poolId, poolHash);
    if (!poolCache[url]) {
      poolCache[url] = fetchJson(url)
        .then((poolData) => {
          if (!isValidPoolPayload(poolData)) {
            throw new Error('Invalid pool');
          }
          return poolData;
        })
        .catch((err) => {
          delete poolCache[url];
          throw err;
        });
    }
    return poolCache[url];
  }

  async function hydratePuzzlePool(puzzleData, prefetchedPoolId, prefetchedPool, cacheOnly) {
    const step0 = puzzleData?.steps?.[0];
    const poolRef = step0?.valid_players_pool;
    if (!poolRef) return puzzleData;

    const poolId = typeof poolRef === 'string' ? poolRef : poolRef.id;
    const poolHash = (typeof poolRef === 'object' && (poolRef.v || poolRef.hash)) || '';
    if (!poolId) {
      if (cacheOnly) return null;
      throw new Error('Invalid pool');
    }

    let rawPoolData;
    if (cacheOnly) {
      const url = resolveLeaguePoolUrl(`${resolveGamesBase()}league-packs`, poolId, poolHash);
      if (!poolCache[url]) return null;
      try {
        rawPoolData = await poolCache[url];
      } catch (_) {
        return null;
      }
    } else {
      rawPoolData =
        prefetchedPool !== null && prefetchedPoolId === String(poolId)
          ? prefetchedPool
          : await fetchLeaguePool(poolId, poolHash);
    }
    if (!isValidPoolPayload(rawPoolData)) {
      if (cacheOnly) return null;
      throw new Error('Invalid pool');
    }
    const poolData = clonePuzzlePayload(rawPoolData);
    hydrateStep0Pool(step0, poolData);
    return puzzleData;
  }

  function buildLeaguePackPuzzleResult(slug, entry, idx) {
    const count = Math.max(0, Number(entry?.manifest?.count) || 0);
    if (count <= 0) return null;
    const chunkSize =
      Number(entry.manifest?.chunk_size) > 0 ? Number(entry.manifest.chunk_size) : 10;
    const chunk = entry.chunks?.[Math.floor(idx / chunkSize)];
    const items = Array.isArray(chunk) ? chunk : Array.isArray(chunk?.puzzles) ? chunk.puzzles : [];
    const puzzle = items[idx % chunkSize];
    const unwrapped = puzzle && unwrapPuzzlePayload(puzzle);
    if (!unwrapped || typeof unwrapped !== 'object') return null;
    const pNum = Number(puzzle.puzzle_num ?? puzzle.puzzleNum) || idx + 1;
    return {
      puzzleData: clonePuzzlePayload(unwrapped),
      meta: {
        puzzleNum: pNum,
        puzzleId: resolvePuzzleId(puzzle, pNum),
        packSlug: slug,
        packIndex: idx,
        packCount: count,
        label: `${formatPackName(slug, slug)} · ${t('puzzleHash')}${idx + 1}`,
      },
    };
  }

  async function findCachedLeaguePackPuzzle(slug, gameId, startIdx, currentIdx, played) {
    const entry = getSharedPackCache(localPackCache)[`${slug}:${gameId}`];
    const count = entry?.chunks ? Math.max(0, Number(entry.manifest?.count) || 0) : 0;
    for (let pass = 0; pass < 2 && count > 0; pass++) {
      for (let offset = 0; offset < count; offset++) {
        const idx = (startIdx + offset) % count;
        const key = `league:${slug}:${idx}`;
        if (idx === currentIdx || (!pass && played.has(key))) continue;
        const built = buildLeaguePackPuzzleResult(slug, entry, idx);
        const hydrated = built && (await hydratePuzzlePool(built.puzzleData, '', null, true));
        if (!hydrated) continue;
        built.puzzleData = hydrated;
        if (!pass) played.add(key);
        return built;
      }
    }
    return null;
  }

  function ensurePackManifest(entry, base, assetQuery) {
    if (entry.manifest) return Promise.resolve(entry.manifest);
    if (!entry.manifestPromise) {
      const p = fetchJson(`${base}/index.json${assetQuery}`).then(
        (manifest) => {
          entry.manifest = manifest;
          if (entry.manifestPromise === p) entry.manifestPromise = null;
          return manifest;
        },
        (err) => {
          if (entry.manifestPromise === p) entry.manifestPromise = null;
          throw err;
        }
      );
      entry.manifestPromise = p;
    }
    return entry.manifestPromise;
  }

  function ensurePackChunk(entry, chunkIdx, url) {
    if (entry.chunks[chunkIdx]) return Promise.resolve(entry.chunks[chunkIdx]);
    if (!entry.chunkPromises[chunkIdx]) {
      const p = fetchJson(url).then(
        (loadedChunk) => {
          entry.chunks[chunkIdx] = loadedChunk;
          if (entry.chunkPromises[chunkIdx] === p) delete entry.chunkPromises[chunkIdx];
          return loadedChunk;
        },
        (err) => {
          if (entry.chunkPromises[chunkIdx] === p) delete entry.chunkPromises[chunkIdx];
          throw err;
        }
      );
      entry.chunkPromises[chunkIdx] = p;
    }
    return entry.chunkPromises[chunkIdx];
  }

  async function loadLeaguePackPuzzle(slug, gameId, puzzleIndex) {
    const base = `${resolveGamesBase()}league-packs/${encodeURIComponent(slug)}/${encodeURIComponent(gameId)}`;
    const entry = getSharedPackEntry(slug, gameId, localPackCache);
    const assetQuery = resolveAssetVersionQuery();

    const m = await ensurePackManifest(entry, base, assetQuery);
    const count = Math.max(0, Number(m?.count) || 0);
    if (count <= 0) throw new Error('Empty pack');
    const idx = ((puzzleIndex % count) + count) % count;
    const chunkSize = Number(m?.chunk_size) > 0 ? Number(m.chunk_size) : 10;
    const chunkIdx = Math.floor(idx / chunkSize);

    const prefetchedPoolId = m?.puzzle_pools?.[idx] ? String(m.puzzle_pools[idx]) : '';
    const prefetchedPoolHash =
      prefetchedPoolId && m?.pools?.[prefetchedPoolId] ? String(m.pools[prefetchedPoolId]) : '';

    const ver = m?.chunks?.[chunkIdx] || m?.version || '';
    const q = ver ? `?v=${encodeURIComponent(ver)}` : '';
    const exactChunkUrl = `${base}/c${chunkIdx}.json${q}`;

    const chunkPromise = ensurePackChunk(entry, chunkIdx, exactChunkUrl);

    const poolPromise =
      prefetchedPoolId && prefetchedPoolHash
        ? fetchLeaguePool(prefetchedPoolId, prefetchedPoolHash)
        : Promise.resolve(null);

    const [, prefetchedPool] = await Promise.all([chunkPromise, poolPromise]);
    const built = buildLeaguePackPuzzleResult(slug, entry, idx);
    if (!built) throw new Error('Invalid puzzle');
    await hydratePuzzlePool(built.puzzleData, prefetchedPoolId, prefetchedPool);
    return built;
  }

  function prefetchLeaguePackPuzzle(slug, gameId, puzzleIndex) {
    if (!slug || !gameId || typeof fetch !== 'function') return Promise.resolve(null);
    return loadLeaguePackPuzzle(slug, gameId, puzzleIndex || 0).catch(() => null);
  }

  function resolveNextRematchTarget() {
    if (!matchState || !activeAdapter) return null;
    const gameId = activeAdapter.gameId;
    const played = matchState.playedKeys;
    let slug = matchState.packSlug || '';
    let currentIdx = Number.isFinite(+matchState.packIndex) ? +matchState.packIndex : 0;
    let total = matchState.packCount > 0 ? matchState.packCount : 0;

    if (!slug) {
      const activeLeague = getActiveLeagueSession(gameId);
      if (activeLeague) {
        slug = activeLeague.slug;
        currentIdx = Number.isFinite(Number(activeLeague.index)) ? Number(activeLeague.index) : 0;
        total = Number(activeLeague.total) || 0;
      }
    }

    if (slug) {
      const startIdx = currentIdx + 1;
      const span = total > 0 ? total : 10;
      for (let offset = 0; offset < span; offset++) {
        const idx = (startIdx + offset) % span;
        if (!played.has(`league:${slug}:${idx}`)) {
          return { slug, gameId, index: idx };
        }
      }
      return { slug, gameId, index: startIdx % span };
    }

    if (!isPackCompatibleWithGame('champions-league', gameId)) {
      return null;
    }

    return {
      slug: 'champions-league',
      gameId,
      index: matchState.fallbackPackIndex || 0,
    };
  }

  function prefetchNextRematchPuzzle() {
    const target = resolveNextRematchTarget();
    if (!target) return Promise.resolve(null);
    return prefetchLeaguePackPuzzle(target.slug, target.gameId, target.index);
  }

  async function loadNextRematchPuzzle(opts) {
    if (!matchState || !activeAdapter) return null;
    const mutateState = opts?.mutateState !== false;
    const gameId = activeAdapter.gameId;
    const played = matchState.playedKeys;

    let slug = matchState.packSlug || '';
    let currentIdx = Number.isFinite(+matchState.packIndex) ? +matchState.packIndex : 0;
    let total = matchState.packCount > 0 ? matchState.packCount : 0;

    if (!slug) {
      const activeLeague = getActiveLeagueSession(gameId);
      if (activeLeague) {
        const activeIdx = Number.isFinite(Number(activeLeague.index))
          ? Number(activeLeague.index)
          : 0;
        slug = activeLeague.slug;
        currentIdx = activeIdx;
        total = Number(activeLeague.total) || 0;
        if (mutateState) {
          matchState.packSlug = activeLeague.slug;
          matchState.packIndex = activeIdx;
          matchState.packCount = total;
          played.add(`league:${activeLeague.slug}:${activeIdx}`);
        }
      }
    }

    // 1. If a league pack was chosen or inherited from FootyLeagueMode, advance within that pack
    if (slug) {
      const startIdx = currentIdx + 1;
      const span = total > 0 ? total : 10;
      let candidateIdx = null;
      for (let offset = 0; offset < span; offset++) {
        const idx = (startIdx + offset) % span;
        if (!played.has(`league:${slug}:${idx}`)) {
          candidateIdx = idx;
          break;
        }
      }
      const isWrapAround = candidateIdx === null;
      if (isWrapAround) candidateIdx = startIdx % span;

      try {
        const loaded = await loadLeaguePackPuzzle(slug, gameId, candidateIdx);
        if (mutateState) {
          if (isWrapAround) {
            played.clear();
            toastInfo(t('noMorePuzzles'));
          }
          played.add(`league:${slug}:${loaded.meta.packIndex}`);
        }
        return {
          ...loaded,
          meta: { ...loaded.meta, packSlug: slug },
        };
      } catch (_) {
        if (typeof opts?.onError === 'function') opts.onError();
        else toastInfo(t('packLoadErr'));
        const cached = await findCachedLeaguePackPuzzle(
          slug,
          gameId,
          startIdx,
          currentIdx,
          mutateState ? played : new Set(played)
        );
        return cached ? { ...cached, meta: { ...cached.meta, packSlug: slug } } : null;
      }
    }

    // 2. Transition directly from default Current Puzzle to Champions League pack in memory
    const fallbackSlug = 'champions-league';
    if (!isPackCompatibleWithGame(fallbackSlug, gameId)) {
      return null;
    }
    try {
      const idx = matchState.fallbackPackIndex || 0;
      if (mutateState) {
        matchState.fallbackPackIndex = idx + 1;
      }
      const loaded = await loadLeaguePackPuzzle(fallbackSlug, gameId, idx);
      if (mutateState) {
        matchState.packSlug = fallbackSlug;
        matchState.packIndex = loaded.meta.packIndex;
        matchState.packCount = loaded.meta.packCount;
        played.add(`league:${fallbackSlug}:${loaded.meta.packIndex}`);
        toastInfo(t('dailyToPackToast', { pack: formatPackName(fallbackSlug, fallbackSlug) }));
      }
      return {
        ...loaded,
        meta: { ...loaded.meta, packSlug: fallbackSlug, usedFallback: true },
      };
    } catch (_) {
      return null;
    }
  }

  // ── Setup Sheet ───────────────────────────────────────────
  function createModalBackdrop(id, labelledBy) {
    const backdrop = document.createElement('div');
    backdrop.id = id;
    backdrop.className = 'fa-pnp-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', labelledBy);
    return backdrop;
  }

  const LATAM_PACK_EXCLUDED_MODES = [
    'top_scorers',
    'linem_up',
    'passport_fc',
    'this_and_that',
    'played_with',
  ];

  const PACK_EXCLUDED_MODES = {
    'world-cup': ['club_connect'],
    brasileirao: LATAM_PACK_EXCLUDED_MODES,
    'copa-libertadores': LATAM_PACK_EXCLUDED_MODES,
  };

  function getAvailableLeaguePacks(gameId) {
    if (!gameId) return LEAGUE_PACKS;
    const lm = global.FootyLeagueMode;
    const modesMap = lm && lm.LEAGUE_MODES;
    return LEAGUE_PACKS.filter((p) => {
      if (!p.slug) return true;
      if (modesMap) {
        const supported = modesMap[p.slug];
        if (!supported) return false;
        if (Array.isArray(supported)) return supported.includes(gameId);
        if (typeof supported.has === 'function') return supported.has(gameId);
        return false;
      }
      const excluded = PACK_EXCLUDED_MODES[p.slug];
      if (gameId === 'footy_grid') return false;
      return !excluded || !excluded.includes(gameId);
    });
  }

  function isPackCompatibleWithGame(packSlug, gameId) {
    const slug = String(packSlug || '').trim();
    if (!slug || !gameId) return true;
    return getAvailableLeaguePacks(gameId).some((p) => p.slug === slug);
  }

  function sanitizePackForGame(packSlug, gameId) {
    const slug = String(packSlug || '').trim();
    return slug && isPackCompatibleWithGame(slug, gameId) ? slug : '';
  }

  function buildPackOptionsHtml(selectedSlug, gameId) {
    const lang = getLang();
    return getAvailableLeaguePacks(gameId)
      .map(
        (p) =>
          `<option value="${p.slug}"${p.slug === selectedSlug ? ' selected' : ''}>${escapeHtml(p[lang] || p.en)}</option>`
      )
      .join('');
  }

  function saveCurrentSessionPrefs(packSlug) {
    saveSessionPrefs({
      p1Name: matchState.players[0].name,
      p2Name: matchState.players[1].name,
      livesPerPlayer: matchState.livesPerPlayer,
      shotClockSeconds: matchState.shotClockSeconds || 0,
      packSlug,
    });
  }

  function openSetup(adapter, openOpts) {
    if (adapter) activeAdapter = adapter;
    if (!activeAdapter || typeof document === 'undefined') return;
    const setupOpts = openOpts || {};
    const initialRoomCode = normalizeRoomCode(setupOpts.roomCode || '');
    let activeTab = setupOpts.initialTab === 'live' || initialRoomCode ? 'live' : 'local';

    // Fast-path refresh recovery: if URL has ?room=CODE and this browser is already seated, rejoin immediately
    if (initialRoomCode && !setupOpts.skipAutoRejoin) {
      liveApiGet({
        action: 'get_live_room',
        code: initialRoomCode,
        participantId: getLiveParticipantId(),
      }).then((res) => {
        const room = res?.ok && res?.data?.status === 'success' ? res.data.room : null;
        if (room && Number(room.seatIndex) >= 0) {
          const myName = room.players?.[room.seatIndex]?.name || t('p1Default');
          joinLiveRoom(initialRoomCode, { playerName: myName });
        }
      });
    }

    const triggerEl =
      (document.activeElement && document.activeElement !== document.body
        ? document.activeElement
        : null) ||
      document.getElementById('pnp-trigger-btn') ||
      null;
    injectStyles();
    closeSetupModal();
    closeResultModal();
    closeLiveWaitingLobby({ restoreFocus: false });

    const savedPrefs = readSessionPrefs();
    const defaultLives =
      savedPrefs && DEFAULT_LIVES_OPTIONS.includes(Number(savedPrefs.livesPerPlayer))
        ? Number(savedPrefs.livesPerPlayer)
        : DEFAULT_LIVES_OPTIONS.includes(activeAdapter.initialLives)
          ? activeAdapter.initialLives
          : 5;
    let selectedLives = defaultLives;
    let selectedShotClock =
      savedPrefs && SHOT_CLOCK_OPTIONS.includes(Number(savedPrefs.shotClockSeconds))
        ? Number(savedPrefs.shotClockSeconds)
        : 0;
    const defaultP1Name = sanitizePlayerName(savedPrefs?.p1Name, t('p1Default'));
    const defaultP2Name = sanitizePlayerName(savedPrefs?.p2Name, t('p2Default'));

    const backdrop = createModalBackdrop('fa-pnp-setup-modal', 'fa-pnp-setup-title');

    const activeLeague = getActiveLeagueSession(activeAdapter.gameId);
    const availablePacks = getAvailableLeaguePacks(activeAdapter.gameId);
    const defaultPackSlug =
      activeLeague && availablePacks.some((p) => p.slug === activeLeague.slug)
        ? activeLeague.slug
        : savedPrefs && availablePacks.some((p) => p.slug === savedPrefs.packSlug)
          ? savedPrefs.packSlug
          : '';

    const packOptionsHtml = buildPackOptionsHtml(defaultPackSlug, activeAdapter.gameId);

    const lifeButtonsHtml = DEFAULT_LIVES_OPTIONS.map(
      (n) =>
        `<button type="button" class="fa-pnp-life-opt${n === selectedLives ? ' is-selected' : ''}" data-lives="${n}" aria-pressed="${n === selectedLives ? 'true' : 'false'}">${n} ♥</button>`
    ).join('');

    const shotClockButtonsHtml = SHOT_CLOCK_OPTIONS.map((sec) => {
      const lbl = sec === 0 ? t('shotClockOff') : t('shotClockSec', { n: sec });
      return `<button type="button" class="fa-pnp-life-opt${sec === selectedShotClock ? ' is-selected' : ''}" data-shot-clock="${sec}" aria-pressed="${sec === selectedShotClock ? 'true' : 'false'}">${escapeHtml(lbl)}</button>`;
    }).join('');

    backdrop.innerHTML = `
      <div class="fa-pnp-dialog">
        <div class="fa-pnp-mode-tabs" role="tablist" aria-label="${te('modeTablistAria')}">
          <button type="button" role="tab" id="fa-pnp-tab-local" class="fa-pnp-mode-tab${activeTab === 'local' ? ' is-active' : ''}" aria-selected="${activeTab === 'local' ? 'true' : 'false'}" aria-controls="fa-pnp-setup-tabpanel" tabindex="${activeTab === 'local' ? '0' : '-1'}">${te('tabLocal')}</button>
          <button type="button" role="tab" id="fa-pnp-tab-live" class="fa-pnp-mode-tab${activeTab === 'live' ? ' is-active' : ''}" aria-selected="${activeTab === 'live' ? 'true' : 'false'}" aria-controls="fa-pnp-setup-tabpanel" tabindex="${activeTab === 'live' ? '0' : '-1'}">${te('tabLive')}</button>
        </div>
        <div id="fa-pnp-setup-tabpanel" class="fa-pnp-setup-tabpanel" role="tabpanel" aria-labelledby="${activeTab === 'live' ? 'fa-pnp-tab-live' : 'fa-pnp-tab-local'}">
          <div class="fa-pnp-dialog-header">
            <h2 id="fa-pnp-setup-title" class="fa-pnp-dialog-title">${te(activeTab === 'live' ? 'liveTitle' : 'setupTitle')}</h2>
            <p id="fa-pnp-setup-subtitle" class="fa-pnp-dialog-subtitle">${te(activeTab === 'live' ? 'liveSubtitle' : 'setupSubtitle')}</p>
            <p class="fa-pnp-dialog-note">${te('setupNote')}</p>
          </div>
          <form id="fa-pnp-setup-form" class="fa-pnp-setup-form">
            <div class="fa-pnp-field">
              <label class="fa-pnp-label" id="fa-pnp-p1-label" for="fa-pnp-p1-input">${te(activeTab === 'live' ? 'yourNameLabel' : 'p1Label')}</label>
              <input id="fa-pnp-p1-input" class="fa-pnp-input" type="text" maxlength="${MAX_NAME_LEN}" value="${escapeHtml(defaultP1Name)}" autocomplete="off" />
            </div>
            <div class="fa-pnp-field" id="fa-pnp-p2-field" style="${activeTab === 'live' ? 'display:none;' : ''}">
              <label class="fa-pnp-label" for="fa-pnp-p2-input">${te('p2Label')}</label>
              <input id="fa-pnp-p2-input" class="fa-pnp-input" type="text" maxlength="${MAX_NAME_LEN}" value="${escapeHtml(defaultP2Name)}" autocomplete="off" />
            </div>
            <div class="fa-pnp-field">
              <span id="fa-pnp-lives-label" class="fa-pnp-label">${te('livesLabel')}</span>
              <div class="fa-pnp-lives-group" id="fa-pnp-lives-group" role="group" aria-labelledby="fa-pnp-lives-label">${lifeButtonsHtml}</div>
            </div>
            <div class="fa-pnp-field">
              <span id="fa-pnp-timer-label" class="fa-pnp-label">${te('shotClockLabel')}</span>
              <div class="fa-pnp-timer-group" id="fa-pnp-timer-group" role="group" aria-labelledby="fa-pnp-timer-label">${shotClockButtonsHtml}</div>
            </div>
            <div class="fa-pnp-field">
              <label class="fa-pnp-label" for="fa-pnp-pack-select">${te('packLabel')}</label>
              <select id="fa-pnp-pack-select" class="fa-pnp-select">${packOptionsHtml}</select>
            </div>
            <div id="fa-pnp-live-setup-err" class="fa-pnp-live-error" style="display:none;" role="alert"></div>
            <div class="fa-pnp-dialog-actions">
              <button type="submit" id="fa-pnp-start-btn" class="fa-pnp-btn-primary">${te(activeTab === 'live' ? 'createRoomBtn' : 'startBtn')}</button>
              <button type="button" id="fa-pnp-cancel-btn" class="fa-pnp-btn-secondary">${te('cancelBtn')}</button>
            </div>
          </form>
          <div id="fa-pnp-live-join-panel" class="fa-pnp-live-join-section" style="${activeTab === 'live' ? '' : 'display:none;'}">
            <label class="fa-pnp-label" for="fa-pnp-join-code-input">${te('joinCodeHeading')}</label>
            <form id="fa-pnp-join-code-form" class="fa-pnp-live-join-row">
              <input id="fa-pnp-join-code-input" class="fa-pnp-input" type="text" maxlength="7" value="${escapeHtml(initialRoomCode ? formatRoomCode(initialRoomCode) : '')}" placeholder="${te('joinCodePlaceholder')}" autocomplete="off" />
              <button type="submit" id="fa-pnp-join-code-btn" class="fa-pnp-live-wa-btn" style="padding:8px 16px;">${te('joinRoomBtn')}</button>
            </form>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    track('pass_and_play_setup_open', {
      game_id: activeAdapter.gameId,
      league_pack: defaultPackSlug || 'current',
    });

    const p1Input = document.getElementById('fa-pnp-p1-input');
    const p2Input = document.getElementById('fa-pnp-p2-input');
    const p2Field = document.getElementById('fa-pnp-p2-field');
    const p1Label = document.getElementById('fa-pnp-p1-label');
    const titleEl = document.getElementById('fa-pnp-setup-title');
    const subEl = document.getElementById('fa-pnp-setup-subtitle');
    const joinPanel = document.getElementById('fa-pnp-live-join-panel');
    const setupErrEl = document.getElementById('fa-pnp-live-setup-err');
    const packSelect = document.getElementById('fa-pnp-pack-select');
    if (packSelect && defaultPackSlug) packSelect.value = defaultPackSlug;
    const startBtn = document.getElementById('fa-pnp-start-btn');
    const tabLocal = document.getElementById('fa-pnp-tab-local');
    const tabLive = document.getElementById('fa-pnp-tab-live');
    const tabPanel = document.getElementById('fa-pnp-setup-tabpanel');

    const switchTab = (nextTab, opts = {}) => {
      activeTab = nextTab === 'live' ? 'live' : 'local';
      const isLive = activeTab === 'live';
      tabLocal?.classList.toggle('is-active', !isLive);
      tabLocal?.setAttribute('aria-selected', !isLive ? 'true' : 'false');
      tabLocal?.setAttribute('tabindex', !isLive ? '0' : '-1');
      tabLive?.classList.toggle('is-active', isLive);
      tabLive?.setAttribute('aria-selected', isLive ? 'true' : 'false');
      tabLive?.setAttribute('tabindex', isLive ? '0' : '-1');
      tabPanel?.setAttribute('aria-labelledby', isLive ? 'fa-pnp-tab-live' : 'fa-pnp-tab-local');
      if (titleEl) titleEl.textContent = t(isLive ? 'liveTitle' : 'setupTitle');
      if (subEl) subEl.textContent = t(isLive ? 'liveSubtitle' : 'setupSubtitle');
      if (p1Label) p1Label.textContent = t(isLive ? 'yourNameLabel' : 'p1Label');
      if (p2Field) p2Field.style.display = isLive ? 'none' : '';
      if (joinPanel) joinPanel.style.display = isLive ? '' : 'none';
      if (startBtn) startBtn.textContent = t(isLive ? 'createRoomBtn' : 'startBtn');
      if (setupErrEl) setupErrEl.style.display = 'none';
      if (opts.focus) {
        (isLive ? tabLive : tabLocal)?.focus?.();
      }
    };

    const tabOrder = ['local', 'live'];
    const onTabKeyDown = (e) => {
      const key = e.key;
      if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return;
      e.preventDefault();
      const curIdx = tabOrder.indexOf(activeTab);
      let nextIdx = curIdx >= 0 ? curIdx : 0;
      if (key === 'ArrowRight') nextIdx = (nextIdx + 1) % tabOrder.length;
      else if (key === 'ArrowLeft') nextIdx = (nextIdx - 1 + tabOrder.length) % tabOrder.length;
      else if (key === 'Home') nextIdx = 0;
      else if (key === 'End') nextIdx = tabOrder.length - 1;
      switchTab(tabOrder[nextIdx], { focus: true });
    };

    tabLocal?.addEventListener('click', () => switchTab('local'));
    tabLive?.addEventListener('click', () => switchTab('live'));
    tabLocal?.addEventListener('keydown', onTabKeyDown);
    tabLive?.addEventListener('keydown', onTabKeyDown);

    const prefetchSetupPack = (slug) => {
      const cleanSlug = (slug || '').trim();
      if (!cleanSlug || !activeAdapter) return;
      const startIdx =
        activeLeague &&
        cleanSlug === activeLeague.slug &&
        Number.isFinite(Number(activeLeague.index))
          ? Number(activeLeague.index)
          : 0;
      prefetchLeaguePackPuzzle(cleanSlug, activeAdapter.gameId, startIdx);
    };
    if (defaultPackSlug) prefetchSetupPack(defaultPackSlug);
    packSelect?.addEventListener('change', () => {
      prefetchSetupPack(packSelect.value);
    });

    const bindOptionGroup = (groupId, attr, isValid, onSelect) => {
      const group = document.getElementById(groupId);
      group?.addEventListener('click', (e) => {
        const btn = e.target?.closest?.(`[${attr}]`);
        if (!btn) return;
        const val = parseInt(btn.getAttribute(attr), 10);
        if (!isValid(val)) return;
        onSelect(val);
        group.querySelectorAll(`[${attr}]`).forEach((el) => {
          const isSel = el === btn;
          el.classList.toggle('is-selected', isSel);
          el.setAttribute('aria-pressed', isSel ? 'true' : 'false');
        });
      });
    };
    bindOptionGroup('fa-pnp-lives-group', 'data-lives', Number.isFinite, (v) => {
      selectedLives = v;
    });
    bindOptionGroup(
      'fa-pnp-timer-group',
      'data-shot-clock',
      (v) => SHOT_CLOCK_OPTIONS.includes(v),
      (v) => {
        selectedShotClock = v;
      }
    );

    document
      .getElementById('fa-pnp-cancel-btn')
      ?.addEventListener('click', () => closeSetupModal());
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeSetupModal();
    });

    document.getElementById('fa-pnp-join-code-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const joinInput = document.getElementById('fa-pnp-join-code-input');
      const joinBtn = document.getElementById('fa-pnp-join-code-btn');
      const code = normalizeRoomCode(joinInput?.value);
      if (!code) {
        if (setupErrEl) {
          setupErrEl.textContent = t('liveInvalidCode');
          setupErrEl.style.display = 'block';
        }
        return;
      }
      if (setupErrEl) setupErrEl.style.display = 'none';
      if (joinBtn) {
        joinBtn.disabled = true;
        joinBtn.textContent = t('joiningRoomBtn');
      }
      const playerName = sanitizePlayerName(p1Input?.value, t('p2Default'));
      const res = await joinLiveRoom(code, { playerName });
      if (res?.error) {
        if (setupErrEl) {
          setupErrEl.textContent = res.error;
          setupErrEl.style.display = 'block';
        }
        if (joinBtn) {
          joinBtn.disabled = false;
          joinBtn.textContent = t('joinRoomBtn');
        }
      }
    });

    document.getElementById('fa-pnp-setup-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const p1Name = sanitizePlayerName(p1Input?.value, t('p1Default'));
      const p2Name = sanitizePlayerName(p2Input?.value, t('p2Default'));
      const packSlug = (packSelect?.value || '').trim();
      if (setupErrEl) setupErrEl.style.display = 'none';

      if (activeTab === 'live') {
        if (startBtn) {
          startBtn.disabled = true;
          startBtn.textContent = t('creatingRoomBtn');
        }
        const res = await createLiveRoom({
          playerName: p1Name,
          livesPerPlayer: selectedLives,
          shotClockSeconds: selectedShotClock,
          packSlug,
        });
        if (res?.error) {
          if (setupErrEl) {
            setupErrEl.textContent = res.error;
            setupErrEl.style.display = 'block';
          }
          if (startBtn) {
            startBtn.disabled = false;
            startBtn.textContent = t('createRoomBtn');
          }
        }
        return;
      }

      if (startBtn) startBtn.disabled = true;

      saveSessionPrefs({
        p1Name,
        p2Name,
        livesPerPlayer: selectedLives,
        shotClockSeconds: selectedShotClock,
        packSlug,
      });

      let loaded = null;
      if (packSlug) {
        const startIdx =
          activeLeague &&
          packSlug === activeLeague.slug &&
          Number.isFinite(Number(activeLeague.index))
            ? Number(activeLeague.index)
            : 0;
        try {
          loaded = await loadLeaguePackPuzzle(packSlug, activeAdapter.gameId, startIdx);
        } catch (_) {
          toastInfo(t('packLoadErr'));
        }
      }

      closeSetupModal({ restoreFocus: false });
      startMatch({
        p1Name,
        p2Name,
        livesPerPlayer: selectedLives,
        shotClockSeconds: selectedShotClock,
        packSlug: loaded ? packSlug : '',
        loadedPuzzle: loaded,
      });
    });

    openModalDialog('setup', backdrop, initialRoomCode ? p1Input : p1Input, triggerEl);
  }

  // ── Match Lifecycle ───────────────────────────────────────
  function startMatch(adapterOrOpts, maybeOpts) {
    let cfg;
    if (maybeOpts !== undefined || (adapterOrOpts && typeof adapterOrOpts.gameId === 'string')) {
      activeAdapter = adapterOrOpts;
      cfg = maybeOpts || {};
    } else {
      cfg = adapterOrOpts || {};
    }
    if (!activeAdapter) return null;
    injectStyles();
    const p1Name = sanitizePlayerName(cfg.p1Name, t('p1Default'));
    const p2Name = sanitizePlayerName(cfg.p2Name, t('p2Default'));
    const livesPerPlayer = Math.max(
      1,
      Number(cfg.livesPerPlayer) || activeAdapter.initialLives || 5
    );
    const loaded = cfg.loadedPuzzle || null;
    const activeLeague = getActiveLeagueSession(activeAdapter.gameId);
    const inheritedLeague = !loaded && activeLeague ? activeLeague : null;
    const resolvedPackSlug = loaded?.meta?.packSlug || cfg.packSlug || inheritedLeague?.slug || '';
    const resolvedPackIndex = loaded
      ? Number(loaded.meta?.packIndex) || 0
      : inheritedLeague && Number.isFinite(Number(inheritedLeague.index))
        ? Number(inheritedLeague.index)
        : 0;
    const resolvedPackCount = loaded
      ? Number(loaded.meta?.packCount) || 0
      : Number(inheritedLeague?.total) || 0;
    const initialPuzzleNum = Number(activeAdapter.getPuzzleNum?.()) || 1;
    const curPuzzleNum =
      loaded?.meta?.puzzleNum || Number(inheritedLeague?.puzzleNum) || initialPuzzleNum;
    const curPuzzleId = loaded?.meta?.puzzleId ?? inheritedLeague?.puzzleId ?? curPuzzleNum;
    const puzzleLabel =
      loaded?.meta?.label ||
      (inheritedLeague
        ? `${formatPackName(inheritedLeague.slug, inheritedLeague.leagueName)} · ${t('puzzleHash')}${resolvedPackIndex + 1}`
        : `${t('dailyPuzzle')} #${curPuzzleNum}`);

    const playedKeys = new Set();
    if (resolvedPackSlug) {
      playedKeys.add(`league:${resolvedPackSlug}:${resolvedPackIndex}`);
    } else {
      playedKeys.add(`archive:${curPuzzleNum}`);
    }

    clearTurnTimer(true);
    const shotClockSeconds = SHOT_CLOCK_OPTIONS.includes(Number(cfg.shotClockSeconds))
      ? Number(cfg.shotClockSeconds)
      : 0;

    saveSessionPrefs({
      p1Name,
      p2Name,
      livesPerPlayer,
      shotClockSeconds,
      packSlug: resolvedPackSlug,
    });

    matchState = {
      active: true,
      ended: false,
      gameId: activeAdapter.gameId,
      roundNumber: 1,
      startingIndex: 0,
      activeIndex: 0,
      livesPerPlayer,
      shotClockSeconds,
      turnTimeRemaining: shotClockSeconds,
      series: { p1Wins: 0, p2Wins: 0, draws: 0 },
      packSlug: resolvedPackSlug,
      packIndex: resolvedPackIndex,
      packCount: resolvedPackCount,
      fallbackPackIndex: 0,
      initialPuzzleNum,
      puzzleNum: curPuzzleNum,
      puzzleLabel,
      playedKeys,
      slotOwners: Object.create(null),
      players: [p1Name, p2Name].map((name, index) => ({
        index,
        name,
        score: 0,
        lives: livesPerPlayer,
        maxLives: livesPerPlayer,
        hintsUsed: 0,
        maxHints: HINTS_PER_PLAYER_PER_ROUND,
      })),
    };

    if (typeof document !== 'undefined') {
      const dialog = getFootyDialog();
      const feedbackNodes = new Set();
      document.querySelectorAll?.('.fa-feedback-backdrop')?.forEach((el) => {
        if (el) feedbackNodes.add(el);
      });
      const feedbackById = document.getElementById?.('fa-feedback-backdrop');
      if (feedbackById) feedbackNodes.add(feedbackById);
      feedbackNodes.forEach((el) => {
        dialog?.close(el, { restoreFocus: false });
        if (typeof el.remove === 'function') {
          el.remove();
        } else if (el.parentNode) {
          el.parentNode.removeChild(el);
        }
      });
    }

    hideSoloControls();
    restoreGuessPanelVisibility();
    captureSoloVarState();
    resetVarStateForMatch();
    if (typeof activeAdapter.resetBoardForMatch === 'function') {
      activeAdapter.resetBoardForMatch(loaded ? loaded.puzzleData : null, {
        puzzleNum: curPuzzleNum,
        puzzleId: curPuzzleId,
        livesPerPlayer,
        isRematch: false,
      });
    }
    renderHud();
    if (isLiveRoomActive()) {
      syncRemoteControlLocks();
      if (isLocalPlayersTurn()) {
        startTurnTimer();
        focusMatchControl();
      }
    } else {
      startTurnTimer();
      focusMatchControl();
    }

    track('pass_and_play_start', {
      game_id: activeAdapter.gameId,
      league_pack: matchState.packSlug || 'current',
      lives_per_player: livesPerPlayer,
      shot_clock_seconds: matchState.shotClockSeconds || 0,
    });
    if (matchState.packSlug) {
      prefetchNextRematchPuzzle();
    }
    return matchState;
  }

  function getPlayerOwner(p) {
    return { index: p.index, name: p.name, accent: PLAYER_STYLES[p.index].accent };
  }

  function finishTurn(boardExhausted, owner, opts) {
    const bothOut = matchState.players.every((p) => p.lives <= 0);
    if (boardExhausted || bothOut) {
      onMatchEnd({ reason: bothOut ? 'out_of_lives' : 'board_complete' });
      return { ended: true, owner, activePlayer: getActivePlayer() };
    }
    onTurnAdvance(opts);
    return { ended: false, owner, activePlayer: getActivePlayer() };
  }

  function onGuessResult(payload) {
    if (!isActive() || matchState.ended) return null;
    const info = payload || {};
    const activePlayer = matchState.players[matchState.activeIndex];
    const owner = getPlayerOwner(activePlayer);
    const slotIds = Array.isArray(info.slotIds)
      ? info.slotIds
      : info.slotId !== undefined && info.slotId !== null
        ? [info.slotId]
        : [];

    if (isReplayingRemoteMove) {
      if (info.isCorrect) {
        slotIds.forEach((sid) => {
          matchState.slotOwners[String(sid)] = owner;
          activeAdapter?.tagSlot?.(sid, owner);
        });
      }
      if (pendingReplayResolve) {
        const r = pendingReplayResolve;
        pendingReplayResolve = null;
        r();
      }
      return { ended: false, owner, activePlayer };
    }

    if (typeof info.isCorrect === 'boolean') {
      global.FootyUI?.playSfx?.(info.isCorrect ? 'correct' : 'wrong');
    }

    if (info.isCorrect) {
      const pts = Number.isFinite(info.points) ? info.points : 1;
      activePlayer.score += pts;
      slotIds.forEach((sid) => {
        matchState.slotOwners[String(sid)] = owner;
        activeAdapter?.tagSlot?.(sid, owner);
      });
    } else {
      activePlayer.lives = Math.max(0, activePlayer.lives - 1);
    }

    if (isLiveRoomActive()) {
      submitLiveTurnToServer({
        kind: 'guess',
        isCorrect: Boolean(info.isCorrect),
        points: Number.isFinite(info.points) ? info.points : info.isCorrect ? 1 : 0,
        slotIds: slotIds.map((s) => String(s)),
        guessText: String(info.guess || info.guessName || '').slice(0, 80),
        boardExhausted: Boolean(info.boardExhausted),
      });
      const bothOut = matchState.players.every((p) => p.lives <= 0);
      return { ended: Boolean(info.boardExhausted || bothOut), owner, activePlayer };
    }

    return finishTurn(info.boardExhausted, owner, {
      deferTurnTimer: Boolean(info.deferTurnTimer),
    });
  }

  function onReveal(payload) {
    if (!isActive() || matchState.ended) return null;
    const info = payload || {};
    const activePlayer = matchState.players[matchState.activeIndex];
    const owner = getPlayerOwner(activePlayer);

    if (isReplayingRemoteMove) {
      if (pendingReplayResolve) {
        const r = pendingReplayResolve;
        pendingReplayResolve = null;
        r();
      }
      return { ended: false, owner, activePlayer };
    }

    if (info.deductLife) {
      activePlayer.lives = Math.max(0, activePlayer.lives - 1);
    }

    if (isLiveRoomActive()) {
      const slotIds = Array.isArray(info.slotIds)
        ? info.slotIds
        : info.slotId !== undefined && info.slotId !== null
          ? [info.slotId]
          : [];
      submitLiveTurnToServer({
        kind: 'reveal',
        deductLife: Boolean(info.deductLife),
        slotIds: slotIds.map((s) => String(s)),
        guessText: String(info.guess || info.guessName || '').slice(0, 80),
        boardExhausted: Boolean(info.boardExhausted),
      });
      const bothOut = matchState.players.every((p) => p.lives <= 0);
      return { ended: Boolean(info.boardExhausted || bothOut), owner, activePlayer };
    }

    return finishTurn(info.boardExhausted, owner, {
      deferTurnTimer: Boolean(info.deferTurnTimer),
    });
  }

  function resetTurnInputState() {
    activeAdapter?.resetTurnInput?.();
    if (typeof document === 'undefined') return;
    const guessInput = document.getElementById('guess-input');
    if (guessInput) {
      if (typeof guessInput._faDropdown?.reset === 'function') {
        guessInput._faDropdown.reset();
      } else {
        guessInput.value = '';
        const list = document.getElementById('autocomplete-list');
        if (list) list.classList?.add?.('hidden');
        guessInput.setAttribute?.('aria-expanded', 'false');
        guessInput.removeAttribute?.('aria-activedescendant');
      }
    }
    const errEl = document.getElementById('error-message');
    if (errEl) errEl.classList?.add?.('hidden');
  }

  function onTurnAdvance(opts) {
    clearTurnTimer(false);
    if (!isActive() || matchState.ended) return null;
    resetTurnInputState();
    const otherIdx = matchState.activeIndex === 0 ? 1 : 0;
    if (matchState.players[otherIdx].lives > 0) {
      matchState.activeIndex = otherIdx;
    } else if (matchState.players[matchState.activeIndex].lives <= 0) {
      onMatchEnd({ reason: 'out_of_lives' });
      return null;
    }
    matchState.turnTimeRemaining = matchState.shotClockSeconds || 0;
    renderHud();
    if (!opts?.deferTurnTimer) {
      startTurnTimer();
    }
    const active = getActivePlayer();
    if (active && global.FootyUI?.announce) {
      global.FootyUI.announce(t('turnAnnounce', { name: active.name }));
    }
    return active;
  }

  function getWinnerInfo() {
    if (typeof activeAdapter?.getWinnerOverride === 'function') {
      const customWinner = activeAdapter.getWinnerOverride(matchState);
      if (customWinner && typeof customWinner === 'object') {
        return customWinner;
      }
    }
    const [p1, p2] = matchState.players;
    const cmp = (a, b, tiebreaker) =>
      a === b
        ? null
        : { winnerIndex: a > b ? 0 : 1, winner: a > b ? p1 : p2, isDraw: false, tiebreaker };
    return (
      cmp(p1.score, p2.score, 'none') ||
      cmp(p1.lives, p2.lives, 'lives') ||
      cmp(
        -(Number.isFinite(p1.hintsUsed) ? p1.hintsUsed : 0),
        -(Number.isFinite(p2.hintsUsed) ? p2.hintsUsed : 0),
        'hints'
      ) || { winnerIndex: -1, winner: null, isDraw: true, tiebreaker: 'none' }
    );
  }

  function onMatchEnd(info) {
    if (!matchState) return null;
    if (matchState.ended) return getWinnerInfo();
    matchState.ended = true;
    clearTurnTimer(true);
    resetTurnInputState();
    const reason = (info && info.reason) || 'completed';

    if (typeof activeAdapter?.revealAllRemaining === 'function') {
      activeAdapter.revealAllRemaining();
    }
    if (typeof document !== 'undefined') {
      const gp = document.getElementById('fa-guess-panel');
      if (gp) gp.style.display = 'none';
    }

    const winnerInfo = getWinnerInfo();
    const { winnerIndex, winner, isDraw, tiebreaker } = winnerInfo;
    if (!matchState.series) matchState.series = { p1Wins: 0, p2Wins: 0, draws: 0 };
    if (!info?.fromRemote) {
      if (isDraw) matchState.series.draws += 1;
      else if (winnerIndex === 0) matchState.series.p1Wins += 1;
      else if (winnerIndex === 1) matchState.series.p2Wins += 1;
    }

    renderHud();
    const p1 = matchState.players[0];
    const p2 = matchState.players[1];

    track('pass_and_play_complete', {
      game_id: matchState.gameId,
      league_pack: matchState.packSlug || 'current',
      winner: isDraw ? 'draw' : winnerIndex === 0 ? 'player_1' : 'player_2',
      p1_score: p1.score,
      p2_score: p2.score,
      reason,
      tie_breaker: tiebreaker,
      round_number: matchState.roundNumber,
    });

    prefetchNextRematchPuzzle();
    renderResultModal({ winnerIndex, winner, isDraw, tiebreaker, p1, p2 });
    return winnerInfo;
  }

  function reopenResultModal() {
    if (!matchState || !matchState.ended) return null;
    const winnerInfo = getWinnerInfo();
    const { winnerIndex, winner, isDraw, tiebreaker } = winnerInfo;
    const p1 = matchState.players[0];
    const p2 = matchState.players[1];
    renderResultModal({ winnerIndex, winner, isDraw, tiebreaker, p1, p2 });
    if (isLiveRoomActive() && liveRoomState.status === 'ended') {
      startLivePolling();
    }
    return winnerInfo;
  }

  function getPageLeagueSlug() {
    if (typeof document === 'undefined') return '';
    try {
      const raw =
        document.body && typeof document.body.getAttribute === 'function'
          ? document.body.getAttribute('data-league-slug') || ''
          : '';
      return String(raw).trim().toLowerCase();
    } catch (_) {
      return '';
    }
  }

  function buildShareOptions(winnerInfo) {
    if (!matchState) return null;
    const resolvedWinner = winnerInfo || getWinnerInfo();
    const p1 = matchState.players[0];
    const p2 = matchState.players[1];
    const packMeta = matchState.packSlug
      ? LEAGUE_PACKS.find((p) => p.slug === matchState.packSlug)
      : null;
    const leagueName = packMeta ? packMeta[getLang()] || packMeta.en : '';

    let rawUrl = '';
    if (global.location) {
      const { hostname: host, pathname: path, search = '', href } = global.location;
      const base =
        host === 'playmaker.best' || host === 'www.playmaker.best' || !path || path === '/'
          ? href
          : 'https://playmaker.best' + (path.startsWith('/') ? path : '/' + path) + (search || '');
      try {
        const parsed = new URL(base, 'https://playmaker.best');
        parsed.searchParams.set('mode', 'pass-and-play');
        const pageLeagueSlug = getPageLeagueSlug();
        const activePackSlug = String(matchState.packSlug || '')
          .trim()
          .toLowerCase();
        if (activePackSlug && activePackSlug !== pageLeagueSlug) {
          parsed.searchParams.set('league', matchState.packSlug);
        } else {
          parsed.searchParams.delete('league');
        }
        rawUrl = parsed.toString();
      } catch (_) {
        rawUrl = base.includes('mode=pass-and-play')
          ? base
          : `${base}${base.includes('?') ? '&' : '?'}mode=pass-and-play`;
      }
    }

    const toSharePlayer = (p, defKey) => ({
      name: sanitizePlayerName(p.name, t(defKey)),
      score: p.score,
      lives: p.lives,
      maxLives: p.maxLives,
      hintsUsed: Number.isFinite(p.hintsUsed) ? p.hintsUsed : 0,
    });

    return {
      gameId: matchState.gameId,
      puzzleNum: matchState.puzzleNum,
      url: rawUrl || undefined,
      includeChallenge: false,
      shareSurface: 'pass_and_play_result',
      score: Math.max(p1.score, p2.score),
      maxScore: p1.score + p2.score || 1,
      won: !resolvedWinner.isDraw,
      outcome: resolvedWinner.isDraw ? 'partial' : 'win',
      lives: Math.max(p1.lives, p2.lives),
      leagueName,
      passAndPlay: {
        p1: toSharePlayer(p1, 'p1Default'),
        p2: toSharePlayer(p2, 'p2Default'),
        winnerIndex: resolvedWinner.winnerIndex,
        isDraw: resolvedWinner.isDraw,
        tiebreaker: resolvedWinner.tiebreaker || 'none',
        series: matchState.series ? { ...matchState.series } : { p1Wins: 0, p2Wins: 0, draws: 0 },
        roundNumber: matchState.roundNumber || 1,
        livesPerPlayer: matchState.livesPerPlayer,
        shotClockSeconds: matchState.shotClockSeconds || 0,
        puzzleLabel: matchState.puzzleLabel,
        packSlug: matchState.packSlug || '',
        leagueName,
      },
    };
  }

  function renderResultModal({ winnerIndex, winner, isDraw, tiebreaker, p1, p2 }) {
    if (typeof document === 'undefined') return;
    const triggerEl =
      (document.activeElement && document.activeElement !== document.body
        ? document.activeElement
        : null) ||
      document.getElementById('fa-pnp-end-btn') ||
      document.getElementById('pnp-trigger-btn') ||
      null;
    closeResultModal();

    const backdrop = createModalBackdrop('fa-pnp-result-modal', 'fa-pnp-result-title');

    const titleText = isDraw ? t('drawTitle') : t('winsTitle', { name: winner.name.toUpperCase() });
    const titleVariant = isDraw ? 'is-draw' : winnerIndex === 0 ? 'is-p1' : 'is-p2';
    const tiebreakerText = formatTiebreakerLabel(tiebreaker);
    const series = matchState.series || { p1Wins: 0, p2Wins: 0, draws: 0 };
    const seriesVars = {
      r: matchState.roundNumber || 1,
      p1Name: p1.name,
      p1: series.p1Wins,
      p2: series.p2Wins,
      p2Name: p2.name,
      d: series.draws,
    };
    const seriesText = t(series.draws > 0 ? 'seriesModalDraws' : 'seriesModal', seriesVars);

    const activeGameId = matchState.gameId || activeAdapter?.gameId || '';
    const currentPackSlug = sanitizePackForGame(matchState.packSlug || '', activeGameId);
    const resultPackOptionsHtml = buildPackOptionsHtml(currentPackSlug, activeGameId);

    const otherGames = SUPPORTED_GAMES.filter((g) => g.id !== matchState.gameId);
    const lang = getLang();
    const gameOptionsHtml = (otherGames.length ? otherGames : SUPPORTED_GAMES)
      .map((g) => `<option value="${g.id}">${escapeHtml(g[lang] || g.en)}</option>`)
      .join('');

    const resCardsHtml = [p1, p2]
      .map(
        (p, i) => `
          <div class="fa-pnp-res-card${winnerIndex === i ? ` is-winner-p${i + 1}` : ''}">
            <span class="fa-pnp-res-tag">${escapeHtml(winnerIndex === i ? t('winnerTag') : isDraw ? t('drawTag') : `P${i + 1}`)}</span>
            <strong class="fa-pnp-res-name">${escapeHtml(p.name)}</strong>
            <span class="fa-pnp-res-score">${p.score}</span>
            <span class="fa-pnp-res-lives">${te('livesLeftLabel')}: ${p.lives}/${p.maxLives}</span>
          </div>`
      )
      .join('');

    const isDecisiveWin = !isDraw;
    const reducedMotion = isReducedMotionPreferred();
    const dialogWinClass = isDecisiveWin
      ? reducedMotion
        ? ' is-pnp-win is-pnp-win-static'
        : ' is-pnp-win'
      : '';
    const trophyCrestHtml = isDecisiveWin
      ? `<div class="fa-pnp-trophy-crest" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" focusable="false" aria-hidden="true"><path d="M19 5h-2V3H7v2H5c-1.1 0-2 .9-2 2v1c0 2.55 1.92 4.63 4.39 4.94.63 1.5 1.98 2.63 3.61 2.96V19H7v2h10v-2h-4v-3.1c1.63-.33 2.98-1.46 3.61-2.96C19.08 12.63 21 10.55 21 8V7c0-1.1-.9-2-2-2zM5 8V7h2v3.82C5.84 10.4 5 9.3 5 8zm14 0c0 1.3-.84 2.4-2 2.82V7h2v1z"/></svg></div>`
      : '';

    const revealedRaw =
      typeof activeAdapter?.getRevealedAnswer === 'function'
        ? activeAdapter.getRevealedAnswer()
        : null;
    const revealedLabel =
      revealedRaw && typeof revealedRaw === 'object' ? String(revealedRaw.label || '').trim() : '';
    const revealedValue =
      typeof revealedRaw === 'string'
        ? revealedRaw.trim()
        : revealedRaw && typeof revealedRaw === 'object'
          ? String(revealedRaw.value || '').trim()
          : '';
    const revealedAnswerHtml = revealedValue
      ? `<div id="fa-pnp-result-answer" class="fa-pnp-result-answer" role="status">${
          revealedLabel
            ? `<span class="fa-pnp-result-answer-label">${escapeHtml(revealedLabel)}</span>`
            : ''
        }<strong class="fa-pnp-result-answer-value">${escapeHtml(revealedValue)}</strong></div>`
      : '';

    backdrop.innerHTML = `
      <div class="fa-pnp-dialog${dialogWinClass}">
        <div class="fa-pnp-dialog-header">
          ${trophyCrestHtml}
          <span class="fa-pnp-result-kicker">${te('matchOverSub')}</span>
          <h2 id="fa-pnp-result-title" class="fa-pnp-result-title ${titleVariant}">${escapeHtml(titleText)}</h2>
          ${tiebreakerText ? `<span id="fa-pnp-tiebreaker-badge" class="fa-pnp-tiebreaker-pill">${escapeHtml(tiebreakerText)}</span>` : ''}
          <span class="fa-pnp-result-sub">${escapeHtml(matchState.puzzleLabel)}</span>
          ${revealedAnswerHtml}
        </div>
        <div class="fa-pnp-series-bar" id="fa-pnp-result-series">${escapeHtml(seriesText)}</div>
        <div class="fa-pnp-res-grid">${resCardsHtml}</div>
        <div class="fa-pnp-share-grid">
          <button type="button" id="fa-pnp-share-btn" class="fa-pnp-btn-share">${te('shareResultBtn')}</button>
          <button type="button" id="fa-pnp-whatsapp-btn" class="fa-pnp-btn-wa">${te('whatsappBtn')}</button>
          <button type="button" id="fa-pnp-save-image-btn" class="fa-pnp-btn-img">${te('saveImageBtn')}</button>
        </div>
        <div class="fa-pnp-switcher-box">
          <div class="fa-pnp-field">
            <label class="fa-pnp-label" for="fa-pnp-result-pack-select">${te('switchPackLabel')}</label>
            <select id="fa-pnp-result-pack-select" class="fa-pnp-select">${resultPackOptionsHtml}</select>
          </div>
          <div class="fa-pnp-field">
            <label class="fa-pnp-label" for="fa-pnp-game-select">${te('switchGameLabel')}</label>
            <div class="fa-pnp-switcher-row">
              <select id="fa-pnp-game-select" class="fa-pnp-select">${gameOptionsHtml}</select>
              <button type="button" id="fa-pnp-switch-game-btn" class="fa-pnp-btn-go">${te('switchGameBtn')}</button>
            </div>
          </div>
        </div>
        <div class="fa-pnp-dialog-actions">
          <button type="button" id="fa-pnp-rematch-btn" class="fa-pnp-btn-primary">${te('rematchBtn')}</button>
          <button type="button" id="fa-pnp-back-solo-btn" class="fa-pnp-btn-secondary">${te('backToSoloBtn')}</button>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    if (isDecisiveWin && !reducedMotion && typeof global.FootyUI?.spawnWinConfetti === 'function') {
      const dialogEl = backdrop.querySelector?.('.fa-pnp-dialog') || backdrop;
      const token = ++resultConfettiSeq;
      Promise.resolve(global.FootyUI.spawnWinConfetti(dialogEl, { id: 'fa-pnp-win-confetti' }))
        .then((handle) => {
          if (!handle) return;
          if (token !== resultConfettiSeq || !document.getElementById('fa-pnp-result-modal')) {
            handle.cleanup?.();
            return;
          }
          activeResultConfetti = handle;
        })
        .catch(() => {});
    }

    const shareOpts = buildShareOptions({ winnerIndex, winner, isDraw, tiebreaker });
    const shareBtn = document.getElementById('fa-pnp-share-btn');
    const waBtn = document.getElementById('fa-pnp-whatsapp-btn');
    const saveImgBtn = document.getElementById('fa-pnp-save-image-btn');
    const rematchBtn = document.getElementById('fa-pnp-rematch-btn');
    const resultPackSelect = document.getElementById('fa-pnp-result-pack-select');
    const gameSelect = document.getElementById('fa-pnp-game-select');
    const switchGameBtn = document.getElementById('fa-pnp-switch-game-btn');

    if (resultPackSelect && currentPackSlug) resultPackSelect.value = currentPackSlug;
    resultPackSelect?.addEventListener('change', () => {
      const chosenPack = (resultPackSelect.value || '').trim();
      if (!chosenPack || !activeAdapter) return;
      if (chosenPack === matchState?.packSlug) {
        prefetchNextRematchPuzzle();
      } else {
        prefetchLeaguePackPuzzle(chosenPack, activeAdapter.gameId, 0);
      }
    });

    shareBtn?.addEventListener('click', () => {
      if (shareOpts && typeof global.FootyUI?.share === 'function') {
        global.FootyUI.share(shareOpts);
      }
    });
    waBtn?.addEventListener('click', () => {
      if (shareOpts && typeof global.FootyUI?.shareWhatsApp === 'function') {
        global.FootyUI.shareWhatsApp(shareOpts);
      }
    });
    saveImgBtn?.addEventListener('click', async () => {
      if (!shareOpts || typeof global.FootyUI?.shareImage !== 'function') return;
      saveImgBtn.disabled = true;
      const origLabel = saveImgBtn.textContent;
      saveImgBtn.textContent = t('savingImageBtn');
      try {
        await global.FootyUI.shareImage(shareOpts);
      } finally {
        saveImgBtn.disabled = false;
        saveImgBtn.textContent = origLabel;
      }
    });
    switchGameBtn?.addEventListener('click', () => {
      const targetGameId = gameSelect?.value || otherGames[0]?.id;
      const rawChosenPack = (resultPackSelect?.value || '').trim();
      if (!targetGameId) return;
      const chosenPack = sanitizePackForGame(rawChosenPack, targetGameId);
      saveCurrentSessionPrefs(chosenPack);
      clearTurnTimer(true);
      const targetUrl = resolveGamePageUrl(targetGameId, chosenPack);
      track('pass_and_play_switch_game', {
        from_game: matchState?.gameId || activeAdapter?.gameId || '',
        to_game: targetGameId,
        league_pack: chosenPack || 'current',
        round_number: matchState?.roundNumber || 1,
        useBeacon: true,
      });
      if (targetUrl && global.location) {
        if (typeof global.location.assign === 'function') {
          global.location.assign(targetUrl);
        } else {
          global.location.href = targetUrl;
        }
      }
    });
    rematchBtn?.addEventListener('click', () => {
      const chosenPack =
        resultPackSelect && typeof resultPackSelect.value === 'string'
          ? resultPackSelect.value.trim()
          : undefined;
      rematch(rematchBtn, chosenPack !== undefined ? { packSlug: chosenPack } : undefined);
    });
    document.getElementById('fa-pnp-back-solo-btn')?.addEventListener('click', () => exitToSolo());
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeResultModal();
    });

    openModalDialog('result', backdrop, rematchBtn, triggerEl);
  }

  async function rematch(btnEl, opts) {
    if (!matchState || !activeAdapter) return;
    const liveActive = isLiveRoomActive();
    if (!liveActive) {
      clearTurnTimer(false);
    }
    const savedBtnLabel = btnEl?.textContent || '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = t('loadingNext');
    }

    let errorToastShown = false;
    const notifyPackLoadError = () => {
      if (!errorToastShown) {
        errorToastShown = true;
        toastInfo(t('packLoadErr'));
      }
    };

    try {
      const activeGameId = matchState.gameId || activeAdapter.gameId || '';
      const hasExplicitPack = typeof opts?.packSlug === 'string';
      const rawRequestedPack = hasExplicitPack ? opts.packSlug.trim() : '';
      const requestedPack = sanitizePackForGame(rawRequestedPack, activeGameId);
      let next = null;
      let restoreInitial = false;
      let restoredPuzzleId = null;

      let nextPackSlug = matchState.packSlug || '';
      let nextPackIndex = Number(matchState.packIndex) || 0;
      let nextPackCount = Number(matchState.packCount) || 0;
      let nextPuzzleNum = Number(matchState.puzzleNum) || 1;
      let nextPuzzleLabel = matchState.puzzleLabel || '';

      if (hasExplicitPack && requestedPack === '' && matchState.packSlug) {
        const activeLeague = getActiveLeagueSession(activeGameId);
        if (activeLeague) {
          const activeIdx = Number.isFinite(Number(activeLeague.index))
            ? Number(activeLeague.index)
            : 0;
          const activeTotal = Number.isFinite(Number(activeLeague.total))
            ? Number(activeLeague.total)
            : 0;
          const leaguePuzzleNum =
            Number(activeLeague.puzzleNum) ||
            matchState.initialPuzzleNum ||
            Number(activeAdapter.getPuzzleNum?.()) ||
            1;
          nextPackSlug = activeLeague.slug;
          nextPackIndex = activeIdx;
          nextPackCount = activeTotal;
          nextPuzzleNum = leaguePuzzleNum;
          nextPuzzleLabel = `${formatPackName(activeLeague.slug, activeLeague.leagueName)} · ${t('puzzleHash')}${activeIdx + 1}`;
          restoredPuzzleId = activeLeague.puzzleId ?? leaguePuzzleNum;
        } else {
          nextPackSlug = '';
          nextPackIndex = 0;
          nextPackCount = 0;
          const dailyNum =
            matchState.initialPuzzleNum || Number(activeAdapter.getPuzzleNum?.()) || 1;
          nextPuzzleNum = dailyNum;
          nextPuzzleLabel = `${t('dailyPuzzle')} #${dailyNum}`;
        }
        if (!liveActive) {
          matchState.playedKeys.clear();
          matchState.packSlug = nextPackSlug;
          matchState.packIndex = nextPackIndex;
          matchState.packCount = nextPackCount;
          matchState.puzzleNum = nextPuzzleNum;
          matchState.puzzleLabel = nextPuzzleLabel;
          if (nextPackSlug) {
            matchState.playedKeys.add(`league:${nextPackSlug}:${nextPackIndex}`);
          } else {
            matchState.playedKeys.add(`archive:${nextPuzzleNum}`);
          }
          saveCurrentSessionPrefs(nextPackSlug);
        }
        restoreInitial = true;
      } else if (requestedPack && requestedPack !== matchState.packSlug) {
        try {
          next = await loadLeaguePackPuzzle(requestedPack, activeAdapter.gameId, 0);
          nextPackSlug = requestedPack;
          nextPackIndex = next.meta.packIndex;
          nextPackCount = next.meta.packCount;
          if (!liveActive) {
            matchState.packSlug = requestedPack;
            matchState.packIndex = next.meta.packIndex;
            matchState.packCount = next.meta.packCount;
            matchState.playedKeys.clear();
            matchState.playedKeys.add(`league:${requestedPack}:${next.meta.packIndex}`);
            saveCurrentSessionPrefs(requestedPack);
          }
        } catch (_) {
          notifyPackLoadError();
          next = await loadNextRematchPuzzle({
            onError: notifyPackLoadError,
            mutateState: !liveActive,
          });
        }
      } else {
        next = await loadNextRematchPuzzle({
          onError: notifyPackLoadError,
          mutateState: !liveActive,
        });
      }

      if (next) {
        nextPuzzleNum = next.meta.puzzleNum;
        nextPuzzleLabel = next.meta.label;
        if (next.meta.packSlug !== undefined) nextPackSlug = next.meta.packSlug;
        if (next.meta.packIndex !== undefined) nextPackIndex = next.meta.packIndex;
        if (next.meta.packCount !== undefined) nextPackCount = next.meta.packCount;
      }

      if (liveActive) {
        const remRes = await liveApiPost({
          type: 'rematch_live_room',
          code: liveRoomState.code,
          participantId: getLiveParticipantId(),
          expectedTurnVersion: Number(liveRoomState.turnVersion) || 0,
          packSlug: nextPackSlug || '',
          packIndex: Number(nextPackIndex) || 0,
          packCount: Number(nextPackCount) || 0,
          puzzleNum: Number(nextPuzzleNum) || 1,
          puzzleId: String(next?.meta?.puzzleId ?? restoredPuzzleId ?? nextPuzzleNum),
          puzzleLabel: nextPuzzleLabel || '',
        });
        if (remRes?.ok && remRes.data?.room) {
          const wasFallback = Boolean(next?.meta?.usedFallback);
          const prevRound = matchState ? matchState.roundNumber : 0;
          await applyRemoteRoomSnapshot(remRes.data.room, { forceRender: true });
          if (matchState && Number(remRes.data.room.roundNumber) > prevRound) {
            if (wasFallback) {
              matchState.fallbackPackIndex = (matchState.fallbackPackIndex || 0) + 1;
            }
            if (remRes.data.status === 'success') {
              track('pass_and_play_rematch', {
                game_id: matchState.gameId,
                league_pack: matchState.packSlug || 'current',
                round_number: matchState.roundNumber,
                puzzle_num: matchState.puzzleNum,
              });
            }
          }
          return;
        }
        toastInfo(
          remRes?.data?.status === 'not_found' ? t('liveRoomNotFound') : t('liveNetworkErr')
        );
        return;
      }

      matchState.roundNumber += 1;
      matchState.startingIndex ^= 1;
      matchState.activeIndex = matchState.startingIndex;
      matchState.ended = false;
      matchState.turnTimeRemaining = matchState.shotClockSeconds || 0;
      matchState.slotOwners = Object.create(null);
      matchState.players.forEach((p) => {
        p.score = 0;
        p.lives = matchState.livesPerPlayer;
        p.hintsUsed = 0;
        p.maxHints = HINTS_PER_PLAYER_PER_ROUND;
      });

      if (next) {
        matchState.puzzleNum = next.meta.puzzleNum;
        matchState.puzzleLabel = next.meta.label;
        if (next.meta.packIndex !== undefined) matchState.packIndex = next.meta.packIndex;
        if (next.meta.packCount !== undefined) matchState.packCount = next.meta.packCount;
      }

      closeResultModal({ restoreFocus: false });
      restoreGuessPanelVisibility();
      resetVarStateForMatch();

      activeAdapter.resetBoardForMatch?.(next ? next.puzzleData : null, {
        puzzleNum: matchState.puzzleNum,
        puzzleId: next?.meta?.puzzleId ?? restoredPuzzleId ?? matchState.puzzleNum,
        livesPerPlayer: matchState.livesPerPlayer,
        isRematch: true,
        restoreInitial,
      });

      renderHud();
      startTurnTimer();
      focusMatchControl();

      track('pass_and_play_rematch', {
        game_id: matchState.gameId,
        league_pack: matchState.packSlug || 'current',
        round_number: matchState.roundNumber,
        puzzle_num: matchState.puzzleNum,
      });
    } catch (_) {
      notifyPackLoadError();
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = savedBtnLabel || t('rematchBtn');
      }
    }
  }

  function exitToSolo() {
    hudConfirmOpen = false;
    clearTurnTimer(true);
    if (isLiveRoomActive()) {
      stopLivePolling();
      liveRoomState = null;
      updateUrlWithRoomCode('');
      syncRemoteControlLocks();
    }
    closeLiveWaitingLobby({ restoreFocus: false });
    if (matchState) {
      const p1 = matchState.players?.[0];
      const p2 = matchState.players?.[1];
      track('pass_and_play_exit', {
        game_id: matchState.gameId,
        league_pack: matchState.packSlug || 'current',
        round_number: matchState.roundNumber,
        p1_score: p1 ? p1.score : 0,
        p2_score: p2 ? p2.score : 0,
        reason: matchState.ended ? 'post_match' : 'mid_match',
      });
    }
    closeSetupModal();
    closeResultModal();
    removeHud();
    restoreSoloControls();
    const adapter = activeAdapter;
    matchState = null;
    restoreSoloVarState();
    if (adapter && typeof adapter.exitToSolo === 'function') {
      adapter.exitToSolo();
    }
  }

  function applySlotOwnerClass(el, owner) {
    if (!el || !el.classList) return;
    el.classList.remove('fa-pnp-slot-p1', 'fa-pnp-slot-p2');
    if (!owner) return;
    el.classList.add(owner.index === 0 ? 'fa-pnp-slot-p1' : 'fa-pnp-slot-p2');
  }

  function createEngineAdapter(config) {
    const cfg = config || {};
    const getEl = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
    const resolveRef = (val) => (typeof val === 'function' ? val() : val);

    function clearVarPendingLoss(opts) {
      const vl = resolveRef(cfg.varLifecycle);
      if (vl && typeof vl.clearPendingLoss === 'function') {
        if (opts !== undefined) {
          vl.clearPendingLoss(opts);
        } else {
          vl.clearPendingLoss();
        }
      }
    }

    function resetBoardForMatch(newData, meta) {
      if (typeof cfg.beforeReset === 'function') cfg.beforeReset(newData, meta);
      if (cfg.clearPendingLossOnReset !== false) {
        clearVarPendingLoss({ preserveStorage: true });
      }
      if (newData && typeof newData === 'object') {
        if (typeof cfg.applyPuzzleData === 'function') cfg.applyPuzzleData(newData, meta);
      } else if (meta?.restoreInitial) {
        if (typeof cfg.restoreInitialPuzzle === 'function') cfg.restoreInitialPuzzle(meta);
      }
      if (typeof cfg.resetState === 'function') cfg.resetState(newData, meta);

      if (cfg.wrongGuesses !== undefined || cfg.wrongGuessesFallbackDom) {
        const wg = resolveRef(cfg.wrongGuesses);
        if (wg && typeof wg.clear === 'function') {
          wg.clear();
        } else if (cfg.wrongGuessesFallbackDom) {
          const wgSec = getEl('wrong-guesses-section');
          const wgBox = getEl('wrong-guesses-container');
          if (wgSec) wgSec.classList.add('hidden');
          if (wgBox) wgBox.textContent = '';
        }
      }
      if (cfg.resetWrongCountEl) {
        const wrongEl = getEl('wrong-count');
        if (wrongEl) wrongEl.textContent = '0';
      }

      const livesCtrl = resolveRef(cfg.livesCtrl);
      if (livesCtrl && typeof livesCtrl.set === 'function') {
        const targetLives =
          cfg.useMetaLivesPerPlayer && meta?.livesPerPlayer
            ? meta.livesPerPlayer
            : cfg.initialLives;
        if (cfg.silentLivesReset) {
          livesCtrl.set(targetLives, { silent: true });
        } else {
          livesCtrl.set(targetLives);
        }
      }

      if (typeof cfg.beforePanelReset === 'function') cfg.beforePanelReset(newData, meta);

      if (cfg.hideEndgameSummary) {
        getEl('endgame-summary-section')?.classList?.add('hidden');
      }

      const gpMode = cfg.guessPanelMode === undefined ? 'display' : cfg.guessPanelMode;
      if (gpMode && gpMode !== 'none') {
        const gp = getEl('fa-guess-panel');
        if (gp) {
          if (gpMode === 'class-and-display') {
            gp.classList?.remove('hidden');
          }
          gp.style.display = '';
        }
      }

      if (Array.isArray(cfg.showOnReset)) {
        for (const id of cfg.showOnReset) {
          getEl(id)?.classList?.remove('hidden');
        }
      }
      if (Array.isArray(cfg.hideOnReset)) {
        for (const id of cfg.hideOnReset) {
          getEl(id)?.classList?.add('hidden');
        }
      }

      if (cfg.clearInputOnReset) {
        const input = getEl(
          typeof cfg.clearInputOnReset === 'string' ? cfg.clearInputOnReset : 'guess-input'
        );
        if (input) input.value = '';
      }
      if (cfg.resetDropdownOnReset) {
        const dd = resolveRef(cfg.dropdown);
        if (dd) {
          if (typeof dd.clearSelection === 'function') dd.clearSelection();
          if (cfg.resetDropdownOnReset === 'clear-and-reset' && typeof dd.reset === 'function') {
            dd.reset();
          }
        }
      }

      if (typeof cfg.onAfterReset === 'function') cfg.onAfterReset(newData, meta);
    }

    function exitToSolo() {
      if (typeof cfg.beforeExit === 'function') cfg.beforeExit();
      if (typeof cfg.restoreInitialOnExit === 'function') {
        cfg.restoreInitialOnExit();
      } else if (typeof cfg.restoreInitialPuzzle === 'function') {
        cfg.restoreInitialPuzzle();
      }
      resetBoardForMatch();
      if (Array.isArray(cfg.showOnExit)) {
        for (const id of cfg.showOnExit) {
          getEl(id)?.classList?.remove('hidden');
        }
      }
      const persistence = resolveRef(cfg.persistence);
      if (persistence && typeof persistence.checkPlayed === 'function') {
        const played = persistence.checkPlayed();
        const shouldRestore = typeof cfg.isGameOver === 'function' ? !cfg.isGameOver() : !played;
        if (shouldRestore && typeof persistence.restore === 'function') {
          persistence.restore();
        }
      }
      if (typeof cfg.onAfterExit === 'function') cfg.onAfterExit();
    }

    function revealAllRemaining() {
      if (typeof cfg.revealAllRemaining === 'function') {
        return cfg.revealAllRemaining();
      }
      if (cfg.clearPendingLossOnReveal !== false) {
        clearVarPendingLoss();
      }
      if (typeof cfg.setGameOver === 'function') cfg.setGameOver(true);
      const revealGpMode = cfg.revealGuessPanelMode;
      if (revealGpMode && revealGpMode !== 'none') {
        const gp = getEl('fa-guess-panel');
        if (gp) {
          if (revealGpMode === 'class') {
            gp.classList?.add('hidden');
          } else if (revealGpMode === 'display') {
            gp.style.display = 'none';
          }
        }
      }
      if (Array.isArray(cfg.hideOnReveal)) {
        for (const id of cfg.hideOnReveal) {
          getEl(id)?.classList?.add('hidden');
        }
      }
      if (cfg.blurInputOnReveal) {
        const input = getEl(
          typeof cfg.blurInputOnReveal === 'string' ? cfg.blurInputOnReveal : 'guess-input'
        );
        if (input && typeof input.blur === 'function') input.blur();
      }
      if (typeof cfg.onRevealAll === 'function') cfg.onRevealAll();
    }

    const adapter = {
      gameId: cfg.gameId,
      accentColor: cfg.accentColor,
      initialLives: cfg.initialLives,
      anchorSelector: cfg.anchorSelector,
      getPuzzleNum: cfg.getPuzzleNum,
      getMaxBackDays: cfg.getMaxBackDays,
      resetBoardForMatch,
      exitToSolo,
      revealAllRemaining,
    };
    if (cfg.supportsHints !== undefined) adapter.supportsHints = cfg.supportsHints;
    if (typeof cfg.getRevealedAnswer === 'function') {
      adapter.getRevealedAnswer = cfg.getRevealedAnswer;
    }
    if (typeof cfg.tagSlot === 'function') adapter.tagSlot = cfg.tagSlot;
    if (typeof cfg.replayReveal === 'function') adapter.replayReveal = cfg.replayReveal;
    return adapter;
  }

  global.FootyPassAndPlay = {
    createEngineAdapter,
    openSetup,
    startMatch,
    isActive,
    getActivePlayer,
    getOwner,
    getWinnerInfo,
    getState: () =>
      matchState
        ? {
            ...matchState,
            series: matchState.series
              ? { ...matchState.series }
              : { p1Wins: 0, p2Wins: 0, draws: 0 },
            players: matchState.players.map((p) => ({ ...p })),
            slotOwners: { ...matchState.slotOwners },
          }
        : null,
    isTimerRunning: () => shotClockInterval !== null,
    startTurnTimer,
    onGuessResult,
    onReveal,
    onTurnAdvance,
    onMatchEnd,
    closeResultModal,
    reopenResultModal,
    canUseHint,
    consumeHint,
    syncPromptLabel: updatePromptLabel,
    rematch,
    exitToSolo,
    buildShareOptions,
    sanitizePlayerName,
    resolveGamesBase,
    resolveGamePageUrl,
    readSessionPrefs,
    saveSessionPrefs,
    unwrapPuzzlePayload,
    createOwnerBadgeElement,
    renderOwnerBadgeHtml,
    applySlotOwnerClass,
    loadLeaguePackPuzzle,
    prefetchLeaguePackPuzzle,
    createLiveRoom,
    joinLiveRoom,
    isLiveRoomActive,
    isLocalPlayersTurn,
    isReplayingRemoteMove: () => isReplayingRemoteMove,
    getLiveRoomState: () => (liveRoomState ? { ...liveRoomState } : null),
    normalizeRoomCode,
    formatRoomCode,
    buildLiveRoomUrl,
    pollLiveRoomOnce,
    stopLivePolling,
    LEAGUE_PACKS,
    SUPPORTED_GAMES,
    SHOT_CLOCK_OPTIONS,
  };
})();
