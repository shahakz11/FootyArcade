// Synchronous beforeinstallprompt buffer and lightweight PWA boot listener
// shared by shell.js, index.js, and pwa.js so pwa.js stays off the critical boot path.
import { $id, getDisplayMode } from './core.js';
import { runtimeState } from './state.js';
import { trackEvent } from './analytics.js';

const _BIP = 'beforeinstallprompt',
  _AI = 'appinstalled',
  _FIRST_VISIT_KEY = 'playmaker_pwa_first_visit_utc';

const _KNOWN_GAME_STORAGE_KEYS = [
  'footy_v2_top_transfers',
  'footy_v2_top_scorers',
  'footy_v2_transfer_destination',
  'footy_v2_club_connect',
  'footy_v2_teammates',
  'footy_v2_played_with',
  'footy_v2_player_chain',
  'footy_v2_linem_up',
  'footy_v2_passport_fc',
  'footy_v2_this_and_that',
  'footy_v2_anyone_but',
  'footy_v2_more_or_less',
];

const _NON_GAME_V2_RE =
  /_(inprogress|htp_seen|reminder_prefs|display_prefs|arcade_streak|milestones|leaderboard|challenge)\b/;

let _pwaPrompt = null,
  _pwaWin = null,
  _pwaLoad = null,
  _pwaTimer = null,
  _pwaInstalledInSession = false;

const _utcTodayStr = () => new Date().toISOString().slice(0, 10);

export function recordPwaFirstVisitUtc() {
  try {
    if (typeof localStorage === 'undefined') return '';
    const existing = localStorage.getItem(_FIRST_VISIT_KEY);
    if (existing && /^\d{4}-\d{2}-\d{2}$/.test(existing)) return existing;
    if (
      !localStorage.getItem('fa_cookie_consent_v1') &&
      !localStorage.getItem('playmaker_cookie_consent')
    ) {
      return '';
    }
    const today = _utcTodayStr();
    localStorage.setItem(_FIRST_VISIT_KEY, today);
    return today;
  } catch (_) {
    return '';
  }
}

export function hasCompletedAnyPuzzleInStorage() {
  try {
    if (typeof localStorage === 'undefined') return false;
    const streakRaw = localStorage.getItem('footy_v2_arcade_streak');
    if (streakRaw) {
      const s = JSON.parse(streakRaw);
      if (s && (s.lastPlayedDate || Number(s.current) > 0 || Number(s.best) > 0)) return true;
    }
    const checkGameJson = (raw) => {
      if (!raw || raw[0] !== '{') return false;
      const d = JSON.parse(raw);
      return Boolean(
        d &&
        (Number(d.played) > 0 ||
          (d.history && typeof d.history === 'object' && Object.keys(d.history).length > 0))
      );
    };
    const seen = new Set();
    for (const k of _KNOWN_GAME_STORAGE_KEYS) {
      seen.add(k);
      if (checkGameJson(localStorage.getItem(k))) return true;
    }
    if (typeof localStorage.length === 'number' && typeof localStorage.key === 'function') {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || seen.has(k) || !k.startsWith('footy_v2_') || _NON_GAME_V2_RE.test(k)) continue;
        if (checkGameJson(localStorage.getItem(k))) return true;
      }
    }
  } catch (_) {}
  return false;
}

export function hasPwaAutoPromptEligibility() {
  if (hasCompletedAnyPuzzleInStorage()) return true;
  const firstVisit = recordPwaFirstVisitUtc();
  return Boolean(firstVisit && firstVisit !== _utcTodayStr());
}

export function isPwaInstalledInSession() {
  return _pwaInstalledInSession || getDisplayMode() === 'standalone';
}

export function markPwaInstalledInSession() {
  _pwaInstalledInSession = true;
}

export function peekBufferedInstallPrompt() {
  return _pwaPrompt;
}

const _pwaIneligible = () => {
  if (isPwaInstalledInSession()) return true;
  try {
    return Date.now() - +localStorage.getItem('playmaker_pwa_dismissed') < 6048e5;
  } catch (_) {
    return false;
  }
};
const _pwaCall = (fn) =>
  !_pwaIneligible() &&
  hasPwaAutoPromptEligibility() &&
  _pwaLoad?.().then(
    (m) => m[fn](true),
    () => {}
  );
const _pwaEnv = () => {
  const u = (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '').toLowerCase();
  return [u, /ip(hone|ad|od)/.test(u) || (/macintosh/.test(u) && navigator.maxTouchPoints > 1)];
};
const _pwaOff = (w, p, i) => {
  w?.removeEventListener?.(_BIP, p);
  w?.removeEventListener?.(_AI, i);
};
const _pwaClear = () => {
  if (_pwaTimer) clearTimeout(_pwaTimer);
  _pwaPrompt = _pwaTimer = null;
};

const _onPwaPrompt = (e) => {
  e.preventDefault();
  _pwaPrompt = e;
  if (hasPwaAutoPromptEligibility()) {
    _pwaCall('initPWAInstall');
  }
};

const _onPwaInstalled = () => {
  _pwaInstalledInSession = true;
  _pwaClear();
  const [u, ios] = _pwaEnv();
  trackEvent('pwa_installed_success', {
    platform: ios ? 'ios' : u.includes('android') ? 'android' : 'desktop',
    install_method: 'native_prompt',
  });
  $id('fa-pwa-banner-wrap')?.remove?.();
};

const _onPuzzleCompletedBoot = () => {
  if (!_pwaLoad || _pwaIneligible() || !hasPwaAutoPromptEligibility()) return;
  if (_pwaPrompt) {
    _pwaCall('initPWAInstall');
    return;
  }
  const [, ios] = _pwaEnv();
  if (ios && !_pwaTimer) {
    _pwaTimer = setTimeout(() => _pwaCall('renderPWABanner'), 2500);
  }
};

const _detachPwaBoot = () => {
  _pwaClear();
  _pwaOff(_pwaWin, _onPwaPrompt, _onPwaInstalled);
  if (runtimeState._onPwaPuzzleCompleted === _onPuzzleCompletedBoot) {
    runtimeState._onPwaPuzzleCompleted = null;
  }
  _pwaWin = _pwaLoad = null;
};

export function ensurePwaPromptBuffer() {
  if (typeof window === 'undefined' || !window.addEventListener || _pwaWin === window) return;
  _detachPwaBoot();
  if (!window.__faPwaBuffer) (_pwaWin = window).addEventListener(_BIP, _onPwaPrompt);
}

export function initPwaBoot(loadPwa) {
  if (typeof window === 'undefined' || (_pwaWin === window && _pwaLoad)) return;
  if (_pwaWin !== window) _detachPwaBoot();
  _pwaLoad = loadPwa;
  if (!hasCompletedAnyPuzzleInStorage()) recordPwaFirstVisitUtc();
  runtimeState._onPwaPuzzleCompleted = _onPuzzleCompletedBoot;

  const buf = window.__faPwaBuffer;
  const installed = buf?.installed;
  if (buf) {
    _pwaOff(window, buf.onPrompt, buf.onInstalled);
    _pwaPrompt = buf.prompt || _pwaPrompt;
    delete window.__faPwaBuffer;
  }

  if (_pwaWin !== window) (_pwaWin = window).addEventListener?.(_BIP, _onPwaPrompt);
  window.addEventListener?.(_AI, _onPwaInstalled);

  if (installed) return _onPwaInstalled();
  if (!hasPwaAutoPromptEligibility()) return;
  if (_pwaPrompt) return _pwaCall('initPWAInstall');
  const [, ios] = _pwaEnv();
  if (loadPwa && ios && !_pwaIneligible()) {
    _pwaTimer = setTimeout(() => _pwaCall('renderPWABanner'), 2500);
  }
}

export function consumeBufferedInstallPrompt() {
  const p = _pwaPrompt;
  _detachPwaBoot();
  return p;
}

ensurePwaPromptBuffer();
