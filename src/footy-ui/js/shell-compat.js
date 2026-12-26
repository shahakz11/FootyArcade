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
  buildDailyScorecardUrl,
  buildDailyScorecardText,
  copyScorecardText,
  shareDailyScorecard,
  resolveScorecardImageUrl,
  loadScorecardImageModule,
  shareDailyScorecardImage,
} from './daily-scorecard-share.js';
import {
  computeGameStatsData,
  computeLobbyStatsData,
  closeStatsModal,
  openStatsModal,
  initStatsModal,
  ensureMilestonesBackfilled,
  getTrophyShelfData,
  shareMilestoneCard,
} from './stats.js';
import { closeSettingsModal, openSettingsModal, initDisplaySettings } from './settings.js';
import {
  getLeaderboardApiUrl,
  sanitizeLeaderboardNickname,
  normalizePrivateLeagueCode,
  sanitizePrivateLeagueName,
  getLeaderboardParticipantId,
  getDailyLeaderboardNickname,
  setDailyLeaderboardNickname,
  getJoinedPrivateLeagues,
  saveJoinedPrivateLeagues,
  getSelectedLeaderboardScope,
  setSelectedLeaderboardScope,
  buildPrivateLeagueInviteUrl,
  buildPrivateLeagueShareText,
  buildPrivateLeagueInviteText,
  normalizeDailyGameScore,
  collectTodayDailyLeaderboardEntries,
  fetchDailyLeaderboard,
  submitDailyLeaderboardScores,
  createPrivateLeague,
  joinPrivateLeague,
  leavePrivateLeague,
  syncOptedInDailyScores,
  buildGlobalLeaderboardUrl,
  buildGlobalLeaderboardShareText,
  buildGlobalLeaderboardInviteText,
  buildGlobalLeaderboardScorecardPayload,
  shareGlobalLeaderboardRankText,
  shareGlobalLeaderboardRankWhatsApp,
  sharePrivateLeagueInviteWhatsApp,
  shareGlobalLeaderboardRankImage,
  inviteFriendsToLeaderboard,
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
      ensureMilestonesBackfilled,
      getTrophyShelfData,
      shareMilestoneCard,
      initDisplaySettings,
      openSettingsModal,
      closeSettingsModal,
      buildDailyScorecardUrl,
      buildDailyScorecardText,
      copyScorecardText,
      shareDailyScorecard,
      resolveScorecardImageUrl,
      loadScorecardImageModule,
      shareDailyScorecardImage,
      getLeaderboardApiUrl,
      sanitizeLeaderboardNickname,
      normalizePrivateLeagueCode,
      sanitizePrivateLeagueName,
      getLeaderboardParticipantId,
      getDailyLeaderboardNickname,
      setDailyLeaderboardNickname,
      getJoinedPrivateLeagues,
      saveJoinedPrivateLeagues,
      getSelectedLeaderboardScope,
      setSelectedLeaderboardScope,
      buildPrivateLeagueInviteUrl,
      buildPrivateLeagueShareText,
      buildPrivateLeagueInviteText,
      normalizeDailyGameScore,
      collectTodayDailyLeaderboardEntries,
      fetchDailyLeaderboard,
      submitDailyLeaderboardScores,
      createPrivateLeague,
      joinPrivateLeague,
      leavePrivateLeague,
      syncOptedInDailyScores,
      buildGlobalLeaderboardUrl,
      buildGlobalLeaderboardShareText,
      buildGlobalLeaderboardInviteText,
      buildGlobalLeaderboardScorecardPayload,
      shareGlobalLeaderboardRankText,
      shareGlobalLeaderboardRankWhatsApp,
      sharePrivateLeagueInviteWhatsApp,
      shareGlobalLeaderboardRankImage,
      inviteFriendsToLeaderboard,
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
