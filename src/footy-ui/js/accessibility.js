// Accessible live-region announcer, modal dialog controller, and focus preservation
import { $id, $el, isSpanishLocale, uiT, scrollToElement } from './core.js';

// ────────────────────────────────────────────────────────
// 1.5. FootyAnnouncer — Centralized ARIA Live-Region Utility (WCAG 2.2 4.1.3)
// ────────────────────────────────────────────────────────
export const FootyAnnouncer = (function () {
  const POLITE_ID = 'fa-live-polite';
  const ASSERTIVE_ID = 'fa-live-assertive';
  const FLUSH_DELAY_MS = 30;
  const pendingTimers = { polite: null, assertive: null };
  const pendingQueue = { polite: [], assertive: [] };

  function canAccessDom() {
    return Boolean(
      typeof document !== 'undefined' &&
      document?.getElementById &&
      document.createElement &&
      document.body?.appendChild
    );
  }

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

export const FootyDialog = (() => {
  const FOCUSABLE_SELECTOR = [
    'a[href]',
    'area[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
    'details > summary:first-of-type',
  ].join(', ');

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
    if (!el || typeof el.setAttribute !== 'function') return;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');

    let labelledBy = opts && opts.labelledBy ? opts.labelledBy : null;
    if (!labelledBy && typeof el.getAttribute === 'function') {
      const existing = el.getAttribute('aria-labelledby');
      if (existing && existing.trim()) {
        labelledBy = existing.trim();
      }
    }

    if (!labelledBy && typeof el.querySelector === 'function') {
      const heading = el.querySelector('h1, h2, h3, h4, h5, h6');
      if (heading) {
        if (!heading.id) {
          const baseId = el.id ? `${el.id}-title` : `fa-dialog-title-${++titleIdCounter}`;
          heading.id = baseId;
        }
        labelledBy = heading.id;
      }
    }

    if (labelledBy) {
      el.setAttribute('aria-labelledby', labelledBy);
    }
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
      window?.dispatchEvent?.(typeof CustomEvent === 'function' ? new CustomEvent(t) : { type: t });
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

    let target = resolveInitialFocus(el, opts.initialFocus);
    if (target && !isElementVisible(target, el)) target = null;
    if (!target) target = getFocusableElements(el)[0] || null;
    if (target) {
      focusSafely(target);
    } else {
      if (el.getAttribute?.('tabindex') === null) {
        el.setAttribute('tabindex', '-1');
        entry.addedTabIndex = true;
      }
      focusSafely(el);
    }

    return entry;
  }

  function close(el) {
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
      trigger &&
      trigger !== (typeof document !== 'undefined' ? document.body : null) &&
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
  if (!el || typeof el.focus !== 'function') return false;
  if (el.isConnected === false) return false;
  if (el.disabled) return false;
  const boundary = typeof document !== 'undefined' && document.body ? document.body : null;
  return FootyDialog.isElementVisible(el, boundary);
}

function resolveFocusElement(candidate) {
  if (!candidate) return null;
  if (typeof candidate === 'string') {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function')
      return null;
    try {
      return document.querySelector(candidate);
    } catch (_) {
      return null;
    }
  }
  return candidate;
}

function queryContainerFocusables(container, itemSelector) {
  if (!container) return [];
  if (itemSelector && typeof container.querySelectorAll === 'function') {
    let matches;
    try {
      matches = Array.from(container.querySelectorAll(itemSelector));
    } catch (_) {
      matches = [];
    }
    return matches.filter((el) => {
      if (!el || el.disabled || el.isConnected === false) return false;
      if (typeof el.getAttribute === 'function' && el.getAttribute('tabindex') === '-1')
        return false;
      return FootyDialog.isElementVisible(el, container);
    });
  }
  return FootyDialog.getFocusableElements(container);
}

/**
 * Safely moves keyboard focus to the first connected, visible, focusable candidate
 * without triggering viewport scroll jumps (uses FootyDialog.focusSafely).
 *
 * @param {Element|string|Array<Element|string>|null} target
 * @param {string|Array<Element|string>} [fallbackSelectors=['#guess-input']]
 * @returns {Element|null} The element that received focus, or null if none succeeded.
 */
export function moveFocusSafely(target, fallbackSelectors) {
  const candidates = [];
  if (Array.isArray(target)) {
    candidates.push(...target);
  } else if (target) {
    candidates.push(target);
  }

  const fallbacks =
    fallbackSelectors === undefined
      ? ['#guess-input']
      : Array.isArray(fallbackSelectors)
        ? fallbackSelectors
        : fallbackSelectors
          ? [fallbackSelectors]
          : [];
  candidates.push(...fallbacks);

  for (let i = 0; i < candidates.length; i++) {
    const el = resolveFocusElement(candidates[i]);
    if (el && isElementFocusableTarget(el)) {
      if (FootyDialog.focusSafely(el)) {
        return el;
      }
    }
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
export function preserveFocusOnRemoval(triggerEl, mutationFn, options) {
  if (typeof mutationFn !== 'function') return undefined;
  const opts = options || {};
  const doc = typeof document !== 'undefined' ? document : null;
  const resolvedTrigger = resolveFocusElement(triggerEl);
  const resolvedContainer = resolveFocusElement(opts.container);
  const activeBefore = doc ? doc.activeElement : null;

  const triggerHeldFocus = Boolean(
    resolvedTrigger &&
    activeBefore &&
    (activeBefore === resolvedTrigger ||
      (typeof resolvedTrigger.contains === 'function' && resolvedTrigger.contains(activeBefore)))
  );
  const containerHeldFocus = Boolean(
    resolvedContainer &&
    activeBefore &&
    activeBefore !== doc.body &&
    activeBefore !== doc.documentElement &&
    typeof resolvedContainer.contains === 'function' &&
    resolvedContainer.contains(activeBefore)
  );
  const hadFocus = Boolean(opts.force) || triggerHeldFocus || containerHeldFocus;

  if (!hadFocus) {
    return mutationFn();
  }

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
      prevIndex = preList.findIndex(
        (item) => typeof item.contains === 'function' && item.contains(needle)
      );
    }
    if (prevIndex >= 0) {
      nextSiblingEl = preList[prevIndex + 1] || null;
      prevSiblingEl = preList[prevIndex - 1] || null;
    }
  }

  const result = mutationFn();

  // Do not steal focus if mutation opened a modal dialog
  if (FootyDialog.isOpen()) {
    return result;
  }

  // If focus already moved intentionally to another connected, visible focusable control, keep it
  const activeAfter = doc ? doc.activeElement : null;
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
    if (preferred && moveFocusSafely(preferred, [])) {
      return result;
    }
  }

  // Priority 2: Next (or previous if last) focusable control in DOM order within container
  const postContainer = resolveFocusElement(opts.container) || resolvedContainer;
  if (postContainer) {
    if (
      nextSiblingEl &&
      nextSiblingEl !== resolvedTrigger &&
      isElementFocusableTarget(nextSiblingEl)
    ) {
      if (moveFocusSafely(nextSiblingEl, [])) {
        return result;
      }
    }

    const postList = queryContainerFocusables(postContainer, opts.itemSelector);
    if (postList.length > 0) {
      const targetIdx = prevIndex >= 0 ? Math.min(prevIndex, postList.length - 1) : 0;
      if (moveFocusSafely(postList[targetIdx], [])) {
        return result;
      }
    }

    if (
      prevSiblingEl &&
      prevSiblingEl !== resolvedTrigger &&
      isElementFocusableTarget(prevSiblingEl)
    ) {
      if (moveFocusSafely(prevSiblingEl, [])) {
        return result;
      }
    }
  }

  // Priority 3: Fallback selectors (defaults to '#guess-input')
  const fallbacks =
    opts.fallbackSelectors !== undefined ? opts.fallbackSelectors : ['#guess-input'];
  moveFocusSafely(null, fallbacks);

  return result;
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
  if (typeof document === 'undefined' || !document.body) {
    return { skipLink: null, main: null, nav: null };
  }

  const isEs = isSpanishLocale();
  const skipLabel = uiT(
    'skip_to_main',
    isEs ? 'Saltar al contenido principal' : 'Skip to main content'
  );
  const navLabel = uiT('nav_primary_aria', isEs ? 'Navegación principal' : 'Primary navigation');

  // 1. Ensure <main> has an id and tabindex="-1" so keyboard focus can land on it
  const main = document.querySelector?.('main') || null;
  let targetId = 'main-content';
  if (main) {
    if (!main.id) {
      main.id = targetId;
    } else {
      targetId = main.id;
    }
    if (
      typeof main.hasAttribute === 'function'
        ? !main.hasAttribute('tabindex')
        : main.getAttribute?.('tabindex') == null
    ) {
      main.setAttribute?.('tabindex', '-1');
    }
  }

  // 2. Prepend a single focus-only skip link as the first child of <body>
  let skipLink = document.querySelector?.('.fa-skip-link') || null;
  if (main && !skipLink && typeof document.createElement === 'function') {
    skipLink = $el('a');
    skipLink.className = 'fa-skip-link';
    skipLink.setAttribute?.('href', `#${targetId}`);
    skipLink.textContent = skipLabel;
    skipLink.addEventListener?.('click', (e) => {
      const target = $id(targetId) || document.querySelector?.('main');
      if (!target) return;
      e?.preventDefault?.();
      if (
        typeof target.hasAttribute === 'function'
          ? !target.hasAttribute('tabindex')
          : target.getAttribute?.('tabindex') == null
      ) {
        target.setAttribute?.('tabindex', '-1');
      }
      FootyDialog.focusSafely(target);
      scrollToElement(target, { block: 'start' });
    });

    if (typeof document.body.insertBefore === 'function') {
      document.body.insertBefore(skipLink, document.body.firstChild || null);
    } else if (typeof document.body.prepend === 'function') {
      document.body.prepend(skipLink);
    }
  }

  // 3. Mark the header control group as a named navigation landmark (WCAG ARIA11)
  let nav = null;
  const header = document.querySelector?.('header') || null;
  if (header) {
    const existingHeaderNav =
      header.getAttribute?.('role') === 'navigation'
        ? header
        : header.querySelector?.('nav, [role="navigation"]') || null;
    if (existingHeaderNav) {
      nav = existingHeaderNav;
    } else {
      let navTarget = header.querySelector?.('.fa-game-header-controls') || null;
      if (!navTarget) {
        const children = Array.from(header.children || []);
        for (let i = children.length - 1; i >= 0; i--) {
          if ((children[i]?.tagName || '').toUpperCase() === 'DIV') {
            navTarget = children[i];
            break;
          }
        }
      }
      if (!navTarget) {
        navTarget = header.querySelector?.('div:last-child') || null;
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
