/*
 * Generated from src/footy-ui/js/ via `npm run build:runtime` — edit modular sources, not this file.
 */
(function () {
  'use strict';

  // ── Module: src/footy-ui/js/state.js ──
  // Shared mutable runtime state across FootyUI modules

  const runtimeState = {
    lastEndGameOpts: null,
    activeLivesController: null,
    hasTrackedPageView: false,
    hasTrackedGameStart: false,
    hasRestoredCompletedPuzzle: false,
    activeChallenge: null,
    activeOpenChallenge: null,
    pendingRematchParent: null,
    challengeInitPromise: null,
    refreshModalChallengeCards: null,
    entryScriptUrl: '',
    delegatedTriggers: false,
    hasPendingVarLoss: false,
    forceGameEndBeacon: false,
    gameEndTrackedCount: 0,
  };

  let bootBitVal = null;
  let bootBitPath = '';
  const _bp = (p) => p ?? (typeof window < 'u' && window.location?.pathname) ?? '';

  function setBootIsBackInTime(val, path) {
    const ok = typeof val === 'boolean';
    bootBitPath = ok ? _bp(path) : '';
    return (bootBitVal = ok ? val : null);
  }

  const getBootBit = (path) =>
    bootBitVal !== null && bootBitPath === _bp(path) ? bootBitVal : null;

  // ── VAR System State (shared between core wrong-guess badges & lazy VAR modal) ──
  const varState = {
    checkedPlayers: new Set(),
    tokens: 1, // Player starts with 1 token!
    successfulUses: 0, // Number of successful appeals
    maxSuccess: 3, // Hard cap: max 3 successful reviews per game
  };

  const activeWrongGuessesInstances = new Set();

  function buildVarCheckKey(input) {
    if (!input) return '';
    if (typeof input === 'string') return normalizeStr(input);
    const pid = `${input.player_id ?? ''}`.trim();
    const base =
      pid && pid !== '0' ? `id:${pid}` : normalizeStr(input.guess ?? input.guessName ?? '');
    const step = parseInt(input.step_number, 10);
    return base ? (step > 0 ? `${base}|step:${step}` : base) : '';
  }

  function canAppealGuessWithVar(input) {
    const checkKey = buildVarCheckKey(input);
    return (
      !!checkKey &&
      varState.tokens > 0 &&
      varState.successfulUses < varState.maxSuccess &&
      !varState.checkedPlayers.has(checkKey)
    );
  }

  function resetVarState(s) {
    varState.checkedPlayers.clear();
    for (const p of s?.checkedPlayers || []) varState.checkedPlayers.add(p);
    const f = (v, d) => (typeof v === 'number' ? v : d);
    varState.tokens = f(s?.tokens, 1);
    varState.successfulUses = f(s?.successfulUses, 0);
    varState.maxSuccess = f(s?.maxSuccess, 3);
    activeWrongGuessesInstances.forEach((i) => i?.refreshVarButtons?.());
    return varState;
  }

  // ── Module: src/footy-ui/js/core.js ──
  // Core DOM helpers, configuration, i18n lookup, and shared formatting utilities

  const $id = (s) => document.getElementById(s);
  const $el = (t) => document.createElement(t);

  const _once = (fn) => {
    let p;
    return () =>
      (p ??= fn().catch((err) => {
        p = null;
        throw err;
      }));
  };

  function bootLazyModules(tasks, target = typeof window < 'u' ? window : null) {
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
  const FEEDBACK_WEBHOOK_URL =
    'https://script.google.com/macros/s/AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA/exec';

  // ── Canonical Domain & Route Enforcement ─────────────────
  function enforceCanonicalDomain() {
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
    return !!dest;
  }

  const _LRE = /^\/([a-z]{2})(?=\/|$)/i;
  const _nl = (v) => (typeof v === 'string' ? v.trim().toLowerCase().slice(0, 2) : '');
  const _i18n = () => (typeof FootyI18n < 'u' ? FootyI18n : null);
  const _LOCALE_META = {
    en: { prefix: '', intlLocale: 'en-US' },
    es: { prefix: '/es', intlLocale: 'es-ES' },
    pt: { prefix: '/pt', intlLocale: 'pt-BR' },
  };

  const getLocaleDir = (l) => _i18n()?.getLocaleMeta?.(getLocale(l))?.dir || 'ltr';

  const getSupportedLocales = () => {
    const s = _i18n()?.SUPPORTED_LOCALES;
    return Array.isArray(s) ? s : Object.keys(_LOCALE_META);
  };

  const isSupportedLocale = (l) =>
    typeof l === 'string' &&
    /^[a-z]{2}(?:-[a-z0-9]{2,4})?$/i.test(l.trim()) &&
    getSupportedLocales().includes(_nl(l));

  const normalizeLocale = (l) => {
    const i = _i18n();
    if (i?.normalizeLocale && l != null && l !== '') return i.normalizeLocale(l);
    const c = _nl(l);
    return isSupportedLocale(c) ? c : 'en';
  };

  const _readLang = (s) => s.getItem('playmaker_lang') || s.getItem('footy_lang');

  const getLocale = (l) => {
    if (l != null && l !== '') return normalizeLocale(l);
    const g = _nl(_i18n()?.getLang?.());
    let p =
      (g !== 'en' && isSupportedLocale(g) && g) ||
      (typeof window < 'u' && _nl(window.location?.pathname?.match(_LRE)?.[1])) ||
      (typeof document < 'u' && _nl(document.documentElement?.lang)) ||
      g;
    if (!isSupportedLocale(p)) {
      try {
        p = _nl(_readLang(localStorage));
      } catch {}
    }
    return isSupportedLocale(p) ? p : 'en';
  };

  const detectPreferredLocale = (
    nav = typeof navigator < 'u' && navigator,
    activeLocale,
    st = typeof localStorage < 'u' && localStorage
  ) => {
    try {
      if (!st?.getItem || _readLang(st) || st.getItem('playmaker_locale_prompt_dismissed'))
        return null;
    } catch {
      return null;
    }
    if (getLocale(activeLocale) !== 'en') return null;
    for (const t of nav?.languages?.length ? nav.languages : [nav?.language]) {
      const c = _nl(t);
      if (isSupportedLocale(c)) return c === 'en' ? null : c;
    }
    return null;
  };

  const resolveActiveLocale = getLocale;

  const getLocaleMeta = (l) => {
    const code = getLocale(l);
    return _i18n()?.getLocaleMeta?.(code) || _LOCALE_META[code] || _LOCALE_META.en;
  };

  const getLocalePrefix = (l) => getLocaleMeta(l).prefix;
  const pickLocale = (map, l) =>
    map && typeof map === 'object' ? (map[getLocale(l)] ?? map.en ?? '') : '';
  const stripLocalePrefix = (p) => (p ? `${p}`.replace(_LRE, '') || '/' : '');
  const isSpanishLocale = () => _i18n()?.isSpanish?.() ?? getLocale() === 'es';

  function escapeStatsHtml(str) {
    return `${str ?? ''}`.replace(
      /[&<>"]/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]
    );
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
    const i = _i18n();
    if (i?.tr) return i.tr(key, fallback, vars, lang);
    const val = i?.t && (lang ? i.t(key, vars || {}, lang) : i.t(key, vars || fallback));
    return val && val !== key ? val : fallback;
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
    '#0284c7': '#38bdf8',
    '#ff6699': '#ff94b8',
    '#f97316': '#fb923c',
    '#c084fc': '#d8b4fe',
    '#fb7185': '#fda4af',
  };

  function initAccentColor(hex) {
    const resolved = DARK_ACCESSIBLE_ACCENT_HEX[`${hex || ''}`.trim().toLowerCase()] || hex;
    const rgb = [1, 3, 5].map((i) => parseInt(resolved.slice(i, i + 2), 16)).join(',');
    const st = document.documentElement.style;
    st.setProperty('--fa-accent-rgb', rgb);
    st.setProperty('--fa-accent-glow', `rgba(${rgb},0.25)`);
  }

  // ────────────────────────────────────────────────────────
  // 9. Utility helpers
  // ────────────────────────────────────────────────────────
  function todayStr() {
    return new Date().toISOString().slice(0, 10);
  }

  function formatSolveTime(sec) {
    const s = Math.round(+sec);
    return s > 0 && Number.isFinite(s) ? `${(s / 60) | 0}:${`${s % 60}`.padStart(2, '0')}` : '';
  }

  /**
   * Returns true when the user prefers reduced motion (WCAG 2.2 SCR40).
   */
  const prefersReducedMotion = () =>
    !!(typeof window < 'u' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

  /**
   * Scrolls an element into view respecting prefers-reduced-motion.
   */

  function scrollToElement(el, opts) {
    el?.scrollIntoView?.({
      ...opts,
      behavior: prefersReducedMotion() ? 'auto' : opts?.behavior || 'smooth',
    });
  }

  const ICON_CLOSE = 'M18 6 6 18M6 6l12 12';
  const ICON_EMOJI_EVENTS =
    'M6 4H3v4a3 3 0 0 0 3 3m12-7h3v4a3 3 0 0 1-3 3M6 3h12v6a6 6 0 0 1-12 0zm6 12v6m-4 0h8';
  const ICON_RATE_REVIEW = 'M3 4h18v13H7l-4 4zm5 6h8m-8 3h5';

  function faIconSvg(d, size = 18, className = '', style = '', sw = 2) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${className ? ` class="${className}"` : ''}${style ? ` style="${style}"` : ''} aria-hidden="true" focusable="false"><path d="${d}"/></svg>`;
  }

  function createHeaderIconBtn(id, cls, ariaLabel, title, iconPath, onClick) {
    const btn = Object.assign($el('button'), {
      id,
      type: 'button',
      className: `${cls} text-on-surface-variant hover:text-accent transition-colors p-1.5 rounded-lg hover:bg-white/5 cursor-pointer`,
      title,
      innerHTML: faIconSvg(iconPath, 20),
    });
    btn.setAttribute('aria-label', ariaLabel);
    btn.addEventListener('click', () => onClick(btn));
    return btn;
  }

  function insertHeaderBtn(btn, anchors, header) {
    for (const [id, after] of [...anchors, ['lang-switcher', 1], ['nav-back-lobby', 0]]) {
      const anchor = $id(id);
      if (anchor?.parentNode) {
        anchor.parentNode.insertBefore(btn, after ? anchor.nextSibling || null : anchor);
        return;
      }
    }
    const h = header || document.querySelector?.('header');
    (h?.querySelector?.(':scope > div:last-child, :scope > nav:last-child') || h)?.appendChild?.(
      btn
    );
  }

  function mountStatsTrigger(gameId, onOpenStats) {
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
      htpBtn?.parentNode?.insertBefore(statsBtn, htpBtn);
      return;
    }

    insertHeaderBtn(statsBtn, [['fa-settings-btn', 0]]);
  }

  function mountSettingsTrigger(onOpenSettings) {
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
      ],
      header
    );
  }

  function mountFeedbackTrigger() {
    if (typeof document > 'u' || $id('fa-feedback-btn') || $id('fa-feedback-modal')) return;
    const trigger = Object.assign($el('button'), {
      type: 'button',
      className: 'fa-feedback-trigger',
      id: 'fa-feedback-btn',
      innerHTML: `${faIconSvg(ICON_RATE_REVIEW, 18, 'shrink-0')}<span>${_tKey('feedback', 'Feedback')}</span>`,
    });
    const dock = Object.assign($el('div'), { className: 'fa-feedback-dock' });
    dock.appendChild(trigger);
    (
      document.querySelector?.('footer') ||
      document.querySelector?.('main') ||
      document.body
    )?.appendChild?.(dock);
  }

  // ── Synchronous Boot Primitives (Display Prefs, League Guard, Emoji Grid) ──
  const DISPLAY_PREFS_STORAGE_KEY = 'footy_v2_display_prefs';
  let _memoryDisplayPrefs = null;

  const _normalizePrefs = (r) => ({
    theme: r?.theme === 'dark' ? 'dark' : 'light',
    contrast: r?.contrast === 'high' ? 'high' : 'default',
    sound: r?.sound === 'off' ? 'off' : 'on',
  });

  function getDisplayPrefs() {
    try {
      if (localStorage?.getItem) {
        const raw = localStorage.getItem(DISPLAY_PREFS_STORAGE_KEY);
        _memoryDisplayPrefs = _normalizePrefs(raw && JSON.parse(raw));
      }
    } catch {}
    return { ...(_memoryDisplayPrefs || _normalizePrefs()) };
  }

  function applyDisplayPrefs(prefs, notify) {
    const n = (_memoryDisplayPrefs = _normalizePrefs(prefs)),
      isDark = n.theme === 'dark';
    if (typeof document < 'u') {
      const root = document.documentElement;
      if (root) {
        root.setAttribute?.('data-theme', n.theme);
        root.setAttribute?.('data-contrast', n.contrast);
        root.classList?.[isDark ? 'add' : 'remove']('dark');
        let meta = document.querySelector?.('meta[name="theme-color"]');
        if (!meta && document.head && document.createElement) {
          (meta = $el('meta')).name = 'theme-color';
          document.head.appendChild(meta);
        }
        meta?.setAttribute?.('content', n.theme === 'dark' ? '#0f172a' : '#f8fafc');
      }
      [
        ['dark-theme', isDark],
        ['high-contrast', n.contrast === 'high'],
        ['sound-effects', n.sound !== 'off'],
      ].forEach(([k, v]) => $id(`fa-toggle-${k}`)?.setAttribute?.('aria-checked', `${v}`));
    }
    if (notify) {
      try {
        const type = 'footy:display-prefs-changed',
          detail = { ...n };
        window?.dispatchEvent?.(
          typeof CustomEvent < 'u' ? new CustomEvent(type, { detail }) : { type, detail }
        );
      } catch {}
    }
    return n;
  }

  function setDisplayPrefs(partial) {
    const next = _normalizePrefs({ ...getDisplayPrefs(), ...partial });
    try {
      localStorage?.setItem(DISPLAY_PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {}
    return applyDisplayPrefs(next, 1);
  }

  const isPendingLeagueLoad = (gameId) => {
    if (typeof window > 'u') return false;
    const lm = window.FootyLeagueMode;
    if (lm?.active) return false;
    const { search: s, pathname: p } = window.location || {};
    return !!(lm?.parseLeagueParams
      ? lm.parseLeagueParams(s, p, gameId)
      : window.FootyUI?.hasPendingLeagueParam?.(s, p, gameId));
  };

  const isLeagueLoadInFlight = (gameId) =>
    typeof window < 'u' &&
    (window.FootyLeagueMode ? !!window.FootyLeagueMode.pendingLoad : isPendingLeagueLoad(gameId));

  function remapEmojiGrid(gridStr) {
    if (!gridStr) return '';
    const p = getDisplayPrefs();
    let out = `${gridStr}`;
    if (p.contrast === 'high') out = out.replace(/🟩/g, '🟧').replace(/🟨/g, '🟦');
    return p.theme === 'light' ? out.replace(/⬛/g, '⬜') : out;
  }

  function getDisplayMode() {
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

  // ── Module: src/footy-ui/js/shell-i18n.js ──
  const _i18nSrc = (kind) => {
    const m = runtimeState.entryScriptUrl?.match(/^(.*\/)footy-(?:shell|ui)\b[^?]*(\?[^#]*)?/);
    const ex = (
      document?.querySelector?.('script[src*="i18n-shell."]') ||
      document?.querySelector?.('script[src*="footy-i18n."]')
    )?.getAttribute?.('src');
    return ex
      ? ex.replace(/i18n(?:-shell)?\./, `i18n-${kind}.`)
      : `${m?.[1] || '/games/'}footy-i18n-${kind}.${resolveActiveLocale()}.min.js${m?.[2] || ''}`;
  };

  const _loadI18n = (kind, check) =>
    new Promise((res, rej) => {
      const d = document;
      const g = globalThis;
      if (!d?.head || !g.HTMLScriptElement) return rej();
      const s = d.createElement('script');
      let done;
      const end = (ok) => {
        if (done) return;
        done = 1;
        clearTimeout(t);
        s.remove?.();
        (ok === 1 && (!check || check()) ? res : rej)();
      };
      const t = setTimeout(end, 3e3);
      s.src = _i18nSrc(kind);
      s.async = 1;
      s.onload = () => end(1);
      s.onerror = end;
      d.head.appendChild(s);
    });

  const _loadShell = _once(() => _loadI18n('shell', () => window?.FootyI18n));
  const _loadModals = _once(() => _loadI18n('modals'));

  function needsModalI18n() {
    if (typeof window === 'undefined' || !window.FootyI18n?.TRANSLATIONS) return false;
    const dict = window.FootyI18n.TRANSLATIONS[resolveActiveLocale()];
    return Boolean(
      dict &&
      (!dict.feedback_submit_btn ||
        !dict.m_eb ||
        !dict.var_official_review ||
        !dict.shortcuts_title)
    );
  }

  async function ensureShellI18n() {
    const noop = () => {};
    const g = globalThis;
    if (!window?.FootyI18n) await _loadShell().catch(noop);
    const i = window?.FootyI18n;
    const dict = i?.TRANSLATIONS?.[resolveActiveLocale()];
    if (
      i &&
      (!dict?.feedback_submit_btn ||
        !dict?.m_eb ||
        !dict?.var_official_review ||
        !dict?.shortcuts_title) &&
      (g.navigator?.onLine !== false || (await g.caches?.match?.(_i18nSrc('modals')).catch(noop)))
    ) {
      await _loadModals().catch(noop);
    }
  }

  // ── Module: src/footy-ui/js/gas-client.js ──
  // Shared lazy-loaded Google Apps Script JSON client with bounded timeouts,
  // structured error classification, jittered retries, and override cache pruning.

  const DEFAULT_GAS_TIMEOUT_MS = 12000;
  const DEFAULT_GAS_MAX_RETRIES = 2;
  const DEFAULT_GAS_BASE_DELAY_MS = 250;
  const OVERRIDE_CACHE_TTL_MS = 9e5;
  const OVERRIDE_CACHE_MAX_KEYS = 20;

  function defaultSleep(ms) {
    return new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  }

  function isRetryableHttpStatus(status) {
    return status === 429 || (status >= 500 && status <= 599);
  }

  function isRetryablePayload(data) {
    return Boolean(
      data && typeof data === 'object' && (data.code === 'lock_timeout' || data.retryable === true)
    );
  }

  function computeBackoffDelayMs(attempt, baseDelayMs, randomFn) {
    const exp = baseDelayMs * Math.pow(2, attempt);
    const jitter = Math.floor(randomFn() * Math.max(1, Math.floor(exp * 0.5)));
    return exp + jitter;
  }

  /**
   * Fetches JSON from a Google Apps Script endpoint with:
   * - Bounded AbortController timeout covering both headers and body reads
   * - Consistent classification: timeout, http_error, invalid_payload, network_error, fetch_unavailable
   * - Bounded exponential backoff + jitter retries on lock_timeout, retryable: true, HTTP 429, or 5xx
   * - Never retries unknown network drops or timeouts on non-idempotent POSTs
   */
  async function fetchGasJson(url, opts = {}) {
    const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) {
      return {
        ok: false,
        status: 0,
        code: 'fetch_unavailable',
        retryable: false,
        message: 'Fetch unavailable',
        attempts: 0,
      };
    }

    const method = String(opts.method || 'GET').toUpperCase();
    const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DEFAULT_GAS_TIMEOUT_MS;
    const maxRetries =
      Number.isInteger(opts.maxRetries) && opts.maxRetries >= 0
        ? opts.maxRetries
        : DEFAULT_GAS_MAX_RETRIES;
    const baseDelayMs =
      Number(opts.baseDelayMs) >= 0 ? Number(opts.baseDelayMs) : DEFAULT_GAS_BASE_DELAY_MS;
    const sleepFn = typeof opts.sleepFn === 'function' ? opts.sleepFn : defaultSleep;
    const randomFn = typeof opts.randomFn === 'function' ? opts.randomFn : Math.random;

    const baseInit = { method };
    if (opts.headers) {
      baseInit.headers = opts.headers;
    } else if (method === 'POST' && opts.body !== undefined) {
      baseInit.headers = { 'Content-Type': 'text/plain;charset=utf-8' };
    }
    if (opts.body !== undefined) {
      baseInit.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
    }
    if (opts.cache !== undefined) {
      baseInit.cache = opts.cache;
    }

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      let timedOut = false;
      let started = false;
      let rejectTimeout = null;
      const timeoutPromise = new Promise((_, reject) => {
        rejectTimeout = reject;
      });
      timeoutPromise.catch(() => {});

      const timerId = setTimeout(() => {
        if (!started) return;
        timedOut = true;
        try {
          controller?.abort();
        } catch (_) {}
        const abortErr = new Error('Request timed out');
        abortErr.name = 'AbortError';
        rejectTimeout(abortErr);
      }, timeoutMs);
      started = true;

      let result;
      let shouldRetry = false;
      try {
        const fetchInit = controller ? { ...baseInit, signal: controller.signal } : { ...baseInit };
        const res = await Promise.race([fetchFn(url, fetchInit), timeoutPromise]);
        const hasHttpError =
          !res ||
          res.ok === false ||
          (typeof res.status === 'number' && (res.status < 200 || res.status >= 300));
        if (hasHttpError) {
          const httpStatus = Number(res?.status) || 0;
          const retryable = isRetryableHttpStatus(httpStatus);
          let errData;
          if (httpStatus === 429 && res) {
            try {
              let parsedErr;
              if (typeof res.text === 'function') {
                const rawErrText = await Promise.race([res.text(), timeoutPromise]);
                parsedErr = JSON.parse(rawErrText);
              } else if (typeof res.json === 'function') {
                parsedErr = await Promise.race([res.json(), timeoutPromise]);
              }
              if (parsedErr && typeof parsedErr === 'object') {
                errData = parsedErr;
              }
            } catch (bodyErr) {
              if (timedOut || bodyErr?.name === 'AbortError') {
                throw bodyErr;
              }
            }
          }
          result = {
            ok: false,
            status: httpStatus,
            code: 'http_error',
            retryable,
            message: `HTTP ${httpStatus}`,
            ...(errData ? { data: errData } : {}),
            attempts: attempt + 1,
          };
          shouldRetry = retryable;
        } else {
          let parsed;
          let rawText;
          let parseFailed = false;
          if (typeof res.text === 'function') {
            rawText = await Promise.race([res.text(), timeoutPromise]);
            try {
              parsed = JSON.parse(rawText);
            } catch (_) {
              parseFailed = true;
            }
          } else if (typeof res.json === 'function') {
            try {
              parsed = await Promise.race([res.json(), timeoutPromise]);
            } catch (bodyErr) {
              if (timedOut || bodyErr?.name === 'AbortError') {
                throw bodyErr;
              }
              parseFailed = true;
            }
          } else {
            parseFailed = true;
          }

          if (parseFailed || !parsed || typeof parsed !== 'object') {
            result = {
              ok: false,
              status: Number(res.status) || 200,
              code: 'invalid_payload',
              retryable: false,
              message: 'Invalid response',
              ...(rawText !== undefined ? { rawText } : {}),
              attempts: attempt + 1,
            };
          } else {
            const retryable = isRetryablePayload(parsed);
            result = {
              ok: true,
              status: Number(res.status) || 200,
              data: parsed,
              ...(parsed.code ? { code: parsed.code } : {}),
              retryable,
              attempts: attempt + 1,
            };
            shouldRetry = retryable;
          }
        }
      } catch (err) {
        const isTimeout = timedOut || err?.name === 'AbortError';
        result = {
          ok: false,
          status: 0,
          code: isTimeout ? 'timeout' : 'network_error',
          retryable: false,
          message: isTimeout ? 'Request timed out' : err?.message || 'Network error',
          attempts: attempt + 1,
        };
      } finally {
        if (timerId !== null) clearTimeout(timerId);
      }

      if (shouldRetry && attempt < maxRetries) {
        await sleepFn(computeBackoffDelayMs(attempt, baseDelayMs, randomFn));
        continue;
      }
      return result;
    }
  }

  function listStorageKeys(ls) {
    const keys = [];
    if (!ls) return keys;
    if (typeof ls.length === 'number' && typeof ls.key === 'function') {
      for (let i = 0; i < ls.length; i++) {
        const k = ls.key(i);
        if (typeof k === 'string') keys.push(k);
      }
      return keys;
    }
    return Object.keys(ls);
  }

  /**
   * Prunes expired fa_overrides_* / fa_overrides_time_* pairs from localStorage
   * and evicts the oldest remaining puzzle pairs so at most maxEntries remain.
   */
  function pruneOverrideCache(
    ls,
    now = Date.now(),
    maxEntries = OVERRIDE_CACHE_MAX_KEYS,
    ttlMs = OVERRIDE_CACHE_TTL_MS
  ) {
    try {
      const keys = listStorageKeys(ls);
      const suffixes = new Set();
      for (const k of keys) {
        if (k.startsWith('fa_overrides_time_')) {
          suffixes.add(k.slice(18));
        } else if (k.startsWith('fa_overrides_')) {
          suffixes.add(k.slice(13));
        }
      }
      const valid = [];
      for (const suf of suffixes) {
        const ck = `fa_overrides_${suf}`;
        const tk = `fa_overrides_time_${suf}`;
        const ts = +ls.getItem(tk) || 0;
        if (ts <= 0 || now - ts >= ttlMs) {
          ls.removeItem(ck);
          ls.removeItem(tk);
        } else {
          valid.push({ suf, ts });
        }
      }
      if (valid.length > maxEntries) {
        valid.sort((a, b) => a.ts - b.ts);
        const excess = valid.length - maxEntries;
        for (let i = 0; i < excess; i++) {
          ls.removeItem(`fa_overrides_${valid[i].suf}`);
          ls.removeItem(`fa_overrides_time_${valid[i].suf}`);
        }
      }
    } catch (_) {}
  }

  function sanitizeOverrideText(value, maxLen = 300) {
    const str = String(value ?? '')
      .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
      .replace(/<[^>]*>|[<>]/g, '')
      .replace(/[\r\n\t]+/g, ' ')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    return maxLen > 0 && str.length > maxLen ? str.slice(0, maxLen).trim() : str;
  }

  const toOverrideInt = (v) => parseInt(v, 10) || 0;

  function sanitizeOverrideRecord(ov) {
    if (!ov || typeof ov !== 'object') return null;
    const t = sanitizeOverrideText;
    const nonEmpty = (v) => !!(v != null && String(v).trim());
    const sanitized = {
      gameId: t(ov.gameId, 64),
      puzzleNum: toOverrideInt(ov.puzzleNum),
      puzzleId: t(nonEmpty(ov.puzzleId) ? ov.puzzleId : ov.puzzleNum, 120),
      fee_amount: Number(ov.fee_amount) || 0,
      goals: toOverrideInt(ov.goals),
      step_number: toOverrideInt(ov.step_number),
      player_id: nonEmpty(ov.player_id) ? t(ov.player_id, 64) : null,
    };
    for (const spec of 'player_name:150,stat,year:32,from_club,to_club,club,appearances:32,nationality:80,reason:400'.split(
      ','
    )) {
      const [k, len] = spec.split(':');
      sanitized[k] = t(ov[k], +len || 120);
    }
    if (ov.table_number !== undefined) {
      sanitized.table_number = toOverrideInt(ov.table_number);
    }
    let rawTables = ov.table_numbers;
    const rt = typeof rawTables === 'string' && rawTables.trim();
    if (rt) {
      try {
        rawTables = rt[0] === '[' ? JSON.parse(rt) : rt.split(',');
      } catch (_) {
        rawTables = null;
      }
    }
    if (Array.isArray(rawTables)) {
      sanitized.table_numbers = rawTables.map(toOverrideInt).filter((n) => n > 0);
    }
    return sanitized;
  }

  function sanitizeOverrideList(list, puzzleKey) {
    if (!Array.isArray(list)) return [];
    const out = list.map(sanitizeOverrideRecord).filter(Boolean);
    return puzzleKey ? out.filter((ov) => !ov.puzzleId || ov.puzzleId === puzzleKey) : out;
  }

  async function syncPuzzleOverridesImpl(gameId, pk, onApply, webhookUrl) {
    const suf = `${gameId}_${pk}`,
      ck = `fa_overrides_${suf}`,
      tk = `fa_overrides_time_${suf}`,
      now = Date.now(),
      ls = localStorage,
      apply = (list) => list.length && onApply?.(list);
    try {
      const c = ls.getItem(ck),
        ct = +ls.getItem(tk) || 0;
      if (c && ct > 0 && now - ct < OVERRIDE_CACHE_TTL_MS) {
        const p = JSON.parse(c);
        if (Array.isArray(p)) {
          try {
            apply(sanitizeOverrideList(p, pk));
          } catch (_) {}
          return;
        }
      }
    } catch (_) {}
    try {
      const enc = encodeURIComponent,
        epk = enc(pk),
        res = await fetchGasJson(
          `${webhookUrl}?action=get_overrides&gameId=${enc(gameId)}&puzzleId=${epk}&puzzleNum=${epk}`,
          { timeoutMs: 8000 }
        ),
        data = res.ok && res.data;
      if (data?.status === 'success' && Array.isArray(data.overrides)) {
        const list = sanitizeOverrideList(data.overrides, pk);
        try {
          ls.setItem(ck, JSON.stringify(list));
          ls.setItem(tk, String(now));
          pruneOverrideCache(ls, now);
        } catch (_) {}
        apply(list);
      }
    } catch (_) {}
  }

  // ── Module: src/footy-ui/js/lazy-utils.js ──
  // Lazy-only helpers and icon paths shared by dynamically loaded game chunks
  // (kept out of core.js so footy-shell.min.js and footy-ui.min.js stay under initial-graph budgets).

  const ICON_ARROW_BACK = 'M19 12H5m7 7-7-7 7-7';
  const ICON_CLOUD_OFF =
    'M22.61 16.95A5 5 0 0 0 18 10h-1.26a8 8 0 0 0-7.05-6M5 5a8 8 0 0 0 4 15h9a5 5 0 0 0 1.7-.3M1 1l22 22';
  const ICON_DOWNLOAD = 'M4 17v3h16v-3M7 10l5 5 5-5m-5 5V3';
  const ICON_LEADERBOARD = 'M18 20V10M12 20V4M6 20v-6';
  const ICON_ROTATE_RIGHT = 'M21 12a9 9 0 1 1-3-6.7L21 8m0-5v5h-5';
  const ICON_WARNING =
    'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0M12 9v4m0 4h.01';

  const DAILY_BENCHMARK_CACHE_PREFIX = 'footy_daily_bench_v1_';
  const DAILY_BENCHMARK_CACHE_TTL_MS = 5 * 60 * 1000;
  const DAILY_BENCHMARK_TIMEOUT_MS = 4500;
  const DAILY_BENCHMARK_MIN_SAMPLE = 20;
  const DAILY_BENCHMARK_PARTICIPANT_KEY = 'fa_oc_participant_id';
  const PARTICIPANT_ID_PATTERN = /^[a-zA-Z0-9_-]{6,64}$/;
  let fallbackSessionParticipantId = '';

  function getBenchmarkParticipantId(explicitParticipantId) {
    if (typeof explicitParticipantId === 'string') {
      const trimmed = explicitParticipantId.trim();
      if (PARTICIPANT_ID_PATTERN.test(trimmed)) return trimmed;
    }
    try {
      if (typeof localStorage !== 'undefined' && localStorage?.getItem) {
        const existing = localStorage.getItem(DAILY_BENCHMARK_PARTICIPANT_KEY);
        if (existing && PARTICIPANT_ID_PATTERN.test(existing)) return existing;
      }
    } catch (_) {}
    if (fallbackSessionParticipantId) {
      return fallbackSessionParticipantId;
    }
    const generated =
      'p_' +
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
        : Math.random().toString(36).slice(2, 10) + Date.now().toString(36));
    fallbackSessionParticipantId = generated;
    try {
      if (typeof localStorage !== 'undefined' && localStorage?.setItem) {
        localStorage.setItem(DAILY_BENCHMARK_PARTICIPANT_KEY, generated);
      }
    } catch (_) {}
    return generated;
  }

  function computeScorePercentile(score, scoreHistogram, opts = {}) {
    const playerScore = Number(score);
    if (!Number.isFinite(playerScore) || !scoreHistogram || typeof scoreHistogram !== 'object') {
      return null;
    }
    const gameId = opts.gameId || '';
    const maxScore = Number(opts.maxScore) > 0 ? Number(opts.maxScore) : 5;
    const toRank = (val) => (gameId === 'club_connect' ? (val > 0 ? maxScore + 1 - val : 0) : val);
    const playerRank = toRank(Math.round(playerScore));

    let total = 0;
    let strictlyBetter = 0;
    let tied = 0;
    for (const key of Object.keys(scoreHistogram)) {
      const bucketScore = Number(key);
      const count = Number(scoreHistogram[key]);
      if (!Number.isFinite(bucketScore) || !Number.isFinite(count) || count <= 0) continue;
      const c = Math.round(count);
      total += c;
      const r = toRank(Math.round(bucketScore));
      if (r > playerRank) strictlyBetter += c;
      else if (r === playerRank) tied += c;
    }
    if (total <= 0) return null;
    const pct = Math.round(((strictlyBetter + tied * 0.5) / total) * 100);
    return Math.max(1, Math.min(99, pct));
  }

  function fetchDailyBenchmark(gameId, puzzleNum, opts = {}) {
    const gid = String(gameId || '')
      .trim()
      .toLowerCase();
    const pNum = parseInt(String(puzzleNum || ''), 10);
    if (!gid || !GAMES_REGISTRY.some((g) => g.id === gid) || !Number.isFinite(pNum) || pNum <= 0) {
      return Promise.resolve(null);
    }

    const cacheKey = `${DAILY_BENCHMARK_CACHE_PREFIX}${gid}|${pNum}`;
    const now = Date.now();
    try {
      if (typeof sessionStorage !== 'undefined' && sessionStorage?.getItem) {
        const raw = sessionStorage.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (
            parsed &&
            typeof parsed.ts === 'number' &&
            now - parsed.ts < DAILY_BENCHMARK_CACHE_TTL_MS &&
            parsed.data &&
            parsed.data.status === 'success'
          ) {
            Object.defineProperty(parsed.data, '_fromCache', {
              value: true,
              enumerable: false,
              configurable: true,
            });
            return Promise.resolve(parsed.data);
          }
        }
      }
    } catch (_) {}

    if (
      (typeof navigator !== 'undefined' && navigator.onLine === false) ||
      typeof fetch !== 'function' ||
      !FEEDBACK_WEBHOOK_URL
    ) {
      return Promise.resolve(null);
    }

    const participantId = getBenchmarkParticipantId(opts.participantId);
    const url = `${FEEDBACK_WEBHOOK_URL}?action=get_daily_benchmarks&gameId=${encodeURIComponent(gid)}&puzzleNum=${encodeURIComponent(String(pNum))}&participantId=${encodeURIComponent(participantId)}`;
    const timeoutMs =
      Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DAILY_BENCHMARK_TIMEOUT_MS;

    let errorTracked = false;
    const surface = typeof opts.surface === 'string' && opts.surface ? opts.surface : '';
    const trackBenchErr = (reason) => {
      if (errorTracked) return;
      errorTracked = true;
      try {
        trackEvent('community_benchmark_fetch_error', {
          gameId: gid,
          puzzleNum: pNum,
          reason,
          ...(surface ? { surface } : {}),
          locale: getLocale(),
        });
      } catch (_) {}
    };

    return fetchGasJson(url, { method: 'GET', timeoutMs, maxRetries: 0 }).then((res) => {
      if (!res.ok) {
        trackBenchErr(res.code || 'network_error');
        return null;
      }
      const data = res.data;
      if (!data || data.status !== 'success' || typeof data.ready !== 'boolean') {
        trackBenchErr('invalid_payload');
        return null;
      }
      try {
        if (typeof sessionStorage !== 'undefined' && sessionStorage?.setItem) {
          sessionStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data }));
        }
      } catch (_) {}
      return data;
    });
  }

  function renderCommunityBenchmarkHtml(benchmark, opts = {}) {
    if (!benchmark || typeof benchmark !== 'object') return '';
    const puzzleNum = Number(benchmark.puzzleNum) || Number(opts.puzzleNum) || 0;

    const communityTitle = uiT('b_t', "Today's Community");

    if (!benchmark.ready) {
      const minSample = Number(benchmark.minSample) || DAILY_BENCHMARK_MIN_SAMPLE;
      const shortHeader = `${communityTitle} · #${puzzleNum}`;
      const lowMsg = uiT(
        'b_ls',
        { min: minSample },
        `Community stats unlock after ${minSample} daily plays.`
      );
      return (
        `<p class="fa-community-bench-header">${escapeStatsHtml(shortHeader)}</p>` +
        `<p class="fa-community-bench-low">${escapeStatsHtml(lowMsg)}</p>`
      );
    }

    const sampleCount = Math.max(0, Math.round(Number(benchmark.sampleCount) || 0));
    const winRate = Math.max(0, Math.min(100, Math.round(Number(benchmark.winRate) || 0)));
    const maxScore = Number(benchmark.maxScore) || Number(opts.maxScore) || 0;
    const avgNum = Number(benchmark.avgScore);
    const avgFormatted = Number.isFinite(avgNum) ? avgNum.toFixed(1).replace(/\.0$/, '') : '0';
    const avgScoreText = maxScore > 0 ? `${avgFormatted}/${maxScore}` : avgFormatted;

    const hasPlayerScore = opts.score !== undefined && opts.score !== null && opts.score !== '';
    const topPct = hasPlayerScore
      ? computeScorePercentile(Number(opts.score), benchmark.scoreHistogram, {
          gameId: benchmark.gameId || opts.gameId || '',
          maxScore,
        })
      : null;

    const puzzleLabel = uiT('puzzle_pill', { num: puzzleNum }, `Puzzle #${puzzleNum}`);
    const playersLabel = uiT('b_p', { count: sampleCount }, `${sampleCount} players`);
    const headerText = `${communityTitle} · ${puzzleLabel} (${playersLabel})`;
    const winRateLabel = uiT('b_wr', 'Community Win Rate');
    const avgScoreLabel = uiT('b_as', 'Avg Score');
    const rankLabel = uiT('b_rk', 'Your Rank');
    const rankText = topPct !== null ? `Top ${topPct}%` : '';

    const cols = [
      `<div class="fa-community-bench-col"><span class="font-headline fa-community-bench-val">${winRate}%</span><span class="fa-community-bench-label">${escapeStatsHtml(winRateLabel)}</span></div>`,
      `<div class="fa-community-bench-col"><span class="font-headline fa-community-bench-val">${escapeStatsHtml(avgScoreText)}</span><span class="fa-community-bench-label">${escapeStatsHtml(avgScoreLabel)}</span></div>`,
    ];
    if (rankText) {
      cols.push(
        `<div class="fa-community-bench-col"><span class="font-headline fa-community-bench-val is-accent">${escapeStatsHtml(rankText)}</span><span class="fa-community-bench-label">${escapeStatsHtml(rankLabel)}</span></div>`
      );
    }
    const gridCls =
      cols.length === 2 ? 'fa-community-bench-grid is-two-col' : 'fa-community-bench-grid';
    return (
      `<p class="fa-community-bench-header">${escapeStatsHtml(headerText)}</p>` +
      `<div class="${gridCls}">${cols.join('')}</div>`
    );
  }

  function fetchGiphyGif(query, callback) {
    const q = String(query || '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 80);
    if (!q || !FEEDBACK_WEBHOOK_URL) return callback(null);
    fetchGasJson(`${FEEDBACK_WEBHOOK_URL}?action=giphy_search&q=${encodeURIComponent(q)}`, {
      method: 'GET',
      timeoutMs: 8000,
    }).then((res) => {
      if (!res.ok) {
        console.warn('Giphy:', res.message || res.code);
        callback(null);
        return;
      }
      const u = typeof res.data?.gifUrl === 'string' ? res.data.gifUrl.trim() : '';
      callback(/^https?:\/\//i.test(u) ? u : null);
    });
  }

  const UTC_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const parseLazyUtcMs = (dateStr) => {
    const m = typeof dateStr === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
  };
  const computeUtcDayDiff = (fromDateStr, toDateStr) => {
    const fromMs = parseLazyUtcMs(fromDateStr);
    const toMs = parseLazyUtcMs(toDateStr);
    return fromMs !== null && toMs !== null ? Math.round((toMs - fromMs) / 86400000) : null;
  };
  const shiftLazyUtcDateStr = (dateStr, deltaDays) => {
    const ms = parseLazyUtcMs(dateStr);
    return ms !== null ? new Date(ms + deltaDays * 86400000).toISOString().slice(0, 10) : null;
  };

  function collectPlayedDatesFromRecord(data, dateSet) {
    if (!data || typeof data !== 'object') return;
    if (typeof data.lastPlayedDate === 'string' && UTC_DATE_RE.test(data.lastPlayedDate)) {
      dateSet.add(data.lastPlayedDate);
    }
    if (data.history && typeof data.history === 'object') {
      for (const k of Object.keys(data.history)) {
        if (k.startsWith('bit_')) continue;
        const d = data.history[k]?.date;
        if (typeof d === 'string' && UTC_DATE_RE.test(d)) dateSet.add(d);
      }
    }
  }

  function computeArcadeStreakFromRecords(records, referenceDate, opts) {
    const dates = new Set();
    for (const data of records) collectPlayedDatesFromRecord(data, dates);
    const repaired = opts?.repairedDates;
    if (Array.isArray(repaired) || repaired instanceof Set) {
      for (const d of repaired) {
        if (typeof d === 'string' && UTC_DATE_RE.test(d)) dates.add(d);
      }
    }
    const frozen = new Set();
    const rawFrozen = opts?.frozenDates;
    if (Array.isArray(rawFrozen) || rawFrozen instanceof Set) {
      for (const d of rawFrozen) {
        if (typeof d === 'string' && UTC_DATE_RE.test(d) && !dates.has(d)) frozen.add(d);
      }
    }
    const today =
      typeof referenceDate === 'string' && UTC_DATE_RE.test(referenceDate)
        ? referenceDate
        : todayStr();
    const yesterday = shiftLazyUtcDateStr(today, -1);
    let cursor = dates.has(today)
      ? today
      : dates.has(yesterday)
        ? yesterday
        : frozen.has(yesterday)
          ? yesterday
          : null;
    let streak = 0;
    while (cursor) {
      if (dates.has(cursor)) {
        streak++;
        cursor = shiftLazyUtcDateStr(cursor, -1);
      } else if (frozen.has(cursor)) {
        cursor = shiftLazyUtcDateStr(cursor, -1);
      } else {
        break;
      }
    }
    return streak;
  }

  const DAILY_LEADERBOARD_NICKNAME_KEY = 'fa_daily_lb_nickname';
  const DAILY_LEADERBOARD_SYNC_QUEUE_KEY = 'fa_daily_lb_sync_queue_v1';
  const DAILY_LEADERBOARD_SYNC_QUEUE_TTL_DAYS = 7;
  const DAILY_LEADERBOARD_SYNC_QUEUE_TTL_MS = DAILY_LEADERBOARD_SYNC_QUEUE_TTL_DAYS * 86400000;

  function _sanitizeQueuedLeaderboardEntry(entry) {
    if (!entry || typeof entry !== 'object') return null;
    const gameId = String(entry.gameId || '')
      .trim()
      .toLowerCase();
    const score = Number(entry.score);
    if (!gameId || !Number.isFinite(score)) return null;
    const item = { gameId, score };
    const maxScore = Number(entry.maxScore);
    if (Number.isFinite(maxScore) && maxScore > 0) item.maxScore = maxScore;
    if (typeof entry.won === 'boolean') item.won = entry.won;
    return item;
  }

  function _mergeQueuedLeaderboardEntries(existing, incoming) {
    const byGame = new Map();
    const addList = (list) => {
      if (!Array.isArray(list)) return;
      for (const raw of list) {
        const clean = _sanitizeQueuedLeaderboardEntry(raw);
        if (clean) byGame.set(clean.gameId, clean);
      }
    };
    addList(existing);
    addList(incoming);
    return Array.from(byGame.values());
  }

  function _isPendingQueueRecordFresh(utcDate, record, today, nowMs) {
    if (!UTC_DATE_RE.test(utcDate) || !record || typeof record !== 'object') return false;
    const dayDiff = computeUtcDayDiff(utcDate, today);
    if (dayDiff === null || dayDiff > DAILY_LEADERBOARD_SYNC_QUEUE_TTL_DAYS || dayDiff < -1) {
      return false;
    }
    const queuedAt = Number(record.queuedAt);
    if (Number.isFinite(queuedAt) && nowMs - queuedAt > DAILY_LEADERBOARD_SYNC_QUEUE_TTL_MS) {
      return false;
    }
    return true;
  }

  function _writePendingDailyLeaderboardQueue(queue) {
    try {
      if (typeof localStorage === 'undefined') return false;
      const keys = Object.keys(queue || {});
      if (!keys.length) {
        localStorage.removeItem(DAILY_LEADERBOARD_SYNC_QUEUE_KEY);
      } else {
        localStorage.setItem(DAILY_LEADERBOARD_SYNC_QUEUE_KEY, JSON.stringify(queue));
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function getPendingDailyLeaderboardSync(utcDate) {
    let raw;
    try {
      if (typeof localStorage === 'undefined') return utcDate ? null : {};
      raw = localStorage.getItem(DAILY_LEADERBOARD_SYNC_QUEUE_KEY);
    } catch (_) {
      return utcDate ? null : {};
    }
    if (!raw) return utcDate ? null : {};
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (_) {
      _writePendingDailyLeaderboardQueue({});
      return utcDate ? null : {};
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      _writePendingDailyLeaderboardQueue({});
      return utcDate ? null : {};
    }
    const today = todayStr();
    const nowMs = Date.now();
    const fresh = {};
    let dirty = false;
    for (const [dateKey, rec] of Object.entries(parsed)) {
      if (!_isPendingQueueRecordFresh(dateKey, rec, today, nowMs)) {
        dirty = true;
        continue;
      }
      const cleanNick = sanitizeLeaderboardNickname(rec.nickname);
      const entries = _mergeQueuedLeaderboardEntries([], rec.entries);
      fresh[dateKey] = {
        utcDate: dateKey,
        nickname: cleanNick,
        entries,
        queuedAt: Number.isFinite(Number(rec.queuedAt)) ? Number(rec.queuedAt) : nowMs,
        ...(typeof rec.reason === 'string' && rec.reason ? { reason: rec.reason } : {}),
      };
    }
    if (dirty) _writePendingDailyLeaderboardQueue(fresh);
    if (typeof utcDate === 'string' && utcDate) {
      return fresh[utcDate] || null;
    }
    return fresh;
  }

  function hasPendingDailyLeaderboardSync(utcDate) {
    try {
      if (typeof utcDate === 'string' && utcDate) {
        return Boolean(getPendingDailyLeaderboardSync(utcDate));
      }
      return Object.keys(getPendingDailyLeaderboardSync()).length > 0;
    } catch (_) {
      return false;
    }
  }

  function enqueuePendingDailyLeaderboardSync(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const utcDate =
      typeof payload.utcDate === 'string' && UTC_DATE_RE.test(payload.utcDate)
        ? payload.utcDate
        : todayStr();
    const nickname = sanitizeLeaderboardNickname(
      payload.nickname !== undefined ? payload.nickname : getDailyLeaderboardNickname()
    );
    if (nickname.length < 2) return null;

    const incomingEntries = [];
    if (Array.isArray(payload.entries)) {
      incomingEntries.push(...payload.entries);
    }
    if (payload.gameId && payload.score !== undefined && payload.score !== null) {
      incomingEntries.push({
        gameId: payload.gameId,
        score: payload.score,
        maxScore: payload.maxScore,
        won: payload.won,
      });
    }

    const queue = getPendingDailyLeaderboardSync();
    const existing = queue[utcDate];
    const mergedEntries = _mergeQueuedLeaderboardEntries(existing?.entries, incomingEntries);
    const queuedAt = Number.isFinite(Number(payload.queuedAt))
      ? Number(payload.queuedAt)
      : Date.now();
    const record = {
      utcDate,
      nickname,
      entries: mergedEntries,
      queuedAt,
      ...(typeof payload.reason === 'string' && payload.reason
        ? { reason: payload.reason }
        : existing?.reason
          ? { reason: existing.reason }
          : {}),
    };
    queue[utcDate] = record;
    return _writePendingDailyLeaderboardQueue(queue) ? record : null;
  }

  function clearPendingDailyLeaderboardSync(utcDate) {
    if (typeof utcDate === 'string' && utcDate) {
      const queue = getPendingDailyLeaderboardSync();
      if (!(utcDate in queue)) return;
      delete queue[utcDate];
      _writePendingDailyLeaderboardQueue(queue);
      return;
    }
    _writePendingDailyLeaderboardQueue({});
  }

  function sanitizeLeaderboardNickname(raw) {
    if (raw === undefined || raw === null) return '';
    return (
      String(raw)
        .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
        .replace(/<[^>]*>/g, '')
        // eslint-disable-next-line no-control-regex
        .replace(/[<>"'`\u0000-\u001F\u007F]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 16)
        .trim()
    );
  }

  function getDailyLeaderboardNickname() {
    try {
      const raw = localStorage.getItem(DAILY_LEADERBOARD_NICKNAME_KEY);
      const clean = sanitizeLeaderboardNickname(raw);
      return clean.length >= 2 ? clean : '';
    } catch (_) {
      return '';
    }
  }

  function trLeaderboard(key, fallbackEn, fallbackEs, vars, lang, fallbackPt) {
    const resolvedLang = getLocale(lang);
    const fallback =
      resolvedLang === 'pt'
        ? fallbackPt || fallbackEn
        : resolvedLang === 'es'
          ? fallbackEs
          : fallbackEn;
    let text =
      typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function'
        ? FootyI18n.tr(key, fallback, vars, resolvedLang)
        : uiT(key, fallback);
    if (vars && typeof vars === 'object') {
      Object.entries(vars).forEach(([k, v]) => {
        text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
      });
    }
    return text;
  }

  function renderPostGameLeaderboardPendingView(container, savedNick, opts = {}) {
    const options = typeof opts === 'string' ? { lang: opts } : opts || {};
    const resolvedLang = getLocale(options.lang);
    const state =
      options.state === 'syncing' || options.state === 'failed' ? options.state : 'offline';
    const isSyncing = state === 'syncing';

    let titleText;
    let subText;
    if (isSyncing) {
      titleText = trLeaderboard(
        'lb_post_game_syncing',
        'Syncing to Daily Leaderboard as {name}...',
        'Sincronizando en la clasificación como {name}...',
        { name: savedNick },
        resolvedLang,
        'Sincronizando na Classificação Diária como {name}...'
      );
      subText = trLeaderboard(
        'lb_post_game_syncing_sub',
        'Updating today’s standings...',
        'Actualizando la clasificación de hoy...',
        null,
        resolvedLang,
        'Atualizando a classificação de hoje...'
      );
    } else if (state === 'failed') {
      titleText = trLeaderboard(
        'lb_post_game_sync_pending',
        'Saved locally as {name}',
        'Guardado localmente como {name}',
        { name: savedNick },
        resolvedLang,
        'Salvo localmente como {name}'
      );
      subText = trLeaderboard(
        'lb_post_game_sync_pending_sub',
        'Could not sync right now — will retry automatically.',
        'No se pudo sincronizar ahora — se reintentará automáticamente.',
        null,
        resolvedLang,
        'Não foi possível sincronizar agora — tentaremos novamente automaticamente.'
      );
    } else {
      titleText = trLeaderboard(
        'lb_post_game_saved_offline',
        'Saved offline as {name}',
        'Guardado sin conexión como {name}',
        { name: savedNick },
        resolvedLang,
        'Salvo offline como {name}'
      );
      subText = trLeaderboard(
        'lb_post_game_saved_offline_sub',
        'Will sync to Daily Leaderboard when online.',
        'Se sincronizará con la Clasificación Diaria al volver a conectarte.',
        null,
        resolvedLang,
        'Será sincronizado na Classificação Diária quando você estiver online.'
      );
    }

    const retryLabel = trLeaderboard(
      'lb_retry_btn',
      'Retry',
      'Reintentar',
      null,
      resolvedLang,
      'Tentar novamente'
    );
    const iconSvg = faIconSvg(isSyncing ? ICON_ROTATE_RIGHT : ICON_CLOUD_OFF, 20);
    const retryHtml = isSyncing
      ? ''
      : `<button type="button" class="fa-modal-lb-retry-btn">${escapeStatsHtml(retryLabel)}</button>`;

    container.className = isSyncing
      ? 'fa-modal-lb-card is-pending is-syncing'
      : 'fa-modal-lb-card is-pending';
    container.setAttribute?.('data-lb-sync-state', state);
    container.innerHTML =
      `<div class="fa-modal-lb-pending-row" role="status"${isSyncing ? ' aria-busy="true"' : ''}>` +
      `<div class="fa-modal-lb-pending-info">` +
      `<span class="fa-modal-lb-pending-icon" aria-hidden="true">${iconSvg}</span>` +
      `<div class="fa-modal-lb-pending-copy">` +
      `<p class="fa-modal-lb-pending-title">${escapeStatsHtml(titleText)}</p>` +
      `<p class="fa-modal-lb-pending-sub">${escapeStatsHtml(subText)}</p>` +
      `</div>` +
      `</div>` +
      `${retryHtml}` +
      `</div>`;

    const retryBtn = container.querySelector?.('.fa-modal-lb-retry-btn') || null;
    if (retryBtn && typeof options.onRetry === 'function') {
      retryBtn.addEventListener?.('click', () => options.onRetry());
    }
    return { retryBtn, state };
  }

  function renderPostGameLeaderboardSyncedView(container, savedNick, lang) {
    const resolvedLang = getLocale(lang);
    const homeHref = `${getLocalePrefix(resolvedLang)}/#fa-daily-leaderboard-section`;
    const syncedText = trLeaderboard(
      'lb_post_game_synced',
      'Synced to Daily Leaderboard as {name}',
      'Sincronizado en la clasificación como {name}',
      { name: savedNick },
      resolvedLang,
      'Sincronizado na Classificação Diária como {name}'
    );
    const viewLabel = trLeaderboard(
      'lb_post_game_view',
      'View Standings',
      'Ver Clasificación',
      null,
      resolvedLang,
      'Ver Classificação'
    );
    container.className = 'fa-modal-lb-card is-synced';
    container.innerHTML = `<div class="fa-modal-lb-synced-row"><span class="fa-modal-lb-synced-text">${escapeStatsHtml(syncedText)}</span><a href="${homeHref}" class="fa-modal-lb-link">${escapeStatsHtml(viewLabel)}</a></div>`;
    container.querySelector?.('.fa-modal-lb-link')?.addEventListener?.('click', () => {
      trackEvent('daily_leaderboard_cta_click', {
        entry_source: 'post_game_modal',
        surface: 'post_game_modal',
        locale: resolvedLang,
      });
    });
  }

  function runPostGameLeaderboardOptedInSync(container, savedNick, opts = {}) {
    const lang = getLocale(opts.lang);
    const today = opts.utcDate || todayStr();
    const allowOfflineFetch = Boolean(opts.allowOfflineFetch);
    const pendingPayload = {
      utcDate: today,
      nickname: savedNick,
      gameId: opts.gameId,
      score: opts.score,
      maxScore: opts.maxScore,
      won: opts.won,
    };
    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;

    const runSync = () => {
      const onlineNow = typeof navigator === 'undefined' || navigator.onLine !== false;
      const seq = (container._faLbSyncSeq = (container._faLbSyncSeq || 0) + 1);
      if (!onlineNow && !allowOfflineFetch) {
        enqueuePendingDailyLeaderboardSync({ ...pendingPayload, reason: 'offline' });
        renderPostGameLeaderboardPendingView(container, savedNick, {
          state: 'offline',
          lang,
          onRetry: runSync,
        });
        return Promise.resolve({ status: 'error', code: 'offline', retryable: true });
      }
      renderPostGameLeaderboardPendingView(container, savedNick, {
        state: 'syncing',
        lang,
      });
      const syncPayload = {
        lang,
        utcDate: today,
        gameId: opts.gameId,
        score: opts.score,
        maxScore: opts.maxScore,
        won: opts.won,
        entrySource: 'post_game_modal',
      };
      return Promise.resolve(
        typeof opts.syncScores === 'function' ? opts.syncScores(syncPayload) : undefined
      )
        .then((res) => {
          if (container._faLbSyncSeq !== seq) return res;
          if (res?.status === 'success') {
            clearPendingDailyLeaderboardSync(today);
            renderPostGameLeaderboardSyncedView(container, savedNick, lang);
          } else if (res?.status === 'skipped' && !hasPendingDailyLeaderboardSync(today)) {
            renderPostGameLeaderboardSyncedView(container, savedNick, lang);
          } else {
            const stillOffline =
              typeof navigator !== 'undefined' && navigator.onLine === false && !allowOfflineFetch;
            enqueuePendingDailyLeaderboardSync({
              ...pendingPayload,
              reason: res?.code || (stillOffline ? 'offline' : 'sync_failed'),
            });
            renderPostGameLeaderboardPendingView(container, savedNick, {
              state: stillOffline ? 'offline' : 'failed',
              lang,
              onRetry: runSync,
            });
          }
          return res;
        })
        .catch(() => {
          if (container._faLbSyncSeq !== seq) return;
          const stillOffline =
            typeof navigator !== 'undefined' && navigator.onLine === false && !allowOfflineFetch;
          enqueuePendingDailyLeaderboardSync({
            ...pendingPayload,
            reason: stillOffline ? 'offline' : 'network_error',
          });
          renderPostGameLeaderboardPendingView(container, savedNick, {
            state: stillOffline ? 'offline' : 'failed',
            lang,
            onRetry: runSync,
          });
        });
    };

    if (opts.isRestore) {
      if (hasPendingDailyLeaderboardSync(today)) {
        renderPostGameLeaderboardPendingView(container, savedNick, {
          state: isOnline ? 'failed' : 'offline',
          lang,
          onRetry: runSync,
        });
      } else {
        renderPostGameLeaderboardSyncedView(container, savedNick, lang);
      }
    } else if (!isOnline && !allowOfflineFetch) {
      enqueuePendingDailyLeaderboardSync({ ...pendingPayload, reason: 'offline' });
      renderPostGameLeaderboardPendingView(container, savedNick, {
        state: 'offline',
        lang,
        onRetry: runSync,
      });
    } else {
      return runSync();
    }
    return;
  }

  function renderPostGameLeaderboardFormView(container, lang) {
    const resolvedLang = getLocale(lang);
    const title = trLeaderboard(
      'lb_post_game_title',
      'JOIN DAILY LEADERBOARD',
      'ÚNETE A LA CLASIFICACIÓN DIARIA',
      null,
      resolvedLang,
      'ENTRE NA CLASSIFICAÇÃO DIÁRIA'
    );
    const hint = trLeaderboard(
      'lb_join_inline_hint',
      'Opt in to post today’s normalized score to the global standings.',
      'Activa tu apodo para subir tu puntuación diaria al ranking global.',
      null,
      resolvedLang,
      'Ative seu apelido para enviar sua pontuação diária ao ranking global.'
    );
    const placeholder = trLeaderboard(
      'lb_nickname_placeholder',
      'Nickname (2–16 chars)',
      'Apodo (2–16 caracteres)',
      null,
      resolvedLang,
      'Apelido (2–16 caracteres)'
    );
    const btnLabel = trLeaderboard(
      'lb_save_sync_btn',
      'Save & Sync',
      'Guardar y Sincronizar',
      null,
      resolvedLang,
      'Salvar e Sincronizar'
    );
    const feedbackId = container.id ? `${container.id}-feedback` : 'fa-modal-lb-feedback';
    container.className = 'fa-modal-lb-card';
    container.innerHTML = `<div class="fa-modal-lb-header"><span class="fa-modal-lb-title">${escapeStatsHtml(title)}</span><p class="fa-modal-lb-hint">${escapeStatsHtml(hint)}</p></div><form class="fa-modal-lb-form" novalidate><input type="text" class="fa-lb-nick-input" maxlength="16" placeholder="${escapeStatsHtml(placeholder)}" aria-label="${escapeStatsHtml(placeholder)}" autocomplete="nickname" /><button type="submit" class="fa-lb-cta-btn fa-lb-cta-btn--sm">${escapeStatsHtml(btnLabel)}</button></form><p id="${escapeStatsHtml(feedbackId)}" class="fa-lb-nick-feedback hidden" role="status"></p>`;
    const form = container.querySelector('.fa-modal-lb-form');
    const input = container.querySelector('.fa-lb-nick-input');
    const btn = container.querySelector('button[type="submit"]');
    const fb = container.querySelector('.fa-lb-nick-feedback');
    if (fb && !fb.id) fb.id = feedbackId;
    return {
      form,
      input,
      btn,
      fb,
      feedbackId: fb?.id || feedbackId,
    };
  }

  function bindPostGameLeaderboardOptInForm(container, lang, onValidSubmit) {
    const resolvedLang = getLocale(lang);
    const { form, input, btn, fb, feedbackId } = renderPostGameLeaderboardFormView(
      container,
      resolvedLang
    );

    input?.addEventListener('input', () => {
      setFieldInvalid(input, feedbackId, false);
    });

    let submitting = false;
    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (submitting) return;
      const clean = sanitizeLeaderboardNickname(input?.value || '');
      if (clean.length < 2) {
        trackEvent('daily_leaderboard_error', {
          entry_source: 'post_game_modal',
          surface: 'post_game_modal',
          method: 'manual_submit',
          reason: 'invalid_nickname',
          locale: resolvedLang,
        });
        if (fb) {
          fb.textContent = trLeaderboard(
            'lb_nickname_invalid',
            'Enter a nickname (2–16 characters).',
            'Introduce un apodo (2–16 caracteres).',
            null,
            resolvedLang
          );
          fb.classList.remove('hidden', 'is-ok');
          fb.classList.add('is-error');
        }
        setFieldInvalid(input, feedbackId, true);
        input?.focus?.();
        return;
      }

      setFieldInvalid(input, feedbackId, false);
      submitting = true;
      const origBtnText = btn?.textContent || '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = trLeaderboard(
          'lb_saving',
          'Syncing...',
          'Sincronizando...',
          null,
          resolvedLang
        );
      }
      if (fb) fb.classList.add('hidden');

      const submitUi = { btn, fb, input, feedbackId, origBtnText };
      return Promise.resolve(
        typeof onValidSubmit === 'function' ? onValidSubmit(clean, submitUi) : undefined
      ).finally(() => {
        submitting = false;
      });
    });

    return { form, input, btn, fb, feedbackId };
  }

  // ── Module: src/footy-ui/js/registry.js ──
  // Live daily games registry and puzzle cycle date math

  // ────────────────────────────────────────────────────────
  // More Daily Challenges Suggestions Component
  // ────────────────────────────────────────────────────────
  const DEFAULT_LAUNCH_DATE = '2026-07-27';

  const GAMES_REGISTRY = [
    {
      id: 'top_transfers',
      icon: 'payments',
      color: '#0ea5e9',
      defaultName: 'Top Transfers',
      defaultTagline: 'Guess the record signings',
      launchDate: '2026-07-27',
      cycleDays: 360,
      mechanic: 'player_search',
      friction: 'standard',
      maxScore: 10,
      supportsVar: true,
      initialLives: 5,
      lowerIsBetter: false,
    },
    {
      id: 'transfer_destination',
      icon: 'alt_route',
      color: '#059669',
      defaultName: 'Transfer Destination',
      defaultTagline: "Guess a player's career path",
      launchDate: '2026-07-27',
      cycleDays: 360,
      mechanic: 'club_search',
      friction: 'standard',
      maxScore: 10,
      supportsVar: true,
      initialLives: 5,
      lowerIsBetter: false,
    },
    {
      id: 'top_scorers',
      icon: 'sports_soccer',
      color: '#f59e0b',
      defaultName: 'Top Scorers',
      defaultTagline: 'Name the top goalscorers',
      launchDate: '2026-07-27',
      cycleDays: 360,
      mechanic: 'player_search',
      friction: 'standard',
      maxScore: 10,
      supportsVar: true,
      initialLives: 6,
      lowerIsBetter: false,
    },
    {
      id: 'club_connect',
      icon: 'hub',
      color: '#e879f9',
      defaultName: 'Club Connect',
      defaultTagline: '5 players, 1 club signed them all',
      launchDate: '2026-07-31',
      cycleDays: 360,
      mechanic: 'club_search',
      friction: 'standard',
      maxScore: 5,
      supportsVar: true,
      initialLives: 3,
      lowerIsBetter: true,
    },
    {
      id: 'player_chain',
      icon: 'link',
      color: '#38bdf8',
      defaultName: 'Player Chain',
      defaultTagline: 'Connect consecutive clubs through shared teammates',
      launchDate: '2026-09-11',
      cycleDays: 360,
      mechanic: 'player_search',
      friction: 'standard',
      maxScore: 8,
      supportsVar: true,
      initialLives: 5,
      lowerIsBetter: false,
    },
    {
      id: 'played_with',
      icon: 'group',
      color: '#f97316',
      defaultName: 'Played With',
      defaultTagline: '5 teammates revealed by appearances together',
      launchDate: '2026-09-27',
      cycleDays: 365,
      mechanic: 'player_search',
      friction: 'standard',
      maxScore: 5,
      supportsVar: false,
      initialLives: 5,
      lowerIsBetter: false,
    },
    {
      id: 'passport_fc',
      icon: 'public',
      color: '#10b981',
      defaultName: 'Passport FC',
      defaultTagline: 'Collect nationality stamps for a mystery club',
      launchDate: '2026-09-14',
      cycleDays: 360,
      mechanic: 'grid_lineup',
      friction: 'standard',
      maxScore: 6,
      supportsVar: true,
      initialLives: 5,
      lowerIsBetter: false,
    },
    {
      id: 'this_and_that',
      icon: 'join_inner',
      color: '#c084fc',
      defaultName: 'This & That',
      defaultTagline: 'Name footballers who match BOTH statements',
      launchDate: '2026-11-02',
      cycleDays: 360,
      mechanic: 'grid_lineup',
      friction: 'low',
      maxScore: 12,
      supportsVar: true,
      initialLives: 5,
      lowerIsBetter: false,
    },
    {
      id: 'anyone_but',
      icon: 'person_off',
      color: '#ff94b8',
      defaultName: 'Anyone But',
      defaultTagline: 'Inverse trivia: guess anyone except the star',
      launchDate: '2026-10-31',
      cycleDays: 360,
      mechanic: 'grid_lineup',
      friction: 'standard',
      maxScore: 60,
      supportsVar: true,
      initialLives: 5,
      lowerIsBetter: false,
    },
    {
      id: 'linem_up',
      icon: 'scoreboard',
      color: '#a3e635',
      defaultName: "Lin'em Up",
      defaultTagline: 'Guess the missing 6 starters from historic matches',
      launchDate: '2026-11-23',
      cycleDays: 360,
      mechanic: 'grid_lineup',
      friction: 'standard',
      maxScore: 11,
      supportsVar: false,
      initialLives: 5,
      lowerIsBetter: false,
    },
    {
      id: 'teammates',
      icon: 'diversity_3',
      color: '#06b6d4',
      defaultName: 'Teammates',
      defaultTagline: 'Identify 10 teammates from photos and shared clubs',
      launchDate: '2026-12-16',
      cycleDays: 365,
      mechanic: 'quick_tap',
      friction: 'low',
      maxScore: 10,
      supportsVar: false,
      initialLives: 0,
      lowerIsBetter: false,
    },
    {
      id: 'more_or_less',
      icon: 'leaderboard',
      color: '#fb7185',
      defaultName: 'More or Less',
      defaultTagline: 'Compare career stats across a sliding chain of stars',
      launchDate: '2026-12-19',
      cycleDays: 365,
      mechanic: 'quick_tap',
      friction: 'low',
      maxScore: 10,
      supportsVar: false,
      initialLives: 5,
      lowerIsBetter: false,
    },
    {
      id: 'footy_grid',
      icon: 'grid_view',
      color: '#a5b4fc',
      defaultName: 'Footy Grid',
      defaultTagline: 'Solve the 3x3 football grid in 9 guesses or duel in Pass & Play',
      launchDate: '2026-12-23',
      cycleDays: 360,
      mechanic: 'grid_lineup',
      friction: 'low',
      maxScore: 9,
      supportsVar: true,
      initialLives: 9,
      lowerIsBetter: false,
    },
    {
      id: 'career_flight',
      icon: 'flight_takeoff',
      color: '#0284c7',
      defaultName: 'Career Flight',
      defaultTagline: 'Deduce a mystery star from their chronological flight map',
      launchDate: '2026-12-23',
      cycleDays: 360,
      mechanic: 'player_search',
      friction: 'standard',
      maxScore: 5,
      supportsVar: false,
      initialLives: 5,
      lowerIsBetter: false,
    },
  ];
  GAMES_REGISTRY.forEach((g) => {
    g.nameKey = `game_${g.id}`;
    g.taglineKey = `tagline_${g.id}`;
    g.file = `${g.id}.html`;
  });

  const findGame = (id) => GAMES_REGISTRY.find((g) => g.id === id);

  function getActiveDailyGames() {
    return GAMES_REGISTRY.filter((g) => g && g.id && g.status !== 'coming_soon');
  }

  function getActiveDailyGameCount() {
    return getActiveDailyGames().length;
  }

  function getGameMaxScore(gameId, fallback = 10) {
    const maxScore = findGame(gameId)?.maxScore;
    return Number.isInteger(maxScore) && maxScore > 0 ? maxScore : fallback;
  }

  function isVarSupportedGame(gameId) {
    return Boolean(findGame(gameId)?.supportsVar);
  }

  const getWin = () => (typeof window < 'u' ? window : null);
  const isIso = (s) => parseUtcDate(s) !== null;
  const posInt = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

  function getLaunchDaysDiff(launchStr, targetDate) {
    const launchUtc = parseUtcDate(launchStr);
    if (launchUtc === null) return null;
    const targetUtc =
      targetDate instanceof Date
        ? Date.UTC(targetDate.getUTCFullYear(), targetDate.getUTCMonth(), targetDate.getUTCDate())
        : (parseUtcDate(targetDate) ?? parseUtcDate(todayStr()));
    return Math.floor((targetUtc - launchUtc) / 864e5);
  }

  /**
   * Calculates the monotonic chronological puzzle number (1-based) for a given game.
   * Matches the Python schedule_resolver.py arithmetic: (target_date - launch_date).days + 1
   */
  function getGamePuzzleNum(game, targetDate) {
    if (!game) return 0;
    if (typeof game === 'string') {
      const found = findGame(game);
      return found ? getGamePuzzleNum(found, targetDate) : 0;
    }
    if (typeof game.puzzleNum === 'number' && game.puzzleNum > 0) return game.puzzleNum;
    const daysDiff = getLaunchDaysDiff(game.launchDate || DEFAULT_LAUNCH_DATE, targetDate);
    return daysDiff === null || daysDiff < 0 ? 0 : daysDiff + 1;
  }

  /**
   * Rolling retention window (in days) for staged games/puzzles/{gameId}/p{N}.json files.
   * Matches `PUZZLE_ARCHIVE_RETENTION_DAYS` in `scripts/stage_hosting_dist.py`.
   */
  const PUZZLE_ARCHIVE_RETENTION_DAYS = 90;

  /**
   * Returns the minimum retained 1-based puzzle number for a game's rolling archive window.
   * Matches `_compute_puzzle_retention_min` in `scripts/stage_hosting_dist.py`.
   */
  function getMinArchivePuzzleNum(
    gameOrTodayNum,
    targetDate,
    retentionDays = PUZZLE_ARCHIVE_RETENTION_DAYS
  ) {
    const todayNum =
      typeof gameOrTodayNum === 'number'
        ? posInt(gameOrTodayNum)
        : getGamePuzzleNum(gameOrTodayNum, targetDate);
    const ret = posInt(retentionDays);
    return todayNum < 1 || !ret ? 1 : Math.max(1, todayNum - ret);
  }

  /**
   * Derives a puzzle's canonical UTC release date (YYYY-MM-DD) from `launchDate + (puzzleNum - 1)` days,
   * with an optional explicit `puzzleDate` or matching `window.PUZZLE_DATE` override.
   */
  function getGamePuzzleDate(game, puzzleNum, puzzleDate) {
    const explicit = typeof puzzleDate === 'string' ? puzzleDate : puzzleDate?.puzzleDate;
    if (isIso(explicit)) return explicit;

    const gameId = typeof game === 'string' ? game : game?.id || '';
    const n = posInt(Number(puzzleNum));

    const win = getWin();
    const winDate =
      (typeof win?.PUZZLE_DATE === 'string' && win.PUZZLE_DATE) ||
      (typeof PUZZLE_DATE === 'string' ? PUZZLE_DATE : '');
    if (isIso(winDate)) {
      const winGameId = win?.GAME_ID || '';
      const winNum = posInt(Number(win?.PUZZLE_NUMBER));
      const today = todayStr();
      const liveNum = game && n ? getGamePuzzleNum(game, today) : 0;
      const staleToday = winDate === today && liveNum > 0 && n !== liveNum;
      if (
        !staleToday &&
        (!winGameId || !gameId || winGameId === gameId) &&
        (!winNum || !n || n === winNum)
      )
        return winDate;
    }

    if (!game || !n) return null;
    const entry = typeof game === 'string' ? findGame(game) : game;
    return entry ? shiftUtcDateStr(entry.launchDate || DEFAULT_LAUNCH_DATE, n - 1) : null;
  }

  /**
   * Checks if a game is newly released (default first 30 calendar days from launchDate, without modulo wrapping).
   */
  function isNewGame(game, targetDate, windowDays = 30) {
    if (!game) return false;
    if (typeof game === 'string') return isNewGame(findGame(game), targetDate, windowDays);
    if (game.status === 'coming_soon') return false;
    if (typeof game.isNew === 'boolean') return game.isNew;
    if (!game.launchDate && typeof game.puzzleNum === 'number' && game.puzzleNum > 0)
      return game.puzzleNum <= windowDays;
    const daysDiff = getLaunchDaysDiff(game.launchDate || DEFAULT_LAUNCH_DATE, targetDate);
    return daysDiff !== null && daysDiff >= 0 && daysDiff < windowDays;
  }

  function getGameDisplayName(gameId) {
    if (!gameId || gameId === 'lobby') return '';
    const entry = findGame(gameId);
    if (entry)
      return typeof FootyI18n < 'u' && FootyI18n.t
        ? FootyI18n.t(entry.nameKey, entry.defaultName)
        : entry.defaultName;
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
    const win = getWin();
    path = path ?? win?.location?.pathname ?? '';
    if (/_d\d+\.html$/.test(path)) return true;
    const pm = path.match(/(?:\/games\/([\w-]+?))?_p(\d+)\.html$/);
    if (!pm) return false;
    const pathGid = pm[1] || '';
    const permNum = +pm[2];
    const gid = gameId || pathGid;
    if (pathGid && gid && pathGid !== gid) return true;
    const pNum = +puzzleNum > 0 ? +puzzleNum : permNum;
    const today = todayStr();
    const liveNum = gid ? getGamePuzzleNum(gid, today) : 0;
    if (liveNum > 0 && pNum !== liveNum) return true;
    const winNum = posInt(Number(win?.PUZZLE_NUMBER));
    const pDate =
      pNum === permNum && (!winNum || winNum === permNum)
        ? win?.PUZZLE_DATE || (typeof PUZZLE_DATE === 'string' ? PUZZLE_DATE : '')
        : '';
    return isIso(pDate) ? pDate !== today : !(liveNum > 0);
  }

  // ── Module: src/footy-ui/js/accessibility.js ──
  // Accessible live-region announcer, focus primitives, and bypass landmarks

  const _doc = () => (typeof document < 'u' ? document : null);
  const _attr = (el, k) => el?.getAttribute?.(k);
  const _setAttr = (el, k, v) => el?.setAttribute?.(k, v);

  const _dlg = () => runtimeState._footyDialog;
  const _pendingOpens = new WeakMap();
  let _openSeq = 0;
  let _cancelBeforeSeq = 0;

  const FootyDialogProxy = {
    open: (el, o) => {
      if (_dlg()) return _dlg().open(el, o);
      if (!el || !runtimeState._loadDialog) return null;
      const token = ++_openSeq;
      _pendingOpens.set(el, token);
      return runtimeState._loadDialog().then((m) => {
        if (token <= _cancelBeforeSeq || _pendingOpens.get(el) !== token) return null;
        _pendingOpens.delete(el);
        if (el.isConnected === false || el.classList?.contains?.('hidden')) return null;
        return m?.FootyDialog?.open(el, o) ?? null;
      });
    },
    close: (el, o) => {
      if (el) _pendingOpens.delete(el);
      else _cancelBeforeSeq = _openSeq;
      return _dlg()?.close(el, o) ?? false;
    },
    focusView: (el, t) => _dlg()?.focusView(el, t) ?? null,
    setDismissible: (el, d) => _dlg()?.setDismissible(el, d),
    isOpen: (el) => _dlg()?.isOpen(el) ?? false,
    getStack: () => _dlg()?.getStack() ?? [],
    getFocusableElements: (c) => _dlg()?.getFocusableElements(c) ?? [],
    focusSafely,
    isElementVisible: (el, b) => _dlg()?.isElementVisible(el, b) ?? false,
  };

  // ────────────────────────────────────────────────────────
  // 1.5. FootyAnnouncer — Centralized ARIA Live-Region Utility (WCAG 2.2 4.1.3)
  // ────────────────────────────────────────────────────────
  const FootyAnnouncer = (function () {
    const POLITE_ID = 'fa-live-polite';
    const ASSERTIVE_ID = 'fa-live-assertive';
    const FLUSH_DELAY_MS = 30;
    const pendingTimers = { polite: null, assertive: null };
    const pendingQueue = { polite: [], assertive: [] };

    const canAccessDom = () => {
      const d = _doc();
      return Boolean(d?.getElementById && d.createElement && d.body?.appendChild);
    };

    function ensureRegion(id, role, politeness) {
      if (!canAccessDom()) return null;
      let el = $id(id);
      const created = !el;
      if (created) {
        el = $el('div');
        el.id = id;
        el.className = 'fa-sr-only';
      } else el.classList?.add?.('fa-sr-only');
      _setAttr(el, 'role', role);
      _setAttr(el, 'aria-live', politeness);
      _setAttr(el, 'aria-atomic', 'true');
      if (created) _doc().body.appendChild(el);
      return el;
    }

    const init = () =>
      canAccessDom()
        ? {
            polite: ensureRegion(POLITE_ID, 'status', 'polite'),
            assertive: ensureRegion(ASSERTIVE_ID, 'alert', 'assertive'),
          }
        : { polite: null, assertive: null };

    function stripEmojis(message) {
      const raw = `${message ?? ''}`.trim();
      return (
        raw &&
        (raw
          // eslint-disable-next-line no-misleading-character-class
          .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}]/gu, '')
          .replace(/\s+/g, ' ')
          .trim() ||
          raw)
      );
    }

    const joinMessages = (messages) =>
      messages
        .map((m) => `${m || ''}`.trim())
        .filter(Boolean)
        .reduce((a, p) => (a ? `${a}${/[.!?]$/.test(a) ? ' ' : '. '}${p}` : p), '');

    function announce(message, politeness = 'polite') {
      const cleanText = stripEmojis(message);
      if (!cleanText) return '';

      const level = politeness === 'assertive' ? 'assertive' : 'polite',
        region = init()[level];
      if (!region) return cleanText;

      if (!pendingQueue[level].includes(cleanText)) pendingQueue[level].push(cleanText);
      clearTimeout(pendingTimers[level]);

      // Clear synchronously so repeated identical messages across actions still trigger AT speech
      region.textContent = '';

      pendingTimers[level] = setTimeout(() => {
        pendingTimers[level] = null;
        const combined = joinMessages(pendingQueue[level]);
        pendingQueue[level] = [];
        if (combined) region.textContent = combined;
      }, FLUSH_DELAY_MS);

      return cleanText;
    }

    const formatDetails = (d) =>
      Array.isArray(d) ? d.map(stripEmojis).filter(Boolean).join(', ') : stripEmojis(d);

    const _a11yReveal = (key, en, es, pt, details, opts) => {
      const d = formatDetails(details);
      if (!d) return '';
      const l = getLocale();
      const label = l === 'pt' ? pt : l === 'es' ? es : en;
      return announce(
        _tKey(key, `${label}: ${d}`, { name: d, details: d }, l),
        opts?.politeness || 'polite'
      );
    };

    const announceHint = (details, opts) =>
      _a11yReveal(
        'a11y_hint_revealed',
        'Hint revealed',
        'Pista revelada',
        'Dica revelada',
        details,
        opts
      );

    const announceReveal = (details, opts) =>
      opts?.type === 'step'
        ? _a11yReveal(
            'a11y_step_revealed',
            'Step revealed',
            'Paso revelado',
            'Passo revelado',
            details,
            opts
          )
        : _a11yReveal(
            'a11y_player_revealed',
            'Player revealed',
            'Jugador revelado',
            'Jogador revelado',
            details,
            opts
          );

    function clear() {
      for (const level of ['polite', 'assertive']) {
        clearTimeout(pendingTimers[level]);
        pendingTimers[level] = null;
        pendingQueue[level] = [];
      }
      if (canAccessDom()) {
        for (const id of [POLITE_ID, ASSERTIVE_ID]) {
          const el = $id(id);
          if (el) el.textContent = '';
        }
      }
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

  function showGuessError(msg, elOrId = 'error-message') {
    const el = typeof elOrId === 'string' ? $id(elOrId) : elOrId;
    if (el) {
      el.textContent = msg;
      el.classList?.remove('hidden');
    }
    FootyAnnouncer.announce(msg, 'assertive');
    return msg;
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

  // ────────────────────────────────────────────────────────
  // 2c. Focus-Only Skip Link & Header Nav Landmarks (WCAG 2.2 SC 2.4.1 & SC 1.3.1)
  // ────────────────────────────────────────────────────────
  function initBypassAndLandmarks() {
    const doc = _doc();
    if (!doc?.body) return { skipLink: null, main: null, nav: null };

    const q = (p, s) => p?.querySelector?.(s) || null;
    const ensureTab = (el) =>
      !el.hasAttribute?.('tabindex') &&
      _attr(el, 'tabindex') == null &&
      _setAttr(el, 'tabindex', '-1');

    const main = q(doc, 'main');
    const targetId = main ? main.id || (main.id = 'main-content') : 'main-content';
    if (main) ensureTab(main);

    let skipLink = q(doc, '.fa-skip-link');
    if (main && !skipLink && typeof doc.createElement === 'function') {
      skipLink = $el('a');
      skipLink.className = 'fa-skip-link';
      _setAttr(skipLink, 'href', `#${targetId}`);
      skipLink.textContent = uiT('skip_to_main', 'Skip to main content');
      skipLink.addEventListener?.('click', (e) => {
        const target = $id(targetId) || q(doc, 'main');
        if (!target) return;
        e?.preventDefault?.();
        ensureTab(target);
        focusSafely(target);
        scrollToElement(target, { block: 'start' });
      });
      if (doc.body.insertBefore) doc.body.insertBefore(skipLink, doc.body.firstChild || null);
      else doc.body.prepend?.(skipLink);
    }

    let nav = null;
    const header = q(doc, 'header');
    if (header) {
      nav = _attr(header, 'role') === 'navigation' ? header : q(header, 'nav, [role="navigation"]');
      if (!nav) {
        const isNav = (el) => !!(q(el, 'a[href], button') && !q(el, 'h1, h2, h3, h4, h5, h6'));
        const navTarget =
          q(header, '.fa-game-header-controls') ||
          [...(header.children || [])]
            .reverse()
            .find((c) => /^DIV$/i.test(c?.tagName || '') && isNav(c)) ||
          [q(header, '#lang-switcher')].find(isNav) ||
          null;
        if (navTarget?.setAttribute) {
          _setAttr(navTarget, 'role', 'navigation');
          _setAttr(navTarget, 'aria-label', uiT('nav_primary_aria', 'Primary navigation'));
          nav = navTarget;
        }
      }
    }

    return { skipLink, main, nav };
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

  // ── Module: src/footy-ui/js/focus-handoff.js ──
  // Single source of truth for focus handoff and focusable element queries.

  const FOCUSABLE_SELECTOR =
    'a[href],area[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),details>summary:first-of-type';

  const getDoc = () => (typeof document < 'u' ? document : null);

  function getFocusableElements(container) {
    if (!container?.querySelectorAll) return [];
    return [...container.querySelectorAll(FOCUSABLE_SELECTOR)].filter(
      (el) =>
        el &&
        !el.disabled &&
        el.getAttribute?.('tabindex') !== '-1' &&
        isElementVisible(el, container)
    );
  }

  function isElementFocusableTarget(el) {
    return !!(
      el?.focus &&
      el.isConnected !== false &&
      !el.disabled &&
      isElementVisible(el, getDoc()?.body || null)
    );
  }

  function resolveFocusElement(candidate) {
    if (!candidate || typeof candidate !== 'string') return candidate || null;
    try {
      return getDoc()?.querySelector?.(candidate) || null;
    } catch (_) {
      return null;
    }
  }

  function queryContainerFocusables(container, itemSelector) {
    if (!container) return [];
    if (!itemSelector || !container.querySelectorAll) return getFocusableElements(container);
    try {
      return [...container.querySelectorAll(itemSelector)].filter(
        (el) =>
          el &&
          !el.disabled &&
          el.isConnected !== false &&
          el.getAttribute?.('tabindex') !== '-1' &&
          isElementVisible(el, container)
      );
    } catch (_) {
      return [];
    }
  }

  function moveFocusSafely(target, fallbackSelectors = ['#guess-input']) {
    const toArr = (v) => (Array.isArray(v) ? v : v ? [v] : []);
    for (const cand of [...toArr(target), ...toArr(fallbackSelectors)]) {
      const el = resolveFocusElement(cand);
      if (el && isElementFocusableTarget(el) && focusSafely(el)) return el;
    }
    return null;
  }

  function preserveFocusOnRemoval(triggerEl, mutationFn, options) {
    if (typeof mutationFn !== 'function') return undefined;
    const opts = options || {};
    const doc = getDoc();
    const trig = resolveFocusElement(triggerEl);
    const cont = resolveFocusElement(opts.container);
    const activeBefore = doc?.activeElement || null;
    const tryFocus = (el) => el && moveFocusSafely(el, []);
    const isNonRoot = (el) => el && el !== doc.body && el !== doc.documentElement;

    if (
      !opts.force &&
      !(trig && activeBefore && (activeBefore === trig || trig.contains?.(activeBefore))) &&
      !(cont && isNonRoot(activeBefore) && cont.contains?.(activeBefore))
    )
      return mutationFn();

    let prevIndex = -1,
      nextSib,
      prevSib;

    if (cont) {
      const pre = queryContainerFocusables(cont, opts.itemSelector);
      const needle = trig || activeBefore;
      prevIndex = pre.indexOf(needle);
      if (prevIndex < 0 && activeBefore) prevIndex = pre.indexOf(activeBefore);
      if (prevIndex < 0 && needle) prevIndex = pre.findIndex((i) => i.contains?.(needle));
      if (prevIndex >= 0) [prevSib, nextSib] = [pre[prevIndex - 1], pre[prevIndex + 1]];
    }

    const result = mutationFn();
    const activeAfter = doc?.activeElement || null;
    const pref = opts.preferredTarget;
    const postCont = resolveFocusElement(opts.container) || cont;
    const trySib = (el) => el && el !== trig && isElementFocusableTarget(el) && tryFocus(el);
    if (
      runtimeState._footyDialog?.isOpen?.() ||
      (isNonRoot(activeAfter) &&
        activeAfter !== trig &&
        activeAfter !== activeBefore &&
        isElementFocusableTarget(activeAfter)) ||
      (pref && tryFocus(typeof pref === 'function' ? pref() : pref))
    )
      return result;

    if (postCont) {
      if (trySib(nextSib)) return result;
      const post = queryContainerFocusables(postCont, opts.itemSelector);
      if (
        tryFocus(post[prevIndex >= 0 ? Math.min(prevIndex, post.length - 1) : 0]) ||
        trySib(prevSib)
      )
        return result;
    }

    moveFocusSafely(null, opts.fallbackSelectors);
    return result;
  }

  // ── Module: src/footy-ui/js/dialog.js ──
  // Accessible modal dialog controller (WCAG 2.2) — loaded lazily by modal modules

  const FootyDialog = (() => {
    const SKIP_INERT_TAGS = new Set('SCRIPT,STYLE,LINK,META,TEMPLATE,NOSCRIPT'.split(','));
    const stack = [];
    const savedSiblingStates = new Map();
    let titleIdCounter = 0;
    let boundKeydownDoc = null;

    function supportsInert() {
      return typeof HTMLElement !== 'undefined' && 'inert' in HTMLElement.prototype;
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
          child.id === FootyAnnouncer.POLITE_ID ||
          child.id === FootyAnnouncer.ASSERTIVE_ID ||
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
            hadInertAttr: !!child.hasAttribute?.('inert'),
            prevInert: Boolean(child.inert),
            prevAriaHidden: child.getAttribute?.('aria-hidden') ?? null,
          });
        }
        applyInertToSibling(child);
      });
    }

    function ensureDialogAria(el, opts) {
      if (!el?.setAttribute) return;
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      let labelledBy = opts?.labelledBy || el.getAttribute?.('aria-labelledby')?.trim() || null;
      if (!labelledBy) {
        const heading = el.querySelector?.('h1, h2, h3, h4, h5, h6');
        if (heading) {
          heading.id ||= el.id ? `${el.id}-title` : `fa-dialog-title-${++titleIdCounter}`;
          labelledBy = heading.id;
        }
      }
      if (labelledBy) el.setAttribute('aria-labelledby', labelledBy);
    }

    const focusDialogEl = (entry) => {
      if (entry.el.getAttribute?.('tabindex') === null) {
        entry.el.setAttribute('tabindex', '-1');
        entry.addedTabIndex = true;
      }
      focusSafely(entry.el);
    };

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
          focusDialogEl(top);
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = typeof document !== 'undefined' ? document.activeElement : null;
        const inside = Boolean(active && top.el.contains?.(active));

        if (active === (e.shiftKey ? first : last) || !inside) {
          e.preventDefault?.();
          focusSafely(e.shiftKey ? last : first);
        }
      }
    }

    function ensureKeydownBound() {
      if (
        typeof document === 'undefined' ||
        !document.addEventListener ||
        boundKeydownDoc === document
      )
        return;
      if (boundKeydownDoc) {
        stack.length = 0;
        savedSiblingStates.clear();
      }
      document.addEventListener('keydown', handleKeydown);
      boundKeydownDoc = document;
    }

    function resolveInitialFocus(el, initialFocus) {
      if (!initialFocus) return null;
      if (typeof initialFocus === 'function') return initialFocus(el);
      if (typeof initialFocus === 'string') return el.querySelector?.(initialFocus) || null;
      if (typeof initialFocus === 'object' && initialFocus.focus) return initialFocus;
      return null;
    }

    function notifyDialogChange() {
      try {
        const t = 'footy:dialog-change';
        window?.dispatchEvent?.(
          typeof CustomEvent === 'function' ? new CustomEvent(t) : { type: t }
        );
      } catch (_) {}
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

      const openBehind = Boolean(opts.behind && stack.length > 0);
      if (openBehind) {
        stack.unshift(entry);
      } else {
        stack.push(entry);
      }
      syncBackgroundInert();
      notifyDialogChange();
      if (!openBehind) {
        focusView(el, opts.initialFocus);
      }

      return entry;
    }

    function focusView(el, targetOrSelector) {
      const entry = el && stack.find((item) => item.el === el);
      if (!entry) return null;
      let target = resolveInitialFocus(el, targetOrSelector);
      if (target && (target.isConnected === false || !isElementVisible(target, el))) target = null;
      target ||= getFocusableElements(el)[0];
      if (target) {
        focusSafely(target);
        return target;
      }
      focusDialogEl(entry);
      return el;
    }

    function close(el, opts) {
      if (stack.length === 0) return false;
      const idx = el ? stack.findIndex((item) => item.el === el) : stack.length - 1;
      if (idx === -1) return false;

      const [entry] = stack.splice(idx, 1);

      if (entry.addedTabIndex) entry.el?.removeAttribute?.('tabindex');

      // Restore background inert/aria-hidden BEFORE restoring focus
      syncBackgroundInert();
      notifyDialogChange();

      const trigger = entry.triggerEl;
      if (
        opts?.restoreFocus !== false &&
        trigger &&
        trigger !== (typeof document !== 'undefined' && document.body) &&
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
      focusView,
      setDismissible,
      isOpen,
      getStack,
      getFocusableElements,
      focusSafely,
      isElementVisible,
    };
  })();

  runtimeState._footyDialog = FootyDialog;
  if (typeof window !== 'undefined' && window.FootyUI) {
    window.FootyUI.FootyDialog = FootyDialog;
  }

  function setFieldInvalid(field, errorId, isInvalid) {
    if (!field) return;
    const fn = isInvalid ? 'setAttribute' : 'removeAttribute';
    field[fn]?.('aria-invalid', 'true');
    if (!isInvalid || errorId) field[fn]?.('aria-describedby', errorId);
  }

  // ── Module: src/footy-ui/js/notifications.js ──
  // Theme-aware toast notifications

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

  function notifyLoadError() {
    toast(_tKey('load_err', 'Offline.'), 'error');
  }

  function _bindLazy(target, load, names) {
    const list = names.split(',');
    const wrappers = {};
    const bindLoaded = (m) => {
      for (const name of list) {
        if (target[name] === wrappers[name] && typeof m?.[name] === 'function') {
          target[name] = m[name];
        }
      }
      return m;
    };
    for (const name of list) {
      const wrapper = (...args) =>
        load().then((m) => bindLoaded(m)[name](...args), notifyLoadError);
      wrappers[name] = wrapper;
      target[name] = wrapper;
    }
    return () => load().then(bindLoaded);
  }

  // ── Module: src/footy-ui/js/date-utils.js ──
  // Minimal shared UTC date and active-streak read helpers

  const _DATE_ARCADE_KEY = 'footy_v2_arcade_streak';
  const _UTC_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  const _MS_DAY = 864e5;

  const parseUtcDate = (s) => {
    const m = typeof s === 'string' && _UTC_RE.exec(s);
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
  };

  const utcDayDiff = (a, b) => {
    const fa = parseUtcDate(a),
      fb = parseUtcDate(b);
    return fa !== null && fb !== null ? Math.round((fb - fa) / _MS_DAY) : null;
  };

  const shiftUtcDateStr = (s, d) => {
    const ms = parseUtcDate(s);
    return ms === null ? null : new Date(ms + d * _MS_DAY).toISOString().slice(0, 10);
  };

  const isDateProtected = (d, allowBanked) => {
    const s = d && runtimeState._st?.readCached?.(_DATE_ARCADE_KEY)?.d;
    return !!(
      s &&
      (s.frozenDates?.includes(d) ||
        s.repairedDates?.includes(d) ||
        (allowBanked && Number(s.freezes) > 0))
    );
  };

  const getActiveStreak = (d) => {
    const t = todayStr(),
      k = d?.streak ? utcDayDiff(d.lastPlayedDate, t) : null;
    return k !== null &&
      ((k >= 0 && k <= 1) || (k === 2 && isDateProtected(shiftUtcDateStr(t, -1), 1)))
      ? d.streak
      : 0;
  };

  // ── Module: src/footy-ui/js/streak-core.js ──
  // Pure synchronous arcade streak state, freezes, and yesterday repair logic

  const _ARCADE_KEY = 'footy_v2_arcade_streak';
  const MAX_STREAK_FREEZES = 2;
  const FREEZE_EARN_INTERVAL = 5;
  const STREAK_MILESTONES = Object.freeze([3, 7, 14, 30, 50, 100]);

  const _st = () => runtimeState._st || {};
  const _GAME_IDS = new Set(GAMES_REGISTRY.map((g) => g.id));
  const _isObj = (v) => !!(v && typeof v === 'object' && !Array.isArray(v));
  const _milestone = (n) => (STREAK_MILESTONES.includes(n) ? n : null);
  const _trackStreakEvent = (name, saved, date_key, trigger_source) => {
    try {
      trackEvent(name, {
        arcade_streak: saved.current,
        streak_freezes_remaining: saved.freezes,
        date_key,
        trigger_source,
      });
    } catch (_) {}
  };
  const _addFreeze = (s) =>
    s.freezes < MAX_STREAK_FREEZES &&
    ((s.freezes = Math.min(MAX_STREAK_FREEZES, s.freezes + 1)), true);
  const _isUtc = (v) => parseUtcDate(v) !== null;
  const _refDate = (d) => (_isUtc(d) ? d : todayStr());
  const _int = (v) => Math.max(0, Math.floor(Number(v) || 0));
  const _clone = (s) => ({
    ...s,
    frozenDates: [...s.frozenDates],
    repairedDates: [...s.repairedDates],
  });
  const _dates = (arr) =>
    Array.isArray(arr) ? [...new Set(arr.filter(_isUtc))].sort().slice(-90) : [];
  let _lastUpdate = null;
  const _emit = (base, extra) =>
    (_lastUpdate = {
      ...base,
      alreadyCounted: false,
      freezeUsed: false,
      freezeEarned: false,
      repaired: false,
      milestone: null,
      ...extra,
    });

  const normalizeArcadeStreakState = (raw) => {
    const s = _isObj(raw) ? raw : {};
    const fr = Number(s.freezes);
    const current = _int(s.current);
    return {
      version: 1,
      current,
      best: Math.max(current, _int(s.best)),
      freezes: Number.isFinite(fr) ? Math.max(0, Math.min(MAX_STREAK_FREEZES, Math.floor(fr))) : 0,
      maxFreezes: MAX_STREAK_FREEZES,
      lastPlayedDate: _isUtc(s.lastPlayedDate) ? s.lastPlayedDate : null,
      lastEarnedAtStreak: _int(s.lastEarnedAtStreak),
      frozenDates: _dates(s.frozenDates),
      repairedDates: _dates(s.repairedDates),
    };
  };

  function getArcadeStreakState() {
    const c = _st().readCached?.(_ARCADE_KEY, normalizeArcadeStreakState);
    return c ? _clone(c.d) : normalizeArcadeStreakState(null);
  }

  function saveArcadeStreakState(state) {
    const n = normalizeArcadeStreakState(state);
    _st().writeCached?.(_ARCADE_KEY, n, n);
    return _clone(n);
  }

  function _collectDates(data, set) {
    if (!_isObj(data)) return;
    if (_isUtc(data.lastPlayedDate)) set.add(data.lastPlayedDate);
    if (_isObj(data.history)) {
      for (const k of Object.keys(data.history)) {
        if (!k.startsWith('bit_') && _isUtc(data.history[k]?.date)) set.add(data.history[k].date);
      }
    }
  }

  function readAllDailyGameRecords(withKeys) {
    const { readCached: rc, normalizeMain: nm } = _st();
    const out = [];
    let storage;
    try {
      storage = typeof localStorage < 'u' ? localStorage : null;
    } catch (_) {}
    if (!storage || !rc) return out;
    const seen = new Set([
      _ARCADE_KEY,
      ...'streak_risk_dismissed,display_prefs,reminder_prefs,milestones'
        .split(',')
        .map((k) => `footy_v2_${k}`),
    ]);
    for (const id of _GAME_IDS) {
      const key = `footy_v2_${id}`;
      seen.add(key);
      const e = rc(key, nm);
      if (e?.d) out.push(withKeys ? [key, e.d] : e.d);
    }
    try {
      for (let i = 0; i < (storage.length || 0); i++) {
        const key = storage.key?.(i);
        if (
          !key ||
          seen.has(key) ||
          !key.startsWith('footy_v2_') ||
          /_(inprogress|league_)|_htp_seen$/.test(key)
        ) {
          continue;
        }
        const d = rc(key, nm)?.d;
        if (d && (d.played > 0 || d.lastPlayedDate || Object.keys(d.history).length > 0)) {
          out.push(withKeys ? [key, d] : d);
        }
      }
    } catch (_) {}
    return out;
  }

  function _reconcileDailyGameStreaks(entries, today) {
    const wc = _st().writeCached;
    if (!wc) return;
    for (const [key, d] of entries) {
      if (d.lastPlayedDate !== today) continue;
      const byDate = {};
      for (const k of Object.keys(d.history)) {
        const v = d.history[k];
        if (!k.startsWith('bit_') && _isUtc(v?.date)) {
          const r = v.won || v.outcome === 'win' ? 2 : v.outcome === 'partial' ? 1 : 0;
          if (r > (byDate[v.date] ?? -1)) byDate[v.date] = r;
        }
      }
      let count = 0;
      let gap = 0;
      for (let c = today; c; c = shiftUtcDateStr(c, -1)) {
        const r = byDate[c];
        if (r > 0) {
          if (r > 1) count++;
          gap = 0;
        } else if (r == null && c !== today && !gap && isDateProtected(c)) {
          gap = 1;
        } else {
          break;
        }
      }
      const streak = Math.max(d.streak, count);
      const bestStreak = Math.max(d.bestStreak, streak);
      if (streak > d.streak || bestStreak > d.bestStreak) {
        const next = { ...d, streak, bestStreak };
        wc(key, next, next);
      }
    }
  }

  function _longestRun(playedSet, frozenSet) {
    const all = [...playedSet].sort();
    if (!all.length) return 0;
    let best = 1;
    let run = 1;
    for (let i = 1; i < all.length; i++) {
      const diff = utcDayDiff(all[i - 1], all[i]);
      if (diff === 1) run++;
      else if (diff === 2) run = frozenSet.has(shiftUtcDateStr(all[i - 1], 1)) ? run + 1 : 1;
      else if (diff > 2) run = 1;
      if (run > best) best = run;
    }
    return best;
  }

  function _walkStreak(cursor, playedSet, frozenSet) {
    let count = 0;
    while (cursor && (playedSet.has(cursor) || frozenSet.has(cursor))) {
      if (playedSet.has(cursor)) count++;
      cursor = shiftUtcDateStr(cursor, -1);
    }
    return count;
  }

  function computeArcadeStreakMetrics(records, referenceDate, arcadeStateOverride) {
    const today = _refDate(referenceDate);
    const state = arcadeStateOverride
      ? normalizeArcadeStreakState(arcadeStateOverride)
      : getArcadeStreakState();
    const playedSet = new Set(state.repairedDates);
    if (Array.isArray(records)) for (const rec of records) _collectDates(rec, playedSet);
    const frozenSet = new Set(state.frozenDates.filter((d) => !playedSet.has(d)));

    const yesterday = shiftUtcDateStr(today, -1);
    const twoDaysAgo = shiftUtcDateStr(today, -2);
    const playedToday = playedSet.has(today);
    const playedYesterday = !!(yesterday && playedSet.has(yesterday));
    const frozenYesterday = !!(yesterday && !playedYesterday && frozenSet.has(yesterday));

    let currentArcadeStreak =
      playedToday || playedYesterday
        ? _walkStreak(playedToday ? today : yesterday, playedSet, frozenSet)
        : 0;
    if (!currentArcadeStreak && state.current > 0 && state.lastPlayedDate) {
      const diff = utcDayDiff(state.lastPlayedDate, today);
      if (diff === 0 || diff === 1) currentArcadeStreak = state.current;
    }

    let comebackStatus = 'none';
    let recoverableStreak = 0;
    let missedDate = null;
    let isRecoverable = false;

    if (!playedYesterday && yesterday) {
      let gapStreak = twoDaysAgo ? _walkStreak(twoDaysAgo, playedSet, frozenSet) : 0;
      if (!playedToday && gapStreak === 0 && state.current > 0 && state.lastPlayedDate) {
        const diff = utcDayDiff(state.lastPlayedDate, today);
        if (diff === 2) gapStreak = state.current;
      }
      if (gapStreak > 0 && (!playedToday || (!frozenYesterday && !state.freezes))) {
        missedDate = yesterday;
        recoverableStreak = gapStreak;
        isRecoverable = true;
        comebackStatus =
          !playedToday && frozenYesterday
            ? ((currentArcadeStreak = gapStreak), 'frozen_grace')
            : !playedToday && state.freezes > 0
              ? 'freeze_ready'
              : 'repair_available';
      }
    }

    const bestArcadeStreak = Math.max(
      state.best,
      currentArcadeStreak,
      recoverableStreak,
      _longestRun(playedSet, frozenSet)
    );
    const sortedPlayed = [...playedSet].sort();
    const isAtRisk = currentArcadeStreak >= 1 && !playedToday;
    const riskTier = isAtRisk ? (currentArcadeStreak >= 2 ? 'at_risk' : 'day1_nudge') : 'none';
    return {
      currentArcadeStreak,
      bestArcadeStreak,
      freezes: state.freezes,
      maxFreezes: MAX_STREAK_FREEZES,
      playedDates: sortedPlayed,
      frozenDates: [...frozenSet].sort(),
      repairedDates: [...state.repairedDates],
      lastPlayedDate: sortedPlayed[sortedPlayed.length - 1] || state.lastPlayedDate || null,
      playedToday,
      isAtRisk,
      riskTier,
      comebackStatus,
      recoverableStreak,
      missedDate,
      isRecoverable,
    };
  }

  function _awardFreeze(state, useStep) {
    const step = useStep
      ? Math.floor(state.current / FREEZE_EARN_INTERVAL) * FREEZE_EARN_INTERVAL
      : state.current;
    if (
      step >= FREEZE_EARN_INTERVAL &&
      (useStep
        ? step > state.lastEarnedAtStreak
        : step % FREEZE_EARN_INTERVAL === 0 && state.lastEarnedAtStreak !== step)
    ) {
      state.lastEarnedAtStreak = step;
      return _addFreeze(state);
    }
    return false;
  }

  function recordArcadeDailyPlay(referenceDate) {
    const today = _refDate(referenceDate);
    const yesterday = shiftUtcDateStr(today, -1);
    const hasStored = !!_st().readCached?.(_ARCADE_KEY, normalizeArcadeStreakState);
    const state = getArcadeStreakState();

    if (!hasStored) {
      const prior = computeArcadeStreakMetrics(readAllDailyGameRecords(), yesterday, state);
      if (prior.currentArcadeStreak > 0) {
        state.current = prior.currentArcadeStreak;
        state.best = Math.max(state.best, prior.bestArcadeStreak);
        state.lastPlayedDate = prior.lastPlayedDate;
      }
    }

    const diff = state.lastPlayedDate ? utcDayDiff(state.lastPlayedDate, today) : null;
    if (state.lastPlayedDate === today) {
      return _emit(state, { alreadyCounted: true, milestone: _milestone(state.current) });
    }
    if (diff !== null && diff < 0) {
      const prevCurrent = state.current;
      const prevBest = state.best;
      let freezeRefunded = false;
      if (state.frozenDates.includes(today)) {
        state.frozenDates = state.frozenDates.filter((d) => d !== today);
        freezeRefunded = _addFreeze(state);
      }
      const records = [...readAllDailyGameRecords(), { lastPlayedDate: today, history: {} }];
      const metrics = computeArcadeStreakMetrics(records, state.lastPlayedDate, state);
      state.current = Math.max(prevCurrent, metrics.currentArcadeStreak);
      state.best = Math.max(prevBest, metrics.bestArcadeStreak, state.current);
      const freezeEarned = state.current > prevCurrent && _awardFreeze(state, true);
      const changed =
        state.current > prevCurrent || state.best > prevBest || freezeEarned || freezeRefunded;
      if (!changed) return _emit(state, { alreadyCounted: true });
      const saved = saveArcadeStreakState(state);
      if (freezeEarned) _trackStreakEvent('streak_freeze_earned', saved, today, 'daily_play');
      const milestone =
        saved.current > prevCurrent
          ? _milestone(saved.current) ||
            [...STREAK_MILESTONES].reverse().find((m) => m > prevBest && m <= saved.current) ||
            null
          : null;
      return _emit(saved, {
        alreadyCounted: saved.current === prevCurrent && !freezeEarned && !freezeRefunded,
        freezeEarned,
        freezeRefunded,
        milestone,
      });
    }

    let freezeUsed = false;
    if (
      diff === 1 ||
      (diff === 2 &&
        yesterday &&
        (state.repairedDates.includes(yesterday) || state.frozenDates.includes(yesterday)))
    ) {
      state.current = Math.max(1, state.current + 1);
      if (diff === 1 && state.current < state.lastEarnedAtStreak) {
        state.lastEarnedAtStreak = 0;
      }
    } else if (diff === 2 && state.freezes > 0 && yesterday) {
      const { recoverableStreak } = computeArcadeStreakMetrics(
        readAllDailyGameRecords(),
        today,
        state
      );
      state.freezes--;
      state.frozenDates = _dates([...state.frozenDates, yesterday]);
      state.current = Math.max(0, state.current, recoverableStreak) + 1;
      freezeUsed = true;
    } else {
      state.current = 1;
      if (diff !== 2 || !yesterday) state.lastEarnedAtStreak = 0;
    }

    const freezeEarned = _awardFreeze(state);
    state.lastPlayedDate = today;
    state.best = Math.max(state.best, state.current);
    const saved = saveArcadeStreakState(state);
    if (freezeUsed) {
      _reconcileDailyGameStreaks(readAllDailyGameRecords(1), today);
      _trackStreakEvent('streak_freeze_used', saved, yesterday, 'daily_play');
    }
    if (freezeEarned) _trackStreakEvent('streak_freeze_earned', saved, today, 'daily_play');
    return _emit(saved, { freezeUsed, freezeEarned, milestone: _milestone(saved.current) });
  }

  function isYesterdayArchivePlay(gameId, puzzleNum, referenceDate, extra) {
    const today = _refDate(referenceDate);
    const w = typeof window < 'u' ? window : null;
    if (_isUtc(extra?.puzzleDate)) return utcDayDiff(extra.puzzleDate, today) === 1;
    if (_isUtc(w?.PUZZLE_DATE)) {
      const diff = utcDayDiff(w.PUZZLE_DATE, today);
      if (diff >= 1) return diff === 1;
    }
    const m = (w?.location?.pathname || '').match(/_d([1-9]\d*)\.html$/);
    if (m) return m[1] === '1';
    const liveNum = getGamePuzzleNum(gameId, today);
    return liveNum > 1 && Number(puzzleNum) === liveNum - 1;
  }

  function recordYesterdayRepair(referenceDate) {
    const today = _refDate(referenceDate);
    const yesterday = shiftUtcDateStr(today, -1);
    if (!yesterday) return null;

    const state = getArcadeStreakState();
    const entries = readAllDailyGameRecords(1);
    const records = entries.map((e) => e[1]);
    const wasFrozen = state.frozenDates.includes(yesterday);
    const alreadyRepaired = state.repairedDates.includes(yesterday);

    const playedDates = new Set();
    for (const rec of records) _collectDates(rec, playedDates);
    if (
      !wasFrozen &&
      !alreadyRepaired &&
      (playedDates.has(yesterday) || state.lastPlayedDate === yesterday)
    ) {
      return _emit(state, {
        alreadyCounted: true,
        freezeRefunded: false,
        repairedDate: null,
      });
    }

    const prevLast = state.lastPlayedDate;
    const prevCur = state.current;
    let freezeRefunded = false;
    if (wasFrozen) {
      state.frozenDates = state.frozenDates.filter((d) => d !== yesterday);
      freezeRefunded = _addFreeze(state);
    }

    state.repairedDates = _dates([...state.repairedDates, yesterday]);
    const metrics = computeArcadeStreakMetrics(records, today, state);
    const retain =
      prevLast &&
      (utcDayDiff(prevLast, yesterday) === 1 ||
        (prevLast === today &&
          (wasFrozen || alreadyRepaired || metrics.currentArcadeStreak > prevCur)) ||
        (prevLast === yesterday && alreadyRepaired));
    state.current = retain
      ? Math.max(metrics.currentArcadeStreak, prevCur || 1)
      : metrics.currentArcadeStreak;
    if (!retain) state.lastEarnedAtStreak = 0;
    state.best = Math.max(state.best, metrics.bestArcadeStreak, state.current);
    if (!state.lastPlayedDate || utcDayDiff(state.lastPlayedDate, yesterday) > 0) {
      state.lastPlayedDate = metrics.playedToday ? today : yesterday;
    }

    const freezeEarned = !alreadyRepaired && _awardFreeze(state, true);

    const saved = saveArcadeStreakState(state);
    _reconcileDailyGameStreaks(entries, today);
    if (!alreadyRepaired)
      _trackStreakEvent('streak_repaired', saved, yesterday, 'yesterday_archive');
    if (freezeEarned) _trackStreakEvent('streak_freeze_earned', saved, today, 'yesterday_archive');
    return _emit(saved, {
      alreadyCounted: alreadyRepaired,
      freezeEarned,
      freezeRefunded,
      repaired: true,
      repairedDate: yesterday,
      milestone:
        !alreadyRepaired && STREAK_MILESTONES.includes(saved.current) ? saved.current : null,
    });
  }

  function getLastArcadeStreakUpdate() {
    return _lastUpdate ? { ..._lastUpdate } : null;
  }

  runtimeState._st = Object.assign(runtimeState._st || {}, {
    h: {
      g: getArcadeStreakState,
      p: recordArcadeDailyPlay,
      y: isYesterdayArchivePlay,
      r: recordYesterdayRepair,
    },
  });

  // ── Module: src/footy-ui/js/storage.js ──
  // Persistent localStorage state, streaks, and archive in-progress tracking

  const loadStreakCore = () =>
    (runtimeState._st._ls ||= import('./streak-core.js').catch(() => {
      runtimeState._st._ls = null;
      return null;
    }));

  // ────────────────────────────────────────────────────────
  // 5. FootyStorage — Namespaced localStorage per game
  // ────────────────────────────────────────────────────────
  let storageScopeResolver = null;
  const cache = new Map();

  const runMilestoneHook = (fn) => {
    const st = runtimeState._st;
    if (st?.m) return fn(st.m);
    st?.l?.().then(
      () => st.m && fn(st.m),
      () => {}
    );
    return null;
  };

  const clearStorageCache = () => cache.clear();

  const getStorageWin = () => (typeof window < 'u' ? window : null);

  if (typeof getStorageWin()?.addEventListener === 'function') {
    getStorageWin().addEventListener('storage', (e) =>
      e?.key == null ? cache.clear() : cache.delete(e.key)
    );
  }
  const cloneMain = (d) => ({ ...d, history: { ...d.history } });
  const readCached = (key, parse) => {
    try {
      const r = localStorage.getItem(key);
      if (r) {
        const c = cache.get(key);
        if (c?.r === r) return c;
        const d = JSON.parse(r);
        const e = { r, d: parse ? parse(d) : d };
        cache.set(key, e);
        return e;
      }
    } catch (_) {}
    cache.delete(key);
    return null;
  };
  const isStr = (v) => typeof v === 'string';
  const isPlainObj = (v) => !!(v && typeof v === 'object' && !Array.isArray(v));
  const isArchiveKey = (k) => k.startsWith('bit_');
  const getHistKey = (n, bit) => (bit ? `bit_${n}` : String(n));
  const isBitExpired = (date, t = todayStr()) => {
    const d = utcDayDiff(date, t);
    return d === null || d > 14;
  };
  const withActiveStreak = (d) => ({ ...d, streak: getActiveStreak(d) });
  const normSec = (v, min = 0) => {
    const r = Math.round(Number(v));
    return Number.isFinite(r) && r >= min ? Math.min(3600, r) : null;
  };
  const writeCached = (key, data, cachedData) => {
    cache.delete(key);
    try {
      const s = data ? JSON.stringify(data) : null;
      if (s) {
        localStorage.setItem(key, s);
        cache.set(key, { r: s, d: cachedData });
      } else {
        localStorage.removeItem(key);
      }
    } catch (_) {}
  };
  const normCount = (v) => {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const normalizeMain = (p) => {
    const o = isPlainObj(p) ? p : {};
    const played = normCount(o.played);
    return {
      played,
      won: Math.min(played, normCount(o.won)),
      streak: normCount(o.streak),
      bestStreak: normCount(o.bestStreak),
      lastPlayedDate: isStr(o.lastPlayedDate) && o.lastPlayedDate ? o.lastPlayedDate : null,
      lastPuzzleNum: o.lastPuzzleNum ?? null,
      history: isPlainObj(o.history) ? { ...o.history } : {},
    };
  };

  function setStorageScopeResolver(fn) {
    storageScopeResolver = typeof fn === 'function' ? fn : null;
  }

  /**
   * @param {string} gameId — e.g. "top_transfers"
   * @param {{ dailyOnly?: boolean, persistentPack?: boolean }} [opts]
   */
  function FootyStorage(gameId, opts) {
    const isDailyOnly = !!opts?.dailyOnly;
    const lm = !isDailyOnly ? getStorageWin()?.FootyLeagueMode || null : null;
    const activeLeague = lm?.active;
    const slug = activeLeague?.slug;
    const scopedGameId =
      (!isDailyOnly && storageScopeResolver?.(gameId)) ||
      (slug && (activeLeague.gameId === gameId || lm.LEAGUE_MODES?.[slug]?.includes(gameId))
        ? (activeLeague.gameId === gameId && activeLeague.storageGameId) ||
          `${gameId}_league_${slug}`
        : gameId);
    const isPersistentPack = !!(
      opts?.persistentPack ?? String(scopedGameId || '').includes('_league_')
    );
    const KEY = `footy_v2_${scopedGameId}`;
    const INPROGRESS_KEY = `${KEY}_inprogress`;
    const IP_BIT_KEY = `${INPROGRESS_KEY}_bit`;
    const loadRef = () => readCached(KEY, normalizeMain) || { d: normalizeMain() };
    const load = () => cloneMain(loadRef().d);
    const save = (data) => writeCached(KEY, data, cloneMain(data));
    const loadInProgressData = () => readCached(INPROGRESS_KEY)?.d ?? null;
    const writeRawInProgress = (payload) => writeCached(INPROGRESS_KEY, payload, payload);

    const resolvePuzzleDate = (puzzleNum, explicitDate) => {
      const today = todayStr();
      if (isPersistentPack) return today;
      const explicit = isStr(explicitDate) ? explicitDate : explicitDate?.puzzleDate;
      if (parseUtcDate(explicit) !== null) return explicit;
      const win = getStorageWin();
      const winDate =
        (isStr(win?.PUZZLE_DATE) && win.PUZZLE_DATE) ||
        (typeof PUZZLE_DATE < 'u' && isStr(PUZZLE_DATE) ? PUZZLE_DATE : '');
      const validWinDate = winDate && parseUtcDate(winDate) !== null;
      if (validWinDate) {
        const winGameId = isStr(win?.GAME_ID) ? win.GAME_ID : '';
        const wn = normCount(win?.PUZZLE_NUMBER);
        const n = normCount(puzzleNum);
        if ((!winGameId || winGameId === gameId) && (!wn || !n || n === wn)) {
          return winDate;
        }
      }
      const derived = getGamePuzzleDate(gameId, puzzleNum, explicitDate);
      if (!derived) return today;
      if (validWinDate && derived === winDate) return derived;
      const offset = utcDayDiff(derived, today);
      return offset !== null && offset >= 0 && offset <= 3 ? derived : today;
    };

    /**
     * Dynamically resolves whether a puzzle interaction should use archive ('bit_') storage
     * or daily storage. Same-day _p{today} links resolve to daily mode even if the caller
     * passed isBackInTime=true, while live daily play (isBackInTime=false) stays in daily mode
     * and anchors its date to the puzzle's canonical UTC release date rather than live todayStr().
     */
    function resolveArchiveMode(puzzleNum, isBackInTime) {
      if (!isBackInTime) return false;
      const p = getStorageWin()?.location?.pathname || '';
      const n = Number(puzzleNum);
      const bad = !Number.isFinite(n) || n <= 0;
      const pm = p.match(/_p(\d+)\.html$/);
      if (pm) {
        return (
          (bad || n === +pm[1] ? getBootBit(p) : null) ?? resolveIsBackInTime(p, gameId, puzzleNum)
        );
      }
      return /_d\d+\.html$/.test(p) || bad || n !== getGamePuzzleNum(gameId);
    }

    /** Returns true if the user has already completed today's puzzle */
    this.hasPlayedToday = () => {
      const entry = loadRef();
      if (resolveTodayResult(entry)) return true;
      return entry.d.lastPlayedDate === todayStr() && Object.keys(entry.d.history).length === 0;
    };

    function resolveTodayResult(entry) {
      const today = todayStr();
      if (entry.td === today) return entry.tr;
      const d = entry.d;
      const todayNum = !isPersistentPack ? getGamePuzzleNum(gameId, today) : 0;
      const todayEntry = todayNum > 0 && d.history[todayNum];
      const lk =
        d.lastPlayedDate === today && d.lastPuzzleNum !== null ? String(d.lastPuzzleNum) : '';
      entry.td = today;
      return (entry.tr =
        todayEntry?.date === today
          ? todayEntry
          : lk && !isArchiveKey(lk) && d.history[lk]?.date === today
            ? d.history[lk]
            : Object.entries(d.history).find(
                ([k, v]) => !isArchiveKey(k) && v?.date === today
              )?.[1] || null);
    }

    function getActiveInProgress() {
      const data = isPersistentPack
        ? Object.values(loadInProgressMap(false)).find((e) => e?.state)
        : loadInProgressData();
      return data?.state && (isPersistentPack || data.date === todayStr()) ? data : null;
    }

    function resolveTodayStatus(entry) {
      const d = entry.d;
      let res = resolveTodayResult(entry);
      if (!res) {
        const data = getActiveInProgress();
        if (data) return { status: 'in_progress', state: data.state, puzzleNum: data.puzzleNum };
        if (isPersistentPack) {
          const lk = d.lastPuzzleNum != null ? String(d.lastPuzzleNum) : '';
          res =
            (!isArchiveKey(lk) && d.history[lk]) ||
            Object.entries(d.history).find(([k, v]) => !isArchiveKey(k) && v)?.[1];
        }
      }
      if (!res) return { status: 'unplayed' };
      const outcome =
        res.won || res.outcome === 'win' ? 'win' : res.outcome === 'partial' ? 'partial' : 'loss';
      return {
        status: outcome === 'win' ? 'won' : outcome,
        score: res.score,
        maxScore: res.maxScore,
        outcome,
      };
    }

    /** Returns today's completed result if present */
    this.getTodayResult = () => {
      const res = resolveTodayResult(loadRef());
      return res ? { ...res } : null;
    };

    /** Returns true if this specific puzzleNum is already in history */
    this.hasPlayedPuzzle = (puzzleNum, isBackInTime) =>
      !!this.getPuzzleResult(puzzleNum, isBackInTime);

    /** Get stored puzzle result or null */
    this.getPuzzleResult = (puzzleNum, isBackInTime) => {
      const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
      const res = loadRef().d.history[getHistKey(puzzleNum, archiveMode)] || null;
      // Strict date verification: match the puzzle's canonical UTC release date (or today for legacy/unregistered fixtures)
      if (
        res &&
        !archiveMode &&
        !isPersistentPack &&
        res.date !== (getGamePuzzleDate(gameId, puzzleNum) || resolvePuzzleDate(puzzleNum)) &&
        res.date !== todayStr()
      ) {
        return null;
      }
      return res ? { ...res } : null;
    };

    /** Reset a specific puzzle from history (e.g. for replay / practice mode or recovering corrupt state) */
    this.resetPuzzle = (puzzleNum, isBackInTime) => {
      const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
      const d = load();
      const histKey = getHistKey(puzzleNum, archiveMode);
      if (d.history[histKey]) {
        const removed = d.history[histKey];
        delete d.history[histKey];
        if (!archiveMode) {
          d.played = Math.max(0, d.played - 1);
          if (removed.won) d.won = Math.max(0, d.won - 1);
          if (String(d.lastPuzzleNum) === String(puzzleNum)) {
            let latestDate = null,
              latestNum = null,
              latestMs = -Infinity;
            for (const [k, v] of Object.entries(d.history)) {
              const ms = !isArchiveKey(k) && v ? parseUtcDate(v.date) : null;
              const num = Number(k);
              if (
                ms !== null &&
                (ms > latestMs ||
                  (ms === latestMs &&
                    Number.isFinite(num) &&
                    (latestNum === null || num > latestNum)))
              ) {
                latestMs = ms;
                latestDate = v.date;
                latestNum = Number.isFinite(num) ? num : k;
              }
            }
            d.lastPlayedDate = latestDate;
            d.lastPuzzleNum = latestNum;
          }
        }
        save(d);
      } else {
        cache.delete(KEY);
      }
      return d;
    };

    let lastMapWriteTs = 0;
    const mapKey = (archiveMode) => (archiveMode ? IP_BIT_KEY : INPROGRESS_KEY);

    function loadInProgressMap(archiveMode) {
      const p = readCached(mapKey(archiveMode))?.d;
      if (!isPlainObj(p)) return {};
      if (!archiveMode && p.puzzleNum != null && p.state) {
        return {
          [p.puzzleNum]: {
            puzzleNum: Number(p.puzzleNum),
            date: p.date || todayStr(),
            updatedAt: Date.parse(p.date) || 0,
            state: p.state,
          },
        };
      }
      return { ...p };
    }

    const saveInProgressMap = (m, am) =>
      writeCached(mapKey(am), (m = m && Object.keys(m).length ? m : null), m);

    function pruneInProgressMap(map, archiveMode) {
      const today = todayStr();
      const ts = (e) => (Number.isFinite(e.updatedAt) ? e.updatedAt : Date.parse(e.date) || 0);
      return Object.fromEntries(
        Object.entries(map || {})
          .filter(
            ([, e]) => isPlainObj(e) && e.state && (!archiveMode || !isBitExpired(e.date, today))
          )
          .sort(([, a], [, b]) => ts(b) - ts(a))
          .slice(0, archiveMode ? 10 : 50)
      );
    }

    const withIp = (n, am, fn, fb) => (n == null ? fb : fn(loadInProgressMap(am), n));

    /** Clear any mid-game in-progress state */
    this.clearInProgress = (puzzleNum, isBackInTime) => {
      const am = resolveArchiveMode(puzzleNum, isBackInTime);
      if (am || isPersistentPack) {
        withIp(puzzleNum, am, (map, key) => {
          if (Object.hasOwn(map, key)) {
            delete map[key];
            saveInProgressMap(map, am);
          }
        });
        return;
      }
      writeRawInProgress(null);
    };

    /** Save mid-game in-progress state for today's puzzle or a Back-in-Time archive puzzle */
    this.saveInProgress = (puzzleNum, state, isBackInTime) => {
      const am = resolveArchiveMode(puzzleNum, isBackInTime);
      if (this.hasPlayedPuzzle(puzzleNum, am)) return;
      let payloadState = state;
      if (isPlainObj(state)) {
        const t = this._solveTimer;
        const es = normSec(
          state.elapsedSec ??
            (t?.isStarted?.() || t?.getElapsedSec?.() > 0 ? t.getElapsedSec() : NaN)
        );
        const p = state.pendingLoss;
        const lv = state.lives;
        const delP = p === false || (p !== undefined && p !== true && lv > 0);
        const keepP =
          p !== true &&
          p !== false &&
          typeof lv === 'number' &&
          lv <= 0 &&
          this.getInProgress(puzzleNum, am)?.pendingLoss;
        if (es !== null || delP || keepP) {
          payloadState = { ...state };
          if (es !== null) payloadState.elapsedSec = es;
          if (delP) delete payloadState.pendingLoss;
          else if (keepP) payloadState.pendingLoss = true;
        }
      }
      if (am || isPersistentPack) {
        withIp(puzzleNum, am, (map, key) => {
          try {
            lastMapWriteTs = Math.max(Date.now(), lastMapWriteTs + 1);
            map[key] = {
              puzzleNum: Number(puzzleNum),
              date: todayStr(),
              updatedAt: lastMapWriteTs,
              state: payloadState,
            };
            saveInProgressMap(pruneInProgressMap(map, am), am);
          } catch (_) {}
        });
        return;
      }
      writeRawInProgress({
        puzzleNum: Number(puzzleNum),
        date: resolvePuzzleDate(puzzleNum),
        state: payloadState,
      });
    };

    this.markPendingLoss = (puzzleNum, state, isBackInTime) => {
      const am = resolveArchiveMode(puzzleNum, isBackInTime);
      if (this.hasPlayedPuzzle(puzzleNum, am)) return false;
      const base = isPlainObj(state) ? state : this.getInProgress(puzzleNum, am) || {};
      this.saveInProgress(
        puzzleNum,
        { ...base, lives: base.lives < 0 ? base.lives : 0, pendingLoss: true },
        am
      );
      return true;
    };

    this.clearPendingLoss = (puzzleNum, isBackInTime) => {
      if (getStorageWin()?.FootyPassAndPlay?.isActive?.()) return false;
      const am = resolveArchiveMode(puzzleNum, isBackInTime),
        cur = this.getInProgress(puzzleNum, am);
      return !!(
        isPlainObj(cur) &&
        cur.pendingLoss &&
        (this.saveInProgress(puzzleNum, { ...cur, pendingLoss: false }, am), 1)
      );
    };

    this.hasPendingLoss = (puzzleNum, isBackInTime) =>
      !!this.getInProgress(puzzleNum, isBackInTime)?.pendingLoss;

    /** Retrieve in-progress state for current or archive puzzle, discarding if stale/mismatched */
    this.getInProgress = (puzzleNum, isBackInTime) => {
      const am = resolveArchiveMode(puzzleNum, isBackInTime);
      if (this.hasPlayedPuzzle(puzzleNum, am)) return null;
      if (am || isPersistentPack) {
        return withIp(
          puzzleNum,
          am,
          (map, key) => {
            const entry = map[key];
            if (!isPlainObj(entry)) return null;
            if (am && isBitExpired(entry.date)) {
              delete map[key];
              saveInProgressMap(map, true);
              return null;
            }
            return entry.state || null;
          },
          null
        );
      }
      const data = loadInProgressData();
      if (!data) return null;
      if (
        (data.date !== resolvePuzzleDate(puzzleNum) && data.date !== todayStr()) ||
        Number(data.puzzleNum) !== Number(puzzleNum)
      ) {
        this.clearInProgress();
        return null;
      }
      return data.state || null;
    };

    /** Returns true if there is an active mid-game in-progress session for today */
    this.hasInProgressToday = () => !this.hasPlayedToday() && !!getActiveInProgress();

    /** Returns comprehensive today status: 'won' | 'partial' | 'loss' | 'in_progress' | 'unplayed' */
    this.getTodayStatus = () => resolveTodayStatus(loadRef());

    /** Returns today's status and full stats in a single storage read pass */
    this.getLobbyState = () => {
      const entry = loadRef();
      return {
        todayStatus: resolveTodayStatus(entry),
        stats: withActiveStreak(cloneMain(entry.d)),
        archiveHistory: entry.d.history || {},
      };
    };

    /** Record a completed game result */
    this.recordResult = (puzzleNum, won, score, maxScore, isBackInTime, outcome, extra) => {
      const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
      const tmSec = this._solveTimer?.stop?.();
      const solveTimeSec = normSec(extra?.solveTimeSec, 1) ?? normSec(tmSec, 1);
      this.clearInProgress(puzzleNum, archiveMode);
      const d = load();
      const today = todayStr();
      const recordDate = archiveMode ? today : resolvePuzzleDate(puzzleNum, extra?.puzzleDate);
      const histKey = getHistKey(puzzleNum, archiveMode);
      const existing = d.history[histKey];
      if (
        existing &&
        (archiveMode || isPersistentPack || existing.date === recordDate || existing.date === today)
      ) {
        return withActiveStreak(d);
      }
      const streakHooks = runtimeState._st?.h,
        resolvedOutcome = outcome || (won ? 'win' : 'loss'),
        isDaily = !isPersistentPack && !archiveMode,
        isArchive = !isPersistentPack && archiveMode,
        isRepair = isArchive && !!streakHooks?.y?.(gameId, puzzleNum, today, extra),
        makeMilestoneOpts = (record, arcadeStreak, repairedYesterday) => ({
          preSaveRecord: { gameId: scopedGameId, record, arcadeStreak },
          repairedYesterday,
        }),
        isMilestoneRepair = (u) => u?.repaired && !u.alreadyCounted && u.current > 2,
        runMilestone = (o) => runMilestoneHook((m) => m.e?.(recordDate, o)),
        preSaveMilestoneOpts =
          isDaily || isRepair
            ? makeMilestoneOpts(cloneMain(d), streakHooks?.g?.() || null, isRepair)
            : null;

      let arcadeStreakUpdate = null;

      if (!archiveMode) {
        if (isDaily) {
          if (streakHooks?.p) arcadeStreakUpdate = streakHooks.p(recordDate);
          else loadStreakCore().then((m) => m?.recordArcadeDailyPlay?.(recordDate));
        }
        const dayDiff = utcDayDiff(d.lastPlayedDate, recordDate),
          isConsecutiveDay =
            dayDiff === 1 ||
            (dayDiff === 2 &&
              !isPersistentPack &&
              isDateProtected(shiftUtcDateStr(recordDate, -1))) ||
            (isPersistentPack && dayDiff === 0);
        d.played++;
        if (won) d.won++;
        if (dayDiff === null || dayDiff >= 0) {
          d.streak = won
            ? isConsecutiveDay
              ? d.streak + 1
              : 1
            : resolvedOutcome === 'partial'
              ? (isConsecutiveDay && d.streak) || 1
              : 0;
          d.bestStreak = Math.max(d.bestStreak, d.streak);
          d.lastPlayedDate = recordDate;
          d.lastPuzzleNum = puzzleNum;
        }
      }
      // Always record in history (even back-in-time, separately keyed)
      const base = {
        won,
        outcome: resolvedOutcome,
        score,
        maxScore,
        date: recordDate,
      };
      if (solveTimeSec) base.solveTimeSec = solveTimeSec;
      const sanitizedExtra = isPlainObj(extra)
        ? Array.isArray(extra.guessHistory) && extra.guessHistory.length > 40
          ? { ...extra, guessHistory: extra.guessHistory.slice(-40) }
          : extra
        : null;
      const preSaveFallback = isArchive && !streakHooks?.y ? cloneMain(d) : null;
      d.history[histKey] = sanitizedExtra ? { ...sanitizedExtra, ...base } : base;
      save(d);
      if (isRepair) arcadeStreakUpdate = streakHooks?.r?.(today) || null;
      else if (preSaveFallback) {
        loadStreakCore().then((m) => {
          if (!m?.isYesterdayArchivePlay?.(gameId, puzzleNum, today, extra)) return;
          const preArcade = m.getArcadeStreakState?.() || null;
          if (isMilestoneRepair(m.recordYesterdayRepair?.(today))) {
            runMilestone(makeMilestoneOpts(preSaveFallback, preArcade, true));
          }
        });
      }
      const result = withActiveStreak(arcadeStreakUpdate?.repaired ? load() : d);
      if (isDaily || isMilestoneRepair(arcadeStreakUpdate)) {
        const u = runMilestone(preSaveMilestoneOpts);
        if (u?.length) result.newlyUnlockedMilestones = u;
      }
      if (isDaily) {
        try {
          const rawRem = localStorage.getItem('footy_v2_reminder_prefs');
          if (rawRem?.includes('"pushEnabled":true')) {
            const rem = JSON.parse(rawRem);
            if (rem?.pushEnabled && rem.lastSyncedPlayedUtcDate !== recordDate) {
              Promise.resolve(getStorageWin()?.FootyUI?.syncPushPlayedToday?.(recordDate)).catch(
                () => {}
              );
            }
          }
        } catch (_) {}
      }
      if (arcadeStreakUpdate) result.arcadeStreakUpdate = arcadeStreakUpdate;
      runtimeState._pc?.();
      return result;
    };

    /** Get full stats object */
    this.getStats = () => withActiveStreak(load());

    /** Get streak from stored data */
    this.getStreak = () => getActiveStreak(loadRef().d);

    /** Get best streak */
    this.getBestStreak = () => loadRef().d.bestStreak;
  }

  FootyStorage.setScopeResolver = setStorageScopeResolver;

  runtimeState._st = Object.assign(runtimeState._st || {}, {
    readCached,
    writeCached,
    normalizeMain,
    clearStorageCache,
    utcDayDiff,
    shiftUtcDateStr,
  });

  // ── Module: src/footy-ui/js/arcade-streak.js ──
  // Arcade streak metrics, freezes, yesterday repair, and streak-at-risk banner dismissal

  const STREAK_RISK_DISMISSED_KEY = 'footy_v2_streak_risk_dismissed';

  const _RISK_UTC_RE = /^\d{4}-\d{2}-\d{2}$/;

  function resolveComebackCtaTarget(comebackStatus, opts) {
    if (!comebackStatus || comebackStatus === 'none') return null;
    const cfg = opts || {};
    const { readCached: rc, normalizeMain: nm, shiftUtcDateStr: shift } = runtimeState._st || {};
    const today =
      typeof cfg.referenceDate === 'string' && _RISK_UTC_RE.test(cfg.referenceDate)
        ? cfg.referenceDate
        : todayStr();
    const yesterday = shift ? shift(today, -1) : null;
    const games = Array.isArray(cfg.games) && cfg.games.length ? cfg.games : GAMES_REGISTRY;
    const recordsByGameId = cfg.recordsByGameId || null;
    const completedStatuses = new Set(['won', 'partial', 'loss']);

    const getRecord = (gameId) => {
      if (recordsByGameId && Object.hasOwn(recordsByGameId, gameId)) {
        return recordsByGameId[gameId];
      }
      return rc ? rc(`footy_v2_${gameId}`, nm)?.d || null : null;
    };

    const prefix = `${getLocalePrefix(cfg.lang)}/games/`;

    if (comebackStatus === 'repair_available') {
      for (const g of games) {
        const id = g?.id;
        if (!id) continue;
        const yNum = yesterday ? getGamePuzzleNum(g, yesterday) : getGamePuzzleNum(g, today) - 1;
        if (!yNum || yNum < 1) continue;
        const rec = getRecord(id);
        const hist = rec?.history || {};
        if (!hist[`bit_${yNum}`] && !hist[String(yNum)]) {
          return {
            gameId: id,
            href: `${prefix}${id}_d1.html`,
            kind: 'repair',
          };
        }
      }
      const fallbackId = games[0]?.id || 'top_transfers';
      return {
        gameId: fallbackId,
        href: `${prefix}${fallbackId}_d1.html`,
        kind: 'repair',
      };
    }

    for (const g of games) {
      const id = g?.id;
      if (!id) continue;
      const status = g?.status || g?.todayStatus?.status;
      if (status && completedStatuses.has(status)) continue;
      const rec = getRecord(id);
      const todayNum = getGamePuzzleNum(g, today);
      const hist = rec?.history || {};
      const playedTodayEntry =
        (todayNum > 0 && hist[String(todayNum)]?.date === today) || rec?.lastPlayedDate === today;
      if (!playedTodayEntry) {
        return {
          gameId: id,
          href: `${prefix}${id}.html`,
          kind: 'play_today',
        };
      }
    }
    const fallbackId = games[0]?.id || 'top_transfers';
    return {
      gameId: fallbackId,
      href: `${prefix}${fallbackId}.html`,
      kind: 'play_today',
    };
  }

  function isStreakRiskDismissedToday(referenceDate) {
    const today =
      typeof referenceDate === 'string' && _RISK_UTC_RE.test(referenceDate)
        ? referenceDate
        : todayStr();
    try {
      if (
        typeof sessionStorage !== 'undefined' &&
        sessionStorage.getItem(STREAK_RISK_DISMISSED_KEY) === today
      ) {
        return true;
      }
      if (
        typeof localStorage !== 'undefined' &&
        localStorage.getItem(STREAK_RISK_DISMISSED_KEY) === today
      ) {
        return true;
      }
    } catch (_) {}
    return false;
  }

  function dismissStreakRiskBanner(referenceDate) {
    const today =
      typeof referenceDate === 'string' && _RISK_UTC_RE.test(referenceDate)
        ? referenceDate
        : todayStr();
    try {
      if (typeof sessionStorage !== 'undefined')
        sessionStorage.setItem(STREAK_RISK_DISMISSED_KEY, today);
    } catch (_) {}
    try {
      if (typeof localStorage !== 'undefined')
        localStorage.setItem(STREAK_RISK_DISMISSED_KEY, today);
    } catch (_) {}
  }

  // ── Module: src/footy-ui/js/milestones.js ──
  // Shared Milestone Badge Engine, One-Time Backfill, and Shareable Milestone Card Helpers

  const MILESTONES_STORAGE_KEY = 'footy_v2_milestones';

  const _MS_UTC_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const _MS_CLUE_GAMES = new Set(['club_connect', 'played_with']);
  const _MS_COMPLETED_OUTCOMES = new Set(['win', 'partial', 'loss']);
  const _MS_DAILY_GAME_IDS = GAMES_REGISTRY.filter((g) => g && g.status !== 'coming_soon').map(
    (g) => g.id
  );

  const _msSt = () => runtimeState._st || {};
  const _msIsPlainObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));

  const MILESTONE_CATALOG = Object.freeze([
    // Arcade Streak (3, 7, 14, 30, 100 days)
    { id: 'streak_3', category: 'streak', target: 3, accent: 'amber', icon: 'flame', priority: 20 },
    { id: 'streak_7', category: 'streak', target: 7, accent: 'amber', icon: 'flame', priority: 21 },
    {
      id: 'streak_14',
      category: 'streak',
      target: 14,
      accent: 'amber',
      icon: 'flame',
      priority: 22,
    },
    {
      id: 'streak_30',
      category: 'streak',
      target: 30,
      accent: 'amber',
      icon: 'flame',
      priority: 23,
    },
    {
      id: 'streak_100',
      category: 'streak',
      target: 100,
      accent: 'amber',
      icon: 'flame',
      priority: 24,
    },
    // Total Wins (10, 25, 50, 100, 250)
    { id: 'wins_10', category: 'wins', target: 10, accent: 'green', icon: 'trophy', priority: 10 },
    { id: 'wins_25', category: 'wins', target: 25, accent: 'green', icon: 'trophy', priority: 11 },
    { id: 'wins_50', category: 'wins', target: 50, accent: 'green', icon: 'trophy', priority: 12 },
    {
      id: 'wins_100',
      category: 'wins',
      target: 100,
      accent: 'green',
      icon: 'trophy',
      priority: 13,
    },
    {
      id: 'wins_250',
      category: 'wins',
      target: 250,
      accent: 'green',
      icon: 'trophy',
      priority: 14,
    },
    // Clean Sweep (1, 3, 7, 30 days with all 12 modes completed)
    { id: 'sweep_1', category: 'sweep', target: 1, accent: 'green', icon: 'shield', priority: 30 },
    { id: 'sweep_3', category: 'sweep', target: 3, accent: 'green', icon: 'shield', priority: 31 },
    { id: 'sweep_7', category: 'sweep', target: 7, accent: 'green', icon: 'shield', priority: 32 },
    {
      id: 'sweep_30',
      category: 'sweep',
      target: 30,
      accent: 'green',
      icon: 'shield',
      priority: 33,
    },
    // Precision Master (5, 15, 50 perfect scores or 1-clue wins)
    {
      id: 'precision_5',
      category: 'precision',
      target: 5,
      accent: 'green',
      icon: 'target',
      priority: 15,
    },
    {
      id: 'precision_15',
      category: 'precision',
      target: 15,
      accent: 'green',
      icon: 'target',
      priority: 16,
    },
    {
      id: 'precision_50',
      category: 'precision',
      target: 50,
      accent: 'green',
      icon: 'target',
      priority: 17,
    },
    // Mode Explorer (win all 12 daily modes)
    {
      id: 'explorer_12',
      category: 'explorer',
      target: _MS_DAILY_GAME_IDS.length || 12,
      accent: 'green',
      icon: 'compass',
      priority: 25,
    },
  ]);

  const _MILESTONE_BY_ID = new Map(MILESTONE_CATALOG.map((b) => [b.id, b]));
  const _MS_CATEGORIES = ['streak', 'sweep', 'wins', 'precision', 'explorer'];

  const _MS_SVG_PATHS = {
    flame:
      '<path d="M12 2.2c.6 3.1-2.2 5-2.2 8 0 1.4.9 2.5 2.1 2.8-.4-1.3.3-2.6 1.4-3.4.5 2 2.5 3.3 2.5 5.7A5.6 5.6 0 0 1 10.2 21a5.6 5.6 0 0 1-5.6-5.6c0-3.7 3.2-6 4.7-9.6.6-1.3 1.5-2.6 2.7-3.6z" fill="currentColor" opacity="0.22"/><path d="M12 2.2c.6 3.1-2.2 5-2.2 8 0 1.4.9 2.5 2.1 2.8-.4-1.3.3-2.6 1.4-3.4.5 2 2.5 3.3 2.5 5.7A5.6 5.6 0 0 1 10.2 21a5.6 5.6 0 0 1-5.6-5.6c0-3.7 3.2-6 4.7-9.6.6-1.3 1.5-2.6 2.7-3.6z"/>',
    trophy:
      '<path d="M7 4h10v5a5 5 0 0 1-10 0V4z" fill="currentColor" opacity="0.2"/><path d="M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3M12 14v4M8 21h8M10 18h4"/>',
    shield:
      '<path d="M12 3l7 3v5.5c0 4.4-3 8.1-7 9.5-4-1.4-7-5.1-7-9.5V6l7-3z" fill="currentColor" opacity="0.2"/><path d="M12 3l7 3v5.5c0 4.4-3 8.1-7 9.5-4-1.4-7-5.1-7-9.5V6l7-3z"/><path d="M9 12l2 2 4-4"/>',
    target:
      '<circle cx="12" cy="12" r="8.5" fill="currentColor" opacity="0.14"/><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/>',
    compass:
      '<circle cx="12" cy="12" r="9" fill="currentColor" opacity="0.14"/><circle cx="12" cy="12" r="9"/><polygon points="15.8,8.2 13.7,13.7 8.2,15.8 10.3,10.3" fill="currentColor" opacity="0.35"/><polygon points="15.8,8.2 13.7,13.7 8.2,15.8 10.3,10.3"/>',
  };

  function getMilestoneIconSvg(icon, size = 22, cls = '') {
    const body = _MS_SVG_PATHS[icon] || _MS_SVG_PATHS.trophy;
    const c = cls ? ` class="${cls}"` : '';
    return `<svg${c} width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
  }

  let _lastMilestoneUnlocks = [];

  function _isPassAndPlayUrl() {
    if (typeof window === 'undefined') return false;
    return /[?&]mode=pass-and-play(?:&|$)/i.test(String(window.location?.search || ''));
  }

  function normalizeMilestonesState(raw) {
    const s = _msIsPlainObj(raw) ? raw : {};
    const unlocked = {};
    if (_msIsPlainObj(s.unlocked)) {
      for (const [id, entry] of Object.entries(s.unlocked)) {
        if (!_MILESTONE_BY_ID.has(id) || !_msIsPlainObj(entry)) continue;
        const unlockedAt =
          typeof entry.unlockedAt === 'string' && _MS_UTC_DATE_RE.test(entry.unlockedAt)
            ? entry.unlockedAt
            : todayStr();
        unlocked[id] = {
          unlockedAt,
          ...(entry.backfilled ? { backfilled: true } : {}),
        };
      }
    }
    const sweepSet = new Set();
    if (Array.isArray(s.cleanSweepDates)) {
      for (const d of s.cleanSweepDates) {
        if (typeof d === 'string' && _MS_UTC_DATE_RE.test(d)) sweepSet.add(d);
      }
    }
    return {
      version: 1,
      backfilledAt: typeof s.backfilledAt === 'string' && s.backfilledAt ? s.backfilledAt : null,
      unlocked,
      cleanSweepDates: Array.from(sweepSet).sort(),
    };
  }

  function _readRawStoredState() {
    const rc = _msSt().readCached;
    if (rc) return rc(MILESTONES_STORAGE_KEY, normalizeMilestonesState)?.d || null;
    try {
      if (typeof localStorage === 'undefined') return null;
      const raw = localStorage.getItem(MILESTONES_STORAGE_KEY);
      return raw ? normalizeMilestonesState(JSON.parse(raw)) : null;
    } catch (_) {
      return null;
    }
  }

  function getMilestonesState() {
    const stored = _readRawStoredState();
    return stored
      ? {
          ...stored,
          unlocked: { ...stored.unlocked },
          cleanSweepDates: [...stored.cleanSweepDates],
        }
      : normalizeMilestonesState(null);
  }

  function saveMilestonesState(state) {
    const normalized = normalizeMilestonesState(state);
    const wc = _msSt().writeCached;
    if (wc) {
      wc(MILESTONES_STORAGE_KEY, normalized, normalized);
    } else {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(MILESTONES_STORAGE_KEY, JSON.stringify(normalized));
        }
      } catch (_) {}
    }
    return {
      ...normalized,
      unlocked: { ...normalized.unlocked },
      cleanSweepDates: [...normalized.cleanSweepDates],
    };
  }

  function _readDailyRecordsMap(preSaveRecord) {
    const { readCached: rc, normalizeMain: nm } = _msSt();
    const map = new Map();
    let storage;
    try {
      storage = typeof localStorage !== 'undefined' ? localStorage : null;
    } catch (_) {
      return map;
    }
    if (!storage) return map;
    const overrideId = _msIsPlainObj(preSaveRecord) ? preSaveRecord.gameId : null;
    for (const id of _MS_DAILY_GAME_IDS) {
      if (overrideId && id === overrideId) {
        if (_msIsPlainObj(preSaveRecord.record)) map.set(id, preSaveRecord.record);
        continue;
      }
      const key = `footy_v2_${id}`;
      let rec = null;
      if (rc) {
        rec = rc(key, nm)?.d || null;
      } else {
        try {
          const raw = storage.getItem(key);
          if (raw) rec = JSON.parse(raw);
        } catch (_) {}
      }
      if (rec && _msIsPlainObj(rec)) map.set(id, rec);
    }
    return map;
  }

  function isPrecisionWinEntry(gameId, entry) {
    if (!_msIsPlainObj(entry) || !entry.won || entry.outcome === 'loss') return false;
    if (_MS_CLUE_GAMES.has(gameId)) {
      if (Number(entry.cluesUsed) === 1) return true;
      const score = Number(entry.score);
      const maxScore = Number(entry.maxScore);
      if (!Number.isFinite(score)) return false;
      const maxS = Number.isFinite(maxScore) && maxScore > 0 ? maxScore : 5;
      const clues = Math.round(gameId === 'played_with' ? maxS + 1 - score : score);
      return clues === 1;
    }
    const score = Number(entry.score);
    const maxScore = Number(entry.maxScore);
    return Number.isFinite(score) && Number.isFinite(maxScore) && maxScore > 0 && score >= maxScore;
  }

  function computeMilestoneMetrics(referenceDate, opts = {}) {
    const today =
      typeof referenceDate === 'string' && _MS_UTC_DATE_RE.test(referenceDate)
        ? referenceDate
        : referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime())
          ? referenceDate.toISOString().slice(0, 10)
          : todayStr();
    const preSave = _msIsPlainObj(opts?.preSaveRecord) ? opts.preSaveRecord : null;
    const recordsMap = _readDailyRecordsMap(preSave);
    const recordsArr = Array.from(recordsMap.values());
    const streakMetrics = computeArcadeStreakMetrics(recordsArr, today, preSave?.arcadeStreak);

    let totalWins = 0;
    let maxGameBestStreak = 0;
    let precisionWins = 0;
    let explorerModesWon = 0;
    const completedByDate = new Map();
    let latestPlayDate = streakMetrics.lastPlayedDate || null;

    for (const [gameId, rec] of recordsMap.entries()) {
      const wonCount = Math.max(0, Math.floor(Number(rec.won) || 0));
      totalWins += wonCount;
      maxGameBestStreak = Math.max(maxGameBestStreak, Math.floor(Number(rec.bestStreak) || 0));
      let modeWon = wonCount > 0;
      if (
        typeof rec.lastPlayedDate === 'string' &&
        _MS_UTC_DATE_RE.test(rec.lastPlayedDate) &&
        (!latestPlayDate || rec.lastPlayedDate > latestPlayDate)
      ) {
        latestPlayDate = rec.lastPlayedDate;
      }
      const history = _msIsPlainObj(rec.history) ? rec.history : {};
      for (const [histKey, entry] of Object.entries(history)) {
        if (histKey.startsWith('bit_') || !_msIsPlainObj(entry)) continue;
        if (entry.won) modeWon = true;
        if (isPrecisionWinEntry(gameId, entry)) precisionWins++;
        const d = entry.date;
        const isCompleted = Boolean(entry.won) || _MS_COMPLETED_OUTCOMES.has(entry.outcome);
        if (isCompleted && typeof d === 'string' && _MS_UTC_DATE_RE.test(d)) {
          let set = completedByDate.get(d);
          if (!set) {
            set = new Set();
            completedByDate.set(d, set);
          }
          set.add(gameId);
          if (!latestPlayDate || d > latestPlayDate) latestPlayDate = d;
        }
      }
      if (modeWon) explorerModesWon++;
    }

    const totalModes = getActiveDailyGameCount() || _MS_DAILY_GAME_IDS.length || 14;
    const derivedSweepDates = [];
    for (const [dateStr, set] of completedByDate.entries()) {
      if (set.size >= totalModes) derivedSweepDates.push(dateStr);
    }
    derivedSweepDates.sort();

    const bestArcadeStreak = Math.max(
      streakMetrics.bestArcadeStreak || 0,
      streakMetrics.currentArcadeStreak || 0,
      maxGameBestStreak
    );

    return {
      currentArcadeStreak: streakMetrics.currentArcadeStreak || 0,
      bestArcadeStreak,
      totalWins,
      derivedSweepDates,
      precisionWins,
      explorerModesWon,
      totalModes,
      latestPlayDate: latestPlayDate || today,
    };
  }

  function _categoryValue(category, metrics, sweepCount) {
    switch (category) {
      case 'streak':
        return metrics.bestArcadeStreak;
      case 'wins':
        return metrics.totalWins;
      case 'sweep':
        return sweepCount;
      case 'precision':
        return metrics.precisionWins;
      case 'explorer':
        return metrics.explorerModesWon;
      default:
        return 0;
    }
  }

  function ensureMilestonesBackfilled(referenceDate, opts = {}) {
    const existing = _readRawStoredState();
    if (existing && existing.backfilledAt) {
      return {
        ...existing,
        unlocked: { ...existing.unlocked },
        cleanSweepDates: [...existing.cleanSweepDates],
      };
    }

    const today =
      typeof referenceDate === 'string' && _MS_UTC_DATE_RE.test(referenceDate)
        ? referenceDate
        : todayStr();
    const state = existing ? normalizeMilestonesState(existing) : normalizeMilestonesState(null);
    const metrics = computeMilestoneMetrics(today, opts);

    const sweepSet = new Set([...state.cleanSweepDates, ...metrics.derivedSweepDates]);
    state.cleanSweepDates = Array.from(sweepSet).sort();
    const sweepCount = state.cleanSweepDates.length;

    for (const badge of MILESTONE_CATALOG) {
      if (state.unlocked[badge.id]) continue;
      const val = _categoryValue(badge.category, metrics, sweepCount);
      if (val >= badge.target) {
        const earnedDate =
          badge.category === 'sweep' && state.cleanSweepDates[badge.target - 1]
            ? state.cleanSweepDates[badge.target - 1]
            : metrics.latestPlayDate || today;
        state.unlocked[badge.id] = { unlockedAt: earnedDate, backfilled: true };
      }
    }
    state.backfilledAt = new Date().toISOString();
    return saveMilestonesState(state);
  }

  function evaluateMilestonesAfterPlay(referenceDate, opts = {}) {
    const isYesterdayRepairArchive = Boolean(opts?.repairedYesterday);
    if (
      (opts?.archiveMode && !isYesterdayRepairArchive) ||
      opts?.isPersistentPack ||
      opts?.passAndPlay ||
      _isPassAndPlayUrl() ||
      isPassAndPlayActive()
    ) {
      return [];
    }
    const today =
      typeof referenceDate === 'string' && _MS_UTC_DATE_RE.test(referenceDate)
        ? referenceDate
        : todayStr();
    const hadStored = Boolean(_readRawStoredState()?.backfilledAt);
    const metrics = computeMilestoneMetrics(today);
    if (isYesterdayRepairArchive && !hadStored) {
      const preBest = opts?.preSaveRecord
        ? computeMilestoneMetrics(today, { preSaveRecord: opts.preSaveRecord }).bestArcadeStreak
        : 0;
      const hasNewStreakMilestone = MILESTONE_CATALOG.some(
        (badge) =>
          badge.category === 'streak' &&
          metrics.bestArcadeStreak >= badge.target &&
          preBest < badge.target
      );
      if (!hasNewStreakMilestone) return [];
    }
    const state = hadStored ? getMilestonesState() : ensureMilestonesBackfilled(today, opts);

    const sweepSet = new Set([...state.cleanSweepDates, ...metrics.derivedSweepDates]);
    const sweepDates = Array.from(sweepSet).sort();
    const sweepChanged = sweepDates.length !== state.cleanSweepDates.length;
    state.cleanSweepDates = sweepDates;
    const sweepCount = sweepDates.length;

    const newlyUnlocked = [];
    for (const badge of MILESTONE_CATALOG) {
      if (state.unlocked[badge.id]) continue;
      if (isYesterdayRepairArchive && badge.category !== 'streak') continue;
      const val = _categoryValue(badge.category, metrics, sweepCount);
      if (val >= badge.target) {
        state.unlocked[badge.id] = { unlockedAt: today };
        newlyUnlocked.push({
          ...badge,
          unlockedAt: today,
          current: val,
          cleanSweepCount: sweepCount,
        });
      }
    }

    if (newlyUnlocked.length > 0 || sweepChanged) {
      saveMilestonesState(state);
    }

    if (newlyUnlocked.length > 0) {
      newlyUnlocked.sort((a, b) => b.priority - a.priority);
      _lastMilestoneUnlocks = newlyUnlocked.map((b) => ({ ...b }));
      const totalUnlocked = Object.keys(state.unlocked).length;
      const gameId = opts?.preSaveRecord?.gameId;
      for (const badge of newlyUnlocked) {
        trackEvent('milestone_unlocked', {
          ...(gameId ? { gameId } : {}),
          target: badge.id,
          total_count: totalUnlocked,
          extraDetails: `category: ${badge.category}`,
        });
      }
    }
    return newlyUnlocked;
  }

  function getLastMilestoneUnlocks() {
    return _lastMilestoneUnlocks.map((b) => ({ ...b }));
  }

  function consumeLastMilestoneUnlocks() {
    const out = _lastMilestoneUnlocks.map((b) => ({ ...b }));
    _lastMilestoneUnlocks = [];
    return out;
  }

  function resetMilestoneRuntimeStateForTest() {
    _lastMilestoneUnlocks = [];
  }

  const _MONTHS_EN = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const _MONTHS_ES = [
    'Ene',
    'Feb',
    'Mar',
    'Abr',
    'May',
    'Jun',
    'Jul',
    'Ago',
    'Sep',
    'Oct',
    'Nov',
    'Dic',
  ];

  const _MONTHS_PT = [
    'Jan',
    'Fev',
    'Mar',
    'Abr',
    'Mai',
    'Jun',
    'Jul',
    'Ago',
    'Set',
    'Out',
    'Nov',
    'Dez',
  ];

  function formatMilestoneDate(dateStr, langOrIsEs) {
    if (typeof dateStr !== 'string' || !_MS_UTC_DATE_RE.test(dateStr)) return '';
    const m = Number(dateStr.slice(5, 7)) - 1;
    const d = Number(dateStr.slice(8, 10));
    const lang =
      typeof langOrIsEs === 'boolean' ? (langOrIsEs ? 'es' : 'en') : getLocale(langOrIsEs);
    const months = lang === 'pt' ? _MONTHS_PT : lang === 'es' ? _MONTHS_ES : _MONTHS_EN;
    return lang === 'en' ? `${months[m] || ''} ${d}` : `${d} ${months[m] || ''}`;
  }

  function getMilestoneCopy(badge, opts = {}) {
    const lang = getLocale(opts.lang);
    const pick = (en, es, pt) => (lang === 'pt' ? pt : lang === 'es' ? es : en);
    const def = badge.target == null ? MILESTONE_CATALOG.find((d) => d.id === badge.id) : null;
    const t = badge.target ?? badge.threshold ?? badge.tier ?? def?.target;
    const sweepCount = opts.cleanSweepCount ?? badge.cleanSweepCount ?? 0;

    if (badge.category === 'streak') {
      return {
        title: uiT('m_s', { count: t }, `${t}-Day Streak`),
        criteria: pick(`${t} consecutive days`, `${t} días seguidos`, `${t} dias seguidos`),
        unit: pick('days', 'días', 'dias'),
      };
    }
    if (badge.category === 'wins') {
      return {
        title: uiT('m_w', { count: t }, `${t} Wins`),
        criteria: pick(`${t} daily wins`, `${t} victorias diarias`, `${t} vitórias diárias`),
        unit: pick('wins', 'victorias', 'vitórias'),
      };
    }
    const modeCount = getActiveDailyGameCount() || _MS_DAILY_GAME_IDS.length || 14;
    if (badge.category === 'sweep') {
      const title =
        t === 1 ? uiT('m_sw', 'Clean Sweep') : uiT('m_swn', { count: t }, `Clean Sweep ×${t}`);
      const baseDesc =
        t === 1
          ? pick(
              `All ${modeCount} modes in 1 day`,
              `Los ${modeCount} modos en 1 día`,
              `Todos os ${modeCount} modos em 1 dia`
            )
          : pick(
              `All ${modeCount} modes on ${t} days`,
              `Los ${modeCount} modos en ${t} días`,
              `Todos os ${modeCount} modos em ${t} dias`
            );
      const criteria = t === 1 && sweepCount > 1 ? `${baseDesc} · ${sweepCount}x` : baseDesc;
      return {
        title,
        criteria,
        unit: pick('sweeps', 'plenos', 'gabaritos'),
      };
    }
    if (badge.category === 'precision') {
      return {
        title: uiT('m_p', { count: t }, `Precision ×${t}`),
        criteria: pick(
          `${t} perfect or 1-clue wins`,
          `${t} perfectos o en 1 pista`,
          `${t} perfeitos ou em 1 dica`
        ),
        unit: pick('perfect', 'perfectos', 'perfeitos'),
      };
    }
    return {
      title: uiT('m_ex', 'Mode Explorer'),
      criteria: pick(
        `Won all ${modeCount} daily modes`,
        `Ganaste los ${modeCount} modos diarios`,
        `Venceu todos os ${modeCount} modos diários`
      ),
      unit: pick('modes', 'modos', 'modos'),
    };
  }

  function getTrophyShelfData(opts = {}) {
    const lang = getLocale(opts.lang);
    const state = ensureMilestonesBackfilled(opts.referenceDate);
    const metrics = computeMilestoneMetrics(opts.referenceDate);
    const sweepCount = state.cleanSweepDates.length;

    const unlockedCards = [];
    const nextLockedCards = [];
    const allBadges = [];

    for (const cat of _MS_CATEGORIES) {
      const catBadges = MILESTONE_CATALOG.filter((b) => b.category === cat);
      let addedLockedForCat = false;
      for (const badge of catBadges) {
        const record = state.unlocked[badge.id];
        const current = _categoryValue(cat, metrics, sweepCount);
        const copy = getMilestoneCopy(badge, {
          lang,
          cleanSweepCount: sweepCount,
        });
        const percent = Math.min(
          100,
          Math.round((Math.min(current, badge.target) / badge.target) * 100)
        );
        const item = {
          ...badge,
          unlocked: Boolean(record),
          unlockedAt: record?.unlockedAt || null,
          earnedLabel: record
            ? uiT(
                'm_er',
                { date: formatMilestoneDate(record.unlockedAt, lang) },
                `Earned ${formatMilestoneDate(record.unlockedAt, lang)}`
              )
            : '',
          title: copy.title,
          criteria: copy.criteria,
          unit: copy.unit,
          current: Math.min(current, badge.target),
          rawCurrent: current,
          percent,
          progressLabel: `${Math.min(current, badge.target)} / ${badge.target} ${copy.unit}`,
          cleanSweepCount: sweepCount,
        };
        allBadges.push(item);
        if (record) {
          unlockedCards.push(item);
        } else if (!addedLockedForCat) {
          nextLockedCards.push(item);
          addedLockedForCat = true;
        }
      }
    }

    // Show highest unlocked tier per category first, then other unlocked badges, then next locked tiers
    unlockedCards.sort((a, b) => b.priority - a.priority);
    const shelfCards = [...unlockedCards, ...nextLockedCards];

    return {
      unlockedCount: unlockedCards.length,
      totalCount: MILESTONE_CATALOG.length,
      cleanSweepCount: sweepCount,
      cleanSweepDates: state.cleanSweepDates,
      metrics,
      unlockedCards,
      nextLockedCards,
      shelfCards,
      allBadges,
    };
  }

  let _milestoneRendererPromise = null;
  function _loadMilestoneRenderer() {
    if (
      typeof globalThis !== 'undefined' &&
      globalThis.FootyScorecardImage?.renderMilestoneCardCanvas
    ) {
      return Promise.resolve(globalThis.FootyScorecardImage);
    }
    return (_milestoneRendererPromise ??= import('./scorecard-image.js').catch((err) => {
      _milestoneRendererPromise = null;
      throw err;
    }));
  }

  async function shareMilestoneCard(badgeOrId, opts = {}) {
    const lang = getLocale(opts.lang);
    const shelf = getTrophyShelfData({ lang });
    const badgeId = typeof badgeOrId === 'string' ? badgeOrId : badgeOrId?.id;
    const resolved =
      shelf.allBadges.find((b) => b.id === badgeId) ||
      (_msIsPlainObj(badgeOrId) ? badgeOrId : null);
    if (!resolved) return { method: 'error', reason: 'not_found' };

    const copy = getMilestoneCopy(resolved, { lang, cleanSweepCount: shelf.cleanSweepCount });
    const cardData = {
      id: resolved.id,
      category: resolved.category,
      icon: resolved.icon,
      accent: resolved.accent,
      title: resolved.title || copy.title,
      criteria: resolved.criteria || copy.criteria,
      earnedLabel:
        resolved.earnedLabel ||
        (resolved.unlockedAt
          ? uiT(
              'm_er',
              { date: formatMilestoneDate(resolved.unlockedAt, lang) },
              `Earned ${formatMilestoneDate(resolved.unlockedAt, lang)}`
            )
          : ''),
      unlockedCount: shelf.unlockedCount,
      totalCount: shelf.totalCount,
      cleanSweepCount: shelf.cleanSweepCount,
      totalDailyModes: getActiveDailyGameCount(),
      lang,
      displayPrefs: opts.displayPrefs || getDisplayPrefs(),
    };

    try {
      const renderer =
        typeof opts.loadRenderer === 'function'
          ? await opts.loadRenderer()
          : await _loadMilestoneRenderer();
      const baseUrl = `https://playmaker.best${getLocalePrefix(lang)}/`;
      const shareUrl = `${baseUrl}?utm_source=milestone_badge&utm_medium=social_share&utm_campaign=${encodeURIComponent(resolved.id)}`;
      const shareText = `🏆 ${
        lang === 'pt'
          ? `Desbloqueei "${cardData.title}" no Playmaker! (${cardData.unlockedCount}/${cardData.totalCount} conquistas)`
          : lang === 'es'
            ? `¡Desbloqueé "${cardData.title}" en Playmaker! (${cardData.unlockedCount}/${cardData.totalCount} logros)`
            : `I unlocked "${cardData.title}" on Playmaker! (${cardData.unlockedCount}/${cardData.totalCount} badges)`
      }\n${shareUrl}`;
      const result = await renderer.renderAndShareMilestoneCard(cardData, {
        filename: `playmaker-badge-${resolved.id}.png`,
        title: `Playmaker · ${cardData.title}`,
        text: shareText,
        canvasFactory: opts.canvasFactory,
        navigatorObj: opts.navigatorObj,
        FileCtor: opts.FileCtor,
        downloadImpl: opts.downloadImpl,
      });
      const shareSurface = opts.shareSurface || 'trophy_shelf';
      const baseTelemetry = {
        target: resolved.id,
        extraDetails: `category: ${resolved.category}`,
        share_surface: shareSurface,
        locale: lang,
      };
      if (result.method === 'cancelled') {
        trackEvent('native_share_cancelled', {
          ...baseTelemetry,
          method: 'cancelled',
        });
      } else if (result.method === 'web_share_image' || result.downloaded !== false) {
        if (result.method !== 'web_share_image') {
          toast(uiT('img_ok', 'PNG saved!'), 'success');
        }
        trackEvent('milestone_badge_share', {
          ...baseTelemetry,
          method: result.method || 'image_download',
        });
      } else {
        toast(uiT('img_err', 'PNG error.'), 'error');
        trackEvent('image_download_failed', {
          ...baseTelemetry,
          method: result.method || 'image_download',
          outcome_reason: 'download_unavailable',
        });
      }
      return result;
    } catch (err) {
      const outcome_reason =
        String(err?.name || 'unknown_error')
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 48) || 'unknown_error';
      toast(uiT('img_err', 'PNG error.'), 'error');
      trackEvent('image_error', {
        target: resolved.id,
        extraDetails: `category: ${resolved.category}`,
        method: 'image_error',
        outcome_reason,
        share_surface: opts.shareSurface || 'trophy_shelf',
        locale: lang,
      });
      return { method: 'error', error: err };
    }
  }

  runtimeState._st = Object.assign(runtimeState._st || {}, {
    m: {
      e: evaluateMilestonesAfterPlay,
      b: ensureMilestonesBackfilled,
    },
  });

  // ── Module: src/footy-ui/js/consent-ui.js ──
  // Secondary GDPR Cookie Consent Banner UI — loaded lazily when banner is shown

  const ICON_COOKIE =
    'M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5M9 9h0m7 6h0m-4-3h0m-3 4h0';
  const BANNER_ID = 'fa-cookie-consent-banner';

  function _setMetrics(h, open) {
    if (typeof document === 'undefined') return;
    document.documentElement?.style?.setProperty?.('--fa-consent-height', `${h}px`);
    document.body?.classList?.[open ? 'add' : 'remove']?.('fa-consent-open');
  }

  function _syncBannerMetrics(ctx, banner) {
    if (!banner || typeof document === 'undefined') return;
    const rect = banner.getBoundingClientRect?.();
    const heightPx = Math.ceil(
      rect?.height > 0
        ? typeof window !== 'undefined' && window.innerHeight > 0 && typeof rect.top === 'number'
          ? Math.max(rect.height, window.innerHeight - rect.top)
          : rect.height
        : Math.max(0, banner.offsetHeight || 0)
    );
    _setMetrics(heightPx, true);
  }

  function _clearBannerMetrics(ctx) {
    _setMetrics(0, false);
    if (ctx._resizeHandler && typeof window !== 'undefined') {
      window.removeEventListener?.('resize', ctx._resizeHandler);
      ctx._resizeHandler = null;
    }
    if (ctx._focusInHandler && typeof document !== 'undefined') {
      document.removeEventListener?.('focusin', ctx._focusInHandler);
      ctx._focusInHandler = null;
    }
  }

  function _focusNoScroll(el) {
    try {
      el.focus({ preventScroll: true });
    } catch (_) {
      el.focus();
    }
  }

  function _focusAndScrollBanner(banner, opts) {
    if (!banner || !opts?.focus) return;
    const ids = ['fa-consent-decline', 'fa-consent-accept', 'fa-consent-title'];
    const target =
      ids.map((id) => banner.querySelector?.(`#${id}`)).find(Boolean) || ids.map($id).find(Boolean);
    if (target?.focus) _focusNoScroll(target);
  }

  function _findDeferredCssLink() {
    if (typeof document === 'undefined' || !document.querySelector) return null;
    const el = document.querySelector(
      'link[rel="stylesheet"][href*="footy-ui-deferred"], link[rel="stylesheet"][href*="footy-lobby-deferred"]'
    );
    if (!el) return null;
    const href = String(el.href || el.getAttribute?.('href') || '');
    if (href && !/footy-(?:ui|lobby)-deferred/.test(href)) return null;
    if (!href && !el.getAttribute?.('media') && !('media' in el)) return null;
    return el;
  }

  function _isDeferredCssReady(link) {
    if (!link) return true;
    const media = String(link.media || link.getAttribute?.('media') || '')
      .trim()
      .toLowerCase();
    if (media && media !== 'all' && media !== 'screen') return false;
    return Boolean(link.sheet);
  }

  function _applyEmergencyInlineStyles(banner) {
    if (!banner?.style) return;
    banner.style.position = 'fixed';
    banner.style.inset = 'auto 0 0';
    banner.style.zIndex = '40';
    banner.style.width = '100%';
    banner.style.background = 'var(--fa-surface-elevated-bg, #ffffff)';
    banner.style.padding = '8px 12px';
    banner.style.boxSizing = 'border-box';
  }

  function _isGameplayInputTarget(el) {
    if (!el || typeof document === 'undefined') return false;
    if (el.id === 'guess-input' || el.id === 'submit-btn') return true;
    const guessPanel = $id('fa-guess-panel');
    if (guessPanel && (el === guessPanel || guessPanel.contains?.(el))) return true;
    return Boolean(el.closest?.('#fa-guess-panel'));
  }

  function _ensureGameplayInputClear(ctx, banner, targetEl) {
    if (
      !banner ||
      banner.hidden ||
      banner.classList?.contains?.('hidden') ||
      ctx?._isDialogOpen?.() ||
      typeof document === 'undefined' ||
      typeof window === 'undefined' ||
      typeof window.scrollBy !== 'function' ||
      !(window.innerHeight > 0)
    ) {
      return;
    }
    const target = targetEl || document.activeElement || null;
    if (!_isGameplayInputTarget(target)) return;

    const bannerRect = banner.getBoundingClientRect?.();
    if (!bannerRect || !(bannerRect.height > 0)) return;
    const restingHeight = Math.max(bannerRect.height, banner.offsetHeight || 0);
    const bannerTop = Math.min(bannerRect.top, window.innerHeight - restingHeight);
    const r = target.getBoundingClientRect?.();
    if (!r || !(r.height > 0) || r.bottom <= 0 || r.top >= window.innerHeight) return;

    const bannerBottom =
      typeof bannerRect.bottom === 'number' ? bannerRect.bottom : window.innerHeight;
    if (r.bottom <= bannerTop || r.top >= bannerBottom) return;

    if (
      typeof bannerRect.left === 'number' &&
      typeof bannerRect.right === 'number' &&
      typeof r.left === 'number' &&
      typeof r.right === 'number' &&
      (r.right <= bannerRect.left || r.left >= bannerRect.right)
    ) {
      return;
    }

    const needed = Math.ceil(r.bottom - bannerTop + 12);
    const maxSafe = Math.max(0, Math.floor(r.top - 76));
    const delta = Math.min(needed, maxSafe);
    if (delta <= 0) return;
    try {
      window.scrollBy({ top: delta, left: 0, behavior: 'instant' });
    } catch (_) {
      window.scrollBy(0, delta);
    }
  }

  function _bindBannerListeners(ctx) {
    if (typeof window !== 'undefined') {
      if (ctx._resizeHandler) window.removeEventListener?.('resize', ctx._resizeHandler);
      const onResize = () => {
        const liveBanner = $id(BANNER_ID);
        if (liveBanner && !liveBanner.hidden && !liveBanner.classList?.contains?.('hidden')) {
          _syncBannerMetrics(ctx, liveBanner);
          const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
          if (_isGameplayInputTarget(activeEl)) {
            _ensureGameplayInputClear(ctx, liveBanner, activeEl);
          }
        }
      };
      ctx._resizeHandler = onResize;
      window.addEventListener?.('resize', onResize);
    }
    if (typeof document !== 'undefined') {
      if (ctx._focusInHandler) document.removeEventListener?.('focusin', ctx._focusInHandler);
      const onFocusIn = (e) => {
        const target = e?.target || document.activeElement || null;
        if (!_isGameplayInputTarget(target)) return;
        const liveBanner = $id(BANNER_ID);
        if (liveBanner && !liveBanner.hidden && !liveBanner.classList?.contains?.('hidden')) {
          _ensureGameplayInputClear(ctx, liveBanner, target);
        }
      };
      ctx._focusInHandler = onFocusIn;
      document.addEventListener?.('focusin', onFocusIn);
    }
  }

  function _waitForDeferredCss(ctx, link, opts) {
    ctx._cssWaitCleanup?.();
    let settled = false;
    let pollTimer = null;
    const hasTimers = typeof setTimeout === 'function' && typeof clearTimeout === 'function';
    const cleanup = () => {
      settled = true;
      if (pollTimer && hasTimers) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      link.removeEventListener?.('load', onLoad);
      link.removeEventListener?.('error', onError);
      if (ctx._cssWaitCleanup === cleanup) ctx._cssWaitCleanup = null;
    };
    const tryMount = (fallbackInline = false) => {
      if (settled) return;
      cleanup();
      if (!opts.force && ctx.getConsent?.()) return;
      if (!opts.force && ctx._isDialogOpen?.()) {
        ctx._deferredShow = opts;
        return;
      }
      _mountConsentBanner(ctx, opts, fallbackInline);
    };
    const onLoad = () => {
      if (_isDeferredCssReady(link)) {
        tryMount(false);
      } else if (link.sheet && hasTimers) {
        // onload="this.media='all'" may run right after this listener
        setTimeout(() => {
          if (_isDeferredCssReady(link) || link.sheet) tryMount(false);
        }, 0);
      }
    };
    const onError = () => {
      if (opts.force) tryMount(true);
      else cleanup();
    };
    ctx._cssWaitCleanup = cleanup;
    link.addEventListener?.('load', onLoad, { once: true });
    link.addEventListener?.('error', onError, { once: true });
    if (hasTimers) {
      const poll = (attempt = 0) => {
        if (settled) return;
        if (_isDeferredCssReady(link)) {
          tryMount(false);
          return;
        }
        if (attempt >= 25) {
          if (opts.force) tryMount(true);
          else cleanup();
          return;
        }
        pollTimer = setTimeout(() => poll(attempt + 1), 100);
      };
      pollTimer = setTimeout(() => poll(0), 50);
    }
  }

  function _mountConsentBanner(ctx, opts, fallbackInline = false) {
    const existing = $id(BANNER_ID);
    if (existing) {
      if (ctx._hideTimer) {
        clearTimeout(ctx._hideTimer);
        ctx._hideTimer = null;
      }
      existing.hidden = false;
      existing.removeAttribute?.('hidden');
      existing.classList?.remove?.('hidden', 'fa-consent-deferred');
      existing.style.opacity = '';
      existing.style.transform = '';
      _syncBannerMetrics(ctx, existing);
      _bindBannerListeners(ctx);
      _focusAndScrollBanner(existing, opts);
      return;
    }

    const banner = $el('div');
    banner.id = BANNER_ID;
    banner.className = 'fa-consent-banner';
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-labelledby', 'fa-consent-title');
    if (fallbackInline) _applyEmergencyInlineStyles(banner);

    const prefix = getLocalePrefix();
    const link = (p, label) =>
      `<a href="${prefix}/${p}.html" class="text-accent underline hover:brightness-110 transition-colors">${label}</a>`;
    const btnCls =
      'fa-consent-btn rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer';

    banner.innerHTML =
      `<div class="fa-consent-content"><h2 id="fa-consent-title" tabindex="-1" class="sr-only">${uiT('cookie_consent_title', 'COOKIE PREFERENCES')}</h2>` +
      `<div class="fa-consent-copy">${faIconSvg(ICON_COOKIE, 20, 'text-accent fa-consent-icon select-none shrink-0')}` +
      `<p class="fa-consent-text">${uiT('cookie_consent_msg', '')} <span class="fa-consent-links">${link('privacy', uiT('cookie_privacy_link', 'Privacy'))} ` +
      `<span class="text-white/30" aria-hidden="true">&middot;</span> ` +
      `${link('terms', uiT('cookie_terms_link', 'Terms'))}</span></p></div>` +
      `<div class="fa-consent-actions"><button id="fa-consent-decline" type="button" class="${btnCls} bg-surface-container-high border border-white/10 hover:border-white/20 text-on-surface-variant hover:text-white">${uiT('cookie_consent_decline', 'DECLINE')}</button>` +
      `<button id="fa-consent-accept" type="button" class="${btnCls} bg-accent text-black hover:brightness-110 active:scale-95 shadow-lg shadow-accent/20">${uiT('cookie_consent_accept', 'ACCEPT')}</button></div></div>`;

    document.body?.appendChild?.(banner);

    _syncBannerMetrics(ctx, banner);
    const syncMetrics = () => {
      const liveBanner = $id(BANNER_ID);
      if (liveBanner && !liveBanner.hidden && !liveBanner.classList?.contains?.('hidden')) {
        _syncBannerMetrics(ctx, liveBanner);
      }
    };
    banner.addEventListener?.(
      'animationend',
      () => {
        if (
          !ctx._hideTimer &&
          $id(BANNER_ID) === banner &&
          !banner.hidden &&
          !banner.classList?.contains?.('hidden')
        ) {
          _syncBannerMetrics(ctx, banner);
        }
      },
      { once: true }
    );
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame?.(syncMetrics);
    }
    _bindBannerListeners(ctx);

    $id('fa-consent-accept')?.addEventListener('click', () => ctx.setConsent('granted'));
    $id('fa-consent-decline')?.addEventListener('click', () => ctx.setConsent('denied'));

    _focusAndScrollBanner(banner, opts);
  }

  function showConsentBanner(ctx, options = {}) {
    const opts = options || {};
    if (!opts.force && ctx?._isDialogOpen?.()) {
      ctx._deferredShow = opts;
      suspendConsentBanner(ctx);
      return;
    }

    const deferredLink = _findDeferredCssLink();
    if (deferredLink && !_isDeferredCssReady(deferredLink)) {
      _waitForDeferredCss(ctx, deferredLink, opts);
      return;
    }

    _mountConsentBanner(ctx, opts, false);
  }

  function suspendConsentBanner(ctx) {
    const el = $id(BANNER_ID);
    if (!el || el.classList?.contains?.('fa-consent-deferred')) return false;
    if (ctx._hideTimer) {
      clearTimeout(ctx._hideTimer);
      ctx._hideTimer = null;
    }
    el.hidden = true;
    el.setAttribute?.('hidden', '');
    el.classList?.add?.('hidden', 'fa-consent-deferred');
    _clearBannerMetrics(ctx);
    return true;
  }

  function resumeConsentBanner(ctx) {
    const el = $id(BANNER_ID);
    if (!el || !el.classList?.contains?.('fa-consent-deferred')) return false;
    if (ctx?._isDialogOpen?.() || ctx?.getConsent?.()) return false;
    el.hidden = false;
    el.removeAttribute?.('hidden');
    el.classList?.remove?.('hidden', 'fa-consent-deferred');
    el.style.opacity = '';
    el.style.transform = '';
    _syncBannerMetrics(ctx, el);
    _bindBannerListeners(ctx);
    return true;
  }

  function cleanupSuspendedBanner(ctx) {
    const el = $id(BANNER_ID);
    if (!el || !el.classList?.contains?.('fa-consent-deferred')) return false;
    _clearBannerMetrics(ctx);
    el.remove?.();
    return true;
  }

  function hideConsentBanner(ctx) {
    const el = $id(BANNER_ID);
    const triggerEl = ctx._lastTriggerEl;
    ctx._lastTriggerEl = null;
    ctx._cssWaitCleanup?.();
    ctx._cssWaitCleanup = null;
    _clearBannerMetrics(ctx);

    if (el) {
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      if (triggerEl && triggerEl.isConnected !== false && triggerEl.focus) {
        try {
          triggerEl.focus();
        } catch (e) {}
      } else if (activeEl && (activeEl === el || el.contains?.(activeEl))) {
        const mainEl = document.querySelector?.('main');
        if (mainEl?.focus) {
          if (mainEl.hasAttribute && !mainEl.hasAttribute('tabindex')) {
            mainEl.setAttribute('tabindex', '-1');
          }
          _focusNoScroll(mainEl);
        }
      }

      el.style.opacity = '0';
      el.style.transform = 'translateY(16px)';
      if (ctx._hideTimer) clearTimeout(ctx._hideTimer);
      ctx._hideTimer = setTimeout(() => {
        ctx._hideTimer = null;
        el.remove?.();
        try {
          const t = 'footy:dialog-change';
          window?.dispatchEvent?.(
            typeof CustomEvent === 'function' ? new CustomEvent(t) : { type: t }
          );
        } catch (_) {}
      }, 200);
    }
  }

  const consentUi = {
    showBanner: showConsentBanner,
    hideBanner: hideConsentBanner,
    suspendBanner: suspendConsentBanner,
    resumeBanner: resumeConsentBanner,
    cleanupSuspendedBanner,
  };

  runtimeState._consentUi = consentUi;

  // ── Module: src/footy-ui/js/mixpanel.js ──
  // Lazy-loaded Mixpanel Analytics & Session Replay bridge (EU data residency)

  const MP_TOKEN = '07822ab42facd43a603781563a60cd68';
  const MP_API_HOST = 'https://api-eu.mixpanel.com';
  const MP_CDN_URL = 'https://cdn.mxpnl.com/libs/mixpanel-2-latest.min.js';
  const MP_RECORD_SESSIONS_PERCENT = 10;
  const MP_QUEUE_MAX = 100;
  const MP_IDLE_TIMEOUT_MS = 3000;
  const MP_INTERACTION_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
  const MP_GAME_ROUTE_RE = /^(?:\/[a-z]{2})?\/games\/[^/]+\.html$/i;
  const MP_STUB_METHODS = [
    'track',
    'identify',
    'alias',
    'register',
    'register_once',
    'unregister',
    'opt_in_tracking',
    'opt_out_tracking',
    'has_opted_in_tracking',
    'has_opted_out_tracking',
    'clear_opt_in_out_tracking',
    'start_session_recording',
    'stop_session_recording',
    'reset',
  ];

  let _mpInitialized = false;
  let _mpScriptInjected = false;
  let _mpScriptScheduled = false;
  let _mpOptedOut = false;
  let _mpFailed = false;
  let _mpIdleId = null;
  let _mpTimeoutId = null;
  let _mpFlushHandler = null;

  function _mpWin() {
    return typeof window < 'u' ? window : null;
  }

  function _mpDoc() {
    return typeof document < 'u' ? document : null;
  }

  function _mpIsOffline() {
    return typeof navigator < 'u' && navigator?.onLine === false;
  }

  function _mpIsGameRoute(pathname) {
    const path = typeof pathname === 'string' ? pathname : _mpWin()?.location?.pathname || '';
    return MP_GAME_ROUTE_RE.test(path);
  }

  function buildMixpanelConfig(pathname) {
    return {
      api_host: MP_API_HOST,
      persistence: 'localStorage',
      track_pageview: false,
      record_sessions_percent: MP_RECORD_SESSIONS_PERCENT,
      record_heatmap_data: _mpIsGameRoute(pathname),
      record_mask_text_selector: '[data-mp-mask], .mp-mask, #contact-form, #report-bug-form',
      record_block_selector: '[data-mp-block], .mp-block',
      record_collect_fonts: false,
    };
  }

  function _mpEnsureStub(win) {
    if (win.mixpanel) return win.mixpanel;
    const stub = [];
    stub._i = [];
    stub.__SV = 1.2;
    stub.people = [];
    stub.toString = (short) => (short ? 'mixpanel' : 'mixpanel (stub)');
    stub.init = (token, config, name) => {
      stub._i.push([token, config, name]);
    };
    for (const method of MP_STUB_METHODS) {
      stub[method] = (...args) => {
        if (!_mpFailed && stub.length < MP_QUEUE_MAX) {
          stub.push([method, ...args]);
        }
      };
    }
    win.mixpanel = stub;
    return stub;
  }

  function _mpCancelScheduledInjection() {
    const win = _mpWin();
    if (_mpIdleId !== null) {
      if (typeof win?.cancelIdleCallback === 'function') win.cancelIdleCallback(_mpIdleId);
      _mpIdleId = null;
    }
    if (_mpTimeoutId !== null) {
      if (typeof win?.clearTimeout === 'function') win.clearTimeout(_mpTimeoutId);
      else if (typeof clearTimeout === 'function') clearTimeout(_mpTimeoutId);
      _mpTimeoutId = null;
    }
    if (_mpFlushHandler && win?.removeEventListener) {
      for (const ev of MP_INTERACTION_EVENTS) {
        win.removeEventListener(ev, _mpFlushHandler, { passive: true });
      }
    }
    _mpFlushHandler = null;
    _mpScriptScheduled = false;
  }

  function _mpInjectScript(doc) {
    _mpCancelScheduledInjection();
    if (_mpScriptInjected || _mpFailed || _mpOptedOut || _mpIsOffline() || !doc?.createElement)
      return;
    try {
      const existing = doc.querySelector?.(`script[src="${MP_CDN_URL}"]`);
      if (existing) {
        _mpScriptInjected = true;
        return;
      }
      const script = doc.createElement('script');
      script.async = true;
      script.src = MP_CDN_URL;
      script.onerror = () => {
        _mpFailed = true;
      };
      (doc.head || doc.body || doc.documentElement)?.appendChild?.(script);
      _mpScriptInjected = true;
    } catch (_) {
      _mpFailed = true;
    }
  }

  function _mpScheduleScriptInjection() {
    if (_mpScriptInjected || _mpScriptScheduled || _mpFailed || _mpOptedOut || _mpIsOffline())
      return;
    const win = _mpWin();
    const doc = _mpDoc();
    if (!win || !doc?.createElement) return;
    _mpScriptScheduled = true;
    const flush = () => {
      _mpInjectScript(_mpDoc());
    };
    _mpFlushHandler = flush;
    if (win.addEventListener) {
      for (const ev of MP_INTERACTION_EVENTS) {
        win.addEventListener(ev, flush, { passive: true, once: true });
      }
    }
    if (typeof win.requestIdleCallback === 'function') {
      _mpIdleId = win.requestIdleCallback(flush, { timeout: MP_IDLE_TIMEOUT_MS });
    } else if (typeof win.setTimeout === 'function') {
      _mpTimeoutId = win.setTimeout(flush, MP_IDLE_TIMEOUT_MS);
    } else if (typeof setTimeout === 'function') {
      _mpTimeoutId = setTimeout(flush, MP_IDLE_TIMEOUT_MS);
    }
  }

  function flushMixpanelScript() {
    if (_mpInitialized) _mpInjectScript(_mpDoc());
  }

  function _mpEnsureInitialized() {
    const win = _mpWin();
    if (!win || _mpFailed) return null;
    const mp = _mpEnsureStub(win);
    if (!_mpInitialized) {
      _mpInitialized = true;
      _mpOptedOut = false;
      try {
        mp.init?.(MP_TOKEN, buildMixpanelConfig());
      } catch (_) {
        _mpFailed = true;
        return null;
      }
    }
    _mpScheduleScriptInjection();
    return mp;
  }

  function syncMixpanelConsentImpl(status) {
    const win = _mpWin();
    if (!win) return;
    if (status === 'granted') {
      const wasInit = _mpInitialized;
      const wasOptedOut = _mpOptedOut;
      _mpOptedOut = false;
      const mp = _mpEnsureInitialized();
      if (!mp) return;
      if (wasInit && wasOptedOut) {
        try {
          if (Array.isArray(mp) && Array.isArray(mp._i) && mp._i[0]?.[1]) {
            mp._i[0][1].opt_out_tracking_by_default = false;
            mp._i[0][1].record_sessions_percent = MP_RECORD_SESSIONS_PERCENT;
          }
          mp.opt_in_tracking?.();
        } catch (_) {}
      }
      return;
    }

    // Consent revoked / denied: cancel any pending injection and never initialize if not already initialized
    _mpCancelScheduledInjection();
    if (!_mpInitialized && !win.mixpanel) return;
    _mpOptedOut = true;
    const mp = win.mixpanel;
    if (!mp) return;
    try {
      if (Array.isArray(mp)) {
        mp.length = 0;
        if (Array.isArray(mp._i) && mp._i[0]?.[1]) {
          mp._i[0][1].opt_out_tracking_by_default = true;
          mp._i[0][1].record_sessions_percent = 0;
        }
      }
      mp.stop_session_recording?.();
      mp.opt_out_tracking?.();
      mp.reset?.();
    } catch (_) {}
  }

  function trackMixpanelEventImpl(eventName, props) {
    if (!eventName || _mpOptedOut || _mpFailed) return;
    const win = _mpWin();
    if (!win || win.FootyConsent?.getConsent?.() !== 'granted') return;
    const mp = _mpEnsureInitialized();
    if (!mp || typeof mp.track !== 'function') return;
    try {
      const clean = {};
      if (props && typeof props === 'object') {
        for (const [k, v] of Object.entries(props)) {
          if (v !== undefined && k !== 'transport_type') clean[k] = v;
        }
      }
      mp.track(eventName, clean);
    } catch (_) {}
  }

  function mixpanelBridge(a, b) {
    if (a === '_flush') return flushMixpanelScript();
    return b === undefined ? syncMixpanelConsentImpl(a) : trackMixpanelEventImpl(a, b);
  }
  const mp = mixpanelBridge;

  // ── Module: src/footy-ui/js/consent.js ──
  // GDPR Cookie Consent & Google Consent Mode v2

  // ────────────────────────────────────────────────────────
  // 10. GDPR Cookie Consent & Google Consent Mode v2
  // ────────────────────────────────────────────────────────
  function updateGtagConsent(status) {
    W()?.gtag?.('consent', 'update', {
      ad_storage: status,
      ad_user_data: status,
      ad_personalization: status,
      analytics_storage: status,
    });
    syncMixpanelConsent(status);
  }

  const FootyConsent = {
    STORAGE_KEY: 'playmaker_cookie_consent',
    LEGACY_KEY: 'footy_consent',

    getConsent() {
      return safeTry(() => {
        const s = localStorage,
          stored = s.getItem(this.STORAGE_KEY);
        if (stored === 'granted' || stored === 'denied') return stored;
        const legacy = s.getItem(this.LEGACY_KEY);
        if (legacy === 'accepted' || legacy === 'declined') {
          const mapped = legacy === 'accepted' ? 'granted' : 'denied';
          s.setItem(this.STORAGE_KEY, mapped);
          return mapped;
        }
        return null;
      }, null);
    },

    setConsent(status) {
      const isGranted = status === 'granted',
        normalized = isGranted ? 'granted' : 'denied';
      safeTry(() => {
        const s = localStorage;
        s.setItem(this.STORAGE_KEY, normalized);
        s.setItem(this.LEGACY_KEY, isGranted ? 'accepted' : 'declined');
        if (!isGranted) s.removeItem('footy_visitor_id');
      });
      hasPwaAutoPromptEligibility();

      if (!isGranted) {
        safeTry(() => sessionStorage.removeItem('footy_session_id'));
        clearAttributionStorage();
        clearPreConsentEvents();
        clearAnalyticsBatchQueue();
        replayOfflineTelemetryQueue();
      }

      updateGtagConsent(normalized);

      if (isGranted) {
        withBatchHold(() => {
          flushPreConsentEvents();
          replayOfflineTelemetryQueue();
          if (
            !runtimeState.hasTrackedPageView &&
            !isLeagueLoadInFlight(getActiveGameMetadata().gameId)
          ) {
            trackEvent('page_view');
          }
          trackEvent('cookie_consent_decision', { consent_status: normalized });
        });
      }

      this._deferredShow = null;
      this.hideBanner();

      if (typeof FootyI18n < 'u') toast(_tKey('toast_consent_saved', ''), 'success');
    },

    _isDialogOpen() {
      return !!(runtimeState._footyDialog?.isOpen?.() || W()?.FootyUI?.FootyDialog?.isOpen?.());
    },

    _ensureDialogListener() {
      const win = W();
      if (!win?.addEventListener || this._dialogListenerWin === win) return;
      this._dialogListenerWin = win;
      win.addEventListener('footy:dialog-change', this._onDialogChange);
    },

    _onDialogChange() {
      const fc = FootyConsent,
        ui = runtimeState._consentUi;
      if (fc._isDialogOpen()) {
        if (ui?.suspendBanner?.(fc) && !fc.getConsent() && !fc._deferredShow) fc._deferredShow = {};
        return;
      }
      if (fc._deferredShow) {
        const opts = fc._deferredShow;
        fc._deferredShow = null;
        if (!fc.getConsent() || opts.force) return fc.showBanner(opts);
      }
      ui?.[fc.getConsent() ? 'cleanupSuspendedBanner' : 'resumeBanner']?.(fc);
    },

    showBanner(opts = {}) {
      opts ||= {};
      this._ensureDialogListener();
      const ui = runtimeState._consentUi;
      if (!opts.force && this._isDialogOpen()) {
        this._deferredShow = opts;
        return ui?.suspendBanner?.(this);
      }
      this._deferredShow = null;
      if (ui) return ui.showBanner(this, opts);
      return runtimeState._loadConsentUi?.().then(
        (m) => m?.showConsentBanner?.(this, opts),
        () => {}
      );
    },

    hideBanner() {
      this._deferredShow = null;
      this._cssWaitCleanup?.();
      this._cssWaitCleanup = null;
      runtimeState._consentUi?.hideBanner(this);
    },

    bindSettingsTriggers() {
      D()
        ?.querySelectorAll('[data-action="open-cookie-settings"]')
        .forEach((btn) => {
          btn.removeEventListener('click', this._onTriggerClick);
          btn.addEventListener('click', this._onTriggerClick);
        });
    },

    _onTriggerClick(e) {
      e?.preventDefault?.();
      FootyConsent._lastTriggerEl = e?.currentTarget || D()?.activeElement || null;
      FootyConsent.showBanner({ focus: true, scrollIntoView: true, force: true });
    },
  };

  function initAnalyticsAndConsent() {
    bindAnalyticsFlushListeners();
    const consent = FootyConsent.getConsent();
    if (consent !== 'denied') captureLandingAttribution();
    if (!consent) FootyConsent.showBanner();
    else {
      updateGtagConsent(consent);
      replayOfflineTelemetryQueue();
    }
    FootyConsent.bindSettingsTriggers();

    const win = W();
    if (win) {
      win.addEventListener?.('online', replayOfflineTelemetryQueue);
      const logErr = (description, fatal) =>
        FootyConsent.getConsent() === 'granted' &&
        win.gtag?.('event', 'exception', { description, fatal });
      win.addEventListener('error', (e) =>
        logErr(`${e.message} at ${e.filename}:${e.lineno}`, true)
      );
      win.addEventListener('unhandledrejection', (e) =>
        logErr(`Unhandled Promise: ${e.reason?.message || e.reason || 'unknown'}`, false)
      );
    }
  }

  // ── Module: src/footy-ui/js/analytics.js ──
  // Attribution, visitor/session tracking, analytics events, puzzle overrides, and language switcher

  const csv = (s) => s.split(',');
  const kv = (s) => Object.fromEntries(csv(s).map((p) => p.split(':')));
  const isAnalyticsFn = (v) => typeof v === 'function';
  const isAStr = (v) => typeof v === 'string';
  const nonEmptyStr = (v) => isAStr(v) && v;
  const isNum = (v) => typeof v === 'number';
  const isAObj = (v) => !!v && typeof v === 'object';
  const attr = (el, n) => el?.getAttribute?.(n) ?? null;
  const stripQH = (s) => s.split(/[?#]/)[0];
  const toSnake = (s) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
  const safeTry = (fn, fb) => {
    try {
      return fn();
    } catch (_) {
      return fb;
    }
  };
  const ATTR_FIELDS = csv('urlSource,utmMedium,utmCampaign,utmContent,utmTerm');
  const ATTR_KEYS = ATTR_FIELDS.map((k) => `fa_${toSnake(k)}`);
  const ATTR_EXP_KEY = 'fa_attr_expires_at';

  const W = () => (typeof window < 'u' ? window : null);
  const D = () => (typeof document < 'u' ? document : null);
  const SS = () => (typeof sessionStorage < 'u' ? sessionStorage : null);
  const LS = () => (typeof localStorage < 'u' ? localStorage : null);

  const getConsent = () => FootyConsent.getConsent();
  const isGranted = () => getConsent() === 'granted';
  const parseJson = (s, fb = null) => (s ? safeTry(() => JSON.parse(s), fb) : fb);
  const withSt = (getS, fn, fb = '') => safeTry(() => fn(getS()), fb);
  const withLS = (fn, fb = null) => withSt(LS, fn, fb);
  const ls = (m, ...a) => withLS((s) => s[m](...a));
  const putSt = (s, k, v) => (v ? s.setItem(k, v) : s.removeItem(k));
  const getSess = (k) => withSt(SS, (s) => s.getItem(k) || '');
  const clearSt = (s) => [...ATTR_KEYS, ATTR_EXP_KEY].forEach((k) => s.removeItem(k));
  const clearAttributionStorage = () => [SS, LS].forEach((g) => withSt(g, clearSt));

  const PROD_HOST_RE = /^(?:www\.)?playmaker\.best$/;

  function resolveReferrerSource() {
    const ref = trimLow(D()?.referrer),
      win = W();
    if (!ref) return '';
    const currentHost = trimLow(win?.location?.hostname),
      refHost = safeTry(() => trimLow(new URL(ref).hostname), '');
    if (
      refHost
        ? refHost === currentHost || PROD_HOST_RE.test(refHost)
        : currentHost && ref.startsWith(win.location.origin)
    )
      return '';

    for (const entry of 'google:~.|instagram:$,instagr.am|tiktok:$|youtube:$,youtu.be|twitter:$,t.co,x.com|facebook:$,fb.com,fb.me|threads:~.net|whatsapp:~,wa.me|reddit:$,redd.it|linkedin:$,lnkd.in|telegram:~.org,t.me|discord:$,discord.gg|bing:$|yahoo:~.co|duckduckgo:$|pinterest:$,pin.it'.split(
      '|'
    )) {
      const [src, pats] = entry.split(':');
      if (
        csv(pats).some(
          (p) => (
            (p = p === '$' ? `${src}.com` : p.replace('~', src)),
            refHost.includes(p) || ref.includes(p)
          )
        )
      )
        return src;
    }

    return refHost.replace(/^www\./, '');
  }

  const emptyAttr = (vals = []) =>
    Object.fromEntries(ATTR_FIELDS.map((k, i) => [k, vals[i] || '']));

  const readRawParam = (key, hashFirst, loc = W()?.location) =>
    safeTry(() => {
      const g = (s) => new URLSearchParams(s).get(key),
        h = (loc.hash || '').replace(/^#/, '');
      return hashFirst ? (g(h) ?? g(loc.search)) : (g(loc.search) ?? g(h));
    }, null);

  const readRawChallengeParam = (loc) => readRawParam('c', true, loc);

  const readRawOpenChallengeParam = (loc) => readRawParam('oc', false, loc);

  const CLICK_ID_MAP = kv(
    'gclid:google_ads,fbclid:facebook,ttclid:tiktok,twclid:twitter,msclkid:bing'
  );

  /**
   * Captures and returns non-identifying landing campaign attribution
   * (urlSource, utmMedium, utmCampaign, utmContent, utmTerm) in tab-scoped sessionStorage,
   * and persists it for 7 days in localStorage when consent is explicitly granted.
   * Never writes storage when consent is explicitly denied; never writes localStorage unless granted.
   */
  function getAttributionContext() {
    const loc = W()?.location;
    if (!loc || getConsent() === 'denied') return emptyAttr();
    return safeTry(() => {
      const params = new URLSearchParams(loc.search);
      const g = (k) => params.get(k);
      let explicitUrlSource =
        trimLow(g('utm_source') || g('ref') || g('source') || g('referrer')) ||
        CLICK_ID_MAP[Object.keys(CLICK_ID_MAP).find(g)] ||
        '';

      const prevStoredSource = getSess(ATTR_KEYS[0]),
        now = Date.now(),
        granted = isGranted(),
        liveExp = (s) => (s = +s.getItem(ATTR_EXP_KEY)) >= now && s < 1e16,
        localAttr =
          !explicitUrlSource &&
          !prevStoredSource &&
          granted &&
          withLS((s) =>
            liveExp(s)
              ? (s = ATTR_KEYS.map((k) => s.getItem(k) || ''))[0]
                ? s
                : null
              : (clearSt(s), null)
          );
      let urlSource =
          explicitUrlSource || prevStoredSource || localAttr?.[0] || resolveReferrerSource(),
        isChallengeFallback = 0;
      if (!urlSource) {
        const rawC = readRawChallengeParam(),
          rawOc = !rawC && readRawOpenChallengeParam(),
          rawLeague = !rawC && !rawOc && (readRawParam('league', 0, loc) || '').trim();
        urlSource =
          rawC && rawC.length % 4 !== 1 && /^[\w-]{1,200}$/.test(rawC)
            ? 'challenge_link'
            : rawOc && /^[\w-]{6,24}$/.test(rawOc.trim())
              ? 'open_challenge_link'
              : rawLeague && /^[a-z0-9]{6}$/i.test(rawLeague) && !normalizeLeagueId(rawLeague)
                ? 'private_league_invite'
                : '';
        isChallengeFallback = !!urlSource;
      }
      const sourceChanged =
        explicitUrlSource && prevStoredSource && explicitUrlSource !== prevStoredSource;
      let hasUtm = 0;
      const vals = [
        urlSource,
        ...ATTR_KEYS.slice(1).map((sk, i) => {
          const val = trimLow(
            g(sk.slice(3)) || (!i && isChallengeFallback && !getSess(sk) ? 'social_share' : '')
          );
          if (val) hasUtm = 1;
          return val || sourceChanged ? val : getSess(sk) || localAttr?.[i + 1] || '';
        }),
      ];
      const writeAttrs = (s) => ATTR_KEYS.forEach((k, i) => putSt(s, k, vals[i]));
      if (urlSource || hasUtm) withSt(SS, writeAttrs);
      if (urlSource && granted) {
        withLS((s) => {
          writeAttrs(s);
          if (!localAttr && (explicitUrlSource || hasUtm || !prevStoredSource || !liveExp(s))) {
            s.setItem(ATTR_EXP_KEY, `${now + 6048e5}`);
          }
        });
      }
      return emptyAttr(vals);
    }, emptyAttr());
  }

  const captureLandingAttribution = getAttributionContext;
  const getUrlSource = () => getAttributionContext().urlSource;

  // ── Visitor & Session Identification ─────────────────────
  function getOrCreateStorageId(storage, key, prefix) {
    if (!isGranted()) return null;
    let id = safeTry(() => storage?.getItem(key));
    if (!id) {
      id =
        (typeof crypto < 'u' && crypto.randomUUID?.()) ||
        prefix + Math.random().toString(36).slice(2, 11) + Date.now().toString(36);
      safeTry(() => storage?.setItem(key, id));
    }
    return id;
  }

  const getVisitorId = () => getOrCreateStorageId(LS(), 'footy_visitor_id', 'v_');

  const getSessionId = () => getOrCreateStorageId(SS(), 'footy_session_id', 's_');

  // ── Feedback System ──────────────────────────────────────
  const ROUTE_PREFIXES = csv('guides,play,leagues,answers,clubs,nations,awards,trivia');
  const LOCALE_ROUTE_MAP = kv(
    'guias:0,jugar:1,jogar:1,ligas:2,respuestas:3,respostas:3,clubes:4,selecciones:5,selecoes:5,premios:6'
  );
  const SIMPLE_STANDALONE_ROUTES = new Set(csv('contact,about,privacy,terms,marketing,404'));

  function classifyNonGameRoute(pathname) {
    const s = isAStr(pathname)
      ? stripLocalePrefix(`/${trimLow(pathname)}`.replace(/\/{2,}/g, '/'))
      : '';
    if (!s || s === '/' || s === '/index.html') return 'lobby';
    const seg = s.split('/')[1] || '';
    const mapped = ROUTE_PREFIXES[LOCALE_ROUTE_MAP[seg]] || seg;
    if (ROUTE_PREFIXES.includes(mapped)) return mapped;
    const key = s.replace(/^\/|\/+$|\.html$/g, '');
    return key === 'report-bug' ? 'report_bug' : SIMPLE_STANDALONE_ROUTES.has(key) ? key : 'lobby';
  }

  const getPathname = () => {
    const p = W()?.location?.pathname;
    return isAStr(p) ? p : '';
  };

  const ARCHIVE_DATE_RE = /(?:^|\/)(?:resp(?:ue|o)stas|answers)\/(\d{4}-\d{2}-\d{2})(?:\/|$|[?#])/i;
  const pathSeg2 = (p) => {
    const s = stripLocalePrefix(trimLow(p)).split('/')[2] || '';
    return /^[a-z0-9-]+$/.test(s) && s !== 'index' ? s : '';
  };
  const resolveArchiveDateSlug = (p) => trimLow(p).match(ARCHIVE_DATE_RE)?.[1] || '';

  const trimLow = (v) => `${v || ''}`.trim().toLowerCase();

  const LEAGUE_SLUGS = new Set(
    csv(
      'premier-league,la-liga,champions-league,europa-league,serie-a,bundesliga,ligue-1,world-cup,brasileirao,copa-libertadores'
    )
  );
  const LEAGUE_PATH_RE =
    /(?:^|\/)(?:ligas|leagues)\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?(?:\/(?:index\.html)?)?$/i;
  const ES_SLUGS = kv(
    'mundial:world-cup,copa-do-mundo:world-cup,juegos-wordle-futbol:football-wordle-games,como-jugar:how-to-play,alemania:germany,belgica:belgium,brasil:brazil,croacia:croatia,espana:spain,estados-unidos:usa,francia:france,inglaterra:england,italia:italy,marruecos:morocco,paises-bajos:netherlands'
  );

  const dataAttr = (el, k) =>
    trimLow(
      attr(el, `data-${k}`) || el?.dataset?.[k.replace(/-([a-z])/g, (_, c) => c.toUpperCase())]
    );
  const isKnownGameId = (id) => !!(id && GAMES_REGISTRY.some((g) => g.id === id));

  function normalizeLeagueId(raw) {
    const s = trimLow(raw);
    const mapped = ES_SLUGS[s] || s;
    return LEAGUE_SLUGS.has(mapped) ? mapped : '';
  }

  function sanitizeAnalyticsUrl(rawUrl) {
    if (!nonEmptyStr(rawUrl)) return '';
    return safeTry(() => {
      const u = new URL(rawUrl, 'https://a');
      u.pathname = u.pathname.replace(/\/index\.html$/i, '/');
      const scrub = (q, h) => {
        if (!q.includes('=')) return q;
        const sp = new URLSearchParams(q);
        if (h && sp.has('c')) return '';
        for (const [k, v] of [...sp]) {
          const kl = trimLow(k);
          if (kl === 'c' || kl in CLICK_ID_MAP || (kl === 'league' && !normalizeLeagueId(v))) {
            sp.delete(k, v);
          }
        }
        return `${sp}`;
      };
      if (u.search) u.search = scrub(u.search.slice(1));
      if (u.hash) u.hash = scrub(u.hash.slice(1), 1);
      return rawUrl[0] === '/' && rawUrl[1] !== '/' ? u.pathname + u.search + u.hash : `${u}`;
    }, rawUrl);
  }

  function getActiveGameMetadata() {
    const path = getPathname();
    const win = W();
    const gameIdMatch = path.match(/\/games\/([\w-]+?)(?:_(?:d|p)\d+)?\.html/);
    const locale = trimLow(path).match(/^\/([a-z]{2})(?:\/|$)/)?.[1] || 'en';

    let gameId = gameIdMatch ? gameIdMatch[1] : '';
    let leagueId = '';
    let parsedLeague = null;
    if (gameIdMatch && !/_(?:p|d)\d+\.html$/i.test(path)) {
      const search = win?.location?.search || '';
      if (isAStr(search) && search.includes('league=')) {
        const sp = safeTry(() => new URLSearchParams(search));
        leagueId = normalizeLeagueId(sp?.get('league'));
        if (leagueId) {
          const lm = win.FootyLeagueMode;
          if (lm?.parseLeagueParams) {
            if (!(parsedLeague = lm.parseLeagueParams(search, path, gameId))) leagueId = '';
          } else if (win.FootyUI?.hasPendingLeagueParam?.(search, path, gameId) === false) {
            leagueId = '';
          }
          if (leagueId && !parsedLeague && sp) {
            parsedLeague = { replay: /^(?:1|true)$/.test(trimLow(sp.get('replay'))) };
          }
        }
      }
    } else if (!gameIdMatch) {
      const body = D()?.body || null;
      const bodyMode = dataAttr(body, 'league-mode');
      const bodySlug = normalizeLeagueId(dataAttr(body, 'league-slug'));
      gameId = bodySlug && isKnownGameId(bodyMode) ? bodyMode : classifyNonGameRoute(path);
      leagueId = bodySlug || normalizeLeagueId(stripQH(path).match(LEAGUE_PATH_RE)?.[1]);
    }

    const permNum = +(path.match(/_p(\d+)\.html$/)?.[1] || 0);
    let puzzleNum = +(
      ($id('puzzle-badge')?.textContent || '').match(/#(\d+)/)?.[1] ||
      permNum ||
      0
    );
    let puzzleId = 0;
    if (win) {
      puzzleNum = win.PUZZLE_NUMBER ?? (typeof PUZZLE_NUMBER < 'u' ? PUZZLE_NUMBER : puzzleNum);
      puzzleId = win.PUZZLE_ID ?? (typeof PUZZLE_ID < 'u' ? PUZZLE_ID : puzzleId);
    }
    if (permNum > 0 && +puzzleNum !== permNum) puzzleNum = puzzleId = permNum;
    puzzleId ||= puzzleNum;
    const al = win?.FootyLeagueMode?.active;
    const hasAl = !!(al?.slug && (!al.gameId || al.gameId === gameId));
    const isBackInTime =
      getBootBit(path) ?? setBootIsBackInTime(resolveIsBackInTime(path, gameId, puzzleNum), path);
    return {
      gameId,
      isBackInTime,
      locale,
      puzzleNum,
      puzzleId,
      league_id: leagueId,
      leagueSlug: hasAl ? trimLow(al.slug) : '',
      is_replay: hasAl ? !!al.isReplay : !!parsedLeague?.replay,
    };
  }

  const getActiveLocale = (params = {}) =>
    (isAStr(params?.locale) && trimLow(params.locale)) || getLocale();

  const GAME_START_TRIGGER_EVENTS = new Set([
    'guess',
    'hint',
    'skip',
    'give_up',
    'extra_life',
    'game_end',
  ]);

  const isPassAndPlayActive = () => safeTry(() => !!W()?.FootyPassAndPlay?.isActive?.(), false);
  const NAVIGATION_EVENTS = new Set(
    csv(
      'lobby_game_click,next_game_cta_click,all_done_hub_cta_click,league_next_puzzle_cta_click,league_hub_cta_click,league_daily_cta_click,archive_replay_click,daily_return_click,game_suggestion_click,language_switch_click,content_cta_click,press_kit_download,outbound_social_click,pass_and_play_switch_game,daily_leaderboard_cta_click,daily_reminder_push_click,streak_repair_cta_click'
    )
  );
  const PRE_CONSENT_QUEUE_MAX = 20;
  const PRE_CONSENT_QUEUE_KEY = 'fa_pre_consent_queue';
  const OFFLINE_Q_KEY = 'playmaker_offline_telemetry_queue';
  const OFFLINE_Q_LOCK_KEY = 'playmaker_offline_telemetry_replay_lock';
  const OFFLINE_Q_LOCK_TTL_MS = 15000;
  const OFFLINE_Q_MAX = 100;
  const n0 = (v) => (isNum(v) ? v : 0);
  const isOffLine = () => typeof navigator < 'u' && navigator?.onLine === false;
  const isEv = (it) => nonEmptyStr(it?.eventName);
  const rmOfflineQ = () => ls('removeItem', OFFLINE_Q_KEY);
  const getOfflineQRaw = () => ls('getItem', OFFLINE_Q_KEY);
  const writeOfflineQ = (q) =>
    ls('setItem', OFFLINE_Q_KEY, JSON.stringify(q.slice(-OFFLINE_Q_MAX)));
  const isValidOfflineEv = (it, now) => isEv(it) && now - Date.parse(it.timestamp) <= 6048e5;
  const parseOfflineQ = () => {
    const raw = getOfflineQRaw(),
      items = parseJson(raw);
    return isAArr(items) ? items : (raw && rmOfflineQ(), null);
  };
  const readOfflineQ = () => {
    const items = parseOfflineQ(),
      now = Date.now();
    return items ? items.filter((it) => isValidOfflineEv(it, now)).slice(-OFFLINE_Q_MAX) : null;
  };
  const PROTECTED_PRE_CONSENT_EVENTS = new Set(
    csv(
      'page_view,game_start,game_end,daily_sweep_completed,streak_milestone_reached,streak_repaired,challenge_link_opened,challenge_completed,challenge_link_invalid,share,give_up,how_to_play_auto_open,how_to_play_strip_shown,milestone_unlocked,milestone_badge_share,daily_scorecard_share,reminder_cta_click,pwa_installed_success,offline_pack_ready'
    )
  );
  const isProtectedPreConsent = (e) =>
    PROTECTED_PRE_CONSENT_EVENTS.has(e) ||
    /^(?:open_challenge|pass_and_play|private_league|backup|var|streak_freeze|daily_(?:leaderboard|reminder))_/.test(
      e
    );
  const BATCH_MAX_COUNT = 10;
  const BATCH_FLUSH_DELAY_MS = 5000;
  const BATCH_MAX_BYTES = 50000;
  const BATCH_SERVER_MAX_EVENTS = 50;
  const preConsentQueue = [];
  const outboundBatchQueue = [];
  let hasQueuedPageView = false;
  let hasQueuedGameStart = false;
  let heldEvents = null;
  let batchFlushTimer = null;
  let batchHoldDepth = 0;
  let pendingBatchUseBeacon = false;
  let hasBoundAnalyticsFlushListeners = false;
  let replayingPriorPreConsent = false;
  let preConsentHydrated = false;

  const isAArr = Array.isArray;
  const nowIso = () => new Date().toISOString();
  const persistPreConsentQueue = () =>
    withSt(SS, (s) =>
      putSt(s, PRE_CONSENT_QUEUE_KEY, preConsentQueue.length ? JSON.stringify(preConsentQueue) : '')
    );

  function hydratePreConsentQueue() {
    if (preConsentHydrated) return;
    preConsentHydrated = true;
    const parsed = parseJson(getSess(PRE_CONSENT_QUEUE_KEY));
    if (isAArr(parsed)) {
      for (const it of parsed.slice(0, PRE_CONSENT_QUEUE_MAX)) {
        if (isAArr(it) && nonEmptyStr(it[0])) {
          preConsentQueue.push([
            it[0],
            isAObj(it[1]) ? it[1] : {},
            isAStr(it[2]) ? it[2] : nowIso(),
            1,
          ]);
        }
      }
    }
  }

  const batchBytes = (events) => {
    const s = serializeBatchEnvelope(events);
    return safeTry(() => encodeURIComponent(s).replace(/%../g, 'x').length, s.length * 3);
  };

  function canDispatchAnalytics(allowDisabled) {
    const win = W();
    if (
      (!allowDisabled && win?.__FA_DISABLE_WEBHOOK_DISPATCH__ === true) ||
      !FEEDBACK_WEBHOOK_URL ||
      FEEDBACK_WEBHOOK_URL.includes('XXXX')
    )
      return false;
    const loc = win?.location;
    return !(
      loc &&
      (!PROD_HOST_RE.test(loc.hostname) || /\/templates\/|_template\.html$/.test(loc.pathname))
    );
  }

  const stripOfflineMeta = (e) => {
    if (!isAObj(e) || !('_oqId' in e || '_oqRaw' in e)) return e;
    const clean = { ...e };
    delete clean._oqId;
    delete clean._oqRaw;
    return clean;
  };

  const serializeBatchEnvelope = (events) =>
    JSON.stringify({
      type: 'analytics_batch',
      action: 'analytics_batch',
      events: events.map(stripOfflineMeta),
    });

  const overBatchCap = (arr) =>
    arr.length > BATCH_SERVER_MAX_EVENTS || batchBytes(arr) > BATCH_MAX_BYTES;

  const clearBatchFlushTimer = () =>
    batchFlushTimer !== null &&
    (safeTry(() => clearTimeout(batchFlushTimer)), (batchFlushTimer = null));

  let activeReplayItemMeta = null;
  let activeReplayLockToken = null;
  let activeReplayDeliveries = null;
  let offlineQSeq = 0;

  const nextOfflineQId = () =>
    `oq_${Date.now().toString(36)}_${(++offlineQSeq).toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  const hasOfflineQId = (e) => !!nonEmptyStr(e?._oqId);

  const readOfflineReplayLock = () => parseJson(ls('getItem', OFFLINE_Q_LOCK_KEY));

  const acquireOfflineReplayLock = () => {
    if (activeReplayLockToken) return null;
    const now = Date.now(),
      existing = readOfflineReplayLock();
    if (isNum(existing?.exp) && existing.exp > now) return null;
    const token = nextOfflineQId();
    ls('setItem', OFFLINE_Q_LOCK_KEY, JSON.stringify({ token, exp: now + OFFLINE_Q_LOCK_TTL_MS }));
    const stored = readOfflineReplayLock();
    return isAStr(stored?.token) && stored.token !== token ? null : (activeReplayLockToken = token);
  };

  const releaseOfflineReplayLock = (token) => {
    if (!token || activeReplayLockToken !== token) return;
    activeReplayLockToken = activeReplayDeliveries = null;
    const stored = readOfflineReplayLock();
    if (!isAObj(stored) || stored.token === token) ls('removeItem', OFFLINE_Q_LOCK_KEY);
  };

  const finalizeOfflineReplayLock = () => {
    const token = activeReplayLockToken,
      deliveries = activeReplayDeliveries;
    activeReplayDeliveries = null;
    if (deliveries && token) {
      const done = () => releaseOfflineReplayLock(token);
      deliveries.length ? Promise.all(deliveries).finally(done) : done();
    }
  };

  const persistOfflineQ = (events) => {
    if (!events?.length || !isGranted()) return;
    const q = readOfflineQ() || [];
    for (const e of events) {
      if (isEv(e)) q.push({ ...stripOfflineMeta(e), _oqId: nextOfflineQId() });
    }
    writeOfflineQ(q);
  };

  const pruneOfflineQItems = (confirmedItems) => {
    if (!confirmedItems?.length) return;
    if (!isGranted()) return rmOfflineQ();
    const stored = parseOfflineQ();
    if (!stored) return;
    const confirmedIds = new Set(),
      confirmedLegacy = Object.create(null);
    let hasLegacy = 0;
    for (const item of confirmedItems) {
      const rawKey = item._oqRaw;
      if (nonEmptyStr(rawKey))
        confirmedLegacy[rawKey] = (confirmedLegacy[rawKey] || 0) + (hasLegacy = 1);
      else if (hasOfflineQId(item)) confirmedIds.add(item._oqId);
    }
    const now = Date.now(),
      remaining = [];
    for (const it of stored) {
      if (!isValidOfflineEv(it, now)) continue;
      if (hasOfflineQId(it) && confirmedIds.delete(it._oqId)) continue;
      if (!hasOfflineQId(it) && hasLegacy) {
        const key = safeTry(() => JSON.stringify(it), '');
        if (confirmedLegacy[key]) {
          confirmedLegacy[key]--;
          continue;
        }
      }
      remaining.push(it);
    }
    remaining.length ? writeOfflineQ(remaining) : rmOfflineQ();
  };

  async function validateBatchResponse(res) {
    if (
      !res ||
      res.ok === false ||
      (isNum(res.status) && (res.status < 200 || res.status >= 300))
    ) {
      return false;
    }
    const data = isAnalyticsFn(res.text)
      ? ((res = await res.text()), !isAStr(res) || !res.trim() ? 1 : parseJson(res))
      : isAnalyticsFn(res.json)
        ? ((await res.json()) ?? 1)
        : 1;
    return (
      data === 1 ||
      (isAObj(data) &&
        data.code !== 'lock_timeout' &&
        data.retryable !== true &&
        ['success', 'ignored', undefined].includes(data.status))
    );
  }

  function dispatchBatchPayload(chunkEvents, useBeacon, allowKa = true) {
    const serializedPayload = serializeBatchEnvelope(chunkEvents);
    const replayItems = [],
      liveEvents = [];
    for (const ev of chunkEvents) (hasOfflineQId(ev) ? replayItems : liveEvents).push(ev);
    const onResult = (delivered) => (
      delivered ? pruneOfflineQItems(replayItems) : persistOfflineQ(liveEvents),
      delivered
    );
    const onErr = (err) => (console.error('Track:', err), onResult(false));
    let p;
    if (
      useBeacon &&
      safeTry(() => navigator?.sendBeacon?.(FEEDBACK_WEBHOOK_URL, serializedPayload))
    ) {
      p = Promise.resolve(onResult(true));
    } else if (typeof fetch !== 'function') {
      p = Promise.resolve(false);
    } else {
      const ac = safeTry(() => new AbortController()),
        t = ac && setTimeout(() => safeTry(() => ac.abort()), 10000);
      t?.unref?.();
      try {
        p = fetch(FEEDBACK_WEBHOOK_URL, {
          method: 'POST',
          mode: 'cors',
          keepalive: allowKa && serializedPayload.length < 30000,
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body: serializedPayload,
          ...(ac && { signal: ac.signal }),
        })
          .then(validateBatchResponse)
          .then(onResult, onErr)
          .finally(() => t && clearTimeout(t));
      } catch (err) {
        if (t) clearTimeout(t);
        p = Promise.resolve(onErr(err));
      }
    }
    if (replayItems.length && activeReplayDeliveries) activeReplayDeliveries.push(p);
    return p;
  }

  function clearAnalyticsBatchQueue() {
    outboundBatchQueue.length = 0;
    clearBatchFlushTimer();
    pendingBatchUseBeacon = false;
  }

  const checkGrantedOrPurge = () => {
    const c = getConsent();
    if (c === 'denied') rmOfflineQ();
    return c === 'granted';
  };

  function flushAnalyticsBatch(options = {}) {
    clearBatchFlushTimer();
    const useBeacon = !!(options?.useBeacon || pendingBatchUseBeacon);
    pendingBatchUseBeacon = false;

    if (!checkGrantedOrPurge() || !outboundBatchQueue.length || !canDispatchAnalytics()) {
      outboundBatchQueue.length = 0;
      return 0;
    }

    const pending = outboundBatchQueue.splice(0);
    if (isOffLine()) {
      persistOfflineQ(pending.filter((e) => !hasOfflineQId(e)));
      return 0;
    }
    let sentChunks = 0,
      chunk = [];
    const send = (c) => dispatchBatchPayload(c, useBeacon, !sentChunks++);
    for (const item of pending) {
      if (chunk.length && overBatchCap([...chunk, item])) {
        send(chunk);
        chunk = [];
      }
      chunk.push(item);
    }
    if (chunk.length) send(chunk);
    return sentChunks;
  }

  const flushWithBeacon = (useBeacon) => flushAnalyticsBatch({ useBeacon });

  function withBatchHold(fn, { flushOnExit = true } = {}) {
    batchHoldDepth++;
    try {
      return fn();
    } finally {
      if (!--batchHoldDepth) {
        if (flushOnExit && outboundBatchQueue.length) {
          flushWithBeacon(pendingBatchUseBeacon);
        }
        finalizeOfflineReplayLock();
      }
    }
  }

  function bindAnalyticsFlushListeners() {
    if (hasBoundAnalyticsFlushListeners) return;
    hasBoundAnalyticsFlushListeners = true;
    const flush = () => {
        flushWithBeacon(true);
        _flushMpOnHide();
      },
      doc = D();
    doc?.addEventListener?.('visibilitychange', () => doc.visibilityState === 'hidden' && flush());
    W()?.addEventListener?.('pagehide', flush);
  }

  function enqueueAnalyticsEvent(payload, useBeacon, forceFlush) {
    if (useBeacon) pendingBatchUseBeacon = true;
    if (outboundBatchQueue.length && overBatchCap([...outboundBatchQueue, payload])) {
      flushWithBeacon(pendingBatchUseBeacon);
    }
    outboundBatchQueue.push(payload);
    const limit = batchHoldDepth ? BATCH_SERVER_MAX_EVENTS : BATCH_MAX_COUNT;
    if (
      (!batchHoldDepth && forceFlush) ||
      outboundBatchQueue.length >= limit ||
      batchBytes(outboundBatchQueue) >= BATCH_MAX_BYTES
    ) {
      flushWithBeacon(useBeacon || pendingBatchUseBeacon);
      return;
    }
    if (!batchHoldDepth && batchFlushTimer === null && typeof setTimeout === 'function') {
      batchFlushTimer = setTimeout(
        () => ((batchFlushTimer = null), flushAnalyticsBatch()),
        BATCH_FLUSH_DELAY_MS
      );
    }
  }

  function withEventHold(fn, beforeFlush) {
    const q = (heldEvents = []);
    try {
      fn();
    } finally {
      heldEvents = null;
    }
    withBatchHold(() => {
      beforeFlush?.();
      for (const e of q) trackEvent(...e);
    });
  }

  function replayOfflineTelemetryQueue() {
    const token =
      checkGrantedOrPurge() && !isOffLine() && getOfflineQRaw() && acquireOfflineReplayLock();
    if (!token) return 0;
    const valid = readOfflineQ();
    if (!valid?.length) return (valid && rmOfflineQ(), releaseOfflineReplayLock(token), 0);
    activeReplayDeliveries = [];
    try {
      withBatchHold(() => {
        const origin = W()?.location?.origin || '';
        for (const it of valid) {
          const hasId = hasOfflineQId(it);
          activeReplayItemMeta = {
            _oqId: hasId ? it._oqId : nextOfflineQId(),
            ...(!hasId && { _oqRaw: safeTry(() => JSON.stringify(it), '') }),
          };
          trackEvent(
            it.eventName,
            {
              ...it,
              ...(isAObj(it.params) && it.params),
              gameId: it.gameId || 'offline',
              puzzleNum: n0(it.puzzleNum),
              puzzleId: n0(it.puzzleId),
              isBackInTime: !!it.isBackInTime,
              ...((it.url || origin) && {
                url:
                  it.url || `${origin}${it.locale ? getLocalePrefix(it.locale) : ''}/offline.html`,
              }),
            },
            it.timestamp
          );
        }
      });
    } finally {
      activeReplayItemMeta = null;
      if (!batchHoldDepth) finalizeOfflineReplayLock();
    }
    return valid.length;
  }

  function clearPreConsentEvents() {
    preConsentQueue.length = 0;
    hasQueuedPageView = hasQueuedGameStart = runtimeState._qgs = false;
    preConsentHydrated = true;
    persistPreConsentQueue();
  }

  function flushPreConsentEvents() {
    if (!isGranted()) return;
    hydratePreConsentQueue();
    const queued = preConsentQueue.slice();
    clearPreConsentEvents();
    if (!queued.length) return;
    withBatchHold(() => {
      try {
        for (const [ev, p, ts, prior] of queued) {
          replayingPriorPreConsent = !!prior;
          trackEvent(ev, p, ts);
        }
      } finally {
        replayingPriorPreConsent = false;
      }
    });
  }

  const isInteractiveControlDisabled = (el) =>
    !el ||
    el.disabled === true ||
    !!el.hasAttribute?.('disabled') ||
    attr(el, 'aria-disabled') === 'true';

  function trackEvent(eventName, params = {}, queuedTimestamp = '') {
    const isOff = !!activeReplayItemMeta;
    const isStart = eventName === 'game_start';
    if ((isStart || GAME_START_TRIGGER_EVENTS.has(eventName)) && !isOff && isPassAndPlayActive()) {
      return;
    }
    params = isAObj(params) ? params : {};
    const resolveEventMeta = (m) => {
      const puzzleNum = params.puzzleNum ?? params.puzzle_num ?? m.puzzleNum;
      return {
        gameId: params.gameId || params.game_id || m.gameId,
        puzzleNum,
        puzzleId: params.puzzleId ?? params.contentPuzzleId ?? m.puzzleId ?? puzzleNum,
        isBackInTime: params.isBackInTime ?? m.isBackInTime,
      };
    };
    if (heldEvents) {
      heldEvents.push([eventName, { ...params }, queuedTimestamp]);
      return;
    }
    const isPageView = eventName === 'page_view';
    const ts = queuedTimestamp || nowIso();
    const consent = getConsent();
    if (consent !== 'granted') {
      if (consent === 'denied') {
        clearPreConsentEvents();
        rmOfflineQ();
      } else if (consent === null) {
        hydratePreConsentQueue();
        if (isPageView && (hasQueuedPageView || runtimeState.hasTrackedPageView)) return;
        if (isStart && (hasQueuedGameStart || runtimeState.hasTrackedGameStart)) return;
        if (preConsentQueue.length >= PRE_CONSENT_QUEUE_MAX) {
          const i = isProtectedPreConsent(eventName)
            ? preConsentQueue.findIndex((q) => !isProtectedPreConsent(q[0]))
            : -1;
          if (i < 0) return;
          preConsentQueue.splice(i, 1);
        }
        const activeMeta = getActiveGameMetadata();
        const queuedUrl = sanitizeAnalyticsUrl(params.url || W()?.location?.href || '');
        const queuedLeagueId = params.league_id ?? (params.leagueId || activeMeta.league_id);
        preConsentQueue.push([
          eventName,
          {
            ...params,
            ...resolveEventMeta(activeMeta),
            ...(queuedUrl && { url: queuedUrl }),
            locale: getActiveLocale(params),
            referrer: sanitizeAnalyticsUrl(params.referrer ?? D()?.referrer ?? ''),
            ...(queuedLeagueId && { league_id: queuedLeagueId }),
            ...((params.is_replay ?? params.isReplay ?? activeMeta.is_replay) && {
              is_replay: true,
            }),
          },
          ts,
        ]);
        persistPreConsentQueue();
        hasQueuedPageView ||= isPageView;
        hasQueuedGameStart ||= isStart;
        runtimeState._qgs = hasQueuedGameStart;
      }
      return;
    }

    if (!canDispatchAnalytics(1)) return;

    const copyDef = (dst, keys) => {
      for (const k of keys) if (params[k] !== undefined) dst[k] = params[k];
      return dst;
    };
    const skipStartGuard = replayingPriorPreConsent || isOff;
    if (isPageView && !skipStartGuard) {
      if (runtimeState.hasTrackedPageView) return;
      runtimeState.hasTrackedPageView = true;
    }
    if (isStart) {
      if (!skipStartGuard) {
        if (runtimeState.hasTrackedGameStart) return;
        runtimeState.hasTrackedGameStart = true;
        runtimeState._detachStart?.();
      }
    } else if (
      !skipStartGuard &&
      GAME_START_TRIGGER_EVENTS.has(eventName) &&
      !runtimeState.hasTrackedGameStart
    ) {
      trackEvent(
        'game_start',
        copyDef(
          {},
          csv('gameId,puzzleNum,puzzleId,contentPuzzleId,locale,isBackInTime,league_id,is_replay')
        ),
        queuedTimestamp
      );
    }

    const meta = skipStartGuard
      ? { gameId: isOff ? 'offline' : '', puzzleNum: 0, puzzleId: 0, isBackInTime: false }
      : getActiveGameMetadata();
    const attrCtx = getAttributionContext();
    const { urlSource } = attrCtx;
    const shareChannel = params.shareChannel || params.share_channel || '',
      shareSurface = params.shareSurface || params.share_surface || '',
      shareUrl = sanitizeAnalyticsUrl(params.shareUrl || params.share_url),
      locale = getActiveLocale(params),
      displayMode = params.display_mode || getDisplayMode(),
      isDuplicate = params.isDuplicate ?? params.is_duplicate,
      hintType = params.hintType ?? params.hint_type,
      hintText = params.hintText ?? params.hint_text;

    let extraDetails = params.extraDetails || '';
    const priorPath =
      replayingPriorPreConsent && params.url
        ? safeTry(() => new URL(params.url, 'https://a').pathname, '')
        : '';
    const path = priorPath || getPathname();
    const pathRoute = priorPath ? classifyNonGameRoute(priorPath) : meta.gameId;
    for (const [k, v] of [
      ['guide', pathRoute === 'guides' && pathSeg2(path)],
      ['archive_date', pathRoute === 'answers' && resolveArchiveDateSlug(path)],
      ['source', urlSource],
      ['method', params.method],
      ['hintType', hintType],
      ['hintText', hintText],
      ['duplicate', isDuplicate === true && 'true'],
    ]) {
      if (v && !extraDetails.includes(`${k}:`)) {
        extraDetails += (extraDetails ? ' | ' : '') + `${k}: ${v}`;
      }
    }

    const cleanEventUrl = sanitizeAnalyticsUrl(
      (skipStartGuard && params.url) || window.location.href
    );

    const payload = {
      type: 'event',
      eventName,
      visitorId: getVisitorId(),
      sessionId: getSessionId(),
      ...resolveEventMeta(meta),
      score: params.score,
      maxScore: params.maxScore,
      lives: params.lives ?? params.livesLeft,
      won: params.won,
      outcome: params.outcome,
      locale,
      display_mode: displayMode,
      guess: params.guess,
      isCorrect: params.isCorrect ?? params.correct,
      isDuplicate,
      hintType,
      hintText,
      step: params.step ?? params.slot,
      target: params.target,
      extraDetails,
      url: cleanEventUrl,
      ...attrCtx,
      source: urlSource,
      trafficSource: urlSource,
      referrer: skipStartGuard
        ? isAStr(params.referrer)
          ? params.referrer
          : ''
        : D()?.referrer || '',
      method: params.method || '',
      shareUrl,
      timestamp: ts,
    };

    const EXTRA_EVENT_KEYS =
      'consent_status,from_game,to_game,daily_completed,target_status,cta_slot,pick_rank,rec_reason,sort_rank,card_status,days_ago,streak,is_returning_player,first_visit_date,days_since_last_visit,is_returning_day,arcade_streak,session_games_completed,source_locale,target_locale,is_auto_open,duration_ms,share_surface,join_surface,challenge_result,challenge_id,parent_challenge_id,retry_after_sec,retry_count,solve_time_sec,challenger_solve_time_sec,league_id,setting,value,rarity_score,rarity_tier,rarest_pick,is_live_rarity,is_replay,tie_breaker,challenger_rarity,outcome_reason,platform,install_method,ios_browser,cached_game_count,league_pack,lives_per_player,winner,p1_score,p2_score,reason,round_number,entry_source,shot_clock_seconds,question_count,cached_count,total_count,ready,date_key,trigger_source,surface,streak_freezes_remaining,backup_source'.split(
        ','
      );
    if (shareChannel) payload.shareChannel = shareChannel;
    if (shareSurface) payload.share_surface = shareSurface;
    copyDef(payload, ['slot_picks', ...EXTRA_EVENT_KEYS]);
    const fbLeague = params.leagueId || meta.league_id;
    if (payload.league_id === undefined && fbLeague) payload.league_id = fbLeague;
    if (payload.is_replay === undefined && (params.isReplay ?? meta.is_replay)) {
      payload.is_replay = true;
    }
    if (isOff) {
      payload._oqId = activeReplayItemMeta._oqId;
      if (activeReplayItemMeta._oqRaw) payload._oqRaw = activeReplayItemMeta._oqRaw;
    }

    const isEnd = eventName === 'game_end';
    if (isEnd && !isOff) runtimeState.gameEndTrackedCount++;
    const useBeacon = !!(
      NAVIGATION_EVENTS.has(eventName) ||
      params.useBeacon ||
      params.keepalive ||
      (isEnd && runtimeState.forceGameEndBeacon)
    );

    // Bridge to Google Analytics 4 (gtag) & Mixpanel
    // Skip manual GA4 page_view forwarding because gtag("config", "G-8BC1041NX3")
    // already emits an automatic GA4 page_view on every public page load.
    const gtagFn = W()?.gtag;
    const hasGtag = !isPageView && isAnalyticsFn(gtagFn);
    const hasMp = runtimeState._mp || runtimeState._lmp;
    if (hasGtag || hasMp) {
      safeTry(() => {
        const evProps = {};
        for (const [keys, mode] of [
          [
            csv(
              'gameId,puzzleId,puzzleNum,won,outcome,locale,display_mode,score,maxScore,lives,isCorrect,isBackInTime,trafficSource,method,extraDetails'
            ),
            0,
          ],
          [csv('step,target,isDuplicate,hintType,hintText').concat(EXTRA_EVENT_KEYS), 1],
          [ATTR_FIELDS.slice(1).concat('shareChannel', 'shareUrl'), 2],
        ]) {
          for (const pk of keys) {
            const v = payload[pk];
            if (!mode || (mode > 1 ? v : v !== undefined)) evProps[toSnake(pk)] = v;
          }
        }
        if (cleanEventUrl) evProps.page_location = cleanEventUrl;
        if (useBeacon) evProps.transport_type = 'beacon';
        if (hasGtag) gtagFn('event', eventName, evProps);
        if (hasMp) _mp(eventName, evProps);
      });
    }

    if (canDispatchAnalytics()) enqueueAnalyticsEvent(payload, useBeacon, isEnd || useBeacon);
  }

  const _mpPendingQueue = [];
  const _MP_DEFER_EVENTS = csv('pointerdown,keydown,touchstart,scroll');
  let _mpDeferredScheduled = false;
  let _mpDeferredLoading = false;
  let _mpRevokedBeforeLoad = false;
  let _mpDeferredIdleId = null;
  let _mpDeferredTimeoutId = null;
  let _mpDeferredTrigger = null;

  function _cancelDeferredMpImport() {
    const win = W();
    if (_mpDeferredIdleId !== null) {
      if (isAnalyticsFn(win?.cancelIdleCallback)) win.cancelIdleCallback(_mpDeferredIdleId);
      _mpDeferredIdleId = null;
    }
    if (_mpDeferredTimeoutId !== null) {
      if (isAnalyticsFn(win?.clearTimeout)) win.clearTimeout(_mpDeferredTimeoutId);
      else if (typeof clearTimeout === 'function') clearTimeout(_mpDeferredTimeoutId);
      _mpDeferredTimeoutId = null;
    }
    if (_mpDeferredTrigger && win?.removeEventListener) {
      for (const ev of _MP_DEFER_EVENTS) {
        win.removeEventListener(ev, _mpDeferredTrigger, { passive: true });
      }
    }
    _mpDeferredTrigger = null;
    _mpDeferredScheduled = false;
  }

  function _flushDeferredMpImport() {
    _cancelDeferredMpImport();
    if (_mpDeferredLoading || runtimeState._mp || !runtimeState._lmp) return;
    if (
      _mpRevokedBeforeLoad ||
      !isGranted() ||
      !canDispatchAnalytics(1) ||
      !_mpPendingQueue.length
    ) {
      _mpPendingQueue.length = 0;
      return;
    }
    if (typeof navigator < 'u' && navigator?.onLine === false) return;
    _mpDeferredLoading = true;
    runtimeState._lmp().then(
      (m) => {
        _mpDeferredLoading = false;
        runtimeState._mp = m.mp;
        const queued = _mpPendingQueue.splice(0);
        if (_mpRevokedBeforeLoad || !isGranted()) return;
        for (const [a, b] of queued) runtimeState._mp(a, b);
        m.flushMixpanelScript?.();
      },
      () => {
        _mpDeferredLoading = false;
      }
    );
  }

  function _flushMpOnHide() {
    if (_mpDeferredScheduled) _flushDeferredMpImport();
    else if (runtimeState._mp) runtimeState._mp('_flush');
  }

  function _scheduleDeferredMpImport() {
    if (_mpDeferredScheduled || _mpDeferredLoading || runtimeState._mp || !runtimeState._lmp)
      return;
    const win = W();
    if (!win) return;
    _mpDeferredScheduled = true;
    const trigger = () => _flushDeferredMpImport();
    _mpDeferredTrigger = trigger;
    if (win.addEventListener) {
      for (const ev of _MP_DEFER_EVENTS) {
        win.addEventListener(ev, trigger, { passive: true, once: true });
      }
    }
    if (isAnalyticsFn(win.requestIdleCallback)) {
      _mpDeferredIdleId = win.requestIdleCallback(trigger, { timeout: 3000 });
    } else if (isAnalyticsFn(win.setTimeout)) {
      _mpDeferredTimeoutId = win.setTimeout(trigger, 3000);
    } else if (typeof setTimeout === 'function') {
      _mpDeferredTimeoutId = setTimeout(trigger, 3000);
    }
  }

  const _mp = (a, b) => {
    if (runtimeState._mp) return runtimeState._mp(a, b);
    if (!runtimeState._lmp) return;
    if (b === undefined || _mpPendingQueue.length < 101) _mpPendingQueue.push([a, b]);
    _scheduleDeferredMpImport();
  };

  const syncMixpanelConsent = (s) => {
    if (s === 'granted') {
      _mpRevokedBeforeLoad = false;
      if (canDispatchAnalytics(1)) _mp(s);
      return;
    }
    _mpPendingQueue.length = 0;
    _cancelDeferredMpImport();
    _mpRevokedBeforeLoad = true;
    if (runtimeState._mp) runtimeState._mp(s);
  };

  // ── Language Switcher ────────────────────────────────────
  function initLanguageSwitcher(containerId = 'lang-switcher') {
    runtimeState._initDelegatedAnalytics?.();
    if (typeof FootyI18n > 'u') return;
    const i = FootyI18n,
      de = D()?.documentElement;
    if (de && !de.dir) de.dir = i.getLocaleMeta?.()?.dir || 'ltr';
    const container = $id(containerId);
    if (container && !container.hasAttribute?.('data-preserve')) {
      container.innerHTML = i.renderLanguageSwitcher
        ? i
            .renderLanguageSwitcher()
            .replace(/^<div[^>]*>|<\/div>$/g, '')
            .replace(/setLang\('(\w+)'\)"/g, '$& data-target-lang="$1"')
        : getSupportedLocales()
            .map((c) => `<a href="${i.getCounterpartUrl(c)}" data-target-lang="${c}">${c}</a>`)
            .join('');
      for (const link of container.querySelectorAll?.('a') || []) {
        link?.addEventListener?.('click', (event) => runtimeState._handleLangSwitch?.(link, event));
      }
    }
    const p = detectPreferredLocale();
    if (p)
      runtimeState._lp
        ? runtimeState._lp(p)
        : import('./locale-prompt.js').then(
            (m) => m.showLocalePrompt?.(p),
            () => {}
          );
  }

  // ── Module: src/footy-ui/js/delegated-analytics.js ──
  // Delegated click/toggle CTA, spoiler, marketing, archive-nav, and language-switch analytics

  const DAY_RE = /_d(\d+)\.html$/i;

  function resolveHeaderArchiveDaysAgo(direction, href) {
    const h = stripQH(href);
    const m = h.match(DAY_RE);
    if (m) return +m[1];
    if (
      direction === 'next' &&
      /(?:^|\/)[\w-]+\.html$/i.test(h) &&
      !/_(?:d|p)\d+\.html$/i.test(h)
    ) {
      return 0;
    }
    const d = getPathname().match(DAY_RE);
    const o = +W()?.DAY_OFFSET;
    const cur = d ? +d[1] : Number.isFinite(o) && o >= 0 ? o : 0;
    return direction === 'prev' ? cur + 1 : Math.max(0, cur - 1);
  }

  function trackHeaderArchiveNavClick(navControl, gId, href) {
    const dir = /back|prev/.test(navControl.id) ? 'prev' : 'next';
    const daysAgo = resolveHeaderArchiveDaysAgo(dir, href);
    if (daysAgo <= 0) return;
    trackEvent('archive_replay_click', {
      game_id: gId,
      days_ago: daysAgo,
      extraDetails: `surface: header_nav | direction: ${dir}`,
    });
  }

  const ES_MODE_SLUGS = csv(
    'top-fichajes,destino-de-fichaje,maximos-goleadores,conexion-de-clubes,cadena-de-jugadores,jugo-con,pasaporte-fc,esto-y-aquello,cualquiera-menos,once-inicial,companeros,mas-o-menos'
  );
  const PT_MODE_SLUGS = csv(
    'top-transferencias,destino-da-transferencia,artilheiros,conexao-de-clubes,cadeia-de-jogadores,jogou-com,passaporte-fc,isso-e-aquilo,qualquer-um-menos,escalacao,companheiros,mais-ou-menos'
  );

  const resolveLeagueModeSlug = (s) => {
    const esIdx = ES_MODE_SLUGS.indexOf(s);
    const idx = esIdx < 0 ? PT_MODE_SLUGS.indexOf(s) : esIdx;
    const m = GAMES_REGISTRY[idx]?.id || s.replace(/-/g, '_');
    return isKnownGameId(m) ? m : '';
  };

  let hasBoundDelegatedAnalyticsTracking = false;

  function resolveLanguageSwitchTargetLocale(linkEl) {
    const code = (v) => (isSupportedLocale(v) ? trimLow(v).slice(0, 2) : '');
    const rawHref = getControlTargetHref(linkEl);
    const hrefPath = rawHref
      ? stripQH(rawHref)
          .replace(/^https?:\/\/[^/]+/i, '')
          .replace(/^(?:\.\.\/)+/, '/') || '/'
      : '';
    const pLoc = code(hrefPath.match(/^\/([a-z]{2})(?:\/|$)/i)?.[1]);
    return (
      code(dataAttr(linkEl, 'target-lang') || attr(linkEl, 'hreflang') || attr(linkEl, 'lang')) ||
      code((attr(linkEl, 'onclick') || '').match(/setLang\(\s*['"]([^'"]+)['"]\s*\)/i)?.[1]) ||
      (pLoc && pLoc !== 'en' ? pLoc : '') ||
      code(linkEl.textContent) ||
      (hrefPath[0] === '/' ? 'en' : '') ||
      getSupportedLocales().find((c) => c !== getActiveLocale()) ||
      'en'
    );
  }

  const OVERFLOW_ID = 'fa-header-overflow-menu';
  const hasParentId = (el, id) => findAncestor(el, (p) => p.id === id);

  function handleLanguageSwitcherClick(linkEl, event) {
    if (!linkEl || linkEl._faSkipLangSwitchTrack || event?.__faLangSwitchTracked) return;
    if (isAObj(event)) event.__faLangSwitchTracked = true;
    const sourceLocale = getActiveLocale();
    const targetLocale = resolveLanguageSwitchTargetLocale(linkEl);
    const meta = getActiveGameMetadata();
    trackEvent('language_switch_click', {
      gameId: meta.gameId,
      locale: sourceLocale,
      source_locale: sourceLocale,
      target_locale: targetLocale,
      entry_source: hasParentId(linkEl, OVERFLOW_ID) ? 'mobile_overflow_menu' : undefined,
      extraDetails: `from: ${sourceLocale} | to: ${targetLocale}`,
    });
  }

  const HEADER_NAV_IDS = csv('nav-back,nav-front,prev-puzzle,next-puzzle').map((s) => `${s}-btn`);
  const HEADER_ARCHIVE_NAV_SELECTOR = HEADER_NAV_IDS.map((s) => `#${s}`).join(',');

  function hasCssClass(el, token) {
    if (el.classList?.contains) return el.classList.contains(token);
    return isAStr(el.className) && el.className.trim().split(/\s+/).includes(token);
  }

  function getControlTargetHref(el) {
    if (!el) return '';
    const raw =
      tagOf(el) === 'A'
        ? (attr(el, 'href') ?? el.href)
        : (attr(el, 'data-href') ?? el.dataset?.href ?? attr(el, 'href'));
    return String(raw ?? '').trim();
  }

  function isHeaderArchiveControlInactive(el) {
    if (
      isInteractiveControlDisabled(el) ||
      el.hidden ||
      el.hasAttribute?.('hidden') ||
      hasCssClass(el, 'hidden') ||
      hasCssClass(el, 'pointer-events-none')
    )
      return true;
    const h = tagOf(el) === 'A' ? getControlTargetHref(el) : 'x';
    return !h || h === '#' || /^javascript:/i.test(h);
  }

  const findClosestControl = (target, selector) =>
    isAnalyticsFn(target.closest)
      ? target.closest(selector)
      : findAncestor(target, (node) => {
          const tag = tagOf(node);
          if (selector === '[data-copy-target]') return !!dataAttr(node, 'copy-target');
          if (selector === HEADER_ARCHIVE_NAV_SELECTOR)
            return (tag === 'A' || tag === 'BUTTON') && HEADER_NAV_IDS.includes(node.id);
          return (
            tag === 'A' &&
            (selector === 'a[href]'
              ? (attr(node, 'href') ?? node.href)
              : hasParentId(node.parentElement || node.parentNode, selector.slice(1, -2)))
          );
        });

  const SOCIAL_HOST_RE =
    /(?:^|\.)(?:(instagram\.com|instagr\.am)|(tiktok\.com)|(youtube\.com|youtu\.be))$/;
  const GAME_HREF_RE = /(?:^|\/)games\/([\w-]+)\.html$/i;
  const ARCHIVE_HREF_RE = /(?:^|\/)games\/([\w-]+)_(d|p)(\d+)\.html$/i;
  const isLobbyHref = (href) => {
    if (href === '/') return true;
    const m = href.match(/^\/([a-z]{2})\/?$/i);
    return !!(m && m[1].toLowerCase() !== 'en' && isSupportedLocale(m[1]));
  };
  const PLAY_OPEN_CHALLENGE_HREF_RE =
    /(?:^|\/)(?:jogar\/desafio-online|jugar\/reto-online|play\/online-challenge)(?:\/(?:index\.html)?)?$/i;
  const BREADCRUMB_ARIA_RE = /^(?:navegação(?:\s+estrutural)?)$|breadcrumb|ruta|trilha|caminho/i;
  const CONTENT_CTA_ROUTES = new Set([...ROUTE_PREFIXES, 'marketing', '404']);
  const tagOf = (el) => String(el?.tagName || '').toUpperCase();
  const getAnswersSurface = () =>
    `answers_${resolveArchiveDateSlug(getPathname()) ? 'archive' : 'hub'}`;
  const matchDailyGame = (h) => {
    const m = stripQH(h).match(GAME_HREF_RE);
    return m && !/_(?:d|p)\d+$/i.test(m[1]) ? m[1] : '';
  };

  function findAncestor(el, pred) {
    for (let n = el, g = 0; n && g < 16; n = n.parentElement || n.parentNode, g++) {
      if (pred(n)) return n;
    }
    return null;
  }

  const resolveSocialPlatform = (href) =>
    /^https?:\/\//i.test(href)
      ? safeTry(() => {
          const m = trimLow(new URL(href).hostname).match(SOCIAL_HOST_RE);
          return m ? (m[1] ? 'instagram' : m[2] ? 'tiktok' : 'youtube') : '';
        }, '')
      : '';

  function initDelegatedAnalyticsTracking() {
    if (hasBoundDelegatedAnalyticsTracking) return;
    const doc = D();
    const delegateRoot = doc?.body?.addEventListener
      ? doc.body
      : doc?.addEventListener
        ? doc
        : null;
    if (!delegateRoot) return;
    hasBoundDelegatedAnalyticsTracking = true;

    const trackFrom = (ev, from_game, target, surface, rest) =>
      trackEvent(ev, { from_game, target, extraDetails: `surface: ${surface}`, ...rest });

    delegateRoot.addEventListener(
      'click',
      (event) => {
        const target = event?.target;
        if (!target) return;

        const langLink =
          findClosestControl(target, '#lang-switcher a') ||
          findClosestControl(target, `#${OVERFLOW_ID} a`);
        if (langLink) return handleLanguageSwitcherClick(langLink, event);

        const meta = getActiveGameMetadata();
        const gId = meta.gameId;
        const trackCta = (t, s, r) => trackFrom('content_cta_click', gId, t, s, r);
        const mkt = 'marketing_press_kit';
        const anchor = findClosestControl(target, 'a[href]');
        if (anchor) {
          if (
            hasCssClass(anchor, 'fa-suggestion-card') ||
            anchor.matches?.('.fa-suggestion-card')
          ) {
            return;
          }
          const href = getControlTargetHref(anchor);
          const cleanHref = stripQH(href);
          const social = resolveSocialPlatform(href);
          if (social) {
            return trackFrom('outbound_social_click', gId, social, `${gId} | platform: ${social}`, {
              method: 'outbound_social',
            });
          }

          if (
            gId === 'lobby' &&
            findAncestor(
              anchor,
              (n) =>
                /^explor[ae]-(?:l(?:eagues|igas)|ent(?:ities|idades))$/.test(n.id) ||
                /^pt-(?:latam|lusophone)-heading$/i.test(attr(n, 'aria-labelledby') || '')
            )
          ) {
            const pn = '/' + cleanHref.replace(/^(?:https?:\/\/[^/]+)?\/+/i, '');
            const rt = classifyNonGameRoute(pn);
            const seg2 = pathSeg2(pn);
            const lg = rt === 'leagues' ? normalizeLeagueId(seg2) : '';
            const exploreTarget =
              lg ||
              ((rt === 'guides' || rt === 'clubs' || rt === 'nations') &&
                (ES_SLUGS[seg2] || seg2)) ||
              (ROUTE_PREFIXES.slice(2).includes(rt) ? rt : '');
            if (exploreTarget) {
              return trackCta(exploreTarget, 'lobby_explore', {
                method: 'lobby_explore_grid',
                league_id: lg || undefined,
              });
            }
          }

          if (gId === 'answers') {
            const surface = getAnswersSurface();
            const m = cleanHref.match(ARCHIVE_HREF_RE);
            if (m) {
              return trackEvent('archive_replay_click', {
                game_id: m[1],
                extraDetails: `surface: ${surface}`,
                [m[2].toLowerCase() === 'd' ? 'days_ago' : 'puzzleNum']: +m[3],
              });
            }
            const archiveTarget = resolveArchiveDateSlug(href);
            if (archiveTarget) {
              return trackCta(archiveTarget, surface, { method: 'archive_date_nav' });
            }
          }

          if (gId === 'leagues') {
            const gm = cleanHref.match(GAME_HREF_RE);
            const qm = gm && href.split('#')[0].match(/[?&]league=([a-z0-9-]+)/i);
            const cm = !qm && cleanHref.match(LEAGUE_PATH_RE);
            if (qm || cm?.[2]) {
              const ag = !qm && dataAttr(anchor, 'game-id');
              const toGame = qm
                ? gm[1]
                : isKnownGameId(ag)
                  ? ag
                  : resolveLeagueModeSlug(cm[2].toLowerCase());
              const lg =
                (qm
                  ? normalizeLeagueId(qm[1])
                  : normalizeLeagueId(dataAttr(anchor, 'league-slug')) ||
                    normalizeLeagueId(cm[1])) || meta.league_id;
              if (toGame && lg) {
                return trackFrom(
                  'league_hub_game_click',
                  gId,
                  undefined,
                  `league_hub | league: ${lg}`,
                  {
                    to_game: toGame,
                    league_id: lg,
                    useBeacon: true,
                  }
                );
              }
            }
          }

          if (gId === 'marketing') {
            if (anchor.hasAttribute?.('download') || attr(anchor, 'download') != null) {
              const asset = cleanHref.split('/').pop();
              if (asset) {
                return trackFrom('press_kit_download', gId, asset, `${mkt} | asset: ${asset}`, {
                  method: 'download',
                });
              }
            }
            if (/^mailto:press@playmaker\.best/i.test(cleanHref)) {
              return trackFrom(
                'press_contact_click',
                gId,
                'press_email',
                `${mkt} | contact: email`,
                {
                  method: 'mailto',
                  useBeacon: true,
                }
              );
            }
            if (PLAY_OPEN_CHALLENGE_HREF_RE.test(cleanHref)) {
              const hero = 'marketing_hero_cta';
              return trackCta('open_challenge', hero, { to_game: 'play', method: hero });
            }
          }

          if (CONTENT_CTA_ROUTES.has(gId)) {
            const isBc = !!findAncestor(
              anchor,
              (n) =>
                tagOf(n) === 'NAV' &&
                (dataAttr(n, 'breadcrumb') === 'true' ||
                  BREADCRUMB_ARIA_RE.test((attr(n, 'aria-label') || '').trim()))
            );
            const inMain = !isBc && !!findAncestor(anchor, (n) => tagOf(n) === 'MAIN');
            const daily = matchDailyGame(cleanHref);
            const cm = !daily && !isBc && cleanHref.match(LEAGUE_PATH_RE);
            const lgId = cm ? normalizeLeagueId(cm[1]) : '';
            const lgGame = lgId && cm[2] ? resolveLeagueModeSlug(cm[2].toLowerCase()) : '';
            const isLgHub = !!(lgId && !cm[2] && inMain);
            const toGame =
              daily ||
              lgGame ||
              (isLgHub ? 'leagues' : inMain && isLobbyHref(cleanHref) ? 'lobby' : '');
            if (toGame) {
              const ctaTag = isLgHub ? 'league_hub' : toGame === 'lobby' ? 'lobby_hero' : '';
              return trackCta(
                isLgHub ? lgId : toGame,
                `${gId}_cta${ctaTag ? ` | cta: ${ctaTag}` : ''}`,
                {
                  to_game: toGame,
                  league_id: lgGame || isLgHub ? lgId : undefined,
                }
              );
            }
          }
        }

        if (gId === 'marketing') {
          const copyBtn = findClosestControl(target, '[data-copy-target]');
          if (copyBtn && !isInteractiveControlDisabled(copyBtn)) {
            const copyTarget = dataAttr(copyBtn, 'copy-target');
            if (copyTarget) {
              return trackFrom(
                'press_snippet_copy',
                gId,
                copyTarget,
                `${mkt} | snippet: ${copyTarget}`,
                { method: 'copy_button' }
              );
            }
          }
        }

        if (!GAME_HREF_RE.test(getPathname())) return;

        const navControl = findClosestControl(target, HEADER_ARCHIVE_NAV_SELECTOR);
        if (!navControl || isHeaderArchiveControlInactive(navControl) || event?.__faArchiveTracked)
          return;
        if (isAObj(event)) event.__faArchiveTracked = true;

        trackHeaderArchiveNavClick(navControl, gId, getControlTargetHref(navControl));
      },
      true
    );

    delegateRoot.addEventListener(
      'toggle',
      (event) => {
        const d = event?.target;
        if (tagOf(d) !== 'DETAILS' || d.open !== true || hasCssClass(d, 'fa-faq')) return;
        const meta = getActiveGameMetadata();
        const gId = meta.gameId;
        const trackSpoiler = (t, surface, rest) =>
          trackFrom('spoiler_reveal', gId, t, surface, { method: 'details_toggle', ...rest });
        if (gId === 'leagues' && dataAttr(d, 'quiz-crawlable') === 'true') {
          const lg = meta.league_id;
          if (lg) trackSpoiler(lg, `league_quiz | league: ${lg}`, { league_id: lg });
          return;
        }
        const cls =
          gId === 'answers' && hasCssClass(d, 'fa-adetails')
            ? 'fa-acard'
            : gId === 'trivia'
              ? 'fa-qcard'
              : '';
        const card = cls && findAncestor(d, (n) => tagOf(n) === 'ARTICLE' && hasCssClass(n, cls));
        for (const a of card?.querySelectorAll?.('a[href]') || []) {
          const mode = matchDailyGame(getControlTargetHref(a));
          if (mode) {
            return trackSpoiler(mode, gId === 'answers' ? getAnswersSurface() : 'trivia_hub', {
              to_game: mode,
            });
          }
        }
      },
      true
    );

    const replayLb = () =>
      globalThis.navigator?.onLine !== false &&
      safeTry(() => localStorage.getItem('fa_daily_lb_sync_queue_v1'))?.length > 2 &&
      window.FootyUI?.replayPendingDailyLeaderboardSync?.()?.catch?.(() => {});
    const replayPushPlayed = () => {
      if (globalThis.navigator?.onLine === false) return;
      const raw = safeTry(() => localStorage.getItem('footy_v2_reminder_prefs'));
      if (!raw || !raw.includes('"pushEnabled":true')) return;
      const prefs = safeTry(() => JSON.parse(raw));
      const ui = window.FootyUI;
      const today = ui?.todayStr?.();
      if (!prefs?.pushEnabled || !today || prefs.lastSyncedPlayedUtcDate === today) return;
      if (safeTry(() => ui.FootyDailyProgress?.getSnapshot?.({ context: 'hub' })?.completed) > 0) {
        Promise.resolve(ui.syncPushPlayedToday?.(today)).catch(() => {});
      }
    };
    if (typeof window < 'u') {
      window.addEventListener?.('online', replayLb);
      window.addEventListener?.('online', replayPushPlayed);
      const doc = D();
      doc?.addEventListener?.('visibilitychange', () => {
        if (doc.visibilityState === 'visible') replayPushPlayed();
      });
      const sw = globalThis.navigator?.serviceWorker;
      if (sw && typeof sw.addEventListener === 'function') {
        sw.addEventListener('message', (ev) => {
          const data = ev?.data;
          if (!data || data.type !== 'PUSH_SUBSCRIPTION_ROTATED') return;
          const endpoint = typeof data.endpoint === 'string' ? data.endpoint.trim() : '';
          if (!endpoint) return;
          const raw = safeTry(() => localStorage.getItem('footy_v2_reminder_prefs'));
          if (!raw || !raw.includes('"pushEnabled":true')) return;
          const prefs = safeTry(() => JSON.parse(raw));
          if (!prefs?.pushEnabled || prefs.pushEndpoint === endpoint) return;
          prefs.pushEndpoint = endpoint;
          safeTry(() => localStorage.setItem('footy_v2_reminder_prefs', JSON.stringify(prefs)));
        });
      }
      replayLb();
      replayPushPlayed();
      installClientRumErrorBeacon();
    }
  }

  const RUM_ENDPOINT = 'https://ops.playmaker.best/api/obs/rum';
  const RUM_PROD_HOSTS = new Set(['playmaker.best', 'www.playmaker.best']);
  const RUM_MAX_REPORTS_PER_PAGE = 5;

  function stripRumUrl(raw) {
    const s = typeof raw === 'string' ? raw.trim() : '';
    if (!s) return '';
    return s.split(/[?#]/)[0].slice(0, 240);
  }

  function installClientRumErrorBeacon(opts = {}) {
    const win = opts.windowObj || (typeof window !== 'undefined' ? window : null);
    if (!win || typeof win.addEventListener !== 'function') return false;
    if (!opts.force && win.__faRumInstalled) return false;
    const host = String(win.location?.hostname || '').toLowerCase();
    if (!opts.allowAnyHost && !RUM_PROD_HOSTS.has(host)) return false;

    const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) return false;

    win.__faRumInstalled = true;
    const seen = new Set();
    let sentCount = 0;

    const report = (kind, rawMsg, rawSource, line, col) => {
      if (sentCount >= RUM_MAX_REPORTS_PER_PAGE) return false;
      const message = String(rawMsg || '')
        .replace(/[\r\n\t]+/g, ' ')
        .trim()
        .slice(0, 240);
      const source = stripRumUrl(rawSource);
      if (!message || (message === 'Script error.' && !source)) return false;
      const dedupeKey = `${kind}|${message}|${source}|${line ?? ''}`;
      if (seen.has(dedupeKey)) return false;
      seen.add(dedupeKey);
      sentCount += 1;

      const payload = {
        kind,
        message,
        source,
        line: Number.isFinite(Number(line)) ? Number(line) : null,
        col: Number.isFinite(Number(col)) ? Number(col) : null,
        path: stripRumUrl(win.location?.pathname || '/'),
        version: String(opts.version || runtimeState.assetVersion || '').slice(0, 32),
      };
      try {
        Promise.resolve(
          fetchFn(RUM_ENDPOINT, {
            method: 'POST',
            mode: 'cors',
            keepalive: true,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          })
        ).catch(() => {});
        return true;
      } catch (_) {
        return false;
      }
    };

    win.addEventListener('error', (ev) => {
      if (!ev) return;
      const msg = ev.message || ev.error?.message || '';
      report('error', msg, ev.filename || '', ev.lineno, ev.colno);
    });

    win.addEventListener('unhandledrejection', (ev) => {
      if (!ev) return;
      const reason = ev.reason;
      const msg =
        typeof reason === 'string'
          ? reason
          : reason && typeof reason.message === 'string'
            ? reason.message
            : '';
      report('unhandledrejection', msg, '', null, null);
    });

    return true;
  }

  runtimeState._initDelegatedAnalytics = initDelegatedAnalyticsTracking;
  runtimeState._handleLangSwitch = handleLanguageSwitcherClick;

  // ── Module: src/footy-ui/js/outreach-referral.js ──
  // Cookieless outreach email referral landing counter (lazy-loaded on game pages)

  const OUTREACH_UTM_MEDIUMS = new Set([
    'email',
    'organic_social',
    'organic_video',
    'referral',
    'social',
    'outreach_email',
    'outreach_social_dm',
    'outreach_web_form',
    'shorts',
    'reels',
    'comment_reply',
  ]);
  const GENERIC_OUTREACH_UTM_MEDIUMS = new Set([
    'email',
    'organic_social',
    'organic_video',
    'referral',
  ]);
  const OUTREACH_SCOPED_CAMPAIGN_RE =
    /^(?:partner_outreach_[a-z0-9_]+|[a-z0-9_]+_(?:daily|reply))$/;

  function isSupportedOutreachAttribution(utmMedium, utmCampaign) {
    if (!OUTREACH_UTM_MEDIUMS.has(utmMedium)) return false;
    if (GENERIC_OUTREACH_UTM_MEDIUMS.has(utmMedium)) {
      return OUTREACH_SCOPED_CAMPAIGN_RE.test(String(utmCampaign || ''));
    }
    return true;
  }
  const OUTREACH_PROD_HOST_RE = /^(?:www\.)?playmaker\.best$/;
  const OUTREACH_DWELL_MS = 1500;
  const OUTREACH_INTERACTION_EVENTS = ['pointerdown', 'keydown', 'scroll'];
  const OUTREACH_BOT_UA_RE =
    /HeadlessChrome|PhantomJS|Playwright|Puppeteer|Selenium|WebDriver|SlimerJS|CasperJS|jsdom|Mimecast|Proofpoint|Barracuda|SafeLinks|Microsoft Office|ms-office|MSOffice|GoogleImageProxy|Google-Safety|YahooMailProxy|Symantec|TrendMicro|Sophos|IronPort|FortiMail|FireEye|CheckPoint|PaloAlto|Zscaler|UrlScan|LinkPreview|UrlPreview|Slackbot|Discordbot|TelegramBot|Twitterbot|facebookexternalhit|LinkedInBot|Applebot|bingbot|Googlebot|DuckDuckBot|Baiduspider|YandexBot|Sogou|Exabot|ia_archiver|SemrushBot|AhrefsBot|MJ12bot|DotBot|PetalBot|Bytespider|GPTBot|ClaudeBot|CCBot|OAI-SearchBot|PerplexityBot|Amazonbot|DataForSeoBot|curl\/|wget\/|python-requests|python-urllib|httpx|aiohttp|Go-http-client|Apache-HttpClient|okhttp|libwww-perl|Scrapy|axios\/|node-fetch|undici|\b(?:bot|crawler|spider|scraper|scanner|headless|prefetch|prerender|lighthouse|pagespeed|gtmetrix|pingdom|uptimerobot|statuscake)\b/i;

  let hasTrackedOutreachReferral = false;
  let pendingOutreachGate = false;

  function isAutomatedOutreachClient() {
    if (typeof navigator === 'undefined' || !navigator) return false;
    if (navigator.webdriver === true) return true;
    const ua = String(navigator.userAgent || '');
    return Boolean(ua && OUTREACH_BOT_UA_RE.test(ua));
  }

  function isDocumentVisible() {
    if (typeof document === 'undefined' || !document) return false;
    if (typeof document.visibilityState === 'string') {
      return document.visibilityState === 'visible';
    }
    return document.hidden !== true;
  }

  function normalizeOutreachSlug(value, maxLen = 120) {
    const slug = String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return maxLen > 0 && slug.length > maxLen ? slug.slice(0, maxLen).replace(/_+$/, '') : slug;
  }

  function normalizeOutreachRoutePath(pathname) {
    let normalized = String(pathname || '/')
      .trim()
      .split(/[?#]/)[0];
    if (!normalized) return '/';
    if (!normalized.startsWith('/')) normalized = '/' + normalized;
    normalized = normalized.replace(/\/{2,}/g, '/');
    return normalized.slice(0, 200);
  }

  /**
   * Sends a single cookieless, non-identifying aggregate ping per page load when a
   * visible human visitor lands on a production playmaker.best route with a supported
   * outreach/video/social utm_medium and has not yet made a cookie consent decision
   * (FootyConsent.getConsent() === null).
   * Rejects automated clients immediately and defers the fetch until after first visible
   * paint plus either 1500ms of visible dwell or a first visible interaction.
   * Never sends when consent is 'denied' or 'granted', and never includes cookies or user IDs.
   */
  function trackOutreachReferralLanding() {
    if (hasTrackedOutreachReferral || pendingOutreachGate) return false;
    if (typeof FootyConsent === 'undefined' || FootyConsent.getConsent() !== null) return false;
    if (!FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) return false;
    if (typeof window === 'undefined' || !window.location || typeof fetch !== 'function') {
      return false;
    }
    if (isAutomatedOutreachClient()) return false;

    const host = String(window.location.hostname || '').toLowerCase();
    const rawPath = String(window.location.pathname || '/');
    if (
      !OUTREACH_PROD_HOST_RE.test(host) ||
      rawPath.includes('/templates/') ||
      rawPath.endsWith('_template.html')
    ) {
      return false;
    }

    let params;
    try {
      params = new URLSearchParams(window.location.search || '');
    } catch (_) {
      return false;
    }

    const utmMedium = String(params.get('utm_medium') || '')
      .trim()
      .toLowerCase();
    const utmCampaign = normalizeOutreachSlug(params.get('utm_campaign'));
    if (!isSupportedOutreachAttribution(utmMedium, utmCampaign)) return false;

    const utmSource = normalizeOutreachSlug(params.get('utm_source'));
    if (!utmSource) return false;

    const utmContent = normalizeOutreachSlug(params.get('utm_content'));
    const routePath = normalizeOutreachRoutePath(rawPath);
    const locale = getActiveLocale();

    const payload = {
      type: 'outreach_referral',
      date: new Date().toISOString().slice(0, 10),
      utm_source: utmSource,
      utm_medium: utmMedium,
      utm_campaign: utmCampaign,
      utm_content: utmContent,
      locale,
      path: routePath,
      host,
    };

    pendingOutreachGate = true;
    let cleanedUp = false;
    let hasPaintedVisible = false;
    let interactionsBound = false;
    let rafId = null;
    let rafUsesTimeout = false;
    let dwellTimerId = null;
    let dwellStartedAt = null;
    let remainingDwellMs = OUTREACH_DWELL_MS;

    const cancelPendingPaint = () => {
      if (rafId === null) return;
      if (rafUsesTimeout) {
        clearTimeout(rafId);
      } else if (typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
      rafId = null;
      rafUsesTimeout = false;
    };

    const pauseDwellTimer = () => {
      if (dwellTimerId !== null) {
        clearTimeout(dwellTimerId);
        dwellTimerId = null;
      }
      if (dwellStartedAt !== null) {
        const elapsed = Math.max(0, Date.now() - dwellStartedAt);
        remainingDwellMs = Math.max(0, remainingDwellMs - elapsed);
        dwellStartedAt = null;
      }
    };

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      pendingOutreachGate = false;
      cancelPendingPaint();
      pauseDwellTimer();
      if (
        typeof document !== 'undefined' &&
        document &&
        typeof document.removeEventListener === 'function'
      ) {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (typeof window.removeEventListener === 'function') {
        window.removeEventListener('pagehide', cleanup);
        if (interactionsBound) {
          for (const evtName of OUTREACH_INTERACTION_EVENTS) {
            window.removeEventListener(evtName, onUserInteraction, true);
          }
          interactionsBound = false;
        }
      }
    };

    const sendDeferredPing = () => {
      cleanup();
      if (hasTrackedOutreachReferral) return false;
      if (typeof FootyConsent === 'undefined' || FootyConsent.getConsent() !== null) return false;
      if (!isDocumentVisible()) return false;

      hasTrackedOutreachReferral = true;

      const ac = typeof AbortController === 'function' ? new AbortController() : null;
      const timerId = ac
        ? setTimeout(() => {
            try {
              ac.abort();
            } catch (_) {}
          }, 10000)
        : null;
      if (timerId && typeof timerId.unref === 'function') timerId.unref();

      fetch(FEEDBACK_WEBHOOK_URL, {
        method: 'POST',
        mode: 'no-cors',
        credentials: 'omit',
        keepalive: true,
        headers: {
          'Content-Type': 'text/plain;charset=UTF-8',
        },
        body: JSON.stringify(payload),
        ...(ac ? { signal: ac.signal } : null),
      })
        .catch((err) => {
          console.error('Outreach referral:', err);
        })
        .finally(() => {
          if (timerId !== null) clearTimeout(timerId);
        });

      return true;
    };

    const onUserInteraction = (evt) => {
      if (cleanedUp || !hasPaintedVisible || !isDocumentVisible()) return;
      if (
        evt &&
        evt.target &&
        typeof evt.target.closest === 'function' &&
        evt.target.closest('#fa-cookie-consent-banner')
      ) {
        return;
      }
      sendDeferredPing();
    };

    const bindInteractionListeners = () => {
      if (interactionsBound || typeof window.addEventListener !== 'function') return;
      interactionsBound = true;
      for (const evtName of OUTREACH_INTERACTION_EVENTS) {
        window.addEventListener(evtName, onUserInteraction, { capture: true, passive: true });
      }
    };

    const startDwellTimer = () => {
      if (cleanedUp || dwellTimerId !== null || !isDocumentVisible()) return;
      if (typeof FootyConsent === 'undefined' || FootyConsent.getConsent() !== null) {
        cleanup();
        return;
      }
      dwellStartedAt = Date.now();
      dwellTimerId = setTimeout(
        () => {
          dwellTimerId = null;
          dwellStartedAt = null;
          if (cleanedUp) return;
          sendDeferredPing();
        },
        Math.max(0, remainingDwellMs)
      );
      if (dwellTimerId && typeof dwellTimerId.unref === 'function') dwellTimerId.unref();
    };

    const scheduleVisiblePaint = () => {
      if (cleanedUp || hasPaintedVisible || rafId !== null || !isDocumentVisible()) return;
      if (typeof FootyConsent === 'undefined' || FootyConsent.getConsent() !== null) {
        cleanup();
        return;
      }
      const onFirstVisiblePaint = () => {
        rafId = null;
        rafUsesTimeout = false;
        if (cleanedUp) return;
        if (
          hasTrackedOutreachReferral ||
          typeof FootyConsent === 'undefined' ||
          FootyConsent.getConsent() !== null
        ) {
          cleanup();
          return;
        }
        if (!isDocumentVisible()) return;
        hasPaintedVisible = true;
        bindInteractionListeners();
        startDwellTimer();
      };

      if (typeof window.requestAnimationFrame === 'function') {
        rafUsesTimeout = false;
        rafId = window.requestAnimationFrame(onFirstVisiblePaint);
      } else {
        rafUsesTimeout = true;
        rafId = setTimeout(onFirstVisiblePaint, 0);
        if (rafId && typeof rafId.unref === 'function') rafId.unref();
      }
    };

    const onVisibilityChange = () => {
      if (cleanedUp) return;
      if (
        hasTrackedOutreachReferral ||
        typeof FootyConsent === 'undefined' ||
        FootyConsent.getConsent() !== null
      ) {
        cleanup();
        return;
      }
      if (isDocumentVisible()) {
        if (!hasPaintedVisible) {
          scheduleVisiblePaint();
        } else {
          startDwellTimer();
        }
      } else {
        cancelPendingPaint();
        pauseDwellTimer();
      }
    };

    if (
      typeof document !== 'undefined' &&
      document &&
      typeof document.addEventListener === 'function'
    ) {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', cleanup);
    }

    if (isDocumentVisible()) {
      scheduleVisiblePaint();
    }

    return true;
  }

  // ── Module: src/footy-ui/js/feedback.js ──
  // User feedback modal and webhook submission

  let openFeedbackModalHandler = null;
  const _fbPick = (lang, en, es, pt) => (lang === 'pt' ? pt : lang === 'es' ? es : en);
  const getFeedbackPreviewNotice = (lang = getLocale()) =>
    _tKey(
      'feedback_preview_notice',
      _fbPick(
        lang,
        'Preview mode: reports are only sent to the live sheet from playmaker.best.',
        'Modo vista previa: los reportes solo se envían desde playmaker.best.',
        'Modo de pré-visualização: os relatos só são enviados a partir de playmaker.best.'
      )
    );

  const getEmptySupportMessage = (lang) =>
    _fbPick(
      lang,
      'Please enter your message before submitting.',
      'Por favor escribe tu mensaje antes de enviar.',
      'Por favor, escreva sua mensagem antes de enviar.'
    );

  function bindSupportMessageValidation({
    form,
    messageEl,
    statusId,
    emptyMsg,
    showError,
    hideError,
  }) {
    const setMessageInvalid = (isInvalid) => setFieldInvalid(messageEl, statusId, isInvalid);

    messageEl?.addEventListener?.('input', () => {
      if (String(messageEl.value || '').trim()) {
        setMessageInvalid(false);
      }
    });

    form?.addEventListener?.('reset', () => {
      setMessageInvalid(false);
      hideError?.();
    });

    return {
      validateMessage() {
        const message = String(messageEl?.value || '').trim();
        if (!message) {
          showError?.(emptyMsg);
          setMessageInvalid(true);
          messageEl?.focus?.();
          return '';
        }
        setMessageInvalid(false);
        hideError?.();
        return message;
      },
      clearValidation() {
        setMessageInvalid(false);
        hideError?.();
      },
    };
  }

  async function submitFeedbackPayload(rawPayload) {
    const lang = getLocale();
    const host = window.location.hostname;
    const path = window.location.pathname;
    if (host !== 'playmaker.best' && host !== 'www.playmaker.best') {
      toast(
        _fbPick(
          lang,
          'Feedback is only submitted on the live site.',
          'Los comentarios solo se envían en el sitio oficial.',
          'Os comentários só são enviados no site oficial.'
        ),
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

    const result = await fetchGasJson(FEEDBACK_WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(payload),
      timeoutMs: 15000,
    });

    if (!result.ok) {
      const err = new Error(
        result.code === 'invalid_payload'
          ? 'Invalid JSON response'
          : result.message || 'Feedback was not saved'
      );
      err.code = result.code;
      err.retryable = Boolean(result.retryable);
      throw err;
    }

    const data = result.data;
    if (!data || data.status !== 'success') {
      const err = new Error((data && (data.message || data.reason)) || 'Feedback was not saved');
      if (data?.code) err.code = data.code;
      if (data?.retryable) err.retryable = true;
      throw err;
    }

    return { ok: true, data, payload };
  }

  function openFeedback(prefill, opts) {
    if (typeof openFeedbackModalHandler !== 'function') {
      initFeedbackSystem();
    }
    if (typeof openFeedbackModalHandler === 'function') {
      openFeedbackModalHandler(prefill || {}, opts);
    }
  }

  function initFeedbackSystem() {
    if ($id('fa-feedback-modal')) {
      return;
    }
    const lang = getLocale();
    const t = _tKey;

    // Reuse pre-mounted feedback trigger if present, otherwise create it
    let trigger = $id('fa-feedback-btn');
    if (!trigger) {
      trigger = $el('button');
      trigger.type = 'button';
      trigger.className = 'fa-feedback-trigger';
      trigger.id = 'fa-feedback-btn';
      trigger.innerHTML = `
          ${faIconSvg(ICON_RATE_REVIEW, 18, 'shrink-0')}
          <span>${t('feedback', 'Feedback')}</span>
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
    }

    const localePrefix = getLocalePrefix(lang);
    const reportBugPath = `${localePrefix}/report-bug`;
    const contactPath = `${localePrefix}/contact`;
    const reportBugLinkText = t(
      'feedback_report_bug_link',
      _fbPick(lang, 'Report a Bug', 'Reportar un error', 'Relatar um erro')
    );
    const contactLinkText = t(
      'feedback_contact_link',
      _fbPick(lang, 'Contact Us', 'Contacto', 'Contato')
    );
    const submitLabel = t('feedback_submit_btn', 'SUBMIT REPORT');
    const submittingLabel = t('feedback_submitting_btn', 'SUBMITTING...');

    // Create modal
    const modal = $el('div');
    modal.className = 'fa-dialog-backdrop fa-feedback-modal-backdrop hidden';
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
      `<div class="fa-dialog-card fa-feedback-modal-card">` +
      `<button id="fa-feedback-close" aria-label="${t('feedback_close_aria', 'Close')}" class="absolute top-4 right-4 text-on-surface-variant hover:text-white transition-colors" type="button">${faIconSvg(ICON_CLOSE, 22)}</button>` +
      `<h2 id="fa-feedback-title" class="font-headline text-2xl text-accent uppercase italic tracking-wide mb-2">${t('feedback_modal_title_puzzle', '')}</h2>` +
      `<div id="fa-feedback-context-pill" class="fa-feedback-context-pill hidden" aria-live="polite"></div>` +
      `<p id="fa-feedback-subtitle" class="text-on-surface-variant text-xs mb-4">${t('feedback_modal_subtitle', '')}</p>` +
      `<form id="fa-feedback-form" class="space-y-4 text-left" novalidate>` +
      `<div><label for="fa-feedback-category" class="${lblCls}">${t('feedback_category_label', 'Category')}</label>` +
      `<select id="fa-feedback-category" class="fa-feedback-input" required>${cats.map(([v, k]) => `<option value="${v}">${t(k, v)}</option>`).join('')}</select></div>` +
      `<div><label for="fa-feedback-message" class="${lblCls}">${t('feedback_message_label', 'Message')}</label>` +
      `<textarea id="fa-feedback-message" rows="3" class="fa-feedback-input" placeholder="${t('feedback_message_placeholder', '')}" required></textarea></div>` +
      `<div><label for="fa-feedback-email" class="${lblCls}">${t('feedback_email_label', 'Email')}</label>` +
      `<input type="email" id="fa-feedback-email" class="fa-feedback-input" placeholder="${t('feedback_email_placeholder', '')}"></div>` +
      `<div id="fa-feedback-error" class="fa-feedback-error hidden" role="alert"><span id="fa-feedback-error-msg"></span><button type="button" id="fa-feedback-retry" class="fa-feedback-retry-btn">${_fbPick(lang, 'RETRY', 'REINTENTAR', 'TENTAR NOVAMENTE')}</button></div>` +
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

    const showFeedbackError = (msg, isInfo, hideRetry = isInfo) => {
      if (errorMsgEl) errorMsgEl.textContent = msg;
      if (errorBox) {
        errorBox.classList[isInfo ? 'add' : 'remove']('fa-feedback-error--info');
        errorBox.setAttribute('role', isInfo ? 'status' : 'alert');
        errorBox.classList[msg ? 'remove' : 'add']('hidden');
      }
      if (retryBtn) retryBtn.classList[hideRetry ? 'add' : 'remove']('hidden');
    };

    const { validateMessage, clearValidation } = bindSupportMessageValidation({
      form,
      messageEl,
      statusId: 'fa-feedback-error',
      emptyMsg: getEmptySupportMessage(lang),
      showError: (msg) => showFeedbackError(msg, false, true),
      hideError: () => showFeedbackError('', false),
    });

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
          ? t('feedback_modal_title_puzzle', 'REPORT PUZZLE ISSUE')
          : t('feedback_modal_title_general', 'SEND FEEDBACK');
      }

      if (contextPillEl) {
        contextPillEl.textContent = isGamePage
          ? [
              getGameDisplayName(gameId),
              puzzleNum && t('puzzle_pill', `Puzzle #${puzzleNum}`, { num: puzzleNum }),
              isBackInTime && t('feedback_archive_badge', 'Archive'),
              guess && `${t('feedback_guess_label', 'Guess')}: ${guess}`,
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

      selectIfValid(
        categoryEl,
        prefill.category || (isGamePage ? 'Wrong / Missing Answer' : 'Bug Report')
      );

      if (messageEl && typeof prefill.message === 'string' && prefill.message.trim()) {
        messageEl.value = prefill.message;
      }
    };

    // Close modal
    const closeModal = () => {
      modal.classList.add('hidden');
      FootyDialog.close(modal);
    };
    closeBtn?.addEventListener('click', closeModal);

    // Open modal helper
    const openFeedbackModal = (prefillOrTrigger, opts) => {
      const isEl = prefillOrTrigger && typeof prefillOrTrigger.nodeType === 'number';
      const attrCat = isEl && prefillOrTrigger.getAttribute?.('data-feedback-category');
      const prefill = isEl
        ? attrCat
          ? { triggerEl: prefillOrTrigger, category: attrCat }
          : { triggerEl: prefillOrTrigger }
        : prefillOrTrigger || {};
      clearValidation();
      syncContextUI(prefill);
      modal.classList.remove('hidden');
      FootyDialog.open(modal, {
        labelledBy: 'fa-feedback-title',
        triggerEl: prefill.triggerEl || trigger,
        onRequestClose: closeModal,
      });
      const entrySource =
        opts?.entrySource ||
        opts?.entry_source ||
        prefill.entrySource ||
        prefill.entry_source ||
        prefill.triggerEl?._faEntrySourceOverride ||
        '';
      trackEvent('feedback_open', {
        ...(entrySource ? { entry_source: entrySource } : {}),
        extraDetails: activeFeedbackContext.gameId !== 'lobby' ? activeFeedbackContext.gameId : '',
      });
    };

    openFeedbackModalHandler = openFeedbackModal;

    if (!runtimeState.delegatedTriggers) {
      trigger.addEventListener('click', () => openFeedbackModal({ triggerEl: trigger }));

      document.querySelectorAll('[data-action="open-feedback"]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e?.preventDefault?.();
          const attrCat = btn.getAttribute('data-feedback-category');
          openFeedbackModal(attrCat ? { triggerEl: btn, category: attrCat } : { triggerEl: btn });
        });
      });
    }

    // Close on background click
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });

    // Submit form
    const submitFeedback = async () => {
      const message = validateMessage();
      if (!message) return;

      const category = categoryEl ? categoryEl.value : 'Bug Report';
      const email = String(emailEl?.value || '').trim();

      const meta = getActiveGameMetadata();
      const {
        gameId = meta.gameId || 'lobby',
        puzzleNum = meta.puzzleNum,
        puzzleId = meta.puzzleId,
        isBackInTime = meta.isBackInTime,
        guess = '',
      } = activeFeedbackContext;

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
          showFeedbackError(getFeedbackPreviewNotice(), true);
          return;
        }

        showFeedbackError('', false);
        toast(
          _fbPick(
            lang,
            'Report submitted! Thank you.',
            '¡Reporte enviado! Muchas gracias.',
            'Relato enviado! Muito obrigado.'
          ),
          'success'
        );
        trackEvent('feedback_submit', { extraDetails: category });
        if (messageEl) messageEl.value = '';
        if (emailEl) emailEl.value = '';
        closeModal();
      } catch (err) {
        console.error('Feedback:', err);
        showFeedbackError(
          _fbPick(
            lang,
            'Could not send feedback. Your message was preserved — please try again.',
            'No se pudieron enviar tus comentarios. Conservamos tu mensaje — intenta de nuevo.',
            'Não foi possível enviar seu relato. Sua mensagem foi mantida — tente novamente.'
          ),
          false
        );
        toast(
          _fbPick(
            lang,
            'Error submitting feedback. Please try again.',
            'Error al enviar comentarios. Por favor intenta de nuevo.',
            'Erro ao enviar relato. Por favor, tente novamente.'
          ),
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

    retryBtn?.addEventListener('click', submitFeedback);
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

    const lang = getLocale();
    const [categoryEl, emailEl, messageEl, statusEl, submitBtn] = [
      'category',
      'email',
      'message',
      'status',
      'submit',
    ].map((s) => $id(`contact-${s}`));

    const params = getLocationSearchParams();
    const qGame = params.get('game') || '';
    const qPuzzle = params.get('puzzle') || '';
    selectIfValid(categoryEl, params.get('category') || '');

    const okCls = ['fa-support-status--ok'];
    const errCls = ['fa-support-status--error'];
    const showStatus = (msg, isError) => {
      if (!statusEl) return;
      statusEl.textContent = msg;
      if (statusEl.classList) {
        statusEl.classList.remove('hidden', ...okCls, ...errCls);
        statusEl.classList.add(...(isError ? errCls : okCls));
      }
    };
    const hideStatus = () => {
      if (!statusEl) return;
      statusEl.textContent = '';
      if (statusEl.classList) {
        statusEl.classList.remove(...okCls, ...errCls);
        statusEl.classList.add('hidden');
      }
    };
    const { validateMessage } = bindSupportMessageValidation({
      form,
      messageEl,
      statusId: 'contact-status',
      emptyMsg: getEmptySupportMessage(lang),
      showError: (msg) => showStatus(msg, true),
      hideError: hideStatus,
    });

    const submitLabelEl = submitBtn?.querySelector?.('span:not([aria-hidden="true"])') || submitBtn;
    const defaultSubmitLabel =
      submitLabelEl?.textContent ||
      _fbPick(lang, 'Send Message', 'Enviar Mensaje', 'Enviar Mensagem');
    const submittingLabel = _tKey('feedback_submitting_btn', 'SUBMITTING...');
    const previewNotice = getFeedbackPreviewNotice();

    const successMsg = _fbPick(
      lang,
      'Message received! Thank you for contacting Playmaker.',
      '¡Mensaje recibido! Gracias por contactar con Playmaker.',
      'Mensagem recebida! Obrigado por entrar em contato com o Playmaker.'
    );
    const errorMsg = _fbPick(
      lang,
      'Could not send your message right now. Please try again shortly.',
      'No pudimos enviar tu mensaje ahora. Inténtalo de nuevo en unos instantes.',
      'Não foi possível enviar sua mensagem agora. Tente novamente em instantes.'
    );

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const message = validateMessage();
      if (!message) return;
      if (submitBtn) submitBtn.disabled = true;
      if (submitLabelEl) submitLabelEl.textContent = submittingLabel;
      const payload = {
        category: categoryEl ? categoryEl.value : 'General Contact',
        message,
        email: String(emailEl?.value || '').trim(),
        gameId: qGame,
        puzzleNum: qPuzzle ? parseInt(qPuzzle, 10) || qPuzzle : '',
      };
      try {
        const submitFn = resolveSubmitFeedbackFn() || submitFeedbackPayload;
        const res = await submitFn(payload);
        if (res?.skipped || res?.simulated) {
          showStatus(previewNotice, false);
        } else {
          showStatus(successMsg, false);
          const trackParams = { extraDetails: payload.category };
          if (payload.gameId) trackParams.gameId = payload.gameId;
          if (payload.puzzleNum !== '') trackParams.puzzleNum = payload.puzzleNum;
          trackEvent('feedback_submit', trackParams);
          if (messageEl) messageEl.value = '';
        }
      } catch {
        showStatus(errorMsg, true);
      } finally {
        if (submitBtn) submitBtn.disabled = false;
        if (submitLabelEl) submitLabelEl.textContent = defaultSubmitLabel;
      }
    });
  }

  function initReportBugForm() {
    const form = bindSupportFormOnce('report-bug-form');
    if (!form) return;

    const lang = getLocale();
    const t = _tKey;
    const params = getLocationSearchParams();
    const [gameEl, puzzleEl, categoryEl, guessEl, messageEl, emailEl, pillEl, statusEl, submitBtn] =
      [
        'game',
        'puzzle',
        'category',
        'guess',
        'message',
        'email',
        'context-pill',
        'status',
        'submit',
      ].map((s) => $id(`rb-${s}`));

    const gp = (k) => (params.get(k) || '').trim();
    const qGame = gp('game') || gp('gameId');
    const qPuzzle = gp('puzzle') || gp('puzzleNum');
    const qPuzzleId = gp('puzzleId');
    const qGuess = gp('guess');
    const qCategoryRaw = gp('category');
    const qCategory =
      qCategoryRaw.toLowerCase() === 'data' ? 'Player / Transfer Data Error' : qCategoryRaw;
    const qVarReason = gp('varReason').slice(0, 300);
    const isBackInTime = /^(?:1|true)$/.test(gp('backInTime'));

    selectIfValid(gameEl, qGame);
    if (qPuzzle && puzzleEl && /^\d+$/.test(qPuzzle)) puzzleEl.value = qPuzzle;
    if (qGuess && guessEl) guessEl.value = qGuess;
    selectIfValid(categoryEl, qCategory);
    if (qVarReason && messageEl && !String(messageEl.value || '').trim()) {
      const varPrefix = _fbPick(
        lang,
        'VAR rejected my appeal with reason:',
        'El VAR rechazó mi apelación con el motivo:',
        'O VAR rejeitou minha apelação com o motivo:'
      );
      messageEl.value = `${varPrefix} ${qVarReason}`;
    }

    const archiveBadge = t('feedback_archive_badge', 'Archive');
    const guessLabel = t('feedback_guess_label', 'Guess');
    const submitLabel = t('feedback_submit_btn', 'SUBMIT REPORT');
    const submittingLabel = t('feedback_submitting_btn', 'SUBMITTING...');
    const previewNotice = getFeedbackPreviewNotice();
    const successMsg = _fbPick(
      lang,
      'Report submitted! Thank you for helping keep Playmaker accurate.',
      '¡Reporte enviado! Muchas gracias por ayudarnos a mejorar Playmaker.',
      'Relato enviado! Muito obrigado por ajudar a manter o Playmaker preciso.'
    );
    const errorMsg = _fbPick(
      lang,
      'Could not send your report right now. Your message was preserved — please try again.',
      'No se pudo enviar el reporte. Conservamos tu mensaje — intenta de nuevo.',
      'Não foi possível enviar seu relato agora. Sua mensagem foi mantida — tente novamente.'
    );

    const refreshContextPill = () => {
      if (!pillEl || !gameEl) return;
      const gid = gameEl.value;
      const pnum = String(puzzleEl?.value || '').trim();
      const guess = String(guessEl?.value || '').trim();
      if (gid && gid !== 'lobby') {
        const label = gameEl.options?.[gameEl.selectedIndex]?.textContent || gid;
        const parts = [label];
        if (pnum) parts.push(t('puzzle_pill', `Puzzle #${pnum}`, { num: pnum }));
        if (isBackInTime) parts.push(archiveBadge);
        if (guess) parts.push(`${guessLabel}: ${guess}`);
        pillEl.textContent = parts.join(' · ');
        pillEl.classList?.remove('hidden');
      } else {
        pillEl.textContent = '';
        pillEl.classList?.add('hidden');
      }
    };

    refreshContextPill();
    gameEl?.addEventListener?.('change', refreshContextPill);
    puzzleEl?.addEventListener?.('input', refreshContextPill);
    guessEl?.addEventListener?.('input', refreshContextPill);

    const showStatus = (text, ok) => {
      if (!statusEl) return;
      statusEl.textContent = text;
      statusEl.className = `rounded-xl p-3 text-xs font-mono border ${
        ok ? 'fa-support-status--ok' : 'fa-support-status--error'
      }`;
    };
    const hideStatus = () => {
      if (!statusEl) return;
      statusEl.textContent = '';
      statusEl.className = 'hidden rounded-xl p-3 text-xs font-mono';
    };
    const { validateMessage } = bindSupportMessageValidation({
      form,
      messageEl,
      statusId: 'rb-status',
      emptyMsg: getEmptySupportMessage(lang),
      showError: (msg) => showStatus(msg, false),
      hideError: hideStatus,
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const message = validateMessage();
      if (!message) return;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = submittingLabel;
      }

      const rawPuzzle = String(puzzleEl?.value || '').trim();
      const parsedPuzzle = rawPuzzle ? parseInt(rawPuzzle, 10) : 0;
      const parsedPuzzleId =
        qPuzzleId && /^\d+$/.test(qPuzzleId) ? parseInt(qPuzzleId, 10) : parsedPuzzle;

      try {
        const submitFn = resolveSubmitFeedbackFn() || submitFeedbackPayload;
        const res = await submitFn({
          category: categoryEl ? categoryEl.value : 'Bug Report',
          message,
          email: String(emailEl?.value || '').trim(),
          gameId: gameEl?.value || 'lobby',
          puzzleNum: parsedPuzzle,
          puzzleId: parsedPuzzleId,
          isBackInTime,
          guess: String(guessEl?.value || '').trim(),
        });
        if (res?.skipped || res?.simulated) {
          showStatus(previewNotice, true);
        } else {
          showStatus(successMsg, true);
          trackEvent('feedback_submit', {
            extraDetails: categoryEl ? categoryEl.value : 'Bug Report',
            gameId: gameEl?.value || 'report_bug',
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

  // ── Module: src/footy-ui/js/pwa-prompt-buffer.js ──
  // Synchronous beforeinstallprompt buffer and lightweight PWA boot listener
  // shared by shell.js, index.js, and pwa.js so pwa.js stays off the critical boot path.

  const _BIP = 'beforeinstallprompt',
    _AI = 'appinstalled',
    _FV = 'playmaker_pwa_first_visit_utc';

  let _pwaWin = null,
    _pwaLoad = null,
    _pwaTimer = null;

  function hasPwaAutoPromptEligibility() {
    return safeTry(() => {
      const ls = localStorage;
      for (let i = 0; i < ls.length; i++) {
        const k = ls.key(i),
          raw = k?.startsWith('footy_v2_') && ls.getItem(k);
        if (
          raw?.[0] === '{' &&
          /"lastPlayedDate"\s*:\s*"\d{4}-|"(?:current|best|played)"\s*:\s*[1-9]|"history"\s*:\s*\{[^}]/.test(
            raw
          )
        )
          return true;
      }
      const cur = ls.getItem(_FV),
        today = todayStr();
      if (cur?.length === 10 && cur[4] === '-') return cur !== today;
      if (ls.getItem('fa_cookie_consent_v1') || ls.getItem('playmaker_cookie_consent'))
        ls.setItem(_FV, today);
      return false;
    }, false);
  }

  const _canPwaAuto = () =>
    !runtimeState._pi &&
    getDisplayMode() !== 'standalone' &&
    !safeTry(() => Date.now() - +localStorage.getItem('playmaker_pwa_dismissed') < 6048e5, false) &&
    hasPwaAutoPromptEligibility();
  const _pwaCall = (fn, arg) =>
    _canPwaAuto() &&
    _pwaLoad?.().then(
      (m) => m[fn](true, arg),
      () => {}
    );
  const _pwaEnv = () => {
    const u = (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '').toLowerCase();
    return [u, /ip(hone|ad|od)/.test(u) || (/macintosh/.test(u) && navigator.maxTouchPoints > 1)];
  };
  const _pwaOff = (w, p, i) => {
    w?.removeEventListener?.(_BIP, p);
    w?.removeEventListener?.(_AI, i);
  };
  const _pwaClear = () => {
    if (_pwaTimer) clearTimeout(_pwaTimer);
    runtimeState._pp = _pwaTimer = null;
  };
  const _schedulePwaBoot = () => {
    if (!_pwaLoad || !_canPwaAuto()) return;
    if (runtimeState._pp) return _pwaCall('initPWAInstall');
    if (_pwaEnv()[1] && !_pwaTimer)
      _pwaTimer = setTimeout(() => {
        _pwaTimer = null;
        _pwaCall('initPWAInstall', true);
      }, 2500);
  };

  const _onPwaPrompt = (e) => {
    e.preventDefault();
    runtimeState._pp = e;
    _pwaCall('initPWAInstall');
  };

  const _onPwaInstalled = () => {
    runtimeState._pi = true;
    _pwaClear();
    const [u, ios] = _pwaEnv();
    trackEvent('pwa_installed_success', {
      platform: ios ? 'ios' : u.includes('android') ? 'android' : 'desktop',
      install_method: 'native_prompt',
    });
    $id('fa-pwa-banner-wrap')?.remove?.();
  };

  const _detachPwaBoot = () => {
    _pwaClear();
    _pwaOff(_pwaWin, _onPwaPrompt, _onPwaInstalled);
    if (runtimeState._pc === _schedulePwaBoot) runtimeState._pc = null;
    _pwaWin = _pwaLoad = null;
  };

  function ensurePwaPromptBuffer() {
    const w = W();
    if (!w?.addEventListener || _pwaWin === w) return;
    _detachPwaBoot();
    if (!w.__faPwaBuffer) (_pwaWin = w).addEventListener(_BIP, _onPwaPrompt);
  }

  function initPwaBoot(loadPwa) {
    const w = W();
    if (!w || (_pwaWin === w && _pwaLoad)) return;
    if (_pwaWin !== w) _detachPwaBoot();
    _pwaLoad = loadPwa;
    runtimeState._pc = _schedulePwaBoot;

    const buf = w.__faPwaBuffer;
    const installed = buf?.installed;
    if (buf) {
      _pwaOff(w, buf.onPrompt, buf.onInstalled);
      runtimeState._pp = buf.prompt || runtimeState._pp;
      delete w.__faPwaBuffer;
    }

    if (_pwaWin !== w) (_pwaWin = w).addEventListener?.(_BIP, _onPwaPrompt);
    w.addEventListener?.(_AI, _onPwaInstalled);

    if (installed) return _onPwaInstalled();
    _schedulePwaBoot();
  }

  function consumeBufferedInstallPrompt() {
    const p = runtimeState._pp || null;
    _detachPwaBoot();
    return p;
  }

  ensurePwaPromptBuffer();

  // ── Module: src/footy-ui/js/pwa.js ──
  // PWA Service Worker registration & install prompt UI

  const ICON_ADD_BOX = 'M4 4h16v16H4zm8 4v8m-4-4h8';
  const _PWA_ICON_DOWNLOAD = 'M4 17v3h16v-3M7 10l5 5 5-5m-5 5V3';
  const ICON_INSTALL_MOBILE = 'M6 2h12v20H6zm6 16h0';
  const ICON_IOS_SHARE = 'M4 12v9h16v-9M16 6l-4-4-4 4m4-4v13';

  // ────────────────────────────────────────────────────────
  // PWA Service Worker & Install Prompt System
  // ────────────────────────────────────────────────────────
  let deferredInstallPrompt = null;
  let lastInstallMethod = '';
  let listenersWin = null;
  let manualPrompting = false;
  let pendingBannerDisplay = false;
  let pendingSettleTimer = null;
  let pendingPuzzleTimer = null;
  let pendingIosTimer = null;
  let dialogListenerWin = null;
  let pwaI18nPromise = null;
  let pwaI18nLang = '';
  let pendingBannerI18n = false;
  let pendingIosSheetI18n = false;

  const MODAL_SETTLE_DELAY_MS = 300;
  const PUZZLE_COMPLETE_DEFER_MS = 150;
  const PWA_I18N_TIMEOUT_MS = 3000;

  const PWA_FALLBACKS = {
    pwa_badge_app: ['App', 'App', 'App'],
    pwa_banner_desc: [
      'Install for instant daily quizzes & streak tracking!',
      '¡Instálala para jugar los retos diarios al instante y seguir tu racha!',
      'Instale para quizzes diários instantâneos e sequências!',
    ],
    pwa_close_label: ['Close', 'Cerrar', 'Fechar'],
    pwa_dismiss_label: ['Dismiss banner', 'Descartar aviso', 'Dispensar aviso'],
    pwa_fallback_guidance: [
      'Tap your browser settings menu (⋮) and select "Install App" or "Add to Home Screen".',
      'Abre el menú del navegador (⋮) y selecciona "Instalar aplicación" o "Añadir a pantalla de inicio".',
      'Toque no menu do navegador (⋮) e selecione "Instalar aplicativo" ou "Adicionar à tela inicial".',
    ],
    pwa_icon_alt: ['Playmaker Icon', 'Icono de Playmaker', 'Ícone do Playmaker'],
    pwa_install_btn: ['Install', 'Instalar', 'Instalar'],
    pwa_install_label: ['Install App', 'Instalar aplicación', 'Instalar App'],
    pwa_ios_desc: [
      'Install this app on your iPhone or iPad for the best fullscreen arcade experience:',
      'Instala esta app en tu iPhone o iPad para disfrutar del arcade a pantalla completa:',
      'Instale este app no seu iPhone ou iPad para jogar em tela cheia:',
    ],
    pwa_ios_done: ['Got It!', '¡Entendido!', 'Entendi!'],
    pwa_ios_step1_post: [
      "button {icon} in Safari's toolbar",
      '{icon} en la barra de Safari',
      '{icon} na barra do Safari',
    ],
    pwa_ios_step1_pre: ['Tap the', 'Pulsa el botón', 'Toque no botão'],
    pwa_ios_step1_share: ['Share', 'Compartir', 'Compartilhar'],
    pwa_ios_step2_add: [
      'Add to Home Screen',
      'Añadir a pantalla de inicio',
      'Adicionar à Tela de Início',
    ],
    pwa_ios_step2_pre: [
      'Scroll down and tap',
      'Desliza hacia abajo y pulsa',
      'Role para baixo e toque em',
    ],
    pwa_ios_title: ['Install Playmaker', 'Instalar Playmaker', 'Instalar Playmaker'],
  };

  function pwaT(key, vars) {
    const entry = PWA_FALLBACKS[key];
    const lang = getLocale();
    const idx = lang === 'es' ? 1 : lang === 'pt' ? 2 : 0;
    const fallback = entry ? entry[idx] || entry[0] : key;
    let text = uiT(key, vars, fallback);
    if ((!text || text === key) && fallback !== key) text = fallback;
    if (vars && typeof vars === 'object' && text.includes('{')) {
      for (const [k, v] of Object.entries(vars)) {
        text = text.replace(`{${k}}`, String(v));
      }
    }
    return text;
  }

  function getPwaI18nSrc(lang) {
    const ex = (
      document.querySelector?.('script[src*="i18n-shell."]') ||
      document.querySelector?.('script[src*="footy-i18n."]')
    )?.getAttribute?.('src');
    if (ex) return ex.replace(/i18n(?:-shell)?\./, 'i18n-modals.');
    const m = runtimeState.entryScriptUrl?.match(/^(.*\/)footy-(?:shell|ui)\b[^?]*(\?[^#]*)?/);
    return `${m?.[1] || '/games/'}footy-i18n-modals.${lang}.min.js${m?.[2] || ''}`;
  }

  function hasPwaI18nKeys(lang) {
    const dict = typeof window !== 'undefined' && window.FootyI18n?.TRANSLATIONS?.[lang];
    return Boolean(dict && dict.pwa_banner_desc && dict.pwa_ios_desc);
  }

  function needsPwaI18nLoad() {
    if (typeof window === 'undefined' || !window.FootyI18n?.TRANSLATIONS) return false;
    const lang = getLocale();
    if (hasPwaI18nKeys(lang)) return false;
    if (typeof document === 'undefined' || !document.head || !globalThis.HTMLScriptElement) {
      return false;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return typeof globalThis.caches?.match === 'function';
    }
    return true;
  }

  function ensurePwaI18n() {
    if (!needsPwaI18nLoad()) return Promise.resolve(hasPwaI18nKeys(getLocale()));
    const lang = getLocale();
    if (pwaI18nPromise && pwaI18nLang === lang) return pwaI18nPromise;
    pwaI18nLang = lang;
    const src = getPwaI18nSrc(lang);
    pwaI18nPromise = (async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        let cached = null;
        try {
          cached = await globalThis.caches?.match?.(src);
        } catch {}
        if (!cached) {
          pwaI18nPromise = null;
          pwaI18nLang = '';
          return false;
        }
      }
      return new Promise((resolve) => {
        const d = document;
        const s = d.createElement('script');
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          s.remove?.();
          const loaded = hasPwaI18nKeys(lang);
          if (!loaded) {
            pwaI18nPromise = null;
            pwaI18nLang = '';
          }
          resolve(loaded);
        };
        const timer = setTimeout(finish, PWA_I18N_TIMEOUT_MS);
        s.src = src;
        s.async = true;
        s.onload = finish;
        s.onerror = finish;
        d.head.appendChild(s);
      });
    })();
    return pwaI18nPromise;
  }

  function isBlockingModalOpen() {
    if (FootyDialog?.isOpen?.()) return true;
    const resultModal = $id('result-modal');
    if (resultModal && !resultModal.classList?.contains?.('hidden')) return true;
    const settingsModal = $id('fa-settings-modal');
    if (settingsModal && !settingsModal.classList?.contains?.('hidden')) return true;
    const consentBanner = $id('fa-cookie-consent-banner');
    if (
      consentBanner &&
      !consentBanner.classList?.contains?.('hidden') &&
      consentBanner.style?.opacity !== '0'
    ) {
      return true;
    }
    return false;
  }

  function clearPendingSettleTimer() {
    if (pendingSettleTimer) {
      clearTimeout(pendingSettleTimer);
      pendingSettleTimer = null;
    }
  }

  function clearPendingPWABanner() {
    pendingBannerDisplay = false;
    clearPendingSettleTimer();
    if (pendingPuzzleTimer) {
      clearTimeout(pendingPuzzleTimer);
      pendingPuzzleTimer = null;
    }
    if (pendingIosTimer) {
      clearTimeout(pendingIosTimer);
      pendingIosTimer = null;
    }
  }

  function handleDialogChange() {
    if (FootyDialog?.isOpen?.()) {
      clearPendingSettleTimer();
      return;
    }
    if (!pendingBannerDisplay) return;
    clearPendingSettleTimer();
    pendingSettleTimer = setTimeout(() => {
      pendingSettleTimer = null;
      if (!pendingBannerDisplay) return;
      if (
        isAppInstalled() ||
        isPWADismissedRecently() ||
        !_isAutoEligible() ||
        $id('fa-pwa-banner-wrap')
      ) {
        pendingBannerDisplay = false;
        return;
      }
      if (!deferredInstallPrompt && !isIOSDevice()) {
        pendingBannerDisplay = false;
        return;
      }
      if (isBlockingModalOpen()) return;
      pendingBannerDisplay = false;
      mountPWABanner();
    }, MODAL_SETTLE_DELAY_MS);
  }

  function ensureDialogChangeListener() {
    if (typeof window === 'undefined' || !window.addEventListener) return;
    if (dialogListenerWin === window) return;
    dialogListenerWin = window;
    window.addEventListener('footy:dialog-change', handleDialogChange);
  }

  function queuePendingPWABanner() {
    if (isAppInstalled() || isPWADismissedRecently() || $id('fa-pwa-banner-wrap')) {
      return;
    }
    pendingBannerDisplay = true;
    ensureDialogChangeListener();
  }

  function isAppInstalled() {
    return (
      getDisplayMode() === 'standalone' ||
      Boolean(typeof runtimeState !== 'undefined' && runtimeState?._pi)
    );
  }

  const getUA = () =>
    typeof navigator !== 'undefined' ? (navigator.userAgent || '').toLowerCase() : '';
  const isIOSFamily = (ua) =>
    /iphone|ipad|ipod/.test(ua) || (/macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);

  function isIOSDevice() {
    return isIOSFamily(getUA());
  }

  function getIOSBrowser() {
    const ua = getUA();
    if (ua.includes('crios')) return 'chrome';
    if (ua.includes('fxios')) return 'firefox';
    return 'safari';
  }

  function getPWAPlatform() {
    const ua = getUA();
    return isIOSFamily(ua) ? 'ios' : ua.includes('android') ? 'android' : 'desktop';
  }

  function pwaMeta(m, extra) {
    const meta = {
      platform: getPWAPlatform(),
      install_method:
        m ||
        (deferredInstallPrompt ? 'native_prompt' : isIOSDevice() ? 'ios_sheet' : 'fallback_toast'),
    };
    if (extra && typeof extra === 'object') {
      if (extra.entry_source) meta.entry_source = extra.entry_source;
      if (extra.ios_browser) meta.ios_browser = extra.ios_browser;
    }
    return meta;
  }

  const PWA_DISMISSED_KEY = 'playmaker_pwa_dismissed';

  function isPWADismissedRecently() {
    try {
      const d = localStorage.getItem(PWA_DISMISSED_KEY);
      return Boolean(d && Date.now() - +d < 6048e5);
    } catch (e) {
      return false;
    }
  }

  function _isAutoEligible() {
    return typeof hasPwaAutoPromptEligibility === 'function' ? hasPwaAutoPromptEligibility() : true;
  }

  function _drainBufferedEvents() {
    if (typeof window === 'undefined') return { bufferedPrompt: null, bufferedInstalled: false };
    const buf = window.__faPwaBuffer;
    let bufferedPrompt = null;
    let bufferedInstalled = false;
    if (buf && typeof buf === 'object') {
      if (typeof buf.onPrompt === 'function') {
        window.removeEventListener?.('beforeinstallprompt', buf.onPrompt);
      }
      if (typeof buf.onInstalled === 'function') {
        window.removeEventListener?.('appinstalled', buf.onInstalled);
      }
      bufferedPrompt = buf.prompt || null;
      bufferedInstalled = Boolean(buf.installed);
      buf.prompt = null;
      buf.installed = false;
      buf.onPrompt = null;
      buf.onInstalled = null;
      delete window.__faPwaBuffer;
    }
    if (typeof consumeBufferedInstallPrompt === 'function') {
      const modPrompt = consumeBufferedInstallPrompt();
      if (!bufferedInstalled && !bufferedPrompt && modPrompt) {
        bufferedPrompt = modPrompt;
      }
    }
    return { bufferedPrompt, bufferedInstalled };
  }

  function getPWAFallbackTargets(excludeEl) {
    const targets = ['#guess-input'];
    if (typeof document === 'undefined') return targets;
    for (const root of [
      document.querySelector?.('main'),
      document.querySelector?.('header'),
      document.body,
    ]) {
      const el =
        root && FootyDialog.getFocusableElements(root).find((c) => !excludeEl?.contains?.(c));
      if (el && !targets.includes(el)) targets.push(el);
    }
    return targets;
  }

  function removePWABanner(force) {
    const el = $id('fa-pwa-banner-wrap');
    if (el) {
      preserveFocusOnRemoval(el, () => el.remove(), {
        container: el,
        fallbackSelectors: getPWAFallbackTargets(el),
        force: Boolean(force),
      });
    }
  }

  function applyPWACooldown() {
    clearPendingPWABanner();
    try {
      localStorage.setItem(PWA_DISMISSED_KEY, String(Date.now()));
    } catch (e) {}
    removePWABanner();
  }

  function dismissPWAPrompt(installMethod, extra) {
    applyPWACooldown();
    trackEvent('pwa_prompt_dismissed', pwaMeta(installMethod, extra));
  }

  function showPWAFallbackGuidance() {
    const guidance = pwaT('pwa_fallback_guidance');
    toast(guidance);
    FootyAnnouncer?.announce?.(guidance, 'polite');
    return guidance;
  }

  function showIOSInstallSheet(opts = {}, skipI18nLoad = false) {
    if ($id('fa-pwa-ios-modal')) return;
    if (!skipI18nLoad && needsPwaI18nLoad()) {
      if (pendingIosSheetI18n) return;
      pendingIosSheetI18n = true;
      ensurePwaI18n().then(() => {
        pendingIosSheetI18n = false;
        showIOSInstallSheet(opts, true);
      });
      return;
    }
    const fromManual = Boolean(opts?.fromManual);
    const entrySource =
      typeof opts?.entrySource === 'string'
        ? opts.entrySource.trim()
        : typeof opts?.entry_source === 'string'
          ? opts.entry_source.trim()
          : '';
    const iosBrowser = getIOSBrowser();
    const lang = getLocale();
    const shareIconHtml = faIconSvg(ICON_IOS_SHARE, 16, 'fa-pwa-ios-ico-inline');
    const step1PostHtml =
      iosBrowser === 'chrome'
        ? {
            es: `${shareIconHtml} en la barra de Chrome`,
            pt: `${shareIconHtml} na barra do Chrome`,
          }[lang] || `button ${shareIconHtml} in Chrome's address bar`
        : iosBrowser === 'firefox'
          ? {
              es: `${shareIconHtml} en la barra de Firefox`,
              pt: `${shareIconHtml} na barra do Firefox`,
            }[lang] || `button ${shareIconHtml} in Firefox's toolbar`
          : pwaT('pwa_ios_step1_post', { icon: shareIconHtml });

    if (fromManual && typeof window !== 'undefined' && $id('fa-settings-modal')) {
      window.FootyUI?.closeSettingsModal?.();
    }

    const overlay = $el('div');
    overlay.id = 'fa-pwa-ios-modal';
    overlay.className = 'fa-pwa-ios-modal-overlay';
    overlay.setAttribute?.('data-ios-browser', iosBrowser);
    overlay.innerHTML =
      `<div class="fa-pwa-ios-sheet"><div class="fa-pwa-ios-head">` +
      `<div class="fa-pwa-ios-brand">${faIconSvg(ICON_INSTALL_MOBILE, 24, 'fa-pwa-ios-ico')}` +
      `<h3 id="fa-pwa-ios-title" class="fa-pwa-ios-title">${pwaT('pwa_ios_title')}</h3></div>` +
      `<button id="fa-pwa-ios-close" type="button" class="fa-pwa-btn-close" aria-label="${pwaT('pwa_close_label')}">${faIconSvg(ICON_CLOSE, 18)}</button></div>` +
      `<p class="fa-pwa-ios-desc">${pwaT('pwa_ios_desc')}</p>` +
      `<div class="fa-pwa-ios-step"><span class="fa-pwa-ios-step-num">1</span><span>${pwaT('pwa_ios_step1_pre')} <strong>${pwaT('pwa_ios_step1_share')}</strong> ${step1PostHtml}</span></div>` +
      `<div class="fa-pwa-ios-step"><span class="fa-pwa-ios-step-num">2</span><span>${pwaT('pwa_ios_step2_pre')} <strong>${pwaT('pwa_ios_step2_add')}</strong> ${faIconSvg(ICON_ADD_BOX, 16, 'fa-pwa-ios-ico-inline')}</span></div>` +
      `<button id="fa-pwa-ios-done" type="button" class="fa-pwa-btn-install fa-pwa-ios-done">${pwaT('pwa_ios_done')}</button></div>`;
    document.body.appendChild(overlay);
    const iosMeta = pwaMeta('ios_sheet', {
      ...(entrySource ? { entry_source: entrySource } : {}),
      ios_browser: iosBrowser,
    });
    trackEvent('pwa_ios_sheet_shown', iosMeta);

    const q = (id) => overlay.querySelector(`#${id}`) || $id(id);
    let sheetClosed = false;
    const closeSheet = (completed = false) => {
      if (sheetClosed) return;
      sheetClosed = true;
      FootyDialog.close(overlay);
      overlay.remove();
      if (completed) {
        if (!fromManual) applyPWACooldown();
        trackEvent('pwa_ios_guide_completed', iosMeta);
      } else if (!fromManual) {
        dismissPWAPrompt('ios_sheet', entrySource ? { entry_source: entrySource } : undefined);
      } else {
        trackEvent('pwa_prompt_dismissed', iosMeta);
      }
      const a = typeof document !== 'undefined' ? document.activeElement : null;
      if (
        !a ||
        a === document.body ||
        a === document.documentElement ||
        a.isConnected === false ||
        overlay.contains?.(a)
      ) {
        moveFocusSafely(null, getPWAFallbackTargets());
      }
    };
    q('fa-pwa-ios-close')?.addEventListener('click', () => closeSheet(false));
    q('fa-pwa-ios-done')?.addEventListener('click', () => closeSheet(true));
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeSheet(false);
    });
    FootyDialog.open(overlay, {
      labelledBy: 'fa-pwa-ios-title',
      onRequestClose: () => closeSheet(false),
    });
  }

  function mountPWABanner(skipI18nLoad = false) {
    if (isAppInstalled() || isPWADismissedRecently() || $id('fa-pwa-banner-wrap')) {
      pendingBannerDisplay = false;
      clearPendingSettleTimer();
      return;
    }
    if (isBlockingModalOpen()) {
      queuePendingPWABanner();
      return;
    }
    if (!skipI18nLoad && needsPwaI18nLoad()) {
      if (pendingBannerI18n) return;
      pendingBannerI18n = true;
      ensurePwaI18n().then(() => {
        pendingBannerI18n = false;
        mountPWABanner(true);
      });
      return;
    }
    pendingBannerDisplay = false;
    clearPendingSettleTimer();
    const wrap = $el('div');
    wrap.id = 'fa-pwa-banner-wrap';
    wrap.className = 'fa-pwa-banner-wrap';
    const iconPath = '/assets/favicon-192.png';
    wrap.innerHTML =
      `<div class="fa-pwa-banner"><img src="${iconPath}" alt="${pwaT('pwa_icon_alt')}" class="fa-pwa-icon" />` +
      `<div class="fa-pwa-content"><div class="fa-pwa-title">Playmaker <span class="fa-pwa-badge">${pwaT('pwa_badge_app')}</span></div>` +
      `<div class="fa-pwa-desc">${pwaT('pwa_banner_desc')}</div></div>` +
      `<div class="fa-pwa-actions"><button id="fa-pwa-btn-install" class="fa-pwa-btn-install" aria-label="${pwaT('pwa_install_label')}">${faIconSvg(_PWA_ICON_DOWNLOAD, 16)} ${pwaT('pwa_install_btn')}</button>` +
      `<button id="fa-pwa-btn-close" class="fa-pwa-btn-close" aria-label="${pwaT('pwa_dismiss_label')}">${faIconSvg(ICON_CLOSE, 18)}</button></div></div>`;
    document.body.appendChild(wrap);
    trackEvent('pwa_banner_shown', pwaMeta());

    const installBtn = $id('fa-pwa-btn-install');
    const closeBtn = $id('fa-pwa-btn-close');
    let prompting = false;
    installBtn?.addEventListener('click', async () => {
      if (prompting) return;
      const meta = pwaMeta();
      trackEvent('pwa_install_click', meta);
      if (deferredInstallPrompt) {
        const promptEvent = deferredInstallPrompt;
        deferredInstallPrompt = null;
        lastInstallMethod = 'native_prompt';
        prompting = true;
        try {
          await promptEvent.prompt();
          const choice = await promptEvent.userChoice;
          const outcome = choice?.outcome;
          trackEvent('pwa_prompt_outcome', { ...meta, outcome });
          if (outcome === 'accepted') {
            removePWABanner();
          } else {
            applyPWACooldown();
          }
        } catch {
          showPWAFallbackGuidance();
          removePWABanner();
        } finally {
          prompting = false;
        }
      } else if (isIOSDevice()) {
        showIOSInstallSheet();
      } else {
        showPWAFallbackGuidance();
        dismissPWAPrompt('fallback_toast');
      }
    });
    closeBtn?.addEventListener('click', () => dismissPWAPrompt());
  }

  function renderPWABanner() {
    mountPWABanner();
  }

  function getPWAInstallState() {
    const buffered =
      deferredInstallPrompt ||
      (typeof runtimeState !== 'undefined' && runtimeState?._pp) ||
      (typeof window !== 'undefined' && window.__faPwaBuffer?.prompt) ||
      null;
    return {
      installed: isAppInstalled(),
      canPrompt: Boolean(buffered),
      isIOS: isIOSDevice(),
      iosBrowser: isIOSDevice() ? getIOSBrowser() : null,
      platform: getPWAPlatform(),
      displayMode: getDisplayMode(),
    };
  }

  function triggerManualPWAInstall(opts = {}) {
    const entrySource =
      (typeof opts?.entrySource === 'string' && opts.entrySource.trim()) ||
      (typeof opts?.entry_source === 'string' && opts.entry_source.trim()) ||
      'settings_install_row';

    // Ensure listeners are attached and any buffered beforeinstallprompt is drained
    if (typeof window !== 'undefined' && listenersWin !== window) {
      initPWAInstall(true, false, true);
    } else if (!deferredInstallPrompt) {
      const { bufferedPrompt, bufferedInstalled } = _drainBufferedEvents();
      if (bufferedInstalled) {
        if (typeof runtimeState !== 'undefined' && runtimeState) runtimeState._pi = true;
        clearPendingPWABanner();
        removePWABanner();
        return Promise.resolve({ status: 'installed' });
      }
      if (bufferedPrompt) deferredInstallPrompt = bufferedPrompt;
    }

    if (isAppInstalled()) {
      clearPendingPWABanner();
      return Promise.resolve({ status: 'installed' });
    }
    if (manualPrompting) {
      return Promise.resolve({ status: 'busy' });
    }

    const meta = pwaMeta(null, { entry_source: entrySource });
    trackEvent('pwa_install_click', meta);

    if (deferredInstallPrompt) {
      clearPendingPWABanner();
      if (needsPwaI18nLoad()) ensurePwaI18n();
      const promptEvent = deferredInstallPrompt;
      deferredInstallPrompt = null;
      lastInstallMethod = 'native_prompt';
      manualPrompting = true;
      return Promise.resolve()
        .then(() => Promise.resolve(promptEvent.prompt()).then(() => promptEvent.userChoice))
        .then((choice) => {
          const outcome = choice?.outcome;
          trackEvent('pwa_prompt_outcome', { ...meta, outcome });
          clearPendingPWABanner();
          if (outcome === 'accepted') {
            removePWABanner();
          }
          return { status: outcome === 'accepted' ? 'accepted' : 'dismissed' };
        })
        .catch(() => {
          clearPendingPWABanner();
          if (needsPwaI18nLoad()) {
            return ensurePwaI18n().then(() => {
              showPWAFallbackGuidance();
              return { status: 'fallback_toast' };
            });
          }
          showPWAFallbackGuidance();
          return { status: 'fallback_toast' };
        })
        .finally(() => {
          manualPrompting = false;
        });
    }

    if (isIOSDevice()) {
      clearPendingPWABanner();
      if (needsPwaI18nLoad()) {
        return ensurePwaI18n().then(() => {
          clearPendingPWABanner();
          showIOSInstallSheet({ entrySource, fromManual: true }, true);
          return { status: 'ios_sheet' };
        });
      }
      showIOSInstallSheet({ entrySource, fromManual: true }, true);
      return Promise.resolve({ status: 'ios_sheet' });
    }

    clearPendingPWABanner();
    if (needsPwaI18nLoad()) {
      return ensurePwaI18n().then(() => {
        showPWAFallbackGuidance();
        return { status: 'fallback_toast' };
      });
    }
    showPWAFallbackGuidance();
    return Promise.resolve({ status: 'fallback_toast' });
  }

  function initPWAInstall(skipSwReg, immediateIOSBanner, skipAutoBanner = false) {
    if (typeof window === 'undefined') return;
    hasPwaAutoPromptEligibility();

    // Register Service Worker
    if (!skipSwReg && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const swUrl = '/sw.js';
      const registerSW = () => navigator.serviceWorker.register(swUrl).catch(() => {});
      if (document.readyState === 'complete') registerSW();
      else window.addEventListener('load', registerSW, { once: true });
    }

    const handleBeforeInstallPrompt = (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      if (_isAutoEligible()) {
        renderPWABanner();
      }
    };

    const handleAppInstalled = () => {
      deferredInstallPrompt = null;
      clearPendingPWABanner();
      if (typeof runtimeState !== 'undefined' && runtimeState) runtimeState._pi = true;
      trackEvent('pwa_installed_success', pwaMeta(lastInstallMethod || 'native_prompt'));
      removePWABanner();
    };

    const handlePuzzleCompleted = () => {
      if (isAppInstalled() || isPWADismissedRecently() || !_isAutoEligible()) return;
      if (!deferredInstallPrompt && !isIOSDevice()) return;
      if (pendingPuzzleTimer) {
        clearTimeout(pendingPuzzleTimer);
        pendingPuzzleTimer = null;
      }
      const delay = deferredInstallPrompt ? PUZZLE_COMPLETE_DEFER_MS : 2500;
      pendingPuzzleTimer = setTimeout(() => {
        pendingPuzzleTimer = null;
        if (isAppInstalled() || isPWADismissedRecently() || !_isAutoEligible()) return;
        if ($id('fa-pwa-banner-wrap')) return;
        if (isBlockingModalOpen()) {
          queuePendingPWABanner();
          return;
        }
        renderPWABanner();
      }, delay);
    };

    const { bufferedPrompt, bufferedInstalled } = _drainBufferedEvents();

    if (listenersWin !== window) {
      listenersWin = window;
      window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.addEventListener('appinstalled', handleAppInstalled);
    }
    if (needsPwaI18nLoad()) ensurePwaI18n();
    ensureDialogChangeListener();
    if (typeof runtimeState !== 'undefined' && runtimeState) {
      runtimeState._pc = handlePuzzleCompleted;
    }

    if (bufferedInstalled) {
      handleAppInstalled();
      return;
    }

    if (bufferedPrompt) {
      deferredInstallPrompt = bufferedPrompt;
      if (!skipAutoBanner && _isAutoEligible()) {
        renderPWABanner();
      }
    } else if (
      !skipAutoBanner &&
      isIOSDevice() &&
      !isAppInstalled() &&
      !isPWADismissedRecently() &&
      _isAutoEligible()
    ) {
      if (immediateIOSBanner) {
        renderPWABanner();
      } else {
        // Delay slightly so it does not interfere with initial page rendering
        if (pendingIosTimer) clearTimeout(pendingIosTimer);
        pendingIosTimer = setTimeout(() => {
          pendingIosTimer = null;
          if (_isAutoEligible()) renderPWABanner();
        }, 2500);
      }
    }
  }

  // ── Module: src/footy-ui/js/locale-prompt.js ──
  // Lazy browser-locale switch banner (loaded only on first-visit locale mismatch)

  const LOCALE_PROMPT_DISMISSED_KEY = 'playmaker_locale_prompt_dismissed';
  const LOCALE_PROMPT_BANNER_ID = 'fa-locale-prompt-banner';

  const LOCALE_PROMPT_COPY = {
    es: {
      lang: 'es',
      hreflang: 'es',
      regionLabel: 'Sugerencia de idioma',
      message: '¿Prefieres jugar en español?',
      cta: 'Cambiar a Español',
      dismissLabel: 'Cerrar sugerencia de idioma',
    },
    pt: {
      lang: 'pt-BR',
      hreflang: 'pt-BR',
      regionLabel: 'Sugestão de idioma',
      message: 'Prefere jogar em português?',
      cta: 'Mudar para Português',
      dismissLabel: 'Fechar sugestão de idioma',
    },
  };

  const LOCALE_PROMPT_CSS = `
.fa-locale-prompt{width:100%;max-width:100%;box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;gap:.65rem;padding:.5rem .85rem;border-radius:.85rem;border:1px solid rgba(5,150,105,.38);border-left:4px solid #059669;background:#fff;color:#0f172a;box-shadow:0 2px 10px rgba(15,23,42,.06)}
.fa-locale-prompt-msg{margin:0;min-width:0;flex:1 1 auto;font-size:.875rem;font-weight:600;line-height:1.3;color:var(--fa-text-strong,#0f172a)}
.fa-locale-prompt-actions{display:inline-flex;align-items:center;flex-shrink:0;gap:.35rem}
.fa-locale-prompt-cta,.fa-locale-prompt-dismiss{display:inline-flex;align-items:center;justify-content:center;min-height:44px;box-sizing:border-box;cursor:pointer;text-decoration:none}
.fa-locale-prompt-cta{padding:.45rem .85rem;border-radius:.65rem;border:1px solid #065f46;background:#047857;color:#fff;font-family:var(--fa-font-mono,ui-monospace,monospace);font-size:.75rem;font-weight:700;letter-spacing:.03em;text-transform:uppercase;white-space:nowrap;transition:background-color .15s ease,border-color .15s ease}
.fa-locale-prompt-cta:hover{background:#065f46;border-color:#065f46}
.fa-locale-prompt-dismiss{min-width:44px;border-radius:.55rem;border:0;background:transparent;color:var(--fa-text-muted,#475569)}
.fa-locale-prompt-dismiss:hover{color:var(--fa-text-strong,#0f172a);background:var(--fa-surface-subtle-hover-bg,rgba(15,23,42,.06))}
.fa-locale-prompt-cta:focus-visible,.fa-locale-prompt-dismiss:focus-visible{outline:2px solid rgb(var(--fa-accent-rgb,5,150,105));outline-offset:2px}
:root[data-theme='dark'] .fa-locale-prompt{background:rgba(16,185,129,.12);border-color:rgba(16,185,129,.48);border-left-color:#10b981;color:#f8fafc}
:root[data-theme='dark'] .fa-locale-prompt-cta{border-color:#10b981;background:#10b981;color:#022c22}
:root[data-theme='dark'] .fa-locale-prompt-dismiss{color:#cbd5e1}
:root[data-contrast='high'] .fa-locale-prompt{border-width:2px;border-left-width:5px}
@media (max-width:639px){.fa-locale-prompt{gap:.4rem;padding:.4rem .55rem}.fa-locale-prompt-msg{font-size:.8125rem;line-height:1.25}.fa-locale-prompt-cta{padding:.35rem .65rem;font-size:.6875rem;white-space:normal;text-align:center}}
@media (max-width:359px){.fa-locale-prompt{flex-wrap:wrap}.fa-locale-prompt-msg{flex:1 1 100%}.fa-locale-prompt-actions{flex:1 1 100%;justify-content:flex-end}.fa-locale-prompt-cta{flex:1 1 auto}}
`;

  function ensureLocalePromptStyles(doc) {
    const parent = doc?.head || doc?.documentElement;
    if (!parent || typeof doc.createElement !== 'function') return;
    if (doc.querySelector?.('style[data-fa-css="locale-prompt"]')) return;
    const style = doc.createElement('style');
    style.setAttribute?.('data-fa-css', 'locale-prompt');
    style.textContent = LOCALE_PROMPT_CSS;
    parent.appendChild?.(style);
  }

  function showLocalePrompt(targetLocale, opts = {}) {
    const copy = LOCALE_PROMPT_COPY[targetLocale];
    const doc = opts.doc || (typeof document < 'u' ? document : null);
    const i18n = opts.i18n || (typeof FootyI18n < 'u' ? FootyI18n : null);
    const storage =
      opts.storage !== undefined ? opts.storage : typeof localStorage < 'u' ? localStorage : null;
    if (!copy || !doc || !i18n?.getCounterpartUrl) return null;
    if (doc.getElementById?.(LOCALE_PROMPT_BANNER_ID)) return null;
    if (
      targetLocale === 'pt' &&
      typeof i18n.hasPortugueseCounterpart === 'function' &&
      !i18n.hasPortugueseCounterpart()
    ) {
      return null;
    }

    const targetHref = i18n.getCounterpartUrl(targetLocale);
    if (!targetHref) return null;

    ensureLocalePromptStyles(doc);

    const banner = doc.createElement ? doc.createElement('section') : $el('section');
    banner.id = LOCALE_PROMPT_BANNER_ID;
    banner.className = 'fa-locale-prompt';
    banner.setAttribute?.('role', 'region');
    banner.setAttribute?.('aria-label', copy.regionLabel);
    banner.setAttribute?.('lang', copy.lang);

    const msg = doc.createElement ? doc.createElement('p') : $el('p');
    msg.className = 'fa-locale-prompt-msg';
    msg.textContent = copy.message;

    const actions = doc.createElement ? doc.createElement('div') : $el('div');
    actions.className = 'fa-locale-prompt-actions';

    const cta = doc.createElement ? doc.createElement('a') : $el('a');
    cta.className = 'fa-locale-prompt-cta';
    cta.setAttribute?.('href', targetHref);
    cta.setAttribute?.('hreflang', copy.hreflang);
    cta.setAttribute?.('lang', copy.lang);
    cta.setAttribute?.('data-target-lang', targetLocale);
    cta.textContent = copy.cta;
    cta.addEventListener?.('click', (event) => {
      i18n.setLang?.(targetLocale);
      if (!event?.__faLangSwitchTracked) {
        if (event && typeof event === 'object') event.__faLangSwitchTracked = true;
        const sourceLocale = getLocale();
        const meta = getActiveGameMetadata();
        trackEvent('language_switch_click', {
          gameId: meta.gameId,
          locale: sourceLocale,
          source_locale: sourceLocale,
          target_locale: targetLocale,
          entry_source: 'locale_prompt_banner',
          extraDetails: `from: ${sourceLocale} | to: ${targetLocale}`,
        });
      }
    });

    const dismissBtn = doc.createElement ? doc.createElement('button') : $el('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'fa-locale-prompt-dismiss';
    dismissBtn.setAttribute?.('aria-label', copy.dismissLabel);
    dismissBtn.setAttribute?.('title', copy.dismissLabel);
    dismissBtn.innerHTML = faIconSvg(ICON_CLOSE, 18);
    dismissBtn.addEventListener?.('click', () => {
      try {
        storage?.setItem?.(LOCALE_PROMPT_DISMISSED_KEY, '1');
      } catch {}
      const activeEl = doc.activeElement;
      const focusInside =
        activeEl === dismissBtn ||
        activeEl === cta ||
        activeEl === banner ||
        Boolean(banner.contains?.(activeEl));
      banner.remove?.();
      if (focusInside) {
        const fallbackTarget =
          doc.querySelector?.('main') || doc.querySelector?.('#lang-switcher a') || doc.body;
        focusSafely(fallbackTarget);
      }
    });

    actions.appendChild(cta);
    actions.appendChild(dismissBtn);
    banner.appendChild(msg);
    banner.appendChild(actions);

    const main = doc.querySelector?.('main');
    if (main) {
      if (main.insertBefore) main.insertBefore(banner, main.firstChild || null);
      else main.prepend?.(banner);
    } else {
      const header = doc.querySelector?.('header');
      if (header?.parentNode?.insertBefore) {
        header.parentNode.insertBefore(banner, header.nextSibling || null);
      } else if (doc.body?.insertBefore) {
        doc.body.insertBefore(banner, doc.body.firstChild || null);
      } else {
        doc.body?.appendChild?.(banner);
      }
    }

    return banner;
  }

  // ── Module: src/footy-ui/js/daily-progress.js ──
  // Shared Daily Progress, UTC Midnight Countdown, and Game Suggestions

  const win = () => (typeof window < 'u' ? window : null);

  const getActiveLeagueContext = () => {
    const lm = win()?.FootyLeagueMode;
    const slug = lm?.active?.slug;
    const modes = slug && lm.LEAGUE_MODES?.[slug];
    return slug
      ? { slug, hubUrl: lm.active.hubUrl || '', modes: Array.isArray(modes) ? modes : null }
      : null;
  };

  const cmpNewOrder = (a, b, k = 'isNew') =>
    !!b[k] - !!a[k] || (a[k] && a.puzzleNum - b.puzzleNum) || a.originalIndex - b.originalIndex;

  const STATUS_PRIORITY = { unplayed: 1, in_progress: 2, won: 3, partial: 4, loss: 5 };

  /* global IS_BACK_IN_TIME */
  function isLiveDailyGameRoute() {
    const w = win();
    if (!w || typeof document > 'u') return false;
    const { pathname = '', search = '' } = w.location || {};
    return (
      `${pathname}`.includes('/games/') &&
      !/_[dp]\d+\.html$/i.test(pathname) &&
      w.IS_BACK_IN_TIME !== true &&
      (typeof IS_BACK_IN_TIME > 'u' || IS_BACK_IN_TIME !== true) &&
      !w.FootyLeagueMode?.active &&
      !w.FootyPassAndPlay?.active &&
      !/[?&](?:league=|mode=pass-and-play\b)/i.test(search)
    );
  }

  const readStampedPuzzleDate = (d) =>
    [d, win()?.PUZZLE_DATE, typeof PUZZLE_DATE < 'u' && PUZZLE_DATE].find(
      (v) => parseUtcDate(v) !== null
    ) || '';

  const noop = () => {};
  const isFn = (v) => typeof v === 'function';
  const toggleEv = (t, on, ev, fn) => t?.[`${on ? 'add' : 'remove'}EventListener`]?.(ev, fn);

  // ────────────────────────────────────────────────────────
  // Shared Daily Progress & UTC Midnight Countdown Helper
  // ────────────────────────────────────────────────────────
  const FootyDailyProgress = (() => {
    const toNow = (v) => new Date(v instanceof Date || typeof v === 'number' ? v : Date.now());
    const utcDay = (d) => toNow(d).toISOString().slice(0, 10);
    let bootDate = '';
    const rolloverSubscribers = new Set();
    let activeCountdownCount = 0;
    let lastCountdownSetIntervalRef = null;
    let monitorTimerId = null;
    let monitorSetIntervalRef = null;
    let listenersBound = false;

    const getStampedDate = (explicitDate) =>
      readStampedPuzzleDate(explicitDate) || bootDate || (bootDate = todayStr());

    const hasRolledOver = (explicitDate, nowInput) =>
      utcDay(nowInput) > getStampedDate(explicitDate);

    function notifyEntry(entry, liveDate) {
      if (liveDate <= entry.l) return false;
      const prev = entry.l;
      entry.l = liveDate;
      try {
        entry.c(liveDate, prev, entry.s);
      } catch (_) {}
      return true;
    }

    function checkRollover(nowInput) {
      const liveDate = utcDay(nowInput);
      return [...rolloverSubscribers].reduce((n, e) => notifyEntry(e, liveDate) || n, false);
    }

    const handleVisibilityChange = () => {
      if (typeof document < 'u' && document.visibilityState === 'visible') checkRollover();
    };

    function syncMonitor(clearOnly) {
      const busy =
        clearOnly ||
        (activeCountdownCount > 0 && lastCountdownSetIntervalRef === setInterval) ||
        !rolloverSubscribers.size ||
        typeof setInterval !== 'function';
      if (monitorTimerId !== null && (busy || monitorSetIntervalRef !== setInterval)) {
        clearInterval?.(monitorTimerId);
        monitorTimerId = monitorSetIntervalRef = null;
      }
      if (!busy && monitorTimerId === null) {
        monitorSetIntervalRef = setInterval;
        (monitorTimerId = setInterval(checkRollover, 1000))?.unref?.();
      }
    }

    function setLifecycleListeners(on) {
      if (listenersBound === on) return;
      listenersBound = on;
      if (typeof document < 'u') toggleEv(document, on, 'visibilitychange', handleVisibilityChange);
      toggleEv(win(), on, 'pageshow', checkRollover);
    }

    function subscribeRollover(cb, opts = {}) {
      if (!isFn(cb)) return noop;
      const stampedDate = getStampedDate(opts.puzzleDate);
      const liveDate = todayStr();
      const entry = { c: cb, s: stampedDate, l: opts.immediate ? stampedDate : liveDate };
      rolloverSubscribers.add(entry);
      setLifecycleListeners(true);
      syncMonitor();
      if (opts.immediate) notifyEntry(entry, liveDate);
      return () => {
        if (!rolloverSubscribers.delete(entry) || rolloverSubscribers.size) return;
        syncMonitor(1);
        setLifecycleListeners(false);
      };
    }

    const getMsUntilUtcMidnight = (nowInput) => 864e5 - (+toNow(nowInput) % 864e5);

    function formatUtcCountdown(nowInput) {
      const s = (getMsUntilUtcMidnight(nowInput) / 1e3) | 0;
      return [s / 3600, (s % 3600) / 60, s % 60]
        .map((n) => String(n | 0).padStart(2, '0'))
        .join(':');
    }

    function startUtcCountdown(onTick, opts = 1000, onRollover = null) {
      const rawMs = opts?.intervalMs ?? opts;
      const rolloverCb = isFn(opts) ? opts : (opts?.onRollover ?? onRollover);

      let lastDateStr = todayStr();
      onTick?.(formatUtcCountdown());
      if (typeof setInterval !== 'function') return noop;
      activeCountdownCount++;
      lastCountdownSetIntervalRef = setInterval;
      syncMonitor(1);
      const timerId = setInterval(
        () => {
          const now = Date.now();
          const cur = utcDay(now);
          onTick?.(formatUtcCountdown(now));
          if (cur !== lastDateStr) {
            const prev = lastDateStr;
            lastDateStr = cur;
            if (isFn(rolloverCb)) rolloverCb(cur, prev);
          }
          if (rolloverSubscribers.size) checkRollover(now);
        },
        typeof rawMs === 'number' ? rawMs : 1000
      );
      timerId?.unref?.();
      let stopped;
      return () => {
        if (stopped) return;
        stopped = 1;
        clearInterval?.(timerId);
        activeCountdownCount && activeCountdownCount--;
        syncMonitor();
      };
    }

    const resolveLocale = (opts = {}) => getLocale(opts.lang || opts.locale);

    const winPath = () => String(win()?.location?.pathname || '');

    function inferContext(opts = {}) {
      if (opts.context === 'hub' || opts.context === 'game') return opts.context;
      const p = winPath();
      return p.includes('/games/')
        ? 'game'
        : /^\/(?:index\.html|[a-z]{2}(?:\/(?:index\.html)?)?)?$/i.test(p)
          ? 'hub'
          : 'root';
    }

    const extractGameFile = (g) =>
      g
        ? String(
            typeof g === 'string' ? g : g.file || g.link || (g.id ? `${g.id}.html` : '')
          ).replace(/^.*\//, '')
        : '';

    function resolveGameUrl(gameOrFile, opts = {}) {
      const file = extractGameFile(gameOrFile);
      if (!file) return '#';
      const lang = resolveLocale(opts);
      const prefix = getLocalePrefix(lang);
      const context = inferContext(opts);
      const leagueSlug =
        opts.league ?? (context === 'game' ? getActiveLeagueContext()?.slug || '' : '');
      const suffix =
        leagueSlug && !file.includes('?') ? `?league=${encodeURIComponent(leagueSlug)}` : '';
      const gamesBase =
        context === 'game' && !/^\/(?:[a-z]{2}\/ligas|leagues)\//i.test(winPath())
          ? ''
          : `${prefix}/games/`;
      return `${gamesBase}${file}${suffix}`;
    }

    function resolveHubUrl(opts = {}) {
      const lang = resolveLocale(opts);
      const prefix = getLocalePrefix(lang);
      return inferContext(opts) === 'game'
        ? getActiveLeagueContext()?.hubUrl || (prefix ? `../..${prefix}/` : '/')
        : `${prefix}/`;
    }

    const reg = (id) => GAMES_REGISTRY.find((g) => g.id === id);
    const read = (c, k) => (c?.get ? c.get(k) : c?.[k]);
    const pos = (v) => (v > 0 ? v | 0 : 0);
    const affinity = (s) => (s ? pos(s.played) * 2 + pos(s.won) * 3 + pos(s.streak) * 4 : 0);
    const low = (g) => g.friction === 'low';

    function selectNextCandidates(enriched, excludeGameId, excludedMechanic, dayNum) {
      const base = enriched.filter((g) => !g.isCompleted && g.id !== excludeGameId);
      if (!base.length) return [];

      const rem = [true, false].flatMap((f) => {
        const b = base.filter((g) => low(g) === f);
        const o = b.length ? ((dayNum % b.length) + b.length) % b.length : 0;
        return b.slice(o).concat(b.slice(0, o));
      });

      const tier = (g) =>
        g.status === 'in_progress' ? 0 : g.isNewBoost ? 1 : g.affinityScore > 0 ? 2 : 3;

      rem.sort((a, b) => {
        const t = tier(a);
        return (
          t - tier(b) ||
          (t ? (t === 1 ? a.puzzleNum - b.puzzleNum : 0) : !!b.isNewBoost - !!a.isNewBoost) ||
          b.affinityScore - a.affinityScore
        );
      });

      const picked = [];
      const avoid = (g) =>
        picked.length
          ? picked.some((p) => p.mechanic === g.mechanic)
          : g.mechanic === excludedMechanic;
      while (picked.length < 3 && rem.length) {
        const top = rem[0];
        const t = tier(top);
        const find = (fn) => rem.findIndex((g) => tier(g) === t && fn(g));
        let alt = -1;
        if (t && avoid(top)) {
          alt = find((g) => (!picked.length || low(g) === low(top)) && !avoid(g));
          if (alt < 0 && picked.length && t === 3) alt = find((g) => !avoid(g));
        }
        const [c] = rem.splice(alt < 0 ? 0 : alt, 1);
        c.recReason = [
          'resume',
          'new_launch',
          'affinity',
          alt >= 0 || (!picked.length && excludedMechanic && !avoid(top))
            ? 'diverse_pair'
            : 'daily_rotation',
        ][t];
        picked.push(c);
      }

      return picked;
    }

    function getSnapshot(opts = {}) {
      const lang = resolveLocale(opts);
      const context = inferContext(opts);
      const { excludeGameId = '', games, statusByGameId, statsByGameId, targetDate } = opts;
      const leagueCtx = context === 'game' ? getActiveLeagueContext() : null;
      const liveGames = (Array.isArray(games) && games.length ? games : GAMES_REGISTRY).filter(
        (g) =>
          g && g.status !== 'coming_soon' && (!leagueCtx?.modes || leagueCtx.modes.includes(g.id))
      );
      const storageOpts = leagueCtx ? undefined : { dailyOnly: true };

      let completed = 0;
      const enriched = liveGames.map((game, originalIndex) => {
        let todayStatus = read(statusByGameId, game.id);
        let stats = read(statsByGameId, game.id);
        if (!todayStatus || !stats) {
          try {
            const st = new FootyStorage(game.id, storageOpts);
            const ls = !todayStatus && !stats && st.getLobbyState?.();
            todayStatus ||= ls?.todayStatus || st.getTodayStatus();
            stats ||= ls?.stats || st.getStats?.();
          } catch (_) {}
        }
        const regEntry = reg(game.id);
        const status = todayStatus?.status || 'unplayed';
        const fallbackTitle = game.defaultName || game.name || game.id || '';
        const title =
          (lang !== 'en' && game[`name_${lang}`]) ||
          (game.nameKey ? _tKey(game.nameKey, fallbackTitle, {}, lang) : fallbackTitle);
        const isCompleted = (STATUS_PRIORITY[status] || 0) > 2;
        if (isCompleted) completed++;
        return {
          id: game.id,
          title,
          icon: game.icon || 'sports_soccer',
          color: game.color || game.accentHex || '#059669',
          file: extractGameFile(game),
          url: resolveGameUrl(game, { lang, context, league: leagueCtx?.slug || '' }),
          status,
          todayStatus: todayStatus || { status },
          isCompleted,
          isNew: isNewGame(game, targetDate),
          isNewBoost: isNewGame(game, targetDate, 7),
          puzzleNum: getGamePuzzleNum(game, targetDate),
          mechanic: game.mechanic || regEntry?.mechanic || 'player_search',
          friction: game.friction || regEntry?.friction || 'standard',
          affinityScore: affinity(stats),
          originalIndex,
        };
      });

      const total = enriched.length;
      const remaining = total - completed;
      const nextCandidates = selectNextCandidates(
        enriched,
        excludeGameId,
        (excludeGameId && (enriched.find((g) => g.id === excludeGameId) || reg(excludeGameId)))
          ?.mechanic || '',
        Math.floor((parseUtcDate(targetDate) ?? +toNow(targetDate)) / 864e5)
      );

      return {
        completed,
        total,
        remaining,
        percent: total ? Math.round((completed / total) * 100) : 0,
        allCompleted: total > 0 && !remaining,
        nextGame: nextCandidates[0] || null,
        nextCandidates,
        games: enriched,
        locale: lang,
        league: leagueCtx?.slug || '',
      };
    }

    return {
      getSnapshot,
      getMsUntilUtcMidnight,
      formatUtcCountdown,
      startUtcCountdown,
      subscribeRollover,
      checkRollover,
      hasRolledOver,
      isLiveDailyGameRoute,
      resolveGameUrl,
      resolveHubUrl,
      initRolloverBanner: (opts) =>
        runtimeState._initRolloverBanner ? runtimeState._initRolloverBanner(opts) : noop,
    };
  })();

  const loadDailyProgressUi = _once(() => import('./daily-progress-ui.js'));

  const autoInitSuggestions = () => {
    if ($id('fa-game-suggestions') && globalThis.navigator?.onLine !== false) {
      loadDailyProgressUi().then(
        (m) => m.initGameSuggestions(),
        () => {}
      );
    }
  };

  // ── Module: src/footy-ui/js/daily-progress-ui.js ──
  // Daily rollover banner & game suggestions UI helpers (lazy-loaded on non-game shell pages)

  const _dpWin = () => (typeof window < 'u' ? window : null);
  const ICON_REFRESH = 'M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6';
  const _dpNoop = () => {};
  const B_ID = 'fa-daily-rollover-banner';

  let stopDailyRolloverMonitor = null;

  function initDailyRolloverBanner(opts = {}) {
    try {
      stopDailyRolloverMonitor?.();
    } catch (_) {}
    stopDailyRolloverMonitor = null;
    const w = _dpWin();
    if (typeof document > 'u' || !w) return _dpNoop;
    const isOffline = () => w.navigator?.onLine === false;
    const removeBanner = () => {
      const el = $id(B_ID);
      el?.remove ? el.remove() : el?.parentNode?.removeChild?.(el);
    };
    const explicitStamped = readStampedPuzzleDate(opts.puzzleDate);
    const getMain = () => opts.container || document.querySelector?.('main');
    if (!opts.force && (!isLiveDailyGameRoute() || (!explicitStamped && !getMain()))) {
      removeBanner();
      return _dpNoop;
    }

    const stampedDate = explicitStamped || todayStr();
    let dismissedForDate = '';

    const renderBanner = (liveDate) => {
      if ($id(B_ID)) return;
      const b = $el('aside');
      b.id = B_ID;
      b.className = 'fa-rollover-banner';
      b.setAttribute('role', 'status');
      b.setAttribute('aria-live', 'polite');
      b.setAttribute('data-stamped-date', stampedDate);
      b.setAttribute('data-live-date', liveDate);
      b.innerHTML =
        `<div class="fa-rollover-banner-copy"><strong class="fa-rollover-banner-title">${escapeStatsHtml(uiT('rollover_title', "Today's new puzzle is live!"))}</strong><span class="fa-rollover-banner-desc">${escapeStatsHtml(uiT('rollover_desc', "Refresh to play today's daily puzzle."))}</span></div>` +
        `<div class="fa-rollover-banner-actions"><button type="button" id="fa-rollover-refresh-btn" class="fa-rollover-banner-cta">${faIconSvg(ICON_REFRESH, 15, 'shrink-0')}<span>${escapeStatsHtml(uiT('rollover_cta', "Play Today's Puzzle"))}</span></button>` +
        `<button type="button" id="fa-rollover-dismiss-btn" class="fa-rollover-banner-dismiss" aria-label="${escapeStatsHtml(uiT('rollover_dismiss', 'Dismiss'))}">${faIconSvg(ICON_CLOSE, 16, 'shrink-0')}</button></div>`;

      const on = (sel, fn) => toggleEv(b.querySelector?.(sel), 1, 'click', fn);
      on('#fa-rollover-refresh-btn', () => {
        if (isOffline()) return removeBanner();
        trackEvent('daily_rollover_banner_refresh', {
          date_key: stampedDate,
          extraDetails: `stamped_date: ${stampedDate} | live_date: ${liveDate}`,
          locale: getLocale(),
        });
        opts.onRefresh ? opts.onRefresh(liveDate, stampedDate) : w.location?.reload?.();
      });
      on('#fa-rollover-dismiss-btn', () => {
        dismissedForDate = liveDate;
        removeBanner();
      });

      (getMain() || document.body)?.appendChild?.(b);
    };

    const checkRollover = () => {
      if ((!opts.force && !isLiveDailyGameRoute()) || isOffline()) return removeBanner();
      const liveDate = todayStr();
      if (liveDate > stampedDate && dismissedForDate !== liveDate) renderBanner(liveDate);
    };

    checkRollover();

    const unsubscribeRollover = FootyDailyProgress.subscribeRollover(checkRollover, {
      puzzleDate: stampedDate,
    });
    const bindNet = (on) => {
      toggleEv(w, on, 'online', checkRollover);
      toggleEv(w, on, 'offline', removeBanner);
    };
    bindNet(1);

    const stop = () => {
      unsubscribeRollover?.();
      bindNet();
      if (stopDailyRolloverMonitor === stop) stopDailyRolloverMonitor = null;
    };
    return (stopDailyRolloverMonitor = stop);
  }

  const SUGGESTION_ACCENT_HUE_BY_HEX = {
    '#00f0ff': 'cyan',
    '#059669': 'green',
    '#39ff14': 'green',
    '#f59e0b': 'amber',
    '#a3e635': 'lime',
    '#e879f9': 'fuchsia',
    '#0ea5e9': 'cyan',
    '#38bdf8': 'sky',
    '#f97316': 'orange',
    '#10b981': 'emerald',
    '#c084fc': 'purple',
    '#a855f7': 'purple',
    '#ff6699': 'pink',
    '#ff94b8': 'pink',
    '#ec4899': 'pink',
    '#06b6d4': 'teal',
    '#f43f5e': 'rose',
    '#fb7185': 'rose',
    '#0284c7': 'blue',
    '#a5b4fc': 'indigo',
    '#818cf8': 'indigo',
    '#6366f1': 'indigo',
    '#4338ca': 'indigo',
  };

  const suggestionAccentClass = (game) => {
    const hue =
      game?.hue ||
      SUGGESTION_ACCENT_HUE_BY_HEX[
        String(game?.color || '')
          .trim()
          .toLowerCase()
      ] ||
      'emerald';
    return `fa-accent-${hue}`;
  };

  let stopSuggestionsRollover = null;

  function initGameSuggestions(opts = {}) {
    if (typeof document > 'u') return;
    const containerId = opts.containerId || 'fa-game-suggestions';
    const container = $id(containerId);
    if (!container) return;

    const resolvedCurrentGame =
      (typeof opts.currentGame === 'string' && opts.currentGame) ||
      container.getAttribute?.('data-current-game') ||
      _dpWin()?.GAME_ID ||
      '';
    const excludedGame =
      opts.excludeCurrentGame === false || opts.currentGame === null || opts.currentGame === ''
        ? ''
        : resolvedCurrentGame;
    const lang = getLocale();
    const ctxOpts = { context: 'game', lang };
    const snap = opts.snapshot || FootyDailyProgress.getSnapshot(ctxOpts);
    const homeUrl = FootyDailyProgress.resolveHubUrl(ctxOpts);
    const newText = uiT('badge_new', 'NEW ✨');
    const statusBadges = {
      won: ['solved', uiT('badge_solved', 'SOLVED ✅')],
      partial: ['partial', uiT('badge_partial', 'PARTIAL ⚡')],
      loss: ['failed', uiT('badge_failed', 'MISSED ❌')],
      in_progress: ['inprogress', uiT('badge_in_progress', 'IN PROGRESS ⏳')],
    };

    const otherGames = snap.games
      .filter((g) => !excludedGame || g.id !== excludedGame)
      .map((g) => ({ ...GAMES_REGISTRY.find((r) => r.id === g.id), ...g }))
      .sort(
        (a, b) =>
          (STATUS_PRIORITY[a.status] || 1) - (STATUS_PRIORITY[b.status] || 1) || cmpNewOrder(a, b)
      );

    const cardsHtml = otherGames
      .map((game) => {
        const sb = statusBadges[game.status];
        const accentClass = suggestionAccentClass(game);
        return (
          `<a href="${game.url}" class="fa-suggestion-card" data-game-id="${game.id}" data-status="${game.status}" data-is-new="${!!game.isNew}">` +
          `<div class="fa-suggestion-icon-wrap ${accentClass}"><span class="material-symbols-outlined fa-suggestion-icon" aria-hidden="true">${game.icon}</span></div>` +
          `<div class="fa-suggestion-content"><div class="fa-suggestion-title-row"><span class="fa-suggestion-title ${accentClass}">${uiT(game.nameKey, game.defaultName)}</span>` +
          `<div class="fa-suggestion-badges">${game.isNew ? `<span class="fa-suggestion-badge-new fa-new-game-tag">${newText}</span>` : ''}${sb ? `<span class="fa-suggestion-badge-${sb[0]}">${sb[1]}</span>` : ''}</div></div><p class="fa-suggestion-tagline">${uiT(game.taglineKey, game.defaultTagline)}</p></div></a>`
        );
      })
      .join('');

    const leaguesStripHtml = container.querySelector?.('.fa-suggestions-leagues')?.outerHTML || '';

    container.innerHTML =
      `<section class="fa-suggestions-wrapper"><div class="fa-suggestions-header"><span class="material-symbols-outlined text-sm text-accent" aria-hidden="true">grid_view</span><h3>${uiT('more_daily_challenges', 'MORE DAILY CHALLENGES')}</h3></div>` +
      `<div class="fa-suggestions-grid">${cardsHtml}</div>${leaguesStripHtml}<div class="fa-suggestions-back mt-4 text-center"><a href="${homeUrl}" class="inline-flex items-center justify-center min-w-[24px] min-h-[28px] py-1 px-1.5">${uiT('back_to_playmaker', '← Back to Playmaker')}</a></div></section>`;

    container.querySelectorAll('.fa-suggestion-card').forEach((card, index) => {
      toggleEv(card, 1, 'click', () => {
        trackEvent('game_suggestion_click', {
          from_game: resolvedCurrentGame,
          to_game: card.getAttribute('data-game-id'),
          target_status: card.getAttribute('data-status') || 'unplayed',
          sort_rank: index + 1,
          locale: lang,
        });
      });
    });

    stopSuggestionsRollover?.();
    stopSuggestionsRollover = FootyDailyProgress.subscribeRollover(() =>
      initGameSuggestions({
        containerId,
        currentGame: isLiveDailyGameRoute() ? null : excludedGame,
      })
    );
  }

  function bootDailyProgressUi() {
    initGameSuggestions();
    initDailyRolloverBanner();
  }

  runtimeState._initRolloverBanner = initDailyRolloverBanner;

  // ── Module: src/footy-ui/js/share-transport.js ──
  // Lightweight, zero-UI-dependency share transport, clipboard fallback, and UTM helper module.
  // Imported by both footy-shell (lobby/static) and footy-ui (gameplay) lazy share chunks.

  const _stClean = (v) =>
    String(v ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');

  const _stStripUrl = (text, url) => {
    const raw = String(text ?? '');
    const t = String(url ?? '').trim();
    if (!raw || !t) return raw.trim();
    const lines = raw.split('\n');
    return lines.length > 1 && lines[lines.length - 1].trim().replace(/^🔗\s*/, '') === t
      ? lines.slice(0, -1).join('\n').trim() || raw.trim()
      : raw.trim();
  };

  const _stNav = (n) => n || (typeof navigator !== 'undefined' ? navigator : null);
  const _stWin = (w) => w || (typeof window !== 'undefined' ? window : null);

  function isMobileOrTouchDevice(navObj, winObj) {
    const nav = _stNav(navObj);
    if (!nav) return false;
    if (
      nav.maxTouchPoints > 0 ||
      /Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(
        nav.userAgent || ''
      )
    ) {
      return true;
    }
    try {
      return Boolean(_stWin(winObj)?.matchMedia?.('(pointer: coarse)')?.matches);
    } catch (_) {
      return false;
    }
  }

  function copyTextViaExecCommand(text) {
    const str = String(text ?? '');
    if (!str) return false;
    try {
      const doc = typeof document !== 'undefined' ? document : null;
      if (doc?.body && doc.createElement) {
        const ta = doc.createElement('textarea');
        ta.value = str;
        ta.setAttribute?.('readonly', '');
        if (ta.style) ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
        doc.body.appendChild(ta);
        let ok = false;
        try {
          ta.select?.();
          try {
            ta.setSelectionRange?.(0, str.length);
          } catch (_) {}
          ok = Boolean(doc.execCommand?.('copy'));
        } finally {
          ta.remove ? ta.remove() : (ta.parentNode || doc.body)?.removeChild?.(ta);
        }
        return ok;
      }
    } catch (_) {}
    return false;
  }

  function openExternalPopup(url, opts) {
    let popup = null;
    try {
      popup =
        typeof opts?.openImpl === 'function'
          ? opts.openImpl(url, '_blank')
          : (_stWin(opts?.windowObj)?.open?.(url, '_blank') ?? null);
    } catch (_) {}
    const opened = Boolean(popup && !popup.closed);
    if (opened) {
      try {
        popup.opener = null;
      } catch (_) {}
    }
    return { opened, popup };
  }

  async function copyTextWithFallback(text, navObj) {
    const str = String(text ?? '');
    if (!str) return false;
    const nav = _stNav(navObj);
    try {
      if (nav?.clipboard?.writeText) {
        await nav.clipboard.writeText(str);
        return true;
      }
    } catch (_) {}
    return copyTextViaExecCommand(str);
  }

  function appendSocialUtm(urlStr, opts) {
    if (!urlStr || typeof urlStr !== 'string') return urlStr || '';
    const cfg = opts || {};
    const src = _stClean(cfg.utmSource ?? cfg.source);
    if (!src) return urlStr;
    const med = _stClean(cfg.utmMedium ?? cfg.medium) || 'social_share';
    const camp = _stClean(cfg.utmCampaign ?? cfg.campaign);
    const entries = [
      ['utm_source', src],
      ['utm_medium', med],
    ];
    if (camp) entries.push(['utm_campaign', camp]);
    try {
      const u = new URL(urlStr);
      entries.forEach(([k, v]) => u.searchParams.set(k, v));
      return u.toString();
    } catch (_) {
      const [before, hash = ''] = urlStr.split('#');
      const [base, q = ''] = before.split('?');
      const pairs = q
        ? q.split('&').filter((p) => p && !/^utm_(?:source|medium|campaign)=/i.test(p))
        : [];
      entries.forEach(([k, v]) => pairs.push(`${k}=${encodeURIComponent(v)}`));
      return `${base}?${pairs.join('&')}${hash ? `#${hash}` : ''}`;
    }
  }

  async function executeWebShareOrCopy(opts) {
    const cfg = opts || {};
    const nav = _stNav(cfg.navigatorObj);
    const win = _stWin(cfg.windowObj);
    const baseUrl = cfg.url ?? '';
    const baseText = cfg.text ?? '';
    const shareUrl = cfg.shareUrl ?? baseUrl;
    const clipUrl = cfg.clipboardUrl ?? baseUrl;
    const clipText = cfg.clipboardText ?? baseText;

    if (
      !cfg.forceClipboard &&
      typeof nav?.share === 'function' &&
      isMobileOrTouchDevice(nav, win)
    ) {
      const text = _stStripUrl(cfg.shareText ?? baseText, shareUrl);
      try {
        const payload = { title: cfg.title || 'Playmaker', text };
        if (shareUrl) payload.url = shareUrl;
        await nav.share(payload);
        return { method: 'web_share', text, url: shareUrl };
      } catch (err) {
        if (err?.name === 'AbortError') return { method: 'cancelled', text, url: shareUrl };
      }
    }

    const copied = await copyTextWithFallback(clipText, nav);
    return { method: copied ? 'clipboard' : 'failed', copied, text: clipText, url: clipUrl };
  }

  const _copyBtnTimers = new WeakMap();
  const _copyBtnDefaultHtml = new WeakMap();

  function triggerCopyButtonConfirmation(btn, opts) {
    if (!btn) return;
    const cfg = opts || {};
    const cls = 'is-copied';
    const attr = 'data-copied';
    const label = cfg.label || (cfg.lang === 'es' || cfg.lang === 'pt' ? 'COPIADO ✓' : 'COPIED ✓');
    const durationMs = +cfg.durationMs > 0 ? +cfg.durationMs : 2000;
    const cl = btn.classList;
    if (!cl?.contains?.(cls)) {
      _copyBtnDefaultHtml.set(btn, btn.innerHTML);
    }
    cl?.add?.(cls);
    btn.setAttribute?.(attr, 'true');
    btn.innerHTML =
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>' +
      ` <span>${label}</span>`;
    const prevTimer = _copyBtnTimers.get(btn);
    if (prevTimer) clearTimeout(prevTimer);
    const timerId = setTimeout(() => {
      _copyBtnTimers.delete(btn);
      const target = typeof cfg.resolveBtn === 'function' ? cfg.resolveBtn() : btn;
      if (!target) return;
      target.classList?.remove?.(cls);
      target.removeAttribute?.(attr);
      const defaultHtml = _copyBtnDefaultHtml.get(btn);
      if (typeof defaultHtml === 'string') {
        target.innerHTML = defaultHtml;
      }
      _copyBtnDefaultHtml.delete(btn);
    }, durationMs);
    _copyBtnTimers.set(btn, timerId);
  }

  // ── Module: src/footy-ui/js/daily-scorecard-share.js ──
  // Shared Daily Scorecard text + lazy PNG sharing module

  const _ui = () =>
    typeof window !== 'undefined' && window.FootyUI
      ? window.FootyUI
      : typeof globalThis !== 'undefined'
        ? globalThis.FootyUI
        : null;

  const _scTr = (key, fallback, params, lang) =>
    typeof globalThis.FootyI18n !== 'undefined' && typeof globalThis.FootyI18n.tr === 'function'
      ? globalThis.FootyI18n.tr(key, fallback, params, lang)
      : fallback;

  const _scTitle = (lang) =>
    _scTr('daily_scorecard_title', 'Playmaker Daily Scorecard', null, lang);

  function _resolveScorecardContext(cfg) {
    const lang = getLocale(cfg.lang);
    const dp = _ui()?.FootyDailyProgress || FootyDailyProgress;
    const snapshot = cfg.snapshot ||
      dp?.getSnapshot?.({ context: cfg.context || 'hub', lang }) || {
        completed: 0,
        total: getActiveDailyGameCount(),
        games: [],
      };
    const arcadeStreak =
      typeof cfg.arcadeStreak === 'number'
        ? cfg.arcadeStreak
        : Number(getArcadeStreakState()?.current) || 0;
    return { lang, snapshot, arcadeStreak };
  }

  function _trackScorecardShare(
    method,
    shareChannel,
    shareSurface,
    shareUrl,
    snapshot,
    streak,
    locale,
    extra
  ) {
    const payload = {
      method,
      shareChannel,
      share_surface: shareSurface,
      shareUrl,
      daily_completed: snapshot.completed,
      streak,
      arcade_streak: streak,
      locale,
      ...extra,
    };
    const spy = _ui()?.trackEvent;
    if (spy && spy !== trackEvent) {
      return spy('daily_scorecard_share', payload);
    }
    return trackEvent('daily_scorecard_share', payload);
  }

  function buildDailyScorecardUrl(lang, utmSource) {
    const base = `https://playmaker.best${getLocalePrefix(lang)}/`;
    return appendSocialUtm(base, {
      utmSource: utmSource || 'clipboard',
      utmMedium: 'social_share',
      utmCampaign: 'daily_scorecard',
    });
  }

  function buildDailyScorecardText(opts) {
    const cfg = opts || {};
    const { lang, snapshot, arcadeStreak } = _resolveScorecardContext(cfg);
    const dateStr =
      typeof cfg.dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(cfg.dateStr)
        ? cfg.dateStr
        : todayStr();
    const title = _scTitle(lang);
    const completedLine = _scTr(
      'daily_scorecard_completed',
      `${snapshot.completed}/${snapshot.total} Completed`,
      { completed: snapshot.completed, total: snapshot.total },
      lang
    );

    const rawGrid = (snapshot.games || [])
      .map((g) => ({ won: '🟩', partial: '🟨', loss: '🟥' })[g?.status] || '⬛')
      .join('');
    const remap = _ui()?.remapEmojiGrid || remapEmojiGrid;
    const emojiGrid = remap ? remap(rawGrid) : rawGrid;

    const lines = [`⚽ ${title} · ${dateStr}`, completedLine, emojiGrid];
    if (arcadeStreak > 0) {
      const streakLine =
        arcadeStreak === 1
          ? _scTr('daily_scorecard_streak_one', '1-day Arcade Streak', null, lang)
          : _scTr(
              'daily_scorecard_streak',
              `${arcadeStreak}-day Arcade Streak`,
              { count: arcadeStreak },
              lang
            );
      lines.push(`🔥 ${streakLine}`);
    }
    if (cfg.includeUrl !== false) {
      lines.push(buildDailyScorecardUrl(lang, cfg.utmSource || 'clipboard'));
    }
    return lines.join('\n');
  }

  function copyScorecardText(text, navObj) {
    return copyTextWithFallback(text, navObj);
  }

  async function shareDailyScorecard(opts) {
    const cfg = opts || {};
    const { lang, snapshot, arcadeStreak } = _resolveScorecardContext(cfg);
    const shareSurface = cfg.shareSurface || 'lobby_daily_scorecard';
    const trackShare = (method, ch, url, extra) =>
      _trackScorecardShare(method, ch, shareSurface, url, snapshot, arcadeStreak, lang, extra);
    const copiedMsg = _scTr(
      'daily_scorecard_copied',
      'Daily scorecard copied to clipboard! 📋',
      null,
      lang
    );
    const failedMsg = _scTr(
      'daily_scorecard_copy_failed',
      lang === 'pt'
        ? 'Não foi possível copiar agora. Tente novamente.'
        : lang === 'es'
          ? 'No se pudo copiar ahora mismo. Inténtalo de nuevo.'
          : 'Could not copy right now. Please try again.',
      null,
      lang
    );
    const mkText = (utmSource, includeUrl) =>
      buildDailyScorecardText({
        snapshot,
        arcadeStreak,
        lang,
        dateStr: cfg.dateStr,
        utmSource,
        includeUrl,
      });

    const shareUrl = buildDailyScorecardUrl(lang, 'web_share');
    const shareBody = mkText('web_share', false);
    const clipboardUrl = buildDailyScorecardUrl(lang, 'clipboard');
    const clipboardText = mkText('clipboard', true);

    try {
      const res = await executeWebShareOrCopy({
        title: _scTitle(lang),
        shareText: shareBody,
        shareUrl,
        clipboardText,
        clipboardUrl,
        forceClipboard: Boolean(cfg.forceClipboard),
        navigatorObj: cfg.navigatorObj,
        windowObj: cfg.windowObj,
      });

      if (res.method === 'web_share') {
        trackShare('web_share', 'web_share', res.url);
        return { method: 'web_share', text: res.text, url: res.url };
      }
      if (res.method === 'cancelled') {
        trackShare('native_share_cancelled', 'web_share', res.url);
        return { method: 'cancelled' };
      }
      if (res.copied) {
        if (cfg.triggerEl) {
          const copiedBtnLabel = _scTr(
            'copied_btn',
            lang === 'en' ? 'COPIED ✓' : 'COPIADO ✓',
            null,
            lang
          );
          triggerCopyButtonConfirmation(cfg.triggerEl, {
            label: copiedBtnLabel,
            lang,
          });
        }
        (_ui()?.playSfx || playSfx)?.('shareCopy');
        (_ui()?.toast || toast)?.(copiedMsg, 'success');
        trackShare('clipboard', 'clipboard', res.url);
        return { method: 'clipboard', copied: true, text: res.text };
      }
      (_ui()?.toast || toast)?.(failedMsg, 'error');
      trackShare('clipboard_failed', 'clipboard', res.url, {
        outcome_reason: 'clipboard_write_failed',
      });
      return { method: 'clipboard', copied: false, text: res.text };
    } catch (_) {
      (_ui()?.toast || toast)?.(failedMsg, 'error');
      trackShare('clipboard_failed', 'clipboard', clipboardUrl, {
        outcome_reason: 'clipboard_write_failed',
      });
      return { method: 'clipboard', copied: false, text: clipboardText };
    }
  }

  let _dailyScorecardImagePromise = null;

  function resolveScorecardImageUrl() {
    const re = /footy-(?:lobby|shell|ui)(?:\.min)?\.js/i;
    const scripts =
      (typeof document !== 'undefined' && document.querySelectorAll?.('script[src]')) || [];
    let baseUrl = '';
    for (const s of scripts) {
      const src = s.getAttribute?.('src') || s.src || '';
      if (re.test(src)) {
        baseUrl = src;
        break;
      }
    }
    if (!baseUrl && runtimeState.entryScriptUrl && re.test(runtimeState.entryScriptUrl)) {
      baseUrl = runtimeState.entryScriptUrl;
    }
    const loc = typeof window !== 'undefined' ? window.location : globalThis.location;
    if (baseUrl) {
      const replaced = baseUrl.replace(re, 'footy-scorecard-image.min.js');
      try {
        return new URL(replaced, loc?.href || 'https://playmaker.best/').href;
      } catch (_) {
        return replaced;
      }
    }
    const pathname = String(loc?.pathname || '');
    const rel = /\/[a-z]{2}\/games\//i.test(pathname)
      ? '../../games/footy-scorecard-image.min.js'
      : pathname.includes('/games/')
        ? './footy-scorecard-image.min.js'
        : /^\/[a-z]{2}(?:\/|$)/i.test(pathname)
          ? '../games/footy-scorecard-image.min.js'
          : 'games/footy-scorecard-image.min.js';
    if (loc?.href) {
      try {
        return new URL(rel, loc.href).href;
      } catch (_) {}
    }
    return rel;
  }

  function loadScorecardImageModule(customLoader) {
    if (typeof customLoader === 'function') return Promise.resolve(customLoader());
    if (typeof globalThis !== 'undefined' && globalThis.FootyScorecardImage) {
      return Promise.resolve(globalThis.FootyScorecardImage);
    }
    return (_dailyScorecardImagePromise ??= import(resolveScorecardImageUrl()).catch((err) => {
      _dailyScorecardImagePromise = null;
      throw err;
    }));
  }

  async function shareDailyScorecardImage(opts) {
    const cfg = opts || {};
    const { lang, snapshot, arcadeStreak } = _resolveScorecardContext(cfg);
    const pick = (en, es, pt) => (lang === 'pt' ? pt : lang === 'es' ? es : en);
    const dateStr =
      typeof cfg.dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(cfg.dateStr)
        ? cfg.dateStr
        : todayStr();
    const shareUrl = buildDailyScorecardUrl(lang, 'image');
    const shareSurface = cfg.shareSurface || 'lobby_daily_scorecard_image';
    const trackShare = (method, extra) =>
      _trackScorecardShare(
        method,
        'image',
        shareSurface,
        shareUrl,
        snapshot,
        arcadeStreak,
        lang,
        extra
      );

    const errToast = () =>
      (_ui()?.toast || toast)?.(
        _scTr('img_err', pick('PNG error.', 'Error PNG.', 'Erro ao gerar PNG.'), null, lang),
        'error'
      );

    try {
      const renderer = await loadScorecardImageModule(cfg.loadRenderer);
      const result = await renderer.renderAndShareDailyScorecard(
        {
          games: snapshot.games || [],
          completed: snapshot.completed,
          total: snapshot.total,
          arcadeStreak,
          dateStr,
          lang,
          displayPrefs: cfg.displayPrefs || (_ui()?.getDisplayPrefs || getDisplayPrefs)?.(),
        },
        {
          filename: `playmaker-daily-${dateStr}.png`,
          title: _scTitle(lang),
          text: buildDailyScorecardText({
            snapshot,
            arcadeStreak,
            lang,
            dateStr,
            utmSource: 'image',
            includeUrl: true,
          }),
          canvasFactory: cfg.canvasFactory,
          navigatorObj: cfg.navigatorObj,
          FileCtor: cfg.FileCtor,
          downloadImpl: cfg.downloadImpl,
        }
      );

      if (result.method === 'web_share_image' || result.method === 'cancelled') {
        trackShare(result.method === 'cancelled' ? 'native_share_cancelled' : result.method);
      } else if (result.downloaded === false) {
        errToast();
        trackShare('image_download_failed', { outcome_reason: 'download_unavailable' });
      } else {
        (_ui()?.toast || toast)?.(
          _scTr('img_ok', pick('PNG saved!', '¡PNG listo!', 'PNG salvo!'), null, lang),
          'success'
        );
        trackShare('image_download');
      }
      return result;
    } catch (err) {
      const outcome_reason =
        String(err?.name || 'unknown_error')
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 48) || 'unknown_error';
      errToast();
      trackShare('image_error', { outcome_reason });
      return { method: 'error', error: err };
    }
  }

  // ── Module: src/footy-ui/js/leaderboard.js ──
  // Global & Private Friend League Daily/Weekly Arcade Leaderboard (zero sign-up via fa_oc_participant_id)

  const formatLocaleNumber = (val, l) => {
    const n = +val || 0;
    try {
      return n.toLocaleString({ en: 'en-US', es: 'es-ES', pt: 'pt-BR' }[getLocale(l)] || 'en-US');
    } catch {
      return `${n}`;
    }
  };

  const DAILY_LEADERBOARD_PARTICIPANT_KEY = 'fa_oc_participant_id';
  const DAILY_LEADERBOARD_LEAGUES_KEY = 'fa_private_leagues_v1';
  const DAILY_LEADERBOARD_SCOPE_KEY = 'fa_daily_lb_scope';
  const PRIVATE_LEAGUE_MAX_JOINED = 10;

  // Keep in sync with OPEN_CHALLENGE_GAME_RULES in google-apps-script.js
  const DAILY_LEADERBOARD_GAME_RULES = {
    top_transfers: { maxScore: 10 },
    transfer_destination: { maxScore: 10 },
    top_scorers: { maxScore: 10 },
    club_connect: { maxScore: 5, lowerIsBetter: true },
    player_chain: { maxScore: 8 },
    played_with: { maxScore: 5 },
    passport_fc: { maxScore: 6 },
    this_and_that: { maxScore: 12 },
    anyone_but: { maxScore: 60 },
    linem_up: { maxScore: 11 },
    teammates: { maxScore: 10 },
    more_or_less: { maxScore: 10 },
    footy_grid: { maxScore: 9 },
    career_flight: { maxScore: 5 },
  };

  const DAILY_LEADERBOARD_CLIENT_CACHE_TTL_MS = 60000;
  const DAILY_LEADERBOARD_WEEKLY_DAYS = 7;
  const DAILY_LEADERBOARD_MAX_GAMES = GAMES_REGISTRY.length;
  const DAILY_LEADERBOARD_WEEKLY_MAX_GAMES =
    DAILY_LEADERBOARD_MAX_GAMES * DAILY_LEADERBOARD_WEEKLY_DAYS;
  const DAILY_LEADERBOARD_MAX_POINTS = DAILY_LEADERBOARD_MAX_GAMES * 100;

  const _state = {
    period: 'daily',
    scope: 'global',
    snapshots: {},
    fetchedAt: {},
    inflight: {},
    loading: {},
    errors: {},
    lobbyBound: false,
    modalSearch: '',
    modalView: 'standings', // 'standings' | 'manage' | 'deep-link-join'
    pendingInviteCode: '',
    pendingInviteMeta: null,
    pendingInviteError: null,
    pendingInviteLoading: false,
    deferredLobbyLoad: null,
    confirmLeaveCode: '',
    inviteFeedback: '',
    inviteFeedbackError: false,
    inviteFeedbackTimer: null,
    lastLang: null,
    lobbyOpts: null,
    searchTimer: null,
    searchTracked: false,
    editingNickname: false,
    expandedH2HRival: '',
    pendingSyncReplayPromise: null,
  };

  function _isSnapshotFresh(key) {
    return Boolean(
      _state.snapshots[key] &&
      _state.fetchedAt[key] > 0 &&
      Date.now() - _state.fetchedAt[key] < DAILY_LEADERBOARD_CLIENT_CACHE_TTL_MS
    );
  }

  const SEARCH_DEBOUNCE_MS = 400;

  function _dataPeriodFor(period) {
    if (period === 'all_time') return 'all_time';
    return period === 'weekly' || period === 'h2h' ? 'weekly' : 'daily';
  }

  function _normalizeLeaderboardPeriod(period, fallback = 'daily') {
    if (period === 'all_time' || period === 'weekly' || period === 'daily') {
      return period;
    }
    return fallback;
  }

  function _scopeKey(scope, period) {
    return `${scope || 'global'}:${_dataPeriodFor(period)}`;
  }

  function _clearSearchTimer() {
    if (_state.searchTimer !== null) {
      if (typeof clearTimeout === 'function') clearTimeout(_state.searchTimer);
      _state.searchTimer = null;
    }
  }

  function _clearInviteFeedbackTimer() {
    if (_state.inviteFeedbackTimer !== null) {
      if (typeof clearTimeout === 'function') clearTimeout(_state.inviteFeedbackTimer);
      _state.inviteFeedbackTimer = null;
    }
  }

  function _setInviteFeedback(msg, isError, lang) {
    _clearInviteFeedbackTimer();
    _state.inviteFeedback = msg;
    _state.inviteFeedbackError = Boolean(isError);
    _renderFullModalContent(lang);
    if (msg && typeof setTimeout === 'function') {
      _state.inviteFeedbackTimer = setTimeout(() => {
        _state.inviteFeedbackTimer = null;
        _state.inviteFeedback = '';
        _state.inviteFeedbackError = false;
        _renderFullModalContent(_getLang());
      }, 2600);
    }
  }

  const CLASSIFIED_LEADERBOARD_ERROR_CODES = new Set([
    'invalid_nickname',
    'invalid_date',
    'invalid_entries',
    'invalid_participant',
    'http_error',
    'invalid_payload',
    'fetch_unavailable',
    'network_error',
    'lock_timeout',
    'timeout',
    'league_not_found',
    'league_full',
    'max_leagues_reached',
    'invalid_league_code',
    'invalid_league_name',
  ]);

  const STALE_DATE_LEADERBOARD_ERROR_RE = /backfilling past or future dates is not allowed/i;

  function _scopeAnalyticsType(scope = _state.scope) {
    return scope && scope !== 'global' ? 'private_league' : 'global';
  }

  function _classifyLeaderboardError(res) {
    if (!res) return 'network_error';
    if (res.status === 'rate_limited') return 'rate_limited';
    if (res.code === 'lock_timeout' || res.code === 'timeout') {
      return res.code;
    }
    if (CLASSIFIED_LEADERBOARD_ERROR_CODES.has(res.code)) {
      return res.code;
    }
    if (res.retryable === true) {
      return 'lock_timeout';
    }
    const msg = String(res.message || '');
    if (/^HTTP\s+\d+/.test(msg)) return 'http_error';
    if (msg === 'Invalid response') return 'invalid_payload';
    if (msg === 'Fetch unavailable') return 'fetch_unavailable';
    if (msg === 'Network error') return 'network_error';
    if (res.status === 'error' && STALE_DATE_LEADERBOARD_ERROR_RE.test(msg)) return 'invalid_date';
    return res.status === 'error' ? 'server_error' : 'network_error';
  }

  function _getLang(explicitLang) {
    if (explicitLang) return getLocale(explicitLang);
    if (_state.lastLang) return getLocale(_state.lastLang);
    return getLocale();
  }

  function _t(key, fallbackEn, fallbackEs, vars, lang, fallbackPt) {
    return trLeaderboard(key, fallbackEn, fallbackEs, vars, _getLang(lang), fallbackPt);
  }

  function _fmtNum(n, lang) {
    return formatLocaleNumber(n, _getLang(lang));
  }

  function _formatGamesLabel(completed, maxGames, lang) {
    const safeCompleted = Math.max(0, Math.round(Number(completed) || 0));
    if (maxGames === null || maxGames === undefined || !(Number(maxGames) > 0)) {
      return _t(
        'lb_games_uncapped',
        '{completed} games',
        '{completed} juegos',
        { completed: _fmtNum(safeCompleted, lang) },
        lang,
        '{completed} jogos'
      );
    }
    return _t(
      'lb_games_label',
      '{completed}/{total} games',
      '{completed}/{total} juegos',
      { completed: safeCompleted, total: maxGames },
      lang,
      '{completed}/{total} jogos'
    );
  }

  function buildGlobalLeaderboardUrl(lang, utmSource = 'share', period = 'daily') {
    const resolvedLang = _getLang(lang);
    const safePeriod = _normalizeLeaderboardPeriod(period, 'daily');
    const safeSource = String(utmSource || 'share')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    const base = `https://playmaker.best${getLocalePrefix(resolvedLang)}/`;
    const campaign =
      safeSource === 'invite' ? 'global_leaderboard_invite' : `global_leaderboard_${safePeriod}`;
    return `${base}?utm_source=${encodeURIComponent(safeSource || 'share')}&utm_medium=social_share&utm_campaign=${encodeURIComponent(campaign)}#fa-daily-leaderboard-section`;
  }

  function buildGlobalLeaderboardShareText(snapshot, opts = {}) {
    const lang = _getLang(opts.lang);
    const period = _normalizeLeaderboardPeriod(opts.period || snapshot?.period, 'daily');
    const isAllTime = period === 'all_time';
    const isWeekly = period === 'weekly';
    const maxGames = isAllTime
      ? null
      : snapshot?.maxGames ||
        (isWeekly ? DAILY_LEADERBOARD_WEEKLY_MAX_GAMES : DAILY_LEADERBOARD_MAX_GAMES);
    const me = opts.me || snapshot?.me;
    const utmSource = opts.utmSource || 'share';
    const url = opts.url || buildGlobalLeaderboardUrl(lang, utmSource, period);

    if (!me) {
      return buildGlobalLeaderboardInviteText({ lang, period, url });
    }

    const pts = _fmtNum(me.totalPoints, lang);
    const games = isAllTime ? _fmtNum(me.gamesCompleted, lang) : `${me.gamesCompleted}/${maxGames}`;
    const periodLabel = pickLocale(
      isAllTime
        ? {
            en: 'All-Time Leaderboard',
            es: 'Clasificación Histórica',
            pt: 'Classificação Geral',
          }
        : isWeekly
          ? {
              en: 'Weekly Leaderboard',
              es: 'Clasificación Semanal',
              pt: 'Classificação Semanal',
            }
          : {
              en: 'Daily Leaderboard',
              es: 'Clasificación Diaria',
              pt: 'Classificação Diária',
            },
      lang
    );
    const headline = `🏆 Playmaker · ${periodLabel}`;
    const statsLine = pickLocale(
      {
        en: `Ranked #${me.rank} · ${pts} pts (${games} games)`,
        es: `Puesto #${me.rank} · ${pts} pts (${games} juegos)`,
        pt: `Posição #${me.rank} · ${pts} pts (${games} jogos)`,
      },
      lang
    );
    const ctaLine = pickLocale(
      {
        en: 'Can you beat my global rank?',
        es: '¿Puedes superar mi puesto global?',
        pt: 'Você consegue superar minha posição global?',
      },
      lang
    );
    return `${headline}\n${statsLine}\n${ctaLine}\n🔗 ${url}`;
  }

  function buildGlobalLeaderboardInviteText(opts = {}) {
    const lang = _getLang(opts.lang);
    const period = _normalizeLeaderboardPeriod(opts.period, 'daily');
    const url = opts.url || buildGlobalLeaderboardUrl(lang, 'invite', period);
    return pickLocale(
      {
        en: `⚽ Play all ${DAILY_LEADERBOARD_MAX_GAMES} daily football trivia games on Playmaker and climb the Global Leaderboard!\n🔗 ${url}`,
        es: `⚽ ¡Compite conmigo en los ${DAILY_LEADERBOARD_MAX_GAMES} juegos diarios de fútbol de Playmaker y sube a la Clasificación Global!\n🔗 ${url}`,
        pt: `⚽ Jogue os ${DAILY_LEADERBOARD_MAX_GAMES} desafios diários de futebol no Playmaker e suba na Classificação Global!\n🔗 ${url}`,
      },
      lang
    );
  }

  function buildPrivateLeagueShareText(snapshot, league, opts = {}) {
    const lang = _getLang(opts.lang);
    const isH2H = opts.isH2H === true || opts.period === 'h2h';
    const period =
      opts.period === 'h2h'
        ? 'weekly'
        : _normalizeLeaderboardPeriod(opts.period || snapshot?.period, 'daily');
    const isAllTime = period === 'all_time';
    const isWeekly = period === 'weekly';
    const maxGames = isAllTime
      ? null
      : snapshot?.maxGames ||
        (isWeekly ? DAILY_LEADERBOARD_WEEKLY_MAX_GAMES : DAILY_LEADERBOARD_MAX_GAMES);
    const me = opts.me || snapshot?.me;
    const code = normalizePrivateLeagueCode(league?.code || snapshot?.league?.code || opts.scope);
    const leagueName =
      sanitizePrivateLeagueName(league?.name || snapshot?.league?.name) ||
      code ||
      pickLocale({ en: 'Private League', es: 'Liga Privada', pt: 'Liga Privada' }, lang);
    const utmSource = opts.utmSource || 'copy';
    const rivals = Array.isArray(snapshot?.headToHead) ? snapshot.headToHead : [];

    if (isH2H && rivals.length > 0) {
      const url = opts.url || buildPrivateLeagueInviteUrl(code, lang, utmSource, 'h2h');
      const totalW = rivals.reduce((s, r) => s + (Number(r.wins) || 0), 0);
      const totalD = rivals.reduce((s, r) => s + (Number(r.draws) || 0), 0);
      const totalL = rivals.reduce((s, r) => s + (Number(r.losses) || 0), 0);
      const totalShared = rivals.reduce((s, r) => s + (Number(r.sharedGames) || 0), 0);
      const periodLabel = pickLocale(
        { en: 'Head-to-Head', es: 'Cara a cara', pt: 'Confronto direto' },
        lang
      );
      const headline = `🏆 Playmaker · ${leagueName} (${periodLabel})`;
      const statsLine = pickLocale(
        {
          en: `7-Day Rivalry Record: ${totalW}W - ${totalD}D - ${totalL}L across ${totalShared} shared puzzles`,
          es: `Historial de 7 días: ${totalW}V - ${totalD}E - ${totalL}D en ${totalShared} retos compartidos`,
          pt: `Histórico de 7 dias: ${totalW}V - ${totalD}E - ${totalL}D em ${totalShared} jogos em comum`,
        },
        lang
      );
      const ctaLine = code
        ? pickLocale(
            {
              en: `Join with code ${code} — think you can beat my rivalry record?`,
              es: `Únete con el código ${code} — ¿puedes superar mi historial cara a cara?`,
              pt: `Entre com o código ${code} — consegue superar meu histórico no confronto direto?`,
            },
            lang
          )
        : pickLocale(
            {
              en: 'Think you can beat my Head-to-Head record?',
              es: '¿Puedes superar mi historial cara a cara?',
              pt: 'Consegue superar meu histórico no confronto direto?',
            },
            lang
          );
      return `${headline}\n${statsLine}\n${ctaLine}\n🔗 ${url}`;
    }

    const url = opts.url || buildPrivateLeagueInviteUrl(code, lang, utmSource, period);

    if (!me) {
      return buildPrivateLeagueInviteText({ code, name: leagueName }, { lang, url, utmSource });
    }

    const pts = _fmtNum(me.totalPoints, lang);
    const games = isAllTime ? _fmtNum(me.gamesCompleted, lang) : `${me.gamesCompleted}/${maxGames}`;
    const periodLabel = pickLocale(
      isAllTime
        ? { en: 'All-Time', es: 'Histórica', pt: 'Geral' }
        : isWeekly
          ? { en: 'Weekly', es: 'Semanal', pt: 'Semanal' }
          : { en: 'Daily', es: 'Diaria', pt: 'Diária' },
      lang
    );
    const headline = `🏆 Playmaker · ${leagueName} (${periodLabel})`;
    const statsLine = pickLocale(
      {
        en: `Ranked #${me.rank} · ${pts} pts (${games} games)`,
        es: `Puesto #${me.rank} · ${pts} pts (${games} juegos)`,
        pt: `Posição #${me.rank} · ${pts} pts (${games} jogos)`,
      },
      lang
    );
    const ctaLine = code
      ? pickLocale(
          {
            en: `Join with code ${code} — can you beat my rank?`,
            es: `Únete con el código ${code} — ¿puedes superarme?`,
            pt: `Entre com o código ${code} — consegue superar minha posição?`,
          },
          lang
        )
      : pickLocale(
          {
            en: 'Can you beat my league rank?',
            es: '¿Puedes superar mi puesto en la liga?',
            pt: 'Consegue superar minha posição na liga?',
          },
          lang
        );
    return `${headline}\n${statsLine}\n${ctaLine}\n🔗 ${url}`;
  }

  function buildPrivateLeagueInviteText(league, opts = {}) {
    const lang = _getLang(opts.lang);
    const code = normalizePrivateLeagueCode(league?.code || opts.scope);
    const leagueName =
      sanitizePrivateLeagueName(league?.name) ||
      code ||
      pickLocale({ en: 'Private League', es: 'Liga Privada', pt: 'Liga Privada' }, lang);
    const utmSource = opts.utmSource || 'invite';
    const url = opts.url || buildPrivateLeagueInviteUrl(code, lang, utmSource, 'invite');
    return pickLocale(
      {
        en: `⚽ Join my Playmaker private league "${leagueName}"! Play all ${DAILY_LEADERBOARD_MAX_GAMES} daily football trivia games — code: ${code}\n🔗 ${url}`,
        es: `⚽ ¡Únete a mi liga privada "${leagueName}" en Playmaker! Juega los ${DAILY_LEADERBOARD_MAX_GAMES} retos diarios de fútbol — código: ${code}\n🔗 ${url}`,
        pt: `⚽ Entre na minha liga privada "${leagueName}" no Playmaker! Jogue os ${DAILY_LEADERBOARD_MAX_GAMES} desafios diários de futebol — código: ${code}\n🔗 ${url}`,
      },
      lang
    );
  }

  function _resolveShareContext(opts = {}) {
    const period =
      opts.period === 'h2h'
        ? 'weekly'
        : _normalizeLeaderboardPeriod(
            opts.period || opts.snapshot?.period,
            _dataPeriodFor(_state.period)
          );

    let scope;
    if (opts.scope !== undefined && opts.scope !== null && opts.scope !== '') {
      scope =
        opts.scope === 'global' ? 'global' : normalizePrivateLeagueCode(opts.scope) || 'global';
    } else if (opts.league?.code) {
      scope = normalizePrivateLeagueCode(opts.league.code) || 'global';
    } else if (opts.snapshot?.league?.code) {
      scope = normalizePrivateLeagueCode(opts.snapshot.league.code) || 'global';
    } else if (opts.snapshot && !opts.snapshot.league) {
      scope = 'global';
    } else {
      scope = _state.scope || 'global';
    }

    const isPrivate = scope !== 'global';
    const snapshot = opts.snapshot || _state.snapshots[_scopeKey(scope, period)] || null;
    const isH2H = Boolean(
      isPrivate &&
      (opts.isH2H === true ||
        opts.period === 'h2h' ||
        (!opts.period && !opts.snapshot && _state.period === 'h2h') ||
        (!opts.period &&
          opts.isH2H !== false &&
          _state.period === 'h2h' &&
          snapshot?.period === 'weekly'))
    );
    const activePeriod = isH2H ? 'h2h' : period;
    let league = null;
    if (isPrivate) {
      const activeInfo = _getActiveLeagueInfo(scope);
      const snapLeague = snapshot?.league;
      const rawCount =
        opts.league?.memberCount ??
        snapLeague?.memberCount ??
        activeInfo?.memberCount ??
        snapshot?.totalPlayers;
      league = {
        code: scope,
        name:
          sanitizePrivateLeagueName(opts.league?.name || snapLeague?.name || activeInfo?.name) ||
          scope,
        ...(typeof rawCount === 'number' && Number.isFinite(rawCount)
          ? { memberCount: rawCount }
          : {}),
      };
    }

    return { period, activePeriod, isH2H, scope, isPrivate, snapshot, league };
  }

  function _buildShareAnalyticsMeta(ctx, channel, shareSurface) {
    const scopeTag = ctx.isPrivate ? 'private' : 'global';
    const detailsParts = [
      `period: ${ctx.activePeriod || ctx.period}`,
      `scope: ${scopeTag}`,
      `share_channel: ${channel}`,
      `share_surface: ${shareSurface}`,
    ];
    return {
      extraDetails: detailsParts.join(' | '),
    };
  }

  function buildGlobalLeaderboardScorecardPayload(snapshot, opts = {}) {
    const lang = _getLang(opts.lang);
    const period = _normalizeLeaderboardPeriod(opts.period || snapshot?.period, 'daily');
    const isAllTime = period === 'all_time';
    const isWeekly = period === 'weekly';
    const maxGames = isAllTime
      ? null
      : snapshot?.maxGames ||
        (isWeekly ? DAILY_LEADERBOARD_WEEKLY_MAX_GAMES : DAILY_LEADERBOARD_MAX_GAMES);
    const entries = Array.isArray(snapshot?.entries) ? snapshot.entries.slice(0, 5) : [];
    const me = opts.me || snapshot?.me || null;
    const utcDate = snapshot?.utcDate || opts.utcDate || todayStr();
    const rawLeague = opts.league || snapshot?.league || null;
    const leagueCode = normalizePrivateLeagueCode(rawLeague?.code);
    const leagueName = sanitizePrivateLeagueName(rawLeague?.name) || leagueCode;
    const memberCount =
      typeof rawLeague?.memberCount === 'number'
        ? rawLeague.memberCount
        : typeof snapshot?.totalPlayers === 'number'
          ? snapshot.totalPlayers
          : entries.length;
    const league = leagueCode ? { code: leagueCode, name: leagueName, memberCount } : null;

    return {
      period,
      utcDate,
      maxGames,
      totalPlayers:
        typeof snapshot?.totalPlayers === 'number' ? snapshot.totalPlayers : entries.length,
      entries: entries.map((r, i) => ({
        rank: Number(r.rank) || i + 1,
        nickname: r.nickname || '',
        gamesCompleted: Number(r.gamesCompleted) || 0,
        totalPoints: Number(r.totalPoints) || 0,
        isMe: Boolean(r.isMe),
      })),
      me: me
        ? {
            rank: Number(me.rank) || 1,
            nickname: me.nickname || '',
            gamesCompleted: Number(me.gamesCompleted) || 0,
            totalPoints: Number(me.totalPoints) || 0,
            isMe: true,
          }
        : null,
      ...(league ? { league } : {}),
      lang,
      displayPrefs: opts.displayPrefs || getDisplayPrefs(),
    };
  }

  async function shareGlobalLeaderboardRankText(opts = {}) {
    const lang = _getLang(opts.lang);
    const ctx = _resolveShareContext(opts);
    const { period, isH2H, isPrivate, snapshot, league } = ctx;
    const hasH2H = Boolean(
      isH2H && Array.isArray(snapshot?.headToHead) && snapshot.headToHead.length > 0
    );
    const sharePeriod = hasH2H ? 'h2h' : period;
    const shareSurface = opts.shareSurface || 'lb_card';
    const webShareUrl =
      opts.url ||
      (isPrivate
        ? buildPrivateLeagueInviteUrl(league.code, lang, 'web_share', sharePeriod)
        : buildGlobalLeaderboardUrl(lang, 'web_share', period));
    const clipboardUrl =
      opts.url ||
      (isPrivate
        ? buildPrivateLeagueInviteUrl(league.code, lang, 'copy', sharePeriod)
        : buildGlobalLeaderboardUrl(lang, 'copy', period));
    const webShareText = isPrivate
      ? buildPrivateLeagueShareText(snapshot, league, {
          lang,
          period: sharePeriod,
          isH2H: hasH2H,
          url: webShareUrl,
          utmSource: 'web_share',
        })
      : buildGlobalLeaderboardShareText(snapshot, {
          lang,
          period,
          url: webShareUrl,
          utmSource: 'web_share',
        });
    const clipboardText = isPrivate
      ? buildPrivateLeagueShareText(snapshot, league, {
          lang,
          period: sharePeriod,
          isH2H: hasH2H,
          url: clipboardUrl,
          utmSource: 'copy',
        })
      : buildGlobalLeaderboardShareText(snapshot, {
          lang,
          period,
          url: clipboardUrl,
          utmSource: 'copy',
        });
    const title = isPrivate
      ? `Playmaker · ${league.name}`
      : pickLocale(
          {
            en: 'Playmaker · Global Leaderboard',
            es: 'Playmaker · Clasificación Global',
            pt: 'Playmaker · Classificação Global',
          },
          lang
        );
    const analyticsMeta = _buildShareAnalyticsMeta(ctx, 'text', shareSurface);

    const res = await executeWebShareOrCopy({
      title,
      shareText: webShareText,
      shareUrl: webShareUrl,
      clipboardText,
      clipboardUrl,
      forceClipboard: Boolean(opts.forceClipboard),
      navigatorObj: opts.navigatorObj,
      windowObj: opts.windowObj,
    });

    if (res.method === 'cancelled') {
      trackEvent('daily_leaderboard_shared', {
        locale: lang,
        value: sharePeriod,
        share_channel: 'text',
        share_surface: shareSurface,
        method: 'native_share_cancelled',
        ...(isPrivate ? {} : { shareUrl: res.url }),
        ...analyticsMeta,
      });
      return { method: 'cancelled', text: res.text, url: res.url };
    }

    const { method, text, url } = res;

    if (method === 'clipboard') {
      toast(
        _t(
          'lb_share_copied',
          'Rank copied! Share it with friends.',
          '¡Puesto copiado! Compártelo con tus amigos.',
          null,
          lang
        ),
        'success'
      );
    } else if (method === 'failed') {
      toast(
        _t(
          'lb_share_error',
          'Could not copy right now. Please try again.',
          'No se pudo copiar ahora mismo. Inténtalo de nuevo.',
          null,
          lang
        ),
        'error'
      );
    }

    trackEvent('daily_leaderboard_shared', {
      locale: lang,
      value: sharePeriod,
      share_channel: 'text',
      share_surface: shareSurface,
      method,
      ...(isPrivate ? {} : { shareUrl: url }),
      ...analyticsMeta,
    });

    return { method, text, url };
  }

  function _dispatchLeaderboardWhatsAppShare({
    eventName,
    lang,
    period,
    isPrivate,
    shareSurface,
    url,
    text,
    waUrl,
    analyticsMeta,
    opts,
  }) {
    const { opened } = openExternalPopup(waUrl, {
      openImpl: opts.openImpl,
      windowObj: opts.windowObj,
    });
    const baseEvent = {
      locale: lang,
      value: period,
      share_channel: 'whatsapp',
      share_surface: shareSurface,
      ...(isPrivate ? {} : { shareUrl: url }),
      ...analyticsMeta,
    };
    if (opened) {
      trackEvent(eventName, { ...baseEvent, method: 'whatsapp' });
      return { method: 'whatsapp', opened: true, text, url, waUrl };
    }
    copyTextWithFallback(text, opts.navigatorObj).then((copied) => {
      if (copied) {
        toast(
          _t(
            'popup_blocked_copied_toast',
            'Pop-up blocked — result copied to clipboard! 📋',
            'Ventana bloqueada — ¡resultado copiado al portapapeles! 📋',
            null,
            lang
          ),
          'info'
        );
      } else {
        toast(
          _t(
            'popup_blocked_manual_toast',
            'Pop-up blocked — copy your result below.',
            'Ventana bloqueada — copia tu resultado abajo.',
            null,
            lang
          ),
          'error'
        );
      }
      trackEvent(eventName, {
        ...baseEvent,
        method: copied ? 'popup_blocked_clipboard' : 'popup_blocked_manual_copy',
        outcome_reason: 'popup_blocked',
      });
    });
    return { method: 'popup_blocked', opened: false, text, url, waUrl };
  }

  function shareGlobalLeaderboardRankWhatsApp(opts = {}) {
    const lang = _getLang(opts.lang);
    const ctx = _resolveShareContext(opts);
    const { period, isH2H, isPrivate, snapshot, league } = ctx;
    const hasH2H = Boolean(
      isH2H && Array.isArray(snapshot?.headToHead) && snapshot.headToHead.length > 0
    );
    const sharePeriod = hasH2H ? 'h2h' : period;
    const shareSurface = opts.shareSurface || 'lb_card';
    const url =
      opts.url ||
      (isPrivate
        ? buildPrivateLeagueInviteUrl(league.code, lang, 'whatsapp', sharePeriod)
        : buildGlobalLeaderboardUrl(lang, 'whatsapp', period));
    const text = isPrivate
      ? buildPrivateLeagueShareText(snapshot, league, {
          lang,
          period: sharePeriod,
          isH2H: hasH2H,
          url,
          utmSource: 'whatsapp',
        })
      : buildGlobalLeaderboardShareText(snapshot, {
          lang,
          period,
          url,
          utmSource: 'whatsapp',
        });
    const waUrl = `https://wa.me/?text=${encodeURIComponent(text)}`;
    const analyticsMeta = _buildShareAnalyticsMeta(ctx, 'whatsapp', shareSurface);

    return _dispatchLeaderboardWhatsAppShare({
      eventName: 'daily_leaderboard_shared',
      lang,
      period: sharePeriod,
      isPrivate,
      shareSurface,
      url,
      text,
      waUrl,
      analyticsMeta,
      opts,
    });
  }

  function sharePrivateLeagueInviteWhatsApp(opts = {}) {
    const lang = _getLang(opts.lang);
    const ctx = _resolveShareContext(opts);
    const { period, isPrivate, league } = ctx;
    const shareSurface = opts.shareSurface || 'lb_modal_invite_bar';
    const url =
      opts.url ||
      (isPrivate
        ? buildPrivateLeagueInviteUrl(league.code, lang, 'whatsapp', 'invite')
        : buildGlobalLeaderboardUrl(lang, 'whatsapp', period));
    const text = isPrivate
      ? buildPrivateLeagueInviteText(league, { lang, url, utmSource: 'whatsapp' })
      : buildGlobalLeaderboardInviteText({ lang, period, url });
    const waUrl = `https://wa.me/?text=${encodeURIComponent(text)}`;
    const analyticsMeta = _buildShareAnalyticsMeta(ctx, 'whatsapp', shareSurface);

    return _dispatchLeaderboardWhatsAppShare({
      eventName: 'daily_leaderboard_invite_clicked',
      lang,
      period,
      isPrivate,
      shareSurface,
      url,
      text,
      waUrl,
      analyticsMeta,
      opts,
    });
  }

  async function shareGlobalLeaderboardRankImage(opts = {}) {
    const lang = _getLang(opts.lang);
    const ctx = _resolveShareContext(opts);
    const { period, isPrivate, snapshot, league } = ctx;
    const shareSurface = opts.shareSurface || 'lb_card';
    const url =
      opts.url ||
      (isPrivate
        ? buildPrivateLeagueInviteUrl(league.code, lang, 'image', period)
        : buildGlobalLeaderboardUrl(lang, 'image', period));
    const payload = buildGlobalLeaderboardScorecardPayload(snapshot, {
      lang,
      period,
      ...(league ? { league } : {}),
      displayPrefs: opts.displayPrefs,
    });
    const dateTag = payload.utcDate || todayStr();
    const filename = isPrivate
      ? `playmaker-league-${league.code.toLowerCase()}-${period}-${dateTag}.png`
      : `playmaker-leaderboard-${period}-${dateTag}.png`;
    const title = isPrivate
      ? `Playmaker · ${league.name}`
      : pickLocale(
          period === 'all_time'
            ? {
                en: 'Playmaker · All-Time Leaderboard',
                es: 'Playmaker · Clasificación Histórica',
                pt: 'Playmaker · Classificação Geral',
              }
            : period === 'weekly'
              ? {
                  en: 'Playmaker · Weekly Leaderboard',
                  es: 'Playmaker · Clasificación Semanal',
                  pt: 'Playmaker · Classificação Semanal',
                }
              : {
                  en: 'Playmaker · Daily Leaderboard',
                  es: 'Playmaker · Clasificación Diaria',
                  pt: 'Playmaker · Classificação Diária',
                },
          lang
        );
    const text = isPrivate
      ? buildPrivateLeagueShareText(snapshot, league, { lang, period, url, utmSource: 'image' })
      : buildGlobalLeaderboardShareText(snapshot, {
          lang,
          period,
          url,
          utmSource: 'image',
        });
    const analyticsMeta = _buildShareAnalyticsMeta(ctx, 'image', shareSurface);

    const trackImg = (method, extra = {}) => {
      trackEvent('daily_leaderboard_shared', {
        locale: lang,
        value: period,
        share_channel: 'image',
        share_surface: shareSurface,
        method,
        ...(isPrivate ? {} : { shareUrl: url }),
        ...analyticsMeta,
        ...extra,
      });
    };
    const errToast = () =>
      toast(
        _t(
          'lb_png_error',
          'Could not create PNG card right now.',
          'No se pudo crear la tarjeta PNG ahora mismo.',
          null,
          lang
        ),
        'error'
      );

    try {
      const renderer = await loadScorecardImageModule(opts.loadRenderer);
      const result = await renderer.renderAndShareGlobalLeaderboardScorecard(payload, {
        filename,
        title,
        text,
        canvasFactory: opts.canvasFactory,
        navigatorObj: opts.navigatorObj,
        FileCtor: opts.FileCtor,
        downloadImpl: opts.downloadImpl,
      });

      if (result.method === 'web_share_image' || result.method === 'cancelled') {
        trackImg(result.method === 'cancelled' ? 'native_share_cancelled' : result.method);
      } else if (result.downloaded === false) {
        errToast();
        trackImg('image_download_failed', { outcome_reason: 'download_unavailable' });
      } else {
        toast(
          _t('lb_png_saved', 'Rank PNG saved!', '¡Tarjeta PNG guardada!', null, lang),
          'success'
        );
        trackImg('image_download');
      }
      return result;
    } catch (err) {
      const outcome_reason =
        String(err?.name || 'unknown_error')
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 48) || 'unknown_error';
      errToast();
      trackImg('image_error', { outcome_reason });
      return { method: 'error', error: err };
    }
  }

  async function inviteFriendsToLeaderboard(opts = {}) {
    const lang = _getLang(opts.lang);
    const ctx = _resolveShareContext(opts);
    const { period, isPrivate, league } = ctx;
    const shareSurface = opts.shareSurface || 'lb_card';
    const clipboardUrl =
      opts.url ||
      (isPrivate
        ? buildPrivateLeagueInviteUrl(league.code, lang, 'invite', 'invite')
        : buildGlobalLeaderboardUrl(lang, 'invite', period));
    const webShareUrl =
      opts.url ||
      (isPrivate
        ? buildPrivateLeagueInviteUrl(league.code, lang, 'web_share', 'invite')
        : appendSocialUtm(buildGlobalLeaderboardUrl(lang, 'invite', period), {
            utmSource: 'web_share',
            utmCampaign: 'global_leaderboard_invite',
          }));
    const webShareText = isPrivate
      ? buildPrivateLeagueInviteText(league, { lang, url: webShareUrl, utmSource: 'web_share' })
      : buildGlobalLeaderboardInviteText({ lang, period, url: webShareUrl });
    const clipboardText = isPrivate
      ? buildPrivateLeagueInviteText(league, { lang, url: clipboardUrl, utmSource: 'invite' })
      : buildGlobalLeaderboardInviteText({ lang, period, url: clipboardUrl });
    const title = isPrivate
      ? `Playmaker · ${league.name}`
      : pickLocale(
          {
            en: 'Playmaker · Daily Football Games',
            es: 'Playmaker · Juegos Diarios de Fútbol',
            pt: 'Playmaker · Jogos Diários de Futebol',
          },
          lang
        );
    const analyticsMeta = _buildShareAnalyticsMeta(ctx, 'invite', shareSurface);

    const res = await executeWebShareOrCopy({
      title,
      shareText: webShareText,
      shareUrl: webShareUrl,
      clipboardText,
      clipboardUrl,
      forceClipboard: Boolean(opts.forceClipboard),
      navigatorObj: opts.navigatorObj,
      windowObj: opts.windowObj,
    });

    if (res.method === 'cancelled') {
      trackEvent('daily_leaderboard_invite_clicked', {
        locale: lang,
        value: period,
        share_channel: 'invite',
        share_surface: shareSurface,
        method: 'native_share_cancelled',
        ...(isPrivate ? {} : { shareUrl: res.url }),
        ...analyticsMeta,
      });
      return { method: 'cancelled', text: res.text, url: res.url };
    }

    const { method, text, url } = res;

    if (method === 'clipboard') {
      toast(
        _t(
          'lb_invite_copied',
          'Invite link copied! Send it to friends.',
          '¡Enlace de invitación copiado! Compártelo con tus amigos.',
          null,
          lang
        ),
        'success'
      );
    } else if (method === 'failed') {
      toast(
        _t(
          'lb_share_error',
          'Could not copy right now. Please try again.',
          'No se pudo copiar ahora mismo. Inténtalo de nuevo.',
          null,
          lang
        ),
        'error'
      );
    }

    trackEvent('daily_leaderboard_invite_clicked', {
      locale: lang,
      value: period,
      share_channel: 'invite',
      share_surface: shareSurface,
      method,
      ...(isPrivate ? {} : { shareUrl: url }),
      ...analyticsMeta,
    });

    return { method, text, url };
  }

  function _renderShareControlsHtml(snapshot, lang, surface, opts = {}) {
    const showInvite = opts.includeInvite !== false;
    const isH2H = Boolean(
      opts.isH2H ?? (_state.scope && _state.scope !== 'global' && _state.period === 'h2h')
    );
    const hasH2H = Boolean(
      isH2H && Array.isArray(snapshot?.headToHead) && snapshot.headToHead.length > 0
    );
    const shareRankLabel = hasH2H
      ? pickLocale(
          {
            en: 'Share H2H Record',
            es: 'Compartir Cara a Cara',
            pt: 'Compartilhar Confronto',
          },
          lang
        )
      : _t(
          'lb_share_rank',
          'Share My Rank',
          'Compartir Puesto',
          null,
          lang,
          'Compartilhar Posição'
        );
    const waAria = hasH2H
      ? pickLocale(
          {
            en: 'WhatsApp: Share your Head-to-Head record',
            es: 'WhatsApp: Compartir tu historial cara a cara',
            pt: 'WhatsApp: Compartilhar seu confronto direto',
          },
          lang
        )
      : _t(
          'lb_share_wa_aria',
          'WhatsApp: Share your rank',
          'WhatsApp: Compartir tu puesto',
          null,
          lang,
          'WhatsApp: Compartilhar sua posição'
        );
    const pngLabel = isH2H
      ? pickLocale({ en: 'Weekly PNG', es: 'PNG Semanal', pt: 'PNG Semanal' }, lang)
      : _t('lb_share_png', 'PNG Card', 'Tarjeta PNG', null, lang, 'Cartão PNG');
    const pngDesc = isH2H
      ? pickLocale(
          {
            en: 'Download or share 1080x1080 weekly standings image',
            es: 'Descargar o compartir imagen 1080x1080 de tu puesto semanal',
            pt: 'Baixar ou compartilhar imagem 1080x1080 da sua posição semanal',
          },
          lang
        )
      : _t(
          'lb_share_png_aria',
          'Download or share 1080x1080 rank image',
          'Descargar o compartir imagen 1080x1080 de tu puesto',
          null,
          lang,
          'Baixar ou compartilhar imagem 1080x1080 da sua posição'
        );
    const pngDescId = `fa-lb-png-desc-${escapeStatsHtml(surface)}`;
    const inviteLabel = _t('lb_invite_friends', 'Invite Friends', 'Invitar Amigos', null, lang);

    const rankBtns = snapshot?.me
      ? `<button type="button" class="fa-lb-share-btn fa-lb-share-btn--accent" data-lb-action="share-text" data-lb-surface="${escapeStatsHtml(surface)}">${escapeStatsHtml(shareRankLabel)}</button>` +
        `<button type="button" class="fa-lb-share-btn fa-lb-share-btn--wa" data-lb-action="share-wa" data-lb-surface="${escapeStatsHtml(surface)}" aria-label="${escapeStatsHtml(waAria)}">WhatsApp</button>` +
        `<button type="button" class="fa-lb-share-btn" data-lb-action="share-png" data-lb-surface="${escapeStatsHtml(surface)}" aria-describedby="${pngDescId}">${escapeStatsHtml(pngLabel)}</button>` +
        `<span id="${pngDescId}" class="fa-sr-only">${escapeStatsHtml(pngDesc)}</span>`
      : '';

    const inviteBtn = showInvite
      ? `<button type="button" class="fa-lb-share-btn fa-lb-share-btn--invite" data-lb-action="invite-friends" data-lb-surface="${escapeStatsHtml(surface)}">${escapeStatsHtml(inviteLabel)}</button>`
      : '';

    if (!rankBtns && !inviteBtn) return '';

    return `<div class="fa-lb-share-bar" role="group" aria-label="${escapeStatsHtml(_t('lb_share_group_aria', 'Share and invite actions', 'Acciones de compartir e invitar', null, lang))}">${rankBtns}${inviteBtn}</div>`;
  }

  function _handleShareActionClick(action, target, opts = {}) {
    const surface = target?.getAttribute?.('data-lb-surface') || opts.shareSurface || 'lb_card';
    const lang = _getLang(opts.lang);
    if (action === 'share-text') {
      shareGlobalLeaderboardRankText({ ...opts, lang, shareSurface: surface });
      return true;
    }
    if (action === 'share-wa') {
      shareGlobalLeaderboardRankWhatsApp({ ...opts, lang, shareSurface: surface });
      return true;
    }
    if (action === 'share-png') {
      if (target?.disabled) return true;
      const origText = target?.textContent || '';
      if (target) {
        target.disabled = true;
        target.textContent = _t('lb_png_creating', 'Creating...', 'Creando...', null, lang);
      }
      shareGlobalLeaderboardRankImage({ ...opts, lang, shareSurface: surface }).finally(() => {
        if (target) {
          target.disabled = false;
          target.textContent = origText;
        }
      });
      return true;
    }
    if (action === 'invite-friends') {
      inviteFriendsToLeaderboard({ ...opts, lang, shareSurface: surface });
      return true;
    }
    return false;
  }

  function getLeaderboardApiUrl() {
    if (typeof window !== 'undefined') {
      if (
        typeof window.__FA_DAILY_LEADERBOARD_API_URL === 'string' &&
        window.__FA_DAILY_LEADERBOARD_API_URL.trim()
      ) {
        return window.__FA_DAILY_LEADERBOARD_API_URL.trim();
      }
      if (
        typeof window.__FA_OPEN_CHALLENGE_API_URL === 'string' &&
        window.__FA_OPEN_CHALLENGE_API_URL.trim()
      ) {
        return window.__FA_OPEN_CHALLENGE_API_URL.trim();
      }
    }
    return FEEDBACK_WEBHOOK_URL;
  }

  function normalizePrivateLeagueCode(raw) {
    if (raw === undefined || raw === null) return '';
    const cleaned = String(raw)
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    return /^[A-Z0-9]{6}$/.test(cleaned) ? cleaned : '';
  }

  function sanitizePrivateLeagueName(raw) {
    if (raw === undefined || raw === null) return '';
    return (
      String(raw)
        .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
        .replace(/<[^>]*>/g, '')
        // eslint-disable-next-line no-control-regex
        .replace(/[<>"'`\u0000-\u001F\u007F]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 24)
        .trim()
    );
  }
  function getLeaderboardParticipantId() {
    try {
      const existing = localStorage.getItem(DAILY_LEADERBOARD_PARTICIPANT_KEY);
      if (existing && /^[a-zA-Z0-9_-]{6,64}$/.test(existing)) return existing;
    } catch (_) {}
    const generated =
      'p_' +
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
        : Math.random().toString(36).slice(2, 10) + Date.now().toString(36));
    try {
      localStorage.setItem(DAILY_LEADERBOARD_PARTICIPANT_KEY, generated);
    } catch (_) {}
    return generated;
  }

  function setDailyLeaderboardNickname(raw) {
    const clean = sanitizeLeaderboardNickname(raw);
    if (clean.length < 2) return '';
    try {
      localStorage.setItem(DAILY_LEADERBOARD_NICKNAME_KEY, clean);
    } catch (_) {}
    return clean;
  }

  function getJoinedPrivateLeagues() {
    try {
      const raw = localStorage.getItem(DAILY_LEADERBOARD_LEAGUES_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const seen = new Set();
      const out = [];
      for (let i = 0; i < parsed.length; i++) {
        const item = parsed[i];
        if (!item || typeof item !== 'object') continue;
        const code = normalizePrivateLeagueCode(item.code);
        if (!code || seen.has(code)) continue;
        seen.add(code);
        const name = sanitizePrivateLeagueName(item.name) || code;
        out.push({
          code,
          name,
          joinedAt: typeof item.joinedAt === 'string' ? item.joinedAt : '',
        });
        if (out.length >= PRIVATE_LEAGUE_MAX_JOINED) break;
      }
      return out;
    } catch (_) {
      return [];
    }
  }

  function saveJoinedPrivateLeagues(leagues) {
    const list = Array.isArray(leagues) ? leagues : [];
    const seen = new Set();
    const clean = [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item || typeof item !== 'object') continue;
      const code = normalizePrivateLeagueCode(item.code);
      if (!code || seen.has(code)) continue;
      seen.add(code);
      clean.push({
        code,
        name: sanitizePrivateLeagueName(item.name) || code,
        joinedAt: typeof item.joinedAt === 'string' ? item.joinedAt : new Date().toISOString(),
      });
      if (clean.length >= PRIVATE_LEAGUE_MAX_JOINED) break;
    }
    try {
      localStorage.setItem(DAILY_LEADERBOARD_LEAGUES_KEY, JSON.stringify(clean));
    } catch (_) {}
    return clean;
  }

  function _upsertLocalLeague(league) {
    const code = normalizePrivateLeagueCode(league?.code);
    if (!code) return getJoinedPrivateLeagues();
    const name = sanitizePrivateLeagueName(league?.name) || code;
    const existing = getJoinedPrivateLeagues();
    const idx = existing.findIndex((l) => l.code === code);
    if (idx !== -1) {
      existing[idx] = { ...existing[idx], name };
    } else {
      existing.push({ code, name, joinedAt: new Date().toISOString() });
    }
    return saveJoinedPrivateLeagues(existing);
  }

  function _removeLocalLeague(code) {
    const norm = normalizePrivateLeagueCode(code);
    if (!norm) return getJoinedPrivateLeagues();
    const filtered = getJoinedPrivateLeagues().filter((l) => l.code !== norm);
    return saveJoinedPrivateLeagues(filtered);
  }

  function getSelectedLeaderboardScope() {
    try {
      const raw = localStorage.getItem(DAILY_LEADERBOARD_SCOPE_KEY);
      if (!raw || raw === 'global') return 'global';
      const code = normalizePrivateLeagueCode(raw);
      if (!code) return 'global';
      const joined = getJoinedPrivateLeagues();
      return joined.some((l) => l.code === code) ? code : 'global';
    } catch (_) {
      return 'global';
    }
  }

  function setSelectedLeaderboardScope(scope) {
    const norm = scope && scope !== 'global' ? normalizePrivateLeagueCode(scope) : '';
    const resolved = norm || 'global';
    _state.scope = resolved;
    try {
      localStorage.setItem(DAILY_LEADERBOARD_SCOPE_KEY, resolved);
    } catch (_) {}
    return resolved;
  }

  function buildPrivateLeagueInviteUrl(code, lang, utmSource = 'invite', period = 'invite') {
    const norm = normalizePrivateLeagueCode(code);
    if (!norm) return '';
    const resolvedLang = _getLang(lang);
    const origin =
      typeof window !== 'undefined' && window.location && window.location.origin
        ? window.location.origin
        : 'https://playmaker.best';
    const basePath = `${getLocalePrefix(resolvedLang)}/`;
    const safeSource =
      String(utmSource || 'invite')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '') || 'invite';
    const campaign =
      period === 'daily' || period === 'weekly' || period === 'all_time' || period === 'h2h'
        ? `private_league_${period}`
        : 'private_league_invite';
    return `${origin}${basePath}?league=${encodeURIComponent(norm)}&utm_source=${encodeURIComponent(safeSource)}&utm_medium=social_share&utm_campaign=${encodeURIComponent(campaign)}`;
  }

  function normalizeDailyGameScore(gameId, rawScore, maxScoreOrOpts, explicitWon) {
    const key = String(gameId || '')
      .trim()
      .toLowerCase();
    const rule = DAILY_LEADERBOARD_GAME_RULES[key];
    if (!rule || !rule.maxScore || rule.maxScore <= 0) return null;

    let rawMax;
    let rawWon;
    if (maxScoreOrOpts && typeof maxScoreOrOpts === 'object') {
      rawMax = maxScoreOrOpts.maxScore;
      rawWon = maxScoreOrOpts.won;
    } else {
      rawMax = maxScoreOrOpts;
      rawWon = explicitWon;
    }

    let effectiveMax = rule.maxScore;
    if (rawMax !== undefined && rawMax !== null && rawMax !== '') {
      const parsedMax = Number(rawMax);
      if (!Number.isFinite(parsedMax) || parsedMax < 1 || parsedMax > rule.maxScore) return null;
      effectiveMax = parsedMax;
    }

    const numScore = Number(rawScore);
    if (!Number.isFinite(numScore)) return null;

    if (rule.lowerIsBetter) {
      if (rawWon === false) return 0;
      if (rawWon === undefined && numScore <= 0) return 0;
      const clampedScore = Math.max(1, Math.min(effectiveMax, numScore));
      return Math.max(
        0,
        Math.min(100, Math.round(((effectiveMax - clampedScore + 1) / effectiveMax) * 100))
      );
    }

    const clampedScore = Math.max(0, Math.min(effectiveMax, numScore));
    return Math.max(0, Math.min(100, Math.round((clampedScore / effectiveMax) * 100)));
  }

  function collectTodayDailyLeaderboardEntries() {
    const entries = [];
    for (let i = 0; i < GAMES_REGISTRY.length; i++) {
      const gameId = GAMES_REGISTRY[i].id;
      const rule = DAILY_LEADERBOARD_GAME_RULES[gameId];
      if (!rule || !rule.maxScore) continue;
      try {
        const StorageCtor = typeof window !== 'undefined' && window.FootyUI?.FootyStorage;
        if (!StorageCtor) continue;
        const st = new StorageCtor(gameId, { dailyOnly: true });
        const res = st.getTodayResult?.();
        if (!res) continue;
        const rawScore = Number(res.score);
        if (!Number.isFinite(rawScore)) continue;
        const parsedMax = Number(res.maxScore);
        const effectiveMax =
          Number.isFinite(parsedMax) && parsedMax >= 1 && parsedMax <= rule.maxScore
            ? parsedMax
            : rule.maxScore;
        const clampedScore = Math.max(0, Math.min(effectiveMax, rawScore));
        const won =
          typeof res.won === 'boolean'
            ? res.won
            : res.outcome !== undefined
              ? res.outcome === 'win'
              : undefined;
        const normalizedPoints = normalizeDailyGameScore(gameId, clampedScore, {
          maxScore: effectiveMax,
          won,
        });
        if (normalizedPoints === null) continue;
        entries.push({
          gameId,
          score: clampedScore,
          maxScore: effectiveMax,
          ...(typeof won === 'boolean' ? { won } : {}),
          normalizedPoints,
        });
      } catch (_) {}
    }
    return entries;
  }

  async function fetchDailyLeaderboard(opts = {}) {
    const period = _normalizeLeaderboardPeriod(opts.period, 'daily');
    const participantId = opts.participantId || getLeaderboardParticipantId();
    const baseUrl = opts.apiUrl || getLeaderboardApiUrl();
    const sep = baseUrl.includes('?') ? '&' : '?';
    const leagueCode = opts.leagueCode ? normalizePrivateLeagueCode(opts.leagueCode) : '';
    let url = `${baseUrl}${sep}action=get_daily_leaderboard&period=${encodeURIComponent(period)}&participantId=${encodeURIComponent(participantId)}`;
    if (leagueCode) {
      url += `&leagueCode=${encodeURIComponent(leagueCode)}`;
    }

    const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) {
      return { status: 'error', code: 'fetch_unavailable', message: 'Fetch unavailable' };
    }

    const res = await fetchGasJson(url, {
      method: 'GET',
      cache: 'no-store',
      fetchImpl: fetchFn,
      timeoutMs: opts.timeoutMs || 12000,
    });
    if (!res.ok) {
      return {
        status: 'error',
        code: res.code,
        retryable: Boolean(res.retryable),
        message: res.message,
      };
    }
    return res.data;
  }

  function _serializeLeaderboardEntries(entries) {
    return entries.map((e) => {
      const item = {
        gameId: e.gameId,
        score: e.score,
      };
      if (e.maxScore !== undefined && e.maxScore !== null) {
        item.maxScore = e.maxScore;
      }
      if (typeof e.won === 'boolean') {
        item.won = e.won;
      }
      return item;
    });
  }

  async function submitDailyLeaderboardScores(opts = {}) {
    const nickname = sanitizeLeaderboardNickname(
      opts.nickname !== undefined ? opts.nickname : getDailyLeaderboardNickname()
    );
    if (nickname.length < 2) {
      return { status: 'error', code: 'invalid_nickname', message: 'Invalid nickname' };
    }
    const participantId = opts.participantId || getLeaderboardParticipantId();
    const entries = Array.isArray(opts.entries)
      ? opts.entries
      : collectTodayDailyLeaderboardEntries();
    const updateNicknameOnly = Boolean(opts.updateNicknameOnly || entries.length === 0);

    const includeSnapshotPeriod =
      opts.includeSnapshotPeriod === 'daily' ||
      opts.includeSnapshotPeriod === 'weekly' ||
      opts.includeSnapshotPeriod === 'all_time'
        ? opts.includeSnapshotPeriod
        : '';

    const payload = {
      type: 'submit_daily_leaderboard_score',
      participantId,
      nickname,
      utcDate: opts.utcDate || todayStr(),
      url:
        opts.url || (typeof window !== 'undefined' && window.location ? window.location.href : ''),
      updateNicknameOnly,
      ...(includeSnapshotPeriod ? { includeSnapshotPeriod } : {}),
      entries: _serializeLeaderboardEntries(entries),
    };

    const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) {
      return { status: 'error', code: 'fetch_unavailable', message: 'Fetch unavailable' };
    }

    const res = await fetchGasJson(opts.apiUrl || getLeaderboardApiUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      fetchImpl: fetchFn,
      timeoutMs: opts.timeoutMs || 12000,
    });
    if (!res.ok) {
      return {
        status: 'error',
        code: res.code,
        retryable: Boolean(res.retryable),
        message: res.message,
      };
    }
    const data = res.data;
    if (data?.status === 'success') {
      setDailyLeaderboardNickname(data.nickname || nickname);
    }
    return data;
  }

  async function createPrivateLeague(opts = {}) {
    const leagueName = sanitizePrivateLeagueName(opts.leagueName);
    if (leagueName.length < 2) {
      return { status: 'error', code: 'invalid_league_name', message: 'Invalid league name' };
    }
    const nickname = sanitizeLeaderboardNickname(
      opts.nickname !== undefined ? opts.nickname : getDailyLeaderboardNickname()
    );
    if (nickname.length < 2) {
      return { status: 'error', code: 'invalid_nickname', message: 'Invalid nickname' };
    }
    const participantId = opts.participantId || getLeaderboardParticipantId();
    const includeSnapshotPeriod =
      opts.includeSnapshotPeriod === 'daily' ||
      opts.includeSnapshotPeriod === 'weekly' ||
      opts.includeSnapshotPeriod === 'all_time'
        ? opts.includeSnapshotPeriod
        : '';
    const rawEntries = Array.isArray(opts.entries)
      ? opts.entries
      : opts.includeEntries
        ? collectTodayDailyLeaderboardEntries()
        : null;
    const payload = {
      type: 'create_private_league',
      participantId,
      nickname,
      leagueName,
      url:
        opts.url || (typeof window !== 'undefined' && window.location ? window.location.href : ''),
      ...(includeSnapshotPeriod ? { includeSnapshotPeriod } : {}),
      ...(rawEntries
        ? {
            utcDate: opts.utcDate || todayStr(),
            entries: _serializeLeaderboardEntries(rawEntries),
          }
        : {}),
    };

    const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) {
      return { status: 'error', code: 'fetch_unavailable', message: 'Fetch unavailable' };
    }

    const res = await fetchGasJson(opts.apiUrl || getLeaderboardApiUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      fetchImpl: fetchFn,
      timeoutMs: opts.timeoutMs || 12000,
    });
    if (!res.ok) {
      return {
        status: 'error',
        code: res.code,
        retryable: Boolean(res.retryable),
        message: res.message,
      };
    }
    const data = res.data;
    if (data?.status === 'success' && data.league?.code) {
      setDailyLeaderboardNickname(data.nickname || nickname);
      _upsertLocalLeague(data.league);
    }
    return data;
  }

  async function joinPrivateLeague(opts = {}) {
    const leagueCode = normalizePrivateLeagueCode(opts.leagueCode || opts.code);
    if (!leagueCode) {
      return { status: 'error', code: 'invalid_league_code', message: 'Invalid league code' };
    }
    const nickname = sanitizeLeaderboardNickname(
      opts.nickname !== undefined ? opts.nickname : getDailyLeaderboardNickname()
    );
    if (nickname.length < 2) {
      return { status: 'error', code: 'invalid_nickname', message: 'Invalid nickname' };
    }
    const participantId = opts.participantId || getLeaderboardParticipantId();
    const includeSnapshotPeriod =
      opts.includeSnapshotPeriod === 'daily' ||
      opts.includeSnapshotPeriod === 'weekly' ||
      opts.includeSnapshotPeriod === 'all_time'
        ? opts.includeSnapshotPeriod
        : '';
    const rawEntries = Array.isArray(opts.entries)
      ? opts.entries
      : opts.includeEntries
        ? collectTodayDailyLeaderboardEntries()
        : null;
    const payload = {
      type: 'join_private_league',
      participantId,
      nickname,
      leagueCode,
      url:
        opts.url || (typeof window !== 'undefined' && window.location ? window.location.href : ''),
      ...(includeSnapshotPeriod ? { includeSnapshotPeriod } : {}),
      ...(rawEntries
        ? {
            utcDate: opts.utcDate || todayStr(),
            entries: _serializeLeaderboardEntries(rawEntries),
          }
        : {}),
    };

    const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) {
      return { status: 'error', code: 'fetch_unavailable', message: 'Fetch unavailable' };
    }

    const res = await fetchGasJson(opts.apiUrl || getLeaderboardApiUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      fetchImpl: fetchFn,
      timeoutMs: opts.timeoutMs || 12000,
    });
    if (!res.ok) {
      return {
        status: 'error',
        code: res.code,
        retryable: Boolean(res.retryable),
        message: res.message,
      };
    }
    const data = res.data;
    if (data?.status === 'success' && data.league?.code) {
      setDailyLeaderboardNickname(data.nickname || nickname);
      _upsertLocalLeague(data.league);
    }
    return data;
  }

  async function leavePrivateLeague(opts = {}) {
    const leagueCode = normalizePrivateLeagueCode(opts.leagueCode || opts.code);
    if (!leagueCode) {
      return { status: 'error', code: 'invalid_league_code', message: 'Invalid league code' };
    }
    const participantId = opts.participantId || getLeaderboardParticipantId();
    const payload = {
      type: 'leave_private_league',
      participantId,
      leagueCode,
      url:
        opts.url || (typeof window !== 'undefined' && window.location ? window.location.href : ''),
    };

    const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) {
      return { status: 'error', code: 'fetch_unavailable', message: 'Fetch unavailable' };
    }

    const res = await fetchGasJson(opts.apiUrl || getLeaderboardApiUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      fetchImpl: fetchFn,
      timeoutMs: opts.timeoutMs || 12000,
    });
    if (!res.ok) {
      return {
        status: 'error',
        code: res.code,
        retryable: Boolean(res.retryable),
        message: res.message,
      };
    }
    const data = res.data;
    if (data?.status === 'success') {
      _removeLocalLeague(leagueCode);
      if (_state.scope === leagueCode) {
        setSelectedLeaderboardScope('global');
      }
      delete _state.snapshots[_scopeKey(leagueCode, 'daily')];
      delete _state.snapshots[_scopeKey(leagueCode, 'weekly')];
      delete _state.snapshots[_scopeKey(leagueCode, 'all_time')];
    }
    return data;
  }

  const TERMINAL_LEADERBOARD_SYNC_ERROR_CODES = new Set([
    'invalid_nickname',
    'invalid_entries',
    'invalid_date',
    'invalid_participant',
  ]);

  function _isRetryableLeaderboardSyncFailure(res) {
    if (!res) return true;
    if (res.status === 'rate_limited' || res.retryable === true) return true;
    if (TERMINAL_LEADERBOARD_SYNC_ERROR_CODES.has(res.code)) return false;
    if (
      res.status === 'error' &&
      !res.code &&
      STALE_DATE_LEADERBOARD_ERROR_RE.test(String(res.message || ''))
    ) {
      return false;
    }
    return res.status !== 'success';
  }

  function _appendExplicitGameEntry(entries, opts) {
    const list = Array.isArray(entries) ? entries.slice() : [];
    if (
      opts?.gameId &&
      opts.score !== undefined &&
      opts.score !== null &&
      !list.some((item) => item.gameId === opts.gameId)
    ) {
      const rule = DAILY_LEADERBOARD_GAME_RULES[opts.gameId];
      const parsedMax = Number(opts.maxScore);
      const effectiveMax =
        rule && Number.isFinite(parsedMax) && parsedMax >= 1 && parsedMax <= rule.maxScore
          ? parsedMax
          : rule?.maxScore;
      const won = typeof opts.won === 'boolean' ? opts.won : undefined;
      const norm = normalizeDailyGameScore(opts.gameId, opts.score, {
        maxScore: effectiveMax,
        won,
      });
      if (norm !== null) {
        list.push({
          gameId: opts.gameId,
          score: Number(opts.score),
          maxScore: effectiveMax,
          ...(typeof won === 'boolean' ? { won } : {}),
          normalizedPoints: norm,
        });
      }
    }
    return list;
  }

  async function syncOptedInDailyScores(opts = {}) {
    const nickname = getDailyLeaderboardNickname();
    if (!nickname) {
      return { status: 'skipped', reason: 'not_opted_in' };
    }
    const utcDate = opts.utcDate || todayStr();
    const baseEntries = Array.isArray(opts.entries)
      ? opts.entries
      : collectTodayDailyLeaderboardEntries();
    const entries = _appendExplicitGameEntry(baseEntries, opts);
    if (!entries.length) {
      return { status: 'skipped', reason: 'no_completed_games' };
    }
    const entrySource = opts.entrySource || opts.entry_source || 'auto';
    const method = opts.method || 'auto_sync';
    const locale = _getLang(opts.lang);

    if (typeof navigator !== 'undefined' && navigator.onLine === false && !opts.fetchImpl) {
      enqueuePendingDailyLeaderboardSync({
        utcDate,
        nickname,
        entries,
        reason: 'offline',
      });
      return {
        status: 'error',
        code: 'offline',
        retryable: true,
        message: 'Offline',
      };
    }

    const res = await submitDailyLeaderboardScores({
      ...opts,
      utcDate,
      nickname,
      entries,
      updateNicknameOnly: false,
    });
    if (res?.status === 'success') {
      clearPendingDailyLeaderboardSync(utcDate);
      trackEvent('daily_leaderboard_sync', {
        entry_source: entrySource,
        method,
        daily_completed: entries.length,
        locale,
      });
    } else {
      const reason = _classifyLeaderboardError(res);
      if (_isRetryableLeaderboardSyncFailure(res)) {
        enqueuePendingDailyLeaderboardSync({
          utcDate,
          nickname,
          entries,
          reason,
        });
      }
      trackEvent('daily_leaderboard_error', {
        entry_source: entrySource,
        method,
        reason,
        locale,
      });
    }
    return res;
  }

  function replayPendingDailyLeaderboardSync(opts = {}) {
    if (_state.pendingSyncReplayPromise) {
      return _state.pendingSyncReplayPromise;
    }
    const run = (async () => {
      const isOffline =
        typeof navigator !== 'undefined' && navigator.onLine === false && !opts.fetchImpl;
      const queue = getPendingDailyLeaderboardSync();
      const dates = Object.keys(queue).sort();
      if (!dates.length) {
        return { status: 'idle', replayed: 0, remaining: 0 };
      }
      if (isOffline) {
        return { status: 'skipped', reason: 'offline', replayed: 0, remaining: dates.length };
      }

      const today = todayStr();
      const locale = _getLang(opts.lang);
      const entrySource = opts.entrySource || opts.entry_source || 'offline_queue';
      let replayed = 0;

      for (const utcDate of dates) {
        const record = queue[utcDate];
        if (!record) continue;
        const nickname = sanitizeLeaderboardNickname(
          getDailyLeaderboardNickname() || record.nickname
        );
        if (nickname.length < 2) {
          clearPendingDailyLeaderboardSync(utcDate);
          continue;
        }

        const mergedByGame = new Map();
        if (Array.isArray(record.entries)) {
          for (const item of record.entries) {
            if (item?.gameId) mergedByGame.set(String(item.gameId).toLowerCase(), item);
          }
        }
        if (utcDate === today) {
          for (const item of collectTodayDailyLeaderboardEntries()) {
            if (item?.gameId) mergedByGame.set(String(item.gameId).toLowerCase(), item);
          }
        }
        const entries = Array.from(mergedByGame.values());
        if (!entries.length) {
          clearPendingDailyLeaderboardSync(utcDate);
          continue;
        }

        const res = await submitDailyLeaderboardScores({
          ...opts,
          utcDate,
          nickname,
          entries,
          updateNicknameOnly: false,
        });

        if (res?.status === 'success') {
          clearPendingDailyLeaderboardSync(utcDate);
          replayed += 1;
          trackEvent('daily_leaderboard_sync', {
            entry_source: entrySource,
            method: 'offline_replay',
            daily_completed: entries.length,
            locale,
          });
          if (utcDate === today && typeof document !== 'undefined') {
            const lbEl = $id('fa-modal-daily-lb');
            const isPendingCard =
              lbEl &&
              (lbEl.classList?.contains?.('is-pending') ||
                /\bis-pending\b/.test(String(lbEl.className || '')));
            if (isPendingCard) {
              renderPostGameLeaderboardSyncedView(lbEl, nickname, locale);
            }
          }
        } else {
          const reason = _classifyLeaderboardError(res);
          trackEvent('daily_leaderboard_error', {
            entry_source: entrySource,
            method: 'offline_replay',
            reason,
            locale,
          });
          if (!_isRetryableLeaderboardSyncFailure(res)) {
            clearPendingDailyLeaderboardSync(utcDate);
            continue;
          }
          break;
        }
      }

      const remaining = Object.keys(getPendingDailyLeaderboardSync()).length;
      return {
        status: remaining === 0 ? 'success' : replayed > 0 ? 'partial' : 'error',
        replayed,
        remaining,
      };
    })().finally(() => {
      _state.pendingSyncReplayPromise = null;
    });

    _state.pendingSyncReplayPromise = run;
    return run;
  }

  function _handleTablistKeydown(e, tabIds, onSelectPeriod) {
    const key = e?.key;
    if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return;
    const currentTab = e.target?.closest ? e.target.closest('[role="tab"]') : e.target;
    const tabs = tabIds
      .map((id) => $id(id))
      .filter((el) => el && !el.hidden && !el.classList?.contains?.('hidden'));
    if (tabs.length < 2) return;
    const curIdx = tabs.indexOf(currentTab);
    if (curIdx === -1) return;
    let nextIdx = curIdx;
    if (key === 'ArrowRight') nextIdx = (curIdx + 1) % tabs.length;
    else if (key === 'ArrowLeft') nextIdx = (curIdx - 1 + tabs.length) % tabs.length;
    else if (key === 'Home') nextIdx = 0;
    else if (key === 'End') nextIdx = tabs.length - 1;
    e.preventDefault?.();
    const nextTab = tabs[nextIdx];
    const nextPeriod = nextTab?.getAttribute?.('data-lb-period');
    if (
      nextPeriod === 'daily' ||
      nextPeriod === 'weekly' ||
      nextPeriod === 'all_time' ||
      nextPeriod === 'h2h'
    ) {
      onSelectPeriod(nextPeriod);
    }
    nextTab?.focus?.();
  }

  function _formatErrorMessage(errObj, lang, actionContext) {
    if (!errObj) return '';
    if (errObj.status === 'rate_limited') {
      return _t(
        'lb_rate_limited',
        'Too many requests — please retry in {sec}s.',
        'Demasiadas solicitudes — reintenta en {sec}s.',
        { sec: errObj.retryAfterSec || 60 },
        lang
      );
    }
    if (errObj.code === 'league_not_found') {
      return _t(
        'lb_league_not_found',
        'League not found. Check the 6-character invite code.',
        'Liga no encontrada. Revisa el código de invitación de 6 caracteres.',
        null,
        lang
      );
    }
    if (errObj.code === 'league_full') {
      return _t(
        'lb_league_full',
        'This league is full (50 members max).',
        'Esta liga está llena (máximo 50 miembros).',
        null,
        lang
      );
    }
    if (errObj.code === 'max_leagues_reached') {
      return _t(
        'lb_max_leagues',
        'You can belong to at most 10 private leagues.',
        'Puedes pertenecer a un máximo de 10 ligas privadas.',
        null,
        lang
      );
    }
    if (errObj.code === 'invalid_league_code') {
      return _t(
        'lb_invalid_league_code',
        'Enter a valid 6-character invite code.',
        'Introduce un código de invitación válido de 6 caracteres.',
        null,
        lang
      );
    }
    if (errObj.code === 'invalid_league_name') {
      return _t(
        'lb_invalid_league_name',
        'Enter a league name (2–24 characters).',
        'Introduce un nombre de liga (2–24 caracteres).',
        null,
        lang
      );
    }
    if (errObj.code === 'invalid_nickname') {
      return _t(
        'lb_nickname_invalid',
        'Enter a nickname (2–16 characters).',
        'Introduce un apodo (2–16 caracteres).',
        null,
        lang
      );
    }
    if (actionContext === 'load_private_standings') {
      return _t(
        'lb_private_standings_error',
        'Could not load league standings right now.',
        'No se pudo cargar la clasificación de esta liga ahora mismo.',
        null,
        lang,
        'Não foi possível carregar a classificação desta liga agora.'
      );
    }
    if (actionContext === 'create_league') {
      return _t(
        'lb_create_league_error',
        'Could not create your private league right now. Check your connection and try again.',
        'No se pudo crear tu liga privada ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
        null,
        lang,
        'Não foi possível criar sua liga privada agora. Verifique sua conexão e tente novamente.'
      );
    }
    if (actionContext === 'join_league') {
      return _t(
        'lb_join_league_error',
        'Could not join this league right now. Check your connection and try again.',
        'No se pudo unir a esta liga ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
        null,
        lang,
        'Não foi possível entrar nesta liga agora. Verifique sua conexão e tente novamente.'
      );
    }
    if (actionContext === 'leave_league') {
      return _t(
        'lb_leave_league_error',
        'Could not leave this league right now. Please try again.',
        'No se pudo salir de esta liga ahora mismo. Inténtalo de nuevo.',
        null,
        lang,
        'Não foi possível sair desta liga agora. Tente novamente.'
      );
    }
    if (actionContext === 'preview_league') {
      return _t(
        'lb_preview_league_error',
        'Could not load this league invite right now. Check your connection and try again.',
        'No se pudo cargar esta invitación de liga ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
        null,
        lang,
        'Não foi possível carregar este convite de liga agora. Verifique sua conexão e tente novamente.'
      );
    }
    if (actionContext === 'submit_score') {
      return _t(
        'lb_submit_score_error',
        'Could not save your score right now. Check your connection and try again.',
        'No se pudo guardar tu puntuación ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
        null,
        lang,
        'Não foi possível salvar sua pontuação agora. Verifique sua conexão e tente novamente.'
      );
    }
    return _t(
      'lb_offline_error',
      'Could not load global standings right now.',
      'No se pudo cargar la clasificación global ahora mismo.',
      null,
      lang,
      'Não foi possível carregar a classificação global agora.'
    );
  }

  function _getActiveLeagueInfo(scopeOverride) {
    const targetScope = scopeOverride || _state.scope;
    if (!targetScope || targetScope === 'global') return null;
    const joined = getJoinedPrivateLeagues();
    const found = joined.find((l) => l.code === targetScope);
    const snap =
      _state.snapshots[_scopeKey(targetScope, _state.period)] ||
      _state.snapshots[_scopeKey(targetScope, 'daily')] ||
      _state.snapshots[_scopeKey(targetScope, 'weekly')] ||
      _state.snapshots[_scopeKey(targetScope, 'all_time')];
    const memberCount = snap?.league?.memberCount ?? snap?.totalPlayers;
    if (found) {
      return {
        ...found,
        name: sanitizePrivateLeagueName(snap?.league?.name) || found.name,
        ...(typeof memberCount === 'number' ? { memberCount } : {}),
      };
    }
    if (snap?.league) {
      return {
        code: snap.league.code,
        name: snap.league.name,
        ...(typeof memberCount === 'number' ? { memberCount } : {}),
      };
    }
    return { code: targetScope, name: targetScope };
  }

  function _renderScopePillsHtml(lang, isModal) {
    const joined = getJoinedPrivateLeagues();
    const activeScope =
      isModal && _state.modalView !== 'standings' ? '__manage__' : _state.scope || 'global';
    const globalLabel = _t('lb_scope_global', 'Global', 'Global', null, lang);
    const addLabel = isModal
      ? _t('lb_create_join_btn', '+ Create / Join', '+ Crear / Unirse', null, lang)
      : _t('lb_add_league_btn', '+ League', '+ Liga', null, lang);

    const pills = [];
    const isGlobalActive = activeScope === 'global';
    pills.push(
      `<button type="button" class="fa-lb-scope-pill${isGlobalActive ? ' is-active' : ''}" data-lb-scope="global"${isGlobalActive ? ' aria-current="page"' : ''}>${escapeStatsHtml(globalLabel)}</button>`
    );

    for (let i = 0; i < joined.length; i++) {
      const lg = joined[i];
      const isActive = activeScope === lg.code;
      pills.push(
        `<button type="button" class="fa-lb-scope-pill${isActive ? ' is-active' : ''}" data-lb-scope="${escapeStatsHtml(lg.code)}"${isActive ? ' aria-current="page"' : ''}>${escapeStatsHtml(lg.name)}</button>`
      );
    }

    const isAddActive = isModal && _state.modalView === 'manage';
    pills.push(
      `<button type="button" class="fa-lb-scope-pill fa-lb-scope-pill--add${isAddActive ? ' is-active' : ''}" data-lb-action="open-league-manage"${isAddActive ? ' aria-current="page"' : ''}>${escapeStatsHtml(addLabel)}</button>`
    );
    return pills.join('');
  }

  function _renderTableRowsHtml(entries, maxGames, lang) {
    return entries
      .map((row) => {
        const isZero =
          (Number(row.totalPoints) || 0) === 0 && (Number(row.gamesCompleted) || 0) === 0;
        const rankClass =
          !isZero && row.rank === 1
            ? 'fa-lb-rank fa-lb-rank--top1'
            : !isZero && row.rank <= 3
              ? 'fa-lb-rank fa-lb-rank--podium'
              : 'fa-lb-rank';
        const isMeClass = row.isMe ? ' fa-lb-row--me' : '';
        const mutedClass = isZero && !row.isMe ? ' fa-lb-row--muted' : '';
        const meBadge = row.isMe
          ? ` <span class="fa-lb-me-pill">${escapeStatsHtml(_t('lb_you_badge', 'YOU', 'TÚ', null, lang))}</span>`
          : '';
        const gamesStr =
          maxGames === null || maxGames === undefined || !(Number(maxGames) > 0)
            ? _t(
                'lb_games_uncapped',
                '{completed} games',
                '{completed} juegos',
                { completed: _fmtNum(row.gamesCompleted, lang) },
                lang,
                '{completed} jogos'
              )
            : _t(
                'lb_games_short',
                '{completed}/{total}',
                '{completed}/{total}',
                { completed: row.gamesCompleted, total: maxGames },
                lang
              );
        const ptsStr = _t(
          'lb_pts_unit',
          '{pts} pts',
          '{pts} pts',
          { pts: _fmtNum(row.totalPoints, lang) },
          lang
        );
        return `<tr class="fa-lb-row${isMeClass}${mutedClass}"${row.isMe ? ' data-lb-me="true"' : ''}><td class="${rankClass}">${row.rank}</td><td class="fa-lb-player">${escapeStatsHtml(row.nickname)}${meBadge}</td><td class="fa-lb-games">${escapeStatsHtml(gamesStr)}</td><td class="fa-lb-points">${escapeStatsHtml(ptsStr)}</td></tr>`;
      })
      .join('');
  }

  function _resolveH2HGameName(gameId, lang) {
    const gid = String(gameId || '').trim();
    const i18nName =
      typeof window !== 'undefined' &&
      window.FootyI18n &&
      typeof window.FootyI18n.getGameTitle === 'function'
        ? window.FootyI18n.getGameTitle(gid, lang)
        : '';
    if (i18nName) return i18nName;
    const reg = GAMES_REGISTRY[gid];
    if (reg && reg.name) return reg.name;
    return gid.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
  }

  function _formatH2HSubtitle(snapshot, lang) {
    const memberCount = snapshot?.league?.memberCount ?? snapshot?.totalPlayers;
    if (typeof memberCount === 'number' && Number.isFinite(memberCount)) {
      return _t(
        'lb_subtitle_h2h',
        'Private League · {count} members · Rolling 7-day rivalries',
        'Liga privada · {count} miembros · Rivalidades de 7 días',
        { count: _fmtNum(memberCount, lang) },
        lang,
        'Liga privada · {count} membros · Rivalidades de 7 dias'
      );
    }
    const badge = _t(
      'lb_private_badge',
      'Private League',
      'Liga Privada',
      null,
      lang,
      'Liga Privada'
    );
    const h2hDesc = pickLocale(
      {
        en: 'Rolling 7-day rivalries',
        es: 'Rivalidades de 7 días',
        pt: 'Rivalidades de 7 dias',
      },
      lang
    );
    return `${badge} · ${h2hDesc}`;
  }

  function _focusH2HToggleButton(container, rival) {
    if (!container || !rival || typeof container.querySelectorAll !== 'function') return;
    const buttons = container.querySelectorAll('button[data-lb-h2h-toggle]');
    for (const btn of buttons) {
      if (btn?.getAttribute?.('data-lb-h2h-toggle') === rival) {
        btn.focus?.();
        return;
      }
    }
  }

  function _renderH2HTableHtml(rivals, lang, opts = {}) {
    const headingId = opts.headingId || 'fa-lb-modal-heading';
    const maxRows = opts.maxRows || 0;
    const list = maxRows > 0 ? rivals.slice(0, maxRows) : rivals;
    const totalW = rivals.reduce((s, r) => s + (Number(r.wins) || 0), 0);
    const totalD = rivals.reduce((s, r) => s + (Number(r.draws) || 0), 0);
    const totalL = rivals.reduce((s, r) => s + (Number(r.losses) || 0), 0);
    const totalShared = rivals.reduce((s, r) => s + (Number(r.sharedGames) || 0), 0);

    const summaryText = _t(
      'lb_h2h_summary',
      'Your 7-Day Rivalry Record: {w}W - {d}D - {l}L across {games} shared puzzles',
      'Tu historial en 7 días: {w}V - {d}E - {l}D en {games} retos compartidos',
      { w: totalW, d: totalD, l: totalL, games: totalShared },
      lang,
      'Seu histórico de 7 dias: {w}V - {d}E - {l}D em {games} jogos em comum'
    );

    const colRival = _t('lb_h2h_col_rival', 'RIVAL', 'RIVAL', null, lang);
    const colRecord = _t('lb_h2h_col_record', 'RECORD (W-D-L)', 'RÉCORD (V-E-D)', null, lang);
    const colShared = _t('lb_h2h_col_shared', 'SHARED', 'JUEGOS', null, lang);
    const colNetPts = _t('lb_h2h_col_net_pts', 'NET PTS', 'PTS NETOS', null, lang);
    const h2hRegionAria = _t(
      'lb_h2h_region_aria',
      'Head-to-head rivalries',
      'Duelos cara a cara',
      null,
      lang
    );

    const rowsHtml = list
      .map((r, rowIdx) => {
        const nick = String(r.nickname || 'Player');
        const w = Number(r.wins) || 0;
        const d = Number(r.draws) || 0;
        const l = Number(r.losses) || 0;
        const shared = Number(r.sharedGames) || 0;
        const net = Number(r.netPoints) || 0;
        const isExpanded = _state.expandedH2HRival === nick;
        const dotCls = w > l ? 'fa-lb-h2h-dot--win' : l > w ? 'fa-lb-h2h-dot--loss' : '';
        const pillCls =
          w > l ? 'fa-lb-h2h-record-pill--win' : l > w ? 'fa-lb-h2h-record-pill--loss' : '';
        const netCls = net > 0 ? 'fa-lb-h2h-net--pos' : net < 0 ? 'fa-lb-h2h-net--neg' : '';
        const netStr = `${net > 0 ? '+' : ''}${_fmtNum(net, lang)} pts`;
        const sharedLabel =
          shared === 1
            ? _t('lb_h2h_games_one', '1 game', '1 juego', null, lang)
            : _t('lb_h2h_games_count', '{count} games', '{count} juegos', { count: shared }, lang);

        const detailId = `${headingId}-h2h-detail-${rowIdx}`;
        let detailHtml = '';
        if (isExpanded) {
          const games = Array.isArray(r.games) ? r.games.slice(0, 8) : [];
          const firstGameId = games[0]?.gameId || 'top_transfers';
          const itemsHtml = games
            .map((g) => {
              const gName = _resolveH2HGameName(g.gameId, lang);
              const gDot =
                g.outcome === 'win'
                  ? 'fa-lb-h2h-dot--win'
                  : g.outcome === 'loss'
                    ? 'fa-lb-h2h-dot--loss'
                    : '';
              const outcomeText =
                g.outcome === 'win'
                  ? _t('lb_h2h_win', 'Win', 'Victoria', null, lang)
                  : g.outcome === 'loss'
                    ? _t('lb_h2h_loss', 'Loss', 'Derrota', null, lang)
                    : _t('lb_h2h_draw', 'Draw', 'Empate', null, lang);
              const outcomeCls =
                g.outcome === 'win'
                  ? 'fa-lb-h2h-outcome--win'
                  : g.outcome === 'loss'
                    ? 'fa-lb-h2h-outcome--loss'
                    : 'fa-lb-h2h-outcome--draw';
              const vsText = _t(
                'lb_h2h_you_vs',
                'You {my} vs {rival}',
                'Tú {my} vs {rival}',
                { my: g.myPoints, rival: g.rivalPoints },
                lang,
                'Você {my} x {rival}'
              );
              const dateSuffix = g.utcDate ? ` (${g.utcDate.slice(5)})` : '';
              return (
                `<li class="fa-lb-h2h-game-item">` +
                `<span class="fa-lb-h2h-dot ${gDot}" aria-hidden="true"></span>` +
                `<span><strong class="fa-lb-h2h-game-title">${escapeStatsHtml(gName + dateSuffix)}:</strong> ` +
                `${escapeStatsHtml(vsText)} · <span class="${outcomeCls}">${escapeStatsHtml(outcomeText)}</span></span>` +
                `</li>`
              );
            })
            .join('');
          const rematchLabel = _t(
            'lb_h2h_rematch_btn',
            'Rematch {name}',
            'Revancha vs {name}',
            { name: nick },
            lang
          );
          detailHtml =
            `<tr id="${escapeStatsHtml(detailId)}" class="fa-lb-h2h-detail-row"><td class="fa-lb-h2h-detail-cell" colspan="4">` +
            `<div class="fa-lb-h2h-detail-box">` +
            `<ul class="fa-lb-h2h-games-list">${itemsHtml}</ul>` +
            `<button type="button" class="fa-lb-h2h-rematch-btn" data-lb-action="h2h-rematch" data-lb-rival="${escapeStatsHtml(nick)}" data-lb-game="${escapeStatsHtml(firstGameId)}">${escapeStatsHtml(rematchLabel)}</button>` +
            `</div></td></tr>`;
        }

        return (
          `<tr class="fa-lb-h2h-row${isExpanded ? ' is-expanded' : ''}">` +
          `<td class="fa-lb-h2h-cell"><button type="button" class="fa-lb-h2h-toggle-btn" data-lb-h2h-toggle="${escapeStatsHtml(nick)}" aria-expanded="${isExpanded ? 'true' : 'false'}"${isExpanded ? ` aria-controls="${escapeStatsHtml(detailId)}"` : ''}><span class="fa-lb-h2h-rival"><span class="fa-lb-h2h-dot ${dotCls}" aria-hidden="true"></span><span>${escapeStatsHtml(nick)}</span></span></button></td>` +
          `<td class="fa-lb-h2h-cell"><span class="fa-lb-h2h-record-pill ${pillCls}">${w}-${d}-${l}</span></td>` +
          `<td class="fa-lb-h2h-cell fa-lb-h2h-shared">${escapeStatsHtml(sharedLabel)}</td>` +
          `<td class="fa-lb-h2h-cell fa-lb-h2h-cell--right fa-lb-h2h-net ${netCls}">${escapeStatsHtml(netStr)}</td>` +
          `</tr>` +
          detailHtml
        );
      })
      .join('');

    return (
      `<p class="fa-lb-h2h-summary">${escapeStatsHtml(summaryText)}</p>` +
      `<div class="fa-lb-h2h-table-wrap fa-scroll-region" tabindex="0" role="region" aria-label="${escapeStatsHtml(h2hRegionAria)}">` +
      `<table class="fa-lb-table fa-lb-h2h-table" aria-labelledby="${escapeStatsHtml(headingId)}">` +
      `<thead><tr>` +
      `<th scope="col" class="fa-lb-th">${escapeStatsHtml(colRival)}</th>` +
      `<th scope="col" class="fa-lb-th">${escapeStatsHtml(colRecord)}</th>` +
      `<th scope="col" class="fa-lb-th">${escapeStatsHtml(colShared)}</th>` +
      `<th scope="col" class="fa-lb-th fa-lb-th--right">${escapeStatsHtml(colNetPts)}</th>` +
      `</tr></thead><tbody>${rowsHtml}</tbody></table></div>`
    );
  }

  function _formatStandingsSubtitle({
    period,
    isPrivate,
    snapshot,
    lang,
    includePlayerCount = false,
  }) {
    const isH2H = isPrivate && period === 'h2h';
    if (isH2H) {
      return _formatH2HSubtitle(snapshot, lang);
    }
    const isWeekly = period === 'weekly';
    const isAllTime = period === 'all_time';
    const baseSub = isAllTime
      ? _t(
          'lb_subtitle_all_time',
          'Cumulative normalized score across all daily games',
          'Puntuación normalizada acumulada de todos los tiempos',
          null,
          lang,
          'Pontuação normalizada acumulada de todos os tempos'
        )
      : isWeekly
        ? _t(
            'lb_subtitle_weekly',
            'Rolling 7-day normalized score across all daily games',
            'Puntuación normalizada acumulada de los últimos 7 días',
            null,
            lang
          )
        : _t(
            'lb_subtitle_daily',
            `Combined normalized score across all ${DAILY_LEADERBOARD_MAX_GAMES} daily games (${_fmtNum(DAILY_LEADERBOARD_MAX_POINTS, 'en')} pts max)`,
            `Puntuación normalizada combinada en los ${DAILY_LEADERBOARD_MAX_GAMES} juegos diarios (máx. ${_fmtNum(DAILY_LEADERBOARD_MAX_POINTS, 'es')} pts)`,
            null,
            lang,
            `Pontuação normalizada combinada nos ${DAILY_LEADERBOARD_MAX_GAMES} jogos diários (máx. ${_fmtNum(DAILY_LEADERBOARD_MAX_POINTS, 'pt')} pts)`
          );
    if (isPrivate) {
      const memberCount = snapshot?.league?.memberCount ?? snapshot?.totalPlayers;
      const prefix =
        typeof memberCount === 'number'
          ? _t(
              'lb_private_meta',
              'Private League · {count} members',
              'Liga Privada · {count} miembros',
              { count: _fmtNum(memberCount, lang) },
              lang
            )
          : _t('lb_private_badge', 'Private League', 'Liga Privada', null, lang);
      return `${prefix} · ${baseSub}`;
    }
    const playersSuffix =
      includePlayerCount && snapshot && typeof snapshot.totalPlayers === 'number'
        ? ` · ${_t('lb_total_players', '{count} players', '{count} jugadores', { count: _fmtNum(snapshot.totalPlayers, lang) }, lang)}`
        : '';
    return baseSub + playersSuffix;
  }

  function _setPeriodTabState(tabEl, isActive) {
    tabEl.classList.toggle('is-active', isActive);
    tabEl.setAttribute('aria-selected', String(isActive));
    tabEl.setAttribute('tabindex', isActive ? '0' : '-1');
  }

  function _syncPeriodTabs({
    tabDaily,
    tabWeekly,
    tabAllTime,
    tabH2H,
    panel,
    tabIdPrefix,
    period,
    isPrivate,
    lang,
    updateCoreLabels = false,
  }) {
    const isH2H = isPrivate && period === 'h2h';
    const isWeekly = period === 'weekly';
    const isAllTime = period === 'all_time';
    const isDailyActive = !isWeekly && !isAllTime && !isH2H;

    if (updateCoreLabels) {
      if (tabDaily) {
        tabDaily.textContent = _t('lb_tab_daily', 'Daily', 'Diaria', null, lang, 'Diária');
        _setPeriodTabState(tabDaily, isDailyActive);
      }
      if (tabWeekly) {
        tabWeekly.textContent = _t('lb_tab_weekly', 'Weekly', 'Semanal', null, lang, 'Semanal');
        _setPeriodTabState(tabWeekly, isWeekly);
      }
    } else if (tabDaily && tabWeekly) {
      _setPeriodTabState(tabDaily, isDailyActive);
      _setPeriodTabState(tabWeekly, isWeekly);
    }
    if (tabAllTime) {
      tabAllTime.textContent = _t('lb_tab_all_time', 'All-Time', 'Histórica', null, lang, 'Geral');
      _setPeriodTabState(tabAllTime, isAllTime);
    }
    if (tabH2H) {
      tabH2H.textContent = _t('lb_tab_h2h', 'Head-to-Head', 'Cara a Cara', null, lang);
      _setHidden(tabH2H, !isPrivate);
      _setPeriodTabState(tabH2H, isH2H);
    }
    if (panel) {
      const activeSuffix = isH2H ? 'h2h' : isAllTime ? 'all-time' : isWeekly ? 'weekly' : 'daily';
      panel.setAttribute('aria-labelledby', `${tabIdPrefix}-${activeSuffix}`);
    }
  }

  function _renderErrorActionButtonHtml(errObj, scope, isPrivate, lang) {
    return isPrivate && errObj.code === 'league_not_found'
      ? `<button type="button" class="fa-lb-retry-btn" data-lb-action="remove-stale-league" data-lb-code="${escapeStatsHtml(scope)}">${escapeStatsHtml(_t('lb_remove_league_btn', 'Remove League', 'Quitar Liga', null, lang))}</button>`
      : `<button type="button" class="fa-lb-retry-btn" data-lb-action="retry">${escapeStatsHtml(_t('lb_retry_btn', 'Retry', 'Reintentar', null, lang))}</button>`;
  }

  function _getEmptyStandingsMessage(isPrivate, period, lang) {
    if (isPrivate) {
      return _t(
        'lb_empty_private',
        'No members in this league yet. Share your invite code to compete!',
        'Aún no hay miembros en esta liga. ¡Comparte tu código para competir!',
        null,
        lang
      );
    }
    if (period === 'all_time') {
      return _t(
        'lb_empty_all_time',
        'No all-time scores posted yet. Be the first on the board!',
        'Aún no hay puntuaciones históricas. ¡Sé el primero en subir!',
        null,
        lang,
        'Ainda não há pontuações no ranking geral. Seja o primeiro!'
      );
    }
    if (period === 'weekly') {
      return _t(
        'lb_empty_weekly',
        'No weekly scores posted yet. Be the first on the board!',
        'Aún no hay puntuaciones esta semana. ¡Sé el primero!',
        null,
        lang
      );
    }
    return _t(
      'lb_empty_daily',
      'No scores posted yet today. Be the first on the board!',
      'Aún no hay puntuaciones hoy. ¡Sé el primero en subir!',
      null,
      lang
    );
  }

  function _getEmptyH2HMessage(hasMe, lang) {
    return hasMe
      ? _t(
          'lb_h2h_empty',
          'No shared puzzles with league members yet. Play today’s games to start rivalries!',
          'Aún no hay retos compartidos con miembros de la liga. ¡Juega hoy para empezar rivalidades!',
          null,
          lang
        )
      : _t(
          'lb_h2h_no_me',
          'Set a nickname and play a daily game to track your Head-to-Head rivalries.',
          'Elige un apodo y juega un reto diario para seguir tus duelos cara a cara.',
          null,
          lang
        );
  }

  function _renderStandingsTableHtml(
    rows,
    maxGames,
    lang,
    { labelledBy, tbodyId = '', scrollWrap = false } = {}
  ) {
    const colRank = _t('lb_col_rank', 'RANK', 'POS', null, lang);
    const colPlayer = _t('lb_col_player', 'PLAYER', 'JUGADOR', null, lang);
    const colGames = _t('lb_col_games', 'GAMES', 'JUEGOS', null, lang);
    const colPoints = _t('lb_col_points', 'POINTS', 'PUNTOS', null, lang);
    const tbodyAttr = tbodyId ? ` id="${escapeStatsHtml(tbodyId)}"` : '';
    const tableHtml = `<table class="fa-lb-table" aria-labelledby="${escapeStatsHtml(labelledBy)}"><thead><tr><th scope="col" class="fa-lb-th fa-lb-th--rank">${escapeStatsHtml(colRank)}</th><th scope="col" class="fa-lb-th">${escapeStatsHtml(colPlayer)}</th><th scope="col" class="fa-lb-th fa-lb-th--right">${escapeStatsHtml(colGames)}</th><th scope="col" class="fa-lb-th fa-lb-th--right">${escapeStatsHtml(colPoints)}</th></tr></thead><tbody${tbodyAttr}>${_renderTableRowsHtml(rows, maxGames, lang)}</tbody></table>`;
    return scrollWrap ? `<div class="fa-lb-table-scroll">${tableHtml}</div>` : tableHtml;
  }

  function _renderPersonalStatsSpansHtml({
    rankText,
    name,
    gamesCompleted,
    maxGames,
    totalPoints,
    lang,
  }) {
    const youLabel = _t('lb_you_named', 'You ({name})', 'Tú ({name})', { name }, lang);
    const gamesLabel = _formatGamesLabel(gamesCompleted, maxGames, lang);
    const ptsLabel = _t(
      'lb_pts_unit',
      '{pts} pts',
      '{pts} pts',
      { pts: _fmtNum(totalPoints, lang) },
      lang
    );
    return (
      `<span class="fa-lb-personal-rank">${escapeStatsHtml(rankText)}</span>` +
      `<span class="fa-lb-personal-name">${escapeStatsHtml(youLabel)}</span>` +
      `<span class="fa-lb-personal-games">${escapeStatsHtml(gamesLabel)}</span>` +
      `<span class="fa-lb-personal-points">${escapeStatsHtml(ptsLabel)}</span>`
    );
  }

  function _renderLobbyCard(lang) {
    const section = $id('fa-daily-leaderboard-section');
    if (!section) return;

    const scope = _state.scope || 'global';
    const isPrivate = scope !== 'global';
    if (!isPrivate && _state.period === 'h2h') {
      _state.period = 'daily';
    }
    const period = _state.period;
    const key = _scopeKey(scope, period);
    const isH2H = isPrivate && period === 'h2h';
    const isWeekly = period === 'weekly';
    const isAllTime = period === 'all_time';
    const activeLeague = isPrivate ? _getActiveLeagueInfo() : null;
    const snapshot = _state.snapshots[key];
    const isLoading = Boolean(_state.loading[key]);
    const errObj = _state.errors[key];
    const nickname = getDailyLeaderboardNickname();
    const maxGames = isAllTime
      ? null
      : snapshot?.maxGames ||
        (isWeekly || isH2H ? DAILY_LEADERBOARD_WEEKLY_MAX_GAMES : DAILY_LEADERBOARD_MAX_GAMES);

    const titleEl = $id('fa-lb-title');
    const subtitleEl = $id('fa-lb-subtitle');
    const scopeBar = $id('fa-lb-scope-bar');
    const tabDaily = $id('fa-lb-tab-daily');
    const tabWeekly = $id('fa-lb-tab-weekly');
    const tabAllTime = $id('fa-lb-tab-all-time');
    const tabH2H = $id('fa-lb-tab-h2h');
    const bodyEl = $id('fa-lb-preview-body');
    const statusEl = $id('fa-lb-preview-status');
    const tableWrap = $id('fa-lb-preview-table-wrap');
    const personalBar = $id('fa-lb-personal-bar');

    if (scopeBar) {
      scopeBar.setAttribute(
        'aria-label',
        _t('lb_scope_switcher_aria', 'League switcher', 'Selector de liga', null, lang)
      );
      scopeBar.innerHTML = _renderScopePillsHtml(lang, false);
    }

    if (titleEl) {
      if (isPrivate && activeLeague) {
        titleEl.textContent = (snapshot?.league?.name || activeLeague.name).toUpperCase();
      } else {
        titleEl.textContent = isAllTime
          ? _t(
              'lb_title_all_time',
              'ALL-TIME LEADERBOARD',
              'CLASIFICACIÓN HISTÓRICA',
              null,
              lang,
              'CLASSIFICAÇÃO GERAL'
            )
          : isWeekly
            ? _t('lb_title_weekly', 'WEEKLY LEADERBOARD', 'CLASIFICACIÓN SEMANAL', null, lang)
            : _t('lb_title_daily', 'DAILY LEADERBOARD', 'CLASIFICACIÓN DIARIA', null, lang);
      }
    }
    if (subtitleEl) {
      subtitleEl.textContent = _formatStandingsSubtitle({
        period,
        isPrivate,
        snapshot,
        lang,
        includePlayerCount: false,
      });
    }
    _syncPeriodTabs({
      tabDaily,
      tabWeekly,
      tabAllTime,
      tabH2H,
      panel: $id('fa-lb-preview-panel'),
      tabIdPrefix: 'fa-lb-tab',
      period,
      isPrivate,
      lang,
      updateCoreLabels: false,
    });

    if (isLoading && !snapshot) {
      if (tableWrap) tableWrap.classList.add('hidden');
      if (statusEl) {
        statusEl.classList.remove('hidden');
        statusEl.innerHTML = `<p class="fa-lb-status-text">${escapeStatsHtml(_t('lb_loading', 'Loading standings...', 'Cargando clasificación...', null, lang))}</p>`;
      }
    } else if (errObj && !snapshot) {
      if (tableWrap) tableWrap.classList.add('hidden');
      if (statusEl) {
        statusEl.classList.remove('hidden');
        const extraBtn = _renderErrorActionButtonHtml(errObj, scope, isPrivate, lang);
        statusEl.innerHTML = `<p class="fa-lb-status-text fa-lb-status-text--error">${escapeStatsHtml(_formatErrorMessage(errObj, lang, isPrivate ? 'load_private_standings' : 'load_global_standings'))}</p>${extraBtn}`;
      }
    } else if (isH2H) {
      const rivals = Array.isArray(snapshot?.headToHead) ? snapshot.headToHead : [];
      if (rivals.length === 0) {
        if (tableWrap) tableWrap.classList.add('hidden');
        if (statusEl) {
          statusEl.classList.remove('hidden');
          statusEl.innerHTML = `<p class="fa-lb-status-text">${escapeStatsHtml(_getEmptyH2HMessage(Boolean(snapshot?.me), lang))}</p>`;
        }
      } else {
        if (statusEl) {
          statusEl.classList.add('hidden');
          statusEl.innerHTML = '';
        }
        if (tableWrap) {
          tableWrap.classList.remove('hidden');
          tableWrap.innerHTML = _renderH2HTableHtml(rivals, lang, {
            headingId: 'fa-lb-title',
            maxRows: 5,
          });
        }
      }
    } else {
      const top5 = Array.isArray(snapshot?.entries) ? snapshot.entries.slice(0, 5) : [];
      if (top5.length === 0) {
        if (tableWrap) tableWrap.classList.add('hidden');
        if (statusEl) {
          statusEl.classList.remove('hidden');
          statusEl.innerHTML = `<p class="fa-lb-status-text">${escapeStatsHtml(_getEmptyStandingsMessage(isPrivate, period, lang))}</p>`;
        }
      } else {
        if (statusEl) {
          statusEl.classList.add('hidden');
          statusEl.innerHTML = '';
        }
        if (tableWrap) {
          tableWrap.classList.remove('hidden');
          tableWrap.innerHTML = _renderStandingsTableHtml(top5, maxGames, lang, {
            labelledBy: 'fa-lb-title',
            tbodyId: 'fa-lb-preview-body',
            scrollWrap: false,
          });
        } else if (bodyEl) {
          bodyEl.innerHTML = _renderTableRowsHtml(top5, maxGames, lang);
        }
      }
    }

    if (personalBar) {
      const viewFullLabel = _t(
        'lb_view_full',
        'View Full Leaderboard',
        'Ver Clasificación Completa',
        null,
        lang
      );
      const editNickLabel = _t('lb_edit_nickname', 'Edit Nickname', 'Editar Apodo', null, lang);
      const joinLabel = _t(
        'lb_join_cta',
        'Join Daily Leaderboard',
        'Unirse a la Clasificación',
        null,
        lang
      );

      let infoHtml;
      let secondaryActionHtml;

      if (snapshot?.me) {
        const me = snapshot.me;
        infoHtml = _renderPersonalStatsSpansHtml({
          rankText: `#${me.rank}`,
          name: me.nickname || nickname,
          gamesCompleted: me.gamesCompleted,
          maxGames,
          totalPoints: me.totalPoints,
          lang,
        });
        secondaryActionHtml = `<button type="button" class="fa-lb-link-btn" data-lb-action="edit-nickname">${escapeStatsHtml(editNickLabel)}</button>`;
      } else if (nickname) {
        const localEntries = collectTodayDailyLeaderboardEntries();
        const localPts = localEntries.reduce((s, e) => s + (e.normalizedPoints || 0), 0);
        if (!isWeekly && !isAllTime && localEntries.length > 0) {
          infoHtml = _renderPersonalStatsSpansHtml({
            rankText: '—',
            name: nickname,
            gamesCompleted: localEntries.length,
            maxGames: DAILY_LEADERBOARD_MAX_GAMES,
            totalPoints: localPts,
            lang,
          });
        } else {
          const youLabel = _t(
            'lb_you_named',
            'You ({name})',
            'Tú ({name})',
            { name: nickname },
            lang
          );
          const hint = isAllTime
            ? _t(
                'lb_not_ranked_all_time',
                'Play a daily game to appear on the all-time board.',
                'Juega un reto diario para aparecer en la tabla histórica.',
                null,
                lang,
                'Jogue um desafio diário para aparecer no ranking geral.'
              )
            : isWeekly
              ? _t(
                  'lb_not_ranked_weekly',
                  'Play a daily game this week to appear on the weekly board.',
                  'Juega un reto diario esta semana para aparecer en el ranking semanal.',
                  null,
                  lang
                )
              : _t(
                  'lb_not_ranked_yet',
                  'Play a daily game to appear on today’s board.',
                  'Juega un reto diario para aparecer hoy en la tabla.',
                  null,
                  lang
                );
          infoHtml =
            `<span class="fa-lb-personal-name">${escapeStatsHtml(youLabel)}</span>` +
            `<span class="fa-lb-personal-hint">${escapeStatsHtml(hint)}</span>`;
        }
        secondaryActionHtml = `<button type="button" class="fa-lb-link-btn" data-lb-action="edit-nickname">${escapeStatsHtml(editNickLabel)}</button>`;
      } else {
        const optInPrompt = _t(
          'lb_join_prompt',
          'Set a nickname to post your daily score globally — no sign-up required.',
          'Elige un apodo para publicar tu puntuación global sin registrarte.',
          null,
          lang
        );
        infoHtml = `<span class="fa-lb-personal-hint">${escapeStatsHtml(optInPrompt)}</span>`;
        secondaryActionHtml = `<button type="button" class="fa-lb-link-btn fa-lb-link-btn--accent" data-lb-action="edit-nickname">${escapeStatsHtml(joinLabel)}</button>`;
      }

      personalBar.innerHTML =
        `<div class="fa-lb-personal-top">` +
        `<div class="fa-lb-personal-info">${infoHtml}</div>` +
        `<div class="fa-lb-personal-actions">${secondaryActionHtml}<button type="button" class="fa-lb-cta-btn" data-lb-action="open-modal">${escapeStatsHtml(viewFullLabel)}</button></div>` +
        `</div>` +
        _renderShareControlsHtml(snapshot, lang, 'lb_card');
    }
  }

  async function _loadPeriod(period, opts = {}) {
    const merged = { ...(_state.lobbyOpts || {}), ...opts };
    const lang = _getLang(merged.lang);
    const scope = merged.scope || _state.scope || 'global';
    const dataPeriod = _dataPeriodFor(period);
    const key = _scopeKey(scope, dataPeriod);
    const force = Boolean(merged.force);

    if (!force && _isSnapshotFresh(key)) {
      _renderLobbyCard(lang);
      _renderFullModalContent(lang);
      return _state.snapshots[key];
    }

    if (_state.inflight[key]) {
      return _state.inflight[key];
    }

    _state.loading[key] = true;
    _state.errors[key] = null;
    _renderLobbyCard(lang);
    _renderFullModalContent(lang);

    const req = (async () => {
      try {
        const res = await fetchDailyLeaderboard({
          period: dataPeriod,
          leagueCode: scope !== 'global' ? scope : '',
          apiUrl: merged.apiUrl,
          fetchImpl: merged.fetchImpl,
        });

        _state.loading[key] = false;
        if (res?.status === 'success') {
          _state.snapshots[key] = res;
          _state.fetchedAt[key] = Date.now();
          _state.errors[key] = null;
          if (scope !== 'global' && res.league?.code && res.league?.name) {
            const joined = getJoinedPrivateLeagues();
            if (joined.some((l) => l.code === res.league.code)) {
              _upsertLocalLeague(res.league);
            }
          }
        } else {
          _state.errors[key] = res || { status: 'error' };
          trackEvent('daily_leaderboard_error', {
            surface: merged.surface || 'lobby_card',
            method: 'fetch',
            value: period,
            reason: _classifyLeaderboardError(res),
            extraDetails: `scope: ${_scopeAnalyticsType(scope)}`,
            locale: lang,
          });
        }

        const activeLang = _getLang(merged.lang);
        _renderLobbyCard(activeLang);
        _renderFullModalContent(activeLang);
        return res;
      } finally {
        if (_state.inflight[key] === req) {
          _state.inflight[key] = null;
        }
      }
    })();

    _state.inflight[key] = req;
    return req;
  }

  function _switchScope(nextScope, opts = {}) {
    const prevScope = _state.scope || 'global';
    const resolved = setSelectedLeaderboardScope(nextScope);
    _clearInviteFeedbackTimer();
    _state.modalView = 'standings';
    _state.editingNickname = false;
    _state.expandedH2HRival = '';
    if (resolved === 'global' && _state.period === 'h2h') {
      _state.period = 'daily';
    }
    _state.confirmLeaveCode = '';
    _state.inviteFeedback = '';
    _state.inviteFeedbackError = false;
    const lang = _getLang(opts.lang);
    if (resolved !== prevScope) {
      const scopeType = _scopeAnalyticsType(resolved);
      const prevScopeType = _scopeAnalyticsType(prevScope);
      trackEvent('private_league_scope_switch', {
        surface: opts.surface || 'lobby_card',
        value: scopeType,
        extraDetails: `from_scope: ${prevScopeType} | scope: ${scopeType}`,
        locale: lang,
      });
    }
    _renderLobbyCard(lang);
    _renderFullModalContent(lang);
    const key = _scopeKey(resolved, _state.period);
    if (!_isSnapshotFresh(key) || opts.refresh) {
      return _loadPeriod(_state.period, {
        ...opts,
        scope: resolved,
        lang,
        force: Boolean(opts.refresh),
      });
    }
    return Promise.resolve(_state.snapshots[key]);
  }

  function _setHidden(el, hidden) {
    if (!el) return;
    const shouldHide = Boolean(hidden);
    el.classList?.toggle?.('hidden', shouldHide);
    el.hidden = shouldHide;
    if (shouldHide) {
      el.setAttribute?.('hidden', '');
    } else {
      el.removeAttribute?.('hidden');
    }
  }

  function _ensureFullModalEl(lang) {
    let modal = $id('fa-daily-leaderboard-modal');
    if (modal) return modal;
    modal = $el('div');
    modal.id = 'fa-daily-leaderboard-modal';
    modal.className = 'fa-dialog-backdrop fa-lb-modal-backdrop hidden';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'fa-lb-modal-heading');
    const tablistAria = _t(
      'lb_timeframe_aria',
      'Leaderboard timeframe',
      'Periodo de clasificación',
      null,
      lang
    );
    const standingsRegionAria = _t(
      'lb_standings_region_aria',
      'Leaderboard standings',
      'Tabla de clasificación',
      null,
      lang
    );
    modal.innerHTML =
      `<div class="fa-dialog-card fa-lb-modal-panel" tabindex="-1">` +
      `<div class="fa-dialog-header fa-lb-modal-header">` +
      `<div><h2 id="fa-lb-modal-heading" class="fa-dialog-title fa-lb-modal-title"></h2><p id="fa-lb-modal-subtitle" class="fa-dialog-subtitle fa-lb-modal-subtitle"></p></div>` +
      `<button type="button" id="fa-lb-modal-close" class="fa-dialog-close-btn fa-lb-modal-close" aria-label="${escapeStatsHtml(_t('lb_close_aria', 'Close leaderboard', 'Cerrar clasificación', null, lang))}">&times;</button>` +
      `</div>` +
      `<nav id="fa-lb-modal-scope-bar" class="fa-lb-scope-bar" aria-label="${escapeStatsHtml(_t('lb_scope_switcher_aria', 'League switcher', 'Selector de liga', null, lang))}"></nav>` +
      `<div id="fa-lb-modal-toolbar" class="fa-lb-modal-toolbar">` +
      `<div class="fa-lb-tabs" role="tablist" aria-label="${escapeStatsHtml(tablistAria)}">` +
      `<button type="button" id="fa-lb-modal-tab-daily" class="fa-lb-tab is-active" role="tab" aria-selected="true" aria-controls="fa-lb-modal-tabpanel" tabindex="0" data-lb-period="daily"></button>` +
      `<button type="button" id="fa-lb-modal-tab-weekly" class="fa-lb-tab" role="tab" aria-selected="false" aria-controls="fa-lb-modal-tabpanel" tabindex="-1" data-lb-period="weekly"></button>` +
      `<button type="button" id="fa-lb-modal-tab-all-time" class="fa-lb-tab" role="tab" aria-selected="false" aria-controls="fa-lb-modal-tabpanel" tabindex="-1" data-lb-period="all_time"></button>` +
      `<button type="button" id="fa-lb-modal-tab-h2h" class="fa-lb-tab hidden" role="tab" aria-selected="false" aria-controls="fa-lb-modal-tabpanel" tabindex="-1" data-lb-period="h2h" hidden></button>` +
      `</div>` +
      `<div class="fa-lb-search-wrap">` +
      `<input type="search" id="fa-lb-search-input" class="fa-lb-search-input" autocomplete="off" />` +
      `<button type="button" id="fa-lb-jump-me-btn" class="fa-lb-jump-btn hidden"></button>` +
      `</div>` +
      `</div>` +
      `<div id="fa-lb-invite-bar" class="fa-lb-invite-bar hidden" hidden></div>` +
      `<form id="fa-lb-nickname-form" class="fa-lb-nick-form" novalidate>` +
      `<label for="fa-lb-nickname-input" id="fa-lb-nickname-label" class="fa-lb-nick-label"></label>` +
      `<div class="fa-lb-nick-row"><input type="text" id="fa-lb-nickname-input" class="fa-lb-nick-input" maxlength="16" autocomplete="nickname" /><button type="submit" id="fa-lb-nickname-submit" class="fa-lb-cta-btn fa-lb-cta-btn--sm"></button></div>` +
      `<p id="fa-lb-nickname-feedback" class="fa-lb-nick-feedback hidden" role="status"></p>` +
      `</form>` +
      `<div id="fa-lb-modal-tabpanel" class="fa-lb-modal-tabpanel" role="tabpanel" aria-labelledby="fa-lb-modal-tab-daily">` +
      `<div id="fa-lb-modal-body" class="fa-lb-modal-body fa-scroll-region" tabindex="0" role="region" aria-label="${escapeStatsHtml(standingsRegionAria)}"></div>` +
      `</div>` +
      `<div id="fa-lb-modal-footer" class="fa-lb-modal-footer hidden" hidden></div>` +
      `</div>`;
    document.body?.appendChild?.(modal);
    _setHidden($id('fa-lb-modal-toolbar'), false);
    _setHidden($id('fa-lb-invite-bar'), true);
    _setHidden($id('fa-lb-nickname-form'), false);
    _setHidden($id('fa-lb-modal-footer'), true);

    const selectModalPeriod = (nextPeriod) => {
      if (_state.period !== nextPeriod) {
        const curLang = _getLang();
        _state.period = nextPeriod;
        trackEvent('daily_leaderboard_tab_switch', {
          surface: 'full_modal',
          value: nextPeriod,
          extraDetails: `scope: ${_scopeAnalyticsType()}`,
          locale: curLang,
        });
        _renderLobbyCard(curLang);
        _renderFullModalContent(curLang);
        const key = _scopeKey(_state.scope, nextPeriod);
        if (!_isSnapshotFresh(key)) {
          _loadPeriod(nextPeriod, { lang: curLang, surface: 'full_modal' });
        }
      }
    };

    const modalTablist = modal.querySelector?.('[role="tablist"]') || modal;
    modalTablist.addEventListener?.('keydown', (e) => {
      _handleTablistKeydown(
        e,
        [
          'fa-lb-modal-tab-daily',
          'fa-lb-modal-tab-weekly',
          'fa-lb-modal-tab-all-time',
          'fa-lb-modal-tab-h2h',
        ],
        selectModalPeriod
      );
    });

    modal.addEventListener('click', async (e) => {
      if (e.target === modal) {
        closeDailyLeaderboardModal();
        return;
      }
      const target = e.target?.closest
        ? e.target.closest(
            '[data-lb-period],[data-lb-scope],[data-lb-action],[data-lb-h2h-toggle],#fa-lb-modal-close,#fa-lb-jump-me-btn'
          )
        : null;
      if (!target) return;
      const curLang = _getLang();
      if (target.id === 'fa-lb-modal-close') {
        closeDailyLeaderboardModal();
        return;
      }
      const toggleRival = target.getAttribute?.('data-lb-h2h-toggle');
      if (toggleRival && !target.getAttribute?.('data-lb-action')) {
        _state.expandedH2HRival = _state.expandedH2HRival === toggleRival ? '' : toggleRival;
        _renderLobbyCard(curLang);
        _renderFullModalContent(curLang);
        _focusH2HToggleButton(modal, toggleRival);
        return;
      }
      const nextScope = target.getAttribute?.('data-lb-scope');
      if (nextScope) {
        _switchScope(nextScope, { lang: curLang, surface: 'full_modal' });
        return;
      }
      const nextPeriod = target.getAttribute?.('data-lb-period');
      if (
        nextPeriod === 'daily' ||
        nextPeriod === 'weekly' ||
        nextPeriod === 'all_time' ||
        nextPeriod === 'h2h'
      ) {
        selectModalPeriod(nextPeriod);
        return;
      }
      const action = target.getAttribute?.('data-lb-action');
      if (action === 'h2h-rematch') {
        const gid = target.getAttribute?.('data-lb-game') || 'top_transfers';
        const prefix = getLocalePrefix(curLang);
        const url = `${prefix}/games/${gid}.html?mode=open-challenge`;
        if (typeof window !== 'undefined' && window.location) {
          window.location.href = url;
        }
        return;
      }
      if (action === 'retry') {
        trackEvent('daily_leaderboard_retry', {
          surface: 'full_modal',
          value: _state.period,
          extraDetails: `scope: ${_scopeAnalyticsType()}`,
          locale: curLang,
        });
        _loadPeriod(_state.period, { lang: curLang, force: true, surface: 'full_modal' });
        return;
      }
      if (action === 'open-league-manage') {
        _state.modalView = _state.modalView === 'manage' ? 'standings' : 'manage';
        _state.editingNickname = false;
        _state.confirmLeaveCode = '';
        _renderFullModalContent(curLang);
        if (_state.modalView === 'manage') {
          $id('fa-lb-create-name')?.focus?.();
        }
        return;
      }
      if (action === 'back-to-standings') {
        _state.modalView = 'standings';
        _state.pendingInviteCode = '';
        _state.pendingInviteMeta = null;
        _state.pendingInviteError = null;
        _state.pendingInviteLoading = false;
        _stripLeagueQueryParam();
        _renderFullModalContent(curLang);
        _flushDeferredLobbyLoad();
        return;
      }
      if (action === 'retry-deeplink-preview') {
        if (
          _state.pendingInviteCode &&
          !_state.pendingInviteLoading &&
          target.getAttribute?.('aria-disabled') !== 'true'
        ) {
          _loadDeepLinkPreview(_state.pendingInviteCode, _state.lobbyOpts || {});
        }
        return;
      }
      if (action === 'copy-code') {
        const code = target.getAttribute?.('data-lb-code') || _state.scope;
        const copied = await copyTextWithFallback(code);
        trackEvent('private_league_invite_shared', {
          method: 'copy_code',
          surface: 'full_modal',
          outcome: copied ? 'success' : 'failed',
          locale: curLang,
        });
        const feedback = copied
          ? _t('lb_code_copied', 'Invite code copied!', '¡Código copiado!', null, curLang)
          : _t(
              'lb_share_error',
              'Could not copy right now. Please try again.',
              'No se pudo copiar ahora mismo. Inténtalo de nuevo.',
              null,
              curLang
            );
        _setInviteFeedback(feedback, !copied, curLang);
        return;
      }
      if (action === 'copy-invite-link') {
        const code = target.getAttribute?.('data-lb-code') || _state.scope;
        const url = buildPrivateLeagueInviteUrl(code, curLang, 'copy_link', 'invite');
        const copied = await copyTextWithFallback(url);
        trackEvent('private_league_invite_shared', {
          method: 'copy_invite_link',
          surface: 'full_modal',
          outcome: copied ? 'success' : 'failed',
          locale: curLang,
        });
        const feedback = copied
          ? _t(
              'lb_link_copied',
              'Invite link copied!',
              '¡Enlace de invitación copiado!',
              null,
              curLang
            )
          : _t(
              'lb_share_error',
              'Could not copy right now. Please try again.',
              'No se pudo copiar ahora mismo. Inténtalo de nuevo.',
              null,
              curLang
            );
        _setInviteFeedback(feedback, !copied, curLang);
        return;
      }
      if (action === 'invite-wa') {
        const code = target.getAttribute?.('data-lb-code') || _state.scope;
        sharePrivateLeagueInviteWhatsApp({
          lang: curLang,
          scope: code,
          shareSurface: 'lb_modal_invite_bar',
        });
        return;
      }
      if (action === 'invite-share') {
        const code = target.getAttribute?.('data-lb-code') || _state.scope;
        const res = await inviteFriendsToLeaderboard({
          lang: curLang,
          scope: code,
          shareSurface: 'lb_modal_invite_bar',
        });
        if (res?.method === 'clipboard') {
          _setInviteFeedback(
            _t(
              'lb_link_copied',
              'Invite link copied!',
              '¡Enlace de invitación copiado!',
              null,
              curLang
            ),
            false,
            curLang
          );
        } else if (res?.method === 'failed') {
          _setInviteFeedback(
            _t(
              'lb_share_error',
              'Could not copy right now. Please try again.',
              'No se pudo copiar ahora mismo. Inténtalo de nuevo.',
              null,
              curLang
            ),
            true,
            curLang
          );
        }
        return;
      }
      if (action === 'prompt-leave-league') {
        _state.confirmLeaveCode = target.getAttribute?.('data-lb-code') || _state.scope;
        _renderFullModalContent(curLang);
        return;
      }
      if (action === 'cancel-leave-league') {
        _state.confirmLeaveCode = '';
        _renderFullModalContent(curLang);
        return;
      }
      if (action === 'confirm-leave-league') {
        const code = target.getAttribute?.('data-lb-code') || _state.confirmLeaveCode;
        target.disabled = true;
        const merged = _state.lobbyOpts || {};
        const res = await leavePrivateLeague({
          leagueCode: code,
          apiUrl: merged.apiUrl,
          fetchImpl: merged.fetchImpl,
        });
        _state.confirmLeaveCode = '';
        if (res?.status === 'success') {
          trackEvent('private_league_leave', { locale: curLang });
          _switchScope('global', { lang: curLang, surface: 'full_modal' });
        } else {
          target.disabled = false;
          trackEvent('private_league_error', {
            method: 'leave',
            surface: 'full_modal',
            reason: _classifyLeaderboardError(res),
            locale: curLang,
          });
          _setInviteFeedback(_formatErrorMessage(res, curLang, 'leave_league'), true, curLang);
        }
        return;
      }
      if (action === 'remove-stale-league') {
        const code = target.getAttribute?.('data-lb-code') || _state.scope;
        _removeLocalLeague(code);
        _switchScope('global', { lang: curLang, surface: 'full_modal' });
        return;
      }
      if (action && _handleShareActionClick(action, target, { shareSurface: 'lb_modal' })) {
        return;
      }
      if (target.id === 'fa-lb-jump-me-btn') {
        trackEvent('daily_leaderboard_jump_me', {
          surface: 'full_modal',
          value: _state.period,
          locale: _getLang(),
        });
        const meRow = modal.querySelector('tr[data-lb-me="true"]');
        if (meRow && typeof meRow.scrollIntoView === 'function') {
          meRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
          meRow.classList.add('fa-lb-row--pulse');
          setTimeout(() => meRow.classList.remove('fa-lb-row--pulse'), 1200);
        } else {
          const footer = $id('fa-lb-modal-footer');
          footer?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
        }
      }
    });

    modal.addEventListener('submit', async (e) => {
      const form = e.target;
      if (!form || !form.id) return;
      if (form.id === 'fa-lb-create-league-form') {
        e.preventDefault();
        await _handleCreateLeagueSubmit(form);
      } else if (form.id === 'fa-lb-join-league-form') {
        e.preventDefault();
        await _handleJoinLeagueSubmit(form, false);
      } else if (form.id === 'fa-lb-deeplink-join-form') {
        e.preventDefault();
        await _handleJoinLeagueSubmit(form, true);
      }
    });

    const searchInput = $id('fa-lb-search-input');
    searchInput?.addEventListener('input', (e) => {
      _state.modalSearch = String(e.target?.value || '').trim();
      _renderFullModalContent(_getLang());
      _clearSearchTimer();
      if (!_state.modalSearch) {
        _state.searchTracked = false;
      } else if (!_state.searchTracked && typeof setTimeout === 'function') {
        _state.searchTimer = setTimeout(() => {
          _state.searchTimer = null;
          if (_state.modalSearch && !_state.searchTracked) {
            _state.searchTracked = true;
            trackEvent('daily_leaderboard_search', {
              surface: 'full_modal',
              value: _state.period,
              locale: _getLang(),
            });
          }
        }, SEARCH_DEBOUNCE_MS);
        if (_state.searchTimer && typeof _state.searchTimer.unref === 'function') {
          _state.searchTimer.unref();
        }
      }
    });

    const nickInputEl = $id('fa-lb-nickname-input');
    nickInputEl?.addEventListener('input', () => {
      setFieldInvalid(nickInputEl, 'fa-lb-nickname-feedback', false);
    });

    const form = $id('fa-lb-nickname-form');
    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const curLang = _getLang();
      const input = $id('fa-lb-nickname-input');
      const submitBtn = $id('fa-lb-nickname-submit');
      const fb = $id('fa-lb-nickname-feedback');
      const clean = sanitizeLeaderboardNickname(input?.value || '');
      if (clean.length < 2) {
        trackEvent('daily_leaderboard_error', {
          entry_source: 'full_modal',
          surface: 'full_modal',
          method: 'manual_submit',
          reason: 'invalid_nickname',
          locale: curLang,
        });
        if (fb) {
          fb.textContent = _t(
            'lb_nickname_invalid',
            'Enter a nickname (2–16 characters).',
            'Introduce un apodo (2–16 caracteres).',
            null,
            curLang
          );
          fb.classList.remove('hidden', 'is-ok');
          fb.classList.add('is-error');
        }
        setFieldInvalid(input, 'fa-lb-nickname-feedback', true);
        input?.focus?.();
        return;
      }

      setFieldInvalid(input, 'fa-lb-nickname-feedback', false);
      const origLabel = submitBtn?.textContent || '';
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = _t('lb_saving', 'Syncing...', 'Sincronizando...', null, curLang);
      }
      if (fb) fb.classList.add('hidden');

      const submitPeriod = _state.period;
      const localEntries = collectTodayDailyLeaderboardEntries();
      const merged = _state.lobbyOpts || {};
      const res = await submitDailyLeaderboardScores({
        nickname: clean,
        entries: localEntries,
        updateNicknameOnly: localEntries.length === 0,
        includeSnapshotPeriod: _state.scope === 'global' ? submitPeriod : undefined,
        apiUrl: merged.apiUrl,
        fetchImpl: merged.fetchImpl,
      });

      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = origLabel;
      }

      if (res?.status === 'success') {
        _state.editingNickname = false;
        setFieldInvalid(input, 'fa-lb-nickname-feedback', false);
        if (input) input.value = res.nickname || clean;
        if (fb) {
          fb.textContent = _t(
            'lb_saved_toast',
            'Leaderboard score synced!',
            '¡Puntuación sincronizada!',
            null,
            curLang
          );
          fb.classList.remove('hidden', 'is-error');
          fb.classList.add('is-ok');
        }
        trackEvent('daily_leaderboard_sync', {
          entry_source: 'full_modal',
          method: 'manual_submit',
          daily_completed: localEntries.length,
          locale: curLang,
        });
        const returnedSnapshot = res.snapshot;
        const snapshotPeriod =
          returnedSnapshot?.period === 'weekly' ||
          returnedSnapshot?.period === 'daily' ||
          returnedSnapshot?.period === 'all_time'
            ? returnedSnapshot.period
            : submitPeriod;
        if (returnedSnapshot?.status === 'success' && Array.isArray(returnedSnapshot.entries)) {
          const globalKey = _scopeKey('global', snapshotPeriod);
          _state.snapshots = { [globalKey]: returnedSnapshot };
          _state.fetchedAt = { [globalKey]: Date.now() };
          _state.errors[globalKey] = null;
          _renderLobbyCard(curLang);
          _renderFullModalContent(curLang);
          if (_state.scope !== 'global' || _state.period !== snapshotPeriod) {
            await _loadPeriod(_state.period, { lang: curLang, force: true, surface: 'full_modal' });
          }
        } else {
          _state.snapshots = {};
          _state.fetchedAt = {};
          await _loadPeriod(_state.period, { lang: curLang, force: true, surface: 'full_modal' });
        }
      } else {
        trackEvent('daily_leaderboard_error', {
          entry_source: 'full_modal',
          surface: 'full_modal',
          method: 'manual_submit',
          reason: _classifyLeaderboardError(res),
          locale: curLang,
        });
        if (fb) {
          fb.textContent = _formatErrorMessage(res, curLang, 'submit_score');
          fb.classList.remove('hidden', 'is-ok');
          fb.classList.add('is-error');
          setFieldInvalid(input, 'fa-lb-nickname-feedback', true);
        }
      }
    });

    return modal;
  }

  async function _handleCreateLeagueSubmit(form) {
    const curLang = _getLang();
    const nameInput = form.querySelector('#fa-lb-create-name');
    const nickInput = form.querySelector('#fa-lb-create-nick');
    const submitBtn = form.querySelector('button[type="submit"]');
    const fb = form.querySelector('#fa-lb-create-feedback');

    const leagueName = sanitizePrivateLeagueName(nameInput?.value || '');
    const nickname = sanitizeLeaderboardNickname(
      nickInput?.value !== undefined ? nickInput.value : getDailyLeaderboardNickname()
    );

    if (leagueName.length < 2) {
      trackEvent('private_league_error', {
        method: 'create',
        surface: 'full_modal',
        reason: 'invalid_league_name',
        locale: curLang,
      });
      if (fb) {
        fb.textContent = _t(
          'lb_invalid_league_name',
          'Enter a league name (2–24 characters).',
          'Introduce un nombre de liga (2–24 caracteres).',
          null,
          curLang
        );
        fb.classList.remove('hidden', 'is-ok');
        fb.classList.add('is-error');
      }
      nameInput?.focus?.();
      return;
    }
    if (nickname.length < 2) {
      trackEvent('private_league_error', {
        method: 'create',
        surface: 'full_modal',
        reason: 'invalid_nickname',
        locale: curLang,
      });
      if (fb) {
        fb.textContent = _t(
          'lb_nickname_invalid',
          'Enter a nickname (2–16 characters).',
          'Introduce un apodo (2–16 caracteres).',
          null,
          curLang
        );
        fb.classList.remove('hidden', 'is-ok');
        fb.classList.add('is-error');
      }
      nickInput?.focus?.();
      return;
    }

    const origLabel = submitBtn?.textContent || '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = _t('lb_creating', 'Creating...', 'Creando...', null, curLang);
    }
    if (fb) fb.classList.add('hidden');

    const merged = _state.lobbyOpts || {};
    const submitPeriod = _state.period;
    const localEntries = collectTodayDailyLeaderboardEntries();
    const res = await createPrivateLeague({
      leagueName,
      nickname,
      entries: localEntries,
      utcDate: todayStr(),
      includeSnapshotPeriod: submitPeriod,
      apiUrl: merged.apiUrl,
      fetchImpl: merged.fetchImpl,
    });

    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = origLabel;
    }

    if (res?.status === 'success' && res.league?.code) {
      trackEvent('private_league_create', { locale: curLang });
      _state.deferredLobbyLoad = null;
      setSelectedLeaderboardScope(res.league.code);
      _state.modalView = 'standings';
      _state.inviteFeedback = _t(
        'lb_league_created_toast',
        'League created! Share code {code} with friends.',
        '¡Liga creada! Comparte el código {code} con tus amigos.',
        { code: res.league.code },
        curLang
      );

      const returnedSnapshot = res.snapshot;
      const snapshotPeriod =
        returnedSnapshot?.period === 'weekly' ||
        returnedSnapshot?.period === 'daily' ||
        returnedSnapshot?.period === 'all_time'
          ? returnedSnapshot.period
          : submitPeriod;
      const hasValidSnapshot = Boolean(
        returnedSnapshot?.status === 'success' && Array.isArray(returnedSnapshot.entries)
      );
      const serverUpsertedScores = typeof res.upserted === 'number' || hasValidSnapshot;

      if (serverUpsertedScores && localEntries.length > 0) {
        trackEvent('daily_leaderboard_sync', {
          entry_source: 'private_league_create',
          method: 'auto_sync',
          daily_completed: localEntries.length,
          locale: curLang,
        });
      }

      if (hasValidSnapshot) {
        const snapKey = _scopeKey(res.league.code, snapshotPeriod);
        if (localEntries.length > 0) {
          _state.snapshots = { [snapKey]: returnedSnapshot };
          _state.fetchedAt = { [snapKey]: Date.now() };
        } else {
          delete _state.snapshots[_scopeKey(res.league.code, 'daily')];
          delete _state.snapshots[_scopeKey(res.league.code, 'weekly')];
          delete _state.snapshots[_scopeKey(res.league.code, 'all_time')];
          _state.snapshots[snapKey] = returnedSnapshot;
          _state.fetchedAt[snapKey] = Date.now();
        }
        _state.loading[snapKey] = false;
        _state.errors[snapKey] = null;
        _renderLobbyCard(curLang);
        _renderFullModalContent(curLang);
        if (_state.period !== snapshotPeriod) {
          await _loadPeriod(_state.period, { scope: res.league.code, lang: curLang, force: true });
        }
      } else {
        const loadKey = _scopeKey(res.league.code, _state.period);
        _state.loading[loadKey] = true;
        _renderLobbyCard(curLang);
        _renderFullModalContent(curLang);
        if (!serverUpsertedScores && localEntries.length > 0) {
          try {
            await syncOptedInDailyScores({
              apiUrl: merged.apiUrl,
              fetchImpl: merged.fetchImpl,
              entrySource: 'private_league_create',
            });
          } catch (_) {}
        }
        await _loadPeriod(_state.period, { scope: res.league.code, lang: curLang, force: true });
      }
    } else {
      trackEvent('private_league_error', {
        method: 'create',
        surface: 'full_modal',
        reason: _classifyLeaderboardError(res),
        locale: curLang,
      });
      if (fb) {
        fb.textContent = _formatErrorMessage(res, curLang, 'create_league');
        fb.classList.remove('hidden', 'is-ok');
        fb.classList.add('is-error');
      }
    }
  }

  async function _handleJoinLeagueSubmit(form, isDeepLink) {
    const curLang = _getLang();
    const codeInput = form.querySelector(isDeepLink ? '#fa-lb-deeplink-code' : '#fa-lb-join-code');
    const nickInput = form.querySelector(isDeepLink ? '#fa-lb-deeplink-nick' : '#fa-lb-join-nick');
    const submitBtn = form.querySelector('button[type="submit"]');
    const fb = form.querySelector(isDeepLink ? '#fa-lb-deeplink-feedback' : '#fa-lb-join-feedback');
    const joinMethod = isDeepLink ? 'deep_link_join' : 'join';

    const rawCode = isDeepLink ? _state.pendingInviteCode || codeInput?.value : codeInput?.value;
    const leagueCode = normalizePrivateLeagueCode(rawCode);
    const nickname = sanitizeLeaderboardNickname(
      nickInput?.value !== undefined ? nickInput.value : getDailyLeaderboardNickname()
    );

    if (!leagueCode) {
      trackEvent('private_league_error', {
        method: joinMethod,
        surface: 'full_modal',
        reason: 'invalid_league_code',
        locale: curLang,
      });
      if (fb) {
        fb.textContent = _t(
          'lb_invalid_league_code',
          'Enter a valid 6-character invite code.',
          'Introduce un código de invitación válido de 6 caracteres.',
          null,
          curLang
        );
        fb.classList.remove('hidden', 'is-ok');
        fb.classList.add('is-error');
      }
      codeInput?.focus?.();
      return;
    }
    if (nickname.length < 2) {
      trackEvent('private_league_error', {
        method: joinMethod,
        surface: 'full_modal',
        reason: 'invalid_nickname',
        locale: curLang,
      });
      if (fb) {
        fb.textContent = _t(
          'lb_nickname_invalid',
          'Enter a nickname (2–16 characters).',
          'Introduce un apodo (2–16 caracteres).',
          null,
          curLang
        );
        fb.classList.remove('hidden', 'is-ok');
        fb.classList.add('is-error');
      }
      nickInput?.focus?.();
      return;
    }

    const origLabel = submitBtn?.textContent || '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = _t('lb_joining', 'Joining...', 'Uniéndose...', null, curLang);
    }
    if (fb) fb.classList.add('hidden');

    const merged = _state.lobbyOpts || {};
    const submitPeriod = _state.period;
    const localEntries = collectTodayDailyLeaderboardEntries();
    const res = await joinPrivateLeague({
      leagueCode,
      nickname,
      entries: localEntries,
      utcDate: todayStr(),
      includeSnapshotPeriod: submitPeriod,
      apiUrl: merged.apiUrl,
      fetchImpl: merged.fetchImpl,
    });

    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = origLabel;
    }

    if (res?.status === 'success' && res.league?.code) {
      trackEvent('private_league_join', {
        entry_source: isDeepLink ? 'deep_link' : 'modal',
        locale: curLang,
      });
      _state.pendingInviteCode = '';
      _state.pendingInviteMeta = null;
      _state.pendingInviteError = null;
      _state.pendingInviteLoading = false;
      _state.deferredLobbyLoad = null;
      _stripLeagueQueryParam();
      setSelectedLeaderboardScope(res.league.code);
      _state.modalView = 'standings';
      _state.inviteFeedback = '';

      const returnedSnapshot = res.snapshot;
      const snapshotPeriod =
        returnedSnapshot?.period === 'weekly' ||
        returnedSnapshot?.period === 'daily' ||
        returnedSnapshot?.period === 'all_time'
          ? returnedSnapshot.period
          : submitPeriod;
      const hasValidSnapshot = Boolean(
        returnedSnapshot?.status === 'success' && Array.isArray(returnedSnapshot.entries)
      );
      const serverUpsertedScores = typeof res.upserted === 'number' || hasValidSnapshot;

      if (serverUpsertedScores && localEntries.length > 0) {
        trackEvent('daily_leaderboard_sync', {
          entry_source: 'private_league_join',
          method: 'auto_sync',
          daily_completed: localEntries.length,
          locale: curLang,
        });
      }

      if (hasValidSnapshot) {
        const snapKey = _scopeKey(res.league.code, snapshotPeriod);
        if (localEntries.length > 0) {
          _state.snapshots = { [snapKey]: returnedSnapshot };
          _state.fetchedAt = { [snapKey]: Date.now() };
        } else {
          delete _state.snapshots[_scopeKey(res.league.code, 'daily')];
          delete _state.snapshots[_scopeKey(res.league.code, 'weekly')];
          delete _state.snapshots[_scopeKey(res.league.code, 'all_time')];
          _state.snapshots[snapKey] = returnedSnapshot;
          _state.fetchedAt[snapKey] = Date.now();
        }
        _state.loading[snapKey] = false;
        _state.errors[snapKey] = null;
        _renderLobbyCard(curLang);
        _renderFullModalContent(curLang);
        if (_state.period !== snapshotPeriod) {
          await _loadPeriod(_state.period, { scope: res.league.code, lang: curLang, force: true });
        }
      } else {
        delete _state.snapshots[_scopeKey(res.league.code, 'daily')];
        delete _state.snapshots[_scopeKey(res.league.code, 'weekly')];
        delete _state.snapshots[_scopeKey(res.league.code, 'all_time')];
        const loadKey = _scopeKey(res.league.code, _state.period);
        _state.loading[loadKey] = true;
        _renderLobbyCard(curLang);
        _renderFullModalContent(curLang);
        if (!serverUpsertedScores && localEntries.length > 0) {
          try {
            await syncOptedInDailyScores({
              apiUrl: merged.apiUrl,
              fetchImpl: merged.fetchImpl,
              entrySource: 'private_league_join',
            });
          } catch (_) {}
        }
        await _loadPeriod(_state.period, { scope: res.league.code, lang: curLang, force: true });
      }
    } else {
      trackEvent('private_league_error', {
        method: joinMethod,
        surface: 'full_modal',
        reason: _classifyLeaderboardError(res),
        locale: curLang,
      });
      if (fb) {
        fb.textContent = _formatErrorMessage(res, curLang, 'join_league');
        fb.classList.remove('hidden', 'is-ok');
        fb.classList.add('is-error');
      }
    }
  }

  function _renderManagePanelHtml(lang) {
    const savedNick = escapeStatsHtml(getDailyLeaderboardNickname());
    const backLabel = _t(
      'lb_back_to_standings',
      '← Back to standings',
      '← Volver a la clasificación',
      null,
      lang
    );
    const createTitle = _t(
      'lb_create_league_title',
      'Create a Private League',
      'Crear una Liga Privada',
      null,
      lang
    );
    const createDesc = _t(
      'lb_create_league_desc',
      `Start a private table for your group across all ${DAILY_LEADERBOARD_MAX_GAMES} daily games.`,
      `Crea una tabla privada para tu grupo en los ${DAILY_LEADERBOARD_MAX_GAMES} juegos diarios.`,
      null,
      lang,
      `Crie uma tabela privada para seu grupo nos ${DAILY_LEADERBOARD_MAX_GAMES} jogos diários.`
    );
    const leagueNameLabel = _t(
      'lb_league_name_label',
      'League name',
      'Nombre de la liga',
      null,
      lang
    );
    const leagueNamePh = _t(
      'lb_league_name_placeholder',
      'e.g. Sunday 5-a-Side',
      'ej. Fútbol Sala Domingo',
      null,
      lang
    );
    const nickLabel = _t('lb_your_nickname_label', 'Your nickname', 'Tu apodo', null, lang);
    const nickPh = _t(
      'lb_nickname_placeholder',
      'Nickname (2–16 chars)',
      'Apodo (2–16 caracteres)',
      null,
      lang
    );
    const createBtn = _t('lb_create_league_btn', 'Create League', 'Crear Liga', null, lang);

    const joinTitle = _t(
      'lb_join_league_title',
      'Join with Invite Code',
      'Unirse con Código',
      null,
      lang
    );
    const joinDesc = _t(
      'lb_join_league_desc',
      'Enter a 6-character code shared by a friend.',
      'Introduce un código de 6 caracteres compartido por un amigo.',
      null,
      lang
    );
    const codeLabel = _t('lb_invite_code_label', 'Invite code', 'Código de invitación', null, lang);
    const codePh = _t('lb_invite_code_placeholder', 'e.g. K7P9M2', 'ej. K7P9M2', null, lang);
    const joinBtn = _t('lb_join_league_btn', 'Join League', 'Unirse a la Liga', null, lang);

    return (
      `<div class="fa-lb-manage-panel">` +
      `<button type="button" class="fa-lb-back-btn" data-lb-action="back-to-standings">${escapeStatsHtml(backLabel)}</button>` +
      `<div class="fa-lb-manage-grid">` +
      `<form id="fa-lb-create-league-form" class="fa-lb-manage-card" novalidate>` +
      `<h3 class="fa-lb-manage-title">${escapeStatsHtml(createTitle)}</h3>` +
      `<p class="fa-lb-manage-desc">${escapeStatsHtml(createDesc)}</p>` +
      `<label for="fa-lb-create-name" class="fa-lb-nick-label">${escapeStatsHtml(leagueNameLabel)}</label>` +
      `<input type="text" id="fa-lb-create-name" class="fa-lb-nick-input" maxlength="24" placeholder="${escapeStatsHtml(leagueNamePh)}" autocomplete="off" />` +
      `<label for="fa-lb-create-nick" class="fa-lb-nick-label">${escapeStatsHtml(nickLabel)}</label>` +
      `<input type="text" id="fa-lb-create-nick" class="fa-lb-nick-input" maxlength="16" value="${savedNick}" placeholder="${escapeStatsHtml(nickPh)}" autocomplete="nickname" />` +
      `<button type="submit" class="fa-lb-cta-btn fa-lb-cta-btn--sm">${escapeStatsHtml(createBtn)}</button>` +
      `<p id="fa-lb-create-feedback" class="fa-lb-nick-feedback hidden" role="status"></p>` +
      `</form>` +
      `<form id="fa-lb-join-league-form" class="fa-lb-manage-card" novalidate>` +
      `<h3 class="fa-lb-manage-title">${escapeStatsHtml(joinTitle)}</h3>` +
      `<p class="fa-lb-manage-desc">${escapeStatsHtml(joinDesc)}</p>` +
      `<label for="fa-lb-join-code" class="fa-lb-nick-label">${escapeStatsHtml(codeLabel)}</label>` +
      `<input type="text" id="fa-lb-join-code" class="fa-lb-nick-input fa-lb-code-input" maxlength="6" placeholder="${escapeStatsHtml(codePh)}" autocomplete="off" autocapitalize="characters" />` +
      `<label for="fa-lb-join-nick" class="fa-lb-nick-label">${escapeStatsHtml(nickLabel)}</label>` +
      `<input type="text" id="fa-lb-join-nick" class="fa-lb-nick-input" maxlength="16" value="${savedNick}" placeholder="${escapeStatsHtml(nickPh)}" autocomplete="nickname" />` +
      `<button type="submit" class="fa-lb-cta-btn fa-lb-cta-btn--sm">${escapeStatsHtml(joinBtn)}</button>` +
      `<p id="fa-lb-join-feedback" class="fa-lb-nick-feedback hidden" role="status"></p>` +
      `</form>` +
      `</div>` +
      `</div>`
    );
  }

  function _getDeepLinkJoinCopy(lang) {
    const code = _state.pendingInviteCode;
    const meta = _state.pendingInviteMeta;
    const leagueHeading = meta?.name
      ? _t(
          'lb_deeplink_heading_named',
          'Join "{name}"',
          'Únete a "{name}"',
          { name: meta.name },
          lang
        )
      : _t('lb_deeplink_heading', 'Join Private League', 'Unirse a Liga Privada', null, lang);
    const memberInfo =
      meta && typeof meta.memberCount === 'number'
        ? _t(
            'lb_deeplink_members',
            '{count} members · Invite code {code}',
            '{count} miembros · Código {code}',
            { count: _fmtNum(meta.memberCount, lang), code },
            lang
          )
        : _t(
            'lb_deeplink_code_only',
            'Invite code {code}',
            'Código de invitación {code}',
            { code },
            lang
          );
    return { leagueHeading, memberInfo };
  }

  function _isTerminalDeepLinkPreviewError(err) {
    if (!err) return false;
    const code = _classifyLeaderboardError(err);
    return code === 'league_not_found' || code === 'invalid_league_code';
  }

  function _renderDeepLinkPreviewErrorHtml(err, lang) {
    if (!err || _isTerminalDeepLinkPreviewError(err)) return '';
    const retryLabel = _t('lb_retry_btn', 'Retry', 'Reintentar', null, lang);
    const disabledAttr = _state.pendingInviteLoading
      ? ' aria-disabled="true" aria-busy="true"'
      : '';
    return (
      `<p class="fa-lb-status-text fa-lb-status-text--error" role="alert">${escapeStatsHtml(_formatErrorMessage(err, lang, 'preview_league'))}</p>` +
      `<button type="button" class="fa-lb-retry-btn" data-lb-action="retry-deeplink-preview"${disabledAttr}>${escapeStatsHtml(retryLabel)}</button>`
    );
  }

  function _renderDeepLinkJoinHtml(lang) {
    const code = _state.pendingInviteCode;
    const err = _state.pendingInviteError;
    const savedNick = escapeStatsHtml(getDailyLeaderboardNickname());

    const cancelLabel = _t('lb_cancel', 'Cancel', 'Cancelar', null, lang);
    if (_isTerminalDeepLinkPreviewError(err)) {
      return (
        `<div class="fa-lb-deeplink-card">` +
        `<div class="fa-lb-deeplink-badge">${escapeStatsHtml(code)}</div>` +
        `<p class="fa-lb-status-text fa-lb-status-text--error">${escapeStatsHtml(_formatErrorMessage(err, lang, 'preview_league'))}</p>` +
        `<button type="button" class="fa-lb-retry-btn" data-lb-action="back-to-standings">${escapeStatsHtml(cancelLabel)}</button>` +
        `</div>`
      );
    }

    const { leagueHeading, memberInfo } = _getDeepLinkJoinCopy(lang);
    const previewErrHtml = _renderDeepLinkPreviewErrorHtml(err, lang);
    const nickLabel = _t('lb_your_nickname_label', 'Your nickname', 'Tu apodo', null, lang);
    const nickPh = _t(
      'lb_nickname_placeholder',
      'Nickname (2–16 chars)',
      'Apodo (2–16 caracteres)',
      null,
      lang
    );
    const confirmBtn = _t('lb_confirm_join_btn', 'Join League', 'Unirse a la Liga', null, lang);

    return (
      `<form id="fa-lb-deeplink-join-form" class="fa-lb-deeplink-card" novalidate>` +
      `<div class="fa-lb-deeplink-badge">${escapeStatsHtml(code)}</div>` +
      `<h3 class="fa-lb-manage-title">${escapeStatsHtml(leagueHeading)}</h3>` +
      `<p class="fa-lb-manage-desc">${escapeStatsHtml(memberInfo)}</p>` +
      `<div id="fa-lb-deeplink-preview-error"${previewErrHtml ? '' : ' class="hidden"'}>${previewErrHtml}</div>` +
      `<input type="hidden" id="fa-lb-deeplink-code" value="${escapeStatsHtml(code)}" />` +
      `<label for="fa-lb-deeplink-nick" class="fa-lb-nick-label">${escapeStatsHtml(nickLabel)}</label>` +
      `<input type="text" id="fa-lb-deeplink-nick" class="fa-lb-nick-input" maxlength="16" value="${savedNick}" placeholder="${escapeStatsHtml(nickPh)}" autocomplete="nickname" />` +
      `<div class="fa-lb-deeplink-actions">` +
      `<button type="submit" class="fa-lb-cta-btn">${escapeStatsHtml(confirmBtn)}</button>` +
      `<button type="button" class="fa-lb-retry-btn" data-lb-action="back-to-standings">${escapeStatsHtml(cancelLabel)}</button>` +
      `</div>` +
      `<p id="fa-lb-deeplink-feedback" class="fa-lb-nick-feedback hidden" role="status"></p>` +
      `</form>`
    );
  }

  function _renderInviteBarHtml(leagueCode, leagueName, lang) {
    const codeTitle = _t('lb_invite_code_heading', 'INVITE CODE', 'CÓDIGO', null, lang);
    const copyCodeLabel = _t('lb_copy_code_btn', 'Copy Code', 'Copiar Código', null, lang);
    const waAria = _t(
      'lb_invite_wa_aria',
      'Invite friends to {name} on WhatsApp',
      'Invitar amigos a {name} por WhatsApp',
      { name: leagueName },
      lang
    );
    const shareInviteLabel = _t(
      'lb_share_invite_btn',
      'Share Invite',
      'Compartir Invitación',
      null,
      lang
    );
    const shareInviteAria = _t(
      'lb_share_invite_aria',
      'Share invite for {name}',
      'Compartir invitación para {name}',
      { name: leagueName },
      lang
    );
    const copyLinkLabel = _t(
      'lb_copy_invite_link_btn',
      'Copy Invite Link',
      'Copiar Enlace',
      null,
      lang
    );
    const leaveLabel = _t('lb_leave_btn', 'Leave', 'Salir', null, lang);

    let html =
      `<div class="fa-lb-invite-row">` +
      `<div class="fa-lb-invite-code-group">` +
      `<span class="fa-lb-invite-label">${escapeStatsHtml(codeTitle)}</span>` +
      `<span class="fa-lb-invite-code" id="fa-lb-invite-code-val">${escapeStatsHtml(leagueCode)}</span>` +
      `</div>` +
      `<div class="fa-lb-invite-actions">` +
      `<button type="button" class="fa-lb-secondary-btn" data-lb-action="copy-code" data-lb-code="${escapeStatsHtml(leagueCode)}">${escapeStatsHtml(copyCodeLabel)}</button>` +
      `<button type="button" class="fa-lb-share-btn fa-lb-share-btn--wa fa-lb-invite-btn--wa" data-lb-action="invite-wa" data-lb-code="${escapeStatsHtml(leagueCode)}" aria-label="${escapeStatsHtml(waAria)}">WhatsApp</button>` +
      `<button type="button" class="fa-lb-secondary-btn" data-lb-action="invite-share" data-lb-code="${escapeStatsHtml(leagueCode)}" aria-label="${escapeStatsHtml(shareInviteAria)}">${escapeStatsHtml(shareInviteLabel)}</button>` +
      `<button type="button" class="fa-lb-secondary-btn" data-lb-action="copy-invite-link" data-lb-code="${escapeStatsHtml(leagueCode)}">${escapeStatsHtml(copyLinkLabel)}</button>` +
      `<button type="button" class="fa-lb-secondary-btn fa-lb-invite-btn--leave" data-lb-action="prompt-leave-league" data-lb-code="${escapeStatsHtml(leagueCode)}">${escapeStatsHtml(leaveLabel)}</button>` +
      `</div>` +
      `</div>`;

    if (_state.confirmLeaveCode === leagueCode) {
      const confirmPrompt = _t(
        'lb_leave_confirm_prompt',
        'Leave "{name}"? You can rejoin anytime with code {code}.',
        '¿Salir de "{name}"? Puedes volver a unirte con el código {code}.',
        { name: leagueName, code: leagueCode },
        lang
      );
      const confirmBtn = _t(
        'lb_leave_confirm_btn',
        'Confirm Leave',
        'Confirmar Salida',
        null,
        lang
      );
      const cancelBtn = _t('lb_cancel', 'Cancel', 'Cancelar', null, lang);
      html +=
        `<div class="fa-lb-leave-confirm">` +
        `<span class="fa-lb-leave-confirm-text">${escapeStatsHtml(confirmPrompt)}</span>` +
        `<div class="fa-lb-invite-actions">` +
        `<button type="button" class="fa-lb-danger-btn" data-lb-action="confirm-leave-league" data-lb-code="${escapeStatsHtml(leagueCode)}">${escapeStatsHtml(confirmBtn)}</button>` +
        `<button type="button" class="fa-lb-secondary-btn" data-lb-action="cancel-leave-league">${escapeStatsHtml(cancelBtn)}</button>` +
        `</div>` +
        `</div>`;
    }

    if (_state.inviteFeedback) {
      const errClass = _state.inviteFeedbackError ? ' fa-lb-invite-feedback--error' : '';
      html += `<p class="fa-lb-invite-feedback${errClass}" role="status">${escapeStatsHtml(_state.inviteFeedback)}</p>`;
    }

    return html;
  }

  function _renderFullModalContent(lang) {
    const modal = $id('fa-daily-leaderboard-modal');
    if (!modal || modal.classList.contains('hidden')) return;

    const scope = _state.scope || 'global';
    const isPrivate = scope !== 'global';
    if (!isPrivate && _state.period === 'h2h') {
      _state.period = 'daily';
    }
    const period = _state.period;
    const key = _scopeKey(scope, period);
    const isH2H = isPrivate && period === 'h2h';
    const isWeekly = period === 'weekly';
    const isAllTime = period === 'all_time';
    const activeLeague = isPrivate ? _getActiveLeagueInfo() : null;
    const snapshot = _state.snapshots[key];
    const isLoading = Boolean(_state.loading[key]);
    const errObj = _state.errors[key];
    const maxGames = isAllTime
      ? null
      : snapshot?.maxGames ||
        (isWeekly || isH2H ? DAILY_LEADERBOARD_WEEKLY_MAX_GAMES : DAILY_LEADERBOARD_MAX_GAMES);
    const isStandings = _state.modalView === 'standings';

    const heading = $id('fa-lb-modal-heading');
    const subtitle = $id('fa-lb-modal-subtitle');
    const modalScopeBar = $id('fa-lb-modal-scope-bar');
    const toolbar = $id('fa-lb-modal-toolbar');
    const inviteBar = $id('fa-lb-invite-bar');
    const nickForm = $id('fa-lb-nickname-form');
    const tabDaily = $id('fa-lb-modal-tab-daily');
    const tabWeekly = $id('fa-lb-modal-tab-weekly');
    const tabAllTime = $id('fa-lb-modal-tab-all-time');
    const tabH2H = $id('fa-lb-modal-tab-h2h');
    const searchInput = $id('fa-lb-search-input');
    const jumpBtn = $id('fa-lb-jump-me-btn');
    const nickLabel = $id('fa-lb-nickname-label');
    const nickInput = $id('fa-lb-nickname-input');
    const nickSubmit = $id('fa-lb-nickname-submit');
    const bodyEl = $id('fa-lb-modal-body');
    const footerEl = $id('fa-lb-modal-footer');

    if (modalScopeBar) {
      modalScopeBar.innerHTML = _renderScopePillsHtml(lang, true);
    }

    _setHidden(toolbar, !isStandings);
    if (inviteBar) {
      if (isStandings && isPrivate && activeLeague) {
        _setHidden(inviteBar, false);
        inviteBar.innerHTML = _renderInviteBarHtml(
          activeLeague.code,
          snapshot?.league?.name || activeLeague.name,
          lang
        );
      } else {
        _setHidden(inviteBar, true);
        inviteBar.innerHTML = '';
      }
    }
    if (nickForm) {
      // Keep nickname form visible on Global standings (preserves existing UX & E2E tests),
      // and show it on Private League standings only while explicitly editing nickname.
      _setHidden(nickForm, !isStandings || (isPrivate && !_state.editingNickname));
    }

    if (heading) {
      if (_state.modalView === 'manage') {
        heading.textContent = _t(
          'lb_manage_modal_title',
          'PRIVATE FRIEND LEAGUES',
          'LIGAS PRIVADAS DE AMIGOS',
          null,
          lang
        );
      } else if (_state.modalView === 'deep-link-join') {
        heading.textContent = _t(
          'lb_deeplink_modal_title',
          'LEAGUE INVITATION',
          'INVITACIÓN A LIGA',
          null,
          lang
        );
      } else if (isPrivate && activeLeague) {
        heading.textContent = (snapshot?.league?.name || activeLeague.name).toUpperCase();
      } else {
        heading.textContent = _t(
          'lb_modal_title',
          'GLOBAL ARCADE LEADERBOARD',
          'CLASIFICACIÓN GLOBAL DEL ARCADE',
          null,
          lang
        );
      }
    }

    if (subtitle) {
      if (_state.modalView === 'manage') {
        subtitle.textContent = _t(
          'lb_manage_modal_subtitle',
          'Create a private group or join friends with a 6-character code — no sign-up required.',
          'Crea un grupo privado o únete con un código de 6 caracteres sin registrarte.',
          null,
          lang
        );
      } else if (_state.modalView === 'deep-link-join') {
        subtitle.textContent = _t(
          'lb_deeplink_modal_subtitle',
          'Confirm your nickname to join this private friend league.',
          'Confirma tu apodo para unirte a esta liga privada de amigos.',
          null,
          lang
        );
      } else {
        subtitle.textContent = _formatStandingsSubtitle({
          period,
          isPrivate,
          snapshot,
          lang,
          includePlayerCount: true,
        });
      }
    }
    const modalTablist = modal.querySelector?.('[role="tablist"]');
    if (modalTablist) {
      modalTablist.setAttribute(
        'aria-label',
        _t('lb_timeframe_aria', 'Leaderboard timeframe', 'Periodo de clasificación', null, lang)
      );
    }
    _syncPeriodTabs({
      tabDaily,
      tabWeekly,
      tabAllTime,
      tabH2H,
      panel: $id('fa-lb-modal-tabpanel'),
      tabIdPrefix: 'fa-lb-modal-tab',
      period,
      isPrivate,
      lang,
      updateCoreLabels: true,
    });
    if (bodyEl) {
      bodyEl.setAttribute(
        'aria-label',
        _t(
          'lb_standings_region_aria',
          'Leaderboard standings',
          'Tabla de clasificación',
          null,
          lang
        )
      );
    }
    if (searchInput) {
      searchInput.placeholder = _t(
        'lb_search_placeholder',
        'Search player...',
        'Buscar jugador...',
        null,
        lang
      );
      searchInput.setAttribute('aria-label', searchInput.placeholder);
    }
    if (jumpBtn) {
      jumpBtn.textContent = _t('lb_jump_to_me', 'Jump to Me', 'Ir a mi posición', null, lang);
      jumpBtn.classList.toggle('hidden', !snapshot?.me || isH2H);
    }
    if (nickLabel) {
      nickLabel.textContent = _t(
        'lb_nickname_label',
        'Leaderboard nickname',
        'Apodo de clasificación',
        null,
        lang
      );
    }
    if (nickInput) {
      nickInput.placeholder = _t(
        'lb_nickname_placeholder',
        'Nickname (2–16 chars)',
        'Apodo (2–16 caracteres)',
        null,
        lang
      );
      if (!nickInput.value && document.activeElement !== nickInput) {
        const saved = getDailyLeaderboardNickname();
        if (saved) nickInput.value = saved;
      }
    }
    if (nickSubmit && !nickSubmit.disabled) {
      nickSubmit.textContent = _t(
        'lb_save_sync_btn',
        'Save & Sync',
        'Guardar y Sincronizar',
        null,
        lang
      );
    }

    if (bodyEl) {
      if (_state.modalView === 'manage') {
        const hasManageForms =
          Boolean(bodyEl.querySelector?.('#fa-lb-create-league-form')) ||
          Boolean(bodyEl.querySelector?.('#fa-lb-join-league-form'));
        if (!hasManageForms) {
          bodyEl.innerHTML = _renderManagePanelHtml(lang);
        }
      } else if (_state.modalView === 'deep-link-join') {
        const existingDeepLinkForm = bodyEl.querySelector?.('#fa-lb-deeplink-join-form');
        const existingCode = existingDeepLinkForm?.querySelector?.('#fa-lb-deeplink-code')?.value;
        if (
          existingDeepLinkForm &&
          !_isTerminalDeepLinkPreviewError(_state.pendingInviteError) &&
          existingCode === _state.pendingInviteCode
        ) {
          const { leagueHeading, memberInfo } = _getDeepLinkJoinCopy(lang);
          const headingEl = existingDeepLinkForm.querySelector?.('.fa-lb-manage-title');
          const descEl = existingDeepLinkForm.querySelector?.('.fa-lb-manage-desc');
          const errSlotEl = existingDeepLinkForm.querySelector?.('#fa-lb-deeplink-preview-error');
          if (headingEl) headingEl.textContent = leagueHeading;
          if (descEl) descEl.textContent = memberInfo;
          if (errSlotEl) {
            const previewErrHtml = _renderDeepLinkPreviewErrorHtml(_state.pendingInviteError, lang);
            if (previewErrHtml) {
              const existingRetryBtn = errSlotEl.querySelector?.(
                '[data-lb-action="retry-deeplink-preview"]'
              );
              const existingErrText = errSlotEl.querySelector?.('.fa-lb-status-text--error');
              if (existingRetryBtn && existingErrText) {
                existingErrText.textContent = _formatErrorMessage(
                  _state.pendingInviteError,
                  lang,
                  'preview_league'
                );
                existingRetryBtn.textContent = _t(
                  'lb_retry_btn',
                  'Retry',
                  'Reintentar',
                  null,
                  lang
                );
                if (_state.pendingInviteLoading) {
                  existingRetryBtn.setAttribute('aria-disabled', 'true');
                  existingRetryBtn.setAttribute('aria-busy', 'true');
                } else {
                  existingRetryBtn.removeAttribute('aria-disabled');
                  existingRetryBtn.removeAttribute('aria-busy');
                }
              } else {
                errSlotEl.innerHTML = previewErrHtml;
              }
              errSlotEl.classList?.remove?.('hidden');
            } else {
              const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
              if (activeEl && (activeEl === errSlotEl || errSlotEl.contains?.(activeEl))) {
                moveFocusSafely('#fa-lb-deeplink-nick', '#fa-lb-modal-close');
              }
              errSlotEl.innerHTML = '';
              errSlotEl.classList?.add?.('hidden');
            }
          }
        } else {
          const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
          const focusInBody = Boolean(
            _isTerminalDeepLinkPreviewError(_state.pendingInviteError) &&
            activeEl &&
            (activeEl === bodyEl || bodyEl.contains?.(activeEl))
          );
          bodyEl.innerHTML = _renderDeepLinkJoinHtml(lang);
          if (focusInBody) {
            moveFocusSafely(
              bodyEl.querySelector?.('[data-lb-action="back-to-standings"]') ||
                '[data-lb-action="back-to-standings"]',
              '#fa-lb-modal-close'
            );
          }
        }
      } else if (isLoading && !snapshot) {
        bodyEl.innerHTML = `<div class="fa-lb-modal-empty"><p class="fa-lb-status-text">${escapeStatsHtml(_t('lb_loading', 'Loading standings...', 'Cargando clasificación...', null, lang))}</p></div>`;
      } else if (errObj && !snapshot) {
        const actionBtn = _renderErrorActionButtonHtml(errObj, scope, isPrivate, lang);
        bodyEl.innerHTML = `<div class="fa-lb-modal-empty"><p class="fa-lb-status-text fa-lb-status-text--error">${escapeStatsHtml(_formatErrorMessage(errObj, lang, isPrivate ? 'load_private_standings' : 'load_global_standings'))}</p>${actionBtn}</div>`;
      } else if (isH2H) {
        const allRivals = Array.isArray(snapshot?.headToHead) ? snapshot.headToHead : [];
        const query = _state.modalSearch.toLowerCase();
        const filteredRivals = query
          ? allRivals.filter((r) =>
              String(r.nickname || '')
                .toLowerCase()
                .includes(query)
            )
          : allRivals;
        if (allRivals.length === 0) {
          bodyEl.innerHTML = `<div class="fa-lb-modal-empty"><p class="fa-lb-status-text">${escapeStatsHtml(_getEmptyH2HMessage(Boolean(snapshot?.me), lang))}</p></div>`;
        } else if (filteredRivals.length === 0) {
          bodyEl.innerHTML = `<div class="fa-lb-modal-empty"><p class="fa-lb-status-text">${escapeStatsHtml(_t('lb_search_no_results', 'No players match your search.', 'Ningún jugador coincide con tu búsqueda.', null, lang))}</p></div>`;
        } else {
          bodyEl.innerHTML = `<div class="fa-lb-table-scroll">${_renderH2HTableHtml(filteredRivals, lang, { headingId: 'fa-lb-modal-heading' })}</div>`;
        }
      } else {
        const allEntries = Array.isArray(snapshot?.entries) ? snapshot.entries : [];
        const query = _state.modalSearch.toLowerCase();
        const filtered = query
          ? allEntries.filter((r) =>
              String(r.nickname || '')
                .toLowerCase()
                .includes(query)
            )
          : allEntries;

        if (allEntries.length === 0) {
          bodyEl.innerHTML = `<div class="fa-lb-modal-empty"><p class="fa-lb-status-text">${escapeStatsHtml(_getEmptyStandingsMessage(isPrivate, period, lang))}</p></div>`;
        } else if (filtered.length === 0) {
          bodyEl.innerHTML = `<div class="fa-lb-modal-empty"><p class="fa-lb-status-text">${escapeStatsHtml(_t('lb_search_no_results', 'No players match your search.', 'Ningún jugador coincide con tu búsqueda.', null, lang))}</p></div>`;
        } else {
          bodyEl.innerHTML = _renderStandingsTableHtml(filtered, maxGames, lang, {
            labelledBy: 'fa-lb-modal-heading',
            scrollWrap: true,
          });
        }
      }
    }

    if (footerEl) {
      if (!isStandings || (isPrivate && !snapshot?.me)) {
        _setHidden(footerEl, true);
      } else {
        _setHidden(footerEl, false);
        if (snapshot?.me) {
          const me = snapshot.me;
          footerEl.innerHTML =
            `<div class="fa-lb-personal-info">${_renderPersonalStatsSpansHtml({
              rankText: `#${me.rank}`,
              name: me.nickname,
              gamesCompleted: me.gamesCompleted,
              maxGames,
              totalPoints: me.totalPoints,
              lang,
            })}</div>` +
            _renderShareControlsHtml(snapshot, lang, 'lb_modal', { includeInvite: !isPrivate });
        } else {
          const inviteHint = _t(
            'lb_modal_invite_hint',
            'Challenge friends to climb the global board.',
            'Invita a tus amigos a subir en la clasificación global.',
            null,
            lang
          );
          footerEl.innerHTML = `<div class="fa-lb-modal-invite-row"><span class="fa-lb-personal-hint">${escapeStatsHtml(inviteHint)}</span>${_renderShareControlsHtml(snapshot, lang, 'lb_modal')}</div>`;
        }
      }
    }
  }

  function openDailyLeaderboardModal(opts = {}) {
    const lang = _getLang(opts.lang);
    _state.lastLang = lang;
    if (opts.apiUrl || opts.fetchImpl) {
      _state.lobbyOpts = { ...(_state.lobbyOpts || {}), ...opts };
    }
    if (opts.period === 'daily' || opts.period === 'weekly' || opts.period === 'all_time') {
      _state.period = opts.period;
    }
    if (opts.scope) {
      setSelectedLeaderboardScope(opts.scope);
    }
    _clearSearchTimer();
    _state.modalSearch = '';
    _state.searchTracked = false;
    _state.confirmLeaveCode = '';
    _state.modalView =
      opts.view === 'manage' || opts.view === 'deep-link-join' ? opts.view : 'standings';
    _state.editingNickname = Boolean(opts.focusNickname && _state.modalView === 'standings');
    const modal = _ensureFullModalEl(lang);
    const searchInput = $id('fa-lb-search-input');
    if (searchInput) searchInput.value = '';
    const fb = $id('fa-lb-nickname-feedback');
    if (fb) fb.classList.add('hidden');
    const nickInput = $id('fa-lb-nickname-input');
    if (nickInput) {
      nickInput.value = getDailyLeaderboardNickname();
      setFieldInvalid(nickInput, 'fa-lb-nickname-feedback', false);
    }

    if (modal.classList.contains('hidden')) {
      const bodyEl = $id('fa-lb-modal-body');
      if (bodyEl) bodyEl.innerHTML = '';
    }
    modal.classList.remove('hidden');
    _renderFullModalContent(lang);

    let initialFocus = $id('fa-lb-modal-close') || modal.querySelector?.('.fa-lb-modal-panel');
    if (opts.focusNickname && _state.modalView === 'standings') {
      initialFocus = nickInput || initialFocus;
    } else if (_state.modalView === 'manage') {
      initialFocus = $id('fa-lb-create-name') || initialFocus;
    } else if (_state.modalView === 'deep-link-join') {
      initialFocus = $id('fa-lb-deeplink-nick') || initialFocus;
    }

    FootyDialog.open(modal, {
      triggerEl: opts.triggerEl || null,
      initialFocus,
      onClose: () => {
        const wasOpen = !modal.classList.contains('hidden');
        modal.classList.add('hidden');
        _state.editingNickname = false;
        _clearSearchTimer();
        if (wasOpen) {
          trackEvent('daily_leaderboard_modal_close', {
            surface: 'full_modal',
            value: _state.period,
            locale: _getLang(),
          });
        }
        _flushDeferredLobbyLoad();
      },
    });

    trackEvent('daily_leaderboard_modal_open', {
      entry_source: opts.entrySource || (opts.focusNickname ? 'edit_nickname' : 'direct'),
      surface: 'full_modal',
      value: _state.period,
      extraDetails: `scope: ${_scopeAnalyticsType()}`,
      locale: lang,
    });

    const key = _scopeKey(_state.scope, _state.period);
    if (_state.modalView === 'standings' && (!_isSnapshotFresh(key) || opts.refresh)) {
      _loadPeriod(_state.period, {
        lang,
        apiUrl: opts.apiUrl,
        fetchImpl: opts.fetchImpl,
        force: Boolean(opts.refresh),
        surface: 'full_modal',
      });
    }
    return modal;
  }

  function _flushDeferredLobbyLoad() {
    const pending = _state.deferredLobbyLoad;
    if (!pending) return null;
    _state.deferredLobbyLoad = null;
    const key = _scopeKey(_state.scope, _state.period);
    if (_isSnapshotFresh(key) && !pending.opts?.force) return null;
    return _loadPeriod(_state.period, pending.opts);
  }

  function closeDailyLeaderboardModal() {
    const modal = $id('fa-daily-leaderboard-modal');
    if (!modal || modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    _clearSearchTimer();
    FootyDialog.close(modal);
    trackEvent('daily_leaderboard_modal_close', {
      surface: 'full_modal',
      value: _state.period,
      locale: _getLang(),
    });
    _flushDeferredLobbyLoad();
  }

  function _readLeagueDeepLinkCode(opts = {}) {
    const search =
      typeof opts.search === 'string'
        ? opts.search
        : typeof window !== 'undefined' && window.location
          ? window.location.search || ''
          : '';
    if (!search) return '';
    try {
      const params = new URLSearchParams(search);
      const raw = params.get('league');
      return normalizePrivateLeagueCode(raw);
    } catch (_) {
      const match = search.match(/[?&]league=([^&]+)/i);
      return match ? normalizePrivateLeagueCode(decodeURIComponent(match[1])) : '';
    }
  }

  function _stripLeagueQueryParam() {
    try {
      if (typeof window === 'undefined' || !window.location || !window.history?.replaceState)
        return;
      const url = new URL(window.location.href);
      if (!url.searchParams.has('league')) return;
      url.searchParams.delete('league');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    } catch (_) {}
  }

  function _loadDeepLinkPreview(code, opts = {}) {
    if (!code || _state.pendingInviteCode !== code || _state.pendingInviteLoading) {
      return Promise.resolve(null);
    }
    const merged = _state.lobbyOpts || {};
    _state.pendingInviteLoading = true;
    _renderFullModalContent(_getLang());
    return fetchDailyLeaderboard({
      period: 'daily',
      leagueCode: code,
      apiUrl: opts.apiUrl !== undefined ? opts.apiUrl : merged.apiUrl,
      fetchImpl: opts.fetchImpl !== undefined ? opts.fetchImpl : merged.fetchImpl,
    })
      .then((res) => {
        if (_state.pendingInviteCode !== code) return res;
        _state.pendingInviteLoading = false;
        if (res?.status === 'success' && res.league) {
          _state.pendingInviteMeta = res.league;
          _state.pendingInviteError = null;
          _stripLeagueQueryParam();
        } else {
          const errRes = res || { status: 'error', code: 'network_error' };
          const reason = _classifyLeaderboardError(errRes);
          _state.pendingInviteError = errRes;
          if (_isTerminalDeepLinkPreviewError(errRes)) {
            _stripLeagueQueryParam();
          }
          trackEvent('private_league_error', {
            method: 'deep_link_preview',
            surface: 'full_modal',
            reason,
            locale: _getLang(),
          });
        }
        _renderFullModalContent(_getLang());
        return res;
      })
      .catch(() => {
        if (_state.pendingInviteCode !== code) return null;
        _state.pendingInviteLoading = false;
        const errRes = { status: 'error', code: 'network_error' };
        _state.pendingInviteError = errRes;
        trackEvent('private_league_error', {
          method: 'deep_link_preview',
          surface: 'full_modal',
          reason: 'network_error',
          locale: _getLang(),
        });
        _renderFullModalContent(_getLang());
        return errRes;
      });
  }

  function initLobbyLeaderboard(opts = {}) {
    const lang = _getLang(opts.lang);
    _state.lastLang = lang;
    _state.lobbyOpts = { ...opts, lang };
    _state.scope = getSelectedLeaderboardScope();

    const section = $id('fa-daily-leaderboard-section');
    if (!section) return null;

    if (!_state.lobbyBound && section.addEventListener) {
      _state.lobbyBound = true;
      const selectLobbyPeriod = (nextPeriod) => {
        if (_state.period !== nextPeriod) {
          const curLang = _getLang();
          _state.period = nextPeriod;
          trackEvent('daily_leaderboard_tab_switch', {
            surface: 'lobby_card',
            value: nextPeriod,
            extraDetails: `scope: ${_scopeAnalyticsType()}`,
            locale: curLang,
          });
          _renderLobbyCard(curLang);
          const key = _scopeKey(_state.scope, nextPeriod);
          if (!_isSnapshotFresh(key)) {
            _loadPeriod(nextPeriod, { ...opts, surface: 'lobby_card' });
          }
        }
      };
      const lobbyTablist = section.querySelector?.('[role="tablist"]') || section;
      lobbyTablist.addEventListener?.('keydown', (e) => {
        _handleTablistKeydown(
          e,
          ['fa-lb-tab-daily', 'fa-lb-tab-weekly', 'fa-lb-tab-all-time', 'fa-lb-tab-h2h'],
          selectLobbyPeriod
        );
      });
      section.addEventListener('click', (e) => {
        const target = e.target?.closest
          ? e.target.closest(
              '[data-lb-period],[data-lb-scope],[data-lb-action],[data-lb-h2h-toggle]'
            )
          : null;
        if (!target) return;
        const curLang = _getLang();
        const toggleRival = target.getAttribute?.('data-lb-h2h-toggle');
        if (toggleRival && !target.getAttribute?.('data-lb-action')) {
          _state.expandedH2HRival = _state.expandedH2HRival === toggleRival ? '' : toggleRival;
          _renderLobbyCard(curLang);
          _focusH2HToggleButton(section, toggleRival);
          return;
        }
        const nextScope = target.getAttribute?.('data-lb-scope');
        if (nextScope) {
          _switchScope(nextScope, { ...opts, lang: curLang, surface: 'lobby_card' });
          return;
        }
        const nextPeriod = target.getAttribute?.('data-lb-period');
        if (
          nextPeriod === 'daily' ||
          nextPeriod === 'weekly' ||
          nextPeriod === 'all_time' ||
          nextPeriod === 'h2h'
        ) {
          selectLobbyPeriod(nextPeriod);
          return;
        }
        const action = target.getAttribute?.('data-lb-action');
        if (action === 'h2h-rematch') {
          const gid = target.getAttribute?.('data-lb-game') || 'top_transfers';
          const prefix = getLocalePrefix(curLang);
          const url = `${prefix}/games/${gid}.html?mode=open-challenge`;
          if (typeof window !== 'undefined' && window.location) {
            window.location.href = url;
          }
          return;
        }
        if (action === 'retry') {
          trackEvent('daily_leaderboard_retry', {
            surface: 'lobby_card',
            value: _state.period,
            extraDetails: `scope: ${_scopeAnalyticsType()}`,
            locale: _getLang(),
          });
          _loadPeriod(_state.period, { ...opts, force: true, surface: 'lobby_card' });
        } else if (action === 'open-modal') {
          openDailyLeaderboardModal({
            triggerEl: target,
            lang: curLang,
            entrySource: 'lobby_card',
            ...opts,
          });
        } else if (action === 'open-league-manage') {
          openDailyLeaderboardModal({
            triggerEl: target,
            view: 'manage',
            lang: curLang,
            entrySource: 'lobby_league_manage',
            ...opts,
          });
        } else if (action === 'remove-stale-league') {
          const code = target.getAttribute?.('data-lb-code') || _state.scope;
          _removeLocalLeague(code);
          _switchScope('global', { ...opts, lang: curLang, surface: 'lobby_card' });
        } else if (action === 'edit-nickname') {
          openDailyLeaderboardModal({
            triggerEl: target,
            focusNickname: true,
            lang: curLang,
            entrySource: 'lobby_edit_nickname',
            ...opts,
          });
        } else if (action) {
          _handleShareActionClick(action, target, { ...opts, shareSurface: 'lb_card' });
        }
      });
    }

    const deepLinkCode = _readLeagueDeepLinkCode(opts);
    if (deepLinkCode) {
      const joined = getJoinedPrivateLeagues();
      if (joined.some((l) => l.code === deepLinkCode)) {
        _stripLeagueQueryParam();
        setSelectedLeaderboardScope(deepLinkCode);
        _renderLobbyCard(lang);
        openDailyLeaderboardModal({
          ...opts,
          scope: deepLinkCode,
          lang,
          entrySource: opts.entrySource || 'private_league_deep_link',
        });
        return _loadPeriod(_state.period, { ...opts, scope: deepLinkCode, lang });
      }
      _state.pendingInviteCode = deepLinkCode;
      _state.pendingInviteMeta = null;
      _state.pendingInviteError = null;
      _state.pendingInviteLoading = false;
      _state.deferredLobbyLoad = {
        period: _state.period,
        opts: { ...opts, surface: 'lobby_card' },
      };
      _renderLobbyCard(lang);
      openDailyLeaderboardModal({
        ...opts,
        view: 'deep-link-join',
        lang,
        entrySource: opts.entrySource || 'private_league_deep_link',
      });
      return _loadDeepLinkPreview(deepLinkCode, opts);
    }

    _renderLobbyCard(lang);
    if (typeof opts.onReady === 'function') {
      opts.onReady();
    }
    return _loadPeriod(_state.period, { ...opts, surface: 'lobby_card' });
  }

  async function _submitPostGameLeaderboardOptIn(container, clean, opts, lang, ui) {
    const btn = ui?.btn || container.querySelector?.('button[type="submit"]');
    const fb = ui?.fb || container.querySelector?.('.fa-lb-nick-feedback');
    const input = ui?.input || container.querySelector?.('.fa-lb-nick-input');
    const feedbackId =
      ui?.feedbackId ||
      fb?.id ||
      (container.id ? `${container.id}-feedback` : 'fa-modal-lb-feedback');
    const origBtnText =
      ui?.origBtnText !== undefined
        ? ui.origBtnText
        : _t('lb_save_sync_btn', 'Save & Sync', 'Guardar y Sincronizar', null, lang);

    const localEntries = collectTodayDailyLeaderboardEntries();
    if (
      opts.gameId &&
      opts.score !== undefined &&
      !localEntries.some((item) => item.gameId === opts.gameId)
    ) {
      const rule = DAILY_LEADERBOARD_GAME_RULES[opts.gameId];
      const parsedMax = Number(opts.maxScore);
      const effectiveMax =
        rule && Number.isFinite(parsedMax) && parsedMax >= 1 && parsedMax <= rule.maxScore
          ? parsedMax
          : rule?.maxScore;
      const won = typeof opts.won === 'boolean' ? opts.won : undefined;
      const norm = normalizeDailyGameScore(opts.gameId, opts.score, {
        maxScore: effectiveMax,
        won,
      });
      if (norm !== null) {
        localEntries.push({
          gameId: opts.gameId,
          score: Number(opts.score),
          maxScore: effectiveMax,
          ...(typeof won === 'boolean' ? { won } : {}),
          normalizedPoints: norm,
        });
      }
    }

    const res = await submitDailyLeaderboardScores({
      nickname: clean,
      entries: localEntries,
      updateNicknameOnly: localEntries.length === 0,
      apiUrl: opts.apiUrl,
      fetchImpl: opts.fetchImpl,
    });

    if (res?.status === 'success') {
      setFieldInvalid(input, feedbackId, false);
      trackEvent('daily_leaderboard_sync', {
        entry_source: 'post_game_modal',
        method: 'manual_submit',
        daily_completed: localEntries.length,
        locale: lang,
      });
      renderPostGameLeaderboardCard(container, {
        ...opts,
        submitNickname: undefined,
        _submitUi: undefined,
        isRestore: true,
      });
    } else {
      trackEvent('daily_leaderboard_error', {
        entry_source: 'post_game_modal',
        surface: 'post_game_modal',
        method: 'manual_submit',
        reason: _classifyLeaderboardError(res),
        locale: lang,
      });
      if (btn) {
        btn.disabled = false;
        btn.textContent = origBtnText;
      }
      if (fb) {
        fb.textContent = _formatErrorMessage(res, lang, 'submit_score');
        fb.classList.remove('hidden', 'is-ok');
        fb.classList.add('is-error');
      }
      setFieldInvalid(input, feedbackId, true);
    }
    return res;
  }

  function renderPostGameLeaderboardCard(container, opts = {}) {
    if (!container) return;
    const lang = _getLang(opts.lang);

    if (typeof opts.submitNickname === 'string' && opts.submitNickname) {
      return _submitPostGameLeaderboardOptIn(
        container,
        opts.submitNickname,
        opts,
        lang,
        opts._submitUi
      );
    }

    const savedNick = getDailyLeaderboardNickname();

    if (savedNick) {
      return runPostGameLeaderboardOptedInSync(container, savedNick, {
        ...opts,
        lang,
        allowOfflineFetch: Boolean(opts.fetchImpl),
        syncScores: (syncPayload) =>
          syncOptedInDailyScores({
            ...syncPayload,
            apiUrl: opts.apiUrl,
            fetchImpl: opts.fetchImpl,
          }),
      });
    }

    bindPostGameLeaderboardOptInForm(container, lang, (clean, submitUi) =>
      _submitPostGameLeaderboardOptIn(container, clean, opts, lang, submitUi)
    );
  }

  function _resetDailyLeaderboardStateForTest() {
    _clearSearchTimer();
    _clearInviteFeedbackTimer();
    _state.period = 'daily';
    _state.scope = 'global';
    _state.snapshots = {};
    _state.fetchedAt = {};
    _state.inflight = {};
    _state.loading = {};
    _state.errors = {};
    _state.lobbyBound = false;
    _state.modalSearch = '';
    _state.modalView = 'standings';
    _state.pendingInviteCode = '';
    _state.pendingInviteMeta = null;
    _state.pendingInviteError = null;
    _state.pendingInviteLoading = false;
    _state.deferredLobbyLoad = null;
    _state.confirmLeaveCode = '';
    _state.inviteFeedback = '';
    _state.inviteFeedbackError = false;
    _state.lastLang = null;
    _state.lobbyOpts = null;
    _state.searchTracked = false;
    _state.editingNickname = false;
    _state.expandedH2HRival = '';
    _state.pendingSyncReplayPromise = null;
  }

  // ── Module: src/footy-ui/js/stats.js ──
  // Shared Runtime Statistics Modal (#stats-btn & #stats-modal)

  const _STATS_ICON_ARROW_BACK = 'M19 12H5m7 7-7-7 7-7';
  const _STATS_ICON_CHEVRON_LEFT = 'M15 18l-6-6 6-6';
  const _STATS_ICON_CHEVRON_RIGHT = 'M9 18l6-6-6-6';
  const _STATS_ICON_WRENCH =
    'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z';
  const _STATS_ICON_SNOWFLAKE = 'M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93L4.93 19.07';
  const _UTC_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  const _LOBBY_VIEWS = ['overview', 'calendar', 'trophies'];

  // ────────────────────────────────────────────────────────
  // Shared Runtime Statistics Modal (#stats-btn & #stats-modal)
  // ────────────────────────────────────────────────────────
  const CLUE_STATS_GAMES = new Set(['club_connect', 'played_with']);
  const COMPLETED_STATUSES = new Set(['won', 'partial', 'loss']);
  let stopStatsCountdownFn = null;
  let statsBenchmarkSeq = 0;
  let activeStatsGameId = null;
  let lobbyModalState = null;

  const statsT = uiT;
  const statsTPlural = (key, count, params, fallback) =>
    typeof FootyI18n !== 'undefined' && FootyI18n.trPlural
      ? FootyI18n.trPlural(key, count, fallback, params)
      : statsT(Number(count) === 1 ? `${key}_one` : key, params, fallback);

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

  function buildGameStatsData(gameId, stats, todayStatus) {
    const s = stats && typeof stats === 'object' ? stats : {};
    const played = Math.max(0, Math.floor(Number(s.played) || 0));
    const won = Math.max(0, Math.floor(Number(s.won) || 0));
    const winPct = played > 0 ? Math.min(100, Math.max(0, Math.round((won / played) * 100))) : 0;
    const streak = Math.max(0, Math.floor(Number(s.streak) || 0));
    const bestStreak = Math.max(0, Math.floor(Number(s.bestStreak) || 0));

    const isClueGame = CLUE_STATS_GAMES.has(gameId);
    const missedLabel = statsT('stats_missed', 'Missed');

    const bucketDefs = (
      isClueGame ? ['1', '2', '3', '4', '5'] : ['100%', '75-99%', '50-74%', '1-49%']
    )
      .map((key) => ({ key, label: key.replace('-', '–') }))
      .concat({ key: 'missed', label: missedLabel });

    const counts = Object.create(null);
    bucketDefs.forEach((b) => {
      counts[b.key] = 0;
    });

    const today = todayStr();
    const isArchivePath = /_(?:p|d)\d+\.html$/i.test(
      (typeof window !== 'undefined' && window.location?.pathname) || ''
    );
    const activeMeta = !isArchivePath ? getActiveGameMetadata?.() : null;
    const activePuzzleKey =
      activeMeta?.gameId === gameId && Number(activeMeta.puzzleNum) > 0
        ? String(Number(activeMeta.puzzleNum))
        : '';
    const history =
      s.history && typeof s.history === 'object' && !Array.isArray(s.history) ? s.history : {};
    const lk =
      s.lastPlayedDate === today && s.lastPuzzleNum !== null && s.lastPuzzleNum !== undefined
        ? String(s.lastPuzzleNum)
        : '';
    const isEntryObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
    let todayResult =
      (lk && !lk.startsWith('bit_') && isEntryObj(history[lk]) && history[lk]) ||
      (activePuzzleKey &&
        !activePuzzleKey.startsWith('bit_') &&
        isEntryObj(history[activePuzzleKey]) &&
        history[activePuzzleKey]) ||
      null;
    let totalDistributed = 0;
    let bestTimeSec = null;
    let totalTimeSec = 0;
    let timedWins = 0;
    Object.keys(history).forEach((k) => {
      if (typeof k === 'string' && k.startsWith('bit_')) return;
      const entry = history[k];
      if (!isEntryObj(entry)) return;
      if (!todayResult && entry.date === today) todayResult = entry;
      const bucket = classifyStatsBucket(gameId, entry);
      if (bucket && Object.prototype.hasOwnProperty.call(counts, bucket)) {
        counts[bucket]++;
        totalDistributed++;
      }
      if (entry.won === true || entry.outcome === 'win') {
        const t = Number(entry.solveTimeSec);
        if (Number.isFinite(t) && t > 0) {
          const sec = Math.round(t);
          if (bestTimeSec === null || sec < bestTimeSec) bestTimeSec = sec;
          totalTimeSec += sec;
          timedWins++;
        }
      }
    });
    const hasPlayedToday = s.lastPlayedDate === today || Boolean(todayResult);
    const todayBucket = todayResult ? classifyStatsBucket(gameId, todayResult) : null;
    const avgTimeSec = timedWins > 0 ? Math.round(totalTimeSec / timedWins) : null;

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
      todayStatus,
      todayBucket,
      totalDistributed,
      lastPuzzleNum: s.lastPuzzleNum ?? null,
      bestTimeSec,
      avgTimeSec,
      timedWins,
      distribution,
    };
  }

  function computeGameStatsData(gameId, storageOpts) {
    const { todayStatus, stats } = new FootyStorage(gameId, storageOpts).getLobbyState();
    return buildGameStatsData(gameId, stats, todayStatus);
  }

  function computeLobbyStatsData(referenceDate) {
    const lang = getLocale();
    let totalPlayed = 0;
    let totalWon = 0;
    let bestGameStreak = 0;
    let playedTodayCount = 0;
    const rawRecords = [];

    const games = GAMES_REGISTRY.map((regEntry) => {
      const { todayStatus, stats } = new FootyStorage(regEntry.id, {
        dailyOnly: true,
      }).getLobbyState();
      rawRecords.push(stats);
      const data = buildGameStatsData(regEntry.id, stats, todayStatus);
      totalPlayed += data.played;
      totalWon += data.won;
      if (data.bestStreak > bestGameStreak) bestGameStreak = data.bestStreak;
      const status = data.todayStatus?.status || 'unplayed';
      if (COMPLETED_STATUSES.has(status)) playedTodayCount++;

      return {
        id: regEntry.id,
        name: statsT(regEntry.nameKey, regEntry.defaultName),
        icon: regEntry.icon || 'sports_soccer',
        color: regEntry.color || '#0ea5e9',
        href: FootyDailyProgress.resolveGameUrl(regEntry, { context: 'hub', lang }),
        status,
        data,
      };
    });

    const winPct =
      totalPlayed > 0 ? Math.min(100, Math.max(0, Math.round((totalWon / totalPlayed) * 100))) : 0;
    const streakMetrics = computeArcadeStreakMetrics(rawRecords, referenceDate);
    const arcadeStreak = streakMetrics.currentArcadeStreak;
    const bestArcadeStreak = streakMetrics.bestArcadeStreak;
    const comebackStatus = streakMetrics.comebackStatus || 'none';
    const recoverableStreak = streakMetrics.recoverableStreak || 0;
    const missedDate = streakMetrics.missedDate || null;
    const isRecoverable = Boolean(streakMetrics.isRecoverable);
    const isRepairAvailable = comebackStatus === 'repair_available' && recoverableStreak > 0;
    const displayArcadeStreak = isRepairAvailable
      ? recoverableStreak
      : arcadeStreak > 0
        ? arcadeStreak
        : recoverableStreak;
    const isStreakAtRisk = Boolean(streakMetrics.isAtRisk) && playedTodayCount === 0;
    const streakRiskTier = isStreakAtRisk ? streakMetrics.riskTier || 'at_risk' : 'none';
    const recordsByGameId = {};
    games.forEach((g, idx) => {
      recordsByGameId[g.id] = rawRecords[idx];
    });
    const comebackCta =
      comebackStatus !== 'none' && (playedTodayCount === 0 || isRepairAvailable)
        ? resolveComebackCtaTarget(comebackStatus, {
            lang,
            referenceDate,
            games,
            recordsByGameId,
          })
        : null;

    const todayDate = _UTC_DATE_RE.test(String(referenceDate || ''))
      ? String(referenceDate)
      : todayStr();

    const activityByDate = {};
    const activitySeen = {};
    const normalizeHistoryOutcome = (entry) => {
      if (entry.won === true || entry.outcome === 'win' || entry.outcome === 'won') return 'won';
      if (entry.outcome === 'partial') return 'partial';
      return 'loss';
    };
    const recordDateActivity = (dateStr, gameId, outcome, isBit) => {
      if (!_UTC_DATE_RE.test(String(dateStr || ''))) return;
      if (!activityByDate[dateStr]) {
        activityByDate[dateStr] = [];
        activitySeen[dateStr] = Object.create(null);
      }
      const existing = activitySeen[dateStr][gameId];
      if (existing) {
        if (existing.isBit && !isBit) {
          existing.item.outcome = outcome;
          existing.isBit = false;
        }
        return;
      }
      const item = { gameId, outcome };
      activityByDate[dateStr].push(item);
      activitySeen[dateStr][gameId] = { item, isBit: Boolean(isBit) };
    };

    games.forEach((g, idx) => {
      const rec = rawRecords[idx];
      const history =
        rec?.history && typeof rec.history === 'object' && !Array.isArray(rec.history)
          ? rec.history
          : null;
      if (history) {
        Object.keys(history).forEach((k) => {
          const entry = history[k];
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
          const isBit = typeof k === 'string' && k.startsWith('bit_');
          recordDateActivity(entry.date, g.id, normalizeHistoryOutcome(entry), isBit);
        });
      }
      if (COMPLETED_STATUSES.has(g.status)) {
        recordDateActivity(todayDate, g.id, g.status, false);
      }
    });

    return {
      totalPlayed,
      totalWon,
      winPct,
      arcadeStreak,
      currentArcadeStreak: arcadeStreak,
      displayArcadeStreak,
      bestArcadeStreak,
      streakFreezes: streakMetrics.freezes,
      maxStreakFreezes: streakMetrics.maxFreezes,
      playedDates: Array.isArray(streakMetrics.playedDates) ? streakMetrics.playedDates : [],
      frozenDates: Array.isArray(streakMetrics.frozenDates) ? streakMetrics.frozenDates : [],
      repairedDates: Array.isArray(streakMetrics.repairedDates) ? streakMetrics.repairedDates : [],
      activityByDate,
      todayDate,
      isStreakAtRisk,
      streakRiskTier,
      comebackStatus,
      recoverableStreak,
      missedDate,
      isRecoverable,
      comebackCta,
      bestGameStreak,
      playedTodayCount,
      totalGames: games.length,
      games,
    };
  }

  const formatTimeUntilNextUtcDay = () => FootyDailyProgress.formatUtcCountdown();
  const statsSvg = (sz, sw, d) => faIconSvg(d, sz, '', '', sw);

  function stopStatsCountdown() {
    if (typeof stopStatsCountdownFn === 'function') {
      try {
        stopStatsCountdownFn();
      } catch (_) {}
      stopStatsCountdownFn = null;
    }
  }

  function closeStatsModal() {
    statsBenchmarkSeq += 1;
    stopStatsCountdown();
    lobbyModalState = null;
    const modal = $id('stats-modal');
    if (!modal) return;
    modal.classList.add('hidden');
    FootyDialog.close(modal);
  }

  function resolveStatsGameId(explicitGameId) {
    if (explicitGameId) return explicitGameId;
    for (const id of [
      getActiveGameMetadata()?.gameId,
      typeof window !== 'undefined' && typeof window.GAME_ID === 'string' && window.GAME_ID,
    ]) {
      if (id && (id === 'lobby' || GAMES_REGISTRY.some((g) => g.id === id))) return id;
    }
    return null;
  }

  function ensureStatsModalContainer() {
    let modal = $id('stats-modal');
    if (!modal) {
      modal = $el('div');
      modal.id = 'stats-modal';
      modal.className = 'fa-dialog-backdrop hidden';
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeStatsModal();
      });
      document.body.appendChild(modal);
    }
    return modal;
  }

  function renderDistributionBarsHtml(data, emptyStateText, idPrefix = 'stats') {
    if (data.totalDistributed === 0) {
      return `<p class="fa-stats-empty" id="${idPrefix}-empty-state">${escapeStatsHtml(emptyStateText)}</p>`;
    }
    return `<div class="fa-stats-bars" id="${idPrefix}-distribution-bars">${data.distribution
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
  }

  const _stPick = (lang, en, es, pt) => (lang === 'pt' ? pt : lang === 'es' ? es : en);

  function renderSpeedRowHtml(data, lang, idPrefix = 'stats') {
    const bestTimeLabel = statsT(
      'stats_best_time',
      _stPick(lang, 'Best Time', 'Mejor Tiempo', 'Melhor Tempo')
    );
    const avgTimeLabel = statsT(
      'stats_avg_time',
      _stPick(lang, 'Avg Time', 'Tiempo Medio', 'Tempo Médio')
    );
    const bestTimeText = data.bestTimeSec ? formatSolveTime(data.bestTimeSec) : '--';
    const avgTimeText = data.avgTimeSec ? formatSolveTime(data.avgTimeSec) : '--';
    const stopwatchIcon = statsSvg(
      16,
      2.2,
      'M12 5a8 8 0 1 0 0 16 8 8 0 0 0 0-16m0 4v4l2.5 1.5M9.5 3h5M12 3v2'
    );
    const extraCls = idPrefix === 'stats-lobby' ? ' fa-lobby-speed-row' : '';
    return (
      `<div class="fa-stats-speed-row${extraCls}" id="${idPrefix}-speed-row" role="group" aria-label="${escapeStatsHtml(bestTimeLabel)} / ${escapeStatsHtml(avgTimeLabel)}">` +
      `<div class="fa-stats-speed-col"><div class="fa-stats-speed-val-wrap"><span class="fa-stats-speed-icon">${stopwatchIcon}</span><span id="${idPrefix}-val-besttime" class="font-headline fa-stats-speed-val is-accent">${escapeStatsHtml(bestTimeText)}</span></div><span class="fa-stats-metric-label">${escapeStatsHtml(bestTimeLabel)}</span></div>` +
      `<div class="fa-stats-speed-col"><span id="${idPrefix}-val-avgtime" class="font-headline fa-stats-speed-val">${escapeStatsHtml(avgTimeText)}</span><span class="fa-stats-metric-label">${escapeStatsHtml(avgTimeLabel)}</span></div>` +
      `</div>`
    );
  }

  function getLobbyStatusMeta(status, lang) {
    if (status === 'won') {
      return {
        label: _stPick(lang, 'Won', 'Ganado', 'Vencido'),
        cls: 'fa-status-badge-won',
      };
    }
    if (status === 'partial') {
      return {
        label: _stPick(lang, 'Partial', 'Parcial', 'Parcial'),
        cls: 'fa-status-badge-partial',
      };
    }
    if (status === 'loss') {
      return {
        label: statsT('stats_missed', 'Missed'),
        cls: 'fa-status-badge-loss',
      };
    }
    if (status === 'in_progress') {
      return {
        label: statsT('pf_in_progress', 'In Progress'),
        cls: 'fa-status-badge-in-progress',
      };
    }
    return {
      label: _stPick(lang, 'Unplayed', 'Sin jugar', 'Não jogado'),
      cls: 'fa-lobby-status-unplayed',
    };
  }

  function renderLobbyDetailHtml(lobbyData, selectedGameId, lang) {
    const backLabel = statsT('all_games', 'All Games');
    const playNowLabel = _stPick(lang, 'Play', 'Jugar', 'Jogar');

    if (!selectedGameId && lobbyData.totalPlayed === 0) {
      const emptyTitle = _stPick(
        lang,
        'No puzzles completed yet',
        'Aún no has completado puzzles',
        'Nenhum desafio concluído ainda'
      );
      const emptyDesc = _stPick(
        lang,
        'Play any daily challenge to track your win rates, streaks, and score distributions.',
        'Juega cualquier reto diario para seguir tus victorias, rachas y puntuaciones.',
        'Jogue qualquer desafio diário para acompanhar vitórias, sequências e pontuações.'
      );
      const startFirstLabel = _stPick(
        lang,
        'Start First Challenge',
        'Jugar Primer Reto',
        'Jogar Primeiro Desafio'
      );
      const firstGame = lobbyData.games[0];
      return (
        `<div class="fa-lobby-stats-empty-panel" id="stats-lobby-empty-state">` +
        `<div class="fa-lobby-stats-empty-icon"><span class="material-symbols-outlined" aria-hidden="true">emoji_events</span></div>` +
        `<h3 id="stats-lobby-detail-title" class="font-headline fa-lobby-stats-empty-title">${escapeStatsHtml(emptyTitle)}</h3>` +
        `<p class="fa-lobby-stats-empty-desc">${escapeStatsHtml(emptyDesc)}</p>` +
        (firstGame
          ? `<a href="${escapeStatsHtml(firstGame.href)}" class="font-headline fa-stats-share-btn fa-lobby-stats-cta" id="stats-lobby-start-btn" data-lobby-cta-game="${escapeStatsHtml(firstGame.id)}" data-lobby-cta-surface="empty_state"><span>${escapeStatsHtml(startFirstLabel)}</span><span aria-hidden="true">→</span></a>`
          : '') +
        `</div>`
      );
    }

    const game =
      lobbyData.games.find((g) => g.id === selectedGameId) ||
      lobbyData.games.find((g) => g.data.played > 0) ||
      lobbyData.games[0];
    if (!game) return '';

    const d = game.data;
    const statusMeta = getLobbyStatusMeta(game.status, lang);
    const todayPrefix = _stPick(lang, 'Today', 'Hoy', 'Hoje');
    const playedLabel = statsT('played', 'Played');
    const winPctLabel = statsT('win_pct', 'Win %');
    const streakLabel = statsT('streak', 'Streak');
    const bestShortLabel = _stPick(lang, 'Best', 'Mejor', 'Melhor');
    const distTitle = statsT(
      d.isClueGame ? 'stats_clue_distribution' : 'stats_score_distribution',
      d.isClueGame ? 'Clue Distribution' : 'Score Distribution'
    );
    const emptyStateText = statsT(
      'stats_empty_state',
      "Complete today's puzzle to see your score distribution."
    );

    let todayDetailText = `${todayPrefix}: ${statusMeta.label}`;
    if (game.status === 'won' && d.todayBucket && d.todayBucket !== 'missed') {
      const suffix = d.isClueGame ? `${d.todayBucket}/5` : d.todayBucket;
      todayDetailText = `${todayPrefix}: ${statusMeta.label} (${suffix})`;
    }

    const playActionHtml =
      game.status === 'unplayed' || game.status === 'in_progress'
        ? `<a href="${escapeStatsHtml(game.href)}" class="fa-lobby-detail-play-btn" data-lobby-cta-game="${escapeStatsHtml(game.id)}" data-lobby-cta-surface="detail">${escapeStatsHtml(playNowLabel)} <span aria-hidden="true">→</span></a>`
        : '';
    const detailNavCls = playActionHtml
      ? 'fa-lobby-detail-nav has-play-action'
      : 'fa-lobby-detail-nav';

    return (
      `<div class="fa-lobby-detail-inner" data-detail-game="${escapeStatsHtml(game.id)}">` +
      `<div class="${detailNavCls}">` +
      `<button id="stats-lobby-back-btn" type="button" class="fa-lobby-back-btn">${statsSvg(15, 2.2, _STATS_ICON_ARROW_BACK)}<span>${escapeStatsHtml(backLabel)}</span></button>` +
      playActionHtml +
      `</div>` +
      `<div class="fa-lobby-detail-head">` +
      `<span class="fa-lobby-game-icon fa-lobby-game-icon--lg" style="--fa-row-color: ${escapeStatsHtml(game.color)}"><span class="material-symbols-outlined" aria-hidden="true">${escapeStatsHtml(game.icon)}</span></span>` +
      `<div class="fa-lobby-detail-titles">` +
      `<h3 id="stats-lobby-detail-title" class="font-headline fa-lobby-detail-title">${escapeStatsHtml(game.name)}</h3>` +
      `<span class="fa-lobby-detail-status ${statusMeta.cls}">${escapeStatsHtml(todayDetailText)}</span>` +
      `</div></div>` +
      `<div class="fa-lobby-mini-grid" role="group" aria-label="${escapeStatsHtml(game.name)}">` +
      `<div class="fa-lobby-mini-card"><span class="font-headline fa-lobby-mini-val">${d.played}</span><span class="fa-lobby-mini-label">${escapeStatsHtml(playedLabel)}</span></div>` +
      `<div class="fa-lobby-mini-card"><span class="font-headline fa-lobby-mini-val">${d.winPct}%</span><span class="fa-lobby-mini-label">${escapeStatsHtml(winPctLabel)}</span></div>` +
      `<div class="fa-lobby-mini-card"><span class="font-headline fa-lobby-mini-val is-streak">${d.streak}</span><span class="fa-lobby-mini-label">${escapeStatsHtml(streakLabel)}</span></div>` +
      `<div class="fa-lobby-mini-card"><span class="font-headline fa-lobby-mini-val is-accent">${d.bestStreak}</span><span class="fa-lobby-mini-label">${escapeStatsHtml(bestShortLabel)}</span></div>` +
      `</div>` +
      renderSpeedRowHtml(d, lang, 'stats-lobby') +
      `<div class="fa-lobby-detail-dist">` +
      `<h4 class="fa-stats-dist-title">${escapeStatsHtml(distTitle)}</h4>` +
      renderDistributionBarsHtml(d, emptyStateText, 'stats-lobby') +
      `</div></div>`
    );
  }

  function renderTrophyShelfHtml(shelf) {
    const unlockedLabel = statsT('m_un', 'UNLOCKED');
    const shareLabel = statsT('share', 'Share');
    const shareAriaPrefix = statsT('m_sb', 'Share Badge');

    const cardsHtml = shelf.shelfCards
      .map((badge) => {
        const iconHtml = getMilestoneIconSvg(badge.icon, 22);
        const accentCls = badge.accent === 'amber' ? ' is-amber' : ' is-green';
        if (badge.unlocked) {
          const subText =
            badge.category === 'sweep' || badge.category === 'explorer'
              ? badge.criteria
              : badge.earnedLabel;
          return (
            `<article class="fa-trophy-card is-unlocked${accentCls}" data-badge-id="${escapeStatsHtml(badge.id)}">` +
            `<div class="fa-trophy-card-top">` +
            `<div class="fa-trophy-emblem${accentCls}">${iconHtml}</div>` +
            `<div class="fa-trophy-copy">` +
            `<h3 class="font-headline fa-trophy-title">${escapeStatsHtml(badge.title)}</h3>` +
            `<p class="fa-trophy-sub">${escapeStatsHtml(subText)}</p>` +
            `</div></div>` +
            `<div class="fa-trophy-card-foot">` +
            `<span class="fa-trophy-status${accentCls}">${escapeStatsHtml(unlockedLabel)}</span>` +
            `<button type="button" class="fa-trophy-share-btn" data-share-badge="${escapeStatsHtml(badge.id)}" aria-label="${escapeStatsHtml(`${shareAriaPrefix}: ${badge.title}`)}">${escapeStatsHtml(shareLabel)}</button>` +
            `</div></article>`
          );
        }
        return (
          `<article class="fa-trophy-card is-locked" data-badge-id="${escapeStatsHtml(badge.id)}">` +
          `<div class="fa-trophy-card-top">` +
          `<div class="fa-trophy-emblem is-locked">${iconHtml}</div>` +
          `<div class="fa-trophy-copy">` +
          `<h3 class="font-headline fa-trophy-title">${escapeStatsHtml(badge.title)}</h3>` +
          `<p class="fa-trophy-progress-text">${escapeStatsHtml(badge.progressLabel)}</p>` +
          `</div></div>` +
          `<div class="fa-trophy-card-foot is-progress">` +
          `<div class="fa-trophy-progress-track" role="progressbar" aria-label="${escapeStatsHtml(badge.title)}" aria-valuemin="0" aria-valuemax="${badge.target}" aria-valuenow="${badge.current}">` +
          `<div class="fa-trophy-progress-fill" style="width: ${badge.percent}%;"></div>` +
          `</div></div></article>`
        );
      })
      .join('');

    return `<div class="fa-trophy-grid" id="stats-trophy-grid">${cardsHtml}</div>`;
  }

  function getCalendarMonthBounds(lobbyData) {
    const todayDate = _UTC_DATE_RE.test(String(lobbyData?.todayDate || ''))
      ? String(lobbyData.todayDate)
      : todayStr();
    const tm = _UTC_DATE_RE.exec(todayDate);
    const maxYear = tm ? Number(tm[1]) : new Date().getUTCFullYear();
    const maxMonth = tm ? Number(tm[2]) - 1 : new Date().getUTCMonth();
    const maxTotal = maxYear * 12 + maxMonth;
    const twelveBackTotal = maxTotal - 12;

    let earliestDate = null;
    for (const list of [lobbyData?.playedDates, lobbyData?.frozenDates, lobbyData?.repairedDates]) {
      if (!Array.isArray(list)) continue;
      for (const d of list) {
        if (_UTC_DATE_RE.test(String(d || '')) && (!earliestDate || d < earliestDate)) {
          earliestDate = d;
        }
      }
    }
    let minTotal = twelveBackTotal;
    if (earliestDate) {
      const em = _UTC_DATE_RE.exec(earliestDate);
      if (em) {
        const earliestTotal = Number(em[1]) * 12 + (Number(em[2]) - 1);
        minTotal = Math.min(earliestTotal, twelveBackTotal);
      }
    }
    return { todayDate, maxYear, maxMonth, maxTotal, minTotal };
  }

  function getCalendarDateState(lobbyData, dateStr, todayDate) {
    if (dateStr > todayDate) return 'future';
    if (Array.isArray(lobbyData?.repairedDates) && lobbyData.repairedDates.includes(dateStr)) {
      return 'repaired';
    }
    if (Array.isArray(lobbyData?.playedDates) && lobbyData.playedDates.includes(dateStr)) {
      return 'played';
    }
    if (Array.isArray(lobbyData?.frozenDates) && lobbyData.frozenDates.includes(dateStr)) {
      return 'frozen';
    }
    return 'missed';
  }

  function renderCalendarDayDetailHtml(lobbyData, dateStr, lang) {
    if (!dateStr || !_UTC_DATE_RE.test(String(dateStr))) return '';
    const bounds = getCalendarMonthBounds(lobbyData);
    const daysAgo = utcDayDiff(dateStr, bounds.todayDate);
    if (daysAgo === null || daysAgo < 0) return '';

    const state = getCalendarDateState(lobbyData, dateStr, bounds.todayDate);
    const isToday = daysAgo === 0;
    const inArchiveWindow = daysAgo <= PUZZLE_ARCHIVE_RETENTION_DAYS;
    const intlLocale = lang === 'es' ? 'es' : lang === 'pt' ? 'pt-BR' : 'en-US';
    const dm = _UTC_DATE_RE.exec(dateStr);
    let fullDateText = dateStr;
    if (dm) {
      try {
        fullDateText = new Intl.DateTimeFormat(intlLocale, {
          month: 'long',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'UTC',
        }).format(new Date(Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]))));
      } catch (_) {}
    }

    const statusLabels = {
      played: statsT('stats_cal_played', 'Played'),
      frozen: statsT('stats_cal_frozen', 'Frozen'),
      repaired: statsT('stats_cal_repaired', 'Repaired'),
      missed: statsT('stats_cal_missed', 'Missed'),
    };
    const todayLabel = statsT('stats_cal_today', 'Today');
    const badgeText = isToday ? `${todayLabel} · ${statusLabels[state]}` : statusLabels[state];

    const gamesById = Object.create(null);
    (Array.isArray(lobbyData?.games) ? lobbyData.games : []).forEach((g) => {
      gamesById[g.id] = g;
    });
    const resolveGameName = (id) => {
      if (gamesById[id]?.name) return gamesById[id].name;
      const reg = GAMES_REGISTRY.find((g) => g.id === id);
      return reg ? statsT(reg.nameKey, reg.defaultName) : id;
    };

    const entries = Array.isArray(lobbyData?.activityByDate?.[dateStr])
      ? lobbyData.activityByDate[dateStr]
      : [];
    const playedIds = new Set(entries.map((e) => e.gameId));

    let bodyHtml;
    if (entries.length > 0) {
      const heading = statsT(
        'stats_cal_detail_played_heading',
        _stPick(lang, 'Played on this day', 'Jugado este día', 'Jogado neste dia')
      );
      const chipsHtml = entries
        .map((entry) => {
          const meta = getLobbyStatusMeta(entry.outcome, lang);
          return (
            `<span class="fa-cal-detail-chip" data-cal-entry-game="${escapeStatsHtml(entry.gameId)}">` +
            `<span class="fa-cal-detail-chip-name">${escapeStatsHtml(resolveGameName(entry.gameId))}</span>` +
            `<span class="fa-cal-detail-chip-outcome ${meta.cls}">${escapeStatsHtml(meta.label)}</span>` +
            `</span>`
          );
        })
        .join('');
      bodyHtml =
        `<p class="fa-cal-detail-subheading">${escapeStatsHtml(heading)}</p>` +
        `<div class="fa-cal-detail-games">${chipsHtml}</div>`;
    } else {
      const noteText =
        daysAgo === 1 && lobbyData?.comebackStatus === 'repair_available'
          ? statsT(
              'stats_cal_detail_repair_note',
              _stPick(
                lang,
                'Complete 1 yesterday archive puzzle to restore your streak.',
                'Completa 1 puzzle del archivo de ayer para restaurar tu racha.',
                'Complete 1 desafio do arquivo de ontem para restaurar sua sequência.'
              )
            )
          : state === 'frozen'
            ? statsT(
                'stats_cal_detail_frozen_note',
                _stPick(
                  lang,
                  'A Streak Freeze protected your streak on this date.',
                  'Un Escudo de Racha protegió tu racha en esta fecha.',
                  'Um Escudo de Sequência protegeu sua sequência nesta data.'
                )
              )
            : state === 'repaired'
              ? statsT(
                  'stats_cal_detail_repaired_note',
                  _stPick(
                    lang,
                    'You repaired your streak on this date.',
                    'Reparaste tu racha en esta fecha.',
                    'Você reparou sua sequência nesta data.'
                  )
                )
              : statsT(
                  'stats_cal_detail_no_games',
                  _stPick(
                    lang,
                    'No daily puzzles completed on this date.',
                    'No completaste retos diarios en esta fecha.',
                    'Nenhum desafio diário concluído nesta data.'
                  )
                );
      bodyHtml = `<p class="fa-cal-detail-summary">${escapeStatsHtml(noteText)}</p>`;
    }

    const prefix = `${getLocalePrefix(lang)}/games/`;
    const actions = [];
    let repairGameId = null;

    if (daysAgo === 1 && lobbyData?.comebackStatus === 'repair_available') {
      const repairTarget =
        lobbyData.comebackCta?.kind === 'repair'
          ? lobbyData.comebackCta
          : resolveComebackCtaTarget('repair_available', {
              lang,
              referenceDate: bounds.todayDate,
              games: lobbyData.games,
            });
      if (repairTarget?.gameId && repairTarget?.href) {
        repairGameId = repairTarget.gameId;
        const repairLabel = statsT(
          'stats_cal_detail_repair_cta',
          _stPick(
            lang,
            "Repair Yesterday's Streak",
            'Reparar Racha de Ayer',
            'Reparar Sequência de Ontem'
          )
        );
        actions.push(
          `<a id="stats-cal-repair-cta" href="${escapeStatsHtml(repairTarget.href)}" class="fa-cal-detail-cta is-repair" data-cal-launch="repair" data-cal-launch-game="${escapeStatsHtml(repairTarget.gameId)}" data-cal-launch-date="${dateStr}">` +
            `<span aria-hidden="true">🛠️</span><span>${escapeStatsHtml(repairLabel)}</span></a>`
        );
      }
    }

    let archiveTargetGameId = repairGameId || null;
    if (isToday) {
      const playTodayLabel = statsT(
        'stats_cal_detail_play_today',
        _stPick(lang, 'Play Today', 'Jugar Hoy', 'Jogar Hoje')
      );
      const unplayedToday = (Array.isArray(lobbyData?.games) ? lobbyData.games : [])
        .filter((g) => !playedIds.has(g.id))
        .slice(0, 3);
      unplayedToday.forEach((g) => {
        if (!archiveTargetGameId) archiveTargetGameId = g.id;
        actions.push(
          `<a href="${escapeStatsHtml(g.href)}" class="fa-cal-detail-cta" data-cal-launch="daily" data-cal-launch-game="${escapeStatsHtml(g.id)}" data-cal-launch-date="${dateStr}" aria-label="${escapeStatsHtml(`${playTodayLabel}: ${g.name}`)}">` +
            `<span>${escapeStatsHtml(g.name)}</span><span aria-hidden="true">→</span></a>`
        );
      });
    } else if (inArchiveWindow) {
      const playArchiveLabel = statsT(
        'stats_cal_detail_play_archive',
        _stPick(lang, 'Play Archive', 'Jugar Archivo', 'Jogar Arquivo')
      );
      const maxLinks = repairGameId ? 2 : 3;
      let added = 0;
      for (const reg of GAMES_REGISTRY) {
        if (added >= maxLinks) break;
        if (playedIds.has(reg.id) || reg.id === repairGameId) continue;
        const puzzleNum = getGamePuzzleNum(reg, dateStr);
        if (!puzzleNum || puzzleNum < 1) continue;
        if (!archiveTargetGameId) archiveTargetGameId = reg.id;
        const gameName = resolveGameName(reg.id);
        const href = `${prefix}${reg.id}_p${puzzleNum}.html`;
        actions.push(
          `<a href="${escapeStatsHtml(href)}" class="fa-cal-detail-cta" data-cal-launch="archive" data-cal-launch-game="${escapeStatsHtml(reg.id)}" data-cal-launch-date="${dateStr}" data-cal-launch-pnum="${puzzleNum}" aria-label="${escapeStatsHtml(`${playArchiveLabel}: ${gameName} #${puzzleNum}`)}">` +
            `<span>${escapeStatsHtml(gameName)} #${puzzleNum}</span><span aria-hidden="true">→</span></a>`
        );
        added++;
      }
    }

    if (
      inArchiveWindow &&
      typeof window !== 'undefined' &&
      typeof window.FootyUI?.openArchiveBrowser === 'function'
    ) {
      const browseLabel = statsT(
        'stats_cal_detail_browse_archive',
        _stPick(lang, 'Open 90-Day Archive', 'Abrir Archivo de 90 días', 'Abrir Arquivo de 90 dias')
      );
      const fallbackGameId =
        archiveTargetGameId ||
        GAMES_REGISTRY.find((g) => getGamePuzzleNum(g, dateStr) >= 1)?.id ||
        'top_transfers';
      actions.push(
        `<button type="button" id="stats-cal-browse-archive-btn" class="fa-cal-detail-archive-btn" data-cal-archive-date="${dateStr}" data-cal-archive-game="${escapeStatsHtml(fallbackGameId)}">${escapeStatsHtml(browseLabel)}</button>`
      );
    }

    const actionsHtml = actions.length
      ? `<div class="fa-cal-detail-actions">${actions.join('')}</div>`
      : '';

    return (
      `<div class="fa-cal-detail-card" data-cal-detail-date="${dateStr}" data-cal-detail-state="${state}">` +
      `<div class="fa-cal-detail-header">` +
      `<h4 class="font-headline fa-cal-detail-date">${escapeStatsHtml(fullDateText)}</h4>` +
      `<span class="fa-cal-detail-badge is-${state}">${escapeStatsHtml(badgeText)}</span>` +
      `</div>` +
      bodyHtml +
      actionsHtml +
      `</div>`
    );
  }

  function renderStreakCalendarHtml(lobbyData, year, monthIndex, lang, selectedDate = null) {
    const bounds = getCalendarMonthBounds(lobbyData);
    const rawTotal = year * 12 + monthIndex;
    const currentTotal = Math.max(bounds.minTotal, Math.min(bounds.maxTotal, rawTotal));
    const viewYear = Math.floor(currentTotal / 12);
    const viewMonth = currentTotal - viewYear * 12;
    const canPrev = currentTotal > bounds.minTotal;
    const canNext = currentTotal < bounds.maxTotal;
    const intlLocale = lang === 'es' ? 'es' : lang === 'pt' ? 'pt-BR' : 'en-US';

    const prevAria = statsT('stats_cal_prev', 'Previous month');
    const nextAria = statsT('stats_cal_next', 'Next month');
    const statusLabels = {
      played: statsT('stats_cal_played', 'Played'),
      frozen: statsT('stats_cal_frozen', 'Frozen'),
      repaired: statsT('stats_cal_repaired', 'Repaired'),
      missed: statsT('stats_cal_missed', 'Missed'),
      future: statsT('stats_cal_future', 'Upcoming'),
    };
    const todayLabel = statsT('stats_cal_today', 'Today');
    const emptyMonthLabel = statsT(
      'stats_cal_empty',
      'No streak activity recorded this month yet.'
    );

    let monthTitle = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
    try {
      monthTitle = new Intl.DateTimeFormat(intlLocale, {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(Date.UTC(viewYear, viewMonth, 1)));
    } catch (_) {}

    let weekdayFmt = null;
    let fullDateFmt = null;
    try {
      weekdayFmt = new Intl.DateTimeFormat(intlLocale, { weekday: 'short', timeZone: 'UTC' });
      fullDateFmt = new Intl.DateTimeFormat(intlLocale, {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      });
    } catch (_) {}

    const fallbackWeekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const weekdaysHtml = Array.from({ length: 7 }, (_, i) => {
      const rawLabel = weekdayFmt
        ? weekdayFmt.format(new Date(Date.UTC(2024, 0, 1 + i))).replace(/\.$/, '')
        : fallbackWeekdays[i];
      return `<th scope="col" class="fa-cal-weekday">${escapeStatsHtml(rawLabel)}</th>`;
    }).join('');

    const playedSet = new Set(Array.isArray(lobbyData?.playedDates) ? lobbyData.playedDates : []);
    const frozenSet = new Set(Array.isArray(lobbyData?.frozenDates) ? lobbyData.frozenDates : []);
    const repairedSet = new Set(
      Array.isArray(lobbyData?.repairedDates) ? lobbyData.repairedDates : []
    );

    const firstDow = (new Date(Date.UTC(viewYear, viewMonth, 1)).getUTCDay() + 6) % 7;
    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
    const mm = String(viewMonth + 1).padStart(2, '0');

    let playedCount = 0;
    let frozenCount = 0;
    let repairedCount = 0;
    const cells = [];

    for (let i = 0; i < firstDow; i++) {
      cells.push('<td class="fa-cal-pad" aria-hidden="true"></td>');
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const dd = String(day).padStart(2, '0');
      const dateStr = `${viewYear}-${mm}-${dd}`;
      const isToday = dateStr === bounds.todayDate;
      let state;
      if (dateStr > bounds.todayDate) {
        state = 'future';
      } else if (repairedSet.has(dateStr)) {
        state = 'repaired';
        repairedCount++;
      } else if (playedSet.has(dateStr)) {
        state = 'played';
        playedCount++;
      } else if (frozenSet.has(dateStr)) {
        state = 'frozen';
        frozenCount++;
      } else {
        state = 'missed';
      }

      const fullDateText = fullDateFmt
        ? fullDateFmt.format(new Date(Date.UTC(viewYear, viewMonth, day)))
        : dateStr;
      const statusText = statusLabels[state];
      const ariaLabel = isToday
        ? `${fullDateText}, ${todayLabel}, ${statusText}`
        : `${fullDateText}, ${statusText}`;
      const iconHtml =
        state === 'repaired'
          ? `<span class="fa-cal-cell-icon" aria-hidden="true">${statsSvg(10, 2.4, _STATS_ICON_WRENCH)}</span>`
          : state === 'frozen'
            ? `<span class="fa-cal-cell-icon" aria-hidden="true">${statsSvg(10, 2.4, _STATS_ICON_SNOWFLAKE)}</span>`
            : '';

      const daysAgo = utcDayDiff(dateStr, bounds.todayDate);
      const inArchiveWindow =
        daysAgo !== null && daysAgo >= 0 && daysAgo <= PUZZLE_ARCHIVE_RETENTION_DAYS;
      const hasRecordedActivity =
        state === 'played' ||
        state === 'repaired' ||
        state === 'frozen' ||
        Boolean(lobbyData?.activityByDate?.[dateStr]?.length);
      const isInteractive = state !== 'future' && (inArchiveWindow || hasRecordedActivity);
      const isSelected = isInteractive && selectedDate === dateStr;

      if (isInteractive) {
        cells.push(
          `<td class="fa-cal-td" data-cal-date="${dateStr}" data-cal-state="${state}"${isToday ? ' data-cal-today="true"' : ''}>` +
            `<button type="button" class="fa-cal-cell is-${state}${isToday ? ' is-today' : ''}${isSelected ? ' is-selected' : ''} is-interactive" data-cal-date="${dateStr}" data-cal-state="${state}" aria-pressed="${isSelected ? 'true' : 'false'}" aria-label="${escapeStatsHtml(ariaLabel)}" title="${escapeStatsHtml(ariaLabel)}">` +
            `<span class="fa-cal-day-num" aria-hidden="true">${day}</span>${iconHtml}</button></td>`
        );
      } else {
        cells.push(
          `<td class="fa-cal-td" data-cal-date="${dateStr}" data-cal-state="${state}"${isToday ? ' data-cal-today="true"' : ''} aria-label="${escapeStatsHtml(ariaLabel)}" title="${escapeStatsHtml(ariaLabel)}">` +
            `<div class="fa-cal-cell is-${state}${isToday ? ' is-today' : ''}">` +
            `<span class="fa-cal-day-num" aria-hidden="true">${day}</span>${iconHtml}</div></td>`
        );
      }
    }

    const trailingPads = (7 - (cells.length % 7)) % 7;
    for (let i = 0; i < trailingPads; i++) {
      cells.push('<td class="fa-cal-pad" aria-hidden="true"></td>');
    }

    const rowsHtml = [];
    for (let i = 0; i < cells.length; i += 7) {
      rowsHtml.push(`<tr>${cells.slice(i, i + 7).join('')}</tr>`);
    }

    const hasMonthActivity = playedCount > 0 || frozenCount > 0 || repairedCount > 0;
    const emptyHtml = !hasMonthActivity
      ? `<p id="stats-cal-empty" class="fa-cal-empty">${escapeStatsHtml(emptyMonthLabel)}</p>`
      : '';
    const detailHtml = selectedDate
      ? renderCalendarDayDetailHtml(lobbyData, selectedDate, lang)
      : '';

    return (
      `<div class="fa-cal-header">` +
      `<div class="fa-cal-nav">` +
      `<button id="stats-cal-prev" type="button" class="fa-cal-nav-btn" aria-label="${escapeStatsHtml(prevAria)}"${canPrev ? '' : ' disabled'}>${statsSvg(16, 2.2, _STATS_ICON_CHEVRON_LEFT)}</button>` +
      `<h3 id="stats-cal-month-title" class="font-headline fa-cal-month-title" data-cal-year="${viewYear}" data-cal-month="${viewMonth}">${escapeStatsHtml(monthTitle)}</h3>` +
      `<button id="stats-cal-next" type="button" class="fa-cal-nav-btn" aria-label="${escapeStatsHtml(nextAria)}"${canNext ? '' : ' disabled'}>${statsSvg(16, 2.2, _STATS_ICON_CHEVRON_RIGHT)}</button>` +
      `</div>` +
      `<div class="fa-cal-summary" id="stats-cal-summary">` +
      `<span class="fa-cal-sum-item is-played">${playedCount} ${escapeStatsHtml(statusLabels.played)}</span>` +
      `<span class="fa-cal-sum-dot" aria-hidden="true">·</span>` +
      `<span class="fa-cal-sum-item is-frozen">${frozenCount} ${escapeStatsHtml(statusLabels.frozen)}</span>` +
      `<span class="fa-cal-sum-dot" aria-hidden="true">·</span>` +
      `<span class="fa-cal-sum-item is-repaired">${repairedCount} ${escapeStatsHtml(statusLabels.repaired)}</span>` +
      `</div></div>` +
      `<div class="fa-cal-grid-wrap">` +
      `<table class="fa-cal-table" id="stats-cal-grid" aria-labelledby="stats-cal-month-title">` +
      `<thead><tr>${weekdaysHtml}</tr></thead>` +
      `<tbody>${rowsHtml.join('')}</tbody>` +
      `</table>` +
      emptyHtml +
      `<div id="stats-cal-day-detail" class="fa-cal-day-detail${detailHtml ? '' : ' is-empty'}" role="region" aria-label="${escapeStatsHtml(statsT('stats_cal_aria', 'Monthly Streak Calendar'))}">${detailHtml}</div>` +
      `</div>` +
      `<div class="fa-cal-legend" aria-label="${escapeStatsHtml(statsT('stats_cal_aria', 'Monthly Streak Calendar'))}">` +
      `<span class="fa-cal-legend-item"><span class="fa-cal-swatch is-played" aria-hidden="true"></span><span>${escapeStatsHtml(statusLabels.played)}</span></span>` +
      `<span class="fa-cal-legend-item"><span class="fa-cal-swatch is-frozen" aria-hidden="true">${statsSvg(9, 2.4, _STATS_ICON_SNOWFLAKE)}</span><span>${escapeStatsHtml(statusLabels.frozen)}</span></span>` +
      `<span class="fa-cal-legend-item"><span class="fa-cal-swatch is-repaired" aria-hidden="true">${statsSvg(9, 2.4, _STATS_ICON_WRENCH)}</span><span>${escapeStatsHtml(statusLabels.repaired)}</span></span>` +
      `<span class="fa-cal-legend-item"><span class="fa-cal-swatch is-missed" aria-hidden="true"></span><span>${escapeStatsHtml(statusLabels.missed)}</span></span>` +
      `<span class="fa-cal-legend-item"><span class="fa-cal-swatch is-played is-today" aria-hidden="true"></span><span>${escapeStatsHtml(todayLabel)}</span></span>` +
      `</div>`
    );
  }

  function openLobbyStatsModal(triggerEl, opts = {}) {
    const lang = getLocale();
    const lobbyData = computeLobbyStatsData(opts?.referenceDate);
    const trophyData = getTrophyShelfData({ lang });
    const chipVal = document.querySelector?.('#fa-hub-badges-chip .fa-badges-chip-count');
    if (chipVal) {
      chipVal.textContent = statsT('m_ch', `${trophyData.unlockedCount} Badges`, {
        count: trophyData.unlockedCount,
      });
    }
    const initialView =
      opts?.view === 'trophies' ? 'trophies' : opts?.view === 'calendar' ? 'calendar' : 'overview';
    const calBounds = getCalendarMonthBounds(lobbyData);
    const defaultSelectedId =
      lobbyData.totalPlayed > 0
        ? (lobbyData.games.find((g) => g.data.played > 0) || lobbyData.games[0])?.id || null
        : null;

    lobbyModalState = {
      lobbyData,
      trophyData,
      activeView: initialView,
      calendarYear: calBounds.maxYear,
      calendarMonth: calBounds.maxMonth,
      selectedCalDate: null,
      selectedGameId: defaultSelectedId,
      isDrillDown: false,
      lang,
    };

    const title = _stPick(lang, 'Arcade Statistics', 'Estadísticas Arcade', 'Estatísticas Arcade');
    const activeModeCount = getActiveDailyGameCount();
    const subtitle = _stPick(
      lang,
      `All ${activeModeCount} Daily Modes`,
      `Los ${activeModeCount} Modos Diarios`,
      `Todos os ${activeModeCount} Modos Diários`
    );
    const closeAria = statsT('stats_close_aria', 'Close statistics');
    const closeText = statsT('pwa_close_label', 'Close');
    const playedLabel = statsT('played', 'Played');
    const winPctLabel = statsT('win_pct', 'Win %');
    const streakLabel = statsT('streak', 'Streak');
    const arcadeStreakLabel = statsT('played_streak', 'Played Streak');
    const bestArcadeStreakLabel = statsT('best_played_streak', 'Best Played Streak');
    const bestGameStreakLabel = statsT('best_win_streak', 'Best Win Streak');
    const backupBtnLabel = statsT('stats_backup_btn', 'Backup / Restore');
    const detailFallbackLabel = statsT('stats_title', 'Game statistics');
    const playedShort = _stPick(lang, 'played', 'jug.', 'jog.');
    const bestShort = _stPick(lang, 'Best', 'Mejor', 'Melhor');
    const playNowLabel = _stPick(lang, 'Play', 'Jugar', 'Jogar');
    const nextPuzzleLabel = statsT('next_puzzle_in', 'Next puzzle in');

    const comebackStatus = lobbyData.comebackStatus || 'none';
    const isRepairComeback = comebackStatus === 'repair_available';
    const isFrostComeback = comebackStatus === 'freeze_ready' || comebackStatus === 'frozen_grace';
    const displayedArcadeStreak =
      isRepairComeback && lobbyData.recoverableStreak > 0
        ? lobbyData.recoverableStreak
        : lobbyData.displayArcadeStreak;
    const isComebackActive =
      comebackStatus !== 'none' &&
      (lobbyData.playedTodayCount === 0 || isRepairComeback) &&
      displayedArcadeStreak > 0;

    const comebackTagText = isRepairComeback
      ? statsT('streak_tag_repairable', 'Repairable')
      : comebackStatus === 'freeze_ready'
        ? statsT('streak_tag_freeze_ready', 'Freeze Ready')
        : comebackStatus === 'frozen_grace'
          ? statsT('streak_tag_frozen_grace', 'Protected')
          : '';
    const comebackTagHtml =
      isComebackActive && comebackTagText
        ? `<span class="fa-stats-comeback-tag fa-stats-comeback-tag--${isRepairComeback ? 'repair' : 'frost'}" id="stats-val-comeback-tag" data-comeback-status="${escapeStatsHtml(comebackStatus)}">${escapeStatsHtml(comebackTagText)}</span>`
        : '';

    const freezeBadgeHtml =
      lobbyData.streakFreezes > 0
        ? `<span class="fa-stats-freeze-pill" id="stats-val-freezes" title="${escapeStatsHtml(
            _stPick(
              lang,
              'Streak Freezes available',
              'Escudos de Racha disponibles',
              'Escudos de Sequência disponíveis'
            )
          )}">❄️ ${lobbyData.streakFreezes}/${lobbyData.maxStreakFreezes}</span>`
        : '';
    const streakMetricExtras = comebackTagHtml + freezeBadgeHtml;
    const streakValCls = isRepairComeback
      ? ' is-comeback-repair'
      : isFrostComeback
        ? ' is-comeback-frost'
        : '';

    const summaryHtml = [
      ['played', lobbyData.totalPlayed, playedLabel, '', ''],
      ['winpct', `${lobbyData.winPct}%`, winPctLabel, '', ''],
      ['arcadestreak', displayedArcadeStreak, arcadeStreakLabel, streakValCls, streakMetricExtras],
      ['bestarcadestreak', lobbyData.bestArcadeStreak, bestArcadeStreakLabel, ' is-accent', ''],
      ['bestgamestreak', lobbyData.bestGameStreak, bestGameStreakLabel, ' is-accent', ''],
    ]
      .map(
        ([k, v, lbl, x, extra]) =>
          `<div class="fa-stats-metric${x === ' is-accent' ? ' is-accent-col' : ''}"><span id="stats-val-${k}" class="font-headline fa-stats-metric-val${x}">${v}</span><span class="fa-stats-metric-label">${escapeStatsHtml(lbl)}</span>${extra}</div>`
      )
      .join('');

    const riskTier =
      lobbyData.streakRiskTier ||
      (lobbyData.isStreakAtRisk
        ? lobbyData.arcadeStreak >= 2
          ? 'at_risk'
          : 'day1_nudge'
        : 'none');
    const isDay1Nudge = !isComebackActive && riskTier === 'day1_nudge';
    const showBanner =
      (isComebackActive || lobbyData.isStreakAtRisk) && !isStreakRiskDismissedToday();
    const bannerVariant = isComebackActive ? comebackStatus : riskTier;
    const bannerStreak = isComebackActive ? displayedArcadeStreak : lobbyData.arcadeStreak;
    const bannerFreezes = Number.isFinite(lobbyData.streakFreezes) ? lobbyData.streakFreezes : 0;
    const resetInfo = showBanner ? formatLocalUtcResetTime({ lang }) : null;
    let riskBannerHtml = '';
    if (showBanner) {
      const todayKey = todayStr();
      const bannerViewKey = 'fa_streak_risk_banner_viewed_stats_modal';
      let alreadyViewedToday = false;
      try {
        if (typeof sessionStorage !== 'undefined') {
          alreadyViewedToday = sessionStorage.getItem(bannerViewKey) === todayKey;
          if (!alreadyViewedToday) sessionStorage.setItem(bannerViewKey, todayKey);
        }
      } catch (_) {}
      if (!alreadyViewedToday) {
        trackEvent('streak_risk_banner_view', {
          surface: 'stats_modal',
          reason: bannerVariant,
          arcade_streak: bannerStreak,
          streak_freezes_remaining: bannerFreezes,
          date_key: todayKey,
        });
      }
      const dismissAria = statsT('streak_risk_dismiss_aria', 'Dismiss streak alert');
      if (isComebackActive) {
        const count = displayedArcadeStreak;
        const variantCls = isRepairComeback
          ? 'fa-streak-risk-banner--repair'
          : 'fa-streak-risk-banner--frost';
        const iconText = isRepairComeback ? '🛠️' : '❄️';
        const bannerTitle = isRepairComeback
          ? statsTPlural(
              'streak_comeback_repair_title',
              count,
              { count },
              `Your ${count}-day Played Streak can be repaired!`
            )
          : statsTPlural(
              'streak_comeback_freeze_title',
              count,
              { count },
              `Your ${count}-day Played Streak is protected!`
            );
        const bannerDesc = isRepairComeback
          ? statsT(
              'streak_comeback_repair_desc',
              { resetTime: resetInfo.label },
              `Complete 1 yesterday archive puzzle before ${resetInfo.label} to restore your streak.`
            )
          : comebackStatus === 'frozen_grace'
            ? statsT(
                'streak_comeback_frozen_desc',
                { resetTime: resetInfo.label },
                `Yesterday is covered by a Streak Freeze. Complete 1 game today before ${resetInfo.label} to extend your streak.`
              )
            : statsT(
                'streak_comeback_freeze_desc',
                { resetTime: resetInfo.label },
                `Play 1 game today before ${resetInfo.label} to apply your Streak Freeze and keep it alive.`
              );
        const ctaLabel = isRepairComeback
          ? statsT('streak_comeback_repair_cta', "Repair Yesterday's Puzzle")
          : statsT('streak_comeback_play_cta', 'Play Today to Save');
        const ctaGameId = lobbyData.comebackCta?.gameId || 'top_transfers';
        const ctaHref =
          lobbyData.comebackCta?.href || `${getLocalePrefix(lang)}/games/top_transfers.html`;
        const ctaCls = isRepairComeback
          ? 'fa-streak-risk-cta fa-streak-risk-cta--repair'
          : 'fa-streak-risk-cta fa-streak-risk-cta--frost';

        riskBannerHtml =
          `<div id="stats-streak-risk-banner" class="fa-streak-risk-banner fa-streak-risk-banner--stats fa-streak-risk-banner--comeback ${variantCls}" data-comeback-status="${escapeStatsHtml(comebackStatus)}" role="status">` +
          `<div class="fa-streak-risk-header">` +
          `<div class="fa-streak-risk-copy"><strong class="fa-streak-risk-title"><span aria-hidden="true">${iconText}</span> ${escapeStatsHtml(bannerTitle)}</strong>` +
          `<span class="fa-streak-risk-desc">${escapeStatsHtml(bannerDesc)}</span></div>` +
          `<button type="button" id="stats-streak-risk-dismiss-btn" class="fa-streak-risk-dismiss" aria-label="${escapeStatsHtml(dismissAria)}">${statsSvg(16, 2.2, ICON_CLOSE)}</button>` +
          `</div>` +
          `<div class="fa-streak-risk-cta-row"><a id="stats-streak-comeback-cta" href="${escapeStatsHtml(ctaHref)}" class="${ctaCls}" data-comeback-action="${escapeStatsHtml(lobbyData.comebackCta?.kind || '')}" data-lobby-cta-game="${escapeStatsHtml(ctaGameId)}" data-lobby-cta-surface="streak_comeback_banner" data-banner-variant="${escapeStatsHtml(bannerVariant)}">${escapeStatsHtml(ctaLabel)}</a></div>` +
          `</div>`;
      } else {
        const riskIcon = isDay1Nudge ? '✨' : '🔥';
        const riskTitle = isDay1Nudge
          ? statsT('streak_day1_nudge_title', 'Make it a 2-day streak today!')
          : statsTPlural(
              'streak_risk_title',
              lobbyData.arcadeStreak,
              { count: lobbyData.arcadeStreak },
              `Your ${lobbyData.arcadeStreak}-day Played Streak is at risk!`
            );
        const riskDesc = isDay1Nudge
          ? statsT(
              'streak_day1_nudge_desc',
              { resetTime: resetInfo.label },
              `You started a 1-day streak yesterday. Complete 1 game before ${resetInfo.label} to reach Day 2.`
            )
          : statsT(
              'streak_risk_desc',
              { resetTime: resetInfo.label },
              `Complete 1 game today before ${resetInfo.label}.`
            );
        const riskFreezeNote =
          lobbyData.streakFreezes > 0
            ? ` · ❄️ ${statsT(
                'streak_risk_freeze_note',
                { count: lobbyData.streakFreezes },
                `${lobbyData.streakFreezes} freeze${lobbyData.streakFreezes > 1 ? 's' : ''} ready`
              )}`
            : '';
        const nextRiskGame =
          lobbyData.games.find((g) => g.status === 'unplayed') ||
          lobbyData.games.find((g) => g.status === 'in_progress') ||
          null;
        const playCtaLabel = nextRiskGame?.name
          ? statsT('streak_risk_play_cta', { game: nextRiskGame.name }, `Play ${nextRiskGame.name}`)
          : statsT('streak_risk_play_fallback', 'Play Next Game');
        const playCtaHtml =
          nextRiskGame && nextRiskGame.href
            ? `<a id="stats-streak-risk-play-btn" href="${escapeStatsHtml(nextRiskGame.href)}" class="fa-streak-risk-cta fa-streak-risk-play-cta" data-lobby-cta-game="${escapeStatsHtml(nextRiskGame.id)}" data-lobby-cta-surface="streak_risk_banner" data-banner-variant="${escapeStatsHtml(bannerVariant)}">${escapeStatsHtml(playCtaLabel)} <span aria-hidden="true">→</span></a>`
            : '';
        const remindCtaLabel = statsT('streak_risk_cta', 'Remind Me');
        const hasActiveReminder = Boolean(getReminderPrefs()?.addedAt);
        const statsRemindBtnHtml = hasActiveReminder
          ? ''
          : `<button type="button" id="stats-streak-risk-remind-btn" class="fa-streak-risk-cta fa-streak-risk-remind-cta">${escapeStatsHtml(remindCtaLabel)}</button>`;
        const riskModifierCls = isDay1Nudge ? ' fa-streak-risk-banner--day1' : '';
        riskBannerHtml =
          `<div id="stats-streak-risk-banner" class="fa-streak-risk-banner fa-streak-risk-banner--stats fa-streak-risk-banner--has-actions${riskModifierCls}" data-risk-tier="${escapeStatsHtml(riskTier)}" role="status">` +
          `<div class="fa-streak-risk-header">` +
          `<div class="fa-streak-risk-copy"><strong class="fa-streak-risk-title"><span aria-hidden="true">${riskIcon}</span> ${escapeStatsHtml(riskTitle)}</strong>` +
          `<span class="fa-streak-risk-desc">${escapeStatsHtml(riskDesc + riskFreezeNote)}</span></div>` +
          `<button type="button" id="stats-streak-risk-dismiss-btn" class="fa-streak-risk-dismiss" aria-label="${escapeStatsHtml(dismissAria)}">${statsSvg(16, 2.2, ICON_CLOSE)}</button>` +
          `</div>` +
          `<div class="fa-streak-risk-actions fa-streak-risk-actions--stats">` +
          playCtaHtml +
          statsRemindBtnHtml +
          `</div></div>`;
      }
    }

    const rowsHtml = lobbyData.games
      .map((game) => {
        const d = game.data;
        const isSelected = lobbyModalState.selectedGameId === game.id;
        const statusMeta = getLobbyStatusMeta(game.status, lang);
        const streakCls = d.streak > 0 ? 'fa-lobby-row-streak is-active' : 'fa-lobby-row-streak';
        const rightActionHtml =
          game.status === 'unplayed'
            ? `<a href="${escapeStatsHtml(game.href)}" class="fa-lobby-stats-play-link" data-lobby-cta-game="${escapeStatsHtml(game.id)}" data-lobby-cta-surface="row" aria-label="${escapeStatsHtml(`${playNowLabel} ${game.name}`)}">${escapeStatsHtml(playNowLabel)} <span aria-hidden="true">→</span></a>`
            : `<span class="fa-lobby-status-pill ${statusMeta.cls}">${escapeStatsHtml(statusMeta.label)}</span>`;

        return (
          `<div class="fa-lobby-stats-row${isSelected ? ' is-selected' : ''}" data-row-game="${escapeStatsHtml(game.id)}">` +
          `<button type="button" class="fa-lobby-stats-row-btn" data-lobby-game-id="${escapeStatsHtml(game.id)}" aria-pressed="${isSelected ? 'true' : 'false'}">` +
          `<span class="fa-lobby-game-icon" style="--fa-row-color: ${escapeStatsHtml(game.color)}"><span class="material-symbols-outlined" aria-hidden="true">${escapeStatsHtml(game.icon)}</span></span>` +
          `<span class="fa-lobby-row-info">` +
          `<span class="fa-lobby-row-name">${escapeStatsHtml(game.name)}</span>` +
          `<span class="fa-lobby-row-meta">${d.played} ${escapeStatsHtml(playedShort)} · ${d.winPct}% · ${escapeStatsHtml(bestShort)} ${d.bestStreak}</span>` +
          `</span>` +
          `<span class="${streakCls}"><span aria-hidden="true">🔥</span> <span class="fa-sr-only">${escapeStatsHtml(streakLabel)}: </span>${d.streak}</span>` +
          `</button>` +
          `<div class="fa-lobby-row-status">${rightActionHtml}</div>` +
          `</div>`
        );
      })
      .join('');

    const modal = ensureStatsModalContainer();
    const countdownInitial = formatTimeUntilNextUtcDay();

    const emptyCardCls = lobbyData.totalPlayed === 0 ? ' is-empty' : '';
    const initialDetailHtml = renderLobbyDetailHtml(
      lobbyData,
      lobbyModalState.selectedGameId,
      lang
    );
    const initialDetailNameAttr = initialDetailHtml.includes('id="stats-lobby-detail-title"')
      ? 'aria-labelledby="stats-lobby-detail-title"'
      : `aria-label="${escapeStatsHtml(detailFallbackLabel)}"`;
    const overviewTabLabel = statsT('m_ov', 'Overview');
    const calendarTabLabel = statsT('stats_tab_calendar', 'Calendar');
    const calendarAriaLabel = statsT('stats_cal_aria', 'Monthly Streak Calendar');
    const trophyTabLabel = statsT('m_tr', 'Trophy Shelf');
    const tabsAria = statsT('stats_title', 'Statistics');
    const badgesCountLabel = statsT(
      'm_ct',
      { unlocked: trophyData.unlockedCount, total: trophyData.totalCount },
      `${trophyData.unlockedCount} / ${trophyData.totalCount} Badges Unlocked`
    );
    const isOverviewInitial = initialView === 'overview';
    const isCalendarInitial = initialView === 'calendar';
    const isTrophyInitial = initialView === 'trophies';
    const calendarHtml = renderStreakCalendarHtml(
      lobbyData,
      lobbyModalState.calendarYear,
      lobbyModalState.calendarMonth,
      lang
    );
    const trophyShelfHtml = renderTrophyShelfHtml(trophyData);

    modal.innerHTML =
      `<section class="fa-modal-card fa-dialog-card fa-stats-card fa-stats-card--lobby${emptyCardCls}${isTrophyInitial ? ' is-trophy-view' : ''}${isCalendarInitial ? ' is-calendar-view' : ''}" data-stats-game="lobby" data-lobby-view="${initialView}">` +
      `<div class="fa-dialog-header fa-stats-header fa-lobby-stats-header"><div><h2 id="stats-modal-title" class="font-headline fa-dialog-title fa-stats-title">${escapeStatsHtml(title)}</h2>` +
      `<p class="fa-dialog-subtitle fa-stats-subtitle">${escapeStatsHtml(subtitle)}</p></div>` +
      `<div class="fa-lobby-header-controls">` +
      `<div class="fa-lobby-view-tabs" role="tablist" aria-label="${escapeStatsHtml(tabsAria)}">` +
      `<button id="stats-tab-overview" type="button" role="tab" aria-selected="${isOverviewInitial ? 'true' : 'false'}" aria-controls="stats-lobby-body" class="fa-lobby-view-tab${isOverviewInitial ? ' is-active' : ''}" data-lobby-tab="overview">${escapeStatsHtml(overviewTabLabel)}</button>` +
      `<button id="stats-tab-calendar" type="button" role="tab" aria-selected="${isCalendarInitial ? 'true' : 'false'}" aria-controls="stats-streak-calendar" class="fa-lobby-view-tab${isCalendarInitial ? ' is-active' : ''}" data-lobby-tab="calendar">${escapeStatsHtml(calendarTabLabel)}</button>` +
      `<button id="stats-tab-trophies" type="button" role="tab" aria-selected="${isTrophyInitial ? 'true' : 'false'}" aria-controls="stats-trophy-shelf" class="fa-lobby-view-tab${isTrophyInitial ? ' is-active' : ''}" data-lobby-tab="trophies">${escapeStatsHtml(trophyTabLabel)}</button>` +
      `</div>` +
      `<button id="stats-close-btn" type="button" class="fa-dialog-close-btn fa-stats-close-btn" aria-label="${escapeStatsHtml(closeAria)}">${statsSvg(20, 2, ICON_CLOSE)}</button></div></div>` +
      riskBannerHtml +
      `<div class="fa-stats-strip fa-lobby-stats-strip fa-lobby-stats-strip--5" role="group" aria-label="${escapeStatsHtml(title)}">${summaryHtml}` +
      `<div class="fa-lobby-badges-summary-row"><span id="stats-badges-count-pill" class="fa-lobby-badges-count-pill">${escapeStatsHtml(badgesCountLabel)}</span></div></div>` +
      `<div class="fa-lobby-stats-body${isOverviewInitial ? '' : ' hidden'}" id="stats-lobby-body" role="tabpanel" aria-labelledby="stats-tab-overview">` +
      `<div class="fa-lobby-stats-list" id="stats-lobby-list" role="region" aria-label="${escapeStatsHtml(subtitle)}">${rowsHtml}</div>` +
      `<div class="fa-lobby-stats-detail" id="stats-lobby-detail" role="region" ${initialDetailNameAttr}>${initialDetailHtml}</div>` +
      `</div>` +
      `<div class="fa-streak-calendar${isCalendarInitial ? '' : ' hidden'}" id="stats-streak-calendar" role="tabpanel" aria-labelledby="stats-tab-calendar" aria-label="${escapeStatsHtml(calendarAriaLabel)}">${calendarHtml}</div>` +
      `<div class="fa-trophy-shelf${isTrophyInitial ? '' : ' hidden'}" id="stats-trophy-shelf" role="tabpanel" aria-labelledby="stats-tab-trophies">${trophyShelfHtml}</div>` +
      `<footer class="fa-stats-footer fa-lobby-stats-footer" id="stats-modal-footer">` +
      `<div class="fa-lobby-countdown-wrap"><span class="fa-lobby-countdown-dot" aria-hidden="true"></span>` +
      `<span class="fa-lobby-countdown-text">${escapeStatsHtml(nextPuzzleLabel)} <strong class="fa-lobby-countdown-val" id="stats-countdown-timer">${countdownInitial}</strong></span></div>` +
      `<div class="fa-lobby-footer-actions">` +
      `<button id="stats-lobby-backup-btn" type="button" class="fa-lobby-backup-footer-btn">${escapeStatsHtml(backupBtnLabel)}</button>` +
      `<button id="stats-lobby-close-footer-btn" type="button" class="fa-lobby-close-footer-btn">${escapeStatsHtml(closeText)}</button>` +
      `</div></footer></section>`;

    const selectGame = (gameId) => {
      if (!lobbyModalState) return;
      lobbyModalState.selectedGameId = gameId;
      lobbyModalState.isDrillDown = true;

      const card = modal.querySelector('.fa-stats-card--lobby');
      card?.classList?.add('is-drilldown');

      const rows = modal.querySelectorAll?.('.fa-lobby-stats-row') || [];
      rows.forEach((row) => {
        const match = row.getAttribute?.('data-row-game') === gameId;
        row.classList?.toggle?.('is-selected', match);
        const btn = row.querySelector?.('.fa-lobby-stats-row-btn');
        btn?.setAttribute?.('aria-pressed', match ? 'true' : 'false');
      });

      const isMobileViewport =
        typeof window !== 'undefined' &&
        typeof window.innerWidth === 'number' &&
        window.innerWidth < 768;

      const detailEl = $id('stats-lobby-detail') || modal.querySelector?.('#stats-lobby-detail');
      if (detailEl) {
        const detailHtml = renderLobbyDetailHtml(lobbyData, gameId, lang);
        detailEl.innerHTML = detailHtml;
        if (detailHtml.includes('id="stats-lobby-detail-title"')) {
          detailEl.setAttribute?.('aria-labelledby', 'stats-lobby-detail-title');
          detailEl.removeAttribute?.('aria-label');
        } else {
          detailEl.removeAttribute?.('aria-labelledby');
          detailEl.setAttribute?.('aria-label', detailFallbackLabel);
        }
        const backBtn = detailEl.querySelector?.('#stats-lobby-back-btn');
        backBtn?.addEventListener?.('click', returnToOverview);
        if (isMobileViewport) {
          backBtn?.focus?.();
        }
      }

      if (!isMobileViewport) {
        const selectedGame = lobbyData.games.find((g) => g.id === gameId);
        if (selectedGame) {
          const d = selectedGame.data;
          const statusMeta = getLobbyStatusMeta(selectedGame.status, lang);
          const announcement = _stPick(
            lang,
            `${selectedGame.name} statistics: ${d.played} played, ${d.winPct}% win rate, ${statusMeta.label}`,
            `Estadísticas de ${selectedGame.name}: ${d.played} jugadas, ${d.winPct}% victoria, ${statusMeta.label}`,
            `Estatísticas de ${selectedGame.name}: ${d.played} jogadas, ${d.winPct}% vitórias, ${statusMeta.label}`
          );
          FootyAnnouncer.announce(announcement, 'polite');
        }
      }

      trackEvent('stats_modal_game_select', { game_id: 'lobby', to_game: gameId });
    };

    const returnToOverview = () => {
      if (!lobbyModalState) return;
      const prevId = lobbyModalState.selectedGameId;
      lobbyModalState.isDrillDown = false;
      const card = modal.querySelector('.fa-stats-card--lobby');
      card?.classList?.remove('is-drilldown');
      if (prevId) {
        const rowBtn = modal.querySelector?.(`button[data-lobby-game-id="${prevId}"]`);
        rowBtn?.focus?.();
      }
    };

    modal.querySelector('#stats-close-btn')?.addEventListener('click', closeStatsModal);
    modal
      .querySelector('#stats-lobby-close-footer-btn')
      ?.addEventListener('click', closeStatsModal);
    modal.querySelector('#stats-lobby-back-btn')?.addEventListener('click', returnToOverview);
    modal.querySelector('#stats-streak-risk-dismiss-btn')?.addEventListener('click', () => {
      dismissStreakRiskBanner();
      trackEvent('streak_risk_banner_dismiss', {
        surface: 'stats_modal',
        reason: bannerVariant,
        arcade_streak: bannerStreak,
        streak_freezes_remaining: bannerFreezes,
        date_key: todayStr(),
      });
      modal.querySelector('#stats-streak-risk-banner')?.remove?.();
      $id('fa-streak-risk-banner')?.remove?.();
    });
    const statsRemindBtn = modal.querySelector('#stats-streak-risk-remind-btn');
    let statsRemindBusy = false;
    statsRemindBtn?.addEventListener('click', () => {
      if (statsRemindBusy) return;
      trackEvent('reminder_cta_click', {
        from_game: 'lobby',
        daily_completed: lobbyData.playedTodayCount,
        locale: lang,
        entry_source: 'stats_streak_risk_banner',
      });
      const openReminderSettingsFallback = () => {
        closeStatsModal();
        window.FootyUI?.openSettingsModal?.(statsRemindBtn, {
          focusSection: 'reminders',
          entrySource: 'stats_streak_risk_banner',
        });
      };
      const pushSupport = getPushSupportState({ allowRemoteVapidKey: true });
      if (!pushSupport.supported || pushSupport.permission === 'denied') {
        openReminderSettingsFallback();
        return;
      }
      const targetTime = getReminderPrefs().time;
      const prevLabel = statsRemindBtn.textContent;
      statsRemindBusy = true;
      statsRemindBtn.disabled = true;
      statsRemindBtn.setAttribute?.('aria-busy', 'true');
      statsRemindBtn.textContent = _stPick(lang, 'Enabling...', 'Activando...', 'Ativando...');

      Promise.resolve(
        enablePushReminders({
          time: targetTime,
          lang,
          entry_source: 'stats_streak_risk_banner',
        })
      )
        .then((res) => {
          if (res?.ok) {
            const savedTime = res?.prefs?.time || targetTime;
            const displayTime = formatReminderDisplayTime(savedTime, lang);
            const activeLabel = uiT(
              'rem_push_active_short',
              { time: savedTime },
              `Push · ${savedTime}`
            );
            statsRemindBtn.textContent = `✓ ${activeLabel}`;
            statsRemindBtn.classList?.add?.('is-active');
            statsRemindBtn.disabled = true;
            statsRemindBtn.setAttribute?.('aria-disabled', 'true');
            FootyAnnouncer.announce(
              _stPick(
                lang,
                `Daily reminder enabled for ${displayTime}.`,
                `Recordatorio diario activado a las ${displayTime}.`,
                `Lembrete diário ativado para ${displayTime}.`
              ),
              'polite'
            );
            for (const staleId of [
              'fa-hub-reminder-chip',
              'fa-streak-comeback-remind-btn',
              'fa-streak-risk-remind-btn',
              'fa-modal-reminder-btn',
              'fa-modal-reminder-card',
            ]) {
              $id(staleId)?.remove?.();
            }
            return;
          }
          statsRemindBtn.disabled = false;
          if (res?.reason === 'permission_dismissed') {
            statsRemindBtn.textContent = prevLabel;
            return;
          }
          if (
            res?.reason === 'permission_denied' ||
            res?.reason === 'unsupported' ||
            res?.reason === 'ios_not_standalone' ||
            res?.reason === 'unconfigured'
          ) {
            statsRemindBtn.textContent = prevLabel;
            openReminderSettingsFallback();
            return;
          }
          const retryLabel = uiT(
            'rem_push_retry',
            _stPick(lang, 'Retry', 'Reintentar', 'Tentar novamente')
          );
          statsRemindBtn.textContent = retryLabel;
          const errMsg = _stPick(
            lang,
            "Couldn't enable reminder. Tap to retry.",
            'No se pudo activar el recordatorio. Toca para reintentar.',
            'Não foi possível ativar o lembrete. Toque para tentar novamente.'
          );
          FootyAnnouncer.announce(errMsg, 'polite');
        })
        .catch(() => {
          statsRemindBtn.disabled = false;
          statsRemindBtn.textContent = uiT(
            'rem_push_retry',
            _stPick(lang, 'Retry', 'Reintentar', 'Tentar novamente')
          );
          FootyAnnouncer.announce(
            _stPick(
              lang,
              "Couldn't enable reminder. Tap to retry.",
              'No se pudo activar el recordatorio. Toca para reintentar.',
              'Não foi possível ativar o lembrete. Toque para tentar novamente.'
            ),
            'polite'
          );
        })
        .finally(() => {
          statsRemindBusy = false;
          statsRemindBtn.removeAttribute?.('aria-busy');
        });
    });
    const backupBtn = modal.querySelector('#stats-lobby-backup-btn');
    backupBtn?.addEventListener('click', () => {
      closeStatsModal();
      window.FootyUI?.openSettingsModal?.(backupBtn, { focusSection: 'backup' });
    });

    const listEl = $id('stats-lobby-list') || modal.querySelector?.('#stats-lobby-list');
    listEl?.addEventListener?.('click', (e) => {
      const btn = e?.target?.closest?.('button[data-lobby-game-id]');
      if (!btn) return;
      const gid = btn.getAttribute('data-lobby-game-id');
      if (gid) selectGame(gid);
    });

    const ctaDelegateEl =
      modal.querySelector?.('.fa-stats-card--lobby') ||
      $id('stats-lobby-body') ||
      modal.querySelector?.('#stats-lobby-body');
    ctaDelegateEl?.addEventListener?.('click', (e) => {
      const ctaLink = e?.target?.closest?.('a[data-lobby-cta-game]');
      if (!ctaLink) return;
      const toGame = ctaLink.getAttribute('data-lobby-cta-game');
      if (!toGame) return;
      const surface = ctaLink.getAttribute('data-lobby-cta-surface') || 'modal';
      const variant = ctaLink.getAttribute('data-banner-variant');
      trackEvent('stats_modal_game_click', {
        game_id: 'lobby',
        from_game: 'lobby',
        to_game: toGame,
        useBeacon: true,
        extraDetails: `surface: ${surface}`,
        ...(variant ? { reason: variant } : {}),
      });
    });

    const setCalendarMonth = (nextYear, nextMonth) => {
      if (!lobbyModalState) return;
      const bounds = getCalendarMonthBounds(lobbyModalState.lobbyData);
      const clamped = Math.max(
        bounds.minTotal,
        Math.min(bounds.maxTotal, nextYear * 12 + nextMonth)
      );
      lobbyModalState.calendarYear = Math.floor(clamped / 12);
      lobbyModalState.calendarMonth = clamped - lobbyModalState.calendarYear * 12;
      lobbyModalState.selectedCalDate = null;
      const calPanel =
        $id('stats-streak-calendar') || modal.querySelector?.('#stats-streak-calendar');
      if (calPanel) {
        calPanel.innerHTML = renderStreakCalendarHtml(
          lobbyModalState.lobbyData,
          lobbyModalState.calendarYear,
          lobbyModalState.calendarMonth,
          lobbyModalState.lang,
          null
        );
      }
    };

    const selectCalendarDate = (dateStr) => {
      if (!lobbyModalState || !dateStr) return;
      const nextDate = lobbyModalState.selectedCalDate === dateStr ? null : dateStr;
      lobbyModalState.selectedCalDate = nextDate;
      const calPanel =
        $id('stats-streak-calendar') || modal.querySelector?.('#stats-streak-calendar');
      if (calPanel) {
        const dayBtns = calPanel.querySelectorAll?.('button.fa-cal-cell[data-cal-date]') || [];
        dayBtns.forEach((btn) => {
          const match = Boolean(nextDate && btn.getAttribute?.('data-cal-date') === nextDate);
          btn.classList?.toggle?.('is-selected', match);
          btn.setAttribute?.('aria-pressed', match ? 'true' : 'false');
        });
        const detailEl =
          calPanel.querySelector?.('#stats-cal-day-detail') || $id('stats-cal-day-detail');
        if (detailEl) {
          const detailHtml = nextDate
            ? renderCalendarDayDetailHtml(lobbyModalState.lobbyData, nextDate, lobbyModalState.lang)
            : '';
          detailEl.innerHTML = detailHtml;
          detailEl.classList?.toggle?.('is-empty', !detailHtml);
        } else {
          calPanel.innerHTML = renderStreakCalendarHtml(
            lobbyModalState.lobbyData,
            lobbyModalState.calendarYear,
            lobbyModalState.calendarMonth,
            lobbyModalState.lang,
            nextDate
          );
        }
      }
      if (nextDate) {
        const bounds = getCalendarMonthBounds(lobbyModalState.lobbyData);
        const dayState = getCalendarDateState(
          lobbyModalState.lobbyData,
          nextDate,
          bounds.todayDate
        );
        const daysAgo = utcDayDiff(nextDate, bounds.todayDate);
        const selectedBtn = calPanel?.querySelector?.(
          `button.fa-cal-cell[data-cal-date="${nextDate}"]`
        );
        const announcement =
          selectedBtn?.getAttribute?.('aria-label') || `${nextDate}, ${dayState}`;
        FootyAnnouncer.announce(announcement, 'polite');
        trackEvent('stats_calendar_day_select', {
          game_id: 'lobby',
          surface: 'streak_calendar',
          date_key: nextDate,
          target_status: dayState,
          ...(daysAgo !== null ? { days_ago: daysAgo } : {}),
        });
      }
    };

    const setLobbyView = (nextView) => {
      if (!lobbyModalState) return;
      const view =
        nextView === 'trophies' ? 'trophies' : nextView === 'calendar' ? 'calendar' : 'overview';
      lobbyModalState.activeView = view;
      const card = modal.querySelector('.fa-stats-card--lobby');
      card?.setAttribute?.('data-lobby-view', view);
      card?.classList?.toggle?.('is-trophy-view', view === 'trophies');
      card?.classList?.toggle?.('is-calendar-view', view === 'calendar');
      const overviewBtn = modal.querySelector('#stats-tab-overview');
      const calendarBtn = modal.querySelector('#stats-tab-calendar');
      const trophyBtn = modal.querySelector('#stats-tab-trophies');
      overviewBtn?.classList?.toggle?.('is-active', view === 'overview');
      overviewBtn?.setAttribute?.('aria-selected', view === 'overview' ? 'true' : 'false');
      calendarBtn?.classList?.toggle?.('is-active', view === 'calendar');
      calendarBtn?.setAttribute?.('aria-selected', view === 'calendar' ? 'true' : 'false');
      trophyBtn?.classList?.toggle?.('is-active', view === 'trophies');
      trophyBtn?.setAttribute?.('aria-selected', view === 'trophies' ? 'true' : 'false');
      const overviewPanel = $id('stats-lobby-body') || modal.querySelector?.('#stats-lobby-body');
      const calendarPanel =
        $id('stats-streak-calendar') || modal.querySelector?.('#stats-streak-calendar');
      const trophyPanel = $id('stats-trophy-shelf') || modal.querySelector?.('#stats-trophy-shelf');
      overviewPanel?.classList?.toggle?.('hidden', view !== 'overview');
      calendarPanel?.classList?.toggle?.('hidden', view !== 'calendar');
      trophyPanel?.classList?.toggle?.('hidden', view !== 'trophies');
      trackEvent('stats_modal_view_switch', { game_id: 'lobby', target: view });
    };

    const tabOverviewBtn = modal.querySelector('#stats-tab-overview');
    const tabCalendarBtn = modal.querySelector('#stats-tab-calendar');
    const tabTrophiesBtn = modal.querySelector('#stats-tab-trophies');
    const tabBtnByView = {
      overview: tabOverviewBtn,
      calendar: tabCalendarBtn,
      trophies: tabTrophiesBtn,
    };
    tabOverviewBtn?.addEventListener('click', () => setLobbyView('overview'));
    tabCalendarBtn?.addEventListener('click', () => setLobbyView('calendar'));
    tabTrophiesBtn?.addEventListener('click', () => setLobbyView('trophies'));
    const tablistEl = modal.querySelector('.fa-lobby-view-tabs');
    tablistEl?.addEventListener?.('keydown', (e) => {
      const idx = Math.max(0, _LOBBY_VIEWS.indexOf(lobbyModalState?.activeView || 'overview'));
      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % _LOBBY_VIEWS.length;
      else if (e.key === 'ArrowLeft')
        nextIdx = (idx - 1 + _LOBBY_VIEWS.length) % _LOBBY_VIEWS.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = _LOBBY_VIEWS.length - 1;
      if (nextIdx >= 0) {
        e.preventDefault?.();
        const targetView = _LOBBY_VIEWS[nextIdx];
        setLobbyView(targetView);
        tabBtnByView[targetView]?.focus?.();
      }
    });

    const calPanelEl =
      $id('stats-streak-calendar') || modal.querySelector?.('#stats-streak-calendar');
    calPanelEl?.addEventListener?.('click', (e) => {
      if (!lobbyModalState) return;
      const navBtn = e?.target?.closest?.('#stats-cal-prev, #stats-cal-next');
      if (navBtn) {
        if (navBtn.disabled) return;
        const isPrev = navBtn.id === 'stats-cal-prev';
        setCalendarMonth(
          lobbyModalState.calendarYear,
          lobbyModalState.calendarMonth + (isPrev ? -1 : 1)
        );
        const refreshedBtn = calPanelEl.querySelector?.(`#${navBtn.id}`);
        if (refreshedBtn && !refreshedBtn.disabled) {
          refreshedBtn.focus?.();
        } else {
          calPanelEl.querySelector?.(isPrev ? '#stats-cal-next' : '#stats-cal-prev')?.focus?.();
        }
        return;
      }

      const dayBtn = e?.target?.closest?.('button.fa-cal-cell[data-cal-date]');
      if (dayBtn) {
        const dateStr = dayBtn.getAttribute?.('data-cal-date');
        if (dateStr) selectCalendarDate(dateStr);
        return;
      }

      const launchLink = e?.target?.closest?.('a[data-cal-launch]');
      if (launchLink) {
        const toGame = launchLink.getAttribute?.('data-cal-launch-game') || '';
        const launchKind = launchLink.getAttribute?.('data-cal-launch') || 'archive';
        const launchDate = launchLink.getAttribute?.('data-cal-launch-date') || '';
        if (toGame) {
          trackEvent('stats_calendar_day_launch', {
            game_id: 'lobby',
            from_game: 'lobby',
            to_game: toGame,
            surface: 'calendar_day_detail',
            method: launchKind,
            date_key: launchDate,
            useBeacon: true,
          });
        }
        return;
      }

      const archiveBtn = e?.target?.closest?.('#stats-cal-browse-archive-btn');
      if (archiveBtn) {
        const targetDate = archiveBtn.getAttribute?.('data-cal-archive-date') || '';
        const targetGame = archiveBtn.getAttribute?.('data-cal-archive-game') || 'top_transfers';
        const currentLang = lobbyModalState.lang;
        trackEvent('stats_calendar_day_launch', {
          game_id: 'lobby',
          from_game: 'lobby',
          to_game: targetGame,
          surface: 'calendar_day_detail',
          method: 'archive_browser',
          date_key: targetDate,
        });
        if (
          typeof window !== 'undefined' &&
          typeof window.FootyUI?.openArchiveBrowser === 'function'
        ) {
          closeStatsModal();
          window.FootyUI.openArchiveBrowser(targetGame, {
            targetDate,
            lang: currentLang,
          });
        }
      }
    });

    const trophyShelfEl = $id('stats-trophy-shelf') || modal.querySelector?.('#stats-trophy-shelf');
    trophyShelfEl?.addEventListener?.('click', (e) => {
      const shareBtn = e?.target?.closest?.('button[data-share-badge]');
      if (!shareBtn || shareBtn.disabled) return;
      const badgeId = shareBtn.getAttribute('data-share-badge');
      if (!badgeId) return;
      const prevText = shareBtn.textContent;
      shareBtn.disabled = true;
      shareBtn.textContent = statsT('img_wait', 'CREATING...');
      Promise.resolve(shareMilestoneCard(badgeId, { lang, shareSurface: 'trophy_shelf' }))
        .then((res) => {
          if (res && res.method !== 'error' && res.method !== 'cancelled') {
            shareBtn.textContent = statsT('img_saved', 'SAVED!');
            setTimeout(() => {
              shareBtn.textContent = prevText;
              shareBtn.disabled = false;
            }, 1400);
          } else {
            shareBtn.textContent = prevText;
            shareBtn.disabled = false;
          }
        })
        .catch(() => {
          shareBtn.textContent = prevText;
          shareBtn.disabled = false;
        });
    });

    // Expose lightweight hooks on modal for keyboard/unit-test drill-down verification
    modal._faLobbySelectGame = selectGame;
    modal._faLobbyReturnToOverview = returnToOverview;
    modal._faLobbySetView = setLobbyView;
    modal._faLobbySetCalendarMonth = setCalendarMonth;
    modal._faLobbySelectCalendarDate = selectCalendarDate;

    stopStatsCountdown();
    stopStatsCountdownFn = FootyDailyProgress.startUtcCountdown(
      (formatted) => {
        const timerEl =
          $id('stats-countdown-timer') || modal.querySelector?.('#stats-countdown-timer');
        if (timerEl) {
          timerEl.textContent = formatted;
        } else {
          stopStatsCountdown();
        }
      },
      1000,
      () => {
        if (!modal.classList?.contains?.('hidden') && activeStatsGameId === 'lobby') {
          const currentView = lobbyModalState?.activeView || initialView;
          const selectedGameId = lobbyModalState?.isDrillDown
            ? lobbyModalState.selectedGameId
            : null;
          openLobbyStatsModal(triggerEl, { ...opts, view: currentView, _isRolloverRefresh: true });
          if (selectedGameId) {
            modal._faLobbySelectGame?.(selectedGameId);
          }
        } else {
          stopStatsCountdown();
        }
      }
    );

    modal.classList.remove('hidden');
    if (!opts?._isRolloverRefresh) {
      FootyDialog.open(modal, {
        triggerEl: triggerEl || $id('stats-btn') || $id('lobby-stats-btn'),
        labelledBy: 'stats-modal-title',
        onRequestClose: closeStatsModal,
      });
      const entrySource =
        opts?.entrySource ||
        opts?.entry_source ||
        triggerEl?._faEntrySourceOverride ||
        triggerEl?.dataset?.entrySource ||
        triggerEl?.getAttribute?.('data-entry-source') ||
        (triggerEl?.id && triggerEl.id !== 'stats-btn' ? triggerEl.id : '') ||
        '';
      trackEvent('stats_modal_open', {
        game_id: 'lobby',
        target: initialView,
        ...(entrySource ? { entry_source: entrySource } : {}),
      });
    }
  }

  function openLobbyStatsTrigger(el, opts) {
    const ds = el?.dataset;
    const action = el?.getAttribute?.('data-action');
    const isTrophy = action === 'open-trophy-shelf';
    const view = isTrophy ? 'trophies' : ds?.view;
    return openStatsModal('lobby', el, {
      ...ds,
      ...(view && { view }),
      entrySource:
        ds?.entrySource ||
        el?.getAttribute?.('data-entry-source') ||
        (isTrophy
          ? 'trophy_shelf_trigger'
          : el?.id === 'lobby-stats-btn'
            ? 'lobby_stats_btn'
            : 'lobby_stats_trigger'),
      ...opts,
    });
  }

  function openStatsModal(explicitGameId, triggerEl, opts) {
    const gameId = resolveStatsGameId(explicitGameId);
    if (!gameId || typeof document === 'undefined' || !document.body) return;
    activeStatsGameId = gameId;

    if (gameId === 'lobby') {
      openLobbyStatsModal(triggerEl, opts);
      return;
    }

    lobbyModalState = null;
    const { todayStatus, stats } = new FootyStorage(gameId).getLobbyState();
    const data = buildGameStatsData(gameId, stats, todayStatus);
    const regEntry = GAMES_REGISTRY.find((g) => g.id === gameId);
    const lang = getLocale();
    const gameTitle = regEntry
      ? statsT(regEntry.nameKey, regEntry.defaultName)
      : gameId.replace(/_/g, ' ');

    const statsTitle = statsT('stats_title', 'Statistics');
    const closeAria = statsT('stats_close_aria', 'Close');
    const playedLabel = statsT('played', 'Played');
    const winPctLabel = statsT('win_pct', 'Win %');
    const streakLabel = statsT('streak', 'Streak');
    const bestStreakLabel = statsT('best_streak', '');
    const distTitle = statsT(
      data.isClueGame ? 'stats_clue_distribution' : 'stats_score_distribution',
      ''
    );
    const emptyStateText = statsT('stats_empty_state', '');
    const nextPuzzleLabel = statsT('next_puzzle_in', '');
    const shareLabel = statsT('share', 'Share');

    const distBodyHtml = renderDistributionBarsHtml(data, emptyStateText, 'stats');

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

    const modal = ensureStatsModalContainer();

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

    const speedRowHtml = renderSpeedRowHtml(data, lang, 'stats');
    const benchTitle = statsT('b_t', "Today's Community");
    const communityAvgLabel = statsT('b_ca', 'Community Avg');

    modal.innerHTML =
      `<section class="fa-modal-card fa-dialog-card fa-stats-card" data-stats-game="${escapeStatsHtml(gameId)}"${leagueAttr}>` +
      `<div class="fa-dialog-header fa-stats-header"><div><h2 id="stats-modal-title" class="font-headline fa-dialog-title fa-stats-title">${escapeStatsHtml(gameTitle)}</h2>` +
      `<p class="fa-dialog-subtitle fa-stats-subtitle">${escapeStatsHtml(modalSubtitle)}</p></div>` +
      `<button id="stats-close-btn" type="button" class="fa-dialog-close-btn fa-stats-close-btn" aria-label="${escapeStatsHtml(closeAria)}">${statsSvg(20, 2, ICON_CLOSE)}</button></div>` +
      `<div class="fa-stats-strip" role="group" aria-label="${escapeStatsHtml(statsTitle)}">${metricsHtml}</div>` +
      speedRowHtml +
      `<section id="stats-community-benchmark" class="fa-community-bench hidden" aria-label="${escapeStatsHtml(benchTitle)}"></section>` +
      `<div class="fa-stats-dist"><div class="fa-stats-dist-head"><h3 class="fa-stats-dist-title">${escapeStatsHtml(distTitle)}</h3><span id="stats-community-avg-legend" class="fa-stats-dist-legend hidden"><span class="fa-stats-dist-legend-dash" aria-hidden="true"></span><span>${escapeStatsHtml(communityAvgLabel)}</span></span></div><div class="fa-stats-bars-wrap" id="stats-bars-wrap">${distBodyHtml}</div></div>` +
      `<footer class="fa-stats-footer${footerHiddenCls}" id="stats-modal-footer"><div><p class="fa-stats-countdown-label">${escapeStatsHtml(nextPuzzleLabel)}</p>` +
      `<p class="fa-stats-countdown-time" id="stats-countdown-timer">${countdownInitial}</p></div>` +
      `<button id="stats-share-btn" type="button" class="font-headline fa-stats-share-btn"><span>${escapeStatsHtml(shareLabel)}</span>${statsSvg(16, 2.4, 'M7.217 10.907a2.25 2.25 0 100 2.186m0-2.186c.18.324.283.696.283 1.093s-.103.77-.283 1.093m0-2.186l9.566-5.314m-9.566 7.5l9.566 5.314m0 0a2.25 2.25 0 103.935 2.186 2.25 2.25 0 00-3.935-2.186zm0-12.814a2.25 2.25 0 103.933-2.185 2.25 2.25 0 00-3.933 2.185z')}</button></footer></section>`;

    modal.querySelector('#stats-close-btn')?.addEventListener('click', closeStatsModal);
    modal.querySelector('#stats-share-btn')?.addEventListener('click', (e) => {
      e.preventDefault();
      if (runtimeState.lastEndGameOpts) {
        window.FootyUI?.share?.({
          ...runtimeState.lastEndGameOpts,
          shareSurface: 'stats_modal_share_btn',
        });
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
        if (Number.isFinite(Number(r.solveTimeSec)) && Number(r.solveTimeSec) > 0) {
          fallbackOpts.solveTimeSec = Math.round(Number(r.solveTimeSec));
        }
        window.FootyUI?.share?.(fallbackOpts);
      }
    });

    stopStatsCountdown();
    if (showDailyFooter) {
      stopStatsCountdownFn = FootyDailyProgress.startUtcCountdown(
        (formatted) => {
          const timerEl =
            $id('stats-countdown-timer') || modal.querySelector?.('#stats-countdown-timer');
          if (timerEl) {
            timerEl.textContent = formatted;
          } else {
            stopStatsCountdown();
          }
        },
        1000,
        () => {
          if (!modal.classList?.contains?.('hidden') && activeStatsGameId === gameId) {
            openStatsModal(gameId, triggerEl, { ...opts, _isRolloverRefresh: true });
          } else {
            stopStatsCountdown();
          }
        }
      );
    }

    modal.classList.remove('hidden');
    if (!opts?._isRolloverRefresh) {
      FootyDialog.open(modal, {
        triggerEl: triggerEl || $id('stats-btn'),
        labelledBy: 'stats-modal-title',
        onRequestClose: closeStatsModal,
      });
      const entrySource =
        opts?.entrySource || opts?.entry_source || triggerEl?._faEntrySourceOverride || '';
      trackEvent('stats_modal_open', {
        game_id: gameId,
        ...(entrySource ? { entry_source: entrySource } : {}),
      });
    }

    const benchReqSeq = ++statsBenchmarkSeq;
    const isArchivePath = /_(?:p|d)\d+\.html$/i.test(
      (typeof window !== 'undefined' && window.location?.pathname) || ''
    );
    if (!activeLeague && !isArchivePath) {
      const todayPuzzleNum =
        (data.hasPlayedToday && Number(data.lastPuzzleNum) > 0 ? Number(data.lastPuzzleNum) : 0) ||
        Number(getActiveGameMetadata()?.puzzleNum) ||
        getGamePuzzleNum(gameId);
      if (todayPuzzleNum > 0) {
        const benchResult =
          data.todayResult || new FootyStorage(gameId).getPuzzleResult(todayPuzzleNum, false);
        fetchDailyBenchmark(gameId, todayPuzzleNum, { surface: 'stats_modal' })
          .then((bench) => {
            if (benchReqSeq !== statsBenchmarkSeq || !bench) return;
            const benchEl =
              $id('stats-community-benchmark') ||
              modal.querySelector?.('#stats-community-benchmark');
            if (!benchEl) return;
            const html = renderCommunityBenchmarkHtml(bench, {
              gameId,
              puzzleNum: todayPuzzleNum,
              score: benchResult?.score,
              maxScore: benchResult?.maxScore,
            });
            if (!html) return;
            benchEl.innerHTML = html;
            benchEl.classList?.remove('hidden');
            trackEvent('community_benchmark_render', {
              gameId,
              puzzleNum: todayPuzzleNum,
              surface: 'stats_modal',
              reason: bench.ready ? 'ready' : 'low_sample',
              method: bench._fromCache ? 'cache_hit' : 'network',
              locale: lang,
            });

            if (bench.ready && data.totalDistributed > 0 && Number(bench.maxScore) > 0) {
              const legendEl =
                $id('stats-community-avg-legend') ||
                modal.querySelector?.('#stats-community-avg-legend');
              legendEl?.classList?.remove('hidden');
              const barsWrap = $id('stats-bars-wrap') || modal.querySelector?.('#stats-bars-wrap');
              if (barsWrap && typeof document.createElement === 'function') {
                const ratio = Math.max(
                  0.12,
                  Math.min(0.94, Number(bench.avgScore) / Number(bench.maxScore))
                );
                const marker = $el('div');
                marker.className = 'fa-stats-avg-marker';
                marker.setAttribute('aria-hidden', 'true');
                marker.style.left = `calc(3.975rem + (100% - 3.975rem) * ${ratio.toFixed(3)})`;
                barsWrap.appendChild?.(marker);
              }
            }
          })
          .catch(() => {});
      }
    }
  }

  function initStatsModal() {
    if (typeof document === 'undefined') return;
    const gameId = resolveStatsGameId();
    if (!gameId || $id('stats-btn')) return;

    const btnAria = statsT('stats_btn_aria', 'View statistics');
    const btnTitle = statsT('stats_title', 'Statistics');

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

    if (gameId !== 'lobby') {
      const htpBtn = $id('how-to-play-btn');
      if (!htpBtn || !htpBtn.parentNode) return;
      htpBtn.parentNode.insertBefore(statsBtn, htpBtn);
      return;
    }

    for (const [id, after] of [
      ['fa-settings-btn', 0],
      ['lang-switcher', 1],
      ['nav-back-lobby', 0],
    ]) {
      const anchor = $id(id);
      if (anchor?.parentNode) {
        anchor.parentNode.insertBefore(statsBtn, after ? anchor.nextSibling || null : anchor);
        return;
      }
    }
    const header = document.querySelector?.('header');
    if (!header) return;
    const target =
      header.querySelector?.(':scope > div:last-child, :scope > nav:last-child') || header;
    target.appendChild?.(statsBtn);
  }

  // ── Module: src/footy-ui/js/reminders.js ──
  // Client-side recurring daily reminders: VAPID Web Push + calendar fallbacks (.ics RFC 5545 & Google Calendar)

  const REMINDER_PREFS_STORAGE_KEY = 'footy_v2_reminder_prefs';
  const DEFAULT_REMINDER_TIME = '09:00';
  const PUSH_API_ORIGIN = 'https://push.playmaker.best';
  const PUSH_FETCH_TIMEOUT_MS = 8000;
  // Public VAPID applicationServerKey (base64url-encoded 65-byte uncompressed P-256 point).
  // Must be injected at build time (PLAYMAKER_VAPID_PUBLIC_KEY), runtime (window.__FA_VAPID_PUBLIC_KEY__),
  // or fetched from GET /api/push/config.
  const PUSH_VAPID_PUBLIC_KEY = '';
  // Known public Google Web Push Codelab key — rejected fail-closed so unconfigured builds never ship it.
  const DUMMY_CODELAB_VAPID_KEY = [
    'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LF',
    'gDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
  ].join('');
  const VAPID_BASE64URL_RE = /^[A-Za-z0-9_-]{20,}$/;
  let _cachedVapidPublicKey = '';
  const REMINDER_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
  const REMINDER_UTC_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const REMINDER_DURATION_MINUTES = 15;
  const ICS_FILENAME = 'playmaker-daily-reminder.ics';
  let _memoryReminderPrefs = null;
  let _inFlightPlayedSyncDate = '';
  let _playedRecoveryAttempted = false;

  function normalizeReminderTime(raw) {
    const s = typeof raw === 'string' ? raw.trim() : '';
    return REMINDER_TIME_RE.test(s) ? s : DEFAULT_REMINDER_TIME;
  }

  function _normalizeReminderPrefs(raw) {
    const out = {
      time: normalizeReminderTime(raw?.time),
      addedAt: typeof raw?.addedAt === 'string' && raw.addedAt ? raw.addedAt : null,
    };
    if (raw?.pushEnabled) out.pushEnabled = true;
    if (typeof raw?.pushEndpoint === 'string' && raw.pushEndpoint) {
      out.pushEndpoint = raw.pushEndpoint;
    }
    if (typeof raw?.timeZone === 'string' && raw.timeZone) {
      out.timeZone = raw.timeZone;
    }
    if (
      typeof raw?.lastSyncedPlayedUtcDate === 'string' &&
      REMINDER_UTC_DATE_RE.test(raw.lastSyncedPlayedUtcDate)
    ) {
      out.lastSyncedPlayedUtcDate = raw.lastSyncedPlayedUtcDate;
    }
    return out;
  }

  function getReminderPrefs() {
    try {
      if (typeof localStorage !== 'undefined' && typeof localStorage?.getItem === 'function') {
        const raw = localStorage.getItem(REMINDER_PREFS_STORAGE_KEY);
        if (raw) return { ...(_memoryReminderPrefs = _normalizeReminderPrefs(JSON.parse(raw))) };
        return { ...(_memoryReminderPrefs = { time: DEFAULT_REMINDER_TIME, addedAt: null }) };
      }
    } catch (_) {}
    return { ...(_memoryReminderPrefs || { time: DEFAULT_REMINDER_TIME, addedAt: null }) };
  }

  function setReminderPrefs(partial) {
    const next = (_memoryReminderPrefs = _normalizeReminderPrefs({
      ...getReminderPrefs(),
      ...(partial || {}),
    }));
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage?.setItem(REMINDER_PREFS_STORAGE_KEY, JSON.stringify(next));
      }
    } catch (_) {}
    return { ...next };
  }

  const _remLang = (o) =>
    typeof o === 'boolean'
      ? o
        ? 'es'
        : 'en'
      : typeof o === 'string' && o
        ? getLocale(o)
        : o?.lang
          ? getLocale(o.lang)
          : typeof o?.isEs === 'boolean'
            ? o.isEs
              ? 'es'
              : 'en'
            : getLocale();

  const _pickRem = (l, en, es, pt) => (l === 'es' ? es : l === 'pt' ? pt : en);

  function getReminderSiteUrl(langOrIsEs = getLocale(), opts = {}) {
    const lang = _remLang(langOrIsEs);
    const base = `https://playmaker.best${getLocalePrefix(lang)}/`;
    const raw = typeof opts === 'string' ? opts : (opts?.utm_content ?? opts?.utmContent);
    const content = typeof raw === 'string' ? raw.trim() : '';
    return `${base}?utm_source=calendar_reminder&utm_medium=retention&utm_campaign=daily_reminder${content ? `&utm_content=${encodeURIComponent(content)}` : ''}`;
  }

  function escapeIcsText(value) {
    return String(value ?? '')
      .replace(/\\/g, '\\\\')
      .replace(/\r\n|\r|\n/g, '\\n')
      .replace(/([;,])/g, '\\$1');
  }

  function foldIcsLine(line, maxOctets = 75) {
    const out = [];
    let cur = '';
    let octets = 0;

    for (const ch of String(line || '')) {
      const cp = ch.codePointAt(0);
      const b = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
      if (octets + b > maxOctets && cur) {
        out.push(cur);
        cur = ' ' + ch;
        octets = 1 + b;
      } else {
        cur += ch;
        octets += b;
      }
    }
    if (cur || !out.length) out.push(cur);
    return out.join('\r\n');
  }

  const _p2 = (n) => String(n).padStart(2, '0');
  const IANA_TZ_RE = /^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)*$/;

  function resolveLocalTimeZone(explicitTz) {
    if (typeof explicitTz === 'string') {
      const t = explicitTz.trim();
      return t && IANA_TZ_RE.test(t) ? t : '';
    }
    try {
      const tz =
        typeof Intl !== 'undefined' &&
        typeof Intl.DateTimeFormat === 'function' &&
        Intl.DateTimeFormat().resolvedOptions?.().timeZone;
      return typeof tz === 'string' && IANA_TZ_RE.test(tz.trim()) ? tz.trim() : '';
    } catch (_) {
      return '';
    }
  }

  function formatLocalUtcResetTime(opts = {}) {
    const lang = _remLang(opts);
    const tz = resolveLocalTimeZone(opts.timeZone);
    const now =
      opts.now instanceof Date && !Number.isNaN(opts.now.getTime()) ? opts.now : new Date();
    const nextUtcMidnight = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0)
    );
    let localTime = '';
    try {
      if (typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function') {
        const fmtOpts = { hour: '2-digit', minute: '2-digit' };
        if (tz) fmtOpts.timeZone = tz;
        const fmtLocale = lang === 'pt' ? 'pt-BR' : lang === 'es' ? 'es-ES' : 'en-US';
        localTime = new Intl.DateTimeFormat(fmtLocale, fmtOpts).format(nextUtcMidnight);
      }
    } catch (_) {
      localTime = `${_p2(nextUtcMidnight.getHours())}:${_p2(nextUtcMidnight.getMinutes())}`;
    }
    const label = localTime
      ? `00:00 UTC (${localTime} ${_pickRem(lang, 'local', 'hora local', 'horário local')})`
      : '00:00 UTC';
    return { localTime, timeZone: tz, label };
  }

  function _fmtDt(d, utc) {
    const g = (k) => d[`get${utc ? 'UTC' : ''}${k}`]();
    return `${g('FullYear')}${_p2(g('Month') + 1)}${_p2(g('Date'))}T${_p2(g('Hours'))}${_p2(g('Minutes'))}${_p2(g('Seconds'))}${utc ? 'Z' : ''}`;
  }

  function _resolveReminderDates(time, now = new Date()) {
    const normalized = normalizeReminderTime(time);
    const [h, m] = normalized.split(':').map(Number);
    const base = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
    const y = base.getFullYear();
    const mo = base.getMonth();
    let day = base.getDate();
    let start = new Date(y, mo, day, h, m, 0, 0);
    if (start <= base) {
      start = new Date(y, mo, ++day, h, m, 0, 0);
    }
    return {
      normalized,
      base,
      start,
      end: new Date(y, mo, day, h, m + REMINDER_DURATION_MINUTES, 0, 0),
    };
  }

  function _resolveReminderCopy(opts = {}, defaultUtmContent = '') {
    const lang = _remLang(opts);
    const url =
      opts.url ||
      getReminderSiteUrl(lang, {
        utm_content: opts.utm_content ?? opts.utmContent ?? defaultUtmContent,
      });
    const title =
      opts.title ||
      _pickRem(
        lang,
        'Playmaker Daily Football Trivia',
        'Playmaker Trivia Diario de Fútbol',
        'Playmaker Quiz Diário de Futebol'
      );
    const resetInfo = formatLocalUtcResetTime({ lang, timeZone: opts.timeZone, now: opts.now });
    const activeModeCount =
      typeof getActiveDailyGameCount === 'function'
        ? getActiveDailyGameCount()
        : typeof window !== 'undefined' &&
            typeof window.FootyUI?.getActiveDailyGameCount === 'function'
          ? window.FootyUI.getActiveDailyGameCount()
          : 14;
    const description =
      opts.description ||
      `${_pickRem(
        lang,
        `Play today's ${activeModeCount} daily games before`,
        `Juega los ${activeModeCount} retos diarios antes de`,
        `Jogue os ${activeModeCount} desafios diários antes de`
      )} ${resetInfo.label}: ${url}`;
    return {
      lang,
      url,
      title,
      description,
      timeZone: resetInfo.timeZone,
      resetLabel: resetInfo.label,
    };
  }

  function buildDailyReminderIcs(opts = {}) {
    const { lang, url, title, description } = _resolveReminderCopy(opts, 'ics');
    const { base, start, end } = _resolveReminderDates(
      opts.time ?? getReminderPrefs().time,
      opts.now
    );
    const dtStartLine = `DTSTART:${_fmtDt(start)}`;
    const dtEndLine = `DTEND:${_fmtDt(end)}`;
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Playmaker//Daily Football Trivia Reminders//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      `UID:playmaker-daily-reminder-${lang}@playmaker.best`,
      `DTSTAMP:${_fmtDt(base, 1)}`,
      dtStartLine,
      dtEndLine,
      'RRULE:FREQ=DAILY',
      `SUMMARY:${escapeIcsText(title)}`,
      `DESCRIPTION:${escapeIcsText(description)}`,
      `URL:${url}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:PT0M',
      `DESCRIPTION:${escapeIcsText(opts.alarmDescription || title)}`,
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR',
    ];
    return lines.map((line) => foldIcsLine(line)).join('\r\n') + '\r\n';
  }

  function buildGoogleCalendarUrl(opts = {}) {
    const { title, description, timeZone } = _resolveReminderCopy(opts, 'gcal');
    const { start, end } = _resolveReminderDates(opts.time ?? getReminderPrefs().time, opts.now);
    const enc = encodeURIComponent;
    const ctzParam = timeZone ? `&ctz=${enc(timeZone)}` : '';
    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${enc(title)}&details=${enc(description)}&dates=${enc(`${_fmtDt(start)}/${_fmtDt(end)}`)}&recur=${enc('RRULE:FREQ=DAILY')}${ctzParam}`;
  }

  function _resolveEntrySource(opts) {
    return (
      (typeof opts?.entry_source === 'string' && opts.entry_source.trim()) ||
      (typeof opts?.entrySource === 'string' && opts.entrySource.trim()) ||
      ''
    );
  }

  function _finishReminderAction(opts, lang, time, method, evName, msg) {
    setReminderPrefs({ time, addedAt: new Date().toISOString() });
    FootyAnnouncer.announce(msg, 'polite');
    const entrySource = _resolveEntrySource(opts);
    trackEvent(
      evName,
      entrySource ? { method, value: time, entry_source: entrySource } : { method, value: time }
    );
  }

  function downloadDailyReminderIcs(opts = {}) {
    const lang = _remLang(opts);
    const time = normalizeReminderTime(opts.time ?? getReminderPrefs().time);
    const ics = buildDailyReminderIcs({ ...opts, time, lang });

    if (
      typeof document !== 'undefined' &&
      typeof Blob === 'function' &&
      typeof URL !== 'undefined'
    ) {
      const objectUrl = URL.createObjectURL?.(
        new Blob([ics], { type: 'text/calendar;charset=utf-8' })
      );
      if (objectUrl) {
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = ICS_FILENAME;
        link.style.display = 'none';
        document.body?.appendChild?.(link);
        link.click?.();
        link.remove?.();
        if (typeof setTimeout === 'function')
          setTimeout(() => URL.revokeObjectURL?.(objectUrl), 1000);
        else URL.revokeObjectURL?.(objectUrl);
      }
    }

    _finishReminderAction(
      opts,
      lang,
      time,
      'ics',
      'daily_reminder_ics_download',
      _pickRem(
        lang,
        'Daily reminder downloaded.',
        'Recordatorio diario descargado.',
        'Lembrete diário baixado.'
      )
    );
    return ics;
  }

  function openGoogleCalendarReminder(opts = {}) {
    const lang = _remLang(opts);
    const time = normalizeReminderTime(opts.time ?? getReminderPrefs().time);
    const gcalUrl = buildGoogleCalendarUrl({ ...opts, time, lang });

    if (!opts.skipOpen && typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(gcalUrl, '_blank', 'noopener,noreferrer');
    }

    _finishReminderAction(
      opts,
      lang,
      time,
      'gcal',
      'daily_reminder_gcal_click',
      _pickRem(
        lang,
        'Opening Google Calendar.',
        'Abriendo Google Calendar.',
        'Abrindo o Google Agenda.'
      )
    );
    return gcalUrl;
  }

  // ── Web Push Daily Reminders (VAPID, zero-account) ────────────────────────────

  function formatReminderDisplayTime(hhmm, langOrIsEs = getLocale()) {
    const normalized = normalizeReminderTime(hhmm);
    const [h, m] = normalized.split(':').map(Number);
    const lang = _remLang(langOrIsEs);
    if (lang === 'es' || lang === 'pt') return `${_p2(h)}:${_p2(m)}`;
    const suffix = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 || 12;
    return `${_p2(h12)}:${_p2(m)} ${suffix}`;
  }

  function urlBase64ToUint8Array(base64String) {
    const clean = String(base64String || '').trim();
    const padding = '='.repeat((4 - (clean.length % 4)) % 4);
    const base64 = (clean + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw =
      typeof atob === 'function'
        ? atob(base64)
        : typeof globalThis !== 'undefined' && typeof globalThis.Buffer !== 'undefined'
          ? globalThis.Buffer.from(base64, 'base64').toString('binary')
          : '';
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      out[i] = raw.charCodeAt(i);
    }
    return out;
  }

  function _remGetUA() {
    return typeof navigator !== 'undefined' ? String(navigator.userAgent || '').toLowerCase() : '';
  }

  function isIOSNonStandalone() {
    const ua = _remGetUA();
    const maxTouch = typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0;
    const isIOS = /iphone|ipad|ipod/.test(ua) || (/macintosh/.test(ua) && maxTouch > 1);
    if (!isIOS) return false;
    const standalone =
      getDisplayMode() === 'standalone' ||
      Boolean(typeof runtimeState !== 'undefined' && runtimeState?._pi);
    return !standalone;
  }

  function _resolvePushApiOrigin(explicitOrigin) {
    if (typeof explicitOrigin === 'string' && explicitOrigin.trim()) {
      return explicitOrigin.trim().replace(/\/+$/, '');
    }
    if (
      typeof window !== 'undefined' &&
      typeof window.__FA_PUSH_API_URL__ === 'string' &&
      window.__FA_PUSH_API_URL__.trim()
    ) {
      return window.__FA_PUSH_API_URL__.trim().replace(/\/+$/, '');
    }
    return PUSH_API_ORIGIN;
  }

  function _resolveTimeoutMs(explicitTimeoutMs) {
    return Number.isFinite(explicitTimeoutMs) && explicitTimeoutMs > 0
      ? explicitTimeoutMs
      : PUSH_FETCH_TIMEOUT_MS;
  }

  async function _fetchWithTimeout(fetchFn, url, init = {}, timeoutMs = PUSH_FETCH_TIMEOUT_MS) {
    const effectiveTimeout = _resolveTimeoutMs(timeoutMs);
    if (typeof AbortController !== 'function') {
      return await fetchFn(url, init);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      try {
        controller.abort();
      } catch (_) {}
    }, effectiveTimeout);
    try {
      return await fetchFn(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  function _resolveLocalVapidPublicKey(explicitKey) {
    if (typeof explicitKey === 'string' && explicitKey.trim()) return explicitKey.trim();
    if (
      typeof window !== 'undefined' &&
      typeof window.__FA_VAPID_PUBLIC_KEY__ === 'string' &&
      window.__FA_VAPID_PUBLIC_KEY__.trim()
    ) {
      return window.__FA_VAPID_PUBLIC_KEY__.trim();
    }
    if (_cachedVapidPublicKey) return _cachedVapidPublicKey;
    if (PUSH_VAPID_PUBLIC_KEY) return PUSH_VAPID_PUBLIC_KEY;
    return '';
  }

  async function _resolveVapidPublicKey(explicitKey, opts = {}) {
    const localKey = _resolveLocalVapidPublicKey(explicitKey);
    if (localKey) return localKey;

    const fetchFn = opts.fetchFn;
    const apiOrigin = opts.apiOrigin || _resolvePushApiOrigin(opts.explicitApiOrigin);
    if (fetchFn && !opts.skipNetwork) {
      const res = await _fetchWithTimeout(
        fetchFn,
        `${apiOrigin}/api/push/config`,
        { method: 'GET', headers: { Accept: 'application/json' } },
        opts.timeoutMs
      );
      if (res && res.ok && typeof res.json === 'function') {
        const data = await res.json();
        const key = typeof data?.vapidPublicKey === 'string' ? data.vapidPublicKey.trim() : '';
        if (key && isValidVapidPublicKey(key)) {
          _cachedVapidPublicKey = key;
          return key;
        }
      }
    }
    return '';
  }

  function isValidVapidPublicKey(key) {
    if (typeof key !== 'string') return false;
    const trimmed = key.trim();
    if (!trimmed || trimmed === DUMMY_CODELAB_VAPID_KEY) return false;
    if (/^REPLACE_WITH_/i.test(trimmed)) return false;
    return VAPID_BASE64URL_RE.test(trimmed);
  }

  function isValidPushApiOrigin(origin) {
    if (typeof origin !== 'string' || !origin.trim()) return false;
    try {
      const parsed = new URL(origin.trim());
      if (parsed.protocol === 'https:') return Boolean(parsed.hostname);
      if (
        parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
      ) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  function getPushSupportState(opts = {}) {
    const hasNotif = typeof Notification !== 'undefined';
    const currentPermission = hasNotif ? Notification.permission || 'default' : 'unsupported';
    const vapidKey = _resolveLocalVapidPublicKey(opts?.vapidPublicKey);
    const apiOrigin = _resolvePushApiOrigin(opts?.apiOrigin);
    const hasLocalVapidKey = Boolean(vapidKey);
    const vapidKeyOk = hasLocalVapidKey
      ? isValidVapidPublicKey(vapidKey)
      : Boolean(opts?.allowRemoteVapidKey);
    if (!vapidKeyOk || !isValidPushApiOrigin(apiOrigin)) {
      return {
        supported: false,
        permission: currentPermission,
        isIOSNonStandalone: false,
        reason: 'unconfigured',
      };
    }
    if (isIOSNonStandalone()) {
      return {
        supported: false,
        permission: 'default',
        isIOSNonStandalone: true,
        reason: 'ios_not_standalone',
      };
    }
    const hasSw = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
    const hasPush =
      typeof PushManager !== 'undefined' ||
      (typeof window !== 'undefined' && typeof window.PushManager !== 'undefined');
    if (!hasNotif || !hasSw || !hasPush) {
      return {
        supported: false,
        permission: currentPermission,
        isIOSNonStandalone: false,
        reason: 'unsupported',
      };
    }
    const permission = Notification.permission || 'default';
    return {
      supported: true,
      permission,
      isIOSNonStandalone: false,
      reason: permission === 'denied' ? 'permission_denied' : 'ready',
    };
  }

  async function _getPushRegistration() {
    if (typeof navigator === 'undefined' || !navigator.serviceWorker) return null;
    if (typeof navigator.serviceWorker.getRegistration === 'function') {
      const existing = await navigator.serviceWorker.getRegistration();
      if (existing) return existing;
    }
    if (navigator.serviceWorker.ready) {
      return await navigator.serviceWorker.ready;
    }
    return null;
  }

  function _serializeSubscriptionKeys(subscription) {
    const json = typeof subscription?.toJSON === 'function' ? subscription.toJSON() : null;
    const endpoint = String(json?.endpoint || subscription?.endpoint || '').trim();
    const p256dh = String(json?.keys?.p256dh || '').trim();
    const auth = String(json?.keys?.auth || '').trim();
    return { endpoint, keys: { p256dh, auth } };
  }

  function _toUint8Array(value) {
    if (!value) return null;
    if (value instanceof Uint8Array) return value;
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    if (value instanceof ArrayBuffer) {
      return new Uint8Array(value);
    }
    return null;
  }

  function doesSubscriptionMatchVapidKey(subscription, vapidPublicKey) {
    if (!subscription || typeof vapidPublicKey !== 'string' || !vapidPublicKey.trim()) {
      return false;
    }
    const rawKey =
      subscription?.options?.applicationServerKey ?? subscription?.applicationServerKey;
    const existingBytes = _toUint8Array(rawKey);
    if (!existingBytes || existingBytes.length === 0) {
      return false;
    }
    let expectedBytes;
    try {
      expectedBytes = urlBase64ToUint8Array(vapidPublicKey);
    } catch (_) {
      return false;
    }
    if (!expectedBytes || expectedBytes.length !== existingBytes.length) {
      return false;
    }
    for (let i = 0; i < expectedBytes.length; i += 1) {
      if (existingBytes[i] !== expectedBytes[i]) return false;
    }
    return true;
  }

  function _hasMismatchedVapidKey(subscription, vapidPublicKey) {
    if (!subscription || typeof vapidPublicKey !== 'string' || !vapidPublicKey.trim()) {
      return false;
    }
    const hasOptionsKey =
      subscription.options != null &&
      typeof subscription.options === 'object' &&
      'applicationServerKey' in subscription.options;
    const hasDirectKey = 'applicationServerKey' in subscription;
    if (!hasOptionsKey && !hasDirectKey) {
      return false;
    }
    return !doesSubscriptionMatchVapidKey(subscription, vapidPublicKey);
  }

  function handlePushSubscriptionRotated(data) {
    if (!data || data.type !== 'PUSH_SUBSCRIPTION_ROTATED') {
      return { ok: false, reason: 'ignored' };
    }
    const endpoint = typeof data.endpoint === 'string' ? data.endpoint.trim() : '';
    if (!endpoint) {
      return { ok: false, reason: 'invalid_endpoint' };
    }
    const current = getReminderPrefs();
    if (!current.pushEnabled) {
      return { ok: false, reason: 'not_enabled' };
    }
    if (current.pushEndpoint === endpoint) {
      return { ok: true, unchanged: true, endpoint, prefs: current };
    }
    const prefs = setReminderPrefs({ pushEndpoint: endpoint });
    return { ok: true, endpoint, prefs };
  }

  let _swRotationListenerBound = false;
  function initPushRotationMessageListener() {
    if (_swRotationListenerBound) return;
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : null;
    if (!sw || typeof sw.addEventListener !== 'function') return;
    _swRotationListenerBound = true;
    sw.addEventListener('message', (event) => {
      if (event?.data?.type === 'PUSH_SUBSCRIPTION_ROTATED') {
        handlePushSubscriptionRotated(event.data);
      }
    });
  }
  initPushRotationMessageListener();

  function _resolvePlayedTodayUtcDate(opts = {}) {
    const explicit =
      typeof opts.lastPlayedUtcDate === 'string' ? opts.lastPlayedUtcDate.trim() : '';
    if (explicit && REMINDER_UTC_DATE_RE.test(explicit)) {
      return explicit;
    }
    try {
      const progressApi =
        (typeof window !== 'undefined' && window.FootyDailyProgress) ||
        (typeof FootyDailyProgress !== 'undefined' ? FootyDailyProgress : null) ||
        (typeof window !== 'undefined' ? window.FootyUI?.FootyDailyProgress : null);
      if (progressApi && typeof progressApi.getSnapshot === 'function') {
        const snap = progressApi.getSnapshot({ context: 'hub' });
        if (snap && snap.completed > 0) {
          const now =
            opts.now instanceof Date && !Number.isNaN(opts.now.getTime()) ? opts.now : new Date();
          return now.toISOString().slice(0, 10);
        }
      }
    } catch (_) {}
    return '';
  }

  function enablePushReminders(opts = {}) {
    return (async () => {
      const lang = _remLang(opts);
      const time = normalizeReminderTime(opts.time ?? getReminderPrefs().time);
      const entrySource = _resolveEntrySource(opts);
      const support = getPushSupportState({
        vapidPublicKey: opts.vapidPublicKey,
        apiOrigin: opts.apiOrigin,
        allowRemoteVapidKey: !opts.skipNetwork,
      });

      if (support.reason === 'unconfigured') {
        return { ok: false, reason: 'unconfigured' };
      }

      if (support.isIOSNonStandalone) {
        const evParams = { method: 'web_push', reason: 'ios_not_standalone' };
        if (entrySource) evParams.entry_source = entrySource;
        trackEvent('daily_reminder_push_denied', evParams);
        return { ok: false, reason: 'ios_not_standalone' };
      }

      if (!support.supported) {
        const evParams = { method: 'web_push', reason: 'unsupported' };
        if (entrySource) evParams.entry_source = entrySource;
        trackEvent('daily_reminder_push_denied', evParams);
        return { ok: false, reason: 'unsupported' };
      }

      if (support.permission === 'denied') {
        const evParams = { method: 'web_push', reason: 'permission_denied' };
        if (entrySource) evParams.entry_source = entrySource;
        trackEvent('daily_reminder_push_denied', evParams);
        return { ok: false, reason: 'permission_denied' };
      }

      if (!opts.skipNetwork && typeof navigator !== 'undefined' && navigator.onLine === false) {
        return { ok: false, reason: 'offline' };
      }

      let permission = support.permission;
      if (permission !== 'granted') {
        try {
          permission = await Notification.requestPermission();
        } catch (_) {
          permission = 'denied';
        }
      }

      if (permission !== 'granted') {
        const reason = permission === 'denied' ? 'permission_denied' : 'permission_dismissed';
        const evParams = { method: 'web_push', reason };
        if (entrySource) evParams.entry_source = entrySource;
        trackEvent('daily_reminder_push_denied', evParams);
        return { ok: false, reason, permission };
      }

      let sub = null;
      let createdSubscription = false;
      const cleanupCreatedSubscription = async () => {
        if (createdSubscription && sub && typeof sub.unsubscribe === 'function') {
          try {
            await sub.unsubscribe();
          } catch (_) {}
        }
      };

      try {
        const reg = await _getPushRegistration();
        if (!reg || !reg.pushManager) {
          return { ok: false, reason: 'sw_unavailable' };
        }

        const timeZone = resolveLocalTimeZone(opts.timeZone) || 'UTC';
        const locale = lang;
        const apiOrigin = _resolvePushApiOrigin(opts.apiOrigin);
        const fetchFn =
          typeof opts.fetchImpl === 'function'
            ? opts.fetchImpl
            : typeof fetch === 'function'
              ? fetch
              : null;

        const vapidKey = await _resolveVapidPublicKey(opts.vapidPublicKey, {
          apiOrigin,
          fetchFn,
          skipNetwork: opts.skipNetwork,
          timeoutMs: opts.timeoutMs,
        });
        if (!vapidKey) {
          return { ok: false, reason: 'vapid_unavailable' };
        }

        sub = await reg.pushManager.getSubscription();
        if (sub && _hasMismatchedVapidKey(sub, vapidKey)) {
          if (typeof sub.unsubscribe === 'function') {
            try {
              await sub.unsubscribe();
            } catch (_) {}
          }
          sub = null;
        }
        if (!sub) {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapidKey),
          });
          createdSubscription = Boolean(sub);
        }

        const serialized = _serializeSubscriptionKeys(sub);
        if (!serialized.endpoint || !serialized.keys.p256dh || !serialized.keys.auth) {
          await cleanupCreatedSubscription();
          return { ok: false, reason: 'subscription_invalid' };
        }

        const lastPlayedUtcDate = _resolvePlayedTodayUtcDate(opts);
        const subscribePayload = {
          endpoint: serialized.endpoint,
          keys: serialized.keys,
          time,
          timeZone,
          locale,
        };
        if (lastPlayedUtcDate) {
          subscribePayload.lastPlayedUtcDate = lastPlayedUtcDate;
        }

        if (fetchFn && !opts.skipNetwork) {
          let res;
          try {
            res = await _fetchWithTimeout(
              fetchFn,
              `${apiOrigin}/api/push/subscribe`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(subscribePayload),
              },
              opts.timeoutMs
            );
          } catch (err) {
            await cleanupCreatedSubscription();
            if (err?.name === 'AbortError') {
              return { ok: false, reason: 'timeout', error: err?.message || 'Request timed out' };
            }
            return { ok: false, reason: 'network_error', error: err?.message || String(err) };
          }
          if (!res || !res.ok) {
            await cleanupCreatedSubscription();
            return { ok: false, reason: 'api_error', status: res?.status || 0 };
          }
        }

        const prefsPatch = {
          time,
          addedAt: new Date().toISOString(),
          pushEnabled: true,
          pushEndpoint: serialized.endpoint,
          timeZone,
        };
        if (lastPlayedUtcDate && fetchFn && !opts.skipNetwork) {
          prefsPatch.lastSyncedPlayedUtcDate = lastPlayedUtcDate;
        }
        const prefs = setReminderPrefs(prefsPatch);

        const displayTime = formatReminderDisplayTime(time, lang);
        FootyAnnouncer.announce(
          _pickRem(
            lang,
            `Daily push notifications enabled for ${displayTime}.`,
            `Notificaciones push diarias activadas para las ${displayTime}.`,
            `Notificações push diárias ativadas para ${displayTime}.`
          ),
          'polite'
        );

        const evParams = { method: 'web_push', value: time };
        if (entrySource) evParams.entry_source = entrySource;
        trackEvent('daily_reminder_push_enabled', evParams);

        return { ok: true, time, timeZone, locale, endpoint: serialized.endpoint, prefs };
      } catch (err) {
        await cleanupCreatedSubscription();
        if (err?.name === 'AbortError') {
          return { ok: false, reason: 'timeout', error: err?.message || 'Request timed out' };
        }
        return { ok: false, reason: 'subscribe_failed', error: err?.message || String(err) };
      }
    })();
  }

  function updatePushReminderSchedule(opts = {}) {
    return (async () => {
      const current = getReminderPrefs();
      if (!current.pushEnabled) return { ok: false, reason: 'not_enabled' };

      const support = getPushSupportState({
        vapidPublicKey: opts.vapidPublicKey,
        apiOrigin: opts.apiOrigin,
        allowRemoteVapidKey: !opts.skipNetwork,
      });
      if (support.reason === 'unconfigured') {
        return { ok: false, reason: 'unconfigured' };
      }

      if (!opts.skipNetwork && typeof navigator !== 'undefined' && navigator.onLine === false) {
        return { ok: false, reason: 'offline' };
      }

      const lang = _remLang(opts);
      const time = normalizeReminderTime(opts.time ?? current.time);
      const timeZone = resolveLocalTimeZone(opts.timeZone) || current.timeZone || 'UTC';
      const locale = lang;
      const apiOrigin = _resolvePushApiOrigin(opts.apiOrigin);
      const fetchFn =
        typeof opts.fetchImpl === 'function'
          ? opts.fetchImpl
          : typeof fetch === 'function'
            ? fetch
            : null;

      let serialized = {
        endpoint: '',
        keys: { p256dh: '', auth: '' },
      };
      let reg = null;
      let createdSubscription = null;
      const cleanupCreatedSubscription = async () => {
        if (createdSubscription && typeof createdSubscription.unsubscribe === 'function') {
          try {
            await createdSubscription.unsubscribe();
          } catch (_) {}
        }
      };
      let vapidKey = '';
      try {
        vapidKey = await _resolveVapidPublicKey(opts.vapidPublicKey, {
          apiOrigin,
          fetchFn,
          skipNetwork: opts.skipNetwork,
          timeoutMs: opts.timeoutMs,
        });
      } catch (_) {}

      try {
        reg = await _getPushRegistration();
        let sub = await reg?.pushManager?.getSubscription?.();
        if (sub && vapidKey && _hasMismatchedVapidKey(sub, vapidKey)) {
          if (typeof sub.unsubscribe === 'function') {
            try {
              await sub.unsubscribe();
            } catch (_) {}
          }
          sub = null;
        }
        if (sub) serialized = _serializeSubscriptionKeys(sub);
      } catch (_) {}

      const hasValidKeys = (s) => Boolean(s?.endpoint && s?.keys?.p256dh && s?.keys?.auth);

      // If subscription or encryption keys are missing (e.g. after clearing site data or VAPID rotation),
      // attempt a clean re-subscription when permission is already granted.
      if (
        !hasValidKeys(serialized) &&
        reg?.pushManager &&
        typeof reg.pushManager.subscribe === 'function' &&
        support.permission === 'granted'
      ) {
        try {
          if (!vapidKey) {
            vapidKey = await _resolveVapidPublicKey(opts.vapidPublicKey, {
              apiOrigin,
              fetchFn,
              skipNetwork: opts.skipNetwork,
              timeoutMs: opts.timeoutMs,
            });
          }
          if (vapidKey) {
            const resub = await reg.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: urlBase64ToUint8Array(vapidKey),
            });
            if (resub) {
              createdSubscription = resub;
              serialized = _serializeSubscriptionKeys(resub);
            }
          }
        } catch (_) {}
      }

      if (!hasValidKeys(serialized)) {
        await cleanupCreatedSubscription();
        return {
          ok: false,
          reason: serialized.endpoint ? 'missing_subscription_keys' : 'missing_subscription',
        };
      }

      if (fetchFn && !opts.skipNetwork) {
        try {
          const res = await _fetchWithTimeout(
            fetchFn,
            `${apiOrigin}/api/push/subscribe`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                endpoint: serialized.endpoint,
                keys: serialized.keys,
                time,
                timeZone,
                locale,
              }),
            },
            opts.timeoutMs
          );
          if (!res || !res.ok) {
            await cleanupCreatedSubscription();
            return { ok: false, reason: 'api_error', status: res?.status || 0 };
          }
        } catch (err) {
          await cleanupCreatedSubscription();
          if (err?.name === 'AbortError') {
            return { ok: false, reason: 'timeout', error: err?.message || 'Request timed out' };
          }
          return { ok: false, reason: 'network_error', error: err?.message || String(err) };
        }
      }

      const prefs = setReminderPrefs({
        time,
        timeZone,
        pushEnabled: true,
        pushEndpoint: serialized.endpoint,
      });
      return { ok: true, time, timeZone, locale, prefs };
    })();
  }

  function disablePushReminders(opts = {}) {
    return (async () => {
      const lang = _remLang(opts);
      const current = getReminderPrefs();
      const time = normalizeReminderTime(opts.time ?? current.time);
      const entrySource = _resolveEntrySource(opts);
      let endpoint = current.pushEndpoint || '';

      try {
        const reg = await _getPushRegistration();
        const sub = await reg?.pushManager?.getSubscription?.();
        if (sub) {
          if (!endpoint && sub.endpoint) endpoint = sub.endpoint;
          await sub.unsubscribe();
        }
      } catch (_) {}

      const apiOrigin = _resolvePushApiOrigin(opts.apiOrigin);
      const fetchFn =
        typeof opts.fetchImpl === 'function'
          ? opts.fetchImpl
          : typeof fetch === 'function'
            ? fetch
            : null;

      if (endpoint && fetchFn && !opts.skipNetwork) {
        try {
          await _fetchWithTimeout(
            fetchFn,
            `${apiOrigin}/api/push/unsubscribe`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ endpoint }),
            },
            opts.timeoutMs
          );
        } catch (_) {}
      }

      const prefs = setReminderPrefs({
        pushEnabled: false,
        pushEndpoint: null,
        addedAt: null,
        lastSyncedPlayedUtcDate: null,
      });

      FootyAnnouncer.announce(
        _pickRem(
          lang,
          'Daily push notifications disabled.',
          'Notificaciones push diarias desactivadas.',
          'Notificações push diárias desativadas.'
        ),
        'polite'
      );

      const evParams = { method: 'web_push', value: time };
      if (entrySource) evParams.entry_source = entrySource;
      trackEvent('daily_reminder_push_disabled', evParams);

      return { ok: true, prefs };
    })();
  }

  function syncPushPlayedToday(utcDate, opts = {}) {
    return (async () => {
      const rawDate =
        typeof utcDate === 'string' && utcDate.trim()
          ? utcDate.trim()
          : new Date().toISOString().slice(0, 10);
      if (!REMINDER_UTC_DATE_RE.test(rawDate)) {
        return { ok: false, reason: 'invalid_utc_date' };
      }

      const prefs = getReminderPrefs();
      if (!prefs.pushEnabled) {
        return { ok: false, reason: 'not_enabled' };
      }
      if (prefs.lastSyncedPlayedUtcDate === rawDate || _inFlightPlayedSyncDate === rawDate) {
        return { ok: true, skipped: true, reason: 'already_synced', utcDate: rawDate };
      }

      let endpoint = typeof prefs.pushEndpoint === 'string' ? prefs.pushEndpoint.trim() : '';
      if (!endpoint) {
        try {
          const reg = await _getPushRegistration();
          const sub = await reg?.pushManager?.getSubscription?.();
          endpoint = String(sub?.endpoint || '').trim();
        } catch (_) {}
      }
      if (!endpoint) {
        return { ok: false, reason: 'missing_endpoint' };
      }

      const apiOrigin = _resolvePushApiOrigin(opts.apiOrigin);
      if (!isValidPushApiOrigin(apiOrigin)) {
        return { ok: false, reason: 'invalid_origin' };
      }
      const fetchFn =
        typeof opts.fetchImpl === 'function'
          ? opts.fetchImpl
          : typeof fetch === 'function'
            ? fetch
            : null;
      if (!fetchFn || opts.skipNetwork) {
        return { ok: false, reason: 'network_unavailable' };
      }

      _inFlightPlayedSyncDate = rawDate;
      try {
        const res = await _fetchWithTimeout(
          fetchFn,
          `${apiOrigin}/api/push/played`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            keepalive: true,
            body: JSON.stringify({ endpoint, utcDate: rawDate }),
          },
          opts.timeoutMs
        );
        if (!res || !res.ok) {
          return { ok: false, reason: 'api_error', status: res?.status || 0 };
        }

        let data = null;
        if (typeof res.json === 'function') {
          try {
            data = await res.json();
          } catch (_) {
            data = null;
          }
        }

        if (data && data.found === false) {
          const permission =
            typeof Notification !== 'undefined'
              ? Notification.permission || 'default'
              : 'unsupported';
          if (permission === 'denied') {
            setReminderPrefs({
              pushEnabled: false,
              pushEndpoint: null,
              lastSyncedPlayedUtcDate: null,
            });
            return { ok: false, reason: 'permission_denied' };
          }
          if (_playedRecoveryAttempted) {
            return { ok: false, reason: 'subscription_missing' };
          }
          _playedRecoveryAttempted = true;
          if (permission !== 'granted') {
            return { ok: false, reason: 'permission_not_granted' };
          }

          let createdSub = null;
          const cleanupCreatedSub = async () => {
            if (createdSub && typeof createdSub.unsubscribe === 'function') {
              try {
                await createdSub.unsubscribe();
              } catch (_) {}
            }
          };
          try {
            const reg = await _getPushRegistration();
            if (!reg || !reg.pushManager) {
              return { ok: false, reason: 'sw_unavailable' };
            }
            const vapidKey = await _resolveVapidPublicKey(opts.vapidPublicKey, {
              apiOrigin,
              fetchFn,
              timeoutMs: opts.timeoutMs,
            });
            if (!vapidKey) {
              return { ok: false, reason: 'vapid_unavailable' };
            }

            let sub = await reg.pushManager.getSubscription?.();
            if (sub && _hasMismatchedVapidKey(sub, vapidKey)) {
              if (typeof sub.unsubscribe === 'function') {
                try {
                  await sub.unsubscribe();
                } catch (_) {}
              }
              sub = null;
            }
            if (!sub && typeof reg.pushManager.subscribe === 'function') {
              sub = await reg.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(vapidKey),
              });
              createdSub = sub || null;
            }

            const serialized = _serializeSubscriptionKeys(sub);
            if (!serialized.endpoint || !serialized.keys.p256dh || !serialized.keys.auth) {
              await cleanupCreatedSub();
              return { ok: false, reason: 'subscription_invalid' };
            }

            const time = normalizeReminderTime(prefs.time);
            const timeZone =
              resolveLocalTimeZone(prefs.timeZone) || resolveLocalTimeZone() || 'UTC';
            const locale = _remLang(opts);
            const subRes = await _fetchWithTimeout(
              fetchFn,
              `${apiOrigin}/api/push/subscribe`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  endpoint: serialized.endpoint,
                  keys: serialized.keys,
                  time,
                  timeZone,
                  locale,
                }),
              },
              opts.timeoutMs
            );
            if (!subRes || !subRes.ok) {
              await cleanupCreatedSub();
              return { ok: false, reason: 'recovery_failed', status: subRes?.status || 0 };
            }

            setReminderPrefs({
              pushEnabled: true,
              pushEndpoint: serialized.endpoint,
              time,
              timeZone,
            });

            const retryRes = await _fetchWithTimeout(
              fetchFn,
              `${apiOrigin}/api/push/played`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                keepalive: true,
                body: JSON.stringify({ endpoint: serialized.endpoint, utcDate: rawDate }),
              },
              opts.timeoutMs
            );
            if (!retryRes || !retryRes.ok) {
              return { ok: false, reason: 'recovery_played_failed', status: retryRes?.status || 0 };
            }
            let retryData = null;
            if (typeof retryRes.json === 'function') {
              try {
                retryData = await retryRes.json();
              } catch (_) {
                retryData = null;
              }
            }
            if (retryData && retryData.found === false) {
              return { ok: false, reason: 'subscription_missing' };
            }
            setReminderPrefs({ lastSyncedPlayedUtcDate: rawDate });
            return { ok: true, recovered: true, utcDate: rawDate };
          } catch (recoveryErr) {
            await cleanupCreatedSub();
            return {
              ok: false,
              reason: recoveryErr?.name === 'AbortError' ? 'timeout' : 'recovery_failed',
            };
          }
        }

        setReminderPrefs({ lastSyncedPlayedUtcDate: rawDate });
        return { ok: true, utcDate: rawDate };
      } catch (err) {
        return {
          ok: false,
          reason: err?.name === 'AbortError' ? 'timeout' : 'network_error',
        };
      } finally {
        if (_inFlightPlayedSyncDate === rawDate) {
          _inFlightPlayedSyncDate = '';
        }
      }
    })();
  }

  function trackPushLanding(global = typeof window !== 'undefined' ? window : null) {
    try {
      const sp = new URLSearchParams(global?.location?.search || '');
      const ss = global?.sessionStorage;
      const k = 'fa_push_click_tracked';
      if (
        sp.get('utm_source') === 'web_push' &&
        sp.get('utm_campaign') === 'daily_reminder' &&
        !ss?.getItem(k)
      ) {
        ss?.setItem(k, '1');
        trackEvent('daily_reminder_push_click', {
          method: 'web_push',
          entry_source: 'push_notification',
          useBeacon: true,
        });
      }

      if (sp.get('next_unplayed') === '1') {
        const pathname = String(global?.location?.pathname || '/');
        const isLobbyPath = /^\/(?:(?:es|pt)(?:\/(?:index\.html)?)?|index\.html)?$/i.test(pathname);
        if (isLobbyPath) {
          const isOffline = global?.navigator?.onLine === false;
          const progressApi =
            typeof FootyDailyProgress !== 'undefined'
              ? FootyDailyProgress
              : global?.FootyUI?.FootyDailyProgress;
          const hasProgressApi = Boolean(
            progressApi && typeof progressApi.getSnapshot === 'function'
          );
          const snapshot =
            !isOffline && hasProgressApi
              ? progressApi.getSnapshot({ lang: getLocale(), context: 'hub' })
              : null;
          const nextUrl = !snapshot?.allCompleted && snapshot?.nextGame?.url;
          if (!isOffline && nextUrl && global?.location) {
            const target = new URL(nextUrl, global.location.origin || 'https://playmaker.best');
            for (const utmKey of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content']) {
              const val = sp.get(utmKey);
              if (val && !target.searchParams.has(utmKey)) {
                target.searchParams.set(utmKey, val);
              }
            }
            const resolved = `${target.pathname}${target.search}${target.hash}`;
            if (typeof global.location.replace === 'function') {
              global.location.replace(resolved);
            } else {
              global.location.href = resolved;
            }
          } else if (
            (isOffline || hasProgressApi) &&
            typeof global?.history?.replaceState === 'function'
          ) {
            sp.delete('next_unplayed');
            const cleanQs = sp.toString();
            global.history.replaceState(
              null,
              '',
              `${pathname}${cleanQs ? `?${cleanQs}` : ''}${global.location?.hash || ''}`
            );
          }
        }
      }
    } catch (_) {}
  }

  // ── Module: src/footy-ui/js/backup.js ──
  // Zero-sign-up client-side Backup & Restore (compact URL-safe base64 code + JSON export/import)

  const _BACKUP_ARCADE_STREAK_KEY = 'footy_v2_arcade_streak';
  const _BACKUP_MILESTONES_KEY = 'footy_v2_milestones';
  const _BACKUP_PRIVATE_LEAGUES_KEY = 'fa_private_leagues_v1';
  const _BACKUP_LEADERBOARD_NICKNAME_KEY = 'fa_daily_lb_nickname';
  const _BACKUP_PRIVATE_LEAGUE_MAX_JOINED = 10;
  const _BACKUP_LEAGUE_CODE_RE = /^[A-Z0-9]{6}$/;

  const BACKUP_SCHEMA_VERSION = 1;
  const BACKUP_CODE_PREFIX = 'PM1.';
  const MAX_BACKUP_JSON_BYTES = 512 * 1024;
  const MAX_BACKUP_CODE_CHARS = 700 * 1024;
  const MAX_BACKUP_KEYS = 100;

  const ALLOWED_GAME_IDS = new Set(GAMES_REGISTRY.map((g) => g.id));
  const ALLOWED_STATIC_KEYS = new Set([
    _BACKUP_ARCADE_STREAK_KEY,
    'footy_v2_display_prefs',
    'footy_v2_reminder_prefs',
    _BACKUP_MILESTONES_KEY,
    _BACKUP_PRIVATE_LEAGUES_KEY,
    _BACKUP_LEADERBOARD_NICKNAME_KEY,
  ]);
  const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const LEAGUE_KEY_RE = /^footy_v2_([a-z0-9_]+)_league_([a-z0-9_-]{1,32})$/;
  const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
  const BACKUP_UTC_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  const backupIsPlainObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));

  function utf8ByteLength(str) {
    if (typeof TextEncoder === 'function') {
      return new TextEncoder().encode(str).length;
    }
    return unescape(encodeURIComponent(str)).length;
  }

  function bytesToBase64Url(bytes) {
    let b64;
    if (typeof btoa === 'function') {
      let bin = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }
      b64 = btoa(bin);
    } else if (typeof globalThis !== 'undefined' && globalThis.Buffer) {
      b64 = globalThis.Buffer.from(bytes).toString('base64');
    } else {
      throw new Error('Base64 encoding unavailable');
    }
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function base64UrlToBytes(b64url) {
    const padded =
      b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64url.length % 4)) % 4);
    if (typeof atob === 'function') {
      const bin = atob(padded);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    if (typeof globalThis !== 'undefined' && globalThis.Buffer) {
      return new Uint8Array(globalThis.Buffer.from(padded, 'base64'));
    }
    throw new Error('Base64 decoding unavailable');
  }

  function isAllowedBackupKey(key) {
    if (typeof key !== 'string' || FORBIDDEN_KEYS.has(key)) {
      return false;
    }
    if (ALLOWED_STATIC_KEYS.has(key)) return true;
    if (!key.startsWith('footy_v2_')) return false;
    const rawId = key.slice('footy_v2_'.length);
    if (ALLOWED_GAME_IDS.has(rawId)) return true;
    const leagueMatch = LEAGUE_KEY_RE.exec(key);
    if (leagueMatch && ALLOWED_GAME_IDS.has(leagueMatch[1])) return true;
    return false;
  }

  function sanitizeBackupNickname(raw, { truncate = false } = {}) {
    if (raw === undefined || raw === null) return '';
    let clean = String(raw)
      .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
      .replace(/<[^>]*>/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/[<>"'`\u0000-\u001F\u007F]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (truncate) clean = clean.slice(0, 16).trim();
    return clean;
  }

  function normalizeBackupLeagueCode(raw) {
    if (raw === undefined || raw === null) return '';
    const cleaned = String(raw)
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    return _BACKUP_LEAGUE_CODE_RE.test(cleaned) ? cleaned : '';
  }

  function sanitizeBackupLeagueName(raw) {
    if (raw === undefined || raw === null) return '';
    return (
      String(raw)
        .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
        .replace(/<[^>]*>/g, '')
        // eslint-disable-next-line no-control-regex
        .replace(/[<>"'`\u0000-\u001F\u007F]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 24)
        .trim()
    );
  }

  function sanitizePrivateLeaguesList(list, { strict = false } = {}) {
    if (!Array.isArray(list)) return null;
    if (strict && list.length > _BACKUP_PRIVATE_LEAGUE_MAX_JOINED) return null;
    const seen = new Set();
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!backupIsPlainObj(item)) {
        if (strict) return null;
        continue;
      }
      if (
        strict &&
        item.name !== undefined &&
        item.name !== null &&
        typeof item.name !== 'string'
      ) {
        return null;
      }
      if (
        strict &&
        item.joinedAt !== undefined &&
        item.joinedAt !== null &&
        typeof item.joinedAt !== 'string'
      ) {
        return null;
      }
      const code = normalizeBackupLeagueCode(item.code);
      if (!code) {
        if (strict) return null;
        continue;
      }
      if (seen.has(code)) continue;
      seen.add(code);
      out.push({
        code,
        name: sanitizeBackupLeagueName(item.name) || code,
        joinedAt: typeof item.joinedAt === 'string' ? item.joinedAt : '',
      });
      if (out.length >= _BACKUP_PRIVATE_LEAGUE_MAX_JOINED) break;
    }
    return out;
  }

  function stripUnsafeKeys(obj, depth = 0) {
    if (depth > 8 || obj === null || obj === undefined) return obj;
    if (Array.isArray(obj)) return obj.map((item) => stripUnsafeKeys(item, depth + 1));
    if (typeof obj !== 'object') return obj;
    const clean = {};
    for (const k of Object.keys(obj)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      clean[k] = stripUnsafeKeys(obj[k], depth + 1);
    }
    return clean;
  }

  function getSafeLocalStorage() {
    try {
      return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch (_) {
      return null;
    }
  }

  function exportBackupPayload() {
    const keys = {};
    const ls = getSafeLocalStorage();
    if (ls) {
      const candidates = new Set([...ALLOWED_STATIC_KEYS]);
      for (const id of ALLOWED_GAME_IDS) candidates.add(`footy_v2_${id}`);
      try {
        if (typeof ls.length === 'number' && typeof ls.key === 'function') {
          for (let i = 0; i < ls.length; i++) {
            const k = ls.key(i);
            if (isAllowedBackupKey(k)) candidates.add(k);
          }
        }
      } catch (_) {}

      for (const key of Array.from(candidates).sort()) {
        if (!isAllowedBackupKey(key)) continue;
        try {
          const raw = ls.getItem(key);
          if (!raw) continue;
          if (key === _BACKUP_LEADERBOARD_NICKNAME_KEY) {
            const cleanNick = sanitizeBackupNickname(raw, { truncate: true });
            if (cleanNick.length >= 2 && cleanNick.length <= 16) {
              keys[key] = cleanNick;
            }
            continue;
          }
          const parsed = JSON.parse(raw);
          if (key === _BACKUP_PRIVATE_LEAGUES_KEY) {
            const cleanLeagues = sanitizePrivateLeaguesList(parsed, { strict: false });
            if (cleanLeagues) {
              keys[key] = stripUnsafeKeys(cleanLeagues);
            }
            continue;
          }
          if (backupIsPlainObj(parsed)) {
            keys[key] = stripUnsafeKeys(parsed);
          }
        } catch (_) {}
      }
    }
    return {
      v: BACKUP_SCHEMA_VERSION,
      app: 'playmaker',
      exportedAt: new Date().toISOString(),
      keys,
    };
  }

  function encodeBackupCode(payload) {
    const data = payload || exportBackupPayload();
    const json = JSON.stringify(data);
    if (utf8ByteLength(json) > MAX_BACKUP_JSON_BYTES) {
      throw new Error('Backup payload exceeds maximum size limit');
    }
    const bytes =
      typeof TextEncoder === 'function'
        ? new TextEncoder().encode(json)
        : new Uint8Array(globalThis.Buffer.from(json, 'utf8'));
    return BACKUP_CODE_PREFIX + bytesToBase64Url(bytes);
  }

  function decodeBackupCode(code) {
    const trimmed = typeof code === 'string' ? code.trim() : '';
    if (!trimmed.startsWith(BACKUP_CODE_PREFIX)) {
      throw new Error('Invalid backup code prefix');
    }
    if (trimmed.length > MAX_BACKUP_CODE_CHARS) {
      throw new Error('Backup code exceeds maximum size limit');
    }
    const body = trimmed.slice(BACKUP_CODE_PREFIX.length);
    if (!body || !BASE64URL_RE.test(body)) {
      throw new Error('Invalid base64url characters in backup code');
    }
    const bytes = base64UrlToBytes(body);
    if (bytes.length > MAX_BACKUP_JSON_BYTES) {
      throw new Error('Decoded backup exceeds maximum size limit');
    }
    return typeof TextDecoder === 'function'
      ? new TextDecoder().decode(bytes)
      : globalThis.Buffer.from(bytes).toString('utf8');
  }

  function parseAndValidateBackup(rawInput) {
    let jsonStr;
    let parsed;

    if (typeof rawInput === 'string') {
      const trimmed = rawInput.trim();
      if (!trimmed) {
        return { ok: false, code: 'empty', error: 'Backup input is empty.' };
      }
      if (trimmed.startsWith(BACKUP_CODE_PREFIX)) {
        if (trimmed.length > MAX_BACKUP_CODE_CHARS) {
          return { ok: false, code: 'too_large', error: 'Backup code exceeds maximum size limit.' };
        }
        try {
          jsonStr = decodeBackupCode(trimmed);
        } catch (_) {
          return {
            ok: false,
            code: 'invalid_code',
            error: 'Backup code is malformed or corrupted.',
          };
        }
      } else {
        if (utf8ByteLength(trimmed) > MAX_BACKUP_JSON_BYTES) {
          return { ok: false, code: 'too_large', error: 'Backup JSON exceeds maximum size limit.' };
        }
        jsonStr = trimmed;
      }
      try {
        parsed = JSON.parse(jsonStr);
      } catch (_) {
        return { ok: false, code: 'invalid_json', error: 'Backup data is not valid JSON.' };
      }
    } else if (backupIsPlainObj(rawInput)) {
      try {
        jsonStr = JSON.stringify(rawInput);
      } catch (_) {
        return {
          ok: false,
          code: 'invalid_json',
          error: 'Backup payload could not be serialized.',
        };
      }
      if (utf8ByteLength(jsonStr) > MAX_BACKUP_JSON_BYTES) {
        return {
          ok: false,
          code: 'too_large',
          error: 'Backup payload exceeds maximum size limit.',
        };
      }
      parsed = rawInput;
    } else {
      return { ok: false, code: 'invalid_type', error: 'Unsupported backup input format.' };
    }

    if (!backupIsPlainObj(parsed)) {
      return { ok: false, code: 'invalid_schema', error: 'Backup root must be a JSON object.' };
    }
    if (parsed.v !== BACKUP_SCHEMA_VERSION) {
      return {
        ok: false,
        code: 'unsupported_version',
        error: 'Unsupported backup schema version.',
      };
    }
    if (parsed.app !== 'playmaker') {
      return { ok: false, code: 'invalid_app', error: 'Backup payload is not from Playmaker.' };
    }
    if (!backupIsPlainObj(parsed.keys)) {
      return {
        ok: false,
        code: 'invalid_keys',
        error: 'Backup payload is missing a valid keys map.',
      };
    }

    const rawKeys = Object.keys(parsed.keys);
    if (rawKeys.length > MAX_BACKUP_KEYS) {
      return { ok: false, code: 'too_many_keys', error: 'Backup payload contains too many keys.' };
    }

    const sanitizedKeys = {};
    for (const k of rawKeys) {
      if (!isAllowedBackupKey(k)) {
        return {
          ok: false,
          code: 'disallowed_key',
          error: `Disallowed storage key in backup: ${k.slice(0, 40)}`,
        };
      }
      const val = parsed.keys[k];
      if (k === _BACKUP_LEADERBOARD_NICKNAME_KEY) {
        if (typeof val !== 'string') {
          return {
            ok: false,
            code: 'invalid_value',
            error: `Invalid data structure for key: ${k}`,
          };
        }
        const cleanNick = sanitizeBackupNickname(val, { truncate: false });
        if (cleanNick.length < 2 || cleanNick.length > 16) {
          return {
            ok: false,
            code: 'invalid_value',
            error: `Invalid data structure for key: ${k}`,
          };
        }
        sanitizedKeys[k] = cleanNick;
        continue;
      }
      if (k === _BACKUP_PRIVATE_LEAGUES_KEY) {
        const cleanLeagues = sanitizePrivateLeaguesList(val, { strict: true });
        if (!cleanLeagues) {
          return {
            ok: false,
            code: 'invalid_value',
            error: `Invalid data structure for key: ${k}`,
          };
        }
        sanitizedKeys[k] = stripUnsafeKeys(cleanLeagues);
        continue;
      }
      if (!backupIsPlainObj(val)) {
        return {
          ok: false,
          code: 'invalid_value',
          error: `Invalid data structure for key: ${k}`,
        };
      }
      sanitizedKeys[k] = stripUnsafeKeys(val);
    }

    return {
      ok: true,
      payload: {
        v: BACKUP_SCHEMA_VERSION,
        app: 'playmaker',
        exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null,
        keys: sanitizedKeys,
      },
      keyCount: rawKeys.length,
    };
  }

  function mergeGameRecord(existing, incoming) {
    const ex = backupIsPlainObj(existing) ? existing : {};
    const inc = backupIsPlainObj(incoming) ? incoming : {};
    const mergedHistory = { ...(backupIsPlainObj(ex.history) ? ex.history : {}) };
    const incHistory = backupIsPlainObj(inc.history) ? inc.history : {};

    for (const [hk, entry] of Object.entries(incHistory)) {
      if (FORBIDDEN_KEYS.has(hk) || !backupIsPlainObj(entry)) continue;
      const prev = mergedHistory[hk];
      if (!prev) {
        mergedHistory[hk] = { ...entry };
      } else {
        const prevWon = Boolean(prev.won || prev.outcome === 'win');
        const incWon = Boolean(entry.won || entry.outcome === 'win');
        const prevScore = Number(prev.score) || 0;
        const incScore = Number(entry.score) || 0;
        if ((incWon && !prevWon) || (incWon === prevWon && incScore > prevScore)) {
          mergedHistory[hk] = { ...prev, ...entry };
        }
      }
    }

    let dailyPlayed = 0;
    let dailyWon = 0;
    let latestDate = null;
    let latestPuzzleNum = null;
    const nonArchiveEntries = Object.entries(mergedHistory).filter(([k]) => !k.startsWith('bit_'));
    for (const [k, entry] of nonArchiveEntries) {
      dailyPlayed++;
      if (entry.won || entry.outcome === 'win') dailyWon++;
      const d =
        typeof entry.date === 'string' && BACKUP_UTC_DATE_RE.test(entry.date) ? entry.date : null;
      if (d && (!latestDate || d >= latestDate)) {
        latestDate = d;
        const num = Number(k);
        latestPuzzleNum = Number.isFinite(num) ? num : k;
      }
    }

    const exDate =
      typeof ex.lastPlayedDate === 'string' && BACKUP_UTC_DATE_RE.test(ex.lastPlayedDate)
        ? ex.lastPlayedDate
        : null;
    const incDate =
      typeof inc.lastPlayedDate === 'string' && BACKUP_UTC_DATE_RE.test(inc.lastPlayedDate)
        ? inc.lastPlayedDate
        : null;
    const resolvedLastDate = [latestDate, exDate, incDate].filter(Boolean).sort().pop() || null;
    const resolvedLastNum =
      resolvedLastDate === latestDate && latestPuzzleNum !== null
        ? latestPuzzleNum
        : resolvedLastDate === incDate
          ? (inc.lastPuzzleNum ?? ex.lastPuzzleNum ?? null)
          : (ex.lastPuzzleNum ?? inc.lastPuzzleNum ?? null);

    return {
      played: Math.max(dailyPlayed, Number(ex.played) || 0, Number(inc.played) || 0),
      won: Math.max(dailyWon, Number(ex.won) || 0, Number(inc.won) || 0),
      streak:
        resolvedLastDate === incDate
          ? Math.max(Number(inc.streak) || 0, Number(ex.streak) || 0)
          : Math.max(Number(ex.streak) || 0, Number(inc.streak) || 0),
      bestStreak: Math.max(Number(ex.bestStreak) || 0, Number(inc.bestStreak) || 0),
      lastPlayedDate: resolvedLastDate,
      lastPuzzleNum: resolvedLastNum,
      history: mergedHistory,
    };
  }

  function mergeArcadeStreakRecord(existing, incoming) {
    const ex = backupIsPlainObj(existing) ? existing : {};
    const inc = backupIsPlainObj(incoming) ? incoming : {};
    const repaired = Array.from(
      new Set([
        ...(Array.isArray(ex.repairedDates) ? ex.repairedDates : []),
        ...(Array.isArray(inc.repairedDates) ? inc.repairedDates : []),
      ])
    )
      .filter((d) => typeof d === 'string' && BACKUP_UTC_DATE_RE.test(d))
      .sort();
    const repairedSet = new Set(repaired);
    const frozen = Array.from(
      new Set([
        ...(Array.isArray(ex.frozenDates) ? ex.frozenDates : []),
        ...(Array.isArray(inc.frozenDates) ? inc.frozenDates : []),
      ])
    )
      .filter((d) => typeof d === 'string' && BACKUP_UTC_DATE_RE.test(d) && !repairedSet.has(d))
      .sort();
    const lastPlayedDate =
      [ex.lastPlayedDate, inc.lastPlayedDate]
        .filter((d) => typeof d === 'string' && BACKUP_UTC_DATE_RE.test(d))
        .sort()
        .pop() || null;
    return {
      version: 1,
      current: Math.max(Number(ex.current) || 0, Number(inc.current) || 0),
      best: Math.max(Number(ex.best) || 0, Number(inc.best) || 0),
      freezes: Math.min(
        MAX_STREAK_FREEZES,
        Math.max(Number(ex.freezes) || 0, Number(inc.freezes) || 0)
      ),
      maxFreezes: MAX_STREAK_FREEZES,
      lastPlayedDate,
      lastEarnedAtStreak: Math.max(
        Number(ex.lastEarnedAtStreak) || 0,
        Number(inc.lastEarnedAtStreak) || 0
      ),
      frozenDates: frozen,
      repairedDates: repaired,
    };
  }

  function mergeMilestonesRecord(existing, incoming) {
    const ex = backupIsPlainObj(existing) ? existing : {};
    const inc = backupIsPlainObj(incoming) ? incoming : {};
    const mergedUnlocked = {};

    const addUnlocked = (src) => {
      if (!backupIsPlainObj(src)) return;
      for (const [id, entry] of Object.entries(src)) {
        if (FORBIDDEN_KEYS.has(id) || !backupIsPlainObj(entry)) continue;
        const entryDate =
          typeof entry.unlockedAt === 'string' && BACKUP_UTC_DATE_RE.test(entry.unlockedAt)
            ? entry.unlockedAt
            : null;
        const entryBackfilled = Boolean(entry.backfilled);
        const prev = mergedUnlocked[id];
        if (!prev) {
          mergedUnlocked[id] = {
            unlockedAt: entryDate || todayStr(),
            ...(entryBackfilled ? { backfilled: true } : {}),
          };
        } else {
          const earliestDate =
            entryDate && (!prev.unlockedAt || entryDate < prev.unlockedAt)
              ? entryDate
              : prev.unlockedAt;
          const stillBackfilled = Boolean(prev.backfilled) && entryBackfilled;
          mergedUnlocked[id] = {
            unlockedAt: earliestDate,
            ...(stillBackfilled ? { backfilled: true } : {}),
          };
        }
      }
    };

    addUnlocked(ex.unlocked);
    addUnlocked(inc.unlocked);

    const sweepSet = new Set();
    for (const arr of [ex.cleanSweepDates, inc.cleanSweepDates]) {
      if (!Array.isArray(arr)) continue;
      for (const d of arr) {
        if (typeof d === 'string' && BACKUP_UTC_DATE_RE.test(d)) sweepSet.add(d);
      }
    }

    const backfilledAt =
      [ex.backfilledAt, inc.backfilledAt].filter((s) => typeof s === 'string' && s).sort()[0] ||
      null;

    return {
      version: 1,
      backfilledAt,
      unlocked: mergedUnlocked,
      cleanSweepDates: Array.from(sweepSet).sort(),
    };
  }

  function mergePrivateLeaguesRecord(existing, incoming) {
    const ex = sanitizePrivateLeaguesList(existing, { strict: false }) || [];
    const inc = sanitizePrivateLeaguesList(incoming, { strict: false }) || [];
    const byCode = new Map();
    for (const item of ex) {
      byCode.set(item.code, { ...item });
    }
    for (const item of inc) {
      const prev = byCode.get(item.code);
      if (prev) {
        const name = prev.name && prev.name !== prev.code ? prev.name : item.name || prev.code;
        const joinedAt =
          prev.joinedAt && item.joinedAt
            ? prev.joinedAt <= item.joinedAt
              ? prev.joinedAt
              : item.joinedAt
            : prev.joinedAt || item.joinedAt || '';
        byCode.set(item.code, { code: prev.code, name, joinedAt });
      } else if (byCode.size < _BACKUP_PRIVATE_LEAGUE_MAX_JOINED) {
        byCode.set(item.code, { ...item });
      }
    }
    return Array.from(byCode.values()).slice(0, _BACKUP_PRIVATE_LEAGUE_MAX_JOINED);
  }

  function restoreBackup(rawInput, opts = {}) {
    const mode = opts.mode === 'replace' ? 'replace' : 'merge';
    const validation = parseAndValidateBackup(rawInput);
    if (!validation.ok) return validation;
    const ls = getSafeLocalStorage();
    if (!ls) {
      return { ok: false, code: 'storage_unavailable', error: 'Browser storage is unavailable.' };
    }

    const { keys } = validation.payload;
    const restoredKeys = [];

    try {
      if (mode === 'replace') {
        const toRemove = new Set([...ALLOWED_STATIC_KEYS]);
        for (const id of ALLOWED_GAME_IDS) toRemove.add(`footy_v2_${id}`);
        if (typeof localStorage.length === 'number' && typeof localStorage.key === 'function') {
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (isAllowedBackupKey(k)) toRemove.add(k);
          }
        }
        for (const k of toRemove) {
          if (!Object.prototype.hasOwnProperty.call(keys, k)) {
            localStorage.removeItem(k);
          }
        }
      }

      for (const [key, incomingVal] of Object.entries(keys)) {
        if (key === _BACKUP_ARCADE_STREAK_KEY) continue;
        if (key === _BACKUP_LEADERBOARD_NICKNAME_KEY) {
          let existingNick = '';
          if (mode === 'merge') {
            try {
              existingNick = sanitizeBackupNickname(localStorage.getItem(key), { truncate: true });
            } catch (_) {}
          }
          const nextNick =
            incomingVal && incomingVal.length >= 2
              ? incomingVal
              : existingNick.length >= 2
                ? existingNick
                : '';
          if (nextNick) {
            localStorage.setItem(key, nextNick);
            restoredKeys.push(key);
          }
          continue;
        }
        if (key === _BACKUP_PRIVATE_LEAGUES_KEY) {
          let nextLeagues = incomingVal;
          if (mode === 'merge') {
            let existingLeagues = null;
            try {
              const raw = localStorage.getItem(key);
              if (raw) existingLeagues = JSON.parse(raw);
            } catch (_) {}
            if (Array.isArray(existingLeagues)) {
              nextLeagues = mergePrivateLeaguesRecord(existingLeagues, incomingVal);
            }
          }
          localStorage.setItem(key, JSON.stringify(nextLeagues));
          restoredKeys.push(key);
          continue;
        }
        let nextVal = incomingVal;
        if (mode === 'merge') {
          let existingVal = null;
          try {
            const raw = localStorage.getItem(key);
            if (raw) existingVal = JSON.parse(raw);
          } catch (_) {}
          if (existingVal && backupIsPlainObj(existingVal)) {
            if (key === _BACKUP_MILESTONES_KEY) {
              nextVal = mergeMilestonesRecord(existingVal, incomingVal);
            } else if (key === 'footy_v2_display_prefs' || key === 'footy_v2_reminder_prefs') {
              nextVal = { ...existingVal, ...incomingVal };
            } else {
              nextVal = mergeGameRecord(existingVal, incomingVal);
            }
          }
        }
        localStorage.setItem(key, JSON.stringify(nextVal));
        restoredKeys.push(key);
      }

      runtimeState._st?.clearStorageCache?.();

      // Recompute and persist Arcade Streak after game keys are written
      let existingArcade = null;
      try {
        const rawArcade = localStorage.getItem(_BACKUP_ARCADE_STREAK_KEY);
        if (rawArcade) existingArcade = JSON.parse(rawArcade);
      } catch (_) {}
      const incomingArcade = keys[_BACKUP_ARCADE_STREAK_KEY] || null;
      if (incomingArcade || restoredKeys.length > 0) {
        const baseArcade =
          mode === 'replace'
            ? incomingArcade || {
                version: 1,
                current: 0,
                best: 0,
                freezes: 0,
                frozenDates: [],
                repairedDates: [],
              }
            : mergeArcadeStreakRecord(existingArcade, incomingArcade);
        const metrics = computeArcadeStreakMetrics(
          readAllDailyGameRecords(),
          todayStr(),
          baseArcade
        );
        const persistedCurrent =
          metrics.comebackStatus === 'freeze_ready'
            ? metrics.recoverableStreak
            : metrics.currentArcadeStreak;
        saveArcadeStreakState({
          ...baseArcade,
          current: persistedCurrent,
          best: metrics.bestArcadeStreak,
          lastPlayedDate: metrics.lastPlayedDate || baseArcade.lastPlayedDate,
        });
        if (incomingArcade && !restoredKeys.includes(_BACKUP_ARCADE_STREAK_KEY)) {
          restoredKeys.push(_BACKUP_ARCADE_STREAK_KEY);
        }
      }

      runtimeState._st?.clearStorageCache?.();
      return {
        ok: true,
        mode,
        restoredKeys,
        keyCount: restoredKeys.length,
      };
    } catch (err) {
      runtimeState._st?.clearStorageCache?.();
      return {
        ok: false,
        code: 'storage_write_failed',
        error: err?.message || 'Failed to write restored data to browser storage.',
      };
    }
  }

  function downloadBackupJson(payload) {
    const data = payload || exportBackupPayload();
    const json = JSON.stringify(data, null, 2);
    const filename = `playmaker-backup-${todayStr()}.json`;
    if (
      typeof document !== 'undefined' &&
      typeof Blob === 'function' &&
      typeof URL !== 'undefined'
    ) {
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const objectUrl = URL.createObjectURL?.(blob);
      if (objectUrl) {
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = filename;
        link.style.display = 'none';
        document.body?.appendChild?.(link);
        link.click?.();
        link.remove?.();
        if (typeof setTimeout === 'function') {
          setTimeout(() => URL.revokeObjectURL?.(objectUrl), 1000);
        } else {
          URL.revokeObjectURL?.(objectUrl);
        }
      }
    }
    return { filename, json };
  }

  // ── Module: src/footy-ui/js/settings.js ──
  // Shared Display Settings modal (#fa-settings-modal), header trigger (#fa-settings-btn),
  // and persisted Light Mode / High Contrast Mode preferences.

  const ICON_CALENDAR = 'M3 4h18v18H3zm13-2v4M8 2v4M3 10h18';
  const ICON_EXTERNAL_LINK =
    'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6m4-3h6v6m-11 5L21 3';
  const _SETTINGS_ICON_BELL =
    'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0';
  const _SETTINGS_ICON_COPY = 'M8 8h12v12H8zM4 16V4h12';
  const _SETTINGS_ICON_DOWNLOAD =
    'M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2';
  const _SETTINGS_ICON_UPLOAD = 'M12 15V3m0 0-4 4m4-4 4 4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2';
  const _SETTINGS_ICON_CHECK = 'M20 6 9 17l-5-5';
  const _SETTINGS_ICON_CLOUD_SAVE =
    'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9ZM12 12v6m-2.5-2.5L12 18l2.5-2.5';
  const _SETTINGS_ICON_CLOUD_CHECK =
    'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Zm-8-5 2 2 4-4';
  let _cleanupSettingsListeners = null;

  function _ensureSettingsModal() {
    let modal = $id('fa-settings-modal');
    if (!modal) {
      modal = $el('div');
      modal.id = 'fa-settings-modal';
      modal.className = 'fa-dialog-backdrop hidden';
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeSettingsModal();
      });
      document.body.appendChild(modal);
    }
    return modal;
  }

  function closeSettingsModal() {
    if (typeof _cleanupSettingsListeners === 'function') {
      _cleanupSettingsListeners();
      _cleanupSettingsListeners = null;
    }
    const modal = $id('fa-settings-modal');
    if (!modal) return;
    FootyDialog.close(modal);
    modal.classList.add('hidden');
  }

  const _sKey = (key, fallback, vars) => _tKey(key, fallback, vars) || fallback;

  const _BACKUP_ERROR_FALLBACKS = {
    empty: {
      en: 'Paste a backup code or import a JSON file first.',
      es: 'Pega un código de copia o selecciona un archivo JSON.',
      pt: 'Cole um código de backup ou importe um arquivo JSON primeiro.',
    },
    too_large: {
      en: 'This backup is too large to import. Try copying a fresh code.',
      es: 'Esta copia es demasiado grande. Intenta copiar un código nuevo.',
      pt: 'Este backup é grande demais. Tente copiar um novo código.',
    },
    invalid_code: {
      en: 'That backup code looks incomplete or damaged. Copy the full code and try again.',
      es: 'Ese código parece incompleto o dañado. Copia el código completo e inténtalo de nuevo.',
      pt: 'Esse código parece incompleto ou danificado. Copie o código completo e tente novamente.',
    },
    invalid_json: {
      en: 'Could not read that backup. Check that you pasted the full code or chose a Playmaker file.',
      es: 'No pudimos leer esa copia. Comprueba que pegaste el código completo o elegiste un archivo de Playmaker.',
      pt: 'Não foi possível ler esse backup. Confira se colou o código completo ou escolheu um arquivo do Playmaker.',
    },
    invalid_type: {
      en: 'Unsupported backup format. Paste a Playmaker code or choose a backup file.',
      es: 'Este formato de copia no es compatible. Pega un código de Playmaker o elige un archivo de copia.',
      pt: 'Formato de backup não compatível. Cole um código do Playmaker ou escolha um arquivo de backup.',
    },
    invalid_schema: {
      en: 'This does not look like a Playmaker backup. Copy a fresh code from Settings.',
      es: 'Esto no parece una copia de Playmaker. Copia un código nuevo desde Ajustes.',
      pt: 'Isso não parece um backup do Playmaker. Copie um novo código nas Configurações.',
    },
    unsupported_version: {
      en: 'This backup was made with a newer version of Playmaker. Refresh the page and try again.',
      es: 'Esta copia se creó con una versión más reciente de Playmaker. Recarga la página e inténtalo de nuevo.',
      pt: 'Este backup foi feito em uma versão mais recente do Playmaker. Recarregue a página e tente novamente.',
    },
    invalid_app: {
      en: 'This file is not a Playmaker backup. Choose a backup exported from Playmaker.',
      es: 'Este archivo no es una copia de Playmaker. Elige una copia exportada desde Playmaker.',
      pt: 'Este arquivo não é um backup do Playmaker. Escolha um backup exportado do Playmaker.',
    },
    invalid_keys: {
      en: 'This backup is missing your saved progress. Export a fresh backup and try again.',
      es: 'A esta copia le falta tu progreso guardado. Exporta una copia nueva e inténtalo de nuevo.',
      pt: 'Este backup está sem o seu progresso salvo. Exporte um novo backup e tente novamente.',
    },
    too_many_keys: {
      en: 'This backup has too many entries to restore. Export a fresh backup and try again.',
      es: 'Esta copia tiene demasiados registros para restaurar. Exporta una copia nueva e inténtalo de nuevo.',
      pt: 'Este backup tem registros demais para restaurar. Exporte um novo backup e tente novamente.',
    },
    disallowed_key: {
      en: 'This backup contains unrecognized data and cannot be restored. Export a fresh backup.',
      es: 'Esta copia contiene datos no reconocidos y no se puede restaurar. Exporta una copia nueva.',
      pt: 'Este backup contém dados não reconhecidos e não pode ser restaurado. Exporte um novo backup.',
    },
    invalid_value: {
      en: 'Some saved progress in this backup is damaged. Export a fresh backup and try again.',
      es: 'Algunos datos guardados en esta copia están dañados. Exporta una copia nueva e inténtalo de nuevo.',
      pt: 'Alguns dados salvos neste backup estão danificados. Exporte um novo backup e tente novamente.',
    },
    storage_unavailable: {
      en: 'Browser storage is unavailable. Allow site data or exit private browsing and try again.',
      es: 'El almacenamiento del navegador no está disponible. Permite datos del sitio o sal del modo privado e inténtalo de nuevo.',
      pt: 'O armazenamento do navegador não está disponível. Permita dados do site ou saia do modo privado e tente novamente.',
    },
    storage_write_failed: {
      en: 'Could not save restored progress. Free up browser storage space and try again.',
      es: 'No se pudo guardar el progreso restaurado. Libera espacio en el navegador e inténtalo de nuevo.',
      pt: 'Não foi possível salvar o progresso restaurado. Libere espaço no navegador e tente novamente.',
    },
    export_code: {
      en: 'Could not create your backup code right now. Please try again.',
      es: 'No se pudo crear tu código de copia ahora mismo. Inténtalo de nuevo.',
      pt: 'Não foi possível criar seu código de backup agora. Tente novamente.',
    },
    export_json: {
      en: 'Could not download your backup file right now. Please try again.',
      es: 'No se pudo descargar tu archivo de copia ahora mismo. Inténtalo de nuevo.',
      pt: 'Não foi possível baixar seu arquivo de backup agora. Tente novamente.',
    },
    file_read: {
      en: 'Could not read the selected file. Please choose your backup file again.',
      es: 'No se pudo leer el archivo seleccionado. Vuelve a elegir tu archivo de copia.',
      pt: 'Não foi possível ler o arquivo selecionado. Escolha seu arquivo de backup novamente.',
    },
  };

  function resolveBackupErrorMessage(code, locale = getLocale()) {
    const key = Object.prototype.hasOwnProperty.call(_BACKUP_ERROR_FALLBACKS, code)
      ? code
      : 'invalid_schema';
    const entry = _BACKUP_ERROR_FALLBACKS[key];
    const resolvedLang = locale === true ? 'es' : locale === false ? 'en' : locale;
    const fallback = resolvedLang === 'pt' ? entry.pt : resolvedLang === 'es' ? entry.es : entry.en;
    return _sKey(`backup_error_${key}`, fallback);
  }

  function openSettingsModal(triggerEl, opts = {}) {
    if (typeof document === 'undefined' || !document.body) return;
    const modal = _ensureSettingsModal();
    const prefs = getDisplayPrefs();
    const reminderPrefs = getReminderPrefs();
    const lang = getLocale();
    const pick = (en, es, pt) => (lang === 'pt' ? pt : lang === 'es' ? es : en);
    const esc = escapeStatsHtml;
    const initialGcalUrl = buildGoogleCalendarUrl({ time: reminderPrefs.time, lang });
    const resetInfo = formatLocalUtcResetTime({ lang });
    const reminderDesc = _sKey(
      'rem_desc_local',
      `Choose when to get reminded before the ${resetInfo.label} reset`,
      { resetTime: resetInfo.label }
    );

    const renderRow = (prefix, toggleId, checked, label, desc) =>
      `<div class="fa-settings-row"><div class="fa-settings-copy">` +
      `<span id="fa-setting-${prefix}-label" class="fa-settings-row-label">${esc(label)}</span>` +
      `<span id="fa-setting-${prefix}-desc" class="fa-settings-row-desc">${esc(desc)}</span>` +
      `</div><button type="button" id="${toggleId}" class="fa-switch" role="switch" aria-checked="${checked ? 'true' : 'false'}" aria-labelledby="fa-setting-${prefix}-label" aria-describedby="fa-setting-${prefix}-desc"><span class="fa-switch-thumb" aria-hidden="true"></span></button></div>`;

    const backupTitle = _sKey('backup_section_title', 'BACKUP & RESTORE');
    const backupDesc = _sKey(
      'backup_desc',
      pick(
        'Save or move your history, streaks, milestones, and private leagues across devices with no account.',
        'Guarda o mueve tu historial, rachas, logros y ligas privadas entre dispositivos sin crear cuenta.',
        'Salve ou transfira seu histórico, sequências, conquistas e ligas privadas entre dispositivos sem criar conta.'
      )
    );
    const copyCodeLbl = _sKey(
      'backup_copy_code',
      pick('Copy Backup Code', 'Copiar Código', 'Copiar Código')
    );
    const exportJsonLbl = _sKey('backup_export_json', 'Export JSON');
    const importFileLbl = _sKey('backup_import_file', 'Import JSON');
    const importFileAriaLbl = _sKey('backup_import_file_aria', 'Import JSON backup file');
    const pastePlaceholder = _sKey(
      'backup_paste_placeholder',
      'Paste PM1... backup code or JSON here'
    );
    const mergeModeLbl = _sKey('backup_mode_merge', 'Merge by date');
    const replaceModeLbl = _sKey('backup_mode_replace', 'Replace all');
    const restoreBtnLbl = _sKey('backup_restore_btn', 'Restore Data');

    const isInstalled = getDisplayMode() === 'standalone' || Boolean(runtimeState._pi);
    const installAppLabel = pick('Install App', 'Instalar App', 'Instalar App');
    const installAppDesc = isInstalled
      ? pick(
          'Installed on your home screen.',
          'Instalada en tu pantalla de inicio.',
          'Instalado na sua tela inicial.'
        )
      : pick(
          'Add Playmaker to your home screen for offline play.',
          'Añade Playmaker a tu pantalla de inicio.',
          'Adicione o Playmaker à sua tela inicial para jogar offline.'
        );
    const installAppBtnLabel = _sKey('pwa_install_btn', 'Install');
    const installedBadgeLabel = pick('Installed', 'Instalada', 'Instalado');
    const renderInstallControl = (installed) =>
      installed
        ? `<span id="fa-settings-install-status" class="fa-settings-installed-badge" role="status">${faIconSvg(_SETTINGS_ICON_CHECK, 14, 'shrink-0')}<span>${esc(installedBadgeLabel)}</span></span>`
        : `<button type="button" id="fa-settings-install-btn" class="fa-reminder-btn fa-reminder-btn--primary fa-settings-install-btn" aria-labelledby="fa-setting-install-label" aria-describedby="fa-setting-install-desc">${faIconSvg(_SETTINGS_ICON_DOWNLOAD, 15, 'shrink-0')}<span>${esc(installAppBtnLabel)}</span></button>`;

    const lobbyApi =
      typeof window !== 'undefined' &&
      window.FootyLobby &&
      typeof window.FootyLobby.triggerOfflinePackSave === 'function'
        ? window.FootyLobby
        : null;
    const offlinePackTitle = pick(
      'Offline Daily Pack',
      'Pack Diario Offline',
      'Pacote Diário Offline'
    );
    const resolveOfflinePackMeta = (rawState) => {
      const status =
        rawState?.status === 'ready' || rawState?.status === 'saving' ? rawState.status : 'save';
      const ready = status === 'ready';
      const saving = status === 'saving';
      const fallbackBtnLabel = ready
        ? pick('Offline Ready', 'Listo Offline', 'Pronto Offline')
        : saving
          ? pick('Saving...', 'Guardando...', 'Salvando...')
          : pick('Save Offline', 'Guardar Offline', 'Salvar Offline');
      const btnLabel =
        typeof rawState?.label === 'string' && rawState.label.trim()
          ? rawState.label.trim()
          : fallbackBtnLabel;
      const desc = ready
        ? pick(
            "Today's puzzles are saved for offline play.",
            'Los retos de hoy están guardados para jugar sin conexión.',
            'Os desafios de hoje estão salvos para jogar offline.'
          )
        : saving
          ? pick(
              "Caching today's daily puzzles for offline play...",
              'Guardando los retos de hoy para jugar sin conexión...',
              'Salvando os desafios de hoje para jogar offline...'
            )
          : pick(
              "Save today's puzzles to play without a connection.",
              'Guarda los retos de hoy para jugar sin conexión.',
              'Salve os desafios de hoje para jogar sem conexão.'
            );
      return { status, ready, saving, btnLabel, desc };
    };
    const renderOfflineBtnInner = (meta) =>
      `${faIconSvg(meta.ready ? _SETTINGS_ICON_CLOUD_CHECK : _SETTINGS_ICON_CLOUD_SAVE, 15, 'shrink-0')}<span>${esc(meta.btnLabel)}</span>`;
    const initialOfflineMeta = lobbyApi
      ? resolveOfflinePackMeta(
          typeof lobbyApi.getOfflinePackState === 'function'
            ? lobbyApi.getOfflinePackState(lang)
            : null
        )
      : null;
    const offlinePackRowHtml = initialOfflineMeta
      ? `<div id="fa-settings-offline-row" class="fa-settings-row fa-settings-offline-row" data-offline-state="${initialOfflineMeta.status}"><div class="fa-settings-copy">` +
        `<span id="fa-setting-offline-label" class="fa-settings-row-label">${esc(offlinePackTitle)}</span>` +
        `<span id="fa-setting-offline-desc" class="fa-settings-row-desc">${esc(initialOfflineMeta.desc)}</span>` +
        `</div><div id="fa-settings-offline-control" class="fa-settings-offline-control">` +
        `<button type="button" id="fa-settings-offline-btn" class="fa-reminder-btn ${initialOfflineMeta.ready ? 'is-ready' : 'fa-reminder-btn--primary'} fa-settings-offline-btn" data-offline-state="${initialOfflineMeta.status}" aria-live="polite" aria-busy="${initialOfflineMeta.saving ? 'true' : 'false'}" aria-describedby="fa-setting-offline-label fa-setting-offline-desc"${initialOfflineMeta.saving ? ' disabled=""' : ''}>${renderOfflineBtnInner(initialOfflineMeta)}</button>` +
        `</div></div>`
      : '';

    const formatActiveReminderBadge = (time) =>
      pick(`Active · ${time}`, `Activo · ${time}`, `Ativo · ${time}`);
    const pushSupport = getPushSupportState({ allowRemoteVapidKey: true });
    const isPushConfigured = pushSupport.reason !== 'unconfigured';
    const isPushActive = Boolean(
      isPushConfigured &&
      reminderPrefs.pushEnabled &&
      pushSupport.supported &&
      pushSupport.permission !== 'denied'
    );
    const hasActiveReminder = Boolean(reminderPrefs.addedAt || isPushActive);
    const activeReminderBadgeText = hasActiveReminder
      ? formatActiveReminderBadge(reminderPrefs.time)
      : '';
    const pushLabel = _sKey(
      'rem_push_lbl',
      pick('Push Notifications', 'Notificaciones Push', 'Notificações Push')
    );
    const pushDesc = pick(
      'Get a daily alert on this device. No account needed.',
      'Recibe un aviso diario en este dispositivo. Sin cuenta.',
      'Receba um alerta diário neste dispositivo. Sem conta.'
    );
    const calendarOrLabel = _sKey(
      'rem_cal_or',
      pick('Or add to calendar:', 'O añade al calendario:', 'Ou adicione à agenda:')
    );
    const iosGuideCta = pick(
      'Show Install Steps',
      'Ver pasos de instalación',
      'Ver passos de instalação'
    );
    const retryCta = _sKey('rem_push_retry', pick('Retry', 'Reintentar', 'Tentar novamente'));
    const pushBlockedMsg = pick(
      'Notifications are blocked in browser settings. Re-enable for this site or use calendar links below.',
      'Las notificaciones están bloqueadas en el navegador. Actívalas para este sitio o usa el calendario.',
      'As notificações estão bloqueadas no navegador. Ative-as para este site ou use a agenda abaixo.'
    );
    const isPushToggleDisabled = (supportObj) =>
      Boolean(
        supportObj.permission === 'denied' ||
        (!supportObj.supported && !supportObj.isIOSNonStandalone)
      );
    const resolvePushErrorMessage = (reason) => {
      if (reason === 'offline') {
        return _sKey(
          'rem_push_err_offline',
          pick(
            'Offline. Reconnect and retry.',
            'Sin conexión. Reconecta y reintenta.',
            'Offline. Reconecte e tente novamente.'
          )
        );
      }
      if (reason === 'api_error') {
        return _sKey(
          'rem_push_err_api',
          pick(
            'Server could not save reminder. Retry.',
            'Error del servidor. Reintenta.',
            'O servidor não salvou o horário. Tente novamente.'
          )
        );
      }
      if (reason === 'network_error' || reason === 'timeout') {
        return _sKey(
          'rem_push_err_network',
          pick(
            'Connection failed. Retry.',
            'Error de conexión. Reintenta.',
            'Falha na conexão. Tente novamente.'
          )
        );
      }
      if (reason === 'missing_subscription' || reason === 'missing_subscription_keys') {
        return _sKey(
          'rem_push_err_missing_sub',
          pick(
            'Subscription expired. Retry or re-enable push.',
            'Suscripción caducada. Reintenta.',
            'Inscrição expirada. Tente novamente ou reative o push.'
          )
        );
      }
      return _sKey(
        'rem_push_err_generic',
        pick(
          'Could not save push reminder. Retry.',
          'No se pudo guardar. Reintenta.',
          'Não foi possível salvar o alerta push. Tente novamente.'
        )
      );
    };

    const resolvePushStatusBarModel = (prefsObj, supportObj, statusOverride = null) => {
      if (typeof statusOverride === 'string' && statusOverride) {
        return { tone: 'error', text: statusOverride, showIosBtn: false, showRetryBtn: false };
      }
      if (statusOverride && typeof statusOverride === 'object' && statusOverride.text) {
        return {
          tone: statusOverride.tone || 'error',
          text: statusOverride.text,
          showIosBtn: false,
          showRetryBtn: Boolean(statusOverride.showRetryBtn),
        };
      }
      if (supportObj.isIOSNonStandalone) {
        return {
          tone: 'warn',
          text: pick(
            'On iPhone/iPad, add Playmaker to your Home Screen first to enable push alerts.',
            'En iPhone/iPad, añade Playmaker a tu pantalla de inicio primero para activar alertas push.',
            'No iPhone/iPad, adicione o Playmaker à Tela Inicial primeiro para ativar alertas push.'
          ),
          showIosBtn: true,
          showRetryBtn: false,
        };
      }
      if (!supportObj.supported) {
        return {
          tone: 'warn',
          text: pick(
            'Push alerts are not supported in this browser. Use the calendar links below.',
            'Este navegador no admite alertas push. Usa los enlaces de calendario de abajo.',
            'Este navegador não suporta alertas push. Use os links de calendário abaixo.'
          ),
          showIosBtn: false,
          showRetryBtn: false,
        };
      }
      if (supportObj.permission === 'denied') {
        return {
          tone: 'warn',
          text: pushBlockedMsg,
          showIosBtn: false,
          showRetryBtn: false,
        };
      }
      if (prefsObj?.pushEnabled) {
        const displayTime = formatReminderDisplayTime(prefsObj.time, lang);
        return {
          tone: 'active',
          text: pick(
            `Daily push active for ${displayTime} (before 00:00 UTC reset)`,
            `Aviso diario activo a las ${displayTime} (antes del reinicio 00:00 UTC)`,
            `Push diário ativo às ${displayTime} (antes do reinício 00:00 UTC)`
          ),
          showIosBtn: false,
          showRetryBtn: false,
        };
      }
      return { tone: 'hidden', text: '', showIosBtn: false, showRetryBtn: false };
    };

    const renderPushStatusInner = (model) =>
      `${faIconSvg(_SETTINGS_ICON_BELL, 15, 'shrink-0 fa-push-status-ico')}` +
      `<span class="fa-push-status-text">${esc(model.text)}</span>` +
      (model.showIosBtn
        ? `<button type="button" id="fa-push-ios-guide-btn" class="fa-push-ios-guide-btn">${esc(iosGuideCta)}</button>`
        : '') +
      (model.showRetryBtn
        ? `<button type="button" id="fa-push-retry-btn" class="fa-push-retry-btn">${esc(retryCta)}</button>`
        : '');

    const initialPushStatus = resolvePushStatusBarModel(reminderPrefs, pushSupport);
    const initialPushBarClass =
      initialPushStatus.tone === 'hidden'
        ? 'fa-push-status-bar hidden'
        : `fa-push-status-bar is-${initialPushStatus.tone}`;
    const initialPushDisabled = isPushToggleDisabled(pushSupport);

    const pushSectionHtml = isPushConfigured
      ? `<div class="fa-settings-row fa-push-row"><div class="fa-settings-copy">` +
        `<span id="fa-setting-push-label" class="fa-settings-row-label">${esc(pushLabel)}</span>` +
        `<span id="fa-setting-push-desc" class="fa-settings-row-desc">${esc(pushDesc)}</span>` +
        `</div><button type="button" id="fa-toggle-push-reminders" class="fa-switch" role="switch" aria-checked="${isPushActive ? 'true' : 'false'}"${initialPushDisabled ? ' disabled="" aria-disabled="true"' : ''} aria-labelledby="fa-setting-push-label" aria-describedby="fa-setting-push-desc"><span class="fa-switch-thumb" aria-hidden="true"></span></button></div>` +
        `<div id="fa-push-status-bar" class="${initialPushBarClass}" role="status" aria-live="polite">${initialPushStatus.tone === 'hidden' ? '' : renderPushStatusInner(initialPushStatus)}</div>`
      : '';
    const icsLabel = _sKey('rem_ics', pick('Download .ics', 'Descargar .ics', 'Baixar .ics'));
    const calendarControlsHtml = isPushConfigured
      ? `<div class="fa-reminder-calendar-row">` +
        `<span class="fa-reminder-calendar-label">${esc(calendarOrLabel)}</span>` +
        `<div class="fa-reminder-calendar-actions">` +
        `<button type="button" id="fa-reminder-ics-btn" class="fa-reminder-btn fa-reminder-btn--secondary fa-reminder-btn--compact">${faIconSvg(ICON_CALENDAR, 14, 'shrink-0')}<span>${esc(icsLabel)}</span></button>` +
        `<a id="fa-reminder-gcal-btn" href="${esc(initialGcalUrl)}" target="_blank" rel="noopener noreferrer" class="fa-reminder-btn fa-reminder-btn--secondary fa-reminder-btn--compact">${faIconSvg(ICON_EXTERNAL_LINK, 14, 'shrink-0')}<span>Google Calendar</span></a>` +
        `</div></div>`
      : `<div class="fa-reminder-actions">` +
        `<button type="button" id="fa-reminder-ics-btn" class="fa-reminder-btn fa-reminder-btn--primary">${faIconSvg(ICON_CALENDAR, 15, 'shrink-0')}<span>${esc(icsLabel)}</span></button>` +
        `<a id="fa-reminder-gcal-btn" href="${esc(initialGcalUrl)}" target="_blank" rel="noopener noreferrer" class="fa-reminder-btn fa-reminder-btn--secondary">${faIconSvg(ICON_EXTERNAL_LINK, 15, 'shrink-0')}<span>Google Calendar</span></a>` +
        `</div>`;

    modal.innerHTML =
      `<div class="fa-dialog-card fa-settings-card"><div class="fa-dialog-header fa-settings-header"><div>` +
      `<h2 id="fa-settings-modal-title" class="fa-dialog-title fa-settings-title font-headline">${esc(_sKey('settings_title', pick('Settings', 'Ajustes', 'Configurações')))}</h2>` +
      `<p class="fa-dialog-subtitle fa-settings-subtitle">${esc(_sKey('settings_subtitle', 'DISPLAY PREFERENCES'))}</p>` +
      `</div><button type="button" id="fa-settings-close-btn" class="fa-dialog-close-btn fa-settings-close-btn" aria-label="${esc(_sKey('settings_close_aria', 'Close settings'))}">` +
      faIconSvg(ICON_CLOSE, 20, '', '', 2.25) +
      `</button></div><div class="fa-settings-list">` +
      renderRow(
        'dark',
        'fa-toggle-dark-theme',
        prefs.theme === 'dark',
        _sKey('settings_dark_theme_label', 'Dark Theme'),
        _sKey('settings_dark_theme_desc', 'Use a dark stadium surface. Turn off for Light Mode.')
      ) +
      renderRow(
        'hc',
        'fa-toggle-high-contrast',
        prefs.contrast === 'high',
        _sKey('settings_high_contrast_label', 'High Contrast Mode'),
        _sKey(
          'settings_high_contrast_desc',
          'For improved color vision. Uses orange and sky blue for states and shared grids.'
        )
      ) +
      renderRow(
        'sfx',
        'fa-toggle-sound-effects',
        prefs.sound !== 'off',
        _sKey('sfx_label', 'Sound Effects'),
        _sKey('sfx_desc', 'Audio cues & haptics.')
      ) +
      `<div id="fa-settings-install-row" class="fa-settings-row fa-settings-install-row" data-install-state="${isInstalled ? 'installed' : 'installable'}"><div class="fa-settings-copy">` +
      `<span id="fa-setting-install-label" class="fa-settings-row-label">${esc(installAppLabel)}</span>` +
      `<span id="fa-setting-install-desc" class="fa-settings-row-desc">${esc(installAppDesc)}</span>` +
      `</div><div id="fa-settings-install-control" class="fa-settings-install-control">${renderInstallControl(isInstalled)}</div></div>` +
      offlinePackRowHtml +
      `</div><div id="fa-settings-reminders" class="fa-settings-section fa-reminders-section">` +
      `<div class="fa-settings-section-head">` +
      `<h3 class="fa-settings-section-title">${esc(_sKey('rem_sub', 'DAILY REMINDERS'))}</h3>` +
      `<span id="fa-reminder-status-badge" class="fa-reminder-status-badge${hasActiveReminder ? '' : ' hidden'}" role="status" aria-live="polite">${hasActiveReminder ? `${faIconSvg(_SETTINGS_ICON_CHECK, 12, 'shrink-0')}<span>${esc(activeReminderBadgeText)}</span>` : ''}</span>` +
      `</div>` +
      pushSectionHtml +
      `<div class="fa-settings-row fa-reminder-time-row"><div class="fa-settings-copy">` +
      `<label for="fa-reminder-time-input" id="fa-setting-reminder-label" class="fa-settings-row-label">${esc(_sKey('rem_lbl', 'Daily Reminder Time'))}</label>` +
      `<span id="fa-setting-reminder-desc" class="fa-settings-row-desc">${esc(reminderDesc)}</span>` +
      `</div><input type="time" id="fa-reminder-time-input" class="fa-reminder-time-input" value="${esc(reminderPrefs.time)}" aria-labelledby="fa-setting-reminder-label" aria-describedby="fa-setting-reminder-desc" /></div>` +
      calendarControlsHtml +
      `</div><div id="fa-backup-section" class="fa-settings-section fa-backup-section">` +
      `<h3 class="fa-settings-section-title">${esc(backupTitle)}</h3>` +
      `<p class="fa-settings-row-desc fa-backup-desc">${esc(backupDesc)}</p>` +
      `<div class="fa-reminder-actions fa-backup-export-actions">` +
      `<button type="button" id="fa-backup-copy-btn" class="fa-reminder-btn fa-reminder-btn--primary">${faIconSvg(_SETTINGS_ICON_COPY, 15, 'shrink-0')}<span>${esc(copyCodeLbl)}</span></button>` +
      `<button type="button" id="fa-backup-export-btn" class="fa-reminder-btn fa-reminder-btn--secondary">${faIconSvg(_SETTINGS_ICON_DOWNLOAD, 15, 'shrink-0')}<span>${esc(exportJsonLbl)}</span></button>` +
      `</div>` +
      `<div class="fa-backup-restore-wrap">` +
      `<textarea id="fa-backup-code-input" class="fa-backup-textarea" rows="2" placeholder="${esc(pastePlaceholder)}" aria-label="${esc(pastePlaceholder)}"></textarea>` +
      `<div class="fa-backup-mode-row" role="radiogroup" aria-label="${esc(restoreBtnLbl)}">` +
      `<label class="fa-backup-mode-opt"><input type="radio" name="fa-backup-mode" id="fa-backup-mode-merge" value="merge" checked /><span>${esc(mergeModeLbl)}</span></label>` +
      `<label class="fa-backup-mode-opt"><input type="radio" name="fa-backup-mode" id="fa-backup-mode-replace" value="replace" /><span>${esc(replaceModeLbl)}</span></label>` +
      `</div>` +
      `<div class="fa-reminder-actions fa-backup-restore-actions">` +
      `<button type="button" id="fa-backup-restore-btn" class="fa-reminder-btn fa-reminder-btn--primary"><span>${esc(restoreBtnLbl)}</span></button>` +
      `<button type="button" id="fa-backup-import-file-btn" class="fa-reminder-btn fa-reminder-btn--secondary">${faIconSvg(_SETTINGS_ICON_UPLOAD, 15, 'shrink-0')}<span>${esc(importFileLbl)}</span></button>` +
      `<input type="file" id="fa-backup-file-input" hidden tabindex="-1" aria-hidden="true" aria-label="${esc(importFileAriaLbl)}" accept=".json,application/json" />` +
      `</div>` +
      `<p id="fa-backup-status" class="fa-backup-status hidden" role="status" aria-live="polite"></p>` +
      `</div></div></div>`;

    modal.querySelector('#fa-settings-close-btn')?.addEventListener('click', closeSettingsModal);

    const installRowEl = modal.querySelector('#fa-settings-install-row');
    const installDescEl = modal.querySelector('#fa-setting-install-desc');
    const installCtrlEl = modal.querySelector('#fa-settings-install-control');
    const installBtnEl = modal.querySelector('#fa-settings-install-btn');

    const syncInstallRowToInstalled = (announce) => {
      runtimeState._pi = true;
      installRowEl?.setAttribute?.('data-install-state', 'installed');
      if (installDescEl) {
        installDescEl.textContent = pick(
          'Installed on your home screen.',
          'Instalada en tu pantalla de inicio.',
          'Instalado na sua tela inicial.'
        );
      }
      if (installCtrlEl) {
        installCtrlEl.innerHTML = renderInstallControl(true);
      }
      if (announce) {
        FootyAnnouncer.announce(
          pick('Playmaker installed.', 'Playmaker instalada.', 'Playmaker instalado.'),
          'polite'
        );
      }
    };

    installBtnEl?.addEventListener('click', () => {
      Promise.resolve()
        .then(() =>
          window.FootyUI?.triggerManualPWAInstall?.({ entrySource: 'settings_install_row' })
        )
        .then((res) => {
          if (res?.status === 'installed') {
            syncInstallRowToInstalled(false);
          }
        })
        .catch(() => {
          const guidance = _tKey(
            'pwa_fallback_guidance',
            'Tap your browser settings menu (⋮) and select "Install App" or "Add to Home Screen".'
          );
          window.FootyUI?.toast?.(guidance);
          FootyAnnouncer.announce(guidance, 'polite');
        });
    });

    const offlineRowEl = modal.querySelector('#fa-settings-offline-row');
    const offlineDescEl = modal.querySelector('#fa-setting-offline-desc');
    const offlineBtnEl = modal.querySelector('#fa-settings-offline-btn');
    const syncOfflineRowDom = (rawState, announce) => {
      if (!offlineRowEl && !offlineBtnEl) return;
      const meta = resolveOfflinePackMeta(rawState);
      offlineRowEl?.setAttribute?.('data-offline-state', meta.status);
      if (offlineDescEl) {
        offlineDescEl.textContent = meta.desc;
      }
      if (offlineBtnEl) {
        offlineBtnEl.className = `fa-reminder-btn ${meta.ready ? 'is-ready' : 'fa-reminder-btn--primary'} fa-settings-offline-btn`;
        offlineBtnEl.setAttribute('data-offline-state', meta.status);
        offlineBtnEl.setAttribute('aria-busy', meta.saving ? 'true' : 'false');
        offlineBtnEl.disabled = meta.saving;
        if (meta.saving) {
          offlineBtnEl.setAttribute('disabled', '');
        } else {
          offlineBtnEl.removeAttribute('disabled');
        }
        offlineBtnEl.innerHTML = renderOfflineBtnInner(meta);
      }
      if (announce && meta.ready) {
        FootyAnnouncer.announce(meta.desc, 'polite');
      }
    };

    offlineBtnEl?.addEventListener('click', () => {
      if (!lobbyApi) return;
      const current =
        typeof lobbyApi.getOfflinePackState === 'function'
          ? lobbyApi.getOfflinePackState(lang)
          : null;
      if (current?.status === 'saving' || current?.status === 'ready') {
        syncOfflineRowDom(current, false);
        return;
      }
      const triggered = lobbyApi.triggerOfflinePackSave({ lang, surface: 'settings_modal' });
      if (typeof lobbyApi.getOfflinePackState === 'function') {
        syncOfflineRowDom(lobbyApi.getOfflinePackState(lang), false);
      }
      if (!triggered) {
        const msg =
          typeof lobbyApi.getOfflinePackErrorToast === 'function'
            ? lobbyApi.getOfflinePackErrorToast(lang)
            : pick(
                "Couldn't save offline. Please try again.",
                'No se pudo guardar sin conexión. Inténtalo de nuevo.',
                'Não foi possível salvar offline. Tente novamente.'
              );
        window.FootyUI?.toast?.(msg, 'error');
        FootyAnnouncer.announce(msg, 'polite');
      }
    });

    if (typeof _cleanupSettingsListeners === 'function') {
      _cleanupSettingsListeners();
      _cleanupSettingsListeners = null;
    }
    const onAppInstalledLive = () => syncInstallRowToInstalled(true);
    const onOfflinePackStateLive = (ev) => {
      const nextState =
        ev?.detail ||
        (typeof lobbyApi?.getOfflinePackState === 'function'
          ? lobbyApi.getOfflinePackState(lang)
          : null);
      syncOfflineRowDom(nextState, true);
    };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('appinstalled', onAppInstalledLive);
      window.addEventListener('fa-offline-pack-state', onOfflinePackStateLive);
      _cleanupSettingsListeners = () => {
        window.removeEventListener?.('appinstalled', onAppInstalledLive);
        window.removeEventListener?.('fa-offline-pack-state', onOfflinePackStateLive);
      };
    }

    const timeInput = modal.querySelector('#fa-reminder-time-input');
    const icsBtn = modal.querySelector('#fa-reminder-ics-btn');
    const gcalBtn = modal.querySelector('#fa-reminder-gcal-btn');
    const reminderBadgeEl = modal.querySelector('#fa-reminder-status-badge');
    const pushToggleBtn = modal.querySelector('#fa-toggle-push-reminders');
    const pushStatusBarEl = modal.querySelector('#fa-push-status-bar');

    const triggerId = triggerEl?.id || '';
    const entry_source =
      opts?.entrySource ||
      opts?.entry_source ||
      triggerEl?._faEntrySourceOverride ||
      {
        'fa-modal-reminder-btn': 'result_modal_reminder_cta',
        'fa-modal-reminder-active': 'result_modal_reminder_cta',
        'fa-streak-risk-remind-btn': 'lobby_streak_risk_banner',
        'fa-streak-comeback-remind-btn': 'lobby_comeback_banner',
        'fa-hub-reminder-chip': 'lobby_progress_strip',
        'fa-settings-btn': 'header_settings_btn',
        'stats-lobby-backup-btn': 'stats_modal_backup_btn',
      }[triggerId] ||
      triggerId ||
      'programmatic';
    let lastCommittedTime = reminderPrefs.time;
    let pushBusy = false;
    let scheduleRequestSeq = 0;
    let pendingRetryAction = null;

    const syncPushToggleDisabled = (supportObj) => {
      if (!pushToggleBtn) return;
      const disabled = isPushToggleDisabled(supportObj);
      pushToggleBtn.disabled = disabled;
      if (disabled) {
        pushToggleBtn.setAttribute('disabled', '');
        pushToggleBtn.setAttribute('aria-disabled', 'true');
      } else {
        pushToggleBtn.removeAttribute('disabled');
        pushToggleBtn.removeAttribute('aria-disabled');
      }
    };
    syncPushToggleDisabled(pushSupport);

    const bindIosGuideBtn = () => {
      modal.querySelector('#fa-push-ios-guide-btn')?.addEventListener('click', () => {
        window.FootyUI?.showIOSInstallSheet?.({
          entrySource: 'settings_push_toggle',
          fromManual: true,
        });
      });
    };
    bindIosGuideBtn();

    let runEnablePush = null;
    let commitPushScheduleUpdate = null;

    const bindRetryBtn = () => {
      modal.querySelector('#fa-push-retry-btn')?.addEventListener('click', () => {
        if (!pendingRetryAction) return;
        const action = pendingRetryAction;
        if (action.type === 'schedule' && typeof commitPushScheduleUpdate === 'function') {
          if (timeInput) timeInput.value = action.time;
          commitPushScheduleUpdate(action.time, { trackChange: true });
        } else if (action.type === 'enable' && typeof runEnablePush === 'function') {
          runEnablePush(action.time);
        }
      });
    };

    const refreshReminderStatus = (statusOverride = null) => {
      const latest = getReminderPrefs();
      const latestSupport = getPushSupportState({ allowRemoteVapidKey: true });
      const pushOn = Boolean(
        latestSupport.reason !== 'unconfigured' &&
        latest?.pushEnabled &&
        latestSupport.supported &&
        latestSupport.permission !== 'denied'
      );
      const active = Boolean(latest?.addedAt || pushOn);
      if (pushToggleBtn) {
        pushToggleBtn.setAttribute('aria-checked', pushOn ? 'true' : 'false');
        syncPushToggleDisabled(latestSupport);
      }
      if (pushStatusBarEl) {
        const model = resolvePushStatusBarModel(latest, latestSupport, statusOverride);
        pushStatusBarEl.classList.remove('hidden', 'is-active', 'is-warn', 'is-error', 'is-saving');
        if (model.tone === 'hidden') {
          pushStatusBarEl.innerHTML = '';
          pushStatusBarEl.classList.add('hidden');
        } else {
          pushStatusBarEl.innerHTML = renderPushStatusInner(model);
          pushStatusBarEl.classList.add(`is-${model.tone}`);
          bindIosGuideBtn();
          bindRetryBtn();
        }
      }
      if (reminderBadgeEl) {
        if (active) {
          const badgeText = formatActiveReminderBadge(latest.time);
          reminderBadgeEl.innerHTML = `${faIconSvg(_SETTINGS_ICON_CHECK, 12, 'shrink-0')}<span>${esc(badgeText)}</span>`;
          reminderBadgeEl.classList.remove('hidden');
        } else {
          reminderBadgeEl.innerHTML = '';
          reminderBadgeEl.classList.add('hidden');
        }
      }
      if (active) {
        for (const staleId of [
          'fa-hub-reminder-chip',
          'fa-streak-comeback-remind-btn',
          'fa-streak-risk-remind-btn',
          'fa-modal-reminder-btn',
          'fa-modal-reminder-card',
          'stats-streak-risk-remind-btn',
        ]) {
          $id(staleId)?.remove?.();
        }
      }
    };

    const formatSavingStatusText = (targetTime) => {
      const savingDisplay = formatReminderDisplayTime(targetTime, lang);
      return _sKey(
        'rem_push_saving',
        pick(
          `Saving ${savingDisplay}...`,
          `Guardando ${savingDisplay}...`,
          `Salvando ${savingDisplay}...`
        ),
        { time: savingDisplay }
      );
    };

    runEnablePush = (selectedTime) => {
      if (pushBusy) return;
      if (pushToggleBtn?.disabled || pushToggleBtn?.getAttribute('aria-disabled') === 'true')
        return;
      pushBusy = true;
      pendingRetryAction = null;
      pushToggleBtn?.setAttribute('aria-busy', 'true');
      refreshReminderStatus({ tone: 'saving', text: formatSavingStatusText(selectedTime) });

      Promise.resolve(enablePushReminders({ time: selectedTime, lang, entry_source }))
        .then((res) => {
          if (res?.ok) {
            lastCommittedTime = selectedTime;
            pendingRetryAction = null;
            refreshReminderStatus();
          } else if (res?.reason === 'ios_not_standalone') {
            pendingRetryAction = null;
            refreshReminderStatus();
            window.FootyUI?.showIOSInstallSheet?.({
              entrySource: 'settings_push_toggle',
              fromManual: true,
            });
          } else if (
            res?.reason === 'permission_denied' ||
            res?.reason === 'unsupported' ||
            res?.reason === 'permission_dismissed'
          ) {
            pendingRetryAction = null;
            refreshReminderStatus();
            if (res.reason === 'permission_denied') {
              FootyAnnouncer.announce(pushBlockedMsg, 'polite');
            }
          } else {
            pendingRetryAction = { type: 'enable', time: selectedTime };
            const errText = resolvePushErrorMessage(res?.reason);
            refreshReminderStatus({ tone: 'error', text: errText, showRetryBtn: true });
            FootyAnnouncer.announce(errText, 'polite');
          }
        })
        .catch(() => {
          pendingRetryAction = { type: 'enable', time: selectedTime };
          const errText = resolvePushErrorMessage('network_error');
          refreshReminderStatus({ tone: 'error', text: errText, showRetryBtn: true });
          FootyAnnouncer.announce(errText, 'polite');
        })
        .finally(() => {
          pushBusy = false;
          pushToggleBtn?.removeAttribute('aria-busy');
        });
    };

    commitPushScheduleUpdate = (targetTime, { trackChange = true } = {}) => {
      const confirmedTime = lastCommittedTime;
      const reqId = ++scheduleRequestSeq;
      pendingRetryAction = null;
      refreshReminderStatus({ tone: 'saving', text: formatSavingStatusText(targetTime) });

      const handleFailure = (reason) => {
        if (reqId !== scheduleRequestSeq) return;
        lastCommittedTime = confirmedTime;
        if (timeInput) timeInput.value = confirmedTime;
        if (gcalBtn)
          gcalBtn.setAttribute('href', buildGoogleCalendarUrl({ time: confirmedTime, lang }));
        pendingRetryAction = { type: 'schedule', time: targetTime };
        const errText = resolvePushErrorMessage(reason);
        refreshReminderStatus({ tone: 'error', text: errText, showRetryBtn: true });
        FootyAnnouncer.announce(errText, 'polite');
      };

      Promise.resolve(updatePushReminderSchedule({ time: targetTime, lang, entry_source }))
        .then((res) => {
          if (reqId !== scheduleRequestSeq) return;
          if (res?.ok) {
            lastCommittedTime = targetTime;
            pendingRetryAction = null;
            if (timeInput && timeInput.value !== targetTime) timeInput.value = targetTime;
            if (gcalBtn)
              gcalBtn.setAttribute('href', buildGoogleCalendarUrl({ time: targetTime, lang }));
            if (trackChange) {
              trackEvent('daily_reminder_time_change', { value: targetTime, entry_source });
            }
            refreshReminderStatus();
            FootyAnnouncer.announce(
              pick(
                `Reminder time set to ${targetTime}.`,
                `Hora fijada a las ${targetTime}.`,
                `Horário do lembrete definido para ${targetTime}.`
              ),
              'polite'
            );
          } else {
            handleFailure(res?.reason || 'api_error');
          }
        })
        .catch(() => {
          handleFailure('network_error');
        });
    };

    pushToggleBtn?.addEventListener('click', () => {
      if (
        pushBusy ||
        pushToggleBtn.disabled ||
        pushToggleBtn.getAttribute('aria-disabled') === 'true'
      ) {
        return;
      }
      const latest = getReminderPrefs();
      const selectedTime = normalizeReminderTime(timeInput?.value ?? latest.time);

      if (latest.pushEnabled) {
        pushBusy = true;
        scheduleRequestSeq += 1;
        pendingRetryAction = null;
        pushToggleBtn.setAttribute('aria-busy', 'true');
        Promise.resolve(disablePushReminders({ time: selectedTime, lang, entry_source }))
          .then(() => {
            refreshReminderStatus();
          })
          .finally(() => {
            pushBusy = false;
            pushToggleBtn.removeAttribute('aria-busy');
          });
        return;
      }

      runEnablePush(selectedTime);
    });

    const syncReminderTime = (announce) => {
      const nextTime = normalizeReminderTime(timeInput?.value);
      if (timeInput && timeInput.value !== nextTime) timeInput.value = nextTime;
      const latestPrefs = getReminderPrefs();
      const latestSupport = getPushSupportState({ allowRemoteVapidKey: true });
      const isPushSyncActive = Boolean(
        latestSupport.reason !== 'unconfigured' &&
        latestPrefs.pushEnabled &&
        latestSupport.supported &&
        latestSupport.permission !== 'denied'
      );

      if (isPushSyncActive) {
        if (!announce) return nextTime;
        if (nextTime === lastCommittedTime) {
          scheduleRequestSeq += 1;
          pendingRetryAction = null;
          if (gcalBtn)
            gcalBtn.setAttribute('href', buildGoogleCalendarUrl({ time: nextTime, lang }));
          refreshReminderStatus();
          return nextTime;
        }
        commitPushScheduleUpdate(nextTime, { trackChange: true });
        return nextTime;
      }

      setReminderPrefs({ time: nextTime });
      if (gcalBtn) gcalBtn.setAttribute('href', buildGoogleCalendarUrl({ time: nextTime, lang }));
      refreshReminderStatus();
      if (announce) {
        FootyAnnouncer.announce(
          pick(
            `Reminder time set to ${nextTime}.`,
            `Hora fijada a las ${nextTime}.`,
            `Horário do lembrete definido para ${nextTime}.`
          ),
          'polite'
        );
        if (nextTime !== lastCommittedTime) {
          lastCommittedTime = nextTime;
          trackEvent('daily_reminder_time_change', { value: nextTime, entry_source });
        }
      }
      return nextTime;
    };

    timeInput?.addEventListener('change', () => syncReminderTime(true));
    timeInput?.addEventListener('input', () => syncReminderTime(false));

    icsBtn?.addEventListener('click', () => {
      const selectedTime = syncReminderTime(false);
      downloadDailyReminderIcs({ time: selectedTime, lang, entry_source });
      refreshReminderStatus();
    });

    gcalBtn?.addEventListener('click', () => {
      const selectedTime = syncReminderTime(false);
      openGoogleCalendarReminder({ time: selectedTime, lang, skipOpen: true, entry_source });
      refreshReminderStatus();
    });

    // Backup & Restore handlers
    const backupCopyBtn = modal.querySelector('#fa-backup-copy-btn');
    const backupExportBtn = modal.querySelector('#fa-backup-export-btn');
    const backupInput = modal.querySelector('#fa-backup-code-input');
    const backupRestoreBtn = modal.querySelector('#fa-backup-restore-btn');
    const backupImportFileBtn = modal.querySelector('#fa-backup-import-file-btn');
    const backupFileInput = modal.querySelector('#fa-backup-file-input');
    const backupReplaceRadio = modal.querySelector('#fa-backup-mode-replace');
    const backupStatusEl = modal.querySelector('#fa-backup-status');
    let replaceConfirmed = false;

    const showBackupStatus = (msg, tone = 'success') => {
      if (!backupStatusEl) return;
      backupStatusEl.textContent = msg;
      backupStatusEl.classList.remove('hidden', 'is-error', 'is-success', 'is-warn');
      backupStatusEl.classList.add(
        tone === 'error' ? 'is-error' : tone === 'warn' ? 'is-warn' : 'is-success'
      );
      FootyAnnouncer.announce(msg, 'polite');
    };

    backupReplaceRadio?.addEventListener?.('change', () => {
      replaceConfirmed = false;
    });

    backupCopyBtn?.addEventListener('click', () => {
      try {
        const code = encodeBackupCode(exportBackupPayload());
        const onCopied = () => {
          showBackupStatus(_tKey('backup_copied', 'Backup code copied to clipboard!'), 'success');
          trackEvent('backup_export', { method: 'code', entry_source });
        };
        const onCopyFallback = () => {
          if (backupInput) {
            backupInput.value = code;
            backupInput.focus?.();
            backupInput.select?.();
          }
          showBackupStatus(
            _tKey(
              'backup_copy_fallback',
              pick(
                'Could not copy automatically. Your backup code is selected below—press Ctrl/Cmd+C to copy.',
                'No se pudo copiar automáticamente. Tu código de copia está seleccionado abajo; pulsa Ctrl/Cmd+C para copiarlo.',
                'Não foi possível copiar automaticamente. Seu código de backup está selecionado abaixo—pressione Ctrl/Cmd+C para copiar.'
              )
            ),
            'warn'
          );
          trackEvent('backup_export_error', {
            method: 'code',
            reason: 'clipboard_unavailable',
            entry_source,
          });
        };
        if (navigator?.clipboard?.writeText) {
          navigator.clipboard.writeText(code).then(onCopied, onCopyFallback);
        } else {
          onCopyFallback();
        }
      } catch (err) {
        const code = /maximum size/i.test(String(err?.message || '')) ? 'too_large' : 'export_code';
        showBackupStatus(resolveBackupErrorMessage(code, lang), 'error');
        trackEvent('backup_export_error', {
          method: 'code',
          reason: 'export_failed',
          entry_source,
        });
      }
    });

    backupExportBtn?.addEventListener('click', () => {
      try {
        const { filename } = downloadBackupJson(exportBackupPayload());
        showBackupStatus(
          _tKey('backup_exported_json', `Backup downloaded (${filename}).`, { filename }),
          'success'
        );
        trackEvent('backup_export', { method: 'json', entry_source });
      } catch (_) {
        showBackupStatus(resolveBackupErrorMessage('export_json', lang), 'error');
        trackEvent('backup_export_error', {
          method: 'json',
          reason: 'export_failed',
          entry_source,
        });
      }
    });

    const runRestoreFromText = (rawText, backupSource = 'code') => {
      const mode = backupReplaceRadio?.checked ? 'replace' : 'merge';
      if (!String(rawText || '').trim()) {
        showBackupStatus(resolveBackupErrorMessage('empty', lang), 'error');
        trackEvent('backup_restore_error', {
          method: mode,
          backup_source: backupSource,
          reason: 'empty_input',
          entry_source,
        });
        return;
      }
      if (mode === 'replace' && !replaceConfirmed) {
        replaceConfirmed = true;
        showBackupStatus(
          _tKey(
            'backup_confirm_replace',
            'Click "Restore Data" again to confirm replacing all local data.'
          ),
          'warn'
        );
        return;
      }
      replaceConfirmed = false;
      const res = restoreBackup(rawText, { mode });
      if (!res.ok) {
        showBackupStatus(resolveBackupErrorMessage(res.code, lang), 'error');
        trackEvent('backup_restore_error', {
          method: mode,
          backup_source: backupSource,
          reason: 'invalid_payload',
          entry_source,
        });
        return;
      }
      if (backupInput) backupInput.value = '';
      applyDisplayPrefs(getDisplayPrefs(), 1);
      const restoredReminderPrefs = getReminderPrefs();
      const restoredTime = normalizeReminderTime(restoredReminderPrefs?.time);
      lastCommittedTime = restoredTime;
      if (timeInput) timeInput.value = restoredTime;
      if (gcalBtn) {
        gcalBtn.setAttribute('href', buildGoogleCalendarUrl({ time: restoredTime, lang }));
      }
      refreshReminderStatus();
      if (typeof window !== 'undefined' && window.FootyLobby) {
        window.FootyLobby.calculateGlobalStats?.();
        window.FootyLobby.renderDailyProgressStrip?.({ lang });
      }
      showBackupStatus(
        _tKey('backup_success', `Data restored (${res.keyCount} records)!`, {
          count: res.keyCount,
        }),
        'success'
      );
      trackEvent('backup_restore', {
        method: mode,
        backup_source: backupSource,
        value: res.keyCount,
        entry_source,
      });
    };

    backupRestoreBtn?.addEventListener('click', () => {
      runRestoreFromText(backupInput?.value || '', 'code');
    });

    backupImportFileBtn?.addEventListener('click', () => {
      backupFileInput?.click?.();
    });

    backupFileInput?.addEventListener('change', () => {
      const file = backupFileInput.files?.[0];
      if (!file) return;
      if (typeof FileReader === 'function') {
        const reader = new FileReader();
        reader.onload = () => {
          backupFileInput.value = '';
          const text = String(reader.result || '');
          if (backupInput) backupInput.value = text;
          runRestoreFromText(text, 'file');
        };
        reader.onerror = () => {
          backupFileInput.value = '';
          const mode = backupReplaceRadio?.checked ? 'replace' : 'merge';
          showBackupStatus(resolveBackupErrorMessage('file_read', lang), 'error');
          trackEvent('backup_restore_error', {
            method: mode,
            backup_source: 'file',
            reason: 'file_read_error',
            entry_source,
          });
        };
        reader.readAsText(file);
      } else {
        backupFileInput.value = '';
      }
    });

    const bindToggle = (id, key, onVal, offVal, onMsg, offMsg) => {
      modal.querySelector(id)?.addEventListener('click', () => {
        const next = getDisplayPrefs()[key] === onVal ? offVal : onVal;
        setDisplayPrefs({ [key]: next });
        FootyAnnouncer.announce(next === onVal ? onMsg() : offMsg(), 'polite');
        trackEvent('display_setting_toggle', { setting: key, value: next });
      });
    };
    bindToggle(
      '#fa-toggle-dark-theme',
      'theme',
      'dark',
      'light',
      () => _tKey('settings_dark_theme_on_announce', 'Dark theme enabled.'),
      () => _tKey('settings_dark_theme_off_announce', 'Light mode enabled.')
    );
    bindToggle(
      '#fa-toggle-high-contrast',
      'contrast',
      'high',
      'default',
      () => _tKey('settings_high_contrast_on_announce', 'High contrast mode enabled.'),
      () => _tKey('settings_high_contrast_off_announce', 'High contrast mode disabled.')
    );
    bindToggle(
      '#fa-toggle-sound-effects',
      'sound',
      'on',
      'off',
      () => _tKey('sfx_on', 'Sound on.'),
      () => _tKey('sfx_off', 'Sound off.')
    );

    modal.classList.remove('hidden');
    FootyDialog.open(modal, {
      triggerEl: triggerEl || $id('fa-settings-btn'),
      labelledBy: 'fa-settings-modal-title',
      onRequestClose: closeSettingsModal,
    });
    if (opts?.focusSection === 'reminders') {
      const remindersSec = modal.querySelector('#fa-settings-reminders');
      remindersSec?.scrollIntoView?.({ behavior: 'auto', block: 'start' });
      const pushToggle = modal.querySelector('#fa-toggle-push-reminders');
      const canFocusPushToggle =
        pushToggle && !pushToggle.disabled && pushToggle.getAttribute?.('aria-disabled') !== 'true';
      (canFocusPushToggle ? pushToggle : modal.querySelector('#fa-reminder-time-input'))?.focus?.();
    } else if (opts?.focusSection === 'backup') {
      const backupSec = modal.querySelector('#fa-backup-section');
      backupSec?.scrollIntoView?.({ behavior: 'auto', block: 'start' });
      modal.querySelector('#fa-backup-copy-btn')?.focus?.();
    }
    trackEvent('settings_modal_open', { entry_source });
  }

  function _createSettingsButton() {
    const btn = $el('button');
    btn.id = 'fa-settings-btn';
    btn.type = 'button';
    btn.className =
      'fa-header-settings-btn text-on-surface-variant hover:text-accent transition-colors p-1.5 rounded-lg hover:bg-white/5 cursor-pointer';
    btn.setAttribute('aria-label', _tKey('settings_btn_aria', 'Display settings'));
    btn.setAttribute('title', _tKey('settings_title', 'Settings'));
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

  // ── Module: src/footy-ui/js/shortcuts.js ──
  // Shared desktop keyboard shortcuts controller and bilingual help modal (#fa-shortcuts-modal)

  const NON_MODAL_OVERLAY_IDS = new Set(['fa-toast-container', 'fa-cookie-consent-banner']);
  const LEGACY_MODAL_IDS = [
    'how-to-play-modal',
    'result-modal',
    'fa-pnp-setup-modal',
    'fa-pnp-result-modal',
    'fa-confirm-modal',
    'fa-settings-modal',
    'stats-modal',
    'fa-open-challenge-modal',
    'fa-feedback-modal',
    'fa-daily-leaderboard-modal',
  ];

  const SHORTCUTS_MODAL_ID = 'fa-shortcuts-modal';
  const SHORTCUTS_FOOTER_BTN_ID = 'fa-shortcuts-footer-btn';

  const FootyShortcuts = (() => {
    let boundDoc = null;
    let modalOpen = false;
    let modeBindings = [];
    let modeHintHandler = null;
    const scopedListeners = new Map();

    function getDialog() {
      return (
        (typeof window !== 'undefined' && window.FootyUI?.FootyDialog) ||
        runtimeState._footyDialog ||
        FootyDialogProxy
      );
    }

    function isVisibleElement(el) {
      if (!el || el.isConnected === false) return false;
      const dlg = getDialog();
      const boundary = typeof document !== 'undefined' ? document.body || null : null;
      if (typeof dlg?.isElementVisible === 'function' && runtimeState._footyDialog) {
        return Boolean(dlg.isElementVisible(el, boundary));
      }
      return isElementVisible(el, boundary);
    }

    function isInteractable(el) {
      if (!el || el.disabled) return false;
      if (el.hasAttribute?.('disabled') || el.getAttribute?.('aria-disabled') === 'true') {
        return false;
      }
      return isVisibleElement(el);
    }

    function isTypingTarget(el) {
      if (!el) return false;
      const tag = String(el.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (el.isContentEditable) return true;
      const ce = el.getAttribute?.('contenteditable');
      return ce === '' || ce === 'true';
    }

    function isAnyModalOpen() {
      if (getDialog()?.isOpen?.()) return true;
      if (typeof document === 'undefined') return false;
      if (typeof document.querySelectorAll === 'function') {
        const dialogs = document.querySelectorAll(
          '[role="dialog"][aria-modal="true"], [aria-modal="true"], [role="dialog"]'
        );
        for (const el of dialogs) {
          if (
            !el ||
            NON_MODAL_OVERLAY_IDS.has(el.id) ||
            el.closest?.('#fa-toast-container, #fa-cookie-consent-banner')
          ) {
            continue;
          }
          if (isVisibleElement(el)) return true;
        }
      }
      for (const id of LEGACY_MODAL_IDS) {
        const el = $id(id);
        if (el && isVisibleElement(el)) return true;
      }
      return false;
    }

    function isModalOpen() {
      const modal = $id(SHORTCUTS_MODAL_ID);
      if (!modal) return false;
      return modalOpen && !modal.classList?.contains?.('hidden');
    }

    function isInsideScope(scope, target) {
      if (!scope) return true;
      const doc = typeof document !== 'undefined' ? document : null;
      const scopeEl = typeof scope === 'string' ? doc?.querySelector?.(scope) : scope;
      if (!scopeEl) return false;
      const active = doc?.activeElement || null;
      const matchesNode = (node) =>
        Boolean(
          node &&
          (node === scopeEl || (typeof scopeEl.contains === 'function' && scopeEl.contains(node)))
        );
      return matchesNode(target) || matchesNode(active);
    }

    function normalizeKeyToken(key) {
      if (key == null) return '';
      const raw = String(key);
      return raw.length === 1 ? raw.toLowerCase() : raw;
    }

    function formatKeyBadge(token) {
      const s = String(token || '');
      if (s === 'ArrowUp') return '↑';
      if (s === 'ArrowDown') return '↓';
      if (s === 'ArrowLeft') return '←';
      if (s === 'ArrowRight') return '→';
      if (s === 'Escape') return 'Esc';
      if (s.length === 1 && /[a-z]/i.test(s)) return s.toUpperCase();
      return s;
    }

    function renderKeycaps(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      return `<span class="fa-shortcuts-keys">${list
        .map((k) => `<kbd class="fa-kbd">${escapeStatsHtml(k)}</kbd>`)
        .join('<span class="fa-kbd-sep" aria-hidden="true">/</span>')}</span>`;
    }

    function renderModalContent(modal) {
      const title = uiT('shortcuts_title', 'Keyboard Shortcuts');
      const subtitle = uiT('shortcuts_subtitle', 'DESKTOP CONTROLS');
      const closeAria = uiT('shortcuts_close_aria', 'Close keyboard shortcuts');
      const footerNote = uiT(
        'shortcuts_footer_note',
        'Shortcuts pause automatically while typing in an input.'
      );

      const rows = [];
      for (const binding of modeBindings) {
        if (binding.hideInLegend) continue;
        const label = binding.labelKey
          ? uiT(binding.labelKey, binding.label || '')
          : binding.label || '';
        if (!label) continue;
        const display =
          binding.displayKeys && binding.displayKeys.length > 0
            ? binding.displayKeys
            : binding.keys.map(formatKeyBadge);
        rows.push({ label, keys: display });
      }

      const hasGuessInput = Boolean($id('guess-input'));
      const hasHint = typeof modeHintHandler === 'function' || Boolean($id('hint-btn'));
      const hasStats = Boolean($id('stats-btn') || $id('lobby-stats-btn'));

      const coreRows = [];
      if (hasGuessInput) {
        coreRows.push({
          label: uiT('shortcuts_action_focus_input', 'Focus guess input'),
          keys: ['/'],
        });
      }
      if (hasHint) {
        coreRows.push({ label: uiT('shortcuts_action_hint', 'Reveal hint'), keys: ['H'] });
      }
      if (hasStats) {
        coreRows.push({ label: uiT('shortcuts_action_stats', 'Open statistics'), keys: ['S'] });
      }
      coreRows.push({
        label: uiT('shortcuts_action_toggle_help', 'Toggle shortcuts guide'),
        keys: ['?'],
      });
      if (hasGuessInput) {
        coreRows.push({
          label: uiT('shortcuts_action_submit', 'Submit autocomplete pick'),
          keys: ['Enter'],
        });
      }
      coreRows.push({ label: uiT('shortcuts_action_close', 'Close modal or list'), keys: ['Esc'] });
      for (const row of coreRows) rows.push(row);

      const rowsHtml = rows
        .map(
          (row) =>
            `<div class="fa-shortcuts-row"><span class="fa-shortcuts-label">${escapeStatsHtml(row.label)}</span>${renderKeycaps(row.keys)}</div>`
        )
        .join('');

      modal.innerHTML = `<section class="fa-dialog-card fa-shortcuts-card" aria-labelledby="fa-shortcuts-title">
      <div class="fa-dialog-header">
        <div>
          <h2 id="fa-shortcuts-title" class="fa-dialog-title">${escapeStatsHtml(title)}</h2>
          <p class="fa-dialog-subtitle fa-shortcuts-subtitle">${escapeStatsHtml(subtitle)}</p>
        </div>
        <button type="button" id="fa-shortcuts-close-btn" class="fa-dialog-close-btn" aria-label="${escapeStatsHtml(closeAria)}">
          ${faIconSvg(ICON_CLOSE, 20)}
        </button>
      </div>
      <div class="fa-shortcuts-list">${rowsHtml}</div>
      <div class="fa-shortcuts-footer-note">
        <p>${escapeStatsHtml(footerNote)}</p>
      </div>
    </section>`;

      const closeBtn =
        $id('fa-shortcuts-close-btn') || modal.querySelector?.('#fa-shortcuts-close-btn');
      closeBtn?.addEventListener?.('click', () => closeModal());
    }

    function ensureModal() {
      if (typeof document === 'undefined' || !document.body) return null;
      let modal = $id(SHORTCUTS_MODAL_ID);
      if (!modal) {
        modal = $el('div');
        modal.id = SHORTCUTS_MODAL_ID;
        modal.className = 'fa-dialog-backdrop hidden';
        modal.addEventListener?.('click', (e) => {
          if (e.target === modal) closeModal();
        });
        document.body.appendChild(modal);
      }
      return modal;
    }

    function openModal(triggerEl) {
      const modal = ensureModal();
      if (!modal) return false;
      renderModalContent(modal);
      modal.classList?.remove?.('hidden');
      modalOpen = true;
      const closeBtn =
        $id('fa-shortcuts-close-btn') || modal.querySelector?.('#fa-shortcuts-close-btn');
      getDialog()?.open?.(modal, {
        triggerEl: triggerEl || (typeof document !== 'undefined' ? document.activeElement : null),
        labelledBy: 'fa-shortcuts-title',
        initialFocus: closeBtn || undefined,
        onRequestClose: () => closeModal(),
        onClose: () => {
          modalOpen = false;
          modal.classList?.add?.('hidden');
        },
      });
      if (
        needsModalI18n() &&
        typeof document !== 'undefined' &&
        document.head &&
        globalThis.HTMLScriptElement
      ) {
        ensureShellI18n().then(() => {
          if (!isModalOpen()) return;
          const active = typeof document !== 'undefined' ? document.activeElement : null;
          const hadFocus = Boolean(
            active &&
            (active === modal || modal.contains?.(active) || active.id === 'fa-shortcuts-close-btn')
          );
          renderModalContent(modal);
          if (hadFocus) {
            const newCloseBtn =
              $id('fa-shortcuts-close-btn') || modal.querySelector?.('#fa-shortcuts-close-btn');
            focusSafely(newCloseBtn);
          }
        });
      }
      return true;
    }

    function closeModal() {
      const modal = $id(SHORTCUTS_MODAL_ID);
      modalOpen = false;
      if (!modal) return false;
      getDialog()?.close?.(modal);
      modal.classList?.add?.('hidden');
      return true;
    }

    function toggleModal(triggerEl) {
      if (isModalOpen()) {
        closeModal();
        return false;
      }
      return openModal(triggerEl);
    }

    function triggerFocusGuessInput() {
      const input = $id('guess-input');
      if (!isInteractable(input)) return false;
      const focused = focusSafely(input);
      if (focused && typeof input.select === 'function') {
        try {
          input.select();
        } catch (_) {}
      }
      return focused;
    }

    function triggerHint() {
      if (typeof modeHintHandler === 'function') {
        return modeHintHandler() !== false;
      }
      const hintBtn = $id('hint-btn');
      if (!isInteractable(hintBtn)) return false;
      hintBtn.click?.();
      return true;
    }

    function triggerStats() {
      const statsBtn = $id('stats-btn') || $id('lobby-stats-btn');
      if (!isInteractable(statsBtn)) return false;
      statsBtn.click?.();
      return true;
    }

    function handleKeydown(e) {
      if (!e || e.metaKey || e.ctrlKey || e.altKey) return;

      const target = e.target || null;
      const active = typeof document !== 'undefined' ? document.activeElement || null : null;

      // If Escape is pressed inside #guess-input after dropdown.js has already closed the list,
      // blur the input so desktop shortcuts are immediately available.
      if (e.key === 'Escape' && !e.defaultPrevented && !isAnyModalOpen()) {
        const guessInput = $id('guess-input');
        if (guessInput && (target === guessInput || active === guessInput)) {
          const list = $id('autocomplete-list');
          const listHidden = !list || list.classList?.contains?.('hidden');
          if (listHidden && typeof guessInput.blur === 'function') {
            guessInput.blur();
          }
        }
        return;
      }

      if (isTypingTarget(target) || isTypingTarget(active)) return;

      // Allow '?' to close #fa-shortcuts-modal even while it is the active dialog
      if (e.key === '?') {
        if (isModalOpen()) {
          e.preventDefault?.();
          closeModal();
          return;
        }
        if (isAnyModalOpen()) return;
        e.preventDefault?.();
        openModal(active);
        return;
      }

      if (isModalOpen() || isAnyModalOpen()) return;

      const keyNorm = normalizeKeyToken(e.key);

      // Check document-level (unscoped or fallback) mode-specific bindings first
      for (const binding of modeBindings) {
        if (binding.scopedAttached) continue;
        if (typeof binding.handler !== 'function') continue;
        if (!binding.keys.includes(keyNorm)) continue;
        if (binding.scope && !isInsideScope(binding.scope, target)) continue;
        if (typeof binding.when === 'function' && !binding.when()) continue;
        e.preventDefault?.();
        binding.handler(e);
        return;
      }

      if (e.key === '/') {
        const input = $id('guess-input');
        if (isInteractable(input)) {
          e.preventDefault?.();
          triggerFocusGuessInput();
        }
        return;
      }

      if (keyNorm === 'h' && !e.shiftKey) {
        if (typeof modeHintHandler === 'function') {
          if (modeHintHandler(e) !== false) e.preventDefault?.();
          return;
        }
        const hintBtn = $id('hint-btn');
        if (isInteractable(hintBtn)) {
          e.preventDefault?.();
          hintBtn.click?.();
        }
        return;
      }

      if (keyNorm === 's' && !e.shiftKey) {
        const statsBtn = $id('stats-btn') || $id('lobby-stats-btn');
        if (isInteractable(statsBtn)) {
          e.preventDefault?.();
          statsBtn.click?.();
        }
      }
    }

    function clearScopedListeners() {
      scopedListeners.forEach((fn, el) => {
        el?.removeEventListener?.('keydown', fn);
      });
      scopedListeners.clear();
    }

    function resolveScopeElement(scope) {
      if (!scope) return null;
      if (typeof scope === 'string') {
        if (typeof document === 'undefined') return null;
        if (scope.startsWith('#') && !/[\s.[,>+~:]/.test(scope.slice(1))) {
          return $id(scope.slice(1)) || document.querySelector?.(scope) || null;
        }
        return document.querySelector?.(scope) || null;
      }
      return scope;
    }

    function attachScopedListeners() {
      clearScopedListeners();
      const byEl = new Map();
      for (const binding of modeBindings) {
        if (!binding.scope || typeof binding.handler !== 'function') continue;
        const scopeEl = resolveScopeElement(binding.scope);
        if (!scopeEl || typeof scopeEl.addEventListener !== 'function') continue;
        binding.scopedAttached = true;
        if (!byEl.has(scopeEl)) byEl.set(scopeEl, []);
        byEl.get(scopeEl).push(binding);
      }
      byEl.forEach((bindingsForEl, scopeEl) => {
        const listener = (e) => {
          if (!e || e.metaKey || e.ctrlKey || e.altKey) return;
          const target = e.target || null;
          if (!isInsideScope(scopeEl, target)) return;
          const active = typeof document !== 'undefined' ? document.activeElement || null : null;
          if (isTypingTarget(target) || isTypingTarget(active)) return;
          if (isModalOpen() || isAnyModalOpen()) return;
          const keyNorm = normalizeKeyToken(e.key);
          for (const binding of bindingsForEl) {
            if (!binding.keys.includes(keyNorm)) continue;
            if (typeof binding.when === 'function' && !binding.when()) continue;
            e.preventDefault?.();
            binding.handler(e);
            return;
          }
        };
        scopeEl.addEventListener('keydown', listener);
        scopedListeners.set(scopeEl, listener);
      });
    }

    function registerModeShortcuts(bindings) {
      clearScopedListeners();
      modeBindings = [];
      modeHintHandler = null;
      if (!bindings) return;

      let list = [];
      if (Array.isArray(bindings)) {
        list = bindings;
      } else if (typeof bindings === 'object') {
        if (typeof bindings.onHint === 'function') {
          modeHintHandler = bindings.onHint;
        }
        if (Array.isArray(bindings.shortcuts)) {
          list = bindings.shortcuts;
        } else if (bindings.key || bindings.keys) {
          list = [bindings];
        }
      }

      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const rawKeys = Array.isArray(item.keys) ? item.keys : item.key ? [item.key] : [];
        const keys = rawKeys.map(normalizeKeyToken).filter(Boolean);
        if (item.isHint && typeof item.handler === 'function') {
          modeHintHandler = item.handler;
          if (!item.label && !item.labelKey) continue;
        }
        if (keys.length === 0) continue;
        const displayKeys = Array.isArray(item.displayKeys)
          ? item.displayKeys
          : item.displayKey
            ? [item.displayKey]
            : rawKeys.map(formatKeyBadge);
        modeBindings.push({
          keys,
          displayKeys,
          label: item.label || '',
          labelKey: item.labelKey || '',
          handler: typeof item.handler === 'function' ? item.handler : null,
          scope: item.scope || null,
          scopedAttached: false,
          when: typeof item.when === 'function' ? item.when : null,
          hideInLegend: Boolean(item.hideInLegend),
        });
      }

      attachScopedListeners();

      if (isModalOpen()) {
        const modal = $id(SHORTCUTS_MODAL_ID);
        if (modal) renderModalContent(modal);
      }
    }

    function unregisterModeShortcuts() {
      clearScopedListeners();
      modeBindings = [];
      modeHintHandler = null;
      if (isModalOpen()) {
        const modal = $id(SHORTCUTS_MODAL_ID);
        if (modal) renderModalContent(modal);
      }
    }

    function mountFooterHint() {
      if (typeof document === 'undefined') return null;
      const existing = $id(SHORTCUTS_FOOTER_BTN_ID);
      if (existing) return existing;
      const footer = document.querySelector?.('footer');
      if (!footer) return null;

      const btn = $el('button');
      btn.id = SHORTCUTS_FOOTER_BTN_ID;
      btn.type = 'button';
      btn.className = 'fa-shortcuts-footer-btn hidden sm:inline-flex';
      const prefix = uiT('shortcuts_footer_prefix', 'Press');
      const suffix = uiT('shortcuts_footer_suffix', 'for shortcuts');
      const aria = uiT('shortcuts_footer_aria', 'Press ? for shortcuts');
      btn.setAttribute?.('aria-label', aria);
      btn.setAttribute?.('aria-haspopup', 'dialog');
      btn.setAttribute?.('aria-controls', SHORTCUTS_MODAL_ID);
      btn.innerHTML = `<span>${escapeStatsHtml(prefix)}</span> <kbd class="fa-kbd fa-kbd--sm" aria-hidden="true">?</kbd> <span>${escapeStatsHtml(suffix)}</span>`;
      btn.addEventListener?.('click', () => openModal(btn));

      const linksRow = footer.querySelector?.('.fa-footer-links');
      if (linksRow && linksRow.parentNode === footer && footer.insertBefore) {
        footer.insertBefore(btn, linksRow);
      } else {
        footer.appendChild?.(btn);
      }
      return btn;
    }

    function init() {
      if (typeof document === 'undefined' || !document.addEventListener) return false;
      if (boundDoc !== document) {
        if (boundDoc && typeof boundDoc.removeEventListener === 'function') {
          boundDoc.removeEventListener('keydown', handleKeydown);
        }
        document.addEventListener('keydown', handleKeydown);
        boundDoc = document;
      }
      mountFooterHint();
      return true;
    }

    function destroy() {
      if (boundDoc && typeof boundDoc.removeEventListener === 'function') {
        boundDoc.removeEventListener('keydown', handleKeydown);
      }
      boundDoc = null;
      closeModal();
      unregisterModeShortcuts();
    }

    return {
      init,
      destroy,
      openModal,
      closeModal,
      toggleModal,
      isModalOpen,
      registerModeShortcuts,
      unregisterModeShortcuts,
      mountFooterHint,
      triggerFocusGuessInput,
      triggerHint,
      triggerStats,
      MODAL_ID: SHORTCUTS_MODAL_ID,
      FOOTER_BTN_ID: SHORTCUTS_FOOTER_BTN_ID,
    };
  })();

  if (typeof window !== 'undefined' && window.FootyUI) {
    window.FootyUI.FootyShortcuts = FootyShortcuts;
  }

  // ── Module: src/footy-ui/js/runtime-bootstrap.js ──
  // Shared runtime bootstrap helpers for ESM (index.js, shell.js) and
  // compatibility IIFE (index-compat.js, shell-compat.js) entrypoints.
  // Keep this module free of gameplay-only imports so games/footy-shell.min.js
  // and games/footy-ui.min.js share the exact same static core chunks.

  /**
   * Shared runtime bootstrap for ESM and compatibility entrypoints.
   * @param {Window} global
   * @param {object} api — extra exports merged onto window.FootyUI
   * @param {Array<[Function, string]>|null} lazy — optional [loader, names] tuples for _bindLazy
   * @param {Function|null} [onInit]
   * @param {Function|null} [onPreBoot]
   * @param {Function|null} [onOutreach]
   * @param {Function|null} [onFeedback]
   * @param {Function|null} [onSupportForms]
   * @param {Function|null} [onPwaInstall]
   * @param {Function|null} [onAfterBoot]
   * @param {boolean} [deferInteractive]
   */
  function bootstrapFootyRuntime(
    global,
    api,
    lazy,
    onInit,
    onPreBoot,
    onOutreach,
    onFeedback,
    onSupportForms,
    onPwaInstall,
    onAfterBoot,
    deferInteractive
  ) {
    if (enforceCanonicalDomain()) return;

    onInit?.();

    const ui = (global.FootyUI = Object.assign(
      global.FootyUI || {},
      {
        FootyAnnouncer,
        announce: FootyAnnouncer.announce,
        FootyDialog: runtimeState._footyDialog || FootyDialogProxy,
        initBypassAndLandmarks,
        initAccentColor,
        getLocale,
        getLocaleDir,
        getLocalePrefix,
        stripLocalePrefix,
        isSpanishLocale,
        getUrlSource,
        getDisplayMode,
        replayOfflineTelemetryQueue,
        remapEmojiGrid,
        todayStr,
        toast,
        notifyLoadError,
        getActiveGameMetadata,
        setBootIsBackInTime,
        flushAnalyticsBatch,
        trackEvent,
        getVisitorId,
        getSessionId,
        initLanguageSwitcher,
        DISPLAY_PREFS_STORAGE_KEY,
        getDisplayPrefs,
        setDisplayPrefs,
        applyDisplayPrefs,
        GAMES_REGISTRY,
        getActiveDailyGameCount,
        getGameMaxScore,
        isNewGame,
        getGamePuzzleNum,
        getGamePuzzleDate,
        PUZZLE_ARCHIVE_RETENTION_DAYS,
        getMinArchivePuzzleNum,
        prefersReducedMotion,
        scrollToElement,
        FootyConsent,
      },
      api
    ));

    if (lazy) {
      for (const [load, names, onBind] of lazy) {
        const preload = _bindLazy(ui, load, names);
        onBind?.(preload);
      }
    }

    global.FootyConsent = FootyConsent;

    const d = document;
    const boot = () => {
      initBypassAndLandmarks();
      FootyAnnouncer.init();
      const daily = onPreBoot?.();
      initAnalyticsAndConsent();
      const q = global.location?.search || '';
      if (
        !FootyConsent.getConsent() &&
        (/(?:^|[?&])utm_medium=(?:outreach_(?:email|social_dm|web_form)|shorts|reels|comment_reply|social)(?:&|$)/i.test(
          q
        ) ||
          (/(?:^|[?&])utm_medium=(?:email|organic_social|organic_video|referral)(?:&|$)/i.test(q) &&
            /(?:^|[?&])utm_campaign=(?:partner_outreach_[a-z0-9_]+|[a-z0-9_]+_(?:daily|reply))(?:&|$)/i.test(
              q
            )))
      ) {
        onOutreach?.();
      }
      if (daily) trackEvent('page_view');
      if (/web_push/.test(q)) ui.trackPushLanding?.(global);
      (onFeedback || mountFeedbackTrigger)();
      if ($id('contact-form') || $id('report-bug-form')) onSupportForms?.();
      const sw = globalThis.navigator?.serviceWorker;
      if (sw) {
        const regSW = () => sw.register('/sw.js').catch(() => {});
        if (d.readyState === 'complete') regSW();
        else global.addEventListener('load', regSW, { once: true });
      }
      onPwaInstall?.();
      initLanguageSwitcher();
      runtimeState._initDelegatedAnalytics?.();
      onAfterBoot?.(daily);
    };
    const rs = d.readyState;
    if (deferInteractive ? rs !== 'complete' : rs === 'loading') {
      d.addEventListener('DOMContentLoaded', boot);
    } else boot();
  }

  // ── Module: src/footy-ui/js/shell-compat.js ──
  // Compatibility IIFE entrypoint for games/footy-shell.js.
  // Concatenated after all synchronous modules in FOOTY_SHELL_JS_MODULES by scripts/build_runtime.js.

  function initFootyShellRuntime(global) {
    runtimeState._mp = mixpanelBridge;
    runtimeState._lp = showLocalePrompt;
    bootstrapFootyRuntime(
      global,
      {
        FootyStorage,
        FootyDailyProgress,
        FootyShortcuts,
        openFeedback,
        submitFeedbackPayload,
        initContactForm,
        initReportBugForm,
        initSupportForms,
        trackOutreachReferralLanding,
        initPWAInstall,
        showIOSInstallSheet,
        renderPWABanner,
        triggerManualPWAInstall,
        getPWAInstallState,
        openStatsModal,
        closeStatsModal,
        computeGameStatsData,
        computeLobbyStatsData,
        ensureMilestonesBackfilled,
        ensureStreakRiskBannerCss: () => null,
        getTrophyShelfData,
        shareMilestoneCard,
        initDisplaySettings,
        openSettingsModal,
        closeSettingsModal,
        syncPushPlayedToday,
        trackPushLanding,
        buildDailyScorecardUrl,
        buildDailyScorecardText,
        copyScorecardText,
        shareDailyScorecard,
        resolveScorecardImageUrl,
        loadScorecardImageModule,
        shareDailyScorecardImage,
        getLeaderboardApiUrl,
        sanitizeLeaderboardNickname,
        normalizePrivateLeagueCode,
        sanitizePrivateLeagueName,
        getLeaderboardParticipantId,
        getDailyLeaderboardNickname,
        setDailyLeaderboardNickname,
        getJoinedPrivateLeagues,
        saveJoinedPrivateLeagues,
        getSelectedLeaderboardScope,
        setSelectedLeaderboardScope,
        buildPrivateLeagueInviteUrl,
        buildPrivateLeagueShareText,
        buildPrivateLeagueInviteText,
        normalizeDailyGameScore,
        collectTodayDailyLeaderboardEntries,
        fetchDailyLeaderboard,
        submitDailyLeaderboardScores,
        createPrivateLeague,
        joinPrivateLeague,
        leavePrivateLeague,
        syncOptedInDailyScores,
        replayPendingDailyLeaderboardSync,
        buildGlobalLeaderboardUrl,
        buildGlobalLeaderboardShareText,
        buildGlobalLeaderboardInviteText,
        buildGlobalLeaderboardScorecardPayload,
        shareGlobalLeaderboardRankText,
        shareGlobalLeaderboardRankWhatsApp,
        sharePrivateLeagueInviteWhatsApp,
        shareGlobalLeaderboardRankImage,
        inviteFriendsToLeaderboard,
        openDailyLeaderboardModal,
        closeDailyLeaderboardModal,
        initLobbyLeaderboard,
        renderPostGameLeaderboardCard,
        _formatErrorMessage,
        _resetDailyLeaderboardStateForTest,
      },
      null,
      () => {
        if (!runtimeState.delegatedTriggers && typeof document !== 'undefined') {
          runtimeState.delegatedTriggers = true;
          document.addEventListener?.('click', (e) => {
            const t = e?.target;
            const el = (t?.closest ? t : t?.parentNode)?.closest?.(
              '#lobby-stats-btn,[data-action="open-lobby-stats"],[data-action="open-trophy-shelf"]'
            );
            if (!el) return;
            const action = el.getAttribute?.('data-action');
            e.preventDefault?.();
            const view =
              action === 'open-trophy-shelf' ? 'trophies' : el.dataset?.view || undefined;
            const entrySource =
              el.dataset?.entrySource ||
              el.getAttribute?.('data-entry-source') ||
              (action === 'open-trophy-shelf'
                ? 'trophy_shelf_trigger'
                : el.id === 'lobby-stats-btn'
                  ? 'lobby_stats_btn'
                  : 'lobby_stats_trigger');
            openStatsModal('lobby', el, { ...(view ? { view } : {}), entrySource });
          });
        }
      },
      null,
      () => trackOutreachReferralLanding(),
      initFeedbackSystem,
      initSupportForms,
      () => initPWAInstall(true),
      () => {
        initStatsModal();
        initDisplaySettings();
        if (getActiveGameMetadata()?.gameId === 'lobby') {
          FootyShortcuts.init();
        }
        autoInitSuggestions();
        trackEvent('page_view');
      }
    );
  }

  initFootyShellRuntime(window);
})();
