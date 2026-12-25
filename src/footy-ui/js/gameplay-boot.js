// Shared gameplay-only bootstrap helpers for ESM (index.js) and
// compatibility IIFE (index-compat.js) UI entrypoints.
// Keep this module excluded from shell.js, shell-compat.js, core.js, and
// runtime-bootstrap.js so games/footy-shell.min.js adds 0 bytes.

import { $id, isSpanishLocale, _tKey, createHeaderIconBtn, ICON_EMOJI_EVENTS } from './core.js';

export function hasSignal(searchRe, hashRe, prefixRe, globalObj = window, fallback) {
  try {
    const { hash = '', search = '' } = globalObj.location || {};
    if (searchRe.test(search) || hashRe.test(hash)) return true;
    const ss = globalObj.sessionStorage;
    if (ss) {
      if (typeof ss.length === 'number' && typeof ss.key === 'function') {
        for (let i = 0; i < ss.length; i++) {
          if (prefixRe.test(ss.key(i) || '')) return true;
        }
      } else if (fallback?.(prefixRe)) {
        return true;
      }
    }
  } catch (_) {}
  return false;
}

export function createAutoInitHowToPlay({
  global: globalObj = window,
  fallbackSignal,
  resolveGameId,
  shouldAutoOpen,
  onAutoOpen,
}) {
  return function autoInitHowToPlay() {
    const m = $id('how-to-play-modal');
    if (
      m &&
      !hasSignal(
        /[?&](?:oc=|mode=(?:open-challenge|pass-and-play(?:&|$)))/,
        /[#&]oc=/,
        /^fa_oc_scope_/,
        globalObj,
        fallbackSignal
      ) &&
      shouldAutoOpen(resolveGameId())
    ) {
      onAutoOpen(m);
    }
  };
}

export function createAutoInitChallenge({ global: globalObj = window, fallbackSignal, onInit }) {
  return function autoInitChallenge() {
    if (
      hasSignal(
        /[?&](?:oc=|c=|mode=open-challenge)/,
        /[#&](?:oc|c)=/,
        /^fa_(?:oc_scope|challenge)_/,
        globalObj,
        fallbackSignal
      )
    ) {
      return onInit();
    }
    return null;
  };
}

export function mountOpenChallengeTrigger(showLobbyBtn, gameId, onOpen) {
  if (typeof document === 'undefined' || !gameId || gameId === 'lobby') return;
  const label = _tKey('oc_title', isSpanishLocale() ? 'Reto Abierto' : 'Open Challenge');
  const onClick = (b) => {
    const s = b.id === 'fa-open-challenge-btn' ? 'header_btn' : 'lobby_btn';
    return onOpen({ triggerEl: b, shareSurface: s, entrySource: s });
  };
  for (const [anchor, id, cls, aria] of [
    [
      document.querySelector?.('header') && $id('how-to-play-btn'),
      'fa-open-challenge-btn',
      'fa-header-oc-btn',
      _tKey('oc_btn_aria', label),
    ],
    [showLobbyBtn && ($id('pnp-trigger-btn') || $id('give-up-btn')), 'fa-oc-lobby-btn'],
  ]) {
    const p = anchor?.parentNode;
    if (!p || $id(id)) continue;
    const b = createHeaderIconBtn(id, cls || '', aria || label, label, ICON_EMOJI_EVENTS, onClick);
    if (!cls) {
      b.className = `fa-filter-chip ${id}`;
      b.innerHTML += `<span>${label}</span>`;
    }
    p.insertBefore(b, anchor.nextSibling || null);
  }
}
