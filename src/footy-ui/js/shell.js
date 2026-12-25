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
  mountStatsTrigger as _mountStatsTrigger,
  mountSettingsTrigger as _mountSettingsTrigger,
} from './core.js';
import { runtimeState } from './state.js';
import { notifyLoadError } from './notifications.js';
import { getActiveGameMetadata, trackEvent } from './analytics.js';
import { autoInitSuggestions } from './daily-progress.js';
import { ensurePwaPromptBuffer, initPwaBoot } from './pwa-prompt-buffer.js';
import {
  ARCADE_STREAK_STORAGE_KEY,
  STREAK_MILESTONES,
  getArcadeStreakState,
  computeArcadeStreakMetrics,
  recordArcadeDailyPlay,
  recordYesterdayRepair,
  isStreakRiskDismissedToday,
  dismissStreakRiskBanner,
  clearStorageCache,
} from './storage.js';
import {
  exportBackupPayload,
  encodeBackupCode,
  decodeBackupCode,
  parseAndValidateBackup,
  restoreBackup,
  downloadBackupJson,
  isAllowedBackupKey,
} from './backup.js';
import { bootstrapFootyRuntime } from './runtime-bootstrap.js';

ensurePwaPromptBuffer();

if (import.meta.url) {
  runtimeState.entryScriptUrl = import.meta.url;
}

// Cached dynamic imports for on-demand modal/support/PWA modules
const _noop = () => {};
const _open = (load, fn) => load().then(fn, notifyLoadError);
const loadFeedback = _once(() => import('./feedback.js'));
const loadStats = _once(() => import('./stats.js'));
const loadSettings = _once(() => import('./settings.js'));
const loadPwa = _once(() => import('./pwa.js'));
const loadLeaderboard = _once(() => import('./leaderboard.js'));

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
    ARCADE_STREAK_STORAGE_KEY,
    STREAK_MILESTONES,
    getArcadeStreakState,
    computeArcadeStreakMetrics,
    recordArcadeDailyPlay,
    recordYesterdayRepair,
    isStreakRiskDismissedToday,
    dismissStreakRiskBanner,
    clearStorageCache,
    exportBackupPayload,
    encodeBackupCode,
    decodeBackupCode,
    parseAndValidateBackup,
    restoreBackup,
    downloadBackupJson,
    isAllowedBackupKey,
  },
  [
    [
      loadFeedback,
      'openFeedback,submitFeedbackPayload,initContactForm,initReportBugForm,initSupportForms,trackOutreachReferralLanding',
    ],
    [loadStats, 'openStatsModal,closeStatsModal,computeGameStatsData,computeLobbyStatsData'],
    [loadSettings, 'openSettingsModal,closeSettingsModal,formatLocalUtcResetTime'],
    [loadPwa, 'initPWAInstall,showIOSInstallSheet,renderPWABanner'],
    [
      loadLeaderboard,
      'getLeaderboardApiUrl,sanitizeLeaderboardNickname,getLeaderboardParticipantId,getDailyLeaderboardNickname,setDailyLeaderboardNickname,normalizeDailyGameScore,collectTodayDailyLeaderboardEntries,fetchDailyLeaderboard,submitDailyLeaderboardScores,syncOptedInDailyScores,openDailyLeaderboardModal,closeDailyLeaderboardModal,initLobbyLeaderboard,renderPostGameLeaderboardCard,_resetDailyLeaderboardStateForTest',
    ],
  ],
  () => {
    if (!runtimeState.delegatedTriggers && typeof document !== 'undefined') {
      runtimeState.delegatedTriggers = true;
      document.addEventListener?.('click', (e) => {
        const t = e?.target;
        const el = (t?.closest ? t : t?.parentNode)?.closest?.(
          '#fa-feedback-btn,[data-action="open-feedback"],#lobby-stats-btn,[data-action="open-lobby-stats"]'
        );
        if (!el) return;
        if (
          el.id === 'lobby-stats-btn' ||
          el.getAttribute?.('data-action') === 'open-lobby-stats'
        ) {
          e.preventDefault?.();
          _open(loadStats, (m) => m.openStatsModal('lobby', el));
          return;
        }
        if (el.id !== 'fa-feedback-btn') e.preventDefault?.();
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
  }
);
