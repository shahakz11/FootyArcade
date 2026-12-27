// Shared gameplay-only bootstrap helpers for ESM (index.js) and
// compatibility IIFE (index-compat.js) UI entrypoints.
// Keep this module excluded from shell.js, shell-compat.js, core.js, and
// runtime-bootstrap.js so games/footy-shell.min.js adds 0 bytes.

import { $id, _tKey, createHeaderIconBtn, getLocale, ICON_EMOJI_EVENTS } from './core.js';

export function hasSignal(searchRe, hashRe, prefixRe, globalObj = window, fallback) {
  try {
    const { hash = '', search = '' } = globalObj.location || {};
    if (searchRe.test(search) || hashRe.test(hash)) return true;
    const ss = globalObj.sessionStorage;
    if (ss?.length >= 0 && ss.key) {
      for (let i = 0; i < ss.length; i++) if (prefixRe.test(ss.key(i) || '')) return true;
    } else if (ss && fallback?.(prefixRe)) return true;
  } catch (_) {}
  return false;
}

export function createAutoInitHowToPlay(
  resolveGameId,
  shouldAutoOpen,
  onAutoOpen,
  globalObj,
  fallbackSignal
) {
  return () => {
    const m = $id('how-to-play-modal');
    if (
      m &&
      !hasSignal(
        /[?&](?:oc(?:_rematch=1\b|=)|mode=(?:open-challenge|pass-and-play\b))/,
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

export function createAutoInitChallenge(onInit, globalObj, fallbackSignal) {
  return () =>
    hasSignal(
      /[?&](?:oc(?:_rematch=1\b|=)|c=|mode=open-challenge)/,
      /[#&](?:oc|c)=/,
      /^fa_(?:oc_scope|challenge)_/,
      globalObj,
      fallbackSignal
    )
      ? onInit()
      : null;
}

export function mountOpenChallengeTrigger(showLobbyBtn, gameId, onOpen) {
  if (typeof document > 'u' || !gameId || gameId === 'lobby') return;
  const lang = getLocale();
  const label = _tKey(
    'oc_title',
    lang === 'pt' ? 'Desafio Aberto' : lang === 'es' ? 'Reto Abierto' : 'Open Challenge'
  );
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
    const s = cls ? 'header_btn' : 'lobby_btn';
    const b = createHeaderIconBtn(id, cls || '', aria || label, label, ICON_EMOJI_EVENTS, (el) =>
      onOpen({ triggerEl: el, shareSurface: s, entrySource: el._faEntrySourceOverride || s })
    );
    if (!cls) {
      b.className = `fa-filter-chip ${id}`;
      b.innerHTML += `<span>${label}</span>`;
    }
    p.insertBefore(b, anchor.nextSibling || null);
  }
}
