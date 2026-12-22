// Core DOM helpers, configuration, i18n lookup, and shared formatting utilities

export const $id = (s) => document.getElementById(s);
export const $el = (t) => document.createElement(t);

// ── Global Configuration ──────────────────────────────────
export const FEEDBACK_WEBHOOK_URL =
  'https://script.google.com/macros/s/AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA/exec';

// ── Canonical Domain & Route Enforcement ─────────────────
export function enforceCanonicalDomain() {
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

export const isSpanishLocale = () => {
  if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.isSpanish === 'function') {
    return FootyI18n.isSpanish();
  }
  return (
    (typeof document !== 'undefined' && document.documentElement?.lang === 'es') ||
    Boolean(typeof window !== 'undefined' && window.location?.pathname?.includes('/es/'))
  );
};

export function escapeStatsHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const uiT = (key, paramsOrFallback, fallbackStr) =>
  _tKey(
    key,
    typeof fallbackStr === 'string'
      ? fallbackStr
      : typeof paramsOrFallback === 'string'
        ? paramsOrFallback
        : key,
    paramsOrFallback && typeof paramsOrFallback === 'object' ? paramsOrFallback : undefined
  );

export function _tKey(key, fallback, vars, lang) {
  if (typeof FootyI18n !== 'undefined') {
    if (typeof FootyI18n.tr === 'function') {
      return FootyI18n.tr(key, fallback, vars, lang);
    }
    if (typeof FootyI18n.t === 'function') {
      const val = lang ? FootyI18n.t(key, vars || {}, lang) : FootyI18n.t(key, vars || fallback);
      if (val && val !== key) return val;
    }
  }
  return fallback;
}

export function fetchGiphyGif(query, callback) {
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
export function initAccentColor(hex) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  document.documentElement.style.setProperty('--fa-accent-rgb', `${r},${g},${b}`);
  document.documentElement.style.setProperty('--fa-accent-glow', `rgba(${r},${g},${b},0.25)`);
}

// ────────────────────────────────────────────────────────
// 9. Utility helpers
// ────────────────────────────────────────────────────────
export function formatFee(val, transferType) {
  const isEs = isSpanishLocale();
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

export function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Returns true when the user prefers reduced motion (WCAG 2.2 SCR40).
 */
export function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Scrolls an element into view respecting prefers-reduced-motion.
 */

export function scrollToElement(el, opts) {
  if (!el || typeof el.scrollIntoView !== 'function') return;
  const options = Object.assign({}, opts || {});
  options.behavior = prefersReducedMotion() ? 'auto' : options.behavior || 'smooth';
  el.scrollIntoView(options);
}

export const ICON_ADD_BOX = 'M4 4h16v16H4zm8 4v8m-4-4h8';
export const ICON_ARROW_BACK = 'M19 12H5m7 7-7-7 7-7';
export const ICON_ARROW_FORWARD = 'M5 12h14m-7-7 7 7-7 7';
export const ICON_CANCEL = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m3 7-6 6m0-6 6 6';
export const ICON_CHAT = 'M21 12a8.5 8.5 0 0 1-12 7.5L3 21l1.5-6A8.5 8.5 0 1 1 21 12';
export const ICON_CHECK_CIRCLE = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m-3 10 2 2 4-4';
export const ICON_CLOSE = 'M18 6 6 18M6 6l12 12';
export const ICON_COOKIE =
  'M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5M9 9h0m7 6h0m-4-3h0m-3 4h0';
export const ICON_DOWNLOAD = 'M4 17v3h16v-3M7 10l5 5 5-5m-5 5V3';
export const ICON_EMOJI_EVENTS =
  'M6 4H3v4a3 3 0 0 0 3 3m12-7h3v4a3 3 0 0 1-3 3M6 3h12v6a6 6 0 0 1-12 0zm6 12v6m-4 0h8';
export const ICON_FLAG = 'M4 22V4l8-1 8 2v11l-8-2-8 1';
export const ICON_HISTORY = 'M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l4 2';
export const ICON_HOME = 'M3 10 12 3l9 7v11H3zm6 11v-8h6v8';
export const ICON_INSTALL_MOBILE = 'M6 2h12v20H6zm6 16h0';
export const ICON_IOS_SHARE = 'M4 12v9h16v-9M16 6l-4-4-4 4m4-4v13';
export const ICON_LEADERBOARD = 'M18 20V10M12 20V4M6 20v-6';
export const ICON_LINK =
  'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 6a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2';
export const ICON_LIVE_TV = 'M3 7h18v14H3zm14-5-5 5-5-5';
export const ICON_RATE_REVIEW = 'M3 4h18v13H7l-4 4zm5 6h8m-8 3h5';
export const ICON_ROTATE_RIGHT = 'M21 12a9 9 0 1 1-3-6.7L21 8m0-5v5h-5';
export const ICON_SHARE =
  'M18 5a2 2 0 1 0 0 .1M6 12a2 2 0 1 0 0 .1M18 19a2 2 0 1 0 0 .1M8 13l8 5m0-12-8 5';
export const ICON_SPORTS_SOCCER =
  'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m0 5 4.5 3.2-1.7 5.3H9.2l-1.7-5.3zm0 0V2m4.5 8.2 4.7-1.5m-6.4 6.8 2.9 4.1m-8.5-4.1-2.9 4.1M7.5 10.2 2.8 8.7';

export function faIconSvg(d, size = 18, className = '', style = '', sw = 2) {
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
export function renderOutcomeBadge(status, opts) {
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

export function formatCompetition(slug) {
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
export function formatMatchDate(isoDate, lang) {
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

export function initGameNote(note, opts) {
  if (!note) return false;
  const bar = $id(opts?.barId || 'game-note-bar');
  const text = $id(opts?.textId || 'game-note-text');
  if (!bar || !text) return false;
  text.textContent = note;
  bar.classList.remove('hidden');
  return true;
}

export function shakeElement(elOrId, durationMs = 400) {
  const el = typeof elOrId === 'string' ? $id(elOrId) : elOrId;
  if (!el?.classList) return;
  el.classList.add('animate-shake');
  setTimeout(() => el.classList.remove('animate-shake'), durationMs);
}

// ── Synchronous Boot Primitives (Display Prefs, League Guard, Emoji Grid) ──
export const DISPLAY_PREFS_STORAGE_KEY = 'footy_v2_display_prefs';
const DEFAULT_DISPLAY_PREFS = Object.freeze({
  theme: 'dark',
  contrast: 'default',
});

let _memoryDisplayPrefs = null;

export function _normalizePrefs(raw) {
  const theme = raw && raw.theme === 'light' ? 'light' : 'dark';
  const contrast = raw && raw.contrast === 'high' ? 'high' : 'default';
  return { theme, contrast };
}

export function getDisplayPrefs() {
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

export function applyDisplayPrefs(prefs) {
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
    if (typeof document.querySelector === 'function') {
      let meta = document.querySelector('meta[name="theme-color"]');
      if (!meta && document.head && typeof document.createElement === 'function') {
        meta = document.createElement('meta');
        meta.setAttribute('name', 'theme-color');
        document.head.appendChild(meta);
      }
      meta?.setAttribute?.('content', normalized.theme === 'light' ? '#f6f7f9' : '#0e0e0e');
    }
  }

  return normalized;
}

export function _syncSettingsSwitchStates(prefs) {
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

export function setDisplayPrefs(partial) {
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

export const isPendingLeagueLoad = (gameId) => {
  if (typeof window === 'undefined' || window.FootyLeagueMode?.active) return false;
  const { search, pathname } = window.location || {};
  const lm = window.FootyLeagueMode;
  return Boolean(
    lm?.parseLeagueParams
      ? lm.parseLeagueParams(search, pathname, gameId)
      : window.FootyUI?.hasPendingLeagueParam?.(search, pathname, gameId)
  );
};

export const isLeagueLoadInFlight = (gameId) =>
  typeof window !== 'undefined' &&
  (window.FootyLeagueMode
    ? Boolean(window.FootyLeagueMode.pendingLoad)
    : isPendingLeagueLoad(gameId));

export function remapEmojiGrid(gridStr) {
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

export function buildEmojiGrid(score, maxScore, won, isPartial = false) {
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

export function extractRarityEventFields(opts) {
  if (!opts || !Number.isFinite(opts.rarityScore)) return;
  const tier = opts.rarityTierKey || opts.rarityTier;
  const pick = typeof opts.rarestPick === 'string' ? opts.rarestPick : opts.rarestPick?.name;
  return {
    rarity_score: Math.round(opts.rarityScore),
    ...(tier && { rarity_tier: tier }),
    ...(pick && { rarest_pick: pick }),
  };
}
