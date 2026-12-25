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
    challengeInitPromise: null,
    refreshModalChallengeCards: null,
    entryScriptUrl: '',
    delegatedTriggers: false,
  };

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

  function resetVarState(snapshot) {
    varState.checkedPlayers.clear();
    if (snapshot && snapshot.checkedPlayers) {
      for (const p of snapshot.checkedPlayers) {
        varState.checkedPlayers.add(p);
      }
    }
    varState.tokens = snapshot && typeof snapshot.tokens === 'number' ? snapshot.tokens : 1;
    varState.successfulUses =
      snapshot && typeof snapshot.successfulUses === 'number' ? snapshot.successfulUses : 0;
    varState.maxSuccess =
      snapshot && typeof snapshot.maxSuccess === 'number' ? snapshot.maxSuccess : 3;
    activeWrongGuessesInstances.forEach((inst) => inst?.refreshVarButtons?.());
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

  // ── Global Configuration ──────────────────────────────────
  const FEEDBACK_WEBHOOK_URL =
    'https://script.google.com/macros/s/AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA/exec';

  // ── Canonical Domain & Route Enforcement ─────────────────
  function enforceCanonicalDomain() {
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

  const isSpanishLocale = () => {
    if (typeof FootyI18n !== 'undefined' && typeof FootyI18n.isSpanish === 'function') {
      return FootyI18n.isSpanish();
    }
    return (
      (typeof document !== 'undefined' && document.documentElement?.lang === 'es') ||
      Boolean(typeof window !== 'undefined' && window.location?.pathname?.includes('/es/'))
    );
  };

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
  function initAccentColor(hex) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const st = document.documentElement.style;
    st.setProperty('--fa-accent-rgb', `${r},${g},${b}`);
    st.setProperty('--fa-accent-glow', `rgba(${r},${g},${b},0.25)`);
  }

  // ────────────────────────────────────────────────────────
  // 9. Utility helpers
  // ────────────────────────────────────────────────────────
  function todayStr() {
    return new Date().toISOString().slice(0, 10);
  }

  function formatSolveTime(sec) {
    const s = Math.round(Number(sec));
    return Number.isFinite(s) && s > 0
      ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
      : '';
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
    el?.scrollIntoView?.({
      ...opts,
      behavior: prefersReducedMotion() ? 'auto' : opts?.behavior || 'smooth',
    });
  }

  const ICON_CLOSE = 'M18 6 6 18M6 6l12 12';
  const ICON_COOKIE =
    'M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5M9 9h0m7 6h0m-4-3h0m-3 4h0';
  const ICON_EMOJI_EVENTS =
    'M6 4H3v4a3 3 0 0 0 3 3m12-7h3v4a3 3 0 0 1-3 3M6 3h12v6a6 6 0 0 1-12 0zm6 12v6m-4 0h8';
  const ICON_RATE_REVIEW = 'M3 4h18v13H7l-4 4zm5 6h8m-8 3h5';

  function faIconSvg(d, size = 18, className = '', style = '', sw = 2) {
    const c = className ? ` class="${className}"` : '';
    const s = style ? ` style="${style}"` : '';
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${c}${s} aria-hidden="true" focusable="false"><path d="${d}"/></svg>`;
  }

  function createHeaderIconBtn(id, cls, ariaLabel, title, iconPath, onClick) {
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

  function mountStatsTrigger(gameId, onOpenStats) {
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

  function mountSettingsTrigger(onOpenSettings) {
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

  function mountFeedbackTrigger() {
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
  const DISPLAY_PREFS_STORAGE_KEY = 'footy_v2_display_prefs';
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

  function getDisplayPrefs() {
    try {
      const raw = localStorage?.getItem(DISPLAY_PREFS_STORAGE_KEY);
      if (raw) return { ...(_memoryDisplayPrefs = _normalizePrefs(JSON.parse(raw))) };
    } catch (_) {}
    return { ...(_memoryDisplayPrefs || DEFAULT_DISPLAY_PREFS) };
  }

  function applyDisplayPrefs(prefs) {
    const n = (_memoryDisplayPrefs = _normalizePrefs(prefs));
    const root = typeof document !== 'undefined' && document.documentElement;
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
      meta?.setAttribute?.('content', n.theme === 'dark' ? '#0e0e0e' : '#f8fafc');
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
  function playSfx(cue) {
    if (getDisplayPrefs().sound === 'off') return;
    if (typeof window !== 'undefined' && window.FootySfx?.play)
      return cue && window.FootySfx.play(cue);
    if (typeof document === 'undefined') return;
    if (!_sfxS) {
      _sfxS = $el('script');
      const entryUrl = runtimeState.entryScriptUrl || '/games/';
      const [withoutHash] = entryUrl.split('#');
      const qIdx = withoutHash.indexOf('?');
      const basePath = (qIdx === -1 ? withoutHash : withoutHash.slice(0, qIdx)).replace(
        /[^/]+$/,
        ''
      );
      const query = qIdx !== -1 && qIdx < withoutHash.length - 1 ? withoutHash.slice(qIdx) : '';
      _sfxS.src = `${basePath}footy-sfx.min.js${query}`;
      _sfxS.onerror = () => (_sfxS = 0);
      document.head?.appendChild?.(_sfxS);
    }
    if (cue) _sfxS.addEventListener?.('load', () => playSfx(cue), { once: true });
  }

  function setDisplayPrefs(partial) {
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

  const isPendingLeagueLoad = (gameId) => {
    if (typeof window === 'undefined' || window.FootyLeagueMode?.active) return false;
    const { search, pathname } = window.location || {};
    const lm = window.FootyLeagueMode;
    return Boolean(
      lm?.parseLeagueParams
        ? lm.parseLeagueParams(search, pathname, gameId)
        : window.FootyUI?.hasPendingLeagueParam?.(search, pathname, gameId)
    );
  };

  const isLeagueLoadInFlight = (gameId) =>
    typeof window !== 'undefined' &&
    (window.FootyLeagueMode
      ? Boolean(window.FootyLeagueMode.pendingLoad)
      : isPendingLeagueLoad(gameId));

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
    let out = '';
    for (let i = 0; i < maxScore; i++) {
      if (i && i % 5 === 0) out += '\n';
      out += i < score ? '🟩' : isPartial ? '🟨' : '⬛';
    }
    return remapEmojiGrid(out);
  }

  function getDisplayMode() {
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

  // ── Module: src/footy-ui/js/header-overflow.js ──
  function toggleHeaderOverflowMenu(btn, header, controls) {
    if (!btn || !header || !controls) return;
    if (typeof btn._faToggleOverflow === 'function') {
      btn._faToggleOverflow();
      return;
    }

    const isEs = isSpanishLocale();
    const moreLabel = isEs ? 'Más opciones' : 'More options';
    let menu = $id('fa-header-overflow-menu');
    if (!menu) {
      menu = $el('div');
      menu.id = 'fa-header-overflow-menu';
      menu.className = 'fa-header-overflow-menu hidden';
      menu.setAttribute('role', 'menu');
      menu.setAttribute('aria-label', moreLabel);
      controls.appendChild(menu);
    }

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
      if (srcEl.id) item.setAttribute('data-source-id', srcEl.id);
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
      const langLinks = switcher?.querySelectorAll
        ? Array.from(switcher.querySelectorAll('a'))
        : [];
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

    btn._faToggleOverflow = () => {
      if (isOpen) close(true);
      else open();
    };
    open();
  }

  function mountHeaderOverflowMenu() {
    if (typeof document === 'undefined') return;
    const noteBar = $id('game-note-bar');
    if (noteBar?.querySelector && !noteBar.querySelector('.fa-note-toggle')) {
      const t = $el('button');
      t.type = 'button';
      t.className = 'fa-note-toggle';
      t.setAttribute('aria-expanded', 'false');
      t.setAttribute('aria-controls', $id('game-note-text')?.id || 'game-note-text');
      t.innerHTML = `<span class="material-symbols-outlined shrink-0" style="font-size:14px" aria-hidden="true">info</span><span>${isSpanishLocale() ? 'Info de datos' : 'Data info'}</span>`;
      t.addEventListener('click', () =>
        t.setAttribute('aria-expanded', String(noteBar.classList.toggle('is-expanded')))
      );
      noteBar.insertBefore ? noteBar.insertBefore(t, noteBar.firstChild) : noteBar.appendChild?.(t);
    }
    if ($id('fa-header-more-btn')) return;
    const header = document.querySelector?.('header.fa-game-header');
    const controls = header?.querySelector?.('.fa-game-header-controls');
    if (!header || !controls || typeof document.createElement !== 'function') return;

    const moreLabel = isSpanishLocale() ? 'Más opciones' : 'More options';
    const btn = createHeaderIconBtn(
      'fa-header-more-btn',
      'fa-header-more-btn',
      moreLabel,
      moreLabel,
      'M5 12h.01M12 12h.01M19 12h.01',
      (b) => toggleHeaderOverflowMenu(b, header, controls)
    );
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', 'fa-header-overflow-menu');
    controls.appendChild(btn);
  }

  const _mo = mountHeaderOverflowMenu;

  // ── Module: src/footy-ui/js/lazy-utils.js ──
  // Lazy-only helpers and icon paths shared by dynamically loaded game chunks
  // (kept out of core.js so footy-shell.min.js and footy-ui.min.js stay under initial-graph budgets).

  const ICON_ARROW_BACK = 'M19 12H5m7 7-7-7 7-7';
  const ICON_DOWNLOAD = 'M4 17v3h16v-3M7 10l5 5 5-5m-5 5V3';
  const ICON_LEADERBOARD = 'M18 20V10M12 20V4M6 20v-6';
  const ICON_ROTATE_RIGHT = 'M21 12a9 9 0 1 1-3-6.7L21 8m0-5v5h-5';
  const ICON_WARNING =
    'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0M12 9v4m0 4h.01';

  const DAILY_BENCHMARK_CACHE_PREFIX = 'footy_daily_bench_v1_';
  const DAILY_BENCHMARK_CACHE_TTL_MS = 5 * 60 * 1000;
  const DAILY_BENCHMARK_TIMEOUT_MS = 4500;
  const DAILY_BENCHMARK_MIN_SAMPLE = 20;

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

    const url = `${FEEDBACK_WEBHOOK_URL}?action=get_daily_benchmarks&gameId=${encodeURIComponent(gid)}&puzzleNum=${encodeURIComponent(String(pNum))}`;
    const timeoutMs =
      Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DAILY_BENCHMARK_TIMEOUT_MS;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timerId = null;
    let timedOut = false;
    if (controller) {
      timerId = setTimeout(() => {
        timedOut = true;
        try {
          controller.abort();
        } catch (_) {}
      }, timeoutMs);
      if (timerId && typeof timerId.unref === 'function') timerId.unref();
    }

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
          locale: isSpanishLocale() ? 'es' : 'en',
        });
      } catch (_) {}
    };

    return fetch(url, controller ? { signal: controller.signal } : undefined)
      .then((res) => {
        if (!res || !res.ok) {
          trackBenchErr('http_error');
          return null;
        }
        return res.json().catch((err) => {
          trackBenchErr(timedOut || err?.name === 'AbortError' ? 'timeout' : 'invalid_payload');
          return null;
        });
      })
      .then((data) => {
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
      })
      .catch((err) => {
        trackBenchErr(timedOut || err?.name === 'AbortError' ? 'timeout' : 'network_error');
        return null;
      })
      .finally(() => {
        if (timerId !== null) clearTimeout(timerId);
      });
  }

  function renderCommunityBenchmarkHtml(benchmark, opts = {}) {
    if (!benchmark || typeof benchmark !== 'object') return '';
    const isEs = isSpanishLocale();
    const puzzleNum = Number(benchmark.puzzleNum) || Number(opts.puzzleNum) || 0;

    const communityTitle = uiT('b_t', isEs ? 'Comunidad de Hoy' : "Today's Community");

    if (!benchmark.ready) {
      const minSample = Number(benchmark.minSample) || DAILY_BENCHMARK_MIN_SAMPLE;
      const shortHeader = `${communityTitle} · #${puzzleNum}`;
      const lowMsg = uiT(
        'b_ls',
        { min: minSample },
        isEs
          ? `Las estadísticas globales se activan tras ${minSample} partidas hoy.`
          : `Community stats unlock after ${minSample} daily plays.`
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
    const playersLabel = uiT(
      'b_p',
      { count: sampleCount },
      isEs ? `${sampleCount} jugadores` : `${sampleCount} players`
    );
    const headerText = `${communityTitle} · ${puzzleLabel} (${playersLabel})`;
    const winRateLabel = uiT('b_wr', isEs ? '% Victoria Global' : 'Community Win Rate');
    const avgScoreLabel = uiT('b_as', isEs ? 'Media' : 'Avg Score');
    const rankLabel = uiT('b_rk', isEs ? 'Tu Posición' : 'Your Rank');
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

  function computeArcadeStreakFromRecords(records, referenceDate) {
    const dates = new Set();
    for (const data of records) collectPlayedDatesFromRecord(data, dates);
    const today =
      typeof referenceDate === 'string' && UTC_DATE_RE.test(referenceDate)
        ? referenceDate
        : todayStr();
    const yesterday = shiftLazyUtcDateStr(today, -1);
    let cursor = dates.has(today) ? today : dates.has(yesterday) ? yesterday : null;
    let streak = 0;
    while (cursor && dates.has(cursor)) {
      streak++;
      cursor = shiftLazyUtcDateStr(cursor, -1);
    }
    return streak;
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
      if (c >= 65 && c <= 90) {
        out += String.fromCharCode(c + 32);
        prevSpace = false;
      } else if (c === 38) {
        if (!prevSpace) out += ' ';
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
        const mapped =
          FAST_DIACRITIC_MAP[s[i]] ||
          s[i]
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
        if (mapped) {
          out += mapped;
          prevSpace = false;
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
      out[includeFirst ? val : normalizeStr(val)] = val;
      keys.forEach((k) => {
        out[k] = val;
      });
    });
    return out;
  };

  const CANONICAL_COUNTRY_MAP = /* @__PURE__ */ _expandMap(
    'Ivory Coast|cote d ivoire;Bosnia and Herzegovina|bosnia herzegovina;' +
      'South Korea|korea south|republic of korea;North Korea|korea north;' +
      'Turkey|turkiye;United States|usa|u s a|united states of america;' +
      'Czech Republic|czechia;Ireland|republic of ireland;' +
      'DR Congo|democratic republic of the congo|congo dr;Cape Verde|cabo verde;' +
      'North Macedonia|macedonia|fyr macedonia;New Caledonia|neukaledonien;' +
      'Turks and Caicos Islands|turks and caicosinseln;' +
      'South Sudan|southern sudan;Hong Kong|hongkong;' +
      'United Arab Emirates|uae;The Gambia|gambia;' +
      'Curacao;Réunion;St. Vincent & the Grenadines|st vincent and grenadinen|saint vincent and the grenadines;' +
      'St. Kitts & Nevis|saint kitts and nevis;St. Lucia|saint lucia'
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
  // BEGIN GENERATED: CLUB_ALIASES (from data/aliases_config.json — run `npm run build:runtime`)
  const CLUB_ALIASES = /* @__PURE__ */ _expandMap(
    '1 fc koln|cologne|fc koln|koln;1 fc nurnberg|1 fc nuremberg|nuremberg|nurnberg;' +
      'ac milan|milan;acf fiorentina|fiorentina;aek athens|pae aek;' +
      'afc ajax|ajax|ajax amsterdam;akhmat grozny|rfk akhmat grozny;' +
      'al ahli doha|al ahli sc doha;al ahli saudi|al ahli saudi fc;al hilal|al hilal saudi;' +
      'al ittihad|al ittihad club|al ittihad jeddah;alaves|deportivo alaves;' +
      'apol limassol|apollon limassol;' +
      'argentinos jrs|argentinos juniors|asociacion atletica argentinos juniors;' +
      'arsenal|arsenal fc;as monaco|association sportive de monaco|monaco;' +
      'as roma|associazione sportiva roma|roma;asteras tripolis|a g s asteras tripolis;' +
      'aston villa;atalanta|atalanta bc;athletic bilbao|athletic|athletic club|bilbao;' +
      'athletico pr|athletico paranaense;atl nacional|atletico nacional;' +
      'atletico madrid b|atl madrileno|atletico madrileno;' +
      'atletico madrid|atl madrid|atleti|atletico|atletico de madrid;' +
      'atletico mg|atletico mineiro;atromitos|aps atromitos athinon;' +
      'barcelona sc|barcelona guayaquil|barcelona sporting club;' +
      'barcelona|barca|fc barcelona|futbol barcelona;basel|basel 1893|basel 1893 ag|fcc basel;' +
      'bayer leverkusen|b leverkusen|bayer 04 leverkusen|bayer 04 leverkusen fussball|leverkusen;' +
      'bayern munich|bayern|bayern munchen|fc bayern|fc bayern munchen|fc bayern munich;' +
      'beerschot|beerschot v a|beerschot va|g beerschot|germ beerschot|kfco beerschot|vac beerschot;' +
      'birmingham|birmingham city;bologna|bologna fc 1909;' +
      'borussia dortmund|b dortmund|bor dortmund|dortmund;' +
      'borussia monchengladbach|borussia m gladbach|m gladbach;' +
      'brighton and hove albion|brighton|brighton hove albion;' +
      'c rizespor|caykur rizespor|caykur rizespor kulubu|rizespor;cardiff city|cardiff;' +
      'celta vigo|celta|celta de vigo|real celta de vigo s a d;cercle brugge;' +
      'chelsea|chelsea fc|in chelsea;clermont foot 63|clermont;' +
      'club brugge|bruges|brugge|brugge kv|club brugge kv;como 1907|como;' +
      'coventry|coventry city;cska moscow|pfk cska moskva;darmstadt 98|darmstadt;' +
      'dep la coruna|deportivo de la coruna|deportivo la coruna|rc deportivo de la coruna|rc deportivo la coruna;' +
      'dinamo zagreb|croatia zagreb|d zagreb|din zagreb|gnk dinamo zagreb;' +
      'dnipro dnipropetrovsk 2020|dnipro dnipropetrovsk;dundee united|dundee utd;' +
      'dynamo moscow|dinamo moskva;eintracht frankfurt|e frankfurt|frankfurt;' +
      'elversberg|sv 07 elversberg;' +
      'espanyol|espanyol barcelona|rcd espanyol|rcd espanyol de barcelona|reial deportiu espanyol de barcelona s a d;' +
      'everton|everton fc;fc copenhagen|copenhagen;fc porto|porto;fenerbahce|fenerbahce sk;' +
      'feyenoord rotterdam|feyenoord;fulham|fulham fc;' +
      'g bordeaux|fc girondins de bordeaux|girondins bordeaux|girondins de bordeaux;' +
      'galatasaray|galatasaray sk;genoa|genoa cfc;gz r and f|guangzhou r and f;' +
      'hacken|bk hacken;hajduk split|hnk hajduk split;hamburger|hamburg;hannover 96|hannover;' +
      'hertha berlin|hertha bsc;hull city|hull;indep santa fe|independiente santa fe;' +
      'ingolstadt 04|ingolstadt;inter miami|inter miami cf;' +
      'inter milan|fc internazionale|fc internazionale milano|inter|internazionale;' +
      'ipswich town|ipswich;juventus|juve|juve e|juventus fc;krc genk|genk;lask|lask linz;' +
      'leeds united|leeds;leicester city|leicester|leicester sa;lens|racing club de lens;' +
      'lille osc|lille|losc lille;liverpool montevideo;liverpool|liverpool fc;' +
      'livorno|livorno 1915;lokomotiv moscow|fc lokomotiv moscow|lokomotiv moskva;' +
      'luton|luton town;lyngby|lyngby bk|lyngby boldklub;' +
      'lyon|lyon decines|ol|olympique lyon|olympique lyonnais;' +
      'mainz 05|1 fsv mainz 05|fsv mainz 05|mainz;mallorca|rcd mallorca;' +
      'manchester city|man city;manchester united|man united|man utd;' +
      'marseille|olympique de marseille|olympique marseille|om;minnesota|minnesota united;' +
      'molde|molde fk;new york city;new york red bulls;newcastle united|newcastle;' +
      'norwich city|norwich;nottingham forest|forest|nott m forest|nottingham|nottm forest;' +
      'olympiacos|olympiakos|olympiakos syndesmos filathlon peiraios;orlando|orlando city;' +
      'paderborn 07|paderborn;paris saint germain|paris sg|psg;pescara|delfino pescara 1936;' +
      'peterborough|peterborough united;pisa|pisa sporting;' +
      'psv eindhoven|eindhovense voetbalvereniging philips sport vereniging|psv|psv 35;' +
      'r strasbourg|racing club de strasbourg|racing strasbourg|rc strasbourg|rc strasbourg alsace|strasbourg|strasbourg alsace;' +
      'racing club;racing santander|real racing club de santander;' +
      'rb leipzig|leipzig|rasenballsport leipzig;' +
      'real betis|betis|real betis balompie|real betis balompie s a d;' +
      'real madrid|real madrid dep;real sociedad|r sociedad|real sociedad de futbol s a d;' +
      'recr huelva|recreativo de huelva|recreativo huelva;' +
      'red bull salzburg|fc red bull salzburg|fussballclub red bull salzburg|rb salzburg|salzburg;' +
      'royal charleroi sporting|charleroi;sabah|sabah fk;salernitana|salernitana 1919;' +
      'sampdoria|uc sampdoria;san martin san juan|san martin de san juan;' +
      'schalke 04|fc schalke 04|schalke;sevilla|sevilla fc|sevilla s a d;' +
      'shakhtar d|fc shakhtar donetsk|shakhtar donetsk;sheffield united|sheff utd;' +
      'shrewsbury|shrewsbury town;sl benfica|benfica;spartak moscow|spartak moskva;' +
      'sporting cp|sporting|sporting lisbon;ss lazio|lazio|societa sportiva lazio s p a;' +
      'ssc napoli|napoli;stade brestois 29|stade brestois;stade reims|stade de reims;' +
      'stade rennais|rennes|stade rennais fc;stoke city|stoke;swansea city|swansea;' +
      'tianjin tianhai|tianjin quanjian|tj quanjian|tj tianhai;' +
      'tottenham hotspur|spurs|tottenham;' +
      'tsg hoffenheim|1899 hoffenheim|hoffenheim|tsg 1899 hoffenheim;' +
      'u catolica|universidad catolica;union sg|union saint gilloise;' +
      'valencia|valencia cf|valencia s a d;vfb stuttgart|stuttgart;vfl wolfsburg|wolfsburg;' +
      'viking fotballklubb|viking fk;villarreal|villarreal cf;' +
      'vit guimaraes|vitoria de guimaraes|vitoria guimaraes|vitoria sc;' +
      'west brom|west bromwich albion;west ham united|west ham;willem ii|willem;' +
      'wolverhampton wanderers|wolverhampton|wolves;' +
      'zenit s pb|ao fk zenit sankt peterburg|ao zenit sankt peterburg|zenit saint petersburg',
    true
  );
  // END GENERATED: CLUB_ALIASES

  const _brState = /-[A-Z]{2}$/;

  const _stripClubAffixBase = (norm) =>
    norm
      .replace(
        /^(1\s+fc|1\s+fsv|fc|cf|ac|as|ss|sv|sc|sd|cd|ud|rc|rcd|fk|sk|bk|if|ifk|ogc|us|afc|ca|vfb|vfl|tsg|bsc|fsv|sl|ssc|acf|krc|hnk|uc|kv)\s+/,
        ''
      )
      .replace(/\s+(fc|cf|sc|bk|sv|ac|sd|ud|rc|afc|bc|cp|osc|cfc|fk|kv)$/, '')
      .trim() || norm;

  function canonicalClub(str) {
    if (!str) return '';
    const raw = String(str).trim();
    const norm = normalizeStr(raw);
    if (!norm) return '';
    if (CLUB_ALIASES[norm]) return CLUB_ALIASES[norm];
    // Preserve Brazilian state suffixes like -SC, -AC, -SP, -MG, -RJ, -BA, -RS, -PR, -PE, -CE, -GO
    if (_brState.test(raw)) return norm;
    const stripped = _stripClubAffixBase(norm);
    if (CLUB_ALIASES[stripped]) return CLUB_ALIASES[stripped];
    return stripped;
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

  function evidenceMentionsClub(evidenceText, requiredClub) {
    const clean = (s) =>
      normalizeStr(s)
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const e = clean(evidenceText);
    const c = clean(requiredClub);
    if (!e || !c) return false;
    const target = canonicalClub(requiredClub);
    let pad = ` ${e} `;
    const abbrevMatch = !CLUB_ALIASES[c]
      ? c.match(/^([a-z]|atl|bor|dep|din|germ|indep|ph|vit)\s+([a-z]{2,}(?:\s+[a-z]{2,})?)$/)
      : null;
    const abbrevPrefix = abbrevMatch && abbrevMatch[2].length >= 5 ? abbrevMatch[1] : '';
    const abbrevSuffix = abbrevMatch && abbrevMatch[2].length >= 5 ? abbrevMatch[2] : '';
    const keys = Object.keys(CLUB_ALIASES);
    const cands = [c];
    if (target) {
      for (const k of keys) {
        if (CLUB_ALIASES[k] === target && !cands.includes(k)) cands.push(k);
      }
    }
    if (!CLUB_ALIASES[c]) {
      const core = stripClubAffixes(c);
      if (
        core.length > 2 &&
        (!CLUB_ALIASES[core] || CLUB_ALIASES[core] === target) &&
        !cands.includes(core)
      ) {
        cands.push(core);
      }
    }
    const comp = keys.filter(
      (k) =>
        k.includes(' ') &&
        CLUB_ALIASES[k] !== target &&
        !(abbrevSuffix && k.startsWith(abbrevPrefix) && k.endsWith(` ${abbrevSuffix}`)) &&
        pad.includes(` ${k} `) &&
        !cands.some(
          (cand) =>
            cand.length > k.length && ` ${cand} `.includes(` ${k} `) && pad.includes(` ${cand} `)
        )
    );
    comp.sort((a, b) => b.length - a.length);
    for (const k of comp) pad = pad.split(` ${k} `).join(' ');
    if (cands.some((k) => pad.includes(` ${k} `))) return true;
    return Boolean(abbrevSuffix && pad.includes(` ${abbrevSuffix}`));
  }

  const _extractId = (obj, key) => {
    if (!obj || typeof obj !== 'object') return null;
    const raw = obj[key] !== undefined ? obj[key] : obj.id;
    return raw === null || raw === undefined || raw === '' ? null : String(raw);
  };
  const _aliasesOf = (obj) =>
    obj && typeof obj === 'object' && Array.isArray(obj.Aliases || obj.aliases)
      ? obj.Aliases || obj.aliases
      : [];
  const _strOf = (v, isPlayer) =>
    typeof v === 'object'
      ? (isPlayer ? v.Name || v.name || v.player_name : v.name || v.Name) || ''
      : String(v);
  const _hasAlias = (arr, norm, canon) =>
    arr.some((a) => {
      const n = normalizeStr(a);
      return n && (n === norm || (canon && canonicalClub(a) === canon));
    });

  function isClubMatch(guess, target) {
    if (!guess || !target) return false;
    const idG = _extractId(guess, 'club_id');
    const idT = _extractId(target, 'club_id');
    if (idG !== null && idT !== null) {
      if (idG === idT) return true;
      if (/^\d+$/.test(idG) && /^\d+$/.test(idT)) return false;
    }
    const strG = _strOf(guess);
    const strT = _strOf(target);
    if (!strG || !strT) return false;
    const normG = normalizeStr(strG);
    const normT = normalizeStr(strT);
    if (normG && normT && normG === normT) return true;
    const canonG = canonicalClub(strG);
    const canonT = canonicalClub(strT);
    return (
      Boolean(canonG && canonT && canonG === canonT) ||
      _hasAlias(_aliasesOf(guess), normT, canonT) ||
      _hasAlias(_aliasesOf(target), normG, canonG)
    );
  }

  const NATIONALITY_GROUPS = (
    'england|english;spain|spanish;france|french;netherlands|dutch|holland;germany|german;' +
    'italy|italian;portugal|portuguese;argentina|argentine|argentinian;brazil|brazilian;' +
    'belgium|belgian;scotland|scottish;wales|welsh;ireland|irish;sweden|swedish;denmark|danish;' +
    'norway|norwegian;poland|polish;turkey|turkish|turkiye;greece|greek;croatia|croatian;' +
    'serbia|serbian;switzerland|swiss;austria|austrian;czech republic|czechia|czech;' +
    'ivory coast|cote d ivoire|ivorian;south korea|korea republic|korean;' +
    'united states|usa|american;japan|japanese;senegal|senegalese;nigeria|nigerian;' +
    'morocco|moroccan;egypt|egyptian;colombia|colombian;uruguay|uruguayan;chile|chilean;' +
    'mexico|mexican;canada|canadian;australia|australian'
  )
    .split(';')
    .map((g) => g.split('|'));

  function isNationalityMatch(returnedNat, requiredNat) {
    const normRetNat = normalizeStr(returnedNat || '');
    const normReqNat = normalizeStr(requiredNat || '');
    return (
      Boolean(normRetNat && normReqNat) &&
      (normRetNat === normReqNat ||
        normRetNat.includes(normReqNat) ||
        normReqNat.includes(normRetNat) ||
        NATIONALITY_GROUPS.some((g) => g.includes(normRetNat) && g.includes(normReqNat)))
    );
  }

  function isPlayerMatch(guess, target) {
    if (!guess || !target) return false;
    const idG = _extractId(guess, 'player_id');
    const idT = _extractId(target, 'player_id');
    if (idG !== null && idT !== null) return idG === idT;
    const strG = _strOf(guess, 1);
    const strT = _strOf(target, 1);
    if (!strG || !strT) return false;
    const normG = normalizeStr(strG);
    const normT = normalizeStr(strT);
    return (
      Boolean(normG && normT && normG === normT) ||
      _hasAlias(_aliasesOf(guess), normT) ||
      _hasAlias(_aliasesOf(target), normG)
    );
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

  const GAMES_REGISTRY = [
    {
      id: 'top_transfers',
      icon: 'payments',
      color: '#00f0ff',
      defaultName: 'Top Transfers',
      defaultTagline: 'Guess the record signings',
      launchDate: '2026-07-27',
      cycleDays: 360,
      supportsVar: true,
      initialLives: 5,
      lowerIsBetter: false,
    },
    {
      id: 'transfer_destination',
      icon: 'alt_route',
      color: '#39ff14',
      defaultName: 'Transfer Destination',
      defaultTagline: "Guess a player's career path",
      launchDate: '2026-07-27',
      cycleDays: 360,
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
      supportsVar: true,
      initialLives: 5,
      lowerIsBetter: false,
    },
    {
      id: 'anyone_but',
      icon: 'person_off',
      color: '#ff6699',
      defaultName: 'Anyone But',
      defaultTagline: 'Inverse trivia: guess anyone except the star',
      launchDate: '2026-10-31',
      cycleDays: 360,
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

  function isVarSupportedGame(gameId) {
    return Boolean(GAMES_REGISTRY.find((g) => g.id === gameId)?.supportsVar);
  }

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

  const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  /**
   * Calculates the monotonic chronological puzzle number (1-based) for a given game.
   * Matches the Python schedule_resolver.py arithmetic: (target_date - launch_date).days + 1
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
    return daysDiff + 1;
  }

  /**
   * Derives a puzzle's canonical UTC release date (YYYY-MM-DD) from `launchDate + (puzzleNum - 1)` days,
   * with an optional explicit `puzzleDate` or matching `window.PUZZLE_DATE` override.
   */
  function getGamePuzzleDate(game, puzzleNum, puzzleDate) {
    const explicit = typeof puzzleDate === 'string' ? puzzleDate : puzzleDate?.puzzleDate;
    if (typeof explicit === 'string' && ISO_DATE_RE.test(explicit)) return explicit;

    const gameId = typeof game === 'string' ? game : game?.id || '';
    const n = Number(puzzleNum);
    const hasValidNum = Number.isFinite(n) && n >= 1;

    const win = typeof window !== 'undefined' ? window : null;
    const winDate =
      (win && typeof win.PUZZLE_DATE === 'string' && win.PUZZLE_DATE) ||
      (typeof PUZZLE_DATE === 'string' ? PUZZLE_DATE : '');
    if (winDate && ISO_DATE_RE.test(winDate)) {
      const winGameId = win?.GAME_ID || '';
      const winPuzzleNum = Number(win?.PUZZLE_NUMBER);
      const gameMatches = !winGameId || !gameId || winGameId === gameId;
      const numMatches =
        !Number.isFinite(winPuzzleNum) ||
        winPuzzleNum <= 0 ||
        !hasValidNum ||
        Math.floor(n) === Math.floor(winPuzzleNum);
      if (gameMatches && numMatches) return winDate;
    }

    if (!game || !hasValidNum) return null;
    let entry = game;
    if (typeof game === 'string') {
      entry = GAMES_REGISTRY.find((g) => g.id === game);
      if (!entry) return null;
    }
    const launchStr = entry.launchDate || DEFAULT_LAUNCH_DATE;
    const parts = String(launchStr).split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return null;
    const utcMs = Date.UTC(parts[0], parts[1] - 1, parts[2] + (Math.floor(n) - 1));
    return new Date(utcMs).toISOString().slice(0, 10);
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

  const normType = (t) => (t === 'clubs' ? 'clubs' : 'players');
  const exactListCache = { players: new WeakMap(), clubs: new WeakMap() };
  const putFirst = (m, k, v) => k && !m.has(k) && m.set(k, v);

  const baseItemLabel = (item, isClub, includeClubName) =>
    item && typeof item === 'object'
      ? (isClub
          ? item.name || item.Name || (includeClubName && item.club_name)
          : item.Name || item.name || item.player_name) || ''
      : String(item || '');

  function buildExactIndex(items, isClub, labelFn) {
    const idx = { n: 0, p: new Map(), a: new Map(), c: isClub ? new Map() : null };
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const ord = idx.n++;
      if (!item) continue;
      putFirst(
        idx.p,
        normalizeStr(labelFn ? labelFn(item) : baseItemLabel(item, isClub, true)),
        item
      );
      const strG = baseItemLabel(item, isClub, false);
      if (!strG) continue;
      const val = isClub ? [item, ord] : item;
      const aliases = typeof item === 'object' && (item.Aliases || item.aliases);
      for (let j = -1, len = Array.isArray(aliases) ? aliases.length : 0; j < len; j++) {
        const s = j < 0 ? strG : aliases[j];
        const nk = normalizeStr(s);
        if (!nk) continue;
        putFirst(idx.a, nk, val);
        if (isClub) putFirst(idx.c, canonicalClub(s), val);
      }
    }
    return idx;
  }

  function matchExactInList(entityType, list, rawName, labelFn, cacheMap) {
    if (!Array.isArray(list) || !list.length || !rawName) return null;
    const normTarget = normalizeStr(rawName);
    if (!normTarget) return null;
    const type = normType(entityType);
    const isClub = type === 'clubs';
    if (typeof rawName !== 'string') {
      const matchFn = isClub ? isClubMatch : isPlayerMatch;
      const lbl = labelFn || ((it) => baseItemLabel(it, isClub, true));
      return (
        list.find((it) => it && normalizeStr(lbl(it)) === normTarget) ||
        list.find((it) => it && matchFn(it, rawName)) ||
        null
      );
    }
    const cache = cacheMap || exactListCache[type];
    let idx = cache.get(list);
    if (!idx || idx.n !== list.length) {
      idx = buildExactIndex(list, isClub, labelFn);
      cache.set(list, idx);
    }
    const p = idx.p.get(normTarget);
    if (p) return p;
    const a = idx.a.get(normTarget);
    if (!isClub) return a || null;
    const c = idx.c.get(canonicalClub(rawName));
    return !a ? (c ? c[0] : null) : !c || a[1] <= c[1] ? a[0] : c[0];
  }

  // ────────────────────────────────────────────────────────
  // 0.5. FootyCatalog — Prefix-sharded async catalog client
  // ────────────────────────────────────────────────────────
  const FootyCatalog = (function () {
    const shardCache = { players: new Map(), clubs: new Map() };
    const inflight = { players: new Map(), clubs: new Map() };
    const seedCache = { players: null, clubs: null };
    const seedInflight = { players: null, clubs: null };
    const loadedItemsCache = { players: null, clubs: null };
    const EMBEDDED_PLAYERS_MANIFEST = {
      split2: [
        'ab',
        'ad',
        'al',
        'an',
        'ar',
        'ba',
        'be',
        'bi',
        'bo',
        'br',
        'bu',
        'ca',
        'ce',
        'ch',
        'co',
        'cr',
        'da',
        'de',
        'di',
        'do',
        'ed',
        'el',
        'em',
        'er',
        'fa',
        'fe',
        'fi',
        'fr',
        'ga',
        'ge',
        'gi',
        'go',
        'gr',
        'gu',
        'ha',
        'he',
        'ho',
        'ja',
        'je',
        'jo',
        'ju',
        'ka',
        'ke',
        'ki',
        'ko',
        'la',
        'le',
        'li',
        'lo',
        'lu',
        'ma',
        'me',
        'mi',
        'mo',
        'mu',
        'na',
        'ni',
        'no',
        'ol',
        'pa',
        'pe',
        'pi',
        'po',
        'ra',
        're',
        'ri',
        'ro',
        'ru',
        'sa',
        'sc',
        'se',
        'sh',
        'si',
        'so',
        'st',
        'ta',
        'th',
        'ti',
        'to',
        'va',
        've',
        'vi',
        'wa',
        'wi',
        'ya',
        'za',
      ],
      split3: [
        'ale',
        'and',
        'ant',
        'bar',
        'ben',
        'car',
        'chr',
        'dan',
        'dav',
        'fer',
        'fra',
        'jos',
        'luc',
        'man',
        'mar',
        'mat',
        'mic',
        'mor',
        'nic',
        'rob',
        'sam',
        'san',
        'ser',
        'sim',
        'ste',
        'tom',
      ],
    };
    function createManifest(data) {
      const obj = data && typeof data === 'object' && !Array.isArray(data) ? data : null;
      if (!obj) return null;
      return {
        split2: new Set(Array.isArray(obj.split2) ? obj.split2 : []),
        split3: new Set(Array.isArray(obj.split3) ? obj.split3 : []),
      };
    }
    const embeddedPlayersManifest = createManifest(EMBEDDED_PLAYERS_MANIFEST);
    const manifestCache = {
      players: embeddedPlayersManifest,
      clubs: null,
    };
    const manifestInflight = { players: null, clubs: null };
    const EMPTY_MANIFEST = { split2: new Set(), split3: new Set() };
    const FOOTY_UI_SCRIPT_RE = /(?:^|\/)footy-ui(?:\.min)?\.js(?:\?|$)/;
    const FOOTY_UI_PATH_RE = /\/(?:footy-ui(?:\.min)?\.js|chunks\/[^/]+\.js)$/;
    const curScriptSrc = () => {
      const s = typeof document !== 'undefined' && document.currentScript?.src;
      return s && FOOTY_UI_SCRIPT_RE.test(s) ? s : '';
    };
    const initialScriptSrc = curScriptSrc();
    let resolvedConfig = null;

    function getConfig() {
      if (resolvedConfig) return resolvedConfig;
      let baseUrl = '../games/catalog';
      let version = '';
      try {
        let scriptSrc = initialScriptSrc || curScriptSrc();
        const scripts = !scriptSrc && typeof document !== 'undefined' && document.scripts;
        for (let i = scripts ? scripts.length - 1 : -1; i >= 0; i--) {
          const src = scripts[i].getAttribute?.('src') || scripts[i].src || '';
          if (src && FOOTY_UI_SCRIPT_RE.test(src)) {
            scriptSrc = src;
            break;
          }
        }
        scriptSrc ||= runtimeState.entryScriptUrl || '' || '';
        if (scriptSrc) {
          const qIdx = scriptSrc.indexOf('?');
          const m = qIdx !== -1 && scriptSrc.slice(qIdx + 1).match(/(?:^|&)v=([^&]+)/);
          if (m) version = decodeURIComponent(m[1]);
          const cleanSrc = qIdx !== -1 ? scriptSrc.slice(0, qIdx) : scriptSrc;
          if (FOOTY_UI_PATH_RE.test(cleanSrc)) {
            baseUrl = cleanSrc.replace(FOOTY_UI_PATH_RE, '/catalog');
          }
        }
      } catch (e) {}
      return (resolvedConfig = { baseUrl, version });
    }

    function buildUrl(entityType, fileName) {
      const cfg = getConfig();
      const q = cfg.version ? `?v=${encodeURIComponent(cfg.version)}` : '';
      return `${cfg.baseUrl}/${entityType}/${fileName}.json${q}`;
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

      let prefix = p2;
      for (const [len, splitKey] of [
        [2, 'split2'],
        [3, 'split3'],
      ]) {
        const raw = manifest?.[splitKey];
        const splitSet = raw instanceof Set ? raw : Array.isArray(raw) ? new Set(raw) : null;
        if (!splitSet?.has(prefix)) return prefix;
        if (tok.length === len) return tokIdx < rawWords.length - 1 ? `${prefix}_` : prefix;
        const ch = tok.charAt(len);
        prefix += /^[a-z]$/.test(ch) ? ch : '_';
      }
      return prefix;
    }

    function isSplitPrefix(entityType, query) {
      if (normType(entityType) !== 'players') return false;
      const m = manifestCache.players || embeddedPlayersManifest;
      const p = m && getShardPrefix(query, m);
      return Boolean(p && (m.split2.has(p) || m.split3.has(p)));
    }

    const makeEntitySlug = (text) =>
      normalizeStr(text)
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'unknown';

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
      const err = { ok: false, notFound: false, data: [] };
      if (typeof fetch !== 'function') return err;
      try {
        const res = await fetch(url);
        if (res.status === 404) return { ok: true, notFound: true, data: [] };
        return res.ok ? { ok: true, notFound: false, data: await res.json() } : err;
      } catch (_) {
        return err;
      }
    }

    const okResult = (items, cached, notFound = false) => ({ ok: true, notFound, items, cached });

    async function loadSeedResult(entityType) {
      const type = normType(entityType);
      if (seedCache[type] !== null) return okResult(seedCache[type], true);
      if (seedInflight[type]) return seedInflight[type];
      const p = fetchJson(buildUrl(type, '_seed')).then((res) => {
        seedInflight[type] = null;
        if (!res.ok) return failResult();
        const items = unpackList(type, res.data);
        seedCache[type] = items;
        loadedItemsCache[type] = null;
        return okResult(items, false, Boolean(res.notFound));
      });
      seedInflight[type] = p;
      return p;
    }

    const loadSeed = (entityType) => loadSeedResult(entityType).then((r) => r.items);

    async function loadShardResult(entityType, prefix) {
      const type = normType(entityType);
      if (!prefix) return loadSeedResult(type);
      if (shardCache[type].has(prefix)) return okResult(shardCache[type].get(prefix), true);
      if (inflight[type].has(prefix)) return inflight[type].get(prefix);

      const p = fetchJson(buildUrl(type, prefix)).then((res) => {
        inflight[type].delete(prefix);
        if (!res.ok) return failResult();
        const items = unpackList(type, res.data);
        shardCache[type].set(prefix, items);
        loadedItemsCache[type] = null;
        return okResult(items, false, Boolean(res.notFound));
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
        const manifest = createManifest(res.data) || EMPTY_MANIFEST;
        manifestCache[type] = manifest;
        return { ok: true, manifest, cached: false };
      });
      manifestInflight[type] = p;
      return p;
    }

    async function resolveShardPrefix(entityType, query) {
      const type = normType(entityType);
      const prefix = getShardPrefix(query, null);
      if (!prefix || type !== 'players') return { ok: true, prefix };
      const mRes = await loadManifest(type);
      return { ok: mRes.ok, prefix: mRes.ok ? getShardPrefix(query, mRes.manifest) : prefix };
    }

    async function loadQueryResult(entityType, query) {
      const type = normType(entityType);
      const resolved = await resolveShardPrefix(type, query);
      if (!resolved.ok) return failResult();
      return resolved.prefix ? loadShardResult(type, resolved.prefix) : loadSeedResult(type);
    }

    const loadShard = (entityType, prefix) =>
      loadShardResult(entityType, prefix).then((r) => (r.ok ? r.items : null));

    function getCachedForQuery(entityType, query) {
      const type = normType(entityType);
      const prefix = getShardPrefix(query, manifestCache[type]);
      return prefix ? (shardCache[type].get(prefix) ?? null) : seedCache[type];
    }

    function getLoadedItems(entityType) {
      const type = normType(entityType);
      if (loadedItemsCache[type] !== null) return loadedItemsCache[type];
      const combined = Array.isArray(seedCache[type]) ? [...seedCache[type]] : [];
      shardCache[type].forEach((items) => {
        for (let i = 0; i < items.length; i++) combined.push(items[i]);
      });
      loadedItemsCache[type] = combined;
      return combined;
    }

    function findCached(entityType, rawName) {
      if (!rawName) return null;
      const type = normType(entityType);
      const prefix = getShardPrefix(rawName, manifestCache[type]);
      const shard = prefix && shardCache[type].get(prefix);
      return (
        (shard && matchExactInList(type, shard, rawName)) ||
        (seedCache[type] && matchExactInList(type, seedCache[type], rawName)) ||
        matchExactInList(type, getLoadedItems(type), rawName)
      );
    }

    async function resolveMatch(entityType, rawQuery, localItems) {
      const type = normType(entityType);
      const q = String(rawQuery || '').trim();
      if (!q) return null;
      const hit = matchExactInList(type, localItems, q) || findCached(type, q);
      if (hit) return hit;
      const res = await loadQueryResult(type, q);
      return res?.ok && res.items?.length ? matchExactInList(type, res.items, q) : null;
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
        loadedItemsCache[k] = null;
      }
    }

    return {
      getShardPrefix,
      isSplitPrefix,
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

    const canAccessDom = () =>
      Boolean(
        typeof document !== 'undefined' &&
        document.getElementById &&
        document.createElement &&
        document.body?.appendChild
      );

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
    const FOCUSABLE_SELECTOR =
      'a[href],area[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),details>summary:first-of-type';

    const SKIP_INERT_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT']);
    const stack = [];
    const savedSiblingStates = new Map();
    let titleIdCounter = 0;
    let boundKeydownDoc = null;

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

      stack.push(entry);
      syncBackgroundInert();
      notifyDialogChange();
      focusView(el, opts.initialFocus);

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
      if (el.getAttribute?.('tabindex') === null) {
        el.setAttribute('tabindex', '-1');
        entry.addedTabIndex = true;
      }
      focusSafely(el);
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

  // ────────────────────────────────────────────────────────
  // 2b. Shared Focus Handoff Helpers (WCAG 2.2 SC 2.4.3)
  // ────────────────────────────────────────────────────────
  function isElementFocusableTarget(el) {
    return Boolean(
      el?.focus &&
      el.isConnected !== false &&
      !el.disabled &&
      FootyDialog.isElementVisible(el, typeof document !== 'undefined' ? document.body : null)
    );
  }

  function resolveFocusElement(candidate) {
    if (!candidate || typeof candidate !== 'string') return candidate || null;
    try {
      return typeof document !== 'undefined' ? document.querySelector?.(candidate) || null : null;
    } catch (_) {
      return null;
    }
  }

  function queryContainerFocusables(container, itemSelector) {
    if (!container) return [];
    if (!itemSelector || !container.querySelectorAll)
      return FootyDialog.getFocusableElements(container);
    try {
      return Array.from(container.querySelectorAll(itemSelector)).filter(
        (el) =>
          el &&
          !el.disabled &&
          el.isConnected !== false &&
          el.getAttribute?.('tabindex') !== '-1' &&
          FootyDialog.isElementVisible(el, container)
      );
    } catch (_) {
      return [];
    }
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
    const toArr = (v) => (Array.isArray(v) ? v : v ? [v] : []);
    const fallbacks = fallbackSelectors === undefined ? ['#guess-input'] : toArr(fallbackSelectors);
    for (const cand of [...toArr(target), ...fallbacks]) {
      const el = resolveFocusElement(cand);
      if (el && isElementFocusableTarget(el) && FootyDialog.focusSafely(el)) return el;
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
    const activeBefore = doc?.activeElement || null;
    const tryFocus = (el) => Boolean(el && moveFocusSafely(el, []));

    const triggerHeldFocus = Boolean(
      resolvedTrigger &&
      activeBefore &&
      (activeBefore === resolvedTrigger || resolvedTrigger.contains?.(activeBefore))
    );
    const containerHeldFocus = Boolean(
      resolvedContainer &&
      activeBefore &&
      activeBefore !== doc.body &&
      activeBefore !== doc.documentElement &&
      resolvedContainer.contains?.(activeBefore)
    );
    if (!opts.force && !triggerHeldFocus && !containerHeldFocus) return mutationFn();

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
        prevIndex = preList.findIndex((item) => item.contains?.(needle));
      }
      if (prevIndex >= 0) {
        nextSiblingEl = preList[prevIndex + 1] || null;
        prevSiblingEl = preList[prevIndex - 1] || null;
      }
    }

    const result = mutationFn();

    // Do not steal focus if mutation opened a modal dialog
    if (FootyDialog.isOpen()) return result;

    // If focus already moved intentionally to another connected, visible focusable control, keep it
    const activeAfter = doc?.activeElement || null;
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
      if (tryFocus(preferred)) return result;
    }

    // Priority 2: Next (or previous if last) focusable control in DOM order within container
    const postContainer = resolveFocusElement(opts.container) || resolvedContainer;
    if (postContainer) {
      if (
        nextSiblingEl &&
        nextSiblingEl !== resolvedTrigger &&
        isElementFocusableTarget(nextSiblingEl) &&
        tryFocus(nextSiblingEl)
      ) {
        return result;
      }
      const postList = queryContainerFocusables(postContainer, opts.itemSelector);
      if (
        postList.length > 0 &&
        tryFocus(postList[prevIndex >= 0 ? Math.min(prevIndex, postList.length - 1) : 0])
      ) {
        return result;
      }
      if (
        prevSiblingEl &&
        prevSiblingEl !== resolvedTrigger &&
        isElementFocusableTarget(prevSiblingEl) &&
        tryFocus(prevSiblingEl)
      ) {
        return result;
      }
    }

    // Priority 3: Fallback selectors (defaults to '#guess-input')
    moveFocusSafely(
      null,
      opts.fallbackSelectors !== undefined ? opts.fallbackSelectors : ['#guess-input']
    );
    return result;
  }

  function setFieldInvalid(field, errorId, isInvalid) {
    if (!field) return;
    const fn = isInvalid ? 'setAttribute' : 'removeAttribute';
    field[fn]?.('aria-invalid', 'true');
    if (!isInvalid || errorId) field[fn]?.('aria-describedby', errorId);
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

  // ────────────────────────────────────────────────────────
  // 2c. Focus-Only Skip Link & Header Nav Landmarks (WCAG 2.2 SC 2.4.1 & SC 1.3.1)
  // ────────────────────────────────────────────────────────
  function initBypassAndLandmarks() {
    const doc = typeof document !== 'undefined' && document.body ? document : null;
    if (!doc) return { skipLink: null, main: null, nav: null };

    const isEs = isSpanishLocale();
    const skipLabel = uiT(
      'skip_to_main',
      isEs ? 'Saltar al contenido principal' : 'Skip to main content'
    );
    const navLabel = uiT('nav_primary_aria', isEs ? 'Navegación principal' : 'Primary navigation');
    const ensureTab = (el) => {
      if (!el.hasAttribute?.('tabindex') && el.getAttribute?.('tabindex') == null)
        el.setAttribute?.('tabindex', '-1');
    };

    // 1. Ensure <main> has an id and tabindex="-1" so keyboard focus can land on it
    const main = doc.querySelector?.('main') || null;
    const targetId = main ? main.id || (main.id = 'main-content') : 'main-content';
    if (main) ensureTab(main);

    // 2. Prepend a single focus-only skip link as the first child of <body>
    let skipLink = doc.querySelector?.('.fa-skip-link') || null;
    if (main && !skipLink && typeof doc.createElement === 'function') {
      skipLink = $el('a');
      skipLink.className = 'fa-skip-link';
      skipLink.setAttribute?.('href', `#${targetId}`);
      skipLink.textContent = skipLabel;
      skipLink.addEventListener?.('click', (e) => {
        const target = $id(targetId) || doc.querySelector?.('main');
        if (!target) return;
        e?.preventDefault?.();
        ensureTab(target);
        FootyDialog.focusSafely(target);
        scrollToElement(target, { block: 'start' });
      });
      if (doc.body.insertBefore) doc.body.insertBefore(skipLink, doc.body.firstChild || null);
      else doc.body.prepend?.(skipLink);
    }

    // 3. Mark the header control group as a named navigation landmark (WCAG ARIA11)
    let nav = null;
    const header = doc.querySelector?.('header') || null;
    if (header) {
      nav =
        header.getAttribute?.('role') === 'navigation'
          ? header
          : header.querySelector?.('nav, [role="navigation"]') || null;
      if (!nav) {
        const isNavCandidate = (el) =>
          Boolean(
            el?.querySelector?.('a[href], button') && !el.querySelector?.('h1, h2, h3, h4, h5, h6')
          );
        let navTarget =
          header.querySelector?.('.fa-game-header-controls') ||
          Array.from(header.children || [])
            .reverse()
            .find((c) => (c?.tagName || '').toUpperCase() === 'DIV' && isNavCandidate(c)) ||
          null;
        if (!navTarget) {
          const langSwitcher = header.querySelector?.('#lang-switcher') || null;
          if (isNavCandidate(langSwitcher)) navTarget = langSwitcher;
        }
        if (navTarget?.setAttribute) {
          navTarget.setAttribute('role', 'navigation');
          navTarget.setAttribute('aria-label', navLabel);
          nav = navTarget;
        }
      }
    }

    return { skipLink, main, nav };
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
    for (const name of names.split(',')) {
      target[name] = (...args) => load().then((m) => m[name](...args), notifyLoadError);
    }
  }

  // ── Module: src/footy-ui/js/dropdown.js ──
  // Unified accessible autocomplete combobox component

  const _DD_ICON_WARNING =
    'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0M12 9v4m0 4h.01';

  const isObj = (v) => Boolean(v && typeof v === 'object');
  const getNat = (p) =>
    (p && (p.Nationality || p.nationality || p.country || p.country_of_citizenship)) || '';
  const getPos = (p) => (p && (p.Position || p.position)) || '';
  const ALL_SUFFIX_RE = /\(\s*all\s*\)$/i;
  const stripAll = (s) =>
    String(s || '')
      .replace(/\s*\(\s*all\s*\)$/i, '')
      .trim();

  function formatPlayerBadge(p) {
    if (!isObj(p)) return '';
    const name = p.Name || p.name || p.player_name || '';
    if (name && ALL_SUFFIX_RE.test(name)) return '';
    const rawNat = getNat(p);
    const rawPos = getPos(p);
    const i18n = typeof FootyI18n !== 'undefined' ? FootyI18n : null;
    const nat = (rawNat && i18n?.translateNationality?.(rawNat)) || rawNat;
    const pos = (rawPos && i18n?.translatePosition?.(rawPos)) || rawPos;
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
    if (!input || !list) return;

    function getItemLabel(item) {
      if (cfg.labelFn) {
        try {
          const res = cfg.labelFn(item);
          if (typeof res === 'string' && res !== '[object Object]') return res;
        } catch (e) {}
      }
      return isObj(item)
        ? item.name || item.Name || item.player_name || item.club_name || ''
        : String(item || '');
    }

    const maxResults = cfg.maxResults || 25;
    const fuzzyStrictThreshold =
      typeof cfg.fuzzyStrictThreshold === 'number' ? cfg.fuzzyStrictThreshold : 5;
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
      return catalogType === 'players' ||
        (!isClubDropdown && Array.isArray(cfg.data) && cfg.data.length >= 1000)
        ? 2
        : 1;
    }

    function nowMs() {
      return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    }

    const setAttr = (el, k, v) => el.setAttribute(k, v);
    const removeAttr = (el, name) => {
      if (el?.removeAttribute) el.removeAttribute(name);
      else el?.setAttribute?.(name, '');
    };
    const isHidden = (el) => el.classList.contains('hidden');
    const setHidden = (el, hidden) => el.classList.toggle('hidden', hidden);
    const mkEl = (tag, cls, text) => {
      const e = $el(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      return e;
    };

    const placeholderText = input.getAttribute?.('placeholder') || input.placeholder || '';
    const isClubDropdown = cfg.entityType === 'club' || /\bclub\b/i.test(placeholderText);

    const listboxId = `${cfg.listId}-listbox`;
    const feedbackId = `${cfg.listId}-feedback`;

    // WAI-ARIA 1.2 editable combobox with list autocomplete
    setAttr(input, 'role', 'combobox');
    setAttr(input, 'aria-autocomplete', 'list');
    setAttr(input, 'aria-expanded', 'false');
    setAttr(input, 'aria-controls', listboxId);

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
        _tKey(
          isClubDropdown ? 'label_guess_club' : 'label_guess_player',
          `Guess ${isClubDropdown ? 'club' : 'player'}`
        );
      setAttr(input, 'aria-label', fallbackName);
    }

    // Keep #autocomplete-list as a neutral popup shell; host listbox and sibling feedback inside
    const existingListAriaLabel = list.getAttribute?.('aria-label') || null;
    removeAttr(list, 'role');
    removeAttr(list, 'aria-label');
    list.classList.add('fa-dropdown-shell');

    const findChildById = (p, id) =>
      (p?.children && [...p.children].find((c) => c?.id === id)) || null;
    const ensureChild = (id, cls) => {
      let el = findChildById(list, id);
      if (!el) {
        el = mkEl('div', cls);
        el.id = id;
        list.appendChild(el);
      } else {
        el.className = cls;
      }
      return el;
    };
    const listboxEl = ensureChild(listboxId, 'fa-dropdown-listbox hidden');
    setAttr(listboxEl, 'role', 'listbox');
    setAttr(
      listboxEl,
      'aria-label',
      cfg.listboxLabel ||
        existingListAriaLabel ||
        _tKey(
          isClubDropdown ? 'listbox_matching_clubs' : 'listbox_matching_players',
          `Matching ${isClubDropdown ? 'clubs' : 'players'}`
        )
    );

    const feedbackEl = ensureChild(feedbackId, 'fa-dropdown-feedback hidden');

    // Visually hidden polite status live region for debounced match-count announcements
    const statusId = `${cfg.listId}-status`;
    let statusEl = $id(statusId);
    if (!statusEl || String(statusEl.getAttribute?.('role') || '') !== 'status') {
      statusEl = mkEl('div', 'fa-sr-only');
      statusEl.id = statusId;
      setAttr(statusEl, 'role', 'status');
      setAttr(statusEl, 'aria-live', 'polite');
      setAttr(statusEl, 'aria-atomic', 'true');
      if (list.parentNode?.appendChild) list.parentNode.appendChild(statusEl);
      else document.body?.appendChild?.(statusEl);
    }

    // Inline clear button inside input's relative wrapper (guarded for headless tests without parentNode)
    const clearBtnId = `${cfg.inputId}-clear-btn`;
    let clearBtn = null;
    const clearBtnLabel = () => _tKey('clear_search_aria', 'Clear search');
    const clearBtnParent = input.parentNode?.appendChild ? input.parentNode : null;

    const isClearable = () =>
      String(input.value || '').length > 0 && !input.disabled && !input.readOnly;

    function syncClearButton() {
      if (!clearBtn) return;
      setAttr(clearBtn, 'aria-label', clearBtnLabel());
      setHidden(clearBtn, !isClearable());
    }

    const trimInput = () => String(input.value || '').trim();
    const clearAndFocus = () => {
      this.reset();
      $id('error-message')?.classList.add('hidden');
      input.focus?.();
    };
    const handleClearMouseDown = (e) => e?.preventDefault?.();
    const handleClearClick = (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      if (input.disabled || input.readOnly) {
        syncClearButton();
        return;
      }
      clearAndFocus();
    };

    if (clearBtnParent) {
      clearBtn = findChildById(clearBtnParent, clearBtnId);
      if (!clearBtn) {
        clearBtn = mkEl('button', 'fa-dropdown-clear-btn hidden');
        clearBtn.id = clearBtnId;
        clearBtn.innerHTML = faIconSvg(ICON_CLOSE, 16, '', '', 2.2);
        clearBtnParent.appendChild(clearBtn);
      } else {
        clearBtn._faOnMouseDown &&
          clearBtn.removeEventListener?.('mousedown', clearBtn._faOnMouseDown);
        clearBtn._faOnClick && clearBtn.removeEventListener?.('click', clearBtn._faOnClick);
      }
      clearBtn.type = 'button';
      setAttr(clearBtn, 'type', 'button');
      clearBtn._faOnMouseDown = handleClearMouseDown;
      clearBtn._faOnClick = handleClearClick;
      clearBtn.addEventListener('mousedown', handleClearMouseDown);
      clearBtn.addEventListener('click', handleClearClick);
      input.classList.add('fa-has-clear-btn');
      syncClearButton();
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
    let positionRafId = null;

    function cancelScheduledPosition() {
      if (positionRafId === null) return;
      if (typeof window !== 'undefined') window.cancelAnimationFrame?.(positionRafId);
      positionRafId = null;
    }

    const readVv = () => {
      const ih = window.innerHeight || 0;
      const vv = window.visualViewport;
      const h = vv?.height > 0 ? vv.height : ih;
      return [ih, vv, h, ih > 0 && h < ih - 100];
    };

    const docScrollH = () => document.documentElement?.scrollHeight || 0;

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
      const scrollH = docScrollH();
      const viewH = ih > 0 ? Math.min(ih, vvH) : vvH;
      const maxByDoc = scrollH > 0 ? Math.max(0, scrollH - (window.scrollY || 0) - viewH) : needed;
      const dy = Math.round(Math.min(needed, maxByTop, maxByDoc));
      if (dy <= 8) return;

      window.scrollBy({ top: dy, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      if (kb) allowAutoScroll = false;
    }

    function positionList() {
      cancelScheduledPosition();
      if (!list || isHidden(list) || !input.getBoundingClientRect) return;
      const [, vv, vvH, kb] = readVv();
      if (vvH <= 0) return;

      const r = input.getBoundingClientRect();
      const spaceBelow = (vv?.offsetTop || 0) + vvH - r.bottom - 16;
      const scrollH = docScrollH();
      const docBelow = scrollH > 0 ? scrollH - ((window.scrollY || 0) + r.bottom) - 16 : spaceBelow;
      const st = list.style;
      const setStyle = (prop, val) => {
        if (st[prop] !== val) st[prop] = val;
      };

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
        setStyle('left', expand ? `${Math.round(rr.left - pr.left)}px` : '');
        setStyle('right', expand ? 'auto' : '');
        setStyle('width', expand ? `${Math.round(rr.width)}px` : '');
      }

      for (const [k, v] of [
        ['top', '100%'],
        ['bottom', 'auto'],
        ['marginTop', '8px'],
        ['marginBottom', '0px'],
        [
          'maxHeight',
          `${Math.min(240, Math.max(0, Math.floor(kb ? spaceBelow : Math.max(spaceBelow, docBelow))))}px`,
        ],
      ])
        setStyle(k, v);
    }

    let dlBufPrevPrev = new Int32Array(64);
    let dlBufPrev = new Int32Array(64);
    let dlBufCurr = new Int32Array(64);

    function boundedDamerauLevenshtein(a, b, maxDist) {
      const m = a.length;
      const n = b.length;
      const over = maxDist + 1;
      if (Math.abs(m - n) > maxDist) return over;
      if (!m || !n) return (m || n) <= maxDist ? m || n : over;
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
        if (rowMin > maxDist) return over;
        [prevPrev, prev, curr] = [prev, curr, prevPrev];
      }
      return prev[n];
    }

    function closeList(clearItems) {
      cancelScheduledPosition();
      clearTimeout(loadingTimer);
      setHidden(list, true);
      setHidden(listboxEl, true);
      setHidden(feedbackEl, true);
      setAttr(input, 'aria-expanded', 'false');
      removeAttr(input, 'aria-activedescendant');
      activeIndex = -1;
      if (clearItems) {
        currentItems = [];
        activeRenderPools = null;
        activeRenderQuery = '';
      }
      clearTimeout(statusTimer);
    }

    function showFeedbackOnly(row, announceMsg) {
      setHidden(listboxEl, true);
      feedbackEl.appendChild(row);
      setHidden(feedbackEl, false);
      setHidden(list, false);
      positionList();
      setAttr(input, 'aria-expanded', 'false');
      if (announceMsg) announceStatus(announceMsg);
    }

    function showLoading() {
      listboxEl.innerHTML = '';
      feedbackEl.innerHTML = '';
      activeIndex = -1;
      currentItems = [];
      removeAttr(input, 'aria-activedescendant');
      const row = mkEl(
        'div',
        'fa-dropdown-loading',
        _tKey('searching', isSpanishLocale() ? 'Buscando...' : 'Searching...')
      );
      setAttr(row, 'role', 'status');
      setAttr(row, 'aria-live', 'polite');
      showFeedbackOnly(row);
    }

    function indexItem(item, rank) {
      const obj = isObj(item);
      if (obj && item._fi) {
        if (typeof rank === 'number' && item._r === undefined) item._r = rank;
        return item;
      }
      const rawLabel = getItemLabel(item);
      const cleanLabel = stripAll(rawLabel);
      const normCleanLabel = normalizeStr(cleanLabel);
      const normLabel = cleanLabel === rawLabel ? normCleanLabel : normalizeStr(rawLabel);
      const words = normCleanLabel ? normCleanLabel.split(' ') : [];

      let aliasObjs = null;
      const aliases =
        (obj && (item.Aliases || item.aliases || item.AltNames || item.alt_names)) || [];
      if (Array.isArray(aliases) && aliases.length > 0) {
        aliasObjs = [];
        for (let j = 0; j < aliases.length; j++) {
          const a = aliases[j];
          const normA = normalizeStr(stripAll(a));
          if (normA) aliasObjs.push({ raw: a, norm: normA, words: normA.split(' ') });
        }
      }

      const value =
        typeof cfg.valueFn === 'function'
          ? Number(cfg.valueFn(item)) || 0
          : obj
            ? Number(
                item.MarketValue ||
                  item.market_value ||
                  item.highest_market_value ||
                  item.value ||
                  0
              ) || 0
            : 0;

      if (obj) {
        const rawNat = getNat(item);
        item._fi = true;
        item._rl = rawLabel;
        item._nc = normCleanLabel;
        item._nl = normLabel;
        item._w = words;
        item._a = aliasObjs;
        item._v = value;
        item._ck = rawNat ? normalizeStr(canonicalizeCountry(rawNat)) : '';
        item._r = typeof rank === 'number' ? rank : 0;
      }
      return item;
    }

    // ── Per-source reusable 2-character prefix bucket index ──
    const INDEX_CHUNK_SIZE = 2000;
    const SYNC_INDEX_THRESHOLD = 500;
    const poolIndexCache = new WeakMap();
    const exactIndexCache = new WeakMap();
    let localPoolIndex = null;
    let activeRenderPools = null;
    let activeRenderQuery = '';

    function createPoolIndex(items) {
      const poolItems = Array.isArray(items) ? items : [];
      let idleHandle = null;
      let idleUsesRic = false;
      let cancelled = false;
      const pool = {
        len: poolItems.length,
        b: new Map(),
        n: 0,
        d: false,

        add(item) {
          if (!isObj(item)) return;
          const prefixes = new Set();
          const addPrefix = (s) => {
            if (s && s.length >= 2) prefixes.add(s.slice(0, 2));
          };
          const addWords = (ws) => {
            if (!ws) return;
            for (let w = 0; w < ws.length; w++) addPrefix(ws[w]);
          };
          addPrefix(item._nc);
          addWords(item._w);
          if (item._a) {
            for (let a = 0; a < item._a.length; a++) {
              addPrefix(item._a[a].norm);
              addWords(item._a[a].words);
            }
          }
          for (const key of prefixes) {
            let bucket = pool.b.get(key);
            if (!bucket) pool.b.set(key, (bucket = []));
            bucket.push(item);
          }
        },

        ci() {
          if (idleHandle === null) return;
          if (idleUsesRic && window.cancelIdleCallback) window.cancelIdleCallback(idleHandle);
          else clearTimeout(idleHandle);
          idleHandle = null;
        },

        cancel() {
          cancelled = true;
          pool.ci();
        },

        si() {
          if (cancelled || pool.d || idleHandle !== null) return;
          if (window.requestIdleCallback) {
            idleUsesRic = true;
            idleHandle = window.requestIdleCallback(indexChunk, { timeout: 200 });
          } else {
            idleUsesRic = false;
            const t = setTimeout(indexChunk, 16);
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

        const tChunkStart = nowMs();
        let processed = 0;
        const maxPerTick = INDEX_CHUNK_SIZE * 2;
        while (pool.n < dataLen && processed < maxPerTick) {
          const end = Math.min(pool.n + 256, dataLen);
          for (; pool.n < end; pool.n++) {
            pool.add(indexItem(poolItems[pool.n], pool.n));
            processed++;
          }
          if (deadline ? deadline.timeRemaining?.() <= 4 : nowMs() - tChunkStart >= 6) {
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
            !isHidden(list) &&
            trimInput() === activeRenderQuery
          ) {
            const prev = activeIndex;
            renderList(
              searchAndRankPools(activeRenderPools, activeRenderQuery).slice(0, maxResults),
              activeRenderQuery,
              { fetchError: lastFetchError }
            );
            if (prev >= 0) {
              activeIndex = findNextSelectableIndex(prev, 1);
              highlight(activeIndex);
            }
          }
        } else {
          pool.si();
        }
      }

      if (poolItems.length <= SYNC_INDEX_THRESHOLD) {
        for (let i = 0; i < poolItems.length; i++) pool.add(indexItem(poolItems[i], i));
        pool.n = poolItems.length;
        pool.d = true;
      } else {
        pool.si();
      }

      return pool;
    }

    function getPoolIndex(items) {
      if (!Array.isArray(items)) return null;
      let idx = poolIndexCache.get(items);
      if (!idx || idx.len !== items.length) {
        idx?.cancel();
        idx = createPoolIndex(items);
        poolIndexCache.set(items, idx);
      }
      if (items === cfg.data) localPoolIndex = idx;
      return idx;
    }

    function rebuildIndex() {
      localPoolIndex?.cancel();
      if (Array.isArray(cfg.data)) poolIndexCache.delete(cfg.data);
      localPoolIndex = getPoolIndex(cfg.data);
    }

    rebuildIndex();

    function searchAndRankPools(pools, query, syncThreshold = SYNC_INDEX_THRESHOLD) {
      const normQ = normalizeStr(query);
      if (!normQ) return [];
      const activePools = Array.isArray(pools)
        ? [...new Set(pools.filter((a) => Array.isArray(a) && a.length))]
        : [];
      if (!activePools.length) return [];

      const tier1 = [];
      const tier2 = [];
      const tier3 = [];
      const tier4 = [];

      const unpackItem = (item, rank) => {
        const obj = isObj(item);
        if (obj && !item._fi) item = indexItem(item, rank);
        const rawLabel = obj ? item._rl : getItemLabel(item);
        const normCleanLabel = obj ? item._nc : normalizeStr(rawLabel);
        return [
          item,
          obj,
          rawLabel,
          normCleanLabel,
          obj ? item._w : normCleanLabel ? normCleanLabel.split(' ') : [],
          obj ? item._a : null,
          obj && typeof item._r === 'number' ? item._r : rank,
        ];
      };

      function evaluateItem(item, rank) {
        const [it, obj, rawLabel, normCleanLabel, words, aliases, itemRank] = unpackItem(
          item,
          rank
        );
        const normLabel = obj ? it._nl : normCleanLabel;

        const matchTier = (norm, ws) =>
          norm === normQ || ws.indexOf(normQ) !== -1
            ? 1
            : norm.startsWith(normQ) || ws.some((w) => w.startsWith(normQ))
              ? 2
              : norm.includes(normQ)
                ? 3
                : 99;

        let matches = normCleanLabel.includes(normQ) || normLabel.includes(normQ);
        let matchedAlias = null;
        let bestAliasTier = 99;

        if (aliases) {
          for (let j = 0; j < aliases.length; j++) {
            const al = aliases[j];
            const t = matchTier(al.norm, al.words);
            if (t < 99) {
              matches = true;
              if (t < bestAliasTier) {
                bestAliasTier = t;
                matchedAlias = al.raw;
              }
            }
          }
        }

        if (!matches && cfg.filterFn) matches = cfg.filterFn(it, query);
        if (!matches) return;

        const tier = Math.min(matchTier(normCleanLabel, words), bestAliasTier, 4);
        const entry = {
          item: it,
          v: obj ? it._v : 0,
          n: normCleanLabel.length,
          r: itemRank,
          nl: normCleanLabel,
          l: rawLabel,
          ma: matchedAlias,
        };
        (tier === 1 ? tier1 : tier === 2 ? tier2 : tier3).push(entry);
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

          const bucket = poolIdx.b.get(prefixKey);
          if (bucket) {
            for (let i = 0; i < bucket.length; i++) evaluateItem(bucket[i], bucket[i]._r);
          }

          if (poolIdx.d) {
            substringFallbackPools.push({ data, bucket, limit: dataLen });
          } else {
            // Cold first-keystroke before idle indexing completes:
            if (tColdStart === 0) tColdStart = nowMs();
            const prevIndexedCount = poolIdx.n;
            if (dataLen > syncThreshold && nowMs() - tColdStart >= 6) {
              coldBudgetExhausted = true;
            }
            // 2) Scan & index forward in pre-sorted pool within shared 6ms frame budget
            //    (small pools <= syncThreshold always index to completion synchronously)
            if (
              (!coldBudgetExhausted || dataLen <= syncThreshold) &&
              tier1.length < maxResults * 2
            ) {
              while (poolIdx.n < dataLen) {
                const item = indexItem(data[poolIdx.n], poolIdx.n);
                poolIdx.add(item);
                evaluateItem(item, poolIdx.n);
                poolIdx.n++;
                coldScanned++;
                if ((coldScanned & 127) === 0) {
                  if (tier1.length >= maxResults * 2) break;
                  if (dataLen > syncThreshold && nowMs() - tColdStart >= 6) {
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
              if (seenInBucket?.has(item)) continue;
              if (
                !(isObj(item) && item._fi) ||
                item._nc.includes(normQ) ||
                item._a?.some((al) => al.norm.includes(normQ))
              ) {
                evaluateItem(item, i);
              }
            }
          }
        }
      } else {
        for (let p = 0; p < activePools.length; p++) {
          const data = activePools[p];
          for (let i = 0; i < data.length; i++) evaluateItem(data[i], i);
        }
      }

      const strictCount = tier1.length + tier2.length + tier3.length;
      if (
        normQ.length >= 4 &&
        tier1.length === 0 &&
        strictCount < fuzzyStrictThreshold &&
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
          const [it, obj, rawLabel, normCleanLabel, words, aliases, itemRank] = unpackItem(
            item,
            rank
          );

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
            matchedItemsSet.add(it);
            tier4.push({
              item: it,
              ed: bestDist,
              v: obj ? it._v : 0,
              n: normCleanLabel.length,
              r: itemRank,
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

      const sortFn = (a, b) =>
        b.v - a.v || a.n - b.n || a.r - b.r || (a.nl < b.nl ? -1 : a.nl > b.nl ? 1 : 0);

      tier1.sort(sortFn);
      tier2.sort(sortFn);
      if (tier1.length + tier2.length < maxResults * 2) tier3.sort(sortFn);
      if (tier4.length) tier4.sort((a, b) => a.ed - b.ed || sortFn(a, b));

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
        const it = r.item;
        if (isObj(it)) {
          const pid = it.player_id;
          const cid = it.club_id;
          if (pid != null && pid !== '') {
            dedupeKey = `pid:${pid}`;
          } else if (cid != null && cid !== '') {
            dedupeKey = `cid:${cid}`;
          } else {
            const natKey = it._ck ?? normalizeStr(canonicalizeCountry(getNat(it)));
            if (natKey) {
              dedupeKey = `${norm}|${natKey}|${String(getPos(it)).trim().toLowerCase() === 'goalkeeper' ? 'gk' : 'outfield'}`;
            } else if (it.id) {
              dedupeKey = `${norm}|${it.id}`;
            }
          }
        }
        if (!seenKeys.has(dedupeKey)) {
          seenKeys.set(dedupeKey, r);
          uniqueResults.push(r);
          if (uniqueResults.length >= maxResults) break;
        } else {
          const existing = seenKeys.get(dedupeKey);
          // eslint-disable-next-line no-control-regex
          const nonAscii = (s) => /[^\x00-\x7F]/.test(s);
          if (r.v > existing.v || (r.v === existing.v && nonAscii(r.l) && !nonAscii(existing.l))) {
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
      let prevSpace = true;

      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        let chunk = '';
        if (c >= 65 && c <= 90) {
          chunk = String.fromCharCode(c + 32);
          prevSpace = false;
        } else if (" \t-._'".includes(text[i])) {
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
        }
      }

      const matchIdx = normText.indexOf(normQ);
      if (matchIdx === -1) {
        labelEl.textContent = text;
        return;
      }

      const startPos = origStart[matchIdx];
      const endPos = origStart[matchIdx + normQ.length - 1] + 1;
      const addTxt = (s) => s && labelEl.appendChild(document.createTextNode(s));
      addTxt(text.slice(0, startPos));
      labelEl.appendChild(mkEl('mark', 'fa-match-highlight', text.slice(startPos, endPos)));
      addTxt(text.slice(endPos));
    }

    const clearStatus = () => {
      if (statusEl) statusEl.textContent = '';
    };

    function buildErrorRow(message, isFooter) {
      const row = mkEl('div', isFooter ? 'fa-dropdown-error-footer' : 'fa-dropdown-error');
      setAttr(row, 'data-fa-dropdown-error', isFooter ? 'partial' : 'empty');

      const content = mkEl('div', 'fa-dropdown-error-content');

      const icon = mkEl('span', 'fa-dropdown-error-icon');
      setAttr(icon, 'aria-hidden', 'true');
      icon.innerHTML = faIconSvg(_DD_ICON_WARNING, 16, '', '', 2.2);
      content.appendChild(icon);

      content.appendChild(mkEl('span', 'fa-dropdown-error-text', message));

      const retryBtn = mkEl('button', 'fa-dropdown-retry-btn', _tKey('catalog_retry', 'Retry'));
      retryBtn.type = 'button';
      setAttr(retryBtn, 'type', 'button');
      retryBtn.addEventListener('click', (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        runQuery(trimInput() || lastQuery, { focusInput: true });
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
      const fetchError = Boolean(opts?.fetchError);
      listboxEl.innerHTML = '';
      feedbackEl.innerHTML = '';
      activeIndex = -1;
      currentItems = items;
      removeAttr(input, 'aria-activedescendant');

      if (!items.length) {
        if (fetchError) {
          const errMsg = _tKey(
            isClubDropdown ? 'catalog_error_clubs' : 'catalog_error_players',
            `Could not load ${isClubDropdown ? 'club' : 'player'} list. Check your connection.`
          );
          showFeedbackOnly(buildErrorRow(errMsg, false), errMsg);
          return;
        }
        const trimmedQuery = (typeof query === 'string' ? query : trimInput()).trim();
        if (trimmedQuery.length >= getMinQueryLength()) {
          const emptyMsg = _tKey(
            isClubDropdown ? 'no_matches_club' : 'no_matches',
            `No matching ${isClubDropdown ? 'clubs' : 'players'} found`
          );
          showFeedbackOnly(mkEl('div', 'fa-dropdown-empty', emptyMsg), emptyMsg);
          return;
        }
        closeList(false);
        clearStatus();
        return;
      }

      const frag = document.createDocumentFragment?.() || null;
      const target = frag || listboxEl;
      const activeQuery = typeof query === 'string' ? query : trimInput();

      const alreadyUsedLabel = _tKey(
        'badge_already_used',
        isSpanishLocale() ? 'Ya usado' : 'Already Used'
      );

      items.forEach((item, idx) => {
        const used = isItemUsed(item);
        const row = mkEl('div', used ? 'fa-dropdown-row fa-dropdown-row-used' : 'fa-dropdown-row');
        row.id = `${cfg.listId}-row-${idx}`;
        setAttr(row, 'role', 'option');
        setAttr(row, 'aria-selected', 'false');
        if (used) setAttr(row, 'aria-disabled', 'true');

        const itemLabel = getItemLabel(item);
        const label = $el('span');
        appendHighlightedLabel(label, itemLabel, activeQuery);
        row.appendChild(label);

        if (effectiveBadgeFn) {
          const badgeText = effectiveBadgeFn(item);
          const isAllAlias =
            item &&
            (ALL_SUFFIX_RE.test(itemLabel) ||
              (isObj(item) &&
                (ALL_SUFFIX_RE.test(item.Name || item.name || item.player_name || '') ||
                  (!getPos(item) && !getNat(item)))));
          if (badgeText && !isAllAlias) {
            const disambig = isObj(item)
              ? String(item.Disambiguator || item.disambiguator || '').trim()
              : '';
            const fullBadgeText =
              disambig && !badgeText.toLowerCase().includes(disambig.toLowerCase())
                ? `${badgeText} · ${disambig}`
                : badgeText;
            row.appendChild(mkEl('span', 'fa-row-badge', fullBadgeText));
          }
        }

        if (used) {
          row.appendChild(mkEl('span', 'fa-row-badge fa-row-badge-used', alreadyUsedLabel));
        } else {
          row.addEventListener('click', () => select(item));
        }
        target.appendChild(row);
      });

      if (frag) listboxEl.appendChild(frag);
      setHidden(listboxEl, false);

      const partialMsg = fetchError
        ? _tKey('catalog_partial_offline', 'Offline — showing cached results.')
        : '';
      if (fetchError) feedbackEl.appendChild(buildErrorRow(partialMsg, true));
      setHidden(feedbackEl, !fetchError);

      const wasHidden = isHidden(list);
      setHidden(list, false);
      if (wasHidden && allowAutoScroll) {
        ensureInputVisible();
        allowAutoScroll = false;
      }
      positionList();
      setAttr(input, 'aria-expanded', 'true');
      const countMsg =
        items.length === 1
          ? _tKey('results_available_one', '1 result available')
          : _tKey('results_available_many', `${items.length} results available`, {
              count: items.length,
            });
      announceStatus(fetchError ? `${countMsg}. ${partialMsg}` : countMsg);
    }

    function highlight(idx) {
      currentItems.forEach((_, i) => {
        const row = $id(`${cfg.listId}-row-${i}`);
        if (!row) return;
        const isActive = i === idx;
        row.classList.toggle('fa-active', isActive);
        setAttr(row, 'aria-selected', String(isActive));
        if (isActive) row.scrollIntoView({ block: 'nearest' });
      });
      if (idx >= 0 && idx < currentItems.length) {
        setAttr(input, 'aria-activedescendant', `${cfg.listId}-row-${idx}`);
      } else {
        removeAttr(input, 'aria-activedescendant');
      }
    }

    function select(item) {
      selectedItem = item;
      lastFetchError = false;
      input.value = getItemLabel(item);
      closeList(false);
      clearStatus();
      $id('error-message')?.classList.add('hidden');
      syncClearButton();
      if (!cfg.keepFocusOnSelect && isCoarsePointerDevice()) input.blur?.();
      else input.focus?.();
      cfg.onSelect?.(item);
    }

    // Public methods
    Object.assign(this, {
      clearSelection: () => {
        selectedItem = null;
      },
      getSelected: () => selectedItem,
      hasFetchError: () => lastFetchError,
      reportSubmitError: (opts) =>
        reportCatalogError(
          this,
          Object.assign({ entity: isClubDropdown ? 'clubs' : 'players' }, opts)
        ),
      setData: (newData) => {
        cfg.data = newData;
        rebuildIndex();
      },
      reset: () => {
        clearTimeout(debounceTimer);
        clearTimeout(loadingTimer);
        ++requestSeq;
        input.value = '';
        selectedItem = null;
        lastFetchError = false;
        lastQuery = '';
        closeList(true);
        clearStatus();
        syncClearButton();
      },
      retryLastQuery: (opts) => {
        clearTimeout(debounceTimer);
        const q = trimInput() || lastQuery;
        return q ? runQuery(q, opts) : Promise.resolve([]);
      },
      getActiveIndex: () => activeIndex,
      selectHighlightedOrTop: () => {
        const targetIdx = currentItems.length ? getTargetIdx() : -1;
        if (targetIdx < 0) return null;
        const item = currentItems[targetIdx];
        select(item);
        return item;
      },
      positionList,
      getTopMatch: (query) => {
        const q = (query || input.value || '').trim();
        if (!q) return null;
        const pools = catalogType
          ? [
              cfg.data,
              FootyCatalog.getCachedForQuery(catalogType, q) ||
                FootyCatalog.getLoadedItems(catalogType),
            ]
          : [cfg.data];
        return searchAndRankPools(pools, q, 2000)[0] || null;
      },
      resolveMatch: async (query, opts) => {
        lastFetchError = false;
        const q = (query || input.value || '').trim();
        if (!q) return null;
        const matchFn = catalogType === 'clubs' ? isClubMatch : isPlayerMatch;
        if (selectedItem && matchFn(selectedItem, q)) return selectedItem;
        const local = Array.isArray(cfg.data) ? cfg.data : [];
        const hasCustomLabelFn = typeof cfg.labelFn === 'function';
        const findExact = (arr) =>
          matchExactInList(
            catalogType,
            arr,
            q,
            hasCustomLabelFn ? getItemLabel : null,
            hasCustomLabelFn ? exactIndexCache : null
          );
        const localExact = findExact(local);
        if (localExact) return localExact;
        let remoteSource = null;
        if (catalogType) {
          remoteSource = FootyCatalog.getCachedForQuery(catalogType, q);
          if (remoteSource === null) {
            const res = await FootyCatalog.loadQueryResult(catalogType, q);
            lastFetchError = !res?.ok;
            remoteSource = lastFetchError ? FootyCatalog.getLoadedItems(catalogType) : res.items;
          }
          const remoteExact = findExact(remoteSource);
          if (remoteExact) return remoteExact;
        }
        if (opts?.exactOnly) return null;
        return (
          searchAndRankPools(remoteSource ? [local, remoteSource] : [local], q, 2000)[0] || null
        );
      },
      getCurrentItems: () => currentItems,
    });

    function runQuery(rawQ, opts) {
      clearTimeout(loadingTimer);
      const q = String(rawQ || '').trim();
      lastQuery = q;
      const mySeq = ++requestSeq;

      if (!q || q.length < getMinQueryLength()) {
        lastFetchError = false;
        closeList(true);
        clearStatus();
        return Promise.resolve([]);
      }
      const renderPools = (pools, failed) => {
        lastFetchError = failed;
        activeRenderPools = pools;
        activeRenderQuery = q;
        const matches = searchAndRankPools(pools, q).slice(0, maxResults);
        renderList(matches, q, { fetchError: failed });
        return matches;
      };

      if (!catalogType) return Promise.resolve(renderPools([cfg.data], false));

      const cached = FootyCatalog.getCachedForQuery(catalogType, q);
      if (cached !== null) return Promise.resolve(renderPools([cfg.data, cached], false));

      // Subtle loading indicator only if fetch takes >120ms
      loadingTimer = setTimeout(() => {
        if (mySeq === requestSeq && trimInput() === q) showLoading();
      }, 120);

      const finishFetch = (failed, poolSource) => {
        clearTimeout(loadingTimer);
        if (mySeq !== requestSeq || trimInput() !== q) return null;
        const matches = renderPools([cfg.data, poolSource], failed);
        if (opts?.focusInput) input.focus();
        return matches;
      };

      return FootyCatalog.loadQueryResult(catalogType, q)
        .then((res) => {
          const failed = !res?.ok;
          return finishFetch(failed, failed ? FootyCatalog.getLoadedItems(catalogType) : res.items);
        })
        .catch(() => finishFetch(true, FootyCatalog.getLoadedItems(catalogType)));
    }

    // Debounce helper
    let debounceTimer = null;
    input.addEventListener('input', () => {
      syncClearButton();
      clearTimeout(debounceTimer);
      clearTimeout(loadingTimer);
      selectedItem = null; // typing invalidates a previous selection
      ++requestSeq; // invalidate any in-flight request immediately
      let delay = 80;
      if (catalogType) {
        const q = trimInput();
        delay =
          !q || q.length < getMinQueryLength() || FootyCatalog.getCachedForQuery(catalogType, q)
            ? 20
            : typeof cfg.remoteDebounceMs === 'number'
              ? cfg.remoteDebounceMs
              : FootyCatalog.isSplitPrefix?.(catalogType, q)
                ? 220
                : 150;
      }
      debounceTimer = setTimeout(() => runQuery(input.value), delay);
    });

    const getTargetIdx = () =>
      activeIndex >= 0 && !isItemUsed(currentItems[activeIndex])
        ? activeIndex
        : findFirstSelectableIndex();

    input.addEventListener('keydown', (e) => {
      if (isHidden(list)) {
        if (e.key === 'Escape' && isClearable()) {
          e.preventDefault?.();
          clearAndFocus();
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        closeList(false);
      } else if (e.key === 'Tab') {
        if (!lastFetchError) closeList(false);
      } else if (!currentItems.length) {
        return;
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        const len = currentItems.length;
        const start =
          activeIndex < 0 ? (delta > 0 ? 0 : len - 1) : (activeIndex + delta + len) % len;
        activeIndex = findNextSelectableIndex(start, delta);
        highlight(activeIndex);
      } else if (e.key === 'Enter') {
        const targetIdx = getTargetIdx();
        e.preventDefault();
        e.stopImmediatePropagation?.();
        if (targetIdx >= 0) select(currentItems[targetIdx]);
      }
    });

    input.addEventListener('focus', () => {
      syncClearButton();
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
      if (!list || isHidden(list)) return;
      if (typeof window !== 'undefined' && window.requestAnimationFrame) {
        if (positionRafId !== null) return;
        positionRafId = window.requestAnimationFrame(() => {
          if (positionRafId === null) return;
          positionRafId = null;
          positionList();
        });
      } else {
        positionList();
      }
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
    const toggleViewportListeners = (on) => {
      const m = on ? 'addEventListener' : 'removeEventListener';
      if (vv?.addEventListener) {
        vv[m]?.('resize', handleViewportResize);
        vv[m]?.('scroll', handleViewportScroll);
      } else {
        window?.[m]?.('resize', handleViewportResize);
      }
      window?.[m]?.('scroll', handleViewportScroll, on ? { passive: true } : undefined);
      document[m]?.('click', handleDocumentClick);
    };

    const handleDocumentClick = (e) => {
      if (![input, list, clearBtn].some((el) => el?.contains?.(e.target))) closeList(false);
    };
    toggleViewportListeners(true);

    // Public method — tear down listeners, timers, and pending animation frames
    this.destroy = () => {
      closeList(true);
      clearTimeout(debounceTimer);
      debounceTimer = null;
      if (clearBtn) {
        clearBtn.removeEventListener?.('mousedown', handleClearMouseDown);
        clearBtn.removeEventListener?.('click', handleClearClick);
        if (clearBtn._faOnMouseDown === handleClearMouseDown) delete clearBtn._faOnMouseDown;
        if (clearBtn._faOnClick === handleClearClick) delete clearBtn._faOnClick;
        setHidden(clearBtn, true);
      }
      localPoolIndex?.cancel();
      localPoolIndex = null;
      toggleViewportListeners(false);
    };
  }

  function reportCatalogError(dropdown, opts = {}) {
    const isFetchErr = !!dropdown?.hasFetchError?.();
    const errEl =
      typeof opts.errorEl === 'string' ? $id(opts.errorEl) : opts.errorEl || $id('error-message');
    const ds = errEl?.dataset;
    if (ds && !ds.defaultMsg && errEl.textContent) {
      ds.defaultMsg = errEl.textContent.trim();
    }
    const isClub = opts.entity === 'clubs' || opts.entity === 'club';
    const msg = isFetchErr
      ? _tKey(
          isClub ? 'catalog_submit_error_clubs' : 'catalog_submit_error_players',
          `Could not verify ${isClub ? 'club' : 'player'} — connection issue. Check your connection and try again.`
        )
      : opts.fallbackMsg || ds?.defaultMsg || '';
    showGuessError(msg, errEl);
    if (opts.clearSelection !== false) dropdown?.clearSelection?.();
    return isFetchErr;
  }

  // ── Module: src/footy-ui/js/lives.js ──
  // Animated life counter with ARIA live announcements & synchronous wrong-guess / VAR lifecycle helpers

  const isFn = (v) => typeof v === 'function';
  const isBool = (v) => !!(isFn(v) ? v() : v);
  const isLivesObj = (v) => !!(v && typeof v === 'object');
  const isArr = Array.isArray;
  const getWin = () => (typeof window !== 'undefined' ? window : null);
  const getDoc = () => (typeof document !== 'undefined' ? document : null);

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
        ? { initial: cfg, heartId: 'fa-heart-icon', onDead: onDeadCb }
        : cfg || {};
    const initialLives = options.initial ?? 5;
    let lives = initialLives;
    let pendingDead = false;
    const counterEl = $id(options.counterId || 'lives-counter');
    const heartEl = options.heartId && $id(options.heartId);
    const addBtn = options.addBtnId && $id(options.addBtnId);
    const maxForAdd = options.maxLivesForAdd ?? initialLives;

    const isOver = () => isBool(options.isGameOver);
    const isDead = () => lives <= 0;

    const syncAddBtn = () =>
      addBtn?.classList?.toggle('hidden', isOver() || isDead() || lives >= maxForAdd);

    function update(prevLives, updateOpts) {
      const deferDead = !!updateOpts?.deferDead;
      if (lives > 0) pendingDead = false;

      if (counterEl) counterEl.textContent = lives;

      // Pulse animation on the heart
      const target = heartEl || counterEl?.closest('[data-fa-heart]');
      const cl = target?.classList;
      if (cl) {
        cl.remove('fa-heart-pulse');
        // Force reflow to restart animation
        void target.offsetWidth;
        cl.add('fa-heart-pulse');
      }

      if (updateOpts?.announce && lives !== prevLives) {
        const isEs = isSpanishLocale();
        FootyAnnouncer.announce(
          isDead()
            ? _tKey('a11y_lives_none', isEs ? 'No quedan vidas' : 'No lives remaining')
            : lives === 1
              ? _tKey('a11y_lives_remaining_one', isEs ? 'Queda 1 vida' : '1 life remaining')
              : _tKey(
                  'a11y_lives_remaining_many',
                  isEs ? `Quedan ${lives} vidas` : `${lives} lives remaining`,
                  { count: lives }
                ),
          'polite'
        );
      }

      options.onChange?.(lives);
      if (isDead()) {
        pendingDead = deferDead;
        if (!deferDead) options.onDead?.();
      }
      syncAddBtn();
    }

    this.lose = (n = 1, opts) => {
      const prev = lives;
      lives = Math.max(0, lives - n);
      if (lives < prev) playSfx('wrong');
      update(prev, { announce: true, deferDead: !!opts?.deferDead });
    };
    this.loseLife = this.lose;
    this.add = (n = 1, reason = 'bonus', opts = {}) => {
      const before = lives;
      lives += n;
      // Skip duplicate FootyLives announcement when toast() announces the bonus life or VAR announces the overrule
      update(before, { announce: false });
      if (!opts?.silent && n > 0) playSfx('bonus');
      trackEvent('extra_life', {
        lives,
        extraDetails: `before: ${before} | after: ${lives} | added: ${n} | reason: ${reason}`,
      });
      if (!opts?.silent && reason !== 'var' && reason !== 'var_overrule') {
        toast(
          _tKey('toast_life_added', isSpanishLocale() ? '¡+1 Vida! ❤️' : '+1 Life! ❤️'),
          'success'
        );
      }
    };
    this.get = () => lives;
    this.getInitial = () => initialLives;
    this.set = (n, opts) => {
      const prev = lives;
      lives = n;
      update(prev, { announce: !opts?.silent, deferDead: !!opts?.deferDead });
    };
    this.isDead = isDead;
    this.hasPendingDead = () => pendingDead && isDead();
    this.cancelPendingDead = () => {
      pendingDead = false;
    };
    this.confirmDead = () => {
      if (!pendingDead || !isDead()) return false;
      pendingDead = false;
      options.onDead?.();
      syncAddBtn();
      return true;
    };
    this.syncAddBtn = syncAddBtn;
    this.isGameOver = isOver;

    runtimeState.activeLivesController = this;

    addBtn?.addEventListener?.('click', () => {
      if (isOver() || lives >= maxForAdd) return;
      this.add();
      options.onAddLife?.();
    });

    // Render initial value
    if (counterEl) counterEl.textContent = lives;
    syncAddBtn();
  }

  function createVarLifecycleController(cfg = {}) {
    const toMs = (v, fb) => (typeof v === 'number' && v >= 0 ? v : fb);
    const defMs = toMs(cfg.defaultDelayMs, 5800);
    let timer = null;
    let suppress = false;
    let lastLc = null;
    let lastEnd = null;
    const isOver = (f = cfg.isGameOver) => isBool(f);
    const getLc = (o) => o || cfg.getLivesCtrl?.() || lastLc;
    const getEnd = (o) => (isFn(o) ? o : isFn(cfg.onEndGame) ? cfg.onEndGame : lastEnd);
    const canOfferVar = (g, meta) => !!g && canAppealGuessWithVar(meta ? { ...meta, guess: g } : g);
    const clearTimer = () => (clearTimeout(timer), (timer = null));
    const clearPendingLoss = () => {
      clearTimer();
      getLc()?.cancelPendingDead?.();
    };
    const schedulePendingLoss = (ms = defMs, ov = {}) => {
      clearTimer();
      timer = setTimeout(
        () => {
          timer = null;
          if (isOver(ov.isGameOver)) return;
          const lc = getLc(ov.livesCtrl);
          if (lc?.isDead?.() === false) return;
          if (
            ['.fa-var-modal-backdrop', '.fa-feedback-backdrop[data-var-defer="true"]'].some((s) =>
              getDoc()?.querySelector?.(s)
            )
          ) {
            return schedulePendingLoss(1000, ov);
          }
          if (isFn(lc?.confirmDead) && lc.hasPendingDead?.()) return lc.confirmDead();
          getEnd(ov.onEndGame)?.();
        },
        toMs(ms, defMs)
      );
    };
    const handleLifeLoss = (opts = {}) => {
      const { livesCtrl, guessName, onEndGame, delayMs = defMs, amount = 1 } = opts;
      const lc = getLc(livesCtrl);
      if (lc) lastLc = lc;
      if (isFn(onEndGame)) lastEnd = onEndGame;
      if (!lc?.lose) return { isFinalLife: false, varAvailable: false, isDead: false };
      const isFinalLife = lc.get ? lc.get() <= amount : false;
      const varAvailable = isFinalLife && canOfferVar(guessName, opts);
      suppress = varAvailable;
      try {
        lc.lose(amount, { deferDead: varAvailable });
      } finally {
        suppress = false;
      }
      const isDead = !!lc.isDead?.();
      if (isDead && varAvailable) schedulePendingLoss(delayMs, { livesCtrl: lc, onEndGame });
      return { isFinalLife, varAvailable, isDead };
    };
    const guardApproval = ({ isGameOver, expectedStep, getCurrentStep, res, onApprove } = {}) => {
      if (
        isOver(isGameOver) ||
        (expectedStep !== undefined && isFn(getCurrentStep) && expectedStep !== getCurrentStep()) ||
        (res !== undefined && (!isLivesObj(res) || res.accepted === false))
      )
        return false;
      const out = isFn(onApprove) ? onApprove(res) : true;
      if (out === false) return false;
      clearPendingLoss();
      return out === undefined || !!out;
    };
    const handleRejection = (delayMs = 1000) => {
      if (!isOver() && getLc()?.isDead?.()) schedulePendingLoss(toMs(delayMs, 1000));
    };
    return {
      canOfferVar,
      handleLifeLoss,
      handleRejection,
      schedulePendingLoss,
      clearPendingLoss,
      guardApproval,
      isAutoDeadSuppressed: () => suppress,
    };
  }

  // ────────────────────────────────────────────────────────
  // 6. FootyWrongGuesses — Wrong guess badge renderer
  // ────────────────────────────────────────────────────────
  /**
   * @param {string} sectionId   — ID of the wrapper section (hidden by default)
   * @param {string} containerId — ID of the flex container for badges
   */
  function FootyWrongGuesses(sectionId, containerId, opts) {
    let section = $id(sectionId);
    let container = $id(containerId);

    // Auto-correct if arguments were passed in reverse
    if (section && sectionId?.includes?.('container') && containerId?.includes?.('section')) {
      [section, container] = [container, section];
    }

    const entries = new Map();
    const varAppeals = new Map();
    const badgeElements = new Map();
    const maps = [entries, varAppeals, badgeElements];
    const over = (x) => isBool(x?.isGameOver);
    const isOver = (a) =>
      over(opts) || over(a) || over(a?.livesCtrl || runtimeState.activeLivesController);

    function parseEntry(item) {
      if (!item) return null;
      const obj = typeof item === 'object';
      const label = String(obj ? item.Name || item.name || item.player_name || '' : item).trim();
      const id = String(obj ? (item.player_id ?? item.id ?? '') : '').trim() || null;
      const norm = label ? normalizeStr(label) : '';
      return norm || id ? { id, label: label || id, norm, key: id ? `id:${id}` : norm } : null;
    }

    function findMatchKey(p) {
      if (!p) return null;
      if (p.id && entries.has(p.key)) return p.key;
      for (const [k, e] of entries) {
        if (p.id && e.id ? e.id === p.id : p.norm && e.norm === p.norm) return k;
      }
      return null;
    }

    function renderBadgeVarButton(badge, entryKey) {
      if (!badge) return;
      const existingBtn = badge.querySelector?.('.fa-wrong-var-btn');
      const appealOpts = varAppeals.get(entryKey);
      const entry = entries.get(entryKey);
      const eligible =
        !!appealOpts &&
        !isOver(appealOpts) &&
        canAppealGuessWithVar({
          ...appealOpts,
          guess: appealOpts.guess || entry?.norm || entryKey,
          player_id: normOverridePid(appealOpts.player_id) ?? entry?.id,
        });

      badge.classList?.[eligible ? 'add' : 'remove']?.('has-var-action');
      if (!eligible) return existingBtn?.remove?.();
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
        getDoc()
          ?.querySelectorAll('.fa-feedback-backdrop')
          .forEach((el) => {
            FootyDialog.close(el);
            el.remove();
          });
        getWin()?.FootyUI?.startVarReview?.(varAppeals.get(entryKey) || appealOpts);
      });
      badge.appendChild?.(btn);
    }

    this.getAll = () =>
      Array.from(entries.values(), (e) => (e.id ? { name: e.label, player_id: e.id } : e.norm));
    this.getGuesses = this.getAll;
    this.setVarAppeal = (item, appealOpts) => {
      const key = item && appealOpts && findMatchKey(parseEntry(item));
      if (!key) return;
      varAppeals.set(key, appealOpts);
      renderBadgeVarButton(badgeElements.get(key), key);
    };
    this.refreshVarButtons = () => badgeElements.forEach(renderBadgeVarButton);
    const del = (item) => {
      const key = findMatchKey(parseEntry(item));
      if (!key) return;
      const removed = entries.get(key);
      maps.forEach((m) => m.delete(key));

      container?.querySelectorAll('.fa-wrong-badge').forEach((b) => {
        const bk = b.dataset?.guessKey || b._guessKey;
        if (
          bk
            ? bk === key
            : (b.dataset?.guessNorm || b._guessNorm || normalizeStr(b.textContent)) === removed.norm
        )
          b.remove();
      });
      if (!entries.size) section?.classList.add('hidden');
    };
    this.has = (item) => !!findMatchKey(parseEntry(item));
    this.restore = (list) => {
      if (isArr(list)) list.forEach((item) => item && this.add(item));
    };
    this.add = (item, appealOpts) => {
      const parsed = parseEntry(item);
      if (!parsed) return;
      if (findMatchKey(parsed)) {
        if (appealOpts) this.setVarAppeal(item, appealOpts);
        return;
      }
      entries.set(parsed.key, parsed);
      if (appealOpts) varAppeals.set(parsed.key, appealOpts);

      section?.classList.remove('hidden');
      const badge = $el('span');
      badge.className = 'fa-wrong-badge';
      const meta = badge.dataset || badge;
      const pre = badge.dataset ? '' : '_';
      meta[pre + 'guessNorm'] = parsed.norm;
      meta[pre + 'guessKey'] = parsed.key;

      if (isFn(badge.appendChild)) {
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
    this.remove = this.delete = del;
    this.clear = () => {
      maps.forEach((m) => m.clear());
      if (container) container.innerHTML = '';
      section?.classList.add('hidden');
    };

    activeWrongGuessesInstances.add(this);
  }

  const normOverridePid = (v) => {
    const s = String(v ?? '').trim();
    return s && s !== '0' ? s : null;
  };

  function resolveOverridePlayerId(ov, list, opts) {
    if (!isLivesObj(ov)) return null;
    const idOf = (v) => {
      const s = normOverridePid(v);
      return s ? (typeof v === 'string' ? s : v) : null;
    };
    let id = idOf(ov.player_id);
    if (id !== null) return id;
    const raw = String(ov.player_name || '').trim();
    const name = normalizeStr(raw);
    if (!name) return null;
    const nat = normalizeStr(opts?.nationality || ov.nationality);
    const scan = (arr) => {
      for (const p of arr || []) {
        const pid = idOf(p?.player_id);
        if (pid === null || normalizeStr(p.Name || p.name) !== name) continue;
        if (!nat || normalizeStr(p.Nationality || p.nationality) === nat) return pid;
        id ??= pid;
      }
      return id;
    };
    const cat = opts?.catalog || getWin()?.FootyUI?.FootyCatalog;
    return (
      scan(list) ??
      (nat ? scan(cat?.getLoadedItems?.('players')) : null) ??
      idOf(cat?.findCached?.('players', raw)?.player_id)
    );
  }

  function upsertOverridePlayer(pool, ov, defaults) {
    if (!isArr(pool) || !ov?.player_name) return false;
    const entry = {
      player_id: (ov.player_id ?? '') !== '' ? ov.player_id : null,
      Name: ov.player_name,
      Nationality: ov.nationality || '',
      Position: 'Player',
      ...defaults,
    };
    if (pool.some((p) => isPlayerMatch(entry, p))) return false;
    pool.push(entry);
    return true;
  }

  // ── Global Puzzle Overrides (Real-time Cloud Sync) ───────
  const trimLowOverride = (v) =>
    String(v || '')
      .trim()
      .toLowerCase();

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

  const toInt = (v) => parseInt(v, 10) || 0;

  function sanitizeOverrideRecord(ov) {
    if (!isLivesObj(ov)) return null;
    const t = sanitizeOverrideText;
    const nonEmpty = (v) => !!(v != null && String(v).trim());
    const sanitized = {
      gameId: t(ov.gameId, 64),
      puzzleNum: toInt(ov.puzzleNum),
      puzzleId: t(nonEmpty(ov.puzzleId) ? ov.puzzleId : ov.puzzleNum, 120),
      fee_amount: Number(ov.fee_amount) || 0,
      goals: toInt(ov.goals),
      step_number: toInt(ov.step_number),
      player_id: nonEmpty(ov.player_id) ? t(ov.player_id, 64) : null,
    };
    for (const spec of 'player_name:150,stat,year:32,from_club,to_club,club,appearances:32,nationality:80,reason:400'.split(
      ','
    )) {
      const [k, len] = spec.split(':');
      sanitized[k] = t(ov[k], +len || 120);
    }
    if (ov.table_number !== undefined) {
      sanitized.table_number = toInt(ov.table_number);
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
    if (isArr(rawTables)) {
      sanitized.table_numbers = rawTables.map(toInt).filter((n) => n > 0);
    }
    return sanitized;
  }

  function sanitizeOverrideList(list, puzzleKey) {
    if (!isArr(list)) return [];
    const out = list.map(sanitizeOverrideRecord).filter(Boolean);
    return puzzleKey ? out.filter((ov) => !ov.puzzleId || ov.puzzleId === puzzleKey) : out;
  }

  function resolveOverrideSteps(steps, ov, opts) {
    if (!isArr(steps) || !isLivesObj(ov)) return [];
    const nat = opts?.matchNationality && trimLowOverride(ov.nationality);
    const num =
      toInt(ov.step_number) ||
      +(`${ov.reason || ''} ${ov.stat || ''}`.match(/step\s*(\d+)/i)?.[1] || 0);
    const list =
      num > 0
        ? [steps.find((s) => +s.step_number === num) || steps[num - 1]].filter(Boolean)
        : nat
          ? steps
          : [];
    return nat
      ? list.filter((s) => {
          const sn = trimLowOverride(s.nationality);
          return sn === nat || (num > 0 && !sn);
        })
      : list;
  }

  async function syncPuzzleOverrides(gameId, puzzleIdOrNum, onApply) {
    const pk = normOverridePid(puzzleIdOrNum);
    if (!gameId || !pk || !FEEDBACK_WEBHOOK_URL) return;
    const suf = `${gameId}_${pk}`,
      ck = `fa_overrides_${suf}`,
      tk = `fa_overrides_time_${suf}`,
      now = Date.now(),
      ls = localStorage,
      apply = (list) => list.length && onApply?.(list);
    try {
      const c = ls.getItem(ck),
        ct = +ls.getItem(tk) || 0;
      if (c && ct > 0 && now - ct < 9e5) {
        const p = JSON.parse(c);
        if (isArr(p)) {
          try {
            apply(sanitizeOverrideList(p, pk));
          } catch (_) {}
          return;
        }
      }
    } catch (_) {}
    try {
      const enc = encodeURIComponent,
        epk = enc(pk);
      const res = await fetch(
        `${FEEDBACK_WEBHOOK_URL}?action=get_overrides&gameId=${enc(gameId)}&puzzleId=${epk}&puzzleNum=${epk}`
      );
      const data = res.ok && (await res.json());
      if (data?.status === 'success' && isArr(data.overrides)) {
        const list = sanitizeOverrideList(data.overrides, pk);
        try {
          ls.setItem(ck, JSON.stringify(list));
          ls.setItem(tk, String(now));
        } catch (_) {}
        apply(list);
      }
    } catch (_) {}
  }

  function buildBackInTimeLinks(gameId, maxDays = 7, storage, currentPuzzleNum) {
    const isEs = isSpanishLocale();
    const win = getWin();
    const m = (win?.location?.pathname || '').match(/_(?:(d)|p)(\d+)\.html$/i);
    const isArchive = !!(m || win?.IS_BACK_IN_TIME);
    const curNum =
      typeof currentPuzzleNum === 'number' && currentPuzzleNum > 0
        ? currentPuzzleNum
        : getActiveGameMetadata().puzzleNum;
    const activeDay = m?.[1] ? +m[2] : win?.DAY_OFFSET > 0 ? win.DAY_OFFSET : 0;
    const readStatus = (n, arch, today) => {
      try {
        const s = today && storage?.getTodayStatus?.()?.status;
        if (s) return s;
        if (n > 0) {
          const r = storage?.getPuzzleResult?.(n, arch);
          if (r) {
            return r.won || r.outcome === 'win'
              ? 'won'
              : r.outcome === 'partial'
                ? 'partial'
                : 'loss';
          }
          if (storage?.getInProgress?.(n, arch)) return 'in_progress';
        }
      } catch (_) {}
      return 'unplayed';
    };
    const todayNum = !isArchive
      ? curNum
      : curNum > 0 && activeDay > 0
        ? curNum + activeDay
        : Math.max(getGamePuzzleNum(gameId), curNum > 0 ? curNum + 1 : 0);
    const isDay = !(todayNum > 0);
    const links = [];

    if (isArchive) {
      links.push({
        label: isEs ? 'Puzzle de Hoy' : "Today's Puzzle",
        href: `${gameId}.html`,
        gameId,
        daysAgo: 0,
        isToday: true,
        status: readStatus(todayNum, false, true),
      });
    }

    for (let d = 1; d <= maxDays; d++) {
      const pNum = todayNum - d;
      if (!isDay && pNum < 1) break;
      if (isArchive && (isDay ? d === activeDay : pNum === curNum)) continue;
      links.push({
        label: isDay
          ? d === 1
            ? isEs
              ? 'Ayer'
              : 'Yesterday'
            : isEs
              ? `Hace ${d} días`
              : `${d} days ago`
          : _tKey('puzzle_pill', `Puzzle #${pNum}`, { num: pNum }, isEs ? 'es' : 'en'),
        href: `${gameId}_${isDay ? 'd' + d : 'p' + pNum}.html`,
        gameId,
        daysAgo: d,
        ...(isDay ? null : { puzzleNum: pNum }),
        status: readStatus(pNum, true),
      });
    }
    return links;
  }

  function formatFee(val, transferType) {
    const es = isSpanishLocale();
    const fee = parseFloat(val);
    const t = trimLowOverride(transferType);
    const loan = es ? 'Cesión' : 'Loan';
    if (fee > 0) {
      const f =
        '€' +
        (fee >= 1e6
          ? (fee / 1e6).toFixed(1) + 'M'
          : fee >= 1e3
            ? (fee / 1e3).toFixed(0) + 'K'
            : fee);
      return t === 'loan' ? `${f} (${loan})` : f;
    }
    return t === 'loan'
      ? loan
      : t === 'return from loan' || t === 'loan return'
        ? es
          ? 'Fin de Cesión'
          : 'Loan Return'
        : t === 'transfer' || t === 'free' || t === 'free transfer'
          ? es
            ? 'Traspaso Libre'
            : 'Free Transfer'
          : t === 'draft'
            ? 'Draft'
            : es
              ? 'Libre / Cesión'
              : 'Free / Loan';
  }

  function renderOutcomeBadge(status, opts = {}) {
    const key = typeof status === 'string' ? trimLowOverride(status) : '';
    const cfg = {
      solved: ['check_circle', 'Solved', 'Resuelto'],
      missed: ['cancel', 'Missed', 'Fallado'],
      revealed: ['visibility', 'Revealed', 'Revelado'],
    }[key];
    if (!cfg) return '';
    const p = 'fa-outcome-badge';
    const label = _tKey(`outcome_${key}`, isSpanishLocale() ? cfg[2] : cfg[1]);
    const extra = opts.className ? ` ${String(opts.className).trim()}` : '';
    return `<span class="${p} ${p}--${key}${opts.compact ? ` ${p}--compact` : ''}${extra}" data-outcome="${key}"><span class="material-symbols-outlined ${p}__icon" aria-hidden="true">${cfg[0]}</span><span class="${p}__label">${label}</span></span>`;
  }

  const COMPETITION_LABELS = {
    'uefa-champions-league': 'UEFA Champions League',
    laliga: 'LaLiga',
    'fa-cup': 'FA Cup',
  };

  function formatCompetition(slug) {
    const raw = trimLowOverride(slug);
    const hit = raw && COMPETITION_LABELS[raw];
    return typeof hit === 'string'
      ? hit
      : raw
          .replace(/[-_]+/g, ' ')
          .trim()
          .replace(/\S+/g, (w) => w[0].toUpperCase() + w.slice(1));
  }

  function formatMatchDate(isoDate, lang) {
    const raw = String(isoDate ?? '').trim();
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (!m) return raw;
    const [, y, mo, d] = m.map(Number);
    if (new Date(Date.UTC(y, mo - 1, d)).toISOString().slice(0, 10) !== raw) return raw;
    const l = typeof lang === 'string' ? trimLowOverride(lang) : '';
    const isEs = l ? l.startsWith('es') : isSpanishLocale();
    const mName = (
      isEs
        ? 'ene feb mar abr may jun jul ago sep oct nov dic'
        : 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'
    ).split(' ')[mo - 1];
    return isEs ? `${d} ${mName} ${y}` : `${mName} ${d}, ${y}`;
  }

  function initGameNote(note, opts) {
    const bar = note && $id(opts?.barId || 'game-note-bar');
    const text = bar && $id(opts?.textId || 'game-note-text');
    if (!text) return false;
    text.textContent = note;
    bar.classList.remove('hidden');
    bar.classList.add?.('fa-note-collapsible');
    return true;
  }

  function shakeElement(elOrId, durationMs = 400) {
    const el = typeof elOrId === 'string' ? $id(elOrId) : elOrId;
    if (!el?.classList) return;
    el.classList.add('animate-shake');
    setTimeout(() => el.classList.remove('animate-shake'), durationMs);
  }

  const PAUSE_DLG_RE = /^(how-to-play|fa-(settings|feedback|open-challenge)|stats)-modal$/;

  function createSolveTimer(opts = {}) {
    const isFin = Number.isFinite;
    const maxMs = (opts.maxSec > 0 && isFin(opts.maxSec) ? Math.round(opts.maxSec) : 3600) * 1000;
    const now = isFn(opts.now) ? opts.now : Date.now;
    const doc = getDoc();
    const win = getWin();
    const isPaused = () =>
      !!(doc?.hidden || FootyDialog.getStack().some((i) => PAUSE_DLG_RE.test(i?.el?.id || '')));
    const listen = (el, on, name, fn, cap) =>
      el?.[on ? 'addEventListener' : 'removeEventListener']?.(name, fn, cap);
    let onPauseSave = isFn(opts.onPauseSave) ? opts.onPauseSave : null;
    let accumMs = 0;
    let startedAt = null;
    let started = false;
    let stopped = false;
    let finalSec = null;
    let bound = false;

    const clamp = (ms) => Math.min(maxMs, ms);
    const curMs = () => clamp(accumMs + (startedAt !== null ? Math.max(0, now() - startedAt) : 0));
    const flush = () => {
      if (startedAt !== null) {
        accumMs = curMs();
        startedAt = null;
      }
    };
    const sync = () => {
      if (!started || stopped || isPaused()) flush();
      else if (startedAt === null) startedAt = now();
    };
    const bindFirst = (on) =>
      'focusin pointerdown keydown'.split(' ').forEach((ev) => listen(doc, on, ev, onFirst, true));
    const start = () => {
      if (stopped) return false;
      if (!started) {
        started = true;
        bindFirst(false);
      }
      sync();
      return true;
    };
    function onFirst(e) {
      const t = e?.target;
      if (
        started ||
        stopped ||
        isPaused() ||
        (t?.closest &&
          (t.closest('header,[role="dialog"],#fa-cookie-consent-banner') ||
            (t.id !== 'guess-input' && !t.closest('main'))))
      )
        return;
      start();
    }
    const onHide = () => {
      flush();
      if (started && !stopped) onPauseSave?.();
    };
    const onState = () => (isPaused() ? onHide() : sync());
    const toggle = (on) => {
      if (bound === on) return;
      bound = on;
      bindFirst(on);
      listen(doc, on, 'visibilitychange', onState);
      listen(win, on, 'footy:dialog-change', onState);
      listen(win, on, 'pagehide', onHide);
    };
    if (opts.autoBind !== false && doc?.addEventListener) toggle(true);
    const toSec = (ms) => Math.round(ms / 1000);
    const end = () => {
      flush();
      stopped = true;
      toggle(false);
    };
    return {
      start,
      pause: flush,
      resume: sync,
      restore: (sec) => {
        const n = Math.round(+sec);
        if (!stopped && isFin(n) && n > 0) accumMs = Math.max(accumMs, clamp(n * 1000));
      },
      stop: () =>
        stopped
          ? finalSec
          : (end(), (finalSec = started || accumMs > 0 ? Math.max(1, toSec(accumMs)) : null)),
      getElapsedSec: () => finalSec ?? toSec(curMs()),
      getFinalSec: () => finalSec,
      isStarted: () => started,
      isRunning: () => started && !stopped && startedAt !== null,
      setPauseSave: (cb) => (onPauseSave = isFn(cb) ? cb : null),
      destroy: end,
    };
  }

  // ── Module: src/footy-ui/js/storage.js ──
  // Persistent localStorage state, streaks, and archive in-progress tracking

  // ────────────────────────────────────────────────────────
  // 5. FootyStorage — Namespaced localStorage per game
  // ────────────────────────────────────────────────────────
  const ARCADE_STREAK_STORAGE_KEY = 'footy_v2_arcade_streak';

  let storageScopeResolver = null;
  const cache = new Map();

  const runStreakHook = (fn) => {
    const st = runtimeState._st;
    if (st?.h) return fn(st.h, st.m);
    st?.l?.().then(
      () => st.h && fn(st.h, st.m),
      () => {}
    );
    return null;
  };

  const clearStorageCache = () => cache.clear();

  if (typeof window !== 'undefined') {
    window.addEventListener?.('storage', (e) =>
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
  const isPlainObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
  const isArchiveKey = (k) => k.startsWith('bit_');
  const getHistKey = (n, bit) => (bit ? `bit_${n}` : String(n));
  const parseUtcDate = (s) => {
    const m = typeof s === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
  };
  const utcDayDiff = (fromDateStr, toDateStr) => {
    const fromMs = parseUtcDate(fromDateStr);
    const toMs = parseUtcDate(toDateStr);
    return fromMs !== null && toMs !== null ? Math.round((toMs - fromMs) / 86400000) : null;
  };
  const shiftUtcDateStr = (dateStr, deltaDays) => {
    const ms = parseUtcDate(dateStr);
    return ms === null ? null : new Date(ms + deltaDays * 86400000).toISOString().slice(0, 10);
  };
  const isDateProtected = (d) => {
    if (!d) return false;
    const s = readCached(ARCADE_STREAK_STORAGE_KEY)?.d;
    return Boolean(s && (s.frozenDates?.includes(d) || s.repairedDates?.includes(d)));
  };

  const getActiveStreak = (d) => {
    const t = todayStr();
    const k = d?.streak ? utcDayDiff(d.lastPlayedDate, t) : null;
    return k !== null &&
      ((k >= 0 && k <= 1) || (k === 2 && isDateProtected(shiftUtcDateStr(t, -1))))
      ? d.streak
      : 0;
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
  const normalizeMain = (p = {}) => ({
    played: p.played || 0,
    won: p.won || 0,
    streak: p.streak || 0,
    bestStreak: p.bestStreak || 0,
    lastPlayedDate: p.lastPlayedDate || null,
    lastPuzzleNum: p.lastPuzzleNum ?? null,
    history: { ...p.history },
  });

  function setStorageScopeResolver(fn) {
    storageScopeResolver = typeof fn === 'function' ? fn : null;
  }

  /**
   * @param {string} gameId — e.g. "top_transfers"
   * @param {{ dailyOnly?: boolean, persistentPack?: boolean }} [opts]
   */
  function FootyStorage(gameId, opts) {
    const isDailyOnly = Boolean(opts?.dailyOnly);
    const lm = !isDailyOnly && typeof window !== 'undefined' ? window.FootyLeagueMode : null;
    const activeLeague = lm?.active;
    const slug = activeLeague?.slug;
    const scopedGameId =
      (!isDailyOnly && storageScopeResolver?.(gameId)) ||
      (slug && (activeLeague.gameId === gameId || lm.LEAGUE_MODES?.[slug]?.includes(gameId))
        ? (activeLeague.gameId === gameId && activeLeague.storageGameId) ||
          `${gameId}_league_${slug}`
        : gameId);
    const isLeagueScoped = Boolean(scopedGameId && String(scopedGameId).includes('_league_'));
    const isPersistentPack = Boolean(opts?.persistentPack ?? isLeagueScoped);
    const KEY = `footy_v2_${scopedGameId}`;
    const INPROGRESS_KEY = `footy_v2_${scopedGameId}_inprogress`;
    const IP_BIT_KEY = `${INPROGRESS_KEY}_bit`;
    const loadRef = () => readCached(KEY, normalizeMain) || { d: normalizeMain() };
    const load = () => cloneMain(loadRef().d);
    const save = (data) => writeCached(KEY, data, cloneMain(data));
    const loadInProgressData = () => readCached(INPROGRESS_KEY)?.d ?? null;
    const writeRawInProgress = (payload) => writeCached(INPROGRESS_KEY, payload, payload);

    const resolvePuzzleDate = (puzzleNum, explicitDate) => {
      const today = todayStr();
      if (isPersistentPack) return today;
      const explicit = typeof explicitDate === 'string' ? explicitDate : explicitDate?.puzzleDate;
      if (typeof explicit === 'string' && parseUtcDate(explicit) !== null) return explicit;
      const win = typeof window !== 'undefined' ? window : null;
      const winDate =
        (win && typeof win.PUZZLE_DATE === 'string' && win.PUZZLE_DATE) ||
        (typeof PUZZLE_DATE === 'string' ? PUZZLE_DATE : '');
      const derived = getGamePuzzleDate(gameId, puzzleNum, explicitDate);
      if (!derived) return today;
      if (winDate && derived === winDate) return derived;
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
      const p = (typeof window !== 'undefined' && window.location?.pathname) || '';
      if (/_p\d+\.html$/.test(p)) return resolveIsBackInTime(p, gameId, puzzleNum);
      if (/_d\d+\.html$/.test(p)) return true;
      const n = Number(puzzleNum);
      return !Number.isFinite(n) || n <= 0 || n !== getGamePuzzleNum(gameId);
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
      const todayKey = todayNum > 0 ? String(todayNum) : '';
      const todayEntry = todayKey && d.history[todayKey];
      const lk =
        d.lastPlayedDate === today && d.lastPuzzleNum !== null ? String(d.lastPuzzleNum) : '';
      entry.td = today;
      return (entry.tr =
        todayEntry && todayEntry.date === today
          ? todayEntry
          : lk && !isArchiveKey(lk) && d.history[lk] && d.history[lk].date === today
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
    this.hasPlayedPuzzle = (puzzleNum, isBackInTime = false) =>
      Boolean(this.getPuzzleResult(puzzleNum, isBackInTime));

    /** Get stored puzzle result or null */
    this.getPuzzleResult = (puzzleNum, isBackInTime = false) => {
      const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
      const res = loadRef().d.history[getHistKey(puzzleNum, archiveMode)] || null;
      // Strict date verification: match the puzzle's canonical UTC release date (or today for legacy/unregistered fixtures)
      if (res && !archiveMode && !isPersistentPack) {
        const expectedDate = resolvePuzzleDate(puzzleNum);
        if (res.date !== expectedDate && res.date !== todayStr()) {
          return null;
        }
      }
      return res ? { ...res } : null;
    };

    /** Reset a specific puzzle from history (e.g. for replay / practice mode or recovering corrupt state) */
    this.resetPuzzle = (puzzleNum, isBackInTime = false) => {
      const archiveMode = resolveArchiveMode(puzzleNum, isBackInTime);
      const d = load();
      const histKey = getHistKey(puzzleNum, archiveMode);
      if (d.history[histKey]) {
        const removed = d.history[histKey];
        delete d.history[histKey];
        if (!archiveMode) {
          d.played = Math.max(0, (d.played || 0) - 1);
          if (removed?.won) d.won = Math.max(0, (d.won || 0) - 1);
          if (String(d.lastPuzzleNum) === String(puzzleNum)) {
            let latestDate = null;
            let latestNum = null;
            let latestMs = -Infinity;
            for (const [k, v] of Object.entries(d.history)) {
              if (isArchiveKey(k) || !v) continue;
              const ms = parseUtcDate(v.date);
              const num = Number(k);
              if (ms !== null) {
                if (
                  ms > latestMs ||
                  (ms === latestMs &&
                    Number.isFinite(num) &&
                    (latestNum === null || num > latestNum))
                ) {
                  latestMs = ms;
                  latestDate = v.date;
                  latestNum = Number.isFinite(num) ? num : k;
                }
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

    function loadInProgressMap(archiveMode) {
      const p = readCached(archiveMode ? IP_BIT_KEY : INPROGRESS_KEY)?.d;
      if (!isPlainObj(p)) return {};
      if (!archiveMode && p.puzzleNum != null && p.state) {
        return {
          [String(p.puzzleNum)]: {
            puzzleNum: Number(p.puzzleNum),
            date: p.date || todayStr(),
            updatedAt: Date.parse(p.date) || 0,
            state: p.state,
          },
        };
      }
      return { ...p };
    }

    function saveInProgressMap(map, archiveMode) {
      const nonEmpty = map && Object.keys(map).length ? map : null;
      writeCached(archiveMode ? IP_BIT_KEY : INPROGRESS_KEY, nonEmpty, nonEmpty);
    }

    function pruneInProgressMap(map, archiveMode) {
      const today = todayStr();
      const ts = (e) => (Number.isFinite(e.updatedAt) ? e.updatedAt : Date.parse(e.date) || 0);
      return Object.fromEntries(
        Object.entries(map || {})
          .filter(([, e]) => {
            if (!e || typeof e !== 'object' || !e.state) return false;
            if (!archiveMode) return true;
            const d = utcDayDiff(e.date, today);
            return d !== null && d <= 14;
          })
          .sort(([, a], [, b]) => ts(b) - ts(a))
          .slice(0, archiveMode ? 10 : 50)
      );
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
      let payloadState = state;
      if (isPlainObj(state)) {
        const t = this._solveTimer;
        const es = normSec(
          state.elapsedSec ??
            (t?.isStarted?.() || t?.getElapsedSec?.() > 0 ? t.getElapsedSec() : NaN)
        );
        if (es !== null) payloadState = { ...state, elapsedSec: es };
      }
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
            state: payloadState,
          };
          saveInProgressMap(pruneInProgressMap(map, archiveMode), archiveMode);
        } catch (_) {}
        return;
      }
      const puzzleDate = resolvePuzzleDate(puzzleNum);
      writeRawInProgress({ puzzleNum: Number(puzzleNum), date: puzzleDate, state: payloadState });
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
          if (daysOld === null || daysOld > 14) {
            delete map[key];
            saveInProgressMap(map, true);
            return null;
          }
        }
        return entry.state || null;
      }
      const data = loadInProgressData();
      if (!data) return null;
      const expectedDate = resolvePuzzleDate(puzzleNum);
      if (
        (data.date !== expectedDate && data.date !== todayStr()) ||
        Number(data.puzzleNum) !== Number(puzzleNum)
      ) {
        // Stale or different day / different puzzle -> clean up to prevent spoilers
        this.clearInProgress();
        return null;
      }
      return data.state || null;
    };

    /** Returns true if there is an active mid-game in-progress session for today */
    this.hasInProgressToday = () => !this.hasPlayedToday() && Boolean(getActiveInProgress());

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
      const resolvedOutcome = outcome || (won ? 'win' : 'loss');
      const isPartial = resolvedOutcome === 'partial';

      let arcadeStreakUpdate = null;

      if (!archiveMode) {
        if (!isPersistentPack) {
          arcadeStreakUpdate = runStreakHook((m) => m.p(recordDate));
        }
        const dayDiff = utcDayDiff(d.lastPlayedDate, recordDate);
        const isConsecutiveDay =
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
            : isPartial && isConsecutiveDay
              ? d.streak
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
        ...(solveTimeSec ? { solveTimeSec } : {}),
      };
      d.history[histKey] = isPlainObj(extra) ? { ...extra, ...base } : base;
      save(d);
      const result = withActiveStreak(d);
      if (!isPersistentPack) {
        if (archiveMode) {
          arcadeStreakUpdate = runStreakHook((m) =>
            m.y(gameId, puzzleNum, today, extra) ? m.r(today) : null
          );
        } else {
          const u = runStreakHook((_, m) => m?.e?.(recordDate));
          if (u?.length) result.newlyUnlockedMilestones = u;
        }
      }
      if (arcadeStreakUpdate) result.arcadeStreakUpdate = arcadeStreakUpdate;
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

  const _ARCADE_KEY = 'footy_v2_arcade_streak';
  const STREAK_RISK_DISMISSED_KEY = 'footy_v2_streak_risk_dismissed';
  const MAX_STREAK_FREEZES = 2;
  const FREEZE_EARN_INTERVAL = 5;
  const STREAK_MILESTONES = Object.freeze([3, 7, 14, 30, 50, 100]);

  const _st = () => runtimeState._st || {};

  const _STREAK_UTC_RE = /^\d{4}-\d{2}-\d{2}$/;
  const _STREAK_GAME_IDS = new Set(GAMES_REGISTRY.map((g) => g.id));
  const _streakIsPlainObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
  const _streakSanitizeDates = (arr) => {
    if (!Array.isArray(arr)) return [];
    const u = new Set();
    for (const d of arr) if (typeof d === 'string' && _STREAK_UTC_RE.test(d)) u.add(d);
    return Array.from(u).sort().slice(-90);
  };
  let _lastArcadeStreakUpdate = null;

  const normalizeArcadeStreakState = (raw) => {
    const s = _streakIsPlainObj(raw) ? raw : {};
    const fr = Number(s.freezes);
    const current = Math.max(0, Math.floor(Number(s.current) || 0));
    return {
      version: 1,
      current,
      best: Math.max(current, Math.floor(Number(s.best) || 0)),
      freezes: Number.isFinite(fr) ? Math.max(0, Math.min(MAX_STREAK_FREEZES, Math.floor(fr))) : 0,
      maxFreezes: MAX_STREAK_FREEZES,
      lastPlayedDate:
        typeof s.lastPlayedDate === 'string' && _STREAK_UTC_RE.test(s.lastPlayedDate)
          ? s.lastPlayedDate
          : null,
      lastEarnedAtStreak: Math.max(0, Math.floor(Number(s.lastEarnedAtStreak) || 0)),
      frozenDates: _streakSanitizeDates(s.frozenDates),
      repairedDates: _streakSanitizeDates(s.repairedDates),
    };
  };

  function getArcadeStreakState() {
    const c = _st().readCached?.(_ARCADE_KEY, normalizeArcadeStreakState);
    return c
      ? { ...c.d, frozenDates: [...c.d.frozenDates], repairedDates: [...c.d.repairedDates] }
      : normalizeArcadeStreakState(null);
  }

  function saveArcadeStreakState(state) {
    const n = normalizeArcadeStreakState(state);
    _st().writeCached?.(_ARCADE_KEY, n, n);
    return { ...n, frozenDates: [...n.frozenDates], repairedDates: [...n.repairedDates] };
  }

  function _collectArcadePlayedDates(data, dateSet) {
    if (!_streakIsPlainObj(data)) return;
    if (typeof data.lastPlayedDate === 'string' && _STREAK_UTC_RE.test(data.lastPlayedDate)) {
      dateSet.add(data.lastPlayedDate);
    }
    if (_streakIsPlainObj(data.history)) {
      for (const k of Object.keys(data.history)) {
        if (k.startsWith('bit_')) continue;
        const d = data.history[k]?.date;
        if (typeof d === 'string' && _STREAK_UTC_RE.test(d)) dateSet.add(d);
      }
    }
  }

  function readAllDailyGameRecords() {
    const { readCached: rc, normalizeMain: nm } = _st();
    const records = [];
    if (typeof localStorage === 'undefined' || !rc) return records;
    const seen = new Set([
      _ARCADE_KEY,
      STREAK_RISK_DISMISSED_KEY,
      'footy_v2_display_prefs',
      'footy_v2_reminder_prefs',
      'footy_v2_milestones',
    ]);
    for (const id of _STREAK_GAME_IDS) {
      const key = `footy_v2_${id}`;
      seen.add(key);
      const entry = rc(key, nm);
      if (entry?.d) records.push(entry.d);
    }
    try {
      if (typeof localStorage.length === 'number' && typeof localStorage.key === 'function') {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (
            !key ||
            seen.has(key) ||
            !key.startsWith('footy_v2_') ||
            key.includes('_inprogress') ||
            key.includes('_league_') ||
            key.endsWith('_htp_seen')
          ) {
            continue;
          }
          const entry = rc(key, nm);
          if (
            entry?.d &&
            (entry.d.played > 0 ||
              entry.d.lastPlayedDate ||
              Object.keys(entry.d.history).length > 0)
          ) {
            records.push(entry.d);
          }
        }
      }
    } catch (_) {}
    return records;
  }

  function computeLongestHistoricalRun(playedSet, frozenSet) {
    const { utcDayDiff: udiff, shiftUtcDateStr: shift } = _st();
    const allPlayed = Array.from(playedSet).sort();
    if (!allPlayed.length) return 0;
    let best = 1;
    let run = 1;
    for (let i = 1; i < allPlayed.length; i++) {
      const prev = allPlayed[i - 1];
      const diff = udiff(prev, allPlayed[i]);
      if (diff === 1) {
        run++;
      } else if (diff === 2) {
        const gapDay = shift(prev, 1);
        run = gapDay && frozenSet.has(gapDay) ? run + 1 : 1;
      } else if (diff > 2) {
        run = 1;
      }
      if (run > best) best = run;
    }
    return best;
  }

  function computeArcadeStreakMetrics(records, referenceDate, arcadeStateOverride) {
    const { utcDayDiff: udiff, shiftUtcDateStr: shift } = _st();
    const today =
      typeof referenceDate === 'string' && _STREAK_UTC_RE.test(referenceDate)
        ? referenceDate
        : todayStr();
    const state = arcadeStateOverride
      ? normalizeArcadeStreakState(arcadeStateOverride)
      : getArcadeStreakState();
    const playedSet = new Set();
    if (Array.isArray(records)) {
      for (const rec of records) _collectArcadePlayedDates(rec, playedSet);
    }
    for (const rd of state.repairedDates) playedSet.add(rd);
    const frozenSet = new Set(state.frozenDates.filter((d) => !playedSet.has(d)));

    const yesterday = shift(today, -1);
    const playedToday = playedSet.has(today);
    let cursor = playedToday ? today : yesterday && playedSet.has(yesterday) ? yesterday : null;

    let currentFromDates = 0;
    while (cursor) {
      if (playedSet.has(cursor)) {
        currentFromDates++;
        cursor = shift(cursor, -1);
      } else if (frozenSet.has(cursor)) {
        cursor = shift(cursor, -1);
      } else {
        break;
      }
    }

    let currentArcadeStreak = currentFromDates;
    if (currentArcadeStreak === 0 && state.current > 0 && state.lastPlayedDate) {
      const diff = udiff(state.lastPlayedDate, today);
      if (diff === 0 || diff === 1) {
        currentArcadeStreak = state.current;
      }
    }

    const longestRun = computeLongestHistoricalRun(playedSet, frozenSet);
    const bestArcadeStreak = Math.max(state.best, currentArcadeStreak, longestRun);
    const sortedPlayed = Array.from(playedSet).sort();
    const latestPlayed = sortedPlayed.length
      ? sortedPlayed[sortedPlayed.length - 1]
      : state.lastPlayedDate;

    return {
      currentArcadeStreak,
      bestArcadeStreak,
      freezes: state.freezes,
      maxFreezes: MAX_STREAK_FREEZES,
      frozenDates: Array.from(frozenSet).sort(),
      repairedDates: [...state.repairedDates],
      lastPlayedDate: latestPlayed || null,
      playedToday,
      isAtRisk: currentArcadeStreak >= 2 && !playedToday,
    };
  }

  function maybeAwardFreeze(state) {
    if (
      state.current >= FREEZE_EARN_INTERVAL &&
      state.current % FREEZE_EARN_INTERVAL === 0 &&
      state.lastEarnedAtStreak !== state.current
    ) {
      state.lastEarnedAtStreak = state.current;
      if (state.freezes < MAX_STREAK_FREEZES) {
        state.freezes = Math.min(MAX_STREAK_FREEZES, state.freezes + 1);
        return true;
      }
    }
    return false;
  }

  function recordArcadeDailyPlay(referenceDate) {
    const { utcDayDiff: udiff, shiftUtcDateStr: shift, readCached: rc } = _st();
    const today =
      typeof referenceDate === 'string' && _STREAK_UTC_RE.test(referenceDate)
        ? referenceDate
        : todayStr();
    const yesterday = shift(today, -1);
    const hasStored = Boolean(rc?.(_ARCADE_KEY, normalizeArcadeStreakState));
    const state = getArcadeStreakState();

    if (!hasStored) {
      const prior = computeArcadeStreakMetrics(readAllDailyGameRecords(), yesterday, state);
      if (prior.currentArcadeStreak > 0) {
        state.current = prior.currentArcadeStreak;
        state.best = Math.max(state.best, prior.bestArcadeStreak);
        state.lastPlayedDate = prior.lastPlayedDate;
      }
    }

    const diff = state.lastPlayedDate ? udiff(state.lastPlayedDate, today) : null;
    if (state.lastPlayedDate === today || (diff !== null && diff < 0)) {
      const milestone =
        state.lastPlayedDate === today && STREAK_MILESTONES.includes(state.current)
          ? state.current
          : null;
      return (_lastArcadeStreakUpdate = {
        ...state,
        alreadyCounted: true,
        freezeUsed: false,
        freezeEarned: false,
        repaired: false,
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
    } else if (diff === 2 && state.freezes > 0 && yesterday) {
      state.freezes = Math.max(0, state.freezes - 1);
      state.frozenDates = _streakSanitizeDates([...state.frozenDates, yesterday]);
      state.current = Math.max(1, state.current + 1);
      freezeUsed = true;
    } else {
      state.current = 1;
      state.lastEarnedAtStreak = 0;
    }

    const freezeEarned = maybeAwardFreeze(state);
    state.lastPlayedDate = today;
    state.best = Math.max(state.best, state.current);
    const saved = saveArcadeStreakState(state);
    return (_lastArcadeStreakUpdate = {
      ...saved,
      alreadyCounted: false,
      freezeUsed,
      freezeEarned,
      repaired: false,
      milestone: STREAK_MILESTONES.includes(saved.current) ? saved.current : null,
    });
  }

  function isYesterdayArchivePlay(gameId, puzzleNum, referenceDate, extra) {
    const { utcDayDiff: udiff } = _st();
    const today =
      typeof referenceDate === 'string' && _STREAK_UTC_RE.test(referenceDate)
        ? referenceDate
        : todayStr();
    const pathname = (typeof window !== 'undefined' && window.location?.pathname) || '';
    if (/_d1\.html$/.test(pathname)) return true;
    if (/_d([2-9]|\d{2,})\.html$/.test(pathname)) return false;
    const d =
      (_streakIsPlainObj(extra) && typeof extra.puzzleDate === 'string' && extra.puzzleDate) ||
      (typeof window !== 'undefined' &&
        typeof window.PUZZLE_DATE === 'string' &&
        window.PUZZLE_DATE);
    if (d && _STREAK_UTC_RE.test(d)) return udiff(d, today) === 1;
    const liveNum = getGamePuzzleNum(gameId, today);
    const n = Number(puzzleNum);
    return liveNum > 1 && Number.isFinite(n) && n === liveNum - 1;
  }

  function recordYesterdayRepair(referenceDate) {
    const { utcDayDiff: udiff, shiftUtcDateStr: shift } = _st();
    const today =
      typeof referenceDate === 'string' && _STREAK_UTC_RE.test(referenceDate)
        ? referenceDate
        : todayStr();
    const yesterday = shift(today, -1);
    if (!yesterday) return null;

    const state = getArcadeStreakState();
    const alreadyRepaired = state.repairedDates.includes(yesterday);
    state.repairedDates = _streakSanitizeDates([...state.repairedDates, yesterday]);
    state.frozenDates = state.frozenDates.filter((d) => d !== yesterday);

    const metrics = computeArcadeStreakMetrics(readAllDailyGameRecords(), today, state);
    state.current = Math.max(metrics.currentArcadeStreak, state.current > 0 ? state.current : 1);
    state.best = Math.max(state.best, metrics.bestArcadeStreak, state.current);
    if (!state.lastPlayedDate || udiff(state.lastPlayedDate, yesterday) > 0) {
      state.lastPlayedDate = metrics.playedToday ? today : yesterday;
    }

    let freezeEarned = false;
    if (!alreadyRepaired) {
      const step = Math.floor(state.current / FREEZE_EARN_INTERVAL) * FREEZE_EARN_INTERVAL;
      if (step >= FREEZE_EARN_INTERVAL && step > state.lastEarnedAtStreak) {
        if (state.freezes < MAX_STREAK_FREEZES) {
          state.freezes = Math.min(MAX_STREAK_FREEZES, state.freezes + 1);
          freezeEarned = true;
        }
        state.lastEarnedAtStreak = step;
      }
    }

    const saved = saveArcadeStreakState(state);
    return (_lastArcadeStreakUpdate = {
      ...saved,
      alreadyCounted: alreadyRepaired,
      freezeUsed: false,
      freezeEarned,
      repaired: true,
      repairedDate: yesterday,
      milestone:
        !alreadyRepaired && STREAK_MILESTONES.includes(saved.current) ? saved.current : null,
    });
  }

  function getLastArcadeStreakUpdate() {
    return _lastArcadeStreakUpdate ? { ..._lastArcadeStreakUpdate } : null;
  }

  function isStreakRiskDismissedToday(referenceDate) {
    const today =
      typeof referenceDate === 'string' && _STREAK_UTC_RE.test(referenceDate)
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
      typeof referenceDate === 'string' && _STREAK_UTC_RE.test(referenceDate)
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

  runtimeState._st = Object.assign(runtimeState._st || {}, {
    h: {
      p: recordArcadeDailyPlay,
      y: isYesterdayArchivePlay,
      r: recordYesterdayRepair,
    },
  });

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

  function _readDailyRecordsMap() {
    const { readCached: rc, normalizeMain: nm } = _msSt();
    const map = new Map();
    if (typeof localStorage === 'undefined') return map;
    for (const id of _MS_DAILY_GAME_IDS) {
      const key = `footy_v2_${id}`;
      let rec = null;
      if (rc) {
        rec = rc(key, nm)?.d || null;
      } else {
        try {
          const raw = localStorage.getItem(key);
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

  function computeMilestoneMetrics(referenceDate) {
    const today =
      typeof referenceDate === 'string' && _MS_UTC_DATE_RE.test(referenceDate)
        ? referenceDate
        : referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime())
          ? referenceDate.toISOString().slice(0, 10)
          : todayStr();
    const recordsMap = _readDailyRecordsMap();
    const recordsArr = Array.from(recordsMap.values());
    const streakMetrics = computeArcadeStreakMetrics(recordsArr, today);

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

    const totalModes = _MS_DAILY_GAME_IDS.length || 12;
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

  function ensureMilestonesBackfilled(referenceDate) {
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
    const metrics = computeMilestoneMetrics(today);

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
    if (opts?.archiveMode || opts?.isPersistentPack || opts?.passAndPlay || _isPassAndPlayUrl()) {
      return [];
    }
    const today =
      typeof referenceDate === 'string' && _MS_UTC_DATE_RE.test(referenceDate)
        ? referenceDate
        : todayStr();
    const hadStored = Boolean(_readRawStoredState()?.backfilledAt);
    const state = hadStored ? getMilestonesState() : ensureMilestonesBackfilled(today);
    const metrics = computeMilestoneMetrics(today);

    const sweepSet = new Set([...state.cleanSweepDates, ...metrics.derivedSweepDates]);
    const sweepDates = Array.from(sweepSet).sort();
    const sweepChanged = sweepDates.length !== state.cleanSweepDates.length;
    state.cleanSweepDates = sweepDates;
    const sweepCount = sweepDates.length;

    const newlyUnlocked = [];
    for (const badge of MILESTONE_CATALOG) {
      if (state.unlocked[badge.id]) continue;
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

  function formatMilestoneDate(dateStr, isEs) {
    if (typeof dateStr !== 'string' || !_MS_UTC_DATE_RE.test(dateStr)) return '';
    const m = Number(dateStr.slice(5, 7)) - 1;
    const d = Number(dateStr.slice(8, 10));
    const months = isEs ? _MONTHS_ES : _MONTHS_EN;
    return isEs ? `${d} ${months[m] || ''}` : `${months[m] || ''} ${d}`;
  }

  function getMilestoneCopy(badge, opts = {}) {
    const isEs = opts.lang ? opts.lang === 'es' : isSpanishLocale();
    const def = badge.target == null ? MILESTONE_CATALOG.find((d) => d.id === badge.id) : null;
    const t = badge.target ?? badge.threshold ?? badge.tier ?? def?.target;
    const sweepCount = opts.cleanSweepCount ?? badge.cleanSweepCount ?? 0;

    if (badge.category === 'streak') {
      return {
        title: uiT('m_s', { count: t }, isEs ? `Racha de ${t} Días` : `${t}-Day Streak`),
        criteria: isEs ? `${t} días seguidos` : `${t} consecutive days`,
        unit: isEs ? 'días' : 'days',
      };
    }
    if (badge.category === 'wins') {
      return {
        title: uiT('m_w', { count: t }, isEs ? `${t} Victorias` : `${t} Wins`),
        criteria: isEs ? `${t} victorias diarias` : `${t} daily wins`,
        unit: isEs ? 'victorias' : 'wins',
      };
    }
    if (badge.category === 'sweep') {
      const title =
        t === 1
          ? uiT('m_sw', isEs ? 'Pleno Diario' : 'Clean Sweep')
          : uiT('m_swn', { count: t }, isEs ? `Pleno Diario ×${t}` : `Clean Sweep ×${t}`);
      const baseDesc =
        t === 1
          ? isEs
            ? 'Los 12 modos en 1 día'
            : 'All 12 modes in 1 day'
          : isEs
            ? `Los 12 modos en ${t} días`
            : `All 12 modes on ${t} days`;
      const criteria = t === 1 && sweepCount > 1 ? `${baseDesc} · ${sweepCount}x` : baseDesc;
      return {
        title,
        criteria,
        unit: isEs ? 'plenos' : 'sweeps',
      };
    }
    if (badge.category === 'precision') {
      return {
        title: uiT('m_p', { count: t }, isEs ? `Precisión ×${t}` : `Precision ×${t}`),
        criteria: isEs ? `${t} perfectos o en 1 pista` : `${t} perfect or 1-clue wins`,
        unit: isEs ? 'perfectos' : 'perfect',
      };
    }
    return {
      title: uiT('m_ex', isEs ? 'Explorador Total' : 'Mode Explorer'),
      criteria: isEs ? 'Ganaste los 12 modos diarios' : 'Won all 12 daily modes',
      unit: isEs ? 'modos' : 'modes',
    };
  }

  function getTrophyShelfData(opts = {}) {
    const isEs = opts.lang ? opts.lang === 'es' : isSpanishLocale();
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
          lang: isEs ? 'es' : 'en',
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
                { date: formatMilestoneDate(record.unlockedAt, isEs) },
                isEs
                  ? `Logrado el ${formatMilestoneDate(record.unlockedAt, isEs)}`
                  : `Earned ${formatMilestoneDate(record.unlockedAt, isEs)}`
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
    const isEs = opts.lang ? opts.lang === 'es' : isSpanishLocale();
    const lang = isEs ? 'es' : 'en';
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
              { date: formatMilestoneDate(resolved.unlockedAt, isEs) },
              isEs
                ? `Logrado el ${formatMilestoneDate(resolved.unlockedAt, isEs)}`
                : `Earned ${formatMilestoneDate(resolved.unlockedAt, isEs)}`
            )
          : ''),
      unlockedCount: shelf.unlockedCount,
      totalCount: shelf.totalCount,
      cleanSweepCount: shelf.cleanSweepCount,
      lang,
      displayPrefs: opts.displayPrefs || getDisplayPrefs(),
    };

    try {
      const renderer =
        typeof opts.loadRenderer === 'function'
          ? await opts.loadRenderer()
          : await _loadMilestoneRenderer();
      const shareUrl = isEs ? 'https://playmaker.best/es/' : 'https://playmaker.best/';
      const shareText = isEs
        ? `🏆 ¡Desbloqueé "${cardData.title}" en Playmaker! (${cardData.unlockedCount}/${cardData.totalCount} logros)\n${shareUrl}`
        : `🏆 I unlocked "${cardData.title}" on Playmaker! (${cardData.unlockedCount}/${cardData.totalCount} badges)\n${shareUrl}`;
      const result = await renderer.renderAndShareMilestoneCard(cardData, {
        filename: `playmaker-badge-${resolved.id}.png`,
        title: `Playmaker · ${cardData.title}`,
        text: shareText,
        canvasFactory: opts.canvasFactory,
        navigatorObj: opts.navigatorObj,
        FileCtor: opts.FileCtor,
        downloadImpl: opts.downloadImpl,
      });
      if (result.method === 'web_share_image' || result.downloaded !== false) {
        if (result.method !== 'cancelled') {
          toast(uiT('img_ok', isEs ? '¡PNG listo!' : 'PNG saved!'), 'success');
        }
        trackEvent('milestone_badge_share', {
          target: resolved.id,
          extraDetails: `category: ${resolved.category}`,
          method: result.method,
          share_surface: opts.shareSurface || 'trophy_shelf',
          locale: lang,
        });
      } else {
        toast(uiT('img_err', isEs ? 'Error PNG.' : 'PNG error.'), 'error');
      }
      return result;
    } catch (err) {
      toast(uiT('img_err', isEs ? 'Error PNG.' : 'PNG error.'), 'error');
      return { method: 'error', error: err };
    }
  }

  runtimeState._st = Object.assign(runtimeState._st || {}, {
    m: {
      e: evaluateMilestonesAfterPlay,
      b: ensureMilestonesBackfilled,
    },
  });

  // ── Module: src/footy-ui/js/consent.js ──
  // GDPR Cookie Consent & Google Consent Mode v2

  // ────────────────────────────────────────────────────────
  // ────────────────────────────────────────────────────────
  // 10. GDPR Cookie Consent & Google Consent Mode v2
  // ────────────────────────────────────────────────────────
  function updateGtagConsent(status) {
    if (typeof window !== 'undefined') {
      window.gtag?.('consent', 'update', {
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
      const isGranted = status === 'granted';
      const normalized = isGranted ? 'granted' : 'denied';
      try {
        localStorage.setItem(this.STORAGE_KEY, normalized);
        localStorage.setItem(this.LEGACY_KEY, isGranted ? 'accepted' : 'declined');
        if (!isGranted) localStorage.removeItem('footy_visitor_id');
      } catch (e) {}

      if (!isGranted) {
        try {
          sessionStorage.removeItem('footy_session_id');
        } catch (e) {}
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

      this.hideBanner();

      if (typeof FootyI18n !== 'undefined') {
        toast(_tKey('toast_consent_saved', ''), 'success');
      }
    },

    _lastTriggerEl: null,
    _hideTimer: null,
    _resizeHandler: null,

    _syncBannerMetrics(banner) {
      if (!banner || typeof document === 'undefined') return;
      const rect = banner.getBoundingClientRect?.();
      const heightPx = Math.ceil(
        rect?.height > 0
          ? typeof window !== 'undefined' && window.innerHeight > 0 && typeof rect.top === 'number'
            ? Math.max(rect.height, window.innerHeight - rect.top)
            : rect.height
          : Math.max(0, banner.offsetHeight || 0)
      );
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
      const link = (p, k, fb) =>
        `<a href="${prefix}/${p}.html" class="text-accent underline hover:brightness-110 transition-colors">${uiT(k, fb)}</a>`;

      banner.innerHTML =
        `<div class="fa-consent-content"><h2 id="fa-consent-title" tabindex="-1" class="sr-only">${uiT('cookie_consent_title', 'COOKIE PREFERENCES')}</h2>` +
        `<div class="fa-consent-copy">${faIconSvg(ICON_COOKIE, 20, 'text-accent fa-consent-icon select-none shrink-0')}` +
        `<p class="fa-consent-text">${uiT('cookie_consent_msg', '')} ${link('privacy', 'cookie_privacy_link', 'Privacy')} ` +
        `<span class="text-white/30" aria-hidden="true">&middot;</span> ` +
        `${link('terms', 'cookie_terms_link', 'Terms')}</p></div>` +
        `<div class="fa-consent-actions"><button id="fa-consent-decline" type="button" class="fa-consent-btn bg-surface-container-high border border-white/10 hover:border-white/20 text-on-surface-variant hover:text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer">${uiT('cookie_consent_decline', 'DECLINE')}</button>` +
        `<button id="fa-consent-accept" type="button" class="fa-consent-btn bg-accent text-black font-bold uppercase tracking-wider rounded-xl text-xs hover:brightness-110 active:scale-95 transition-all shadow-lg shadow-accent/20 cursor-pointer">${uiT('cookie_consent_accept', 'ACCEPT')}</button></div></div>`;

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
        if (this._resizeHandler) window.removeEventListener?.('resize', this._resizeHandler);
        this._resizeHandler = syncLive;
        window.addEventListener?.('resize', syncLive);
      }

      $id('fa-consent-accept')?.addEventListener('click', () => this.setConsent('granted'));
      $id('fa-consent-decline')?.addEventListener('click', () => this.setConsent('denied'));

      this._focusAndScrollBanner(banner, opts);
    },

    _focusNoScroll(el) {
      try {
        el.focus({ preventScroll: true });
      } catch (_) {
        el.focus();
      }
    },

    _focusAndScrollBanner(banner, opts) {
      if (!banner || !opts?.focus) return;
      const ids = ['fa-consent-decline', 'fa-consent-accept', 'fa-consent-title'];
      const target =
        ids.map((id) => banner.querySelector?.(`#${id}`)).find(Boolean) ||
        ids.map($id).find(Boolean);
      if (target?.focus) this._focusNoScroll(target);
    },

    hideBanner() {
      const el = $id('fa-cookie-consent-banner');
      const triggerEl = this._lastTriggerEl;
      this._lastTriggerEl = null;
      this._clearBannerMetrics();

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
            this._focusNoScroll(mainEl);
          }
        }

        el.style.opacity = '0';
        el.style.transform = 'translateY(16px)';
        if (this._hideTimer) clearTimeout(this._hideTimer);
        this._hideTimer = setTimeout(() => {
          this._hideTimer = null;
          el.remove?.();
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
      e?.preventDefault?.();
      FootyConsent._lastTriggerEl =
        e?.currentTarget || (typeof document !== 'undefined' ? document.activeElement : null);
      FootyConsent.showBanner({ focus: true, scrollIntoView: true });
    },
  };

  function initAnalyticsAndConsent() {
    bindAnalyticsFlushListeners();
    const consent = FootyConsent.getConsent();
    if (consent !== 'denied') captureLandingAttribution();
    if (!consent) {
      FootyConsent.showBanner();
    } else {
      updateGtagConsent(consent);
      replayOfflineTelemetryQueue();
    }
    FootyConsent.bindSettingsTriggers();

    // Error tracking catcher (anonymous exception logging)
    if (typeof window !== 'undefined') {
      window.addEventListener?.('online', replayOfflineTelemetryQueue);
      const logErr = (description, fatal) => {
        if (FootyConsent.getConsent() === 'granted') {
          window.gtag?.('event', 'exception', { description, fatal });
        }
      };
      window.addEventListener('error', (e) =>
        logErr(`${e.message} at ${e.filename}:${e.lineno}`, true)
      );
      window.addEventListener('unhandledrejection', (e) =>
        logErr(`Unhandled Promise: ${e.reason?.message || e.reason || 'unknown'}`, false)
      );
    }
  }

  // ── Module: src/footy-ui/js/analytics.js ──
  // Attribution, visitor/session tracking, analytics events, puzzle overrides, and language switcher

  const csv = (s) => s.split(',');
  const isAnalyticsFn = (v) => typeof v === 'function';
  const isAStr = (v) => typeof v === 'string';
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
  const ATTRIBUTION_STORAGE_KEYS = [
    'fa_url_source',
    ...csv('medium,campaign,content,term').map((k) => `fa_utm_${k}`),
  ];

  const W = () => (typeof window < 'u' ? window : null);
  const D = () => (typeof document < 'u' ? document : null);
  const SS = () => (typeof sessionStorage < 'u' ? sessionStorage : null);

  const withSession = (fn, fb = '') =>
    safeTry(() => {
      const s = SS();
      return s ? fn(s) : fb;
    }, fb);
  const getSess = (key) => withSession((s) => s.getItem(key) || '');
  const setSess = (key, value) =>
    withSession((s) => (value ? s.setItem(key, value) : s.removeItem(key)));
  const clearAttributionStorage = () =>
    withSession((s) => ATTRIBUTION_STORAGE_KEYS.forEach((key) => s.removeItem(key)));

  const PROD_HOST_RE = /^(?:www\.)?playmaker\.best$/;

  function resolveReferrerSource() {
    const doc = D(),
      win = W();
    if (!doc?.referrer) return '';
    const ref = trimLow(doc.referrer);
    const currentHost = trimLow(win?.location?.hostname);
    const refHost = safeTry(() => trimLow(new URL(doc.referrer).hostname), '');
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

  const emptyAttr = () => ({
    urlSource: '',
    utmMedium: '',
    utmCampaign: '',
    utmContent: '',
    utmTerm: '',
  });

  const readRawParam = (key, hashFirst, loc = W()?.location || null) =>
    safeTry(() => {
      if (!loc) return null;
      const g = (s) => new URLSearchParams(s || '').get(key);
      const h = (loc.hash || '').replace(/^#/, '');
      return hashFirst ? (g(h) ?? g(loc.search)) : (g(loc.search) ?? g(h));
    }, null);

  const readRawChallengeParam = (loc) => readRawParam('c', true, loc);

  const readRawOpenChallengeParam = (loc) => readRawParam('oc', false, loc);

  /**
   * Captures and returns non-identifying landing campaign attribution
   * (urlSource, utmMedium, utmCampaign, utmContent, utmTerm) in tab-scoped sessionStorage.
   * Never writes storage when consent is explicitly denied.
   */
  function getAttributionContext() {
    const loc = W()?.location;
    if (!loc || FootyConsent.getConsent() === 'denied') return emptyAttr();
    return safeTry(() => {
      const params = new URLSearchParams(loc.search);
      const g = (k) => params.get(k);
      let explicitUrlSource = trimLow(g('utm_source') || g('ref') || g('source') || g('referrer'));
      if (!explicitUrlSource) {
        const hit = csv(
          'gclid:google_ads,fbclid:facebook,ttclid:tiktok,twclid:twitter,msclkid:bing'
        )
          .map((p) => p.split(':'))
          .find(([k]) => g(k));
        if (hit) explicitUrlSource = hit[1];
      }

      const prevStoredSource = getSess('fa_url_source');
      const refSource = resolveReferrerSource();
      let urlSource = explicitUrlSource || prevStoredSource || refSource;
      let isChallengeFallback = false;
      if (!urlSource) {
        const rawC = readRawChallengeParam();
        const rawOc = !rawC && readRawOpenChallengeParam();
        urlSource =
          rawC && rawC.length % 4 !== 1 && /^[\w-]{1,200}$/.test(rawC)
            ? 'challenge_link'
            : rawOc && /^[\w-]{6,24}$/.test(rawOc.trim())
              ? 'open_challenge_link'
              : '';
        isChallengeFallback = !!urlSource;
      }
      if (urlSource) setSess('fa_url_source', urlSource);

      const sourceChanged =
        explicitUrlSource && prevStoredSource && explicitUrlSource !== prevStoredSource;
      const syncUtm = (k, raw = g(`utm_${k}`)) => {
        const val = trimLow(raw);
        const sk = `fa_utm_${k}`;
        return val || sourceChanged ? (setSess(sk, val), val) : getSess(sk);
      };

      const resolvedMedium =
        g('utm_medium') || (isChallengeFallback && !getSess('fa_utm_medium') ? 'social_share' : '');

      return {
        urlSource,
        utmMedium: syncUtm('medium', resolvedMedium),
        utmCampaign: syncUtm('campaign'),
        utmContent: syncUtm('content'),
        utmTerm: syncUtm('term'),
      };
    }, emptyAttr());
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
    let id = safeTry(() => storage?.getItem(key), null) || null;
    if (!id) {
      id =
        typeof crypto < 'u' && crypto.randomUUID
          ? crypto.randomUUID()
          : prefix + Math.random().toString(36).slice(2, 11) + Date.now().toString(36);
      safeTry(() => storage?.setItem(key, id));
    }
    return id;
  }

  const getVisitorId = () =>
    getOrCreateStorageId(typeof localStorage < 'u' ? localStorage : null, 'footy_visitor_id', 'v_');

  const getSessionId = () => getOrCreateStorageId(SS(), 'footy_session_id', 's_');

  // ── Feedback System ──────────────────────────────────────
  const ROUTE_PREFIX_RE =
    /^\/(?:(guides|guias)|(leagues|ligas)|(answers|respuestas)|(trivia))(?:\/|$)/;
  const SIMPLE_STANDALONE_ROUTES = new Set(csv('contact,about,privacy,terms,marketing,404'));

  function classifyNonGameRoute(pathname) {
    let normalized = isAStr(pathname) ? trimLow(pathname) : '';
    if (!normalized) return 'lobby';
    normalized = ('/' + normalized).replace(/\/{2,}/g, '/');
    if (/^\/(?:(?:es\/)?index\.html|es\/?)?$/.test(normalized)) return 'lobby';

    const stripped = normalized.replace(/^\/es(?=\/)/, '');
    const pm = stripped.match(ROUTE_PREFIX_RE);
    if (pm) return pm[1] ? 'guides' : pm[2] ? 'leagues' : pm[3] ? 'answers' : 'trivia';

    const key = stripped.replace(/\/+$/, '').replace(/^\/|\.html$/g, '');
    return key === 'report-bug' ? 'report_bug' : SIMPLE_STANDALONE_ROUTES.has(key) ? key : 'lobby';
  }

  const getPathname = () => {
    const p = W()?.location?.pathname;
    return isAStr(p) ? p : '';
  };

  const ARCHIVE_DATE_RE = /(?:^|\/)(?:es\/respuestas|answers)\/(\d{4}-\d{2}-\d{2})(?:\/|$|[?#])/i;

  function resolveGuideSlug(pathname) {
    const m = trimLow(pathname).match(/^\/(?:es\/guias|guides)\/([a-z0-9-]+)(?:\/|$)/);
    return m && m[1] !== 'index' ? m[1] : '';
  }

  function resolveArchiveDateSlug(pathname) {
    return trimLow(pathname).match(ARCHIVE_DATE_RE)?.[1] || '';
  }

  const trimLow = (v) =>
    String(v || '')
      .trim()
      .toLowerCase();

  const LEAGUE_SLUGS = new Set(
    csv('premier-league,la-liga,champions-league,serie-a,bundesliga,ligue-1,world-cup')
  );
  const LEAGUE_PATH_RE =
    /(?:^|\/)(?:es\/ligas|leagues)\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?(?:\/(?:index\.html)?)?(?:[?#].*)?$/i;
  const ES_MODE_SLUGS = {
    'maximos-goleadores': 'top_scorers',
    'top-fichajes': 'top_transfers',
    'once-inicial': 'linem_up',
    'conexion-de-clubes': 'club_connect',
  };

  const dataAttr = (el, k) =>
    trimLow(
      attr(el, `data-${k}`) || el?.dataset?.[k.replace(/-([a-z])/g, (_, c) => c.toUpperCase())]
    );
  const isKnownGameId = (id) => !!(id && GAMES_REGISTRY.some((g) => g.id === id));
  const resolveLeagueModeSlug = (s) => {
    const m = ES_MODE_SLUGS[s] || s.replace(/-/g, '_');
    return isKnownGameId(m) ? m : '';
  };

  function normalizeLeagueId(raw) {
    const s = trimLow(raw);
    const mapped = s === 'mundial' ? 'world-cup' : s;
    return LEAGUE_SLUGS.has(mapped) ? mapped : '';
  }

  const isEsPath = (p) => p === '/es' || p.startsWith('/es/');

  function getActiveGameMetadata() {
    const path = getPathname();
    const win = W();
    const gameIdMatch = path.match(/\/games\/([\w-]+?)(?:_(?:d|p)\d+)?\.html/);
    const locale = isEsPath(path) ? 'es' : 'en';

    let gameId = gameIdMatch ? gameIdMatch[1] : '';
    let leagueId = '';
    let parsedLeague = null;
    if (gameIdMatch) {
      if (!/_(?:p|d)\d+\.html$/i.test(path)) {
        const search = win?.location?.search || '';
        if (isAStr(search) && search.includes('league=')) {
          let sp = null;
          safeTry(() => {
            sp = new URLSearchParams(search);
            leagueId = normalizeLeagueId(sp.get('league'));
          });
          if (leagueId) {
            const lm = win.FootyLeagueMode;
            if (lm?.parseLeagueParams) {
              parsedLeague = lm.parseLeagueParams(search, path, gameId);
              if (!parsedLeague) leagueId = '';
            } else if (win.FootyUI?.hasPendingLeagueParam?.(search, path, gameId) === false) {
              leagueId = '';
            }
            if (leagueId && !parsedLeague && sp) {
              parsedLeague = { replay: /^(?:1|true)$/.test(trimLow(sp.get('replay'))) };
            }
          }
        }
      }
    } else {
      const body = D()?.body || null;
      const bodyMode = dataAttr(body, 'league-mode');
      const bodySlug = normalizeLeagueId(dataAttr(body, 'league-slug'));
      gameId = bodySlug && isKnownGameId(bodyMode) ? bodyMode : classifyNonGameRoute(path);
      leagueId = bodySlug || normalizeLeagueId(path.match(LEAGUE_PATH_RE)?.[1]);
    }

    let puzzleNum = +(
      ($id('puzzle-badge')?.textContent || '').match(/#(\d+)/)?.[1] ||
      path.match(/_p(\d+)\.html$/)?.[1] ||
      0
    );
    let puzzleId = 0;
    if (win) {
      puzzleNum = win.PUZZLE_NUMBER ?? (typeof PUZZLE_NUMBER < 'u' ? PUZZLE_NUMBER : puzzleNum);
      puzzleId = win.PUZZLE_ID ?? (typeof PUZZLE_ID < 'u' ? PUZZLE_ID : puzzleId);
    }
    puzzleId ||= puzzleNum;
    const al = win?.FootyLeagueMode?.active;
    const hasAl = !!(al?.slug && (!al.gameId || al.gameId === gameId));
    return {
      gameId,
      isBackInTime: resolveIsBackInTime(path, gameId, puzzleNum),
      locale,
      puzzleNum,
      puzzleId,
      league_id: leagueId,
      leagueSlug: hasAl ? trimLow(al.slug) : '',
      is_replay: hasAl ? !!al.isReplay : !!parsedLeague?.replay,
    };
  }

  function getActiveLocale(params = {}) {
    if (isAStr(params?.locale) && trimLow(params.locale)) return trimLow(params.locale);
    const lang = safeTry(() => typeof FootyI18n < 'u' && FootyI18n.getLang?.());
    if (lang) return trimLow(lang);
    if (isEsPath(getPathname())) return 'es';
    const docLang = trimLow(D()?.documentElement?.lang);
    return docLang ? docLang.slice(0, 2) : 'en';
  }

  const GAME_START_TRIGGER_EVENTS = new Set([
    'guess',
    'hint',
    'skip',
    'give_up',
    'extra_life',
    'game_end',
  ]);
  const SOLO_GAMEPLAY_EVENTS = new Set(['game_start', ...GAME_START_TRIGGER_EVENTS]);

  const isPassAndPlayActive = () => safeTry(() => !!W()?.FootyPassAndPlay?.isActive?.(), false);
  const NAVIGATION_EVENTS = new Set(
    csv(
      'lobby_game_click,next_game_cta_click,all_done_hub_cta_click,league_next_puzzle_cta_click,league_hub_cta_click,league_daily_cta_click,archive_replay_click,game_suggestion_click,language_switch_click,content_cta_click,press_kit_download,outbound_social_click,pass_and_play_switch_game,daily_leaderboard_cta_click'
    )
  );
  const PRE_CONSENT_QUEUE_MAX = 20;
  const PRE_CONSENT_QUEUE_KEY = 'fa_pre_consent_queue';
  const PROTECTED_PRE_CONSENT_EVENTS = new Set(
    csv(
      'page_view,game_start,game_end,challenge_link_opened,challenge_completed,challenge_link_invalid,share,var_appeal,var_decision,var_error,give_up,how_to_play_auto_open'
    )
  );
  const isProtectedPreConsent = (e) =>
    PROTECTED_PRE_CONSENT_EVENTS.has(e) ||
    /^(?:open_challenge|pass_and_play|daily_leaderboard)_/.test(e);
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
  let replayingOffline = false;
  let replayingPriorPreConsent = false;
  let preConsentHydrated = false;

  const isAArr = Array.isArray;
  const nowIso = () => new Date().toISOString();
  const persistPreConsentQueue = () =>
    setSess(PRE_CONSENT_QUEUE_KEY, preConsentQueue.length ? JSON.stringify(preConsentQueue) : '');

  function hydratePreConsentQueue() {
    if (preConsentHydrated) return;
    preConsentHydrated = true;
    const raw = getSess(PRE_CONSENT_QUEUE_KEY);
    if (raw) {
      safeTry(() => {
        const parsed = JSON.parse(raw);
        if (isAArr(parsed)) {
          for (const it of parsed.slice(0, PRE_CONSENT_QUEUE_MAX)) {
            if (isAArr(it) && isAStr(it[0]) && it[0]) {
              preConsentQueue.push([
                it[0],
                isAObj(it[1]) ? it[1] : {},
                isAStr(it[2]) ? it[2] : nowIso(),
                1,
              ]);
            }
          }
        }
      });
    }
  }

  const batchBytes = (events) => {
    const s = serializeBatchEnvelope(events);
    return safeTry(() => encodeURIComponent(s).replace(/%../g, 'x').length, s.length * 3);
  };

  function canDispatchAnalytics() {
    if (!FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) return false;
    const loc = W()?.location;
    return !(
      loc &&
      (!PROD_HOST_RE.test(loc.hostname) || /\/templates\/|_template\.html$/.test(loc.pathname))
    );
  }

  function serializeBatchEnvelope(events) {
    return JSON.stringify({
      type: 'analytics_batch',
      action: 'analytics_batch',
      events,
    });
  }

  const overBatchCap = (arr) =>
    arr.length > BATCH_SERVER_MAX_EVENTS || batchBytes(arr) > BATCH_MAX_BYTES;

  function clearBatchFlushTimer() {
    if (batchFlushTimer !== null) {
      if (typeof clearTimeout === 'function') clearTimeout(batchFlushTimer);
      batchFlushTimer = null;
    }
  }

  function dispatchBatchPayload(serializedPayload, useBeacon) {
    if (
      useBeacon &&
      typeof navigator < 'u' &&
      safeTry(() => navigator.sendBeacon?.(FEEDBACK_WEBHOOK_URL, serializedPayload))
    )
      return;
    if (typeof fetch !== 'function') return;
    fetch(FEEDBACK_WEBHOOK_URL, {
      method: 'POST',
      mode: 'no-cors',
      keepalive: true,
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: serializedPayload,
    }).catch((err) => console.error('Track:', err));
  }

  function clearAnalyticsBatchQueue() {
    outboundBatchQueue.length = 0;
    clearBatchFlushTimer();
    pendingBatchUseBeacon = false;
  }

  function flushAnalyticsBatch(options = {}) {
    clearBatchFlushTimer();
    const useBeacon = !!(options?.useBeacon || pendingBatchUseBeacon);
    pendingBatchUseBeacon = false;

    if (
      FootyConsent.getConsent() !== 'granted' ||
      !outboundBatchQueue.length ||
      !canDispatchAnalytics()
    ) {
      outboundBatchQueue.length = 0;
      return 0;
    }

    const pending = outboundBatchQueue.splice(0);
    let sentChunks = 0,
      chunk = [];
    const send = (c) => (dispatchBatchPayload(serializeBatchEnvelope(c), useBeacon), sentChunks++);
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
      if (!--batchHoldDepth && flushOnExit && outboundBatchQueue.length) {
        flushWithBeacon(pendingBatchUseBeacon);
      }
    }
  }

  function bindAnalyticsFlushListeners() {
    if (hasBoundAnalyticsFlushListeners) return;
    hasBoundAnalyticsFlushListeners = true;
    const flush = () => flushWithBeacon(true);
    const doc = D();
    doc?.addEventListener?.('visibilitychange', () => {
      if (doc.visibilityState === 'hidden') flush();
    });
    W()?.addEventListener?.('pagehide', flush);
  }

  function enqueueAnalyticsEvent(payload, useBeacon, forceFlush) {
    if (useBeacon) pendingBatchUseBeacon = true;
    if (outboundBatchQueue.length && overBatchCap([...outboundBatchQueue, payload])) {
      flushWithBeacon(pendingBatchUseBeacon);
    }
    outboundBatchQueue.push(payload);
    const limit = batchHoldDepth > 0 ? BATCH_SERVER_MAX_EVENTS : BATCH_MAX_COUNT;
    if (
      (batchHoldDepth <= 0 && forceFlush) ||
      outboundBatchQueue.length >= limit ||
      batchBytes(outboundBatchQueue) >= BATCH_MAX_BYTES
    ) {
      flushWithBeacon(useBeacon || pendingBatchUseBeacon);
      return;
    }
    if (batchHoldDepth <= 0 && batchFlushTimer === null && typeof setTimeout === 'function') {
      batchFlushTimer = setTimeout(() => {
        batchFlushTimer = null;
        flushAnalyticsBatch();
      }, BATCH_FLUSH_DELAY_MS);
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
      for (const e of q) trackEvent(e[0], e[1], e[2]);
    });
  }

  function replayOfflineTelemetryQueue() {
    const c = FootyConsent.getConsent(),
      qKey = 'playmaker_offline_telemetry_queue';
    const items = safeTry(() => {
      if (c === 'denied') return localStorage.removeItem(qKey);
      if (c !== 'granted' || (typeof navigator < 'u' && navigator.onLine === false)) return;
      const raw = localStorage.getItem(qKey);
      if (raw) return (localStorage.removeItem(qKey), JSON.parse(raw));
    });
    if (!isAArr(items)) return 0;
    const now = Date.now(),
      n0 = (v) => (typeof v === 'number' ? v : 0),
      valid = items
        .filter(
          (it) => isAStr(it?.eventName) && it.eventName && now - Date.parse(it.timestamp) <= 6048e5
        )
        .slice(-20);
    withBatchHold(() => {
      const origin = W()?.location?.origin || '';
      replayingOffline = true;
      try {
        for (const it of valid) {
          const p = {
            ...(isAObj(it.params) ? it.params : null),
            gameId: it.gameId || 'offline',
            puzzleNum: n0(it.puzzleNum),
            puzzleId: n0(it.puzzleId),
            isBackInTime: false,
          };
          if (it.url || origin) {
            p.url = it.url || `${origin}${it.locale === 'es' ? '/es' : ''}/offline.html`;
          }
          if (it.locale) p.locale = it.locale;
          if (it.display_mode) p.display_mode = it.display_mode;
          trackEvent(it.eventName, p, it.timestamp);
        }
      } finally {
        replayingOffline = false;
      }
    });
    return valid.length;
  }

  function clearPreConsentEvents() {
    preConsentQueue.length = 0;
    hasQueuedPageView = hasQueuedGameStart = false;
    preConsentHydrated = true;
    persistPreConsentQueue();
  }

  function flushPreConsentEvents() {
    if (FootyConsent.getConsent() !== 'granted') return;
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

  function isInteractiveControlDisabled(el) {
    return (
      !el ||
      el.disabled === true ||
      !!el.hasAttribute?.('disabled') ||
      attr(el, 'aria-disabled') === 'true'
    );
  }

  const toggleStartListeners = (method) => {
    const doc = D();
    doc?.[method]?.('click', detectGameStart, true);
    doc?.[method]?.('keydown', detectGameStart, true);
  };
  const detachGameStartListeners = () => toggleStartListeners('removeEventListener');

  function trackEvent(eventName, params = {}, queuedTimestamp = '') {
    if (SOLO_GAMEPLAY_EVENTS.has(eventName) && isPassAndPlayActive()) {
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
    const consent = FootyConsent.getConsent();
    if (consent !== 'granted') {
      if (consent === 'denied') {
        clearPreConsentEvents();
      } else if (consent === null) {
        hydratePreConsentQueue();
        const isPageView = eventName === 'page_view';
        const isStart = eventName === 'game_start';
        if (isPageView && (hasQueuedPageView || runtimeState.hasTrackedPageView)) return;
        if (isStart && (hasQueuedGameStart || runtimeState.hasTrackedGameStart)) return;
        if (preConsentQueue.length >= PRE_CONSENT_QUEUE_MAX) {
          if (!isProtectedPreConsent(eventName)) return;
          const i = preConsentQueue.findIndex((q) => !isProtectedPreConsent(q[0]));
          if (i < 0) return;
          preConsentQueue.splice(i, 1);
        }
        preConsentQueue.push([
          eventName,
          { ...params, ...resolveEventMeta(getActiveGameMetadata()) },
          queuedTimestamp || nowIso(),
        ]);
        persistPreConsentQueue();
        if (isPageView) hasQueuedPageView = true;
        if (isStart) hasQueuedGameStart = true;
      }
      return;
    }

    if (!canDispatchAnalytics()) return;

    if (eventName === 'page_view') {
      if (runtimeState.hasTrackedPageView) return;
      runtimeState.hasTrackedPageView = true;
    }

    if (eventName === 'game_start') {
      if (!replayingPriorPreConsent) {
        if (runtimeState.hasTrackedGameStart) return;
        runtimeState.hasTrackedGameStart = true;
        detachGameStartListeners();
      }
    } else if (
      !replayingPriorPreConsent &&
      GAME_START_TRIGGER_EVENTS.has(eventName) &&
      !runtimeState.hasTrackedGameStart
    ) {
      const startParams = {};
      for (const k of csv(
        'gameId,puzzleNum,puzzleId,contentPuzzleId,locale,isBackInTime,league_id,is_replay'
      )) {
        if (params[k] !== undefined) startParams[k] = params[k];
      }
      trackEvent('game_start', startParams, queuedTimestamp);
    }

    const isOff = replayingOffline;
    const meta = isOff
      ? { gameId: 'offline', puzzleNum: 0, puzzleId: 0, isBackInTime: false }
      : getActiveGameMetadata();
    const attrCtx = getAttributionContext();
    const { urlSource } = attrCtx;
    const shareChannel = params.shareChannel || params.share_channel || '';
    const shareSurface = params.shareSurface || params.share_surface || '';
    const shareUrl = params.shareUrl || params.share_url || '';
    const locale = getActiveLocale(params);
    const displayMode = params.display_mode || getDisplayMode();

    const isDuplicate = params.isDuplicate ?? params.is_duplicate;
    const hintType = params.hintType ?? params.hint_type;
    const hintText = params.hintText ?? params.hint_text;

    let extraDetails = params.extraDetails || '';
    const path = getPathname();
    for (const [k, v] of [
      ['guide', meta.gameId === 'guides' && resolveGuideSlug(path)],
      ['archive_date', meta.gameId === 'answers' && resolveArchiveDateSlug(path)],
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

    let cleanEventUrl = (isOff && params.url) || window.location.href;
    safeTry(() => {
      const u = new URL(cleanEventUrl);
      u.searchParams.delete('c');
      if (u.hash && new URLSearchParams(u.hash.slice(1)).has('c')) u.hash = '';
      cleanEventUrl = u.toString();
    });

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
      isCorrect: params.isCorrect ?? params.correct,
      isDuplicate,
      hintType,
      hintText,
      guess: params.guess,
      step: params.step ?? params.slot,
      target: params.target,
      extraDetails,
      url: cleanEventUrl,
      ...attrCtx,
      source: urlSource,
      trafficSource: urlSource,
      referrer: D()?.referrer || '',
      method: params.method || '',
      shareUrl,
      timestamp: queuedTimestamp || nowIso(),
    };

    const EXTRA_EVENT_KEYS =
      'consent_status,from_game,to_game,daily_completed,target_status,sort_rank,card_status,days_ago,streak,is_returning_player,first_visit_date,days_since_last_visit,is_returning_day,arcade_streak,session_games_completed,source_locale,target_locale,is_auto_open,duration_ms,share_surface,challenge_result,challenge_id,solve_time_sec,challenger_solve_time_sec,league_id,setting,value,rarity_score,rarity_tier,rarest_pick,is_replay,tie_breaker,challenger_rarity,outcome_reason,platform,install_method,cached_game_count,league_pack,lives_per_player,winner,p1_score,p2_score,reason,round_number,entry_source,shot_clock_seconds,question_count,cached_count,total_count,ready,date_key,trigger_source,surface'.split(
        ','
      );
    if (shareChannel) payload.shareChannel = shareChannel;
    if (shareSurface) payload.share_surface = shareSurface;
    for (const k of EXTRA_EVENT_KEYS) {
      if (params[k] !== undefined) payload[k] = params[k];
    }
    if (payload.league_id === undefined) {
      const fallbackLeague = params.leagueId ?? meta.league_id;
      if (fallbackLeague) payload.league_id = fallbackLeague;
    }
    if (payload.is_replay === undefined && (params.isReplay ?? meta.is_replay)) {
      payload.is_replay = true;
    }

    const useBeacon = !!(NAVIGATION_EVENTS.has(eventName) || params.useBeacon || params.keepalive);

    // Bridge to Google Analytics 4 (gtag)
    // Skip manual page_view forwarding because gtag("config", "G-8BC1041NX3")
    // already emits an automatic GA4 page_view on every public page load.
    const gtagFn = W()?.gtag;
    if (eventName !== 'page_view' && isAnalyticsFn(gtagFn)) {
      safeTry(() => {
        const gtagParams = {};
        for (const [keys, mode] of [
          [
            csv(
              'gameId,puzzleId,puzzleNum,won,outcome,locale,display_mode,score,maxScore,lives,isCorrect,isBackInTime,trafficSource,method,extraDetails'
            ),
          ],
          [csv('step,target,isDuplicate,hintType,hintText').concat(EXTRA_EVENT_KEYS), 0],
          [csv('utmMedium,utmCampaign,utmContent,utmTerm,shareChannel,shareUrl'), 1],
        ]) {
          for (const pk of keys) {
            if (mode === undefined || (mode ? payload[pk] : payload[pk] !== undefined)) {
              gtagParams[toSnake(pk)] = payload[pk];
            }
          }
        }
        if (useBeacon) gtagParams.transport_type = 'beacon';
        gtagFn('event', eventName, gtagParams);
      });
    }

    enqueueAnalyticsEvent(payload, useBeacon, eventName === 'game_end' || useBeacon);
  }

  // Auto game start detection
  function detectGameStart(e) {
    if (isPassAndPlayActive() || runtimeState.hasRestoredCompletedPuzzle) return;
    if (runtimeState.hasTrackedGameStart) return detachGameStartListeners();
    const sel = { keydown: '#guess-input', click: '#btn-more, #btn-less' }[e?.type];
    if (
      !sel ||
      !isAnalyticsFn(e.target?.closest) ||
      isInteractiveControlDisabled(e.target.closest(sel))
    )
      return;
    const c = FootyConsent.getConsent();
    if (c === 'denied' || (c === null && hasQueuedGameStart)) return;
    trackEvent('game_start');
    if (runtimeState.hasTrackedGameStart) detachGameStartListeners();
  }

  const bindGameStartListeners = () => toggleStartListeners('addEventListener');

  // ── Language Switcher & Delegated CTA Tracking ───────────
  let hasBoundDelegatedAnalyticsTracking = false;

  function resolveLanguageSwitchTargetLocale(linkEl) {
    if (!linkEl) return '';
    const isLang = (v) => v === 'en' || v === 'es';
    const exp = (
      dataAttr(linkEl, 'target-lang') || trimLow(attr(linkEl, 'hreflang') || attr(linkEl, 'lang'))
    ).slice(0, 2);
    if (isLang(exp)) return exp;
    const m = (attr(linkEl, 'onclick') || '').match(/setLang\(\s*['"](en|es)['"]\s*\)/i);
    if (m) return m[1].toLowerCase();
    if (/(?:^|\/)es(?:\/|$)/i.test(attr(linkEl, 'href') || linkEl.href || '')) return 'es';
    const text = trimLow(linkEl.textContent);
    return isLang(text) ? text : getActiveLocale() === 'es' ? 'en' : 'es';
  }

  function handleLanguageSwitcherClick(linkEl, event) {
    if (!linkEl || event?.__faLangSwitchTracked) return;
    if (isAObj(event)) event.__faLangSwitchTracked = true;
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
  const HEADER_NAV_RE = /^(?:nav-(?:back|front)|(?:prev|next)-puzzle)-btn$/;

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

  function resolveHeaderArchiveDaysAgo(control, direction) {
    const h = stripQH(getControlTargetHref(control));
    const m = h.match(/_d(\d+)\.html$/i);
    if (m) return +m[1];
    if (
      direction === 'next' &&
      /(?:^|\/)[\w-]+\.html$/i.test(h) &&
      !/_(?:d|p)\d+\.html$/i.test(h)
    ) {
      return 0;
    }
    const d = getPathname().match(/_d(\d+)\.html$/i);
    const o = +W()?.DAY_OFFSET;
    const cur = d ? +d[1] : Number.isFinite(o) && o >= 0 ? o : 0;
    return direction === 'prev' ? cur + 1 : Math.max(0, cur - 1);
  }

  const findClosestControl = (target, selector) =>
    !target
      ? null
      : isAnalyticsFn(target.closest)
        ? target.closest(selector)
        : findAncestor(target, (node) => {
            const tag = tagOf(node);
            return selector === HEADER_ARCHIVE_NAV_SELECTOR
              ? (tag === 'A' || tag === 'BUTTON') && HEADER_NAV_RE.test(node.id)
              : tag === 'A' &&
                  (selector === 'a[href]'
                    ? (attr(node, 'href') ?? node.href)
                    : selector !== '#lang-switcher a' ||
                      findAncestor(
                        node.parentElement || node.parentNode,
                        (p) => p.id === 'lang-switcher'
                      ));
          });

  const SOCIAL_HOST_RE =
    /(?:^|\.)(?:(instagram\.com|instagr\.am)|(tiktok\.com)|(youtube\.com|youtu\.be))$/;
  const GAME_HREF_RE = /(?:^|\/)(?:es\/)?games\/([\w-]+)\.html(?:[?#].*)?$/i;
  const ARCHIVE_HREF_RE = /(?:^|\/)(?:es\/)?games\/([\w-]+)_(d|p)(\d+)\.html(?:[?#].*)?$/i;
  const LOBBY_HREF_RE = /^\/(?:es\/?)?(?:[?#].*)?$/i;
  const CONTENT_CTA_ROUTES = new Set(csv('guides,trivia,marketing,answers,leagues'));
  const tagOf = (el) => String(el?.tagName || '').toUpperCase();
  const getAnswersSurface = () =>
    `answers_${resolveArchiveDateSlug(getPathname()) ? 'archive' : 'hub'}`;
  const matchDailyGame = (h) => {
    const m = h.match(GAME_HREF_RE);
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

    delegateRoot.addEventListener(
      'click',
      (event) => {
        const target = event?.target;
        if (!target) return;

        const langLink = findClosestControl(target, '#lang-switcher a');
        if (langLink) return handleLanguageSwitcherClick(langLink, event);

        const meta = getActiveGameMetadata();
        const gId = meta.gameId;
        const trackFrom = (ev, target, surface, rest) =>
          trackEvent(ev, { from_game: gId, target, extraDetails: `surface: ${surface}`, ...rest });
        const anchor = findClosestControl(target, 'a[href]');
        if (anchor) {
          if (
            hasCssClass(anchor, 'fa-suggestion-card') ||
            anchor.matches?.('.fa-suggestion-card')
          ) {
            return;
          }
          const href = getControlTargetHref(anchor);
          const social = resolveSocialPlatform(href);
          if (social) {
            return trackFrom('outbound_social_click', social, `${gId} | platform: ${social}`, {
              method: 'outbound_social',
            });
          }

          if (
            gId === 'lobby' &&
            findAncestor(anchor, (n) => /^explor[ae]-l(?:eagues|igas)$/.test(n.id))
          ) {
            const pn = '/' + stripQH(href).replace(/^(?:https?:\/\/[^/?#]+)?\/+/i, '');
            const lg = normalizeLeagueId(pn.match(LEAGUE_PATH_RE)?.[1]);
            const gs = !lg && resolveGuideSlug(pn);
            const rt = !lg && !gs ? classifyNonGameRoute(pn) : '';
            const exploreTarget =
              lg ||
              (gs
                ? { 'juegos-wordle-futbol': 'football-wordle-games', 'como-jugar': 'how-to-play' }[
                    gs
                  ] || gs
                : /^(?:leagues|trivia|answers)$/.test(rt)
                  ? rt
                  : '');
            if (exploreTarget) {
              return trackFrom('content_cta_click', exploreTarget, 'lobby_explore', {
                method: 'lobby_explore_grid',
                ...(lg ? { league_id: lg } : {}),
              });
            }
          }

          if (gId === 'answers') {
            const surface = getAnswersSurface();
            const m = href.match(ARCHIVE_HREF_RE);
            if (m) {
              const n = +m[3];
              return trackEvent('archive_replay_click', {
                game_id: m[1],
                extraDetails: `surface: ${surface}`,
                ...(m[2].toLowerCase() === 'd' ? { days_ago: n } : { puzzleNum: n }),
              });
            }
            const archiveTarget = resolveArchiveDateSlug(href);
            if (archiveTarget) {
              return trackFrom('content_cta_click', archiveTarget, surface, {
                method: 'archive_date_nav',
              });
            }
          }

          if (gId === 'leagues') {
            const gm = href.match(GAME_HREF_RE);
            const qm = gm && href.split('#')[0].match(/[?&]league=([a-z0-9-]+)/i);
            const cm = !qm && href.match(LEAGUE_PATH_RE);
            if (qm || cm?.[2]) {
              const ag = cm && dataAttr(anchor, 'game-id');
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
                return trackEvent('league_hub_game_click', {
                  from_game: 'leagues',
                  to_game: toGame,
                  league_id: lg,
                  useBeacon: true,
                  extraDetails: `surface: league_hub | league: ${lg}`,
                });
              }
            }
          }

          if (
            gId === 'marketing' &&
            (anchor.hasAttribute?.('download') || attr(anchor, 'download') != null)
          ) {
            const asset = stripQH(href).split('/').pop() || '';
            if (asset) {
              return trackFrom(
                'press_kit_download',
                asset,
                `marketing_press_kit | asset: ${asset}`,
                {
                  method: 'download',
                }
              );
            }
          }

          if (CONTENT_CTA_ROUTES.has(gId)) {
            const toGame =
              matchDailyGame(href) ||
              (LOBBY_HREF_RE.test(href) &&
              findAncestor(anchor, (n) => tagOf(n) === 'MAIN') &&
              !findAncestor(
                anchor,
                (n) => tagOf(n) === 'NAV' && /breadcrumb|ruta/i.test(attr(n, 'aria-label') || '')
              )
                ? 'lobby'
                : '');
            if (toGame) {
              return trackFrom(
                'content_cta_click',
                toGame,
                `${gId}_cta${toGame === 'lobby' ? ' | cta: lobby_hero' : ''}`,
                { to_game: toGame }
              );
            }
          }
        }

        if (!GAME_HREF_RE.test(getPathname())) return;

        const navControl = findClosestControl(target, HEADER_ARCHIVE_NAV_SELECTOR);
        if (!navControl || isHeaderArchiveControlInactive(navControl) || event?.__faArchiveTracked)
          return;
        if (isAObj(event)) event.__faArchiveTracked = true;

        const dir = /back|prev/.test(navControl.id) ? 'prev' : 'next';
        const daysAgo = resolveHeaderArchiveDaysAgo(navControl, dir);
        if (daysAgo <= 0) return;
        trackEvent('archive_replay_click', {
          game_id: gId,
          days_ago: daysAgo,
          extraDetails: `surface: header_nav | direction: ${dir}`,
        });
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
        if (gId === 'leagues' && dataAttr(d, 'quiz-crawlable') === 'true') {
          const lg = meta.league_id || normalizeLeagueId(getPathname().match(LEAGUE_PATH_RE)?.[1]);
          if (lg) {
            return trackEvent('spoiler_reveal', {
              from_game: 'leagues',
              league_id: lg,
              target: lg,
              method: 'details_toggle',
              extraDetails: `surface: league_quiz | league: ${lg}`,
            });
          }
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
            return trackEvent('spoiler_reveal', {
              from_game: gId,
              to_game: mode,
              target: mode,
              method: 'details_toggle',
              extraDetails: `surface: ${gId === 'answers' ? getAnswersSurface() : 'trivia_hub'}`,
            });
          }
        }
      },
      true
    );
  }

  function initLanguageSwitcher(containerId = 'lang-switcher') {
    initDelegatedAnalyticsTracking();
    if (typeof FootyI18n > 'u') return;
    const container = $id(containerId);
    if (container && !container.hasAttribute?.('data-preserve')) {
      const isEs = isSpanishLocale();
      const mkLink = (code, active, title) => {
        const up = code.toUpperCase();
        const label = active ? up : `<span lang="${code}">${up}</span>`;
        const cls = active
          ? 'bg-accent/20 text-accent font-bold shadow-sm'
          : 'text-on-surface-variant hover:text-white';
        return `<a href="${FootyI18n.getCounterpartUrl(code)}" onclick="FootyI18n.setLang('${code}')" data-target-lang="${code}" class="px-2 py-0.5 rounded transition-all ${cls}" title="${title}" hreflang="${code}">${label}</a>`;
      };
      container.innerHTML = `${mkLink('en', !isEs, FootyI18n.t('switch_to_en_title', 'Switch to English'))}<span class="text-white/20 text-[10px] select-none">|</span>${mkLink('es', isEs, FootyI18n.t('switch_to_es_title', 'Switch to Spanish'))}`;
      for (const link of container.querySelectorAll?.('a') || []) {
        link?.addEventListener?.('click', (event) => handleLanguageSwitcherClick(link, event));
      }
    }
  }

  // ── Module: src/footy-ui/js/outreach-referral.js ──
  // Cookieless outreach email referral landing counter (lazy-loaded on game pages)

  const OUTREACH_UTM_MEDIUMS = new Set([
    'outreach_email',
    'outreach_social_dm',
    'outreach_web_form',
  ]);
  const OUTREACH_PROD_HOST_RE = /^(?:www\.)?playmaker\.best$/;
  let hasTrackedOutreachReferral = false;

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
   * visitor lands on a production playmaker.best route with utm_medium=outreach_email
   * and has not yet made a cookie consent decision (FootyConsent.getConsent() === null).
   * Never sends when consent is 'denied' or 'granted', and never includes cookies or user IDs.
   */
  function trackOutreachReferralLanding() {
    if (hasTrackedOutreachReferral) return false;
    if (typeof FootyConsent === 'undefined' || FootyConsent.getConsent() !== null) return false;
    if (!FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) return false;
    if (typeof window === 'undefined' || !window.location || typeof fetch !== 'function') {
      return false;
    }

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
    if (!OUTREACH_UTM_MEDIUMS.has(utmMedium)) return false;

    const utmSource = normalizeOutreachSlug(params.get('utm_source'));
    if (!utmSource) return false;

    const utmCampaign = normalizeOutreachSlug(params.get('utm_campaign'));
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

    hasTrackedOutreachReferral = true;

    fetch(FEEDBACK_WEBHOOK_URL, {
      method: 'POST',
      mode: 'no-cors',
      credentials: 'omit',
      keepalive: true,
      headers: {
        'Content-Type': 'text/plain;charset=UTF-8',
      },
      body: JSON.stringify(payload),
    }).catch((err) => {
      console.error('Outreach referral:', err);
    });

    return true;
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

  const getEmptySupportMessage = (isEs) =>
    isEs
      ? 'Por favor escribe tu mensaje antes de enviar.'
      : 'Please enter your message before submitting.';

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

    // Reuse pre-mounted feedback trigger if present, otherwise create it
    let trigger = $id('fa-feedback-btn');
    if (!trigger) {
      trigger = $el('button');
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
      `<form id="fa-feedback-form" class="space-y-4 text-left" novalidate>` +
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
      emptyMsg: getEmptySupportMessage(isEs),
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
    const openFeedbackModal = (prefillOrTrigger) => {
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
      trackEvent('feedback_open', {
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
          showFeedbackError(getFeedbackPreviewNotice(isEs), true);
          return;
        }

        showFeedbackError('', false);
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
        showFeedbackError(
          isEs
            ? 'No se pudieron enviar tus comentarios. Conservamos tu mensaje — intenta de nuevo.'
            : 'Could not send feedback. Your message was preserved — please try again.',
          false
        );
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

    const isEs = isSpanishLocale();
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
      emptyMsg: getEmptySupportMessage(isEs),
      showError: (msg) => showStatus(msg, true),
      hideError: hideStatus,
    });

    const submitLabelEl = submitBtn?.querySelector?.('span:not([aria-hidden="true"])') || submitBtn;
    const defaultSubmitLabel =
      submitLabelEl?.textContent || (isEs ? 'Enviar Mensaje' : 'Send Message');
    const submittingLabel = _tKey(
      'feedback_submitting_btn',
      isEs ? 'ENVIANDO...' : 'SUBMITTING...'
    );
    const previewNotice = getFeedbackPreviewNotice(isEs);

    const successMsg = isEs
      ? '¡Mensaje recibido! Gracias por contactar con Playmaker.'
      : 'Message received! Thank you for contacting Playmaker.';
    const errorMsg = isEs
      ? 'No pudimos enviar tu mensaje ahora. Inténtalo de nuevo en unos instantes.'
      : 'Could not send your message right now. Please try again shortly.';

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

    const isEs = isSpanishLocale();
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
    const isBackInTime = /^(?:1|true)$/.test(gp('backInTime'));

    selectIfValid(gameEl, qGame);
    if (qPuzzle && puzzleEl && /^\d+$/.test(qPuzzle)) puzzleEl.value = qPuzzle;
    if (qGuess && guessEl) guessEl.value = qGuess;
    selectIfValid(categoryEl, gp('category'));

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
        const label = gameEl.options?.[gameEl.selectedIndex]?.textContent || gid;
        const parts = [label];
        if (pnum) parts.push(`Puzzle #${pnum}`);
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
      emptyMsg: getEmptySupportMessage(isEs),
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
    _AI = 'appinstalled';
  let _pwaPrompt = null,
    _pwaWin = null,
    _pwaLoad = null,
    _pwaTimer = null;

  const _pwaIneligible = () => {
    if (getDisplayMode() === 'standalone') return true;
    try {
      return Date.now() - +localStorage.getItem('playmaker_pwa_dismissed') < 6048e5;
    } catch (_) {
      return false;
    }
  };
  const _pwaCall = (fn) =>
    !_pwaIneligible() &&
    _pwaLoad?.().then(
      (m) => m[fn](true),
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
    _pwaPrompt = _pwaTimer = null;
  };

  const _onPwaPrompt = (e) => {
    e.preventDefault();
    _pwaPrompt = e;
    _pwaCall('initPWAInstall');
  };

  const _onPwaInstalled = () => {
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
    _pwaWin = _pwaLoad = null;
  };

  function ensurePwaPromptBuffer() {
    if (typeof window === 'undefined' || !window.addEventListener || _pwaWin === window) return;
    _detachPwaBoot();
    if (!window.__faPwaBuffer) (_pwaWin = window).addEventListener(_BIP, _onPwaPrompt);
  }

  function initPwaBoot(loadPwa) {
    if (typeof window === 'undefined' || (_pwaWin === window && _pwaLoad)) return;
    if (_pwaWin !== window) _detachPwaBoot();
    _pwaLoad = loadPwa;

    const buf = window.__faPwaBuffer;
    const installed = buf?.installed;
    if (buf) {
      _pwaOff(window, buf.onPrompt, buf.onInstalled);
      _pwaPrompt = buf.prompt || _pwaPrompt;
      delete window.__faPwaBuffer;
    }

    if (_pwaWin !== window) (_pwaWin = window).addEventListener?.(_BIP, _onPwaPrompt);
    window.addEventListener?.(_AI, _onPwaInstalled);

    if (installed) return _onPwaInstalled();
    if (_pwaPrompt) return _pwaCall('initPWAInstall');
    const [u, ios] = _pwaEnv();
    if (loadPwa && ios && !/crios|fxios/.test(u) && !_pwaIneligible()) {
      _pwaTimer = setTimeout(() => _pwaCall('renderPWABanner'), 2500);
    }
  }

  function consumeBufferedInstallPrompt() {
    const p = _pwaPrompt;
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
  let pendingBannerCleanup = null;

  const DEFERRED_CSS_FALLBACK_MS = 1500;

  function cancelPendingBannerRender() {
    if (pendingBannerCleanup) {
      const cleanup = pendingBannerCleanup;
      pendingBannerCleanup = null;
      cleanup();
    }
  }

  function getPendingDeferredStylesheet() {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function') {
      return null;
    }
    const link = document.querySelector(
      'link[rel="stylesheet"][href*="footy-ui-deferred.min.css"]'
    );
    if (!link) return null;
    const media = String(link.media || link.getAttribute?.('media') || '').toLowerCase();
    return media === 'print' ? link : null;
  }

  function isAppInstalled() {
    return getDisplayMode() === 'standalone';
  }

  const getUA = () =>
    typeof navigator !== 'undefined' ? (navigator.userAgent || '').toLowerCase() : '';
  const isIOSFamily = (ua) =>
    /iphone|ipad|ipod/.test(ua) || (/macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);

  function isIOSDevice() {
    const ua = getUA();
    return isIOSFamily(ua) && !ua.includes('crios') && !ua.includes('fxios');
  }

  function getPWAPlatform() {
    const ua = getUA();
    return isIOSFamily(ua) ? 'ios' : ua.includes('android') ? 'android' : 'desktop';
  }

  function pwaMeta(m) {
    return {
      platform: getPWAPlatform(),
      install_method:
        m ||
        (deferredInstallPrompt ? 'native_prompt' : isIOSDevice() ? 'ios_sheet' : 'fallback_toast'),
    };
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
    cancelPendingBannerRender();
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
    try {
      localStorage.setItem(PWA_DISMISSED_KEY, String(Date.now()));
    } catch (e) {}
    removePWABanner();
  }

  function dismissPWAPrompt(installMethod) {
    applyPWACooldown();
    trackEvent('pwa_prompt_dismissed', pwaMeta(installMethod));
  }

  function showIOSInstallSheet() {
    if ($id('fa-pwa-ios-modal')) return;
    const shareIconHtml = faIconSvg(ICON_IOS_SHARE, 16, 'fa-pwa-ios-ico-inline');
    const overlay = $el('div');
    overlay.id = 'fa-pwa-ios-modal';
    overlay.className = 'fa-pwa-ios-modal-overlay';
    overlay.innerHTML =
      `<div class="fa-pwa-ios-sheet"><div class="fa-pwa-ios-head">` +
      `<div class="fa-pwa-ios-brand">${faIconSvg(ICON_INSTALL_MOBILE, 24, 'fa-pwa-ios-ico')}` +
      `<h3 id="fa-pwa-ios-title" class="fa-pwa-ios-title">${uiT('pwa_ios_title', 'Install Playmaker')}</h3></div>` +
      `<button id="fa-pwa-ios-close" type="button" class="fa-pwa-btn-close" aria-label="${uiT('pwa_close_label', 'Close')}">${faIconSvg(ICON_CLOSE, 18)}</button></div>` +
      `<p class="fa-pwa-ios-desc">${uiT('pwa_ios_desc', '')}</p>` +
      `<div class="fa-pwa-ios-step"><span class="fa-pwa-ios-step-num">1</span><span>${uiT('pwa_ios_step1_pre', '')} <strong>${uiT('pwa_ios_step1_share', 'Share')}</strong> ${uiT('pwa_ios_step1_post', { icon: shareIconHtml }, shareIconHtml)}</span></div>` +
      `<div class="fa-pwa-ios-step"><span class="fa-pwa-ios-step-num">2</span><span>${uiT('pwa_ios_step2_pre', '')} <strong>${uiT('pwa_ios_step2_add', '')}</strong> ${faIconSvg(ICON_ADD_BOX, 16, 'fa-pwa-ios-ico-inline')}</span></div>` +
      `<button id="fa-pwa-ios-done" type="button" class="fa-pwa-btn-install fa-pwa-ios-done">${uiT('pwa_ios_done', 'Got It!')}</button></div>`;
    document.body.appendChild(overlay);
    const iosMeta = pwaMeta('ios_sheet');
    trackEvent('pwa_ios_sheet_shown', iosMeta);

    const q = (id) => overlay.querySelector(`#${id}`) || $id(id);
    let sheetClosed = false;
    const closeSheet = (completed = false) => {
      if (sheetClosed) return;
      sheetClosed = true;
      FootyDialog.close(overlay);
      overlay.remove();
      if (completed) {
        applyPWACooldown();
        trackEvent('pwa_ios_guide_completed', iosMeta);
      } else {
        dismissPWAPrompt('ios_sheet');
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

  function mountPWABanner() {
    if (isAppInstalled() || isPWADismissedRecently() || $id('fa-pwa-banner-wrap')) {
      return;
    }
    const wrap = $el('div');
    wrap.id = 'fa-pwa-banner-wrap';
    wrap.className = 'fa-pwa-banner-wrap';
    const iconPath = '/assets/favicon-192.png';
    wrap.innerHTML =
      `<div class="fa-pwa-banner"><img src="${iconPath}" alt="${uiT('pwa_icon_alt', 'Playmaker Icon')}" class="fa-pwa-icon" />` +
      `<div class="fa-pwa-content"><div class="fa-pwa-title">Playmaker <span class="fa-pwa-badge">${uiT('pwa_badge_app', 'App')}</span></div>` +
      `<div class="fa-pwa-desc">${uiT('pwa_banner_desc', '')}</div></div>` +
      `<div class="fa-pwa-actions"><button id="fa-pwa-btn-install" class="fa-pwa-btn-install" aria-label="${uiT('pwa_install_label', 'Install App')}">${faIconSvg(_PWA_ICON_DOWNLOAD, 16)} ${uiT('pwa_install_btn', 'Install')}</button>` +
      `<button id="fa-pwa-btn-close" class="fa-pwa-btn-close" aria-label="${uiT('pwa_dismiss_label', 'Dismiss banner')}">${faIconSvg(ICON_CLOSE, 18)}</button></div></div>`;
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
          promptEvent.prompt();
          const { outcome } = await promptEvent.userChoice;
          trackEvent('pwa_prompt_outcome', { ...meta, outcome });
          if (outcome === 'accepted') {
            removePWABanner();
          } else {
            applyPWACooldown();
          }
        } finally {
          prompting = false;
        }
      } else if (isIOSDevice()) {
        showIOSInstallSheet();
      } else {
        toast(uiT('pwa_fallback_guidance', ''));
        dismissPWAPrompt('fallback_toast');
      }
    });
    closeBtn?.addEventListener('click', () => dismissPWAPrompt());
  }

  function renderPWABanner() {
    if (isAppInstalled() || isPWADismissedRecently() || $id('fa-pwa-banner-wrap')) {
      return;
    }
    const deferredLink = getPendingDeferredStylesheet();
    if (!deferredLink) {
      mountPWABanner();
      return;
    }
    if (pendingBannerCleanup) return;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      cancelPendingBannerRender();
      mountPWABanner();
    };
    const timerId = setTimeout(finish, DEFERRED_CSS_FALLBACK_MS);
    deferredLink.addEventListener?.('load', finish, { once: true });
    pendingBannerCleanup = () => {
      settled = true;
      if (typeof clearTimeout === 'function') clearTimeout(timerId);
      deferredLink.removeEventListener?.('load', finish);
    };
  }

  function initPWAInstall(skipSwReg) {
    if (typeof window === 'undefined') return;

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
      renderPWABanner();
    };

    const handleAppInstalled = () => {
      deferredInstallPrompt = null;
      trackEvent('pwa_installed_success', pwaMeta(lastInstallMethod || 'native_prompt'));
      removePWABanner();
    };

    // Detach and drain synchronous <head> event buffer shim if present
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

    // Detach and drain module-level shell/index prompt buffer if present
    if (typeof consumeBufferedInstallPrompt === 'function') {
      const modPrompt = consumeBufferedInstallPrompt();
      if (!bufferedInstalled && !bufferedPrompt && modPrompt) {
        bufferedPrompt = modPrompt;
      }
    }

    if (listenersWin !== window) {
      listenersWin = window;
      window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.addEventListener('appinstalled', handleAppInstalled);
    }

    if (bufferedInstalled) {
      handleAppInstalled();
      return;
    }

    if (bufferedPrompt) {
      deferredInstallPrompt = bufferedPrompt;
      renderPWABanner();
    } else if (isIOSDevice() && !isAppInstalled() && !isPWADismissedRecently()) {
      // Delay slightly so it does not interfere with initial page rendering
      setTimeout(renderPWABanner, 2500);
    }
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
      'tiles',
      mkClue('5 SIGNINGS|5 FICHAJES', '#1 €12M', '#2 €35M', '#5 €60M'),
      [mkB('Guess club (5)', 'Adivina club (5)'), mkB('Cheapest first', 'Menor coste'), mkVar(3)],
    ],
    [
      'passport_fc',
      5,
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
      'rows',
      mkTop(rm, '€35M', '€60M'),
      [mkB('Top 10 signings', 'Top 10 fichajes'), tapH('rows', 'filas'), v5],
    ],
    [
      'top_scorers',
      6,
      'rows',
      mkTop('LALIGA', '30', '18'),
      [mkB('Top 10 scorers', 'Top 10 goles'), tapH('rows', 'filas'), mkVar(6)],
    ],
    [
      'transfer_destination',
      5,
      'chain',
      { h: 'CAREER|CARRERA', n: [[rm], [fcb, 'h'], ['?']], ar: '←' },
      [mkB('Trace clubs back', 'Retrocede clubes'), mkB('Year hints', 'Pistas de año'), v5],
    ],
    [
      'player_chain',
      5,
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
      'chain',
      {
        h: 'EASIEST → HARDEST|MÁS FÁCIL → MÁS DIFÍCIL',
        n: [['#1 ✓', 'h'], ['#2 ?', 'a'], ['#10']],
        ar: '→',
      },
      [
        mkB('10 teammates', '10 compañeros'),
        tapH('Hint', 'Pista'),
        mkB('Unlimited guesses or skip', 'Intentos ilimitados o salta'),
      ],
      r10,
    ],
    [
      'more_or_less',
      5,
      'chain',
      { h: r10, n: [['A · 258', 'h'], ['B · ?', 'a'], ['C']], ar: '→' },
      [
        mkB('More or Less', 'Más o Menos'),
        mkB('Challenger slides left', 'Retador pasa a base'),
        l5,
      ],
    ],
  ].forEach(([id, initialLives, kind, ex, rulesBi, lbl]) => {
    ONBOARDING_REGISTRY[id] = {
      initialLives,
      hasVar: isVarSupportedGame(id),
      example: { kind, ...ex },
      rules: { en: rulesBi.map((r) => biPick(r, 0)), es: rulesBi.map((r) => biPick(r, 1)) },
      ...(lbl ? { livesLabel: biPick(lbl, 0), livesLabelEs: biPick(lbl, 1) } : {}),
    };
  });

  function resolveOnboardingGameId() {
    for (const v of [
      typeof document !== 'undefined' &&
        $id('fa-game-suggestions')?.getAttribute?.('data-current-game'),
      typeof document !== 'undefined' &&
        (document.body?.getAttribute?.('data-league-mode') || document.body?.dataset?.leagueMode),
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
    const livesBadge =
      cfg.initialLives > 0 || cfg.livesLabel
        ? badge(
            cfg.initialLives > 0 ? 'favorite' : 'timelapse',
            'htp-a',
            cfg.livesLabel
              ? (es && cfg.livesLabelEs) || cfg.livesLabel
              : `${cfg.initialLives} ${es ? 'VIDAS' : 'LIVES'}`
          )
        : '';
    const varBadge = cfg.hasVar
      ? badge('live_tv', 'htp-g', es ? 'APELACIÓN VAR ACTIVA' : 'VAR APPEALS ON')
      : '';
    const badges =
      livesBadge || varBadge ? `<div class="htp-w">${livesBadge}${varBadge}</div>` : '';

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

  function _initHowToPlay(opts) {
    const shouldOpen = Boolean(opts?.open);
    const triggerElArg = opts?.triggerEl;
    const htpBtn = $id('how-to-play-btn');
    const htpModal = $id('how-to-play-modal');
    if (!htpModal) return;
    if (htpModal.dataset?.htp) {
      if (shouldOpen) {
        htpModal._faOpen?.(false, triggerElArg);
      } else {
        htpModal._faScheduleAutoOpen?.();
      }
      return;
    }
    if (htpModal.dataset) htpModal.dataset.htp = '1';

    const gameId = resolveOnboardingGameId();
    if (gameId) hydrateHowToPlayModal(htpModal, gameId);

    let openedAt = 0;
    let openedAuto = false;
    let interacted = false;
    let scheduled = false;

    const closeModal = (method = 'close_button') => {
      interacted = true;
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
    const openModal = (isAuto, triggerEl) => {
      interacted = true;
      openedAt = Date.now();
      openedAuto = Boolean(isAuto);
      htpModal.classList.remove('hidden');
      FootyDialog.open(htpModal, {
        triggerEl: isAuto ? null : triggerEl || $id('how-to-play-btn'),
        onRequestClose: () => closeModal('escape'),
      });
      trackEvent(
        `how_to_play_${isAuto ? 'auto_' : ''}open`,
        isAuto && gameId ? { gameId } : undefined
      );
    };

    htpModal._faOpen = openModal;
    if (!runtimeState.delegatedTriggers) {
      htpBtn?.addEventListener('click', () => openModal(false));
    }
    $id('close-how-to-play-btn')?.addEventListener('click', () => closeModal('close_button'));
    $id('close-how-to-play-btn2')?.addEventListener('click', () => closeModal('cta_button'));
    htpModal.addEventListener('click', (e) => {
      if (e.target === htpModal) closeModal('backdrop');
    });

    const isPassAndPlayLaunch = () => {
      try {
        return /[?&]mode=pass-and-play(?:&|$)/.test(window.location?.search || '');
      } catch (_) {
        return false;
      }
    };
    const canAuto = () =>
      !interacted &&
      !isPendingLeagueLoad(gameId) &&
      !isPassAndPlayLaunch() &&
      !FootyDialog.isOpen() &&
      htpModal.classList.contains('hidden') &&
      shouldAutoOpenHowToPlay(gameId);
    const scheduleAutoOpen = () => {
      if (scheduled || !canAuto() || !window.requestAnimationFrame) return;
      scheduled = true;
      window.requestAnimationFrame(() => canAuto() && openModal(true));
    };
    htpModal._faScheduleAutoOpen = scheduleAutoOpen;
    if (shouldOpen) {
      openModal(false, triggerElArg);
    } else {
      scheduleAutoOpen();
    }
  }

  // Auto-init on DOM ready
  function initHowToPlay() {
    _initHowToPlay();
  }

  function openHowToPlay(triggerEl) {
    _initHowToPlay({ open: true, triggerEl });
  }

  // ── Module: src/footy-ui/js/daily-progress.js ──
  // Shared Daily Progress, UTC Midnight Countdown, and Game Suggestions

  function getActiveLeagueContext() {
    const lm = typeof window !== 'undefined' && window.FootyLeagueMode;
    const slug = lm?.active?.slug;
    if (!slug) return null;
    const modes = lm.LEAGUE_MODES?.[slug];
    return { slug, hubUrl: lm.active.hubUrl || '', modes: Array.isArray(modes) ? modes : null };
  }

  function cmpNewOrder(a, b) {
    if (a.isNew !== b.isNew) return a.isNew ? -1 : 1;
    if (a.isNew && a.rank === b.rank && a.puzzleNum !== b.puzzleNum) {
      return a.puzzleNum - b.puzzleNum;
    }
    return a.originalIndex - b.originalIndex;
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
      return Math.max(
        0,
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) - now.getTime()
      );
    }

    function formatUtcCountdown(nowInput) {
      const s = Math.max(0, Math.floor(getMsUntilUtcMidnight(nowInput) / 1000));
      const p = (n) => String(n).padStart(2, '0');
      return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
    }

    function startUtcCountdown(onTick, intervalMs = 1000, onRollover = null) {
      let resolvedInterval = 1000;
      let rolloverCb = null;
      if (typeof intervalMs === 'function') {
        rolloverCb = intervalMs;
      } else if (intervalMs && typeof intervalMs === 'object') {
        if (typeof intervalMs.intervalMs === 'number') resolvedInterval = intervalMs.intervalMs;
        if (typeof intervalMs.onRollover === 'function') rolloverCb = intervalMs.onRollover;
      } else {
        if (typeof intervalMs === 'number') resolvedInterval = intervalMs;
        if (typeof onRollover === 'function') rolloverCb = onRollover;
      }

      let lastDateStr = new Date().toISOString().slice(0, 10);
      onTick?.(formatUtcCountdown());
      if (typeof setInterval !== 'function') return () => {};
      const timerId = setInterval(() => {
        const now = new Date();
        const currentDateStr = now.toISOString().slice(0, 10);
        onTick?.(formatUtcCountdown(now));
        if (currentDateStr !== lastDateStr) {
          const prevDateStr = lastDateStr;
          lastDateStr = currentDateStr;
          rolloverCb?.(currentDateStr, prevDateStr);
        }
      }, resolvedInterval);
      timerId?.unref?.();
      return () => {
        if (typeof clearInterval === 'function') clearInterval(timerId);
      };
    }

    const resolveLocale = (opts = {}) => {
      const l = opts.lang || opts.locale;
      return l === 'es' || l === 'en' ? l : isSpanishLocale() ? 'es' : 'en';
    };

    function inferContext(opts = {}) {
      if (opts.context === 'hub' || opts.context === 'game') return opts.context;
      const p = typeof window !== 'undefined' ? String(window.location?.pathname || '') : '';
      return p.includes('/games/')
        ? 'game'
        : /^\/(?:index\.html|es(?:\/(?:index\.html)?)?)?$/.test(p)
          ? 'hub'
          : 'root';
    }

    function extractGameFile(g) {
      if (!g) return '';
      const raw = typeof g === 'string' ? g : g.file || g.link || (g.id ? `${g.id}.html` : '');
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
        const path = (typeof window !== 'undefined' && window.location?.pathname) || '';
        return `${/^\/(?:es\/ligas|leagues)\//i.test(path) ? `${lang === 'es' ? '/es' : ''}/games/` : ''}${file}${suffix}`;
      }
      if (context === 'hub') return `games/${file}${suffix}`;
      return `${lang === 'es' ? '/es' : '..'}/games/${file}${suffix}`;
    }

    function resolveHubUrl(opts = {}) {
      const lang = resolveLocale(opts);
      if (inferContext(opts) === 'game') {
        return getActiveLeagueContext()?.hubUrl || (lang === 'es' ? '../../es/' : '/');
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
        if (statusByGameId?.get && statusByGameId.has(game.id)) {
          todayStatus = statusByGameId.get(game.id);
        } else if (statusByGameId && Object.hasOwn(statusByGameId, game.id)) {
          todayStatus = statusByGameId[game.id];
        } else {
          try {
            todayStatus = new FootyStorage(
              game.id,
              leagueCtx ? undefined : { dailyOnly: true }
            ).getTodayStatus();
          } catch (_) {}
        }
        const status = todayStatus?.status || 'unplayed';
        return {
          id: game.id,
          title: getLocalizedGameTitle(game, lang),
          icon: game.icon || 'sports_soccer',
          color: game.color || game.accentHex || '#39ff14',
          file: extractGameFile(game),
          url: resolveGameUrl(game, { lang, context, league: leagueCtx?.slug || '' }),
          status,
          todayStatus,
          isCompleted: COMPLETED_STATUSES.has(status),
          isNew: isNewGame(game),
          puzzleNum: getGamePuzzleNum(game),
          originalIndex,
        };
      });

      const total = enriched.length;
      const completed = enriched.filter((g) => g.isCompleted).length;
      const remaining = Math.max(0, total - completed);
      const candidates = enriched
        .filter((g) => !g.isCompleted && g.id !== excludeGameId)
        .map((g) => ({ ...g, rank: NEXT_PRIORITY[g.status] || 1 }))
        .sort((a, b) => (a.isNew === b.isNew && a.rank - b.rank) || cmpNewOrder(a, b));

      return {
        completed,
        total,
        remaining,
        percent: total > 0 ? Math.round((completed / total) * 100) : 0,
        allCompleted: total > 0 && remaining === 0,
        nextGame: candidates[0] || null,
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
      resolveGameUrl,
      resolveHubUrl,
    };
  })();

  function initGameSuggestions(opts = {}) {
    const container = $id(opts.containerId || 'fa-game-suggestions');
    if (!container) return;

    const currentGame =
      opts.currentGame ||
      container.getAttribute?.('data-current-game') ||
      (typeof window !== 'undefined' ? window.GAME_ID : '') ||
      '';
    const lang = isSpanishLocale() ? 'es' : 'en';
    const snap = FootyDailyProgress.getSnapshot({ context: 'game', lang });
    const homeUrl = FootyDailyProgress.resolveHubUrl({ context: 'game', lang });
    const sectionTitle = uiT('more_daily_challenges', 'MORE DAILY CHALLENGES');
    const backText = uiT('back_to_playmaker', '← Back to Playmaker');
    const newText = uiT('badge_new', 'NEW ✨');
    const statusBadges = {
      won: ['solved', uiT('badge_solved', 'SOLVED ✅')],
      partial: ['partial', uiT('badge_partial', 'PARTIAL ⚡')],
      loss: ['failed', uiT('badge_failed', 'MISSED ❌')],
      in_progress: ['inprogress', uiT('badge_in_progress', 'IN PROGRESS ⏳')],
    };
    const STATUS_PRIORITY = { unplayed: 1, in_progress: 2, won: 3, partial: 4, loss: 5 };

    const otherGames = snap.games
      .filter((g) => g.id !== currentGame)
      .map((g) => ({
        ...GAMES_REGISTRY.find((r) => r.id === g.id),
        ...g,
        rank: STATUS_PRIORITY[g.status] || 1,
      }))
      .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : cmpNewOrder(a, b)));

    const cardsHtml = otherGames
      .map((game) => {
        const gameTitle = uiT(game.nameKey, game.defaultName);
        const gameTagline = uiT(game.taglineKey, game.defaultTagline);
        const sb = statusBadges[game.status];
        const statusBadge = sb ? `<span class="fa-suggestion-badge-${sb[0]}">${sb[1]}</span>` : '';
        const newBadge = game.isNew
          ? `<span class="fa-suggestion-badge-new fa-new-game-tag">${newText}</span>`
          : '';
        return (
          `<a href="${game.url}" class="fa-suggestion-card" data-game-id="${game.id}" data-status="${game.status}" data-is-new="${!!game.isNew}">` +
          `<div class="fa-suggestion-icon-wrap" style="color: ${game.color}"><span class="material-symbols-outlined fa-suggestion-icon" aria-hidden="true">${game.icon}</span></div>` +
          `<div class="fa-suggestion-content"><div class="fa-suggestion-title-row"><span class="fa-suggestion-title" style="color: ${game.color}">${gameTitle}</span>` +
          `<div class="fa-suggestion-badges">${newBadge}${statusBadge}</div></div><p class="fa-suggestion-tagline">${gameTagline}</p></div></a>`
        );
      })
      .join('');

    const leaguesStripHtml = container.querySelector?.('.fa-suggestions-leagues')?.outerHTML || '';

    container.innerHTML =
      `<section class="fa-suggestions-wrapper"><div class="fa-suggestions-header"><span class="material-symbols-outlined text-sm text-accent" aria-hidden="true">grid_view</span><h3>${sectionTitle}</h3></div>` +
      `<div class="fa-suggestions-grid">${cardsHtml}</div>${leaguesStripHtml}<div class="fa-suggestions-back mt-4 text-center"><a href="${homeUrl}" class="inline-flex items-center justify-center min-w-[24px] min-h-[28px] py-1 px-1.5">${backText}</a></div></section>`;

    container.querySelectorAll('.fa-suggestion-card').forEach((card, index) => {
      card.addEventListener('click', () => {
        trackEvent('game_suggestion_click', {
          from_game: currentGame,
          to_game: card.getAttribute('data-game-id'),
          target_status: card.getAttribute('data-status') || 'unplayed',
          sort_rank: index + 1,
          locale: lang,
        });
      });
    });
  }

  const autoInitSuggestions = () => initGameSuggestions();

  // ── Module: src/footy-ui/js/leaderboard.js ──
  // Global & Private Friend League Daily/Weekly Arcade Leaderboard (zero sign-up via fa_oc_participant_id)

  const DAILY_LEADERBOARD_PARTICIPANT_KEY = 'fa_oc_participant_id';
  const DAILY_LEADERBOARD_NICKNAME_KEY = 'fa_daily_lb_nickname';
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
  };

  const DAILY_LEADERBOARD_GAME_MAX_SCORES = {
    top_transfers: 10,
    transfer_destination: 10,
    top_scorers: 10,
    club_connect: 5,
    player_chain: 8,
    played_with: 5,
    passport_fc: 6,
    this_and_that: 12,
    anyone_but: 60,
    linem_up: 11,
    teammates: 10,
    more_or_less: 10,
  };

  const _state = {
    period: 'daily',
    scope: 'global',
    snapshots: {},
    loading: {},
    errors: {},
    lobbyBound: false,
    modalSearch: '',
    modalView: 'standings', // 'standings' | 'manage' | 'deep-link-join'
    pendingInviteCode: '',
    pendingInviteMeta: null,
    pendingInviteError: null,
    confirmLeaveCode: '',
    inviteFeedback: '',
    lastLang: null,
    lobbyOpts: null,
    searchTimer: null,
    searchTracked: false,
  };

  const SEARCH_DEBOUNCE_MS = 400;

  function _scopeKey(scope, period) {
    return `${scope || 'global'}:${period === 'weekly' ? 'weekly' : 'daily'}`;
  }

  function _clearSearchTimer() {
    if (_state.searchTimer !== null) {
      if (typeof clearTimeout === 'function') clearTimeout(_state.searchTimer);
      _state.searchTimer = null;
    }
  }

  function _classifyLeaderboardError(res) {
    if (!res) return 'network_error';
    if (res.status === 'rate_limited') return 'rate_limited';
    if (
      res.code === 'invalid_nickname' ||
      res.code === 'http_error' ||
      res.code === 'invalid_payload' ||
      res.code === 'fetch_unavailable' ||
      res.code === 'network_error'
    ) {
      return res.code;
    }
    const msg = String(res.message || '');
    if (/^HTTP\s+\d+/.test(msg)) return 'http_error';
    if (msg === 'Invalid response') return 'invalid_payload';
    if (msg === 'Fetch unavailable') return 'fetch_unavailable';
    if (msg === 'Network error') return 'network_error';
    return res.status === 'error' ? 'server_error' : 'network_error';
  }

  function _getLang(explicitLang) {
    if (explicitLang === 'es' || explicitLang === 'en') return explicitLang;
    if (_state.lastLang === 'es' || _state.lastLang === 'en') return _state.lastLang;
    return isSpanishLocale() ? 'es' : 'en';
  }

  function _t(key, fallbackEn, fallbackEs, vars, lang) {
    const resolvedLang = _getLang(lang);
    const isEs = resolvedLang === 'es';
    const fallback = isEs ? fallbackEs : fallbackEn;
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

  function _fmtNum(n, lang) {
    const num = Number(n) || 0;
    try {
      return num.toLocaleString(_getLang(lang) === 'es' ? 'es-ES' : 'en-US');
    } catch (_) {
      return String(num);
    }
  }

  let _lbScorecardPromise = null;

  function _resolveLbScorecardImageUrl() {
    if (typeof window !== 'undefined' && window.location?.pathname) {
      const p = String(window.location.pathname);
      if (p.startsWith('/es/')) return '../games/footy-scorecard-image.min.js';
    }
    return '/games/footy-scorecard-image.min.js';
  }

  function _loadLbScorecardImage(customLoader) {
    if (typeof customLoader === 'function') return Promise.resolve(customLoader());
    if (typeof globalThis !== 'undefined' && globalThis.FootyScorecardImage) {
      return Promise.resolve(globalThis.FootyScorecardImage);
    }
    const url = _resolveLbScorecardImageUrl();
    return (_lbScorecardPromise ??= import(url).catch((err) => {
      _lbScorecardPromise = null;
      throw err;
    }));
  }

  async function _copyTextFallback(text, navObj) {
    const nav = navObj || (typeof navigator !== 'undefined' ? navigator : null);
    try {
      if (nav?.clipboard?.writeText) {
        await nav.clipboard.writeText(text);
        return true;
      }
    } catch (_) {}
    try {
      if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute?.('readonly', '');
        if (ta.style) {
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
        }
        document.body?.appendChild?.(ta);
        ta.select?.();
        const ok = Boolean(document.execCommand?.('copy'));
        ta.remove?.();
        return ok;
      }
    } catch (_) {}
    return false;
  }

  function buildGlobalLeaderboardUrl(lang, utmSource = 'share', period = 'daily') {
    const resolvedLang = _getLang(lang);
    const safePeriod = period === 'weekly' ? 'weekly' : 'daily';
    const safeSource = String(utmSource || 'share')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    const base = resolvedLang === 'es' ? 'https://playmaker.best/es/' : 'https://playmaker.best/';
    const campaign =
      safeSource === 'invite' ? 'global_leaderboard_invite' : `global_leaderboard_${safePeriod}`;
    return `${base}?utm_source=${encodeURIComponent(safeSource || 'share')}&utm_medium=social_share&utm_campaign=${encodeURIComponent(campaign)}#fa-daily-leaderboard-section`;
  }

  function buildGlobalLeaderboardShareText(snapshot, opts = {}) {
    const lang = _getLang(opts.lang);
    const isEs = lang === 'es';
    const period = opts.period === 'weekly' || snapshot?.period === 'weekly' ? 'weekly' : 'daily';
    const isWeekly = period === 'weekly';
    const maxGames = snapshot?.maxGames || (isWeekly ? 84 : 12);
    const me = opts.me || snapshot?.me;
    const utmSource = opts.utmSource || 'share';
    const url = opts.url || buildGlobalLeaderboardUrl(lang, utmSource, period);

    if (!me) {
      return buildGlobalLeaderboardInviteText({ lang, period, url });
    }

    const pts = _fmtNum(me.totalPoints, lang);
    const games = `${me.gamesCompleted}/${maxGames}`;
    const periodLabel = isWeekly
      ? isEs
        ? 'Clasificación Semanal'
        : 'Weekly Leaderboard'
      : isEs
        ? 'Clasificación Diaria'
        : 'Daily Leaderboard';
    const headline = isEs ? `🏆 Playmaker · ${periodLabel}` : `🏆 Playmaker · ${periodLabel}`;
    const statsLine = isEs
      ? `Puesto #${me.rank} · ${pts} pts (${games} juegos)`
      : `Ranked #${me.rank} · ${pts} pts (${games} games)`;
    const ctaLine = isEs ? '¿Puedes superar mi puesto global?' : 'Can you beat my global rank?';
    return `${headline}\n${statsLine}\n${ctaLine}\n🔗 ${url}`;
  }

  function buildGlobalLeaderboardInviteText(opts = {}) {
    const lang = _getLang(opts.lang);
    const isEs = lang === 'es';
    const period = opts.period === 'weekly' ? 'weekly' : 'daily';
    const url = opts.url || buildGlobalLeaderboardUrl(lang, 'invite', period);
    return isEs
      ? `⚽ ¡Compite conmigo en los 12 juegos diarios de fútbol de Playmaker y sube a la Clasificación Global!\n🔗 ${url}`
      : `⚽ Play all 12 daily football trivia games on Playmaker and climb the Global Leaderboard!\n🔗 ${url}`;
  }

  function buildGlobalLeaderboardScorecardPayload(snapshot, opts = {}) {
    const lang = _getLang(opts.lang);
    const period = opts.period === 'weekly' || snapshot?.period === 'weekly' ? 'weekly' : 'daily';
    const isWeekly = period === 'weekly';
    const maxGames = snapshot?.maxGames || (isWeekly ? 84 : 12);
    const entries = Array.isArray(snapshot?.entries) ? snapshot.entries.slice(0, 5) : [];
    const me = opts.me || snapshot?.me || null;
    const utcDate = snapshot?.utcDate || opts.utcDate || todayStr();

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
      lang,
      displayPrefs: opts.displayPrefs || getDisplayPrefs(),
    };
  }

  async function shareGlobalLeaderboardRankText(opts = {}) {
    const lang = _getLang(opts.lang);
    const isEs = lang === 'es';
    const period = opts.period || _state.period;
    const snapshot = opts.snapshot || _state.snapshots[_scopeKey('global', period)];
    const shareSurface = opts.shareSurface || 'lb_card';
    const url = opts.url || buildGlobalLeaderboardUrl(lang, 'copy', period);
    const text = buildGlobalLeaderboardShareText(snapshot, {
      lang,
      period,
      url,
      utmSource: 'copy',
    });
    const title = isEs ? 'Playmaker · Clasificación Global' : 'Playmaker · Global Leaderboard';
    const nav = opts.navigatorObj || (typeof navigator !== 'undefined' ? navigator : null);

    let method;
    if (typeof nav?.share === 'function') {
      try {
        await nav.share({ title, text, url });
        method = 'web_share';
      } catch (err) {
        if (err?.name === 'AbortError') {
          trackEvent('daily_leaderboard_shared', {
            locale: lang,
            value: period,
            share_channel: 'text',
            share_surface: shareSurface,
            method: 'native_share_cancelled',
            extraDetails: `period: ${period} | share_channel: text | share_surface: ${shareSurface}`,
          });
          return { method: 'cancelled', text };
        }
        const copied = await _copyTextFallback(text, nav);
        method = copied ? 'clipboard' : 'failed';
      }
    } else {
      const copied = await _copyTextFallback(text, nav);
      method = copied ? 'clipboard' : 'failed';
    }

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
      value: period,
      share_channel: 'text',
      share_surface: shareSurface,
      method,
      shareUrl: url,
      extraDetails: `period: ${period} | share_channel: text | share_surface: ${shareSurface}`,
    });

    return { method, text, url };
  }

  function shareGlobalLeaderboardRankWhatsApp(opts = {}) {
    const lang = _getLang(opts.lang);
    const period = opts.period || _state.period;
    const snapshot = opts.snapshot || _state.snapshots[_scopeKey('global', period)];
    const shareSurface = opts.shareSurface || 'lb_card';
    const url = opts.url || buildGlobalLeaderboardUrl(lang, 'whatsapp', period);
    const text = buildGlobalLeaderboardShareText(snapshot, {
      lang,
      period,
      url,
      utmSource: 'whatsapp',
    });
    const waUrl = `https://wa.me/?text=${encodeURIComponent(text)}`;

    trackEvent('daily_leaderboard_shared', {
      locale: lang,
      value: period,
      share_channel: 'whatsapp',
      share_surface: shareSurface,
      method: 'whatsapp',
      shareUrl: url,
      extraDetails: `period: ${period} | share_channel: whatsapp | share_surface: ${shareSurface}`,
    });

    const openFn = opts.openImpl || (typeof window !== 'undefined' ? window.open : null);
    openFn?.(waUrl, '_blank', 'noopener,noreferrer');
    return { method: 'whatsapp', text, url, waUrl };
  }

  async function shareGlobalLeaderboardRankImage(opts = {}) {
    const lang = _getLang(opts.lang);
    const isEs = lang === 'es';
    const period = opts.period || _state.period;
    const snapshot = opts.snapshot || _state.snapshots[_scopeKey('global', period)];
    const shareSurface = opts.shareSurface || 'lb_card';
    const url = opts.url || buildGlobalLeaderboardUrl(lang, 'image', period);
    const payload = buildGlobalLeaderboardScorecardPayload(snapshot, {
      lang,
      period,
      displayPrefs: opts.displayPrefs,
    });
    const dateTag = payload.utcDate || todayStr();
    const filename = `playmaker-leaderboard-${period}-${dateTag}.png`;
    const title = isEs
      ? `Playmaker · Clasificación ${period === 'weekly' ? 'Semanal' : 'Diaria'}`
      : `Playmaker · ${period === 'weekly' ? 'Weekly' : 'Daily'} Leaderboard`;
    const text = buildGlobalLeaderboardShareText(snapshot, {
      lang,
      period,
      url,
      utmSource: 'image',
    });

    const trackImg = (method, extra = {}) => {
      trackEvent('daily_leaderboard_shared', {
        locale: lang,
        value: period,
        share_channel: 'image',
        share_surface: shareSurface,
        method,
        shareUrl: url,
        extraDetails: `period: ${period} | share_channel: image | share_surface: ${shareSurface}`,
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
      const renderer = await _loadLbScorecardImage(opts.loadRenderer);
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
    const isEs = lang === 'es';
    const period = opts.period || _state.period;
    const shareSurface = opts.shareSurface || 'lb_card';
    const url = opts.url || buildGlobalLeaderboardUrl(lang, 'invite', period);
    const text = buildGlobalLeaderboardInviteText({ lang, period, url });
    const title = isEs
      ? 'Playmaker · Juegos Diarios de Fútbol'
      : 'Playmaker · Daily Football Games';
    const nav = opts.navigatorObj || (typeof navigator !== 'undefined' ? navigator : null);

    let method;
    if (typeof nav?.share === 'function') {
      try {
        await nav.share({ title, text, url });
        method = 'web_share';
      } catch (err) {
        if (err?.name === 'AbortError') {
          trackEvent('daily_leaderboard_invite_clicked', {
            locale: lang,
            value: period,
            share_channel: 'invite',
            share_surface: shareSurface,
            method: 'native_share_cancelled',
            extraDetails: `period: ${period} | share_channel: invite | share_surface: ${shareSurface}`,
          });
          return { method: 'cancelled', text, url };
        }
        const copied = await _copyTextFallback(text, nav);
        method = copied ? 'clipboard' : 'failed';
      }
    } else {
      const copied = await _copyTextFallback(text, nav);
      method = copied ? 'clipboard' : 'failed';
    }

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
      shareUrl: url,
      extraDetails: `period: ${period} | share_channel: invite | share_surface: ${shareSurface}`,
    });

    return { method, text, url };
  }

  function _renderShareControlsHtml(snapshot, lang, surface) {
    const shareRankLabel = _t('lb_share_rank', 'Share My Rank', 'Compartir Puesto', null, lang);
    const shareRankAria = _t(
      'lb_share_rank_aria',
      'Share or copy your leaderboard rank',
      'Compartir o copiar tu puesto en la clasificación',
      null,
      lang
    );
    const waAria = _t(
      'lb_share_wa_aria',
      'Share your rank on WhatsApp',
      'Compartir tu puesto por WhatsApp',
      null,
      lang
    );
    const pngLabel = _t('lb_share_png', 'PNG Card', 'Tarjeta PNG', null, lang);
    const pngAria = _t(
      'lb_share_png_aria',
      'Download or share 1080x1080 rank PNG card',
      'Descargar o compartir tarjeta PNG 1080x1080 de tu puesto',
      null,
      lang
    );
    const inviteLabel = _t('lb_invite_friends', 'Invite Friends', 'Invitar Amigos', null, lang);
    const inviteAria = _t(
      'lb_invite_friends_aria',
      'Copy or share Playmaker invite link for friends',
      'Copiar o compartir enlace de invitación a Playmaker',
      null,
      lang
    );

    const rankBtns = snapshot?.me
      ? `<button type="button" class="fa-lb-share-btn fa-lb-share-btn--accent" data-lb-action="share-text" data-lb-surface="${escapeStatsHtml(surface)}" aria-label="${escapeStatsHtml(shareRankAria)}">${escapeStatsHtml(shareRankLabel)}</button>` +
        `<button type="button" class="fa-lb-share-btn fa-lb-share-btn--wa" data-lb-action="share-wa" data-lb-surface="${escapeStatsHtml(surface)}" aria-label="${escapeStatsHtml(waAria)}">WhatsApp</button>` +
        `<button type="button" class="fa-lb-share-btn" data-lb-action="share-png" data-lb-surface="${escapeStatsHtml(surface)}" aria-label="${escapeStatsHtml(pngAria)}">${escapeStatsHtml(pngLabel)}</button>`
      : '';

    const inviteBtn = `<button type="button" class="fa-lb-share-btn fa-lb-share-btn--invite" data-lb-action="invite-friends" data-lb-surface="${escapeStatsHtml(surface)}" aria-label="${escapeStatsHtml(inviteAria)}">${escapeStatsHtml(inviteLabel)}</button>`;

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

  function getDailyLeaderboardNickname() {
    try {
      const raw = localStorage.getItem(DAILY_LEADERBOARD_NICKNAME_KEY);
      const clean = sanitizeLeaderboardNickname(raw);
      return clean.length >= 2 ? clean : '';
    } catch (_) {
      return '';
    }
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

  function buildPrivateLeagueInviteUrl(code, lang) {
    const norm = normalizePrivateLeagueCode(code);
    if (!norm) return '';
    const isEs = _getLang(lang) === 'es';
    const origin =
      typeof window !== 'undefined' && window.location && window.location.origin
        ? window.location.origin
        : 'https://playmaker.best';
    const basePath = isEs ? '/es/' : '/';
    return `${origin}${basePath}?league=${encodeURIComponent(norm)}`;
  }

  async function _copyTextToClipboard(text) {
    if (!text) return false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {}
    try {
      if (typeof document !== 'undefined' && document.createElement) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body?.appendChild?.(ta);
        ta.select?.();
        const ok = document.execCommand?.('copy');
        ta.remove?.();
        return Boolean(ok);
      }
    } catch (_) {}
    return false;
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
    const period = opts.period === 'weekly' ? 'weekly' : 'daily';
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

    try {
      const res = await fetchFn(url, { method: 'GET', cache: 'no-store' });
      if (!res || !res.ok) {
        return { status: 'error', code: 'http_error', message: `HTTP ${res?.status || 0}` };
      }
      const data = await res.json();
      if (!data || typeof data !== 'object') {
        return { status: 'error', code: 'invalid_payload', message: 'Invalid response' };
      }
      return data;
    } catch (err) {
      return { status: 'error', code: 'network_error', message: err?.message || 'Network error' };
    }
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

    const payload = {
      type: 'submit_daily_leaderboard_score',
      participantId,
      nickname,
      utcDate: opts.utcDate || todayStr(),
      url:
        opts.url || (typeof window !== 'undefined' && window.location ? window.location.href : ''),
      updateNicknameOnly,
      entries: entries.map((e) => {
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
      }),
    };

    const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) {
      return { status: 'error', code: 'fetch_unavailable', message: 'Fetch unavailable' };
    }

    try {
      const res = await fetchFn(opts.apiUrl || getLeaderboardApiUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
      });
      if (!res || !res.ok) {
        return { status: 'error', code: 'http_error', message: `HTTP ${res?.status || 0}` };
      }
      const data = await res.json();
      if (data?.status === 'success') {
        setDailyLeaderboardNickname(data.nickname || nickname);
      }
      return data || { status: 'error', code: 'invalid_payload', message: 'Invalid response' };
    } catch (err) {
      return { status: 'error', code: 'network_error', message: err?.message || 'Network error' };
    }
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
    const payload = {
      type: 'create_private_league',
      participantId,
      nickname,
      leagueName,
      url:
        opts.url || (typeof window !== 'undefined' && window.location ? window.location.href : ''),
    };

    const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) {
      return { status: 'error', message: 'Fetch unavailable' };
    }

    try {
      const res = await fetchFn(opts.apiUrl || getLeaderboardApiUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
      });
      if (!res || !res.ok) {
        return { status: 'error', message: `HTTP ${res?.status || 0}` };
      }
      const data = await res.json();
      if (data?.status === 'success' && data.league?.code) {
        setDailyLeaderboardNickname(data.nickname || nickname);
        _upsertLocalLeague(data.league);
      }
      return data || { status: 'error', message: 'Invalid response' };
    } catch (err) {
      return { status: 'error', message: err?.message || 'Network error' };
    }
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
    const payload = {
      type: 'join_private_league',
      participantId,
      nickname,
      leagueCode,
      url:
        opts.url || (typeof window !== 'undefined' && window.location ? window.location.href : ''),
    };

    const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) {
      return { status: 'error', message: 'Fetch unavailable' };
    }

    try {
      const res = await fetchFn(opts.apiUrl || getLeaderboardApiUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
      });
      if (!res || !res.ok) {
        return { status: 'error', message: `HTTP ${res?.status || 0}` };
      }
      const data = await res.json();
      if (data?.status === 'success' && data.league?.code) {
        setDailyLeaderboardNickname(data.nickname || nickname);
        _upsertLocalLeague(data.league);
      }
      return data || { status: 'error', message: 'Invalid response' };
    } catch (err) {
      return { status: 'error', message: err?.message || 'Network error' };
    }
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
      return { status: 'error', message: 'Fetch unavailable' };
    }

    try {
      const res = await fetchFn(opts.apiUrl || getLeaderboardApiUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
      });
      if (!res || !res.ok) {
        return { status: 'error', message: `HTTP ${res?.status || 0}` };
      }
      const data = await res.json();
      if (data?.status === 'success') {
        _removeLocalLeague(leagueCode);
        if (_state.scope === leagueCode) {
          setSelectedLeaderboardScope('global');
        }
        delete _state.snapshots[_scopeKey(leagueCode, 'daily')];
        delete _state.snapshots[_scopeKey(leagueCode, 'weekly')];
      }
      return data || { status: 'error', message: 'Invalid response' };
    } catch (err) {
      return { status: 'error', message: err?.message || 'Network error' };
    }
  }

  async function syncOptedInDailyScores(opts = {}) {
    const nickname = getDailyLeaderboardNickname();
    if (!nickname) {
      return { status: 'skipped', reason: 'not_opted_in' };
    }
    const entries = Array.isArray(opts.entries)
      ? opts.entries
      : collectTodayDailyLeaderboardEntries();
    if (!entries.length) {
      return { status: 'skipped', reason: 'no_completed_games' };
    }
    const res = await submitDailyLeaderboardScores({
      ...opts,
      nickname,
      entries,
      updateNicknameOnly: false,
    });
    const entrySource = opts.entrySource || opts.entry_source || 'auto';
    const locale = _getLang(opts.lang);
    if (res?.status === 'success') {
      trackEvent('daily_leaderboard_sync', {
        entry_source: entrySource,
        method: 'auto_sync',
        daily_completed: entries.length,
        locale,
      });
    } else {
      trackEvent('daily_leaderboard_error', {
        entry_source: entrySource,
        method: 'auto_sync',
        reason: _classifyLeaderboardError(res),
        locale,
      });
    }
    return res;
  }

  function _formatErrorMessage(errObj, lang) {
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
    return _t(
      'lb_offline_error',
      'Could not load global standings right now.',
      'No se pudo cargar la clasificación global ahora mismo.',
      null,
      lang
    );
  }

  function _getActiveLeagueInfo() {
    if (!_state.scope || _state.scope === 'global') return null;
    const joined = getJoinedPrivateLeagues();
    const found = joined.find((l) => l.code === _state.scope);
    if (found) return found;
    const snap =
      _state.snapshots[_scopeKey(_state.scope, _state.period)] ||
      _state.snapshots[_scopeKey(_state.scope, 'daily')];
    if (snap?.league) {
      return { code: snap.league.code, name: snap.league.name };
    }
    return { code: _state.scope, name: _state.scope };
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
        const gamesStr = _t(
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

  function _renderLobbyCard(lang) {
    const section = $id('fa-daily-leaderboard-section');
    if (!section) return;

    const period = _state.period;
    const scope = _state.scope || 'global';
    const key = _scopeKey(scope, period);
    const isWeekly = period === 'weekly';
    const isPrivate = scope !== 'global';
    const activeLeague = isPrivate ? _getActiveLeagueInfo() : null;
    const snapshot = _state.snapshots[key];
    const isLoading = Boolean(_state.loading[key]);
    const errObj = _state.errors[key];
    const nickname = getDailyLeaderboardNickname();
    const maxGames = snapshot?.maxGames || (isWeekly ? 84 : 12);

    const titleEl = $id('fa-lb-title');
    const subtitleEl = $id('fa-lb-subtitle');
    const scopeBar = $id('fa-lb-scope-bar');
    const tabDaily = $id('fa-lb-tab-daily');
    const tabWeekly = $id('fa-lb-tab-weekly');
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
        titleEl.textContent = isWeekly
          ? _t('lb_title_weekly', 'WEEKLY LEADERBOARD', 'CLASIFICACIÓN SEMANAL', null, lang)
          : _t('lb_title_daily', 'DAILY LEADERBOARD', 'CLASIFICACIÓN DIARIA', null, lang);
      }
    }
    if (subtitleEl) {
      const baseSub = isWeekly
        ? _t(
            'lb_subtitle_weekly',
            'Rolling 7-day normalized score across all daily games',
            'Puntuación normalizada acumulada de los últimos 7 días',
            null,
            lang
          )
        : _t(
            'lb_subtitle_daily',
            'Combined normalized score across all 12 daily games (1,200 pts max)',
            'Puntuación normalizada combinada en los 12 juegos diarios (máx. 1.200 pts)',
            null,
            lang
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
        subtitleEl.textContent = `${prefix} · ${baseSub}`;
      } else {
        subtitleEl.textContent = baseSub;
      }
    }
    if (tabDaily && tabWeekly) {
      tabDaily.classList.toggle('is-active', !isWeekly);
      tabDaily.setAttribute('aria-selected', String(!isWeekly));
      tabWeekly.classList.toggle('is-active', isWeekly);
      tabWeekly.setAttribute('aria-selected', String(isWeekly));
    }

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
        const extraBtn =
          isPrivate && errObj.code === 'league_not_found'
            ? `<button type="button" class="fa-lb-retry-btn" data-lb-action="remove-stale-league" data-lb-code="${escapeStatsHtml(scope)}">${escapeStatsHtml(_t('lb_remove_league_btn', 'Remove League', 'Quitar Liga', null, lang))}</button>`
            : `<button type="button" class="fa-lb-retry-btn" data-lb-action="retry">${escapeStatsHtml(_t('lb_retry_btn', 'Retry', 'Reintentar', null, lang))}</button>`;
        statusEl.innerHTML = `<p class="fa-lb-status-text fa-lb-status-text--error">${escapeStatsHtml(_formatErrorMessage(errObj, lang))}</p>${extraBtn}`;
      }
    } else {
      const top5 = Array.isArray(snapshot?.entries) ? snapshot.entries.slice(0, 5) : [];
      if (top5.length === 0) {
        if (tableWrap) tableWrap.classList.add('hidden');
        if (statusEl) {
          statusEl.classList.remove('hidden');
          const emptyMsg = isPrivate
            ? _t(
                'lb_empty_private',
                'No members in this league yet. Share your invite code to compete!',
                'Aún no hay miembros en esta liga. ¡Comparte tu código para competir!',
                null,
                lang
              )
            : isWeekly
              ? _t(
                  'lb_empty_weekly',
                  'No weekly scores posted yet. Be the first on the board!',
                  'Aún no hay puntuaciones esta semana. ¡Sé el primero!',
                  null,
                  lang
                )
              : _t(
                  'lb_empty_daily',
                  'No scores posted yet today. Be the first on the board!',
                  'Aún no hay puntuaciones hoy. ¡Sé el primero en subir!',
                  null,
                  lang
                );
          statusEl.innerHTML = `<p class="fa-lb-status-text">${escapeStatsHtml(emptyMsg)}</p>`;
        }
      } else {
        if (statusEl) {
          statusEl.classList.add('hidden');
          statusEl.innerHTML = '';
        }
        if (tableWrap) {
          tableWrap.classList.remove('hidden');
          const colRank = _t('lb_col_rank', 'RANK', 'POS', null, lang);
          const colPlayer = _t('lb_col_player', 'PLAYER', 'JUGADOR', null, lang);
          const colGames = _t('lb_col_games', 'GAMES', 'JUEGOS', null, lang);
          const colPoints = _t('lb_col_points', 'POINTS', 'PUNTOS', null, lang);
          tableWrap.innerHTML = `<table class="fa-lb-table" aria-labelledby="fa-lb-title"><thead><tr><th scope="col" class="fa-lb-th fa-lb-th--rank">${escapeStatsHtml(colRank)}</th><th scope="col" class="fa-lb-th">${escapeStatsHtml(colPlayer)}</th><th scope="col" class="fa-lb-th fa-lb-th--right">${escapeStatsHtml(colGames)}</th><th scope="col" class="fa-lb-th fa-lb-th--right">${escapeStatsHtml(colPoints)}</th></tr></thead><tbody id="fa-lb-preview-body">${_renderTableRowsHtml(top5, maxGames, lang)}</tbody></table>`;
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
        const youLabel = _t(
          'lb_you_named',
          'You ({name})',
          'Tú ({name})',
          { name: me.nickname || nickname },
          lang
        );
        const gamesLabel = _t(
          'lb_games_label',
          '{completed}/{total} games',
          '{completed}/{total} juegos',
          { completed: me.gamesCompleted, total: maxGames },
          lang
        );
        const ptsLabel = _t(
          'lb_pts_unit',
          '{pts} pts',
          '{pts} pts',
          { pts: _fmtNum(me.totalPoints, lang) },
          lang
        );
        infoHtml =
          `<span class="fa-lb-personal-rank">#${me.rank}</span>` +
          `<span class="fa-lb-personal-name">${escapeStatsHtml(youLabel)}</span>` +
          `<span class="fa-lb-personal-games">${escapeStatsHtml(gamesLabel)}</span>` +
          `<span class="fa-lb-personal-points">${escapeStatsHtml(ptsLabel)}</span>`;
        secondaryActionHtml = `<button type="button" class="fa-lb-link-btn" data-lb-action="edit-nickname">${escapeStatsHtml(editNickLabel)}</button>`;
      } else if (nickname) {
        const localEntries = collectTodayDailyLeaderboardEntries();
        const localPts = localEntries.reduce((s, e) => s + (e.normalizedPoints || 0), 0);
        const youLabel = _t(
          'lb_you_named',
          'You ({name})',
          'Tú ({name})',
          { name: nickname },
          lang
        );
        if (!isWeekly && localEntries.length > 0) {
          const gamesLabel = _t(
            'lb_games_label',
            '{completed}/{total} games',
            '{completed}/{total} juegos',
            { completed: localEntries.length, total: 12 },
            lang
          );
          const ptsLabel = _t(
            'lb_pts_unit',
            '{pts} pts',
            '{pts} pts',
            { pts: _fmtNum(localPts, lang) },
            lang
          );
          infoHtml =
            `<span class="fa-lb-personal-rank">—</span>` +
            `<span class="fa-lb-personal-name">${escapeStatsHtml(youLabel)}</span>` +
            `<span class="fa-lb-personal-games">${escapeStatsHtml(gamesLabel)}</span>` +
            `<span class="fa-lb-personal-points">${escapeStatsHtml(ptsLabel)}</span>`;
        } else {
          const hint = isWeekly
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
    const key = _scopeKey(scope, period);
    _state.loading[key] = true;
    _state.errors[key] = null;
    _renderLobbyCard(lang);
    _renderFullModalContent(lang);

    const res = await fetchDailyLeaderboard({
      period,
      leagueCode: scope !== 'global' ? scope : '',
      apiUrl: merged.apiUrl,
      fetchImpl: merged.fetchImpl,
    });

    _state.loading[key] = false;
    if (res?.status === 'success') {
      _state.snapshots[key] = res;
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
        locale: lang,
      });
    }

    _renderLobbyCard(lang);
    _renderFullModalContent(lang);
    return res;
  }

  function _switchScope(nextScope, opts = {}) {
    const resolved = setSelectedLeaderboardScope(nextScope);
    _state.modalView = 'standings';
    _state.confirmLeaveCode = '';
    _state.inviteFeedback = '';
    const lang = _getLang(opts.lang);
    _renderLobbyCard(lang);
    _renderFullModalContent(lang);
    const key = _scopeKey(resolved, _state.period);
    if (!_state.snapshots[key] || opts.refresh) {
      return _loadPeriod(_state.period, { ...opts, scope: resolved, lang });
    }
    return Promise.resolve(_state.snapshots[key]);
  }

  function _ensureFullModalEl(lang) {
    let modal = $id('fa-daily-leaderboard-modal');
    if (modal) return modal;
    modal = $el('div');
    modal.id = 'fa-daily-leaderboard-modal';
    modal.className = 'fa-lb-modal-backdrop hidden';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'fa-lb-modal-heading');
    modal.innerHTML =
      `<div class="fa-lb-modal-panel" tabindex="-1">` +
      `<div class="fa-lb-modal-header">` +
      `<div><h2 id="fa-lb-modal-heading" class="fa-lb-modal-title"></h2><p id="fa-lb-modal-subtitle" class="fa-lb-modal-subtitle"></p></div>` +
      `<button type="button" id="fa-lb-modal-close" class="fa-lb-modal-close" aria-label="${escapeStatsHtml(_t('lb_close_aria', 'Close leaderboard', 'Cerrar clasificación', null, lang))}">&times;</button>` +
      `</div>` +
      `<nav id="fa-lb-modal-scope-bar" class="fa-lb-scope-bar" aria-label="${escapeStatsHtml(_t('lb_scope_switcher_aria', 'League switcher', 'Selector de liga', null, lang))}"></nav>` +
      `<div id="fa-lb-modal-toolbar" class="fa-lb-modal-toolbar">` +
      `<div class="fa-lb-tabs" role="tablist">` +
      `<button type="button" id="fa-lb-modal-tab-daily" class="fa-lb-tab is-active" role="tab" aria-selected="true" data-lb-period="daily"></button>` +
      `<button type="button" id="fa-lb-modal-tab-weekly" class="fa-lb-tab" role="tab" aria-selected="false" data-lb-period="weekly"></button>` +
      `</div>` +
      `<div class="fa-lb-search-wrap">` +
      `<input type="search" id="fa-lb-search-input" class="fa-lb-search-input" autocomplete="off" />` +
      `<button type="button" id="fa-lb-jump-me-btn" class="fa-lb-jump-btn hidden"></button>` +
      `</div>` +
      `</div>` +
      `<div id="fa-lb-invite-bar" class="fa-lb-invite-bar hidden"></div>` +
      `<form id="fa-lb-nickname-form" class="fa-lb-nick-form" novalidate>` +
      `<label for="fa-lb-nickname-input" id="fa-lb-nickname-label" class="fa-lb-nick-label"></label>` +
      `<div class="fa-lb-nick-row"><input type="text" id="fa-lb-nickname-input" class="fa-lb-nick-input" maxlength="16" autocomplete="nickname" /><button type="submit" id="fa-lb-nickname-submit" class="fa-lb-cta-btn fa-lb-cta-btn--sm"></button></div>` +
      `<p id="fa-lb-nickname-feedback" class="fa-lb-nick-feedback hidden" role="status"></p>` +
      `</form>` +
      `<div id="fa-lb-modal-body" class="fa-lb-modal-body"></div>` +
      `<div id="fa-lb-modal-footer" class="fa-lb-modal-footer hidden"></div>` +
      `</div>`;
    document.body?.appendChild?.(modal);

    modal.addEventListener('click', async (e) => {
      if (e.target === modal) {
        closeDailyLeaderboardModal();
        return;
      }
      const target = e.target?.closest
        ? e.target.closest(
            '[data-lb-period],[data-lb-scope],[data-lb-action],#fa-lb-modal-close,#fa-lb-jump-me-btn'
          )
        : null;
      if (!target) return;
      const curLang = _getLang();
      if (target.id === 'fa-lb-modal-close') {
        closeDailyLeaderboardModal();
        return;
      }
      const nextScope = target.getAttribute?.('data-lb-scope');
      if (nextScope) {
        _switchScope(nextScope, { lang: curLang });
        return;
      }
      const nextPeriod = target.getAttribute?.('data-lb-period');
      if (nextPeriod === 'daily' || nextPeriod === 'weekly') {
        if (_state.period !== nextPeriod) {
          const curLang = _getLang();
          _state.period = nextPeriod;
          trackEvent('daily_leaderboard_tab_switch', {
            surface: 'full_modal',
            value: nextPeriod,
            locale: curLang,
          });
          _renderLobbyCard(curLang);
          _renderFullModalContent(curLang);
          const key = _scopeKey(_state.scope, nextPeriod);
          if (!_state.snapshots[key]) {
            _loadPeriod(nextPeriod, { lang: curLang, surface: 'full_modal' });
          }
        }
        return;
      }
      const action = target.getAttribute?.('data-lb-action');
      if (action === 'retry') {
        trackEvent('daily_leaderboard_retry', {
          surface: 'full_modal',
          value: _state.period,
          locale: curLang,
        });
        _loadPeriod(_state.period, { lang: curLang, surface: 'full_modal' });
        return;
      }
      if (action === 'open-league-manage') {
        _state.modalView = _state.modalView === 'manage' ? 'standings' : 'manage';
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
        _renderFullModalContent(curLang);
        return;
      }
      if (action === 'copy-code') {
        const code = target.getAttribute?.('data-lb-code') || _state.scope;
        await _copyTextToClipboard(code);
        _state.inviteFeedback = _t(
          'lb_code_copied',
          'Invite code copied!',
          '¡Código copiado!',
          null,
          curLang
        );
        _renderFullModalContent(curLang);
        setTimeout(() => {
          _state.inviteFeedback = '';
          _renderFullModalContent(_getLang());
        }, 2200);
        return;
      }
      if (action === 'copy-invite-link') {
        const code = target.getAttribute?.('data-lb-code') || _state.scope;
        const url = buildPrivateLeagueInviteUrl(code, curLang);
        await _copyTextToClipboard(url);
        _state.inviteFeedback = _t(
          'lb_link_copied',
          'Invite link copied!',
          '¡Enlace de invitación copiado!',
          null,
          curLang
        );
        _renderFullModalContent(curLang);
        setTimeout(() => {
          _state.inviteFeedback = '';
          _renderFullModalContent(_getLang());
        }, 2200);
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
          _switchScope('global', { lang: curLang });
        } else {
          target.disabled = false;
          _state.inviteFeedback = _formatErrorMessage(res, curLang);
          _renderFullModalContent(curLang);
        }
        return;
      }
      if (action === 'remove-stale-league') {
        const code = target.getAttribute?.('data-lb-code') || _state.scope;
        _removeLocalLeague(code);
        _switchScope('global', { lang: curLang });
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
        input?.focus?.();
        return;
      }

      const origLabel = submitBtn?.textContent || '';
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = _t('lb_saving', 'Syncing...', 'Sincronizando...', null, curLang);
      }
      if (fb) fb.classList.add('hidden');

      const localEntries = collectTodayDailyLeaderboardEntries();
      const merged = _state.lobbyOpts || {};
      const res = await submitDailyLeaderboardScores({
        nickname: clean,
        entries: localEntries,
        updateNicknameOnly: localEntries.length === 0,
        apiUrl: merged.apiUrl,
        fetchImpl: merged.fetchImpl,
      });

      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = origLabel;
      }

      if (res?.status === 'success') {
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
        _state.snapshots = {};
        await _loadPeriod(_state.period, { lang: curLang, surface: 'full_modal' });
      } else {
        trackEvent('daily_leaderboard_error', {
          entry_source: 'full_modal',
          surface: 'full_modal',
          method: 'manual_submit',
          reason: _classifyLeaderboardError(res),
          locale: curLang,
        });
        if (fb) {
          fb.textContent = _formatErrorMessage(res, curLang);
          fb.classList.remove('hidden', 'is-ok');
          fb.classList.add('is-error');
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
    const res = await createPrivateLeague({
      leagueName,
      nickname,
      apiUrl: merged.apiUrl,
      fetchImpl: merged.fetchImpl,
    });

    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = origLabel;
    }

    if (res?.status === 'success' && res.league?.code) {
      trackEvent('private_league_create', { locale: curLang });
      // Sync today's completed games in the background if any exist
      syncOptedInDailyScores({ apiUrl: merged.apiUrl, fetchImpl: merged.fetchImpl }).catch(
        () => {}
      );
      setSelectedLeaderboardScope(res.league.code);
      _state.modalView = 'standings';
      _state.inviteFeedback = _t(
        'lb_league_created_toast',
        'League created! Share code {code} with friends.',
        '¡Liga creada! Comparte el código {code} con tus amigos.',
        { code: res.league.code },
        curLang
      );
      _renderLobbyCard(curLang);
      _renderFullModalContent(curLang);
      await _loadPeriod(_state.period, { scope: res.league.code, lang: curLang });
    } else if (fb) {
      fb.textContent = _formatErrorMessage(res, curLang);
      fb.classList.remove('hidden', 'is-ok');
      fb.classList.add('is-error');
    }
  }

  async function _handleJoinLeagueSubmit(form, isDeepLink) {
    const curLang = _getLang();
    const codeInput = form.querySelector(isDeepLink ? '#fa-lb-deeplink-code' : '#fa-lb-join-code');
    const nickInput = form.querySelector(isDeepLink ? '#fa-lb-deeplink-nick' : '#fa-lb-join-nick');
    const submitBtn = form.querySelector('button[type="submit"]');
    const fb = form.querySelector(isDeepLink ? '#fa-lb-deeplink-feedback' : '#fa-lb-join-feedback');

    const rawCode = isDeepLink ? _state.pendingInviteCode || codeInput?.value : codeInput?.value;
    const leagueCode = normalizePrivateLeagueCode(rawCode);
    const nickname = sanitizeLeaderboardNickname(
      nickInput?.value !== undefined ? nickInput.value : getDailyLeaderboardNickname()
    );

    if (!leagueCode) {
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
    const res = await joinPrivateLeague({
      leagueCode,
      nickname,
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
      syncOptedInDailyScores({ apiUrl: merged.apiUrl, fetchImpl: merged.fetchImpl }).catch(
        () => {}
      );
      _state.pendingInviteCode = '';
      _state.pendingInviteMeta = null;
      _state.pendingInviteError = null;
      setSelectedLeaderboardScope(res.league.code);
      _state.modalView = 'standings';
      _state.inviteFeedback = '';
      delete _state.snapshots[_scopeKey(res.league.code, 'daily')];
      delete _state.snapshots[_scopeKey(res.league.code, 'weekly')];
      _renderLobbyCard(curLang);
      _renderFullModalContent(curLang);
      await _loadPeriod(_state.period, { scope: res.league.code, lang: curLang });
    } else if (fb) {
      fb.textContent = _formatErrorMessage(res, curLang);
      fb.classList.remove('hidden', 'is-ok');
      fb.classList.add('is-error');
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
      'Start a private table for your group across all 12 daily games.',
      'Crea una tabla privada para tu grupo en los 12 juegos diarios.',
      null,
      lang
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

  function _renderDeepLinkJoinHtml(lang) {
    const code = _state.pendingInviteCode;
    const meta = _state.pendingInviteMeta;
    const err = _state.pendingInviteError;
    const savedNick = escapeStatsHtml(getDailyLeaderboardNickname());

    const cancelLabel = _t('lb_cancel', 'Cancel', 'Cancelar', null, lang);
    if (err) {
      return (
        `<div class="fa-lb-deeplink-card">` +
        `<p class="fa-lb-status-text fa-lb-status-text--error">${escapeStatsHtml(_formatErrorMessage(err, lang))}</p>` +
        `<button type="button" class="fa-lb-retry-btn" data-lb-action="back-to-standings">${escapeStatsHtml(cancelLabel)}</button>` +
        `</div>`
      );
    }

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
      `<button type="button" class="fa-lb-cta-btn fa-lb-cta-btn--sm" data-lb-action="copy-invite-link" data-lb-code="${escapeStatsHtml(leagueCode)}">${escapeStatsHtml(copyLinkLabel)}</button>` +
      `<button type="button" class="fa-lb-secondary-btn" data-lb-action="prompt-leave-league" data-lb-code="${escapeStatsHtml(leagueCode)}">${escapeStatsHtml(leaveLabel)}</button>` +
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
      html += `<p class="fa-lb-invite-feedback" role="status">${escapeStatsHtml(_state.inviteFeedback)}</p>`;
    }

    return html;
  }

  function _renderFullModalContent(lang) {
    const modal = $id('fa-daily-leaderboard-modal');
    if (!modal || modal.classList.contains('hidden')) return;

    const period = _state.period;
    const scope = _state.scope || 'global';
    const key = _scopeKey(scope, period);
    const isWeekly = period === 'weekly';
    const isPrivate = scope !== 'global';
    const activeLeague = isPrivate ? _getActiveLeagueInfo() : null;
    const snapshot = _state.snapshots[key];
    const isLoading = Boolean(_state.loading[key]);
    const errObj = _state.errors[key];
    const maxGames = snapshot?.maxGames || (isWeekly ? 84 : 12);
    const isStandings = _state.modalView === 'standings';

    const heading = $id('fa-lb-modal-heading');
    const subtitle = $id('fa-lb-modal-subtitle');
    const modalScopeBar = $id('fa-lb-modal-scope-bar');
    const toolbar = $id('fa-lb-modal-toolbar');
    const inviteBar = $id('fa-lb-invite-bar');
    const nickForm = $id('fa-lb-nickname-form');
    const tabDaily = $id('fa-lb-modal-tab-daily');
    const tabWeekly = $id('fa-lb-modal-tab-weekly');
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

    if (toolbar) toolbar.classList.toggle('hidden', !isStandings);
    if (inviteBar) {
      if (isStandings && isPrivate && activeLeague) {
        inviteBar.classList.remove('hidden');
        inviteBar.innerHTML = _renderInviteBarHtml(
          activeLeague.code,
          snapshot?.league?.name || activeLeague.name,
          lang
        );
      } else {
        inviteBar.classList.add('hidden');
        inviteBar.innerHTML = '';
      }
    }
    if (nickForm) {
      // Keep nickname form visible on Global standings (preserves existing UX & E2E tests),
      // and hide during private league standings (matching mockup) or create/join views.
      nickForm.classList.toggle('hidden', !isStandings || isPrivate);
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
        const baseSub = isWeekly
          ? _t(
              'lb_subtitle_weekly',
              'Rolling 7-day normalized score across all daily games',
              'Puntuación normalizada acumulada de los últimos 7 días',
              null,
              lang
            )
          : _t(
              'lb_subtitle_daily',
              'Combined normalized score across all 12 daily games (1,200 pts max)',
              'Puntuación normalizada combinada en los 12 juegos diarios (máx. 1.200 pts)',
              null,
              lang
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
          subtitle.textContent = `${prefix} · ${baseSub}`;
        } else {
          const playersSuffix =
            snapshot && typeof snapshot.totalPlayers === 'number'
              ? ` · ${_t('lb_total_players', '{count} players', '{count} jugadores', { count: _fmtNum(snapshot.totalPlayers, lang) }, lang)}`
              : '';
          subtitle.textContent = baseSub + playersSuffix;
        }
      }
    }

    if (tabDaily) {
      tabDaily.textContent = _t('lb_tab_daily', 'Daily', 'Diaria', null, lang);
      tabDaily.classList.toggle('is-active', !isWeekly);
      tabDaily.setAttribute('aria-selected', String(!isWeekly));
    }
    if (tabWeekly) {
      tabWeekly.textContent = _t('lb_tab_weekly', 'Weekly', 'Semanal', null, lang);
      tabWeekly.classList.toggle('is-active', isWeekly);
      tabWeekly.setAttribute('aria-selected', String(isWeekly));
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
      jumpBtn.classList.toggle('hidden', !snapshot?.me);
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
        bodyEl.innerHTML = _renderManagePanelHtml(lang);
      } else if (_state.modalView === 'deep-link-join') {
        bodyEl.innerHTML = _renderDeepLinkJoinHtml(lang);
      } else if (isLoading && !snapshot) {
        bodyEl.innerHTML = `<div class="fa-lb-modal-empty"><p class="fa-lb-status-text">${escapeStatsHtml(_t('lb_loading', 'Loading standings...', 'Cargando clasificación...', null, lang))}</p></div>`;
      } else if (errObj && !snapshot) {
        const actionBtn =
          isPrivate && errObj.code === 'league_not_found'
            ? `<button type="button" class="fa-lb-retry-btn" data-lb-action="remove-stale-league" data-lb-code="${escapeStatsHtml(scope)}">${escapeStatsHtml(_t('lb_remove_league_btn', 'Remove League', 'Quitar Liga', null, lang))}</button>`
            : `<button type="button" class="fa-lb-retry-btn" data-lb-action="retry">${escapeStatsHtml(_t('lb_retry_btn', 'Retry', 'Reintentar', null, lang))}</button>`;
        bodyEl.innerHTML = `<div class="fa-lb-modal-empty"><p class="fa-lb-status-text fa-lb-status-text--error">${escapeStatsHtml(_formatErrorMessage(errObj, lang))}</p>${actionBtn}</div>`;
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
          const emptyMsg = isPrivate
            ? _t(
                'lb_empty_private',
                'No members in this league yet. Share your invite code to compete!',
                'Aún no hay miembros en esta liga. ¡Comparte tu código para competir!',
                null,
                lang
              )
            : isWeekly
              ? _t(
                  'lb_empty_weekly',
                  'No weekly scores posted yet. Be the first on the board!',
                  'Aún no hay puntuaciones esta semana. ¡Sé el primero!',
                  null,
                  lang
                )
              : _t(
                  'lb_empty_daily',
                  'No scores posted yet today. Be the first on the board!',
                  'Aún no hay puntuaciones hoy. ¡Sé el primero en subir!',
                  null,
                  lang
                );
          bodyEl.innerHTML = `<div class="fa-lb-modal-empty"><p class="fa-lb-status-text">${escapeStatsHtml(emptyMsg)}</p></div>`;
        } else if (filtered.length === 0) {
          bodyEl.innerHTML = `<div class="fa-lb-modal-empty"><p class="fa-lb-status-text">${escapeStatsHtml(_t('lb_search_no_results', 'No players match your search.', 'Ningún jugador coincide con tu búsqueda.', null, lang))}</p></div>`;
        } else {
          const colRank = _t('lb_col_rank', 'RANK', 'POS', null, lang);
          const colPlayer = _t('lb_col_player', 'PLAYER', 'JUGADOR', null, lang);
          const colGames = _t('lb_col_games', 'GAMES', 'JUEGOS', null, lang);
          const colPoints = _t('lb_col_points', 'POINTS', 'PUNTOS', null, lang);
          bodyEl.innerHTML = `<div class="fa-lb-table-scroll"><table class="fa-lb-table"><thead><tr><th class="fa-lb-th fa-lb-th--rank">${escapeStatsHtml(colRank)}</th><th class="fa-lb-th">${escapeStatsHtml(colPlayer)}</th><th class="fa-lb-th fa-lb-th--right">${escapeStatsHtml(colGames)}</th><th class="fa-lb-th fa-lb-th--right">${escapeStatsHtml(colPoints)}</th></tr></thead><tbody>${_renderTableRowsHtml(filtered, maxGames, lang)}</tbody></table></div>`;
        }
      }
    }

    if (footerEl) {
      if (!isStandings || (isPrivate && !snapshot?.me)) {
        footerEl.classList.add('hidden');
      } else {
        footerEl.classList.remove('hidden');
        if (snapshot?.me) {
          const me = snapshot.me;
          const youLabel = _t(
            'lb_you_named',
            'You ({name})',
            'Tú ({name})',
            { name: me.nickname },
            lang
          );
          const gamesLabel = _t(
            'lb_games_label',
            '{completed}/{total} games',
            '{completed}/{total} juegos',
            { completed: me.gamesCompleted, total: maxGames },
            lang
          );
          const ptsLabel = _t(
            'lb_pts_unit',
            '{pts} pts',
            '{pts} pts',
            { pts: _fmtNum(me.totalPoints, lang) },
            lang
          );
          footerEl.innerHTML =
            `<div class="fa-lb-personal-info"><span class="fa-lb-personal-rank">#${me.rank}</span><span class="fa-lb-personal-name">${escapeStatsHtml(youLabel)}</span><span class="fa-lb-personal-games">${escapeStatsHtml(gamesLabel)}</span><span class="fa-lb-personal-points">${escapeStatsHtml(ptsLabel)}</span></div>` +
            (isPrivate ? '' : _renderShareControlsHtml(snapshot, lang, 'lb_modal'));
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
    if (opts.period === 'daily' || opts.period === 'weekly') {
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
    const modal = _ensureFullModalEl(lang);
    const searchInput = $id('fa-lb-search-input');
    if (searchInput) searchInput.value = '';
    const fb = $id('fa-lb-nickname-feedback');
    if (fb) fb.classList.add('hidden');
    const nickInput = $id('fa-lb-nickname-input');
    if (nickInput) nickInput.value = getDailyLeaderboardNickname();

    modal.classList.remove('hidden');
    _renderFullModalContent(lang);

    let initialFocus = $id('fa-lb-modal-close') || modal.querySelector?.('.fa-lb-modal-panel');
    if (opts.focusNickname && _state.modalView === 'standings' && _state.scope === 'global') {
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
        _clearSearchTimer();
        if (wasOpen) {
          trackEvent('daily_leaderboard_modal_close', {
            surface: 'full_modal',
            value: _state.period,
            locale: _getLang(),
          });
        }
      },
    });

    trackEvent('daily_leaderboard_modal_open', {
      entry_source: opts.entrySource || (opts.focusNickname ? 'edit_nickname' : 'direct'),
      surface: 'full_modal',
      value: _state.period,
      locale: lang,
    });

    const key = _scopeKey(_state.scope, _state.period);
    if (_state.modalView === 'standings' && (!_state.snapshots[key] || opts.refresh)) {
      _loadPeriod(_state.period, {
        lang,
        apiUrl: opts.apiUrl,
        fetchImpl: opts.fetchImpl,
        surface: 'full_modal',
      });
    }
    return modal;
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

  function initLobbyLeaderboard(opts = {}) {
    const lang = _getLang(opts.lang);
    _state.lastLang = lang;
    _state.lobbyOpts = { ...opts, lang };
    _state.scope = getSelectedLeaderboardScope();

    const section = $id('fa-daily-leaderboard-section');
    if (!section) return null;

    if (!_state.lobbyBound && section.addEventListener) {
      _state.lobbyBound = true;
      section.addEventListener('click', (e) => {
        const target = e.target?.closest
          ? e.target.closest('[data-lb-period],[data-lb-scope],[data-lb-action]')
          : null;
        if (!target) return;
        const curLang = _getLang();
        const nextScope = target.getAttribute?.('data-lb-scope');
        if (nextScope) {
          _switchScope(nextScope, { ...opts, lang: curLang });
          return;
        }
        const nextPeriod = target.getAttribute?.('data-lb-period');
        if (nextPeriod === 'daily' || nextPeriod === 'weekly') {
          if (_state.period !== nextPeriod) {
            const curLang = _getLang();
            _state.period = nextPeriod;
            trackEvent('daily_leaderboard_tab_switch', {
              surface: 'lobby_card',
              value: nextPeriod,
              locale: curLang,
            });
            _renderLobbyCard(curLang);
            const key = _scopeKey(_state.scope, nextPeriod);
            if (!_state.snapshots[key]) {
              _loadPeriod(nextPeriod, { ...opts, surface: 'lobby_card' });
            }
          }
          return;
        }
        const action = target.getAttribute?.('data-lb-action');
        if (action === 'retry') {
          trackEvent('daily_leaderboard_retry', {
            surface: 'lobby_card',
            value: _state.period,
            locale: _getLang(),
          });
          _loadPeriod(_state.period, { ...opts, surface: 'lobby_card' });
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
          _switchScope('global', { ...opts, lang: curLang });
        } else if (action === 'edit-nickname') {
          openDailyLeaderboardModal({
            triggerEl: target,
            scope: 'global',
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
      _stripLeagueQueryParam();
      const joined = getJoinedPrivateLeagues();
      if (joined.some((l) => l.code === deepLinkCode)) {
        setSelectedLeaderboardScope(deepLinkCode);
        _renderLobbyCard(lang);
        openDailyLeaderboardModal({ scope: deepLinkCode, lang, ...opts });
        return _loadPeriod(_state.period, { ...opts, scope: deepLinkCode, lang });
      }
      _state.pendingInviteCode = deepLinkCode;
      _state.pendingInviteMeta = null;
      _state.pendingInviteError = null;
      _renderLobbyCard(lang);
      openDailyLeaderboardModal({ view: 'deep-link-join', lang, ...opts });
      fetchDailyLeaderboard({
        period: 'daily',
        leagueCode: deepLinkCode,
        apiUrl: opts.apiUrl,
        fetchImpl: opts.fetchImpl,
      })
        .then((res) => {
          if (_state.pendingInviteCode !== deepLinkCode) return;
          if (res?.status === 'success' && res.league) {
            _state.pendingInviteMeta = res.league;
            _state.pendingInviteError = null;
          } else {
            _state.pendingInviteError = res || { status: 'error', code: 'league_not_found' };
          }
          _renderFullModalContent(_getLang());
        })
        .catch(() => {});
      return _loadPeriod(_state.period, opts);
    }

    _renderLobbyCard(lang);
    return _loadPeriod(_state.period, { ...opts, surface: 'lobby_card' });
  }

  function renderPostGameLeaderboardCard(container, opts = {}) {
    if (!container) return;
    const lang = _getLang(opts.lang);
    const isEs = lang === 'es';
    const savedNick = getDailyLeaderboardNickname();
    const homeHref = isEs ? '/es/#fa-daily-leaderboard-section' : '/#fa-daily-leaderboard-section';

    if (savedNick) {
      const syncedText = _t(
        'lb_post_game_synced',
        'Synced to Daily Leaderboard as {name}',
        'Sincronizado en la clasificación como {name}',
        { name: savedNick },
        lang
      );
      const viewLabel = _t('lb_post_game_view', 'View Standings', 'Ver Clasificación', null, lang);
      container.className = 'fa-modal-lb-card is-synced';
      container.innerHTML = `<div class="fa-modal-lb-synced-row"><span class="fa-modal-lb-synced-text">${escapeStatsHtml(syncedText)}</span><a href="${homeHref}" class="fa-modal-lb-link">${escapeStatsHtml(viewLabel)}</a></div>`;
      container.querySelector?.('.fa-modal-lb-link')?.addEventListener?.('click', () => {
        trackEvent('daily_leaderboard_cta_click', {
          entry_source: 'post_game_modal',
          surface: 'post_game_modal',
          locale: lang,
        });
      });
      if (!opts.isRestore) {
        syncOptedInDailyScores({
          apiUrl: opts.apiUrl,
          fetchImpl: opts.fetchImpl,
          lang,
          entrySource: 'post_game_modal',
        }).catch(() => {});
      }
      return;
    }

    const title = _t(
      'lb_post_game_title',
      'JOIN DAILY LEADERBOARD',
      'ÚNETE A LA CLASIFICACIÓN DIARIA',
      null,
      lang
    );
    const hint = _t(
      'lb_join_inline_hint',
      'Opt in to post today’s normalized score to the global standings.',
      'Activa tu apodo para subir tu puntuación diaria al ranking global.',
      null,
      lang
    );
    const placeholder = _t(
      'lb_nickname_placeholder',
      'Nickname (2–16 chars)',
      'Apodo (2–16 caracteres)',
      null,
      lang
    );
    const btnLabel = _t('lb_save_sync_btn', 'Save & Sync', 'Guardar y Sincronizar', null, lang);

    container.className = 'fa-modal-lb-card';
    container.innerHTML = `<div class="fa-modal-lb-header"><span class="fa-modal-lb-title">${escapeStatsHtml(title)}</span><p class="fa-modal-lb-hint">${escapeStatsHtml(hint)}</p></div><form class="fa-modal-lb-form" novalidate><input type="text" class="fa-lb-nick-input" maxlength="16" placeholder="${escapeStatsHtml(placeholder)}" aria-label="${escapeStatsHtml(placeholder)}" autocomplete="nickname" /><button type="submit" class="fa-lb-cta-btn fa-lb-cta-btn--sm">${escapeStatsHtml(btnLabel)}</button></form><p class="fa-lb-nick-feedback hidden" role="status"></p>`;

    const form = container.querySelector('.fa-modal-lb-form');
    const input = container.querySelector('.fa-lb-nick-input');
    const btn = container.querySelector('button[type="submit"]');
    const fb = container.querySelector('.fa-lb-nick-feedback');

    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const clean = sanitizeLeaderboardNickname(input?.value || '');
      if (clean.length < 2) {
        trackEvent('daily_leaderboard_error', {
          entry_source: 'post_game_modal',
          surface: 'post_game_modal',
          method: 'manual_submit',
          reason: 'invalid_nickname',
          locale: lang,
        });
        if (fb) {
          fb.textContent = _t(
            'lb_nickname_invalid',
            'Enter a nickname (2–16 characters).',
            'Introduce un apodo (2–16 caracteres).',
            null,
            lang
          );
          fb.classList.remove('hidden', 'is-ok');
          fb.classList.add('is-error');
        }
        input?.focus?.();
        return;
      }

      const origBtnText = btn?.textContent || '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = _t('lb_saving', 'Syncing...', 'Sincronizando...', null, lang);
      }
      if (fb) fb.classList.add('hidden');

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
        trackEvent('daily_leaderboard_sync', {
          entry_source: 'post_game_modal',
          method: 'manual_submit',
          daily_completed: localEntries.length,
          locale: lang,
        });
        renderPostGameLeaderboardCard(container, { ...opts, isRestore: true });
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
          fb.textContent = _formatErrorMessage(res, lang);
          fb.classList.remove('hidden', 'is-ok');
          fb.classList.add('is-error');
        }
      }
    });
  }

  function _resetDailyLeaderboardStateForTest() {
    _clearSearchTimer();
    _state.period = 'daily';
    _state.scope = 'global';
    _state.snapshots = {};
    _state.loading = {};
    _state.errors = {};
    _state.lobbyBound = false;
    _state.modalSearch = '';
    _state.modalView = 'standings';
    _state.pendingInviteCode = '';
    _state.pendingInviteMeta = null;
    _state.pendingInviteError = null;
    _state.confirmLeaveCode = '';
    _state.inviteFeedback = '';
    _state.lastLang = null;
    _state.lobbyOpts = null;
    _state.searchTracked = false;
  }

  // ── Module: src/footy-ui/js/stats.js ──
  // Shared Runtime Statistics Modal (#stats-btn & #stats-modal)

  const _STATS_ICON_ARROW_BACK = 'M19 12H5m7 7-7-7 7-7';

  // ────────────────────────────────────────────────────────
  // Shared Runtime Statistics Modal (#stats-btn & #stats-modal)
  // ────────────────────────────────────────────────────────
  const CLUE_STATS_GAMES = new Set(['club_connect', 'played_with']);
  const COMPLETED_STATUSES = new Set(['won', 'partial', 'loss']);
  let statsCountdownInterval = null;
  let statsBenchmarkSeq = 0;
  let activeStatsGameId = null;
  let lobbyModalState = null;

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

  function buildGameStatsData(gameId, stats, todayStatus) {
    const played = Number(stats.played) || 0;
    const won = Number(stats.won) || 0;
    const winPct = played > 0 ? Math.round((won / played) * 100) : 0;
    const streak = Number(stats.streak) || 0;
    const bestStreak = Number(stats.bestStreak) || 0;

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

    const today = todayStr();
    const isArchivePath = /_(?:p|d)\d+\.html$/i.test(
      (typeof window !== 'undefined' && window.location?.pathname) || ''
    );
    const activeMeta = !isArchivePath ? getActiveGameMetadata?.() : null;
    const activePuzzleKey =
      activeMeta?.gameId === gameId && Number(activeMeta.puzzleNum) > 0
        ? String(Number(activeMeta.puzzleNum))
        : '';
    const history = stats.history || {};
    const lk =
      stats.lastPlayedDate === today && stats.lastPuzzleNum !== null
        ? String(stats.lastPuzzleNum)
        : '';
    let todayResult =
      (lk && !lk.startsWith('bit_') && history[lk]) ||
      (activePuzzleKey && !activePuzzleKey.startsWith('bit_') && history[activePuzzleKey]) ||
      null;
    let totalDistributed = 0;
    let bestTimeSec = null;
    let totalTimeSec = 0;
    let timedWins = 0;
    Object.keys(history).forEach((k) => {
      if (typeof k === 'string' && k.startsWith('bit_')) return;
      const entry = history[k];
      if (!todayResult && entry?.date === today) todayResult = entry;
      const bucket = classifyStatsBucket(gameId, entry);
      if (bucket && Object.prototype.hasOwnProperty.call(counts, bucket)) {
        counts[bucket]++;
        totalDistributed++;
      }
      if (entry && (entry.won === true || entry.outcome === 'win')) {
        const t = Number(entry.solveTimeSec);
        if (Number.isFinite(t) && t > 0) {
          const sec = Math.round(t);
          if (bestTimeSec === null || sec < bestTimeSec) bestTimeSec = sec;
          totalTimeSec += sec;
          timedWins++;
        }
      }
    });
    const hasPlayedToday = stats.lastPlayedDate === today || Boolean(todayResult);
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
      lastPuzzleNum: stats.lastPuzzleNum,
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
    const isEs = isSpanishLocale();
    const lang = isEs ? 'es' : 'en';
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
        color: regEntry.color || '#00f0ff',
        href: FootyDailyProgress.resolveGameUrl(regEntry, { context: 'hub', lang }),
        status,
        data,
      };
    });

    const winPct = totalPlayed > 0 ? Math.round((totalWon / totalPlayed) * 100) : 0;
    const streakMetrics = computeArcadeStreakMetrics(rawRecords, referenceDate);
    const arcadeStreak = streakMetrics.currentArcadeStreak;
    const bestArcadeStreak = streakMetrics.bestArcadeStreak;
    const isStreakAtRisk = arcadeStreak >= 2 && playedTodayCount === 0;

    return {
      totalPlayed,
      totalWon,
      winPct,
      arcadeStreak,
      currentArcadeStreak: arcadeStreak,
      bestArcadeStreak,
      streakFreezes: streakMetrics.freezes,
      maxStreakFreezes: streakMetrics.maxFreezes,
      isStreakAtRisk,
      bestGameStreak,
      playedTodayCount,
      totalGames: games.length,
      games,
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
      modal.className = 'hidden';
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

  function renderSpeedRowHtml(data, isEs, idPrefix = 'stats') {
    const bestTimeLabel = statsT('stats_best_time', isEs ? 'Mejor Tiempo' : 'Best Time');
    const avgTimeLabel = statsT('stats_avg_time', isEs ? 'Tiempo Medio' : 'Avg Time');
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

  function getLobbyStatusMeta(status, isEs) {
    if (status === 'won') {
      return {
        label: isEs ? 'Ganado' : 'Won',
        cls: 'fa-status-badge-won',
      };
    }
    if (status === 'partial') {
      return {
        label: isEs ? 'Parcial' : 'Partial',
        cls: 'fa-status-badge-partial',
      };
    }
    if (status === 'loss') {
      return {
        label: statsT('stats_missed', isEs ? 'Fallado' : 'Missed'),
        cls: 'fa-status-badge-loss',
      };
    }
    if (status === 'in_progress') {
      return {
        label: statsT('pf_in_progress', isEs ? 'En curso' : 'In Progress'),
        cls: 'fa-status-badge-in-progress',
      };
    }
    return {
      label: isEs ? 'Sin jugar' : 'Unplayed',
      cls: 'fa-lobby-status-unplayed',
    };
  }

  function renderLobbyDetailHtml(lobbyData, selectedGameId, isEs) {
    const backLabel = statsT('all_games', isEs ? 'Todos los Juegos' : 'All Games');
    const playNowLabel = isEs ? 'Jugar' : 'Play';

    if (!selectedGameId && lobbyData.totalPlayed === 0) {
      const emptyTitle = isEs ? 'Aún no has completado puzzles' : 'No puzzles completed yet';
      const emptyDesc = isEs
        ? 'Juega cualquier reto diario para seguir tus victorias, rachas y puntuaciones.'
        : 'Play any daily challenge to track your win rates, streaks, and score distributions.';
      const startFirstLabel = isEs ? 'Jugar Primer Reto' : 'Start First Challenge';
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
    const statusMeta = getLobbyStatusMeta(game.status, isEs);
    const todayPrefix = isEs ? 'Hoy' : 'Today';
    const playedLabel = statsT('played', isEs ? 'Jugadas' : 'Played');
    const winPctLabel = statsT('win_pct', isEs ? '% Victoria' : 'Win %');
    const streakLabel = statsT('streak', isEs ? 'Racha' : 'Streak');
    const bestShortLabel = isEs ? 'Mejor' : 'Best';
    const distTitle = statsT(
      d.isClueGame ? 'stats_clue_distribution' : 'stats_score_distribution',
      d.isClueGame
        ? isEs
          ? 'Distribución de Pistas'
          : 'Clue Distribution'
        : isEs
          ? 'Distribución de Puntuación'
          : 'Score Distribution'
    );
    const emptyStateText = statsT(
      'stats_empty_state',
      isEs
        ? 'Completa el puzzle de hoy para ver tu distribución de puntuaciones.'
        : "Complete today's puzzle to see your score distribution."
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
      renderSpeedRowHtml(d, isEs, 'stats-lobby') +
      `<div class="fa-lobby-detail-dist">` +
      `<h4 class="fa-stats-dist-title">${escapeStatsHtml(distTitle)}</h4>` +
      renderDistributionBarsHtml(d, emptyStateText, 'stats-lobby') +
      `</div></div>`
    );
  }

  function renderTrophyShelfHtml(shelf, isEs) {
    const unlockedLabel = statsT('m_un', isEs ? 'DESBLOQUEADO' : 'UNLOCKED');
    const shareLabel = statsT('share', isEs ? 'Compartir' : 'Share');
    const shareAriaPrefix = statsT('m_sb', isEs ? 'Compartir Logro' : 'Share Badge');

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

  function openLobbyStatsModal(triggerEl, opts = {}) {
    const isEs = isSpanishLocale();
    const lobbyData = computeLobbyStatsData();
    const trophyData = getTrophyShelfData({ lang: isEs ? 'es' : 'en' });
    const initialView = opts?.view === 'trophies' ? 'trophies' : 'overview';
    const defaultSelectedId =
      lobbyData.totalPlayed > 0
        ? (lobbyData.games.find((g) => g.data.played > 0) || lobbyData.games[0]).id
        : null;

    lobbyModalState = {
      lobbyData,
      trophyData,
      activeView: initialView,
      selectedGameId: defaultSelectedId,
      isDrillDown: false,
      isEs,
    };

    const title = isEs ? 'Estadísticas Arcade' : 'Arcade Statistics';
    const subtitle = isEs ? 'Los 12 Modos Diarios' : 'All 12 Daily Modes';
    const closeAria = statsT('stats_close_aria', isEs ? 'Cerrar estadísticas' : 'Close statistics');
    const closeText = statsT('pwa_close_label', isEs ? 'Cerrar' : 'Close');
    const playedLabel = statsT('played', isEs ? 'Jugadas' : 'Played');
    const winPctLabel = statsT('win_pct', isEs ? '% Victoria' : 'Win %');
    const streakLabel = statsT('streak', isEs ? 'Racha' : 'Streak');
    const arcadeStreakLabel = statsT('played_streak', isEs ? 'Racha Jugada' : 'Played Streak');
    const bestArcadeStreakLabel = statsT(
      'best_played_streak',
      isEs ? 'Mejor Racha Jugada' : 'Best Played Streak'
    );
    const bestGameStreakLabel = statsT(
      'best_win_streak',
      isEs ? 'Mejor Racha Ganada' : 'Best Win Streak'
    );
    const backupBtnLabel = statsT(
      'stats_backup_btn',
      isEs ? 'Copia / Restaurar' : 'Backup / Restore'
    );
    const detailFallbackLabel = statsT(
      'stats_title',
      isEs ? 'Estadísticas del juego' : 'Game statistics'
    );
    const playedShort = isEs ? 'jug.' : 'played';
    const bestShort = isEs ? 'Mejor' : 'Best';
    const playNowLabel = isEs ? 'Jugar' : 'Play';
    const nextPuzzleLabel = statsT('next_puzzle_in', isEs ? 'Próximo puzzle en' : 'Next puzzle in');

    const freezeBadgeHtml =
      lobbyData.streakFreezes > 0
        ? `<span class="fa-stats-freeze-pill" id="stats-val-freezes" title="${escapeStatsHtml(
            isEs ? 'Escudos de Racha disponibles' : 'Streak Freezes available'
          )}">❄️ ${lobbyData.streakFreezes}/${lobbyData.maxStreakFreezes}</span>`
        : '';

    const summaryHtml = [
      ['played', lobbyData.totalPlayed, playedLabel, '', ''],
      ['winpct', `${lobbyData.winPct}%`, winPctLabel, '', ''],
      ['arcadestreak', lobbyData.arcadeStreak, arcadeStreakLabel, '', freezeBadgeHtml],
      ['bestarcadestreak', lobbyData.bestArcadeStreak, bestArcadeStreakLabel, ' is-accent', ''],
      ['bestgamestreak', lobbyData.bestGameStreak, bestGameStreakLabel, ' is-accent', ''],
    ]
      .map(
        ([k, v, lbl, x, extra]) =>
          `<div class="fa-stats-metric${x ? ' is-accent-col' : ''}"><span id="stats-val-${k}" class="font-headline fa-stats-metric-val${x}">${v}</span><span class="fa-stats-metric-label">${escapeStatsHtml(lbl)}</span>${extra}</div>`
      )
      .join('');

    const showRiskBanner = lobbyData.isStreakAtRisk && !isStreakRiskDismissedToday();
    const resetInfo = showRiskBanner ? formatLocalUtcResetTime({ isEs }) : null;
    const riskTitle = showRiskBanner
      ? statsT(
          'streak_risk_title',
          { count: lobbyData.arcadeStreak },
          isEs
            ? `¡Tu racha de ${lobbyData.arcadeStreak} días está en riesgo!`
            : `Your ${lobbyData.arcadeStreak}-day Played Streak is at risk!`
        )
      : '';
    const riskDesc = showRiskBanner
      ? statsT(
          'streak_risk_desc',
          { resetTime: resetInfo.label },
          isEs
            ? `Completa 1 juego hoy antes de ${resetInfo.label}.`
            : `Complete 1 game today before ${resetInfo.label}.`
        )
      : '';
    const riskFreezeNote =
      showRiskBanner && lobbyData.streakFreezes > 0
        ? ` · ❄️ ${statsT(
            'streak_risk_freeze_note',
            { count: lobbyData.streakFreezes },
            isEs
              ? `${lobbyData.streakFreezes} escudo${lobbyData.streakFreezes > 1 ? 's' : ''} listo${lobbyData.streakFreezes > 1 ? 's' : ''}`
              : `${lobbyData.streakFreezes} freeze${lobbyData.streakFreezes > 1 ? 's' : ''} ready`
          )}`
        : '';
    const riskBannerHtml = showRiskBanner
      ? `<div id="stats-streak-risk-banner" class="fa-streak-risk-banner fa-streak-risk-banner--stats" role="status">` +
        `<div class="fa-streak-risk-copy"><strong class="fa-streak-risk-title">🔥 ${escapeStatsHtml(riskTitle)}</strong>` +
        `<span class="fa-streak-risk-desc">${escapeStatsHtml(riskDesc + riskFreezeNote)}</span></div>` +
        `<button type="button" id="stats-streak-risk-dismiss-btn" class="fa-streak-risk-dismiss" aria-label="${escapeStatsHtml(
          statsT(
            'streak_risk_dismiss_aria',
            isEs ? 'Ocultar aviso de racha' : 'Dismiss streak alert'
          )
        )}">${statsSvg(16, 2.2, ICON_CLOSE)}</button></div>`
      : '';

    const rowsHtml = lobbyData.games
      .map((game) => {
        const d = game.data;
        const isSelected = lobbyModalState.selectedGameId === game.id;
        const statusMeta = getLobbyStatusMeta(game.status, isEs);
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
      isEs
    );
    const initialDetailNameAttr = initialDetailHtml.includes('id="stats-lobby-detail-title"')
      ? 'aria-labelledby="stats-lobby-detail-title"'
      : `aria-label="${escapeStatsHtml(detailFallbackLabel)}"`;
    const overviewTabLabel = statsT('m_ov', isEs ? 'Resumen' : 'Overview');
    const trophyTabLabel = statsT('m_tr', isEs ? 'Vitrina' : 'Trophy Shelf');
    const tabsAria = statsT('stats_title', isEs ? 'Estadísticas' : 'Statistics');
    const badgesCountLabel = statsT(
      'm_ct',
      { unlocked: trophyData.unlockedCount, total: trophyData.totalCount },
      isEs
        ? `${trophyData.unlockedCount} / ${trophyData.totalCount} Logros Desbloqueados`
        : `${trophyData.unlockedCount} / ${trophyData.totalCount} Badges Unlocked`
    );
    const isTrophyInitial = initialView === 'trophies';
    const trophyShelfHtml = renderTrophyShelfHtml(trophyData, isEs);

    modal.innerHTML =
      `<section class="fa-modal-card fa-stats-card fa-stats-card--lobby${emptyCardCls}${isTrophyInitial ? ' is-trophy-view' : ''}" data-stats-game="lobby" data-lobby-view="${initialView}">` +
      `<div class="fa-stats-header fa-lobby-stats-header"><div><h2 id="stats-modal-title" class="font-headline fa-stats-title">${escapeStatsHtml(title)}</h2>` +
      `<p class="fa-stats-subtitle">${escapeStatsHtml(subtitle)}</p></div>` +
      `<div class="fa-lobby-header-controls">` +
      `<div class="fa-lobby-view-tabs" role="tablist" aria-label="${escapeStatsHtml(tabsAria)}">` +
      `<button id="stats-tab-overview" type="button" role="tab" aria-selected="${isTrophyInitial ? 'false' : 'true'}" aria-controls="stats-lobby-body" class="fa-lobby-view-tab${isTrophyInitial ? '' : ' is-active'}" data-lobby-tab="overview">${escapeStatsHtml(overviewTabLabel)}</button>` +
      `<button id="stats-tab-trophies" type="button" role="tab" aria-selected="${isTrophyInitial ? 'true' : 'false'}" aria-controls="stats-trophy-shelf" class="fa-lobby-view-tab${isTrophyInitial ? ' is-active' : ''}" data-lobby-tab="trophies">${escapeStatsHtml(trophyTabLabel)}</button>` +
      `</div>` +
      `<button id="stats-close-btn" type="button" class="fa-stats-close-btn" aria-label="${escapeStatsHtml(closeAria)}">${statsSvg(20, 2, ICON_CLOSE)}</button></div></div>` +
      riskBannerHtml +
      `<div class="fa-stats-strip fa-lobby-stats-strip fa-lobby-stats-strip--5" role="group" aria-label="${escapeStatsHtml(title)}">${summaryHtml}` +
      `<div class="fa-lobby-badges-summary-row"><span id="stats-badges-count-pill" class="fa-lobby-badges-count-pill">${escapeStatsHtml(badgesCountLabel)}</span></div></div>` +
      `<div class="fa-lobby-stats-body${isTrophyInitial ? ' hidden' : ''}" id="stats-lobby-body" role="tabpanel" aria-labelledby="stats-tab-overview">` +
      `<div class="fa-lobby-stats-list" id="stats-lobby-list" role="region" aria-label="${escapeStatsHtml(subtitle)}">${rowsHtml}</div>` +
      `<div class="fa-lobby-stats-detail" id="stats-lobby-detail" role="region" ${initialDetailNameAttr}>${initialDetailHtml}</div>` +
      `</div>` +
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
        const detailHtml = renderLobbyDetailHtml(lobbyData, gameId, isEs);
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
          const statusMeta = getLobbyStatusMeta(selectedGame.status, isEs);
          const announcement = isEs
            ? `Estadísticas de ${selectedGame.name}: ${d.played} jugadas, ${d.winPct}% victoria, ${statusMeta.label}`
            : `${selectedGame.name} statistics: ${d.played} played, ${d.winPct}% win rate, ${statusMeta.label}`;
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
      modal.querySelector('#stats-streak-risk-banner')?.remove?.();
      $id('fa-streak-risk-banner')?.remove?.();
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

    const bodyEl = $id('stats-lobby-body') || modal.querySelector?.('#stats-lobby-body');
    bodyEl?.addEventListener?.('click', (e) => {
      const ctaLink = e?.target?.closest?.('a[data-lobby-cta-game]');
      if (!ctaLink) return;
      const toGame = ctaLink.getAttribute('data-lobby-cta-game');
      if (!toGame) return;
      const surface = ctaLink.getAttribute('data-lobby-cta-surface') || 'modal';
      trackEvent('stats_modal_game_click', {
        game_id: 'lobby',
        from_game: 'lobby',
        to_game: toGame,
        useBeacon: true,
        extraDetails: `surface: ${surface}`,
      });
    });

    const setLobbyView = (nextView) => {
      if (!lobbyModalState) return;
      const view = nextView === 'trophies' ? 'trophies' : 'overview';
      lobbyModalState.activeView = view;
      const card = modal.querySelector('.fa-stats-card--lobby');
      card?.setAttribute?.('data-lobby-view', view);
      card?.classList?.toggle?.('is-trophy-view', view === 'trophies');
      const overviewBtn = modal.querySelector('#stats-tab-overview');
      const trophyBtn = modal.querySelector('#stats-tab-trophies');
      overviewBtn?.classList?.toggle?.('is-active', view === 'overview');
      overviewBtn?.setAttribute?.('aria-selected', view === 'overview' ? 'true' : 'false');
      trophyBtn?.classList?.toggle?.('is-active', view === 'trophies');
      trophyBtn?.setAttribute?.('aria-selected', view === 'trophies' ? 'true' : 'false');
      const overviewPanel = $id('stats-lobby-body') || modal.querySelector?.('#stats-lobby-body');
      const trophyPanel = $id('stats-trophy-shelf') || modal.querySelector?.('#stats-trophy-shelf');
      overviewPanel?.classList?.toggle?.('hidden', view !== 'overview');
      trophyPanel?.classList?.toggle?.('hidden', view !== 'trophies');
      trackEvent('stats_modal_view_switch', { game_id: 'lobby', target: view });
    };

    const tabOverviewBtn = modal.querySelector('#stats-tab-overview');
    const tabTrophiesBtn = modal.querySelector('#stats-tab-trophies');
    tabOverviewBtn?.addEventListener('click', () => setLobbyView('overview'));
    tabTrophiesBtn?.addEventListener('click', () => setLobbyView('trophies'));
    const tablistEl = modal.querySelector('.fa-lobby-view-tabs');
    tablistEl?.addEventListener?.('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault?.();
        const targetView = lobbyModalState?.activeView === 'trophies' ? 'overview' : 'trophies';
        setLobbyView(targetView);
        (targetView === 'trophies' ? tabTrophiesBtn : tabOverviewBtn)?.focus?.();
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
      shareBtn.textContent = statsT('img_wait', isEs ? 'CREANDO...' : 'CREATING...');
      Promise.resolve(
        shareMilestoneCard(badgeId, { lang: isEs ? 'es' : 'en', shareSurface: 'trophy_shelf' })
      )
        .then((res) => {
          if (res && res.method !== 'error' && res.method !== 'cancelled') {
            shareBtn.textContent = statsT('img_saved', isEs ? '¡LISTO!' : 'SAVED!');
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

    stopStatsCountdown();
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

    modal.classList.remove('hidden');
    FootyDialog.open(modal, {
      triggerEl: triggerEl || $id('stats-btn') || $id('lobby-stats-btn'),
      labelledBy: 'stats-modal-title',
      onRequestClose: closeStatsModal,
    });
    trackEvent('stats_modal_open', { game_id: 'lobby' });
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

    const speedRowHtml = renderSpeedRowHtml(data, isEs, 'stats');
    const benchTitle = statsT('b_t', isEs ? 'Comunidad de Hoy' : "Today's Community");
    const communityAvgLabel = statsT('b_ca', isEs ? 'Media Global' : 'Community Avg');

    modal.innerHTML =
      `<section class="fa-modal-card fa-stats-card" data-stats-game="${escapeStatsHtml(gameId)}"${leagueAttr}>` +
      `<div class="fa-stats-header"><div><h2 id="stats-modal-title" class="font-headline fa-stats-title">${escapeStatsHtml(gameTitle)}</h2>` +
      `<p class="fa-stats-subtitle">${escapeStatsHtml(modalSubtitle)}</p></div>` +
      `<button id="stats-close-btn" type="button" class="fa-stats-close-btn" aria-label="${escapeStatsHtml(closeAria)}">${statsSvg(20, 2, ICON_CLOSE)}</button></div>` +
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
        fetchDailyBenchmark(gameId, todayPuzzleNum, { surface: 'stats_modal' }).then((bench) => {
          if (benchReqSeq !== statsBenchmarkSeq || !bench) return;
          const benchEl =
            $id('stats-community-benchmark') || modal.querySelector?.('#stats-community-benchmark');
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
            locale: isEs ? 'es' : 'en',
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
        });
      }
    }
  }

  function initStatsModal() {
    if (typeof document === 'undefined') return;
    const gameId = resolveStatsGameId();
    if (!gameId || $id('stats-btn')) return;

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
  // Client-side recurring daily calendar reminders (.ics RFC 5545 + Google Calendar deep link)

  const REMINDER_PREFS_STORAGE_KEY = 'footy_v2_reminder_prefs';
  const DEFAULT_REMINDER_TIME = '09:00';
  const REMINDER_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
  const REMINDER_DURATION_MINUTES = 15;
  const ICS_FILENAME = 'playmaker-daily-reminder.ics';
  let _memoryReminderPrefs = null;

  function normalizeReminderTime(raw) {
    const s = typeof raw === 'string' ? raw.trim() : '';
    return REMINDER_TIME_RE.test(s) ? s : DEFAULT_REMINDER_TIME;
  }

  function _normalizeReminderPrefs(raw) {
    return {
      time: normalizeReminderTime(raw?.time),
      addedAt: typeof raw?.addedAt === 'string' && raw.addedAt ? raw.addedAt : null,
    };
  }

  function getReminderPrefs() {
    try {
      const raw =
        typeof localStorage !== 'undefined' && localStorage?.getItem(REMINDER_PREFS_STORAGE_KEY);
      if (raw) return { ...(_memoryReminderPrefs = _normalizeReminderPrefs(JSON.parse(raw))) };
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

  function getReminderSiteUrl(isEs = isSpanishLocale(), opts = {}) {
    const base = isEs ? 'https://playmaker.best/es/' : 'https://playmaker.best/';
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
    const isEs = typeof opts.isEs === 'boolean' ? opts.isEs : isSpanishLocale();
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
        localTime = new Intl.DateTimeFormat(isEs ? 'es-ES' : 'en-US', fmtOpts).format(
          nextUtcMidnight
        );
      }
    } catch (_) {
      localTime = `${_p2(nextUtcMidnight.getHours())}:${_p2(nextUtcMidnight.getMinutes())}`;
    }
    const label = localTime
      ? isEs
        ? `00:00 UTC (${localTime} hora local)`
        : `00:00 UTC (${localTime} local)`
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
    const isEs = typeof opts.isEs === 'boolean' ? opts.isEs : isSpanishLocale();
    const url =
      opts.url ||
      getReminderSiteUrl(isEs, {
        utm_content: opts.utm_content ?? opts.utmContent ?? defaultUtmContent,
      });
    const title =
      opts.title ||
      (isEs ? 'Playmaker Trivia Diario de Fútbol' : 'Playmaker Daily Football Trivia');
    const resetInfo = formatLocalUtcResetTime({
      isEs,
      timeZone: opts.timeZone,
      now: opts.now,
    });
    const description =
      opts.description ||
      (isEs
        ? `Juega los 12 retos diarios antes de ${resetInfo.label}: ${url}`
        : `Play today's 12 daily games before ${resetInfo.label}: ${url}`);
    return {
      isEs,
      url,
      title,
      description,
      timeZone: resetInfo.timeZone,
      resetLabel: resetInfo.label,
    };
  }

  function buildDailyReminderIcs(opts = {}) {
    const { isEs, url, title, description, timeZone } = _resolveReminderCopy(opts, 'ics');
    const { base, start, end } = _resolveReminderDates(
      opts.time ?? getReminderPrefs().time,
      opts.now
    );
    const dtStartLine = timeZone
      ? `DTSTART;TZID=${timeZone}:${_fmtDt(start)}`
      : `DTSTART:${_fmtDt(start)}`;
    const dtEndLine = timeZone ? `DTEND;TZID=${timeZone}:${_fmtDt(end)}` : `DTEND:${_fmtDt(end)}`;
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Playmaker//Daily Football Trivia Reminders//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      ...(timeZone ? [`X-WR-TIMEZONE:${timeZone}`] : []),
      'BEGIN:VEVENT',
      `UID:playmaker-daily-reminder-${isEs ? 'es' : 'en'}@playmaker.best`,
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
    const snake = typeof opts?.entry_source === 'string' ? opts.entry_source.trim() : '';
    if (snake) return snake;
    const camel = typeof opts?.entrySource === 'string' ? opts.entrySource.trim() : '';
    return camel;
  }

  function downloadDailyReminderIcs(opts = {}) {
    const isEs = typeof opts.isEs === 'boolean' ? opts.isEs : isSpanishLocale();
    const time = normalizeReminderTime(opts.time ?? getReminderPrefs().time);
    const ics = buildDailyReminderIcs({ ...opts, time, isEs });
    setReminderPrefs({ time, addedAt: new Date().toISOString() });

    if (
      typeof document !== 'undefined' &&
      typeof Blob === 'function' &&
      typeof URL !== 'undefined'
    ) {
      const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
      const objectUrl = URL.createObjectURL?.(blob);
      if (objectUrl) {
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = ICS_FILENAME;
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

    FootyAnnouncer.announce(
      isEs ? 'Recordatorio diario descargado.' : 'Daily reminder downloaded.',
      'polite'
    );
    const entrySource = _resolveEntrySource(opts);
    const eventParams = { method: 'ics', value: time };
    if (entrySource) eventParams.entry_source = entrySource;
    trackEvent('daily_reminder_ics_download', eventParams);
    return ics;
  }

  function openGoogleCalendarReminder(opts = {}) {
    const isEs = typeof opts.isEs === 'boolean' ? opts.isEs : isSpanishLocale();
    const time = normalizeReminderTime(opts.time ?? getReminderPrefs().time);
    const gcalUrl = buildGoogleCalendarUrl({ ...opts, time, isEs });
    setReminderPrefs({ time, addedAt: new Date().toISOString() });

    if (!opts.skipOpen && typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(gcalUrl, '_blank', 'noopener,noreferrer');
    }

    FootyAnnouncer.announce(
      isEs ? 'Abriendo Google Calendar.' : 'Opening Google Calendar.',
      'polite'
    );
    const entrySource = _resolveEntrySource(opts);
    const eventParams = { method: 'gcal', value: time };
    if (entrySource) eventParams.entry_source = entrySource;
    trackEvent('daily_reminder_gcal_click', eventParams);
    return gcalUrl;
  }

  // ── Module: src/footy-ui/js/backup.js ──
  // Zero-sign-up client-side Backup & Restore (compact URL-safe base64 code + JSON export/import)

  const _BACKUP_ARCADE_STREAK_KEY = 'footy_v2_arcade_streak';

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
    if (typeof key !== 'string' || !key.startsWith('footy_v2_') || FORBIDDEN_KEYS.has(key)) {
      return false;
    }
    if (ALLOWED_STATIC_KEYS.has(key)) return true;
    const rawId = key.slice('footy_v2_'.length);
    if (ALLOWED_GAME_IDS.has(rawId)) return true;
    const leagueMatch = LEAGUE_KEY_RE.exec(key);
    if (leagueMatch && ALLOWED_GAME_IDS.has(leagueMatch[1])) return true;
    return false;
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

  function exportBackupPayload() {
    const keys = {};
    if (typeof localStorage !== 'undefined') {
      const candidates = new Set([...ALLOWED_STATIC_KEYS]);
      for (const id of ALLOWED_GAME_IDS) candidates.add(`footy_v2_${id}`);
      try {
        if (typeof localStorage.length === 'number' && typeof localStorage.key === 'function') {
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (isAllowedBackupKey(k)) candidates.add(k);
          }
        }
      } catch (_) {}

      for (const key of Array.from(candidates).sort()) {
        if (!isAllowedBackupKey(key)) continue;
        try {
          const raw = localStorage.getItem(key);
          if (!raw) continue;
          const parsed = JSON.parse(raw);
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

  function restoreBackup(rawInput, opts = {}) {
    const mode = opts.mode === 'replace' ? 'replace' : 'merge';
    const validation = parseAndValidateBackup(rawInput);
    if (!validation.ok) return validation;
    if (typeof localStorage === 'undefined') {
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
        let nextVal = incomingVal;
        if (mode === 'merge') {
          let existingVal = null;
          try {
            const raw = localStorage.getItem(key);
            if (raw) existingVal = JSON.parse(raw);
          } catch (_) {}
          if (existingVal && backupIsPlainObj(existingVal)) {
            if (key === 'footy_v2_display_prefs' || key === 'footy_v2_reminder_prefs') {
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
        saveArcadeStreakState({
          ...baseArcade,
          current: metrics.currentArcadeStreak,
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
  const _SETTINGS_ICON_COPY = 'M8 8h12v12H8zM4 16V4h12';
  const _SETTINGS_ICON_DOWNLOAD =
    'M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2';
  const _SETTINGS_ICON_UPLOAD = 'M12 15V3m0 0-4 4m4-4 4 4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2';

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

  function openSettingsModal(triggerEl, opts = {}) {
    if (typeof document === 'undefined' || !document.body) return;
    const modal = _ensureSettingsModal();
    const prefs = getDisplayPrefs();
    const reminderPrefs = getReminderPrefs();
    const isEs = isSpanishLocale();
    const esc = escapeStatsHtml;
    const initialGcalUrl = buildGoogleCalendarUrl({ time: reminderPrefs.time, isEs });
    const resetInfo = formatLocalUtcResetTime({ isEs });
    const reminderDesc = _tKey(
      'rem_desc_local',
      isEs
        ? `Elige cuándo recibir aviso antes del reinicio ${resetInfo.label}`
        : `Choose when to get reminded before the ${resetInfo.label} reset`,
      { resetTime: resetInfo.label }
    );

    const renderRow = (prefix, toggleId, checked, label, desc) =>
      `<div class="fa-settings-row"><div class="fa-settings-copy">` +
      `<span id="fa-setting-${prefix}-label" class="fa-settings-row-label">${esc(label)}</span>` +
      `<span id="fa-setting-${prefix}-desc" class="fa-settings-row-desc">${esc(desc)}</span>` +
      `</div><button type="button" id="${toggleId}" class="fa-switch" role="switch" aria-checked="${checked ? 'true' : 'false'}" aria-labelledby="fa-setting-${prefix}-label" aria-describedby="fa-setting-${prefix}-desc"><span class="fa-switch-thumb" aria-hidden="true"></span></button></div>`;

    const backupTitle = _tKey(
      'backup_section_title',
      isEs ? 'COPIA DE SEGURIDAD Y RESTAURACIÓN' : 'BACKUP & RESTORE'
    );
    const backupDesc = _tKey(
      'backup_desc',
      isEs
        ? 'Guarda o mueve tu historial y rachas entre dispositivos sin crear cuenta.'
        : 'Save or move your game history and streaks across devices with no account.'
    );
    const copyCodeLbl = _tKey('backup_copy_code', isEs ? 'Copiar Código' : 'Copy Backup Code');
    const exportJsonLbl = _tKey('backup_export_json', isEs ? 'Exportar JSON' : 'Export JSON');
    const importFileLbl = _tKey('backup_import_file', isEs ? 'Importar JSON' : 'Import JSON');
    const pastePlaceholder = _tKey(
      'backup_paste_placeholder',
      isEs ? 'Pega aquí tu código PM1... o JSON de copia' : 'Paste PM1... backup code or JSON here'
    );
    const mergeModeLbl = _tKey('backup_mode_merge', isEs ? 'Combinar por fecha' : 'Merge by date');
    const replaceModeLbl = _tKey('backup_mode_replace', isEs ? 'Reemplazar todo' : 'Replace all');
    const restoreBtnLbl = _tKey('backup_restore_btn', isEs ? 'Restaurar Datos' : 'Restore Data');

    modal.innerHTML =
      `<div class="fa-settings-card"><div class="fa-settings-header"><div>` +
      `<h2 id="fa-settings-modal-title" class="fa-settings-title font-headline">${esc(_tKey('settings_title', isEs ? 'Ajustes' : 'Settings'))}</h2>` +
      `<p class="fa-settings-subtitle">${esc(_tKey('settings_subtitle', isEs ? 'PREFERENCIAS DE PANTALLA' : 'DISPLAY PREFERENCES'))}</p>` +
      `</div><button type="button" id="fa-settings-close-btn" class="fa-settings-close-btn" aria-label="${esc(_tKey('settings_close_aria', isEs ? 'Cerrar ajustes' : 'Close settings'))}">` +
      faIconSvg(ICON_CLOSE, 20, '', '', 2.25) +
      `</button></div><div class="fa-settings-list">` +
      renderRow(
        'dark',
        'fa-toggle-dark-theme',
        prefs.theme === 'dark',
        _tKey('settings_dark_theme_label', isEs ? 'Tema Oscuro' : 'Dark Theme'),
        _tKey(
          'settings_dark_theme_desc',
          isEs
            ? 'Usa una superficie oscura. Desactívalo para el Modo Claro.'
            : 'Use a dark stadium surface. Turn off for Light Mode.'
        )
      ) +
      renderRow(
        'hc',
        'fa-toggle-high-contrast',
        prefs.contrast === 'high',
        _tKey('settings_high_contrast_label', isEs ? 'Modo Alto Contraste' : 'High Contrast Mode'),
        _tKey(
          'settings_high_contrast_desc',
          isEs
            ? 'Para mejor visión del color. Usa naranja y azul cielo en estados y resultados.'
            : 'For improved color vision. Uses orange and sky blue for states and shared grids.'
        )
      ) +
      renderRow(
        'sfx',
        'fa-toggle-sound-effects',
        prefs.sound !== 'off',
        _tKey('sfx_label', isEs ? 'Efectos de Sonido' : 'Sound Effects'),
        _tKey('sfx_desc', isEs ? 'Sonidos y háptica al jugar.' : 'Audio cues & haptics.')
      ) +
      `</div><div class="fa-settings-section fa-reminders-section">` +
      `<h3 class="fa-settings-section-title">${esc(_tKey('rem_sub', isEs ? 'RECORDATORIOS DIARIOS' : 'DAILY REMINDERS'))}</h3>` +
      `<div class="fa-settings-row fa-reminder-time-row"><div class="fa-settings-copy">` +
      `<label for="fa-reminder-time-input" id="fa-setting-reminder-label" class="fa-settings-row-label">${esc(_tKey('rem_lbl', isEs ? 'Hora del Recordatorio Diario' : 'Daily Reminder Time'))}</label>` +
      `<span id="fa-setting-reminder-desc" class="fa-settings-row-desc">${esc(reminderDesc)}</span>` +
      `</div><input type="time" id="fa-reminder-time-input" class="fa-reminder-time-input" value="${esc(reminderPrefs.time)}" aria-labelledby="fa-setting-reminder-label" aria-describedby="fa-setting-reminder-desc" /></div>` +
      `<div class="fa-reminder-actions">` +
      `<button type="button" id="fa-reminder-ics-btn" class="fa-reminder-btn fa-reminder-btn--primary">${faIconSvg(ICON_CALENDAR, 15, 'shrink-0')}<span>${esc(_tKey('rem_ics', isEs ? 'Descargar .ics' : 'Download .ics'))}</span></button>` +
      `<a id="fa-reminder-gcal-btn" href="${esc(initialGcalUrl)}" target="_blank" rel="noopener noreferrer" class="fa-reminder-btn fa-reminder-btn--secondary">${faIconSvg(ICON_EXTERNAL_LINK, 15, 'shrink-0')}<span>Google Calendar</span></a>` +
      `</div><p class="fa-reminder-caption">${esc(_tKey('rem_cap', isEs ? 'Compatible con Apple, Google Calendar y Outlook. Sin cuenta.' : 'Works with Apple Calendar, Google Calendar, and Outlook. No account needed.'))}</p>` +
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
      `<input type="file" id="fa-backup-file-input" class="fa-sr-only" accept=".json,application/json" />` +
      `</div>` +
      `<p id="fa-backup-status" class="fa-backup-status hidden" role="status" aria-live="polite"></p>` +
      `</div></div></div>`;

    modal.querySelector('#fa-settings-close-btn')?.addEventListener('click', closeSettingsModal);

    const timeInput = modal.querySelector('#fa-reminder-time-input');
    const icsBtn = modal.querySelector('#fa-reminder-ics-btn');
    const gcalBtn = modal.querySelector('#fa-reminder-gcal-btn');

    const triggerId = triggerEl?.id || '';
    const entry_source =
      {
        'fa-modal-reminder-btn': 'result_modal_reminder_cta',
        'fa-settings-btn': 'header_settings_btn',
        'stats-lobby-backup-btn': 'stats_modal_backup_btn',
      }[triggerId] ||
      triggerId ||
      'programmatic';
    let lastCommittedTime = reminderPrefs.time;

    const syncReminderTime = (announce) => {
      const nextTime = normalizeReminderTime(timeInput?.value);
      if (timeInput && timeInput.value !== nextTime) timeInput.value = nextTime;
      setReminderPrefs({ time: nextTime });
      if (gcalBtn) gcalBtn.setAttribute('href', buildGoogleCalendarUrl({ time: nextTime, isEs }));
      if (announce) {
        FootyAnnouncer.announce(
          isEs ? `Hora fijada a las ${nextTime}.` : `Reminder time set to ${nextTime}.`,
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
      downloadDailyReminderIcs({ time: selectedTime, isEs, entry_source });
    });

    gcalBtn?.addEventListener('click', () => {
      const selectedTime = syncReminderTime(false);
      openGoogleCalendarReminder({ time: selectedTime, isEs, skipOpen: true, entry_source });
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
          showBackupStatus(
            _tKey(
              'backup_copied',
              isEs ? '¡Código de copia de seguridad copiado!' : 'Backup code copied to clipboard!'
            ),
            'success'
          );
          trackEvent('backup_export', { method: 'code', entry_source });
        };
        if (navigator?.clipboard?.writeText) {
          navigator.clipboard.writeText(code).then(onCopied, () => {
            if (backupInput) {
              backupInput.value = code;
              backupInput.select?.();
            }
            onCopied();
          });
        } else {
          if (backupInput) {
            backupInput.value = code;
            backupInput.select?.();
          }
          onCopied();
        }
      } catch (err) {
        showBackupStatus(
          err?.message ||
            (isEs ? 'Error al generar el código.' : 'Could not generate backup code.'),
          'error'
        );
      }
    });

    backupExportBtn?.addEventListener('click', () => {
      try {
        const { filename } = downloadBackupJson(exportBackupPayload());
        showBackupStatus(
          _tKey(
            'backup_exported_json',
            isEs ? `Copia descargada (${filename}).` : `Backup downloaded (${filename}).`,
            { filename }
          ),
          'success'
        );
        trackEvent('backup_export', { method: 'json', entry_source });
      } catch (err) {
        showBackupStatus(
          err?.message || (isEs ? 'Error al exportar JSON.' : 'Could not export JSON backup.'),
          'error'
        );
      }
    });

    const runRestoreFromText = (rawText) => {
      const mode = backupReplaceRadio?.checked ? 'replace' : 'merge';
      if (!String(rawText || '').trim()) {
        showBackupStatus(
          _tKey(
            'backup_error_empty',
            isEs
              ? 'Pega un código de copia o selecciona un archivo JSON.'
              : 'Paste a backup code or import a JSON file first.'
          ),
          'error'
        );
        return;
      }
      if (mode === 'replace' && !replaceConfirmed) {
        replaceConfirmed = true;
        showBackupStatus(
          _tKey(
            'backup_confirm_replace',
            isEs
              ? 'Pulsa "Restaurar Datos" de nuevo para confirmar el reemplazo total.'
              : 'Click "Restore Data" again to confirm replacing all local data.'
          ),
          'warn'
        );
        return;
      }
      replaceConfirmed = false;
      const res = restoreBackup(rawText, { mode });
      if (!res.ok) {
        showBackupStatus(
          res.error || (isEs ? 'Copia de seguridad no válida.' : 'Invalid backup payload.'),
          'error'
        );
        return;
      }
      if (backupInput) backupInput.value = '';
      applyDisplayPrefs(getDisplayPrefs());
      if (typeof window !== 'undefined' && window.FootyLobby) {
        window.FootyLobby.calculateGlobalStats?.();
        window.FootyLobby.renderDailyProgressStrip?.({ lang: isEs ? 'es' : 'en' });
      }
      showBackupStatus(
        _tKey(
          'backup_success',
          isEs
            ? `¡Datos restaurados (${res.keyCount} registros)!`
            : `Data restored (${res.keyCount} records)!`,
          { count: res.keyCount }
        ),
        'success'
      );
      trackEvent('backup_restore', { method: mode, value: res.keyCount, entry_source });
    };

    backupRestoreBtn?.addEventListener('click', () => {
      runRestoreFromText(backupInput?.value || '');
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
          const text = String(reader.result || '');
          if (backupInput) backupInput.value = text;
          runRestoreFromText(text);
        };
        reader.onerror = () => {
          showBackupStatus(
            isEs ? 'No se pudo leer el archivo JSON.' : 'Could not read the selected JSON file.',
            'error'
          );
        };
        reader.readAsText(file);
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
      () =>
        _tKey(
          'settings_dark_theme_on_announce',
          isEs ? 'Tema oscuro activado.' : 'Dark theme enabled.'
        ),
      () =>
        _tKey(
          'settings_dark_theme_off_announce',
          isEs ? 'Modo claro activado.' : 'Light mode enabled.'
        )
    );
    bindToggle(
      '#fa-toggle-high-contrast',
      'contrast',
      'high',
      'default',
      () =>
        _tKey(
          'settings_high_contrast_on_announce',
          isEs ? 'Modo de alto contraste activado.' : 'High contrast mode enabled.'
        ),
      () =>
        _tKey(
          'settings_high_contrast_off_announce',
          isEs ? 'Modo de alto contraste desactivado.' : 'High contrast mode disabled.'
        )
    );
    bindToggle(
      '#fa-toggle-sound-effects',
      'sound',
      'on',
      'off',
      () => _tKey('sfx_on', isEs ? 'Sonido activado.' : 'Sound on.'),
      () => _tKey('sfx_off', isEs ? 'Sonido desactivado.' : 'Sound off.')
    );

    modal.classList.remove('hidden');
    FootyDialog.open(modal, {
      triggerEl: triggerEl || $id('fa-settings-btn'),
      labelledBy: 'fa-settings-modal-title',
      onRequestClose: closeSettingsModal,
    });
    if (opts?.focusSection === 'backup') {
      const backupSec = modal.querySelector('#fa-backup-section');
      backupSec?.scrollIntoView?.({ behavior: 'auto', block: 'start' });
      modal.querySelector('#fa-backup-copy-btn')?.focus?.();
    }
    trackEvent('settings_modal_open', { entry_source });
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

  // ── Module: src/footy-ui/js/challenge-codec.js ──
  // Pure stateless URL challenge payload codec and display-name storage helpers

  const CHALLENGE_SCHEMA_VERSION = 2;
  const CHALLENGE_NAME_STORAGE_KEY = 'fa_challenge_name';
  const MAX_CHALLENGE_NAME_LEN = 16;
  const MAX_ENCODED_LEN = 220;
  const MAX_REASONABLE_SCORE = 100;
  const MAX_REASONABLE_LIVES = 20;
  const MAX_REASONABLE_RARITY = 10000;
  const MAX_REASONABLE_TIME_SEC = 86400;
  const MAX_REASONABLE_PUZZLE_NUM = 100000;
  const B64URL_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const OUTCOME_TO_CODE = { win: 'w', partial: 'p', loss: 'l' };
  const CODE_TO_OUTCOME = { w: 'win', p: 'partial', l: 'loss' };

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

  const isValidRarity = (r) => Number.isInteger(r) && r >= 0 && r <= MAX_REASONABLE_RARITY;
  const isValidTimeSec = (t) => Number.isInteger(t) && t >= 1 && t <= MAX_REASONABLE_TIME_SEC;
  const isValidGameId = (g) => typeof g === 'string' && /^[a-z0-9_]{2,32}$/.test(g);
  const isValidPuzzleNum = (p) => Number.isInteger(p) && p >= 1 && p <= MAX_REASONABLE_PUZZLE_NUM;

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
    if (payload.rarityScore != null && payload.rarityScore !== '') {
      const r = Number(payload.rarityScore);
      if (isValidRarity(r)) compact.r = r;
    }
    const rawTime = payload.solveTimeSec ?? payload.t;
    if (rawTime != null && rawTime !== '') {
      const t = Math.round(Number(rawTime));
      if (isValidTimeSec(t)) compact.t = t;
    }
    const rawGameId = payload.gameId ?? payload.g;
    if (rawGameId != null && rawGameId !== '') {
      const g = String(rawGameId).trim().toLowerCase();
      if (isValidGameId(g)) compact.g = g;
    }
    const rawPuzzle = payload.puzzleNum ?? payload.p;
    if (rawPuzzle != null && rawPuzzle !== '') {
      const p = Number(rawPuzzle);
      if (isValidPuzzleNum(p)) compact.p = p;
    }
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
    const isSupportedVersion = parsed?.v === 1 || parsed?.v === CHALLENGE_SCHEMA_VERSION;
    const outcome =
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      isSupportedVersion &&
      isValidStats(parsed.s, parsed.m, parsed.l) &&
      (parsed.n === undefined || typeof parsed.n === 'string') &&
      (parsed.r === undefined || isValidRarity(parsed.r)) &&
      (parsed.t === undefined || isValidTimeSec(parsed.t)) &&
      (parsed.g === undefined || isValidGameId(parsed.g)) &&
      (parsed.p === undefined || isValidPuzzleNum(parsed.p)) &&
      typeof parsed.o === 'string'
        ? CODE_TO_OUTCOME[parsed.o]
        : null;
    if (!outcome) return null;

    const decoded = {
      version: parsed.v,
      score: parsed.s,
      maxScore: parsed.m,
      lives: parsed.l,
      outcome,
      name: parsed.n ? sanitizeChallengeName(parsed.n) : '',
    };
    if (parsed.r !== undefined) decoded.rarityScore = parsed.r;
    if (parsed.t !== undefined) decoded.solveTimeSec = parsed.t;
    if (parsed.g !== undefined) decoded.gameId = parsed.g;
    if (parsed.p !== undefined) decoded.puzzleNum = parsed.p;
    return decoded;
  }

  // ── Module: src/footy-ui/js/challenge.js ──
  // Stateless URL challenge links, arrival banner, head-to-head comparison, and display-name storage

  const _CH_ICON_CHAT = 'M21 12a8.5 8.5 0 0 1-12 7.5L3 21l1.5-6A8.5 8.5 0 1 1 21 12';
  const _CH_ICON_LINK =
    'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 6a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2';
  const _CH_ICON_SHARE =
    'M18 5a3 3 0 1 0 0 .01M6 12a3 3 0 1 0 0 .01M18 19a3 3 0 1 0 0 .01M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98';
  const _CH_ICON_CHEVRON_DOWN = 'm6 9 6 6 6-6';

  const CHALLENGE_SESSION_PREFIX = 'fa_challenge_';

  function getChallengeModeMeta(gameId) {
    const entry = gameId ? GAMES_REGISTRY.find((g) => g.id === gameId) : null;
    const initialLives =
      entry && Number.isInteger(entry.initialLives) && entry.initialLives >= 0
        ? entry.initialLives
        : null;
    const lowerIsBetter = Boolean(entry?.lowerIsBetter);
    return {
      gameId: entry?.id || String(gameId || ''),
      initialLives,
      hasLives: initialLives === null ? true : initialLives > 0,
      lowerIsBetter,
    };
  }

  function formatChallengeStats({ gameId, score, maxScore, lives, outcome, lang } = {}) {
    const isEs = lang ? lang === 'es' : isSpanishLocale();
    const resolvedLang = isEs ? 'es' : 'en';
    const mode = getChallengeModeMeta(gameId);
    const showLives = mode.hasLives;
    const isLowerLoss = mode.lowerIsBetter && (outcome === 'loss' || outcome === 'l');
    const scoreRatio = `${score}/${maxScore}`;

    let scoreText;
    if (isLowerLoss) {
      scoreText = _tKey('outcome_missed', isEs ? 'Fallado' : 'Missed', {}, resolvedLang);
    } else if (mode.lowerIsBetter) {
      scoreText = _tKey(
        'ch_clues',
        isEs ? `${scoreRatio} pistas` : `${scoreRatio} clues`,
        { score, maxScore },
        resolvedLang
      );
    } else {
      scoreText = scoreRatio;
    }

    const livesText = showLives ? `❤️ ${lives}` : '';
    const bannerTarget = showLives && !isLowerLoss ? `${scoreText} (${lives} ❤️)` : scoreText;

    return {
      scoreText,
      livesText,
      bannerTarget,
      showLives,
      isLowerIsBetter: mode.lowerIsBetter,
      isLowerLoss,
    };
  }

  function _resolveChallengeOutcome(entry) {
    const o = String(entry?.outcome || '').toLowerCase();
    if (o === 'win' || o === 'w') return 'win';
    if (o === 'partial' || o === 'p') return 'partial';
    if (o === 'loss' || o === 'l') return 'loss';
    if (typeof entry?.won === 'boolean') return entry.won ? 'win' : 'loss';
    return '';
  }

  function _ocOutcomeRank(entry) {
    const o = _resolveChallengeOutcome(entry);
    if (o === 'win') return 2;
    if (o === 'partial') return 1;
    if (o === 'loss') return 0;
    return 1;
  }

  function _buildChallengeMetricTuple(entry, lowerIsBetter) {
    const outcome = _resolveChallengeOutcome(entry);
    const outcomeRank = _ocOutcomeRank(entry);
    const score = Number.isFinite(Number(entry?.score)) ? Number(entry.score) : 0;
    const lives =
      entry?.lives != null && Number.isFinite(Number(entry.lives)) ? Number(entry.lives) : 0;
    const rarity =
      entry?.rarityScore != null &&
      entry.rarityScore !== '' &&
      Number.isFinite(Number(entry.rarityScore))
        ? Number(entry.rarityScore)
        : null;
    const timeSec =
      entry?.solveTimeSec != null &&
      entry.solveTimeSec !== '' &&
      Number.isFinite(Number(entry.solveTimeSec)) &&
      Number(entry.solveTimeSec) > 0
        ? Math.round(Number(entry.solveTimeSec))
        : null;
    return { outcome, outcomeRank, score, lives, rarity, timeSec, lowerIsBetter };
  }

  function _compareNullableAsc(a, b) {
    if (a === null && b === null) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return a - b;
  }

  // Unified strict weak ordering comparator:
  // returns { diff, tieBreaker } where diff < 0 means `a` ranks ahead of `b`.
  function _compareChallengeTuples(a, b) {
    if (a.lowerIsBetter) {
      if (a.outcomeRank !== b.outcomeRank) {
        return { diff: b.outcomeRank - a.outcomeRank, tieBreaker: null };
      }
      if (!(a.outcomeRank === 0 && b.outcomeRank === 0) && a.score !== b.score) {
        return { diff: a.score - b.score, tieBreaker: null };
      }
    } else {
      if (a.score !== b.score) return { diff: b.score - a.score, tieBreaker: null };
      if (a.outcomeRank !== b.outcomeRank) {
        return { diff: b.outcomeRank - a.outcomeRank, tieBreaker: null };
      }
    }
    if (a.lives !== b.lives) return { diff: b.lives - a.lives, tieBreaker: null };
    const rarityDiff = _compareNullableAsc(a.rarity, b.rarity);
    if (rarityDiff !== 0) return { diff: rarityDiff, tieBreaker: 'rarity' };
    const timeDiff = _compareNullableAsc(a.timeSec, b.timeSec);
    if (timeDiff !== 0) return { diff: timeDiff, tieBreaker: 'time' };
    return { diff: 0, tieBreaker: null };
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
    const mode = getChallengeModeMeta(gameId);
    const pTuple = _buildChallengeMetricTuple(playerResult, mode.lowerIsBetter);
    const cTuple = _buildChallengeMetricTuple(challenge, mode.lowerIsBetter);
    const cmp = _compareChallengeTuples(pTuple, cTuple);
    const verdict = cmp.diff < 0 ? 'win' : cmp.diff > 0 ? 'loss' : 'tie';

    const res = {
      verdict,
      gameId,
      playerScore: pScore,
      playerLives: pLives,
      playerOutcome: pTuple.outcome,
      challengerScore: cScore,
      challengerLives: cLives,
      challengerOutcome: cTuple.outcome,
      maxScore: challenge.maxScore,
      challengerName: challenge.name || '',
    };
    if (pTuple.rarity !== null) res.playerRarity = pTuple.rarity;
    if (cTuple.rarity !== null) res.challengerRarity = cTuple.rarity;
    if (pTuple.timeSec !== null) res.playerTimeSec = pTuple.timeSec;
    if (cTuple.timeSec !== null) res.challengerTimeSec = cTuple.timeSec;
    if (cmp.tieBreaker) res.tieBreaker = cmp.tieBreaker;
    return res;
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

  function _getChallengeBannerFallbackTargets(excludeEl) {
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

  function _removeChallengeBanner(banner) {
    if (!banner) return;
    preserveFocusOnRemoval(
      banner,
      () => {
        banner.remove ? banner.remove() : banner.classList?.add('hidden');
      },
      {
        container: banner,
        fallbackSelectors: _getChallengeBannerFallbackTargets(banner),
      }
    );
  }

  function _focusOpenChallengeView(target) {
    const modal = $id('fa-open-challenge-modal');
    if (modal && FootyDialog.isOpen(modal)) {
      FootyDialog.focusView(modal, target);
    }
  }

  function dismissChallengeBanner() {
    const b = $id('fa-challenge-banner');
    const wasInvalidBanner = Boolean(
      b && !b.classList?.contains('hidden') && b.classList?.contains('fa-challenge-banner--invalid')
    );
    if (b) {
      if (wasInvalidBanner) b.classList?.remove('fa-challenge-banner--invalid');
      _removeChallengeBanner(b);
    }
    const active = runtimeState.activeChallenge;
    const meta = getActiveGameMetadata();
    if (!active) {
      if (wasInvalidBanner) {
        trackEvent('challenge_banner_dismissed', {
          gameId: meta.gameId,
          puzzleNum: meta.puzzleNum,
          extraDetails: 'invalid: true',
        });
      }
      return;
    }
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

  function resolveChallengeBannerMount() {
    if (typeof document === 'undefined') return null;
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
    return { anchorParent, anchorBefore };
  }

  function renderInvalidChallengeBanner() {
    const mount = resolveChallengeBannerMount();
    if (!mount) return null;

    const isEs = isSpanishLocale();
    const lang = isEs ? 'es' : 'en';
    const bannerLabel = _tKey(
      'ch_inv_aria',
      isEs ? 'Enlace de reto no válido' : 'Invalid challenge link',
      {},
      lang
    );
    const dismissLabel = _tKey(
      'challenge_dismiss_aria',
      isEs ? 'Ocultar reto' : 'Dismiss challenge',
      {},
      lang
    );
    const msgText = _tKey(
      'ch_inv_msg',
      isEs
        ? 'Este enlace de reto no es válido o caducó — ¡juega el reto de hoy en solitario!'
        : 'This challenge link is invalid or expired — play today’s puzzle solo!',
      {},
      lang
    );

    let banner = $id('fa-challenge-banner');
    if (!banner) {
      banner = $el('div');
      banner.id = 'fa-challenge-banner';
      mount.anchorParent.insertBefore(banner, mount.anchorBefore || null);
    }
    banner.classList?.remove('hidden', 'fa-challenge-banner--open');
    banner.classList?.add('fa-challenge-banner--invalid');
    banner.setAttribute?.('role', 'status');
    banner.setAttribute?.('aria-live', 'polite');
    banner.setAttribute?.('aria-label', bannerLabel);
    banner.innerHTML =
      `<div class="fa-challenge-banner-body">` +
      `${faIconSvg(ICON_WARNING, 18, 'fa-challenge-banner-icon shrink-0')}` +
      `<span class="fa-challenge-banner-text">${escapeStatsHtml(msgText)}</span>` +
      `</div>` +
      `<button id="fa-challenge-dismiss-btn" type="button" class="fa-challenge-dismiss-btn" aria-label="${escapeStatsHtml(dismissLabel)}">` +
      `${faIconSvg(ICON_CLOSE, 18)}` +
      `</button>`;

    const dismissBtn =
      $id('fa-challenge-dismiss-btn') || banner.querySelector?.('#fa-challenge-dismiss-btn');
    if (dismissBtn) dismissBtn.onclick = dismissChallengeBanner;
    return banner;
  }

  function renderChallengeBanner(challenge) {
    if (!challenge || challenge.dismissed) return null;
    if (readRawOpenChallengeParam() !== null || runtimeState.activeOpenChallenge) return null;
    const mount = resolveChallengeBannerMount();
    if (!mount) return null;

    const isEs = isSpanishLocale();
    const lang = isEs ? 'es' : 'en';
    const { score, maxScore, lives, name, outcome } = challenge;
    const gameId = challenge.gameId || getActiveGameMetadata().gameId || '';
    const safeName = name ? escapeStatsHtml(name) : '';
    const formatted = formatChallengeStats({ gameId, score, maxScore, lives, outcome, lang });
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
    const targetClause = formatted.isLowerLoss
      ? _tKey(
          'ch_miss_cta',
          isEs ? 'Fallado — resuelve para ganar' : 'Missed — solve to win',
          {},
          lang
        )
      : _tKey(
          'ch_beat',
          isEs ? `Supera ${formatted.bannerTarget}` : `Beat ${formatted.bannerTarget}`,
          { stats: formatted.bannerTarget },
          lang
        );
    const msgText = safeName
      ? _tKey(
          'challenge_banner_named',
          isEs
            ? `${safeName} te retó · ${targetClause}`
            : `${safeName} challenged you · ${targetClause}`,
          { name: safeName, stats: targetClause, score, maxScore, lives },
          lang
        )
      : _tKey(
          'challenge_banner_anon',
          isEs ? `Reto de amigo · ${targetClause}` : `Friend Challenge · ${targetClause}`,
          { stats: targetClause, score, maxScore, lives },
          lang
        );

    let banner = $id('fa-challenge-banner');
    if (!banner) {
      banner = $el('div');
      banner.id = 'fa-challenge-banner';
      mount.anchorParent.insertBefore(banner, mount.anchorBefore || null);
    }
    banner.classList?.remove('hidden', 'fa-challenge-banner--invalid', 'fa-challenge-banner--open');
    banner.setAttribute?.('role', 'region');
    banner.removeAttribute?.('aria-live');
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

  function initChallenge() {
    if (typeof window === 'undefined' || !window.location) return null;
    if (readRawOpenChallengeParam() !== null) {
      runtimeState.activeChallenge = null;
      return null;
    }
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
    const rawParam = readRawChallengeParam();

    if (rawParam !== null) {
      const decoded = decodeChallengePayload(rawParam);
      if (!decoded) {
        runtimeState.activeChallenge = null;
        renderInvalidChallengeBanner();
        trackEvent('challenge_link_invalid', {
          gameId: meta.gameId,
          puzzleNum: meta.puzzleNum,
        });
        return null;
      }
      const gameMismatch = Boolean(decoded.gameId && meta.gameId && decoded.gameId !== meta.gameId);
      const puzzleMismatch = Boolean(
        decoded.puzzleNum && meta.puzzleNum && Number(decoded.puzzleNum) !== Number(meta.puzzleNum)
      );
      if (gameMismatch || puzzleMismatch) {
        runtimeState.activeChallenge = null;
        renderInvalidChallengeBanner();
        trackEvent('challenge_link_invalid', {
          gameId: meta.gameId,
          puzzleNum: meta.puzzleNum,
          extraDetails: gameMismatch ? 'reason: game_mismatch' : 'reason: puzzle_mismatch',
        });
        return null;
      }
      const existing = readSessionChallenge(key);
      const isSameAsStored =
        existing &&
        normSlug(existing.leagueSlug) === leagueSlug &&
        'score,maxScore,lives,outcome,name,rarityScore,solveTimeSec'
          .split(',')
          .every((f) => existing[f] === decoded[f]);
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
        const r = decoded.rarityScore;
        const hasR = Number.isFinite(r);
        const t = decoded.solveTimeSec;
        const hasT = Number.isFinite(t) && t > 0;
        trackEvent('challenge_link_opened', {
          gameId: meta.gameId,
          puzzleNum: meta.puzzleNum,
          ...(hasR && { challenger_rarity: r }),
          ...(hasT && { challenger_solve_time_sec: t }),
          extraDetails: `challenger_score: ${decoded.score}/${decoded.maxScore} | challenger_lives: ${decoded.lives} | challenger_outcome: ${decoded.outcome}${hasR ? ` | challenger_rarity: ${r}` : ''}${hasT ? ` | challenger_solve_time_sec: ${t}` : ''}`,
        });
      }
      return record;
    }

    runtimeState.activeChallenge = null;
    return syncChallengePuzzleNum(meta.puzzleNum, meta.gameId, leagueSlug);
  }

  // ──────────────────────────────────────────────────────────────────────────
  // Open Challenge — Multi-Player Shareable Link & Live Ranking Dashboard
  // ──────────────────────────────────────────────────────────────────────────
  const OPEN_CHALLENGE_PARTICIPANT_KEY = 'fa_oc_participant_id';
  const OPEN_CHALLENGE_CACHE_KEY = 'fa_open_challenges_v1';
  const OPEN_CHALLENGE_JOINED_PREFIX = 'fa_oc_joined_';
  const OPEN_CHALLENGE_SCOPE_PREFIX = 'fa_oc_scope_';

  function _getOpenChallengeApiUrl() {
    if (
      typeof window !== 'undefined' &&
      typeof window.__FA_OPEN_CHALLENGE_API_URL === 'string' &&
      window.__FA_OPEN_CHALLENGE_API_URL.trim()
    ) {
      return window.__FA_OPEN_CHALLENGE_API_URL.trim();
    }
    return FEEDBACK_WEBHOOK_URL;
  }

  function normalizeOpenChallengeId(raw) {
    if (raw == null) return '';
    const cleaned = String(raw).trim().toLowerCase();
    return /^[a-z0-9_-]{6,24}$/.test(cleaned) ? cleaned : '';
  }

  function getOpenChallengeParticipantId() {
    try {
      const existing = localStorage.getItem(OPEN_CHALLENGE_PARTICIPANT_KEY);
      if (existing && /^[a-zA-Z0-9_-]{6,64}$/.test(existing)) return existing;
    } catch (_) {}
    const generated =
      'p_' +
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
        : Math.random().toString(36).slice(2, 10) + Date.now().toString(36));
    try {
      localStorage.setItem(OPEN_CHALLENGE_PARTICIPANT_KEY, generated);
    } catch (_) {}
    return generated;
  }

  function _readOpenChallengeCache() {
    try {
      const raw = localStorage.getItem(OPEN_CHALLENGE_CACHE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function _writeOpenChallengeCache(challenge) {
    if (!challenge || !challenge.id) return;
    try {
      const cache = _readOpenChallengeCache();
      cache[challenge.id] = challenge;
      const keys = Object.keys(cache);
      if (keys.length > 25) {
        keys
          .sort((a, b) =>
            String(cache[a]?.createdAt || '').localeCompare(String(cache[b]?.createdAt || ''))
          )
          .slice(0, keys.length - 25)
          .forEach((k) => delete cache[k]);
      }
      localStorage.setItem(OPEN_CHALLENGE_CACHE_KEY, JSON.stringify(cache));
    } catch (_) {}
  }

  function _readJoinedOpenChallenge(challengeId) {
    if (!challengeId) return null;
    try {
      const raw = localStorage.getItem(OPEN_CHALLENGE_JOINED_PREFIX + challengeId);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function _writeJoinedOpenChallenge(challengeId, data) {
    if (!challengeId || !data) return;
    try {
      localStorage.setItem(OPEN_CHALLENGE_JOINED_PREFIX + challengeId, JSON.stringify(data));
    } catch (_) {}
  }

  function _getOpenChallengeScopeKey(gameId, puzzleNum, leagueSlug = '') {
    if (!gameId || gameId === 'lobby') return '';
    const slug = normSlug(leagueSlug);
    return `${OPEN_CHALLENGE_SCOPE_PREFIX}${gameId}${slug ? `_league_${slug}` : ''}_${puzzleNum || 0}`;
  }

  function _setScopeOpenChallengeId(gameId, puzzleNum, leagueSlug, challengeId) {
    const key = _getOpenChallengeScopeKey(gameId, puzzleNum, leagueSlug);
    if (!key || !challengeId) return;
    try {
      sessionStorage.setItem(key, challengeId);
    } catch (_) {}
  }

  function _getScopeOpenChallengeId(gameId, puzzleNum, leagueSlug) {
    const key = _getOpenChallengeScopeKey(gameId, puzzleNum, leagueSlug);
    if (!key) return '';
    try {
      return normalizeOpenChallengeId(sessionStorage.getItem(key) || '');
    } catch (_) {
      return '';
    }
  }

  function _resolveLeagueMatchId(gameId, optsMatchId) {
    if (optsMatchId != null && String(optsMatchId).trim()) return String(optsMatchId).trim();
    const loc = typeof window !== 'undefined' ? window.location : null;
    if (loc?.search) {
      const fromQuery = (new URLSearchParams(loc.search).get('match') || '').trim();
      if (fromQuery) return fromQuery;
    }
    const activeLeague = typeof window !== 'undefined' ? window.FootyLeagueMode?.active : null;
    if (
      gameId === 'linem_up' &&
      activeLeague?.matchId &&
      (!activeLeague.gameId || activeLeague.gameId === 'linem_up')
    ) {
      return String(activeLeague.matchId).trim();
    }
    return '';
  }

  function buildOpenChallengeUrl(challengeId, opts = {}) {
    const id = normalizeOpenChallengeId(challengeId);
    if (!id) return '';
    const meta = getActiveGameMetadata();
    const loc = typeof window !== 'undefined' ? window.location : null;
    const isLocalHost = Boolean(loc && /^(?:localhost|127\.0\.0\.1)$/i.test(loc.hostname || ''));
    const localParams = isLocalHost && loc?.search ? new URLSearchParams(loc.search) : null;
    const rawLocalP = localParams?.get('p');
    const localP = rawLocalP && /^\d+$/.test(rawLocalP) ? Number(rawLocalP) : 0;
    const gameId = opts.gameId || meta.gameId || '';
    const puzzleNum =
      opts.puzzleNum != null
        ? Number(opts.puzzleNum)
        : Number.isInteger(meta.puzzleNum) && meta.puzzleNum > 0
          ? meta.puzzleNum
          : localP;
    const leagueSlug = normSlug(
      opts.leagueSlug !== undefined
        ? opts.leagueSlug
        : meta.leagueSlug || (localParams ? localParams.get('league') || '' : '')
    );
    const origin = isLocalHost && loc.origin ? loc.origin : 'https://playmaker.best';
    const langPrefix =
      opts.lang === 'es' ||
      (opts.lang !== 'en' && (isSpanishLocale() || (loc?.pathname || '').startsWith('/es/')))
        ? '/es/'
        : '/';
    const leagueMatch =
      gameId === 'linem_up'
        ? opts.matchId !== undefined
          ? String(opts.matchId || '').trim()
          : _resolveLeagueMatchId(gameId, '')
        : '';

    let target;
    if (gameId && leagueSlug) {
      target = new URL(`${langPrefix}games/${gameId}.html`, origin);
      target.searchParams.set('league', leagueSlug);
      if (leagueMatch) {
        target.searchParams.set('match', leagueMatch);
      } else if (Number.isInteger(puzzleNum) && puzzleNum > 0) {
        target.searchParams.set('p', String(puzzleNum));
      }
    } else if (gameId && Number.isInteger(puzzleNum) && puzzleNum > 0) {
      target = new URL(`${langPrefix}games/${gameId}_p${puzzleNum}.html`, origin);
    } else if (gameId) {
      target = new URL(`${langPrefix}games/${gameId}.html`, origin);
    } else {
      target = new URL(loc?.href || `${origin}/`);
    }
    target.searchParams.delete('c');
    target.searchParams.set('oc', id);
    target.hash = '';
    return target.toString();
  }

  function rankOpenChallengeEntries(entries, gameId = '') {
    if (!Array.isArray(entries) || entries.length === 0) return [];
    const mode = getChallengeModeMeta(gameId);
    const enriched = entries.map((entry, idx) => ({
      entry,
      idx,
      tuple: _buildChallengeMetricTuple(entry, mode.lowerIsBetter),
      ts: entry?.submittedAt ? Date.parse(entry.submittedAt) || 0 : 0,
    }));

    enriched.sort((a, b) => {
      const cmp = _compareChallengeTuples(a.tuple, b.tuple).diff;
      if (cmp !== 0) return cmp;
      if (a.ts !== b.ts) return a.ts - b.ts;
      return a.idx - b.idx;
    });

    let currentRank = 1;
    return enriched.map((item, i) => {
      if (i > 0) {
        const prev = enriched[i - 1];
        if (_compareChallengeTuples(prev.tuple, item.tuple).diff !== 0) {
          currentRank = i + 1;
        }
      }
      return Object.assign({}, item.entry, { rank: currentRank });
    });
  }

  function _normalizeEntryPayload(raw, playerName, participantId) {
    if (!raw || typeof raw !== 'object') return null;
    const maxScore = Number(raw.maxScore ?? 10);
    const score = Number(raw.score);
    const lives = raw.lives != null ? Number(raw.lives) : 0;
    if (!isValidStats(score, maxScore, lives)) return null;
    const outcome = raw.outcome || (raw.won ? 'win' : raw.isPartial ? 'partial' : 'loss');
    const entry = {
      participantId,
      playerName,
      score,
      maxScore,
      lives,
      outcome,
      submittedAt: new Date().toISOString(),
    };
    if (raw.attempts != null && Number.isFinite(Number(raw.attempts))) {
      entry.attempts = Math.max(0, Math.round(Number(raw.attempts)));
    }
    if (
      raw.solveTimeSec != null &&
      Number.isFinite(Number(raw.solveTimeSec)) &&
      Number(raw.solveTimeSec) > 0
    ) {
      entry.solveTimeSec = Math.round(Number(raw.solveTimeSec));
    }
    if (raw.rarityScore != null && Number.isFinite(Number(raw.rarityScore))) {
      entry.rarityScore = Math.round(Number(raw.rarityScore));
    }
    return entry;
  }

  const _ocQ = (root, id) => root.querySelector?.(`#${id}`) || $id(id);

  const _ocT = (k, en, es, v) => {
    const isEs = isSpanishLocale();
    return _tKey(k, isEs ? es : en, v || {}, isEs ? 'es' : 'en');
  };

  const _ocCopyFailMsg = () =>
    _ocT(
      'oc_copy_failed',
      'Could not copy link automatically.',
      'No se pudo copiar el enlace automáticamente.'
    );

  const _ocCreateFailMsg = () =>
    _ocT(
      'oc_create_failed',
      "Couldn't create your Open Challenge right now. Check your connection and try again.",
      'No pudimos crear tu Reto Abierto ahora mismo. Comprueba tu conexión e inténtalo de nuevo.'
    );

  const _ocSubmitUnsyncedMsg = () =>
    _ocT(
      'oc_submit_unsynced',
      "Score saved on this device, but couldn't sync to the live leaderboard right now.",
      'Puntuación guardada en este dispositivo, pero no se pudo sincronizar con la clasificación en vivo.'
    );

  function _ocEntryEventFields(id, entry, baseDetails) {
    const details = [`challenge_id: ${id}`, ...(baseDetails || [])];
    const fields = { challenge_id: id };
    if (entry?.solveTimeSec != null) {
      fields.solve_time_sec = entry.solveTimeSec;
      details.push(`solve_time_sec: ${entry.solveTimeSec}`);
    }
    if (entry?.rarityScore != null) {
      fields.rarity_score = entry.rarityScore;
      details.push(`rarity_score: ${entry.rarityScore}`);
    }
    fields.extraDetails = details.join(' | ');
    return fields;
  }

  function _ocTrackShare(challenge, shareSurface, method, shareChannel, shareUrl) {
    trackEvent('open_challenge_shared', {
      gameId: challenge.gameId,
      puzzleNum: challenge.puzzleNum,
      challenge_id: challenge.id,
      method,
      share_channel: shareChannel,
      share_surface: shareSurface,
      shareUrl,
      extraDetails: `challenge_id: ${challenge.id} | share_channel: ${shareChannel} | share_surface: ${shareSurface}`,
    });
  }

  const getOpenChallengeCopyToast = (copied) =>
    copied
      ? _ocT('oc_link_copied', 'Challenge link copied!', '¡Enlace del reto copiado!')
      : _ocCopyFailMsg();

  function _ocCopyAndShare(challenge, shareUrl, shareSurface) {
    copyTextToClipboard(shareUrl).then((copied) => {
      if (copied) _ocTrackShare(challenge, shareSurface, 'clipboard', 'copy_link', shareUrl);
      toast(getOpenChallengeCopyToast(copied));
    });
  }

  async function _ocPost(body) {
    const apiUrl = _getOpenChallengeApiUrl();
    if (typeof fetch !== 'function' || !apiUrl || apiUrl.includes('XXXX')) return null;
    try {
      const res = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body),
      });
      return res?.ok ? await res.json() : null;
    } catch (_) {
      return null;
    }
  }

  async function createOpenChallenge(opts = {}) {
    const creatorName = sanitizeChallengeName(opts.creatorName || opts.name || getChallengeName());
    if (!creatorName) {
      return { status: 'error', message: 'Creator name is required' };
    }
    setChallengeName(creatorName);

    const meta = getActiveGameMetadata();
    const gameId = opts.gameId || meta.gameId || '';
    const puzzleNum = opts.puzzleNum != null ? Number(opts.puzzleNum) : meta.puzzleNum || 0;
    const leagueSlug = normSlug(opts.leagueSlug !== undefined ? opts.leagueSlug : meta.leagueSlug);
    const matchId = gameId === 'linem_up' ? _resolveLeagueMatchId(gameId, opts.matchId) : '';
    const lang = opts.lang || (isSpanishLocale() ? 'es' : 'en');
    const entrySource = opts.entrySource || opts.entry_source || '';
    const participantId = getOpenChallengeParticipantId();
    const initialEntry = opts.initialEntry
      ? _normalizeEntryPayload(opts.initialEntry, creatorName, participantId)
      : null;

    const requestBody = {
      type: 'create_open_challenge',
      creatorName,
      participantId,
      gameId,
      puzzleNum,
      leagueSlug,
      ...(matchId ? { matchId } : {}),
      lang,
      puzzleUrl: typeof window !== 'undefined' && window.location ? window.location.href : '',
      ...(initialEntry ? { initialEntry } : {}),
    };

    const data = await _ocPost(requestBody);
    if (data?.status !== 'success' || !data.challenge?.id) {
      const reason = !data
        ? 'network_error'
        : data.status && data.status !== 'success'
          ? String(data.status)
          : 'invalid_response';
      trackEvent('open_challenge_create_failed', {
        gameId,
        puzzleNum,
        ...(entrySource ? { entry_source: entrySource } : {}),
        reason,
        extraDetails: `reason: ${reason}${entrySource ? ` | entry_source: ${entrySource}` : ''}`,
      });
      return { status: 'error', message: _ocCreateFailMsg() };
    }
    let challenge = data.challenge;

    if (matchId && !challenge.matchId) challenge = Object.assign({}, challenge, { matchId });
    _writeOpenChallengeCache(challenge);
    _writeJoinedOpenChallenge(challenge.id, {
      participantId,
      playerName: creatorName,
      isCreator: true,
      submitted: Boolean(initialEntry),
      syncStatus: initialEntry ? 'synced' : 'idle',
      joinedAt: new Date().toISOString(),
    });
    _setScopeOpenChallengeId(gameId, puzzleNum, leagueSlug, challenge.id);
    runtimeState.activeOpenChallenge = challenge;

    trackEvent('open_challenge_created', {
      gameId,
      puzzleNum,
      ...(entrySource ? { entry_source: entrySource } : {}),
      ..._ocEntryEventFields(challenge.id, initialEntry, [
        `has_initial_entry: ${Boolean(initialEntry)}`,
        'local_fallback: false',
        ...(entrySource ? [`entry_source: ${entrySource}`] : []),
      ]),
    });

    return {
      status: 'success',
      challenge,
      url: buildOpenChallengeUrl(challenge.id, { gameId, puzzleNum, leagueSlug, lang, matchId }),
      localFallback: false,
    };
  }

  function _isOpenChallengeCreator(challenge, participantId) {
    if (!challenge || typeof challenge !== 'object') return false;
    if (typeof challenge.isCreator === 'boolean') return challenge.isCreator;
    return Boolean(participantId && challenge.creatorParticipantId === participantId);
  }

  function _isOpenChallengeEntryMe(entry, participantId) {
    if (!entry || typeof entry !== 'object') return false;
    if (typeof entry.isMe === 'boolean') return entry.isMe;
    return Boolean(participantId && entry.participantId === participantId);
  }

  function _isOpenChallengeEntryHost(entry, challenge) {
    if (!entry || typeof entry !== 'object') return false;
    if (typeof entry.isHost === 'boolean') return entry.isHost;
    return Boolean(
      challenge?.creatorParticipantId && entry.participantId === challenge.creatorParticipantId
    );
  }

  async function fetchOpenChallenge(challengeId) {
    const id = normalizeOpenChallengeId(challengeId);
    if (!id) return { status: 'error', message: 'Invalid challenge ID' };

    const apiUrl = _getOpenChallengeApiUrl();
    if (typeof fetch === 'function' && apiUrl && !apiUrl.includes('XXXX')) {
      try {
        const sep = apiUrl.includes('?') ? '&' : '?';
        const participantId = getOpenChallengeParticipantId();
        const pidParam = participantId ? `&participantId=${encodeURIComponent(participantId)}` : '';
        const res = await fetch(
          `${apiUrl}${sep}action=get_open_challenge&id=${encodeURIComponent(id)}${pidParam}`
        );
        if (res?.ok) {
          const data = await res.json();
          if (data?.status === 'success' && data.challenge?.id) {
            _writeOpenChallengeCache(data.challenge);
            if (runtimeState.activeOpenChallenge?.id === id) {
              runtimeState.activeOpenChallenge = data.challenge;
            }
            return { status: 'success', challenge: data.challenge };
          }
          if (data?.status === 'not_found') {
            return { status: 'not_found', message: data.message || 'Challenge not found' };
          }
        }
      } catch (_) {}
    }

    const cached = _readOpenChallengeCache()[id];
    if (cached && cached.id === id) {
      return { status: 'success', challenge: cached, fromCache: true, networkError: true };
    }
    return {
      status: 'error',
      networkError: true,
      message: _ocT(
        'oc_fetch_failed',
        "Couldn't load this Open Challenge right now. Please try again.",
        'No pudimos cargar este Reto Abierto ahora mismo. Inténtalo de nuevo.'
      ),
    };
  }

  function _getCachedOc(id) {
    return (
      (runtimeState.activeOpenChallenge?.id === id ? runtimeState.activeOpenChallenge : null) ||
      _readOpenChallengeCache()[id] ||
      null
    );
  }

  function getOpenChallengeSyncCopy(errorCode) {
    if (errorCode === 'participant_limit') {
      return _ocT(
        'oc_limit_reached',
        'This Open Challenge is full — your score couldn’t be added to the leaderboard.',
        'Este Reto Abierto está completo — no se pudo añadir tu puntuación a la clasificación.'
      );
    }
    if (errorCode === 'not_found') {
      return _ocT(
        'oc_sync_not_found',
        'This Open Challenge is no longer available — your score couldn’t be synced.',
        'Este Reto Abierto ya no está disponible — no se pudo sincronizar tu puntuación.'
      );
    }
    if (errorCode === 'scope_mismatch') {
      return _ocT(
        'oc_sync_scope_mismatch',
        'This Open Challenge belongs to a different puzzle — your score wasn’t submitted.',
        'Este Reto Abierto pertenece a otro reto — no se envió tu puntuación.'
      );
    }
    return _ocT(
      'oc_pending_notice',
      'Score saved locally — couldn’t reach the leaderboard yet.',
      'Puntuación guardada localmente — aún no se pudo conectar con la clasificación.'
    );
  }

  function getOpenChallengeSyncState(challengeId) {
    const id = normalizeOpenChallengeId(challengeId);
    if (!id) return null;
    const joined = _readJoinedOpenChallenge(id);
    const participantId = joined?.participantId || getOpenChallengeParticipantId();
    if (joined?.syncStatus === 'pending_sync' && joined.pendingEntry) {
      return {
        status: 'pending_sync',
        participantId,
        pendingEntry: joined.pendingEntry,
        errorCode: joined.syncErrorCode || 'transient',
      };
    }
    if (joined?.syncStatus === 'terminal_error') {
      return {
        status: 'terminal_error',
        participantId,
        pendingEntry: null,
        errorCode: joined.syncErrorCode || 'error',
      };
    }
    if (joined?.submitted) {
      return { status: 'synced', participantId, pendingEntry: null, errorCode: '' };
    }
    return { status: 'idle', participantId, pendingEntry: null, errorCode: '' };
  }

  function hasSubmittedOpenChallenge(challengeId) {
    const id = normalizeOpenChallengeId(challengeId);
    if (!id) return false;
    const joined = _readJoinedOpenChallenge(id);
    const participantId = joined?.participantId || getOpenChallengeParticipantId();
    if (joined?.syncStatus === 'pending_sync' || joined?.syncStatus === 'terminal_error') {
      return false;
    }
    if (joined?.submitted) return true;
    const cached = _getCachedOc(id);
    return Boolean(
      Array.isArray(cached?.entries) &&
      cached.entries.some((e) => _isOpenChallengeEntryMe(e, participantId))
    );
  }

  function _classifyOcSubmitFailure(data) {
    if (!data || typeof data !== 'object') {
      return { terminal: false, errorCode: 'transient' };
    }
    if (data.status === 'not_found') {
      return { terminal: true, errorCode: 'not_found' };
    }
    const msg = String(data.message || '');
    if (/participant limit/i.test(msg)) {
      return { terminal: true, errorCode: 'participant_limit' };
    }
    if (/server busy|please retry|try again|timeout/i.test(msg)) {
      return { terminal: false, errorCode: 'transient' };
    }
    if (/mismatch/i.test(msg)) {
      return { terminal: true, errorCode: 'scope_mismatch' };
    }
    if (/invalid/i.test(msg)) {
      return { terminal: true, errorCode: 'invalid_payload' };
    }
    return { terminal: false, errorCode: 'transient' };
  }

  async function submitOpenChallengeEntry(challengeId, rawEntry, opts = {}) {
    const id = normalizeOpenChallengeId(challengeId);
    if (!id) return { status: 'error', message: 'Invalid challenge ID' };

    const joined = _readJoinedOpenChallenge(id);
    const participantId = joined?.participantId || getOpenChallengeParticipantId();
    const isPendingSync = joined?.syncStatus === 'pending_sync';
    const cachedBefore = _getCachedOc(id);
    const existingCachedEntry = Array.isArray(cachedBefore?.entries)
      ? cachedBefore.entries.find((e) => _isOpenChallengeEntryMe(e, participantId)) || null
      : null;
    if (!isPendingSync && cachedBefore && (joined?.submitted || existingCachedEntry)) {
      runtimeState.activeOpenChallenge = cachedBefore;
      return {
        status: 'success',
        duplicate: true,
        entry: existingCachedEntry,
        challenge: cachedBefore,
      };
    }

    const playerName = sanitizeChallengeName(
      rawEntry?.playerName || rawEntry?.name || joined?.playerName || getChallengeName()
    );
    if (!playerName) return { status: 'error', message: 'Player name is required' };

    const entry = _normalizeEntryPayload(rawEntry, playerName, participantId);
    if (!entry) return { status: 'error', message: 'Invalid score payload' };

    const meta = getActiveGameMetadata();
    const scopeGameId = String(rawEntry?.gameId ?? opts.gameId ?? meta.gameId ?? '')
      .trim()
      .toLowerCase();
    const scopePuzzleNum =
      rawEntry?.puzzleNum != null
        ? Number(rawEntry.puzzleNum)
        : opts.puzzleNum != null
          ? Number(opts.puzzleNum)
          : Number(meta.puzzleNum) || 0;
    const scopeLeagueSlug = normSlug(
      rawEntry?.leagueSlug !== undefined
        ? rawEntry.leagueSlug
        : opts.leagueSlug !== undefined
          ? opts.leagueSlug
          : meta.leagueSlug
    );
    const scopeMatchId =
      scopeGameId === 'linem_up'
        ? _resolveLeagueMatchId(
            scopeGameId,
            rawEntry?.matchId !== undefined ? rawEntry.matchId : opts.matchId
          )
        : '';

    const submitPayload = Object.assign(
      {
        type: 'submit_open_challenge_entry',
        challengeId: id,
        ...(scopeGameId ? { gameId: scopeGameId } : {}),
        ...(Number.isInteger(scopePuzzleNum) && scopePuzzleNum >= 0
          ? { puzzleNum: scopePuzzleNum }
          : {}),
        leagueSlug: scopeLeagueSlug,
        matchId: scopeMatchId,
      },
      entry
    );

    const data = await _ocPost(submitPayload);
    if (data?.status === 'success' && data.challenge?.id) {
      const challenge = data.challenge;
      const duplicate = Boolean(data.duplicate);
      _writeOpenChallengeCache(challenge);
      _writeJoinedOpenChallenge(id, {
        participantId,
        playerName,
        isCreator: Boolean(joined?.isCreator || _isOpenChallengeCreator(challenge, participantId)),
        submitted: true,
        syncStatus: 'synced',
        syncErrorCode: '',
        pendingEntry: null,
        joinedAt: joined?.joinedAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      runtimeState.activeOpenChallenge = challenge;

      if (!duplicate) {
        trackEvent('open_challenge_completed', {
          gameId: challenge.gameId,
          puzzleNum: challenge.puzzleNum,
          score: entry.score,
          maxScore: entry.maxScore,
          lives: entry.lives,
          outcome: entry.outcome,
          ..._ocEntryEventFields(challenge.id, entry),
        });
      }
      return { status: 'success', duplicate, entry, challenge, synced: true };
    }

    const failure = _classifyOcSubmitFailure(data);
    const failGameId = cachedBefore?.gameId || scopeGameId || meta.gameId || '';
    const failPuzzleNum =
      cachedBefore?.puzzleNum != null
        ? Number(cachedBefore.puzzleNum)
        : scopePuzzleNum || meta.puzzleNum || 0;
    const failMethod = opts.method || (isPendingSync ? 'retry' : 'initial_submit');
    const failOutcomeReason = failure.terminal ? 'terminal_error' : 'pending_sync';

    if (failure.terminal) {
      _writeJoinedOpenChallenge(id, {
        participantId,
        playerName,
        isCreator: Boolean(
          joined?.isCreator || _isOpenChallengeCreator(cachedBefore, participantId)
        ),
        submitted: false,
        syncStatus: 'terminal_error',
        syncErrorCode: failure.errorCode,
        pendingEntry: null,
        joinedAt: joined?.joinedAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      trackEvent('open_challenge_sync_failed', {
        gameId: failGameId,
        puzzleNum: failPuzzleNum,
        challenge_id: id,
        reason: failure.errorCode,
        outcome_reason: failOutcomeReason,
        method: failMethod,
        extraDetails: `challenge_id: ${id} | outcome_reason: ${failOutcomeReason} | reason: ${failure.errorCode} | method: ${failMethod}`,
      });
      return {
        status: failure.errorCode === 'not_found' ? 'not_found' : 'error',
        terminal: true,
        synced: false,
        errorCode: failure.errorCode,
        message: getOpenChallengeSyncCopy(failure.errorCode),
        challenge: cachedBefore || null,
      };
    }

    // Transient failure (network error or server busy): queue pending_sync without faking submitted: true
    _writeJoinedOpenChallenge(id, {
      participantId,
      playerName,
      isCreator: Boolean(joined?.isCreator || _isOpenChallengeCreator(cachedBefore, participantId)),
      submitted: false,
      syncStatus: 'pending_sync',
      syncErrorCode: failure.errorCode,
      pendingEntry: Object.assign({}, entry, {
        ...(scopeGameId ? { gameId: scopeGameId } : {}),
        ...(Number.isInteger(scopePuzzleNum) && scopePuzzleNum >= 0
          ? { puzzleNum: scopePuzzleNum }
          : {}),
        leagueSlug: scopeLeagueSlug,
        matchId: scopeMatchId,
      }),
      joinedAt: joined?.joinedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    trackEvent('open_challenge_sync_failed', {
      gameId: failGameId,
      puzzleNum: failPuzzleNum,
      challenge_id: id,
      reason: failure.errorCode,
      outcome_reason: failOutcomeReason,
      method: failMethod,
      extraDetails: `challenge_id: ${id} | outcome_reason: ${failOutcomeReason} | reason: ${failure.errorCode} | method: ${failMethod}`,
    });
    return {
      status: 'pending_sync',
      pendingSync: true,
      retryable: true,
      synced: false,
      entry,
      challenge: cachedBefore || null,
      message: getOpenChallengeSyncCopy('transient'),
    };
  }

  async function retryPendingOpenChallengeSync(challengeId, opts = {}) {
    const id = normalizeOpenChallengeId(challengeId);
    if (!id) return null;
    const syncState = getOpenChallengeSyncState(id);
    if (!syncState || syncState.status !== 'pending_sync' || !syncState.pendingEntry) {
      return null;
    }
    const method = opts.method || 'auto_retry';
    const shareSurface = opts.shareSurface || opts.share_surface || 'unknown';
    const res = await submitOpenChallengeEntry(id, syncState.pendingEntry, { method });
    const outcomeReason =
      res?.status === 'success' ? 'synced' : res?.terminal ? 'terminal_error' : 'pending_sync';
    const reason =
      outcomeReason === 'synced'
        ? undefined
        : res?.errorCode || (res?.terminal ? 'error' : 'transient');
    const cached = res?.challenge || _getCachedOc(id);
    const meta = getActiveGameMetadata();
    const gameId = cached?.gameId || meta.gameId || '';
    const puzzleNum = cached?.puzzleNum != null ? Number(cached.puzzleNum) : meta.puzzleNum || 0;
    const details = [
      `challenge_id: ${id}`,
      `method: ${method}`,
      `share_surface: ${shareSurface}`,
      `outcome_reason: ${outcomeReason}`,
      ...(reason ? [`reason: ${reason}`] : []),
    ];
    trackEvent('open_challenge_sync_retry', {
      gameId,
      puzzleNum,
      challenge_id: id,
      method,
      share_surface: shareSurface,
      outcome_reason: outcomeReason,
      ...(reason ? { reason } : {}),
      extraDetails: details.join(' | '),
    });
    return res;
  }

  function _checkOpenChallengeScope(challenge, meta, explicitMatchId) {
    if (!challenge || !meta) return { matches: true, reason: '' };
    const challengeGameId = String(challenge.gameId || '')
      .trim()
      .toLowerCase();
    const pageGameId = String(meta.gameId || '')
      .trim()
      .toLowerCase();
    if (challengeGameId && pageGameId && challengeGameId !== pageGameId) {
      return { matches: false, reason: 'game_mismatch' };
    }
    const challengeLeague = normSlug(challenge.leagueSlug);
    const pageLeague = normSlug(meta.leagueSlug);
    if (challengeLeague !== pageLeague) {
      return { matches: false, reason: 'league_mismatch' };
    }
    const challengeMatchId = String(challenge.matchId || '').trim();
    const pageMatchId =
      explicitMatchId !== undefined
        ? String(explicitMatchId || '').trim()
        : pageGameId === 'linem_up'
          ? _resolveLeagueMatchId(pageGameId, '')
          : '';
    if (challengeMatchId && challengeMatchId !== pageMatchId) {
      return { matches: false, reason: 'match_mismatch' };
    }
    const challengePuzzleNum = Number(challenge.puzzleNum) || 0;
    const pagePuzzleNum = Number(meta.puzzleNum) || 0;
    if (challengePuzzleNum > 0 && pagePuzzleNum > 0 && challengePuzzleNum !== pagePuzzleNum) {
      return { matches: false, reason: 'puzzle_mismatch' };
    }
    return { matches: true, reason: '' };
  }

  function getActiveOpenChallenge(gameId, puzzleNum, leagueSlug, matchId) {
    const meta = getActiveGameMetadata();
    const gId = gameId || meta.gameId;
    const pNum = puzzleNum != null ? Number(puzzleNum) : meta.puzzleNum;
    const slug = normSlug(leagueSlug !== undefined ? leagueSlug : meta.leagueSlug);
    const pageMeta = { gameId: gId, puzzleNum: pNum, leagueSlug: slug };
    const current = runtimeState.activeOpenChallenge;
    if (current && _checkOpenChallengeScope(current, pageMeta, matchId).matches) {
      return current;
    }
    const scopedId = _getScopeOpenChallengeId(gId, pNum, slug);
    if (scopedId) {
      const cached = _readOpenChallengeCache()[scopedId];
      if (
        cached &&
        cached.id === scopedId &&
        _checkOpenChallengeScope(cached, pageMeta, matchId).matches
      ) {
        runtimeState.activeOpenChallenge = cached;
        return cached;
      }
    }
    return null;
  }

  function copyTextToClipboard(text) {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      return navigator.clipboard.writeText(text).then(
        () => true,
        () => _fallbackCopyText(text)
      );
    }
    return Promise.resolve(_fallbackCopyText(text));
  }

  function _fallbackCopyText(text) {
    if (typeof document === 'undefined' || !document.body) return false;
    try {
      const ta = $el('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
      ta.remove?.();
      return Boolean(ok);
    } catch (_) {
      return false;
    }
  }

  function renderOpenChallengeBanner(challenge) {
    if (!challenge || !challenge.id) return null;
    const mount = resolveChallengeBannerMount();
    if (!mount) return null;

    const isEs = isSpanishLocale();
    const count = Array.isArray(challenge.entries) ? challenge.entries.length : 0;
    const safeCreator = escapeStatsHtml(challenge.creatorName || (isEs ? 'Amigo' : 'Friend'));
    const text =
      count > 0
        ? _ocT(
            'oc_banner_active',
            `Open Challenge · ${safeCreator} · ${count} played`,
            `Reto Abierto · ${safeCreator} · ${count} jugaron`,
            { creator: safeCreator, count }
          )
        : _ocT(
            'oc_banner_waiting',
            `Open Challenge · ${safeCreator} · Waiting for scores`,
            `Reto Abierto · ${safeCreator} · Esperando puntuaciones`,
            { creator: safeCreator }
          );
    const boardLabel = _ocT('oc_view_board', 'View Leaderboard', 'Ver Clasificación');
    const copyLabel = _ocT('oc_copy_link', 'Copy Link', 'Copiar Enlace');
    const dismissLabel = _ocT('challenge_dismiss_aria', 'Dismiss challenge', 'Ocultar reto');

    let banner = $id('fa-challenge-banner');
    if (!banner) {
      banner = $el('div');
      banner.id = 'fa-challenge-banner';
      mount.anchorParent.insertBefore(banner, mount.anchorBefore || null);
    }
    banner.classList?.remove(
      'hidden',
      'fa-challenge-banner--invalid',
      'fa-challenge-banner--mismatch'
    );
    banner.classList?.add('fa-challenge-banner--open');
    banner.setAttribute?.('role', 'region');
    banner.setAttribute?.('aria-label', _ocT('oc_title', 'Open Challenge', 'Reto Abierto'));
    banner.innerHTML =
      `<div class="fa-challenge-banner-body">` +
      `${faIconSvg(ICON_EMOJI_EVENTS, 18, 'fa-challenge-banner-icon shrink-0')}` +
      `<span class="fa-challenge-banner-text">${text}</span>` +
      `</div>` +
      `<div class="fa-oc-banner-actions">` +
      `<button id="fa-oc-banner-board-btn" type="button" class="fa-oc-banner-btn">${faIconSvg(ICON_LEADERBOARD, 14)}<span>${escapeStatsHtml(boardLabel)}</span></button>` +
      `<button id="fa-oc-banner-copy-btn" type="button" class="fa-oc-banner-btn fa-oc-banner-btn--ghost" aria-label="${escapeStatsHtml(copyLabel)}" title="${escapeStatsHtml(copyLabel)}">${faIconSvg(_CH_ICON_LINK, 14)}</button>` +
      `<button id="fa-challenge-dismiss-btn" type="button" class="fa-challenge-dismiss-btn" aria-label="${escapeStatsHtml(dismissLabel)}">${faIconSvg(ICON_CLOSE, 18)}</button>` +
      `</div>`;

    const boardBtn = _ocQ(banner, 'fa-oc-banner-board-btn');
    if (boardBtn) {
      boardBtn.onclick = () =>
        openOpenChallengeModal({
          mode: 'dashboard',
          triggerEl: boardBtn,
          shareSurface: 'oc_banner',
        });
    }
    const copyBtn = _ocQ(banner, 'fa-oc-banner-copy-btn');
    if (copyBtn) {
      copyBtn.onclick = () =>
        _ocCopyAndShare(challenge, buildOpenChallengeUrl(challenge.id, challenge), 'oc_banner');
    }
    const dismissBtn = _ocQ(banner, 'fa-challenge-dismiss-btn');
    if (dismissBtn) {
      dismissBtn.onclick = () => {
        _removeChallengeBanner(banner);
      };
    }
    const lobbyBtn = $id('fa-oc-lobby-btn');
    if (lobbyBtn) {
      lobbyBtn.classList?.add('is-active');
      lobbyBtn.setAttribute?.('aria-pressed', 'true');
      const lbl = lobbyBtn.querySelector?.('span');
      if (lbl) lbl.textContent = boardLabel;
    }
    return banner;
  }

  function _ensureOpenChallengeModal() {
    if (typeof document === 'undefined' || !document.body) return null;
    let modal = $id('fa-open-challenge-modal');
    if (modal) return modal;
    modal = $el('div');
    modal.id = 'fa-open-challenge-modal';
    modal.className = 'hidden';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'fa-oc-modal-title');
    modal.innerHTML = `<div class="fa-oc-card" id="fa-oc-card"></div>`;
    modal.addEventListener?.('click', (e) => {
      if (e.target === modal) closeOpenChallengeModal();
    });
    document.body.appendChild(modal);
    return modal;
  }

  function closeOpenChallengeModal() {
    const modal = $id('fa-open-challenge-modal');
    if (!modal || (modal.classList?.contains('hidden') && !FootyDialog.isOpen(modal))) return;
    modal.classList?.add('hidden');
    FootyDialog.close(modal);
  }

  function _ocSetCardBody(card, title, subtitle, bodyHtml, opts = {}) {
    const closeAria = _ocT('oc_close_aria', 'Close Open Challenge', 'Cerrar Reto Abierto');
    const headerActionsHtml = opts.headerActionsHtml || '';
    const footerHtml = opts.footerHtml ? `<div class="fa-oc-footer">${opts.footerHtml}</div>` : '';
    card.innerHTML =
      `<div class="fa-oc-header"><div class="fa-oc-header-copy"><h2 id="fa-oc-modal-title" class="fa-oc-title">${escapeStatsHtml(title)}</h2><p class="fa-oc-subtitle">${escapeStatsHtml(subtitle)}</p></div><div class="fa-oc-header-actions">${headerActionsHtml}<button id="fa-oc-close-btn" type="button" class="fa-oc-close-btn" aria-label="${escapeStatsHtml(closeAria)}">${faIconSvg(ICON_CLOSE, 20)}</button></div></div>` +
      `<div class="fa-oc-body">${bodyHtml}</div>` +
      footerHtml;
    const closeBtn = _ocQ(card, 'fa-oc-close-btn');
    if (closeBtn) closeBtn.onclick = closeOpenChallengeModal;
  }

  function _resolvePuzzleSubtitle(gameId, puzzleNum, creatorName) {
    const gameName = getGameDisplayName ? getGameDisplayName(gameId) : gameId || 'Playmaker';
    const base = puzzleNum > 0 ? `${gameName} #${puzzleNum}` : gameName;
    if (!creatorName) return base;
    return `${base} · ${_ocT('oc_created_by', `Created by ${creatorName}`, `Creado por ${creatorName}`, { name: creatorName })}`;
  }

  function _readValidatedOcName(input, errEl) {
    const cleaned = sanitizeChallengeName(input?.value || '');
    if (!cleaned) {
      if (errEl) {
        errEl.textContent = _ocT(
          'oc_name_required',
          'Please enter your name to continue.',
          'Escribe tu nombre para continuar.'
        );
        errEl.classList?.remove('hidden');
      }
      setFieldInvalid(input, 'fa-oc-form-error', true);
      input?.focus?.();
      return '';
    }
    setFieldInvalid(input, 'fa-oc-form-error', false);
    if (errEl) {
      errEl.textContent = '';
      errEl.classList?.add('hidden');
    }
    return cleaned;
  }

  function _bindOcNameInputValidation(input, errEl) {
    input?.addEventListener?.('input', () => {
      if (sanitizeChallengeName(input.value || '')) {
        setFieldInvalid(input, 'fa-oc-form-error', false);
        if (errEl) {
          errEl.textContent = '';
          errEl.classList?.add('hidden');
        }
      }
    });
  }

  function _renderOcNameFields(inputId) {
    const nameLabel = _ocT('oc_name_label', 'Your display name', 'Tu nombre');
    const namePh = _ocT(
      'oc_name_placeholder',
      'Enter your name (max 16)',
      'Escribe tu nombre (máx. 16)'
    );
    return (
      `<label for="${inputId}" class="fa-oc-label">${escapeStatsHtml(nameLabel)}</label>` +
      `<input id="${inputId}" class="fa-oc-input" type="text" maxlength="16" autocomplete="nickname" value="${escapeStatsHtml(getChallengeName())}" placeholder="${escapeStatsHtml(namePh)}" required />` +
      `<p id="fa-oc-form-error" class="fa-oc-error hidden" role="alert"></p>`
    );
  }

  function _renderCreateView(card, { gameId, puzzleNum, leagueSlug, initialEntry, entrySource }) {
    const resolvedEntrySource = entrySource || 'direct';
    trackEvent('open_challenge_create_opened', {
      gameId,
      puzzleNum,
      entry_source: resolvedEntrySource,
      extraDetails: `entry_source: ${resolvedEntrySource} | has_initial_entry: ${Boolean(initialEntry || runtimeState.lastEndGameOpts)}`,
    });
    const lang = isSpanishLocale() ? 'es' : 'en';
    const title = _ocT('oc_create_heading', 'Create Open Challenge', 'Crear Reto Abierto');
    const sub = _resolvePuzzleSubtitle(gameId, puzzleNum, '');
    const desc = _ocT(
      'oc_create_sub',
      'Share one link so any number of friends can play this exact puzzle and compare rankings live.',
      'Comparte un enlace para que cualquier número de amigos jueguen este mismo reto y comparen su clasificación en vivo.'
    );
    const cta = _ocT('oc_create_cta', 'Create & Copy Link', 'Crear y Copiar Enlace');

    _ocSetCardBody(
      card,
      title,
      sub,
      `<p class="fa-oc-desc">${escapeStatsHtml(desc)}</p>` +
        `<form id="fa-oc-create-form" class="fa-oc-form" novalidate>` +
        _renderOcNameFields('fa-oc-name-input') +
        `<button id="fa-oc-submit-create-btn" type="submit" class="fa-oc-primary-btn">${faIconSvg(ICON_EMOJI_EVENTS, 17)}<span>${escapeStatsHtml(cta)}</span></button>` +
        `</form>`
    );

    const form = _ocQ(card, 'fa-oc-create-form');
    const input = _ocQ(card, 'fa-oc-name-input');
    const errEl = _ocQ(card, 'fa-oc-form-error');
    const submitBtn = _ocQ(card, 'fa-oc-submit-create-btn');

    _bindOcNameInputValidation(input, errEl);

    if (form) {
      form.onsubmit = async (e) => {
        e?.preventDefault?.();
        const cleaned = _readValidatedOcName(input, errEl);
        if (!cleaned) return;
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.innerHTML = `<span>${escapeStatsHtml(_ocT('oc_creating', 'Creating...', 'Creando...'))}</span>`;
        }
        const resolvedInitial = initialEntry || runtimeState.lastEndGameOpts || null;
        const res = await createOpenChallenge({
          creatorName: cleaned,
          gameId,
          puzzleNum,
          leagueSlug,
          lang,
          entrySource: resolvedEntrySource,
          initialEntry: resolvedInitial,
        });
        if (res?.status === 'success' && res.challenge) {
          const copied = await copyTextToClipboard(res.url);
          toast(
            copied
              ? _ocT(
                  'oc_created_toast',
                  'Open Challenge link copied! Share it with friends.',
                  '¡Enlace de Reto Abierto copiado! Compártelo con tus amigos.'
                )
              : _ocCopyFailMsg()
          );
          renderOpenChallengeBanner(res.challenge);
          _renderDashboardView(card, res.challenge, {
            justCreated: true,
            shareSurface: 'oc_create_complete',
          });
          _focusOpenChallengeView('#fa-oc-copy-btn');
        } else {
          if (errEl) {
            errEl.textContent = res?.message || _ocCreateFailMsg();
            errEl.classList?.remove('hidden');
          }
          if (submitBtn) {
            const retryCta = _ocT('oc_retry_cta', 'Try Again', 'Reintentar');
            submitBtn.disabled = false;
            submitBtn.innerHTML = `${faIconSvg(ICON_ROTATE_RIGHT, 17)}<span>${escapeStatsHtml(retryCta)}</span>`;
          }
        }
      };
    }
  }

  function _renderJoinView(card, challenge) {
    const isEs = isSpanishLocale();
    const title = _ocT('oc_join_heading', 'Join Open Challenge', 'Unirse al Reto Abierto');
    const sub = _resolvePuzzleSubtitle(
      challenge.gameId,
      challenge.puzzleNum,
      challenge.creatorName
    );
    const safeCreator = escapeStatsHtml(challenge.creatorName || (isEs ? 'Un amigo' : 'A friend'));
    const invitedCopy = _ocT(
      'oc_join_invited_by',
      `${safeCreator} invited you to this Open Challenge`,
      `${safeCreator} te invitó a este Reto Abierto`,
      { name: safeCreator }
    );
    const count = Array.isArray(challenge.entries) ? challenge.entries.length : 0;
    const countBadge =
      count === 0
        ? _ocT(
            'oc_join_zero_players',
            'Be the first to set a score!',
            '¡Sé el primero en registrar tu puntuación!'
          )
        : count === 1
          ? _ocT('oc_join_one_player', '1 player finished', '1 jugador terminó')
          : _ocT(
              'oc_join_players_count',
              `${count} players finished`,
              `${count} jugadores terminaron`,
              { count }
            );
    const joinCta = _ocT('oc_join_cta', 'Join & Play', 'Unirme y Jugar');
    const boardCta = _ocT('oc_view_board', 'View Leaderboard', 'Ver Clasificación');

    _ocSetCardBody(
      card,
      title,
      sub,
      `<div class="fa-oc-invite-pill">${faIconSvg(ICON_EMOJI_EVENTS, 16)}<span>${invitedCopy}</span></div>` +
        `<p class="fa-oc-count-meta">${escapeStatsHtml(countBadge)}</p>` +
        `<form id="fa-oc-join-form" class="fa-oc-form" novalidate>` +
        _renderOcNameFields('fa-oc-join-name-input') +
        `<button id="fa-oc-join-submit-btn" type="submit" class="fa-oc-primary-btn">${escapeStatsHtml(joinCta)}</button>` +
        `<button id="fa-oc-peek-board-btn" type="button" class="fa-oc-secondary-btn">${faIconSvg(ICON_LEADERBOARD, 16)}<span>${escapeStatsHtml(boardCta)}</span></button>` +
        `</form>`
    );

    const form = _ocQ(card, 'fa-oc-join-form');
    const input = _ocQ(card, 'fa-oc-join-name-input');
    const errEl = _ocQ(card, 'fa-oc-form-error');
    const peekBtn = _ocQ(card, 'fa-oc-peek-board-btn');

    _bindOcNameInputValidation(input, errEl);

    if (peekBtn) {
      peekBtn.onclick = () => {
        _renderDashboardView(card, challenge, { shareSurface: 'oc_join_peek' });
        _focusOpenChallengeView(
          _ocQ(card, 'fa-oc-play-now-btn') ? '#fa-oc-play-now-btn' : '#fa-oc-copy-btn'
        );
      };
    }

    if (form) {
      form.onsubmit = async (e) => {
        e?.preventDefault?.();
        const cleaned = _readValidatedOcName(input, errEl);
        if (!cleaned) return;
        setChallengeName(cleaned);
        const participantId = getOpenChallengeParticipantId();
        _writeJoinedOpenChallenge(challenge.id, {
          participantId,
          playerName: cleaned,
          isCreator: _isOpenChallengeCreator(challenge, participantId),
          submitted: false,
          joinedAt: new Date().toISOString(),
        });
        _setScopeOpenChallengeId(
          challenge.gameId,
          challenge.puzzleNum,
          challenge.leagueSlug,
          challenge.id
        );
        runtimeState.activeOpenChallenge = challenge;

        const hasCompletedGame = Boolean(
          runtimeState.lastEndGameOpts && runtimeState.lastEndGameOpts.score !== undefined
        );
        trackEvent('open_challenge_joined', {
          gameId: challenge.gameId,
          puzzleNum: challenge.puzzleNum,
          challenge_id: challenge.id,
          extraDetails: `challenge_id: ${challenge.id} | auto_submit: ${hasCompletedGame}`,
        });

        // If this device already completed the puzzle before joining, submit immediately and show dashboard
        if (hasCompletedGame) {
          const subRes = await submitOpenChallengeEntry(
            challenge.id,
            Object.assign({}, runtimeState.lastEndGameOpts, { playerName: cleaned })
          );
          if (subRes?.synced === false || subRes?.localFallback) {
            toast(_ocSubmitUnsyncedMsg(), 'error');
          }
          const updated = subRes?.challenge || challenge;
          renderOpenChallengeBanner(updated);
          _renderDashboardView(card, updated, { shareSurface: 'oc_join_submit' });
          _focusOpenChallengeView('#fa-oc-copy-btn');
          return;
        }

        renderOpenChallengeBanner(challenge);
        closeOpenChallengeModal();
      };
    }
  }

  function _renderDashboardView(card, challenge, opts = {}) {
    if (!opts.skipTrack) {
      const shareSurface =
        opts.shareSurface ||
        (opts.isRefresh
          ? 'oc_dashboard_refresh'
          : opts.justCreated
            ? 'oc_create_complete'
            : opts.returning
              ? 'oc_returning_link'
              : 'oc_dashboard');
      const isRefresh = Boolean(opts.isRefresh);
      trackEvent('open_challenge_leaderboard_viewed', {
        gameId: challenge.gameId,
        puzzleNum: challenge.puzzleNum,
        challenge_id: challenge.id,
        share_surface: shareSurface,
        extraDetails: `challenge_id: ${challenge.id} | share_surface: ${shareSurface} | is_refresh: ${isRefresh}`,
      });
    }
    const title = _ocT('oc_title', 'Open Challenge', 'Reto Abierto');
    const sub = _resolvePuzzleSubtitle(
      challenge.gameId,
      challenge.puzzleNum,
      challenge.creatorName
    );
    const shareUrl = buildOpenChallengeUrl(challenge.id, challenge);
    const mode = getChallengeModeMeta(challenge.gameId);
    const ranked = rankOpenChallengeEntries(challenge.entries || [], challenge.gameId);
    const myParticipantId = getOpenChallengeParticipantId();
    const joined = _readJoinedOpenChallenge(challenge.id);
    const myEntry = ranked.find((r) => _isOpenChallengeEntryMe(r, myParticipantId));

    const totalPlayers = ranked.length;
    const winCount = ranked.filter((r) => _ocOutcomeRank(r) === 2).length;
    const solvedPct = totalPlayers > 0 ? Math.round((winCount / totalPlayers) * 100) : 0;
    const timed = ranked
      .filter((r) => _ocOutcomeRank(r) === 2)
      .map((r) => Number(r.solveTimeSec))
      .filter((t) => Number.isFinite(t) && t > 0);
    const bestTimeStr = timed.length ? formatSolveTime(Math.min(...timed)) : '—';

    const isEs = isSpanishLocale();
    const lang = isEs ? 'es' : 'en';
    const copyLabel = _ocT('oc_copy_link', 'Copy Link', 'Copiar Enlace');
    const shareUrlAria = _tKey(
      'oc_share_url_aria',
      isEs ? 'Enlace del reto' : 'Challenge share link',
      {},
      lang
    );
    const imageLabel = _ocT('oc_share_image', 'Share Image', 'Compartir Imagen');
    const refreshLabel = _ocT('oc_refresh', 'Refresh', 'Actualizar');
    const refreshAria = _ocT('oc_refresh_aria', 'Refresh leaderboard', 'Actualizar clasificación');
    const shareToggleLabel = _ocT('oc_share_challenge', 'Share Challenge', 'Compartir Reto');
    const playLabel = _ocT('oc_play_now', 'Play Puzzle', 'Jugar Reto');
    const youBadge = _ocT('oc_you_badge', 'YOU', 'TÚ');
    const hostBadge = _ocT('oc_host_badge', 'HOST', 'ANFITRIÓN');
    const tieNote = mode.lowerIsBetter
      ? _ocT(
          'oc_tiebreak_note_lower',
          'Ranked by: Win → Fewest clues → Lives → Rarity → Time',
          'Orden: Victoria → Menos pistas → Vidas → Rareza → Tiempo'
        )
      : _ocT(
          'oc_tiebreak_note',
          'Ranked by: Score → Lives left → Rarity → Solve time',
          'Orden: Puntuación → Vidas → Rareza → Tiempo'
        );

    let boardHtml;
    if (ranked.length === 0) {
      const emptyTitle = _ocT(
        'oc_empty_title',
        'Waiting for the first score',
        'Esperando la primera puntuación'
      );
      const emptyDesc = _ocT(
        'oc_empty_desc',
        'Finish the puzzle or share the link so friends can join and post their scores.',
        'Completa el reto o comparte el enlace para que tus amigos se unan y compitan.'
      );
      boardHtml =
        `<div class="fa-oc-empty">` +
        `<div class="fa-oc-empty-icon">${faIconSvg(ICON_EMOJI_EVENTS, 28)}</div>` +
        `<div class="fa-oc-empty-title">${escapeStatsHtml(emptyTitle)}</div>` +
        `<p class="fa-oc-empty-desc">${escapeStatsHtml(emptyDesc)}</p>` +
        `<button id="fa-oc-play-now-btn" type="button" class="fa-oc-primary-btn">${escapeStatsHtml(playLabel)}</button>` +
        `</div>`;
    } else {
      const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
      const rowsHtml = ranked
        .map((row) => {
          const isMe = _isOpenChallengeEntryMe(row, myParticipantId);
          const isHost = _isOpenChallengeEntryHost(row, challenge);
          const fmt = formatChallengeStats({
            gameId: challenge.gameId,
            score: num(row.score),
            maxScore: num(row.maxScore),
            lives: num(row.lives),
            outcome: row.outcome,
            lang: isSpanishLocale() ? 'es' : 'en',
          });
          const medal = ['🥇', '🥈', '🥉'][row.rank - 1] || `#${row.rank}`;
          const outcomeCls =
            row.outcome === 'win' ? 'is-win' : row.outcome === 'partial' ? 'is-partial' : 'is-loss';
          const livesText = Number.isFinite(Number(row.lives)) ? `❤️ ${Number(row.lives)}` : '—';
          const timeText = num(row.solveTimeSec) > 0 ? formatSolveTime(row.solveTimeSec) : '—';
          const raritySub =
            row.rarityScore != null && Number.isFinite(Number(row.rarityScore))
              ? `<span class="fa-oc-substat">💎 ${Math.round(Number(row.rarityScore))}</span>`
              : '';
          return (
            `<tr class="fa-oc-row${isMe ? ' is-current-player' : ''}">` +
            `<td class="fa-oc-cell-rank">${medal}</td>` +
            `<td class="fa-oc-cell-player">` +
            `<span class="fa-oc-player-name">${escapeStatsHtml(row.playerName)}</span>` +
            `${isMe ? `<span class="fa-oc-pill fa-oc-pill--you">${escapeStatsHtml(youBadge)}</span>` : ''}` +
            `${isHost && !isMe ? `<span class="fa-oc-pill fa-oc-pill--host">${escapeStatsHtml(hostBadge)}</span>` : ''}` +
            `</td>` +
            `<td class="fa-oc-cell-score"><span class="fa-oc-score-badge ${outcomeCls}">${escapeStatsHtml(fmt.scoreText)}</span>${raritySub}</td>` +
            `${mode.hasLives ? `<td class="fa-oc-cell-lives">${escapeStatsHtml(livesText)}</td>` : ''}` +
            `<td class="fa-oc-cell-time">${escapeStatsHtml(timeText)}</td>` +
            `</tr>`
          );
        })
        .join('');

      const waitingBanner =
        ranked.length === 1
          ? `<div class="fa-oc-waiting-note">${escapeStatsHtml(_ocT('oc_waiting_friends', 'You’re on the board! Share the link to invite friends and refresh for live rankings.', '¡Ya estás en la tabla! Comparte el enlace para invitar amigos y actualiza para ver los resultados en vivo.'))}</div>`
          : '';

      const boardRegionAria = _ocT(
        'oc_leaderboard_region_aria',
        'Open Challenge leaderboard',
        'Clasificación del Reto Abierto'
      );

      boardHtml =
        `<div class="fa-oc-table-wrap fa-scroll-region" tabindex="0" role="region" aria-label="${escapeStatsHtml(boardRegionAria)}">` +
        `<table class="fa-oc-table" aria-label="${escapeStatsHtml(title)}">` +
        `<thead><tr>` +
        `<th scope="col">${escapeStatsHtml(_ocT('oc_col_rank', '#', '#'))}</th>` +
        `<th scope="col">${escapeStatsHtml(_ocT('oc_col_player', 'Player', 'Jugador'))}</th>` +
        `<th scope="col">${escapeStatsHtml(_ocT('oc_col_score', 'Result', 'Resultado'))}</th>` +
        `${mode.hasLives ? `<th scope="col">${escapeStatsHtml(_ocT('oc_col_lives', 'Lives', 'Vidas'))}</th>` : ''}` +
        `<th scope="col">${escapeStatsHtml(_ocT('oc_col_time', 'Time', 'Tiempo'))}</th>` +
        `</tr></thead>` +
        `<tbody>${rowsHtml}</tbody>` +
        `</table>` +
        `</div>` +
        `<p class="fa-oc-tiebreak">${escapeStatsHtml(tieNote)}</p>` +
        waitingBanner;
    }

    const syncState = getOpenChallengeSyncState(challenge.id);
    const retryLabel = _ocT('oc_retry_cta', 'Retry Sync', 'Reintentar');
    let syncNoticeHtml = '';
    if (syncState?.status === 'pending_sync') {
      const badgeLabel = _ocT('oc_pending_badge', 'Pending sync', 'Sincronización pendiente');
      const noticeMsg = getOpenChallengeSyncCopy('transient');
      syncNoticeHtml =
        `<div class="fa-oc-sync-banner is-pending" role="status">` +
        `<div class="fa-oc-sync-copy">` +
        `<span class="fa-oc-sync-badge">${faIconSvg(ICON_WARNING, 13)}<span>${escapeStatsHtml(badgeLabel)}</span></span>` +
        `<span class="fa-oc-sync-text">${escapeStatsHtml(noticeMsg)}</span>` +
        `</div>` +
        `<button id="fa-oc-retry-sync-btn" type="button" class="fa-oc-retry-btn">${faIconSvg(ICON_ROTATE_RIGHT, 14)}<span>${escapeStatsHtml(retryLabel)}</span></button>` +
        `</div>`;
    } else if (syncState?.status === 'terminal_error') {
      const errMsg = getOpenChallengeSyncCopy(syncState.errorCode);
      syncNoticeHtml =
        `<div class="fa-oc-sync-banner is-error" role="alert">` +
        `<div class="fa-oc-sync-copy">` +
        `${faIconSvg(ICON_WARNING, 15, 'shrink-0')}` +
        `<span class="fa-oc-sync-text">${escapeStatsHtml(errMsg)}</span>` +
        `</div>` +
        `</div>`;
    }

    const returningBanner =
      opts.returning && myEntry
        ? `<div class="fa-oc-returning-note">${escapeStatsHtml(_ocT('oc_returning_notice', `Welcome back, ${myEntry.playerName}! Your result is already recorded on this leaderboard.`, `¡Bienvenido de nuevo, ${myEntry.playerName}! Tu resultado ya está guardado en esta clasificación.`, { name: myEntry.playerName }))}</div>`
        : '';

    const needsPlayCta =
      !myEntry &&
      ranked.length > 0 &&
      syncState?.status !== 'pending_sync' &&
      syncState?.status !== 'terminal_error';
    const playCtaHtml = needsPlayCta
      ? `<button id="fa-oc-play-now-btn" type="button" class="fa-oc-primary-btn fa-oc-play-cta">${escapeStatsHtml(joined?.playerName ? playLabel : _ocT('oc_join_cta', 'Join & Play', 'Unirme y Jugar'))}</button>`
      : '';
    const rematchTarget = myEntry ? resolveOpenChallengeRematchTarget(challenge, { lang }) : null;
    let rematchCtaHtml = '';
    if (rematchTarget) {
      const rematchLabel =
        rematchTarget.type === 'game'
          ? _ocT(
              'oc_rematch_next_cta',
              `Next Puzzle Rematch: ${rematchTarget.title}`,
              `Revancha Siguiente Reto: ${rematchTarget.title}`,
              { game: rematchTarget.title }
            )
          : _ocT(
              'oc_rematch_all_done_cta',
              'All Done! Browse Open Challenges',
              '¡Todo Completado! Ver Retos Abiertos'
            );
      const rematchAria =
        rematchTarget.type === 'game'
          ? _ocT(
              'oc_rematch_next_aria',
              `Start an Open Challenge rematch on ${rematchTarget.title}`,
              `Iniciar una revancha de Reto Abierto en ${rematchTarget.title}`,
              { game: rematchTarget.title }
            )
          : _ocT(
              'oc_rematch_all_done_aria',
              'All daily games completed. Return to lobby Open Challenges',
              'Todos los juegos diarios completados. Volver a Retos Abiertos en el lobby'
            );
      rematchCtaHtml = `<button id="fa-oc-rematch-btn" type="button" class="fa-oc-primary-btn fa-oc-rematch-btn" data-rematch-type="${escapeStatsHtml(rematchTarget.type)}" data-rematch-url="${escapeStatsHtml(rematchTarget.url)}" aria-label="${escapeStatsHtml(rematchAria)}">${faIconSvg(ICON_EMOJI_EVENTS, 16)}<span>${escapeStatsHtml(rematchLabel)}</span></button>`;
    }
    const shareExpanded =
      typeof opts.shareExpanded === 'boolean'
        ? opts.shareExpanded
        : Boolean(opts.justCreated || myEntry || !needsPlayCta);
    const refreshHeaderBtnHtml = `<button id="fa-oc-refresh-btn" type="button" class="fa-oc-icon-btn" aria-label="${escapeStatsHtml(refreshAria)}" title="${escapeStatsHtml(refreshLabel)}">${faIconSvg(ICON_ROTATE_RIGHT, 20)}</button>`;
    const shareDrawerHtml =
      `<button id="fa-oc-share-toggle-btn" type="button" class="fa-oc-secondary-btn fa-oc-share-toggle" aria-expanded="${shareExpanded ? 'true' : 'false'}" aria-controls="fa-oc-share-drawer">` +
      `${faIconSvg(_CH_ICON_SHARE, 16, 'fa-oc-share-toggle-icon')}` +
      `<span>${escapeStatsHtml(shareToggleLabel)}</span>` +
      `${faIconSvg(_CH_ICON_CHEVRON_DOWN, 16, 'fa-oc-share-toggle-chevron')}` +
      `</button>` +
      `<div id="fa-oc-share-drawer" class="fa-oc-share-drawer${shareExpanded ? '' : ' hidden'}"${shareExpanded ? '' : ' hidden'}>` +
      `<div class="fa-oc-share-bar">` +
      `<input id="fa-oc-share-url-input" class="fa-oc-url-input" type="text" readonly value="${escapeStatsHtml(shareUrl)}" aria-label="${escapeStatsHtml(shareUrlAria)}" />` +
      `<div class="fa-oc-share-actions">` +
      `<button id="fa-oc-copy-btn" type="button" class="fa-oc-action-btn fa-oc-action-btn--accent">${faIconSvg(_CH_ICON_LINK, 15)}<span>${escapeStatsHtml(copyLabel)}</span></button>` +
      `<button id="fa-oc-image-btn" type="button" class="fa-oc-action-btn">${faIconSvg(ICON_DOWNLOAD, 15)}<span>${escapeStatsHtml(imageLabel)}</span></button>` +
      `<button id="fa-oc-wa-btn" type="button" class="fa-oc-action-btn fa-oc-action-btn--wa">${faIconSvg(_CH_ICON_CHAT, 15)}<span>WhatsApp</span></button>` +
      `</div>` +
      `</div>` +
      `</div>`;

    _ocSetCardBody(
      card,
      title,
      sub,
      syncNoticeHtml +
        returningBanner +
        `<div class="fa-oc-summary-strip">` +
        `<div class="fa-oc-metric"><span class="fa-oc-metric-val">${totalPlayers}</span><span class="fa-oc-metric-lbl">${escapeStatsHtml(_ocT('oc_stat_players', 'Players', 'Jugadores'))}</span></div>` +
        `<div class="fa-oc-metric"><span class="fa-oc-metric-val">${solvedPct}%</span><span class="fa-oc-metric-lbl">${escapeStatsHtml(_ocT('oc_stat_solved', 'Solved', 'Resueltos'))}</span></div>` +
        `<div class="fa-oc-metric"><span class="fa-oc-metric-val">${escapeStatsHtml(bestTimeStr)}</span><span class="fa-oc-metric-lbl">${escapeStatsHtml(_ocT('oc_stat_best_time', 'Best Time', 'Mejor Tiempo'))}</span></div>` +
        `</div>` +
        boardHtml,
      {
        headerActionsHtml: refreshHeaderBtnHtml,
        footerHtml: playCtaHtml + rematchCtaHtml + shareDrawerHtml,
      }
    );

    const shareToggleBtn = _ocQ(card, 'fa-oc-share-toggle-btn');
    const shareDrawer = _ocQ(card, 'fa-oc-share-drawer');
    if (shareToggleBtn && shareDrawer) {
      shareToggleBtn.onclick = () => {
        const nextExpanded = shareToggleBtn.getAttribute?.('aria-expanded') !== 'true';
        shareToggleBtn.setAttribute?.('aria-expanded', nextExpanded ? 'true' : 'false');
        if (nextExpanded) {
          shareDrawer.classList?.remove?.('hidden');
          shareDrawer.removeAttribute?.('hidden');
        } else {
          shareDrawer.classList?.add?.('hidden');
          shareDrawer.setAttribute?.('hidden', '');
        }
      };
    }

    const copyBtn = _ocQ(card, 'fa-oc-copy-btn');
    if (copyBtn) {
      copyBtn.onclick = () => _ocCopyAndShare(challenge, shareUrl, 'oc_dashboard');
    }

    const imageBtn = _ocQ(card, 'fa-oc-image-btn');
    if (imageBtn) {
      imageBtn.onclick = () => {
        if (imageBtn.disabled) return;
        const defaultHtml = imageBtn.innerHTML;
        const waitLabel = _ocT('img_wait', 'CREATING...', 'CREANDO...');
        const savedLabel = _ocT('img_saved', 'SAVED!', '¡LISTO!');
        imageBtn.disabled = true;
        imageBtn.innerHTML = `${faIconSvg(ICON_DOWNLOAD, 15)}<span>${escapeStatsHtml(waitLabel)}</span>`;
        Promise.resolve(
          window.FootyUI?.shareOpenChallengeImage?.({
            challenge,
            ranked,
            myParticipantId,
            shareUrl,
            shareSurface: 'oc_dashboard',
          })
        )
          .then((res) => {
            if (
              res &&
              (res.method === 'web_share_image' ||
                (res.method === 'image_download' && res.downloaded !== false))
            ) {
              imageBtn.innerHTML = `${faIconSvg(ICON_DOWNLOAD, 15)}<span>${escapeStatsHtml(savedLabel)}</span>`;
              setTimeout(() => {
                imageBtn.innerHTML = defaultHtml;
                imageBtn.disabled = false;
              }, 1400);
            } else {
              imageBtn.innerHTML = defaultHtml;
              imageBtn.disabled = false;
            }
          })
          .catch(() => {
            imageBtn.innerHTML = defaultHtml;
            imageBtn.disabled = false;
          });
      };
    }

    const waBtn = _ocQ(card, 'fa-oc-wa-btn');
    if (waBtn) {
      waBtn.onclick = () => {
        _ocTrackShare(challenge, 'oc_dashboard', 'whatsapp', 'whatsapp', shareUrl);
        const gameName = getGameDisplayName
          ? getGameDisplayName(challenge.gameId)
          : challenge.gameId;
        const numVal = Number(challenge.puzzleNum);
        const hasValidNum = Number.isInteger(numVal) && numVal > 0;
        const gameLabel = hasValidNum ? `${gameName} #${numVal}` : gameName;
        const msg = _ocT(
          hasValidNum ? 'oc_share_wa_text' : 'oc_share_wa_text_no_num',
          `⚽ Join my Playmaker Open Challenge (${gameLabel})! Play the exact same puzzle and see where you rank: ${shareUrl}`,
          `⚽ ¡Únete a mi Reto Abierto de Playmaker (${gameLabel})! Juega el mismo reto y mira tu puesto: ${shareUrl}`,
          hasValidNum
            ? { game: gameName, num: numVal, url: shareUrl }
            : { game: gameName, url: shareUrl }
        );
        window.open?.(
          `https://wa.me/?text=${encodeURIComponent(msg)}`,
          '_blank',
          'noopener,noreferrer'
        );
      };
    }

    const refreshBtn = _ocQ(card, 'fa-oc-refresh-btn');
    if (refreshBtn) {
      refreshBtn.onclick = async () => {
        const wasShareExpanded = shareToggleBtn?.getAttribute?.('aria-expanded') === 'true';
        refreshBtn.disabled = true;
        refreshBtn.setAttribute?.(
          'aria-label',
          _ocT('oc_refreshing', 'Refreshing...', 'Actualizando...')
        );
        let syncedChallenge = null;
        if (getOpenChallengeSyncState(challenge.id)?.status === 'pending_sync') {
          const syncRes = await retryPendingOpenChallengeSync(challenge.id, {
            method: 'manual_refresh',
            shareSurface: 'oc_dashboard_refresh',
          });
          if (syncRes?.status === 'success' && syncRes.challenge) {
            syncedChallenge = syncRes.challenge;
          }
        }
        const res = await fetchOpenChallenge(challenge.id);
        const updatedChallenge =
          res?.status === 'success' && res.challenge && !res.fromCache
            ? res.challenge
            : syncedChallenge;
        if (updatedChallenge) {
          runtimeState.activeOpenChallenge = updatedChallenge;
          renderOpenChallengeBanner(updatedChallenge);
          _renderDashboardView(card, updatedChallenge, {
            shareSurface: 'oc_dashboard_refresh',
            isRefresh: true,
            shareExpanded: wasShareExpanded,
          });
          _focusOpenChallengeView('#fa-oc-refresh-btn');
          toast(
            syncedChallenge
              ? _ocT(
                  'oc_sync_success',
                  'Score synced to the leaderboard!',
                  '¡Puntuación sincronizada en la clasificación!'
                )
              : _ocT('oc_updated_now', 'Updated just now', 'Actualizado ahora')
          );
        } else {
          refreshBtn.disabled = false;
          refreshBtn.setAttribute?.('aria-label', refreshAria);
          toast(
            res?.fromCache
              ? _ocT(
                  'oc_refresh_cached_error',
                  "Couldn't refresh live rankings. Showing last saved standings.",
                  'No se pudo actualizar la clasificación en vivo. Mostrando los últimos resultados guardados.'
                )
              : _ocT(
                  'oc_refresh_error',
                  "Couldn't refresh live rankings right now. Please try again.",
                  'No se pudo actualizar la clasificación en vivo ahora mismo. Inténtalo de nuevo.'
                ),
            'error'
          );
        }
      };
    }

    const retrySyncBtn = _ocQ(card, 'fa-oc-retry-sync-btn');
    if (retrySyncBtn) {
      retrySyncBtn.onclick = async () => {
        retrySyncBtn.disabled = true;
        retrySyncBtn.innerHTML = `${faIconSvg(ICON_ROTATE_RIGHT, 14)}<span>${escapeStatsHtml(_ocT('oc_retrying', 'Syncing...', 'Sincronizando...'))}</span>`;
        const syncRes = await retryPendingOpenChallengeSync(challenge.id, {
          method: 'manual_retry',
          shareSurface: 'oc_dashboard',
        });
        if (syncRes?.status === 'success' && syncRes.challenge) {
          renderOpenChallengeBanner(syncRes.challenge);
          _renderDashboardView(card, syncRes.challenge, {
            shareSurface: 'oc_dashboard_retry',
            skipTrack: true,
          });
          _focusOpenChallengeView('#fa-oc-copy-btn');
          toast(
            _ocT(
              'oc_sync_success',
              'Score synced to the leaderboard!',
              '¡Puntuación sincronizada en la clasificación!'
            )
          );
        } else {
          _renderDashboardView(card, syncRes?.challenge || challenge, {
            shareSurface: 'oc_dashboard_retry',
            skipTrack: true,
          });
          _focusOpenChallengeView(syncRes?.terminal ? '#fa-oc-copy-btn' : '#fa-oc-retry-sync-btn');
          toast(
            syncRes?.terminal
              ? syncRes.message
              : _ocT(
                  'oc_sync_still_pending',
                  'Still couldn’t sync. We’ll keep your score queued.',
                  'Aún no se pudo sincronizar. Mantendremos tu puntuación en cola.'
                )
          );
        }
      };
    }

    const playNowBtn = _ocQ(card, 'fa-oc-play-now-btn');
    if (playNowBtn) {
      playNowBtn.onclick = () => {
        if (!joined?.playerName) {
          _renderJoinView(card, challenge);
          _focusOpenChallengeView('#fa-oc-join-name-input');
        } else {
          closeOpenChallengeModal();
        }
      };
    }

    const rematchBtn = _ocQ(card, 'fa-oc-rematch-btn');
    if (rematchBtn && rematchTarget) {
      rematchBtn.onclick = () => {
        trackEvent('open_challenge_rematch_clicked', {
          gameId: challenge.gameId,
          puzzleNum: challenge.puzzleNum,
          challenge_id: challenge.id,
          from_game: challenge.gameId,
          to_game: rematchTarget.gameId,
          locale: lang,
          useBeacon: true,
          extraDetails: `challenge_id: ${challenge.id} | from_game: ${challenge.gameId} | to_game: ${rematchTarget.gameId} | target_type: ${rematchTarget.type}`,
        });
        if (typeof opts.onNavigate === 'function') {
          opts.onNavigate(rematchTarget.url, rematchTarget);
        } else if (typeof window !== 'undefined' && window.location) {
          if (typeof window.location.assign === 'function') {
            window.location.assign(rematchTarget.url);
          } else {
            window.location.href = rematchTarget.url;
          }
        }
      };
    }
  }

  function resolveOpenChallengeRematchTarget(challenge, opts = {}) {
    const lang =
      opts.lang === 'es' || opts.lang === 'en' ? opts.lang : isSpanishLocale() ? 'es' : 'en';
    const excludeGameId =
      opts.excludeGameId !== undefined ? opts.excludeGameId : challenge?.gameId || '';
    const snap = FootyDailyProgress.getSnapshot({
      context: 'game',
      lang,
      excludeGameId,
      ...(opts.snapshotOpts || {}),
    });
    if (snap?.nextGame?.url) {
      const baseUrl = snap.nextGame.url;
      const sep = baseUrl.includes('?') ? '&' : '?';
      return {
        type: 'game',
        game: snap.nextGame,
        gameId: snap.nextGame.id || '',
        title: snap.nextGame.title || snap.nextGame.id || '',
        url: `${baseUrl}${sep}oc_rematch=1`,
        locale: lang,
        league: snap.league || '',
      };
    }
    const lobbyBase = lang === 'es' ? '/es/' : '/';
    return {
      type: 'lobby',
      game: null,
      gameId: 'lobby',
      title: '',
      url: `${lobbyBase}?cat=open_challenge`,
      locale: lang,
      league: snap?.league || '',
    };
  }

  function openOpenChallengeModal(opts = {}) {
    const modal = _ensureOpenChallengeModal();
    if (!modal) return null;
    const card = modal.querySelector?.('#fa-oc-card') || $id('fa-oc-card');
    if (!card) return null;

    const meta = getActiveGameMetadata();
    const gameId = opts.gameId || meta.gameId || '';
    const puzzleNum = opts.puzzleNum != null ? Number(opts.puzzleNum) : meta.puzzleNum || 0;
    const leagueSlug = normSlug(opts.leagueSlug !== undefined ? opts.leagueSlug : meta.leagueSlug);
    const active = opts.challenge || getActiveOpenChallenge(gameId, puzzleNum, leagueSlug);

    let mode = opts.mode;
    if (!mode) {
      mode = active ? 'dashboard' : 'create';
    }

    if (mode === 'join' && active) {
      _renderJoinView(card, active);
    } else if (mode === 'dashboard' && active) {
      _renderDashboardView(card, active, {
        returning: Boolean(opts.returning),
        shareSurface: opts.shareSurface || 'header_btn',
        isRefresh: Boolean(opts.isRefresh),
      });
      if (!opts.skipAutoRetry && getOpenChallengeSyncState(active.id)?.status === 'pending_sync') {
        retryPendingOpenChallengeSync(active.id, {
          method: 'auto_retry',
          shareSurface: opts.shareSurface || 'header_btn',
        })
          .then((syncRes) => {
            if (syncRes?.status === 'success' && syncRes.challenge) {
              renderOpenChallengeBanner(syncRes.challenge);
              if (!modal.classList?.contains('hidden')) {
                _renderDashboardView(card, syncRes.challenge, {
                  shareSurface: opts.shareSurface || 'header_btn',
                  isRefresh: true,
                  skipTrack: true,
                });
                _focusOpenChallengeView('#fa-oc-copy-btn');
              }
            } else if (syncRes?.terminal && !modal.classList?.contains('hidden')) {
              _renderDashboardView(card, syncRes.challenge || active, {
                shareSurface: opts.shareSurface || 'header_btn',
                skipTrack: true,
              });
              _focusOpenChallengeView('#fa-oc-copy-btn');
            }
          })
          .catch(() => {});
      }
    } else {
      _renderCreateView(card, {
        gameId,
        puzzleNum,
        leagueSlug,
        initialEntry: opts.initialEntry || null,
        entrySource: opts.entrySource || opts.entry_source || opts.shareSurface || 'direct',
      });
    }

    modal.classList?.remove('hidden');
    FootyDialog.open(modal, {
      triggerEl: opts.triggerEl || null,
      onRequestClose: closeOpenChallengeModal,
    });
    return modal;
  }

  function renderOpenChallengeMismatchBanner(challenge) {
    if (!challenge || !challenge.id) return null;
    const mount = resolveChallengeBannerMount();
    if (!mount) return null;

    const isEs = isSpanishLocale();
    const targetUrl = buildOpenChallengeUrl(challenge.id, {
      gameId: challenge.gameId,
      puzzleNum: challenge.puzzleNum,
      leagueSlug: challenge.leagueSlug,
      matchId: challenge.matchId,
      lang: isEs ? 'es' : 'en',
    });
    const gameName = getGameDisplayName ? getGameDisplayName(challenge.gameId) : challenge.gameId;
    const targetLabel =
      challenge.puzzleNum > 0
        ? `${gameName || 'Playmaker'} #${challenge.puzzleNum}`
        : gameName || 'Playmaker';
    const msgText = _ocT(
      'oc_scope_mismatch_banner',
      `This Open Challenge is for ${targetLabel}, not this puzzle.`,
      `Este Reto Abierto es para ${targetLabel}, no para este reto.`,
      { target: targetLabel }
    );
    const ctaLabel = _ocT('oc_scope_mismatch_cta', 'Open Puzzle', 'Ir al Reto');
    const dismissLabel = _ocT('challenge_dismiss_aria', 'Dismiss challenge', 'Ocultar reto');
    const bannerLabel = _ocT(
      'oc_scope_mismatch_aria',
      'Different puzzle challenge',
      'Reto de otro día'
    );

    let banner = $id('fa-challenge-banner');
    if (!banner) {
      banner = $el('div');
      banner.id = 'fa-challenge-banner';
      mount.anchorParent.insertBefore(banner, mount.anchorBefore || null);
    }
    banner.classList?.remove('hidden', 'fa-challenge-banner--open');
    banner.classList?.add('fa-challenge-banner--invalid', 'fa-challenge-banner--mismatch');
    banner.setAttribute?.('role', 'status');
    banner.setAttribute?.('aria-live', 'polite');
    banner.setAttribute?.('aria-label', bannerLabel);
    banner.innerHTML =
      `<div class="fa-challenge-banner-body">` +
      `${faIconSvg(ICON_WARNING, 18, 'fa-challenge-banner-icon shrink-0')}` +
      `<span class="fa-challenge-banner-text">${escapeStatsHtml(msgText)}</span>` +
      `</div>` +
      `<div class="fa-oc-banner-actions">` +
      `<button id="fa-oc-mismatch-go-btn" type="button" class="fa-oc-banner-btn" data-target-url="${escapeStatsHtml(targetUrl)}"><span>${escapeStatsHtml(ctaLabel)}</span></button>` +
      `<button id="fa-challenge-dismiss-btn" type="button" class="fa-challenge-dismiss-btn" aria-label="${escapeStatsHtml(dismissLabel)}">${faIconSvg(ICON_CLOSE, 18)}</button>` +
      `</div>`;

    const goBtn = _ocQ(banner, 'fa-oc-mismatch-go-btn');
    if (goBtn) {
      goBtn.onclick = () => {
        if (targetUrl && typeof window !== 'undefined' && window.location) {
          window.location.href = targetUrl;
        }
      };
    }
    const dismissBtn = _ocQ(banner, 'fa-challenge-dismiss-btn');
    if (dismissBtn) {
      dismissBtn.onclick = () => {
        _removeChallengeBanner(banner);
      };
    }
    return banner;
  }

  async function initOpenChallenge() {
    if (typeof window === 'undefined' || !window.location) return null;
    const meta = getActiveGameMetadata();
    if (
      !meta.gameId ||
      meta.gameId === 'lobby' ||
      !GAMES_REGISTRY.some((g) => g.id === meta.gameId) ||
      isPendingLeagueLoad(meta.gameId)
    ) {
      runtimeState.activeOpenChallenge = null;
      return null;
    }

    const rawOc = readRawOpenChallengeParam();
    if (rawOc !== null) {
      const id = normalizeOpenChallengeId(rawOc);
      if (!id) {
        trackEvent('challenge_link_invalid', {
          gameId: meta.gameId,
          puzzleNum: meta.puzzleNum,
          extraDetails: 'reason: malformed_id | link_type: open_challenge',
        });
        renderInvalidChallengeBanner();
        return null;
      }
      const renderOcLinkError = (reason) => {
        trackEvent('challenge_link_invalid', {
          gameId: meta.gameId,
          puzzleNum: meta.puzzleNum,
          challenge_id: id,
          extraDetails: `challenge_id: ${id} | reason: ${reason} | link_type: open_challenge`,
        });
        const banner = renderInvalidChallengeBanner();
        const textEl = banner?.querySelector?.('.fa-challenge-banner-text');
        if (textEl) {
          textEl.textContent =
            reason === 'network_error'
              ? _ocT(
                  'oc_load_error_banner',
                  "Couldn't load this Open Challenge right now — check your connection or play solo.",
                  'No pudimos cargar este Reto Abierto ahora mismo — comprueba tu conexión o juega en solitario.'
                )
              : _ocT(
                  'oc_not_found',
                  'This Open Challenge link was not found or has expired — play solo instead!',
                  'Este enlace de Reto Abierto no existe o caducó — ¡juega en solitario!'
                );
        }
        return null;
      };

      let challenge = null;
      if (getOpenChallengeSyncState(id)?.status === 'pending_sync') {
        const retryRes = await retryPendingOpenChallengeSync(id, {
          method: 'auto_retry',
          shareSurface: 'oc_returning_link',
        });
        if (retryRes?.status === 'success' && retryRes.challenge) {
          challenge = retryRes.challenge;
        } else if (retryRes?.status === 'not_found') {
          return renderOcLinkError('not_found');
        } else if (retryRes?.status === 'pending_sync' && retryRes.challenge) {
          challenge = retryRes.challenge;
        }
      }

      if (!challenge) {
        const res = await fetchOpenChallenge(id);
        if (res?.status !== 'success' || !res.challenge) {
          return renderOcLinkError(res?.status === 'error' ? 'network_error' : 'not_found');
        }
        challenge = res.challenge;
      }

      const scopeCheck = _checkOpenChallengeScope(challenge, meta);
      if (!scopeCheck.matches) {
        runtimeState.activeOpenChallenge = null;
        trackEvent('challenge_link_invalid', {
          gameId: meta.gameId,
          puzzleNum: meta.puzzleNum,
          challenge_id: challenge.id,
          extraDetails: `challenge_id: ${challenge.id} | reason: ${scopeCheck.reason} | link_type: open_challenge`,
        });
        renderOpenChallengeMismatchBanner(challenge);
        return null;
      }

      runtimeState.activeOpenChallenge = challenge;
      _setScopeOpenChallengeId(meta.gameId, meta.puzzleNum, meta.leagueSlug, challenge.id);

      renderOpenChallengeBanner(challenge);

      const participantId = getOpenChallengeParticipantId();
      const joined = _readJoinedOpenChallenge(challenge.id);
      const syncState = getOpenChallengeSyncState(challenge.id);
      const alreadySubmitted = Boolean(
        syncState?.status !== 'pending_sync' &&
        syncState?.status !== 'terminal_error' &&
        (joined?.submitted ||
          (Array.isArray(challenge.entries) &&
            challenge.entries.some((e) => _isOpenChallengeEntryMe(e, participantId))))
      );

      trackEvent('open_challenge_opened', {
        gameId: challenge.gameId || meta.gameId,
        puzzleNum: challenge.puzzleNum || meta.puzzleNum,
        challenge_id: challenge.id,
        extraDetails: `challenge_id: ${challenge.id} | already_submitted: ${alreadySubmitted} | has_joined_name: ${Boolean(joined?.playerName)}`,
      });

      if (
        alreadySubmitted ||
        syncState?.status === 'pending_sync' ||
        syncState?.status === 'terminal_error'
      ) {
        openOpenChallengeModal({
          mode: 'dashboard',
          challenge,
          returning: alreadySubmitted,
          skipAutoRetry: true,
          shareSurface: 'oc_returning_link',
        });
      } else if (!joined?.playerName) {
        openOpenChallengeModal({ mode: 'join', challenge });
      }
      return challenge;
    }

    let existing = getActiveOpenChallenge(meta.gameId, meta.puzzleNum, meta.leagueSlug);
    const searchStr = window.location.search || '';
    const wantsOc = /[?&]mode=open-challenge(?:&|$)/.test(searchStr);
    const wantsRematch = /[?&]oc_rematch=1(?:&|$)/.test(searchStr);
    if (existing) {
      if (getOpenChallengeSyncState(existing.id)?.status === 'pending_sync') {
        const retryRes = await retryPendingOpenChallengeSync(existing.id, {
          method: 'auto_retry',
          shareSurface: 'init_scoped',
        });
        if (retryRes?.status === 'success' && retryRes.challenge) {
          existing = retryRes.challenge;
          runtimeState.activeOpenChallenge = existing;
        }
      }
      renderOpenChallengeBanner(existing);
    }
    if (wantsRematch) {
      openOpenChallengeModal({ mode: 'create', entrySource: 'oc_rematch' });
      _focusOpenChallengeView(
        getChallengeName() ? '#fa-oc-submit-create-btn' : '#fa-oc-name-input'
      );
    } else if (wantsOc) {
      openOpenChallengeModal(
        existing
          ? { mode: 'dashboard', challenge: existing, shareSurface: 'lobby_deeplink' }
          : { mode: 'create', entrySource: 'lobby_deeplink' }
      );
    }
    return existing || null;
  }

  // ── Module: src/footy-ui/js/scorecard-image.js ──
  // Zero-dependency Canvas 2D 1080x1080 PNG Scorecard Generator
  // Loaded lazily on demand by share.js (ESM chunk) and footy-lobby.js (standalone ESM bundle).

  const CARD_SIZE = 1080;
  const FONT_DISPLAY =
    "'Barlow Condensed', 'Space Grotesk', 'Anton', system-ui, -apple-system, sans-serif";
  const FONT_BODY = "'Space Grotesk', 'Inter', system-ui, -apple-system, sans-serif";
  const FONT_MONO = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, monospace";

  function getScorecardPalette(prefs) {
    const theme = prefs?.theme === 'light' ? 'light' : 'dark';
    const high = prefs?.contrast === 'high';
    const isLight = theme === 'light';

    if (isLight) {
      return {
        theme: 'light',
        highContrast: high,
        bgTop: '#f8fafc',
        bgBottom: '#e9eef5',
        pitchLine: high ? 'rgba(15, 23, 42, 0.12)' : 'rgba(15, 23, 42, 0.07)',
        glow: high ? 'rgba(245, 121, 58, 0.16)' : 'rgba(22, 163, 74, 0.14)',
        cardBg: '#ffffff',
        cardBorder: high ? '#0f172a' : 'rgba(15, 23, 42, 0.14)',
        panelBg: '#f1f5f9',
        panelBorder: high ? '#334155' : 'rgba(15, 23, 42, 0.12)',
        textPrimary: '#0f172a',
        textSecondary: '#334155',
        textMuted: '#475569',
        accent: high ? '#ea580c' : '#15803d',
        accentBg: high ? 'rgba(234, 88, 12, 0.14)' : 'rgba(21, 128, 61, 0.12)',
        accentText: '#ffffff',
        tileWin: high ? '#f97316' : '#22c55e',
        tileWinBorder: high ? '#c2410c' : '#15803d',
        tilePartial: high ? '#0284c7' : '#eab308',
        tilePartialBorder: high ? '#0369a1' : '#a16207',
        tileLoss: high ? '#b91c1c' : '#ef4444',
        tileLossBorder: high ? '#7f1d1d' : '#b91c1c',
        tileEmpty: '#cbd5e1',
        tileEmptyBorder: '#94a3b8',
        rarityBg: high ? 'rgba(2, 132, 199, 0.14)' : 'rgba(99, 102, 241, 0.12)',
        rarityBorder: high ? '#0284c7' : '#6366f1',
        rarityText: high ? '#0369a1' : '#4338ca',
        streakBg: high ? 'rgba(234, 88, 12, 0.15)' : 'rgba(245, 158, 11, 0.15)',
        streakText: high ? '#c2410c' : '#b45309',
      };
    }

    return {
      theme: 'dark',
      highContrast: high,
      bgTop: '#0d1114',
      bgBottom: '#07090b',
      pitchLine: high ? 'rgba(255, 255, 255, 0.1)' : 'rgba(57, 255, 20, 0.06)',
      glow: high ? 'rgba(249, 115, 22, 0.18)' : 'rgba(57, 255, 20, 0.14)',
      cardBg: '#14181c',
      cardBorder: high ? 'rgba(255, 255, 255, 0.34)' : 'rgba(57, 255, 20, 0.24)',
      panelBg: '#1c2127',
      panelBorder: high ? 'rgba(255, 255, 255, 0.26)' : 'rgba(255, 255, 255, 0.1)',
      textPrimary: '#f8fafc',
      textSecondary: '#cbd5e1',
      textMuted: '#94a3b8',
      accent: high ? '#fb923c' : '#39ff14',
      accentBg: high ? 'rgba(249, 115, 22, 0.2)' : 'rgba(57, 255, 20, 0.14)',
      accentText: '#06120c',
      tileWin: high ? '#f97316' : '#22c55e',
      tileWinBorder: high ? '#fdba74' : '#4ade80',
      tilePartial: high ? '#38bdf8' : '#facc15',
      tilePartialBorder: high ? '#bae6fd' : '#fde047',
      tileLoss: high ? '#f43f5e' : '#ef4444',
      tileLossBorder: high ? '#fda4af' : '#f87171',
      tileEmpty: '#2b323b',
      tileEmptyBorder: '#475569',
      rarityBg: high ? 'rgba(56, 189, 248, 0.18)' : 'rgba(139, 92, 246, 0.18)',
      rarityBorder: high ? '#38bdf8' : '#a78bfa',
      rarityText: high ? '#bae6fd' : '#ddd6fe',
      streakBg: high ? 'rgba(249, 115, 22, 0.22)' : 'rgba(245, 158, 11, 0.18)',
      streakText: high ? '#fdba74' : '#fcd34d',
    };
  }

  function parseEmojiGridRows(emojiGrid) {
    const raw = String(emojiGrid || '').trim();
    if (!raw) return [];
    const classify = (ch) => {
      if (ch === '🟩' || ch === '🟧' || ch === '✅' || ch === '⭐' || ch === '⭐️' || ch === '💜')
        return 'win';
      if (ch === '🟨' || ch === '🟦' || ch === '⚡') return 'partial';
      if (ch === '🟥' || ch === '❌') return 'loss';
      if (ch === '⬛' || ch === '⬜' || ch === '🔲' || ch === '🔳' || ch === '⏭' || ch === '⏭️')
        return 'empty';
      return null;
    };
    return raw
      .split('\n')
      .map((line) => {
        const tiles = [];
        for (const ch of Array.from(line)) {
          const kind = classify(ch);
          if (kind) tiles.push(kind);
        }
        return tiles;
      })
      .filter((row) => row.length > 0);
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  function fitText(ctx, text, maxWidth) {
    const str = String(text || '').trim();
    if (!str) return '';
    if (typeof ctx.measureText !== 'function') return str;
    if (ctx.measureText(str).width <= maxWidth) return str;
    let out = str;
    while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
      out = out.slice(0, -1);
    }
    return `${out}…`;
  }

  function drawBox(ctx, x, y, w, h, r, fill, stroke, lineWidth = 2) {
    drawRoundedRect(ctx, x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.lineWidth = lineWidth;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  function drawPitchBackground(ctx, palette) {
    const grad = ctx.createLinearGradient(0, 0, 0, CARD_SIZE);
    grad.addColorStop(0, palette.bgTop);
    grad.addColorStop(1, palette.bgBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, CARD_SIZE, CARD_SIZE);

    // Subtle top stadium floodlight glow
    if (typeof ctx.createRadialGradient === 'function') {
      const glow = ctx.createRadialGradient(CARD_SIZE / 2, 120, 40, CARD_SIZE / 2, 220, 620);
      glow.addColorStop(0, palette.glow);
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, CARD_SIZE, CARD_SIZE);
    }

    // Subtle football pitch geometry
    ctx.save();
    ctx.strokeStyle = palette.pitchLine;
    ctx.lineWidth = 2;
    ctx.strokeRect(36, 36, CARD_SIZE - 72, CARD_SIZE - 72);
    ctx.beginPath();
    ctx.moveTo(36, CARD_SIZE / 2);
    ctx.lineTo(CARD_SIZE - 36, CARD_SIZE / 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(CARD_SIZE / 2, CARD_SIZE / 2, 150, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(CARD_SIZE / 2, CARD_SIZE / 2, 8, 0, Math.PI * 2);
    ctx.fillStyle = palette.pitchLine;
    ctx.fill();
    ctx.restore();

    // Outer card surface
    ctx.save();
    drawBox(
      ctx,
      56,
      56,
      CARD_SIZE - 112,
      CARD_SIZE - 112,
      36,
      palette.cardBg,
      palette.cardBorder,
      3
    );
    ctx.restore();
  }

  function drawBrandHeader(ctx, palette, rightTag) {
    // Vector soccer emblem
    ctx.save();
    ctx.beginPath();
    ctx.arc(122, 126, 26, 0, Math.PI * 2);
    ctx.fillStyle = palette.accentBg;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = palette.accent;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(122, 126, 10, 0, Math.PI * 2);
    ctx.fillStyle = palette.accent;
    ctx.fill();

    ctx.fillStyle = palette.textPrimary;
    ctx.font = `800 34px ${FONT_DISPLAY}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('PLAYMAKER', 162, 128);

    // Right tag pill (e.g. #142 or YYYY-MM-DD)
    if (rightTag) {
      drawPill(ctx, {
        text: rightTag,
        font: `700 22px ${FONT_MONO}`,
        minW: 120,
        padX: 40,
        fallbackW: 180,
        rightX: CARD_SIZE - 96,
        y: 102,
        h: 48,
        fill: palette.panelBg,
        stroke: palette.panelBorder,
        color: palette.textSecondary,
      });
    }
    ctx.restore();
  }

  function drawFooter(ctx, palette, promptText) {
    ctx.save();
    ctx.strokeStyle = palette.panelBorder;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(96, CARD_SIZE - 146);
    ctx.lineTo(CARD_SIZE - 96, CARD_SIZE - 146);
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `600 24px ${FONT_BODY}`;
    ctx.fillStyle = palette.textMuted;
    ctx.fillText(fitText(ctx, promptText, 560), 96, CARD_SIZE - 104);

    ctx.textAlign = 'right';
    ctx.font = `700 26px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.fillText('playmaker.best', CARD_SIZE - 96, CARD_SIZE - 104);
    ctx.restore();
  }

  function drawTile(ctx, x, y, size, kind, palette) {
    const fillMap = {
      win: palette.tileWin,
      partial: palette.tilePartial,
      loss: palette.tileLoss,
      empty: palette.tileEmpty,
    };
    const borderMap = {
      win: palette.tileWinBorder,
      partial: palette.tilePartialBorder,
      loss: palette.tileLossBorder,
      empty: palette.tileEmptyBorder,
    };

    ctx.save();
    const radius =
      size >= 30 ? Math.max(10, Math.round(size * 0.2)) : Math.max(3, Math.round(size * 0.22));
    drawBox(
      ctx,
      x,
      y,
      size,
      size,
      radius,
      fillMap[kind] || palette.tileEmpty,
      borderMap[kind] || palette.tileEmptyBorder,
      size < 24 ? 1.5 : 3
    );

    // Subtle top bevel highlight
    if (size >= 20) {
      drawBox(
        ctx,
        x + 5,
        y + 5,
        size - 10,
        Math.max(6, Math.round(size * 0.16)),
        6,
        'rgba(255, 255, 255, 0.22)'
      );
    }
    ctx.restore();
  }

  function createCanvasElement(canvasFactory) {
    const canvas =
      typeof canvasFactory === 'function'
        ? canvasFactory(CARD_SIZE, CARD_SIZE)
        : typeof document !== 'undefined' && typeof document.createElement === 'function'
          ? document.createElement('canvas')
          : null;
    if (!canvas) {
      throw new Error('Canvas 2D is not available in this environment');
    }
    canvas.width = CARD_SIZE;
    canvas.height = CARD_SIZE;
    return canvas;
  }

  function initScorecardCanvas(data, canvasFactory) {
    const opts = data || {};
    const isEs = opts.lang === 'es';
    const palette = getScorecardPalette(opts.displayPrefs);
    const canvas = createCanvasElement(canvasFactory);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize Canvas 2D context');
    }
    return { opts, isEs, palette, canvas, ctx };
  }

  function drawPill(ctx, cfg) {
    ctx.save();
    ctx.font = cfg.font;
    const label = cfg.maxTextW ? fitText(ctx, cfg.text, cfg.maxTextW) : String(cfg.text);
    let pillW = cfg.w;
    if (pillW == null) {
      if (typeof ctx.measureText === 'function') {
        pillW = Math.ceil(ctx.measureText(label).width) + (cfg.padX ?? 44);
        if (cfg.minW != null) pillW = Math.max(cfg.minW, pillW);
        if (cfg.maxW != null) pillW = Math.min(cfg.maxW, pillW);
      } else {
        pillW = cfg.fallbackW;
      }
    }
    const pillX =
      cfg.x != null
        ? cfg.x
        : cfg.rightX != null
          ? cfg.rightX - pillW
          : (cfg.centerX ?? CARD_SIZE / 2) - pillW / 2;
    drawBox(ctx, pillX, cfg.y, pillW, cfg.h, cfg.r ?? cfg.h / 2, cfg.fill, cfg.stroke, cfg.lw ?? 2);
    ctx.fillStyle = cfg.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, pillX + pillW / 2, cfg.y + (cfg.textOffsetY ?? Math.floor(cfg.h / 2) + 1));
    ctx.restore();
  }

  function drawLeaguePill(ctx, palette, leagueName, cursorY, opts) {
    const height = opts?.height ?? 38;
    const textOffsetY = opts?.textOffsetY ?? 20;
    const advanceY = opts?.advanceY ?? 52;
    drawPill(ctx, {
      text: String(leagueName).toUpperCase(),
      maxTextW: 620,
      font: `700 20px ${FONT_MONO}`,
      maxW: 720,
      fallbackW: 280,
      y: cursorY,
      h: height,
      fill: palette.accentBg,
      stroke: palette.accent,
      color: palette.accent,
      textOffsetY,
    });
    return cursorY + advanceY;
  }

  function formatPuzzleLabel(opts, isEs) {
    return resolveScorecardPuzzleLabel({
      puzzleLabel: opts.puzzleLabel,
      puzzleNum: opts.puzzleNum,
      leagueName: opts.leagueName,
      isEs,
    });
  }

  function drawScorecardHeader(ctx, palette, cfg) {
    let y = cfg.y;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${cfg.size}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.textPrimary;
    const gameTitle = fitText(
      ctx,
      String(cfg.gameName || (cfg.isEs ? 'TRIVIA DE FÚTBOL' : 'PLAYMAKER')).toUpperCase(),
      860
    );
    ctx.fillText(gameTitle, CARD_SIZE / 2, y + cfg.size / 2 + 1);
    y += cfg.step;

    if (cfg.sub) {
      ctx.font = cfg.subFont;
      ctx.fillStyle = palette.textSecondary;
      ctx.fillText(fitText(ctx, String(cfg.sub), cfg.subMaxW ?? 820), CARD_SIZE / 2, y + cfg.subY);
      y += cfg.subStep;
    }
    ctx.restore();
    return y;
  }

  function drawVsMedallion(ctx, palette, centerX, centerY) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(centerX, centerY, 34, 0, Math.PI * 2);
    ctx.fillStyle = palette.cardBg;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = palette.cardBorder;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 24px ${FONT_MONO}`;
    ctx.fillStyle = palette.textPrimary;
    ctx.fillText('VS', centerX, centerY + 1);
    ctx.restore();
  }

  function drawComparisonCards(ctx, palette, cfg) {
    const cardGap = 36;
    const cardW = 426;
    const { y, h, cards, pill } = cfg;
    const startX = (CARD_SIZE - (cardW * 2 + cardGap)) / 2;

    cards.forEach((card, i) => {
      const x = startX + i * (cardW + cardGap);
      const cx = x + cardW / 2;

      ctx.save();
      drawBox(
        ctx,
        x,
        y,
        cardW,
        h,
        28,
        card.win ? card.fill : palette.panelBg,
        card.win ? card.border : palette.panelBorder,
        card.win ? 4 : 2
      );

      drawPill(ctx, {
        ...pill,
        text: card.tag,
        centerX: cx,
        y: y + pill.y,
        fill: card.win ? card.fill : palette.cardBg,
        stroke: card.win ? card.border : palette.panelBorder,
        color: card.win ? card.color : palette.textMuted,
      });

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      ctx.font = `800 ${cfg.nameSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.textPrimary;
      ctx.fillText(fitText(ctx, card.name.toUpperCase(), cardW - 44), cx, y + cfg.nameY);

      ctx.font = `800 ${card.scoreSize}px ${FONT_MONO}`;
      ctx.fillStyle = card.win ? card.color : palette.textPrimary;
      ctx.fillText(fitText(ctx, card.score, cardW - 40), cx, y + cfg.scoreY);

      const lines = card.lines || [];
      if (lines.length > 0) {
        const statsTop = y + cfg.statsY;
        const lineStep = Math.min(36, Math.max(28, Math.floor((h - 256) / lines.length)));
        ctx.font = cfg.statsFont;
        lines.forEach((line, idx) => {
          ctx.fillStyle = idx === 0 ? palette.textSecondary : palette.textMuted;
          ctx.fillText(fitText(ctx, line, cardW - 44), cx, statsTop + idx * lineStep);
        });
      }
      ctx.restore();
    });

    drawVsMedallion(ctx, palette, CARD_SIZE / 2, y + h / 2);
  }

  function renderGameScorecardCanvas(data, canvasFactory) {
    const { opts, isEs, palette, canvas, ctx } = initScorecardCanvas(data, canvasFactory);

    drawPitchBackground(ctx, palette);

    const puzzleNum = Number(opts.puzzleNum);
    const puzzleTag =
      Number.isInteger(puzzleNum) && puzzleNum > 0
        ? `#${puzzleNum}`
        : opts.dateStr || (isEs ? 'DIARIO' : 'DAILY');
    drawBrandHeader(ctx, palette, puzzleTag);

    let cursorY = 192;

    // Optional League Pack badge
    if (opts.leagueName) {
      cursorY = drawLeaguePill(ctx, palette, opts.leagueName, cursorY, {
        height: 40,
        textOffsetY: 21,
        advanceY: 56,
      });
    }

    // Game Title + Optional Subtitle
    cursorY = drawScorecardHeader(ctx, palette, {
      gameName: opts.gameName,
      isEs,
      y: cursorY,
      size: 66,
      step: 76,
      sub: opts.subtitle,
      subFont: `600 28px ${FONT_BODY}`,
      subMaxW: 840,
      subY: 14,
      subStep: 46,
    });

    // Outcome Pill
    const outcome = opts.outcome || (opts.won ? 'win' : opts.isPartial ? 'partial' : 'loss');
    const outcomeLabel =
      outcome === 'win'
        ? isEs
          ? '¡VICTORIA!'
          : 'VICTORY!'
        : outcome === 'partial'
          ? isEs
            ? '¡GRAN ESFUERZO!'
            : 'SOLID EFFORT!'
          : isEs
            ? 'FIN DEL JUEGO'
            : 'GAME OVER';
    const outcomeColor =
      outcome === 'win'
        ? palette.tileWin
        : outcome === 'partial'
          ? palette.tilePartial
          : palette.tileLoss;

    drawPill(ctx, {
      text: outcomeLabel,
      font: `800 24px ${FONT_MONO}`,
      padX: 56,
      minW: 220,
      fallbackW: 260,
      y: cursorY + 6,
      h: 46,
      fill: outcomeColor,
      color: palette.theme === 'dark' && outcome !== 'loss' ? '#06120c' : '#ffffff',
    });
    cursorY += 78;

    // Central Emoji Tile Grid Panel
    const rows = parseEmojiGridRows(opts.emojiGrid);
    const hasRarity = Number.isFinite(Number(opts.rarityScore));
    const gridPanelHeight = hasRarity ? 228 : 292;
    const gridPanelY = cursorY;

    ctx.save();
    drawBox(
      ctx,
      96,
      gridPanelY,
      CARD_SIZE - 192,
      gridPanelHeight,
      26,
      palette.panelBg,
      palette.panelBorder
    );
    ctx.restore();

    if (rows.length > 0) {
      const maxCols = Math.max(...rows.map((r) => r.length));
      const innerW = CARD_SIZE - 260;
      const innerH = gridPanelHeight - 44;
      const gapX = maxCols > 8 ? 12 : 16;
      const gapY = rows.length > 6 ? 4 : rows.length > 4 ? 8 : gapX;
      const maxTileByW = Math.floor((innerW - gapX * (maxCols - 1)) / maxCols);
      const maxTileByH = Math.floor((innerH - gapY * (rows.length - 1)) / rows.length);
      const tileSize = Math.max(14, Math.min(82, maxTileByW, maxTileByH));
      const totalH = rows.length * tileSize + (rows.length - 1) * gapY;
      const startY = gridPanelY + Math.round((gridPanelHeight - totalH) / 2);

      rows.forEach((row, rIdx) => {
        const rowW = row.length * tileSize + (row.length - 1) * gapX;
        const startX = Math.round((CARD_SIZE - rowW) / 2);
        const y = startY + rIdx * (tileSize + gapY);
        row.forEach((kind, cIdx) => {
          drawTile(ctx, startX + cIdx * (tileSize + gapX), y, tileSize, kind, palette);
        });
      });
    }

    cursorY = gridPanelY + gridPanelHeight + 24;

    // Optional Rarity Badge for open-answer modes
    if (hasRarity) {
      const roundedRarity = Math.round(Number(opts.rarityScore));
      const rarityLabel = isEs ? 'RAREZA' : 'RARITY SCORE';
      const tierSuffix = opts.rarityTier ? ` · ${String(opts.rarityTier).toUpperCase()}` : '';
      const rarityText = `${rarityLabel}: ${roundedRarity}${tierSuffix}`;

      drawPill(ctx, {
        text: rarityText,
        maxTextW: CARD_SIZE - 230,
        font: `700 24px ${FONT_MONO}`,
        x: 96,
        y: cursorY,
        w: CARD_SIZE - 192,
        h: 60,
        r: 18,
        fill: palette.rarityBg,
        stroke: palette.rarityBorder,
        color: palette.rarityText,
      });
      cursorY += 80;
    }

    // Stats Row (Score/Clues/Result, optional Lives, optional Streak)
    const score = opts.score ?? 0;
    const maxScore = opts.maxScore ?? 10;
    const lives = opts.lives ?? 0;
    const streak = Number(opts.streak) || 0;
    const hasLives =
      typeof opts.hasLives === 'boolean' ? opts.hasLives : opts.gameId !== 'teammates';
    const lowerIsBetter =
      typeof opts.lowerIsBetter === 'boolean' ? opts.lowerIsBetter : opts.gameId === 'club_connect';
    const primaryStat = lowerIsBetter
      ? outcome === 'loss'
        ? {
            label: isEs ? 'RESULTADO' : 'RESULT',
            value: isEs ? 'FALLADO' : 'MISSED',
            color: palette.tileLoss,
          }
        : {
            label: isEs ? 'PISTAS' : 'CLUES',
            value: `${score}/${maxScore}`,
            color: palette.accent,
          }
      : {
          label: isEs ? 'PUNTOS' : 'SCORE',
          value: `${score}/${maxScore}`,
          color: palette.accent,
        };
    const stats = [primaryStat];
    if (hasLives) {
      stats.push({
        label: isEs ? 'VIDAS' : 'LIVES',
        value: `${lives}`,
        color: palette.textPrimary,
      });
    }
    if (streak > 0) {
      stats.push({
        label: isEs ? 'RACHA' : 'STREAK',
        value: `${streak}`,
        color: palette.streakText,
      });
    }

    const statsY = Math.min(cursorY, CARD_SIZE - 266);
    const statsH = 104;
    ctx.save();
    drawBox(ctx, 96, statsY, CARD_SIZE - 192, statsH, 22, palette.panelBg, palette.panelBorder);

    const colW = (CARD_SIZE - 192) / stats.length;
    stats.forEach((stat, idx) => {
      const cx = 96 + colW * idx + colW / 2;
      if (idx > 0) {
        ctx.strokeStyle = palette.panelBorder;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(96 + colW * idx, statsY + 20);
        ctx.lineTo(96 + colW * idx, statsY + statsH - 20);
        ctx.stroke();
      }
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 44px ${FONT_DISPLAY}`;
      ctx.fillStyle = stat.color;
      ctx.fillText(stat.value, cx, statsY + 42);

      ctx.font = `700 17px ${FONT_MONO}`;
      ctx.fillStyle = palette.textMuted;
      ctx.fillText(stat.label, cx, statsY + 80);
    });
    ctx.restore();

    const challengePrompt = isEs ? '¿Puedes superar mi puntuación?' : 'Can you beat my score?';
    drawFooter(ctx, palette, challengePrompt);

    return canvas;
  }

  function renderDailyScorecardCanvas(data, canvasFactory) {
    const { opts, isEs, palette, canvas, ctx } = initScorecardCanvas(data, canvasFactory);

    drawPitchBackground(ctx, palette);
    drawBrandHeader(ctx, palette, opts.dateStr || new Date().toISOString().slice(0, 10));

    // Title
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 58px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.textPrimary;
    ctx.fillText(isEs ? 'RESUMEN DIARIO' : 'DAILY SCORECARD', CARD_SIZE / 2, 212);

    const games = Array.isArray(opts.games) ? opts.games.slice(0, 12) : [];
    const total = opts.total || games.length || 12;
    const completed =
      typeof opts.completed === 'number'
        ? opts.completed
        : games.filter((g) => ['won', 'partial', 'loss'].includes(g?.status)).length;
    const arcadeStreak = Number(opts.arcadeStreak) || 0;

    // Completion + Streak pills
    const compText = isEs ? `${completed}/${total} COMPLETADOS` : `${completed}/${total} COMPLETED`;
    const streakText =
      arcadeStreak > 0
        ? arcadeStreak === 1
          ? isEs
            ? 'RACHA DE 1 DÍA'
            : '1-DAY STREAK'
          : isEs
            ? `RACHA DE ${arcadeStreak} DÍAS`
            : `${arcadeStreak}-DAY STREAK`
        : '';

    ctx.font = `700 22px ${FONT_MONO}`;
    const compW =
      typeof ctx.measureText === 'function'
        ? Math.max(220, Math.ceil(ctx.measureText(compText).width) + 48)
        : 260;
    const streakW = streakText
      ? typeof ctx.measureText === 'function'
        ? Math.max(200, Math.ceil(ctx.measureText(streakText).width) + 48)
        : 240
      : 0;
    const gapPill = streakText ? 18 : 0;
    const rowW = compW + streakW + gapPill;
    const startPillX = (CARD_SIZE - rowW) / 2;

    drawPill(ctx, {
      text: compText,
      font: `700 22px ${FONT_MONO}`,
      x: startPillX,
      y: 256,
      w: compW,
      h: 48,
      fill: palette.accentBg,
      stroke: palette.accent,
      color: palette.accent,
    });

    if (streakText) {
      const sx = startPillX + compW + gapPill;
      drawPill(ctx, {
        text: streakText,
        font: `700 22px ${FONT_MONO}`,
        x: sx,
        y: 256,
        w: streakW,
        h: 48,
        fill: palette.streakBg,
        stroke: palette.streakText,
        color: palette.streakText,
      });
    }
    ctx.restore();

    // 3x4 Grid of 12 Daily Game Tiles
    const cols = 3;
    const tileGapX = 20;
    const tileGapY = 20;
    const gridX = 96;
    const gridY = 336;
    const gridW = CARD_SIZE - 192;
    const tileW = Math.floor((gridW - tileGapX * (cols - 1)) / cols);
    const tileH = 126;

    const statusMeta = {
      won: {
        color: palette.tileWin,
        border: palette.tileWinBorder,
        label: isEs ? 'RESUELTO' : 'SOLVED',
        mark: '✓',
      },
      partial: {
        color: palette.tilePartial,
        border: palette.tilePartialBorder,
        label: isEs ? 'PARCIAL' : 'PARTIAL',
        mark: '⚡',
      },
      loss: {
        color: palette.tileLoss,
        border: palette.tileLossBorder,
        label: isEs ? 'FALLADO' : 'MISSED',
        mark: '✕',
      },
      unplayed: {
        color: palette.tileEmpty,
        border: palette.tileEmptyBorder,
        label: isEs ? 'PENDIENTE' : 'UNPLAYED',
        mark: '—',
      },
    };

    games.forEach((game, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = gridX + col * (tileW + tileGapX);
      const y = gridY + row * (tileH + tileGapY);
      const status = statusMeta[game?.status] ? game.status : 'unplayed';
      const meta = statusMeta[status];

      ctx.save();
      drawBox(
        ctx,
        x,
        y,
        tileW,
        tileH,
        20,
        palette.panelBg,
        status === 'unplayed' ? palette.panelBorder : meta.border,
        2.5
      );

      // Left colored status bar
      drawBox(ctx, x + 14, y + 18, 12, tileH - 36, 6, meta.color);

      // Status badge circle
      ctx.beginPath();
      ctx.arc(x + tileW - 30, y + 34, 15, 0, Math.PI * 2);
      ctx.fillStyle = meta.color;
      ctx.fill();
      ctx.font = `800 18px ${FONT_BODY}`;
      ctx.fillStyle =
        status === 'unplayed'
          ? palette.textPrimary
          : palette.theme === 'dark' && status !== 'loss'
            ? '#06120c'
            : '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(meta.mark, x + tileW - 30, y + 35);

      // Game Title
      ctx.textAlign = 'left';
      ctx.font = `700 24px ${FONT_BODY}`;
      ctx.fillStyle = palette.textPrimary;
      ctx.fillText(fitText(ctx, game?.title || game?.id || '', tileW - 92), x + 40, y + 48);

      // Status Label
      ctx.font = `700 16px ${FONT_MONO}`;
      ctx.fillStyle = status === 'unplayed' ? palette.textMuted : meta.color;
      ctx.fillText(meta.label, x + 40, y + 88);
      ctx.restore();
    });

    drawFooter(
      ctx,
      palette,
      isEs ? '12 juegos diarios de fútbol' : '12 daily football trivia games'
    );

    return canvas;
  }

  function canvasToPngBlob(canvas) {
    return new Promise((resolve, reject) => {
      if (!canvas || typeof canvas.toBlob !== 'function') {
        reject(new Error('Canvas toBlob is not supported'));
        return;
      }
      try {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Canvas toBlob returned empty result'));
        }, 'image/png');
      } catch (err) {
        reject(err);
      }
    });
  }

  function triggerBlobDownload(blob, filename) {
    if (
      typeof document === 'undefined' ||
      typeof document.createElement !== 'function' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return false;
    }
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    if (link.style) link.style.display = 'none';
    document.body?.appendChild?.(link);
    link.click?.();
    if (typeof link.remove === 'function') {
      link.remove();
    } else {
      document.body?.removeChild?.(link);
    }
    if (typeof URL.revokeObjectURL === 'function') {
      setTimeout(() => {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch (_) {}
      }, 1000);
    }
    return true;
  }

  async function exportScorecardBlob(blob, opts) {
    const cfg = opts || {};
    const filename = cfg.filename || 'playmaker-scorecard.png';
    const title = cfg.title || 'Playmaker';
    const text = cfg.text || '';

    const nav = cfg.navigatorObj || (typeof navigator !== 'undefined' ? navigator : null);
    const FileCtor = cfg.FileCtor || (typeof File !== 'undefined' ? File : null);

    if (
      nav &&
      typeof nav.share === 'function' &&
      typeof nav.canShare === 'function' &&
      typeof FileCtor === 'function'
    ) {
      let file = null;
      try {
        file = new FileCtor([blob], filename, { type: 'image/png' });
      } catch (_) {}
      if (file) {
        let canShareFiles = false;
        try {
          canShareFiles = Boolean(nav.canShare({ files: [file] }));
        } catch (_) {}
        if (canShareFiles) {
          try {
            await nav.share({ files: [file], title, text });
            return { method: 'web_share_image', filename, blob };
          } catch (err) {
            if (err?.name === 'AbortError') {
              return { method: 'cancelled', filename, blob };
            }
          }
        }
      }
    }

    const downloaded =
      typeof cfg.downloadImpl === 'function'
        ? Boolean(cfg.downloadImpl(blob, filename))
        : triggerBlobDownload(blob, filename);
    return { method: 'image_download', downloaded, filename, blob };
  }

  function cleanName(raw, fallback) {
    const cleaned = String(raw == null ? '' : raw)
      .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
      .replace(/<[^>]*>/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/[<>"'`\u0000-\u001F\u007F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 16)
      .trim();
    return cleaned || fallback;
  }

  function formatTimeSec(sec) {
    const s = Math.round(Number(sec));
    return Number.isFinite(s) && s > 0
      ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
      : '';
  }

  function cleanChallengeCode(raw) {
    return String(raw == null ? '' : raw)
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 16)
      .toUpperCase();
  }

  function resolveScorecardPuzzleLabel({
    puzzleLabel = '',
    puzzleNum,
    leagueName = '',
    isEs = false,
  } = {}) {
    const cleanLeague = String(leagueName || '').trim();
    let customLabel = String(puzzleLabel || '').trim();
    if (customLabel && cleanLeague) {
      const escapedLeague = cleanLeague.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const stripped = customLabel
        .replace(new RegExp(`^${escapedLeague}\\s*[·•|\\-–—:]\\s*`, 'i'), '')
        .trim();
      if (stripped) {
        customLabel = stripped;
      } else if (customLabel.toLowerCase() === cleanLeague.toLowerCase()) {
        customLabel = '';
      }
    }
    if (customLabel) return customLabel;

    const num = Number(puzzleNum);
    const hasValidNum = Number.isInteger(num) && num > 0;
    const hasLeague = Boolean(cleanLeague);

    if (hasLeague) {
      if (hasValidNum) {
        return isEs ? `Reto #${num}` : `Puzzle #${num}`;
      }
      return isEs ? 'Reto del Pack' : 'Pack Puzzle';
    }

    if (hasValidNum) {
      return isEs ? `Reto Diario #${num}` : `Daily Puzzle #${num}`;
    }
    return isEs ? 'Reto Diario' : 'Daily Puzzle';
  }
  function renderPassAndPlayScorecardCanvas(data, canvasFactory) {
    const { opts, isEs, palette, canvas, ctx } = initScorecardCanvas(data, canvasFactory);

    const p1Raw = opts.p1 || {};
    const p2Raw = opts.p2 || {};
    const p1 = {
      name: cleanName(p1Raw.name, isEs ? 'Jugador 1' : 'Player 1'),
      score: Number(p1Raw.score) || 0,
      lives: Number(p1Raw.lives) || 0,
      maxLives: Number(p1Raw.maxLives) || Number(opts.livesPerPlayer) || 5,
    };
    const p2 = {
      name: cleanName(p2Raw.name, isEs ? 'Jugador 2' : 'Player 2'),
      score: Number(p2Raw.score) || 0,
      lives: Number(p2Raw.lives) || 0,
      maxLives: Number(p2Raw.maxLives) || Number(opts.livesPerPlayer) || 5,
    };
    const isDraw = typeof opts.isDraw === 'boolean' ? opts.isDraw : p1.score === p2.score;
    const winnerIndex =
      typeof opts.winnerIndex === 'number'
        ? opts.winnerIndex
        : isDraw
          ? -1
          : p1.score > p2.score
            ? 0
            : 1;

    const isLight = palette.theme === 'light';
    const p1Accent = isLight ? '#7e22ce' : '#b76dff';
    const p1Text = isLight ? '#6b21a8' : '#ddb7ff';
    const p1Fill = isLight ? 'rgba(147, 51, 234, 0.1)' : 'rgba(183, 109, 255, 0.16)';
    const p2Accent = isLight ? '#047857' : '#4edea3';
    const p2Text = isLight ? '#065f46' : '#4edea3';
    const p2Fill = isLight ? 'rgba(16, 185, 129, 0.1)' : 'rgba(78, 222, 163, 0.14)';
    const drawAccent = isLight ? '#b45309' : '#f59e0b';
    const drawFill = isLight ? 'rgba(245, 158, 11, 0.14)' : 'rgba(245, 158, 11, 0.18)';

    drawPitchBackground(ctx, palette);
    drawBrandHeader(ctx, palette, isEs ? '2J PASAR Y JUGAR' : '2P PASS & PLAY');

    let cursorY = 188;

    if (String(opts.leagueName || '').trim()) {
      cursorY = drawLeaguePill(ctx, palette, opts.leagueName, cursorY, {
        height: 40,
        textOffsetY: 21,
        advanceY: 54,
      });
    }

    // Game Title + Puzzle Label (+ optional Shot Clock metadata)
    const shotClockSeconds = Number(opts.shotClockSeconds) || 0;
    const puzzleSub = formatPuzzleLabel(opts, isEs);
    const shotClockLabel =
      shotClockSeconds > 0
        ? isEs
          ? `Reloj ${shotClockSeconds}s`
          : `Shot Clock ${shotClockSeconds}s`
        : '';
    const headerSub = shotClockLabel ? `${puzzleSub} · ${shotClockLabel}` : puzzleSub;
    cursorY = drawScorecardHeader(ctx, palette, {
      gameName: opts.gameName,
      isEs,
      y: cursorY,
      size: 62,
      step: 72,
      sub: headerSub,
      subFont: `700 24px ${FONT_MONO}`,
      subY: 14,
      subStep: 52,
    });

    // Winner / Draw Banner
    const winnerName = winnerIndex === 0 ? p1.name : winnerIndex === 1 ? p2.name : '';
    const bannerText = isDraw
      ? isEs
        ? '¡EMPATE!'
        : "IT'S A DRAW!"
      : isEs
        ? `¡GANA ${winnerName.toUpperCase()}!`
        : `${winnerName.toUpperCase()} WINS!`;
    const bannerAccent = isDraw ? drawAccent : winnerIndex === 0 ? p1Accent : p2Accent;
    const bannerFill = isDraw ? drawFill : winnerIndex === 0 ? p1Fill : p2Fill;

    drawPill(ctx, {
      text: bannerText,
      maxTextW: 760,
      font: `800 32px ${FONT_DISPLAY}`,
      padX: 72,
      minW: 360,
      maxW: 820,
      fallbackW: 480,
      y: cursorY,
      h: 64,
      fill: bannerFill,
      stroke: bannerAccent,
      lw: 3,
      color: isDraw ? drawAccent : winnerIndex === 0 ? p1Text : p2Text,
    });
    cursorY += 76;

    const tiebreaker = !isDraw ? String(opts.tiebreaker || 'none') : 'none';
    const tiebreakerLabel =
      tiebreaker === 'lives'
        ? isEs
          ? 'DESEMPATE: MÁS VIDAS RESTANTES'
          : 'TIE-BREAKER: MORE LIVES LEFT'
        : tiebreaker === 'hints'
          ? isEs
            ? 'DESEMPATE: MENOS PISTAS USADAS'
            : 'TIE-BREAKER: FEWER HINTS USED'
          : '';
    if (tiebreakerLabel) {
      ctx.save();
      ctx.font = `700 20px ${FONT_MONO}`;
      ctx.fillStyle = drawAccent;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(fitText(ctx, tiebreakerLabel, 820), CARD_SIZE / 2, cursorY + 10);
      ctx.restore();
      cursorY += 32;
    } else {
      cursorY += 16;
    }

    // Head-to-Head Player Cards
    const cardH = 310;
    const pnpCards = [
      { data: p1, idx: 0, border: p1Accent, color: p1Text, fill: p1Fill, fallbackTag: 'P1' },
      { data: p2, idx: 1, border: p2Accent, color: p2Text, fill: p2Fill, fallbackTag: 'P2' },
    ].map((entry) => {
      const win = !isDraw && winnerIndex === entry.idx;
      return {
        win,
        tag: win
          ? isEs
            ? 'GANADOR'
            : 'WINNER'
          : isDraw
            ? isEs
              ? 'EMPATE'
              : 'DRAW'
            : entry.fallbackTag,
        name: entry.data.name,
        score: String(entry.data.score),
        scoreSize: 92,
        lines: [
          isEs
            ? `Vidas: ${entry.data.lives}/${entry.data.maxLives}`
            : `Lives: ${entry.data.lives}/${entry.data.maxLives}`,
        ],
        fill: entry.fill,
        border: entry.border,
        color: entry.color,
      };
    });

    drawComparisonCards(ctx, palette, {
      y: cursorY,
      h: cardH,
      cards: pnpCards,
      pill: {
        font: `700 20px ${FONT_MONO}`,
        minW: 116,
        padX: 38,
        fallbackW: 150,
        y: 26,
        h: 38,
      },
      nameSize: 34,
      nameY: 112,
      scoreY: 196,
      statsY: 270,
      statsFont: `700 22px ${FONT_MONO}`,
    });

    // Cumulative Series Tally Pill
    const series = opts.series && typeof opts.series === 'object' ? opts.series : null;
    const sP1 = Number(series?.p1Wins) || 0;
    const sP2 = Number(series?.p2Wins) || 0;
    const sDraws = Number(series?.draws) || 0;
    if (sP1 + sP2 + sDraws > 0) {
      const seriesY = cursorY + cardH + 26;
      const seriesLabel = isEs
        ? `SERIE: ${p1.name.toUpperCase()} ${sP1} – ${sP2} ${p2.name.toUpperCase()}${sDraws > 0 ? ` · ${sDraws}E` : ''}`
        : `SERIES: ${p1.name.toUpperCase()} ${sP1} – ${sP2} ${p2.name.toUpperCase()}${sDraws > 0 ? ` · ${sDraws}D` : ''}`;
      drawPill(ctx, {
        text: seriesLabel,
        maxTextW: 780,
        font: `700 22px ${FONT_MONO}`,
        padX: 56,
        minW: 320,
        maxW: 860,
        fallbackW: 520,
        y: seriesY,
        h: 48,
        fill: palette.panelBg,
        stroke: palette.panelBorder,
        color: palette.textPrimary,
      });
    }

    drawFooter(
      ctx,
      palette,
      isEs ? 'Duelo Local 2 Jugadores · Pasar y Jugar' : '2-Player Local Match · Pass & Play'
    );

    return canvas;
  }

  function renderH2HScorecardCanvas(data, canvasFactory) {
    const { opts, isEs, palette, canvas, ctx } = initScorecardCanvas(data, canvasFactory);

    const verdict = opts.verdict === 'win' || opts.verdict === 'loss' ? opts.verdict : 'tie';
    const tieBreaker =
      opts.tieBreaker === 'rarity' || opts.tieBreaker === 'time' ? opts.tieBreaker : '';
    const youRaw = opts.you || {};
    const chRaw = opts.challenger || {};

    const normalizeSide = (raw, fallbackName) => {
      const score = Number.isFinite(Number(raw.score)) ? Number(raw.score) : 0;
      const maxScore = Number.isFinite(Number(raw.maxScore)) ? Number(raw.maxScore) : 10;
      const scoreText =
        String(raw.scoreText || '').trim() ||
        (maxScore > 0 ? `${score}/${maxScore}` : String(score));
      const showLives =
        raw.showLives !== false && raw.lives != null && Number.isFinite(Number(raw.lives));
      const rarityScore =
        raw.rarityScore != null && Number.isFinite(Number(raw.rarityScore))
          ? Math.round(Number(raw.rarityScore))
          : null;
      const solveTimeSec =
        raw.solveTimeSec != null &&
        Number.isFinite(Number(raw.solveTimeSec)) &&
        Number(raw.solveTimeSec) > 0
          ? Math.round(Number(raw.solveTimeSec))
          : null;
      return {
        name: cleanName(raw.name, fallbackName),
        hasCustomName: Boolean(cleanName(raw.name, '')),
        scoreText,
        lives: showLives ? Number(raw.lives) : null,
        showLives,
        rarityScore,
        solveTimeSec,
      };
    };

    const you = normalizeSide(youRaw, isEs ? 'Tú' : 'You');
    const challenger = normalizeSide(chRaw, isEs ? 'Amigo' : 'Friend');

    const isLight = palette.theme === 'light';
    const winFill = isLight ? 'rgba(21, 128, 61, 0.12)' : 'rgba(34, 197, 94, 0.16)';
    const hcWinFill = isLight ? 'rgba(234, 88, 12, 0.14)' : 'rgba(249, 115, 22, 0.18)';
    const tieFill = isLight ? 'rgba(202, 138, 4, 0.14)' : 'rgba(250, 204, 21, 0.16)';
    const hcTieFill = isLight ? 'rgba(2, 132, 199, 0.14)' : 'rgba(56, 189, 248, 0.18)';
    const lossFill = isLight ? 'rgba(185, 28, 28, 0.12)' : 'rgba(239, 68, 68, 0.16)';

    const verdictStyle =
      verdict === 'win'
        ? {
            border: palette.tileWinBorder,
            fill: palette.highContrast ? hcWinFill : winFill,
          }
        : verdict === 'tie'
          ? {
              border: palette.tilePartialBorder,
              fill: palette.highContrast ? hcTieFill : tieFill,
            }
          : {
              border: palette.tileLossBorder,
              fill: lossFill,
            };

    drawPitchBackground(ctx, palette);
    drawBrandHeader(ctx, palette, isEs ? 'DUELO AMIGO' : 'FRIEND H2H');

    let cursorY = 180;

    if (String(opts.leagueName || '').trim()) {
      cursorY = drawLeaguePill(ctx, palette, opts.leagueName, cursorY);
    }

    // Game Title + Puzzle Label
    cursorY = drawScorecardHeader(ctx, palette, {
      gameName: opts.gameName,
      isEs,
      y: cursorY,
      size: 58,
      step: 66,
      sub: formatPuzzleLabel(opts, isEs),
      subFont: `700 22px ${FONT_MONO}`,
      subY: 12,
      subStep: 42,
    });

    // Verdict Banner
    const chUpper = challenger.name.toUpperCase();
    const bannerText =
      verdict === 'tie'
        ? isEs
          ? '¡EMPATE!'
          : "IT'S A TIE!"
        : verdict === 'win'
          ? challenger.hasCustomName
            ? isEs
              ? `¡SUPERASTE A ${chUpper}!`
              : `YOU BEAT ${chUpper}!`
            : isEs
              ? '¡GANASTE EL RETO!'
              : 'YOU WON THE CHALLENGE!'
          : challenger.hasCustomName
            ? isEs
              ? `¡GANA ${chUpper}!`
              : `${chUpper} WINS!`
            : isEs
              ? '¡TE SUPERARON!'
              : 'CHALLENGER WINS!';

    drawPill(ctx, {
      text: bannerText,
      maxTextW: 780,
      font: `800 32px ${FONT_DISPLAY}`,
      padX: 72,
      minW: 380,
      maxW: 840,
      fallbackW: 520,
      y: cursorY,
      h: 60,
      fill: verdictStyle.fill,
      stroke: verdictStyle.border,
      lw: 3,
      color: verdictStyle.border,
    });
    cursorY += 76;

    // Optional Tie-Breaker Pill
    if (tieBreaker && verdict !== 'tie') {
      const tbLabel =
        tieBreaker === 'rarity'
          ? verdict === 'win'
            ? isEs
              ? 'GANADO POR RAREZA'
              : 'WON ON RARITY'
            : isEs
              ? 'PERDIDO POR RAREZA'
              : 'LOST ON RARITY'
          : verdict === 'win'
            ? isEs
              ? 'GANADO POR TIEMPO'
              : 'WON ON TIME'
            : isEs
              ? 'PERDIDO POR TIEMPO'
              : 'LOST ON TIME';

      drawPill(ctx, {
        text: tbLabel,
        maxTextW: 560,
        font: `700 19px ${FONT_MONO}`,
        minW: 240,
        maxW: 620,
        fallbackW: 320,
        y: cursorY,
        h: 36,
        fill: tieBreaker === 'rarity' ? palette.rarityBg : palette.panelBg,
        stroke: tieBreaker === 'rarity' ? palette.rarityBorder : palette.panelBorder,
        color: tieBreaker === 'rarity' ? palette.rarityText : palette.textSecondary,
      });
      cursorY += 52;
    } else {
      cursorY += 12;
    }

    // Side-by-side Player Stat Cards
    const maxCardBottom = CARD_SIZE - 172;
    const cardH = Math.min(392, Math.max(330, maxCardBottom - cursorY));
    const h2hCards = [
      {
        side: you,
        win: verdict === 'win',
        fallbackTag: isEs ? 'TÚ' : 'YOU',
        border: palette.tileWinBorder,
        fill: palette.highContrast ? hcWinFill : winFill,
      },
      {
        side: challenger,
        win: verdict === 'loss',
        fallbackTag: isEs ? 'RIVAL' : 'CHALLENGER',
        border: palette.tileLossBorder,
        fill: lossFill,
      },
    ].map((entry) => {
      const lines = [];
      if (entry.side.showLives) {
        lines.push(isEs ? `Vidas: ${entry.side.lives}` : `Lives: ${entry.side.lives}`);
      }
      if (entry.side.rarityScore !== null) {
        lines.push(
          isEs ? `Rareza: ${entry.side.rarityScore}` : `Rarity: ${entry.side.rarityScore}`
        );
      }
      if (entry.side.solveTimeSec !== null) {
        const formattedTime = formatTimeSec(entry.side.solveTimeSec);
        if (formattedTime) {
          lines.push(isEs ? `Tiempo: ${formattedTime}` : `Time: ${formattedTime}`);
        }
      }
      return {
        win: entry.win,
        tag: entry.win
          ? isEs
            ? 'GANADOR'
            : 'WINNER'
          : verdict === 'tie'
            ? isEs
              ? 'EMPATE'
              : 'TIE'
            : entry.fallbackTag,
        name: entry.side.name,
        score: entry.side.scoreText,
        scoreSize: entry.side.scoreText.length > 6 ? 46 : 68,
        lines,
        fill: entry.fill,
        border: entry.border,
        color: entry.border,
      };
    });

    drawComparisonCards(ctx, palette, {
      y: cursorY,
      h: cardH,
      cards: h2hCards,
      pill: {
        font: `700 19px ${FONT_MONO}`,
        minW: 120,
        padX: 36,
        fallbackW: 160,
        y: 24,
        h: 36,
      },
      nameSize: 32,
      nameY: 100,
      scoreY: 174,
      statsY: 236,
      statsFont: `700 21px ${FONT_MONO}`,
    });

    drawFooter(
      ctx,
      palette,
      isEs ? 'Reto Amigo · ¿Puedes superarlo?' : 'Friend Challenge · Can you beat it?'
    );

    return canvas;
  }

  function renderOpenChallengeScorecardCanvas(data, canvasFactory) {
    const { opts, isEs, palette, canvas, ctx } = initScorecardCanvas(data, canvasFactory);

    const isLight = palette.theme === 'light';
    const rawEntries = Array.isArray(opts.entries) ? opts.entries : [];
    const normalizeEntry = (row, fallbackRank) => {
      const rank =
        Number.isInteger(Number(row?.rank)) && Number(row.rank) > 0
          ? Number(row.rank)
          : fallbackRank;
      const score = Number.isFinite(Number(row?.score)) ? Number(row.score) : 0;
      const maxScore = Number.isFinite(Number(row?.maxScore)) ? Number(row.maxScore) : 10;
      const scoreText =
        String(row?.scoreText || '').trim() ||
        (maxScore > 0 ? `${score}/${maxScore}` : String(score));
      const outcome =
        row?.outcome === 'win' || row?.outcome === 'partial' || row?.outcome === 'loss'
          ? row.outcome
          : row?.won
            ? 'win'
            : 'loss';
      const timeStr = String(row?.timeText || '').trim() || formatTimeSec(row?.solveTimeSec) || '—';
      return {
        rank,
        playerName: cleanName(row?.playerName || row?.name, isEs ? 'Jugador' : 'Player'),
        scoreText,
        outcome,
        timeStr,
        isCurrentPlayer: Boolean(row?.isCurrentPlayer),
        isHost: Boolean(row?.isHost),
      };
    };

    const normalized = rawEntries.map((r, i) => normalizeEntry(r, i + 1));
    const topRows = normalized.slice(0, 5);
    let pinnedRow = null;
    if (opts.currentPlayerRow && typeof opts.currentPlayerRow === 'object') {
      const cand = normalizeEntry(opts.currentPlayerRow, normalized.length + 1);
      if (cand.rank > 5 && !topRows.some((r) => r.isCurrentPlayer)) {
        pinnedRow = { ...cand, isCurrentPlayer: true };
      }
    } else if (!topRows.some((r) => r.isCurrentPlayer)) {
      const foundBelow = normalized.slice(5).find((r) => r.isCurrentPlayer);
      if (foundBelow) pinnedRow = foundBelow;
    }

    const totalPlayers = Number.isFinite(Number(opts.totalPlayers))
      ? Math.max(0, Math.round(Number(opts.totalPlayers)))
      : normalized.length;
    const solvedPct = Number.isFinite(Number(opts.solvedPct))
      ? Math.max(0, Math.min(100, Math.round(Number(opts.solvedPct))))
      : totalPlayers > 0
        ? Math.round(
            (normalized.filter((r) => r.outcome === 'win').length / normalized.length) * 100
          )
        : 0;
    const bestTimeStr =
      String(opts.bestTimeStr || '').trim() ||
      formatTimeSec(opts.bestTimeSec) ||
      (() => {
        const times = rawEntries
          .filter((r) => {
            const o =
              r?.outcome === 'win' || r?.outcome === 'partial' || r?.outcome === 'loss'
                ? r.outcome
                : r?.won
                  ? 'win'
                  : 'loss';
            return o === 'win';
          })
          .map((r) => Number(r?.solveTimeSec))
          .filter((t) => Number.isFinite(t) && t > 0);
        return times.length ? formatTimeSec(Math.min(...times)) : '—';
      })();

    drawPitchBackground(ctx, palette);
    drawBrandHeader(ctx, palette, isEs ? 'RETO ABIERTO' : 'OPEN CHALLENGE');

    let cursorY = 176;

    if (String(opts.leagueName || '').trim()) {
      cursorY = drawLeaguePill(ctx, palette, opts.leagueName, cursorY);
    }

    // Game Title + Puzzle Label + Creator Subtitle
    const puzzleLabel = formatPuzzleLabel(opts, isEs);
    const creatorClean = cleanName(opts.creatorName, '');
    const subtitle = creatorClean
      ? `${puzzleLabel} · ${isEs ? `Creado por ${creatorClean}` : `Created by ${creatorClean}`}`
      : puzzleLabel;
    cursorY = drawScorecardHeader(ctx, palette, {
      gameName: opts.gameName,
      isEs,
      y: cursorY,
      size: 54,
      step: 60,
      sub: subtitle,
      subFont: `700 21px ${FONT_MONO}`,
      subMaxW: 860,
      subY: 12,
      subStep: 40,
    });

    // Summary Metrics Strip (Players, Solved %, Best Time)
    const stripX = 96;
    const stripW = CARD_SIZE - 192;
    const metricGap = 18;
    const metricW = Math.floor((stripW - metricGap * 2) / 3);
    const metricH = 82;
    const metrics = [
      { val: String(totalPlayers), lbl: isEs ? 'JUGADORES' : 'PLAYERS' },
      { val: `${solvedPct}%`, lbl: isEs ? 'RESUELTOS' : 'SOLVED' },
      { val: bestTimeStr, lbl: isEs ? 'MEJOR TIEMPO' : 'BEST TIME' },
    ];

    metrics.forEach((m, i) => {
      const mx = stripX + i * (metricW + metricGap);
      ctx.save();
      drawBox(ctx, mx, cursorY, metricW, metricH, 18, palette.panelBg, palette.panelBorder);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 32px ${FONT_MONO}`;
      ctx.fillStyle = palette.textPrimary;
      ctx.fillText(fitText(ctx, m.val, metricW - 24), mx + metricW / 2, cursorY + 32);

      ctx.font = `700 15px ${FONT_MONO}`;
      ctx.fillStyle = palette.textMuted;
      ctx.fillText(fitText(ctx, m.lbl, metricW - 20), mx + metricW / 2, cursorY + 62);
      ctx.restore();
    });
    cursorY += metricH + 22;

    const challengeCode = cleanChallengeCode(opts.challengeId);

    // Empty Board vs Top-5 Leaderboard (+ Optional Pinned Row)
    if (topRows.length === 0) {
      const emptyH = 330;
      ctx.save();
      drawBox(ctx, stripX, cursorY, stripW, emptyH, 28, palette.panelBg, palette.panelBorder);

      // Accent Emblem
      ctx.beginPath();
      ctx.arc(CARD_SIZE / 2, cursorY + 86, 38, 0, Math.PI * 2);
      ctx.fillStyle = palette.accentBg;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = palette.accent;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 30px ${FONT_MONO}`;
      ctx.fillStyle = palette.accent;
      ctx.fillText('#1', CARD_SIZE / 2, cursorY + 88);

      ctx.font = `800 36px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.textPrimary;
      ctx.fillText(
        fitText(
          ctx,
          isEs ? 'ESPERANDO LA PRIMERA PUNTUACIÓN' : 'WAITING FOR THE FIRST SCORE',
          stripW - 64
        ),
        CARD_SIZE / 2,
        cursorY + 166
      );

      ctx.font = `600 23px ${FONT_BODY}`;
      ctx.fillStyle = palette.textSecondary;
      ctx.fillText(
        fitText(
          ctx,
          isEs
            ? 'Comparte este reto para competir en la clasificación grupal'
            : 'Share this challenge to start the group leaderboard',
          stripW - 80
        ),
        CARD_SIZE / 2,
        cursorY + 216
      );

      if (challengeCode) {
        drawPill(ctx, {
          text: isEs ? `CÓDIGO: ${challengeCode}` : `CODE: ${challengeCode}`,
          font: `700 22px ${FONT_MONO}`,
          padX: 48,
          minW: 220,
          fallbackW: 280,
          y: cursorY + 256,
          h: 44,
          fill: palette.accentBg,
          stroke: palette.accent,
          color: palette.accent,
        });
      }
      ctx.restore();
    } else {
      const medalColors = {
        1: {
          bg: isLight ? 'rgba(245, 158, 11, 0.18)' : 'rgba(245, 158, 11, 0.22)',
          border: '#f59e0b',
          text: isLight ? '#b45309' : '#fcd34d',
        },
        2: {
          bg: isLight ? 'rgba(100, 116, 139, 0.16)' : 'rgba(148, 163, 184, 0.2)',
          border: '#94a3b8',
          text: isLight ? '#334155' : '#e2e8f0',
        },
        3: {
          bg: isLight ? 'rgba(217, 119, 6, 0.16)' : 'rgba(217, 119, 6, 0.22)',
          border: '#d97706',
          text: isLight ? '#92400e' : '#fdba74',
        },
      };

      const drawLeaderboardRow = (row, y) => {
        const rowH = 64;
        const isMe = row.isCurrentPlayer;
        ctx.save();
        drawBox(
          ctx,
          stripX,
          y,
          stripW,
          rowH,
          18,
          isMe ? palette.accentBg : palette.panelBg,
          isMe ? palette.accent : palette.panelBorder,
          isMe ? 3 : 2
        );

        // Rank Medal Pill (#1-#5 or #N)
        const rankStr = `#${row.rank}`;
        const medal = medalColors[row.rank] || {
          bg: palette.cardBg,
          border: palette.panelBorder,
          text: palette.textSecondary,
        };
        const rankPillW = rankStr.length > 2 ? 78 : 66;
        drawPill(ctx, {
          text: rankStr,
          font: `800 22px ${FONT_MONO}`,
          x: stripX + 14,
          y: y + 12,
          w: rankPillW,
          h: 40,
          r: 12,
          fill: medal.bg,
          stroke: medal.border,
          color: medal.text,
        });

        // Right Side: Time + Score Badge
        const timeX = stripX + stripW - 22;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.font = `700 21px ${FONT_MONO}`;
        ctx.fillStyle = palette.textSecondary;
        ctx.fillText(row.timeStr, timeX, y + 33);

        const scoreBadgeW = 148;
        const scoreBadgeX = stripX + stripW - 118 - scoreBadgeW;
        const outcomeStyle =
          row.outcome === 'win'
            ? {
                bg: isLight ? 'rgba(21, 128, 61, 0.14)' : 'rgba(34, 197, 94, 0.18)',
                border: palette.tileWinBorder,
              }
            : row.outcome === 'partial'
              ? {
                  bg: isLight ? 'rgba(202, 138, 4, 0.14)' : 'rgba(250, 204, 21, 0.16)',
                  border: palette.tilePartialBorder,
                }
              : {
                  bg: isLight ? 'rgba(185, 28, 28, 0.12)' : 'rgba(239, 68, 68, 0.16)',
                  border: palette.tileLossBorder,
                };
        drawPill(ctx, {
          text: row.scoreText,
          maxTextW: scoreBadgeW - 18,
          font: `800 21px ${FONT_MONO}`,
          x: scoreBadgeX,
          y: y + 12,
          w: scoreBadgeW,
          h: 40,
          r: 12,
          fill: outcomeStyle.bg,
          stroke: outcomeStyle.border,
          color: outcomeStyle.border,
        });

        // Player Name + Optional YOU / HOST Pill
        const nameX = stripX + 26 + rankPillW;
        const badgeLabel = isMe
          ? isEs
            ? 'TÚ'
            : 'YOU'
          : row.isHost
            ? isEs
              ? 'ANFITRIÓN'
              : 'HOST'
            : '';
        const badgeReserve = badgeLabel ? (badgeLabel.length > 4 ? 124 : 78) : 0;
        const maxNameW = Math.max(120, scoreBadgeX - nameX - 20 - badgeReserve);

        ctx.textAlign = 'left';
        ctx.font = `800 28px ${FONT_DISPLAY}`;
        ctx.fillStyle = palette.textPrimary;
        const fittedName = fitText(ctx, row.playerName, maxNameW);
        ctx.fillText(fittedName, nameX, y + 33);

        if (badgeLabel) {
          const measuredNameW =
            typeof ctx.measureText === 'function'
              ? Math.min(maxNameW, Math.ceil(ctx.measureText(fittedName).width))
              : Math.min(maxNameW, fittedName.length * 14);
          drawPill(ctx, {
            text: badgeLabel,
            font: `800 15px ${FONT_MONO}`,
            minW: 54,
            padX: 22,
            fallbackW: 68,
            x: nameX + measuredNameW + 12,
            y: y + 18,
            h: 28,
            fill: isMe ? palette.accent : palette.cardBg,
            stroke: isMe ? '' : palette.panelBorder,
            lw: 1.5,
            color: isMe ? palette.accentText : palette.textSecondary,
          });
        }

        ctx.restore();
      };

      const rowGap = 10;
      const rowH = 64;
      topRows.forEach((row, idx) => {
        drawLeaderboardRow(row, cursorY + idx * (rowH + rowGap));
      });
      cursorY += topRows.length * (rowH + rowGap);

      if (pinnedRow) {
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `800 20px ${FONT_MONO}`;
        ctx.fillStyle = palette.textMuted;
        ctx.fillText('•  •  •', CARD_SIZE / 2, cursorY + 8);
        ctx.restore();
        cursorY += 22;
        drawLeaderboardRow(pinnedRow, cursorY);
      }
    }

    const footerPrompt = challengeCode
      ? isEs
        ? `Código ${challengeCode} · Únete al Reto Abierto`
        : `Code ${challengeCode} · Join the Open Challenge`
      : isEs
        ? 'Reto Abierto · ¿Puedes liderar la tabla?'
        : 'Open Challenge · Can you top the board?';

    drawFooter(ctx, palette, footerPrompt);

    return canvas;
  }

  function renderGlobalLeaderboardScorecardCanvas(data, canvasFactory) {
    const { opts, isEs, palette, canvas, ctx } = initScorecardCanvas(data, canvasFactory);
    const isLight = palette.theme === 'light';
    const isWeekly = opts.period === 'weekly';
    const maxGames =
      Number.isFinite(Number(opts.maxGames)) && Number(opts.maxGames) > 0
        ? Math.round(Number(opts.maxGames))
        : isWeekly
          ? 84
          : 12;

    const fmtPts = (n) => {
      const v = Math.max(0, Math.round(Number(n) || 0));
      try {
        return v.toLocaleString(isEs ? 'es-ES' : 'en-US');
      } catch (_) {
        return String(v);
      }
    };

    const normalizeEntry = (row, fallbackRank) => {
      const rank =
        Number.isInteger(Number(row?.rank)) && Number(row.rank) > 0
          ? Number(row.rank)
          : fallbackRank;
      const gamesCompleted = Math.max(0, Math.round(Number(row?.gamesCompleted) || 0));
      const totalPoints = Math.max(0, Math.round(Number(row?.totalPoints) || 0));
      return {
        rank,
        nickname: cleanName(
          row?.nickname || row?.playerName || row?.name,
          isEs ? 'Jugador' : 'Player'
        ),
        gamesCompleted,
        totalPoints,
        isMe: Boolean(row?.isMe || row?.isCurrentPlayer),
      };
    };

    const rawEntries = Array.isArray(opts.entries) ? opts.entries : [];
    const normalized = rawEntries.map((r, i) => normalizeEntry(r, i + 1));
    const topRows = normalized.slice(0, 5);

    const meRow =
      opts.me && typeof opts.me === 'object'
        ? { ...normalizeEntry(opts.me, normalized.length + 1), isMe: true }
        : normalized.find((r) => r.isMe) || null;

    let pinnedRow = null;
    if (meRow && meRow.rank > 5 && !topRows.some((r) => r.isMe)) {
      pinnedRow = meRow;
    }

    const totalPlayers = Number.isFinite(Number(opts.totalPlayers))
      ? Math.max(0, Math.round(Number(opts.totalPlayers)))
      : normalized.length;

    drawPitchBackground(ctx, palette);
    drawBrandHeader(
      ctx,
      palette,
      isWeekly
        ? isEs
          ? 'CLASIFICACIÓN SEMANAL'
          : 'WEEKLY LEADERBOARD'
        : isEs
          ? 'CLASIFICACIÓN DIARIA'
          : 'DAILY LEADERBOARD'
    );

    let cursorY = 176;
    const dateLabel = String(opts.utcDate || '').trim();
    const subParts = [];
    if (isWeekly) {
      subParts.push(isEs ? 'ACUMULADO 7 DÍAS' : 'ROLLING 7-DAY STANDINGS');
    } else if (dateLabel) {
      subParts.push(dateLabel);
    } else {
      subParts.push(isEs ? 'CLASIFICACIÓN GLOBAL' : 'GLOBAL STANDINGS');
    }
    if (totalPlayers > 0) {
      subParts.push(isEs ? `${fmtPts(totalPlayers)} JUGADORES` : `${fmtPts(totalPlayers)} PLAYERS`);
    }

    cursorY = drawScorecardHeader(ctx, palette, {
      gameName: isWeekly
        ? isEs
          ? 'TOP SEMANAL GLOBAL'
          : 'GLOBAL WEEKLY TOP'
        : isEs
          ? 'TOP DIARIO GLOBAL'
          : 'GLOBAL DAILY TOP',
      isEs,
      y: cursorY,
      size: 54,
      step: 60,
      sub: subParts.join(' · '),
      subFont: `700 21px ${FONT_MONO}`,
      subMaxW: 860,
      subY: 12,
      subStep: 40,
    });

    // Personal Summary Strip (Rank, Total Points, Games Completed)
    const stripX = 96;
    const stripW = CARD_SIZE - 192;
    const metricGap = 18;
    const metricW = Math.floor((stripW - metricGap * 2) / 3);
    const metricH = 82;
    const metrics = meRow
      ? [
          { val: `#${meRow.rank}`, lbl: isEs ? 'TU PUESTO' : 'YOUR RANK', accent: true },
          { val: `${fmtPts(meRow.totalPoints)} pts`, lbl: isEs ? 'PUNTOS' : 'TOTAL POINTS' },
          {
            val: `${meRow.gamesCompleted}/${maxGames}`,
            lbl: isEs ? 'JUEGOS' : 'GAMES PLAYED',
          },
        ]
      : [
          { val: String(totalPlayers), lbl: isEs ? 'JUGADORES' : 'PLAYERS' },
          {
            val: isWeekly ? (isEs ? '7 DÍAS' : '7 DAYS') : '24H',
            lbl: isEs ? 'PERIODO' : 'PERIOD',
          },
          { val: String(maxGames), lbl: isEs ? 'JUEGOS MÁX.' : 'MAX GAMES' },
        ];

    metrics.forEach((m, i) => {
      const mx = stripX + i * (metricW + metricGap);
      ctx.save();
      drawBox(
        ctx,
        mx,
        cursorY,
        metricW,
        metricH,
        18,
        m.accent ? palette.accentBg : palette.panelBg,
        m.accent ? palette.accent : palette.panelBorder,
        m.accent ? 2.5 : 2
      );

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 30px ${FONT_MONO}`;
      ctx.fillStyle = m.accent ? palette.accent : palette.textPrimary;
      ctx.fillText(fitText(ctx, m.val, metricW - 22), mx + metricW / 2, cursorY + 32);

      ctx.font = `700 15px ${FONT_MONO}`;
      ctx.fillStyle = palette.textMuted;
      ctx.fillText(fitText(ctx, m.lbl, metricW - 20), mx + metricW / 2, cursorY + 62);
      ctx.restore();
    });
    cursorY += metricH + 22;

    const medalColors = {
      1: {
        bg: isLight ? 'rgba(245, 158, 11, 0.18)' : 'rgba(245, 158, 11, 0.22)',
        border: '#f59e0b',
        text: isLight ? '#b45309' : '#fcd34d',
      },
      2: {
        bg: isLight ? 'rgba(100, 116, 139, 0.16)' : 'rgba(148, 163, 184, 0.2)',
        border: '#94a3b8',
        text: isLight ? '#334155' : '#e2e8f0',
      },
      3: {
        bg: isLight ? 'rgba(217, 119, 6, 0.16)' : 'rgba(217, 119, 6, 0.22)',
        border: '#d97706',
        text: isLight ? '#92400e' : '#fdba74',
      },
    };

    const drawRow = (row, y) => {
      const rowH = 64;
      const isMe = row.isMe;
      ctx.save();
      drawBox(
        ctx,
        stripX,
        y,
        stripW,
        rowH,
        18,
        isMe ? palette.accentBg : palette.panelBg,
        isMe ? palette.accent : palette.panelBorder,
        isMe ? 3 : 2
      );

      const rankStr = `#${row.rank}`;
      const medal = medalColors[row.rank] || {
        bg: palette.cardBg,
        border: palette.panelBorder,
        text: palette.textSecondary,
      };
      const rankPillW = rankStr.length > 3 ? 90 : rankStr.length > 2 ? 78 : 66;
      drawPill(ctx, {
        text: rankStr,
        font: `800 22px ${FONT_MONO}`,
        x: stripX + 14,
        y: y + 12,
        w: rankPillW,
        h: 40,
        r: 12,
        fill: medal.bg,
        stroke: medal.border,
        color: medal.text,
      });

      // Right side: Total Points pill + Games Completed
      const ptsBadgeW = 166;
      const ptsBadgeX = stripX + stripW - 14 - ptsBadgeW;
      drawPill(ctx, {
        text: `${fmtPts(row.totalPoints)} pts`,
        maxTextW: ptsBadgeW - 16,
        font: `800 21px ${FONT_MONO}`,
        x: ptsBadgeX,
        y: y + 12,
        w: ptsBadgeW,
        h: 40,
        r: 12,
        fill: isMe ? palette.accentBg : palette.cardBg,
        stroke: isMe ? palette.accent : palette.panelBorder,
        color: isMe ? palette.accent : palette.textPrimary,
      });

      const gamesX = ptsBadgeX - 18;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.font = `700 20px ${FONT_MONO}`;
      ctx.fillStyle = palette.textSecondary;
      ctx.fillText(`${row.gamesCompleted}/${maxGames}`, gamesX, y + 33);

      // Player nickname + YOU / TÚ badge
      const nameX = stripX + 26 + rankPillW;
      const badgeLabel = isMe ? (isEs ? 'TÚ' : 'YOU') : '';
      const badgeReserve = badgeLabel ? 78 : 0;
      const maxNameW = Math.max(120, gamesX - 96 - nameX - badgeReserve);

      ctx.textAlign = 'left';
      ctx.font = `800 28px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.textPrimary;
      const fittedName = fitText(ctx, row.nickname, maxNameW);
      ctx.fillText(fittedName, nameX, y + 33);

      if (badgeLabel) {
        const measuredNameW =
          typeof ctx.measureText === 'function'
            ? Math.min(maxNameW, Math.ceil(ctx.measureText(fittedName).width))
            : Math.min(maxNameW, fittedName.length * 14);
        drawPill(ctx, {
          text: badgeLabel,
          font: `800 15px ${FONT_MONO}`,
          minW: 54,
          padX: 22,
          fallbackW: 68,
          x: nameX + measuredNameW + 12,
          y: y + 18,
          h: 28,
          fill: palette.accent,
          stroke: '',
          lw: 1.5,
          color: palette.accentText,
        });
      }

      ctx.restore();
    };

    if (topRows.length === 0) {
      const emptyH = 320;
      ctx.save();
      drawBox(ctx, stripX, cursorY, stripW, emptyH, 28, palette.panelBg, palette.panelBorder);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 34px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.textPrimary;
      ctx.fillText(
        fitText(
          ctx,
          isEs ? 'CLASIFICACIÓN GLOBAL PLAYMAKER' : 'PLAYMAKER GLOBAL STANDINGS',
          stripW - 64
        ),
        CARD_SIZE / 2,
        cursorY + 135
      );
      ctx.font = `600 23px ${FONT_BODY}`;
      ctx.fillStyle = palette.textSecondary;
      ctx.fillText(
        fitText(
          ctx,
          isEs
            ? 'Juega los 12 retos diarios y sube al podio mundial'
            : 'Play all 12 daily football games to climb the global board',
          stripW - 80
        ),
        CARD_SIZE / 2,
        cursorY + 190
      );
      ctx.restore();
    } else {
      const rowGap = 10;
      const rowH = 64;
      topRows.forEach((row, idx) => {
        drawRow(row, cursorY + idx * (rowH + rowGap));
      });
      cursorY += topRows.length * (rowH + rowGap);

      if (pinnedRow) {
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `800 20px ${FONT_MONO}`;
        ctx.fillStyle = palette.textMuted;
        ctx.fillText('•  •  •', CARD_SIZE / 2, cursorY + 8);
        ctx.restore();
        cursorY += 22;
        drawRow(pinnedRow, cursorY);
      }
    }

    const footerPrompt = meRow
      ? isEs
        ? `Puesto #${meRow.rank} · ¿Puedes superarme?`
        : `Rank #${meRow.rank} · Can you beat my rank?`
      : isEs
        ? 'Clasificación Global · ¿Llegas al Top 5?'
        : 'Global Leaderboard · Crack the Top 5?';

    drawFooter(ctx, palette, footerPrompt);

    return canvas;
  }

  function buildH2HScorecardPayload({
    opts = {},
    meta = {},
    resolvedGameId,
    resolvedPuzzleNum,
    lang = 'en',
    gameName,
    leagueName = '',
    challengeApi = null,
    defaultPlayerName = '',
    displayPrefs = null,
  }) {
    const explicit = opts.h2h && typeof opts.h2h === 'object' ? opts.h2h : null;
    const isEs = lang === 'es';

    let comparison = explicit?.comparison || (explicit && explicit.verdict ? explicit : null);
    if (!comparison && challengeApi && opts.score !== undefined) {
      try {
        const activeChallenge = challengeApi.getActiveChallenge?.(
          resolvedGameId,
          resolvedPuzzleNum,
          meta?.leagueSlug
        );
        if (activeChallenge) {
          const outcome = opts.outcome || (opts.won ? 'win' : opts.isPartial ? 'partial' : 'loss');
          comparison = challengeApi.compareChallengeResults?.(
            {
              gameId: resolvedGameId,
              score: opts.score,
              maxScore: opts.maxScore,
              lives: opts.lives,
              won: Boolean(opts.won),
              outcome,
              rarityScore: opts.rarityScore,
              solveTimeSec: opts.solveTimeSec,
            },
            activeChallenge
          );
        }
      } catch (_) {}
    }

    if (!comparison && !explicit) return null;

    const formatSideStats = (score, maxScore, lives, outcome) => {
      if (challengeApi?.formatChallengeStats) {
        return challengeApi.formatChallengeStats({
          gameId: comparison?.gameId || resolvedGameId,
          score,
          maxScore,
          lives,
          outcome,
          lang,
        });
      }
      const maxVal =
        Number.isFinite(Number(maxScore)) && Number(maxScore) > 0 ? Number(maxScore) : 10;
      return {
        scoreText: `${Number(score) || 0}/${maxVal}`,
        showLives: lives != null && Number.isFinite(Number(lives)),
      };
    };

    if (explicit?.you && explicit?.challenger) {
      return {
        gameId: resolvedGameId,
        gameName,
        puzzleNum: resolvedPuzzleNum,
        puzzleLabel: resolveScorecardPuzzleLabel({
          puzzleLabel: explicit.puzzleLabel,
          puzzleNum: resolvedPuzzleNum,
          leagueName,
          isEs,
        }),
        leagueName,
        verdict: explicit.verdict || 'tie',
        tieBreaker: explicit.tieBreaker || '',
        you: explicit.you,
        challenger: explicit.challenger,
        lang,
        displayPrefs,
      };
    }

    const maxScore = comparison.maxScore ?? opts.maxScore ?? 10;
    const youFmt = formatSideStats(
      comparison.playerScore,
      maxScore,
      comparison.playerLives,
      comparison.playerOutcome
    );
    const chFmt = formatSideStats(
      comparison.challengerScore,
      maxScore,
      comparison.challengerLives,
      comparison.challengerOutcome
    );
    const myName =
      explicit?.playerName || comparison.playerName || defaultPlayerName || (isEs ? 'Tú' : 'You');

    return {
      gameId: resolvedGameId,
      gameName,
      puzzleNum: resolvedPuzzleNum,
      puzzleLabel: resolveScorecardPuzzleLabel({
        puzzleLabel: explicit?.puzzleLabel,
        puzzleNum: resolvedPuzzleNum,
        leagueName,
        isEs,
      }),
      leagueName,
      verdict: comparison.verdict || 'tie',
      tieBreaker: comparison.tieBreaker || '',
      you: {
        name: myName,
        score: comparison.playerScore,
        maxScore,
        scoreText: youFmt.scoreText,
        lives: comparison.playerLives,
        showLives: youFmt.showLives,
        outcome: comparison.playerOutcome,
        rarityScore: comparison.playerRarity,
        solveTimeSec: comparison.playerTimeSec,
      },
      challenger: {
        name: comparison.challengerName || '',
        score: comparison.challengerScore,
        maxScore,
        scoreText: chFmt.scoreText,
        lives: comparison.challengerLives,
        showLives: chFmt.showLives,
        outcome: comparison.challengerOutcome,
        rarityScore: comparison.challengerRarity,
        solveTimeSec: comparison.challengerTimeSec,
      },
      lang,
      displayPrefs,
    };
  }

  function buildH2HShareText(h2h, shareUrl, isEs) {
    const numSuffix = h2h.puzzleNum ? ` #${h2h.puzzleNum}` : '';
    const chName = h2h.challenger?.name || (isEs ? 'Amigo' : 'Friend');
    const verdictLine =
      h2h.verdict === 'tie'
        ? isEs
          ? '¡Empate!'
          : "It's a tie!"
        : h2h.verdict === 'win'
          ? h2h.challenger?.name
            ? isEs
              ? `¡Superaste a ${chName}!`
              : `You beat ${chName}!`
            : isEs
              ? '¡Ganaste el reto!'
              : 'You won the challenge!'
          : h2h.challenger?.name
            ? isEs
              ? `¡Gana ${chName}!`
              : `${chName} wins!`
            : isEs
              ? '¡Te superaron!'
              : 'Challenger wins!';
    const youName = h2h.you?.name || (isEs ? 'Tú' : 'You');
    const header = isEs
      ? `⚽ Playmaker Duelo · ${h2h.gameName}${numSuffix}`
      : `⚽ Playmaker H2H · ${h2h.gameName}${numSuffix}`;
    const scoreLine = `${youName}: ${h2h.you?.scoreText || ''} vs ${chName}: ${h2h.challenger?.scoreText || ''}`;
    return [header, verdictLine, scoreLine, shareUrl ? `🔗 ${shareUrl}` : '']
      .filter(Boolean)
      .join('\n');
  }

  function buildOpenChallengeScorecardPayload({
    opts = {},
    challenge = {},
    resolvedGameId,
    resolvedPuzzleNum,
    lang = 'en',
    gameName,
    leagueName = '',
    shareUrl = '',
    challengeApi = null,
    displayPrefs = null,
  }) {
    const isEs = lang === 'es';
    const rawEntries = Array.isArray(opts.ranked)
      ? opts.ranked
      : challengeApi?.rankOpenChallengeEntries
        ? challengeApi.rankOpenChallengeEntries(challenge.entries || [], resolvedGameId)
        : Array.isArray(challenge.entries)
          ? challenge.entries.map((e, i) => ({ ...e, rank: e.rank || i + 1 }))
          : [];

    const myPid = opts.myParticipantId || challengeApi?.getOpenChallengeParticipantId?.() || '';
    const creatorPid = challenge.creatorParticipantId || '';

    const mappedRows = rawEntries.map((row, idx) => {
      const rank =
        Number.isInteger(Number(row.rank)) && Number(row.rank) > 0 ? Number(row.rank) : idx + 1;
      const fmt = challengeApi?.formatChallengeStats
        ? challengeApi.formatChallengeStats({
            gameId: resolvedGameId,
            score: Number(row.score) || 0,
            maxScore: Number(row.maxScore) || 10,
            lives: Number(row.lives) || 0,
            outcome: row.outcome,
            lang,
          })
        : null;
      return {
        rank,
        playerName: row.playerName || row.name || '',
        score: Number(row.score) || 0,
        maxScore: Number(row.maxScore) || 10,
        scoreText:
          row.scoreText ||
          fmt?.scoreText ||
          `${Number(row.score) || 0}/${Number(row.maxScore) || 10}`,
        outcome: row.outcome || (row.won ? 'win' : 'loss'),
        solveTimeSec: Number(row.solveTimeSec) || 0,
        isCurrentPlayer:
          typeof row.isCurrentPlayer === 'boolean'
            ? row.isCurrentPlayer
            : typeof row.isMe === 'boolean'
              ? row.isMe
              : Boolean(myPid && row.participantId === myPid),
        isHost:
          typeof row.isHost === 'boolean'
            ? row.isHost
            : Boolean(creatorPid && row.participantId === creatorPid),
      };
    });

    const totalPlayers = mappedRows.length;
    const winCount = mappedRows.filter((r) => r.outcome === 'win').length;
    const solvedPct = totalPlayers > 0 ? Math.round((winCount / totalPlayers) * 100) : 0;
    const timed = mappedRows
      .filter((r) => r.outcome === 'win')
      .map((r) => Number(r.solveTimeSec))
      .filter((t) => Number.isFinite(t) && t > 0);
    const bestTimeSec = timed.length ? Math.min(...timed) : 0;
    const currentPlayerRow = mappedRows.find((r) => r.isCurrentPlayer && r.rank > 5) || null;
    const numSuffix = resolvedPuzzleNum ? ` #${resolvedPuzzleNum}` : '';

    return {
      payload: {
        gameId: resolvedGameId,
        gameName,
        puzzleNum: resolvedPuzzleNum,
        puzzleLabel: resolveScorecardPuzzleLabel({
          puzzleLabel: opts.puzzleLabel,
          puzzleNum: resolvedPuzzleNum,
          leagueName,
          isEs,
        }),
        leagueName,
        creatorName: challenge.creatorName || '',
        challengeId: challenge.id || '',
        totalPlayers,
        solvedPct,
        bestTimeSec,
        entries: mappedRows.slice(0, 5),
        currentPlayerRow,
        lang,
        displayPrefs,
      },
      title: isEs
        ? `Playmaker Reto Abierto · ${gameName}${numSuffix}`
        : `Playmaker Open Challenge · ${gameName}${numSuffix}`,
      text: isEs
        ? `🏆 Reto Abierto de Playmaker · ${gameName}${numSuffix}\n¡Únete y mira tu puesto en la tabla!\n🔗 ${shareUrl}`
        : `🏆 Playmaker Open Challenge · ${gameName}${numSuffix}\nJoin and see where you rank!\n🔗 ${shareUrl}`,
    };
  }

  function buildGameScorecardPayload({
    opts = {},
    resolvedGameId,
    resolvedPuzzleNum,
    lang = 'en',
    gameName,
    leagueName = '',
    emojiGrid = '',
    rarityTier = '',
    hasLives,
    lowerIsBetter,
    displayPrefs = null,
  }) {
    const isEs = lang === 'es';
    const score = opts.score ?? 0;
    const maxScore = opts.maxScore ?? 10;
    const won = !!opts.won;
    const outcome = opts.outcome || (won ? 'win' : opts.isPartial ? 'partial' : 'loss');
    const isPartial = outcome === 'partial';
    const lives = opts.lives ?? 0;
    const resolvedHasLives =
      typeof hasLives === 'boolean'
        ? hasLives
        : typeof opts.hasLives === 'boolean'
          ? opts.hasLives
          : resolvedGameId !== 'teammates';
    const resolvedLowerIsBetter =
      typeof lowerIsBetter === 'boolean'
        ? lowerIsBetter
        : typeof opts.lowerIsBetter === 'boolean'
          ? opts.lowerIsBetter
          : resolvedGameId === 'club_connect';

    const isRarityMode = ['passport_fc', 'this_and_that', 'anyone_but', 'player_chain'].includes(
      resolvedGameId
    );
    const rarityScore =
      isRarityMode && Number.isFinite(Number(opts.rarityScore))
        ? Math.round(Number(opts.rarityScore))
        : undefined;

    let streak = Number(opts.streak) || 0;
    if (
      !streak &&
      resolvedGameId &&
      typeof window !== 'undefined' &&
      window.FootyUI?.FootyStorage
    ) {
      try {
        streak = Number(new window.FootyUI.FootyStorage(resolvedGameId).getStats()?.streak) || 0;
      } catch (_) {}
    }

    const rawSubtitle = (opts.targetName || '').trim();
    let subtitle = rawSubtitle;
    if (resolvedGameId === 'transfer_destination') {
      subtitle = isEs
        ? `Trayectoria del Jugador (${maxScore} Fichajes)`
        : `Mystery Player Career Path (${maxScore} Transfers)`;
    } else if (resolvedGameId === 'club_connect') {
      subtitle = isEs ? 'Conexión de Club Misterioso' : 'Mystery Club Connection';
    } else if (resolvedGameId === 'player_chain') {
      subtitle = isEs
        ? `Cadena de Compañeros (${maxScore} Pasos)`
        : `Teammate Chain (${maxScore} Steps)`;
    } else if (resolvedGameId === 'played_with') {
      subtitle = isEs ? 'Compañeros del Jugador Misterioso' : 'Mystery Player Teammates';
    } else if (
      resolvedGameId === 'this_and_that' &&
      (!rawSubtitle || /^(this\s*&\s*that|esto\s+y\s+aquello)$/i.test(rawSubtitle))
    ) {
      subtitle = isEs ? 'Intersección de Futbolistas' : 'Footballer Intersection';
    }

    return {
      gameId: resolvedGameId,
      gameName,
      puzzleNum: resolvedPuzzleNum,
      leagueName,
      subtitle,
      emojiGrid,
      score,
      maxScore,
      lives,
      hasLives: resolvedHasLives,
      lowerIsBetter: resolvedLowerIsBetter,
      won,
      isPartial,
      outcome,
      streak,
      rarityScore,
      rarityTier: rarityScore !== undefined ? rarityTier : '',
      lang,
      displayPrefs,
    };
  }

  async function renderAndShareScorecard(renderFn, data, opts) {
    const canvas = renderFn(data, opts?.canvasFactory);
    const blob = await canvasToPngBlob(canvas);
    return exportScorecardBlob(blob, opts);
  }

  function renderAndShareGameScorecard(data, opts) {
    return renderAndShareScorecard(renderGameScorecardCanvas, data, opts);
  }

  function renderAndShareDailyScorecard(data, opts) {
    return renderAndShareScorecard(renderDailyScorecardCanvas, data, opts);
  }

  function renderAndSharePassAndPlayScorecard(data, opts) {
    return renderAndShareScorecard(renderPassAndPlayScorecardCanvas, data, opts);
  }

  function renderAndShareH2HScorecard(data, opts) {
    return renderAndShareScorecard(renderH2HScorecardCanvas, data, opts);
  }

  function buildImageFileSuffix(resolvedPuzzleNum) {
    return Number.isInteger(Number(resolvedPuzzleNum)) && Number(resolvedPuzzleNum) > 0
      ? `-${resolvedPuzzleNum}`
      : `-${new Date().toISOString().slice(0, 10)}`;
  }

  function buildScorecardRenderSpec({
    opts = {},
    meta,
    resolvedGameId,
    resolvedPuzzleNum,
    lang,
    shareUrl,
    shareText,
    displayPrefs,
    resolveGameName,
    resolveLeagueName,
    challengeApi,
    defaultPlayerName,
    emojiGrid,
    rarityTier,
  }) {
    const isEs = lang === 'es';
    const safeId = String(resolvedGameId).replace(/[^a-z0-9_-]/gi, '') || 'game';
    const suffix = buildImageFileSuffix(resolvedPuzzleNum);
    const numSuffix = resolvedPuzzleNum ? ` #${resolvedPuzzleNum}` : '';
    const mkOpts = (filename, title, customText) => ({
      filename,
      title,
      text: customText || shareText,
      canvasFactory: opts.canvasFactory,
      navigatorObj: opts.navigatorObj,
      FileCtor: opts.FileCtor,
      downloadImpl: opts.downloadImpl,
    });

    const h2hPayload =
      !opts.passAndPlay && opts.h2h !== false
        ? buildH2HScorecardPayload({
            opts,
            meta,
            resolvedGameId,
            resolvedPuzzleNum,
            lang,
            gameName: resolveGameName(resolvedGameId, opts.h2h?.gameName || opts.gameName, lang),
            leagueName: resolveLeagueName(resolvedGameId, opts.h2h?.leagueName || opts.leagueName),
            challengeApi,
            defaultPlayerName,
            displayPrefs,
          })
        : null;

    if (opts.passAndPlay && typeof opts.passAndPlay === 'object') {
      const gameName = resolveGameName(resolvedGameId, opts.gameName, lang);
      const pnp = opts.passAndPlay;
      const pnpData = {
        ...pnp,
        gameId: resolvedGameId,
        gameName,
        puzzleNum: resolvedPuzzleNum,
        puzzleLabel: pnp.puzzleLabel || '',
        leagueName: pnp.leagueName || opts.leagueName || '',
        tiebreaker: pnp.tiebreaker || 'none',
        series: pnp.series || null,
        roundNumber: pnp.roundNumber || 1,
        shotClockSeconds: Number(pnp.shotClockSeconds) || 0,
        lang,
        displayPrefs,
      };
      const exportOpts = mkOpts(
        `playmaker-2p-${safeId}${suffix}.png`,
        `Playmaker 2P · ${gameName}${numSuffix}`
      );
      return {
        shareUrl,
        renderCanvas: () => renderPassAndPlayScorecardCanvas(pnpData, opts.canvasFactory),
        renderAndShare: () => renderAndSharePassAndPlayScorecard(pnpData, exportOpts),
        exportOpts,
      };
    }

    if (h2hPayload) {
      const exportOpts = mkOpts(
        `playmaker-h2h-${safeId}${suffix}.png`,
        `Playmaker H2H · ${h2hPayload.gameName}${numSuffix}`,
        buildH2HShareText(h2hPayload, shareUrl, isEs)
      );
      return {
        shareUrl,
        renderCanvas: () => renderH2HScorecardCanvas(h2hPayload, opts.canvasFactory),
        renderAndShare: () => renderAndShareH2HScorecard(h2hPayload, exportOpts),
        exportOpts,
      };
    }

    const modeMeta = challengeApi?.getChallengeModeMeta?.(resolvedGameId);
    const data = buildGameScorecardPayload({
      opts,
      resolvedGameId,
      resolvedPuzzleNum,
      lang,
      gameName: resolveGameName(resolvedGameId, opts.gameName, lang),
      leagueName: resolveLeagueName(resolvedGameId, opts.leagueName),
      emojiGrid,
      rarityTier,
      hasLives: modeMeta?.hasLives,
      lowerIsBetter: modeMeta?.lowerIsBetter,
      displayPrefs,
    });
    const exportOpts = mkOpts(
      `playmaker-${safeId}${suffix}.png`,
      `Playmaker · ${data.gameName}${numSuffix}`
    );
    return {
      shareUrl,
      renderCanvas: () => renderGameScorecardCanvas(data, opts.canvasFactory),
      renderAndShare: () => renderAndShareGameScorecard(data, exportOpts),
      exportOpts,
    };
  }

  async function createScorecardPreview(specCtx, { onExport, onError }) {
    const spec = buildScorecardRenderSpec(specCtx);
    const canvas = spec.renderCanvas();
    const dataUrl = typeof canvas?.toDataURL === 'function' ? canvas.toDataURL('image/png') : '';
    const blob = await canvasToPngBlob(canvas);
    const exportWith = async (forceDownload) => {
      try {
        const res = await exportScorecardBlob(blob, {
          ...spec.exportOpts,
          ...(forceDownload ? { navigatorObj: {} } : {}),
        });
        return onExport(res);
      } catch (err) {
        return onError(err);
      }
    };
    return {
      dataUrl,
      blob,
      filename: spec.exportOpts.filename,
      title: spec.exportOpts.title,
      savePng: () => exportWith(true),
      sharePng: () => exportWith(false),
    };
  }

  async function executeOpenChallengeImageShare({
    opts = {},
    challenge,
    resolvedGameId,
    resolvedPuzzleNum,
    lang,
    gameName,
    leagueName,
    shareUrl,
    challengeApi,
    displayPrefs,
  }) {
    const safeId = String(resolvedGameId).replace(/[^a-z0-9_-]/gi, '') || 'game';
    const filename = `playmaker-oc-${safeId}${buildImageFileSuffix(resolvedPuzzleNum)}.png`;
    const built = buildOpenChallengeScorecardPayload({
      opts,
      challenge,
      resolvedGameId,
      resolvedPuzzleNum,
      lang,
      gameName,
      leagueName,
      shareUrl,
      challengeApi,
      displayPrefs,
    });
    return renderAndShareOpenChallengeScorecard(built.payload, {
      filename,
      title: built.title,
      text: built.text,
      canvasFactory: opts.canvasFactory,
      navigatorObj: opts.navigatorObj,
      FileCtor: opts.FileCtor,
      downloadImpl: opts.downloadImpl,
    });
  }

  function drawMilestoneEmblem(ctx, icon, cx, cy, r, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = Math.max(4, r * 0.14);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const s = r / 12;
    ctx.translate(cx - 12 * s, cy - 12 * s);
    ctx.scale(s, s);
    if (icon === 'flame') {
      ctx.beginPath();
      ctx.moveTo(12, 2.5);
      ctx.bezierCurveTo(12.6, 5.6, 9.8, 7.5, 9.8, 10.5);
      ctx.bezierCurveTo(9.8, 11.9, 10.7, 13, 11.9, 13.3);
      ctx.bezierCurveTo(11.5, 12, 12.2, 10.7, 13.3, 9.9);
      ctx.bezierCurveTo(13.8, 11.9, 15.8, 13.2, 15.8, 15.6);
      ctx.arc(10.2, 15.6, 5.6, 0, Math.PI, false);
      ctx.bezierCurveTo(4.6, 11.9, 7.8, 9.6, 9.3, 6);
      ctx.bezierCurveTo(9.9, 4.7, 10.8, 3.5, 12, 2.5);
      ctx.closePath();
      ctx.globalAlpha = 0.22;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.stroke();
    } else if (icon === 'shield') {
      ctx.beginPath();
      ctx.moveTo(12, 3);
      ctx.lineTo(19, 6);
      ctx.lineTo(19, 11.5);
      ctx.bezierCurveTo(19, 15.9, 16, 19.6, 12, 21);
      ctx.bezierCurveTo(8, 19.6, 5, 15.9, 5, 11.5);
      ctx.lineTo(5, 6);
      ctx.closePath();
      ctx.globalAlpha = 0.22;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(9, 12);
      ctx.lineTo(11.2, 14.2);
      ctx.lineTo(15.5, 9.8);
      ctx.stroke();
    } else if (icon === 'target') {
      ctx.beginPath();
      ctx.arc(12, 12, 8.5, 0, Math.PI * 2);
      ctx.globalAlpha = 0.16;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(12, 12, 4.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(12, 12, 1.8, 0, Math.PI * 2);
      ctx.fill();
    } else if (icon === 'compass') {
      ctx.beginPath();
      ctx.arc(12, 12, 9, 0, Math.PI * 2);
      ctx.globalAlpha = 0.16;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(15.8, 8.2);
      ctx.lineTo(13.7, 13.7);
      ctx.lineTo(8.2, 15.8);
      ctx.lineTo(10.3, 10.3);
      ctx.closePath();
      ctx.globalAlpha = 0.35;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.stroke();
    } else {
      // trophy
      ctx.beginPath();
      ctx.moveTo(7, 4);
      ctx.lineTo(17, 4);
      ctx.lineTo(17, 9);
      ctx.arc(12, 9, 5, 0, Math.PI, false);
      ctx.closePath();
      ctx.globalAlpha = 0.22;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(7, 6);
      ctx.lineTo(4, 6);
      ctx.lineTo(4, 8);
      ctx.arc(7, 8, 3, Math.PI, Math.PI / 2, true);
      ctx.moveTo(17, 6);
      ctx.lineTo(20, 6);
      ctx.lineTo(20, 8);
      ctx.arc(17, 8, 3, 0, Math.PI / 2, false);
      ctx.moveTo(12, 14);
      ctx.lineTo(12, 18);
      ctx.moveTo(8, 21);
      ctx.lineTo(16, 21);
      ctx.moveTo(10, 18);
      ctx.lineTo(14, 18);
      ctx.stroke();
    }
    ctx.restore();
  }

  function renderMilestoneCardCanvas(data = {}, canvasFactory) {
    const { isEs, palette, canvas, ctx } = initScorecardCanvas(data, canvasFactory);
    const isAmber = data.accent === 'amber';
    const badgeColor = isAmber ? palette.streakText : palette.accent;
    const badgeBg = isAmber ? palette.streakBg : palette.accentBg;

    drawPitchBackground(ctx, palette);
    drawBrandHeader(ctx, palette, isEs ? 'LOGRO' : 'MILESTONE');

    // Center glowing emblem medallion
    const cx = CARD_SIZE / 2;
    const cy = 365;
    ctx.save();
    if (typeof ctx.createRadialGradient === 'function') {
      const halo = ctx.createRadialGradient(cx, cy, 40, cx, cy, 175);
      halo.addColorStop(0, badgeBg);
      halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, 175, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, 112, 0, Math.PI * 2);
    ctx.fillStyle = badgeBg;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = badgeColor;
    ctx.stroke();
    ctx.restore();

    drawMilestoneEmblem(ctx, data.icon || 'trophy', cx, cy, 62, badgeColor);

    // Unlocked pill
    const eyebrow = isEs ? 'INSIGNIA DESBLOQUEADA' : 'BADGE UNLOCKED';
    ctx.save();
    ctx.font = `700 22px ${FONT_MONO}`;
    const pillW = Math.max(280, (ctx.measureText?.(eyebrow)?.width || 240) + 56);
    drawBox(ctx, cx - pillW / 2, 515, pillW, 48, 24, badgeBg, badgeColor, 2);
    ctx.fillStyle = badgeColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(eyebrow, cx, 540);
    ctx.restore();

    // Badge Title
    const titleText = String(
      data.title || (isEs ? 'Logro Desbloqueado' : 'Milestone Unlocked')
    ).toUpperCase();
    ctx.save();
    ctx.fillStyle = palette.textPrimary;
    ctx.font = `800 72px ${FONT_DISPLAY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, titleText, CARD_SIZE - 190), cx, 632);
    ctx.restore();

    // Criteria subtitle
    const criteriaText = String(data.criteria || '');
    if (criteriaText) {
      ctx.save();
      ctx.fillStyle = palette.textSecondary;
      ctx.font = `500 30px ${FONT_BODY}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(fitText(ctx, criteriaText, CARD_SIZE - 210), cx, 704);
      ctx.restore();
    }

    // Stats metadata panel
    drawBox(ctx, 112, 766, CARD_SIZE - 224, 128, 24, palette.panelBg, palette.panelBorder, 2);
    const leftLabel = isEs ? 'OBTENIDO' : 'EARNED';
    const leftVal = data.earnedLabel
      ? String(data.earnedLabel).replace(/^(?:Earned|Logrado el)\s+/i, '')
      : isEs
        ? 'Hoy'
        : 'Today';
    const rightLabel = isEs ? 'VITRINA' : 'TROPHY SHELF';
    const rightVal = `${data.unlockedCount ?? 1} / ${data.totalCount ?? 18}`;

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Vertical divider
    ctx.fillStyle = palette.panelBorder;
    ctx.fillRect(cx - 1, 790, 2, 80);

    // Left stat
    ctx.fillStyle = palette.textMuted;
    ctx.font = `600 19px ${FONT_MONO}`;
    ctx.fillText(leftLabel, 112 + (CARD_SIZE - 224) * 0.25, 806);
    ctx.fillStyle = palette.textPrimary;
    ctx.font = `700 34px ${FONT_DISPLAY}`;
    ctx.fillText(fitText(ctx, leftVal, 340), 112 + (CARD_SIZE - 224) * 0.25, 852);

    // Right stat
    ctx.fillStyle = palette.textMuted;
    ctx.font = `600 19px ${FONT_MONO}`;
    ctx.fillText(rightLabel, 112 + (CARD_SIZE - 224) * 0.75, 806);
    ctx.fillStyle = badgeColor;
    ctx.font = `700 34px ${FONT_DISPLAY}`;
    ctx.fillText(rightVal, 112 + (CARD_SIZE - 224) * 0.75, 852);
    ctx.restore();

    // Branded footer
    ctx.save();
    ctx.fillStyle = palette.textMuted;
    ctx.font = `600 22px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      isEs ? 'PLAYMAKER.BEST/ES · LOS 12 MODOS DIARIOS' : 'PLAYMAKER.BEST · ALL 12 DAILY MODES',
      cx,
      958
    );
    ctx.restore();

    return canvas;
  }

  function renderAndShareMilestoneCard(data, opts) {
    return renderAndShareScorecard(renderMilestoneCardCanvas, data, opts);
  }

  function renderAndShareOpenChallengeScorecard(data, opts) {
    return renderAndShareScorecard(renderOpenChallengeScorecardCanvas, data, opts);
  }

  function renderAndShareGlobalLeaderboardScorecard(data, opts) {
    return renderAndShareScorecard(renderGlobalLeaderboardScorecardCanvas, data, opts);
  }

  if (typeof globalThis !== 'undefined') {
    globalThis.FootyScorecardImage = {
      getScorecardPalette,
      parseEmojiGridRows,
      resolveScorecardPuzzleLabel,
      renderGameScorecardCanvas,
      renderDailyScorecardCanvas,
      renderPassAndPlayScorecardCanvas,
      renderH2HScorecardCanvas,
      renderOpenChallengeScorecardCanvas,
      renderGlobalLeaderboardScorecardCanvas,
      renderMilestoneCardCanvas,
      buildGameScorecardPayload,
      buildH2HScorecardPayload,
      buildH2HShareText,
      buildOpenChallengeScorecardPayload,
      buildScorecardRenderSpec,
      createScorecardPreview,
      executeOpenChallengeImageShare,
      canvasToPngBlob,
      exportScorecardBlob,
      renderAndShareGameScorecard,
      renderAndShareDailyScorecard,
      renderAndSharePassAndPlayScorecard,
      renderAndShareH2HScorecard,
      renderAndShareOpenChallengeScorecard,
      renderAndShareGlobalLeaderboardScorecard,
      renderAndShareMilestoneCard,
    };
  }

  // ── Module: src/footy-ui/js/share.js ──
  // Standardised Game-Specific Share Cards, WhatsApp Share & Clipboard Fallbacks

  function extractRarityEventFields(opts) {
    if (!opts || !Number.isFinite(opts.rarityScore)) return;
    const tier = opts.rarityTierKey || opts.rarityTier;
    const pick = typeof opts.rarestPick === 'string' ? opts.rarestPick : opts.rarestPick?.name;
    return {
      rarity_score: Math.round(opts.rarityScore),
      ...(tier && { rarity_tier: tier }),
      ...(pick && { rarest_pick: pick }),
    };
  }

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
    const buildGameBase = (pathname, gId, suffix = '') =>
      `https://playmaker.best${resolveLangPrefix(pathname)}games/${gId}${suffix}.html`;
    try {
      const parsed = new URL(base, 'https://playmaker.best');
      const resolvedGameId = resolveCampaignGameId(parsed.pathname);
      const resolvedPuzzleNum = resolvePuzzleNum(parsed.pathname);
      const isSameOriginOrLocal =
        /^(?:(?:www\.)?playmaker\.best|localhost|127\.0\.0\.1)$/.test(parsed.hostname) ||
        (typeof window !== 'undefined' && parsed.hostname === window.location?.hostname);

      const psp = parsed.searchParams;
      const isPassAndPlayMode = (psp.get('mode') || '').trim().toLowerCase() === 'pass-and-play';
      const queryLeague = (psp.get('league') || '').trim().toLowerCase();
      const rawActiveLeague = typeof window !== 'undefined' ? window.FootyLeagueMode?.active : null;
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
        targetUrl = new URL(buildGameBase(parsed.pathname, resolvedGameId));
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
        targetUrl = new URL(
          buildGameBase(parsed.pathname, resolvedGameId, `_p${resolvedPuzzleNum}`)
        );
      } else {
        targetUrl = parsed;
      }

      const sp = targetUrl.searchParams;
      'utm_source,utm_medium,utm_campaign,utm_content,utm_term,ref,source,c,oc'
        .split(',')
        .forEach((k) => sp.delete(k));
      if (isPassAndPlayMode) {
        sp.set('mode', 'pass-and-play');
      }
      if (source) {
        sp.set('utm_source', source);
        sp.set('utm_medium', 'social_share');
        if (resolvedGameId) sp.set('utm_campaign', resolvedGameId);
      }
      if (encodedChallenge) {
        targetUrl.hash = `c=${encodedChallenge}`;
      } else {
        const hp = new URLSearchParams(targetUrl.hash.slice(1));
        if (hp.has('c') || hp.has('oc')) targetUrl.hash = '';
      }
      return targetUrl.toString();
    } catch (e) {
      const clean = (base || 'https://playmaker.best/').split(/[?#]/)[0];
      const resolvedGameId = resolveCampaignGameId(clean);
      const resolvedPuzzleNum = resolvePuzzleNum(clean);
      const finalBase =
        resolvedGameId && resolvedPuzzleNum > 0
          ? buildGameBase(clean, resolvedGameId, `_p${resolvedPuzzleNum}`)
          : clean;
      const parts = [];
      if (/[?&]mode=pass-and-play(?:&|$)/i.test(String(base || ''))) {
        parts.push('mode=pass-and-play');
      }
      if (source) {
        parts.push(`utm_source=${encodeURIComponent(source)}`, 'utm_medium=social_share');
        if (resolvedGameId) parts.push(`utm_campaign=${encodeURIComponent(resolvedGameId)}`);
      }
      const query = parts.length ? `${finalBase}?${parts.join('&')}` : finalBase;
      return encodedChallenge ? `${query}#c=${encodeURIComponent(encodedChallenge)}` : query;
    }
  }

  function _buildChallengePayloadFromOpts(opts) {
    if (!opts || opts.includeChallenge === false || opts.passAndPlay) return null;
    if (opts.challengePayload && typeof opts.challengePayload === 'object') {
      return opts.challengePayload;
    }
    const score = opts.score;
    const maxScore = opts.maxScore ?? 10;
    if (score == null || !Number.isInteger(Number(maxScore)) || Number(maxScore) < 1) {
      return null;
    }
    const won = !!opts.won;
    const outcome = opts.outcome || (won ? 'win' : opts.isPartial ? 'partial' : 'loss');
    const lives = opts.lives ?? 0;
    const name = opts.challengerName ?? getChallengeName();
    const payload = { score, maxScore, lives, outcome, name };
    const meta = getActiveGameMetadata();
    const resolvedGameId =
      opts.gameId || (meta.gameId && meta.gameId !== 'lobby' ? meta.gameId : '');
    const resolvedPuzzleNum =
      opts.puzzleNum != null &&
      Number.isInteger(Number(opts.puzzleNum)) &&
      Number(opts.puzzleNum) > 0
        ? Number(opts.puzzleNum)
        : Number.isInteger(meta.puzzleNum) && meta.puzzleNum > 0
          ? meta.puzzleNum
          : 0;
    if (resolvedGameId) payload.gameId = resolvedGameId;
    if (resolvedPuzzleNum > 0) payload.puzzleNum = resolvedPuzzleNum;
    if (opts.rarityScore != null && Number.isFinite(Number(opts.rarityScore))) {
      payload.rarityScore = Math.round(Number(opts.rarityScore));
    }
    if (
      opts.solveTimeSec != null &&
      Number.isFinite(Number(opts.solveTimeSec)) &&
      Number(opts.solveTimeSec) > 0
    ) {
      payload.solveTimeSec = Math.round(Number(opts.solveTimeSec));
    }
    return payload;
  }

  function _trackShareEvent(method, shareChannel, shareUrl, gameId, opts, extraFields) {
    const shareSurface = opts?.shareSurface || opts?.share_surface;
    trackEvent('share', {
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
      ...(shareSurface && { share_surface: shareSurface }),
      ...extractRarityEventFields(opts),
      ...extraFields,
    });
  }

  function _sanitizeShareName(raw, fallback) {
    const cleaned = String(raw == null ? '' : raw)
      .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
      .replace(/<[^>]*>/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/[<>"'`\u0000-\u001F\u007F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 16)
      .trim();
    return cleaned || fallback;
  }

  function _resolveRawShareUrl(opts) {
    let raw = opts?.url;
    if (!opts?.passAndPlay) return raw;
    if (!raw && typeof window !== 'undefined' && window.location) {
      const { hostname: host, pathname: path, search = '', href } = window.location;
      raw =
        host === 'playmaker.best' || host === 'www.playmaker.best' || !path || path === '/'
          ? href
          : 'https://playmaker.best' + (path.startsWith('/') ? path : '/' + path) + (search || '');
    }
    if (!raw) raw = 'https://playmaker.best/';
    try {
      const parsed = new URL(raw, 'https://playmaker.best');
      parsed.searchParams.set('mode', 'pass-and-play');
      if (opts.passAndPlay.packSlug && !parsed.searchParams.get('league')) {
        parsed.searchParams.set('league', String(opts.passAndPlay.packSlug).trim().toLowerCase());
      }
      return parsed.toString();
    } catch (_) {
      return raw.includes('mode=pass-and-play')
        ? raw
        : `${raw}${raw.includes('?') ? '&' : '?'}mode=pass-and-play`;
    }
  }

  function buildShareText(opts, source) {
    opts = opts || runtimeState.lastEndGameOpts || {};
    const meta = getActiveGameMetadata();
    const gameId = opts.gameId || meta.gameId;
    const puzzleNum = opts.puzzleNum ?? meta.puzzleNum;
    const score = opts.score ?? 0;
    const maxScore = opts.maxScore ?? 10;
    const won = !!opts.won;
    const outcome = opts.outcome || (won ? 'win' : opts.isPartial ? 'partial' : 'loss');
    const isPartial = outcome === 'partial';
    const lives = opts.lives ?? 0;
    const shareSource = source || opts.shareSource || opts.source || 'share';
    const challengePayload = _buildChallengePayloadFromOpts(opts);
    const url = buildShareUrl(
      _resolveRawShareUrl(opts),
      shareSource,
      gameId,
      puzzleNum,
      challengePayload
    );
    const isEs = isSpanishLocale();

    const regEntry = GAMES_REGISTRY.find((g) => g.id === gameId);
    const fallbackGameName =
      opts.gameName ||
      (regEntry
        ? _tKey(regEntry.nameKey, regEntry.defaultName, regEntry.defaultName, isEs ? 'es' : 'en')
        : isEs
          ? 'Trivia de Fútbol'
          : 'Daily Football Quiz');

    if (opts.passAndPlay && typeof opts.passAndPlay === 'object') {
      const pnp = opts.passAndPlay;
      const p1Name = _sanitizeShareName(pnp.p1?.name, isEs ? 'Jugador 1' : 'Player 1');
      const p2Name = _sanitizeShareName(pnp.p2?.name, isEs ? 'Jugador 2' : 'Player 2');
      const p1Score = Number(pnp.p1?.score) || 0;
      const p2Score = Number(pnp.p2?.score) || 0;
      const p1Lives = Number(pnp.p1?.lives) || 0;
      const p2Lives = Number(pnp.p2?.lives) || 0;
      const p1MaxLives = Number(pnp.p1?.maxLives) || Number(pnp.livesPerPlayer) || 5;
      const p2MaxLives = Number(pnp.p2?.maxLives) || Number(pnp.livesPerPlayer) || 5;
      const isDraw = typeof pnp.isDraw === 'boolean' ? pnp.isDraw : p1Score === p2Score;
      const winnerIndex =
        typeof pnp.winnerIndex === 'number'
          ? pnp.winnerIndex
          : isDraw
            ? -1
            : p1Score > p2Score
              ? 0
              : 1;
      const winnerName = winnerIndex === 0 ? p1Name : winnerIndex === 1 ? p2Name : '';
      const puzzleSuffix =
        Number.isInteger(Number(puzzleNum)) && Number(puzzleNum) > 0 ? ` #${puzzleNum}` : '';
      const titleLine = isEs
        ? `⚽ Playmaker Pasar y Jugar: ${fallbackGameName}${puzzleSuffix}`
        : `⚽ Playmaker Pass & Play: ${fallbackGameName}${puzzleSuffix}`;
      const puzzleLine = pnp.puzzleLabel ? `🎯 ${pnp.puzzleLabel}` : '';
      const shotClockSeconds = Number(pnp.shotClockSeconds) || 0;
      const shotClockLine =
        shotClockSeconds > 0
          ? isEs
            ? `⏱️ Reloj de turno: ${shotClockSeconds}s`
            : `⏱️ Shot clock: ${shotClockSeconds}s`
          : '';
      const outcomeLine = isDraw
        ? isEs
          ? '🤝 ¡Empate en duelo local 2J!'
          : "🤝 It's a draw in 2P Pass & Play!"
        : isEs
          ? `🏆 ¡Gana ${winnerName}!`
          : `🏆 ${winnerName} wins!`;
      const tiebreakerLine =
        !isDraw && pnp.tiebreaker === 'lives'
          ? isEs
            ? '⚖️ Desempate: Más vidas restantes'
            : '⚖️ Tie-breaker: More lives left'
          : !isDraw && pnp.tiebreaker === 'hints'
            ? isEs
              ? '⚖️ Desempate: Menos pistas usadas'
              : '⚖️ Tie-breaker: Fewer hints used'
            : '';
      const p1Line = `🟣 ${p1Name}: ${p1Score} (❤️ ${p1Lives}/${p1MaxLives})`;
      const p2Line = `🟢 ${p2Name}: ${p2Score} (❤️ ${p2Lives}/${p2MaxLives})`;
      const s = pnp.series && typeof pnp.series === 'object' ? pnp.series : null;
      const sP1 = Number(s?.p1Wins) || 0;
      const sP2 = Number(s?.p2Wins) || 0;
      const sDraws = Number(s?.draws) || 0;
      const seriesLine =
        sP1 + sP2 + sDraws > 0
          ? isEs
            ? `📊 Serie: ${p1Name} ${sP1}–${sP2} ${p2Name}${sDraws > 0 ? ` (${sDraws}E)` : ''}`
            : `📊 Series: ${p1Name} ${sP1}–${sP2} ${p2Name}${sDraws > 0 ? ` (${sDraws}D)` : ''}`
          : '';
      const inviteLine = isEs
        ? '¿Os atrevéis a jugar un duelo 2J en el mismo dispositivo?'
        : 'Play a 2-player local match on one device:';
      return [
        titleLine,
        puzzleLine,
        shotClockLine,
        outcomeLine,
        tiebreakerLine,
        p1Line,
        p2Line,
        seriesLine,
        inviteLine,
        `🔗 ${url}`,
      ]
        .filter(Boolean)
        .join('\n');
    }

    let resolvedSharePath = '';
    if (opts.url) {
      try {
        resolvedSharePath = new URL(opts.url, 'https://playmaker.best').pathname;
      } catch (_) {
        resolvedSharePath = String(opts.url).split(/[?#]/)[0];
      }
    } else if (typeof window !== 'undefined') {
      resolvedSharePath = window.location?.pathname || '';
    }
    const isArchiveRoute = /_(?:p|d)\d+\.html$/i.test(resolvedSharePath);
    const rawActiveLeague = typeof window !== 'undefined' ? window.FootyLeagueMode?.active : null;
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
        const isSurrender = !won && (opts.outcomeReason === 'give_up' || lives > 0);
        statusLine = won
          ? (isEs
              ? `✨ ¡CONECTADO EN ${score} PISTA${score > 1 ? 'S' : ''}!`
              : `✨ CONNECTED IN ${score} REVEAL${score > 1 ? 'S' : ''}!`) + livesTag
          : isSurrender
            ? (isEs ? '🏳️ Rendición' : '🏳️ Gave up') + livesTag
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
          (typeof DAILY_ANYONEBUT_GAME !== 'undefined' ? DAILY_ANYONEBUT_GAME.excluded_player : '');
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
          (typeof DAILY_LINEMUP_GAME !== 'undefined'
            ? `${DAILY_LINEMUP_GAME.clash_name} (${DAILY_LINEMUP_GAME.season})`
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

    const timeStr = formatSolveTime(opts.solveTimeSec);
    if (timeStr && statusLine) {
      statusLine = `${statusLine} · ⏱ ${timeStr}`;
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
    if (
      navigator.maxTouchPoints > 0 ||
      /Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(
        navigator.userAgent || ''
      )
    ) {
      return true;
    }
    try {
      return Boolean(
        typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)')?.matches
      );
    } catch (_) {}
    return false;
  }

  function _buildShareUrlForOpts(opts, shareSource, gameId, puzzleNum) {
    return buildShareUrl(
      _resolveRawShareUrl(opts),
      shareSource,
      gameId,
      puzzleNum,
      _buildChallengePayloadFromOpts(opts)
    );
  }

  let _copyBtnRevertTimer = null;

  function _triggerCopyBtnConfirmation() {
    const copyBtn = $id('modal-copy-btn');
    if (!copyBtn) return;
    const isEs = isSpanishLocale();
    const copiedLabel = _tKey(
      'copied_btn',
      isEs ? 'COPIADO ✓' : 'COPIED ✓',
      {},
      isEs ? 'es' : 'en'
    );
    if (!copyBtn.classList?.contains?.('is-copied')) {
      copyBtn._faDefaultHtml = copyBtn.innerHTML;
    }
    copyBtn.classList?.add?.('is-copied');
    copyBtn.setAttribute?.('data-copied', 'true');
    copyBtn.innerHTML =
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>' +
      ` <span>${copiedLabel}</span>`;
    if (_copyBtnRevertTimer) {
      clearTimeout(_copyBtnRevertTimer);
      _copyBtnRevertTimer = null;
    }
    _copyBtnRevertTimer = setTimeout(() => {
      _copyBtnRevertTimer = null;
      const btn = $id('modal-copy-btn');
      if (!btn) return;
      btn.classList?.remove?.('is-copied');
      btn.removeAttribute?.('data-copied');
      if (typeof btn._faDefaultHtml === 'string') {
        btn.innerHTML = btn._faDefaultHtml;
      }
    }, 2000);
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
            _triggerCopyBtnConfirmation();
            playSfx('shareCopy');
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
    const resolvedPuzzleNum = opts.puzzleNum ?? meta.puzzleNum;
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
            const isEs = isSpanishLocale();
            toast(
              _tKey(
                'share_success_toast',
                isEs ? '¡Resultado compartido!' : 'Result shared!',
                {},
                isEs ? 'es' : 'en'
              ),
              'success'
            );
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

  const _lastSocialTime = {};
  function _openSocialShare(opts, source, urlBase, toastKey, enToast, esToast) {
    const now = Date.now();
    if (now - (_lastSocialTime[source] || 0) < 600) return;
    _lastSocialTime[source] = now;

    opts = opts || runtimeState.lastEndGameOpts || {};
    const meta = getActiveGameMetadata();
    const resolvedGameId = opts.gameId || meta.gameId;
    const resolvedPuzzleNum = opts.puzzleNum ?? meta.puzzleNum;
    const text = buildShareText(opts, source);
    const shareUrl = _buildShareUrlForOpts(opts, source, resolvedGameId, resolvedPuzzleNum);
    _trackShareEvent(source, source, shareUrl, resolvedGameId, opts);
    window.open(urlBase + encodeURIComponent(text), '_blank', 'noopener,noreferrer');
    const isEs = isSpanishLocale();
    toast(_tKey(toastKey, isEs ? esToast : enToast, {}, isEs ? 'es' : 'en'), 'success');
  }

  /**
   * Opens WhatsApp with pre-filled share card text.
   */
  function shareWhatsApp(opts) {
    _openSocialShare(
      opts,
      'whatsapp',
      'https://api.whatsapp.com/send?text=',
      'whatsapp_opened_toast',
      'Opening WhatsApp…',
      'Abriendo WhatsApp…'
    );
  }

  /**
   * Opens X (Twitter) intent composer with pre-filled share card text.
   */
  function shareX(opts) {
    _openSocialShare(
      opts,
      'x_twitter',
      'https://x.com/intent/tweet?text=',
      'x_opened_toast',
      'Opening X…',
      'Abriendo X…'
    );
  }

  let _scorecardModPromise = null;
  function _loadScorecardImage() {
    if (typeof globalThis !== 'undefined' && globalThis.FootyScorecardImage) {
      return Promise.resolve(globalThis.FootyScorecardImage);
    }
    return (_scorecardModPromise ??= import('./scorecard-image.js').catch((err) => {
      _scorecardModPromise = null;
      throw err;
    }));
  }

  function _resolveImageGameName(resolvedGameId, explicitName, lang) {
    if (explicitName) return explicitName;
    const reg = GAMES_REGISTRY.find((g) => g.id === resolvedGameId);
    return reg
      ? _tKey(reg.nameKey, reg.defaultName, reg.defaultName, lang)
      : lang === 'es'
        ? 'Trivia de Fútbol'
        : 'Daily Football Quiz';
  }

  function _resolveImageLeagueName(resolvedGameId, explicitLeagueName) {
    if (explicitLeagueName) return String(explicitLeagueName).trim();
    const active = typeof window !== 'undefined' ? window.FootyLeagueMode?.active : null;
    const path = typeof window !== 'undefined' ? window.location?.pathname || '' : '';
    return active?.slug &&
      active?.leagueName &&
      !/_(?:p|d)\d+\.html$/i.test(path) &&
      (!active.gameId || !resolvedGameId || active.gameId === resolvedGameId)
      ? String(active.leagueName).trim()
      : '';
  }

  function _finalizeImageExport(result, lang, trackFn) {
    const isEs = lang === 'es';
    if (result.method === 'web_share_image' || result.method === 'cancelled') {
      trackFn(result.method === 'cancelled' ? 'native_share_cancelled' : result.method);
    } else if (result.downloaded === false) {
      toast(_tKey('img_err', isEs ? 'Error PNG.' : 'PNG error.', {}, lang), 'error');
      trackFn('image_download_failed', { outcome_reason: 'download_unavailable' });
    } else {
      toast(_tKey('img_ok', isEs ? '¡PNG listo!' : 'PNG saved!', {}, lang), 'success');
      trackFn('image_download');
    }
    return result;
  }

  function _handleImageExportError(err, lang, trackFn) {
    const isEs = lang === 'es';
    const outcome_reason =
      String(err?.name || 'unknown_error')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 48) || 'unknown_error';
    toast(_tKey('img_err', isEs ? 'Error PNG.' : 'PNG error.', {}, lang), 'error');
    trackFn('image_error', { outcome_reason });
    return { method: 'error', error: err };
  }

  function _resolveRenderer(opts) {
    return typeof opts.loadRenderer === 'function' ? opts.loadRenderer() : _loadScorecardImage();
  }

  function _buildScorecardSpecCtx(opts, meta, resolvedGameId, resolvedPuzzleNum, lang) {
    const shareSource = opts.source || opts.shareSource || 'image';
    const shareUrl = _buildShareUrlForOpts(opts, shareSource, resolvedGameId, resolvedPuzzleNum);
    const score = opts.score ?? 0;
    const maxScore = opts.maxScore ?? 10;
    const won = !!opts.won;
    const outcome = opts.outcome || (won ? 'win' : opts.isPartial ? 'partial' : 'loss');
    return {
      opts,
      meta,
      resolvedGameId,
      resolvedPuzzleNum,
      lang,
      shareUrl,
      shareText: buildShareText(opts, shareSource),
      displayPrefs: opts.displayPrefs || getDisplayPrefs(),
      resolveGameName: _resolveImageGameName,
      resolveLeagueName: _resolveImageLeagueName,
      challengeApi: typeof window !== 'undefined' ? window.FootyUI?._challengeApi : null,
      defaultPlayerName: getChallengeName(),
      emojiGrid: opts.customEmojiGrid
        ? remapEmojiGrid(opts.customEmojiGrid)
        : buildEmojiGrid(score, maxScore, won, outcome === 'partial'),
      rarityTier: opts.rarityTier || (opts.rarityTierKey ? _tKey(opts.rarityTierKey, '') : ''),
    };
  }

  /**
   * Renders the Canvas 2D PNG scorecard for inline preview and returns dataUrl plus
   * explicit Save PNG (download) and Share Image (Web Share / download fallback) helpers.
   */
  async function renderScorecardPreview(opts) {
    opts = opts || runtimeState.lastEndGameOpts || {};
    const meta = getActiveGameMetadata();
    const resolvedGameId = opts.gameId || meta.gameId || 'playmaker';
    const resolvedPuzzleNum = opts.puzzleNum ?? meta.puzzleNum;
    const lang = isSpanishLocale() ? 'es' : 'en';
    const renderer = await _resolveRenderer(opts);
    const ctx = _buildScorecardSpecCtx(opts, meta, resolvedGameId, resolvedPuzzleNum, lang);
    const track = (m, extra) =>
      _trackShareEvent(m, 'image', ctx.shareUrl, resolvedGameId, opts, extra);
    return renderer.createScorecardPreview(ctx, {
      onExport: (res) => _finalizeImageExport(res, lang, track),
      onError: (err) => _handleImageExportError(err, lang, track),
    });
  }

  /**
   * Lazily loads the Canvas 2D PNG generator, renders a 1080x1080 scorecard PNG,
   * and shares it via navigator.share({ files }) or falls back to a PNG download.
   */
  async function shareImage(opts) {
    opts = opts || runtimeState.lastEndGameOpts || {};
    const meta = getActiveGameMetadata();
    const resolvedGameId = opts.gameId || meta.gameId || 'playmaker';
    const resolvedPuzzleNum = opts.puzzleNum ?? meta.puzzleNum;
    const lang = isSpanishLocale() ? 'es' : 'en';
    const ctx = _buildScorecardSpecCtx(opts, meta, resolvedGameId, resolvedPuzzleNum, lang);
    const track = (m, extra) =>
      _trackShareEvent(m, 'image', ctx.shareUrl, resolvedGameId, opts, extra);

    try {
      const renderer = await _resolveRenderer(opts);
      const result = await renderer.buildScorecardRenderSpec(ctx).renderAndShare();
      return _finalizeImageExport(result, lang, track);
    } catch (err) {
      return _handleImageExportError(err, lang, track);
    }
  }

  /**
   * Lazily loads scorecard-image.js, renders a 1080x1080 Open Challenge leaderboard PNG,
   * exports it via Web Share or PNG download, and tracks `open_challenge_shared`.
   */
  async function shareOpenChallengeImage(opts = {}) {
    const challengeApi = typeof window !== 'undefined' ? window.FootyUI?._challengeApi : null;
    const meta = getActiveGameMetadata();
    const challenge = opts.challenge || runtimeState.activeOpenChallenge || {};
    const resolvedGameId = opts.gameId || challenge.gameId || meta.gameId || 'playmaker';
    const resolvedPuzzleNum = opts.puzzleNum ?? challenge.puzzleNum ?? meta.puzzleNum;
    const shareSurface = opts.shareSurface || 'oc_dashboard';
    const lang = opts.lang ? (opts.lang === 'es' ? 'es' : 'en') : isSpanishLocale() ? 'es' : 'en';
    const shareUrl =
      opts.shareUrl ||
      challengeApi?.buildOpenChallengeUrl?.(challenge.id, challenge) ||
      _buildShareUrlForOpts(
        { gameId: resolvedGameId, puzzleNum: resolvedPuzzleNum },
        'image',
        resolvedGameId,
        resolvedPuzzleNum
      );
    const trackOc = (method, extra = {}) => {
      const chId = challenge.id || '';
      trackEvent('open_challenge_shared', {
        gameId: resolvedGameId,
        puzzleNum: resolvedPuzzleNum,
        challenge_id: chId,
        method,
        share_channel: 'image',
        share_surface: shareSurface,
        shareUrl,
        extraDetails: `challenge_id: ${chId} | share_channel: image | share_surface: ${shareSurface}`,
        ...extra,
      });
    };

    try {
      const renderer = await _resolveRenderer(opts);
      const result = await renderer.executeOpenChallengeImageShare({
        opts,
        challenge,
        resolvedGameId,
        resolvedPuzzleNum,
        lang,
        gameName: _resolveImageGameName(resolvedGameId, opts.gameName, lang),
        leagueName: _resolveImageLeagueName(
          resolvedGameId,
          opts.leagueName || challenge.leagueName
        ),
        shareUrl,
        challengeApi,
        displayPrefs: opts.displayPrefs || getDisplayPrefs(),
      });
      return _finalizeImageExport(result, lang, trackOc);
    } catch (err) {
      return _handleImageExportError(err, lang, trackOc);
    }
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
      const mk = (tag, id) => Object.assign($el(tag), { id, className: id });
      box = mk('div', 'fa-manual-copy-box');
      labelEl = mk('label', 'fa-manual-copy-label');
      labelEl.setAttribute?.('for', 'fa-manual-copy-textarea');
      textarea = Object.assign(mk('textarea', 'fa-manual-copy-textarea'), { readOnly: true });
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
    const ta = Object.assign($el('textarea'), { value: text });
    Object.assign(ta.style, { position: 'fixed', opacity: '0' });
    document.body.appendChild(ta);
    try {
      ta.select();
      copied = Boolean(document.execCommand('copy'));
    } catch (_) {
      copied = false;
    } finally {
      try {
        (ta.parentNode || document.body)?.removeChild?.(ta);
      } catch (_) {}
    }

    if (copied) {
      _triggerCopyBtnConfirmation();
      playSfx('shareCopy');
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

  const ICON_CANCEL = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m3 7-6 6m0-6 6 6';
  const _VAR_ICON_CHECK_CIRCLE = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m-3 10 2 2 4-4';
  const ICON_FLAG = 'M4 22V4l8-1 8 2v11l-8-2-8 1';
  const ICON_LIVE_TV = 'M3 7h18v14H3zm14-5-5 5-5-5';

  const ephemeralVarToken =
    (typeof crypto !== 'undefined' && crypto.randomUUID?.()) ||
    (Math.random().toString(16).slice(2) + Date.now().toString(16)).slice(0, 32);

  function refreshAllWrongGuessVarButtons() {
    activeWrongGuessesInstances.forEach((inst) => inst?.refreshVarButtons?.());
  }

  function resolveLivesCtrl(opts) {
    return opts?.livesCtrl || runtimeState.activeLivesController || null;
  }

  function isMatchOver(opts, lc) {
    const flag = opts?.isGameOver;
    if (typeof flag === 'function' ? flag() : Boolean(flag)) return true;
    return Boolean((lc || resolveLivesCtrl(opts))?.isGameOver?.());
  }

  function resolvePendingDeadIfIdle(lc) {
    if (!lc || typeof lc.hasPendingDead !== 'function' || !lc.hasPendingDead()) return false;
    if (
      typeof document !== 'undefined' &&
      (document.querySelector?.('.fa-var-modal-backdrop') ||
        document.querySelector?.('.fa-feedback-backdrop[data-var-defer="true"]'))
    ) {
      return false;
    }
    return Boolean(lc.confirmDead?.());
  }

  function registerWrongGuessVarAppeal(opts) {
    if (!opts?.guess) return;
    const hasPid = opts.player_id != null && String(opts.player_id).trim() !== '';
    const target = hasPid ? { Name: opts.guess, player_id: opts.player_id } : opts.guess;
    activeWrongGuessesInstances.forEach((inst) => inst?.setVarAppeal?.(target, opts));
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
    document.querySelectorAll('.fa-feedback-backdrop').forEach((el) => {
      FootyDialog.close(el);
      el.remove();
    });

    const meta = getActiveGameMetadata();
    const gameId = opts.gameId || meta.gameId;
    const checkKey = buildVarCheckKey(opts);
    const alreadyChecked = Boolean(checkKey && varState.checkedPlayers.has(checkKey));
    const hasToken = varState.tokens > 0 && varState.successfulUses < varState.maxSuccess;
    const lc = resolveLivesCtrl(opts);
    const isVarEligibleGuess =
      !isMatchOver(opts, lc) &&
      !isPassAndPlayActive() &&
      !opts.isCorrect &&
      opts.canVar !== false &&
      isVarSupportedGame(gameId) &&
      Boolean(opts.guess);
    const canShowVar = isVarEligibleGuess && !alreadyChecked && hasToken;

    const isFinalLifeVarPrompt = Boolean(canShowVar && lc?.hasPendingDead?.());

    // Dispatch bottom toast for high visibility across mobile & desktop viewports
    // Suppress toast's own announcement so showFeedback speaks exactly once (with optional VAR note)
    const toastMsg = opts.title
      ? `${opts.title} ${opts.message ? '— ' + opts.message : ''}`
      : opts.message || (opts.isCorrect ? 'Correct!' : 'Incorrect!');
    toast(toastMsg, opts.isCorrect ? 'success' : 'error', { silentAnnounce: true });

    let announceMsg = toastMsg;
    if (canShowVar) {
      const varNote = isFinalLifeVarPrompt
        ? _tKey(
            'a11y_var_final',
            isSpanishLocale()
              ? 'Última vida. Revisar VAR o Terminar partido.'
              : 'Final life. Check VAR or End Match.'
          )
        : _tKey(
            'a11y_var_available',
            isSpanishLocale()
              ? 'Botón de apelación al VAR disponible.'
              : 'VAR appeal button available.'
          );
      announceMsg = /[.!?]$/.test(toastMsg.trim())
        ? `${toastMsg.trim()} ${varNote}`
        : `${toastMsg.trim()}. ${varNote}`;
    }
    FootyAnnouncer.announce(announceMsg, 'polite');

    const varAppealOpts =
      lc && !opts.livesCtrl
        ? Object.assign({}, opts, { gameId, livesCtrl: lc })
        : Object.assign({}, opts, { gameId });

    if (isVarEligibleGuess) {
      registerWrongGuessVarAppeal(varAppealOpts);
    }

    if (!canShowVar) {
      resolvePendingDeadIfIdle(lc);
    }

    const backdrop = $el('div');
    backdrop.className = isFinalLifeVarPrompt
      ? 'fa-feedback-backdrop fa-feedback-backdrop--modal'
      : 'fa-feedback-backdrop';
    if (isFinalLifeVarPrompt) {
      backdrop.setAttribute?.('data-var-defer', 'true');
    }

    const card = $el('div');
    card.className = `fa-feedback-card fa-feedback-card--${opts.isCorrect ? 'correct' : 'error'}`;

    const canShowReportIssue = !opts.isCorrect && !canShowVar;
    const reportIssueLabel = _tKey(
      'feedback_report_issue_link',
      isSpanishLocale() ? 'Reportar problema' : 'Report Issue'
    );
    const endMatchLabel = _tKey(
      'var_end_btn',
      isSpanishLocale() ? 'Terminar partido' : 'End Match'
    );

    card.innerHTML =
      `${faIconSvg(opts.isCorrect ? _VAR_ICON_CHECK_CIRCLE : ICON_CANCEL, 32, 'shrink-0 fa-feedback-ico')}` +
      `<div class="fa-feedback-body"><h4 id="fa-feedback-title" class="font-headline text-lg uppercase italic tracking-wide fa-feedback-title"></h4>` +
      `<p class="text-xs font-semibold fa-feedback-msg"></p>` +
      (canShowVar
        ? `<div class="fa-feedback-actions"><button id="fa-feedback-var-btn" class="fa-var-btn" type="button">${faIconSvg(ICON_LIVE_TV, 15)}<span>${_tKey('var_check_btn', 'Check VAR')}</span><span class="fa-var-badge">${_tKey('var_left_badge', '1 left', { count: 1 })}</span></button>` +
          (isFinalLifeVarPrompt
            ? `<button id="fa-feedback-end-btn" class="fa-feedback-end-btn" type="button">${endMatchLabel}</button>`
            : '') +
          `</div>`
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

    if (isFinalLifeVarPrompt) {
      let promptClosed = false;
      const closeFinalLifePrompt = ({ openVar = false } = {}) => {
        if (promptClosed) return;
        promptClosed = true;
        FootyDialog.close(backdrop);
        if (backdrop.parentNode) backdrop.remove();
        refreshAllWrongGuessVarButtons();
        if (openVar) {
          startVarReview(varAppealOpts);
        } else {
          resolvePendingDeadIfIdle(lc);
        }
      };

      const varBtn = card.querySelector('#fa-feedback-var-btn');
      varBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        closeFinalLifePrompt({ openVar: true });
      });

      const endBtn = card.querySelector('#fa-feedback-end-btn');
      endBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        closeFinalLifePrompt({ openVar: false });
      });

      FootyDialog.open(backdrop, {
        initialFocus: '#fa-feedback-var-btn',
        labelledBy: 'fa-feedback-title',
        dismissible: true,
        onRequestClose: () => closeFinalLifePrompt({ openVar: false }),
      });
      return;
    }

    let dismissTimer = null;
    let varReviewOpened = false;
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
        if (!varReviewOpened) {
          resolvePendingDeadIfIdle(lc);
        }
      }, 250);
    }

    dismissTimer = setTimeout(dismiss, dismissDelay);

    const bindAction = (sel, fn) => {
      const btn = card.querySelector(sel);
      btn?.addEventListener('click', (e) => {
        e.stopPropagation();
        clearTimeout(dismissTimer);
        backdrop.remove();
        fn(btn);
      });
    };
    if (canShowVar) {
      bindAction('#fa-feedback-var-btn', () => {
        varReviewOpened = true;
        startVarReview(varAppealOpts);
      });
    } else if (canShowReportIssue) {
      bindAction('#fa-feedback-report-btn', (triggerEl) =>
        window.FootyUI?.openFeedback?.({
          category: 'Wrong / Missing Answer',
          guess: opts.guess || '',
          gameId,
          triggerEl,
        })
      );
    }
  }

  /**
   * Triggers the full VAR Review Modal and dispatches Groq Llama 3.3 verification via Google Apps Script.
   * @param {object} opts
   */
  function startVarReview(opts) {
    const lc = resolveLivesCtrl(opts);
    if (isMatchOver(opts, lc)) {
      refreshAllWrongGuessVarButtons();
      return;
    }

    const meta = getActiveGameMetadata();
    const gameId = opts.gameId || meta.gameId;
    const puzzleNum = opts.puzzleNum ?? meta.puzzleNum;
    const puzzleId = opts.puzzleId ?? opts.contentPuzzleId ?? meta.puzzleId ?? puzzleNum;
    const checkKey = buildVarCheckKey(opts);

    if (!opts.guess || !checkKey) {
      resolvePendingDeadIfIdle(lc);
      return;
    }

    if (varState.checkedPlayers.has(checkKey)) {
      toast(
        _tKey('var_already_reviewed', `"${opts.guess}" was already reviewed by VAR!`, {
          guess: opts.guess,
        }),
        'info'
      );
      resolvePendingDeadIfIdle(lc);
      return;
    }

    if (varState.tokens <= 0 || varState.successfulUses >= varState.maxSuccess) {
      toast(_tKey('var_no_checks_left', ''), 'error');
      resolvePendingDeadIfIdle(lc);
      return;
    }

    // Consume token while review is in flight
    varState.tokens = 0;
    // Mark this entity/step as reviewed for this match
    varState.checkedPlayers.add(checkKey);
    refreshAllWrongGuessVarButtons();

    // Build Loading Modal DOM
    const modalBackdrop = $el('div');
    modalBackdrop.className = 'fa-var-modal-backdrop';

    const modalCard = $el('div');
    modalCard.className = 'fa-var-modal-card';
    const varT = uiT;

    modalCard.innerHTML =
      `<div class="fa-var-head">` +
      `<div class="fa-var-brand">${faIconSvg(ICON_LIVE_TV, 20, 'fa-var-brand-ico')}` +
      `<span class="fa-var-brand-lbl">${varT('var_official_review', '')}</span></div>` +
      `<span class="fa-var-badge" id="var-modal-badge">${varT('var_in_review_badge', '')}</span></div>` +
      `<div class="fa-var-title-wrap"><h3 class="fa-var-title" id="var-modal-title">${varT('var_check_in_progress', '')}</h3>` +
      `<p class="fa-var-sub">${varT('var_appealing', '')} <strong id="var-appeal-guess" class="fa-var-guess"></strong></p></div>` +
      `<div class="fa-var-monitor" id="var-monitor"><div class="fa-var-scanlines"></div><div class="fa-var-rec-badge"><span class="fa-var-rec-dot"></span><span>${varT('var_room_live', '')}</span></div>` +
      `<img class="fa-var-gif" id="var-gif-img" src="" alt="${varT('var_replay_alt', '')}" style="display:none;" />` +
      `<div id="var-gif-spinner" class="fa-var-spinner">${faIconSvg(ICON_ROTATE_RIGHT, 28, 'animate-spin fa-var-spinner-ico')}` +
      `<span class="fa-var-spinner-lbl">${varT('var_loading_replay', '')}</span></div></div>` +
      `<div class="fa-var-pulse-bar" id="var-pulse-bar"><div class="fa-var-pulse-bar-fill"></div></div>` +
      `<div id="var-status-box" class="fa-var-status"><p id="var-status-text" class="fa-var-status-text">${varT('var_status_connecting', '')}</p></div>` +
      `<div id="var-action-container" class="fa-var-actions" style="display:none;"><button id="var-dismiss-btn" class="fa-var-dismiss-btn" type="button">${varT('var_continue_match', '')}</button></div>`;

    const appealGuessEl = modalCard.querySelector('#var-appeal-guess');
    if (appealGuessEl) appealGuessEl.textContent = String(opts.guess);

    modalBackdrop.appendChild(modalCard);
    document.body.appendChild(modalBackdrop);

    let varModalClosed = false;
    let retryingVar = false;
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
      setTimeout(() => {
        modalBackdrop.remove();
        if (!retryingVar) {
          resolvePendingDeadIfIdle(lc);
        }
      }, 200);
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
    const cleanStr = (v) => (v != null ? String(v).trim() : '');
    const cleanArr = (a) => (Array.isArray(a) ? a.map(cleanStr).filter(Boolean) : []);
    if (opts.step_number != null && opts.step_number !== '') {
      payload.step_number = parseInt(opts.step_number, 10) || 0;
    }
    const pid = cleanStr(opts.player_id);
    if (pid) payload.player_id = pid;
    const pls = cleanArr(opts.players);
    if (pls.length) payload.players = pls;
    if (opts.revealedCount != null && opts.revealedCount !== '') {
      const n = parseInt(opts.revealedCount, 10);
      if (n > 0) payload.revealedCount = n;
    }
    const clbs = cleanArr(opts.clubs);
    if (clbs.length) payload.clubs = clbs;
    const dest = cleanStr(opts.destination_club);
    if (dest) payload.destination_club = dest;
    const yr = cleanStr(opts.transfer_year);
    if (yr) payload.transfer_year = yr;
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
          if (!data || typeof data !== 'object') throw 0;
        } catch (jsonErr) {
          console.warn('VAR:', text);
          return renderDecision(
            {
              accepted: false,
              isError: true,
              reason: varT('var_invalid_response', 'VAR error.'),
            },
            'error: invalid_json'
          );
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

      const renderVarBox = (variant, icon, heading, reason, note) => {
        if (!statusTextEl) return;
        statusTextEl.textContent = '';
        const mk = (tag, cls, txt) => {
          const el = $el(tag);
          if (cls) el.className = cls;
          if (txt !== undefined) el.textContent = txt;
          return el;
        };
        const box = mk('div', `fa-var-box fa-var-box--${variant}`);
        if (icon) {
          const row = mk('div', 'fa-var-box-row');
          row.innerHTML = faIconSvg(icon, 16, 'shrink-0 fa-var-box-ico');
          row.appendChild(mk('span', 'fa-var-box-hd', heading));
          box.appendChild(row);
        } else {
          box.appendChild(mk('div', 'fa-var-box-hd fa-var-box-hd--solo', heading));
        }
        box.appendChild(
          mk('p', note ? 'fa-var-box-reason fa-var-box-reason--gap' : 'fa-var-box-reason', reason)
        );
        if (note) {
          box.appendChild(mk('div', 'fa-var-box-note', note));
        }
        statusTextEl.appendChild(box);
      };

      const isTechnicalError = Boolean(result.isError || result.rateLimited === true);
      let clientAccepted = Boolean(result.accepted) && !isTechnicalError;
      let rejectedByClient = false;
      const emitOutcome = () => {
        if (hasTrackedVarDecision) return;
        hasTrackedVarDecision = true;
        const r = result.reason || '';
        const extraDetails =
          overrideExtraDetails ||
          (isTechnicalError
            ? result.rateLimited === true
              ? `error: rate_limited | scope: ${result.rateLimitScope || 'window'} | reason: ${r}`
              : `error: ${r || 'var_error'}`
            : `accepted: ${clientAccepted} | reason: ${r} | stat: ${result.stat || ''}` +
              (rejectedByClient
                ? ` | client_rejected: true | server_accepted: ${result.accepted}`
                : ''));
        if (isTechnicalError) {
          trackEvent('var_error', { ...baseTrack, extraDetails });
        } else {
          trackEvent('var_decision', { ...baseTrack, isCorrect: clientAccepted, extraDetails });
        }
      };
      if (clientAccepted && typeof opts.onVarAccepted === 'function') {
        withEventHold(() => {
          const callbackOutcome = opts.onVarAccepted(result);
          if (callbackOutcome === false) {
            clientAccepted = false;
            rejectedByClient = true;
          }
        }, emitOutcome);
      } else {
        emitOutcome();
      }

      if (clientAccepted) {
        modalCard.classList.add('accepted');
        if (titleEl) {
          titleEl.textContent = varT('var_overruled_title', '');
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
          'ok',
          _VAR_ICON_CHECK_CIRCLE,
          varT('var_appeal_upheld', ''),
          acceptedReason,
          tokenStatusNote
        );

        if (dismissBtn) {
          dismissBtn.textContent = varT('var_continue_match', 'CONTINUE');
          dismissBtn.className = 'fa-var-dismiss-btn fa-var-dismiss-btn--ok';
        }
        FootyAnnouncer.announce(
          varT('a11y_var_accepted', { reason: acceptedReason }, acceptedReason),
          'polite'
        );
      } else if (isTechnicalError) {
        const isRateLimited = result.rateLimited === true;
        const isDailyLimit = isRateLimited && result.rateLimitScope === 'daily';
        modalCard.classList.add('var-error');
        varState.tokens = isDailyLimit ? 0 : 1;
        if (!isDailyLimit) {
          varState.checkedPlayers.delete(checkKey);
        }
        if (badgeEl) {
          badgeEl.textContent = varT(
            'var_left_badge',
            { count: varState.tokens },
            isDailyLimit ? '0' : '1 left'
          );
        }
        if (titleEl) {
          titleEl.textContent = isRateLimited
            ? varT('var_rate_limit_title', 'VAR RATE LIMITED')
            : varT('var_unavailable_title', 'VAR UNAVAILABLE');
        }
        if (monitorEl) {
          monitorEl.innerHTML =
            `<div class="fa-var-scanlines"></div><div class="fa-var-rec-badge fa-var-rec-badge--paused"><span class="fa-var-rec-dot fa-var-rec-dot--paused"></span><span>${varT('var_paused_replay', 'PAUSED • REPLAY')}</span></div>` +
            `<div class="fa-var-paused"><div class="fa-var-paused-ico"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h4v14H6V5zm8 0h4v14h-4V5z"></path></svg></div>` +
            `<span class="fa-var-paused-lbl">${varT('var_signal_interrupted', 'SIGNAL INTERRUPTED')}</span></div>`;
        }
        const errorHeading = isDailyLimit
          ? varT('var_daily_limit_heading', 'DAILY LIMIT REACHED')
          : isRateLimited
            ? varT('var_rate_limit_heading', 'TOO MANY VAR APPEALS')
            : varT('var_technical_error', 'TECHNICAL ERROR — TOKEN RESTORED');
        const errorReason = isDailyLimit
          ? varT('var_rate_limit_daily_reason', '')
          : isRateLimited
            ? varT('var_rate_limit_window_reason', '')
            : result.reason || varT('var_timeout_default', '');
        renderVarBox(
          'err',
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
                retryingVar = true;
                clearRetryCountdown();
                if (!varModalClosed) {
                  varModalClosed = true;
                  FootyDialog.close(modalBackdrop);
                }
                if (lc && !opts.livesCtrl) {
                  opts = Object.assign({}, opts, { livesCtrl: lc });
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
        }
        const rejectedReason = rejectedByClient
          ? varT(
              'var_challenge_failed_default',
              'The VAR ruling could not be verified against puzzle criteria and the on-pitch decision stands.'
            )
          : result.reason || varT('var_challenge_failed_default', '');
        renderVarBox('rej', ICON_CANCEL, varT('var_challenge_failed', ''), rejectedReason, '');
        if (dismissBtn) {
          dismissBtn.textContent = varT('var_close_btn', 'CLOSE');
          dismissBtn.className = 'fa-var-close-btn';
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

  // ── Module: src/footy-ui/js/modal.js ──
  // End-game modal (win / partial / loss) & post-game reopen bar

  function _extractModalRarityFields(opts) {
    if (!opts || !Number.isFinite(opts.rarityScore)) return;
    const tier = opts.rarityTierKey || opts.rarityTier;
    const pick = typeof opts.rarestPick === 'string' ? opts.rarestPick : opts.rarestPick?.name;
    return {
      rarity_score: Math.round(opts.rarityScore),
      ...(tier && { rarity_tier: tier }),
      ...(pick && { rarest_pick: pick }),
    };
  }

  const ICON_ARROW_FORWARD = 'M5 12h14m-7-7 7 7-7 7';
  const ICON_BELL = 'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0';
  const ICON_CHAT = 'M21 12a8.5 8.5 0 0 1-12 7.5L3 21l1.5-6A8.5 8.5 0 1 1 21 12';
  const ICON_CHECK_CIRCLE = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m-3 10 2 2 4-4';
  const ICON_HISTORY = 'M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l4 2';
  const ICON_HOME = 'M3 10 12 3l9 7v11H3zm6 11v-8h6v8';
  const ICON_LINK =
    'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 6a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2';
  const ICON_SHARE =
    'M18 5a2 2 0 1 0 0 .1M6 12a2 2 0 1 0 0 .1M18 19a2 2 0 1 0 0 .1M8 13l8 5m0-12-8 5';
  const ICON_SPORTS_SOCCER =
    'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m0 5 4.5 3.2-1.7 5.3H9.2l-1.7-5.3zm0 0V2m4.5 8.2 4.7-1.5m-6.4 6.8 2.9 4.1m-8.5-4.1-2.9 4.1M7.5 10.2 2.8 8.7';
  const ICON_FLAME =
    'M12 2c.5 3.2-2.5 5.2-2.5 8.2 0 1.4.9 2.5 2.1 2.8-.4-1.3.3-2.6 1.4-3.4.5 2 2.5 3.3 2.5 5.7A5.5 5.5 0 0 1 10 21a5.5 5.5 0 0 1-5.5-5.5c0-3.7 3.2-6 4.7-9.6.6-1.4 1.6-2.8 2.8-3.9z';

  const STREAK_MILESTONE_TIERS = [30, 14, 7, 3];
  const CONFETTI_DURATION_MS = 1800;
  const COUNTUP_DURATION_MS = 550;

  const CONFETTI_PIECES = [
    { x: -112, y: -26, r: -48, d: 0, c: '#059669', w: 9, h: 9, rad: 2 },
    { x: -86, y: -48, r: 35, d: 40, c: '#F59E0B', w: 8, h: 8, rad: 99 },
    { x: -64, y: -16, r: -72, d: 20, c: '#10b981', w: 12, h: 5, rad: 99 },
    { x: -42, y: -56, r: 64, d: 60, c: '#fcca66', w: 8, h: 8, rad: 2 },
    { x: -20, y: -38, r: -28, d: 30, c: '#059669', w: 10, h: 5, rad: 99 },
    { x: 18, y: -54, r: 52, d: 50, c: '#F59E0B', w: 9, h: 9, rad: 2 },
    { x: 44, y: -34, r: -60, d: 15, c: '#10b981', w: 8, h: 8, rad: 99 },
    { x: 68, y: -50, r: 42, d: 70, c: '#fcca66', w: 12, h: 5, rad: 99 },
    { x: 92, y: -22, r: -35, d: 35, c: '#059669', w: 9, h: 9, rad: 2 },
    { x: 116, y: -36, r: 78, d: 85, c: '#F59E0B', w: 7, h: 7, rad: 99 },
    { x: -102, y: 18, r: 54, d: 90, c: '#fcca66', w: 10, h: 5, rad: 99 },
    { x: -74, y: 36, r: -44, d: 55, c: '#059669', w: 8, h: 8, rad: 2 },
    { x: -48, y: 24, r: 28, d: 110, c: '#F59E0B', w: 7, h: 7, rad: 99 },
    { x: 48, y: 26, r: -52, d: 95, c: '#10b981', w: 10, h: 5, rad: 99 },
    { x: 76, y: 38, r: 66, d: 65, c: '#F59E0B', w: 9, h: 9, rad: 2 },
    { x: 106, y: 16, r: -30, d: 105, c: '#059669', w: 8, h: 8, rad: 99 },
    { x: -58, y: -62, r: 82, d: 120, c: '#059669', w: 7, h: 7, rad: 2 },
    { x: 58, y: -64, r: -84, d: 130, c: '#fcca66', w: 8, h: 8, rad: 99 },
    { x: -28, y: 42, r: 46, d: 80, c: '#10b981', w: 9, h: 4, rad: 99 },
    { x: 30, y: 44, r: -40, d: 75, c: '#F59E0B', w: 9, h: 4, rad: 99 },
  ];

  function getStreakMilestoneTier(streak) {
    const n = Number(streak);
    if (!Number.isFinite(n) || n < 3) return null;
    for (const tier of STREAK_MILESTONE_TIERS) {
      if (n >= tier) return tier;
    }
    return null;
  }

  function isCleanSheetWin(opts, isWin) {
    if (!isWin || !opts) return false;
    if (typeof opts.cleanSheet === 'boolean') return opts.cleanSheet;
    if (typeof opts.mistakes === 'number') return opts.mistakes === 0;
    if (typeof opts.wrongGuesses === 'number') return opts.wrongGuesses === 0;
    if (Array.isArray(opts.wrongGuesses)) return opts.wrongGuesses.length === 0;
    const lc = runtimeState.activeLivesController;
    const initialLives =
      typeof opts.initialLives === 'number'
        ? opts.initialLives
        : typeof opts.maxLives === 'number'
          ? opts.maxLives
          : typeof lc?.getInitial === 'function'
            ? lc.getInitial()
            : null;
    if (typeof opts.lives === 'number' && initialLives !== null && initialLives > 0) {
      return opts.lives >= initialLives;
    }
    return false;
  }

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
  function FootyModal(cfg, facade) {
    const modal = $id(cfg.modalId || 'result-modal');
    let hasTrackedGameEnd = false;
    let hasTrackedChallengeEnd = false;
    let stopDailyCountdown = null;
    let benchmarkSeq = 0;
    let challengeRenderSeq = 0;
    let currentRefreshCallback = null;
    let confettiTimer = null;
    let countUpRaf = null;

    function clearCelebrationEffects() {
      if (confettiTimer !== null) {
        clearTimeout(confettiTimer);
        confettiTimer = null;
      }
      if (countUpRaf !== null && typeof cancelAnimationFrame === 'function') {
        try {
          cancelAnimationFrame(countUpRaf);
        } catch (_) {}
        countUpRaf = null;
      }
      const existingConfetti = $id('fa-win-confetti');
      existingConfetti?.remove?.();
    }

    function spawnWinConfetti(card) {
      if (!card || typeof document.createElement !== 'function') return;
      const existing = $id('fa-win-confetti');
      existing?.remove?.();
      const layer = $el('div');
      layer.id = 'fa-win-confetti';
      layer.className = 'fa-win-confetti';
      layer.setAttribute?.('aria-hidden', 'true');
      layer.innerHTML = CONFETTI_PIECES.map(
        (p) =>
          `<span class="fa-confetti-piece" style="--fa-cx:${p.x}px;--fa-cy:${p.y}px;--fa-rot:${p.r}deg;--fa-delay:${p.d}ms;background:${p.c};width:${p.w}px;height:${p.h}px;border-radius:${p.rad}px;"></span>`
      ).join('');
      if (card.insertBefore && card.firstChild) {
        card.insertBefore(layer, card.firstChild);
      } else {
        card.appendChild?.(layer);
      }
      confettiTimer = setTimeout(() => {
        layer.remove?.();
        confettiTimer = null;
      }, CONFETTI_DURATION_MS);
    }

    function runCountUp(targets, durationMs = COUNTUP_DURATION_MS) {
      if (!targets.length) return;
      const snapFinal = () => {
        for (let i = 0; i < targets.length; i++) {
          const t = targets[i];
          if (t.el) t.el.textContent = t.format(t.to);
        }
        countUpRaf = null;
      };
      if (typeof requestAnimationFrame !== 'function') {
        snapFinal();
        return;
      }
      const nowFn =
        typeof performance !== 'undefined' && typeof performance.now === 'function'
          ? () => performance.now()
          : () => Date.now();
      const start = nowFn();
      let scheduling = false;
      const schedule = (fn) => {
        scheduling = true;
        const id = requestAnimationFrame(fn);
        scheduling = false;
        return id;
      };
      const step = (ts) => {
        if (scheduling) {
          snapFinal();
          return;
        }
        const elapsed = Math.max(0, (typeof ts === 'number' ? ts : nowFn()) - start);
        const progress = Math.min(1, elapsed / durationMs);
        const eased = 1 - Math.pow(1 - progress, 3);
        for (let i = 0; i < targets.length; i++) {
          const t = targets[i];
          const val = Math.round(t.from + (t.to - t.from) * eased);
          if (t.el) t.el.textContent = t.format(progress >= 1 ? t.to : val);
        }
        if (progress < 1) {
          countUpRaf = schedule(step);
        } else {
          countUpRaf = null;
        }
      };
      countUpRaf = schedule(step);
    }

    function clearDailyCountdown() {
      try {
        stopDailyCountdown?.();
      } catch (_) {}
      stopDailyCountdown = null;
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
    const host = facade || self;

    function ensurePostGameBar() {
      const existingBar = $id('fa-post-game-bar');
      if (hasVisibleTemplateReopenButton()) {
        existingBar?.remove?.();
        return;
      }

      const livesBar = $id('fa-lives-bar');
      if (!livesBar?.parentNode?.insertBefore) return;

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
        livesBar.parentNode.insertBefore(bar, livesBar.nextSibling || null);
      } else {
        bar.classList?.remove('hidden');
        if (bar.style?.display === 'none') bar.style.display = '';
      }
      bar.setAttribute('aria-label', statusText);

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

      const reopenBtn = qId(bar, 'fa-reopen-modal-btn');
      if (reopenBtn) {
        reopenBtn.onclick = () => {
          const reopenOpts = Object.assign({}, runtimeState.lastEndGameOpts || {}, {
            isRestore: true,
          });
          (host && typeof host.show === 'function' ? host : self).show(reopenOpts);
        };
      }
    }

    const qId = (root, id) => root?.querySelector?.(`#${id}`) || $id(id);

    function ensureModalCloseLabel() {
      const closeBtn = modal?.querySelector?.('#modal-close-btn');
      if (!closeBtn?.setAttribute) return;
      const isEs = isSpanishLocale();
      const cur = closeBtn.getAttribute?.('aria-label');
      if (!cur || (isEs && cur === 'Close modal')) {
        closeBtn.setAttribute('aria-label', isEs ? 'Cerrar ventana' : 'Close modal');
      }
    }

    this.resetTracking = () => {
      hasTrackedGameEnd = false;
      hasTrackedChallengeEnd = false;
    };

    this.hide = () => {
      benchmarkSeq += 1;
      challengeRenderSeq += 1;
      if (
        currentRefreshCallback &&
        runtimeState.refreshModalChallengeCards === currentRefreshCallback
      ) {
        runtimeState.refreshModalChallengeCards = null;
      }
      currentRefreshCallback = null;
      clearDailyCountdown();
      clearCelebrationEffects();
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
      clearCelebrationEffects();
      const outcome = opts.outcome || (opts.won ? 'win' : opts.isPartial ? 'partial' : 'loss');
      const isWin = outcome === 'win';
      const isPartial = outcome === 'partial';
      const skipConfetti = Boolean(opts.skipConfetti);

      // Track game completion only when the game actively ends (not on page restore or modal re-open)
      const isRestore = Boolean(opts.isRestore || opts.restore || opts.track === false);
      const reducedMotion = prefersReducedMotion();
      const suppressMotion = isRestore || skipConfetti || reducedMotion;
      if (isRestore) {
        hasTrackedGameEnd = true;
        runtimeState.hasRestoredCompletedPuzzle = true;
        detachGameStartListeners();
      }
      const meta = getActiveGameMetadata();
      const activeGameId = opts.gameId || meta.gameId || '';
      const isArchivePath = /_(?:p|d)\d+\.html$/i.test(
        (typeof window !== 'undefined' && window.location?.pathname) || ''
      );
      const leagueApi = typeof window !== 'undefined' ? window.FootyLeagueMode : null;
      const activeLeague =
        !isArchivePath &&
        leagueApi?.active?.slug &&
        (!activeGameId || !leagueApi.active.gameId || leagueApi.active.gameId === activeGameId)
          ? leagueApi.active
          : null;
      const resolvedPuzzleNum =
        typeof opts.puzzleNum === 'number' && opts.puzzleNum > 0 ? opts.puzzleNum : meta.puzzleNum;
      const posSec = (v) => {
        const n = Number(v);
        return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
      };
      let activeStorage = null;
      let activeLobbyState = null;
      const getActiveStorage = () => {
        if (!activeStorage && activeGameId && activeGameId !== 'lobby') {
          activeStorage = new FootyStorage(activeGameId);
        }
        return activeStorage;
      };
      const getActiveLobbyState = () => {
        if (!activeLobbyState) {
          const st = getActiveStorage();
          if (st) activeLobbyState = st.getLobbyState();
        }
        return activeLobbyState;
      };
      const statusByGameId = new Map();
      let dailySnapshot = null;
      const snapshotOpts = () => ({
        ...(isArchivePath ? {} : { excludeGameId: activeGameId }),
        context: 'game',
        lang,
        ...(statusByGameId.size ? { statusByGameId } : {}),
      });
      let resolvedSolveTimeSec = posSec(
        opts.solveTimeSec ??
          (!isRestore
            ? (host?._solveTimer?.getFinalSec?.() ?? self._solveTimer?.getFinalSec?.())
            : null)
      );
      if (resolvedSolveTimeSec === null && activeGameId && activeGameId !== 'lobby') {
        try {
          const st = getActiveStorage();
          const stored =
            (resolvedPuzzleNum > 0 ? st.getPuzzleResult(resolvedPuzzleNum, isArchivePath) : null) ||
            st.getTodayResult();
          resolvedSolveTimeSec = posSec(stored?.solveTimeSec);
        } catch (_) {}
      }
      if (resolvedSolveTimeSec !== null && opts.solveTimeSec == null) {
        opts = { ...opts, solveTimeSec: resolvedSolveTimeSec };
      }
      let storageStats = null;
      try {
        storageStats = getActiveLobbyState()?.stats || null;
      } catch (_) {}
      const resolvedStreak =
        opts.streak !== undefined && opts.streak !== null && opts.streak !== ''
          ? Number(opts.streak)
          : storageStats && typeof storageStats.streak === 'number'
            ? storageStats.streak
            : 0;
      if (!isRestore && !hasTrackedGameEnd) {
        hasTrackedGameEnd = true;
        const leagueSlug = activeLeague?.slug || '';
        let totalPlayed = 0;
        let activeCounted = false;
        const dailyRecords = [];
        const sumPlayed = (ids, dailyOnly) => {
          const collectStatus = dailyOnly !== Boolean(leagueSlug);
          for (const id of ids) {
            try {
              const isActive = id === activeGameId && collectStatus;
              let st;
              if (isActive && activeLobbyState) {
                st = activeLobbyState.stats;
                statusByGameId.set(id, activeLobbyState.todayStatus);
              } else if (collectStatus) {
                const ls = new FootyStorage(
                  id,
                  dailyOnly ? { dailyOnly: true } : undefined
                ).getLobbyState();
                st = ls.stats;
                statusByGameId.set(id, ls.todayStatus);
              } else {
                st = new FootyStorage(id, dailyOnly ? { dailyOnly: true } : undefined).getStats();
              }
              if (dailyOnly && st) dailyRecords.push(st);
              totalPlayed += Number(st?.played) || 0;
              if (isActive) activeCounted = true;
            } catch (_) {}
          }
        };
        if (Array.isArray(GAMES_REGISTRY)) {
          sumPlayed(
            GAMES_REGISTRY.filter((g) => g && g.status !== 'coming_soon').map((g) => g.id),
            true
          );
        }
        if (leagueSlug) {
          const modes = leagueApi?.LEAGUE_MODES?.[leagueSlug];
          sumPlayed(
            Array.isArray(modes)
              ? modes
              : activeGameId && activeGameId !== 'lobby'
                ? [activeGameId]
                : [],
            false
          );
        }
        if (!activeCounted && storageStats) {
          totalPlayed += Number(storageStats.played) || 0;
          dailyRecords.push(storageStats);
        }
        let dailyCompleted;
        try {
          dailySnapshot = FootyDailyProgress.getSnapshot(snapshotOpts());
          if (typeof dailySnapshot?.completed === 'number')
            dailyCompleted = dailySnapshot.completed;
        } catch (_) {}
        if (!skipConfetti) {
          const isSweepNow = Boolean(!activeLeague && dailySnapshot?.allCompleted);
          let playedDailySweep = false;
          if (isSweepNow) {
            const sweepKey = `fa_daily_sweep_sfx_${todayStr()}`;
            let alreadyCelebrated = false;
            try {
              alreadyCelebrated = localStorage?.getItem(sweepKey) === '1';
            } catch (_) {}
            if (!alreadyCelebrated) {
              try {
                localStorage?.setItem(sweepKey, '1');
              } catch (_) {}
              playSfx('dailySweep');
              playedDailySweep = true;
            }
          }
          if (!playedDailySweep) {
            if (isWin && STREAK_MILESTONE_TIERS.includes(resolvedStreak)) {
              playSfx('milestone');
            } else if (isWin && resolvedStreak >= 2) {
              playSfx('streak');
            } else {
              playSfx(outcome);
            }
          }
        }
        const isReturningPlayer = totalPlayed > 1;
        const today = todayStr();
        const arcadeStreak = computeArcadeStreakFromRecords(dailyRecords, today);
        const playedDates = new Set();
        for (const rec of dailyRecords) collectPlayedDatesFromRecord(rec, playedDates);
        let earliestPriorDate = null;
        let latestPriorDate = null;
        for (const d of playedDates) {
          if (d < today) {
            if (!earliestPriorDate || d < earliestPriorDate) earliestPriorDate = d;
            if (!latestPriorDate || d > latestPriorDate) latestPriorDate = d;
          }
        }
        const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
        const readLocal = (k) => {
          try {
            const v = localStorage.getItem(k);
            return typeof v === 'string' && ISO_DATE_RE.test(v) ? v : null;
          } catch (_) {
            return null;
          }
        };
        const isLeagueReplay = Boolean(leagueApi?.isReplayMode?.(activeGameId));
        const canPersistLocal = !isLeagueReplay && FootyConsent.getConsent() === 'granted';
        const writeLocal = (k, v) => {
          if (!canPersistLocal) return;
          try {
            localStorage.setItem(k, v);
          } catch (_) {}
        };
        let firstVisitDate = readLocal('footy_v2_first_visit_date');
        if (!firstVisitDate) {
          firstVisitDate = earliestPriorDate || today;
          writeLocal('footy_v2_first_visit_date', firstVisitDate);
        }
        const storedLastVisit = readLocal('footy_v2_last_visit_date');
        let priorVisitDate = null;
        try {
          const cachedPrior = sessionStorage.getItem('fa_session_prior_visit_date') || '';
          const sepIdx = cachedPrior.indexOf('|');
          if (sepIdx > 0 && cachedPrior.slice(0, sepIdx) === today) {
            const candidate = cachedPrior.slice(sepIdx + 1);
            if (ISO_DATE_RE.test(candidate)) priorVisitDate = candidate;
          }
        } catch (_) {}
        if (!priorVisitDate) {
          priorVisitDate = storedLastVisit || latestPriorDate || today;
          if (!isLeagueReplay) {
            try {
              sessionStorage.setItem('fa_session_prior_visit_date', `${today}|${priorVisitDate}`);
            } catch (_) {}
          }
        }
        writeLocal('footy_v2_last_visit_date', today);
        const daysSinceLastVisit = Math.max(0, computeUtcDayDiff(priorVisitDate, today) ?? 0);
        const isReturningDay = Boolean(
          (computeUtcDayDiff(firstVisitDate, today) ?? 0) > 0 || daysSinceLastVisit > 0
        );
        let sessionGamesCompleted = 1;
        try {
          const prevCount = parseInt(
            sessionStorage.getItem('fa_session_games_completed') || '0',
            10
          );
          const baseCount = Number.isFinite(prevCount) && prevCount > 0 ? prevCount : 0;
          sessionGamesCompleted = isLeagueReplay ? baseCount || 1 : baseCount + 1;
          if (!isLeagueReplay) {
            sessionStorage.setItem('fa_session_games_completed', String(sessionGamesCompleted));
          }
        } catch (_) {}
        trackEvent('game_end', {
          won: opts.won,
          outcome,
          outcome_reason: opts.outcomeReason || undefined,
          score: opts.score,
          maxScore: opts.maxScore,
          lives: opts.lives,
          streak: resolvedStreak,
          daily_completed: dailyCompleted,
          is_returning_player: isReturningPlayer,
          first_visit_date: firstVisitDate,
          days_since_last_visit: daysSinceLastVisit,
          is_returning_day: isReturningDay,
          arcade_streak: arcadeStreak,
          session_games_completed: sessionGamesCompleted,
          solve_time_sec: resolvedSolveTimeSec ?? undefined,
          extraDetails: opts.title,
          ..._extractModalRarityFields(opts),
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
      const bestEl = $id(cfg.bestStreakId || 'modal-best');
      const modalCard = modal
        ? modal.querySelector('.fa-modal-card') || modal.firstElementChild
        : null;
      const inCard = (el) => Boolean(el && modalCard && el.parentElement === modalCard);
      const placeAfter = (parent, node, anchor) => {
        if (!parent || !node || node === parent || !parent.insertBefore) return;
        if (!anchor || anchor.parentElement !== parent) return;
        if (node.parentElement === parent) {
          if (!('nextSibling' in anchor) || anchor.nextSibling === node) return;
        }
        parent.insertBefore(node, anchor.nextSibling || null);
      };
      const resolveStatsBox = () => {
        const candidates = [
          scoreEl?.parentElement?.parentElement,
          streakEl?.parentElement?.parentElement,
          bestEl?.parentElement?.parentElement,
        ].filter(Boolean);
        return (
          candidates.find((box) => inCard(box)) ||
          candidates.find((box) => box !== modal) ||
          candidates[0] ||
          null
        );
      };
      const ensureBox = (id, cls, before) => {
        let el = $id(id);
        if (!el) {
          el = $el('div');
          el.id = id;
          el.className = cls;
          if (modalCard.insertBefore && before) modalCard.insertBefore(el, before);
          else modalCard.appendChild?.(el);
        }
        return el;
      };

      modalCard?.classList?.[isWin ? 'add' : 'remove']?.('is-win');
      modalCard?.classList?.[isWin && suppressMotion ? 'add' : 'remove']?.('is-win-static');
      modalCard?.classList?.[isPartial ? 'add' : 'remove']?.('is-partial');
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
      if (isWin && !suppressMotion && modalCard) {
        spawnWinConfetti(modalCard);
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

      // Zero-mistake Clean Sheet badge in the modal header
      const cleanSheetEarned = isCleanSheetWin(opts, isWin);
      let cleanSheetEl = $id('fa-modal-clean-sheet');
      if (cleanSheetEarned && modalCard && typeof document.createElement === 'function') {
        if (!cleanSheetEl) {
          cleanSheetEl = $el('div');
          cleanSheetEl.id = 'fa-modal-clean-sheet';
          cleanSheetEl.className = 'fa-clean-sheet-pill';
          const headerWrap = titleEl?.parentElement;
          if (headerWrap?.insertBefore && titleEl) {
            headerWrap.insertBefore(cleanSheetEl, titleEl.nextSibling || null);
          } else {
            modalCard.appendChild?.(cleanSheetEl);
          }
        }
        cleanSheetEl.classList?.remove?.('hidden');
        const cleanSheetCopy = isEs
          ? 'PORTERÍA A CERO · SIN FALLOS'
          : 'CLEAN SHEET · ZERO MISTAKES';
        cleanSheetEl.textContent = _tKey('clean_sheet_badge', cleanSheetCopy);
      } else if (cleanSheetEl) {
        cleanSheetEl.classList?.add?.('hidden');
      }

      const numericScore = Number(opts.score);
      const numericMaxScore = Number(opts.maxScore);
      const hasNumericScore =
        opts.score !== undefined &&
        opts.maxScore !== undefined &&
        Number.isFinite(numericScore) &&
        Number.isFinite(numericMaxScore);
      const hasNumericStreak =
        opts.streak !== undefined && opts.streak !== null && Number.isFinite(Number(opts.streak));
      const countUpTargets = [];

      if (scoreEl) {
        scoreEl.className = `font-headline text-2xl sm:text-3xl tabular-nums ${isPartial ? 'text-amber-400' : isWin ? 'text-correct' : 'text-on-surface-variant'}`;
        if (opts.scoreText !== undefined && opts.scoreText !== null) {
          scoreEl.textContent = String(opts.scoreText);
        } else if (!opts.preserveScoreText) {
          if (!suppressMotion && isWin && hasNumericScore && numericScore > 0) {
            scoreEl.textContent = `0/${numericMaxScore}`;
            countUpTargets.push({
              el: scoreEl,
              from: 0,
              to: numericScore,
              format: (v) => `${v}/${numericMaxScore}`,
            });
          } else {
            scoreEl.textContent = `${opts.score}/${opts.maxScore}`;
          }
        }
      }
      const statsBox = resolveStatsBox();
      if (streakEl) {
        streakEl.classList?.add?.('tabular-nums');
        if (!suppressMotion && isWin && hasNumericStreak && Number(opts.streak) > 0) {
          streakEl.textContent = '0';
          countUpTargets.push({
            el: streakEl,
            from: 0,
            to: Number(opts.streak),
            format: (v) => String(v),
          });
        } else {
          streakEl.textContent = opts.streak;
        }
        const streakLabelEl = streakEl.previousElementSibling;
        if (
          streakLabelEl &&
          /^(streak|racha)$/i.test(String(streakLabelEl.textContent || '').trim())
        ) {
          streakLabelEl.textContent = uiT('win_streak', isEs ? 'Racha Ganada' : 'Win Streak');
        }
        // Subtle +1 streak increment pill on fresh win
        let deltaEl = $id('fa-modal-streak-delta');
        const showDelta = isWin && !isRestore && hasNumericStreak && Number(opts.streak) > 0;
        if (showDelta && streakEl.parentElement && typeof document.createElement === 'function') {
          if (!deltaEl) {
            deltaEl = $el('span');
            deltaEl.id = 'fa-modal-streak-delta';
            deltaEl.className = 'fa-modal-streak-delta';
            deltaEl.setAttribute?.('aria-hidden', 'true');
            deltaEl.textContent = '+1';
            streakEl.parentElement.appendChild?.(deltaEl);
          }
          deltaEl.classList?.remove?.('hidden');
        } else if (deltaEl) {
          deltaEl.classList?.add?.('hidden');
        }
      }
      if (countUpTargets.length) {
        runCountUp(countUpTargets, COUNTUP_DURATION_MS);
      }

      // Arcade Streak, Freeze Count, & Milestone Celebration (3, 7, 14, 30, 50, 100 days)
      if (modalCard) {
        const lastUpdate = getLastArcadeStreakUpdate();
        const metrics = computeArcadeStreakMetrics(readAllDailyGameRecords());
        const curArcade = Number.isFinite(opts.arcadeStreak)
          ? Number(opts.arcadeStreak)
          : Math.max(metrics.currentArcadeStreak, lastUpdate?.current || 0);
        const bestArcade = Math.max(metrics.bestArcadeStreak, curArcade);
        const freezes = Number.isFinite(opts.streakFreezes)
          ? Number(opts.streakFreezes)
          : (lastUpdate?.freezes ?? metrics.freezes);
        const maxFreezes = metrics.maxFreezes || 2;
        const milestone =
          Number.isFinite(opts.arcadeStreakMilestone) &&
          STREAK_MILESTONES.includes(Number(opts.arcadeStreakMilestone))
            ? Number(opts.arcadeStreakMilestone)
            : lastUpdate &&
                !lastUpdate.alreadyCounted &&
                STREAK_MILESTONES.includes(lastUpdate.milestone)
              ? lastUpdate.milestone
              : STREAK_MILESTONES.includes(curArcade) && lastUpdate?.current === curArcade
                ? curArcade
                : null;

        let arcadeRow = $id('modal-arcade-streak-row');
        if (curArcade > 0 || freezes > 0 || lastUpdate?.repaired || lastUpdate?.freezeUsed) {
          if (!arcadeRow && typeof document.createElement === 'function') {
            arcadeRow = $el('div');
            arcadeRow.id = 'modal-arcade-streak-row';
            arcadeRow.className = 'fa-modal-arcade-streak';
            const anchor = statsBox?.parentElement === modalCard ? statsBox.nextSibling : null;
            if (anchor && modalCard.insertBefore) modalCard.insertBefore(arcadeRow, anchor);
            else modalCard.appendChild?.(arcadeRow);
          }
          if (arcadeRow) {
            arcadeRow.classList?.remove('hidden');
            const playedStreakLbl = uiT('played_streak', isEs ? 'Racha Jugada' : 'Played Streak');
            const bestShortLbl = uiT('best_short', isEs ? 'Mejor' : 'Best');
            const freezeLbl = uiT('streak_freezes_label', isEs ? 'Escudos' : 'Freezes');
            const statusTags = [];
            if (lastUpdate?.freezeUsed) {
              statusTags.push(
                `<span class="fa-modal-streak-pill is-freeze">❄️ ${escapeStatsHtml(
                  uiT('streak_freeze_used', isEs ? 'Escudo aplicado' : 'Freeze applied')
                )}</span>`
              );
            }
            if (lastUpdate?.freezeEarned) {
              statusTags.push(
                `<span class="fa-modal-streak-pill is-earned">✨ ${escapeStatsHtml(
                  uiT('streak_freeze_earned', isEs ? '+1 Escudo ganado' : '+1 Freeze earned')
                )}</span>`
              );
            }
            if (lastUpdate?.repaired) {
              statusTags.push(
                `<span class="fa-modal-streak-pill is-repaired">🔧 ${escapeStatsHtml(
                  uiT('streak_repaired_msg', isEs ? 'Ayer reparado' : 'Yesterday repaired')
                )}</span>`
              );
            }
            arcadeRow.innerHTML =
              `<div class="fa-modal-arcade-streak-main">` +
              `<span class="fa-modal-arcade-streak-stat">🔥 <span class="fa-modal-arcade-streak-lbl">${escapeStatsHtml(playedStreakLbl)}</span> <strong id="modal-arcade-streak-val" class="font-headline">${curArcade}</strong> <span class="fa-modal-arcade-streak-best">(${escapeStatsHtml(bestShortLbl)} ${bestArcade})</span></span>` +
              `<span id="modal-streak-freezes" class="fa-modal-freeze-badge" title="${escapeStatsHtml(freezeLbl)}">❄️ ${freezes}/${maxFreezes} ${escapeStatsHtml(freezeLbl)}</span>` +
              `</div>` +
              (statusTags.length
                ? `<div class="fa-modal-streak-pills">${statusTags.join('')}</div>`
                : '');
          }
        } else if (arcadeRow) {
          arcadeRow.classList?.add('hidden');
        }

        let milestoneBox = $id('modal-streak-milestone');
        if (milestone) {
          if (!milestoneBox && typeof document.createElement === 'function') {
            milestoneBox = $el('div');
            milestoneBox.id = 'modal-streak-milestone';
            milestoneBox.className = 'fa-modal-streak-milestone';
            milestoneBox.setAttribute('role', 'status');
            if (arcadeRow?.parentElement === modalCard && modalCard.insertBefore) {
              modalCard.insertBefore(milestoneBox, arcadeRow.nextSibling);
            } else {
              modalCard.appendChild?.(milestoneBox);
            }
          }
          if (milestoneBox) {
            milestoneBox.classList?.remove('hidden');
            const milestoneTitle = uiT(
              'streak_milestone_title',
              { count: milestone },
              isEs ? `¡Hito de ${milestone} días!` : `${milestone}-Day Streak Milestone!`
            );
            const milestoneSub = uiT(
              'streak_milestone_sub',
              { count: milestone },
              isEs
                ? `Has jugado ${milestone} días seguidos en Playmaker.`
                : `You've played ${milestone} consecutive days on Playmaker.`
            );
            milestoneBox.innerHTML =
              `<span class="fa-modal-milestone-icon" aria-hidden="true">🏆</span>` +
              `<div class="fa-modal-milestone-copy"><strong>${escapeStatsHtml(milestoneTitle)}</strong><span>${escapeStatsHtml(milestoneSub)}</span></div>`;
            FootyAnnouncer.announce(`${milestoneTitle} ${milestoneSub}`, 'polite');
          }
        } else if (milestoneBox) {
          milestoneBox.classList?.add('hidden');
        }
      }

      const toFiniteNum = (v) => {
        if (v === undefined || v === null || v === '') return null;
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
      };
      if (bestEl) {
        const activeStreakNum = toFiniteNum(opts.streak) ?? 0;
        let rawBest = toFiniteNum(opts.bestStreak);
        if (rawBest === null) {
          try {
            rawBest =
              toFiniteNum(getActiveLobbyState()?.stats?.bestStreak) ??
              toFiniteNum(getActiveStorage()?.getStats?.()?.bestStreak);
          } catch (_) {}
        }
        bestEl.textContent = String(Math.max(0, activeStreakNum, rawBest ?? 0));
      }

      let timeWrap = $id('modal-time-wrap');
      if (resolvedSolveTimeSec !== null && statsBox) {
        if (!timeWrap && typeof document.createElement === 'function') {
          timeWrap = $el('div');
          timeWrap.id = 'modal-time-wrap';
          statsBox.appendChild?.(timeWrap);
        }
        if (timeWrap) {
          timeWrap.classList?.remove('hidden');
          const timeLabel = uiT('modal_time_label', isEs ? 'Tiempo' : 'Time');
          timeWrap.innerHTML =
            `<span class="block text-[10px] sm:text-xs font-mono uppercase tracking-widest text-on-surface-variant">${escapeStatsHtml(timeLabel)}</span>` +
            `<span id="modal-time" class="font-headline text-2xl sm:text-3xl text-accent tabular-nums">${formatSolveTime(resolvedSolveTimeSec)}</span>`;
        }
      } else if (timeWrap) {
        timeWrap.classList?.add('hidden');
      }

      // Streak Milestone Callout Strip (3, 7, 14, 30 days)
      const milestoneTier = isWin ? getStreakMilestoneTier(resolvedStreak) : null;
      let milestoneEl = $id('fa-modal-streak-milestone');
      if (milestoneTier && modalCard && typeof document.createElement === 'function') {
        if (!milestoneEl) {
          milestoneEl = $el('div');
          milestoneEl.id = 'fa-modal-streak-milestone';
          if (modalCard.insertBefore && statsBox && inCard(statsBox)) {
            modalCard.insertBefore(milestoneEl, statsBox.nextSibling || null);
          } else {
            modalCard.appendChild?.(milestoneEl);
          }
        }
        const isExactMilestone = STREAK_MILESTONE_TIERS.includes(resolvedStreak);
        const milestoneLabel = isExactMilestone
          ? isEs
            ? `HITO DE RACHA · ${resolvedStreak} DÍAS`
            : `${resolvedStreak}-DAY STREAK MILESTONE`
          : isEs
            ? `RACHA DE ${resolvedStreak} DÍAS · NIVEL ${milestoneTier}+`
            : `${resolvedStreak}-DAY STREAK · ${milestoneTier}-DAY TIER`;
        milestoneEl.className = `fa-streak-milestone fa-streak-milestone--tier-${milestoneTier}${suppressMotion ? ' is-static' : ''}`;
        milestoneEl.setAttribute?.('data-milestone-tier', String(milestoneTier));
        milestoneEl.innerHTML = `${faIconSvg(ICON_FLAME, 16, 'fa-streak-milestone-icon shrink-0')}<span>${escapeStatsHtml(milestoneLabel)}</span>`;
      } else if (milestoneEl) {
        milestoneEl.classList?.add?.('hidden');
      }

      if (cfg.extraInfoId && opts.extraText) {
        const el = $id(cfg.extraInfoId);
        if (el) el.textContent = opts.extraText;
      }

      // Rarity Score Row (open-answer modes only)
      let rarityRow = $id('modal-rarity-row');
      if (Number.isFinite(opts.rarityScore) && modalCard) {
        if (!rarityRow) {
          rarityRow = $el('div');
          rarityRow.id = 'modal-rarity-row';
          rarityRow.className =
            'w-full bg-black/30 border border-white/10 rounded-2xl px-3.5 py-2.5 text-left space-y-1';
          modalCard.insertBefore(
            rarityRow,
            statsBox?.parentElement === modalCard ? statsBox.nextSibling : null
          );
        }
        rarityRow.classList.remove('hidden');
        const kit = typeof window !== 'undefined' && window.FootyEngineKit;
        if (kit?.renderModalRarityRow) {
          kit.renderModalRarityRow(rarityRow, opts);
        } else {
          rarityRow.title = _tKey(
            'rarity_tooltip',
            'Lower is rarer (1–99 per pick, +100 per missed slot)'
          );
          rarityRow.textContent = `${_tKey('rarity_score', 'Rarity Score')}: ${Math.round(opts.rarityScore)}`;
        }
      } else rarityRow?.classList?.add('hidden');

      // Today's Community Benchmark Card (non-blocking async fetch after personal metrics render)
      const benchReqSeq = ++benchmarkSeq;
      let benchBox = $id('modal-community-benchmark');
      if (modalCard) {
        if (!benchBox && typeof document.createElement === 'function') {
          benchBox = $el('section');
          benchBox.id = 'modal-community-benchmark';
          benchBox.className = 'fa-community-bench fa-community-bench--modal hidden';
          const anchor =
            rarityRow && inCard(rarityRow) && !rarityRow.classList?.contains('hidden')
              ? rarityRow
              : statsBox && inCard(statsBox)
                ? statsBox
                : null;
          if (modalCard.insertBefore && anchor) {
            modalCard.insertBefore(benchBox, anchor.nextSibling || null);
          } else {
            modalCard.appendChild?.(benchBox);
          }
        }
        if (benchBox) {
          benchBox.setAttribute?.(
            'aria-label',
            uiT('b_t', isEs ? 'Comunidad de Hoy' : "Today's Community")
          );
          benchBox.classList?.add('hidden');
          benchBox.innerHTML = '';
          if (
            !activeLeague &&
            !isArchivePath &&
            !opts.isBackInTime &&
            !meta.isBackInTime &&
            !opts.isPassAndPlay &&
            !window.FootyPassAndPlay?.isActive?.() &&
            activeGameId &&
            resolvedPuzzleNum > 0
          ) {
            fetchDailyBenchmark(activeGameId, resolvedPuzzleNum, {
              surface: 'post_game_modal',
            }).then((bench) => {
              if (benchReqSeq !== benchmarkSeq || !bench) return;
              const html = renderCommunityBenchmarkHtml(bench, {
                gameId: activeGameId,
                puzzleNum: resolvedPuzzleNum,
                score: opts.score,
                maxScore: opts.maxScore,
              });
              if (!html) return;
              benchBox.innerHTML = html;
              benchBox.classList?.remove('hidden');
              trackEvent('community_benchmark_render', {
                gameId: activeGameId,
                puzzleNum: resolvedPuzzleNum,
                surface: 'post_game_modal',
                reason: bench.ready ? 'ready' : 'low_sample',
                method: bench._fromCache ? 'cache_hit' : 'network',
                locale: isEs ? 'es' : 'en',
              });
            });
          }
        }
      }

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

        const gifAnchor =
          benchBox && inCard(benchBox)
            ? benchBox
            : rarityRow && inCard(rarityRow) && !rarityRow.classList?.contains('hidden')
              ? rarityRow
              : statsBox && inCard(statsBox)
                ? statsBox
                : null;
        if (gifAnchor) {
          placeAfter(modalCard, gifContainer, gifAnchor);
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

        if (inCard(bitWrapper)) {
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

      if (emojiPreviewEl) {
        const safeLeagueName = activeLeague?.leagueName
          ? escapeStatsHtml(String(activeLeague.leagueName).trim())
          : '';
        const cardLabel =
          resolvedPuzzleNum > 0
            ? safeLeagueName
              ? uiT(
                  'share_card_league_permalink',
                  { league: safeLeagueName, num: resolvedPuzzleNum },
                  isEs
                    ? `${safeLeagueName} · #${resolvedPuzzleNum} ENLACE`
                    : `${safeLeagueName} · #${resolvedPuzzleNum} PERMALINK`
                )
              : uiT(
                  'share_card_permalink',
                  { num: resolvedPuzzleNum },
                  isEs
                    ? `TU TARJETA · #${resolvedPuzzleNum} ENLACE`
                    : `YOUR SHARE CARD · #${resolvedPuzzleNum} PERMALINK`
                )
            : isEs
              ? 'Tu Tarjeta para Compartir'
              : 'Your Share Card';
        const linkGlyph =
          resolvedPuzzleNum > 0
            ? ` ${faIconSvg(ICON_LINK, 13, 'inline-block align-middle opacity-75')}`
            : '';
        const pngBadgeLabel = isEs ? 'TARJETA PNG' : 'PNG CARD';
        const pngReadyLabel = isEs ? 'LISTA' : 'READY';
        const pngOpenAria = uiT(
          'png_preview_open_aria',
          isEs ? 'Abrir vista previa de tarjeta PNG' : 'Open PNG scorecard preview'
        );
        const scoreBadge =
          opts.score !== undefined && opts.maxScore !== undefined
            ? `${opts.score}/${opts.maxScore}`
            : 'PNG';
        emojiPreviewEl.innerHTML = `<div class="text-[10px] uppercase font-mono tracking-widest text-on-surface-variant mb-1.5 flex items-center justify-center gap-1"><span>${cardLabel}</span>${linkGlyph}</div><div class="fa-emoji-preview-body"><div class="whitespace-pre-line font-medium">${emojiGrid}</div><button type="button" class="fa-png-ready-badge" aria-label="${escapeStatsHtml(pngOpenAria)}"><span class="fa-png-mini-card" aria-hidden="true"><span class="fa-png-mini-bar"></span><span class="fa-png-mini-score">${escapeStatsHtml(scoreBadge)}</span><span class="fa-png-mini-line"></span></span><span class="fa-png-ready-text"><span class="fa-png-ready-title">${escapeStatsHtml(pngBadgeLabel)}</span><span class="fa-png-ready-sub">${escapeStatsHtml(pngReadyLabel)}</span></span></button></div>`;
        emojiPreviewEl.title = isEs ? 'Clic para compartir resultado' : 'Click to share result';
        emojiPreviewEl.onclick = () =>
          window.FootyUI?.share?.({ ...opts, shareSurface: 'result_modal_emoji_preview' });
      }

      // Hide any stale inline PNG preview sheet on modal show
      const stalePngSheet = $id('fa-png-preview-sheet');
      if (stalePngSheet) stalePngSheet.classList?.add?.('hidden');

      // Share Action Row: 2x2 grid (SHARE | COPY / WHATSAPP | POST ON X) + full-width IMAGE preview button
      const shareBtn = $id('modal-share-btn');
      let copyBtn = $id('modal-copy-btn');
      let waBtn = $id('modal-whatsapp-btn');
      let xBtn = $id('modal-x-btn');
      let imageBtn = $id('modal-image-btn');
      const shareActionRow = shareBtn?.parentElement;

      if (shareActionRow) {
        const shareLabel = uiT('share', isEs ? 'COMPARTIR' : 'SHARE').toUpperCase();
        const imageLabel = uiT('img_btn', isEs ? 'IMAGEN' : 'IMAGE').toUpperCase();
        const copyLabel = uiT('copy_btn', isEs ? 'COPIAR' : 'COPY');
        const xLabel = uiT('x_btn', isEs ? 'PUBLICAR EN X' : 'POST ON X').toUpperCase();
        const xAria = uiT('x_btn_aria', isEs ? 'Publicar resultado en X' : 'Post result on X');
        const imageIconPath = 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3';
        const xIconSvg =
          '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>';
        const imageHtml = `${faIconSvg(imageIconPath, 15)} <span>${imageLabel}</span>`;
        const copyHtml = `${faIconSvg('M9 9h13v13H9zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1', 15)} <span>${copyLabel}</span>`;
        const xHtml = `${xIconSvg} <span>${escapeStatsHtml(xLabel)}</span>`;
        const btnBase =
          'py-2.5 px-3 font-headline text-xs uppercase rounded-xl active:scale-95 transition-all flex items-center justify-center gap-1.5';

        if (shareBtn) {
          shareBtn.innerHTML = `${faIconSvg(ICON_SHARE, 15)} <span>${shareLabel}</span>`;
        }

        const makeActionBtn = (id, cls, after) => {
          const b = $el('button');
          b.id = id;
          b.type = 'button';
          b.className = `${btnBase} ${cls}`;
          shareActionRow.insertBefore(b, after.nextSibling || null);
          return b;
        };

        if (!copyBtn) {
          copyBtn = makeActionBtn(
            'modal-copy-btn',
            'bg-[#1c2026] border border-white/10 text-white hover:bg-[#252a32]',
            shareBtn
          );
        }
        copyBtn.classList?.remove?.('is-copied');
        copyBtn.removeAttribute?.('data-copied');
        copyBtn.innerHTML = copyHtml;
        copyBtn._faDefaultHtml = copyHtml;

        if (!waBtn) {
          waBtn = makeActionBtn(
            'modal-whatsapp-btn',
            'bg-[#1ce876] text-black sm:text-sm italic hover:brightness-110',
            copyBtn
          );
          waBtn.innerHTML = `${faIconSvg(ICON_CHAT, 15)} <span>WHATSAPP</span>`;
        }

        if (!xBtn) {
          xBtn = makeActionBtn(
            'modal-x-btn',
            'bg-[#16191c] border border-white/20 text-white hover:bg-[#23272c]',
            waBtn
          );
        }
        xBtn.innerHTML = xHtml;
        xBtn.setAttribute?.('aria-label', xAria);

        if (!imageBtn) {
          imageBtn = makeActionBtn(
            'modal-image-btn',
            'bg-[#1c2026] border border-accent/50 text-white hover:bg-[#252a32]',
            xBtn
          );
        }
        imageBtn.innerHTML = imageHtml;
        imageBtn.disabled = false;

        // Keep #modal-close-btn2 cleanly separated below #bit-wrapper so share actions stay a 3-button row
        const closeBtn2 = $id('modal-close-btn2');
        if (closeBtn2?.parentElement === shareActionRow && modalCard?.appendChild) {
          ensureBox('fa-modal-close-row', 'fa-modal-close-row').appendChild?.(closeBtn2);
        }

        shareActionRow.classList?.remove('fa-modal-secondary-actions');
        shareActionRow.classList?.add('fa-modal-share-actions');

        // Position share action row directly below #modal-emoji-preview and above #bit-wrapper
        if (modalCard?.insertBefore && inCard(shareActionRow)) {
          if (inCard(bitWrapper)) {
            modalCard.insertBefore(shareActionRow, bitWrapper);
          } else if (inCard(emojiPreviewEl)) {
            modalCard.insertBefore(shareActionRow, emojiPreviewEl.nextSibling || null);
          }
        }

        // Optional Display Name input stored in localStorage for outgoing challenge links
        if (modalCard && typeof document.createElement === 'function') {
          const nameWrap = ensureBox(
            'fa-challenge-name-wrap',
            'fa-challenge-name-wrap',
            inCard(shareActionRow) ? shareActionRow : null
          );
          const nameLabel = uiT('challenge_name_label', isEs ? 'Tu nombre' : 'Your name');
          const namePlaceholder = uiT(
            'challenge_name_placeholder',
            isEs ? 'Opcional (máx. 16)' : 'Optional (max 16)'
          );
          nameWrap.innerHTML =
            `<label for="fa-challenge-name-input" class="fa-challenge-name-label">${escapeStatsHtml(nameLabel)}</label>` +
            `<input id="fa-challenge-name-input" type="text" maxlength="16" autocomplete="nickname" placeholder="${escapeStatsHtml(namePlaceholder)}" />`;
          if (modalCard.insertBefore && inCard(shareActionRow)) {
            modalCard.insertBefore(nameWrap, shareActionRow);
          }
          const nameInput = qId(nameWrap, 'fa-challenge-name-input');
          if (nameInput) {
            const syncApi = window.FootyUI?._challengeApi;
            try {
              nameInput.value = syncApi
                ? syncApi.getChallengeName()
                : (localStorage.getItem('fa_challenge_name') || '').slice(0, 16);
            } catch (_) {
              nameInput.value = '';
            }
            const syncName = () =>
              (window.FootyUI?._challengeApi || window.FootyUI)?.setChallengeName?.(
                nameInput.value
              );
            nameInput.oninput = nameInput.onchange = syncName;
            nameInput.addEventListener?.('input', syncName);
          }
        }
      }

      // Head-to-Head Challenge Comparison Card (#fa-modal-h2h)
      const renderH2HComparison = (challengeApi) => {
        try {
          const activeChallenge = challengeApi.getActiveChallenge(
            activeGameId,
            resolvedPuzzleNum,
            meta.leagueSlug
          );
          const comparison =
            activeChallenge && opts.score !== undefined
              ? challengeApi.compareChallengeResults(
                  {
                    gameId: activeGameId,
                    score: opts.score,
                    maxScore: opts.maxScore,
                    lives: opts.lives,
                    won: Boolean(opts.won),
                    outcome,
                    rarityScore: opts.rarityScore,
                    solveTimeSec: resolvedSolveTimeSec,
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
              safeFriendName || uiT('challenge_friend', isEs ? 'Amigo' : 'Friend');
            const youLabel = uiT('challenge_you', isEs ? 'Tú' : 'You');
            const v = comparison.verdict;
            const verdictText =
              v === 'tie'
                ? uiT('challenge_h2h_tie', isEs ? '¡Empate!' : "It's a tie!")
                : v === 'win'
                  ? safeFriendName
                    ? uiT(
                        'challenge_h2h_win_named',
                        { name: safeFriendName },
                        isEs ? `¡Superaste a ${safeFriendName}!` : `You beat ${safeFriendName}!`
                      )
                    : uiT(
                        'challenge_h2h_win',
                        isEs ? '¡Ganaste el reto!' : 'You won the challenge!'
                      )
                  : safeFriendName
                    ? uiT(
                        'challenge_h2h_loss_named',
                        { name: safeFriendName },
                        isEs ? `¡Gana ${safeFriendName}!` : `${safeFriendName} wins!`
                      )
                    : uiT('challenge_h2h_loss', isEs ? '¡Te superaron!' : 'Challenger wins!');
            const challengeBackLabel = uiT(
              'challenge_back_btn',
              isEs ? 'Retar de Vuelta' : 'Challenge Back'
            );
            const h2hImageLabel = uiT(
              'challenge_h2h_image_btn',
              isEs ? 'Compartir Imagen' : 'Share Image'
            );

            if (!h2hEl) {
              h2hEl = ensureBox(
                'fa-modal-h2h',
                '',
                inCard(emojiPreviewEl)
                  ? emojiPreviewEl
                  : inCard(shareActionRow)
                    ? shareActionRow
                    : null
              );
              h2hEl.setAttribute?.('role', 'region');
            }
            const tb = comparison.tieBreaker;
            const h2hRarityLabel = isEs ? 'Rareza' : 'Rarity';
            const tieNote =
              tb === 'rarity' || tb === 'time'
                ? ` (${v === 'win' ? (isEs ? 'Ganado' : 'Won') : isEs ? 'Perdido' : 'Lost'} ${isEs ? 'por' : 'on'} ${tb === 'rarity' ? h2hRarityLabel : isEs ? 'Tiempo' : 'Time'})`
                : '';
            const h2hCol = (lbl, sc, lv, out, r, tSec) => {
              const fmt = challengeApi.formatChallengeStats({
                gameId: comparison.gameId || activeGameId,
                score: sc,
                maxScore: comparison.maxScore,
                lives: lv,
                outcome: out,
                lang,
              });
              return (
                `<div class="fa-h2h-col"><div class="fa-h2h-label">${lbl}</div>` +
                `<div class="fa-h2h-score">${escapeStatsHtml(fmt.scoreText)}</div>` +
                `${fmt.showLives ? `<div class="fa-h2h-lives">${fmt.livesText}</div>` : ''}` +
                `${Number.isFinite(r) ? `<div class="fa-h2h-lives">💎 ${h2hRarityLabel} ${Math.round(r)}</div>` : ''}` +
                `${posSec(tSec) ? `<div class="fa-h2h-lives">⏱ ${formatSolveTime(tSec)}</div>` : ''}</div>`
              );
            };
            h2hEl.className = `is-${v}`;
            h2hEl.setAttribute?.('data-verdict', v);
            h2hEl.setAttribute?.('aria-label', `${verdictText}${tieNote}`);
            h2hEl.innerHTML =
              `<div class="fa-h2h-verdict">${verdictText}${tieNote}</div><div class="fa-h2h-grid">` +
              `${h2hCol(escapeStatsHtml(youLabel), comparison.playerScore, comparison.playerLives, comparison.playerOutcome, comparison.playerRarity, comparison.playerTimeSec)}` +
              `<div class="fa-h2h-vs">VS</div>` +
              `${h2hCol(friendLabel, comparison.challengerScore, comparison.challengerLives, comparison.challengerOutcome, comparison.challengerRarity, comparison.challengerTimeSec)}</div>` +
              `<div class="fa-h2h-actions">` +
              `<button id="fa-challenge-back-btn" type="button">${faIconSvg(ICON_SHARE, 16)}<span>${escapeStatsHtml(challengeBackLabel)}</span></button>` +
              `<button id="fa-h2h-image-btn" type="button" class="fa-h2h-image-btn">${faIconSvg(ICON_DOWNLOAD, 15)}<span>${escapeStatsHtml(h2hImageLabel)}</span></button>` +
              `</div>`;

            const challengeBackBtn = qId(h2hEl, 'fa-challenge-back-btn');
            if (challengeBackBtn) {
              challengeBackBtn.onclick = (e) => {
                e?.preventDefault?.();
                window.FootyUI?.share?.(
                  Object.assign({}, opts, { shareSurface: 'result_modal_challenge_back' })
                );
              };
            }
            const h2hImgBtn = qId(h2hEl, 'fa-h2h-image-btn');
            if (h2hImgBtn) {
              h2hImgBtn.onclick = (e) => {
                e?.preventDefault?.();
                if (h2hImgBtn.disabled) return;
                const defaultHtml = h2hImgBtn.innerHTML;
                const waitLabel = uiT('img_wait', isEs ? 'CREANDO...' : 'CREATING...');
                const savedLabel = uiT('img_saved', isEs ? '¡LISTO!' : 'SAVED!');
                h2hImgBtn.disabled = true;
                h2hImgBtn.innerHTML = `${faIconSvg(ICON_DOWNLOAD, 15)}<span>${escapeStatsHtml(waitLabel)}</span>`;
                Promise.resolve(
                  window.FootyUI?.shareImage?.(
                    Object.assign({}, opts, {
                      h2h: { comparison },
                      shareSurface: 'result_modal_h2h_image_btn',
                    })
                  )
                )
                  .then((res) => {
                    if (
                      res &&
                      (res.method === 'web_share_image' ||
                        (res.method === 'image_download' && res.downloaded !== false))
                    ) {
                      h2hImgBtn.innerHTML = `${faIconSvg(ICON_DOWNLOAD, 15)}<span>${escapeStatsHtml(savedLabel)}</span>`;
                      setTimeout(() => {
                        h2hImgBtn.innerHTML = defaultHtml;
                        h2hImgBtn.disabled = false;
                      }, 1400);
                    } else {
                      h2hImgBtn.innerHTML = defaultHtml;
                      h2hImgBtn.disabled = false;
                    }
                  })
                  .catch(() => {
                    h2hImgBtn.innerHTML = defaultHtml;
                    h2hImgBtn.disabled = false;
                  });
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
                tie_breaker: comparison.tieBreaker,
                challenger_rarity: comparison.challengerRarity,
                solve_time_sec:
                  posSec(comparison.playerTimeSec) ?? resolvedSolveTimeSec ?? undefined,
                challenger_solve_time_sec: posSec(comparison.challengerTimeSec) ?? undefined,
                ..._extractModalRarityFields(opts),
              });
            }
          } else if (h2hEl) {
            h2hEl.classList?.add('hidden');
          }
        } catch (_) {}
      };

      const myChallengeSeq = ++challengeRenderSeq;
      let ocSubmittedForId = '';
      const isChallengeRenderCurrent = () =>
        myChallengeSeq === challengeRenderSeq && !modal?.classList?.contains('hidden');

      if (window.FootyUI?._challengeApi) {
        renderH2HComparison(window.FootyUI._challengeApi);
      } else if (runtimeState.activeChallenge) {
        window.FootyUI?._loadChallenge?.()
          .then((api) => {
            if (api && isChallengeRenderCurrent()) renderH2HComparison(api);
          })
          .catch(() => {});
      } else {
        const h2hEl = $id('fa-modal-h2h');
        if (h2hEl) h2hEl.classList?.add('hidden');
      }

      // Open Challenge End-Game Card (#fa-modal-open-challenge):
      // - If playing an active Open Challenge: auto-submit result & show live rank + Leaderboard + Copy Link
      // - Otherwise: show a clean "Create Open Challenge" CTA button so players can invite friends
      const renderOpenChallengeCard = (challengeApi) => {
        try {
          if (!modal || !modalCard || typeof document.createElement !== 'function') return;
          const activeOc = challengeApi?.getActiveOpenChallenge?.(
            activeGameId,
            resolvedPuzzleNum,
            meta.leagueSlug
          );
          const ocEl = ensureBox(
            'fa-modal-open-challenge',
            'fa-modal-open-challenge',
            inCard(bitWrapper)
              ? bitWrapper
              : inCard(shareActionRow)
                ? shareActionRow.nextSibling || null
                : null
          );
          if (modalCard.insertBefore && inCard(shareActionRow)) {
            modalCard.insertBefore(ocEl, shareActionRow.nextSibling || null);
          }
          ocEl.classList?.remove('hidden');

          const drawActiveCard = (challenge, syncResult = null) => {
            const ranked = challengeApi.rankOpenChallengeEntries(
              challenge.entries || [],
              challenge.gameId || activeGameId
            );
            const myPid = challengeApi.getOpenChallengeParticipantId();
            const myRow = ranked.find((r) =>
              typeof r.isMe === 'boolean' ? r.isMe : r.participantId === myPid
            );
            const total = ranked.length;
            const syncState = challengeApi.getOpenChallengeSyncState?.(challenge.id);
            const isPending =
              syncResult?.status === 'pending_sync' || syncState?.status === 'pending_sync';
            const isTerminalErr =
              Boolean(syncResult?.terminal) || syncState?.status === 'terminal_error';
            const errCode = syncResult?.errorCode || syncState?.errorCode || '';

            const rankLabel = isPending
              ? uiT('oc_pending_badge', isEs ? 'Sincronización pendiente' : 'Pending sync')
              : myRow
                ? uiT(
                    'oc_modal_rank_of',
                    { rank: myRow.rank, total },
                    isEs ? `Puesto #${myRow.rank} de ${total}` : `Rank #${myRow.rank} of ${total}`
                  )
                : uiT('oc_title', isEs ? 'Reto Abierto' : 'Open Challenge');
            const boardLabel = uiT(
              'oc_view_board',
              isEs ? 'Ver Clasificación' : 'View Leaderboard'
            );
            const ocImageLabel = uiT('oc_share_image', isEs ? 'Compartir Imagen' : 'Share Image');
            const copyLabel = uiT('oc_copy_link', isEs ? 'Copiar Enlace' : 'Copy Link');
            const retryLabel = uiT('oc_retry_cta', isEs ? 'Reintentar' : 'Retry Sync');
            const creatorSub = uiT(
              'oc_created_by',
              { name: challenge.creatorName || '' },
              isEs
                ? `Creado por ${challenge.creatorName || ''}`
                : `Created by ${challenge.creatorName || ''}`
            );

            let syncNoticeHtml = '';
            if (isPending) {
              const pendingMsg =
                challengeApi.getOpenChallengeSyncCopy?.('transient') ||
                (isEs
                  ? 'Puntuación guardada localmente — aún no se pudo conectar con la clasificación.'
                  : 'Score saved locally — couldn’t reach the leaderboard yet.');
              syncNoticeHtml =
                `<div class="fa-modal-oc-sync-notice is-pending" role="status">` +
                `<span class="fa-modal-oc-sync-text">${escapeStatsHtml(pendingMsg)}</span>` +
                `<button id="fa-open-challenge-retry-btn" type="button" class="fa-oc-retry-btn">${faIconSvg(ICON_ROTATE_RIGHT, 14)}<span>${escapeStatsHtml(retryLabel)}</span></button>` +
                `</div>`;
            } else if (isTerminalErr) {
              const errMsg =
                syncResult?.message ||
                challengeApi.getOpenChallengeSyncCopy?.(errCode) ||
                (isEs
                  ? 'No se pudo añadir tu puntuación a la clasificación.'
                  : 'Your score couldn’t be added to the leaderboard.');
              syncNoticeHtml =
                `<div class="fa-modal-oc-sync-notice is-error" role="alert">` +
                `${faIconSvg(ICON_WARNING, 15, 'shrink-0')}` +
                `<span class="fa-modal-oc-sync-text">${escapeStatsHtml(errMsg)}</span>` +
                `</div>`;
            }

            ocEl.className = `fa-modal-open-challenge is-active${isPending ? ' is-pending-sync' : isTerminalErr ? ' is-sync-error' : ''}`;
            ocEl.innerHTML =
              `<div class="fa-modal-oc-head">` +
              `<span class="fa-modal-oc-badge${isPending ? ' is-pending' : ''}">${faIconSvg(isPending ? ICON_WARNING : ICON_EMOJI_EVENTS, 15)}<span>${escapeStatsHtml(rankLabel)}</span></span>` +
              `<span class="fa-modal-oc-sub">${escapeStatsHtml(creatorSub)}</span>` +
              `</div>` +
              syncNoticeHtml +
              `<div class="fa-modal-oc-actions">` +
              `<button id="fa-open-challenge-view-board-btn" type="button" class="fa-modal-oc-btn fa-modal-oc-btn--primary">${faIconSvg(ICON_LEADERBOARD, 15)}<span>${escapeStatsHtml(boardLabel)}</span></button>` +
              `<button id="fa-open-challenge-image-btn" type="button" class="fa-modal-oc-btn">${faIconSvg(ICON_DOWNLOAD, 15)}<span>${escapeStatsHtml(ocImageLabel)}</span></button>` +
              `<button id="fa-open-challenge-copy-link-btn" type="button" class="fa-modal-oc-btn">${faIconSvg(ICON_LINK, 15)}<span>${escapeStatsHtml(copyLabel)}</span></button>` +
              `</div>`;

            const retryBtn = qId(ocEl, 'fa-open-challenge-retry-btn');
            if (retryBtn) {
              retryBtn.onclick = () => {
                retryBtn.disabled = true;
                retryBtn.innerHTML = `${faIconSvg(ICON_ROTATE_RIGHT, 14)}<span>${escapeStatsHtml(uiT('oc_retrying', isEs ? 'Sincronizando...' : 'Syncing...'))}</span>`;
                Promise.resolve(
                  challengeApi.retryPendingOpenChallengeSync?.(challenge.id, {
                    method: 'manual_retry',
                    shareSurface: 'end_modal',
                  })
                )
                  .then((res) => {
                    if (res?.status === 'success' && res.challenge) {
                      challengeApi.renderOpenChallengeBanner?.(res.challenge);
                      drawActiveCard(res.challenge, res);
                      window.FootyUI?.toast?.(
                        uiT(
                          'oc_sync_success',
                          isEs
                            ? '¡Puntuación sincronizada en la clasificación!'
                            : 'Score synced to the leaderboard!'
                        )
                      );
                    } else {
                      drawActiveCard(res?.challenge || challenge, res);
                      window.FootyUI?.toast?.(
                        res?.terminal
                          ? res.message
                          : uiT(
                              'oc_sync_still_pending',
                              isEs
                                ? 'Aún no se pudo sincronizar. Mantendremos tu puntuación en cola.'
                                : 'Still couldn’t sync. We’ll keep your score queued.'
                            )
                      );
                    }
                  })
                  .catch(() => drawActiveCard(challenge));
              };
            }

            const viewBtn = qId(ocEl, 'fa-open-challenge-view-board-btn');
            if (viewBtn) {
              viewBtn.onclick = () => {
                challengeApi.openOpenChallengeModal({
                  mode: 'dashboard',
                  challenge: runtimeState.activeOpenChallenge || challenge,
                  triggerEl: viewBtn,
                  shareSurface: 'end_modal',
                });
              };
            }
            const ocImgBtn = qId(ocEl, 'fa-open-challenge-image-btn');
            if (ocImgBtn) {
              ocImgBtn.onclick = (e) => {
                e?.preventDefault?.();
                if (ocImgBtn.disabled) return;
                const defaultHtml = ocImgBtn.innerHTML;
                const waitLabel = uiT('img_wait', isEs ? 'CREANDO...' : 'CREATING...');
                const savedLabel = uiT('img_saved', isEs ? '¡LISTO!' : 'SAVED!');
                ocImgBtn.disabled = true;
                ocImgBtn.innerHTML = `${faIconSvg(ICON_DOWNLOAD, 15)}<span>${escapeStatsHtml(waitLabel)}</span>`;
                const latestChallenge = runtimeState.activeOpenChallenge || challenge;
                Promise.resolve(
                  window.FootyUI?.shareOpenChallengeImage?.({
                    challenge: latestChallenge,
                    shareSurface: 'end_modal',
                  })
                )
                  .then((res) => {
                    if (
                      res &&
                      (res.method === 'web_share_image' ||
                        (res.method === 'image_download' && res.downloaded !== false))
                    ) {
                      ocImgBtn.innerHTML = `${faIconSvg(ICON_DOWNLOAD, 15)}<span>${escapeStatsHtml(savedLabel)}</span>`;
                      setTimeout(() => {
                        ocImgBtn.innerHTML = defaultHtml;
                        ocImgBtn.disabled = false;
                      }, 1400);
                    } else {
                      ocImgBtn.innerHTML = defaultHtml;
                      ocImgBtn.disabled = false;
                    }
                  })
                  .catch(() => {
                    ocImgBtn.innerHTML = defaultHtml;
                    ocImgBtn.disabled = false;
                  });
              };
            }
            const copyBtn = qId(ocEl, 'fa-open-challenge-copy-link-btn');
            if (copyBtn) {
              copyBtn.onclick = () => {
                const shareUrl = challengeApi.buildOpenChallengeUrl(challenge.id, challenge);
                Promise.resolve(challengeApi.copyTextToClipboard?.(shareUrl)).then((copied) => {
                  if (copied) {
                    trackEvent('open_challenge_shared', {
                      gameId: challenge.gameId || activeGameId,
                      puzzleNum: challenge.puzzleNum || resolvedPuzzleNum,
                      challenge_id: challenge.id,
                      method: 'clipboard',
                      share_channel: 'copy_link',
                      share_surface: 'end_modal',
                      shareUrl,
                      extraDetails: `challenge_id: ${challenge.id} | share_channel: copy_link | share_surface: end_modal`,
                    });
                  }
                  window.FootyUI?.toast?.(challengeApi.getOpenChallengeCopyToast?.(copied));
                });
              };
            }
          };

          if (activeOc) {
            drawActiveCard(activeOc);
            const alreadySubmitted = Boolean(challengeApi.hasSubmittedOpenChallenge?.(activeOc.id));
            if (
              opts.score !== undefined &&
              ocSubmittedForId !== activeOc.id &&
              !(isRestore && alreadySubmitted)
            ) {
              ocSubmittedForId = activeOc.id;
              const entryPayload = {
                score: opts.score,
                maxScore: opts.maxScore ?? 10,
                lives: opts.lives ?? 0,
                won: Boolean(opts.won),
                outcome,
                rarityScore: opts.rarityScore,
                solveTimeSec: resolvedSolveTimeSec,
                attempts: opts.attempts,
              };
              Promise.resolve(challengeApi.submitOpenChallengeEntry(activeOc.id, entryPayload))
                .then((res) => {
                  if (res?.status === 'success' && res.challenge) {
                    challengeApi.renderOpenChallengeBanner?.(res.challenge);
                    drawActiveCard(res.challenge, res);
                  } else if (res?.status === 'pending_sync' || res?.terminal) {
                    drawActiveCard(res.challenge || activeOc, res);
                    if (res?.status === 'pending_sync') {
                      window.FootyUI?.toast?.(
                        uiT(
                          'oc_submit_unsynced',
                          isEs
                            ? 'Puntuación guardada en este dispositivo, pero no se pudo sincronizar con la clasificación en vivo.'
                            : "Score saved on this device, but couldn't sync to the live leaderboard right now."
                        ),
                        'error'
                      );
                    }
                  }
                })
                .catch(() => {});
            }
          } else {
            const createLabel = uiT(
              'oc_modal_create_cta',
              isEs ? 'Crear Reto Abierto' : 'Create Open Challenge'
            );
            ocEl.className = 'fa-modal-open-challenge is-cta';
            ocEl.innerHTML =
              `<button id="fa-open-challenge-create-btn" type="button" class="fa-modal-oc-create-btn">` +
              `${faIconSvg(ICON_EMOJI_EVENTS, 16)}<span>${escapeStatsHtml(createLabel)}</span>` +
              `</button>`;
            const createBtn = qId(ocEl, 'fa-open-challenge-create-btn');
            if (createBtn) {
              createBtn.onclick = () => {
                const openFn = (api) =>
                  api?.openOpenChallengeModal?.({
                    mode: 'create',
                    gameId: activeGameId,
                    puzzleNum: resolvedPuzzleNum,
                    leagueSlug: meta.leagueSlug,
                    triggerEl: createBtn,
                    entrySource: 'end_modal',
                    initialEntry:
                      opts.score !== undefined
                        ? {
                            score: opts.score,
                            maxScore: opts.maxScore ?? 10,
                            lives: opts.lives ?? 0,
                            won: Boolean(opts.won),
                            outcome,
                            rarityScore: opts.rarityScore,
                            solveTimeSec: resolvedSolveTimeSec,
                            attempts: opts.attempts,
                          }
                        : null,
                  });
                if (challengeApi?.openOpenChallengeModal) {
                  openFn(challengeApi);
                } else {
                  window.FootyUI?._loadChallenge?.()
                    .then(openFn)
                    .catch(() => {});
                }
              };
            }
          }
        } catch (_) {}
      };

      const syncChallengeCards = (challengeApi) => {
        if (!challengeApi || !isChallengeRenderCurrent()) return;
        renderH2HComparison(challengeApi);
        renderOpenChallengeCard(challengeApi);
      };
      currentRefreshCallback = syncChallengeCards;
      runtimeState.refreshModalChallengeCards = syncChallengeCards;

      if (window.FootyUI?._challengeApi) {
        renderOpenChallengeCard(window.FootyUI._challengeApi);
      } else if (runtimeState.activeOpenChallenge) {
        window.FootyUI?._loadChallenge?.()
          .then((api) => {
            if (api && isChallengeRenderCurrent()) renderOpenChallengeCard(api);
          })
          .catch(() => {});
      } else {
        renderOpenChallengeCard(null);
      }

      if (runtimeState.challengeInitPromise) {
        Promise.resolve(runtimeState.challengeInitPromise)
          .then((api) => {
            if (api) syncChallengeCards(api);
          })
          .catch(() => {});
      }

      // Global Daily Leaderboard post-game opt-in prompt / auto-sync (daily games only)
      try {
        const existingLbEl = modal?.querySelector?.('#fa-modal-daily-lb');
        const isEligibleDaily =
          !opts.isBackInTime &&
          !meta.isBackInTime &&
          !meta.leagueSlug &&
          !window.FootyLeagueMode?.active &&
          !opts.isPassAndPlay &&
          !window.FootyPassAndPlay?.isActive?.() &&
          !window.FootyPassAndPlay?.active &&
          Boolean(activeGameId && activeGameId !== 'lobby');
        if (isEligibleDaily && modal) {
          let lbEl = existingLbEl;
          if (!lbEl && typeof document !== 'undefined') {
            lbEl = $el('div');
            lbEl.id = 'fa-modal-daily-lb';
            const ocNode = modal.querySelector?.('#fa-modal-open-challenge');
            if (ocNode?.parentNode) {
              ocNode.parentNode.insertBefore(lbEl, ocNode.nextSibling || null);
            } else {
              const panel =
                modal.querySelector?.('.fa-modal-panel') || modal.firstElementChild || modal;
              panel.appendChild(lbEl);
            }
          }
          if (lbEl) {
            const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
            if (isOnline) {
              lbEl.classList?.remove?.('hidden');
              window.FootyUI?.renderPostGameLeaderboardCard?.(lbEl, {
                lang,
                gameId: activeGameId,
                score: opts.score,
                maxScore: opts.maxScore,
                won: Boolean(opts.won || outcome === 'win'),
                isRestore,
              });
            } else {
              lbEl.classList?.add?.('hidden');
              lbEl.innerHTML = '';
            }
          }
        } else if (existingLbEl) {
          existingLbEl.classList?.add?.('hidden');
          existingLbEl.innerHTML = '';
        }
      } catch (_) {}

      const bindShare = (btn, fn) => {
        if (btn)
          btn.onclick = (e) => {
            e.preventDefault();
            fn(e);
          };
      };

      const openPngPreviewSheet = (triggerEl) => {
        if (!modalCard || typeof document.createElement !== 'function') {
          window.FootyUI?.shareImage?.({ ...opts, shareSurface: 'result_modal_image_btn' });
          return;
        }

        const previewTitle = uiT('png_preview_title', isEs ? 'TU TARJETA' : 'YOUR SHARE CARD');
        const loadingLabel = uiT(
          'png_preview_loading',
          isEs ? 'Generando tarjeta PNG…' : 'Rendering PNG scorecard…'
        );
        const saveLabel = uiT('png_save_btn', isEs ? 'GUARDAR PNG' : 'SAVE PNG');
        const shareImgLabel = uiT('png_share_btn', isEs ? 'COMPARTIR IMAGEN' : 'SHARE IMAGE');
        const closeAria = uiT(
          'png_preview_close',
          isEs ? 'Cerrar vista previa PNG' : 'Close PNG preview'
        );
        const errLabel = uiT('img_err', isEs ? 'Error PNG.' : 'PNG error.');

        let sheet = $id('fa-png-preview-sheet');
        if (sheet && !sheet.classList?.contains?.('hidden') && triggerEl === imageBtn) {
          sheet.classList?.add?.('hidden');
          triggerEl?.focus?.();
          return;
        }

        if (!sheet) {
          sheet = ensureBox(
            'fa-png-preview-sheet',
            'fa-png-preview-sheet',
            inCard(shareActionRow) ? shareActionRow : null
          );
        }
        if (modalCard.insertBefore && inCard(emojiPreviewEl)) {
          modalCard.insertBefore(sheet, emojiPreviewEl.nextSibling || null);
        }

        sheet.classList?.remove?.('hidden');
        sheet.setAttribute?.('role', 'region');
        sheet.setAttribute?.('aria-label', previewTitle);
        sheet.setAttribute?.('aria-busy', 'true');
        sheet.innerHTML =
          `<div class="fa-png-preview-head">` +
          `<h3 class="fa-png-preview-title">${escapeStatsHtml(previewTitle)}</h3>` +
          `<button id="fa-png-close-btn" type="button" class="fa-png-preview-close" aria-label="${escapeStatsHtml(closeAria)}"><span aria-hidden="true">×</span></button>` +
          `</div>` +
          `<div class="fa-png-preview-body">` +
          `<div id="fa-png-preview-stage" class="fa-png-preview-stage"><div class="fa-png-preview-loading">${escapeStatsHtml(loadingLabel)}</div></div>` +
          `<div class="fa-png-preview-actions">` +
          `<button id="fa-png-save-btn" type="button" class="fa-png-preview-btn fa-png-preview-btn--save" disabled>${escapeStatsHtml(saveLabel)}</button>` +
          `<button id="fa-png-share-btn" type="button" class="fa-png-preview-btn fa-png-preview-btn--share" disabled>${escapeStatsHtml(shareImgLabel)}</button>` +
          `</div>` +
          `</div>`;

        const closeBtn = qId(sheet, 'fa-png-close-btn');
        if (closeBtn) {
          closeBtn.onclick = (e) => {
            e?.preventDefault?.();
            sheet.classList?.add?.('hidden');
            triggerEl?.focus?.();
          };
        }

        if (typeof window.FootyUI?.renderScorecardPreview !== 'function') {
          sheet.setAttribute?.('aria-busy', 'false');
          window.FootyUI?.shareImage?.({ ...opts, shareSurface: 'result_modal_image_btn' });
          return;
        }

        Promise.resolve(
          window.FootyUI.renderScorecardPreview({ ...opts, shareSurface: 'result_modal_image_btn' })
        )
          .then((preview) => {
            sheet.setAttribute?.('aria-busy', 'false');
            const stage = qId(sheet, 'fa-png-preview-stage');
            const saveBtn = qId(sheet, 'fa-png-save-btn');
            const shareImgBtn = qId(sheet, 'fa-png-share-btn');
            if (!preview || !preview.dataUrl) {
              if (stage) {
                stage.innerHTML = `<div class="fa-png-preview-loading">${escapeStatsHtml(errLabel)}</div>`;
              }
              return;
            }
            if (stage) {
              const imgAlt = preview.title || previewTitle;
              stage.innerHTML = `<img class="fa-png-preview-img" src="${preview.dataUrl}" alt="${escapeStatsHtml(imgAlt)}" />`;
            }
            if (saveBtn) {
              saveBtn.disabled = false;
              saveBtn.onclick = (e) => {
                e?.preventDefault?.();
                if (saveBtn.disabled) return;
                saveBtn.disabled = true;
                Promise.resolve(preview.savePng())
                  .catch(() => {})
                  .finally(() => {
                    saveBtn.disabled = false;
                  });
              };
            }
            if (shareImgBtn) {
              shareImgBtn.disabled = false;
              shareImgBtn.onclick = (e) => {
                e?.preventDefault?.();
                if (shareImgBtn.disabled) return;
                shareImgBtn.disabled = true;
                Promise.resolve(preview.sharePng())
                  .catch(() => {})
                  .finally(() => {
                    shareImgBtn.disabled = false;
                  });
              };
            }
          })
          .catch(() => {
            sheet.setAttribute?.('aria-busy', 'false');
            const stage = qId(sheet, 'fa-png-preview-stage');
            if (stage) {
              stage.innerHTML = `<div class="fa-png-preview-loading">${escapeStatsHtml(errLabel)}</div>`;
            }
            window.FootyUI?.toast?.(errLabel, 'error');
          });
      };

      const pngReadyBadgeBtn = emojiPreviewEl?.querySelector?.('.fa-png-ready-badge');
      if (pngReadyBadgeBtn) {
        pngReadyBadgeBtn.onclick = (e) => {
          e?.preventDefault?.();
          e?.stopPropagation?.();
          openPngPreviewSheet(pngReadyBadgeBtn);
        };
      }

      bindShare(waBtn, () =>
        window.FootyUI?.shareWhatsApp?.({ ...opts, shareSurface: 'result_modal_whatsapp_btn' })
      );
      bindShare(xBtn, () =>
        window.FootyUI?.shareX?.({ ...opts, shareSurface: 'result_modal_x_btn' })
      );
      bindShare(copyBtn, () =>
        window.FootyUI?.share?.({
          ...opts,
          forceClipboard: true,
          shareSurface: 'result_modal_copy_btn',
        })
      );
      bindShare(imageBtn, () => openPngPreviewSheet(imageBtn));
      bindShare(shareBtn, () =>
        window.FootyUI?.share?.({ ...opts, shareSurface: 'result_modal_share_btn' })
      );

      // Daily Progress Bar + Primary Next-Game CTA (or League Pack Progress + Next League Puzzle CTA)
      // Paired inside #fa-modal-action-zone directly after stats/rarity so both stay above the fold
      try {
        clearDailyCountdown();
        if (modal && modalCard && typeof document.createElement === 'function') {
          const actionAnchor =
            rarityRow && inCard(rarityRow) && !rarityRow.classList?.contains('hidden')
              ? rarityRow
              : statsBox && inCard(statsBox)
                ? statsBox
                : null;
          let actionZone = $id('fa-modal-action-zone');
          if (!actionZone) {
            actionZone = $el('section');
            actionZone.id = 'fa-modal-action-zone';
            actionZone.className = 'fa-modal-action-zone';
          }
          actionZone.setAttribute?.(
            'aria-label',
            activeLeague
              ? uiT(
                  'modal_league_action_zone_label',
                  isEs ? 'Progreso del pack y siguiente juego' : 'Pack progress and next puzzle'
                )
              : uiT(
                  'modal_action_zone_label',
                  isEs ? 'Progreso diario y siguiente juego' : 'Daily progress and next puzzle'
                )
          );
          if (actionAnchor) {
            placeAfter(modalCard, actionZone, actionAnchor);
          } else if (!inCard(actionZone)) {
            const fallbackBefore = inCard(emojiPreviewEl)
              ? emojiPreviewEl
              : inCard(shareActionRow)
                ? shareActionRow
                : null;
            if (modalCard.insertBefore && fallbackBefore) {
              modalCard.insertBefore(actionZone, fallbackBefore);
            } else {
              modalCard.appendChild?.(actionZone);
            }
          }

          let milestoneEl = $id('fa-modal-milestone-banner');
          const explicitUnlocks = Array.isArray(opts.newlyUnlockedMilestones)
            ? opts.newlyUnlockedMilestones
            : null;
          const pendingUnlocks =
            explicitUnlocks ||
            (!activeLeague && !opts.isBackInTime && !isRestore
              ? consumeLastMilestoneUnlocks()
              : []);
          if (pendingUnlocks.length > 0 && !activeLeague) {
            const primary = pendingUnlocks[0];
            const copy = getMilestoneCopy(primary, {
              lang: isEs ? 'es' : 'en',
              cleanSweepCount: primary.cleanSweepCount,
            });
            const eyebrow = uiT('m_eb', isEs ? 'LOGRO DESBLOQUEADO' : 'MILESTONE UNLOCKED');
            const shareBadgeLbl = uiT('m_sb', isEs ? 'Compartir Logro' : 'Share Badge');
            const moreCount = pendingUnlocks.length - 1;
            const morePillHtml =
              moreCount > 0 ? `<span class="fa-milestone-more-pill">+${moreCount}</span>` : '';
            const accentCls = primary.accent === 'amber' ? ' is-amber' : ' is-green';
            if (!milestoneEl) {
              milestoneEl = $el('div');
              milestoneEl.id = 'fa-modal-milestone-banner';
            }
            milestoneEl.setAttribute?.('role', 'status');
            milestoneEl.setAttribute?.('aria-live', 'polite');
            milestoneEl.setAttribute?.('data-badge-id', primary.id);
            milestoneEl.className = `fa-modal-milestone-banner${accentCls}${suppressMotion ? ' is-static' : ''}`;
            milestoneEl.innerHTML =
              `<div class="fa-milestone-banner-main">` +
              `<div class="fa-milestone-banner-emblem${accentCls}">${getMilestoneIconSvg(primary.icon, 22)}</div>` +
              `<div class="fa-milestone-banner-copy">` +
              `<span class="fa-milestone-banner-eyebrow">${escapeStatsHtml(eyebrow)}${morePillHtml}</span>` +
              `<strong class="font-headline fa-milestone-banner-title">${escapeStatsHtml(copy.title)}</strong>` +
              `<span class="fa-milestone-banner-sub">${escapeStatsHtml(copy.criteria)}</span>` +
              `</div></div>` +
              `<button id="fa-modal-milestone-share-btn" type="button" class="fa-milestone-banner-share-btn" data-share-badge="${escapeStatsHtml(primary.id)}">${escapeStatsHtml(shareBadgeLbl)}</button>`;
            if (milestoneEl.parentElement !== actionZone) {
              actionZone.insertBefore?.(milestoneEl, actionZone.firstChild || null);
            }
            const msShareBtn = qId(milestoneEl, 'fa-modal-milestone-share-btn');
            if (msShareBtn) {
              msShareBtn.onclick = () => {
                if (msShareBtn.disabled) return;
                const prevText = msShareBtn.textContent;
                msShareBtn.disabled = true;
                msShareBtn.textContent = uiT('img_wait', isEs ? 'CREANDO...' : 'CREATING...');
                Promise.resolve(
                  shareMilestoneCard(primary, {
                    lang: isEs ? 'es' : 'en',
                    shareSurface: 'end_modal',
                  })
                )
                  .then((res) => {
                    if (res && res.method !== 'error' && res.method !== 'cancelled') {
                      msShareBtn.textContent = uiT('img_saved', isEs ? '¡LISTO!' : 'SAVED!');
                      setTimeout(() => {
                        msShareBtn.textContent = prevText;
                        msShareBtn.disabled = false;
                      }, 1400);
                    } else {
                      msShareBtn.textContent = prevText;
                      msShareBtn.disabled = false;
                    }
                  })
                  .catch(() => {
                    msShareBtn.textContent = prevText;
                    msShareBtn.disabled = false;
                  });
              };
            }
          } else if (milestoneEl) {
            milestoneEl.remove?.();
          }

          let progressEl = $id('fa-modal-daily-progress');
          if (!progressEl) {
            progressEl = $el('div');
            progressEl.id = 'fa-modal-daily-progress';
            progressEl.className = 'fa-modal-daily-progress';
          }
          if (progressEl.parentElement !== actionZone) {
            actionZone.appendChild?.(progressEl);
          }

          let ctaWrap = $id('fa-modal-next-game-wrap');
          if (!ctaWrap) {
            ctaWrap = $el('div');
            ctaWrap.id = 'fa-modal-next-game-wrap';
            ctaWrap.className = 'fa-modal-next-cta-wrap';
          }
          if (ctaWrap.parentElement !== actionZone) {
            actionZone.appendChild?.(ctaWrap);
          }

          // Keep async community benchmark and GIF strictly below the action zone (zero shift on CTA)
          if (inCard(actionZone)) {
            if (benchBox && benchBox !== modalCard) {
              placeAfter(modalCard, benchBox, actionZone);
            }
            if (gifContainer && gifContainer !== modalCard) {
              placeAfter(modalCard, gifContainer, inCard(benchBox) ? benchBox : actionZone);
            }
          }

          const renderBar = (label, rightHtml, ariaLabel, max, val, pct) =>
            `<div class="fa-modal-daily-progress-header"><span class="fa-modal-daily-progress-count">${label}</span>` +
            `<span class="fa-modal-daily-progress-reset">${rightHtml}</span></div>` +
            `<div class="fa-modal-daily-progress-track"><div class="fa-modal-daily-progress-fill" role="progressbar" aria-label="${ariaLabel}" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${val}" style="width: ${pct}%;"></div></div>`;
          const renderCta = (id, href, attr, title, pill) =>
            `<a id="${id}" href="${href}" class="fa-modal-next-cta" ${attr}><span class="fa-modal-next-cta-title">${title}</span><span class="fa-modal-next-cta-pill"><span>${pill}</span>${faIconSvg(ICON_ARROW_FORWARD, 15, 'fa-modal-next-cta-arrow shrink-0')}</span></a>`;
          const formatLeft = (n) =>
            n === 1
              ? uiT('daily_left_one', isEs ? '1 RESTANTE' : '1 LEFT')
              : uiT('daily_left_count', { count: n }, isEs ? `${n} RESTANTES` : `${n} LEFT`);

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
                  : Object.keys(getActiveLobbyState()?.stats?.history || {}).filter(
                      (k) => !k.startsWith('bit_')
                    ).length
              )
            );
            const remaining = Math.max(0, total - solved);
            const isPackComplete = Boolean(p.allCompleted) || remaining === 0;
            const progressText = isPackComplete
              ? uiT(
                  'league_pack_complete',
                  { league: leagueName, completed: solved, total },
                  isEs ? `${leagueName} · PACK COMPLETADO` : `${leagueName} · PACK COMPLETE`
                )
              : uiT(
                  'league_pack_progress_played',
                  { league: leagueName, completed: solved, total },
                  isEs
                    ? `${leagueName} · ${solved} / ${total} JUGADOS`
                    : `${leagueName} · ${solved} / ${total} PLAYED`
                );
            const progressRightLabel = isPackComplete
              ? `${solved} / ${total}`
              : uiT('league_pack_progress_label', isEs ? 'PROGRESO DEL PACK' : 'PACK PROGRESS');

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
            const hubLabel = uiT(
              'league_back_to_hub',
              { league: leagueName },
              isEs ? `VOLVER AL HUB DE ${leagueName}` : `BACK TO ${leagueName} HUB`
            );
            const dailyLabel = uiT(
              'league_play_daily_puzzle',
              isEs ? 'JUGAR RETO DIARIO' : 'PLAY DAILY PUZZLE'
            );
            const leagueAttr = `data-league="${escapeStatsHtml(slug)}"`;
            const nextHref =
              p.nextHref ??
              activeLeague.nextHref ??
              (remaining && activeGameId && slug && activeLeague.index + 1 < total
                ? `${activeGameId}.html?league=${encodeURIComponent(slug)}&p=${activeLeague.index + 2}`
                : null);
            const hrefPageMatch =
              typeof nextHref === 'string' ? nextHref.match(/[?&]p=(\d+)/i) : null;
            const posIdx = (n) => (typeof n === 'number' && n >= 0 ? n + 1 : null);
            const nextNum =
              posIdx(p.nextIndex) ??
              (hrefPageMatch ? parseInt(hrefPageMatch[1], 10) : null) ??
              posIdx(activeLeague.nextIndex) ??
              (typeof activeLeague.index === 'number' && activeLeague.index + 1 < total
                ? activeLeague.index + 2
                : null);

            const bindLeagueCta = (elId, ev, toGame, extra) => {
              qId(ctaWrap, elId)?.addEventListener?.('click', () => {
                trackEvent(ev, {
                  from_game: activeGameId || 'unknown',
                  to_game: toGame,
                  league_id: slug,
                  locale: lang,
                  extraDetails: `${extra} | pack_completed: ${solved}/${total}`,
                });
              });
            };

            if (!isPackComplete && remaining && nextHref) {
              const playNextTitle = nextNum
                ? uiT(
                    'league_play_next',
                    { league: leagueName, num: nextNum },
                    isEs
                      ? `SIGUIENTE: ${leagueName} #${nextNum}`
                      : `PLAY NEXT: ${leagueName} #${nextNum}`
                  )
                : uiT(
                    'play_next_game',
                    { game: leagueName },
                    isEs ? `SIGUIENTE: ${leagueName}` : `PLAY NEXT: ${leagueName}`
                  );
              const leftText = formatLeft(remaining);

              ctaWrap.innerHTML =
                renderCta(
                  'fa-modal-next-league-cta',
                  escapeStatsHtml(nextHref),
                  leagueAttr,
                  playNextTitle,
                  leftText
                ) +
                `<a id="fa-modal-league-hub-link" href="${hubUrl}" class="fa-modal-league-hub-link" ${leagueAttr}>${faIconSvg(ICON_ARROW_BACK, 14)}<span>${hubLabel}</span></a>`;

              bindLeagueCta(
                'fa-modal-next-league-cta',
                'league_next_puzzle_cta_click',
                activeGameId || 'unknown',
                `surface: end_modal | next_puzzle: ${nextNum || ''}`
              );
              bindLeagueCta(
                'fa-modal-league-hub-link',
                'league_hub_cta_click',
                'leagues',
                'surface: end_modal_secondary'
              );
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

              bindLeagueCta(
                'fa-modal-league-hub-cta',
                'league_hub_cta_click',
                'leagues',
                'surface: end_modal'
              );
              bindLeagueCta(
                'fa-modal-league-daily-link',
                'league_daily_cta_click',
                activeGameId || 'unknown',
                'surface: end_modal_secondary'
              );
            }
          } else {
            const renderDailyProgressSection = (initialSnap) => {
              if (typeof stopDailyCountdown === 'function') {
                try {
                  stopDailyCountdown();
                } catch (_) {}
                stopDailyCountdown = null;
              }
              const snapshot = initialSnap || FootyDailyProgress.getSnapshot(snapshotOpts());
              const isDailySweep = Boolean(snapshot.allCompleted);

              const playedLabel = isDailySweep
                ? isEs
                  ? `PLENO DIARIO ${snapshot.completed}/${snapshot.total}`
                  : `DAILY SWEEP ${snapshot.completed}/${snapshot.total}`
                : uiT(
                    'daily_progress_played',
                    { completed: snapshot.completed, total: snapshot.total },
                    `${snapshot.completed} / ${snapshot.total} PLAYED TODAY`
                  );
              const resetLabel = uiT('daily_reset_in', 'NEXT RESET IN');
              const reminderLabel = uiT(
                'rem_cta',
                isEs ? 'Recordatorio Diario' : 'Set Daily Reminder'
              );
              const initialCountdown = FootyDailyProgress.formatUtcCountdown();

              progressEl.classList?.[isDailySweep ? 'add' : 'remove']?.('is-daily-sweep');
              progressEl.classList?.[isDailySweep && suppressMotion ? 'add' : 'remove']?.(
                'is-daily-sweep-static'
              );
              shareBtn?.classList?.[isDailySweep ? 'add' : 'remove']?.('is-daily-sweep-primary');

              const resetGroupHtml =
                `<span class="fa-modal-reset-group">${resetLabel} <span id="fa-modal-reset-timer" class="fa-modal-reset-timer">${initialCountdown}</span>` +
                `<button type="button" id="fa-modal-reminder-btn" class="fa-modal-reminder-btn">${faIconSvg(ICON_BELL, 12, 'shrink-0')}<span>${escapeStatsHtml(reminderLabel)}</span></button></span>`;

              if (isDailySweep) {
                const segCount = Math.max(1, snapshot.total || 12);
                const sweepSegmentsHtml = Array.from(
                  { length: segCount },
                  () => '<span class="fa-modal-sweep-seg" aria-hidden="true"></span>'
                ).join('');
                progressEl.innerHTML =
                  `<div class="fa-modal-daily-progress-header fa-modal-sweep-header">` +
                  `<span class="fa-modal-daily-progress-count fa-modal-sweep-title">${faIconSvg(ICON_EMOJI_EVENTS, 16, 'fa-daily-sweep-icon shrink-0')}<span>${escapeStatsHtml(playedLabel)}</span></span>` +
                  `<span class="fa-modal-daily-progress-reset">${resetGroupHtml}</span></div>` +
                  `<div class="fa-modal-sweep-segments" role="progressbar" aria-label="${escapeStatsHtml(playedLabel)}" aria-valuemin="0" aria-valuemax="${snapshot.total}" aria-valuenow="${snapshot.completed}">${sweepSegmentsHtml}</div>`;
              } else {
                progressEl.innerHTML = renderBar(
                  playedLabel,
                  resetGroupHtml,
                  playedLabel,
                  snapshot.total,
                  snapshot.completed,
                  snapshot.percent
                );
              }

              const timerEl = qId(progressEl, 'fa-modal-reset-timer');
              if (timerEl) {
                stopDailyCountdown = FootyDailyProgress.startUtcCountdown(
                  (formatted) => {
                    timerEl.textContent = formatted;
                  },
                  1000,
                  () => {
                    statusByGameId.clear();
                    renderDailyProgressSection(null);
                  }
                );
              }

              const reminderBtn = qId(progressEl, 'fa-modal-reminder-btn');
              reminderBtn?.addEventListener?.('click', () => {
                trackEvent('reminder_cta_click', {
                  from_game: activeGameId || 'unknown',
                  daily_completed: snapshot.completed,
                  locale: snapshot.locale,
                });
                window.FootyUI?.openSettingsModal?.(reminderBtn);
              });

              const bindDailyCta = (id, ev, to) =>
                qId(ctaWrap, id)?.addEventListener?.('click', () =>
                  trackEvent(ev, {
                    from_game: activeGameId || 'unknown',
                    to_game: to,
                    daily_completed: snapshot.completed,
                    locale: snapshot.locale,
                  })
                );

              if (!snapshot.allCompleted && snapshot.nextGame) {
                const nextGame = snapshot.nextGame;
                const playNextText = uiT(
                  'play_next_game',
                  { game: nextGame.title },
                  `PLAY NEXT: ${nextGame.title}`
                );
                const leftText = formatLeft(snapshot.remaining);

                ctaWrap.innerHTML = renderCta(
                  'fa-modal-next-game-cta',
                  nextGame.url,
                  `data-game-id="${nextGame.id}"`,
                  playNextText,
                  leftText
                );
                bindDailyCta('fa-modal-next-game-cta', 'next_game_cta_click', nextGame.id);
              } else if (snapshot.allCompleted) {
                const hubUrl = FootyDailyProgress.resolveHubUrl({ context: 'game', lang });
                const allDoneText = uiT('daily_all_done_cta', 'ALL DONE — BACK TO HUB');
                ctaWrap.innerHTML = `<a id="fa-modal-all-done-cta" href="${hubUrl}" class="fa-modal-all-done-cta">${faIconSvg(ICON_HOME, 16)}<span>${allDoneText}</span></a>`;
                bindDailyCta(
                  'fa-modal-all-done-cta',
                  'all_done_hub_cta_click',
                  snapshot.league ? 'leagues' : 'lobby'
                );
              } else {
                ctaWrap.innerHTML = '';
              }
            };

            renderDailyProgressSection(dailySnapshot);
          }
        }
      } catch (_) {}

      // Back-in-time links
      if (cfg.backInTimeContainerId && opts.backInTimeLinks?.length) {
        const container = $id(cfg.backInTimeContainerId);
        if (container) {
          const bitBadgeLabels = {
            won: isEs ? 'Resuelto' : 'Solved',
            partial: isEs ? 'Parcial' : 'Partial',
            loss: isEs ? 'Fallado' : 'Missed',
            in_progress: isEs ? 'En curso' : 'In progress',
          };
          container.innerHTML = '';
          opts.backInTimeLinks.forEach((link, idx) => {
            const a = $el('a');
            const status = link.status || 'unplayed';
            const isToday = Boolean(link.isToday);
            const badgeText = bitBadgeLabels[status] || '';
            a.href = link.href;
            a.className = `fa-bit-link${isToday ? ' fa-bit-link--today' : ''}${badgeText ? ` fa-bit-link--${status}` : ''}`;
            const badgeHtml = badgeText
              ? `<span class="fa-bit-status fa-bit-status--${status}">${badgeText}</span>`
              : '';
            a.innerHTML = `${faIconSvg(ICON_HISTORY, 14)}<span>${link.label}</span>${badgeHtml}`;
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
            a.setAttribute?.('data-bit-status', status);
            if (isToday) a.setAttribute?.('data-bit-today', 'true');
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

  function confirmModal(opts) {
    const isEs = isSpanishLocale();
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
        announce: (...a) => FootyAnnouncer.announce(...a),
        FootyDialog,
        initBypassAndLandmarks,
        FootyStorage,
        initAccentColor,
        isSpanishLocale,
        getUrlSource,
        getDisplayMode,
        replayOfflineTelemetryQueue,
        remapEmojiGrid,
        todayStr,
        toast,
        notifyLoadError,
        getActiveGameMetadata,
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
        FootyDailyProgress,
        isNewGame,
        getGamePuzzleNum,
        getGamePuzzleDate,
        prefersReducedMotion,
        scrollToElement,
        FootyConsent,
      },
      api
    ));

    if (lazy) {
      for (const [load, names] of lazy) _bindLazy(ui, load, names);
    }

    global.FootyConsent = FootyConsent;

    const boot = () => {
      initBypassAndLandmarks();
      FootyAnnouncer.init();
      const daily = onPreBoot?.();
      initAnalyticsAndConsent();
      if (
        !FootyConsent.getConsent() &&
        /utm_medium=outreach_(?:email|social_dm|web_form)\b/i.test(global.location?.search || '')
      ) {
        onOutreach?.();
      }
      if (daily) trackEvent('page_view');
      (onFeedback || mountFeedbackTrigger)();
      if ($id('contact-form') || $id('report-bug-form')) onSupportForms?.();
      const sw = typeof navigator !== 'undefined' && navigator.serviceWorker;
      if (sw) {
        const regSW = () => sw.register('/sw.js').catch(() => {});
        if (document.readyState === 'complete') regSW();
        else global.addEventListener('load', regSW, { once: true });
      }
      onPwaInstall?.();
      initLanguageSwitcher();
      initDelegatedAnalyticsTracking();
      onAfterBoot?.(daily);
    };
    const rs = document.readyState;
    if (rs === 'loading' || (deferInteractive && rs === 'interactive')) {
      document.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  }

  // ── Module: src/footy-ui/js/gameplay-boot.js ──
  // Shared gameplay-only bootstrap helpers for ESM (index.js) and
  // compatibility IIFE (index-compat.js) UI entrypoints.
  // Keep this module excluded from shell.js, shell-compat.js, core.js, and
  // runtime-bootstrap.js so games/footy-shell.min.js adds 0 bytes.

  function hasSignal(searchRe, hashRe, prefixRe, globalObj = window, fallback) {
    try {
      const { hash = '', search = '' } = globalObj.location || {};
      if (searchRe.test(search) || hashRe.test(hash)) return true;
      const ss = globalObj.sessionStorage;
      if (ss?.length >= 0 && ss.key) {
        for (let i = 0; i < ss.length; i++) if (prefixRe.test(ss.key(i) || '')) return true;
      } else if (ss && fallback?.(prefixRe)) return true;
    } catch (_) {}
    return false;
  }

  function createAutoInitHowToPlay(
    resolveGameId,
    shouldAutoOpen,
    onAutoOpen,
    globalObj,
    fallbackSignal
  ) {
    return () => {
      const m = $id('how-to-play-modal');
      if (
        m &&
        !hasSignal(
          /[?&](?:oc(?:_rematch=1\b|=)|mode=(?:open-challenge|pass-and-play\b))/,
          /[#&]oc=/,
          /^fa_oc_scope_/,
          globalObj,
          fallbackSignal
        ) &&
        shouldAutoOpen(resolveGameId())
      ) {
        onAutoOpen(m);
      }
    };
  }

  function createAutoInitChallenge(onInit, globalObj, fallbackSignal) {
    return () =>
      hasSignal(
        /[?&](?:oc(?:_rematch=1\b|=)|c=|mode=open-challenge)/,
        /[#&](?:oc|c)=/,
        /^fa_(?:oc_scope|challenge)_/,
        globalObj,
        fallbackSignal
      )
        ? onInit()
        : null;
  }

  function mountOpenChallengeTrigger(showLobbyBtn, gameId, onOpen) {
    if (typeof document === 'undefined' || !gameId || gameId === 'lobby') return;
    const label = _tKey('oc_title', isSpanishLocale() ? 'Reto Abierto' : 'Open Challenge');
    for (const [anchor, id, cls, aria] of [
      [
        document.querySelector?.('header') && $id('how-to-play-btn'),
        'fa-open-challenge-btn',
        'fa-header-oc-btn',
        _tKey('oc_btn_aria', label),
      ],
      [showLobbyBtn && ($id('pnp-trigger-btn') || $id('give-up-btn')), 'fa-oc-lobby-btn'],
    ]) {
      const p = anchor?.parentNode;
      if (!p || $id(id)) continue;
      const s = cls ? 'header_btn' : 'lobby_btn';
      const b = createHeaderIconBtn(id, cls || '', aria || label, label, ICON_EMOJI_EVENTS, (el) =>
        onOpen({ triggerEl: el, shareSurface: s, entrySource: s })
      );
      if (!cls) {
        b.className = `fa-filter-chip ${id}`;
        b.innerHTML += `<span>${label}</span>`;
      }
      p.insertBefore(b, anchor.nextSibling || null);
    }
  }

  // ── Module: src/footy-ui/js/index-compat.js ──
  // Compatibility IIFE entrypoint for games/footy-ui.js.
  // Concatenated after all synchronous modules in FOOTY_UI_JS_MODULES by scripts/build_runtime.js.

  function initFootyUIRuntime(global) {
    const _te = (name) => (params) => trackEvent(name, params);
    const fallbackSignal = (prefixRe) =>
      Boolean(
        (prefixRe.test('fa_challenge_') && getActiveChallenge()) ||
        (prefixRe.test('fa_oc_scope_') && getActiveOpenChallenge())
      );
    const autoInitHowToPlay = createAutoInitHowToPlay(
      resolveOnboardingGameId,
      shouldAutoOpenHowToPlay,
      () => global.FootyUI?.initHowToPlay?.(),
      global,
      fallbackSignal
    );
    const autoInitChallenge = createAutoInitChallenge(
      () => {
        global.FootyUI?.initChallenge?.();
        global.FootyUI?.initOpenChallenge?.();
      },
      global,
      fallbackSignal
    );
    const _challengeApi = {
      getChallengeModeMeta,
      formatChallengeStats,
      getActiveChallenge,
      compareChallengeResults,
      getChallengeName,
      setChallengeName,
      normalizeOpenChallengeId,
      getOpenChallengeParticipantId,
      buildOpenChallengeUrl,
      rankOpenChallengeEntries,
      createOpenChallenge,
      fetchOpenChallenge,
      submitOpenChallengeEntry,
      hasSubmittedOpenChallenge,
      getOpenChallengeSyncState,
      retryPendingOpenChallengeSync,
      getOpenChallengeSyncCopy,
      copyTextToClipboard,
      getOpenChallengeCopyToast,
      getActiveOpenChallenge,
      renderOpenChallengeBanner,
      resolveOpenChallengeRematchTarget,
      openOpenChallengeModal,
      closeOpenChallengeModal,
      initOpenChallenge,
    };

    bootstrapFootyRuntime(
      global,
      {
        announceHint: (details, opts) => FootyAnnouncer.announceHint(details, opts),
        announceReveal: (details, opts) => FootyAnnouncer.announceReveal(details, opts),
        FootyCatalog,
        moveFocusSafely,
        preserveFocusOnRemoval,
        FootyDropdown,
        formatPlayerBadge,
        reportCatalogError,
        FootyLives,
        FootyModal,
        FootyWrongGuesses,
        buildBackInTimeLinks,
        initGameNote,
        showGuessError,
        shakeElement,
        share,
        shareWhatsApp,
        shareX,
        shareImage,
        renderScorecardPreview,
        shareOpenChallengeImage,
        buildShareText,
        buildShareUrl,
        buildEmojiGrid,
        formatFee,
        formatCompetition,
        formatMatchDate,
        formatSolveTime,
        createSolveTimer,
        confirm: confirmModal,
        showFeedback,
        openFeedback,
        submitFeedbackPayload,
        initContactForm,
        initReportBugForm,
        initSupportForms,
        startVarReview,
        createVarLifecycleController,
        getVarState: () => varState,
        resetVarState,
        trackOutreachReferralLanding,
        trackGuess: (params) => {
          if (!params?.isDuplicate && !isPassAndPlayActive()) {
            if (params?.isCorrect) playSfx('correct');
            else if (params?.isCorrect === false && !runtimeState.activeLivesController)
              playSfx('wrong');
          }
          return trackEvent('guess', params);
        },
        trackHint: _te('hint'),
        trackSkip: _te('skip'),
        trackGiveUp: _te('give_up'),
        trackExtraLife: _te('extra_life'),
        trackVarAppeal: _te('var_appeal'),
        trackVarDecision: _te('var_decision'),
        trackGameEnd: _te('game_end'),
        syncPuzzleOverrides,
        resolveOverrideSteps,
        resolveOverridePlayerId,
        upsertOverridePlayer,
        normalizeStr,
        canonicalizeCountry,
        CLUB_ALIASES,
        canonicalClub,
        stripClubAffixes,
        evidenceMentionsClub,
        isClubMatch,
        isNationalityMatch,
        isPlayerMatch,
        dedupePlayers,
        initPWAInstall,
        showIOSInstallSheet,
        renderPWABanner,
        initHowToPlay,
        ONBOARDING_REGISTRY,
        resolveOnboardingGameId,
        shouldAutoOpenHowToPlay,
        autoInitHowToPlay,
        autoInitChallenge,
        initStatsModal,
        openStatsModal,
        closeStatsModal,
        computeGameStatsData,
        computeLobbyStatsData,
        initDisplaySettings,
        openSettingsModal,
        closeSettingsModal,
        CHALLENGE_SCHEMA_VERSION,
        CHALLENGE_NAME_STORAGE_KEY,
        getChallengeModeMeta,
        formatChallengeStats,
        sanitizeChallengeName,
        getChallengeName,
        setChallengeName,
        encodeChallengePayload,
        decodeChallengePayload,
        compareChallengeResults,
        getActiveChallenge,
        syncChallengePuzzleNum,
        dismissChallengeBanner,
        renderInvalidChallengeBanner,
        renderChallengeBanner,
        initChallenge,
        normalizeOpenChallengeId,
        getOpenChallengeParticipantId,
        buildOpenChallengeUrl,
        rankOpenChallengeEntries,
        createOpenChallenge,
        fetchOpenChallenge,
        submitOpenChallengeEntry,
        hasSubmittedOpenChallenge,
        getOpenChallengeSyncState,
        retryPendingOpenChallengeSync,
        getOpenChallengeSyncCopy,
        getActiveOpenChallenge,
        renderOpenChallengeBanner,
        openOpenChallengeModal,
        closeOpenChallengeModal,
        initOpenChallenge,
        _challengeApi,
        _loadChallenge: () => Promise.resolve(_challengeApi),
        initGameSuggestions,
        renderOutcomeBadge,
        playSfx,
        syncOptedInDailyScores,
        openDailyLeaderboardModal,
        closeDailyLeaderboardModal,
        renderPostGameLeaderboardCard,
      },
      null,
      () => bindGameStartListeners(),
      () => {
        const pendingLeague = isPendingLeagueLoad(getActiveGameMetadata().gameId);
        const hasActiveLeague = Boolean(global.FootyLeagueMode?.active);
        if (global.FootyLeagueMode) global.FootyLeagueMode.pendingLoad = pendingLeague;
        return !pendingLeague && !hasActiveLeague;
      },
      () => trackOutreachReferralLanding(),
      initFeedbackSystem,
      initSupportForms,
      () => initPWAInstall(true),
      (daily) => {
        initHowToPlay();
        initStatsModal();
        mountOpenChallengeTrigger(daily, getActiveGameMetadata().gameId, openOpenChallengeModal);
        initDisplaySettings();
        mountHeaderOverflowMenu();
        if (daily) {
          initChallenge();
          runtimeState.challengeInitPromise = Promise.resolve(initOpenChallenge())
            .then(() => {
              runtimeState.refreshModalChallengeCards?.(_challengeApi);
              return _challengeApi;
            })
            .catch(() => _challengeApi);
          autoInitSuggestions();
        }
      },
      Boolean(document.currentScript?.defer)
    );
  }

  initFootyUIRuntime(window);
})();
