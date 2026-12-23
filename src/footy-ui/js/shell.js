/**
 * footy-shell.js — Playmaker Lightweight Non-Game Shell Runtime
 *
 * Loaded by all non-game pages (lobby, league hubs, guides, trivia/answer hubs,
 * legal/static pages, and 404) instead of the full gameplay `footy-ui.min.js`
 * bundle. Exposes the non-game subset of `window.FootyUI` and `window.FootyConsent`
 * (consent, analytics, display settings, feedback/support forms, PWA install,
 * language switcher, daily progress, and storage).
 *
 * Modular source lives under `src/footy-ui/js/` and is bundled into
 * `games/footy-shell.js` and `games/footy-shell.min.js` via `npm run build:runtime`.
 */

import {
  $id,
  _once,
  enforceCanonicalDomain,
  isSpanishLocale,
  mountStatsTrigger as _mountStatsTrigger,
  mountSettingsTrigger as _mountSettingsTrigger,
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
import { runtimeState } from './state.js';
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
import { FootyDailyProgress, autoInitSuggestions } from './daily-progress.js';
import { ensurePwaPromptBuffer } from './pwa-prompt-buffer.js';

ensurePwaPromptBuffer();

if (import.meta.url) {
  runtimeState.entryScriptUrl = import.meta.url;
}

// Cached dynamic imports for on-demand modal/support/PWA modules
const loadFeedback = _once(() => import('./feedback.js'));
const loadStats = _once(() => import('./stats.js'));
const loadSettings = _once(() => import('./settings.js'));
const loadPwa = _once(() => import('./pwa.js'));

const mountSettingsTrigger = () =>
  _mountSettingsTrigger((b) => loadSettings().then((m) => m.openSettingsModal(b), notifyLoadError));

const mountLobbyStatsTrigger = () => {
  if (getActiveGameMetadata()?.gameId === 'lobby') {
    _mountStatsTrigger('lobby', (b) =>
      loadStats().then((m) => m.openStatsModal('lobby', b), notifyLoadError)
    );
  }
};

function initFootyShellRuntime(global) {
  if (enforceCanonicalDomain()) {
    return;
  }

  if (!runtimeState.delegatedTriggers && typeof document !== 'undefined') {
    runtimeState.delegatedTriggers = true;
    document.addEventListener?.('click', (e) => {
      const t = e?.target;
      const el = (t?.closest ? t : t?.parentNode)?.closest?.(
        '#fa-feedback-btn,[data-action="open-feedback"],#lobby-stats-btn,[data-action="open-lobby-stats"]'
      );
      if (!el) return;
      if (el.id === 'lobby-stats-btn' || el.getAttribute?.('data-action') === 'open-lobby-stats') {
        e.preventDefault?.();
        loadStats().then((m) => m.openStatsModal('lobby', el), notifyLoadError);
        return;
      }
      if (el.id !== 'fa-feedback-btn') e.preventDefault?.();
      loadFeedback().then((m) => m.openFeedback(el), notifyLoadError);
    });
  }

  // ────────────────────────────────────────────────────────
  // Public Shell API
  // ────────────────────────────────────────────────────────
  global.FootyUI = Object.assign(global.FootyUI || {}, {
    FootyAnnouncer,
    announce: (msg, politeness) => FootyAnnouncer.announce(msg, politeness),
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
    initDisplaySettings: mountSettingsTrigger,
    GAMES_REGISTRY,
    FootyDailyProgress,
    isNewGame,
    getGamePuzzleNum,
    prefersReducedMotion,
    scrollToElement,
    FootyConsent,
  });

  for (const [load, names] of [
    [
      loadFeedback,
      'openFeedback,submitFeedbackPayload,initContactForm,initReportBugForm,initSupportForms,trackOutreachReferralLanding',
    ],
    [loadStats, 'openStatsModal,closeStatsModal,computeGameStatsData,computeLobbyStatsData'],
    [loadSettings, 'openSettingsModal,closeSettingsModal'],
    [loadPwa, 'initPWAInstall,showIOSInstallSheet,renderPWABanner'],
  ]) {
    _bindLazy(global.FootyUI, load, names);
  }

  global.FootyConsent = FootyConsent;

  // DOM Ready Shell Auto-initializations
  const _bootFootyShell = () => {
    FootyAnnouncer.init();
    initAnalyticsAndConsent();
    if (
      !FootyConsent.getConsent() &&
      /utm_medium=outreach_email/i.test(global.location?.search || '')
    ) {
      loadFeedback()
        .then((m) => m.trackOutreachReferralLanding())
        .catch(() => {});
    }
    mountFeedbackTrigger();
    if ($id('contact-form') || $id('report-bug-form')) {
      loadFeedback()
        .then((m) => m.initSupportForms())
        .catch(() => {});
    }
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const regSW = () => navigator.serviceWorker.register('/sw.js').catch(() => {});
      if (document.readyState === 'complete') regSW();
      else window.addEventListener('load', regSW, { once: true });
    }
    loadPwa()
      .then((m) => m.initPWAInstall(true))
      .catch(() => {});
    initLanguageSwitcher();
    initDelegatedAnalyticsTracking();
    mountLobbyStatsTrigger();
    mountSettingsTrigger();
    autoInitSuggestions();
    trackEvent('page_view');
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _bootFootyShell);
  } else {
    _bootFootyShell();
  }
}

initFootyShellRuntime(window);
