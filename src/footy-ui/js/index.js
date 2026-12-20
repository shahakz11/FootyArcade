/**
 * footy-ui.js — Playmaker Shared Component Library
 *
 * Loaded by every game BEFORE the game-specific script.
 * Exposes a global `FootyUI` object with factory methods for all
 * shared game components: autocomplete dropdown, lives, hints,
 * end-game modal, share, localStorage storage, and back-in-time.
 *
 * Modular source lives under `src/footy-ui/js/` and is bundled into
 * `games/footy-ui.js` and `games/footy-ui.min.js` via `npm run build:runtime`.
 */

import {
  enforceCanonicalDomain,
  isSpanishLocale,
  initAccentColor,
  initGameNote,
  shakeElement,
  formatFee,
  formatCompetition,
  formatMatchDate,
  todayStr,
  prefersReducedMotion,
  scrollToElement,
  renderOutcomeBadge,
} from './core.js';
import {
  normalizeStr,
  CLUB_ALIASES,
  canonicalClub,
  stripClubAffixes,
  isClubMatch,
  isPlayerMatch,
  dedupePlayers,
} from './normalization.js';
import { GAMES_REGISTRY, isNewGame, getGamePuzzleNum } from './registry.js';
import { FootyCatalog } from './catalog.js';
import {
  FootyAnnouncer,
  FootyDialog,
  moveFocusSafely,
  preserveFocusOnRemoval,
  showGuessError,
} from './accessibility.js';
import { toast, confirmModal } from './notifications.js';
import { FootyDropdown, formatPlayerBadge, reportCatalogError } from './dropdown.js';
import { FootyLives } from './lives.js';
import { FootyStorage } from './storage.js';
import { FootyConsent, initAnalyticsAndConsent } from './consent.js';
import {
  getUrlSource,
  getVisitorId,
  getSessionId,
  getActiveGameMetadata,
  trackEvent,
  syncPuzzleOverrides,
  resolveOverrideSteps,
  upsertOverridePlayer,
  bindGameStartListeners,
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
import {
  ONBOARDING_REGISTRY,
  resolveOnboardingGameId,
  shouldAutoOpenHowToPlay,
  initHowToPlay,
} from './onboarding.js';
import {
  buildBackInTimeLinks,
  FootyDailyProgress,
  initGameSuggestions,
  autoInitSuggestions,
} from './daily-progress.js';
import { initStatsModal, openStatsModal, closeStatsModal, computeGameStatsData } from './stats.js';
import {
  DISPLAY_PREFS_STORAGE_KEY,
  getDisplayPrefs,
  setDisplayPrefs,
  applyDisplayPrefs,
  initDisplaySettings,
  openSettingsModal,
  closeSettingsModal,
} from './settings.js';
import {
  CHALLENGE_SCHEMA_VERSION,
  CHALLENGE_NAME_STORAGE_KEY,
  sanitizeChallengeName,
  getChallengeName,
  setChallengeName,
  encodeChallengePayload,
  decodeChallengePayload,
  compareChallengeResults,
  getActiveChallenge,
  syncChallengePuzzleNum,
  dismissChallengeBanner,
  renderChallengeBanner,
  initChallenge,
} from './challenge.js';
import {
  share,
  shareWhatsApp,
  buildShareText,
  buildShareUrl,
  buildEmojiGrid,
  remapEmojiGrid,
} from './share.js';
import { varState, showFeedback, startVarReview, FootyWrongGuesses } from './var.js';
import { FootyModal } from './modal.js';

function initFootyUIRuntime(global) {
  if (enforceCanonicalDomain()) {
    return;
  }

  bindGameStartListeners();

  // ────────────────────────────────────────────────────────
  // Public API
  // ────────────────────────────────────────────────────────
  global.FootyUI = {
    FootyAnnouncer,
    announce: (msg, politeness) => FootyAnnouncer.announce(msg, politeness),
    announceHint: (details, opts) => FootyAnnouncer.announceHint(details, opts),
    announceReveal: (details, opts) => FootyAnnouncer.announceReveal(details, opts),
    FootyCatalog,
    loadCatalog: (type) => FootyCatalog.loadSeed(type),
    FootyDialog,
    moveFocusSafely,
    preserveFocusOnRemoval,
    FootyDropdown,
    formatPlayerBadge,
    reportCatalogError,
    FootyLives,
    FootyModal,
    FootyStorage,
    FootyWrongGuesses,
    buildBackInTimeLinks,
    initAccentColor,
    initGameNote,
    isSpanishLocale,
    showGuessError,
    shakeElement,
    share,
    shareWhatsApp,
    buildShareText,
    buildShareUrl,
    getUrlSource,
    buildEmojiGrid,
    remapEmojiGrid,
    formatFee,
    formatCompetition,
    formatMatchDate,
    todayStr,
    toast,
    confirm: confirmModal,
    showFeedback,
    openFeedback,
    getActiveGameMetadata,
    submitFeedbackPayload,
    initContactForm,
    initReportBugForm,
    initSupportForms,
    startVarReview,
    getVarState: () => varState,
    trackEvent,
    trackGuess: (params) => trackEvent('guess', params),
    trackHint: (params) => trackEvent('hint', params),
    trackSkip: (params) => trackEvent('skip', params),
    trackGiveUp: (params) => trackEvent('give_up', params),
    trackExtraLife: (params) => trackEvent('extra_life', params),
    trackVarAppeal: (params) => trackEvent('var_appeal', params),
    trackVarDecision: (params) => trackEvent('var_decision', params),
    trackGameEnd: (params) => trackEvent('game_end', params),
    syncPuzzleOverrides,
    resolveOverrideSteps,
    upsertOverridePlayer,
    getVisitorId,
    getSessionId,
    normalizeStr,
    CLUB_ALIASES,
    canonicalClub,
    stripClubAffixes,
    isClubMatch,
    isPlayerMatch,
    dedupePlayers,
    initPWAInstall,
    showIOSInstallSheet,
    renderPWABanner,
    initLanguageSwitcher,
    initHowToPlay,
    ONBOARDING_REGISTRY,
    resolveOnboardingGameId,
    shouldAutoOpenHowToPlay,
    initStatsModal,
    openStatsModal,
    closeStatsModal,
    computeGameStatsData,
    DISPLAY_PREFS_STORAGE_KEY,
    getDisplayPrefs,
    setDisplayPrefs,
    applyDisplayPrefs,
    initDisplaySettings,
    openSettingsModal,
    closeSettingsModal,
    CHALLENGE_SCHEMA_VERSION,
    CHALLENGE_NAME_STORAGE_KEY,
    sanitizeChallengeName,
    getChallengeName,
    setChallengeName,
    encodeChallengePayload,
    decodeChallengePayload,
    compareChallengeResults,
    getActiveChallenge,
    syncChallengePuzzleNum,
    dismissChallengeBanner,
    renderChallengeBanner,
    initChallenge,
    initGameSuggestions,
    GAMES_REGISTRY,
    FootyDailyProgress,
    isNewGame,
    getGamePuzzleNum,
    prefersReducedMotion,
    scrollToElement,
    renderOutcomeBadge,
    FootyConsent,
  };

  global.FootyConsent = FootyConsent;

  // DOM Ready Auto-initializations
  const _bootFootyUI = () => {
    FootyAnnouncer.init();
    initAnalyticsAndConsent();
    initFeedbackSystem();
    initSupportForms();
    initPWAInstall();
    initLanguageSwitcher();
    initDelegatedAnalyticsTracking();
    initHowToPlay();
    initStatsModal();
    initDisplaySettings();
    initChallenge();
    autoInitSuggestions();
    const isPendingLeaguePage =
      typeof window !== 'undefined' &&
      typeof window.FootyLeagueMode?.parseLeagueParams === 'function' &&
      Boolean(
        window.FootyLeagueMode.parseLeagueParams(
          window.location?.search,
          window.location?.pathname,
          getActiveGameMetadata().gameId
        )
      );
    if (!isPendingLeaguePage) {
      trackEvent('page_view');
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _bootFootyUI);
  } else {
    _bootFootyUI();
  }
}

initFootyUIRuntime(window);
