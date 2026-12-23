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
  enforceCanonicalDomain,
  isSpanishLocale,
  _tKey,
  createHeaderIconBtn,
  ICON_EMOJI_EVENTS,
  mountStatsTrigger as _mountStatsTrigger,
  mountSettingsTrigger as _mountSettingsTrigger,
  mountFeedbackTrigger,
  initAccentColor,
  todayStr,
  formatSolveTime,
  prefersReducedMotion,
  scrollToElement,
  DISPLAY_PREFS_STORAGE_KEY,
  getDisplayMode,
  getDisplayPrefs,
  setDisplayPrefs,
  applyDisplayPrefs,
  playSfx,
  registerServiceWorker,
  isPendingLeagueLoad,
  buildEmojiGrid,
  remapEmojiGrid,
} from './core.js';
import { runtimeState, varState } from './state.js';
import {
  normalizeStr,
  CLUB_ALIASES,
  canonicalClub,
  stripClubAffixes,
  evidenceMentionsClub,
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
import { toast, notifyLoadError, _runLazy, _bindLazy } from './notifications.js';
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
import { FootyConsent, initAnalyticsAndConsent } from './consent.js';
import {
  getUrlSource,
  getVisitorId,
  getSessionId,
  getActiveGameMetadata,
  replayOfflineTelemetryQueue,
  flushAnalyticsBatch,
  trackEvent,
  bindGameStartListeners,
  initDelegatedAnalyticsTracking,
  initLanguageSwitcher,
} from './analytics.js';
import { FootyDailyProgress, initGameSuggestions, autoInitSuggestions } from './daily-progress.js';

if (import.meta.url) {
  runtimeState.entryScriptUrl = import.meta.url;
}

const CHALLENGE_SCHEMA_VERSION = 1;
const CHALLENGE_NAME_STORAGE_KEY = 'fa_challenge_name';
const ONBOARDING_REGISTRY = {};

// Cached dynamic imports grouped by on-demand feature
const loadChallenge = _once(() =>
  import('./challenge.js').then((mod) => {
    if (typeof window !== 'undefined' && window.FootyUI) window.FootyUI._challengeApi = mod;
    return mod;
  })
);
const loadFeedback = _once(() => import('./feedback.js'));
const loadStats = _once(() => import('./stats.js'));
const loadOnboarding = _once(() =>
  import('./onboarding.js').then((mod) => {
    if (mod?.ONBOARDING_REGISTRY) Object.assign(ONBOARDING_REGISTRY, mod.ONBOARDING_REGISTRY);
    return mod;
  })
);
const loadSettings = _once(() => import('./settings.js'));
const loadPwa = _once(() => import('./pwa.js'));
const loadModal = _once(() => import('./modal.js'));

function FootyModal(cfg) {
  const safeCfg = cfg && typeof cfg === 'object' ? cfg : {};
  const facade = this;
  let impl = null;
  let seq = 0;

  this.resetTracking = () => {
    if (impl) impl.resetTracking();
  };

  const hideEl = () => {
    const modalEl = $id(safeCfg.modalId || 'result-modal');
    modalEl?.classList?.add('hidden');
    if (modalEl) FootyDialog.close(modalEl);
  };

  this.hide = () => {
    seq += 1;
    if (impl) return impl.hide();
    hideEl();
  };

  this.show = (opts) => {
    const reqSeq = ++seq;
    if (impl) return impl.show(opts);
    return loadModal()
      .then((mod) => {
        if (reqSeq !== seq) return;
        impl ??= new mod.FootyModal(safeCfg, facade);
        return impl.show(opts);
      })
      .catch((err) => {
        console?.error?.('[FootyModal]', err);
        hideEl();
      });
  };
}

function scheduleModalPrefetch() {
  if (
    typeof document === 'undefined' ||
    typeof window === 'undefined' ||
    runtimeState.modalPrefetchScheduled ||
    !$id('result-modal')
  ) {
    return;
  }
  runtimeState.modalPrefetchScheduled = true;
  const evs = ['pointerdown', 'keydown'];
  const onFirstInteract = () => {
    evs.forEach((ev) => document.removeEventListener(ev, onFirstInteract, true));
    playSfx();
    const run = () => _runLazy(loadModal, undefined, 1);
    window.requestIdleCallback
      ? window.requestIdleCallback(run, { timeout: 4000 })
      : setTimeout(run, 1500);
  };
  evs.forEach((ev) =>
    document.addEventListener(ev, onFirstInteract, { capture: true, passive: true })
  );
}

const GAME_ID_SET = new Set(GAMES_REGISTRY.map((g) => g.id));

function resolveGameIdLight() {
  const id = getActiveGameMetadata()?.gameId;
  return id && GAME_ID_SET.has(id) ? id : '';
}

function shouldAutoOpenHowToPlayLight(id) {
  try {
    if (!id || !GAME_ID_SET.has(id) || localStorage.getItem(`footy_v2_${id}_htp_seen`)) {
      return false;
    }
    const rec = (o) => o?.played > 0 || Object.keys(o?.history || {}).length > 0;
    const getJ = (k) => JSON.parse(localStorage.getItem(k) || 'null');
    const st = new FootyStorage(id);
    return !(
      rec(st.getStats()) ||
      st.hasInProgressToday?.() ||
      Object.keys(getJ(`footy_v2_${id}_inprogress_bit`) || {}).length ||
      (id === 'teammates' && rec(getJ(id)))
    );
  } catch (_) {
    return false;
  }
}

function hasSignal(searchRe, hashRe, prefix) {
  try {
    const { hash = '', search = '' } = (typeof window !== 'undefined' && window.location) || {};
    if (searchRe.test(search) || hashRe.test(hash)) return true;
    for (let i = 0; typeof sessionStorage !== 'undefined' && i < sessionStorage.length; i++) {
      if (String(sessionStorage.key(i) || '').startsWith(prefix)) return true;
    }
  } catch (_) {}
  return false;
}

const hasPendingOpenChallengeSignal = () => hasSignal(/[?&]oc=/, /[#&]oc=/, 'fa_oc_scope_');

const hasPendingChallengeSignal = () =>
  hasPendingOpenChallengeSignal() || hasSignal(/[?#&]c=/, /[#&]c=/, 'fa_challenge_');

function mountOpenChallengeTrigger() {
  if (typeof document === 'undefined' || !resolveGameIdLight()) return;
  const htpBtn = $id('how-to-play-btn');
  if (!document.querySelector?.('header') || !htpBtn?.parentNode || $id('fa-open-challenge-btn')) {
    return;
  }

  const ocBtn = createHeaderIconBtn(
    'fa-open-challenge-btn',
    'fa-header-oc-btn',
    _tKey('oc_btn_aria', isSpanishLocale() ? 'Reto Abierto' : 'Open Challenge'),
    _tKey('oc_title', isSpanishLocale() ? 'Reto Abierto' : 'Open Challenge'),
    ICON_EMOJI_EVENTS,
    (b) => _runLazy(loadChallenge, (m) => m.openOpenChallengeModal({ triggerEl: b }))
  );
  htpBtn.parentNode.insertBefore(ocBtn, htpBtn.nextSibling || null);
}

const mountSettingsTrigger = () =>
  _mountSettingsTrigger((b) => _runLazy(loadSettings, (m) => m.openSettingsModal(b)));

const resolveStatsGameIdLight = () =>
  getActiveGameMetadata()?.gameId === 'lobby' ? 'lobby' : resolveGameIdLight();

function mountStatsTrigger() {
  const gameId = resolveStatsGameIdLight();
  if (gameId) {
    _mountStatsTrigger(gameId, (b) => _runLazy(loadStats, (m) => m.openStatsModal(gameId, b)));
  }
}

function initFootyUIRuntime(global) {
  if (enforceCanonicalDomain()) {
    return;
  }

  bindGameStartListeners();
  if (!runtimeState.delegatedTriggers && typeof document !== 'undefined') {
    runtimeState.delegatedTriggers = true;
    document.addEventListener?.('click', (e) => {
      const t = e?.target;
      const el = (t?.closest ? t : t?.parentNode)?.closest?.(
        '#fa-feedback-btn,[data-action="open-feedback"],#how-to-play-btn,#lobby-stats-btn,[data-action="open-lobby-stats"]'
      );
      if (!el) return;
      if (el.id === 'how-to-play-btn') {
        _runLazy(loadOnboarding, (m) => m.openHowToPlay(el));
      } else if (
        el.id === 'lobby-stats-btn' ||
        el.getAttribute?.('data-action') === 'open-lobby-stats'
      ) {
        e.preventDefault?.();
        _runLazy(loadStats, (m) => m.openStatsModal('lobby', el));
      } else {
        if (el.id !== 'fa-feedback-btn') e.preventDefault?.();
        _runLazy(loadFeedback, (m) => m.openFeedback(el));
      }
    });
  }

  const _te = (name) => (params) => trackEvent(name, params);

  // ────────────────────────────────────────────────────────
  // Public API
  // ────────────────────────────────────────────────────────
  global.FootyUI = Object.assign(global.FootyUI || {}, {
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
    createSolveTimer,
    FootyWrongGuesses,
    buildBackInTimeLinks,
    initAccentColor,
    initGameNote,
    isSpanishLocale,
    showGuessError,
    shakeElement,
    getUrlSource,
    getDisplayMode,
    replayOfflineTelemetryQueue,
    buildEmojiGrid,
    remapEmojiGrid,
    formatFee,
    formatCompetition,
    formatMatchDate,
    todayStr,
    formatSolveTime,
    toast,
    notifyLoadError,
    confirm: (opts) => _runLazy(loadModal, (m) => m.confirmModal(opts)),
    getActiveGameMetadata,
    createVarLifecycleController,
    getVarState: () => varState,
    flushAnalyticsBatch,
    trackEvent,
    trackGuess: (params) => {
      if (params?.isCorrect && !params?.isDuplicate) playSfx('correct');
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
    getVisitorId,
    getSessionId,
    normalizeStr,
    CLUB_ALIASES,
    canonicalClub,
    stripClubAffixes,
    evidenceMentionsClub,
    isClubMatch,
    isPlayerMatch,
    dedupePlayers,
    initLanguageSwitcher,
    ONBOARDING_REGISTRY,
    resolveOnboardingGameId: resolveGameIdLight,
    shouldAutoOpenHowToPlay: shouldAutoOpenHowToPlayLight,
    DISPLAY_PREFS_STORAGE_KEY,
    getDisplayPrefs,
    setDisplayPrefs,
    applyDisplayPrefs,
    initDisplaySettings: mountSettingsTrigger,
    CHALLENGE_SCHEMA_VERSION,
    CHALLENGE_NAME_STORAGE_KEY,
    _loadChallenge: loadChallenge,
    initGameSuggestions,
    GAMES_REGISTRY,
    FootyDailyProgress,
    isNewGame,
    getGamePuzzleNum,
    prefersReducedMotion,
    scrollToElement,
    renderOutcomeBadge,
    playSfx,
    FootyConsent,
  });

  _bindLazy(global.FootyUI, [
    [
      _once(() => import('./share.js')),
      'share,shareWhatsApp,shareImage,buildShareText,buildShareUrl',
    ],
    [_once(() => import('./var.js')), 'showFeedback,startVarReview'],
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
      loadChallenge,
      'getChallengeModeMeta,formatChallengeStats,sanitizeChallengeName,getChallengeName,setChallengeName,encodeChallengePayload,decodeChallengePayload,compareChallengeResults,getActiveChallenge,syncChallengePuzzleNum,dismissChallengeBanner,renderInvalidChallengeBanner,renderChallengeBanner,initChallenge,normalizeOpenChallengeId,getOpenChallengeParticipantId,buildOpenChallengeUrl,rankOpenChallengeEntries,createOpenChallenge,fetchOpenChallenge,submitOpenChallengeEntry,getActiveOpenChallenge,renderOpenChallengeBanner,openOpenChallengeModal,closeOpenChallengeModal,initOpenChallenge',
    ],
  ]);

  global.FootyConsent = FootyConsent;

  // DOM Ready Auto-initializations
  const _bootFootyUI = () => {
    FootyAnnouncer.init();
    const pendingLeague = isPendingLeagueLoad(getActiveGameMetadata().gameId);
    const hasActiveLeague = Boolean(global.FootyLeagueMode?.active);
    if (global.FootyLeagueMode) global.FootyLeagueMode.pendingLoad = pendingLeague;
    initAnalyticsAndConsent();
    if (
      !FootyConsent.getConsent() &&
      /utm_medium=outreach_email/i.test(global.location?.search || '')
    ) {
      _runLazy(loadFeedback, (m) => m.trackOutreachReferralLanding(), 1);
    }
    if (!pendingLeague && !hasActiveLeague) trackEvent('page_view');
    mountFeedbackTrigger();
    if ($id('contact-form') || $id('report-bug-form')) {
      _runLazy(loadFeedback, (m) => m.initSupportForms(), 1);
    }
    registerServiceWorker();
    _runLazy(loadPwa, (m) => m.initPWAInstall(true), 1);
    initLanguageSwitcher();
    initDelegatedAnalyticsTracking();
    const htpModal = $id('how-to-play-modal');
    if (
      htpModal &&
      !htpModal.dataset?.htp &&
      !hasPendingOpenChallengeSignal() &&
      shouldAutoOpenHowToPlayLight(resolveGameIdLight())
    ) {
      _runLazy(loadOnboarding, (m) => m.initHowToPlay(), 1);
    }
    mountStatsTrigger();
    mountOpenChallengeTrigger();
    mountSettingsTrigger();
    scheduleModalPrefetch();
    if (!pendingLeague && !hasActiveLeague) {
      if (hasPendingChallengeSignal()) {
        _runLazy(loadChallenge, (m) => (m.initChallenge(), m.initOpenChallenge()), 1);
      }
      autoInitSuggestions();
    }
  };
  if (document.readyState === 'loading' || document.readyState === 'interactive') {
    document.addEventListener('DOMContentLoaded', _bootFootyUI);
  } else {
    _bootFootyUI();
  }
}

initFootyUIRuntime(window);
