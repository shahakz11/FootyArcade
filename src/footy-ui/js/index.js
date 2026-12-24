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
  isSpanishLocale,
  _tKey,
  createHeaderIconBtn,
  ICON_EMOJI_EVENTS,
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
import { initGameSuggestions, autoInitSuggestions } from './daily-progress.js';
import { ensurePwaPromptBuffer, initPwaBoot } from './pwa-prompt-buffer.js';
import { bootstrapFootyRuntime } from './runtime-bootstrap.js';

ensurePwaPromptBuffer();

if (import.meta.url) {
  runtimeState.entryScriptUrl = import.meta.url;
}

const ONBOARDING_REGISTRY = {};

// Cached dynamic imports grouped by on-demand feature
const _noop = () => {};
const _runLazy = (load, fn) => load().then(fn, _noop);
const _openLazy = (load, fn) => load().then(fn, notifyLoadError);
const loadVar = _once(() => import('./var.js'));
const loadShare = _once(() => import('./share.js'));
const loadChallenge = _once(() =>
  import('./challenge.js').then((mod) => {
    if (window.FootyUI) window.FootyUI._challengeApi = mod;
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
const loadLeaderboard = _once(() => import('./leaderboard.js'));

function FootyModal(cfg) {
  const safeCfg = cfg && typeof cfg === 'object' ? cfg : {};
  const facade = this;
  let impl = null;
  let seq = 0;

  this.resetTracking = () => impl?.resetTracking();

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
  if (runtimeState.modalPrefetchScheduled || !$id('result-modal')) return;
  runtimeState.modalPrefetchScheduled = true;
  const evs = ['pointerdown', 'keydown'];
  const onFirstInteract = () => {
    evs.forEach((ev) => document.removeEventListener(ev, onFirstInteract, true));
    playSfx();
    const run = () => loadModal().catch(_noop);
    const ric = window.requestIdleCallback;
    ric ? ric(run, { timeout: 4000 }) : setTimeout(run, 1500);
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

function hasSignal(searchRe, hashRe, prefixRe) {
  try {
    const { hash = '', search = '' } = window.location || {};
    if (searchRe.test(search) || hashRe.test(hash)) return true;
    for (let i = 0; i < sessionStorage.length; i++) {
      if (prefixRe.test(sessionStorage.key(i) || '')) return true;
    }
  } catch (_) {}
  return false;
}

function mountOpenChallengeTrigger(showLobbyBtn, gameId) {
  if (!gameId) return;
  const label = _tKey('oc_title', isSpanishLocale() ? 'Reto Abierto' : 'Open Challenge');
  const onClick = (b) =>
    _openLazy(loadChallenge, (m) =>
      m.openOpenChallengeModal({
        triggerEl: b,
        shareSurface: b.id === 'fa-open-challenge-btn' ? 'header_btn' : 'lobby_btn',
      })
    );
  for (const [anchor, id, cls, aria] of [
    [
      document.querySelector?.('header') && $id('how-to-play-btn'),
      'fa-open-challenge-btn',
      'fa-header-oc-btn',
      _tKey('oc_btn_aria', label),
    ],
    [showLobbyBtn && ($id('pnp-trigger-btn') || $id('give-up-btn')), 'fa-oc-lobby-btn'],
  ]) {
    if (!anchor?.parentNode || $id(id)) continue;
    const b = createHeaderIconBtn(id, cls || '', aria || label, label, ICON_EMOJI_EVENTS, onClick);
    if (!cls) {
      b.className = `fa-filter-chip ${id}`;
      b.innerHTML += `<span>${label}</span>`;
    }
    anchor.parentNode.insertBefore(b, anchor.nextSibling || null);
  }
}

const mountSettingsTrigger = () =>
  _mountSettingsTrigger((b) => _openLazy(loadSettings, (m) => m.openSettingsModal(b)));

const _te = (name) => (params) => trackEvent(name, params);

bootstrapFootyRuntime(
  window,
  {
    announceHint: (...a) => FootyAnnouncer.announceHint(...a),
    announceReveal: (...a) => FootyAnnouncer.announceReveal(...a),
    FootyCatalog,
    loadCatalog: (type) => FootyCatalog.loadSeed(type),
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
    isPlayerMatch,
    dedupePlayers,
    ONBOARDING_REGISTRY,
    resolveOnboardingGameId: resolveGameIdLight,
    shouldAutoOpenHowToPlay: shouldAutoOpenHowToPlayLight,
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
      'getLeaderboardApiUrl,sanitizeLeaderboardNickname,getLeaderboardParticipantId,getDailyLeaderboardNickname,setDailyLeaderboardNickname,normalizeDailyGameScore,collectTodayDailyLeaderboardEntries,fetchDailyLeaderboard,submitDailyLeaderboardScores,syncOptedInDailyScores,openDailyLeaderboardModal,closeDailyLeaderboardModal,initLobbyLeaderboard,renderPostGameLeaderboardCard,_resetDailyLeaderboardStateForTest',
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
        if (id === 'how-to-play-btn') {
          _openLazy(loadOnboarding, (m) => m.openHowToPlay(el));
        } else {
          if (id !== 'fa-feedback-btn') e.preventDefault?.();
          if (id === 'lobby-stats-btn' || el.getAttribute?.('data-action') === 'open-lobby-stats') {
            _openLazy(loadStats, (m) => m.openStatsModal('lobby', el));
          } else {
            _openLazy(loadFeedback, (m) => m.openFeedback(el));
          }
        }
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
    const htpModal = $id('how-to-play-modal');
    if (
      htpModal &&
      !htpModal.dataset?.htp &&
      !hasSignal(
        /[?&](?:oc=|mode=(?:open-challenge|pass-and-play(?:&|$)))/,
        /[#&]oc=/,
        /^fa_oc_scope_/
      ) &&
      shouldAutoOpenHowToPlayLight(gameId)
    ) {
      _runLazy(loadOnboarding, (m) => m.initHowToPlay());
    }
    const statsGameId = getActiveGameMetadata()?.gameId === 'lobby' ? 'lobby' : gameId;
    if (statsGameId) {
      _mountStatsTrigger(statsGameId, (b) =>
        _openLazy(loadStats, (m) => m.openStatsModal(statsGameId, b))
      );
    }
    mountOpenChallengeTrigger(daily, gameId);
    mountSettingsTrigger();
    scheduleModalPrefetch();
    if (daily) {
      if (
        hasSignal(
          /[?&](?:oc=|c=|mode=open-challenge)/,
          /[#&](?:oc|c)=/,
          /^fa_(?:oc_scope|challenge)_/
        )
      ) {
        _runLazy(loadChallenge, (m) => {
          m.initOpenChallenge();
          m.initChallenge();
        });
      }
      autoInitSuggestions();
    }
  },
  true
);
