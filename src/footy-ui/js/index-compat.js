// Compatibility IIFE entrypoint for games/footy-ui.js.
// Concatenated after all synchronous modules in FOOTY_UI_JS_MODULES by scripts/build_runtime.js.

import { formatSolveTime, isPendingLeagueLoad } from './core.js';
import { fetchGasJson, pruneOverrideCache, syncPuzzleOverridesImpl } from './gas-client.js';
import { mountHeaderOverflowMenu, syncHowToPlayCue } from './header-overflow.js';
import { runtimeState, varState, resetVarState } from './state.js';
import {
  normalizeStr,
  canonicalizeCountry,
  CLUB_ALIASES,
  canonicalClub,
  stripClubAffixes,
  evidenceMentionsClub,
  isClubMatch,
  isNationalityMatch,
  isPlayerMatch,
  dedupePlayers,
} from './normalization.js';
import { resolveBoardAwarePlayer } from './board-player.js';
import { FootyCatalog } from './catalog.js';
import { FootyStorage } from './storage.js';
import { FootyDailyProgress } from './daily-progress.js';
import {
  FootyAnnouncer,
  showGuessError,
  moveFocusSafely,
  preserveFocusOnRemoval,
} from './accessibility.js';
import { FootyDropdown, formatPlayerBadge, reportCatalogError } from './dropdown.js';
import {
  FootyLives,
  createVarLifecycleController,
  FootyWrongGuesses,
  resolveOverridePlayerId,
  upsertOverridePlayer,
  resolveOverrideSteps,
  syncPuzzleOverrides,
  buildBackInTimeLinks,
  formatFee,
  renderOutcomeBadge,
  formatCompetition,
  formatMatchDate,
  initGameNote,
  shakeElement,
  createSolveTimer,
  playSfx,
  buildEmojiGrid,
} from './lives.js';
import { getActiveGameMetadata, isPassAndPlayActive, trackEvent } from './analytics.js';
import { showLocalePrompt } from './locale-prompt.js';
import { mixpanelBridge } from './mixpanel.js';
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
import {
  ONBOARDING_REGISTRY,
  resolveOnboardingGameId,
  shouldAutoOpenHowToPlay,
  initHowToPlay,
  openHowToPlay,
} from './onboarding.js';
import {
  initGameSuggestions,
  autoInitSuggestions,
  initDailyRolloverBanner,
} from './daily-progress.js';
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
} from './stats.js';
import {
  closeSettingsModal,
  openSettingsModal,
  initDisplaySettings,
  syncPushPlayedToday,
  trackPushLanding,
} from './settings.js';
import {
  syncOptedInDailyScores,
  replayPendingDailyLeaderboardSync,
  openDailyLeaderboardModal,
  closeDailyLeaderboardModal,
  renderPostGameLeaderboardCard,
} from './leaderboard.js';
import {
  CHALLENGE_SCHEMA_VERSION,
  CHALLENGE_NAME_STORAGE_KEY,
  sanitizeChallengeName,
  getChallengeName,
  setChallengeName,
  encodeChallengePayload,
  decodeChallengePayload,
} from './challenge-codec.js';
import {
  getChallengeModeMeta,
  formatChallengeStats,
  compareChallengeResults,
  getActiveChallenge,
  syncChallengePuzzleNum,
  dismissChallengeBanner,
  renderInvalidChallengeBanner,
  renderChallengeBanner,
  initChallenge,
  normalizeOpenChallengeId,
  getOpenChallengeParticipantId,
  getOpenChallengePlayerName,
  validateOpenChallengeName,
  bindOpenChallengeNameInput,
  buildOpenChallengeUrl,
  rankOpenChallengeEntries,
  getOpenChallengeCopyToast,
  createOpenChallenge,
  fetchOpenChallenge,
  hasSubmittedOpenChallenge,
  getOpenChallengeSyncState,
  retryPendingOpenChallengeSync,
  getOpenChallengeSyncCopy,
  submitOpenChallengeEntry,
  getActiveOpenChallenge,
  copyTextToClipboard,
  renderOpenChallengeBanner,
  resolveOpenChallengeRematchTarget,
  closeOpenChallengeModal,
  openOpenChallengeModal,
  initOpenChallenge,
} from './challenge.js';
import {
  buildShareUrl,
  buildShareText,
  share,
  shareWhatsApp,
  shareX,
  shareImage,
  renderScorecardPreview,
  shareOpenChallengeImage,
} from './share.js';
import { showFeedback, startVarReview } from './var.js';
import { FootyModal, confirmModal, spawnWinConfetti } from './modal.js';
import { FootyShortcuts } from './shortcuts.js';
import { bootstrapFootyRuntime } from './runtime-bootstrap.js';
import {
  bindGameStartListeners,
  clearHowToPlayCue,
  createAutoInitHowToPlay,
  createAutoInitChallenge,
  mountOpenChallengeTrigger,
} from './gameplay-boot.js';

function initFootyUIRuntime(global) {
  const _te = (name) => (params) => trackEvent(name, params);
  const fallbackSignal = (prefixRe) =>
    Boolean(
      (prefixRe.test('fa_challenge_') && getActiveChallenge()) ||
      (prefixRe.test('fa_oc_scope_') && getActiveOpenChallenge())
    );
  const autoInitHowToPlay = createAutoInitHowToPlay(() =>
    syncHowToPlayCue(resolveOnboardingGameId(), global, fallbackSignal)
  );
  const autoInitChallenge = createAutoInitChallenge(
    () => {
      global.FootyUI?.initChallenge?.();
      global.FootyUI?.initOpenChallenge?.();
    },
    global,
    fallbackSignal
  );
  const _challengeApi = {
    getChallengeModeMeta,
    formatChallengeStats,
    getActiveChallenge,
    compareChallengeResults,
    getChallengeName,
    setChallengeName,
    sanitizeChallengeName,
    getOpenChallengePlayerName,
    validateOpenChallengeName,
    bindOpenChallengeNameInput,
    normalizeOpenChallengeId,
    getOpenChallengeParticipantId,
    buildOpenChallengeUrl,
    rankOpenChallengeEntries,
    createOpenChallenge,
    fetchOpenChallenge,
    submitOpenChallengeEntry,
    hasSubmittedOpenChallenge,
    getOpenChallengeSyncState,
    retryPendingOpenChallengeSync,
    getOpenChallengeSyncCopy,
    copyTextToClipboard,
    getOpenChallengeCopyToast,
    getActiveOpenChallenge,
    renderOpenChallengeBanner,
    resolveOpenChallengeRematchTarget,
    openOpenChallengeModal,
    closeOpenChallengeModal,
    initOpenChallenge,
  };

  runtimeState._gas = { fetchGasJson, pruneOverrideCache, syncPuzzleOverridesImpl };
  runtimeState._mp = mixpanelBridge;
  runtimeState._lp = showLocalePrompt;

  bootstrapFootyRuntime(
    global,
    {
      FootyStorage,
      FootyDailyProgress,
      announceHint: (details, opts) => FootyAnnouncer.announceHint(details, opts),
      announceReveal: (details, opts) => FootyAnnouncer.announceReveal(details, opts),
      FootyCatalog,
      moveFocusSafely,
      preserveFocusOnRemoval,
      FootyDropdown,
      formatPlayerBadge,
      reportCatalogError,
      FootyLives,
      FootyModal,
      FootyShortcuts,
      spawnWinConfetti,
      FootyWrongGuesses,
      buildBackInTimeLinks,
      initGameNote,
      showGuessError,
      shakeElement,
      share,
      shareWhatsApp,
      shareX,
      shareImage,
      renderScorecardPreview,
      shareOpenChallengeImage,
      buildShareText,
      buildShareUrl,
      buildEmojiGrid,
      formatFee,
      formatCompetition,
      formatMatchDate,
      formatSolveTime,
      createSolveTimer,
      confirm: confirmModal,
      showFeedback,
      openFeedback,
      submitFeedbackPayload,
      initContactForm,
      initReportBugForm,
      initSupportForms,
      startVarReview,
      createVarLifecycleController,
      getVarState: () => varState,
      resetVarState,
      trackOutreachReferralLanding,
      trackGuess: (params) => {
        clearHowToPlayCue('', 0, 1);
        if (!params?.isDuplicate && !isPassAndPlayActive()) {
          if (params?.isCorrect) playSfx('correct');
          else if (params?.isCorrect === false && !runtimeState.activeLivesController)
            playSfx('wrong');
        }
        return trackEvent('guess', params);
      },
      trackHint: _te('hint'),
      trackSkip: _te('skip'),
      trackGiveUp: _te('give_up'),
      trackExtraLife: _te('extra_life'),
      trackVarAppeal: _te('var_appeal'),
      trackVarDecision: _te('var_decision'),
      trackGameEnd: _te('game_end'),
      syncPuzzleOverrides,
      resolveOverrideSteps,
      resolveOverridePlayerId,
      upsertOverridePlayer,
      normalizeStr,
      canonicalizeCountry,
      CLUB_ALIASES,
      canonicalClub,
      stripClubAffixes,
      evidenceMentionsClub,
      isClubMatch,
      isNationalityMatch,
      isPlayerMatch,
      resolveBoardAwarePlayer,
      dedupePlayers,
      initPWAInstall,
      showIOSInstallSheet,
      renderPWABanner,
      triggerManualPWAInstall,
      getPWAInstallState,
      initHowToPlay,
      openHowToPlay,
      ONBOARDING_REGISTRY,
      resolveOnboardingGameId,
      shouldAutoOpenHowToPlay,
      autoInitHowToPlay,
      autoInitChallenge,
      initStatsModal,
      openStatsModal,
      closeStatsModal,
      computeGameStatsData,
      computeLobbyStatsData,
      initDisplaySettings,
      openSettingsModal,
      closeSettingsModal,
      syncPushPlayedToday,
      trackPushLanding,
      CHALLENGE_SCHEMA_VERSION,
      CHALLENGE_NAME_STORAGE_KEY,
      getChallengeModeMeta,
      formatChallengeStats,
      sanitizeChallengeName,
      getChallengeName,
      setChallengeName,
      encodeChallengePayload,
      decodeChallengePayload,
      compareChallengeResults,
      getActiveChallenge,
      syncChallengePuzzleNum,
      dismissChallengeBanner,
      renderInvalidChallengeBanner,
      renderChallengeBanner,
      initChallenge,
      normalizeOpenChallengeId,
      getOpenChallengeParticipantId,
      buildOpenChallengeUrl,
      rankOpenChallengeEntries,
      createOpenChallenge,
      fetchOpenChallenge,
      submitOpenChallengeEntry,
      hasSubmittedOpenChallenge,
      getOpenChallengeSyncState,
      retryPendingOpenChallengeSync,
      getOpenChallengeSyncCopy,
      getActiveOpenChallenge,
      renderOpenChallengeBanner,
      openOpenChallengeModal,
      closeOpenChallengeModal,
      initOpenChallenge,
      _challengeApi,
      _loadChallenge: () => Promise.resolve(_challengeApi),
      initGameSuggestions,
      buildDailyScorecardUrl,
      buildDailyScorecardText,
      copyScorecardText,
      shareDailyScorecard,
      resolveScorecardImageUrl,
      loadScorecardImageModule,
      shareDailyScorecardImage,
      renderOutcomeBadge,
      playSfx,
      syncOptedInDailyScores,
      replayPendingDailyLeaderboardSync,
      openDailyLeaderboardModal,
      closeDailyLeaderboardModal,
      renderPostGameLeaderboardCard,
    },
    null,
    () => bindGameStartListeners(),
    () => {
      const pendingLeague = isPendingLeagueLoad(getActiveGameMetadata().gameId);
      const hasActiveLeague = Boolean(global.FootyLeagueMode?.active);
      if (global.FootyLeagueMode) global.FootyLeagueMode.pendingLoad = pendingLeague;
      return !pendingLeague && !hasActiveLeague;
    },
    () => trackOutreachReferralLanding(),
    initFeedbackSystem,
    initSupportForms,
    () => initPWAInstall(true),
    (daily) => {
      initHowToPlay();
      autoInitHowToPlay();
      initStatsModal();
      mountOpenChallengeTrigger(daily, getActiveGameMetadata().gameId, openOpenChallengeModal);
      initDisplaySettings();
      FootyShortcuts.init();
      mountHeaderOverflowMenu();
      if (daily) {
        initChallenge();
        runtimeState.challengeInitPromise = Promise.resolve(initOpenChallenge())
          .then(() => {
            runtimeState.refreshModalChallengeCards?.(_challengeApi);
            return _challengeApi;
          })
          .catch(() => _challengeApi);
        autoInitSuggestions();
        initDailyRolloverBanner();
      }
    },
    Boolean(document.currentScript?.defer)
  );
}

initFootyUIRuntime(window);
