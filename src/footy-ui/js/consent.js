// GDPR Cookie Consent & Google Consent Mode v2
import { _tKey, isLeagueLoadInFlight } from './core.js';
import { runtimeState } from './state.js';
import { toast } from './notifications.js';
import { hasPwaAutoPromptEligibility } from './pwa-prompt-buffer.js';
import {
  W,
  D,
  safeTry,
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
// 10. GDPR Cookie Consent & Google Consent Mode v2
// ────────────────────────────────────────────────────────
function updateGtagConsent(status) {
  W()?.gtag?.('consent', 'update', {
    ad_storage: status,
    ad_user_data: status,
    ad_personalization: status,
    analytics_storage: status,
  });
  syncMixpanelConsent(status);
}

export const FootyConsent = {
  STORAGE_KEY: 'playmaker_cookie_consent',
  LEGACY_KEY: 'footy_consent',

  getConsent() {
    return safeTry(() => {
      const s = localStorage,
        stored = s.getItem(this.STORAGE_KEY);
      if (stored === 'granted' || stored === 'denied') return stored;
      const legacy = s.getItem(this.LEGACY_KEY);
      if (legacy === 'accepted' || legacy === 'declined') {
        const mapped = legacy === 'accepted' ? 'granted' : 'denied';
        s.setItem(this.STORAGE_KEY, mapped);
        return mapped;
      }
      return null;
    }, null);
  },

  setConsent(status) {
    const isGranted = status === 'granted',
      normalized = isGranted ? 'granted' : 'denied';
    safeTry(() => {
      const s = localStorage;
      s.setItem(this.STORAGE_KEY, normalized);
      s.setItem(this.LEGACY_KEY, isGranted ? 'accepted' : 'declined');
      if (!isGranted) s.removeItem('footy_visitor_id');
    });
    hasPwaAutoPromptEligibility();

    if (!isGranted) {
      safeTry(() => sessionStorage.removeItem('footy_session_id'));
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

    this._deferredShow = null;
    this.hideBanner();

    if (typeof FootyI18n < 'u') toast(_tKey('toast_consent_saved', ''), 'success');
  },

  _isDialogOpen() {
    return !!(runtimeState._footyDialog?.isOpen?.() || W()?.FootyUI?.FootyDialog?.isOpen?.());
  },

  _ensureDialogListener() {
    const win = W();
    if (!win?.addEventListener || this._dialogListenerWin === win) return;
    this._dialogListenerWin = win;
    win.addEventListener('footy:dialog-change', this._onDialogChange);
  },

  _onDialogChange() {
    const fc = FootyConsent,
      ui = runtimeState._consentUi;
    if (fc._isDialogOpen()) {
      if (ui?.suspendBanner?.(fc) && !fc.getConsent() && !fc._deferredShow) fc._deferredShow = {};
      return;
    }
    if (fc._deferredShow) {
      const opts = fc._deferredShow;
      fc._deferredShow = null;
      if (!fc.getConsent() || opts.force) return fc.showBanner(opts);
    }
    ui?.[fc.getConsent() ? 'cleanupSuspendedBanner' : 'resumeBanner']?.(fc);
  },

  showBanner(opts = {}) {
    opts ||= {};
    this._ensureDialogListener();
    const ui = runtimeState._consentUi;
    if (!opts.force && this._isDialogOpen()) {
      this._deferredShow = opts;
      return ui?.suspendBanner?.(this);
    }
    this._deferredShow = null;
    if (ui) return ui.showBanner(this, opts);
    return runtimeState._loadConsentUi?.().then(
      (m) => m?.showConsentBanner?.(this, opts),
      () => {}
    );
  },

  hideBanner() {
    this._deferredShow = null;
    this._cssWaitCleanup?.();
    this._cssWaitCleanup = null;
    runtimeState._consentUi?.hideBanner(this);
  },

  bindSettingsTriggers() {
    D()
      ?.querySelectorAll('[data-action="open-cookie-settings"]')
      .forEach((btn) => {
        btn.removeEventListener('click', this._onTriggerClick);
        btn.addEventListener('click', this._onTriggerClick);
      });
  },

  _onTriggerClick(e) {
    e?.preventDefault?.();
    FootyConsent._lastTriggerEl = e?.currentTarget || D()?.activeElement || null;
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
    replayOfflineTelemetryQueue();
  }
  FootyConsent.bindSettingsTriggers();

  const win = W();
  if (win) {
    win.addEventListener?.('online', replayOfflineTelemetryQueue);
    const logErr = (description, fatal) =>
      FootyConsent.getConsent() === 'granted' &&
      win.gtag?.('event', 'exception', { description, fatal });
    win.addEventListener('error', (e) => logErr(`${e.message} at ${e.filename}:${e.lineno}`, true));
    win.addEventListener('unhandledrejection', (e) =>
      logErr(`Unhandled Promise: ${e.reason?.message || e.reason || 'unknown'}`, false)
    );
  }
}
