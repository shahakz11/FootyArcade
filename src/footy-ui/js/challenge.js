// Stateless URL challenge links, arrival banner, head-to-head comparison, and display-name storage
import { $id, $el, isSpanishLocale, _tKey, escapeStatsHtml } from './core.js';
import { runtimeState } from './state.js';
import { GAMES_REGISTRY } from './registry.js';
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
const LOWER_IS_BETTER_GAMES = new Set(['club_connect']);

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
  if (!isValidStats(parsed.s, parsed.m, parsed.l)) return null;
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
  let diff;
  if (LOWER_IS_BETTER_GAMES.has(gameId)) {
    const winRank = (res) => {
      if (res.outcome === 'win' || res.outcome === 'w') return 1;
      if (res.outcome === 'loss' || res.outcome === 'l') return 0;
      if (typeof res.won === 'boolean') return res.won ? 1 : 0;
      return null;
    };
    const pWin = winRank(playerResult);
    const cWin = winRank(challenge);
    const winDiff = pWin !== null && cWin !== null ? pWin - cWin : 0;
    diff = winDiff || cScore - pScore || pLives - cLives;
  } else {
    diff = pScore - cScore || pLives - cLives;
  }
  const verdict = diff > 0 ? 'win' : diff < 0 ? 'loss' : 'tie';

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

export function getActiveChallenge(gameId, puzzleNum) {
  const meta = getActiveGameMetadata();
  const gId = gameId || meta.gameId;
  const pNum = puzzleNum != null ? Number(puzzleNum) : meta.puzzleNum;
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

export function syncChallengePuzzleNum(puzzleNum, gameId) {
  const meta = getActiveGameMetadata();
  const gId = gameId || meta.gameId;
  const pNum = puzzleNum != null ? Number(puzzleNum) : meta.puzzleNum;
  if (!gId || gId === 'lobby' || !pNum) return runtimeState.activeChallenge || null;

  const newKey = getChallengeSessionKey(gId, pNum);
  const current = runtimeState.activeChallenge;
  if (current && current.gameId === gId) {
    if (current.puzzleNum !== pNum) {
      const prevKey = getChallengeSessionKey(gId, current.puzzleNum);
      if (prevKey && prevKey !== newKey) {
        try {
          sessionStorage.removeItem(prevKey);
        } catch (_) {}
      }
      const existing = readSessionChallenge(newKey);
      const isSameAsStored =
        existing &&
        ['score', 'maxScore', 'lives', 'outcome', 'name'].every((f) => existing[f] === current[f]);
      current.puzzleNum = pNum;
      if (isSameAsStored && existing.dismissed) {
        current.dismissed = true;
        const banner = $id('fa-challenge-banner');
        if (banner) {
          if (typeof banner.remove === 'function') banner.remove();
          else banner.classList?.add('hidden');
        }
      }
      writeSessionChallenge(newKey, current);
    }
    return current;
  }

  const stored = readSessionChallenge(newKey);
  if (stored) {
    runtimeState.activeChallenge = stored;
    renderChallengeBanner(stored);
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
    const wasDismissed = runtimeState.activeChallenge.dismissed;
    runtimeState.activeChallenge.dismissed = true;
    const key = getChallengeSessionKey(
      runtimeState.activeChallenge.gameId,
      runtimeState.activeChallenge.puzzleNum
    );
    writeSessionChallenge(key, runtimeState.activeChallenge);
    if (!wasDismissed) {
      trackEvent('challenge_banner_dismissed', {
        gameId: runtimeState.activeChallenge.gameId,
        puzzleNum: runtimeState.activeChallenge.puzzleNum,
      });
    }
  }
}

export function renderChallengeBanner(challenge) {
  if (!challenge || challenge.dismissed || typeof document === 'undefined') return null;
  const livesBar = $id('fa-lives-bar');
  const mainEl = !livesBar?.parentNode?.insertBefore ? document.querySelector?.('main') : null;
  const anchorParent = livesBar?.parentNode?.insertBefore
    ? livesBar.parentNode
    : mainEl?.insertBefore
      ? mainEl
      : null;
  if (!anchorParent) return null;
  const firstSec = mainEl?.querySelector?.('section');
  const anchorBefore =
    anchorParent === livesBar?.parentNode
      ? livesBar
      : firstSec?.parentNode === mainEl
        ? firstSec.nextSibling
        : mainEl.firstChild;

  const isEs = isSpanishLocale();
  const lang = isEs ? 'es' : 'en';
  const { score, maxScore, lives, name } = challenge;
  const safeName = name ? escapeStatsHtml(name) : '';
  const statsStr = `${score}/${maxScore} (${lives} ❤️)`;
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
          ? `${safeName} te retó · Supera ${statsStr}`
          : `${safeName} challenged you · Beat ${statsStr}`,
        { name: safeName, score, maxScore, lives },
        lang
      )
    : _tKey(
        'challenge_banner_anon',
        isEs ? `Reto de amigo · Supera ${statsStr}` : `Friend Challenge · Beat ${statsStr}`,
        { score, maxScore, lives },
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
    const { hash = '', search = '' } = window.location;
    rawParam =
      new URLSearchParams(hash.replace('#', '')).get('c') ?? new URLSearchParams(search).get('c');
  } catch (_) {}

  if (rawParam !== null) {
    const decoded = decodeChallengePayload(rawParam);
    if (!decoded) {
      runtimeState.activeChallenge = null;
      trackEvent('challenge_link_invalid', {
        gameId: meta.gameId,
        puzzleNum: meta.puzzleNum,
      });
      return null;
    }
    const existing = readSessionChallenge(key);
    const isSameAsStored =
      existing &&
      ['score', 'maxScore', 'lives', 'outcome', 'name'].every((f) => existing[f] === decoded[f]);
    const record = Object.assign(decoded, {
      gameId: meta.gameId,
      puzzleNum: meta.puzzleNum,
      dismissed: isSameAsStored ? existing.dismissed : false,
    });
    runtimeState.activeChallenge = record;
    writeSessionChallenge(key, record);
    renderChallengeBanner(record);
    if (!isSameAsStored) {
      trackEvent('challenge_link_opened', {
        gameId: meta.gameId,
        puzzleNum: meta.puzzleNum,
        extraDetails: `challenger_score: ${decoded.score}/${decoded.maxScore} | challenger_lives: ${decoded.lives} | challenger_outcome: ${decoded.outcome}`,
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
