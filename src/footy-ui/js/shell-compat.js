// Compatibility IIFE entrypoint for games/footy-shell.js.
// Concatenated after all synchronous modules in FOOTY_SHELL_JS_MODULES by scripts/build_runtime.js.

import { trackEvent } from './analytics.js';
import { trackOutreachReferralLanding } from './outreach-referral.js';
import {
  submitFeedbackPayload,
  openFeedback,
  initFeedbackSystem,
  initContactForm,
  initReportBugForm,
  initSupportForms,
} from './feedback.js';
import { showIOSInstallSheet, renderPWABanner, initPWAInstall } from './pwa.js';
import { autoInitSuggestions } from './daily-progress.js';
import {
  computeGameStatsData,
  computeLobbyStatsData,
  closeStatsModal,
  openStatsModal,
  initStatsModal,
} from './stats.js';
import {
  closeSettingsModal,
  openSettingsModal,
  initDisplaySettings,
  formatLocalUtcResetTime,
} from './settings.js';
import {
  ARCADE_STREAK_STORAGE_KEY,
  STREAK_MILESTONES,
  getArcadeStreakState,
  computeArcadeStreakMetrics,
  recordArcadeDailyPlay,
  recordYesterdayRepair,
  isStreakRiskDismissedToday,
  dismissStreakRiskBanner,
  clearStorageCache,
} from './storage.js';
import {
  exportBackupPayload,
  encodeBackupCode,
  decodeBackupCode,
  parseAndValidateBackup,
  restoreBackup,
  downloadBackupJson,
  isAllowedBackupKey,
} from './backup.js';
import {
  getLeaderboardApiUrl,
  sanitizeLeaderboardNickname,
  getLeaderboardParticipantId,
  getDailyLeaderboardNickname,
  setDailyLeaderboardNickname,
  normalizeDailyGameScore,
  collectTodayDailyLeaderboardEntries,
  fetchDailyLeaderboard,
  submitDailyLeaderboardScores,
  syncOptedInDailyScores,
  openDailyLeaderboardModal,
  closeDailyLeaderboardModal,
  initLobbyLeaderboard,
  renderPostGameLeaderboardCard,
  _resetDailyLeaderboardStateForTest,
} from './leaderboard.js';
import { bootstrapFootyRuntime } from './runtime-bootstrap.js';

function initFootyShellRuntime(global) {
  bootstrapFootyRuntime(
    global,
    {
      openFeedback,
      submitFeedbackPayload,
      initContactForm,
      initReportBugForm,
      initSupportForms,
      trackOutreachReferralLanding,
      initPWAInstall,
      showIOSInstallSheet,
      renderPWABanner,
      openStatsModal,
      closeStatsModal,
      computeGameStatsData,
      computeLobbyStatsData,
      initDisplaySettings,
      openSettingsModal,
      closeSettingsModal,
      formatLocalUtcResetTime,
      ARCADE_STREAK_STORAGE_KEY,
      STREAK_MILESTONES,
      getArcadeStreakState,
      computeArcadeStreakMetrics,
      recordArcadeDailyPlay,
      recordYesterdayRepair,
      isStreakRiskDismissedToday,
      dismissStreakRiskBanner,
      clearStorageCache,
      exportBackupPayload,
      encodeBackupCode,
      decodeBackupCode,
      parseAndValidateBackup,
      restoreBackup,
      downloadBackupJson,
      isAllowedBackupKey,
      getLeaderboardApiUrl,
      sanitizeLeaderboardNickname,
      getLeaderboardParticipantId,
      getDailyLeaderboardNickname,
      setDailyLeaderboardNickname,
      normalizeDailyGameScore,
      collectTodayDailyLeaderboardEntries,
      fetchDailyLeaderboard,
      submitDailyLeaderboardScores,
      syncOptedInDailyScores,
      openDailyLeaderboardModal,
      closeDailyLeaderboardModal,
      initLobbyLeaderboard,
      renderPostGameLeaderboardCard,
      _resetDailyLeaderboardStateForTest,
    },
    null,
    null,
    null,
    () => trackOutreachReferralLanding(),
    initFeedbackSystem,
    initSupportForms,
    () => initPWAInstall(true),
    () => {
      initStatsModal();
      initDisplaySettings();
      autoInitSuggestions();
      trackEvent('page_view');
    }
  );
}

initFootyShellRuntime(window);
