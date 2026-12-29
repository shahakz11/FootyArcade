import { _once, resolveActiveLocale } from './core.js';
import { runtimeState } from './state.js';

const _loadI18n = (kind, check) =>
  new Promise((res, rej) => {
    const d = document;
    const g = globalThis;
    if (!d?.head || !g.HTMLScriptElement) return rej();
    const m = runtimeState.entryScriptUrl?.match(/^(.*\/)footy-shell\b[^?]*(\?[^#]*)?/);
    const ex = d.querySelector?.('script[src*="i18n-shell."]')?.getAttribute?.('src');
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
    s.src = ex
      ? ex.replace('i18n-shell.', `i18n-${kind}.`)
      : `${m?.[1] || '/games/'}footy-i18n-${kind}.${resolveActiveLocale()}.min.js${m?.[2] || ''}`;
    s.async = 1;
    s.onload = () => end(1);
    s.onerror = end;
    d.head.appendChild(s);
  });

const _loadShell = _once(() => _loadI18n('shell', () => window?.FootyI18n));
const _loadModals = _once(() => _loadI18n('modals'));

export async function ensureShellI18n() {
  const noop = () => {};
  if (!window?.FootyI18n) await _loadShell().catch(noop);
  const i = window?.FootyI18n;
  if (
    i &&
    !i.TRANSLATIONS?.[resolveActiveLocale()]?.feedback_submit_btn &&
    globalThis.navigator?.onLine !== false
  ) {
    await _loadModals().catch(noop);
  }
}
