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
  enforceCanonicalDomain,
  isSpanishLocale,
  _tKey,
  createHeaderIconBtn,
  ICON_EMOJI_EVENTS,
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
import { toast } from './notifications.js';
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
const _once = (fn) => {
  let p;
  return () => (p ??= fn());
};
const loadVar = _once(() => import('./var.js'));
const loadShare = _once(() => import('./share.js'));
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
let _modalPromise = null;
const loadModal = () =>
  (_modalPromise ??= import('./modal.js').catch((err) => {
    _modalPromise = null;
    throw err;
  }));

function FootyModal(cfg) {
  const safeCfg = cfg && typeof cfg === 'object' ? cfg : {};
  const facade = this;
  let impl = null;
  let seq = 0;

  this.resetTracking = () => {
    if (impl) impl.resetTracking();
  };

  this.hide = () => {
    seq += 1;
    if (impl) {
      impl.hide();
      return;
    }
    const modalEl = $id(safeCfg.modalId || 'result-modal');
    modalEl?.classList?.add('hidden');
    if (modalEl) FootyDialog.close(modalEl);
  };

  this.show = (opts) => {
    const reqSeq = ++seq;
    if (impl) {
      return impl.show(opts);
    }
    return loadModal()
      .then((mod) => {
        if (reqSeq !== seq) return;
        if (!impl) {
          const RealFootyModal = mod.FootyModal;
          impl = new RealFootyModal(safeCfg, facade);
        }
        return impl.show(opts);
      })
      .catch((err) => {
        if (typeof console !== 'undefined' && console.error) {
          console.error('[FootyModal] Failed to load modal chunk:', err);
        }
        const modalEl = $id(safeCfg.modalId || 'result-modal');
        modalEl?.classList?.add('hidden');
        if (modalEl) FootyDialog.close(modalEl);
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
  const triggerPrefetch = () => {
    const run = () => {
      loadModal().catch(() => {});
    };
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(run, { timeout: 4000 });
    } else {
      setTimeout(run, 1500);
    }
  };
  const onFirstInteract = () => {
    document.removeEventListener('pointerdown', onFirstInteract, true);
    document.removeEventListener('keydown', onFirstInteract, true);
    triggerPrefetch();
  };
  document.addEventListener('pointerdown', onFirstInteract, { capture: true, passive: true });
  document.addEventListener('keydown', onFirstInteract, { capture: true, passive: true });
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

function hasPendingOpenChallengeSignal() {
  try {
    const { hash = '', search = '' } = (typeof window !== 'undefined' && window.location) || {};
    if (/[?&]oc=/.test(search) || /[#&]oc=/.test(hash)) return true;
    for (let i = 0; typeof sessionStorage !== 'undefined' && i < sessionStorage.length; i++) {
      if (String(sessionStorage.key(i) || '').startsWith('fa_oc_scope_')) return true;
    }
  } catch (_) {}
  return false;
}

function hasPendingChallengeSignal() {
  try {
    if (hasPendingOpenChallengeSignal()) return true;
    const { hash = '', search = '' } = (typeof window !== 'undefined' && window.location) || {};
    if (/[?#&]c=/.test(search) || /[#&]c=/.test(hash)) return true;
    for (let i = 0; typeof sessionStorage !== 'undefined' && i < sessionStorage.length; i++) {
      if (String(sessionStorage.key(i) || '').startsWith('fa_challenge_')) return true;
    }
  } catch (_) {}
  return false;
}

function mountOpenChallengeTrigger() {
  if (typeof document === 'undefined') return;
  const gameId = resolveGameIdLight();
  if (!gameId) return;
  if (!document.querySelector?.('header')) return;
  const htpBtn = $id('how-to-play-btn');
  if (!htpBtn?.parentNode || $id('fa-open-challenge-btn')) return;

  const isEs = isSpanishLocale();
  const ocBtn = createHeaderIconBtn(
    'fa-open-challenge-btn',
    'fa-header-oc-btn',
    _tKey('oc_btn_aria', isEs ? 'Reto Abierto' : 'Open Challenge'),
    _tKey('oc_title', isEs ? 'Reto Abierto' : 'Open Challenge'),
    ICON_EMOJI_EVENTS,
    (b) => loadChallenge().then((m) => m.openOpenChallengeModal({ triggerEl: b }))
  );
  htpBtn.parentNode.insertBefore(ocBtn, htpBtn.nextSibling || null);
}

const mountSettingsTrigger = () =>
  _mountSettingsTrigger((b) => loadSettings().then((m) => m.openSettingsModal(b)));

function mountStatsTrigger() {
  if (typeof document === 'undefined') return;
  const gameId = resolveGameIdLight();
  if (!gameId) return;
  const htpBtn = $id('how-to-play-btn');
  if (!htpBtn?.parentNode || $id('stats-btn')) return;

  const isEs = isSpanishLocale();
  const statsBtn = createHeaderIconBtn(
    'stats-btn',
    'fa-header-stats-btn',
    _tKey('stats_btn_aria', isEs ? 'Ver estadísticas' : 'View statistics'),
    _tKey('stats_title', isEs ? 'Estadísticas' : 'Statistics'),
    'M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z',
    (b) => loadStats().then((m) => m.openStatsModal(gameId, b))
  );
  htpBtn.parentNode.insertBefore(statsBtn, htpBtn);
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
        '#fa-feedback-btn,[data-action="open-feedback"],#how-to-play-btn'
      );
      if (!el) return;
      if (el.id === 'how-to-play-btn') {
        loadOnboarding().then((m) => m.openHowToPlay(el));
      } else {
        if (el.id !== 'fa-feedback-btn') e.preventDefault?.();
        loadFeedback().then((m) => m.openFeedback(el));
      }
    });
  }

  const _te = (name) => (params) => trackEvent(name, params);
  const _bindLazy = (target, load, names) => {
    for (const name of names.split(',')) {
      target[name] = (...args) => load().then((m) => m[name](...args));
    }
  };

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
    confirm: (opts) => loadModal().then((m) => m.confirmModal(opts)),
    getActiveGameMetadata,
    createVarLifecycleController,
    getVarState: () => varState,
    flushAnalyticsBatch,
    trackEvent,
    trackGuess: _te('guess'),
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
    FootyConsent,
  });

  for (const [load, names] of [
    [loadShare, 'share,shareWhatsApp,shareImage,buildShareText,buildShareUrl'],
    [loadVar, 'showFeedback,startVarReview'],
    [
      loadFeedback,
      'openFeedback,submitFeedbackPayload,initContactForm,initReportBugForm,initSupportForms,trackOutreachReferralLanding',
    ],
    [loadOnboarding, 'initHowToPlay'],
    [loadStats, 'initStatsModal,openStatsModal,closeStatsModal,computeGameStatsData'],
    [loadSettings, 'openSettingsModal,closeSettingsModal'],
    [loadPwa, 'initPWAInstall,showIOSInstallSheet,renderPWABanner'],
    [
      loadChallenge,
      'getChallengeModeMeta,formatChallengeStats,sanitizeChallengeName,getChallengeName,setChallengeName,encodeChallengePayload,decodeChallengePayload,compareChallengeResults,getActiveChallenge,syncChallengePuzzleNum,dismissChallengeBanner,renderInvalidChallengeBanner,renderChallengeBanner,initChallenge,normalizeOpenChallengeId,getOpenChallengeParticipantId,buildOpenChallengeUrl,rankOpenChallengeEntries,createOpenChallenge,fetchOpenChallenge,submitOpenChallengeEntry,getActiveOpenChallenge,renderOpenChallengeBanner,openOpenChallengeModal,closeOpenChallengeModal,initOpenChallenge',
    ],
  ]) {
    _bindLazy(global.FootyUI, load, names);
  }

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
      global.FootyUI.trackOutreachReferralLanding();
    }
    if (!pendingLeague && !hasActiveLeague) trackEvent('page_view');
    mountFeedbackTrigger();
    if ($id('contact-form') || $id('report-bug-form')) {
      loadFeedback().then((m) => m.initSupportForms());
    }
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const regSW = () => navigator.serviceWorker.register('/sw.js').catch(() => {});
      if (document.readyState === 'complete') regSW();
      else window.addEventListener('load', regSW, { once: true });
    }
    loadPwa().then((m) => m.initPWAInstall(true));
    initLanguageSwitcher();
    initDelegatedAnalyticsTracking();
    const htpModal = $id('how-to-play-modal');
    if (
      htpModal &&
      !htpModal.dataset?.htp &&
      !hasPendingOpenChallengeSignal() &&
      shouldAutoOpenHowToPlayLight(resolveGameIdLight())
    ) {
      loadOnboarding().then((m) => m.initHowToPlay());
    }
    mountStatsTrigger();
    mountOpenChallengeTrigger();
    mountSettingsTrigger();
    scheduleModalPrefetch();
    if (!pendingLeague && !hasActiveLeague) {
      if (hasPendingChallengeSignal()) {
        loadChallenge().then((m) => {
          m.initChallenge();
          m.initOpenChallenge();
        });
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
