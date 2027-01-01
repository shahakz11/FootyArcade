// Zero-dependency DOM visibility helper shared across footy-ui, footy-shell, and footy-pass-and-play.
const isHiddenStyle = (s) => s?.display === 'none' || s?.visibility === 'hidden';
const hasHiddenAttr = (el) =>
  typeof el.hasAttribute === 'function'
    ? el.hasAttribute('hidden')
    : el.getAttribute?.('hidden') !== null && el.getAttribute?.('hidden') !== undefined;

export function isElementVisible(el, boundary) {
  if (!el || el.disabled || el.hidden === true || hasHiddenAttr(el)) return false;
  const gcs =
    typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
      ? window.getComputedStyle
      : null;
  const hasHtmlEl = typeof HTMLElement !== 'undefined';
  for (let cur = el; cur && cur !== boundary; cur = cur.parentNode) {
    if (
      cur.hidden === true ||
      cur.classList?.contains?.('hidden') ||
      hasHiddenAttr(cur) ||
      cur.getAttribute?.('aria-hidden') === 'true' ||
      isHiddenStyle(cur.style) ||
      (gcs && hasHtmlEl && cur instanceof HTMLElement && isHiddenStyle(gcs(cur)))
    ) {
      return false;
    }
  }
  return true;
}
