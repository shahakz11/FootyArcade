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
  resolveActiveLocale,
  mountStatsTrigger as _mountStatsTrigger,
  mountSettingsTrigger as _mountSettingsTrigger,
} from './core.js';
import { runtimeState } from './state.js';
import { notifyLoadError } from './notifications.js';
import { getActiveGameMetadata, trackEvent } from './analytics.js';
import { autoInitSuggestions } from './daily-progress.js';
import { ensurePwaPromptBuffer, initPwaBoot } from './pwa-prompt-buffer.js';
import { bootstrapFootyRuntime } from './runtime-bootstrap.js';

ensurePwaPromptBuffer();

if (import.meta.url) {
  runtimeState.entryScriptUrl = import.meta.url;
}

// Cached dynamic imports for on-demand modal/support/PWA modules
const _noop = () => {};
const _doc = () => (typeof document < 'u' ? document : null);
const _i18n = () => window?.FootyI18n;
const _loadI18n = (kind, check) =>
  new Promise((res, rej) => {
    const d = _doc();
    if (!d?.head || typeof HTMLScriptElement > 'u') return rej();
    const m = runtimeState.entryScriptUrl?.match(/^(.*\/)footy-shell(?:\.min)?\.js(\?[^#]*)?/);
    const ex = d.querySelector?.('script[src*="footy-i18n-shell."]')?.getAttribute?.('src');
    const src = ex
      ? ex.replace('i18n-shell.', `i18n-${kind}.`)
      : `${m ? m[1] : '/games/'}footy-i18n-${kind}.${resolveActiveLocale()}.min.js${m?.[2] || ''}`;
    const s = d.createElement('script');
    let done;
    const end = (ok) => {
      if (done) return;
      done = 1;
      clearTimeout(t);
      s.remove?.();
      (ok === 1 && (!check || check()) ? res : rej)(_i18n());
    };
    const t = setTimeout(end, 3e3);
    s.src = src;
    s.async = true;
    s.onload = () => end(1);
    s.onerror = end;
    d.head.appendChild(s);
  });
const _ensureI18n = _once(() =>
  (_i18n() ? Promise.resolve() : _loadI18n('shell', _i18n).catch(_noop)).then(
    () =>
      _i18n()?.TRANSLATIONS?.[resolveActiveLocale()]?.feedback_submit_btn ||
      _loadI18n('modals').catch(_noop)
  )
);
const _open = (load, fn) =>
  Promise.all([load(), _ensureI18n()]).then(([m]) => fn(m), notifyLoadError);
runtimeState._loadDialog = _once(() => import('./dialog.js'));
runtimeState._loadConsentUi = _once(() => import('./consent-ui.js'));
const loadFeedback = _once(() => import('./feedback.js'));
const loadStats = _once(() => import('./stats.js'));
const loadSettings = _once(() => import('./settings.js'));
const loadPwa = _once(() => import('./pwa.js'));
const loadLeaderboard = _once(() => import('./leaderboard.js'));
const loadDelegatedAnalytics = _once(() => import('./delegated-analytics.js'));

const mountSettingsTrigger = () =>
  _mountSettingsTrigger((b) => _open(loadSettings, (m) => m.openSettingsModal(b)));
const _openLobbyStats = (el, o) => _open(loadStats, (m) => m.openStatsModal('lobby', el, o));

bootstrapFootyRuntime(
  window,
  {
    initDisplaySettings: mountSettingsTrigger,
  },
  [
    [
      _once(() => import('./daily-scorecard-share.js')),
      'buildDailyScorecardUrl,buildDailyScorecardText,copyScorecardText,shareDailyScorecard,resolveScorecardImageUrl,loadScorecardImageModule,shareDailyScorecardImage',
    ],
    [
      loadFeedback,
      'openFeedback,submitFeedbackPayload,initContactForm,initReportBugForm,initSupportForms,trackOutreachReferralLanding',
    ],
    [
      loadStats,
      'openStatsModal,closeStatsModal,computeGameStatsData,computeLobbyStatsData,ensureMilestonesBackfilled,getTrophyShelfData,shareMilestoneCard',
    ],
    [loadSettings, 'openSettingsModal,closeSettingsModal,trackPushLanding'],
    [
      loadPwa,
      'initPWAInstall,showIOSInstallSheet,renderPWABanner,triggerManualPWAInstall,getPWAInstallState',
    ],
    [
      loadLeaderboard,
      'getLeaderboardApiUrl,sanitizeLeaderboardNickname,normalizePrivateLeagueCode,sanitizePrivateLeagueName,getLeaderboardParticipantId,getDailyLeaderboardNickname,setDailyLeaderboardNickname,getJoinedPrivateLeagues,saveJoinedPrivateLeagues,getSelectedLeaderboardScope,setSelectedLeaderboardScope,buildPrivateLeagueInviteUrl,buildPrivateLeagueShareText,buildPrivateLeagueInviteText,normalizeDailyGameScore,collectTodayDailyLeaderboardEntries,fetchDailyLeaderboard,submitDailyLeaderboardScores,createPrivateLeague,joinPrivateLeague,leavePrivateLeague,syncOptedInDailyScores,replayPendingDailyLeaderboardSync,buildGlobalLeaderboardUrl,buildGlobalLeaderboardShareText,buildGlobalLeaderboardInviteText,buildGlobalLeaderboardScorecardPayload,shareGlobalLeaderboardRankText,shareGlobalLeaderboardRankWhatsApp,sharePrivateLeagueInviteWhatsApp,shareGlobalLeaderboardRankImage,inviteFriendsToLeaderboard,openDailyLeaderboardModal,closeDailyLeaderboardModal,initLobbyLeaderboard,renderPostGameLeaderboardCard,_resetDailyLeaderboardStateForTest',
    ],
  ],
  () => {
    const d = _doc();
    if (!runtimeState.delegatedTriggers && d) {
      runtimeState.delegatedTriggers = true;
      d.addEventListener?.('click', (e) => {
        const t = e?.target;
        const el = (t?.closest ? t : t?.parentNode)?.closest?.(
          '#fa-feedback-btn,[data-action="open-feedback"],#lobby-stats-btn,[data-action="open-lobby-stats"],[data-action="open-trophy-shelf"]'
        );
        if (!el) return;
        const id = el.id,
          ga = (k) => el.getAttribute?.(k),
          a = ga('data-action'),
          tr = a === 'open-trophy-shelf',
          lb = id === 'lobby-stats-btn';
        if (lb || a === 'open-lobby-stats' || tr) {
          e.preventDefault?.();
          const ds = el.dataset,
            view = tr ? 'trophies' : ds?.view,
            entrySource =
              ds?.entrySource ||
              ga('data-entry-source') ||
              (tr ? 'trophy_shelf_trigger' : `lobby_stats_${lb ? 'btn' : 'trigger'}`);
          return _openLobbyStats(el, { ...(view && { view }), entrySource });
        }
        if (id !== 'fa-feedback-btn') e.preventDefault?.();
        _open(loadFeedback, (m) => m.openFeedback(el));
      });
    }
  },
  null,
  () =>
    loadFeedback()
      .then((m) => m.trackOutreachReferralLanding())
      .catch(_noop),
  null,
  () =>
    loadFeedback()
      .then((m) => m.initSupportForms())
      .catch(_noop),
  () => initPwaBoot(loadPwa),
  () => {
    if (getActiveGameMetadata()?.gameId === 'lobby') {
      _mountStatsTrigger('lobby', _openLobbyStats);
    }
    mountSettingsTrigger();
    autoInitSuggestions();
    trackEvent('page_view');
    const start = () =>
      bootLazyModules([[loadDelegatedAnalytics, (m) => m.initDelegatedAnalyticsTracking()]]);
    if (typeof requestIdleCallback < 'u') requestIdleCallback(start);
    else setTimeout(start, 1);
  }
);
