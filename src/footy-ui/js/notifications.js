// Theme-aware toast notifications
import { $id, $el, _tKey } from './core.js';
import { FootyAnnouncer } from './accessibility.js';

export function toast(msg, type = 'info', opts = {}) {
  let container = $id('fa-toast-container');
  if (!container) {
    container = $el('div');
    container.id = 'fa-toast-container';
    document.body.appendChild(container);
  }

  const item = $el('div');
  item.className = `fa-toast-item fa-toast-${type}`;
  item.textContent = msg;

  container.appendChild(item);

  if (!opts || !opts.silentAnnounce) {
    FootyAnnouncer.announce(msg, type === 'error' ? 'assertive' : 'polite');
  }

  // Auto remove after animation finishes
  setTimeout(() => {
    item.style.opacity = '0';
    setTimeout(() => item.remove(), 300);
  }, 2200);
}

export function notifyLoadError() {
  toast(_tKey('load_err', 'Offline.'), 'error');
}

export function _bindLazy(target, load, names) {
  const list = names.split(',');
  const wrappers = {};
  const bindLoaded = (m) => {
    for (const name of list) {
      if (target[name] === wrappers[name] && typeof m?.[name] === 'function') {
        target[name] = m[name];
      }
    }
    return m;
  };
  for (const name of list) {
    const wrapper = (...args) => load().then((m) => bindLoaded(m)[name](...args), notifyLoadError);
    wrappers[name] = wrapper;
    target[name] = wrapper;
  }
  return () => load().then(bindLoaded);
}
