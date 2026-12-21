/**
 * Google Apps Script Web App for FootyArcade / Playmaker
 *
 * Instructions:
 * 1. Open your Google Sheet (https://docs.google.com/spreadsheets/d/1ZNJ57i7kVUYrdW4q4S3lRe4NqYUM7-lL4RQtSzX0_8Q).
 * 2. Click "Extensions" -> "Apps Script".
 * 3. Replace all code in the Apps Script editor with this file's code and click "Save".
 * 4. IMPORTANT - AUTHORIZATION (One-Time Step):
 *    - In the toolbar at the top, select the function "authorizeScript" from the dropdown.
 *    - Click "Run" (▶).
 *    - A popup will appear: "Authorization Required" (נדרשת הרשאה).
 *    - Click "Review Permissions" -> Select your Google Account -> Click "Advanced" (מתקדם) -> Click "Go to (unsafe)" -> Click "Allow" (אישור).
 *    - This grants the required 'external_request' permission for UrlFetchApp.
 * 5. (Required) Go to Project Settings (⚙️) -> Script Properties -> Add "GEMINI_API_KEY" with your Gemini key and "ADMIN_API_TOKEN" with a strong random secret for cron/admin routes.
 * 6. Click "Deploy" -> "Manage deployments" -> edit (pencil icon) -> select "New version" -> "Deploy".
 *    Make sure "Execute as" is "Me" and "Who has access" is "Anyone".
 * 7. (ONE-TIME REPAIR FOR TASK #17):
 *    - Select function "repairFeedbackSheet" from the Apps Script editor toolbar and click "Run" (▶).
 *    - This function is intentionally editor-only and is not exposed via HTTP doGet.
 *    - This will auto-migrate headers and unshift any previously corrupted feedback rows!
 */

/**
 * Run this function once from the Apps Script editor toolbar to grant UrlFetchApp permissions!
 */
function authorizeScript() {
  var testUrl = 'https://httpbin.org/get';
  var res = UrlFetchApp.fetch(testUrl);
  Logger.log('UrlFetchApp authorized successfully! Response code: ' + res.getResponseCode());
}

var CACHE_MAX_BYTES = 95 * 1024; // Safety margin below Apps Script CacheService 100 KB per-key limit
var OVERRIDES_CACHE_TTL_SECONDS = 600; // 10 minutes
var APPROVED_REVIEWS_CACHE_TTL_SECONDS = 300; // 5 minutes
var SHEET_HEADERS_CACHE_TTL_SECONDS = 21600; // 6 hours (Apps Script CacheService maximum)
var OVERRIDES_CACHE_KEY_ALL = 'overrides_v1_all';
var OVERRIDES_CACHE_KEY_GAME_PREFIX = 'overrides_v1_game_';
var APPROVED_REVIEWS_CACHE_KEY = 'approved_reviews_v1';
var APPROVED_OVERRIDES_CACHE_KEY = 'approved_overrides_v1';
var SHEET_HEADERS_CACHE_KEY_EVENTS = 'sheet_headers_v8_events';
var SHEET_HEADERS_CACHE_KEY_FEEDBACK = 'sheet_headers_v1_feedback';
var SHEET_HEADERS_CACHE_KEY_VAR_REVIEWS = 'sheet_headers_v1_var_reviews';
var SHEET_HEADERS_CACHE_KEY_PUZZLE_OVERRIDES = 'sheet_headers_v2_puzzle_overrides';
var OVERRIDE_KEYS_CACHE_KEY = 'override_keys_v1';
var OVERRIDE_KEYS_CACHE_TTL_SECONDS = 300; // 5 minutes (short TTL to prevent stale dedup keys)
var PUZZLE_OVERRIDES_HEADERS = [
  'Timestamp',
  'Game ID',
  'Puzzle Number',
  'Player Name',
  'Stat',
  'Fee Amount',
  'Year',
  'From Club',
  'To Club',
  'Goals',
  'Reason',
  'Status',
  'Puzzle ID',
  'Table Number',
  'Table Numbers',
  'Nationality',
  'Club',
  'Appearances',
  'Step Number',
  'Player ID',
  'Applied Date',
];

/**
 * Computes UTF-8 byte length of a string without relying on Node-only APIs.
 */
function getUtf8ByteLength_(str) {
  if (typeof str !== 'string') {
    return 0;
  }
  if (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.newBlob === 'function') {
    try {
      return Utilities.newBlob(str).getBytes().length;
    } catch (e) {}
  }
  var bytes = 0;
  for (var i = 0; i < str.length; i++) {
    var code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      bytes += 4;
      i++;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Computes a lowercase hex SHA-256 digest of a UTF-8 string.
 * Uses Apps Script Utilities.computeDigest when available, with a deterministic
 * pure-JS FIPS 180-4 SHA-256 fallback for Node unit-test sandboxes.
 */
function computeSha256Hex_(str) {
  var input = typeof str === 'string' ? str : String(str === undefined || str === null ? '' : str);
  if (
    typeof Utilities !== 'undefined' &&
    Utilities &&
    typeof Utilities.computeDigest === 'function' &&
    Utilities.DigestAlgorithm &&
    Utilities.DigestAlgorithm.SHA_256 &&
    Utilities.Charset &&
    Utilities.Charset.UTF_8
  ) {
    try {
      var digestBytes = Utilities.computeDigest(
        Utilities.DigestAlgorithm.SHA_256,
        input,
        Utilities.Charset.UTF_8
      );
      var outHex = '';
      for (var d = 0; d < digestBytes.length; d++) {
        var b = digestBytes[d] & 0xff;
        outHex += (b < 16 ? '0' : '') + b.toString(16);
      }
      return outHex;
    } catch (e) {}
  }

  var utf8 = [];
  for (var i = 0; i < input.length; i++) {
    var code = input.charCodeAt(i);
    if (code < 0x80) {
      utf8.push(code);
    } else if (code < 0x800) {
      utf8.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (
      code >= 0xd800 &&
      code <= 0xdbff &&
      i + 1 < input.length &&
      input.charCodeAt(i + 1) >= 0xdc00 &&
      input.charCodeAt(i + 1) <= 0xdfff
    ) {
      var cp = 0x10000 + (((code & 0x3ff) << 10) | (input.charCodeAt(++i) & 0x3ff));
      utf8.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    } else {
      utf8.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }

  var origByteLen = utf8.length;
  utf8.push(0x80);
  while (utf8.length % 64 !== 56) {
    utf8.push(0);
  }
  var bitLenHi = Math.floor(origByteLen / 0x20000000);
  var bitLenLo = (origByteLen << 3) >>> 0;
  utf8.push(
    (bitLenHi >>> 24) & 0xff,
    (bitLenHi >>> 16) & 0xff,
    (bitLenHi >>> 8) & 0xff,
    bitLenHi & 0xff,
    (bitLenLo >>> 24) & 0xff,
    (bitLenLo >>> 16) & 0xff,
    (bitLenLo >>> 8) & 0xff,
    bitLenLo & 0xff
  );

  var K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  var H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  var W = new Array(64);

  for (var offset = 0; offset < utf8.length; offset += 64) {
    for (var j = 0; j < 16; j++) {
      var idx = offset + j * 4;
      W[j] =
        ((utf8[idx] << 24) | (utf8[idx + 1] << 16) | (utf8[idx + 2] << 8) | utf8[idx + 3]) >>> 0;
    }
    for (var t = 16; t < 64; t++) {
      var w15 = W[t - 15];
      var s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      var w2 = W[t - 2];
      var s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) >>> 0;
    }

    var a = H[0];
    var b0 = H[1];
    var c = H[2];
    var d0 = H[3];
    var e0 = H[4];
    var f = H[5];
    var g = H[6];
    var h = H[7];

    for (var r = 0; r < 64; r++) {
      var S1 = ((e0 >>> 6) | (e0 << 26)) ^ ((e0 >>> 11) | (e0 << 21)) ^ ((e0 >>> 25) | (e0 << 7));
      var ch = (e0 & f) ^ (~e0 & g);
      var temp1 = (h + S1 + ch + K[r] + W[r]) >>> 0;
      var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      var maj = (a & b0) ^ (a & c) ^ (b0 & c);
      var temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e0;
      e0 = (d0 + temp1) >>> 0;
      d0 = c;
      c = b0;
      b0 = a;
      a = (temp1 + temp2) >>> 0;
    }

    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b0) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d0) >>> 0;
    H[4] = (H[4] + e0) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  var hex = '';
  for (var m = 0; m < 8; m++) {
    hex += ('00000000' + H[m].toString(16)).slice(-8);
  }
  return hex;
}

/**
 * Safely returns CacheService.getScriptCache() or null if unavailable.
 */
function getScriptCacheSafe_() {
  if (
    typeof CacheService === 'undefined' ||
    !CacheService ||
    typeof CacheService.getScriptCache !== 'function'
  ) {
    return null;
  }
  try {
    return CacheService.getScriptCache();
  } catch (err) {
    console.warn('ScriptCache unavailable:', err);
    return null;
  }
}

/**
 * Safely reads and JSON-parses a key from ScriptCache. Returns null on miss or error.
 */
function safeCacheGetJson_(key) {
  try {
    var cache = getScriptCacheSafe_();
    if (!cache || typeof cache.get !== 'function') {
      return null;
    }
    var raw = cache.get(key);
    if (!raw) {
      return null;
    }
    return JSON.parse(raw);
  } catch (err) {
    console.warn('ScriptCache read failed for ' + key + ':', err);
    return null;
  }
}

/**
 * Safely serializes and writes a JSON value to ScriptCache if within the 95 KB limit.
 * Returns true if written, false if skipped or failed.
 */
function safeCachePutJson_(key, value, ttlSeconds) {
  try {
    var cache = getScriptCacheSafe_();
    if (!cache || typeof cache.put !== 'function') {
      return false;
    }
    var serialized = JSON.stringify(value);
    if (getUtf8ByteLength_(serialized) > CACHE_MAX_BYTES) {
      return false;
    }
    cache.put(key, serialized, ttlSeconds);
    return true;
  } catch (err) {
    console.warn('ScriptCache write failed for ' + key + ':', err);
    return false;
  }
}

/**
 * Safely removes one or more keys from ScriptCache.
 */
function safeCacheRemoveKeys_(keys) {
  try {
    var cache = getScriptCacheSafe_();
    if (!cache || !Array.isArray(keys) || keys.length === 0) {
      return;
    }
    if (typeof cache.removeAll === 'function') {
      cache.removeAll(keys);
    } else if (typeof cache.remove === 'function') {
      for (var i = 0; i < keys.length; i++) {
        cache.remove(keys[i]);
      }
    }
  } catch (err) {
    console.warn('ScriptCache remove failed:', err);
  }
}

/**
 * Builds a normalized per-game cache key for get_overrides.
 * Uses a disjoint namespace from OVERRIDES_CACHE_KEY_ALL and restricts keys to allowlisted game IDs.
 */
function getOverridesPerGameCacheKey_(gameId) {
  var safeGame = String(gameId || '').trim();
  if (!safeGame || typeof VAR_ALLOWED_GAME_IDS !== 'object' || !VAR_ALLOWED_GAME_IDS) {
    return '';
  }
  if (!Object.prototype.hasOwnProperty.call(VAR_ALLOWED_GAME_IDS, safeGame)) {
    return '';
  }
  return OVERRIDES_CACHE_KEY_GAME_PREFIX + safeGame;
}

/**
 * Invalidates get_overrides cache entries (global and per-game).
 */
function invalidateOverridesCache_(gameId) {
  var keys = [OVERRIDES_CACHE_KEY_ALL];
  var seen = {};
  seen[OVERRIDES_CACHE_KEY_ALL] = true;

  var specificKey = getOverridesPerGameCacheKey_(gameId);
  if (specificKey && !seen[specificKey]) {
    keys.push(specificKey);
    seen[specificKey] = true;
  }
  if (typeof VAR_ALLOWED_GAME_IDS === 'object' && VAR_ALLOWED_GAME_IDS) {
    for (var gid in VAR_ALLOWED_GAME_IDS) {
      if (Object.prototype.hasOwnProperty.call(VAR_ALLOWED_GAME_IDS, gid)) {
        var gKey = getOverridesPerGameCacheKey_(gid);
        if (gKey && !seen[gKey]) {
          keys.push(gKey);
          seen[gKey] = true;
        }
      }
    }
  }
  keys.push(OVERRIDE_KEYS_CACHE_KEY);
  safeCacheRemoveKeys_(keys);
}

/**
 * Invalidates the get_approved_reviews cache entry.
 */
function invalidateApprovedReviewsCache_() {
  safeCacheRemoveKeys_([APPROVED_REVIEWS_CACHE_KEY]);
}

/**
 * Invalidates the get_approved_overrides cache entry and dedup keys cache.
 */
function invalidateApprovedOverridesCache_() {
  safeCacheRemoveKeys_([APPROVED_OVERRIDES_CACHE_KEY, OVERRIDE_KEYS_CACHE_KEY]);
}

/**
 * Invalidates the Puzzle Overrides deduplication key index cache.
 */
function invalidateOverrideKeysCache_() {
  safeCacheRemoveKeys_([OVERRIDE_KEYS_CACHE_KEY]);
}

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) by prefixing string values
 * that start with =, +, -, @ (optionally after whitespace) or leading tab/CR with
 * a single apostrophe so Google Sheets stores them as plain text literals.
 * Leaves numbers, booleans, empty strings, already-prefixed values, and safe text unchanged.
 */
function sanitizeCellValue(value) {
  if (typeof value !== 'string') {
    return value;
  }
  if (/^[\t\r\n ]*[=+\-@]|^[\t\r]/.test(value)) {
    return "'" + value;
  }
  return value;
}

/**
 * Applies sanitizeCellValue to every cell in a row array.
 */
function sanitizeRow(row) {
  if (!Array.isArray(row)) {
    return row;
  }
  return row.map(sanitizeCellValue);
}

/**
 * Resolves feedback payload into an array matching the sheet's actual header names dynamically.
 */
function buildFeedbackRow(headers, payload, timestamp) {
  return headers.map(function (header) {
    var h = (header || '').toString().trim().toLowerCase();
    if (h.indexOf('back') !== -1) {
      return payload.isBackInTime !== undefined && payload.isBackInTime !== null
        ? payload.isBackInTime
        : '';
    }
    if (h.indexOf('time') !== -1 || h.indexOf('date') !== -1) {
      return timestamp;
    }
    if (h.indexOf('visitor') !== -1) {
      return payload.visitorId || '';
    }
    if (h.indexOf('session') !== -1) {
      return payload.sessionId || '';
    }
    if (h.indexOf('category') !== -1 || h.indexOf('type') !== -1) {
      return payload.category || '';
    }
    if (
      h.indexOf('message') !== -1 ||
      h.indexOf('feedback') !== -1 ||
      h.indexOf('comment') !== -1
    ) {
      return payload.message || '';
    }
    if (h.indexOf('email') !== -1) {
      return payload.email || '';
    }
    if (h.indexOf('url') !== -1 || h.indexOf('page') !== -1) {
      return payload.url || '';
    }
    if (h.indexOf('game') !== -1) {
      return payload.gameId || '';
    }
    if (h.indexOf('puzzle id') !== -1 || h === 'puzzle_id') {
      return payload.puzzleId !== undefined && payload.puzzleId !== null ? payload.puzzleId : '';
    }
    if (h.indexOf('puzzle') !== -1) {
      return payload.puzzleNum !== undefined && payload.puzzleNum !== null ? payload.puzzleNum : '';
    }
    if (h.indexOf('guess') !== -1) {
      return payload.guess || '';
    }
    return '';
  });
}

/**
 * Returns true when a referrer URL points to Playmaker's own domains.
 */
function isInternalReferrer_(referrer) {
  if (!referrer) return false;
  var raw = String(referrer).trim().toLowerCase();
  if (!raw) return false;
  var match = raw.match(/^(?:https?:)?\/\/([^/?#:]+)/);
  var host = match ? match[1] : raw.split('/')[0].split('?')[0].split('#')[0];
  return host === 'playmaker.best' || host === 'www.playmaker.best';
}

var EVENT_TIMESTAMP_MAX_SKEW_MS = 24 * 60 * 60 * 1000;
var ISO_UTC_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

/**
 * Validates a client-supplied ISO-8601 UTC timestamp against a +/- 24 hour skew window.
 * Falls back to server ISO timestamp when missing, malformed, rolled-over, or out of window.
 */
function resolveEventTimestamp(rawTimestamp, nowDate) {
  var now = nowDate instanceof Date ? nowDate : new Date();
  var fallback = now.toISOString();
  if (typeof rawTimestamp !== 'string' || !ISO_UTC_TIMESTAMP_RE.test(rawTimestamp)) {
    return fallback;
  }
  var parsed = new Date(rawTimestamp);
  var parsedMs = parsed.getTime();
  if (isNaN(parsedMs)) {
    return fallback;
  }
  if (parsed.toISOString().slice(0, 19) !== rawTimestamp.slice(0, 19)) {
    return fallback;
  }
  if (Math.abs(parsedMs - now.getTime()) > EVENT_TIMESTAMP_MAX_SKEW_MS) {
    return fallback;
  }
  return parsed.toISOString();
}

/**
 * Resolves event payload into an array matching the sheet's actual header names dynamically.
 */
function buildEventsRow(headers, payload, timestamp) {
  return headers.map(function (header) {
    var h = (header || '').toString().trim().toLowerCase();
    if (h.indexOf('back') !== -1)
      return payload.isBackInTime !== undefined ? payload.isBackInTime : '';
    if (h.indexOf('time') !== -1 || h.indexOf('date') !== -1) return timestamp;
    if (h.indexOf('event') !== -1) return payload.eventName || '';
    if (h === 'from game' || h === 'from_game') {
      return payload.from_game !== undefined && payload.from_game !== null ? payload.from_game : '';
    }
    if (h === 'to game' || h === 'to_game') {
      return payload.to_game !== undefined && payload.to_game !== null ? payload.to_game : '';
    }
    if (h.indexOf('game') !== -1) return payload.gameId || '';
    if (h.indexOf('puzzle id') !== -1 || h === 'puzzle_id' || h === 'puzzle id') {
      return payload.puzzleId !== undefined
        ? payload.puzzleId
        : payload.puzzleNum !== undefined
          ? payload.puzzleNum
          : 0;
    }
    if (
      h.indexOf('puzzle') !== -1 ||
      h.indexOf('puzzle num') !== -1 ||
      h === 'puzzle number' ||
      h === 'puzzle #'
    ) {
      return payload.puzzleNum !== undefined
        ? payload.puzzleNum
        : payload.puzzleId !== undefined
          ? payload.puzzleId
          : 0;
    }
    if (h.indexOf('max') !== -1) return payload.maxScore !== undefined ? payload.maxScore : '';
    if (h === 'score') return payload.score !== undefined ? payload.score : '';
    if (h.indexOf('live') !== -1)
      return payload.lives !== undefined
        ? payload.lives
        : payload.livesLeft !== undefined
          ? payload.livesLeft
          : '';
    if (h === 'won') return payload.won !== undefined ? payload.won : '';
    if (h === 'outcome' || h.indexOf('outcome') !== -1)
      return payload.outcome !== undefined ? payload.outcome : '';
    if (h === 'source locale' || h === 'source_locale') {
      return payload.source_locale || payload.sourceLocale || '';
    }
    if (h === 'target locale' || h === 'target_locale') {
      return payload.target_locale || payload.targetLocale || '';
    }
    if (h === 'league id' || h === 'league_id') {
      return payload.league_id || payload.leagueId || '';
    }
    if (h === 'share method' || h === 'share_method') {
      return payload.method || payload.shareMethod || payload.share_method || '';
    }
    if (h === 'share channel' || h === 'share_channel') {
      return payload.shareChannel || payload.share_channel || '';
    }
    if (h === 'share surface' || h === 'share_surface') {
      return payload.share_surface || payload.shareSurface || '';
    }
    if (h === 'share url' || h === 'share_url') {
      return payload.shareUrl || payload.share_url || '';
    }
    if (
      h === 'locale' ||
      h === 'lang' ||
      h.indexOf('locale') !== -1 ||
      h.indexOf('language') !== -1
    )
      return payload.locale || '';
    if (h.indexOf('correct') !== -1)
      return payload.isCorrect !== undefined
        ? payload.isCorrect
        : payload.correct !== undefined
          ? payload.correct
          : '';
    if (h.indexOf('guess') !== -1) return payload.guess !== undefined ? payload.guess : '';
    if (h.indexOf('step') !== -1 || h.indexOf('slot') !== -1)
      return payload.step !== undefined
        ? payload.step
        : payload.slot !== undefined
          ? payload.slot
          : '';
    if (h === 'target status' || h === 'target_status') {
      return payload.target_status !== undefined && payload.target_status !== null
        ? payload.target_status
        : '';
    }
    if (h.indexOf('target') !== -1) return payload.target !== undefined ? payload.target : '';
    if (h === 'consent status' || h === 'consent_status') {
      return payload.consent_status !== undefined && payload.consent_status !== null
        ? payload.consent_status
        : '';
    }
    if (h === 'daily completed' || h === 'daily_completed') {
      return payload.daily_completed !== undefined && payload.daily_completed !== null
        ? payload.daily_completed
        : '';
    }
    if (h === 'sort rank' || h === 'sort_rank') {
      return payload.sort_rank !== undefined && payload.sort_rank !== null ? payload.sort_rank : '';
    }
    if (h === 'card status' || h === 'card_status') {
      return payload.card_status !== undefined && payload.card_status !== null
        ? payload.card_status
        : '';
    }
    if (h === 'days ago' || h === 'days_ago') {
      return payload.days_ago !== undefined && payload.days_ago !== null ? payload.days_ago : '';
    }
    if (h === 'streak') {
      return payload.streak !== undefined && payload.streak !== null ? payload.streak : '';
    }
    if (h === 'is returning player' || h === 'is_returning_player') {
      return payload.is_returning_player !== undefined && payload.is_returning_player !== null
        ? payload.is_returning_player
        : '';
    }
    if (h === 'challenge result' || h === 'challenge_result') {
      return payload.challenge_result !== undefined && payload.challenge_result !== null
        ? payload.challenge_result
        : payload.challengeResult !== undefined && payload.challengeResult !== null
          ? payload.challengeResult
          : '';
    }
    if (h === 'is auto open' || h === 'is_auto_open') {
      return payload.is_auto_open !== undefined && payload.is_auto_open !== null
        ? payload.is_auto_open
        : '';
    }
    if (h === 'duration ms' || h === 'duration_ms') {
      return payload.duration_ms !== undefined && payload.duration_ms !== null
        ? payload.duration_ms
        : '';
    }
    if (h === 'setting') {
      return payload.setting !== undefined && payload.setting !== null ? payload.setting : '';
    }
    if (h === 'value') {
      return payload.value !== undefined && payload.value !== null ? payload.value : '';
    }
    if (h === 'rarity score' || h === 'rarity_score') {
      return payload.rarity_score !== undefined && payload.rarity_score !== null
        ? payload.rarity_score
        : payload.rarityScore !== undefined && payload.rarityScore !== null
          ? payload.rarityScore
          : '';
    }
    if (h === 'rarity tier' || h === 'rarity_tier') {
      return payload.rarity_tier !== undefined && payload.rarity_tier !== null
        ? payload.rarity_tier
        : payload.rarityTier !== undefined && payload.rarityTier !== null
          ? payload.rarityTier
          : '';
    }
    if (h === 'rarest pick' || h === 'rarest_pick') {
      return payload.rarest_pick !== undefined && payload.rarest_pick !== null
        ? payload.rarest_pick
        : payload.rarestPick !== undefined && payload.rarestPick !== null
          ? payload.rarestPick
          : '';
    }
    if (h.indexOf('detail') !== -1 || h.indexOf('extra') !== -1) return payload.extraDetails || '';
    if (h.indexOf('utm medium') !== -1 || h === 'utm_medium' || h === 'medium') {
      return payload.utmMedium || payload.utm_medium || '';
    }
    if (h.indexOf('utm campaign') !== -1 || h === 'utm_campaign' || h === 'campaign') {
      return payload.utmCampaign || payload.utm_campaign || '';
    }
    if (h.indexOf('utm content') !== -1 || h === 'utm_content' || h === 'content') {
      return payload.utmContent || payload.utm_content || '';
    }
    if (h.indexOf('utm term') !== -1 || h === 'utm_term' || h === 'term') {
      return payload.utmTerm || payload.utm_term || '';
    }
    if (h.indexOf('source') !== -1 || h.indexOf('traffic') !== -1 || h.indexOf('referrer') !== -1) {
      var explicitSource = payload.urlSource || payload.source || payload.trafficSource || '';
      if (explicitSource) return explicitSource;
      if (payload.referrer && !isInternalReferrer_(payload.referrer)) {
        return payload.referrer;
      }
      return '';
    }
    if (h.indexOf('visitor') !== -1) return payload.visitorId || '';
    if (h.indexOf('session') !== -1) return payload.sessionId || '';
    if (h === 'url' || h.indexOf('page') !== -1) return payload.url || '';
    return '';
  });
}

/**
 * Normalizes a single sheet header cell value to trimmed lowercase text.
 */
function normalizeHeaderName_(header) {
  return (header || '').toString().trim().toLowerCase();
}

/**
 * Normalizes an array of sheet header cell values to trimmed lowercase strings.
 */
function normalizeHeaderRow_(headers) {
  return headers.map(normalizeHeaderName_);
}

/**
 * Applies standard header styling (bold, dark background, given font color) to a range.
 */
function styleHeaderRange_(range, fontColor) {
  return range.setFontWeight('bold').setBackground('#1c1b1b').setFontColor(fontColor);
}

/**
 * Evaluates whether a single normalized header name matches a declarative column spec.
 */
function matchesHeaderSpec_(h, spec) {
  if (spec.match) {
    return spec.match(h);
  }
  if (spec.excludeExact && spec.excludeExact.indexOf(h) !== -1) {
    return false;
  }
  if (spec.excludeIncludes) {
    for (var i = 0; i < spec.excludeIncludes.length; i++) {
      if (h.indexOf(spec.excludeIncludes[i]) !== -1) {
        return false;
      }
    }
  }
  if (spec.exact && spec.exact.indexOf(h) !== -1) {
    return true;
  }
  if (spec.includes) {
    for (var j = 0; j < spec.includes.length; j++) {
      if (h.indexOf(spec.includes[j]) !== -1) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Returns true when any normalized header in the row satisfies the given column spec.
 */
function hasExpectedHeader_(normHeaders, spec) {
  return normHeaders.some(function (h) {
    return matchesHeaderSpec_(h, spec);
  });
}

/**
 * Shared header initialization, caching, and non-destructive column migration helper
 * for array-returning sheet header guards (Events, Feedback, VAR Reviews).
 */
function ensureSheetHeaders_(sheet, config) {
  var cachedHeaders = safeCacheGetJson_(config.cacheKey);
  if (Array.isArray(cachedHeaders)) {
    var cacheHit = false;
    if (typeof config.minCachedLength === 'number') {
      cacheHit = cachedHeaders.length >= config.minCachedLength;
    } else if (cachedHeaders.length > 0) {
      var cachedNorm = normalizeHeaderRow_(cachedHeaders);
      cacheHit = config.expectedCols.every(function (col) {
        return hasExpectedHeader_(cachedNorm, col);
      });
    }
    if (cacheHit) {
      return cachedHeaders.slice();
    }
  }

  var lastCol = sheet.getLastColumn();
  if (lastCol === 0) {
    var initialHeaders = config.defaultHeaders.slice();
    sheet.appendRow(initialHeaders);
    styleHeaderRange_(sheet.getRange(1, 1, 1, initialHeaders.length), config.fontColor);
    safeCachePutJson_(config.cacheKey, initialHeaders, SHEET_HEADERS_CACHE_TTL_SECONDS);
    return initialHeaders;
  }

  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var norm = normalizeHeaderRow_(headers);

  for (var i = 0; i < config.expectedCols.length; i++) {
    if (!hasExpectedHeader_(norm, config.expectedCols[i])) {
      var nextCol = sheet.getLastColumn() + 1;
      styleHeaderRange_(
        sheet.getRange(1, nextCol).setValue(config.expectedCols[i].name),
        config.fontColor
      );
      headers.push(config.expectedCols[i].name);
      norm.push(normalizeHeaderName_(config.expectedCols[i].name));
    }
  }

  safeCachePutJson_(config.cacheKey, headers, SHEET_HEADERS_CACHE_TTL_SECONDS);
  return headers;
}

/**
 * Ensures Events sheet headers include all standard and extended event columns without shifting data.
 */
function ensureEventsHeaders(sheet) {
  return ensureSheetHeaders_(sheet, {
    cacheKey: SHEET_HEADERS_CACHE_KEY_EVENTS,
    fontColor: '#ffffff',
    defaultHeaders: [
      'Timestamp',
      'Event Name',
      'Game ID',
      'Puzzle Number',
      'Puzzle ID',
      'Score',
      'Max Score',
      'Lives Left',
      'Won',
      'Outcome',
      'Locale',
      'Is Back In Time',
      'Is Correct',
      'Guess',
      'Step',
      'Target',
      'Extra Details',
      'URL',
      'Visitor ID',
      'Session ID',
      'URL Source',
      'Consent Status',
      'From Game',
      'To Game',
      'Daily Completed',
      'Target Status',
      'Sort Rank',
      'Card Status',
      'Days Ago',
      'Streak',
      'Is Returning Player',
      'UTM Medium',
      'UTM Campaign',
      'Share Method',
      'Share Channel',
      'Share Surface',
      'Share URL',
      'Source Locale',
      'Target Locale',
      'Challenge Result',
      'League ID',
      'Is Auto Open',
      'Duration Ms',
      'Setting',
      'Value',
      'UTM Content',
      'UTM Term',
      'Rarity Score',
      'Rarity Tier',
      'Rarest Pick',
    ],
    expectedCols: [
      { name: 'Puzzle ID', exact: ['puzzle_id'], includes: ['puzzle id'] },
      { name: 'Outcome', includes: ['outcome'] },
      {
        name: 'Locale',
        exact: ['lang'],
        includes: ['locale', 'language'],
        excludeExact: ['source locale', 'source_locale', 'target locale', 'target_locale'],
      },
      { name: 'Is Back In Time', includes: ['back'] },
      { name: 'Is Correct', includes: ['correct'] },
      { name: 'Guess', includes: ['guess'] },
      { name: 'Step', includes: ['step', 'slot'] },
      {
        name: 'Target',
        includes: ['target'],
        excludeExact: ['target status', 'target_status', 'target locale', 'target_locale'],
      },
      { name: 'Visitor ID', includes: ['visitor'] },
      { name: 'Session ID', includes: ['session'] },
      {
        name: 'URL Source',
        includes: ['source', 'traffic', 'referrer'],
        excludeExact: ['source locale', 'source_locale'],
      },
      { name: 'Consent Status', exact: ['consent status', 'consent_status'] },
      { name: 'From Game', exact: ['from game', 'from_game'] },
      { name: 'To Game', exact: ['to game', 'to_game'] },
      { name: 'Daily Completed', exact: ['daily completed', 'daily_completed'] },
      { name: 'Target Status', exact: ['target status', 'target_status'] },
      { name: 'Sort Rank', exact: ['sort rank', 'sort_rank'] },
      { name: 'Card Status', exact: ['card status', 'card_status'] },
      { name: 'Days Ago', exact: ['days ago', 'days_ago'] },
      { name: 'Streak', exact: ['streak'] },
      { name: 'Is Returning Player', exact: ['is returning player', 'is_returning_player'] },
      { name: 'UTM Medium', exact: ['utm_medium', 'medium'], includes: ['utm medium'] },
      { name: 'UTM Campaign', exact: ['utm_campaign', 'campaign'], includes: ['utm campaign'] },
      { name: 'Share Method', exact: ['share method', 'share_method'] },
      { name: 'Share Channel', exact: ['share channel', 'share_channel'] },
      { name: 'Share Surface', exact: ['share surface', 'share_surface'] },
      { name: 'Share URL', exact: ['share url', 'share_url'] },
      { name: 'Source Locale', exact: ['source locale', 'source_locale'] },
      { name: 'Target Locale', exact: ['target locale', 'target_locale'] },
      { name: 'Challenge Result', exact: ['challenge result', 'challenge_result'] },
      { name: 'League ID', exact: ['league id', 'league_id'] },
      { name: 'Is Auto Open', exact: ['is auto open', 'is_auto_open'] },
      { name: 'Duration Ms', exact: ['duration ms', 'duration_ms'] },
      { name: 'Setting', exact: ['setting'] },
      { name: 'Value', exact: ['value'] },
      { name: 'UTM Content', exact: ['utm_content', 'content'], includes: ['utm content'] },
      { name: 'UTM Term', exact: ['utm_term', 'term'], includes: ['utm term'] },
      { name: 'Rarity Score', exact: ['rarity score', 'rarity_score'] },
      { name: 'Rarity Tier', exact: ['rarity tier', 'rarity_tier'] },
      { name: 'Rarest Pick', exact: ['rarest pick', 'rarest_pick'] },
    ],
  });
}

/**
 * Ensures Feedback sheet headers include Visitor ID, Session ID, and puzzle metadata columns without shifting data.
 */
function ensureFeedbackHeaders(sheet) {
  return ensureSheetHeaders_(sheet, {
    cacheKey: SHEET_HEADERS_CACHE_KEY_FEEDBACK,
    fontColor: '#ffffff',
    defaultHeaders: [
      'Timestamp',
      'Category',
      'Message',
      'Email',
      'Visitor ID',
      'Session ID',
      'URL',
      'Game ID',
      'Puzzle Number',
      'Puzzle ID',
      'Back in Time',
      'Disputed Guess',
    ],
    expectedCols: [
      { name: 'Visitor ID', includes: ['visitor'] },
      { name: 'Session ID', includes: ['session'] },
      { name: 'Game ID', includes: ['game'] },
      {
        name: 'Puzzle Number',
        includes: ['puzzle'],
        excludeIncludes: ['puzzle id'],
        excludeExact: ['puzzle_id'],
      },
      { name: 'Puzzle ID', exact: ['puzzle_id'], includes: ['puzzle id'] },
      { name: 'Back in Time', includes: ['back'] },
      { name: 'Disputed Guess', includes: ['guess'] },
    ],
  });
}

/**
 * Ensures VAR Reviews sheet headers include all standard and debugging columns without shifting existing data.
 */
function ensureVarReviewsHeaders(sheet) {
  return ensureSheetHeaders_(sheet, {
    cacheKey: SHEET_HEADERS_CACHE_KEY_VAR_REVIEWS,
    fontColor: '#39ff14',
    minCachedLength: 24,
    defaultHeaders: [
      'Timestamp',
      'Visitor ID',
      'Session ID',
      'Game ID',
      'Puzzle Number',
      'Puzzle ID',
      'Theme',
      'Guessed Player',
      'Decision',
      'Reason',
      'Stat',
      'Fee Amount',
      'Year',
      'From Club',
      'To Club',
      'Goals',
      'Appearances',
      'Nationality',
      'Model Used',
      'Prompt Sent to AI',
      'Full AI Response (Raw JSON)',
      'Full Request Payload',
      'Error / Exception Details',
      'URL',
    ],
    expectedCols: [
      { name: 'Timestamp', includes: ['time', 'date'] },
      { name: 'Visitor ID', includes: ['visitor'] },
      { name: 'Session ID', includes: ['session'] },
      { name: 'Game ID', includes: ['game'] },
      {
        name: 'Puzzle Number',
        match: function (h) {
          return (
            (h.indexOf('puzzle') !== -1 && h.indexOf('id') === -1) || h.indexOf('puzzle num') !== -1
          );
        },
      },
      { name: 'Puzzle ID', exact: ['puzzle_id'], includes: ['puzzle id'] },
      { name: 'Theme', includes: ['theme'] },
      { name: 'Guessed Player', includes: ['guess', 'player'] },
      { name: 'Decision', includes: ['decision', 'status'] },
      { name: 'Reason', includes: ['reason', 'explanation'] },
      { name: 'Stat', includes: ['stat'], excludeIncludes: ['status'] },
      { name: 'Fee Amount', includes: ['fee'] },
      { name: 'Year', exact: ['year'] },
      { name: 'From Club', includes: ['from'] },
      { name: 'To Club', includes: ['to'], excludeIncludes: ['visitor'] },
      { name: 'Goals', includes: ['goal'] },
      { name: 'Appearances', includes: ['app'] },
      { name: 'Nationality', includes: ['nation'] },
      { name: 'Model Used', includes: ['model'] },
      { name: 'Prompt Sent to AI', includes: ['prompt'] },
      { name: 'Full AI Response (Raw JSON)', includes: ['response', 'raw'] },
      { name: 'Full Request Payload', includes: ['payload', 'request'] },
      { name: 'Error / Exception Details', includes: ['error', 'exception'] },
      { name: 'URL', exact: ['url'], includes: ['page'] },
    ],
  });
}

/**
 * Maps VAR review details dynamically to sheet headers.
 */
function buildVarReviewsRow(headers, data) {
  return headers.map(function (header) {
    var h = (header || '').toString().trim().toLowerCase();
    if (h.indexOf('time') !== -1 || h.indexOf('date') !== -1) return data.timestamp || '';
    if (h.indexOf('visitor') !== -1) return data.visitorId || '';
    if (h.indexOf('session') !== -1) return data.sessionId || '';
    if (h.indexOf('game') !== -1) return data.gameId || '';
    if (h.indexOf('puzzle id') !== -1 || h === 'puzzle_id' || h === 'puzzle id')
      return data.puzzleId !== undefined
        ? data.puzzleId
        : data.puzzleNum !== undefined
          ? data.puzzleNum
          : 0;
    if (
      h.indexOf('puzzle') !== -1 ||
      h.indexOf('puzzle num') !== -1 ||
      h === 'puzzle number' ||
      h === 'puzzle #'
    )
      return data.puzzleNum !== undefined
        ? data.puzzleNum
        : data.puzzleId !== undefined
          ? data.puzzleId
          : 0;
    if (h.indexOf('theme') !== -1) return data.theme || '';
    if (h.indexOf('guess') !== -1 || h.indexOf('player') !== -1) return data.guess || '';
    if (h.indexOf('decision') !== -1 || h.indexOf('status') !== -1) return data.decision || '';
    if (h.indexOf('reason') !== -1 || h.indexOf('explanation') !== -1) return data.reason || '';
    if (h === 'stat' || (h.indexOf('stat') !== -1 && h.indexOf('status') === -1))
      return data.stat || '';
    if (h.indexOf('fee') !== -1) return data.fee_amount || 0;
    if (h === 'year') return data.year || '';
    if (h.indexOf('from') !== -1) return data.from_club || '';
    if (h.indexOf('to') !== -1 && h.indexOf('visitor') === -1) return data.to_club || '';
    if (h.indexOf('goal') !== -1) return data.goals || 0;
    if (h.indexOf('app') !== -1) return data.appearances || '';
    if (h.indexOf('nation') !== -1) return data.nationality || '';
    if (h.indexOf('model') !== -1) return data.modelUsed || '';
    if (h.indexOf('prompt') !== -1) return data.prompt || '';
    if (h.indexOf('response') !== -1 || h.indexOf('raw') !== -1) return data.rawResponse || '';
    if (h.indexOf('payload') !== -1 || h.indexOf('request') !== -1)
      return data.requestPayload || '';
    if (h.indexOf('error') !== -1 || h.indexOf('exception') !== -1) return data.errorDetails || '';
    if (h === 'url' || h.indexOf('page') !== -1) return data.url || '';
    return '';
  });
}

/**
 * Constant-time string comparison over character codes to avoid timing side channels.
 */
function constantTimeEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }
  var lenA = a.length;
  var lenB = b.length;
  var maxLen = Math.max(lenA, lenB);
  var diff = lenA ^ lenB;
  for (var i = 0; i < maxLen; i++) {
    var codeA = i < lenA ? a.charCodeAt(i) : 0;
    var codeB = i < lenB ? b.charCodeAt(i) : 0;
    diff |= codeA ^ codeB;
  }
  return diff === 0;
}

/**
 * Verifies a caller-supplied adminToken against Script Properties ADMIN_API_TOKEN.
 * Fails closed whenever ADMIN_API_TOKEN is unset/empty or providedToken is invalid.
 */
function isValidAdminToken(providedToken) {
  if (typeof providedToken !== 'string') {
    return false;
  }
  var trimmedProvided = providedToken.trim();
  if (!trimmedProvided) {
    return false;
  }
  var expectedToken = (
    PropertiesService.getScriptProperties().getProperty('ADMIN_API_TOKEN') || ''
  ).trim();
  if (!expectedToken) {
    return false;
  }
  return constantTimeEquals(trimmedProvided, expectedToken);
}

/**
 * Serializes a payload object as a JSON ContentService TextOutput.
 */
function jsonResponse_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON
  );
}

/**
 * Returns a standard JSON unauthorized response without touching any sheet.
 */
function buildUnauthorizedResponse() {
  return jsonResponse_({
    status: 'error',
    message: 'Unauthorized',
  });
}

var VAR_ALLOWED_GAME_IDS = {
  top_transfers: true,
  transfer_destination: true,
  top_scorers: true,
  club_connect: true,
  player_chain: true,
  passport_fc: true,
  this_and_that: true,
  anyone_but: true,
};

var VAR_MAX_GUESS_LENGTH = 100;
var VAR_MAX_THEME_LENGTH = 200;
var VAR_MAX_CONTEXT_LENGTH = 600;
var VAR_MAX_WATERFALL_ATTEMPTS = 8;
var VAR_DEADLINE_MS = 22000;
var VAR_RETRY_BASE_DELAY_MS = 500;
var VAR_RETRY_MAX_DELAY_MS = 4000;
var VAR_RETRY_JITTER_MS = 250;
var VAR_MIN_REMAINING_FOR_NEXT_ATTEMPT_MS = 3000;
var VAR_LOG_MAX_RAW_RESPONSE_CHARS = 8000;
var VAR_LOG_MAX_REQUEST_PAYLOAD_CHARS = 4000;
var VAR_RATE_LIMIT_WINDOW_SEC = 60;
var VAR_VISITOR_MAX_PER_WINDOW = 5;
var VAR_ANON_POOL_MAX_PER_WINDOW = 20;
var VAR_GLOBAL_MAX_PER_WINDOW = 30;
var VAR_GLOBAL_MAX_PER_DAY = 300;
var VAR_RATE_LIMIT_LOCK_TIMEOUT_MS = 3000;
var VAR_DAILY_RL_TTL_SECONDS = 21600; // 6 hours (Apps Script CacheService maximum)
var VAR_DAILY_RL_PROP_KEY = 'VAR_DAILY_RL_STATE';
var VAR_RULING_CACHE_TTL_SECONDS = 21600; // 6 hours (Apps Script CacheService maximum)

/**
 * Validates VAR appeal payload fields against strict allowlists and length bounds.
 */
function validateVarPayload(payload) {
  var gameId = typeof payload.gameId === 'string' ? payload.gameId.trim() : '';
  if (!gameId || !Object.prototype.hasOwnProperty.call(VAR_ALLOWED_GAME_IDS, gameId)) {
    return 'Invalid or unsupported gameId';
  }
  if (typeof payload.guess !== 'string' || !payload.guess.trim()) {
    return 'Missing or invalid guess';
  }
  if (payload.guess.trim().length > VAR_MAX_GUESS_LENGTH) {
    return 'Guess exceeds maximum length of ' + VAR_MAX_GUESS_LENGTH + ' characters';
  }
  if (payload.theme !== undefined && payload.theme !== null) {
    if (typeof payload.theme !== 'string') {
      return 'Invalid theme';
    }
    if (payload.theme.length > VAR_MAX_THEME_LENGTH) {
      return 'Theme exceeds maximum length of ' + VAR_MAX_THEME_LENGTH + ' characters';
    }
  }
  if (payload.context !== undefined && payload.context !== null) {
    if (typeof payload.context !== 'string') {
      return 'Invalid context';
    }
    if (payload.context.length > VAR_MAX_CONTEXT_LENGTH) {
      return 'Context exceeds maximum length of ' + VAR_MAX_CONTEXT_LENGTH + ' characters';
    }
  }
  return null;
}

/**
 * Strictly parses a non-negative integer string from cache/properties.
 * Returns 0 for null/undefined/empty string, or NaN for invalid/negative values.
 */
function parseNonNegativeIntStrict_(raw) {
  if (raw === null || raw === undefined || raw === '') {
    return 0;
  }
  var str = String(raw);
  if (!/^\d+$/.test(str)) {
    return NaN;
  }
  var parsed = parseInt(str, 10);
  if (isNaN(parsed) || parsed < 0) {
    return NaN;
  }
  return parsed;
}

/**
 * Normalizes a VAR guess string for deterministic CacheService deduplication keys.
 */
function normalizeVarGuessForCache_(guess) {
  var str = String(guess || '');
  if (typeof str.normalize === 'function') {
    str = str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, '_');
}

/**
 * Normalizes a VAR prompt field (theme or context) for deterministic cache key hashing.
 */
function normalizeVarPromptFieldForCache_(value) {
  if (value === undefined || value === null) {
    return '';
  }
  return String(value).trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Builds a CacheService key for deduplicating repeated VAR appeals on the same
 * (gameId, puzzleId, normalizedGuess, normalizedTheme, normalizedContext).
 * Binds theme and context via a truncated SHA-256 digest of a JSON-serialized
 * tuple so differing prompt inputs never collide in shared ScriptCache while
 * staying safely below Apps Script's 250-character key limit.
 * Returns null if gameId is empty, puzzleId is absent/zero, or guess is empty.
 */
function buildVarRulingCacheKey_(gameId, puzzleId, guess, theme, context, structuredOpts) {
  var cleanGameId =
    typeof gameId === 'string'
      ? gameId
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9_-]/g, '')
          .slice(0, 32)
      : '';
  if (!cleanGameId) {
    return null;
  }
  if (puzzleId === undefined || puzzleId === null) {
    return null;
  }
  var puzzleKey = String(puzzleId)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 48);
  if (!puzzleKey || puzzleKey === '0') {
    return null;
  }
  var normGuess = normalizeVarGuessForCache_(guess).slice(0, 100);
  if (!normGuess) {
    return null;
  }
  var promptFields = [
    normalizeVarPromptFieldForCache_(theme),
    normalizeVarPromptFieldForCache_(context),
  ];
  if (structuredOpts && typeof structuredOpts === 'object') {
    var hasStructured = false;
    var sPlayers = Array.isArray(structuredOpts.players) ? structuredOpts.players : [];
    var sClubs = Array.isArray(structuredOpts.clubs) ? structuredOpts.clubs : [];
    var sDest = structuredOpts.destination_club
      ? normalizeVarPromptFieldForCache_(structuredOpts.destination_club)
      : '';
    var sYear = structuredOpts.transfer_year
      ? normalizeVarPromptFieldForCache_(structuredOpts.transfer_year)
      : '';
    var sRevealed =
      typeof structuredOpts.revealedCount === 'number' && structuredOpts.revealedCount > 0
        ? structuredOpts.revealedCount
        : 0;
    if (sPlayers.length > 0 || sClubs.length > 0 || sDest || sYear || sRevealed > 0) {
      hasStructured = true;
    }
    if (hasStructured) {
      promptFields.push(
        sPlayers.map(normalizeVarPromptFieldForCache_),
        sRevealed,
        sClubs.map(normalizeVarPromptFieldForCache_),
        sDest,
        sYear
      );
    }
  }
  var canonicalPromptInput = JSON.stringify(promptFields);
  var promptHash = computeSha256Hex_(canonicalPromptInput).slice(0, 32);
  return 'var_ruling_v2_' + cleanGameId + '_' + puzzleKey + '_' + normGuess + '_' + promptHash;
}

/**
 * Atomically enforces per-visitor, anonymous-pool, global per-minute, and global
 * UTC-daily rate limits for VAR checks under LockService.getScriptLock().
 * Persists the daily counter in Script Properties alongside ScriptCache so
 * 6-hour CacheService TTL/eviction cannot reset the daily budget.
 * Fails closed ({ allowed: false, scope: 'error', retryAfterSec: 0 }) if
 * LockService or CacheService is unavailable, lock acquisition times out,
 * counters are corrupted, or any exception occurs.
 * Returns { allowed: boolean, scope?: string, retryAfterSec?: number }.
 */
function checkAndIncrementVarRateLimit(visitorId, sessionId, varClientToken) {
  var lock = null;
  var lockAcquired = false;
  try {
    if (
      typeof CacheService === 'undefined' ||
      !CacheService ||
      typeof CacheService.getScriptCache !== 'function'
    ) {
      return { allowed: false, scope: 'error', retryAfterSec: 0 };
    }
    if (
      typeof LockService === 'undefined' ||
      !LockService ||
      typeof LockService.getScriptLock !== 'function'
    ) {
      return { allowed: false, scope: 'error', retryAfterSec: 0 };
    }

    var cache = CacheService.getScriptCache();
    if (!cache || typeof cache.get !== 'function' || typeof cache.put !== 'function') {
      return { allowed: false, scope: 'error', retryAfterSec: 0 };
    }

    lock = LockService.getScriptLock();
    if (
      !lock ||
      typeof lock.tryLock !== 'function' ||
      !lock.tryLock(VAR_RATE_LIMIT_LOCK_TIMEOUT_MS)
    ) {
      return { allowed: false, scope: 'error', retryAfterSec: 0 };
    }
    lockAcquired = true;

    var nowMs = Date.now();
    var windowMs = VAR_RATE_LIMIT_WINDOW_SEC * 1000;
    var bucket = Math.floor(nowMs / windowMs);
    var retryAfterSec = Math.max(1, Math.ceil(((bucket + 1) * windowMs - nowMs) / 1000));
    var utcDay = new Date(nowMs).toISOString().slice(0, 10);
    var cleanVisitor =
      typeof visitorId === 'string'
        ? visitorId
            .trim()
            .replace(/[^a-zA-Z0-9_-]/g, '')
            .slice(0, 64)
        : '';
    var cleanSession =
      typeof sessionId === 'string'
        ? sessionId
            .trim()
            .replace(/[^a-zA-Z0-9_-]/g, '')
            .slice(0, 64)
        : '';
    var cleanToken =
      typeof varClientToken === 'string'
        ? varClientToken
            .trim()
            .replace(/[^a-zA-Z0-9_-]/g, '')
            .slice(0, 64)
        : '';
    var isAnonymous = !cleanVisitor && !cleanSession;
    var actorKey = cleanVisitor || cleanSession || (cleanToken ? 'anon_' + cleanToken : 'anon');

    var visitorCacheKey = 'var_rl_v_' + bucket + '_' + actorKey;
    var anonPoolCacheKey = 'var_rl_anon_pool_' + bucket;
    var globalCacheKey = 'var_rl_g_' + bucket;
    var dailyCacheKey = 'var_rl_d_' + utcDay;

    var visitorCount = parseNonNegativeIntStrict_(cache.get(visitorCacheKey));
    var anonPoolCount = isAnonymous ? parseNonNegativeIntStrict_(cache.get(anonPoolCacheKey)) : 0;
    var globalCount = parseNonNegativeIntStrict_(cache.get(globalCacheKey));
    var cacheDailyCount = parseNonNegativeIntStrict_(cache.get(dailyCacheKey));

    if (
      isNaN(visitorCount) ||
      isNaN(anonPoolCount) ||
      isNaN(globalCount) ||
      isNaN(cacheDailyCount)
    ) {
      return { allowed: false, scope: 'error', retryAfterSec: 0 };
    }

    var dailyCap = VAR_GLOBAL_MAX_PER_DAY;
    var propDailyCount = 0;
    var scriptProps = null;
    if (
      typeof PropertiesService !== 'undefined' &&
      PropertiesService &&
      typeof PropertiesService.getScriptProperties === 'function'
    ) {
      scriptProps = PropertiesService.getScriptProperties();
      if (scriptProps && typeof scriptProps.getProperty === 'function') {
        var configuredDailyCap = scriptProps.getProperty('VAR_GLOBAL_MAX_PER_DAY');
        if (
          configuredDailyCap !== null &&
          configuredDailyCap !== undefined &&
          String(configuredDailyCap).trim() !== ''
        ) {
          var parsedCap = parseNonNegativeIntStrict_(String(configuredDailyCap).trim());
          if (!isNaN(parsedCap) && parsedCap > 0) {
            dailyCap = parsedCap;
          }
        }
        var rawDailyProp = scriptProps.getProperty(VAR_DAILY_RL_PROP_KEY);
        if (rawDailyProp !== null && rawDailyProp !== undefined && rawDailyProp !== '') {
          var parsedDailyProp = JSON.parse(rawDailyProp);
          if (!parsedDailyProp || typeof parsedDailyProp !== 'object') {
            return { allowed: false, scope: 'error', retryAfterSec: 0 };
          }
          if (parsedDailyProp.day === utcDay) {
            var parsedPropCount = parseNonNegativeIntStrict_(parsedDailyProp.count);
            if (isNaN(parsedPropCount)) {
              return { allowed: false, scope: 'error', retryAfterSec: 0 };
            }
            propDailyCount = parsedPropCount;
          }
        }
      }
    }

    var dailyCount = Math.max(cacheDailyCount, propDailyCount);

    if (visitorCount >= VAR_VISITOR_MAX_PER_WINDOW) {
      return { allowed: false, scope: 'visitor', retryAfterSec: retryAfterSec };
    }
    if (isAnonymous && anonPoolCount >= VAR_ANON_POOL_MAX_PER_WINDOW) {
      return { allowed: false, scope: 'anon_pool', retryAfterSec: retryAfterSec };
    }
    if (globalCount >= VAR_GLOBAL_MAX_PER_WINDOW) {
      return { allowed: false, scope: 'global', retryAfterSec: retryAfterSec };
    }
    if (dailyCount >= dailyCap) {
      return { allowed: false, scope: 'daily', retryAfterSec: 0 };
    }

    var ttl = VAR_RATE_LIMIT_WINDOW_SEC + 5;
    var nextDailyCount = dailyCount + 1;
    cache.put(visitorCacheKey, String(visitorCount + 1), ttl);
    if (isAnonymous) {
      cache.put(anonPoolCacheKey, String(anonPoolCount + 1), ttl);
    }
    cache.put(globalCacheKey, String(globalCount + 1), ttl);
    cache.put(dailyCacheKey, String(nextDailyCount), VAR_DAILY_RL_TTL_SECONDS);

    if (scriptProps && typeof scriptProps.setProperty === 'function') {
      scriptProps.setProperty(
        VAR_DAILY_RL_PROP_KEY,
        JSON.stringify({
          day: utcDay,
          count: nextDailyCount,
        })
      );
    }

    return { allowed: true };
  } catch (rlErr) {
    console.warn('VAR rate limit failed closed:', rlErr);
    return { allowed: false, scope: 'error', retryAfterSec: 0 };
  } finally {
    if (lock && lockAcquired) {
      try {
        lock.releaseLock();
      } catch (releaseErr) {
        console.warn('VAR rate limit lock release failed:', releaseErr);
      }
    }
  }
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({ status: 'error', message: 'No payload provided' });
    }

    // Parse incoming payload
    var payload = JSON.parse(e.postData.contents);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return jsonResponse_({ status: 'error', message: 'Invalid payload' });
    }
    var type = payload.type || 'feedback';
    var url = (payload.url || '').toLowerCase();

    // ── 1. VAR Review Appeal Request ─────────────────────────────
    if (type === 'var_check') {
      return handleVarCheck(payload);
    }

    // ── 1b. Daily Puzzle Verification Cron Audit Report (Admin Auth Required) ──
    if (type === 'puzzle_audit') {
      if (!isValidAdminToken(payload.adminToken)) {
        return buildUnauthorizedResponse();
      }
      return handlePuzzleAudit(payload);
    }

    // ── 1c. Mark an Approved Puzzle Review Row as Applied (Admin Auth Required) ──
    if (type === 'mark_review_applied') {
      if (!isValidAdminToken(payload.adminToken)) {
        return buildUnauthorizedResponse();
      }
      return handleMarkReviewApplied(payload);
    }

    // ── 1d. Fetch Approved Puzzle Reviews via POST body (Admin Auth Required) ──
    if (type === 'get_approved_reviews') {
      if (!isValidAdminToken(payload.adminToken)) {
        return buildUnauthorizedResponse();
      }
      return handleGetApprovedReviews();
    }

    // ── 1e. Fetch Approved Puzzle Overrides via POST body (Admin Auth Required) ──
    if (type === 'get_approved_overrides') {
      if (!isValidAdminToken(payload.adminToken)) {
        return buildUnauthorizedResponse();
      }
      return handleGetApprovedOverrides();
    }

    // ── 1f. Mark an Approved Puzzle Override Row as Applied (Admin Auth Required) ──
    if (type === 'mark_override_applied') {
      if (!isValidAdminToken(payload.adminToken)) {
        return buildUnauthorizedResponse();
      }
      return handleMarkOverrideApplied(payload);
    }

    // ── 2. Guard for general feedback/events ─────────────────────
    // Only record events from the production domain, and never from template URLs
    if (
      url &&
      (url.indexOf('playmaker.best') === -1 ||
        url.indexOf('/templates/') !== -1 ||
        url.indexOf('_template.html') !== -1)
    ) {
      return jsonResponse_({ status: 'ignored', reason: 'Non-production or template URL' });
    }

    var doc = SpreadsheetApp.getActiveSpreadsheet();
    var sheetName = type === 'feedback' ? 'Feedback' : 'Events';
    var sheet = doc.getSheetByName(sheetName);
    var now = new Date();
    var timestamp = now.toISOString();

    if (type === 'feedback') {
      if (!sheet) {
        sheet = doc.insertSheet(sheetName);
      }
      var feedbackHeaders = ensureFeedbackHeaders(sheet);
      var feedbackRow = buildFeedbackRow(feedbackHeaders, payload, timestamp);
      sheet.appendRow(sanitizeRow(feedbackRow));
    } else {
      if (!sheet) {
        sheet = doc.insertSheet(sheetName);
      }
      var eventHeaders = ensureEventsHeaders(sheet);
      var eventTimestamp = resolveEventTimestamp(payload.timestamp, now);
      var eventRow = buildEventsRow(eventHeaders, payload, eventTimestamp);
      sheet.appendRow(sanitizeRow(eventRow));
    }

    return jsonResponse_({ status: 'success' });
  } catch (err) {
    return jsonResponse_({ status: 'error', message: err.toString() });
  }
}

/**
 * Redacts sensitive API keys and credential query parameters from log/error text.
 */
function redactSensitiveText(text, secrets) {
  if (text === null || text === undefined) return '';
  var sanitized = String(text);
  sanitized = sanitized.replace(/([?&](?:api_)?key=)[^&#\s"'<>]+/gi, '$1[REDACTED]');
  if (Array.isArray(secrets)) {
    for (var i = 0; i < secrets.length; i++) {
      var secret = secrets[i];
      if (typeof secret === 'string' && secret.length > 0) {
        sanitized = sanitized.split(secret).join('[REDACTED]');
        var encodedSecret = encodeURIComponent(secret);
        if (encodedSecret && encodedSecret !== secret) {
          sanitized = sanitized.split(encodedSecret).join('[REDACTED]');
        }
      }
    }
  }
  return sanitized;
}

/**
 * Strips HTML tags, angle brackets, and ASCII control characters from VAR text
 * while preserving legitimate accents, apostrophes, hyphens, and punctuation.
 */
function sanitizeVarText(value, maxLen) {
  if (value === null || value === undefined) return '';
  var str = String(value);
  // Strip script/style blocks and HTML tags
  str = str.replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '');
  str = str.replace(/<[^>]*>/g, '');
  // Strip any remaining angle brackets
  str = str.replace(/[<>]/g, '');
  // Replace whitespace control chars with spaces and drop remaining ASCII control chars
  // eslint-disable-next-line no-control-regex
  str = str.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001F\u007F]/g, '');
  str = str.replace(/\s{2,}/g, ' ').trim();
  if (typeof maxLen === 'number' && maxLen > 0 && str.length > maxLen) {
    str = str.substring(0, maxLen).trim();
  }
  return str;
}

/**
 * Truncates oversized log strings before writing to Google Sheets while preserving readability.
 */
function truncateLogText_(text, maxChars) {
  if (text === null || text === undefined) return '';
  var str = String(text);
  if (typeof maxChars !== 'number' || maxChars <= 0 || str.length <= maxChars) {
    return str;
  }
  var suffix = '...[TRUNCATED]';
  if (maxChars <= suffix.length) {
    return str.substring(0, maxChars);
  }
  return str.substring(0, maxChars - suffix.length) + suffix;
}

/**
 * Builds a lowercase header-name -> 0-based column index map from a sheet header row.
 */
function buildHeaderIndexMap_(headerRow) {
  var map = {};
  if (!Array.isArray(headerRow)) return map;
  for (var i = 0; i < headerRow.length; i++) {
    var key = (headerRow[i] || '').toString().trim().toLowerCase();
    if (key && !Object.prototype.hasOwnProperty.call(map, key)) {
      map[key] = i;
    }
  }
  return map;
}

/**
 * Parses a table_numbers value (array, JSON array string, or comma-separated string)
 * into a sorted, deduplicated array of positive integers.
 */
function parseTableNumbersList_(rawVal, fallbackTableNum) {
  var nums = [];
  var seen = {};
  var addNum = function (v) {
    var n = parseInt(v, 10);
    if (n > 0 && !seen[n]) {
      seen[n] = true;
      nums.push(n);
    }
  };
  if (Array.isArray(rawVal)) {
    for (var i = 0; i < rawVal.length; i++) {
      addNum(rawVal[i]);
    }
  } else if (typeof rawVal === 'string') {
    var trimmed = rawVal.trim();
    if (trimmed) {
      if (trimmed.charAt(0) === '[') {
        try {
          var parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            for (var j = 0; j < parsed.length; j++) {
              addNum(parsed[j]);
            }
          }
        } catch (e) {}
      } else {
        var parts = trimmed.split(',');
        for (var k = 0; k < parts.length; k++) {
          addNum(parts[k]);
        }
      }
    }
  } else if (typeof rawVal === 'number') {
    addNum(rawVal);
  }
  if (nums.length === 0 && fallbackTableNum) {
    addNum(fallbackTableNum);
  }
  nums.sort(function (a, b) {
    return a - b;
  });
  return nums;
}

/**
 * Resolves the canonical string puzzleId (falling back to string puzzleNum when puzzleId is absent/0).
 */
function normalizeOverridePuzzleId_(puzzleId, puzzleNum) {
  var pidStr = puzzleId !== undefined && puzzleId !== null ? String(puzzleId).trim() : '';
  if (pidStr && pidStr !== '0') {
    return pidStr;
  }
  var pnumStr = puzzleNum !== undefined && puzzleNum !== null ? String(puzzleNum).trim() : '';
  if (pnumStr && pnumStr !== '0') {
    return pnumStr;
  }
  return '';
}

/**
 * Builds a normalized target scope key for Puzzle Overrides deduplication
 * using step_number, sorted table_numbers, or table_number.
 */
function buildOverrideScopeKey_(stepNumber, tableNumbers, tableNumber) {
  var stepNum = parseInt(stepNumber, 10) || 0;
  if (stepNum > 0) {
    return 'step:' + stepNum;
  }
  var tables = parseTableNumbersList_(tableNumbers, tableNumber);
  if (tables.length > 0) {
    return 'tables:' + tables.join(',');
  }
  return '';
}

/**
 * Builds a normalized deduplication key for Puzzle Overrides rows:
 * gameId|puzzleId|guessLower|scopeKey.
 */
function buildOverrideDedupKey_(gameId, puzzleId, guess, scopeOrOpts) {
  var scopeKey = '';
  if (typeof scopeOrOpts === 'string') {
    scopeKey = scopeOrOpts.trim();
  } else if (scopeOrOpts && typeof scopeOrOpts === 'object') {
    scopeKey = buildOverrideScopeKey_(
      scopeOrOpts.step_number !== undefined ? scopeOrOpts.step_number : scopeOrOpts.stepNumber,
      scopeOrOpts.table_numbers !== undefined
        ? scopeOrOpts.table_numbers
        : scopeOrOpts.tableNumbers,
      scopeOrOpts.table_number !== undefined ? scopeOrOpts.table_number : scopeOrOpts.tableNumber
    );
  }
  return (
    String(gameId || '').trim() +
    '|' +
    String(puzzleId === undefined || puzzleId === null ? '' : puzzleId).trim() +
    '|' +
    String(guess || '')
      .trim()
      .toLowerCase() +
    '|' +
    scopeKey
  );
}

/**
 * Returns the game-specific VAR verification criteria block scoped to the active gameId.
 */
function getVarGameCriteria_(gameId, theme, guess) {
  var criteriaByGame = {
    top_transfers:
      "- For 'top_transfers':\n" +
      "   * Mode Check: Determine if the theme is a Club (e.g. 'Real Madrid', 'Arsenal', 'Wolverhampton Wanderers') or a Nationality (e.g. 'Ivory Coast', 'Brazil', 'France').\n" +
      '   * If Club Mode: The puzzle is strictly for RECORD SIGNINGS / INCOMING ARRIVALS to that club. The guessed player (' +
      guess +
      ") MUST have completed a senior professional transfer TO that club (the target club MUST be the buying club / 'to_club') with an official fee meeting or exceeding the cutoff fee. If the incoming fee is below the cutoff (e.g. €17.5M < €23.0M cutoff), or if it is an outgoing sale/departure FROM the club, set accepted=false. Outgoing sales/departures FROM the club (where the target club was the selling club / 'from_club') are STRICTLY INVALID and MUST be rejected with accepted=false. Return exact 'from_club', 'to_club', 'year', and 'fee_amount'.\n" +
      '   * If Nationality Mode: The guessed player (' +
      guess +
      ") MUST be an official international representative of that country in senior football AND must have had a senior club-to-club transfer with an official fee meeting or exceeding the cutoff fee. If the fee is below the cutoff, set accepted=false. Return the exact selling club ('from_club'), buying club ('to_club'), 'year', 'fee_amount', and 'nationality'. If the player is NOT of that nationality or their record transfer fee is below the cutoff, set accepted=false.",
    top_scorers:
      "- For 'top_scorers':\n" +
      '   * The guessed player (' +
      guess +
      ") MUST have scored goals in the EXACT competition and season specified in '" +
      theme +
      "'.\n" +
      "   * The 'goals' field MUST be strictly the goals scored ONLY in that competition and season (NEVER domestic league or all-competition totals). If their goals equal or exceed the 10th-place cutoff, set accepted=true, otherwise accepted=false.",
    player_chain:
      "- For 'player_chain':\n" +
      "   * The context specifies required clubs (e.g. 'Must have played for Club A & Club B & Club C'). The guessed player (" +
      guess +
      ') MUST have played senior professional matches for ALL listed clubs. If they missed even one club, set accepted=false.',
    passport_fc:
      "- For 'passport_fc':\n" +
      '   * The theme is the Anchor Club and the context specifies the nationality. The guessed player (' +
      guess +
      ') MUST have represented that nationality internationally AND played for the anchor club in their senior career. If both true, set accepted=true, else false.',
    transfer_destination:
      "- For 'transfer_destination':\n" +
      '   * The theme is the target footballer (' +
      theme +
      ') and the context specifies the active career transfer step (year and destination club TO which the player moved). The guessed club (' +
      guess +
      ') MUST be the exact previous club (FROM club) that the player transferred FROM immediately before joining that destination club in that step (including official senior transfers, free transfers, loans, or loan returns, and official club aliases/name variants).\n' +
      "   * Verify exact transfer direction (FROM guessed club -> TO destination club). If the player did not move FROM that club TO the specified destination club for that step, or if the direction is reversed, set accepted=false. Return exact 'from_club', 'to_club', and 'year'.",
    club_connect:
      "- For 'club_connect':\n" +
      '   * You MUST verify the guessed club (' +
      guess +
      ') against ALL 5 required puzzle players listed in the structured player list (NOT just the currently revealed hint players).\n' +
      '   * The guessed club (' +
      guess +
      ') MUST be a club (or official club alias/name variant) that EVERY SINGLE ONE of the 5 puzzle players signed for or played senior professional football for during their careers.\n' +
      "   * If even ONE of the 5 puzzle players did NOT sign for or play senior football for '" +
      guess +
      "', or if all 5 cannot be verified with 100% certainty, you MUST set accepted=false.\n" +
      "   * ANTI-SPOILER RULE: When setting accepted=false, NEVER name, quote, or hint at any unrevealed/hidden puzzle players in 'reason'. Simply state concisely that not all 5 puzzle players played for '" +
      guess +
      "'.\n" +
      "   * Return 'club' matching the guessed club. When accepted=true, you MUST also return 'verified_players' as a JSON array containing all 5 required puzzle player names.",
    anyone_but:
      "- For 'anyone_but':\n" +
      '   * The context specifies the 3 criteria tables and the excluded player. Guessed player (' +
      guess +
      ') must satisfy one or more table criteria AND must NOT be the excluded player.\n' +
      "   * If accepted, specify 'table_number' (integer 1, 2, or 3) and 'table_numbers' (array of integers, e.g. [1] or [1, 2]) indicating which table(s) the player qualifies for, and mention the matching table number in the reason.",
    this_and_that:
      "- For 'this_and_that':\n" +
      '   * The theme and context specify two intersection criteria statements (Statement A and Statement B). The guessed player (' +
      guess +
      ') MUST genuinely satisfy BOTH Statement A AND Statement B based on official senior professional career records (clubs, nationalities, leagues, trophies, managers, or teammates).\n' +
      '   * If the player satisfies only one of the two statements, or neither statement, or if their career record cannot be verified with 100% certainty, you MUST set accepted=false.\n' +
      "   * When accepted=true, you MUST return non-empty factual strings in both 'statement_a_evidence' and 'statement_b_evidence' (at least 8 characters each) proving Statement A and Statement B separately.",
  };

  if (Object.prototype.hasOwnProperty.call(criteriaByGame, gameId)) {
    return criteriaByGame[gameId];
  }
  return (
    "- For '" +
    gameId +
    "':\n" +
    "   * Verify strictly against official senior professional football records that '" +
    guess +
    "' satisfies the theme ('" +
    theme +
    "') and extra context. If it cannot be verified with 100% certainty, set accepted=false."
  );
}

/**
 * Builds the VAR referee prompt scoped strictly to the active gameId while preserving
 * shared anti-hallucination rules and the exact JSON output schema.
 */
function buildVarPrompt(gameId, theme, guess, context, structuredOpts) {
  var structuredLines = '';
  if (structuredOpts && typeof structuredOpts === 'object') {
    if (Array.isArray(structuredOpts.players) && structuredOpts.players.length > 0) {
      structuredLines +=
        '- All Required Puzzle Players (' +
        structuredOpts.players.length +
        '): ' +
        structuredOpts.players.join(', ') +
        '\n';
      if (
        typeof structuredOpts.revealedCount === 'number' &&
        structuredOpts.revealedCount > 0 &&
        structuredOpts.revealedCount < structuredOpts.players.length
      ) {
        structuredLines +=
          '- Currently Revealed Hint Players (' +
          structuredOpts.revealedCount +
          '): ' +
          structuredOpts.players.slice(0, structuredOpts.revealedCount).join(', ') +
          ' (DO NOT mention any other unrevealed players in a rejection reason)\n';
      }
    }
    if (Array.isArray(structuredOpts.clubs) && structuredOpts.clubs.length > 0) {
      structuredLines +=
        '- Required Clubs (' +
        structuredOpts.clubs.length +
        '): ' +
        structuredOpts.clubs.join(' | ') +
        '\n';
    }
    if (structuredOpts.destination_club) {
      structuredLines +=
        '- Required Destination Club (TO club): ' + structuredOpts.destination_club + '\n';
    }
    if (structuredOpts.transfer_year) {
      structuredLines += '- Transfer Year: ' + structuredOpts.transfer_year + '\n';
    }
  }
  return (
    'You are the official Video Assistant Referee (VAR) for FootyArcade / Playmaker football trivia.\n' +
    "A player guessed '" +
    guess +
    "' and it was flagged incorrect. The player appealed for an official VAR Review.\n\n" +
    'APPEAL DETAILS:\n' +
    '- Game Type: ' +
    gameId +
    '\n' +
    '- Puzzle Theme / Target: ' +
    theme +
    '\n' +
    '- Guessed Player / Answer: ' +
    guess +
    '\n' +
    '- Extra Context / Cutoff: ' +
    context +
    '\n' +
    structuredLines +
    '\n' +
    'STRICT FACT-CHECKING RULES (You must be strict, impartial, and skeptical):\n' +
    '1. DEFAULT TO REJECT (accepted=false): Most appeals are invalid guesses. Overturn the pitch ruling (accepted=true) ONLY if you can verify with 100% historical accuracy against official football databases (Transfermarkt, FIFA, UEFA) that the guess meets all requirements.\n' +
    "2. ZERO HALLUCINATION POLICY & PLAYER DISAMBIGUATION: NEVER invent fake transfers, imaginary clubs, unverified transfer fees, or fictitious player records. Verify recent and historical transfers up through 2026. Search specifically for the exact first name and last name of '" +
    guess +
    "' to avoid confusing with different players sharing the same surname (e.g. Yan Diomande to Real Madrid in 2026 is distinct from Mohamed Diomande or Ousmane Diomande). If the player never played for the club, is not of that nationality, or the transfer fee is below the cutoff, you MUST set accepted=false.\n" +
    '3. STRICT NUMERIC THRESHOLD ENFORCEMENT (Compare fees/goals mathematically):\n' +
    "   * For 'top_transfers': You MUST compare the official transfer fee mathematically against the cutoff fee provided in Extra Context. If the transfer fee is even €1 below the cutoff fee (for example, a fee of €17.5M when the cutoff is €23.0M), the transfer is NOT a top record signing and you MUST set accepted=false with a reason stating the fee is below the cutoff.\n" +
    "   * For 'top_scorers': You MUST compare the goals scored in that competition mathematically against the cutoff goals. If goals < cutoff, you MUST set accepted=false.\n\n" +
    'GAME SPECIFIC VERIFICATION CRITERIA:\n' +
    getVarGameCriteria_(gameId, theme, guess) +
    '\n\n' +
    'OUTPUT SCHEMA:\n' +
    'Return ONLY a valid JSON object matching this schema:\n' +
    '{\n' +
    '  "accepted": true,\n' +
    '  "reason": "1 concise factual sentence explaining the referee ruling and exact historical record",\n' +
    '  "stat": "Short stat label (e.g. \'€35.0M Transfer\' or \'8 Goals\')",\n' +
    '  "fee_amount": 35000000,\n' +
    '  "year": "2021",\n' +
    '  "from_club": "Selling Club Name",\n' +
    '  "to_club": "Buying Club Name",\n' +
    '  "goals": 0,\n' +
    '  "club": "Club Name",\n' +
    '  "appearances": "10",\n' +
    '  "nationality": "Country Name",\n' +
    '  "table_number": 1,\n' +
    '  "table_numbers": [1],\n' +
    '  "verified_players": [],\n' +
    '  "statement_a_evidence": "",\n' +
    '  "statement_b_evidence": ""\n' +
    '}'
  );
}

/**
 * Extracts and parses the HTTP Retry-After header (delta-seconds or HTTP-date) in seconds.
 * Returns null if absent or unparseable.
 */
function parseRetryAfterSeconds_(res) {
  if (!res) return null;
  var headers = null;
  try {
    if (typeof res.getHeaders === 'function') {
      headers = res.getHeaders();
    } else if (typeof res.getAllHeaders === 'function') {
      headers = res.getAllHeaders();
    }
  } catch (e) {
    return null;
  }
  if (!headers || typeof headers !== 'object') return null;

  var rawVal = null;
  var keys = Object.keys(headers);
  for (var i = 0; i < keys.length; i++) {
    if (String(keys[i]).toLowerCase() === 'retry-after') {
      rawVal = headers[keys[i]];
      break;
    }
  }
  if (Array.isArray(rawVal)) {
    rawVal = rawVal.length > 0 ? rawVal[0] : null;
  }
  if (rawVal === null || rawVal === undefined) return null;

  var strVal = String(rawVal).trim();
  if (!strVal) return null;

  if (/^\d+(?:\.\d+)?$/.test(strVal)) {
    var sec = parseFloat(strVal);
    return isFinite(sec) && sec >= 0 ? sec : null;
  }

  var parsedDateMs = Date.parse(strVal);
  if (!isNaN(parsedDateMs)) {
    var deltaSec = (parsedDateMs - Date.now()) / 1000;
    return deltaSec > 0 ? deltaSec : 0;
  }
  return null;
}

/**
 * Computes a bounded jittered backoff delay in milliseconds for HTTP 429/503 responses.
 */
function computeVarRetryDelayMs_(retryAfterSec) {
  var baseMs = VAR_RETRY_BASE_DELAY_MS;
  if (typeof retryAfterSec === 'number' && isFinite(retryAfterSec) && retryAfterSec >= 0) {
    baseMs = Math.min(Math.round(retryAfterSec * 1000), VAR_RETRY_MAX_DELAY_MS);
  }
  var jitterMs = Math.floor(Math.random() * (VAR_RETRY_JITTER_MS + 1));
  return Math.min(baseMs + jitterMs, VAR_RETRY_MAX_DELAY_MS);
}

/**
 * Evaluates a single Gemini HTTPResponse object and extracts a parsed VAR verdict if valid,
 * along with the HTTP status code and parsed Retry-After seconds.
 */
function evaluateGeminiVarResponse_(step, res) {
  var code = res.getResponseCode();
  var text = res.getContentText();
  var retryAfterSec = parseRetryAfterSeconds_(res);
  if (code === 200) {
    var resJson;
    try {
      resJson = JSON.parse(text);
    } catch (parseErr) {
      return {
        ok: false,
        statusCode: code,
        retryAfterSec: retryAfterSec,
        rawResponse: text,
        error:
          'Gemini ' +
          step.model +
          ' (search=true) 200 invalid JSON envelope: ' +
          parseErr.toString(),
      };
    }
    var candidate = resJson && resJson.candidates && resJson.candidates[0];
    var partText = '';
    if (candidate && candidate.content && candidate.content.parts) {
      for (var p = 0; p < candidate.content.parts.length; p++) {
        if (candidate.content.parts[p].text) {
          partText += candidate.content.parts[p].text;
        }
      }
    }
    var parsed = parseVarJsonResponse(partText);
    if (parsed && typeof parsed.accepted === 'boolean') {
      return {
        ok: true,
        statusCode: code,
        retryAfterSec: retryAfterSec,
        parsed: parsed,
        modelUsed: step.model + ' (Search Grounded)',
        rawResponse: text,
        error: '',
      };
    }
    return {
      ok: false,
      statusCode: code,
      retryAfterSec: retryAfterSec,
      rawResponse: text,
      error:
        'Gemini ' + step.model + ' (search=true) 200 invalid JSON: ' + partText.substring(0, 150),
    };
  }
  return {
    ok: false,
    statusCode: code,
    retryAfterSec: retryAfterSec,
    rawResponse: text,
    error: 'Gemini ' + step.model + ' (search=true) HTTP ' + code + ': ' + text.substring(0, 150),
  };
}

/**
 * Executes a sequential waterfall of distinct search-grounded Gemini models using UrlFetchApp.fetch.
 * Applies a bounded jittered Utilities.sleep backoff on HTTP 429/503 when budget under VAR_DEADLINE_MS allows,
 * and falls back immediately on HTTP 404, 500, invalid JSON, or request exceptions.
 */
function runVarModelTierBatch_(tierSteps, prompt, geminiApiKey, deadlineStartMs) {
  var startMs = typeof deadlineStartMs === 'number' ? deadlineStartMs : Date.now();
  var batchErrors = [];
  var lastRawResponse = '';

  for (var i = 0; i < tierSteps.length; i++) {
    if (i > 0 && Date.now() - startMs >= VAR_DEADLINE_MS) {
      batchErrors.push(
        'VAR evaluation reached ' +
          Math.round(VAR_DEADLINE_MS / 1000) +
          's deadline limit before attempt ' +
          (i + 1) +
          '.'
      );
      break;
    }

    var step = tierSteps[i];
    var geminiUrl =
      'https://generativelanguage.googleapis.com/v1beta/models/' + step.model + ':generateContent';
    var geminiBody = {
      contents: [
        {
          role: 'user',
          parts: [
            {
              text:
                'SYSTEM: You are a strict, skeptical official football referee VAR fact-checker. Return ONLY valid JSON matching the requested schema.\n\n' +
                prompt,
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.0,
      },
      tools: [{ googleSearch: {} }],
    };

    var evaluated = null;
    try {
      var res = UrlFetchApp.fetch(geminiUrl, {
        method: 'post',
        contentType: 'application/json',
        headers: {
          'x-goog-api-key': geminiApiKey,
        },
        payload: JSON.stringify(geminiBody),
        muteHttpExceptions: true,
      });
      evaluated = evaluateGeminiVarResponse_(step, res);
      if (evaluated.rawResponse) {
        lastRawResponse = evaluated.rawResponse;
      }
      if (evaluated.ok) {
        return {
          success: true,
          parsed: evaluated.parsed,
          modelUsed: evaluated.modelUsed,
          rawResponse: evaluated.rawResponse,
          errorDetails: batchErrors.join(' | '),
          attemptIndex: i + 1,
        };
      }
      if (evaluated.error) {
        batchErrors.push(evaluated.error);
      }
    } catch (fetchErr) {
      batchErrors.push(step.provider + '/' + step.model + ' Exception: ' + fetchErr.toString());
    }

    // Bounded jittered backoff before fallback on HTTP 429 or HTTP 503 if deadline budget permits
    var hasNextStep = i < tierSteps.length - 1;
    if (
      hasNextStep &&
      evaluated &&
      (evaluated.statusCode === 429 || evaluated.statusCode === 503)
    ) {
      var delayMs = computeVarRetryDelayMs_(evaluated.retryAfterSec);
      var remainingMs = VAR_DEADLINE_MS - (Date.now() - startMs);
      if (
        delayMs > 0 &&
        remainingMs > delayMs + VAR_MIN_REMAINING_FOR_NEXT_ATTEMPT_MS &&
        typeof Utilities !== 'undefined' &&
        Utilities &&
        typeof Utilities.sleep === 'function'
      ) {
        Utilities.sleep(delayMs);
      }
    }
  }

  return {
    success: false,
    rawResponse: lastRawResponse,
    errorDetails: batchErrors.join(' | '),
    attemptIndex: 0,
  };
}

/**
 * Handles real-time VAR checks using a sequential waterfall of distinct search-grounded Gemini models.
 */
function handleVarCheck(payload) {
  var requestStartMs = Date.now();
  var validationError = validateVarPayload(payload);
  if (validationError) {
    return jsonResponse_({
      status: 'error',
      accepted: false,
      isError: true,
      message: validationError,
      reason: validationError,
    });
  }

  var visitorId = sanitizeVarText(payload.visitorId || '', 128);
  var sessionId = sanitizeVarText(payload.sessionId || '', 128);
  var varClientToken = sanitizeVarText(payload.varClientToken || '', 128);
  var gameId = sanitizeVarText(payload.gameId || '', 64);
  var puzzleNum = payload.puzzleNum || 0;
  var puzzleId =
    payload.puzzleId !== undefined
      ? payload.puzzleId
      : payload.contentPuzzleId !== undefined
        ? payload.contentPuzzleId
        : puzzleNum;
  var theme = sanitizeVarText(payload.theme || '', 200);
  var guess = sanitizeVarText(payload.guess || '', 150);
  var context = sanitizeVarText(payload.context || '', VAR_MAX_CONTEXT_LENGTH);
  var url = sanitizeVarText(payload.url || '', 500);
  var payloadPlayers = sanitizeVarStringArray_(payload.players, 10, 120);
  var payloadRevealedCount =
    parseInt(
      payload.revealedCount !== undefined ? payload.revealedCount : payload.revealed_count,
      10
    ) || 0;
  var payloadClubs = sanitizeVarStringArray_(payload.clubs, 10, 120);
  var payloadDestinationClub = sanitizeVarText(
    payload.destination_club || payload.destinationClub || '',
    120
  );
  var payloadTransferYear = sanitizeVarText(
    payload.transfer_year !== undefined && payload.transfer_year !== null
      ? String(payload.transfer_year)
      : payload.transferYear !== undefined && payload.transferYear !== null
        ? String(payload.transferYear)
        : '',
    32
  );
  var structuredOpts = {
    players: payloadPlayers,
    revealedCount: payloadRevealedCount,
    clubs: payloadClubs,
    destination_club: payloadDestinationClub,
    transfer_year: payloadTransferYear,
  };

  // Deduplicate repeated identical (gameId, puzzleId, guess, theme, context, structuredOpts) appeals from
  // CacheService before charging rate-limit budget or upstream Gemini API calls.
  var rulingCacheKey = buildVarRulingCacheKey_(
    gameId,
    puzzleId,
    guess,
    theme,
    context,
    structuredOpts
  );
  if (rulingCacheKey) {
    var cachedRuling = safeCacheGetJson_(rulingCacheKey);
    if (
      cachedRuling &&
      typeof cachedRuling === 'object' &&
      typeof cachedRuling.accepted === 'boolean' &&
      cachedRuling.isError !== true
    ) {
      return jsonResponse_({
        status: 'success',
        accepted: cachedRuling.accepted === true,
        reason: sanitizeVarText(cachedRuling.reason || '', 400),
        stat: sanitizeVarText(cachedRuling.stat || '', 120),
        fee_amount: Number(cachedRuling.fee_amount) || 0,
        year: sanitizeVarText(cachedRuling.year || '', 32),
        from_club: sanitizeVarText(cachedRuling.from_club || '', 120),
        to_club: sanitizeVarText(cachedRuling.to_club || '', 120),
        goals: parseInt(cachedRuling.goals, 10) || 0,
        club: sanitizeVarText(cachedRuling.club || '', 120),
        appearances: sanitizeVarText(cachedRuling.appearances || '', 32),
        nationality: sanitizeVarText(cachedRuling.nationality || '', 80),
        table_number: parseInt(cachedRuling.table_number, 10) || 0,
        table_numbers: Array.isArray(cachedRuling.table_numbers) ? cachedRuling.table_numbers : [],
        statement_a_evidence: sanitizeVarText(cachedRuling.statement_a_evidence || '', 240),
        statement_b_evidence: sanitizeVarText(cachedRuling.statement_b_evidence || '', 240),
        isError: false,
      });
    }
  }

  var rateLimitResult = checkAndIncrementVarRateLimit(visitorId, sessionId, varClientToken);
  if (!rateLimitResult.allowed) {
    var rateLimitReason =
      'Too many VAR appeals in a short period. Please wait a minute and try again.';
    if (rateLimitResult.scope === 'daily') {
      rateLimitReason = 'Daily VAR review limit reached. Please try again tomorrow.';
    } else if (rateLimitResult.scope === 'error') {
      rateLimitReason = 'VAR review service is temporarily unavailable. Please try again shortly.';
    }
    return jsonResponse_({
      status: 'error',
      accepted: false,
      isError: true,
      rateLimited: true,
      rateLimitScope: rateLimitResult.scope || 'global',
      retryAfterSec:
        typeof rateLimitResult.retryAfterSec === 'number' ? rateLimitResult.retryAfterSec : 0,
      message: 'Rate limit exceeded. Please wait before submitting another VAR appeal.',
      reason: rateLimitReason,
    });
  }

  var timestamp = new Date().toISOString();
  var scriptProps = PropertiesService.getScriptProperties();
  var geminiApiKey = (scriptProps.getProperty('GEMINI_API_KEY') || '').trim();

  var varResult = {
    accepted: false,
    reason: 'VAR check could not be completed.',
    stat: '',
    fee_amount: 0,
    year: '',
    from_club: '',
    to_club: '',
    goals: 0,
    club: '',
    appearances: '',
    nationality: '',
    table_number: 0,
    table_numbers: [],
    statement_a_evidence: '',
    statement_b_evidence: '',
    isError: false,
  };

  var modelUsed = '';
  var rawResponse = '';
  var rawParsedReason = '';
  var errorDetails = '';
  var prompt = '';
  var tierUsed = 0;
  var llmStartMs = Date.now();
  var llmElapsedMs;

  if (!geminiApiKey) {
    varResult.reason =
      'VAR review service error: GEMINI_API_KEY is not configured in Script Properties.';
    varResult.isError = true;
    errorDetails = 'Missing GEMINI_API_KEY in Script Properties';
  } else {
    try {
      prompt = buildVarPrompt(gameId, theme, guess, context, structuredOpts);

      // Sequential search-grounded Gemini waterfall across distinct models (ungrounded models disallowed)
      var waterfallSteps = [
        { provider: 'gemini', model: 'gemini-4-hydrogen', useSearch: true },
        { provider: 'gemini', model: 'gemini-helium', useSearch: true },
        { provider: 'gemini', model: 'gemini-3.8-flash', useSearch: true },
        { provider: 'gemini', model: 'gemini-3.6-flash', useSearch: true },
        { provider: 'gemini', model: 'gemini-3.5-flash-lite', useSearch: true },
        { provider: 'gemini', model: 'gemini-3.1-flash-lite', useSearch: true },
        { provider: 'gemini', model: 'gemini-3-flash-preview', useSearch: true },
        { provider: 'gemini', model: 'gemini-2.5-flash-lite', useSearch: true },
      ];
      var extraFallbackModel = (scriptProps.getProperty('VAR_FALLBACK_MODEL') || '').trim();
      if (extraFallbackModel && /^[a-zA-Z0-9._-]+$/.test(extraFallbackModel)) {
        var extraLower = extraFallbackModel.toLowerCase();
        var isDuplicateFallback = false;
        for (var wfIdx = 0; wfIdx < waterfallSteps.length; wfIdx++) {
          if (waterfallSteps[wfIdx].model.toLowerCase() === extraLower) {
            isDuplicateFallback = true;
            break;
          }
        }
        if (!isDuplicateFallback) {
          waterfallSteps.push({
            provider: 'gemini',
            model: extraFallbackModel,
            useSearch: true,
          });
        }
      }

      var success = false;
      var tierOutcome = runVarModelTierBatch_(waterfallSteps, prompt, geminiApiKey, llmStartMs);
      if (tierOutcome.rawResponse) {
        rawResponse = tierOutcome.rawResponse;
      }
      if (tierOutcome.errorDetails) {
        errorDetails = (errorDetails ? errorDetails + ' | ' : '') + tierOutcome.errorDetails;
      }

      if (tierOutcome.success && tierOutcome.parsed) {
        var parsed = tierOutcome.parsed;
        tierUsed = tierOutcome.attemptIndex || 1;
        modelUsed = tierOutcome.modelUsed;
        varResult.accepted = parsed.accepted === true;
        rawParsedReason = sanitizeVarText(parsed.reason || '', 400);
        varResult.reason = sanitizeVarText(
          parsed.reason ||
            (varResult.accepted
              ? 'Appeal accepted after VAR review!'
              : 'The VAR challenge was rejected and the on-pitch ruling stands.'),
          400
        );
        varResult.stat = sanitizeVarText(parsed.stat || '', 120);
        varResult.fee_amount = parseNumericFee(parsed.fee_amount, '');
        varResult.year = sanitizeVarText(parsed.year ? parsed.year.toString() : '', 32);
        varResult.from_club = sanitizeVarText(parsed.from_club || '', 120);
        varResult.to_club = sanitizeVarText(parsed.to_club || '', 120);
        varResult.goals = parseInt(parsed.goals, 10) || 0;
        varResult.club = sanitizeVarText(parsed.club || '', 120);
        varResult.appearances = sanitizeVarText(
          parsed.appearances ? parsed.appearances.toString() : '',
          32
        );
        varResult.nationality = sanitizeVarText(parsed.nationality || '', 80);
        varResult.table_number =
          parseInt(
            parsed.table_number || (parsed.table_numbers && parsed.table_numbers[0]) || 0,
            10
          ) || 0;
        varResult.table_numbers = Array.isArray(parsed.table_numbers)
          ? parsed.table_numbers
              .map(function (n) {
                return parseInt(n, 10) || 0;
              })
              .filter(function (n) {
                return n > 0;
              })
          : varResult.table_number
            ? [varResult.table_number]
            : [];
        varResult.step_number = parseInt(parsed.step_number, 10) || 0;
        varResult.player_id =
          parsed.player_id !== undefined && parsed.player_id !== null
            ? sanitizeVarText(String(parsed.player_id), 64)
            : '';
        varResult.statement_a_evidence = sanitizeVarText(parsed.statement_a_evidence || '', 240);
        varResult.statement_b_evidence = sanitizeVarText(parsed.statement_b_evidence || '', 240);
        success = true;
      }

      if (!success) {
        varResult.reason =
          'VAR review service is temporarily unavailable. Please try again shortly.';
        varResult.isError = true;
      } else if (varResult.accepted && !varResult.isError) {
        // Deterministic Programmatic Threshold & Anti-Hallucination Guards (Fail-Closed)
        if (gameId === 'top_transfers') {
          var cutoffFee = parseCutoffFeeFromContext(context);
          var actualFee = parseNumericFee(
            varResult.fee_amount,
            (varResult.stat || '') + ' ' + (varResult.reason || '')
          );
          if (actualFee > 0 && !varResult.fee_amount) {
            varResult.fee_amount = actualFee;
          }
          var isNationalityMode = /nationality\s*mode|represented\s+.+?\s+internationally/i.test(
            context || ''
          );
          var isClubMode =
            !isNationalityMode &&
            /club\s*mode|incoming\s+transfers?\s+to|record\s+signings|buying\s+club|signed\s+by/i.test(
              context || ''
            );

          if (cutoffFee <= 0) {
            varResult.accepted = false;
            varResult.reason = 'Unable to verify transfer cutoff threshold from puzzle context.';
          } else if (actualFee <= 0) {
            varResult.accepted = false;
            varResult.reason = 'Unable to verify an official transfer fee for ' + guess + '.';
          } else if (actualFee < cutoffFee) {
            varResult.accepted = false;
            var feeM = (actualFee / 1000000).toFixed(1);
            var cutoffM = (cutoffFee / 1000000).toFixed(1);
            varResult.reason =
              'Transfer fee of €' +
              feeM +
              'M for ' +
              guess +
              ' is below the 10th-place cutoff fee of €' +
              cutoffM +
              'M.';
          } else if (
            isClubMode &&
            (!varResult.to_club || !clubMatchesTheme_(varResult.to_club, theme))
          ) {
            varResult.accepted = false;
            varResult.reason =
              'Transfer destination club does not match ' +
              theme +
              ' (club mode requires an incoming signing).';
          } else if (
            isNationalityMode &&
            (!varResult.nationality || !nationalityMatches_(varResult.nationality, theme))
          ) {
            varResult.accepted = false;
            varResult.reason =
              'VAR could not verify that ' + guess + ' represents ' + theme + ' internationally.';
          } else if (
            !isNationalityMode &&
            varResult.from_club &&
            theme &&
            clubMatchesTheme_(varResult.from_club, theme)
          ) {
            varResult.accepted = false;
            varResult.reason = 'Outgoing transfers from ' + theme + ' are not valid in club mode.';
          }
        } else if (gameId === 'top_scorers') {
          var cutoffGoals = parseCutoffGoalsFromContext(context);
          var actualGoals = parseInt(varResult.goals, 10) || 0;
          if (!actualGoals && (varResult.stat || varResult.reason)) {
            var gMatch = ((varResult.stat || '') + ' ' + (varResult.reason || '')).match(
              /(\d+)\s*goals?/i
            );
            if (gMatch) actualGoals = parseInt(gMatch[1], 10);
          }
          if (actualGoals > 0 && !varResult.goals) {
            varResult.goals = actualGoals;
          }
          var isUclSingleSeason =
            /champions\s*league|\bucl\b/i.test((theme || '') + ' ' + (context || '')) &&
            !/all[\s-]*time|career|history/i.test((theme || '') + ' ' + (context || ''));

          if (cutoffGoals <= 0) {
            varResult.accepted = false;
            varResult.reason = 'Unable to verify goalscorer cutoff threshold from puzzle context.';
          } else if (actualGoals <= 0) {
            varResult.accepted = false;
            varResult.reason = 'Unable to verify a valid goal tally for ' + guess + '.';
          } else if (isUclSingleSeason && actualGoals > 17) {
            varResult.accepted = false;
            varResult.reason =
              actualGoals + ' goals exceeds the single-season Champions League record (17 goals).';
          } else if (actualGoals < cutoffGoals) {
            varResult.accepted = false;
            varResult.reason =
              guess +
              ' scored ' +
              actualGoals +
              ' goals, which is below the 10th-place cutoff of ' +
              cutoffGoals +
              ' goals.';
          }
        } else if (gameId === 'anyone_but') {
          var excludedName = String(theme || '')
            .replace(/^excluded(?:\s*player|\s*star)?\s*:\s*/i, '')
            .trim();
          if (!excludedName && context) {
            var exMatch = context.match(/excluded\s*(?:star|player)\s*:\s*([^.|\n]+)/i);
            if (exMatch) excludedName = exMatch[1].trim();
          }
          var validTables = parseTableNumbersList_(
            varResult.table_numbers,
            varResult.table_number
          ).filter(function (n) {
            return n >= 1 && n <= 3;
          });
          varResult.table_numbers = validTables;
          varResult.table_number = validTables.length > 0 ? validTables[0] : 0;

          if (excludedName && normalizeVarText_(guess) === normalizeVarText_(excludedName)) {
            varResult.accepted = false;
            varResult.reason =
              guess + ' is the excluded player for this puzzle and cannot be accepted.';
          } else if (validTables.length === 0) {
            varResult.accepted = false;
            varResult.reason =
              'VAR could not verify a valid qualifying table (1-3) for ' + guess + '.';
          }
        } else if (gameId === 'passport_fc') {
          var requiredClub = String(theme || '')
            .replace(/^anchor\s*club\s*:\s*/i, '')
            .trim();
          var requiredNat = '';
          if (context) {
            var stepNatMatch = context.match(/step\s*\d+\s*\(([^)]+)\)/i);
            if (stepNatMatch) {
              requiredNat = stepNatMatch[1].trim();
            } else {
              var repMatch = context.match(/represented\s+(.+?)\s+and\s+([^.]+)/i);
              if (repMatch) {
                if (!requiredClub) requiredClub = repMatch[1].trim();
                requiredNat = repMatch[2].trim();
              }
            }
          }
          var returnedClub = varResult.club || varResult.to_club || varResult.from_club || '';
          var returnedNat = varResult.nationality || '';
          if (
            !requiredClub ||
            !requiredNat ||
            !returnedClub ||
            !returnedNat ||
            !clubMatchesTheme_(returnedClub, requiredClub) ||
            !nationalityMatches_(returnedNat, requiredNat)
          ) {
            varResult.accepted = false;
            varResult.reason =
              'VAR could not verify both the required club and nationality for ' + guess + '.';
          }
        } else if (gameId === 'player_chain') {
          var requiredClubs =
            payloadClubs.length > 0 ? payloadClubs : parsePlayerChainClubsFromContext_(context);
          var chainEvidence = [
            varResult.club || '',
            varResult.from_club || '',
            varResult.to_club || '',
            varResult.stat || '',
            rawParsedReason || '',
          ].join(' ');
          var allClubsMatched = requiredClubs.length > 0;
          for (var ci = 0; ci < requiredClubs.length; ci++) {
            if (!evidenceMentionsClub_(chainEvidence, requiredClubs[ci])) {
              allClubsMatched = false;
              break;
            }
          }
          if (!allClubsMatched) {
            varResult.accepted = false;
            varResult.reason =
              'VAR could not verify all required club appearances for ' + guess + '.';
          }
        } else if (gameId === 'club_connect') {
          var requiredPlayers =
            payloadPlayers.length > 0
              ? payloadPlayers
              : parseClubConnectPlayersFromContext_(context);
          var clubVerifiedPlayers =
            tierOutcome && tierOutcome.parsed && Array.isArray(tierOutcome.parsed.verified_players)
              ? sanitizeVarStringArray_(tierOutcome.parsed.verified_players, 10, 120)
              : null;
          var allFiveVerified =
            clubVerifiedPlayers !== null &&
            clubVerifiedPlayers.length >= 5 &&
            requiredPlayers.length >= 5;
          if (allFiveVerified) {
            var normVerifiedSet = {};
            for (var vi = 0; vi < clubVerifiedPlayers.length; vi++) {
              var nv = normalizeVarText_(clubVerifiedPlayers[vi]);
              if (nv) normVerifiedSet[nv] = true;
            }
            for (var pi = 0; pi < requiredPlayers.length; pi++) {
              var np = normalizeVarText_(requiredPlayers[pi]);
              if (!np || !normVerifiedSet[np]) {
                allFiveVerified = false;
                break;
              }
            }
          }
          if (requiredPlayers.length < 5) {
            varResult.accepted = false;
            varResult.reason = 'VAR requires all 5 puzzle players to verify a Club Connect appeal.';
          } else if (!varResult.club || !clubMatchesTheme_(varResult.club, guess)) {
            varResult.accepted = false;
            varResult.reason =
              'VAR could not verify that ' + guess + ' matches all 5 puzzle players.';
          } else if (!allFiveVerified) {
            varResult.accepted = false;
            varResult.reason = 'Not all 5 puzzle players could be verified for ' + guess + '.';
          }
        } else if (gameId === 'transfer_destination') {
          var requiredDestClub =
            payloadDestinationClub || parseTransferDestinationClubFromContext_(context);
          var fromMatchesGuess =
            Boolean(varResult.from_club) && clubMatchesTheme_(varResult.from_club, guess);
          var toMatchesDest =
            Boolean(requiredDestClub) &&
            Boolean(varResult.to_club) &&
            clubMatchesTheme_(varResult.to_club, requiredDestClub);
          if (!requiredDestClub || !fromMatchesGuess || !toMatchesDest) {
            varResult.accepted = false;
            varResult.reason =
              'VAR could not verify the transfer from ' +
              guess +
              ' to ' +
              (requiredDestClub || 'the destination club') +
              '.';
          }
        } else if (gameId === 'this_and_that') {
          var stmtAEv = String(varResult.statement_a_evidence || '').trim();
          var stmtBEv = String(varResult.statement_b_evidence || '').trim();
          if (
            !rawParsedReason ||
            rawParsedReason.length < 12 ||
            stmtAEv.length < 8 ||
            stmtBEv.length < 8
          ) {
            varResult.accepted = false;
            varResult.reason = 'VAR could not verify factual career evidence for both statements.';
          }
        }
      }
      if (
        success &&
        gameId === 'club_connect' &&
        !varResult.accepted &&
        !varResult.isError &&
        payloadPlayers.length > 0 &&
        payloadRevealedCount > 0 &&
        payloadRevealedCount < payloadPlayers.length
      ) {
        var normReason = normalizeVarText_(varResult.reason || '');
        var paddedNormReason = ' ' + normReason + ' ';
        var hiddenPlayers = payloadPlayers.slice(payloadRevealedCount);
        var ignoredSpoilerParticles = {
          de: true,
          da: true,
          di: true,
          do: true,
          du: true,
          la: true,
          le: true,
          el: true,
          al: true,
          van: true,
          von: true,
          dos: true,
          das: true,
          del: true,
          della: true,
          der: true,
          den: true,
          ter: true,
          ten: true,
          los: true,
          las: true,
          san: true,
          santa: true,
          santo: true,
          saint: true,
        };
        var leakedHiddenPlayer = false;
        for (var hi = 0; hi < hiddenPlayers.length; hi++) {
          var normHidden = normalizeVarText_(hiddenPlayers[hi]);
          if (!normHidden) continue;
          if (normReason.indexOf(normHidden) !== -1) {
            leakedHiddenPlayer = true;
            break;
          }
          var hiddenTokens = normHidden.split(' ');
          for (var ti = 0; ti < hiddenTokens.length; ti++) {
            var tok = hiddenTokens[ti];
            if (tok.length >= 4 && !ignoredSpoilerParticles[tok]) {
              if (paddedNormReason.indexOf(' ' + tok + ' ') !== -1) {
                leakedHiddenPlayer = true;
                break;
              }
            }
          }
          if (leakedHiddenPlayer) break;
        }
        if (leakedHiddenPlayer) {
          varResult.reason = 'Not all 5 puzzle players could be verified for ' + guess + '.';
        }
      }
    } catch (apiErr) {
      varResult.reason = 'VAR review service is temporarily unavailable. Please try again shortly.';
      varResult.isError = true;
      errorDetails = (errorDetails ? errorDetails + ' | ' : '') + apiErr.toString();
    }
  }
  llmElapsedMs = Date.now() - llmStartMs;

  // Log to "VAR Reviews" tab in Google Sheet
  var sheetsStartMs = Date.now();
  try {
    var doc = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = doc.getSheetByName('VAR Reviews');
    if (!sheet) {
      sheet = doc.insertSheet('VAR Reviews');
      safeCacheRemoveKeys_([SHEET_HEADERS_CACHE_KEY_VAR_REVIEWS]);
    }

    var sensitiveSecrets = [geminiApiKey];
    var safeErrorDetails = redactSensitiveText(errorDetails, sensitiveSecrets);
    var safeRawResponse = truncateLogText_(
      redactSensitiveText(rawResponse, sensitiveSecrets),
      VAR_LOG_MAX_RAW_RESPONSE_CHARS
    );

    var safePayloadForLog = {};
    for (var pk in payload) {
      if (Object.prototype.hasOwnProperty.call(payload, pk) && pk !== 'adminToken') {
        safePayloadForLog[pk] = payload[pk];
      }
    }
    var safeRequestPayload = truncateLogText_(
      JSON.stringify(safePayloadForLog),
      VAR_LOG_MAX_REQUEST_PAYLOAD_CHARS
    );

    var varHeaders = ensureVarReviewsHeaders(sheet);
    var varRow = buildVarReviewsRow(varHeaders, {
      timestamp: timestamp,
      visitorId: visitorId,
      sessionId: sessionId,
      gameId: gameId,
      puzzleNum: puzzleNum,
      puzzleId: puzzleId,
      theme: theme,
      guess: guess,
      decision: varResult.isError
        ? 'ERROR'
        : varResult.accepted
          ? 'ACCEPTED (OVERRULED)'
          : 'REJECTED (STANDS)',
      reason: varResult.reason,
      stat: varResult.stat,
      fee_amount: varResult.fee_amount,
      year: varResult.year,
      from_club: varResult.from_club,
      to_club: varResult.to_club,
      goals: varResult.goals,
      appearances: varResult.appearances,
      nationality: varResult.nationality,
      modelUsed: modelUsed,
      prompt: prompt,
      rawResponse: safeRawResponse,
      requestPayload: safeRequestPayload,
      errorDetails: safeErrorDetails,
      url: url,
    });

    sheet.appendRow(sanitizeRow(varRow));

    // If accepted, stage in "Puzzle Overrides" with Status = 'Pending' until human approval
    var resolvedOverridePuzzleId = sanitizeVarText(
      normalizeOverridePuzzleId_(puzzleId, puzzleNum),
      120
    );
    var resolvedStepNumber =
      parseInt(varResult.step_number || payload.step_number || payload.stepNumber || 0, 10) || 0;
    if (
      !resolvedStepNumber &&
      (gameId === 'passport_fc' || gameId === 'player_chain' || gameId === 'transfer_destination')
    ) {
      var ctxStepMatch = String(context || '').match(/step\s*(\d+)/i);
      if (ctxStepMatch) {
        resolvedStepNumber = parseInt(ctxStepMatch[1], 10) || 0;
      }
    }
    var resolvedTableNumbers = parseTableNumbersList_(
      varResult.table_numbers,
      varResult.table_number
    );
    var resolvedTableNumber =
      parseInt(varResult.table_number, 10) ||
      (resolvedTableNumbers.length > 0 ? resolvedTableNumbers[0] : 0);
    var rawPlayerId =
      varResult.player_id !== undefined &&
      varResult.player_id !== null &&
      String(varResult.player_id).trim() !== ''
        ? varResult.player_id
        : payload.player_id !== undefined && payload.player_id !== null
          ? payload.player_id
          : payload.playerId !== undefined && payload.playerId !== null
            ? payload.playerId
            : '';
    var resolvedPlayerId = sanitizeVarText(String(rawPlayerId), 64);

    if (varResult.accepted && !varResult.isError) {
      var overrideLock = null;
      var acquiredOverrideLock = false;
      try {
        if (
          typeof LockService !== 'undefined' &&
          LockService &&
          typeof LockService.getScriptLock === 'function'
        ) {
          overrideLock = LockService.getScriptLock();
          acquiredOverrideLock = Boolean(overrideLock && overrideLock.tryLock(10000));
          if (!acquiredOverrideLock) {
            console.error('Failed to acquire script lock for Puzzle Overrides staging; skipping.');
          }
        } else {
          acquiredOverrideLock = true;
        }

        if (acquiredOverrideLock) {
          var overridesSheet = doc.getSheetByName('Puzzle Overrides');
          var createdOverridesSheet = false;
          var overrideHeaderMap;
          if (!overridesSheet) {
            overridesSheet = doc.insertSheet('Puzzle Overrides');
            overridesSheet.appendRow(PUZZLE_OVERRIDES_HEADERS);
            overridesSheet
              .getRange(1, 1, 1, PUZZLE_OVERRIDES_HEADERS.length)
              .setFontWeight('bold')
              .setBackground('#1c1b1b')
              .setFontColor('#39ff14');
            overrideHeaderMap = buildHeaderIndexMap_(PUZZLE_OVERRIDES_HEADERS);
            safeCachePutJson_(
              SHEET_HEADERS_CACHE_KEY_PUZZLE_OVERRIDES,
              overrideHeaderMap,
              SHEET_HEADERS_CACHE_TTL_SECONDS
            );
            createdOverridesSheet = true;
          } else {
            overrideHeaderMap = ensurePuzzleOverridesHeaderMap_(overridesSheet);
          }

          var overrideScopeKey = buildOverrideScopeKey_(
            resolvedStepNumber,
            resolvedTableNumbers,
            resolvedTableNumber
          );
          var dedupKey = buildOverrideDedupKey_(
            gameId,
            resolvedOverridePuzzleId,
            guess,
            overrideScopeKey
          );
          var overrideKeyIndex = createdOverridesSheet
            ? {}
            : safeCacheGetJson_(OVERRIDE_KEYS_CACHE_KEY);
          var alreadySaved = false;

          if (
            overrideKeyIndex &&
            typeof overrideKeyIndex === 'object' &&
            !Array.isArray(overrideKeyIndex)
          ) {
            alreadySaved = Object.prototype.hasOwnProperty.call(overrideKeyIndex, dedupKey);
          } else {
            overrideKeyIndex = {};
            var existingRows = overridesSheet.getDataRange().getValues();
            var existingHeaderMap = buildHeaderIndexMap_(
              existingRows.length > 0 ? existingRows[0] : []
            );
            var gidCol =
              existingHeaderMap['game id'] !== undefined ? existingHeaderMap['game id'] : 1;
            var pnumCol =
              existingHeaderMap['puzzle number'] !== undefined
                ? existingHeaderMap['puzzle number']
                : 2;
            var pidCol =
              existingHeaderMap['puzzle id'] !== undefined ? existingHeaderMap['puzzle id'] : -1;
            var nameCol =
              existingHeaderMap['player name'] !== undefined ? existingHeaderMap['player name'] : 3;
            var stepCol =
              existingHeaderMap['step number'] !== undefined
                ? existingHeaderMap['step number']
                : -1;
            var tblNumCol =
              existingHeaderMap['table number'] !== undefined
                ? existingHeaderMap['table number']
                : -1;
            var tblNumsCol =
              existingHeaderMap['table numbers'] !== undefined
                ? existingHeaderMap['table numbers']
                : -1;

            for (var r = 1; r < existingRows.length; r++) {
              var er = existingRows[r];
              var existingPid = normalizeOverridePuzzleId_(
                pidCol >= 0 ? er[pidCol] : '',
                er[pnumCol]
              );
              var existingScope = buildOverrideScopeKey_(
                stepCol >= 0 ? er[stepCol] : 0,
                tblNumsCol >= 0 ? er[tblNumsCol] : '',
                tblNumCol >= 0 ? er[tblNumCol] : 0
              );
              var rowKey = buildOverrideDedupKey_(
                er[gidCol],
                existingPid,
                er[nameCol],
                existingScope
              );
              overrideKeyIndex[rowKey] = 1;
              if (rowKey === dedupKey) {
                alreadySaved = true;
              }
            }
            safeCachePutJson_(
              OVERRIDE_KEYS_CACHE_KEY,
              overrideKeyIndex,
              OVERRIDE_KEYS_CACHE_TTL_SECONDS
            );
          }

          if (!alreadySaved) {
            var overrideRow = buildPuzzleOverrideRow_(overrideHeaderMap, {
              timestamp: timestamp,
              'game id': sanitizeVarText(gameId, 64),
              'puzzle number': puzzleNum,
              'player name': sanitizeVarText(guess, 150),
              stat: sanitizeVarText(varResult.stat || '', 120),
              'fee amount': Number(varResult.fee_amount) || 0,
              year: sanitizeVarText(varResult.year || '', 32),
              'from club': sanitizeVarText(varResult.from_club || '', 120),
              'to club': sanitizeVarText(varResult.to_club || varResult.club || theme || '', 120),
              goals: parseInt(varResult.goals, 10) || 0,
              reason: sanitizeVarText(varResult.reason || '', 400),
              status: 'Pending',
              'puzzle id': resolvedOverridePuzzleId,
              'table number': resolvedTableNumber,
              'table numbers':
                resolvedTableNumbers.length > 0 ? JSON.stringify(resolvedTableNumbers) : '',
              nationality: sanitizeVarText(varResult.nationality || '', 80),
              club: sanitizeVarText(varResult.club || '', 120),
              appearances: sanitizeVarText(varResult.appearances || '', 32),
              'step number': resolvedStepNumber,
              'player id': resolvedPlayerId,
              'applied date': '',
            });
            overridesSheet.appendRow(sanitizeRow(overrideRow));
            if (typeof SpreadsheetApp !== 'undefined' && SpreadsheetApp.newDataValidation) {
              var newOverrideRow = overridesSheet.getLastRow();
              var statusColNumber =
                (overrideHeaderMap['status'] !== undefined ? overrideHeaderMap['status'] : 11) + 1;
              var ovRule = SpreadsheetApp.newDataValidation()
                .requireValueInList(['Pending', 'Approved', 'Rejected'], true)
                .setAllowInvalid(false)
                .build();
              overridesSheet.getRange(newOverrideRow, statusColNumber).setDataValidation(ovRule);
            }
            invalidateOverridesCache_(gameId);
            invalidateApprovedOverridesCache_();
            overrideKeyIndex[dedupKey] = 1;
            safeCachePutJson_(
              OVERRIDE_KEYS_CACHE_KEY,
              overrideKeyIndex,
              OVERRIDE_KEYS_CACHE_TTL_SECONDS
            );
          }
        }
      } catch (ovErr) {
        console.error('Failed to log puzzle override:', ovErr);
      } finally {
        if (
          acquiredOverrideLock &&
          overrideLock &&
          typeof overrideLock.releaseLock === 'function'
        ) {
          try {
            overrideLock.releaseLock();
          } catch (lockReleaseErr) {}
        }
      }
    }
  } catch (sheetErr) {
    // Non-blocking if sheet logging fails
    console.error('Sheet logging error:', sheetErr);
  }
  var sheetsElapsedMs = Date.now() - sheetsStartMs;
  var totalElapsedMs = Date.now() - requestStartMs;

  if (typeof Logger !== 'undefined' && Logger && typeof Logger.log === 'function') {
    Logger.log(
      JSON.stringify({
        event: 'var_check_timing',
        gameId: gameId,
        tierUsed: tierUsed,
        modelUsed: modelUsed,
        llmElapsedMs: llmElapsedMs,
        sheetsElapsedMs: sheetsElapsedMs,
        totalElapsedMs: totalElapsedMs,
        accepted: varResult.accepted === true,
        isError: varResult.isError === true,
      })
    );
  }

  var responsePayload = {
    status: 'success',
    accepted: varResult.accepted,
    reason: sanitizeVarText(varResult.reason, 400),
    stat: sanitizeVarText(varResult.stat, 120),
    fee_amount: Number(varResult.fee_amount) || 0,
    year: sanitizeVarText(varResult.year, 32),
    from_club: sanitizeVarText(varResult.from_club, 120),
    to_club: sanitizeVarText(varResult.to_club, 120),
    goals: parseInt(varResult.goals, 10) || 0,
    club: sanitizeVarText(varResult.club, 120),
    appearances: sanitizeVarText(varResult.appearances, 32),
    nationality: sanitizeVarText(varResult.nationality, 80),
    table_number: varResult.table_number || 0,
    table_numbers: varResult.table_numbers || [],
    statement_a_evidence: sanitizeVarText(varResult.statement_a_evidence, 240),
    statement_b_evidence: sanitizeVarText(varResult.statement_b_evidence, 240),
    isError: varResult.isError === true,
  };

  if (rulingCacheKey && !responsePayload.isError) {
    safeCachePutJson_(rulingCacheKey, responsePayload, VAR_RULING_CACHE_TTL_SECONDS);
  }

  return jsonResponse_(responsePayload);
}

/**
 * Validates that a cached Puzzle Overrides header map contains all 21 required headers
 * mapped to valid non-negative integer column indices.
 */
function isCompletePuzzleOverridesHeaderMap_(headerMap) {
  if (!headerMap || typeof headerMap !== 'object' || Array.isArray(headerMap)) {
    return false;
  }
  for (var i = 0; i < PUZZLE_OVERRIDES_HEADERS.length; i++) {
    var normKey = normalizeHeaderName_(PUZZLE_OVERRIDES_HEADERS[i]);
    var colIdx = headerMap[normKey];
    if (typeof colIdx !== 'number' || colIdx < 0 || Math.floor(colIdx) !== colIdx) {
      return false;
    }
  }
  return true;
}

/**
 * Assembles a Puzzle Overrides row array by normalized header name so column reordering
 * or extra columns never misalign fields.
 */
function buildPuzzleOverrideRow_(headerMap, valuesByHeader) {
  var maxIdx = PUZZLE_OVERRIDES_HEADERS.length - 1;
  for (var hKey in headerMap) {
    if (
      Object.prototype.hasOwnProperty.call(headerMap, hKey) &&
      typeof headerMap[hKey] === 'number' &&
      headerMap[hKey] > maxIdx
    ) {
      maxIdx = headerMap[hKey];
    }
  }
  var row = [];
  for (var i = 0; i <= maxIdx; i++) {
    row.push('');
  }
  for (var fieldKey in valuesByHeader) {
    if (!Object.prototype.hasOwnProperty.call(valuesByHeader, fieldKey)) continue;
    var normKey = normalizeHeaderName_(fieldKey);
    if (Object.prototype.hasOwnProperty.call(headerMap, normKey)) {
      var colIdx = headerMap[normKey];
      if (typeof colIdx === 'number' && colIdx >= 0) {
        row[colIdx] = valuesByHeader[fieldKey];
      }
    }
  }
  return row;
}

/**
 * Ensures the Puzzle Overrides sheet includes all 21 required columns and caches the full
 * normalized header index map in ScriptCache under v2.
 */
function ensurePuzzleOverridesHeaderMap_(sheet) {
  var cachedHeaderMap = safeCacheGetJson_(SHEET_HEADERS_CACHE_KEY_PUZZLE_OVERRIDES);
  if (isCompletePuzzleOverridesHeaderMap_(cachedHeaderMap)) {
    return cachedHeaderMap;
  }

  var lastCol = sheet.getLastColumn();
  if (lastCol === 0) {
    sheet.appendRow(PUZZLE_OVERRIDES_HEADERS);
    sheet
      .getRange(1, 1, 1, PUZZLE_OVERRIDES_HEADERS.length)
      .setFontWeight('bold')
      .setBackground('#1c1b1b')
      .setFontColor('#39ff14');
    var freshHeaderMap = buildHeaderIndexMap_(PUZZLE_OVERRIDES_HEADERS);
    safeCachePutJson_(
      SHEET_HEADERS_CACHE_KEY_PUZZLE_OVERRIDES,
      freshHeaderMap,
      SHEET_HEADERS_CACHE_TTL_SECONDS
    );
    return freshHeaderMap;
  }

  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var headerMap = buildHeaderIndexMap_(headers);
  var nextCol = lastCol + 1;

  for (var i = 0; i < PUZZLE_OVERRIDES_HEADERS.length; i++) {
    var requiredHeader = PUZZLE_OVERRIDES_HEADERS[i];
    var normKey = normalizeHeaderName_(requiredHeader);
    if (!Object.prototype.hasOwnProperty.call(headerMap, normKey)) {
      styleHeaderRange_(sheet.getRange(1, nextCol).setValue(requiredHeader), '#39ff14');
      headerMap[normKey] = nextCol - 1;
      nextCol++;
    }
  }

  safeCachePutJson_(
    SHEET_HEADERS_CACHE_KEY_PUZZLE_OVERRIDES,
    headerMap,
    SHEET_HEADERS_CACHE_TTL_SECONDS
  );
  return headerMap;
}

/**
 * Ensures the Puzzle Overrides sheet includes Status plus all 9 extended structured columns
 * while keeping the first 12 columns backward compatible.
 * Returns the 0-based Status column index.
 */
function ensurePuzzleOverridesHeaders(sheet) {
  var headerMap = ensurePuzzleOverridesHeaderMap_(sheet);
  return headerMap['status'] !== undefined ? headerMap['status'] : 11;
}

/**
 * Parses a single row from 'Puzzle Overrides' using a header index map.
 */
function parseOverrideSheetRow_(row, headerMap, rowIndex) {
  var getCell = function (headerName, fallbackIdx) {
    var idx =
      headerMap && Object.prototype.hasOwnProperty.call(headerMap, headerName)
        ? headerMap[headerName]
        : fallbackIdx;
    return idx >= 0 && idx < row.length ? row[idx] : '';
  };

  var rawGameId = getCell('game id', 1);
  var rawPuzzleNum = getCell('puzzle number', 2);
  var rawPuzzleId = getCell('puzzle id', -1);
  var parsedPuzzleNum = parseInt(rawPuzzleNum, 10) || 0;
  var resolvedPuzzleId = sanitizeVarText(
    normalizeOverridePuzzleId_(rawPuzzleId, rawPuzzleNum),
    120
  );
  var rawTableNumber = getCell('table number', -1);
  var rawTableNumbers = getCell('table numbers', -1);
  var tableNumbers = parseTableNumbersList_(rawTableNumbers, rawTableNumber);
  var tableNumber = parseInt(rawTableNumber, 10) || (tableNumbers.length > 0 ? tableNumbers[0] : 0);
  var stepNumber = parseInt(getCell('step number', -1), 10) || 0;
  var rawPlayerId = getCell('player id', -1);
  var playerId =
    rawPlayerId !== undefined && rawPlayerId !== null && String(rawPlayerId).trim() !== ''
      ? sanitizeVarText(String(rawPlayerId), 64)
      : '';
  var appliedDate = sanitizeVarText(String(getCell('applied date', -1) || ''), 64);

  var record = {
    gameId: sanitizeVarText(rawGameId, 64),
    puzzleNum: parsedPuzzleNum,
    puzzleId: resolvedPuzzleId,
    player_name: sanitizeVarText(getCell('player name', 3), 150),
    stat: sanitizeVarText(getCell('stat', 4), 120),
    fee_amount: Number(getCell('fee amount', 5)) || 0,
    year: sanitizeVarText(getCell('year', 6), 32),
    from_club: sanitizeVarText(getCell('from club', 7), 120),
    to_club: sanitizeVarText(getCell('to club', 8), 120),
    goals: parseInt(getCell('goals', 9), 10) || 0,
    reason: sanitizeVarText(getCell('reason', 10), 400),
    table_number: tableNumber,
    table_numbers: tableNumbers,
    nationality: sanitizeVarText(getCell('nationality', -1), 80),
    club: sanitizeVarText(getCell('club', -1), 120),
    appearances: sanitizeVarText(getCell('appearances', -1), 32),
    step_number: stepNumber,
    player_id: playerId,
  };
  if (rowIndex !== undefined) {
    record.rowIndex = rowIndex;
    record.appliedDate = appliedDate;
  }
  return record;
}

/**
 * Shared helper for marking a human-approved row in a review/override sheet as applied.
 */
function markSheetRowApplied_(payload, config) {
  var doc = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = doc.getSheetByName(config.sheetName);
  if (!sheet) {
    return jsonResponse_({
      status: 'error',
      message: config.sheetName + ' sheet not found',
    });
  }

  var sheetMeta = config.resolveColumns(sheet);

  var rowIndex = parseInt(payload.rowIndex, 10);
  var lastRow = sheet.getLastRow();
  if (!rowIndex || rowIndex < 2 || rowIndex > lastRow) {
    return jsonResponse_({
      status: 'error',
      message: 'Invalid rowIndex: ' + payload.rowIndex,
    });
  }

  var rowValues = sheet.getRange(rowIndex, 1, 1, sheetMeta.readColCount).getValues()[0];
  var validationResult = config.validateRow(rowValues, payload, rowIndex, sheetMeta);
  if (validationResult && validationResult.error) {
    return jsonResponse_({
      status: 'error',
      message: validationResult.error,
    });
  }

  var appliedDate = payload.appliedDate || new Date().toISOString();
  sheet.getRange(rowIndex, sheetMeta.appliedColNumber).setValue(sanitizeCellValue(appliedDate));
  config.invalidateCaches(validationResult);

  return jsonResponse_({
    status: 'success',
    rowIndex: rowIndex,
    appliedDate: appliedDate,
  });
}

/**
 * Marks a human-approved row in 'Puzzle Overrides' as applied by writing the ISO timestamp
 * to the 'Applied Date' column. Must only be invoked after isValidAdminToken succeeds.
 */
function handleMarkOverrideApplied(payload) {
  return markSheetRowApplied_(payload, {
    sheetName: 'Puzzle Overrides',
    resolveColumns: function (overridesSheet) {
      ensurePuzzleOverridesHeaders(overridesSheet);
      var lastCol = overridesSheet.getLastColumn();
      var headerRow = lastCol > 0 ? overridesSheet.getRange(1, 1, 1, lastCol).getValues()[0] : [];
      var headerMap = buildHeaderIndexMap_(headerRow);
      var appliedColIdx = headerMap['applied date'] !== undefined ? headerMap['applied date'] : 20;
      return {
        headerMap: headerMap,
        readColCount: lastCol,
        appliedColNumber: appliedColIdx + 1,
      };
    },
    validateRow: function (rowValues, reqPayload, rowIndex, sheetMeta) {
      var parsedRow = parseOverrideSheetRow_(rowValues, sheetMeta.headerMap, rowIndex);

      if (reqPayload.gameId && parsedRow.gameId !== String(reqPayload.gameId).trim()) {
        return { error: 'Row gameId mismatch at row ' + rowIndex };
      }
      var expectedPuzzleId = normalizeOverridePuzzleId_(reqPayload.puzzleId, reqPayload.puzzleNum);
      if (expectedPuzzleId && parsedRow.puzzleId !== expectedPuzzleId) {
        return { error: 'Row puzzleId mismatch at row ' + rowIndex };
      }
      if (
        reqPayload.player_name &&
        parsedRow.player_name.toLowerCase() !== String(reqPayload.player_name).trim().toLowerCase()
      ) {
        return { error: 'Row player_name mismatch at row ' + rowIndex };
      }
      return { parsedRow: parsedRow };
    },
    invalidateCaches: function (result) {
      invalidateApprovedOverridesCache_();
      invalidateOverridesCache_(result.parsedRow.gameId);
    },
  });
}

/**
 * Marks a human-approved row in 'Puzzle Review' as applied by writing the ISO timestamp to column J (Applied Date).
 */
function handleMarkReviewApplied(payload) {
  return markSheetRowApplied_(payload, {
    sheetName: 'Puzzle Review',
    resolveColumns: function () {
      return {
        readColCount: 10,
        appliedColNumber: 10,
      };
    },
    validateRow: function (rowValues, reqPayload, rowIndex) {
      if (
        reqPayload.gameId &&
        String(rowValues[2] || '').trim() !== String(reqPayload.gameId).trim()
      ) {
        return { error: 'Row gameId mismatch at row ' + rowIndex };
      }
      if (
        reqPayload.puzzleNum &&
        parseInt(rowValues[3], 10) !== parseInt(reqPayload.puzzleNum, 10)
      ) {
        return { error: 'Row puzzleNum mismatch at row ' + rowIndex };
      }
      return null;
    },
    invalidateCaches: function () {
      invalidateApprovedReviewsCache_();
    },
  });
}

/**
 * Handles daily puzzle verification cron audit reports
 */
function handlePuzzleAudit(payload) {
  var doc = SpreadsheetApp.getActiveSpreadsheet();
  var sheetName = 'Puzzle Audits';
  var sheet = doc.getSheetByName(sheetName);

  if (!sheet) {
    sheet = doc.insertSheet(sheetName);
    sheet.appendRow([
      'Timestamp',
      'Target Date',
      'Puzzle Number',
      'Status',
      'Games Audited',
      'Issues Detected',
      'Auto-Fixes Applied',
      'Execution Time (s)',
      'Details / Summary',
    ]);
    sheet
      .getRange(1, 1, 1, 9)
      .setFontWeight('bold')
      .setBackground('#1c1b1b')
      .setFontColor('#00f0ff');
  }

  var timestamp = new Date().toISOString();
  var targetDate = payload.targetDate || '';
  var puzzleNum = payload.puzzleNum || 0;
  var status = payload.status || 'UNKNOWN';
  var gamesAudited = payload.gamesAudited || '';
  var issuesCount = payload.issuesCount !== undefined ? payload.issuesCount : 0;
  var fixesCount = payload.fixesCount !== undefined ? payload.fixesCount : 0;
  var execTime = payload.execTimeSec !== undefined ? payload.execTimeSec : '';
  var summary =
    typeof payload.summary === 'object' ? JSON.stringify(payload.summary) : payload.summary || '';

  sheet.appendRow(
    sanitizeRow([
      timestamp,
      targetDate,
      puzzleNum,
      status,
      gamesAudited,
      issuesCount,
      fixesCount,
      execTime,
      summary,
    ])
  );

  // Also log flagged discrepancies / suggestions into 'Puzzle Review' tab for easy human approval
  var flaggedReviews = payload.flaggedReviews || [];
  if (flaggedReviews && flaggedReviews.length > 0) {
    try {
      var reviewSheetName = 'Puzzle Review';
      var reviewSheet = doc.getSheetByName(reviewSheetName);
      if (!reviewSheet) {
        reviewSheet = doc.insertSheet(reviewSheetName);
        reviewSheet.appendRow([
          'Timestamp',
          'Target Date',
          'Game ID',
          'Puzzle #',
          'Field / Player',
          'Current Value',
          'Suggested / Correct',
          'Reason / Note',
          'Status (Action)',
          'Applied Date',
        ]);
        reviewSheet
          .getRange(1, 1, 1, 10)
          .setFontWeight('bold')
          .setBackground('#1c1b1b')
          .setFontColor('#ffd700');
        reviewSheet.setFrozenRows(1);
      }

      // Build all flagged rows in memory and write/style in a single batch
      var rows = [];
      for (var f = 0; f < flaggedReviews.length; f++) {
        var item = flaggedReviews[f];
        rows.push(
          sanitizeRow([
            timestamp,
            targetDate,
            item.game_id || '',
            item.puzzle_num || '',
            item.field || '',
            item.current || '',
            item.correct || '',
            item.reason || '',
            'Pending',
            '',
          ])
        );
      }

      var startRow = reviewSheet.getLastRow() + 1;
      reviewSheet.getRange(startRow, 1, rows.length, 10).setValues(rows);

      // Build interactive dropdown in Column I: Pending, Approved, Rejected
      var rule = SpreadsheetApp.newDataValidation()
        .requireValueInList(['Pending', 'Approved', 'Rejected'], true)
        .setAllowInvalid(false)
        .build();
      reviewSheet
        .getRange(startRow, 9, rows.length, 1)
        .setDataValidation(rule)
        .setFontWeight('bold')
        .setFontColor('#ffaa00');
      invalidateApprovedReviewsCache_();
    } catch (revErr) {
      console.error('Failed to log to Puzzle Review sheet:', revErr);
    }
  }

  return jsonResponse_({
    status: 'success',
    message: 'Puzzle audit logged successfully',
  });
}

/**
 * Shared read-through cached fetcher for unapplied 'Approved' rows in a review/override sheet.
 */
function getApprovedSheetRows_(config) {
  var cachedApproved = safeCacheGetJson_(config.cacheKey);
  if (Array.isArray(cachedApproved)) {
    return jsonResponse_({
      status: 'success',
      approved: cachedApproved,
    });
  }

  var doc = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = doc.getSheetByName(config.sheetName);
  var approved = [];

  if (sheet) {
    var data = sheet.getDataRange().getValues();
    var sheetContext = config.prepareSheet ? config.prepareSheet(data) : null;
    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      var status = config.getStatus(row, sheetContext);
      var appliedDate = config.getAppliedDate(row, sheetContext);

      // Return rows marked 'Approved' that have not yet been marked applied
      if (status === 'Approved' && !appliedDate) {
        approved.push(config.mapRow(row, i + 1, sheetContext));
      }
    }
  }

  safeCachePutJson_(config.cacheKey, approved, APPROVED_REVIEWS_CACHE_TTL_SECONDS);

  return jsonResponse_({
    status: 'success',
    approved: approved,
  });
}

/**
 * Returns rows in 'Puzzle Review' marked 'Approved' that have not yet been applied.
 * Must only be invoked after isValidAdminToken succeeds.
 */
function handleGetApprovedReviews() {
  return getApprovedSheetRows_({
    cacheKey: APPROVED_REVIEWS_CACHE_KEY,
    sheetName: 'Puzzle Review',
    getStatus: function (row) {
      return (row[8] || '').toString().trim();
    },
    getAppliedDate: function (row) {
      return row[9];
    },
    mapRow: function (row, rowIndex) {
      return {
        rowIndex: rowIndex, // 1-indexed for sheet
        targetDate: row[1],
        gameId: row[2],
        puzzleNum: parseInt(row[3], 10),
        field: row[4],
        current: row[5],
        correct: row[6],
        reason: row[7],
      };
    },
  });
}

/**
 * Returns rows in 'Puzzle Overrides' marked 'Approved' that have not yet been applied.
 * Must only be invoked after isValidAdminToken succeeds.
 */
function handleGetApprovedOverrides() {
  return getApprovedSheetRows_({
    cacheKey: APPROVED_OVERRIDES_CACHE_KEY,
    sheetName: 'Puzzle Overrides',
    prepareSheet: function (data) {
      var headerRow = data.length > 0 ? data[0] : [];
      var headerMap = buildHeaderIndexMap_(headerRow);
      return {
        headerMap: headerMap,
        statusColIdx: headerMap['status'] !== undefined ? headerMap['status'] : -1,
        appliedColIdx: headerMap['applied date'] !== undefined ? headerMap['applied date'] : -1,
      };
    },
    getStatus: function (row, ctx) {
      return ctx.statusColIdx >= 0 ? (row[ctx.statusColIdx] || '').toString().trim() : '';
    },
    getAppliedDate: function (row, ctx) {
      return ctx.appliedColIdx >= 0 && ctx.appliedColIdx < row.length
        ? (row[ctx.appliedColIdx] || '').toString().trim()
        : '';
    },
    mapRow: function (row, rowIndex, ctx) {
      return parseOverrideSheetRow_(row, ctx.headerMap, rowIndex);
    },
  });
}

function doGet(e) {
  try {
    var params = e ? e.parameter : {};

    // ── 0. Proxy Giphy GIF Search (keeps GIPHY_API_KEY server-side) ──
    if (params && params.action === 'giphy_search') {
      return handleGiphySearch(params);
    }

    // ── 1. Get Global Overrides for Runtime App (Human-Approved ONLY) ──
    if (params && params.action === 'get_overrides') {
      var targetGameId = String(params.gameId || '').trim();
      var rawPuzzleFilter =
        params.puzzleId !== undefined && String(params.puzzleId).trim() !== ''
          ? params.puzzleId
          : params.puzzleNum !== undefined
            ? params.puzzleNum
            : '';
      var targetPuzzleId = String(rawPuzzleFilter || '').trim();

      // Reject empty puzzle filters so parseInt NaN wildcards can never leak cross-puzzle overrides
      if (!targetPuzzleId || targetPuzzleId === '0') {
        return jsonResponse_({
          status: 'success',
          overrides: [],
        });
      }

      var perGameCacheKey = getOverridesPerGameCacheKey_(targetGameId);

      var filterOverrides = function (list) {
        var matched = [];
        for (var j = 0; j < list.length; j++) {
          var item = list[j];
          var itemPuzzleId = normalizeOverridePuzzleId_(item.puzzleId, item.puzzleNum);
          if ((!targetGameId || item.gameId === targetGameId) && itemPuzzleId === targetPuzzleId) {
            matched.push(item);
          }
        }
        return matched;
      };

      var cachedAllOverrides = safeCacheGetJson_(OVERRIDES_CACHE_KEY_ALL);
      if (Array.isArray(cachedAllOverrides)) {
        return jsonResponse_({
          status: 'success',
          overrides: filterOverrides(cachedAllOverrides),
        });
      }

      if (perGameCacheKey && perGameCacheKey !== OVERRIDES_CACHE_KEY_ALL) {
        var cachedGameOverrides = safeCacheGetJson_(perGameCacheKey);
        if (Array.isArray(cachedGameOverrides)) {
          return jsonResponse_({
            status: 'success',
            overrides: filterOverrides(cachedGameOverrides),
          });
        }
      }

      var doc = SpreadsheetApp.getActiveSpreadsheet();
      var sheet = doc.getSheetByName('Puzzle Overrides');
      var allApprovedOverrides = [];

      if (sheet) {
        var data = sheet.getDataRange().getValues();
        var headerRow = data.length > 0 ? data[0] : [];
        var headerMap = buildHeaderIndexMap_(headerRow);
        var statusColIdx = headerMap['status'] !== undefined ? headerMap['status'] : -1;

        for (var i = 1; i < data.length; i++) {
          var row = data[i];
          var rowStatus = statusColIdx >= 0 ? (row[statusColIdx] || '').toString().trim() : '';
          if (rowStatus !== 'Approved') {
            continue;
          }

          allApprovedOverrides.push(parseOverrideSheetRow_(row, headerMap));
        }
      }

      var cachedAll = safeCachePutJson_(
        OVERRIDES_CACHE_KEY_ALL,
        allApprovedOverrides,
        OVERRIDES_CACHE_TTL_SECONDS
      );
      if (!cachedAll && perGameCacheKey && perGameCacheKey !== OVERRIDES_CACHE_KEY_ALL) {
        var perGameList = [];
        for (var k = 0; k < allApprovedOverrides.length; k++) {
          if (allApprovedOverrides[k].gameId === targetGameId) {
            perGameList.push(allApprovedOverrides[k]);
          }
        }
        safeCachePutJson_(perGameCacheKey, perGameList, OVERRIDES_CACHE_TTL_SECONDS);
      }

      var overrides = filterOverrides(allApprovedOverrides);

      return jsonResponse_({
        status: 'success',
        overrides: overrides,
      });
    }

    // Reject unknown or removed actions (such as repair_feedback) with JSON error
    if (params && params.action) {
      return jsonResponse_({
        status: 'error',
        message: 'Unsupported action',
      });
    }
  } catch (err) {
    return jsonResponse_({ status: 'error', message: err.toString() });
  }

  return HtmlService.createHtmlOutput(
    '<h3>FootyArcade Analytics & VAR Webhook is active!</h3><p>Send a POST request with event, feedback, or VAR review data.</p>'
  );
}

/**
 * Atomically checks and increments per-minute and daily Giphy upstream fetch
 * counters in ScriptCache under a short-lived script lock.
 * Fails closed (returns false) if either budget is exhausted or if LockService
 * / CacheService is unavailable, times out, or throws.
 */
function consumeGiphyFetchBudget_(cache) {
  var PER_MINUTE_BUDGET = 30;
  var DAILY_BUDGET = 1000;
  var LOCK_TIMEOUT_MS = 3000;
  var MINUTE_TTL_SECONDS = 120;
  var DAILY_TTL_SECONDS = 21600; // 6 hours (Apps Script CacheService maximum)

  var lock = null;
  var lockAcquired = false;
  try {
    var activeCache = cache || CacheService.getScriptCache();
    if (!activeCache) {
      return false;
    }

    lock = LockService.getScriptLock();
    if (!lock || !lock.tryLock(LOCK_TIMEOUT_MS)) {
      return false;
    }
    lockAcquired = true;

    var now = new Date();
    var minuteBucket = Math.floor(now.getTime() / 60000);
    var utcDay = now.toISOString().slice(0, 10);
    var minuteKey = 'giphy_budget_min_' + minuteBucket;
    var dayKey = 'giphy_budget_day_' + utcDay;

    var rawMin = activeCache.get(minuteKey);
    var rawDay = activeCache.get(dayKey);
    var minCount =
      rawMin !== null && rawMin !== undefined && rawMin !== '' ? parseInt(rawMin, 10) : 0;
    var dayCount =
      rawDay !== null && rawDay !== undefined && rawDay !== '' ? parseInt(rawDay, 10) : 0;

    if (isNaN(minCount) || minCount < 0 || isNaN(dayCount) || dayCount < 0) {
      return false;
    }

    if (minCount >= PER_MINUTE_BUDGET || dayCount >= DAILY_BUDGET) {
      return false;
    }

    activeCache.put(minuteKey, String(minCount + 1), MINUTE_TTL_SECONDS);
    activeCache.put(dayKey, String(dayCount + 1), DAILY_TTL_SECONDS);
    return true;
  } catch (budgetErr) {
    console.warn('Giphy fetch budget check failed closed:', budgetErr);
    return false;
  } finally {
    if (lock && lockAcquired) {
      try {
        lock.releaseLock();
      } catch (releaseErr) {
        console.warn('Giphy budget lock release failed:', releaseErr);
      }
    }
  }
}

/**
 * Proxies Giphy GIF searches server-side using GIPHY_API_KEY from Script Properties.
 * Validates, normalizes, and length-limits the query, caches candidate URLs via
 * CacheService, enforces per-minute and daily upstream fetch budgets on cache misses,
 * and returns only a single selected GIF URL.
 */
function handleGiphySearch(params) {
  var MAX_QUERY_LENGTH = 80;
  var CACHE_TTL_SECONDS = 21600; // 6 hours (Apps Script CacheService maximum)
  var EMPTY_CACHE_TTL_SECONDS = 600; // 10 minutes for empty results

  try {
    var rawQuery = (params && (params.q !== undefined ? params.q : params.query)) || '';
    var normalizedRaw = String(rawQuery);
    if (typeof normalizedRaw.normalize === 'function') {
      normalizedRaw = normalizedRaw.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    }
    var query = normalizedRaw
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_QUERY_LENGTH)
      .trim();

    if (!query) {
      return jsonResponse_({
        status: 'error',
        gifUrl: null,
        message: 'Missing query parameter',
      });
    }

    var scriptProps = PropertiesService.getScriptProperties();
    var giphyApiKey = (scriptProps.getProperty('GIPHY_API_KEY') || '').trim();
    if (!giphyApiKey) {
      return jsonResponse_({
        status: 'error',
        gifUrl: null,
        message: 'GIPHY_API_KEY is not configured',
      });
    }

    var cacheKey = 'giphy_v1_' + query;
    var cache = null;
    try {
      cache = CacheService.getScriptCache();
      var cachedRaw = cache ? cache.get(cacheKey) : null;
      if (cachedRaw) {
        var cachedUrls = JSON.parse(cachedRaw);
        if (Array.isArray(cachedUrls)) {
          var cachedSelected =
            cachedUrls.length > 0
              ? cachedUrls[Math.floor(Math.random() * cachedUrls.length)]
              : null;
          return jsonResponse_({
            status: 'success',
            gifUrl: cachedSelected,
          });
        }
      }
    } catch (cacheReadErr) {
      console.warn('Giphy cache read failed:', cacheReadErr);
    }

    if (!consumeGiphyFetchBudget_(cache)) {
      return jsonResponse_({
        status: 'error',
        gifUrl: null,
        message: 'Giphy rate limit exceeded',
      });
    }

    var giphyUrl =
      'https://api.giphy.com/v1/gifs/search?api_key=' +
      encodeURIComponent(giphyApiKey) +
      '&q=' +
      encodeURIComponent(query) +
      '&limit=10&rating=g';

    var res = UrlFetchApp.fetch(giphyUrl, {
      method: 'get',
      muteHttpExceptions: true,
    });

    if (res.getResponseCode() !== 200) {
      return jsonResponse_({
        status: 'error',
        gifUrl: null,
        message: 'Giphy upstream error',
      });
    }

    var data = JSON.parse(res.getContentText() || '{}');
    var items = data && Array.isArray(data.data) ? data.data : [];
    var candidates = [];
    var maxCandidates = Math.min(items.length, 5);

    for (var i = 0; i < maxCandidates; i++) {
      var gifObj = items[i];
      var images = gifObj && gifObj.images ? gifObj.images : null;
      var candidateUrl = images
        ? (images.downsized_medium && images.downsized_medium.url) ||
          (images.fixed_height && images.fixed_height.url) ||
          (images.original && images.original.url) ||
          ''
        : '';
      if (candidateUrl && /^https?:\/\//i.test(candidateUrl)) {
        candidates.push(candidateUrl);
      }
    }

    if (cache) {
      try {
        cache.put(
          cacheKey,
          JSON.stringify(candidates),
          candidates.length > 0 ? CACHE_TTL_SECONDS : EMPTY_CACHE_TTL_SECONDS
        );
      } catch (cacheWriteErr) {
        console.warn('Giphy cache write failed:', cacheWriteErr);
      }
    }

    var selectedUrl =
      candidates.length > 0 ? candidates[Math.floor(Math.random() * candidates.length)] : null;

    return jsonResponse_({
      status: 'success',
      gifUrl: selectedUrl,
    });
  } catch (err) {
    // Do not return raw err.toString() in case it includes the request URL with api_key
    return jsonResponse_({
      status: 'error',
      gifUrl: null,
      message: 'Giphy lookup failed',
    });
  }
}

/**
 * Repairs historical corrupted rows in the 'Feedback' sheet where UUIDs were shifted into Category/Message.
 * Intended to be run manually from the Apps Script editor toolbar only (not exposed over HTTP).
 */
function repairFeedbackSheet() {
  try {
    var doc = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = doc.getSheetByName('Feedback');
    if (!sheet) {
      return { status: 'error', message: "No 'Feedback' sheet found" };
    }

    // Ensure headers exist and have Visitor ID & Session ID
    var headers = ensureFeedbackHeaders(sheet);
    var numCols = headers.length;
    var lastRow = sheet.getLastRow();
    if (lastRow <= 1) {
      return {
        status: 'success',
        message: 'No data rows to repair',
        repairedRows: 0,
        totalRows: 0,
      };
    }

    var colMap = {};
    for (var i = 0; i < headers.length; i++) {
      var hl = (headers[i] || '').toString().trim().toLowerCase();
      if (hl.indexOf('time') !== -1 || hl.indexOf('date') !== -1) {
        colMap['timestamp'] = i;
      } else if (hl.indexOf('visitor') !== -1) {
        colMap['visitorId'] = i;
      } else if (hl.indexOf('session') !== -1) {
        colMap['sessionId'] = i;
      } else if (hl.indexOf('category') !== -1 || hl.indexOf('type') !== -1) {
        colMap['category'] = i;
      } else if (
        hl.indexOf('message') !== -1 ||
        hl.indexOf('feedback') !== -1 ||
        hl.indexOf('comment') !== -1
      ) {
        colMap['message'] = i;
      } else if (hl.indexOf('email') !== -1) {
        colMap['email'] = i;
      } else if (hl.indexOf('url') !== -1 || hl.indexOf('page') !== -1) {
        colMap['url'] = i;
      }
    }

    var catIdx = colMap['category'] !== undefined ? colMap['category'] : 1;
    var uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    // Read all data rows
    var dataRange = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn());
    var rows = dataRange.getValues();
    var repairedCount = 0;

    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      var valInCat = (row[catIdx] || '').toString().trim();

      // Check if category column has a UUID (corrupted by shifted visitorId)
      if (uuidRegex.test(valInCat)) {
        // Row was previously inserted as: [timestamp, visitorId, sessionId, category, message, email, url]
        var origTs = row[0];
        var trueVisitorId = row[1] || '';
        var trueSessionId = row[2] || '';
        var trueCategory = row[3] || '';
        var trueMessage = row[4] || '';
        var trueEmail = row[5] || '';
        var trueUrl = row[6] || '';

        var correctedRow = new Array(numCols).fill('');
        if (colMap['timestamp'] !== undefined) correctedRow[colMap['timestamp']] = origTs;
        if (colMap['visitorId'] !== undefined) correctedRow[colMap['visitorId']] = trueVisitorId;
        if (colMap['sessionId'] !== undefined) correctedRow[colMap['sessionId']] = trueSessionId;
        if (colMap['category'] !== undefined) correctedRow[colMap['category']] = trueCategory;
        if (colMap['message'] !== undefined) correctedRow[colMap['message']] = trueMessage;
        if (colMap['email'] !== undefined) correctedRow[colMap['email']] = trueEmail;
        if (colMap['url'] !== undefined) correctedRow[colMap['url']] = trueUrl;

        // Update row in sheet (row index is r + 2 because 1-indexed and header is row 1)
        sheet.getRange(r + 2, 1, 1, numCols).setValues([sanitizeRow(correctedRow)]);
        repairedCount++;
      }
    }

    var result = {
      status: 'success',
      message: 'Feedback sheet processed successfully',
      repairedRows: repairedCount,
      totalRows: rows.length,
    };
    Logger.log(JSON.stringify(result));
    return result;
  } catch (err) {
    Logger.log('Error repairing feedback sheet: ' + err.toString());
    return { status: 'error', message: err.toString() };
  }
}

/**
 * Robust JSON parser for VAR model responses.
 * Handles markdown code fences, embedded reasoning text, and extracts pure JSON object.
 */
function parseVarJsonResponse(text) {
  if (!text || typeof text !== 'string') return null;
  var clean = text.trim();
  // Strip markdown code fences if present: ```json ... ``` or ``` ... ```
  clean = clean
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(clean);
  } catch (e1) {
    // Extract outermost JSON object substring {...}
    var firstOpen = clean.indexOf('{');
    var lastClose = clean.lastIndexOf('}');
    if (firstOpen !== -1 && lastClose !== -1 && lastClose > firstOpen) {
      var candidate = clean.substring(firstOpen, lastClose + 1);
      try {
        return JSON.parse(candidate);
      } catch (e2) {
        return null;
      }
    }
    return null;
  }
}

/**
 * Parses numeric transfer fee from number or string representation with units (e.g. 17500000, "€17.5M", "35m").
 */
function parseNumericFee(feeVal, textFallback) {
  if (typeof feeVal === 'number' && feeVal > 0) return feeVal;
  if (typeof feeVal === 'string' && feeVal.trim() !== '') {
    var str = feeVal.trim().toLowerCase();
    var m = str.match(/€?\s*([\d.]+)\s*(m(?:illion)?|k|b(?:illion)?)?/i);
    if (m) {
      var v = parseFloat(m[1]);
      var u = (m[2] || '').toLowerCase();
      if (u.startsWith('b')) v *= 1000000000;
      else if (u.startsWith('m')) v *= 1000000;
      else if (u.startsWith('k')) v *= 1000;
      else if (v < 1000) v *= 1000000;
      return v;
    }
    var cleanNum = parseFloat(str.replace(/[^0-9.]/g, ''));
    if (!isNaN(cleanNum) && cleanNum > 0) {
      return cleanNum < 1000 ? cleanNum * 1000000 : cleanNum;
    }
  }
  if (textFallback && typeof textFallback === 'string') {
    var mText = textFallback.match(/€\s*([\d.]+)\s*(m(?:illion)?|k|b(?:illion)?)?/i);
    if (mText) {
      var vT = parseFloat(mText[1]);
      var uT = (mText[2] || '').toLowerCase();
      if (uT.startsWith('b')) vT *= 1000000000;
      else if (uT.startsWith('m')) vT *= 1000000;
      else if (uT.startsWith('k')) vT *= 1000;
      else if (vT < 1000) vT *= 1000000;
      return vT;
    }
  }
  return 0;
}

/**
 * Extracts 10th-place cutoff fee in euros from Extra Context string.
 */
function parseCutoffFeeFromContext(contextStr) {
  if (!contextStr || typeof contextStr !== 'string') return 0;
  var m = contextStr.match(
    /cutoff\s*(?:fee)?\s*(?:is|:)?\s*€?\s*([\d.]+)\s*(m(?:illion)?|k|b(?:illion)?)?/i
  );
  if (m) {
    var v = parseFloat(m[1]);
    var u = (m[2] || '').toLowerCase();
    if (u.startsWith('b')) v *= 1000000000;
    else if (u.startsWith('m')) v *= 1000000;
    else if (u.startsWith('k')) v *= 1000;
    else if (v < 1000) v *= 1000000;
    return v;
  }
  return 0;
}

/**
 * Extracts 10th-place goals cutoff integer from Extra Context string.
 */
function parseCutoffGoalsFromContext(contextStr) {
  if (!contextStr || typeof contextStr !== 'string') return 0;
  var m = contextStr.match(/cutoff\s*(?:goals?)?\s*(?:is|:)?\s*(\d+)\s*goals?/i);
  if (m) {
    return parseInt(m[1], 10);
  }
  return 0;
}

var VAR_NON_DECOMPOSING_LATIN_MAP_ = {
  ø: 'o',
  Ø: 'o',
  ł: 'l',
  Ł: 'l',
  ß: 'ss',
  ẞ: 'ss',
  đ: 'd',
  Đ: 'd',
  ð: 'd',
  Ð: 'd',
  ı: 'i',
  İ: 'i',
  æ: 'ae',
  Æ: 'ae',
  œ: 'oe',
  Œ: 'oe',
  þ: 'th',
  Þ: 'th',
};

/**
 * Sanitizes an optional array of short strings from a structured VAR payload.
 */
function sanitizeVarStringArray_(arr, maxItems, maxItemLen) {
  if (!Array.isArray(arr)) return [];
  var out = [];
  var limit = maxItems || 10;
  var itemLen = maxItemLen || 120;
  for (var i = 0; i < arr.length && out.length < limit; i++) {
    var cleaned = sanitizeVarText(
      arr[i] !== undefined && arr[i] !== null ? String(arr[i]) : '',
      itemLen
    );
    if (cleaned) {
      out.push(cleaned);
    }
  }
  return out;
}

/**
 * Parses Player Chain required clubs from free-text context when cached clients omit payload.clubs.
 * Preserves abbreviations with periods (e.g. "E. Frankfurt", "Vit. Guimarães") and known ampersand
 * club names (e.g. "Brighton & Hove Albion").
 */
function parsePlayerChainClubsFromContext_(contextStr) {
  if (!contextStr || typeof contextStr !== 'string') return [];
  var clubsMatch = contextStr.match(/played\s+for\s+(.+?)\.?$/i);
  if (!clubsMatch || !clubsMatch[1]) return [];
  var rawList = clubsMatch[1].trim();
  if (!rawList) return [];
  var protectedAmpersandClubs = [
    {
      re: /Brighton\s*&\s*Hove\s+Albion/gi,
      token: '__AMP_BRIGHTON_HOVE_ALBION__',
      value: 'Brighton & Hove Albion',
    },
    { re: /Brighton\s*&\s*Hove/gi, token: '__AMP_BRIGHTON_HOVE__', value: 'Brighton & Hove' },
    {
      re: /Rushden\s*&\s*Diamonds/gi,
      token: '__AMP_RUSHDEN_DIAMONDS__',
      value: 'Rushden & Diamonds',
    },
    { re: /Tooting\s*&\s*Mitcham/gi, token: '__AMP_TOOTING_MITCHAM__', value: 'Tooting & Mitcham' },
    { re: /Dagenham\s*&\s*Redbridge/gi, token: '__AMP_DAG_RED__', value: 'Dagenham & Redbridge' },
    { re: /Dag\s*&\s*Red/gi, token: '__AMP_DAG_RED_SHORT__', value: 'Dag & Red' },
    { re: /Hayes\s*&\s*Yeading/gi, token: '__AMP_HAYES_YEADING__', value: 'Hayes & Yeading' },
    {
      re: /Havant\s*&\s*Water(?:looville)?/gi,
      token: '__AMP_HAVANT_WATER__',
      value: 'Havant & Waterlooville',
    },
    {
      re: /Hampton\s*&\s*Rich(?:mond)?/gi,
      token: '__AMP_HAMPTON_RICH__',
      value: 'Hampton & Richmond',
    },
    { re: /Bowers\s*&\s*Pitsea/gi, token: '__AMP_BOWERS_PITSEA__', value: 'Bowers & Pitsea' },
  ];
  var masked = rawList;
  for (var i = 0; i < protectedAmpersandClubs.length; i++) {
    masked = masked.replace(protectedAmpersandClubs[i].re, protectedAmpersandClubs[i].token);
  }
  return masked
    .split(/\s*(?:&|,|\band\b)\s*/i)
    .map(function (part) {
      var restored = part.trim().replace(/\.+$/, '').trim();
      for (var j = 0; j < protectedAmpersandClubs.length; j++) {
        if (restored.indexOf(protectedAmpersandClubs[j].token) !== -1) {
          restored = restored
            .split(protectedAmpersandClubs[j].token)
            .join(protectedAmpersandClubs[j].value);
        }
      }
      return restored;
    })
    .filter(function (c) {
      return c.length > 0;
    });
}

/**
 * Parses Club Connect player names from free-text context for backward compatibility when
 * cached clients omit payload.players.
 */
function parseClubConnectPlayersFromContext_(contextStr) {
  if (!contextStr || typeof contextStr !== 'string') return [];
  var m = contextStr.match(/hint\s+players\s*\([^)]*\)\s*:\s*([^.]+)\./i);
  if (!m || !m[1]) return [];
  return m[1]
    .split(',')
    .map(function (p) {
      return sanitizeVarText(p, 120);
    })
    .filter(function (p) {
      return p.length > 0;
    });
}

/**
 * Parses Transfer Destination target (TO) club from free-text context when cached clients omit
 * payload.destination_club.
 */
function parseTransferDestinationClubFromContext_(contextStr) {
  if (!contextStr || typeof contextStr !== 'string') return '';
  var m =
    contextStr.match(/transferred\s+TO\s+([^.]+?)\./i) ||
    contextStr.match(/before\s+joining\s+([^.]+?)\.?$/i);
  return m && m[1] ? sanitizeVarText(m[1], 120) : '';
}

/**
 * Normalizes text for deterministic VAR entity comparison (non-decomposing Latin folded,
 * diacritic-stripped, lowercase, alphanumeric, matching src/footy-ui/js/normalization.js).
 */
function normalizeVarText_(str) {
  var s = String(str || '').replace(/[øØłŁßẞđĐðÐıİæÆœŒþÞ]/g, function (ch) {
    return VAR_NON_DECOMPOSING_LATIN_MAP_[ch] || ch;
  });
  if (typeof s.normalize === 'function') {
    s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  return s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips common club prefixes/suffixes (FC, CF, AFC, etc.) for resilient club comparison.
 */
function stripClubAffixes_(normStr) {
  return String(normStr || '')
    .replace(
      /\b(?:fc|cf|cfc|afc|sc|ac|ssc|as|rc|cd|ud|sd|sv|vfb|vfl|rb|tsg|fk|sk|club|de|futbol)\b/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

var VAR_CLUB_ALIASES_ = (function () {
  var spec =
    'manchester city|man city;manchester united|man utd|man united;tottenham hotspur|spurs|tottenham;' +
    'newcastle united|newcastle;west ham united|west ham;wolverhampton wanderers|wolves|wolverhampton;' +
    'leicester city|leicester;leeds united|leeds;brighton and hove albion|brighton|brighton hove albion;' +
    'nottingham forest|nott m forest|nottm forest;ipswich town|ipswich;norwich city|norwich;' +
    'swansea city|swansea;cardiff city|cardiff;new york city|new york;aston villa;' +
    'barcelona|barca|fc barcelona;barcelona sc|barcelona sporting club|barcelona guayaquil;' +
    'real madrid;atletico madrid|atletico|atletico de madrid;' +
    'athletic bilbao|athletic|athletic club;sevilla|sevilla fc;real betis|betis;real sociedad;' +
    'villarreal|villarreal cf;valencia|valencia cf;celta vigo|celta de vigo;espanyol|rcd espanyol;' +
    'mallorca|rcd mallorca;bayern munich|bayern munchen|fc bayern|fc bayern munchen|fc bayern munich;' +
    'borussia dortmund|dortmund|b dortmund|bor dortmund;' +
    'bayer leverkusen|leverkusen|b leverkusen|bayer 04 leverkusen;' +
    'rb leipzig|leipzig|rasenballsport leipzig;borussia monchengladbach|m gladbach|borussia m gladbach;' +
    'schalke 04|schalke|fc schalke 04;tsg hoffenheim|hoffenheim|tsg 1899 hoffenheim|1899 hoffenheim;' +
    'mainz 05|mainz|1 fsv mainz 05|fsv mainz 05;eintracht frankfurt|frankfurt;vfb stuttgart|stuttgart;' +
    'vfl wolfsburg|wolfsburg;1 fc nurnberg|nuremberg|nurnberg|1 fc nuremberg;' +
    '1 fc koln|koln|cologne|fc koln;inter milan|inter|internazionale|fc internazionale|fc internazionale milano;' +
    'ac milan|milan;juventus|juve|juventus fc;as roma|roma;ssc napoli|napoli;ss lazio|lazio;' +
    'atalanta|atalanta bc;acf fiorentina|fiorentina;paris saint germain|psg|paris sg;' +
    'marseille|om|olympique marseille|olympique de marseille;lyon|ol|olympique lyon|olympique lyonnais;' +
    'as monaco|monaco;lille osc|lille|losc lille;stade rennais|rennes|stade rennais fc;' +
    'sporting cp|sporting|sporting lisbon;sl benfica|benfica;fc porto|porto;afc ajax|ajax;' +
    'psv eindhoven|psv;feyenoord rotterdam|feyenoord;red bull salzburg|salzburg|rb salzburg;' +
    'club brugge|brugge|bruges;lyngby|lyngby bk|lyngby boldklub;fc copenhagen|copenhagen';
  var out = {};
  var groups = spec.split(';');
  for (var gi = 0; gi < groups.length; gi++) {
    var parts = groups[gi].split('|');
    var canon = parts[0];
    if (!canon) continue;
    for (var pi = 0; pi < parts.length; pi++) {
      if (parts[pi]) out[parts[pi]] = canon;
    }
  }
  return out;
})();

/**
 * Canonicalizes a club name using exact alias lookup before affix stripping so
 * distinct homonyms (e.g. FC Barcelona vs Barcelona SC, AC Milan vs Inter Milan)
 * never collapse into one another.
 */
function canonicalVarClub_(clubName) {
  if (!clubName) return '';
  var raw = String(clubName).trim();
  var norm = normalizeVarText_(raw);
  if (!norm) return '';
  if (VAR_CLUB_ALIASES_[norm]) return VAR_CLUB_ALIASES_[norm];
  // Preserve Brazilian state suffixes like -SC, -AC, -SP, -MG, -RJ, -BA, -RS, -PR, -PE, -CE, -GO
  if (/-[A-Z]{2}$/.test(raw)) return norm;
  var stripped = norm
    .replace(
      /^(1\s+fc|1\s+fsv|fc|cf|ac|as|ss|sv|sc|sd|cd|ud|rc|rcd|fk|sk|bk|if|ifk|ogc|us|afc|ca|vfb|vfl|tsg|bsc|fsv|sl|ssc|acf)\s+/,
      ''
    )
    .replace(/\s+(fc|cf|cfc|sc|bk|sv|ac|sd|ud|rc|afc|bc|cp|osc)$/, '')
    .trim();
  if (VAR_CLUB_ALIASES_[stripped]) return VAR_CLUB_ALIASES_[stripped];
  return stripped || norm;
}

/**
 * Checks whether a returned club name matches a required target/theme club name
 * using normalized exact equality, stripped-affix equality, and canonical aliases
 * (without unconstrained substring fallback).
 */
function clubMatchesTheme_(clubName, themeName) {
  var normClub = normalizeVarText_(clubName);
  var normTheme = normalizeVarText_(themeName);
  if (!normClub || !normTheme) return false;
  if (normClub === normTheme) return true;
  var canonClub = canonicalVarClub_(clubName);
  var canonTheme = canonicalVarClub_(themeName);
  if (canonClub && canonTheme && canonClub === canonTheme) return true;
  return false;
}

/**
 * Checks whether a free-text evidence string mentions a required club name.
 */
function evidenceMentionsClub_(evidenceStr, requiredClub) {
  var normEvidence = normalizeVarText_(evidenceStr);
  var normClub = normalizeVarText_(requiredClub);
  if (!normEvidence || !normClub) return false;
  if (normEvidence.indexOf(normClub) !== -1) return true;
  var coreClub = stripClubAffixes_(normClub);
  if (coreClub && coreClub.length >= 3 && normEvidence.indexOf(coreClub) !== -1) {
    return true;
  }
  // Support abbreviated dotted club prefixes such as "E. Frankfurt" -> "Eintracht Frankfurt",
  // "F. Düsseldorf" -> "Fortuna Düsseldorf", "G. Bordeaux" -> "Girondins de Bordeaux",
  // "Vit. Guimarães" -> "Vitória Guimarães", "Indep. Santa Fe" -> "Independiente Santa Fe",
  // "Ph. Union Acad" -> "Philadelphia Union Academy".
  var abbrevMatch = normClub.match(/^(?:[a-z]|atl|vit|indep|ph)\s+([a-z]{5,}(?:\s+[a-z]{2,})?)$/);
  if (abbrevMatch && abbrevMatch[1] && normEvidence.indexOf(abbrevMatch[1]) !== -1) {
    return true;
  }
  return false;
}

/**
 * Checks whether a returned nationality matches a required nationality (handling common demonyms).
 */
function nationalityMatches_(returnedNat, requiredNat) {
  var a = normalizeVarText_(returnedNat);
  var b = normalizeVarText_(requiredNat);
  if (!a || !b) return false;
  if (a === b || a.indexOf(b) !== -1 || b.indexOf(a) !== -1) return true;
  var groups = [
    ['england', 'english'],
    ['spain', 'spanish'],
    ['france', 'french'],
    ['netherlands', 'dutch', 'holland'],
    ['germany', 'german'],
    ['italy', 'italian'],
    ['portugal', 'portuguese'],
    ['argentina', 'argentine', 'argentinian'],
    ['brazil', 'brazilian'],
    ['belgium', 'belgian'],
    ['scotland', 'scottish'],
    ['wales', 'welsh'],
    ['ireland', 'irish'],
    ['sweden', 'swedish'],
    ['denmark', 'danish'],
    ['norway', 'norwegian'],
    ['poland', 'polish'],
    ['turkey', 'turkish', 'turkiye'],
    ['greece', 'greek'],
    ['croatia', 'croatian'],
    ['serbia', 'serbian'],
    ['switzerland', 'swiss'],
    ['austria', 'austrian'],
    ['czech republic', 'czechia', 'czech'],
    ['ivory coast', 'cote d ivoire', 'ivorian'],
    ['south korea', 'korea republic', 'korean'],
    ['united states', 'usa', 'american'],
    ['japan', 'japanese'],
    ['senegal', 'senegalese'],
    ['nigeria', 'nigerian'],
    ['morocco', 'moroccan'],
    ['egypt', 'egyptian'],
    ['colombia', 'colombian'],
    ['uruguay', 'uruguayan'],
    ['chile', 'chilean'],
    ['mexico', 'mexican'],
    ['canada', 'canadian'],
    ['australia', 'australian'],
  ];
  for (var i = 0; i < groups.length; i++) {
    var g = groups[i];
    if (g.indexOf(a) !== -1 && g.indexOf(b) !== -1) return true;
  }
  return false;
}
