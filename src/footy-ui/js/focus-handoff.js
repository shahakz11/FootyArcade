// Synchronous focus handoff helpers inlined into footy-ui.min.js (gameplay only).
// Kept separate from dialog.js so footy-shell.min.js and footy-ui.min.js share identical static chunks.
import { runtimeState } from './state.js';
import { focusSafely } from './accessibility.js';

const FOCUSABLE_SELECTOR =
  'a[href],area[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),details>summary:first-of-type';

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

  if (runtimeState._footyDialog?.isOpen?.()) return result;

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
