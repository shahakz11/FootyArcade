// Synchronous beforeinstallprompt buffer and lightweight PWA boot listener
// shared by shell.js, index.js, and pwa.js so pwa.js stays off the critical boot path.
import { $id, getDisplayMode } from './core.js';
import { trackEvent } from './analytics.js';

const _BIP = 'beforeinstallprompt',
  _AI = 'appinstalled';
let _pwaPrompt = null,
  _pwaWin = null,
  _pwaLoad = null,
  _pwaTimer = null;

const _pwaIneligible = () => {
  if (getDisplayMode() === 'standalone') return true;
  try {
    return Date.now() - +localStorage.getItem('playmaker_pwa_dismissed') < 6048e5;
  } catch (_) {
    return false;
  }
};
const _pwaCall = (fn) =>
  !_pwaIneligible() &&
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
  _pwaCall('initPWAInstall');
};

const _onPwaInstalled = () => {
  _pwaClear();
  const [u, ios] = _pwaEnv();
  trackEvent('pwa_installed_success', {
    platform: ios ? 'ios' : u.includes('android') ? 'android' : 'desktop',
    install_method: 'native_prompt',
  });
  $id('fa-pwa-banner-wrap')?.remove?.();
};

const _detachPwaBoot = () => {
  _pwaClear();
  _pwaOff(_pwaWin, _onPwaPrompt, _onPwaInstalled);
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
  if (_pwaPrompt) return _pwaCall('initPWAInstall');
  const [u, ios] = _pwaEnv();
  if (loadPwa && ios && !/crios|fxios/.test(u) && !_pwaIneligible()) {
    _pwaTimer = setTimeout(() => _pwaCall('renderPWABanner'), 2500);
  }
}

export function consumeBufferedInstallPrompt() {
  const p = _pwaPrompt;
  _detachPwaBoot();
  return p;
}

ensurePwaPromptBuffer();
