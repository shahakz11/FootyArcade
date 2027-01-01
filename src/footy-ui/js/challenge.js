// Stateless URL challenge links, arrival banner, head-to-head comparison, and display-name storage
import '../css/lazy-tokens.css';
import '../css/modals.css';
import '../css/modal-shell.css';
import '../css/challenge.css';
import {
  $id,
  $el,
  FEEDBACK_WEBHOOK_URL,
  getLocale,
  getLocalePrefix,
  _tKey,
  escapeStatsHtml,
  faIconSvg,
  formatSolveTime,
  ICON_EMOJI_EVENTS,
  ICON_CLOSE,
  isPendingLeagueLoad,
} from './core.js';
import { ICON_DOWNLOAD, ICON_WARNING, ICON_ROTATE_RIGHT, ICON_LEADERBOARD } from './lazy-utils.js';
import { fetchGasJson } from './gas-client.js';

const _CH_ICON_CHAT = 'M21 12a8.5 8.5 0 0 1-12 7.5L3 21l1.5-6A8.5 8.5 0 1 1 21 12';
const _CH_ICON_LINK =
  'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 6a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2';
const _CH_ICON_SHARE =
  'M18 5a3 3 0 1 0 0 .01M6 12a3 3 0 1 0 0 .01M18 19a3 3 0 1 0 0 .01M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98';
const _CH_ICON_CHEVRON_DOWN = 'm6 9 6 6 6-6';
import { runtimeState } from './state.js';
import { GAMES_REGISTRY, getGameDisplayName } from './registry.js';
import { FootyDialog, preserveFocusOnRemoval, setFieldInvalid } from './dialog.js';
import { toast } from './notifications.js';
import {
  getActiveGameMetadata,
  readRawChallengeParam,
  readRawOpenChallengeParam,
  trackEvent,
} from './analytics.js';
import { FootyDailyProgress } from './daily-progress.js';
import { appendSocialUtm, copyTextWithFallback, openExternalPopup } from './share-transport.js';

import {
  isValidStats,
  sanitizeChallengeName,
  getChallengeName,
  setChallengeName,
  encodeChallengePayload,
  decodeChallengePayload,
} from './challenge-codec.js';
export {
  CHALLENGE_SCHEMA_VERSION,
  CHALLENGE_NAME_STORAGE_KEY,
  sanitizeChallengeName,
  getChallengeName,
  setChallengeName,
  encodeChallengePayload,
  decodeChallengePayload,
} from './challenge-codec.js';

const CHALLENGE_SESSION_PREFIX = 'fa_challenge_';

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
  const resolvedLang = lang || getLocale();
  const mode = getChallengeModeMeta(gameId);
  const normOutcome = String(outcome || '')
    .trim()
    .toLowerCase();
  const isLoss = normOutcome === 'loss' || normOutcome === 'l';
  const showLives = mode.hasLives && !isLoss;
  const isLowerLoss = mode.lowerIsBetter && isLoss;
  const scoreRatio = `${score}/${maxScore}`;

  let scoreText;
  if (isLowerLoss) {
    scoreText = _tKey('outcome_missed', 'Missed', {}, resolvedLang);
  } else if (mode.lowerIsBetter) {
    scoreText = _tKey('ch_clues', `${scoreRatio} clues`, { score, maxScore }, resolvedLang);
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

function _resolveChallengeOutcome(entry) {
  const o = String(entry?.outcome || '').toLowerCase();
  if (o === 'win' || o === 'w') return 'win';
  if (o === 'partial' || o === 'p') return 'partial';
  if (o === 'loss' || o === 'l') return 'loss';
  if (typeof entry?.won === 'boolean') return entry.won ? 'win' : 'loss';
  return '';
}

function _ocOutcomeRank(entry) {
  const o = _resolveChallengeOutcome(entry);
  if (o === 'win') return 2;
  if (o === 'partial') return 1;
  if (o === 'loss') return 0;
  return 1;
}

function _buildChallengeMetricTuple(entry, lowerIsBetter) {
  const outcome = _resolveChallengeOutcome(entry);
  const outcomeRank = _ocOutcomeRank(entry);
  const score = Number.isFinite(Number(entry?.score)) ? Number(entry.score) : 0;
  const lives =
    entry?.lives != null && Number.isFinite(Number(entry.lives)) ? Number(entry.lives) : 0;
  const rarity =
    entry?.rarityScore != null &&
    entry.rarityScore !== '' &&
    Number.isFinite(Number(entry.rarityScore))
      ? Number(entry.rarityScore)
      : null;
  const timeSec =
    entry?.solveTimeSec != null &&
    entry.solveTimeSec !== '' &&
    Number.isFinite(Number(entry.solveTimeSec)) &&
    Number(entry.solveTimeSec) > 0
      ? Math.round(Number(entry.solveTimeSec))
      : null;
  return { outcome, outcomeRank, score, lives, rarity, timeSec, lowerIsBetter };
}

function _compareNullableAsc(a, b) {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

// Unified strict weak ordering comparator:
// returns { diff, tieBreaker } where diff < 0 means `a` ranks ahead of `b`.
function _compareChallengeTuples(a, b) {
  if (a.lowerIsBetter) {
    if (a.outcomeRank !== b.outcomeRank) {
      return { diff: b.outcomeRank - a.outcomeRank, tieBreaker: null };
    }
    if (a.outcomeRank === 0 && b.outcomeRank === 0) {
      return { diff: 0, tieBreaker: null };
    }
    if (a.score !== b.score) {
      return { diff: a.score - b.score, tieBreaker: null };
    }
  } else {
    if (a.score !== b.score) return { diff: b.score - a.score, tieBreaker: null };
    if (a.outcomeRank !== b.outcomeRank) {
      return { diff: b.outcomeRank - a.outcomeRank, tieBreaker: null };
    }
    if (a.outcomeRank === 0 && b.outcomeRank === 0) {
      return { diff: 0, tieBreaker: null };
    }
  }
  if (a.lives !== b.lives) return { diff: b.lives - a.lives, tieBreaker: null };
  const rarityDiff = _compareNullableAsc(a.rarity, b.rarity);
  if (rarityDiff !== 0) return { diff: rarityDiff, tieBreaker: 'rarity' };
  const timeDiff = _compareNullableAsc(a.timeSec, b.timeSec);
  if (timeDiff !== 0) return { diff: timeDiff, tieBreaker: 'time' };
  return { diff: 0, tieBreaker: null };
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
  const pTuple = _buildChallengeMetricTuple(playerResult, mode.lowerIsBetter);
  const cTuple = _buildChallengeMetricTuple(challenge, mode.lowerIsBetter);
  const cmp = _compareChallengeTuples(pTuple, cTuple);
  const verdict = cmp.diff < 0 ? 'win' : cmp.diff > 0 ? 'loss' : 'tie';

  const res = {
    verdict,
    gameId,
    playerScore: pScore,
    playerLives: pLives,
    playerOutcome: pTuple.outcome,
    challengerScore: cScore,
    challengerLives: cLives,
    challengerOutcome: cTuple.outcome,
    maxScore: challenge.maxScore,
    challengerName: challenge.name || '',
  };
  if (pTuple.rarity !== null) res.playerRarity = pTuple.rarity;
  if (cTuple.rarity !== null) res.challengerRarity = cTuple.rarity;
  if (pTuple.timeSec !== null) res.playerTimeSec = pTuple.timeSec;
  if (cTuple.timeSec !== null) res.challengerTimeSec = cTuple.timeSec;
  if (cmp.tieBreaker) res.tieBreaker = cmp.tieBreaker;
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

function _getChallengeBannerFallbackTargets(excludeEl) {
  const targets = ['#guess-input'];
  if (typeof document === 'undefined') return targets;
  for (const root of [
    document.querySelector?.('main'),
    document.querySelector?.('header'),
    document.body,
  ]) {
    const el =
      root && FootyDialog.getFocusableElements(root).find((c) => !excludeEl?.contains?.(c));
    if (el && !targets.includes(el)) targets.push(el);
  }
  return targets;
}

function _removeChallengeBanner(banner) {
  if (!banner) return;
  preserveFocusOnRemoval(
    banner,
    () => {
      banner.remove ? banner.remove() : banner.classList?.add('hidden');
    },
    {
      container: banner,
      fallbackSelectors: _getChallengeBannerFallbackTargets(banner),
    }
  );
}

function _focusOpenChallengeView(target) {
  const modal = $id('fa-open-challenge-modal');
  if (modal && FootyDialog.isOpen(modal)) {
    FootyDialog.focusView(modal, target);
  }
}

export function dismissChallengeBanner() {
  const b = $id('fa-challenge-banner');
  const isVisible = Boolean(b && !b.classList?.contains('hidden'));
  const wasOpenBanner = Boolean(isVisible && b.classList?.contains('fa-challenge-banner--open'));
  const wasMismatchBanner = Boolean(
    isVisible && b.classList?.contains('fa-challenge-banner--mismatch')
  );
  const wasInvalidBanner = Boolean(
    isVisible && !wasMismatchBanner && b.classList?.contains('fa-challenge-banner--invalid')
  );
  const bannerChallengeId =
    b?.getAttribute?.('data-challenge-id') ||
    (wasOpenBanner ? runtimeState.activeOpenChallenge?.id : '') ||
    '';
  if (b) {
    if (wasInvalidBanner || wasMismatchBanner) {
      b.classList?.remove('fa-challenge-banner--invalid');
    }
    if (wasOpenBanner) b.classList?.remove('fa-challenge-banner--open');
    if (wasMismatchBanner) b.classList?.remove('fa-challenge-banner--mismatch');
    b.removeAttribute?.('data-challenge-id');
    _removeChallengeBanner(b);
  }
  const meta = getActiveGameMetadata();
  if (wasOpenBanner || wasMismatchBanner) {
    trackEvent('challenge_banner_dismissed', {
      gameId: meta.gameId,
      puzzleNum: meta.puzzleNum,
      ...(bannerChallengeId ? { challenge_id: bannerChallengeId } : {}),
      extraDetails: wasMismatchBanner
        ? `invalid: true | mismatch: true${bannerChallengeId ? ` | challenge_id: ${bannerChallengeId}` : ''}`
        : `link_type: open_challenge${bannerChallengeId ? ` | challenge_id: ${bannerChallengeId}` : ''}`,
    });
    return;
  }
  const active = runtimeState.activeChallenge;
  if (!active) {
    if (wasInvalidBanner) {
      trackEvent('challenge_banner_dismissed', {
        gameId: meta.gameId,
        puzzleNum: meta.puzzleNum,
        extraDetails: 'invalid: true',
      });
    }
    return;
  }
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

  const lang = getLocale();
  const bannerLabel = _tKey('ch_inv_aria', 'Invalid challenge link', {}, lang);
  const dismissLabel = _tKey('challenge_dismiss_aria', 'Dismiss challenge', {}, lang);
  const msgText = _tKey(
    'ch_inv_msg',
    'This challenge link is invalid or expired — play today’s puzzle solo!',
    {},
    lang
  );

  let banner = $id('fa-challenge-banner');
  if (!banner) {
    banner = $el('div');
    banner.id = 'fa-challenge-banner';
    mount.anchorParent.insertBefore(banner, mount.anchorBefore || null);
  }
  banner.classList?.remove('hidden', 'fa-challenge-banner--open', 'fa-challenge-banner--mismatch');
  banner.classList?.add('fa-challenge-banner--invalid');
  banner.removeAttribute?.('data-challenge-id');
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
  if (readRawOpenChallengeParam() !== null || runtimeState.activeOpenChallenge) return null;
  const mount = resolveChallengeBannerMount();
  if (!mount) return null;

  const lang = getLocale();
  const { score, maxScore, lives, name, outcome } = challenge;
  const gameId = challenge.gameId || getActiveGameMetadata().gameId || '';
  const safeName = name ? escapeStatsHtml(name) : '';
  const formatted = formatChallengeStats({ gameId, score, maxScore, lives, outcome, lang });
  const bannerLabel = _tKey('challenge_banner_aria', 'Friend challenge', {}, lang);
  const dismissLabel = _tKey('challenge_dismiss_aria', 'Dismiss challenge', {}, lang);
  const targetClause = formatted.isLowerLoss
    ? _tKey('ch_miss_cta', 'Missed — solve to win', {}, lang)
    : _tKey('ch_beat', `Beat ${formatted.bannerTarget}`, { stats: formatted.bannerTarget }, lang);
  const msgText = safeName
    ? _tKey(
        'challenge_banner_named',
        `${safeName} challenged you · ${targetClause}`,
        { name: safeName, stats: targetClause, score, maxScore, lives },
        lang
      )
    : _tKey(
        'challenge_banner_anon',
        `Friend Challenge · ${targetClause}`,
        { stats: targetClause, score, maxScore, lives },
        lang
      );

  let banner = $id('fa-challenge-banner');
  if (!banner) {
    banner = $el('div');
    banner.id = 'fa-challenge-banner';
    mount.anchorParent.insertBefore(banner, mount.anchorBefore || null);
  }
  banner.classList?.remove(
    'hidden',
    'fa-challenge-banner--invalid',
    'fa-challenge-banner--open',
    'fa-challenge-banner--mismatch'
  );
  banner.removeAttribute?.('data-challenge-id');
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
  if (readRawOpenChallengeParam() !== null) {
    runtimeState.activeChallenge = null;
    return null;
  }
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
    const gameMismatch = Boolean(decoded.gameId && meta.gameId && decoded.gameId !== meta.gameId);
    const puzzleMismatch = Boolean(
      decoded.puzzleNum && meta.puzzleNum && Number(decoded.puzzleNum) !== Number(meta.puzzleNum)
    );
    if (gameMismatch || puzzleMismatch) {
      runtimeState.activeChallenge = null;
      renderInvalidChallengeBanner();
      trackEvent('challenge_link_invalid', {
        gameId: meta.gameId,
        puzzleNum: meta.puzzleNum,
        extraDetails: gameMismatch ? 'reason: game_mismatch' : 'reason: puzzle_mismatch',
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
      const t = decoded.solveTimeSec;
      const hasT = Number.isFinite(t) && t > 0;
      trackEvent('challenge_link_opened', {
        gameId: meta.gameId,
        puzzleNum: meta.puzzleNum,
        ...(hasR && { challenger_rarity: r }),
        ...(hasT && { challenger_solve_time_sec: t }),
        extraDetails: `challenger_score: ${decoded.score}/${decoded.maxScore} | challenger_lives: ${decoded.lives} | challenger_outcome: ${decoded.outcome}${hasR ? ` | challenger_rarity: ${r}` : ''}${hasT ? ` | challenger_solve_time_sec: ${t}` : ''}`,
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
const OPEN_CHALLENGE_JOIN_TRACKED_PREFIX = 'fa_oc_join_tracked_';
const OPEN_CHALLENGE_SCOPE_PREFIX = 'fa_oc_scope_';
const _trackedOpenChallengeJoins = new Set();
let _fallbackParticipantId = '';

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
  let storageAvailable = true;
  try {
    const existing = localStorage.getItem(OPEN_CHALLENGE_PARTICIPANT_KEY);
    if (existing && /^[a-zA-Z0-9_-]{6,64}$/.test(existing)) return existing;
  } catch (_) {
    storageAvailable = false;
  }
  if (!storageAvailable && _fallbackParticipantId) {
    return _fallbackParticipantId;
  }
  const generated =
    'p_' +
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 10) + Date.now().toString(36));
  try {
    localStorage.setItem(OPEN_CHALLENGE_PARTICIPANT_KEY, generated);
  } catch (_) {
    _fallbackParticipantId = generated;
  }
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

function _pruneJoinedOpenChallenges(keepKey, maxEntries = 25) {
  try {
    const keys = [];
    if (typeof localStorage.length === 'number' && typeof localStorage.key === 'function') {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (typeof k === 'string' && k.startsWith(OPEN_CHALLENGE_JOINED_PREFIX)) keys.push(k);
      }
    } else {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith(OPEN_CHALLENGE_JOINED_PREFIX)) keys.push(k);
      }
    }
    if (keys.length <= maxEntries) return;
    const evictable = [];
    for (const k of keys) {
      if (k === keepKey) continue;
      let parsed = null;
      try {
        const raw = localStorage.getItem(k);
        parsed = raw ? JSON.parse(raw) : null;
      } catch (_) {}
      if (parsed && parsed.syncStatus === 'pending_sync') continue;
      evictable.push({ key: k, ts: String(parsed?.joinedAt || '') });
    }
    evictable.sort((a, b) => a.ts.localeCompare(b.ts));
    const excess = keys.length - maxEntries;
    for (let i = 0; i < excess && i < evictable.length; i++) {
      localStorage.removeItem(evictable[i].key);
    }
  } catch (_) {}
}

function _writeJoinedOpenChallenge(challengeId, data) {
  if (!challengeId || !data) return;
  try {
    const key = OPEN_CHALLENGE_JOINED_PREFIX + challengeId;
    localStorage.setItem(key, JSON.stringify(data));
    _pruneJoinedOpenChallenges(key, 25);
  } catch (_) {}
}

function _getOpenChallengeJoinKey(challengeId, participantId) {
  const id = normalizeOpenChallengeId(challengeId);
  const pid = String(participantId || '').trim();
  return id && pid ? `${id}:${pid}` : '';
}

function _hasTrackedOpenChallengeJoin(challengeId, participantId, joined = null) {
  const key = _getOpenChallengeJoinKey(challengeId, participantId);
  if (!key) return false;
  if (_trackedOpenChallengeJoins.has(key)) return true;
  const record = joined || _readJoinedOpenChallenge(challengeId);
  if (record?.joinTracked && (!record.participantId || record.participantId === participantId)) {
    return true;
  }
  try {
    if (
      typeof sessionStorage !== 'undefined' &&
      sessionStorage.getItem(OPEN_CHALLENGE_JOIN_TRACKED_PREFIX + key) === '1'
    ) {
      return true;
    }
  } catch (_) {}
  return false;
}

function _markTrackedOpenChallengeJoin(challengeId, participantId) {
  const key = _getOpenChallengeJoinKey(challengeId, participantId);
  if (!key) return;
  _trackedOpenChallengeJoins.add(key);
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(OPEN_CHALLENGE_JOIN_TRACKED_PREFIX + key, '1');
    }
  } catch (_) {}
}

function _trackOpenChallengeJoined(challenge, opts = {}) {
  const id = normalizeOpenChallengeId(challenge?.id || opts.challengeId);
  if (!id) return false;
  const joined = opts.joined !== undefined ? opts.joined : _readJoinedOpenChallenge(id);
  const participantId =
    opts.participantId || joined?.participantId || getOpenChallengeParticipantId();
  if (!participantId) return false;
  if (joined?.isCreator || _isOpenChallengeCreator(challenge, participantId)) {
    return false;
  }
  if (_hasTrackedOpenChallengeJoin(id, participantId, joined)) {
    return false;
  }
  const joinSurface = String(opts.joinSurface || 'pre_game_modal').trim() || 'pre_game_modal';
  const meta = getActiveGameMetadata();
  const gameId = challenge?.gameId || opts.gameId || meta.gameId || '';
  const puzzleNum =
    challenge?.puzzleNum != null
      ? Number(challenge.puzzleNum)
      : opts.puzzleNum != null
        ? Number(opts.puzzleNum)
        : Number(meta.puzzleNum) || 0;
  const extraParts = [`challenge_id: ${id}`, `join_surface: ${joinSurface}`];
  if (typeof opts.autoSubmit === 'boolean') {
    extraParts.push(`auto_submit: ${opts.autoSubmit}`);
  }
  _markTrackedOpenChallengeJoin(id, participantId);
  trackEvent('open_challenge_joined', {
    gameId,
    puzzleNum,
    challenge_id: id,
    join_surface: joinSurface,
    extraDetails: extraParts.join(' | '),
  });
  return true;
}

function _getOpenChallengeScopeKey(gameId, puzzleNum, leagueSlug = '') {
  if (!gameId || gameId === 'lobby') return '';
  const slug = normSlug(leagueSlug);
  return `${OPEN_CHALLENGE_SCOPE_PREFIX}${gameId}${slug ? `_league_${slug}` : ''}_${puzzleNum || 0}`;
}

function _rematchParentScopeMatches(scopeA, gameId, puzzleNum, leagueSlug) {
  if (!scopeA || !gameId || gameId === 'lobby') return false;
  const gA = String(scopeA.gameId || '')
    .trim()
    .toLowerCase();
  const gB = String(gameId || '')
    .trim()
    .toLowerCase();
  if (!gA || gA !== gB) return false;
  if (normSlug(scopeA.leagueSlug) !== normSlug(leagueSlug)) return false;
  const pA = Number(scopeA.puzzleNum) || 0;
  const pB = Number(puzzleNum) || 0;
  return pA === 0 || pB === 0 || pA === pB;
}

function _setScopedRematchParentId(gameId, puzzleNum, leagueSlug, parentChallengeId) {
  const safeParentId = normalizeOpenChallengeId(parentChallengeId);
  if (!gameId || gameId === 'lobby' || !safeParentId) return '';
  runtimeState.pendingRematchParent = {
    gameId: String(gameId).trim().toLowerCase(),
    puzzleNum: Number(puzzleNum) || 0,
    leagueSlug: normSlug(leagueSlug),
    parentChallengeId: safeParentId,
    cleared: false,
  };
  return safeParentId;
}

function _clearScopedRematchParentId(gameId, puzzleNum, leagueSlug) {
  if (!gameId || gameId === 'lobby') return;
  runtimeState.pendingRematchParent = {
    gameId: String(gameId).trim().toLowerCase(),
    puzzleNum: Number(puzzleNum) || 0,
    leagueSlug: normSlug(leagueSlug),
    parentChallengeId: '',
    cleared: true,
  };
}

function _resolveScopedRematchParentId(gameId, puzzleNum, leagueSlug, explicitParentId) {
  const explicit = normalizeOpenChallengeId(explicitParentId);
  if (explicit) return explicit;
  const retained = runtimeState.pendingRematchParent;
  if (retained && _rematchParentScopeMatches(retained, gameId, puzzleNum, leagueSlug)) {
    return retained.cleared ? '' : normalizeOpenChallengeId(retained.parentChallengeId);
  }
  if (typeof window !== 'undefined' && window.location?.search) {
    const meta = getActiveGameMetadata();
    if (
      !meta.gameId ||
      meta.gameId === 'lobby' ||
      _rematchParentScopeMatches(meta, gameId, puzzleNum, leagueSlug)
    ) {
      const fromUrl = normalizeOpenChallengeId(
        new URLSearchParams(window.location.search).get('oc_parent') || ''
      );
      if (fromUrl) {
        _setScopedRematchParentId(gameId, puzzleNum, leagueSlug, fromUrl);
        return fromUrl;
      }
    }
  }
  return '';
}

function _setScopeOpenChallengeId(gameId, puzzleNum, leagueSlug, challengeId) {
  const key = _getOpenChallengeScopeKey(gameId, puzzleNum, leagueSlug);
  if (!key || !challengeId) return;
  _clearScopedRematchParentId(gameId, puzzleNum, leagueSlug);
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

function _resolveLeagueMatchId(gameId, optsMatchId) {
  if (optsMatchId != null && String(optsMatchId).trim()) return String(optsMatchId).trim();
  const loc = typeof window !== 'undefined' ? window.location : null;
  if (loc?.search) {
    const fromQuery = (new URLSearchParams(loc.search).get('match') || '').trim();
    if (fromQuery) return fromQuery;
  }
  const activeLeague = typeof window !== 'undefined' ? window.FootyLeagueMode?.active : null;
  if (
    gameId === 'linem_up' &&
    activeLeague?.matchId &&
    (!activeLeague.gameId || activeLeague.gameId === 'linem_up')
  ) {
    return String(activeLeague.matchId).trim();
  }
  return '';
}

export function buildOpenChallengeUrl(challengeId, opts = {}) {
  const id = normalizeOpenChallengeId(challengeId);
  if (!id) return '';
  const meta = getActiveGameMetadata();
  const loc = typeof window !== 'undefined' ? window.location : null;
  const isLocalHost = Boolean(loc && /^(?:localhost|127\.0\.0\.1)$/i.test(loc.hostname || ''));
  const localParams = isLocalHost && loc?.search ? new URLSearchParams(loc.search) : null;
  const rawLocalP = localParams?.get('p');
  const localP = rawLocalP && /^\d+$/.test(rawLocalP) ? Number(rawLocalP) : 0;
  const gameId = opts.gameId || meta.gameId || '';
  const puzzleNum =
    opts.puzzleNum != null
      ? Number(opts.puzzleNum)
      : Number.isInteger(meta.puzzleNum) && meta.puzzleNum > 0
        ? meta.puzzleNum
        : localP;
  const leagueSlug = normSlug(
    opts.leagueSlug !== undefined
      ? opts.leagueSlug
      : meta.leagueSlug || (localParams ? localParams.get('league') || '' : '')
  );
  const origin = isLocalHost && loc.origin ? loc.origin : 'https://playmaker.best';
  const pathLangMatch = (loc?.pathname || '').match(/^\/([a-z]{2})(?:\/|$)/i);
  const langPrefix = `${
    opts.lang
      ? getLocalePrefix(opts.lang)
      : pathLangMatch
        ? `/${pathLangMatch[1].toLowerCase()}`
        : getLocalePrefix()
  }/`;
  const leagueMatch =
    gameId === 'linem_up'
      ? opts.matchId !== undefined
        ? String(opts.matchId || '').trim()
        : _resolveLeagueMatchId(gameId, '')
      : '';

  let target;
  if (gameId && leagueSlug) {
    target = new URL(`${langPrefix}games/${gameId}.html`, origin);
    target.searchParams.set('league', leagueSlug);
    if (leagueMatch) {
      target.searchParams.set('match', leagueMatch);
    } else if (Number.isInteger(puzzleNum) && puzzleNum > 0) {
      target.searchParams.set('p', String(puzzleNum));
    }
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
  const urlStr = target.toString();
  if (opts.utmSource) {
    return appendSocialUtm(urlStr, {
      utmSource: opts.utmSource,
      utmMedium: opts.utmMedium || 'social_share',
      utmCampaign: opts.utmCampaign || 'open_challenge',
    });
  }
  return urlStr;
}

export function rankOpenChallengeEntries(entries, gameId = '') {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const mode = getChallengeModeMeta(gameId);
  const enriched = entries.map((entry, idx) => ({
    entry,
    idx,
    tuple: _buildChallengeMetricTuple(entry, mode.lowerIsBetter),
    ts: entry?.submittedAt ? Date.parse(entry.submittedAt) || 0 : 0,
  }));

  enriched.sort((a, b) => {
    const cmp = _compareChallengeTuples(a.tuple, b.tuple).diff;
    if (cmp !== 0) return cmp;
    if (a.ts !== b.ts) return a.ts - b.ts;
    return a.idx - b.idx;
  });

  let currentRank = 1;
  return enriched.map((item, i) => {
    if (i > 0) {
      const prev = enriched[i - 1];
      if (_compareChallengeTuples(prev.tuple, item.tuple).diff !== 0) {
        currentRank = i + 1;
      }
    }
    return Object.assign({}, item.entry, { rank: currentRank });
  });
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

const _ocT = (k, en, es, v, pt) => {
  const lang = getLocale();
  const fb = lang === 'pt' ? pt || en : lang === 'es' ? es : en;
  return _tKey(k, fb, v || {}, lang);
};

const _ocCopyFailMsg = () =>
  _ocT(
    'oc_copy_failed',
    'Could not copy link automatically.',
    'No se pudo copiar el enlace automáticamente.',
    null,
    'Não foi possível copiar o link automaticamente.'
  );

const _ocCreateFailMsg = () =>
  _ocT(
    'oc_create_failed',
    "Couldn't create your Open Challenge right now. Check your connection and try again.",
    'No pudimos crear tu Reto Abierto ahora mismo. Comprueba tu conexión e inténtalo de nuevo.',
    null,
    'Não foi possível criar seu Desafio Aberto agora. Verifique sua conexão e tente novamente.'
  );

const _ocSubmitUnsyncedMsg = () =>
  _ocT(
    'oc_submit_unsynced',
    "Score saved on this device, but couldn't sync to the live leaderboard right now.",
    'Puntuación guardada en este dispositivo, pero no se pudo sincronizar con la clasificación en vivo.',
    null,
    'Pontuação salva neste dispositivo, mas não foi possível sincronizar com o ranking ao vivo agora.'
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

function _ocTrackShare(challenge, shareSurface, method, shareChannel, shareUrl, extraFields) {
  const extra = extraFields && typeof extraFields === 'object' ? extraFields : null;
  const details = [
    `challenge_id: ${challenge.id}`,
    `share_channel: ${shareChannel}`,
    `share_surface: ${shareSurface}`,
  ];
  if (extra?.outcome_reason) details.push(`outcome_reason: ${extra.outcome_reason}`);
  trackEvent('open_challenge_shared', {
    gameId: challenge.gameId,
    puzzleNum: challenge.puzzleNum,
    challenge_id: challenge.id,
    method,
    share_channel: shareChannel,
    share_surface: shareSurface,
    shareUrl,
    ...(extra || {}),
    extraDetails: details.join(' | '),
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

async function _ocPost(body) {
  const apiUrl = _getOpenChallengeApiUrl();
  if (typeof fetch !== 'function' || !apiUrl || apiUrl.includes('XXXX')) return null;
  const res = await fetchGasJson(apiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(body),
    timeoutMs: 12000,
  });
  if (res.ok) return res.data;
  if (res.status === 429 && res.data && typeof res.data === 'object') {
    return res.data.status ? res.data : Object.assign({ status: 'rate_limited' }, res.data);
  }
  return null;
}

// Keep in sync with OPEN_CHALLENGE_GAME_RULES in google-apps-script.js
const OPEN_CHALLENGE_DEFAULT_MAX_SCORES = {
  top_transfers: 10,
  transfer_destination: 10,
  top_scorers: 10,
  club_connect: 5,
  player_chain: 8,
  played_with: 5,
  passport_fc: 6,
  this_and_that: 12,
  anyone_but: 60,
  linem_up: 6,
  teammates: 10,
  more_or_less: 10,
  footy_grid: 9,
  career_flight: 5,
};

function _resolveOpenChallengeMaxScore(gameId, opts, initialEntry, meta) {
  const toPosInt = (v) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 ? n : null;
  };
  const fromInitial = toPosInt(initialEntry?.maxScore);
  if (fromInitial !== null) return fromInitial;
  const fromOpts = toPosInt(opts?.maxScore);
  if (fromOpts !== null) return fromOpts;
  const fromMeta = toPosInt(meta?.maxScore);
  if (fromMeta !== null) return fromMeta;
  if (typeof window !== 'undefined') {
    const fromWin = toPosInt(window.PUZZLE_MAX_SCORE);
    if (fromWin !== null) return fromWin;
    if (gameId === 'anyone_but') {
      const domTarget = toPosInt($id('total-target-count')?.textContent?.trim());
      if (domTarget !== null) return domTarget;
    }
  }
  return toPosInt(OPEN_CHALLENGE_DEFAULT_MAX_SCORES[gameId]) || null;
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
  const matchId = gameId === 'linem_up' ? _resolveLeagueMatchId(gameId, opts.matchId) : '';
  const lang = opts.lang || getLocale();
  const entrySource = opts.entrySource || opts.entry_source || '';
  const parentChallengeId = _resolveScopedRematchParentId(
    gameId,
    puzzleNum,
    leagueSlug,
    opts.parentChallengeId
  );
  const participantId = getOpenChallengeParticipantId();
  const initialEntry = opts.initialEntry
    ? _normalizeEntryPayload(opts.initialEntry, creatorName, participantId)
    : null;
  const maxScore = _resolveOpenChallengeMaxScore(gameId, opts, initialEntry, meta);

  const requestBody = {
    type: 'create_open_challenge',
    creatorName,
    participantId,
    gameId,
    puzzleNum,
    leagueSlug,
    ...(maxScore !== null ? { maxScore } : {}),
    ...(matchId ? { matchId } : {}),
    ...(parentChallengeId ? { parentChallengeId } : {}),
    lang,
    puzzleUrl: typeof window !== 'undefined' && window.location ? window.location.href : '',
    ...(initialEntry ? { initialEntry } : {}),
  };

  const data = await _ocPost(requestBody);
  if (data?.status === 'rate_limited') {
    const retryAfterSec = _ocNormalizeRetryAfterSec(data.retryAfterSec) || 60;
    trackEvent('open_challenge_create_failed', {
      gameId,
      puzzleNum,
      ...(entrySource ? { entry_source: entrySource } : {}),
      reason: 'rate_limited',
      retry_after_sec: retryAfterSec,
      extraDetails: `reason: rate_limited | retry_after_sec: ${retryAfterSec}${entrySource ? ` | entry_source: ${entrySource}` : ''}`,
    });
    return {
      status: 'rate_limited',
      retryAfterSec,
      message: _ocRateLimitMsg(retryAfterSec, 'create'),
    };
  }
  if (data?.status !== 'success' || !data.challenge?.id) {
    const reason = !data
      ? 'network_error'
      : data.status && data.status !== 'success'
        ? String(data.status)
        : 'invalid_response';
    trackEvent('open_challenge_create_failed', {
      gameId,
      puzzleNum,
      ...(entrySource ? { entry_source: entrySource } : {}),
      reason,
      extraDetails: `reason: ${reason}${entrySource ? ` | entry_source: ${entrySource}` : ''}`,
    });
    return { status: 'error', message: _ocCreateFailMsg() };
  }
  let challenge = data.challenge;
  const rematchCoalesced = Boolean(data.rematchCoalesced);
  const matchesCurrentScope = _checkOpenChallengeScope(
    challenge,
    { gameId, puzzleNum, leagueSlug },
    matchId
  ).matches;

  if (matchesCurrentScope && matchId && !challenge.matchId) {
    challenge = Object.assign({}, challenge, { matchId });
  }
  _writeOpenChallengeCache(challenge);
  const entryAlreadyMerged =
    Array.isArray(challenge.entries) &&
    challenge.entries.some((e) => _isOpenChallengeEntryMe(e, participantId));
  const joinedSubmitted = rematchCoalesced ? entryAlreadyMerged : Boolean(initialEntry);
  _writeJoinedOpenChallenge(challenge.id, {
    participantId,
    playerName: creatorName,
    isCreator: rematchCoalesced ? Boolean(challenge.isCreator) : true,
    submitted: joinedSubmitted,
    syncStatus: joinedSubmitted ? 'synced' : 'idle',
    joinedAt: new Date().toISOString(),
  });
  _clearScopedRematchParentId(gameId, puzzleNum, leagueSlug);
  if (matchesCurrentScope) {
    _setScopeOpenChallengeId(gameId, puzzleNum, leagueSlug, challenge.id);
    runtimeState.activeOpenChallenge = challenge;
  } else {
    _setScopeOpenChallengeId(
      challenge.gameId,
      challenge.puzzleNum,
      challenge.leagueSlug,
      challenge.id
    );
  }

  trackEvent('open_challenge_created', {
    gameId: challenge.gameId || gameId,
    puzzleNum: challenge.puzzleNum != null ? challenge.puzzleNum : puzzleNum,
    ...(entrySource ? { entry_source: entrySource } : {}),
    ...(parentChallengeId ? { parent_challenge_id: parentChallengeId } : {}),
    ...(rematchCoalesced ? { rematch_coalesced: true } : {}),
    ..._ocEntryEventFields(challenge.id, initialEntry, [
      `has_initial_entry: ${Boolean(initialEntry)}`,
      'local_fallback: false',
      ...(rematchCoalesced ? ['rematch_coalesced: true'] : []),
      ...(entrySource ? [`entry_source: ${entrySource}`] : []),
      ...(parentChallengeId ? [`parent_challenge_id: ${parentChallengeId}`] : []),
    ]),
  });

  return {
    status: 'success',
    challenge,
    url: buildOpenChallengeUrl(challenge.id, {
      gameId: challenge.gameId || gameId,
      puzzleNum: challenge.puzzleNum != null ? challenge.puzzleNum : puzzleNum,
      leagueSlug: challenge.leagueSlug !== undefined ? challenge.leagueSlug : leagueSlug,
      lang,
      matchId: challenge.matchId || (matchesCurrentScope ? matchId : ''),
    }),
    localFallback: false,
    ...(rematchCoalesced ? { rematchCoalesced: true } : {}),
    ...(data.rematchLinkStatus ? { rematchLinkStatus: data.rematchLinkStatus } : {}),
  };
}

function _isOpenChallengeCreator(challenge, participantId) {
  if (!challenge || typeof challenge !== 'object') return false;
  if (typeof challenge.isCreator === 'boolean') return challenge.isCreator;
  return Boolean(participantId && challenge.creatorParticipantId === participantId);
}

function _isOpenChallengeEntryMe(entry, participantId) {
  if (!entry || typeof entry !== 'object') return false;
  if (typeof entry.isMe === 'boolean') return entry.isMe;
  return Boolean(participantId && entry.participantId === participantId);
}

function _isOpenChallengeEntryHost(entry, challenge) {
  if (!entry || typeof entry !== 'object') return false;
  if (typeof entry.isHost === 'boolean') return entry.isHost;
  return Boolean(
    challenge?.creatorParticipantId && entry.participantId === challenge.creatorParticipantId
  );
}

function _ocNormalizeRetryAfterSec(raw) {
  const n = Math.ceil(Number(raw));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 3600) : 0;
}

function _ocRateLimitMsg(retryAfterSec, context = 'default') {
  const sec = _ocNormalizeRetryAfterSec(retryAfterSec);
  if (context === 'load') {
    return sec > 0
      ? _ocT(
          'oc_rate_limited_load_sec',
          `Open Challenge is busy right now — please wait ${sec}s and try again, or play solo.`,
          `El Reto Abierto está ocupado ahora mismo — espera ${sec}s e inténtalo de nuevo, o juega en solitario.`,
          { sec }
        )
      : _ocT(
          'oc_rate_limited_load',
          'Open Challenge is busy right now — please wait a moment and try again, or play solo.',
          'El Reto Abierto está ocupado ahora mismo — espera un momento e inténtalo de nuevo, o juega en solitario.'
        );
  }
  if (context === 'refresh') {
    return sec > 0
      ? _ocT(
          'oc_rate_limited_refresh_sec',
          `Live leaderboard is busy — please wait ${sec}s before refreshing again.`,
          `La clasificación en vivo está ocupada — espera ${sec}s antes de actualizar de nuevo.`,
          { sec }
        )
      : _ocT(
          'oc_rate_limited_refresh',
          'Live leaderboard is busy — please wait a moment before refreshing again.',
          'La clasificación en vivo está ocupada — espera un momento antes de actualizar de nuevo.'
        );
  }
  return sec > 0
    ? _ocT(
        'oc_rate_limited_sec',
        `Server is busy right now — please wait ${sec}s and try again.`,
        `El servidor está ocupado ahora mismo — espera ${sec}s e inténtalo de nuevo.`,
        { sec }
      )
    : _ocT(
        'oc_rate_limited',
        'Server is busy right now — please wait a moment and try again.',
        'El servidor está ocupado ahora mismo — espera un momento e inténtalo de nuevo.'
      );
}

export async function fetchOpenChallenge(challengeId) {
  const id = normalizeOpenChallengeId(challengeId);
  if (!id) return { status: 'error', message: 'Invalid challenge ID' };

  const apiUrl = _getOpenChallengeApiUrl();
  if (typeof fetch === 'function' && apiUrl && !apiUrl.includes('XXXX')) {
    const sep = apiUrl.includes('?') ? '&' : '?';
    const participantId = getOpenChallengeParticipantId();
    const pidParam = participantId ? `&participantId=${encodeURIComponent(participantId)}` : '';
    const res = await fetchGasJson(
      `${apiUrl}${sep}action=get_open_challenge&id=${encodeURIComponent(id)}${pidParam}`,
      { method: 'GET', timeoutMs: 10000 }
    );
    const data = res.data;
    if (res.ok && data) {
      if (data.status === 'success' && data.challenge?.id) {
        _writeOpenChallengeCache(data.challenge);
        if (runtimeState.activeOpenChallenge?.id === id) {
          runtimeState.activeOpenChallenge = data.challenge;
        }
        return { status: 'success', challenge: data.challenge };
      }
      if (data.status === 'rate_limited') {
        const retryAfterSec = _ocNormalizeRetryAfterSec(data.retryAfterSec) || 60;
        return {
          status: 'rate_limited',
          retryAfterSec,
          message: _ocRateLimitMsg(retryAfterSec, 'load'),
        };
      }
      if (data.status === 'not_found') {
        return { status: 'not_found', message: data.message || 'Challenge not found' };
      }
    } else if (res.status === 429 && data && typeof data === 'object') {
      const retryAfterSec = _ocNormalizeRetryAfterSec(data.retryAfterSec) || 60;
      return {
        status: 'rate_limited',
        retryAfterSec,
        message: _ocRateLimitMsg(retryAfterSec, 'load'),
      };
    }
  }

  const cached = _readOpenChallengeCache()[id];
  if (cached && cached.id === id) {
    return { status: 'success', challenge: cached, fromCache: true, networkError: true };
  }
  return {
    status: 'error',
    networkError: true,
    message: _ocT(
      'oc_fetch_failed',
      "Couldn't load this Open Challenge right now. Please try again.",
      'No pudimos cargar este Reto Abierto ahora mismo. Inténtalo de nuevo.'
    ),
  };
}

function _getCachedOc(id) {
  return (
    (runtimeState.activeOpenChallenge?.id === id ? runtimeState.activeOpenChallenge : null) ||
    _readOpenChallengeCache()[id] ||
    null
  );
}

const OC_SYNC_BACKOFF_MS = [
  30 * 1000,
  2 * 60 * 1000,
  10 * 60 * 1000,
  30 * 60 * 1000,
  60 * 60 * 1000,
];
const OC_SYNC_MAX_RETRIES = 5;
const OC_SYNC_TTL_MS = 24 * 60 * 60 * 1000;

function _parseOcTimestampMs(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const asNum = Number(raw);
    if (Number.isFinite(asNum) && asNum > 0) return asNum;
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

function _resolveOcPendingSinceMs(joined, fallbackMs) {
  return (
    _parseOcTimestampMs(joined?.pendingSince) ||
    _parseOcTimestampMs(joined?.updatedAt) ||
    _parseOcTimestampMs(joined?.joinedAt) ||
    fallbackMs
  );
}

export function getOpenChallengeSyncCopy(errorCode) {
  if (errorCode === 'participant_limit') {
    return _ocT(
      'oc_limit_reached',
      'This Open Challenge is full — your score couldn’t be added to the leaderboard.',
      'Este Reto Abierto está completo — no se pudo añadir tu puntuación a la clasificación.'
    );
  }
  if (errorCode === 'not_found') {
    return _ocT(
      'oc_sync_not_found',
      'This Open Challenge is no longer available — your score couldn’t be synced.',
      'Este Reto Abierto ya no está disponible — no se pudo sincronizar tu puntuación.'
    );
  }
  if (errorCode === 'scope_mismatch') {
    return _ocT(
      'oc_sync_scope_mismatch',
      'This Open Challenge belongs to a different puzzle — your score wasn’t submitted.',
      'Este Reto Abierto pertenece a otro reto — no se envió tu puntuación.'
    );
  }
  if (errorCode === 'sync_expired') {
    return _ocT(
      'oc_sync_expired',
      'Your local score expired before it could be synced to the leaderboard.',
      'Tu puntuación local caducó antes de poder sincronizarse con la clasificación.'
    );
  }
  if (errorCode === 'retry_exhausted') {
    return _ocT(
      'oc_sync_retry_exhausted',
      'Couldn’t sync your score after multiple attempts. Your result remains saved on this device.',
      'No se pudo sincronizar tu puntuación tras varios intentos. Tu resultado sigue guardado en este dispositivo.'
    );
  }
  if (errorCode === 'rate_limited') {
    return _ocRateLimitMsg(0);
  }
  return _ocT(
    'oc_pending_notice',
    'Score saved locally — couldn’t reach the leaderboard yet.',
    'Puntuación guardada localmente — aún no se pudo conectar con la clasificación.'
  );
}

export function getOpenChallengeSyncState(challengeId) {
  const id = normalizeOpenChallengeId(challengeId);
  if (!id) return null;
  const joined = _readJoinedOpenChallenge(id);
  const participantId = joined?.participantId || getOpenChallengeParticipantId();
  if (joined?.syncStatus === 'pending_sync' && joined.pendingEntry) {
    const nowMs = Date.now();
    const retryCount =
      Number.isFinite(Number(joined.retryCount)) && Number(joined.retryCount) >= 0
        ? Math.floor(Number(joined.retryCount))
        : 0;
    const nextRetryAt = _parseOcTimestampMs(joined.nextRetryAt);
    const rateLimitUntil = _parseOcTimestampMs(joined.rateLimitUntil);
    const pendingSince = _resolveOcPendingSinceMs(joined, nowMs);
    const isExpired = nowMs - pendingSince >= OC_SYNC_TTL_MS;
    const retryExhausted = retryCount >= OC_SYNC_MAX_RETRIES;
    if (isExpired || retryExhausted) {
      const terminalErrorCode = isExpired ? 'sync_expired' : 'retry_exhausted';
      _writeJoinedOpenChallenge(id, {
        ...joined,
        participantId,
        submitted: false,
        syncStatus: 'terminal_error',
        syncErrorCode: terminalErrorCode,
        pendingEntry: null,
        retryCount,
        nextRetryAt: 0,
        rateLimitUntil: 0,
        pendingSince,
        updatedAt: new Date(nowMs).toISOString(),
      });
      return {
        status: 'terminal_error',
        participantId,
        pendingEntry: null,
        errorCode: terminalErrorCode,
        retryCount,
        nextRetryAt: 0,
        pendingSince,
        canAutoRetry: false,
        canManualRetry: false,
      };
    }
    return {
      status: 'pending_sync',
      participantId,
      pendingEntry: joined.pendingEntry,
      errorCode: joined.syncErrorCode || 'transient',
      retryCount,
      nextRetryAt,
      rateLimitUntil,
      pendingSince,
      canAutoRetry: nowMs >= nextRetryAt,
      canManualRetry: nowMs >= rateLimitUntil,
    };
  }
  if (joined?.syncStatus === 'terminal_error') {
    return {
      status: 'terminal_error',
      participantId,
      pendingEntry: null,
      errorCode: joined.syncErrorCode || 'error',
      retryCount:
        Number.isFinite(Number(joined.retryCount)) && Number(joined.retryCount) >= 0
          ? Math.floor(Number(joined.retryCount))
          : 0,
      nextRetryAt: 0,
      pendingSince: _parseOcTimestampMs(joined.pendingSince),
      canAutoRetry: false,
      canManualRetry: false,
    };
  }
  if (joined?.submitted) {
    return {
      status: 'synced',
      participantId,
      pendingEntry: null,
      errorCode: '',
      retryCount: 0,
      nextRetryAt: 0,
      pendingSince: 0,
      canAutoRetry: false,
      canManualRetry: false,
    };
  }
  return {
    status: 'idle',
    participantId,
    pendingEntry: null,
    errorCode: '',
    retryCount: 0,
    nextRetryAt: 0,
    pendingSince: 0,
    canAutoRetry: false,
    canManualRetry: false,
  };
}

export function getOpenChallengePlayerName(challengeId) {
  const id = normalizeOpenChallengeId(challengeId);
  const joined = id ? _readJoinedOpenChallenge(id) : null;
  return sanitizeChallengeName(joined?.playerName || getChallengeName() || '');
}

export function hasSubmittedOpenChallenge(challengeId) {
  const id = normalizeOpenChallengeId(challengeId);
  if (!id) return false;
  const joined = _readJoinedOpenChallenge(id);
  const participantId = joined?.participantId || getOpenChallengeParticipantId();
  if (joined?.syncStatus === 'pending_sync' || joined?.syncStatus === 'terminal_error') {
    return false;
  }
  if (joined?.submitted) return true;
  const cached = _getCachedOc(id);
  return Boolean(
    Array.isArray(cached?.entries) &&
    cached.entries.some((e) => _isOpenChallengeEntryMe(e, participantId))
  );
}

function _classifyOcSubmitFailure(data) {
  if (!data || typeof data !== 'object') {
    return { terminal: false, errorCode: 'transient' };
  }
  if (data.status === 'rate_limited') {
    const retryAfterSec = _ocNormalizeRetryAfterSec(data.retryAfterSec) || 60;
    return { terminal: false, errorCode: 'rate_limited', retryAfterSec };
  }
  if (data.status === 'not_found') {
    return { terminal: true, errorCode: 'not_found' };
  }
  if (data.code === 'lock_timeout' || data.code === 'timeout' || data.retryable === true) {
    return { terminal: false, errorCode: 'transient' };
  }
  const msg = String(data.message || '');
  if (/participant limit/i.test(msg)) {
    return { terminal: true, errorCode: 'participant_limit' };
  }
  if (/server busy|please retry|try again|timeout/i.test(msg)) {
    return { terminal: false, errorCode: 'transient' };
  }
  if (/mismatch/i.test(msg)) {
    return { terminal: true, errorCode: 'scope_mismatch' };
  }
  if (/invalid/i.test(msg)) {
    return { terminal: true, errorCode: 'invalid_payload' };
  }
  return { terminal: false, errorCode: 'transient' };
}

export async function submitOpenChallengeEntry(challengeId, rawEntry, opts = {}) {
  const id = normalizeOpenChallengeId(challengeId);
  if (!id) return { status: 'error', message: 'Invalid challenge ID' };

  const joined = _readJoinedOpenChallenge(id);
  const participantId = joined?.participantId || getOpenChallengeParticipantId();
  const isPendingSync = joined?.syncStatus === 'pending_sync';
  const cachedBefore = _getCachedOc(id);
  const existingCachedEntry = Array.isArray(cachedBefore?.entries)
    ? cachedBefore.entries.find((e) => _isOpenChallengeEntryMe(e, participantId)) || null
    : null;
  if (!isPendingSync && cachedBefore && (joined?.submitted || existingCachedEntry)) {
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
  if (!playerName) {
    return {
      status: 'error',
      errorCode: 'missing_player_name',
      message: 'Player name is required',
    };
  }

  const entry = _normalizeEntryPayload(rawEntry, playerName, participantId);
  if (!entry) return { status: 'error', message: 'Invalid score payload' };

  const meta = getActiveGameMetadata();
  const scopeGameId = String(rawEntry?.gameId ?? opts.gameId ?? meta.gameId ?? '')
    .trim()
    .toLowerCase();
  const scopePuzzleNum =
    rawEntry?.puzzleNum != null
      ? Number(rawEntry.puzzleNum)
      : opts.puzzleNum != null
        ? Number(opts.puzzleNum)
        : Number(meta.puzzleNum) || 0;
  const scopeLeagueSlug = normSlug(
    rawEntry?.leagueSlug !== undefined
      ? rawEntry.leagueSlug
      : opts.leagueSlug !== undefined
        ? opts.leagueSlug
        : meta.leagueSlug
  );
  const scopeMatchId =
    scopeGameId === 'linem_up'
      ? _resolveLeagueMatchId(
          scopeGameId,
          rawEntry?.matchId !== undefined ? rawEntry.matchId : opts.matchId
        )
      : '';

  const submitPayload = Object.assign(
    {
      type: 'submit_open_challenge_entry',
      challengeId: id,
      ...(scopeGameId ? { gameId: scopeGameId } : {}),
      ...(Number.isInteger(scopePuzzleNum) && scopePuzzleNum >= 0
        ? { puzzleNum: scopePuzzleNum }
        : {}),
      leagueSlug: scopeLeagueSlug,
      matchId: scopeMatchId,
    },
    entry
  );

  const data = await _ocPost(submitPayload);
  const preservedJoinSurface = String(opts.joinSurface || joined?.joinSurface || '').trim();
  const preservedJoinTracked = Boolean(
    joined?.joinTracked || _hasTrackedOpenChallengeJoin(id, participantId, joined)
  );
  if (data?.status === 'success' && data.challenge?.id) {
    const challenge = data.challenge;
    const duplicate = Boolean(data.duplicate);
    const isCreator = Boolean(
      joined?.isCreator || _isOpenChallengeCreator(challenge, participantId)
    );
    let joinTracked = preservedJoinTracked;
    if (!duplicate && !isCreator) {
      if (
        _trackOpenChallengeJoined(challenge, {
          participantId,
          joined,
          joinSurface: preservedJoinSurface || 'post_game_auto_submit',
        })
      ) {
        joinTracked = true;
      }
    }
    _writeOpenChallengeCache(challenge);
    _writeJoinedOpenChallenge(id, {
      participantId,
      playerName,
      isCreator,
      joinTracked,
      ...(preservedJoinSurface ? { joinSurface: preservedJoinSurface } : {}),
      submitted: true,
      syncStatus: 'synced',
      syncErrorCode: '',
      pendingEntry: null,
      joinedAt: joined?.joinedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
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
    return { status: 'success', duplicate, entry, challenge, synced: true };
  }

  const failure = _classifyOcSubmitFailure(data);
  const failGameId = cachedBefore?.gameId || scopeGameId || meta.gameId || '';
  const failPuzzleNum =
    cachedBefore?.puzzleNum != null
      ? Number(cachedBefore.puzzleNum)
      : scopePuzzleNum || meta.puzzleNum || 0;
  const failMethod = opts.method || (isPendingSync ? 'retry' : 'initial_submit');
  const failOutcomeReason = failure.terminal ? 'terminal_error' : 'pending_sync';

  if (failure.terminal) {
    _writeJoinedOpenChallenge(id, {
      participantId,
      playerName,
      isCreator: Boolean(joined?.isCreator || _isOpenChallengeCreator(cachedBefore, participantId)),
      joinTracked: preservedJoinTracked,
      ...(preservedJoinSurface ? { joinSurface: preservedJoinSurface } : {}),
      submitted: false,
      syncStatus: 'terminal_error',
      syncErrorCode: failure.errorCode,
      pendingEntry: null,
      joinedAt: joined?.joinedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    if (!opts.suppressFailEvent) {
      trackEvent('open_challenge_sync_failed', {
        gameId: failGameId,
        puzzleNum: failPuzzleNum,
        challenge_id: id,
        reason: failure.errorCode,
        outcome_reason: failOutcomeReason,
        method: failMethod,
        extraDetails: `challenge_id: ${id} | outcome_reason: ${failOutcomeReason} | reason: ${failure.errorCode} | method: ${failMethod}`,
      });
    }
    return {
      status: failure.errorCode === 'not_found' ? 'not_found' : 'error',
      terminal: true,
      synced: false,
      errorCode: failure.errorCode,
      message: getOpenChallengeSyncCopy(failure.errorCode),
      challenge: cachedBefore || null,
    };
  }

  // Transient or rate_limited failure: compute backoff, cap retries, and enforce TTL
  const nowMs = Date.now();
  const prevRetryCount =
    isPendingSync && Number.isFinite(Number(joined?.retryCount)) && Number(joined.retryCount) >= 0
      ? Math.floor(Number(joined.retryCount))
      : 0;
  const nextRetryCount = isPendingSync ? prevRetryCount + 1 : 0;
  const pendingSince = _resolveOcPendingSinceMs(joined, nowMs);
  const retryAfterSec = failure.retryAfterSec || 0;
  const retryAfterMs = retryAfterSec * 1000;

  if (isPendingSync && nextRetryCount >= OC_SYNC_MAX_RETRIES) {
    _writeJoinedOpenChallenge(id, {
      participantId,
      playerName,
      isCreator: Boolean(joined?.isCreator || _isOpenChallengeCreator(cachedBefore, participantId)),
      joinTracked: preservedJoinTracked,
      ...(preservedJoinSurface ? { joinSurface: preservedJoinSurface } : {}),
      submitted: false,
      syncStatus: 'terminal_error',
      syncErrorCode: 'retry_exhausted',
      pendingEntry: null,
      retryCount: nextRetryCount,
      nextRetryAt: 0,
      rateLimitUntil: 0,
      pendingSince,
      joinedAt: joined?.joinedAt || new Date(nowMs).toISOString(),
      updatedAt: new Date(nowMs).toISOString(),
    });
    if (!opts.suppressFailEvent) {
      trackEvent('open_challenge_sync_failed', {
        gameId: failGameId,
        puzzleNum: failPuzzleNum,
        challenge_id: id,
        reason: 'retry_exhausted',
        outcome_reason: 'terminal_error',
        method: failMethod,
        retry_count: nextRetryCount,
        extraDetails: `challenge_id: ${id} | outcome_reason: terminal_error | reason: retry_exhausted | method: ${failMethod} | retry_count: ${nextRetryCount}`,
      });
    }
    return {
      status: 'error',
      terminal: true,
      synced: false,
      errorCode: 'retry_exhausted',
      retryCount: nextRetryCount,
      message: getOpenChallengeSyncCopy('retry_exhausted'),
      challenge: cachedBefore || null,
    };
  }

  const backoffIdx = Math.min(nextRetryCount, OC_SYNC_BACKOFF_MS.length - 1);
  const delayMs = Math.max(OC_SYNC_BACKOFF_MS[backoffIdx], retryAfterMs);
  const nextRetryAt = nowMs + delayMs;
  const rateLimitUntil = retryAfterMs > 0 ? nowMs + retryAfterMs : 0;

  _writeJoinedOpenChallenge(id, {
    participantId,
    playerName,
    isCreator: Boolean(joined?.isCreator || _isOpenChallengeCreator(cachedBefore, participantId)),
    joinTracked: preservedJoinTracked,
    ...(preservedJoinSurface ? { joinSurface: preservedJoinSurface } : {}),
    submitted: false,
    syncStatus: 'pending_sync',
    syncErrorCode: failure.errorCode,
    retryCount: nextRetryCount,
    nextRetryAt,
    rateLimitUntil,
    pendingSince,
    pendingEntry: Object.assign({}, entry, {
      ...(scopeGameId ? { gameId: scopeGameId } : {}),
      ...(Number.isInteger(scopePuzzleNum) && scopePuzzleNum >= 0
        ? { puzzleNum: scopePuzzleNum }
        : {}),
      leagueSlug: scopeLeagueSlug,
      matchId: scopeMatchId,
    }),
    joinedAt: joined?.joinedAt || new Date(nowMs).toISOString(),
    updatedAt: new Date(nowMs).toISOString(),
  });
  if (!opts.suppressFailEvent) {
    trackEvent('open_challenge_sync_failed', {
      gameId: failGameId,
      puzzleNum: failPuzzleNum,
      challenge_id: id,
      reason: failure.errorCode,
      outcome_reason: failOutcomeReason,
      method: failMethod,
      ...(retryAfterSec ? { retry_after_sec: retryAfterSec } : {}),
      extraDetails: `challenge_id: ${id} | outcome_reason: ${failOutcomeReason} | reason: ${failure.errorCode} | method: ${failMethod}${retryAfterSec ? ` | retry_after_sec: ${retryAfterSec}` : ''}`,
    });
  }
  return {
    status: 'pending_sync',
    pendingSync: true,
    retryable: true,
    synced: false,
    errorCode: failure.errorCode,
    ...(retryAfterSec ? { retryAfterSec } : {}),
    retryCount: nextRetryCount,
    nextRetryAt,
    entry,
    challenge: cachedBefore || null,
    message:
      failure.errorCode === 'rate_limited'
        ? _ocRateLimitMsg(retryAfterSec)
        : getOpenChallengeSyncCopy('transient'),
  };
}

export async function retryPendingOpenChallengeSync(challengeId, opts = {}) {
  const id = normalizeOpenChallengeId(challengeId);
  if (!id) return null;
  const wasPending = _readJoinedOpenChallenge(id)?.syncStatus === 'pending_sync';
  const syncState = getOpenChallengeSyncState(id);
  if (!syncState || syncState.status !== 'pending_sync' || !syncState.pendingEntry) {
    if (
      wasPending &&
      syncState?.status === 'terminal_error' &&
      (syncState.errorCode === 'sync_expired' || syncState.errorCode === 'retry_exhausted')
    ) {
      return {
        status: 'error',
        terminal: true,
        synced: false,
        errorCode: syncState.errorCode,
        message: getOpenChallengeSyncCopy(syncState.errorCode),
        challenge: _getCachedOc(id),
      };
    }
    return null;
  }
  const method = opts.method || 'auto_retry';
  const isAutoRetry = method === 'auto_retry';
  const nowMs = Date.now();
  if (isAutoRetry && !syncState.canAutoRetry) {
    return null;
  }
  if (!isAutoRetry && !syncState.canManualRetry) {
    const remainingSec = _ocNormalizeRetryAfterSec((syncState.rateLimitUntil - nowMs) / 1000) || 1;
    return {
      status: 'pending_sync',
      pendingSync: true,
      retryable: true,
      synced: false,
      skipped: true,
      errorCode: 'rate_limited',
      retryAfterSec: remainingSec,
      message: _ocRateLimitMsg(remainingSec),
      challenge: _getCachedOc(id),
    };
  }
  const shareSurface = opts.shareSurface || opts.share_surface || 'unknown';
  const attemptCount = (syncState.retryCount || 0) + 1;
  const res = await submitOpenChallengeEntry(id, syncState.pendingEntry, {
    method,
    suppressFailEvent: true,
  });
  const outcomeReason =
    res?.status === 'success' ? 'synced' : res?.terminal ? 'terminal_error' : 'pending_sync';
  const reason =
    outcomeReason === 'synced'
      ? undefined
      : res?.errorCode || (res?.terminal ? 'error' : 'transient');
  const retryAfterSec = res?.retryAfterSec || 0;
  const cached = res?.challenge || _getCachedOc(id);
  const meta = getActiveGameMetadata();
  const gameId = cached?.gameId || meta.gameId || '';
  const puzzleNum = cached?.puzzleNum != null ? Number(cached.puzzleNum) : meta.puzzleNum || 0;
  const details = [
    `challenge_id: ${id}`,
    `method: ${method}`,
    `share_surface: ${shareSurface}`,
    `outcome_reason: ${outcomeReason}`,
    `retry_count: ${attemptCount}`,
    ...(reason ? [`reason: ${reason}`] : []),
    ...(retryAfterSec ? [`retry_after_sec: ${retryAfterSec}`] : []),
  ];
  trackEvent('open_challenge_sync_retry', {
    gameId,
    puzzleNum,
    challenge_id: id,
    method,
    share_surface: shareSurface,
    outcome_reason: outcomeReason,
    retry_count: attemptCount,
    ...(reason ? { reason } : {}),
    ...(retryAfterSec ? { retry_after_sec: retryAfterSec } : {}),
    extraDetails: details.join(' | '),
  });
  return res;
}

function _checkOpenChallengeScope(challenge, meta, explicitMatchId) {
  if (!challenge || !meta) return { matches: true, reason: '' };
  const challengeGameId = String(challenge.gameId || '')
    .trim()
    .toLowerCase();
  const pageGameId = String(meta.gameId || '')
    .trim()
    .toLowerCase();
  if (challengeGameId && pageGameId && challengeGameId !== pageGameId) {
    return { matches: false, reason: 'game_mismatch' };
  }
  const challengeLeague = normSlug(challenge.leagueSlug);
  const pageLeague = normSlug(meta.leagueSlug);
  if (challengeLeague !== pageLeague) {
    return { matches: false, reason: 'league_mismatch' };
  }
  const challengeMatchId = String(challenge.matchId || '').trim();
  const pageMatchId =
    explicitMatchId !== undefined
      ? String(explicitMatchId || '').trim()
      : pageGameId === 'linem_up'
        ? _resolveLeagueMatchId(pageGameId, '')
        : '';
  if (challengeMatchId && challengeMatchId !== pageMatchId) {
    return { matches: false, reason: 'match_mismatch' };
  }
  const challengePuzzleNum = Number(challenge.puzzleNum) || 0;
  const pagePuzzleNum = Number(meta.puzzleNum) || 0;
  if (challengePuzzleNum > 0 && pagePuzzleNum > 0 && challengePuzzleNum !== pagePuzzleNum) {
    return { matches: false, reason: 'puzzle_mismatch' };
  }
  return { matches: true, reason: '' };
}

export function getActiveOpenChallenge(gameId, puzzleNum, leagueSlug, matchId) {
  const meta = getActiveGameMetadata();
  const gId = gameId || meta.gameId;
  const pNum = puzzleNum != null ? Number(puzzleNum) : meta.puzzleNum;
  const slug = normSlug(leagueSlug !== undefined ? leagueSlug : meta.leagueSlug);
  const pageMeta = { gameId: gId, puzzleNum: pNum, leagueSlug: slug };
  const current = runtimeState.activeOpenChallenge;
  if (current && _checkOpenChallengeScope(current, pageMeta, matchId).matches) {
    return current;
  }
  const scopedId = _getScopeOpenChallengeId(gId, pNum, slug);
  if (scopedId) {
    const cached = _readOpenChallengeCache()[scopedId];
    if (
      cached &&
      cached.id === scopedId &&
      _checkOpenChallengeScope(cached, pageMeta, matchId).matches
    ) {
      runtimeState.activeOpenChallenge = cached;
      return cached;
    }
  }
  return null;
}

export function copyTextToClipboard(text) {
  return copyTextWithFallback(text);
}

export function renderOpenChallengeBanner(challenge) {
  if (!challenge || !challenge.id) return null;
  const mount = resolveChallengeBannerMount();
  if (!mount) return null;

  const lang = getLocale();
  const count = Array.isArray(challenge.entries) ? challenge.entries.length : 0;
  const safeCreator = escapeStatsHtml(
    challenge.creatorName || (lang === 'en' ? 'Friend' : 'Amigo')
  );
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
  banner.classList?.remove(
    'hidden',
    'fa-challenge-banner--invalid',
    'fa-challenge-banner--mismatch'
  );
  banner.classList?.add('fa-challenge-banner--open');
  banner.setAttribute?.('data-challenge-id', challenge.id);
  banner.setAttribute?.('role', 'region');
  banner.setAttribute?.('aria-label', _ocT('oc_title', 'Open Challenge', 'Reto Abierto'));
  banner.innerHTML =
    `<div class="fa-challenge-banner-body">` +
    `${faIconSvg(ICON_EMOJI_EVENTS, 18, 'fa-challenge-banner-icon shrink-0')}` +
    `<span class="fa-challenge-banner-text">${text}</span>` +
    `</div>` +
    `<div class="fa-oc-banner-actions">` +
    `<button id="fa-oc-banner-board-btn" type="button" class="fa-oc-banner-btn">${faIconSvg(ICON_LEADERBOARD, 14)}<span>${escapeStatsHtml(boardLabel)}</span></button>` +
    `<button id="fa-oc-banner-copy-btn" type="button" class="fa-oc-banner-btn fa-oc-banner-btn--ghost" aria-label="${escapeStatsHtml(copyLabel)}" title="${escapeStatsHtml(copyLabel)}">${faIconSvg(_CH_ICON_LINK, 14)}</button>` +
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
      _ocCopyAndShare(
        challenge,
        buildOpenChallengeUrl(challenge.id, { ...challenge, utmSource: 'copy_link' }),
        'oc_banner'
      );
  }
  const dismissBtn = _ocQ(banner, 'fa-challenge-dismiss-btn');
  if (dismissBtn) {
    dismissBtn.onclick = dismissChallengeBanner;
  }
  const lobbyBtn = $id('fa-oc-lobby-btn');
  if (lobbyBtn) {
    lobbyBtn.classList?.add('is-active');
    lobbyBtn.setAttribute?.('aria-pressed', 'true');
    const lbl = lobbyBtn.querySelector?.('span');
    if (lbl) lbl.textContent = boardLabel;
  }
  return banner;
}

function _ensureOpenChallengeModal() {
  if (typeof document === 'undefined' || !document.body) return null;
  let modal = $id('fa-open-challenge-modal');
  if (modal) return modal;
  modal = $el('div');
  modal.id = 'fa-open-challenge-modal';
  modal.className = 'fa-dialog-backdrop hidden';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'fa-oc-modal-title');
  modal.innerHTML = `<div class="fa-dialog-card fa-oc-card" id="fa-oc-card"></div>`;
  modal.addEventListener?.('click', (e) => {
    if (e.target === modal) closeOpenChallengeModal();
  });
  document.body.appendChild(modal);
  return modal;
}

export function closeOpenChallengeModal() {
  const modal = $id('fa-open-challenge-modal');
  if (!modal || (modal.classList?.contains('hidden') && !FootyDialog.isOpen(modal))) return;
  modal.classList?.add('hidden');
  FootyDialog.close(modal);
}

function _ocSetCardBody(card, title, subtitle, bodyHtml, opts = {}) {
  const closeAria = _ocT('oc_close_aria', 'Close Open Challenge', 'Cerrar Reto Abierto');
  const headerActionsHtml = opts.headerActionsHtml || '';
  const footerHtml = opts.footerHtml ? `<div class="fa-oc-footer">${opts.footerHtml}</div>` : '';
  card.innerHTML =
    `<div class="fa-dialog-header fa-oc-header"><div class="fa-oc-header-copy"><h2 id="fa-oc-modal-title" class="fa-dialog-title fa-oc-title">${escapeStatsHtml(title)}</h2><p class="fa-dialog-subtitle fa-oc-subtitle">${escapeStatsHtml(subtitle)}</p></div><div class="fa-oc-header-actions">${headerActionsHtml}<button id="fa-oc-close-btn" type="button" class="fa-dialog-close-btn fa-oc-close-btn" aria-label="${escapeStatsHtml(closeAria)}">${faIconSvg(ICON_CLOSE, 20)}</button></div></div>` +
    `<div class="fa-oc-body">${bodyHtml}</div>` +
    footerHtml;
  const closeBtn = _ocQ(card, 'fa-oc-close-btn');
  if (closeBtn) closeBtn.onclick = closeOpenChallengeModal;
}

function _resolvePuzzleSubtitle(gameId, puzzleNum, creatorName) {
  const gameName = getGameDisplayName ? getGameDisplayName(gameId) : gameId || 'Playmaker';
  const base = puzzleNum > 0 ? `${gameName} #${puzzleNum}` : gameName;
  if (!creatorName) return base;
  return `${base} · ${_ocT('oc_created_by', `Created by ${creatorName}`, `Creado por ${creatorName}`, { name: creatorName })}`;
}

function _readValidatedOcName(input, errEl, errorId = 'fa-oc-form-error') {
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
    setFieldInvalid(input, errorId, true);
    input?.focus?.();
    return '';
  }
  setFieldInvalid(input, errorId, false);
  if (errEl) {
    errEl.textContent = '';
    errEl.classList?.add('hidden');
  }
  return cleaned;
}

function _bindOcNameInputValidation(input, errEl, errorId = 'fa-oc-form-error') {
  input?.addEventListener?.('input', () => {
    if (sanitizeChallengeName(input.value || '')) {
      setFieldInvalid(input, errorId, false);
      if (errEl) {
        errEl.textContent = '';
        errEl.classList?.add('hidden');
      }
    }
  });
}

export function validateOpenChallengeName(input, errEl, errorId = 'fa-oc-form-error') {
  return _readValidatedOcName(input, errEl, errorId);
}

export function bindOpenChallengeNameInput(input, errEl, errorId = 'fa-oc-form-error') {
  return _bindOcNameInputValidation(input, errEl, errorId);
}

function _renderOcNameFields(inputId) {
  const nameLabel = _ocT('oc_name_label', 'Your display name', 'Tu nombre');
  const namePh = _ocT(
    'oc_name_placeholder',
    'Enter your name (max 16)',
    'Escribe tu nombre (máx. 16)'
  );
  return (
    `<label for="${inputId}" class="fa-oc-label">${escapeStatsHtml(nameLabel)}</label>` +
    `<input id="${inputId}" class="fa-oc-input" type="text" maxlength="16" autocomplete="nickname" value="${escapeStatsHtml(getChallengeName())}" placeholder="${escapeStatsHtml(namePh)}" required />` +
    `<p id="fa-oc-form-error" class="fa-oc-error hidden" role="alert"></p>`
  );
}

function _renderCreateView(
  card,
  { gameId, puzzleNum, leagueSlug, initialEntry, entrySource, parentChallengeId, onNavigate }
) {
  const resolvedEntrySource = entrySource || 'direct';
  trackEvent('open_challenge_create_opened', {
    gameId,
    puzzleNum,
    entry_source: resolvedEntrySource,
    extraDetails: `entry_source: ${resolvedEntrySource} | has_initial_entry: ${Boolean(initialEntry || runtimeState.lastEndGameOpts)}`,
  });
  const lang = getLocale();
  const title = _ocT('oc_create_heading', 'Create Open Challenge', 'Crear Reto Abierto');
  const sub = _resolvePuzzleSubtitle(gameId, puzzleNum, '');
  const desc = _ocT(
    'oc_create_sub',
    'Share one link so any number of friends can play this exact puzzle and compare rankings live.',
    'Comparte un enlace para que cualquier número de amigos jueguen este mismo reto y comparen su clasificación en vivo.'
  );
  const cta = _ocT('oc_create_cta', 'Create & Copy Link', 'Crear y Copiar Enlace');

  _ocSetCardBody(
    card,
    title,
    sub,
    `<p class="fa-oc-desc">${escapeStatsHtml(desc)}</p>` +
      `<form id="fa-oc-create-form" class="fa-oc-form" novalidate>` +
      _renderOcNameFields('fa-oc-name-input') +
      `<button id="fa-oc-submit-create-btn" type="submit" class="fa-oc-primary-btn">${faIconSvg(ICON_EMOJI_EVENTS, 17)}<span>${escapeStatsHtml(cta)}</span></button>` +
      `</form>`
  );

  const form = _ocQ(card, 'fa-oc-create-form');
  const input = _ocQ(card, 'fa-oc-name-input');
  const errEl = _ocQ(card, 'fa-oc-form-error');
  const submitBtn = _ocQ(card, 'fa-oc-submit-create-btn');

  _bindOcNameInputValidation(input, errEl);

  if (form) {
    form.onsubmit = async (e) => {
      e?.preventDefault?.();
      const cleaned = _readValidatedOcName(input, errEl);
      if (!cleaned) return;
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
        entrySource: resolvedEntrySource,
        parentChallengeId,
        initialEntry: resolvedInitial,
      });
      if (res?.status === 'success' && res.challenge) {
        if (res.rematchCoalesced) {
          const scopeCheck = _checkOpenChallengeScope(res.challenge, {
            gameId,
            puzzleNum,
            leagueSlug,
          });
          if (scopeCheck.matches) {
            toast(
              _ocT(
                'oc_rematch_coalesced_same_puzzle',
                'A friend already started Round 2 — joined their leaderboard!',
                'Ronda 2 ya iniciada — ¡te uniste a su tabla!'
              )
            );
            renderOpenChallengeBanner(res.challenge);
            _renderDashboardView(card, res.challenge, {
              shareSurface: 'oc_rematch_coalesced',
              onNavigate,
            });
            _focusOpenChallengeView('#fa-oc-copy-btn');
          } else {
            const targetUrl = buildOpenChallengeUrl(res.challenge.id, {
              gameId: res.challenge.gameId,
              puzzleNum: res.challenge.puzzleNum,
              leagueSlug: res.challenge.leagueSlug,
              matchId: res.challenge.matchId,
              lang,
            });
            toast(
              _ocT(
                'oc_rematch_coalesced_other_puzzle',
                'A friend started Round 2 on another puzzle — opening it!',
                'Ronda 2 en otro reto — ¡abriéndolo!'
              )
            );
            if (typeof onNavigate === 'function') {
              onNavigate(targetUrl, {
                type: 'rematch_coalesced',
                challengeId: res.challenge.id,
                url: targetUrl,
              });
            } else if (typeof window !== 'undefined' && window.location) {
              if (typeof window.location.assign === 'function') {
                window.location.assign(targetUrl);
              } else {
                window.location.href = targetUrl;
              }
            }
          }
          return;
        }
        const createdCopyUrl = buildOpenChallengeUrl(res.challenge.id, {
          ...res.challenge,
          lang,
          utmSource: 'copy_link',
        });
        const copied = await copyTextToClipboard(createdCopyUrl);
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
          onNavigate,
        });
        _focusOpenChallengeView('#fa-oc-copy-btn');
      } else {
        if (errEl) {
          errEl.textContent = res?.message || _ocCreateFailMsg();
          errEl.classList?.remove('hidden');
        }
        if (submitBtn) {
          const retryCta = _ocT('oc_retry_cta', 'Try Again', 'Reintentar');
          submitBtn.disabled = false;
          submitBtn.innerHTML = `${faIconSvg(ICON_ROTATE_RIGHT, 17)}<span>${escapeStatsHtml(retryCta)}</span>`;
        }
      }
    };
  }
}

function _renderJoinView(card, challenge, opts = {}) {
  const lang = getLocale();
  const title = _ocT('oc_join_heading', 'Join Open Challenge', 'Unirse al Reto Abierto');
  const sub = _resolvePuzzleSubtitle(challenge.gameId, challenge.puzzleNum, challenge.creatorName);
  const safeCreator = escapeStatsHtml(
    challenge.creatorName || (lang === 'pt' ? 'Um amigo' : lang === 'es' ? 'Un amigo' : 'A friend')
  );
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
  const joinCta = _ocT('oc_join_cta', 'Join & Play', 'Unirme y Jugar');
  const boardCta = _ocT('oc_view_board', 'View Leaderboard', 'Ver Clasificación');

  _ocSetCardBody(
    card,
    title,
    sub,
    `<div class="fa-oc-invite-pill">${faIconSvg(ICON_EMOJI_EVENTS, 16)}<span>${invitedCopy}</span></div>` +
      `<p class="fa-oc-count-meta">${escapeStatsHtml(countBadge)}</p>` +
      `<form id="fa-oc-join-form" class="fa-oc-form" novalidate>` +
      _renderOcNameFields('fa-oc-join-name-input') +
      `<button id="fa-oc-join-submit-btn" type="submit" class="fa-oc-primary-btn">${escapeStatsHtml(joinCta)}</button>` +
      `<button id="fa-oc-peek-board-btn" type="button" class="fa-oc-secondary-btn">${faIconSvg(ICON_LEADERBOARD, 16)}<span>${escapeStatsHtml(boardCta)}</span></button>` +
      `</form>`
  );

  const form = _ocQ(card, 'fa-oc-join-form');
  const input = _ocQ(card, 'fa-oc-join-name-input');
  const errEl = _ocQ(card, 'fa-oc-form-error');
  const peekBtn = _ocQ(card, 'fa-oc-peek-board-btn');

  _bindOcNameInputValidation(input, errEl);

  if (peekBtn) {
    peekBtn.onclick = () => {
      _renderDashboardView(card, challenge, { shareSurface: 'oc_join_peek' });
      _focusOpenChallengeView(
        _ocQ(card, 'fa-oc-play-now-btn') ? '#fa-oc-play-now-btn' : '#fa-oc-copy-btn'
      );
    };
  }

  if (form) {
    form.onsubmit = async (e) => {
      e?.preventDefault?.();
      const cleaned = _readValidatedOcName(input, errEl);
      if (!cleaned) return;
      setChallengeName(cleaned);
      const participantId = getOpenChallengeParticipantId();
      const existingJoined = _readJoinedOpenChallenge(challenge.id);
      const alreadySubmitted = hasSubmittedOpenChallenge(challenge.id);
      const isCreator = Boolean(
        existingJoined?.isCreator || _isOpenChallengeCreator(challenge, participantId)
      );
      _setScopeOpenChallengeId(
        challenge.gameId,
        challenge.puzzleNum,
        challenge.leagueSlug,
        challenge.id
      );
      runtimeState.activeOpenChallenge = challenge;

      const entrySource =
        opts.pendingEntry && opts.pendingEntry.score !== undefined
          ? opts.pendingEntry
          : challenge?.id &&
              runtimeState.pendingOpenChallengeEntry?.challengeId === challenge.id &&
              runtimeState.pendingOpenChallengeEntry?.entry?.score !== undefined
            ? runtimeState.pendingOpenChallengeEntry.entry
            : runtimeState.lastEndGameOpts && runtimeState.lastEndGameOpts.score !== undefined
              ? runtimeState.lastEndGameOpts
              : null;
      const hasCompletedGame = Boolean(entrySource);
      const trackedJoin = !alreadySubmitted
        ? _trackOpenChallengeJoined(challenge, {
            participantId,
            joined: existingJoined,
            joinSurface: 'pre_game_modal',
            autoSubmit: hasCompletedGame,
          })
        : false;
      const joinTracked = Boolean(
        existingJoined?.joinTracked ||
        trackedJoin ||
        (!isCreator && _hasTrackedOpenChallengeJoin(challenge.id, participantId, existingJoined))
      );
      if (!alreadySubmitted) {
        _writeJoinedOpenChallenge(challenge.id, {
          participantId,
          playerName: cleaned,
          isCreator,
          joinTracked,
          joinSurface: existingJoined?.joinSurface || 'pre_game_modal',
          submitted: false,
          joinedAt: existingJoined?.joinedAt || new Date().toISOString(),
        });
      }

      // If this device already completed the puzzle before joining, submit immediately and show dashboard
      if (hasCompletedGame && !alreadySubmitted) {
        const submitBtn = _ocQ(card, 'fa-oc-join-submit-btn');
        if (submitBtn) submitBtn.disabled = true;
        const subRes = await submitOpenChallengeEntry(
          challenge.id,
          Object.assign({}, entrySource, { playerName: cleaned })
        );
        if (subRes?.status === 'success' || subRes?.status === 'pending_sync' || subRes?.terminal) {
          if (
            challenge?.id &&
            runtimeState.pendingOpenChallengeEntry?.challengeId === challenge.id
          ) {
            runtimeState.pendingOpenChallengeEntry = null;
          }
        }
        if (
          subRes?.status === 'pending_sync' ||
          subRes?.synced === false ||
          subRes?.localFallback
        ) {
          toast(_ocSubmitUnsyncedMsg(), 'error');
        }
        const updated = subRes?.challenge || challenge;
        renderOpenChallengeBanner(updated);
        if (window.FootyUI?._challengeApi) {
          runtimeState.refreshModalChallengeCards?.(window.FootyUI._challengeApi, {
            skipAutoSubmit: true,
          });
        }
        _renderDashboardView(card, updated, { shareSurface: 'oc_join_submit' });
        _focusOpenChallengeView('#fa-oc-copy-btn');
        return;
      }

      renderOpenChallengeBanner(challenge);
      if (window.FootyUI?._challengeApi) {
        runtimeState.refreshModalChallengeCards?.(window.FootyUI._challengeApi, {
          skipAutoSubmit: alreadySubmitted,
        });
      }
      if (alreadySubmitted) {
        _renderDashboardView(card, runtimeState.activeOpenChallenge || challenge, {
          shareSurface: 'oc_join_submit',
        });
        _focusOpenChallengeView('#fa-oc-copy-btn');
        return;
      }
      closeOpenChallengeModal();
    };
  }
}

function _renderDashboardView(card, challenge, opts = {}) {
  if (!opts.skipTrack) {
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
  }
  const title = _ocT('oc_title', 'Open Challenge', 'Reto Abierto');
  const sub = _resolvePuzzleSubtitle(challenge.gameId, challenge.puzzleNum, challenge.creatorName);
  const shareUrl = buildOpenChallengeUrl(challenge.id, { ...challenge, utmSource: 'copy_link' });
  const imageShareUrl = buildOpenChallengeUrl(challenge.id, { ...challenge, utmSource: 'image' });
  const waShareUrl = buildOpenChallengeUrl(challenge.id, { ...challenge, utmSource: 'whatsapp' });
  const mode = getChallengeModeMeta(challenge.gameId);
  const ranked = rankOpenChallengeEntries(challenge.entries || [], challenge.gameId);
  const myParticipantId = getOpenChallengeParticipantId();
  const joined = _readJoinedOpenChallenge(challenge.id);
  const myEntry = ranked.find((r) => _isOpenChallengeEntryMe(r, myParticipantId));

  const totalPlayers = ranked.length;
  const winCount = ranked.filter((r) => _ocOutcomeRank(r) === 2).length;
  const solvedPct = totalPlayers > 0 ? Math.round((winCount / totalPlayers) * 100) : 0;
  const timed = ranked
    .filter((r) => _ocOutcomeRank(r) === 2)
    .map((r) => Number(r.solveTimeSec))
    .filter((t) => Number.isFinite(t) && t > 0);
  const bestTimeStr = timed.length ? formatSolveTime(Math.min(...timed)) : '—';

  const lang = getLocale();
  const copyLabel = _ocT('oc_copy_link', 'Copy Link', 'Copiar Enlace');
  const shareUrlAria = _tKey(
    'oc_share_url_aria',
    lang === 'pt' ? 'Link do desafio' : lang === 'es' ? 'Enlace del reto' : 'Challenge share link',
    {},
    lang
  );
  const imageLabel = _ocT('oc_share_image', 'Share Image', 'Compartir Imagen');
  const refreshLabel = _ocT('oc_refresh', 'Refresh', 'Actualizar');
  const refreshAria = _ocT('oc_refresh_aria', 'Refresh leaderboard', 'Actualizar clasificación');
  const shareToggleLabel = _ocT('oc_share_challenge', 'Share Challenge', 'Compartir Reto');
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
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const rowsHtml = ranked
      .map((row) => {
        const isMe = _isOpenChallengeEntryMe(row, myParticipantId);
        const isHost = _isOpenChallengeEntryHost(row, challenge);
        const fmt = formatChallengeStats({
          gameId: challenge.gameId,
          score: num(row.score),
          maxScore: num(row.maxScore),
          lives: num(row.lives),
          outcome: row.outcome,
          lang,
        });
        const medal = ['🥇', '🥈', '🥉'][row.rank - 1] || `#${row.rank}`;
        const outcomeCls =
          row.outcome === 'win' ? 'is-win' : row.outcome === 'partial' ? 'is-partial' : 'is-loss';
        const livesText =
          fmt.showLives && Number.isFinite(Number(row.lives)) ? `❤️ ${Number(row.lives)}` : '—';
        const timeText = num(row.solveTimeSec) > 0 ? formatSolveTime(row.solveTimeSec) : '—';
        const raritySub =
          row.rarityScore != null && Number.isFinite(Number(row.rarityScore))
            ? `<span class="fa-oc-substat">💎 ${Math.round(Number(row.rarityScore))}</span>`
            : '';
        return (
          `<tr class="fa-oc-row${isMe ? ' is-current-player' : ''}">` +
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

    const boardRegionAria = _ocT(
      'oc_leaderboard_region_aria',
      'Open Challenge leaderboard',
      'Clasificación del Reto Abierto'
    );

    boardHtml =
      `<div class="fa-oc-table-wrap fa-scroll-region" tabindex="0" role="region" aria-label="${escapeStatsHtml(boardRegionAria)}">` +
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

  const syncState = getOpenChallengeSyncState(challenge.id);
  const retryLabel = _ocT('oc_retry_cta', 'Retry Sync', 'Reintentar');
  let syncNoticeHtml = '';
  if (syncState?.status === 'pending_sync') {
    const badgeLabel = _ocT('oc_pending_badge', 'Pending sync', 'Sincronización pendiente');
    const noticeMsg = getOpenChallengeSyncCopy('transient');
    syncNoticeHtml =
      `<div class="fa-oc-sync-banner is-pending" role="status">` +
      `<div class="fa-oc-sync-copy">` +
      `<span class="fa-oc-sync-badge">${faIconSvg(ICON_WARNING, 13)}<span>${escapeStatsHtml(badgeLabel)}</span></span>` +
      `<span class="fa-oc-sync-text">${escapeStatsHtml(noticeMsg)}</span>` +
      `</div>` +
      `<button id="fa-oc-retry-sync-btn" type="button" class="fa-oc-retry-btn">${faIconSvg(ICON_ROTATE_RIGHT, 14)}<span>${escapeStatsHtml(retryLabel)}</span></button>` +
      `</div>`;
  } else if (syncState?.status === 'terminal_error') {
    const errMsg = getOpenChallengeSyncCopy(syncState.errorCode);
    syncNoticeHtml =
      `<div class="fa-oc-sync-banner is-error" role="alert">` +
      `<div class="fa-oc-sync-copy">` +
      `${faIconSvg(ICON_WARNING, 15, 'shrink-0')}` +
      `<span class="fa-oc-sync-text">${escapeStatsHtml(errMsg)}</span>` +
      `</div>` +
      `</div>`;
  }

  const returningBanner =
    opts.returning && myEntry
      ? `<div class="fa-oc-returning-note">${escapeStatsHtml(_ocT('oc_returning_notice', `Welcome back, ${myEntry.playerName}! Your result is already recorded on this leaderboard.`, `¡Bienvenido de nuevo, ${myEntry.playerName}! Tu resultado ya está guardado en esta clasificación.`, { name: myEntry.playerName }))}</div>`
      : '';

  const seriesSummary =
    challenge.seriesSummary && typeof challenge.seriesSummary === 'object'
      ? challenge.seriesSummary
      : null;
  const showSeriesBanner = Boolean(
    seriesSummary &&
    (Number(seriesSummary.totalRounds) >= 2 ||
      Number(seriesSummary.roundNumber) >= 2 ||
      Number(seriesSummary.completedRounds) >= 1)
  );
  const seriesRoundNum = Math.max(
    1,
    Number(seriesSummary?.roundNumber) || Number(seriesSummary?.totalRounds) || 1
  );
  const seriesParticipants = Array.isArray(seriesSummary?.participants)
    ? seriesSummary.participants
    : [];
  let seriesBannerHtml = '';
  if (showSeriesBanner) {
    const seriesRoundLabel = _ocT(
      'oc_series_round_label',
      `Series (Round ${seriesRoundNum})`,
      `Serie (Ronda ${seriesRoundNum})`,
      { round: seriesRoundNum }
    );
    const seriesAria = _ocT('oc_series_aria', 'Series rivalry scoreboard', 'Marcador de la serie');
    const pillsHtml = seriesParticipants
      .slice(0, 4)
      .map((p) => {
        const w = Number(p.wins) || 0;
        const d = Number(p.draws) || 0;
        const l = Number(p.losses) || 0;
        const wdl = _ocT('oc_series_wdl_short', `${w}W-${d}D-${l}L`, `${w}V-${d}E-${l}D`, {
          w,
          d,
          l,
        });
        return (
          `<span class="fa-oc-series-pill${p.isMe ? ' is-me' : ''}">` +
          `<span class="fa-oc-series-name">${escapeStatsHtml(p.playerName || 'Player')}</span>` +
          `<span class="fa-oc-series-wdl">${escapeStatsHtml(wdl)}</span>` +
          `</span>`
        );
      })
      .join('');
    seriesBannerHtml =
      `<div id="fa-oc-series-strip" class="fa-oc-series-strip" role="region" aria-label="${escapeStatsHtml(seriesAria)}">` +
      `<div class="fa-oc-series-head">` +
      `${faIconSvg(ICON_EMOJI_EVENTS, 15, 'fa-oc-series-icon')}` +
      `<span class="fa-oc-series-label">${escapeStatsHtml(seriesRoundLabel)}</span>` +
      `</div>` +
      (pillsHtml ? `<div class="fa-oc-series-tallies">${pillsHtml}</div>` : '') +
      `</div>`;
  }

  const needsPlayCta =
    !myEntry &&
    ranked.length > 0 &&
    syncState?.status !== 'pending_sync' &&
    syncState?.status !== 'terminal_error';
  const playCtaHtml = needsPlayCta
    ? `<button id="fa-oc-play-now-btn" type="button" class="fa-oc-primary-btn fa-oc-play-cta">${escapeStatsHtml(joined?.playerName ? playLabel : _ocT('oc_join_cta', 'Join & Play', 'Unirme y Jugar'))}</button>`
    : '';
  const nextChallengeId = normalizeOpenChallengeId(challenge.nextChallengeId);
  const rematchTarget =
    !nextChallengeId && myEntry ? resolveOpenChallengeRematchTarget(challenge, { lang }) : null;
  let rematchCtaHtml = '';
  if (nextChallengeId) {
    const nextRoundLabel = _ocT(
      'oc_join_next_round_cta',
      'Join Next Round',
      'Unirme a la Siguiente Ronda'
    );
    rematchCtaHtml = `<button id="fa-oc-next-round-btn" type="button" class="fa-oc-primary-btn fa-oc-next-round-btn" data-next-challenge-id="${escapeStatsHtml(nextChallengeId)}">${faIconSvg(ICON_EMOJI_EVENTS, 16)}<span>${escapeStatsHtml(nextRoundLabel)}</span></button>`;
  } else if (rematchTarget) {
    const rematchLabel =
      rematchTarget.type === 'game'
        ? _ocT(
            'oc_rematch_next_cta',
            `Next Puzzle Rematch: ${rematchTarget.title}`,
            `Revancha Siguiente Reto: ${rematchTarget.title}`,
            { game: rematchTarget.title }
          )
        : _ocT(
            'oc_rematch_all_done_cta',
            'All Done! Browse Open Challenges',
            '¡Todo Completado! Ver Retos Abiertos'
          );
    rematchCtaHtml = `<button id="fa-oc-rematch-btn" type="button" class="fa-oc-primary-btn fa-oc-rematch-btn" data-rematch-type="${escapeStatsHtml(rematchTarget.type)}" data-rematch-url="${escapeStatsHtml(rematchTarget.url)}">${faIconSvg(ICON_EMOJI_EVENTS, 16)}<span>${escapeStatsHtml(rematchLabel)}</span></button>`;
  }
  const shareExpanded =
    typeof opts.shareExpanded === 'boolean'
      ? opts.shareExpanded
      : Boolean(opts.justCreated || myEntry || !needsPlayCta);
  const refreshHeaderBtnHtml = `<button id="fa-oc-refresh-btn" type="button" class="fa-oc-icon-btn" aria-label="${escapeStatsHtml(refreshAria)}" title="${escapeStatsHtml(refreshLabel)}">${faIconSvg(ICON_ROTATE_RIGHT, 20)}</button>`;
  const shareDrawerHtml =
    `<button id="fa-oc-share-toggle-btn" type="button" class="fa-oc-secondary-btn fa-oc-share-toggle" aria-expanded="${shareExpanded ? 'true' : 'false'}" aria-controls="fa-oc-share-drawer">` +
    `${faIconSvg(_CH_ICON_SHARE, 16, 'fa-oc-share-toggle-icon')}` +
    `<span>${escapeStatsHtml(shareToggleLabel)}</span>` +
    `${faIconSvg(_CH_ICON_CHEVRON_DOWN, 16, 'fa-oc-share-toggle-chevron')}` +
    `</button>` +
    `<div id="fa-oc-share-drawer" class="fa-oc-share-drawer${shareExpanded ? '' : ' hidden'}"${shareExpanded ? '' : ' hidden'}>` +
    `<div class="fa-oc-share-bar">` +
    `<input id="fa-oc-share-url-input" class="fa-oc-url-input" type="text" readonly value="${escapeStatsHtml(shareUrl)}" aria-label="${escapeStatsHtml(shareUrlAria)}" />` +
    `<div class="fa-oc-share-actions">` +
    `<button id="fa-oc-copy-btn" type="button" class="fa-oc-action-btn fa-oc-action-btn--accent">${faIconSvg(_CH_ICON_LINK, 15)}<span>${escapeStatsHtml(copyLabel)}</span></button>` +
    `<button id="fa-oc-image-btn" type="button" class="fa-oc-action-btn">${faIconSvg(ICON_DOWNLOAD, 15)}<span>${escapeStatsHtml(imageLabel)}</span></button>` +
    `<button id="fa-oc-wa-btn" type="button" class="fa-oc-action-btn fa-oc-action-btn--wa">${faIconSvg(_CH_ICON_CHAT, 15)}<span>WhatsApp</span></button>` +
    `</div>` +
    `</div>` +
    `</div>`;

  _ocSetCardBody(
    card,
    title,
    sub,
    syncNoticeHtml +
      returningBanner +
      seriesBannerHtml +
      `<div class="fa-oc-summary-strip">` +
      `<div class="fa-oc-metric"><span class="fa-oc-metric-val">${totalPlayers}</span><span class="fa-oc-metric-lbl">${escapeStatsHtml(_ocT('oc_stat_players', 'Players', 'Jugadores'))}</span></div>` +
      `<div class="fa-oc-metric"><span class="fa-oc-metric-val">${solvedPct}%</span><span class="fa-oc-metric-lbl">${escapeStatsHtml(_ocT('oc_stat_solved', 'Solved', 'Resueltos'))}</span></div>` +
      `<div class="fa-oc-metric"><span class="fa-oc-metric-val">${escapeStatsHtml(bestTimeStr)}</span><span class="fa-oc-metric-lbl">${escapeStatsHtml(_ocT('oc_stat_best_time', 'Best Time', 'Mejor Tiempo'))}</span></div>` +
      `</div>` +
      boardHtml,
    {
      headerActionsHtml: refreshHeaderBtnHtml,
      footerHtml: playCtaHtml + rematchCtaHtml + shareDrawerHtml,
    }
  );

  const shareToggleBtn = _ocQ(card, 'fa-oc-share-toggle-btn');
  const shareDrawer = _ocQ(card, 'fa-oc-share-drawer');
  if (shareToggleBtn && shareDrawer) {
    shareToggleBtn.onclick = () => {
      const nextExpanded = shareToggleBtn.getAttribute?.('aria-expanded') !== 'true';
      shareToggleBtn.setAttribute?.('aria-expanded', nextExpanded ? 'true' : 'false');
      if (nextExpanded) {
        shareDrawer.classList?.remove?.('hidden');
        shareDrawer.removeAttribute?.('hidden');
      } else {
        shareDrawer.classList?.add?.('hidden');
        shareDrawer.setAttribute?.('hidden', '');
      }
      trackEvent('open_challenge_share_drawer_toggled', {
        gameId: challenge.gameId,
        puzzleNum: challenge.puzzleNum,
        challenge_id: challenge.id,
        share_surface: 'oc_dashboard',
        value: nextExpanded ? 'open' : 'close',
      });
    };
  }

  const copyBtn = _ocQ(card, 'fa-oc-copy-btn');
  if (copyBtn) {
    copyBtn.onclick = () => _ocCopyAndShare(challenge, shareUrl, 'oc_dashboard');
  }

  const imageBtn = _ocQ(card, 'fa-oc-image-btn');
  if (imageBtn) {
    imageBtn.onclick = () => {
      if (imageBtn.disabled) return;
      const defaultHtml = imageBtn.innerHTML;
      const waitLabel = _ocT('img_wait', 'CREATING...', 'CREANDO...');
      const savedLabel = _ocT('img_saved', 'SAVED!', '¡LISTO!');
      imageBtn.disabled = true;
      imageBtn.innerHTML = `${faIconSvg(ICON_DOWNLOAD, 15)}<span>${escapeStatsHtml(waitLabel)}</span>`;
      Promise.resolve(
        window.FootyUI?.shareOpenChallengeImage?.({
          challenge,
          ranked,
          myParticipantId,
          seriesSummary: showSeriesBanner ? seriesSummary : null,
          shareUrl: imageShareUrl,
          shareSurface: 'oc_dashboard',
        })
      )
        .then((res) => {
          if (
            res &&
            (res.method === 'web_share_image' ||
              (res.method === 'image_download' && res.downloaded !== false))
          ) {
            imageBtn.innerHTML = `${faIconSvg(ICON_DOWNLOAD, 15)}<span>${escapeStatsHtml(savedLabel)}</span>`;
            setTimeout(() => {
              imageBtn.innerHTML = defaultHtml;
              imageBtn.disabled = false;
            }, 1400);
          } else {
            imageBtn.innerHTML = defaultHtml;
            imageBtn.disabled = false;
          }
        })
        .catch(() => {
          imageBtn.innerHTML = defaultHtml;
          imageBtn.disabled = false;
        });
    };
  }

  const waBtn = _ocQ(card, 'fa-oc-wa-btn');
  if (waBtn) {
    waBtn.onclick = () => {
      const gameName = getGameDisplayName ? getGameDisplayName(challenge.gameId) : challenge.gameId;
      const numVal = Number(challenge.puzzleNum);
      const hasValidNum = Number.isInteger(numVal) && numVal > 0;
      const gameLabel = hasValidNum ? `${gameName} #${numVal}` : gameName;
      let msg = _ocT(
        hasValidNum ? 'oc_share_wa_text' : 'oc_share_wa_text_no_num',
        `⚽ Join my Playmaker Open Challenge (${gameLabel})! Play the exact same puzzle and see where you rank: ${waShareUrl}`,
        `⚽ ¡Únete a mi Reto Abierto de Playmaker (${gameLabel})! Juega el mismo reto y mira tu puesto: ${waShareUrl}`,
        hasValidNum
          ? { game: gameName, num: numVal, url: waShareUrl }
          : { game: gameName, url: waShareUrl }
      );
      if (showSeriesBanner && seriesParticipants.length > 0) {
        let tallyStr;
        if (seriesParticipants.length === 2) {
          const [p1, p2] = seriesParticipants;
          const d = Number(p1.draws) || 0;
          const drawSuffix =
            d > 0 ? ` (${_ocT('oc_series_draws_short', `${d}D`, `${d}E`, { d })})` : '';
          tallyStr = `${p1.playerName} ${Number(p1.wins) || 0}-${Number(p2.wins) || 0} ${p2.playerName}${drawSuffix}`;
        } else {
          tallyStr = seriesParticipants
            .slice(0, 3)
            .map((p) => {
              const w = Number(p.wins) || 0;
              const d = Number(p.draws) || 0;
              const l = Number(p.losses) || 0;
              return `${p.playerName} ${_ocT('oc_series_wdl_short', `${w}W-${d}D-${l}L`, `${w}V-${d}E-${l}D`, { w, d, l })}`;
            })
            .join(' · ');
        }
        const seriesLine = _ocT(
          'oc_series_share_line',
          `🏆 Series (Round ${seriesRoundNum}): ${tallyStr}`,
          `🏆 Serie (Ronda ${seriesRoundNum}): ${tallyStr}`,
          { round: seriesRoundNum, tally: tallyStr }
        );
        msg = `${seriesLine}\n${msg}`;
      }
      const { opened } = openExternalPopup(`https://wa.me/?text=${encodeURIComponent(msg)}`);
      if (opened) {
        _ocTrackShare(challenge, 'oc_dashboard', 'whatsapp', 'whatsapp', waShareUrl);
        return;
      }
      copyTextWithFallback(msg).then((copied) => {
        if (copied) {
          toast(
            _ocT(
              'popup_blocked_copied_toast',
              'Pop-up blocked — result copied to clipboard! 📋',
              'Ventana bloqueada — ¡resultado copiado al portapapeles! 📋',
              null,
              'Pop-up bloqueado — resultado copiado para a área de transferência! 📋'
            ),
            'info'
          );
        } else {
          toast(
            _ocT(
              'popup_blocked_manual_toast',
              'Pop-up blocked — copy your result below.',
              'Ventana bloqueada — copia tu resultado abajo.',
              null,
              'Pop-up bloqueado — copie seu resultado abaixo.'
            ),
            'error'
          );
        }
        _ocTrackShare(
          challenge,
          'oc_dashboard',
          copied ? 'popup_blocked_clipboard' : 'popup_blocked_manual_copy',
          'whatsapp',
          waShareUrl,
          { outcome_reason: 'popup_blocked' }
        );
      });
    };
  }

  const refreshBtn = _ocQ(card, 'fa-oc-refresh-btn');
  if (refreshBtn) {
    refreshBtn.onclick = async () => {
      const wasShareExpanded = shareToggleBtn?.getAttribute?.('aria-expanded') === 'true';
      refreshBtn.disabled = true;
      refreshBtn.setAttribute?.(
        'aria-label',
        _ocT('oc_refreshing', 'Refreshing...', 'Actualizando...')
      );
      let syncedChallenge = null;
      if (getOpenChallengeSyncState(challenge.id)?.status === 'pending_sync') {
        const syncRes = await retryPendingOpenChallengeSync(challenge.id, {
          method: 'manual_refresh',
          shareSurface: 'oc_dashboard_refresh',
        });
        if (syncRes?.status === 'success' && syncRes.challenge) {
          syncedChallenge = syncRes.challenge;
        }
      }
      const res = await fetchOpenChallenge(challenge.id);
      const updatedChallenge =
        res?.status === 'success' && res.challenge && !res.fromCache
          ? res.challenge
          : syncedChallenge;
      if (updatedChallenge) {
        runtimeState.activeOpenChallenge = updatedChallenge;
        renderOpenChallengeBanner(updatedChallenge);
        _renderDashboardView(card, updatedChallenge, {
          shareSurface: 'oc_dashboard_refresh',
          isRefresh: true,
          shareExpanded: wasShareExpanded,
        });
        _focusOpenChallengeView('#fa-oc-refresh-btn');
        toast(
          syncedChallenge
            ? _ocT(
                'oc_sync_success',
                'Score synced to the leaderboard!',
                '¡Puntuación sincronizada en la clasificación!'
              )
            : _ocT('oc_updated_now', 'Updated just now', 'Actualizado ahora')
        );
      } else {
        refreshBtn.disabled = false;
        refreshBtn.setAttribute?.('aria-label', refreshAria);
        if (res?.status === 'rate_limited') {
          const retryAfterSec = _ocNormalizeRetryAfterSec(res.retryAfterSec) || 60;
          trackEvent('open_challenge_rate_limited', {
            gameId: challenge.gameId,
            puzzleNum: challenge.puzzleNum,
            challenge_id: challenge.id,
            method: 'refresh',
            share_surface: 'oc_dashboard_refresh',
            retry_after_sec: retryAfterSec,
            extraDetails: `challenge_id: ${challenge.id} | method: refresh | share_surface: oc_dashboard_refresh | retry_after_sec: ${retryAfterSec}`,
          });
        }
        toast(
          res?.status === 'rate_limited'
            ? _ocRateLimitMsg(res.retryAfterSec, 'refresh')
            : res?.fromCache
              ? _ocT(
                  'oc_refresh_cached_error',
                  "Couldn't refresh live rankings. Showing last saved standings.",
                  'No se pudo actualizar la clasificación en vivo. Mostrando los últimos resultados guardados.'
                )
              : _ocT(
                  'oc_refresh_error',
                  "Couldn't refresh live rankings right now. Please try again.",
                  'No se pudo actualizar la clasificación en vivo ahora mismo. Inténtalo de nuevo.'
                ),
          'error'
        );
      }
    };
  }

  const retrySyncBtn = _ocQ(card, 'fa-oc-retry-sync-btn');
  if (retrySyncBtn) {
    retrySyncBtn.onclick = async () => {
      retrySyncBtn.disabled = true;
      retrySyncBtn.innerHTML = `${faIconSvg(ICON_ROTATE_RIGHT, 14)}<span>${escapeStatsHtml(_ocT('oc_retrying', 'Syncing...', 'Sincronizando...'))}</span>`;
      const syncRes = await retryPendingOpenChallengeSync(challenge.id, {
        method: 'manual_retry',
        shareSurface: 'oc_dashboard',
      });
      if (syncRes?.status === 'success' && syncRes.challenge) {
        renderOpenChallengeBanner(syncRes.challenge);
        _renderDashboardView(card, syncRes.challenge, {
          shareSurface: 'oc_dashboard_retry',
          skipTrack: true,
        });
        _focusOpenChallengeView('#fa-oc-copy-btn');
        toast(
          _ocT(
            'oc_sync_success',
            'Score synced to the leaderboard!',
            '¡Puntuación sincronizada en la clasificación!'
          )
        );
      } else {
        _renderDashboardView(card, syncRes?.challenge || challenge, {
          shareSurface: 'oc_dashboard_retry',
          skipTrack: true,
        });
        _focusOpenChallengeView(syncRes?.terminal ? '#fa-oc-copy-btn' : '#fa-oc-retry-sync-btn');
        toast(
          syncRes?.terminal || (syncRes?.errorCode === 'rate_limited' && syncRes?.message)
            ? syncRes.message
            : _ocT(
                'oc_sync_still_pending',
                'Still couldn’t sync. We’ll keep your score queued.',
                'Aún no se pudo sincronizar. Mantendremos tu puntuación en cola.'
              ),
          syncRes?.errorCode === 'rate_limited' ? 'error' : undefined
        );
      }
    };
  }

  const playNowBtn = _ocQ(card, 'fa-oc-play-now-btn');
  if (playNowBtn) {
    playNowBtn.onclick = () => {
      if (!joined?.playerName) {
        _renderJoinView(card, challenge);
        _focusOpenChallengeView('#fa-oc-join-name-input');
      } else {
        closeOpenChallengeModal();
      }
    };
  }

  const nextRoundBtn = _ocQ(card, 'fa-oc-next-round-btn');
  if (nextRoundBtn && nextChallengeId) {
    nextRoundBtn.onclick = async () => {
      if (nextRoundBtn.disabled) return;
      nextRoundBtn.disabled = true;
      trackEvent('open_challenge_next_round_clicked', {
        gameId: challenge.gameId,
        puzzleNum: challenge.puzzleNum,
        challenge_id: challenge.id,
        locale: lang,
        useBeacon: true,
        extraDetails: `challenge_id: ${challenge.id} | next_challenge_id: ${nextChallengeId}`,
      });
      let targetUrl;
      const nextRes = await fetchOpenChallenge(nextChallengeId);
      if (nextRes?.status === 'rate_limited') {
        const retryAfterSec = _ocNormalizeRetryAfterSec(nextRes.retryAfterSec) || 60;
        trackEvent('open_challenge_rate_limited', {
          gameId: challenge.gameId,
          puzzleNum: challenge.puzzleNum,
          challenge_id: nextChallengeId,
          method: 'next_round',
          share_surface: 'oc_dashboard_next_round',
          retry_after_sec: retryAfterSec,
          extraDetails: `challenge_id: ${nextChallengeId} | method: next_round | share_surface: oc_dashboard_next_round | retry_after_sec: ${retryAfterSec}`,
        });
        nextRoundBtn.disabled = false;
        toast(_ocRateLimitMsg(nextRes.retryAfterSec, 'load'), 'error');
        return;
      }
      if (nextRes?.status === 'success' && nextRes.challenge) {
        targetUrl = buildOpenChallengeUrl(nextRes.challenge.id, {
          gameId: nextRes.challenge.gameId,
          puzzleNum: nextRes.challenge.puzzleNum,
          leagueSlug: nextRes.challenge.leagueSlug,
          matchId: nextRes.challenge.matchId,
          lang,
        });
      } else {
        nextRoundBtn.disabled = false;
        const errMsg =
          nextRes?.status === 'not_found'
            ? _ocT(
                'oc_next_round_not_found',
                'Next round challenge is no longer available.',
                'La siguiente ronda ya no está disponible.'
              )
            : _ocT(
                'oc_next_round_network_error',
                "Couldn't load the next round. Check your connection and try again.",
                'Error al cargar. Comprueba tu conexión.'
              );
        toast(errMsg, 'error');
        return;
      }
      if (typeof opts.onNavigate === 'function') {
        opts.onNavigate(targetUrl, {
          type: 'next_round',
          challengeId: nextChallengeId,
          url: targetUrl,
        });
      } else if (typeof window !== 'undefined' && window.location) {
        if (typeof window.location.assign === 'function') {
          window.location.assign(targetUrl);
        } else {
          window.location.href = targetUrl;
        }
      }
    };
  }

  const rematchBtn = _ocQ(card, 'fa-oc-rematch-btn');
  if (rematchBtn && rematchTarget) {
    rematchBtn.onclick = () => {
      trackEvent('open_challenge_rematch_clicked', {
        gameId: challenge.gameId,
        puzzleNum: challenge.puzzleNum,
        challenge_id: challenge.id,
        from_game: challenge.gameId,
        to_game: rematchTarget.gameId,
        locale: lang,
        useBeacon: true,
        extraDetails: `challenge_id: ${challenge.id} | from_game: ${challenge.gameId} | to_game: ${rematchTarget.gameId} | target_type: ${rematchTarget.type}`,
      });
      if (typeof opts.onNavigate === 'function') {
        opts.onNavigate(rematchTarget.url, rematchTarget);
      } else if (typeof window !== 'undefined' && window.location) {
        if (typeof window.location.assign === 'function') {
          window.location.assign(rematchTarget.url);
        } else {
          window.location.href = rematchTarget.url;
        }
      }
    };
  }
}

export function resolveOpenChallengeRematchTarget(challenge, opts = {}) {
  const lang = opts.lang || getLocale();
  const excludeGameId =
    opts.excludeGameId !== undefined ? opts.excludeGameId : challenge?.gameId || '';
  const snap = FootyDailyProgress.getSnapshot({
    context: 'game',
    lang,
    excludeGameId,
    ...(opts.snapshotOpts || {}),
  });
  if (snap?.nextGame?.url) {
    const baseUrl = snap.nextGame.url;
    const sep = baseUrl.includes('?') ? '&' : '?';
    const parentId = normalizeOpenChallengeId(challenge?.id);
    const parentQuery = parentId ? `&oc_parent=${encodeURIComponent(parentId)}` : '';
    return {
      type: 'game',
      game: snap.nextGame,
      gameId: snap.nextGame.id || '',
      title: snap.nextGame.title || snap.nextGame.id || '',
      url: `${baseUrl}${sep}oc_rematch=1${parentQuery}`,
      parentChallengeId: parentId,
      locale: lang,
      league: snap.league || '',
    };
  }
  const lobbyBase = `${getLocalePrefix(lang)}/`;
  return {
    type: 'lobby',
    game: null,
    gameId: 'lobby',
    title: '',
    url: `${lobbyBase}?cat=open_challenge`,
    locale: lang,
    league: snap?.league || '',
  };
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

  const pendingEntry =
    opts.pendingEntry && opts.pendingEntry.score !== undefined
      ? opts.pendingEntry
      : active?.id &&
          runtimeState.pendingOpenChallengeEntry?.challengeId === active.id &&
          runtimeState.pendingOpenChallengeEntry?.entry?.score !== undefined
        ? runtimeState.pendingOpenChallengeEntry.entry
        : null;

  if (mode === 'join' && active) {
    _renderJoinView(card, active, { pendingEntry });
  } else if (mode === 'dashboard' && active) {
    _renderDashboardView(card, active, {
      returning: Boolean(opts.returning),
      shareSurface: opts.shareSurface || 'header_btn',
      isRefresh: Boolean(opts.isRefresh),
      onNavigate: opts.onNavigate,
    });
    const modalSyncState = getOpenChallengeSyncState(active.id);
    if (
      !opts.skipAutoRetry &&
      modalSyncState?.status === 'pending_sync' &&
      modalSyncState.canAutoRetry
    ) {
      retryPendingOpenChallengeSync(active.id, {
        method: 'auto_retry',
        shareSurface: opts.shareSurface || 'header_btn',
      })
        .then((syncRes) => {
          if (syncRes?.status === 'success' && syncRes.challenge) {
            renderOpenChallengeBanner(syncRes.challenge);
            if (!modal.classList?.contains('hidden')) {
              _renderDashboardView(card, syncRes.challenge, {
                shareSurface: opts.shareSurface || 'header_btn',
                isRefresh: true,
                skipTrack: true,
              });
              _focusOpenChallengeView('#fa-oc-copy-btn');
            }
          } else if (syncRes?.terminal && !modal.classList?.contains('hidden')) {
            _renderDashboardView(card, syncRes.challenge || active, {
              shareSurface: opts.shareSurface || 'header_btn',
              skipTrack: true,
            });
            _focusOpenChallengeView('#fa-oc-copy-btn');
          }
        })
        .catch(() => {});
    }
  } else {
    _renderCreateView(card, {
      gameId,
      puzzleNum,
      leagueSlug,
      initialEntry: opts.initialEntry || null,
      entrySource: opts.entrySource || opts.entry_source || opts.shareSurface || 'direct',
      parentChallengeId: _resolveScopedRematchParentId(
        gameId,
        puzzleNum,
        leagueSlug,
        opts.parentChallengeId
      ),
      onNavigate: opts.onNavigate,
    });
  }

  modal.classList?.remove('hidden');
  FootyDialog.open(modal, {
    triggerEl: opts.triggerEl || null,
    onRequestClose: closeOpenChallengeModal,
  });
  return modal;
}

function renderOpenChallengeMismatchBanner(challenge) {
  if (!challenge || !challenge.id) return null;
  const mount = resolveChallengeBannerMount();
  if (!mount) return null;

  const lang = getLocale();
  const targetUrl = buildOpenChallengeUrl(challenge.id, {
    gameId: challenge.gameId,
    puzzleNum: challenge.puzzleNum,
    leagueSlug: challenge.leagueSlug,
    matchId: challenge.matchId,
    lang,
  });
  const gameName = getGameDisplayName ? getGameDisplayName(challenge.gameId) : challenge.gameId;
  const targetLabel =
    challenge.puzzleNum > 0
      ? `${gameName || 'Playmaker'} #${challenge.puzzleNum}`
      : gameName || 'Playmaker';
  const msgText = _ocT(
    'oc_scope_mismatch_banner',
    `This Open Challenge is for ${targetLabel}, not this puzzle.`,
    `Este Reto Abierto es para ${targetLabel}, no para este reto.`,
    { target: targetLabel }
  );
  const ctaLabel = _ocT('oc_scope_mismatch_cta', 'Open Puzzle', 'Ir al Reto');
  const dismissLabel = _ocT('challenge_dismiss_aria', 'Dismiss challenge', 'Ocultar reto');
  const bannerLabel = _ocT(
    'oc_scope_mismatch_aria',
    'Different puzzle challenge',
    'Reto de otro día'
  );

  let banner = $id('fa-challenge-banner');
  if (!banner) {
    banner = $el('div');
    banner.id = 'fa-challenge-banner';
    mount.anchorParent.insertBefore(banner, mount.anchorBefore || null);
  }
  banner.classList?.remove('hidden', 'fa-challenge-banner--open');
  banner.classList?.add('fa-challenge-banner--invalid', 'fa-challenge-banner--mismatch');
  banner.setAttribute?.('data-challenge-id', challenge.id);
  banner.setAttribute?.('role', 'status');
  banner.setAttribute?.('aria-live', 'polite');
  banner.setAttribute?.('aria-label', bannerLabel);
  banner.innerHTML =
    `<div class="fa-challenge-banner-body">` +
    `${faIconSvg(ICON_WARNING, 18, 'fa-challenge-banner-icon shrink-0')}` +
    `<span class="fa-challenge-banner-text">${escapeStatsHtml(msgText)}</span>` +
    `</div>` +
    `<div class="fa-oc-banner-actions">` +
    `<button id="fa-oc-mismatch-go-btn" type="button" class="fa-oc-banner-btn" data-target-url="${escapeStatsHtml(targetUrl)}"><span>${escapeStatsHtml(ctaLabel)}</span></button>` +
    `<button id="fa-challenge-dismiss-btn" type="button" class="fa-challenge-dismiss-btn" aria-label="${escapeStatsHtml(dismissLabel)}">${faIconSvg(ICON_CLOSE, 18)}</button>` +
    `</div>`;

  const goBtn = _ocQ(banner, 'fa-oc-mismatch-go-btn');
  if (goBtn) {
    goBtn.onclick = () => {
      if (targetUrl && typeof window !== 'undefined' && window.location) {
        const meta = getActiveGameMetadata();
        trackEvent('open_challenge_mismatch_redirect', {
          gameId: meta.gameId,
          puzzleNum: meta.puzzleNum,
          challenge_id: challenge.id,
          from_game: meta.gameId,
          to_game: challenge.gameId,
          useBeacon: true,
          extraDetails: `challenge_id: ${challenge.id} | from_game: ${meta.gameId} | to_game: ${challenge.gameId}`,
        });
        window.location.href = targetUrl;
      }
    };
  }
  const dismissBtn = _ocQ(banner, 'fa-challenge-dismiss-btn');
  if (dismissBtn) {
    dismissBtn.onclick = dismissChallengeBanner;
  }
  return banner;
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
        reason: 'malformed_id',
        extraDetails: 'reason: malformed_id | link_type: open_challenge',
      });
      renderInvalidChallengeBanner();
      return null;
    }
    const renderOcLinkError = (reason, extra = {}) => {
      trackEvent('challenge_link_invalid', {
        gameId: meta.gameId,
        puzzleNum: meta.puzzleNum,
        challenge_id: id,
        reason,
        extraDetails: `challenge_id: ${id} | reason: ${reason} | link_type: open_challenge`,
      });
      const banner = renderInvalidChallengeBanner();
      const textEl = banner?.querySelector?.('.fa-challenge-banner-text');
      if (textEl) {
        textEl.textContent =
          reason === 'rate_limited'
            ? extra.message || _ocRateLimitMsg(extra.retryAfterSec, 'load')
            : reason === 'network_error'
              ? _ocT(
                  'oc_load_error_banner',
                  "Couldn't load this Open Challenge right now — check your connection or play solo.",
                  'No pudimos cargar este Reto Abierto ahora mismo — comprueba tu conexión o juega en solitario.'
                )
              : _ocT(
                  'oc_not_found',
                  'This Open Challenge link was not found or has expired — play solo instead!',
                  'Este enlace de Reto Abierto no existe o caducó — ¡juega en solitario!'
                );
      }
      return null;
    };

    let challenge = null;
    const ocInitSyncState = getOpenChallengeSyncState(id);
    if (ocInitSyncState?.status === 'pending_sync' && ocInitSyncState.canAutoRetry) {
      const retryRes = await retryPendingOpenChallengeSync(id, {
        method: 'auto_retry',
        shareSurface: 'oc_returning_link',
      });
      if (retryRes?.status === 'success' && retryRes.challenge) {
        challenge = retryRes.challenge;
      } else if (retryRes?.status === 'not_found') {
        return renderOcLinkError('not_found');
      } else if (retryRes?.status === 'pending_sync' && retryRes.challenge) {
        challenge = retryRes.challenge;
      }
    }

    if (!challenge) {
      const res = await fetchOpenChallenge(id);
      if (res?.status === 'rate_limited') {
        return renderOcLinkError('rate_limited', {
          retryAfterSec: res.retryAfterSec,
          message: res.message,
        });
      }
      if (res?.status !== 'success' || !res.challenge) {
        return renderOcLinkError(res?.status === 'error' ? 'network_error' : 'not_found');
      }
      challenge = res.challenge;
    }

    const scopeCheck = _checkOpenChallengeScope(challenge, meta);
    if (!scopeCheck.matches) {
      runtimeState.activeOpenChallenge = null;
      trackEvent('challenge_link_invalid', {
        gameId: meta.gameId,
        puzzleNum: meta.puzzleNum,
        challenge_id: challenge.id,
        reason: scopeCheck.reason,
        extraDetails: `challenge_id: ${challenge.id} | reason: ${scopeCheck.reason} | link_type: open_challenge`,
      });
      renderOpenChallengeMismatchBanner(challenge);
      return null;
    }

    runtimeState.activeOpenChallenge = challenge;
    _setScopeOpenChallengeId(meta.gameId, meta.puzzleNum, meta.leagueSlug, challenge.id);

    renderOpenChallengeBanner(challenge);

    const participantId = getOpenChallengeParticipantId();
    const joined = _readJoinedOpenChallenge(challenge.id);
    const syncState = getOpenChallengeSyncState(challenge.id);
    const alreadySubmitted = Boolean(
      syncState?.status !== 'pending_sync' &&
      syncState?.status !== 'terminal_error' &&
      (joined?.submitted ||
        (Array.isArray(challenge.entries) &&
          challenge.entries.some((e) => _isOpenChallengeEntryMe(e, participantId))))
    );

    trackEvent('open_challenge_opened', {
      gameId: challenge.gameId || meta.gameId,
      puzzleNum: challenge.puzzleNum || meta.puzzleNum,
      challenge_id: challenge.id,
      extraDetails: `challenge_id: ${challenge.id} | already_submitted: ${alreadySubmitted} | has_joined_name: ${Boolean(joined?.playerName)}`,
    });

    if (
      alreadySubmitted ||
      syncState?.status === 'pending_sync' ||
      syncState?.status === 'terminal_error'
    ) {
      openOpenChallengeModal({
        mode: 'dashboard',
        challenge,
        returning: alreadySubmitted,
        skipAutoRetry: true,
        shareSurface: 'oc_returning_link',
      });
    } else if (!joined?.playerName) {
      openOpenChallengeModal({ mode: 'join', challenge });
    }
    return challenge;
  }

  let existing = getActiveOpenChallenge(meta.gameId, meta.puzzleNum, meta.leagueSlug);
  const searchStr = window.location.search || '';
  const searchParams = new URLSearchParams(searchStr);
  const parentChallengeId = normalizeOpenChallengeId(searchParams.get('oc_parent') || '');
  if (parentChallengeId && !existing) {
    _setScopedRematchParentId(meta.gameId, meta.puzzleNum, meta.leagueSlug, parentChallengeId);
  }
  const wantsOc = /[?&]mode=open-challenge(?:&|$)/.test(searchStr);
  const wantsRematch = /[?&]oc_rematch=1(?:&|$)/.test(searchStr);
  if (existing) {
    const scopedSyncState = getOpenChallengeSyncState(existing.id);
    if (scopedSyncState?.status === 'pending_sync' && scopedSyncState.canAutoRetry) {
      const retryRes = await retryPendingOpenChallengeSync(existing.id, {
        method: 'auto_retry',
        shareSurface: 'init_scoped',
      });
      if (retryRes?.status === 'success' && retryRes.challenge) {
        existing = retryRes.challenge;
        runtimeState.activeOpenChallenge = existing;
      }
    }
    renderOpenChallengeBanner(existing);
  }
  if (wantsRematch) {
    if (existing) {
      openOpenChallengeModal({
        mode: 'dashboard',
        challenge: existing,
        shareSurface: 'oc_rematch_existing',
      });
    } else {
      openOpenChallengeModal({
        mode: 'create',
        entrySource: 'oc_rematch',
        parentChallengeId,
      });
      _focusOpenChallengeView(
        getChallengeName() ? '#fa-oc-submit-create-btn' : '#fa-oc-name-input'
      );
    }
  } else if (wantsOc) {
    openOpenChallengeModal(
      existing
        ? { mode: 'dashboard', challenge: existing, shareSurface: 'lobby_deeplink' }
        : { mode: 'create', entrySource: 'lobby_deeplink' }
    );
  }
  return existing || null;
}

export async function bootChallenges(mod) {
  await initChallenge();
  await initOpenChallenge();
  runtimeState.refreshModalChallengeCards?.(mod);
  return mod;
}
