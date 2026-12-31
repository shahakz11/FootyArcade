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
  bootLazyModules,
  mountStatsTrigger as _mountStatsTrigger,
  mountSettingsTrigger as _mountSettingsTrigger,
  formatSolveTime,
  isPendingLeagueLoad,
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
  resolveBoardAwarePlayer,
  dedupePlayers,
} from './normalization.js';
import { GAMES_REGISTRY } from './registry.js';
import { FootyCatalog } from './catalog.js';
import { FootyAnnouncer, showGuessError } from './accessibility.js';
import { moveFocusSafely, preserveFocusOnRemoval } from './focus-handoff.js';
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
  playSfx,
  buildEmojiGrid,
} from './lives.js';
import { FootyStorage } from './storage.js';
import './streak-core.js';
import {
  bootstrapFootyRuntime,
  getActiveGameMetadata,
  isPassAndPlayActive,
  trackEvent,
} from './analytics.js';
import {
  FootyDailyProgress,
  loadDailyProgressUi as _importDailyProgressUi,
} from './daily-progress.js';
import { initPwaBoot } from './pwa-prompt-buffer.js';
import {
  CUSTOM_PUZZLE_SCHEMA_VERSION,
  CUSTOM_PUZZLE_MAX_ENCODED_LEN,
  CUSTOM_PUZZLE_MODES,
  sanitizeCustomText,
  encodeCustomPuzzlePayload,
  decodeCustomPuzzlePayload,
  hydrateCustomPuzzleData,
  readCustomPuzzleHash,
  buildCustomPuzzleUrl,
} from './custom-puzzle-codec.js';
import {
  bindGameStartListeners,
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
const _loadShellI18n = _once(() => import('./shell-i18n.js'));
const _ensureI18n = () => _loadShellI18n().then((m) => m.ensureShellI18n(), _noop);
const _withI18n = (p) => {
  const i = _isOnline() && _ensureI18n();
  return p.then((m) => (i || _ensureI18n()).then(() => m));
};
const _runLazy = (load, fn) => load().then(fn, _noop);
const _openLazy = (load, fn) => load().then(fn, notifyLoadError);
const loadChallenge = _once(() =>
  _withI18n(import('./challenge.js')).then((m) => ((window.FootyUI || {})._challengeApi = m))
);
const loadFeedback = _once(() => _withI18n(import('./feedback.js')));
const loadStats = _once(() => _withI18n(import('./stats.js')));
const loadOnboarding = _once(() =>
  import('./onboarding.js').then(
    (mod) => (Object.assign(ONBOARDING_REGISTRY, mod?.ONBOARDING_REGISTRY), mod)
  )
);
const loadSettings = _once(() => _withI18n(import('./settings.js')));
const loadPwa = _once(() => import('./pwa.js'));
const loadModal = _once(() => _withI18n(import('./modal.js')));
const loadShare = _once(() => _withI18n(import('./share.js')));
let preloadShare = () => (_isOnline() ? loadShare().catch(_noop) : Promise.resolve());
const loadHeaderOverflow = _once(() => import('./header-overflow.js'));
const loadDelegatedAnalytics = _once(() => import('./delegated-analytics.js'));
const loadDailyProgressUi = () =>
  _isOnline()
    ? _importDailyProgressUi()
    : Promise.resolve({ initGameSuggestions: _noop, initDailyRolloverBanner: _noop });
runtimeState._loadDialog = _once(() => import('./dialog.js'));
runtimeState._loadConsentUi = _once(() => import('./consent-ui.js'));
(runtimeState._st = runtimeState._st || {}).l = loadModal;

function FootyModal(cfg) {
  const c = cfg || {};
  let impl,
    seq = 0,
    preTracked = false;
  const hideEl = () => {
    const el = $id(c.modalId || 'result-modal');
    if (el) {
      el.classList?.add('hidden');
      window.FootyUI?.FootyDialog?.close?.(el);
    }
  };
  this.resetTracking = () => ((preTracked = false), impl?.resetTracking());
  this.hide = () => (seq++, impl ? impl.hide() : hideEl());
  this.show = (o) => {
    const q = ++seq;
    preloadShare();
    if (impl) return impl.show(o);
    if (runtimeState.forceGameEndBeacon && o && !o.isRestore && !preTracked) {
      preTracked = true;
      trackEvent('game_end', {
        won: o.won,
        outcome: o.outcome || (o.won ? 'win' : o.isPartial ? 'partial' : 'loss'),
        outcome_reason: o.outcomeReason || undefined,
        score: o.score,
        maxScore: o.maxScore,
        lives: o.lives,
        streak: o.streak,
        solve_time_sec: o.solveTimeSec ?? this._solveTimer?.getFinalSec?.(),
        extraDetails: o.title,
        useBeacon: true,
      });
      o = { ...o, _alreadyTrackedGameEnd: true };
    }
    return loadModal().then(
      (m) => (q === seq ? (impl ??= new m.FootyModal(c, this)).show(o) : void 0),
      (e) => (console.error?.(e), hideEl())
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
    const run = () => _isOnline() && loadModal().catch(_noop);
    window.requestIdleCallback?.(run, { timeout: 4000 }) ?? setTimeout(run, 1500);
  };
  evs.forEach((ev) =>
    document.addEventListener(ev, onFirstInteract, { capture: true, passive: true })
  );
}

const GAME_ID_SET = new Set(GAMES_REGISTRY.map((g) => g.id));

const resolveGameIdLight = (id = getActiveGameMetadata()?.gameId) =>
  GAME_ID_SET.has(id) ? id : '';

function shouldAutoOpenHowToPlayLight(id) {
  try {
    const ls = localStorage;
    const pre = `footy_v2_${id}_`;
    if (!GAME_ID_SET.has(id) || ls.getItem(`${pre}htp_seen`)) return false;
    const keys = (o) => Object.keys(o || {}).length;
    const rec = (o) => o?.played > 0 || keys(o?.history);
    const getJ = (k) => JSON.parse(ls.getItem(k) || 0);
    const st = new FootyStorage(id);
    return !(
      rec(st.getStats()) ||
      st.hasInProgressToday?.() ||
      keys(getJ(`${pre}inprogress_bit`)) ||
      (id === 'teammates' && rec(getJ(id)))
    );
  } catch (_) {
    return false;
  }
}

const autoInitHowToPlay = createAutoInitHowToPlay(
  resolveGameIdLight,
  shouldAutoOpenHowToPlayLight,
  (m) =>
    m.dataset?.htp ? m._faScheduleAutoOpen?.() : _runLazy(loadOnboarding, (o) => o.initHowToPlay())
);

const autoInitChallenge = createAutoInitChallenge(
  () =>
    (runtimeState.challengeInitPromise = loadChallenge()
      .then(async (m) => {
        await m.initChallenge();
        await m.initOpenChallenge();
        runtimeState.refreshModalChallengeCards?.(m);
        return m;
      })
      .catch(() => null))
);

const _openWithOverride =
  (load, fn) =>
  (b, s = b?._faEntrySourceOverride) =>
    _openLazy(load, (m) => fn(m, b, s && { entrySource: s }));
const mountSettingsTrigger = () =>
  _mountSettingsTrigger(_openWithOverride(loadSettings, (m, b, o) => m.openSettingsModal(b, o)));

const _te = (name) => (params) => trackEvent(name, params);

bootstrapFootyRuntime(
  window,
  {
    FootyStorage,
    FootyDailyProgress,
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
    trackGuess: (p) => {
      const ok = p?.isCorrect;
      if (!p?.isDuplicate && !isPassAndPlayActive()) {
        if (ok) playSfx('correct');
        else if (ok === false && !runtimeState.activeLivesController) playSfx('wrong');
      }
      return trackEvent('guess', p);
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
    ONBOARDING_REGISTRY,
    resolveOnboardingGameId: resolveGameIdLight,
    shouldAutoOpenHowToPlay: shouldAutoOpenHowToPlayLight,
    autoInitHowToPlay,
    autoInitChallenge,
    initDisplaySettings: mountSettingsTrigger,
    CHALLENGE_SCHEMA_VERSION: 2,
    CHALLENGE_NAME_STORAGE_KEY: 'fa_challenge_name',
    CUSTOM_PUZZLE_SCHEMA_VERSION,
    CUSTOM_PUZZLE_MAX_ENCODED_LEN,
    CUSTOM_PUZZLE_MODES,
    sanitizeCustomText,
    encodeCustomPuzzlePayload,
    decodeCustomPuzzlePayload,
    hydrateCustomPuzzleData,
    readCustomPuzzleHash,
    buildCustomPuzzleUrl,
    _loadChallenge: loadChallenge,
    renderOutcomeBadge,
    playSfx,
  },
  [
    [loadDailyProgressUi, 'initGameSuggestions'],
    [
      _once(() => _withI18n(import('./daily-scorecard-share.js'))),
      'buildDailyScorecardUrl,buildDailyScorecardText,copyScorecardText,shareDailyScorecard,resolveScorecardImageUrl,loadScorecardImageModule,shareDailyScorecardImage',
    ],
    [
      loadShare,
      'share,shareWhatsApp,shareX,shareImage,renderScorecardPreview,shareOpenChallengeImage,buildShareText,buildShareUrl',
      (preload) => {
        preloadShare = () => (_isOnline() ? preload().catch(_noop) : Promise.resolve());
        runtimeState._preloadShare = preloadShare;
      },
    ],
    [_once(() => import('./var.js')), 'showFeedback,startVarReview'],
    [
      loadFeedback,
      'openFeedback,submitFeedbackPayload,initContactForm,initReportBugForm,initSupportForms,trackOutreachReferralLanding',
    ],
    [loadOnboarding, 'initHowToPlay,openHowToPlay'],
    [
      loadStats,
      'initStatsModal,openStatsModal,closeStatsModal,computeGameStatsData,computeLobbyStatsData',
    ],
    [loadSettings, 'openSettingsModal,closeSettingsModal,syncPushPlayedToday,trackPushLanding'],
    [loadModal, 'spawnWinConfetti'],
    [
      loadPwa,
      'initPWAInstall,showIOSInstallSheet,renderPWABanner,triggerManualPWAInstall,getPWAInstallState',
    ],
    [
      _once(() => _withI18n(import('./leaderboard.js'))),
      'openDailyLeaderboardModal,closeDailyLeaderboardModal,renderPostGameLeaderboardCard,syncOptedInDailyScores,replayPendingDailyLeaderboardSync',
    ],
    [
      loadChallenge,
      'getChallengeModeMeta,formatChallengeStats,sanitizeChallengeName,getChallengeName,setChallengeName,encodeChallengePayload,decodeChallengePayload,compareChallengeResults,getActiveChallenge,syncChallengePuzzleNum,dismissChallengeBanner,renderInvalidChallengeBanner,renderChallengeBanner,initChallenge,normalizeOpenChallengeId,getOpenChallengeParticipantId,buildOpenChallengeUrl,rankOpenChallengeEntries,createOpenChallenge,fetchOpenChallenge,submitOpenChallengeEntry,hasSubmittedOpenChallenge,getOpenChallengeSyncState,retryPendingOpenChallengeSync,getOpenChallengeSyncCopy,getActiveOpenChallenge,renderOpenChallengeBanner,openOpenChallengeModal,closeOpenChallengeModal,initOpenChallenge',
    ],
  ],
  () => {
    bindGameStartListeners();
    if (runtimeState.delegatedTriggers) return;
    runtimeState.delegatedTriggers = true;
    document.addEventListener?.('click', (e) => {
      const t = e?.target;
      const el = (t?.closest ? t : t?.parentNode)?.closest?.(
        '#fa-feedback-btn,[data-action="open-feedback"],#how-to-play-btn,#lobby-stats-btn,[data-action="open-lobby-stats"],[data-action="open-trophy-shelf"]'
      );
      if (!el) return;
      const id = el.id;
      const action = el.getAttribute?.('data-action');
      if (id === 'how-to-play-btn')
        return _openLazy(loadOnboarding, (m) => m.openHowToPlay(el, 'header_btn'));
      if (id !== 'fa-feedback-btn') e.preventDefault?.();
      const isTrophy = action === 'open-trophy-shelf';
      const isLobbyBtn = id === 'lobby-stats-btn';
      const isLobbyStats = isLobbyBtn || action === 'open-lobby-stats' || isTrophy;
      _openWithOverride(isLobbyStats ? loadStats : loadFeedback, (m, b, o) => {
        if (!m.openStatsModal) return m.openFeedback(b, o);
        const ds = b.dataset;
        const view = isTrophy ? 'trophies' : ds?.view;
        return m.openStatsModal('lobby', b, {
          ...ds,
          ...(view && { view }),
          entrySource:
            ds?.entrySource ||
            b.getAttribute?.('data-entry-source') ||
            (isTrophy
              ? 'trophy_shelf_trigger'
              : isLobbyBtn
                ? 'lobby_stats_btn'
                : 'lobby_stats_trigger'),
          ...o,
        });
      })(el);
    });
  },
  () => {
    const p = isPendingLeagueLoad(getActiveGameMetadata().gameId);
    const lm = window.FootyLeagueMode;
    if (lm) lm.pendingLoad = p;
    return !p && !lm?.active;
  },
  () => _runLazy(loadFeedback, (m) => m.trackOutreachReferralLanding()),
  null,
  () =>
    loadFeedback()
      .then((m) => m.initSupportForms())
      .catch(_noop),
  () => initPwaBoot(loadPwa),
  (daily) => {
    const rawId = getActiveGameMetadata()?.gameId;
    const gameId = resolveGameIdLight(rawId);
    autoInitHowToPlay();
    const statsGameId = rawId === 'lobby' ? rawId : gameId;
    if (statsGameId) {
      _mountStatsTrigger(
        statsGameId,
        _openWithOverride(loadStats, (m, b, o) => m.openStatsModal(statsGameId, b, o))
      );
    }
    mountOpenChallengeTrigger(daily, gameId, (opts) =>
      _openLazy(loadChallenge, (m) => m.openOpenChallengeModal(opts))
    );
    mountSettingsTrigger();
    bootLazyModules([
      [loadHeaderOverflow, (m) => m._mo()],
      [loadDelegatedAnalytics, (m) => m.initDelegatedAnalyticsTracking()],
      ...(daily
        ? [[loadDailyProgressUi, (m) => (m.initGameSuggestions?.(), m.initDailyRolloverBanner?.())]]
        : []),
    ]);
    scheduleModalPrefetch();
    if (daily) autoInitChallenge();
  },
  true
);
