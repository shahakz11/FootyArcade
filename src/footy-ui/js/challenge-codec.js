// Pure stateless URL challenge payload codec and display-name storage helpers

export const CHALLENGE_SCHEMA_VERSION = 2;
export const CHALLENGE_NAME_STORAGE_KEY = 'fa_challenge_name';
const MAX_CHALLENGE_NAME_LEN = 16;
const MAX_ENCODED_LEN = 220;
const MAX_REASONABLE_SCORE = 100;
const MAX_REASONABLE_LIVES = 20;
const MAX_REASONABLE_RARITY = 10000;
const MAX_REASONABLE_TIME_SEC = 86400;
const MAX_REASONABLE_PUZZLE_NUM = 100000;
const B64URL_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const OUTCOME_TO_CODE = { win: 'w', partial: 'p', loss: 'l' };
const CODE_TO_OUTCOME = { w: 'win', p: 'partial', l: 'loss' };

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

export const isValidStats = (s, m, l) =>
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
const isValidGameId = (g) => typeof g === 'string' && /^[a-z0-9_]{2,32}$/.test(g);
const isValidPuzzleNum = (p) => Number.isInteger(p) && p >= 1 && p <= MAX_REASONABLE_PUZZLE_NUM;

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
  const rawGameId = payload.gameId ?? payload.g;
  if (rawGameId != null && rawGameId !== '') {
    const g = String(rawGameId).trim().toLowerCase();
    if (isValidGameId(g)) compact.g = g;
  }
  const rawPuzzle = payload.puzzleNum ?? payload.p;
  if (rawPuzzle != null && rawPuzzle !== '') {
    const p = Number(rawPuzzle);
    if (isValidPuzzleNum(p)) compact.p = p;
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
  const isSupportedVersion = parsed?.v === 1 || parsed?.v === CHALLENGE_SCHEMA_VERSION;
  const outcome =
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    isSupportedVersion &&
    isValidStats(parsed.s, parsed.m, parsed.l) &&
    (parsed.n === undefined || typeof parsed.n === 'string') &&
    (parsed.r === undefined || isValidRarity(parsed.r)) &&
    (parsed.t === undefined || isValidTimeSec(parsed.t)) &&
    (parsed.g === undefined || isValidGameId(parsed.g)) &&
    (parsed.p === undefined || isValidPuzzleNum(parsed.p)) &&
    typeof parsed.o === 'string'
      ? CODE_TO_OUTCOME[parsed.o]
      : null;
  if (!outcome) return null;

  const decoded = {
    version: parsed.v,
    score: parsed.s,
    maxScore: parsed.m,
    lives: parsed.l,
    outcome,
    name: parsed.n ? sanitizeChallengeName(parsed.n) : '',
  };
  if (parsed.r !== undefined) decoded.rarityScore = parsed.r;
  if (parsed.t !== undefined) decoded.solveTimeSec = parsed.t;
  if (parsed.g !== undefined) decoded.gameId = parsed.g;
  if (parsed.p !== undefined) decoded.puzzleNum = parsed.p;
  return decoded;
}
