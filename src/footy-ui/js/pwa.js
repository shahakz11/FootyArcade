// PWA Service Worker registration & install prompt UI
import {
  $id,
  $el,
  uiT,
  faIconSvg,
  ICON_IOS_SHARE,
  ICON_INSTALL_MOBILE,
  ICON_CLOSE,
  ICON_ADD_BOX,
  ICON_DOWNLOAD,
} from './core.js';
import { FootyDialog, moveFocusSafely, preserveFocusOnRemoval } from './accessibility.js';
import { toast } from './notifications.js';
import { trackEvent } from './analytics.js';

// ────────────────────────────────────────────────────────
// PWA Service Worker & Install Prompt System
// ────────────────────────────────────────────────────────
let deferredInstallPrompt = null;

function isAppInstalled() {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true ||
    document.referrer.includes('android-app://')
  );
}

function isIOSDevice() {
  if (typeof navigator === 'undefined') return false;
  const ua = (navigator.userAgent || '').toLowerCase();
  const isTouchMac = /macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1;
  return (
    (/iphone|ipad|ipod/.test(ua) || isTouchMac) && !ua.includes('crios') && !ua.includes('fxios')
  );
}

function isPWADismissedRecently() {
  try {
    const dismissedAt = localStorage.getItem('playmaker_pwa_dismissed');
    if (!dismissedAt) return false;
    const daysSince = (Date.now() - parseInt(dismissedAt, 10)) / (1000 * 60 * 60 * 24);
    return daysSince < 7; // Cooldown for 7 days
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
  const el = $id('fa-pwa-banner-wrap');
  if (el) {
    preserveFocusOnRemoval(el, () => el.remove(), {
      container: el,
      fallbackSelectors: getPWAFallbackTargets(el),
      force: Boolean(force),
    });
  }
}

function dismissPWAPrompt() {
  try {
    localStorage.setItem('playmaker_pwa_dismissed', Date.now().toString());
  } catch (e) {}
  removePWABanner();
  trackEvent('pwa_prompt_dismissed');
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

  const closeBtn = overlay.querySelector('#fa-pwa-ios-close') || $id('fa-pwa-ios-close');
  const doneBtn = overlay.querySelector('#fa-pwa-ios-done') || $id('fa-pwa-ios-done');
  let sheetClosed = false;
  const closeSheet = () => {
    if (sheetClosed) return;
    sheetClosed = true;
    FootyDialog.close(overlay);
    overlay.remove();
    dismissPWAPrompt();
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
  closeBtn?.addEventListener('click', closeSheet);
  doneBtn?.addEventListener('click', closeSheet);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeSheet();
  });
  FootyDialog.open(overlay, {
    labelledBy: 'fa-pwa-ios-title',
    onRequestClose: closeSheet,
  });
}

export function renderPWABanner() {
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
    `<div class="fa-pwa-actions"><button id="fa-pwa-btn-install" class="fa-pwa-btn-install" aria-label="${uiT('pwa_install_label', 'Install App')}">${faIconSvg(ICON_DOWNLOAD, 16)} ${uiT('pwa_install_btn', 'Install')}</button>` +
    `<button id="fa-pwa-btn-close" class="fa-pwa-btn-close" aria-label="${uiT('pwa_dismiss_label', 'Dismiss banner')}">${faIconSvg(ICON_CLOSE, 18)}</button></div></div>`;
  document.body.appendChild(wrap);
  trackEvent('pwa_banner_shown');

  const installBtn = $id('fa-pwa-btn-install');
  const closeBtn = $id('fa-pwa-btn-close');
  let prompting = false;
  installBtn?.addEventListener('click', async () => {
    if (prompting) return;
    trackEvent('pwa_install_click');
    if (deferredInstallPrompt) {
      const promptEvent = deferredInstallPrompt;
      deferredInstallPrompt = null;
      prompting = true;
      try {
        promptEvent.prompt();
        const { outcome } = await promptEvent.userChoice;
        trackEvent('pwa_prompt_outcome', { outcome });
        if (outcome === 'accepted') {
          removePWABanner();
        } else {
          dismissPWAPrompt();
        }
      } finally {
        prompting = false;
      }
    } else if (isIOSDevice()) {
      showIOSInstallSheet();
    } else {
      toast(uiT('pwa_fallback_guidance', ''));
      dismissPWAPrompt();
    }
  });
  closeBtn?.addEventListener('click', dismissPWAPrompt);
}

export function initPWAInstall() {
  if (typeof window === 'undefined') return;

  // Register Service Worker
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    const swUrl = '/sw.js';
    const registerSW = () => {
      navigator.serviceWorker.register(swUrl).catch((err) => {
        console.debug('SW:', err);
      });
    };
    if (document.readyState === 'complete') {
      registerSW();
    } else {
      window.addEventListener('load', registerSW, { once: true });
    }
  }

  // Catch native install prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    renderPWABanner();
  });

  // For iOS devices or standalone check
  if (isIOSDevice() && !isAppInstalled() && !isPWADismissedRecently()) {
    // Delay slightly so it does not interfere with initial page rendering
    setTimeout(renderPWABanner, 2500);
  }

  window.addEventListener('appinstalled', () => {
    trackEvent('pwa_installed_success');
    removePWABanner();
  });
}
