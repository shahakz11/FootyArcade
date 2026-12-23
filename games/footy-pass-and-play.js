/**
 * FootyPassAndPlay — Standalone lazy-loaded local 2-player Pass & Play controller.
 *
 * Loaded on demand when the user clicks "Pass & Play" or visits ?mode=pass-and-play
 * on any of the 6 turn-friendly modes:
 *   this_and_that, anyone_but, passport_fc, top_transfers, top_scorers, more_or_less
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
      .fa-pnp-hud {
        margin: 0 auto 1rem;
        max-width: 42rem;
        width: 100%;
        display: flex;
        flex-direction: column;
        gap: 0.75rem;
      }
      .fa-pnp-meta-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        flex-wrap: wrap;
      }
      .fa-pnp-pack-pill {
        display: inline-flex;
        align-items: center;
        gap: 0.4rem;
        padding: 0.3rem 0.75rem;
        border-radius: 9999px;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.14);
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.72rem;
        font-weight: 600;
        color: #cfc2d6;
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
        background: rgba(78, 222, 163, 0.14);
        border: 1px solid rgba(78, 222, 163, 0.42);
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.7rem;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        color: #4edea3;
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
        width: 0.45rem;
        height: 0.45rem;
        border-radius: 9999px;
        background: #b76dff;
        box-shadow: 0 0 8px #b76dff;
      }
      .fa-pnp-meta-actions {
        display: flex;
        align-items: center;
        gap: 0.75rem;
      }
      .fa-pnp-link-btn {
        background: transparent;
        border: none;
        padding: 0.2rem 0.35rem;
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.75rem;
        font-weight: 600;
        color: #988d9f;
        text-decoration: underline;
        text-underline-offset: 4px;
        cursor: pointer;
      }
      .fa-pnp-link-btn:hover { color: #ffffff; }
      .fa-pnp-board {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 0.75rem;
      }
      .fa-pnp-tile {
        border-radius: 0.85rem;
        background: rgba(28, 27, 29, 0.88);
        border: 1px solid rgba(255, 255, 255, 0.12);
        padding: 0.8rem 0.9rem;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 0.55rem;
        transition: opacity 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease;
      }
      .fa-pnp-tile.is-waiting {
        opacity: 0.68;
      }
      .fa-pnp-tile.is-active-p1 {
        border-width: 1.5px;
        border-color: #b76dff;
        box-shadow: 0 0 18px rgba(183, 109, 255, 0.25);
        opacity: 1;
      }
      .fa-pnp-tile.is-active-p2 {
        border-width: 1.5px;
        border-color: #4edea3;
        box-shadow: 0 0 18px rgba(78, 222, 163, 0.22);
        opacity: 1;
      }
      .fa-pnp-tile-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.35rem;
      }
      .fa-pnp-turn-pill {
        display: inline-flex;
        align-items: center;
        padding: 0.15rem 0.5rem;
        border-radius: 9999px;
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.625rem;
        font-weight: 700;
        letter-spacing: 0.05em;
        text-transform: uppercase;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 80%;
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.12);
        color: #cfc2d6;
      }
      .fa-pnp-tile.is-active-p1 .fa-pnp-turn-pill {
        background: rgba(183, 109, 255, 0.2);
        border-color: rgba(183, 109, 255, 0.55);
        color: #ddb7ff;
      }
      .fa-pnp-tile.is-active-p2 .fa-pnp-turn-pill {
        background: rgba(78, 222, 163, 0.16);
        border-color: rgba(78, 222, 163, 0.5);
        color: #4edea3;
      }
      .fa-pnp-tile.is-out .fa-pnp-turn-pill {
        background: rgba(239, 68, 68, 0.16);
        border-color: rgba(239, 68, 68, 0.45);
        color: #fca5a5;
      }
      .fa-pnp-score {
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 1.05rem;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        color: #ffffff;
      }
      .fa-pnp-tile-bottom {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.35rem;
      }
      .fa-pnp-name {
        font-family: var(--fa-font-display, 'Space Grotesk', sans-serif);
        font-size: 1rem;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.03em;
        color: #ffffff;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .fa-pnp-tile.is-waiting .fa-pnp-name { color: #cfc2d6; }
      .fa-pnp-hearts {
        display: inline-flex;
        align-items: center;
        gap: 0.1rem;
        color: #ff5451;
        font-size: 0.85rem;
        flex-shrink: 0;
      }
      .fa-pnp-heart-lost { opacity: 0.22; }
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
        padding: 0.1rem 0.4rem;
        border-radius: 9999px;
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.65rem;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        background: rgba(245, 158, 11, 0.14);
        border: 1px solid rgba(245, 158, 11, 0.4);
        color: #fbbf24;
        white-space: nowrap;
      }
      .fa-pnp-hint-pill.is-used {
        background: rgba(255, 255, 255, 0.04);
        border-color: rgba(255, 255, 255, 0.12);
        color: #988d9f;
        opacity: 0.6;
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
        background: rgba(183, 109, 255, 0.22);
        border: 1px solid rgba(183, 109, 255, 0.55);
        color: #ddb7ff;
      }
      .fa-pnp-owner-p2 {
        background: rgba(78, 222, 163, 0.18);
        border: 1px solid rgba(78, 222, 163, 0.5);
        color: #4edea3;
      }
      .fa-pnp-slot-p1 {
        border-color: rgba(183, 109, 255, 0.55) !important;
      }
      .fa-pnp-slot-p2 {
        border-color: rgba(78, 222, 163, 0.5) !important;
      }
      .fa-pnp-backdrop {
        position: fixed;
        inset: 0;
        z-index: 90;
        background: rgba(8, 8, 12, 0.78);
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
        background: #17161a;
        border: 1px solid rgba(183, 109, 255, 0.35);
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);
        padding: 1.15rem 1.25rem;
        color: #e5e1e4;
        display: flex;
        flex-direction: column;
        gap: 0.72rem;
      }
      .fa-pnp-result-title {
        margin: 0;
        font-family: var(--fa-font-display, 'Space Grotesk', sans-serif);
        font-size: 1.65rem;
        font-weight: 800;
        font-style: italic;
        letter-spacing: 0.04em;
      }
      .fa-pnp-result-title.is-p1 { color: #b76dff; }
      .fa-pnp-result-title.is-p2 { color: #4edea3; }
      .fa-pnp-result-title.is-draw { color: #f59e0b; }
      html[data-theme="light"] .fa-pnp-result-title.is-p1 { color: #7e22ce; }
      html[data-theme="light"] .fa-pnp-result-title.is-p2 { color: #047857; }
      html[data-theme="light"] .fa-pnp-result-title.is-draw { color: #b45309; }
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
        color: #cfc2d6;
      }
      .fa-pnp-input, .fa-pnp-select {
        width: 100%;
        border-radius: 0.75rem;
        background: #222126;
        border: 1px solid rgba(255, 255, 255, 0.14);
        padding: 0.65rem 0.85rem;
        font-size: 0.92rem;
        font-weight: 600;
        color: #ffffff;
        outline: none;
      }
      .fa-pnp-input:focus, .fa-pnp-select:focus {
        border-color: #b76dff;
        box-shadow: 0 0 0 2px rgba(183, 109, 255, 0.25);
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
        background: rgba(245, 158, 11, 0.16);
        border: 1px solid rgba(245, 158, 11, 0.45);
        color: #fcd34d;
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.68rem;
        font-weight: 700;
        letter-spacing: 0.03em;
      }
      .fa-pnp-series-bar {
        text-align: center;
        padding: 0.4rem 0.7rem;
        border-radius: 0.7rem;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.12);
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.72rem;
        font-weight: 700;
        color: #e5e1e4;
      }
      .fa-pnp-switcher-box {
        display: flex;
        flex-direction: column;
        gap: 0.55rem;
        padding: 0.75rem;
        border-radius: 0.85rem;
        background: rgba(255, 255, 255, 0.03);
        border: 1px solid rgba(255, 255, 255, 0.1);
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
        background: rgba(78, 222, 163, 0.18);
        border: 1px solid rgba(78, 222, 163, 0.5);
        color: #4edea3;
        padding: 0.52rem 0.85rem;
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.75rem;
        font-weight: 700;
        text-transform: uppercase;
        cursor: pointer;
      }
      .fa-pnp-btn-go:hover { background: rgba(78, 222, 163, 0.28); }
      .fa-pnp-life-opt {
        border-radius: 0.7rem;
        padding: 0.55rem 0.5rem;
        background: #222126;
        border: 1px solid rgba(255, 255, 255, 0.12);
        color: #cfc2d6;
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.8rem;
        font-weight: 700;
        cursor: pointer;
      }
      .fa-pnp-life-opt.is-selected {
        background: rgba(183, 109, 255, 0.22);
        border-color: #b76dff;
        color: #ffffff;
      }
      .fa-pnp-btn-primary {
        width: 100%;
        border-radius: 0.85rem;
        background: #b76dff;
        color: #140524;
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
        background: rgba(255, 255, 255, 0.06);
        color: #e5e1e4;
        border: 1px solid rgba(255, 255, 255, 0.14);
        padding: 0.7rem 1rem;
        font-family: var(--fa-font-mono, ui-monospace, monospace);
        font-size: 0.8rem;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        cursor: pointer;
      }
      .fa-pnp-btn-secondary:hover { background: rgba(255, 255, 255, 0.12); }
      .fa-pnp-btn-primary:focus-visible,
      .fa-pnp-btn-secondary:focus-visible,
      .fa-pnp-btn-share:focus-visible,
      .fa-pnp-btn-wa:focus-visible,
      .fa-pnp-btn-img:focus-visible {
        outline: 2px solid #ffffff;
        outline-offset: 2px;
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
        background: #4edea3;
        color: #062116;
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
        background: rgba(37, 211, 102, 0.14);
        border: 1px solid rgba(37, 211, 102, 0.45);
        color: #86efac;
      }
      .fa-pnp-btn-wa:hover { background: rgba(37, 211, 102, 0.24); }
      .fa-pnp-btn-img {
        background: rgba(183, 109, 255, 0.14);
        border: 1px solid rgba(183, 109, 255, 0.45);
        color: #ddb7ff;
      }
      .fa-pnp-btn-img:hover { background: rgba(183, 109, 255, 0.24); }
      .fa-pnp-btn-img:disabled { opacity: 0.6; cursor: wait; }
      html[data-theme="light"] .fa-pnp-btn-wa {
        background: rgba(21, 128, 61, 0.1);
        border-color: rgba(21, 128, 61, 0.4);
        color: #166534;
      }
      html[data-theme="light"] .fa-pnp-btn-img {
        background: rgba(126, 34, 206, 0.1);
        border-color: rgba(126, 34, 206, 0.4);
        color: #6b21a8;
      }
      html[data-theme="light"] .fa-pnp-btn-primary:focus-visible,
      html[data-theme="light"] .fa-pnp-btn-secondary:focus-visible,
      html[data-theme="light"] .fa-pnp-btn-share:focus-visible,
      html[data-theme="light"] .fa-pnp-btn-wa:focus-visible,
      html[data-theme="light"] .fa-pnp-btn-img:focus-visible {
        outline-color: #18181b;
      }
      .fa-pnp-res-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 0.75rem;
      }
      .fa-pnp-res-card {
        border-radius: 0.85rem;
        background: #222126;
        border: 1px solid rgba(255, 255, 255, 0.1);
        padding: 0.65rem 0.75rem;
        text-align: center;
        display: flex;
        flex-direction: column;
        gap: 0.2rem;
      }
      .fa-pnp-res-card.is-winner-p1 {
        border-color: #b76dff;
        background: rgba(183, 109, 255, 0.14);
      }
      .fa-pnp-res-card.is-winner-p2 {
        border-color: #4edea3;
        background: rgba(78, 222, 163, 0.12);
      }
      html[data-theme="light"] .fa-pnp-tile,
      html[data-theme="light"] .fa-pnp-dialog {
        background: #ffffff;
        color: #18181b;
        border-color: rgba(24, 24, 27, 0.14);
      }
      html[data-theme="light"] .fa-pnp-name,
      html[data-theme="light"] .fa-pnp-score { color: #18181b; }
      html[data-theme="light"] .fa-pnp-input,
      html[data-theme="light"] .fa-pnp-select,
      html[data-theme="light"] .fa-pnp-life-opt,
      html[data-theme="light"] .fa-pnp-res-card {
        background: #f4f4f5;
        color: #18181b;
        border-color: rgba(24, 24, 27, 0.16);
      }
      html[data-theme="light"] .fa-pnp-pack-pill {
        background: #f4f4f5;
        color: #3f3f46;
        border-color: rgba(24, 24, 27, 0.14);
      }
      html[data-theme="light"] .fa-pnp-label { color: #52525b; }
      html[data-theme="light"] .fa-pnp-turn-pill {
        background: #f4f4f5;
        color: #52525b;
      }
      html[data-theme="light"] .fa-pnp-hint-pill {
        background: rgba(217, 119, 6, 0.12);
        border-color: rgba(217, 119, 6, 0.35);
        color: #b45309;
      }
      html[data-theme="light"] .fa-pnp-hint-pill.is-used {
        background: #f4f4f5;
        border-color: rgba(24, 24, 27, 0.14);
        color: #71717a;
      }
      html[data-theme="light"] .fa-pnp-btn-secondary {
        background: #f4f4f5;
        color: #18181b;
      }
      html[data-theme="light"] .fa-pnp-series-pill {
        background: rgba(4, 120, 87, 0.1);
        border-color: rgba(4, 120, 87, 0.4);
        color: #065f46;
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
      @media (prefers-reduced-motion: reduce) {
        html[data-theme="light"] .fa-pnp-timer-pill.is-urgent {
          background: rgba(220, 38, 38, 0.2);
          color: #7f1d1d;
        }
      }
      html[data-theme="light"] .fa-pnp-tiebreaker-pill {
        background: rgba(217, 119, 6, 0.12);
        border-color: rgba(217, 119, 6, 0.4);
        color: #92400e;
      }
      html[data-theme="light"] .fa-pnp-series-bar,
      html[data-theme="light"] .fa-pnp-switcher-box {
        background: #f4f4f5;
        border-color: rgba(24, 24, 27, 0.14);
        color: #18181b;
      }
      html[data-theme="light"] .fa-pnp-btn-go {
        background: rgba(4, 120, 87, 0.12);
        border-color: rgba(4, 120, 87, 0.45);
        color: #065f46;
      }
      html[data-theme="light"] .fa-pnp-life-opt.is-selected {
        background: rgba(126, 34, 206, 0.14);
        border-color: #7e22ce;
        color: #581c87;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  // ── Internal State (Strictly In-Memory) ───────────────────
  let activeAdapter = null;
  let matchState = null;
  let packCache = Object.create(null); // slug:gameId -> { manifest, chunks: {} }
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
    return `<span class="${cls}" id="fa-pnp-hint-${idx}" data-pnp-hints-remaining="${rem}" title="${escapeHtml(aria)}" aria-label="${escapeHtml(aria)}">${escapeHtml(t('hintBadge', { rem, max }))}</span>`;
  }

  function buildHeartsHtml(lives, maxLives) {
    const cap = Math.max(lives, maxLives || 5);
    const items = [];
    for (let i = 0; i < cap; i++) {
      const lost = i >= lives ? ' fa-pnp-heart-lost' : '';
      items.push(`<span class="fa-pnp-heart${lost}" aria-hidden="true">♥</span>`);
    }
    return `<div class="fa-pnp-hearts" aria-label="${escapeHtml(t('heartsAria', { n: lives }))}">${items.join('')}</div>`;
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

    hud.innerHTML = `
      <div class="fa-pnp-meta-bar">
        <div class="fa-pnp-meta-left">
          <span class="fa-pnp-pack-pill" id="fa-pnp-pack-badge">
            <span class="fa-pnp-live-dot" aria-hidden="true"></span>
            <span>${escapeHtml(packLabel)}</span>
          </span>
          ${buildSeriesBadgeHtml()}
        </div>
        <div class="fa-pnp-meta-actions">
          <button type="button" id="fa-pnp-end-btn" class="fa-pnp-link-btn">${escapeHtml(t('endMatch'))}</button>
          <button type="button" id="fa-pnp-exit-btn" class="fa-pnp-link-btn">${escapeHtml(t('soloExit'))}</button>
        </div>
      </div>
      <span id="fa-pnp-timer-sr" class="fa-pnp-sr-only" aria-live="polite" aria-atomic="true"></span>
      <div class="fa-pnp-board" role="status">
        <div class="${tileClass(0, p1Active, p1)}" id="fa-pnp-tile-0" data-pnp-active="${p1Active ? 'true' : 'false'}">
          <div class="fa-pnp-tile-top">
            <span class="fa-pnp-turn-pill" id="fa-pnp-turn-0">${escapeHtml(getTurnPillText(p1, p1Active))}</span>
            <div class="fa-pnp-tile-stats">
              ${buildTimerBadgeHtml(p1Active)}
              <span class="fa-pnp-score" id="fa-pnp-score-0">${p1.score}</span>
            </div>
          </div>
          <div class="fa-pnp-tile-bottom">
            <span class="fa-pnp-name">${escapeHtml(p1.name)}</span>
            <div class="fa-pnp-tile-stats">
              ${buildHintPillHtml(p1, 0)}
              ${buildHeartsHtml(p1.lives, p1.maxLives)}
            </div>
          </div>
        </div>
        <div class="${tileClass(1, p2Active, p2)}" id="fa-pnp-tile-1" data-pnp-active="${p2Active ? 'true' : 'false'}">
          <div class="fa-pnp-tile-top">
            <span class="fa-pnp-turn-pill" id="fa-pnp-turn-1">${escapeHtml(getTurnPillText(p2, p2Active))}</span>
            <div class="fa-pnp-tile-stats">
              ${buildTimerBadgeHtml(p2Active)}
              <span class="fa-pnp-score" id="fa-pnp-score-1">${p2.score}</span>
            </div>
          </div>
          <div class="fa-pnp-tile-bottom">
            <span class="fa-pnp-name">${escapeHtml(p2.name)}</span>
            <div class="fa-pnp-tile-stats">
              ${buildHintPillHtml(p2, 1)}
              ${buildHeartsHtml(p2.lives, p2.maxLives)}
            </div>
          </div>
        </div>
      </div>
    `;

    document.getElementById('fa-pnp-exit-btn')?.addEventListener('click', () => exitToSolo());
    document.getElementById('fa-pnp-end-btn')?.addEventListener('click', () => {
      if (matchState && !matchState.ended) onMatchEnd({ reason: 'manual_end' });
    });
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

  function closeSetupModal() {
    removeModal('fa-pnp-setup-modal');
  }

  function closeResultModal() {
    removeModal('fa-pnp-result-modal');
  }

  // ── League Pack & Archive Puzzle Loader (In-Memory) ───────
  async function fetchJson(url) {
    if (typeof fetch !== 'function') throw new Error('fetch unavailable');
    const res = await fetch(url);
    if (!res || !res.ok) throw new Error(`HTTP ${res?.status || 0}`);
    return res.json();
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
    if (!entry.chunks[chunkIdx]) {
      const ver = entry.manifest?.chunks?.[chunkIdx] || entry.manifest?.version || '';
      const q = ver ? `?v=${encodeURIComponent(ver)}` : '';
      entry.chunks[chunkIdx] = await fetchJson(`${base}/c${chunkIdx}.json${q}`);
    }
    const chunk = entry.chunks[chunkIdx];
    const items = Array.isArray(chunk) ? chunk : Array.isArray(chunk?.puzzles) ? chunk.puzzles : [];
    const puzzle = items[idx % chunkSize];
    if (!puzzle) throw new Error('Puzzle missing in chunk');
    const unwrapped = unwrapPuzzlePayload(puzzle);
    if (!unwrapped || typeof unwrapped !== 'object') throw new Error('Invalid puzzle payload');
    const packName = formatPackName(slug, slug);
    const pNum = Number(puzzle.puzzle_num ?? puzzle.puzzleNum) || idx + 1;
    const pId = resolvePuzzleId(puzzle, pNum);
    return {
      puzzleData: unwrapped,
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

  async function loadNextRematchPuzzle() {
    if (!matchState || !activeAdapter) return null;
    const gameId = activeAdapter.gameId;
    const played = matchState.playedKeys;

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
      const startIdx = (matchState.packIndex || 0) + 1;
      const total = matchState.packCount > 0 ? matchState.packCount : 10;
      for (let offset = 0; offset < total; offset++) {
        const candidateIdx = (startIdx + offset) % total;
        const key = `league:${matchState.packSlug}:${candidateIdx}`;
        if (!played.has(key)) {
          played.add(key);
          return loadLeaguePackPuzzle(matchState.packSlug, gameId, candidateIdx);
        }
      }
      played.clear();
      if (global.FootyUI?.toast) {
        global.FootyUI.toast(t('noMorePuzzles'), 'info');
      }
      const wrapKey = `league:${matchState.packSlug}:${startIdx % total}`;
      played.add(wrapKey);
      return loadLeaguePackPuzzle(matchState.packSlug, gameId, startIdx % total);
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
        `<button type="button" class="fa-pnp-life-opt${n === selectedLives ? ' is-selected' : ''}" data-lives="${n}">${n} ♥</button>`
    ).join('');

    const shotClockButtonsHtml = SHOT_CLOCK_OPTIONS.map((sec) => {
      const lbl = sec === 0 ? t('shotClockOff') : t('shotClockSec', { n: sec });
      return `<button type="button" class="fa-pnp-life-opt${sec === selectedShotClock ? ' is-selected' : ''}" data-shot-clock="${sec}">${escapeHtml(lbl)}</button>`;
    }).join('');

    backdrop.innerHTML = `
      <div class="fa-pnp-dialog">
        <div style="text-align:center;display:flex;flex-direction:column;gap:0.25rem;">
          <h2 id="fa-pnp-setup-title" style="margin:0;font-family:var(--fa-font-display,'Space Grotesk',sans-serif);font-size:1.55rem;font-weight:800;font-style:italic;letter-spacing:0.04em;color:#b76dff;">${escapeHtml(t('setupTitle'))}</h2>
          <p style="margin:0;font-size:0.8rem;color:#cfc2d6;font-weight:600;">${escapeHtml(t('setupSubtitle'))}</p>
          <p style="margin:0;font-size:0.72rem;color:#988d9f;">${escapeHtml(t('setupNote'))}</p>
        </div>
        <form id="fa-pnp-setup-form" style="display:flex;flex-direction:column;gap:0.85rem;">
          <div class="fa-pnp-field">
            <label class="fa-pnp-label" for="fa-pnp-p1-input">${escapeHtml(t('p1Label'))}</label>
            <input id="fa-pnp-p1-input" class="fa-pnp-input" type="text" maxlength="${MAX_NAME_LEN}" value="${escapeHtml(defaultP1Name)}" autocomplete="off" />
          </div>
          <div class="fa-pnp-field">
            <label class="fa-pnp-label" for="fa-pnp-p2-input">${escapeHtml(t('p2Label'))}</label>
            <input id="fa-pnp-p2-input" class="fa-pnp-input" type="text" maxlength="${MAX_NAME_LEN}" value="${escapeHtml(defaultP2Name)}" autocomplete="off" />
          </div>
          <div class="fa-pnp-field">
            <span class="fa-pnp-label">${escapeHtml(t('livesLabel'))}</span>
            <div class="fa-pnp-lives-group" id="fa-pnp-lives-group">${lifeButtonsHtml}</div>
          </div>
          <div class="fa-pnp-field">
            <span class="fa-pnp-label">${escapeHtml(t('shotClockLabel'))}</span>
            <div class="fa-pnp-timer-group" id="fa-pnp-timer-group">${shotClockButtonsHtml}</div>
          </div>
          <div class="fa-pnp-field">
            <label class="fa-pnp-label" for="fa-pnp-pack-select">${escapeHtml(t('packLabel'))}</label>
            <select id="fa-pnp-pack-select" class="fa-pnp-select">${packOptionsHtml}</select>
          </div>
          <div style="display:flex;flex-direction:column;gap:0.5rem;margin-top:0.25rem;">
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
        el.classList.toggle('is-selected', el === btn);
      });
    });

    timerGroup?.addEventListener('click', (e) => {
      const btn = e.target?.closest?.('[data-shot-clock]');
      if (!btn) return;
      const val = parseInt(btn.getAttribute('data-shot-clock'), 10);
      if (!SHOT_CLOCK_OPTIONS.includes(val)) return;
      selectedShotClock = val;
      timerGroup.querySelectorAll('[data-shot-clock]').forEach((el) => {
        el.classList.toggle('is-selected', el === btn);
      });
    });

    document.getElementById('fa-pnp-cancel-btn')?.addEventListener('click', closeSetupModal);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeSetupModal();
    });

    const onKey = (e) => {
      if (e.key === 'Escape') {
        closeSetupModal();
        document.removeEventListener('keydown', onKey);
      }
    };
    document.addEventListener('keydown', onKey);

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

      document.removeEventListener('keydown', onKey);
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

    p1Input?.focus?.();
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
        if (matchState.packSlug) parsed.searchParams.set('league', matchState.packSlug);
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
    closeResultModal();

    const backdrop = document.createElement('div');
    backdrop.id = 'fa-pnp-result-modal';
    backdrop.className = 'fa-pnp-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'fa-pnp-result-title');

    const titleText = isDraw ? t('drawTitle') : t('winsTitle', { name: winner.name.toUpperCase() });
    const titleCls = isDraw ? 'is-draw' : winnerIndex === 0 ? 'is-p1' : 'is-p2';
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
        <div style="text-align:center;display:flex;flex-direction:column;gap:0.25rem;">
          <span style="font-family:var(--fa-font-mono,ui-monospace,monospace);font-size:0.68rem;font-weight:700;text-transform:uppercase;letter-spacing:0.1em;color:#988d9f;">${escapeHtml(t('matchOverSub'))}</span>
          <h2 id="fa-pnp-result-title" class="fa-pnp-result-title ${titleCls}">${escapeHtml(titleText)}</h2>
          ${tiebreakerText ? `<span id="fa-pnp-tiebreaker-badge" class="fa-pnp-tiebreaker-pill">${escapeHtml(tiebreakerText)}</span>` : ''}
          <span style="font-family:var(--fa-font-mono,ui-monospace,monospace);font-size:0.72rem;color:#cfc2d6;">${escapeHtml(matchState.puzzleLabel)}</span>
        </div>
        <div class="fa-pnp-series-bar" id="fa-pnp-result-series">${escapeHtml(seriesText)}</div>
        <div class="fa-pnp-res-grid">
          <div class="fa-pnp-res-card${winnerIndex === 0 ? ' is-winner-p1' : ''}">
            <span style="font-family:var(--fa-font-mono,ui-monospace,monospace);font-size:0.65rem;font-weight:700;text-transform:uppercase;color:${winnerIndex === 0 ? '#ddb7ff' : '#988d9f'};">${escapeHtml(winnerIndex === 0 ? t('winnerTag') : isDraw ? t('drawTag') : 'P1')}</span>
            <strong style="font-size:1.05rem;text-transform:uppercase;">${escapeHtml(p1.name)}</strong>
            <span style="font-family:var(--fa-font-mono,ui-monospace,monospace);font-size:1.75rem;font-weight:800;font-variant-numeric:tabular-nums;">${p1.score}</span>
            <span style="font-size:0.72rem;color:#988d9f;">${escapeHtml(t('livesLeftLabel'))}: ${p1.lives}/${p1.maxLives}</span>
          </div>
          <div class="fa-pnp-res-card${winnerIndex === 1 ? ' is-winner-p2' : ''}">
            <span style="font-family:var(--fa-font-mono,ui-monospace,monospace);font-size:0.65rem;font-weight:700;text-transform:uppercase;color:${winnerIndex === 1 ? '#4edea3' : '#988d9f'};">${escapeHtml(winnerIndex === 1 ? t('winnerTag') : isDraw ? t('drawTag') : 'P2')}</span>
            <strong style="font-size:1.05rem;text-transform:uppercase;">${escapeHtml(p2.name)}</strong>
            <span style="font-family:var(--fa-font-mono,ui-monospace,monospace);font-size:1.75rem;font-weight:800;font-variant-numeric:tabular-nums;">${p2.score}</span>
            <span style="font-size:0.72rem;color:#988d9f;">${escapeHtml(t('livesLeftLabel'))}: ${p2.lives}/${p2.maxLives}</span>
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
        <div style="display:flex;flex-direction:column;gap:0.5rem;">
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
    rematchBtn?.focus?.();
  }

  async function rematch(btnEl, opts) {
    if (!matchState || !activeAdapter) return;
    clearTurnTimer(false);
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = t('loadingNext');
    }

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
        if (global.FootyUI?.toast) global.FootyUI.toast(t('packLoadErr'), 'info');
        next = await loadNextRematchPuzzle();
      }
    } else {
      next = await loadNextRematchPuzzle();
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
    if (adapter && typeof adapter.exitToSolo === 'function') {
      adapter.exitToSolo();
    }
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
    LEAGUE_PACKS,
    SUPPORTED_GAMES,
    SHOT_CLOCK_OPTIONS,
  };
})(typeof window !== 'undefined' ? window : globalThis);
