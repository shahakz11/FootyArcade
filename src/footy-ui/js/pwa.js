// PWA Service Worker registration & install prompt UI
import '../css/lazy-tokens.css';
import '../css/pwa.css';
import { $id, $el, uiT, faIconSvg, getDisplayMode, getLocale, ICON_CLOSE } from './core.js';

const ICON_ADD_BOX = 'M4 4h16v16H4zm8 4v8m-4-4h8';
const _PWA_ICON_DOWNLOAD = 'M4 17v3h16v-3M7 10l5 5 5-5m-5 5V3';
const ICON_INSTALL_MOBILE = 'M6 2h12v20H6zm6 16h0';
const ICON_IOS_SHARE = 'M4 12v9h16v-9M16 6l-4-4-4 4m4-4v13';
import { FootyAnnouncer } from './accessibility.js';
import { FootyDialog, moveFocusSafely, preserveFocusOnRemoval } from './dialog.js';
import { runtimeState } from './state.js';
import { toast } from './notifications.js';
import { trackEvent } from './analytics.js';
import { consumeBufferedInstallPrompt, hasPwaAutoPromptEligibility } from './pwa-prompt-buffer.js';

// ────────────────────────────────────────────────────────
// PWA Service Worker & Install Prompt System
// ────────────────────────────────────────────────────────
let deferredInstallPrompt = null;
let lastInstallMethod = '';
let listenersWin = null;
let manualPrompting = false;
let pendingBannerDisplay = false;
let pendingSettleTimer = null;
let pendingPuzzleTimer = null;
let pendingIosTimer = null;
let dialogListenerWin = null;
let pwaI18nPromise = null;
let pwaI18nLang = '';
let pendingBannerI18n = false;
let pendingIosSheetI18n = false;

const MODAL_SETTLE_DELAY_MS = 300;
const PUZZLE_COMPLETE_DEFER_MS = 150;
const PWA_I18N_TIMEOUT_MS = 3000;

const PWA_FALLBACKS = {
  pwa_badge_app: ['App', 'App', 'App'],
  pwa_banner_desc: [
    'Install for instant daily quizzes & streak tracking!',
    '¡Instálala para jugar los retos diarios al instante y seguir tu racha!',
    'Instale para quizzes diários instantâneos e sequências!',
  ],
  pwa_close_label: ['Close', 'Cerrar', 'Fechar'],
  pwa_dismiss_label: ['Dismiss banner', 'Descartar aviso', 'Dispensar aviso'],
  pwa_fallback_guidance: [
    'Tap your browser settings menu (⋮) and select "Install App" or "Add to Home Screen".',
    'Abre el menú del navegador (⋮) y selecciona "Instalar aplicación" o "Añadir a pantalla de inicio".',
    'Toque no menu do navegador (⋮) e selecione "Instalar aplicativo" ou "Adicionar à tela inicial".',
  ],
  pwa_icon_alt: ['Playmaker Icon', 'Icono de Playmaker', 'Ícone do Playmaker'],
  pwa_install_btn: ['Install', 'Instalar', 'Instalar'],
  pwa_install_label: ['Install App', 'Instalar aplicación', 'Instalar App'],
  pwa_ios_desc: [
    'Install this app on your iPhone or iPad for the best fullscreen arcade experience:',
    'Instala esta app en tu iPhone o iPad para disfrutar del arcade a pantalla completa:',
    'Instale este app no seu iPhone ou iPad para jogar em tela cheia:',
  ],
  pwa_ios_done: ['Got It!', '¡Entendido!', 'Entendi!'],
  pwa_ios_step1_post: [
    "button {icon} in Safari's toolbar",
    '{icon} en la barra de Safari',
    '{icon} na barra do Safari',
  ],
  pwa_ios_step1_pre: ['Tap the', 'Pulsa el botón', 'Toque no botão'],
  pwa_ios_step1_share: ['Share', 'Compartir', 'Compartilhar'],
  pwa_ios_step2_add: [
    'Add to Home Screen',
    'Añadir a pantalla de inicio',
    'Adicionar à Tela de Início',
  ],
  pwa_ios_step2_pre: [
    'Scroll down and tap',
    'Desliza hacia abajo y pulsa',
    'Role para baixo e toque em',
  ],
  pwa_ios_title: ['Install Playmaker', 'Instalar Playmaker', 'Instalar Playmaker'],
};

function pwaT(key, vars) {
  const entry = PWA_FALLBACKS[key];
  const lang = getLocale();
  const idx = lang === 'es' ? 1 : lang === 'pt' ? 2 : 0;
  const fallback = entry ? entry[idx] || entry[0] : key;
  let text = uiT(key, vars, fallback);
  if ((!text || text === key) && fallback !== key) text = fallback;
  if (vars && typeof vars === 'object' && text.includes('{')) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replace(`{${k}}`, String(v));
    }
  }
  return text;
}

function getPwaI18nSrc(lang) {
  const ex = (
    document.querySelector?.('script[src*="i18n-shell."]') ||
    document.querySelector?.('script[src*="footy-i18n."]')
  )?.getAttribute?.('src');
  if (ex) return ex.replace(/i18n(?:-shell)?\./, 'i18n-modals.');
  const m = runtimeState.entryScriptUrl?.match(/^(.*\/)footy-(?:shell|ui)\b[^?]*(\?[^#]*)?/);
  return `${m?.[1] || '/games/'}footy-i18n-modals.${lang}.min.js${m?.[2] || ''}`;
}

function hasPwaI18nKeys(lang) {
  const dict = typeof window !== 'undefined' && window.FootyI18n?.TRANSLATIONS?.[lang];
  return Boolean(dict && dict.pwa_banner_desc && dict.pwa_ios_desc);
}

function needsPwaI18nLoad() {
  if (typeof window === 'undefined' || !window.FootyI18n?.TRANSLATIONS) return false;
  const lang = getLocale();
  if (hasPwaI18nKeys(lang)) return false;
  if (typeof document === 'undefined' || !document.head || !globalThis.HTMLScriptElement) {
    return false;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return typeof globalThis.caches?.match === 'function';
  }
  return true;
}

function ensurePwaI18n() {
  if (!needsPwaI18nLoad()) return Promise.resolve(hasPwaI18nKeys(getLocale()));
  const lang = getLocale();
  if (pwaI18nPromise && pwaI18nLang === lang) return pwaI18nPromise;
  pwaI18nLang = lang;
  const src = getPwaI18nSrc(lang);
  pwaI18nPromise = (async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      let cached = null;
      try {
        cached = await globalThis.caches?.match?.(src);
      } catch {}
      if (!cached) {
        pwaI18nPromise = null;
        pwaI18nLang = '';
        return false;
      }
    }
    return new Promise((resolve) => {
      const d = document;
      const s = d.createElement('script');
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        s.remove?.();
        const loaded = hasPwaI18nKeys(lang);
        if (!loaded) {
          pwaI18nPromise = null;
          pwaI18nLang = '';
        }
        resolve(loaded);
      };
      const timer = setTimeout(finish, PWA_I18N_TIMEOUT_MS);
      s.src = src;
      s.async = true;
      s.onload = finish;
      s.onerror = finish;
      d.head.appendChild(s);
    });
  })();
  return pwaI18nPromise;
}

function isBlockingModalOpen() {
  if (FootyDialog?.isOpen?.()) return true;
  const resultModal = $id('result-modal');
  if (resultModal && !resultModal.classList?.contains?.('hidden')) return true;
  const settingsModal = $id('fa-settings-modal');
  if (settingsModal && !settingsModal.classList?.contains?.('hidden')) return true;
  const consentBanner = $id('fa-cookie-consent-banner');
  if (
    consentBanner &&
    !consentBanner.classList?.contains?.('hidden') &&
    consentBanner.style?.opacity !== '0'
  ) {
    return true;
  }
  return false;
}

function clearPendingSettleTimer() {
  if (pendingSettleTimer) {
    clearTimeout(pendingSettleTimer);
    pendingSettleTimer = null;
  }
}

function clearPendingPWABanner() {
  pendingBannerDisplay = false;
  clearPendingSettleTimer();
  if (pendingPuzzleTimer) {
    clearTimeout(pendingPuzzleTimer);
    pendingPuzzleTimer = null;
  }
  if (pendingIosTimer) {
    clearTimeout(pendingIosTimer);
    pendingIosTimer = null;
  }
}

function handleDialogChange() {
  if (FootyDialog?.isOpen?.()) {
    clearPendingSettleTimer();
    return;
  }
  if (!pendingBannerDisplay) return;
  clearPendingSettleTimer();
  pendingSettleTimer = setTimeout(() => {
    pendingSettleTimer = null;
    if (!pendingBannerDisplay) return;
    if (
      isAppInstalled() ||
      isPWADismissedRecently() ||
      !_isAutoEligible() ||
      $id('fa-pwa-banner-wrap')
    ) {
      pendingBannerDisplay = false;
      return;
    }
    if (!deferredInstallPrompt && !isIOSDevice()) {
      pendingBannerDisplay = false;
      return;
    }
    if (isBlockingModalOpen()) return;
    pendingBannerDisplay = false;
    mountPWABanner();
  }, MODAL_SETTLE_DELAY_MS);
}

function ensureDialogChangeListener() {
  if (typeof window === 'undefined' || !window.addEventListener) return;
  if (dialogListenerWin === window) return;
  dialogListenerWin = window;
  window.addEventListener('footy:dialog-change', handleDialogChange);
}

function queuePendingPWABanner() {
  if (isAppInstalled() || isPWADismissedRecently() || $id('fa-pwa-banner-wrap')) {
    return;
  }
  pendingBannerDisplay = true;
  ensureDialogChangeListener();
}

function isAppInstalled() {
  return (
    getDisplayMode() === 'standalone' ||
    Boolean(typeof runtimeState !== 'undefined' && runtimeState?._pi)
  );
}

const getUA = () =>
  typeof navigator !== 'undefined' ? (navigator.userAgent || '').toLowerCase() : '';
const isIOSFamily = (ua) =>
  /iphone|ipad|ipod/.test(ua) || (/macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);

function isIOSDevice() {
  return isIOSFamily(getUA());
}

function getIOSBrowser() {
  const ua = getUA();
  if (ua.includes('crios')) return 'chrome';
  if (ua.includes('fxios')) return 'firefox';
  return 'safari';
}

function getPWAPlatform() {
  const ua = getUA();
  return isIOSFamily(ua) ? 'ios' : ua.includes('android') ? 'android' : 'desktop';
}

function pwaMeta(m, extra) {
  const meta = {
    platform: getPWAPlatform(),
    install_method:
      m ||
      (deferredInstallPrompt ? 'native_prompt' : isIOSDevice() ? 'ios_sheet' : 'fallback_toast'),
  };
  if (extra && typeof extra === 'object') {
    if (extra.entry_source) meta.entry_source = extra.entry_source;
    if (extra.ios_browser) meta.ios_browser = extra.ios_browser;
  }
  return meta;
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

function _isAutoEligible() {
  return typeof hasPwaAutoPromptEligibility === 'function' ? hasPwaAutoPromptEligibility() : true;
}

function _drainBufferedEvents() {
  if (typeof window === 'undefined') return { bufferedPrompt: null, bufferedInstalled: false };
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
  if (typeof consumeBufferedInstallPrompt === 'function') {
    const modPrompt = consumeBufferedInstallPrompt();
    if (!bufferedInstalled && !bufferedPrompt && modPrompt) {
      bufferedPrompt = modPrompt;
    }
  }
  return { bufferedPrompt, bufferedInstalled };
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

function applyPWACooldown() {
  clearPendingPWABanner();
  try {
    localStorage.setItem(PWA_DISMISSED_KEY, String(Date.now()));
  } catch (e) {}
  removePWABanner();
}

function dismissPWAPrompt(installMethod, extra) {
  applyPWACooldown();
  trackEvent('pwa_prompt_dismissed', pwaMeta(installMethod, extra));
}

function showPWAFallbackGuidance() {
  const guidance = pwaT('pwa_fallback_guidance');
  toast(guidance);
  FootyAnnouncer?.announce?.(guidance, 'polite');
  return guidance;
}

export function showIOSInstallSheet(opts = {}, skipI18nLoad = false) {
  if ($id('fa-pwa-ios-modal')) return;
  if (!skipI18nLoad && needsPwaI18nLoad()) {
    if (pendingIosSheetI18n) return;
    pendingIosSheetI18n = true;
    ensurePwaI18n().then(() => {
      pendingIosSheetI18n = false;
      showIOSInstallSheet(opts, true);
    });
    return;
  }
  const fromManual = Boolean(opts?.fromManual);
  const entrySource =
    typeof opts?.entrySource === 'string'
      ? opts.entrySource.trim()
      : typeof opts?.entry_source === 'string'
        ? opts.entry_source.trim()
        : '';
  const iosBrowser = getIOSBrowser();
  const lang = getLocale();
  const shareIconHtml = faIconSvg(ICON_IOS_SHARE, 16, 'fa-pwa-ios-ico-inline');
  const step1PostHtml =
    iosBrowser === 'chrome'
      ? {
          es: `${shareIconHtml} en la barra de Chrome`,
          pt: `${shareIconHtml} na barra do Chrome`,
        }[lang] || `button ${shareIconHtml} in Chrome's address bar`
      : iosBrowser === 'firefox'
        ? {
            es: `${shareIconHtml} en la barra de Firefox`,
            pt: `${shareIconHtml} na barra do Firefox`,
          }[lang] || `button ${shareIconHtml} in Firefox's toolbar`
        : pwaT('pwa_ios_step1_post', { icon: shareIconHtml });

  if (fromManual && typeof window !== 'undefined' && $id('fa-settings-modal')) {
    window.FootyUI?.closeSettingsModal?.();
  }

  const overlay = $el('div');
  overlay.id = 'fa-pwa-ios-modal';
  overlay.className = 'fa-pwa-ios-modal-overlay';
  overlay.setAttribute?.('data-ios-browser', iosBrowser);
  overlay.innerHTML =
    `<div class="fa-pwa-ios-sheet"><div class="fa-pwa-ios-head">` +
    `<div class="fa-pwa-ios-brand">${faIconSvg(ICON_INSTALL_MOBILE, 24, 'fa-pwa-ios-ico')}` +
    `<h3 id="fa-pwa-ios-title" class="fa-pwa-ios-title">${pwaT('pwa_ios_title')}</h3></div>` +
    `<button id="fa-pwa-ios-close" type="button" class="fa-pwa-btn-close" aria-label="${pwaT('pwa_close_label')}">${faIconSvg(ICON_CLOSE, 18)}</button></div>` +
    `<p class="fa-pwa-ios-desc">${pwaT('pwa_ios_desc')}</p>` +
    `<div class="fa-pwa-ios-step"><span class="fa-pwa-ios-step-num">1</span><span>${pwaT('pwa_ios_step1_pre')} <strong>${pwaT('pwa_ios_step1_share')}</strong> ${step1PostHtml}</span></div>` +
    `<div class="fa-pwa-ios-step"><span class="fa-pwa-ios-step-num">2</span><span>${pwaT('pwa_ios_step2_pre')} <strong>${pwaT('pwa_ios_step2_add')}</strong> ${faIconSvg(ICON_ADD_BOX, 16, 'fa-pwa-ios-ico-inline')}</span></div>` +
    `<button id="fa-pwa-ios-done" type="button" class="fa-pwa-btn-install fa-pwa-ios-done">${pwaT('pwa_ios_done')}</button></div>`;
  document.body.appendChild(overlay);
  const iosMeta = pwaMeta('ios_sheet', {
    ...(entrySource ? { entry_source: entrySource } : {}),
    ios_browser: iosBrowser,
  });
  trackEvent('pwa_ios_sheet_shown', iosMeta);

  const q = (id) => overlay.querySelector(`#${id}`) || $id(id);
  let sheetClosed = false;
  const closeSheet = (completed = false) => {
    if (sheetClosed) return;
    sheetClosed = true;
    FootyDialog.close(overlay);
    overlay.remove();
    if (completed) {
      if (!fromManual) applyPWACooldown();
      trackEvent('pwa_ios_guide_completed', iosMeta);
    } else if (!fromManual) {
      dismissPWAPrompt('ios_sheet', entrySource ? { entry_source: entrySource } : undefined);
    } else {
      trackEvent('pwa_prompt_dismissed', iosMeta);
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

function mountPWABanner(skipI18nLoad = false) {
  if (isAppInstalled() || isPWADismissedRecently() || $id('fa-pwa-banner-wrap')) {
    pendingBannerDisplay = false;
    clearPendingSettleTimer();
    return;
  }
  if (isBlockingModalOpen()) {
    queuePendingPWABanner();
    return;
  }
  if (!skipI18nLoad && needsPwaI18nLoad()) {
    if (pendingBannerI18n) return;
    pendingBannerI18n = true;
    ensurePwaI18n().then(() => {
      pendingBannerI18n = false;
      mountPWABanner(true);
    });
    return;
  }
  pendingBannerDisplay = false;
  clearPendingSettleTimer();
  const wrap = $el('div');
  wrap.id = 'fa-pwa-banner-wrap';
  wrap.className = 'fa-pwa-banner-wrap';
  const iconPath = '/assets/favicon-192.png';
  wrap.innerHTML =
    `<div class="fa-pwa-banner"><img src="${iconPath}" alt="${pwaT('pwa_icon_alt')}" class="fa-pwa-icon" />` +
    `<div class="fa-pwa-content"><div class="fa-pwa-title">Playmaker <span class="fa-pwa-badge">${pwaT('pwa_badge_app')}</span></div>` +
    `<div class="fa-pwa-desc">${pwaT('pwa_banner_desc')}</div></div>` +
    `<div class="fa-pwa-actions"><button id="fa-pwa-btn-install" class="fa-pwa-btn-install" aria-label="${pwaT('pwa_install_label')}">${faIconSvg(_PWA_ICON_DOWNLOAD, 16)} ${pwaT('pwa_install_btn')}</button>` +
    `<button id="fa-pwa-btn-close" class="fa-pwa-btn-close" aria-label="${pwaT('pwa_dismiss_label')}">${faIconSvg(ICON_CLOSE, 18)}</button></div></div>`;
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
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        const outcome = choice?.outcome;
        trackEvent('pwa_prompt_outcome', { ...meta, outcome });
        if (outcome === 'accepted') {
          removePWABanner();
        } else {
          applyPWACooldown();
        }
      } catch {
        showPWAFallbackGuidance();
        removePWABanner();
      } finally {
        prompting = false;
      }
    } else if (isIOSDevice()) {
      showIOSInstallSheet();
    } else {
      showPWAFallbackGuidance();
      dismissPWAPrompt('fallback_toast');
    }
  });
  closeBtn?.addEventListener('click', () => dismissPWAPrompt());
}

export function renderPWABanner() {
  mountPWABanner();
}

export function getPWAInstallState() {
  const buffered =
    deferredInstallPrompt ||
    (typeof runtimeState !== 'undefined' && runtimeState?._pp) ||
    (typeof window !== 'undefined' && window.__faPwaBuffer?.prompt) ||
    null;
  return {
    installed: isAppInstalled(),
    canPrompt: Boolean(buffered),
    isIOS: isIOSDevice(),
    iosBrowser: isIOSDevice() ? getIOSBrowser() : null,
    platform: getPWAPlatform(),
    displayMode: getDisplayMode(),
  };
}

export function triggerManualPWAInstall(opts = {}) {
  const entrySource =
    (typeof opts?.entrySource === 'string' && opts.entrySource.trim()) ||
    (typeof opts?.entry_source === 'string' && opts.entry_source.trim()) ||
    'settings_install_row';

  // Ensure listeners are attached and any buffered beforeinstallprompt is drained
  if (typeof window !== 'undefined' && listenersWin !== window) {
    initPWAInstall(true, false, true);
  } else if (!deferredInstallPrompt) {
    const { bufferedPrompt, bufferedInstalled } = _drainBufferedEvents();
    if (bufferedInstalled) {
      if (typeof runtimeState !== 'undefined' && runtimeState) runtimeState._pi = true;
      clearPendingPWABanner();
      removePWABanner();
      return Promise.resolve({ status: 'installed' });
    }
    if (bufferedPrompt) deferredInstallPrompt = bufferedPrompt;
  }

  if (isAppInstalled()) {
    clearPendingPWABanner();
    return Promise.resolve({ status: 'installed' });
  }
  if (manualPrompting) {
    return Promise.resolve({ status: 'busy' });
  }

  const meta = pwaMeta(null, { entry_source: entrySource });
  trackEvent('pwa_install_click', meta);

  if (deferredInstallPrompt) {
    clearPendingPWABanner();
    if (needsPwaI18nLoad()) ensurePwaI18n();
    const promptEvent = deferredInstallPrompt;
    deferredInstallPrompt = null;
    lastInstallMethod = 'native_prompt';
    manualPrompting = true;
    return Promise.resolve()
      .then(() => Promise.resolve(promptEvent.prompt()).then(() => promptEvent.userChoice))
      .then((choice) => {
        const outcome = choice?.outcome;
        trackEvent('pwa_prompt_outcome', { ...meta, outcome });
        clearPendingPWABanner();
        if (outcome === 'accepted') {
          removePWABanner();
        }
        return { status: outcome === 'accepted' ? 'accepted' : 'dismissed' };
      })
      .catch(() => {
        clearPendingPWABanner();
        if (needsPwaI18nLoad()) {
          return ensurePwaI18n().then(() => {
            showPWAFallbackGuidance();
            return { status: 'fallback_toast' };
          });
        }
        showPWAFallbackGuidance();
        return { status: 'fallback_toast' };
      })
      .finally(() => {
        manualPrompting = false;
      });
  }

  if (isIOSDevice()) {
    clearPendingPWABanner();
    if (needsPwaI18nLoad()) {
      return ensurePwaI18n().then(() => {
        clearPendingPWABanner();
        showIOSInstallSheet({ entrySource, fromManual: true }, true);
        return { status: 'ios_sheet' };
      });
    }
    showIOSInstallSheet({ entrySource, fromManual: true }, true);
    return Promise.resolve({ status: 'ios_sheet' });
  }

  clearPendingPWABanner();
  if (needsPwaI18nLoad()) {
    return ensurePwaI18n().then(() => {
      showPWAFallbackGuidance();
      return { status: 'fallback_toast' };
    });
  }
  showPWAFallbackGuidance();
  return Promise.resolve({ status: 'fallback_toast' });
}

export function initPWAInstall(skipSwReg, immediateIOSBanner, skipAutoBanner = false) {
  if (typeof window === 'undefined') return;
  hasPwaAutoPromptEligibility();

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
    if (_isAutoEligible()) {
      renderPWABanner();
    }
  };

  const handleAppInstalled = () => {
    deferredInstallPrompt = null;
    clearPendingPWABanner();
    if (typeof runtimeState !== 'undefined' && runtimeState) runtimeState._pi = true;
    trackEvent('pwa_installed_success', pwaMeta(lastInstallMethod || 'native_prompt'));
    removePWABanner();
  };

  const handlePuzzleCompleted = () => {
    if (isAppInstalled() || isPWADismissedRecently() || !_isAutoEligible()) return;
    if (!deferredInstallPrompt && !isIOSDevice()) return;
    if (pendingPuzzleTimer) {
      clearTimeout(pendingPuzzleTimer);
      pendingPuzzleTimer = null;
    }
    const delay = deferredInstallPrompt ? PUZZLE_COMPLETE_DEFER_MS : 2500;
    pendingPuzzleTimer = setTimeout(() => {
      pendingPuzzleTimer = null;
      if (isAppInstalled() || isPWADismissedRecently() || !_isAutoEligible()) return;
      if ($id('fa-pwa-banner-wrap')) return;
      if (isBlockingModalOpen()) {
        queuePendingPWABanner();
        return;
      }
      renderPWABanner();
    }, delay);
  };

  const { bufferedPrompt, bufferedInstalled } = _drainBufferedEvents();

  if (listenersWin !== window) {
    listenersWin = window;
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
  }
  if (needsPwaI18nLoad()) ensurePwaI18n();
  ensureDialogChangeListener();
  if (typeof runtimeState !== 'undefined' && runtimeState) {
    runtimeState._pc = handlePuzzleCompleted;
  }

  if (bufferedInstalled) {
    handleAppInstalled();
    return;
  }

  if (bufferedPrompt) {
    deferredInstallPrompt = bufferedPrompt;
    if (!skipAutoBanner && _isAutoEligible()) {
      renderPWABanner();
    }
  } else if (
    !skipAutoBanner &&
    isIOSDevice() &&
    !isAppInstalled() &&
    !isPWADismissedRecently() &&
    _isAutoEligible()
  ) {
    if (immediateIOSBanner) {
      renderPWABanner();
    } else {
      // Delay slightly so it does not interfere with initial page rendering
      if (pendingIosTimer) clearTimeout(pendingIosTimer);
      pendingIosTimer = setTimeout(() => {
        pendingIosTimer = null;
        if (_isAutoEligible()) renderPWABanner();
      }, 2500);
    }
  }
}
