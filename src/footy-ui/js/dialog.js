// Accessible modal dialog controller (WCAG 2.2) — loaded lazily by modal modules
import { runtimeState } from './state.js';
import { FootyAnnouncer, focusSafely } from './accessibility.js';

const FOCUSABLE_SELECTOR =
  'a[href],area[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),details>summary:first-of-type';

export function isElementVisible(el, boundary) {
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

export function getFocusableElements(container) {
  if (!container?.querySelectorAll) return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
    (el) =>
      el &&
      !el.disabled &&
      el.getAttribute?.('tabindex') !== '-1' &&
      isElementVisible(el, container)
  );
}

export const FootyDialog = (() => {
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

export function setFieldInvalid(field, errorId, isInvalid) {
  if (!field) return;
  const fn = isInvalid ? 'setAttribute' : 'removeAttribute';
  field[fn]?.('aria-invalid', 'true');
  if (!isInvalid || errorId) field[fn]?.('aria-describedby', errorId);
}

function isElementFocusableTarget(el) {
  return Boolean(
    el?.focus &&
    el.isConnected !== false &&
    !el.disabled &&
    isElementVisible(el, typeof document !== 'undefined' ? document.body : null)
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
  if (!itemSelector || !container.querySelectorAll) return getFocusableElements(container);
  try {
    return Array.from(container.querySelectorAll(itemSelector)).filter(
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

export function moveFocusSafely(target, fallbackSelectors) {
  const toArr = (v) => (Array.isArray(v) ? v : v ? [v] : []);
  const fallbacks = fallbackSelectors === undefined ? ['#guess-input'] : toArr(fallbackSelectors);
  for (const cand of [...toArr(target), ...fallbacks]) {
    const el = resolveFocusElement(cand);
    if (el && isElementFocusableTarget(el) && focusSafely(el)) return el;
  }
  return null;
}

export function preserveFocusOnRemoval(triggerEl, mutationFn, options) {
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

  if (FootyDialog.isOpen()) return result;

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

  if (opts.preferredTarget) {
    const preferred =
      typeof opts.preferredTarget === 'function' ? opts.preferredTarget() : opts.preferredTarget;
    if (tryFocus(preferred)) return result;
  }

  const postContainer = resolveFocusElement(opts.container) || resolvedContainer;
  if (postContainer) {
    const trySib = (el) =>
      el && el !== resolvedTrigger && isElementFocusableTarget(el) && tryFocus(el);
    if (trySib(nextSiblingEl)) return result;
    const postList = queryContainerFocusables(postContainer, opts.itemSelector);
    if (
      postList.length > 0 &&
      tryFocus(postList[prevIndex >= 0 ? Math.min(prevIndex, postList.length - 1) : 0])
    ) {
      return result;
    }
    if (trySib(prevSiblingEl)) return result;
  }

  moveFocusSafely(
    null,
    opts.fallbackSelectors !== undefined ? opts.fallbackSelectors : ['#guess-input']
  );
  return result;
}
