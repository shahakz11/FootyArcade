// Shared desktop keyboard shortcuts controller and bilingual help modal (#fa-shortcuts-modal)
import '../css/modal-shell.css';
import '../css/shortcuts.css';
import { $id, $el, uiT, escapeStatsHtml, faIconSvg, ICON_CLOSE } from './core.js';
import { FootyDialogProxy, focusSafely } from './accessibility.js';
import { isElementVisible } from './dom-visibility.js';
import { ensureShellI18n, needsModalI18n } from './shell-i18n.js';
import { runtimeState } from './state.js';

const NON_MODAL_OVERLAY_IDS = new Set(['fa-toast-container', 'fa-cookie-consent-banner']);
const LEGACY_MODAL_IDS = [
  'how-to-play-modal',
  'result-modal',
  'fa-pnp-setup-modal',
  'fa-pnp-result-modal',
  'fa-confirm-modal',
  'fa-settings-modal',
  'stats-modal',
  'fa-open-challenge-modal',
  'fa-feedback-modal',
  'fa-daily-leaderboard-modal',
];

const SHORTCUTS_MODAL_ID = 'fa-shortcuts-modal';
const SHORTCUTS_FOOTER_BTN_ID = 'fa-shortcuts-footer-btn';

export const FootyShortcuts = (() => {
  let boundDoc = null;
  let modalOpen = false;
  let modeBindings = [];
  let modeHintHandler = null;
  const scopedListeners = new Map();

  function getDialog() {
    return (
      (typeof window !== 'undefined' && window.FootyUI?.FootyDialog) ||
      runtimeState._footyDialog ||
      FootyDialogProxy
    );
  }

  function isVisibleElement(el) {
    if (!el || el.isConnected === false) return false;
    const dlg = getDialog();
    const boundary = typeof document !== 'undefined' ? document.body || null : null;
    if (typeof dlg?.isElementVisible === 'function' && runtimeState._footyDialog) {
      return Boolean(dlg.isElementVisible(el, boundary));
    }
    return isElementVisible(el, boundary);
  }

  function isInteractable(el) {
    if (!el || el.disabled) return false;
    if (el.hasAttribute?.('disabled') || el.getAttribute?.('aria-disabled') === 'true') {
      return false;
    }
    return isVisibleElement(el);
  }

  function isTypingTarget(el) {
    if (!el) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (el.isContentEditable) return true;
    const ce = el.getAttribute?.('contenteditable');
    return ce === '' || ce === 'true';
  }

  function isAnyModalOpen() {
    if (getDialog()?.isOpen?.()) return true;
    if (typeof document === 'undefined') return false;
    if (typeof document.querySelectorAll === 'function') {
      const dialogs = document.querySelectorAll(
        '[role="dialog"][aria-modal="true"], [aria-modal="true"], [role="dialog"]'
      );
      for (const el of dialogs) {
        if (
          !el ||
          NON_MODAL_OVERLAY_IDS.has(el.id) ||
          el.closest?.('#fa-toast-container, #fa-cookie-consent-banner')
        ) {
          continue;
        }
        if (isVisibleElement(el)) return true;
      }
    }
    for (const id of LEGACY_MODAL_IDS) {
      const el = $id(id);
      if (el && isVisibleElement(el)) return true;
    }
    return false;
  }

  function isModalOpen() {
    const modal = $id(SHORTCUTS_MODAL_ID);
    if (!modal) return false;
    return modalOpen && !modal.classList?.contains?.('hidden');
  }

  function isInsideScope(scope, target) {
    if (!scope) return true;
    const doc = typeof document !== 'undefined' ? document : null;
    const scopeEl = typeof scope === 'string' ? doc?.querySelector?.(scope) : scope;
    if (!scopeEl) return false;
    const active = doc?.activeElement || null;
    const matchesNode = (node) =>
      Boolean(
        node &&
        (node === scopeEl || (typeof scopeEl.contains === 'function' && scopeEl.contains(node)))
      );
    return matchesNode(target) || matchesNode(active);
  }

  function normalizeKeyToken(key) {
    if (key == null) return '';
    const raw = String(key);
    return raw.length === 1 ? raw.toLowerCase() : raw;
  }

  function formatKeyBadge(token) {
    const s = String(token || '');
    if (s === 'ArrowUp') return '↑';
    if (s === 'ArrowDown') return '↓';
    if (s === 'ArrowLeft') return '←';
    if (s === 'ArrowRight') return '→';
    if (s === 'Escape') return 'Esc';
    if (s.length === 1 && /[a-z]/i.test(s)) return s.toUpperCase();
    return s;
  }

  function renderKeycaps(keys) {
    const list = Array.isArray(keys) ? keys : [keys];
    return `<span class="fa-shortcuts-keys">${list
      .map((k) => `<kbd class="fa-kbd">${escapeStatsHtml(k)}</kbd>`)
      .join('<span class="fa-kbd-sep" aria-hidden="true">/</span>')}</span>`;
  }

  function renderModalContent(modal) {
    const title = uiT('shortcuts_title', 'Keyboard Shortcuts');
    const subtitle = uiT('shortcuts_subtitle', 'DESKTOP CONTROLS');
    const closeAria = uiT('shortcuts_close_aria', 'Close keyboard shortcuts');
    const footerNote = uiT(
      'shortcuts_footer_note',
      'Shortcuts pause automatically while typing in an input.'
    );

    const rows = [];
    for (const binding of modeBindings) {
      if (binding.hideInLegend) continue;
      const label = binding.labelKey
        ? uiT(binding.labelKey, binding.label || '')
        : binding.label || '';
      if (!label) continue;
      const display =
        binding.displayKeys && binding.displayKeys.length > 0
          ? binding.displayKeys
          : binding.keys.map(formatKeyBadge);
      rows.push({ label, keys: display });
    }

    const hasGuessInput = Boolean($id('guess-input'));
    const hasHint = typeof modeHintHandler === 'function' || Boolean($id('hint-btn'));
    const hasStats = Boolean($id('stats-btn') || $id('lobby-stats-btn'));

    const coreRows = [];
    if (hasGuessInput) {
      coreRows.push({
        label: uiT('shortcuts_action_focus_input', 'Focus guess input'),
        keys: ['/'],
      });
    }
    if (hasHint) {
      coreRows.push({ label: uiT('shortcuts_action_hint', 'Reveal hint'), keys: ['H'] });
    }
    if (hasStats) {
      coreRows.push({ label: uiT('shortcuts_action_stats', 'Open statistics'), keys: ['S'] });
    }
    coreRows.push({
      label: uiT('shortcuts_action_toggle_help', 'Toggle shortcuts guide'),
      keys: ['?'],
    });
    if (hasGuessInput) {
      coreRows.push({
        label: uiT('shortcuts_action_submit', 'Submit autocomplete pick'),
        keys: ['Enter'],
      });
    }
    coreRows.push({ label: uiT('shortcuts_action_close', 'Close modal or list'), keys: ['Esc'] });
    for (const row of coreRows) rows.push(row);

    const rowsHtml = rows
      .map(
        (row) =>
          `<div class="fa-shortcuts-row"><span class="fa-shortcuts-label">${escapeStatsHtml(row.label)}</span>${renderKeycaps(row.keys)}</div>`
      )
      .join('');

    modal.innerHTML = `<section class="fa-dialog-card fa-shortcuts-card" aria-labelledby="fa-shortcuts-title">
      <div class="fa-dialog-header">
        <div>
          <h2 id="fa-shortcuts-title" class="fa-dialog-title">${escapeStatsHtml(title)}</h2>
          <p class="fa-dialog-subtitle fa-shortcuts-subtitle">${escapeStatsHtml(subtitle)}</p>
        </div>
        <button type="button" id="fa-shortcuts-close-btn" class="fa-dialog-close-btn" aria-label="${escapeStatsHtml(closeAria)}">
          ${faIconSvg(ICON_CLOSE, 20)}
        </button>
      </div>
      <div class="fa-shortcuts-list">${rowsHtml}</div>
      <div class="fa-shortcuts-footer-note">
        <p>${escapeStatsHtml(footerNote)}</p>
      </div>
    </section>`;

    const closeBtn =
      $id('fa-shortcuts-close-btn') || modal.querySelector?.('#fa-shortcuts-close-btn');
    closeBtn?.addEventListener?.('click', () => closeModal());
  }

  function ensureModal() {
    if (typeof document === 'undefined' || !document.body) return null;
    let modal = $id(SHORTCUTS_MODAL_ID);
    if (!modal) {
      modal = $el('div');
      modal.id = SHORTCUTS_MODAL_ID;
      modal.className = 'fa-dialog-backdrop hidden';
      modal.addEventListener?.('click', (e) => {
        if (e.target === modal) closeModal();
      });
      document.body.appendChild(modal);
    }
    return modal;
  }

  function openModal(triggerEl) {
    const modal = ensureModal();
    if (!modal) return false;
    renderModalContent(modal);
    modal.classList?.remove?.('hidden');
    modalOpen = true;
    const closeBtn =
      $id('fa-shortcuts-close-btn') || modal.querySelector?.('#fa-shortcuts-close-btn');
    getDialog()?.open?.(modal, {
      triggerEl: triggerEl || (typeof document !== 'undefined' ? document.activeElement : null),
      labelledBy: 'fa-shortcuts-title',
      initialFocus: closeBtn || undefined,
      onRequestClose: () => closeModal(),
      onClose: () => {
        modalOpen = false;
        modal.classList?.add?.('hidden');
      },
    });
    if (
      needsModalI18n() &&
      typeof document !== 'undefined' &&
      document.head &&
      globalThis.HTMLScriptElement
    ) {
      ensureShellI18n().then(() => {
        if (!isModalOpen()) return;
        const active = typeof document !== 'undefined' ? document.activeElement : null;
        const hadFocus = Boolean(
          active &&
          (active === modal || modal.contains?.(active) || active.id === 'fa-shortcuts-close-btn')
        );
        renderModalContent(modal);
        if (hadFocus) {
          const newCloseBtn =
            $id('fa-shortcuts-close-btn') || modal.querySelector?.('#fa-shortcuts-close-btn');
          focusSafely(newCloseBtn);
        }
      });
    }
    return true;
  }

  function closeModal() {
    const modal = $id(SHORTCUTS_MODAL_ID);
    modalOpen = false;
    if (!modal) return false;
    getDialog()?.close?.(modal);
    modal.classList?.add?.('hidden');
    return true;
  }

  function toggleModal(triggerEl) {
    if (isModalOpen()) {
      closeModal();
      return false;
    }
    return openModal(triggerEl);
  }

  function triggerFocusGuessInput() {
    const input = $id('guess-input');
    if (!isInteractable(input)) return false;
    const focused = focusSafely(input);
    if (focused && typeof input.select === 'function') {
      try {
        input.select();
      } catch (_) {}
    }
    return focused;
  }

  function triggerHint() {
    if (typeof modeHintHandler === 'function') {
      return modeHintHandler() !== false;
    }
    const hintBtn = $id('hint-btn');
    if (!isInteractable(hintBtn)) return false;
    hintBtn.click?.();
    return true;
  }

  function triggerStats() {
    const statsBtn = $id('stats-btn') || $id('lobby-stats-btn');
    if (!isInteractable(statsBtn)) return false;
    statsBtn.click?.();
    return true;
  }

  function handleKeydown(e) {
    if (!e || e.metaKey || e.ctrlKey || e.altKey) return;

    const target = e.target || null;
    const active = typeof document !== 'undefined' ? document.activeElement || null : null;

    // If Escape is pressed inside #guess-input after dropdown.js has already closed the list,
    // blur the input so desktop shortcuts are immediately available.
    if (e.key === 'Escape' && !e.defaultPrevented && !isAnyModalOpen()) {
      const guessInput = $id('guess-input');
      if (guessInput && (target === guessInput || active === guessInput)) {
        const list = $id('autocomplete-list');
        const listHidden = !list || list.classList?.contains?.('hidden');
        if (listHidden && typeof guessInput.blur === 'function') {
          guessInput.blur();
        }
      }
      return;
    }

    if (isTypingTarget(target) || isTypingTarget(active)) return;

    // Allow '?' to close #fa-shortcuts-modal even while it is the active dialog
    if (e.key === '?') {
      if (isModalOpen()) {
        e.preventDefault?.();
        closeModal();
        return;
      }
      if (isAnyModalOpen()) return;
      e.preventDefault?.();
      openModal(active);
      return;
    }

    if (isModalOpen() || isAnyModalOpen()) return;

    const keyNorm = normalizeKeyToken(e.key);

    // Check document-level (unscoped or fallback) mode-specific bindings first
    for (const binding of modeBindings) {
      if (binding.scopedAttached) continue;
      if (typeof binding.handler !== 'function') continue;
      if (!binding.keys.includes(keyNorm)) continue;
      if (binding.scope && !isInsideScope(binding.scope, target)) continue;
      if (typeof binding.when === 'function' && !binding.when()) continue;
      e.preventDefault?.();
      binding.handler(e);
      return;
    }

    if (e.key === '/') {
      const input = $id('guess-input');
      if (isInteractable(input)) {
        e.preventDefault?.();
        triggerFocusGuessInput();
      }
      return;
    }

    if (keyNorm === 'h' && !e.shiftKey) {
      if (typeof modeHintHandler === 'function') {
        if (modeHintHandler(e) !== false) e.preventDefault?.();
        return;
      }
      const hintBtn = $id('hint-btn');
      if (isInteractable(hintBtn)) {
        e.preventDefault?.();
        hintBtn.click?.();
      }
      return;
    }

    if (keyNorm === 's' && !e.shiftKey) {
      const statsBtn = $id('stats-btn') || $id('lobby-stats-btn');
      if (isInteractable(statsBtn)) {
        e.preventDefault?.();
        statsBtn.click?.();
      }
    }
  }

  function clearScopedListeners() {
    scopedListeners.forEach((fn, el) => {
      el?.removeEventListener?.('keydown', fn);
    });
    scopedListeners.clear();
  }

  function resolveScopeElement(scope) {
    if (!scope) return null;
    if (typeof scope === 'string') {
      if (typeof document === 'undefined') return null;
      if (scope.startsWith('#') && !/[\s.[,>+~:]/.test(scope.slice(1))) {
        return $id(scope.slice(1)) || document.querySelector?.(scope) || null;
      }
      return document.querySelector?.(scope) || null;
    }
    return scope;
  }

  function attachScopedListeners() {
    clearScopedListeners();
    const byEl = new Map();
    for (const binding of modeBindings) {
      if (!binding.scope || typeof binding.handler !== 'function') continue;
      const scopeEl = resolveScopeElement(binding.scope);
      if (!scopeEl || typeof scopeEl.addEventListener !== 'function') continue;
      binding.scopedAttached = true;
      if (!byEl.has(scopeEl)) byEl.set(scopeEl, []);
      byEl.get(scopeEl).push(binding);
    }
    byEl.forEach((bindingsForEl, scopeEl) => {
      const listener = (e) => {
        if (!e || e.metaKey || e.ctrlKey || e.altKey) return;
        const target = e.target || null;
        if (!isInsideScope(scopeEl, target)) return;
        const active = typeof document !== 'undefined' ? document.activeElement || null : null;
        if (isTypingTarget(target) || isTypingTarget(active)) return;
        if (isModalOpen() || isAnyModalOpen()) return;
        const keyNorm = normalizeKeyToken(e.key);
        for (const binding of bindingsForEl) {
          if (!binding.keys.includes(keyNorm)) continue;
          if (typeof binding.when === 'function' && !binding.when()) continue;
          e.preventDefault?.();
          binding.handler(e);
          return;
        }
      };
      scopeEl.addEventListener('keydown', listener);
      scopedListeners.set(scopeEl, listener);
    });
  }

  function registerModeShortcuts(bindings) {
    clearScopedListeners();
    modeBindings = [];
    modeHintHandler = null;
    if (!bindings) return;

    let list = [];
    if (Array.isArray(bindings)) {
      list = bindings;
    } else if (typeof bindings === 'object') {
      if (typeof bindings.onHint === 'function') {
        modeHintHandler = bindings.onHint;
      }
      if (Array.isArray(bindings.shortcuts)) {
        list = bindings.shortcuts;
      } else if (bindings.key || bindings.keys) {
        list = [bindings];
      }
    }

    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const rawKeys = Array.isArray(item.keys) ? item.keys : item.key ? [item.key] : [];
      const keys = rawKeys.map(normalizeKeyToken).filter(Boolean);
      if (item.isHint && typeof item.handler === 'function') {
        modeHintHandler = item.handler;
        if (!item.label && !item.labelKey) continue;
      }
      if (keys.length === 0) continue;
      const displayKeys = Array.isArray(item.displayKeys)
        ? item.displayKeys
        : item.displayKey
          ? [item.displayKey]
          : rawKeys.map(formatKeyBadge);
      modeBindings.push({
        keys,
        displayKeys,
        label: item.label || '',
        labelKey: item.labelKey || '',
        handler: typeof item.handler === 'function' ? item.handler : null,
        scope: item.scope || null,
        scopedAttached: false,
        when: typeof item.when === 'function' ? item.when : null,
        hideInLegend: Boolean(item.hideInLegend),
      });
    }

    attachScopedListeners();

    if (isModalOpen()) {
      const modal = $id(SHORTCUTS_MODAL_ID);
      if (modal) renderModalContent(modal);
    }
  }

  function unregisterModeShortcuts() {
    clearScopedListeners();
    modeBindings = [];
    modeHintHandler = null;
    if (isModalOpen()) {
      const modal = $id(SHORTCUTS_MODAL_ID);
      if (modal) renderModalContent(modal);
    }
  }

  function mountFooterHint() {
    if (typeof document === 'undefined') return null;
    const existing = $id(SHORTCUTS_FOOTER_BTN_ID);
    if (existing) return existing;
    const footer = document.querySelector?.('footer');
    if (!footer) return null;

    const btn = $el('button');
    btn.id = SHORTCUTS_FOOTER_BTN_ID;
    btn.type = 'button';
    btn.className = 'fa-shortcuts-footer-btn hidden sm:inline-flex';
    const prefix = uiT('shortcuts_footer_prefix', 'Press');
    const suffix = uiT('shortcuts_footer_suffix', 'for shortcuts');
    const aria = uiT('shortcuts_footer_aria', 'Press ? for shortcuts');
    btn.setAttribute?.('aria-label', aria);
    btn.setAttribute?.('aria-haspopup', 'dialog');
    btn.setAttribute?.('aria-controls', SHORTCUTS_MODAL_ID);
    btn.innerHTML = `<span>${escapeStatsHtml(prefix)}</span> <kbd class="fa-kbd fa-kbd--sm" aria-hidden="true">?</kbd> <span>${escapeStatsHtml(suffix)}</span>`;
    btn.addEventListener?.('click', () => openModal(btn));

    const linksRow = footer.querySelector?.('.fa-footer-links');
    if (linksRow && linksRow.parentNode === footer && footer.insertBefore) {
      footer.insertBefore(btn, linksRow);
    } else {
      footer.appendChild?.(btn);
    }
    return btn;
  }

  function init() {
    if (typeof document === 'undefined' || !document.addEventListener) return false;
    if (boundDoc !== document) {
      if (boundDoc && typeof boundDoc.removeEventListener === 'function') {
        boundDoc.removeEventListener('keydown', handleKeydown);
      }
      document.addEventListener('keydown', handleKeydown);
      boundDoc = document;
    }
    mountFooterHint();
    return true;
  }

  function destroy() {
    if (boundDoc && typeof boundDoc.removeEventListener === 'function') {
      boundDoc.removeEventListener('keydown', handleKeydown);
    }
    boundDoc = null;
    closeModal();
    unregisterModeShortcuts();
  }

  return {
    init,
    destroy,
    openModal,
    closeModal,
    toggleModal,
    isModalOpen,
    registerModeShortcuts,
    unregisterModeShortcuts,
    mountFooterHint,
    triggerFocusGuessInput,
    triggerHint,
    triggerStats,
    MODAL_ID: SHORTCUTS_MODAL_ID,
    FOOTER_BTN_ID: SHORTCUTS_FOOTER_BTN_ID,
  };
})();

if (typeof window !== 'undefined' && window.FootyUI) {
  window.FootyUI.FootyShortcuts = FootyShortcuts;
}
if (runtimeState._scQ) {
  const queued = runtimeState._scQ;
  runtimeState._scQ = null;
  FootyShortcuts.registerModeShortcuts(queued);
}
