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

export const ICON_CLOSE = 'M18 6 6 18M6 6l12 12';
export const ICON_COOKIE =
  'M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5M9 9h0m7 6h0m-4-3h0m-3 4h0';
export const ICON_EMOJI_EVENTS =
  'M6 4H3v4a3 3 0 0 0 3 3m12-7h3v4a3 3 0 0 1-3 3M6 3h12v6a6 6 0 0 1-12 0zm6 12v6m-4 0h8';
export const ICON_RATE_REVIEW = 'M3 4h18v13H7l-4 4zm5 6h8m-8 3h5';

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

export function mountHeaderOverflowMenu() {
  if (typeof document === 'undefined' || $id('fa-header-more-btn')) return;
  const header = document.querySelector?.('header.fa-game-header');
  const controls = header?.querySelector?.('.fa-game-header-controls');
  if (!header || !controls || typeof document.createElement !== 'function') return;

  const isEs = isSpanishLocale();
  const moreLabel = isEs ? 'Más opciones' : 'More options';
  const btn = createHeaderIconBtn(
    'fa-header-more-btn',
    'fa-header-more-btn',
    moreLabel,
    moreLabel,
    'M5 12h.01M12 12h.01M19 12h.01',
    () => {}
  );
  btn.setAttribute('aria-haspopup', 'menu');
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('aria-controls', 'fa-header-overflow-menu');

  const menu = $el('div');
  menu.id = 'fa-header-overflow-menu';
  menu.className = 'fa-header-overflow-menu hidden';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', moreLabel);

  let isOpen = false;
  const close = (restoreFocus) => {
    if (!isOpen) return;
    isOpen = false;
    menu.classList.add('hidden');
    btn.setAttribute('aria-expanded', 'false');
    if (restoreFocus) btn.focus?.();
  };

  const addAction = (label, srcEl) => {
    if (!srcEl) return;
    const item = $el('button');
    item.type = 'button';
    item.className = 'fa-overflow-item';
    item.setAttribute('role', 'menuitem');
    const iconSvg = srcEl.querySelector?.('svg');
    item.innerHTML = `${iconSvg ? iconSvg.outerHTML : ''}<span>${label}</span>`;
    item.addEventListener('click', () => {
      close(false);
      srcEl.click?.();
    });
    menu.appendChild(item);
  };

  const populate = () => {
    menu.innerHTML = '';
    addAction(_tKey('stats_title', isEs ? 'Estadísticas' : 'Statistics'), $id('stats-btn'));
    addAction(_tKey('settings_title', isEs ? 'Ajustes' : 'Settings'), $id('fa-settings-btn'));
    addAction(
      _tKey('oc_title', isEs ? 'Reto Abierto' : 'Open Challenge'),
      $id('fa-open-challenge-btn')
    );
    addAction(
      isEs ? 'Reportar problema' : 'Report Issue',
      header.querySelector?.('.fa-header-report-btn')
    );
    const switcher = $id('lang-switcher');
    const langLinks = switcher?.querySelectorAll ? Array.from(switcher.querySelectorAll('a')) : [];
    if (langLinks.length) {
      const div = $el('div');
      div.className = 'fa-overflow-divider';
      div.setAttribute('role', 'separator');
      menu.appendChild(div);
      for (const a of langLinks) {
        const link = $el('a');
        link.className = 'fa-overflow-item';
        link.setAttribute('role', 'menuitem');
        link.setAttribute('href', a.getAttribute?.('href') || '#');
        const targetLang =
          a.getAttribute?.('lang') || (a.textContent?.trim() === 'ES' ? 'es' : 'en');
        link.textContent = targetLang === 'es' ? 'Español (ES)' : 'English (EN)';
        link.addEventListener('click', (e) => {
          close(false);
          if (typeof window !== 'undefined' && window.FootyI18n?.setLang) {
            window.FootyI18n.setLang(targetLang);
          }
          if (a.getAttribute?.('data-target-lang')) {
            e.preventDefault();
            a.click?.();
          }
        });
        menu.appendChild(link);
      }
    }
  };

  const open = () => {
    populate();
    isOpen = true;
    menu.classList.remove('hidden');
    btn.setAttribute('aria-expanded', 'true');
    menu.querySelector?.('[role="menuitem"]')?.focus?.();
  };

  btn.addEventListener('click', (e) => {
    e?.stopPropagation?.();
    if (isOpen) close(true);
    else open();
  });

  menu.addEventListener('keydown', (e) => {
    const items = Array.from(menu.querySelectorAll?.('[role="menuitem"]') || []);
    const idx = items.indexOf(document.activeElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'ArrowDown' && items.length) {
      e.preventDefault();
      items[(idx + 1 + items.length) % items.length]?.focus?.();
    } else if (e.key === 'ArrowUp' && items.length) {
      e.preventDefault();
      items[(idx - 1 + items.length) % items.length]?.focus?.();
    } else if (e.key === 'Home' && items.length) {
      e.preventDefault();
      items[0]?.focus?.();
    } else if (e.key === 'End' && items.length) {
      e.preventDefault();
      items[items.length - 1]?.focus?.();
    }
  });

  document.addEventListener?.('click', (e) => {
    if (!isOpen) return;
    const t = e?.target;
    if (t !== btn && !btn.contains?.(t) && !menu.contains?.(t)) close(false);
  });

  controls.appendChild(btn);
  controls.appendChild(menu);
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
    const entryUrl = runtimeState.entryScriptUrl || '/games/';
    const [withoutHash] = entryUrl.split('#');
    const qIdx = withoutHash.indexOf('?');
    const basePath = (qIdx === -1 ? withoutHash : withoutHash.slice(0, qIdx)).replace(/[^/]+$/, '');
    const query = qIdx !== -1 && qIdx < withoutHash.length - 1 ? withoutHash.slice(qIdx) : '';
    _sfxS.src = `${basePath}footy-sfx.min.js${query}`;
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
