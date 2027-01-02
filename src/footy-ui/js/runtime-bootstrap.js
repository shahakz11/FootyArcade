// Shared runtime bootstrap helpers for ESM (index.js, shell.js) and
// compatibility IIFE (index-compat.js, shell-compat.js) entrypoints.
// Keep this module free of gameplay-only imports so games/footy-shell.min.js
// and games/footy-ui.min.js share the exact same static core chunks.

import { runtimeState, setBootIsBackInTime } from './state.js';
import {
  $id,
  enforceCanonicalDomain,
  getLocale,
  getLocaleDir,
  getLocalePrefix,
  stripLocalePrefix,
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
import {
  GAMES_REGISTRY,
  getActiveDailyGameCount,
  getGameMaxScore,
  isNewGame,
  getGamePuzzleNum,
  getGamePuzzleDate,
  PUZZLE_ARCHIVE_RETENTION_DAYS,
  getMinArchivePuzzleNum,
} from './registry.js';
import { FootyAnnouncer, FootyDialogProxy, initBypassAndLandmarks } from './accessibility.js';
import { toast, notifyLoadError, _bindLazy } from './notifications.js';
import { FootyConsent, initAnalyticsAndConsent } from './consent.js';
import {
  getUrlSource,
  getVisitorId,
  getSessionId,
  getActiveGameMetadata,
  replayOfflineTelemetryQueue,
  flushAnalyticsBatch,
  trackEvent,
  initLanguageSwitcher,
} from './analytics.js';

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

  const ui = (global.FootyUI = Object.assign(
    global.FootyUI || {},
    {
      FootyAnnouncer,
      announce: FootyAnnouncer.announce,
      FootyDialog: runtimeState._footyDialog || FootyDialogProxy,
      initBypassAndLandmarks,
      initAccentColor,
      getLocale,
      getLocaleDir,
      getLocalePrefix,
      stripLocalePrefix,
      isSpanishLocale,
      getUrlSource,
      getDisplayMode,
      replayOfflineTelemetryQueue,
      remapEmojiGrid,
      todayStr,
      toast,
      notifyLoadError,
      getActiveGameMetadata,
      setBootIsBackInTime,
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
      getActiveDailyGameCount,
      getGameMaxScore,
      isNewGame,
      getGamePuzzleNum,
      getGamePuzzleDate,
      PUZZLE_ARCHIVE_RETENTION_DAYS,
      getMinArchivePuzzleNum,
      prefersReducedMotion,
      scrollToElement,
      FootyConsent,
    },
    api
  ));

  if (lazy) {
    for (const [load, names, onBind] of lazy) {
      const preload = _bindLazy(ui, load, names);
      onBind?.(preload);
    }
  }

  global.FootyConsent = FootyConsent;

  const d = document;
  const boot = () => {
    initBypassAndLandmarks();
    FootyAnnouncer.init();
    const daily = onPreBoot?.();
    initAnalyticsAndConsent();
    const q = global.location?.search || '';
    if (
      !FootyConsent.getConsent() &&
      (/(?:^|[?&])utm_medium=(?:outreach_(?:email|social_dm|web_form)|shorts|reels|comment_reply|social)(?:&|$)/i.test(
        q
      ) ||
        (/(?:^|[?&])utm_medium=(?:email|organic_social|organic_video|referral)(?:&|$)/i.test(q) &&
          /(?:^|[?&])utm_campaign=(?:partner_outreach_[a-z0-9_]+|[a-z0-9_]+_(?:daily|reply))(?:&|$)/i.test(
            q
          )))
    ) {
      onOutreach?.();
    }
    if (daily) trackEvent('page_view');
    if (/web_push/.test(q)) ui.trackPushLanding?.(global);
    (onFeedback || mountFeedbackTrigger)();
    if ($id('contact-form') || $id('report-bug-form')) onSupportForms?.();
    const sw = globalThis.navigator?.serviceWorker;
    if (sw) {
      const regSW = () => sw.register('/sw.js').catch(() => {});
      if (d.readyState === 'complete') regSW();
      else global.addEventListener('load', regSW, { once: true });
    }
    onPwaInstall?.();
    initLanguageSwitcher();
    runtimeState._initDelegatedAnalytics?.();
    onAfterBoot?.(daily);
  };
  const rs = d.readyState;
  if (deferInteractive ? rs !== 'complete' : rs === 'loading') {
    d.addEventListener('DOMContentLoaded', boot);
  } else boot();
}
