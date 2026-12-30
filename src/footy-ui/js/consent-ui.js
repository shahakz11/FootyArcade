// Secondary GDPR Cookie Consent Banner UI — loaded lazily when banner is shown
import { $id, $el, getLocalePrefix, uiT, faIconSvg } from './core.js';
import { runtimeState } from './state.js';

const ICON_COOKIE = 'M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5M9 9h0m7 6h0m-4-3h0m-3 4h0';
const BANNER_ID = 'fa-cookie-consent-banner';

function _setMetrics(h, open) {
  if (typeof document === 'undefined') return;
  document.documentElement?.style?.setProperty?.('--fa-consent-height', `${h}px`);
  document.body?.classList?.[open ? 'add' : 'remove']?.('fa-consent-open');
}

function _syncBannerMetrics(ctx, banner) {
  if (!banner || typeof document === 'undefined') return;
  const rect = banner.getBoundingClientRect?.();
  const heightPx = Math.ceil(
    rect?.height > 0
      ? typeof window !== 'undefined' && window.innerHeight > 0 && typeof rect.top === 'number'
        ? Math.max(rect.height, window.innerHeight - rect.top)
        : rect.height
      : Math.max(0, banner.offsetHeight || 0)
  );
  _setMetrics(heightPx, true);
}

function _isDialogOpen() {
  return Boolean(runtimeState._footyDialog?.isOpen?.());
}

function _clearBannerMetrics(ctx) {
  _setMetrics(0, false);
  if (ctx._resizeHandler && typeof window !== 'undefined') {
    window.removeEventListener?.('resize', ctx._resizeHandler);
    ctx._resizeHandler = null;
  }
  if (ctx._dialogChangeHandler && typeof window !== 'undefined') {
    window.removeEventListener?.('footy:dialog-change', ctx._dialogChangeHandler);
    ctx._dialogChangeHandler = null;
  }
  ctx._explicitBannerOpen = false;
}

function _syncDialogVisibility(ctx, banner) {
  if (!banner || ctx._hideTimer) return;
  if (_isDialogOpen()) {
    if (!ctx._explicitBannerOpen && !banner.classList?.contains?.('hidden')) {
      banner.classList?.add?.('hidden');
      banner.setAttribute?.('data-fa-dialog-hidden', '1');
      _setMetrics(0, false);
    }
    return;
  }
  ctx._explicitBannerOpen = false;
  if (banner.getAttribute?.('data-fa-dialog-hidden') === '1') {
    banner.removeAttribute?.('data-fa-dialog-hidden');
    if (ctx.getConsent?.() === null) {
      banner.classList?.remove?.('hidden');
      _syncBannerMetrics(ctx, banner);
    }
  }
}

function _bindDialogSync(ctx) {
  if (typeof window === 'undefined' || !window.addEventListener) return;
  if (ctx._dialogChangeHandler) {
    window.removeEventListener?.('footy:dialog-change', ctx._dialogChangeHandler);
  }
  ctx._dialogChangeHandler = () => {
    const liveBanner = $id(BANNER_ID);
    if (liveBanner) _syncDialogVisibility(ctx, liveBanner);
  };
  window.addEventListener('footy:dialog-change', ctx._dialogChangeHandler);
}

function _focusNoScroll(el) {
  try {
    el.focus({ preventScroll: true });
  } catch (_) {
    el.focus();
  }
}

function _focusAndScrollBanner(banner, opts) {
  if (!banner || !opts?.focus) return;
  const ids = ['fa-consent-decline', 'fa-consent-accept', 'fa-consent-title'];
  const target =
    ids.map((id) => banner.querySelector?.(`#${id}`)).find(Boolean) || ids.map($id).find(Boolean);
  if (target?.focus) _focusNoScroll(target);
}

export function showConsentBanner(ctx, options = {}) {
  const opts = options || {};
  const isExplicit = Boolean(opts.focus);
  const existing = $id(BANNER_ID);
  if (existing) {
    if (ctx._hideTimer) {
      clearTimeout(ctx._hideTimer);
      ctx._hideTimer = null;
    }
    if (isExplicit) {
      ctx._explicitBannerOpen = true;
      existing.removeAttribute?.('data-fa-dialog-hidden');
      existing.classList?.remove?.('hidden');
    }
    existing.style.opacity = '';
    existing.style.transform = '';
    _bindDialogSync(ctx);
    if (!isExplicit && _isDialogOpen()) {
      _syncDialogVisibility(ctx, existing);
      return;
    }
    _syncBannerMetrics(ctx, existing);
    _focusAndScrollBanner(existing, opts);
    return;
  }

  const banner = $el('div');
  banner.id = BANNER_ID;
  banner.className = 'fa-consent-banner';
  banner.setAttribute('role', 'region');
  banner.setAttribute('aria-labelledby', 'fa-consent-title');

  const prefix = getLocalePrefix();
  const link = (p, label) =>
    `<a href="${prefix}/${p}.html" class="text-accent underline hover:brightness-110 transition-colors">${label}</a>`;
  const btnCls =
    'fa-consent-btn rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer';

  banner.innerHTML =
    `<div class="fa-consent-content"><h2 id="fa-consent-title" tabindex="-1" class="sr-only">${uiT('cookie_consent_title', 'COOKIE PREFERENCES')}</h2>` +
    `<div class="fa-consent-copy">${faIconSvg(ICON_COOKIE, 20, 'text-accent fa-consent-icon select-none shrink-0')}` +
    `<p class="fa-consent-text">${uiT('cookie_consent_msg', '')} ${link('privacy', uiT('cookie_privacy_link', 'Privacy'))} ` +
    `<span class="text-white/30" aria-hidden="true">&middot;</span> ` +
    `${link('terms', uiT('cookie_terms_link', 'Terms'))}</p></div>` +
    `<div class="fa-consent-actions"><button id="fa-consent-decline" type="button" class="${btnCls} bg-surface-container-high border border-white/10 hover:border-white/20 text-on-surface-variant hover:text-white">${uiT('cookie_consent_decline', 'DECLINE')}</button>` +
    `<button id="fa-consent-accept" type="button" class="${btnCls} bg-accent text-black hover:brightness-110 active:scale-95 shadow-lg shadow-accent/20">${uiT('cookie_consent_accept', 'ACCEPT')}</button></div></div>`;

  if (isExplicit) ctx._explicitBannerOpen = true;
  document.body?.appendChild?.(banner);
  _bindDialogSync(ctx);

  const deferForDialog = !isExplicit && _isDialogOpen();
  if (deferForDialog) {
    _syncDialogVisibility(ctx, banner);
  } else {
    _syncBannerMetrics(ctx, banner);
  }
  const syncLive = () => {
    const liveBanner = $id(BANNER_ID);
    if (liveBanner && !liveBanner.classList?.contains?.('hidden')) {
      _syncBannerMetrics(ctx, liveBanner);
    }
  };
  banner.addEventListener?.(
    'animationend',
    () => {
      if (!ctx._hideTimer && $id(BANNER_ID) === banner && !banner.classList?.contains?.('hidden')) {
        _syncBannerMetrics(ctx, banner);
      }
    },
    { once: true }
  );
  if (typeof window !== 'undefined') {
    window.requestAnimationFrame?.(syncLive);
    if (ctx._resizeHandler) window.removeEventListener?.('resize', ctx._resizeHandler);
    ctx._resizeHandler = syncLive;
    window.addEventListener?.('resize', syncLive);
  }

  $id('fa-consent-accept')?.addEventListener('click', () => ctx.setConsent('granted'));
  $id('fa-consent-decline')?.addEventListener('click', () => ctx.setConsent('denied'));

  if (!deferForDialog) _focusAndScrollBanner(banner, opts);
}

export function hideConsentBanner(ctx) {
  const el = $id(BANNER_ID);
  const triggerEl = ctx._lastTriggerEl;
  ctx._lastTriggerEl = null;
  _clearBannerMetrics(ctx);

  if (el) {
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    if (triggerEl && triggerEl.isConnected !== false && triggerEl.focus) {
      try {
        triggerEl.focus();
      } catch (e) {}
    } else if (activeEl && (activeEl === el || el.contains?.(activeEl))) {
      const mainEl = document.querySelector?.('main');
      if (mainEl?.focus) {
        if (mainEl.hasAttribute && !mainEl.hasAttribute('tabindex')) {
          mainEl.setAttribute('tabindex', '-1');
        }
        _focusNoScroll(mainEl);
      }
    }

    el.style.opacity = '0';
    el.style.transform = 'translateY(16px)';
    if (ctx._hideTimer) clearTimeout(ctx._hideTimer);
    ctx._hideTimer = setTimeout(() => {
      ctx._hideTimer = null;
      el.remove?.();
      try {
        const t = 'footy:dialog-change';
        window?.dispatchEvent?.(
          typeof CustomEvent === 'function' ? new CustomEvent(t) : { type: t }
        );
      } catch (_) {}
    }, 200);
  }
}

export const consentUi = {
  showBanner: showConsentBanner,
  hideBanner: hideConsentBanner,
};

runtimeState._consentUi = consentUi;
