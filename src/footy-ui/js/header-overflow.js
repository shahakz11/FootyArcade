import '../css/header-overflow.css';
import {
  $id,
  $el,
  getLocale,
  isSupportedLocale,
  normalizeLocale,
  _tKey,
  createHeaderIconBtn,
  faIconSvg,
  isPendingLeagueLoad,
} from './core.js';
import { GAMES_REGISTRY } from './registry.js';
import { trackEvent } from './analytics.js';
import { runtimeState } from './state.js';

const _moreLabel = () => _tKey('ho_more', 'More options');
const _matchActionsLabel = () => _tKey('ho_match_actions', 'Match actions');
const _matchShortLabel = () => _tKey('ho_match_short', 'Match');
const _ICON_MATCH_SLIDERS =
  'M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4';
const _GIVE_UP_ICON_FALLBACK =
  '<span class="material-symbols-outlined text-xs" aria-hidden="true">flag</span>';
const _btnText = (el, fallback) => {
  if (!el) return fallback;
  const clone = el.cloneNode?.(true);
  if (clone?.querySelectorAll) {
    clone.querySelectorAll('.material-symbols-outlined, svg').forEach((n) => n.remove?.());
  }
  const text = (clone?.textContent ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
  return text || fallback;
};
const _LANG_LABELS = { en: 'English (EN)', es: 'Español (ES)', pt: 'Português (PT)' };
const _hoAttr = (el, k, v) => el.setAttribute(k, v);
const _hoMk = (tag, cls, role) => {
  const el = $el(tag);
  el.className = cls;
  if (role) _hoAttr(el, 'role', role);
  return el;
};

function ensureHeaderOverflowMenu(controls, moreLabel) {
  let menu = $id('fa-header-overflow-menu');
  if (!menu) {
    menu = _hoMk('div', 'fa-header-overflow-menu hidden', 'menu');
    menu.id = 'fa-header-overflow-menu';
    _hoAttr(menu, 'aria-label', moreLabel);
    controls.appendChild(menu);
  }
  return menu;
}

export function toggleHeaderOverflowMenu(btn, header, controls) {
  if (!btn || !header || !controls) return;
  if (typeof btn._faToggleOverflow === 'function') {
    btn._faToggleOverflow();
    return;
  }

  const menu = ensureHeaderOverflowMenu(controls, _moreLabel());

  let isOpen = false;
  const close = (restoreFocus) => {
    if (!isOpen) return;
    isOpen = false;
    menu.classList.add('hidden');
    _hoAttr(btn, 'aria-expanded', 'false');
    if (restoreFocus) btn.focus?.();
  };

  const isHiddenOrDisabled = (el) =>
    !el ||
    el.disabled ||
    el.classList?.contains?.('hidden') ||
    el.style?.display === 'none' ||
    el.getAttribute?.('aria-hidden') === 'true';

  const addAction = (label, srcEl, iconFallback) => {
    if (!srcEl) return;
    const item = _hoMk('button', 'fa-overflow-item', 'menuitem');
    item.type = 'button';
    if (srcEl.id) _hoAttr(item, 'data-source-id', srcEl.id);
    const iconSvg = srcEl.querySelector?.('svg');
    const iconMat = !iconSvg ? srcEl.querySelector?.('.material-symbols-outlined') : null;
    const iconHtml = iconSvg ? iconSvg.outerHTML : iconMat ? iconMat.outerHTML : iconFallback || '';
    item.innerHTML = `${iconHtml}<span>${label}</span>`;
    item.addEventListener('click', () => {
      close(false);
      srcEl._faEntrySourceOverride = 'mobile_overflow_menu';
      try {
        srcEl.click?.();
      } finally {
        delete srcEl._faEntrySourceOverride;
      }
    });
    menu.appendChild(item);
  };

  const populate = () => {
    menu.innerHTML = '';
    addAction(_tKey('stats_title', 'Statistics'), $id('stats-btn'));
    addAction(_tKey('settings_title', 'Settings'), $id('fa-settings-btn'));
    if (!$id('fa-lives-bar')) {
      addAction(_tKey('oc_title', 'Open Challenge'), $id('fa-open-challenge-btn'));
      const pnpBtn = $id('pnp-trigger-btn');
      if (!isHiddenOrDisabled(pnpBtn)) addAction(_btnText(pnpBtn, 'Pass & Play'), pnpBtn);
      const giveUpBtn = $id('give-up-btn');
      if (!isHiddenOrDisabled(giveUpBtn))
        addAction(_tKey('give_up', 'Give Up'), giveUpBtn, _GIVE_UP_ICON_FALLBACK);
    }
    addAction(
      _tKey('feedback_report_issue_link', 'Report Issue'),
      header.querySelector?.('.fa-header-report-btn')
    );
    const switcher = $id('lang-switcher');
    const langLinks = switcher?.querySelectorAll ? Array.from(switcher.querySelectorAll('a')) : [];
    if (langLinks.length) {
      menu.appendChild(_hoMk('div', 'fa-overflow-divider', 'separator'));
      for (const a of langLinks) {
        const link = _hoMk('a', 'fa-overflow-item', 'menuitem');
        _hoAttr(link, 'href', a.getAttribute?.('href') || '#');
        const rawTargetLang =
          a.getAttribute?.('data-target-lang') ||
          a.getAttribute?.('hreflang') ||
          a.getAttribute?.('lang') ||
          (a.textContent || '').trim();
        const targetLang = isSupportedLocale(rawTargetLang) ? normalizeLocale(rawTargetLang) : 'en';
        _hoAttr(link, 'data-target-lang', targetLang);
        link.textContent = _LANG_LABELS[targetLang] || targetLang.toUpperCase();
        link.addEventListener('click', (e) => {
          close(false);
          const sourceLocale = getLocale();
          if (!e?.__faLangSwitchTracked) {
            if (e && typeof e === 'object') e.__faLangSwitchTracked = true;
            trackEvent('language_switch_click', {
              locale: sourceLocale,
              source_locale: sourceLocale,
              target_locale: targetLang,
              entry_source: 'mobile_overflow_menu',
              extraDetails: `from: ${sourceLocale} | to: ${targetLang}`,
            });
          }
          if (typeof window !== 'undefined') window.FootyI18n?.setLang?.(targetLang);
          if (a.getAttribute?.('data-target-lang')) {
            e?.preventDefault?.();
            a._faSkipLangSwitchTrack = true;
            try {
              a.click?.();
            } finally {
              delete a._faSkipLangSwitchTrack;
            }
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
    _hoAttr(btn, 'aria-expanded', 'true');
    menu.querySelector?.('[role="menuitem"]')?.focus?.();
    trackEvent('header_overflow_open', { entry_source: 'header_more_btn' });
  };

  menu.addEventListener('keydown', (e) => {
    const items = Array.from(menu.querySelectorAll?.('[role="menuitem"]') || []);
    const n = items.length;
    const idx = items.indexOf(document.activeElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
      return;
    }
    const target =
      n &&
      (e.key === 'ArrowDown'
        ? items[(idx + 1 + n) % n]
        : e.key === 'ArrowUp'
          ? items[(idx - 1 + n) % n]
          : e.key === 'Home'
            ? items[0]
            : e.key === 'End'
              ? items[n - 1]
              : null);
    if (target) {
      e.preventDefault();
      target.focus?.();
    }
  });

  menu.addEventListener('focusout', (e) => {
    if (!isOpen) return;
    const next = e?.relatedTarget;
    if (!next || (!menu.contains?.(next) && next !== btn && !btn.contains?.(next))) {
      close(false);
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

function syncMobilePuzzleBadge() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const badge = $id('puzzle-badge');
  if (!badge || badge._faBadgeSyncAttached) return;
  badge._faBadgeSyncAttached = true;

  const mql =
    typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 429px)') : null;
  let applying = false;
  let fullLabel = '';

  const apply = () => {
    if (applying) return;
    const raw = (badge.textContent || '').trim();
    const match = raw.match(/#(\d+)/);
    if (!match) return;

    const num = match[1];
    const isCompactNow = /^#\d+(?:\s*↺)?$/i.test(raw);
    if (!isCompactNow) {
      fullLabel = raw;
    }

    const isNarrow = !!mql?.matches;
    const fullSource = fullLabel || raw;
    const isPast = /\b(?:PAST|ANTERIOR)\b/i.test(fullSource) || /—|↺/.test(fullSource);
    const ariaLabel = isNarrow
      ? `${_tKey('ho_puz', 'Puzzle')} #${num}${isPast ? ` — ${_tKey('ho_past', 'Past')}` : ''}`
      : fullSource;
    badge.setAttribute?.('aria-label', ariaLabel);

    const nextText = isNarrow ? (isPast ? `#${num} ↺` : `#${num}`) : fullSource;

    if (nextText && badge.textContent !== nextText) {
      applying = true;
      badge.textContent = nextText;
      applying = false;
    }
  };

  apply();

  if (typeof MutationObserver === 'function') {
    new MutationObserver(apply).observe(badge, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  }
  mql?.addEventListener ? mql.addEventListener('change', apply) : mql?.addListener?.(apply);
}

function mountLivesBarActionsMenu() {
  if (typeof document === 'undefined') return;
  const livesBar = $id('fa-lives-bar');
  if (!livesBar || $id('fa-lives-actions-btn') || typeof document.createElement !== 'function')
    return;

  const actionsLabel = _matchActionsLabel();
  const shortLabel = _matchShortLabel();
  const menuId = 'fa-lives-actions-menu';
  const btn = createHeaderIconBtn(
    'fa-lives-actions-btn',
    'fa-lives-actions-btn',
    actionsLabel,
    actionsLabel,
    _ICON_MATCH_SLIDERS,
    () => {}
  );
  btn.innerHTML = `${faIconSvg(_ICON_MATCH_SLIDERS, 16)}<span class="fa-lives-actions-label" aria-hidden="true">${shortLabel}</span>`;
  _hoAttr(btn, 'aria-haspopup', 'menu');
  _hoAttr(btn, 'aria-expanded', 'false');

  const menu = _hoMk('div', 'fa-header-overflow-menu hidden', 'menu');
  menu.id = menuId;
  _hoAttr(menu, 'aria-label', actionsLabel);

  livesBar.appendChild(btn);
  livesBar.appendChild(menu);
  _hoAttr(btn, 'aria-controls', menuId);

  let isOpen = false;
  const isUnavailable = (el) =>
    !el ||
    el.disabled ||
    el.classList?.contains?.('hidden') ||
    el.style?.display === 'none' ||
    el.getAttribute?.('aria-hidden') === 'true';

  const close = (restoreFocus) => {
    if (!isOpen) return;
    isOpen = false;
    menu.classList.add('hidden');
    _hoAttr(btn, 'aria-expanded', 'false');
    if (restoreFocus) btn.focus?.();
  };

  const addItem = (label, srcEl, iconFallback) => {
    if (isUnavailable(srcEl)) return;
    const item = _hoMk('button', 'fa-overflow-item', 'menuitem');
    item.type = 'button';
    if (srcEl.id) _hoAttr(item, 'data-source-id', srcEl.id);
    const iconSvg = srcEl.querySelector?.('svg');
    const iconMat = !iconSvg ? srcEl.querySelector?.('.material-symbols-outlined') : null;
    const iconHtml = iconSvg ? iconSvg.outerHTML : iconMat ? iconMat.outerHTML : iconFallback || '';
    item.innerHTML = `${iconHtml}<span>${label}</span>`;
    item.addEventListener('click', () => {
      close(false);
      srcEl._faEntrySourceOverride = 'mobile_lives_actions_menu';
      try {
        srcEl.click?.();
      } finally {
        delete srcEl._faEntrySourceOverride;
      }
    });
    menu.appendChild(item);
  };

  const populate = () => {
    menu.innerHTML = '';
    const pnpBtn = $id('pnp-trigger-btn');
    addItem(_btnText(pnpBtn, 'Pass & Play'), pnpBtn);
    addItem(
      _tKey('oc_title', 'Open Challenge'),
      $id('fa-oc-lobby-btn') || $id('fa-open-challenge-btn')
    );
    addItem(_tKey('give_up', 'Give Up'), $id('give-up-btn'), _GIVE_UP_ICON_FALLBACK);
  };

  const positionMenu = () => {
    if (!menu.style) return;
    menu.style.top = '';
    menu.style.right = '0px';
    if (typeof menu.getBoundingClientRect !== 'function') return;
    const mr = menu.getBoundingClientRect();
    if (mr.width > 0 && mr.left < 8) {
      menu.style.right = `${Math.round(mr.left - 8)}px`;
    }
  };

  const open = () => {
    populate();
    if (!menu.children?.length && !menu.querySelector?.('[role="menuitem"]')) return;
    isOpen = true;
    menu.classList.remove('hidden');
    positionMenu();
    _hoAttr(btn, 'aria-expanded', 'true');
    menu.querySelector?.('[role="menuitem"]')?.focus?.();
    trackEvent('lives_actions_menu_open', { entry_source: 'lives_actions_btn' });
  };

  if (typeof window !== 'undefined') {
    window.addEventListener?.('resize', () => {
      if (isOpen) positionMenu();
    });
  }

  btn.onclick = null;
  btn.addEventListener('click', () => {
    if (isOpen) close(true);
    else open();
  });

  menu.addEventListener('keydown', (e) => {
    const items = Array.from(menu.querySelectorAll?.('[role="menuitem"]') || []);
    const n = items.length;
    const idx = items.indexOf(document.activeElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
      return;
    }
    if (e.key === 'Tab' && e.shiftKey && idx === 0) {
      e.preventDefault();
      close(true);
      return;
    }
    const target =
      n &&
      (e.key === 'ArrowDown'
        ? items[(idx + 1 + n) % n]
        : e.key === 'ArrowUp'
          ? items[(idx - 1 + n) % n]
          : e.key === 'Home'
            ? items[0]
            : e.key === 'End'
              ? items[n - 1]
              : null);
    if (target) {
      e.preventDefault();
      target.focus?.();
    }
  });

  menu.addEventListener('focusout', (e) => {
    if (!isOpen) return;
    const next = e?.relatedTarget;
    if (!next || (!menu.contains?.(next) && next !== btn && !btn.contains?.(next))) {
      close(false);
    }
  });

  document.addEventListener?.('click', (e) => {
    if (!isOpen) return;
    const t = e?.target;
    if (t !== btn && !btn.contains?.(t) && !menu.contains?.(t)) close(false);
  });
}

export function mountHeaderOverflowMenu() {
  if (typeof document === 'undefined') return;
  syncMobilePuzzleBadge();
  mountLivesBarActionsMenu();
  const noteBar = $id('game-note-bar');
  if (noteBar?.querySelector && !noteBar.querySelector('.fa-note-toggle')) {
    const t = $el('button');
    t.type = 'button';
    t.className = 'fa-note-toggle';
    _hoAttr(t, 'aria-expanded', 'false');
    _hoAttr(t, 'aria-controls', $id('game-note-text')?.id || 'game-note-text');
    t.innerHTML = `<span class="material-symbols-outlined shrink-0" style="font-size:14px" aria-hidden="true">info</span><span>${_tKey('ho_data', 'Data info')}</span>`;
    t.addEventListener('click', () => {
      const expanded = noteBar.classList.toggle('is-expanded');
      _hoAttr(t, 'aria-expanded', String(expanded));
      trackEvent('data_info_toggle', {
        value: expanded ? 'expanded' : 'collapsed',
        entry_source: 'note_toggle_btn',
      });
    });
    noteBar.insertBefore ? noteBar.insertBefore(t, noteBar.firstChild) : noteBar.appendChild?.(t);
  }
  if ($id('fa-header-more-btn')) return;
  const header = document.querySelector?.('header.fa-game-header');
  const controls = header?.querySelector?.('.fa-game-header-controls');
  if (!header || !controls || typeof document.createElement !== 'function') return;

  const moreLabel = _moreLabel();
  const btn = createHeaderIconBtn(
    'fa-header-more-btn',
    'fa-header-more-btn',
    moreLabel,
    moreLabel,
    'M5 12h.01M12 12h.01M19 12h.01',
    (b) => toggleHeaderOverflowMenu(b, header, controls)
  );
  _hoAttr(btn, 'aria-haspopup', 'menu');
  _hoAttr(btn, 'aria-expanded', 'false');
  controls.appendChild(btn);
  ensureHeaderOverflowMenu(controls, moreLabel);
  _hoAttr(btn, 'aria-controls', 'fa-header-overflow-menu');
}

function scheduleModalPrefetch() {
  if (runtimeState.modalPrefetchScheduled || !$id('result-modal')) return;
  runtimeState.modalPrefetchScheduled = true;
  const evs = ['pointerdown', 'keydown'];
  const onFirstInteract = () => {
    evs.forEach((ev) => document.removeEventListener(ev, onFirstInteract, true));
    window.FootyUI?.playSfx?.();
    const run = () =>
      globalThis.navigator?.onLine !== false && runtimeState._st?.l?.().catch?.(() => {});
    window.requestIdleCallback?.(run, { timeout: 4000 }) ?? setTimeout(run, 1500);
  };
  evs.forEach((ev) =>
    document.addEventListener(ev, onFirstInteract, { capture: true, passive: true })
  );
}

const _HTP_SEARCH_RE =
  /[?&](?:oc(?:_rematch=1\b|=)|room=[A-Za-z0-9-]{4,12}\b|mode=(?:open-challenge|pass-and-play|live-1v1)\b)/;
const _htpRm = (n) => (n?.remove ? n.remove() : n?.parentNode?.removeChild?.(n));
const _htpKeys = (o) => Object.keys(o || {}).length;
const _htpRec = (o) => o?.played > 0 || _htpKeys(o?.history);
const _htpJson = (ls, k) => {
  try {
    return JSON.parse(ls.getItem(k) || 0);
  } catch (_) {}
};

function _hasHtpSignal(g, fallback) {
  try {
    const win = g || window;
    const { hash = '', search = '' } = win.location || {};
    if (_HTP_SEARCH_RE.test(search) || /[#&]oc=/.test(hash)) return true;
    const ss = win.sessionStorage;
    if (ss?.length >= 0 && ss.key) {
      for (let i = 0; i < ss.length; i++) if (/^fa_oc_scope_/.test(ss.key(i) || '')) return true;
    } else if (ss && fallback?.(/^fa_oc_scope_/)) {
      return true;
    }
  } catch (_) {}
  return false;
}

function _hasHtpHistory(g) {
  try {
    const ls = g?.localStorage || localStorage;
    return (
      !ls?.getItem ||
      _htpRec(_htpJson(ls, 'teammates')) ||
      [{ id: 'arcade' }, ...GAMES_REGISTRY].some(({ id }) => {
        const p = `footy_v2_${id}`;
        return (
          ls.getItem(`${p}_htp_seen`) ||
          _htpRec(_htpJson(ls, p)) ||
          _htpKeys(_htpJson(ls, `${p}_inprogress`)) ||
          _htpKeys(_htpJson(ls, `${p}_inprogress_bit`))
        );
      })
    );
  } catch (_) {
    return true;
  }
}

export function syncHowToPlayCue(gameId = '', globalObj, fallbackSignal) {
  const btn = $id('how-to-play-btn');
  if (!btn) return false;
  const show = !(
    (gameId && isPendingLeagueLoad(gameId)) ||
    _hasHtpSignal(globalObj, fallbackSignal) ||
    _hasHtpHistory(globalObj)
  );
  btn.classList?.toggle?.('fa-htp-cue-active', show);
  let dot = btn.querySelector?.('.fa-htp-cue-dot');
  if (!show) {
    _htpRm(dot);
    return false;
  }
  if (!dot) {
    dot = $el('span');
    dot.className = 'fa-htp-cue-dot';
    dot.classList?.add?.('fa-htp-cue-dot');
    dot.setAttribute?.('aria-hidden', 'true');
    btn.appendChild?.(dot);
  }
  return true;
}

export const _mo = (loadSc) => {
  if (loadSc) {
    if (window.matchMedia?.('(min-width: 640px)')?.matches) {
      loadSc().then(
        (m) => m.FootyShortcuts.init(),
        () => {}
      );
    } else if (!runtimeState._scKey) {
      runtimeState._scKey = true;
      const onKey = (e) => {
        if (!e || e.metaKey || e.ctrlKey || e.altKey) return;
        const t = e.target;
        if (
          t &&
          (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '') ||
            t.isContentEditable ||
            t.getAttribute?.('contenteditable') === '' ||
            t.getAttribute?.('contenteditable') === 'true')
        ) {
          return;
        }
        document.removeEventListener?.('keydown', onKey);
        loadSc().then(
          (m) => {
            const sc = m.FootyShortcuts;
            sc.init();
            const k = String(e.key || '').toLowerCase();
            if (e.key === '?') sc.openModal(t);
            else if (e.key === '/') sc.triggerFocusGuessInput();
            else if (k === 'h' && !e.shiftKey) sc.triggerHint();
            else if (k === 's' && !e.shiftKey) sc.triggerStats();
          },
          () => {}
        );
      };
      document.addEventListener?.('keydown', onKey);
    }
  }
  scheduleModalPrefetch();
  mountHeaderOverflowMenu();
};
