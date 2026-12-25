// Global Daily & Weekly Arcade Leaderboard (zero sign-up via fa_oc_participant_id)
import {
  $id,
  $el,
  isSpanishLocale,
  uiT,
  escapeStatsHtml,
  todayStr,
  getDisplayPrefs,
  FEEDBACK_WEBHOOK_URL,
} from './core.js';
import { FootyDialog, setFieldInvalid } from './accessibility.js';
import { toast } from './notifications.js';
import { GAMES_REGISTRY } from './registry.js';
import { trackEvent } from './analytics.js';

export const DAILY_LEADERBOARD_PARTICIPANT_KEY = 'fa_oc_participant_id';
export const DAILY_LEADERBOARD_NICKNAME_KEY = 'fa_daily_lb_nickname';

// Keep in sync with OPEN_CHALLENGE_GAME_RULES in google-apps-script.js
export const DAILY_LEADERBOARD_GAME_RULES = {
  top_transfers: { maxScore: 10 },
  transfer_destination: { maxScore: 10 },
  top_scorers: { maxScore: 10 },
  club_connect: { maxScore: 5, lowerIsBetter: true },
  player_chain: { maxScore: 8 },
  played_with: { maxScore: 5 },
  passport_fc: { maxScore: 6 },
  this_and_that: { maxScore: 12 },
  anyone_but: { maxScore: 60 },
  linem_up: { maxScore: 11 },
  teammates: { maxScore: 10 },
  more_or_less: { maxScore: 10 },
};

export const DAILY_LEADERBOARD_GAME_MAX_SCORES = {
  top_transfers: 10,
  transfer_destination: 10,
  top_scorers: 10,
  club_connect: 5,
  player_chain: 8,
  played_with: 5,
  passport_fc: 6,
  this_and_that: 12,
  anyone_but: 60,
  linem_up: 11,
  teammates: 10,
  more_or_less: 10,
};

const _state = {
  period: 'daily',
  snapshots: { daily: null, weekly: null },
  loading: { daily: false, weekly: false },
  errors: { daily: null, weekly: null },
  lobbyBound: false,
  modalSearch: '',
  modalFocusNickname: false,
  lastLang: null,
  searchTimer: null,
  searchTracked: false,
};

const SEARCH_DEBOUNCE_MS = 400;

function _clearSearchTimer() {
  if (_state.searchTimer !== null) {
    if (typeof clearTimeout === 'function') clearTimeout(_state.searchTimer);
    _state.searchTimer = null;
  }
}

function _classifyLeaderboardError(res) {
  if (!res) return 'network_error';
  if (res.status === 'rate_limited') return 'rate_limited';
  if (
    res.code === 'invalid_nickname' ||
    res.code === 'http_error' ||
    res.code === 'invalid_payload' ||
    res.code === 'fetch_unavailable' ||
    res.code === 'network_error'
  ) {
    return res.code;
  }
  const msg = String(res.message || '');
  if (/^HTTP\s+\d+/.test(msg)) return 'http_error';
  if (msg === 'Invalid response') return 'invalid_payload';
  if (msg === 'Fetch unavailable') return 'fetch_unavailable';
  if (msg === 'Network error') return 'network_error';
  return res.status === 'error' ? 'server_error' : 'network_error';
}

function _getLang(explicitLang) {
  if (explicitLang === 'es' || explicitLang === 'en') return explicitLang;
  if (_state.lastLang === 'es' || _state.lastLang === 'en') return _state.lastLang;
  return isSpanishLocale() ? 'es' : 'en';
}

function _t(key, fallbackEn, fallbackEs, vars, lang) {
  const resolvedLang = _getLang(lang);
  const isEs = resolvedLang === 'es';
  const fallback = isEs ? fallbackEs : fallbackEn;
  let text =
    typeof FootyI18n !== 'undefined' && typeof FootyI18n.tr === 'function'
      ? FootyI18n.tr(key, fallback, vars, resolvedLang)
      : uiT(key, fallback);
  if (vars && typeof vars === 'object') {
    Object.entries(vars).forEach(([k, v]) => {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    });
  }
  return text;
}

function _fmtNum(n, lang) {
  const num = Number(n) || 0;
  try {
    return num.toLocaleString(_getLang(lang) === 'es' ? 'es-ES' : 'en-US');
  } catch (_) {
    return String(num);
  }
}

let _lbScorecardPromise = null;

function _resolveLbScorecardImageUrl() {
  if (typeof window !== 'undefined' && window.location?.pathname) {
    const p = String(window.location.pathname);
    if (p.startsWith('/es/')) return '../games/footy-scorecard-image.min.js';
  }
  return '/games/footy-scorecard-image.min.js';
}

function _loadLbScorecardImage(customLoader) {
  if (typeof customLoader === 'function') return Promise.resolve(customLoader());
  if (typeof globalThis !== 'undefined' && globalThis.FootyScorecardImage) {
    return Promise.resolve(globalThis.FootyScorecardImage);
  }
  const url = _resolveLbScorecardImageUrl();
  return (_lbScorecardPromise ??= import(url).catch((err) => {
    _lbScorecardPromise = null;
    throw err;
  }));
}

async function _copyTextFallback(text, navObj) {
  const nav = navObj || (typeof navigator !== 'undefined' ? navigator : null);
  try {
    if (nav?.clipboard?.writeText) {
      await nav.clipboard.writeText(text);
      return true;
    }
  } catch (_) {}
  try {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute?.('readonly', '');
      if (ta.style) {
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
      }
      document.body?.appendChild?.(ta);
      ta.select?.();
      const ok = Boolean(document.execCommand?.('copy'));
      ta.remove?.();
      return ok;
    }
  } catch (_) {}
  return false;
}

export function buildGlobalLeaderboardUrl(lang, utmSource = 'share', period = 'daily') {
  const resolvedLang = _getLang(lang);
  const safePeriod = period === 'weekly' ? 'weekly' : 'daily';
  const safeSource = String(utmSource || 'share')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  const base = resolvedLang === 'es' ? 'https://playmaker.best/es/' : 'https://playmaker.best/';
  const campaign =
    safeSource === 'invite' ? 'global_leaderboard_invite' : `global_leaderboard_${safePeriod}`;
  return `${base}?utm_source=${encodeURIComponent(safeSource || 'share')}&utm_medium=social_share&utm_campaign=${encodeURIComponent(campaign)}#fa-daily-leaderboard-section`;
}

export function buildGlobalLeaderboardShareText(snapshot, opts = {}) {
  const lang = _getLang(opts.lang);
  const isEs = lang === 'es';
  const period = opts.period === 'weekly' || snapshot?.period === 'weekly' ? 'weekly' : 'daily';
  const isWeekly = period === 'weekly';
  const maxGames = snapshot?.maxGames || (isWeekly ? 84 : 12);
  const me = opts.me || snapshot?.me;
  const utmSource = opts.utmSource || 'share';
  const url = opts.url || buildGlobalLeaderboardUrl(lang, utmSource, period);

  if (!me) {
    return buildGlobalLeaderboardInviteText({ lang, period, url });
  }

  const pts = _fmtNum(me.totalPoints, lang);
  const games = `${me.gamesCompleted}/${maxGames}`;
  const periodLabel = isWeekly
    ? isEs
      ? 'Clasificación Semanal'
      : 'Weekly Leaderboard'
    : isEs
      ? 'Clasificación Diaria'
      : 'Daily Leaderboard';
  const headline = isEs ? `🏆 Playmaker · ${periodLabel}` : `🏆 Playmaker · ${periodLabel}`;
  const statsLine = isEs
    ? `Puesto #${me.rank} · ${pts} pts (${games} juegos)`
    : `Ranked #${me.rank} · ${pts} pts (${games} games)`;
  const ctaLine = isEs ? '¿Puedes superar mi puesto global?' : 'Can you beat my global rank?';
  return `${headline}\n${statsLine}\n${ctaLine}\n🔗 ${url}`;
}

export function buildGlobalLeaderboardInviteText(opts = {}) {
  const lang = _getLang(opts.lang);
  const isEs = lang === 'es';
  const period = opts.period === 'weekly' ? 'weekly' : 'daily';
  const url = opts.url || buildGlobalLeaderboardUrl(lang, 'invite', period);
  return isEs
    ? `⚽ ¡Compite conmigo en los 12 juegos diarios de fútbol de Playmaker y sube a la Clasificación Global!\n🔗 ${url}`
    : `⚽ Play all 12 daily football trivia games on Playmaker and climb the Global Leaderboard!\n🔗 ${url}`;
}

export function buildGlobalLeaderboardScorecardPayload(snapshot, opts = {}) {
  const lang = _getLang(opts.lang);
  const period = opts.period === 'weekly' || snapshot?.period === 'weekly' ? 'weekly' : 'daily';
  const isWeekly = period === 'weekly';
  const maxGames = snapshot?.maxGames || (isWeekly ? 84 : 12);
  const entries = Array.isArray(snapshot?.entries) ? snapshot.entries.slice(0, 5) : [];
  const me = opts.me || snapshot?.me || null;
  const utcDate = snapshot?.utcDate || opts.utcDate || todayStr();

  return {
    period,
    utcDate,
    maxGames,
    totalPlayers:
      typeof snapshot?.totalPlayers === 'number' ? snapshot.totalPlayers : entries.length,
    entries: entries.map((r, i) => ({
      rank: Number(r.rank) || i + 1,
      nickname: r.nickname || '',
      gamesCompleted: Number(r.gamesCompleted) || 0,
      totalPoints: Number(r.totalPoints) || 0,
      isMe: Boolean(r.isMe),
    })),
    me: me
      ? {
          rank: Number(me.rank) || 1,
          nickname: me.nickname || '',
          gamesCompleted: Number(me.gamesCompleted) || 0,
          totalPoints: Number(me.totalPoints) || 0,
          isMe: true,
        }
      : null,
    lang,
    displayPrefs: opts.displayPrefs || getDisplayPrefs(),
  };
}

export async function shareGlobalLeaderboardRankText(opts = {}) {
  const lang = _getLang(opts.lang);
  const isEs = lang === 'es';
  const period = opts.period || _state.period;
  const snapshot = opts.snapshot || _state.snapshots[period];
  const shareSurface = opts.shareSurface || 'lb_card';
  const url = opts.url || buildGlobalLeaderboardUrl(lang, 'copy', period);
  const text = buildGlobalLeaderboardShareText(snapshot, { lang, period, url, utmSource: 'copy' });
  const title = isEs ? 'Playmaker · Clasificación Global' : 'Playmaker · Global Leaderboard';
  const nav = opts.navigatorObj || (typeof navigator !== 'undefined' ? navigator : null);

  let method;
  if (typeof nav?.share === 'function') {
    try {
      await nav.share({ title, text, url });
      method = 'web_share';
    } catch (err) {
      if (err?.name === 'AbortError') {
        trackEvent('daily_leaderboard_shared', {
          locale: lang,
          value: period,
          share_channel: 'text',
          share_surface: shareSurface,
          method: 'native_share_cancelled',
          extraDetails: `period: ${period} | share_channel: text | share_surface: ${shareSurface}`,
        });
        return { method: 'cancelled', text };
      }
      const copied = await _copyTextFallback(text, nav);
      method = copied ? 'clipboard' : 'failed';
    }
  } else {
    const copied = await _copyTextFallback(text, nav);
    method = copied ? 'clipboard' : 'failed';
  }

  if (method === 'clipboard') {
    toast(
      _t(
        'lb_share_copied',
        'Rank copied! Share it with friends.',
        '¡Puesto copiado! Compártelo con tus amigos.',
        null,
        lang
      ),
      'success'
    );
  } else if (method === 'failed') {
    toast(
      _t(
        'lb_share_error',
        'Could not copy right now. Please try again.',
        'No se pudo copiar ahora mismo. Inténtalo de nuevo.',
        null,
        lang
      ),
      'error'
    );
  }

  trackEvent('daily_leaderboard_shared', {
    locale: lang,
    value: period,
    share_channel: 'text',
    share_surface: shareSurface,
    method,
    shareUrl: url,
    extraDetails: `period: ${period} | share_channel: text | share_surface: ${shareSurface}`,
  });

  return { method, text, url };
}

export function shareGlobalLeaderboardRankWhatsApp(opts = {}) {
  const lang = _getLang(opts.lang);
  const period = opts.period || _state.period;
  const snapshot = opts.snapshot || _state.snapshots[period];
  const shareSurface = opts.shareSurface || 'lb_card';
  const url = opts.url || buildGlobalLeaderboardUrl(lang, 'whatsapp', period);
  const text = buildGlobalLeaderboardShareText(snapshot, {
    lang,
    period,
    url,
    utmSource: 'whatsapp',
  });
  const waUrl = `https://wa.me/?text=${encodeURIComponent(text)}`;

  trackEvent('daily_leaderboard_shared', {
    locale: lang,
    value: period,
    share_channel: 'whatsapp',
    share_surface: shareSurface,
    method: 'whatsapp',
    shareUrl: url,
    extraDetails: `period: ${period} | share_channel: whatsapp | share_surface: ${shareSurface}`,
  });

  const openFn = opts.openImpl || (typeof window !== 'undefined' ? window.open : null);
  openFn?.(waUrl, '_blank', 'noopener,noreferrer');
  return { method: 'whatsapp', text, url, waUrl };
}

export async function shareGlobalLeaderboardRankImage(opts = {}) {
  const lang = _getLang(opts.lang);
  const isEs = lang === 'es';
  const period = opts.period || _state.period;
  const snapshot = opts.snapshot || _state.snapshots[period];
  const shareSurface = opts.shareSurface || 'lb_card';
  const url = opts.url || buildGlobalLeaderboardUrl(lang, 'image', period);
  const payload = buildGlobalLeaderboardScorecardPayload(snapshot, {
    lang,
    period,
    displayPrefs: opts.displayPrefs,
  });
  const dateTag = payload.utcDate || todayStr();
  const filename = `playmaker-leaderboard-${period}-${dateTag}.png`;
  const title = isEs
    ? `Playmaker · Clasificación ${period === 'weekly' ? 'Semanal' : 'Diaria'}`
    : `Playmaker · ${period === 'weekly' ? 'Weekly' : 'Daily'} Leaderboard`;
  const text = buildGlobalLeaderboardShareText(snapshot, {
    lang,
    period,
    url,
    utmSource: 'image',
  });

  const trackImg = (method, extra = {}) => {
    trackEvent('daily_leaderboard_shared', {
      locale: lang,
      value: period,
      share_channel: 'image',
      share_surface: shareSurface,
      method,
      shareUrl: url,
      extraDetails: `period: ${period} | share_channel: image | share_surface: ${shareSurface}`,
      ...extra,
    });
  };
  const errToast = () =>
    toast(
      _t(
        'lb_png_error',
        'Could not create PNG card right now.',
        'No se pudo crear la tarjeta PNG ahora mismo.',
        null,
        lang
      ),
      'error'
    );

  try {
    const renderer = await _loadLbScorecardImage(opts.loadRenderer);
    const result = await renderer.renderAndShareGlobalLeaderboardScorecard(payload, {
      filename,
      title,
      text,
      canvasFactory: opts.canvasFactory,
      navigatorObj: opts.navigatorObj,
      FileCtor: opts.FileCtor,
      downloadImpl: opts.downloadImpl,
    });

    if (result.method === 'web_share_image' || result.method === 'cancelled') {
      trackImg(result.method === 'cancelled' ? 'native_share_cancelled' : result.method);
    } else if (result.downloaded === false) {
      errToast();
      trackImg('image_download_failed', { outcome_reason: 'download_unavailable' });
    } else {
      toast(_t('lb_png_saved', 'Rank PNG saved!', '¡Tarjeta PNG guardada!', null, lang), 'success');
      trackImg('image_download');
    }
    return result;
  } catch (err) {
    const outcome_reason =
      String(err?.name || 'unknown_error')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 48) || 'unknown_error';
    errToast();
    trackImg('image_error', { outcome_reason });
    return { method: 'error', error: err };
  }
}

export async function inviteFriendsToLeaderboard(opts = {}) {
  const lang = _getLang(opts.lang);
  const isEs = lang === 'es';
  const period = opts.period || _state.period;
  const shareSurface = opts.shareSurface || 'lb_card';
  const url = opts.url || buildGlobalLeaderboardUrl(lang, 'invite', period);
  const text = buildGlobalLeaderboardInviteText({ lang, period, url });
  const title = isEs ? 'Playmaker · Juegos Diarios de Fútbol' : 'Playmaker · Daily Football Games';
  const nav = opts.navigatorObj || (typeof navigator !== 'undefined' ? navigator : null);

  let method;
  if (typeof nav?.share === 'function') {
    try {
      await nav.share({ title, text, url });
      method = 'web_share';
    } catch (err) {
      if (err?.name === 'AbortError') {
        trackEvent('daily_leaderboard_invite_clicked', {
          locale: lang,
          value: period,
          share_channel: 'invite',
          share_surface: shareSurface,
          method: 'native_share_cancelled',
          extraDetails: `period: ${period} | share_channel: invite | share_surface: ${shareSurface}`,
        });
        return { method: 'cancelled', text, url };
      }
      const copied = await _copyTextFallback(text, nav);
      method = copied ? 'clipboard' : 'failed';
    }
  } else {
    const copied = await _copyTextFallback(text, nav);
    method = copied ? 'clipboard' : 'failed';
  }

  if (method === 'clipboard') {
    toast(
      _t(
        'lb_invite_copied',
        'Invite link copied! Send it to friends.',
        '¡Enlace de invitación copiado! Compártelo con tus amigos.',
        null,
        lang
      ),
      'success'
    );
  } else if (method === 'failed') {
    toast(
      _t(
        'lb_share_error',
        'Could not copy right now. Please try again.',
        'No se pudo copiar ahora mismo. Inténtalo de nuevo.',
        null,
        lang
      ),
      'error'
    );
  }

  trackEvent('daily_leaderboard_invite_clicked', {
    locale: lang,
    value: period,
    share_channel: 'invite',
    share_surface: shareSurface,
    method,
    shareUrl: url,
    extraDetails: `period: ${period} | share_channel: invite | share_surface: ${shareSurface}`,
  });

  return { method, text, url };
}

function _renderShareControlsHtml(snapshot, lang, surface) {
  const shareRankLabel = _t('lb_share_rank', 'Share My Rank', 'Compartir Puesto', null, lang);
  const shareRankAria = _t(
    'lb_share_rank_aria',
    'Share or copy your leaderboard rank',
    'Compartir o copiar tu puesto en la clasificación',
    null,
    lang
  );
  const waAria = _t(
    'lb_share_wa_aria',
    'Share your rank on WhatsApp',
    'Compartir tu puesto por WhatsApp',
    null,
    lang
  );
  const pngLabel = _t('lb_share_png', 'PNG Card', 'Tarjeta PNG', null, lang);
  const pngAria = _t(
    'lb_share_png_aria',
    'Download or share 1080x1080 rank PNG card',
    'Descargar o compartir tarjeta PNG 1080x1080 de tu puesto',
    null,
    lang
  );
  const inviteLabel = _t('lb_invite_friends', 'Invite Friends', 'Invitar Amigos', null, lang);
  const inviteAria = _t(
    'lb_invite_friends_aria',
    'Copy or share Playmaker invite link for friends',
    'Copiar o compartir enlace de invitación a Playmaker',
    null,
    lang
  );

  const rankBtns = snapshot?.me
    ? `<button type="button" class="fa-lb-share-btn fa-lb-share-btn--accent" data-lb-action="share-text" data-lb-surface="${escapeStatsHtml(surface)}" aria-label="${escapeStatsHtml(shareRankAria)}">${escapeStatsHtml(shareRankLabel)}</button>` +
      `<button type="button" class="fa-lb-share-btn fa-lb-share-btn--wa" data-lb-action="share-wa" data-lb-surface="${escapeStatsHtml(surface)}" aria-label="${escapeStatsHtml(waAria)}">WhatsApp</button>` +
      `<button type="button" class="fa-lb-share-btn" data-lb-action="share-png" data-lb-surface="${escapeStatsHtml(surface)}" aria-label="${escapeStatsHtml(pngAria)}">${escapeStatsHtml(pngLabel)}</button>`
    : '';

  const inviteBtn = `<button type="button" class="fa-lb-share-btn fa-lb-share-btn--invite" data-lb-action="invite-friends" data-lb-surface="${escapeStatsHtml(surface)}" aria-label="${escapeStatsHtml(inviteAria)}">${escapeStatsHtml(inviteLabel)}</button>`;

  return `<div class="fa-lb-share-bar" role="group" aria-label="${escapeStatsHtml(_t('lb_share_group_aria', 'Share and invite actions', 'Acciones de compartir e invitar', null, lang))}">${rankBtns}${inviteBtn}</div>`;
}

function _handleShareActionClick(action, target, opts = {}) {
  const surface = target?.getAttribute?.('data-lb-surface') || opts.shareSurface || 'lb_card';
  const lang = _getLang(opts.lang);
  if (action === 'share-text') {
    shareGlobalLeaderboardRankText({ ...opts, lang, shareSurface: surface });
    return true;
  }
  if (action === 'share-wa') {
    shareGlobalLeaderboardRankWhatsApp({ ...opts, lang, shareSurface: surface });
    return true;
  }
  if (action === 'share-png') {
    if (target?.disabled) return true;
    const origText = target?.textContent || '';
    if (target) {
      target.disabled = true;
      target.textContent = _t('lb_png_creating', 'Creating...', 'Creando...', null, lang);
    }
    shareGlobalLeaderboardRankImage({ ...opts, lang, shareSurface: surface }).finally(() => {
      if (target) {
        target.disabled = false;
        target.textContent = origText;
      }
    });
    return true;
  }
  if (action === 'invite-friends') {
    inviteFriendsToLeaderboard({ ...opts, lang, shareSurface: surface });
    return true;
  }
  return false;
}

export function getLeaderboardApiUrl() {
  if (typeof window !== 'undefined') {
    if (
      typeof window.__FA_DAILY_LEADERBOARD_API_URL === 'string' &&
      window.__FA_DAILY_LEADERBOARD_API_URL.trim()
    ) {
      return window.__FA_DAILY_LEADERBOARD_API_URL.trim();
    }
    if (
      typeof window.__FA_OPEN_CHALLENGE_API_URL === 'string' &&
      window.__FA_OPEN_CHALLENGE_API_URL.trim()
    ) {
      return window.__FA_OPEN_CHALLENGE_API_URL.trim();
    }
  }
  return FEEDBACK_WEBHOOK_URL;
}

export function sanitizeLeaderboardNickname(raw) {
  if (raw === undefined || raw === null) return '';
  return (
    String(raw)
      .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
      .replace(/<[^>]*>/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/[<>"'`\u0000-\u001F\u007F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 16)
      .trim()
  );
}

export function getLeaderboardParticipantId() {
  try {
    const existing = localStorage.getItem(DAILY_LEADERBOARD_PARTICIPANT_KEY);
    if (existing && /^[a-zA-Z0-9_-]{6,64}$/.test(existing)) return existing;
  } catch (_) {}
  const generated =
    'p_' +
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 10) + Date.now().toString(36));
  try {
    localStorage.setItem(DAILY_LEADERBOARD_PARTICIPANT_KEY, generated);
  } catch (_) {}
  return generated;
}

export function getDailyLeaderboardNickname() {
  try {
    const raw = localStorage.getItem(DAILY_LEADERBOARD_NICKNAME_KEY);
    const clean = sanitizeLeaderboardNickname(raw);
    return clean.length >= 2 ? clean : '';
  } catch (_) {
    return '';
  }
}

export function setDailyLeaderboardNickname(raw) {
  const clean = sanitizeLeaderboardNickname(raw);
  if (clean.length < 2) return '';
  try {
    localStorage.setItem(DAILY_LEADERBOARD_NICKNAME_KEY, clean);
  } catch (_) {}
  return clean;
}

export function normalizeDailyGameScore(gameId, rawScore, maxScoreOrOpts, explicitWon) {
  const key = String(gameId || '')
    .trim()
    .toLowerCase();
  const rule = DAILY_LEADERBOARD_GAME_RULES[key];
  if (!rule || !rule.maxScore || rule.maxScore <= 0) return null;

  let rawMax;
  let rawWon;
  if (maxScoreOrOpts && typeof maxScoreOrOpts === 'object') {
    rawMax = maxScoreOrOpts.maxScore;
    rawWon = maxScoreOrOpts.won;
  } else {
    rawMax = maxScoreOrOpts;
    rawWon = explicitWon;
  }

  let effectiveMax = rule.maxScore;
  if (rawMax !== undefined && rawMax !== null && rawMax !== '') {
    const parsedMax = Number(rawMax);
    if (!Number.isFinite(parsedMax) || parsedMax < 1 || parsedMax > rule.maxScore) return null;
    effectiveMax = parsedMax;
  }

  const numScore = Number(rawScore);
  if (!Number.isFinite(numScore)) return null;

  if (rule.lowerIsBetter) {
    if (rawWon === false) return 0;
    if (rawWon === undefined && numScore <= 0) return 0;
    const clampedScore = Math.max(1, Math.min(effectiveMax, numScore));
    return Math.max(
      0,
      Math.min(100, Math.round(((effectiveMax - clampedScore + 1) / effectiveMax) * 100))
    );
  }

  const clampedScore = Math.max(0, Math.min(effectiveMax, numScore));
  return Math.max(0, Math.min(100, Math.round((clampedScore / effectiveMax) * 100)));
}

export function collectTodayDailyLeaderboardEntries() {
  const entries = [];
  for (let i = 0; i < GAMES_REGISTRY.length; i++) {
    const gameId = GAMES_REGISTRY[i].id;
    const rule = DAILY_LEADERBOARD_GAME_RULES[gameId];
    if (!rule || !rule.maxScore) continue;
    try {
      const StorageCtor = typeof window !== 'undefined' && window.FootyUI?.FootyStorage;
      if (!StorageCtor) continue;
      const st = new StorageCtor(gameId, { dailyOnly: true });
      const res = st.getTodayResult?.();
      if (!res) continue;
      const rawScore = Number(res.score);
      if (!Number.isFinite(rawScore)) continue;
      const parsedMax = Number(res.maxScore);
      const effectiveMax =
        Number.isFinite(parsedMax) && parsedMax >= 1 && parsedMax <= rule.maxScore
          ? parsedMax
          : rule.maxScore;
      const clampedScore = Math.max(0, Math.min(effectiveMax, rawScore));
      const won =
        typeof res.won === 'boolean'
          ? res.won
          : res.outcome !== undefined
            ? res.outcome === 'win'
            : undefined;
      const normalizedPoints = normalizeDailyGameScore(gameId, clampedScore, {
        maxScore: effectiveMax,
        won,
      });
      if (normalizedPoints === null) continue;
      entries.push({
        gameId,
        score: clampedScore,
        maxScore: effectiveMax,
        ...(typeof won === 'boolean' ? { won } : {}),
        normalizedPoints,
      });
    } catch (_) {}
  }
  return entries;
}

export async function fetchDailyLeaderboard(opts = {}) {
  const period = opts.period === 'weekly' ? 'weekly' : 'daily';
  const participantId = opts.participantId || getLeaderboardParticipantId();
  const baseUrl = opts.apiUrl || getLeaderboardApiUrl();
  const sep = baseUrl.includes('?') ? '&' : '?';
  const url = `${baseUrl}${sep}action=get_daily_leaderboard&period=${encodeURIComponent(period)}&participantId=${encodeURIComponent(participantId)}`;

  const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) {
    return { status: 'error', code: 'fetch_unavailable', message: 'Fetch unavailable' };
  }

  try {
    const res = await fetchFn(url, { method: 'GET', cache: 'no-store' });
    if (!res || !res.ok) {
      return { status: 'error', code: 'http_error', message: `HTTP ${res?.status || 0}` };
    }
    const data = await res.json();
    if (!data || typeof data !== 'object') {
      return { status: 'error', code: 'invalid_payload', message: 'Invalid response' };
    }
    return data;
  } catch (err) {
    return { status: 'error', code: 'network_error', message: err?.message || 'Network error' };
  }
}

export async function submitDailyLeaderboardScores(opts = {}) {
  const nickname = sanitizeLeaderboardNickname(
    opts.nickname !== undefined ? opts.nickname : getDailyLeaderboardNickname()
  );
  if (nickname.length < 2) {
    return { status: 'error', code: 'invalid_nickname', message: 'Invalid nickname' };
  }
  const participantId = opts.participantId || getLeaderboardParticipantId();
  const entries = Array.isArray(opts.entries)
    ? opts.entries
    : collectTodayDailyLeaderboardEntries();
  const updateNicknameOnly = Boolean(opts.updateNicknameOnly || entries.length === 0);

  const payload = {
    type: 'submit_daily_leaderboard_score',
    participantId,
    nickname,
    utcDate: opts.utcDate || todayStr(),
    url: opts.url || (typeof window !== 'undefined' && window.location ? window.location.href : ''),
    updateNicknameOnly,
    entries: entries.map((e) => {
      const item = {
        gameId: e.gameId,
        score: e.score,
      };
      if (e.maxScore !== undefined && e.maxScore !== null) {
        item.maxScore = e.maxScore;
      }
      if (typeof e.won === 'boolean') {
        item.won = e.won;
      }
      return item;
    }),
  };

  const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) {
    return { status: 'error', code: 'fetch_unavailable', message: 'Fetch unavailable' };
  }

  try {
    const res = await fetchFn(opts.apiUrl || getLeaderboardApiUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
    });
    if (!res || !res.ok) {
      return { status: 'error', code: 'http_error', message: `HTTP ${res?.status || 0}` };
    }
    const data = await res.json();
    if (data?.status === 'success') {
      setDailyLeaderboardNickname(data.nickname || nickname);
    }
    return data || { status: 'error', code: 'invalid_payload', message: 'Invalid response' };
  } catch (err) {
    return { status: 'error', code: 'network_error', message: err?.message || 'Network error' };
  }
}

export async function syncOptedInDailyScores(opts = {}) {
  const nickname = getDailyLeaderboardNickname();
  if (!nickname) {
    return { status: 'skipped', reason: 'not_opted_in' };
  }
  const entries = Array.isArray(opts.entries)
    ? opts.entries
    : collectTodayDailyLeaderboardEntries();
  if (!entries.length) {
    return { status: 'skipped', reason: 'no_completed_games' };
  }
  const res = await submitDailyLeaderboardScores({
    ...opts,
    nickname,
    entries,
    updateNicknameOnly: false,
  });
  const entrySource = opts.entrySource || opts.entry_source || 'auto';
  const locale = _getLang(opts.lang);
  if (res?.status === 'success') {
    trackEvent('daily_leaderboard_sync', {
      entry_source: entrySource,
      method: 'auto_sync',
      daily_completed: entries.length,
      locale,
    });
  } else {
    trackEvent('daily_leaderboard_error', {
      entry_source: entrySource,
      method: 'auto_sync',
      reason: _classifyLeaderboardError(res),
      locale,
    });
  }
  return res;
}

function _handleTablistKeydown(e, tabIds, onSelectPeriod) {
  const key = e?.key;
  if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return;
  const currentTab = e.target?.closest ? e.target.closest('[role="tab"]') : e.target;
  const tabs = tabIds.map((id) => $id(id)).filter(Boolean);
  if (tabs.length < 2) return;
  const curIdx = tabs.indexOf(currentTab);
  if (curIdx === -1) return;
  let nextIdx = curIdx;
  if (key === 'ArrowRight') nextIdx = (curIdx + 1) % tabs.length;
  else if (key === 'ArrowLeft') nextIdx = (curIdx - 1 + tabs.length) % tabs.length;
  else if (key === 'Home') nextIdx = 0;
  else if (key === 'End') nextIdx = tabs.length - 1;
  e.preventDefault?.();
  const nextTab = tabs[nextIdx];
  const nextPeriod = nextTab?.getAttribute?.('data-lb-period');
  if (nextPeriod === 'daily' || nextPeriod === 'weekly') {
    onSelectPeriod(nextPeriod);
  }
  nextTab?.focus?.();
}

function _formatErrorMessage(errObj, lang) {
  if (!errObj) return '';
  if (errObj.status === 'rate_limited') {
    return _t(
      'lb_rate_limited',
      'Too many requests — please retry in {sec}s.',
      'Demasiadas solicitudes — reintenta en {sec}s.',
      { sec: errObj.retryAfterSec || 60 },
      lang
    );
  }
  return _t(
    'lb_offline_error',
    'Could not load global standings right now.',
    'No se pudo cargar la clasificación global ahora mismo.',
    null,
    lang
  );
}

function _renderTableRowsHtml(entries, maxGames, lang) {
  return entries
    .map((row) => {
      const rankClass =
        row.rank === 1
          ? 'fa-lb-rank fa-lb-rank--top1'
          : row.rank <= 3
            ? 'fa-lb-rank fa-lb-rank--podium'
            : 'fa-lb-rank';
      const isMeClass = row.isMe ? ' fa-lb-row--me' : '';
      const meBadge = row.isMe
        ? ` <span class="fa-lb-me-pill">${escapeStatsHtml(_t('lb_you_badge', 'YOU', 'TÚ', null, lang))}</span>`
        : '';
      const gamesStr = _t(
        'lb_games_short',
        '{completed}/{total}',
        '{completed}/{total}',
        { completed: row.gamesCompleted, total: maxGames },
        lang
      );
      const ptsStr = _t(
        'lb_pts_unit',
        '{pts} pts',
        '{pts} pts',
        { pts: _fmtNum(row.totalPoints, lang) },
        lang
      );
      return `<tr class="fa-lb-row${isMeClass}"${row.isMe ? ' data-lb-me="true"' : ''}><td class="${rankClass}">${row.rank}</td><td class="fa-lb-player">${escapeStatsHtml(row.nickname)}${meBadge}</td><td class="fa-lb-games">${escapeStatsHtml(gamesStr)}</td><td class="fa-lb-points">${escapeStatsHtml(ptsStr)}</td></tr>`;
    })
    .join('');
}

function _renderLobbyCard(lang) {
  const section = $id('fa-daily-leaderboard-section');
  if (!section) return;

  const period = _state.period;
  const isWeekly = period === 'weekly';
  const snapshot = _state.snapshots[period];
  const isLoading = _state.loading[period];
  const errObj = _state.errors[period];
  const nickname = getDailyLeaderboardNickname();
  const maxGames = snapshot?.maxGames || (isWeekly ? 84 : 12);

  const titleEl = $id('fa-lb-title');
  const subtitleEl = $id('fa-lb-subtitle');
  const tabDaily = $id('fa-lb-tab-daily');
  const tabWeekly = $id('fa-lb-tab-weekly');
  const bodyEl = $id('fa-lb-preview-body');
  const statusEl = $id('fa-lb-preview-status');
  const tableWrap = $id('fa-lb-preview-table-wrap');
  const personalBar = $id('fa-lb-personal-bar');

  if (titleEl) {
    titleEl.textContent = isWeekly
      ? _t('lb_title_weekly', 'WEEKLY LEADERBOARD', 'CLASIFICACIÓN SEMANAL', null, lang)
      : _t('lb_title_daily', 'DAILY LEADERBOARD', 'CLASIFICACIÓN DIARIA', null, lang);
  }
  if (subtitleEl) {
    subtitleEl.textContent = isWeekly
      ? _t(
          'lb_subtitle_weekly',
          'Rolling 7-day normalized score across all daily games',
          'Puntuación normalizada acumulada de los últimos 7 días',
          null,
          lang
        )
      : _t(
          'lb_subtitle_daily',
          'Combined normalized score across all 12 daily games (1,200 pts max)',
          'Puntuación normalizada combinada en los 12 juegos diarios (máx. 1.200 pts)',
          null,
          lang
        );
  }
  if (tabDaily && tabWeekly) {
    tabDaily.classList.toggle('is-active', !isWeekly);
    tabDaily.setAttribute('aria-selected', String(!isWeekly));
    tabDaily.setAttribute('tabindex', !isWeekly ? '0' : '-1');
    tabWeekly.classList.toggle('is-active', isWeekly);
    tabWeekly.setAttribute('aria-selected', String(isWeekly));
    tabWeekly.setAttribute('tabindex', isWeekly ? '0' : '-1');
  }
  const previewPanel = $id('fa-lb-preview-panel');
  if (previewPanel) {
    previewPanel.setAttribute('aria-labelledby', isWeekly ? 'fa-lb-tab-weekly' : 'fa-lb-tab-daily');
  }

  if (isLoading && !snapshot) {
    if (tableWrap) tableWrap.classList.add('hidden');
    if (statusEl) {
      statusEl.classList.remove('hidden');
      statusEl.innerHTML = `<p class="fa-lb-status-text">${escapeStatsHtml(_t('lb_loading', 'Loading standings...', 'Cargando clasificación...', null, lang))}</p>`;
    }
  } else if (errObj && !snapshot) {
    if (tableWrap) tableWrap.classList.add('hidden');
    if (statusEl) {
      statusEl.classList.remove('hidden');
      statusEl.innerHTML = `<p class="fa-lb-status-text fa-lb-status-text--error">${escapeStatsHtml(_formatErrorMessage(errObj, lang))}</p><button type="button" class="fa-lb-retry-btn" data-lb-action="retry">${escapeStatsHtml(_t('lb_retry_btn', 'Retry', 'Reintentar', null, lang))}</button>`;
    }
  } else {
    const top5 = Array.isArray(snapshot?.entries) ? snapshot.entries.slice(0, 5) : [];
    if (top5.length === 0) {
      if (tableWrap) tableWrap.classList.add('hidden');
      if (statusEl) {
        statusEl.classList.remove('hidden');
        const emptyMsg = isWeekly
          ? _t(
              'lb_empty_weekly',
              'No weekly scores posted yet. Be the first on the board!',
              'Aún no hay puntuaciones esta semana. ¡Sé el primero!',
              null,
              lang
            )
          : _t(
              'lb_empty_daily',
              'No scores posted yet today. Be the first on the board!',
              'Aún no hay puntuaciones hoy. ¡Sé el primero en subir!',
              null,
              lang
            );
        statusEl.innerHTML = `<p class="fa-lb-status-text">${escapeStatsHtml(emptyMsg)}</p>`;
      }
    } else {
      if (statusEl) {
        statusEl.classList.add('hidden');
        statusEl.innerHTML = '';
      }
      if (tableWrap) {
        tableWrap.classList.remove('hidden');
        const colRank = _t('lb_col_rank', 'RANK', 'POS', null, lang);
        const colPlayer = _t('lb_col_player', 'PLAYER', 'JUGADOR', null, lang);
        const colGames = _t('lb_col_games', 'GAMES', 'JUEGOS', null, lang);
        const colPoints = _t('lb_col_points', 'POINTS', 'PUNTOS', null, lang);
        tableWrap.innerHTML = `<table class="fa-lb-table" aria-labelledby="fa-lb-title"><thead><tr><th scope="col" class="fa-lb-th fa-lb-th--rank">${escapeStatsHtml(colRank)}</th><th scope="col" class="fa-lb-th">${escapeStatsHtml(colPlayer)}</th><th scope="col" class="fa-lb-th fa-lb-th--right">${escapeStatsHtml(colGames)}</th><th scope="col" class="fa-lb-th fa-lb-th--right">${escapeStatsHtml(colPoints)}</th></tr></thead><tbody id="fa-lb-preview-body">${_renderTableRowsHtml(top5, maxGames, lang)}</tbody></table>`;
      } else if (bodyEl) {
        bodyEl.innerHTML = _renderTableRowsHtml(top5, maxGames, lang);
      }
    }
  }

  if (personalBar) {
    const viewFullLabel = _t(
      'lb_view_full',
      'View Full Leaderboard',
      'Ver Clasificación Completa',
      null,
      lang
    );
    const editNickLabel = _t('lb_edit_nickname', 'Edit Nickname', 'Editar Apodo', null, lang);
    const joinLabel = _t(
      'lb_join_cta',
      'Join Daily Leaderboard',
      'Unirse a la Clasificación',
      null,
      lang
    );

    let infoHtml;
    let secondaryActionHtml;

    if (snapshot?.me) {
      const me = snapshot.me;
      const youLabel = _t(
        'lb_you_named',
        'You ({name})',
        'Tú ({name})',
        { name: me.nickname || nickname },
        lang
      );
      const gamesLabel = _t(
        'lb_games_label',
        '{completed}/{total} games',
        '{completed}/{total} juegos',
        { completed: me.gamesCompleted, total: maxGames },
        lang
      );
      const ptsLabel = _t(
        'lb_pts_unit',
        '{pts} pts',
        '{pts} pts',
        { pts: _fmtNum(me.totalPoints, lang) },
        lang
      );
      infoHtml =
        `<span class="fa-lb-personal-rank">#${me.rank}</span>` +
        `<span class="fa-lb-personal-name">${escapeStatsHtml(youLabel)}</span>` +
        `<span class="fa-lb-personal-games">${escapeStatsHtml(gamesLabel)}</span>` +
        `<span class="fa-lb-personal-points">${escapeStatsHtml(ptsLabel)}</span>`;
      secondaryActionHtml = `<button type="button" class="fa-lb-link-btn" data-lb-action="edit-nickname">${escapeStatsHtml(editNickLabel)}</button>`;
    } else if (nickname) {
      const localEntries = collectTodayDailyLeaderboardEntries();
      const localPts = localEntries.reduce((s, e) => s + (e.normalizedPoints || 0), 0);
      const youLabel = _t('lb_you_named', 'You ({name})', 'Tú ({name})', { name: nickname }, lang);
      if (!isWeekly && localEntries.length > 0) {
        const gamesLabel = _t(
          'lb_games_label',
          '{completed}/{total} games',
          '{completed}/{total} juegos',
          { completed: localEntries.length, total: 12 },
          lang
        );
        const ptsLabel = _t(
          'lb_pts_unit',
          '{pts} pts',
          '{pts} pts',
          { pts: _fmtNum(localPts, lang) },
          lang
        );
        infoHtml =
          `<span class="fa-lb-personal-rank">—</span>` +
          `<span class="fa-lb-personal-name">${escapeStatsHtml(youLabel)}</span>` +
          `<span class="fa-lb-personal-games">${escapeStatsHtml(gamesLabel)}</span>` +
          `<span class="fa-lb-personal-points">${escapeStatsHtml(ptsLabel)}</span>`;
      } else {
        const hint = isWeekly
          ? _t(
              'lb_not_ranked_weekly',
              'Play a daily game this week to appear on the weekly board.',
              'Juega un reto diario esta semana para aparecer en el ranking semanal.',
              null,
              lang
            )
          : _t(
              'lb_not_ranked_yet',
              'Play a daily game to appear on today’s board.',
              'Juega un reto diario para aparecer hoy en la tabla.',
              null,
              lang
            );
        infoHtml =
          `<span class="fa-lb-personal-name">${escapeStatsHtml(youLabel)}</span>` +
          `<span class="fa-lb-personal-hint">${escapeStatsHtml(hint)}</span>`;
      }
      secondaryActionHtml = `<button type="button" class="fa-lb-link-btn" data-lb-action="edit-nickname">${escapeStatsHtml(editNickLabel)}</button>`;
    } else {
      const optInPrompt = _t(
        'lb_join_prompt',
        'Set a nickname to post your daily score globally — no sign-up required.',
        'Elige un apodo para publicar tu puntuación global sin registrarte.',
        null,
        lang
      );
      infoHtml = `<span class="fa-lb-personal-hint">${escapeStatsHtml(optInPrompt)}</span>`;
      secondaryActionHtml = `<button type="button" class="fa-lb-link-btn fa-lb-link-btn--accent" data-lb-action="edit-nickname">${escapeStatsHtml(joinLabel)}</button>`;
    }

    personalBar.innerHTML =
      `<div class="fa-lb-personal-top">` +
      `<div class="fa-lb-personal-info">${infoHtml}</div>` +
      `<div class="fa-lb-personal-actions">${secondaryActionHtml}<button type="button" class="fa-lb-cta-btn" data-lb-action="open-modal">${escapeStatsHtml(viewFullLabel)}</button></div>` +
      `</div>` +
      _renderShareControlsHtml(snapshot, lang, 'lb_card');
  }
}

async function _loadPeriod(period, opts = {}) {
  const lang = _getLang(opts.lang);
  _state.loading[period] = true;
  _state.errors[period] = null;
  _renderLobbyCard(lang);
  _renderFullModalContent(lang);

  const res = await fetchDailyLeaderboard({
    period,
    apiUrl: opts.apiUrl,
    fetchImpl: opts.fetchImpl,
  });

  _state.loading[period] = false;
  if (res?.status === 'success') {
    _state.snapshots[period] = res;
    _state.errors[period] = null;
  } else {
    _state.errors[period] = res || { status: 'error' };
    trackEvent('daily_leaderboard_error', {
      surface: opts.surface || 'lobby_card',
      method: 'fetch',
      value: period,
      reason: _classifyLeaderboardError(res),
      locale: lang,
    });
  }

  _renderLobbyCard(lang);
  _renderFullModalContent(lang);
  return res;
}

function _ensureFullModalEl(lang) {
  let modal = $id('fa-daily-leaderboard-modal');
  if (modal) return modal;
  modal = $el('div');
  modal.id = 'fa-daily-leaderboard-modal';
  modal.className = 'fa-lb-modal-backdrop hidden';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'fa-lb-modal-heading');
  const tablistAria = _t(
    'lb_timeframe_aria',
    'Leaderboard timeframe',
    'Periodo de clasificación',
    null,
    lang
  );
  const standingsRegionAria = _t(
    'lb_standings_region_aria',
    'Leaderboard standings',
    'Tabla de clasificación',
    null,
    lang
  );
  modal.innerHTML = `<div class="fa-lb-modal-panel" tabindex="-1"><div class="fa-lb-modal-header"><div><h2 id="fa-lb-modal-heading" class="fa-lb-modal-title"></h2><p id="fa-lb-modal-subtitle" class="fa-lb-modal-subtitle"></p></div><button type="button" id="fa-lb-modal-close" class="fa-lb-modal-close" aria-label="${escapeStatsHtml(_t('lb_close_aria', 'Close leaderboard', 'Cerrar clasificación', null, lang))}">&times;</button></div><div class="fa-lb-modal-toolbar"><div class="fa-lb-tabs" role="tablist" aria-label="${escapeStatsHtml(tablistAria)}"><button type="button" id="fa-lb-modal-tab-daily" class="fa-lb-tab is-active" role="tab" aria-selected="true" aria-controls="fa-lb-modal-tabpanel" tabindex="0" data-lb-period="daily"></button><button type="button" id="fa-lb-modal-tab-weekly" class="fa-lb-tab" role="tab" aria-selected="false" aria-controls="fa-lb-modal-tabpanel" tabindex="-1" data-lb-period="weekly"></button></div><div class="fa-lb-search-wrap"><input type="search" id="fa-lb-search-input" class="fa-lb-search-input" autocomplete="off" /><button type="button" id="fa-lb-jump-me-btn" class="fa-lb-jump-btn hidden"></button></div></div><form id="fa-lb-nickname-form" class="fa-lb-nick-form" novalidate><label for="fa-lb-nickname-input" id="fa-lb-nickname-label" class="fa-lb-nick-label"></label><div class="fa-lb-nick-row"><input type="text" id="fa-lb-nickname-input" class="fa-lb-nick-input" maxlength="16" autocomplete="nickname" /><button type="submit" id="fa-lb-nickname-submit" class="fa-lb-cta-btn fa-lb-cta-btn--sm"></button></div><p id="fa-lb-nickname-feedback" class="fa-lb-nick-feedback hidden" role="status"></p></form><div id="fa-lb-modal-tabpanel" class="fa-lb-modal-tabpanel" role="tabpanel" aria-labelledby="fa-lb-modal-tab-daily"><div id="fa-lb-modal-body" class="fa-lb-modal-body fa-scroll-region" tabindex="0" role="region" aria-label="${escapeStatsHtml(standingsRegionAria)}"></div></div><div id="fa-lb-modal-footer" class="fa-lb-modal-footer hidden"></div></div>`;
  document.body?.appendChild?.(modal);

  const selectModalPeriod = (nextPeriod) => {
    if (_state.period !== nextPeriod) {
      const curLang = _getLang();
      _state.period = nextPeriod;
      trackEvent('daily_leaderboard_tab_switch', {
        surface: 'full_modal',
        value: nextPeriod,
        locale: curLang,
      });
      _renderLobbyCard(curLang);
      _renderFullModalContent(curLang);
      if (!_state.snapshots[nextPeriod]) {
        _loadPeriod(nextPeriod, { surface: 'full_modal' });
      }
    }
  };

  const modalTablist = modal.querySelector?.('[role="tablist"]') || modal;
  modalTablist.addEventListener?.('keydown', (e) => {
    _handleTablistKeydown(
      e,
      ['fa-lb-modal-tab-daily', 'fa-lb-modal-tab-weekly'],
      selectModalPeriod
    );
  });

  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      closeDailyLeaderboardModal();
      return;
    }
    const target = e.target?.closest
      ? e.target.closest('[data-lb-period],[data-lb-action],#fa-lb-modal-close,#fa-lb-jump-me-btn')
      : null;
    if (!target) return;
    if (target.id === 'fa-lb-modal-close') {
      closeDailyLeaderboardModal();
      return;
    }
    const nextPeriod = target.getAttribute?.('data-lb-period');
    if (nextPeriod === 'daily' || nextPeriod === 'weekly') {
      selectModalPeriod(nextPeriod);
      return;
    }
    const action = target.getAttribute?.('data-lb-action');
    if (action === 'retry') {
      trackEvent('daily_leaderboard_retry', {
        surface: 'full_modal',
        value: _state.period,
        locale: _getLang(),
      });
      _loadPeriod(_state.period, { surface: 'full_modal' });
      return;
    }
    if (action && _handleShareActionClick(action, target, { shareSurface: 'lb_modal' })) {
      return;
    }
    if (target.id === 'fa-lb-jump-me-btn') {
      trackEvent('daily_leaderboard_jump_me', {
        surface: 'full_modal',
        value: _state.period,
        locale: _getLang(),
      });
      const meRow = modal.querySelector('tr[data-lb-me="true"]');
      if (meRow && typeof meRow.scrollIntoView === 'function') {
        meRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
        meRow.classList.add('fa-lb-row--pulse');
        setTimeout(() => meRow.classList.remove('fa-lb-row--pulse'), 1200);
      } else {
        const footer = $id('fa-lb-modal-footer');
        footer?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      }
    }
  });

  const searchInput = $id('fa-lb-search-input');
  searchInput?.addEventListener('input', (e) => {
    _state.modalSearch = String(e.target?.value || '').trim();
    _renderFullModalContent(_getLang());
    _clearSearchTimer();
    if (!_state.modalSearch) {
      _state.searchTracked = false;
    } else if (!_state.searchTracked && typeof setTimeout === 'function') {
      _state.searchTimer = setTimeout(() => {
        _state.searchTimer = null;
        if (_state.modalSearch && !_state.searchTracked) {
          _state.searchTracked = true;
          trackEvent('daily_leaderboard_search', {
            surface: 'full_modal',
            value: _state.period,
            locale: _getLang(),
          });
        }
      }, SEARCH_DEBOUNCE_MS);
      if (_state.searchTimer && typeof _state.searchTimer.unref === 'function') {
        _state.searchTimer.unref();
      }
    }
  });

  const nickInputEl = $id('fa-lb-nickname-input');
  nickInputEl?.addEventListener('input', () => {
    setFieldInvalid(nickInputEl, 'fa-lb-nickname-feedback', false);
  });

  const form = $id('fa-lb-nickname-form');
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const curLang = _getLang();
    const input = $id('fa-lb-nickname-input');
    const submitBtn = $id('fa-lb-nickname-submit');
    const fb = $id('fa-lb-nickname-feedback');
    const clean = sanitizeLeaderboardNickname(input?.value || '');
    if (clean.length < 2) {
      trackEvent('daily_leaderboard_error', {
        entry_source: 'full_modal',
        surface: 'full_modal',
        method: 'manual_submit',
        reason: 'invalid_nickname',
        locale: curLang,
      });
      if (fb) {
        fb.textContent = _t(
          'lb_nickname_invalid',
          'Enter a nickname (2–16 characters).',
          'Introduce un apodo (2–16 caracteres).',
          null,
          curLang
        );
        fb.classList.remove('hidden', 'is-ok');
        fb.classList.add('is-error');
      }
      setFieldInvalid(input, 'fa-lb-nickname-feedback', true);
      input?.focus?.();
      return;
    }

    setFieldInvalid(input, 'fa-lb-nickname-feedback', false);
    const origLabel = submitBtn?.textContent || '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = _t('lb_saving', 'Syncing...', 'Sincronizando...', null, curLang);
    }
    if (fb) fb.classList.add('hidden');

    const localEntries = collectTodayDailyLeaderboardEntries();
    const res = await submitDailyLeaderboardScores({
      nickname: clean,
      entries: localEntries,
      updateNicknameOnly: localEntries.length === 0,
    });

    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = origLabel;
    }

    if (res?.status === 'success') {
      setFieldInvalid(input, 'fa-lb-nickname-feedback', false);
      if (input) input.value = res.nickname || clean;
      if (fb) {
        fb.textContent = _t(
          'lb_saved_toast',
          'Leaderboard score synced!',
          '¡Puntuación sincronizada!',
          null,
          curLang
        );
        fb.classList.remove('hidden', 'is-error');
        fb.classList.add('is-ok');
      }
      trackEvent('daily_leaderboard_sync', {
        entry_source: 'full_modal',
        method: 'manual_submit',
        daily_completed: localEntries.length,
        locale: curLang,
      });
      _state.snapshots.daily = null;
      _state.snapshots.weekly = null;
      await _loadPeriod(_state.period, { lang: curLang, surface: 'full_modal' });
    } else {
      trackEvent('daily_leaderboard_error', {
        entry_source: 'full_modal',
        surface: 'full_modal',
        method: 'manual_submit',
        reason: _classifyLeaderboardError(res),
        locale: curLang,
      });
      if (fb) {
        fb.textContent = _formatErrorMessage(res, curLang);
        fb.classList.remove('hidden', 'is-ok');
        fb.classList.add('is-error');
        setFieldInvalid(input, 'fa-lb-nickname-feedback', true);
      }
    }
  });

  return modal;
}

function _renderFullModalContent(lang) {
  const modal = $id('fa-daily-leaderboard-modal');
  if (!modal || modal.classList.contains('hidden')) return;

  const period = _state.period;
  const isWeekly = period === 'weekly';
  const snapshot = _state.snapshots[period];
  const isLoading = _state.loading[period];
  const errObj = _state.errors[period];
  const maxGames = snapshot?.maxGames || (isWeekly ? 84 : 12);

  const heading = $id('fa-lb-modal-heading');
  const subtitle = $id('fa-lb-modal-subtitle');
  const tabDaily = $id('fa-lb-modal-tab-daily');
  const tabWeekly = $id('fa-lb-modal-tab-weekly');
  const searchInput = $id('fa-lb-search-input');
  const jumpBtn = $id('fa-lb-jump-me-btn');
  const nickLabel = $id('fa-lb-nickname-label');
  const nickInput = $id('fa-lb-nickname-input');
  const nickSubmit = $id('fa-lb-nickname-submit');
  const bodyEl = $id('fa-lb-modal-body');
  const footerEl = $id('fa-lb-modal-footer');

  if (heading) {
    heading.textContent = _t(
      'lb_modal_title',
      'GLOBAL ARCADE LEADERBOARD',
      'CLASIFICACIÓN GLOBAL DEL ARCADE',
      null,
      lang
    );
  }
  if (subtitle) {
    const baseSub = isWeekly
      ? _t(
          'lb_subtitle_weekly',
          'Rolling 7-day normalized score across all daily games',
          'Puntuación normalizada acumulada de los últimos 7 días',
          null,
          lang
        )
      : _t(
          'lb_subtitle_daily',
          'Combined normalized score across all 12 daily games (1,200 pts max)',
          'Puntuación normalizada combinada en los 12 juegos diarios (máx. 1.200 pts)',
          null,
          lang
        );
    const playersSuffix =
      snapshot && typeof snapshot.totalPlayers === 'number'
        ? ` · ${_t('lb_total_players', '{count} players', '{count} jugadores', { count: _fmtNum(snapshot.totalPlayers, lang) }, lang)}`
        : '';
    subtitle.textContent = baseSub + playersSuffix;
  }
  const modalTablist = modal.querySelector?.('[role="tablist"]');
  if (modalTablist) {
    modalTablist.setAttribute(
      'aria-label',
      _t('lb_timeframe_aria', 'Leaderboard timeframe', 'Periodo de clasificación', null, lang)
    );
  }
  if (tabDaily) {
    tabDaily.textContent = _t('lb_tab_daily', 'Daily', 'Diaria', null, lang);
    tabDaily.classList.toggle('is-active', !isWeekly);
    tabDaily.setAttribute('aria-selected', String(!isWeekly));
    tabDaily.setAttribute('tabindex', !isWeekly ? '0' : '-1');
  }
  if (tabWeekly) {
    tabWeekly.textContent = _t('lb_tab_weekly', 'Weekly', 'Semanal', null, lang);
    tabWeekly.classList.toggle('is-active', isWeekly);
    tabWeekly.setAttribute('aria-selected', String(isWeekly));
    tabWeekly.setAttribute('tabindex', isWeekly ? '0' : '-1');
  }
  const modalTabpanel = $id('fa-lb-modal-tabpanel');
  if (modalTabpanel) {
    modalTabpanel.setAttribute(
      'aria-labelledby',
      isWeekly ? 'fa-lb-modal-tab-weekly' : 'fa-lb-modal-tab-daily'
    );
  }
  if (bodyEl) {
    bodyEl.setAttribute(
      'aria-label',
      _t('lb_standings_region_aria', 'Leaderboard standings', 'Tabla de clasificación', null, lang)
    );
  }
  if (searchInput) {
    searchInput.placeholder = _t(
      'lb_search_placeholder',
      'Search player...',
      'Buscar jugador...',
      null,
      lang
    );
    searchInput.setAttribute('aria-label', searchInput.placeholder);
  }
  if (jumpBtn) {
    jumpBtn.textContent = _t('lb_jump_to_me', 'Jump to Me', 'Ir a mi posición', null, lang);
    jumpBtn.classList.toggle('hidden', !snapshot?.me);
  }
  if (nickLabel) {
    nickLabel.textContent = _t(
      'lb_nickname_label',
      'Leaderboard nickname',
      'Apodo de clasificación',
      null,
      lang
    );
  }
  if (nickInput) {
    nickInput.placeholder = _t(
      'lb_nickname_placeholder',
      'Nickname (2–16 chars)',
      'Apodo (2–16 caracteres)',
      null,
      lang
    );
    if (!nickInput.value && document.activeElement !== nickInput) {
      const saved = getDailyLeaderboardNickname();
      if (saved) nickInput.value = saved;
    }
  }
  if (nickSubmit && !nickSubmit.disabled) {
    nickSubmit.textContent = _t(
      'lb_save_sync_btn',
      'Save & Sync',
      'Guardar y Sincronizar',
      null,
      lang
    );
  }

  if (bodyEl) {
    if (isLoading && !snapshot) {
      bodyEl.innerHTML = `<div class="fa-lb-modal-empty"><p class="fa-lb-status-text">${escapeStatsHtml(_t('lb_loading', 'Loading standings...', 'Cargando clasificación...', null, lang))}</p></div>`;
    } else if (errObj && !snapshot) {
      bodyEl.innerHTML = `<div class="fa-lb-modal-empty"><p class="fa-lb-status-text fa-lb-status-text--error">${escapeStatsHtml(_formatErrorMessage(errObj, lang))}</p><button type="button" class="fa-lb-retry-btn" data-lb-action="retry">${escapeStatsHtml(_t('lb_retry_btn', 'Retry', 'Reintentar', null, lang))}</button></div>`;
    } else {
      const allEntries = Array.isArray(snapshot?.entries) ? snapshot.entries : [];
      const query = _state.modalSearch.toLowerCase();
      const filtered = query
        ? allEntries.filter((r) =>
            String(r.nickname || '')
              .toLowerCase()
              .includes(query)
          )
        : allEntries;

      if (allEntries.length === 0) {
        const emptyMsg = isWeekly
          ? _t(
              'lb_empty_weekly',
              'No weekly scores posted yet. Be the first on the board!',
              'Aún no hay puntuaciones esta semana. ¡Sé el primero!',
              null,
              lang
            )
          : _t(
              'lb_empty_daily',
              'No scores posted yet today. Be the first on the board!',
              'Aún no hay puntuaciones hoy. ¡Sé el primero en subir!',
              null,
              lang
            );
        bodyEl.innerHTML = `<div class="fa-lb-modal-empty"><p class="fa-lb-status-text">${escapeStatsHtml(emptyMsg)}</p></div>`;
      } else if (filtered.length === 0) {
        bodyEl.innerHTML = `<div class="fa-lb-modal-empty"><p class="fa-lb-status-text">${escapeStatsHtml(_t('lb_search_no_results', 'No players match your search.', 'Ningún jugador coincide con tu búsqueda.', null, lang))}</p></div>`;
      } else {
        const colRank = _t('lb_col_rank', 'RANK', 'POS', null, lang);
        const colPlayer = _t('lb_col_player', 'PLAYER', 'JUGADOR', null, lang);
        const colGames = _t('lb_col_games', 'GAMES', 'JUEGOS', null, lang);
        const colPoints = _t('lb_col_points', 'POINTS', 'PUNTOS', null, lang);
        bodyEl.innerHTML = `<div class="fa-lb-table-scroll"><table class="fa-lb-table" aria-labelledby="fa-lb-modal-heading"><thead><tr><th scope="col" class="fa-lb-th fa-lb-th--rank">${escapeStatsHtml(colRank)}</th><th scope="col" class="fa-lb-th">${escapeStatsHtml(colPlayer)}</th><th scope="col" class="fa-lb-th fa-lb-th--right">${escapeStatsHtml(colGames)}</th><th scope="col" class="fa-lb-th fa-lb-th--right">${escapeStatsHtml(colPoints)}</th></tr></thead><tbody>${_renderTableRowsHtml(filtered, maxGames, lang)}</tbody></table></div>`;
      }
    }
  }

  if (footerEl) {
    footerEl.classList.remove('hidden');
    if (snapshot?.me) {
      const me = snapshot.me;
      const youLabel = _t(
        'lb_you_named',
        'You ({name})',
        'Tú ({name})',
        { name: me.nickname },
        lang
      );
      const gamesLabel = _t(
        'lb_games_label',
        '{completed}/{total} games',
        '{completed}/{total} juegos',
        { completed: me.gamesCompleted, total: maxGames },
        lang
      );
      const ptsLabel = _t(
        'lb_pts_unit',
        '{pts} pts',
        '{pts} pts',
        { pts: _fmtNum(me.totalPoints, lang) },
        lang
      );
      footerEl.innerHTML =
        `<div class="fa-lb-personal-info"><span class="fa-lb-personal-rank">#${me.rank}</span><span class="fa-lb-personal-name">${escapeStatsHtml(youLabel)}</span><span class="fa-lb-personal-games">${escapeStatsHtml(gamesLabel)}</span><span class="fa-lb-personal-points">${escapeStatsHtml(ptsLabel)}</span></div>` +
        _renderShareControlsHtml(snapshot, lang, 'lb_modal');
    } else {
      const inviteHint = _t(
        'lb_modal_invite_hint',
        'Challenge friends to climb the global board.',
        'Invita a tus amigos a subir en la clasificación global.',
        null,
        lang
      );
      footerEl.innerHTML = `<div class="fa-lb-modal-invite-row"><span class="fa-lb-personal-hint">${escapeStatsHtml(inviteHint)}</span>${_renderShareControlsHtml(snapshot, lang, 'lb_modal')}</div>`;
    }
  }
}

export function openDailyLeaderboardModal(opts = {}) {
  const lang = _getLang(opts.lang);
  _state.lastLang = lang;
  if (opts.period === 'daily' || opts.period === 'weekly') {
    _state.period = opts.period;
  }
  _clearSearchTimer();
  _state.modalSearch = '';
  _state.searchTracked = false;
  const modal = _ensureFullModalEl(lang);
  const searchInput = $id('fa-lb-search-input');
  if (searchInput) searchInput.value = '';
  const fb = $id('fa-lb-nickname-feedback');
  if (fb) fb.classList.add('hidden');
  const nickInput = $id('fa-lb-nickname-input');
  if (nickInput) {
    nickInput.value = getDailyLeaderboardNickname();
    setFieldInvalid(nickInput, 'fa-lb-nickname-feedback', false);
  }

  modal.classList.remove('hidden');
  _renderFullModalContent(lang);

  const initialFocus = opts.focusNickname
    ? nickInput
    : $id('fa-lb-modal-close') || modal.querySelector?.('.fa-lb-modal-panel');
  FootyDialog.open(modal, {
    triggerEl: opts.triggerEl || null,
    initialFocus,
    onClose: () => {
      const wasOpen = !modal.classList.contains('hidden');
      modal.classList.add('hidden');
      _clearSearchTimer();
      if (wasOpen) {
        trackEvent('daily_leaderboard_modal_close', {
          surface: 'full_modal',
          value: _state.period,
          locale: _getLang(),
        });
      }
    },
  });

  trackEvent('daily_leaderboard_modal_open', {
    entry_source: opts.entrySource || (opts.focusNickname ? 'edit_nickname' : 'direct'),
    surface: 'full_modal',
    value: _state.period,
    locale: lang,
  });

  if (!_state.snapshots[_state.period] || opts.refresh) {
    _loadPeriod(_state.period, {
      lang,
      apiUrl: opts.apiUrl,
      fetchImpl: opts.fetchImpl,
      surface: 'full_modal',
    });
  }
  return modal;
}

export function closeDailyLeaderboardModal() {
  const modal = $id('fa-daily-leaderboard-modal');
  if (!modal || modal.classList.contains('hidden')) return;
  modal.classList.add('hidden');
  _clearSearchTimer();
  FootyDialog.close(modal);
  trackEvent('daily_leaderboard_modal_close', {
    surface: 'full_modal',
    value: _state.period,
    locale: _getLang(),
  });
}

export function initLobbyLeaderboard(opts = {}) {
  const lang = _getLang(opts.lang);
  _state.lastLang = lang;
  const section = $id('fa-daily-leaderboard-section');
  if (!section) return null;

  if (!_state.lobbyBound && section.addEventListener) {
    _state.lobbyBound = true;
    const selectLobbyPeriod = (nextPeriod) => {
      if (_state.period !== nextPeriod) {
        const curLang = _getLang();
        _state.period = nextPeriod;
        trackEvent('daily_leaderboard_tab_switch', {
          surface: 'lobby_card',
          value: nextPeriod,
          locale: curLang,
        });
        _renderLobbyCard(curLang);
        if (!_state.snapshots[nextPeriod]) {
          _loadPeriod(nextPeriod, { ...opts, surface: 'lobby_card' });
        }
      }
    };
    const lobbyTablist = section.querySelector?.('[role="tablist"]') || section;
    lobbyTablist.addEventListener?.('keydown', (e) => {
      _handleTablistKeydown(e, ['fa-lb-tab-daily', 'fa-lb-tab-weekly'], selectLobbyPeriod);
    });
    section.addEventListener('click', (e) => {
      const target = e.target?.closest
        ? e.target.closest('[data-lb-period],[data-lb-action]')
        : null;
      if (!target) return;
      const nextPeriod = target.getAttribute?.('data-lb-period');
      if (nextPeriod === 'daily' || nextPeriod === 'weekly') {
        selectLobbyPeriod(nextPeriod);
        return;
      }
      const action = target.getAttribute?.('data-lb-action');
      if (action === 'retry') {
        trackEvent('daily_leaderboard_retry', {
          surface: 'lobby_card',
          value: _state.period,
          locale: _getLang(),
        });
        _loadPeriod(_state.period, { ...opts, surface: 'lobby_card' });
      } else if (action === 'open-modal') {
        openDailyLeaderboardModal({
          triggerEl: target,
          lang: _getLang(),
          entrySource: 'lobby_card',
          ...opts,
        });
      } else if (action === 'edit-nickname') {
        openDailyLeaderboardModal({
          triggerEl: target,
          focusNickname: true,
          lang: _getLang(),
          entrySource: 'lobby_edit_nickname',
          ...opts,
        });
      } else if (action) {
        _handleShareActionClick(action, target, { ...opts, shareSurface: 'lb_card' });
      }
    });
  }

  _renderLobbyCard(lang);
  return _loadPeriod(_state.period, { ...opts, surface: 'lobby_card' });
}

export function renderPostGameLeaderboardCard(container, opts = {}) {
  if (!container) return;
  const lang = _getLang(opts.lang);
  const isEs = lang === 'es';
  const savedNick = getDailyLeaderboardNickname();
  const homeHref = isEs ? '/es/#fa-daily-leaderboard-section' : '/#fa-daily-leaderboard-section';

  if (savedNick) {
    const syncedText = _t(
      'lb_post_game_synced',
      'Synced to Daily Leaderboard as {name}',
      'Sincronizado en la clasificación como {name}',
      { name: savedNick },
      lang
    );
    const viewLabel = _t('lb_post_game_view', 'View Standings', 'Ver Clasificación', null, lang);
    container.className = 'fa-modal-lb-card is-synced';
    container.innerHTML = `<div class="fa-modal-lb-synced-row"><span class="fa-modal-lb-synced-text">${escapeStatsHtml(syncedText)}</span><a href="${homeHref}" class="fa-modal-lb-link">${escapeStatsHtml(viewLabel)}</a></div>`;
    container.querySelector?.('.fa-modal-lb-link')?.addEventListener?.('click', () => {
      trackEvent('daily_leaderboard_cta_click', {
        entry_source: 'post_game_modal',
        surface: 'post_game_modal',
        locale: lang,
      });
    });
    if (!opts.isRestore) {
      syncOptedInDailyScores({
        apiUrl: opts.apiUrl,
        fetchImpl: opts.fetchImpl,
        lang,
        entrySource: 'post_game_modal',
      }).catch(() => {});
    }
    return;
  }

  const title = _t(
    'lb_post_game_title',
    'JOIN DAILY LEADERBOARD',
    'ÚNETE A LA CLASIFICACIÓN DIARIA',
    null,
    lang
  );
  const hint = _t(
    'lb_join_inline_hint',
    'Opt in to post today’s normalized score to the global standings.',
    'Activa tu apodo para subir tu puntuación diaria al ranking global.',
    null,
    lang
  );
  const placeholder = _t(
    'lb_nickname_placeholder',
    'Nickname (2–16 chars)',
    'Apodo (2–16 caracteres)',
    null,
    lang
  );
  const btnLabel = _t('lb_save_sync_btn', 'Save & Sync', 'Guardar y Sincronizar', null, lang);

  const feedbackId = container.id ? `${container.id}-feedback` : 'fa-modal-lb-feedback';
  container.className = 'fa-modal-lb-card';
  container.innerHTML = `<div class="fa-modal-lb-header"><span class="fa-modal-lb-title">${escapeStatsHtml(title)}</span><p class="fa-modal-lb-hint">${escapeStatsHtml(hint)}</p></div><form class="fa-modal-lb-form" novalidate><input type="text" class="fa-lb-nick-input" maxlength="16" placeholder="${escapeStatsHtml(placeholder)}" aria-label="${escapeStatsHtml(placeholder)}" autocomplete="nickname" /><button type="submit" class="fa-lb-cta-btn fa-lb-cta-btn--sm">${escapeStatsHtml(btnLabel)}</button></form><p id="${escapeStatsHtml(feedbackId)}" class="fa-lb-nick-feedback hidden" role="status"></p>`;

  const form = container.querySelector('.fa-modal-lb-form');
  const input = container.querySelector('.fa-lb-nick-input');
  const btn = container.querySelector('button[type="submit"]');
  const fb = container.querySelector('.fa-lb-nick-feedback');
  if (fb && !fb.id) fb.id = feedbackId;
  const resolvedFeedbackId = fb?.id || feedbackId;

  input?.addEventListener('input', () => {
    setFieldInvalid(input, resolvedFeedbackId, false);
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const clean = sanitizeLeaderboardNickname(input?.value || '');
    if (clean.length < 2) {
      trackEvent('daily_leaderboard_error', {
        entry_source: 'post_game_modal',
        surface: 'post_game_modal',
        method: 'manual_submit',
        reason: 'invalid_nickname',
        locale: lang,
      });
      if (fb) {
        fb.textContent = _t(
          'lb_nickname_invalid',
          'Enter a nickname (2–16 characters).',
          'Introduce un apodo (2–16 caracteres).',
          null,
          lang
        );
        fb.classList.remove('hidden', 'is-ok');
        fb.classList.add('is-error');
      }
      setFieldInvalid(input, resolvedFeedbackId, true);
      input?.focus?.();
      return;
    }

    setFieldInvalid(input, resolvedFeedbackId, false);
    const origBtnText = btn?.textContent || '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = _t('lb_saving', 'Syncing...', 'Sincronizando...', null, lang);
    }
    if (fb) fb.classList.add('hidden');

    const localEntries = collectTodayDailyLeaderboardEntries();
    if (
      opts.gameId &&
      opts.score !== undefined &&
      !localEntries.some((item) => item.gameId === opts.gameId)
    ) {
      const rule = DAILY_LEADERBOARD_GAME_RULES[opts.gameId];
      const parsedMax = Number(opts.maxScore);
      const effectiveMax =
        rule && Number.isFinite(parsedMax) && parsedMax >= 1 && parsedMax <= rule.maxScore
          ? parsedMax
          : rule?.maxScore;
      const won = typeof opts.won === 'boolean' ? opts.won : undefined;
      const norm = normalizeDailyGameScore(opts.gameId, opts.score, {
        maxScore: effectiveMax,
        won,
      });
      if (norm !== null) {
        localEntries.push({
          gameId: opts.gameId,
          score: Number(opts.score),
          maxScore: effectiveMax,
          ...(typeof won === 'boolean' ? { won } : {}),
          normalizedPoints: norm,
        });
      }
    }

    const res = await submitDailyLeaderboardScores({
      nickname: clean,
      entries: localEntries,
      updateNicknameOnly: localEntries.length === 0,
      apiUrl: opts.apiUrl,
      fetchImpl: opts.fetchImpl,
    });

    if (res?.status === 'success') {
      setFieldInvalid(input, resolvedFeedbackId, false);
      trackEvent('daily_leaderboard_sync', {
        entry_source: 'post_game_modal',
        method: 'manual_submit',
        daily_completed: localEntries.length,
        locale: lang,
      });
      renderPostGameLeaderboardCard(container, { ...opts, isRestore: true });
    } else {
      trackEvent('daily_leaderboard_error', {
        entry_source: 'post_game_modal',
        surface: 'post_game_modal',
        method: 'manual_submit',
        reason: _classifyLeaderboardError(res),
        locale: lang,
      });
      if (btn) {
        btn.disabled = false;
        btn.textContent = origBtnText;
      }
      if (fb) {
        fb.textContent = _formatErrorMessage(res, lang);
        fb.classList.remove('hidden', 'is-ok');
        fb.classList.add('is-error');
      }
      setFieldInvalid(input, resolvedFeedbackId, true);
    }
  });
}

export function _resetDailyLeaderboardStateForTest() {
  _clearSearchTimer();
  _state.period = 'daily';
  _state.snapshots = { daily: null, weekly: null };
  _state.loading = { daily: false, weekly: false };
  _state.errors = { daily: null, weekly: null };
  _state.lobbyBound = false;
  _state.modalSearch = '';
  _state.lastLang = null;
  _state.searchTracked = false;
}
