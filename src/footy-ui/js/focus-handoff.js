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

export function moveFocusSafely(target, fallbackSelectors = ['#guess-input']) {
  const toArr = (v) => (Array.isArray(v) ? v : v ? [v] : []);
  for (const cand of [...toArr(target), ...toArr(fallbackSelectors)]) {
    const el = resolveFocusElement(cand);
    if (el && isElementFocusableTarget(el) && focusSafely(el)) return el;
  }
  return null;
}

export function preserveFocusOnRemoval(triggerEl, mutationFn, options) {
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
  const trySib = (el) => el !== trig && tryFocus(el);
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
