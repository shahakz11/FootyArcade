// PWA Service Worker registration & install prompt UI
import { $id, $el, uiT, faIconSvg, getDisplayMode, ICON_CLOSE } from './core.js';

const ICON_ADD_BOX = 'M4 4h16v16H4zm8 4v8m-4-4h8';
const _PWA_ICON_DOWNLOAD = 'M4 17v3h16v-3M7 10l5 5 5-5m-5 5V3';
const ICON_INSTALL_MOBILE = 'M6 2h12v20H6zm6 16h0';
const ICON_IOS_SHARE = 'M4 12v9h16v-9M16 6l-4-4-4 4m4-4v13';
import { FootyDialog, moveFocusSafely, preserveFocusOnRemoval } from './accessibility.js';
import { toast } from './notifications.js';
import { trackEvent } from './analytics.js';
import { consumeBufferedInstallPrompt } from './pwa-prompt-buffer.js';

// ────────────────────────────────────────────────────────
// PWA Service Worker & Install Prompt System
// ────────────────────────────────────────────────────────
let deferredInstallPrompt = null;
let lastInstallMethod = '';
let listenersWin = null;
let pendingBannerCleanup = null;

const DEFERRED_CSS_FALLBACK_MS = 1500;

function cancelPendingBannerRender() {
  if (pendingBannerCleanup) {
    const cleanup = pendingBannerCleanup;
    pendingBannerCleanup = null;
    cleanup();
  }
}

function getPendingDeferredStylesheet() {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') {
    return null;
  }
  const link = document.querySelector('link[rel="stylesheet"][href*="footy-ui-deferred.min.css"]');
  if (!link) return null;
  const media = String(link.media || link.getAttribute?.('media') || '').toLowerCase();
  return media === 'print' ? link : null;
}

function isAppInstalled() {
  return getDisplayMode() === 'standalone';
}

const getUA = () =>
  typeof navigator !== 'undefined' ? (navigator.userAgent || '').toLowerCase() : '';
const isIOSFamily = (ua) =>
  /iphone|ipad|ipod/.test(ua) || (/macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);

function isIOSDevice() {
  const ua = getUA();
  return isIOSFamily(ua) && !ua.includes('crios') && !ua.includes('fxios');
}

function getPWAPlatform() {
  const ua = getUA();
  return isIOSFamily(ua) ? 'ios' : ua.includes('android') ? 'android' : 'desktop';
}

function pwaMeta(m) {
  return {
    platform: getPWAPlatform(),
    install_method:
      m ||
      (deferredInstallPrompt ? 'native_prompt' : isIOSDevice() ? 'ios_sheet' : 'fallback_toast'),
  };
}

const PWA_DISMISSED_KEY = 'playmaker_pwa_dismissed';

function isPWADismissedRecently() {
  try {
    const d = localStorage.getItem(PWA_DISMISSED_KEY);
    return Boolean(d && Date.now() - +d < 6048e5);
  } catch (e) {
    return false;
  }
}

function getPWAFallbackTargets(excludeEl) {
  const targets = ['#guess-input'];
  if (typeof document === 'undefined') return targets;
  for (const root of [
    document.querySelector?.('main'),
    document.querySelector?.('header'),
    document.body,
  ]) {
    const el =
      root && FootyDialog.getFocusableElements(root).find((c) => !excludeEl?.contains?.(c));
    if (el && !targets.includes(el)) targets.push(el);
  }
  return targets;
}

function removePWABanner(force) {
  cancelPendingBannerRender();
  const el = $id('fa-pwa-banner-wrap');
  if (el) {
    preserveFocusOnRemoval(el, () => el.remove(), {
      container: el,
      fallbackSelectors: getPWAFallbackTargets(el),
      force: Boolean(force),
    });
  }
}

function applyPWACooldown() {
  try {
    localStorage.setItem(PWA_DISMISSED_KEY, String(Date.now()));
  } catch (e) {}
  removePWABanner();
}

function dismissPWAPrompt(installMethod) {
  applyPWACooldown();
  trackEvent('pwa_prompt_dismissed', pwaMeta(installMethod));
}

export function showIOSInstallSheet() {
  if ($id('fa-pwa-ios-modal')) return;
  const shareIconHtml = faIconSvg(ICON_IOS_SHARE, 16, 'fa-pwa-ios-ico-inline');
  const overlay = $el('div');
  overlay.id = 'fa-pwa-ios-modal';
  overlay.className = 'fa-pwa-ios-modal-overlay';
  overlay.innerHTML =
    `<div class="fa-pwa-ios-sheet"><div class="fa-pwa-ios-head">` +
    `<div class="fa-pwa-ios-brand">${faIconSvg(ICON_INSTALL_MOBILE, 24, 'fa-pwa-ios-ico')}` +
    `<h3 id="fa-pwa-ios-title" class="fa-pwa-ios-title">${uiT('pwa_ios_title', 'Install Playmaker')}</h3></div>` +
    `<button id="fa-pwa-ios-close" type="button" class="fa-pwa-btn-close" aria-label="${uiT('pwa_close_label', 'Close')}">${faIconSvg(ICON_CLOSE, 18)}</button></div>` +
    `<p class="fa-pwa-ios-desc">${uiT('pwa_ios_desc', '')}</p>` +
    `<div class="fa-pwa-ios-step"><span class="fa-pwa-ios-step-num">1</span><span>${uiT('pwa_ios_step1_pre', '')} <strong>${uiT('pwa_ios_step1_share', 'Share')}</strong> ${uiT('pwa_ios_step1_post', { icon: shareIconHtml }, shareIconHtml)}</span></div>` +
    `<div class="fa-pwa-ios-step"><span class="fa-pwa-ios-step-num">2</span><span>${uiT('pwa_ios_step2_pre', '')} <strong>${uiT('pwa_ios_step2_add', '')}</strong> ${faIconSvg(ICON_ADD_BOX, 16, 'fa-pwa-ios-ico-inline')}</span></div>` +
    `<button id="fa-pwa-ios-done" type="button" class="fa-pwa-btn-install fa-pwa-ios-done">${uiT('pwa_ios_done', 'Got It!')}</button></div>`;
  document.body.appendChild(overlay);
  const iosMeta = pwaMeta('ios_sheet');
  trackEvent('pwa_ios_sheet_shown', iosMeta);

  const q = (id) => overlay.querySelector(`#${id}`) || $id(id);
  let sheetClosed = false;
  const closeSheet = (completed = false) => {
    if (sheetClosed) return;
    sheetClosed = true;
    FootyDialog.close(overlay);
    overlay.remove();
    if (completed) {
      applyPWACooldown();
      trackEvent('pwa_ios_guide_completed', iosMeta);
    } else {
      dismissPWAPrompt('ios_sheet');
    }
    const a = typeof document !== 'undefined' ? document.activeElement : null;
    if (
      !a ||
      a === document.body ||
      a === document.documentElement ||
      a.isConnected === false ||
      overlay.contains?.(a)
    ) {
      moveFocusSafely(null, getPWAFallbackTargets());
    }
  };
  q('fa-pwa-ios-close')?.addEventListener('click', () => closeSheet(false));
  q('fa-pwa-ios-done')?.addEventListener('click', () => closeSheet(true));
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeSheet(false);
  });
  FootyDialog.open(overlay, {
    labelledBy: 'fa-pwa-ios-title',
    onRequestClose: () => closeSheet(false),
  });
}

function mountPWABanner() {
  if (isAppInstalled() || isPWADismissedRecently() || $id('fa-pwa-banner-wrap')) {
    return;
  }
  const wrap = $el('div');
  wrap.id = 'fa-pwa-banner-wrap';
  wrap.className = 'fa-pwa-banner-wrap';
  const iconPath = '/assets/favicon-192.png';
  wrap.innerHTML =
    `<div class="fa-pwa-banner"><img src="${iconPath}" alt="${uiT('pwa_icon_alt', 'Playmaker Icon')}" class="fa-pwa-icon" />` +
    `<div class="fa-pwa-content"><div class="fa-pwa-title">Playmaker <span class="fa-pwa-badge">${uiT('pwa_badge_app', 'App')}</span></div>` +
    `<div class="fa-pwa-desc">${uiT('pwa_banner_desc', '')}</div></div>` +
    `<div class="fa-pwa-actions"><button id="fa-pwa-btn-install" class="fa-pwa-btn-install" aria-label="${uiT('pwa_install_label', 'Install App')}">${faIconSvg(_PWA_ICON_DOWNLOAD, 16)} ${uiT('pwa_install_btn', 'Install')}</button>` +
    `<button id="fa-pwa-btn-close" class="fa-pwa-btn-close" aria-label="${uiT('pwa_dismiss_label', 'Dismiss banner')}">${faIconSvg(ICON_CLOSE, 18)}</button></div></div>`;
  document.body.appendChild(wrap);
  trackEvent('pwa_banner_shown', pwaMeta());

  const installBtn = $id('fa-pwa-btn-install');
  const closeBtn = $id('fa-pwa-btn-close');
  let prompting = false;
  installBtn?.addEventListener('click', async () => {
    if (prompting) return;
    const meta = pwaMeta();
    trackEvent('pwa_install_click', meta);
    if (deferredInstallPrompt) {
      const promptEvent = deferredInstallPrompt;
      deferredInstallPrompt = null;
      lastInstallMethod = 'native_prompt';
      prompting = true;
      try {
        promptEvent.prompt();
        const { outcome } = await promptEvent.userChoice;
        trackEvent('pwa_prompt_outcome', { ...meta, outcome });
        if (outcome === 'accepted') {
          removePWABanner();
        } else {
          applyPWACooldown();
        }
      } finally {
        prompting = false;
      }
    } else if (isIOSDevice()) {
      showIOSInstallSheet();
    } else {
      toast(uiT('pwa_fallback_guidance', ''));
      dismissPWAPrompt('fallback_toast');
    }
  });
  closeBtn?.addEventListener('click', () => dismissPWAPrompt());
}

export function renderPWABanner() {
  if (isAppInstalled() || isPWADismissedRecently() || $id('fa-pwa-banner-wrap')) {
    return;
  }
  const deferredLink = getPendingDeferredStylesheet();
  if (!deferredLink) {
    mountPWABanner();
    return;
  }
  if (pendingBannerCleanup) return;
  let settled = false;
  const finish = () => {
    if (settled) return;
    settled = true;
    cancelPendingBannerRender();
    mountPWABanner();
  };
  const timerId = setTimeout(finish, DEFERRED_CSS_FALLBACK_MS);
  deferredLink.addEventListener?.('load', finish, { once: true });
  pendingBannerCleanup = () => {
    settled = true;
    if (typeof clearTimeout === 'function') clearTimeout(timerId);
    deferredLink.removeEventListener?.('load', finish);
  };
}

export function initPWAInstall(skipSwReg) {
  if (typeof window === 'undefined') return;

  // Register Service Worker
  if (!skipSwReg && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    const swUrl = '/sw.js';
    const registerSW = () => navigator.serviceWorker.register(swUrl).catch(() => {});
    if (document.readyState === 'complete') registerSW();
    else window.addEventListener('load', registerSW, { once: true });
  }

  const handleBeforeInstallPrompt = (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    renderPWABanner();
  };

  const handleAppInstalled = () => {
    deferredInstallPrompt = null;
    trackEvent('pwa_installed_success', pwaMeta(lastInstallMethod || 'native_prompt'));
    removePWABanner();
  };

  // Detach and drain synchronous <head> event buffer shim if present
  const buf = window.__faPwaBuffer;
  let bufferedPrompt = null;
  let bufferedInstalled = false;
  if (buf && typeof buf === 'object') {
    if (typeof buf.onPrompt === 'function') {
      window.removeEventListener?.('beforeinstallprompt', buf.onPrompt);
    }
    if (typeof buf.onInstalled === 'function') {
      window.removeEventListener?.('appinstalled', buf.onInstalled);
    }
    bufferedPrompt = buf.prompt || null;
    bufferedInstalled = Boolean(buf.installed);
    buf.prompt = null;
    buf.installed = false;
    buf.onPrompt = null;
    buf.onInstalled = null;
    delete window.__faPwaBuffer;
  }

  // Detach and drain module-level shell/index prompt buffer if present
  if (typeof consumeBufferedInstallPrompt === 'function') {
    const modPrompt = consumeBufferedInstallPrompt();
    if (!bufferedInstalled && !bufferedPrompt && modPrompt) {
      bufferedPrompt = modPrompt;
    }
  }

  if (listenersWin !== window) {
    listenersWin = window;
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
  }

  if (bufferedInstalled) {
    handleAppInstalled();
    return;
  }

  if (bufferedPrompt) {
    deferredInstallPrompt = bufferedPrompt;
    renderPWABanner();
  } else if (isIOSDevice() && !isAppInstalled() && !isPWADismissedRecently()) {
    // Delay slightly so it does not interfere with initial page rendering
    setTimeout(renderPWABanner, 2500);
  }
}
