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

  const ICON_ADD_BOX = 'M4 4h16v16H4zm8 4v8m-4-4h8';
  const ICON_ARROW_BACK = 'M19 12H5m7 7-7-7 7-7';
  const ICON_ARROW_FORWARD = 'M5 12h14m-7-7 7 7-7 7';
  const ICON_CANCEL = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m3 7-6 6m0-6 6 6';
  const ICON_CHAT = 'M21 12a8.5 8.5 0 0 1-12 7.5L3 21l1.5-6A8.5 8.5 0 1 1 21 12';
  const ICON_CHECK_CIRCLE = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m-3 10 2 2 4-4';
  const ICON_CLOSE = 'M18 6 6 18M6 6l12 12';
  const ICON_COOKIE =
    'M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5M9 9h0m7 6h0m-4-3h0m-3 4h0';
  const ICON_DOWNLOAD = 'M4 17v3h16v-3M7 10l5 5 5-5m-5 5V3';
  const ICON_EMOJI_EVENTS =
    'M6 4H3v4a3 3 0 0 0 3 3m12-7h3v4a3 3 0 0 1-3 3M6 3h12v6a6 6 0 0 1-12 0zm6 12v6m-4 0h8';
  const ICON_FLAG = 'M4 22V4l8-1 8 2v11l-8-2-8 1';
  const ICON_HISTORY = 'M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l4 2';
  const ICON_HOME = 'M3 10 12 3l9 7v11H3zm6 11v-8h6v8';
  const ICON_INSTALL_MOBILE = 'M6 2h12v20H6zm6 16h0';
  const ICON_IOS_SHARE = 'M4 12v9h16v-9M16 6l-4-4-4 4m4-4v13';
  const ICON_LEADERBOARD = 'M18 20V10M12 20V4M6 20v-6';
  const ICON_LINK =
    'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 6a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2';
  const ICON_LIVE_TV = 'M3 7h18v14H3zm14-5-5 5-5-5';
  const ICON_RATE_REVIEW = 'M3 4h18v13H7l-4 4zm5 6h8m-8 3h5';
  const ICON_ROTATE_RIGHT = 'M21 12a9 9 0 1 1-3-6.7L21 8m0-5v5h-5';
  const ICON_SHARE =
    'M18 5a2 2 0 1 0 0 .1M6 12a2 2 0 1 0 0 .1M18 19a2 2 0 1 0 0 .1M8 13l8 5m0-12-8 5';
  const ICON_SPORTS_SOCCER =
    'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m0 5 4.5 3.2-1.7 5.3H9.2l-1.7-5.3zm0 0V2m4.5 8.2 4.7-1.5m-6.4 6.8 2.9 4.1m-8.5-4.1-2.9 4.1M7.5 10.2 2.8 8.7';

  function faIconSvg(d, size = 18, className = '', style = '', sw = 2) {
    const c = className ? ` class="${className}"` : '';
    const s = style ? ` style="${style}"` : '';
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${c}${s} aria-hidden="true" focusable="false"><path d="${d}"/></svg>`;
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

  // ── Module: src/footy-ui/js/normalization.js ──
  // Accent-insensitive text normalization and entity matching helpers

  /**
   * Accent-insensitive normalization helper
   * e.g. "Ángel Di María" -> "angel di maria"
   */
  const FAST_DIACRITIC_MAP = {
    á: 'a',
    à: 'a',
    â: 'a',
    ä: 'a',
    ã: 'a',
    å: 'a',
    ā: 'a',
    ă: 'a',
    ą: 'a',
    Á: 'a',
    À: 'a',
    Â: 'a',
    Ä: 'a',
    Ã: 'a',
    Å: 'a',
    Ā: 'a',
    Ă: 'a',
    Ą: 'a',
    é: 'e',
    è: 'e',
    ê: 'e',
    ë: 'e',
    ē: 'e',
    ĕ: 'e',
    ė: 'e',
    ę: 'e',
    ě: 'e',
    É: 'e',
    È: 'e',
    Ê: 'e',
    Ë: 'e',
    Ē: 'e',
    Ĕ: 'e',
    Ė: 'e',
    Ę: 'e',
    Ě: 'e',
    í: 'i',
    ì: 'i',
    î: 'i',
    ï: 'i',
    ĩ: 'i',
    ī: 'i',
    ĭ: 'i',
    į: 'i',
    ı: 'i',
    Í: 'i',
    Ì: 'i',
    Î: 'i',
    Ï: 'i',
    Ĩ: 'i',
    Ī: 'i',
    Ĭ: 'i',
    Į: 'i',
    İ: 'i',
    ó: 'o',
    ò: 'o',
    ô: 'o',
    ö: 'o',
    õ: 'o',
    ø: 'o',
    ō: 'o',
    ŏ: 'o',
    ő: 'o',
    Ó: 'o',
    Ò: 'o',
    Ô: 'o',
    Ö: 'o',
    Õ: 'o',
    Ø: 'o',
    Ō: 'o',
    Ŏ: 'o',
    Ő: 'o',
    ú: 'u',
    ù: 'u',
    û: 'u',
    ü: 'u',
    ũ: 'u',
    ū: 'u',
    ŭ: 'u',
    ů: 'u',
    ű: 'u',
    ų: 'u',
    Ú: 'u',
    Ù: 'u',
    Û: 'u',
    Ü: 'u',
    Ũ: 'u',
    Ū: 'u',
    Ŭ: 'u',
    Ů: 'u',
    Ű: 'u',
    Ų: 'u',
    ñ: 'n',
    ń: 'n',
    ņ: 'n',
    ň: 'n',
    Ñ: 'n',
    Ń: 'n',
    Ņ: 'n',
    Ň: 'n',
    ç: 'c',
    ć: 'c',
    ĉ: 'c',
    ċ: 'c',
    č: 'c',
    Ç: 'c',
    Ć: 'c',
    Ĉ: 'c',
    Ċ: 'c',
    Č: 'c',
    ý: 'y',
    ÿ: 'y',
    ŷ: 'y',
    Ý: 'y',
    Ÿ: 'y',
    Ŷ: 'y',
    ž: 'z',
    ź: 'z',
    ż: 'z',
    Ž: 'z',
    Ź: 'z',
    Ż: 'z',
    š: 's',
    ś: 's',
    ŝ: 's',
    ş: 's',
    ș: 's',
    Š: 's',
    Ś: 's',
    Ŝ: 's',
    Ş: 's',
    Ș: 's',
    ř: 'r',
    ŕ: 'r',
    ŗ: 'r',
    Ř: 'r',
    Ŕ: 'r',
    Ŗ: 'r',
    ł: 'l',
    ĺ: 'l',
    ļ: 'l',
    ľ: 'l',
    Ł: 'l',
    Ĺ: 'l',
    Ļ: 'l',
    Ľ: 'l',
    đ: 'd',
    ð: 'd',
    ď: 'd',
    Đ: 'd',
    Ð: 'd',
    Ď: 'd',
    ğ: 'g',
    ĝ: 'g',
    ġ: 'g',
    ģ: 'g',
    Ğ: 'g',
    Ĝ: 'g',
    Ġ: 'g',
    Ģ: 'g',
    ť: 't',
    ţ: 't',
    ț: 't',
    Ť: 't',
    Ţ: 't',
    Ț: 't',
    æ: 'ae',
    Æ: 'ae',
    œ: 'oe',
    Œ: 'oe',
    ß: 'ss',
    þ: 'th',
    Þ: 'th',
  };

  /**
   * Accent-insensitive & punctuation-normalized helper
   * e.g. "Ángel Di María" -> "angel di maria"
   * e.g. "Al-Nassr" -> "al nassr"
   */
  function normalizeStr(str) {
    if (!str) return '';
    const s = String(str);
    let out = '';
    let prevSpace = true;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c >= 97 && c <= 122) {
        out += s[i];
        prevSpace = false;
      } else if (c >= 65 && c <= 90) {
        out += String.fromCharCode(c + 32);
        prevSpace = false;
      } else if (c >= 48 && c <= 57) {
        out += s[i];
        prevSpace = false;
      } else if (c === 38) {
        if (!prevSpace) {
          out += ' ';
        }
        out += 'and ';
        prevSpace = true;
      } else if (
        c === 32 ||
        c === 9 ||
        c === 10 ||
        c === 13 ||
        c === 45 ||
        c === 46 ||
        c === 95 ||
        c === 39 ||
        c === 47 ||
        c === 40 ||
        c === 41 ||
        c === 0x2019 ||
        c === 0x00b4
      ) {
        if (!prevSpace) {
          out += ' ';
          prevSpace = true;
        }
      } else if (c === 0xfeff || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e)) {
        continue;
      } else if (c > 127) {
        const mapped = FAST_DIACRITIC_MAP[s[i]];
        if (mapped) {
          out += mapped;
          prevSpace = false;
        } else {
          const folded = s[i]
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
          if (folded) {
            out += folded;
            prevSpace = false;
          }
        }
      } else {
        out += s[i];
        prevSpace = false;
      }
    }
    if (prevSpace && out.length > 0) {
      out = out.slice(0, -1);
    }
    if (out.endsWith('all') || out.endsWith(')')) {
      out = out
        .replace(/\s*\(\s*all\s*\)$/i, '')
        .replace(/\s+all$/i, '')
        .trim();
    }
    return out;
  }

  const _expandMap = (str, includeFirst) => {
    const out = {};
    str.split(';').forEach((g) => {
      const [val, ...keys] = g.split('|');
      if (includeFirst) out[val] = val;
      keys.forEach((k) => {
        out[k] = val;
      });
    });
    return out;
  };

  const CANONICAL_COUNTRY_MAP = _expandMap(
    'Ivory Coast|cote d ivoire|ivory coast;Bosnia and Herzegovina|bosnia herzegovina|bosnia and herzegovina;' +
      'South Korea|korea south|south korea|republic of korea;North Korea|korea north|north korea;' +
      'Turkey|turkiye|turkey;United States|usa|u s a|united states of america|united states;' +
      'Czech Republic|czechia|czech republic;Ireland|republic of ireland|ireland;' +
      'DR Congo|dr congo|democratic republic of the congo|congo dr;Cape Verde|cabo verde|cape verde;' +
      'North Macedonia|macedonia|fyr macedonia|north macedonia;New Caledonia|neukaledonien|new caledonia;' +
      'Turks and Caicos Islands|turks and caicosinseln|turks and caicos islands;' +
      'South Sudan|southern sudan|south sudan;Hong Kong|hongkong|hong kong;' +
      'United Arab Emirates|uae|united arab emirates;The Gambia|gambia|the gambia;' +
      'Curacao|curacao;Réunion|reunion;St. Vincent & the Grenadines|st vincent and grenadinen|saint vincent and the grenadines;' +
      'St. Kitts & Nevis|st kitts and nevis|saint kitts and nevis;St. Lucia|st lucia|saint lucia'
  );

  function canonicalizeCountry(country) {
    if (!country || typeof country !== 'string') return '';
    const raw = country.trim();
    if (!raw) return '';
    const norm = normalizeStr(raw.replace(/&/g, ' and ').replace(/,/g, ' '));
    return CANONICAL_COUNTRY_MAP[norm] || raw;
  }

  /**
   * Common club aliases and equivalence mapping
   */
  const CLUB_ALIASES = _expandMap(
    'manchester city|man city;manchester united|man utd|man united;tottenham hotspur|spurs|tottenham;' +
      'newcastle united|newcastle;west ham united|west ham;wolverhampton wanderers|wolves|wolverhampton;' +
      'leicester city|leicester;leeds united|leeds;brighton and hove albion|brighton|brighton hove albion;' +
      'nottingham forest|nott m forest|nottm forest;ipswich town|ipswich;norwich city|norwich;' +
      'swansea city|swansea;cardiff city|cardiff;new york city|new york;aston villa;' +
      'barcelona|barca|fc barcelona;real madrid;atletico madrid|atletico|atletico de madrid;' +
      'athletic bilbao|athletic|athletic club;sevilla|sevilla fc;real betis|betis;real sociedad;' +
      'villarreal|villarreal cf;valencia|valencia cf;celta vigo|celta de vigo;espanyol|rcd espanyol;' +
      'mallorca|rcd mallorca;bayern munich|bayern munchen|fc bayern|fc bayern munchen|fc bayern munich;' +
      'borussia dortmund|dortmund|b dortmund|bor dortmund;' +
      'bayer leverkusen|leverkusen|b leverkusen|bayer 04 leverkusen;' +
      'rb leipzig|leipzig|rasenballsport leipzig;borussia monchengladbach|m gladbach|borussia m gladbach;' +
      'schalke 04|schalke|fc schalke 04;tsg hoffenheim|hoffenheim|tsg 1899 hoffenheim|1899 hoffenheim;' +
      'mainz 05|mainz|1 fsv mainz 05|fsv mainz 05;eintracht frankfurt|frankfurt;vfb stuttgart|stuttgart;' +
      'vfl wolfsburg|wolfsburg;1 fc nurnberg|nuremberg|nurnberg|1 fc nuremberg;' +
      '1 fc koln|koln|cologne|fc koln;inter milan|inter|internazionale|fc internazionale|fc internazionale milano;' +
      'ac milan|milan;juventus|juve|juventus fc;as roma|roma;ssc napoli|napoli;ss lazio|lazio;' +
      'atalanta|atalanta bc;acf fiorentina|fiorentina;paris saint germain|psg|paris sg;' +
      'marseille|om|olympique marseille|olympique de marseille;lyon|ol|olympique lyon|olympique lyonnais;' +
      'as monaco|monaco;lille osc|lille|losc lille;stade rennais|rennes|stade rennais fc;' +
      'sporting cp|sporting|sporting lisbon;sl benfica|benfica;fc porto|porto;afc ajax|ajax;' +
      'psv eindhoven|psv;feyenoord rotterdam|feyenoord;red bull salzburg|salzburg|rb salzburg;' +
      'club brugge|brugge|bruges;lyngby|lyngby bk|lyngby boldklub;fc copenhagen|copenhagen',
    true
  );

  function canonicalClub(str) {
    if (!str) return '';
    const raw = String(str).trim();
    const norm = normalizeStr(raw);
    if (!norm) return '';
    if (CLUB_ALIASES[norm]) return CLUB_ALIASES[norm];
    // Preserve Brazilian state suffixes like -SC, -AC, -SP, -MG, -RJ, -BA, -RS, -PR, -PE, -CE, -GO
    if (/-[A-Z]{2}$/.test(raw)) return norm;
    const stripped = norm
      .replace(
        /^(1\s+fc|1\s+fsv|fc|cf|ac|as|ss|sv|sc|sd|cd|ud|rc|rcd|fk|sk|bk|if|ifk|ogc|us|afc|ca|vfb|vfl|tsg|bsc|fsv|sl|ssc|acf)\s+/,
        ''
      )
      .replace(/\s+(fc|cf|sc|bk|sv|ac|sd|ud|rc|afc|bc|cp|osc)$/, '')
      .trim();
    if (CLUB_ALIASES[stripped]) return CLUB_ALIASES[stripped];
    return stripped || norm;
  }

  function stripClubAffixes(str) {
    return normalizeStr(str || '')
      .replace(
        /\b(?:fc|cf|afc|sc|ac|ssc|as|rc|cd|ud|sd|sv|vfb|vfl|rb|tsg|fk|sk|club|de|futbol)\b/g,
        ' '
      )
      .replace(/\s+/g, ' ')
      .trim();
  }

  function _extractClubId(obj) {
    if (!obj || typeof obj !== 'object') return null;
    const raw = obj.club_id !== undefined ? obj.club_id : obj.id;
    if (raw === null || raw === undefined || raw === '') return null;
    return String(raw);
  }

  function _extractPlayerId(obj) {
    if (!obj || typeof obj !== 'object') return null;
    const raw = obj.player_id !== undefined ? obj.player_id : obj.id;
    if (raw === null || raw === undefined || raw === '') return null;
    return String(raw);
  }

  function isClubMatch(guess, target) {
    if (!guess || !target) return false;

    // 1. Canonical club_id match first when both objects carry club_id
    const idG = _extractClubId(guess);
    const idT = _extractClubId(target);
    if (idG !== null && idT !== null) {
      if (idG === idT) return true;
      // If both carry authoritative numeric Transfermarkt IDs and they differ, they are distinct clubs
      if (/^\d+$/.test(idG) && /^\d+$/.test(idT)) return false;
    }

    // 2. Fallback to normalized strings, aliases, and canonicalClub
    const strG =
      typeof guess === 'object' && guess ? guess.name || guess.Name || '' : String(guess);
    const strT =
      typeof target === 'object' && target ? target.name || target.Name || '' : String(target);
    if (!strG || !strT) return false;

    const normG = normalizeStr(strG);
    const normT = normalizeStr(strT);
    if (normG && normT && normG === normT) return true;

    const canonG = canonicalClub(strG);
    const canonT = canonicalClub(strT);
    if (canonG && canonT && canonG === canonT) return true;

    // Check aliases on guess or target objects
    const aliasesG =
      typeof guess === 'object' && guess && Array.isArray(guess.aliases || guess.Aliases)
        ? guess.aliases || guess.Aliases
        : [];
    const aliasesT =
      typeof target === 'object' && target && Array.isArray(target.aliases || target.Aliases)
        ? target.aliases || target.Aliases
        : [];

    for (let i = 0; i < aliasesG.length; i++) {
      const normA = normalizeStr(aliasesG[i]);
      if (normA && (normA === normT || canonicalClub(aliasesG[i]) === canonT)) return true;
    }
    for (let i = 0; i < aliasesT.length; i++) {
      const normA = normalizeStr(aliasesT[i]);
      if (normA && (normA === normG || canonicalClub(aliasesT[i]) === canonG)) return true;
    }
    return false;
  }

  function isPlayerMatch(guess, target) {
    if (!guess || !target) return false;

    // 1. Canonical player_id match first when both objects carry player_id
    const idG = _extractPlayerId(guess);
    const idT = _extractPlayerId(target);
    let customIdFallback = false;
    if (idG !== null && idT !== null) {
      if (idG === idT) return true;
      // If both carry authoritative numeric Transfermarkt IDs and they differ, they are distinct players
      if (/^\d+$/.test(idG) && /^\d+$/.test(idT)) return false;
      customIdFallback = true;
    }

    // 2. Fallback to normalized strings and Aliases
    const strG =
      typeof guess === 'object' && guess
        ? guess.Name || guess.name || guess.player_name || ''
        : String(guess);
    const strT =
      typeof target === 'object' && target
        ? target.Name || target.name || target.player_name || ''
        : String(target);
    if (!strG || !strT) return false;

    // When falling back across a custom:player:* ID, disambiguate homonyms by nationality if both provide one
    if (customIdFallback) {
      const natG =
        typeof guess === 'object' && guess ? guess.Nationality || guess.nationality || '' : '';
      const natT =
        typeof target === 'object' && target ? target.Nationality || target.nationality || '' : '';
      if (natG && natT) {
        const canonNatG = normalizeStr(canonicalizeCountry(natG));
        const canonNatT = normalizeStr(canonicalizeCountry(natT));
        if (canonNatG && canonNatT && canonNatG !== canonNatT) return false;
      }
    }

    const normG = normalizeStr(strG);
    const normT = normalizeStr(strT);
    if (normG && normT && normG === normT) return true;

    // Check Aliases if present on object
    const aliasesG =
      typeof guess === 'object' && guess && Array.isArray(guess.Aliases || guess.aliases)
        ? guess.Aliases || guess.aliases
        : [];
    const aliasesT =
      typeof target === 'object' && target && Array.isArray(target.Aliases || target.aliases)
        ? target.Aliases || target.aliases
        : [];
    for (let a of aliasesG) {
      const normA = normalizeStr(a);
      if (normA && normA === normT) return true;
    }
    for (let a of aliasesT) {
      const normA = normalizeStr(a);
      if (normA && normA === normG) return true;
    }
    return false;
  }

  function dedupePlayers(rawPlayers) {
    if (!Array.isArray(rawPlayers)) return [];
    const map = new Map();
    // eslint-disable-next-line no-control-regex
    const hasNonAscii = (s) => /[^\x00-\x7F]/.test(s);
    for (const p of rawPlayers) {
      if (!p) continue;
      const pName = p.Name || p.name;
      if (!pName) continue;
      const nat = p.Nationality || p.country || '';
      const pos = p.Position || p.position || '';
      const mv = Number(p.MarketValue || p.market_value || 0) || 0;
      const hasPid = p.player_id !== undefined && p.player_id !== null && p.player_id !== '';
      const key = hasPid
        ? `pid:${p.player_id}`
        : `${normalizeStr(pName)}|${normalizeStr(nat)}|${normalizeStr(pos)}`;
      const prev = map.get(key);
      if (!prev) {
        const entry = { ...p, Name: pName, Nationality: nat, Position: pos, MarketValue: mv };
        if (hasPid) entry.player_id = p.player_id;
        map.set(key, entry);
      } else {
        map.set(key, {
          ...prev,
          Name: hasNonAscii(pName) && !hasNonAscii(prev.Name) ? pName : prev.Name,
          Nationality: prev.Nationality || nat,
          Position: prev.Position && prev.Position !== 'Player' ? prev.Position : pos,
          MarketValue: Math.max(mv, prev.MarketValue || 0),
        });
      }
    }
    return Array.from(map.values());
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
      color: '#fb7185',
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

  // ── Module: src/footy-ui/js/catalog.js ──
  // On-demand sharded player & club catalog loader

  // ────────────────────────────────────────────────────────
  // 0.5. FootyCatalog — Prefix-sharded async catalog client
  // ────────────────────────────────────────────────────────
  const FootyCatalog = (function () {
    const shardCache = { players: new Map(), clubs: new Map() };
    const inflight = { players: new Map(), clubs: new Map() };
    const seedCache = { players: null, clubs: null };
    const seedInflight = { players: null, clubs: null };
    const EMBEDDED_PLAYERS_MANIFEST = {
      split2: [
        'al',
        'an',
        'ba',
        'be',
        'bo',
        'br',
        'ca',
        'ch',
        'co',
        'da',
        'de',
        'di',
        'ga',
        'gi',
        'ha',
        'ja',
        'jo',
        'ka',
        'le',
        'lu',
        'ma',
        'mi',
        'mo',
        'ni',
        'pa',
        'pe',
        'ra',
        'ro',
        'sa',
        'se',
        'st',
        'to',
        'va',
      ],
      split3: ['ale', 'and', 'mar', 'mat'],
    };
    function createManifest(data) {
      const obj = data && typeof data === 'object' && !Array.isArray(data) ? data : null;
      if (!obj) return null;
      return {
        split2: new Set(Array.isArray(obj.split2) ? obj.split2 : []),
        split3: new Set(Array.isArray(obj.split3) ? obj.split3 : []),
      };
    }
    const manifestCache = {
      players: createManifest(EMBEDDED_PLAYERS_MANIFEST),
      clubs: null,
    };
    const manifestInflight = { players: null, clubs: null };
    const EMPTY_MANIFEST = { split2: new Set(), split3: new Set() };
    let resolvedConfig = null;

    function getConfig() {
      if (resolvedConfig) return resolvedConfig;
      let baseUrl = '../games/catalog';
      let version = '';
      try {
        let scriptSrc = '';
        if (typeof document !== 'undefined') {
          if (document.currentScript && document.currentScript.src) {
            scriptSrc = document.currentScript.src;
          } else if (document.scripts && document.scripts.length) {
            for (let i = document.scripts.length - 1; i >= 0; i--) {
              const src = document.scripts[i].getAttribute
                ? document.scripts[i].getAttribute('src') || document.scripts[i].src || ''
                : document.scripts[i].src || '';
              if (src && /(?:^|\/)footy-ui(?:\.min)?\.js(?:\?|$)/.test(src)) {
                scriptSrc = src;
                break;
              }
            }
          }
        }
        if (scriptSrc) {
          const qIdx = scriptSrc.indexOf('?');
          if (qIdx !== -1) {
            const qs = scriptSrc.slice(qIdx + 1);
            const m = qs.match(/(?:^|&)v=([^&]+)/);
            if (m) version = decodeURIComponent(m[1]);
          }
          const cleanSrc = qIdx !== -1 ? scriptSrc.slice(0, qIdx) : scriptSrc;
          baseUrl = cleanSrc.replace(/\/footy-ui(?:\.min)?\.js$/, '/catalog');
        }
      } catch (e) {}
      resolvedConfig = { baseUrl, version };
      return resolvedConfig;
    }

    function buildUrl(entityType, fileName) {
      const cfg = getConfig();
      const q = cfg.version ? `?v=${encodeURIComponent(cfg.version)}` : '';
      return `${cfg.baseUrl}/${entityType}/${fileName}.json${q}`;
    }

    function toPrefixSet(val) {
      if (!val) return null;
      if (val instanceof Set) return val;
      if (Array.isArray(val)) return new Set(val);
      return null;
    }

    function getShardPrefix(query, manifest) {
      const norm = normalizeStr(query);
      if (!norm) return null;
      const rawWords = norm.split(/\s+/);
      let tok = null;
      let tokIdx = -1;
      for (let i = 0; i < rawWords.length; i++) {
        const clean = rawWords[i].replace(/[^a-z0-9]/g, '');
        if (clean.length >= 2) {
          tok = clean;
          tokIdx = i;
          break;
        }
      }
      if (tok === null) {
        const collapsed = norm.replace(/[^a-z0-9]/g, '');
        if (collapsed.length >= 2) {
          tok = collapsed;
          tokIdx = rawWords.length - 1;
        }
      }
      if (!tok) return null;
      const p2 = tok.slice(0, 2);
      if (!/^[a-z]{2}$/.test(p2)) return '_other';

      const split2 = manifest ? toPrefixSet(manifest.split2) : null;
      if (!split2 || !split2.has(p2)) return p2;

      if (tok.length === 2) {
        return tokIdx < rawWords.length - 1 ? `${p2}_` : p2;
      }
      const c3 = tok.charAt(2);
      const p3 = p2 + (/^[a-z]$/.test(c3) ? c3 : '_');

      const split3 = manifest ? toPrefixSet(manifest.split3) : null;
      if (!split3 || !split3.has(p3)) return p3;

      if (tok.length === 3) {
        return tokIdx < rawWords.length - 1 ? `${p3}_` : p3;
      }
      const c4 = tok.charAt(3);
      return p3 + (/^[a-z]$/.test(c4) ? c4 : '_');
    }

    function makeEntitySlug(text) {
      const norm = normalizeStr(text);
      const slug = norm.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      return slug || 'unknown';
    }

    function makeCustomPlayerId(name, nat, pos) {
      const parts = [makeEntitySlug(name)];
      const natSlug = nat ? makeEntitySlug(canonicalizeCountry(nat)) : '';
      const posSlug = pos && String(pos).toLowerCase() !== 'player' ? makeEntitySlug(pos) : '';
      if (natSlug && natSlug !== 'unknown') parts.push(natSlug);
      if (posSlug && posSlug !== 'unknown') parts.push(posSlug);
      return 'custom:player:' + parts.join('-');
    }

    function makeCustomClubId(name) {
      return 'custom:club:' + makeEntitySlug(name);
    }

    const normType = (t) => (t === 'clubs' ? 'clubs' : 'players');
    const hasExplicitId = (v) => v != null && v !== '' && !Array.isArray(v);
    const failResult = () => ({ ok: false, notFound: false, items: [], cached: false });

    function unpackTuple(entityType, row) {
      if (!Array.isArray(row)) return row;
      const name = row[0] || '';
      if (entityType === 'clubs') {
        const explicit = row.length > 2 && hasExplicitId(row[2]);
        return {
          club_id: explicit && row[2] !== 'c' ? row[2] : makeCustomClubId(name),
          name,
          market_value: Number(row[1]) || 0,
          aliases: Array.isArray(row[2]) ? row[2] : Array.isArray(row[3]) ? row[3] : [],
        };
      }
      const explicit = row.length > 4 && hasExplicitId(row[4]);
      const nat = row[1] || '';
      const pos = row[2] || '';
      const obj = {
        player_id: explicit && row[4] !== 'p' ? row[4] : makeCustomPlayerId(name, nat, pos),
        Name: name,
        Nationality: nat,
        Position: pos,
        MarketValue: Number(row[3]) || 0,
      };
      const aliases = Array.isArray(row[4]) ? row[4] : Array.isArray(row[5]) ? row[5] : null;
      if (aliases?.length) obj.Aliases = aliases;
      const disambiguator =
        (typeof row[6] === 'string' && row[6]) ||
        (explicit && typeof row[5] === 'string' && row[5]) ||
        '';
      if (disambiguator) obj.Disambiguator = disambiguator;
      return obj;
    }

    const unpackList = (entityType, rows) =>
      Array.isArray(rows) ? rows.map((r) => unpackTuple(entityType, r)) : [];

    async function fetchJson(url) {
      if (typeof fetch !== 'function') return { ok: false, notFound: false, data: [] };
      try {
        const res = await fetch(url);
        if (res.status === 404) return { ok: true, notFound: true, data: [] };
        if (!res.ok) return { ok: false, notFound: false, data: [] };
        return { ok: true, notFound: false, data: await res.json() };
      } catch (e) {
        return { ok: false, notFound: false, data: [] };
      }
    }

    async function loadSeedResult(entityType) {
      const type = normType(entityType);
      if (seedCache[type] !== null) {
        return { ok: true, notFound: false, items: seedCache[type], cached: true };
      }
      if (seedInflight[type]) return seedInflight[type];
      const p = fetchJson(buildUrl(type, '_seed')).then((res) => {
        seedInflight[type] = null;
        if (!res.ok) return failResult();
        const items = unpackList(type, res.data);
        seedCache[type] = items;
        return { ok: true, notFound: Boolean(res.notFound), items, cached: false };
      });
      seedInflight[type] = p;
      return p;
    }

    async function loadSeed(entityType) {
      return (await loadSeedResult(entityType)).items;
    }

    async function loadShardResult(entityType, prefix) {
      const type = normType(entityType);
      if (!prefix) return loadSeedResult(type);
      if (shardCache[type].has(prefix)) {
        return { ok: true, notFound: false, items: shardCache[type].get(prefix), cached: true };
      }
      if (inflight[type].has(prefix)) return inflight[type].get(prefix);

      const p = fetchJson(buildUrl(type, prefix)).then((res) => {
        inflight[type].delete(prefix);
        if (!res.ok) return failResult();
        const items = unpackList(type, res.data);
        shardCache[type].set(prefix, items);
        return { ok: true, notFound: Boolean(res.notFound), items, cached: false };
      });
      inflight[type].set(prefix, p);
      return p;
    }

    async function loadManifest(entityType) {
      const type = normType(entityType);
      if (type !== 'players') return { ok: true, manifest: EMPTY_MANIFEST, cached: true };
      if (manifestCache[type] !== null) {
        return { ok: true, manifest: manifestCache[type], cached: true };
      }
      if (manifestInflight[type]) return manifestInflight[type];

      const p = fetchJson(buildUrl(type, '_manifest')).then((res) => {
        manifestInflight[type] = null;
        if (!res.ok) return { ok: false, manifest: EMPTY_MANIFEST, cached: false };
        const manifest = createManifest(res.data) || { split2: new Set(), split3: new Set() };
        manifestCache[type] = manifest;
        return { ok: true, manifest, cached: false };
      });
      manifestInflight[type] = p;
      return p;
    }

    async function resolveShardPrefix(entityType, query) {
      const type = normType(entityType);
      const basePrefix = getShardPrefix(query, null);
      if (!basePrefix || type !== 'players') return { ok: true, prefix: basePrefix };
      const mRes = await loadManifest(type);
      if (!mRes.ok) return { ok: false, prefix: basePrefix };
      return { ok: true, prefix: getShardPrefix(query, mRes.manifest) };
    }

    async function loadQueryResult(entityType, query) {
      const type = normType(entityType);
      const resolved = await resolveShardPrefix(type, query);
      if (!resolved.ok) return failResult();
      return resolved.prefix ? loadShardResult(type, resolved.prefix) : loadSeedResult(type);
    }

    async function loadShard(entityType, prefix) {
      const res = await loadShardResult(entityType, prefix);
      return res.ok ? res.items : null;
    }

    function getCachedForQuery(entityType, query) {
      const type = normType(entityType);
      const prefix = getShardPrefix(query, manifestCache[type]);
      return prefix ? (shardCache[type].get(prefix) ?? null) : seedCache[type];
    }

    function getLoadedItems(entityType) {
      const type = normType(entityType);
      const combined = Array.isArray(seedCache[type]) ? [...seedCache[type]] : [];
      shardCache[type].forEach((items) => {
        for (let i = 0; i < items.length; i++) combined.push(items[i]);
      });
      return combined;
    }

    function matchInList(entityType, list, rawName) {
      if (!Array.isArray(list) || !rawName) return null;
      const normTarget = normalizeStr(rawName);
      if (!normTarget) return null;
      const matchFn = entityType === 'clubs' ? isClubMatch : isPlayerMatch;
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (!item) continue;
        const label = typeof item === 'object' ? item.Name || item.name || '' : String(item);
        if (normalizeStr(label) === normTarget) return item;
      }
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (item && matchFn(item, rawName)) return item;
      }
      return null;
    }

    function findCached(entityType, rawName) {
      const type = normType(entityType);
      const prefix = getShardPrefix(rawName, manifestCache[type]);
      return (
        (prefix &&
          shardCache[type].has(prefix) &&
          matchInList(type, shardCache[type].get(prefix), rawName)) ||
        (Array.isArray(seedCache[type]) && matchInList(type, seedCache[type], rawName)) ||
        matchInList(type, getLoadedItems(type), rawName)
      );
    }

    async function resolveMatch(entityType, rawQuery, localItems) {
      const type = normType(entityType);
      const q = String(rawQuery || '').trim();
      if (!q) return null;
      const hit = matchInList(type, localItems, q) || findCached(type, q);
      if (hit) return hit;
      const res = await loadQueryResult(type, q);
      return res?.ok && res.items?.length ? matchInList(type, res.items, q) : null;
    }

    function configure(opts) {
      const cur = getConfig();
      resolvedConfig = {
        baseUrl: opts?.baseUrl || cur.baseUrl,
        version: typeof opts?.version === 'string' ? opts.version : cur.version,
      };
    }

    function clearCache() {
      for (const k of ['players', 'clubs']) {
        shardCache[k].clear();
        inflight[k].clear();
        seedCache[k] = seedInflight[k] = manifestCache[k] = manifestInflight[k] = null;
      }
    }

    return {
      getShardPrefix,
      loadManifest,
      resolveShardPrefix,
      loadQueryResult,
      unpackTuple,
      loadSeed,
      loadSeedResult,
      loadShard,
      loadShardResult,
      getCachedForQuery,
      getLoadedItems,
      findCached,
      resolveMatch,
      getConfig,
      configure,
      clearCache,
    };
  })();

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

  // ── Module: src/footy-ui/js/dropdown.js ──
  // Unified accessible autocomplete combobox component

  function formatPlayerBadge(p) {
    if (!p || typeof p !== 'object') return '';
    const name = p.Name || p.name || p.player_name || '';
    if (name && /\(\s*all\s*\)$/i.test(name)) return '';
    const rawNat = p.Nationality || p.nationality || p.country || p.country_of_citizenship || '';
    const rawPos = p.Position || p.position || '';
    const i18n = typeof FootyI18n !== 'undefined' ? FootyI18n : null;
    const nat =
      rawNat && i18n && typeof i18n.translateNationality === 'function'
        ? i18n.translateNationality(rawNat)
        : rawNat;
    const pos =
      rawPos && i18n && typeof i18n.translatePosition === 'function'
        ? i18n.translatePosition(rawPos)
        : rawPos;
    return nat && pos ? `${nat} · ${pos}` : nat || pos || '';
  }

  // ────────────────────────────────────────────────────────
  // 1. FootyDropdown — Unified autocomplete component
  // ────────────────────────────────────────────────────────
  /**
   * @param {object} cfg
   * @param {string}   cfg.inputId       — ID of the text input
   * @param {string}   cfg.listId        — ID of the dropdown container
   * @param {Array}    cfg.data          — Array of items to search
   * @param {Function} cfg.labelFn       — (item) => string displayed in list
   * @param {Function} [cfg.badgeFn]     — (item) => string for right badge (optional)
   * @param {Function} [cfg.filterFn]    — (item, query) => boolean (optional)
   * @param {Function} [cfg.isUsedFn]    — (item) => boolean to mark already-used rows disabled (optional)
   * @param {boolean}  [cfg.keepFocusOnSelect] — keep focus on input after selecting on touch devices (optional)
   * @param {Function} cfg.onSelect      — (item) => void called on selection
   * @param {number}   [cfg.maxResults]  — Max dropdown rows (default 200)
   */
  function FootyDropdown(cfg) {
    const input = $id(cfg.inputId);
    const list = $id(cfg.listId);
    if (!input || !list) {
      console.warn('FootyDropdown:', cfg);
      return;
    }

    function getItemLabel(item) {
      if (cfg.labelFn) {
        try {
          const res = cfg.labelFn(item);
          if (typeof res === 'string' && res !== '[object Object]') return res;
        } catch (e) {}
      }
      if (item && typeof item === 'object') {
        return item.name || item.Name || item.player_name || item.club_name || '';
      }
      return String(item || '');
    }

    const maxResults = cfg.maxResults || 25;
    const catalogType = cfg.catalogType || null;
    const effectiveBadgeFn =
      typeof cfg.badgeFn === 'function'
        ? cfg.badgeFn
        : catalogType === 'players'
          ? formatPlayerBadge
          : null;
    let activeIndex = -1;
    let currentItems = [];
    let selectedItem = null;
    let statusTimer = null;
    let loadingTimer = null;
    let requestSeq = 0;
    let lastFetchError = false;
    let lastQuery = '';

    function getMinQueryLength() {
      if (typeof cfg.minQueryLength === 'number') return cfg.minQueryLength;
      if (!isClubDropdown && Array.isArray(cfg.data) && cfg.data.length >= 1000) return 2;
      return 1;
    }

    function nowMs() {
      return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    }

    function removeAttr(el, name) {
      if (el?.removeAttribute) el.removeAttribute(name);
      else el?.setAttribute?.(name, '');
    }

    function i18nText(key, params, fallback) {
      if (typeof FootyI18n !== 'undefined' && FootyI18n.t) {
        const translated = FootyI18n.t(key, params);
        if (translated && translated !== key) return translated;
      }
      if (params && typeof params === 'object') {
        return Object.keys(params).reduce(
          (str, k) => str.replace(new RegExp('\\{' + k + '\\}', 'g'), String(params[k])),
          fallback
        );
      }
      return fallback;
    }

    const placeholderText = input.getAttribute?.('placeholder') || input.placeholder || '';
    const isClubDropdown = cfg.entityType === 'club' || /\bclub\b/i.test(placeholderText);

    const listboxId = `${cfg.listId}-listbox`;
    const feedbackId = `${cfg.listId}-feedback`;

    // WAI-ARIA 1.2 editable combobox with list autocomplete
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', listboxId);

    // ARIA14 fallback: only set aria-label from placeholder when no programmatic label exists
    let hasProgrammaticLabel = !!(
      input.getAttribute?.('aria-label') || input.getAttribute?.('aria-labelledby')
    );
    if (!hasProgrammaticLabel && document.querySelector) {
      try {
        const assocLabel = document.querySelector(`label[for="${cfg.inputId}"]`);
        if (assocLabel && String(assocLabel.tagName || '').toLowerCase() === 'label') {
          hasProgrammaticLabel = true;
        }
      } catch (e) {}
    }
    if (!hasProgrammaticLabel) {
      const fallbackName =
        placeholderText.replace(/\.+$/, '').trim() ||
        (isClubDropdown
          ? i18nText('label_guess_club', null, 'Guess club')
          : i18nText('label_guess_player', null, 'Guess player'));
      input.setAttribute('aria-label', fallbackName);
    }

    // Keep #autocomplete-list as a neutral popup shell; host listbox and sibling feedback inside
    const existingListAriaLabel = list.getAttribute?.('aria-label') || null;
    removeAttr(list, 'role');
    removeAttr(list, 'aria-label');
    list.classList.add('fa-dropdown-shell');

    const existingChildren = list.children ? Array.from(list.children) : [];
    let listboxEl = existingChildren.find((c) => c && c.id === listboxId) || null;
    if (!listboxEl) {
      listboxEl = $el('div');
      listboxEl.id = listboxId;
      list.appendChild(listboxEl);
    }
    listboxEl.className = 'fa-dropdown-listbox hidden';
    listboxEl.setAttribute('role', 'listbox');
    const listboxLabel =
      cfg.listboxLabel ||
      existingListAriaLabel ||
      (isClubDropdown
        ? i18nText('listbox_matching_clubs', null, 'Matching clubs')
        : i18nText('listbox_matching_players', null, 'Matching players'));
    listboxEl.setAttribute('aria-label', listboxLabel);

    let feedbackEl = existingChildren.find((c) => c && c.id === feedbackId) || null;
    if (!feedbackEl) {
      feedbackEl = $el('div');
      feedbackEl.id = feedbackId;
      list.appendChild(feedbackEl);
    }
    feedbackEl.className = 'fa-dropdown-feedback hidden';

    // Visually hidden polite status live region for debounced match-count announcements
    const statusId = `${cfg.listId}-status`;
    let statusEl = $id(statusId);
    if (!statusEl || String(statusEl.getAttribute?.('role') || '') !== 'status') {
      statusEl = $el('div');
      statusEl.id = statusId;
      statusEl.className = 'fa-sr-only';
      statusEl.setAttribute('role', 'status');
      statusEl.setAttribute('aria-live', 'polite');
      statusEl.setAttribute('aria-atomic', 'true');
      if (list.parentNode?.appendChild) list.parentNode.appendChild(statusEl);
      else document.body?.appendChild?.(statusEl);
    }

    function announceStatus(message) {
      clearTimeout(statusTimer);
      if (!statusEl) return;
      statusTimer = setTimeout(() => {
        statusEl.textContent = message;
      }, 250);
    }

    const isItemUsed = (item) => {
      if (typeof cfg.isUsedFn !== 'function') return false;
      try {
        return Boolean(cfg.isUsedFn(item));
      } catch (_) {
        return false;
      }
    };

    const findNextSelectableIndex = (startIdx, delta) => {
      const len = currentItems.length;
      if (!len) return -1;
      for (let step = 0; step < len; step++) {
        const idx = (startIdx + step * delta + len * 2) % len;
        if (!isItemUsed(currentItems[idx])) return idx;
      }
      return -1;
    };
    const findFirstSelectableIndex = () => findNextSelectableIndex(0, 1);

    const isCoarsePointerDevice = () => {
      try {
        return Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
      } catch (_) {
        return false;
      }
    };

    let inputFocused = false;
    let allowAutoScroll = false;
    let wasKeyboardOpen = false;
    let lastVvHeight = 0;

    const readVv = () => {
      const ih = window.innerHeight || 0;
      const vv = window.visualViewport;
      const h = vv?.height > 0 ? vv.height : ih;
      return [ih, vv, h, ih > 0 && h < ih - 100];
    };

    function ensureInputVisible() {
      if (!window?.scrollBy || !input.getBoundingClientRect) return;
      const [ih, vv, vvH, kb] = readVv();
      if (vvH <= 0) return;

      const vvTop = vv?.offsetTop || 0;
      const r = input.getBoundingClientRect();
      const needed =
        Math.min(220, Math.max(120, Math.floor((vvH - r.height) * 0.55))) -
        (vvTop + vvH - r.bottom - 16);
      if (needed <= 8) return;

      const maxByTop = Math.max(0, r.top - (vvTop + (vvH >= 220 ? 56 : 16)));
      const scrollH = document.documentElement?.scrollHeight || 0;
      const viewH = ih > 0 ? Math.min(ih, vvH) : vvH;
      const maxByDoc = scrollH > 0 ? Math.max(0, scrollH - (window.scrollY || 0) - viewH) : needed;
      const dy = Math.round(Math.min(needed, maxByTop, maxByDoc));
      if (dy <= 8) return;

      window.scrollBy({ top: dy, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      if (kb) allowAutoScroll = false;
    }

    function positionList() {
      if (!list || list.classList.contains('hidden') || !input.getBoundingClientRect) return;
      const [, vv, vvH, kb] = readVv();
      if (vvH <= 0) return;

      const r = input.getBoundingClientRect();
      const spaceBelow = (vv?.offsetTop || 0) + vvH - r.bottom - 16;
      const scrollH = document.documentElement?.scrollHeight || 0;
      const docBelow = scrollH > 0 ? scrollH - ((window.scrollY || 0) + r.bottom) - 16 : spaceBelow;
      const st = list.style;

      // Expand dropdown to match the enclosing input+button row width on narrow viewports so
      // long player names and badges do not clip against sibling GUESS/Skip buttons.
      const op = list.parentElement;
      const rc = op?.parentElement;
      if (op?.getBoundingClientRect && rc?.getBoundingClientRect) {
        const pr = op.getBoundingClientRect();
        const rr = rc.getBoundingClientRect();
        const vw = vv?.width > 0 ? vv.width : window.innerWidth || 0;
        const expand =
          rr.width > pr.width + 20 &&
          Math.abs(rr.height - pr.height) <= 24 &&
          (vw <= 0 || rr.width <= vw);
        st.left = expand ? `${Math.round(rr.left - pr.left)}px` : '';
        st.right = expand ? 'auto' : '';
        st.width = expand ? `${Math.round(rr.width)}px` : '';
      }

      st.top = '100%';
      st.bottom = 'auto';
      st.marginTop = '8px';
      st.marginBottom = '0px';
      st.maxHeight = `${Math.min(240, Math.max(0, Math.floor(kb ? spaceBelow : Math.max(spaceBelow, docBelow))))}px`;
    }

    let dlBufPrevPrev = new Int32Array(64);
    let dlBufPrev = new Int32Array(64);
    let dlBufCurr = new Int32Array(64);

    function boundedDamerauLevenshtein(a, b, maxDist) {
      const m = a.length;
      const n = b.length;
      if (Math.abs(m - n) > maxDist) return maxDist + 1;
      if (!m || !n) return (m || n) <= maxDist ? m || n : maxDist + 1;
      if (a === b) return 0;

      if (n + 1 > dlBufCurr.length) {
        const nextLen = Math.max(n + 1, dlBufCurr.length * 2);
        dlBufPrevPrev = new Int32Array(nextLen);
        dlBufPrev = new Int32Array(nextLen);
        dlBufCurr = new Int32Array(nextLen);
      }

      let prevPrev = dlBufPrevPrev;
      let prev = dlBufPrev;
      let curr = dlBufCurr;
      for (let j = 0; j <= n; j++) prev[j] = j;

      for (let i = 1; i <= m; i++) {
        curr[0] = i;
        let rowMin = i;
        const ai = a.charCodeAt(i - 1);
        for (let j = 1; j <= n; j++) {
          const bj = b.charCodeAt(j - 1);
          let val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + (ai === bj ? 0 : 1));
          if (i > 1 && j > 1 && ai === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === bj) {
            val = Math.min(val, prevPrev[j - 2] + 1);
          }
          curr[j] = val;
          if (val < rowMin) rowMin = val;
        }
        if (rowMin > maxDist) return maxDist + 1;
        [prevPrev, prev, curr] = [prev, curr, prevPrev];
      }
      return prev[n];
    }

    function closeList(clearItems) {
      clearTimeout(loadingTimer);
      list.classList.add('hidden');
      listboxEl.classList.add('hidden');
      feedbackEl.classList.add('hidden');
      input.setAttribute('aria-expanded', 'false');
      removeAttr(input, 'aria-activedescendant');
      activeIndex = -1;
      if (clearItems) {
        currentItems = [];
        activeRenderPools = null;
        activeRenderQuery = '';
      }
      clearTimeout(statusTimer);
    }

    function showLoading() {
      listboxEl.innerHTML = '';
      listboxEl.classList.add('hidden');
      feedbackEl.innerHTML = '';
      activeIndex = -1;
      currentItems = [];
      removeAttr(input, 'aria-activedescendant');
      const row = $el('div');
      row.className = 'fa-dropdown-loading';
      row.setAttribute('role', 'status');
      row.setAttribute('aria-live', 'polite');
      row.textContent = i18nText(
        'searching',
        null,
        isSpanishLocale() ? 'Buscando...' : 'Searching...'
      );
      feedbackEl.appendChild(row);
      feedbackEl.classList.remove('hidden');
      list.classList.remove('hidden');
      positionList();
      input.setAttribute('aria-expanded', 'false');
    }

    function indexItem(item, rank) {
      if (item && typeof item === 'object' && item._fi) {
        if (typeof rank === 'number' && item._r === undefined) item._r = rank;
        return item;
      }
      const rawLabel = getItemLabel(item);
      const cleanLabel = rawLabel.replace(/\s*\(\s*all\s*\)$/i, '').trim();
      const normCleanLabel = normalizeStr(cleanLabel);
      const normLabel = cleanLabel === rawLabel ? normCleanLabel : normalizeStr(rawLabel);
      const words = normCleanLabel ? normCleanLabel.split(' ') : [];

      let aliasObjs = null;
      const aliases =
        (item &&
          typeof item === 'object' &&
          (item.Aliases || item.aliases || item.AltNames || item.alt_names)) ||
        [];
      if (Array.isArray(aliases) && aliases.length > 0) {
        aliasObjs = [];
        for (let j = 0; j < aliases.length; j++) {
          const a = aliases[j];
          const cleanA = String(a)
            .replace(/\s*\(\s*all\s*\)$/i, '')
            .trim();
          const normA = normalizeStr(cleanA);
          if (normA) {
            aliasObjs.push({ raw: a, norm: normA, words: normA.split(' ') });
          }
        }
      }

      let value = 0;
      if (typeof cfg.valueFn === 'function') {
        value = Number(cfg.valueFn(item)) || 0;
      } else if (item && typeof item === 'object') {
        value =
          Number(
            item.MarketValue || item.market_value || item.highest_market_value || item.value || 0
          ) || 0;
      }

      let canonNatKey = '';
      if (item && typeof item === 'object') {
        const rawNat =
          item.Nationality || item.nationality || item.country || item.country_of_citizenship || '';
        if (rawNat) {
          canonNatKey = normalizeStr(canonicalizeCountry(rawNat));
        }
        item._fi = true;
        item._rl = rawLabel;
        item._nc = normCleanLabel;
        item._nl = normLabel;
        item._w = words;
        item._a = aliasObjs;
        item._v = value;
        item._ck = canonNatKey;
        item._r = typeof rank === 'number' ? rank : 0;
      }
      return item;
    }

    // ── Per-source reusable 2-character prefix bucket index ──
    const INDEX_CHUNK_SIZE = 2000;
    const SYNC_INDEX_THRESHOLD = 500;
    const poolIndexCache = new WeakMap();
    let localPoolIndex = null;
    let activeRenderPools = null;
    let activeRenderQuery = '';

    function createPoolIndex(items) {
      const poolItems = Array.isArray(items) ? items : [];
      let idleHandle = null;
      let idleUsesRic = false;
      let cancelled = false;
      const pool = {
        items: poolItems,
        b: new Map(),
        n: 0,
        d: false,

        add(item) {
          if (!item || typeof item !== 'object') return;
          const prefixes = [];
          const addPrefix = (p) => {
            if (p && p.length === 2 && prefixes.indexOf(p) === -1) {
              prefixes.push(p);
            }
          };

          const normClean = item._nc;
          if (normClean && normClean.length >= 2) {
            addPrefix(normClean.slice(0, 2));
          }
          const words = item._w;
          if (words) {
            for (let w = 0; w < words.length; w++) {
              if (words[w].length >= 2) addPrefix(words[w].slice(0, 2));
            }
          }
          const aliases = item._a;
          if (aliases) {
            for (let a = 0; a < aliases.length; a++) {
              const al = aliases[a];
              if (al.norm.length >= 2) addPrefix(al.norm.slice(0, 2));
              for (let w = 0; w < al.words.length; w++) {
                if (al.words[w].length >= 2) addPrefix(al.words[w].slice(0, 2));
              }
            }
          }

          for (let p = 0; p < prefixes.length; p++) {
            const key = prefixes[p];
            let bucket = pool.b.get(key);
            if (!bucket) {
              bucket = [];
              pool.b.set(key, bucket);
            }
            bucket.push(item);
          }
        },

        ci() {
          if (idleHandle !== null) {
            if (idleUsesRic && typeof window.cancelIdleCallback === 'function') {
              window.cancelIdleCallback(idleHandle);
            } else {
              clearTimeout(idleHandle);
            }
            idleHandle = null;
          }
        },

        cancel() {
          cancelled = true;
          pool.ci();
        },

        si() {
          if (cancelled || pool.d || idleHandle !== null) return;
          if (typeof window.requestIdleCallback === 'function') {
            idleUsesRic = true;
            idleHandle = window.requestIdleCallback((deadline) => indexChunk(deadline), {
              timeout: 200,
            });
          } else {
            idleUsesRic = false;
            const t = setTimeout(() => indexChunk(null), 16);
            t?.unref?.();
            idleHandle = t;
          }
        },
      };

      function indexChunk(deadline) {
        idleHandle = null;
        if (cancelled || pool.d) return;
        const dataLen = poolItems.length;
        if (pool.n >= dataLen) {
          pool.d = true;
          return;
        }

        let processed = 0;
        const maxPerTick = INDEX_CHUNK_SIZE * 2;
        while (pool.n < dataLen && processed < maxPerTick) {
          const end = Math.min(pool.n + INDEX_CHUNK_SIZE, dataLen);
          for (; pool.n < end; pool.n++) {
            pool.add(indexItem(poolItems[pool.n], pool.n));
            processed++;
          }
          if (deadline?.timeRemaining?.() <= 4 || !deadline) {
            break;
          }
        }

        if (pool.n >= dataLen) {
          pool.d = true;
          pool.ci();
          if (
            activeRenderPools &&
            activeRenderQuery &&
            activeRenderPools.includes(poolItems) &&
            !list.classList.contains('hidden') &&
            (input.value || '').trim() === activeRenderQuery
          ) {
            const refreshed = searchAndRankPools(activeRenderPools, activeRenderQuery).slice(
              0,
              maxResults
            );
            renderList(refreshed, activeRenderQuery, { fetchError: lastFetchError });
          }
        } else {
          pool.si();
        }
      }

      if (poolItems.length === 0) {
        pool.d = true;
      } else if (poolItems.length <= SYNC_INDEX_THRESHOLD) {
        for (let i = 0; i < poolItems.length; i++) {
          pool.add(indexItem(poolItems[i], i));
        }
        pool.n = poolItems.length;
        pool.d = true;
      } else {
        pool.si();
      }

      return pool;
    }

    function getPoolIndex(items) {
      if (!Array.isArray(items)) return null;
      if (items === cfg.data) {
        if (!localPoolIndex || localPoolIndex.items !== items) {
          if (localPoolIndex) localPoolIndex.cancel();
          localPoolIndex = createPoolIndex(items);
        }
        return localPoolIndex;
      }
      let idx = poolIndexCache.get(items);
      if (!idx) {
        idx = createPoolIndex(items);
        poolIndexCache.set(items, idx);
      }
      return idx;
    }

    function rebuildIndex() {
      if (localPoolIndex) {
        localPoolIndex.cancel();
      }
      localPoolIndex = createPoolIndex(cfg.data);
    }

    rebuildIndex();

    function searchAndRankPools(pools, query) {
      const normQ = normalizeStr(query);
      if (!normQ) return [];
      const activePools = [];
      if (Array.isArray(pools)) {
        for (let p = 0; p < pools.length; p++) {
          const arr = pools[p];
          if (Array.isArray(arr) && arr.length > 0 && activePools.indexOf(arr) === -1) {
            activePools.push(arr);
          }
        }
      }
      if (!activePools.length) return [];

      const tier1 = [];
      const tier2 = [];
      const tier3 = [];
      const tier4 = [];

      function evaluateItem(item, rank) {
        if (item && typeof item === 'object' && !item._fi) {
          item = indexItem(item, rank);
        }
        const isObj = item && typeof item === 'object';
        const rawLabel = isObj ? item._rl : getItemLabel(item);
        const normCleanLabel = isObj ? item._nc : normalizeStr(rawLabel);
        const normLabel = isObj ? item._nl : normCleanLabel;
        const words = isObj ? item._w : normCleanLabel ? normCleanLabel.split(' ') : [];
        const aliases = isObj ? item._a : null;
        const value = isObj ? item._v : 0;
        const itemRank = isObj && typeof item._r === 'number' ? item._r : rank;

        let matches = normCleanLabel.includes(normQ) || normLabel.includes(normQ);
        let matchedAlias = null;
        let bestAliasTier = 99;

        if (aliases) {
          for (let j = 0; j < aliases.length; j++) {
            const al = aliases[j];
            const normA = al.norm;
            let currentAliasTier = 99;
            if (normA === normQ || al.words.indexOf(normQ) !== -1) {
              currentAliasTier = 1;
            } else if (normA.startsWith(normQ) || al.words.some((w) => w.startsWith(normQ))) {
              currentAliasTier = 2;
            } else if (normA.includes(normQ)) {
              currentAliasTier = 3;
            }

            if (currentAliasTier < 99) {
              matches = true;
              if (currentAliasTier < bestAliasTier) {
                bestAliasTier = currentAliasTier;
                matchedAlias = al.raw;
              }
            }
          }
        }

        if (!matches && cfg.filterFn) {
          matches = cfg.filterFn(item, query);
        }

        if (!matches) return;

        let tier = 4;
        if (normCleanLabel === normQ || words.indexOf(normQ) !== -1) {
          tier = 1;
        } else if (normCleanLabel.startsWith(normQ) || words.some((w) => w.startsWith(normQ))) {
          tier = 2;
        } else if (normCleanLabel.includes(normQ)) {
          tier = 3;
        }

        if (bestAliasTier < tier) {
          tier = bestAliasTier;
        }

        const entry = {
          item,
          v: value,
          n: normCleanLabel.length,
          r: itemRank,
          nl: normCleanLabel,
          l: rawLabel,
          ma: matchedAlias,
        };

        if (tier === 1) tier1.push(entry);
        else if (tier === 2) tier2.push(entry);
        else tier3.push(entry);
      }

      const useBucketIndex = normQ.length >= 2 && !cfg.filterFn;
      let tColdStart = 0;
      let coldBudgetExhausted = false;

      if (useBucketIndex) {
        const prefixKey = normQ.slice(0, 2);
        const substringFallbackPools = [];
        let coldScanned = 0;

        for (let p = 0; p < activePools.length; p++) {
          const data = activePools[p];
          const dataLen = data.length;
          const poolIdx = getPoolIndex(data);

          if (poolIdx.d) {
            const bucket = poolIdx.b.get(prefixKey);
            if (bucket) {
              for (let i = 0; i < bucket.length; i++) {
                evaluateItem(bucket[i], bucket[i]._r);
              }
            }
            substringFallbackPools.push({ data, bucket, limit: dataLen });
          } else {
            // Cold first-keystroke before idle indexing completes:
            // 1) Evaluate items already indexed in the matching prefix bucket
            if (tColdStart === 0) tColdStart = nowMs();
            const prevIndexedCount = poolIdx.n;
            const bucket = poolIdx.b.get(prefixKey);
            if (bucket) {
              for (let i = 0; i < bucket.length; i++) {
                evaluateItem(bucket[i], bucket[i]._r);
              }
            }
            if (dataLen > 2000 && nowMs() - tColdStart >= 6) {
              coldBudgetExhausted = true;
            }
            // 2) Scan & index forward in pre-sorted pool within shared 6ms frame budget
            //    (compact prefix shards <= 2000 items always index to completion so homonyms are never dropped under CPU jitter)
            if ((!coldBudgetExhausted || dataLen <= 2000) && tier1.length < maxResults * 2) {
              while (poolIdx.n < dataLen) {
                const item = indexItem(data[poolIdx.n], poolIdx.n);
                poolIdx.add(item);
                evaluateItem(item, poolIdx.n);
                poolIdx.n++;
                coldScanned++;
                if ((coldScanned & 127) === 0) {
                  if (tier1.length >= maxResults * 2) break;
                  if (dataLen > 2000 && nowMs() - tColdStart >= 6) {
                    coldBudgetExhausted = true;
                    break;
                  }
                }
              }
            }
            if (poolIdx.n >= dataLen) {
              poolIdx.d = true;
              poolIdx.ci();
              if (prevIndexedCount > 0) {
                substringFallbackPools.push({ data, bucket, limit: prevIndexedCount });
              }
            } else {
              poolIdx.si();
            }
          }
        }

        // Fallback for mid-word substring matches only when prefix buckets yield no exact match and very few prefix matches
        if (tier1.length === 0 && tier2.length < 5 && substringFallbackPools.length > 0) {
          const tSubStart = nowMs();
          let subChecked = 0;
          let subTimedOut = false;
          for (let p = 0; p < substringFallbackPools.length && !subTimedOut; p++) {
            const { data, bucket, limit } = substringFallbackPools[p];
            const seenInBucket = bucket ? new Set(bucket) : null;
            for (let i = 0; i < limit; i++) {
              if ((subChecked & 1023) === 0 && subChecked > 0 && nowMs() - tSubStart > 4) {
                subTimedOut = true;
                break;
              }
              subChecked++;
              const item = data[i];
              if (seenInBucket && seenInBucket.has(item)) continue;
              if (item && typeof item === 'object' && item._fi) {
                if (
                  item._nc.includes(normQ) ||
                  (item._a && item._a.some((al) => al.norm.includes(normQ)))
                ) {
                  evaluateItem(item, i);
                }
              } else {
                evaluateItem(item, i);
              }
            }
          }
        }
      } else {
        for (let p = 0; p < activePools.length; p++) {
          const data = activePools[p];
          const dataLen = data.length;
          for (let i = 0; i < dataLen; i++) {
            evaluateItem(data[i], i);
          }
        }
      }

      const strictCount = tier1.length + tier2.length + tier3.length;
      if (
        normQ.length >= 4 &&
        strictCount < maxResults &&
        !(coldBudgetExhausted && strictCount > 0)
      ) {
        const matchedItemsSet = new Set([...tier1, ...tier2, ...tier3].map((x) => x.item));
        const maxDist = normQ.length >= 7 ? 2 : 1;
        const qLen = normQ.length;
        const qHasSpace = normQ.includes(' ');
        const fuzzyBudgetMs =
          strictCount === 0
            ? coldBudgetExhausted
              ? Math.max(1, 8 - (nowMs() - tColdStart))
              : 10
            : 2;
        const tFuzzyStart = nowMs();
        let fuzzyChecked = 0;
        let fuzzyTimedOut = false;

        const evalFuzzyItem = (item, rank) => {
          if (!item || matchedItemsSet.has(item)) return;
          if (typeof item === 'object' && !item._fi) item = indexItem(item, rank);
          const isObj = typeof item === 'object';
          const rawLabel = isObj ? item._rl : getItemLabel(item);
          const normCleanLabel = isObj ? item._nc : normalizeStr(rawLabel);
          const words = isObj ? item._w : normCleanLabel ? normCleanLabel.split(' ') : [];
          const aliases = isObj ? item._a : null;

          let bestDist = maxDist + 1;
          let matchedAlias = null;
          const tryWord = (s, aliasRaw) => {
            if (Math.abs(s.length - qLen) > maxDist) return;
            const d = boundedDamerauLevenshtein(normQ, s, maxDist);
            if (d < bestDist) {
              bestDist = d;
              if (aliasRaw !== undefined) matchedAlias = aliasRaw;
            }
          };
          const tryWords = (listW, aliasRaw) => {
            if (qHasSpace || bestDist <= 1 || !listW) return;
            for (let w = 0; w < listW.length && bestDist > 1; w++) tryWord(listW[w], aliasRaw);
          };

          tryWord(normCleanLabel);
          tryWords(words);
          if (bestDist > 1 && aliases) {
            for (let j = 0; j < aliases.length && bestDist > 1; j++) {
              const al = aliases[j];
              tryWord(al.norm, al.raw);
              tryWords(al.words, al.raw);
            }
          }

          if (bestDist <= maxDist) {
            matchedItemsSet.add(item);
            tier4.push({
              item,
              ed: bestDist,
              v: isObj ? item._v : 0,
              n: normCleanLabel.length,
              r: isObj && typeof item._r === 'number' ? item._r : rank,
              nl: normCleanLabel,
              l: rawLabel,
              ma: matchedAlias,
            });
          }
        };

        const timedOut = () =>
          (fuzzyChecked & 255) === 0 &&
          fuzzyChecked > 0 &&
          nowMs() - tFuzzyStart > fuzzyBudgetMs &&
          (fuzzyTimedOut = true);

        for (let p = 0; p < activePools.length && !fuzzyTimedOut; p++) {
          const data = activePools[p];
          const poolIdx = useBucketIndex ? getPoolIndex(data) : null;
          const scanLimit = poolIdx && !poolIdx.d && strictCount > 0 ? poolIdx.n : data.length;
          const bucketSeen = new Set();
          const bucket = poolIdx?.b.size ? poolIdx.b.get(normQ.slice(0, 2)) : null;
          if (bucket) {
            for (let i = 0; i < bucket.length && !timedOut(); i++) {
              fuzzyChecked++;
              const it = bucket[i];
              bucketSeen.add(it);
              evalFuzzyItem(it, it._r);
            }
          }
          for (let i = 0; i < scanLimit && !fuzzyTimedOut && !timedOut(); i++) {
            fuzzyChecked++;
            const item = data[i];
            if (!bucketSeen.has(item)) evalFuzzyItem(item, i);
          }
        }
      }

      const sortFn = (a, b) => {
        if (b.v !== a.v) return b.v - a.v;
        if (a.n !== b.n) return a.n - b.n;
        if (a.r !== b.r) return a.r - b.r;
        return a.nl < b.nl ? -1 : a.nl > b.nl ? 1 : 0;
      };

      tier1.sort(sortFn);
      tier2.sort(sortFn);
      if (tier1.length + tier2.length < maxResults * 2) {
        tier3.sort(sortFn);
      }
      if (tier4.length > 0) {
        tier4.sort((a, b) => (a.ed !== b.ed ? a.ed - b.ed : sortFn(a, b)));
      }

      const rawCandidates = [...tier1, ...tier2, ...tier3, ...tier4];
      const candidateLimit = Math.min(rawCandidates.length, maxResults * 3);

      // Deduplicate top candidates by canonical player_id / club_id first (preserving distinct homonyms),
      // falling back to normalized name + canonical nationality + role bucket for legacy entries without IDs.
      const uniqueResults = [];
      const seenKeys = new Map();
      for (let i = 0; i < candidateLimit; i++) {
        const r = rawCandidates[i];
        const norm = r.nl || normalizeStr(r.l);
        let dedupeKey = norm;
        if (r.item && typeof r.item === 'object') {
          const pid =
            r.item.player_id !== undefined && r.item.player_id !== null && r.item.player_id !== ''
              ? String(r.item.player_id)
              : null;
          const cid =
            r.item.club_id !== undefined && r.item.club_id !== null && r.item.club_id !== ''
              ? String(r.item.club_id)
              : null;
          if (pid !== null) {
            dedupeKey = `pid:${pid}`;
          } else if (cid !== null) {
            dedupeKey = `cid:${cid}`;
          } else {
            const natKey =
              r.item._ck !== undefined
                ? r.item._ck
                : normalizeStr(
                    canonicalizeCountry(
                      r.item.Nationality ||
                        r.item.nationality ||
                        r.item.country ||
                        r.item.country_of_citizenship ||
                        ''
                    )
                  );
            if (natKey) {
              const rawPos = String(r.item.Position || r.item.position || '')
                .trim()
                .toLowerCase();
              const roleBucket = rawPos === 'goalkeeper' ? 'gk' : 'outfield';
              dedupeKey = `${norm}|${natKey}|${roleBucket}`;
            } else if (r.item.id) {
              dedupeKey = `${norm}|${r.item.id}`;
            }
          }
        }
        if (!seenKeys.has(dedupeKey)) {
          seenKeys.set(dedupeKey, r);
          uniqueResults.push(r);
          if (uniqueResults.length >= maxResults) break;
        } else {
          const existing = seenKeys.get(dedupeKey);
          if (
            r.v > existing.v ||
            (r.v === existing.v &&
              // eslint-disable-next-line no-control-regex
              /[^\x00-\x7F]/.test(r.l) &&
              // eslint-disable-next-line no-control-regex
              !/[^\x00-\x7F]/.test(existing.l))
          ) {
            const idx = uniqueResults.indexOf(existing);
            if (idx !== -1) {
              uniqueResults[idx] = r;
              seenKeys.set(dedupeKey, r);
            }
          }
        }
      }

      return uniqueResults.map((r) => {
        if (r.item && typeof r.item === 'object') {
          r.item._matchedAlias = r.ma;
        }
        return r.item;
      });
    }

    function appendHighlightedLabel(labelEl, text, query) {
      const normQ = normalizeStr(query);
      if (!normQ || typeof document.createTextNode !== 'function') {
        labelEl.textContent = text;
        return;
      }

      // Build normalized string with original character index map for accent-insensitive highlighting
      let normText = '';
      const origStart = [];
      const origEnd = [];
      let prevSpace = true;

      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        let chunk = '';
        if (c >= 65 && c <= 90) {
          chunk = String.fromCharCode(c + 32);
          prevSpace = false;
        } else if (c === 32 || c === 9 || c === 45 || c === 46 || c === 95 || c === 39) {
          if (!prevSpace) {
            chunk = ' ';
            prevSpace = true;
          }
        } else if (c > 127) {
          chunk =
            FAST_DIACRITIC_MAP[text[i]] ||
            text[i]
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .toLowerCase();
          if (chunk) prevSpace = false;
        } else {
          chunk = text[i];
          prevSpace = false;
        }

        for (let k = 0; k < chunk.length; k++) {
          normText += chunk[k];
          origStart.push(i);
          origEnd.push(i + 1);
        }
      }

      const matchIdx = normText.indexOf(normQ);
      if (matchIdx === -1) {
        labelEl.textContent = text;
        return;
      }

      const startPos = origStart[matchIdx];
      const endPos = origEnd[matchIdx + normQ.length - 1];
      if (startPos > 0) {
        labelEl.appendChild(document.createTextNode(text.slice(0, startPos)));
      }
      const mark = $el('mark');
      mark.className = 'fa-match-highlight';
      mark.textContent = text.slice(startPos, endPos);
      labelEl.appendChild(mark);
      if (endPos < text.length) {
        labelEl.appendChild(document.createTextNode(text.slice(endPos)));
      }
    }

    function buildErrorRow(message, isFooter) {
      const row = $el('div');
      row.className = isFooter ? 'fa-dropdown-error-footer' : 'fa-dropdown-error';
      row.setAttribute('data-fa-dropdown-error', isFooter ? 'partial' : 'empty');

      const content = $el('div');
      content.className = 'fa-dropdown-error-content';

      const icon = $el('span');
      icon.className = 'fa-dropdown-error-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"/></svg>';
      content.appendChild(icon);

      const text = $el('span');
      text.className = 'fa-dropdown-error-text';
      text.textContent = message;
      content.appendChild(text);

      const retryBtn = $el('button');
      retryBtn.type = 'button';
      retryBtn.setAttribute('type', 'button');
      retryBtn.className = 'fa-dropdown-retry-btn';
      retryBtn.textContent = i18nText('catalog_retry', null, 'Retry');
      retryBtn.addEventListener('click', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        runQuery((input.value || '').trim() || lastQuery, { focusInput: true });
      });
      retryBtn.addEventListener('keydown', (e) => {
        if (!e) return;
        if (e.key === 'Escape') {
          e.preventDefault?.();
          closeList(false);
          input.focus();
        } else if (e.key === 'Tab' && !e.shiftKey) {
          closeList(false);
        }
      });

      row.appendChild(content);
      row.appendChild(retryBtn);
      return row;
    }

    function renderList(items, query, opts) {
      const fetchError = Boolean(opts && opts.fetchError);
      listboxEl.innerHTML = '';
      feedbackEl.innerHTML = '';
      activeIndex = -1;
      currentItems = items;
      removeAttr(input, 'aria-activedescendant');

      if (!items.length) {
        if (fetchError) {
          const errMsg = i18nText(
            isClubDropdown ? 'catalog_error_clubs' : 'catalog_error_players',
            null,
            `Could not load ${isClubDropdown ? 'club' : 'player'} list. Check your connection.`
          );
          listboxEl.classList.add('hidden');
          feedbackEl.appendChild(buildErrorRow(errMsg, false));
          feedbackEl.classList.remove('hidden');
          list.classList.remove('hidden');
          positionList();
          input.setAttribute('aria-expanded', 'false');
          announceStatus(errMsg);
          return;
        }
        closeList(false);
        if (input.value && input.value.trim()) {
          announceStatus(
            i18nText(
              isClubDropdown ? 'no_matches_club' : 'no_matches',
              null,
              `No matching ${isClubDropdown ? 'clubs' : 'players'} found`
            )
          );
        } else if (statusEl) {
          statusEl.textContent = '';
        }
        return;
      }

      const frag =
        typeof document.createDocumentFragment === 'function'
          ? document.createDocumentFragment()
          : null;
      const target = frag || listboxEl;
      const activeQuery = typeof query === 'string' ? query : (input.value || '').trim();

      const alreadyUsedLabel = i18nText(
        'badge_already_used',
        null,
        isSpanishLocale() ? 'Ya usado' : 'Already Used'
      );

      items.forEach((item, idx) => {
        const used = isItemUsed(item);
        const row = $el('div');
        row.className = used ? 'fa-dropdown-row fa-dropdown-row-used' : 'fa-dropdown-row';
        row.id = `${cfg.listId}-row-${idx}`;
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', 'false');
        if (used) {
          row.setAttribute('aria-disabled', 'true');
        }

        const itemLabel = getItemLabel(item);
        const label = $el('span');
        appendHighlightedLabel(label, itemLabel, activeQuery);
        row.appendChild(label);

        // Note: Secondary bracketed alias hints are suppressed for clean UI

        if (effectiveBadgeFn) {
          const badgeText = effectiveBadgeFn(item);
          const isAllAlias =
            item &&
            (/\(\s*all\s*\)$/i.test(itemLabel) ||
              (typeof item === 'object' &&
                (/\(\s*all\s*\)$/i.test(item.Name || item.name || item.player_name || '') ||
                  (!item.Position &&
                    !item.position &&
                    !item.Nationality &&
                    !item.nationality &&
                    !item.country &&
                    !item.country_of_citizenship))));
          if (badgeText && !isAllAlias) {
            const disambig =
              item && typeof item === 'object'
                ? String(item.Disambiguator || item.disambiguator || '').trim()
                : '';
            const fullBadgeText =
              disambig && !badgeText.toLowerCase().includes(disambig.toLowerCase())
                ? `${badgeText} · ${disambig}`
                : badgeText;
            const badge = $el('span');
            badge.className = 'fa-row-badge';
            badge.textContent = fullBadgeText;
            row.appendChild(badge);
          }
        }

        if (used) {
          const usedBadge = $el('span');
          usedBadge.className = 'fa-row-badge fa-row-badge-used';
          usedBadge.textContent = alreadyUsedLabel;
          row.appendChild(usedBadge);
        }

        if (!used) {
          row.addEventListener('click', () => select(item));
        }
        target.appendChild(row);
      });

      if (frag) {
        listboxEl.appendChild(frag);
      }
      listboxEl.classList.remove('hidden');

      const partialMsg = fetchError
        ? i18nText('catalog_partial_offline', null, 'Offline — showing cached results.')
        : '';
      if (fetchError) {
        feedbackEl.appendChild(buildErrorRow(partialMsg, true));
        feedbackEl.classList.remove('hidden');
      } else {
        feedbackEl.classList.add('hidden');
      }

      const wasHidden = list.classList.contains('hidden');
      list.classList.remove('hidden');
      if (wasHidden && allowAutoScroll) {
        ensureInputVisible();
        allowAutoScroll = false;
      }
      positionList();
      input.setAttribute('aria-expanded', 'true');
      const countMsg =
        items.length === 1
          ? i18nText('results_available_one', null, '1 result available')
          : i18nText(
              'results_available_many',
              { count: items.length },
              `${items.length} results available`
            );
      announceStatus(fetchError ? `${countMsg}. ${partialMsg}` : countMsg);
    }

    function highlight(idx) {
      currentItems.forEach((_, i) => {
        const row = $id(`${cfg.listId}-row-${i}`);
        if (!row) return;
        const isActive = i === idx;
        row.classList.toggle('fa-active', isActive);
        row.setAttribute('aria-selected', isActive ? 'true' : 'false');
        if (isActive) row.scrollIntoView({ block: 'nearest' });
      });
      if (idx >= 0 && idx < currentItems.length) {
        input.setAttribute('aria-activedescendant', `${cfg.listId}-row-${idx}`);
      } else {
        removeAttr(input, 'aria-activedescendant');
      }
    }

    function select(item) {
      selectedItem = item;
      lastFetchError = false;
      input.value = getItemLabel(item);
      closeList(false);
      if (statusEl) statusEl.textContent = '';
      $id('error-message')?.classList.add('hidden');
      if (!cfg.keepFocusOnSelect && isCoarsePointerDevice()) input.blur?.();
      else input.focus?.();
      cfg.onSelect?.(item);
    }

    // Public method — call after programmatic value set to reset selection
    this.clearSelection = () => {
      selectedItem = null;
    };

    // Public method — returns the currently selected item (null if none)
    this.getSelected = () => selectedItem;

    // Public method — returns whether the latest catalog fetch failed
    this.hasFetchError = () => lastFetchError;

    // Public method — report submit error (fetch error or fallback) and clear stale selection
    this.reportSubmitError = (opts) =>
      reportCatalogError(
        this,
        Object.assign({ entity: isClubDropdown ? 'clubs' : 'players' }, opts)
      );

    // Public method — update dataset
    this.setData = (newData) => {
      cfg.data = newData;
      rebuildIndex();
    };

    // Public method — clear the input & selection
    this.reset = () => {
      input.value = '';
      selectedItem = null;
      lastFetchError = false;
      lastQuery = '';
      closeList(true);
      if (statusEl) statusEl.textContent = '';
    };

    function runQuery(rawQ, opts) {
      clearTimeout(loadingTimer);
      const q = String(rawQ || '').trim();
      lastQuery = q;
      const mySeq = ++requestSeq;

      if (!q || q.length < getMinQueryLength()) {
        lastFetchError = false;
        closeList(true);
        if (statusEl) statusEl.textContent = '';
        return Promise.resolve([]);
      }
      if (!catalogType) {
        lastFetchError = false;
        activeRenderPools = [cfg.data];
        activeRenderQuery = q;
        const matches = searchAndRankPools(activeRenderPools, q).slice(0, maxResults);
        renderList(matches, q, { fetchError: false });
        return Promise.resolve(matches);
      }

      const cached = FootyCatalog.getCachedForQuery(catalogType, q);
      if (cached !== null) {
        lastFetchError = false;
        activeRenderPools = [cfg.data, cached];
        activeRenderQuery = q;
        const matches = searchAndRankPools(activeRenderPools, q).slice(0, maxResults);
        renderList(matches, q, { fetchError: false });
        return Promise.resolve(matches);
      }

      // Subtle loading indicator only if fetch takes >120ms
      loadingTimer = setTimeout(() => {
        if (mySeq === requestSeq && input.value.trim() === q) {
          showLoading();
        }
      }, 120);

      const fetchPromise = FootyCatalog.loadQueryResult(catalogType, q);

      const finishFetch = (failed, poolSource) => {
        clearTimeout(loadingTimer);
        if (mySeq !== requestSeq || input.value.trim() !== q) return null;
        lastFetchError = failed;
        activeRenderPools = [cfg.data, poolSource];
        activeRenderQuery = q;
        const matches = searchAndRankPools(activeRenderPools, q).slice(0, maxResults);
        renderList(matches, q, { fetchError: failed });
        if (opts?.focusInput) input.focus();
        return matches;
      };

      return fetchPromise
        .then((res) => {
          const failed = !(res && res.ok);
          return finishFetch(failed, failed ? FootyCatalog.getLoadedItems(catalogType) : res.items);
        })
        .catch(() => finishFetch(true, FootyCatalog.getLoadedItems(catalogType)));
    }

    // Public method — retry fetching the active or most recent query without clearing input
    this.retryLastQuery = (opts) => {
      clearTimeout(debounceTimer);
      const q = (input.value || '').trim() || lastQuery;
      if (!q) return Promise.resolve([]);
      return runQuery(q, opts);
    };

    // Debounce helper
    let debounceTimer = null;
    input.addEventListener('input', () => {
      clearTimeout(debounceTimer);
      clearTimeout(loadingTimer);
      selectedItem = null; // typing invalidates a previous selection
      ++requestSeq; // invalidate any in-flight request immediately
      debounceTimer = setTimeout(
        () => {
          runQuery(input.value);
        },
        catalogType ? 20 : 80
      );
    });

    input.addEventListener('keydown', (e) => {
      if (list.classList.contains('hidden')) {
        // No dropdown open — Enter submits directly
        return;
      }
      if (!currentItems.length) {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeList(false);
        }
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const start = activeIndex < 0 ? 0 : (activeIndex + 1) % currentItems.length;
        activeIndex = findNextSelectableIndex(start, 1);
        highlight(activeIndex);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const start =
          activeIndex < 0
            ? currentItems.length - 1
            : (activeIndex - 1 + currentItems.length) % currentItems.length;
        activeIndex = findNextSelectableIndex(start, -1);
        highlight(activeIndex);
      } else if (e.key === 'Enter') {
        const targetIdx =
          activeIndex >= 0 && !isItemUsed(currentItems[activeIndex])
            ? activeIndex
            : findFirstSelectableIndex();
        e.preventDefault();
        if (e.stopImmediatePropagation) e.stopImmediatePropagation();
        if (targetIdx >= 0) {
          select(currentItems[targetIdx]);
        }
      } else if (e.key === 'Tab') {
        if (!lastFetchError) {
          closeList(false);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeList(false);
      }
    });

    // Public method — get active highlighted index (-1 if none)
    this.getActiveIndex = () => activeIndex;

    // Public method — select highlighted item, or fall back to top selectable result
    this.selectHighlightedOrTop = () => {
      if (!currentItems.length) return null;
      const targetIdx =
        activeIndex >= 0 && !isItemUsed(currentItems[activeIndex])
          ? activeIndex
          : findFirstSelectableIndex();
      if (targetIdx < 0) return null;
      const item = currentItems[targetIdx];
      select(item);
      return item;
    };

    // Public method — reposition dropdown within the current visual viewport
    this.positionList = positionList;

    // Public method — resolve top matching item for a query string (sync, uses local + cached shards)
    this.getTopMatch = (query) => {
      const q = (query || input.value || '').trim();
      if (!q) return null;
      const pools = catalogType
        ? [
            cfg.data,
            FootyCatalog.getCachedForQuery(catalogType, q) ||
              FootyCatalog.getLoadedItems(catalogType),
          ]
        : [cfg.data];
      const matches = searchAndRankPools(pools, q);
      return matches.length > 0 ? matches[0] : null;
    };

    // Public method — async match resolver for form submission (fetches shard if needed)
    this.resolveMatch = async (query, opts) => {
      const q = (query || input.value || '').trim();
      if (!q) {
        lastFetchError = false;
        return null;
      }
      const exactOnly = Boolean(opts && opts.exactOnly);
      const matchFn = catalogType === 'clubs' ? isClubMatch : isPlayerMatch;

      if (selectedItem && matchFn(selectedItem, q)) {
        lastFetchError = false;
        return selectedItem;
      }

      const local = Array.isArray(cfg.data) ? cfg.data : [];
      const normQ = normalizeStr(q);
      const findExact = (arr) => {
        for (let i = 0; i < arr.length; i++) {
          const it = arr[i];
          if (it && normalizeStr(getItemLabel(it)) === normQ) return it;
        }
        for (let i = 0; i < arr.length; i++) {
          const it = arr[i];
          if (it && matchFn(it, q)) return it;
        }
        return null;
      };

      const localExact = findExact(local);
      if (localExact) {
        lastFetchError = false;
        return localExact;
      }

      let remoteSource = null;
      if (catalogType) {
        const cached = FootyCatalog.getCachedForQuery(catalogType, q);
        if (cached !== null) {
          lastFetchError = false;
          remoteSource = cached;
        } else {
          const res = await FootyCatalog.loadQueryResult(catalogType, q);
          const failed = !(res && res.ok);
          lastFetchError = failed;
          remoteSource = failed ? FootyCatalog.getLoadedItems(catalogType) : res.items;
        }
        if (Array.isArray(remoteSource) && remoteSource.length > 0) {
          const remoteExact = findExact(remoteSource);
          if (remoteExact) return remoteExact;
        }
      } else {
        lastFetchError = false;
      }

      if (exactOnly) return null;
      const ranked = searchAndRankPools(remoteSource ? [local, remoteSource] : [local], q);
      return ranked.length > 0 ? ranked[0] : null;
    };

    // Public method — get current matching items
    this.getCurrentItems = () => currentItems;

    input.addEventListener('focus', () => {
      inputFocused = true;
      allowAutoScroll = true;
      [, , lastVvHeight, wasKeyboardOpen] = readVv();
      ensureInputVisible();
    });

    input.addEventListener('blur', () => {
      inputFocused = false;
      allowAutoScroll = false;
    });

    const handleViewportScroll = () => {
      if (!list.classList.contains('hidden')) positionList();
    };
    const handleViewportResize = () => {
      const [, , vvH, kb] = readVv();
      if (inputFocused && kb && (!wasKeyboardOpen || vvH < lastVvHeight - 20)) {
        ensureInputVisible();
      }
      wasKeyboardOpen = kb;
      lastVvHeight = vvH;
      handleViewportScroll();
    };
    const vv = typeof window !== 'undefined' && window.visualViewport;
    if (vv?.addEventListener) {
      vv.addEventListener('resize', handleViewportResize);
      vv.addEventListener('scroll', handleViewportScroll);
    } else {
      window?.addEventListener?.('resize', handleViewportResize);
    }
    window?.addEventListener?.('scroll', handleViewportScroll, { passive: true });

    document.addEventListener('click', (e) => {
      if (!input.contains?.(e.target) && !list.contains?.(e.target)) closeList(false);
    });
  }

  function reportCatalogError(dropdown, opts = {}) {
    const isFetchErr = Boolean(
      dropdown && typeof dropdown.hasFetchError === 'function' && dropdown.hasFetchError()
    );
    const errEl =
      typeof opts.errorEl === 'string' ? $id(opts.errorEl) : opts.errorEl || $id('error-message');
    if (errEl && errEl.dataset && !errEl.dataset.defaultMsg && errEl.textContent) {
      errEl.dataset.defaultMsg = errEl.textContent.trim();
    }
    const isClub = opts.entity === 'clubs' || opts.entity === 'club';
    let msg;
    if (isFetchErr) {
      const key = isClub ? 'catalog_submit_error_clubs' : 'catalog_submit_error_players';
      const fallback = isSpanishLocale()
        ? isClub
          ? 'No se pudo verificar el club — problema de conexión. Comprueba tu conexión e inténtalo de nuevo.'
          : 'No se pudo verificar el jugador — problema de conexión. Comprueba tu conexión e inténtalo de nuevo.'
        : isClub
          ? 'Could not verify club — connection issue. Check your connection and try again.'
          : 'Could not verify player — connection issue. Check your connection and try again.';
      msg = _tKey(key, fallback);
    } else {
      msg = opts.fallbackMsg || errEl?.dataset?.defaultMsg || '';
    }
    showGuessError(msg, errEl);
    if (
      opts.clearSelection !== false &&
      dropdown &&
      typeof dropdown.clearSelection === 'function'
    ) {
      dropdown.clearSelection();
    }
    return isFetchErr;
  }

  // ── Module: src/footy-ui/js/lives.js ──
  // Animated life counter with ARIA live announcements

  // ────────────────────────────────────────────────────────
  // 2. FootyLives — Life counter with animation
  // ────────────────────────────────────────────────────────
  /**
   * @param {object} cfg
   * @param {string}   cfg.counterId  — ID of the <span> showing the number
   * @param {string}   cfg.heartId    — ID of the heart icon element (optional)
   * @param {number}   cfg.initial    — Starting lives
   * @param {Function} [cfg.onDead]   — Called when lives reach 0
   * @param {Function} [cfg.onChange] — Called whenever lives change (newVal)
   */
  function FootyLives(cfg, onDeadCb) {
    const options =
      typeof cfg === 'number'
        ? { initial: cfg, counterId: 'lives-counter', heartId: 'fa-heart-icon', onDead: onDeadCb }
        : cfg || {};
    const initialLives = options.initial !== undefined ? options.initial : 5;
    let lives = initialLives;
    const counterEl = options.counterId ? $id(options.counterId) : $id('lives-counter');
    const heartEl = options.heartId ? $id(options.heartId) : null;
    const addBtn = options.addBtnId ? $id(options.addBtnId) : null;
    const maxForAdd = options.maxLivesForAdd !== undefined ? options.maxLivesForAdd : initialLives;

    const isOver = () => typeof options.isGameOver === 'function' && Boolean(options.isGameOver());

    function syncAddBtn() {
      if (!addBtn?.classList) return;
      addBtn.classList.toggle('hidden', isOver() || lives <= 0 || lives >= maxForAdd);
    }

    function announceLivesCount(count) {
      const isEs = isSpanishLocale();
      const msg =
        count <= 0
          ? _tKey('a11y_lives_none', isEs ? 'No quedan vidas' : 'No lives remaining')
          : count === 1
            ? _tKey('a11y_lives_remaining_one', isEs ? 'Queda 1 vida' : '1 life remaining')
            : _tKey(
                'a11y_lives_remaining_many',
                isEs ? `Quedan ${count} vidas` : `${count} lives remaining`,
                { count }
              );
      FootyAnnouncer.announce(msg, 'polite');
    }

    function update(prevLives, updateOpts) {
      if (counterEl) counterEl.textContent = lives;

      // Pulse animation on the heart
      const target = heartEl || counterEl?.closest('[data-fa-heart]');
      if (target) {
        target.classList.remove('fa-heart-pulse');
        // Force reflow to restart animation
        void target.offsetWidth;
        target.classList.add('fa-heart-pulse');
      }

      if (updateOpts && updateOpts.announce && lives !== prevLives) {
        announceLivesCount(lives);
      }

      if (options.onChange) options.onChange(lives);
      if (lives <= 0 && options.onDead) options.onDead();
      syncAddBtn();
    }

    this.get = () => lives;
    this.set = (n, opts = {}) => {
      const prev = lives;
      lives = n;
      update(prev, { announce: !opts?.silent });
    };
    this.add = (n = 1, reason = 'bonus', opts = {}) => {
      const before = lives;
      lives += n;
      // Skip duplicate FootyLives announcement when toast() announces the bonus life or VAR announces the overrule
      update(before, { announce: false });
      trackEvent('extra_life', {
        lives: lives,
        extraDetails: `before: ${before} | after: ${lives} | added: ${n} | reason: ${reason}`,
      });
      if (!opts?.silent && reason !== 'var' && reason !== 'var_overrule') {
        const toastMsg = _tKey(
          'toast_life_added',
          isSpanishLocale() ? '¡+1 Vida! ❤️' : '+1 Life! ❤️'
        );
        toast(toastMsg, 'success');
      }
    };
    this.lose = (n = 1) => {
      const prev = lives;
      lives = Math.max(0, lives - n);
      update(prev, { announce: true });
    };
    this.loseLife = this.lose;
    this.isDead = () => lives <= 0;
    this.syncAddBtn = syncAddBtn;

    if (addBtn?.addEventListener) {
      addBtn.addEventListener('click', () => {
        if (isOver() || lives >= maxForAdd) return;
        this.add();
        if (typeof options.onAddLife === 'function') options.onAddLife();
      });
    }

    // Render initial value
    if (counterEl) counterEl.textContent = lives;
    syncAddBtn();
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
   * @param {{ dailyOnly?: boolean, persistentPack?: boolean }} [opts]
   */
  function FootyStorage(gameId, opts) {
    const isDailyOnly = Boolean(opts?.dailyOnly);
    const activeLeague =
      !isDailyOnly && typeof window !== 'undefined' && window.FootyLeagueMode?.active;
    const resolverScopedId = !isDailyOnly && storageScopeResolver?.(gameId);
    const isNativeLeagueScoped = Boolean(activeLeague?.gameId === gameId && activeLeague.slug);
    const scopedGameId =
      resolverScopedId ||
      (isNativeLeagueScoped
        ? activeLeague.storageGameId || `${gameId}_league_${activeLeague.slug}`
        : gameId);
    const isLeagueScoped =
      isNativeLeagueScoped || Boolean(scopedGameId && String(scopedGameId).includes('_league_'));
    const isPersistentPack =
      opts && 'persistentPack' in opts ? Boolean(opts.persistentPack) : isLeagueScoped;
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
      return { ...d, history: { ...d.history } };
    }

    function normalizeMain(p = {}) {
      return {
        played: p.played || 0,
        won: p.won || 0,
        streak: p.streak || 0,
        bestStreak: p.bestStreak || 0,
        lastPlayedDate: p.lastPlayedDate || null,
        lastPuzzleNum: p.lastPuzzleNum ?? null,
        history: { ...p.history },
      };
    }

    function load() {
      try {
        const raw = localStorage.getItem(KEY);
        if (cachedMainData !== null && raw === cachedMainRaw) {
          return cloneMainData(cachedMainData);
        }
        if (raw) {
          const normalized = normalizeMain(JSON.parse(raw));
          cachedMainRaw = raw;
          cachedMainData = normalized;
          return cloneMainData(normalized);
        }
        cachedMainRaw = raw;
        cachedMainData = null;
      } catch (_) {
        invalidateMainCache();
      }
      return normalizeMain();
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
      const parse = (s) => {
        const m = typeof s === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
        return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
      };
      const fromMs = parse(fromDateStr);
      const toMs = parse(toDateStr);
      return fromMs !== null && toMs !== null ? Math.round((toMs - fromMs) / 86400000) : null;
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
      return d.lastPlayedDate === todayStr() || Boolean(resolveTodayResult(d));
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

    function writeRawInProgress(payload) {
      invalidateInProgressCache();
      try {
        const serialized = payload ? JSON.stringify(payload) : null;
        if (serialized) localStorage.setItem(INPROGRESS_KEY, serialized);
        else localStorage.removeItem(INPROGRESS_KEY);
        cachedInProgressRaw = serialized;
        cachedInProgressData = payload || null;
      } catch (_) {
        invalidateInProgressCache();
      }
    }

    function getActiveInProgress() {
      const data = isPersistentPack
        ? Object.values(loadInProgressMap(false)).find((e) => e?.state)
        : loadInProgressData();
      return data?.state && (isPersistentPack || data.date === todayStr()) ? data : null;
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
      const data = getActiveInProgress();
      return data
        ? { status: 'in_progress', state: data.state, puzzleNum: data.puzzleNum }
        : { status: 'unplayed' };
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
      if (res && !archiveMode && !isPersistentPack && res.date !== todayStr()) {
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
    const PACK_INPROGRESS_MAX_ENTRIES = 50;
    let lastMapWriteTs = 0;

    function loadInProgressMap(archiveMode) {
      try {
        const parsed = archiveMode
          ? JSON.parse(localStorage.getItem(`${INPROGRESS_KEY}_bit`) || 'null')
          : loadInProgressData();
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        if (!archiveMode && parsed.puzzleNum != null && parsed.state) {
          return {
            [String(parsed.puzzleNum)]: {
              puzzleNum: Number(parsed.puzzleNum),
              date: parsed.date || todayStr(),
              updatedAt: Date.parse(parsed.date) || 0,
              state: parsed.state,
            },
          };
        }
        return { ...parsed };
      } catch (_) {
        return {};
      }
    }

    function saveInProgressMap(map, archiveMode) {
      const nonEmpty = map && Object.keys(map).length ? map : null;
      if (!archiveMode) {
        writeRawInProgress(nonEmpty);
        return;
      }
      try {
        const key = `${INPROGRESS_KEY}_bit`;
        if (nonEmpty) localStorage.setItem(key, JSON.stringify(nonEmpty));
        else localStorage.removeItem(key);
      } catch (_) {}
    }

    function pruneInProgressMap(map, archiveMode) {
      const today = todayStr();
      const maxEntries = archiveMode ? ARCHIVE_INPROGRESS_MAX_ENTRIES : PACK_INPROGRESS_MAX_ENTRIES;
      const validEntries = [];
      for (const k of Object.keys(map || {})) {
        const entry = map[k];
        if (!entry || typeof entry !== 'object' || !entry.state) continue;
        if (archiveMode) {
          const daysOld = utcDayDiff(entry.date, today);
          if (daysOld === null || daysOld > ARCHIVE_INPROGRESS_MAX_AGE_DAYS) continue;
        }
        const sortTs =
          typeof entry.updatedAt === 'number' && !Number.isNaN(entry.updatedAt)
            ? entry.updatedAt
            : Date.parse(entry.date) || 0;
        validEntries.push({ key: k, entry, sortTs });
      }
      validEntries.sort((a, b) => b.sortTs - a.sortTs);
      const pruned = {};
      for (const item of validEntries.slice(0, maxEntries)) {
        pruned[item.key] = item.entry;
      }
      return pruned;
    }

    /** Clear any mid-game in-progress state */
    this.clearInProgress = (puzzleNum, isBackInTime = false) => {
      const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
      if (archiveMode || isPersistentPack) {
        if (puzzleNum == null) return;
        const map = loadInProgressMap(archiveMode);
        const key = String(puzzleNum);
        if (Object.prototype.hasOwnProperty.call(map, key)) {
          delete map[key];
          saveInProgressMap(map, archiveMode);
        }
        return;
      }
      writeRawInProgress(null);
    };

    /** Save mid-game in-progress state for today's puzzle or a Back-in-Time archive puzzle */
    this.saveInProgress = (puzzleNum, state, isBackInTime = false) => {
      const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
      if (this.hasPlayedPuzzle(puzzleNum, archiveMode)) return;
      if (archiveMode || isPersistentPack) {
        if (puzzleNum == null) return;
        try {
          const map = loadInProgressMap(archiveMode);
          const nowTs = Math.max(Date.now(), lastMapWriteTs + 1);
          lastMapWriteTs = nowTs;
          map[String(puzzleNum)] = {
            puzzleNum: Number(puzzleNum),
            date: todayStr(),
            updatedAt: nowTs,
            state,
          };
          saveInProgressMap(pruneInProgressMap(map, archiveMode), archiveMode);
        } catch (_) {}
        return;
      }
      writeRawInProgress({ puzzleNum: Number(puzzleNum), date: todayStr(), state });
    };

    /** Retrieve in-progress state for current or archive puzzle, discarding if stale/mismatched */
    this.getInProgress = (puzzleNum, isBackInTime = false) => {
      const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
      if (this.hasPlayedPuzzle(puzzleNum, archiveMode)) return null;
      if (archiveMode || isPersistentPack) {
        if (puzzleNum == null) return null;
        const map = loadInProgressMap(archiveMode);
        const key = String(puzzleNum);
        const entry = map[key];
        if (!entry || typeof entry !== 'object') return null;
        if (archiveMode) {
          const daysOld = utcDayDiff(entry.date, todayStr());
          if (daysOld === null || daysOld > ARCHIVE_INPROGRESS_MAX_AGE_DAYS) {
            delete map[key];
            saveInProgressMap(map, true);
            return null;
          }
        }
        return entry.state || null;
      }
      const data = loadInProgressData();
      if (!data) return null;
      if (data.date !== todayStr() || Number(data.puzzleNum) !== Number(puzzleNum)) {
        // Stale or different day / different puzzle -> clean up to prevent spoilers
        this.clearInProgress();
        return null;
      }
      return data.state || null;
    };

    /** Returns true if there is an active mid-game in-progress session for today */
    this.hasInProgressToday = () => !this.hasPlayedToday() && Boolean(getActiveInProgress());

    /** Returns comprehensive today status: 'won' | 'partial' | 'loss' | 'in_progress' | 'unplayed' */
    this.getTodayStatus = () => resolveTodayStatus(load());

    const withActiveStreak = (d) => ({ ...d, streak: getActiveStreak(d) });

    /** Returns today's status and full stats in a single storage read pass */
    this.getLobbyState = () => {
      const d = load();
      return { todayStatus: resolveTodayStatus(d), stats: withActiveStreak(d) };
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
      if (existing && (archiveMode || isPersistentPack || existing.date === today)) {
        return withActiveStreak(d);
      }
      const resolvedOutcome = outcome || (won ? 'win' : 'loss');
      const isPartial = resolvedOutcome === 'partial';

      if (!archiveMode) {
        const dayDiff = utcDayDiff(d.lastPlayedDate, today);
        const isConsecutiveDay = dayDiff === 1 || (isPersistentPack && dayDiff === 0);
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
        extra && typeof extra === 'object' && !Array.isArray(extra) ? { ...extra, ...base } : base;
      save(d);
      return withActiveStreak(d);
    };

    /** Get full stats object */
    this.getStats = () => withActiveStreak(load());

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
  function updateGtagConsent(status) {
    if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
      window.gtag('consent', 'update', {
        ad_storage: status,
        ad_user_data: status,
        ad_personalization: status,
        analytics_storage: status,
      });
    }
  }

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
        if (legacy === 'accepted' || legacy === 'declined') {
          const mapped = legacy === 'accepted' ? 'granted' : 'denied';
          localStorage.setItem(this.STORAGE_KEY, mapped);
          return mapped;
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

      updateGtagConsent(normalized);

      if (normalized === 'granted' && typeof trackEvent === 'function') {
        if (!runtimeState.hasTrackedPageView) {
          trackEvent('page_view');
        }
        flushPreConsentEvents();
        trackEvent('cookie_consent_decision', { consent_status: normalized });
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

      const prefix = isSpanishLocale() ? '/es' : '';
      const privacyPath = `${prefix}/privacy.html`;
      const termsPath = `${prefix}/terms.html`;
      const title = uiT('cookie_consent_title', 'COOKIE PREFERENCES');
      const msg = uiT('cookie_consent_msg', '');
      const privacyText = uiT('cookie_privacy_link', 'Privacy');
      const termsText = uiT('cookie_terms_link', 'Terms');
      const declineText = uiT('cookie_consent_decline', 'DECLINE');
      const acceptText = uiT('cookie_consent_accept', 'ACCEPT');

      banner.innerHTML =
        `<div class="fa-consent-content"><h2 id="fa-consent-title" tabindex="-1" class="sr-only">${title}</h2>` +
        `<div class="fa-consent-copy">${faIconSvg(ICON_COOKIE, 20, 'text-accent fa-consent-icon select-none shrink-0')}` +
        `<p class="fa-consent-text">${msg} <a href="${privacyPath}" class="text-accent underline hover:brightness-110 transition-colors">${privacyText}</a> ` +
        `<span class="text-white/30" aria-hidden="true">&middot;</span> ` +
        `<a href="${termsPath}" class="text-accent underline hover:brightness-110 transition-colors">${termsText}</a></p></div>` +
        `<div class="fa-consent-actions"><button id="fa-consent-decline" type="button" class="fa-consent-btn bg-surface-container-high border border-white/10 hover:border-white/20 text-on-surface-variant hover:text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer">${declineText}</button>` +
        `<button id="fa-consent-accept" type="button" class="fa-consent-btn bg-accent text-black font-bold uppercase tracking-wider rounded-xl text-xs hover:brightness-110 active:scale-95 transition-all shadow-lg shadow-accent/20 cursor-pointer">${acceptText}</button></div></div>`;

      document.body?.appendChild?.(banner);

      this._syncBannerMetrics(banner);
      const syncLive = () => {
        const liveBanner = $id('fa-cookie-consent-banner');
        if (liveBanner) this._syncBannerMetrics(liveBanner);
      };
      banner.addEventListener?.(
        'animationend',
        () => {
          if (!this._hideTimer && $id('fa-cookie-consent-banner') === banner) {
            this._syncBannerMetrics(banner);
          }
        },
        { once: true }
      );
      if (typeof window !== 'undefined') {
        window.requestAnimationFrame?.(syncLive);
        if (this._resizeHandler) {
          window.removeEventListener?.('resize', this._resizeHandler);
        }
        this._resizeHandler = syncLive;
        window.addEventListener?.('resize', syncLive);
      }

      $id('fa-consent-accept')?.addEventListener('click', () => this.setConsent('granted'));
      $id('fa-consent-decline')?.addEventListener('click', () => this.setConsent('denied'));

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
      updateGtagConsent(consent);
    }
    FootyConsent.bindSettingsTriggers();

    // Error tracking catcher (anonymous exception logging)
    if (typeof window !== 'undefined') {
      const logErr = (description, fatal) => {
        if (FootyConsent.getConsent() === 'granted' && window.gtag) {
          window.gtag('event', 'exception', { description, fatal });
        }
      };
      window.addEventListener('error', (e) =>
        logErr(`${e.message} at ${e.filename}:${e.lineno}`, true)
      );
      window.addEventListener('unhandledrejection', (e) =>
        logErr(`Unhandled Promise: ${e.reason ? e.reason.message || e.reason : 'unknown'}`, false)
      );
    }
  }

  // ── Module: src/footy-ui/js/analytics.js ──
  // Attribution, visitor/session tracking, analytics events, puzzle overrides, and language switcher

  const ATTRIBUTION_STORAGE_KEYS =
    'fa_url_source,fa_utm_medium,fa_utm_campaign,fa_utm_content,fa_utm_term'.split(',');

  const getSessionStorage = () => (typeof sessionStorage !== 'undefined' ? sessionStorage : null);

  function readAttributionStorage(key) {
    try {
      return getSessionStorage()?.getItem(key) || '';
    } catch (e) {}
    return '';
  }

  function writeAttributionStorage(key, value) {
    try {
      const s = getSessionStorage();
      if (s) value ? s.setItem(key, value) : s.removeItem(key);
    } catch (e) {}
  }

  function clearAttributionStorage() {
    try {
      const s = getSessionStorage();
      if (s) ATTRIBUTION_STORAGE_KEYS.forEach((key) => s.removeItem(key));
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
        const hit = 'gclid:google_ads,fbclid:facebook,ttclid:tiktok,twclid:twitter,msclkid:bing'
          .split(',')
          .map((p) => p.split(':'))
          .find(([k]) => params.get(k));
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
    return getOrCreateStorageId(getSessionStorage(), 'footy_session_id', 's_');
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

  const LEAGUE_SLUGS = new Set(
    'premier-league,la-liga,champions-league,serie-a,bundesliga,ligue-1,world-cup'.split(',')
  );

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
            window.FootyLeagueMode?.parseLeagueParams &&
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
    const numMatch = ($id('puzzle-badge')?.textContent || '').match(/#(\d+)/);
    if (numMatch) puzzleNum = parseInt(numMatch[1], 10);
    if (typeof window !== 'undefined') {
      puzzleNum =
        window.PUZZLE_NUMBER ?? (typeof PUZZLE_NUMBER !== 'undefined' ? PUZZLE_NUMBER : puzzleNum);
      puzzleId = window.PUZZLE_ID ?? (typeof PUZZLE_ID !== 'undefined' ? PUZZLE_ID : puzzleId);
    }
    if (!puzzleId) {
      puzzleId = puzzleNum;
    }
    const al = typeof window !== 'undefined' && window.FootyLeagueMode?.active;
    const leagueSlug =
      al?.slug && (!al.gameId || al.gameId === gameId) ? String(al.slug).trim().toLowerCase() : '';
    const isBackInTime = resolveIsBackInTime(path, gameId, puzzleNum);
    return { gameId, isBackInTime, locale, puzzleNum, puzzleId, league_id: leagueId, leagueSlug };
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
    'lobby_game_click,next_game_cta_click,all_done_hub_cta_click,league_next_puzzle_cta_click,league_hub_cta_click,archive_replay_click,game_suggestion_click,language_switch_click,content_cta_click,press_kit_download,outbound_social_click'.split(
      ','
    )
  );
  const PRE_CONSENT_QUEUE_MAX = 20;
  const preConsentQueue = [];
  let hasQueuedGameStart = false;

  function clearPreConsentEvents() {
    preConsentQueue.length = 0;
    hasQueuedGameStart = false;
  }

  function flushPreConsentEvents() {
    if (FootyConsent.getConsent() !== 'granted' || !preConsentQueue.length) return;
    const queued = preConsentQueue.splice(0, preConsentQueue.length);
    hasQueuedGameStart = false;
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
      if (consent === null && eventName !== 'page_view') {
        const isStart = eventName === 'game_start';
        if (isStart && (hasQueuedGameStart || runtimeState.hasTrackedGameStart)) return;
        if (preConsentQueue.length >= PRE_CONSENT_QUEUE_MAX) {
          if (!isStart && eventName !== 'game_end') return;
          const i = preConsentQueue.findIndex(
            (q) => q.eventName !== 'game_start' && q.eventName !== 'game_end'
          );
          if (i < 0) return;
          preConsentQueue.splice(i, 1);
        }
        preConsentQueue.push({
          eventName,
          params: params && typeof params === 'object' ? { ...params } : {},
          timestamp: new Date().toISOString(),
        });
        if (isStart) hasQueuedGameStart = true;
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
      for (const k of 'gameId,puzzleNum,puzzleId,contentPuzzleId,locale,isBackInTime,league_id'.split(
        ','
      )) {
        if (params[k] !== undefined) startParams[k] = params[k];
      }
      trackEvent('game_start', startParams, queuedTimestamp);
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
        for (const pair of 'step:step,target:target,isDuplicate:is_duplicate,hintType:hint_type,hintText:hint_text,utmMedium:utm_medium:1,utmCampaign:utm_campaign:1,utmContent:utm_content:1,utmTerm:utm_term:1,shareChannel:share_channel:1,shareUrl:share_url:1'.split(
          ','
        )) {
          const [pk, gk, truthy] = pair.split(':');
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
    const consent = FootyConsent.getConsent();
    if (consent === 'denied' || (consent === null && hasQueuedGameStart)) return;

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
  const getFeedbackPreviewNotice = (isEs) =>
    _tKey(
      'feedback_preview_notice',
      isEs
        ? 'Modo vista previa: los reportes solo se envían desde playmaker.best.'
        : 'Preview mode: reports are only sent to the live sheet from playmaker.best.'
    );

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
          ${faIconSvg(ICON_RATE_REVIEW, 18, 'shrink-0')}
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
      `<button id="fa-feedback-close" aria-label="${t('feedback_close_aria', 'Close')}" class="absolute top-4 right-4 text-on-surface-variant hover:text-white transition-colors" type="button">${faIconSvg(ICON_CLOSE, 22)}</button>` +
      `<h2 id="fa-feedback-title" class="font-headline text-2xl text-accent uppercase italic tracking-wide mb-2">${t('feedback_modal_title_puzzle', '')}</h2>` +
      `<div id="fa-feedback-context-pill" class="fa-feedback-context-pill hidden" aria-live="polite"></div>` +
      `<p id="fa-feedback-subtitle" class="text-on-surface-variant text-xs mb-4">${t('feedback_modal_subtitle', '')}</p>` +
      `<form id="fa-feedback-form" class="space-y-4 text-left">` +
      `<div><label for="fa-feedback-category" class="${lblCls}">${t('feedback_category_label', 'Category')}</label>` +
      `<select id="fa-feedback-category" class="fa-feedback-input" required>${cats.map(([v, k]) => `<option value="${v}">${t(k, v)}</option>`).join('')}</select></div>` +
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
        if (result?.skipped) {
          showFeedbackNotice(getFeedbackPreviewNotice(isEs));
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
    const previewNotice = getFeedbackPreviewNotice(isEs);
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
    gameEl?.addEventListener?.('change', refreshContextPill);
    puzzleEl?.addEventListener?.('input', refreshContextPill);
    guessEl?.addEventListener?.('input', refreshContextPill);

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
    const shareIconHtml = faIconSvg(
      ICON_IOS_SHARE,
      16,
      '',
      'display:inline-block;vertical-align:middle;color:#39ff14;'
    );
    const overlay = $el('div');
    overlay.id = 'fa-pwa-ios-modal';
    overlay.className = 'fa-pwa-ios-modal-overlay';
    overlay.innerHTML =
      `<div class="fa-pwa-ios-sheet"><div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">` +
      `<div style="display:flex; align-items:center; gap:10px;">${faIconSvg(ICON_INSTALL_MOBILE, 24, '', 'color:#39ff14;flex-shrink:0;')}` +
      `<h3 id="fa-pwa-ios-title" style="font-family:'Space Grotesk',system-ui,sans-serif; font-size:1.1rem; font-weight:700; margin:0;">${uiT('pwa_ios_title', 'Install Playmaker')}</h3></div>` +
      `<button id="fa-pwa-ios-close" type="button" class="fa-pwa-btn-close" aria-label="${uiT('pwa_close_label', 'Close')}">${faIconSvg(ICON_CLOSE, 18)}</button></div>` +
      `<p style="font-size:0.85rem; color:rgba(255,255,255,0.7); margin-bottom:16px;">${uiT('pwa_ios_desc', '')}</p>` +
      `<div class="fa-pwa-ios-step"><span class="fa-pwa-ios-step-num">1</span><span>${uiT('pwa_ios_step1_pre', '')} <strong>${uiT('pwa_ios_step1_share', 'Share')}</strong> ${uiT('pwa_ios_step1_post', { icon: shareIconHtml }, shareIconHtml)}</span></div>` +
      `<div class="fa-pwa-ios-step"><span class="fa-pwa-ios-step-num">2</span><span>${uiT('pwa_ios_step2_pre', '')} <strong>${uiT('pwa_ios_step2_add', '')}</strong> ${faIconSvg(ICON_ADD_BOX, 16, '', 'display:inline-block;vertical-align:middle;color:#39ff14;')}</span></div>` +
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
      `<div class="fa-pwa-actions"><button id="fa-pwa-btn-install" class="fa-pwa-btn-install" aria-label="${uiT('pwa_install_label', 'Install App')}">${faIconSvg(ICON_DOWNLOAD, 16)} ${uiT('pwa_install_btn', 'Install')}</button>` +
      `<button id="fa-pwa-btn-close" class="fa-pwa-btn-close" aria-label="${uiT('pwa_dismiss_label', 'Dismiss banner')}">${faIconSvg(ICON_CLOSE, 18)}</button></div></div>`;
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

  // ── Module: src/footy-ui/js/onboarding.js ──
  // Centralized Onboarding Controller & Visual How-To-Play Modal

  // ── Centralized Onboarding Controller & Visual Rules Registry ──
  const biPick = (v, es) => {
    const p = String(v ?? '').split('|');
    return p[es ? 1 : 0] ?? p[0];
  };
  const mkB = (en, es) => `**${en}.**|**${es}.**`;
  const mkVar = (n) => `**${n} lives.** **VAR** on.|**${n} vidas.** **VAR** activo.`;
  const mkMiss = (n) => `**${n} lives.** Misses open hints.|**${n} vidas.** Fallos abren pistas.`;
  const v5 = mkVar(5);
  const l5 = mkB('5 lives', '5 vidas');
  const tapH = (en, es) => `**Tap ${en}** for hints.|**Toca ${es}** para pistas.`;
  const kb = 'K. Benzema';
  const lf = 'L. Figo';
  const rm = 'Real Madrid';
  const fcb = 'FC Barcelona';
  const mkTop = (h, a, b) => ({
    h: `TOP 10 · ${h}`,
    r: [
      ['#1', kb, a, 'h'],
      ['#2', lf, b, 'h'],
      ['#3', '???', 'Hint|Pista'],
    ],
  });
  const mkClue = (h, a, b, c) => ({
    h,
    t: [
      [a, 'Open|Visible', 'h'],
      [b, 'Locked|Oculto'],
      [c, 'Locked|Oculto'],
    ],
  });
  const mkPlus = (h, n) => ({ h, n, ar: '+', res: `${lf} ✓` });
  const r10 = '10 ROUNDS|10 RONDAS';
  const ONBOARDING_REGISTRY = {};
  [
    [
      'anyone_but',
      5,
      1,
      'anyone_but',
      {
        ex: 'EXCLUDED: Cristiano Ronaldo|EXCLUIDO: Cristiano Ronaldo',
        t: [
          [rm, kb, 'h'],
          ["Ballon d'Or|Balón de Oro", kb, 'h'],
          ['100+ UCL', '-'],
        ],
        c: 'Multi-Hit: 1 = 2|Acierto múltiple: 1 = 2',
      },
      [
        '**Fill 3 tables**, skip excluded.|**Llena 3 tablas** sin excluido.',
        '**Multi-Hit:** 1 fills tables.|**Acierto múltiple:** llena tablas.',
        v5,
      ],
    ],
    [
      'club_connect',
      3,
      1,
      'tiles',
      mkClue('5 SIGNINGS|5 FICHAJES', '#1 €12M', '#2 €35M', '#5 €60M'),
      [mkB('Guess club (5)', 'Adivina club (5)'), mkB('Cheapest first', 'Menor coste'), mkVar(3)],
    ],
    [
      'passport_fc',
      5,
      1,
      'tiles',
      {
        h: fcb,
        cols: 4,
        t: [
          ['T1', 'BRA', 'h'],
          ['T2', 'FRA', 'h'],
          ['T3', 'ESP', 'a'],
          ['T4', '?'],
        ],
      },
      [mkB('Club & nation', 'Club y país'), mkB('4 tiers', '4 niveles'), v5],
    ],
    [
      'top_transfers',
      5,
      1,
      'rows',
      mkTop(rm, '€35M', '€60M'),
      [mkB('Top 10 signings', 'Top 10 fichajes'), tapH('rows', 'filas'), v5],
    ],
    [
      'top_scorers',
      6,
      1,
      'rows',
      mkTop('LALIGA', '30', '18'),
      [mkB('Top 10 scorers', 'Top 10 goles'), tapH('rows', 'filas'), mkVar(6)],
    ],
    [
      'transfer_destination',
      5,
      1,
      'chain',
      { h: 'CAREER|CARRERA', n: [[rm], [fcb, 'h'], ['?']], ar: '←' },
      [mkB('Trace clubs back', 'Retrocede clubes'), mkB('Year hints', 'Pistas de año'), v5],
    ],
    [
      'player_chain',
      5,
      1,
      'chain',
      mkPlus('CHAIN|CADENA', [
        [fcb, 'h'],
        [rm, 'h'],
        ['Inter', 'a'],
      ]),
      [mkB('Match clubs', 'Cumple clubes'), mkB('Guess star', 'Adivina estrella'), v5],
    ],
    [
      'played_with',
      5,
      0,
      'tiles',
      mkClue('TEAMMATES|COMPAÑEROS', '#20', '#10', '#1'),
      [
        mkB('Guess star (5)', 'Adivina estrella (5)'),
        mkB('Skip / hints', 'Salta / pistas'),
        mkMiss(5),
      ],
    ],
    [
      'this_and_that',
      5,
      1,
      'chain',
      mkPlus('BOTH|AMBAS', [
        [rm, 'h'],
        [fcb, 'h'],
      ]),
      [mkB('Match BOTH', 'Cumple AMBAS'), tapH('slots', 'casillas'), v5],
    ],
    [
      'linem_up',
      5,
      0,
      'tiles',
      {
        h: '6 STARTERS|6 TITULARES',
        t: [
          ['XI 1', kb, 'h'],
          ['XI 2', lf, 'h'],
          ['?', '#9', 'a'],
        ],
      },
      [mkB('6 starters', '6 titulares'), tapH('slots', 'casillas'), l5],
    ],
    [
      'teammates',
      0,
      0,
      'chain',
      { h: r10, n: [['#1 ✓', 'h'], ['#2 ?', 'a'], ['#10']], ar: '→' },
      [mkB('10 teammates', '10 compañeros'), tapH('Hint', 'Pista'), mkB('10 rounds', '10 rondas')],
      r10,
    ],
    [
      'more_or_less',
      5,
      0,
      'chain',
      { h: r10, n: [['A · 258', 'h'], ['B · ?', 'a'], ['C']], ar: '→' },
      [
        mkB('More or Less', 'Más o Menos'),
        mkB('Challenger slides left', 'Retador pasa a base'),
        l5,
      ],
    ],
  ].forEach(([id, initialLives, hv, kind, ex, rulesBi, lbl]) => {
    ONBOARDING_REGISTRY[id] = {
      initialLives,
      hasVar: !!hv,
      example: { kind, ...ex },
      rules: { en: rulesBi.map((r) => biPick(r, 0)), es: rulesBi.map((r) => biPick(r, 1)) },
      ...(lbl ? { livesLabel: biPick(lbl, 0), livesLabelEs: biPick(lbl, 1) } : {}),
    };
  });

  function resolveOnboardingGameId() {
    for (const v of [
      typeof document !== 'undefined' &&
        $id('fa-game-suggestions')?.getAttribute?.('data-current-game'),
      window.GAME_ID,
      ((window.location?.pathname || '').match(/\/games\/([\w-]+?)(?:_(?:d|p)\d+)?\.html/i) ||
        [])[1],
    ]) {
      const id = typeof v === 'string' && v.trim();
      if (id && ONBOARDING_REGISTRY[id]) return id;
    }
    return null;
  }

  function shouldAutoOpenHowToPlay(id) {
    try {
      if (!id || !ONBOARDING_REGISTRY[id] || localStorage.getItem(`footy_v2_${id}_htp_seen`)) {
        return false;
      }
      const rec = (o) => o?.played > 0 || Object.keys(o?.history || {}).length > 0;
      const getJ = (k) => JSON.parse(localStorage.getItem(k) || 'null');
      const st = new FootyStorage(id);
      return !(
        rec(st.getStats()) ||
        st.hasInProgressToday?.() ||
        Object.keys(getJ(`footy_v2_${id}_inprogress_bit`) || {}).length ||
        (id === 'teammates' && rec(getJ(id)))
      );
    } catch (_) {
      return false;
    }
  }

  const htpIco = (n, c = '') =>
    `<span class="material-symbols-outlined htp-i ${c}" aria-hidden="true">${n}</span>`;

  function hydrateHowToPlayModal(htpModal, gameId) {
    const cfg = ONBOARDING_REGISTRY[gameId];
    const card = htpModal?.firstElementChild;
    const ctaBtn = card?.querySelector?.('#close-how-to-play-btn2');
    const titleEl = card?.querySelector?.('#how-to-play-title');
    if (!cfg || !ctaBtn || !titleEl || typeof document === 'undefined') return false;

    const es = isSpanishLocale();
    const p = (v) => escapeStatsHtml(biPick(v, es));
    const m = (s) => (s ? ` htp-c-${s}` : '');

    htpModal.classList?.add('htp-ov');
    card.classList?.add('htp-cd');

    const badge = (ic, cl, txt) =>
      `<span class="htp-k">${htpIco(ic, cl)}<span>${escapeStatsHtml(txt)}</span></span>`;
    const livesText = cfg.livesLabel
      ? (es && cfg.livesLabelEs) || cfg.livesLabel
      : `${cfg.initialLives} ${es ? 'VIDAS' : 'LIVES'}`;
    const badges = `<div class="htp-w">${badge('favorite', 'htp-a', livesText)}${cfg.hasVar ? badge('live_tv', 'htp-g', es ? 'APELACIÓN VAR ACTIVA' : 'VAR APPEALS ON') : ''}</div>`;

    const ex = cfg.example;
    let exHtml = '';
    if (ex) {
      const hd = ex.h ? `<div class="htp-h">${p(ex.h)}</div>` : '';
      const tiles = (l, c) =>
        `<div class="htp-t${c === 4 ? ' htp-t4' : ''}">${l.map(([a, b, s]) => `<div class="htp-c${m(s)}"><span class="htp-l">${p(a)}</span><span class="htp-v${m(s)}">${p(b)}</span></div>`).join('')}</div>`;
      const k = ex.kind;
      let b = '';
      if (k === 'anyone_but') {
        b = `<div class="htp-r htp-x"><span class="htp-e">${htpIco('cancel')}<s class="htp-s">${p(ex.ex)}</s></span><span class="htp-m">No</span></div>${tiles(ex.t, 3)}<div class="htp-p htp-g">${htpIco('auto_awesome')}<span>${p(ex.c)}</span></div>`;
      } else if (k === 'tiles') {
        b = `${hd}${tiles(ex.t, ex.cols)}`;
      } else if (k === 'rows') {
        b = `${hd}<div class="htp-q">${ex.r.map(([rk, n, t, s]) => `<div class="htp-r htp-rk${m(s)}"><b class="htp-m">${p(rk)}</b><span class="htp-rn">${p(n)}</span><span class="htp-m">${p(t)}</span></div>`).join('')}</div>`;
      } else if (k === 'chain') {
        const ar = p(ex.ar || '→');
        b = `${hd}<div class="htp-w htp-w-c">${ex.n.map(([t, s], i) => `${i ? `<b class="htp-m" aria-hidden="true">${ar}</b>` : ''}<span class="htp-n${m(s)}">${p(t)}</span>`).join('')}</div>${ex.res ? `<div class="htp-p htp-c-h">${p(ex.res)}</div>` : ''}`;
      }
      if (b) exHtml = `<div class="htp-b">${b}</div>`;
    }

    const rules = (es ? cfg.rules.es : cfg.rules.en)
      .map(
        (r, i) =>
          `<li class="htp-li"><b class="htp-${'agm'[i] || 'm'}" aria-hidden="true">•</b><span>${escapeStatsHtml(r).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')}</span></li>`
      )
      .join('');

    let bodyHost = card.querySelector('[data-htp-body]');
    if (!bodyHost) {
      const ch = Array.from(card.children || []);
      const tr = titleEl.parentNode !== card ? titleEl.parentNode : titleEl;
      for (let i = ch.indexOf(tr) + 1; i < ch.indexOf(ctaBtn); i++) {
        if (ch[i]?.id !== 'close-how-to-play-btn') {
          ch[i].classList.add('hidden');
          ch[i].setAttribute('aria-hidden', 'true');
        }
      }
      bodyHost = $el('div');
      bodyHost.className = 'htp-bd';
      bodyHost.setAttribute('data-htp-body', 'true');
      card.insertBefore(bodyHost, ctaBtn);
    }
    bodyHost.innerHTML = `${badges}${exHtml}<ul class="htp-ul">${rules}</ul>`;
    return true;
  }

  // Auto-init on DOM ready
  function initHowToPlay() {
    const htpBtn = $id('how-to-play-btn');
    const htpModal = $id('how-to-play-modal');
    if (!htpModal || htpModal.dataset?.htp) return;
    if (htpModal.dataset) htpModal.dataset.htp = '1';

    const gameId = resolveOnboardingGameId();
    if (gameId) hydrateHowToPlayModal(htpModal, gameId);

    let openedAt = 0;
    let openedAuto = false;

    const closeModal = (method = 'close_button') => {
      const wasVisible = !htpModal.classList.contains('hidden');
      htpModal.classList.add('hidden');
      FootyDialog.close(htpModal);
      if (gameId) {
        try {
          localStorage.setItem(`footy_v2_${gameId}_htp_seen`, '1');
        } catch (_) {}
      }
      if (wasVisible) {
        const durationMs = openedAt > 0 ? Math.max(0, Date.now() - openedAt) : 0;
        const closeParams = {
          method,
          is_auto_open: openedAuto,
          duration_ms: durationMs,
        };
        if (gameId) closeParams.gameId = gameId;
        openedAt = 0;
        openedAuto = false;
        trackEvent('how_to_play_close', closeParams);
      }
    };
    const openModal = (isAuto) => {
      openedAt = Date.now();
      openedAuto = Boolean(isAuto);
      htpModal.classList.remove('hidden');
      FootyDialog.open(htpModal, {
        triggerEl: isAuto ? null : htpBtn,
        onRequestClose: () => closeModal('escape'),
      });
      trackEvent(
        `how_to_play_${isAuto ? 'auto_' : ''}open`,
        isAuto && gameId ? { gameId } : undefined
      );
    };

    htpBtn?.addEventListener('click', () => openModal(false));
    $id('close-how-to-play-btn')?.addEventListener('click', () => closeModal('close_button'));
    $id('close-how-to-play-btn2')?.addEventListener('click', () => closeModal('cta_button'));
    htpModal.addEventListener('click', (e) => {
      if (e.target === htpModal) closeModal('backdrop');
    });

    if (shouldAutoOpenHowToPlay(gameId) && window.requestAnimationFrame) {
      window.requestAnimationFrame(() => {
        if (htpModal.classList.contains('hidden') && shouldAutoOpenHowToPlay(gameId)) {
          openModal(true);
        }
      });
    }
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

    function resolveLocale(opts = {}) {
      if (opts.lang === 'es' || opts.locale === 'es') return 'es';
      if (opts.lang === 'en' || opts.locale === 'en') return 'en';
      return isSpanishLocale() ? 'es' : 'en';
    }

    function inferContext(opts = {}) {
      if (opts.context === 'hub' || opts.context === 'game') return opts.context;
      const pathname = typeof window !== 'undefined' ? String(window.location?.pathname || '') : '';
      if (pathname.includes('/games/')) return 'game';
      return /^\/(?:index\.html|es(?:\/(?:index\.html)?)?)?$/.test(pathname) ? 'hub' : 'root';
    }

    function extractGameFile(gameOrFile) {
      if (!gameOrFile) return '';
      const raw =
        typeof gameOrFile === 'string'
          ? gameOrFile
          : gameOrFile.file || gameOrFile.link || (gameOrFile.id ? `${gameOrFile.id}.html` : '');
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
            const storage = new FootyStorage(game.id, { dailyOnly: true });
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
        .map((g) => ({ ...g, rank: NEXT_PRIORITY[g.status] || 1 }));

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

  function autoInitSuggestions() {
    const el = $id('fa-game-suggestions');
    if (el) {
      initGameSuggestions({ containerId: 'fa-game-suggestions' });
    }
  }

  // ── Module: src/footy-ui/js/stats.js ──
  // Shared Runtime Statistics Modal (#stats-btn & #stats-modal)

  // ────────────────────────────────────────────────────────
  // Shared Runtime Statistics Modal (#stats-btn & #stats-modal)
  // ────────────────────────────────────────────────────────
  const CLUE_STATS_GAMES = new Set(['club_connect', 'played_with']);
  let statsCountdownInterval = null;
  let activeStatsGameId = null;

  const statsT = uiT;

  function classifyStatsBucket(gameId, entry) {
    if (!entry || typeof entry !== 'object') return null;
    if (CLUE_STATS_GAMES.has(gameId)) {
      if (!entry.won || entry.outcome === 'loss') return 'missed';
      const rawScore = Number(entry.score);
      const maxS = Number(entry.maxScore) || 5;
      const clues = Number.isFinite(rawScore)
        ? Math.min(
            5,
            Math.max(1, Math.round(gameId === 'played_with' ? maxS + 1 - rawScore : rawScore))
          )
        : 5;
      return String(clues);
    }

    const score = Number(entry.score);
    const maxScore = Number(entry.maxScore);
    if (Number.isFinite(maxScore) && maxScore > 0) {
      if (!Number.isFinite(score) || score <= 0) return 'missed';
      const pct = (score / maxScore) * 100;
      if (pct >= 100) return '100%';
      if (pct >= 75) return '75-99%';
      if (pct >= 50) return '50-74%';
      return '1-49%';
    }
    return entry.won ? '100%' : 'missed';
  }

  function computeGameStatsData(gameId) {
    const storage = new FootyStorage(gameId);
    const stats = storage.getStats();
    const played = Number(stats.played) || 0;
    const won = Number(stats.won) || 0;
    const winPct = played > 0 ? Math.round((won / played) * 100) : 0;
    const streak = Number(stats.streak) || 0;
    const bestStreak = Number(stats.bestStreak) || 0;
    const hasPlayedToday = storage.hasPlayedToday();
    const todayResult = hasPlayedToday ? storage.getTodayResult() : null;
    const todayBucket = todayResult ? classifyStatsBucket(gameId, todayResult) : null;

    const isClueGame = CLUE_STATS_GAMES.has(gameId);
    const isEs = isSpanishLocale();
    const missedLabel = statsT('stats_missed', isEs ? 'Fallado' : 'Missed');

    const bucketDefs = (
      isClueGame ? ['1', '2', '3', '4', '5'] : ['100%', '75-99%', '50-74%', '1-49%']
    )
      .map((key) => ({ key, label: key.replace('-', '–') }))
      .concat({ key: 'missed', label: missedLabel });

    const counts = Object.create(null);
    bucketDefs.forEach((b) => {
      counts[b.key] = 0;
    });

    const history = stats.history || {};
    let totalDistributed = 0;
    Object.keys(history).forEach((k) => {
      if (typeof k === 'string' && k.startsWith('bit_')) return;
      const bucket = classifyStatsBucket(gameId, history[k]);
      if (bucket && Object.prototype.hasOwnProperty.call(counts, bucket)) {
        counts[bucket]++;
        totalDistributed++;
      }
    });

    let maxCount = 0;
    bucketDefs.forEach((b) => {
      if (counts[b.key] > maxCount) maxCount = counts[b.key];
    });

    const distribution = bucketDefs.map((b) => ({
      key: b.key,
      label: b.label,
      count: counts[b.key],
      pct:
        maxCount > 0 && counts[b.key] > 0
          ? Math.max(14, Math.round((counts[b.key] / maxCount) * 100))
          : 0,
      isToday: todayBucket === b.key,
    }));

    return {
      gameId,
      played,
      won,
      winPct,
      streak,
      bestStreak,
      isClueGame,
      hasPlayedToday,
      todayResult,
      todayBucket,
      totalDistributed,
      lastPuzzleNum: stats.lastPuzzleNum,
      distribution,
    };
  }

  const formatTimeUntilNextUtcDay = () => FootyDailyProgress.formatUtcCountdown();
  const statsSvg = (sz, sw, d) => faIconSvg(d, sz, '', '', sw);

  function stopStatsCountdown() {
    if (statsCountdownInterval !== null) {
      clearInterval(statsCountdownInterval);
      statsCountdownInterval = null;
    }
  }

  function closeStatsModal() {
    stopStatsCountdown();
    const modal = $id('stats-modal');
    if (!modal) return;
    modal.classList.add('hidden');
    FootyDialog.close(modal);
  }

  function resolveStatsGameId(explicitGameId) {
    for (const id of [
      explicitGameId,
      getActiveGameMetadata()?.gameId,
      typeof window !== 'undefined' && typeof window.GAME_ID === 'string' && window.GAME_ID,
    ]) {
      if (id && id !== 'lobby') return id;
    }
    return null;
  }

  function openStatsModal(explicitGameId, triggerEl) {
    const gameId = resolveStatsGameId(explicitGameId);
    if (!gameId || typeof document === 'undefined' || !document.body) return;
    activeStatsGameId = gameId;

    const data = computeGameStatsData(gameId);
    const regEntry = GAMES_REGISTRY.find((g) => g.id === gameId);
    const isEs = isSpanishLocale();
    const gameTitle = regEntry
      ? statsT(regEntry.nameKey, regEntry.defaultName)
      : gameId.replace(/_/g, ' ');

    const statsTitle = statsT('stats_title', isEs ? 'Estadísticas' : 'Statistics');
    const closeAria = statsT('stats_close_aria', 'Close');
    const playedLabel = statsT('played', 'Played');
    const winPctLabel = statsT('win_pct', isEs ? '% Victoria' : 'Win %');
    const streakLabel = statsT('streak', 'Streak');
    const bestStreakLabel = statsT('best_streak', '');
    const distTitle = statsT(
      data.isClueGame ? 'stats_clue_distribution' : 'stats_score_distribution',
      ''
    );
    const emptyStateText = statsT('stats_empty_state', '');
    const nextPuzzleLabel = statsT('next_puzzle_in', '');
    const shareLabel = statsT('share', 'Share');

    const distBodyHtml =
      data.totalDistributed === 0
        ? `<p class="fa-stats-empty" id="stats-empty-state">${escapeStatsHtml(emptyStateText)}</p>`
        : `<div class="fa-stats-bars" id="stats-distribution-bars">${data.distribution
            .map((row) => {
              const widthStyle = row.count > 0 ? `width: ${row.pct}%` : 'width: 10%';
              const labelCls = row.isToday ? 'fa-stats-bar-label is-today' : 'fa-stats-bar-label';
              const barCls = row.isToday
                ? 'fa-stats-bar-fill is-today'
                : row.count === 0
                  ? 'fa-stats-bar-fill is-zero'
                  : 'fa-stats-bar-fill';
              return `<div class="fa-stats-bar-row" data-bucket="${escapeStatsHtml(row.key)}"><span class="${labelCls}">${escapeStatsHtml(row.label)}</span><div class="fa-stats-bar-track"><div class="${barCls}" style="${widthStyle}">${row.count}</div></div></div>`;
            })
            .join('')}</div>`;

    const activeLeague =
      typeof window !== 'undefined' && window.FootyLeagueMode?.active?.gameId === gameId
        ? window.FootyLeagueMode.active
        : null;
    const modalSubtitle = activeLeague?.leagueName
      ? `${activeLeague.leagueName} • ${statsTitle}`
      : statsTitle;
    const showDailyFooter = !activeLeague && data.hasPlayedToday;
    const footerHiddenCls = showDailyFooter ? '' : ' hidden';
    const countdownInitial = showDailyFooter ? formatTimeUntilNextUtcDay() : '00:00:00';
    const leagueAttr = activeLeague?.slug
      ? ` data-league="${escapeStatsHtml(activeLeague.slug)}"`
      : '';

    let modal = $id('stats-modal');
    if (!modal) {
      modal = $el('div');
      modal.id = 'stats-modal';
      modal.className = 'hidden';
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeStatsModal();
      });
      document.body.appendChild(modal);
    }

    const metricsHtml = [
      ['played', data.played, playedLabel, ''],
      ['winpct', `${data.winPct}%`, winPctLabel, ''],
      ['streak', data.streak, streakLabel, ''],
      ['beststreak', data.bestStreak, bestStreakLabel, ' is-accent'],
    ]
      .map(
        ([k, v, lbl, x]) =>
          `<div class="fa-stats-metric"><span id="stats-val-${k}" class="font-headline fa-stats-metric-val${x}">${v}</span><span class="fa-stats-metric-label">${escapeStatsHtml(lbl)}</span></div>`
      )
      .join('');

    modal.innerHTML =
      `<section class="fa-modal-card fa-stats-card" data-stats-game="${escapeStatsHtml(gameId)}"${leagueAttr}>` +
      `<div class="fa-stats-header"><div><h2 id="stats-modal-title" class="font-headline fa-stats-title">${escapeStatsHtml(gameTitle)}</h2>` +
      `<p class="fa-stats-subtitle">${escapeStatsHtml(modalSubtitle)}</p></div>` +
      `<button id="stats-close-btn" type="button" class="fa-stats-close-btn" aria-label="${escapeStatsHtml(closeAria)}">${statsSvg(20, 2, 'M6 18L18 6M6 6l12 12')}</button></div>` +
      `<div class="fa-stats-strip" role="group" aria-label="${escapeStatsHtml(statsTitle)}">${metricsHtml}</div>` +
      `<div class="fa-stats-dist"><h3 class="fa-stats-dist-title">${escapeStatsHtml(distTitle)}</h3>${distBodyHtml}</div>` +
      `<footer class="fa-stats-footer${footerHiddenCls}" id="stats-modal-footer"><div><p class="fa-stats-countdown-label">${escapeStatsHtml(nextPuzzleLabel)}</p>` +
      `<p class="fa-stats-countdown-time" id="stats-countdown-timer">${countdownInitial}</p></div>` +
      `<button id="stats-share-btn" type="button" class="font-headline fa-stats-share-btn"><span>${escapeStatsHtml(shareLabel)}</span>${statsSvg(16, 2.4, 'M7.217 10.907a2.25 2.25 0 100 2.186m0-2.186c.18.324.283.696.283 1.093s-.103.77-.283 1.093m0-2.186l9.566-5.314m-9.566 7.5l9.566 5.314m0 0a2.25 2.25 0 103.935 2.186 2.25 2.25 0 00-3.935-2.186zm0-12.814a2.25 2.25 0 103.933-2.185 2.25 2.25 0 00-3.933 2.185z')}</button></footer></section>`;

    modal.querySelector('#stats-close-btn')?.addEventListener('click', closeStatsModal);
    modal.querySelector('#stats-share-btn')?.addEventListener('click', (e) => {
      e.preventDefault();
      if (runtimeState.lastEndGameOpts) {
        share({ ...runtimeState.lastEndGameOpts, shareSurface: 'stats_modal_share_btn' });
      } else if (data.todayResult) {
        const r = data.todayResult;
        const fallbackOpts = {
          gameId: activeStatsGameId,
          puzzleNum: data.lastPuzzleNum || getActiveGameMetadata()?.puzzleNum || 0,
          won: Boolean(r.won),
          outcome: r.outcome || (r.won ? 'win' : 'loss'),
          score: r.score,
          maxScore: r.maxScore,
          shareSurface: 'stats_modal_share_btn',
        };
        if (r.lives !== undefined) fallbackOpts.lives = r.lives;
        share(fallbackOpts);
      }
    });

    stopStatsCountdown();
    if (showDailyFooter) {
      statsCountdownInterval = setInterval(() => {
        const timerEl = $id('stats-countdown-timer');
        if (timerEl) {
          timerEl.textContent = formatTimeUntilNextUtcDay();
        } else {
          stopStatsCountdown();
        }
      }, 1000);
      if (statsCountdownInterval && typeof statsCountdownInterval.unref === 'function') {
        statsCountdownInterval.unref();
      }
    }

    modal.classList.remove('hidden');
    FootyDialog.open(modal, {
      triggerEl: triggerEl || $id('stats-btn'),
      labelledBy: 'stats-modal-title',
      onRequestClose: closeStatsModal,
    });
    trackEvent('stats_modal_open', { game_id: gameId });
  }

  function initStatsModal() {
    if (typeof document === 'undefined') return;
    const gameId = resolveStatsGameId();
    if (!gameId) return;

    const htpBtn = $id('how-to-play-btn');
    if (!htpBtn || !htpBtn.parentNode) return;
    if ($id('stats-btn')) return;

    const isEs = isSpanishLocale();
    const btnAria = statsT('stats_btn_aria', isEs ? 'Ver estadísticas' : 'View statistics');
    const btnTitle = statsT('stats_title', isEs ? 'Estadísticas' : 'Statistics');

    const statsBtn = $el('button');
    statsBtn.id = 'stats-btn';
    statsBtn.type = 'button';
    statsBtn.className =
      'fa-header-stats-btn text-on-surface-variant hover:text-accent transition-colors p-1.5 rounded-lg hover:bg-white/5 cursor-pointer';
    statsBtn.setAttribute('aria-label', btnAria);
    statsBtn.setAttribute('title', btnTitle);
    statsBtn.innerHTML = statsSvg(
      20,
      2,
      'M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z'
    );

    statsBtn.addEventListener('click', () => {
      openStatsModal(gameId, statsBtn);
    });

    htpBtn.parentNode.insertBefore(statsBtn, htpBtn);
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
    $id('fa-toggle-dark-theme')?.setAttribute?.(
      'aria-checked',
      current.theme === 'dark' ? 'true' : 'false'
    );
    $id('fa-toggle-high-contrast')?.setAttribute?.(
      'aria-checked',
      current.contrast === 'high' ? 'true' : 'false'
    );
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
    const esc = escapeStatsHtml;
    const t = (k, en, es) => _tKey(k, isEs ? es : en);

    const renderRow = (prefix, toggleId, checked, label, desc) =>
      `<div class="fa-settings-row"><div class="fa-settings-copy">` +
      `<span id="fa-setting-${prefix}-label" class="fa-settings-row-label">${esc(label)}</span>` +
      `<span id="fa-setting-${prefix}-desc" class="fa-settings-row-desc">${esc(desc)}</span>` +
      `</div><button type="button" id="${toggleId}" class="fa-switch" role="switch" aria-checked="${checked ? 'true' : 'false'}" aria-labelledby="fa-setting-${prefix}-label" aria-describedby="fa-setting-${prefix}-desc"><span class="fa-switch-thumb" aria-hidden="true"></span></button></div>`;

    modal.innerHTML =
      `<div class="fa-settings-card"><div class="fa-settings-header"><div>` +
      `<h2 id="fa-settings-modal-title" class="fa-settings-title font-headline">${esc(t('settings_title', 'Settings', 'Ajustes'))}</h2>` +
      `<p class="fa-settings-subtitle">${esc(t('settings_subtitle', 'DISPLAY PREFERENCES', 'PREFERENCIAS DE PANTALLA'))}</p>` +
      `</div><button type="button" id="fa-settings-close-btn" class="fa-settings-close-btn" aria-label="${esc(t('settings_close_aria', 'Close settings', 'Cerrar ajustes'))}">` +
      faIconSvg(ICON_CLOSE, 20, '', '', 2.25) +
      `</button></div><div class="fa-settings-list">` +
      renderRow(
        'dark',
        'fa-toggle-dark-theme',
        prefs.theme === 'dark',
        t('settings_dark_theme_label', 'Dark Theme', 'Tema Oscuro'),
        t(
          'settings_dark_theme_desc',
          'Use a dark stadium surface. Turn off for Light Mode.',
          'Usa una superficie oscura. Desactívalo para el Modo Claro.'
        )
      ) +
      renderRow(
        'hc',
        'fa-toggle-high-contrast',
        prefs.contrast === 'high',
        t('settings_high_contrast_label', 'High Contrast Mode', 'Modo Alto Contraste'),
        t(
          'settings_high_contrast_desc',
          'For improved color vision. Uses orange and sky blue for states and shared grids.',
          'Para mejor visión del color. Usa naranja y azul cielo en estados y resultados.'
        )
      ) +
      `</div></div>`;

    modal.querySelector('#fa-settings-close-btn')?.addEventListener('click', closeSettingsModal);

    const bindToggle = (id, key, onVal, offVal, onMsg, offMsg) => {
      modal.querySelector(id)?.addEventListener('click', () => {
        const next = getDisplayPrefs()[key] === onVal ? offVal : onVal;
        setDisplayPrefs({ [key]: next });
        FootyAnnouncer.announce(t(...(next === onVal ? onMsg : offMsg)), 'polite');
        trackEvent('display_setting_toggle', { setting: key, value: next });
      });
    };
    bindToggle(
      '#fa-toggle-dark-theme',
      'theme',
      'dark',
      'light',
      ['settings_dark_theme_on_announce', 'Dark theme enabled.', 'Tema oscuro activado.'],
      ['settings_dark_theme_off_announce', 'Light mode enabled.', 'Modo claro activado.']
    );
    bindToggle(
      '#fa-toggle-high-contrast',
      'contrast',
      'high',
      'default',
      [
        'settings_high_contrast_on_announce',
        'High contrast mode enabled.',
        'Modo de alto contraste activado.',
      ],
      [
        'settings_high_contrast_off_announce',
        'High contrast mode disabled.',
        'Modo de alto contraste desactivado.',
      ]
    );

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
    const btn = $el('button');
    btn.id = 'fa-settings-btn';
    btn.type = 'button';
    btn.className =
      'fa-header-settings-btn text-on-surface-variant hover:text-accent transition-colors p-1.5 rounded-lg hover:bg-white/5 cursor-pointer';
    btn.setAttribute(
      'aria-label',
      _tKey('settings_btn_aria', isEs ? 'Ajustes de pantalla' : 'Display settings')
    );
    btn.setAttribute('title', _tKey('settings_title', isEs ? 'Ajustes' : 'Settings'));
    btn.innerHTML = faIconSvg(
      'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6m7.4 6a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
      20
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
      return;
    }

    const backLobbyLink = $id('nav-back-lobby');
    if (backLobbyLink && backLobbyLink.parentNode) {
      const btn = _createSettingsButton();
      backLobbyLink.parentNode.insertBefore(btn, backLobbyLink);
      return;
    }

    const lastContainer =
      typeof header.querySelector === 'function'
        ? header.querySelector(':scope > div:last-child, :scope > nav:last-child')
        : null;
    if (lastContainer && typeof lastContainer.appendChild === 'function') {
      lastContainer.appendChild(_createSettingsButton());
      return;
    }

    if (typeof header.appendChild === 'function') {
      header.appendChild(_createSettingsButton());
    }
  }

  // ── Module: src/footy-ui/js/challenge.js ──
  // Stateless URL challenge links, arrival banner, head-to-head comparison, and display-name storage

  const CHALLENGE_SCHEMA_VERSION = 1;
  const CHALLENGE_NAME_STORAGE_KEY = 'fa_challenge_name';
  const CHALLENGE_SESSION_PREFIX = 'fa_challenge_';
  const MAX_CHALLENGE_NAME_LEN = 16;
  const MAX_ENCODED_LEN = 200;
  const MAX_REASONABLE_SCORE = 100;
  const MAX_REASONABLE_LIVES = 20;
  const B64URL_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const OUTCOME_TO_CODE = { win: 'w', partial: 'p', loss: 'l' };
  const CODE_TO_OUTCOME = { w: 'win', p: 'partial', l: 'loss' };
  const LOWER_IS_BETTER_GAMES = new Set(['club_connect']);

  function utf8ToBytes(str) {
    const bytes = [];
    encodeURIComponent(str).replace(/%([0-9A-F]{2})|./g, (m, h) =>
      bytes.push(h ? parseInt(h, 16) : m.charCodeAt(0))
    );
    return bytes;
  }

  const bytesToUtf8 = (bytes) =>
    decodeURIComponent(bytes.map((b) => '%' + b.toString(16).padStart(2, '0')).join(''));

  function toBase64Url(str) {
    const bytes = utf8ToBytes(str);
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const t = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
      out += B64URL_CHARS[(t >> 18) & 63] + B64URL_CHARS[(t >> 12) & 63];
      if (i + 1 < bytes.length) out += B64URL_CHARS[(t >> 6) & 63];
      if (i + 2 < bytes.length) out += B64URL_CHARS[t & 63];
    }
    return out;
  }

  function fromBase64Url(b64) {
    if (typeof b64 !== 'string' || !b64 || b64.length > MAX_ENCODED_LEN) return null;
    if (!/^[A-Za-z0-9_-]+$/.test(b64) || b64.length % 4 === 1) return null;
    const bytes = [];
    for (let i = 0; i < b64.length; i += 4) {
      const c = [0, 1, 2, 3].map((k) => (b64[i + k] ? B64URL_CHARS.indexOf(b64[i + k]) : -1));
      bytes.push((c[0] << 2) | (c[1] >> 4));
      if (c[2] >= 0) bytes.push(((c[1] & 15) << 4) | (c[2] >> 2));
      if (c[3] >= 0) bytes.push(((c[2] & 3) << 6) | c[3]);
    }
    try {
      return bytesToUtf8(bytes);
    } catch (_) {
      return null;
    }
  }

  function sanitizeChallengeName(raw) {
    if (raw == null) return '';
    return (
      String(raw)
        .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
        .replace(/<[^>]*>/g, '')
        // eslint-disable-next-line no-control-regex
        .replace(/[<>"'`\u0000-\u001F\u007F]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_CHALLENGE_NAME_LEN)
        .trim()
    );
  }

  function getChallengeName() {
    try {
      return sanitizeChallengeName(localStorage.getItem(CHALLENGE_NAME_STORAGE_KEY) || '');
    } catch (_) {
      return '';
    }
  }

  function setChallengeName(raw) {
    const clean = sanitizeChallengeName(raw);
    try {
      if (clean) localStorage.setItem(CHALLENGE_NAME_STORAGE_KEY, clean);
      else localStorage.removeItem(CHALLENGE_NAME_STORAGE_KEY);
    } catch (_) {}
    return clean;
  }

  const isValidStats = (s, m, l) =>
    Number.isInteger(m) &&
    m >= 1 &&
    m <= MAX_REASONABLE_SCORE &&
    Number.isInteger(s) &&
    s >= 0 &&
    s <= m &&
    Number.isInteger(l) &&
    l >= 0 &&
    l <= MAX_REASONABLE_LIVES;

  function encodeChallengePayload(payload) {
    if (!payload || typeof payload !== 'object') return '';
    const maxScore = Number(payload.maxScore);
    const score = Number(payload.score);
    const lives = payload.lives != null ? Number(payload.lives) : 0;
    if (!isValidStats(score, maxScore, lives)) return '';
    const rawOutcome =
      payload.outcome || (payload.won ? 'win' : payload.isPartial ? 'partial' : 'loss');
    const o = OUTCOME_TO_CODE[rawOutcome] || (CODE_TO_OUTCOME[rawOutcome] ? rawOutcome : 'l');
    const compact = { v: CHALLENGE_SCHEMA_VERSION, s: score, m: maxScore, l: lives, o };
    const name = sanitizeChallengeName(payload.name);
    if (name) compact.n = name;
    try {
      return toBase64Url(JSON.stringify(compact));
    } catch (_) {
      return '';
    }
  }

  function decodeChallengePayload(encoded) {
    const jsonStr = fromBase64Url(encoded);
    if (!jsonStr) return null;
    let parsed;
    try {
      parsed = JSON.parse(jsonStr);
    } catch (_) {
      return null;
    }
    const outcome =
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      parsed.v === CHALLENGE_SCHEMA_VERSION &&
      isValidStats(parsed.s, parsed.m, parsed.l) &&
      (parsed.n === undefined || typeof parsed.n === 'string') &&
      typeof parsed.o === 'string'
        ? CODE_TO_OUTCOME[parsed.o]
        : null;
    if (!outcome) return null;

    return {
      version: CHALLENGE_SCHEMA_VERSION,
      score: parsed.s,
      maxScore: parsed.m,
      lives: parsed.l,
      outcome,
      name: parsed.n ? sanitizeChallengeName(parsed.n) : '',
    };
  }

  function compareChallengeResults(playerResult, challenge) {
    if (!playerResult || !challenge) return null;
    const pScore = Number(playerResult.score);
    const cScore = Number(challenge.score);
    const pLives = playerResult.lives != null ? Number(playerResult.lives) : 0;
    const cLives = Number(challenge.lives) || 0;
    const pMax = playerResult.maxScore != null ? Number(playerResult.maxScore) : challenge.maxScore;
    if (
      !Number.isFinite(pScore) ||
      !Number.isFinite(cScore) ||
      !Number.isFinite(pLives) ||
      (pMax > 0 && challenge.maxScore > 0 && pMax !== challenge.maxScore)
    ) {
      return null;
    }
    const gameId = String(playerResult.gameId || challenge.gameId || '');
    let diff = pScore - cScore || pLives - cLives;
    if (LOWER_IS_BETTER_GAMES.has(gameId)) {
      const rank = (r) =>
        r.outcome === 'win' || r.outcome === 'w'
          ? 1
          : r.outcome === 'loss' || r.outcome === 'l'
            ? 0
            : typeof r.won === 'boolean'
              ? +r.won
              : null;
      const pWin = rank(playerResult);
      const cWin = rank(challenge);
      diff =
        (pWin !== null && cWin !== null ? pWin - cWin : 0) || cScore - pScore || pLives - cLives;
    }
    const verdict = diff > 0 ? 'win' : diff < 0 ? 'loss' : 'tie';

    return {
      verdict,
      playerScore: pScore,
      playerLives: pLives,
      challengerScore: cScore,
      challengerLives: cLives,
      maxScore: challenge.maxScore,
      challengerName: challenge.name || '',
    };
  }

  const normSlug = (s) => (typeof s === 'string' ? s.trim().toLowerCase() : '');
  const matchesScope = (r, gId, pNum, slug) =>
    Boolean(
      r &&
      (!r.gameId || r.gameId === gId) &&
      (!pNum || !r.puzzleNum || r.puzzleNum === pNum) &&
      normSlug(r.leagueSlug) === slug
    );

  function getChallengeSessionKey(gameId, puzzleNum, leagueSlug = '') {
    if (!gameId || gameId === 'lobby') return '';
    const slug = normSlug(leagueSlug);
    return `${CHALLENGE_SESSION_PREFIX}${gameId}${slug ? `_league_${slug}` : ''}_${puzzleNum || 0}`;
  }

  function readSessionChallenge(key) {
    if (!key) return null;
    try {
      const raw = sessionStorage.getItem(key);
      const data = raw && JSON.parse(raw);
      const validated =
        data && typeof data === 'object'
          ? decodeChallengePayload(encodeChallengePayload(data))
          : null;
      return (
        validated &&
        Object.assign(validated, {
          gameId: data.gameId || '',
          puzzleNum: Number(data.puzzleNum) || 0,
          leagueSlug: normSlug(data.leagueSlug),
          dismissed: Boolean(data.dismissed),
        })
      );
    } catch (_) {
      return null;
    }
  }

  function writeSessionChallenge(key, record) {
    if (!key || !record) return;
    try {
      sessionStorage.setItem(key, JSON.stringify(record));
    } catch (_) {}
  }

  function getActiveChallenge(gameId, puzzleNum, leagueSlug) {
    const meta = getActiveGameMetadata();
    const gId = gameId || meta.gameId;
    const pNum = puzzleNum != null ? Number(puzzleNum) : meta.puzzleNum;
    const slug = normSlug(leagueSlug !== undefined ? leagueSlug : meta.leagueSlug);
    if (matchesScope(runtimeState.activeChallenge, gId, pNum, slug)) {
      return runtimeState.activeChallenge;
    }
    const stored = readSessionChallenge(getChallengeSessionKey(gId, pNum, slug));
    if (matchesScope(stored, gId, pNum, slug)) {
      runtimeState.activeChallenge = stored;
      return stored;
    }
    return null;
  }

  function syncChallengePuzzleNum(puzzleNum, gameId, leagueSlug) {
    const c = getActiveChallenge(gameId, puzzleNum, leagueSlug);
    if (c) renderChallengeBanner(c);
    return c;
  }

  function dismissChallengeBanner() {
    const b = $id('fa-challenge-banner');
    if (b) b.remove ? b.remove() : b.classList?.add('hidden');
    const active = runtimeState.activeChallenge;
    if (!active) return;
    const meta = getActiveGameMetadata();
    const slug = normSlug(meta.leagueSlug);
    const mGid = meta.gameId && meta.gameId !== 'lobby' ? meta.gameId : active.gameId;
    if (!matchesScope(active, mGid, meta.puzzleNum, slug)) return;
    const was = active.dismissed;
    active.dismissed = true;
    active.leagueSlug = slug;
    writeSessionChallenge(getChallengeSessionKey(active.gameId, active.puzzleNum, slug), active);
    if (!was) {
      trackEvent('challenge_banner_dismissed', {
        gameId: active.gameId,
        puzzleNum: active.puzzleNum,
      });
    }
  }

  function renderChallengeBanner(challenge) {
    if (!challenge || challenge.dismissed || typeof document === 'undefined') return null;
    const livesBar = $id('fa-lives-bar');
    const lp = livesBar?.parentNode;
    const mainEl = lp?.insertBefore ? null : document.querySelector?.('main');
    const anchorParent = lp?.insertBefore ? lp : mainEl?.insertBefore ? mainEl : null;
    if (!anchorParent) return null;
    const firstSec = mainEl?.querySelector?.('section');
    const anchorBefore =
      anchorParent === lp
        ? livesBar
        : firstSec?.parentNode === mainEl
          ? firstSec.nextSibling
          : mainEl.firstChild;

    const isEs = isSpanishLocale();
    const lang = isEs ? 'es' : 'en';
    const { score, maxScore, lives, name } = challenge;
    const safeName = name ? escapeStatsHtml(name) : '';
    const statsStr = `${score}/${maxScore} (${lives} ❤️)`;
    const bannerLabel = _tKey(
      'challenge_banner_aria',
      isEs ? 'Reto de un amigo' : 'Friend challenge',
      {},
      lang
    );
    const dismissLabel = _tKey(
      'challenge_dismiss_aria',
      isEs ? 'Ocultar reto' : 'Dismiss challenge',
      {},
      lang
    );
    const msgText = safeName
      ? _tKey(
          'challenge_banner_named',
          isEs
            ? `${safeName} te retó · Supera ${statsStr}`
            : `${safeName} challenged you · Beat ${statsStr}`,
          { name: safeName, score, maxScore, lives },
          lang
        )
      : _tKey(
          'challenge_banner_anon',
          isEs ? `Reto de amigo · Supera ${statsStr}` : `Friend Challenge · Beat ${statsStr}`,
          { score, maxScore, lives },
          lang
        );

    let banner = $id('fa-challenge-banner');
    if (!banner) {
      banner = $el('div');
      banner.id = 'fa-challenge-banner';
      banner.setAttribute?.('role', 'region');
      anchorParent.insertBefore(banner, anchorBefore || null);
    }
    banner.classList?.remove('hidden');
    banner.setAttribute?.('aria-label', bannerLabel);
    banner.innerHTML =
      `<div class="fa-challenge-banner-body">` +
      `${faIconSvg(ICON_EMOJI_EVENTS, 18, 'fa-challenge-banner-icon shrink-0')}` +
      `<span class="fa-challenge-banner-text">${msgText}</span>` +
      `</div>` +
      `<button id="fa-challenge-dismiss-btn" type="button" class="fa-challenge-dismiss-btn" aria-label="${escapeStatsHtml(dismissLabel)}">` +
      `${faIconSvg(ICON_CLOSE, 18)}` +
      `</button>`;

    const dismissBtn =
      $id('fa-challenge-dismiss-btn') || banner.querySelector?.('#fa-challenge-dismiss-btn');
    if (dismissBtn) dismissBtn.onclick = dismissChallengeBanner;
    return banner;
  }

  const isPendingLeagueLoad = (gameId) =>
    Boolean(
      typeof window !== 'undefined' &&
      window.FootyLeagueMode?.parseLeagueParams?.(
        window.location?.search,
        window.location?.pathname,
        gameId
      ) &&
      !window.FootyLeagueMode.active
    );

  function initChallenge() {
    if (typeof window === 'undefined' || !window.location) return null;
    const meta = getActiveGameMetadata();
    if (
      !meta.gameId ||
      meta.gameId === 'lobby' ||
      !GAMES_REGISTRY.some((g) => g.id === meta.gameId) ||
      isPendingLeagueLoad(meta.gameId)
    ) {
      runtimeState.activeChallenge = null;
      return null;
    }

    const leagueSlug = normSlug(meta.leagueSlug);
    const key = getChallengeSessionKey(meta.gameId, meta.puzzleNum, leagueSlug);
    let rawParam = null;
    try {
      const { hash = '', search = '' } = window.location;
      rawParam =
        new URLSearchParams(hash.replace('#', '')).get('c') ?? new URLSearchParams(search).get('c');
    } catch (_) {}

    if (rawParam !== null) {
      const decoded = decodeChallengePayload(rawParam);
      if (!decoded) {
        runtimeState.activeChallenge = null;
        trackEvent('challenge_link_invalid', {
          gameId: meta.gameId,
          puzzleNum: meta.puzzleNum,
        });
        return null;
      }
      const existing = readSessionChallenge(key);
      const isSameAsStored =
        existing &&
        normSlug(existing.leagueSlug) === leagueSlug &&
        'score,maxScore,lives,outcome,name'.split(',').every((f) => existing[f] === decoded[f]);
      const record = Object.assign(decoded, {
        gameId: meta.gameId,
        puzzleNum: meta.puzzleNum,
        leagueSlug,
        dismissed: isSameAsStored ? existing.dismissed : false,
      });
      runtimeState.activeChallenge = record;
      writeSessionChallenge(key, record);
      renderChallengeBanner(record);
      if (!isSameAsStored) {
        trackEvent('challenge_link_opened', {
          gameId: meta.gameId,
          puzzleNum: meta.puzzleNum,
          extraDetails: `challenger_score: ${decoded.score}/${decoded.maxScore} | challenger_lives: ${decoded.lives} | challenger_outcome: ${decoded.outcome}`,
        });
      }
      return record;
    }

    runtimeState.activeChallenge = null;
    return syncChallengePuzzleNum(meta.puzzleNum, meta.gameId, leagueSlug);
  }

  // ── Module: src/footy-ui/js/share.js ──
  // Standardised Game-Specific Share Cards, WhatsApp Share & Clipboard Fallbacks

  // ────────────────────────────────────────────────────────
  // 4. FootyShare — Standardised Game-Specific Share Cards
  // ────────────────────────────────────────────────────────
  /**
   * Constructs a clean permanent puzzle-numbered share URL with utm_source, utm_medium=social_share,
   * and utm_campaign=<gameId>. Canonicalizes same-origin rolling URLs to /games/{gameId}_p{puzzleNum}.html
   * (or /es/games/...) when puzzleNum is known, and strips existing tracking parameters to prevent compounding.
   */
  function buildShareUrl(rawUrl, source, gameId, puzzleNum, challengePayload) {
    const encodedChallenge = challengePayload ? encodeChallengePayload(challengePayload) : '';
    let base = rawUrl;
    if (!base) {
      if (typeof window !== 'undefined' && window.location) {
        const { hostname: host, pathname: path, search = '', href } = window.location;
        base =
          host === 'playmaker.best' || host === 'www.playmaker.best' || !path || path === '/'
            ? href
            : 'https://playmaker.best' +
              (path.startsWith('/') ? path : '/' + path) +
              (search || '');
      } else {
        base = 'https://playmaker.best/';
      }
    }
    const resolveCampaignGameId = (pathname) => {
      if (gameId && typeof gameId === 'string' && gameId.trim()) return gameId.trim();
      const match =
        typeof pathname === 'string' &&
        pathname.match(/\/games\/([a-zA-Z0-9_-]+?)(?:_(?:d|p)\d+)?\.html/);
      if (match && match[1]) return match[1];
      try {
        const meta = getActiveGameMetadata();
        if (meta && meta.gameId && meta.gameId !== 'lobby') return meta.gameId;
      } catch (_) {}
      return '';
    };
    const resolvePuzzleNum = (pathname) => {
      const explicitNum = Number(puzzleNum);
      if (Number.isInteger(explicitNum) && explicitNum > 0) return explicitNum;
      const permMatch = typeof pathname === 'string' && pathname.match(/_p(\d+)\.html$/);
      if (permMatch && parseInt(permMatch[1], 10) > 0) return parseInt(permMatch[1], 10);
      try {
        const meta = getActiveGameMetadata();
        if (meta && Number.isInteger(meta.puzzleNum) && meta.puzzleNum > 0) return meta.puzzleNum;
      } catch (_) {}
      return 0;
    };
    const resolveLangPrefix = (pathname) =>
      (typeof pathname === 'string' && (pathname === '/es' || pathname.startsWith('/es/'))) ||
      (!rawUrl && isSpanishLocale())
        ? '/es/'
        : '/';
    const buildPermBase = (pathname, gId, pNum) =>
      `https://playmaker.best${resolveLangPrefix(pathname)}games/${gId}_p${pNum}.html`;
    const buildLeagueBase = (pathname, gId) =>
      `https://playmaker.best${resolveLangPrefix(pathname)}games/${gId}.html`;
    try {
      const parsed = new URL(base, 'https://playmaker.best');
      const resolvedGameId = resolveCampaignGameId(parsed.pathname);
      const resolvedPuzzleNum = resolvePuzzleNum(parsed.pathname);
      const isSameOriginOrLocal =
        parsed.hostname === 'playmaker.best' ||
        parsed.hostname === 'www.playmaker.best' ||
        parsed.hostname === 'localhost' ||
        parsed.hostname === '127.0.0.1' ||
        (typeof window !== 'undefined' &&
          window.location &&
          parsed.hostname === window.location.hostname);

      const queryLeague = (parsed.searchParams.get('league') || '').trim().toLowerCase();
      const rawActiveLeague =
        typeof window !== 'undefined' && window.FootyLeagueMode && window.FootyLeagueMode.active
          ? window.FootyLeagueMode.active
          : null;
      const psp = parsed.searchParams;
      const isArchivePath = /_(?:p|d)\d+\.html$/i.test(parsed.pathname);
      const activeLeague =
        rawActiveLeague?.slug &&
        !isArchivePath &&
        (!rawActiveLeague.gameId || !resolvedGameId || rawActiveLeague.gameId === resolvedGameId)
          ? rawActiveLeague
          : null;
      const leagueSlug =
        queryLeague || (activeLeague ? String(activeLeague.slug).trim().toLowerCase() : '');

      let targetUrl;
      if (isSameOriginOrLocal && resolvedGameId && leagueSlug) {
        targetUrl = new URL(buildLeagueBase(parsed.pathname, resolvedGameId));
        const tsp = targetUrl.searchParams;
        tsp.set('league', leagueSlug);
        const leagueMatch =
          (psp.get('match') || '').trim() ||
          (resolvedGameId === 'linem_up' && activeLeague?.matchId
            ? String(activeLeague.matchId).trim()
            : '');
        if (leagueMatch) {
          tsp.set('match', leagueMatch);
        } else {
          const parsedQueryPage = parseInt((psp.get('p') || psp.get('idx') || '').trim(), 10);
          const queryPage =
            Number.isInteger(parsedQueryPage) && parsedQueryPage > 0 ? parsedQueryPage : 0;
          const activePage =
            activeLeague && Number.isInteger(activeLeague.index) && activeLeague.index >= 0
              ? activeLeague.index + 1
              : 0;
          const leaguePage =
            queryPage || activePage || (resolvedPuzzleNum > 0 ? resolvedPuzzleNum : 0);
          if (leaguePage > 0) tsp.set('p', String(leaguePage));
        }
      } else if (isSameOriginOrLocal && resolvedGameId && resolvedPuzzleNum > 0) {
        targetUrl = new URL(buildPermBase(parsed.pathname, resolvedGameId, resolvedPuzzleNum));
      } else {
        targetUrl = parsed;
      }

      const sp = targetUrl.searchParams;
      ['utm_source', 'utm_medium', 'utm_campaign', 'ref', 'source', 'c'].forEach((k) =>
        sp.delete(k)
      );
      if (source) {
        sp.set('utm_source', source);
        sp.set('utm_medium', 'social_share');
        if (resolvedGameId) sp.set('utm_campaign', resolvedGameId);
      }
      if (encodedChallenge) {
        targetUrl.hash = `c=${encodedChallenge}`;
      } else if (new URLSearchParams(targetUrl.hash.slice(1)).has('c')) {
        targetUrl.hash = '';
      }
      return targetUrl.toString();
    } catch (e) {
      const clean = (base || 'https://playmaker.best/').split('#')[0].split('?')[0];
      const resolvedGameId = resolveCampaignGameId(clean);
      const resolvedPuzzleNum = resolvePuzzleNum(clean);
      const finalBase =
        resolvedGameId && resolvedPuzzleNum > 0
          ? buildPermBase(clean, resolvedGameId, resolvedPuzzleNum)
          : clean;
      const parts = [];
      if (source) {
        parts.push(`utm_source=${encodeURIComponent(source)}`, 'utm_medium=social_share');
        if (resolvedGameId) parts.push(`utm_campaign=${encodeURIComponent(resolvedGameId)}`);
      }
      const query = parts.length ? `${finalBase}?${parts.join('&')}` : finalBase;
      return encodedChallenge ? `${query}#c=${encodeURIComponent(encodedChallenge)}` : query;
    }
  }

  function _buildChallengePayloadFromOpts(opts) {
    if (!opts || opts.includeChallenge === false) return null;
    if (opts.challengePayload && typeof opts.challengePayload === 'object') {
      return opts.challengePayload;
    }
    const score = opts.score;
    const maxScore = opts.maxScore !== undefined ? opts.maxScore : 10;
    if (
      score === undefined ||
      score === null ||
      !Number.isInteger(Number(maxScore)) ||
      Number(maxScore) < 1
    ) {
      return null;
    }
    const won = !!opts.won;
    const outcome = opts.outcome || (won ? 'win' : opts.isPartial ? 'partial' : 'loss');
    const lives = opts.lives !== undefined && opts.lives !== null ? opts.lives : 0;
    const name = opts.challengerName !== undefined ? opts.challengerName : getChallengeName();
    return { score, maxScore, lives, outcome, name };
  }

  function _trackShareEvent(method, shareChannel, shareUrl, gameId, opts) {
    const shareSurface = (opts && (opts.shareSurface || opts.share_surface)) || '';
    const eventParams = {
      method,
      shareChannel,
      shareUrl,
      extraDetails: `share_channel: ${shareChannel}`,
      gameId,
      won: opts.won,
      outcome: opts.outcome || (opts.won ? 'win' : opts.isPartial ? 'partial' : 'loss'),
      score: opts.score,
      maxScore: opts.maxScore,
      lives: opts.lives,
    };
    if (shareSurface) {
      eventParams.share_surface = shareSurface;
    }
    trackEvent('share', eventParams);
  }

  function buildShareText(opts, source) {
    opts = opts || runtimeState.lastEndGameOpts || {};
    const meta = getActiveGameMetadata();
    const gameId = opts.gameId || meta.gameId;
    const puzzleNum = opts.puzzleNum !== undefined ? opts.puzzleNum : meta.puzzleNum;
    const score = opts.score !== undefined ? opts.score : 0;
    const maxScore = opts.maxScore !== undefined ? opts.maxScore : 10;
    const won = !!opts.won;
    const outcome = opts.outcome || (won ? 'win' : opts.isPartial ? 'partial' : 'loss');
    const isPartial = outcome === 'partial';
    const lives = opts.lives !== undefined ? opts.lives : 0;
    const shareSource = source || opts.shareSource || opts.source || 'share';
    const challengePayload = _buildChallengePayloadFromOpts(opts);
    const url = buildShareUrl(opts.url, shareSource, gameId, puzzleNum, challengePayload);
    const isEs = isSpanishLocale();

    const regEntry = GAMES_REGISTRY.find((g) => g.id === gameId);
    const fallbackGameName =
      opts.gameName ||
      (regEntry
        ? _tKey(regEntry.nameKey, regEntry.defaultName, regEntry.defaultName, isEs ? 'es' : 'en')
        : isEs
          ? 'Trivia de Fútbol'
          : 'Daily Football Quiz');

    let resolvedSharePath = '';
    if (opts.url) {
      try {
        resolvedSharePath = new URL(opts.url, 'https://playmaker.best').pathname;
      } catch (_) {
        resolvedSharePath = String(opts.url).split('?')[0].split('#')[0];
      }
    } else if (typeof window !== 'undefined' && window.location && window.location.pathname) {
      resolvedSharePath = window.location.pathname;
    }
    const isArchiveRoute = /_(?:p|d)\d+\.html$/i.test(resolvedSharePath);
    const rawActiveLeague =
      typeof window !== 'undefined' && window.FootyLeagueMode && window.FootyLeagueMode.active
        ? window.FootyLeagueMode.active
        : null;
    const activeLeagueName =
      rawActiveLeague?.slug &&
      rawActiveLeague?.leagueName &&
      !isArchiveRoute &&
      (!rawActiveLeague.gameId || !gameId || rawActiveLeague.gameId === gameId)
        ? String(rawActiveLeague.leagueName).trim()
        : '';
    const leaguePrefix = activeLeagueName ? `${activeLeagueName} · ` : '';

    const titleFor = (en, es) =>
      `⚽ Playmaker: ${leaguePrefix}${isEs ? es || en : en} #${puzzleNum}`;
    const livesTag = ` · ❤️ ${lives} ${isEs ? 'vidas' : 'left'}`;
    const ratio = `${score}/${maxScore}`;
    const statusFor = (winText, partialText, lossText) =>
      `${won ? winText : isPartial ? partialText : lossText}${livesTag}`;
    const statusByUnit = (winText, partialTitle, unit) =>
      statusFor(winText, `🎖️ ${partialTitle} · ${ratio} ${unit}`, `🎯 ${ratio} ${unit}`);

    let titleLine;
    let subLine = '';
    const emojiGrid = opts.customEmojiGrid
      ? remapEmojiGrid(opts.customEmojiGrid)
      : buildEmojiGrid(score, maxScore, won, isPartial);
    let statusLine;
    const challengeLine = isEs
      ? _tKey('share_challenge', '¿Puedes superar mi puntuación?')
      : 'Can you beat my score?';

    switch (gameId) {
      case 'top_transfers': {
        titleLine = titleFor('Top Transfers', 'Top Fichajes');
        const target =
          opts.targetName ||
          (typeof DAILY_TRANSFER_GAME !== 'undefined'
            ? DAILY_TRANSFER_GAME.name
            : isEs
              ? 'Fichajes Récord'
              : 'Record Transfers');
        subLine = `🏛️ ${target}: ${isEs ? 'Fichajes Récord' : 'Record Transfers'}`;
        statusLine = isEs
          ? statusByUnit(
              `🏆 ¡TODOS LOS ${maxScore} FICHAJES ENCONTRADOS!`,
              '¡TABLERO COMPLETADO!',
              'fichajes encontrados'
            )
          : statusByUnit(
              `🏆 ALL ${maxScore} TRANSFERS FOUND!`,
              'BOARD CLEARED!',
              'transfers found'
            );
        break;
      }
      case 'transfer_destination': {
        titleLine = titleFor('Transfer Destination', 'Destino de Fichaje');
        subLine = isEs
          ? `🧭 Trayectoria del Jugador (${maxScore} Fichajes)`
          : `🧭 Mystery Player Career Path (${maxScore} Transfers)`;
        statusLine = isEs
          ? statusByUnit(
              '🌟 ¡TRAYECTORIA COMPLETADA!',
              '¡TRAYECTORIA SUPERADA!',
              'clubes adivinados'
            )
          : statusByUnit(
              '🌟 CAREER PATH COMPLETED!',
              'CAREER SURVIVED!',
              'clubs guessed backwards'
            );
        break;
      }
      case 'club_connect': {
        titleLine = titleFor('Club Connect', 'Conexión de Clubes');
        subLine = isEs ? '🔍 Conexión de Club Misterioso' : '🔍 Mystery Club Connection';
        statusLine = won
          ? (isEs
              ? `✨ ¡CONECTADO EN ${score} PISTA${score > 1 ? 'S' : ''}!`
              : `✨ CONNECTED IN ${score} REVEAL${score > 1 ? 'S' : ''}!`) + livesTag
          : isEs
            ? '❌ Conexión Fallida · 💔 Sin vidas'
            : '❌ Connection Missed · 💔 Out of lives';
        break;
      }
      case 'player_chain': {
        titleLine = titleFor('Player Chain', 'Cadena de Jugadores');
        subLine = isEs
          ? `🔗 Cadena de Compañeros (${maxScore} Pasos)`
          : `🔗 Teammate Chain (${maxScore} Steps)`;
        statusLine = opts.didInstantWin
          ? isEs
            ? '⭐️ ¡VICTORIA DIRECTA! · 🎯 ¡Conexión en 1 solo paso!'
            : '⭐️ INSTANT WIN! · 🎯 1-step direct teammate connection!'
          : isEs
            ? statusByUnit('✅ ¡CADENA PERFECTA!', '¡CADENA SUPERADA!', 'pasos resueltos')
            : statusByUnit('✅ PERFECT CHAIN!', 'CHAIN SURVIVED!', 'steps solved');
        break;
      }
      case 'top_scorers': {
        titleLine = titleFor('Top Scorers', 'Máximos Goleadores');
        const target =
          opts.targetName ||
          (typeof DAILY_SCORERS_GAME !== 'undefined'
            ? `${DAILY_SCORERS_GAME.league} ${DAILY_SCORERS_GAME.season}`
            : isEs
              ? 'Bota de Oro'
              : 'Golden Boot');
        subLine = `🏆 ${target} ${isEs ? 'Bota de Oro' : 'Golden Boot'}`;
        statusLine = isEs
          ? statusByUnit(
              `👑 ¡TODOS LOS ${maxScore} GOLEADORES ENCONTRADOS!`,
              '¡TABLERO COMPLETADO!',
              'goleadores adivinados'
            )
          : statusByUnit(
              `👑 ALL ${maxScore} TOP SCORERS FOUND!`,
              'BOARD CLEARED!',
              'top scorers guessed'
            );
        break;
      }
      case 'passport_fc': {
        titleLine = titleFor('Passport FC', 'Pasaporte FC');
        const club =
          opts.targetName ||
          (typeof DAILY_PASSPORT_GAME !== 'undefined'
            ? DAILY_PASSPORT_GAME.club
            : isEs
              ? 'Pasaporte de Club'
              : 'Club Passport');
        subLine = `✈️ ${isEs ? 'Pasaporte de Club' : 'Club Passport'}: ${club}`;
        statusLine = isEs
          ? statusByUnit('🌟 ¡PASAPORTE COMPLETADO!', '¡PASAPORTE SUPERADO!', 'sellos obtenidos')
          : statusByUnit('🌟 PASSPORT COMPLETED!', 'LADDER SURVIVED!', 'stamps collected');
        break;
      }
      case 'played_with': {
        titleLine = titleFor('Played With', 'Jugó Con');
        subLine = isEs ? '🤝 Compañeros del Jugador Misterioso' : '🤝 Mystery Player Teammates';
        statusLine = isEs
          ? statusFor(
              `🏆 ¡JUGADOR MISTERIOSO ADIVINADO! (${ratio})`,
              `🎖️ ${ratio}`,
              '❌ Jugador Misterioso Fallado'
            )
          : statusFor(
              `🏆 MYSTERY PLAYER SOLVED! (${ratio})`,
              `🎖️ ${ratio}`,
              '❌ Mystery Player Missed'
            );
        break;
      }
      case 'this_and_that': {
        titleLine = titleFor('This & That', 'Esto y Aquello');
        const rawTarget = (opts.targetName || '').trim();
        subLine =
          !rawTarget || /^(this\s*&\s*that|esto\s+y\s+aquello)$/i.test(rawTarget)
            ? isEs
              ? '🔀 Intersección de Futbolistas'
              : '🔀 Footballer Intersection'
            : `🔀 ${rawTarget}`;
        statusLine = isEs
          ? statusByUnit(
              `🏆 ¡TODOS LOS ${maxScore} JUGADORES ENCONTRADOS!`,
              '¡INTERSECCIÓN SUPERADA!',
              'jugadores encontrados'
            )
          : statusByUnit(
              `🏆 ALL ${maxScore} PLAYERS FOUND!`,
              'INTERSECTION SURVIVED!',
              'players found'
            );
        break;
      }
      case 'anyone_but': {
        titleLine = titleFor('Anyone But', 'Cualquiera Menos');
        const excluded =
          opts.targetName ||
          (typeof DAILY_ANYONE_BUT_GAME !== 'undefined'
            ? DAILY_ANYONE_BUT_GAME.excluded_player
            : '');
        subLine = excluded
          ? `🚫 ${excluded}`
          : isEs
            ? '🚫 Trivia Inversa'
            : '🚫 Inverse Football Trivia';
        statusLine = isEs
          ? statusByUnit(
              `🏆 ¡TODAS LAS ${maxScore} CASILLAS CONQUISTADAS!`,
              '¡TABLAS SUPERADAS!',
              'resueltas'
            )
          : statusByUnit(`🏆 ALL ${maxScore} SLOTS CONQUERED!`, 'TABLES SURVIVED!', 'solved');
        break;
      }
      case 'linem_up': {
        titleLine = titleFor("Lin'em Up", 'Once Inicial');
        const clash =
          opts.targetName ||
          (typeof DAILY_LINEM_UP_GAME !== 'undefined'
            ? `${DAILY_LINEM_UP_GAME.clash_name} (${DAILY_LINEM_UP_GAME.season})`
            : isEs
              ? 'Alineación Histórica'
              : 'Historic Lineup');
        subLine = `🏆 ${clash}`;
        statusLine = isEs
          ? statusByUnit(
              `🏆 ¡TODOS LOS ${maxScore} TITULARES ENCONTRADOS!`,
              '¡ALINEACIÓN SUPERADA!',
              'titulares acertados'
            )
          : statusByUnit(
              `🏆 ALL ${maxScore} STARTERS FOUND!`,
              'LINEUP SURVIVED!',
              'starters solved'
            );
        break;
      }
      case 'teammates': {
        titleLine = titleFor('Teammates', 'Compañeros');
        const starName =
          (opts.targetName || '').trim() ||
          (typeof TEAMMATES_DATA !== 'undefined' && TEAMMATES_DATA?.main_player?.name
            ? String(TEAMMATES_DATA.main_player.name).trim()
            : isEs
              ? 'Estrella del Día'
              : "Today's Star");
        subLine = `📸 ${starName}`;
        const isFullWin = outcome === 'win' || (won && !isPartial);
        statusLine = isEs
          ? isFullWin
            ? `🏆 ¡TODOS LOS ${maxScore} COMPAÑEROS ADIVINADOS!`
            : `${isPartial ? '🎖️' : '🎯'} ${ratio} compañeros adivinados`
          : isFullWin
            ? `🏆 ALL ${maxScore} TEAMMATES NAMED!`
            : `${isPartial ? '🎖️' : '🎯'} ${ratio} teammates named`;
        break;
      }
      case 'more_or_less': {
        titleLine = titleFor('More or Less', 'Más o Menos');
        statusLine = isEs
          ? statusFor(
              `🏆 ¡CADENA COMPLETADA! ${ratio}`,
              `🎖️ ¡CADENA SUPERADA! · ${ratio} comparaciones correctas`,
              `📊 ${ratio} comparaciones correctas`
            )
          : statusFor(
              `🏆 CHAIN CONQUERED! ${ratio}`,
              `🎖️ CHAIN SURVIVED! · ${ratio} comparisons right`,
              `📊 ${ratio} comparisons right`
            );
        break;
      }
      default: {
        titleLine = titleFor(fallbackGameName);
        const unit = isEs ? 'correctos' : 'correct';
        statusLine = statusFor(`✅ ${ratio} ${unit}`, `🎖️ ${ratio} ${unit}`, `❌ ${ratio} ${unit}`);
        break;
      }
    }

    let rarityLine = '';
    if (
      ['passport_fc', 'this_and_that', 'anyone_but', 'player_chain'].includes(gameId) &&
      Number.isFinite(opts.rarityScore)
    ) {
      const roundedRarity = Math.round(opts.rarityScore);
      const tierLabel =
        opts.rarityTier || (opts.rarityTierKey ? _tKey(opts.rarityTierKey, '') : '');
      rarityLine = tierLabel
        ? _tKey('rarity_share_line', `💎 Rarity Score: ${roundedRarity} (${tierLabel})`, {
            score: roundedRarity,
            tier: tierLabel,
          })
        : `💎 ${isEs ? 'Rareza' : 'Rarity Score'}: ${roundedRarity}`;
    }

    return [titleLine, subLine, emojiGrid, statusLine, rarityLine, challengeLine, `🔗 ${url}`]
      .filter(Boolean)
      .join('\n');
  }

  function isMobileOrTouchDevice() {
    if (typeof navigator === 'undefined') return false;
    if (typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 0) return true;
    const ua = typeof navigator.userAgent === 'string' ? navigator.userAgent : '';
    if (/Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
      return true;
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        if (window.matchMedia('(pointer: coarse)').matches) return true;
      } catch (_) {}
    }
    return false;
  }

  function _buildShareUrlForOpts(opts, shareSource, gameId, puzzleNum) {
    return buildShareUrl(
      opts.url,
      shareSource,
      gameId,
      puzzleNum,
      _buildChallengePayloadFromOpts(opts)
    );
  }

  function _performClipboardShare(opts, shareSource, resolvedGameId, resolvedPuzzleNum) {
    const text = buildShareText(opts, shareSource);
    const shareUrl = _buildShareUrlForOpts(opts, shareSource, resolvedGameId, resolvedPuzzleNum);
    const copiedMsg = _tKey('copied_toast', 'Copied result to clipboard!');
    const runFallback = () => {
      const copied = _fallbackShare(text);
      _trackShareEvent(
        copied ? 'clipboard' : 'manual_copy_fallback',
        shareSource,
        shareUrl,
        resolvedGameId,
        opts
      );
    };
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        Promise.resolve(navigator.clipboard.writeText(text))
          .then(() => {
            toast(copiedMsg, 'success');
            _trackShareEvent('clipboard', shareSource, shareUrl, resolvedGameId, opts);
          })
          .catch(runFallback);
      } catch (_) {
        runFallback();
      }
    } else {
      runFallback();
    }
  }

  /**
   * Shares the canonical game card via native Web Share API on mobile/touch devices,
   * falling back to clipboard copy on desktop, non-abort errors, or when forceClipboard is set.
   */
  let _lastShareTime = 0;
  function share(opts) {
    const now = Date.now();
    if (now - _lastShareTime < 600) return;
    _lastShareTime = now;

    opts = opts || runtimeState.lastEndGameOpts || {};
    const meta = getActiveGameMetadata();
    const resolvedGameId = opts.gameId || meta.gameId;
    const resolvedPuzzleNum = opts.puzzleNum !== undefined ? opts.puzzleNum : meta.puzzleNum;
    const fallbackSource = opts.source || opts.shareSource || 'share';

    if (
      !opts.forceClipboard &&
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      isMobileOrTouchDevice()
    ) {
      const webShareSource = opts.source || opts.shareSource || 'web_share';
      const fullText = buildShareText(opts, webShareSource);
      const shareUrl = _buildShareUrlForOpts(
        opts,
        webShareSource,
        resolvedGameId,
        resolvedPuzzleNum
      );
      const lines = fullText.split('\n');
      const title = lines[0] || 'Playmaker';
      const lastLine = lines[lines.length - 1].trim().replace(/^🔗\s*/, '');
      const shareBody =
        (lines.length > 1 && lastLine === shareUrl ? lines.slice(0, -1).join('\n').trim() : '') ||
        fullText;
      const onCancel = () =>
        _trackShareEvent('native_share_cancelled', webShareSource, shareUrl, resolvedGameId, opts);

      try {
        Promise.resolve(navigator.share({ title, text: shareBody, url: shareUrl }))
          .then(() => {
            _trackShareEvent('web_share', webShareSource, shareUrl, resolvedGameId, opts);
          })
          .catch((err) => {
            if (err?.name === 'AbortError') return onCancel();
            _performClipboardShare(opts, fallbackSource, resolvedGameId, resolvedPuzzleNum);
          });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return onCancel();
      }
    }

    _performClipboardShare(opts, fallbackSource, resolvedGameId, resolvedPuzzleNum);
  }

  /**
   * Opens WhatsApp with pre-filled share card text.
   */
  let _lastWaTime = 0;
  function shareWhatsApp(opts) {
    const now = Date.now();
    if (now - _lastWaTime < 600) return;
    _lastWaTime = now;

    opts = opts || runtimeState.lastEndGameOpts || {};
    const meta = getActiveGameMetadata();
    const shareSource = 'whatsapp';
    const resolvedGameId = opts.gameId || meta.gameId;
    const resolvedPuzzleNum = opts.puzzleNum !== undefined ? opts.puzzleNum : meta.puzzleNum;
    const text = buildShareText(opts, shareSource);
    const shareUrl = _buildShareUrlForOpts(opts, shareSource, resolvedGameId, resolvedPuzzleNum);
    _trackShareEvent('whatsapp', shareSource, shareUrl, resolvedGameId, opts);
    window.open(
      'https://api.whatsapp.com/send?text=' + encodeURIComponent(text),
      '_blank',
      'noopener,noreferrer'
    );
  }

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

  function buildEmojiGrid(score, maxScore, won, isPartial = false) {
    const cells = [];
    for (let i = 0; i < maxScore; i++) {
      cells.push(i < score ? '🟩' : isPartial ? '🟨' : '⬛');
    }
    const rows = [];
    for (let i = 0; i < cells.length; i += 5) {
      rows.push(cells.slice(i, i + 5).join(''));
    }
    return remapEmojiGrid(rows.join('\n'));
  }

  function _showManualCopyBox(text) {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
    const isEs = isSpanishLocale();
    const promptText = _tKey(
      'manual_copy_prompt',
      isEs ? 'Copia tu resultado manualmente:' : 'Copy your result manually:',
      {},
      isEs ? 'es' : 'en'
    );

    const modal = $id('result-modal');
    const modalCard = modal?.querySelector?.('.fa-modal-card') || modal || document.body;

    let box = $id('fa-manual-copy-box');
    let textarea = $id('fa-manual-copy-textarea');
    let labelEl = $id('fa-manual-copy-label');

    if (!box) {
      box = $el('div');
      box.id = 'fa-manual-copy-box';
      box.className = 'fa-manual-copy-box';

      labelEl = $el('label');
      labelEl.id = 'fa-manual-copy-label';
      labelEl.className = 'fa-manual-copy-label';
      labelEl.setAttribute?.('for', 'fa-manual-copy-textarea');

      textarea = $el('textarea');
      textarea.id = 'fa-manual-copy-textarea';
      textarea.className = 'fa-manual-copy-textarea';
      textarea.readOnly = true;
      textarea.setAttribute?.('readonly', 'readonly');
      textarea.setAttribute?.('rows', '4');
      textarea.setAttribute?.('aria-label', promptText);

      box.appendChild(labelEl);
      box.appendChild(textarea);

      const bitWrapper = $id('bit-wrapper');
      if (modalCard?.insertBefore && bitWrapper?.parentElement === modalCard) {
        modalCard.insertBefore(box, bitWrapper);
      } else {
        modalCard?.appendChild?.(box);
      }
    }

    if (labelEl) labelEl.textContent = promptText;
    box.classList?.remove?.('hidden');
    if (textarea) {
      textarea.value = text;
      textarea.focus?.();
      textarea.select?.();
      try {
        textarea.setSelectionRange?.(0, text.length);
      } catch (_) {}
    }
  }

  function _fallbackShare(text) {
    let copied;
    const ta = $el('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    try {
      ta.select();
      copied = Boolean(document.execCommand('copy'));
    } catch (_) {
      copied = false;
    } finally {
      if (ta.parentNode && typeof ta.parentNode.removeChild === 'function') {
        ta.parentNode.removeChild(ta);
      } else if (document.body && typeof document.body.removeChild === 'function') {
        try {
          document.body.removeChild(ta);
        } catch (_) {}
      }
    }

    if (copied) {
      toast(_tKey('copied_toast', 'Copied to clipboard!'), 'success');
      return true;
    }

    const isEs = isSpanishLocale();
    toast(
      _tKey(
        'copy_failed_toast',
        isEs
          ? 'No se pudo copiar automáticamente. Copia tu resultado abajo.'
          : 'Could not copy automatically. Copy your result below.',
        {},
        isEs ? 'es' : 'en'
      ),
      'error'
    );
    _showManualCopyBox(text);
    return false;
  }

  // ── Module: src/footy-ui/js/var.js ──
  // VAR (Video Assistant Referee) Review System & Wrong Guess Badge Renderer

  // ── VAR System State ──────────────────────────────────────────
  const varState = {
    checkedPlayers: new Set(),
    tokens: 1, // Player starts with 1 token!
    successfulUses: 0, // Number of successful appeals
    maxSuccess: 3, // Hard cap: max 3 successful reviews per game
  };

  const activeWrongGuessesInstances = new Set();

  const ephemeralVarToken = (() => {
    const c = typeof crypto !== 'undefined' && crypto;
    if (c && c.randomUUID) return c.randomUUID();
    if (c && c.getRandomValues) {
      return Array.from(c.getRandomValues(new Uint8Array(16)), (b) =>
        b.toString(16).padStart(2, '0')
      ).join('');
    }
    return (Math.random().toString(16).slice(2) + Date.now().toString(16)).slice(0, 32);
  })();

  function canAppealGuessWithVar(normGuess) {
    if (!normGuess) return false;
    return (
      varState.tokens > 0 &&
      varState.successfulUses < varState.maxSuccess &&
      !varState.checkedPlayers.has(normGuess)
    );
  }

  function createVarLifecycleController(cfg = {}) {
    const defMs =
      typeof cfg.defaultDelayMs === 'number' && cfg.defaultDelayMs >= 0 ? cfg.defaultDelayMs : 5800;
    let timer = null;
    let suppress = false;
    let lastLc = null;
    let lastEnd = null;
    const isOver = (o) => {
      const f = o !== undefined ? o : cfg.isGameOver;
      return typeof f === 'function' ? Boolean(f()) : Boolean(f);
    };
    const getLc = (o) =>
      o || (typeof cfg.getLivesCtrl === 'function' ? cfg.getLivesCtrl() : lastLc);
    const getEnd = (o) =>
      typeof o === 'function' ? o : typeof cfg.onEndGame === 'function' ? cfg.onEndGame : lastEnd;
    const canOfferVar = (g) => Boolean(g) && canAppealGuessWithVar(normalizeStr(g));
    const clearPendingLoss = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const schedulePendingLoss = (ms = defMs, ov = {}) => {
      clearPendingLoss();
      timer = setTimeout(
        () => {
          timer = null;
          if (isOver(ov.isGameOver)) return;
          const lc = getLc(ov.livesCtrl);
          if (lc?.isDead && !lc.isDead()) return;
          if (
            typeof document !== 'undefined' &&
            document.querySelector?.('.fa-var-modal-backdrop')
          ) {
            schedulePendingLoss(1000, ov);
            return;
          }
          getEnd(ov.onEndGame)?.();
        },
        typeof ms === 'number' && ms >= 0 ? ms : defMs
      );
    };
    const handleLifeLoss = ({
      livesCtrl,
      guessName,
      onEndGame,
      delayMs = defMs,
      amount = 1,
    } = {}) => {
      const lc = getLc(livesCtrl);
      if (lc) lastLc = lc;
      if (typeof onEndGame === 'function') lastEnd = onEndGame;
      if (!lc?.lose) return { isFinalLife: false, varAvailable: false, isDead: false };
      const isFinalLife = lc.get ? lc.get() <= amount : false;
      const varAvailable = isFinalLife && canOfferVar(guessName);
      suppress = varAvailable;
      try {
        lc.lose(amount);
      } finally {
        suppress = false;
      }
      const isDead = Boolean(lc.isDead?.());
      if (isDead && varAvailable) schedulePendingLoss(delayMs, { livesCtrl: lc, onEndGame });
      return { isFinalLife, varAvailable, isDead };
    };
    const guardApproval = ({ isGameOver, expectedStep, getCurrentStep, res, onApprove } = {}) => {
      if (isOver(isGameOver)) return false;
      if (
        expectedStep !== undefined &&
        typeof getCurrentStep === 'function' &&
        expectedStep !== getCurrentStep()
      ) {
        return false;
      }
      if (res !== undefined && (!res || typeof res !== 'object' || res.accepted === false))
        return false;
      const out = typeof onApprove === 'function' ? onApprove(res) : true;
      if (out === false) return false;
      clearPendingLoss();
      return out === undefined ? true : Boolean(out);
    };
    return {
      canOfferVar,
      handleLifeLoss,
      schedulePendingLoss,
      clearPendingLoss,
      guardApproval,
      isAutoDeadSuppressed: () => suppress,
    };
  }

  function refreshAllWrongGuessVarButtons() {
    activeWrongGuessesInstances.forEach((inst) => inst?.refreshVarButtons?.());
  }

  function registerWrongGuessVarAppeal(opts) {
    if (!opts?.guess) return;
    activeWrongGuessesInstances.forEach((inst) => inst?.setVarAppeal?.(opts.guess, opts));
  }

  /**
   * Shows a transient right/wrong answer feedback popup with optional VAR review button.
   * @param {object} opts
   * @param {boolean} opts.isCorrect
   * @param {string} opts.title
   * @param {string} opts.message
   * @param {string} [opts.guess]
   * @param {string} [opts.gameId]
   * @param {number} [opts.puzzleNum]
   * @param {string} [opts.theme]
   * @param {string} [opts.context]
   * @param {boolean} [opts.canVar]
   * @param {Function} [opts.onVarAccepted]
   * @param {Function} [opts.onVarRejected]
   */
  function showFeedback(opts) {
    // Clean up any existing feedback cards to avoid stacking
    document.querySelectorAll('.fa-feedback-backdrop').forEach((el) => el.remove());

    const meta = getActiveGameMetadata();
    const gameId = opts.gameId || meta.gameId;
    const isVarSupportedGame = [
      'top_scorers',
      'top_transfers',
      'player_chain',
      'passport_fc',
      'anyone_but',
      'this_and_that',
      'club_connect',
      'transfer_destination',
    ].includes(gameId);
    const normGuess = opts.guess ? normalizeStr(opts.guess) : '';
    const alreadyChecked = normGuess && varState.checkedPlayers.has(normGuess);
    const hasToken = varState.tokens > 0 && varState.successfulUses < varState.maxSuccess;
    const isVarEligibleGuess =
      !opts.isCorrect && opts.canVar !== false && isVarSupportedGame && Boolean(opts.guess);
    const canShowVar = isVarEligibleGuess && !alreadyChecked && hasToken;

    // Dispatch bottom toast for high visibility across mobile & desktop viewports
    // Suppress toast's own announcement so showFeedback speaks exactly once (with optional VAR note)
    const toastMsg = opts.title
      ? `${opts.title} ${opts.message ? '— ' + opts.message : ''}`
      : opts.message || (opts.isCorrect ? 'Correct!' : 'Incorrect!');
    toast(toastMsg, opts.isCorrect ? 'success' : 'error', { silentAnnounce: true });

    let announceMsg = toastMsg;
    if (canShowVar) {
      const varNote = _tKey(
        'a11y_var_available',
        isSpanishLocale() ? 'Botón de apelación al VAR disponible.' : 'VAR appeal button available.'
      );
      announceMsg = /[.!?]$/.test(toastMsg.trim())
        ? `${toastMsg.trim()} ${varNote}`
        : `${toastMsg.trim()}. ${varNote}`;
    }
    FootyAnnouncer.announce(announceMsg, 'polite');

    if (isVarEligibleGuess) {
      registerWrongGuessVarAppeal(Object.assign({}, opts, { gameId }));
    }

    const backdrop = $el('div');
    backdrop.className = 'fa-feedback-backdrop';

    const card = $el('div');
    card.className = 'fa-feedback-card';

    const color = opts.isCorrect ? '#39ff14' : '#ff4d4d';
    const glow = opts.isCorrect ? 'rgba(57, 255, 20, 0.35)' : 'rgba(255, 77, 77, 0.35)';

    card.style.setProperty('--feedback-color', color);
    card.style.setProperty('--feedback-glow', glow);

    const canShowReportIssue = !opts.isCorrect && !canShowVar;
    const reportIssueLabel = _tKey(
      'feedback_report_issue_link',
      isSpanishLocale() ? 'Reportar problema' : 'Report Issue'
    );

    card.innerHTML =
      `${faIconSvg(opts.isCorrect ? ICON_CHECK_CIRCLE : ICON_CANCEL, 32, 'shrink-0', `color:${color}`)}` +
      `<div style="flex:1;"><h4 class="font-headline text-lg uppercase italic tracking-wide" style="color:${color};margin:0;line-height:1.2;"></h4>` +
      `<p class="text-on-surface-variant text-xs font-semibold" style="margin:4px 0 0;color:#a3a3a3;line-height:1.3;"></p>` +
      (canShowVar
        ? `<div style="margin-top:8px;display:flex;align-items:center;justify-content:space-between;gap:8px;"><button id="fa-feedback-var-btn" class="fa-var-btn" type="button">${faIconSvg(ICON_LIVE_TV, 15)}<span>${_tKey('var_check_btn', 'Check VAR')}</span><span class="fa-var-badge">${_tKey('var_left_badge', '1 left', { count: 1 })}</span></button></div>`
        : canShowReportIssue
          ? `<div><button id="fa-feedback-report-btn" class="fa-report-issue-link" type="button">${faIconSvg(ICON_FLAG, 14)}<span>${reportIssueLabel}</span></button></div>`
          : '') +
      `</div>`;
    const feedbackTitleEl = card.querySelector('h4');
    if (feedbackTitleEl) feedbackTitleEl.textContent = opts.title || '';
    const feedbackMsgEl = card.querySelector('p');
    if (feedbackMsgEl) feedbackMsgEl.textContent = opts.message || '';

    backdrop.appendChild(card);
    document.body.appendChild(backdrop);

    let dismissTimer = null;
    const dismissDelay = canShowVar ? 5500 : canShowReportIssue ? 4000 : 1500;

    function dismiss() {
      if (!backdrop.parentNode) return;
      backdrop.style.opacity = '0';
      backdrop.style.transform = 'translate(-50%, -20px)';
      backdrop.style.transition =
        'opacity 0.25s cubic-bezier(0.4, 0, 1, 1), transform 0.25s cubic-bezier(0.4, 0, 1, 1)';
      setTimeout(() => {
        if (backdrop.parentNode) backdrop.remove();
        refreshAllWrongGuessVarButtons();
      }, 250);
    }

    dismissTimer = setTimeout(dismiss, dismissDelay);

    if (canShowVar) {
      const varBtn = card.querySelector('#fa-feedback-var-btn');
      if (varBtn) {
        varBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          clearTimeout(dismissTimer);
          backdrop.remove();
          startVarReview(opts);
        });
      }
    } else if (canShowReportIssue) {
      const reportBtn = card.querySelector('#fa-feedback-report-btn');
      if (reportBtn) {
        reportBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          clearTimeout(dismissTimer);
          backdrop.remove();
          openFeedback({
            category: 'Wrong / Missing Answer',
            guess: opts.guess || '',
            gameId,
            triggerEl: reportBtn,
          });
        });
      }
    }
  }

  /**
   * Triggers the full VAR Review Modal and dispatches Groq Llama 3.3 verification via Google Apps Script.
   * @param {object} opts
   */
  function startVarReview(opts) {
    const meta = getActiveGameMetadata();
    const gameId = opts.gameId || meta.gameId;
    const puzzleNum = opts.puzzleNum ?? meta.puzzleNum;
    const puzzleId = opts.puzzleId ?? opts.contentPuzzleId ?? meta.puzzleId ?? puzzleNum;
    const normGuess = normalizeStr(opts.guess || '');

    if (!opts.guess) return;

    if (varState.checkedPlayers.has(normGuess)) {
      toast(
        _tKey('var_already_reviewed', `"${opts.guess}" was already reviewed by VAR!`, {
          guess: opts.guess,
        }),
        'info'
      );
      return;
    }

    if (varState.tokens <= 0 || varState.successfulUses >= varState.maxSuccess) {
      toast(_tKey('var_no_checks_left', ''), 'error');
      return;
    }

    // Consume token while review is in flight
    varState.tokens = 0;
    // Mark this player as reviewed for this match (strictly 1 time per player per game)
    varState.checkedPlayers.add(normGuess);
    refreshAllWrongGuessVarButtons();

    // Build Loading Modal DOM
    const modalBackdrop = $el('div');
    modalBackdrop.className = 'fa-var-modal-backdrop';

    const modalCard = $el('div');
    modalCard.className = 'fa-var-modal-card';
    const varT = uiT;
    const M7 = "font-family:'Space Grotesk',monospace;font-weight:700;text-transform:uppercase;";
    const FX = 'display:flex;align-items:center;';

    modalCard.innerHTML =
      `<div style="${FX}justify-content:space-between;margin-bottom:12px;">` +
      `<div style="${FX}gap:8px;">${faIconSvg(ICON_LIVE_TV, 20, '', 'color:#39ff14;')}` +
      `<span style="${M7}font-size:0.75rem;color:#39ff14;letter-spacing:0.08em;">${varT('var_official_review', '')}</span></div>` +
      `<span class="fa-var-badge" id="var-modal-badge">${varT('var_in_review_badge', '')}</span></div>` +
      `<div style="margin-bottom:14px;"><h3 style="font-family:'Anton',Impact,sans-serif;font-size:1.5rem;text-transform:uppercase;letter-spacing:0.03em;margin:0;line-height:1.1;color:#fff;" id="var-modal-title">${varT('var_check_in_progress', '')}</h3>` +
      `<p style="margin:4px 0 0;font-size:0.82rem;color:#a3a3a3;">${varT('var_appealing', '')} <strong id="var-appeal-guess" style="color:#fff;"></strong></p></div>` +
      `<div class="fa-var-monitor" id="var-monitor"><div class="fa-var-scanlines"></div><div class="fa-var-rec-badge"><span class="fa-var-rec-dot"></span><span>${varT('var_room_live', '')}</span></div>` +
      `<img class="fa-var-gif" id="var-gif-img" src="" alt="${varT('var_replay_alt', '')}" style="display:none;" />` +
      `<div id="var-gif-spinner" style="${FX}flex-direction:column;gap:8px;color:#666;">${faIconSvg(ICON_ROTATE_RIGHT, 28, 'animate-spin', 'color:#39ff14;')}` +
      `<span style="font-size:0.7rem;font-family:'Space Grotesk',monospace;letter-spacing:0.05em;color:#888;">${varT('var_loading_replay', '')}</span></div></div>` +
      `<div class="fa-var-pulse-bar" id="var-pulse-bar"><div class="fa-var-pulse-bar-fill"></div></div>` +
      `<div id="var-status-box" style="text-align:center;margin-top:8px;"><p id="var-status-text" style="margin:0;font-size:0.8rem;font-weight:600;color:#a3a3a3;font-family:'Space Grotesk',monospace;letter-spacing:0.04em;">${varT('var_status_connecting', '')}</p></div>` +
      `<div id="var-action-container" style="display:none;margin-top:16px;text-align:center;"><button id="var-dismiss-btn" style="width:100%;padding:12px;border-radius:10px;font-weight:700;font-family:'Space Grotesk',sans-serif;text-transform:uppercase;letter-spacing:0.05em;cursor:pointer;transition:all 0.2s;">${varT('var_continue_match', '')}</button></div>`;

    const appealGuessEl = modalCard.querySelector('#var-appeal-guess');
    if (appealGuessEl) appealGuessEl.textContent = String(opts.guess);

    modalBackdrop.appendChild(modalCard);
    document.body.appendChild(modalBackdrop);

    let varModalClosed = false;
    let retryCountdownTimer = null;
    const clearRetryCountdown = () => {
      if (retryCountdownTimer) {
        clearInterval(retryCountdownTimer);
        retryCountdownTimer = null;
      }
    };
    const dismissVarModal = () => {
      if (varModalClosed) return;
      varModalClosed = true;
      clearRetryCountdown();
      FootyDialog.close(modalBackdrop);
      modalBackdrop.style.opacity = '0';
      modalBackdrop.style.transition = 'opacity 0.2s ease-out';
      setTimeout(() => modalBackdrop.remove(), 200);
    };

    FootyDialog.open(modalBackdrop, {
      labelledBy: 'var-modal-title',
      dismissible: false,
      onRequestClose: dismissVarModal,
    });

    FootyAnnouncer.announce(
      uiT('a11y_var_started', { guess: opts.guess }, `VAR: ${opts.guess}`),
      'polite'
    );

    // Fetch Giphy GIF using search query 'VAR'
    const gifImg = modalCard.querySelector('#var-gif-img');
    const gifSpinner = modalCard.querySelector('#var-gif-spinner');

    fetchGiphyGif('VAR', (gifUrl) => {
      if (gifUrl && gifImg) {
        gifImg.src = gifUrl;
        gifImg.onload = () => {
          gifImg.style.display = 'block';
          if (gifSpinner) gifSpinner.style.display = 'none';
        };
      }
    });

    // Backup fallback GIF if Giphy search is delayed
    setTimeout(() => {
      if (gifSpinner && gifImg && gifImg.style.display === 'none') {
        gifImg.src = 'https://media.giphy.com/media/3o7TKSjRrfIPjeiVyM/giphy.gif';
        gifImg.style.display = 'block';
        gifSpinner.style.display = 'none';
      }
    }, 2200);

    // Rotating status messages while checking
    const statusMsgs = [
      'var_status_connecting',
      'var_status_analyzing',
      'var_status_archive',
      'var_status_pending',
    ].map((k) => uiT(k, 'VAR...'));
    let msgIndex = 0;
    const msgInterval = setInterval(() => {
      msgIndex = (msgIndex + 1) % statusMsgs.length;
      const sEl = modalCard.querySelector('#var-status-text');
      if (sEl && !sEl.dataset.done) {
        sEl.textContent = statusMsgs[msgIndex];
      }
    }, 800);

    // Prepare payload for backend
    const hasConsent = FootyConsent.getConsent() === 'granted';
    const payload = {
      type: 'var_check',
      gameId,
      puzzleNum,
      puzzleId,
      theme: opts.theme || '',
      guess: opts.guess,
      context: opts.context || '',
      url: window.location.href,
    };
    if (opts.step_number != null && opts.step_number !== '') {
      payload.step_number = parseInt(opts.step_number, 10) || 0;
    }
    const trimStr = (v) => (v != null ? String(v).trim() : '');
    const cleanArr = (a) => (Array.isArray(a) ? a.map(trimStr).filter(Boolean) : []);
    if (trimStr(opts.player_id)) payload.player_id = trimStr(opts.player_id);
    if (trimStr(opts.destination_club)) payload.destination_club = trimStr(opts.destination_club);
    if (trimStr(opts.transfer_year)) payload.transfer_year = trimStr(opts.transfer_year);
    if (cleanArr(opts.players).length) payload.players = cleanArr(opts.players);
    if (cleanArr(opts.clubs).length) payload.clubs = cleanArr(opts.clubs);
    if (opts.revealedCount != null && opts.revealedCount !== '') {
      const parsedRevealed = parseInt(opts.revealedCount, 10);
      if (Number.isFinite(parsedRevealed) && parsedRevealed > 0) {
        payload.revealedCount = parsedRevealed;
      }
    }
    if (hasConsent) {
      payload.visitorId = getVisitorId();
      payload.sessionId = getSessionId();
    } else {
      payload.varClientToken = ephemeralVarToken;
    }

    const baseTrack = { gameId, puzzleNum, puzzleId, guess: opts.guess };
    let hasTrackedVarDecision = false;
    trackEvent('var_appeal', {
      ...baseTrack,
      extraDetails: `theme: ${opts.theme || ''} | context: ${opts.context || ''}`,
    });

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = setTimeout(() => controller?.abort(), 35000);

    fetch(FEEDBACK_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      signal: controller?.signal,
    })
      .then((res) => {
        clearTimeout(timeoutId);
        return res.text();
      })
      .then((text) => {
        clearInterval(msgInterval);
        let data;
        try {
          data = JSON.parse(text);
        } catch (jsonErr) {
          console.warn('VAR:', text);
          data = {
            accepted: false,
            isError: true,
            reason: varT('var_invalid_response', 'VAR error.'),
          };
        }
        renderDecision(data);
      })
      .catch((err) => {
        clearTimeout(timeoutId);
        console.error('VAR:', err);
        clearInterval(msgInterval);
        const isTimeout = err?.name === 'AbortError';
        renderDecision(
          {
            accepted: false,
            isError: true,
            reason: varT(isTimeout ? 'var_timeout_error' : 'var_connection_error', 'VAR error.'),
          },
          isTimeout ? 'error: timeout' : 'error: unable to reach VAR review server'
        );
      });

    function renderDecision(result, overrideExtraDetails) {
      const q = (s) => modalCard.querySelector(s);
      const titleEl = q('#var-modal-title');
      const badgeEl = q('#var-modal-badge');
      const monitorEl = q('#var-monitor');
      const statusTextEl = q('#var-status-text');
      const pulseBar = q('#var-pulse-bar');
      const actionCont = q('#var-action-container');
      let dismissBtn = q('#var-dismiss-btn');

      if (statusTextEl) statusTextEl.dataset.done = 'true';
      if (pulseBar) pulseBar.style.display = 'none';

      const renderVarBox = (boxStyle, color, icon, heading, reason, note) => {
        if (!statusTextEl) return;
        statusTextEl.textContent = '';
        const mk = (tag, st, txt, cls) => {
          const el = $el(tag);
          if (cls) el.className = cls;
          if (st) el.setAttribute('style', st);
          if (txt !== undefined) el.textContent = txt;
          return el;
        };
        const box = mk(
          'div',
          `${boxStyle}border-radius:10px;padding:14px;margin-top:8px;text-align:left;`
        );
        if (icon) {
          const row = mk('div', `${FX}gap:6px;margin-bottom:6px;`);
          const ic = mk('span', `color:${color};`, icon, 'material-symbols-outlined text-sm');
          ic.setAttribute('aria-hidden', 'true');
          row.appendChild(ic);
          row.appendChild(
            mk(
              'span',
              `color:${color};font-weight:700;font-size:0.75rem;text-transform:uppercase;letter-spacing:0.05em;`,
              heading
            )
          );
          box.appendChild(row);
        } else {
          box.appendChild(
            mk(
              'div',
              `${M7}color:${color};font-size:0.75rem;letter-spacing:0.05em;margin-bottom:6px;`,
              heading
            )
          );
        }
        box.appendChild(
          mk(
            'p',
            `margin:0 0 ${note ? 6 : 0}px 0;color:#e5e2e1;font-size:0.82rem;line-height:1.45;font-family:system-ui,sans-serif;`,
            reason
          )
        );
        if (note) {
          box.appendChild(
            mk('div', `${M7}font-size:0.68rem;color:#39ff14;letter-spacing:0.05em;`, note)
          );
        }
        statusTextEl.appendChild(box);
      };

      let clientAccepted = Boolean(result.accepted);
      let rejectedByClient = false;
      if (clientAccepted && typeof opts.onVarAccepted === 'function') {
        const callbackOutcome = opts.onVarAccepted(result);
        if (callbackOutcome === false) {
          clientAccepted = false;
          rejectedByClient = true;
        }
      }

      if (!hasTrackedVarDecision) {
        hasTrackedVarDecision = true;
        const decisionDetails =
          overrideExtraDetails ||
          `accepted: ${clientAccepted} | reason: ${result.reason || ''} | stat: ${result.stat || ''}` +
            (rejectedByClient
              ? ` | client_rejected: true | server_accepted: ${result.accepted}`
              : '');
        trackEvent('var_decision', {
          ...baseTrack,
          isCorrect: clientAccepted,
          extraDetails: decisionDetails,
        });
      }

      if (clientAccepted) {
        modalCard.classList.add('accepted');
        if (titleEl) {
          titleEl.textContent = varT('var_overruled_title', '');
          titleEl.style.color = '#39ff14';
        }
        varState.successfulUses++;
        varState.tokens = varState.successfulUses < varState.maxSuccess ? 1 : 0;
        if (badgeEl)
          badgeEl.textContent = varT(
            'var_left_badge',
            { count: varState.tokens },
            `${varState.tokens} left`
          );

        const tokenStatusNote =
          varState.tokens > 0
            ? varT(
                'var_token_refunded',
                { used: varState.successfulUses, max: varState.maxSuccess },
                ''
              )
            : varT('var_max_reviews_reached', '');
        const acceptedReason = result.reason || varT('var_criteria_met', '');
        renderVarBox(
          'background:rgba(57,255,20,0.12);border:1px solid rgba(57,255,20,0.35);',
          '#39ff14',
          ICON_CHECK_CIRCLE,
          varT('var_appeal_upheld', ''),
          acceptedReason,
          tokenStatusNote
        );

        if (dismissBtn) {
          dismissBtn.textContent = varT('var_continue_match', 'CONTINUE');
          Object.assign(dismissBtn.style, {
            background: '#39ff14',
            color: '#000',
            border: 'none',
            boxShadow: '0 0 15px rgba(57,255,20,0.35)',
          });
        }
        FootyAnnouncer.announce(
          varT('a11y_var_accepted', { reason: acceptedReason }, acceptedReason),
          'polite'
        );
      } else if ((result.isError || result.rateLimited === true) && !rejectedByClient) {
        const isRateLimited = result.rateLimited === true;
        const isDailyLimit = isRateLimited && result.rateLimitScope === 'daily';
        modalCard.classList.add('var-error');
        varState.tokens = 1;
        varState.checkedPlayers.delete(normGuess);
        if (badgeEl) badgeEl.textContent = varT('var_left_badge', { count: 1 }, '1 left');
        if (titleEl) {
          titleEl.textContent = isRateLimited
            ? varT('var_rate_limit_title', 'VAR RATE LIMITED')
            : varT('var_unavailable_title', 'VAR UNAVAILABLE');
          Object.assign(titleEl.style, {
            color: '#f59e0b',
            fontStyle: 'italic',
            textShadow: '0 0 14px rgba(245, 158, 11, 0.35)',
          });
        }
        if (monitorEl) {
          monitorEl.innerHTML =
            `<div class="fa-var-scanlines"></div><div class="fa-var-rec-badge" style="color:#a3a3a3;"><span class="fa-var-rec-dot" style="background:#f59e0b;animation:none;"></span><span>${varT('var_paused_replay', 'PAUSED • REPLAY')}</span></div>` +
            `<div style="${FX}flex-direction:column;justify-content:center;gap:8px;padding:24px 12px;z-index:1;"><div style="width:40px;height:40px;border-radius:9999px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.12);${FX}justify-content:center;color:#9ca3af;"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h4v14H6V5zm8 0h4v14h-4V5z"></path></svg></div>` +
            `<span style="${M7}font-size:0.65rem;letter-spacing:0.12em;color:#737373;">${varT('var_signal_interrupted', 'SIGNAL INTERRUPTED')}</span></div>`;
        }
        const errorHeading = isRateLimited
          ? varT('var_rate_limit_heading', 'TOO MANY VAR APPEALS')
          : varT('var_technical_error', 'TECHNICAL ERROR — TOKEN RESTORED');
        const errorReason = isDailyLimit
          ? varT('var_rate_limit_daily_reason', '')
          : isRateLimited
            ? varT('var_rate_limit_window_reason', '')
            : result.reason || varT('var_timeout_default', '');
        renderVarBox(
          'background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.4);',
          '#f59e0b',
          '',
          errorHeading,
          errorReason,
          isDailyLimit ? '' : varT('var_token_preserved', '1 VAR TOKEN PRESERVED FOR RETRY')
        );
        if (actionCont) {
          if (isDailyLimit) {
            actionCont.innerHTML = `<button id="var-dismiss-btn" class="fa-var-close-btn" type="button">${varT('var_close_btn', 'CLOSE')}</button>`;
            dismissBtn = actionCont.querySelector('#var-dismiss-btn');
          } else {
            actionCont.innerHTML = `<div class="fa-var-actions-grid"><button id="var-retry-btn" class="fa-var-retry-btn" type="button">${varT('var_retry_btn', 'RETRY VAR')}</button><button id="var-dismiss-btn" class="fa-var-close-btn" type="button">${varT('var_close_btn', 'CLOSE')}</button></div>`;
            const retryBtn = actionCont.querySelector('#var-retry-btn');
            dismissBtn = actionCont.querySelector('#var-dismiss-btn');
            if (retryBtn) {
              if (isRateLimited) {
                let sec =
                  typeof result.retryAfterSec === 'number' && result.retryAfterSec > 0
                    ? Math.ceil(result.retryAfterSec)
                    : 60;
                const setWaitLabel = () => {
                  retryBtn.textContent = varT(
                    'var_retry_countdown_btn',
                    { sec },
                    `RETRY IN ${sec}s`
                  );
                };
                retryBtn.disabled = true;
                setWaitLabel();
                retryCountdownTimer = setInterval(() => {
                  sec -= 1;
                  if (sec <= 0 || varModalClosed) {
                    clearRetryCountdown();
                    if (!varModalClosed) {
                      retryBtn.disabled = false;
                      retryBtn.textContent = varT('var_retry_btn', 'RETRY VAR');
                    }
                  } else {
                    setWaitLabel();
                  }
                }, 1000);
              }
              retryBtn.onclick = () => {
                if (retryBtn.disabled) return;
                clearRetryCountdown();
                if (!varModalClosed) {
                  varModalClosed = true;
                  FootyDialog.close(modalBackdrop);
                }
                modalBackdrop.remove();
                startVarReview(opts);
              };
            }
          }
        }
        FootyAnnouncer.announce(
          varT('a11y_var_error', { reason: errorReason }, errorReason),
          'assertive'
        );
      } else {
        modalCard.classList.add('rejected');
        varState.tokens = 0;
        if (badgeEl) badgeEl.textContent = varT('var_left_badge', { count: 0 }, '0');
        if (titleEl) {
          titleEl.textContent = varT('var_decision_stands_title', '');
          titleEl.style.color = '#ff4d4d';
        }
        const rejectedReason = rejectedByClient
          ? varT(
              'var_challenge_failed_default',
              'The VAR ruling could not be verified against puzzle criteria and the on-pitch decision stands.'
            )
          : result.reason || varT('var_challenge_failed_default', '');
        renderVarBox(
          'background:rgba(255,77,77,0.1);border:1px solid rgba(255,77,77,0.3);',
          '#ff4d4d',
          ICON_CANCEL,
          varT('var_challenge_failed', ''),
          rejectedReason,
          ''
        );
        if (dismissBtn) {
          dismissBtn.textContent = varT('var_close_btn', 'CLOSE');
          Object.assign(dismissBtn.style, {
            background: '#222',
            color: '#fff',
            border: '1px solid rgba(255,255,255,0.15)',
          });
        }
        if (opts.onVarRejected) opts.onVarRejected(result);
        FootyAnnouncer.announce(
          varT('a11y_var_rejected', { reason: rejectedReason }, rejectedReason),
          'polite'
        );
      }

      refreshAllWrongGuessVarButtons();
      if (actionCont) actionCont.style.display = 'block';
      FootyDialog.setDismissible(modalBackdrop, true);
      if (dismissBtn) {
        dismissBtn.onclick = dismissVarModal;
        if (typeof dismissBtn.focus === 'function') {
          try {
            dismissBtn.focus({ preventScroll: true });
          } catch (_) {
            dismissBtn.focus();
          }
        }
      }
    }
  }

  // ────────────────────────────────────────────────────────
  // 6. FootyWrongGuesses — Wrong guess badge renderer
  // ────────────────────────────────────────────────────────
  /**
   * @param {string} sectionId   — ID of the wrapper section (hidden by default)
   * @param {string} containerId — ID of the flex container for badges
   */
  function FootyWrongGuesses(sectionId, containerId) {
    let section = $id(sectionId);
    let container = $id(containerId);

    // Auto-correct if arguments were passed in reverse
    if (
      section &&
      typeof sectionId === 'string' &&
      sectionId.includes('container') &&
      typeof containerId === 'string' &&
      containerId.includes('section')
    ) {
      const tmp = section;
      section = container;
      container = tmp;
    }

    const entries = new Map();
    const varAppeals = new Map();
    const badgeElements = new Map();

    function parseEntry(item) {
      if (!item) return null;
      if (typeof item === 'object') {
        const label = String(item.Name || item.name || item.player_name || '').trim();
        const rawId = item.player_id !== undefined ? item.player_id : item.id;
        const id =
          rawId !== null && rawId !== undefined && String(rawId).trim() !== ''
            ? String(rawId).trim()
            : null;
        const norm = label ? normalizeStr(label) : '';
        if (!norm && !id) return null;
        return { id, label: label || id, norm, key: id ? `id:${id}` : norm };
      }
      const label = String(item).trim();
      const norm = normalizeStr(label);
      if (!norm) return null;
      return { id: null, label, norm, key: norm };
    }

    function findMatchKey(parsed) {
      if (!parsed) return null;
      if (parsed.id !== null && entries.has(parsed.key)) return parsed.key;
      const isNumQuery = parsed.id !== null && /^\d+$/.test(parsed.id);
      let fallbackKey = null;
      entries.forEach((entry, k) => {
        if (parsed.id !== null && entry.id !== null) {
          if (entry.id === parsed.id) {
            fallbackKey = k;
          } else if (
            !(isNumQuery && /^\d+$/.test(entry.id)) &&
            parsed.norm &&
            entry.norm === parsed.norm
          ) {
            fallbackKey = k;
          }
        } else if (parsed.norm && entry.norm === parsed.norm) {
          fallbackKey = k;
        }
      });
      return fallbackKey;
    }

    function renderBadgeVarButton(badge, entryKey) {
      if (!badge) return;
      const existingBtn = badge.querySelector?.('.fa-wrong-var-btn') || null;
      const appealOpts = varAppeals.get(entryKey);
      const entry = entries.get(entryKey);
      const varNorm = (entry && entry.norm) || entryKey;
      const eligible = Boolean(appealOpts) && canAppealGuessWithVar(varNorm);

      if (!eligible) {
        existingBtn?.remove?.();
        badge.classList?.remove('has-var-action');
        return;
      }

      badge.classList?.add('has-var-action');
      if (existingBtn) return;

      const btn = $el('button');
      btn.type = 'button';
      btn.className = 'fa-wrong-var-btn';
      btn.textContent = uiT('var_check_btn', 'Check VAR');
      btn.setAttribute?.(
        'aria-label',
        uiT('var_check_for_aria', { guess: appealOpts.guess }, `Check VAR for ${appealOpts.guess}`)
      );
      btn.addEventListener?.('click', (e) => {
        e.stopPropagation();
        document.querySelectorAll('.fa-feedback-backdrop').forEach((el) => el.remove());
        const latestOpts = varAppeals.get(entryKey) || appealOpts;
        if (latestOpts) startVarReview(latestOpts);
      });
      badge.appendChild?.(btn);
    }

    this.has = (item) => {
      const parsed = parseEntry(item);
      return parsed ? findMatchKey(parsed) !== null : false;
    };

    this.getAll = () =>
      Array.from(entries.values()).map((e) =>
        e.id !== null ? { name: e.label, player_id: e.id } : e.norm
      );
    this.getGuesses = this.getAll;

    this.setVarAppeal = (item, appealOpts) => {
      if (!item || !appealOpts) return;
      const key = findMatchKey(parseEntry(item));
      if (!key) return;
      varAppeals.set(key, appealOpts);
      renderBadgeVarButton(badgeElements.get(key), key);
    };

    this.refreshVarButtons = () => {
      badgeElements.forEach((badge, key) => {
        renderBadgeVarButton(badge, key);
      });
    };

    this.restore = (list) => {
      if (Array.isArray(list)) {
        list.forEach((item) => {
          if (item) this.add(item);
        });
      }
    };

    this.add = (item, appealOpts) => {
      const parsed = parseEntry(item);
      if (!parsed) return;
      const existingKey = findMatchKey(parsed);
      if (existingKey !== null) {
        if (appealOpts) {
          this.setVarAppeal(item, appealOpts);
        }
        return;
      }
      entries.set(parsed.key, parsed);
      if (appealOpts) {
        varAppeals.set(parsed.key, appealOpts);
      }

      section?.classList.remove('hidden');
      const badge = $el('span');
      badge.className = 'fa-wrong-badge';
      if (badge.dataset) {
        badge.dataset.guessNorm = parsed.norm;
        badge.dataset.guessKey = parsed.key;
      } else {
        badge._guessNorm = parsed.norm;
        badge._guessKey = parsed.key;
      }

      if (typeof badge.appendChild === 'function') {
        const nameSpan = $el('span');
        nameSpan.className = 'fa-wrong-badge-name';
        nameSpan.textContent = parsed.label;
        badge.appendChild(nameSpan);
      } else {
        badge.textContent = parsed.label;
      }

      badgeElements.set(parsed.key, badge);
      renderBadgeVarButton(badge, parsed.key);
      container?.appendChild(badge);
    };

    this.delete = (item) => {
      const parsed = parseEntry(item);
      if (!parsed) return;
      const key = findMatchKey(parsed);
      if (!key) return;
      const removed = entries.get(key);
      entries.delete(key);
      varAppeals.delete(key);
      badgeElements.delete(key);

      if (container) {
        const badges = container.querySelectorAll('.fa-wrong-badge');
        badges.forEach((b) => {
          const badgeKey = (b.dataset && b.dataset.guessKey) || b._guessKey;
          const badgeNorm =
            (b.dataset && b.dataset.guessNorm) || b._guessNorm || normalizeStr(b.textContent);
          if (badgeKey ? badgeKey === key : removed && badgeNorm === removed.norm) {
            b.remove();
          }
        });
      }
      if (entries.size === 0 && section) {
        section.classList.add('hidden');
      }
    };
    this.remove = this.delete;

    this.clear = () => {
      entries.clear();
      varAppeals.clear();
      badgeElements.clear();
      if (container) container.innerHTML = '';
      section?.classList.add('hidden');
    };

    activeWrongGuessesInstances.add(this);
  }

  // ── Module: src/footy-ui/js/modal.js ──
  // End-game modal (win / partial / loss) & post-game reopen bar

  // ────────────────────────────────────────────────────────
  // 3. FootyModal — End-game modal (success / failure)
  // ────────────────────────────────────────────────────────
  /**
   * @param {object} cfg
   * @param {string}   cfg.modalId        — Wrapper div ID (default "result-modal")
   * @param {string}   cfg.iconId         — material icon element ID
   * @param {string}   cfg.titleId        — h3 element ID
   * @param {string}   cfg.messageId      — p element ID
   * @param {string}   cfg.scoreId        — score span ID
   * @param {string}   cfg.streakId       — streak span ID
   * @param {string}   [cfg.extraInfoId]  — optional extra element (e.g. player name)
   * @param {string}   [cfg.backInTimeContainerId] — container for back-in-time links
   * @param {Function} [cfg.onSecondaryClose] — optional callback invoked after hide() when #modal-close-btn2 is clicked
   * @param {boolean}  [cfg.closeOnBackdrop]  — optional flag to hide modal when clicking the backdrop element
   */
  function FootyModal(cfg) {
    const modal = $id(cfg.modalId || 'result-modal');
    let hasTrackedGameEnd = false;
    let hasTrackedChallengeEnd = false;
    let stopDailyCountdown = null;

    function clearDailyCountdown() {
      if (typeof stopDailyCountdown === 'function') {
        try {
          stopDailyCountdown();
        } catch (_) {}
        stopDailyCountdown = null;
      }
    }

    function isElementVisible(el) {
      for (let cur = el; cur && cur.nodeType !== 9; cur = cur.parentElement || cur.parentNode) {
        if (
          cur.classList?.contains('hidden') ||
          cur.style?.display === 'none' ||
          cur.hasAttribute?.('hidden')
        )
          return false;
        if (typeof window !== 'undefined' && cur.nodeType === 1 && window.getComputedStyle) {
          try {
            const cs = window.getComputedStyle(cur);
            if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
          } catch (_) {}
        }
      }
      return Boolean(el);
    }

    function hidePostGameControls() {
      ['give-up-btn', 'add-life-btn'].forEach((id) => {
        const btn = $id(id);
        if (!btn) return;
        btn.classList?.add?.('hidden');
        if (btn.style) btn.style.display = 'none';
      });
    }

    const hasVisibleTemplateReopenButton = () => isElementVisible($id('reopen-modal-btn'));

    const self = this;

    function ensurePostGameBar() {
      const existingBar = $id('fa-post-game-bar');
      if (hasVisibleTemplateReopenButton()) {
        if (existingBar && typeof existingBar.remove === 'function') {
          existingBar.remove();
        }
        return;
      }

      const livesBar = $id('fa-lives-bar');
      if (
        !livesBar ||
        !livesBar.parentNode ||
        typeof livesBar.parentNode.insertBefore !== 'function'
      ) {
        return;
      }

      const isEs = isSpanishLocale();
      const statusText = _tKey('post_game_completed', isEs ? 'Juego Completado' : 'Game Completed');
      const reopenText = _tKey(
        'view_results_share',
        isEs ? 'Ver Resultados y Compartir' : 'View Results & Share'
      );

      let bar = existingBar;
      if (!bar) {
        bar = $el('div');
        bar.id = 'fa-post-game-bar';
        bar.setAttribute('role', 'region');
        bar.setAttribute('aria-label', statusText);
        livesBar.parentNode.insertBefore(bar, livesBar.nextSibling || null);
      } else {
        bar.classList?.remove('hidden');
        if (bar.style && bar.style.display === 'none') {
          bar.style.display = '';
        }
        bar.setAttribute('aria-label', statusText);
      }

      bar.innerHTML = `
              <div class="fa-post-game-status-wrap">
                  ${faIconSvg(ICON_CHECK_CIRCLE, 18, 'fa-post-game-icon shrink-0')}
                  <span class="fa-post-game-status">${statusText}</span>
              </div>
              <button id="fa-reopen-modal-btn" type="button">
                  ${faIconSvg(ICON_LEADERBOARD, 16, 'fa-post-game-btn-icon shrink-0')}
                  <span>${reopenText}</span>
              </button>
          `;

      const reopenBtn = $id('fa-reopen-modal-btn') || bar.querySelector?.('#fa-reopen-modal-btn');
      if (reopenBtn) {
        reopenBtn.onclick = () => {
          const reopenOpts = Object.assign({}, runtimeState.lastEndGameOpts || {}, {
            isRestore: true,
          });
          self.show(reopenOpts);
        };
      }
    }

    function ensureModalCloseLabel() {
      if (!modal || typeof modal.querySelector !== 'function') return;
      const closeBtn = modal.querySelector('#modal-close-btn');
      if (!closeBtn || typeof closeBtn.setAttribute !== 'function') return;
      const isEs = isSpanishLocale();
      const localizedLabel = isEs ? 'Cerrar ventana' : 'Close modal';
      const currentLabel =
        typeof closeBtn.getAttribute === 'function' ? closeBtn.getAttribute('aria-label') : null;
      if (!currentLabel || (isEs && currentLabel === 'Close modal')) {
        closeBtn.setAttribute('aria-label', localizedLabel);
      }
    }

    this.resetTracking = () => {
      hasTrackedGameEnd = false;
      hasTrackedChallengeEnd = false;
    };

    this.hide = () => {
      clearDailyCountdown();
      modal?.classList.add('hidden');
      if (modal) {
        FootyDialog.close(modal);
      }
    };

    ensureModalCloseLabel();

    if (modal && !modal._faDialogCloseBound && typeof modal.querySelector === 'function') {
      modal._faDialogCloseBound = true;
      ['#modal-close-btn', '#modal-close-btn2'].forEach((sel) => {
        modal.querySelector(sel)?.addEventListener?.('click', () => {
          if (FootyDialog.isOpen(modal)) {
            this.hide();
            if (sel === '#modal-close-btn2') cfg.onSecondaryClose?.();
          }
        });
      });
      if (cfg.closeOnBackdrop) {
        modal.addEventListener?.('click', (e) => {
          if (e.target === modal && FootyDialog.isOpen(modal)) this.hide();
        });
      }
    }

    function buildGiphyQuery(opts) {
      const isPartial = opts.outcome === 'partial' || opts.isPartial;
      const targetName = (opts.targetName || '').trim();
      const playerName = (opts.playerName || opts.extraText || '').trim();
      if (isPartial) {
        return (
          opts.partialQuery ||
          opts.query ||
          (playerName || targetName
            ? `${playerName || targetName} football respect`
            : 'football applause')
        );
      }
      if (!opts.won) return 'soccer fail';
      if (opts.query) return opts.query;

      const type = opts.targetType || opts.mode || '';
      const natMap = typeof FootyI18n !== 'undefined' && FootyI18n.NATIONALITIES_ES;
      const isNationalTeam =
        type === 'nationality' ||
        type === 'national_team' ||
        (targetName &&
          natMap &&
          Object.keys(natMap).some((team) => team.toLowerCase() === targetName.toLowerCase()));

      if (isNationalTeam) return `${targetName} football team`;
      return playerName || targetName || 'soccer celebration';
    }

    this.show = (opts) => {
      opts = opts || {};
      const isEs = isSpanishLocale();
      const lang = isEs ? 'es' : 'en';
      const outcome = opts.outcome || (opts.won ? 'win' : opts.isPartial ? 'partial' : 'loss');
      const isWin = outcome === 'win';
      const isPartial = outcome === 'partial';

      // Track game completion only when the game actively ends (not on page restore or modal re-open)
      const isRestore = Boolean(opts.isRestore || opts.restore || opts.track === false);
      if (isRestore) {
        hasTrackedGameEnd = true;
        runtimeState.hasRestoredCompletedPuzzle = true;
        detachGameStartListeners();
      }
      const meta = getActiveGameMetadata();
      const activeGameId = opts.gameId || meta.gameId || '';
      if (!isRestore && !hasTrackedGameEnd) {
        hasTrackedGameEnd = true;
        let storageStats = null;
        try {
          if (activeGameId && activeGameId !== 'lobby') {
            storageStats = new FootyStorage(activeGameId).getStats();
          }
        } catch (_) {}
        let totalPlayed = 0;
        let activeCounted = false;
        if (Array.isArray(GAMES_REGISTRY)) {
          for (const g of GAMES_REGISTRY) {
            if (!g || g.status === 'coming_soon') continue;
            try {
              const isActive = g.id === activeGameId;
              const st =
                isActive && storageStats ? storageStats : new FootyStorage(g.id).getStats();
              totalPlayed += Number(st?.played) || 0;
              if (isActive) activeCounted = true;
            } catch (_) {}
          }
        }
        if (!activeCounted && storageStats) totalPlayed += Number(storageStats.played) || 0;
        let dailyCompleted;
        try {
          const snap = FootyDailyProgress.getSnapshot({
            excludeGameId: activeGameId,
            context: 'game',
            lang,
          });
          if (typeof snap?.completed === 'number') dailyCompleted = snap.completed;
        } catch (_) {}
        const streakValue =
          opts.streak !== undefined && opts.streak !== null && opts.streak !== ''
            ? Number(opts.streak)
            : storageStats && typeof storageStats.streak === 'number'
              ? storageStats.streak
              : 0;
        const isReturningPlayer = totalPlayed > 1;
        trackEvent('game_end', {
          won: opts.won,
          outcome: outcome,
          score: opts.score,
          maxScore: opts.maxScore,
          lives: opts.lives,
          streak: streakValue,
          daily_completed: dailyCompleted,
          is_returning_player: isReturningPlayer,
          extraDetails: opts.title,
        });
      }

      // opts: { won, outcome, isPartial, score, maxScore, streak, extraText, shareText, backInTimeLinks, playerName, targetName, targetType }
      const iconEl = $id(cfg.iconId || 'modal-icon');
      const titleEl = $id(cfg.titleId || 'modal-title');
      const msgEl = $id(cfg.messageId || 'modal-message');
      const scoreEl =
        cfg.scoreId !== undefined && cfg.scoreId !== null
          ? cfg.scoreId
            ? $id(cfg.scoreId)
            : null
          : $id('modal-score');
      const streakEl = $id(cfg.streakId || 'modal-streak');
      const modalCard = modal
        ? modal.querySelector('.fa-modal-card') || modal.firstElementChild
        : null;

      modalCard?.classList[isPartial ? 'add' : 'remove']('is-partial');
      const toneCls = isWin ? 'text-accent' : isPartial ? 'text-amber-400' : 'text-error';

      if (iconEl) {
        iconEl.setAttribute('aria-hidden', 'true');
        if (isWin) {
          iconEl.textContent = 'emoji_events';
        } else if (isPartial) {
          iconEl.textContent = 'military_tech';
        } else {
          iconEl.textContent = 'dangerous';
        }
        iconEl.className = `material-symbols-outlined text-6xl ${toneCls}`;
      }
      const defaultTitle = isWin
        ? _tKey('outcome_win_title', 'COMPLETED!')
        : isPartial
          ? _tKey('outcome_partial_title', 'GRITTY FINISH!')
          : _tKey('outcome_loss_title', 'GAME OVER');
      const resolvedTitle = opts.title || defaultTitle;
      const defaultMsg = isWin
        ? ''
        : isPartial
          ? _tKey('outcome_partial_default_msg', `${opts.score}/${opts.maxScore}`, {
              score: opts.score,
              maxScore: opts.maxScore,
            })
          : _tKey('outcome_loss_default_msg', '');
      const resolvedMsg = opts.message || defaultMsg;

      if (titleEl) {
        titleEl.textContent = resolvedTitle;
        titleEl.className = `font-headline text-3xl sm:text-4xl uppercase italic tracking-wide ${toneCls}`;
      }
      if (msgEl) {
        msgEl.textContent = resolvedMsg;
      }
      if (scoreEl) {
        scoreEl.textContent = `${opts.score}/${opts.maxScore}`;
        scoreEl.className = `font-headline text-2xl sm:text-3xl ${isPartial ? 'text-amber-400' : isWin ? 'text-correct' : 'text-on-surface-variant'}`;
      }
      if (streakEl) streakEl.textContent = opts.streak;

      if (cfg.extraInfoId && opts.extraText) {
        const el = $id(cfg.extraInfoId);
        if (el) el.textContent = opts.extraText;
      }

      // Rarity Score Row (open-answer modes only)
      let rarityRow = $id('modal-rarity-row');
      if (Number.isFinite(opts.rarityScore) && modalCard) {
        const mk = (tag, cls, txt, id, parent) => {
          const n = $el(tag);
          if (id) n.id = id;
          if (cls) n.className = cls;
          if (txt != null) n.textContent = txt;
          parent?.appendChild(n);
          return n;
        };
        if (!rarityRow) {
          rarityRow = mk(
            'div',
            'w-full bg-black/30 border border-white/10 rounded-2xl px-3.5 py-2.5 text-left space-y-1',
            null,
            'modal-rarity-row'
          );
          const statsBox = scoreEl?.parentElement?.parentElement;
          modalCard.insertBefore(
            rarityRow,
            statsBox?.parentElement === modalCard ? statsBox.nextSibling : null
          );
        }
        rarityRow.classList.remove('hidden');
        const tierText =
          opts.rarityTier || (opts.rarityTierKey ? _tKey(opts.rarityTierKey, '') : '');
        const tierIcon =
          { un: '🦄', de: '💎', cu: '🎯', cr: '⭐', ho: '🏟️' }[
            (opts.rarityTierKey || '').slice(12, 14)
          ] || '💎';
        rarityRow.title = _tKey(
          'rarity_tooltip',
          'Lower is rarer (1–99 per pick, +100 per missed slot)'
        );
        rarityRow.textContent = '';

        const topLine = mk(
          'div',
          'flex items-center justify-between gap-2 flex-wrap',
          null,
          null,
          rarityRow
        );
        const labelWrap = mk('div', 'flex items-center gap-2', null, null, topLine);
        mk(
          'span',
          'text-[10px] sm:text-xs font-mono uppercase tracking-widest text-on-surface-variant',
          _tKey('rarity_score', 'Rarity Score'),
          null,
          labelWrap
        );
        mk(
          'span',
          'font-headline text-xl sm:text-2xl text-accent leading-none',
          `${Math.round(opts.rarityScore)}`,
          'modal-rarity-score',
          labelWrap
        );
        if (tierText) {
          mk(
            'span',
            'fa-rarity-badge font-mono',
            `${tierIcon} ${tierText}`,
            'modal-rarity-tier',
            topLine
          );
        }

        if (opts.rarestPick?.name) {
          const pickLine = mk(
            'div',
            'text-[11px] font-mono text-on-surface-variant flex items-center justify-between gap-2 flex-wrap',
            null,
            'modal-rarest-pick',
            rarityRow
          );
          mk('span', '', `${_tKey('rarity_rarest_pick', 'Rarest Pick')}:`, null, pickLine);
          mk(
            'span',
            'text-white font-semibold',
            `${opts.rarestPick.name} (${opts.rarestPick.weight})`,
            null,
            pickLine
          );
        }
      } else rarityRow?.classList?.add('hidden');

      // Giphy GIF integration
      let gifContainer = $id(cfg.gifContainerId || 'modal-gif-container');
      let gifEl = $id(cfg.gifId || 'modal-gif');

      if (!gifContainer && modal && modalCard) {
        gifContainer = $el('div');
        gifContainer.id = cfg.gifContainerId || 'modal-gif-container';
        gifContainer.className =
          'w-full rounded-2xl overflow-hidden bg-black/60 border border-white/10 flex items-center justify-center relative my-2 sm:my-3';
        gifEl = $el('img');
        gifEl.id = cfg.gifId || 'modal-gif';
        gifEl.className = 'max-w-full rounded-xl';
        gifContainer.appendChild(gifEl);

        const msgElParent = msgEl?.parentElement || titleEl?.parentElement;
        if (msgElParent && msgElParent.nextSibling) {
          modalCard.insertBefore(gifContainer, msgElParent.nextSibling);
        } else {
          modalCard.appendChild(gifContainer);
        }
      }

      if (gifContainer && gifEl) {
        if (gifEl.getAttribute?.('alt') == null) {
          gifEl.alt = '';
          gifEl.setAttribute?.('alt', '');
        }
        gifContainer.classList.add('hidden');
        gifEl.src = '';
        // Ensure responsive non-crop classes if HTML already had fixed object-cover
        gifContainer.classList.remove('max-h-36');
        gifContainer.classList.add('max-h-48', 'sm:max-h-56');
        gifEl.classList.remove('object-cover', 'h-36', 'sm:h-44');
        gifEl.classList.add(
          'object-contain',
          'w-auto',
          'h-auto',
          'mx-auto',
          'max-h-48',
          'sm:max-h-56'
        );

        const query = buildGiphyQuery(opts);
        const showGif = (url) => {
          if (url) {
            gifEl.src = url;
            gifContainer.classList.remove('hidden');
          }
        };

        fetchGiphyGif(query, (gifUrl) => {
          if (gifUrl) {
            showGif(gifUrl);
          } else if (isPartial && query !== 'football applause') {
            fetchGiphyGif('football applause', showGif);
          } else if (opts.won && query !== 'soccer celebration') {
            // Fallback search if specific GIF not found
            fetchGiphyGif('soccer celebration', showGif);
          }
        });
      }

      // Results Emoji Preview Container
      let emojiPreviewEl = $id('modal-emoji-preview');
      const emojiGrid = opts.customEmojiGrid
        ? remapEmojiGrid(opts.customEmojiGrid)
        : buildEmojiGrid(opts.score, opts.maxScore, opts.won, isPartial);
      const bitWrapper = $id('bit-wrapper');

      // Reset any prior manual copy box when opening modal fresh
      const existingManualCopyBox = $id('fa-manual-copy-box');
      if (existingManualCopyBox && existingManualCopyBox.classList) {
        existingManualCopyBox.classList.add('hidden');
      }

      if (!emojiPreviewEl && modal) {
        emojiPreviewEl = $el('div');
        emojiPreviewEl.id = 'modal-emoji-preview';
        emojiPreviewEl.className =
          'w-full py-2.5 px-3 bg-black/40 border border-white/10 rounded-xl my-2 text-center font-mono text-sm sm:text-base tracking-widest leading-normal text-white select-all cursor-pointer hover:border-accent/40 transition-all';

        if (bitWrapper && bitWrapper.parentElement === modalCard) {
          modalCard.insertBefore(emojiPreviewEl, bitWrapper);
        } else {
          const actionGroup =
            modal.querySelector('#modal-share-btn')?.parentElement ||
            modal.querySelector('.flex.gap-3.pt-1');
          if (actionGroup) {
            modalCard.insertBefore(emojiPreviewEl, actionGroup);
          } else {
            modalCard.appendChild(emojiPreviewEl);
          }
        }
      }

      const currentPath =
        typeof window !== 'undefined' && window.location && window.location.pathname
          ? window.location.pathname
          : '';
      const isArchivePath = /_(?:p|d)\d+\.html$/i.test(currentPath);
      const leagueApi = typeof window !== 'undefined' ? window.FootyLeagueMode : null;
      const activeLeague =
        !isArchivePath &&
        leagueApi?.active &&
        (!activeGameId || !leagueApi.active.gameId || leagueApi.active.gameId === activeGameId)
          ? leagueApi.active
          : null;

      const resolvedPuzzleNum =
        typeof opts.puzzleNum === 'number' && opts.puzzleNum > 0 ? opts.puzzleNum : meta.puzzleNum;
      if (emojiPreviewEl) {
        const safeLeagueName = activeLeague?.leagueName
          ? escapeStatsHtml(String(activeLeague.leagueName).trim())
          : '';
        const cardLabel =
          resolvedPuzzleNum > 0
            ? safeLeagueName
              ? _tKey(
                  'share_card_league_permalink',
                  isEs
                    ? `${safeLeagueName} · #${resolvedPuzzleNum} ENLACE`
                    : `${safeLeagueName} · #${resolvedPuzzleNum} PERMALINK`,
                  { league: safeLeagueName, num: resolvedPuzzleNum },
                  lang
                )
              : _tKey(
                  'share_card_permalink',
                  isEs
                    ? `TU TARJETA · #${resolvedPuzzleNum} ENLACE`
                    : `YOUR SHARE CARD · #${resolvedPuzzleNum} PERMALINK`,
                  { num: resolvedPuzzleNum },
                  lang
                )
            : isEs
              ? 'Tu Tarjeta para Compartir'
              : 'Your Share Card';
        const linkGlyph =
          resolvedPuzzleNum > 0
            ? ` ${faIconSvg(ICON_LINK, 13, 'inline-block align-middle opacity-75')}`
            : '';
        emojiPreviewEl.innerHTML = `<div class="text-[10px] uppercase font-mono tracking-widest text-on-surface-variant mb-1 flex items-center justify-center gap-1"><span>${cardLabel}</span>${linkGlyph}</div><div class="whitespace-pre-line font-medium">${emojiGrid}</div>`;
        emojiPreviewEl.title = isEs ? 'Clic para compartir resultado' : 'Click to share result';
        emojiPreviewEl.onclick = () =>
          share({ ...opts, shareSurface: 'result_modal_emoji_preview' });
      }

      // Share Action Row: SHARE | COPY | WHATSAPP positioned directly below #modal-emoji-preview and above #bit-wrapper
      const shareBtn = $id('modal-share-btn');
      let copyBtn = $id('modal-copy-btn');
      let waBtn = $id('modal-whatsapp-btn');
      const shareActionRow = shareBtn?.parentElement;

      if (shareActionRow) {
        const shareLabel = _tKey('share', isEs ? 'COMPARTIR' : 'SHARE', {}, lang).toUpperCase();
        const copyLabel = _tKey('copy_btn', isEs ? 'COPIAR' : 'COPY', {}, lang);
        const copyHtml = `${faIconSvg('M9 9h13v13H9zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1', 15)} <span>${copyLabel}</span>`;

        if (shareBtn) {
          shareBtn.innerHTML = `${faIconSvg(ICON_SHARE, 15)} <span>${shareLabel}</span>`;
        }

        if (!copyBtn) {
          copyBtn = $el('button');
          copyBtn.id = 'modal-copy-btn';
          copyBtn.type = 'button';
          copyBtn.className =
            'py-2.5 px-3 bg-[#1c2026] border border-white/10 text-white font-headline text-xs uppercase rounded-xl hover:bg-[#252a32] active:scale-95 transition-all flex items-center justify-center gap-1.5';
          shareActionRow.insertBefore(copyBtn, shareBtn.nextSibling || null);
        }
        copyBtn.innerHTML = copyHtml;

        if (!waBtn) {
          waBtn = $el('button');
          waBtn.id = 'modal-whatsapp-btn';
          waBtn.type = 'button';
          waBtn.className =
            'py-2.5 px-3 bg-[#1ce876] text-black font-headline text-xs sm:text-sm uppercase italic rounded-xl hover:brightness-110 active:scale-95 transition-all flex items-center justify-center gap-1.5';
          waBtn.innerHTML = `${faIconSvg(ICON_CHAT, 15)} <span>WHATSAPP</span>`;
          shareActionRow.insertBefore(waBtn, copyBtn.nextSibling || null);
        }

        // Keep #modal-close-btn2 cleanly separated below #bit-wrapper so share actions stay a 3-button row
        const closeBtn2 = $id('modal-close-btn2');
        if (closeBtn2?.parentElement === shareActionRow && modalCard?.appendChild) {
          let closeRow = $id('fa-modal-close-row');
          if (!closeRow) {
            closeRow = $el('div');
            closeRow.id = 'fa-modal-close-row';
            closeRow.className = 'fa-modal-close-row';
            modalCard.appendChild(closeRow);
          }
          closeRow.appendChild?.(closeBtn2);
        }

        shareActionRow.classList?.remove('fa-modal-secondary-actions');
        shareActionRow.classList?.add('fa-modal-share-actions');

        // Position share action row directly below #modal-emoji-preview and above #bit-wrapper
        if (modalCard?.insertBefore && shareActionRow.parentElement === modalCard) {
          if (bitWrapper?.parentElement === modalCard) {
            modalCard.insertBefore(shareActionRow, bitWrapper);
          } else if (emojiPreviewEl?.parentElement === modalCard) {
            modalCard.insertBefore(shareActionRow, emojiPreviewEl.nextSibling || null);
          }
        }

        // Optional Display Name input stored in localStorage for outgoing challenge links
        if (modalCard && typeof document.createElement === 'function') {
          let nameWrap = $id('fa-challenge-name-wrap');
          if (!nameWrap) {
            nameWrap = $el('div');
            nameWrap.id = 'fa-challenge-name-wrap';
            nameWrap.className = 'fa-challenge-name-wrap';
          }
          const nameLabel = _tKey(
            'challenge_name_label',
            isEs ? 'Tu nombre' : 'Your name',
            {},
            lang
          );
          const namePlaceholder = _tKey(
            'challenge_name_placeholder',
            isEs ? 'Opcional (máx. 16)' : 'Optional (max 16)',
            {},
            lang
          );
          nameWrap.innerHTML =
            `<label for="fa-challenge-name-input" class="fa-challenge-name-label">${escapeStatsHtml(nameLabel)}</label>` +
            `<input id="fa-challenge-name-input" type="text" maxlength="16" autocomplete="nickname" placeholder="${escapeStatsHtml(namePlaceholder)}" />`;
          if (modalCard.insertBefore && shareActionRow.parentElement === modalCard) {
            modalCard.insertBefore(nameWrap, shareActionRow);
          } else if (!nameWrap.parentElement) {
            modalCard.appendChild?.(nameWrap);
          }
          const nameInput =
            $id('fa-challenge-name-input') || nameWrap.querySelector?.('#fa-challenge-name-input');
          if (nameInput) {
            nameInput.value = getChallengeName();
            const syncName = () => setChallengeName(nameInput.value);
            nameInput.oninput = syncName;
            nameInput.onchange = syncName;
            nameInput.addEventListener?.('input', syncName);
          }
        }
      }

      // Head-to-Head Challenge Comparison Card (#fa-modal-h2h)
      try {
        const activeChallenge = getActiveChallenge(
          activeGameId,
          resolvedPuzzleNum,
          meta.leagueSlug
        );
        const comparison =
          activeChallenge && opts.score !== undefined
            ? compareChallengeResults(
                {
                  gameId: activeGameId,
                  score: opts.score,
                  maxScore: opts.maxScore,
                  lives: opts.lives,
                  won: Boolean(opts.won),
                  outcome,
                },
                activeChallenge
              )
            : null;

        let h2hEl = $id('fa-modal-h2h');
        if (comparison && modal && modalCard && typeof document.createElement === 'function') {
          const safeFriendName = comparison.challengerName
            ? escapeStatsHtml(comparison.challengerName)
            : '';
          const friendLabel =
            safeFriendName || _tKey('challenge_friend', isEs ? 'Amigo' : 'Friend', {}, lang);
          const youLabel = _tKey('challenge_you', isEs ? 'Tú' : 'You', {}, lang);
          let verdictText;
          if (comparison.verdict === 'win') {
            verdictText = safeFriendName
              ? _tKey(
                  'challenge_h2h_win_named',
                  isEs ? `¡Superaste a ${safeFriendName}!` : `You beat ${safeFriendName}!`,
                  { name: safeFriendName },
                  lang
                )
              : _tKey(
                  'challenge_h2h_win',
                  isEs ? '¡Ganaste el reto!' : 'You won the challenge!',
                  {},
                  lang
                );
          } else if (comparison.verdict === 'tie') {
            verdictText = _tKey('challenge_h2h_tie', isEs ? '¡Empate!' : "It's a tie!", {}, lang);
          } else {
            verdictText = safeFriendName
              ? _tKey(
                  'challenge_h2h_loss_named',
                  isEs ? `¡Gana ${safeFriendName}!` : `${safeFriendName} wins!`,
                  { name: safeFriendName },
                  lang
                )
              : _tKey('challenge_h2h_loss', isEs ? '¡Te superaron!' : 'Challenger wins!', {}, lang);
          }
          const challengeBackLabel = _tKey(
            'challenge_back_btn',
            isEs ? 'Retar de Vuelta' : 'Challenge Back',
            {},
            lang
          );

          if (!h2hEl) {
            h2hEl = $el('div');
            h2hEl.id = 'fa-modal-h2h';
            h2hEl.setAttribute?.('role', 'region');
            if (modalCard.insertBefore) {
              if (emojiPreviewEl?.parentElement === modalCard) {
                modalCard.insertBefore(h2hEl, emojiPreviewEl);
              } else if (shareActionRow?.parentElement === modalCard) {
                modalCard.insertBefore(h2hEl, shareActionRow);
              } else {
                modalCard.appendChild?.(h2hEl);
              }
            }
          }
          h2hEl.className = `is-${comparison.verdict}`;
          h2hEl.setAttribute?.('data-verdict', comparison.verdict);
          h2hEl.setAttribute?.('aria-label', verdictText);
          h2hEl.innerHTML =
            `<div class="fa-h2h-verdict">${verdictText}</div>` +
            `<div class="fa-h2h-grid">` +
            `<div class="fa-h2h-col"><div class="fa-h2h-label">${escapeStatsHtml(youLabel)}</div><div class="fa-h2h-score">${comparison.playerScore}/${comparison.maxScore}</div><div class="fa-h2h-lives">❤️ ${comparison.playerLives}</div></div>` +
            `<div class="fa-h2h-vs">VS</div>` +
            `<div class="fa-h2h-col"><div class="fa-h2h-label">${friendLabel}</div><div class="fa-h2h-score">${comparison.challengerScore}/${comparison.maxScore}</div><div class="fa-h2h-lives">❤️ ${comparison.challengerLives}</div></div>` +
            `</div>` +
            `<button id="fa-challenge-back-btn" type="button">${faIconSvg(ICON_SHARE, 16)}<span>${escapeStatsHtml(challengeBackLabel)}</span></button>`;

          const challengeBackBtn =
            $id('fa-challenge-back-btn') || h2hEl.querySelector?.('#fa-challenge-back-btn');
          if (challengeBackBtn) {
            challengeBackBtn.onclick = (e) => {
              e?.preventDefault?.();
              share(Object.assign({}, opts, { shareSurface: 'result_modal_challenge_back' }));
            };
          }

          if (!isRestore && !hasTrackedChallengeEnd) {
            hasTrackedChallengeEnd = true;
            trackEvent('challenge_completed', {
              gameId: activeGameId,
              puzzleNum: resolvedPuzzleNum,
              score: opts.score,
              maxScore: opts.maxScore,
              lives: opts.lives,
              won: opts.won,
              outcome,
              challenge_result: comparison.verdict,
            });
          }
        } else if (h2hEl) {
          h2hEl.classList?.add('hidden');
        }
      } catch (_) {}

      if (waBtn) {
        waBtn.onclick = (e) => {
          e.preventDefault();
          shareWhatsApp({ ...opts, shareSurface: 'result_modal_whatsapp_btn' });
        };
      }
      if (copyBtn) {
        copyBtn.onclick = (e) => {
          e.preventDefault();
          share({ ...opts, forceClipboard: true, shareSurface: 'result_modal_copy_btn' });
        };
      }
      if (shareBtn) {
        shareBtn.onclick = (e) => {
          e.preventDefault();
          share({ ...opts, shareSurface: 'result_modal_share_btn' });
        };
      }

      // Daily Progress Bar + Primary Next-Game CTA (or League Pack Progress + Next League Puzzle CTA)
      try {
        clearDailyCountdown();
        if (modal && modalCard && typeof document.createElement === 'function') {
          const t = (k, p, fb) =>
            _tKey(
              k,
              typeof p === 'string' ? p : fb || k,
              p && typeof p === 'object' ? p : {},
              lang
            );

          const closeRowEl = $id('fa-modal-close-row');

          // 1) Progress Bar container
          let progressEl = $id('fa-modal-daily-progress');
          if (!progressEl) {
            progressEl = $el('div');
            progressEl.id = 'fa-modal-daily-progress';
            progressEl.className = 'fa-modal-daily-progress';
            if (modalCard.insertBefore) {
              if (emojiPreviewEl?.parentElement === modalCard) {
                modalCard.insertBefore(progressEl, emojiPreviewEl);
              } else if (shareActionRow?.parentElement === modalCard) {
                modalCard.insertBefore(progressEl, shareActionRow);
              } else {
                modalCard.appendChild?.(progressEl);
              }
            }
          }

          // 2) Primary CTA container placed after #bit-wrapper and before close row
          let ctaWrap = $id('fa-modal-next-game-wrap');
          if (!ctaWrap) {
            ctaWrap = $el('div');
            ctaWrap.id = 'fa-modal-next-game-wrap';
            ctaWrap.className = 'fa-modal-next-cta-wrap';
            if (modalCard.insertBefore && closeRowEl?.parentElement === modalCard) {
              modalCard.insertBefore(ctaWrap, closeRowEl);
            } else {
              modalCard.appendChild?.(ctaWrap);
            }
          }

          const renderBar = (label, rightHtml, ariaLabel, max, val, pct) =>
            `<div class="fa-modal-daily-progress-header"><span class="fa-modal-daily-progress-count">${label}</span>` +
            `<span class="fa-modal-daily-progress-reset">${rightHtml}</span></div>` +
            `<div class="fa-modal-daily-progress-track"><div class="fa-modal-daily-progress-fill" role="progressbar" aria-label="${ariaLabel}" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${val}" style="width: ${pct}%;"></div></div>`;
          const renderCta = (id, href, attr, title, pill) =>
            `<a id="${id}" href="${href}" class="fa-modal-next-cta" ${attr}><span class="fa-modal-next-cta-title">${title}</span><span class="fa-modal-next-cta-pill"><span>${pill}</span>${faIconSvg(ICON_ARROW_FORWARD, 15, 'fa-modal-next-cta-arrow shrink-0')}</span></a>`;

          if (activeLeague) {
            const slug = activeLeague.slug || '';
            const rawLeagueName = String(activeLeague.leagueName || slug).trim();
            const leagueName = escapeStatsHtml(rawLeagueName);
            const p =
              (typeof activeLeague.getPackProgress === 'function'
                ? activeLeague.getPackProgress()
                : leagueApi?.getPackProgress?.(activeGameId)) || {};
            const total = Math.max(1, +(p.total || activeLeague.total) || 1);
            const solved = Math.min(
              total,
              Math.max(
                0,
                typeof p.solved === 'number'
                  ? p.solved
                  : Object.keys(new FootyStorage(activeGameId).getStats().history || {}).filter(
                      (k) => !k.startsWith('bit_')
                    ).length
              )
            );
            const remaining = Math.max(0, total - solved);
            const isPackComplete = Boolean(p.allCompleted) || remaining === 0;
            const progressText = isPackComplete
              ? t(
                  'league_pack_complete',
                  { league: leagueName, completed: solved, total },
                  isEs ? `${leagueName} · PACK COMPLETADO` : `${leagueName} · PACK COMPLETE`
                )
              : t(
                  'league_pack_progress_played',
                  { league: leagueName, completed: solved, total },
                  isEs
                    ? `${leagueName} · ${solved} / ${total} JUGADOS`
                    : `${leagueName} · ${solved} / ${total} PLAYED`
                );
            const progressRightLabel = isPackComplete
              ? `${solved} / ${total}`
              : t('league_pack_progress_label', isEs ? 'PROGRESO DEL PACK' : 'PACK PROGRESS');

            progressEl.setAttribute?.('data-league', slug);
            progressEl.innerHTML = renderBar(
              progressText,
              progressRightLabel,
              progressText,
              total,
              solved,
              Math.round((solved / total) * 100)
            );

            const hubUrl = escapeStatsHtml(activeLeague.hubUrl || (isEs ? '/es/' : '/'));
            const dailyUrl = escapeStatsHtml(
              activeLeague.dailyUrl || (activeGameId ? `${activeGameId}.html` : isEs ? '/es/' : '/')
            );
            const hubLabel = t(
              'league_back_to_hub',
              { league: leagueName },
              isEs ? `VOLVER AL HUB DE ${leagueName}` : `BACK TO ${leagueName} HUB`
            );
            const dailyLabel = t(
              'league_play_daily_puzzle',
              isEs ? 'JUGAR RETO DIARIO' : 'PLAY DAILY PUZZLE'
            );
            const leagueAttr = `data-league="${escapeStatsHtml(slug)}"`;
            const nextHref =
              p.nextHref !== undefined
                ? p.nextHref
                : activeLeague.nextHref !== undefined
                  ? activeLeague.nextHref
                  : remaining && activeGameId && slug && activeLeague.index + 1 < total
                    ? `${activeGameId}.html?league=${encodeURIComponent(slug)}&p=${activeLeague.index + 2}`
                    : null;
            const hrefPageMatch =
              typeof nextHref === 'string' ? nextHref.match(/[?&]p=(\d+)/i) : null;
            const nextNum =
              typeof p.nextIndex === 'number' && p.nextIndex >= 0
                ? p.nextIndex + 1
                : hrefPageMatch
                  ? parseInt(hrefPageMatch[1], 10)
                  : typeof activeLeague.nextIndex === 'number' && activeLeague.nextIndex >= 0
                    ? activeLeague.nextIndex + 1
                    : typeof activeLeague.index === 'number' && activeLeague.index + 1 < total
                      ? activeLeague.index + 2
                      : null;

            if (!isPackComplete && remaining && nextHref) {
              const playNextTitle = nextNum
                ? t(
                    'league_play_next',
                    { league: leagueName, num: nextNum },
                    isEs
                      ? `SIGUIENTE: ${leagueName} #${nextNum}`
                      : `PLAY NEXT: ${leagueName} #${nextNum}`
                  )
                : t(
                    'play_next_game',
                    { game: leagueName },
                    isEs ? `SIGUIENTE: ${leagueName}` : `PLAY NEXT: ${leagueName}`
                  );
              const leftText =
                remaining === 1
                  ? t('daily_left_one', isEs ? '1 RESTANTE' : '1 LEFT')
                  : t(
                      'daily_left_count',
                      { count: remaining },
                      isEs ? `${remaining} RESTANTES` : `${remaining} LEFT`
                    );

              ctaWrap.innerHTML =
                renderCta(
                  'fa-modal-next-league-cta',
                  escapeStatsHtml(nextHref),
                  leagueAttr,
                  playNextTitle,
                  leftText
                ) +
                `<a id="fa-modal-league-hub-link" href="${hubUrl}" class="fa-modal-league-hub-link" ${leagueAttr}>${faIconSvg(ICON_ARROW_BACK, 14)}<span>${hubLabel}</span></a>`;

              const nextLeagueCtaEl =
                ctaWrap.querySelector?.('#fa-modal-next-league-cta') ||
                $id('fa-modal-next-league-cta');
              nextLeagueCtaEl?.addEventListener?.('click', () => {
                trackEvent('league_next_puzzle_cta_click', {
                  from_game: activeGameId || 'unknown',
                  to_game: activeGameId || 'unknown',
                  league_id: slug,
                  locale: lang,
                  extraDetails: `surface: end_modal | next_puzzle: ${nextNum || ''} | pack_completed: ${solved}/${total}`,
                });
              });

              const leagueHubLinkEl =
                ctaWrap.querySelector?.('#fa-modal-league-hub-link') ||
                $id('fa-modal-league-hub-link');
              leagueHubLinkEl?.addEventListener?.('click', () => {
                trackEvent('league_hub_cta_click', {
                  from_game: activeGameId || 'unknown',
                  to_game: 'leagues',
                  league_id: slug,
                  locale: lang,
                  extraDetails: `surface: end_modal_secondary | pack_completed: ${solved}/${total}`,
                });
              });
            } else {
              ctaWrap.innerHTML =
                renderCta(
                  'fa-modal-league-hub-cta',
                  hubUrl,
                  leagueAttr,
                  hubLabel,
                  `${solved}/${total}`
                ) +
                `<a id="fa-modal-league-daily-link" href="${dailyUrl}" class="fa-modal-league-hub-link" ${leagueAttr}>${faIconSvg(ICON_SPORTS_SOCCER, 14)}<span>${dailyLabel}</span></a>`;

              const leagueHubCtaEl =
                ctaWrap.querySelector?.('#fa-modal-league-hub-cta') ||
                $id('fa-modal-league-hub-cta');
              leagueHubCtaEl?.addEventListener?.('click', () => {
                trackEvent('league_hub_cta_click', {
                  from_game: activeGameId || 'unknown',
                  to_game: 'leagues',
                  league_id: slug,
                  locale: lang,
                  extraDetails: `surface: end_modal | pack_completed: ${solved}/${total}`,
                });
              });
            }
          } else {
            const snapshot = FootyDailyProgress.getSnapshot({
              excludeGameId: activeGameId,
              context: 'game',
              lang,
            });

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
            const resetLabel = t('daily_reset_in', 'NEXT RESET IN');
            const initialCountdown = FootyDailyProgress.formatUtcCountdown();

            progressEl.innerHTML = renderBar(
              playedLabel,
              `${resetLabel} <span id="fa-modal-reset-timer" class="fa-modal-reset-timer">${initialCountdown}</span>`,
              playedLabel,
              snapshot.total,
              snapshot.completed,
              snapshot.percent
            );

            const timerEl =
              progressEl.querySelector?.('#fa-modal-reset-timer') || $id('fa-modal-reset-timer');
            if (timerEl) {
              stopDailyCountdown = FootyDailyProgress.startUtcCountdown((formatted) => {
                timerEl.textContent = formatted;
              });
            }

            if (!snapshot.allCompleted && snapshot.nextGame) {
              const nextGame = snapshot.nextGame;
              const playNextText = t(
                'play_next_game',
                { game: nextGame.title },
                `PLAY NEXT: ${nextGame.title}`
              );
              const leftText =
                snapshot.remaining === 1
                  ? t('daily_left_one', '1 LEFT')
                  : t(
                      'daily_left_count',
                      { count: snapshot.remaining },
                      `${snapshot.remaining} LEFT`
                    );

              ctaWrap.innerHTML = renderCta(
                'fa-modal-next-game-cta',
                nextGame.url,
                `data-game-id="${nextGame.id}"`,
                playNextText,
                leftText
              );

              const nextCtaEl =
                ctaWrap.querySelector?.('#fa-modal-next-game-cta') || $id('fa-modal-next-game-cta');
              nextCtaEl?.addEventListener?.('click', () => {
                trackEvent('next_game_cta_click', {
                  from_game: activeGameId || 'unknown',
                  to_game: nextGame.id,
                  daily_completed: snapshot.completed,
                  locale: snapshot.locale,
                });
              });
            } else {
              const hubUrl = FootyDailyProgress.resolveHubUrl({ context: 'game', lang });
              const allDoneText = t('daily_all_done_cta', 'ALL DONE — BACK TO HUB');
              ctaWrap.innerHTML = `<a id="fa-modal-all-done-cta" href="${hubUrl}" class="fa-modal-all-done-cta">${faIconSvg(ICON_HOME, 16)}<span>${allDoneText}</span></a>`;

              const allDoneCtaEl =
                ctaWrap.querySelector?.('#fa-modal-all-done-cta') || $id('fa-modal-all-done-cta');
              allDoneCtaEl?.addEventListener?.('click', () => {
                trackEvent('all_done_hub_cta_click', {
                  from_game: activeGameId || 'unknown',
                  to_game: snapshot.league ? 'leagues' : 'lobby',
                  daily_completed: snapshot.completed,
                  locale: snapshot.locale,
                });
              });
            }
          }
        }
      } catch (_) {}

      // Back-in-time links
      if (cfg.backInTimeContainerId && opts.backInTimeLinks?.length) {
        const container = $id(cfg.backInTimeContainerId);
        if (container) {
          container.innerHTML = '';
          opts.backInTimeLinks.forEach((link, idx) => {
            const a = $el('a');
            a.href = link.href;
            a.className = 'fa-bit-link';
            a.innerHTML = `${faIconSvg(ICON_HISTORY, 14)}${link.label}`;
            const archiveGameId = link.gameId || opts.gameId || getActiveGameMetadata().gameId;
            const daysAgo =
              typeof link.daysAgo === 'number' && !isNaN(link.daysAgo)
                ? link.daysAgo
                : (() => {
                    const m = String(link.href || '').match(/_d(\d+)\.html/i);
                    return m ? parseInt(m[1], 10) : idx + 1;
                  })();
            if (archiveGameId) a.setAttribute?.('data-game-id', archiveGameId);
            a.setAttribute?.('data-days-ago', String(daysAgo));
            a.addEventListener?.('click', () => {
              trackEvent('archive_replay_click', {
                game_id: archiveGameId,
                days_ago: daysAgo,
                extraDetails: 'surface: end_modal',
              });
            });
            container.appendChild(a);
          });
          container.parentElement?.classList.remove('hidden');
        }
      }

      runtimeState.lastEndGameOpts = opts;
      hidePostGameControls();
      ensurePostGameBar();
      ensureModalCloseLabel();
      if (modal) {
        modal.classList.remove('hidden');
        FootyDialog.open(modal, {
          labelledBy: cfg.titleId || 'modal-title',
          onRequestClose: () => this.hide(),
        });
      }

      if (!isRestore) {
        const parts = [resolvedTitle];
        if (opts.score !== undefined && opts.maxScore !== undefined) {
          parts.push(
            _tKey(
              'a11y_modal_score',
              isEs
                ? `Puntuación final ${opts.score} de ${opts.maxScore}.`
                : `Final score ${opts.score} out of ${opts.maxScore}.`,
              { score: opts.score, maxScore: opts.maxScore }
            )
          );
        } else if (resolvedMsg) {
          parts.push(resolvedMsg);
        }
        FootyAnnouncer.announce(parts.filter(Boolean).join(' '), 'polite');
      }
    };
  }

  // ── Module: src/footy-ui/js/index.js ──
  /**
   * footy-ui.js — Playmaker Shared Component Library
   *
   * Loaded by every game BEFORE the game-specific script.
   * Exposes a global `FootyUI` object with factory methods for all
   * shared game components: autocomplete dropdown, lives, hints,
   * end-game modal, share, localStorage storage, and back-in-time.
   *
   * Modular source lives under `src/footy-ui/js/` and is bundled into
   * `games/footy-ui.js` and `games/footy-ui.min.js` via `npm run build:runtime`.
   */

  function initFootyUIRuntime(global) {
    if (enforceCanonicalDomain()) {
      return;
    }

    bindGameStartListeners();

    // ────────────────────────────────────────────────────────
    // Public API
    // ────────────────────────────────────────────────────────
    global.FootyUI = {
      FootyAnnouncer,
      announce: (msg, politeness) => FootyAnnouncer.announce(msg, politeness),
      announceHint: (details, opts) => FootyAnnouncer.announceHint(details, opts),
      announceReveal: (details, opts) => FootyAnnouncer.announceReveal(details, opts),
      FootyCatalog,
      loadCatalog: (type) => FootyCatalog.loadSeed(type),
      FootyDialog,
      moveFocusSafely,
      preserveFocusOnRemoval,
      FootyDropdown,
      formatPlayerBadge,
      reportCatalogError,
      FootyLives,
      FootyModal,
      FootyStorage,
      FootyWrongGuesses,
      buildBackInTimeLinks,
      initAccentColor,
      initGameNote,
      isSpanishLocale,
      showGuessError,
      shakeElement,
      share,
      shareWhatsApp,
      buildShareText,
      buildShareUrl,
      getUrlSource,
      buildEmojiGrid,
      remapEmojiGrid,
      formatFee,
      formatCompetition,
      formatMatchDate,
      todayStr,
      toast,
      confirm: confirmModal,
      showFeedback,
      openFeedback,
      getActiveGameMetadata,
      submitFeedbackPayload,
      initContactForm,
      initReportBugForm,
      initSupportForms,
      startVarReview,
      createVarLifecycleController,
      getVarState: () => varState,
      trackEvent,
      trackGuess: (params) => trackEvent('guess', params),
      trackHint: (params) => trackEvent('hint', params),
      trackSkip: (params) => trackEvent('skip', params),
      trackGiveUp: (params) => trackEvent('give_up', params),
      trackExtraLife: (params) => trackEvent('extra_life', params),
      trackVarAppeal: (params) => trackEvent('var_appeal', params),
      trackVarDecision: (params) => trackEvent('var_decision', params),
      trackGameEnd: (params) => trackEvent('game_end', params),
      syncPuzzleOverrides,
      resolveOverrideSteps,
      upsertOverridePlayer,
      getVisitorId,
      getSessionId,
      normalizeStr,
      CLUB_ALIASES,
      canonicalClub,
      stripClubAffixes,
      isClubMatch,
      isPlayerMatch,
      dedupePlayers,
      initPWAInstall,
      showIOSInstallSheet,
      renderPWABanner,
      initLanguageSwitcher,
      initHowToPlay,
      ONBOARDING_REGISTRY,
      resolveOnboardingGameId,
      shouldAutoOpenHowToPlay,
      initStatsModal,
      openStatsModal,
      closeStatsModal,
      computeGameStatsData,
      DISPLAY_PREFS_STORAGE_KEY,
      getDisplayPrefs,
      setDisplayPrefs,
      applyDisplayPrefs,
      initDisplaySettings,
      openSettingsModal,
      closeSettingsModal,
      CHALLENGE_SCHEMA_VERSION,
      CHALLENGE_NAME_STORAGE_KEY,
      sanitizeChallengeName,
      getChallengeName,
      setChallengeName,
      encodeChallengePayload,
      decodeChallengePayload,
      compareChallengeResults,
      getActiveChallenge,
      syncChallengePuzzleNum,
      dismissChallengeBanner,
      renderChallengeBanner,
      initChallenge,
      initGameSuggestions,
      GAMES_REGISTRY,
      FootyDailyProgress,
      isNewGame,
      getGamePuzzleNum,
      prefersReducedMotion,
      scrollToElement,
      renderOutcomeBadge,
      FootyConsent,
    };

    global.FootyConsent = FootyConsent;

    // DOM Ready Auto-initializations
    const _bootFootyUI = () => {
      FootyAnnouncer.init();
      initAnalyticsAndConsent();
      initFeedbackSystem();
      initSupportForms();
      initPWAInstall();
      initLanguageSwitcher();
      initDelegatedAnalyticsTracking();
      initHowToPlay();
      initStatsModal();
      initDisplaySettings();
      initChallenge();
      autoInitSuggestions();
      if (!isPendingLeagueLoad(getActiveGameMetadata().gameId)) {
        trackEvent('page_view');
      }
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', _bootFootyUI);
    } else {
      _bootFootyUI();
    }
  }

  initFootyUIRuntime(window);
})();
