// Stateless URL challenge links, arrival banner, head-to-head comparison, and display-name storage
import { $id, $el, isSpanishLocale, _tKey, escapeStatsHtml } from './core.js';
import { runtimeState } from './state.js';
import { GAMES_REGISTRY } from './registry.js';
import { FootyConsent } from './consent.js';
import { getActiveGameMetadata, trackEvent } from './analytics.js';

export const CHALLENGE_SCHEMA_VERSION = 1;
export const CHALLENGE_NAME_STORAGE_KEY = 'fa_challenge_name';
const CHALLENGE_SESSION_PREFIX = 'fa_challenge_';
const MAX_CHALLENGE_NAME_LEN = 16;
const MAX_ENCODED_LEN = 200;
const MAX_REASONABLE_SCORE = 100;
const MAX_REASONABLE_LIVES = 20;
const B64URL_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const OUTCOME_TO_CODE = { win: 'w', partial: 'p', loss: 'l' };
const CODE_TO_OUTCOME = { w: 'win', p: 'partial', l: 'loss' };

function utf8ToBytes(str) {
  const encoded = encodeURIComponent(str);
  const bytes = [];
  for (let i = 0; i < encoded.length; i++) {
    if (encoded[i] === '%') {
      bytes.push(parseInt(encoded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(encoded.charCodeAt(i));
    }
  }
  return bytes;
}

function bytesToUtf8(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += '%' + bytes[i].toString(16).padStart(2, '0');
  }
  return decodeURIComponent(out);
}

function toBase64Url(str) {
  const bytes = utf8ToBytes(str);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += B64URL_CHARS[(triple >> 18) & 63];
    out += B64URL_CHARS[(triple >> 12) & 63];
    if (has1) out += B64URL_CHARS[(triple >> 6) & 63];
    if (has2) out += B64URL_CHARS[triple & 63];
  }
  return out;
}

function fromBase64Url(b64) {
  if (typeof b64 !== 'string' || !b64 || b64.length > MAX_ENCODED_LEN) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(b64) || b64.length % 4 === 1) return null;
  const bytes = [];
  for (let i = 0; i < b64.length; i += 4) {
    const c0 = B64URL_CHARS.indexOf(b64[i]);
    const c1 = B64URL_CHARS.indexOf(b64[i + 1]);
    const c2 = i + 2 < b64.length ? B64URL_CHARS.indexOf(b64[i + 2]) : -1;
    const c3 = i + 3 < b64.length ? B64URL_CHARS.indexOf(b64[i + 3]) : -1;
    if (c0 < 0 || c1 < 0) return null;
    bytes.push((c0 << 2) | (c1 >> 4));
    if (c2 >= 0) bytes.push(((c1 & 15) << 4) | (c2 >> 2));
    if (c3 >= 0) bytes.push(((c2 & 3) << 6) | c3);
  }
  try {
    return bytesToUtf8(bytes);
  } catch (_) {
    return null;
  }
}

export function sanitizeChallengeName(raw) {
  if (raw === null || raw === undefined) return '';
  let str = String(raw);
  str = str.replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '');
  str = str.replace(/<[^>]*>/g, '');
  // eslint-disable-next-line no-control-regex
  str = str.replace(/[<>"'`\u0000-\u001F\u007F]/g, '');
  str = str.replace(/\s+/g, ' ').trim();
  if (str.length > MAX_CHALLENGE_NAME_LEN) {
    str = str.slice(0, MAX_CHALLENGE_NAME_LEN).trim();
  }
  return str;
}

export function getChallengeName() {
  try {
    if (typeof localStorage !== 'undefined') {
      return sanitizeChallengeName(localStorage.getItem(CHALLENGE_NAME_STORAGE_KEY) || '');
    }
  } catch (_) {}
  return '';
}

export function setChallengeName(raw) {
  const clean = sanitizeChallengeName(raw);
  try {
    if (typeof localStorage !== 'undefined') {
      if (clean) localStorage.setItem(CHALLENGE_NAME_STORAGE_KEY, clean);
      else localStorage.removeItem(CHALLENGE_NAME_STORAGE_KEY);
    }
  } catch (_) {}
  return clean;
}

export function encodeChallengePayload(payload) {
  if (!payload || typeof payload !== 'object') return '';
  const maxScore = Number(payload.maxScore);
  const score = Number(payload.score);
  const lives = payload.lives !== undefined && payload.lives !== null ? Number(payload.lives) : 0;
  if (
    !Number.isInteger(maxScore) ||
    maxScore < 1 ||
    maxScore > MAX_REASONABLE_SCORE ||
    !Number.isInteger(score) ||
    score < 0 ||
    score > maxScore ||
    !Number.isInteger(lives) ||
    lives < 0 ||
    lives > MAX_REASONABLE_LIVES
  ) {
    return '';
  }
  const rawOutcome =
    payload.outcome || (payload.won ? 'win' : payload.isPartial ? 'partial' : 'loss');
  const o = OUTCOME_TO_CODE[rawOutcome] || (CODE_TO_OUTCOME[rawOutcome] ? rawOutcome : 'l');
  const compact = { v: CHALLENGE_SCHEMA_VERSION, s: score, m: maxScore, l: lives, o };
  const name = sanitizeChallengeName(payload.name);
  if (name) compact.n = name;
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
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  if (parsed.v !== CHALLENGE_SCHEMA_VERSION) return null;
  if (
    typeof parsed.m !== 'number' ||
    !Number.isInteger(parsed.m) ||
    parsed.m < 1 ||
    parsed.m > MAX_REASONABLE_SCORE
  ) {
    return null;
  }
  if (
    typeof parsed.s !== 'number' ||
    !Number.isInteger(parsed.s) ||
    parsed.s < 0 ||
    parsed.s > parsed.m
  ) {
    return null;
  }
  if (
    typeof parsed.l !== 'number' ||
    !Number.isInteger(parsed.l) ||
    parsed.l < 0 ||
    parsed.l > MAX_REASONABLE_LIVES
  ) {
    return null;
  }
  const outcome = typeof parsed.o === 'string' ? CODE_TO_OUTCOME[parsed.o] : null;
  if (!outcome) return null;
  if (parsed.n !== undefined && typeof parsed.n !== 'string') return null;

  return {
    version: CHALLENGE_SCHEMA_VERSION,
    score: parsed.s,
    maxScore: parsed.m,
    lives: parsed.l,
    outcome,
    name: parsed.n ? sanitizeChallengeName(parsed.n) : '',
  };
}

export function compareChallengeResults(playerResult, challenge) {
  if (!playerResult || !challenge) return null;
  const pScore = Number(playerResult.score);
  const cScore = Number(challenge.score);
  const pLives =
    playerResult.lives !== undefined && playerResult.lives !== null
      ? Number(playerResult.lives)
      : 0;
  const cLives = Number(challenge.lives) || 0;
  const pMax =
    playerResult.maxScore !== undefined && playerResult.maxScore !== null
      ? Number(playerResult.maxScore)
      : challenge.maxScore;
  if (
    !Number.isFinite(pScore) ||
    !Number.isFinite(cScore) ||
    !Number.isFinite(pLives) ||
    (pMax > 0 && challenge.maxScore > 0 && pMax !== challenge.maxScore)
  ) {
    return null;
  }
  let verdict = 'tie';
  if (pScore > cScore) verdict = 'win';
  else if (pScore < cScore) verdict = 'loss';
  else if (pLives > cLives) verdict = 'win';
  else if (pLives < cLives) verdict = 'loss';

  return {
    verdict,
    playerScore: pScore,
    playerLives: pLives,
    challengerScore: cScore,
    challengerLives: cLives,
    maxScore: challenge.maxScore,
    challengerName: challenge.name || '',
  };
}

function getChallengeSessionKey(gameId, puzzleNum) {
  if (!gameId || gameId === 'lobby') return '';
  return `${CHALLENGE_SESSION_PREFIX}${gameId}_${puzzleNum || 0}`;
}

function readSessionChallenge(key) {
  if (!key) return null;
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return null;
    const validated = decodeChallengePayload(encodeChallengePayload(data));
    if (!validated) return null;
    return Object.assign(validated, {
      gameId: data.gameId || '',
      puzzleNum: Number(data.puzzleNum) || 0,
      dismissed: Boolean(data.dismissed),
    });
  } catch (_) {
    return null;
  }
}

function writeSessionChallenge(key, record) {
  if (!key || !record) return;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(key, JSON.stringify(record));
    }
  } catch (_) {}
}

export function getActiveChallenge(gameId, puzzleNum) {
  const meta = getActiveGameMetadata();
  const gId = gameId || meta.gameId;
  const pNum = puzzleNum !== undefined && puzzleNum !== null ? Number(puzzleNum) : meta.puzzleNum;
  const current = runtimeState.activeChallenge;
  if (
    current &&
    current.gameId === gId &&
    (!pNum || !current.puzzleNum || current.puzzleNum === pNum)
  ) {
    return current;
  }
  const key = getChallengeSessionKey(gId, pNum);
  const stored = readSessionChallenge(key);
  if (stored) {
    runtimeState.activeChallenge = stored;
    return stored;
  }
  return null;
}

export function dismissChallengeBanner() {
  const banner = $id('fa-challenge-banner');
  if (banner) {
    if (typeof banner.remove === 'function') banner.remove();
    else banner.classList?.add('hidden');
  }
  if (runtimeState.activeChallenge) {
    runtimeState.activeChallenge.dismissed = true;
    const key = getChallengeSessionKey(
      runtimeState.activeChallenge.gameId,
      runtimeState.activeChallenge.puzzleNum
    );
    writeSessionChallenge(key, runtimeState.activeChallenge);
  }
}

export function renderChallengeBanner(challenge) {
  if (!challenge || challenge.dismissed || typeof document === 'undefined') return null;
  const livesBar = $id('fa-lives-bar');
  let anchorParent = null;
  let anchorBefore = null;
  if (livesBar && livesBar.parentNode && typeof livesBar.parentNode.insertBefore === 'function') {
    anchorParent = livesBar.parentNode;
    anchorBefore = livesBar;
  } else if (typeof document.querySelector === 'function') {
    const mainEl = document.querySelector('main');
    if (mainEl && typeof mainEl.insertBefore === 'function') {
      anchorParent = mainEl;
      const firstSec = mainEl.querySelector?.('section');
      anchorBefore =
        firstSec && firstSec.parentNode === mainEl ? firstSec.nextSibling : mainEl.firstChild;
    }
  }
  if (!anchorParent) return null;

  const isEs = isSpanishLocale();
  const lang = isEs ? 'es' : 'en';
  const safeName = challenge.name ? escapeStatsHtml(challenge.name) : '';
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
  const msgText = safeName
    ? _tKey(
        'challenge_banner_named',
        isEs
          ? `${safeName} te retó · Supera ${challenge.score}/${challenge.maxScore} (${challenge.lives} ❤️)`
          : `${safeName} challenged you · Beat ${challenge.score}/${challenge.maxScore} (${challenge.lives} ❤️)`,
        {
          name: safeName,
          score: challenge.score,
          maxScore: challenge.maxScore,
          lives: challenge.lives,
        },
        lang
      )
    : _tKey(
        'challenge_banner_anon',
        isEs
          ? `Reto de amigo · Supera ${challenge.score}/${challenge.maxScore} (${challenge.lives} ❤️)`
          : `Friend Challenge · Beat ${challenge.score}/${challenge.maxScore} (${challenge.lives} ❤️)`,
        { score: challenge.score, maxScore: challenge.maxScore, lives: challenge.lives },
        lang
      );

  let banner = $id('fa-challenge-banner');
  if (!banner) {
    banner = $el('div');
    banner.id = 'fa-challenge-banner';
    banner.setAttribute?.('role', 'region');
    anchorParent.insertBefore(banner, anchorBefore || null);
  }
  banner.classList?.remove('hidden');
  banner.setAttribute?.('aria-label', bannerLabel);
  banner.innerHTML =
    `<div class="fa-challenge-banner-body">` +
    `<span class="material-symbols-outlined fa-challenge-banner-icon" aria-hidden="true">emoji_events</span>` +
    `<span class="fa-challenge-banner-text">${msgText}</span>` +
    `</div>` +
    `<button id="fa-challenge-dismiss-btn" type="button" class="fa-challenge-dismiss-btn" aria-label="${escapeStatsHtml(dismissLabel)}">` +
    `<span class="material-symbols-outlined" aria-hidden="true">close</span>` +
    `</button>`;

  const dismissBtn =
    $id('fa-challenge-dismiss-btn') || banner.querySelector?.('#fa-challenge-dismiss-btn');
  if (dismissBtn) {
    dismissBtn.onclick = () => dismissChallengeBanner();
  }
  return banner;
}

export function initChallenge() {
  if (typeof window === 'undefined' || !window.location) return null;
  const meta = getActiveGameMetadata();
  const isGamePage =
    Boolean(meta.gameId && meta.gameId !== 'lobby') &&
    GAMES_REGISTRY.some((g) => g.id === meta.gameId);
  if (!isGamePage) {
    runtimeState.activeChallenge = null;
    return null;
  }

  const key = getChallengeSessionKey(meta.gameId, meta.puzzleNum);
  let rawParam = null;
  try {
    const hash = (window.location.hash || '').replace(/^#/, '');
    if (hash) {
      const hashParams = new URLSearchParams(hash);
      if (hashParams.has('c')) rawParam = hashParams.get('c');
    }
  } catch (_) {}
  if (rawParam === null) {
    try {
      const params = new URLSearchParams(window.location.search || '');
      if (params.has('c')) rawParam = params.get('c');
    } catch (_) {}
  }

  if (rawParam !== null) {
    const decoded = decodeChallengePayload(rawParam);
    if (!decoded) {
      runtimeState.activeChallenge = null;
      return null;
    }
    const existing = readSessionChallenge(key);
    const isSameAsStored =
      existing &&
      existing.score === decoded.score &&
      existing.maxScore === decoded.maxScore &&
      existing.lives === decoded.lives &&
      existing.outcome === decoded.outcome &&
      existing.name === decoded.name;
    const record = Object.assign(decoded, {
      gameId: meta.gameId,
      puzzleNum: meta.puzzleNum,
      dismissed: isSameAsStored ? existing.dismissed : false,
    });
    runtimeState.activeChallenge = record;
    writeSessionChallenge(key, record);
    renderChallengeBanner(record);
    if (!isSameAsStored && FootyConsent.getConsent() === 'granted') {
      trackEvent('challenge_link_opened', {
        gameId: meta.gameId,
        puzzleNum: meta.puzzleNum,
        score: decoded.score,
        maxScore: decoded.maxScore,
        lives: decoded.lives,
        outcome: decoded.outcome,
      });
    }
    return record;
  }

  const stored = readSessionChallenge(key);
  if (stored) {
    runtimeState.activeChallenge = stored;
    renderChallengeBanner(stored);
    return stored;
  }

  runtimeState.activeChallenge = null;
  return null;
}
