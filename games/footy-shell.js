/*
 * Generated from src/footy-ui/js/ via `npm run build:runtime` — edit modular sources, not this file.
 */
(function () {
  'use strict';

  // ── Module: src/footy-ui/js/state.js ──
  // Shared mutable runtime state across FootyUI modules
  const runtimeState = {
    lastEndGameOpts: null,
    hasTrackedPageView: false,
    hasTrackedGameStart: false,
    hasRestoredCompletedPuzzle: false,
    activeChallenge: null,
  };

  // ── Module: src/footy-ui/js/core.js ──
  // Core DOM helpers, configuration, i18n lookup, and shared formatting utilities

  const $id = (s) => document.getElementById(s);
  const $el = (t) => document.createElement(t);

  // ── Global Configuration ──────────────────────────────────
  const FEEDBACK_WEBHOOK_URL =
    'https://script.google.com/macros/s/AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA/exec';

  // ── Canonical Domain & Route Enforcement ─────────────────
  function enforceCanonicalDomain() {
    if (typeof window !== 'undefined' && window.location) {
      const host = window.location.hostname;
      const path = window.location.pathname;

      // Redirect Firebase default subdomains to official domain
      if (host === 'footyarcade.web.app' || host === 'footyarcade.firebaseapp.com') {
        window.location.replace(
          'https://playmaker.best' + path + window.location.search + window.location.hash
        );
        return true;
      }

      // Redirect any direct template file access to homepage
      if (path.startsWith('/templates/') || path.includes('_template.html')) {
        window.location.replace('https://playmaker.best/');
        return true;
      }
    }
    return false;
  }

  const isSpanishLocale = () =>
    (typeof FootyI18n !== 'undefined' && FootyI18n.getLang?.() === 'es') ||
    (typeof document !== 'undefined' && document.documentElement?.lang === 'es') ||
    Boolean(window.location?.pathname?.includes('/es/'));

  function escapeStatsHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  const uiT = (key, paramsOrFallback, fallbackStr) =>
    _tKey(
      key,
      typeof fallbackStr === 'string'
        ? fallbackStr
        : typeof paramsOrFallback === 'string'
          ? paramsOrFallback
          : key,
      paramsOrFallback && typeof paramsOrFallback === 'object' ? paramsOrFallback : undefined
    );

  function _tKey(key, fallback, vars, lang) {
    if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function') {
      const val = lang ? FootyI18n.t(key, vars || {}, lang) : FootyI18n.t(key, vars || fallback);
      if (val && val !== key) return val;
    }
    return fallback;
  }

  function fetchGiphyGif(query, callback) {
    const cleanQuery = String(query || '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 80);
    if (!cleanQuery || !FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) {
      return callback(null);
    }

    const url = `${FEEDBACK_WEBHOOK_URL}?action=giphy_search&q=${encodeURIComponent(cleanQuery)}`;

    fetch(url)
      .then((res) => {
        if (!res || !res.ok) {
          throw new Error(`Giphy proxy HTTP ${res ? res.status : 'unknown'}`);
        }
        return res.json();
      })
      .then((data) => {
        const gifUrl = data && typeof data.gifUrl === 'string' ? data.gifUrl.trim() : '';
        if (gifUrl && /^https?:\/\//i.test(gifUrl)) {
          callback(gifUrl);
        } else {
          callback(null);
        }
      })
      .catch((err) => {
        console.warn('Giphy:', err);
        callback(null);
      });
  }

  // ────────────────────────────────────────────────────────
  // 8. initAccentColor — Set CSS custom properties from hex
  // ────────────────────────────────────────────────────────
  /**
   * Called once per game to wire up the --fa-accent-rgb CSS var
   * so shared components (dropdown hover, badges, etc.) use the
   * game's own accent color without hardcoding it in footy-ui.css.
   * @param {string} hex — e.g. "#39ff14" or "#00f0ff"
   */
  function initAccentColor(hex) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    document.documentElement.style.setProperty('--fa-accent-rgb', `${r},${g},${b}`);
    document.documentElement.style.setProperty('--fa-accent-glow', `rgba(${r},${g},${b},0.25)`);
  }

  // ────────────────────────────────────────────────────────
  // 9. Utility helpers
  // ────────────────────────────────────────────────────────
  function formatFee(val, transferType) {
    const isEs = typeof FootyI18n !== 'undefined' && FootyI18n.getLang() === 'es';
    const fee = parseFloat(val);
    const typeStr = (transferType || '').toString().trim().toLowerCase();

    if (!isNaN(fee) && fee > 0) {
      const formatted =
        fee >= 1000000
          ? `€${(fee / 1000000).toFixed(1)}M`
          : fee >= 1000
            ? `€${(fee / 1000).toFixed(0)}K`
            : `€${fee}`;
      if (typeStr === 'loan') {
        return isEs ? `${formatted} (Cesión)` : `${formatted} (Loan)`;
      }
      return formatted;
    }

    if (typeStr === 'loan') {
      return isEs ? 'Cesión' : 'Loan';
    }
    if (typeStr === 'return from loan' || typeStr === 'loan return') {
      return isEs ? 'Fin de Cesión' : 'Loan Return';
    }
    if (typeStr === 'transfer' || typeStr === 'free' || typeStr === 'free transfer') {
      return isEs ? 'Traspaso Libre' : 'Free Transfer';
    }
    if (typeStr === 'draft') {
      return isEs ? 'Draft' : 'Draft';
    }

    return isEs ? 'Libre / Cesión' : 'Free / Loan';
  }

  function todayStr() {
    return new Date().toISOString().slice(0, 10);
  }

  /**
   * Returns true when the user prefers reduced motion (WCAG 2.2 SCR40).
   */
  function prefersReducedMotion() {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  /**
   * Scrolls an element into view respecting prefers-reduced-motion.
   */

  function scrollToElement(el, opts) {
    if (!el || typeof el.scrollIntoView !== 'function') return;
    const options = Object.assign({}, opts || {});
    options.behavior = prefersReducedMotion() ? 'auto' : options.behavior || 'smooth';
    el.scrollIntoView(options);
  }

  /**
   * Renders an accessible, localized outcome status badge pairing an
   * aria-hidden Material Symbols icon with visible text (WCAG 2.2 SC 1.4.1 / G14 / G205).
   *
   * @param {'solved'|'missed'|'revealed'} status
   * @param {{ compact?: boolean, className?: string }} [opts]
   * @returns {string} HTML string for the badge
   */
  function renderOutcomeBadge(status, opts) {
    const normalized = typeof status === 'string' ? status.trim().toLowerCase() : '';
    if (normalized !== 'solved' && normalized !== 'missed' && normalized !== 'revealed') {
      return '';
    }

    const options = opts && typeof opts === 'object' ? opts : {};
    const isSolved = normalized === 'solved';
    const isRevealed = normalized === 'revealed';
    const iconName = isSolved ? 'check_circle' : isRevealed ? 'visibility' : 'cancel';

    const keyMap = {
      solved: { key: 'outcome_solved', en: 'Solved', es: 'Resuelto' },
      missed: { key: 'outcome_missed', en: 'Missed', es: 'Fallado' },
      revealed: { key: 'outcome_revealed', en: 'Revealed', es: 'Revelado' },
    };
    const cfg = keyMap[normalized];

    const label = _tKey(cfg.key, isSpanishLocale() ? cfg.es : cfg.en);

    const classes = ['fa-outcome-badge', `fa-outcome-badge--${normalized}`];
    if (options.compact) classes.push('fa-outcome-badge--compact');
    if (options.className) classes.push(String(options.className).trim());

    return `<span class="${classes.join(' ')}" data-outcome="${normalized}"><span class="material-symbols-outlined fa-outcome-badge__icon" aria-hidden="true">${iconName}</span><span class="fa-outcome-badge__label">${label}</span></span>`;
  }

  const COMPETITION_LABELS = {
    'uefa-champions-league': 'UEFA Champions League',
    laliga: 'LaLiga',
    'fa-cup': 'FA Cup',
    'premier-league': 'Premier League',
    'serie-a': 'Serie A',
    bundesliga: 'Bundesliga',
    'ligue-1': 'Ligue 1',
  };

  const EN_SHORT_MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  const ES_SHORT_MONTHS = 'ene feb mar abr may jun jul ago sep oct nov dic'.split(' ');

  /**
   * Formats a competition slug (e.g. "uefa-champions-league") into a clean display title.
   * Falls back to hyphen-to-space title case for unknown slugs.
   *
   * @param {string} slug
   * @returns {string}
   */

  function formatCompetition(slug) {
    if (slug == null) return '';
    const raw = String(slug).trim();
    if (!raw) return '';
    const key = raw.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(COMPETITION_LABELS, key)) {
      return COMPETITION_LABELS[key];
    }
    return raw
      .replace(/[-_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .map((word) => (word ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : ''))
      .join(' ');
  }

  /**
   * Formats an ISO YYYY-MM-DD date string into a localized human-readable date
   * (e.g. "May 17, 2023" in English, "17 may 2023" in Spanish).
   *
   * @param {string} isoDate
   * @param {string} [lang]
   * @returns {string}
   */
  function formatMatchDate(isoDate, lang) {
    if (isoDate == null) return '';
    const raw = String(isoDate).trim();
    if (!raw) return '';

    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (!match) return raw;

    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    const day = parseInt(match[3], 10);

    if (month < 1 || month > 12 || day < 1 || day > 31) return raw;
    const utcDate = new Date(Date.UTC(year, month - 1, day));
    if (
      utcDate.getUTCFullYear() !== year ||
      utcDate.getUTCMonth() !== month - 1 ||
      utcDate.getUTCDate() !== day
    ) {
      return raw;
    }

    const resolvedLang =
      typeof lang === 'string' && lang.trim()
        ? lang.trim().toLowerCase()
        : isSpanishLocale()
          ? 'es'
          : 'en';

    if (resolvedLang.startsWith('es')) {
      return `${day} ${ES_SHORT_MONTHS[month - 1]} ${year}`;
    }
    return `${EN_SHORT_MONTHS[month - 1]} ${day}, ${year}`;
  }

  function initGameNote(note, opts) {
    if (!note) return false;
    const bar = $id(opts?.barId || 'game-note-bar');
    const text = $id(opts?.textId || 'game-note-text');
    if (!bar || !text) return false;
    text.textContent = note;
    bar.classList.remove('hidden');
    return true;
  }

  function shakeElement(elOrId, durationMs = 400) {
    const el = typeof elOrId === 'string' ? $id(elOrId) : elOrId;
    if (!el?.classList) return;
    el.classList.add('animate-shake');
    setTimeout(() => el.classList.remove('animate-shake'), durationMs);
  }

  // ── Module: src/footy-ui/js/registry.js ──
  // Live daily games registry and puzzle cycle date math

  // ────────────────────────────────────────────────────────
  // More Daily Challenges Suggestions Component
  // ────────────────────────────────────────────────────────
  const DEFAULT_LAUNCH_DATE = '2026-07-27';
  const DEFAULT_CYCLE_DAYS = 180;

  const GAMES_REGISTRY = [
    {
      id: 'top_transfers',
      icon: 'payments',
      color: '#00f0ff',
      defaultName: 'Top Transfers',
      defaultTagline: 'Guess the record signings',
      launchDate: '2026-07-27',
      cycleDays: 360,
    },
    {
      id: 'transfer_destination',
      icon: 'alt_route',
      color: '#39ff14',
      defaultName: 'Transfer Destination',
      defaultTagline: "Guess a player's career path",
      launchDate: '2026-07-27',
      cycleDays: 360,
    },
    {
      id: 'top_scorers',
      icon: 'sports_soccer',
      color: '#f59e0b',
      defaultName: 'Top Scorers',
      defaultTagline: 'Name the top goalscorers',
      launchDate: '2026-07-27',
      cycleDays: 360,
    },
    {
      id: 'club_connect',
      icon: 'hub',
      color: '#e879f9',
      defaultName: 'Club Connect',
      defaultTagline: '5 players, 1 club signed them all',
      launchDate: '2026-07-31',
      cycleDays: 360,
    },
    {
      id: 'player_chain',
      icon: 'link',
      color: '#38bdf8',
      defaultName: 'Player Chain',
      defaultTagline: 'Connect consecutive clubs through shared teammates',
      launchDate: '2026-09-11',
      cycleDays: 360,
    },
    {
      id: 'played_with',
      icon: 'group',
      color: '#f97316',
      defaultName: 'Played With',
      defaultTagline: '5 teammates revealed by appearances together',
      launchDate: '2026-09-27',
      cycleDays: 365,
    },
    {
      id: 'passport_fc',
      icon: 'public',
      color: '#10b981',
      defaultName: 'Passport FC',
      defaultTagline: 'Collect nationality stamps for a mystery club',
      launchDate: '2026-09-14',
      cycleDays: 360,
    },
    {
      id: 'this_and_that',
      icon: 'join_inner',
      color: '#c084fc',
      defaultName: 'This & That',
      defaultTagline: 'Name footballers who match BOTH statements',
      launchDate: '2026-11-02',
      cycleDays: 360,
    },
    {
      id: 'anyone_but',
      icon: 'person_off',
      color: '#ff6699',
      defaultName: 'Anyone But',
      defaultTagline: 'Inverse trivia: guess anyone except the star',
      launchDate: '2026-10-31',
      cycleDays: 360,
    },
    {
      id: 'linem_up',
      icon: 'scoreboard',
      color: '#a3e635',
      defaultName: "Lin'em Up",
      defaultTagline: 'Guess the missing 6 starters from historic matches',
      launchDate: '2026-11-23',
      cycleDays: 360,
    },
    {
      id: 'teammates',
      icon: 'diversity_3',
      color: '#06b6d4',
      defaultName: 'Teammates',
      defaultTagline: 'Identify 10 teammates from photos and shared clubs',
      launchDate: '2026-12-16',
      cycleDays: 365,
    },
    {
      id: 'more_or_less',
      icon: 'leaderboard',
      color: '#f43f5e',
      defaultName: 'More or Less',
      defaultTagline: 'Compare career stats across a sliding chain of stars',
      launchDate: '2026-12-19',
      cycleDays: 365,
    },
  ];
  GAMES_REGISTRY.forEach((g) => {
    g.nameKey = `game_${g.id}`;
    g.taglineKey = `tagline_${g.id}`;
    g.file = `${g.id}.html`;
  });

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
      const d = new Date();
      targetUtc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    }

    return Math.floor((targetUtc - launchUtc) / (86400 * 1000));
  }

  function resolveGameCycleDays(game) {
    const rawCycle = game && game.cycleDays !== undefined ? parseInt(game.cycleDays, 10) : NaN;
    if (Number.isFinite(rawCycle) && rawCycle > 0) {
      return rawCycle;
    }
    if (game && game.id) {
      const regEntry = GAMES_REGISTRY.find((g) => g.id === game.id);
      const regCycle =
        regEntry && regEntry.cycleDays !== undefined ? parseInt(regEntry.cycleDays, 10) : NaN;
      if (Number.isFinite(regCycle) && regCycle > 0) {
        return regCycle;
      }
    }
    return DEFAULT_CYCLE_DAYS;
  }

  /**
   * Calculates the chronological puzzle number (1-based) for a given game.
   * Matches the Python fetch_daily.py arithmetic: (target_date - launch_date).days % effective_cycle + 1
   */
  function getGamePuzzleNum(game, targetDate) {
    if (!game) return 0;
    if (typeof game === 'string') {
      const found = GAMES_REGISTRY.find((g) => g.id === game);
      return found ? getGamePuzzleNum(found, targetDate) : 0;
    }
    if (typeof game.puzzleNum === 'number' && game.puzzleNum > 0) {
      return game.puzzleNum;
    }
    const launchStr = game.launchDate || DEFAULT_LAUNCH_DATE;
    const daysDiff = getLaunchDaysDiff(launchStr, targetDate);
    if (daysDiff === null || daysDiff < 0) return 0;
    const effectiveCycle = resolveGameCycleDays(game);
    return (daysDiff % effectiveCycle) + 1;
  }

  /**
   * Checks if a game is newly released (first 30 calendar days from launchDate, without modulo wrapping).
   */
  function isNewGame(game, targetDate) {
    if (!game) return false;
    if (typeof game === 'string') {
      const found = GAMES_REGISTRY.find((g) => g.id === game);
      return found ? isNewGame(found, targetDate) : false;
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

  function getGameDisplayName(gameId) {
    if (!gameId || gameId === 'lobby') return '';
    const entry = Array.isArray(GAMES_REGISTRY)
      ? GAMES_REGISTRY.find((g) => g.id === gameId)
      : null;
    if (entry) {
      if (typeof FootyI18n !== 'undefined' && FootyI18n.t) {
        return FootyI18n.t(entry.nameKey, entry.defaultName);
      }
      return entry.defaultName;
    }
    return gameId.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }

  /**
   * Resolves effective `isBackInTime` status for any game route:
   * - `_d{N}.html` rolling archives always return `true`.
   * - `_p{N}.html` permalinks return `false` on their live UTC release day
   *   (`PUZZLE_DATE` match, falling back to `getGamePuzzleNum(gameId)`), else `true`.
   * - Live non-archive routes return `false`.
   */
  function resolveIsBackInTime(path, gameId, puzzleNum) {
    path = path ?? (typeof window !== 'undefined' && window.location?.pathname) ?? '';
    if (/_d\d+\.html$/.test(path)) return true;
    const pm = path.match(/(?:\/games\/([\w-]+?))?_p(\d+)\.html$/);
    if (!pm) return false;
    const pathGid = pm[1] || '';
    const permNum = +pm[2];
    const gid = gameId || pathGid;
    if (pathGid && gid && pathGid !== gid) return true;
    const pNum = +puzzleNum > 0 ? +puzzleNum : permNum;
    const today = new Date().toISOString().slice(0, 10);
    const pDate =
      pNum === permNum
        ? (typeof window !== 'undefined' && window.PUZZLE_DATE) ||
          (typeof PUZZLE_DATE === 'string' ? PUZZLE_DATE : '')
        : '';
    if (typeof pDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(pDate)) return pDate !== today;
    const liveNum = gid ? getGamePuzzleNum(gid, today) : 0;
    return liveNum > 0 ? pNum !== liveNum : true;
  }

  // ── Module: src/footy-ui/js/accessibility.js ──
  // Accessible live-region announcer, modal dialog controller, and focus preservation

  // ────────────────────────────────────────────────────────
  // 1.5. FootyAnnouncer — Centralized ARIA Live-Region Utility (WCAG 2.2 4.1.3)
  // ────────────────────────────────────────────────────────
  const FootyAnnouncer = (function () {
    const POLITE_ID = 'fa-live-polite';
    const ASSERTIVE_ID = 'fa-live-assertive';
    const FLUSH_DELAY_MS = 30;
    const pendingTimers = { polite: null, assertive: null };
    const pendingQueue = { polite: [], assertive: [] };

    function canAccessDom() {
      return Boolean(
        typeof document !== 'undefined' &&
        document?.getElementById &&
        document.createElement &&
        document.body?.appendChild
      );
    }

    function ensureRegion(id, role, politeness) {
      if (!canAccessDom()) return null;
      let el = $id(id);
      const created = !el;
      if (created) {
        el = $el('div');
        el.id = id;
        el.className = 'fa-sr-only';
      } else {
        el.classList?.add?.('fa-sr-only');
      }
      if (el.setAttribute) {
        el.setAttribute('role', role);
        el.setAttribute('aria-live', politeness);
        el.setAttribute('aria-atomic', 'true');
      }
      if (created) document.body.appendChild(el);
      return el;
    }

    function init() {
      if (!canAccessDom()) return { polite: null, assertive: null };
      const polite = ensureRegion(POLITE_ID, 'status', 'polite');
      const assertive = ensureRegion(ASSERTIVE_ID, 'alert', 'assertive');
      return { polite, assertive };
    }

    function stripEmojis(message) {
      const raw = String(message == null ? '' : message).trim();
      if (!raw) return '';
      // Strip decorative emojis, pictographs, dingbats, variation selectors, and ZWJ while preserving EN/ES text
      const cleaned = raw
        // eslint-disable-next-line no-misleading-character-class
        .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}]/gu, '')
        .replace(/\s+/g, ' ')
        .trim();
      return cleaned || raw;
    }

    function joinMessages(messages) {
      return messages
        .map((m) => String(m || '').trim())
        .filter(Boolean)
        .reduce((acc, part) => {
          if (!acc) return part;
          return /[.!?]$/.test(acc) ? `${acc} ${part}` : `${acc}. ${part}`;
        }, '');
    }

    function announce(message, politeness = 'polite') {
      const cleanText = stripEmojis(message);
      if (!cleanText) return '';

      const level = politeness === 'assertive' ? 'assertive' : 'polite';
      const regions = init();
      const region = level === 'assertive' ? regions.assertive : regions.polite;
      if (!region) return cleanText;

      if (!pendingQueue[level].includes(cleanText)) {
        pendingQueue[level].push(cleanText);
      }

      if (pendingTimers[level]) {
        clearTimeout(pendingTimers[level]);
        pendingTimers[level] = null;
      }

      // Clear synchronously so repeated identical messages across actions still trigger AT speech
      region.textContent = '';

      pendingTimers[level] = setTimeout(() => {
        pendingTimers[level] = null;
        const combined = joinMessages(pendingQueue[level]);
        pendingQueue[level] = [];
        if (combined) {
          region.textContent = combined;
        }
      }, FLUSH_DELAY_MS);

      return cleanText;
    }

    function formatDetails(details) {
      if (Array.isArray(details)) {
        return details
          .map((part) => stripEmojis(part))
          .filter(Boolean)
          .join(', ');
      }
      return stripEmojis(details);
    }

    function announceHint(details, opts = {}) {
      const cleanDetails = formatDetails(details);
      if (!cleanDetails) return '';
      const prefix = isSpanishLocale() ? 'Pista revelada' : 'Hint revealed';
      return announce(
        uiT('a11y_hint_revealed', { details: cleanDetails }, `${prefix}: ${cleanDetails}`),
        opts?.politeness || 'polite'
      );
    }

    function announceReveal(details, opts = {}) {
      const cleanDetails = formatDetails(details);
      if (!cleanDetails) return '';
      const isStep = Boolean(opts?.type === 'step');
      const isEs = isSpanishLocale();
      const prefix = isStep
        ? isEs
          ? 'Paso revelado'
          : 'Step revealed'
        : isEs
          ? 'Jugador revelado'
          : 'Player revealed';
      return announce(
        uiT(
          isStep ? 'a11y_step_revealed' : 'a11y_player_revealed',
          { name: cleanDetails, details: cleanDetails },
          `${prefix}: ${cleanDetails}`
        ),
        opts?.politeness || 'polite'
      );
    }

    function clear() {
      ['polite', 'assertive'].forEach((level) => {
        if (pendingTimers[level]) {
          clearTimeout(pendingTimers[level]);
          pendingTimers[level] = null;
        }
        pendingQueue[level] = [];
      });
      if (!canAccessDom()) return;
      const politeEl = $id(POLITE_ID);
      const assertiveEl = $id(ASSERTIVE_ID);
      if (politeEl) politeEl.textContent = '';
      if (assertiveEl) assertiveEl.textContent = '';
    }

    return {
      init,
      announce,
      announceHint,
      announceReveal,
      clear,
      stripEmojis,
      POLITE_ID,
      ASSERTIVE_ID,
    };
  })();

  const FootyDialog = (() => {
    const FOCUSABLE_SELECTOR = [
      'a[href]',
      'area[href]',
      'button:not([disabled])',
      'input:not([disabled]):not([type="hidden"])',
      'select:not([disabled])',
      'textarea:not([disabled])',
      '[tabindex]:not([tabindex="-1"])',
      'details > summary:first-of-type',
    ].join(', ');

    const SKIP_INERT_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT']);
    const stack = [];
    const savedSiblingStates = new Map();
    let titleIdCounter = 0;
    let keydownBound = false;

    function supportsInert() {
      return typeof HTMLElement !== 'undefined' && 'inert' in HTMLElement.prototype;
    }

    function isElementVisible(el, boundary) {
      if (!el || el.disabled || el.hasAttribute?.('hidden')) return false;

      let cur = el;
      while (cur && cur !== boundary) {
        if (
          cur.classList?.contains?.('hidden') ||
          cur.hasAttribute?.('hidden') ||
          cur.getAttribute?.('aria-hidden') === 'true' ||
          cur.style?.display === 'none' ||
          cur.style?.visibility === 'hidden'
        ) {
          return false;
        }
        if (
          typeof window !== 'undefined' &&
          window.getComputedStyle &&
          typeof HTMLElement !== 'undefined' &&
          cur instanceof HTMLElement
        ) {
          const cs = window.getComputedStyle(cur);
          if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
        }
        cur = cur.parentNode;
      }
      return true;
    }

    function getFocusableElements(container) {
      if (!container?.querySelectorAll) return [];
      return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
        (el) =>
          el &&
          !el.disabled &&
          el.getAttribute?.('tabindex') !== '-1' &&
          isElementVisible(el, container)
      );
    }

    function focusSafely(el) {
      if (!el?.focus) return false;
      try {
        el.focus({ preventScroll: true });
      } catch (_) {
        try {
          el.focus();
        } catch (_err) {
          return false;
        }
      }
      return true;
    }

    function getBodyRoot(el) {
      if (!el || typeof document === 'undefined' || !document.body) return null;
      let cur = el;
      while (cur?.parentNode && cur.parentNode !== document.body) {
        cur = cur.parentNode;
      }
      return cur?.parentNode === document.body ? cur : null;
    }

    function applyInertToSibling(sibling) {
      if (!sibling) return;
      if (supportsInert()) sibling.inert = true;
      else sibling.setAttribute?.('aria-hidden', 'true');
    }

    function restoreSiblingState(sibling, state) {
      if (!sibling || !state) return;
      if (supportsInert()) {
        sibling.inert = state.prevInert;
        if (!state.hadInertAttr) sibling.removeAttribute?.('inert');
      } else if (sibling.setAttribute) {
        if (state.prevAriaHidden == null) sibling.removeAttribute?.('aria-hidden');
        else sibling.setAttribute('aria-hidden', state.prevAriaHidden);
      }
    }

    function syncBackgroundInert() {
      if (typeof document === 'undefined' || !document.body) return;
      const bodyChildren = Array.from(document.body.children || []);

      if (stack.length === 0) {
        savedSiblingStates.forEach((state, sibling) => {
          restoreSiblingState(sibling, state);
        });
        savedSiblingStates.clear();
        return;
      }

      const topEntry = stack[stack.length - 1];
      const topRoot = getBodyRoot(topEntry.el);

      bodyChildren.forEach((child) => {
        if (!child) return;
        const tag = (child.tagName || '').toUpperCase();
        if (SKIP_INERT_TAGS.has(tag)) return;
        if (
          child.id === 'fa-toast-container' ||
          child.id === 'fa-cookie-consent-banner' ||
          (child.classList && child.classList.contains('fa-toast'))
        )
          return;

        if (child === topRoot) {
          if (savedSiblingStates.has(child)) {
            restoreSiblingState(child, savedSiblingStates.get(child));
          }
          return;
        }

        if (!savedSiblingStates.has(child)) {
          savedSiblingStates.set(child, {
            hadInertAttr:
              typeof child.hasAttribute === 'function' ? child.hasAttribute('inert') : false,
            prevInert: Boolean(child.inert),
            prevAriaHidden:
              typeof child.getAttribute === 'function' ? child.getAttribute('aria-hidden') : null,
          });
        }
        applyInertToSibling(child);
      });
    }

    function ensureDialogAria(el, opts) {
      if (!el || typeof el.setAttribute !== 'function') return;
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');

      let labelledBy = opts && opts.labelledBy ? opts.labelledBy : null;
      if (!labelledBy && typeof el.getAttribute === 'function') {
        const existing = el.getAttribute('aria-labelledby');
        if (existing && existing.trim()) {
          labelledBy = existing.trim();
        }
      }

      if (!labelledBy && typeof el.querySelector === 'function') {
        const heading = el.querySelector('h1, h2, h3, h4, h5, h6');
        if (heading) {
          if (!heading.id) {
            const baseId = el.id ? `${el.id}-title` : `fa-dialog-title-${++titleIdCounter}`;
            heading.id = baseId;
          }
          labelledBy = heading.id;
        }
      }

      if (labelledBy) {
        el.setAttribute('aria-labelledby', labelledBy);
      }
    }

    function handleKeydown(e) {
      if (stack.length === 0) return;
      const top = stack[stack.length - 1];
      if (!top?.el) return;

      if (e.key === 'Escape') {
        if (top.dismissible === false) return;
        e.preventDefault?.();
        if (typeof top.onRequestClose === 'function') top.onRequestClose();
        else close(top.el);
        return;
      }

      if (e.key === 'Tab') {
        const focusables = getFocusableElements(top.el);
        if (focusables.length === 0) {
          e.preventDefault?.();
          if (top.el.getAttribute?.('tabindex') === null) {
            top.el.setAttribute('tabindex', '-1');
            top.addedTabIndex = true;
          }
          focusSafely(top.el);
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = typeof document !== 'undefined' ? document.activeElement : null;
        const inside = Boolean(active && top.el.contains?.(active));

        if (e.shiftKey) {
          if (active === first || !inside) {
            e.preventDefault?.();
            focusSafely(last);
          }
        } else if (active === last || !inside) {
          e.preventDefault?.();
          focusSafely(first);
        }
      }
    }

    function ensureKeydownBound() {
      if (keydownBound || typeof document === 'undefined' || !document.addEventListener) return;
      document.addEventListener('keydown', handleKeydown);
      keydownBound = true;
    }

    function resolveInitialFocus(el, initialFocus) {
      if (!initialFocus) return null;
      if (typeof initialFocus === 'function') return initialFocus(el);
      if (typeof initialFocus === 'string') return el.querySelector?.(initialFocus) || null;
      if (typeof initialFocus === 'object' && initialFocus.focus) return initialFocus;
      return null;
    }

    function open(el, opts = {}) {
      if (!el) return null;
      ensureKeydownBound();
      ensureDialogAria(el, opts);

      const existingIdx = stack.findIndex((item) => item.el === el);
      let entry;
      if (existingIdx !== -1) {
        entry = stack.splice(existingIdx, 1)[0];
        for (const k of ['triggerEl', 'dismissible', 'onRequestClose', 'onClose']) {
          if (opts[k] !== undefined) entry[k] = opts[k];
        }
      } else {
        const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
        entry = {
          el,
          triggerEl: opts.triggerEl || activeEl || null,
          dismissible: opts.dismissible !== false,
          onRequestClose: typeof opts.onRequestClose === 'function' ? opts.onRequestClose : null,
          onClose: typeof opts.onClose === 'function' ? opts.onClose : null,
          addedTabIndex: false,
        };
      }

      stack.push(entry);
      syncBackgroundInert();

      let target = resolveInitialFocus(el, opts.initialFocus);
      if (target && !isElementVisible(target, el)) target = null;
      if (!target) target = getFocusableElements(el)[0] || null;
      if (target) {
        focusSafely(target);
      } else {
        if (el.getAttribute?.('tabindex') === null) {
          el.setAttribute('tabindex', '-1');
          entry.addedTabIndex = true;
        }
        focusSafely(el);
      }

      return entry;
    }

    function close(el) {
      if (stack.length === 0) return false;
      const idx = el ? stack.findIndex((item) => item.el === el) : stack.length - 1;
      if (idx === -1) return false;

      const [entry] = stack.splice(idx, 1);

      if (entry.addedTabIndex) entry.el?.removeAttribute?.('tabindex');

      // Restore background inert/aria-hidden BEFORE restoring focus
      syncBackgroundInert();

      const trigger = entry.triggerEl;
      if (
        trigger &&
        trigger !== (typeof document !== 'undefined' ? document.body : null) &&
        trigger.isConnected !== false &&
        !trigger.disabled &&
        trigger.focus
      ) {
        focusSafely(trigger);
      }

      entry.onClose?.();
      return true;
    }

    function setDismissible(el, dismissible) {
      const entry = stack.find((item) => item.el === el);
      if (entry) {
        entry.dismissible = Boolean(dismissible);
      }
    }

    function isOpen(el) {
      if (!el) return stack.length > 0;
      return stack.some((item) => item.el === el);
    }

    function getStack() {
      return stack.slice();
    }

    return {
      open,
      close,
      setDismissible,
      isOpen,
      getStack,
      getFocusableElements,
      focusSafely,
      isElementVisible,
    };
  })();

  // ────────────────────────────────────────────────────────
  // 2b. Shared Focus Handoff Helpers (WCAG 2.2 SC 2.4.3)
  // ────────────────────────────────────────────────────────
  function isElementFocusableTarget(el) {
    if (!el || typeof el.focus !== 'function') return false;
    if (el.isConnected === false) return false;
    if (el.disabled) return false;
    const boundary = typeof document !== 'undefined' && document.body ? document.body : null;
    return FootyDialog.isElementVisible(el, boundary);
  }

  function resolveFocusElement(candidate) {
    if (!candidate) return null;
    if (typeof candidate === 'string') {
      if (typeof document === 'undefined' || typeof document.querySelector !== 'function')
        return null;
      try {
        return document.querySelector(candidate);
      } catch (_) {
        return null;
      }
    }
    return candidate;
  }

  function queryContainerFocusables(container, itemSelector) {
    if (!container) return [];
    if (itemSelector && typeof container.querySelectorAll === 'function') {
      let matches;
      try {
        matches = Array.from(container.querySelectorAll(itemSelector));
      } catch (_) {
        matches = [];
      }
      return matches.filter((el) => {
        if (!el || el.disabled || el.isConnected === false) return false;
        if (typeof el.getAttribute === 'function' && el.getAttribute('tabindex') === '-1')
          return false;
        return FootyDialog.isElementVisible(el, container);
      });
    }
    return FootyDialog.getFocusableElements(container);
  }

  /**
   * Safely moves keyboard focus to the first connected, visible, focusable candidate
   * without triggering viewport scroll jumps (uses FootyDialog.focusSafely).
   *
   * @param {Element|string|Array<Element|string>|null} target
   * @param {string|Array<Element|string>} [fallbackSelectors=['#guess-input']]
   * @returns {Element|null} The element that received focus, or null if none succeeded.
   */
  function moveFocusSafely(target, fallbackSelectors) {
    const candidates = [];
    if (Array.isArray(target)) {
      candidates.push(...target);
    } else if (target) {
      candidates.push(target);
    }

    const fallbacks =
      fallbackSelectors === undefined
        ? ['#guess-input']
        : Array.isArray(fallbackSelectors)
          ? fallbackSelectors
          : fallbackSelectors
            ? [fallbackSelectors]
            : [];
    candidates.push(...fallbacks);

    for (let i = 0; i < candidates.length; i++) {
      const el = resolveFocusElement(candidates[i]);
      if (el && isElementFocusableTarget(el)) {
        if (FootyDialog.focusSafely(el)) {
          return el;
        }
      }
    }
    return null;
  }

  /**
   * Runs a DOM mutation (hiding, disabling, or replacing controls via innerHTML) while
   * preserving logical keyboard focus order when the activated trigger or container held focus.
   *
   * @param {Element|string|null} triggerEl
   * @param {Function} mutationFn
   * @param {object} [options]
   * @param {Element|string} [options.container]
   * @param {string} [options.itemSelector]
   * @param {Element|string|Function} [options.preferredTarget]
   * @param {string|Array<Element|string>} [options.fallbackSelectors=['#guess-input']]
   * @param {boolean} [options.force=false]
   * @returns {*} The return value of mutationFn.
   */
  function preserveFocusOnRemoval(triggerEl, mutationFn, options) {
    if (typeof mutationFn !== 'function') return undefined;
    const opts = options || {};
    const doc = typeof document !== 'undefined' ? document : null;
    const resolvedTrigger = resolveFocusElement(triggerEl);
    const resolvedContainer = resolveFocusElement(opts.container);
    const activeBefore = doc ? doc.activeElement : null;

    const triggerHeldFocus = Boolean(
      resolvedTrigger &&
      activeBefore &&
      (activeBefore === resolvedTrigger ||
        (typeof resolvedTrigger.contains === 'function' && resolvedTrigger.contains(activeBefore)))
    );
    const containerHeldFocus = Boolean(
      resolvedContainer &&
      activeBefore &&
      activeBefore !== doc.body &&
      activeBefore !== doc.documentElement &&
      typeof resolvedContainer.contains === 'function' &&
      resolvedContainer.contains(activeBefore)
    );
    const hadFocus = Boolean(opts.force) || triggerHeldFocus || containerHeldFocus;

    if (!hadFocus) {
      return mutationFn();
    }

    let prevIndex = -1;
    let nextSiblingEl = null;
    let prevSiblingEl = null;

    if (resolvedContainer) {
      const preList = queryContainerFocusables(resolvedContainer, opts.itemSelector);
      const needle = resolvedTrigger || activeBefore;
      prevIndex = preList.indexOf(needle);
      if (prevIndex === -1 && activeBefore && activeBefore !== needle) {
        prevIndex = preList.indexOf(activeBefore);
      }
      if (prevIndex === -1 && needle) {
        prevIndex = preList.findIndex(
          (item) => typeof item.contains === 'function' && item.contains(needle)
        );
      }
      if (prevIndex >= 0) {
        nextSiblingEl = preList[prevIndex + 1] || null;
        prevSiblingEl = preList[prevIndex - 1] || null;
      }
    }

    const result = mutationFn();

    // Do not steal focus if mutation opened a modal dialog
    if (FootyDialog.isOpen()) {
      return result;
    }

    // If focus already moved intentionally to another connected, visible focusable control, keep it
    const activeAfter = doc ? doc.activeElement : null;
    if (
      activeAfter &&
      activeAfter !== doc.body &&
      activeAfter !== doc.documentElement &&
      activeAfter !== resolvedTrigger &&
      activeAfter !== activeBefore &&
      isElementFocusableTarget(activeAfter)
    ) {
      return result;
    }

    // Priority 1: Explicit preferredTarget
    if (opts.preferredTarget) {
      const preferred =
        typeof opts.preferredTarget === 'function' ? opts.preferredTarget() : opts.preferredTarget;
      if (preferred && moveFocusSafely(preferred, [])) {
        return result;
      }
    }

    // Priority 2: Next (or previous if last) focusable control in DOM order within container
    const postContainer = resolveFocusElement(opts.container) || resolvedContainer;
    if (postContainer) {
      if (
        nextSiblingEl &&
        nextSiblingEl !== resolvedTrigger &&
        isElementFocusableTarget(nextSiblingEl)
      ) {
        if (moveFocusSafely(nextSiblingEl, [])) {
          return result;
        }
      }

      const postList = queryContainerFocusables(postContainer, opts.itemSelector);
      if (postList.length > 0) {
        const targetIdx = prevIndex >= 0 ? Math.min(prevIndex, postList.length - 1) : 0;
        if (moveFocusSafely(postList[targetIdx], [])) {
          return result;
        }
      }

      if (
        prevSiblingEl &&
        prevSiblingEl !== resolvedTrigger &&
        isElementFocusableTarget(prevSiblingEl)
      ) {
        if (moveFocusSafely(prevSiblingEl, [])) {
          return result;
        }
      }
    }

    // Priority 3: Fallback selectors (defaults to '#guess-input')
    const fallbacks =
      opts.fallbackSelectors !== undefined ? opts.fallbackSelectors : ['#guess-input'];
    moveFocusSafely(null, fallbacks);

    return result;
  }

  function showGuessError(msg, elOrId = 'error-message') {
    const el = typeof elOrId === 'string' ? $id(elOrId) : elOrId;
    if (el) {
      el.textContent = msg;
      el.classList?.remove('hidden');
    }
    FootyAnnouncer.announce(msg, 'assertive');
    return msg;
  }

  // ── Module: src/footy-ui/js/notifications.js ──
  // Theme-aware toast notifications and confirmation dialogs

  function toast(msg, type = 'info', opts = {}) {
    let container = $id('fa-toast-container');
    if (!container) {
      container = $el('div');
      container.id = 'fa-toast-container';
      document.body.appendChild(container);
    }

    const item = $el('div');
    item.className = `fa-toast-item fa-toast-${type}`;
    item.textContent = msg;

    container.appendChild(item);

    if (!opts || !opts.silentAnnounce) {
      FootyAnnouncer.announce(msg, type === 'error' ? 'assertive' : 'polite');
    }

    // Auto remove after animation finishes
    setTimeout(() => {
      item.style.opacity = '0';
      setTimeout(() => item.remove(), 300);
    }, 2200);
  }

  /**
   * Shows a beautiful theme-aware custom confirmation modal.
   * @param {object} opts
   * @param {string} opts.title
   * @param {string} opts.message
   * @param {string} [opts.confirmText='CONFIRM']
   * @param {string} [opts.cancelText='CANCEL']
   * @param {Function} opts.onConfirm
   * @param {Function} [opts.onCancel]
   */
  function confirmModal(opts) {
    const isEs = typeof FootyI18n !== 'undefined' && FootyI18n.getLang() === 'es';
    const defaultCancel = isEs ? 'CANCELAR' : 'CANCEL';
    const defaultConfirm = isEs ? 'CONFIRMAR' : 'CONFIRM';

    const backdrop = $el('div');
    backdrop.className = 'fa-confirm-backdrop';

    const card = $el('div');
    card.className = 'fa-confirm-card';

    card.innerHTML = `
          <h2 id="fa-confirm-title" class="font-headline text-2xl text-accent uppercase italic tracking-wide mb-2">${opts.title}</h2>
          <p class="text-on-surface-variant text-sm mb-6">${opts.message}</p>
          <div class="flex gap-3 justify-center">
              <button id="fa-confirm-cancel" type="button" class="flex-1 py-2.5 bg-surface-container-high border border-white/10 text-white font-headline text-md uppercase italic rounded-xl hover:bg-surface-container-highest transition-all">
                  ${opts.cancelText || defaultCancel}
              </button>
              <button id="fa-confirm-ok" type="button" class="flex-1 py-2.5 bg-accent text-black font-headline text-md uppercase italic rounded-xl hover:brightness-110 active:scale-95 transition-all">
                  ${opts.confirmText || defaultConfirm}
              </button>
          </div>
      `;

    backdrop.appendChild(card);
    document.body.appendChild(backdrop);

    let closed = false;
    const close = (cb) => {
      if (closed) return;
      closed = true;
      FootyDialog.close(backdrop);
      backdrop.remove();
      if (cb) cb();
    };

    const okBtn = card.querySelector('#fa-confirm-ok') || $id('fa-confirm-ok');
    const cancelBtn = card.querySelector('#fa-confirm-cancel') || $id('fa-confirm-cancel');
    if (okBtn) okBtn.onclick = () => close(opts.onConfirm);
    if (cancelBtn) cancelBtn.onclick = () => close(opts.onCancel);

    FootyDialog.open(backdrop, {
      labelledBy: 'fa-confirm-title',
      onRequestClose: () => close(opts.onCancel),
    });
  }

  // ── Module: src/footy-ui/js/storage.js ──
  // Persistent localStorage state, streaks, and archive in-progress tracking

  // ────────────────────────────────────────────────────────
  // 5. FootyStorage — Namespaced localStorage per game
  // ────────────────────────────────────────────────────────
  let storageScopeResolver = null;

  function setStorageScopeResolver(fn) {
    storageScopeResolver = typeof fn === 'function' ? fn : null;
  }

  /**
   * @param {string} gameId — e.g. "top_transfers"
   */
  function FootyStorage(gameId) {
    const scopedGameId =
      (typeof storageScopeResolver === 'function' && storageScopeResolver(gameId)) || gameId;
    const KEY = `footy_v2_${scopedGameId}`;
    const INPROGRESS_KEY = `footy_v2_${scopedGameId}_inprogress`;
    let cachedMainRaw = undefined;
    let cachedMainData = null;
    let cachedInProgressRaw = undefined;
    let cachedInProgressData = null;

    function invalidateMainCache() {
      cachedMainRaw = undefined;
      cachedMainData = null;
    }

    function invalidateInProgressCache() {
      cachedInProgressRaw = undefined;
      cachedInProgressData = null;
    }

    function cloneMainData(d) {
      return {
        played: d.played,
        won: d.won,
        streak: d.streak,
        bestStreak: d.bestStreak,
        lastPlayedDate: d.lastPlayedDate,
        lastPuzzleNum: d.lastPuzzleNum,
        history: Object.assign({}, d.history),
      };
    }

    function load() {
      try {
        const raw = localStorage.getItem(KEY);
        if (cachedMainData !== null && raw === cachedMainRaw) {
          return cloneMainData(cachedMainData);
        }
        if (raw) {
          const parsed = JSON.parse(raw);
          const normalized = {
            played: parsed.played || 0,
            won: parsed.won || 0,
            streak: parsed.streak || 0,
            bestStreak: parsed.bestStreak || 0,
            lastPlayedDate: parsed.lastPlayedDate || null,
            lastPuzzleNum: parsed.lastPuzzleNum !== undefined ? parsed.lastPuzzleNum : null,
            history: parsed.history ? Object.assign({}, parsed.history) : {},
          };
          cachedMainRaw = raw;
          cachedMainData = normalized;
          return cloneMainData(normalized);
        }
        cachedMainRaw = raw;
        cachedMainData = null;
      } catch (_) {
        invalidateMainCache();
      }
      return {
        played: 0,
        won: 0,
        streak: 0,
        bestStreak: 0,
        lastPlayedDate: null,
        lastPuzzleNum: null,
        history: {},
      };
    }

    function save(data) {
      invalidateMainCache();
      try {
        const serialized = JSON.stringify(data);
        localStorage.setItem(KEY, serialized);
        cachedMainRaw = serialized;
        cachedMainData = cloneMainData(data);
      } catch (_) {
        invalidateMainCache();
      }
    }

    function loadInProgressData() {
      try {
        const raw = localStorage.getItem(INPROGRESS_KEY);
        if (cachedInProgressRaw !== undefined && raw === cachedInProgressRaw) {
          return cachedInProgressData;
        }
        if (!raw) {
          cachedInProgressRaw = raw;
          cachedInProgressData = null;
          return null;
        }
        const parsed = JSON.parse(raw);
        cachedInProgressRaw = raw;
        cachedInProgressData = parsed;
        return parsed;
      } catch (_) {
        invalidateInProgressCache();
        return null;
      }
    }

    /** Returns today's ISO date string "YYYY-MM-DD" */
    function todayStr() {
      return new Date().toISOString().slice(0, 10);
    }

    /** Returns true if a history key belongs to a Back-in-Time archive puzzle */
    function isArchiveKey(key) {
      return typeof key === 'string' && key.startsWith('bit_');
    }

    /**
     * Dynamically resolves whether a puzzle interaction should use archive ('bit_') storage
     * or today's live daily storage. Same-day _p{today} links resolve to daily mode even if
     * the caller passed isBackInTime=true.
     */
    function resolveArchiveMode(puzzleNum, isBackInTime) {
      if (!isBackInTime) return false;
      const p = (typeof window !== 'undefined' && window.location?.pathname) || '';
      if (/_p\d+\.html$/.test(p)) {
        return resolveIsBackInTime(p, gameId, puzzleNum);
      }
      if (/_d\d+\.html$/.test(p)) return true;
      const numericPuzzle = Number(puzzleNum);
      if (!Number.isFinite(numericPuzzle) || numericPuzzle <= 0) return true;
      const liveTodayNum = getGamePuzzleNum(gameId);
      if (liveTodayNum > 0 && numericPuzzle === liveTodayNum) {
        return false;
      }
      return true;
    }

    /**
     * Computes whole UTC calendar days between two "YYYY-MM-DD" strings (toDateStr - fromDateStr).
     * Returns null if either input is missing or malformed.
     */
    function utcDayDiff(fromDateStr, toDateStr) {
      if (typeof fromDateStr !== 'string' || typeof toDateStr !== 'string') return null;
      const fromMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fromDateStr);
      const toMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(toDateStr);
      if (!fromMatch || !toMatch) return null;
      const fromMs = Date.UTC(Number(fromMatch[1]), Number(fromMatch[2]) - 1, Number(fromMatch[3]));
      const toMs = Date.UTC(Number(toMatch[1]), Number(toMatch[2]) - 1, Number(toMatch[3]));
      return Math.round((toMs - fromMs) / 86400000);
    }

    /** Returns active streak or 0 if lastPlayedDate is older than yesterday in UTC */
    function getActiveStreak(data) {
      if (!data || !data.streak) return 0;
      const daysSinceLast = utcDayDiff(data.lastPlayedDate, todayStr());
      if (daysSinceLast === null || daysSinceLast > 1) {
        return 0;
      }
      return data.streak;
    }

    /** Returns true if the user has already completed today's puzzle */
    this.hasPlayedToday = () => {
      const d = load();
      const today = todayStr();
      if (d.lastPlayedDate === today) return true;
      for (const k in d.history || {}) {
        if (isArchiveKey(k)) continue;
        if (d.history[k] && d.history[k].date === today) {
          return true;
        }
      }
      return false;
    };

    function resolveTodayResult(d) {
      const today = todayStr();
      if (d.lastPlayedDate === today && d.lastPuzzleNum !== null) {
        const lastKey = String(d.lastPuzzleNum);
        if (!isArchiveKey(lastKey)) {
          const res = d.history[lastKey];
          if (res) return res;
        }
      }
      for (const k in d.history || {}) {
        if (isArchiveKey(k)) continue;
        if (d.history[k] && d.history[k].date === today) {
          return d.history[k];
        }
      }
      return null;
    }

    function resolveTodayStatus(d) {
      const res = resolveTodayResult(d);
      if (res) {
        const outcome =
          res.won || res.outcome === 'win' ? 'win' : res.outcome === 'partial' ? 'partial' : 'loss';
        return {
          status: outcome === 'win' ? 'won' : outcome,
          score: res.score,
          maxScore: res.maxScore,
          outcome,
        };
      }
      const data = loadInProgressData();
      if (data && data.date === todayStr() && data.state) {
        return { status: 'in_progress', state: data.state, puzzleNum: data.puzzleNum };
      }
      return { status: 'unplayed' };
    }

    /** Returns today's completed result if present */
    this.getTodayResult = () => resolveTodayResult(load());

    /** Returns true if this specific puzzleNum is already in history */
    this.hasPlayedPuzzle = (puzzleNum, isBackInTime = false) =>
      Boolean(this.getPuzzleResult(puzzleNum, isBackInTime));

    /** Get stored puzzle result or null */
    this.getPuzzleResult = (puzzleNum, isBackInTime = false) => {
      const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
      const d = load();
      const histKey = archiveMode ? `bit_${puzzleNum}` : String(puzzleNum);
      const res = d.history[histKey] || null;
      // Strict date verification: ignore stale results from previous calendar dates or missing dates
      if (res && !archiveMode && res.date !== todayStr()) {
        return null;
      }
      return res;
    };

    /** Reset a specific puzzle from history (e.g. for replay / practice mode or recovering corrupt state) */
    this.resetPuzzle = (puzzleNum, isBackInTime = false) => {
      const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
      const d = load();
      const histKey = archiveMode ? `bit_${puzzleNum}` : String(puzzleNum);
      if (d.history[histKey]) {
        delete d.history[histKey];
        if (!archiveMode && String(d.lastPuzzleNum) === String(puzzleNum)) {
          d.lastPlayedDate = null;
          d.lastPuzzleNum = null;
        }
        save(d);
      } else {
        invalidateMainCache();
      }
      return d;
    };

    const ARCHIVE_INPROGRESS_MAX_AGE_DAYS = 14;
    const ARCHIVE_INPROGRESS_MAX_ENTRIES = 10;
    let lastArchiveWriteTs = 0;

    function getArchiveInProgressKey() {
      return `footy_v2_${scopedGameId}_inprogress_bit`;
    }

    function loadArchiveInProgressMap() {
      try {
        const raw = localStorage.getItem(getArchiveInProgressKey());
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        return parsed;
      } catch (_) {
        return {};
      }
    }

    function saveArchiveInProgressMap(map) {
      try {
        const key = getArchiveInProgressKey();
        const keys = map && typeof map === 'object' ? Object.keys(map) : [];
        if (keys.length === 0) {
          localStorage.removeItem(key);
        } else {
          localStorage.setItem(key, JSON.stringify(map));
        }
      } catch (_) {}
    }

    function pruneArchiveInProgressMap(map) {
      const today = todayStr();
      const validEntries = [];
      for (const k of Object.keys(map || {})) {
        const entry = map[k];
        if (!entry || typeof entry !== 'object' || !entry.state) continue;
        const daysOld = utcDayDiff(entry.date, today);
        if (daysOld === null || daysOld > ARCHIVE_INPROGRESS_MAX_AGE_DAYS) continue;
        const sortTs =
          typeof entry.updatedAt === 'number' && !Number.isNaN(entry.updatedAt)
            ? entry.updatedAt
            : Date.parse(entry.date) || 0;
        validEntries.push({ key: k, entry, sortTs });
      }
      validEntries.sort((a, b) => b.sortTs - a.sortTs);
      const pruned = {};
      const limit = Math.min(validEntries.length, ARCHIVE_INPROGRESS_MAX_ENTRIES);
      for (let i = 0; i < limit; i++) {
        pruned[validEntries[i].key] = validEntries[i].entry;
      }
      return pruned;
    }

    /** Clear any mid-game in-progress state */
    this.clearInProgress = (puzzleNum, isBackInTime = false) => {
      const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
      if (archiveMode) {
        if (puzzleNum === undefined || puzzleNum === null) return;
        const map = loadArchiveInProgressMap();
        const key = String(puzzleNum);
        if (Object.prototype.hasOwnProperty.call(map, key)) {
          delete map[key];
          saveArchiveInProgressMap(map);
        }
        return;
      }
      invalidateInProgressCache();
      try {
        localStorage.removeItem(INPROGRESS_KEY);
        cachedInProgressRaw = null;
        cachedInProgressData = null;
      } catch (_) {
        invalidateInProgressCache();
      }
    };

    /** Save mid-game in-progress state for today's puzzle or a Back-in-Time archive puzzle */
    this.saveInProgress = (puzzleNum, state, isBackInTime = false) => {
      const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
      if (this.hasPlayedPuzzle(puzzleNum, archiveMode)) return;
      if (archiveMode) {
        if (puzzleNum === undefined || puzzleNum === null) return;
        try {
          const map = loadArchiveInProgressMap();
          const nowTs = Math.max(Date.now(), lastArchiveWriteTs + 1);
          lastArchiveWriteTs = nowTs;
          map[String(puzzleNum)] = {
            puzzleNum: Number(puzzleNum),
            date: todayStr(),
            updatedAt: nowTs,
            state: state,
          };
          saveArchiveInProgressMap(pruneArchiveInProgressMap(map));
        } catch (_) {}
        return;
      }
      invalidateInProgressCache();
      try {
        const payload = {
          puzzleNum: Number(puzzleNum),
          date: todayStr(),
          state: state,
        };
        const serialized = JSON.stringify(payload);
        localStorage.setItem(INPROGRESS_KEY, serialized);
        cachedInProgressRaw = serialized;
        cachedInProgressData = payload;
      } catch (_) {
        invalidateInProgressCache();
      }
    };

    /** Retrieve in-progress state for current or archive puzzle, discarding if stale/mismatched */
    this.getInProgress = (puzzleNum, isBackInTime = false) => {
      const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
      if (this.hasPlayedPuzzle(puzzleNum, archiveMode)) return null;
      if (archiveMode) {
        if (puzzleNum === undefined || puzzleNum === null) return null;
        try {
          const map = loadArchiveInProgressMap();
          const key = String(puzzleNum);
          const entry = map[key];
          if (!entry || typeof entry !== 'object') return null;
          const daysOld = utcDayDiff(entry.date, todayStr());
          if (daysOld === null || daysOld > ARCHIVE_INPROGRESS_MAX_AGE_DAYS) {
            delete map[key];
            saveArchiveInProgressMap(map);
            return null;
          }
          return entry.state || null;
        } catch (_) {
          return null;
        }
      }
      try {
        const data = loadInProgressData();
        if (!data) return null;
        if (data.date !== todayStr() || Number(data.puzzleNum) !== Number(puzzleNum)) {
          // Stale or different day / different puzzle -> clean up to prevent spoilers
          this.clearInProgress();
          return null;
        }
        return data.state || null;
      } catch (_) {
        return null;
      }
    };

    /** Returns true if there is an active mid-game in-progress session for today */
    this.hasInProgressToday = () => {
      if (this.hasPlayedToday()) return false;
      const data = loadInProgressData();
      return Boolean(data && data.date === todayStr() && data.state);
    };

    /** Returns comprehensive today status: 'won' | 'partial' | 'loss' | 'in_progress' | 'unplayed' */
    this.getTodayStatus = () => resolveTodayStatus(load());

    /** Returns today's status and full stats in a single storage read pass */
    this.getLobbyState = () => {
      const d = load();
      const todayStatus = resolveTodayStatus(d);
      const stats = Object.assign({}, d, { streak: getActiveStreak(d) });
      return { todayStatus, stats };
    };

    /** Record a completed game result */
    this.recordResult = (
      puzzleNum,
      won,
      score,
      maxScore,
      isBackInTime = false,
      outcome = null,
      extra = null
    ) => {
      const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
      this.clearInProgress(puzzleNum, archiveMode);
      const d = load();
      const today = todayStr();
      const histKey = archiveMode ? `bit_${puzzleNum}` : String(puzzleNum);
      const existing = d.history[histKey];
      if (existing && (archiveMode || existing.date === today)) {
        return Object.assign({}, d, { streak: getActiveStreak(d) });
      }
      const resolvedOutcome = outcome || (won ? 'win' : 'loss');
      const isPartial = resolvedOutcome === 'partial';

      if (!archiveMode) {
        const isConsecutiveDay = utcDayDiff(d.lastPlayedDate, today) === 1;
        d.played++;
        if (won) {
          d.won++;
          d.streak = isConsecutiveDay ? d.streak + 1 : 1;
        } else if (isPartial) {
          // Partial success preserves streak only on consecutive UTC days
          d.streak = isConsecutiveDay ? d.streak : 0;
        } else {
          d.streak = 0;
        }
        d.bestStreak = Math.max(d.bestStreak, d.streak);
        d.lastPlayedDate = today;
        d.lastPuzzleNum = puzzleNum;
      }
      // Always record in history (even back-in-time, separately keyed)
      const base = { won, outcome: resolvedOutcome, score, maxScore, date: today };
      d.history[histKey] =
        extra && typeof extra === 'object' && !Array.isArray(extra)
          ? Object.assign({}, extra, base)
          : base;
      save(d);
      return Object.assign({}, d, { streak: getActiveStreak(d) });
    };

    /** Get full stats object */
    this.getStats = () => {
      const d = load();
      d.streak = getActiveStreak(d);
      return d;
    };

    /** Get streak from stored data */
    this.getStreak = () => getActiveStreak(load());

    /** Get best streak */
    this.getBestStreak = () => load().bestStreak;
  }

  FootyStorage.setScopeResolver = setStorageScopeResolver;

  // ── Module: src/footy-ui/js/consent.js ──
  // GDPR Cookie Consent & Google Consent Mode v2

  // ────────────────────────────────────────────────────────
  // ────────────────────────────────────────────────────────
  // 10. GDPR Cookie Consent & Google Consent Mode v2
  // ────────────────────────────────────────────────────────
  const FootyConsent = {
    STORAGE_KEY: 'playmaker_cookie_consent',
    LEGACY_KEY: 'footy_consent',

    getConsent() {
      try {
        const stored = localStorage.getItem(this.STORAGE_KEY);
        if (stored === 'granted' || stored === 'denied') {
          return stored;
        }
        const legacy = localStorage.getItem(this.LEGACY_KEY);
        if (legacy === 'accepted') {
          localStorage.setItem(this.STORAGE_KEY, 'granted');
          return 'granted';
        }
        if (legacy === 'declined') {
          localStorage.setItem(this.STORAGE_KEY, 'denied');
          return 'denied';
        }
      } catch (e) {}
      return null;
    },

    setConsent(status) {
      const normalized = status === 'granted' ? 'granted' : 'denied';
      try {
        localStorage.setItem(this.STORAGE_KEY, normalized);
        localStorage.setItem(this.LEGACY_KEY, normalized === 'granted' ? 'accepted' : 'declined');
        if (normalized === 'denied') {
          localStorage.removeItem('footy_visitor_id');
        }
      } catch (e) {}

      if (normalized === 'denied') {
        try {
          if (typeof sessionStorage !== 'undefined') {
            sessionStorage.removeItem('footy_session_id');
          }
        } catch (e) {}
        clearAttributionStorage();
        clearPreConsentEvents();
      }

      if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
        window.gtag('consent', 'update', {
          ad_storage: normalized,
          ad_user_data: normalized,
          ad_personalization: normalized,
          analytics_storage: normalized,
        });
      }

      if (normalized === 'granted' && typeof trackEvent === 'function') {
        if (!runtimeState.hasTrackedPageView) {
          trackEvent('page_view');
        }
        trackEvent('cookie_consent_decision', { consent_status: normalized });
        flushPreConsentEvents();
      }

      this.hideBanner();

      if (typeof FootyI18n !== 'undefined' && typeof toast === 'function') {
        toast(_tKey('toast_consent_saved', ''), 'success');
      }
    },

    _lastTriggerEl: null,
    _hideTimer: null,
    _resizeHandler: null,

    _syncBannerMetrics(banner) {
      if (!banner || typeof document === 'undefined') return;
      let heightPx = 0;
      const rect = banner.getBoundingClientRect?.();
      if (rect?.height > 0) {
        heightPx =
          typeof window !== 'undefined' &&
          typeof window.innerHeight === 'number' &&
          window.innerHeight > 0 &&
          typeof rect.top === 'number'
            ? Math.max(Math.ceil(rect.height), Math.ceil(window.innerHeight - rect.top))
            : Math.ceil(rect.height);
      }
      if (!heightPx && typeof banner.offsetHeight === 'number' && banner.offsetHeight > 0) {
        heightPx = Math.ceil(banner.offsetHeight);
      }
      document.documentElement?.style?.setProperty?.('--fa-consent-height', `${heightPx}px`);
      document.body?.classList?.add?.('fa-consent-open');
    },

    _clearBannerMetrics() {
      if (typeof document !== 'undefined') {
        document.documentElement?.style?.setProperty?.('--fa-consent-height', '0px');
        document.body?.classList?.remove?.('fa-consent-open');
      }
      if (this._resizeHandler && typeof window !== 'undefined') {
        window.removeEventListener?.('resize', this._resizeHandler);
        this._resizeHandler = null;
      }
    },

    showBanner(options = {}) {
      const opts = options || {};
      const existing = $id('fa-cookie-consent-banner');
      if (existing) {
        if (this._hideTimer) {
          clearTimeout(this._hideTimer);
          this._hideTimer = null;
        }
        existing.style.opacity = '';
        existing.style.transform = '';
        this._syncBannerMetrics(existing);
        this._focusAndScrollBanner(existing, opts);
        return;
      }

      const banner = $el('div');
      banner.id = 'fa-cookie-consent-banner';
      banner.className = 'fa-consent-banner';
      banner.setAttribute('role', 'region');
      banner.setAttribute('aria-labelledby', 'fa-consent-title');

      const isEs = isSpanishLocale();
      const privacyPath = isEs ? '/es/privacy.html' : '/privacy.html';
      const termsPath = isEs ? '/es/terms.html' : '/terms.html';
      const title = uiT('cookie_consent_title', 'COOKIE PREFERENCES');
      const msg = uiT('cookie_consent_msg', '');
      const privacyText = uiT('cookie_privacy_link', 'Privacy');
      const termsText = uiT('cookie_terms_link', 'Terms');
      const declineText = uiT('cookie_consent_decline', 'DECLINE');
      const acceptText = uiT('cookie_consent_accept', 'ACCEPT');

      banner.innerHTML =
        `<div class="fa-consent-content"><h2 id="fa-consent-title" tabindex="-1" class="sr-only">${title}</h2>` +
        `<div class="fa-consent-copy"><span class="material-symbols-outlined text-accent fa-consent-icon select-none" aria-hidden="true">cookie</span>` +
        `<p class="fa-consent-text">${msg} <a href="${privacyPath}" class="text-accent underline hover:brightness-110 transition-colors">${privacyText}</a> ` +
        `<span class="text-white/30" aria-hidden="true">&middot;</span> ` +
        `<a href="${termsPath}" class="text-accent underline hover:brightness-110 transition-colors">${termsText}</a></p></div>` +
        `<div class="fa-consent-actions"><button id="fa-consent-decline" type="button" class="fa-consent-btn bg-surface-container-high border border-white/10 hover:border-white/20 text-on-surface-variant hover:text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer">${declineText}</button>` +
        `<button id="fa-consent-accept" type="button" class="fa-consent-btn bg-accent text-black font-bold uppercase tracking-wider rounded-xl text-xs hover:brightness-110 active:scale-95 transition-all shadow-lg shadow-accent/20 cursor-pointer">${acceptText}</button></div></div>`;

      if (document.body && typeof document.body.appendChild === 'function') {
        document.body.appendChild(banner);
      }

      this._syncBannerMetrics(banner);
      if (typeof banner.addEventListener === 'function') {
        banner.addEventListener(
          'animationend',
          () => {
            const liveBanner = $id('fa-cookie-consent-banner');
            if (!this._hideTimer && liveBanner === banner) this._syncBannerMetrics(liveBanner);
          },
          { once: true }
        );
      }
      if (typeof window !== 'undefined') {
        if (typeof window.requestAnimationFrame === 'function') {
          window.requestAnimationFrame(() => {
            const liveBanner = $id('fa-cookie-consent-banner');
            if (liveBanner) this._syncBannerMetrics(liveBanner);
          });
        }
        if (typeof window.addEventListener === 'function') {
          if (this._resizeHandler && typeof window.removeEventListener === 'function') {
            window.removeEventListener('resize', this._resizeHandler);
          }
          this._resizeHandler = () => {
            const liveBanner = $id('fa-cookie-consent-banner');
            if (liveBanner) this._syncBannerMetrics(liveBanner);
          };
          window.addEventListener('resize', this._resizeHandler);
        }
      }

      const acceptBtn = $id('fa-consent-accept');
      if (acceptBtn) {
        acceptBtn.addEventListener('click', () => {
          this.setConsent('granted');
        });
      }

      const declineBtn = $id('fa-consent-decline');
      if (declineBtn) {
        declineBtn.addEventListener('click', () => {
          this.setConsent('denied');
        });
      }

      this._focusAndScrollBanner(banner, opts);
    },

    _focusAndScrollBanner(banner, opts) {
      if (!banner || !opts) return;
      if (opts.focus) {
        const focusTarget =
          (typeof banner.querySelector === 'function'
            ? banner.querySelector('#fa-consent-decline') ||
              banner.querySelector('#fa-consent-accept') ||
              banner.querySelector('#fa-consent-title')
            : null) ||
          $id('fa-consent-decline') ||
          $id('fa-consent-accept') ||
          $id('fa-consent-title');
        if (focusTarget && typeof focusTarget.focus === 'function') {
          try {
            focusTarget.focus({ preventScroll: true });
          } catch (e) {
            focusTarget.focus();
          }
        }
      }
    },

    hideBanner() {
      const el = $id('fa-cookie-consent-banner');
      const triggerEl = this._lastTriggerEl;
      this._lastTriggerEl = null;
      this._clearBannerMetrics();

      if (el) {
        const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
        const focusWasInside = Boolean(
          activeEl &&
          (activeEl === el || (typeof el.contains === 'function' && el.contains(activeEl)))
        );

        if (triggerEl && triggerEl.isConnected !== false && typeof triggerEl.focus === 'function') {
          try {
            triggerEl.focus();
          } catch (e) {}
        } else if (focusWasInside && typeof document.querySelector === 'function') {
          const mainEl = document.querySelector('main');
          if (mainEl && typeof mainEl.focus === 'function') {
            if (typeof mainEl.hasAttribute === 'function' && !mainEl.hasAttribute('tabindex')) {
              mainEl.setAttribute('tabindex', '-1');
            }
            try {
              mainEl.focus({ preventScroll: true });
            } catch (e) {
              mainEl.focus();
            }
          }
        }

        el.style.opacity = '0';
        el.style.transform = 'translateY(16px)';
        if (this._hideTimer) {
          clearTimeout(this._hideTimer);
        }
        this._hideTimer = setTimeout(() => {
          this._hideTimer = null;
          if (typeof el.remove === 'function') {
            el.remove();
          }
        }, 200);
      }
    },

    bindSettingsTriggers() {
      if (typeof document === 'undefined') return;
      document.querySelectorAll('[data-action="open-cookie-settings"]').forEach((btn) => {
        btn.removeEventListener('click', this._onTriggerClick);
        btn.addEventListener('click', this._onTriggerClick);
      });
    },

    _onTriggerClick(e) {
      if (e && e.preventDefault) e.preventDefault();
      FootyConsent._lastTriggerEl =
        e && e.currentTarget
          ? e.currentTarget
          : typeof document !== 'undefined'
            ? document.activeElement
            : null;
      FootyConsent.showBanner({ focus: true, scrollIntoView: true });
    },
  };

  function initAnalyticsAndConsent() {
    const consent = FootyConsent.getConsent();
    if (consent !== 'denied') {
      captureLandingAttribution();
    }
    if (!consent) {
      FootyConsent.showBanner();
    } else {
      if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
        window.gtag('consent', 'update', {
          ad_storage: consent,
          ad_user_data: consent,
          ad_personalization: consent,
          analytics_storage: consent,
        });
      }
    }
    FootyConsent.bindSettingsTriggers();

    // Error tracking catcher (anonymous exception logging)
    if (typeof window !== 'undefined') {
      window.addEventListener('error', function (event) {
        if (FootyConsent.getConsent() === 'granted' && window.gtag) {
          window.gtag('event', 'exception', {
            description: event.message + ' at ' + event.filename + ':' + event.lineno,
            fatal: true,
          });
        }
      });

      window.addEventListener('unhandledrejection', function (event) {
        if (FootyConsent.getConsent() === 'granted' && window.gtag) {
          window.gtag('event', 'exception', {
            description:
              'Unhandled Promise: ' +
              (event.reason ? event.reason.message || event.reason : 'unknown'),
            fatal: false,
          });
        }
      });
    }
  }

  // ── Module: src/footy-ui/js/analytics.js ──
  // Attribution, visitor/session tracking, analytics events, puzzle overrides, and language switcher

  const ATTRIBUTION_STORAGE_KEYS = [
    'fa_url_source',
    'fa_utm_medium',
    'fa_utm_campaign',
    'fa_utm_content',
    'fa_utm_term',
  ];

  function readAttributionStorage(key) {
    try {
      if (typeof sessionStorage !== 'undefined') {
        return sessionStorage.getItem(key) || '';
      }
    } catch (e) {}
    return '';
  }

  function writeAttributionStorage(key, value) {
    try {
      if (typeof sessionStorage !== 'undefined') {
        if (value) {
          sessionStorage.setItem(key, value);
        } else {
          sessionStorage.removeItem(key);
        }
      }
    } catch (e) {}
  }

  function clearAttributionStorage() {
    try {
      if (typeof sessionStorage !== 'undefined') {
        ATTRIBUTION_STORAGE_KEYS.forEach((key) => sessionStorage.removeItem(key));
      }
    } catch (e) {}
  }

  function resolveReferrerSource() {
    if (typeof document === 'undefined' || !document.referrer) return '';
    const ref = document.referrer.toLowerCase();
    const currentHost = ((window.location && window.location.hostname) || '').toLowerCase();

    let isInternal = false;
    let refHost = '';
    try {
      const refUrl = new URL(document.referrer);
      refHost = refUrl.hostname.toLowerCase();
      if (
        refHost === currentHost ||
        refHost === 'playmaker.best' ||
        refHost === 'www.playmaker.best'
      ) {
        isInternal = true;
      }
    } catch (e) {
      if (currentHost && window.location && ref.startsWith(window.location.origin)) {
        isInternal = true;
      }
    }

    if (isInternal) return '';

    for (const entry of 'google:google.|instagram:instagram.com,instagr.am|tiktok:tiktok.com|youtube:youtube.com,youtu.be|twitter:twitter.com,t.co,x.com|facebook:facebook.com,fb.com,fb.me|threads:threads.net|whatsapp:whatsapp,wa.me|reddit:reddit.com,redd.it|linkedin:linkedin.com,lnkd.in|telegram:telegram.org,t.me|discord:discord.com,discord.gg|bing:bing.com|yahoo:yahoo.co|duckduckgo:duckduckgo.com|pinterest:pinterest.com,pin.it'.split(
      '|'
    )) {
      const [src, pats] = entry.split(':');
      if (pats.split(',').some((p) => refHost.includes(p) || ref.includes(p))) return src;
    }

    return refHost ? refHost.replace(/^www\./, '') : '';
  }

  const emptyAttr = () => ({
    urlSource: '',
    utmMedium: '',
    utmCampaign: '',
    utmContent: '',
    utmTerm: '',
  });

  /**
   * Captures and returns non-identifying landing campaign attribution
   * (urlSource, utmMedium, utmCampaign, utmContent, utmTerm) in tab-scoped sessionStorage.
   * Never writes storage when consent is explicitly denied.
   */
  function getAttributionContext() {
    if (typeof window === 'undefined' || !window.location) {
      return emptyAttr();
    }
    if (typeof FootyConsent !== 'undefined' && FootyConsent.getConsent() === 'denied') {
      return emptyAttr();
    }
    try {
      const params = new URLSearchParams(window.location.search);
      const rawSource =
        params.get('utm_source') ||
        params.get('ref') ||
        params.get('source') ||
        params.get('referrer');
      const rawMedium = params.get('utm_medium');
      const rawCampaign = params.get('utm_campaign');
      const rawContent = params.get('utm_content');
      const rawTerm = params.get('utm_term');

      let explicitUrlSource = rawSource?.trim().toLowerCase() || '';
      if (!explicitUrlSource) {
        const hit = [
          ['gclid', 'google_ads'],
          ['fbclid', 'facebook'],
          ['ttclid', 'tiktok'],
          ['twclid', 'twitter'],
          ['msclkid', 'bing'],
        ].find(([k]) => params.get(k));
        if (hit) explicitUrlSource = hit[1];
      }

      const prevStoredSource = readAttributionStorage('fa_url_source');
      const refSource = resolveReferrerSource();
      let hasChallengeFallback = false;
      if (!explicitUrlSource && !prevStoredSource && !refSource) {
        const hashC = new URLSearchParams((window.location.hash || '').replace(/^#/, '')).get('c');
        if (
          typeof hashC === 'string' &&
          hashC.length > 0 &&
          hashC.length <= 200 &&
          hashC.length % 4 !== 1 &&
          /^[A-Za-z0-9_-]+$/.test(hashC)
        ) {
          hasChallengeFallback = true;
        }
      }
      const urlSource =
        explicitUrlSource ||
        prevStoredSource ||
        refSource ||
        (hasChallengeFallback ? 'challenge_link' : '');
      if (urlSource) writeAttributionStorage('fa_url_source', urlSource);

      const sourceChanged = Boolean(
        explicitUrlSource && prevStoredSource && explicitUrlSource !== prevStoredSource
      );

      const syncUtm = (raw, key) => {
        if (raw && raw.trim()) {
          const val = raw.trim().toLowerCase();
          writeAttributionStorage(key, val);
          return val;
        }
        if (sourceChanged) {
          writeAttributionStorage(key, '');
          return '';
        }
        return readAttributionStorage(key);
      };

      const resolvedMedium =
        rawMedium ||
        (hasChallengeFallback && !readAttributionStorage('fa_utm_medium') ? 'social_share' : '');

      return {
        urlSource,
        utmMedium: syncUtm(resolvedMedium, 'fa_utm_medium'),
        utmCampaign: syncUtm(rawCampaign, 'fa_utm_campaign'),
        utmContent: syncUtm(rawContent, 'fa_utm_content'),
        utmTerm: syncUtm(rawTerm, 'fa_utm_term'),
      };
    } catch (e) {
      return emptyAttr();
    }
  }

  function captureLandingAttribution() {
    return getAttributionContext();
  }

  /**
   * Detects incoming traffic source from URL query parameters (utm_source, ref, source, referrer, click IDs)
   * or session storage, or document.referrer (google, instagram, tiktok, youtube, twitter, facebook, etc.).
   */
  function getUrlSource() {
    return getAttributionContext().urlSource;
  }

  // ── Visitor & Session Identification ─────────────────────
  function getOrCreateStorageId(storage, key, prefix) {
    if (FootyConsent.getConsent() !== 'granted') return null;
    let id = null;
    try {
      id = storage?.getItem(key) || null;
    } catch (_) {}
    if (!id) {
      id =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : prefix + Math.random().toString(36).substring(2, 11) + Date.now().toString(36);
      try {
        storage?.setItem(key, id);
      } catch (_) {}
    }
    return id;
  }

  function getVisitorId() {
    return getOrCreateStorageId(
      typeof localStorage !== 'undefined' ? localStorage : null,
      'footy_visitor_id',
      'v_'
    );
  }

  function getSessionId() {
    return getOrCreateStorageId(
      typeof sessionStorage !== 'undefined' ? sessionStorage : null,
      'footy_session_id',
      's_'
    );
  }

  // ── Feedback System ──────────────────────────────────────
  const ROUTE_PREFIX_MAP = [
    ['guides', ['guides', 'guias']],
    ['leagues', ['leagues', 'ligas']],
    ['answers', ['answers', 'respuestas']],
    ['trivia', ['trivia']],
  ];
  const STANDALONE_ROUTES = {
    contact: 'contact',
    'report-bug': 'report_bug',
    about: 'about',
    privacy: 'privacy',
    terms: 'terms',
    marketing: 'marketing',
    404: '404',
  };

  function classifyNonGameRoute(pathname) {
    if (!pathname || typeof pathname !== 'string') return 'lobby';
    let normalized = pathname.trim().toLowerCase();
    if (!normalized) return 'lobby';
    if (!normalized.startsWith('/')) normalized = '/' + normalized;
    normalized = normalized.replace(/\/{2,}/g, '/');
    if (/^\/(?:index\.html|es(?:\/(?:index\.html)?)?)?$/.test(normalized)) return 'lobby';

    const stripped = normalized.startsWith('/es/') ? normalized.slice(3) : normalized;
    for (const [route, segs] of ROUTE_PREFIX_MAP) {
      if (segs.some((s) => stripped === `/${s}` || stripped.startsWith(`/${s}/`))) return route;
    }

    const key = stripped.replace(/\/+$/, '').replace(/^\/|\.html$/g, '');
    return STANDALONE_ROUTES[key] || 'lobby';
  }

  const getPathname = () =>
    typeof window !== 'undefined' && typeof window.location?.pathname === 'string'
      ? window.location.pathname
      : '';

  function resolveGuideSlug(pathname) {
    const m = String(pathname || '')
      .trim()
      .toLowerCase()
      .match(/^\/(?:es\/guias|guides)\/([a-z0-9-]+)(?:\/|$)/);
    return m && m[1] !== 'index' ? m[1] : '';
  }

  const LEAGUE_SLUGS = new Set([
    'premier-league',
    'la-liga',
    'champions-league',
    'serie-a',
    'bundesliga',
    'ligue-1',
    'world-cup',
  ]);

  function normalizeLeagueId(raw) {
    const s = String(raw || '')
      .trim()
      .toLowerCase();
    const mapped = s === 'mundial' ? 'world-cup' : s;
    return LEAGUE_SLUGS.has(mapped) ? mapped : '';
  }

  function getActiveGameMetadata() {
    const path = getPathname();
    const gameIdMatch = path.match(/\/games\/([a-zA-Z0-9_-]+?)(?:_(?:d|p)\d+)?\.html/);
    const gameId = gameIdMatch ? gameIdMatch[1] : classifyNonGameRoute(path);
    const locale = path === '/es' || path.startsWith('/es/') ? 'es' : 'en';

    let leagueId = '';
    if (gameIdMatch) {
      if (!/_(?:p|d)\d+\.html$/i.test(path)) {
        const search =
          typeof window !== 'undefined' && typeof window.location?.search === 'string'
            ? window.location.search
            : '';
        if (search.includes('league=')) {
          try {
            leagueId = normalizeLeagueId(new URLSearchParams(search).get('league'));
          } catch (_) {}
          if (
            leagueId &&
            typeof window !== 'undefined' &&
            typeof window.FootyLeagueMode?.parseLeagueParams === 'function' &&
            !window.FootyLeagueMode.parseLeagueParams(search, path, gameId)
          ) {
            leagueId = '';
          }
        }
      }
    } else {
      const hubMatch = path.match(/^\/(?:es\/ligas|leagues)\/([a-z0-9-]+)(?:\/|$)/i);
      if (hubMatch) leagueId = normalizeLeagueId(hubMatch[1]);
    }

    let puzzleNum = 0;
    let puzzleId = 0;
    const permMatch = path.match(/_p(\d+)\.html$/);
    if (permMatch) {
      puzzleNum = parseInt(permMatch[1], 10);
    }
    const badgeEl = $id('puzzle-badge');
    if (badgeEl) {
      const badgeText = badgeEl.textContent || '';
      const numMatch = badgeText.match(/#(\d+)/);
      if (numMatch) {
        puzzleNum = parseInt(numMatch[1], 10);
      }
    }
    if (typeof window !== 'undefined') {
      if (typeof window.PUZZLE_NUMBER !== 'undefined') {
        puzzleNum = window.PUZZLE_NUMBER;
      } else if (typeof PUZZLE_NUMBER !== 'undefined') {
        puzzleNum = PUZZLE_NUMBER;
      }
      if (typeof window.PUZZLE_ID !== 'undefined') {
        puzzleId = window.PUZZLE_ID;
      } else if (typeof PUZZLE_ID !== 'undefined') {
        puzzleId = PUZZLE_ID;
      }
    }
    if (!puzzleId) {
      puzzleId = puzzleNum;
    }
    const isBackInTime = resolveIsBackInTime(path, gameId, puzzleNum);
    return { gameId, isBackInTime, locale, puzzleNum, puzzleId, league_id: leagueId };
  }

  function getActiveLocale(params = {}) {
    if (params && typeof params.locale === 'string' && params.locale.trim()) {
      return params.locale.trim().toLowerCase();
    }
    try {
      if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.getLang === 'function') {
        const lang = FootyI18n.getLang();
        if (lang) return String(lang).trim().toLowerCase();
      }
    } catch (_) {}
    const p = getPathname();
    if (p === '/es' || p.startsWith('/es/')) return 'es';
    const docLang =
      typeof document !== 'undefined' ? String(document.documentElement?.lang || '').trim() : '';
    if (docLang) return docLang.toLowerCase().slice(0, 2);
    return 'en';
  }

  const GAME_START_TRIGGER_EVENTS = new Set([
    'guess',
    'hint',
    'skip',
    'give_up',
    'extra_life',
    'game_end',
  ]);
  const NAVIGATION_EVENTS = new Set(
    'lobby_game_click,next_game_cta_click,all_done_hub_cta_click,archive_replay_click,game_suggestion_click,language_switch_click,content_cta_click,press_kit_download,outbound_social_click'.split(
      ','
    )
  );
  const PRE_CONSENT_QUEUE_MAX = 20;
  const preConsentQueue = [];

  function clearPreConsentEvents() {
    preConsentQueue.length = 0;
  }

  function flushPreConsentEvents() {
    if (FootyConsent.getConsent() !== 'granted' || !preConsentQueue.length) return;
    const queued = preConsentQueue.splice(0, preConsentQueue.length);
    for (const item of queued) {
      if (item.eventName === 'page_view' && runtimeState.hasTrackedPageView) continue;
      if (item.eventName === 'game_start' && runtimeState.hasTrackedGameStart) continue;
      trackEvent(item.eventName, item.params, item.timestamp);
    }
  }

  function isInteractiveControlDisabled(el) {
    return (
      !el ||
      el.disabled === true ||
      Boolean(el.hasAttribute?.('disabled')) ||
      el.getAttribute?.('aria-disabled') === 'true'
    );
  }

  function detachGameStartListeners() {
    if (typeof document !== 'undefined') {
      document.removeEventListener?.('click', detectGameStart, true);
      document.removeEventListener?.('keydown', detectGameStart, true);
    }
  }

  function trackEvent(eventName, params = {}, queuedTimestamp = '') {
    const consent = FootyConsent.getConsent();
    if (consent !== 'granted') {
      if (
        consent === null &&
        eventName !== 'page_view' &&
        !GAME_START_TRIGGER_EVENTS.has(eventName) &&
        preConsentQueue.length < PRE_CONSENT_QUEUE_MAX
      ) {
        const queuedParams = params && typeof params === 'object' ? { ...params } : {};
        preConsentQueue.push({
          eventName,
          params: queuedParams,
          timestamp: new Date().toISOString(),
        });
      }
      return;
    }

    if (!FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) {
      return;
    }

    params = params && typeof params === 'object' ? params : {};

    if (typeof window !== 'undefined' && window.location) {
      const host = window.location.hostname;
      const path = window.location.pathname;

      // Only track production events from the official domain
      if (host !== 'playmaker.best' && host !== 'www.playmaker.best') {
        return;
      }

      // Never track template files or invalid paths
      if (path.includes('/templates/') || path.endsWith('_template.html')) {
        return;
      }
    }

    if (eventName === 'page_view') {
      runtimeState.hasTrackedPageView = true;
    }

    if (eventName === 'game_start') {
      if (runtimeState.hasTrackedGameStart) {
        return;
      }
      runtimeState.hasTrackedGameStart = true;
      detachGameStartListeners();
    } else if (GAME_START_TRIGGER_EVENTS.has(eventName) && !runtimeState.hasTrackedGameStart) {
      const startParams = {};
      for (const k of [
        'gameId',
        'puzzleNum',
        'puzzleId',
        'contentPuzzleId',
        'locale',
        'isBackInTime',
        'league_id',
      ]) {
        if (params[k] !== undefined) startParams[k] = params[k];
      }
      trackEvent('game_start', startParams);
    }

    const meta = getActiveGameMetadata();
    const { urlSource, utmMedium, utmCampaign, utmContent, utmTerm } = getAttributionContext();
    const shareChannel = params.shareChannel || params.share_channel || '';
    const shareSurface = params.shareSurface || params.share_surface || '';
    const shareUrl = params.shareUrl || params.share_url || '';
    const locale = getActiveLocale(params);

    const isDuplicate = params.isDuplicate ?? params.is_duplicate;
    const hintType = params.hintType ?? params.hint_type;
    const hintText = params.hintText ?? params.hint_text;

    let extraDetails = params.extraDetails || '';
    const addDetail = (k, v) => {
      if (v && !extraDetails.includes(`${k}:`)) {
        extraDetails = extraDetails ? `${extraDetails} | ${k}: ${v}` : `${k}: ${v}`;
      }
    };
    if (meta.gameId === 'guides') addDetail('guide', resolveGuideSlug(getPathname()));
    addDetail('source', urlSource);
    addDetail('method', params.method);
    addDetail('hintType', hintType);
    addDetail('hintText', hintText);
    if (isDuplicate === true) addDetail('duplicate', 'true');

    const puzzleNum = params.puzzleNum ?? params.puzzle_num ?? meta.puzzleNum;
    const puzzleId = params.puzzleId ?? params.contentPuzzleId ?? meta.puzzleId ?? puzzleNum;

    let cleanEventUrl = window.location.href;
    try {
      const u = new URL(cleanEventUrl);
      u.searchParams.delete('c');
      if (u.hash && new URLSearchParams(u.hash.slice(1)).has('c')) u.hash = '';
      cleanEventUrl = u.toString();
    } catch (_) {}

    const payload = {
      type: 'event',
      eventName,
      visitorId: getVisitorId(),
      sessionId: getSessionId(),
      gameId: params.gameId || params.game_id || meta.gameId,
      puzzleNum,
      puzzleId,
      score: params.score,
      maxScore: params.maxScore,
      lives: params.lives ?? params.livesLeft,
      won: params.won,
      outcome: params.outcome,
      locale,
      isCorrect: params.isCorrect ?? params.correct,
      isDuplicate,
      hintType,
      hintText,
      guess: params.guess,
      step: params.step ?? params.slot,
      target: params.target,
      isBackInTime: params.isBackInTime ?? meta.isBackInTime,
      extraDetails,
      url: cleanEventUrl,
      urlSource,
      source: urlSource,
      trafficSource: urlSource,
      utmMedium,
      utmCampaign,
      utmContent,
      utmTerm,
      referrer: typeof document !== 'undefined' ? document.referrer || '' : '',
      method: params.method || '',
      shareUrl,
      timestamp: queuedTimestamp || new Date().toISOString(),
    };

    const EXTRA_EVENT_KEYS =
      'consent_status,from_game,to_game,daily_completed,target_status,sort_rank,card_status,days_ago,streak,is_returning_player,source_locale,target_locale,is_auto_open,duration_ms,share_surface,challenge_result,league_id,setting,value'.split(
        ','
      );
    if (shareChannel) payload.shareChannel = shareChannel;
    if (shareSurface) payload.share_surface = shareSurface;
    for (const k of EXTRA_EVENT_KEYS) {
      if (params[k] !== undefined) payload[k] = params[k];
    }
    if (payload.league_id === undefined) {
      const fallbackLeague = params.leagueId !== undefined ? params.leagueId : meta.league_id;
      if (fallbackLeague) payload.league_id = fallbackLeague;
    }

    const useBeacon = Boolean(
      NAVIGATION_EVENTS.has(eventName) || params.useBeacon || params.keepalive
    );

    // Bridge to Google Analytics 4 (gtag)
    // Skip manual page_view forwarding because gtag("config", "G-8BC1041NX3")
    // already emits an automatic GA4 page_view on every public page load.
    if (
      eventName !== 'page_view' &&
      typeof window !== 'undefined' &&
      typeof window.gtag === 'function'
    ) {
      try {
        const gtagParams = {
          game_id: payload.gameId,
          puzzle_id: payload.puzzleId,
          puzzle_num: payload.puzzleNum,
          won: payload.won,
          outcome: payload.outcome,
          locale: payload.locale,
          score: payload.score,
          max_score: payload.maxScore,
          lives: payload.lives,
          is_correct: payload.isCorrect,
          is_back_in_time: payload.isBackInTime,
          traffic_source: payload.trafficSource,
          method: payload.method,
          extra_details: payload.extraDetails,
        };
        for (const [pk, gk, truthy] of [
          ['step', 'step'],
          ['target', 'target'],
          ['isDuplicate', 'is_duplicate'],
          ['hintType', 'hint_type'],
          ['hintText', 'hint_text'],
          ['utmMedium', 'utm_medium', 1],
          ['utmCampaign', 'utm_campaign', 1],
          ['utmContent', 'utm_content', 1],
          ['utmTerm', 'utm_term', 1],
          ['shareChannel', 'share_channel', 1],
          ['shareUrl', 'share_url', 1],
        ]) {
          if (truthy ? payload[pk] : payload[pk] !== undefined) gtagParams[gk] = payload[pk];
        }
        for (const k of EXTRA_EVENT_KEYS) {
          if (payload[k] !== undefined) gtagParams[k] = payload[k];
        }
        if (useBeacon) gtagParams.transport_type = 'beacon';
        window.gtag('event', eventName, gtagParams);
      } catch (gtagErr) {
        // Ignore analytics dispatch errors
      }
    }

    const serializedPayload = JSON.stringify(payload);
    if (
      useBeacon &&
      typeof navigator !== 'undefined' &&
      typeof navigator.sendBeacon === 'function'
    ) {
      try {
        if (navigator.sendBeacon(FEEDBACK_WEBHOOK_URL, serializedPayload)) {
          return;
        }
      } catch (beaconErr) {
        // Fall back to keepalive fetch
      }
    }

    fetch(FEEDBACK_WEBHOOK_URL, {
      method: 'POST',
      mode: 'no-cors',
      keepalive: true,
      headers: {
        'Content-Type': 'text/plain;charset=UTF-8',
      },
      body: serializedPayload,
    }).catch((err) => {
      console.error('Track:', err);
    });
  }

  // ── Global Puzzle Overrides (Real-time Cloud Sync) ───────
  function sanitizeOverrideText(value, maxLen = 300) {
    if (value == null) return '';
    let str = String(value)
      .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
      .replace(/<[^>]*>|[<>]/g, '')
      .replace(/[\r\n\t]+/g, ' ')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (maxLen > 0 && str.length > maxLen) {
      str = str.slice(0, maxLen).trim();
    }
    return str;
  }

  function sanitizeOverrideRecord(ov) {
    if (!ov || typeof ov !== 'object') return null;
    const t = sanitizeOverrideText;
    const toInt = (v) => parseInt(v, 10) || 0;
    const nonEmpty = (v) => v != null && String(v).trim() !== '';
    const rawPuzzleId = nonEmpty(ov.puzzleId)
      ? String(ov.puzzleId)
      : nonEmpty(ov.puzzleNum)
        ? String(ov.puzzleNum)
        : '';
    const sanitized = {
      gameId: t(ov.gameId, 64),
      puzzleNum: Number.isFinite(Number(ov.puzzleNum)) ? parseInt(ov.puzzleNum, 10) : 0,
      puzzleId: t(rawPuzzleId, 120),
      player_name: t(ov.player_name, 150),
      stat: t(ov.stat, 120),
      fee_amount: Number(ov.fee_amount) || 0,
      year: t(ov.year, 32),
      from_club: t(ov.from_club, 120),
      to_club: t(ov.to_club, 120),
      club: t(ov.club, 120),
      goals: toInt(ov.goals),
      appearances: t(ov.appearances, 32),
      nationality: t(ov.nationality, 80),
      reason: t(ov.reason, 400),
      step_number: toInt(ov.step_number),
      player_id: nonEmpty(ov.player_id) ? t(String(ov.player_id), 64) : null,
    };
    if (ov.table_number !== undefined) {
      sanitized.table_number = toInt(ov.table_number);
    }
    let rawTables = ov.table_numbers;
    if (typeof rawTables === 'string' && rawTables.trim()) {
      try {
        const s = rawTables.trim();
        rawTables = s.startsWith('[') ? JSON.parse(s) : s.split(',');
      } catch (_) {
        rawTables = null;
      }
    }
    if (Array.isArray(rawTables)) {
      sanitized.table_numbers = rawTables.map(toInt).filter((n) => n > 0);
    }
    return sanitized;
  }

  function sanitizeOverrideList(list, puzzleKey) {
    if (!Array.isArray(list)) return [];
    const out = list.map(sanitizeOverrideRecord).filter(Boolean);
    return puzzleKey ? out.filter((ov) => !ov.puzzleId || ov.puzzleId === puzzleKey) : out;
  }

  function resolveOverrideSteps(steps, ov, opts) {
    if (!Array.isArray(steps) || !ov || typeof ov !== 'object') return [];
    let num = parseInt(ov.step_number, 10) || 0;
    if (num <= 0) {
      const m = `${ov.reason || ''} ${ov.stat || ''}`.match(/step\s*(\d+)/i);
      if (m) num = parseInt(m[1], 10) || 0;
    }
    if (num > 0) {
      const step = steps.find((s) => Number(s.step_number) === num) || steps[num - 1];
      return step ? [step] : [];
    }
    if (opts && opts.matchNationality && ov.nationality) {
      const nat = String(ov.nationality).trim().toLowerCase();
      if (nat) {
        return steps.filter(
          (s) => s.nationality && String(s.nationality).trim().toLowerCase() === nat
        );
      }
    }
    return [];
  }

  function upsertOverridePlayer(pool, ov, defaults) {
    if (!Array.isArray(pool) || !ov || !ov.player_name) return false;
    const name = ov.player_name;
    const normName = normalizeStr(name);
    if (pool.some((p) => normalizeStr(p && p.Name) === normName)) return false;
    pool.push(
      Object.assign(
        {
          player_id: ov.player_id != null && ov.player_id !== '' ? ov.player_id : null,
          Name: name,
          Nationality: ov.nationality || '',
          Position: 'Player',
        },
        defaults
      )
    );
    return true;
  }

  async function syncPuzzleOverrides(gameId, puzzleIdOrNum, onApply) {
    const puzzleKey =
      puzzleIdOrNum !== undefined && puzzleIdOrNum !== null ? String(puzzleIdOrNum).trim() : '';
    if (!gameId || !puzzleKey || puzzleKey === '0' || !FEEDBACK_WEBHOOK_URL) return;

    const cacheKey = `fa_overrides_${gameId}_${puzzleKey}`;
    const cacheTimeKey = `fa_overrides_time_${gameId}_${puzzleKey}`;
    const now = Date.now();

    // 1. Check local cache (valid for 15 minutes)
    let hasFreshCache = false;
    let cachedOverrides = [];
    try {
      const cached = localStorage.getItem(cacheKey);
      const cachedTime = parseInt(localStorage.getItem(cacheTimeKey) || '0', 10);
      if (cached && cachedTime > 0 && now - cachedTime < 15 * 60 * 1000) {
        const rawParsed = JSON.parse(cached);
        if (Array.isArray(rawParsed)) {
          cachedOverrides = sanitizeOverrideList(rawParsed, puzzleKey);
          hasFreshCache = true;
        }
      }
    } catch (e) {}

    if (hasFreshCache) {
      if (cachedOverrides.length > 0 && typeof onApply === 'function') {
        try {
          onApply(cachedOverrides);
        } catch (applyErr) {
          console.debug('Overrides:', applyErr);
        }
      }
      return;
    }

    // 2. Fetch fresh overrides from Apps Script backend
    try {
      const encodedPuzzle = encodeURIComponent(puzzleKey);
      const url = `${FEEDBACK_WEBHOOK_URL}?action=get_overrides&gameId=${encodeURIComponent(gameId)}&puzzleId=${encodedPuzzle}&puzzleNum=${encodedPuzzle}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        if (data.status === 'success' && Array.isArray(data.overrides)) {
          const sanitizedOverrides = sanitizeOverrideList(data.overrides, puzzleKey);
          try {
            localStorage.setItem(cacheKey, JSON.stringify(sanitizedOverrides));
            localStorage.setItem(cacheTimeKey, now.toString());
          } catch (storageErr) {}
          if (sanitizedOverrides.length > 0 && typeof onApply === 'function') {
            onApply(sanitizedOverrides);
          }
        }
      }
    } catch (err) {
      // Non-blocking background sync
      console.debug('Overrides sync:', err);
    }
  }

  // Auto game start detection
  function detectGameStart(e) {
    if (runtimeState.hasTrackedGameStart) {
      detachGameStartListeners();
      return;
    }
    if (runtimeState.hasRestoredCompletedPuzzle) return;
    if (!e || !e.target || typeof e.target.closest !== 'function') return;

    const isGuessInputKeydown =
      e.type === 'keydown' && !isInteractiveControlDisabled(e.target.closest('#guess-input'));
    const isEnabledRevealClick =
      e.type === 'click' &&
      !isInteractiveControlDisabled(e.target.closest('button[onclick*="reveal"]'));

    if (!isGuessInputKeydown && !isEnabledRevealClick) return;
    if (FootyConsent.getConsent() !== 'granted') return;

    trackEvent('game_start');
    if (runtimeState.hasTrackedGameStart) {
      detachGameStartListeners();
    }
  }

  function bindGameStartListeners() {
    document.addEventListener('click', detectGameStart, true);
    document.addEventListener('keydown', detectGameStart, true);
  }

  // ── Language Switcher & Delegated CTA Tracking ───────────
  let hasBoundDelegatedAnalyticsTracking = false;

  function resolveLanguageSwitchTargetLocale(linkEl) {
    if (!linkEl) return '';
    const getAttr = (name) => linkEl.getAttribute?.(name) ?? null;
    const explicit =
      getAttr('data-target-lang') ||
      linkEl.dataset?.targetLang ||
      getAttr('hreflang') ||
      getAttr('lang');
    if (explicit) {
      const norm = String(explicit).trim().toLowerCase().slice(0, 2);
      if (norm === 'en' || norm === 'es') return norm;
    }
    const onclickMatch = String(getAttr('onclick') || '').match(
      /setLang\(\s*['"](en|es)['"]\s*\)/i
    );
    if (onclickMatch) return onclickMatch[1].toLowerCase();
    if (/(?:^|\/)es(?:\/|$)/i.test(String(getAttr('href') || linkEl.href || ''))) return 'es';
    const text = String(linkEl.textContent || '')
      .trim()
      .toLowerCase();
    if (text === 'es' || text === 'en') return text;
    return getActiveLocale() === 'es' ? 'en' : 'es';
  }

  function handleLanguageSwitcherClick(linkEl, event) {
    if (!linkEl) return;
    if (event && event.__faLangSwitchTracked) return;
    if (event && typeof event === 'object') {
      event.__faLangSwitchTracked = true;
    }
    const sourceLocale = getActiveLocale();
    const targetLocale = resolveLanguageSwitchTargetLocale(linkEl);
    const meta = getActiveGameMetadata();
    trackEvent('language_switch_click', {
      gameId: meta.gameId,
      locale: sourceLocale,
      source_locale: sourceLocale,
      target_locale: targetLocale,
      extraDetails: `from: ${sourceLocale} | to: ${targetLocale}`,
    });
  }

  const HEADER_ARCHIVE_NAV_SELECTOR =
    '#nav-back-btn, #nav-front-btn, #prev-puzzle-btn, #next-puzzle-btn';
  const HEADER_PREV_IDS = new Set(['nav-back-btn', 'prev-puzzle-btn']);
  const HEADER_NEXT_IDS = new Set(['nav-front-btn', 'next-puzzle-btn']);

  function hasCssClass(el, token) {
    if (el.classList?.contains) return el.classList.contains(token);
    return typeof el.className === 'string' && el.className.trim().split(/\s+/).includes(token);
  }

  function getControlTargetHref(el) {
    if (!el) return '';
    const tag = String(el.tagName || '').toUpperCase();
    const getAttr = (name) => el.getAttribute?.(name) ?? null;
    const raw =
      tag === 'A'
        ? (getAttr('href') ?? el.href)
        : (getAttr('data-href') ?? el.dataset?.href ?? getAttr('href'));
    return String(raw ?? '').trim();
  }

  function isHeaderArchiveControlInactive(el) {
    if (!el || isInteractiveControlDisabled(el)) return true;
    if (el.hidden === true || el.hasAttribute?.('hidden')) return true;
    if (hasCssClass(el, 'hidden') || hasCssClass(el, 'pointer-events-none')) return true;
    if (String(el.tagName || '').toUpperCase() === 'A') {
      const href = getControlTargetHref(el);
      if (!href || href === '#' || /^javascript:/i.test(href)) return true;
    }
    return false;
  }

  function resolveHeaderArchiveDaysAgo(control, direction) {
    const targetHref = getControlTargetHref(control);
    const dTargetMatch = targetHref.match(/_d(\d+)\.html(?:[?#].*)?$/i);
    if (dTargetMatch) return parseInt(dTargetMatch[1], 10);
    if (
      direction === 'next' &&
      targetHref &&
      /(?:^|\/)(?:es\/)?(?:games\/)?[a-zA-Z0-9_-]+\.html(?:[?#].*)?$/i.test(targetHref) &&
      !/_(?:d|p)\d+\.html(?:[?#].*)?$/i.test(targetHref)
    ) {
      return 0;
    }

    const dCurrentMatch = getPathname().match(/_d(\d+)\.html$/i);
    let currentOffset = 0;
    if (dCurrentMatch) {
      currentOffset = parseInt(dCurrentMatch[1], 10);
    } else if (
      typeof window !== 'undefined' &&
      window.DAY_OFFSET != null &&
      window.DAY_OFFSET !== ''
    ) {
      const parsedOffset = Number(window.DAY_OFFSET);
      if (Number.isFinite(parsedOffset) && parsedOffset >= 0) currentOffset = parsedOffset;
    }
    return direction === 'prev' ? currentOffset + 1 : Math.max(0, currentOffset - 1);
  }

  function findClosestControl(target, selector) {
    if (!target) return null;
    if (typeof target.closest === 'function') {
      return target.closest(selector);
    }
    let node = target;
    let guard = 0;
    while (node && guard < 12) {
      const tag = String(node.tagName || '').toUpperCase();
      if (selector === HEADER_ARCHIVE_NAV_SELECTOR) {
        if (
          (tag === 'A' || tag === 'BUTTON') &&
          (HEADER_PREV_IDS.has(node.id) || HEADER_NEXT_IDS.has(node.id))
        ) {
          return node;
        }
      } else if (tag === 'A') {
        if (selector === 'a[href]') {
          const href =
            typeof node.getAttribute === 'function' ? node.getAttribute('href') : node.href;
          return href ? node : null;
        }
        if (selector === '#lang-switcher a') {
          let parent = node.parentNode || node.parentElement;
          let pGuard = 0;
          while (parent && pGuard < 6) {
            if (parent.id === 'lang-switcher') return node;
            parent = parent.parentNode || parent.parentElement;
            pGuard += 1;
          }
          return null;
        }
        return node;
      }
      node = node.parentNode || node.parentElement;
      guard += 1;
    }
    return null;
  }

  const SOCIAL_HOST_RE =
    /(?:^|\.)(?:(instagram\.com|instagr\.am)|(tiktok\.com)|(youtube\.com|youtu\.be))$/;
  const GAME_HREF_RE = /(?:^|\/)(?:es\/)?games\/([a-zA-Z0-9_-]+)\.html(?:[?#].*)?$/i;
  const ARCHIVE_HREF_RE = /(?:^|\/)(?:es\/)?games\/([a-zA-Z0-9_-]+)_(d|p)(\d+)\.html(?:[?#].*)?$/i;
  const CONTENT_CTA_ROUTES = new Set(['guides', 'trivia', 'marketing']);

  function resolveSocialPlatform(href) {
    if (!/^https?:\/\//i.test(href)) return '';
    try {
      const m = new URL(href).hostname.toLowerCase().match(SOCIAL_HOST_RE);
      return m ? (m[1] ? 'instagram' : m[2] ? 'tiktok' : 'youtube') : '';
    } catch (_) {
      return '';
    }
  }

  function initDelegatedAnalyticsTracking() {
    if (hasBoundDelegatedAnalyticsTracking) return;
    const doc = typeof document !== 'undefined' ? document : null;
    const delegateRoot = doc?.body?.addEventListener
      ? doc.body
      : doc?.addEventListener
        ? doc
        : null;
    if (!delegateRoot) return;
    hasBoundDelegatedAnalyticsTracking = true;

    delegateRoot.addEventListener(
      'click',
      (event) => {
        const target = event?.target;
        if (!target) return;

        const langLink = findClosestControl(target, '#lang-switcher a');
        if (langLink) {
          handleLanguageSwitcherClick(langLink, event);
          return;
        }

        const meta = getActiveGameMetadata();
        const gId = meta.gameId;
        const anchor = findClosestControl(target, 'a[href]');
        if (anchor) {
          const href = String(anchor.getAttribute?.('href') || anchor.href || '').trim();
          const social = resolveSocialPlatform(href);
          if (social) {
            trackEvent('outbound_social_click', {
              from_game: gId,
              target: social,
              method: 'outbound_social',
              extraDetails: `surface: ${gId} | platform: ${social}`,
            });
            return;
          }

          if (gId === 'answers') {
            const m = href.match(ARCHIVE_HREF_RE);
            if (!m) return;
            const n = parseInt(m[3], 10);
            trackEvent('archive_replay_click', {
              game_id: m[1],
              extraDetails: 'surface: answers_hub',
              ...(m[2].toLowerCase() === 'd' ? { days_ago: n } : { puzzleNum: n }),
            });
            return;
          }

          if (gId === 'leagues') {
            const m = href.match(
              /(?:^|\/)(?:es\/)?games\/([\w-]+)\.html\?[^#]*\bleague=([a-z0-9-]+)/i
            );
            if (!m) return;
            const lg = normalizeLeagueId(m[2]) || meta.league_id;
            trackEvent('league_hub_game_click', {
              from_game: 'leagues',
              to_game: m[1],
              league_id: lg,
              useBeacon: true,
              extraDetails: `surface: league_hub | league: ${lg}`,
            });
            return;
          }

          if (
            gId === 'marketing' &&
            (anchor.hasAttribute?.('download') || anchor.getAttribute?.('download') != null)
          ) {
            const asset = href.split(/[?#]/)[0].split('/').pop() || '';
            if (asset) {
              trackEvent('press_kit_download', {
                from_game: 'marketing',
                target: asset,
                method: 'download',
                extraDetails: `surface: marketing_press_kit | asset: ${asset}`,
              });
              return;
            }
          }

          if (CONTENT_CTA_ROUTES.has(gId)) {
            const m = href.match(GAME_HREF_RE);
            if (m && !/_(?:d|p)\d+$/i.test(m[1])) {
              trackEvent('content_cta_click', {
                from_game: gId,
                to_game: m[1],
                target: m[1],
                extraDetails: `surface: ${gId}_cta`,
              });
              return;
            }
          }
        }

        if (!/\/games\/[\w-]+(?:_(?:d|p)\d+)?\.html/i.test(getPathname())) return;

        const navControl = findClosestControl(target, HEADER_ARCHIVE_NAV_SELECTOR);
        if (!navControl || isHeaderArchiveControlInactive(navControl) || event?.__faArchiveTracked)
          return;
        if (event && typeof event === 'object') event.__faArchiveTracked = true;

        const dir = HEADER_PREV_IDS.has(navControl.id) ? 'prev' : 'next';
        trackEvent('archive_replay_click', {
          game_id: gId,
          days_ago: resolveHeaderArchiveDaysAgo(navControl, dir),
          extraDetails: `surface: header_nav | direction: ${dir}`,
        });
      },
      true
    );
  }

  function initLanguageSwitcher(containerId = 'lang-switcher') {
    initDelegatedAnalyticsTracking();
    if (typeof FootyI18n === 'undefined') return;
    const container = $id(containerId);
    if (container && !container.hasAttribute?.('data-preserve')) {
      const isEs = FootyI18n.getLang() === 'es';
      const mkLink = (code, active, titleKey, titleFb) => {
        const up = code.toUpperCase();
        const label = active ? up : `<span lang="${code}">${up}</span>`;
        const cls = active
          ? 'bg-accent/20 text-accent font-bold shadow-sm'
          : 'text-on-surface-variant hover:text-white';
        return `<a href="${FootyI18n.getCounterpartUrl(code)}" onclick="FootyI18n.setLang('${code}')" data-target-lang="${code}" class="px-2 py-0.5 rounded transition-all ${cls}" title="${FootyI18n.t(titleKey, titleFb)}" hreflang="${code}">${label}</a>`;
      };
      container.innerHTML = `${mkLink('en', !isEs, 'switch_to_en_title', 'Switch to English')}<span class="text-white/20 text-[10px] select-none">|</span>${mkLink('es', isEs, 'switch_to_es_title', 'Switch to Spanish')}`;
      container.querySelectorAll?.('a')?.forEach?.((link) => {
        link?.addEventListener?.('click', (event) => handleLanguageSwitcherClick(link, event));
      });
    }
  }

  // ── Module: src/footy-ui/js/feedback.js ──
  // User feedback modal and webhook submission

  let openFeedbackModalHandler = null;

  async function submitFeedbackPayload(rawPayload) {
    const isEs = isSpanishLocale();
    const host = window.location.hostname;
    const path = window.location.pathname;
    if (host !== 'playmaker.best' && host !== 'www.playmaker.best') {
      toast(
        isEs
          ? 'Los comentarios solo se envían en el sitio oficial.'
          : 'Feedback is only submitted on the live site.',
        'info'
      );
      return { skipped: true, reason: 'non_production_host' };
    }
    if (path.includes('/templates/') || path.endsWith('_template.html')) {
      return { skipped: true, reason: 'template_path' };
    }

    const hasConsent = FootyConsent.getConsent() === 'granted';
    const payload = Object.assign(
      {
        type: 'feedback',
        url: window.location.href,
        timestamp: new Date().toISOString(),
      },
      rawPayload
    );

    if (hasConsent) {
      payload.visitorId = getVisitorId();
      payload.sessionId = getSessionId();
    } else {
      delete payload.visitorId;
      delete payload.sessionId;
    }

    if (!FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) {
      throw new Error('Webhook URL not configured');
    }

    const res = await fetch(FEEDBACK_WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const responseText = await res.text();
    let data;
    try {
      data = JSON.parse(responseText);
    } catch (parseErr) {
      throw new Error('Invalid JSON response', { cause: parseErr });
    }

    if (!data || data.status !== 'success') {
      throw new Error((data && (data.message || data.reason)) || 'Feedback was not saved');
    }

    return { ok: true, data, payload };
  }

  function openFeedback(prefill) {
    if (typeof openFeedbackModalHandler !== 'function') {
      initFeedbackSystem();
    }
    if (typeof openFeedbackModalHandler === 'function') {
      openFeedbackModalHandler(prefill || {});
    }
  }

  function initFeedbackSystem() {
    if ($id('fa-feedback-modal')) {
      return;
    }
    const isEs = isSpanishLocale();
    const t = _tKey;

    // Create feedback trigger (docked in footer on <1024px, fixed bottom-left on >=1024px)
    const trigger = $el('button');
    trigger.type = 'button';
    trigger.className = 'fa-feedback-trigger';
    trigger.id = 'fa-feedback-btn';
    trigger.innerHTML = `
          <span class="material-symbols-outlined" style="font-size: 18px" aria-hidden="true">rate_review</span>
          <span>${t('feedback', isEs ? 'Comentarios' : 'Feedback')}</span>
      `;
    const dock = $el('div');
    dock.className = 'fa-feedback-dock';
    dock.appendChild(trigger);

    const feedbackHost =
      (typeof document.querySelector === 'function'
        ? document.querySelector('footer') || document.querySelector('main')
        : null) || document.body;
    if (feedbackHost && typeof feedbackHost.appendChild === 'function') {
      feedbackHost.appendChild(dock);
    }

    const localePrefix = isEs ? '/es' : '';
    const reportBugPath = `${localePrefix}/report-bug`;
    const contactPath = `${localePrefix}/contact`;
    const reportBugLinkText = t(
      'feedback_report_bug_link',
      isEs ? 'Reportar un error' : 'Report a Bug'
    );
    const contactLinkText = t('feedback_contact_link', isEs ? 'Contacto' : 'Contact Us');
    const submitLabel = t('feedback_submit_btn', isEs ? 'ENVIAR REPORTE' : 'SUBMIT REPORT');
    const submittingLabel = t('feedback_submitting_btn', isEs ? 'ENVIANDO...' : 'SUBMITTING...');

    // Create modal
    const modal = $el('div');
    modal.className = 'fa-feedback-modal-backdrop hidden';
    modal.id = 'fa-feedback-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'fa-feedback-title');
    const lblCls =
      'block text-[10px] font-mono uppercase tracking-widest text-on-surface-variant mb-1.5';
    const cats = [
      ['Wrong / Missing Answer', 'feedback_cat_wrong_answer'],
      ['Player / Transfer Data Error', 'feedback_cat_data_error'],
      ['Bug Report', 'feedback_cat_bug_report'],
      ['Suggestion', 'feedback_cat_suggestion'],
      ['General Contact', 'feedback_cat_general_contact'],
    ];
    modal.innerHTML =
      `<div class="fa-feedback-modal-card">` +
      `<button id="fa-feedback-close" aria-label="${t('feedback_close_aria', 'Close')}" class="absolute top-4 right-4 text-on-surface-variant hover:text-white transition-colors" type="button"><span class="material-symbols-outlined text-2xl" aria-hidden="true">close</span></button>` +
      `<h2 id="fa-feedback-title" class="font-headline text-2xl text-accent uppercase italic tracking-wide mb-2">${t('feedback_modal_title_puzzle', '')}</h2>` +
      `<div id="fa-feedback-context-pill" class="fa-feedback-context-pill hidden" aria-live="polite"></div>` +
      `<p id="fa-feedback-subtitle" class="text-on-surface-variant text-xs mb-4">${t('feedback_modal_subtitle', '')}</p>` +
      `<form id="fa-feedback-form" class="space-y-4 text-left">` +
      `<div><label for="fa-feedback-category" class="${lblCls}">${t('feedback_category_label', 'Category')}</label>` +
      `<select id="fa-feedback-category" class="fa-feedback-input" style="color-scheme: dark;" required>${cats.map(([v, k]) => `<option value="${v}">${t(k, v)}</option>`).join('')}</select></div>` +
      `<div><label for="fa-feedback-message" class="${lblCls}">${t('feedback_message_label', 'Message')}</label>` +
      `<textarea id="fa-feedback-message" rows="3" class="fa-feedback-input" placeholder="${t('feedback_message_placeholder', '')}" required></textarea></div>` +
      `<div><label for="fa-feedback-email" class="${lblCls}">${t('feedback_email_label', 'Email')}</label>` +
      `<input type="email" id="fa-feedback-email" class="fa-feedback-input" placeholder="${t('feedback_email_placeholder', '')}"></div>` +
      `<div id="fa-feedback-error" class="fa-feedback-error hidden" role="alert"><span id="fa-feedback-error-msg"></span><button type="button" id="fa-feedback-retry" class="fa-feedback-retry-btn">${isEs ? 'REINTENTAR' : 'RETRY'}</button></div>` +
      `<div class="pt-1"><button type="submit" id="fa-feedback-submit" class="w-full py-3 bg-accent text-black font-headline text-lg uppercase italic rounded-xl hover:brightness-110 active:scale-95 transition-all flex items-center justify-center gap-2">${submitLabel}</button></div></form>` +
      `<p class="fa-feedback-secondary-links"><a id="fa-feedback-report-bug-link" href="${reportBugPath}">${reportBugLinkText}</a><span aria-hidden="true"> · </span><a id="fa-feedback-contact-link" href="${contactPath}">${contactLinkText}</a></p></div>`;
    document.body.appendChild(modal);

    const fq = (s) => modal.querySelector(`#fa-feedback-${s}`);
    const [
      titleEl,
      subtitleEl,
      contextPillEl,
      reportBugLinkEl,
      categoryEl,
      messageEl,
      emailEl,
      errorBox,
      errorMsgEl,
      retryBtn,
      closeBtn,
      form,
      submitBtn,
    ] = [
      'title',
      'subtitle',
      'context-pill',
      'report-bug-link',
      'category',
      'message',
      'email',
      'error',
      'error-msg',
      'retry',
      'close',
      'form',
      'submit',
    ].map(fq);

    let activeFeedbackContext = {
      gameId: 'lobby',
      puzzleNum: 0,
      puzzleId: 0,
      isBackInTime: false,
      guess: '',
    };

    const setFeedbackStatus = (msg, isInfo) => {
      if (errorMsgEl) errorMsgEl.textContent = msg;
      if (errorBox) {
        errorBox.classList[isInfo ? 'add' : 'remove']('fa-feedback-error--info');
        errorBox.setAttribute('role', isInfo ? 'status' : 'alert');
        errorBox.classList[msg ? 'remove' : 'add']('hidden');
      }
      if (retryBtn) retryBtn.classList[isInfo ? 'add' : 'remove']('hidden');
    };

    const clearFeedbackError = () => setFeedbackStatus('', false);
    const showFeedbackError = (msg) => setFeedbackStatus(msg, false);
    const showFeedbackNotice = (msg) => setFeedbackStatus(msg, true);

    const syncContextUI = (prefillOpts) => {
      const meta = getActiveGameMetadata();
      const prefill = prefillOpts && typeof prefillOpts === 'object' ? prefillOpts : {};
      const gameId = prefill.gameId || meta.gameId || 'lobby';
      const puzzleNum = prefill.puzzleNum ?? meta.puzzleNum;
      const puzzleId = prefill.puzzleId ?? meta.puzzleId;
      const isBackInTime = Boolean(prefill.isBackInTime ?? meta.isBackInTime);
      const guess = typeof prefill.guess === 'string' ? prefill.guess.trim() : '';

      activeFeedbackContext = { gameId, puzzleNum, puzzleId, isBackInTime, guess };

      const isGamePage = Boolean(gameId && gameId !== 'lobby');
      if (titleEl) {
        titleEl.textContent = isGamePage
          ? t(
              'feedback_modal_title_puzzle',
              isEs ? 'REPORTAR PROBLEMA DEL PUZZLE' : 'REPORT PUZZLE ISSUE'
            )
          : t('feedback_modal_title_general', isEs ? 'ENVIAR COMENTARIOS' : 'SEND FEEDBACK');
      }

      if (contextPillEl) {
        contextPillEl.textContent = isGamePage
          ? [
              getGameDisplayName(gameId),
              puzzleNum && `Puzzle #${puzzleNum}`,
              isBackInTime && t('feedback_archive_badge', isEs ? 'Archivo' : 'Archive'),
              guess && `${t('feedback_guess_label', isEs ? 'Respuesta' : 'Guess')}: ${guess}`,
            ]
              .filter(Boolean)
              .join(' · ')
          : '';
        contextPillEl.classList[isGamePage ? 'remove' : 'add']('hidden');
        if (subtitleEl) subtitleEl.classList[isGamePage ? 'add' : 'remove']('hidden');
      }

      if (reportBugLinkEl) {
        const params = new URLSearchParams();
        if (isGamePage) params.set('game', gameId);
        if (puzzleNum) params.set('puzzle', String(puzzleNum));
        if (guess) params.set('guess', guess);
        if (isBackInTime) params.set('backInTime', '1');
        const qs = params.toString();
        reportBugLinkEl.setAttribute('href', qs ? `${reportBugPath}?${qs}` : reportBugPath);
      }

      if (categoryEl) {
        const desiredCategory =
          prefill.category || (isGamePage ? 'Wrong / Missing Answer' : 'Bug Report');
        const hasOption = Array.from(categoryEl.options).some(
          (opt) => opt.value === desiredCategory
        );
        if (hasOption) {
          categoryEl.value = desiredCategory;
        }
      }

      if (messageEl && typeof prefill.message === 'string' && prefill.message.trim()) {
        messageEl.value = prefill.message;
      }
    };

    // Close modal
    const closeModal = () => {
      modal.classList.add('hidden');
      FootyDialog.close(modal);
    };
    if (closeBtn) closeBtn.addEventListener('click', closeModal);

    // Open modal helper
    const openFeedbackModal = (prefillOrTrigger) => {
      const prefill =
        prefillOrTrigger && typeof prefillOrTrigger.nodeType === 'number'
          ? { triggerEl: prefillOrTrigger }
          : prefillOrTrigger || {};
      clearFeedbackError();
      syncContextUI(prefill);
      modal.classList.remove('hidden');
      FootyDialog.open(modal, {
        labelledBy: 'fa-feedback-title',
        triggerEl: prefill.triggerEl || trigger,
        onRequestClose: closeModal,
      });
      trackEvent('feedback_open', {
        extraDetails: activeFeedbackContext.gameId !== 'lobby' ? activeFeedbackContext.gameId : '',
      });
    };

    openFeedbackModalHandler = openFeedbackModal;

    trigger.addEventListener('click', () => openFeedbackModal({ triggerEl: trigger }));

    document.querySelectorAll('[data-action="open-feedback"]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        if (e && e.preventDefault) e.preventDefault();
        const btnPrefill = { triggerEl: btn };
        const attrCat = btn.getAttribute('data-feedback-category');
        if (attrCat) btnPrefill.category = attrCat;
        openFeedbackModal(btnPrefill);
      });
    });

    // Close on background click
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        closeModal();
      }
    });

    // Submit form
    const submitFeedback = async () => {
      const category = categoryEl ? categoryEl.value : 'Bug Report';
      const message = messageEl ? messageEl.value : '';
      const email = emailEl ? emailEl.value : '';

      const meta = getActiveGameMetadata();
      const {
        gameId = meta.gameId || 'lobby',
        puzzleNum = meta.puzzleNum,
        puzzleId = meta.puzzleId,
        isBackInTime = meta.isBackInTime,
        guess = '',
      } = activeFeedbackContext;

      clearFeedbackError();
      submitBtn.disabled = true;
      if (retryBtn) retryBtn.disabled = true;
      submitBtn.textContent = submittingLabel;

      try {
        const result = await submitFeedbackPayload({
          category,
          message,
          email,
          gameId,
          puzzleNum,
          puzzleId,
          isBackInTime,
          guess,
        });
        if (result && result.skipped) {
          const previewNotice = t(
            'feedback_preview_notice',
            isEs
              ? 'Modo vista previa: los reportes solo se envían desde playmaker.best.'
              : 'Preview mode: reports are only sent to the live sheet from playmaker.best.'
          );
          showFeedbackNotice(previewNotice);
          return;
        }

        clearFeedbackError();
        toast(
          isEs ? '¡Reporte enviado! Muchas gracias.' : 'Report submitted! Thank you.',
          'success'
        );
        trackEvent('feedback_submit', { extraDetails: category });
        if (messageEl) messageEl.value = '';
        if (emailEl) emailEl.value = '';
        closeModal();
      } catch (err) {
        console.error('Feedback:', err);
        const fallbackError = isEs
          ? 'No se pudieron enviar tus comentarios. Conservamos tu mensaje — intenta de nuevo.'
          : 'Could not send feedback. Your message was preserved — please try again.';
        showFeedbackError(fallbackError);
        toast(
          isEs
            ? 'Error al enviar comentarios. Por favor intenta de nuevo.'
            : 'Error submitting feedback. Please try again.',
          'error'
        );
      } finally {
        submitBtn.disabled = false;
        if (retryBtn) retryBtn.disabled = false;
        submitBtn.textContent = submitLabel;
      }
    };

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      submitFeedback();
    });

    if (retryBtn) retryBtn.addEventListener('click', submitFeedback);
  }

  function bindSupportFormOnce(id) {
    const form = $id(id);
    if (
      !form ||
      typeof form.addEventListener !== 'function' ||
      form.dataset?.supportFormBound === '1' ||
      form._faSupportFormBound
    ) {
      return null;
    }
    if (form.dataset) form.dataset.supportFormBound = '1';
    form._faSupportFormBound = true;
    return form;
  }

  function getLocationSearchParams() {
    if (typeof URLSearchParams === 'function') {
      return new URLSearchParams(window.location?.search || '');
    }
    return { get: () => null };
  }

  function selectIfValid(selectEl, value) {
    if (value && selectEl?.options && Array.from(selectEl.options).some((o) => o.value === value)) {
      selectEl.value = value;
    }
  }

  function resolveSubmitFeedbackFn() {
    if (
      typeof window !== 'undefined' &&
      typeof window.FootyUI?.submitFeedbackPayload === 'function'
    ) {
      return window.FootyUI.submitFeedbackPayload;
    }
    return typeof submitFeedbackPayload === 'function' ? submitFeedbackPayload : null;
  }

  function initContactForm() {
    const form = bindSupportFormOnce('contact-form');
    if (!form) return;

    const isEs = isSpanishLocale();
    const categoryEl = $id('contact-category');
    const emailEl = $id('contact-email');
    const messageEl = $id('contact-message');
    const statusEl = $id('contact-status');
    const submitBtn = $id('contact-submit');

    const params = getLocationSearchParams();
    const qGame = params.get('game') || '';
    const qPuzzle = params.get('puzzle') || '';
    selectIfValid(categoryEl, params.get('category') || '');

    const showStatus = (msg, isError) => {
      if (!statusEl) return;
      statusEl.textContent = msg;
      if (statusEl.classList) {
        statusEl.classList.remove(
          'hidden',
          'text-accent',
          'border-accent/40',
          'bg-accent/10',
          'text-red-400',
          'border-red-400/40',
          'bg-red-500/10'
        );
        if (isError) {
          statusEl.classList.add('text-red-400', 'border-red-400/40', 'bg-red-500/10');
        } else {
          statusEl.classList.add('text-accent', 'border-accent/40', 'bg-accent/10');
        }
      }
    };

    const emptyMsg = isEs
      ? 'Por favor escribe tu mensaje antes de enviar.'
      : 'Please enter your message before submitting.';
    const successMsg = isEs
      ? '¡Mensaje recibido! Gracias por contactar con Playmaker.'
      : 'Message received! Thank you for contacting Playmaker.';
    const errorMsg = isEs
      ? 'No pudimos enviar tu mensaje ahora. Inténtalo de nuevo en unos instantes.'
      : 'Could not send your message right now. Please try again shortly.';

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const message = String(messageEl?.value || '').trim();
      if (!message) {
        showStatus(emptyMsg, true);
        if (messageEl && typeof messageEl.focus === 'function') messageEl.focus();
        return;
      }
      if (submitBtn) submitBtn.disabled = true;
      const payload = {
        category: categoryEl ? categoryEl.value : 'General Contact',
        message,
        email: String(emailEl?.value || '').trim(),
        gameId: qGame,
        puzzleNum: qPuzzle ? parseInt(qPuzzle, 10) || qPuzzle : '',
      };
      const submitFn = resolveSubmitFeedbackFn();
      const sendPromise = submitFn
        ? submitFn(payload)
        : Promise.resolve({ ok: true, simulated: true });

      sendPromise
        .then(() => {
          showStatus(successMsg, false);
          const trackParams = { extraDetails: payload.category };
          if (payload.gameId) trackParams.gameId = payload.gameId;
          if (payload.puzzleNum !== '') trackParams.puzzleNum = payload.puzzleNum;
          trackEvent('feedback_submit', trackParams);
          if (messageEl) messageEl.value = '';
        })
        .catch(() => {
          showStatus(errorMsg, true);
        })
        .finally(() => {
          if (submitBtn) submitBtn.disabled = false;
        });
    });
  }

  function initReportBugForm() {
    const form = bindSupportFormOnce('report-bug-form');
    if (!form) return;

    const isEs = isSpanishLocale();
    const t = _tKey;
    const params = getLocationSearchParams();
    const gameEl = $id('rb-game');
    const puzzleEl = $id('rb-puzzle');
    const categoryEl = $id('rb-category');
    const guessEl = $id('rb-guess');
    const messageEl = $id('rb-message');
    const emailEl = $id('rb-email');
    const pillEl = $id('rb-context-pill');
    const statusEl = $id('rb-status');
    const submitBtn = $id('rb-submit');

    const qGame = (params.get('game') || params.get('gameId') || '').trim();
    const qPuzzle = (params.get('puzzle') || params.get('puzzleNum') || '').trim();
    const qPuzzleId = (params.get('puzzleId') || '').trim();
    const qGuess = (params.get('guess') || '').trim();
    const qCategory = (params.get('category') || '').trim();
    const isBackInTime = params.get('backInTime') === '1' || params.get('backInTime') === 'true';

    selectIfValid(gameEl, qGame);
    if (qPuzzle && puzzleEl && /^\d+$/.test(qPuzzle)) {
      puzzleEl.value = qPuzzle;
    }
    if (qGuess && guessEl) {
      guessEl.value = qGuess;
    }
    selectIfValid(categoryEl, qCategory);

    const archiveBadge = t('feedback_archive_badge', isEs ? 'Archivo' : 'Archive');
    const guessLabel = t('feedback_guess_label', isEs ? 'Respuesta' : 'Guess');
    const submitLabel = t('feedback_submit_btn', isEs ? 'ENVIAR REPORTE' : 'SUBMIT REPORT');
    const submittingLabel = t('feedback_submitting_btn', isEs ? 'ENVIANDO...' : 'SUBMITTING...');
    const previewNotice = t(
      'feedback_preview_notice',
      isEs
        ? 'Modo vista previa: los reportes solo se envían desde playmaker.best.'
        : 'Preview mode: reports are only sent to the live sheet from playmaker.best.'
    );
    const successMsg = isEs
      ? '¡Reporte enviado! Muchas gracias por ayudarnos a mejorar Playmaker.'
      : 'Report submitted! Thank you for helping keep Playmaker accurate.';
    const errorMsg = isEs
      ? 'No se pudo enviar el reporte. Conservamos tu mensaje — intenta de nuevo.'
      : 'Could not send your report right now. Your message was preserved — please try again.';

    const refreshContextPill = () => {
      if (!pillEl || !gameEl) return;
      const gid = gameEl.value;
      const pnum = String(puzzleEl?.value || '').trim();
      const guess = String(guessEl?.value || '').trim();
      if (gid && gid !== 'lobby') {
        const label =
          gameEl.options && gameEl.options[gameEl.selectedIndex]
            ? gameEl.options[gameEl.selectedIndex].textContent
            : gid;
        const parts = [label];
        if (pnum) parts.push(`Puzzle #${pnum}`);
        if (isBackInTime) parts.push(archiveBadge);
        if (guess) parts.push(`${guessLabel}: ${guess}`);
        pillEl.textContent = parts.join(' · ');
        if (pillEl.classList) pillEl.classList.remove('hidden');
      } else {
        pillEl.textContent = '';
        if (pillEl.classList) pillEl.classList.add('hidden');
      }
    };

    refreshContextPill();
    if (typeof gameEl?.addEventListener === 'function') {
      gameEl.addEventListener('change', refreshContextPill);
    }
    if (typeof puzzleEl?.addEventListener === 'function') {
      puzzleEl.addEventListener('input', refreshContextPill);
    }
    if (typeof guessEl?.addEventListener === 'function') {
      guessEl.addEventListener('input', refreshContextPill);
    }

    const showStatus = (text, ok) => {
      if (!statusEl) return;
      statusEl.textContent = text;
      statusEl.className = ok
        ? 'rounded-xl p-3 text-xs font-mono bg-accent/10 border border-accent/40 text-accent'
        : 'rounded-xl p-3 text-xs font-mono bg-red-500/10 border border-red-500/40 text-red-300';
    };

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = submittingLabel;
      }
      if (statusEl) statusEl.className = 'hidden';

      const rawPuzzle = String(puzzleEl?.value || '').trim();
      const parsedPuzzle = rawPuzzle ? parseInt(rawPuzzle, 10) : 0;
      const parsedPuzzleId =
        qPuzzleId && /^\d+$/.test(qPuzzleId) ? parseInt(qPuzzleId, 10) : parsedPuzzle;

      try {
        const submitFn = resolveSubmitFeedbackFn() || submitFeedbackPayload;
        const res = await submitFn({
          category: categoryEl ? categoryEl.value : 'Bug Report',
          message: messageEl ? messageEl.value : '',
          email: emailEl ? emailEl.value : '',
          gameId: (gameEl && gameEl.value) || 'lobby',
          puzzleNum: parsedPuzzle,
          puzzleId: parsedPuzzleId,
          isBackInTime,
          guess: String(guessEl?.value || '').trim(),
        });
        if (res && res.skipped) {
          showStatus(previewNotice, true);
        } else {
          showStatus(successMsg, true);
          trackEvent('feedback_submit', {
            extraDetails: categoryEl ? categoryEl.value : 'Bug Report',
            gameId: (gameEl && gameEl.value) || 'report_bug',
            puzzleNum: parsedPuzzle,
            puzzleId: parsedPuzzleId,
            isBackInTime,
          });
          if (messageEl) messageEl.value = '';
          if (guessEl) guessEl.value = '';
          refreshContextPill();
        }
      } catch (err) {
        console.error('[ReportBug] Submission failed:', err);
        showStatus(errorMsg, false);
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = submitLabel;
        }
      }
    });
  }

  function initSupportForms() {
    initContactForm();
    initReportBugForm();
  }

  // ── Module: src/footy-ui/js/pwa.js ──
  // PWA Service Worker registration & install prompt UI

  // ────────────────────────────────────────────────────────
  // PWA Service Worker & Install Prompt System
  // ────────────────────────────────────────────────────────
  let deferredInstallPrompt = null;

  function isAppInstalled() {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true ||
      document.referrer.includes('android-app://')
    );
  }

  function isIOSDevice() {
    if (typeof navigator === 'undefined') return false;
    const ua = (navigator.userAgent || '').toLowerCase();
    return /iphone|ipad|ipod/.test(ua) && !ua.includes('crios') && !ua.includes('fxios');
  }

  function isPWADismissedRecently() {
    try {
      const dismissedAt = localStorage.getItem('playmaker_pwa_dismissed');
      if (!dismissedAt) return false;
      const daysSince = (Date.now() - parseInt(dismissedAt, 10)) / (1000 * 60 * 60 * 24);
      return daysSince < 7; // Cooldown for 7 days
    } catch (e) {
      return false;
    }
  }

  function dismissPWAPrompt() {
    try {
      localStorage.setItem('playmaker_pwa_dismissed', Date.now().toString());
    } catch (e) {}
    const el = $id('fa-pwa-banner-wrap');
    if (el) el.remove();
    trackEvent('pwa_prompt_dismissed');
  }

  function showIOSInstallSheet() {
    if ($id('fa-pwa-ios-modal')) return;
    const shareIconHtml =
      '<span class="material-symbols-outlined" style="font-size:16px; vertical-align:middle; color:#39ff14;" aria-hidden="true">ios_share</span>';
    const overlay = $el('div');
    overlay.id = 'fa-pwa-ios-modal';
    overlay.className = 'fa-pwa-ios-modal-overlay';
    overlay.innerHTML =
      `<div class="fa-pwa-ios-sheet"><div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">` +
      `<div style="display:flex; align-items:center; gap:10px;"><span class="material-symbols-outlined" style="color:#39ff14; font-size:24px;" aria-hidden="true">install_mobile</span>` +
      `<h3 id="fa-pwa-ios-title" style="font-family:'Space Grotesk',system-ui,sans-serif; font-size:1.1rem; font-weight:700; margin:0;">${uiT('pwa_ios_title', 'Install Playmaker')}</h3></div>` +
      `<button id="fa-pwa-ios-close" type="button" class="fa-pwa-btn-close" aria-label="${uiT('pwa_close_label', 'Close')}"><span class="material-symbols-outlined" aria-hidden="true">close</span></button></div>` +
      `<p style="font-size:0.85rem; color:rgba(255,255,255,0.7); margin-bottom:16px;">${uiT('pwa_ios_desc', '')}</p>` +
      `<div class="fa-pwa-ios-step"><span class="fa-pwa-ios-step-num">1</span><span>${uiT('pwa_ios_step1_pre', '')} <strong>${uiT('pwa_ios_step1_share', 'Share')}</strong> ${uiT('pwa_ios_step1_post', { icon: shareIconHtml }, shareIconHtml)}</span></div>` +
      `<div class="fa-pwa-ios-step"><span class="fa-pwa-ios-step-num">2</span><span>${uiT('pwa_ios_step2_pre', '')} <strong>${uiT('pwa_ios_step2_add', '')}</strong> <span class="material-symbols-outlined" style="font-size:16px; vertical-align:middle; color:#39ff14;" aria-hidden="true">add_box</span></span></div>` +
      `<button id="fa-pwa-ios-done" type="button" class="fa-pwa-btn-install" style="width:100%; justify-content:center; margin-top:16px; padding:12px;">${uiT('pwa_ios_done', 'Got It!')}</button></div>`;
    document.body.appendChild(overlay);

    const closeBtn = overlay.querySelector('#fa-pwa-ios-close') || $id('fa-pwa-ios-close');
    const doneBtn = overlay.querySelector('#fa-pwa-ios-done') || $id('fa-pwa-ios-done');
    let sheetClosed = false;
    const closeSheet = () => {
      if (sheetClosed) return;
      sheetClosed = true;
      FootyDialog.close(overlay);
      overlay.remove();
      dismissPWAPrompt();
    };
    closeBtn?.addEventListener('click', closeSheet);
    doneBtn?.addEventListener('click', closeSheet);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeSheet();
    });
    FootyDialog.open(overlay, {
      labelledBy: 'fa-pwa-ios-title',
      onRequestClose: closeSheet,
    });
  }

  function renderPWABanner() {
    if (isAppInstalled() || isPWADismissedRecently() || $id('fa-pwa-banner-wrap')) {
      return;
    }
    const wrap = $el('div');
    wrap.id = 'fa-pwa-banner-wrap';
    wrap.className = 'fa-pwa-banner-wrap';
    const iconPath = '/assets/favicon.png';
    wrap.innerHTML =
      `<div class="fa-pwa-banner"><img src="${iconPath}" alt="${uiT('pwa_icon_alt', 'Playmaker Icon')}" class="fa-pwa-icon" onerror="this.src='https://playmaker.best/assets/favicon.png'" />` +
      `<div class="fa-pwa-content"><div class="fa-pwa-title">Playmaker <span class="fa-pwa-badge">${uiT('pwa_badge_app', 'App')}</span></div>` +
      `<div class="fa-pwa-desc">${uiT('pwa_banner_desc', '')}</div></div>` +
      `<div class="fa-pwa-actions"><button id="fa-pwa-btn-install" class="fa-pwa-btn-install" aria-label="${uiT('pwa_install_label', 'Install App')}"><span class="material-symbols-outlined" style="font-size:16px;" aria-hidden="true">download</span> ${uiT('pwa_install_btn', 'Install')}</button>` +
      `<button id="fa-pwa-btn-close" class="fa-pwa-btn-close" aria-label="${uiT('pwa_dismiss_label', 'Dismiss banner')}"><span class="material-symbols-outlined" style="font-size:18px;" aria-hidden="true">close</span></button></div></div>`;
    document.body.appendChild(wrap);
    trackEvent('pwa_banner_shown');

    const installBtn = $id('fa-pwa-btn-install');
    const closeBtn = $id('fa-pwa-btn-close');
    installBtn?.addEventListener('click', async () => {
      trackEvent('pwa_install_click');
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        const { outcome } = await deferredInstallPrompt.userChoice;
        trackEvent('pwa_prompt_outcome', { outcome });
        if (outcome === 'accepted') wrap.remove();
        deferredInstallPrompt = null;
      } else if (isIOSDevice()) {
        showIOSInstallSheet();
      } else {
        toast(uiT('pwa_fallback_guidance', ''));
        dismissPWAPrompt();
      }
    });
    closeBtn?.addEventListener('click', dismissPWAPrompt);
  }

  function initPWAInstall() {
    if (typeof window === 'undefined') return;

    // Register Service Worker
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        const swUrl = '/sw.js';
        navigator.serviceWorker.register(swUrl).catch((err) => {
          console.debug('SW:', err);
        });
      });
    }

    // Catch native install prompt
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      renderPWABanner();
    });

    // For iOS devices or standalone check
    if (isIOSDevice() && !isAppInstalled() && !isPWADismissedRecently()) {
      // Delay slightly so it does not interfere with initial page rendering
      setTimeout(renderPWABanner, 2500);
    }

    window.addEventListener('appinstalled', () => {
      trackEvent('pwa_installed_success');
      const wrap = $id('fa-pwa-banner-wrap');
      if (wrap) wrap.remove();
    });
  }

  // ── Module: src/footy-ui/js/daily-progress.js ──
  // Shared Daily Progress, UTC Midnight Countdown, and Game Suggestions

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
  function buildBackInTimeLinks(gameId, maxDays, storage, currentPuzzleNum) {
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
          label:
            d === 1 ? (isEs ? 'Ayer' : 'Yesterday') : isEs ? `Hace ${d} días` : `${d} days ago`,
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
    const modes = Array.isArray(lm.LEAGUE_MODES?.[active.slug])
      ? lm.LEAGUE_MODES[active.slug]
      : null;
    return { slug: active.slug, hubUrl: active.hubUrl || '', modes };
  }

  // ────────────────────────────────────────────────────────
  // Shared Daily Progress & UTC Midnight Countdown Helper
  // ────────────────────────────────────────────────────────
  const FootyDailyProgress = (() => {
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
      const sourceList =
        Array.isArray(opts.games) && opts.games.length ? opts.games : GAMES_REGISTRY;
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
        } else if (
          statusByGameId &&
          Object.prototype.hasOwnProperty.call(statusByGameId, game.id)
        ) {
          todayStatus = statusByGameId[game.id];
        } else {
          try {
            const storage = new FootyStorage(game.id);
            todayStatus = storage.getTodayStatus();
          } catch (_) {}
        }
        const status = (todayStatus && todayStatus.status) || 'unplayed';
        const isCompleted = COMPLETED_STATUSES.has(status);
        const isNew = isNewGame(game);
        const puzzleNum = getGamePuzzleNum(game);
        const title = getLocalizedGameTitle(game, lang);
        const url = resolveGameUrl(game, {
          lang,
          context,
          league: leagueCtx ? leagueCtx.slug : '',
        });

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

  function initGameSuggestions(opts = {}) {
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
        const storage = new FootyStorage(game.id);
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

  function autoInitSuggestions() {
    const el = $id('fa-game-suggestions');
    if (el) {
      initGameSuggestions({ containerId: 'fa-game-suggestions' });
    }
  }

  // ── Module: src/footy-ui/js/settings.js ──
  // Shared Display Settings modal (#fa-settings-modal), header trigger (#fa-settings-btn),
  // and persisted Light Mode / High Contrast Mode preferences.

  const DISPLAY_PREFS_STORAGE_KEY = 'footy_v2_display_prefs';
  const DEFAULT_DISPLAY_PREFS = Object.freeze({
    theme: 'dark',
    contrast: 'default',
  });

  let _memoryDisplayPrefs = null;

  function _normalizePrefs(raw) {
    const theme = raw && raw.theme === 'light' ? 'light' : 'dark';
    const contrast = raw && raw.contrast === 'high' ? 'high' : 'default';
    return { theme, contrast };
  }

  function _settingsT(key, fallback) {
    return _tKey(key, fallback);
  }

  function _settingsSvg(size, strokeWidth, innerPaths) {
    return (
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" ` +
      `stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" ` +
      `stroke-linejoin="round" aria-hidden="true" focusable="false">${innerPaths}</svg>`
    );
  }

  function getDisplayPrefs() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage) {
        const raw = localStorage.getItem(DISPLAY_PREFS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          const normalized = _normalizePrefs(parsed);
          _memoryDisplayPrefs = normalized;
          return { ...normalized };
        }
      }
    } catch (e) {}

    if (_memoryDisplayPrefs) {
      return { ..._memoryDisplayPrefs };
    }
    return { ...DEFAULT_DISPLAY_PREFS };
  }

  function applyDisplayPrefs(prefs) {
    const normalized = _normalizePrefs(prefs);
    _memoryDisplayPrefs = normalized;

    if (typeof document !== 'undefined' && document.documentElement) {
      const root = document.documentElement;
      if (typeof root.setAttribute === 'function') {
        root.setAttribute('data-theme', normalized.theme);
        root.setAttribute('data-contrast', normalized.contrast);
      }
      if (root.classList) {
        if (normalized.theme === 'light') {
          root.classList.remove('dark');
        } else {
          root.classList.add('dark');
        }
      }
    }

    return normalized;
  }

  function setDisplayPrefs(partial) {
    const current = getDisplayPrefs();
    const next = _normalizePrefs({ ...current, ...(partial || {}) });
    _memoryDisplayPrefs = next;

    try {
      if (typeof localStorage !== 'undefined' && localStorage) {
        localStorage.setItem(DISPLAY_PREFS_STORAGE_KEY, JSON.stringify(next));
      }
    } catch (e) {}

    applyDisplayPrefs(next);
    _syncSettingsSwitchStates(next);

    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      try {
        const evt =
          typeof CustomEvent === 'function'
            ? new CustomEvent('footy:display-prefs-changed', { detail: { ...next } })
            : { type: 'footy:display-prefs-changed', detail: { ...next } };
        window.dispatchEvent(evt);
      } catch (e) {}
    }

    return next;
  }

  function _syncSettingsSwitchStates(prefs) {
    const current = _normalizePrefs(prefs);
    const darkSwitch = $id('fa-toggle-dark-theme');
    if (darkSwitch && typeof darkSwitch.setAttribute === 'function') {
      darkSwitch.setAttribute('aria-checked', current.theme === 'dark' ? 'true' : 'false');
    }
    const hcSwitch = $id('fa-toggle-high-contrast');
    if (hcSwitch && typeof hcSwitch.setAttribute === 'function') {
      hcSwitch.setAttribute('aria-checked', current.contrast === 'high' ? 'true' : 'false');
    }
  }

  function _ensureSettingsModal() {
    let modal = $id('fa-settings-modal');
    if (!modal) {
      modal = $el('div');
      modal.id = 'fa-settings-modal';
      modal.className = 'hidden';
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeSettingsModal();
      });
      document.body.appendChild(modal);
    }
    return modal;
  }

  function closeSettingsModal() {
    const modal = $id('fa-settings-modal');
    if (!modal) return;
    FootyDialog.close(modal);
    modal.classList.add('hidden');
  }

  function openSettingsModal(triggerEl) {
    if (typeof document === 'undefined' || !document.body) return;
    const modal = _ensureSettingsModal();
    const prefs = getDisplayPrefs();
    const isEs = isSpanishLocale();

    const title = _settingsT('settings_title', isEs ? 'Ajustes' : 'Settings');
    const subtitle = _settingsT(
      'settings_subtitle',
      isEs ? 'PREFERENCIAS DE PANTALLA' : 'DISPLAY PREFERENCES'
    );
    const closeAria = _settingsT('settings_close_aria', isEs ? 'Cerrar ajustes' : 'Close settings');
    const darkLabel = _settingsT('settings_dark_theme_label', isEs ? 'Tema Oscuro' : 'Dark Theme');
    const darkDesc = _settingsT(
      'settings_dark_theme_desc',
      isEs
        ? 'Usa una superficie oscura. Desactívalo para el Modo Claro.'
        : 'Use a dark stadium surface. Turn off for Light Mode.'
    );
    const hcLabel = _settingsT(
      'settings_high_contrast_label',
      isEs ? 'Modo Alto Contraste' : 'High Contrast Mode'
    );
    const hcDesc = _settingsT(
      'settings_high_contrast_desc',
      isEs
        ? 'Para mejor visión del color. Usa naranja y azul cielo en estados y resultados.'
        : 'For improved color vision. Uses orange and sky blue for states and shared grids.'
    );

    const isDark = prefs.theme === 'dark';
    const isHighContrast = prefs.contrast === 'high';

    modal.innerHTML =
      `<div class="fa-settings-card">` +
      `<div class="fa-settings-header">` +
      `<div>` +
      `<h2 id="fa-settings-modal-title" class="fa-settings-title font-headline">${escapeStatsHtml(title)}</h2>` +
      `<p class="fa-settings-subtitle">${escapeStatsHtml(subtitle)}</p>` +
      `</div>` +
      `<button type="button" id="fa-settings-close-btn" class="fa-settings-close-btn" aria-label="${escapeStatsHtml(closeAria)}">` +
      _settingsSvg(20, 2.25, '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>') +
      `</button>` +
      `</div>` +
      `<div class="fa-settings-list">` +
      `<div class="fa-settings-row">` +
      `<div class="fa-settings-copy">` +
      `<span id="fa-setting-dark-label" class="fa-settings-row-label">${escapeStatsHtml(darkLabel)}</span>` +
      `<span id="fa-setting-dark-desc" class="fa-settings-row-desc">${escapeStatsHtml(darkDesc)}</span>` +
      `</div>` +
      `<button type="button" id="fa-toggle-dark-theme" class="fa-switch" role="switch" aria-checked="${isDark ? 'true' : 'false'}" aria-labelledby="fa-setting-dark-label" aria-describedby="fa-setting-dark-desc">` +
      `<span class="fa-switch-thumb" aria-hidden="true"></span>` +
      `</button>` +
      `</div>` +
      `<div class="fa-settings-row">` +
      `<div class="fa-settings-copy">` +
      `<span id="fa-setting-hc-label" class="fa-settings-row-label">${escapeStatsHtml(hcLabel)}</span>` +
      `<span id="fa-setting-hc-desc" class="fa-settings-row-desc">${escapeStatsHtml(hcDesc)}</span>` +
      `</div>` +
      `<button type="button" id="fa-toggle-high-contrast" class="fa-switch" role="switch" aria-checked="${isHighContrast ? 'true' : 'false'}" aria-labelledby="fa-setting-hc-label" aria-describedby="fa-setting-hc-desc">` +
      `<span class="fa-switch-thumb" aria-hidden="true"></span>` +
      `</button>` +
      `</div>` +
      `</div>` +
      `</div>`;

    const closeBtn = modal.querySelector('#fa-settings-close-btn');
    if (closeBtn) {
      closeBtn.addEventListener('click', closeSettingsModal);
    }

    const darkSwitch = modal.querySelector('#fa-toggle-dark-theme');
    if (darkSwitch) {
      darkSwitch.addEventListener('click', () => {
        const current = getDisplayPrefs();
        const nextTheme = current.theme === 'dark' ? 'light' : 'dark';
        setDisplayPrefs({ theme: nextTheme });
        const msg =
          nextTheme === 'dark'
            ? _settingsT(
                'settings_dark_theme_on_announce',
                isEs ? 'Tema oscuro activado.' : 'Dark theme enabled.'
              )
            : _settingsT(
                'settings_dark_theme_off_announce',
                isEs ? 'Modo claro activado.' : 'Light mode enabled.'
              );
        FootyAnnouncer.announce(msg, 'polite');
        trackEvent('display_setting_toggle', { setting: 'theme', value: nextTheme });
      });
    }

    const hcSwitch = modal.querySelector('#fa-toggle-high-contrast');
    if (hcSwitch) {
      hcSwitch.addEventListener('click', () => {
        const current = getDisplayPrefs();
        const nextContrast = current.contrast === 'high' ? 'default' : 'high';
        setDisplayPrefs({ contrast: nextContrast });
        const msg =
          nextContrast === 'high'
            ? _settingsT(
                'settings_high_contrast_on_announce',
                isEs ? 'Modo de alto contraste activado.' : 'High contrast mode enabled.'
              )
            : _settingsT(
                'settings_high_contrast_off_announce',
                isEs ? 'Modo de alto contraste desactivado.' : 'High contrast mode disabled.'
              );
        FootyAnnouncer.announce(msg, 'polite');
        trackEvent('display_setting_toggle', { setting: 'contrast', value: nextContrast });
      });
    }

    modal.classList.remove('hidden');
    FootyDialog.open(modal, {
      triggerEl: triggerEl || $id('fa-settings-btn'),
      labelledBy: 'fa-settings-modal-title',
      onRequestClose: closeSettingsModal,
    });
    trackEvent('settings_modal_open');
  }

  function _createSettingsButton() {
    const isEs = isSpanishLocale();
    const btnAria = _settingsT(
      'settings_btn_aria',
      isEs ? 'Ajustes de pantalla' : 'Display settings'
    );
    const btnTitle = _settingsT('settings_title', isEs ? 'Ajustes' : 'Settings');

    const btn = $el('button');
    btn.id = 'fa-settings-btn';
    btn.type = 'button';
    btn.className =
      'fa-header-settings-btn text-on-surface-variant hover:text-accent transition-colors p-1.5 rounded-lg hover:bg-white/5 cursor-pointer';
    btn.setAttribute('aria-label', btnAria);
    btn.setAttribute('title', btnTitle);
    btn.innerHTML = _settingsSvg(
      20,
      2,
      '<circle cx="12" cy="12" r="3"/>' +
        '<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'
    );

    btn.addEventListener('click', () => {
      openSettingsModal(btn);
    });

    return btn;
  }

  function initDisplaySettings() {
    if (typeof document === 'undefined') return;

    // Always synchronize root attributes/classes with persisted preferences
    applyDisplayPrefs(getDisplayPrefs());

    if ($id('fa-settings-btn')) return;

    const header =
      typeof document.querySelector === 'function' ? document.querySelector('header') : null;
    if (!header) return;

    const htpBtn = $id('how-to-play-btn');
    if (htpBtn && htpBtn.parentNode) {
      const btn = _createSettingsButton();
      htpBtn.parentNode.insertBefore(btn, htpBtn.nextSibling || null);
      return;
    }

    const langSwitcher = $id('lang-switcher');
    if (langSwitcher && langSwitcher.parentNode) {
      const btn = _createSettingsButton();
      langSwitcher.parentNode.insertBefore(btn, langSwitcher.nextSibling || null);
    }
  }

  // ── Module: src/footy-ui/js/shell.js ──
  /**
   * footy-shell.js — Playmaker Lightweight Non-Game Shell Runtime
   *
   * Loaded by all non-game pages (lobby, league hubs, guides, trivia/answer hubs,
   * legal/static pages, and 404) instead of the full gameplay `footy-ui.min.js`
   * bundle. Exposes the non-game subset of `window.FootyUI` and `window.FootyConsent`
   * (consent, analytics, display settings, feedback/support forms, PWA install,
   * language switcher, daily progress, and storage).
   *
   * Modular source lives under `src/footy-ui/js/` and is bundled into
   * `games/footy-shell.js` and `games/footy-shell.min.js` via `npm run build:runtime`.
   */

  function remapEmojiGrid(gridStr) {
    if (!gridStr) return '';
    const prefs = getDisplayPrefs();
    let out = String(gridStr);
    if (prefs.contrast === 'high') {
      out = out.replace(/🟩/g, '🟧').replace(/🟨/g, '🟦');
    }
    if (prefs.theme === 'light') {
      out = out.replace(/⬛/g, '⬜');
    }
    return out;
  }

  function initFootyShellRuntime(global) {
    if (enforceCanonicalDomain()) {
      return;
    }

    // ────────────────────────────────────────────────────────
    // Public Shell API
    // ────────────────────────────────────────────────────────
    global.FootyUI = {
      FootyAnnouncer,
      announce: (msg, politeness) => FootyAnnouncer.announce(msg, politeness),
      FootyDialog,
      FootyStorage,
      initAccentColor,
      isSpanishLocale,
      getUrlSource,
      remapEmojiGrid,
      todayStr,
      toast,
      openFeedback,
      getActiveGameMetadata,
      submitFeedbackPayload,
      initContactForm,
      initReportBugForm,
      initSupportForms,
      trackEvent,
      getVisitorId,
      getSessionId,
      initPWAInstall,
      showIOSInstallSheet,
      renderPWABanner,
      initLanguageSwitcher,
      DISPLAY_PREFS_STORAGE_KEY,
      getDisplayPrefs,
      setDisplayPrefs,
      applyDisplayPrefs,
      initDisplaySettings,
      openSettingsModal,
      closeSettingsModal,
      GAMES_REGISTRY,
      FootyDailyProgress,
      isNewGame,
      getGamePuzzleNum,
      prefersReducedMotion,
      scrollToElement,
      FootyConsent,
    };

    global.FootyConsent = FootyConsent;

    // DOM Ready Shell Auto-initializations
    const _bootFootyShell = () => {
      FootyAnnouncer.init();
      initAnalyticsAndConsent();
      initFeedbackSystem();
      initSupportForms();
      initPWAInstall();
      initLanguageSwitcher();
      initDelegatedAnalyticsTracking();
      initDisplaySettings();
      autoInitSuggestions();
      trackEvent('page_view');
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', _bootFootyShell);
    } else {
      _bootFootyShell();
    }
  }

  initFootyShellRuntime(window);
})();
