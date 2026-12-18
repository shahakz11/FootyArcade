// PWA Service Worker registration & install prompt UI
import { $id, $el, uiT } from './core.js';
import { FootyDialog } from './accessibility.js';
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
  return /iphone|ipad|ipod/.test(ua) && !ua.includes('crios') && !ua.includes('fxios');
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

function dismissPWAPrompt() {
  try {
    localStorage.setItem('playmaker_pwa_dismissed', Date.now().toString());
  } catch (e) {}
  const el = $id('fa-pwa-banner-wrap');
  if (el) el.remove();
  trackEvent('pwa_prompt_dismissed');
}

export function showIOSInstallSheet() {
  if ($id('fa-pwa-ios-modal')) return;
  const shareIconHtml =
    '<span class="material-symbols-outlined" style="font-size:16px; vertical-align:middle; color:#39ff14;" aria-hidden="true">ios_share</span>';
  const overlay = $el('div');
  overlay.id = 'fa-pwa-ios-modal';
  overlay.className = 'fa-pwa-ios-modal-overlay';
  overlay.innerHTML =
    `<div class="fa-pwa-ios-sheet"><div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">` +
    `<div style="display:flex; align-items:center; gap:10px;"><span class="material-symbols-outlined" style="color:#39ff14; font-size:24px;" aria-hidden="true">install_mobile</span>` +
    `<h3 id="fa-pwa-ios-title" style="font-family:'Space Grotesk',system-ui,sans-serif; font-size:1.1rem; font-weight:700; margin:0;">${uiT('pwa_ios_title', 'Install Playmaker')}</h3></div>` +
    `<button id="fa-pwa-ios-close" type="button" class="fa-pwa-btn-close" aria-label="${uiT('pwa_close_label', 'Close')}"><span class="material-symbols-outlined" aria-hidden="true">close</span></button></div>` +
    `<p style="font-size:0.85rem; color:rgba(255,255,255,0.7); margin-bottom:16px;">${uiT('pwa_ios_desc', '')}</p>` +
    `<div class="fa-pwa-ios-step"><span class="fa-pwa-ios-step-num">1</span><span>${uiT('pwa_ios_step1_pre', '')} <strong>${uiT('pwa_ios_step1_share', 'Share')}</strong> ${uiT('pwa_ios_step1_post', { icon: shareIconHtml }, shareIconHtml)}</span></div>` +
    `<div class="fa-pwa-ios-step"><span class="fa-pwa-ios-step-num">2</span><span>${uiT('pwa_ios_step2_pre', '')} <strong>${uiT('pwa_ios_step2_add', '')}</strong> <span class="material-symbols-outlined" style="font-size:16px; vertical-align:middle; color:#39ff14;" aria-hidden="true">add_box</span></span></div>` +
    `<button id="fa-pwa-ios-done" type="button" class="fa-pwa-btn-install" style="width:100%; justify-content:center; margin-top:16px; padding:12px;">${uiT('pwa_ios_done', 'Got It!')}</button></div>`;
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
  const iconPath = '/assets/favicon.png';
  wrap.innerHTML =
    `<div class="fa-pwa-banner"><img src="${iconPath}" alt="${uiT('pwa_icon_alt', 'Playmaker Icon')}" class="fa-pwa-icon" onerror="this.src='https://playmaker.best/assets/favicon.png'" />` +
    `<div class="fa-pwa-content"><div class="fa-pwa-title">Playmaker <span class="fa-pwa-badge">${uiT('pwa_badge_app', 'App')}</span></div>` +
    `<div class="fa-pwa-desc">${uiT('pwa_banner_desc', '')}</div></div>` +
    `<div class="fa-pwa-actions"><button id="fa-pwa-btn-install" class="fa-pwa-btn-install" aria-label="${uiT('pwa_install_label', 'Install App')}"><span class="material-symbols-outlined" style="font-size:16px;" aria-hidden="true">download</span> ${uiT('pwa_install_btn', 'Install')}</button>` +
    `<button id="fa-pwa-btn-close" class="fa-pwa-btn-close" aria-label="${uiT('pwa_dismiss_label', 'Dismiss banner')}"><span class="material-symbols-outlined" style="font-size:18px;" aria-hidden="true">close</span></button></div></div>`;
  document.body.appendChild(wrap);
  trackEvent('pwa_banner_shown');

  const installBtn = $id('fa-pwa-btn-install');
  const closeBtn = $id('fa-pwa-btn-close');
  installBtn?.addEventListener('click', async () => {
    trackEvent('pwa_install_click');
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      trackEvent('pwa_prompt_outcome', { outcome });
      if (outcome === 'accepted') wrap.remove();
      deferredInstallPrompt = null;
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
    window.addEventListener('load', () => {
      const swUrl = '/sw.js';
      navigator.serviceWorker.register(swUrl).catch((err) => {
        console.debug('SW:', err);
      });
    });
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
    const wrap = $id('fa-pwa-banner-wrap');
    if (wrap) wrap.remove();
  });
}
