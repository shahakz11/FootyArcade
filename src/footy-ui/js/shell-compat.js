// Compatibility IIFE entrypoint for games/footy-shell.js.
// Concatenated after all synchronous modules in FOOTY_SHELL_JS_MODULES by scripts/build_runtime.js.

import { getActiveGameMetadata, trackEvent } from './analytics.js';
import { showLocalePrompt } from './locale-prompt.js';
import { mixpanelBridge } from './mixpanel.js';
import { runtimeState } from './state.js';
import { trackOutreachReferralLanding } from './outreach-referral.js';
import {
  submitFeedbackPayload,
  openFeedback,
  initFeedbackSystem,
  initContactForm,
  initReportBugForm,
  initSupportForms,
} from './feedback.js';
import {
  showIOSInstallSheet,
  renderPWABanner,
  initPWAInstall,
  triggerManualPWAInstall,
  getPWAInstallState,
} from './pwa.js';
import { FootyStorage } from './storage.js';
import { FootyDailyProgress, autoInitSuggestions } from './daily-progress.js';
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
import {
  closeSettingsModal,
  openSettingsModal,
  initDisplaySettings,
  syncPushPlayedToday,
  trackPushLanding,
} from './settings.js';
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
  replayPendingDailyLeaderboardSync,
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
  _formatErrorMessage,
  _resetDailyLeaderboardStateForTest,
} from './leaderboard.js';
import { FootyShortcuts } from './shortcuts.js';
import { bootstrapFootyRuntime } from './runtime-bootstrap.js';

function initFootyShellRuntime(global) {
  runtimeState._mp = mixpanelBridge;
  runtimeState._lp = showLocalePrompt;
  bootstrapFootyRuntime(
    global,
    {
      FootyStorage,
      FootyDailyProgress,
      FootyShortcuts,
      openFeedback,
      submitFeedbackPayload,
      initContactForm,
      initReportBugForm,
      initSupportForms,
      trackOutreachReferralLanding,
      initPWAInstall,
      showIOSInstallSheet,
      renderPWABanner,
      triggerManualPWAInstall,
      getPWAInstallState,
      openStatsModal,
      closeStatsModal,
      computeGameStatsData,
      computeLobbyStatsData,
      ensureMilestonesBackfilled,
      ensureStreakRiskBannerCss: () => null,
      getTrophyShelfData,
      shareMilestoneCard,
      initDisplaySettings,
      openSettingsModal,
      closeSettingsModal,
      syncPushPlayedToday,
      trackPushLanding,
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
      replayPendingDailyLeaderboardSync,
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
      _formatErrorMessage,
      _resetDailyLeaderboardStateForTest,
    },
    null,
    () => {
      if (!runtimeState.delegatedTriggers && typeof document !== 'undefined') {
        runtimeState.delegatedTriggers = true;
        document.addEventListener?.('click', (e) => {
          const t = e?.target;
          const el = (t?.closest ? t : t?.parentNode)?.closest?.(
            '#lobby-stats-btn,[data-action="open-lobby-stats"],[data-action="open-trophy-shelf"]'
          );
          if (!el) return;
          const action = el.getAttribute?.('data-action');
          e.preventDefault?.();
          const view = action === 'open-trophy-shelf' ? 'trophies' : el.dataset?.view || undefined;
          const entrySource =
            el.dataset?.entrySource ||
            el.getAttribute?.('data-entry-source') ||
            (action === 'open-trophy-shelf'
              ? 'trophy_shelf_trigger'
              : el.id === 'lobby-stats-btn'
                ? 'lobby_stats_btn'
                : 'lobby_stats_trigger');
          openStatsModal('lobby', el, { ...(view ? { view } : {}), entrySource });
        });
      }
    },
    null,
    () => trackOutreachReferralLanding(),
    initFeedbackSystem,
    initSupportForms,
    () => initPWAInstall(true),
    () => {
      initStatsModal();
      initDisplaySettings();
      if (getActiveGameMetadata()?.gameId === 'lobby') {
        FootyShortcuts.init();
      }
      autoInitSuggestions();
      trackEvent('page_view');
    }
  );
}

initFootyShellRuntime(window);
