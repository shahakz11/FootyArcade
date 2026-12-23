// Core DOM helpers, configuration, i18n lookup, and shared formatting utilities
import { runtimeState } from './state.js';

export const $id = (s) => document.getElementById(s);
export const $el = (t) => document.createElement(t);

export const _once = (fn) => {
  let p;
  return () =>
    (p ??= fn().catch((err) => {
      p = null;
      throw err;
    }));
};

// ── Global Configuration ──────────────────────────────────
export const FEEDBACK_WEBHOOK_URL =
  'https://script.google.com/macros/s/AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA/exec';

// ── Canonical Domain & Route Enforcement ─────────────────
export function enforceCanonicalDomain() {
  const loc = typeof window !== 'undefined' && window.location;
  if (!loc) return false;
  const { hostname: h, pathname: p } = loc;
  if (h === 'footyarcade.web.app' || h === 'footyarcade.firebaseapp.com') {
    loc.replace(`https://playmaker.best${p}${loc.search}${loc.hash}`);
    return true;
  }
  if (p.startsWith('/templates/') || p.includes('_template.html')) {
    loc.replace('https://playmaker.best/');
    return true;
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
  const q = String(query || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 80);
  if (!q || !FEEDBACK_WEBHOOK_URL) return callback(null);
  fetch(`${FEEDBACK_WEBHOOK_URL}?action=giphy_search&q=${encodeURIComponent(q)}`)
    .then((r) => {
      if (!r?.ok) throw new Error(r?.status);
      return r.json();
    })
    .then((d) => {
      const u = typeof d?.gifUrl === 'string' ? d.gifUrl.trim() : '';
      callback(/^https?:\/\//i.test(u) ? u : null);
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
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const st = document.documentElement.style;
  st.setProperty('--fa-accent-rgb', `${r},${g},${b}`);
  st.setProperty('--fa-accent-glow', `rgba(${r},${g},${b},0.25)`);
}

// ────────────────────────────────────────────────────────
// 9. Utility helpers
// ────────────────────────────────────────────────────────
export function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

export function formatSolveTime(sec) {
  const s = Math.round(Number(sec));
  return Number.isFinite(s) && s > 0
    ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
    : '';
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
  el?.scrollIntoView?.({
    ...opts,
    behavior: prefersReducedMotion() ? 'auto' : opts?.behavior || 'smooth',
  });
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
export const ICON_WARNING =
  'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0M12 9v4m0 4h.01';

export function faIconSvg(d, size = 18, className = '', style = '', sw = 2) {
  const c = className ? ` class="${className}"` : '';
  const s = style ? ` style="${style}"` : '';
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${c}${s} aria-hidden="true" focusable="false"><path d="${d}"/></svg>`;
}

export function createHeaderIconBtn(id, cls, ariaLabel, title, iconPath, onClick) {
  const btn = $el('button');
  btn.id = id;
  btn.type = 'button';
  btn.className = `${cls} text-on-surface-variant hover:text-accent transition-colors p-1.5 rounded-lg hover:bg-white/5 cursor-pointer`;
  btn.setAttribute('aria-label', ariaLabel);
  btn.setAttribute('title', title);
  btn.innerHTML = faIconSvg(iconPath, 20);
  btn.addEventListener('click', () => onClick(btn));
  return btn;
}

function insertHeaderBtn(btn, anchors, header) {
  for (const [id, after] of anchors) {
    const anchor = $id(id);
    if (anchor?.parentNode) {
      anchor.parentNode.insertBefore(btn, after ? anchor.nextSibling || null : anchor);
      return;
    }
  }
  const h = header || document.querySelector?.('header');
  if (!h) return;
  const target = h.querySelector?.(':scope > div:last-child, :scope > nav:last-child') || h;
  target.appendChild?.(btn);
}

export function mountStatsTrigger(gameId, onOpenStats) {
  if (typeof document === 'undefined' || !gameId || $id('stats-btn')) return;

  const isEs = isSpanishLocale();
  const statsBtn = createHeaderIconBtn(
    'stats-btn',
    'fa-header-stats-btn',
    _tKey('stats_btn_aria', isEs ? 'Ver estadísticas' : 'View statistics'),
    _tKey('stats_title', isEs ? 'Estadísticas' : 'Statistics'),
    'M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z',
    onOpenStats
  );

  if (gameId !== 'lobby') {
    const htpBtn = $id('how-to-play-btn');
    if (htpBtn?.parentNode) htpBtn.parentNode.insertBefore(statsBtn, htpBtn);
    return;
  }

  insertHeaderBtn(statsBtn, [
    ['fa-settings-btn', 0],
    ['lang-switcher', 1],
    ['nav-back-lobby', 0],
  ]);
}

export function mountSettingsTrigger(onOpenSettings) {
  if (typeof document === 'undefined') return;
  applyDisplayPrefs(getDisplayPrefs());
  if ($id('fa-settings-btn')) return;

  const header = document.querySelector?.('header');
  if (!header) return;

  const isEs = isSpanishLocale();
  const btn = createHeaderIconBtn(
    'fa-settings-btn',
    'fa-header-settings-btn',
    _tKey('settings_btn_aria', isEs ? 'Ajustes de pantalla' : 'Display settings'),
    _tKey('settings_title', isEs ? 'Ajustes' : 'Settings'),
    'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6m7.4 6a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l-.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
    onOpenSettings
  );

  insertHeaderBtn(
    btn,
    [
      ['how-to-play-btn', 1],
      ['stats-btn', 1],
      ['lang-switcher', 1],
      ['nav-back-lobby', 0],
    ],
    header
  );
}

export function mountFeedbackTrigger() {
  if (typeof document === 'undefined' || $id('fa-feedback-btn') || $id('fa-feedback-modal')) {
    return;
  }
  const trigger = $el('button');
  trigger.type = 'button';
  trigger.className = 'fa-feedback-trigger';
  trigger.id = 'fa-feedback-btn';
  trigger.innerHTML = `${faIconSvg(ICON_RATE_REVIEW, 18, 'shrink-0')}<span>${_tKey('feedback', isSpanishLocale() ? 'Comentarios' : 'Feedback')}</span>`;
  const dock = $el('div');
  dock.className = 'fa-feedback-dock';
  dock.appendChild(trigger);
  (
    document.querySelector?.('footer') ||
    document.querySelector?.('main') ||
    document.body
  )?.appendChild?.(dock);
}

// ── Synchronous Boot Primitives (Display Prefs, League Guard, Emoji Grid) ──
export const DISPLAY_PREFS_STORAGE_KEY = 'footy_v2_display_prefs';
const DEFAULT_DISPLAY_PREFS = Object.freeze({
  theme: 'dark',
  contrast: 'default',
  sound: 'on',
});

let _memoryDisplayPrefs = null;

const _normalizePrefs = (r) => ({
  theme: r?.theme === 'light' ? 'light' : 'dark',
  contrast: r?.contrast === 'high' ? 'high' : 'default',
  sound: r?.sound === 'off' ? 'off' : 'on',
});

export function getDisplayPrefs() {
  try {
    const raw = localStorage?.getItem(DISPLAY_PREFS_STORAGE_KEY);
    if (raw) return { ...(_memoryDisplayPrefs = _normalizePrefs(JSON.parse(raw))) };
  } catch (_) {}
  return { ...(_memoryDisplayPrefs || DEFAULT_DISPLAY_PREFS) };
}

export function applyDisplayPrefs(prefs) {
  const n = (_memoryDisplayPrefs = _normalizePrefs(prefs));
  const root = typeof document !== 'undefined' && document.documentElement;
  if (root) {
    root.setAttribute?.('data-theme', n.theme);
    root.setAttribute?.('data-contrast', n.contrast);
    root.classList?.[n.theme === 'light' ? 'remove' : 'add']('dark');
    let meta = document.querySelector?.('meta[name="theme-color"]');
    if (!meta && document.head && document.createElement) {
      meta = $el('meta');
      meta.setAttribute('name', 'theme-color');
      document.head.appendChild(meta);
    }
    meta?.setAttribute?.('content', n.theme === 'light' ? '#f6f7f9' : '#0e0e0e');
  }
  return n;
}

function _syncSettingsSwitchStates(prefs) {
  const c = _normalizePrefs(prefs);
  [
    ['dark-theme', c.theme === 'dark'],
    ['high-contrast', c.contrast === 'high'],
    ['sound-effects', c.sound !== 'off'],
  ].forEach(([k, v]) => $id(`fa-toggle-${k}`)?.setAttribute?.('aria-checked', String(v)));
}

let _sfxS;
export function playSfx(cue) {
  if (getDisplayPrefs().sound === 'off') return;
  if (typeof window !== 'undefined' && window.FootySfx?.play)
    return cue && window.FootySfx.play(cue);
  if (typeof document === 'undefined') return;
  if (!_sfxS) {
    _sfxS = $el('script');
    _sfxS.src = `${(runtimeState.entryScriptUrl || '/games/').replace(/[^/]+$/, '')}footy-sfx.min.js`;
    _sfxS.onerror = () => (_sfxS = 0);
    document.head?.appendChild?.(_sfxS);
  }
  if (cue) _sfxS.addEventListener?.('load', () => playSfx(cue), { once: true });
}

export function setDisplayPrefs(partial) {
  const next = (_memoryDisplayPrefs = _normalizePrefs({ ...getDisplayPrefs(), ...partial }));
  try {
    localStorage?.setItem(DISPLAY_PREFS_STORAGE_KEY, JSON.stringify(next));
  } catch (_) {}
  applyDisplayPrefs(next);
  _syncSettingsSwitchStates(next);
  try {
    window?.dispatchEvent?.(
      typeof CustomEvent === 'function'
        ? new CustomEvent('footy:display-prefs-changed', { detail: { ...next } })
        : { type: 'footy:display-prefs-changed', detail: { ...next } }
    );
  } catch (_) {}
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
  let out = '';
  for (let i = 0; i < maxScore; i++) {
    if (i && i % 5 === 0) out += '\n';
    out += i < score ? '🟩' : isPartial ? '🟨' : '⬛';
  }
  return remapEmojiGrid(out);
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

export function getDisplayMode() {
  try {
    if (
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
      window.navigator?.standalone === true ||
      document.referrer?.includes?.('android-app://')
    )
      return 'standalone';
  } catch (_) {}
  return 'browser';
}

export {
  ensurePwaPromptBuffer,
  initPwaBoot,
  consumeBufferedInstallPrompt,
} from './pwa-prompt-buffer.js';
