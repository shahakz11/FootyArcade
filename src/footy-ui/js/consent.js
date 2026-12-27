// GDPR Cookie Consent & Google Consent Mode v2
import { _tKey, isLeagueLoadInFlight } from './core.js';
import { runtimeState } from './state.js';
import { toast } from './notifications.js';
import {
  bindAnalyticsFlushListeners,
  clearAnalyticsBatchQueue,
  clearAttributionStorage,
  captureLandingAttribution,
  clearPreConsentEvents,
  flushPreConsentEvents,
  getActiveGameMetadata,
  replayOfflineTelemetryQueue,
  trackEvent,
  withBatchHold,
} from './analytics.js';

// ────────────────────────────────────────────────────────
// ────────────────────────────────────────────────────────
// 10. GDPR Cookie Consent & Google Consent Mode v2
// ────────────────────────────────────────────────────────
function updateGtagConsent(status) {
  if (typeof window !== 'undefined') {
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
      const stored = localStorage.getItem(this.STORAGE_KEY);
      if (stored === 'granted' || stored === 'denied') {
        return stored;
      }
      const legacy = localStorage.getItem(this.LEGACY_KEY);
      if (legacy === 'accepted' || legacy === 'declined') {
        const mapped = legacy === 'accepted' ? 'granted' : 'denied';
        localStorage.setItem(this.STORAGE_KEY, mapped);
        return mapped;
      }
    } catch (e) {}
    return null;
  },

  setConsent(status) {
    const isGranted = status === 'granted';
    const normalized = isGranted ? 'granted' : 'denied';
    try {
      localStorage.setItem(this.STORAGE_KEY, normalized);
      localStorage.setItem(this.LEGACY_KEY, isGranted ? 'accepted' : 'declined');
      if (!isGranted) localStorage.removeItem('footy_visitor_id');
    } catch (e) {}

    if (!isGranted) {
      try {
        sessionStorage.removeItem('footy_session_id');
      } catch (e) {}
      clearAttributionStorage();
      clearPreConsentEvents();
      clearAnalyticsBatchQueue();
      replayOfflineTelemetryQueue();
    }

    updateGtagConsent(normalized);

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

    this.hideBanner();

    if (typeof FootyI18n !== 'undefined') {
      toast(_tKey('toast_consent_saved', ''), 'success');
    }
  },

  _lastTriggerEl: null,
  _hideTimer: null,
  _resizeHandler: null,

  showBanner(options = {}) {
    if (runtimeState._consentUi) {
      runtimeState._consentUi.showBanner(this, options);
      return;
    }
    return runtimeState
      ._loadConsentUi?.()
      .then((m) => m?.showConsentBanner?.(this, options))
      .catch(() => {});
  },

  hideBanner() {
    runtimeState._consentUi?.hideBanner(this);
  },

  bindSettingsTriggers() {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('[data-action="open-cookie-settings"]').forEach((btn) => {
      btn.removeEventListener('click', this._onTriggerClick);
      btn.addEventListener('click', this._onTriggerClick);
    });
  },

  _onTriggerClick(e) {
    e?.preventDefault?.();
    FootyConsent._lastTriggerEl =
      e?.currentTarget || (typeof document !== 'undefined' ? document.activeElement : null);
    FootyConsent.showBanner({ focus: true, scrollIntoView: true });
  },
};

export function initAnalyticsAndConsent() {
  bindAnalyticsFlushListeners();
  const consent = FootyConsent.getConsent();
  if (consent !== 'denied') captureLandingAttribution();
  if (!consent) {
    FootyConsent.showBanner();
  } else {
    updateGtagConsent(consent);
    replayOfflineTelemetryQueue();
  }
  FootyConsent.bindSettingsTriggers();

  // Error tracking catcher (anonymous exception logging)
  if (typeof window !== 'undefined') {
    window.addEventListener?.('online', replayOfflineTelemetryQueue);
    const logErr = (description, fatal) => {
      if (FootyConsent.getConsent() === 'granted') {
        window.gtag?.('event', 'exception', { description, fatal });
      }
    };
    window.addEventListener('error', (e) =>
      logErr(`${e.message} at ${e.filename}:${e.lineno}`, true)
    );
    window.addEventListener('unhandledrejection', (e) =>
      logErr(`Unhandled Promise: ${e.reason?.message || e.reason || 'unknown'}`, false)
    );
  }
}
