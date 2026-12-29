// On-demand shell & modal i18n script loader for games/footy-shell.min.js
import { _once, resolveActiveLocale } from './core.js';
import { runtimeState } from './state.js';

const _g = globalThis;
const _noop = () => {};
const _i18n = () => window?.FootyI18n;
const _i18nSrc = (kind, locale = resolveActiveLocale()) => {
  const m = runtimeState.entryScriptUrl?.match(/^(.*\/)footy-shell\b[^?]*(\?[^#]*)?/);
  const ex = document?.querySelector?.('script[src*="i18n-shell."]')?.getAttribute?.('src');
  return ex
    ? ex.replace('i18n-shell.', `i18n-${kind}.`)
    : `${m?.[1] || '/games/'}footy-i18n-${kind}.${locale}.min.js${m?.[2] || ''}`;
};
const _injectI18n = (kind, locale, check) =>
  new Promise((res, rej) => {
    const d = document;
    if (!d?.head || !_g.HTMLScriptElement) return rej();
    const s = d.createElement('script');
    let done;
    const end = (ok) => {
      if (done) return;
      done = 1;
      clearTimeout(t);
      s.remove?.();
      (ok === 1 && (!check || check()) ? res : rej)();
    };
    const t = setTimeout(end, 3e3);
    s.src = _i18nSrc(kind, locale);
    s.async = 1;
    s.onload = () => end(1);
    s.onerror = end;
    d.head.appendChild(s);
  });
const _loadShell = _once(() => _injectI18n('shell', resolveActiveLocale(), _i18n));
const _loadModals = _once(() => _injectI18n('modals', resolveActiveLocale()));

export async function loadShellI18nBundle(kind, locale = resolveActiveLocale()) {
  if (kind === 'shell') {
    if (!_i18n()) await _loadShell().catch(_noop);
    return;
  }
  const i = _i18n();
  if (
    i &&
    !i.TRANSLATIONS?.[locale]?.feedback_submit_btn &&
    (_g.navigator?.onLine !== false ||
      (await _g.caches?.match?.(_i18nSrc('modals', locale)).catch(_noop)))
  )
    await _loadModals().catch(_noop);
}
