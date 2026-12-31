// Shared gameplay-only bootstrap helpers for ESM (index.js) and
// compatibility IIFE (index-compat.js) UI entrypoints.
// Keep this module excluded from shell.js, shell-compat.js, core.js, and
// runtime-bootstrap.js so games/footy-shell.min.js adds 0 bytes.

import { $id, _tKey, createHeaderIconBtn, ICON_EMOJI_EVENTS } from './core.js';
import { runtimeState } from './state.js';
import { FootyConsent } from './consent.js';
import { D, isInteractiveControlDisabled, isPassAndPlayActive, trackEvent } from './analytics.js';

const _rm = (n) => (n?.remove ? n.remove() : n?.parentNode?.removeChild?.(n));

export function clearHowToPlayCue(id, g, fromGameplay) {
  if (fromGameplay && isPassAndPlayActive()) return;
  if (!fromGameplay || FootyConsent.getConsent() !== null) {
    try {
      const ls = g?.localStorage || localStorage;
      for (const k of id ? ['arcade', id] : ['arcade'])
        ls?.setItem?.(`footy_v2_${k}_htp_seen`, '1');
    } catch (_) {}
  }
  const b = $id('how-to-play-btn');
  b?.classList?.remove?.('fa-htp-cue-active');
  _rm(b?.querySelector?.('.fa-htp-cue-dot'));
}

function detectGameStart(e) {
  if (isPassAndPlayActive() || runtimeState.hasRestoredCompletedPuzzle) return;
  const sel = { keydown: '#guess-input', click: '#btn-more, #btn-less' }[e?.type];
  if (!sel || isInteractiveControlDisabled(e.target?.closest?.(sel))) return;
  clearHowToPlayCue('', 0, 1);
  if (runtimeState.hasTrackedGameStart) return detachGameStartListeners();
  const c = FootyConsent.getConsent();
  if (c === 'denied' || (c === null && runtimeState._qgs)) return;
  trackEvent('game_start');
}

const toggleStartListeners = (method) => {
  const doc = D();
  doc?.[method]?.('click', detectGameStart, true);
  doc?.[method]?.('keydown', detectGameStart, true);
};
export const detachGameStartListeners = () => toggleStartListeners('removeEventListener');
export const bindGameStartListeners = () => {
  runtimeState._detachStart = detachGameStartListeners;
  toggleStartListeners('addEventListener');
};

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

export function createAutoInitHowToPlay(onSync) {
  runtimeState._clearHtpCue = clearHowToPlayCue;
  return () => onSync?.();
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
  if (!showLobbyBtn) _rm($id('fa-oc-lobby-btn'));
  const label = _tKey('oc_title', 'Open Challenge') || 'Open Challenge';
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
    if (!p) continue;
    const s = cls ? 'header_btn' : 'lobby_btn';
    const open = (el) =>
      onOpen({ triggerEl: el, shareSurface: s, entrySource: el._faEntrySourceOverride || s });
    const existing = $id(id);
    if (existing) {
      if (existing._faOcBound) continue;
      existing._faOcBound = 1;
      existing.type = 'button';
      existing.setAttribute?.('aria-label', aria || label);
      existing.title = label;
      existing.addEventListener?.('click', () => open(existing));
      continue;
    }
    const b = createHeaderIconBtn(id, cls || '', aria || label, label, ICON_EMOJI_EVENTS, open);
    b._faOcBound = 1;
    if (!cls) {
      b.className = `fa-filter-chip ${id}`;
      b.innerHTML += `<span>${label}</span>`;
    }
    p.insertBefore(b, anchor.nextSibling || null);
  }
}
