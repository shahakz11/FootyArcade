// Synchronous beforeinstallprompt buffer and lightweight PWA boot listener
// shared by shell.js, index.js, and pwa.js so pwa.js stays off the critical boot path.
import { $id, getDisplayMode, todayStr } from './core.js';
import { runtimeState } from './state.js';
import { safeTry, trackEvent, W } from './analytics.js';

const _BIP = 'beforeinstallprompt',
  _AI = 'appinstalled',
  _FV = 'playmaker_pwa_first_visit_utc';

let _pwaWin = null,
  _pwaLoad = null,
  _pwaTimer = null;

export function hasPwaAutoPromptEligibility() {
  return safeTry(() => {
    const ls = localStorage;
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i),
        raw = k?.startsWith('footy_v2_') && ls.getItem(k);
      if (
        raw?.[0] === '{' &&
        /"lastPlayedDate"\s*:\s*"\d{4}-|"(?:current|best|played)"\s*:\s*[1-9]|"history"\s*:\s*\{[^}]/.test(
          raw
        )
      )
        return true;
    }
    const cur = ls.getItem(_FV),
      today = todayStr();
    if (cur?.length === 10 && cur[4] === '-') return cur !== today;
    if (ls.getItem('fa_cookie_consent_v1') || ls.getItem('playmaker_cookie_consent'))
      ls.setItem(_FV, today);
    return false;
  }, false);
}

const _canPwaAuto = () =>
  !runtimeState._pi &&
  getDisplayMode() !== 'standalone' &&
  !safeTry(() => Date.now() - +localStorage.getItem('playmaker_pwa_dismissed') < 6048e5, false) &&
  hasPwaAutoPromptEligibility();
const _pwaCall = (fn, arg) =>
  _canPwaAuto() &&
  _pwaLoad?.().then(
    (m) => m[fn](true, arg),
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
  runtimeState._pp = _pwaTimer = null;
};
const _schedulePwaBoot = () => {
  if (!_pwaLoad || !_canPwaAuto()) return;
  if (runtimeState._pp) return _pwaCall('initPWAInstall');
  if (_pwaEnv()[1] && !_pwaTimer)
    _pwaTimer = setTimeout(() => {
      _pwaTimer = null;
      _pwaCall('initPWAInstall', true);
    }, 2500);
};

const _onPwaPrompt = (e) => {
  e.preventDefault();
  runtimeState._pp = e;
  _pwaCall('initPWAInstall');
};

const _onPwaInstalled = () => {
  runtimeState._pi = true;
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
  if (runtimeState._pc === _schedulePwaBoot) runtimeState._pc = null;
  _pwaWin = _pwaLoad = null;
};

export function ensurePwaPromptBuffer() {
  const w = W();
  if (!w?.addEventListener || _pwaWin === w) return;
  _detachPwaBoot();
  if (!w.__faPwaBuffer) (_pwaWin = w).addEventListener(_BIP, _onPwaPrompt);
}

export function initPwaBoot(loadPwa) {
  const w = W();
  if (!w || (_pwaWin === w && _pwaLoad)) return;
  if (_pwaWin !== w) _detachPwaBoot();
  _pwaLoad = loadPwa;
  runtimeState._pc = _schedulePwaBoot;

  const buf = w.__faPwaBuffer;
  const installed = buf?.installed;
  if (buf) {
    _pwaOff(w, buf.onPrompt, buf.onInstalled);
    runtimeState._pp = buf.prompt || runtimeState._pp;
    delete w.__faPwaBuffer;
  }

  if (_pwaWin !== w) (_pwaWin = w).addEventListener?.(_BIP, _onPwaPrompt);
  w.addEventListener?.(_AI, _onPwaInstalled);

  if (installed) return _onPwaInstalled();
  _schedulePwaBoot();
}

export function consumeBufferedInstallPrompt() {
  const p = runtimeState._pp || null;
  _detachPwaBoot();
  return p;
}

ensurePwaPromptBuffer();
