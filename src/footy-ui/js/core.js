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

export const isSpanishLocale = () =>
  (typeof FootyI18n !== 'undefined' && FootyI18n.getLang?.() === 'es') ||
  (typeof document !== 'undefined' && document.documentElement?.lang === 'es') ||
  Boolean(window.location?.pathname?.includes('/es/'));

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
  if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.t === 'function') {
    const val = lang ? FootyI18n.t(key, vars || {}, lang) : FootyI18n.t(key, vars || fallback);
    if (val && val !== key) return val;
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
