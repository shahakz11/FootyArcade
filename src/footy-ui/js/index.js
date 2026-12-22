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
  $el,
  enforceCanonicalDomain,
  isSpanishLocale,
  _tKey,
  faIconSvg,
  ICON_RATE_REVIEW,
  initAccentColor,
  initGameNote,
  shakeElement,
  formatFee,
  formatCompetition,
  formatMatchDate,
  todayStr,
  formatSolveTime,
  prefersReducedMotion,
  scrollToElement,
  renderOutcomeBadge,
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
import { toast, confirmModal } from './notifications.js';
import { FootyDropdown, formatPlayerBadge, reportCatalogError } from './dropdown.js';
import {
  FootyLives,
  createVarLifecycleController,
  FootyWrongGuesses,
  resolveOverridePlayerId,
} from './lives.js';
import { FootyStorage, createSolveTimer } from './storage.js';
import { FootyConsent, initAnalyticsAndConsent } from './consent.js';
import {
  getUrlSource,
  getVisitorId,
  getSessionId,
  getActiveGameMetadata,
  replayOfflineTelemetryQueue,
  flushAnalyticsBatch,
  trackEvent,
  syncPuzzleOverrides,
  resolveOverrideSteps,
  upsertOverridePlayer,
  bindGameStartListeners,
  initDelegatedAnalyticsTracking,
  initLanguageSwitcher,
} from './analytics.js';
import {
  buildBackInTimeLinks,
  FootyDailyProgress,
  initGameSuggestions,
  autoInitSuggestions,
} from './daily-progress.js';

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

function hasPendingChallengeSignal() {
  try {
    const { hash = '', search = '' } = (typeof window !== 'undefined' && window.location) || {};
    if (/[?#&]c=/.test(search) || /[#&]c=/.test(hash)) return true;
    for (let i = 0; typeof sessionStorage !== 'undefined' && i < sessionStorage.length; i++) {
      if (String(sessionStorage.key(i) || '').startsWith('fa_challenge_')) return true;
    }
  } catch (_) {}
  return false;
}

function createHeaderIconBtn(id, cls, ariaLabel, title, iconPath, onClick) {
  const btn = $el('button');
  btn.id = id;
  btn.type = 'button';
  btn.className = `${cls} text-on-surface-variant hover:text-accent transition-colors p-1.5 rounded-lg hover:bg-white/5 cursor-pointer`;
  btn.setAttribute('aria-label', ariaLabel);
  btn.setAttribute('title', title);
  btn.innerHTML = faIconSvg(iconPath, 20);
  btn.addEventListener('click', () => onClick(btn));
  return btn;
}

function mountSettingsTrigger() {
  if (typeof document === 'undefined') return;
  applyDisplayPrefs(getDisplayPrefs());
  if ($id('fa-settings-btn')) return;

  const header = document.querySelector?.('header');
  if (!header) return;

  const isEs = isSpanishLocale();
  const btn = createHeaderIconBtn(
    'fa-settings-btn',
    'fa-header-settings-btn',
    _tKey('settings_btn_aria', isEs ? 'Ajustes de pantalla' : 'Display settings'),
    _tKey('settings_title', isEs ? 'Ajustes' : 'Settings'),
    'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6m7.4 6a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l-.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
    (b) => loadSettings().then((m) => m.openSettingsModal(b))
  );

  for (const [id, after] of [
    ['how-to-play-btn', 1],
    ['lang-switcher', 1],
    ['nav-back-lobby', 0],
  ]) {
    const anchor = $id(id);
    if (anchor?.parentNode) {
      anchor.parentNode.insertBefore(btn, after ? anchor.nextSibling || null : anchor);
      return;
    }
  }
  const target =
    header.querySelector?.(':scope > div:last-child, :scope > nav:last-child') || header;
  target.appendChild?.(btn);
}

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

function mountFeedbackTrigger() {
  if (typeof document === 'undefined' || $id('fa-feedback-btn') || $id('fa-feedback-modal')) {
    return;
  }
  const trigger = $el('button');
  trigger.type = 'button';
  trigger.className = 'fa-feedback-trigger';
  trigger.id = 'fa-feedback-btn';
  trigger.innerHTML = `${faIconSvg(ICON_RATE_REVIEW, 18, 'shrink-0')}<span>${_tKey('feedback', isSpanishLocale() ? 'Comentarios' : 'Feedback')}</span>`;
  const dock = $el('div');
  dock.className = 'fa-feedback-dock';
  dock.appendChild(trigger);
  (
    document.querySelector?.('footer') ||
    document.querySelector?.('main') ||
    document.body
  )?.appendChild?.(dock);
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
    confirm: confirmModal,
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
    [loadShare, 'share,shareWhatsApp,buildShareText,buildShareUrl'],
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
      'getChallengeModeMeta,formatChallengeStats,sanitizeChallengeName,getChallengeName,setChallengeName,encodeChallengePayload,decodeChallengePayload,compareChallengeResults,getActiveChallenge,syncChallengePuzzleNum,dismissChallengeBanner,renderInvalidChallengeBanner,renderChallengeBanner,initChallenge',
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
    if (htpModal && !htpModal.dataset?.htp && shouldAutoOpenHowToPlayLight(resolveGameIdLight())) {
      loadOnboarding().then((m) => m.initHowToPlay());
    }
    mountStatsTrigger();
    mountSettingsTrigger();
    scheduleModalPrefetch();
    if (!pendingLeague && !hasActiveLeague) {
      if (hasPendingChallengeSignal()) {
        loadChallenge().then((m) => m.initChallenge());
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
