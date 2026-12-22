// GDPR Cookie Consent & Google Consent Mode v2
import {
  $id,
  $el,
  isSpanishLocale,
  uiT,
  _tKey,
  faIconSvg,
  ICON_COOKIE,
  isLeagueLoadInFlight,
} from './core.js';
import { runtimeState } from './state.js';
import { toast } from './notifications.js';
import {
  clearAttributionStorage,
  captureLandingAttribution,
  clearPreConsentEvents,
  flushPreConsentEvents,
  getActiveGameMetadata,
  trackEvent,
} from './analytics.js';

// ────────────────────────────────────────────────────────
// ────────────────────────────────────────────────────────
// 10. GDPR Cookie Consent & Google Consent Mode v2
// ────────────────────────────────────────────────────────
function updateGtagConsent(status) {
  if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
    window.gtag('consent', 'update', {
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
        if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem('footy_session_id');
      } catch (e) {}
      clearAttributionStorage();
      clearPreConsentEvents();
    }

    updateGtagConsent(normalized);

    if (isGranted && typeof trackEvent === 'function') {
      flushPreConsentEvents();
      if (
        !runtimeState.hasTrackedPageView &&
        !isLeagueLoadInFlight(getActiveGameMetadata().gameId)
      ) {
        trackEvent('page_view');
      }
      trackEvent('cookie_consent_decision', { consent_status: normalized });
    }

    this.hideBanner();

    if (typeof FootyI18n !== 'undefined' && typeof toast === 'function') {
      toast(_tKey('toast_consent_saved', ''), 'success');
    }
  },

  _lastTriggerEl: null,
  _hideTimer: null,
  _resizeHandler: null,

  _syncBannerMetrics(banner) {
    if (!banner || typeof document === 'undefined') return;
    const rect = banner.getBoundingClientRect?.();
    let heightPx = 0;
    if (rect?.height > 0) {
      heightPx = Math.ceil(
        typeof window !== 'undefined' && window.innerHeight > 0 && typeof rect.top === 'number'
          ? Math.max(rect.height, window.innerHeight - rect.top)
          : rect.height
      );
    } else if (banner.offsetHeight > 0) {
      heightPx = Math.ceil(banner.offsetHeight);
    }
    document.documentElement?.style?.setProperty?.('--fa-consent-height', `${heightPx}px`);
    document.body?.classList?.add?.('fa-consent-open');
  },

  _clearBannerMetrics() {
    if (typeof document !== 'undefined') {
      document.documentElement?.style?.setProperty?.('--fa-consent-height', '0px');
      document.body?.classList?.remove?.('fa-consent-open');
    }
    if (this._resizeHandler && typeof window !== 'undefined') {
      window.removeEventListener?.('resize', this._resizeHandler);
      this._resizeHandler = null;
    }
  },

  showBanner(options = {}) {
    const opts = options || {};
    const existing = $id('fa-cookie-consent-banner');
    if (existing) {
      if (this._hideTimer) {
        clearTimeout(this._hideTimer);
        this._hideTimer = null;
      }
      existing.style.opacity = '';
      existing.style.transform = '';
      this._syncBannerMetrics(existing);
      this._focusAndScrollBanner(existing, opts);
      return;
    }

    const banner = $el('div');
    banner.id = 'fa-cookie-consent-banner';
    banner.className = 'fa-consent-banner';
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-labelledby', 'fa-consent-title');

    const prefix = isSpanishLocale() ? '/es' : '';
    const link = (p, k, fb) =>
      `<a href="${prefix}/${p}.html" class="text-accent underline hover:brightness-110 transition-colors">${uiT(k, fb)}</a>`;

    banner.innerHTML =
      `<div class="fa-consent-content"><h2 id="fa-consent-title" tabindex="-1" class="sr-only">${uiT('cookie_consent_title', 'COOKIE PREFERENCES')}</h2>` +
      `<div class="fa-consent-copy">${faIconSvg(ICON_COOKIE, 20, 'text-accent fa-consent-icon select-none shrink-0')}` +
      `<p class="fa-consent-text">${uiT('cookie_consent_msg', '')} ${link('privacy', 'cookie_privacy_link', 'Privacy')} ` +
      `<span class="text-white/30" aria-hidden="true">&middot;</span> ` +
      `${link('terms', 'cookie_terms_link', 'Terms')}</p></div>` +
      `<div class="fa-consent-actions"><button id="fa-consent-decline" type="button" class="fa-consent-btn bg-surface-container-high border border-white/10 hover:border-white/20 text-on-surface-variant hover:text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer">${uiT('cookie_consent_decline', 'DECLINE')}</button>` +
      `<button id="fa-consent-accept" type="button" class="fa-consent-btn bg-accent text-black font-bold uppercase tracking-wider rounded-xl text-xs hover:brightness-110 active:scale-95 transition-all shadow-lg shadow-accent/20 cursor-pointer">${uiT('cookie_consent_accept', 'ACCEPT')}</button></div></div>`;

    document.body?.appendChild?.(banner);

    this._syncBannerMetrics(banner);
    const syncLive = () => {
      const liveBanner = $id('fa-cookie-consent-banner');
      if (liveBanner) this._syncBannerMetrics(liveBanner);
    };
    banner.addEventListener?.(
      'animationend',
      () => {
        if (!this._hideTimer && $id('fa-cookie-consent-banner') === banner) {
          this._syncBannerMetrics(banner);
        }
      },
      { once: true }
    );
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame?.(syncLive);
      if (this._resizeHandler) window.removeEventListener?.('resize', this._resizeHandler);
      this._resizeHandler = syncLive;
      window.addEventListener?.('resize', syncLive);
    }

    $id('fa-consent-accept')?.addEventListener('click', () => this.setConsent('granted'));
    $id('fa-consent-decline')?.addEventListener('click', () => this.setConsent('denied'));

    this._focusAndScrollBanner(banner, opts);
  },

  _focusNoScroll(el) {
    try {
      el.focus({ preventScroll: true });
    } catch (_) {
      el.focus();
    }
  },

  _focusAndScrollBanner(banner, opts) {
    if (!banner || !opts?.focus) return;
    const ids = ['fa-consent-decline', 'fa-consent-accept', 'fa-consent-title'];
    const target =
      (typeof banner.querySelector === 'function'
        ? ids.map((id) => banner.querySelector(`#${id}`)).find(Boolean)
        : null) || ids.map($id).find(Boolean);
    if (typeof target?.focus === 'function') this._focusNoScroll(target);
  },

  hideBanner() {
    const el = $id('fa-cookie-consent-banner');
    const triggerEl = this._lastTriggerEl;
    this._lastTriggerEl = null;
    this._clearBannerMetrics();

    if (el) {
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      const focusWasInside = Boolean(activeEl && (activeEl === el || el.contains?.(activeEl)));

      if (triggerEl && triggerEl.isConnected !== false && typeof triggerEl.focus === 'function') {
        try {
          triggerEl.focus();
        } catch (e) {}
      } else if (focusWasInside && typeof document.querySelector === 'function') {
        const mainEl = document.querySelector('main');
        if (typeof mainEl?.focus === 'function') {
          if (mainEl.hasAttribute && !mainEl.hasAttribute('tabindex')) {
            mainEl.setAttribute('tabindex', '-1');
          }
          this._focusNoScroll(mainEl);
        }
      }

      el.style.opacity = '0';
      el.style.transform = 'translateY(16px)';
      if (this._hideTimer) clearTimeout(this._hideTimer);
      this._hideTimer = setTimeout(() => {
        this._hideTimer = null;
        el.remove?.();
      }, 200);
    }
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
  const consent = FootyConsent.getConsent();
  if (consent !== 'denied') {
    captureLandingAttribution();
  }
  if (!consent) {
    FootyConsent.showBanner();
  } else {
    updateGtagConsent(consent);
  }
  FootyConsent.bindSettingsTriggers();

  // Error tracking catcher (anonymous exception logging)
  if (typeof window !== 'undefined') {
    const logErr = (description, fatal) => {
      if (FootyConsent.getConsent() === 'granted' && window.gtag) {
        window.gtag('event', 'exception', { description, fatal });
      }
    };
    window.addEventListener('error', (e) =>
      logErr(`${e.message} at ${e.filename}:${e.lineno}`, true)
    );
    window.addEventListener('unhandledrejection', (e) =>
      logErr(`Unhandled Promise: ${e.reason ? e.reason.message || e.reason : 'unknown'}`, false)
    );
  }
}
