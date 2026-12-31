// Pure stateless URL-encoded custom puzzle codec (#cp=) and engine hydration helpers

export const CUSTOM_PUZZLE_SCHEMA_VERSION = 1;
export const CUSTOM_PUZZLE_MAX_ENCODED_LEN = 1200;
export const CUSTOM_PUZZLE_MODES = ['club_connect', 'played_with', 'transfer_destination'];

const MODE_TO_CODE = {
  club_connect: 'cc',
  played_with: 'pw',
  transfer_destination: 'td',
};
const CODE_TO_MODE = {
  cc: 'club_connect',
  pw: 'played_with',
  td: 'transfer_destination',
};

const CP_B64URL_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const MAX_ENTITY_NAME_LEN = 64;
const MAX_NOTE_LEN = 80;
const MAX_META_LEN = 36;
const MIN_YEAR = 1900;
const MAX_YEAR = 2035;
const MAX_FEE_MILLIONS = 500;

function sanitizeCreatorName(raw) {
  return sanitizeCustomText(raw, 16);
}

function cpUtf8ToBytes(str) {
  const bytes = [];
  encodeURIComponent(str).replace(/%([0-9A-F]{2})|./g, (m, h) =>
    bytes.push(h ? parseInt(h, 16) : m.charCodeAt(0))
  );
  return bytes;
}

const cpBytesToUtf8 = (bytes) =>
  decodeURIComponent(bytes.map((b) => '%' + b.toString(16).padStart(2, '0')).join(''));

function cpToBase64Url(str) {
  const bytes = cpUtf8ToBytes(str);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const t = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
    out += CP_B64URL_CHARS[(t >> 18) & 63] + CP_B64URL_CHARS[(t >> 12) & 63];
    if (i + 1 < bytes.length) out += CP_B64URL_CHARS[(t >> 6) & 63];
    if (i + 2 < bytes.length) out += CP_B64URL_CHARS[t & 63];
  }
  return out;
}

function cpFromBase64Url(b64) {
  if (typeof b64 !== 'string' || !b64 || b64.length > CUSTOM_PUZZLE_MAX_ENCODED_LEN) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(b64) || b64.length % 4 === 1) return null;
  const bytes = [];
  for (let i = 0; i < b64.length; i += 4) {
    const c = [0, 1, 2, 3].map((k) => (b64[i + k] ? CP_B64URL_CHARS.indexOf(b64[i + k]) : -1));
    bytes.push((c[0] << 2) | (c[1] >> 4));
    if (c[2] >= 0) bytes.push(((c[1] & 15) << 4) | (c[2] >> 2));
    if (c[3] >= 0) bytes.push(((c[2] & 3) << 6) | c[3]);
  }
  try {
    return cpBytesToUtf8(bytes);
  } catch (_) {
    return null;
  }
}

export function sanitizeCustomText(raw, maxLen = MAX_ENTITY_NAME_LEN) {
  if (raw == null) return '';
  return (
    String(raw)
      .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
      .replace(/<[^>]*>/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/[<>"'`\u0000-\u001F\u007F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLen)
      .trim()
  );
}

function sanitizeOptionalId(raw) {
  if (raw == null || raw === '') return undefined;
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 99999999) return raw;
  const s = String(raw).trim();
  if (/^\d{1,8}$/.test(s)) return Number(s);
  const clean = s.replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 48);
  return clean || undefined;
}

function sanitizeOptionalYear(raw) {
  if (raw == null || raw === '') return '';
  const m = String(raw)
    .trim()
    .match(/^(\d{4})/);
  if (!m) return '';
  const y = Number(m[1]);
  return Number.isInteger(y) && y >= MIN_YEAR && y <= MAX_YEAR ? String(y) : '';
}

function sanitizeOptionalFeeMillions(raw) {
  if (raw == null || raw === '') return 0;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const millions = n > 10000 ? n / 1e6 : n;
  const rounded = Math.round(millions * 10) / 10;
  return rounded > 0 && rounded <= MAX_FEE_MILLIONS ? rounded : 0;
}

function trimTuple(arr) {
  const out = [...arr];
  while (out.length > 0) {
    const last = out[out.length - 1];
    if (last === undefined || last === null || last === '' || last === 0) out.pop();
    else break;
  }
  return out;
}

function resolveMode(raw) {
  if (typeof raw !== 'string') return '';
  const key = raw.trim().toLowerCase();
  if (MODE_TO_CODE[key]) return key;
  if (CODE_TO_MODE[key]) return CODE_TO_MODE[key];
  return '';
}

/**
 * Validates and encodes a custom puzzle payload into a compact Base64URL string.
 * Returns '' if invalid or if the encoded string exceeds CUSTOM_PUZZLE_MAX_ENCODED_LEN.
 */
export function encodeCustomPuzzlePayload(input) {
  if (!input || typeof input !== 'object') return '';
  const gameId = resolveMode(input.gameId || input.mode || input.m);
  if (!gameId) return '';

  const compact = {
    v: CUSTOM_PUZZLE_SCHEMA_VERSION,
    m: MODE_TO_CODE[gameId],
  };

  const creatorName = sanitizeCreatorName(input.creatorName ?? input.by ?? '');
  if (creatorName) compact.by = creatorName;
  const note = sanitizeCustomText(input.note ?? input.nt ?? '', MAX_NOTE_LEN);
  if (note) compact.nt = note;

  if (gameId === 'club_connect') {
    const club = sanitizeCustomText(input.club ?? input.c, MAX_ENTITY_NAME_LEN);
    const rawPlayers = Array.isArray(input.players) ? input.players : input.p;
    if (!club || !Array.isArray(rawPlayers) || rawPlayers.length !== 5) return '';
    const players = [];
    for (let i = 0; i < 5; i++) {
      const item = rawPlayers[i];
      const name = sanitizeCustomText(
        typeof item === 'string'
          ? item
          : Array.isArray(item)
            ? item[0]
            : (item?.player_name ?? item?.name ?? item?.Name),
        MAX_ENTITY_NAME_LEN
      );
      if (!name) return '';
      const fromClub = sanitizeCustomText(
        Array.isArray(item) ? item[1] : (item?.from_club_name ?? item?.fromClub ?? ''),
        MAX_ENTITY_NAME_LEN
      );
      const year = sanitizeOptionalYear(
        Array.isArray(item) ? item[2] : (item?.year ?? item?.transfer_date ?? '')
      );
      const feeM = sanitizeOptionalFeeMillions(
        Array.isArray(item) ? item[3] : (item?.feeM ?? item?.transfer_fee ?? 0)
      );
      const tuple = trimTuple([name, fromClub, year, feeM]);
      players.push(tuple.length === 1 ? tuple[0] : tuple);
    }
    compact.c = club;
    const cid = sanitizeOptionalId(input.clubId ?? input.club_id ?? input.cid);
    if (cid !== undefined) compact.cid = cid;
    compact.p = players;
  } else if (gameId === 'played_with') {
    const target = sanitizeCustomText(
      input.mysteryPlayer ?? input.mystery_player ?? input.t,
      MAX_ENTITY_NAME_LEN
    );
    const rawSteps = Array.isArray(input.teammates)
      ? input.teammates
      : Array.isArray(input.steps)
        ? input.steps
        : input.s;
    if (!target || !Array.isArray(rawSteps) || rawSteps.length !== 5) return '';
    const steps = [];
    for (let i = 0; i < 5; i++) {
      const item = rawSteps[i];
      const name = sanitizeCustomText(
        typeof item === 'string'
          ? item
          : Array.isArray(item)
            ? item[0]
            : (item?.teammate_name ?? item?.name ?? item?.Name),
        MAX_ENTITY_NAME_LEN
      );
      if (!name) return '';
      const sharedClub = sanitizeCustomText(
        Array.isArray(item)
          ? item[1]
          : (item?.sharedClub ?? (Array.isArray(item?.shared_clubs) ? item.shared_clubs[0] : '')),
        MAX_ENTITY_NAME_LEN
      );
      const nat = sanitizeCustomText(
        Array.isArray(item)
          ? item[2]
          : (item?.nationality ?? item?.teammate_nationality ?? item?.Nationality ?? ''),
        MAX_META_LEN
      );
      const tuple = trimTuple([name, sharedClub, nat]);
      steps.push(tuple.length === 1 ? tuple[0] : tuple);
    }
    compact.t = target;
    const tid = sanitizeOptionalId(input.mysteryId ?? input.mystery_id ?? input.tid);
    if (tid !== undefined) compact.tid = tid;
    const tn = sanitizeCustomText(
      input.nationality ?? input.mystery_nationality ?? input.tn ?? '',
      MAX_META_LEN
    );
    if (tn) compact.tn = tn;
    const tp = sanitizeCustomText(
      input.position ?? input.mystery_position ?? input.tp ?? '',
      MAX_META_LEN
    );
    if (tp) compact.tp = tp;
    compact.s = steps;
  } else if (gameId === 'transfer_destination') {
    const player = sanitizeCustomText(
      input.playerName ?? input.player_name ?? input.t,
      MAX_ENTITY_NAME_LEN
    );
    const rawTransfers = Array.isArray(input.transfers) ? input.transfers : input.x;
    if (
      !player ||
      !Array.isArray(rawTransfers) ||
      rawTransfers.length < 3 ||
      rawTransfers.length > 6
    ) {
      return '';
    }
    const transfers = [];
    for (let i = 0; i < rawTransfers.length; i++) {
      const item = rawTransfers[i];
      const fromClub = sanitizeCustomText(
        Array.isArray(item) ? item[0] : (item?.from_club_name ?? item?.fromClub ?? ''),
        MAX_ENTITY_NAME_LEN
      );
      const toClub = sanitizeCustomText(
        Array.isArray(item) ? item[1] : (item?.to_club_name ?? item?.toClub ?? ''),
        MAX_ENTITY_NAME_LEN
      );
      if (!fromClub || !toClub || fromClub.toLowerCase() === toClub.toLowerCase()) return '';
      const year = sanitizeOptionalYear(
        Array.isArray(item) ? item[2] : (item?.year ?? item?.transfer_date ?? '')
      );
      const feeM = sanitizeOptionalFeeMillions(
        Array.isArray(item) ? item[3] : (item?.feeM ?? item?.transfer_fee ?? 0)
      );
      transfers.push(trimTuple([fromClub, toClub, year, feeM]));
    }
    compact.t = player;
    const tid = sanitizeOptionalId(input.playerId ?? input.player_id ?? input.tid);
    if (tid !== undefined) compact.tid = tid;
    const tn = sanitizeCustomText(input.nationality ?? input.tn ?? '', MAX_META_LEN);
    if (tn) compact.tn = tn;
    const tp = sanitizeCustomText(input.position ?? input.tp ?? '', MAX_META_LEN);
    if (tp) compact.tp = tp;
    compact.x = transfers;
  }

  try {
    const encoded = cpToBase64Url(JSON.stringify(compact));
    if (!encoded || encoded.length > CUSTOM_PUZZLE_MAX_ENCODED_LEN) return '';
    return encoded;
  } catch (_) {
    return '';
  }
}

/**
 * Decodes and strictly validates a Base64URL `#cp=` custom puzzle payload.
 * Returns a normalized decoded object or null on any schema, type, or safety error.
 */
export function decodeCustomPuzzlePayload(encoded) {
  const jsonStr = cpFromBase64Url(encoded);
  if (!jsonStr) return null;
  let parsed;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (_) {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  if (parsed.v !== CUSTOM_PUZZLE_SCHEMA_VERSION) return null;
  const gameId = CODE_TO_MODE[parsed.m];
  if (!gameId) return null;

  if (parsed.by !== undefined && typeof parsed.by !== 'string') return null;
  if (parsed.nt !== undefined && typeof parsed.nt !== 'string') return null;
  const creatorName = parsed.by ? sanitizeCreatorName(parsed.by) : '';
  const note = parsed.nt ? sanitizeCustomText(parsed.nt, MAX_NOTE_LEN) : '';

  if (gameId === 'club_connect') {
    if (typeof parsed.c !== 'string' || !Array.isArray(parsed.p) || parsed.p.length !== 5) {
      return null;
    }
    const club = sanitizeCustomText(parsed.c, MAX_ENTITY_NAME_LEN);
    if (!club) return null;
    const players = [];
    for (let i = 0; i < 5; i++) {
      const entry = parsed.p[i];
      if (typeof entry === 'string') {
        const name = sanitizeCustomText(entry, MAX_ENTITY_NAME_LEN);
        if (!name) return null;
        players.push({ player_name: name, from_club_name: '', year: '', feeM: 0 });
      } else if (Array.isArray(entry) && entry.length >= 1 && entry.length <= 4) {
        if (typeof entry[0] !== 'string') return null;
        const name = sanitizeCustomText(entry[0], MAX_ENTITY_NAME_LEN);
        if (!name) return null;
        const fromClub =
          typeof entry[1] === 'string' ? sanitizeCustomText(entry[1], MAX_ENTITY_NAME_LEN) : '';
        const year = entry[2] != null ? sanitizeOptionalYear(entry[2]) : '';
        const feeM = entry[3] != null ? sanitizeOptionalFeeMillions(entry[3]) : 0;
        players.push({ player_name: name, from_club_name: fromClub, year, feeM });
      } else {
        return null;
      }
    }
    return {
      version: parsed.v,
      gameId,
      creatorName,
      note,
      club,
      clubId: sanitizeOptionalId(parsed.cid),
      players,
    };
  }

  if (gameId === 'played_with') {
    if (typeof parsed.t !== 'string' || !Array.isArray(parsed.s) || parsed.s.length !== 5) {
      return null;
    }
    const mysteryPlayer = sanitizeCustomText(parsed.t, MAX_ENTITY_NAME_LEN);
    if (!mysteryPlayer) return null;
    const teammates = [];
    for (let i = 0; i < 5; i++) {
      const entry = parsed.s[i];
      if (typeof entry === 'string') {
        const name = sanitizeCustomText(entry, MAX_ENTITY_NAME_LEN);
        if (!name) return null;
        teammates.push({ teammate_name: name, sharedClub: '', nationality: '' });
      } else if (Array.isArray(entry) && entry.length >= 1 && entry.length <= 3) {
        if (typeof entry[0] !== 'string') return null;
        const name = sanitizeCustomText(entry[0], MAX_ENTITY_NAME_LEN);
        if (!name) return null;
        const sharedClub =
          typeof entry[1] === 'string' ? sanitizeCustomText(entry[1], MAX_ENTITY_NAME_LEN) : '';
        const nationality =
          typeof entry[2] === 'string' ? sanitizeCustomText(entry[2], MAX_META_LEN) : '';
        teammates.push({ teammate_name: name, sharedClub, nationality });
      } else {
        return null;
      }
    }
    return {
      version: parsed.v,
      gameId,
      creatorName,
      note,
      mysteryPlayer,
      mysteryId: sanitizeOptionalId(parsed.tid),
      nationality: typeof parsed.tn === 'string' ? sanitizeCustomText(parsed.tn, MAX_META_LEN) : '',
      position: typeof parsed.tp === 'string' ? sanitizeCustomText(parsed.tp, MAX_META_LEN) : '',
      teammates,
    };
  }

  if (gameId === 'transfer_destination') {
    if (
      typeof parsed.t !== 'string' ||
      !Array.isArray(parsed.x) ||
      parsed.x.length < 3 ||
      parsed.x.length > 6
    ) {
      return null;
    }
    const playerName = sanitizeCustomText(parsed.t, MAX_ENTITY_NAME_LEN);
    if (!playerName) return null;
    const transfers = [];
    for (let i = 0; i < parsed.x.length; i++) {
      const entry = parsed.x[i];
      if (!Array.isArray(entry) || entry.length < 2 || entry.length > 4) return null;
      if (typeof entry[0] !== 'string' || typeof entry[1] !== 'string') return null;
      const fromClub = sanitizeCustomText(entry[0], MAX_ENTITY_NAME_LEN);
      const toClub = sanitizeCustomText(entry[1], MAX_ENTITY_NAME_LEN);
      if (!fromClub || !toClub) return null;
      const year = entry[2] != null ? sanitizeOptionalYear(entry[2]) : '';
      const feeM = entry[3] != null ? sanitizeOptionalFeeMillions(entry[3]) : 0;
      transfers.push({ fromClub, toClub, year, feeM });
    }
    return {
      version: parsed.v,
      gameId,
      creatorName,
      note,
      playerName,
      playerId: sanitizeOptionalId(parsed.tid),
      nationality: typeof parsed.tn === 'string' ? sanitizeCustomText(parsed.tn, MAX_META_LEN) : '',
      position: typeof parsed.tp === 'string' ? sanitizeCustomText(parsed.tp, MAX_META_LEN) : '',
      transfers,
    };
  }

  return null;
}

/**
 * Hydrates a decoded custom puzzle payload into the exact gameData object
 * shape expected by club_connect.js, played_with.js, or transfer_destination.js.
 */
export function hydrateCustomPuzzleData(decoded) {
  if (!decoded || typeof decoded !== 'object') return null;

  if (decoded.gameId === 'club_connect') {
    const out = {
      club: decoded.club,
      players: decoded.players.map((p) => ({
        player_name: p.player_name,
        from_club_name: p.from_club_name || '',
        transfer_fee: p.feeM > 0 ? Math.round(p.feeM * 1e6) : 0,
        transfer_date: p.year ? `${p.year}-07-01` : '',
      })),
    };
    if (decoded.clubId !== undefined) out.club_id = decoded.clubId;
    return out;
  }

  if (decoded.gameId === 'played_with') {
    const out = {
      mystery_player: decoded.mysteryPlayer,
      mystery_nationality: decoded.nationality || '',
      mystery_position: decoded.position || '',
      mystery_peak_value: 0,
      total_steps: decoded.teammates.length,
      steps: decoded.teammates.map((tm, idx) => ({
        step_number: idx + 1,
        clue_tier: `Clue ${idx + 1}`,
        teammate_name: tm.teammate_name,
        teammate_nationality: tm.nationality || '',
        shared_clubs: tm.sharedClub ? [tm.sharedClub] : [],
        appearances_together: 0,
      })),
    };
    if (decoded.mysteryId !== undefined) out.mystery_id = decoded.mysteryId;
    return out;
  }

  if (decoded.gameId === 'transfer_destination') {
    const out = {
      player_name: decoded.playerName,
      nationality: decoded.nationality || '',
      position: decoded.position || '',
      transfers: decoded.transfers.map((tr) => ({
        transfer_date: tr.year ? `${tr.year}-07-01 00:00:00` : '',
        from_club_name: tr.fromClub,
        to_club_name: tr.toClub,
        transfer_fee: tr.feeM > 0 ? Math.round(tr.feeM * 1e6) : 0,
        market_value_in_eur: 0,
        transfer_type: 'Transfer',
      })),
    };
    if (decoded.playerId !== undefined) out.player_id = decoded.playerId;
    return out;
  }

  return null;
}

/**
 * Reads the raw `#cp=` hash parameter from a Location-like object or hash string.
 * Returns null if `#cp=` is not present, or string (possibly empty) if present.
 */
export function readCustomPuzzleHash(locOrHash) {
  let rawHash = '';
  if (typeof locOrHash === 'string') {
    rawHash = locOrHash;
  } else if (locOrHash && typeof locOrHash.hash === 'string') {
    rawHash = locOrHash.hash;
  } else if (typeof window !== 'undefined' && window.location) {
    rawHash = window.location.hash || '';
  }
  const clean = rawHash.replace(/^#/, '');
  if (!clean) return null;
  if (clean === 'cp' || clean.startsWith('cp=')) {
    const ampIdx = clean.indexOf('&');
    const part = ampIdx >= 0 ? clean.slice(0, ampIdx) : clean;
    const eqIdx = part.indexOf('=');
    return eqIdx >= 0 ? part.slice(eqIdx + 1) : '';
  }
  try {
    const params = new URLSearchParams(clean);
    if (!params.has('cp')) return null;
    return params.get('cp') || '';
  } catch (_) {
    return null;
  }
}

/**
 * Builds a complete shareable URL for a custom puzzle payload.
 */
export function buildCustomPuzzleUrl(input, opts = {}) {
  const gameId = resolveMode(input?.gameId || input?.mode || input?.m);
  if (!gameId) return '';
  const encoded = encodeCustomPuzzlePayload(input);
  if (!encoded) return '';
  const origin =
    typeof opts.origin === 'string' && opts.origin
      ? opts.origin.replace(/\/+$/, '')
      : typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin.replace(/\/+$/, '')
        : 'https://playmaker.best';
  const locale = String(opts.locale || '')
    .trim()
    .toLowerCase();
  const prefix = locale === 'es' ? '/es' : locale === 'pt' ? '/pt' : '';
  return `${origin}${prefix}/games/${gameId}.html#cp=${encoded}`;
}
