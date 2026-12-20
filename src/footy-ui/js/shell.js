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
  enforceCanonicalDomain,
  isSpanishLocale,
  initAccentColor,
  todayStr,
  prefersReducedMotion,
  scrollToElement,
} from './core.js';
import { GAMES_REGISTRY, isNewGame, getGamePuzzleNum } from './registry.js';
import { FootyAnnouncer, FootyDialog } from './accessibility.js';
import { toast } from './notifications.js';
import { FootyStorage } from './storage.js';
import { FootyConsent, initAnalyticsAndConsent } from './consent.js';
import {
  getUrlSource,
  getVisitorId,
  getSessionId,
  getActiveGameMetadata,
  trackEvent,
  initDelegatedAnalyticsTracking,
  initLanguageSwitcher,
} from './analytics.js';
import {
  submitFeedbackPayload,
  openFeedback,
  initFeedbackSystem,
  initContactForm,
  initReportBugForm,
  initSupportForms,
} from './feedback.js';
import { initPWAInstall, showIOSInstallSheet, renderPWABanner } from './pwa.js';
import { FootyDailyProgress, autoInitSuggestions } from './daily-progress.js';
import {
  DISPLAY_PREFS_STORAGE_KEY,
  getDisplayPrefs,
  setDisplayPrefs,
  applyDisplayPrefs,
  initDisplaySettings,
  openSettingsModal,
  closeSettingsModal,
} from './settings.js';

function remapEmojiGrid(gridStr) {
  if (!gridStr) return '';
  const prefs = getDisplayPrefs();
  let out = String(gridStr);
  if (prefs.contrast === 'high') {
    out = out.replace(/🟩/g, '🟧').replace(/🟨/g, '🟦');
  }
  if (prefs.theme === 'light') {
    out = out.replace(/⬛/g, '⬜');
  }
  return out;
}

function initFootyShellRuntime(global) {
  if (enforceCanonicalDomain()) {
    return;
  }

  // ────────────────────────────────────────────────────────
  // Public Shell API
  // ────────────────────────────────────────────────────────
  global.FootyUI = {
    FootyAnnouncer,
    announce: (msg, politeness) => FootyAnnouncer.announce(msg, politeness),
    FootyDialog,
    FootyStorage,
    initAccentColor,
    isSpanishLocale,
    getUrlSource,
    remapEmojiGrid,
    todayStr,
    toast,
    openFeedback,
    getActiveGameMetadata,
    submitFeedbackPayload,
    initContactForm,
    initReportBugForm,
    initSupportForms,
    trackEvent,
    getVisitorId,
    getSessionId,
    initPWAInstall,
    showIOSInstallSheet,
    renderPWABanner,
    initLanguageSwitcher,
    DISPLAY_PREFS_STORAGE_KEY,
    getDisplayPrefs,
    setDisplayPrefs,
    applyDisplayPrefs,
    initDisplaySettings,
    openSettingsModal,
    closeSettingsModal,
    GAMES_REGISTRY,
    FootyDailyProgress,
    isNewGame,
    getGamePuzzleNum,
    prefersReducedMotion,
    scrollToElement,
    FootyConsent,
  };

  global.FootyConsent = FootyConsent;

  // DOM Ready Shell Auto-initializations
  const _bootFootyShell = () => {
    FootyAnnouncer.init();
    initAnalyticsAndConsent();
    initFeedbackSystem();
    initSupportForms();
    initPWAInstall();
    initLanguageSwitcher();
    initDelegatedAnalyticsTracking();
    initDisplaySettings();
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
