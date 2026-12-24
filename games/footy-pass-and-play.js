/**
 * FootyPassAndPlay — Standalone lazy-loaded local 2-player Pass & Play controller.
 *
 * Loaded on demand when the user clicks "Pass & Play" or visits ?mode=pass-and-play
 * on any of the 10 turn-friendly modes:
 *   this_and_that, anyone_but, passport_fc, top_transfers, top_scorers, more_or_less,
 *   linem_up, teammates, player_chain, transfer_destination
 *
 * Holds all match state strictly in memory — never mutates FootyStorage / localStorage.
 */
(function (global) {
  'use strict';

  const MAX_NAME_LEN = 16;
  const DEFAULT_LIVES_OPTIONS = [3, 5, 7];
  const SHOT_CLOCK_OPTIONS = [0, 15, 30, 45];
  const SHOT_CLOCK_URGENT_SEC = 5;
  const SHOT_CLOCK_ANNOUNCE_THRESHOLDS = [10, 5];
  const SESSION_STORAGE_KEY = 'fa_pnp_session_prefs_v1';
  const HINTS_PER_PLAYER_PER_ROUND = 1;
  const SUPPORTED_GAMES = [
    { id: 'this_and_that', file: 'this_and_that.html', en: 'This & That', es: 'Esto y Aquello' },
    { id: 'anyone_but', file: 'anyone_but.html', en: 'Anyone But', es: 'Cualquiera Menos' },
    { id: 'passport_fc', file: 'passport_fc.html', en: 'Passport FC', es: 'Pasaporte FC' },
    { id: 'top_transfers', file: 'top_transfers.html', en: 'Top Transfers', es: 'Top Fichajes' },
    { id: 'top_scorers', file: 'top_scorers.html', en: 'Top Scorers', es: 'Máximos Goleadores' },
    { id: 'more_or_less', file: 'more_or_less.html', en: 'More or Less', es: 'Más o Menos' },
    { id: 'linem_up', file: 'linem_up.html', en: "Lin'em Up", es: 'Once Inicial' },
    { id: 'teammates', file: 'teammates.html', en: 'Teammates', es: 'Compañeros' },
    {
      id: 'player_chain',
      file: 'player_chain.html',
      en: 'Player Chain',
      es: 'Cadena de Jugadores',
    },
    {
      id: 'transfer_destination',
      file: 'transfer_destination.html',
      en: 'Transfer Destination',
      es: 'Destino de Fichaje',
    },
  ];
  const LEAGUE_PACKS = [
    { slug: '', en: 'Current Puzzle', es: 'Reto Actual' },
    { slug: 'champions-league', en: 'Champions League Pack', es: 'Pack Champions League' },
    { slug: 'premier-league', en: 'Premier League Pack', es: 'Pack Premier League' },
    { slug: 'la-liga', en: 'La Liga Pack', es: 'Pack La Liga' },
    { slug: 'serie-a', en: 'Serie A Pack', es: 'Pack Serie A' },
    { slug: 'bundesliga', en: 'Bundesliga Pack', es: 'Pack Bundesliga' },
    { slug: 'ligue-1', en: 'Ligue 1 Pack', es: 'Pack Ligue 1' },
    { slug: 'world-cup', en: 'World Cup Pack', es: 'Pack Mundial' },
  ];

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
      dailyPuzzle: 'Daily Puzzle',
      puzzleHash: 'Puzzle #',
      promptSuffix: 'ENTER A QUALIFYING FOOTBALLER:',
      promptMoreOrLess: 'MORE OR LESS?',
      turnAnnounce: '{name} — your turn!',
      winsTitle: '{name} WINS!',
      drawTitle: "IT'S A DRAW!",
      matchOverSub: 'Pass & Play Match Complete',
      scoreLabel: 'Score',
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
      shotClockSec: '{n}s',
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
      dailyPuzzle: 'Reto Diario',
      puzzleHash: 'Reto #',
      promptSuffix: 'ESCRIBE UN FUTBOLISTA VÁLIDO:',
      promptMoreOrLess: '¿MÁS O MENOS?',
      turnAnnounce: '¡Turno de {name}!',
      winsTitle: '¡GANA {name}!',
      drawTitle: '¡EMPATE!',
      matchOverSub: 'Duelo Pasar y Jugar Finalizado',
      scoreLabel: 'Puntos',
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
      whatsappBtn: 'WhatsApp',
      saveImageBtn: 'Guardar Imagen',
      savingImageBtn: 'Generando...',
      loadingNext: 'Cargando siguiente reto...',
      packLoadErr: 'No se pudo cargar el Pack de Liga. Usando el reto actual.',
      noMorePuzzles: '¡No quedan retos sin jugar en este pack — empezando de nuevo!',
      heartsAria: '{n} vidas restantes',
      hintBadge: '💡 {rem}/{max}',
      hintAriaAvail: '{n} pista restante esta ronda',
      hintAriaUsed: 'Pista usada esta ronda',
      hintLimitReached: '{name} ya usó su pista en esta ronda.',
      winnerTag: 'GANADOR',
      drawTag: 'EMPATE',
    },
  };

  function isEs() {
    if (global.FootyI18n && typeof global.FootyI18n.isSpanish === 'function') {
      return Boolean(global.FootyI18n.isSpanish());
    }
    if (global.FootyUI && typeof global.FootyUI.isSpanishLocale === 'function') {
      return Boolean(global.FootyUI.isSpanishLocale());
    }
    return (
      typeof document !== 'undefined' &&
      String(document.documentElement?.lang || '')
        .toLowerCase()
        .startsWith('es')
    );
  }

  function t(key, vars) {
    const lang = isEs() ? 'es' : 'en';
    let str = STRINGS[lang][key] ?? STRINGS.en[key] ?? key;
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
    if (path.includes('/es/ligas/')) return '../../../../games/';
    if (path.includes('/leagues/')) return '../../../games/';
    if (path.includes('/es/games/')) return '../../games/';
    return '../games/';
  }

  function resolveGamePageUrl(gameId, packSlug) {
    const game = SUPPORTED_GAMES.find((g) => g.id === gameId);
    if (!game) return '';
    const gamesBase = resolveGamesBase();
    const rootBase = gamesBase.replace(/games\/$/, '');
    const pageBase = isEs() ? `${rootBase}es/games/${game.file}` : `${gamesBase}${game.file}`;
    const params = ['mode=pass-and-play'];
    if (packSlug) params.push(`league=${encodeURIComponent(packSlug)}`);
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
    if (packObj) return isEs() ? packObj.es : packObj.en;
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

      html[data-theme="light"] {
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

        --fa-pnp-heart: #e11d48;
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

      html[data-contrast="high"] {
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

      html[data-theme="light"][data-contrast="high"] {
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

      .fa-pnp-hud {
        margin: 0 auto 1rem;
        max-width: 42rem;
        width: 100%;
        display: flex;
        flex-direction: column;
        gap: 0.6rem;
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
        padding: 0.35rem 0.75rem;
        border-radius: 9999px;
        background: var(--fa-pnp-pack-bg);
        border: 1px solid var(--fa-pnp-pack-border);
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.72rem;
        font-weight: 700;
        color: var(--fa-pnp-pack-text);
      }
      .fa-pnp-meta-left {
        display: inline-flex;
        align-items: center;
        gap: 0.45rem;
        flex-wrap: wrap;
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
        background: rgba(56, 189, 248, 0.16);
        border: 1px solid rgba(56, 189, 248, 0.45);
        color: #7dd3fc;
        white-space: nowrap;
      }
      .fa-pnp-timer-pill.is-urgent {
        background: rgba(239, 68, 68, 0.22);
        border-color: #ef4444;
        color: #fca5a5;
        animation: fa-pnp-timer-pulse 0.85s ease-in-out infinite;
      }
      @keyframes fa-pnp-timer-pulse {
        0%, 100% { transform: scale(1); box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.45); }
        50% { transform: scale(1.04); box-shadow: 0 0 0 4px rgba(239, 68, 68, 0); }
      }
      @media (prefers-reduced-motion: reduce) {
        .fa-pnp-timer-pill.is-urgent {
          animation: none;
          border-width: 2px;
          background: rgba(239, 68, 68, 0.3);
          color: #ffffff;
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
        width: 100%;
        max-width: 26rem;
        max-height: 94vh;
        overflow-y: auto;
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
        padding: 0.5rem 0.7rem;
        font-size: 0.82rem;
      }
      .fa-pnp-btn-go {
        flex: 0 0 auto;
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
        border-radius: 0.7rem;
        padding: 0.55rem 0.5rem;
        background: var(--fa-pnp-control-bg);
        border: 1.5px solid var(--fa-pnp-border);
        color: var(--fa-pnp-text-secondary);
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
      @media (max-width: 520px) {
        .fa-pnp-board {
          gap: 0.55rem;
        }
        .fa-pnp-tile {
          padding: 0.65rem 0.7rem;
          gap: 0.45rem;
        }
        .fa-pnp-turn-pill {
          font-size: 0.58rem;
          padding: 0.14rem 0.38rem;
          letter-spacing: 0.02em;
        }
        .fa-pnp-tile-bottom {
          flex-direction: column;
          align-items: stretch;
          gap: 0.4rem;
        }
        .fa-pnp-name {
          width: 100%;
          font-size: 0.92rem;
          line-height: 1.2;
        }
        .fa-pnp-tile-bottom .fa-pnp-tile-stats {
          width: 100%;
          justify-content: space-between;
          gap: 0.25rem;
        }
        .fa-pnp-hearts {
          font-size: 0.76rem;
          gap: 0.06rem;
        }
      }
      html[data-theme="light"] .fa-pnp-timer-pill {
        background: rgba(2, 132, 199, 0.12);
        border-color: rgba(2, 132, 199, 0.45);
        color: #0369a1;
      }
      html[data-theme="light"] .fa-pnp-timer-pill.is-urgent {
        background: rgba(220, 38, 38, 0.14);
        border-color: #dc2626;
        color: #991b1b;
      }
      html[data-contrast="high"] .fa-pnp-timer-pill {
        background: #0c1b29;
        border-color: var(--fa-error-hex, #38bdf8);
        color: var(--fa-negative-text, #bae6fd);
      }
      html[data-contrast="high"] .fa-pnp-timer-pill.is-urgent {
        background: #24160e;
        border-color: var(--fa-correct-hex, #f5793a);
        color: var(--fa-positive-text, #ffcfb3);
      }
      html[data-theme="light"][data-contrast="high"] .fa-pnp-timer-pill {
        background: #e0f2fe;
        border-color: #075985;
        color: #0c4a6e;
      }
      html[data-theme="light"][data-contrast="high"] .fa-pnp-timer-pill.is-urgent {
        background: #ffedd5;
        border-color: #8c2d0b;
        color: #7c2d12;
      }
      @media (prefers-reduced-motion: reduce) {
        html[data-theme="light"] .fa-pnp-timer-pill.is-urgent {
          background: rgba(220, 38, 38, 0.2);
          color: #7f1d1d;
        }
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

  function resetVarStateForMatch() {
    if (typeof global.FootyUI?.resetVarState === 'function') {
      global.FootyUI.resetVarState();
    } else {
      const vs = global.FootyUI?.getVarState?.();
      if (vs) {
        vs.checkedPlayers?.clear?.();
        vs.tokens = 1;
        vs.successfulUses = 0;
        vs.maxSuccess = 3;
      }
    }
  }

  function restoreSoloVarState() {
    if (!soloVarSnapshot) return;
    const snap = soloVarSnapshot;
    soloVarSnapshot = null;
    if (typeof global.FootyUI?.resetVarState === 'function') {
      global.FootyUI.resetVarState(snap);
    } else {
      const vs = global.FootyUI?.getVarState?.();
      if (vs) {
        if (vs.checkedPlayers && typeof vs.checkedPlayers.clear === 'function') {
          vs.checkedPlayers.clear();
          snap.checkedPlayers.forEach((p) => vs.checkedPlayers.add(p));
        }
        vs.tokens = snap.tokens;
        vs.successfulUses = snap.successfulUses;
        vs.maxSuccess = snap.maxSuccess;
      }
    }
  }
  let packCache = Object.create(null); // slug:gameId -> { manifest, chunks: {} }
  let poolCache = Object.create(null); // poolUrl -> Promise<poolData>
  let originalPromptText = null;
  let hiddenSoloNodes = [];
  let shotClockInterval = null;
  let visibilityHandler = null;

  function isAnyModalOpen() {
    if (typeof document === 'undefined') return false;
    const modalIds = [
      'fa-pnp-setup-modal',
      'fa-pnp-result-modal',
      'how-to-play-modal',
      'result-modal',
      'fa-confirm-modal',
    ];
    for (const id of modalIds) {
      const el = document.getElementById(id);
      if (!el) continue;
      const isHidden = Boolean(el.classList?.contains?.('hidden')) || el.style?.display === 'none';
      if (!isHidden) return true;
    }
    return false;
  }

  function isTimerPaused() {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return true;
    return isAnyModalOpen();
  }

  function clearTurnTimer(detachVisibility) {
    if (shotClockInterval !== null && typeof clearInterval === 'function') {
      clearInterval(shotClockInterval);
    }
    shotClockInterval = null;
    if (detachVisibility && visibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener?.('visibilitychange', visibilityHandler);
      visibilityHandler = null;
    }
  }

  function updateTimerBadge() {
    if (!matchState || typeof document === 'undefined') return;
    const sec = Math.max(0, Number(matchState.turnTimeRemaining) || 0);
    const badge = document.getElementById('fa-pnp-timer-badge');
    if (!badge) return;
    badge.textContent = `⏱ ${sec}s`;
    badge.setAttribute('data-seconds', String(sec));
    badge.classList?.toggle?.('is-urgent', sec <= SHOT_CLOCK_URGENT_SEC);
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
    const activePlayer = matchState.players[matchState.activeIndex];
    if (!activePlayer) return;
    activePlayer.lives = Math.max(0, activePlayer.lives - 1);
    global.FootyUI?.playSfx?.('wrong');
    if (global.FootyUI?.toast) {
      global.FootyUI.toast(t('timeoutToast', { name: activePlayer.name }), 'info');
    }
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
    if (isTimerPaused()) return;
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

  function hideSoloControls() {
    hiddenSoloNodes.forEach(({ el, prevDisplay }) => {
      if (el) el.style.display = prevDisplay || '';
    });
    hiddenSoloNodes = [];
    if (typeof document === 'undefined') return;
    const hideEl = (el) => {
      if (!el) return;
      hiddenSoloNodes.push({ el, prevDisplay: el.style.display });
      el.style.display = 'none';
    };
    const livesBar = document.getElementById('fa-lives-bar');
    if (livesBar) hideEl(livesBar);
    else hideEl(document.getElementById('status-hud')?.querySelector?.('[data-fa-heart]'));
    hideEl(document.getElementById('fa-league-mode-bar'));
    hideEl(document.getElementById('fa-oc-lobby-btn'));
    const triggerBtn = document.getElementById('pnp-trigger-btn');
    if (triggerBtn) {
      triggerBtn.setAttribute('aria-pressed', 'true');
      triggerBtn.classList.add('fa-pnp-trigger-active');
    }
  }

  function restoreSoloControls() {
    hiddenSoloNodes.forEach(({ el, prevDisplay }) => {
      if (el) el.style.display = prevDisplay || '';
    });
    hiddenSoloNodes = [];
    if (typeof document === 'undefined') return;
    const promptEl =
      document.getElementById('active-step-label') ||
      document.querySelector?.('#fa-guess-panel label') ||
      document.getElementById('comparison-prompt');
    if (promptEl && originalPromptText !== null) {
      promptEl.textContent = originalPromptText;
      originalPromptText = null;
    }
    const triggerBtn = document.getElementById('pnp-trigger-btn');
    if (triggerBtn) {
      triggerBtn.setAttribute('aria-pressed', 'false');
      triggerBtn.classList.remove('fa-pnp-trigger-active');
    }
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
    return getHintsRemaining(playerIndex) > 0;
  }

  function consumeHint(opts) {
    if (!isActive()) return { allowed: true, pnp: false };
    if (matchState.ended) return { allowed: false, remaining: 0, pnp: true };
    const activePlayer = matchState.players[matchState.activeIndex];
    if (!activePlayer) return { allowed: false, remaining: 0, pnp: true };
    const max = Number.isFinite(activePlayer.maxHints)
      ? activePlayer.maxHints
      : HINTS_PER_PLAYER_PER_ROUND;
    const used = Number.isFinite(activePlayer.hintsUsed) ? activePlayer.hintsUsed : 0;
    if (used >= max) {
      if (!opts?.silent && global.FootyUI?.toast) {
        global.FootyUI.toast(t('hintLimitReached', { name: activePlayer.name }), 'info');
      }
      return {
        allowed: false,
        remaining: 0,
        used,
        max,
        playerIndex: activePlayer.index,
        pnp: true,
      };
    }
    activePlayer.hintsUsed = used + 1;
    const remaining = Math.max(0, max - activePlayer.hintsUsed);
    renderHud();
    return {
      allowed: true,
      remaining,
      used: activePlayer.hintsUsed,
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
    return isEs()
      ? `${t('turnPrefix')}${player.name.toUpperCase()}`
      : `${player.name.toUpperCase()}${t('turnSuffix')}`;
  }

  function buildTimerBadgeHtml(isActiveTile) {
    if (!isActiveTile || !matchState || matchState.ended || !(matchState.shotClockSeconds > 0)) {
      return '';
    }
    const sec = Math.max(
      0,
      Number.isFinite(matchState.turnTimeRemaining)
        ? matchState.turnTimeRemaining
        : matchState.shotClockSeconds
    );
    const urgentCls = sec <= SHOT_CLOCK_URGENT_SEC ? ' is-urgent' : '';
    return `<span class="fa-pnp-timer-pill${urgentCls}" id="fa-pnp-timer-badge" data-seconds="${sec}" aria-live="off" aria-hidden="true">⏱ ${sec}s</span>`;
  }

  function buildSeriesBadgeHtml() {
    if (!matchState || !matchState.series) return '';
    const { p1Wins, p2Wins, draws } = matchState.series;
    const total = p1Wins + p2Wins + draws;
    if (total === 0 && matchState.roundNumber <= 1) return '';
    const label =
      draws > 0
        ? t('seriesBadgeDraws', { p1: p1Wins, p2: p2Wins, d: draws })
        : t('seriesBadge', { p1: p1Wins, p2: p2Wins });
    return `<span class="fa-pnp-series-pill" id="fa-pnp-series-badge">${escapeHtml(label)}</span>`;
  }

  function formatTiebreakerLabel(tiebreaker) {
    if (tiebreaker === 'lives') return t('tiebreakerLives');
    if (tiebreaker === 'hints') return t('tiebreakerHints');
    return '';
  }

  function renderHud() {
    if (!matchState || typeof document === 'undefined') return;
    let hud = document.getElementById('fa-pnp-hud');
    if (!hud) {
      hud = document.createElement('section');
      hud.id = 'fa-pnp-hud';
      hud.className = 'fa-pnp-hud';
      hud.setAttribute('aria-label', t('badge'));
      const anchor =
        document.getElementById('fa-guess-panel') ||
        document.getElementById('arena-section') ||
        document.querySelector?.('main');
      if (anchor && anchor.parentNode) {
        anchor.parentNode.insertBefore(hud, anchor);
      } else if (document.body) {
        document.body.appendChild(hud);
      }
    }

    const packLabel = matchState.puzzleLabel || `${t('dailyPuzzle')} #${matchState.puzzleNum || 1}`;
    const p1 = matchState.players[0];
    const p2 = matchState.players[1];
    const p1Active = !matchState.ended && matchState.activeIndex === 0;
    const p2Active = !matchState.ended && matchState.activeIndex === 1;

    const tileClass = (idx, active, player) => {
      const parts = ['fa-pnp-tile'];
      if (player.lives <= 0) parts.push('is-out', 'is-waiting');
      else if (active) parts.push(idx === 0 ? 'is-active-p1' : 'is-active-p2');
      else parts.push('is-waiting');
      return parts.join(' ');
    };

    const buildHudHtml = () => `
      <div class="fa-pnp-meta-bar">
        <div class="fa-pnp-meta-left">
          <span class="fa-pnp-pack-pill" id="fa-pnp-pack-badge">
            <span class="fa-pnp-live-dot" aria-hidden="true"></span>
            <span id="fa-pnp-pack-label">${escapeHtml(packLabel)}</span>
          </span>
          <span class="fa-pnp-slot" id="fa-pnp-series-slot">${buildSeriesBadgeHtml()}</span>
        </div>
        <div class="fa-pnp-meta-actions">
          <button type="button" id="fa-pnp-end-btn" class="fa-pnp-link-btn">${escapeHtml(t('endMatch'))}</button>
          <button type="button" id="fa-pnp-exit-btn" class="fa-pnp-link-btn">${escapeHtml(t('soloExit'))}</button>
        </div>
      </div>
      <span id="fa-pnp-timer-sr" class="fa-pnp-sr-only" aria-live="polite" aria-atomic="true"></span>
      <div class="fa-pnp-board">
        <div class="${tileClass(0, p1Active, p1)}" id="fa-pnp-tile-0" data-pnp-active="${p1Active ? 'true' : 'false'}">
          <div class="fa-pnp-tile-top">
            <span class="fa-pnp-turn-pill" id="fa-pnp-turn-0">${escapeHtml(getTurnPillText(p1, p1Active))}</span>
            <div class="fa-pnp-tile-stats">
              <span class="fa-pnp-slot" id="fa-pnp-timer-slot-0">${buildTimerBadgeHtml(p1Active)}</span>
              <span class="fa-pnp-score" id="fa-pnp-score-0">${p1.score}</span>
            </div>
          </div>
          <div class="fa-pnp-tile-bottom">
            <span class="fa-pnp-name" id="fa-pnp-name-0">${escapeHtml(p1.name)}</span>
            <div class="fa-pnp-tile-stats">
              <span class="fa-pnp-slot" id="fa-pnp-hint-slot-0">${buildHintPillHtml(p1, 0)}</span>
              <span class="fa-pnp-slot" id="fa-pnp-hearts-slot-0">${buildHeartsHtml(p1.lives, p1.maxLives)}</span>
            </div>
          </div>
        </div>
        <div class="${tileClass(1, p2Active, p2)}" id="fa-pnp-tile-1" data-pnp-active="${p2Active ? 'true' : 'false'}">
          <div class="fa-pnp-tile-top">
            <span class="fa-pnp-turn-pill" id="fa-pnp-turn-1">${escapeHtml(getTurnPillText(p2, p2Active))}</span>
            <div class="fa-pnp-tile-stats">
              <span class="fa-pnp-slot" id="fa-pnp-timer-slot-1">${buildTimerBadgeHtml(p2Active)}</span>
              <span class="fa-pnp-score" id="fa-pnp-score-1">${p2.score}</span>
            </div>
          </div>
          <div class="fa-pnp-tile-bottom">
            <span class="fa-pnp-name" id="fa-pnp-name-1">${escapeHtml(p2.name)}</span>
            <div class="fa-pnp-tile-stats">
              <span class="fa-pnp-slot" id="fa-pnp-hint-slot-1">${buildHintPillHtml(p2, 1)}</span>
              <span class="fa-pnp-slot" id="fa-pnp-hearts-slot-1">${buildHeartsHtml(p2.lives, p2.maxLives)}</span>
            </div>
          </div>
        </div>
      </div>
    `;

    const existingPackLabel = hud._faMounted ? hud.querySelector?.('#fa-pnp-pack-label') : null;
    if (existingPackLabel) {
      existingPackLabel.textContent = packLabel;
      const seriesSlot = hud.querySelector?.('#fa-pnp-series-slot');
      if (seriesSlot) seriesSlot.innerHTML = buildSeriesBadgeHtml();

      const players = [
        { idx: 0, player: p1, active: p1Active },
        { idx: 1, player: p2, active: p2Active },
      ];
      players.forEach(({ idx, player, active }) => {
        const tile = hud.querySelector?.(`#fa-pnp-tile-${idx}`);
        if (tile) {
          tile.className = tileClass(idx, active, player);
          tile.setAttribute('data-pnp-active', active ? 'true' : 'false');
        }
        const turnEl = hud.querySelector?.(`#fa-pnp-turn-${idx}`);
        if (turnEl) turnEl.textContent = getTurnPillText(player, active);
        const timerSlot = hud.querySelector?.(`#fa-pnp-timer-slot-${idx}`);
        if (timerSlot) timerSlot.innerHTML = buildTimerBadgeHtml(active);
        const scoreEl = hud.querySelector?.(`#fa-pnp-score-${idx}`);
        if (scoreEl) scoreEl.textContent = String(player.score);
        const nameEl = hud.querySelector?.(`#fa-pnp-name-${idx}`);
        if (nameEl) nameEl.textContent = player.name;
        const hintSlot = hud.querySelector?.(`#fa-pnp-hint-slot-${idx}`);
        if (hintSlot) hintSlot.innerHTML = buildHintPillHtml(player, idx);
        const heartsSlot = hud.querySelector?.(`#fa-pnp-hearts-slot-${idx}`);
        if (heartsSlot) heartsSlot.innerHTML = buildHeartsHtml(player.lives, player.maxLives);
      });
    } else {
      hud.innerHTML = buildHudHtml();
      hud._faMounted = Boolean(hud.querySelector?.('#fa-pnp-pack-label'));
      const exitBtn =
        hud.querySelector?.('#fa-pnp-exit-btn') || document.getElementById('fa-pnp-exit-btn');
      const endBtn =
        hud.querySelector?.('#fa-pnp-end-btn') || document.getElementById('fa-pnp-end-btn');
      exitBtn?.addEventListener('click', () => exitToSolo());
      endBtn?.addEventListener('click', () => {
        if (matchState && !matchState.ended) onMatchEnd({ reason: 'manual_end' });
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
  }

  function removeModal(id) {
    if (typeof document === 'undefined') return;
    const el = document.getElementById(id);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function removeHud() {
    removeModal('fa-pnp-hud');
    if (typeof document !== 'undefined' && document.body?.dataset) {
      delete document.body.dataset.pnpCanHint;
    }
  }

  let setupFallbackKeyHandler = null;
  let resultFallbackKeyHandler = null;

  function getFootyDialog() {
    const dlg = global.FootyUI?.FootyDialog;
    return dlg && typeof dlg.open === 'function' && typeof dlg.close === 'function' ? dlg : null;
  }

  function clearFallbackKeyHandler(which) {
    if (which === 'setup' && setupFallbackKeyHandler) {
      if (typeof document !== 'undefined') {
        document.removeEventListener?.('keydown', setupFallbackKeyHandler);
      }
      setupFallbackKeyHandler = null;
    } else if (which === 'result' && resultFallbackKeyHandler) {
      if (typeof document !== 'undefined') {
        document.removeEventListener?.('keydown', resultFallbackKeyHandler);
      }
      resultFallbackKeyHandler = null;
    }
  }

  function closeSetupModal() {
    clearFallbackKeyHandler('setup');
    if (typeof document === 'undefined') return;
    const el = document.getElementById('fa-pnp-setup-modal');
    if (el) {
      getFootyDialog()?.close(el);
      if (el.parentNode) el.parentNode.removeChild(el);
    }
  }

  function closeResultModal() {
    clearFallbackKeyHandler('result');
    if (typeof document === 'undefined') return;
    const el = document.getElementById('fa-pnp-result-modal');
    if (el) {
      getFootyDialog()?.close(el);
      if (el.parentNode) el.parentNode.removeChild(el);
    }
  }

  // ── League Pack & Archive Puzzle Loader (In-Memory) ───────
  async function fetchJson(url) {
    if (typeof fetch !== 'function') throw new Error('fetch unavailable');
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

  function resolveLeaguePoolUrl(poolId, poolHash) {
    const q = poolHash ? `?v=${encodeURIComponent(poolHash)}` : '';
    return `${resolveGamesBase()}league-packs/_pools/${encodeURIComponent(poolId)}.json${q}`;
  }

  function isCompactPoolPayload(poolData) {
    return Boolean(
      poolData &&
      typeof poolData === 'object' &&
      !Array.isArray(poolData) &&
      (Array.isArray(poolData.valid_id_deltas) ||
        Array.isArray(poolData.valid_custom_ids) ||
        Array.isArray(poolData.valid_names_no_id))
    );
  }

  function isValidPoolPayload(poolData) {
    if (isCompactPoolPayload(poolData)) return true;
    return Boolean(
      Array.isArray(poolData) ||
      (poolData && typeof poolData === 'object' && Array.isArray(poolData.valid_players))
    );
  }

  function fetchLeaguePool(poolId, poolHash) {
    const url = resolveLeaguePoolUrl(poolId, poolHash);
    if (!poolCache[url]) {
      poolCache[url] = fetchJson(url)
        .then((poolData) => {
          if (!isValidPoolPayload(poolData)) {
            throw new Error('Invalid player_chain pool payload');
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

  async function hydratePuzzlePool(puzzleData, prefetchedPoolId, prefetchedPool) {
    const step0 = puzzleData && Array.isArray(puzzleData.steps) ? puzzleData.steps[0] : null;
    const poolRef = step0 && step0.valid_players_pool ? step0.valid_players_pool : null;
    if (!poolRef) return puzzleData;

    const poolId = typeof poolRef === 'string' ? poolRef : poolRef.id;
    const poolHash = typeof poolRef === 'object' && poolRef ? poolRef.v || poolRef.hash || '' : '';
    if (!poolId) {
      throw new Error('Invalid valid_players_pool reference');
    }

    const rawPoolData =
      prefetchedPool !== null && prefetchedPoolId === String(poolId)
        ? prefetchedPool
        : await fetchLeaguePool(poolId, poolHash);
    if (!isValidPoolPayload(rawPoolData)) {
      throw new Error('Invalid player_chain pool payload');
    }
    const poolData = clonePuzzlePayload(rawPoolData);

    if (isCompactPoolPayload(poolData)) {
      if (Array.isArray(poolData.valid_id_deltas)) {
        step0.valid_id_deltas = poolData.valid_id_deltas;
      }
      if (Array.isArray(poolData.valid_custom_ids)) {
        step0.valid_custom_ids = poolData.valid_custom_ids;
      }
      if (Array.isArray(poolData.valid_names_no_id)) {
        step0.valid_names_no_id = poolData.valid_names_no_id;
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
      delete step0.valid_players_pool;
      return puzzleData;
    }

    const validPlayers = Array.isArray(poolData)
      ? poolData
      : poolData && Array.isArray(poolData.valid_players)
        ? poolData.valid_players
        : null;
    if (!Array.isArray(validPlayers)) {
      throw new Error('Invalid player_chain pool payload');
    }
    step0.valid_players = validPlayers;
    if (!Array.isArray(poolData) && Array.isArray(poolData.valid_player_ids)) {
      step0.valid_player_ids = poolData.valid_player_ids;
    }
    delete step0.valid_players_pool;
    return puzzleData;
  }

  async function hydrateCachedPuzzlePool(puzzleData) {
    const step0 = puzzleData && Array.isArray(puzzleData.steps) ? puzzleData.steps[0] : null;
    const poolRef = step0 && step0.valid_players_pool ? step0.valid_players_pool : null;
    if (!poolRef) return puzzleData;
    const poolId = typeof poolRef === 'string' ? poolRef : poolRef.id;
    const poolHash = typeof poolRef === 'object' && poolRef ? poolRef.v || poolRef.hash || '' : '';
    if (!poolId) return null;
    const url = resolveLeaguePoolUrl(poolId, poolHash);
    if (!poolCache[url]) return null;
    try {
      const cachedPool = await poolCache[url];
      return await hydratePuzzlePool(puzzleData, String(poolId), cachedPool);
    } catch (_) {
      return null;
    }
  }

  function buildLeaguePackPuzzleResult(slug, entry, idx) {
    const count = Math.max(0, Number(entry?.manifest?.count) || 0);
    if (count <= 0) return null;
    const chunkSize =
      Number(entry.manifest?.chunk_size) > 0 ? Number(entry.manifest.chunk_size) : 10;
    const chunkIdx = Math.floor(idx / chunkSize);
    const chunk = entry.chunks?.[chunkIdx];
    if (!chunk) return null;
    const items = Array.isArray(chunk) ? chunk : Array.isArray(chunk?.puzzles) ? chunk.puzzles : [];
    const puzzle = items[idx % chunkSize];
    if (!puzzle) return null;
    const unwrapped = unwrapPuzzlePayload(puzzle);
    if (!unwrapped || typeof unwrapped !== 'object') return null;
    const cloned = clonePuzzlePayload(unwrapped);
    const packName = formatPackName(slug, slug);
    const pNum = Number(puzzle.puzzle_num ?? puzzle.puzzleNum) || idx + 1;
    const pId = resolvePuzzleId(puzzle, pNum);
    return {
      puzzleData: cloned,
      meta: {
        puzzleNum: pNum,
        puzzleId: pId,
        packSlug: slug,
        packIndex: idx,
        packCount: count,
        label: `${packName} · ${t('puzzleHash')}${idx + 1}`,
      },
    };
  }

  async function findCachedLeaguePackPuzzle(slug, gameId, startIdx, currentIdx, played) {
    const entry = packCache[`${slug}:${gameId}`];
    if (!entry || !entry.manifest || !entry.chunks) return null;
    const count = Math.max(0, Number(entry.manifest.count) || 0);
    if (count <= 0) return null;

    // Prefer an unplayed cached puzzle first
    for (let offset = 0; offset < count; offset++) {
      const idx = (startIdx + offset) % count;
      if (idx === currentIdx) continue;
      const key = `league:${slug}:${idx}`;
      if (played.has(key)) continue;
      const built = buildLeaguePackPuzzleResult(slug, entry, idx);
      if (!built) continue;
      const hydrated = await hydrateCachedPuzzlePool(built.puzzleData);
      if (!hydrated) continue;
      built.puzzleData = hydrated;
      played.add(key);
      return built;
    }

    // Fall back to any other already-cached puzzle in the active pack
    for (let offset = 0; offset < count; offset++) {
      const idx = (startIdx + offset) % count;
      if (idx === currentIdx) continue;
      const built = buildLeaguePackPuzzleResult(slug, entry, idx);
      if (!built) continue;
      const hydrated = await hydrateCachedPuzzlePool(built.puzzleData);
      if (!hydrated) continue;
      built.puzzleData = hydrated;
      return built;
    }

    return null;
  }

  async function loadLeaguePackPuzzle(slug, gameId, puzzleIndex) {
    const cacheKey = `${slug}:${gameId}`;
    const base = `${resolveGamesBase()}league-packs/${encodeURIComponent(slug)}/${encodeURIComponent(gameId)}`;
    let entry = packCache[cacheKey];
    if (!entry) {
      const manifest = await fetchJson(`${base}/index.json${resolveAssetVersionQuery()}`);
      entry = { manifest, chunks: Object.create(null) };
      packCache[cacheKey] = entry;
    }
    const count = Math.max(0, Number(entry.manifest?.count) || 0);
    if (count <= 0) throw new Error('Empty league pack');
    const idx = ((puzzleIndex % count) + count) % count;
    const chunkSize =
      Number(entry.manifest?.chunk_size) > 0 ? Number(entry.manifest.chunk_size) : 10;
    const chunkIdx = Math.floor(idx / chunkSize);

    const prefetchedPoolId =
      Array.isArray(entry.manifest?.puzzle_pools) && entry.manifest.puzzle_pools[idx]
        ? String(entry.manifest.puzzle_pools[idx])
        : '';
    const prefetchedPoolHash =
      prefetchedPoolId && entry.manifest?.pools && entry.manifest.pools[prefetchedPoolId]
        ? String(entry.manifest.pools[prefetchedPoolId])
        : '';

    const chunkPromise = entry.chunks[chunkIdx]
      ? Promise.resolve(entry.chunks[chunkIdx])
      : (() => {
          const ver = entry.manifest?.chunks?.[chunkIdx] || entry.manifest?.version || '';
          const q = ver ? `?v=${encodeURIComponent(ver)}` : '';
          return fetchJson(`${base}/c${chunkIdx}.json${q}`).then((loadedChunk) => {
            entry.chunks[chunkIdx] = loadedChunk;
            return loadedChunk;
          });
        })();
    const poolPromise =
      prefetchedPoolId && prefetchedPoolHash
        ? fetchLeaguePool(prefetchedPoolId, prefetchedPoolHash)
        : Promise.resolve(null);

    const [, prefetchedPool] = await Promise.all([chunkPromise, poolPromise]);
    const built = buildLeaguePackPuzzleResult(slug, entry, idx);
    if (!built) throw new Error('Invalid puzzle payload');
    await hydratePuzzlePool(built.puzzleData, prefetchedPoolId, prefetchedPool);
    return built;
  }

  async function loadNextRematchPuzzle(opts) {
    if (!matchState || !activeAdapter) return null;
    const gameId = activeAdapter.gameId;
    const played = matchState.playedKeys;
    const notifyError =
      opts && typeof opts.onError === 'function'
        ? opts.onError
        : () => {
            if (global.FootyUI?.toast) {
              global.FootyUI.toast(t('packLoadErr'), 'info');
            }
          };

    if (!matchState.packSlug) {
      const activeLeague = getActiveLeagueSession(gameId);
      if (activeLeague) {
        const activeIdx = Number.isFinite(Number(activeLeague.index))
          ? Number(activeLeague.index)
          : 0;
        matchState.packSlug = activeLeague.slug;
        matchState.packIndex = activeIdx;
        matchState.packCount = Number(activeLeague.total) || 0;
        played.add(`league:${activeLeague.slug}:${activeIdx}`);
      }
    }

    // 1. If a league pack was chosen or inherited from FootyLeagueMode, advance within that pack
    if (matchState.packSlug) {
      const slug = matchState.packSlug;
      const currentIdx = Number.isFinite(Number(matchState.packIndex))
        ? Number(matchState.packIndex)
        : 0;
      const startIdx = currentIdx + 1;
      const total = matchState.packCount > 0 ? matchState.packCount : 10;
      let candidateIdx = null;
      let isWrapAround = false;

      for (let offset = 0; offset < total; offset++) {
        const idx = (startIdx + offset) % total;
        const key = `league:${slug}:${idx}`;
        if (!played.has(key)) {
          candidateIdx = idx;
          break;
        }
      }

      if (candidateIdx === null) {
        isWrapAround = true;
        candidateIdx = startIdx % total;
      }

      try {
        const loaded = await loadLeaguePackPuzzle(slug, gameId, candidateIdx);
        if (isWrapAround) {
          played.clear();
          if (global.FootyUI?.toast) {
            global.FootyUI.toast(t('noMorePuzzles'), 'info');
          }
        }
        played.add(`league:${slug}:${loaded.meta.packIndex}`);
        return loaded;
      } catch (_) {
        notifyError();
        return findCachedLeaguePackPuzzle(slug, gameId, startIdx, currentIdx, played);
      }
    }

    // 2. Transition directly from default Current Puzzle to Champions League pack in memory
    try {
      const fallbackSlug = 'champions-league';
      const idx = matchState.fallbackPackIndex || 0;
      matchState.fallbackPackIndex = idx + 1;
      const loaded = await loadLeaguePackPuzzle(fallbackSlug, gameId, idx);
      matchState.packSlug = fallbackSlug;
      matchState.packIndex = loaded.meta.packIndex;
      matchState.packCount = loaded.meta.packCount;
      played.add(`league:${fallbackSlug}:${loaded.meta.packIndex}`);
      if (global.FootyUI?.toast) {
        global.FootyUI.toast(
          t('dailyToPackToast', { pack: formatPackName(fallbackSlug, fallbackSlug) }),
          'info'
        );
      }
      return loaded;
    } catch (_) {
      return null;
    }
  }

  // ── Setup Sheet ───────────────────────────────────────────
  function openSetup(adapter) {
    if (adapter) activeAdapter = adapter;
    if (!activeAdapter || typeof document === 'undefined') return;
    const triggerEl =
      (document.activeElement && document.activeElement !== document.body
        ? document.activeElement
        : null) ||
      document.getElementById('pnp-trigger-btn') ||
      null;
    injectStyles();
    closeSetupModal();
    closeResultModal();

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

    const backdrop = document.createElement('div');
    backdrop.id = 'fa-pnp-setup-modal';
    backdrop.className = 'fa-pnp-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'fa-pnp-setup-title');

    const activeLeague = getActiveLeagueSession(activeAdapter.gameId);
    const defaultPackSlug =
      activeLeague && LEAGUE_PACKS.some((p) => p.slug === activeLeague.slug)
        ? activeLeague.slug
        : savedPrefs && LEAGUE_PACKS.some((p) => p.slug === savedPrefs.packSlug)
          ? savedPrefs.packSlug
          : '';

    const packOptionsHtml = LEAGUE_PACKS.map(
      (p) =>
        `<option value="${p.slug}"${p.slug === defaultPackSlug ? ' selected' : ''}>${escapeHtml(isEs() ? p.es : p.en)}</option>`
    ).join('');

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
        <div class="fa-pnp-dialog-header">
          <h2 id="fa-pnp-setup-title" class="fa-pnp-dialog-title">${escapeHtml(t('setupTitle'))}</h2>
          <p class="fa-pnp-dialog-subtitle">${escapeHtml(t('setupSubtitle'))}</p>
          <p class="fa-pnp-dialog-note">${escapeHtml(t('setupNote'))}</p>
        </div>
        <form id="fa-pnp-setup-form" class="fa-pnp-setup-form">
          <div class="fa-pnp-field">
            <label class="fa-pnp-label" for="fa-pnp-p1-input">${escapeHtml(t('p1Label'))}</label>
            <input id="fa-pnp-p1-input" class="fa-pnp-input" type="text" maxlength="${MAX_NAME_LEN}" value="${escapeHtml(defaultP1Name)}" autocomplete="off" />
          </div>
          <div class="fa-pnp-field">
            <label class="fa-pnp-label" for="fa-pnp-p2-input">${escapeHtml(t('p2Label'))}</label>
            <input id="fa-pnp-p2-input" class="fa-pnp-input" type="text" maxlength="${MAX_NAME_LEN}" value="${escapeHtml(defaultP2Name)}" autocomplete="off" />
          </div>
          <div class="fa-pnp-field">
            <span id="fa-pnp-lives-label" class="fa-pnp-label">${escapeHtml(t('livesLabel'))}</span>
            <div class="fa-pnp-lives-group" id="fa-pnp-lives-group" role="group" aria-labelledby="fa-pnp-lives-label">${lifeButtonsHtml}</div>
          </div>
          <div class="fa-pnp-field">
            <span id="fa-pnp-timer-label" class="fa-pnp-label">${escapeHtml(t('shotClockLabel'))}</span>
            <div class="fa-pnp-timer-group" id="fa-pnp-timer-group" role="group" aria-labelledby="fa-pnp-timer-label">${shotClockButtonsHtml}</div>
          </div>
          <div class="fa-pnp-field">
            <label class="fa-pnp-label" for="fa-pnp-pack-select">${escapeHtml(t('packLabel'))}</label>
            <select id="fa-pnp-pack-select" class="fa-pnp-select">${packOptionsHtml}</select>
          </div>
          <div class="fa-pnp-dialog-actions">
            <button type="submit" id="fa-pnp-start-btn" class="fa-pnp-btn-primary">${escapeHtml(t('startBtn'))}</button>
            <button type="button" id="fa-pnp-cancel-btn" class="fa-pnp-btn-secondary">${escapeHtml(t('cancelBtn'))}</button>
          </div>
        </form>
      </div>
    `;

    document.body.appendChild(backdrop);

    track('pass_and_play_setup_open', {
      game_id: activeAdapter.gameId,
      league_pack: defaultPackSlug || 'current',
    });

    const p1Input = document.getElementById('fa-pnp-p1-input');
    const p2Input = document.getElementById('fa-pnp-p2-input');
    const packSelect = document.getElementById('fa-pnp-pack-select');
    if (packSelect && defaultPackSlug) packSelect.value = defaultPackSlug;
    const startBtn = document.getElementById('fa-pnp-start-btn');
    const livesGroup = document.getElementById('fa-pnp-lives-group');
    const timerGroup = document.getElementById('fa-pnp-timer-group');

    livesGroup?.addEventListener('click', (e) => {
      const btn = e.target?.closest?.('[data-lives]');
      if (!btn) return;
      const val = parseInt(btn.getAttribute('data-lives'), 10);
      if (!Number.isFinite(val)) return;
      selectedLives = val;
      livesGroup.querySelectorAll('[data-lives]').forEach((el) => {
        const isSel = el === btn;
        el.classList.toggle('is-selected', isSel);
        el.setAttribute('aria-pressed', isSel ? 'true' : 'false');
      });
    });

    timerGroup?.addEventListener('click', (e) => {
      const btn = e.target?.closest?.('[data-shot-clock]');
      if (!btn) return;
      const val = parseInt(btn.getAttribute('data-shot-clock'), 10);
      if (!SHOT_CLOCK_OPTIONS.includes(val)) return;
      selectedShotClock = val;
      timerGroup.querySelectorAll('[data-shot-clock]').forEach((el) => {
        const isSel = el === btn;
        el.classList.toggle('is-selected', isSel);
        el.setAttribute('aria-pressed', isSel ? 'true' : 'false');
      });
    });

    document.getElementById('fa-pnp-cancel-btn')?.addEventListener('click', closeSetupModal);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeSetupModal();
    });

    document.getElementById('fa-pnp-setup-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const p1Name = sanitizePlayerName(p1Input?.value, t('p1Default'));
      const p2Name = sanitizePlayerName(p2Input?.value, t('p2Default'));
      const packSlug = (packSelect?.value || '').trim();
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
          if (global.FootyUI?.toast) global.FootyUI.toast(t('packLoadErr'), 'info');
        }
      }

      closeSetupModal();
      startMatch({
        p1Name,
        p2Name,
        livesPerPlayer: selectedLives,
        shotClockSeconds: selectedShotClock,
        packSlug: loaded ? packSlug : '',
        loadedPuzzle: loaded,
      });
    });

    const dialog = getFootyDialog();
    if (dialog) {
      dialog.open(backdrop, {
        initialFocus: p1Input,
        triggerEl,
        onRequestClose: closeSetupModal,
      });
    } else {
      setupFallbackKeyHandler = (e) => {
        if (e.key === 'Escape') closeSetupModal();
      };
      document.addEventListener?.('keydown', setupFallbackKeyHandler);
      p1Input?.focus?.();
    }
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
    const curPuzzleNum =
      loaded?.meta?.puzzleNum ||
      Number(inheritedLeague?.puzzleNum) ||
      Number(activeAdapter.getPuzzleNum?.()) ||
      1;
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
      puzzleNum: curPuzzleNum,
      puzzleLabel,
      playedKeys,
      slotOwners: Object.create(null),
      players: [
        {
          index: 0,
          name: p1Name,
          score: 0,
          lives: livesPerPlayer,
          maxLives: livesPerPlayer,
          hintsUsed: 0,
          maxHints: HINTS_PER_PLAYER_PER_ROUND,
        },
        {
          index: 1,
          name: p2Name,
          score: 0,
          lives: livesPerPlayer,
          maxLives: livesPerPlayer,
          hintsUsed: 0,
          maxHints: HINTS_PER_PLAYER_PER_ROUND,
        },
      ],
    };

    hideSoloControls();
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
    startTurnTimer();

    track('pass_and_play_start', {
      game_id: activeAdapter.gameId,
      league_pack: matchState.packSlug || 'current',
      lives_per_player: livesPerPlayer,
    });
    return matchState;
  }

  function onGuessResult(payload) {
    if (!isActive() || matchState.ended) return null;
    const info = payload || {};
    if (typeof info.isCorrect === 'boolean') {
      global.FootyUI?.playSfx?.(info.isCorrect ? 'correct' : 'wrong');
    }
    const activePlayer = matchState.players[matchState.activeIndex];
    const owner = {
      index: activePlayer.index,
      name: activePlayer.name,
      accent: PLAYER_STYLES[activePlayer.index].accent,
    };

    if (info.isCorrect) {
      const pts = Number.isFinite(info.points) ? info.points : 1;
      activePlayer.score += pts;
      const slotIds = Array.isArray(info.slotIds)
        ? info.slotIds
        : info.slotId !== undefined && info.slotId !== null
          ? [info.slotId]
          : [];
      slotIds.forEach((sid) => {
        matchState.slotOwners[String(sid)] = owner;
        if (typeof activeAdapter?.tagSlot === 'function') {
          activeAdapter.tagSlot(sid, owner);
        }
      });
    } else {
      activePlayer.lives = Math.max(0, activePlayer.lives - 1);
    }

    const bothOut = matchState.players.every((p) => p.lives <= 0);
    const ended = Boolean(info.boardExhausted) || bothOut;

    if (ended) {
      onMatchEnd({ reason: bothOut ? 'out_of_lives' : 'board_complete' });
      return { ended: true, owner, activePlayer: getActivePlayer() };
    }

    onTurnAdvance();
    return { ended: false, owner, activePlayer: getActivePlayer() };
  }

  function onReveal(payload) {
    if (!isActive() || matchState.ended) return null;
    const info = payload || {};
    const activePlayer = matchState.players[matchState.activeIndex];
    const owner = {
      index: activePlayer.index,
      name: activePlayer.name,
      accent: PLAYER_STYLES[activePlayer.index].accent,
    };

    if (info.deductLife) {
      activePlayer.lives = Math.max(0, activePlayer.lives - 1);
    }

    const bothOut = matchState.players.every((p) => p.lives <= 0);
    const ended = Boolean(info.boardExhausted) || bothOut;

    if (ended) {
      onMatchEnd({ reason: bothOut ? 'out_of_lives' : 'board_complete' });
      return { ended: true, owner, activePlayer: getActivePlayer() };
    }

    onTurnAdvance();
    return { ended: false, owner, activePlayer: getActivePlayer() };
  }

  function onTurnAdvance() {
    clearTurnTimer(false);
    if (!isActive() || matchState.ended) return null;
    const otherIdx = matchState.activeIndex === 0 ? 1 : 0;
    if (matchState.players[otherIdx].lives > 0) {
      matchState.activeIndex = otherIdx;
    } else if (matchState.players[matchState.activeIndex].lives <= 0) {
      onMatchEnd({ reason: 'out_of_lives' });
      return null;
    }
    matchState.turnTimeRemaining = matchState.shotClockSeconds || 0;
    renderHud();
    startTurnTimer();
    const active = getActivePlayer();
    if (active && global.FootyUI?.announce) {
      global.FootyUI.announce(t('turnAnnounce', { name: active.name }));
    }
    return active;
  }

  function getWinnerInfo() {
    const p1 = matchState.players[0];
    const p2 = matchState.players[1];
    if (p1.score > p2.score) {
      return { winnerIndex: 0, winner: p1, isDraw: false, tiebreaker: 'none' };
    }
    if (p2.score > p1.score) {
      return { winnerIndex: 1, winner: p2, isDraw: false, tiebreaker: 'none' };
    }
    if (p1.lives > p2.lives) {
      return { winnerIndex: 0, winner: p1, isDraw: false, tiebreaker: 'lives' };
    }
    if (p2.lives > p1.lives) {
      return { winnerIndex: 1, winner: p2, isDraw: false, tiebreaker: 'lives' };
    }
    const p1Hints = Number.isFinite(p1.hintsUsed) ? p1.hintsUsed : 0;
    const p2Hints = Number.isFinite(p2.hintsUsed) ? p2.hintsUsed : 0;
    if (p1Hints < p2Hints) {
      return { winnerIndex: 0, winner: p1, isDraw: false, tiebreaker: 'hints' };
    }
    if (p2Hints < p1Hints) {
      return { winnerIndex: 1, winner: p2, isDraw: false, tiebreaker: 'hints' };
    }
    return { winnerIndex: -1, winner: null, isDraw: true, tiebreaker: 'none' };
  }

  function onMatchEnd(info) {
    if (!matchState) return null;
    if (matchState.ended) return getWinnerInfo();
    matchState.ended = true;
    clearTurnTimer(true);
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
    if (isDraw) matchState.series.draws += 1;
    else if (winnerIndex === 0) matchState.series.p1Wins += 1;
    else if (winnerIndex === 1) matchState.series.p2Wins += 1;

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
    });

    renderResultModal({ winnerIndex, winner, isDraw, tiebreaker, p1, p2 });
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
    const leagueName = packMeta ? (isEs() ? packMeta.es : packMeta.en) : '';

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
        } else if (pageLeagueSlug && activePackSlug === pageLeagueSlug) {
          parsed.searchParams.delete('league');
        }
        rawUrl = parsed.toString();
      } catch (_) {
        rawUrl = base.includes('mode=pass-and-play')
          ? base
          : `${base}${base.includes('?') ? '&' : '?'}mode=pass-and-play`;
      }
    }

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
        p1: {
          name: sanitizePlayerName(p1.name, t('p1Default')),
          score: p1.score,
          lives: p1.lives,
          maxLives: p1.maxLives,
          hintsUsed: Number.isFinite(p1.hintsUsed) ? p1.hintsUsed : 0,
        },
        p2: {
          name: sanitizePlayerName(p2.name, t('p2Default')),
          score: p2.score,
          lives: p2.lives,
          maxLives: p2.maxLives,
          hintsUsed: Number.isFinite(p2.hintsUsed) ? p2.hintsUsed : 0,
        },
        winnerIndex: resolvedWinner.winnerIndex,
        isDraw: resolvedWinner.isDraw,
        tiebreaker: resolvedWinner.tiebreaker || 'none',
        series: matchState.series ? { ...matchState.series } : { p1Wins: 0, p2Wins: 0, draws: 0 },
        roundNumber: matchState.roundNumber || 1,
        livesPerPlayer: matchState.livesPerPlayer,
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

    const backdrop = document.createElement('div');
    backdrop.id = 'fa-pnp-result-modal';
    backdrop.className = 'fa-pnp-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'fa-pnp-result-title');

    const titleText = isDraw ? t('drawTitle') : t('winsTitle', { name: winner.name.toUpperCase() });
    const titleVariant = isDraw ? 'is-draw' : winnerIndex === 0 ? 'is-p1' : 'is-p2';
    const tiebreakerText = formatTiebreakerLabel(tiebreaker);
    const series = matchState.series || { p1Wins: 0, p2Wins: 0, draws: 0 };
    const seriesText =
      series.draws > 0
        ? t('seriesModalDraws', {
            r: matchState.roundNumber || 1,
            p1Name: p1.name,
            p1: series.p1Wins,
            p2: series.p2Wins,
            p2Name: p2.name,
            d: series.draws,
          })
        : t('seriesModal', {
            r: matchState.roundNumber || 1,
            p1Name: p1.name,
            p1: series.p1Wins,
            p2: series.p2Wins,
            p2Name: p2.name,
          });

    const currentPackSlug = matchState.packSlug || '';
    const resultPackOptionsHtml = LEAGUE_PACKS.map(
      (p) =>
        `<option value="${p.slug}"${p.slug === currentPackSlug ? ' selected' : ''}>${escapeHtml(isEs() ? p.es : p.en)}</option>`
    ).join('');

    const otherGames = SUPPORTED_GAMES.filter((g) => g.id !== matchState.gameId);
    const gameOptionsHtml = (otherGames.length ? otherGames : SUPPORTED_GAMES)
      .map((g) => `<option value="${g.id}">${escapeHtml(isEs() ? g.es : g.en)}</option>`)
      .join('');

    backdrop.innerHTML = `
      <div class="fa-pnp-dialog">
        <div class="fa-pnp-dialog-header">
          <span class="fa-pnp-result-kicker">${escapeHtml(t('matchOverSub'))}</span>
          <h2 id="fa-pnp-result-title" class="fa-pnp-result-title ${titleVariant}">${escapeHtml(titleText)}</h2>
          ${tiebreakerText ? `<span id="fa-pnp-tiebreaker-badge" class="fa-pnp-tiebreaker-pill">${escapeHtml(tiebreakerText)}</span>` : ''}
          <span class="fa-pnp-result-sub">${escapeHtml(matchState.puzzleLabel)}</span>
        </div>
        <div class="fa-pnp-series-bar" id="fa-pnp-result-series">${escapeHtml(seriesText)}</div>
        <div class="fa-pnp-res-grid">
          <div class="fa-pnp-res-card${winnerIndex === 0 ? ' is-winner-p1' : ''}">
            <span class="fa-pnp-res-tag">${escapeHtml(winnerIndex === 0 ? t('winnerTag') : isDraw ? t('drawTag') : 'P1')}</span>
            <strong class="fa-pnp-res-name">${escapeHtml(p1.name)}</strong>
            <span class="fa-pnp-res-score">${p1.score}</span>
            <span class="fa-pnp-res-lives">${escapeHtml(t('livesLeftLabel'))}: ${p1.lives}/${p1.maxLives}</span>
          </div>
          <div class="fa-pnp-res-card${winnerIndex === 1 ? ' is-winner-p2' : ''}">
            <span class="fa-pnp-res-tag">${escapeHtml(winnerIndex === 1 ? t('winnerTag') : isDraw ? t('drawTag') : 'P2')}</span>
            <strong class="fa-pnp-res-name">${escapeHtml(p2.name)}</strong>
            <span class="fa-pnp-res-score">${p2.score}</span>
            <span class="fa-pnp-res-lives">${escapeHtml(t('livesLeftLabel'))}: ${p2.lives}/${p2.maxLives}</span>
          </div>
        </div>
        <div class="fa-pnp-share-grid">
          <button type="button" id="fa-pnp-share-btn" class="fa-pnp-btn-share">${escapeHtml(t('shareResultBtn'))}</button>
          <button type="button" id="fa-pnp-whatsapp-btn" class="fa-pnp-btn-wa">${escapeHtml(t('whatsappBtn'))}</button>
          <button type="button" id="fa-pnp-save-image-btn" class="fa-pnp-btn-img">${escapeHtml(t('saveImageBtn'))}</button>
        </div>
        <div class="fa-pnp-switcher-box">
          <div class="fa-pnp-field">
            <label class="fa-pnp-label" for="fa-pnp-result-pack-select">${escapeHtml(t('switchPackLabel'))}</label>
            <select id="fa-pnp-result-pack-select" class="fa-pnp-select">${resultPackOptionsHtml}</select>
          </div>
          <div class="fa-pnp-field">
            <label class="fa-pnp-label" for="fa-pnp-game-select">${escapeHtml(t('switchGameLabel'))}</label>
            <div class="fa-pnp-switcher-row">
              <select id="fa-pnp-game-select" class="fa-pnp-select">${gameOptionsHtml}</select>
              <button type="button" id="fa-pnp-switch-game-btn" class="fa-pnp-btn-go">${escapeHtml(t('switchGameBtn'))}</button>
            </div>
          </div>
        </div>
        <div class="fa-pnp-dialog-actions">
          <button type="button" id="fa-pnp-rematch-btn" class="fa-pnp-btn-primary">${escapeHtml(t('rematchBtn'))}</button>
          <button type="button" id="fa-pnp-back-solo-btn" class="fa-pnp-btn-secondary">${escapeHtml(t('backToSoloBtn'))}</button>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    const shareOpts = buildShareOptions({ winnerIndex, winner, isDraw, tiebreaker });
    const shareBtn = document.getElementById('fa-pnp-share-btn');
    const waBtn = document.getElementById('fa-pnp-whatsapp-btn');
    const saveImgBtn = document.getElementById('fa-pnp-save-image-btn');
    const rematchBtn = document.getElementById('fa-pnp-rematch-btn');
    const resultPackSelect = document.getElementById('fa-pnp-result-pack-select');
    const gameSelect = document.getElementById('fa-pnp-game-select');
    const switchGameBtn = document.getElementById('fa-pnp-switch-game-btn');

    if (resultPackSelect && currentPackSlug) resultPackSelect.value = currentPackSlug;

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
      const chosenPack = (resultPackSelect?.value || '').trim();
      if (!targetGameId) return;
      saveSessionPrefs({
        p1Name: p1.name,
        p2Name: p2.name,
        livesPerPlayer: matchState.livesPerPlayer,
        shotClockSeconds: matchState.shotClockSeconds || 0,
        packSlug: chosenPack,
      });
      clearTurnTimer(true);
      const targetUrl = resolveGamePageUrl(targetGameId, chosenPack);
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

    const dialog = getFootyDialog();
    if (dialog) {
      dialog.open(backdrop, {
        initialFocus: rematchBtn,
        triggerEl,
        onRequestClose: closeResultModal,
      });
    } else {
      resultFallbackKeyHandler = (e) => {
        if (e.key === 'Escape') closeResultModal();
      };
      document.addEventListener?.('keydown', resultFallbackKeyHandler);
      rematchBtn?.focus?.();
    }
  }

  async function rematch(btnEl, opts) {
    if (!matchState || !activeAdapter) return;
    clearTurnTimer(false);
    const savedBtnLabel = btnEl ? btnEl.textContent : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = t('loadingNext');
    }

    let errorToastShown = false;
    const notifyPackLoadError = () => {
      if (errorToastShown) return;
      errorToastShown = true;
      if (global.FootyUI?.toast) {
        global.FootyUI.toast(t('packLoadErr'), 'info');
      }
    };

    try {
      const requestedPack =
        opts && typeof opts.packSlug === 'string' ? opts.packSlug.trim() : undefined;
      let next;
      if (requestedPack && requestedPack !== matchState.packSlug) {
        try {
          next = await loadLeaguePackPuzzle(requestedPack, activeAdapter.gameId, 0);
          matchState.packSlug = requestedPack;
          matchState.packIndex = next.meta.packIndex;
          matchState.packCount = next.meta.packCount;
          matchState.playedKeys.clear();
          matchState.playedKeys.add(`league:${requestedPack}:${next.meta.packIndex}`);
          saveSessionPrefs({
            p1Name: matchState.players[0].name,
            p2Name: matchState.players[1].name,
            livesPerPlayer: matchState.livesPerPlayer,
            shotClockSeconds: matchState.shotClockSeconds || 0,
            packSlug: requestedPack,
          });
        } catch (_) {
          notifyPackLoadError();
          next = await loadNextRematchPuzzle({ onError: notifyPackLoadError });
        }
      } else {
        next = await loadNextRematchPuzzle({ onError: notifyPackLoadError });
      }

      matchState.roundNumber += 1;
      matchState.startingIndex = matchState.startingIndex === 0 ? 1 : 0;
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

      closeResultModal();
      resetVarStateForMatch();

      if (typeof activeAdapter.resetBoardForMatch === 'function') {
        activeAdapter.resetBoardForMatch(next ? next.puzzleData : null, {
          puzzleNum: matchState.puzzleNum,
          puzzleId: next?.meta?.puzzleId || matchState.puzzleNum,
          livesPerPlayer: matchState.livesPerPlayer,
          isRematch: true,
        });
      }

      renderHud();
      startTurnTimer();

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
    clearTurnTimer(true);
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

  global.FootyPassAndPlay = {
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
    onGuessResult,
    onReveal,
    onTurnAdvance,
    onMatchEnd,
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
    LEAGUE_PACKS,
    SUPPORTED_GAMES,
    SHOT_CLOCK_OPTIONS,
  };
})(typeof window !== 'undefined' ? window : globalThis);
