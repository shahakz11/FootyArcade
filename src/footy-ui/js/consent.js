// GDPR Cookie Consent & Google Consent Mode v2
import { _tKey, isLeagueLoadInFlight } from './core.js';
import { runtimeState } from './state.js';
import { toast } from './notifications.js';
import { hasPwaAutoPromptEligibility } from './pwa-prompt-buffer.js';
import {
  bindAnalyticsFlushListeners,
  clearAnalyticsBatchQueue,
  clearAttributionStorage,
  captureLandingAttribution,
  clearPreConsentEvents,
  flushPreConsentEvents,
  getActiveGameMetadata,
  replayOfflineTelemetryQueue,
  syncMixpanelConsent,
  trackEvent,
  withBatchHold,
} from './analytics.js';

// ────────────────────────────────────────────────────────
// ────────────────────────────────────────────────────────
// 10. GDPR Cookie Consent & Google Consent Mode v2
// ────────────────────────────────────────────────────────
function updateGtagConsent(status) {
  if (typeof window < 'u') {
    window.gtag?.('consent', 'update', {
      ad_storage: status,
      ad_user_data: status,
      ad_personalization: status,
      analytics_storage: status,
    });
  }
}

export const FootyConsent = {
  STORAGE_KEY: 'playmaker_cookie_consent',
  LEGACY_KEY: 'footy_consent',

  getConsent() {
    try {
      const s = localStorage,
        stored = s.getItem(this.STORAGE_KEY);
      if (stored === 'granted' || stored === 'denied') return stored;
      const legacy = s.getItem(this.LEGACY_KEY);
      if (legacy === 'accepted' || legacy === 'declined') {
        const mapped = legacy === 'accepted' ? 'granted' : 'denied';
        s.setItem(this.STORAGE_KEY, mapped);
        return mapped;
      }
    } catch {}
    return null;
  },

  setConsent(status) {
    const isGranted = status === 'granted';
    const normalized = isGranted ? 'granted' : 'denied';
    try {
      const s = localStorage;
      s.setItem(this.STORAGE_KEY, normalized);
      s.setItem(this.LEGACY_KEY, isGranted ? 'accepted' : 'declined');
      if (!isGranted) s.removeItem('footy_visitor_id');
    } catch {}
    hasPwaAutoPromptEligibility();

    if (!isGranted) {
      try {
        sessionStorage.removeItem('footy_session_id');
      } catch {}
      clearAttributionStorage();
      clearPreConsentEvents();
      clearAnalyticsBatchQueue();
      replayOfflineTelemetryQueue();
    }

    updateGtagConsent(normalized);
    syncMixpanelConsent(normalized);

    if (isGranted) {
      withBatchHold(() => {
        flushPreConsentEvents();
        replayOfflineTelemetryQueue();
        if (
          !runtimeState.hasTrackedPageView &&
          !isLeagueLoadInFlight(getActiveGameMetadata().gameId)
        ) {
          trackEvent('page_view');
        }
        trackEvent('cookie_consent_decision', { consent_status: normalized });
      });
    }

    this._deferredShow = null;
    this.hideBanner();

    if (typeof FootyI18n !== 'undefined') {
      toast(_tKey('toast_consent_saved', ''), 'success');
    }
  },

  _lastTriggerEl: null,
  _hideTimer: null,
  _resizeHandler: null,
  _deferredShow: null,
  _dialogListenerWin: null,
  _cssWaitCleanup: null,

  _isDialogOpen() {
    return Boolean(
      runtimeState._footyDialog?.isOpen?.() ||
      (typeof window < 'u' && window.FootyUI?.FootyDialog?.isOpen?.())
    );
  },

  _ensureDialogListener() {
    if (typeof window > 'u' || !window.addEventListener) return;
    if (this._dialogListenerWin === window) return;
    this._dialogListenerWin = window;
    window.addEventListener('footy:dialog-change', this._onDialogChange);
  },

  _onDialogChange() {
    if (FootyConsent._isDialogOpen()) {
      const suspended = runtimeState._consentUi?.suspendBanner?.(FootyConsent);
      if (suspended && !FootyConsent.getConsent() && !FootyConsent._deferredShow) {
        FootyConsent._deferredShow = {};
      }
      return;
    }

    if (FootyConsent._deferredShow) {
      const opts = FootyConsent._deferredShow;
      FootyConsent._deferredShow = null;
      if (!FootyConsent.getConsent() || opts.force) {
        FootyConsent.showBanner(opts);
        return;
      }
    }

    if (FootyConsent.getConsent()) {
      runtimeState._consentUi?.cleanupSuspendedBanner?.(FootyConsent);
    } else {
      runtimeState._consentUi?.resumeBanner?.(FootyConsent);
    }
  },

  showBanner(options = {}) {
    const opts = options || {};
    this._ensureDialogListener();
    if (!opts.force && this._isDialogOpen()) {
      this._deferredShow = opts;
      runtimeState._consentUi?.suspendBanner?.(this);
      return;
    }
    this._deferredShow = null;
    if (runtimeState._consentUi) {
      runtimeState._consentUi.showBanner(this, opts);
      return;
    }
    return runtimeState
      ._loadConsentUi?.()
      .then((m) => m?.showConsentBanner?.(this, opts))
      .catch(() => {});
  },

  hideBanner() {
    this._deferredShow = null;
    this._cssWaitCleanup?.();
    this._cssWaitCleanup = null;
    runtimeState._consentUi?.hideBanner(this);
  },

  bindSettingsTriggers() {
    if (typeof document > 'u') return;
    document.querySelectorAll('[data-action="open-cookie-settings"]').forEach((btn) => {
      btn.removeEventListener('click', this._onTriggerClick);
      btn.addEventListener('click', this._onTriggerClick);
    });
  },

  _onTriggerClick(e) {
    e?.preventDefault?.();
    FootyConsent._lastTriggerEl =
      e?.currentTarget || (typeof document < 'u' ? document.activeElement : null);
    FootyConsent.showBanner({ focus: true, scrollIntoView: true, force: true });
  },
};

export function initAnalyticsAndConsent() {
  bindAnalyticsFlushListeners();
  const consent = FootyConsent.getConsent();
  if (consent !== 'denied') captureLandingAttribution();
  if (!consent) FootyConsent.showBanner();
  else {
    updateGtagConsent(consent);
    syncMixpanelConsent(consent);
    replayOfflineTelemetryQueue();
  }
  FootyConsent.bindSettingsTriggers();

  if (typeof window < 'u') {
    window.addEventListener?.('online', replayOfflineTelemetryQueue);
    const logErr = (description, fatal) => {
      if (FootyConsent.getConsent() === 'granted')
        window.gtag?.('event', 'exception', { description, fatal });
    };
    window.addEventListener('error', (e) =>
      logErr(`${e.message} at ${e.filename}:${e.lineno}`, true)
    );
    window.addEventListener('unhandledrejection', (e) =>
      logErr(`Unhandled Promise: ${e.reason?.message || e.reason || 'unknown'}`, false)
    );
  }
}
