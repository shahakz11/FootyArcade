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
  prefersReducedMotion,
  scrollToElement,
  renderOutcomeBadge,
  DISPLAY_PREFS_STORAGE_KEY,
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
import { FootyStorage } from './storage.js';
import { FootyConsent, initAnalyticsAndConsent } from './consent.js';
import {
  getUrlSource,
  getVisitorId,
  getSessionId,
  getActiveGameMetadata,
  trackEvent,
  syncPuzzleOverrides,
  resolveOverrideSteps,
  upsertOverridePlayer,
  bindGameStartListeners,
  initDelegatedAnalyticsTracking,
  initLanguageSwitcher,
} from './analytics.js';
import { initPWAInstall, showIOSInstallSheet, renderPWABanner } from './pwa.js';
import {
  buildBackInTimeLinks,
  FootyDailyProgress,
  initGameSuggestions,
  autoInitSuggestions,
} from './daily-progress.js';
import { FootyModal } from './modal.js';

if (import.meta.url) {
  runtimeState.entryScriptUrl = import.meta.url;
}

const CHALLENGE_SCHEMA_VERSION = 1;
const CHALLENGE_NAME_STORAGE_KEY = 'fa_challenge_name';
const ONBOARDING_REGISTRY = {};

// Cached dynamic imports grouped by on-demand modal feature
let _varMod;
const loadVar = () => (_varMod ??= import('./var.js'));

let _shareMod;
const loadShare = () => (_shareMod ??= import('./share.js'));

let _challengeMod;
const loadChallenge = () =>
  (_challengeMod ??= import('./challenge.js').then((mod) => {
    if (typeof window !== 'undefined' && window.FootyUI) {
      window.FootyUI._challengeApi = mod;
    }
    return mod;
  }));

let _feedbackMod;
const loadFeedback = () => (_feedbackMod ??= import('./feedback.js'));

let _statsMod;
const loadStats = () => (_statsMod ??= import('./stats.js'));

let _onboardingMod;
const loadOnboarding = () =>
  (_onboardingMod ??= import('./onboarding.js').then((mod) => {
    if (mod?.ONBOARDING_REGISTRY) {
      Object.assign(ONBOARDING_REGISTRY, mod.ONBOARDING_REGISTRY);
    }
    return mod;
  }));

let _settingsMod;
const loadSettings = () => (_settingsMod ??= import('./settings.js'));

const GAME_ID_SET = new Set(GAMES_REGISTRY.map((g) => g.id));

function resolveGameIdLight() {
  const meta = getActiveGameMetadata();
  if (meta?.gameId && GAME_ID_SET.has(meta.gameId)) return meta.gameId;
  if (typeof window !== 'undefined' && window.location?.pathname) {
    const m = window.location.pathname.match(/\/games\/([a-z0-9_]+?)(?:_(?:d|p)\d+)?\.html$/i);
    if (m && GAME_ID_SET.has(m[1])) return m[1];
  }
  return '';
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
    if (typeof window === 'undefined' || !window.location) return false;
    const { hash = '', search = '' } = window.location;
    if (/[?#&]c=/.test(search) || /[#&]c=/.test(hash)) return true;
    if (typeof sessionStorage !== 'undefined' && sessionStorage) {
      for (let i = 0; i < sessionStorage.length; i++) {
        if (String(sessionStorage.key(i) || '').startsWith('fa_challenge_')) return true;
      }
    }
  } catch (_) {}
  return false;
}

function mountSettingsTrigger() {
  if (typeof document === 'undefined') return;
  applyDisplayPrefs(getDisplayPrefs());
  if ($id('fa-settings-btn')) return;

  const header =
    typeof document.querySelector === 'function' ? document.querySelector('header') : null;
  if (!header) return;

  const isEs = isSpanishLocale();
  const btn = $el('button');
  btn.id = 'fa-settings-btn';
  btn.type = 'button';
  btn.className =
    'fa-header-settings-btn text-on-surface-variant hover:text-accent transition-colors p-1.5 rounded-lg hover:bg-white/5 cursor-pointer';
  btn.setAttribute(
    'aria-label',
    _tKey('settings_btn_aria', isEs ? 'Ajustes de pantalla' : 'Display settings')
  );
  btn.setAttribute('title', _tKey('settings_title', isEs ? 'Ajustes' : 'Settings'));
  btn.innerHTML = faIconSvg(
    'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6m7.4 6a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
    20
  );
  btn.addEventListener('click', () => {
    loadSettings().then((m) => m.openSettingsModal(btn));
  });

  const htpBtn = $id('how-to-play-btn');
  if (htpBtn?.parentNode) {
    htpBtn.parentNode.insertBefore(btn, htpBtn.nextSibling || null);
    return;
  }
  const langSwitcher = $id('lang-switcher');
  if (langSwitcher?.parentNode) {
    langSwitcher.parentNode.insertBefore(btn, langSwitcher.nextSibling || null);
    return;
  }
  const backLobbyLink = $id('nav-back-lobby');
  if (backLobbyLink?.parentNode) {
    backLobbyLink.parentNode.insertBefore(btn, backLobbyLink);
    return;
  }
  const lastContainer =
    typeof header.querySelector === 'function'
      ? header.querySelector(':scope > div:last-child, :scope > nav:last-child')
      : null;
  if (lastContainer && typeof lastContainer.appendChild === 'function') {
    lastContainer.appendChild(btn);
  } else if (typeof header.appendChild === 'function') {
    header.appendChild(btn);
  }
}

function mountStatsTrigger() {
  if (typeof document === 'undefined') return;
  const gameId = resolveGameIdLight();
  if (!gameId) return;
  const htpBtn = $id('how-to-play-btn');
  if (!htpBtn?.parentNode || $id('stats-btn')) return;

  const isEs = isSpanishLocale();
  const statsBtn = $el('button');
  statsBtn.id = 'stats-btn';
  statsBtn.type = 'button';
  statsBtn.className =
    'fa-header-stats-btn text-on-surface-variant hover:text-accent transition-colors p-1.5 rounded-lg hover:bg-white/5 cursor-pointer';
  statsBtn.setAttribute(
    'aria-label',
    _tKey('stats_btn_aria', isEs ? 'Ver estadísticas' : 'View statistics')
  );
  statsBtn.setAttribute('title', _tKey('stats_title', isEs ? 'Estadísticas' : 'Statistics'));
  statsBtn.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z"/></svg>`;
  statsBtn.addEventListener('click', () => {
    loadStats().then((m) => m.openStatsModal(gameId, statsBtn));
  });
  htpBtn.parentNode.insertBefore(statsBtn, htpBtn);
}

function mountFeedbackTrigger() {
  if (typeof document === 'undefined' || $id('fa-feedback-btn') || $id('fa-feedback-modal')) {
    return;
  }
  const isEs = isSpanishLocale();
  const trigger = $el('button');
  trigger.type = 'button';
  trigger.className = 'fa-feedback-trigger';
  trigger.id = 'fa-feedback-btn';
  trigger.innerHTML = `${faIconSvg(ICON_RATE_REVIEW, 18, 'shrink-0')}<span>${_tKey('feedback', isEs ? 'Comentarios' : 'Feedback')}</span>`;
  const dock = $el('div');
  dock.className = 'fa-feedback-dock';
  dock.appendChild(trigger);

  const feedbackHost =
    (typeof document.querySelector === 'function'
      ? document.querySelector('footer') || document.querySelector('main')
      : null) || document.body;
  if (feedbackHost && typeof feedbackHost.appendChild === 'function') {
    feedbackHost.appendChild(dock);
  }

  const onFeedbackBootstrapClick = () => {
    trigger.removeEventListener('click', onFeedbackBootstrapClick);
    loadFeedback().then((m) => m.openFeedback());
  };
  trigger.addEventListener('click', onFeedbackBootstrapClick);
}

function mountHowToPlayTrigger() {
  const htpBtn = $id('how-to-play-btn');
  const htpModal = $id('how-to-play-modal');
  if (!htpModal || htpModal.dataset?.htp) return;

  const onHtpBootstrapClick = () => {
    htpBtn?.removeEventListener('click', onHtpBootstrapClick);
    loadOnboarding().then((m) => {
      m.initHowToPlay();
      htpBtn?.click();
    });
  };
  htpBtn?.addEventListener('click', onHtpBootstrapClick);

  const gameId = resolveGameIdLight();
  if (shouldAutoOpenHowToPlayLight(gameId)) {
    loadOnboarding().then((m) => {
      htpBtn?.removeEventListener('click', onHtpBootstrapClick);
      m.initHowToPlay();
    });
  }
}

function initFootyUIRuntime(global) {
  if (enforceCanonicalDomain()) {
    return;
  }

  bindGameStartListeners();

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
    FootyWrongGuesses,
    buildBackInTimeLinks,
    initAccentColor,
    initGameNote,
    isSpanishLocale,
    showGuessError,
    shakeElement,
    share: (...args) => loadShare().then((m) => m.share(...args)),
    shareWhatsApp: (...args) => loadShare().then((m) => m.shareWhatsApp(...args)),
    buildShareText: (...args) => loadShare().then((m) => m.buildShareText(...args)),
    buildShareUrl: (...args) => loadShare().then((m) => m.buildShareUrl(...args)),
    getUrlSource,
    buildEmojiGrid,
    remapEmojiGrid,
    formatFee,
    formatCompetition,
    formatMatchDate,
    todayStr,
    toast,
    confirm: confirmModal,
    showFeedback: (...args) => loadVar().then((m) => m.showFeedback(...args)),
    openFeedback: (...args) => loadFeedback().then((m) => m.openFeedback(...args)),
    getActiveGameMetadata,
    submitFeedbackPayload: (...args) =>
      loadFeedback().then((m) => m.submitFeedbackPayload(...args)),
    initContactForm: (...args) => loadFeedback().then((m) => m.initContactForm(...args)),
    initReportBugForm: (...args) => loadFeedback().then((m) => m.initReportBugForm(...args)),
    initSupportForms: (...args) => loadFeedback().then((m) => m.initSupportForms(...args)),
    startVarReview: (...args) => loadVar().then((m) => m.startVarReview(...args)),
    createVarLifecycleController,
    getVarState: () => varState,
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
    initPWAInstall,
    showIOSInstallSheet,
    renderPWABanner,
    initLanguageSwitcher,
    initHowToPlay: (...args) => loadOnboarding().then((m) => m.initHowToPlay(...args)),
    ONBOARDING_REGISTRY,
    resolveOnboardingGameId: resolveGameIdLight,
    shouldAutoOpenHowToPlay: shouldAutoOpenHowToPlayLight,
    initStatsModal: (...args) => loadStats().then((m) => m.initStatsModal(...args)),
    openStatsModal: (...args) => loadStats().then((m) => m.openStatsModal(...args)),
    closeStatsModal: (...args) => loadStats().then((m) => m.closeStatsModal(...args)),
    computeGameStatsData: (...args) => loadStats().then((m) => m.computeGameStatsData(...args)),
    DISPLAY_PREFS_STORAGE_KEY,
    getDisplayPrefs,
    setDisplayPrefs,
    applyDisplayPrefs,
    initDisplaySettings: mountSettingsTrigger,
    openSettingsModal: (...args) => loadSettings().then((m) => m.openSettingsModal(...args)),
    closeSettingsModal: (...args) => loadSettings().then((m) => m.closeSettingsModal(...args)),
    CHALLENGE_SCHEMA_VERSION,
    CHALLENGE_NAME_STORAGE_KEY,
    sanitizeChallengeName: (...args) =>
      loadChallenge().then((m) => m.sanitizeChallengeName(...args)),
    getChallengeName: (...args) => loadChallenge().then((m) => m.getChallengeName(...args)),
    setChallengeName: (...args) => loadChallenge().then((m) => m.setChallengeName(...args)),
    encodeChallengePayload: (...args) =>
      loadChallenge().then((m) => m.encodeChallengePayload(...args)),
    decodeChallengePayload: (...args) =>
      loadChallenge().then((m) => m.decodeChallengePayload(...args)),
    compareChallengeResults: (...args) =>
      loadChallenge().then((m) => m.compareChallengeResults(...args)),
    getActiveChallenge: (...args) => loadChallenge().then((m) => m.getActiveChallenge(...args)),
    syncChallengePuzzleNum: (...args) =>
      loadChallenge().then((m) => m.syncChallengePuzzleNum(...args)),
    dismissChallengeBanner: (...args) =>
      loadChallenge().then((m) => m.dismissChallengeBanner(...args)),
    renderChallengeBanner: (...args) =>
      loadChallenge().then((m) => m.renderChallengeBanner(...args)),
    initChallenge: (...args) => loadChallenge().then((m) => m.initChallenge(...args)),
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

  global.FootyConsent = FootyConsent;

  // DOM Ready Auto-initializations
  const _bootFootyUI = () => {
    FootyAnnouncer.init();
    initAnalyticsAndConsent();
    const pendingLeague = isPendingLeagueLoad(getActiveGameMetadata().gameId);
    const hasActiveLeague = Boolean(global.FootyLeagueMode && global.FootyLeagueMode.active);
    if (global.FootyLeagueMode) global.FootyLeagueMode.pendingLoad = pendingLeague;
    if (!pendingLeague && !hasActiveLeague) trackEvent('page_view');
    mountFeedbackTrigger();
    if ($id('contact-form') || $id('report-bug-form')) {
      loadFeedback().then((m) => m.initSupportForms());
    }
    initPWAInstall();
    initLanguageSwitcher();
    initDelegatedAnalyticsTracking();
    mountHowToPlayTrigger();
    mountStatsTrigger();
    mountSettingsTrigger();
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
