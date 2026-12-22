// Stateless URL challenge links, arrival banner, head-to-head comparison, and display-name storage
import {
  $id,
  $el,
  isSpanishLocale,
  _tKey,
  escapeStatsHtml,
  faIconSvg,
  ICON_EMOJI_EVENTS,
  ICON_CLOSE,
  ICON_WARNING,
  isPendingLeagueLoad,
} from './core.js';
import { runtimeState } from './state.js';
import { GAMES_REGISTRY } from './registry.js';
import { getActiveGameMetadata, readRawChallengeParam, trackEvent } from './analytics.js';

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
