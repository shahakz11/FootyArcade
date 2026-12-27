import '../css/header-overflow.css';
import { $id, $el, getLocale, _tKey, createHeaderIconBtn } from './core.js';
import { trackEvent } from './analytics.js';

const _hoPick = (lang, en, es, pt) => (lang === 'pt' ? pt : lang === 'es' ? es : en);
const _LANG_LABELS = { en: 'English (EN)', es: 'Español (ES)', pt: 'Português (PT)' };

function ensureHeaderOverflowMenu(controls, moreLabel) {
  let menu = $id('fa-header-overflow-menu');
  if (!menu) {
    menu = $el('div');
    menu.id = 'fa-header-overflow-menu';
    menu.className = 'fa-header-overflow-menu hidden';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', moreLabel);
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

  const lang = getLocale();
  const moreLabel = _hoPick(lang, 'More options', 'Más opciones', 'Mais opções');
  const menu = ensureHeaderOverflowMenu(controls, moreLabel);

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
    addAction(
      _tKey('oc_title', _hoPick(lang, 'Open Challenge', 'Reto Abierto', 'Desafio Aberto')),
      $id('fa-open-challenge-btn')
    );
    addAction(
      _tKey(
        'feedback_report_issue_link',
        _hoPick(lang, 'Report Issue', 'Reportar problema', 'Informar problema')
      ),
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
        const txtLang = (a.textContent || '').trim().toLowerCase();
        const targetLang =
          a.getAttribute?.('data-target-lang') ||
          a.getAttribute?.('hreflang') ||
          a.getAttribute?.('lang') ||
          (txtLang === 'es' || txtLang === 'pt' ? txtLang : 'en');
        link.setAttribute('data-target-lang', targetLang);
        link.textContent = _LANG_LABELS[targetLang] || `${targetLang.toUpperCase()}`;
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
          if (typeof window !== 'undefined' && window.FootyI18n?.setLang) {
            window.FootyI18n.setLang(targetLang);
          }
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
    btn.setAttribute('aria-expanded', 'true');
    menu.querySelector?.('[role="menuitem"]')?.focus?.();
    trackEvent('header_overflow_open', { entry_source: 'header_more_btn' });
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
    const loc = getLocale();
    const isCompactNow = /^#\d+(?:\s*↺)?$/i.test(raw);
    if (!isCompactNow) {
      fullLabel = raw;
    }

    const fullSource = fullLabel || raw;
    const isPast = /\b(?:PAST|ANTERIOR)\b/i.test(fullSource) || /—|↺/.test(fullSource);
    const ariaLabel = _hoPick(
      loc,
      `Puzzle #${num}${isPast ? ' — Past' : ''}`,
      `Reto #${num}${isPast ? ' — Anterior' : ''}`,
      `Desafio #${num}${isPast ? ' — Anterior' : ''}`
    );
    badge.setAttribute?.('aria-label', ariaLabel);

    const isNarrow = !!mql?.matches;
    const nextText = isNarrow ? (isPast ? `#${num} ↺` : `#${num}`) : fullLabel || raw;

    if (nextText && badge.textContent !== nextText) {
      applying = true;
      badge.textContent = nextText;
      applying = false;
    }
  };

  apply();

  if (typeof MutationObserver === 'function') {
    const observer = new MutationObserver(() => apply());
    observer.observe(badge, { childList: true, characterData: true, subtree: true });
  }
  if (mql) {
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', apply);
    } else if (typeof mql.addListener === 'function') {
      mql.addListener(apply);
    }
  }
}

export function mountHeaderOverflowMenu() {
  if (typeof document === 'undefined') return;
  syncMobilePuzzleBadge();
  const noteBar = $id('game-note-bar');
  if (noteBar?.querySelector && !noteBar.querySelector('.fa-note-toggle')) {
    const t = $el('button');
    t.type = 'button';
    t.className = 'fa-note-toggle';
    t.setAttribute('aria-expanded', 'false');
    t.setAttribute('aria-controls', $id('game-note-text')?.id || 'game-note-text');
    const noteLang = getLocale();
    t.innerHTML = `<span class="material-symbols-outlined shrink-0" style="font-size:14px" aria-hidden="true">info</span><span>${_hoPick(noteLang, 'Data info', 'Info de datos', 'Info de dados')}</span>`;
    t.addEventListener('click', () => {
      const expanded = noteBar.classList.toggle('is-expanded');
      t.setAttribute('aria-expanded', String(expanded));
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

  const moreLabel = _hoPick(getLocale(), 'More options', 'Más opciones', 'Mais opções');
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
  controls.appendChild(btn);
  ensureHeaderOverflowMenu(controls, moreLabel);
  btn.setAttribute('aria-controls', 'fa-header-overflow-menu');
}

export const _mo = mountHeaderOverflowMenu;
