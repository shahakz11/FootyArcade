// Shared runtime bootstrap helpers for ESM (index.js, shell.js) and
// compatibility IIFE (index-compat.js, shell-compat.js) entrypoints.
// Keep this module free of gameplay-only imports so games/footy-shell.min.js
// and games/footy-ui.min.js share the exact same static core chunks.

import {
  $id,
  enforceCanonicalDomain,
  isSpanishLocale,
  mountFeedbackTrigger,
  initAccentColor,
  todayStr,
  prefersReducedMotion,
  scrollToElement,
  DISPLAY_PREFS_STORAGE_KEY,
  getDisplayMode,
  getDisplayPrefs,
  setDisplayPrefs,
  applyDisplayPrefs,
  remapEmojiGrid,
} from './core.js';
import { GAMES_REGISTRY, isNewGame, getGamePuzzleNum } from './registry.js';
import { FootyAnnouncer, FootyDialog } from './accessibility.js';
import { toast, notifyLoadError, _bindLazy } from './notifications.js';
import { FootyStorage } from './storage.js';
import { FootyConsent, initAnalyticsAndConsent } from './consent.js';
import {
  getUrlSource,
  getVisitorId,
  getSessionId,
  getActiveGameMetadata,
  replayOfflineTelemetryQueue,
  flushAnalyticsBatch,
  trackEvent,
  initDelegatedAnalyticsTracking,
  initLanguageSwitcher,
} from './analytics.js';
import { FootyDailyProgress } from './daily-progress.js';

export function shouldTrackOutreachReferral(global) {
  return (
    !FootyConsent.getConsent() && /utm_medium=outreach_email/i.test(global?.location?.search || '')
  );
}

export function registerServiceWorker() {
  const sw = typeof navigator !== 'undefined' && navigator.serviceWorker;
  if (!sw) return;
  const regSW = () => sw.register('/sw.js').catch(() => {});
  if (document.readyState === 'complete') regSW();
  else window.addEventListener('load', regSW, { once: true });
}

export function scheduleDomReady(fn, deferInteractive) {
  const rs = document.readyState;
  if (rs === 'loading' || (deferInteractive && rs === 'interactive')) {
    document.addEventListener('DOMContentLoaded', fn);
  } else {
    fn();
  }
}

/**
 * Shared runtime bootstrap for ESM and compatibility entrypoints.
 * @param {Window} global
 * @param {object} api — extra exports merged onto window.FootyUI
 * @param {Array<[Function, string]>|null} lazy — optional [loader, names] tuples for _bindLazy
 * @param {Function|null} [onInit]
 * @param {Function|null} [onPreBoot]
 * @param {Function|null} [onOutreach]
 * @param {Function|null} [onFeedback]
 * @param {Function|null} [onSupportForms]
 * @param {Function|null} [onPwaInstall]
 * @param {Function|null} [onAfterBoot]
 * @param {boolean} [deferInteractive]
 */
export function bootstrapFootyRuntime(
  global,
  api,
  lazy,
  onInit,
  onPreBoot,
  onOutreach,
  onFeedback,
  onSupportForms,
  onPwaInstall,
  onAfterBoot,
  deferInteractive
) {
  if (enforceCanonicalDomain()) return;

  onInit?.();

  global.FootyUI = Object.assign(
    global.FootyUI || {},
    {
      FootyAnnouncer,
      announce: (...a) => FootyAnnouncer.announce(...a),
      FootyDialog,
      FootyStorage,
      initAccentColor,
      isSpanishLocale,
      getUrlSource,
      getDisplayMode,
      replayOfflineTelemetryQueue,
      remapEmojiGrid,
      todayStr,
      toast,
      notifyLoadError,
      getActiveGameMetadata,
      flushAnalyticsBatch,
      trackEvent,
      getVisitorId,
      getSessionId,
      initLanguageSwitcher,
      DISPLAY_PREFS_STORAGE_KEY,
      getDisplayPrefs,
      setDisplayPrefs,
      applyDisplayPrefs,
      GAMES_REGISTRY,
      FootyDailyProgress,
      isNewGame,
      getGamePuzzleNum,
      prefersReducedMotion,
      scrollToElement,
      FootyConsent,
    },
    api
  );

  if (lazy) {
    for (const [load, names] of lazy) _bindLazy(global.FootyUI, load, names);
  }

  global.FootyConsent = FootyConsent;

  scheduleDomReady(() => {
    FootyAnnouncer.init();
    const daily = onPreBoot?.();
    initAnalyticsAndConsent();
    if (shouldTrackOutreachReferral(global)) onOutreach?.();
    if (daily) trackEvent('page_view');
    (onFeedback || mountFeedbackTrigger)();
    if ($id('contact-form') || $id('report-bug-form')) onSupportForms?.();
    registerServiceWorker();
    onPwaInstall?.();
    initLanguageSwitcher();
    initDelegatedAnalyticsTracking();
    onAfterBoot?.(daily);
  }, deferInteractive);
}
