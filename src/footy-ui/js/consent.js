// GDPR Cookie Consent & Google Consent Mode v2
import { $id, $el, isSpanishLocale, uiT, _tKey } from './core.js';
import { runtimeState } from './state.js';
import { toast } from './notifications.js';
import {
  clearAttributionStorage,
  captureLandingAttribution,
  clearPreConsentEvents,
  flushPreConsentEvents,
  trackEvent,
} from './analytics.js';

// ────────────────────────────────────────────────────────
// ────────────────────────────────────────────────────────
// 10. GDPR Cookie Consent & Google Consent Mode v2
// ────────────────────────────────────────────────────────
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
      if (legacy === 'accepted') {
        localStorage.setItem(this.STORAGE_KEY, 'granted');
        return 'granted';
      }
      if (legacy === 'declined') {
        localStorage.setItem(this.STORAGE_KEY, 'denied');
        return 'denied';
      }
    } catch (e) {}
    return null;
  },

  setConsent(status) {
    const normalized = status === 'granted' ? 'granted' : 'denied';
    try {
      localStorage.setItem(this.STORAGE_KEY, normalized);
      localStorage.setItem(this.LEGACY_KEY, normalized === 'granted' ? 'accepted' : 'declined');
      if (normalized === 'denied') {
        localStorage.removeItem('footy_visitor_id');
      }
    } catch (e) {}

    if (normalized === 'denied') {
      try {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.removeItem('footy_session_id');
        }
      } catch (e) {}
      clearAttributionStorage();
      clearPreConsentEvents();
    }

    if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
      window.gtag('consent', 'update', {
        ad_storage: normalized,
        ad_user_data: normalized,
        ad_personalization: normalized,
        analytics_storage: normalized,
      });
    }

    if (normalized === 'granted' && typeof trackEvent === 'function') {
      if (!runtimeState.hasTrackedPageView) {
        trackEvent('page_view');
      }
      trackEvent('cookie_consent_decision', { consent_status: normalized });
      flushPreConsentEvents();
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
    let heightPx = 0;
    const rect = banner.getBoundingClientRect?.();
    if (rect?.height > 0) {
      heightPx =
        typeof window !== 'undefined' &&
        typeof window.innerHeight === 'number' &&
        window.innerHeight > 0 &&
        typeof rect.top === 'number'
          ? Math.max(Math.ceil(rect.height), Math.ceil(window.innerHeight - rect.top))
          : Math.ceil(rect.height);
    }
    if (!heightPx && typeof banner.offsetHeight === 'number' && banner.offsetHeight > 0) {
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

    const isEs = isSpanishLocale();
    const privacyPath = isEs ? '/es/privacy.html' : '/privacy.html';
    const termsPath = isEs ? '/es/terms.html' : '/terms.html';
    const title = uiT('cookie_consent_title', 'COOKIE PREFERENCES');
    const msg = uiT('cookie_consent_msg', '');
    const privacyText = uiT('cookie_privacy_link', 'Privacy');
    const termsText = uiT('cookie_terms_link', 'Terms');
    const declineText = uiT('cookie_consent_decline', 'DECLINE');
    const acceptText = uiT('cookie_consent_accept', 'ACCEPT');

    banner.innerHTML =
      `<div class="fa-consent-content"><h2 id="fa-consent-title" tabindex="-1" class="sr-only">${title}</h2>` +
      `<div class="fa-consent-copy"><span class="material-symbols-outlined text-accent fa-consent-icon select-none" aria-hidden="true">cookie</span>` +
      `<p class="fa-consent-text">${msg} <a href="${privacyPath}" class="text-accent underline hover:brightness-110 transition-colors">${privacyText}</a> ` +
      `<span class="text-white/30" aria-hidden="true">&middot;</span> ` +
      `<a href="${termsPath}" class="text-accent underline hover:brightness-110 transition-colors">${termsText}</a></p></div>` +
      `<div class="fa-consent-actions"><button id="fa-consent-decline" type="button" class="fa-consent-btn bg-surface-container-high border border-white/10 hover:border-white/20 text-on-surface-variant hover:text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer">${declineText}</button>` +
      `<button id="fa-consent-accept" type="button" class="fa-consent-btn bg-accent text-black font-bold uppercase tracking-wider rounded-xl text-xs hover:brightness-110 active:scale-95 transition-all shadow-lg shadow-accent/20 cursor-pointer">${acceptText}</button></div></div>`;

    if (document.body && typeof document.body.appendChild === 'function') {
      document.body.appendChild(banner);
    }

    this._syncBannerMetrics(banner);
    if (typeof banner.addEventListener === 'function') {
      banner.addEventListener(
        'animationend',
        () => {
          const liveBanner = $id('fa-cookie-consent-banner');
          if (!this._hideTimer && liveBanner === banner) this._syncBannerMetrics(liveBanner);
        },
        { once: true }
      );
    }
    if (typeof window !== 'undefined') {
      if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
          const liveBanner = $id('fa-cookie-consent-banner');
          if (liveBanner) this._syncBannerMetrics(liveBanner);
        });
      }
      if (typeof window.addEventListener === 'function') {
        if (this._resizeHandler && typeof window.removeEventListener === 'function') {
          window.removeEventListener('resize', this._resizeHandler);
        }
        this._resizeHandler = () => {
          const liveBanner = $id('fa-cookie-consent-banner');
          if (liveBanner) this._syncBannerMetrics(liveBanner);
        };
        window.addEventListener('resize', this._resizeHandler);
      }
    }

    const acceptBtn = $id('fa-consent-accept');
    if (acceptBtn) {
      acceptBtn.addEventListener('click', () => {
        this.setConsent('granted');
      });
    }

    const declineBtn = $id('fa-consent-decline');
    if (declineBtn) {
      declineBtn.addEventListener('click', () => {
        this.setConsent('denied');
      });
    }

    this._focusAndScrollBanner(banner, opts);
  },

  _focusAndScrollBanner(banner, opts) {
    if (!banner || !opts) return;
    if (opts.focus) {
      const focusTarget =
        (typeof banner.querySelector === 'function'
          ? banner.querySelector('#fa-consent-decline') ||
            banner.querySelector('#fa-consent-accept') ||
            banner.querySelector('#fa-consent-title')
          : null) ||
        $id('fa-consent-decline') ||
        $id('fa-consent-accept') ||
        $id('fa-consent-title');
      if (focusTarget && typeof focusTarget.focus === 'function') {
        try {
          focusTarget.focus({ preventScroll: true });
        } catch (e) {
          focusTarget.focus();
        }
      }
    }
  },

  hideBanner() {
    const el = $id('fa-cookie-consent-banner');
    const triggerEl = this._lastTriggerEl;
    this._lastTriggerEl = null;
    this._clearBannerMetrics();

    if (el) {
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      const focusWasInside = Boolean(
        activeEl &&
        (activeEl === el || (typeof el.contains === 'function' && el.contains(activeEl)))
      );

      if (triggerEl && triggerEl.isConnected !== false && typeof triggerEl.focus === 'function') {
        try {
          triggerEl.focus();
        } catch (e) {}
      } else if (focusWasInside && typeof document.querySelector === 'function') {
        const mainEl = document.querySelector('main');
        if (mainEl && typeof mainEl.focus === 'function') {
          if (typeof mainEl.hasAttribute === 'function' && !mainEl.hasAttribute('tabindex')) {
            mainEl.setAttribute('tabindex', '-1');
          }
          try {
            mainEl.focus({ preventScroll: true });
          } catch (e) {
            mainEl.focus();
          }
        }
      }

      el.style.opacity = '0';
      el.style.transform = 'translateY(16px)';
      if (this._hideTimer) {
        clearTimeout(this._hideTimer);
      }
      this._hideTimer = setTimeout(() => {
        this._hideTimer = null;
        if (typeof el.remove === 'function') {
          el.remove();
        }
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
    if (e && e.preventDefault) e.preventDefault();
    FootyConsent._lastTriggerEl =
      e && e.currentTarget
        ? e.currentTarget
        : typeof document !== 'undefined'
          ? document.activeElement
          : null;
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
    if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
      window.gtag('consent', 'update', {
        ad_storage: consent,
        ad_user_data: consent,
        ad_personalization: consent,
        analytics_storage: consent,
      });
    }
  }
  FootyConsent.bindSettingsTriggers();

  // Error tracking catcher (anonymous exception logging)
  if (typeof window !== 'undefined') {
    window.addEventListener('error', function (event) {
      if (FootyConsent.getConsent() === 'granted' && window.gtag) {
        window.gtag('event', 'exception', {
          description: event.message + ' at ' + event.filename + ':' + event.lineno,
          fatal: true,
        });
      }
    });

    window.addEventListener('unhandledrejection', function (event) {
      if (FootyConsent.getConsent() === 'granted' && window.gtag) {
        window.gtag('event', 'exception', {
          description:
            'Unhandled Promise: ' +
            (event.reason ? event.reason.message || event.reason : 'unknown'),
          fatal: false,
        });
      }
    });
  }
}
