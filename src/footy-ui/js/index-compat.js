// Compatibility IIFE entrypoint for games/footy-ui.js.
// Concatenated after all synchronous modules in FOOTY_UI_JS_MODULES by scripts/build_runtime.js.

import {
  $id,
  isSpanishLocale,
  _tKey,
  createHeaderIconBtn,
  ICON_EMOJI_EVENTS,
  formatSolveTime,
  playSfx,
  isPendingLeagueLoad,
  buildEmojiGrid,
} from './core.js';
import { mountHeaderOverflowMenu } from './header-overflow.js';
import { varState, resetVarState } from './state.js';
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
import { FootyCatalog } from './catalog.js';
import {
  FootyAnnouncer,
  moveFocusSafely,
  preserveFocusOnRemoval,
  showGuessError,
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
} from './lives.js';
import {
  getActiveGameMetadata,
  isPassAndPlayActive,
  trackEvent,
  bindGameStartListeners,
} from './analytics.js';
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
import {
  ONBOARDING_REGISTRY,
  resolveOnboardingGameId,
  shouldAutoOpenHowToPlay,
  initHowToPlay,
} from './onboarding.js';
import { initGameSuggestions, autoInitSuggestions } from './daily-progress.js';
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
  syncOptedInDailyScores,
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
  closeOpenChallengeModal,
  openOpenChallengeModal,
  initOpenChallenge,
} from './challenge.js';
import {
  buildShareUrl,
  buildShareText,
  share,
  shareWhatsApp,
  shareImage,
  shareOpenChallengeImage,
} from './share.js';
import { showFeedback, startVarReview } from './var.js';
import { FootyModal, confirmModal } from './modal.js';
import { bootstrapFootyRuntime } from './runtime-bootstrap.js';

function initFootyUIRuntime(global) {
  const _te = (name) => (params) => trackEvent(name, params);
  function hasSignal(searchRe, hashRe, prefixRe) {
    try {
      const { hash = '', search = '' } = global.location || {};
      if (searchRe.test(search) || hashRe.test(hash)) return true;
      const ss = global.sessionStorage;
      if (ss) {
        if (typeof ss.length === 'number' && typeof ss.key === 'function') {
          for (let i = 0; i < ss.length; i++) {
            if (prefixRe.test(ss.key(i) || '')) return true;
          }
        } else if (
          (prefixRe.test('fa_challenge_') && getActiveChallenge()) ||
          (prefixRe.test('fa_oc_scope_') && getActiveOpenChallenge())
        ) {
          return true;
        }
      }
    } catch (_) {}
    return false;
  }
  function autoInitHowToPlay() {
    const gameId = resolveOnboardingGameId();
    const htpModal = $id('how-to-play-modal');
    if (
      htpModal &&
      !hasSignal(
        /[?&](?:oc=|mode=(?:open-challenge|pass-and-play(?:&|$)))/,
        /[#&]oc=/,
        /^fa_oc_scope_/
      ) &&
      shouldAutoOpenHowToPlay(gameId)
    ) {
      global.FootyUI?.initHowToPlay?.();
    }
  }
  function autoInitChallenge() {
    if (
      hasSignal(
        /[?&](?:oc=|c=|mode=open-challenge)/,
        /[#&](?:oc|c)=/,
        /^fa_(?:oc_scope|challenge)_/
      )
    ) {
      global.FootyUI?.initChallenge?.();
      global.FootyUI?.initOpenChallenge?.();
    }
  }
  const _challengeApi = {
    getChallengeModeMeta,
    formatChallengeStats,
    getActiveChallenge,
    compareChallengeResults,
    getChallengeName,
    setChallengeName,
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
    openOpenChallengeModal,
    closeOpenChallengeModal,
    initOpenChallenge,
  };

  bootstrapFootyRuntime(
    global,
    {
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
      FootyWrongGuesses,
      buildBackInTimeLinks,
      initGameNote,
      showGuessError,
      shakeElement,
      share,
      shareWhatsApp,
      shareImage,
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
        if (params?.isCorrect && !params?.isDuplicate && !isPassAndPlayActive()) playSfx('correct');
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
      dedupePlayers,
      initPWAInstall,
      showIOSInstallSheet,
      renderPWABanner,
      initHowToPlay,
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
      renderOutcomeBadge,
      playSfx,
      syncOptedInDailyScores,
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
      initStatsModal();
      if (typeof document !== 'undefined') {
        const ocGameId = getActiveGameMetadata().gameId;
        if (ocGameId && ocGameId !== 'lobby') {
          const ocIsEs = isSpanishLocale();
          const ocLabel = _tKey('oc_title', ocIsEs ? 'Reto Abierto' : 'Open Challenge');
          const ocOnClick = (b) => {
            const src = b.id === 'fa-open-challenge-btn' ? 'header_btn' : 'lobby_btn';
            return openOpenChallengeModal({
              triggerEl: b,
              shareSurface: src,
              entrySource: src,
            });
          };
          for (const [anchor, id, cls, aria] of [
            [
              document.querySelector?.('header') && $id('how-to-play-btn'),
              'fa-open-challenge-btn',
              'fa-header-oc-btn',
              _tKey('oc_btn_aria', ocLabel),
            ],
            [daily && ($id('pnp-trigger-btn') || $id('give-up-btn')), 'fa-oc-lobby-btn'],
          ]) {
            if (!anchor?.parentNode || $id(id)) continue;
            const b = createHeaderIconBtn(
              id,
              cls || id,
              aria || ocLabel,
              ocLabel,
              ICON_EMOJI_EVENTS,
              ocOnClick
            );
            if (!cls) {
              b.className = 'fa-filter-chip ' + id;
              b.innerHTML += '<span>' + ocLabel + '</span>';
            }
            anchor.parentNode.insertBefore(b, anchor.nextSibling || null);
          }
        }
      }
      initDisplaySettings();
      mountHeaderOverflowMenu();
      if (daily) {
        initOpenChallenge();
        initChallenge();
        autoInitSuggestions();
      }
    },
    Boolean(document.currentScript?.defer)
  );
}

initFootyUIRuntime(window);
