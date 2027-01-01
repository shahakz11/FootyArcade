import { _once, resolveActiveLocale } from './core.js';
import { runtimeState } from './state.js';

const _i18nSrc = (kind) => {
  const m = runtimeState.entryScriptUrl?.match(/^(.*\/)footy-(?:shell|ui)\b[^?]*(\?[^#]*)?/);
  const ex = (
    document?.querySelector?.('script[src*="i18n-shell."]') ||
    document?.querySelector?.('script[src*="footy-i18n."]')
  )?.getAttribute?.('src');
  return ex
    ? ex.replace(/i18n(?:-shell)?\./, `i18n-${kind}.`)
    : `${m?.[1] || '/games/'}footy-i18n-${kind}.${resolveActiveLocale()}.min.js${m?.[2] || ''}`;
};

const _loadI18n = (kind, check) =>
  new Promise((res, rej) => {
    const d = document;
    const g = globalThis;
    if (!d?.head || !g.HTMLScriptElement) return rej();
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
    s.src = _i18nSrc(kind);
    s.async = 1;
    s.onload = () => end(1);
    s.onerror = end;
    d.head.appendChild(s);
  });

const _loadShell = _once(() => _loadI18n('shell', () => window?.FootyI18n));
const _loadModals = _once(() => _loadI18n('modals'));

export function needsModalI18n() {
  if (typeof window === 'undefined' || !window.FootyI18n?.TRANSLATIONS) return false;
  const dict = window.FootyI18n.TRANSLATIONS[resolveActiveLocale()];
  return Boolean(
    dict &&
    (!dict.feedback_submit_btn || !dict.m_eb || !dict.var_official_review || !dict.shortcuts_title)
  );
}

export async function ensureShellI18n() {
  const noop = () => {};
  const g = globalThis;
  if (!window?.FootyI18n) await _loadShell().catch(noop);
  const i = window?.FootyI18n;
  const dict = i?.TRANSLATIONS?.[resolveActiveLocale()];
  if (
    i &&
    (!dict?.feedback_submit_btn ||
      !dict?.m_eb ||
      !dict?.var_official_review ||
      !dict?.shortcuts_title) &&
    (g.navigator?.onLine !== false || (await g.caches?.match?.(_i18nSrc('modals')).catch(noop)))
  ) {
    await _loadModals().catch(noop);
  }
}
