// Shared runtime bootstrap helpers for ESM (index.js, shell.js) and
// compatibility IIFE (index-compat.js, shell-compat.js) entrypoints.
// Keep this module free of gameplay-only imports so games/footy-shell.min.js
// and games/footy-ui.min.js share the exact same static core chunks.

import { runtimeState } from './state.js';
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
import { setBootIsBackInTime } from './state.js';
import { GAMES_REGISTRY, isNewGame, getGamePuzzleNum, getGamePuzzleDate } from './registry.js';
import { FootyAnnouncer, FootyDialog, initBypassAndLandmarks } from './accessibility.js';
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
  initLanguageSwitcher,
} from './analytics.js';
import { FootyDailyProgress } from './daily-progress.js';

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
      announce: (...a) => FootyAnnouncer.announce(...a),
      FootyDialog,
      initBypassAndLandmarks,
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
      FootyDailyProgress,
      isNewGame,
      getGamePuzzleNum,
      getGamePuzzleDate,
      prefersReducedMotion,
      scrollToElement,
      FootyConsent,
    },
    api
  ));

  if (lazy) {
    for (const [load, names] of lazy) _bindLazy(ui, load, names);
  }

  global.FootyConsent = FootyConsent;

  const _hasQueuedLeaderboardSync = () => {
    try {
      const raw = global.localStorage?.getItem?.('fa_daily_lb_sync_queue_v1');
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      return Boolean(parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0);
    } catch (_) {
      return false;
    }
  };
  const _maybeReplayLeaderboardSync = () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (!_hasQueuedLeaderboardSync()) return;
    Promise.resolve(ui.replayPendingDailyLeaderboardSync?.()).catch(() => {});
  };

  const boot = () => {
    initBypassAndLandmarks();
    FootyAnnouncer.init();
    const daily = onPreBoot?.();
    initAnalyticsAndConsent();
    if (
      !FootyConsent.getConsent() &&
      /utm_medium=outreach_(?:email|social_dm|web_form)\b/i.test(global.location?.search || '')
    ) {
      onOutreach?.();
    }
    if (daily) trackEvent('page_view');
    (onFeedback || mountFeedbackTrigger)();
    if ($id('contact-form') || $id('report-bug-form')) onSupportForms?.();
    const sw = typeof navigator < 'u' && navigator.serviceWorker;
    if (sw) {
      const regSW = () => sw.register('/sw.js').catch(() => {});
      if (document.readyState === 'complete') regSW();
      else global.addEventListener('load', regSW, { once: true });
    }
    onPwaInstall?.();
    initLanguageSwitcher();
    runtimeState._initDelegatedAnalytics?.();
    global.addEventListener?.('online', _maybeReplayLeaderboardSync);
    _maybeReplayLeaderboardSync();
    onAfterBoot?.(daily);
  };
  const rs = document.readyState;
  if (rs === 'loading' || (deferInteractive && rs === 'interactive')) {
    document.addEventListener('DOMContentLoaded', boot);
  } else boot();
}
