// Lazy-loaded Mixpanel Analytics & Session Replay bridge (EU data residency)

export const MP_TOKEN = '07822ab42facd43a603781563a60cd68';
export const MP_API_HOST = 'https://api-eu.mixpanel.com';
export const MP_CDN_URL = 'https://cdn.mxpnl.com/libs/mixpanel-2-latest.min.js';
export const MP_RECORD_SESSIONS_PERCENT = 10;
const MP_QUEUE_MAX = 100;
const MP_IDLE_TIMEOUT_MS = 3000;
const MP_INTERACTION_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
const MP_GAME_ROUTE_RE = /^(?:\/[a-z]{2})?\/games\/[^/]+\.html$/i;
const MP_STUB_METHODS = [
  'track',
  'identify',
  'alias',
  'register',
  'register_once',
  'unregister',
  'opt_in_tracking',
  'opt_out_tracking',
  'has_opted_in_tracking',
  'has_opted_out_tracking',
  'clear_opt_in_out_tracking',
  'start_session_recording',
  'stop_session_recording',
  'reset',
];

let _mpInitialized = false;
let _mpScriptInjected = false;
let _mpScriptScheduled = false;
let _mpOptedOut = false;
let _mpFailed = false;
let _mpIdleId = null;
let _mpTimeoutId = null;
let _mpFlushHandler = null;

function _mpWin() {
  return typeof window < 'u' ? window : null;
}

function _mpDoc() {
  return typeof document < 'u' ? document : null;
}

function _mpIsOffline() {
  return typeof navigator < 'u' && navigator?.onLine === false;
}

function _mpIsGameRoute(pathname) {
  const path = typeof pathname === 'string' ? pathname : _mpWin()?.location?.pathname || '';
  return MP_GAME_ROUTE_RE.test(path);
}

export function buildMixpanelConfig(pathname) {
  return {
    api_host: MP_API_HOST,
    persistence: 'localStorage',
    track_pageview: false,
    record_sessions_percent: MP_RECORD_SESSIONS_PERCENT,
    record_heatmap_data: _mpIsGameRoute(pathname),
    record_mask_text_selector: '[data-mp-mask], .mp-mask, #contact-form, #report-bug-form',
    record_block_selector: '[data-mp-block], .mp-block',
    record_collect_fonts: false,
  };
}

function _mpEnsureStub(win) {
  if (win.mixpanel) return win.mixpanel;
  const stub = [];
  stub._i = [];
  stub.__SV = 1.2;
  stub.people = [];
  stub.toString = (short) => (short ? 'mixpanel' : 'mixpanel (stub)');
  stub.init = (token, config, name) => {
    stub._i.push([token, config, name]);
  };
  for (const method of MP_STUB_METHODS) {
    stub[method] = (...args) => {
      if (!_mpFailed && stub.length < MP_QUEUE_MAX) {
        stub.push([method, ...args]);
      }
    };
  }
  win.mixpanel = stub;
  return stub;
}

function _mpCancelScheduledInjection() {
  const win = _mpWin();
  if (_mpIdleId !== null) {
    if (typeof win?.cancelIdleCallback === 'function') win.cancelIdleCallback(_mpIdleId);
    _mpIdleId = null;
  }
  if (_mpTimeoutId !== null) {
    if (typeof win?.clearTimeout === 'function') win.clearTimeout(_mpTimeoutId);
    else if (typeof clearTimeout === 'function') clearTimeout(_mpTimeoutId);
    _mpTimeoutId = null;
  }
  if (_mpFlushHandler && win?.removeEventListener) {
    for (const ev of MP_INTERACTION_EVENTS) {
      win.removeEventListener(ev, _mpFlushHandler, { passive: true });
    }
  }
  _mpFlushHandler = null;
  _mpScriptScheduled = false;
}

function _mpInjectScript(doc) {
  _mpCancelScheduledInjection();
  if (_mpScriptInjected || _mpFailed || _mpOptedOut || _mpIsOffline() || !doc?.createElement)
    return;
  try {
    const existing = doc.querySelector?.(`script[src="${MP_CDN_URL}"]`);
    if (existing) {
      _mpScriptInjected = true;
      return;
    }
    const script = doc.createElement('script');
    script.async = true;
    script.src = MP_CDN_URL;
    script.onerror = () => {
      _mpFailed = true;
    };
    (doc.head || doc.body || doc.documentElement)?.appendChild?.(script);
    _mpScriptInjected = true;
  } catch (_) {
    _mpFailed = true;
  }
}

function _mpScheduleScriptInjection() {
  if (_mpScriptInjected || _mpScriptScheduled || _mpFailed || _mpOptedOut || _mpIsOffline()) return;
  const win = _mpWin();
  const doc = _mpDoc();
  if (!win || !doc?.createElement) return;
  _mpScriptScheduled = true;
  const flush = () => {
    _mpInjectScript(_mpDoc());
  };
  _mpFlushHandler = flush;
  if (win.addEventListener) {
    for (const ev of MP_INTERACTION_EVENTS) {
      win.addEventListener(ev, flush, { passive: true, once: true });
    }
  }
  if (typeof win.requestIdleCallback === 'function') {
    _mpIdleId = win.requestIdleCallback(flush, { timeout: MP_IDLE_TIMEOUT_MS });
  } else if (typeof win.setTimeout === 'function') {
    _mpTimeoutId = win.setTimeout(flush, MP_IDLE_TIMEOUT_MS);
  } else if (typeof setTimeout === 'function') {
    _mpTimeoutId = setTimeout(flush, MP_IDLE_TIMEOUT_MS);
  }
}

export function flushMixpanelScript() {
  if (_mpInitialized) _mpInjectScript(_mpDoc());
}

function _mpEnsureInitialized() {
  const win = _mpWin();
  if (!win || _mpFailed) return null;
  const mp = _mpEnsureStub(win);
  if (!_mpInitialized) {
    _mpInitialized = true;
    _mpOptedOut = false;
    try {
      mp.init?.(MP_TOKEN, buildMixpanelConfig());
    } catch (_) {
      _mpFailed = true;
      return null;
    }
  }
  _mpScheduleScriptInjection();
  return mp;
}

export function syncMixpanelConsentImpl(status) {
  const win = _mpWin();
  if (!win) return;
  if (status === 'granted') {
    const wasInit = _mpInitialized;
    const wasOptedOut = _mpOptedOut;
    _mpOptedOut = false;
    const mp = _mpEnsureInitialized();
    if (!mp) return;
    if (wasInit && wasOptedOut) {
      try {
        if (Array.isArray(mp) && Array.isArray(mp._i) && mp._i[0]?.[1]) {
          mp._i[0][1].opt_out_tracking_by_default = false;
          mp._i[0][1].record_sessions_percent = MP_RECORD_SESSIONS_PERCENT;
        }
        mp.opt_in_tracking?.();
      } catch (_) {}
    }
    return;
  }

  // Consent revoked / denied: cancel any pending injection and never initialize if not already initialized
  _mpCancelScheduledInjection();
  if (!_mpInitialized && !win.mixpanel) return;
  _mpOptedOut = true;
  const mp = win.mixpanel;
  if (!mp) return;
  try {
    if (Array.isArray(mp)) {
      mp.length = 0;
      if (Array.isArray(mp._i) && mp._i[0]?.[1]) {
        mp._i[0][1].opt_out_tracking_by_default = true;
        mp._i[0][1].record_sessions_percent = 0;
      }
    }
    mp.stop_session_recording?.();
    mp.opt_out_tracking?.();
    mp.reset?.();
  } catch (_) {}
}

export function trackMixpanelEventImpl(eventName, props) {
  if (!eventName || _mpOptedOut || _mpFailed) return;
  const win = _mpWin();
  if (!win || win.FootyConsent?.getConsent?.() !== 'granted') return;
  const mp = _mpEnsureInitialized();
  if (!mp || typeof mp.track !== 'function') return;
  try {
    const clean = {};
    if (props && typeof props === 'object') {
      for (const [k, v] of Object.entries(props)) {
        if (v !== undefined && k !== 'transport_type') clean[k] = v;
      }
    }
    mp.track(eventName, clean);
  } catch (_) {}
}

export function mixpanelBridge(a, b) {
  if (a === '_flush') return flushMixpanelScript();
  return b === undefined ? syncMixpanelConsentImpl(a) : trackMixpanelEventImpl(a, b);
}
export const mp = mixpanelBridge;
