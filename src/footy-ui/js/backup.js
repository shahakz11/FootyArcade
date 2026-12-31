// Zero-sign-up client-side Backup & Restore (compact URL-safe base64 code + JSON export/import)
import { todayStr } from './core.js';
import { runtimeState } from './state.js';
import { GAMES_REGISTRY } from './registry.js';
import {
  MAX_STREAK_FREEZES,
  computeArcadeStreakMetrics,
  readAllDailyGameRecords,
  saveArcadeStreakState,
} from './arcade-streak.js';

const _BACKUP_ARCADE_STREAK_KEY = 'footy_v2_arcade_streak';
const _BACKUP_MILESTONES_KEY = 'footy_v2_milestones';
const _BACKUP_PRIVATE_LEAGUES_KEY = 'fa_private_leagues_v1';
const _BACKUP_LEADERBOARD_NICKNAME_KEY = 'fa_daily_lb_nickname';
const _BACKUP_PRIVATE_LEAGUE_MAX_JOINED = 10;
const _BACKUP_LEAGUE_CODE_RE = /^[A-Z0-9]{6}$/;

export const BACKUP_SCHEMA_VERSION = 1;
export const BACKUP_CODE_PREFIX = 'PM1.';
export const MAX_BACKUP_JSON_BYTES = 512 * 1024;
export const MAX_BACKUP_CODE_CHARS = 700 * 1024;
export const MAX_BACKUP_KEYS = 100;

const ALLOWED_GAME_IDS = new Set(GAMES_REGISTRY.map((g) => g.id));
const ALLOWED_STATIC_KEYS = new Set([
  _BACKUP_ARCADE_STREAK_KEY,
  'footy_v2_display_prefs',
  'footy_v2_reminder_prefs',
  _BACKUP_MILESTONES_KEY,
  _BACKUP_PRIVATE_LEAGUES_KEY,
  _BACKUP_LEADERBOARD_NICKNAME_KEY,
]);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const LEAGUE_KEY_RE = /^footy_v2_([a-z0-9_]+)_league_([a-z0-9_-]{1,32})$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const BACKUP_UTC_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const backupIsPlainObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));

function utf8ByteLength(str) {
  if (typeof TextEncoder === 'function') {
    return new TextEncoder().encode(str).length;
  }
  return unescape(encodeURIComponent(str)).length;
}

function bytesToBase64Url(bytes) {
  let b64;
  if (typeof btoa === 'function') {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    b64 = btoa(bin);
  } else if (typeof globalThis !== 'undefined' && globalThis.Buffer) {
    b64 = globalThis.Buffer.from(bytes).toString('base64');
  } else {
    throw new Error('Base64 encoding unavailable');
  }
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64url) {
  const padded =
    b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64url.length % 4)) % 4);
  if (typeof atob === 'function') {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  if (typeof globalThis !== 'undefined' && globalThis.Buffer) {
    return new Uint8Array(globalThis.Buffer.from(padded, 'base64'));
  }
  throw new Error('Base64 decoding unavailable');
}

export function isAllowedBackupKey(key) {
  if (typeof key !== 'string' || FORBIDDEN_KEYS.has(key)) {
    return false;
  }
  if (ALLOWED_STATIC_KEYS.has(key)) return true;
  if (!key.startsWith('footy_v2_')) return false;
  const rawId = key.slice('footy_v2_'.length);
  if (ALLOWED_GAME_IDS.has(rawId)) return true;
  const leagueMatch = LEAGUE_KEY_RE.exec(key);
  if (leagueMatch && ALLOWED_GAME_IDS.has(leagueMatch[1])) return true;
  return false;
}

function sanitizeBackupNickname(raw, { truncate = false } = {}) {
  if (raw === undefined || raw === null) return '';
  let clean = String(raw)
    .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
    .replace(/<[^>]*>/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[<>"'`\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (truncate) clean = clean.slice(0, 16).trim();
  return clean;
}

function normalizeBackupLeagueCode(raw) {
  if (raw === undefined || raw === null) return '';
  const cleaned = String(raw)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  return _BACKUP_LEAGUE_CODE_RE.test(cleaned) ? cleaned : '';
}

function sanitizeBackupLeagueName(raw) {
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

function sanitizePrivateLeaguesList(list, { strict = false } = {}) {
  if (!Array.isArray(list)) return null;
  if (strict && list.length > _BACKUP_PRIVATE_LEAGUE_MAX_JOINED) return null;
  const seen = new Set();
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!backupIsPlainObj(item)) {
      if (strict) return null;
      continue;
    }
    if (strict && item.name !== undefined && item.name !== null && typeof item.name !== 'string') {
      return null;
    }
    if (
      strict &&
      item.joinedAt !== undefined &&
      item.joinedAt !== null &&
      typeof item.joinedAt !== 'string'
    ) {
      return null;
    }
    const code = normalizeBackupLeagueCode(item.code);
    if (!code) {
      if (strict) return null;
      continue;
    }
    if (seen.has(code)) continue;
    seen.add(code);
    out.push({
      code,
      name: sanitizeBackupLeagueName(item.name) || code,
      joinedAt: typeof item.joinedAt === 'string' ? item.joinedAt : '',
    });
    if (out.length >= _BACKUP_PRIVATE_LEAGUE_MAX_JOINED) break;
  }
  return out;
}

function stripUnsafeKeys(obj, depth = 0) {
  if (depth > 8 || obj === null || obj === undefined) return obj;
  if (Array.isArray(obj)) return obj.map((item) => stripUnsafeKeys(item, depth + 1));
  if (typeof obj !== 'object') return obj;
  const clean = {};
  for (const k of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    clean[k] = stripUnsafeKeys(obj[k], depth + 1);
  }
  return clean;
}

function getSafeLocalStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch (_) {
    return null;
  }
}

export function exportBackupPayload() {
  const keys = {};
  const ls = getSafeLocalStorage();
  if (ls) {
    const candidates = new Set([...ALLOWED_STATIC_KEYS]);
    for (const id of ALLOWED_GAME_IDS) candidates.add(`footy_v2_${id}`);
    try {
      if (typeof ls.length === 'number' && typeof ls.key === 'function') {
        for (let i = 0; i < ls.length; i++) {
          const k = ls.key(i);
          if (isAllowedBackupKey(k)) candidates.add(k);
        }
      }
    } catch (_) {}

    for (const key of Array.from(candidates).sort()) {
      if (!isAllowedBackupKey(key)) continue;
      try {
        const raw = ls.getItem(key);
        if (!raw) continue;
        if (key === _BACKUP_LEADERBOARD_NICKNAME_KEY) {
          const cleanNick = sanitizeBackupNickname(raw, { truncate: true });
          if (cleanNick.length >= 2 && cleanNick.length <= 16) {
            keys[key] = cleanNick;
          }
          continue;
        }
        const parsed = JSON.parse(raw);
        if (key === _BACKUP_PRIVATE_LEAGUES_KEY) {
          const cleanLeagues = sanitizePrivateLeaguesList(parsed, { strict: false });
          if (cleanLeagues) {
            keys[key] = stripUnsafeKeys(cleanLeagues);
          }
          continue;
        }
        if (backupIsPlainObj(parsed)) {
          keys[key] = stripUnsafeKeys(parsed);
        }
      } catch (_) {}
    }
  }
  return {
    v: BACKUP_SCHEMA_VERSION,
    app: 'playmaker',
    exportedAt: new Date().toISOString(),
    keys,
  };
}

export function encodeBackupCode(payload) {
  const data = payload || exportBackupPayload();
  const json = JSON.stringify(data);
  if (utf8ByteLength(json) > MAX_BACKUP_JSON_BYTES) {
    throw new Error('Backup payload exceeds maximum size limit');
  }
  const bytes =
    typeof TextEncoder === 'function'
      ? new TextEncoder().encode(json)
      : new Uint8Array(globalThis.Buffer.from(json, 'utf8'));
  return BACKUP_CODE_PREFIX + bytesToBase64Url(bytes);
}

export function decodeBackupCode(code) {
  const trimmed = typeof code === 'string' ? code.trim() : '';
  if (!trimmed.startsWith(BACKUP_CODE_PREFIX)) {
    throw new Error('Invalid backup code prefix');
  }
  if (trimmed.length > MAX_BACKUP_CODE_CHARS) {
    throw new Error('Backup code exceeds maximum size limit');
  }
  const body = trimmed.slice(BACKUP_CODE_PREFIX.length);
  if (!body || !BASE64URL_RE.test(body)) {
    throw new Error('Invalid base64url characters in backup code');
  }
  const bytes = base64UrlToBytes(body);
  if (bytes.length > MAX_BACKUP_JSON_BYTES) {
    throw new Error('Decoded backup exceeds maximum size limit');
  }
  return typeof TextDecoder === 'function'
    ? new TextDecoder().decode(bytes)
    : globalThis.Buffer.from(bytes).toString('utf8');
}

export function parseAndValidateBackup(rawInput) {
  let jsonStr;
  let parsed;

  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      return { ok: false, code: 'empty', error: 'Backup input is empty.' };
    }
    if (trimmed.startsWith(BACKUP_CODE_PREFIX)) {
      if (trimmed.length > MAX_BACKUP_CODE_CHARS) {
        return { ok: false, code: 'too_large', error: 'Backup code exceeds maximum size limit.' };
      }
      try {
        jsonStr = decodeBackupCode(trimmed);
      } catch (_) {
        return { ok: false, code: 'invalid_code', error: 'Backup code is malformed or corrupted.' };
      }
    } else {
      if (utf8ByteLength(trimmed) > MAX_BACKUP_JSON_BYTES) {
        return { ok: false, code: 'too_large', error: 'Backup JSON exceeds maximum size limit.' };
      }
      jsonStr = trimmed;
    }
    try {
      parsed = JSON.parse(jsonStr);
    } catch (_) {
      return { ok: false, code: 'invalid_json', error: 'Backup data is not valid JSON.' };
    }
  } else if (backupIsPlainObj(rawInput)) {
    try {
      jsonStr = JSON.stringify(rawInput);
    } catch (_) {
      return { ok: false, code: 'invalid_json', error: 'Backup payload could not be serialized.' };
    }
    if (utf8ByteLength(jsonStr) > MAX_BACKUP_JSON_BYTES) {
      return { ok: false, code: 'too_large', error: 'Backup payload exceeds maximum size limit.' };
    }
    parsed = rawInput;
  } else {
    return { ok: false, code: 'invalid_type', error: 'Unsupported backup input format.' };
  }

  if (!backupIsPlainObj(parsed)) {
    return { ok: false, code: 'invalid_schema', error: 'Backup root must be a JSON object.' };
  }
  if (parsed.v !== BACKUP_SCHEMA_VERSION) {
    return { ok: false, code: 'unsupported_version', error: 'Unsupported backup schema version.' };
  }
  if (parsed.app !== 'playmaker') {
    return { ok: false, code: 'invalid_app', error: 'Backup payload is not from Playmaker.' };
  }
  if (!backupIsPlainObj(parsed.keys)) {
    return {
      ok: false,
      code: 'invalid_keys',
      error: 'Backup payload is missing a valid keys map.',
    };
  }

  const rawKeys = Object.keys(parsed.keys);
  if (rawKeys.length > MAX_BACKUP_KEYS) {
    return { ok: false, code: 'too_many_keys', error: 'Backup payload contains too many keys.' };
  }

  const sanitizedKeys = {};
  for (const k of rawKeys) {
    if (!isAllowedBackupKey(k)) {
      return {
        ok: false,
        code: 'disallowed_key',
        error: `Disallowed storage key in backup: ${k.slice(0, 40)}`,
      };
    }
    const val = parsed.keys[k];
    if (k === _BACKUP_LEADERBOARD_NICKNAME_KEY) {
      if (typeof val !== 'string') {
        return {
          ok: false,
          code: 'invalid_value',
          error: `Invalid data structure for key: ${k}`,
        };
      }
      const cleanNick = sanitizeBackupNickname(val, { truncate: false });
      if (cleanNick.length < 2 || cleanNick.length > 16) {
        return {
          ok: false,
          code: 'invalid_value',
          error: `Invalid data structure for key: ${k}`,
        };
      }
      sanitizedKeys[k] = cleanNick;
      continue;
    }
    if (k === _BACKUP_PRIVATE_LEAGUES_KEY) {
      const cleanLeagues = sanitizePrivateLeaguesList(val, { strict: true });
      if (!cleanLeagues) {
        return {
          ok: false,
          code: 'invalid_value',
          error: `Invalid data structure for key: ${k}`,
        };
      }
      sanitizedKeys[k] = stripUnsafeKeys(cleanLeagues);
      continue;
    }
    if (!backupIsPlainObj(val)) {
      return {
        ok: false,
        code: 'invalid_value',
        error: `Invalid data structure for key: ${k}`,
      };
    }
    sanitizedKeys[k] = stripUnsafeKeys(val);
  }

  return {
    ok: true,
    payload: {
      v: BACKUP_SCHEMA_VERSION,
      app: 'playmaker',
      exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null,
      keys: sanitizedKeys,
    },
    keyCount: rawKeys.length,
  };
}

function mergeGameRecord(existing, incoming) {
  const ex = backupIsPlainObj(existing) ? existing : {};
  const inc = backupIsPlainObj(incoming) ? incoming : {};
  const mergedHistory = { ...(backupIsPlainObj(ex.history) ? ex.history : {}) };
  const incHistory = backupIsPlainObj(inc.history) ? inc.history : {};

  for (const [hk, entry] of Object.entries(incHistory)) {
    if (FORBIDDEN_KEYS.has(hk) || !backupIsPlainObj(entry)) continue;
    const prev = mergedHistory[hk];
    if (!prev) {
      mergedHistory[hk] = { ...entry };
    } else {
      const prevWon = Boolean(prev.won || prev.outcome === 'win');
      const incWon = Boolean(entry.won || entry.outcome === 'win');
      const prevScore = Number(prev.score) || 0;
      const incScore = Number(entry.score) || 0;
      if ((incWon && !prevWon) || (incWon === prevWon && incScore > prevScore)) {
        mergedHistory[hk] = { ...prev, ...entry };
      }
    }
  }

  let dailyPlayed = 0;
  let dailyWon = 0;
  let latestDate = null;
  let latestPuzzleNum = null;
  const nonArchiveEntries = Object.entries(mergedHistory).filter(([k]) => !k.startsWith('bit_'));
  for (const [k, entry] of nonArchiveEntries) {
    dailyPlayed++;
    if (entry.won || entry.outcome === 'win') dailyWon++;
    const d =
      typeof entry.date === 'string' && BACKUP_UTC_DATE_RE.test(entry.date) ? entry.date : null;
    if (d && (!latestDate || d >= latestDate)) {
      latestDate = d;
      const num = Number(k);
      latestPuzzleNum = Number.isFinite(num) ? num : k;
    }
  }

  const exDate =
    typeof ex.lastPlayedDate === 'string' && BACKUP_UTC_DATE_RE.test(ex.lastPlayedDate)
      ? ex.lastPlayedDate
      : null;
  const incDate =
    typeof inc.lastPlayedDate === 'string' && BACKUP_UTC_DATE_RE.test(inc.lastPlayedDate)
      ? inc.lastPlayedDate
      : null;
  const resolvedLastDate = [latestDate, exDate, incDate].filter(Boolean).sort().pop() || null;
  const resolvedLastNum =
    resolvedLastDate === latestDate && latestPuzzleNum !== null
      ? latestPuzzleNum
      : resolvedLastDate === incDate
        ? (inc.lastPuzzleNum ?? ex.lastPuzzleNum ?? null)
        : (ex.lastPuzzleNum ?? inc.lastPuzzleNum ?? null);

  return {
    played: Math.max(dailyPlayed, Number(ex.played) || 0, Number(inc.played) || 0),
    won: Math.max(dailyWon, Number(ex.won) || 0, Number(inc.won) || 0),
    streak:
      resolvedLastDate === incDate
        ? Math.max(Number(inc.streak) || 0, Number(ex.streak) || 0)
        : Math.max(Number(ex.streak) || 0, Number(inc.streak) || 0),
    bestStreak: Math.max(Number(ex.bestStreak) || 0, Number(inc.bestStreak) || 0),
    lastPlayedDate: resolvedLastDate,
    lastPuzzleNum: resolvedLastNum,
    history: mergedHistory,
  };
}

function mergeArcadeStreakRecord(existing, incoming) {
  const ex = backupIsPlainObj(existing) ? existing : {};
  const inc = backupIsPlainObj(incoming) ? incoming : {};
  const repaired = Array.from(
    new Set([
      ...(Array.isArray(ex.repairedDates) ? ex.repairedDates : []),
      ...(Array.isArray(inc.repairedDates) ? inc.repairedDates : []),
    ])
  )
    .filter((d) => typeof d === 'string' && BACKUP_UTC_DATE_RE.test(d))
    .sort();
  const repairedSet = new Set(repaired);
  const frozen = Array.from(
    new Set([
      ...(Array.isArray(ex.frozenDates) ? ex.frozenDates : []),
      ...(Array.isArray(inc.frozenDates) ? inc.frozenDates : []),
    ])
  )
    .filter((d) => typeof d === 'string' && BACKUP_UTC_DATE_RE.test(d) && !repairedSet.has(d))
    .sort();
  const lastPlayedDate =
    [ex.lastPlayedDate, inc.lastPlayedDate]
      .filter((d) => typeof d === 'string' && BACKUP_UTC_DATE_RE.test(d))
      .sort()
      .pop() || null;
  return {
    version: 1,
    current: Math.max(Number(ex.current) || 0, Number(inc.current) || 0),
    best: Math.max(Number(ex.best) || 0, Number(inc.best) || 0),
    freezes: Math.min(
      MAX_STREAK_FREEZES,
      Math.max(Number(ex.freezes) || 0, Number(inc.freezes) || 0)
    ),
    maxFreezes: MAX_STREAK_FREEZES,
    lastPlayedDate,
    lastEarnedAtStreak: Math.max(
      Number(ex.lastEarnedAtStreak) || 0,
      Number(inc.lastEarnedAtStreak) || 0
    ),
    frozenDates: frozen,
    repairedDates: repaired,
  };
}

function mergeMilestonesRecord(existing, incoming) {
  const ex = backupIsPlainObj(existing) ? existing : {};
  const inc = backupIsPlainObj(incoming) ? incoming : {};
  const mergedUnlocked = {};

  const addUnlocked = (src) => {
    if (!backupIsPlainObj(src)) return;
    for (const [id, entry] of Object.entries(src)) {
      if (FORBIDDEN_KEYS.has(id) || !backupIsPlainObj(entry)) continue;
      const entryDate =
        typeof entry.unlockedAt === 'string' && BACKUP_UTC_DATE_RE.test(entry.unlockedAt)
          ? entry.unlockedAt
          : null;
      const entryBackfilled = Boolean(entry.backfilled);
      const prev = mergedUnlocked[id];
      if (!prev) {
        mergedUnlocked[id] = {
          unlockedAt: entryDate || todayStr(),
          ...(entryBackfilled ? { backfilled: true } : {}),
        };
      } else {
        const earliestDate =
          entryDate && (!prev.unlockedAt || entryDate < prev.unlockedAt)
            ? entryDate
            : prev.unlockedAt;
        const stillBackfilled = Boolean(prev.backfilled) && entryBackfilled;
        mergedUnlocked[id] = {
          unlockedAt: earliestDate,
          ...(stillBackfilled ? { backfilled: true } : {}),
        };
      }
    }
  };

  addUnlocked(ex.unlocked);
  addUnlocked(inc.unlocked);

  const sweepSet = new Set();
  for (const arr of [ex.cleanSweepDates, inc.cleanSweepDates]) {
    if (!Array.isArray(arr)) continue;
    for (const d of arr) {
      if (typeof d === 'string' && BACKUP_UTC_DATE_RE.test(d)) sweepSet.add(d);
    }
  }

  const backfilledAt =
    [ex.backfilledAt, inc.backfilledAt].filter((s) => typeof s === 'string' && s).sort()[0] || null;

  return {
    version: 1,
    backfilledAt,
    unlocked: mergedUnlocked,
    cleanSweepDates: Array.from(sweepSet).sort(),
  };
}

function mergePrivateLeaguesRecord(existing, incoming) {
  const ex = sanitizePrivateLeaguesList(existing, { strict: false }) || [];
  const inc = sanitizePrivateLeaguesList(incoming, { strict: false }) || [];
  const byCode = new Map();
  for (const item of ex) {
    byCode.set(item.code, { ...item });
  }
  for (const item of inc) {
    const prev = byCode.get(item.code);
    if (prev) {
      const name = prev.name && prev.name !== prev.code ? prev.name : item.name || prev.code;
      const joinedAt =
        prev.joinedAt && item.joinedAt
          ? prev.joinedAt <= item.joinedAt
            ? prev.joinedAt
            : item.joinedAt
          : prev.joinedAt || item.joinedAt || '';
      byCode.set(item.code, { code: prev.code, name, joinedAt });
    } else if (byCode.size < _BACKUP_PRIVATE_LEAGUE_MAX_JOINED) {
      byCode.set(item.code, { ...item });
    }
  }
  return Array.from(byCode.values()).slice(0, _BACKUP_PRIVATE_LEAGUE_MAX_JOINED);
}

export function restoreBackup(rawInput, opts = {}) {
  const mode = opts.mode === 'replace' ? 'replace' : 'merge';
  const validation = parseAndValidateBackup(rawInput);
  if (!validation.ok) return validation;
  const ls = getSafeLocalStorage();
  if (!ls) {
    return { ok: false, code: 'storage_unavailable', error: 'Browser storage is unavailable.' };
  }

  const { keys } = validation.payload;
  const restoredKeys = [];

  try {
    if (mode === 'replace') {
      const toRemove = new Set([...ALLOWED_STATIC_KEYS]);
      for (const id of ALLOWED_GAME_IDS) toRemove.add(`footy_v2_${id}`);
      if (typeof localStorage.length === 'number' && typeof localStorage.key === 'function') {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (isAllowedBackupKey(k)) toRemove.add(k);
        }
      }
      for (const k of toRemove) {
        if (!Object.prototype.hasOwnProperty.call(keys, k)) {
          localStorage.removeItem(k);
        }
      }
    }

    for (const [key, incomingVal] of Object.entries(keys)) {
      if (key === _BACKUP_ARCADE_STREAK_KEY) continue;
      if (key === _BACKUP_LEADERBOARD_NICKNAME_KEY) {
        let existingNick = '';
        if (mode === 'merge') {
          try {
            existingNick = sanitizeBackupNickname(localStorage.getItem(key), { truncate: true });
          } catch (_) {}
        }
        const nextNick =
          incomingVal && incomingVal.length >= 2
            ? incomingVal
            : existingNick.length >= 2
              ? existingNick
              : '';
        if (nextNick) {
          localStorage.setItem(key, nextNick);
          restoredKeys.push(key);
        }
        continue;
      }
      if (key === _BACKUP_PRIVATE_LEAGUES_KEY) {
        let nextLeagues = incomingVal;
        if (mode === 'merge') {
          let existingLeagues = null;
          try {
            const raw = localStorage.getItem(key);
            if (raw) existingLeagues = JSON.parse(raw);
          } catch (_) {}
          if (Array.isArray(existingLeagues)) {
            nextLeagues = mergePrivateLeaguesRecord(existingLeagues, incomingVal);
          }
        }
        localStorage.setItem(key, JSON.stringify(nextLeagues));
        restoredKeys.push(key);
        continue;
      }
      let nextVal = incomingVal;
      if (mode === 'merge') {
        let existingVal = null;
        try {
          const raw = localStorage.getItem(key);
          if (raw) existingVal = JSON.parse(raw);
        } catch (_) {}
        if (existingVal && backupIsPlainObj(existingVal)) {
          if (key === _BACKUP_MILESTONES_KEY) {
            nextVal = mergeMilestonesRecord(existingVal, incomingVal);
          } else if (key === 'footy_v2_display_prefs' || key === 'footy_v2_reminder_prefs') {
            nextVal = { ...existingVal, ...incomingVal };
          } else {
            nextVal = mergeGameRecord(existingVal, incomingVal);
          }
        }
      }
      localStorage.setItem(key, JSON.stringify(nextVal));
      restoredKeys.push(key);
    }

    runtimeState._st?.clearStorageCache?.();

    // Recompute and persist Arcade Streak after game keys are written
    let existingArcade = null;
    try {
      const rawArcade = localStorage.getItem(_BACKUP_ARCADE_STREAK_KEY);
      if (rawArcade) existingArcade = JSON.parse(rawArcade);
    } catch (_) {}
    const incomingArcade = keys[_BACKUP_ARCADE_STREAK_KEY] || null;
    if (incomingArcade || restoredKeys.length > 0) {
      const baseArcade =
        mode === 'replace'
          ? incomingArcade || {
              version: 1,
              current: 0,
              best: 0,
              freezes: 0,
              frozenDates: [],
              repairedDates: [],
            }
          : mergeArcadeStreakRecord(existingArcade, incomingArcade);
      const metrics = computeArcadeStreakMetrics(readAllDailyGameRecords(), todayStr(), baseArcade);
      const persistedCurrent =
        metrics.comebackStatus === 'freeze_ready'
          ? metrics.recoverableStreak
          : metrics.currentArcadeStreak;
      saveArcadeStreakState({
        ...baseArcade,
        current: persistedCurrent,
        best: metrics.bestArcadeStreak,
        lastPlayedDate: metrics.lastPlayedDate || baseArcade.lastPlayedDate,
      });
      if (incomingArcade && !restoredKeys.includes(_BACKUP_ARCADE_STREAK_KEY)) {
        restoredKeys.push(_BACKUP_ARCADE_STREAK_KEY);
      }
    }

    runtimeState._st?.clearStorageCache?.();
    return {
      ok: true,
      mode,
      restoredKeys,
      keyCount: restoredKeys.length,
    };
  } catch (err) {
    runtimeState._st?.clearStorageCache?.();
    return {
      ok: false,
      code: 'storage_write_failed',
      error: err?.message || 'Failed to write restored data to browser storage.',
    };
  }
}

export function downloadBackupJson(payload) {
  const data = payload || exportBackupPayload();
  const json = JSON.stringify(data, null, 2);
  const filename = `playmaker-backup-${todayStr()}.json`;
  if (typeof document !== 'undefined' && typeof Blob === 'function' && typeof URL !== 'undefined') {
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const objectUrl = URL.createObjectURL?.(blob);
    if (objectUrl) {
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      link.style.display = 'none';
      document.body?.appendChild?.(link);
      link.click?.();
      link.remove?.();
      if (typeof setTimeout === 'function') {
        setTimeout(() => URL.revokeObjectURL?.(objectUrl), 1000);
      } else {
        URL.revokeObjectURL?.(objectUrl);
      }
    }
  }
  return { filename, json };
}
