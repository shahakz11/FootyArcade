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
  getLocale,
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
const loadShellI18n = _once(
  () =>
    new Promise((resolve, reject) => {
      const d = _doc();
      if (window?.FootyI18n) return resolve(window.FootyI18n);
      if (!d?.head || typeof HTMLScriptElement > 'u') return reject();
      const s = d.createElement('script');
      let done;
      const finish = (ok) => {
        if (done) return;
        done = 1;
        clearTimeout(timer);
        s.remove?.();
        ok && window?.FootyI18n ? resolve(window.FootyI18n) : reject();
      };
      const timer = setTimeout(finish, 3000);
      const m = runtimeState.entryScriptUrl?.match(/^(.*\/)footy-shell(?:\.min)?\.js(\?[^#]*)?/);
      s.src =
        d.querySelector?.('script[src*="footy-i18n-shell."]')?.getAttribute?.('src') ||
        `${m ? m[1] : '/games/'}footy-i18n-shell.${getLocale()}.min.js${m?.[2] || ''}`;
      s.async = true;
      s.onload = () => finish(1);
      s.onerror = () => finish(0);
      d.head.appendChild(s);
    })
);
const _ensureShellI18n = () =>
  window?.FootyI18n ? Promise.resolve(window.FootyI18n) : loadShellI18n().catch(_noop);
const _open = (load, fn) =>
  Promise.all([load(), _ensureShellI18n()]).then(([m]) => fn(m), notifyLoadError);
const loadFeedback = _once(() => import('./feedback.js'));
const loadStats = _once(() => import('./stats.js'));
const loadSettings = _once(() => import('./settings.js'));
const loadPwa = _once(() => import('./pwa.js'));
const loadLeaderboard = _once(() => import('./leaderboard.js'));
const loadDelegatedAnalytics = _once(() => import('./delegated-analytics.js'));

const mountSettingsTrigger = () =>
  _mountSettingsTrigger((b) => _open(loadSettings, (m) => m.openSettingsModal(b)));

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
          isLobbyBtn = id === 'lobby-stats-btn',
          action = el.getAttribute?.('data-action'),
          isTrophy = action === 'open-trophy-shelf';
        if (isLobbyBtn || action === 'open-lobby-stats' || isTrophy) {
          e.preventDefault?.();
          const ds = el.dataset;
          const view = isTrophy ? 'trophies' : ds?.view;
          const entrySource =
            ds?.entrySource ||
            el.getAttribute?.('data-entry-source') ||
            (isTrophy
              ? 'trophy_shelf_trigger'
              : isLobbyBtn
                ? 'lobby_stats_btn'
                : 'lobby_stats_trigger');
          return _open(loadStats, (m) =>
            m.openStatsModal('lobby', el, view ? { view, entrySource } : { entrySource })
          );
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
      _mountStatsTrigger('lobby', (b) => _open(loadStats, (m) => m.openStatsModal('lobby', b)));
    }
    mountSettingsTrigger();
    autoInitSuggestions();
    trackEvent('page_view');
    const start = () =>
      bootLazyModules([[loadDelegatedAnalytics, (m) => m.initDelegatedAnalyticsTracking()]]);
    if (typeof requestIdleCallback < 'u') requestIdleCallback(start, { timeout: 2000 });
    else setTimeout(start, 1);
  }
);
