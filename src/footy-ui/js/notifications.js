// Theme-aware toast notifications and confirmation dialogs
import { $id, $el } from './core.js';
import { FootyAnnouncer, FootyDialog } from './accessibility.js';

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

/**
 * Shows a beautiful theme-aware custom confirmation modal.
 * @param {object} opts
 * @param {string} opts.title
 * @param {string} opts.message
 * @param {string} [opts.confirmText='CONFIRM']
 * @param {string} [opts.cancelText='CANCEL']
 * @param {Function} opts.onConfirm
 * @param {Function} [opts.onCancel]
 */
export function confirmModal(opts) {
  const isEs = typeof FootyI18n !== 'undefined' && FootyI18n.getLang() === 'es';
  const defaultCancel = isEs ? 'CANCELAR' : 'CANCEL';
  const defaultConfirm = isEs ? 'CONFIRMAR' : 'CONFIRM';

  const backdrop = $el('div');
  backdrop.className = 'fa-confirm-backdrop';

  const card = $el('div');
  card.className = 'fa-confirm-card';

  card.innerHTML = `
          <h2 id="fa-confirm-title" class="font-headline text-2xl text-accent uppercase italic tracking-wide mb-2">${opts.title}</h2>
          <p class="text-on-surface-variant text-sm mb-6">${opts.message}</p>
          <div class="flex gap-3 justify-center">
              <button id="fa-confirm-cancel" type="button" class="flex-1 py-2.5 bg-surface-container-high border border-white/10 text-white font-headline text-md uppercase italic rounded-xl hover:bg-surface-container-highest transition-all">
                  ${opts.cancelText || defaultCancel}
              </button>
              <button id="fa-confirm-ok" type="button" class="flex-1 py-2.5 bg-accent text-black font-headline text-md uppercase italic rounded-xl hover:brightness-110 active:scale-95 transition-all">
                  ${opts.confirmText || defaultConfirm}
              </button>
          </div>
      `;

  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  let closed = false;
  const close = (cb) => {
    if (closed) return;
    closed = true;
    FootyDialog.close(backdrop);
    backdrop.remove();
    if (cb) cb();
  };

  const okBtn = card.querySelector('#fa-confirm-ok') || $id('fa-confirm-ok');
  const cancelBtn = card.querySelector('#fa-confirm-cancel') || $id('fa-confirm-cancel');
  if (okBtn) okBtn.onclick = () => close(opts.onConfirm);
  if (cancelBtn) cancelBtn.onclick = () => close(opts.onCancel);

  FootyDialog.open(backdrop, {
    labelledBy: 'fa-confirm-title',
    onRequestClose: () => close(opts.onCancel),
  });
}
