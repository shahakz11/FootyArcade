// Global & Private Friend League Daily/Weekly Arcade Leaderboard (zero sign-up via fa_oc_participant_id)
import '../css/lazy-tokens.css';
import '../css/modal-leaderboard-card.css';
import '../css/modal-shell.css';
import '../css/leaderboard.css';
import {
  $id,
  $el,
  getLocale,
  getLocalePrefix,
  pickLocale,
  escapeStatsHtml,
  todayStr,
  getDisplayPrefs,
  FEEDBACK_WEBHOOK_URL,
} from './core.js';

const formatLocaleNumber = (val, l) => {
  const n = +val || 0;
  try {
    return n.toLocaleString({ en: 'en-US', es: 'es-ES', pt: 'pt-BR' }[getLocale(l)] || 'en-US');
  } catch {
    return `${n}`;
  }
};
import { FootyDialog, moveFocusSafely, setFieldInvalid } from './dialog.js';
import { toast } from './notifications.js';
import { GAMES_REGISTRY } from './registry.js';
import { trackEvent } from './analytics.js';
import { fetchGasJson } from './gas-client.js';
import { loadScorecardImageModule } from './daily-scorecard-share.js';
import {
  appendSocialUtm,
  copyTextWithFallback,
  executeWebShareOrCopy,
  openExternalPopup,
} from './share-transport.js';
import {
  DAILY_LEADERBOARD_NICKNAME_KEY,
  sanitizeLeaderboardNickname,
  getDailyLeaderboardNickname,
  getPendingDailyLeaderboardSync,
  hasPendingDailyLeaderboardSync,
  enqueuePendingDailyLeaderboardSync,
  clearPendingDailyLeaderboardSync,
  trLeaderboard,
  renderPostGameLeaderboardPendingView,
  renderPostGameLeaderboardSyncedView,
  renderPostGameLeaderboardFormView,
} from './lazy-utils.js';

export const DAILY_LEADERBOARD_PARTICIPANT_KEY = 'fa_oc_participant_id';
export {
  DAILY_LEADERBOARD_NICKNAME_KEY,
  DAILY_LEADERBOARD_SYNC_QUEUE_KEY,
  sanitizeLeaderboardNickname,
  getDailyLeaderboardNickname,
  getPendingDailyLeaderboardSync,
  hasPendingDailyLeaderboardSync,
  enqueuePendingDailyLeaderboardSync,
  clearPendingDailyLeaderboardSync,
} from './lazy-utils.js';
export const DAILY_LEADERBOARD_LEAGUES_KEY = 'fa_private_leagues_v1';
export const DAILY_LEADERBOARD_SCOPE_KEY = 'fa_daily_lb_scope';
export const PRIVATE_LEAGUE_MAX_JOINED = 10;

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
  footy_grid: { maxScore: 9 },
  career_flight: { maxScore: 5 },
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
  footy_grid: 9,
  career_flight: 5,
};

export const DAILY_LEADERBOARD_CLIENT_CACHE_TTL_MS = 60000;

const _state = {
  period: 'daily',
  scope: 'global',
  snapshots: {},
  fetchedAt: {},
  inflight: {},
  loading: {},
  errors: {},
  lobbyBound: false,
  modalSearch: '',
  modalView: 'standings', // 'standings' | 'manage' | 'deep-link-join'
  pendingInviteCode: '',
  pendingInviteMeta: null,
  pendingInviteError: null,
  pendingInviteLoading: false,
  deferredLobbyLoad: null,
  confirmLeaveCode: '',
  inviteFeedback: '',
  inviteFeedbackError: false,
  inviteFeedbackTimer: null,
  lastLang: null,
  lobbyOpts: null,
  searchTimer: null,
  searchTracked: false,
  editingNickname: false,
  expandedH2HRival: '',
  pendingSyncReplayPromise: null,
};

function _isSnapshotFresh(key) {
  return Boolean(
    _state.snapshots[key] &&
    _state.fetchedAt[key] > 0 &&
    Date.now() - _state.fetchedAt[key] < DAILY_LEADERBOARD_CLIENT_CACHE_TTL_MS
  );
}

const SEARCH_DEBOUNCE_MS = 400;

function _dataPeriodFor(period) {
  if (period === 'all_time') return 'all_time';
  return period === 'weekly' || period === 'h2h' ? 'weekly' : 'daily';
}

function _normalizeLeaderboardPeriod(period, fallback = 'daily') {
  if (period === 'all_time' || period === 'weekly' || period === 'daily') {
    return period;
  }
  return fallback;
}

function _scopeKey(scope, period) {
  return `${scope || 'global'}:${_dataPeriodFor(period)}`;
}

function _clearSearchTimer() {
  if (_state.searchTimer !== null) {
    if (typeof clearTimeout === 'function') clearTimeout(_state.searchTimer);
    _state.searchTimer = null;
  }
}

function _clearInviteFeedbackTimer() {
  if (_state.inviteFeedbackTimer !== null) {
    if (typeof clearTimeout === 'function') clearTimeout(_state.inviteFeedbackTimer);
    _state.inviteFeedbackTimer = null;
  }
}

function _setInviteFeedback(msg, isError, lang) {
  _clearInviteFeedbackTimer();
  _state.inviteFeedback = msg;
  _state.inviteFeedbackError = Boolean(isError);
  _renderFullModalContent(lang);
  if (msg && typeof setTimeout === 'function') {
    _state.inviteFeedbackTimer = setTimeout(() => {
      _state.inviteFeedbackTimer = null;
      _state.inviteFeedback = '';
      _state.inviteFeedbackError = false;
      _renderFullModalContent(_getLang());
    }, 2600);
  }
}

const CLASSIFIED_LEADERBOARD_ERROR_CODES = new Set([
  'invalid_nickname',
  'invalid_date',
  'invalid_entries',
  'invalid_participant',
  'http_error',
  'invalid_payload',
  'fetch_unavailable',
  'network_error',
  'lock_timeout',
  'timeout',
  'league_not_found',
  'league_full',
  'max_leagues_reached',
  'invalid_league_code',
  'invalid_league_name',
]);

const STALE_DATE_LEADERBOARD_ERROR_RE = /backfilling past or future dates is not allowed/i;

function _scopeAnalyticsType(scope = _state.scope) {
  return scope && scope !== 'global' ? 'private_league' : 'global';
}

function _classifyLeaderboardError(res) {
  if (!res) return 'network_error';
  if (res.status === 'rate_limited') return 'rate_limited';
  if (res.code === 'lock_timeout' || res.code === 'timeout') {
    return res.code;
  }
  if (CLASSIFIED_LEADERBOARD_ERROR_CODES.has(res.code)) {
    return res.code;
  }
  if (res.retryable === true) {
    return 'lock_timeout';
  }
  const msg = String(res.message || '');
  if (/^HTTP\s+\d+/.test(msg)) return 'http_error';
  if (msg === 'Invalid response') return 'invalid_payload';
  if (msg === 'Fetch unavailable') return 'fetch_unavailable';
  if (msg === 'Network error') return 'network_error';
  if (res.status === 'error' && STALE_DATE_LEADERBOARD_ERROR_RE.test(msg)) return 'invalid_date';
  return res.status === 'error' ? 'server_error' : 'network_error';
}

function _getLang(explicitLang) {
  if (explicitLang) return getLocale(explicitLang);
  if (_state.lastLang) return getLocale(_state.lastLang);
  return getLocale();
}

function _t(key, fallbackEn, fallbackEs, vars, lang, fallbackPt) {
  return trLeaderboard(key, fallbackEn, fallbackEs, vars, _getLang(lang), fallbackPt);
}

function _fmtNum(n, lang) {
  return formatLocaleNumber(n, _getLang(lang));
}

function _formatGamesLabel(completed, maxGames, lang) {
  const safeCompleted = Math.max(0, Math.round(Number(completed) || 0));
  if (maxGames === null || maxGames === undefined || !(Number(maxGames) > 0)) {
    return _t(
      'lb_games_uncapped',
      '{completed} games',
      '{completed} juegos',
      { completed: _fmtNum(safeCompleted, lang) },
      lang,
      '{completed} jogos'
    );
  }
  return _t(
    'lb_games_label',
    '{completed}/{total} games',
    '{completed}/{total} juegos',
    { completed: safeCompleted, total: maxGames },
    lang,
    '{completed}/{total} jogos'
  );
}

export function buildGlobalLeaderboardUrl(lang, utmSource = 'share', period = 'daily') {
  const resolvedLang = _getLang(lang);
  const safePeriod = _normalizeLeaderboardPeriod(period, 'daily');
  const safeSource = String(utmSource || 'share')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  const base = `https://playmaker.best${getLocalePrefix(resolvedLang)}/`;
  const campaign =
    safeSource === 'invite' ? 'global_leaderboard_invite' : `global_leaderboard_${safePeriod}`;
  return `${base}?utm_source=${encodeURIComponent(safeSource || 'share')}&utm_medium=social_share&utm_campaign=${encodeURIComponent(campaign)}#fa-daily-leaderboard-section`;
}

export function buildGlobalLeaderboardShareText(snapshot, opts = {}) {
  const lang = _getLang(opts.lang);
  const period = _normalizeLeaderboardPeriod(opts.period || snapshot?.period, 'daily');
  const isAllTime = period === 'all_time';
  const isWeekly = period === 'weekly';
  const maxGames = isAllTime ? null : snapshot?.maxGames || (isWeekly ? 84 : 12);
  const me = opts.me || snapshot?.me;
  const utmSource = opts.utmSource || 'share';
  const url = opts.url || buildGlobalLeaderboardUrl(lang, utmSource, period);

  if (!me) {
    return buildGlobalLeaderboardInviteText({ lang, period, url });
  }

  const pts = _fmtNum(me.totalPoints, lang);
  const games = isAllTime ? _fmtNum(me.gamesCompleted, lang) : `${me.gamesCompleted}/${maxGames}`;
  const periodLabel = pickLocale(
    isAllTime
      ? {
          en: 'All-Time Leaderboard',
          es: 'Clasificación Histórica',
          pt: 'Classificação Geral',
        }
      : isWeekly
        ? {
            en: 'Weekly Leaderboard',
            es: 'Clasificación Semanal',
            pt: 'Classificação Semanal',
          }
        : {
            en: 'Daily Leaderboard',
            es: 'Clasificación Diaria',
            pt: 'Classificação Diária',
          },
    lang
  );
  const headline = `🏆 Playmaker · ${periodLabel}`;
  const statsLine = pickLocale(
    {
      en: `Ranked #${me.rank} · ${pts} pts (${games} games)`,
      es: `Puesto #${me.rank} · ${pts} pts (${games} juegos)`,
      pt: `Posição #${me.rank} · ${pts} pts (${games} jogos)`,
    },
    lang
  );
  const ctaLine = pickLocale(
    {
      en: 'Can you beat my global rank?',
      es: '¿Puedes superar mi puesto global?',
      pt: 'Você consegue superar minha posição global?',
    },
    lang
  );
  return `${headline}\n${statsLine}\n${ctaLine}\n🔗 ${url}`;
}

export function buildGlobalLeaderboardInviteText(opts = {}) {
  const lang = _getLang(opts.lang);
  const period = _normalizeLeaderboardPeriod(opts.period, 'daily');
  const url = opts.url || buildGlobalLeaderboardUrl(lang, 'invite', period);
  return pickLocale(
    {
      en: `⚽ Play all 12 daily football trivia games on Playmaker and climb the Global Leaderboard!\n🔗 ${url}`,
      es: `⚽ ¡Compite conmigo en los 12 juegos diarios de fútbol de Playmaker y sube a la Clasificación Global!\n🔗 ${url}`,
      pt: `⚽ Jogue os 12 desafios diários de futebol no Playmaker e suba na Classificação Global!\n🔗 ${url}`,
    },
    lang
  );
}

export function buildPrivateLeagueShareText(snapshot, league, opts = {}) {
  const lang = _getLang(opts.lang);
  const isH2H = opts.isH2H === true || opts.period === 'h2h';
  const period =
    opts.period === 'h2h'
      ? 'weekly'
      : _normalizeLeaderboardPeriod(opts.period || snapshot?.period, 'daily');
  const isAllTime = period === 'all_time';
  const isWeekly = period === 'weekly';
  const maxGames = isAllTime ? null : snapshot?.maxGames || (isWeekly ? 84 : 12);
  const me = opts.me || snapshot?.me;
  const code = normalizePrivateLeagueCode(league?.code || snapshot?.league?.code || opts.scope);
  const leagueName =
    sanitizePrivateLeagueName(league?.name || snapshot?.league?.name) ||
    code ||
    pickLocale({ en: 'Private League', es: 'Liga Privada', pt: 'Liga Privada' }, lang);
  const utmSource = opts.utmSource || 'copy';
  const rivals = Array.isArray(snapshot?.headToHead) ? snapshot.headToHead : [];

  if (isH2H && rivals.length > 0) {
    const url = opts.url || buildPrivateLeagueInviteUrl(code, lang, utmSource, 'h2h');
    const totalW = rivals.reduce((s, r) => s + (Number(r.wins) || 0), 0);
    const totalD = rivals.reduce((s, r) => s + (Number(r.draws) || 0), 0);
    const totalL = rivals.reduce((s, r) => s + (Number(r.losses) || 0), 0);
    const totalShared = rivals.reduce((s, r) => s + (Number(r.sharedGames) || 0), 0);
    const periodLabel = pickLocale(
      { en: 'Head-to-Head', es: 'Cara a cara', pt: 'Confronto direto' },
      lang
    );
    const headline = `🏆 Playmaker · ${leagueName} (${periodLabel})`;
    const statsLine = pickLocale(
      {
        en: `7-Day Rivalry Record: ${totalW}W - ${totalD}D - ${totalL}L across ${totalShared} shared puzzles`,
        es: `Historial de 7 días: ${totalW}V - ${totalD}E - ${totalL}D en ${totalShared} retos compartidos`,
        pt: `Histórico de 7 dias: ${totalW}V - ${totalD}E - ${totalL}D em ${totalShared} jogos em comum`,
      },
      lang
    );
    const ctaLine = code
      ? pickLocale(
          {
            en: `Join with code ${code} — think you can beat my rivalry record?`,
            es: `Únete con el código ${code} — ¿puedes superar mi historial cara a cara?`,
            pt: `Entre com o código ${code} — consegue superar meu histórico no confronto direto?`,
          },
          lang
        )
      : pickLocale(
          {
            en: 'Think you can beat my Head-to-Head record?',
            es: '¿Puedes superar mi historial cara a cara?',
            pt: 'Consegue superar meu histórico no confronto direto?',
          },
          lang
        );
    return `${headline}\n${statsLine}\n${ctaLine}\n🔗 ${url}`;
  }

  const url = opts.url || buildPrivateLeagueInviteUrl(code, lang, utmSource, period);

  if (!me) {
    return buildPrivateLeagueInviteText({ code, name: leagueName }, { lang, url, utmSource });
  }

  const pts = _fmtNum(me.totalPoints, lang);
  const games = isAllTime ? _fmtNum(me.gamesCompleted, lang) : `${me.gamesCompleted}/${maxGames}`;
  const periodLabel = pickLocale(
    isAllTime
      ? { en: 'All-Time', es: 'Histórica', pt: 'Geral' }
      : isWeekly
        ? { en: 'Weekly', es: 'Semanal', pt: 'Semanal' }
        : { en: 'Daily', es: 'Diaria', pt: 'Diária' },
    lang
  );
  const headline = `🏆 Playmaker · ${leagueName} (${periodLabel})`;
  const statsLine = pickLocale(
    {
      en: `Ranked #${me.rank} · ${pts} pts (${games} games)`,
      es: `Puesto #${me.rank} · ${pts} pts (${games} juegos)`,
      pt: `Posição #${me.rank} · ${pts} pts (${games} jogos)`,
    },
    lang
  );
  const ctaLine = code
    ? pickLocale(
        {
          en: `Join with code ${code} — can you beat my rank?`,
          es: `Únete con el código ${code} — ¿puedes superarme?`,
          pt: `Entre com o código ${code} — consegue superar minha posição?`,
        },
        lang
      )
    : pickLocale(
        {
          en: 'Can you beat my league rank?',
          es: '¿Puedes superar mi puesto en la liga?',
          pt: 'Consegue superar minha posição na liga?',
        },
        lang
      );
  return `${headline}\n${statsLine}\n${ctaLine}\n🔗 ${url}`;
}

export function buildPrivateLeagueInviteText(league, opts = {}) {
  const lang = _getLang(opts.lang);
  const code = normalizePrivateLeagueCode(league?.code || opts.scope);
  const leagueName =
    sanitizePrivateLeagueName(league?.name) ||
    code ||
    pickLocale({ en: 'Private League', es: 'Liga Privada', pt: 'Liga Privada' }, lang);
  const utmSource = opts.utmSource || 'invite';
  const url = opts.url || buildPrivateLeagueInviteUrl(code, lang, utmSource, 'invite');
  return pickLocale(
    {
      en: `⚽ Join my Playmaker private league "${leagueName}"! Play all 12 daily football trivia games — code: ${code}\n🔗 ${url}`,
      es: `⚽ ¡Únete a mi liga privada "${leagueName}" en Playmaker! Juega los 12 retos diarios de fútbol — código: ${code}\n🔗 ${url}`,
      pt: `⚽ Entre na minha liga privada "${leagueName}" no Playmaker! Jogue os 12 desafios diários de futebol — código: ${code}\n🔗 ${url}`,
    },
    lang
  );
}

function _resolveShareContext(opts = {}) {
  const period =
    opts.period === 'h2h'
      ? 'weekly'
      : _normalizeLeaderboardPeriod(
          opts.period || opts.snapshot?.period,
          _dataPeriodFor(_state.period)
        );

  let scope;
  if (opts.scope !== undefined && opts.scope !== null && opts.scope !== '') {
    scope = opts.scope === 'global' ? 'global' : normalizePrivateLeagueCode(opts.scope) || 'global';
  } else if (opts.league?.code) {
    scope = normalizePrivateLeagueCode(opts.league.code) || 'global';
  } else if (opts.snapshot?.league?.code) {
    scope = normalizePrivateLeagueCode(opts.snapshot.league.code) || 'global';
  } else if (opts.snapshot && !opts.snapshot.league) {
    scope = 'global';
  } else {
    scope = _state.scope || 'global';
  }

  const isPrivate = scope !== 'global';
  const snapshot = opts.snapshot || _state.snapshots[_scopeKey(scope, period)] || null;
  const isH2H = Boolean(
    isPrivate &&
    (opts.isH2H === true ||
      opts.period === 'h2h' ||
      (!opts.period && !opts.snapshot && _state.period === 'h2h') ||
      (!opts.period &&
        opts.isH2H !== false &&
        _state.period === 'h2h' &&
        snapshot?.period === 'weekly'))
  );
  const activePeriod = isH2H ? 'h2h' : period;
  let league = null;
  if (isPrivate) {
    const activeInfo = _getActiveLeagueInfo(scope);
    const snapLeague = snapshot?.league;
    const rawCount =
      opts.league?.memberCount ??
      snapLeague?.memberCount ??
      activeInfo?.memberCount ??
      snapshot?.totalPlayers;
    league = {
      code: scope,
      name:
        sanitizePrivateLeagueName(opts.league?.name || snapLeague?.name || activeInfo?.name) ||
        scope,
      ...(typeof rawCount === 'number' && Number.isFinite(rawCount)
        ? { memberCount: rawCount }
        : {}),
    };
  }

  return { period, activePeriod, isH2H, scope, isPrivate, snapshot, league };
}

function _buildShareAnalyticsMeta(ctx, channel, shareSurface) {
  const scopeTag = ctx.isPrivate ? 'private' : 'global';
  const detailsParts = [
    `period: ${ctx.activePeriod || ctx.period}`,
    `scope: ${scopeTag}`,
    `share_channel: ${channel}`,
    `share_surface: ${shareSurface}`,
  ];
  return {
    extraDetails: detailsParts.join(' | '),
  };
}

export function buildGlobalLeaderboardScorecardPayload(snapshot, opts = {}) {
  const lang = _getLang(opts.lang);
  const period = _normalizeLeaderboardPeriod(opts.period || snapshot?.period, 'daily');
  const isAllTime = period === 'all_time';
  const isWeekly = period === 'weekly';
  const maxGames = isAllTime ? null : snapshot?.maxGames || (isWeekly ? 84 : 12);
  const entries = Array.isArray(snapshot?.entries) ? snapshot.entries.slice(0, 5) : [];
  const me = opts.me || snapshot?.me || null;
  const utcDate = snapshot?.utcDate || opts.utcDate || todayStr();
  const rawLeague = opts.league || snapshot?.league || null;
  const leagueCode = normalizePrivateLeagueCode(rawLeague?.code);
  const leagueName = sanitizePrivateLeagueName(rawLeague?.name) || leagueCode;
  const memberCount =
    typeof rawLeague?.memberCount === 'number'
      ? rawLeague.memberCount
      : typeof snapshot?.totalPlayers === 'number'
        ? snapshot.totalPlayers
        : entries.length;
  const league = leagueCode ? { code: leagueCode, name: leagueName, memberCount } : null;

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
    ...(league ? { league } : {}),
    lang,
    displayPrefs: opts.displayPrefs || getDisplayPrefs(),
  };
}

export async function shareGlobalLeaderboardRankText(opts = {}) {
  const lang = _getLang(opts.lang);
  const ctx = _resolveShareContext(opts);
  const { period, isH2H, isPrivate, snapshot, league } = ctx;
  const hasH2H = Boolean(
    isH2H && Array.isArray(snapshot?.headToHead) && snapshot.headToHead.length > 0
  );
  const sharePeriod = hasH2H ? 'h2h' : period;
  const shareSurface = opts.shareSurface || 'lb_card';
  const webShareUrl =
    opts.url ||
    (isPrivate
      ? buildPrivateLeagueInviteUrl(league.code, lang, 'web_share', sharePeriod)
      : buildGlobalLeaderboardUrl(lang, 'web_share', period));
  const clipboardUrl =
    opts.url ||
    (isPrivate
      ? buildPrivateLeagueInviteUrl(league.code, lang, 'copy', sharePeriod)
      : buildGlobalLeaderboardUrl(lang, 'copy', period));
  const webShareText = isPrivate
    ? buildPrivateLeagueShareText(snapshot, league, {
        lang,
        period: sharePeriod,
        isH2H: hasH2H,
        url: webShareUrl,
        utmSource: 'web_share',
      })
    : buildGlobalLeaderboardShareText(snapshot, {
        lang,
        period,
        url: webShareUrl,
        utmSource: 'web_share',
      });
  const clipboardText = isPrivate
    ? buildPrivateLeagueShareText(snapshot, league, {
        lang,
        period: sharePeriod,
        isH2H: hasH2H,
        url: clipboardUrl,
        utmSource: 'copy',
      })
    : buildGlobalLeaderboardShareText(snapshot, {
        lang,
        period,
        url: clipboardUrl,
        utmSource: 'copy',
      });
  const title = isPrivate
    ? `Playmaker · ${league.name}`
    : pickLocale(
        {
          en: 'Playmaker · Global Leaderboard',
          es: 'Playmaker · Clasificación Global',
          pt: 'Playmaker · Classificação Global',
        },
        lang
      );
  const analyticsMeta = _buildShareAnalyticsMeta(ctx, 'text', shareSurface);

  const res = await executeWebShareOrCopy({
    title,
    shareText: webShareText,
    shareUrl: webShareUrl,
    clipboardText,
    clipboardUrl,
    forceClipboard: Boolean(opts.forceClipboard),
    navigatorObj: opts.navigatorObj,
    windowObj: opts.windowObj,
  });

  if (res.method === 'cancelled') {
    trackEvent('daily_leaderboard_shared', {
      locale: lang,
      value: sharePeriod,
      share_channel: 'text',
      share_surface: shareSurface,
      method: 'native_share_cancelled',
      ...(isPrivate ? {} : { shareUrl: res.url }),
      ...analyticsMeta,
    });
    return { method: 'cancelled', text: res.text, url: res.url };
  }

  const { method, text, url } = res;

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
    value: sharePeriod,
    share_channel: 'text',
    share_surface: shareSurface,
    method,
    ...(isPrivate ? {} : { shareUrl: url }),
    ...analyticsMeta,
  });

  return { method, text, url };
}

function _dispatchLeaderboardWhatsAppShare({
  eventName,
  lang,
  period,
  isPrivate,
  shareSurface,
  url,
  text,
  waUrl,
  analyticsMeta,
  opts,
}) {
  const { opened } = openExternalPopup(waUrl, {
    openImpl: opts.openImpl,
    windowObj: opts.windowObj,
  });
  const baseEvent = {
    locale: lang,
    value: period,
    share_channel: 'whatsapp',
    share_surface: shareSurface,
    ...(isPrivate ? {} : { shareUrl: url }),
    ...analyticsMeta,
  };
  if (opened) {
    trackEvent(eventName, { ...baseEvent, method: 'whatsapp' });
    return { method: 'whatsapp', opened: true, text, url, waUrl };
  }
  copyTextWithFallback(text, opts.navigatorObj).then((copied) => {
    if (copied) {
      toast(
        _t(
          'popup_blocked_copied_toast',
          'Pop-up blocked — result copied to clipboard! 📋',
          'Ventana bloqueada — ¡resultado copiado al portapapeles! 📋',
          null,
          lang
        ),
        'info'
      );
    } else {
      toast(
        _t(
          'popup_blocked_manual_toast',
          'Pop-up blocked — copy your result below.',
          'Ventana bloqueada — copia tu resultado abajo.',
          null,
          lang
        ),
        'error'
      );
    }
    trackEvent(eventName, {
      ...baseEvent,
      method: copied ? 'popup_blocked_clipboard' : 'popup_blocked_manual_copy',
      outcome_reason: 'popup_blocked',
    });
  });
  return { method: 'popup_blocked', opened: false, text, url, waUrl };
}

export function shareGlobalLeaderboardRankWhatsApp(opts = {}) {
  const lang = _getLang(opts.lang);
  const ctx = _resolveShareContext(opts);
  const { period, isH2H, isPrivate, snapshot, league } = ctx;
  const hasH2H = Boolean(
    isH2H && Array.isArray(snapshot?.headToHead) && snapshot.headToHead.length > 0
  );
  const sharePeriod = hasH2H ? 'h2h' : period;
  const shareSurface = opts.shareSurface || 'lb_card';
  const url =
    opts.url ||
    (isPrivate
      ? buildPrivateLeagueInviteUrl(league.code, lang, 'whatsapp', sharePeriod)
      : buildGlobalLeaderboardUrl(lang, 'whatsapp', period));
  const text = isPrivate
    ? buildPrivateLeagueShareText(snapshot, league, {
        lang,
        period: sharePeriod,
        isH2H: hasH2H,
        url,
        utmSource: 'whatsapp',
      })
    : buildGlobalLeaderboardShareText(snapshot, {
        lang,
        period,
        url,
        utmSource: 'whatsapp',
      });
  const waUrl = `https://wa.me/?text=${encodeURIComponent(text)}`;
  const analyticsMeta = _buildShareAnalyticsMeta(ctx, 'whatsapp', shareSurface);

  return _dispatchLeaderboardWhatsAppShare({
    eventName: 'daily_leaderboard_shared',
    lang,
    period: sharePeriod,
    isPrivate,
    shareSurface,
    url,
    text,
    waUrl,
    analyticsMeta,
    opts,
  });
}

export function sharePrivateLeagueInviteWhatsApp(opts = {}) {
  const lang = _getLang(opts.lang);
  const ctx = _resolveShareContext(opts);
  const { period, isPrivate, league } = ctx;
  const shareSurface = opts.shareSurface || 'lb_modal_invite_bar';
  const url =
    opts.url ||
    (isPrivate
      ? buildPrivateLeagueInviteUrl(league.code, lang, 'whatsapp', 'invite')
      : buildGlobalLeaderboardUrl(lang, 'whatsapp', period));
  const text = isPrivate
    ? buildPrivateLeagueInviteText(league, { lang, url, utmSource: 'whatsapp' })
    : buildGlobalLeaderboardInviteText({ lang, period, url });
  const waUrl = `https://wa.me/?text=${encodeURIComponent(text)}`;
  const analyticsMeta = _buildShareAnalyticsMeta(ctx, 'whatsapp', shareSurface);

  return _dispatchLeaderboardWhatsAppShare({
    eventName: 'daily_leaderboard_invite_clicked',
    lang,
    period,
    isPrivate,
    shareSurface,
    url,
    text,
    waUrl,
    analyticsMeta,
    opts,
  });
}

export async function shareGlobalLeaderboardRankImage(opts = {}) {
  const lang = _getLang(opts.lang);
  const ctx = _resolveShareContext(opts);
  const { period, isPrivate, snapshot, league } = ctx;
  const shareSurface = opts.shareSurface || 'lb_card';
  const url =
    opts.url ||
    (isPrivate
      ? buildPrivateLeagueInviteUrl(league.code, lang, 'image', period)
      : buildGlobalLeaderboardUrl(lang, 'image', period));
  const payload = buildGlobalLeaderboardScorecardPayload(snapshot, {
    lang,
    period,
    ...(league ? { league } : {}),
    displayPrefs: opts.displayPrefs,
  });
  const dateTag = payload.utcDate || todayStr();
  const filename = isPrivate
    ? `playmaker-league-${league.code.toLowerCase()}-${period}-${dateTag}.png`
    : `playmaker-leaderboard-${period}-${dateTag}.png`;
  const title = isPrivate
    ? `Playmaker · ${league.name}`
    : pickLocale(
        period === 'all_time'
          ? {
              en: 'Playmaker · All-Time Leaderboard',
              es: 'Playmaker · Clasificación Histórica',
              pt: 'Playmaker · Classificação Geral',
            }
          : period === 'weekly'
            ? {
                en: 'Playmaker · Weekly Leaderboard',
                es: 'Playmaker · Clasificación Semanal',
                pt: 'Playmaker · Classificação Semanal',
              }
            : {
                en: 'Playmaker · Daily Leaderboard',
                es: 'Playmaker · Clasificación Diaria',
                pt: 'Playmaker · Classificação Diária',
              },
        lang
      );
  const text = isPrivate
    ? buildPrivateLeagueShareText(snapshot, league, { lang, period, url, utmSource: 'image' })
    : buildGlobalLeaderboardShareText(snapshot, {
        lang,
        period,
        url,
        utmSource: 'image',
      });
  const analyticsMeta = _buildShareAnalyticsMeta(ctx, 'image', shareSurface);

  const trackImg = (method, extra = {}) => {
    trackEvent('daily_leaderboard_shared', {
      locale: lang,
      value: period,
      share_channel: 'image',
      share_surface: shareSurface,
      method,
      ...(isPrivate ? {} : { shareUrl: url }),
      ...analyticsMeta,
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
    const renderer = await loadScorecardImageModule(opts.loadRenderer);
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
  const ctx = _resolveShareContext(opts);
  const { period, isPrivate, league } = ctx;
  const shareSurface = opts.shareSurface || 'lb_card';
  const clipboardUrl =
    opts.url ||
    (isPrivate
      ? buildPrivateLeagueInviteUrl(league.code, lang, 'invite', 'invite')
      : buildGlobalLeaderboardUrl(lang, 'invite', period));
  const webShareUrl =
    opts.url ||
    (isPrivate
      ? buildPrivateLeagueInviteUrl(league.code, lang, 'web_share', 'invite')
      : appendSocialUtm(buildGlobalLeaderboardUrl(lang, 'invite', period), {
          utmSource: 'web_share',
          utmCampaign: 'global_leaderboard_invite',
        }));
  const webShareText = isPrivate
    ? buildPrivateLeagueInviteText(league, { lang, url: webShareUrl, utmSource: 'web_share' })
    : buildGlobalLeaderboardInviteText({ lang, period, url: webShareUrl });
  const clipboardText = isPrivate
    ? buildPrivateLeagueInviteText(league, { lang, url: clipboardUrl, utmSource: 'invite' })
    : buildGlobalLeaderboardInviteText({ lang, period, url: clipboardUrl });
  const title = isPrivate
    ? `Playmaker · ${league.name}`
    : pickLocale(
        {
          en: 'Playmaker · Daily Football Games',
          es: 'Playmaker · Juegos Diarios de Fútbol',
          pt: 'Playmaker · Jogos Diários de Futebol',
        },
        lang
      );
  const analyticsMeta = _buildShareAnalyticsMeta(ctx, 'invite', shareSurface);

  const res = await executeWebShareOrCopy({
    title,
    shareText: webShareText,
    shareUrl: webShareUrl,
    clipboardText,
    clipboardUrl,
    forceClipboard: Boolean(opts.forceClipboard),
    navigatorObj: opts.navigatorObj,
    windowObj: opts.windowObj,
  });

  if (res.method === 'cancelled') {
    trackEvent('daily_leaderboard_invite_clicked', {
      locale: lang,
      value: period,
      share_channel: 'invite',
      share_surface: shareSurface,
      method: 'native_share_cancelled',
      ...(isPrivate ? {} : { shareUrl: res.url }),
      ...analyticsMeta,
    });
    return { method: 'cancelled', text: res.text, url: res.url };
  }

  const { method, text, url } = res;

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
    ...(isPrivate ? {} : { shareUrl: url }),
    ...analyticsMeta,
  });

  return { method, text, url };
}

function _renderShareControlsHtml(snapshot, lang, surface, opts = {}) {
  const showInvite = opts.includeInvite !== false;
  const isH2H = Boolean(
    opts.isH2H ?? (_state.scope && _state.scope !== 'global' && _state.period === 'h2h')
  );
  const hasH2H = Boolean(
    isH2H && Array.isArray(snapshot?.headToHead) && snapshot.headToHead.length > 0
  );
  const shareRankLabel = hasH2H
    ? pickLocale(
        {
          en: 'Share H2H Record',
          es: 'Compartir Cara a Cara',
          pt: 'Compartilhar Confronto',
        },
        lang
      )
    : _t('lb_share_rank', 'Share My Rank', 'Compartir Puesto', null, lang, 'Compartilhar Posição');
  const waAria = hasH2H
    ? pickLocale(
        {
          en: 'WhatsApp: Share your Head-to-Head record',
          es: 'WhatsApp: Compartir tu historial cara a cara',
          pt: 'WhatsApp: Compartilhar seu confronto direto',
        },
        lang
      )
    : _t(
        'lb_share_wa_aria',
        'WhatsApp: Share your rank',
        'WhatsApp: Compartir tu puesto',
        null,
        lang,
        'WhatsApp: Compartilhar sua posição'
      );
  const pngLabel = isH2H
    ? pickLocale({ en: 'Weekly PNG', es: 'PNG Semanal', pt: 'PNG Semanal' }, lang)
    : _t('lb_share_png', 'PNG Card', 'Tarjeta PNG', null, lang, 'Cartão PNG');
  const pngDesc = isH2H
    ? pickLocale(
        {
          en: 'Download or share 1080x1080 weekly standings image',
          es: 'Descargar o compartir imagen 1080x1080 de tu puesto semanal',
          pt: 'Baixar ou compartilhar imagem 1080x1080 da sua posição semanal',
        },
        lang
      )
    : _t(
        'lb_share_png_aria',
        'Download or share 1080x1080 rank image',
        'Descargar o compartir imagen 1080x1080 de tu puesto',
        null,
        lang,
        'Baixar ou compartilhar imagem 1080x1080 da sua posição'
      );
  const pngDescId = `fa-lb-png-desc-${escapeStatsHtml(surface)}`;
  const inviteLabel = _t('lb_invite_friends', 'Invite Friends', 'Invitar Amigos', null, lang);

  const rankBtns = snapshot?.me
    ? `<button type="button" class="fa-lb-share-btn fa-lb-share-btn--accent" data-lb-action="share-text" data-lb-surface="${escapeStatsHtml(surface)}">${escapeStatsHtml(shareRankLabel)}</button>` +
      `<button type="button" class="fa-lb-share-btn fa-lb-share-btn--wa" data-lb-action="share-wa" data-lb-surface="${escapeStatsHtml(surface)}" aria-label="${escapeStatsHtml(waAria)}">WhatsApp</button>` +
      `<button type="button" class="fa-lb-share-btn" data-lb-action="share-png" data-lb-surface="${escapeStatsHtml(surface)}" aria-describedby="${pngDescId}">${escapeStatsHtml(pngLabel)}</button>` +
      `<span id="${pngDescId}" class="fa-sr-only">${escapeStatsHtml(pngDesc)}</span>`
    : '';

  const inviteBtn = showInvite
    ? `<button type="button" class="fa-lb-share-btn fa-lb-share-btn--invite" data-lb-action="invite-friends" data-lb-surface="${escapeStatsHtml(surface)}">${escapeStatsHtml(inviteLabel)}</button>`
    : '';

  if (!rankBtns && !inviteBtn) return '';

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

export function normalizePrivateLeagueCode(raw) {
  if (raw === undefined || raw === null) return '';
  const cleaned = String(raw)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  return /^[A-Z0-9]{6}$/.test(cleaned) ? cleaned : '';
}

export function sanitizePrivateLeagueName(raw) {
  if (raw === undefined || raw === null) return '';
  return (
    String(raw)
      .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
      .replace(/<[^>]*>/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/[<>"'`\u0000-\u001F\u007F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 24)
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

export function setDailyLeaderboardNickname(raw) {
  const clean = sanitizeLeaderboardNickname(raw);
  if (clean.length < 2) return '';
  try {
    localStorage.setItem(DAILY_LEADERBOARD_NICKNAME_KEY, clean);
  } catch (_) {}
  return clean;
}

export function getJoinedPrivateLeagues() {
  try {
    const raw = localStorage.getItem(DAILY_LEADERBOARD_LEAGUES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set();
    const out = [];
    for (let i = 0; i < parsed.length; i++) {
      const item = parsed[i];
      if (!item || typeof item !== 'object') continue;
      const code = normalizePrivateLeagueCode(item.code);
      if (!code || seen.has(code)) continue;
      seen.add(code);
      const name = sanitizePrivateLeagueName(item.name) || code;
      out.push({
        code,
        name,
        joinedAt: typeof item.joinedAt === 'string' ? item.joinedAt : '',
      });
      if (out.length >= PRIVATE_LEAGUE_MAX_JOINED) break;
    }
    return out;
  } catch (_) {
    return [];
  }
}

export function saveJoinedPrivateLeagues(leagues) {
  const list = Array.isArray(leagues) ? leagues : [];
  const seen = new Set();
  const clean = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== 'object') continue;
    const code = normalizePrivateLeagueCode(item.code);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    clean.push({
      code,
      name: sanitizePrivateLeagueName(item.name) || code,
      joinedAt: typeof item.joinedAt === 'string' ? item.joinedAt : new Date().toISOString(),
    });
    if (clean.length >= PRIVATE_LEAGUE_MAX_JOINED) break;
  }
  try {
    localStorage.setItem(DAILY_LEADERBOARD_LEAGUES_KEY, JSON.stringify(clean));
  } catch (_) {}
  return clean;
}

function _upsertLocalLeague(league) {
  const code = normalizePrivateLeagueCode(league?.code);
  if (!code) return getJoinedPrivateLeagues();
  const name = sanitizePrivateLeagueName(league?.name) || code;
  const existing = getJoinedPrivateLeagues();
  const idx = existing.findIndex((l) => l.code === code);
  if (idx !== -1) {
    existing[idx] = { ...existing[idx], name };
  } else {
    existing.push({ code, name, joinedAt: new Date().toISOString() });
  }
  return saveJoinedPrivateLeagues(existing);
}

function _removeLocalLeague(code) {
  const norm = normalizePrivateLeagueCode(code);
  if (!norm) return getJoinedPrivateLeagues();
  const filtered = getJoinedPrivateLeagues().filter((l) => l.code !== norm);
  return saveJoinedPrivateLeagues(filtered);
}

export function getSelectedLeaderboardScope() {
  try {
    const raw = localStorage.getItem(DAILY_LEADERBOARD_SCOPE_KEY);
    if (!raw || raw === 'global') return 'global';
    const code = normalizePrivateLeagueCode(raw);
    if (!code) return 'global';
    const joined = getJoinedPrivateLeagues();
    return joined.some((l) => l.code === code) ? code : 'global';
  } catch (_) {
    return 'global';
  }
}

export function setSelectedLeaderboardScope(scope) {
  const norm = scope && scope !== 'global' ? normalizePrivateLeagueCode(scope) : '';
  const resolved = norm || 'global';
  _state.scope = resolved;
  try {
    localStorage.setItem(DAILY_LEADERBOARD_SCOPE_KEY, resolved);
  } catch (_) {}
  return resolved;
}

export function buildPrivateLeagueInviteUrl(code, lang, utmSource = 'invite', period = 'invite') {
  const norm = normalizePrivateLeagueCode(code);
  if (!norm) return '';
  const resolvedLang = _getLang(lang);
  const origin =
    typeof window !== 'undefined' && window.location && window.location.origin
      ? window.location.origin
      : 'https://playmaker.best';
  const basePath = `${getLocalePrefix(resolvedLang)}/`;
  const safeSource =
    String(utmSource || 'invite')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '') || 'invite';
  const campaign =
    period === 'daily' || period === 'weekly' || period === 'all_time' || period === 'h2h'
      ? `private_league_${period}`
      : 'private_league_invite';
  return `${origin}${basePath}?league=${encodeURIComponent(norm)}&utm_source=${encodeURIComponent(safeSource)}&utm_medium=social_share&utm_campaign=${encodeURIComponent(campaign)}`;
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
  const period = _normalizeLeaderboardPeriod(opts.period, 'daily');
  const participantId = opts.participantId || getLeaderboardParticipantId();
  const baseUrl = opts.apiUrl || getLeaderboardApiUrl();
  const sep = baseUrl.includes('?') ? '&' : '?';
  const leagueCode = opts.leagueCode ? normalizePrivateLeagueCode(opts.leagueCode) : '';
  let url = `${baseUrl}${sep}action=get_daily_leaderboard&period=${encodeURIComponent(period)}&participantId=${encodeURIComponent(participantId)}`;
  if (leagueCode) {
    url += `&leagueCode=${encodeURIComponent(leagueCode)}`;
  }

  const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) {
    return { status: 'error', code: 'fetch_unavailable', message: 'Fetch unavailable' };
  }

  const res = await fetchGasJson(url, {
    method: 'GET',
    cache: 'no-store',
    fetchImpl: fetchFn,
    timeoutMs: opts.timeoutMs || 12000,
  });
  if (!res.ok) {
    return {
      status: 'error',
      code: res.code,
      retryable: Boolean(res.retryable),
      message: res.message,
    };
  }
  return res.data;
}

function _serializeLeaderboardEntries(entries) {
  return entries.map((e) => {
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
  });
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

  const includeSnapshotPeriod =
    opts.includeSnapshotPeriod === 'daily' ||
    opts.includeSnapshotPeriod === 'weekly' ||
    opts.includeSnapshotPeriod === 'all_time'
      ? opts.includeSnapshotPeriod
      : '';

  const payload = {
    type: 'submit_daily_leaderboard_score',
    participantId,
    nickname,
    utcDate: opts.utcDate || todayStr(),
    url: opts.url || (typeof window !== 'undefined' && window.location ? window.location.href : ''),
    updateNicknameOnly,
    ...(includeSnapshotPeriod ? { includeSnapshotPeriod } : {}),
    entries: _serializeLeaderboardEntries(entries),
  };

  const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) {
    return { status: 'error', code: 'fetch_unavailable', message: 'Fetch unavailable' };
  }

  const res = await fetchGasJson(opts.apiUrl || getLeaderboardApiUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
    fetchImpl: fetchFn,
    timeoutMs: opts.timeoutMs || 12000,
  });
  if (!res.ok) {
    return {
      status: 'error',
      code: res.code,
      retryable: Boolean(res.retryable),
      message: res.message,
    };
  }
  const data = res.data;
  if (data?.status === 'success') {
    setDailyLeaderboardNickname(data.nickname || nickname);
  }
  return data;
}

export async function createPrivateLeague(opts = {}) {
  const leagueName = sanitizePrivateLeagueName(opts.leagueName);
  if (leagueName.length < 2) {
    return { status: 'error', code: 'invalid_league_name', message: 'Invalid league name' };
  }
  const nickname = sanitizeLeaderboardNickname(
    opts.nickname !== undefined ? opts.nickname : getDailyLeaderboardNickname()
  );
  if (nickname.length < 2) {
    return { status: 'error', code: 'invalid_nickname', message: 'Invalid nickname' };
  }
  const participantId = opts.participantId || getLeaderboardParticipantId();
  const includeSnapshotPeriod =
    opts.includeSnapshotPeriod === 'daily' ||
    opts.includeSnapshotPeriod === 'weekly' ||
    opts.includeSnapshotPeriod === 'all_time'
      ? opts.includeSnapshotPeriod
      : '';
  const rawEntries = Array.isArray(opts.entries)
    ? opts.entries
    : opts.includeEntries
      ? collectTodayDailyLeaderboardEntries()
      : null;
  const payload = {
    type: 'create_private_league',
    participantId,
    nickname,
    leagueName,
    url: opts.url || (typeof window !== 'undefined' && window.location ? window.location.href : ''),
    ...(includeSnapshotPeriod ? { includeSnapshotPeriod } : {}),
    ...(rawEntries
      ? {
          utcDate: opts.utcDate || todayStr(),
          entries: _serializeLeaderboardEntries(rawEntries),
        }
      : {}),
  };

  const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) {
    return { status: 'error', code: 'fetch_unavailable', message: 'Fetch unavailable' };
  }

  const res = await fetchGasJson(opts.apiUrl || getLeaderboardApiUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
    fetchImpl: fetchFn,
    timeoutMs: opts.timeoutMs || 12000,
  });
  if (!res.ok) {
    return {
      status: 'error',
      code: res.code,
      retryable: Boolean(res.retryable),
      message: res.message,
    };
  }
  const data = res.data;
  if (data?.status === 'success' && data.league?.code) {
    setDailyLeaderboardNickname(data.nickname || nickname);
    _upsertLocalLeague(data.league);
  }
  return data;
}

export async function joinPrivateLeague(opts = {}) {
  const leagueCode = normalizePrivateLeagueCode(opts.leagueCode || opts.code);
  if (!leagueCode) {
    return { status: 'error', code: 'invalid_league_code', message: 'Invalid league code' };
  }
  const nickname = sanitizeLeaderboardNickname(
    opts.nickname !== undefined ? opts.nickname : getDailyLeaderboardNickname()
  );
  if (nickname.length < 2) {
    return { status: 'error', code: 'invalid_nickname', message: 'Invalid nickname' };
  }
  const participantId = opts.participantId || getLeaderboardParticipantId();
  const includeSnapshotPeriod =
    opts.includeSnapshotPeriod === 'daily' ||
    opts.includeSnapshotPeriod === 'weekly' ||
    opts.includeSnapshotPeriod === 'all_time'
      ? opts.includeSnapshotPeriod
      : '';
  const rawEntries = Array.isArray(opts.entries)
    ? opts.entries
    : opts.includeEntries
      ? collectTodayDailyLeaderboardEntries()
      : null;
  const payload = {
    type: 'join_private_league',
    participantId,
    nickname,
    leagueCode,
    url: opts.url || (typeof window !== 'undefined' && window.location ? window.location.href : ''),
    ...(includeSnapshotPeriod ? { includeSnapshotPeriod } : {}),
    ...(rawEntries
      ? {
          utcDate: opts.utcDate || todayStr(),
          entries: _serializeLeaderboardEntries(rawEntries),
        }
      : {}),
  };

  const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) {
    return { status: 'error', code: 'fetch_unavailable', message: 'Fetch unavailable' };
  }

  const res = await fetchGasJson(opts.apiUrl || getLeaderboardApiUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
    fetchImpl: fetchFn,
    timeoutMs: opts.timeoutMs || 12000,
  });
  if (!res.ok) {
    return {
      status: 'error',
      code: res.code,
      retryable: Boolean(res.retryable),
      message: res.message,
    };
  }
  const data = res.data;
  if (data?.status === 'success' && data.league?.code) {
    setDailyLeaderboardNickname(data.nickname || nickname);
    _upsertLocalLeague(data.league);
  }
  return data;
}

export async function leavePrivateLeague(opts = {}) {
  const leagueCode = normalizePrivateLeagueCode(opts.leagueCode || opts.code);
  if (!leagueCode) {
    return { status: 'error', code: 'invalid_league_code', message: 'Invalid league code' };
  }
  const participantId = opts.participantId || getLeaderboardParticipantId();
  const payload = {
    type: 'leave_private_league',
    participantId,
    leagueCode,
    url: opts.url || (typeof window !== 'undefined' && window.location ? window.location.href : ''),
  };

  const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) {
    return { status: 'error', code: 'fetch_unavailable', message: 'Fetch unavailable' };
  }

  const res = await fetchGasJson(opts.apiUrl || getLeaderboardApiUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
    fetchImpl: fetchFn,
    timeoutMs: opts.timeoutMs || 12000,
  });
  if (!res.ok) {
    return {
      status: 'error',
      code: res.code,
      retryable: Boolean(res.retryable),
      message: res.message,
    };
  }
  const data = res.data;
  if (data?.status === 'success') {
    _removeLocalLeague(leagueCode);
    if (_state.scope === leagueCode) {
      setSelectedLeaderboardScope('global');
    }
    delete _state.snapshots[_scopeKey(leagueCode, 'daily')];
    delete _state.snapshots[_scopeKey(leagueCode, 'weekly')];
    delete _state.snapshots[_scopeKey(leagueCode, 'all_time')];
  }
  return data;
}

const TERMINAL_LEADERBOARD_SYNC_ERROR_CODES = new Set([
  'invalid_nickname',
  'invalid_entries',
  'invalid_date',
  'invalid_participant',
]);

function _isRetryableLeaderboardSyncFailure(res) {
  if (!res) return true;
  if (res.status === 'rate_limited' || res.retryable === true) return true;
  if (TERMINAL_LEADERBOARD_SYNC_ERROR_CODES.has(res.code)) return false;
  if (
    res.status === 'error' &&
    !res.code &&
    STALE_DATE_LEADERBOARD_ERROR_RE.test(String(res.message || ''))
  ) {
    return false;
  }
  return res.status !== 'success';
}

function _appendExplicitGameEntry(entries, opts) {
  const list = Array.isArray(entries) ? entries.slice() : [];
  if (
    opts?.gameId &&
    opts.score !== undefined &&
    opts.score !== null &&
    !list.some((item) => item.gameId === opts.gameId)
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
      list.push({
        gameId: opts.gameId,
        score: Number(opts.score),
        maxScore: effectiveMax,
        ...(typeof won === 'boolean' ? { won } : {}),
        normalizedPoints: norm,
      });
    }
  }
  return list;
}

export async function syncOptedInDailyScores(opts = {}) {
  const nickname = getDailyLeaderboardNickname();
  if (!nickname) {
    return { status: 'skipped', reason: 'not_opted_in' };
  }
  const utcDate = opts.utcDate || todayStr();
  const baseEntries = Array.isArray(opts.entries)
    ? opts.entries
    : collectTodayDailyLeaderboardEntries();
  const entries = _appendExplicitGameEntry(baseEntries, opts);
  if (!entries.length) {
    return { status: 'skipped', reason: 'no_completed_games' };
  }
  const entrySource = opts.entrySource || opts.entry_source || 'auto';
  const method = opts.method || 'auto_sync';
  const locale = _getLang(opts.lang);

  if (typeof navigator !== 'undefined' && navigator.onLine === false && !opts.fetchImpl) {
    enqueuePendingDailyLeaderboardSync({
      utcDate,
      nickname,
      entries,
      reason: 'offline',
    });
    return {
      status: 'error',
      code: 'offline',
      retryable: true,
      message: 'Offline',
    };
  }

  const res = await submitDailyLeaderboardScores({
    ...opts,
    utcDate,
    nickname,
    entries,
    updateNicknameOnly: false,
  });
  if (res?.status === 'success') {
    clearPendingDailyLeaderboardSync(utcDate);
    trackEvent('daily_leaderboard_sync', {
      entry_source: entrySource,
      method,
      daily_completed: entries.length,
      locale,
    });
  } else {
    const reason = _classifyLeaderboardError(res);
    if (_isRetryableLeaderboardSyncFailure(res)) {
      enqueuePendingDailyLeaderboardSync({
        utcDate,
        nickname,
        entries,
        reason,
      });
    }
    trackEvent('daily_leaderboard_error', {
      entry_source: entrySource,
      method,
      reason,
      locale,
    });
  }
  return res;
}

export function replayPendingDailyLeaderboardSync(opts = {}) {
  if (_state.pendingSyncReplayPromise) {
    return _state.pendingSyncReplayPromise;
  }
  const run = (async () => {
    const isOffline =
      typeof navigator !== 'undefined' && navigator.onLine === false && !opts.fetchImpl;
    const queue = getPendingDailyLeaderboardSync();
    const dates = Object.keys(queue).sort();
    if (!dates.length) {
      return { status: 'idle', replayed: 0, remaining: 0 };
    }
    if (isOffline) {
      return { status: 'skipped', reason: 'offline', replayed: 0, remaining: dates.length };
    }

    const today = todayStr();
    const locale = _getLang(opts.lang);
    const entrySource = opts.entrySource || opts.entry_source || 'offline_queue';
    let replayed = 0;

    for (const utcDate of dates) {
      const record = queue[utcDate];
      if (!record) continue;
      const nickname = sanitizeLeaderboardNickname(
        getDailyLeaderboardNickname() || record.nickname
      );
      if (nickname.length < 2) {
        clearPendingDailyLeaderboardSync(utcDate);
        continue;
      }

      const mergedByGame = new Map();
      if (Array.isArray(record.entries)) {
        for (const item of record.entries) {
          if (item?.gameId) mergedByGame.set(String(item.gameId).toLowerCase(), item);
        }
      }
      if (utcDate === today) {
        for (const item of collectTodayDailyLeaderboardEntries()) {
          if (item?.gameId) mergedByGame.set(String(item.gameId).toLowerCase(), item);
        }
      }
      const entries = Array.from(mergedByGame.values());
      if (!entries.length) {
        clearPendingDailyLeaderboardSync(utcDate);
        continue;
      }

      const res = await submitDailyLeaderboardScores({
        ...opts,
        utcDate,
        nickname,
        entries,
        updateNicknameOnly: false,
      });

      if (res?.status === 'success') {
        clearPendingDailyLeaderboardSync(utcDate);
        replayed += 1;
        trackEvent('daily_leaderboard_sync', {
          entry_source: entrySource,
          method: 'offline_replay',
          daily_completed: entries.length,
          locale,
        });
        if (utcDate === today && typeof document !== 'undefined') {
          const lbEl = $id('fa-modal-daily-lb');
          const isPendingCard =
            lbEl &&
            (lbEl.classList?.contains?.('is-pending') ||
              /\bis-pending\b/.test(String(lbEl.className || '')));
          if (isPendingCard) {
            renderPostGameLeaderboardSyncedView(lbEl, nickname, locale);
          }
        }
      } else {
        const reason = _classifyLeaderboardError(res);
        trackEvent('daily_leaderboard_error', {
          entry_source: entrySource,
          method: 'offline_replay',
          reason,
          locale,
        });
        if (!_isRetryableLeaderboardSyncFailure(res)) {
          clearPendingDailyLeaderboardSync(utcDate);
          continue;
        }
        break;
      }
    }

    const remaining = Object.keys(getPendingDailyLeaderboardSync()).length;
    return {
      status: remaining === 0 ? 'success' : replayed > 0 ? 'partial' : 'error',
      replayed,
      remaining,
    };
  })().finally(() => {
    _state.pendingSyncReplayPromise = null;
  });

  _state.pendingSyncReplayPromise = run;
  return run;
}

function _handleTablistKeydown(e, tabIds, onSelectPeriod) {
  const key = e?.key;
  if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return;
  const currentTab = e.target?.closest ? e.target.closest('[role="tab"]') : e.target;
  const tabs = tabIds
    .map((id) => $id(id))
    .filter((el) => el && !el.hidden && !el.classList?.contains?.('hidden'));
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
  if (
    nextPeriod === 'daily' ||
    nextPeriod === 'weekly' ||
    nextPeriod === 'all_time' ||
    nextPeriod === 'h2h'
  ) {
    onSelectPeriod(nextPeriod);
  }
  nextTab?.focus?.();
}

export function _formatErrorMessage(errObj, lang, actionContext) {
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
  if (errObj.code === 'league_not_found') {
    return _t(
      'lb_league_not_found',
      'League not found. Check the 6-character invite code.',
      'Liga no encontrada. Revisa el código de invitación de 6 caracteres.',
      null,
      lang
    );
  }
  if (errObj.code === 'league_full') {
    return _t(
      'lb_league_full',
      'This league is full (50 members max).',
      'Esta liga está llena (máximo 50 miembros).',
      null,
      lang
    );
  }
  if (errObj.code === 'max_leagues_reached') {
    return _t(
      'lb_max_leagues',
      'You can belong to at most 10 private leagues.',
      'Puedes pertenecer a un máximo de 10 ligas privadas.',
      null,
      lang
    );
  }
  if (errObj.code === 'invalid_league_code') {
    return _t(
      'lb_invalid_league_code',
      'Enter a valid 6-character invite code.',
      'Introduce un código de invitación válido de 6 caracteres.',
      null,
      lang
    );
  }
  if (errObj.code === 'invalid_league_name') {
    return _t(
      'lb_invalid_league_name',
      'Enter a league name (2–24 characters).',
      'Introduce un nombre de liga (2–24 caracteres).',
      null,
      lang
    );
  }
  if (errObj.code === 'invalid_nickname') {
    return _t(
      'lb_nickname_invalid',
      'Enter a nickname (2–16 characters).',
      'Introduce un apodo (2–16 caracteres).',
      null,
      lang
    );
  }
  if (actionContext === 'load_private_standings') {
    return _t(
      'lb_private_standings_error',
      'Could not load league standings right now.',
      'No se pudo cargar la clasificación de esta liga ahora mismo.',
      null,
      lang,
      'Não foi possível carregar a classificação desta liga agora.'
    );
  }
  if (actionContext === 'create_league') {
    return _t(
      'lb_create_league_error',
      'Could not create your private league right now. Check your connection and try again.',
      'No se pudo crear tu liga privada ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
      null,
      lang,
      'Não foi possível criar sua liga privada agora. Verifique sua conexão e tente novamente.'
    );
  }
  if (actionContext === 'join_league') {
    return _t(
      'lb_join_league_error',
      'Could not join this league right now. Check your connection and try again.',
      'No se pudo unir a esta liga ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
      null,
      lang,
      'Não foi possível entrar nesta liga agora. Verifique sua conexão e tente novamente.'
    );
  }
  if (actionContext === 'leave_league') {
    return _t(
      'lb_leave_league_error',
      'Could not leave this league right now. Please try again.',
      'No se pudo salir de esta liga ahora mismo. Inténtalo de nuevo.',
      null,
      lang,
      'Não foi possível sair desta liga agora. Tente novamente.'
    );
  }
  if (actionContext === 'preview_league') {
    return _t(
      'lb_preview_league_error',
      'Could not load this league invite right now. Check your connection and try again.',
      'No se pudo cargar esta invitación de liga ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
      null,
      lang,
      'Não foi possível carregar este convite de liga agora. Verifique sua conexão e tente novamente.'
    );
  }
  if (actionContext === 'submit_score') {
    return _t(
      'lb_submit_score_error',
      'Could not save your score right now. Check your connection and try again.',
      'No se pudo guardar tu puntuación ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
      null,
      lang,
      'Não foi possível salvar sua pontuação agora. Verifique sua conexão e tente novamente.'
    );
  }
  return _t(
    'lb_offline_error',
    'Could not load global standings right now.',
    'No se pudo cargar la clasificación global ahora mismo.',
    null,
    lang,
    'Não foi possível carregar a classificação global agora.'
  );
}

function _getActiveLeagueInfo(scopeOverride) {
  const targetScope = scopeOverride || _state.scope;
  if (!targetScope || targetScope === 'global') return null;
  const joined = getJoinedPrivateLeagues();
  const found = joined.find((l) => l.code === targetScope);
  const snap =
    _state.snapshots[_scopeKey(targetScope, _state.period)] ||
    _state.snapshots[_scopeKey(targetScope, 'daily')] ||
    _state.snapshots[_scopeKey(targetScope, 'weekly')] ||
    _state.snapshots[_scopeKey(targetScope, 'all_time')];
  const memberCount = snap?.league?.memberCount ?? snap?.totalPlayers;
  if (found) {
    return {
      ...found,
      name: sanitizePrivateLeagueName(snap?.league?.name) || found.name,
      ...(typeof memberCount === 'number' ? { memberCount } : {}),
    };
  }
  if (snap?.league) {
    return {
      code: snap.league.code,
      name: snap.league.name,
      ...(typeof memberCount === 'number' ? { memberCount } : {}),
    };
  }
  return { code: targetScope, name: targetScope };
}

function _renderScopePillsHtml(lang, isModal) {
  const joined = getJoinedPrivateLeagues();
  const activeScope =
    isModal && _state.modalView !== 'standings' ? '__manage__' : _state.scope || 'global';
  const globalLabel = _t('lb_scope_global', 'Global', 'Global', null, lang);
  const addLabel = isModal
    ? _t('lb_create_join_btn', '+ Create / Join', '+ Crear / Unirse', null, lang)
    : _t('lb_add_league_btn', '+ League', '+ Liga', null, lang);

  const pills = [];
  const isGlobalActive = activeScope === 'global';
  pills.push(
    `<button type="button" class="fa-lb-scope-pill${isGlobalActive ? ' is-active' : ''}" data-lb-scope="global"${isGlobalActive ? ' aria-current="page"' : ''}>${escapeStatsHtml(globalLabel)}</button>`
  );

  for (let i = 0; i < joined.length; i++) {
    const lg = joined[i];
    const isActive = activeScope === lg.code;
    pills.push(
      `<button type="button" class="fa-lb-scope-pill${isActive ? ' is-active' : ''}" data-lb-scope="${escapeStatsHtml(lg.code)}"${isActive ? ' aria-current="page"' : ''}>${escapeStatsHtml(lg.name)}</button>`
    );
  }

  const isAddActive = isModal && _state.modalView === 'manage';
  pills.push(
    `<button type="button" class="fa-lb-scope-pill fa-lb-scope-pill--add${isAddActive ? ' is-active' : ''}" data-lb-action="open-league-manage"${isAddActive ? ' aria-current="page"' : ''}>${escapeStatsHtml(addLabel)}</button>`
  );
  return pills.join('');
}

function _renderTableRowsHtml(entries, maxGames, lang) {
  return entries
    .map((row) => {
      const isZero =
        (Number(row.totalPoints) || 0) === 0 && (Number(row.gamesCompleted) || 0) === 0;
      const rankClass =
        !isZero && row.rank === 1
          ? 'fa-lb-rank fa-lb-rank--top1'
          : !isZero && row.rank <= 3
            ? 'fa-lb-rank fa-lb-rank--podium'
            : 'fa-lb-rank';
      const isMeClass = row.isMe ? ' fa-lb-row--me' : '';
      const mutedClass = isZero && !row.isMe ? ' fa-lb-row--muted' : '';
      const meBadge = row.isMe
        ? ` <span class="fa-lb-me-pill">${escapeStatsHtml(_t('lb_you_badge', 'YOU', 'TÚ', null, lang))}</span>`
        : '';
      const gamesStr =
        maxGames === null || maxGames === undefined || !(Number(maxGames) > 0)
          ? _t(
              'lb_games_uncapped',
              '{completed} games',
              '{completed} juegos',
              { completed: _fmtNum(row.gamesCompleted, lang) },
              lang,
              '{completed} jogos'
            )
          : _t(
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
      return `<tr class="fa-lb-row${isMeClass}${mutedClass}"${row.isMe ? ' data-lb-me="true"' : ''}><td class="${rankClass}">${row.rank}</td><td class="fa-lb-player">${escapeStatsHtml(row.nickname)}${meBadge}</td><td class="fa-lb-games">${escapeStatsHtml(gamesStr)}</td><td class="fa-lb-points">${escapeStatsHtml(ptsStr)}</td></tr>`;
    })
    .join('');
}

function _resolveH2HGameName(gameId, lang) {
  const gid = String(gameId || '').trim();
  const i18nName =
    typeof window !== 'undefined' &&
    window.FootyI18n &&
    typeof window.FootyI18n.getGameTitle === 'function'
      ? window.FootyI18n.getGameTitle(gid, lang)
      : '';
  if (i18nName) return i18nName;
  const reg = GAMES_REGISTRY[gid];
  if (reg && reg.name) return reg.name;
  return gid.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}

function _formatH2HSubtitle(snapshot, lang) {
  const memberCount = snapshot?.league?.memberCount ?? snapshot?.totalPlayers;
  if (typeof memberCount === 'number' && Number.isFinite(memberCount)) {
    return _t(
      'lb_subtitle_h2h',
      'Private League · {count} members · Rolling 7-day rivalries',
      'Liga privada · {count} miembros · Rivalidades de 7 días',
      { count: _fmtNum(memberCount, lang) },
      lang,
      'Liga privada · {count} membros · Rivalidades de 7 dias'
    );
  }
  const badge = _t(
    'lb_private_badge',
    'Private League',
    'Liga Privada',
    null,
    lang,
    'Liga Privada'
  );
  const h2hDesc = pickLocale(
    {
      en: 'Rolling 7-day rivalries',
      es: 'Rivalidades de 7 días',
      pt: 'Rivalidades de 7 dias',
    },
    lang
  );
  return `${badge} · ${h2hDesc}`;
}

function _focusH2HToggleButton(container, rival) {
  if (!container || !rival || typeof container.querySelectorAll !== 'function') return;
  const buttons = container.querySelectorAll('button[data-lb-h2h-toggle]');
  for (const btn of buttons) {
    if (btn?.getAttribute?.('data-lb-h2h-toggle') === rival) {
      btn.focus?.();
      return;
    }
  }
}

function _renderH2HTableHtml(rivals, lang, opts = {}) {
  const headingId = opts.headingId || 'fa-lb-modal-heading';
  const maxRows = opts.maxRows || 0;
  const list = maxRows > 0 ? rivals.slice(0, maxRows) : rivals;
  const totalW = rivals.reduce((s, r) => s + (Number(r.wins) || 0), 0);
  const totalD = rivals.reduce((s, r) => s + (Number(r.draws) || 0), 0);
  const totalL = rivals.reduce((s, r) => s + (Number(r.losses) || 0), 0);
  const totalShared = rivals.reduce((s, r) => s + (Number(r.sharedGames) || 0), 0);

  const summaryText = _t(
    'lb_h2h_summary',
    'Your 7-Day Rivalry Record: {w}W - {d}D - {l}L across {games} shared puzzles',
    'Tu historial en 7 días: {w}V - {d}E - {l}D en {games} retos compartidos',
    { w: totalW, d: totalD, l: totalL, games: totalShared },
    lang,
    'Seu histórico de 7 dias: {w}V - {d}E - {l}D em {games} jogos em comum'
  );

  const colRival = _t('lb_h2h_col_rival', 'RIVAL', 'RIVAL', null, lang);
  const colRecord = _t('lb_h2h_col_record', 'RECORD (W-D-L)', 'RÉCORD (V-E-D)', null, lang);
  const colShared = _t('lb_h2h_col_shared', 'SHARED', 'JUEGOS', null, lang);
  const colNetPts = _t('lb_h2h_col_net_pts', 'NET PTS', 'PTS NETOS', null, lang);
  const h2hRegionAria = _t(
    'lb_h2h_region_aria',
    'Head-to-head rivalries',
    'Duelos cara a cara',
    null,
    lang
  );

  const rowsHtml = list
    .map((r, rowIdx) => {
      const nick = String(r.nickname || 'Player');
      const w = Number(r.wins) || 0;
      const d = Number(r.draws) || 0;
      const l = Number(r.losses) || 0;
      const shared = Number(r.sharedGames) || 0;
      const net = Number(r.netPoints) || 0;
      const isExpanded = _state.expandedH2HRival === nick;
      const dotCls = w > l ? 'fa-lb-h2h-dot--win' : l > w ? 'fa-lb-h2h-dot--loss' : '';
      const pillCls =
        w > l ? 'fa-lb-h2h-record-pill--win' : l > w ? 'fa-lb-h2h-record-pill--loss' : '';
      const netCls = net > 0 ? 'fa-lb-h2h-net--pos' : net < 0 ? 'fa-lb-h2h-net--neg' : '';
      const netStr = `${net > 0 ? '+' : ''}${_fmtNum(net, lang)} pts`;
      const sharedLabel =
        shared === 1
          ? _t('lb_h2h_games_one', '1 game', '1 juego', null, lang)
          : _t('lb_h2h_games_count', '{count} games', '{count} juegos', { count: shared }, lang);

      const detailId = `${headingId}-h2h-detail-${rowIdx}`;
      let detailHtml = '';
      if (isExpanded) {
        const games = Array.isArray(r.games) ? r.games.slice(0, 8) : [];
        const firstGameId = games[0]?.gameId || 'top_transfers';
        const itemsHtml = games
          .map((g) => {
            const gName = _resolveH2HGameName(g.gameId, lang);
            const gDot =
              g.outcome === 'win'
                ? 'fa-lb-h2h-dot--win'
                : g.outcome === 'loss'
                  ? 'fa-lb-h2h-dot--loss'
                  : '';
            const outcomeText =
              g.outcome === 'win'
                ? _t('lb_h2h_win', 'Win', 'Victoria', null, lang)
                : g.outcome === 'loss'
                  ? _t('lb_h2h_loss', 'Loss', 'Derrota', null, lang)
                  : _t('lb_h2h_draw', 'Draw', 'Empate', null, lang);
            const outcomeCls =
              g.outcome === 'win'
                ? 'fa-lb-h2h-outcome--win'
                : g.outcome === 'loss'
                  ? 'fa-lb-h2h-outcome--loss'
                  : 'fa-lb-h2h-outcome--draw';
            const vsText = _t(
              'lb_h2h_you_vs',
              'You {my} vs {rival}',
              'Tú {my} vs {rival}',
              { my: g.myPoints, rival: g.rivalPoints },
              lang,
              'Você {my} x {rival}'
            );
            const dateSuffix = g.utcDate ? ` (${g.utcDate.slice(5)})` : '';
            return (
              `<li class="fa-lb-h2h-game-item">` +
              `<span class="fa-lb-h2h-dot ${gDot}" aria-hidden="true"></span>` +
              `<span><strong class="fa-lb-h2h-game-title">${escapeStatsHtml(gName + dateSuffix)}:</strong> ` +
              `${escapeStatsHtml(vsText)} · <span class="${outcomeCls}">${escapeStatsHtml(outcomeText)}</span></span>` +
              `</li>`
            );
          })
          .join('');
        const rematchLabel = _t(
          'lb_h2h_rematch_btn',
          'Rematch {name}',
          'Revancha vs {name}',
          { name: nick },
          lang
        );
        detailHtml =
          `<tr id="${escapeStatsHtml(detailId)}" class="fa-lb-h2h-detail-row"><td class="fa-lb-h2h-detail-cell" colspan="4">` +
          `<div class="fa-lb-h2h-detail-box">` +
          `<ul class="fa-lb-h2h-games-list">${itemsHtml}</ul>` +
          `<button type="button" class="fa-lb-h2h-rematch-btn" data-lb-action="h2h-rematch" data-lb-rival="${escapeStatsHtml(nick)}" data-lb-game="${escapeStatsHtml(firstGameId)}">${escapeStatsHtml(rematchLabel)}</button>` +
          `</div></td></tr>`;
      }

      return (
        `<tr class="fa-lb-h2h-row${isExpanded ? ' is-expanded' : ''}">` +
        `<td class="fa-lb-h2h-cell"><button type="button" class="fa-lb-h2h-toggle-btn" data-lb-h2h-toggle="${escapeStatsHtml(nick)}" aria-expanded="${isExpanded ? 'true' : 'false'}"${isExpanded ? ` aria-controls="${escapeStatsHtml(detailId)}"` : ''}><span class="fa-lb-h2h-rival"><span class="fa-lb-h2h-dot ${dotCls}" aria-hidden="true"></span><span>${escapeStatsHtml(nick)}</span></span></button></td>` +
        `<td class="fa-lb-h2h-cell"><span class="fa-lb-h2h-record-pill ${pillCls}">${w}-${d}-${l}</span></td>` +
        `<td class="fa-lb-h2h-cell fa-lb-h2h-shared">${escapeStatsHtml(sharedLabel)}</td>` +
        `<td class="fa-lb-h2h-cell fa-lb-h2h-cell--right fa-lb-h2h-net ${netCls}">${escapeStatsHtml(netStr)}</td>` +
        `</tr>` +
        detailHtml
      );
    })
    .join('');

  return (
    `<p class="fa-lb-h2h-summary">${escapeStatsHtml(summaryText)}</p>` +
    `<div class="fa-lb-h2h-table-wrap fa-scroll-region" tabindex="0" role="region" aria-label="${escapeStatsHtml(h2hRegionAria)}">` +
    `<table class="fa-lb-table fa-lb-h2h-table" aria-labelledby="${escapeStatsHtml(headingId)}">` +
    `<thead><tr>` +
    `<th scope="col" class="fa-lb-th">${escapeStatsHtml(colRival)}</th>` +
    `<th scope="col" class="fa-lb-th">${escapeStatsHtml(colRecord)}</th>` +
    `<th scope="col" class="fa-lb-th">${escapeStatsHtml(colShared)}</th>` +
    `<th scope="col" class="fa-lb-th fa-lb-th--right">${escapeStatsHtml(colNetPts)}</th>` +
    `</tr></thead><tbody>${rowsHtml}</tbody></table></div>`
  );
}

function _renderLobbyCard(lang) {
  const section = $id('fa-daily-leaderboard-section');
  if (!section) return;

  const scope = _state.scope || 'global';
  const isPrivate = scope !== 'global';
  if (!isPrivate && _state.period === 'h2h') {
    _state.period = 'daily';
  }
  const period = _state.period;
  const key = _scopeKey(scope, period);
  const isH2H = isPrivate && period === 'h2h';
  const isWeekly = period === 'weekly';
  const isAllTime = period === 'all_time';
  const activeLeague = isPrivate ? _getActiveLeagueInfo() : null;
  const snapshot = _state.snapshots[key];
  const isLoading = Boolean(_state.loading[key]);
  const errObj = _state.errors[key];
  const nickname = getDailyLeaderboardNickname();
  const maxGames = isAllTime ? null : snapshot?.maxGames || (isWeekly || isH2H ? 84 : 12);

  const titleEl = $id('fa-lb-title');
  const subtitleEl = $id('fa-lb-subtitle');
  const scopeBar = $id('fa-lb-scope-bar');
  const tabDaily = $id('fa-lb-tab-daily');
  const tabWeekly = $id('fa-lb-tab-weekly');
  const tabAllTime = $id('fa-lb-tab-all-time');
  const tabH2H = $id('fa-lb-tab-h2h');
  const bodyEl = $id('fa-lb-preview-body');
  const statusEl = $id('fa-lb-preview-status');
  const tableWrap = $id('fa-lb-preview-table-wrap');
  const personalBar = $id('fa-lb-personal-bar');

  if (scopeBar) {
    scopeBar.setAttribute(
      'aria-label',
      _t('lb_scope_switcher_aria', 'League switcher', 'Selector de liga', null, lang)
    );
    scopeBar.innerHTML = _renderScopePillsHtml(lang, false);
  }

  if (titleEl) {
    if (isPrivate && activeLeague) {
      titleEl.textContent = (snapshot?.league?.name || activeLeague.name).toUpperCase();
    } else {
      titleEl.textContent = isAllTime
        ? _t(
            'lb_title_all_time',
            'ALL-TIME LEADERBOARD',
            'CLASIFICACIÓN HISTÓRICA',
            null,
            lang,
            'CLASSIFICAÇÃO GERAL'
          )
        : isWeekly
          ? _t('lb_title_weekly', 'WEEKLY LEADERBOARD', 'CLASIFICACIÓN SEMANAL', null, lang)
          : _t('lb_title_daily', 'DAILY LEADERBOARD', 'CLASIFICACIÓN DIARIA', null, lang);
    }
  }
  if (subtitleEl) {
    if (isH2H) {
      subtitleEl.textContent = _formatH2HSubtitle(snapshot, lang);
    } else {
      const baseSub = isAllTime
        ? _t(
            'lb_subtitle_all_time',
            'Cumulative normalized score across all daily games',
            'Puntuación normalizada acumulada de todos los tiempos',
            null,
            lang,
            'Pontuação normalizada acumulada de todos os tempos'
          )
        : isWeekly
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
      if (isPrivate) {
        const memberCount = snapshot?.league?.memberCount ?? snapshot?.totalPlayers;
        const prefix =
          typeof memberCount === 'number'
            ? _t(
                'lb_private_meta',
                'Private League · {count} members',
                'Liga Privada · {count} miembros',
                { count: _fmtNum(memberCount, lang) },
                lang
              )
            : _t('lb_private_badge', 'Private League', 'Liga Privada', null, lang);
        subtitleEl.textContent = `${prefix} · ${baseSub}`;
      } else {
        subtitleEl.textContent = baseSub;
      }
    }
  }
  if (tabDaily && tabWeekly) {
    const isDailyActive = !isWeekly && !isAllTime && !isH2H;
    tabDaily.classList.toggle('is-active', isDailyActive);
    tabDaily.setAttribute('aria-selected', String(isDailyActive));
    tabDaily.setAttribute('tabindex', isDailyActive ? '0' : '-1');
    tabWeekly.classList.toggle('is-active', isWeekly);
    tabWeekly.setAttribute('aria-selected', String(isWeekly));
    tabWeekly.setAttribute('tabindex', isWeekly ? '0' : '-1');
  }
  if (tabAllTime) {
    tabAllTime.textContent = _t('lb_tab_all_time', 'All-Time', 'Histórica', null, lang, 'Geral');
    tabAllTime.classList.toggle('is-active', isAllTime);
    tabAllTime.setAttribute('aria-selected', String(isAllTime));
    tabAllTime.setAttribute('tabindex', isAllTime ? '0' : '-1');
  }
  if (tabH2H) {
    tabH2H.textContent = _t('lb_tab_h2h', 'Head-to-Head', 'Cara a Cara', null, lang);
    _setHidden(tabH2H, !isPrivate);
    tabH2H.classList.toggle('is-active', isH2H);
    tabH2H.setAttribute('aria-selected', String(isH2H));
    tabH2H.setAttribute('tabindex', isH2H ? '0' : '-1');
  }
  const previewPanel = $id('fa-lb-preview-panel');
  if (previewPanel) {
    previewPanel.setAttribute(
      'aria-labelledby',
      isH2H
        ? 'fa-lb-tab-h2h'
        : isAllTime
          ? 'fa-lb-tab-all-time'
          : isWeekly
            ? 'fa-lb-tab-weekly'
            : 'fa-lb-tab-daily'
    );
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
      const extraBtn =
        isPrivate && errObj.code === 'league_not_found'
          ? `<button type="button" class="fa-lb-retry-btn" data-lb-action="remove-stale-league" data-lb-code="${escapeStatsHtml(scope)}">${escapeStatsHtml(_t('lb_remove_league_btn', 'Remove League', 'Quitar Liga', null, lang))}</button>`
          : `<button type="button" class="fa-lb-retry-btn" data-lb-action="retry">${escapeStatsHtml(_t('lb_retry_btn', 'Retry', 'Reintentar', null, lang))}</button>`;
      statusEl.innerHTML = `<p class="fa-lb-status-text fa-lb-status-text--error">${escapeStatsHtml(_formatErrorMessage(errObj, lang, isPrivate ? 'load_private_standings' : 'load_global_standings'))}</p>${extraBtn}`;
    }
  } else if (isH2H) {
    const rivals = Array.isArray(snapshot?.headToHead) ? snapshot.headToHead : [];
    if (rivals.length === 0) {
      if (tableWrap) tableWrap.classList.add('hidden');
      if (statusEl) {
        statusEl.classList.remove('hidden');
        const emptyH2H = snapshot?.me
          ? _t(
              'lb_h2h_empty',
              'No shared puzzles with league members yet. Play today’s games to start rivalries!',
              'Aún no hay retos compartidos con miembros de la liga. ¡Juega hoy para empezar rivalidades!',
              null,
              lang
            )
          : _t(
              'lb_h2h_no_me',
              'Set a nickname and play a daily game to track your Head-to-Head rivalries.',
              'Elige un apodo y juega un reto diario para seguir tus duelos cara a cara.',
              null,
              lang
            );
        statusEl.innerHTML = `<p class="fa-lb-status-text">${escapeStatsHtml(emptyH2H)}</p>`;
      }
    } else {
      if (statusEl) {
        statusEl.classList.add('hidden');
        statusEl.innerHTML = '';
      }
      if (tableWrap) {
        tableWrap.classList.remove('hidden');
        tableWrap.innerHTML = _renderH2HTableHtml(rivals, lang, {
          headingId: 'fa-lb-title',
          maxRows: 5,
        });
      }
    }
  } else {
    const top5 = Array.isArray(snapshot?.entries) ? snapshot.entries.slice(0, 5) : [];
    if (top5.length === 0) {
      if (tableWrap) tableWrap.classList.add('hidden');
      if (statusEl) {
        statusEl.classList.remove('hidden');
        const emptyMsg = isPrivate
          ? _t(
              'lb_empty_private',
              'No members in this league yet. Share your invite code to compete!',
              'Aún no hay miembros en esta liga. ¡Comparte tu código para competir!',
              null,
              lang
            )
          : isAllTime
            ? _t(
                'lb_empty_all_time',
                'No all-time scores posted yet. Be the first on the board!',
                'Aún no hay puntuaciones históricas. ¡Sé el primero en subir!',
                null,
                lang,
                'Ainda não há pontuações no ranking geral. Seja o primeiro!'
              )
            : isWeekly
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
      const gamesLabel = _formatGamesLabel(me.gamesCompleted, maxGames, lang);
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
      if (!isWeekly && !isAllTime && localEntries.length > 0) {
        const gamesLabel = _formatGamesLabel(localEntries.length, 12, lang);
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
        const hint = isAllTime
          ? _t(
              'lb_not_ranked_all_time',
              'Play a daily game to appear on the all-time board.',
              'Juega un reto diario para aparecer en la tabla histórica.',
              null,
              lang,
              'Jogue um desafio diário para aparecer no ranking geral.'
            )
          : isWeekly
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
  const merged = { ...(_state.lobbyOpts || {}), ...opts };
  const lang = _getLang(merged.lang);
  const scope = merged.scope || _state.scope || 'global';
  const dataPeriod = _dataPeriodFor(period);
  const key = _scopeKey(scope, dataPeriod);
  const force = Boolean(merged.force);

  if (!force && _isSnapshotFresh(key)) {
    _renderLobbyCard(lang);
    _renderFullModalContent(lang);
    return _state.snapshots[key];
  }

  if (_state.inflight[key]) {
    return _state.inflight[key];
  }

  _state.loading[key] = true;
  _state.errors[key] = null;
  _renderLobbyCard(lang);
  _renderFullModalContent(lang);

  const req = (async () => {
    try {
      const res = await fetchDailyLeaderboard({
        period: dataPeriod,
        leagueCode: scope !== 'global' ? scope : '',
        apiUrl: merged.apiUrl,
        fetchImpl: merged.fetchImpl,
      });

      _state.loading[key] = false;
      if (res?.status === 'success') {
        _state.snapshots[key] = res;
        _state.fetchedAt[key] = Date.now();
        _state.errors[key] = null;
        if (scope !== 'global' && res.league?.code && res.league?.name) {
          const joined = getJoinedPrivateLeagues();
          if (joined.some((l) => l.code === res.league.code)) {
            _upsertLocalLeague(res.league);
          }
        }
      } else {
        _state.errors[key] = res || { status: 'error' };
        trackEvent('daily_leaderboard_error', {
          surface: merged.surface || 'lobby_card',
          method: 'fetch',
          value: period,
          reason: _classifyLeaderboardError(res),
          extraDetails: `scope: ${_scopeAnalyticsType(scope)}`,
          locale: lang,
        });
      }

      const activeLang = _getLang(merged.lang);
      _renderLobbyCard(activeLang);
      _renderFullModalContent(activeLang);
      return res;
    } finally {
      if (_state.inflight[key] === req) {
        _state.inflight[key] = null;
      }
    }
  })();

  _state.inflight[key] = req;
  return req;
}

function _switchScope(nextScope, opts = {}) {
  const prevScope = _state.scope || 'global';
  const resolved = setSelectedLeaderboardScope(nextScope);
  _clearInviteFeedbackTimer();
  _state.modalView = 'standings';
  _state.editingNickname = false;
  _state.expandedH2HRival = '';
  if (resolved === 'global' && _state.period === 'h2h') {
    _state.period = 'daily';
  }
  _state.confirmLeaveCode = '';
  _state.inviteFeedback = '';
  _state.inviteFeedbackError = false;
  const lang = _getLang(opts.lang);
  if (resolved !== prevScope) {
    const scopeType = _scopeAnalyticsType(resolved);
    const prevScopeType = _scopeAnalyticsType(prevScope);
    trackEvent('private_league_scope_switch', {
      surface: opts.surface || 'lobby_card',
      value: scopeType,
      extraDetails: `from_scope: ${prevScopeType} | scope: ${scopeType}`,
      locale: lang,
    });
  }
  _renderLobbyCard(lang);
  _renderFullModalContent(lang);
  const key = _scopeKey(resolved, _state.period);
  if (!_isSnapshotFresh(key) || opts.refresh) {
    return _loadPeriod(_state.period, {
      ...opts,
      scope: resolved,
      lang,
      force: Boolean(opts.refresh),
    });
  }
  return Promise.resolve(_state.snapshots[key]);
}

function _setHidden(el, hidden) {
  if (!el) return;
  const shouldHide = Boolean(hidden);
  el.classList?.toggle?.('hidden', shouldHide);
  el.hidden = shouldHide;
  if (shouldHide) {
    el.setAttribute?.('hidden', '');
  } else {
    el.removeAttribute?.('hidden');
  }
}

function _ensureFullModalEl(lang) {
  let modal = $id('fa-daily-leaderboard-modal');
  if (modal) return modal;
  modal = $el('div');
  modal.id = 'fa-daily-leaderboard-modal';
  modal.className = 'fa-dialog-backdrop fa-lb-modal-backdrop hidden';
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
  modal.innerHTML =
    `<div class="fa-dialog-card fa-lb-modal-panel" tabindex="-1">` +
    `<div class="fa-dialog-header fa-lb-modal-header">` +
    `<div><h2 id="fa-lb-modal-heading" class="fa-dialog-title fa-lb-modal-title"></h2><p id="fa-lb-modal-subtitle" class="fa-dialog-subtitle fa-lb-modal-subtitle"></p></div>` +
    `<button type="button" id="fa-lb-modal-close" class="fa-dialog-close-btn fa-lb-modal-close" aria-label="${escapeStatsHtml(_t('lb_close_aria', 'Close leaderboard', 'Cerrar clasificación', null, lang))}">&times;</button>` +
    `</div>` +
    `<nav id="fa-lb-modal-scope-bar" class="fa-lb-scope-bar" aria-label="${escapeStatsHtml(_t('lb_scope_switcher_aria', 'League switcher', 'Selector de liga', null, lang))}"></nav>` +
    `<div id="fa-lb-modal-toolbar" class="fa-lb-modal-toolbar">` +
    `<div class="fa-lb-tabs" role="tablist" aria-label="${escapeStatsHtml(tablistAria)}">` +
    `<button type="button" id="fa-lb-modal-tab-daily" class="fa-lb-tab is-active" role="tab" aria-selected="true" aria-controls="fa-lb-modal-tabpanel" tabindex="0" data-lb-period="daily"></button>` +
    `<button type="button" id="fa-lb-modal-tab-weekly" class="fa-lb-tab" role="tab" aria-selected="false" aria-controls="fa-lb-modal-tabpanel" tabindex="-1" data-lb-period="weekly"></button>` +
    `<button type="button" id="fa-lb-modal-tab-all-time" class="fa-lb-tab" role="tab" aria-selected="false" aria-controls="fa-lb-modal-tabpanel" tabindex="-1" data-lb-period="all_time"></button>` +
    `<button type="button" id="fa-lb-modal-tab-h2h" class="fa-lb-tab hidden" role="tab" aria-selected="false" aria-controls="fa-lb-modal-tabpanel" tabindex="-1" data-lb-period="h2h" hidden></button>` +
    `</div>` +
    `<div class="fa-lb-search-wrap">` +
    `<input type="search" id="fa-lb-search-input" class="fa-lb-search-input" autocomplete="off" />` +
    `<button type="button" id="fa-lb-jump-me-btn" class="fa-lb-jump-btn hidden"></button>` +
    `</div>` +
    `</div>` +
    `<div id="fa-lb-invite-bar" class="fa-lb-invite-bar hidden" hidden></div>` +
    `<form id="fa-lb-nickname-form" class="fa-lb-nick-form" novalidate>` +
    `<label for="fa-lb-nickname-input" id="fa-lb-nickname-label" class="fa-lb-nick-label"></label>` +
    `<div class="fa-lb-nick-row"><input type="text" id="fa-lb-nickname-input" class="fa-lb-nick-input" maxlength="16" autocomplete="nickname" /><button type="submit" id="fa-lb-nickname-submit" class="fa-lb-cta-btn fa-lb-cta-btn--sm"></button></div>` +
    `<p id="fa-lb-nickname-feedback" class="fa-lb-nick-feedback hidden" role="status"></p>` +
    `</form>` +
    `<div id="fa-lb-modal-tabpanel" class="fa-lb-modal-tabpanel" role="tabpanel" aria-labelledby="fa-lb-modal-tab-daily">` +
    `<div id="fa-lb-modal-body" class="fa-lb-modal-body fa-scroll-region" tabindex="0" role="region" aria-label="${escapeStatsHtml(standingsRegionAria)}"></div>` +
    `</div>` +
    `<div id="fa-lb-modal-footer" class="fa-lb-modal-footer hidden" hidden></div>` +
    `</div>`;
  document.body?.appendChild?.(modal);
  _setHidden($id('fa-lb-modal-toolbar'), false);
  _setHidden($id('fa-lb-invite-bar'), true);
  _setHidden($id('fa-lb-nickname-form'), false);
  _setHidden($id('fa-lb-modal-footer'), true);

  const selectModalPeriod = (nextPeriod) => {
    if (_state.period !== nextPeriod) {
      const curLang = _getLang();
      _state.period = nextPeriod;
      trackEvent('daily_leaderboard_tab_switch', {
        surface: 'full_modal',
        value: nextPeriod,
        extraDetails: `scope: ${_scopeAnalyticsType()}`,
        locale: curLang,
      });
      _renderLobbyCard(curLang);
      _renderFullModalContent(curLang);
      const key = _scopeKey(_state.scope, nextPeriod);
      if (!_isSnapshotFresh(key)) {
        _loadPeriod(nextPeriod, { lang: curLang, surface: 'full_modal' });
      }
    }
  };

  const modalTablist = modal.querySelector?.('[role="tablist"]') || modal;
  modalTablist.addEventListener?.('keydown', (e) => {
    _handleTablistKeydown(
      e,
      [
        'fa-lb-modal-tab-daily',
        'fa-lb-modal-tab-weekly',
        'fa-lb-modal-tab-all-time',
        'fa-lb-modal-tab-h2h',
      ],
      selectModalPeriod
    );
  });

  modal.addEventListener('click', async (e) => {
    if (e.target === modal) {
      closeDailyLeaderboardModal();
      return;
    }
    const target = e.target?.closest
      ? e.target.closest(
          '[data-lb-period],[data-lb-scope],[data-lb-action],[data-lb-h2h-toggle],#fa-lb-modal-close,#fa-lb-jump-me-btn'
        )
      : null;
    if (!target) return;
    const curLang = _getLang();
    if (target.id === 'fa-lb-modal-close') {
      closeDailyLeaderboardModal();
      return;
    }
    const toggleRival = target.getAttribute?.('data-lb-h2h-toggle');
    if (toggleRival && !target.getAttribute?.('data-lb-action')) {
      _state.expandedH2HRival = _state.expandedH2HRival === toggleRival ? '' : toggleRival;
      _renderLobbyCard(curLang);
      _renderFullModalContent(curLang);
      _focusH2HToggleButton(modal, toggleRival);
      return;
    }
    const nextScope = target.getAttribute?.('data-lb-scope');
    if (nextScope) {
      _switchScope(nextScope, { lang: curLang, surface: 'full_modal' });
      return;
    }
    const nextPeriod = target.getAttribute?.('data-lb-period');
    if (
      nextPeriod === 'daily' ||
      nextPeriod === 'weekly' ||
      nextPeriod === 'all_time' ||
      nextPeriod === 'h2h'
    ) {
      selectModalPeriod(nextPeriod);
      return;
    }
    const action = target.getAttribute?.('data-lb-action');
    if (action === 'h2h-rematch') {
      const gid = target.getAttribute?.('data-lb-game') || 'top_transfers';
      const prefix = getLocalePrefix(curLang);
      const url = `${prefix}/games/${gid}.html?mode=open-challenge`;
      if (typeof window !== 'undefined' && window.location) {
        window.location.href = url;
      }
      return;
    }
    if (action === 'retry') {
      trackEvent('daily_leaderboard_retry', {
        surface: 'full_modal',
        value: _state.period,
        extraDetails: `scope: ${_scopeAnalyticsType()}`,
        locale: curLang,
      });
      _loadPeriod(_state.period, { lang: curLang, force: true, surface: 'full_modal' });
      return;
    }
    if (action === 'open-league-manage') {
      _state.modalView = _state.modalView === 'manage' ? 'standings' : 'manage';
      _state.editingNickname = false;
      _state.confirmLeaveCode = '';
      _renderFullModalContent(curLang);
      if (_state.modalView === 'manage') {
        $id('fa-lb-create-name')?.focus?.();
      }
      return;
    }
    if (action === 'back-to-standings') {
      _state.modalView = 'standings';
      _state.pendingInviteCode = '';
      _state.pendingInviteMeta = null;
      _state.pendingInviteError = null;
      _state.pendingInviteLoading = false;
      _stripLeagueQueryParam();
      _renderFullModalContent(curLang);
      _flushDeferredLobbyLoad();
      return;
    }
    if (action === 'retry-deeplink-preview') {
      if (
        _state.pendingInviteCode &&
        !_state.pendingInviteLoading &&
        target.getAttribute?.('aria-disabled') !== 'true'
      ) {
        _loadDeepLinkPreview(_state.pendingInviteCode, _state.lobbyOpts || {});
      }
      return;
    }
    if (action === 'copy-code') {
      const code = target.getAttribute?.('data-lb-code') || _state.scope;
      const copied = await copyTextWithFallback(code);
      trackEvent('private_league_invite_shared', {
        method: 'copy_code',
        surface: 'full_modal',
        outcome: copied ? 'success' : 'failed',
        locale: curLang,
      });
      const feedback = copied
        ? _t('lb_code_copied', 'Invite code copied!', '¡Código copiado!', null, curLang)
        : _t(
            'lb_share_error',
            'Could not copy right now. Please try again.',
            'No se pudo copiar ahora mismo. Inténtalo de nuevo.',
            null,
            curLang
          );
      _setInviteFeedback(feedback, !copied, curLang);
      return;
    }
    if (action === 'copy-invite-link') {
      const code = target.getAttribute?.('data-lb-code') || _state.scope;
      const url = buildPrivateLeagueInviteUrl(code, curLang, 'copy_link', 'invite');
      const copied = await copyTextWithFallback(url);
      trackEvent('private_league_invite_shared', {
        method: 'copy_invite_link',
        surface: 'full_modal',
        outcome: copied ? 'success' : 'failed',
        locale: curLang,
      });
      const feedback = copied
        ? _t(
            'lb_link_copied',
            'Invite link copied!',
            '¡Enlace de invitación copiado!',
            null,
            curLang
          )
        : _t(
            'lb_share_error',
            'Could not copy right now. Please try again.',
            'No se pudo copiar ahora mismo. Inténtalo de nuevo.',
            null,
            curLang
          );
      _setInviteFeedback(feedback, !copied, curLang);
      return;
    }
    if (action === 'invite-wa') {
      const code = target.getAttribute?.('data-lb-code') || _state.scope;
      sharePrivateLeagueInviteWhatsApp({
        lang: curLang,
        scope: code,
        shareSurface: 'lb_modal_invite_bar',
      });
      return;
    }
    if (action === 'invite-share') {
      const code = target.getAttribute?.('data-lb-code') || _state.scope;
      const res = await inviteFriendsToLeaderboard({
        lang: curLang,
        scope: code,
        shareSurface: 'lb_modal_invite_bar',
      });
      if (res?.method === 'clipboard') {
        _setInviteFeedback(
          _t(
            'lb_link_copied',
            'Invite link copied!',
            '¡Enlace de invitación copiado!',
            null,
            curLang
          ),
          false,
          curLang
        );
      } else if (res?.method === 'failed') {
        _setInviteFeedback(
          _t(
            'lb_share_error',
            'Could not copy right now. Please try again.',
            'No se pudo copiar ahora mismo. Inténtalo de nuevo.',
            null,
            curLang
          ),
          true,
          curLang
        );
      }
      return;
    }
    if (action === 'prompt-leave-league') {
      _state.confirmLeaveCode = target.getAttribute?.('data-lb-code') || _state.scope;
      _renderFullModalContent(curLang);
      return;
    }
    if (action === 'cancel-leave-league') {
      _state.confirmLeaveCode = '';
      _renderFullModalContent(curLang);
      return;
    }
    if (action === 'confirm-leave-league') {
      const code = target.getAttribute?.('data-lb-code') || _state.confirmLeaveCode;
      target.disabled = true;
      const merged = _state.lobbyOpts || {};
      const res = await leavePrivateLeague({
        leagueCode: code,
        apiUrl: merged.apiUrl,
        fetchImpl: merged.fetchImpl,
      });
      _state.confirmLeaveCode = '';
      if (res?.status === 'success') {
        trackEvent('private_league_leave', { locale: curLang });
        _switchScope('global', { lang: curLang, surface: 'full_modal' });
      } else {
        target.disabled = false;
        trackEvent('private_league_error', {
          method: 'leave',
          surface: 'full_modal',
          reason: _classifyLeaderboardError(res),
          locale: curLang,
        });
        _setInviteFeedback(_formatErrorMessage(res, curLang, 'leave_league'), true, curLang);
      }
      return;
    }
    if (action === 'remove-stale-league') {
      const code = target.getAttribute?.('data-lb-code') || _state.scope;
      _removeLocalLeague(code);
      _switchScope('global', { lang: curLang, surface: 'full_modal' });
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

  modal.addEventListener('submit', async (e) => {
    const form = e.target;
    if (!form || !form.id) return;
    if (form.id === 'fa-lb-create-league-form') {
      e.preventDefault();
      await _handleCreateLeagueSubmit(form);
    } else if (form.id === 'fa-lb-join-league-form') {
      e.preventDefault();
      await _handleJoinLeagueSubmit(form, false);
    } else if (form.id === 'fa-lb-deeplink-join-form') {
      e.preventDefault();
      await _handleJoinLeagueSubmit(form, true);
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

    const submitPeriod = _state.period;
    const localEntries = collectTodayDailyLeaderboardEntries();
    const merged = _state.lobbyOpts || {};
    const res = await submitDailyLeaderboardScores({
      nickname: clean,
      entries: localEntries,
      updateNicknameOnly: localEntries.length === 0,
      includeSnapshotPeriod: _state.scope === 'global' ? submitPeriod : undefined,
      apiUrl: merged.apiUrl,
      fetchImpl: merged.fetchImpl,
    });

    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = origLabel;
    }

    if (res?.status === 'success') {
      _state.editingNickname = false;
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
      const returnedSnapshot = res.snapshot;
      const snapshotPeriod =
        returnedSnapshot?.period === 'weekly' ||
        returnedSnapshot?.period === 'daily' ||
        returnedSnapshot?.period === 'all_time'
          ? returnedSnapshot.period
          : submitPeriod;
      if (returnedSnapshot?.status === 'success' && Array.isArray(returnedSnapshot.entries)) {
        const globalKey = _scopeKey('global', snapshotPeriod);
        _state.snapshots = { [globalKey]: returnedSnapshot };
        _state.fetchedAt = { [globalKey]: Date.now() };
        _state.errors[globalKey] = null;
        _renderLobbyCard(curLang);
        _renderFullModalContent(curLang);
        if (_state.scope !== 'global' || _state.period !== snapshotPeriod) {
          await _loadPeriod(_state.period, { lang: curLang, force: true, surface: 'full_modal' });
        }
      } else {
        _state.snapshots = {};
        _state.fetchedAt = {};
        await _loadPeriod(_state.period, { lang: curLang, force: true, surface: 'full_modal' });
      }
    } else {
      trackEvent('daily_leaderboard_error', {
        entry_source: 'full_modal',
        surface: 'full_modal',
        method: 'manual_submit',
        reason: _classifyLeaderboardError(res),
        locale: curLang,
      });
      if (fb) {
        fb.textContent = _formatErrorMessage(res, curLang, 'submit_score');
        fb.classList.remove('hidden', 'is-ok');
        fb.classList.add('is-error');
        setFieldInvalid(input, 'fa-lb-nickname-feedback', true);
      }
    }
  });

  return modal;
}

async function _handleCreateLeagueSubmit(form) {
  const curLang = _getLang();
  const nameInput = form.querySelector('#fa-lb-create-name');
  const nickInput = form.querySelector('#fa-lb-create-nick');
  const submitBtn = form.querySelector('button[type="submit"]');
  const fb = form.querySelector('#fa-lb-create-feedback');

  const leagueName = sanitizePrivateLeagueName(nameInput?.value || '');
  const nickname = sanitizeLeaderboardNickname(
    nickInput?.value !== undefined ? nickInput.value : getDailyLeaderboardNickname()
  );

  if (leagueName.length < 2) {
    trackEvent('private_league_error', {
      method: 'create',
      surface: 'full_modal',
      reason: 'invalid_league_name',
      locale: curLang,
    });
    if (fb) {
      fb.textContent = _t(
        'lb_invalid_league_name',
        'Enter a league name (2–24 characters).',
        'Introduce un nombre de liga (2–24 caracteres).',
        null,
        curLang
      );
      fb.classList.remove('hidden', 'is-ok');
      fb.classList.add('is-error');
    }
    nameInput?.focus?.();
    return;
  }
  if (nickname.length < 2) {
    trackEvent('private_league_error', {
      method: 'create',
      surface: 'full_modal',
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
    nickInput?.focus?.();
    return;
  }

  const origLabel = submitBtn?.textContent || '';
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = _t('lb_creating', 'Creating...', 'Creando...', null, curLang);
  }
  if (fb) fb.classList.add('hidden');

  const merged = _state.lobbyOpts || {};
  const submitPeriod = _state.period;
  const localEntries = collectTodayDailyLeaderboardEntries();
  const res = await createPrivateLeague({
    leagueName,
    nickname,
    entries: localEntries,
    utcDate: todayStr(),
    includeSnapshotPeriod: submitPeriod,
    apiUrl: merged.apiUrl,
    fetchImpl: merged.fetchImpl,
  });

  if (submitBtn) {
    submitBtn.disabled = false;
    submitBtn.textContent = origLabel;
  }

  if (res?.status === 'success' && res.league?.code) {
    trackEvent('private_league_create', { locale: curLang });
    _state.deferredLobbyLoad = null;
    setSelectedLeaderboardScope(res.league.code);
    _state.modalView = 'standings';
    _state.inviteFeedback = _t(
      'lb_league_created_toast',
      'League created! Share code {code} with friends.',
      '¡Liga creada! Comparte el código {code} con tus amigos.',
      { code: res.league.code },
      curLang
    );

    const returnedSnapshot = res.snapshot;
    const snapshotPeriod =
      returnedSnapshot?.period === 'weekly' ||
      returnedSnapshot?.period === 'daily' ||
      returnedSnapshot?.period === 'all_time'
        ? returnedSnapshot.period
        : submitPeriod;
    const hasValidSnapshot = Boolean(
      returnedSnapshot?.status === 'success' && Array.isArray(returnedSnapshot.entries)
    );
    const serverUpsertedScores = typeof res.upserted === 'number' || hasValidSnapshot;

    if (serverUpsertedScores && localEntries.length > 0) {
      trackEvent('daily_leaderboard_sync', {
        entry_source: 'private_league_create',
        method: 'auto_sync',
        daily_completed: localEntries.length,
        locale: curLang,
      });
    }

    if (hasValidSnapshot) {
      const snapKey = _scopeKey(res.league.code, snapshotPeriod);
      if (localEntries.length > 0) {
        _state.snapshots = { [snapKey]: returnedSnapshot };
        _state.fetchedAt = { [snapKey]: Date.now() };
      } else {
        delete _state.snapshots[_scopeKey(res.league.code, 'daily')];
        delete _state.snapshots[_scopeKey(res.league.code, 'weekly')];
        delete _state.snapshots[_scopeKey(res.league.code, 'all_time')];
        _state.snapshots[snapKey] = returnedSnapshot;
        _state.fetchedAt[snapKey] = Date.now();
      }
      _state.loading[snapKey] = false;
      _state.errors[snapKey] = null;
      _renderLobbyCard(curLang);
      _renderFullModalContent(curLang);
      if (_state.period !== snapshotPeriod) {
        await _loadPeriod(_state.period, { scope: res.league.code, lang: curLang, force: true });
      }
    } else {
      const loadKey = _scopeKey(res.league.code, _state.period);
      _state.loading[loadKey] = true;
      _renderLobbyCard(curLang);
      _renderFullModalContent(curLang);
      if (!serverUpsertedScores && localEntries.length > 0) {
        try {
          await syncOptedInDailyScores({
            apiUrl: merged.apiUrl,
            fetchImpl: merged.fetchImpl,
            entrySource: 'private_league_create',
          });
        } catch (_) {}
      }
      await _loadPeriod(_state.period, { scope: res.league.code, lang: curLang, force: true });
    }
  } else {
    trackEvent('private_league_error', {
      method: 'create',
      surface: 'full_modal',
      reason: _classifyLeaderboardError(res),
      locale: curLang,
    });
    if (fb) {
      fb.textContent = _formatErrorMessage(res, curLang, 'create_league');
      fb.classList.remove('hidden', 'is-ok');
      fb.classList.add('is-error');
    }
  }
}

async function _handleJoinLeagueSubmit(form, isDeepLink) {
  const curLang = _getLang();
  const codeInput = form.querySelector(isDeepLink ? '#fa-lb-deeplink-code' : '#fa-lb-join-code');
  const nickInput = form.querySelector(isDeepLink ? '#fa-lb-deeplink-nick' : '#fa-lb-join-nick');
  const submitBtn = form.querySelector('button[type="submit"]');
  const fb = form.querySelector(isDeepLink ? '#fa-lb-deeplink-feedback' : '#fa-lb-join-feedback');
  const joinMethod = isDeepLink ? 'deep_link_join' : 'join';

  const rawCode = isDeepLink ? _state.pendingInviteCode || codeInput?.value : codeInput?.value;
  const leagueCode = normalizePrivateLeagueCode(rawCode);
  const nickname = sanitizeLeaderboardNickname(
    nickInput?.value !== undefined ? nickInput.value : getDailyLeaderboardNickname()
  );

  if (!leagueCode) {
    trackEvent('private_league_error', {
      method: joinMethod,
      surface: 'full_modal',
      reason: 'invalid_league_code',
      locale: curLang,
    });
    if (fb) {
      fb.textContent = _t(
        'lb_invalid_league_code',
        'Enter a valid 6-character invite code.',
        'Introduce un código de invitación válido de 6 caracteres.',
        null,
        curLang
      );
      fb.classList.remove('hidden', 'is-ok');
      fb.classList.add('is-error');
    }
    codeInput?.focus?.();
    return;
  }
  if (nickname.length < 2) {
    trackEvent('private_league_error', {
      method: joinMethod,
      surface: 'full_modal',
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
    nickInput?.focus?.();
    return;
  }

  const origLabel = submitBtn?.textContent || '';
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = _t('lb_joining', 'Joining...', 'Uniéndose...', null, curLang);
  }
  if (fb) fb.classList.add('hidden');

  const merged = _state.lobbyOpts || {};
  const submitPeriod = _state.period;
  const localEntries = collectTodayDailyLeaderboardEntries();
  const res = await joinPrivateLeague({
    leagueCode,
    nickname,
    entries: localEntries,
    utcDate: todayStr(),
    includeSnapshotPeriod: submitPeriod,
    apiUrl: merged.apiUrl,
    fetchImpl: merged.fetchImpl,
  });

  if (submitBtn) {
    submitBtn.disabled = false;
    submitBtn.textContent = origLabel;
  }

  if (res?.status === 'success' && res.league?.code) {
    trackEvent('private_league_join', {
      entry_source: isDeepLink ? 'deep_link' : 'modal',
      locale: curLang,
    });
    _state.pendingInviteCode = '';
    _state.pendingInviteMeta = null;
    _state.pendingInviteError = null;
    _state.pendingInviteLoading = false;
    _state.deferredLobbyLoad = null;
    _stripLeagueQueryParam();
    setSelectedLeaderboardScope(res.league.code);
    _state.modalView = 'standings';
    _state.inviteFeedback = '';

    const returnedSnapshot = res.snapshot;
    const snapshotPeriod =
      returnedSnapshot?.period === 'weekly' ||
      returnedSnapshot?.period === 'daily' ||
      returnedSnapshot?.period === 'all_time'
        ? returnedSnapshot.period
        : submitPeriod;
    const hasValidSnapshot = Boolean(
      returnedSnapshot?.status === 'success' && Array.isArray(returnedSnapshot.entries)
    );
    const serverUpsertedScores = typeof res.upserted === 'number' || hasValidSnapshot;

    if (serverUpsertedScores && localEntries.length > 0) {
      trackEvent('daily_leaderboard_sync', {
        entry_source: 'private_league_join',
        method: 'auto_sync',
        daily_completed: localEntries.length,
        locale: curLang,
      });
    }

    if (hasValidSnapshot) {
      const snapKey = _scopeKey(res.league.code, snapshotPeriod);
      if (localEntries.length > 0) {
        _state.snapshots = { [snapKey]: returnedSnapshot };
        _state.fetchedAt = { [snapKey]: Date.now() };
      } else {
        delete _state.snapshots[_scopeKey(res.league.code, 'daily')];
        delete _state.snapshots[_scopeKey(res.league.code, 'weekly')];
        delete _state.snapshots[_scopeKey(res.league.code, 'all_time')];
        _state.snapshots[snapKey] = returnedSnapshot;
        _state.fetchedAt[snapKey] = Date.now();
      }
      _state.loading[snapKey] = false;
      _state.errors[snapKey] = null;
      _renderLobbyCard(curLang);
      _renderFullModalContent(curLang);
      if (_state.period !== snapshotPeriod) {
        await _loadPeriod(_state.period, { scope: res.league.code, lang: curLang, force: true });
      }
    } else {
      delete _state.snapshots[_scopeKey(res.league.code, 'daily')];
      delete _state.snapshots[_scopeKey(res.league.code, 'weekly')];
      delete _state.snapshots[_scopeKey(res.league.code, 'all_time')];
      const loadKey = _scopeKey(res.league.code, _state.period);
      _state.loading[loadKey] = true;
      _renderLobbyCard(curLang);
      _renderFullModalContent(curLang);
      if (!serverUpsertedScores && localEntries.length > 0) {
        try {
          await syncOptedInDailyScores({
            apiUrl: merged.apiUrl,
            fetchImpl: merged.fetchImpl,
            entrySource: 'private_league_join',
          });
        } catch (_) {}
      }
      await _loadPeriod(_state.period, { scope: res.league.code, lang: curLang, force: true });
    }
  } else {
    trackEvent('private_league_error', {
      method: joinMethod,
      surface: 'full_modal',
      reason: _classifyLeaderboardError(res),
      locale: curLang,
    });
    if (fb) {
      fb.textContent = _formatErrorMessage(res, curLang, 'join_league');
      fb.classList.remove('hidden', 'is-ok');
      fb.classList.add('is-error');
    }
  }
}

function _renderManagePanelHtml(lang) {
  const savedNick = escapeStatsHtml(getDailyLeaderboardNickname());
  const backLabel = _t(
    'lb_back_to_standings',
    '← Back to standings',
    '← Volver a la clasificación',
    null,
    lang
  );
  const createTitle = _t(
    'lb_create_league_title',
    'Create a Private League',
    'Crear una Liga Privada',
    null,
    lang
  );
  const createDesc = _t(
    'lb_create_league_desc',
    'Start a private table for your group across all 12 daily games.',
    'Crea una tabla privada para tu grupo en los 12 juegos diarios.',
    null,
    lang
  );
  const leagueNameLabel = _t(
    'lb_league_name_label',
    'League name',
    'Nombre de la liga',
    null,
    lang
  );
  const leagueNamePh = _t(
    'lb_league_name_placeholder',
    'e.g. Sunday 5-a-Side',
    'ej. Fútbol Sala Domingo',
    null,
    lang
  );
  const nickLabel = _t('lb_your_nickname_label', 'Your nickname', 'Tu apodo', null, lang);
  const nickPh = _t(
    'lb_nickname_placeholder',
    'Nickname (2–16 chars)',
    'Apodo (2–16 caracteres)',
    null,
    lang
  );
  const createBtn = _t('lb_create_league_btn', 'Create League', 'Crear Liga', null, lang);

  const joinTitle = _t(
    'lb_join_league_title',
    'Join with Invite Code',
    'Unirse con Código',
    null,
    lang
  );
  const joinDesc = _t(
    'lb_join_league_desc',
    'Enter a 6-character code shared by a friend.',
    'Introduce un código de 6 caracteres compartido por un amigo.',
    null,
    lang
  );
  const codeLabel = _t('lb_invite_code_label', 'Invite code', 'Código de invitación', null, lang);
  const codePh = _t('lb_invite_code_placeholder', 'e.g. K7P9M2', 'ej. K7P9M2', null, lang);
  const joinBtn = _t('lb_join_league_btn', 'Join League', 'Unirse a la Liga', null, lang);

  return (
    `<div class="fa-lb-manage-panel">` +
    `<button type="button" class="fa-lb-back-btn" data-lb-action="back-to-standings">${escapeStatsHtml(backLabel)}</button>` +
    `<div class="fa-lb-manage-grid">` +
    `<form id="fa-lb-create-league-form" class="fa-lb-manage-card" novalidate>` +
    `<h3 class="fa-lb-manage-title">${escapeStatsHtml(createTitle)}</h3>` +
    `<p class="fa-lb-manage-desc">${escapeStatsHtml(createDesc)}</p>` +
    `<label for="fa-lb-create-name" class="fa-lb-nick-label">${escapeStatsHtml(leagueNameLabel)}</label>` +
    `<input type="text" id="fa-lb-create-name" class="fa-lb-nick-input" maxlength="24" placeholder="${escapeStatsHtml(leagueNamePh)}" autocomplete="off" />` +
    `<label for="fa-lb-create-nick" class="fa-lb-nick-label">${escapeStatsHtml(nickLabel)}</label>` +
    `<input type="text" id="fa-lb-create-nick" class="fa-lb-nick-input" maxlength="16" value="${savedNick}" placeholder="${escapeStatsHtml(nickPh)}" autocomplete="nickname" />` +
    `<button type="submit" class="fa-lb-cta-btn fa-lb-cta-btn--sm">${escapeStatsHtml(createBtn)}</button>` +
    `<p id="fa-lb-create-feedback" class="fa-lb-nick-feedback hidden" role="status"></p>` +
    `</form>` +
    `<form id="fa-lb-join-league-form" class="fa-lb-manage-card" novalidate>` +
    `<h3 class="fa-lb-manage-title">${escapeStatsHtml(joinTitle)}</h3>` +
    `<p class="fa-lb-manage-desc">${escapeStatsHtml(joinDesc)}</p>` +
    `<label for="fa-lb-join-code" class="fa-lb-nick-label">${escapeStatsHtml(codeLabel)}</label>` +
    `<input type="text" id="fa-lb-join-code" class="fa-lb-nick-input fa-lb-code-input" maxlength="6" placeholder="${escapeStatsHtml(codePh)}" autocomplete="off" autocapitalize="characters" />` +
    `<label for="fa-lb-join-nick" class="fa-lb-nick-label">${escapeStatsHtml(nickLabel)}</label>` +
    `<input type="text" id="fa-lb-join-nick" class="fa-lb-nick-input" maxlength="16" value="${savedNick}" placeholder="${escapeStatsHtml(nickPh)}" autocomplete="nickname" />` +
    `<button type="submit" class="fa-lb-cta-btn fa-lb-cta-btn--sm">${escapeStatsHtml(joinBtn)}</button>` +
    `<p id="fa-lb-join-feedback" class="fa-lb-nick-feedback hidden" role="status"></p>` +
    `</form>` +
    `</div>` +
    `</div>`
  );
}

function _getDeepLinkJoinCopy(lang) {
  const code = _state.pendingInviteCode;
  const meta = _state.pendingInviteMeta;
  const leagueHeading = meta?.name
    ? _t(
        'lb_deeplink_heading_named',
        'Join "{name}"',
        'Únete a "{name}"',
        { name: meta.name },
        lang
      )
    : _t('lb_deeplink_heading', 'Join Private League', 'Unirse a Liga Privada', null, lang);
  const memberInfo =
    meta && typeof meta.memberCount === 'number'
      ? _t(
          'lb_deeplink_members',
          '{count} members · Invite code {code}',
          '{count} miembros · Código {code}',
          { count: _fmtNum(meta.memberCount, lang), code },
          lang
        )
      : _t(
          'lb_deeplink_code_only',
          'Invite code {code}',
          'Código de invitación {code}',
          { code },
          lang
        );
  return { leagueHeading, memberInfo };
}

function _isTerminalDeepLinkPreviewError(err) {
  if (!err) return false;
  const code = _classifyLeaderboardError(err);
  return code === 'league_not_found' || code === 'invalid_league_code';
}

function _renderDeepLinkPreviewErrorHtml(err, lang) {
  if (!err || _isTerminalDeepLinkPreviewError(err)) return '';
  const retryLabel = _t('lb_retry_btn', 'Retry', 'Reintentar', null, lang);
  const disabledAttr = _state.pendingInviteLoading ? ' aria-disabled="true" aria-busy="true"' : '';
  return (
    `<p class="fa-lb-status-text fa-lb-status-text--error" role="alert">${escapeStatsHtml(_formatErrorMessage(err, lang, 'preview_league'))}</p>` +
    `<button type="button" class="fa-lb-retry-btn" data-lb-action="retry-deeplink-preview"${disabledAttr}>${escapeStatsHtml(retryLabel)}</button>`
  );
}

function _renderDeepLinkJoinHtml(lang) {
  const code = _state.pendingInviteCode;
  const err = _state.pendingInviteError;
  const savedNick = escapeStatsHtml(getDailyLeaderboardNickname());

  const cancelLabel = _t('lb_cancel', 'Cancel', 'Cancelar', null, lang);
  if (_isTerminalDeepLinkPreviewError(err)) {
    return (
      `<div class="fa-lb-deeplink-card">` +
      `<div class="fa-lb-deeplink-badge">${escapeStatsHtml(code)}</div>` +
      `<p class="fa-lb-status-text fa-lb-status-text--error">${escapeStatsHtml(_formatErrorMessage(err, lang, 'preview_league'))}</p>` +
      `<button type="button" class="fa-lb-retry-btn" data-lb-action="back-to-standings">${escapeStatsHtml(cancelLabel)}</button>` +
      `</div>`
    );
  }

  const { leagueHeading, memberInfo } = _getDeepLinkJoinCopy(lang);
  const previewErrHtml = _renderDeepLinkPreviewErrorHtml(err, lang);
  const nickLabel = _t('lb_your_nickname_label', 'Your nickname', 'Tu apodo', null, lang);
  const nickPh = _t(
    'lb_nickname_placeholder',
    'Nickname (2–16 chars)',
    'Apodo (2–16 caracteres)',
    null,
    lang
  );
  const confirmBtn = _t('lb_confirm_join_btn', 'Join League', 'Unirse a la Liga', null, lang);

  return (
    `<form id="fa-lb-deeplink-join-form" class="fa-lb-deeplink-card" novalidate>` +
    `<div class="fa-lb-deeplink-badge">${escapeStatsHtml(code)}</div>` +
    `<h3 class="fa-lb-manage-title">${escapeStatsHtml(leagueHeading)}</h3>` +
    `<p class="fa-lb-manage-desc">${escapeStatsHtml(memberInfo)}</p>` +
    `<div id="fa-lb-deeplink-preview-error"${previewErrHtml ? '' : ' class="hidden"'}>${previewErrHtml}</div>` +
    `<input type="hidden" id="fa-lb-deeplink-code" value="${escapeStatsHtml(code)}" />` +
    `<label for="fa-lb-deeplink-nick" class="fa-lb-nick-label">${escapeStatsHtml(nickLabel)}</label>` +
    `<input type="text" id="fa-lb-deeplink-nick" class="fa-lb-nick-input" maxlength="16" value="${savedNick}" placeholder="${escapeStatsHtml(nickPh)}" autocomplete="nickname" />` +
    `<div class="fa-lb-deeplink-actions">` +
    `<button type="submit" class="fa-lb-cta-btn">${escapeStatsHtml(confirmBtn)}</button>` +
    `<button type="button" class="fa-lb-retry-btn" data-lb-action="back-to-standings">${escapeStatsHtml(cancelLabel)}</button>` +
    `</div>` +
    `<p id="fa-lb-deeplink-feedback" class="fa-lb-nick-feedback hidden" role="status"></p>` +
    `</form>`
  );
}

function _renderInviteBarHtml(leagueCode, leagueName, lang) {
  const codeTitle = _t('lb_invite_code_heading', 'INVITE CODE', 'CÓDIGO', null, lang);
  const copyCodeLabel = _t('lb_copy_code_btn', 'Copy Code', 'Copiar Código', null, lang);
  const waAria = _t(
    'lb_invite_wa_aria',
    'Invite friends to {name} on WhatsApp',
    'Invitar amigos a {name} por WhatsApp',
    { name: leagueName },
    lang
  );
  const shareInviteLabel = _t(
    'lb_share_invite_btn',
    'Share Invite',
    'Compartir Invitación',
    null,
    lang
  );
  const shareInviteAria = _t(
    'lb_share_invite_aria',
    'Share invite for {name}',
    'Compartir invitación para {name}',
    { name: leagueName },
    lang
  );
  const copyLinkLabel = _t(
    'lb_copy_invite_link_btn',
    'Copy Invite Link',
    'Copiar Enlace',
    null,
    lang
  );
  const leaveLabel = _t('lb_leave_btn', 'Leave', 'Salir', null, lang);

  let html =
    `<div class="fa-lb-invite-row">` +
    `<div class="fa-lb-invite-code-group">` +
    `<span class="fa-lb-invite-label">${escapeStatsHtml(codeTitle)}</span>` +
    `<span class="fa-lb-invite-code" id="fa-lb-invite-code-val">${escapeStatsHtml(leagueCode)}</span>` +
    `</div>` +
    `<div class="fa-lb-invite-actions">` +
    `<button type="button" class="fa-lb-secondary-btn" data-lb-action="copy-code" data-lb-code="${escapeStatsHtml(leagueCode)}">${escapeStatsHtml(copyCodeLabel)}</button>` +
    `<button type="button" class="fa-lb-share-btn fa-lb-share-btn--wa fa-lb-invite-btn--wa" data-lb-action="invite-wa" data-lb-code="${escapeStatsHtml(leagueCode)}" aria-label="${escapeStatsHtml(waAria)}">WhatsApp</button>` +
    `<button type="button" class="fa-lb-secondary-btn" data-lb-action="invite-share" data-lb-code="${escapeStatsHtml(leagueCode)}" aria-label="${escapeStatsHtml(shareInviteAria)}">${escapeStatsHtml(shareInviteLabel)}</button>` +
    `<button type="button" class="fa-lb-secondary-btn" data-lb-action="copy-invite-link" data-lb-code="${escapeStatsHtml(leagueCode)}">${escapeStatsHtml(copyLinkLabel)}</button>` +
    `<button type="button" class="fa-lb-secondary-btn fa-lb-invite-btn--leave" data-lb-action="prompt-leave-league" data-lb-code="${escapeStatsHtml(leagueCode)}">${escapeStatsHtml(leaveLabel)}</button>` +
    `</div>` +
    `</div>`;

  if (_state.confirmLeaveCode === leagueCode) {
    const confirmPrompt = _t(
      'lb_leave_confirm_prompt',
      'Leave "{name}"? You can rejoin anytime with code {code}.',
      '¿Salir de "{name}"? Puedes volver a unirte con el código {code}.',
      { name: leagueName, code: leagueCode },
      lang
    );
    const confirmBtn = _t('lb_leave_confirm_btn', 'Confirm Leave', 'Confirmar Salida', null, lang);
    const cancelBtn = _t('lb_cancel', 'Cancel', 'Cancelar', null, lang);
    html +=
      `<div class="fa-lb-leave-confirm">` +
      `<span class="fa-lb-leave-confirm-text">${escapeStatsHtml(confirmPrompt)}</span>` +
      `<div class="fa-lb-invite-actions">` +
      `<button type="button" class="fa-lb-danger-btn" data-lb-action="confirm-leave-league" data-lb-code="${escapeStatsHtml(leagueCode)}">${escapeStatsHtml(confirmBtn)}</button>` +
      `<button type="button" class="fa-lb-secondary-btn" data-lb-action="cancel-leave-league">${escapeStatsHtml(cancelBtn)}</button>` +
      `</div>` +
      `</div>`;
  }

  if (_state.inviteFeedback) {
    const errClass = _state.inviteFeedbackError ? ' fa-lb-invite-feedback--error' : '';
    html += `<p class="fa-lb-invite-feedback${errClass}" role="status">${escapeStatsHtml(_state.inviteFeedback)}</p>`;
  }

  return html;
}

function _renderFullModalContent(lang) {
  const modal = $id('fa-daily-leaderboard-modal');
  if (!modal || modal.classList.contains('hidden')) return;

  const scope = _state.scope || 'global';
  const isPrivate = scope !== 'global';
  if (!isPrivate && _state.period === 'h2h') {
    _state.period = 'daily';
  }
  const period = _state.period;
  const key = _scopeKey(scope, period);
  const isH2H = isPrivate && period === 'h2h';
  const isWeekly = period === 'weekly';
  const isAllTime = period === 'all_time';
  const activeLeague = isPrivate ? _getActiveLeagueInfo() : null;
  const snapshot = _state.snapshots[key];
  const isLoading = Boolean(_state.loading[key]);
  const errObj = _state.errors[key];
  const maxGames = isAllTime ? null : snapshot?.maxGames || (isWeekly || isH2H ? 84 : 12);
  const isStandings = _state.modalView === 'standings';

  const heading = $id('fa-lb-modal-heading');
  const subtitle = $id('fa-lb-modal-subtitle');
  const modalScopeBar = $id('fa-lb-modal-scope-bar');
  const toolbar = $id('fa-lb-modal-toolbar');
  const inviteBar = $id('fa-lb-invite-bar');
  const nickForm = $id('fa-lb-nickname-form');
  const tabDaily = $id('fa-lb-modal-tab-daily');
  const tabWeekly = $id('fa-lb-modal-tab-weekly');
  const tabAllTime = $id('fa-lb-modal-tab-all-time');
  const tabH2H = $id('fa-lb-modal-tab-h2h');
  const searchInput = $id('fa-lb-search-input');
  const jumpBtn = $id('fa-lb-jump-me-btn');
  const nickLabel = $id('fa-lb-nickname-label');
  const nickInput = $id('fa-lb-nickname-input');
  const nickSubmit = $id('fa-lb-nickname-submit');
  const bodyEl = $id('fa-lb-modal-body');
  const footerEl = $id('fa-lb-modal-footer');

  if (modalScopeBar) {
    modalScopeBar.innerHTML = _renderScopePillsHtml(lang, true);
  }

  _setHidden(toolbar, !isStandings);
  if (inviteBar) {
    if (isStandings && isPrivate && activeLeague) {
      _setHidden(inviteBar, false);
      inviteBar.innerHTML = _renderInviteBarHtml(
        activeLeague.code,
        snapshot?.league?.name || activeLeague.name,
        lang
      );
    } else {
      _setHidden(inviteBar, true);
      inviteBar.innerHTML = '';
    }
  }
  if (nickForm) {
    // Keep nickname form visible on Global standings (preserves existing UX & E2E tests),
    // and show it on Private League standings only while explicitly editing nickname.
    _setHidden(nickForm, !isStandings || (isPrivate && !_state.editingNickname));
  }

  if (heading) {
    if (_state.modalView === 'manage') {
      heading.textContent = _t(
        'lb_manage_modal_title',
        'PRIVATE FRIEND LEAGUES',
        'LIGAS PRIVADAS DE AMIGOS',
        null,
        lang
      );
    } else if (_state.modalView === 'deep-link-join') {
      heading.textContent = _t(
        'lb_deeplink_modal_title',
        'LEAGUE INVITATION',
        'INVITACIÓN A LIGA',
        null,
        lang
      );
    } else if (isPrivate && activeLeague) {
      heading.textContent = (snapshot?.league?.name || activeLeague.name).toUpperCase();
    } else {
      heading.textContent = _t(
        'lb_modal_title',
        'GLOBAL ARCADE LEADERBOARD',
        'CLASIFICACIÓN GLOBAL DEL ARCADE',
        null,
        lang
      );
    }
  }

  if (subtitle) {
    if (_state.modalView === 'manage') {
      subtitle.textContent = _t(
        'lb_manage_modal_subtitle',
        'Create a private group or join friends with a 6-character code — no sign-up required.',
        'Crea un grupo privado o únete con un código de 6 caracteres sin registrarte.',
        null,
        lang
      );
    } else if (_state.modalView === 'deep-link-join') {
      subtitle.textContent = _t(
        'lb_deeplink_modal_subtitle',
        'Confirm your nickname to join this private friend league.',
        'Confirma tu apodo para unirte a esta liga privada de amigos.',
        null,
        lang
      );
    } else if (isH2H) {
      subtitle.textContent = _formatH2HSubtitle(snapshot, lang);
    } else {
      const baseSub = isAllTime
        ? _t(
            'lb_subtitle_all_time',
            'Cumulative normalized score across all daily games',
            'Puntuación normalizada acumulada de todos los tiempos',
            null,
            lang,
            'Pontuação normalizada acumulada de todos os tempos'
          )
        : isWeekly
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
      if (isPrivate) {
        const memberCount = snapshot?.league?.memberCount ?? snapshot?.totalPlayers;
        const prefix =
          typeof memberCount === 'number'
            ? _t(
                'lb_private_meta',
                'Private League · {count} members',
                'Liga Privada · {count} miembros',
                { count: _fmtNum(memberCount, lang) },
                lang
              )
            : _t('lb_private_badge', 'Private League', 'Liga Privada', null, lang);
        subtitle.textContent = `${prefix} · ${baseSub}`;
      } else {
        const playersSuffix =
          snapshot && typeof snapshot.totalPlayers === 'number'
            ? ` · ${_t('lb_total_players', '{count} players', '{count} jugadores', { count: _fmtNum(snapshot.totalPlayers, lang) }, lang)}`
            : '';
        subtitle.textContent = baseSub + playersSuffix;
      }
    }
  }
  const modalTablist = modal.querySelector?.('[role="tablist"]');
  if (modalTablist) {
    modalTablist.setAttribute(
      'aria-label',
      _t('lb_timeframe_aria', 'Leaderboard timeframe', 'Periodo de clasificación', null, lang)
    );
  }
  if (tabDaily) {
    const isDailyActive = !isWeekly && !isAllTime && !isH2H;
    tabDaily.textContent = _t('lb_tab_daily', 'Daily', 'Diaria', null, lang, 'Diária');
    tabDaily.classList.toggle('is-active', isDailyActive);
    tabDaily.setAttribute('aria-selected', String(isDailyActive));
    tabDaily.setAttribute('tabindex', isDailyActive ? '0' : '-1');
  }
  if (tabWeekly) {
    tabWeekly.textContent = _t('lb_tab_weekly', 'Weekly', 'Semanal', null, lang, 'Semanal');
    tabWeekly.classList.toggle('is-active', isWeekly);
    tabWeekly.setAttribute('aria-selected', String(isWeekly));
    tabWeekly.setAttribute('tabindex', isWeekly ? '0' : '-1');
  }
  if (tabAllTime) {
    tabAllTime.textContent = _t('lb_tab_all_time', 'All-Time', 'Histórica', null, lang, 'Geral');
    tabAllTime.classList.toggle('is-active', isAllTime);
    tabAllTime.setAttribute('aria-selected', String(isAllTime));
    tabAllTime.setAttribute('tabindex', isAllTime ? '0' : '-1');
  }
  if (tabH2H) {
    tabH2H.textContent = _t('lb_tab_h2h', 'Head-to-Head', 'Cara a Cara', null, lang);
    _setHidden(tabH2H, !isPrivate);
    tabH2H.classList.toggle('is-active', isH2H);
    tabH2H.setAttribute('aria-selected', String(isH2H));
    tabH2H.setAttribute('tabindex', isH2H ? '0' : '-1');
  }
  const modalTabpanel = $id('fa-lb-modal-tabpanel');
  if (modalTabpanel) {
    modalTabpanel.setAttribute(
      'aria-labelledby',
      isH2H
        ? 'fa-lb-modal-tab-h2h'
        : isAllTime
          ? 'fa-lb-modal-tab-all-time'
          : isWeekly
            ? 'fa-lb-modal-tab-weekly'
            : 'fa-lb-modal-tab-daily'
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
    jumpBtn.classList.toggle('hidden', !snapshot?.me || isH2H);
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
    if (_state.modalView === 'manage') {
      const hasManageForms =
        Boolean(bodyEl.querySelector?.('#fa-lb-create-league-form')) ||
        Boolean(bodyEl.querySelector?.('#fa-lb-join-league-form'));
      if (!hasManageForms) {
        bodyEl.innerHTML = _renderManagePanelHtml(lang);
      }
    } else if (_state.modalView === 'deep-link-join') {
      const existingDeepLinkForm = bodyEl.querySelector?.('#fa-lb-deeplink-join-form');
      const existingCode = existingDeepLinkForm?.querySelector?.('#fa-lb-deeplink-code')?.value;
      if (
        existingDeepLinkForm &&
        !_isTerminalDeepLinkPreviewError(_state.pendingInviteError) &&
        existingCode === _state.pendingInviteCode
      ) {
        const { leagueHeading, memberInfo } = _getDeepLinkJoinCopy(lang);
        const headingEl = existingDeepLinkForm.querySelector?.('.fa-lb-manage-title');
        const descEl = existingDeepLinkForm.querySelector?.('.fa-lb-manage-desc');
        const errSlotEl = existingDeepLinkForm.querySelector?.('#fa-lb-deeplink-preview-error');
        if (headingEl) headingEl.textContent = leagueHeading;
        if (descEl) descEl.textContent = memberInfo;
        if (errSlotEl) {
          const previewErrHtml = _renderDeepLinkPreviewErrorHtml(_state.pendingInviteError, lang);
          if (previewErrHtml) {
            const existingRetryBtn = errSlotEl.querySelector?.(
              '[data-lb-action="retry-deeplink-preview"]'
            );
            const existingErrText = errSlotEl.querySelector?.('.fa-lb-status-text--error');
            if (existingRetryBtn && existingErrText) {
              existingErrText.textContent = _formatErrorMessage(
                _state.pendingInviteError,
                lang,
                'preview_league'
              );
              existingRetryBtn.textContent = _t('lb_retry_btn', 'Retry', 'Reintentar', null, lang);
              if (_state.pendingInviteLoading) {
                existingRetryBtn.setAttribute('aria-disabled', 'true');
                existingRetryBtn.setAttribute('aria-busy', 'true');
              } else {
                existingRetryBtn.removeAttribute('aria-disabled');
                existingRetryBtn.removeAttribute('aria-busy');
              }
            } else {
              errSlotEl.innerHTML = previewErrHtml;
            }
            errSlotEl.classList?.remove?.('hidden');
          } else {
            const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
            if (activeEl && (activeEl === errSlotEl || errSlotEl.contains?.(activeEl))) {
              moveFocusSafely('#fa-lb-deeplink-nick', '#fa-lb-modal-close');
            }
            errSlotEl.innerHTML = '';
            errSlotEl.classList?.add?.('hidden');
          }
        }
      } else {
        const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
        const focusInBody = Boolean(
          _isTerminalDeepLinkPreviewError(_state.pendingInviteError) &&
          activeEl &&
          (activeEl === bodyEl || bodyEl.contains?.(activeEl))
        );
        bodyEl.innerHTML = _renderDeepLinkJoinHtml(lang);
        if (focusInBody) {
          moveFocusSafely(
            bodyEl.querySelector?.('[data-lb-action="back-to-standings"]') ||
              '[data-lb-action="back-to-standings"]',
            '#fa-lb-modal-close'
          );
        }
      }
    } else if (isLoading && !snapshot) {
      bodyEl.innerHTML = `<div class="fa-lb-modal-empty"><p class="fa-lb-status-text">${escapeStatsHtml(_t('lb_loading', 'Loading standings...', 'Cargando clasificación...', null, lang))}</p></div>`;
    } else if (errObj && !snapshot) {
      const actionBtn =
        isPrivate && errObj.code === 'league_not_found'
          ? `<button type="button" class="fa-lb-retry-btn" data-lb-action="remove-stale-league" data-lb-code="${escapeStatsHtml(scope)}">${escapeStatsHtml(_t('lb_remove_league_btn', 'Remove League', 'Quitar Liga', null, lang))}</button>`
          : `<button type="button" class="fa-lb-retry-btn" data-lb-action="retry">${escapeStatsHtml(_t('lb_retry_btn', 'Retry', 'Reintentar', null, lang))}</button>`;
      bodyEl.innerHTML = `<div class="fa-lb-modal-empty"><p class="fa-lb-status-text fa-lb-status-text--error">${escapeStatsHtml(_formatErrorMessage(errObj, lang, isPrivate ? 'load_private_standings' : 'load_global_standings'))}</p>${actionBtn}</div>`;
    } else if (isH2H) {
      const allRivals = Array.isArray(snapshot?.headToHead) ? snapshot.headToHead : [];
      const query = _state.modalSearch.toLowerCase();
      const filteredRivals = query
        ? allRivals.filter((r) =>
            String(r.nickname || '')
              .toLowerCase()
              .includes(query)
          )
        : allRivals;
      if (allRivals.length === 0) {
        const emptyH2H = snapshot?.me
          ? _t(
              'lb_h2h_empty',
              'No shared puzzles with league members yet. Play today’s games to start rivalries!',
              'Aún no hay retos compartidos con miembros de la liga. ¡Juega hoy para empezar rivalidades!',
              null,
              lang
            )
          : _t(
              'lb_h2h_no_me',
              'Set a nickname and play a daily game to track your Head-to-Head rivalries.',
              'Elige un apodo y juega un reto diario para seguir tus duelos cara a cara.',
              null,
              lang
            );
        bodyEl.innerHTML = `<div class="fa-lb-modal-empty"><p class="fa-lb-status-text">${escapeStatsHtml(emptyH2H)}</p></div>`;
      } else if (filteredRivals.length === 0) {
        bodyEl.innerHTML = `<div class="fa-lb-modal-empty"><p class="fa-lb-status-text">${escapeStatsHtml(_t('lb_search_no_results', 'No players match your search.', 'Ningún jugador coincide con tu búsqueda.', null, lang))}</p></div>`;
      } else {
        bodyEl.innerHTML = `<div class="fa-lb-table-scroll">${_renderH2HTableHtml(filteredRivals, lang, { headingId: 'fa-lb-modal-heading' })}</div>`;
      }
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
        const emptyMsg = isPrivate
          ? _t(
              'lb_empty_private',
              'No members in this league yet. Share your invite code to compete!',
              'Aún no hay miembros en esta liga. ¡Comparte tu código para competir!',
              null,
              lang
            )
          : isAllTime
            ? _t(
                'lb_empty_all_time',
                'No all-time scores posted yet. Be the first on the board!',
                'Aún no hay puntuaciones históricas. ¡Sé el primero en subir!',
                null,
                lang,
                'Ainda não há pontuações no ranking geral. Seja o primeiro!'
              )
            : isWeekly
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
    if (!isStandings || (isPrivate && !snapshot?.me)) {
      _setHidden(footerEl, true);
    } else {
      _setHidden(footerEl, false);
      if (snapshot?.me) {
        const me = snapshot.me;
        const youLabel = _t(
          'lb_you_named',
          'You ({name})',
          'Tú ({name})',
          { name: me.nickname },
          lang
        );
        const gamesLabel = _formatGamesLabel(me.gamesCompleted, maxGames, lang);
        const ptsLabel = _t(
          'lb_pts_unit',
          '{pts} pts',
          '{pts} pts',
          { pts: _fmtNum(me.totalPoints, lang) },
          lang
        );
        footerEl.innerHTML =
          `<div class="fa-lb-personal-info"><span class="fa-lb-personal-rank">#${me.rank}</span><span class="fa-lb-personal-name">${escapeStatsHtml(youLabel)}</span><span class="fa-lb-personal-games">${escapeStatsHtml(gamesLabel)}</span><span class="fa-lb-personal-points">${escapeStatsHtml(ptsLabel)}</span></div>` +
          _renderShareControlsHtml(snapshot, lang, 'lb_modal', { includeInvite: !isPrivate });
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
}

export function openDailyLeaderboardModal(opts = {}) {
  const lang = _getLang(opts.lang);
  _state.lastLang = lang;
  if (opts.apiUrl || opts.fetchImpl) {
    _state.lobbyOpts = { ...(_state.lobbyOpts || {}), ...opts };
  }
  if (opts.period === 'daily' || opts.period === 'weekly' || opts.period === 'all_time') {
    _state.period = opts.period;
  }
  if (opts.scope) {
    setSelectedLeaderboardScope(opts.scope);
  }
  _clearSearchTimer();
  _state.modalSearch = '';
  _state.searchTracked = false;
  _state.confirmLeaveCode = '';
  _state.modalView =
    opts.view === 'manage' || opts.view === 'deep-link-join' ? opts.view : 'standings';
  _state.editingNickname = Boolean(opts.focusNickname && _state.modalView === 'standings');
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

  if (modal.classList.contains('hidden')) {
    const bodyEl = $id('fa-lb-modal-body');
    if (bodyEl) bodyEl.innerHTML = '';
  }
  modal.classList.remove('hidden');
  _renderFullModalContent(lang);

  let initialFocus = $id('fa-lb-modal-close') || modal.querySelector?.('.fa-lb-modal-panel');
  if (opts.focusNickname && _state.modalView === 'standings') {
    initialFocus = nickInput || initialFocus;
  } else if (_state.modalView === 'manage') {
    initialFocus = $id('fa-lb-create-name') || initialFocus;
  } else if (_state.modalView === 'deep-link-join') {
    initialFocus = $id('fa-lb-deeplink-nick') || initialFocus;
  }

  FootyDialog.open(modal, {
    triggerEl: opts.triggerEl || null,
    initialFocus,
    onClose: () => {
      const wasOpen = !modal.classList.contains('hidden');
      modal.classList.add('hidden');
      _state.editingNickname = false;
      _clearSearchTimer();
      if (wasOpen) {
        trackEvent('daily_leaderboard_modal_close', {
          surface: 'full_modal',
          value: _state.period,
          locale: _getLang(),
        });
      }
      _flushDeferredLobbyLoad();
    },
  });

  trackEvent('daily_leaderboard_modal_open', {
    entry_source: opts.entrySource || (opts.focusNickname ? 'edit_nickname' : 'direct'),
    surface: 'full_modal',
    value: _state.period,
    extraDetails: `scope: ${_scopeAnalyticsType()}`,
    locale: lang,
  });

  const key = _scopeKey(_state.scope, _state.period);
  if (_state.modalView === 'standings' && (!_isSnapshotFresh(key) || opts.refresh)) {
    _loadPeriod(_state.period, {
      lang,
      apiUrl: opts.apiUrl,
      fetchImpl: opts.fetchImpl,
      force: Boolean(opts.refresh),
      surface: 'full_modal',
    });
  }
  return modal;
}

function _flushDeferredLobbyLoad() {
  const pending = _state.deferredLobbyLoad;
  if (!pending) return null;
  _state.deferredLobbyLoad = null;
  const key = _scopeKey(_state.scope, _state.period);
  if (_isSnapshotFresh(key) && !pending.opts?.force) return null;
  return _loadPeriod(_state.period, pending.opts);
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
  _flushDeferredLobbyLoad();
}

function _readLeagueDeepLinkCode(opts = {}) {
  const search =
    typeof opts.search === 'string'
      ? opts.search
      : typeof window !== 'undefined' && window.location
        ? window.location.search || ''
        : '';
  if (!search) return '';
  try {
    const params = new URLSearchParams(search);
    const raw = params.get('league');
    return normalizePrivateLeagueCode(raw);
  } catch (_) {
    const match = search.match(/[?&]league=([^&]+)/i);
    return match ? normalizePrivateLeagueCode(decodeURIComponent(match[1])) : '';
  }
}

function _stripLeagueQueryParam() {
  try {
    if (typeof window === 'undefined' || !window.location || !window.history?.replaceState) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has('league')) return;
    url.searchParams.delete('league');
    window.history.replaceState({}, '', url.pathname + url.search + url.hash);
  } catch (_) {}
}

function _loadDeepLinkPreview(code, opts = {}) {
  if (!code || _state.pendingInviteCode !== code || _state.pendingInviteLoading) {
    return Promise.resolve(null);
  }
  const merged = _state.lobbyOpts || {};
  _state.pendingInviteLoading = true;
  _renderFullModalContent(_getLang());
  return fetchDailyLeaderboard({
    period: 'daily',
    leagueCode: code,
    apiUrl: opts.apiUrl !== undefined ? opts.apiUrl : merged.apiUrl,
    fetchImpl: opts.fetchImpl !== undefined ? opts.fetchImpl : merged.fetchImpl,
  })
    .then((res) => {
      if (_state.pendingInviteCode !== code) return res;
      _state.pendingInviteLoading = false;
      if (res?.status === 'success' && res.league) {
        _state.pendingInviteMeta = res.league;
        _state.pendingInviteError = null;
        _stripLeagueQueryParam();
      } else {
        const errRes = res || { status: 'error', code: 'network_error' };
        const reason = _classifyLeaderboardError(errRes);
        _state.pendingInviteError = errRes;
        if (_isTerminalDeepLinkPreviewError(errRes)) {
          _stripLeagueQueryParam();
        }
        trackEvent('private_league_error', {
          method: 'deep_link_preview',
          surface: 'full_modal',
          reason,
          locale: _getLang(),
        });
      }
      _renderFullModalContent(_getLang());
      return res;
    })
    .catch(() => {
      if (_state.pendingInviteCode !== code) return null;
      _state.pendingInviteLoading = false;
      const errRes = { status: 'error', code: 'network_error' };
      _state.pendingInviteError = errRes;
      trackEvent('private_league_error', {
        method: 'deep_link_preview',
        surface: 'full_modal',
        reason: 'network_error',
        locale: _getLang(),
      });
      _renderFullModalContent(_getLang());
      return errRes;
    });
}

export function initLobbyLeaderboard(opts = {}) {
  const lang = _getLang(opts.lang);
  _state.lastLang = lang;
  _state.lobbyOpts = { ...opts, lang };
  _state.scope = getSelectedLeaderboardScope();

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
          extraDetails: `scope: ${_scopeAnalyticsType()}`,
          locale: curLang,
        });
        _renderLobbyCard(curLang);
        const key = _scopeKey(_state.scope, nextPeriod);
        if (!_isSnapshotFresh(key)) {
          _loadPeriod(nextPeriod, { ...opts, surface: 'lobby_card' });
        }
      }
    };
    const lobbyTablist = section.querySelector?.('[role="tablist"]') || section;
    lobbyTablist.addEventListener?.('keydown', (e) => {
      _handleTablistKeydown(
        e,
        ['fa-lb-tab-daily', 'fa-lb-tab-weekly', 'fa-lb-tab-all-time', 'fa-lb-tab-h2h'],
        selectLobbyPeriod
      );
    });
    section.addEventListener('click', (e) => {
      const target = e.target?.closest
        ? e.target.closest('[data-lb-period],[data-lb-scope],[data-lb-action],[data-lb-h2h-toggle]')
        : null;
      if (!target) return;
      const curLang = _getLang();
      const toggleRival = target.getAttribute?.('data-lb-h2h-toggle');
      if (toggleRival && !target.getAttribute?.('data-lb-action')) {
        _state.expandedH2HRival = _state.expandedH2HRival === toggleRival ? '' : toggleRival;
        _renderLobbyCard(curLang);
        _focusH2HToggleButton(section, toggleRival);
        return;
      }
      const nextScope = target.getAttribute?.('data-lb-scope');
      if (nextScope) {
        _switchScope(nextScope, { ...opts, lang: curLang, surface: 'lobby_card' });
        return;
      }
      const nextPeriod = target.getAttribute?.('data-lb-period');
      if (
        nextPeriod === 'daily' ||
        nextPeriod === 'weekly' ||
        nextPeriod === 'all_time' ||
        nextPeriod === 'h2h'
      ) {
        selectLobbyPeriod(nextPeriod);
        return;
      }
      const action = target.getAttribute?.('data-lb-action');
      if (action === 'h2h-rematch') {
        const gid = target.getAttribute?.('data-lb-game') || 'top_transfers';
        const prefix = getLocalePrefix(curLang);
        const url = `${prefix}/games/${gid}.html?mode=open-challenge`;
        if (typeof window !== 'undefined' && window.location) {
          window.location.href = url;
        }
        return;
      }
      if (action === 'retry') {
        trackEvent('daily_leaderboard_retry', {
          surface: 'lobby_card',
          value: _state.period,
          extraDetails: `scope: ${_scopeAnalyticsType()}`,
          locale: _getLang(),
        });
        _loadPeriod(_state.period, { ...opts, force: true, surface: 'lobby_card' });
      } else if (action === 'open-modal') {
        openDailyLeaderboardModal({
          triggerEl: target,
          lang: curLang,
          entrySource: 'lobby_card',
          ...opts,
        });
      } else if (action === 'open-league-manage') {
        openDailyLeaderboardModal({
          triggerEl: target,
          view: 'manage',
          lang: curLang,
          entrySource: 'lobby_league_manage',
          ...opts,
        });
      } else if (action === 'remove-stale-league') {
        const code = target.getAttribute?.('data-lb-code') || _state.scope;
        _removeLocalLeague(code);
        _switchScope('global', { ...opts, lang: curLang, surface: 'lobby_card' });
      } else if (action === 'edit-nickname') {
        openDailyLeaderboardModal({
          triggerEl: target,
          focusNickname: true,
          lang: curLang,
          entrySource: 'lobby_edit_nickname',
          ...opts,
        });
      } else if (action) {
        _handleShareActionClick(action, target, { ...opts, shareSurface: 'lb_card' });
      }
    });
  }

  const deepLinkCode = _readLeagueDeepLinkCode(opts);
  if (deepLinkCode) {
    const joined = getJoinedPrivateLeagues();
    if (joined.some((l) => l.code === deepLinkCode)) {
      _stripLeagueQueryParam();
      setSelectedLeaderboardScope(deepLinkCode);
      _renderLobbyCard(lang);
      openDailyLeaderboardModal({
        ...opts,
        scope: deepLinkCode,
        lang,
        entrySource: opts.entrySource || 'private_league_deep_link',
      });
      return _loadPeriod(_state.period, { ...opts, scope: deepLinkCode, lang });
    }
    _state.pendingInviteCode = deepLinkCode;
    _state.pendingInviteMeta = null;
    _state.pendingInviteError = null;
    _state.pendingInviteLoading = false;
    _state.deferredLobbyLoad = {
      period: _state.period,
      opts: { ...opts, surface: 'lobby_card' },
    };
    _renderLobbyCard(lang);
    openDailyLeaderboardModal({
      ...opts,
      view: 'deep-link-join',
      lang,
      entrySource: opts.entrySource || 'private_league_deep_link',
    });
    return _loadDeepLinkPreview(deepLinkCode, opts);
  }

  _renderLobbyCard(lang);
  if (typeof opts.onReady === 'function') {
    opts.onReady();
  }
  return _loadPeriod(_state.period, { ...opts, surface: 'lobby_card' });
}

async function _submitPostGameLeaderboardOptIn(container, clean, opts, lang, ui) {
  const btn = ui?.btn || container.querySelector?.('button[type="submit"]');
  const fb = ui?.fb || container.querySelector?.('.fa-lb-nick-feedback');
  const input = ui?.input || container.querySelector?.('.fa-lb-nick-input');
  const feedbackId =
    ui?.feedbackId ||
    fb?.id ||
    (container.id ? `${container.id}-feedback` : 'fa-modal-lb-feedback');
  const origBtnText =
    ui?.origBtnText !== undefined
      ? ui.origBtnText
      : _t('lb_save_sync_btn', 'Save & Sync', 'Guardar y Sincronizar', null, lang);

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
    setFieldInvalid(input, feedbackId, false);
    trackEvent('daily_leaderboard_sync', {
      entry_source: 'post_game_modal',
      method: 'manual_submit',
      daily_completed: localEntries.length,
      locale: lang,
    });
    renderPostGameLeaderboardCard(container, {
      ...opts,
      submitNickname: undefined,
      _submitUi: undefined,
      isRestore: true,
    });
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
      fb.textContent = _formatErrorMessage(res, lang, 'submit_score');
      fb.classList.remove('hidden', 'is-ok');
      fb.classList.add('is-error');
    }
    setFieldInvalid(input, feedbackId, true);
  }
  return res;
}

export function renderPostGameLeaderboardCard(container, opts = {}) {
  if (!container) return;
  const lang = _getLang(opts.lang);

  if (typeof opts.submitNickname === 'string' && opts.submitNickname) {
    return _submitPostGameLeaderboardOptIn(
      container,
      opts.submitNickname,
      opts,
      lang,
      opts._submitUi
    );
  }

  const savedNick = getDailyLeaderboardNickname();

  if (savedNick) {
    const today = opts.utcDate || todayStr();
    const pendingPayload = {
      utcDate: today,
      nickname: savedNick,
      gameId: opts.gameId,
      score: opts.score,
      maxScore: opts.maxScore,
      won: opts.won,
    };
    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
    const runSync = () => {
      const onlineNow = typeof navigator === 'undefined' || navigator.onLine !== false;
      const seq = (container._faLbSyncSeq = (container._faLbSyncSeq || 0) + 1);
      if (!onlineNow && !opts.fetchImpl) {
        enqueuePendingDailyLeaderboardSync({ ...pendingPayload, reason: 'offline' });
        renderPostGameLeaderboardPendingView(container, savedNick, {
          state: 'offline',
          lang,
          onRetry: runSync,
        });
        return Promise.resolve({ status: 'error', code: 'offline', retryable: true });
      }
      renderPostGameLeaderboardPendingView(container, savedNick, {
        state: 'syncing',
        lang,
      });
      return syncOptedInDailyScores({
        apiUrl: opts.apiUrl,
        fetchImpl: opts.fetchImpl,
        lang,
        utcDate: today,
        gameId: opts.gameId,
        score: opts.score,
        maxScore: opts.maxScore,
        won: opts.won,
        entrySource: 'post_game_modal',
      })
        .then((res) => {
          if (container._faLbSyncSeq !== seq) return res;
          if (res?.status === 'success') {
            clearPendingDailyLeaderboardSync(today);
            renderPostGameLeaderboardSyncedView(container, savedNick, lang);
          } else if (res?.status === 'skipped' && !hasPendingDailyLeaderboardSync(today)) {
            renderPostGameLeaderboardSyncedView(container, savedNick, lang);
          } else {
            const stillOffline =
              typeof navigator !== 'undefined' && navigator.onLine === false && !opts.fetchImpl;
            enqueuePendingDailyLeaderboardSync({
              ...pendingPayload,
              reason: res?.code || (stillOffline ? 'offline' : 'sync_failed'),
            });
            renderPostGameLeaderboardPendingView(container, savedNick, {
              state: stillOffline ? 'offline' : 'failed',
              lang,
              onRetry: runSync,
            });
          }
          return res;
        })
        .catch(() => {
          if (container._faLbSyncSeq !== seq) return;
          const stillOffline =
            typeof navigator !== 'undefined' && navigator.onLine === false && !opts.fetchImpl;
          enqueuePendingDailyLeaderboardSync({
            ...pendingPayload,
            reason: stillOffline ? 'offline' : 'network_error',
          });
          renderPostGameLeaderboardPendingView(container, savedNick, {
            state: stillOffline ? 'offline' : 'failed',
            lang,
            onRetry: runSync,
          });
        });
    };

    if (opts.isRestore) {
      if (hasPendingDailyLeaderboardSync(today)) {
        renderPostGameLeaderboardPendingView(container, savedNick, {
          state: isOnline ? 'failed' : 'offline',
          lang,
          onRetry: runSync,
        });
      } else {
        renderPostGameLeaderboardSyncedView(container, savedNick, lang);
      }
    } else if (!isOnline && !opts.fetchImpl) {
      enqueuePendingDailyLeaderboardSync({ ...pendingPayload, reason: 'offline' });
      renderPostGameLeaderboardPendingView(container, savedNick, {
        state: 'offline',
        lang,
        onRetry: runSync,
      });
    } else {
      return runSync();
    }
    return;
  }

  const { form, input, btn, fb, feedbackId } = renderPostGameLeaderboardFormView(container, lang);

  input?.addEventListener('input', () => {
    setFieldInvalid(input, feedbackId, false);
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
      setFieldInvalid(input, feedbackId, true);
      input?.focus?.();
      return;
    }

    setFieldInvalid(input, feedbackId, false);
    const origBtnText = btn?.textContent || '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = _t('lb_saving', 'Syncing...', 'Sincronizando...', null, lang);
    }
    if (fb) fb.classList.add('hidden');

    await _submitPostGameLeaderboardOptIn(container, clean, opts, lang, {
      btn,
      fb,
      input,
      feedbackId,
      origBtnText,
    });
  });
}

export function _resetDailyLeaderboardStateForTest() {
  _clearSearchTimer();
  _clearInviteFeedbackTimer();
  _state.period = 'daily';
  _state.scope = 'global';
  _state.snapshots = {};
  _state.fetchedAt = {};
  _state.inflight = {};
  _state.loading = {};
  _state.errors = {};
  _state.lobbyBound = false;
  _state.modalSearch = '';
  _state.modalView = 'standings';
  _state.pendingInviteCode = '';
  _state.pendingInviteMeta = null;
  _state.pendingInviteError = null;
  _state.pendingInviteLoading = false;
  _state.deferredLobbyLoad = null;
  _state.confirmLeaveCode = '';
  _state.inviteFeedback = '';
  _state.inviteFeedbackError = false;
  _state.lastLang = null;
  _state.lobbyOpts = null;
  _state.searchTracked = false;
  _state.editingNickname = false;
  _state.expandedH2HRival = '';
  _state.pendingSyncReplayPromise = null;
}
