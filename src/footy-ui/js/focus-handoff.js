// Synchronous focus handoff helpers inlined into footy-ui.min.js (gameplay only).
// Kept separate from dialog.js so footy-shell.min.js and footy-ui.min.js share identical static chunks.
import { runtimeState } from './state.js';
import { focusSafely } from './accessibility.js';

const FOCUSABLE_SELECTOR =
  'a[href],area[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),details>summary:first-of-type';

const getDoc = () => (typeof document < 'u' ? document : null);
const isHiddenStyle = (s) => s?.display === 'none' || s?.visibility === 'hidden';

function isElementVisible(el, boundary) {
  if (!el || el.disabled) return false;
  const gcs = typeof window < 'u' && window.getComputedStyle;
  for (let cur = el; cur && cur !== boundary; cur = cur.parentNode) {
    if (
      cur.classList?.contains?.('hidden') ||
      cur.hasAttribute?.('hidden') ||
      cur.getAttribute?.('aria-hidden') === 'true' ||
      isHiddenStyle(cur.style) ||
      (gcs && typeof HTMLElement < 'u' && cur instanceof HTMLElement && isHiddenStyle(gcs(cur)))
    )
      return false;
  }
  return true;
}

function isElementFocusableTarget(el) {
  return !!(el?.focus && el.isConnected !== false && isElementVisible(el, getDoc()?.body || null));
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
  if (!container?.querySelectorAll) return [];
  try {
    return [...container.querySelectorAll(itemSelector || FOCUSABLE_SELECTOR)].filter(
      (el) =>
        el &&
        !el.disabled &&
        (!itemSelector || el.isConnected !== false) &&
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
  const doc = getDoc();
  const resolvedTrigger = resolveFocusElement(triggerEl);
  const resolvedContainer = resolveFocusElement(opts.container);
  const activeBefore = doc?.activeElement || null;
  const tryFocus = (el) => !!(el && moveFocusSafely(el, []));
  const isNonRoot = (el) => !!(el && el !== doc.body && el !== doc.documentElement);

  const triggerHeldFocus = !!(
    resolvedTrigger &&
    activeBefore &&
    (activeBefore === resolvedTrigger || resolvedTrigger.contains?.(activeBefore))
  );
  const containerHeldFocus = !!(
    resolvedContainer &&
    isNonRoot(activeBefore) &&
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
    if (prevIndex === -1 && activeBefore && activeBefore !== needle)
      prevIndex = preList.indexOf(activeBefore);
    if (prevIndex === -1 && needle)
      prevIndex = preList.findIndex((item) => item.contains?.(needle));
    if (prevIndex >= 0) {
      nextSiblingEl = preList[prevIndex + 1] || null;
      prevSiblingEl = preList[prevIndex - 1] || null;
    }
  }

  const result = mutationFn();

  if (runtimeState._footyDialog?.isOpen?.()) return result;

  const activeAfter = doc?.activeElement || null;
  if (
    isNonRoot(activeAfter) &&
    activeAfter !== resolvedTrigger &&
    activeAfter !== activeBefore &&
    isElementFocusableTarget(activeAfter)
  )
    return result;

  if (opts.preferredTarget) {
    const preferred =
      typeof opts.preferredTarget === 'function' ? opts.preferredTarget() : opts.preferredTarget;
    if (tryFocus(preferred)) return result;
  }

  const postContainer = resolveFocusElement(opts.container) || resolvedContainer;
  if (postContainer) {
    const trySib = (el) => el && el !== resolvedTrigger && tryFocus(el);
    if (trySib(nextSiblingEl)) return result;
    const postList = queryContainerFocusables(postContainer, opts.itemSelector);
    if (
      postList.length &&
      tryFocus(postList[prevIndex >= 0 ? Math.min(prevIndex, postList.length - 1) : 0])
    )
      return result;
    if (trySib(prevSiblingEl)) return result;
  }

  moveFocusSafely(null, opts.fallbackSelectors);
  return result;
}
