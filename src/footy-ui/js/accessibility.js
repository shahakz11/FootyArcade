// Accessible live-region announcer, focus primitives, and bypass landmarks
import { $id, $el, isSpanishLocale, uiT, scrollToElement } from './core.js';
import { runtimeState } from './state.js';

const _dlg = () => runtimeState._footyDialog;
export const FootyDialogProxy = {
  open: (el, o) =>
    _dlg()
      ? _dlg().open(el, o)
      : (runtimeState._loadDialog?.().then((m) => m?.FootyDialog?.open(el, o)) ?? null),
  close: (el, o) => (_dlg() ? _dlg().close(el, o) : false),
  focusView: (el, t) => (_dlg() ? _dlg().focusView(el, t) : null),
  setDismissible: (el, d) => _dlg()?.setDismissible(el, d),
  isOpen: (el) => (_dlg() ? _dlg().isOpen(el) : false),
  getStack: () => (_dlg() ? _dlg().getStack() : []),
  getFocusableElements: (c) => (_dlg() ? _dlg().getFocusableElements(c) : []),
  focusSafely: (el) => focusSafely(el),
  isElementVisible: (el, b) => (_dlg() ? _dlg().isElementVisible(el, b) : false),
};

// ────────────────────────────────────────────────────────
// 1.5. FootyAnnouncer — Centralized ARIA Live-Region Utility (WCAG 2.2 4.1.3)
// ────────────────────────────────────────────────────────
export const FootyAnnouncer = (function () {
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
    return announce(
      uiT(
        'a11y_hint_revealed',
        { details: cleanDetails },
        isSpanishLocale() ? `Pista revelada: ${cleanDetails}` : `Hint revealed: ${cleanDetails}`
      ),
      opts?.politeness || 'polite'
    );
  }

  function announceReveal(details, opts = {}) {
    const cleanDetails = formatDetails(details);
    if (!cleanDetails) return '';
    const msg =
      opts?.type === 'step'
        ? uiT(
            'a11y_step_revealed',
            { name: cleanDetails, details: cleanDetails },
            isSpanishLocale() ? `Paso revelado: ${cleanDetails}` : `Step revealed: ${cleanDetails}`
          )
        : uiT(
            'a11y_player_revealed',
            { name: cleanDetails, details: cleanDetails },
            isSpanishLocale()
              ? `Jugador revelado: ${cleanDetails}`
              : `Player revealed: ${cleanDetails}`
          );
    return announce(msg, opts?.politeness || 'polite');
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

export function focusSafely(el) {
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

export function showGuessError(msg, elOrId = 'error-message') {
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
export function initBypassAndLandmarks() {
  const doc = typeof document !== 'undefined' && document.body ? document : null;
  if (!doc) return { skipLink: null, main: null, nav: null };

  const skipLabel = uiT(
    'skip_to_main',
    isSpanishLocale() ? 'Saltar al contenido principal' : 'Skip to main content'
  );
  const navLabel = uiT(
    'nav_primary_aria',
    isSpanishLocale() ? 'Navegación principal' : 'Primary navigation'
  );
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
      focusSafely(target);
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
