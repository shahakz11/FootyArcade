/**
 * footy-shell.js — Playmaker Lightweight Non-Game Shell Runtime
 *
 * Loaded by all non-game pages (lobby, league hubs, guides, trivia/answer hubs,
 * legal/static pages, and 404) instead of the full gameplay `footy-ui.min.js`
 * bundle. Exposes the non-game subset of `window.FootyUI` and `window.FootyConsent`
 * (consent, analytics, display settings, feedback/support forms, PWA install,
 * language switcher, daily progress, and storage).
 *
 * Modular source lives under `src/footy-ui/js/` and is bundled into
 * `games/footy-shell.js` and `games/footy-shell.min.js` via `npm run build:runtime`.
 */

import {
  _once,
  bootLazyModules,
  mountStatsTrigger as _mountStatsTrigger,
  mountSettingsTrigger as _mountSettingsTrigger,
} from './core.js';
import { runtimeState } from './state.js';
import { notifyLoadError } from './notifications.js';
import { FootyStorage } from './storage.js';
import { bootstrapFootyRuntime, getActiveGameMetadata, trackEvent } from './analytics.js';
import { FootyDailyProgress, autoInitSuggestions } from './daily-progress.js';
import { ensurePwaPromptBuffer, initPwaBoot } from './pwa-prompt-buffer.js';

ensurePwaPromptBuffer();

const _entryUrl = import.meta.url;
if (_entryUrl) {
  runtimeState.entryScriptUrl = _entryUrl;
}

// Cached dynamic imports for on-demand modal/support/PWA modules
const _g = globalThis;
const _noop = () => {};
const _loadShellI18n = _once(() => import('./shell-i18n.js'));
const _ensureI18n = () => _loadShellI18n().then((m) => m.ensureShellI18n(), _noop);
const _withI18n = (p) => Promise.all([p, _ensureI18n()]).then(([m]) => m);
const _open = (load, fn, err = notifyLoadError) => _withI18n(load()).then(fn, err);
const _i18n = (load) => () => _withI18n(load());
runtimeState._loadDialog = _once(() => import('./dialog.js'));
runtimeState._loadConsentUi = _once(() => import('./consent-ui.js'));
runtimeState._lmp = _once(() => import('./mixpanel.js'));
const loadFeedback = _once(() => import('./feedback.js'));
const loadStats = _once(() => import('./stats.js'));
const loadSettings = _once(() => import('./settings.js'));
const loadPwa = _once(() => import('./pwa.js'));
const loadLeaderboard = _once(() => import('./leaderboard.js'));
const loadShortcuts = _once(() => import('./shortcuts.js'));
const loadDelegatedAnalytics = _once(() => import('./delegated-analytics.js'));
const ensureStreakRiskBannerCss = _once(() => import('../css/streak-risk-banner.css'));
const FootyShortcuts = new Proxy(
  { isModalOpen: () => false },
  {
    get: (t, k) =>
      t[k] ??
      (k !== 'then'
        ? (...a) => _withI18n(loadShortcuts()).then((m) => m.FootyShortcuts[k](...a), _noop)
        : undefined),
  }
);

const mountSettingsTrigger = () =>
  _mountSettingsTrigger((b) => _open(loadSettings, (m) => m.openSettingsModal(b)));
const _openLobbyStats = (el, o) => _open(loadStats, (m) => m.openStatsModal('lobby', el, o));

bootstrapFootyRuntime(
  window,
  {
    FootyStorage,
    FootyDailyProgress,
    FootyShortcuts,
    initDisplaySettings: mountSettingsTrigger,
    ensureStreakRiskBannerCss,
  },
  [
    [
      _i18n(_once(() => import('./daily-scorecard-share.js'))),
      'buildDailyScorecardUrl,buildDailyScorecardText,copyScorecardText,shareDailyScorecard,resolveScorecardImageUrl,loadScorecardImageModule,shareDailyScorecardImage',
    ],
    [
      _i18n(loadFeedback),
      'openFeedback,submitFeedbackPayload,initContactForm,initReportBugForm,initSupportForms,trackOutreachReferralLanding',
    ],
    [
      _i18n(loadStats),
      'openStatsModal,closeStatsModal,computeGameStatsData,computeLobbyStatsData,ensureMilestonesBackfilled,getTrophyShelfData,shareMilestoneCard',
    ],
    [
      _i18n(loadSettings),
      'openSettingsModal,closeSettingsModal,syncPushPlayedToday,trackPushLanding',
    ],
    [
      loadPwa,
      'initPWAInstall,showIOSInstallSheet,renderPWABanner,triggerManualPWAInstall,getPWAInstallState',
    ],
    [
      _i18n(loadLeaderboard),
      'get$ApiUrl,sanitize$Nickname,normalize#Code,sanitize#Name,get$ParticipantId,get%Nickname,set%Nickname,getJoined#s,saveJoined#s,getSelected$Scope,setSelected$Scope,build#InviteUrl,build#ShareText,build#InviteText,normalizeDailyGameScore,collectToday%Entries,fetch%,submit%Scores,create#,join#,leave#,syncOptedInDailyScores,replayPending%Sync,build@Url,build@ShareText,build@InviteText,build@ScorecardPayload,share@RankText,share@RankWhatsApp,share#InviteWhatsApp,share@RankImage,inviteFriendsTo$,open%Modal,close%Modal,initLobby$,renderPostGame$Card,_reset%StateForTest'
        .replace(/%/g, 'Daily$')
        .replace(/@/g, 'Global$')
        .replace(/#/g, 'PrivateLeague')
        .replace(/\$/g, 'Leaderboard'),
    ],
  ],
  () => {
    const d = document;
    if (!runtimeState.delegatedTriggers && d) {
      runtimeState.delegatedTriggers = 1;
      d.addEventListener?.('click', (e) => {
        const t = e?.target;
        const fb = 'fa-feedback-btn',
          lbId = 'lobby-stats-btn',
          a1 = 'open-lobby-stats',
          a2 = 'open-trophy-shelf',
          el = (t?.closest ? t : t?.parentNode)?.closest?.(
            `#${fb},[data-action="open-feedback"],#${lbId},[data-action="${a1}"],[data-action="${a2}"]`
          );
        if (!el) return;
        const { id, dataset: ds } = el,
          ga = (k) => el.getAttribute?.(k),
          a = ga('data-action'),
          tr = a === a2,
          lb = id === lbId;
        if (lb || a === a1 || tr) {
          e.preventDefault?.();
          const view = tr ? 'trophies' : ds?.view;
          return _openLobbyStats(el, {
            ...(view && { view }),
            entrySource:
              ds?.entrySource ||
              ga('data-entry-source') ||
              (tr ? 'trophy_shelf_trigger' : `lobby_stats_${lb ? 'btn' : 'trigger'}`),
          });
        }
        if (id !== fb) e.preventDefault?.();
        _open(loadFeedback, (m) => m.openFeedback(el));
      });
    }
  },
  null,
  () => _open(loadFeedback, (m) => m.trackOutreachReferralLanding(), _noop),
  null,
  () =>
    _ensureI18n().then(() =>
      loadFeedback()
        .then((m) => m.initSupportForms())
        .catch(_noop)
    ),
  () => initPwaBoot(loadPwa),
  () => {
    if (getActiveGameMetadata()?.gameId === 'lobby') {
      _mountStatsTrigger('lobby', _openLobbyStats);
      bootLazyModules([[_i18n(loadShortcuts), (m) => m.FootyShortcuts.init()]]);
    }
    mountSettingsTrigger();
    autoInitSuggestions();
    trackEvent('page_view');
    (_g.requestIdleCallback || setTimeout)(() =>
      bootLazyModules([[loadDelegatedAnalytics, (m) => m.initDelegatedAnalyticsTracking()]])
    );
  }
);
