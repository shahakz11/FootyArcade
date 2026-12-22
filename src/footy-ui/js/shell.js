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
  $id,
  enforceCanonicalDomain,
  isSpanishLocale,
  _tKey,
  createHeaderIconBtn,
  mountSettingsTrigger as _mountSettingsTrigger,
  mountFeedbackTrigger,
  initAccentColor,
  todayStr,
  prefersReducedMotion,
  scrollToElement,
  DISPLAY_PREFS_STORAGE_KEY,
  getDisplayMode,
  getDisplayPrefs,
  setDisplayPrefs,
  applyDisplayPrefs,
  remapEmojiGrid,
} from './core.js';
import { runtimeState } from './state.js';
import { GAMES_REGISTRY, isNewGame, getGamePuzzleNum } from './registry.js';
import { FootyAnnouncer, FootyDialog } from './accessibility.js';
import { toast } from './notifications.js';
import { FootyStorage } from './storage.js';
import { FootyConsent, initAnalyticsAndConsent } from './consent.js';
import {
  getUrlSource,
  getVisitorId,
  getSessionId,
  getActiveGameMetadata,
  replayOfflineTelemetryQueue,
  flushAnalyticsBatch,
  trackEvent,
  initDelegatedAnalyticsTracking,
  initLanguageSwitcher,
} from './analytics.js';
import { FootyDailyProgress, autoInitSuggestions } from './daily-progress.js';

if (import.meta.url) {
  runtimeState.entryScriptUrl = import.meta.url;
}

// Cached dynamic imports for on-demand modal/support/PWA modules
const _once = (fn) => {
  let p;
  return () => (p ??= fn());
};
const loadFeedback = _once(() => import('./feedback.js'));
const loadStats = _once(() => import('./stats.js'));
const loadSettings = _once(() => import('./settings.js'));
const loadPwa = _once(() => import('./pwa.js'));

const mountSettingsTrigger = () =>
  _mountSettingsTrigger((b) => loadSettings().then((m) => m.openSettingsModal(b)));

function mountLobbyStatsTrigger() {
  if (typeof document === 'undefined' || $id('stats-btn')) return;
  if (getActiveGameMetadata()?.gameId !== 'lobby') return;

  const isEs = isSpanishLocale();
  const statsBtn = createHeaderIconBtn(
    'stats-btn',
    'fa-header-stats-btn',
    _tKey('stats_btn_aria', isEs ? 'Ver estadísticas' : 'View statistics'),
    _tKey('stats_title', isEs ? 'Estadísticas' : 'Statistics'),
    'M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z',
    (b) => loadStats().then((m) => m.openStatsModal('lobby', b))
  );

  for (const [id, after] of [
    ['fa-settings-btn', 0],
    ['lang-switcher', 1],
    ['nav-back-lobby', 0],
  ]) {
    const anchor = $id(id);
    if (anchor?.parentNode) {
      anchor.parentNode.insertBefore(statsBtn, after ? anchor.nextSibling || null : anchor);
      return;
    }
  }
  const header = document.querySelector?.('header');
  if (!header) return;
  const target =
    header.querySelector?.(':scope > div:last-child, :scope > nav:last-child') || header;
  target.appendChild?.(statsBtn);
}

function initFootyShellRuntime(global) {
  if (enforceCanonicalDomain()) {
    return;
  }

  if (!runtimeState.delegatedTriggers && typeof document !== 'undefined') {
    runtimeState.delegatedTriggers = true;
    document.addEventListener?.('click', (e) => {
      const t = e?.target;
      const el = (t?.closest ? t : t?.parentNode)?.closest?.(
        '#fa-feedback-btn,[data-action="open-feedback"],#lobby-stats-btn,[data-action="open-lobby-stats"]'
      );
      if (!el) return;
      if (el.id === 'lobby-stats-btn' || el.getAttribute?.('data-action') === 'open-lobby-stats') {
        e.preventDefault?.();
        loadStats().then((m) => m.openStatsModal('lobby', el));
        return;
      }
      if (el.id !== 'fa-feedback-btn') e.preventDefault?.();
      loadFeedback().then((m) => m.openFeedback(el));
    });
  }

  const _bindLazy = (target, load, names) => {
    for (const name of names.split(',')) {
      target[name] = (...args) => load().then((m) => m[name](...args));
    }
  };

  // ────────────────────────────────────────────────────────
  // Public Shell API
  // ────────────────────────────────────────────────────────
  global.FootyUI = Object.assign(global.FootyUI || {}, {
    FootyAnnouncer,
    announce: (msg, politeness) => FootyAnnouncer.announce(msg, politeness),
    FootyDialog,
    FootyStorage,
    initAccentColor,
    isSpanishLocale,
    getUrlSource,
    getDisplayMode,
    replayOfflineTelemetryQueue,
    remapEmojiGrid,
    todayStr,
    toast,
    getActiveGameMetadata,
    flushAnalyticsBatch,
    trackEvent,
    getVisitorId,
    getSessionId,
    initLanguageSwitcher,
    DISPLAY_PREFS_STORAGE_KEY,
    getDisplayPrefs,
    setDisplayPrefs,
    applyDisplayPrefs,
    initDisplaySettings: mountSettingsTrigger,
    GAMES_REGISTRY,
    FootyDailyProgress,
    isNewGame,
    getGamePuzzleNum,
    prefersReducedMotion,
    scrollToElement,
    FootyConsent,
  });

  for (const [load, names] of [
    [
      loadFeedback,
      'openFeedback,submitFeedbackPayload,initContactForm,initReportBugForm,initSupportForms,trackOutreachReferralLanding',
    ],
    [
      loadStats,
      'initStatsModal,openStatsModal,closeStatsModal,computeGameStatsData,computeLobbyStatsData',
    ],
    [loadSettings, 'openSettingsModal,closeSettingsModal'],
    [loadPwa, 'initPWAInstall,showIOSInstallSheet,renderPWABanner'],
  ]) {
    _bindLazy(global.FootyUI, load, names);
  }

  global.FootyConsent = FootyConsent;

  // DOM Ready Shell Auto-initializations
  const _bootFootyShell = () => {
    FootyAnnouncer.init();
    initAnalyticsAndConsent();
    if (
      !FootyConsent.getConsent() &&
      /utm_medium=outreach_email/i.test(global.location?.search || '')
    ) {
      global.FootyUI.trackOutreachReferralLanding();
    }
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
    mountLobbyStatsTrigger();
    mountSettingsTrigger();
    autoInitSuggestions();
    trackEvent('page_view');
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _bootFootyShell);
  } else {
    _bootFootyShell();
  }
}

initFootyShellRuntime(window);
