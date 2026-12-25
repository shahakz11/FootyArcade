// Deduplicating runtime CSS injector for lazy-loaded modal/feature chunks
const injectedIds = new Set();

export function injectCss(id, css) {
  if (!css || injectedIds.has(id) || typeof document === 'undefined') return;
  injectedIds.add(id);
  try {
    if (
      typeof CSSStyleSheet === 'function' &&
      Array.isArray(document.adoptedStyleSheets) &&
      typeof CSSStyleSheet.prototype.replaceSync === 'function'
    ) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      return;
    }
  } catch (_) {
    // Fall back to <style data-fa-css> if adoptedStyleSheets is restricted
  }
  const parent = document.head || document.documentElement;
  if (!parent || typeof document.createElement !== 'function') return;
  if (
    typeof document.querySelector === 'function' &&
    document.querySelector(`style[data-fa-css="${id}"]`)
  ) {
    return;
  }
  const style = document.createElement('style');
  style.setAttribute?.('data-fa-css', id);
  style.textContent = css;
  parent.appendChild?.(style);
}
