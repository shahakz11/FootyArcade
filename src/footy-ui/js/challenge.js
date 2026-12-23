// Stateless URL challenge links, arrival banner, head-to-head comparison, and display-name storage
import {
  $id,
  $el,
  FEEDBACK_WEBHOOK_URL,
  isSpanishLocale,
  _tKey,
  escapeStatsHtml,
  faIconSvg,
  formatSolveTime,
  ICON_EMOJI_EVENTS,
  ICON_CLOSE,
  ICON_WARNING,
  ICON_LINK,
  ICON_CHAT,
  ICON_ROTATE_RIGHT,
  ICON_LEADERBOARD,
  isPendingLeagueLoad,
} from './core.js';
import { runtimeState } from './state.js';
import { GAMES_REGISTRY, getGameDisplayName } from './registry.js';
import { FootyDialog } from './accessibility.js';
import { toast } from './notifications.js';
import {
  getActiveGameMetadata,
  readRawChallengeParam,
  readRawOpenChallengeParam,
  trackEvent,
} from './analytics.js';

export const CHALLENGE_SCHEMA_VERSION = 1;
export const CHALLENGE_NAME_STORAGE_KEY = 'fa_challenge_name';
const CHALLENGE_SESSION_PREFIX = 'fa_challenge_';
const MAX_CHALLENGE_NAME_LEN = 16;
const MAX_ENCODED_LEN = 200;
const MAX_REASONABLE_SCORE = 100;
const MAX_REASONABLE_LIVES = 20;
const MAX_REASONABLE_RARITY = 10000;
const MAX_REASONABLE_TIME_SEC = 86400;
const B64URL_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const OUTCOME_TO_CODE = { win: 'w', partial: 'p', loss: 'l' };
const CODE_TO_OUTCOME = { w: 'win', p: 'partial', l: 'loss' };

export function getChallengeModeMeta(gameId) {
  const entry = gameId ? GAMES_REGISTRY.find((g) => g.id === gameId) : null;
  const initialLives =
    entry && Number.isInteger(entry.initialLives) && entry.initialLives >= 0
      ? entry.initialLives
      : null;
  const lowerIsBetter = Boolean(entry?.lowerIsBetter);
  return {
    gameId: entry?.id || String(gameId || ''),
    initialLives,
    hasLives: initialLives === null ? true : initialLives > 0,
    lowerIsBetter,
  };
}

export function formatChallengeStats({ gameId, score, maxScore, lives, outcome, lang } = {}) {
  const isEs = lang ? lang === 'es' : isSpanishLocale();
  const resolvedLang = isEs ? 'es' : 'en';
  const mode = getChallengeModeMeta(gameId);
  const showLives = mode.hasLives;
  const isLowerLoss = mode.lowerIsBetter && (outcome === 'loss' || outcome === 'l');
  const scoreRatio = `${score}/${maxScore}`;

  let scoreText;
  if (isLowerLoss) {
    scoreText = _tKey('outcome_missed', isEs ? 'Fallado' : 'Missed', {}, resolvedLang);
  } else if (mode.lowerIsBetter) {
    scoreText = _tKey(
      'ch_clues',
      isEs ? `${scoreRatio} pistas` : `${scoreRatio} clues`,
      { score, maxScore },
      resolvedLang
    );
  } else {
    scoreText = scoreRatio;
  }

  const livesText = showLives ? `❤️ ${lives}` : '';
  const bannerTarget = showLives && !isLowerLoss ? `${scoreText} (${lives} ❤️)` : scoreText;

  return {
    scoreText,
    livesText,
    bannerTarget,
    showLives,
    isLowerIsBetter: mode.lowerIsBetter,
    isLowerLoss,
  };
}

function utf8ToBytes(str) {
  const bytes = [];
  encodeURIComponent(str).replace(/%([0-9A-F]{2})|./g, (m, h) =>
    bytes.push(h ? parseInt(h, 16) : m.charCodeAt(0))
  );
  return bytes;
}

const bytesToUtf8 = (bytes) =>
  decodeURIComponent(bytes.map((b) => '%' + b.toString(16).padStart(2, '0')).join(''));

function toBase64Url(str) {
  const bytes = utf8ToBytes(str);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const t = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
    out += B64URL_CHARS[(t >> 18) & 63] + B64URL_CHARS[(t >> 12) & 63];
    if (i + 1 < bytes.length) out += B64URL_CHARS[(t >> 6) & 63];
    if (i + 2 < bytes.length) out += B64URL_CHARS[t & 63];
  }
  return out;
}

function fromBase64Url(b64) {
  if (typeof b64 !== 'string' || !b64 || b64.length > MAX_ENCODED_LEN) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(b64) || b64.length % 4 === 1) return null;
  const bytes = [];
  for (let i = 0; i < b64.length; i += 4) {
    const c = [0, 1, 2, 3].map((k) => (b64[i + k] ? B64URL_CHARS.indexOf(b64[i + k]) : -1));
    bytes.push((c[0] << 2) | (c[1] >> 4));
    if (c[2] >= 0) bytes.push(((c[1] & 15) << 4) | (c[2] >> 2));
    if (c[3] >= 0) bytes.push(((c[2] & 3) << 6) | c[3]);
  }
  try {
    return bytesToUtf8(bytes);
  } catch (_) {
    return null;
  }
}

export function sanitizeChallengeName(raw) {
  if (raw == null) return '';
  return (
    String(raw)
      .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
      .replace(/<[^>]*>/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/[<>"'`\u0000-\u001F\u007F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_CHALLENGE_NAME_LEN)
      .trim()
  );
}

export function getChallengeName() {
  try {
    return sanitizeChallengeName(localStorage.getItem(CHALLENGE_NAME_STORAGE_KEY) || '');
  } catch (_) {
    return '';
  }
}

export function setChallengeName(raw) {
  const clean = sanitizeChallengeName(raw);
  try {
    if (clean) localStorage.setItem(CHALLENGE_NAME_STORAGE_KEY, clean);
    else localStorage.removeItem(CHALLENGE_NAME_STORAGE_KEY);
  } catch (_) {}
  return clean;
}

const isValidStats = (s, m, l) =>
  Number.isInteger(m) &&
  m >= 1 &&
  m <= MAX_REASONABLE_SCORE &&
  Number.isInteger(s) &&
  s >= 0 &&
  s <= m &&
  Number.isInteger(l) &&
  l >= 0 &&
  l <= MAX_REASONABLE_LIVES;

const isValidRarity = (r) => Number.isInteger(r) && r >= 0 && r <= MAX_REASONABLE_RARITY;
const isValidTimeSec = (t) => Number.isInteger(t) && t >= 1 && t <= MAX_REASONABLE_TIME_SEC;

export function encodeChallengePayload(payload) {
  if (!payload || typeof payload !== 'object') return '';
  const maxScore = Number(payload.maxScore);
  const score = Number(payload.score);
  const lives = payload.lives != null ? Number(payload.lives) : 0;
  if (!isValidStats(score, maxScore, lives)) return '';
  const rawOutcome =
    payload.outcome || (payload.won ? 'win' : payload.isPartial ? 'partial' : 'loss');
  const o = OUTCOME_TO_CODE[rawOutcome] || (CODE_TO_OUTCOME[rawOutcome] ? rawOutcome : 'l');
  const compact = { v: CHALLENGE_SCHEMA_VERSION, s: score, m: maxScore, l: lives, o };
  const name = sanitizeChallengeName(payload.name);
  if (name) compact.n = name;
  if (payload.rarityScore != null && payload.rarityScore !== '') {
    const r = Number(payload.rarityScore);
    if (isValidRarity(r)) compact.r = r;
  }
  const rawTime = payload.solveTimeSec ?? payload.t;
  if (rawTime != null && rawTime !== '') {
    const t = Math.round(Number(rawTime));
    if (isValidTimeSec(t)) compact.t = t;
  }
  try {
    return toBase64Url(JSON.stringify(compact));
  } catch (_) {
    return '';
  }
}

export function decodeChallengePayload(encoded) {
  const jsonStr = fromBase64Url(encoded);
  if (!jsonStr) return null;
  let parsed;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (_) {
    return null;
  }
  const outcome =
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    parsed.v === CHALLENGE_SCHEMA_VERSION &&
    isValidStats(parsed.s, parsed.m, parsed.l) &&
    (parsed.n === undefined || typeof parsed.n === 'string') &&
    (parsed.r === undefined || isValidRarity(parsed.r)) &&
    (parsed.t === undefined || isValidTimeSec(parsed.t)) &&
    typeof parsed.o === 'string'
      ? CODE_TO_OUTCOME[parsed.o]
      : null;
  if (!outcome) return null;

  const decoded = {
    version: CHALLENGE_SCHEMA_VERSION,
    score: parsed.s,
    maxScore: parsed.m,
    lives: parsed.l,
    outcome,
    name: parsed.n ? sanitizeChallengeName(parsed.n) : '',
  };
  if (parsed.r !== undefined) decoded.rarityScore = parsed.r;
  if (parsed.t !== undefined) decoded.solveTimeSec = parsed.t;
  return decoded;
}

export function compareChallengeResults(playerResult, challenge) {
  if (!playerResult || !challenge) return null;
  const pScore = Number(playerResult.score);
  const cScore = Number(challenge.score);
  const pLives = playerResult.lives != null ? Number(playerResult.lives) : 0;
  const cLives = Number(challenge.lives) || 0;
  const pMax = playerResult.maxScore != null ? Number(playerResult.maxScore) : challenge.maxScore;
  if (
    !Number.isFinite(pScore) ||
    !Number.isFinite(cScore) ||
    !Number.isFinite(pLives) ||
    (pMax > 0 && challenge.maxScore > 0 && pMax !== challenge.maxScore)
  ) {
    return null;
  }
  const gameId = String(playerResult.gameId || challenge.gameId || '');
  const mode = getChallengeModeMeta(gameId);
  const resolveOutcome = (r) =>
    r.outcome === 'win' || r.outcome === 'w'
      ? 'win'
      : r.outcome === 'partial' || r.outcome === 'p'
        ? 'partial'
        : r.outcome === 'loss' || r.outcome === 'l'
          ? 'loss'
          : typeof r.won === 'boolean'
            ? r.won
              ? 'win'
              : 'loss'
            : '';
  const playerOutcome = resolveOutcome(playerResult);
  const challengerOutcome = resolveOutcome(challenge);
  let diff = pScore - cScore || pLives - cLives;
  if (mode.lowerIsBetter) {
    const rank = (o) => (o === 'win' ? 1 : o === 'loss' ? 0 : null);
    const pWin = rank(playerOutcome);
    const cWin = rank(challengerOutcome);
    diff = (pWin !== null && cWin !== null ? pWin - cWin : 0) || cScore - pScore || pLives - cLives;
  }
  const pRarity =
    playerResult.rarityScore != null && Number.isFinite(Number(playerResult.rarityScore))
      ? Number(playerResult.rarityScore)
      : null;
  const cRarity =
    challenge.rarityScore != null && Number.isFinite(Number(challenge.rarityScore))
      ? Number(challenge.rarityScore)
      : null;
  const pTime =
    playerResult.solveTimeSec != null &&
    Number.isFinite(Number(playerResult.solveTimeSec)) &&
    Number(playerResult.solveTimeSec) > 0
      ? Math.round(Number(playerResult.solveTimeSec))
      : null;
  const cTime =
    challenge.solveTimeSec != null &&
    Number.isFinite(Number(challenge.solveTimeSec)) &&
    Number(challenge.solveTimeSec) > 0
      ? Math.round(Number(challenge.solveTimeSec))
      : null;
  let tieBreaker = null;
  if (diff === 0 && pRarity !== null && cRarity !== null && pRarity !== cRarity) {
    diff = cRarity - pRarity;
    tieBreaker = 'rarity';
  }
  if (diff === 0 && pTime !== null && cTime !== null && pTime !== cTime) {
    diff = cTime - pTime;
    tieBreaker = 'time';
  }
  const verdict = diff > 0 ? 'win' : diff < 0 ? 'loss' : 'tie';

  const res = {
    verdict,
    gameId,
    playerScore: pScore,
    playerLives: pLives,
    playerOutcome,
    challengerScore: cScore,
    challengerLives: cLives,
    challengerOutcome,
    maxScore: challenge.maxScore,
    challengerName: challenge.name || '',
  };
  if (pRarity !== null) res.playerRarity = pRarity;
  if (cRarity !== null) res.challengerRarity = cRarity;
  if (pTime !== null) res.playerTimeSec = pTime;
  if (cTime !== null) res.challengerTimeSec = cTime;
  if (tieBreaker) res.tieBreaker = tieBreaker;
  return res;
}

const normSlug = (s) => (typeof s === 'string' ? s.trim().toLowerCase() : '');
const matchesScope = (r, gId, pNum, slug) =>
  Boolean(
    r &&
    (!r.gameId || r.gameId === gId) &&
    (!pNum || !r.puzzleNum || r.puzzleNum === pNum) &&
    normSlug(r.leagueSlug) === slug
  );

function getChallengeSessionKey(gameId, puzzleNum, leagueSlug = '') {
  if (!gameId || gameId === 'lobby') return '';
  const slug = normSlug(leagueSlug);
  return `${CHALLENGE_SESSION_PREFIX}${gameId}${slug ? `_league_${slug}` : ''}_${puzzleNum || 0}`;
}

function readSessionChallenge(key) {
  if (!key) return null;
  try {
    const raw = sessionStorage.getItem(key);
    const data = raw && JSON.parse(raw);
    const validated =
      data && typeof data === 'object'
        ? decodeChallengePayload(encodeChallengePayload(data))
        : null;
    return (
      validated &&
      Object.assign(validated, {
        gameId: data.gameId || '',
        puzzleNum: Number(data.puzzleNum) || 0,
        leagueSlug: normSlug(data.leagueSlug),
        dismissed: Boolean(data.dismissed),
      })
    );
  } catch (_) {
    return null;
  }
}

function writeSessionChallenge(key, record) {
  if (!key || !record) return;
  try {
    sessionStorage.setItem(key, JSON.stringify(record));
  } catch (_) {}
}

export function getActiveChallenge(gameId, puzzleNum, leagueSlug) {
  const meta = getActiveGameMetadata();
  const gId = gameId || meta.gameId;
  const pNum = puzzleNum != null ? Number(puzzleNum) : meta.puzzleNum;
  const slug = normSlug(leagueSlug !== undefined ? leagueSlug : meta.leagueSlug);
  if (matchesScope(runtimeState.activeChallenge, gId, pNum, slug)) {
    return runtimeState.activeChallenge;
  }
  const stored = readSessionChallenge(getChallengeSessionKey(gId, pNum, slug));
  if (matchesScope(stored, gId, pNum, slug)) {
    runtimeState.activeChallenge = stored;
    return stored;
  }
  return null;
}

export function syncChallengePuzzleNum(puzzleNum, gameId, leagueSlug) {
  const c = getActiveChallenge(gameId, puzzleNum, leagueSlug);
  if (c) renderChallengeBanner(c);
  return c;
}

export function dismissChallengeBanner() {
  const b = $id('fa-challenge-banner');
  if (b) b.remove ? b.remove() : b.classList?.add('hidden');
  const active = runtimeState.activeChallenge;
  if (!active) return;
  const meta = getActiveGameMetadata();
  const slug = normSlug(meta.leagueSlug);
  const mGid = meta.gameId && meta.gameId !== 'lobby' ? meta.gameId : active.gameId;
  if (!matchesScope(active, mGid, meta.puzzleNum, slug)) return;
  const was = active.dismissed;
  active.dismissed = true;
  active.leagueSlug = slug;
  writeSessionChallenge(getChallengeSessionKey(active.gameId, active.puzzleNum, slug), active);
  if (!was) {
    trackEvent('challenge_banner_dismissed', {
      gameId: active.gameId,
      puzzleNum: active.puzzleNum,
    });
  }
}

function resolveChallengeBannerMount() {
  if (typeof document === 'undefined') return null;
  const livesBar = $id('fa-lives-bar');
  const lp = livesBar?.parentNode;
  const mainEl = lp?.insertBefore ? null : document.querySelector?.('main');
  const anchorParent = lp?.insertBefore ? lp : mainEl?.insertBefore ? mainEl : null;
  if (!anchorParent) return null;
  const firstSec = mainEl?.querySelector?.('section');
  const anchorBefore =
    anchorParent === lp
      ? livesBar
      : firstSec?.parentNode === mainEl
        ? firstSec.nextSibling
        : mainEl.firstChild;
  return { anchorParent, anchorBefore };
}

export function renderInvalidChallengeBanner() {
  const mount = resolveChallengeBannerMount();
  if (!mount) return null;

  const isEs = isSpanishLocale();
  const lang = isEs ? 'es' : 'en';
  const bannerLabel = _tKey(
    'ch_inv_aria',
    isEs ? 'Enlace de reto no válido' : 'Invalid challenge link',
    {},
    lang
  );
  const dismissLabel = _tKey(
    'challenge_dismiss_aria',
    isEs ? 'Ocultar reto' : 'Dismiss challenge',
    {},
    lang
  );
  const msgText = _tKey(
    'ch_inv_msg',
    isEs
      ? 'Este enlace de reto no es válido o caducó — ¡juega el reto de hoy en solitario!'
      : 'This challenge link is invalid or expired — play today’s puzzle solo!',
    {},
    lang
  );

  let banner = $id('fa-challenge-banner');
  if (!banner) {
    banner = $el('div');
    banner.id = 'fa-challenge-banner';
    mount.anchorParent.insertBefore(banner, mount.anchorBefore || null);
  }
  banner.classList?.remove('hidden');
  banner.classList?.add('fa-challenge-banner--invalid');
  banner.setAttribute?.('role', 'status');
  banner.setAttribute?.('aria-live', 'polite');
  banner.setAttribute?.('aria-label', bannerLabel);
  banner.innerHTML =
    `<div class="fa-challenge-banner-body">` +
    `${faIconSvg(ICON_WARNING, 18, 'fa-challenge-banner-icon shrink-0')}` +
    `<span class="fa-challenge-banner-text">${escapeStatsHtml(msgText)}</span>` +
    `</div>` +
    `<button id="fa-challenge-dismiss-btn" type="button" class="fa-challenge-dismiss-btn" aria-label="${escapeStatsHtml(dismissLabel)}">` +
    `${faIconSvg(ICON_CLOSE, 18)}` +
    `</button>`;

  const dismissBtn =
    $id('fa-challenge-dismiss-btn') || banner.querySelector?.('#fa-challenge-dismiss-btn');
  if (dismissBtn) dismissBtn.onclick = dismissChallengeBanner;
  return banner;
}

export function renderChallengeBanner(challenge) {
  if (!challenge || challenge.dismissed) return null;
  const mount = resolveChallengeBannerMount();
  if (!mount) return null;

  const isEs = isSpanishLocale();
  const lang = isEs ? 'es' : 'en';
  const { score, maxScore, lives, name, outcome } = challenge;
  const gameId = challenge.gameId || getActiveGameMetadata().gameId || '';
  const safeName = name ? escapeStatsHtml(name) : '';
  const formatted = formatChallengeStats({ gameId, score, maxScore, lives, outcome, lang });
  const bannerLabel = _tKey(
    'challenge_banner_aria',
    isEs ? 'Reto de un amigo' : 'Friend challenge',
    {},
    lang
  );
  const dismissLabel = _tKey(
    'challenge_dismiss_aria',
    isEs ? 'Ocultar reto' : 'Dismiss challenge',
    {},
    lang
  );
  const targetClause = formatted.isLowerLoss
    ? _tKey(
        'ch_miss_cta',
        isEs ? 'Fallado — resuelve para ganar' : 'Missed — solve to win',
        {},
        lang
      )
    : _tKey(
        'ch_beat',
        isEs ? `Supera ${formatted.bannerTarget}` : `Beat ${formatted.bannerTarget}`,
        { stats: formatted.bannerTarget },
        lang
      );
  const msgText = safeName
    ? _tKey(
        'challenge_banner_named',
        isEs
          ? `${safeName} te retó · ${targetClause}`
          : `${safeName} challenged you · ${targetClause}`,
        { name: safeName, stats: targetClause, score, maxScore, lives },
        lang
      )
    : _tKey(
        'challenge_banner_anon',
        isEs ? `Reto de amigo · ${targetClause}` : `Friend Challenge · ${targetClause}`,
        { stats: targetClause, score, maxScore, lives },
        lang
      );

  let banner = $id('fa-challenge-banner');
  if (!banner) {
    banner = $el('div');
    banner.id = 'fa-challenge-banner';
    mount.anchorParent.insertBefore(banner, mount.anchorBefore || null);
  }
  banner.classList?.remove('hidden');
  banner.classList?.remove('fa-challenge-banner--invalid');
  banner.setAttribute?.('role', 'region');
  banner.removeAttribute?.('aria-live');
  banner.setAttribute?.('aria-label', bannerLabel);
  banner.innerHTML =
    `<div class="fa-challenge-banner-body">` +
    `${faIconSvg(ICON_EMOJI_EVENTS, 18, 'fa-challenge-banner-icon shrink-0')}` +
    `<span class="fa-challenge-banner-text">${msgText}</span>` +
    `</div>` +
    `<button id="fa-challenge-dismiss-btn" type="button" class="fa-challenge-dismiss-btn" aria-label="${escapeStatsHtml(dismissLabel)}">` +
    `${faIconSvg(ICON_CLOSE, 18)}` +
    `</button>`;

  const dismissBtn =
    $id('fa-challenge-dismiss-btn') || banner.querySelector?.('#fa-challenge-dismiss-btn');
  if (dismissBtn) dismissBtn.onclick = dismissChallengeBanner;
  return banner;
}

export function initChallenge() {
  if (typeof window === 'undefined' || !window.location) return null;
  const meta = getActiveGameMetadata();
  if (
    !meta.gameId ||
    meta.gameId === 'lobby' ||
    !GAMES_REGISTRY.some((g) => g.id === meta.gameId) ||
    isPendingLeagueLoad(meta.gameId)
  ) {
    runtimeState.activeChallenge = null;
    return null;
  }

  const leagueSlug = normSlug(meta.leagueSlug);
  const key = getChallengeSessionKey(meta.gameId, meta.puzzleNum, leagueSlug);
  const rawParam = readRawChallengeParam();

  if (rawParam !== null) {
    const decoded = decodeChallengePayload(rawParam);
    if (!decoded) {
      runtimeState.activeChallenge = null;
      renderInvalidChallengeBanner();
      trackEvent('challenge_link_invalid', {
        gameId: meta.gameId,
        puzzleNum: meta.puzzleNum,
      });
      return null;
    }
    const existing = readSessionChallenge(key);
    const isSameAsStored =
      existing &&
      normSlug(existing.leagueSlug) === leagueSlug &&
      'score,maxScore,lives,outcome,name,rarityScore,solveTimeSec'
        .split(',')
        .every((f) => existing[f] === decoded[f]);
    const record = Object.assign(decoded, {
      gameId: meta.gameId,
      puzzleNum: meta.puzzleNum,
      leagueSlug,
      dismissed: isSameAsStored ? existing.dismissed : false,
    });
    runtimeState.activeChallenge = record;
    writeSessionChallenge(key, record);
    renderChallengeBanner(record);
    if (!isSameAsStored) {
      const r = decoded.rarityScore;
      const hasR = Number.isFinite(r);
      trackEvent('challenge_link_opened', {
        gameId: meta.gameId,
        puzzleNum: meta.puzzleNum,
        ...(hasR && { challenger_rarity: r }),
        extraDetails: `challenger_score: ${decoded.score}/${decoded.maxScore} | challenger_lives: ${decoded.lives} | challenger_outcome: ${decoded.outcome}${hasR ? ` | challenger_rarity: ${r}` : ''}`,
      });
    }
    return record;
  }

  runtimeState.activeChallenge = null;
  return syncChallengePuzzleNum(meta.puzzleNum, meta.gameId, leagueSlug);
}

// ──────────────────────────────────────────────────────────────────────────
// Open Challenge — Multi-Player Shareable Link & Live Ranking Dashboard
// ──────────────────────────────────────────────────────────────────────────
const OPEN_CHALLENGE_PARTICIPANT_KEY = 'fa_oc_participant_id';
const OPEN_CHALLENGE_CACHE_KEY = 'fa_open_challenges_v1';
const OPEN_CHALLENGE_JOINED_PREFIX = 'fa_oc_joined_';
const OPEN_CHALLENGE_SCOPE_PREFIX = 'fa_oc_scope_';

function _getOpenChallengeApiUrl() {
  if (
    typeof window !== 'undefined' &&
    typeof window.__FA_OPEN_CHALLENGE_API_URL === 'string' &&
    window.__FA_OPEN_CHALLENGE_API_URL.trim()
  ) {
    return window.__FA_OPEN_CHALLENGE_API_URL.trim();
  }
  return FEEDBACK_WEBHOOK_URL;
}

export function normalizeOpenChallengeId(raw) {
  if (raw == null) return '';
  const cleaned = String(raw).trim().toLowerCase();
  return /^[a-z0-9_-]{6,24}$/.test(cleaned) ? cleaned : '';
}

export function getOpenChallengeParticipantId() {
  try {
    const existing = localStorage.getItem(OPEN_CHALLENGE_PARTICIPANT_KEY);
    if (existing && /^[a-zA-Z0-9_-]{6,64}$/.test(existing)) return existing;
  } catch (_) {}
  const generated =
    'p_' +
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 10) + Date.now().toString(36));
  try {
    localStorage.setItem(OPEN_CHALLENGE_PARTICIPANT_KEY, generated);
  } catch (_) {}
  return generated;
}

function _readOpenChallengeCache() {
  try {
    const raw = localStorage.getItem(OPEN_CHALLENGE_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

function _writeOpenChallengeCache(challenge) {
  if (!challenge || !challenge.id) return;
  try {
    const cache = _readOpenChallengeCache();
    cache[challenge.id] = challenge;
    const keys = Object.keys(cache);
    if (keys.length > 25) {
      keys
        .sort((a, b) =>
          String(cache[a]?.createdAt || '').localeCompare(String(cache[b]?.createdAt || ''))
        )
        .slice(0, keys.length - 25)
        .forEach((k) => delete cache[k]);
    }
    localStorage.setItem(OPEN_CHALLENGE_CACHE_KEY, JSON.stringify(cache));
  } catch (_) {}
}

function _readJoinedOpenChallenge(challengeId) {
  if (!challengeId) return null;
  try {
    const raw = localStorage.getItem(OPEN_CHALLENGE_JOINED_PREFIX + challengeId);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (_) {
    return null;
  }
}

function _writeJoinedOpenChallenge(challengeId, data) {
  if (!challengeId || !data) return;
  try {
    localStorage.setItem(OPEN_CHALLENGE_JOINED_PREFIX + challengeId, JSON.stringify(data));
  } catch (_) {}
}

function _getOpenChallengeScopeKey(gameId, puzzleNum, leagueSlug = '') {
  if (!gameId || gameId === 'lobby') return '';
  const slug = normSlug(leagueSlug);
  return `${OPEN_CHALLENGE_SCOPE_PREFIX}${gameId}${slug ? `_league_${slug}` : ''}_${puzzleNum || 0}`;
}

function _setScopeOpenChallengeId(gameId, puzzleNum, leagueSlug, challengeId) {
  const key = _getOpenChallengeScopeKey(gameId, puzzleNum, leagueSlug);
  if (!key || !challengeId) return;
  try {
    sessionStorage.setItem(key, challengeId);
  } catch (_) {}
}

function _getScopeOpenChallengeId(gameId, puzzleNum, leagueSlug) {
  const key = _getOpenChallengeScopeKey(gameId, puzzleNum, leagueSlug);
  if (!key) return '';
  try {
    return normalizeOpenChallengeId(sessionStorage.getItem(key) || '');
  } catch (_) {
    return '';
  }
}

export function buildOpenChallengeUrl(challengeId, opts = {}) {
  const id = normalizeOpenChallengeId(challengeId);
  if (!id) return '';
  const meta = getActiveGameMetadata();
  const gameId = opts.gameId || meta.gameId || '';
  const puzzleNum = opts.puzzleNum != null ? Number(opts.puzzleNum) : meta.puzzleNum;
  const leagueSlug = normSlug(opts.leagueSlug !== undefined ? opts.leagueSlug : meta.leagueSlug);
  const loc = typeof window !== 'undefined' ? window.location : null;
  const isLocalHost = Boolean(loc && /^(?:localhost|127\.0\.0\.1)$/i.test(loc.hostname || ''));
  const origin = isLocalHost && loc.origin ? loc.origin : 'https://playmaker.best';
  const langPrefix =
    opts.lang === 'es' ||
    (opts.lang !== 'en' && (isSpanishLocale() || (loc?.pathname || '').startsWith('/es/')))
      ? '/es/'
      : '/';

  let target;
  if (isLocalHost && loc?.pathname && loc.pathname.includes('/games/')) {
    target = new URL(loc.pathname, origin);
    const localParams = loc.search ? new URLSearchParams(loc.search) : null;
    const resolvedLeague = leagueSlug || normSlug(localParams?.get('league') || '');
    const rawLocalP = localParams?.get('p');
    const localP = rawLocalP && /^\d+$/.test(rawLocalP) ? Number(rawLocalP) : 0;
    const resolvedP = Number.isInteger(puzzleNum) && puzzleNum > 0 ? puzzleNum : localP;
    if (resolvedLeague) target.searchParams.set('league', resolvedLeague);
    if (
      resolvedP > 0 &&
      (resolvedLeague ||
        localP > 0 ||
        (opts.puzzleNum != null && !/_p\d+\.html$/i.test(loc.pathname)))
    ) {
      target.searchParams.set('p', String(resolvedP));
    }
  } else if (gameId && leagueSlug) {
    target = new URL(`${langPrefix}games/${gameId}.html`, origin);
    target.searchParams.set('league', leagueSlug);
    if (puzzleNum > 0) target.searchParams.set('p', String(puzzleNum));
  } else if (gameId && Number.isInteger(puzzleNum) && puzzleNum > 0) {
    target = new URL(`${langPrefix}games/${gameId}_p${puzzleNum}.html`, origin);
  } else if (gameId) {
    target = new URL(`${langPrefix}games/${gameId}.html`, origin);
  } else {
    target = new URL(loc?.href || `${origin}/`);
  }
  target.searchParams.delete('c');
  target.searchParams.set('oc', id);
  target.hash = '';
  return target.toString();
}

function _ocOutcomeRank(entry) {
  const o = String(entry?.outcome || '').toLowerCase();
  if (o === 'win' || o === 'w') return 2;
  if (o === 'partial' || o === 'p') return 1;
  if (o === 'loss' || o === 'l') return 0;
  return entry?.won ? 2 : 0;
}

function _ocMetricTuple(entry, lowerIsBetter) {
  const outcomeRank = _ocOutcomeRank(entry);
  const score = Number.isFinite(Number(entry?.score)) ? Number(entry.score) : 0;
  const lives = Number.isFinite(Number(entry?.lives)) ? Number(entry.lives) : 0;
  const rarity =
    entry?.rarityScore != null && Number.isFinite(Number(entry.rarityScore))
      ? Number(entry.rarityScore)
      : null;
  const timeSec =
    entry?.solveTimeSec != null &&
    Number.isFinite(Number(entry.solveTimeSec)) &&
    Number(entry.solveTimeSec) > 0
      ? Math.round(Number(entry.solveTimeSec))
      : null;
  return { outcomeRank, score, lives, rarity, timeSec, lowerIsBetter };
}

function _compareOpenChallengeTuples(a, b) {
  if (a.lowerIsBetter) {
    if (a.outcomeRank !== b.outcomeRank) return b.outcomeRank - a.outcomeRank;
    if (a.score !== b.score) return a.score - b.score;
  } else {
    if (a.score !== b.score) return b.score - a.score;
    if (a.outcomeRank !== b.outcomeRank) return b.outcomeRank - a.outcomeRank;
  }
  if (a.lives !== b.lives) return b.lives - a.lives;
  if (a.rarity !== null && b.rarity !== null && a.rarity !== b.rarity) {
    return a.rarity - b.rarity;
  }
  if (a.timeSec !== null && b.timeSec !== null && a.timeSec !== b.timeSec) {
    return a.timeSec - b.timeSec;
  }
  return 0;
}

export function rankOpenChallengeEntries(entries, gameId = '') {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const mode = getChallengeModeMeta(gameId);
  const enriched = entries.map((entry, idx) => ({
    entry,
    idx,
    tuple: _ocMetricTuple(entry, mode.lowerIsBetter),
    ts: entry?.submittedAt ? Date.parse(entry.submittedAt) || 0 : 0,
  }));

  enriched.sort((a, b) => {
    const cmp = _compareOpenChallengeTuples(a.tuple, b.tuple);
    if (cmp !== 0) return cmp;
    if (a.ts !== b.ts) return a.ts - b.ts;
    return a.idx - b.idx;
  });

  let currentRank = 1;
  return enriched.map((item, i) => {
    if (i > 0) {
      const prev = enriched[i - 1];
      if (_compareOpenChallengeTuples(prev.tuple, item.tuple) !== 0) {
        currentRank = i + 1;
      }
    }
    return Object.assign({}, item.entry, { rank: currentRank });
  });
}

function _generateLocalOpenChallengeId() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let suffix = '';
  for (let i = 0; i < 8; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return 'oc_' + suffix;
}

function _normalizeEntryPayload(raw, playerName, participantId) {
  if (!raw || typeof raw !== 'object') return null;
  const maxScore = Number(raw.maxScore ?? 10);
  const score = Number(raw.score);
  const lives = raw.lives != null ? Number(raw.lives) : 0;
  if (!isValidStats(score, maxScore, lives)) return null;
  const outcome = raw.outcome || (raw.won ? 'win' : raw.isPartial ? 'partial' : 'loss');
  const entry = {
    participantId,
    playerName,
    score,
    maxScore,
    lives,
    outcome,
    submittedAt: new Date().toISOString(),
  };
  if (raw.attempts != null && Number.isFinite(Number(raw.attempts))) {
    entry.attempts = Math.max(0, Math.round(Number(raw.attempts)));
  }
  if (
    raw.solveTimeSec != null &&
    Number.isFinite(Number(raw.solveTimeSec)) &&
    Number(raw.solveTimeSec) > 0
  ) {
    entry.solveTimeSec = Math.round(Number(raw.solveTimeSec));
  }
  if (raw.rarityScore != null && Number.isFinite(Number(raw.rarityScore))) {
    entry.rarityScore = Math.round(Number(raw.rarityScore));
  }
  return entry;
}

const _ocQ = (root, id) => root.querySelector?.(`#${id}`) || $id(id);

const _ocT = (k, en, es, v) => {
  const isEs = isSpanishLocale();
  return _tKey(k, isEs ? es : en, v || {}, isEs ? 'es' : 'en');
};

const _ocCopyFailMsg = () =>
  _ocT(
    'oc_copy_failed',
    'Could not copy link automatically.',
    'No se pudo copiar el enlace automáticamente.'
  );

function _ocEntryEventFields(id, entry, baseDetails) {
  const details = [`challenge_id: ${id}`, ...(baseDetails || [])];
  const fields = { challenge_id: id };
  if (entry?.solveTimeSec != null) {
    fields.solve_time_sec = entry.solveTimeSec;
    details.push(`solve_time_sec: ${entry.solveTimeSec}`);
  }
  if (entry?.rarityScore != null) {
    fields.rarity_score = entry.rarityScore;
    details.push(`rarity_score: ${entry.rarityScore}`);
  }
  fields.extraDetails = details.join(' | ');
  return fields;
}

function _ocTrackShare(challenge, shareSurface, method, shareChannel, shareUrl) {
  trackEvent('open_challenge_shared', {
    gameId: challenge.gameId,
    puzzleNum: challenge.puzzleNum,
    challenge_id: challenge.id,
    method,
    share_channel: shareChannel,
    share_surface: shareSurface,
    shareUrl,
    extraDetails: `challenge_id: ${challenge.id} | share_channel: ${shareChannel} | share_surface: ${shareSurface}`,
  });
}

export const getOpenChallengeCopyToast = (copied) =>
  copied
    ? _ocT('oc_link_copied', 'Challenge link copied!', '¡Enlace del reto copiado!')
    : _ocCopyFailMsg();

function _ocCopyAndShare(challenge, shareUrl, shareSurface) {
  copyTextToClipboard(shareUrl).then((copied) => {
    if (copied) _ocTrackShare(challenge, shareSurface, 'clipboard', 'copy_link', shareUrl);
    toast(getOpenChallengeCopyToast(copied));
  });
}

export async function createOpenChallenge(opts = {}) {
  const creatorName = sanitizeChallengeName(opts.creatorName || opts.name || getChallengeName());
  if (!creatorName) {
    return { status: 'error', message: 'Creator name is required' };
  }
  setChallengeName(creatorName);

  const meta = getActiveGameMetadata();
  const gameId = opts.gameId || meta.gameId || '';
  const puzzleNum = opts.puzzleNum != null ? Number(opts.puzzleNum) : meta.puzzleNum || 0;
  const leagueSlug = normSlug(opts.leagueSlug !== undefined ? opts.leagueSlug : meta.leagueSlug);
  const lang = opts.lang || (isSpanishLocale() ? 'es' : 'en');
  const participantId = getOpenChallengeParticipantId();
  const initialEntry = opts.initialEntry
    ? _normalizeEntryPayload(opts.initialEntry, creatorName, participantId)
    : null;

  const apiUrl = _getOpenChallengeApiUrl();
  const requestBody = {
    type: 'create_open_challenge',
    creatorName,
    participantId,
    gameId,
    puzzleNum,
    leagueSlug,
    lang,
    puzzleUrl: typeof window !== 'undefined' && window.location ? window.location.href : '',
    ...(initialEntry ? { initialEntry } : {}),
  };

  let challenge = null;
  let localFallback = false;
  if (typeof fetch === 'function' && apiUrl && !apiUrl.includes('XXXX')) {
    try {
      const res = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(requestBody),
      });
      if (res?.ok) {
        const data = await res.json();
        if (data?.status === 'success' && data.challenge?.id) {
          challenge = data.challenge;
        }
      }
    } catch (_) {}
  }

  if (!challenge) {
    localFallback = true;
    challenge = {
      id: _generateLocalOpenChallengeId(),
      createdAt: new Date().toISOString(),
      gameId,
      puzzleNum,
      leagueSlug,
      creatorName,
      creatorParticipantId: participantId,
      puzzleUrl: requestBody.puzzleUrl,
      lang,
      entries: initialEntry ? [initialEntry] : [],
      localOnly: true,
    };
  }

  _writeOpenChallengeCache(challenge);
  _writeJoinedOpenChallenge(challenge.id, {
    participantId,
    playerName: creatorName,
    isCreator: true,
    submitted: Boolean(initialEntry),
    joinedAt: new Date().toISOString(),
  });
  _setScopeOpenChallengeId(gameId, puzzleNum, leagueSlug, challenge.id);
  runtimeState.activeOpenChallenge = challenge;

  trackEvent('open_challenge_created', {
    gameId,
    puzzleNum,
    ..._ocEntryEventFields(challenge.id, initialEntry, [
      `has_initial_entry: ${Boolean(initialEntry)}`,
      `local_fallback: ${localFallback}`,
    ]),
  });

  return {
    status: 'success',
    challenge,
    url: buildOpenChallengeUrl(challenge.id, { gameId, puzzleNum, leagueSlug, lang }),
    localFallback,
  };
}

export async function fetchOpenChallenge(challengeId) {
  const id = normalizeOpenChallengeId(challengeId);
  if (!id) return { status: 'error', message: 'Invalid challenge ID' };

  const apiUrl = _getOpenChallengeApiUrl();
  if (typeof fetch === 'function' && apiUrl && !apiUrl.includes('XXXX')) {
    try {
      const sep = apiUrl.includes('?') ? '&' : '?';
      const res = await fetch(
        `${apiUrl}${sep}action=get_open_challenge&id=${encodeURIComponent(id)}`
      );
      if (res?.ok) {
        const data = await res.json();
        if (data?.status === 'success' && data.challenge?.id) {
          _writeOpenChallengeCache(data.challenge);
          if (runtimeState.activeOpenChallenge?.id === id) {
            runtimeState.activeOpenChallenge = data.challenge;
          }
          return { status: 'success', challenge: data.challenge };
        }
        if (data?.status === 'not_found') {
          return { status: 'not_found', message: data.message || 'Challenge not found' };
        }
      }
    } catch (_) {}
  }

  const cached = _readOpenChallengeCache()[id];
  if (cached && cached.id === id) {
    return { status: 'success', challenge: cached, fromCache: true };
  }
  return { status: 'not_found', message: 'Challenge not found' };
}

export function hasSubmittedOpenChallenge(challengeId) {
  const id = normalizeOpenChallengeId(challengeId);
  if (!id) return false;
  const joined = _readJoinedOpenChallenge(id);
  const participantId = joined?.participantId || getOpenChallengeParticipantId();
  if (joined?.submitted) return true;
  const cached =
    (runtimeState.activeOpenChallenge?.id === id ? runtimeState.activeOpenChallenge : null) ||
    _readOpenChallengeCache()[id] ||
    null;
  return Boolean(
    Array.isArray(cached?.entries) && cached.entries.some((e) => e.participantId === participantId)
  );
}

export async function submitOpenChallengeEntry(challengeId, rawEntry) {
  const id = normalizeOpenChallengeId(challengeId);
  if (!id) return { status: 'error', message: 'Invalid challenge ID' };

  const joined = _readJoinedOpenChallenge(id);
  const participantId = joined?.participantId || getOpenChallengeParticipantId();
  const cachedBefore =
    (runtimeState.activeOpenChallenge?.id === id ? runtimeState.activeOpenChallenge : null) ||
    _readOpenChallengeCache()[id] ||
    null;
  const existingCachedEntry = Array.isArray(cachedBefore?.entries)
    ? cachedBefore.entries.find((e) => e.participantId === participantId) || null
    : null;
  if (cachedBefore && (joined?.submitted || existingCachedEntry)) {
    runtimeState.activeOpenChallenge = cachedBefore;
    return {
      status: 'success',
      duplicate: true,
      entry: existingCachedEntry,
      challenge: cachedBefore,
    };
  }

  const playerName = sanitizeChallengeName(
    rawEntry?.playerName || rawEntry?.name || joined?.playerName || getChallengeName()
  );
  if (!playerName) return { status: 'error', message: 'Player name is required' };

  const entry = _normalizeEntryPayload(rawEntry, playerName, participantId);
  if (!entry) return { status: 'error', message: 'Invalid score payload' };

  const apiUrl = _getOpenChallengeApiUrl();
  let challenge = null;
  let duplicate = false;
  if (typeof fetch === 'function' && apiUrl && !apiUrl.includes('XXXX')) {
    try {
      const res = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(
          Object.assign({ type: 'submit_open_challenge_entry', challengeId: id }, entry)
        ),
      });
      if (res?.ok) {
        const data = await res.json();
        if (data?.status === 'success' && data.challenge?.id) {
          challenge = data.challenge;
          duplicate = Boolean(data.duplicate);
        } else if (data?.status === 'not_found') {
          return { status: 'not_found', message: data.message || 'Challenge not found' };
        }
      }
    } catch (_) {}
  }

  if (!challenge) {
    const cached = cachedBefore;
    if (!cached) return { status: 'not_found', message: 'Challenge not found' };
    const entries = Array.isArray(cached.entries) ? cached.entries.slice() : [];
    const existing = entries.find((e) => e.participantId === participantId);
    if (existing) {
      duplicate = true;
    } else {
      entries.push(entry);
    }
    challenge = Object.assign({}, cached, { entries });
  }

  _writeOpenChallengeCache(challenge);
  _writeJoinedOpenChallenge(id, {
    participantId,
    playerName,
    isCreator: Boolean(joined?.isCreator || challenge.creatorParticipantId === participantId),
    submitted: true,
    joinedAt: joined?.joinedAt || new Date().toISOString(),
  });
  runtimeState.activeOpenChallenge = challenge;

  if (!duplicate) {
    trackEvent('open_challenge_completed', {
      gameId: challenge.gameId,
      puzzleNum: challenge.puzzleNum,
      score: entry.score,
      maxScore: entry.maxScore,
      lives: entry.lives,
      outcome: entry.outcome,
      ..._ocEntryEventFields(challenge.id, entry),
    });
  }
  return { status: 'success', duplicate, entry, challenge };
}

export function getActiveOpenChallenge(gameId, puzzleNum, leagueSlug) {
  const meta = getActiveGameMetadata();
  const gId = gameId || meta.gameId;
  const pNum = puzzleNum != null ? Number(puzzleNum) : meta.puzzleNum;
  const slug = normSlug(leagueSlug !== undefined ? leagueSlug : meta.leagueSlug);
  const current = runtimeState.activeOpenChallenge;
  if (
    current &&
    (!current.gameId || !gId || current.gameId === gId) &&
    (!current.puzzleNum || !pNum || Number(current.puzzleNum) === Number(pNum)) &&
    normSlug(current.leagueSlug) === slug
  ) {
    return current;
  }
  const scopedId = _getScopeOpenChallengeId(gId, pNum, slug);
  if (scopedId) {
    const cached = _readOpenChallengeCache()[scopedId];
    if (cached && cached.id === scopedId) {
      runtimeState.activeOpenChallenge = cached;
      return cached;
    }
  }
  return null;
}

export function copyTextToClipboard(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(
      () => true,
      () => _fallbackCopyText(text)
    );
  }
  return Promise.resolve(_fallbackCopyText(text));
}

function _fallbackCopyText(text) {
  if (typeof document === 'undefined' || !document.body) return false;
  try {
    const ta = $el('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
    ta.remove?.();
    return Boolean(ok);
  } catch (_) {
    return false;
  }
}

export function renderOpenChallengeBanner(challenge) {
  if (!challenge || !challenge.id) return null;
  const mount = resolveChallengeBannerMount();
  if (!mount) return null;

  const isEs = isSpanishLocale();
  const count = Array.isArray(challenge.entries) ? challenge.entries.length : 0;
  const safeCreator = escapeStatsHtml(challenge.creatorName || (isEs ? 'Amigo' : 'Friend'));
  const text =
    count > 0
      ? _ocT(
          'oc_banner_active',
          `Open Challenge · ${safeCreator} · ${count} played`,
          `Reto Abierto · ${safeCreator} · ${count} jugaron`,
          { creator: safeCreator, count }
        )
      : _ocT(
          'oc_banner_waiting',
          `Open Challenge · ${safeCreator} · Waiting for scores`,
          `Reto Abierto · ${safeCreator} · Esperando puntuaciones`,
          { creator: safeCreator }
        );
  const boardLabel = _ocT('oc_view_board', 'View Leaderboard', 'Ver Clasificación');
  const copyLabel = _ocT('oc_copy_link', 'Copy Link', 'Copiar Enlace');
  const dismissLabel = _ocT('challenge_dismiss_aria', 'Dismiss challenge', 'Ocultar reto');

  let banner = $id('fa-challenge-banner');
  if (!banner) {
    banner = $el('div');
    banner.id = 'fa-challenge-banner';
    mount.anchorParent.insertBefore(banner, mount.anchorBefore || null);
  }
  banner.classList?.remove('hidden', 'fa-challenge-banner--invalid');
  banner.classList?.add('fa-challenge-banner--open');
  banner.setAttribute?.('role', 'region');
  banner.setAttribute?.('aria-label', _ocT('oc_title', 'Open Challenge', 'Reto Abierto'));
  banner.innerHTML =
    `<div class="fa-challenge-banner-body">` +
    `${faIconSvg(ICON_EMOJI_EVENTS, 18, 'fa-challenge-banner-icon shrink-0')}` +
    `<span class="fa-challenge-banner-text">${text}</span>` +
    `</div>` +
    `<div class="fa-oc-banner-actions">` +
    `<button id="fa-oc-banner-board-btn" type="button" class="fa-oc-banner-btn">${faIconSvg(ICON_LEADERBOARD, 14)}<span>${escapeStatsHtml(boardLabel)}</span></button>` +
    `<button id="fa-oc-banner-copy-btn" type="button" class="fa-oc-banner-btn fa-oc-banner-btn--ghost" aria-label="${escapeStatsHtml(copyLabel)}" title="${escapeStatsHtml(copyLabel)}">${faIconSvg(ICON_LINK, 14)}</button>` +
    `<button id="fa-challenge-dismiss-btn" type="button" class="fa-challenge-dismiss-btn" aria-label="${escapeStatsHtml(dismissLabel)}">${faIconSvg(ICON_CLOSE, 18)}</button>` +
    `</div>`;

  const boardBtn = _ocQ(banner, 'fa-oc-banner-board-btn');
  if (boardBtn) {
    boardBtn.onclick = () =>
      openOpenChallengeModal({ mode: 'dashboard', triggerEl: boardBtn, shareSurface: 'oc_banner' });
  }
  const copyBtn = _ocQ(banner, 'fa-oc-banner-copy-btn');
  if (copyBtn) {
    copyBtn.onclick = () =>
      _ocCopyAndShare(challenge, buildOpenChallengeUrl(challenge.id, challenge), 'oc_banner');
  }
  const dismissBtn = _ocQ(banner, 'fa-challenge-dismiss-btn');
  if (dismissBtn) {
    dismissBtn.onclick = () => {
      banner.remove ? banner.remove() : banner.classList?.add('hidden');
    };
  }
  return banner;
}

function _ensureOpenChallengeModal() {
  if (typeof document === 'undefined' || !document.body) return null;
  let modal = $id('fa-open-challenge-modal');
  if (modal) return modal;
  modal = $el('div');
  modal.id = 'fa-open-challenge-modal';
  modal.className = 'hidden';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'fa-oc-modal-title');
  modal.innerHTML = `<div class="fa-oc-card" id="fa-oc-card"></div>`;
  modal.addEventListener?.('click', (e) => {
    if (e.target === modal) closeOpenChallengeModal();
  });
  document.body.appendChild(modal);
  return modal;
}

export function closeOpenChallengeModal() {
  const modal = $id('fa-open-challenge-modal');
  if (!modal) return;
  modal.classList?.add('hidden');
  FootyDialog.close(modal);
}

function _renderOpenChallengeHeader(title, subtitle, closeAria) {
  return (
    `<div class="fa-oc-header">` +
    `<div class="fa-oc-header-copy">` +
    `<h2 id="fa-oc-modal-title" class="fa-oc-title">${escapeStatsHtml(title)}</h2>` +
    `<p class="fa-oc-subtitle">${escapeStatsHtml(subtitle)}</p>` +
    `</div>` +
    `<button id="fa-oc-close-btn" type="button" class="fa-oc-close-btn" aria-label="${escapeStatsHtml(closeAria)}">${faIconSvg(ICON_CLOSE, 20)}</button>` +
    `</div>`
  );
}

function _resolvePuzzleSubtitle(gameId, puzzleNum, creatorName, isEs) {
  const gameName = getGameDisplayName ? getGameDisplayName(gameId) : gameId || 'Playmaker';
  const base = puzzleNum > 0 ? `${gameName} #${puzzleNum}` : gameName;
  if (!creatorName) return base;
  const createdBy = _tKey(
    'oc_created_by',
    isEs ? `Creado por ${creatorName}` : `Created by ${creatorName}`,
    { name: creatorName },
    isEs ? 'es' : 'en'
  );
  return `${base} · ${createdBy}`;
}

function _renderCreateView(card, { gameId, puzzleNum, leagueSlug, initialEntry }) {
  const isEs = isSpanishLocale();
  const lang = isEs ? 'es' : 'en';
  const title = _ocT('oc_create_heading', 'Create Open Challenge', 'Crear Reto Abierto');
  const sub = _resolvePuzzleSubtitle(gameId, puzzleNum, '', isEs);
  const closeAria = _ocT('oc_close_aria', 'Close Open Challenge', 'Cerrar Reto Abierto');
  const desc = _ocT(
    'oc_create_sub',
    'Share one link so any number of friends can play this exact puzzle and compare rankings live.',
    'Comparte un enlace para que cualquier número de amigos jueguen este mismo reto y comparen su clasificación en vivo.'
  );
  const nameLabel = _ocT('oc_name_label', 'Your display name', 'Tu nombre');
  const namePh = _ocT(
    'oc_name_placeholder',
    'Enter your name (max 16)',
    'Escribe tu nombre (máx. 16)'
  );
  const cta = _ocT('oc_create_cta', 'Create & Copy Link', 'Crear y Copiar Enlace');
  const savedName = getChallengeName();

  card.innerHTML =
    _renderOpenChallengeHeader(title, sub, closeAria) +
    `<div class="fa-oc-body">` +
    `<p class="fa-oc-desc">${escapeStatsHtml(desc)}</p>` +
    `<form id="fa-oc-create-form" class="fa-oc-form" novalidate>` +
    `<label for="fa-oc-name-input" class="fa-oc-label">${escapeStatsHtml(nameLabel)}</label>` +
    `<input id="fa-oc-name-input" class="fa-oc-input" type="text" maxlength="16" autocomplete="nickname" value="${escapeStatsHtml(savedName)}" placeholder="${escapeStatsHtml(namePh)}" required />` +
    `<p id="fa-oc-form-error" class="fa-oc-error hidden" role="alert"></p>` +
    `<button id="fa-oc-submit-create-btn" type="submit" class="fa-oc-primary-btn">${faIconSvg(ICON_EMOJI_EVENTS, 17)}<span>${escapeStatsHtml(cta)}</span></button>` +
    `</form>` +
    `</div>`;

  const closeBtn = _ocQ(card, 'fa-oc-close-btn');
  if (closeBtn) closeBtn.onclick = closeOpenChallengeModal;

  const form = _ocQ(card, 'fa-oc-create-form');
  const input = _ocQ(card, 'fa-oc-name-input');
  const errEl = _ocQ(card, 'fa-oc-form-error');
  const submitBtn = _ocQ(card, 'fa-oc-submit-create-btn');

  if (form) {
    form.onsubmit = async (e) => {
      e?.preventDefault?.();
      const cleaned = sanitizeChallengeName(input?.value || '');
      if (!cleaned) {
        if (errEl) {
          errEl.textContent = _ocT(
            'oc_name_required',
            'Please enter your name to continue.',
            'Escribe tu nombre para continuar.'
          );
          errEl.classList?.remove('hidden');
        }
        input?.focus?.();
        return;
      }
      errEl?.classList?.add('hidden');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = `<span>${escapeStatsHtml(_ocT('oc_creating', 'Creating...', 'Creando...'))}</span>`;
      }
      const resolvedInitial = initialEntry || runtimeState.lastEndGameOpts || null;
      const res = await createOpenChallenge({
        creatorName: cleaned,
        gameId,
        puzzleNum,
        leagueSlug,
        lang,
        initialEntry: resolvedInitial,
      });
      if (res?.status === 'success' && res.challenge) {
        const copied = await copyTextToClipboard(res.url);
        toast(
          copied
            ? _ocT(
                'oc_created_toast',
                'Open Challenge link copied! Share it with friends.',
                '¡Enlace de Reto Abierto copiado! Compártelo con tus amigos.'
              )
            : _ocCopyFailMsg()
        );
        renderOpenChallengeBanner(res.challenge);
        _renderDashboardView(card, res.challenge, {
          justCreated: true,
          shareSurface: 'oc_create_complete',
        });
      } else if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = `${faIconSvg(ICON_EMOJI_EVENTS, 17)}<span>${escapeStatsHtml(cta)}</span>`;
      }
    };
  }
}

function _renderJoinView(card, challenge) {
  const isEs = isSpanishLocale();
  const title = _ocT('oc_join_heading', 'Join Open Challenge', 'Unirse al Reto Abierto');
  const sub = _resolvePuzzleSubtitle(
    challenge.gameId,
    challenge.puzzleNum,
    challenge.creatorName,
    isEs
  );
  const closeAria = _ocT('oc_close_aria', 'Close Open Challenge', 'Cerrar Reto Abierto');
  const safeCreator = escapeStatsHtml(challenge.creatorName || (isEs ? 'Un amigo' : 'A friend'));
  const invitedCopy = _ocT(
    'oc_join_invited_by',
    `${safeCreator} invited you to this Open Challenge`,
    `${safeCreator} te invitó a este Reto Abierto`,
    { name: safeCreator }
  );
  const count = Array.isArray(challenge.entries) ? challenge.entries.length : 0;
  const countBadge =
    count === 0
      ? _ocT(
          'oc_join_zero_players',
          'Be the first to set a score!',
          '¡Sé el primero en registrar tu puntuación!'
        )
      : count === 1
        ? _ocT('oc_join_one_player', '1 player finished', '1 jugador terminó')
        : _ocT(
            'oc_join_players_count',
            `${count} players finished`,
            `${count} jugadores terminaron`,
            { count }
          );
  const nameLabel = _ocT('oc_name_label', 'Your display name', 'Tu nombre');
  const namePh = _ocT(
    'oc_name_placeholder',
    'Enter your name (max 16)',
    'Escribe tu nombre (máx. 16)'
  );
  const joinCta = _ocT('oc_join_cta', 'Join & Play', 'Unirme y Jugar');
  const boardCta = _ocT('oc_view_board', 'View Leaderboard', 'Ver Clasificación');
  const savedName = getChallengeName();

  card.innerHTML =
    _renderOpenChallengeHeader(title, sub, closeAria) +
    `<div class="fa-oc-body">` +
    `<div class="fa-oc-invite-pill">${faIconSvg(ICON_EMOJI_EVENTS, 16)}<span>${invitedCopy}</span></div>` +
    `<p class="fa-oc-count-meta">${escapeStatsHtml(countBadge)}</p>` +
    `<form id="fa-oc-join-form" class="fa-oc-form" novalidate>` +
    `<label for="fa-oc-join-name-input" class="fa-oc-label">${escapeStatsHtml(nameLabel)}</label>` +
    `<input id="fa-oc-join-name-input" class="fa-oc-input" type="text" maxlength="16" autocomplete="nickname" value="${escapeStatsHtml(savedName)}" placeholder="${escapeStatsHtml(namePh)}" required />` +
    `<p id="fa-oc-form-error" class="fa-oc-error hidden" role="alert"></p>` +
    `<button id="fa-oc-join-submit-btn" type="submit" class="fa-oc-primary-btn">${escapeStatsHtml(joinCta)}</button>` +
    `<button id="fa-oc-peek-board-btn" type="button" class="fa-oc-secondary-btn">${faIconSvg(ICON_LEADERBOARD, 16)}<span>${escapeStatsHtml(boardCta)}</span></button>` +
    `</form>` +
    `</div>`;

  const closeBtn = _ocQ(card, 'fa-oc-close-btn');
  if (closeBtn) closeBtn.onclick = closeOpenChallengeModal;

  const form = _ocQ(card, 'fa-oc-join-form');
  const input = _ocQ(card, 'fa-oc-join-name-input');
  const errEl = _ocQ(card, 'fa-oc-form-error');
  const peekBtn = _ocQ(card, 'fa-oc-peek-board-btn');

  if (peekBtn) {
    peekBtn.onclick = () => _renderDashboardView(card, challenge, { shareSurface: 'oc_join_peek' });
  }

  if (form) {
    form.onsubmit = async (e) => {
      e?.preventDefault?.();
      const cleaned = sanitizeChallengeName(input?.value || '');
      if (!cleaned) {
        if (errEl) {
          errEl.textContent = _ocT(
            'oc_name_required',
            'Please enter your name to continue.',
            'Escribe tu nombre para continuar.'
          );
          errEl.classList?.remove('hidden');
        }
        input?.focus?.();
        return;
      }
      errEl?.classList?.add('hidden');
      setChallengeName(cleaned);
      const participantId = getOpenChallengeParticipantId();
      _writeJoinedOpenChallenge(challenge.id, {
        participantId,
        playerName: cleaned,
        isCreator: challenge.creatorParticipantId === participantId,
        submitted: false,
        joinedAt: new Date().toISOString(),
      });
      _setScopeOpenChallengeId(
        challenge.gameId,
        challenge.puzzleNum,
        challenge.leagueSlug,
        challenge.id
      );
      runtimeState.activeOpenChallenge = challenge;

      const hasCompletedGame = Boolean(
        runtimeState.lastEndGameOpts && runtimeState.lastEndGameOpts.score !== undefined
      );
      trackEvent('open_challenge_joined', {
        gameId: challenge.gameId,
        puzzleNum: challenge.puzzleNum,
        challenge_id: challenge.id,
        extraDetails: `challenge_id: ${challenge.id} | auto_submit: ${hasCompletedGame}`,
      });

      // If this device already completed the puzzle before joining, submit immediately and show dashboard
      if (hasCompletedGame) {
        const subRes = await submitOpenChallengeEntry(
          challenge.id,
          Object.assign({}, runtimeState.lastEndGameOpts, { playerName: cleaned })
        );
        const updated = subRes?.challenge || challenge;
        renderOpenChallengeBanner(updated);
        _renderDashboardView(card, updated, { shareSurface: 'oc_join_submit' });
        return;
      }

      renderOpenChallengeBanner(challenge);
      closeOpenChallengeModal();
    };
  }
}

function _renderDashboardView(card, challenge, opts = {}) {
  const shareSurface =
    opts.shareSurface ||
    (opts.isRefresh
      ? 'oc_dashboard_refresh'
      : opts.justCreated
        ? 'oc_create_complete'
        : opts.returning
          ? 'oc_returning_link'
          : 'oc_dashboard');
  const isRefresh = Boolean(opts.isRefresh);
  trackEvent('open_challenge_leaderboard_viewed', {
    gameId: challenge.gameId,
    puzzleNum: challenge.puzzleNum,
    challenge_id: challenge.id,
    share_surface: shareSurface,
    extraDetails: `challenge_id: ${challenge.id} | share_surface: ${shareSurface} | is_refresh: ${isRefresh}`,
  });
  const isEs = isSpanishLocale();
  const lang = isEs ? 'es' : 'en';
  const title = _ocT('oc_title', 'Open Challenge', 'Reto Abierto');
  const sub = _resolvePuzzleSubtitle(
    challenge.gameId,
    challenge.puzzleNum,
    challenge.creatorName,
    isEs
  );
  const closeAria = _ocT('oc_close_aria', 'Close Open Challenge', 'Cerrar Reto Abierto');
  const shareUrl = buildOpenChallengeUrl(challenge.id, challenge);
  const mode = getChallengeModeMeta(challenge.gameId);
  const ranked = rankOpenChallengeEntries(challenge.entries || [], challenge.gameId);
  const myParticipantId = getOpenChallengeParticipantId();
  const joined = _readJoinedOpenChallenge(challenge.id);
  const myEntry = ranked.find((r) => r.participantId === myParticipantId);

  const totalPlayers = ranked.length;
  const winCount = ranked.filter((r) => _ocOutcomeRank(r) === 2).length;
  const solvedPct = totalPlayers > 0 ? Math.round((winCount / totalPlayers) * 100) : 0;
  const timed = ranked
    .map((r) => Number(r.solveTimeSec))
    .filter((t) => Number.isFinite(t) && t > 0);
  const bestTimeStr = timed.length ? formatSolveTime(Math.min(...timed)) : '—';

  const copyLabel = _ocT('oc_copy_link', 'Copy Link', 'Copiar Enlace');
  const refreshLabel = _ocT('oc_refresh', 'Refresh', 'Actualizar');
  const playLabel = _ocT('oc_play_now', 'Play Puzzle', 'Jugar Reto');
  const youBadge = _ocT('oc_you_badge', 'YOU', 'TÚ');
  const hostBadge = _ocT('oc_host_badge', 'HOST', 'ANFITRIÓN');
  const tieNote = mode.lowerIsBetter
    ? _ocT(
        'oc_tiebreak_note_lower',
        'Ranked by: Win → Fewest clues → Lives → Rarity → Time',
        'Orden: Victoria → Menos pistas → Vidas → Rareza → Tiempo'
      )
    : _ocT(
        'oc_tiebreak_note',
        'Ranked by: Score → Lives left → Rarity → Solve time',
        'Orden: Puntuación → Vidas → Rareza → Tiempo'
      );

  let boardHtml;
  if (ranked.length === 0) {
    const emptyTitle = _ocT(
      'oc_empty_title',
      'Waiting for the first score',
      'Esperando la primera puntuación'
    );
    const emptyDesc = _ocT(
      'oc_empty_desc',
      'Finish the puzzle or share the link so friends can join and post their scores.',
      'Completa el reto o comparte el enlace para que tus amigos se unan y compitan.'
    );
    boardHtml =
      `<div class="fa-oc-empty">` +
      `<div class="fa-oc-empty-icon">${faIconSvg(ICON_EMOJI_EVENTS, 28)}</div>` +
      `<div class="fa-oc-empty-title">${escapeStatsHtml(emptyTitle)}</div>` +
      `<p class="fa-oc-empty-desc">${escapeStatsHtml(emptyDesc)}</p>` +
      `<button id="fa-oc-play-now-btn" type="button" class="fa-oc-primary-btn">${escapeStatsHtml(playLabel)}</button>` +
      `</div>`;
  } else {
    const rowsHtml = ranked
      .map((row) => {
        const isMe = row.participantId === myParticipantId;
        const isHost = Boolean(
          challenge.creatorParticipantId && row.participantId === challenge.creatorParticipantId
        );
        const fmt = formatChallengeStats({
          gameId: challenge.gameId,
          score: Number.isFinite(Number(row.score)) ? Number(row.score) : 0,
          maxScore: Number.isFinite(Number(row.maxScore)) ? Number(row.maxScore) : 0,
          lives: Number.isFinite(Number(row.lives)) ? Number(row.lives) : 0,
          outcome: row.outcome,
          lang,
        });
        const medal =
          row.rank === 1 ? '🥇' : row.rank === 2 ? '🥈' : row.rank === 3 ? '🥉' : `#${row.rank}`;
        const outcomeCls =
          row.outcome === 'win' ? 'is-win' : row.outcome === 'partial' ? 'is-partial' : 'is-loss';
        const livesText = Number.isFinite(Number(row.lives)) ? `❤️ ${Number(row.lives)}` : '—';
        const timeText =
          Number.isFinite(Number(row.solveTimeSec)) && Number(row.solveTimeSec) > 0
            ? formatSolveTime(row.solveTimeSec)
            : '—';
        const raritySub =
          row.rarityScore != null && Number.isFinite(Number(row.rarityScore))
            ? `<span class="fa-oc-substat">💎 ${Math.round(Number(row.rarityScore))}</span>`
            : '';
        return (
          `<tr class="fa-oc-row${isMe ? ' is-current-player' : ''}" data-participant-id="${escapeStatsHtml(row.participantId || '')}">` +
          `<td class="fa-oc-cell-rank">${medal}</td>` +
          `<td class="fa-oc-cell-player">` +
          `<span class="fa-oc-player-name">${escapeStatsHtml(row.playerName)}</span>` +
          `${isMe ? `<span class="fa-oc-pill fa-oc-pill--you">${escapeStatsHtml(youBadge)}</span>` : ''}` +
          `${isHost && !isMe ? `<span class="fa-oc-pill fa-oc-pill--host">${escapeStatsHtml(hostBadge)}</span>` : ''}` +
          `</td>` +
          `<td class="fa-oc-cell-score"><span class="fa-oc-score-badge ${outcomeCls}">${escapeStatsHtml(fmt.scoreText)}</span>${raritySub}</td>` +
          `${mode.hasLives ? `<td class="fa-oc-cell-lives">${escapeStatsHtml(livesText)}</td>` : ''}` +
          `<td class="fa-oc-cell-time">${escapeStatsHtml(timeText)}</td>` +
          `</tr>`
        );
      })
      .join('');

    const waitingBanner =
      ranked.length === 1
        ? `<div class="fa-oc-waiting-note">${escapeStatsHtml(_ocT('oc_waiting_friends', 'You’re on the board! Share the link to invite friends and refresh for live rankings.', '¡Ya estás en la tabla! Comparte el enlace para invitar amigos y actualiza para ver los resultados en vivo.'))}</div>`
        : '';

    boardHtml =
      `<div class="fa-oc-table-wrap">` +
      `<table class="fa-oc-table" aria-label="${escapeStatsHtml(title)}">` +
      `<thead><tr>` +
      `<th scope="col">${escapeStatsHtml(_ocT('oc_col_rank', '#', '#'))}</th>` +
      `<th scope="col">${escapeStatsHtml(_ocT('oc_col_player', 'Player', 'Jugador'))}</th>` +
      `<th scope="col">${escapeStatsHtml(_ocT('oc_col_score', 'Result', 'Resultado'))}</th>` +
      `${mode.hasLives ? `<th scope="col">${escapeStatsHtml(_ocT('oc_col_lives', 'Lives', 'Vidas'))}</th>` : ''}` +
      `<th scope="col">${escapeStatsHtml(_ocT('oc_col_time', 'Time', 'Tiempo'))}</th>` +
      `</tr></thead>` +
      `<tbody>${rowsHtml}</tbody>` +
      `</table>` +
      `</div>` +
      `<p class="fa-oc-tiebreak">${escapeStatsHtml(tieNote)}</p>` +
      waitingBanner;
  }

  const returningBanner =
    opts.returning && myEntry
      ? `<div class="fa-oc-returning-note">${escapeStatsHtml(_ocT('oc_returning_notice', `Welcome back, ${myEntry.playerName}! Your result is already recorded on this leaderboard.`, `¡Bienvenido de nuevo, ${myEntry.playerName}! Tu resultado ya está guardado en esta clasificación.`, { name: myEntry.playerName }))}</div>`
      : '';

  const needsPlayCta = !myEntry && ranked.length > 0;
  const playCtaHtml = needsPlayCta
    ? `<button id="fa-oc-play-now-btn" type="button" class="fa-oc-primary-btn fa-oc-play-cta">${escapeStatsHtml(joined?.playerName ? playLabel : _ocT('oc_join_cta', 'Join & Play', 'Unirme y Jugar'))}</button>`
    : '';

  card.innerHTML =
    _renderOpenChallengeHeader(title, sub, closeAria) +
    `<div class="fa-oc-body">` +
    returningBanner +
    `<div class="fa-oc-share-bar">` +
    `<input id="fa-oc-share-url-input" class="fa-oc-url-input" type="text" readonly value="${escapeStatsHtml(shareUrl)}" aria-label="${escapeStatsHtml(copyLabel)}" />` +
    `<div class="fa-oc-share-actions">` +
    `<button id="fa-oc-copy-btn" type="button" class="fa-oc-action-btn fa-oc-action-btn--accent">${faIconSvg(ICON_LINK, 15)}<span>${escapeStatsHtml(copyLabel)}</span></button>` +
    `<button id="fa-oc-wa-btn" type="button" class="fa-oc-action-btn fa-oc-action-btn--wa">${faIconSvg(ICON_CHAT, 15)}<span>WhatsApp</span></button>` +
    `<button id="fa-oc-refresh-btn" type="button" class="fa-oc-action-btn">${faIconSvg(ICON_ROTATE_RIGHT, 15)}<span>${escapeStatsHtml(refreshLabel)}</span></button>` +
    `</div>` +
    `</div>` +
    `<div class="fa-oc-summary-strip">` +
    `<div class="fa-oc-metric"><span class="fa-oc-metric-val">${totalPlayers}</span><span class="fa-oc-metric-lbl">${escapeStatsHtml(_ocT('oc_stat_players', 'Players', 'Jugadores'))}</span></div>` +
    `<div class="fa-oc-metric"><span class="fa-oc-metric-val">${solvedPct}%</span><span class="fa-oc-metric-lbl">${escapeStatsHtml(_ocT('oc_stat_solved', 'Solved', 'Resueltos'))}</span></div>` +
    `<div class="fa-oc-metric"><span class="fa-oc-metric-val">${escapeStatsHtml(bestTimeStr)}</span><span class="fa-oc-metric-lbl">${escapeStatsHtml(_ocT('oc_stat_best_time', 'Best Time', 'Mejor Tiempo'))}</span></div>` +
    `</div>` +
    boardHtml +
    playCtaHtml +
    `</div>`;

  const closeBtn = _ocQ(card, 'fa-oc-close-btn');
  if (closeBtn) closeBtn.onclick = closeOpenChallengeModal;

  const copyBtn = _ocQ(card, 'fa-oc-copy-btn');
  if (copyBtn) {
    copyBtn.onclick = () => _ocCopyAndShare(challenge, shareUrl, 'oc_dashboard');
  }

  const waBtn = _ocQ(card, 'fa-oc-wa-btn');
  if (waBtn) {
    waBtn.onclick = () => {
      _ocTrackShare(challenge, 'oc_dashboard', 'whatsapp', 'whatsapp', shareUrl);
      const gameName = getGameDisplayName ? getGameDisplayName(challenge.gameId) : challenge.gameId;
      const msg = _tKey(
        'oc_share_wa_text',
        isEs
          ? `⚽ ¡Únete a mi Reto Abierto de Playmaker (${gameName} #${challenge.puzzleNum})! Juega el mismo reto y mira tu puesto: ${shareUrl}`
          : `⚽ Join my Playmaker Open Challenge (${gameName} #${challenge.puzzleNum})! Play the exact same puzzle and see where you rank: ${shareUrl}`,
        { game: gameName, num: challenge.puzzleNum, url: shareUrl },
        lang
      );
      window.open?.(
        `https://wa.me/?text=${encodeURIComponent(msg)}`,
        '_blank',
        'noopener,noreferrer'
      );
    };
  }

  const refreshBtn = _ocQ(card, 'fa-oc-refresh-btn');
  if (refreshBtn) {
    refreshBtn.onclick = async () => {
      refreshBtn.disabled = true;
      refreshBtn.innerHTML = `${faIconSvg(ICON_ROTATE_RIGHT, 15)}<span>${escapeStatsHtml(_tKey('oc_refreshing', isEs ? 'Actualizando...' : 'Refreshing...', {}, lang))}</span>`;
      const res = await fetchOpenChallenge(challenge.id);
      if (res?.status === 'success' && res.challenge) {
        runtimeState.activeOpenChallenge = res.challenge;
        renderOpenChallengeBanner(res.challenge);
        _renderDashboardView(card, res.challenge, {
          shareSurface: 'oc_dashboard_refresh',
          isRefresh: true,
        });
        toast(_tKey('oc_updated_now', isEs ? 'Actualizado ahora' : 'Updated just now', {}, lang));
      } else {
        refreshBtn.disabled = false;
        refreshBtn.innerHTML = `${faIconSvg(ICON_ROTATE_RIGHT, 15)}<span>${escapeStatsHtml(refreshLabel)}</span>`;
      }
    };
  }

  const playNowBtn = _ocQ(card, 'fa-oc-play-now-btn');
  if (playNowBtn) {
    playNowBtn.onclick = () => {
      if (!joined?.playerName) {
        _renderJoinView(card, challenge);
      } else {
        closeOpenChallengeModal();
      }
    };
  }
}

export function openOpenChallengeModal(opts = {}) {
  const modal = _ensureOpenChallengeModal();
  if (!modal) return null;
  const card = modal.querySelector?.('#fa-oc-card') || $id('fa-oc-card');
  if (!card) return null;

  const meta = getActiveGameMetadata();
  const gameId = opts.gameId || meta.gameId || '';
  const puzzleNum = opts.puzzleNum != null ? Number(opts.puzzleNum) : meta.puzzleNum || 0;
  const leagueSlug = normSlug(opts.leagueSlug !== undefined ? opts.leagueSlug : meta.leagueSlug);
  const active = opts.challenge || getActiveOpenChallenge(gameId, puzzleNum, leagueSlug);

  let mode = opts.mode;
  if (!mode) {
    mode = active ? 'dashboard' : 'create';
  }

  if (mode === 'join' && active) {
    _renderJoinView(card, active);
  } else if (mode === 'dashboard' && active) {
    _renderDashboardView(card, active, {
      returning: Boolean(opts.returning),
      shareSurface: opts.shareSurface || 'header_btn',
      isRefresh: Boolean(opts.isRefresh),
    });
  } else {
    _renderCreateView(card, {
      gameId,
      puzzleNum,
      leagueSlug,
      initialEntry: opts.initialEntry || null,
    });
  }

  modal.classList?.remove('hidden');
  FootyDialog.open(modal, {
    triggerEl: opts.triggerEl || null,
    onClose: closeOpenChallengeModal,
  });
  return modal;
}

export async function initOpenChallenge() {
  if (typeof window === 'undefined' || !window.location) return null;
  const meta = getActiveGameMetadata();
  if (
    !meta.gameId ||
    meta.gameId === 'lobby' ||
    !GAMES_REGISTRY.some((g) => g.id === meta.gameId) ||
    isPendingLeagueLoad(meta.gameId)
  ) {
    runtimeState.activeOpenChallenge = null;
    return null;
  }

  const rawOc = readRawOpenChallengeParam();
  if (rawOc !== null) {
    const id = normalizeOpenChallengeId(rawOc);
    if (!id) {
      trackEvent('challenge_link_invalid', {
        gameId: meta.gameId,
        puzzleNum: meta.puzzleNum,
        extraDetails: 'reason: malformed_id | link_type: open_challenge',
      });
      renderInvalidChallengeBanner();
      return null;
    }
    const res = await fetchOpenChallenge(id);
    if (res?.status !== 'success' || !res.challenge) {
      trackEvent('challenge_link_invalid', {
        gameId: meta.gameId,
        puzzleNum: meta.puzzleNum,
        challenge_id: id,
        extraDetails: `challenge_id: ${id} | reason: not_found | link_type: open_challenge`,
      });
      const isEs = isSpanishLocale();
      const banner = renderInvalidChallengeBanner();
      const textEl = banner?.querySelector?.('.fa-challenge-banner-text');
      if (textEl) {
        textEl.textContent = _tKey(
          'oc_not_found',
          isEs
            ? 'Este enlace de Reto Abierto no existe o caducó — ¡juega en solitario!'
            : 'This Open Challenge link was not found or has expired — play solo instead!',
          {},
          isEs ? 'es' : 'en'
        );
      }
      return null;
    }

    const challenge = res.challenge;
    runtimeState.activeOpenChallenge = challenge;
    _setScopeOpenChallengeId(meta.gameId, meta.puzzleNum, meta.leagueSlug, challenge.id);
    renderOpenChallengeBanner(challenge);

    const participantId = getOpenChallengeParticipantId();
    const joined = _readJoinedOpenChallenge(challenge.id);
    const alreadySubmitted = Boolean(
      joined?.submitted ||
      (Array.isArray(challenge.entries) &&
        challenge.entries.some((e) => e.participantId === participantId))
    );

    trackEvent('open_challenge_opened', {
      gameId: challenge.gameId || meta.gameId,
      puzzleNum: challenge.puzzleNum || meta.puzzleNum,
      challenge_id: challenge.id,
      extraDetails: `challenge_id: ${challenge.id} | already_submitted: ${alreadySubmitted} | has_joined_name: ${Boolean(joined?.playerName)}`,
    });

    if (alreadySubmitted) {
      openOpenChallengeModal({
        mode: 'dashboard',
        challenge,
        returning: true,
        shareSurface: 'oc_returning_link',
      });
    } else if (!joined?.playerName) {
      openOpenChallengeModal({ mode: 'join', challenge });
    }
    return challenge;
  }

  const existing = getActiveOpenChallenge(meta.gameId, meta.puzzleNum, meta.leagueSlug);
  if (existing) {
    renderOpenChallengeBanner(existing);
    return existing;
  }
  return null;
}
