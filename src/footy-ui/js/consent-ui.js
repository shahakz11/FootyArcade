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

function _clearBannerMetrics(ctx) {
  _setMetrics(0, false);
  if (ctx._resizeHandler && typeof window !== 'undefined') {
    window.removeEventListener?.('resize', ctx._resizeHandler);
    ctx._resizeHandler = null;
  }
  if (ctx._focusInHandler && typeof document !== 'undefined') {
    document.removeEventListener?.('focusin', ctx._focusInHandler);
    ctx._focusInHandler = null;
  }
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

function _findDeferredCssLink() {
  if (typeof document === 'undefined' || !document.querySelector) return null;
  const el = document.querySelector(
    'link[rel="stylesheet"][href*="footy-ui-deferred"], link[rel="stylesheet"][href*="footy-lobby-deferred"]'
  );
  if (!el) return null;
  const href = String(el.href || el.getAttribute?.('href') || '');
  if (href && !/footy-(?:ui|lobby)-deferred/.test(href)) return null;
  if (!href && !el.getAttribute?.('media') && !('media' in el)) return null;
  return el;
}

function _isDeferredCssReady(link) {
  if (!link) return true;
  const media = String(link.media || link.getAttribute?.('media') || '')
    .trim()
    .toLowerCase();
  if (media && media !== 'all' && media !== 'screen') return false;
  return Boolean(link.sheet);
}

function _applyEmergencyInlineStyles(banner) {
  if (!banner?.style) return;
  banner.style.position = 'fixed';
  banner.style.inset = 'auto 0 0';
  banner.style.zIndex = '40';
  banner.style.width = '100%';
  banner.style.background = 'var(--fa-surface-elevated-bg, #ffffff)';
  banner.style.padding = '8px 12px';
  banner.style.boxSizing = 'border-box';
}

function _isGameplayInputTarget(el) {
  if (!el || typeof document === 'undefined') return false;
  if (el.id === 'guess-input' || el.id === 'submit-btn') return true;
  const guessPanel = $id('fa-guess-panel');
  if (guessPanel && (el === guessPanel || guessPanel.contains?.(el))) return true;
  return Boolean(el.closest?.('#fa-guess-panel'));
}

function _ensureGameplayInputClear(ctx, banner, targetEl) {
  if (
    !banner ||
    banner.hidden ||
    banner.classList?.contains?.('hidden') ||
    ctx?._isDialogOpen?.() ||
    typeof document === 'undefined' ||
    typeof window === 'undefined' ||
    typeof window.scrollBy !== 'function' ||
    !(window.innerHeight > 0)
  ) {
    return;
  }
  const target = targetEl || document.activeElement || null;
  if (!_isGameplayInputTarget(target)) return;

  const bannerRect = banner.getBoundingClientRect?.();
  if (!bannerRect || !(bannerRect.height > 0)) return;
  const restingHeight = Math.max(bannerRect.height, banner.offsetHeight || 0);
  const bannerTop = Math.min(bannerRect.top, window.innerHeight - restingHeight);
  const r = target.getBoundingClientRect?.();
  if (!r || !(r.height > 0) || r.bottom <= 0 || r.top >= window.innerHeight) return;

  const bannerBottom =
    typeof bannerRect.bottom === 'number' ? bannerRect.bottom : window.innerHeight;
  if (r.bottom <= bannerTop || r.top >= bannerBottom) return;

  if (
    typeof bannerRect.left === 'number' &&
    typeof bannerRect.right === 'number' &&
    typeof r.left === 'number' &&
    typeof r.right === 'number' &&
    (r.right <= bannerRect.left || r.left >= bannerRect.right)
  ) {
    return;
  }

  const needed = Math.ceil(r.bottom - bannerTop + 12);
  const maxSafe = Math.max(0, Math.floor(r.top - 76));
  const delta = Math.min(needed, maxSafe);
  if (delta <= 0) return;
  try {
    window.scrollBy({ top: delta, left: 0, behavior: 'instant' });
  } catch (_) {
    window.scrollBy(0, delta);
  }
}

function _bindBannerListeners(ctx) {
  if (typeof window !== 'undefined') {
    if (ctx._resizeHandler) window.removeEventListener?.('resize', ctx._resizeHandler);
    const onResize = () => {
      const liveBanner = $id(BANNER_ID);
      if (liveBanner && !liveBanner.hidden && !liveBanner.classList?.contains?.('hidden')) {
        _syncBannerMetrics(ctx, liveBanner);
        const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
        if (_isGameplayInputTarget(activeEl)) {
          _ensureGameplayInputClear(ctx, liveBanner, activeEl);
        }
      }
    };
    ctx._resizeHandler = onResize;
    window.addEventListener?.('resize', onResize);
  }
  if (typeof document !== 'undefined') {
    if (ctx._focusInHandler) document.removeEventListener?.('focusin', ctx._focusInHandler);
    const onFocusIn = (e) => {
      const target = e?.target || document.activeElement || null;
      if (!_isGameplayInputTarget(target)) return;
      const liveBanner = $id(BANNER_ID);
      if (liveBanner && !liveBanner.hidden && !liveBanner.classList?.contains?.('hidden')) {
        _ensureGameplayInputClear(ctx, liveBanner, target);
      }
    };
    ctx._focusInHandler = onFocusIn;
    document.addEventListener?.('focusin', onFocusIn);
  }
}

function _waitForDeferredCss(ctx, link, opts) {
  ctx._cssWaitCleanup?.();
  let settled = false;
  let pollTimer = null;
  const hasTimers = typeof setTimeout === 'function' && typeof clearTimeout === 'function';
  const cleanup = () => {
    settled = true;
    if (pollTimer && hasTimers) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    link.removeEventListener?.('load', onLoad);
    link.removeEventListener?.('error', onError);
    if (ctx._cssWaitCleanup === cleanup) ctx._cssWaitCleanup = null;
  };
  const tryMount = (fallbackInline = false) => {
    if (settled) return;
    cleanup();
    if (!opts.force && ctx.getConsent?.()) return;
    if (!opts.force && ctx._isDialogOpen?.()) {
      ctx._deferredShow = opts;
      return;
    }
    _mountConsentBanner(ctx, opts, fallbackInline);
  };
  const onLoad = () => {
    if (_isDeferredCssReady(link)) {
      tryMount(false);
    } else if (link.sheet && hasTimers) {
      // onload="this.media='all'" may run right after this listener
      setTimeout(() => {
        if (_isDeferredCssReady(link) || link.sheet) tryMount(false);
      }, 0);
    }
  };
  const onError = () => {
    if (opts.force) tryMount(true);
    else cleanup();
  };
  ctx._cssWaitCleanup = cleanup;
  link.addEventListener?.('load', onLoad, { once: true });
  link.addEventListener?.('error', onError, { once: true });
  if (hasTimers) {
    const poll = (attempt = 0) => {
      if (settled) return;
      if (_isDeferredCssReady(link)) {
        tryMount(false);
        return;
      }
      if (attempt >= 25) {
        if (opts.force) tryMount(true);
        else cleanup();
        return;
      }
      pollTimer = setTimeout(() => poll(attempt + 1), 100);
    };
    pollTimer = setTimeout(() => poll(0), 50);
  }
}

function _mountConsentBanner(ctx, opts, fallbackInline = false) {
  const existing = $id(BANNER_ID);
  if (existing) {
    if (ctx._hideTimer) {
      clearTimeout(ctx._hideTimer);
      ctx._hideTimer = null;
    }
    existing.hidden = false;
    existing.removeAttribute?.('hidden');
    existing.classList?.remove?.('hidden', 'fa-consent-deferred');
    existing.style.opacity = '';
    existing.style.transform = '';
    _syncBannerMetrics(ctx, existing);
    _bindBannerListeners(ctx);
    _focusAndScrollBanner(existing, opts);
    return;
  }

  const banner = $el('div');
  banner.id = BANNER_ID;
  banner.className = 'fa-consent-banner';
  banner.setAttribute('role', 'region');
  banner.setAttribute('aria-labelledby', 'fa-consent-title');
  if (fallbackInline) _applyEmergencyInlineStyles(banner);

  const prefix = getLocalePrefix();
  const link = (p, label) =>
    `<a href="${prefix}/${p}.html" class="text-accent underline hover:brightness-110 transition-colors">${label}</a>`;
  const btnCls =
    'fa-consent-btn rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer';

  banner.innerHTML =
    `<div class="fa-consent-content"><h2 id="fa-consent-title" tabindex="-1" class="sr-only">${uiT('cookie_consent_title', 'COOKIE PREFERENCES')}</h2>` +
    `<div class="fa-consent-copy">${faIconSvg(ICON_COOKIE, 20, 'text-accent fa-consent-icon select-none shrink-0')}` +
    `<p class="fa-consent-text">${uiT('cookie_consent_msg', '')} <span class="fa-consent-links">${link('privacy', uiT('cookie_privacy_link', 'Privacy'))} ` +
    `<span class="text-white/30" aria-hidden="true">&middot;</span> ` +
    `${link('terms', uiT('cookie_terms_link', 'Terms'))}</span></p></div>` +
    `<div class="fa-consent-actions"><button id="fa-consent-decline" type="button" class="${btnCls} bg-surface-container-high border border-white/10 hover:border-white/20 text-on-surface-variant hover:text-white">${uiT('cookie_consent_decline', 'DECLINE')}</button>` +
    `<button id="fa-consent-accept" type="button" class="${btnCls} bg-accent text-black hover:brightness-110 active:scale-95 shadow-lg shadow-accent/20">${uiT('cookie_consent_accept', 'ACCEPT')}</button></div></div>`;

  document.body?.appendChild?.(banner);

  _syncBannerMetrics(ctx, banner);
  const syncMetrics = () => {
    const liveBanner = $id(BANNER_ID);
    if (liveBanner && !liveBanner.hidden && !liveBanner.classList?.contains?.('hidden')) {
      _syncBannerMetrics(ctx, liveBanner);
    }
  };
  banner.addEventListener?.(
    'animationend',
    () => {
      if (
        !ctx._hideTimer &&
        $id(BANNER_ID) === banner &&
        !banner.hidden &&
        !banner.classList?.contains?.('hidden')
      ) {
        _syncBannerMetrics(ctx, banner);
      }
    },
    { once: true }
  );
  if (typeof window !== 'undefined') {
    window.requestAnimationFrame?.(syncMetrics);
  }
  _bindBannerListeners(ctx);

  $id('fa-consent-accept')?.addEventListener('click', () => ctx.setConsent('granted'));
  $id('fa-consent-decline')?.addEventListener('click', () => ctx.setConsent('denied'));

  _focusAndScrollBanner(banner, opts);
}

export function showConsentBanner(ctx, options = {}) {
  const opts = options || {};
  if (!opts.force && ctx?._isDialogOpen?.()) {
    ctx._deferredShow = opts;
    suspendConsentBanner(ctx);
    return;
  }

  const deferredLink = _findDeferredCssLink();
  if (deferredLink && !_isDeferredCssReady(deferredLink)) {
    _waitForDeferredCss(ctx, deferredLink, opts);
    return;
  }

  _mountConsentBanner(ctx, opts, false);
}

export function suspendConsentBanner(ctx) {
  const el = $id(BANNER_ID);
  if (!el || el.classList?.contains?.('fa-consent-deferred')) return false;
  if (ctx._hideTimer) {
    clearTimeout(ctx._hideTimer);
    ctx._hideTimer = null;
  }
  el.hidden = true;
  el.setAttribute?.('hidden', '');
  el.classList?.add?.('hidden', 'fa-consent-deferred');
  _clearBannerMetrics(ctx);
  return true;
}

export function resumeConsentBanner(ctx) {
  const el = $id(BANNER_ID);
  if (!el || !el.classList?.contains?.('fa-consent-deferred')) return false;
  if (ctx?._isDialogOpen?.() || ctx?.getConsent?.()) return false;
  el.hidden = false;
  el.removeAttribute?.('hidden');
  el.classList?.remove?.('hidden', 'fa-consent-deferred');
  el.style.opacity = '';
  el.style.transform = '';
  _syncBannerMetrics(ctx, el);
  _bindBannerListeners(ctx);
  return true;
}

export function cleanupSuspendedBanner(ctx) {
  const el = $id(BANNER_ID);
  if (!el || !el.classList?.contains?.('fa-consent-deferred')) return false;
  _clearBannerMetrics(ctx);
  el.remove?.();
  return true;
}

export function hideConsentBanner(ctx) {
  const el = $id(BANNER_ID);
  const triggerEl = ctx._lastTriggerEl;
  ctx._lastTriggerEl = null;
  ctx._cssWaitCleanup?.();
  ctx._cssWaitCleanup = null;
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
  suspendBanner: suspendConsentBanner,
  resumeBanner: resumeConsentBanner,
  cleanupSuspendedBanner,
};

runtimeState._consentUi = consentUi;
