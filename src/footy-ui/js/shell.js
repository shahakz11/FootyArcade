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

const _entryUrl = import.meta.url;
if (_entryUrl) {
  runtimeState.entryScriptUrl = _entryUrl;
}

// Cached dynamic imports for on-demand modal/support/PWA modules
const _g = globalThis;
const _noop = () => {};
const _i18n = () => window?.FootyI18n;
const _loadI18n = (kind, check) =>
  new Promise((res, rej) => {
    const d = document;
    if (!d?.head || !_g.HTMLScriptElement) return rej();
    const m = runtimeState.entryScriptUrl?.match(/^(.*\/)footy-shell\b[^?]*(\?[^#]*)?/);
    const ex = d.querySelector?.('script[src*="i18n-shell."]')?.getAttribute?.('src');
    const s = d.createElement('script');
    let done;
    const end = (ok) => {
      if (done) return;
      done = 1;
      clearTimeout(t);
      s.remove?.();
      (ok === 1 && (!check || check()) ? res : rej)();
    };
    const t = setTimeout(end, 3e3);
    s.src = ex
      ? ex.replace('i18n-shell.', `i18n-${kind}.`)
      : `${m?.[1] || '/games/'}footy-i18n-${kind}.${resolveActiveLocale()}.min.js${m?.[2] || ''}`;
    s.async = 1;
    s.onload = () => end(1);
    s.onerror = end;
    d.head.appendChild(s);
  });
const _loadShell = _once(() => _loadI18n('shell', _i18n));
const _loadModals = _once(() => _loadI18n('modals'));
const _ensureI18n = async () => {
  if (!_i18n()) await _loadShell().catch(_noop);
  const i = _i18n();
  if (
    i &&
    !i.TRANSLATIONS?.[resolveActiveLocale()]?.feedback_submit_btn &&
    _g.navigator?.onLine !== false
  )
    await _loadModals().catch(_noop);
};
const _withI18n = (p) => Promise.all([p, _ensureI18n()]).then(([m]) => m);
const _open = (load, fn, err = notifyLoadError) => _withI18n(load()).then(fn, err);
runtimeState._loadDialog = _once(() => import('./dialog.js'));
runtimeState._loadConsentUi = _once(() => import('./consent-ui.js'));
const loadFeedback = _once(() => import('./feedback.js'));
const loadStats = _once(() => import('./stats.js'));
const loadSettings = _once(() => import('./settings.js'));
const loadPwa = _once(() => import('./pwa.js'));
const loadLeaderboard = _once(() => _withI18n(import('./leaderboard.js')));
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
    }
    mountSettingsTrigger();
    autoInitSuggestions();
    trackEvent('page_view');
    (_g.requestIdleCallback || setTimeout)(() =>
      bootLazyModules([[loadDelegatedAnalytics, (m) => m.initDelegatedAnalyticsTracking()]])
    );
  }
);
