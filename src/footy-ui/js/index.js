/**
 * footy-ui.js — Playmaker Shared Component Library
 *
 * Loaded by every game BEFORE the game-specific script.
 * Exposes a global `FootyUI` object with factory methods for all
 * shared game components: autocomplete dropdown, lives, hints,
 * end-game modal, share, localStorage storage, and back-in-time.
 *
 * Modular source lives under `src/footy-ui/js/` and is bundled into
 * `games/footy-ui.js` (compatibility IIFE) and `games/footy-ui.min.js`
 * (code-split ESM entry + `games/chunks/*.js`) via `npm run build:runtime`.
 */

import {
  $id,
  _once,
  mountStatsTrigger as _mountStatsTrigger,
  mountSettingsTrigger as _mountSettingsTrigger,
  formatSolveTime,
  playSfx,
  isPendingLeagueLoad,
  buildEmojiGrid,
} from './core.js';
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
import { GAMES_REGISTRY } from './registry.js';
import { FootyCatalog } from './catalog.js';
import {
  FootyAnnouncer,
  FootyDialog,
  moveFocusSafely,
  preserveFocusOnRemoval,
  showGuessError,
} from './accessibility.js';
import { notifyLoadError } from './notifications.js';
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
import { FootyStorage } from './storage.js';
import {
  getActiveGameMetadata,
  isPassAndPlayActive,
  trackEvent,
  bindGameStartListeners,
} from './analytics.js';
import { initGameSuggestions } from './daily-progress.js';
import { initPwaBoot } from './pwa-prompt-buffer.js';
import { bootstrapFootyRuntime } from './runtime-bootstrap.js';
import {
  createAutoInitHowToPlay,
  createAutoInitChallenge,
  mountOpenChallengeTrigger,
} from './gameplay-boot.js';

if (import.meta.url) {
  runtimeState.entryScriptUrl = import.meta.url;
}

const ONBOARDING_REGISTRY = {};

// Cached dynamic imports grouped by on-demand feature
const _noop = () => {};
const _isOnline = () => globalThis.navigator?.onLine !== false;
const _runLazy = (load, fn) => load().then(fn, _noop);
const _openLazy = (load, fn) => load().then(fn, notifyLoadError);
const loadVar = _once(() => import('./var.js'));
const loadShare = _once(() => import('./share.js'));
const loadChallenge = _once(() =>
  import('./challenge.js').then((m) => ((window.FootyUI || {})._challengeApi = m))
);
const loadFeedback = _once(() => import('./feedback.js'));
const loadStats = _once(() => import('./stats.js'));
const loadOnboarding = _once(() =>
  import('./onboarding.js').then((mod) => {
    Object.assign(ONBOARDING_REGISTRY, mod?.ONBOARDING_REGISTRY);
    return mod;
  })
);
const loadSettings = _once(() => import('./settings.js'));
const loadPwa = _once(() => import('./pwa.js'));
const loadModal = _once(() => import('./modal.js'));
const loadLeaderboard = _once(() => import('./leaderboard.js'));

function FootyModal(cfg) {
  const safeCfg = cfg && typeof cfg === 'object' ? cfg : {};
  let impl = null;
  let seq = 0;

  this.resetTracking = () => impl?.resetTracking();

  const hideEl = () => {
    const el = $id(safeCfg.modalId || 'result-modal');
    if (el) {
      el.classList?.add('hidden');
      FootyDialog.close(el);
    }
  };

  this.hide = () => {
    seq++;
    return impl ? impl.hide() : hideEl();
  };

  this.show = (opts) => {
    const reqSeq = ++seq;
    return impl
      ? impl.show(opts)
      : loadModal().then(
          (mod) => {
            if (reqSeq === seq) return (impl ??= new mod.FootyModal(safeCfg, this)).show(opts);
          },
          (err) => {
            console.error?.('[FootyModal]', err);
            hideEl();
          }
        );
  };
}

function scheduleModalPrefetch() {
  if (runtimeState.modalPrefetchScheduled || !$id('result-modal')) return;
  runtimeState.modalPrefetchScheduled = true;
  const evs = ['pointerdown', 'keydown'];
  const onFirstInteract = () => {
    evs.forEach((ev) => document.removeEventListener(ev, onFirstInteract, true));
    playSfx();
    const run = () => _isOnline() && _runLazy(loadModal, _noop);
    window.requestIdleCallback?.(run, { timeout: 4000 }) ?? setTimeout(run, 1500);
  };
  evs.forEach((ev) =>
    document.addEventListener(ev, onFirstInteract, { capture: true, passive: true })
  );
}

const GAME_ID_SET = new Set(GAMES_REGISTRY.map((g) => g.id));

function resolveGameIdLight() {
  const id = getActiveGameMetadata()?.gameId;
  return GAME_ID_SET.has(id) ? id : '';
}

function shouldAutoOpenHowToPlayLight(id) {
  try {
    const ls = localStorage;
    if (!GAME_ID_SET.has(id) || ls.getItem(`footy_v2_${id}_htp_seen`)) return false;
    const keys = (o) => Object.keys(o || {}).length;
    const rec = (o) => o?.played > 0 || keys(o?.history);
    const getJ = (k) => JSON.parse(ls.getItem(k) || 'null');
    const st = new FootyStorage(id);
    return !(
      rec(st.getStats()) ||
      st.hasInProgressToday?.() ||
      keys(getJ(`footy_v2_${id}_inprogress_bit`)) ||
      (id === 'teammates' && rec(getJ(id)))
    );
  } catch (_) {
    return false;
  }
}

const autoInitHowToPlay = createAutoInitHowToPlay({
  resolveGameId: resolveGameIdLight,
  shouldAutoOpen: shouldAutoOpenHowToPlayLight,
  onAutoOpen: (m) => {
    if (m.dataset?.htp) m._faScheduleAutoOpen?.();
    else _runLazy(loadOnboarding, (o) => o.initHowToPlay());
  },
});

const autoInitChallenge = createAutoInitChallenge({
  onInit: () => {
    const initPromise = loadChallenge()
      .then((m) =>
        Promise.resolve(m.initChallenge())
          .then(() => m.initOpenChallenge())
          .then(() => {
            runtimeState.refreshModalChallengeCards?.(m);
            return m;
          })
      )
      .catch(() => null);
    runtimeState.challengeInitPromise = initPromise;
    return initPromise;
  },
});

const mountSettingsTrigger = () =>
  _mountSettingsTrigger((b) => _openLazy(loadSettings, (m) => m.openSettingsModal(b)));

const _te = (name) => (params) => trackEvent(name, params);

bootstrapFootyRuntime(
  window,
  {
    announceHint: FootyAnnouncer.announceHint,
    announceReveal: FootyAnnouncer.announceReveal,
    FootyCatalog,
    moveFocusSafely,
    preserveFocusOnRemoval,
    FootyDropdown,
    formatPlayerBadge,
    reportCatalogError,
    FootyLives,
    FootyModal,
    createSolveTimer,
    FootyWrongGuesses,
    buildBackInTimeLinks,
    initGameNote,
    showGuessError,
    shakeElement,
    buildEmojiGrid,
    formatFee,
    formatCompetition,
    formatMatchDate,
    formatSolveTime,
    confirm: (opts) => _openLazy(loadModal, (m) => m.confirmModal(opts)),
    createVarLifecycleController,
    getVarState: () => varState,
    resetVarState,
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
    ONBOARDING_REGISTRY,
    resolveOnboardingGameId: resolveGameIdLight,
    shouldAutoOpenHowToPlay: shouldAutoOpenHowToPlayLight,
    autoInitHowToPlay,
    autoInitChallenge,
    initDisplaySettings: mountSettingsTrigger,
    CHALLENGE_SCHEMA_VERSION: 2,
    CHALLENGE_NAME_STORAGE_KEY: 'fa_challenge_name',
    _loadChallenge: loadChallenge,
    initGameSuggestions,
    renderOutcomeBadge,
    playSfx,
  },
  [
    [
      loadShare,
      'share,shareWhatsApp,shareImage,shareOpenChallengeImage,buildShareText,buildShareUrl',
    ],
    [loadVar, 'showFeedback,startVarReview'],
    [
      loadFeedback,
      'openFeedback,submitFeedbackPayload,initContactForm,initReportBugForm,initSupportForms,trackOutreachReferralLanding',
    ],
    [loadOnboarding, 'initHowToPlay'],
    [
      loadStats,
      'initStatsModal,openStatsModal,closeStatsModal,computeGameStatsData,computeLobbyStatsData',
    ],
    [loadSettings, 'openSettingsModal,closeSettingsModal'],
    [loadPwa, 'initPWAInstall,showIOSInstallSheet,renderPWABanner'],
    [
      loadLeaderboard,
      'openDailyLeaderboardModal,closeDailyLeaderboardModal,renderPostGameLeaderboardCard,syncOptedInDailyScores',
    ],
    [
      loadChallenge,
      'getChallengeModeMeta,formatChallengeStats,sanitizeChallengeName,getChallengeName,setChallengeName,encodeChallengePayload,decodeChallengePayload,compareChallengeResults,getActiveChallenge,syncChallengePuzzleNum,dismissChallengeBanner,renderInvalidChallengeBanner,renderChallengeBanner,initChallenge,normalizeOpenChallengeId,getOpenChallengeParticipantId,buildOpenChallengeUrl,rankOpenChallengeEntries,createOpenChallenge,fetchOpenChallenge,submitOpenChallengeEntry,hasSubmittedOpenChallenge,getOpenChallengeSyncState,retryPendingOpenChallengeSync,getOpenChallengeSyncCopy,getActiveOpenChallenge,renderOpenChallengeBanner,openOpenChallengeModal,closeOpenChallengeModal,initOpenChallenge',
    ],
  ],
  () => {
    bindGameStartListeners();
    if (!runtimeState.delegatedTriggers) {
      runtimeState.delegatedTriggers = true;
      document.addEventListener?.('click', (e) => {
        const t = e?.target;
        const el = (t?.closest ? t : t?.parentNode)?.closest?.(
          '#fa-feedback-btn,[data-action="open-feedback"],#how-to-play-btn,#lobby-stats-btn,[data-action="open-lobby-stats"]'
        );
        if (!el) return;
        const id = el.id;
        if (id === 'how-to-play-btn') return _openLazy(loadOnboarding, (m) => m.openHowToPlay(el));
        if (id !== 'fa-feedback-btn') e.preventDefault?.();
        _openLazy(
          id === 'lobby-stats-btn' || el.getAttribute?.('data-action') === 'open-lobby-stats'
            ? loadStats
            : loadFeedback,
          (m) => (m.openStatsModal ? m.openStatsModal('lobby', el) : m.openFeedback(el))
        );
      });
    }
  },
  () => {
    const pendingLeague = isPendingLeagueLoad(getActiveGameMetadata().gameId);
    const lm = window.FootyLeagueMode;
    if (lm) lm.pendingLoad = pendingLeague;
    return !pendingLeague && !lm?.active;
  },
  () => _runLazy(loadFeedback, (m) => m.trackOutreachReferralLanding()),
  null,
  () =>
    loadFeedback()
      .then((m) => m.initSupportForms())
      .catch(_noop),
  () => initPwaBoot(loadPwa),
  (daily) => {
    const gameId = resolveGameIdLight();
    autoInitHowToPlay();
    const statsGameId = getActiveGameMetadata()?.gameId === 'lobby' ? 'lobby' : gameId;
    if (statsGameId) {
      _mountStatsTrigger(statsGameId, (b) =>
        _openLazy(loadStats, (m) => m.openStatsModal(statsGameId, b))
      );
    }
    mountOpenChallengeTrigger(daily, gameId, (opts) =>
      _openLazy(loadChallenge, (m) => m.openOpenChallengeModal(opts))
    );
    mountSettingsTrigger();
    if (_isOnline()) {
      import('./header-overflow.js').then((m) => m._mo(), _noop);
    }
    scheduleModalPrefetch();
    if (daily) {
      autoInitChallenge();
      initGameSuggestions();
    }
  },
  true
);
