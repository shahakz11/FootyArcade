// Theme-aware toast notifications
import { $id, $el, _tKey, isSpanishLocale } from './core.js';
import { FootyAnnouncer } from './accessibility.js';

export function toast(msg, type = 'info', opts) {
  let c = $id('fa-toast-container');
  if (!c) {
    c = $el('div');
    c.id = 'fa-toast-container';
    document.body.appendChild(c);
  }
  const item = $el('div');
  item.className = `fa-toast-item fa-toast-${type}`;
  item.textContent = msg;
  c.appendChild(item);
  if (!opts?.silentAnnounce)
    FootyAnnouncer.announce(msg, type === 'error' ? 'assertive' : 'polite');
  setTimeout(() => {
    item.style.opacity = '0';
    setTimeout(() => item.remove(), 300);
  }, 2200);
}

export function notifyLoadError() {
  toast(
    _tKey(
      'toast_load_error',
      isSpanishLocale()
        ? 'No se pudo cargar. Comprueba tu conexión.'
        : 'Could not load. Check your connection.'
    ),
    'error'
  );
}

export const _runLazy = (load, fn, silent) => load().then(fn, silent ? () => {} : notifyLoadError);

export const _bindLazy = (target, pairs) => {
  for (const [load, names] of pairs)
    for (const name of names.split(','))
      target[name] = (...args) => _runLazy(load, (m) => m[name](...args));
};
