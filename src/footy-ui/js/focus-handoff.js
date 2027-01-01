// Single source of truth for focus handoff and focusable element queries.
import { runtimeState } from './state.js';
import { focusSafely } from './accessibility.js';
import { isElementVisible } from './dom-visibility.js';

export { isElementVisible } from './dom-visibility.js';

export const FOCUSABLE_SELECTOR =
  'a[href],area[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),details>summary:first-of-type';

const getDoc = () => (typeof document < 'u' ? document : null);

export function getFocusableElements(container) {
  if (!container?.querySelectorAll) return [];
  return [...container.querySelectorAll(FOCUSABLE_SELECTOR)].filter(
    (el) =>
      el &&
      !el.disabled &&
      el.getAttribute?.('tabindex') !== '-1' &&
      isElementVisible(el, container)
  );
}

export function isElementFocusableTarget(el) {
  return !!(
    el?.focus &&
    el.isConnected !== false &&
    !el.disabled &&
    isElementVisible(el, getDoc()?.body || null)
  );
}

export function resolveFocusElement(candidate) {
  if (!candidate || typeof candidate !== 'string') return candidate || null;
  try {
    return getDoc()?.querySelector?.(candidate) || null;
  } catch (_) {
    return null;
  }
}

export function queryContainerFocusables(container, itemSelector) {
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
