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

export function bootLazyModules(tasks, target = typeof window < 'u' ? window : null) {
  const pending = new Set(tasks.map(([load, init]) => ({ load, init })));
  let bound = 0;

  const cleanup = () => {
    if (bound && !pending.size) {
      bound = 0;
      target?.removeEventListener?.('online', run);
    }
  };

  const run = () => {
    for (const task of pending) {
      if (task.active) continue;
      task.active = 1;
      Promise.resolve()
        .then(task.load)
        .then(
          (mod) => {
            task.active = 0;
            if (!pending.delete(task)) return;
            cleanup();
            task.init(mod);
          },
          () => {
            task.active = 0;
            if (!bound && pending.size && target?.addEventListener) {
              bound = 1;
              target.addEventListener('online', run);
            }
          }
        );
    }
  };

  run();
  return {
    retry: run,
    cancel: () => {
      pending.clear();
      cleanup();
    },
  };
}

// ── Global Configuration ──────────────────────────────────
export const FEEDBACK_WEBHOOK_URL =
  'https://script.google.com/macros/s/AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA/exec';

// ── Canonical Domain & Route Enforcement ─────────────────
export function enforceCanonicalDomain() {
  const loc = typeof window < 'u' && window.location;
  if (!loc) return false;
  const { hostname: h, pathname: p } = loc;
  const dest =
    h === 'footyarcade.web.app' || h === 'footyarcade.firebaseapp.com'
      ? `${p}${loc.search}${loc.hash}`
      : p.startsWith('/templates/') || p.includes('_template.html')
        ? '/'
        : '';
  if (dest) loc.replace(`https://playmaker.best${dest}`);
  return Boolean(dest);
}

const _LRE = /^\/([a-z]{2})(?=\/|$)/i;
const _nl = (v) => (typeof v === 'string' ? v.trim().toLowerCase().slice(0, 2) : '');
const _LOCALE_META = {
  en: { code: 'en', prefix: '', domain: 'playmaker.best', intlLocale: 'en-US' },
  es: { code: 'es', prefix: '/es', domain: 'playmaker.best/es', intlLocale: 'es-ES' },
  pt: { code: 'pt', prefix: '/pt', domain: 'playmaker.best/pt', intlLocale: 'pt-BR' },
};

export const normalizeLocale = (l) => {
  if (
    typeof FootyI18n < 'u' &&
    FootyI18n.normalizeLocale &&
    l !== undefined &&
    l !== null &&
    l !== ''
  ) {
    return FootyI18n.normalizeLocale(l);
  }
  const c = _nl(l);
  return _LOCALE_META[c] ? c : 'en';
};

export const getLocale = (l) => {
  if (l !== undefined && l !== null && l !== '') return normalizeLocale(l);
  const g = typeof FootyI18n < 'u' ? _nl(FootyI18n.getLang?.()) : '';
  if (g && g !== 'en' && _LOCALE_META[g]) return g;
  const p =
    (typeof window < 'u' && _nl(`${window.location?.pathname || ''}`.match(_LRE)?.[1])) ||
    (typeof document < 'u' && _nl(document.documentElement?.lang)) ||
    g;
  if (p && _LOCALE_META[p]) return p;
  try {
    if (typeof localStorage < 'u') {
      const primary = _nl(localStorage.getItem('playmaker_lang'));
      if (_LOCALE_META[primary]) return primary;
      const legacy = _nl(localStorage.getItem('footy_lang'));
      if (_LOCALE_META[legacy]) return legacy;
    }
    return 'en';
  } catch {
    return 'en';
  }
};

export const resolveActiveLocale = getLocale;

export const getLocaleMeta = (l) => {
  const code = getLocale(l);
  return (
    (typeof FootyI18n < 'u' && FootyI18n.getLocaleMeta?.(code)) ||
    _LOCALE_META[code] ||
    _LOCALE_META.en
  );
};

export const getLocalePrefix = (l) => getLocaleMeta(l).prefix;
export const getLocaleDomain = (l) => getLocaleMeta(l).domain;
export const getIntlLocale = (l) => getLocaleMeta(l).intlLocale;
export const pickLocale = (map, l) => {
  if (!map || typeof map !== 'object') return '';
  const code = getLocale(l);
  return map[code] ?? map.en ?? '';
};
export const formatLocaleNumber = (val, l) => {
  const n = Number(val) || 0;
  try {
    return n.toLocaleString(getIntlLocale(l));
  } catch {
    return String(n);
  }
};
export const stripLocalePrefix = (p) => (p ? `${p}`.replace(_LRE, '') || '/' : '');
export const isSpanishLocale = () =>
  typeof FootyI18n < 'u' && FootyI18n.isSpanish ? FootyI18n.isSpanish() : getLocale() === 'es';

export function escapeStatsHtml(str) {
  return `${str ?? ''}`.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]
  );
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
  if (typeof FootyI18n < 'u') {
    if (FootyI18n.tr) return FootyI18n.tr(key, fallback, vars, lang);
    if (FootyI18n.t) {
      const val = lang ? FootyI18n.t(key, vars || {}, lang) : FootyI18n.t(key, vars || fallback);
      if (val && val !== key) return val;
    }
  }
  return fallback;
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
const DARK_ACCESSIBLE_ACCENT_HEX = {
  '#059669': '#34d399',
  '#10b981': '#34d399',
  '#0ea5e9': '#38bdf8',
  '#ff6699': '#ff94b8',
  '#f97316': '#fb923c',
  '#c084fc': '#d8b4fe',
  '#fb7185': '#fda4af',
};

export function initAccentColor(hex) {
  const resolved = DARK_ACCESSIBLE_ACCENT_HEX[`${hex || ''}`.trim().toLowerCase()] || hex;
  const rgb = [1, 3, 5].map((i) => parseInt(resolved.slice(i, i + 2), 16)).join(',');
  const st = document.documentElement.style;
  st.setProperty('--fa-accent-rgb', rgb);
  st.setProperty('--fa-accent-glow', `rgba(${rgb},0.25)`);
}

// ────────────────────────────────────────────────────────
// 9. Utility helpers
// ────────────────────────────────────────────────────────
export function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

export function formatSolveTime(sec) {
  const s = Math.round(+sec);
  return s > 0 && Number.isFinite(s) ? `${(s / 60) | 0}:${`${s % 60}`.padStart(2, '0')}` : '';
}

/**
 * Returns true when the user prefers reduced motion (WCAG 2.2 SCR40).
 */
export const prefersReducedMotion = () =>
  Boolean(typeof window < 'u' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

/**
 * Scrolls an element into view respecting prefers-reduced-motion.
 */

export function scrollToElement(el, opts) {
  el?.scrollIntoView?.({
    ...opts,
    behavior: prefersReducedMotion() ? 'auto' : opts?.behavior || 'smooth',
  });
}

export const ICON_CLOSE = 'M18 6 6 18M6 6l12 12';
export const ICON_COOKIE =
  'M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5M9 9h0m7 6h0m-4-3h0m-3 4h0';
export const ICON_EMOJI_EVENTS =
  'M6 4H3v4a3 3 0 0 0 3 3m12-7h3v4a3 3 0 0 1-3 3M6 3h12v6a6 6 0 0 1-12 0zm6 12v6m-4 0h8';
export const ICON_RATE_REVIEW = 'M3 4h18v13H7l-4 4zm5 6h8m-8 3h5';

export function faIconSvg(d, size = 18, className = '', style = '', sw = 2) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${className ? ` class="${className}"` : ''}${style ? ` style="${style}"` : ''} aria-hidden="true" focusable="false"><path d="${d}"/></svg>`;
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
  if (typeof document > 'u' || !gameId || $id('stats-btn')) return;

  const statsBtn = createHeaderIconBtn(
    'stats-btn',
    'fa-header-stats-btn',
    _tKey('stats_btn_aria', 'View statistics'),
    _tKey('stats_title', 'Statistics'),
    'M3.5 12.5h4V21h-4zm6.5-5h4V21h-4zm6.5-4.5h4V21h-4z',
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
  if (typeof document > 'u') return;
  applyDisplayPrefs(getDisplayPrefs());
  if ($id('fa-settings-btn')) return;

  const header = document.querySelector?.('header');
  if (!header) return;

  const btn = createHeaderIconBtn(
    'fa-settings-btn',
    'fa-header-settings-btn',
    _tKey('settings_btn_aria', 'Display settings'),
    _tKey('settings_title', 'Settings'),
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6m0-12 2 2.5 3.2-.5.8 3.2 3 2.3v3l-3 2.3-.8 3.2-3.2-.5L12 21l-2-2.5-3.2.5-.8-3.2L3 13.5v-3l3-2.3.8-3.2 3.2.5z',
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
  if (typeof document > 'u' || $id('fa-feedback-btn') || $id('fa-feedback-modal')) return;
  const trigger = $el('button');
  trigger.type = 'button';
  trigger.className = 'fa-feedback-trigger';
  trigger.id = 'fa-feedback-btn';
  trigger.innerHTML = `${faIconSvg(ICON_RATE_REVIEW, 18, 'shrink-0')}<span>${_tKey('feedback', 'Feedback')}</span>`;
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
  theme: 'light',
  contrast: 'default',
  sound: 'on',
});

let _memoryDisplayPrefs = null;

const _normalizePrefs = (r) => ({
  theme: r?.theme === 'dark' ? 'dark' : 'light',
  contrast: r?.contrast === 'high' ? 'high' : 'default',
  sound: r?.sound === 'off' ? 'off' : 'on',
});

export function getDisplayPrefs() {
  try {
    const raw = localStorage?.getItem(DISPLAY_PREFS_STORAGE_KEY);
    if (raw) return { ...(_memoryDisplayPrefs = _normalizePrefs(JSON.parse(raw))) };
  } catch {}
  return { ...(_memoryDisplayPrefs || DEFAULT_DISPLAY_PREFS) };
}

export function applyDisplayPrefs(prefs) {
  const n = (_memoryDisplayPrefs = _normalizePrefs(prefs));
  const root = typeof document < 'u' && document.documentElement;
  if (root) {
    root.setAttribute?.('data-theme', n.theme);
    root.setAttribute?.('data-contrast', n.contrast);
    root.classList?.[n.theme === 'dark' ? 'add' : 'remove']('dark');
    let meta = document.querySelector?.('meta[name="theme-color"]');
    if (!meta && document.head && document.createElement) {
      meta = $el('meta');
      meta.setAttribute('name', 'theme-color');
      document.head.appendChild(meta);
    }
    meta?.setAttribute?.('content', n.theme === 'dark' ? '#0f172a' : '#f8fafc');
  }
  return n;
}

let _sfxS;
export function playSfx(cue) {
  if (getDisplayPrefs().sound === 'off') return;
  if (typeof window < 'u' && window.FootySfx?.play) return cue && window.FootySfx.play(cue);
  if (typeof document > 'u') return;
  if (!_sfxS) {
    _sfxS = $el('script');
    const [base, q] = (runtimeState.entryScriptUrl || '/games/').split('#')[0].split('?');
    _sfxS.src = `${base.replace(/[^/]+$/, '')}footy-sfx.min.js${q ? `?${q}` : ''}`;
    _sfxS.onerror = () => (_sfxS = 0);
    document.head?.appendChild?.(_sfxS);
  }
  if (cue) _sfxS.addEventListener?.('load', () => playSfx(cue), { once: true });
}

export function setDisplayPrefs(partial) {
  const next = (_memoryDisplayPrefs = _normalizePrefs({ ...getDisplayPrefs(), ...partial }));
  try {
    localStorage?.setItem(DISPLAY_PREFS_STORAGE_KEY, JSON.stringify(next));
  } catch {}
  applyDisplayPrefs(next);
  [
    ['dark-theme', next.theme === 'dark'],
    ['high-contrast', next.contrast === 'high'],
    ['sound-effects', next.sound !== 'off'],
  ].forEach(([k, v]) => $id(`fa-toggle-${k}`)?.setAttribute?.('aria-checked', `${v}`));
  try {
    const type = 'footy:display-prefs-changed';
    const detail = { ...next };
    window?.dispatchEvent?.(
      typeof CustomEvent === 'function' ? new CustomEvent(type, { detail }) : { type, detail }
    );
  } catch {}
  return next;
}

export const isPendingLeagueLoad = (gameId) => {
  if (typeof window > 'u') return false;
  const lm = window.FootyLeagueMode;
  if (lm?.active) return false;
  const { search: s, pathname: p } = window.location || {};
  return !!(lm?.parseLeagueParams
    ? lm.parseLeagueParams(s, p, gameId)
    : window.FootyUI?.hasPendingLeagueParam?.(s, p, gameId));
};

export const isLeagueLoadInFlight = (gameId) =>
  typeof window < 'u' &&
  (window.FootyLeagueMode ? !!window.FootyLeagueMode.pendingLoad : isPendingLeagueLoad(gameId));

export function remapEmojiGrid(gridStr) {
  if (!gridStr) return '';
  const p = getDisplayPrefs();
  let out = `${gridStr}`;
  if (p.contrast === 'high') out = out.replace(/🟩/g, '🟧').replace(/🟨/g, '🟦');
  return p.theme === 'light' ? out.replace(/⬛/g, '⬜') : out;
}

export function buildEmojiGrid(score, maxScore, won, isPartial = false) {
  let out = '';
  for (let i = 0; i < maxScore; i++)
    out += (i && i % 5 === 0 ? '\n' : '') + (i < score ? '🟩' : isPartial ? '🟨' : '⬛');
  return remapEmojiGrid(out);
}

export function getDisplayMode() {
  try {
    if (
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
      window.navigator?.standalone === true ||
      document.referrer?.includes?.('android-app://')
    )
      return 'standalone';
  } catch {}
  return 'browser';
}

export {
  ensurePwaPromptBuffer,
  initPwaBoot,
  consumeBufferedInstallPrompt,
} from './pwa-prompt-buffer.js';
