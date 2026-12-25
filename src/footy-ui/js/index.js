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
  import('./onboarding.js').then(
    (m) => (Object.assign(ONBOARDING_REGISTRY, m?.ONBOARDING_REGISTRY), m)
  )
);
const loadSettings = _once(() => import('./settings.js'));
const loadPwa = _once(() => import('./pwa.js'));
const loadModal = _once(() => import('./modal.js'));
const loadLeaderboard = _once(() => import('./leaderboard.js'));

function FootyModal(cfg) {
  const c = cfg || {};
  let impl = null;
  let seq = 0;

  this.resetTracking = () => impl?.resetTracking();

  const hideEl = () => {
    const el = $id(c.modalId || 'result-modal');
    el && (el.classList?.add('hidden'), FootyDialog.close(el));
  };

  this.hide = () => (++seq, impl ? impl.hide() : hideEl());

  this.show = (opts) => {
    const reqSeq = ++seq;
    return impl
      ? impl.show(opts)
      : loadModal().then(
          (mod) => (reqSeq === seq ? (impl ??= new mod.FootyModal(c, this)).show(opts) : undefined),
          (err) => {
            console.error?.(err);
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
    const p = `footy_v2_${id}_`;
    if (!GAME_ID_SET.has(id) || ls.getItem(`${p}htp_seen`)) return false;
    const keys = (o) => Object.keys(o || {}).length;
    const rec = (o) => o?.played > 0 || keys(o?.history);
    const getJ = (k) => JSON.parse(ls.getItem(k));
    const st = new FootyStorage(id);
    return !(
      rec(st.getStats()) ||
      st.hasInProgressToday?.() ||
      keys(getJ(`${p}inprogress_bit`)) ||
      (id === 'teammates' && rec(getJ(id)))
    );
  } catch (_) {
    return false;
  }
}

const OC_SEARCH_RE = /[?&](?:oc(?:_rematch=1(?:&|$)|=)|mode=open-challenge)/;

function hasSignal(searchRe, hashRe, prefixRe) {
  try {
    const { hash = '', search = '' } = window.location || {};
    if (OC_SEARCH_RE.test(search) || searchRe.test(search) || hashRe.test(hash)) return true;
    const ss = sessionStorage;
    for (let i = ss.length; i--;) {
      if (prefixRe.test(ss.key(i))) return true;
    }
  } catch (_) {}
  return false;
}

function autoInitHowToPlay() {
  const m = $id('how-to-play-modal');
  if (
    m &&
    !hasSignal(/[?&]mode=pass-and-play(?:&|$)/, /[#&]oc=/, /^fa_oc_scope_/) &&
    shouldAutoOpenHowToPlayLight(resolveGameIdLight())
  ) {
    m.dataset?.htp ? m._faScheduleAutoOpen?.() : _runLazy(loadOnboarding, (o) => o.initHowToPlay());
  }
}

function autoInitChallenge() {
  return hasSignal(/[?&]c=/, /[#&](?:oc|c)=/, /^fa_(?:oc_scope|challenge)_/)
    ? (runtimeState.challengeInitPromise = loadChallenge()
        .then((m) =>
          Promise.resolve(m.initChallenge())
            .then(() => m.initOpenChallenge())
            .then(() => (runtimeState.refreshModalChallengeCards?.(m), m))
        )
        .catch(() => null))
    : null;
}

function mountOpenChallengeTrigger(showLobbyBtn, gameId) {
  if (!gameId) return;
  const label = _tKey('oc_title', isSpanishLocale() ? 'Reto Abierto' : 'Open Challenge');
  const onClick = (b) => {
    const s = b.id === 'fa-oc-lobby-btn' ? 'lobby_btn' : 'header_btn';
    return _openLazy(loadChallenge, (m) =>
      m.openOpenChallengeModal({ triggerEl: b, shareSurface: s, entrySource: s })
    );
  };
  for (const [anchor, id, cls, aria] of [
    [
      document.querySelector?.('header') && $id('how-to-play-btn'),
      'fa-open-challenge-btn',
      'fa-header-oc-btn',
      _tKey('oc_btn_aria', label),
    ],
    [showLobbyBtn && ($id('pnp-trigger-btn') || $id('give-up-btn')), 'fa-oc-lobby-btn'],
  ]) {
    const p = anchor?.parentNode;
    if (!p || $id(id)) continue;
    const b = createHeaderIconBtn(id, cls || '', aria || label, label, ICON_EMOJI_EVENTS, onClick);
    if (!cls) {
      b.className = `fa-filter-chip ${id}`;
      b.innerHTML += `<span>${label}</span>`;
    }
    p.insertBefore(b, anchor.nextSibling || null);
  }
}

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
    if (runtimeState.delegatedTriggers) return;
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
    const gameId = GAME_ID_SET.has(rawId) ? rawId : '';
    autoInitHowToPlay();
    const statsGameId = rawId === 'lobby' ? 'lobby' : gameId;
    if (statsGameId) {
      _mountStatsTrigger(statsGameId, (b) =>
        _openLazy(loadStats, (m) => m.openStatsModal(statsGameId, b))
      );
    }
    mountOpenChallengeTrigger(daily, gameId);
    mountSettingsTrigger();
    if (_isOnline()) import('./header-overflow.js').then((m) => m._mo(), _noop);
    scheduleModalPrefetch();
    if (daily) {
      autoInitChallenge();
      initGameSuggestions();
    }
  },
  true
);
