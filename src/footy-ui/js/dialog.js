// Accessible modal dialog controller (WCAG 2.2) — loaded lazily by modal modules
import { runtimeState } from './state.js';
import { FootyAnnouncer, focusSafely } from './accessibility.js';
import { isElementVisible, getFocusableElements, moveFocusSafely } from './focus-handoff.js';

export {
  isElementVisible,
  getFocusableElements,
  moveFocusSafely,
  preserveFocusOnRemoval,
} from './focus-handoff.js';

export const FootyDialog = (() => {
  const SKIP_INERT_TAGS = new Set('SCRIPT,STYLE,LINK,META,TEMPLATE,NOSCRIPT'.split(','));
  const stack = [];
  const savedSiblingStates = new Map();
  let titleIdCounter = 0;
  let boundKeydownDoc = null;

  function supportsInert() {
    return typeof HTMLElement !== 'undefined' && 'inert' in HTMLElement.prototype;
  }

  function getBodyRoot(el) {
    if (!el || typeof document === 'undefined' || !document.body) return null;
    let cur = el;
    while (cur?.parentNode && cur.parentNode !== document.body) {
      cur = cur.parentNode;
    }
    return cur?.parentNode === document.body ? cur : null;
  }

  function applyInertToSibling(sibling) {
    if (!sibling) return;
    if (supportsInert()) sibling.inert = true;
    else sibling.setAttribute?.('aria-hidden', 'true');
  }

  function restoreSiblingState(sibling, state) {
    if (!sibling || !state) return;
    if (supportsInert()) {
      sibling.inert = state.prevInert;
      if (!state.hadInertAttr) sibling.removeAttribute?.('inert');
    } else if (sibling.setAttribute) {
      if (state.prevAriaHidden == null) sibling.removeAttribute?.('aria-hidden');
      else sibling.setAttribute('aria-hidden', state.prevAriaHidden);
    }
  }

  function syncBackgroundInert() {
    if (typeof document === 'undefined' || !document.body) return;
    const bodyChildren = Array.from(document.body.children || []);

    if (stack.length === 0) {
      savedSiblingStates.forEach((state, sibling) => {
        restoreSiblingState(sibling, state);
      });
      savedSiblingStates.clear();
      return;
    }

    const topEntry = stack[stack.length - 1];
    const topRoot = getBodyRoot(topEntry.el);

    bodyChildren.forEach((child) => {
      if (!child) return;
      const tag = (child.tagName || '').toUpperCase();
      if (SKIP_INERT_TAGS.has(tag)) return;
      if (
        child.id === 'fa-toast-container' ||
        child.id === FootyAnnouncer.POLITE_ID ||
        child.id === FootyAnnouncer.ASSERTIVE_ID ||
        (child.classList && child.classList.contains('fa-toast'))
      )
        return;

      if (child === topRoot) {
        if (savedSiblingStates.has(child)) {
          restoreSiblingState(child, savedSiblingStates.get(child));
        }
        return;
      }

      if (!savedSiblingStates.has(child)) {
        savedSiblingStates.set(child, {
          hadInertAttr: !!child.hasAttribute?.('inert'),
          prevInert: Boolean(child.inert),
          prevAriaHidden: child.getAttribute?.('aria-hidden') ?? null,
        });
      }
      applyInertToSibling(child);
    });
  }

  function ensureDialogAria(el, opts) {
    if (!el?.setAttribute) return;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    let labelledBy = opts?.labelledBy || el.getAttribute?.('aria-labelledby')?.trim() || null;
    if (!labelledBy) {
      const heading = el.querySelector?.('h1, h2, h3, h4, h5, h6');
      if (heading) {
        heading.id ||= el.id ? `${el.id}-title` : `fa-dialog-title-${++titleIdCounter}`;
        labelledBy = heading.id;
      }
    }
    if (labelledBy) el.setAttribute('aria-labelledby', labelledBy);
  }

  const focusDialogEl = (entry) => {
    if (entry.el.getAttribute?.('tabindex') === null) {
      entry.el.setAttribute('tabindex', '-1');
      entry.addedTabIndex = true;
    }
    focusSafely(entry.el);
  };

  function handleKeydown(e) {
    if (stack.length === 0) return;
    const top = stack[stack.length - 1];
    if (!top?.el) return;

    if (e.key === 'Escape') {
      if (top.dismissible === false) return;
      e.preventDefault?.();
      if (typeof top.onRequestClose === 'function') top.onRequestClose();
      else close(top.el);
      return;
    }

    if (e.key === 'Tab') {
      const focusables = getFocusableElements(top.el);
      if (focusables.length === 0) {
        e.preventDefault?.();
        focusDialogEl(top);
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      const inside = Boolean(active && top.el.contains?.(active));

      if (active === (e.shiftKey ? first : last) || !inside) {
        e.preventDefault?.();
        focusSafely(e.shiftKey ? last : first);
      }
    }
  }

  function ensureKeydownBound() {
    if (
      typeof document === 'undefined' ||
      !document.addEventListener ||
      boundKeydownDoc === document
    )
      return;
    if (boundKeydownDoc) {
      stack.length = 0;
      savedSiblingStates.clear();
    }
    document.addEventListener('keydown', handleKeydown);
    boundKeydownDoc = document;
  }

  function resolveInitialFocus(el, initialFocus) {
    if (!initialFocus) return null;
    if (typeof initialFocus === 'function') return initialFocus(el);
    if (typeof initialFocus === 'string') return el.querySelector?.(initialFocus) || null;
    if (typeof initialFocus === 'object' && initialFocus.focus) return initialFocus;
    return null;
  }

  function notifyDialogChange() {
    try {
      const t = 'footy:dialog-change';
      window?.dispatchEvent?.(typeof CustomEvent === 'function' ? new CustomEvent(t) : { type: t });
    } catch (_) {}
  }

  function open(el, opts = {}) {
    if (!el) return null;
    ensureKeydownBound();
    ensureDialogAria(el, opts);

    const existingIdx = stack.findIndex((item) => item.el === el);
    let entry;
    if (existingIdx !== -1) {
      entry = stack.splice(existingIdx, 1)[0];
      for (const k of ['triggerEl', 'fallbackFocus', 'dismissible', 'onRequestClose', 'onClose']) {
        if (opts[k] !== undefined) entry[k] = opts[k];
      }
    } else {
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      entry = {
        el,
        triggerEl: opts.triggerEl || activeEl || null,
        fallbackFocus: opts.fallbackFocus ?? null,
        dismissible: opts.dismissible !== false,
        onRequestClose: typeof opts.onRequestClose === 'function' ? opts.onRequestClose : null,
        onClose: typeof opts.onClose === 'function' ? opts.onClose : null,
        addedTabIndex: false,
      };
    }

    const openBehind = Boolean(opts.behind && stack.length > 0);
    if (openBehind) {
      stack.unshift(entry);
    } else {
      stack.push(entry);
    }
    syncBackgroundInert();
    notifyDialogChange();
    if (!openBehind) {
      focusView(el, opts.initialFocus);
    }

    return entry;
  }

  function focusView(el, targetOrSelector) {
    const entry = el && stack.find((item) => item.el === el);
    if (!entry) return null;
    let target = resolveInitialFocus(el, targetOrSelector);
    if (target && (target.isConnected === false || !isElementVisible(target, el))) target = null;
    target ||= getFocusableElements(el)[0];
    if (target) {
      focusSafely(target);
      return target;
    }
    focusDialogEl(entry);
    return el;
  }

  function close(el, opts) {
    if (stack.length === 0) return false;
    const idx = el ? stack.findIndex((item) => item.el === el) : stack.length - 1;
    if (idx === -1) return false;

    const [entry] = stack.splice(idx, 1);

    if (entry.addedTabIndex) entry.el?.removeAttribute?.('tabindex');

    // Restore background inert/aria-hidden BEFORE restoring focus
    syncBackgroundInert();
    notifyDialogChange();

    const trigger = entry.triggerEl;
    const docBody = typeof document !== 'undefined' ? document.body : null;
    if (opts?.restoreFocus !== false) {
      const hasNonBodyTrigger = Boolean(trigger && trigger !== docBody);
      const canRestoreTrigger = Boolean(
        hasNonBodyTrigger &&
        trigger.isConnected !== false &&
        !trigger.disabled &&
        trigger.focus &&
        isElementVisible(trigger, docBody)
      );
      const fallbackTarget = opts?.fallbackFocus ?? entry.fallbackFocus ?? null;
      if (canRestoreTrigger) {
        focusSafely(trigger);
      } else if (hasNonBodyTrigger || fallbackTarget) {
        moveFocusSafely(fallbackTarget, [
          '#reopen-modal-btn',
          '#guess-input',
          '#pnp-trigger-btn',
          '#how-to-play-btn',
        ]);
      }
    }

    entry.onClose?.();
    return true;
  }

  function setDismissible(el, dismissible) {
    const entry = stack.find((item) => item.el === el);
    if (entry) {
      entry.dismissible = Boolean(dismissible);
    }
  }

  function isOpen(el) {
    if (!el) return stack.length > 0;
    return stack.some((item) => item.el === el);
  }

  function getStack() {
    return stack.slice();
  }

  return {
    open,
    close,
    focusView,
    setDismissible,
    isOpen,
    getStack,
    getFocusableElements,
    focusSafely,
    isElementVisible,
  };
})();

runtimeState._footyDialog = FootyDialog;
if (typeof window !== 'undefined' && window.FootyUI) {
  window.FootyUI.FootyDialog = FootyDialog;
}

export function setFieldInvalid(field, errorId, isInvalid) {
  if (!field) return;
  const fn = isInvalid ? 'setAttribute' : 'removeAttribute';
  field[fn]?.('aria-invalid', 'true');
  if (!isInvalid || errorId) field[fn]?.('aria-describedby', errorId);
}
