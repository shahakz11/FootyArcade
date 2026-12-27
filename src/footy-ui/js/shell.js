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
  $el,
  _once,
  bootLazyModules,
  isSpanishLocale,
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
const _resolveShellI18nSrc = () => {
  const existing =
    typeof document !== 'undefined' &&
    document.querySelector?.('script[src*="footy-i18n-shell."]')?.getAttribute?.('src');
  if (existing) return existing;
  const lang = isSpanishLocale() ? 'es' : 'en';
  const base = runtimeState.entryScriptUrl;
  if (base) {
    const m = base.match(/^(.*\/)footy-shell(?:\.min)?\.js(\?[^#]*)?/);
    if (m) return `${m[1]}footy-i18n-shell.${lang}.min.js${m[2] || ''}`;
  }
  return `/games/footy-i18n-shell.${lang}.min.js`;
};
const loadShellI18n = _once(
  () =>
    new Promise((resolve, reject) => {
      if (window.FootyI18n) return resolve(window.FootyI18n);
      if (typeof document > 'u' || !document.head || typeof HTMLScriptElement > 'u')
        return reject(new Error('i18n_unavailable'));
      const s = $el('script');
      let done = false;
      const finish = (ok, err) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        s.remove?.();
        if (ok && window.FootyI18n) resolve(window.FootyI18n);
        else reject(new Error(`i18n_${err}`));
      };
      const timer = setTimeout(() => finish(0, 'timeout'), 3000);
      s.src = _resolveShellI18nSrc();
      s.async = true;
      s.onload = () => finish(1, 'missing');
      s.onerror = () => finish(0, 'load_failed');
      document.head.appendChild(s);
    })
);
const _ensureShellI18n = () =>
  window.FootyI18n ? Promise.resolve(window.FootyI18n) : loadShellI18n().catch(_noop);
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

const mountLobbyStatsTrigger = () => {
  if (getActiveGameMetadata()?.gameId === 'lobby') {
    _mountStatsTrigger('lobby', (b) => _open(loadStats, (m) => m.openStatsModal('lobby', b)));
  }
};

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
    [loadSettings, 'openSettingsModal,closeSettingsModal'],
    [
      loadPwa,
      'initPWAInstall,showIOSInstallSheet,renderPWABanner,triggerManualPWAInstall,getPWAInstallState',
    ],
    [
      loadLeaderboard,
      'getLeaderboardApiUrl,sanitizeLeaderboardNickname,normalizePrivateLeagueCode,sanitizePrivateLeagueName,getLeaderboardParticipantId,getDailyLeaderboardNickname,setDailyLeaderboardNickname,getJoinedPrivateLeagues,saveJoinedPrivateLeagues,getSelectedLeaderboardScope,setSelectedLeaderboardScope,buildPrivateLeagueInviteUrl,buildPrivateLeagueShareText,buildPrivateLeagueInviteText,normalizeDailyGameScore,collectTodayDailyLeaderboardEntries,fetchDailyLeaderboard,submitDailyLeaderboardScores,createPrivateLeague,joinPrivateLeague,leavePrivateLeague,syncOptedInDailyScores,buildGlobalLeaderboardUrl,buildGlobalLeaderboardShareText,buildGlobalLeaderboardInviteText,buildGlobalLeaderboardScorecardPayload,shareGlobalLeaderboardRankText,shareGlobalLeaderboardRankWhatsApp,sharePrivateLeagueInviteWhatsApp,shareGlobalLeaderboardRankImage,inviteFriendsToLeaderboard,openDailyLeaderboardModal,closeDailyLeaderboardModal,initLobbyLeaderboard,renderPostGameLeaderboardCard,_resetDailyLeaderboardStateForTest',
    ],
  ],
  () => {
    if (!runtimeState.delegatedTriggers && typeof document !== 'undefined') {
      runtimeState.delegatedTriggers = true;
      document.addEventListener?.('click', (e) => {
        const t = e?.target;
        const el = (t?.closest ? t : t?.parentNode)?.closest?.(
          '#fa-feedback-btn,[data-action="open-feedback"],#lobby-stats-btn,[data-action="open-lobby-stats"],[data-action="open-trophy-shelf"]'
        );
        if (!el) return;
        const id = el.id,
          action = el.getAttribute?.('data-action'),
          isTrophy = action === 'open-trophy-shelf';
        if (id === 'lobby-stats-btn' || action === 'open-lobby-stats' || isTrophy) {
          e.preventDefault?.();
          const ds = el.dataset;
          const view = isTrophy ? 'trophies' : ds?.view || undefined;
          const entrySource =
            ds?.entrySource ||
            el.getAttribute?.('data-entry-source') ||
            (isTrophy
              ? 'trophy_shelf_trigger'
              : id === 'lobby-stats-btn'
                ? 'lobby_stats_btn'
                : 'lobby_stats_trigger');
          return _open(loadStats, (m) =>
            m.openStatsModal('lobby', el, { ...(view ? { view } : {}), entrySource })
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
    mountLobbyStatsTrigger();
    mountSettingsTrigger();
    autoInitSuggestions();
    trackEvent('page_view');
    const run = () =>
      bootLazyModules([[loadDelegatedAnalytics, (m) => m.initDelegatedAnalyticsTracking()]]);
    window.requestIdleCallback?.(run, { timeout: 2000 }) ?? setTimeout(run, 1);
  }
);
