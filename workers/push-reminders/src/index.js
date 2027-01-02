// Playmaker Stateless Daily Web Push Reminders Worker (Cloudflare Workers + D1 + 3-min Cron)
// Zero-PII design: stores only anonymous push endpoint, keys, local HH:MM, IANA timezone, and locale.

import {
  base64UrlDecode,
  createVapidContext,
  DEFAULT_PUSH_TIMEOUT_MS,
  sendWebPushNotification,
} from './vapid.js';

const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const UTC_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+={0,2}$/;
const IPV4_LITERAL_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const SUB_PREFIX = 'sub:';
const DEFAULT_ALLOWED_ORIGINS = ['https://playmaker.best', 'https://www.playmaker.best'];
const ALLOWED_EXACT_PUSH_HOSTS = new Set([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
]);
const ALLOWED_PUSH_HOST_SUFFIXES = [
  '.push.services.mozilla.com',
  '.push.apple.com',
  '.notify.windows.com',
];

export const MAX_DISPATCHES_PER_TICK = 20;
export const MAX_SCAN_ROWS_PER_TICK = 60;
export const MAX_SCAN_PAGES = 3;
export const MAX_JITTER_MINUTES = 15;
export const DISPATCH_CONCURRENCY = 5;
export const CATCHUP_WINDOW_MINUTES = 90;
export const DEFAULT_RATE_LIMIT_MAX_REQUESTS = 20;
export const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
export const MAX_CONSECUTIVE_FAILURES = 5;
export const MAX_PERMANENT_CLIENT_ERROR_FAILURES = 2;
export const FAILURE_BACKOFF_SECONDS = [
  15 * 60, // 15 minutes
  60 * 60, // 1 hour
  4 * 60 * 60, // 4 hours
  12 * 60 * 60, // 12 hours
  24 * 60 * 60, // next day
];
const PERMANENT_CLIENT_ERROR_STATUSES = new Set([400, 401, 403]);
const MAX_RETRY_AFTER_SECONDS = 7 * 24 * 60 * 60;
const PLAYED_CACHE_TTL_SECONDS = 24 * 60 * 60;

const _rateLimitStore = new Map();

export function resetRateLimitStore() {
  _rateLimitStore.clear();
}

function createLocalTimeFormatter(timeZone) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatPartsWithFormatter(formatter, date) {
  const parts = formatter.formatToParts(date);
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour || '00';
  const minute = map.minute || '00';
  return {
    hhmm: `${hour}:${minute}`,
    dateKey: `${map.year}-${map.month}-${map.day}`,
    minutesOfDay: Number(hour) * 60 + Number(minute),
  };
}

export function createTimeZoneCache(nowDate = null) {
  const validByTz = new Map();
  const formatterByTz = new Map();
  const localPartsByKey = new Map();

  function isValid(tz) {
    if (typeof tz !== 'string' || !tz.trim() || tz.length > 80) return false;
    const clean = tz.trim();
    if (validByTz.has(clean)) return validByTz.get(clean);
    try {
      const formatter = createLocalTimeFormatter(clean);
      validByTz.set(clean, true);
      formatterByTz.set(clean, formatter);
      return true;
    } catch {
      validByTz.set(clean, false);
      return false;
    }
  }

  function getLocalParts(date, tz) {
    const d = date instanceof Date ? date : new Date(date);
    const clean = String(tz || '').trim();
    const cacheKey = `${clean}|${d.getTime()}`;
    if (localPartsByKey.has(cacheKey)) {
      return localPartsByKey.get(cacheKey);
    }
    let formatter = formatterByTz.get(clean);
    if (!formatter) {
      formatter = createLocalTimeFormatter(clean);
      formatterByTz.set(clean, formatter);
      validByTz.set(clean, true);
    }
    const result = formatPartsWithFormatter(formatter, d);
    localPartsByKey.set(cacheKey, result);
    return result;
  }

  return {
    nowDate,
    isValid,
    getLocalParts,
  };
}

export function isValidTimeZone(tz, timeZoneCache = null) {
  if (timeZoneCache) return timeZoneCache.isValid(tz);
  if (typeof tz !== 'string' || !tz.trim() || tz.length > 80) return false;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

function isAllowedPushHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (!host || host.endsWith('.')) return false;
  // Reject IPv4 and IPv6 literals explicitly
  if (IPV4_LITERAL_RE.test(host) || host.includes(':') || host.startsWith('[')) {
    return false;
  }
  if (ALLOWED_EXACT_PUSH_HOSTS.has(host)) return true;

  for (const suffix of ALLOWED_PUSH_HOST_SUFFIXES) {
    if (host.endsWith(suffix) && host.length > suffix.length) {
      const subdomain = host.slice(0, host.length - suffix.length);
      const labels = subdomain.split('.');
      if (labels.length > 0 && labels.every((label) => DNS_LABEL_RE.test(label))) {
        return true;
      }
    }
  }
  return false;
}

export function isValidPushEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || !endpoint.trim() || endpoint.length > 2048) return false;
  try {
    const u = new URL(endpoint.trim());
    if (u.protocol !== 'https:') return false;
    if (u.username !== '' || u.password !== '') return false;
    // Default HTTPS port (443) normalizes to '' in WHATWG URL
    if (u.port !== '') return false;
    if (!u.pathname || u.pathname === '/') return false;
    return isAllowedPushHost(u.hostname);
  } catch {
    return false;
  }
}

export function isValidP256dh(p256dh) {
  if (typeof p256dh !== 'string') return false;
  const clean = p256dh.trim();
  if (!clean || !BASE64URL_RE.test(clean)) return false;
  try {
    const bytes = base64UrlDecode(clean);
    return bytes.length === 65 && bytes[0] === 0x04;
  } catch {
    return false;
  }
}

export function isValidAuthSecret(auth) {
  if (typeof auth !== 'string') return false;
  const clean = auth.trim();
  if (!clean || !BASE64URL_RE.test(clean)) return false;
  try {
    const bytes = base64UrlDecode(clean);
    return bytes.length === 16;
  } catch {
    return false;
  }
}

export async function hashPushEndpoint(endpoint) {
  const bytes = new TextEncoder().encode(String(endpoint || '').trim());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function subscriptionStorageKey(endpoint) {
  const hex = await hashPushEndpoint(endpoint);
  return `${SUB_PREFIX}${hex}`;
}

export function getLocalTimeParts(date, timeZone, timeZoneCache = null) {
  if (timeZoneCache) return timeZoneCache.getLocalParts(date, timeZone);
  const d = date instanceof Date ? date : new Date(date);
  const formatter = createLocalTimeFormatter(String(timeZone || '').trim());
  return formatPartsWithFormatter(formatter, d);
}

export function getUtcDateKey(date) {
  const d = date instanceof Date ? date : new Date(date);
  return d.toISOString().slice(0, 10);
}

export function isValidUtcDate(value) {
  if (typeof value !== 'string') return false;
  const clean = value.trim();
  if (!UTC_DATE_RE.test(clean)) return false;
  const [y, m, d] = clean.split('-').map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === clean;
}

function shiftDateKey(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

function localPartsAsUtcMs(utcMs, timeZone, timeZoneCache = null) {
  const parts = getLocalTimeParts(new Date(utcMs), timeZone, timeZoneCache);
  const [y, m, d] = parts.dateKey.split('-').map(Number);
  const [h, min] = parts.hhmm.split(':').map(Number);
  return Date.UTC(y, m - 1, d, h, min, 0, 0);
}

/**
 * Resolves a local calendar date (YYYY-MM-DD) + wall-clock HH:MM in an IANA timeZone
 * to the exact UTC epoch millisecond when that reminder becomes due:
 * - Standard day: exact UTC instant of local HH:MM.
 * - DST fall-back (ambiguous local time): the earlier (first) occurrence.
 * - DST spring-forward (non-existent local time): the transition instant when local time jumps past HH:MM.
 */
function resolveLocalDateTimeToUtcMs(dateKey, hhmm, timeZone, timeZoneCache = null) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const [targetH, targetM] = hhmm.split(':').map(Number);
  const targetLocalMs = Date.UTC(year, month - 1, day, targetH, targetM, 0, 0);

  // Two-step fixed-point iteration converges on all standard days.
  let guess = targetLocalMs;
  for (let i = 0; i < 2; i += 1) {
    const offset = localPartsAsUtcMs(guess, timeZone, timeZoneCache) - guess;
    guess = targetLocalMs - offset;
  }

  if (localPartsAsUtcMs(guess, timeZone, timeZoneCache) === targetLocalMs) {
    // Check for DST fall-back (ambiguous time) and select the earlier occurrence.
    for (const shiftMs of [3_600_000, 1_800_000]) {
      const earlier = guess - shiftMs;
      if (localPartsAsUtcMs(earlier, timeZone, timeZoneCache) === targetLocalMs) {
        return earlier;
      }
    }
    return guess;
  }

  // DST spring-forward gap: binary search in 1-minute increments for the earliest UTC minute
  // whose local wall-clock time is >= targetLocalMs.
  let loMin = Math.floor((guess - 3 * 3_600_000) / 60_000);
  let hiMin = Math.ceil((guess + 3 * 3_600_000) / 60_000);
  while (loMin < hiMin) {
    const midMin = Math.floor((loMin + hiMin) / 2);
    if (localPartsAsUtcMs(midMin * 60_000, timeZone, timeZoneCache) >= targetLocalMs) {
      hiMin = midMin;
    } else {
      loMin = midMin + 1;
    }
  }
  return loMin * 60_000;
}

function getDueInstantForLocalDate(dateKey, hhmm, timeZone, timeZoneCache = null) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const localUtcMs = resolveLocalDateTimeToUtcMs(dateKey, hhmm, timeZone, timeZoneCache);
  // UTC+ early-morning guard: never fire a local date's reminder before 00:00 UTC of that date.
  const utcMidnightMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  const dueMs = Math.max(localUtcMs, utcMidnightMs);
  return {
    dueMs,
    dateKey,
    utcDate: getUtcDateKey(new Date(dueMs)),
  };
}

export function computeDailyJitterMinutes(endpointHash, targetUtcDate) {
  if (
    typeof endpointHash !== 'string' ||
    !endpointHash ||
    typeof targetUtcDate !== 'string' ||
    !targetUtcDate
  ) {
    return 0;
  }
  const input = `${endpointHash}:${targetUtcDate}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % MAX_JITTER_MINUTES;
}

export function computeNextDueAt({
  now = new Date(),
  time,
  timeZone,
  lastSentUtcDate = null,
  lastSentDate = null,
  lastPlayedUtcDate = null,
  windowMinutes = CATCHUP_WINDOW_MINUTES,
  strictFuture = false,
  timeZoneCache = null,
  endpointHash = null,
}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = nowDate.getTime();
  const todayLocal = getLocalTimeParts(nowDate, timeZone, timeZoneCache).dateKey;
  const windowMs = Math.max(0, Number(windowMinutes) || 0) * 60_000;

  for (let deltaDays = -1; deltaDays <= 3; deltaDays += 1) {
    const candidateDate = shiftDateKey(todayLocal, deltaDays);
    const { dueMs, dateKey, utcDate } = getDueInstantForLocalDate(
      candidateDate,
      time,
      timeZone,
      timeZoneCache
    );

    if (lastSentUtcDate) {
      if (lastSentUtcDate === utcDate) {
        continue;
      }
    } else if (lastSentDate && lastSentDate === dateKey) {
      continue;
    }
    if (lastPlayedUtcDate && lastPlayedUtcDate === utcDate) {
      continue;
    }

    const jitterMinutes = endpointHash ? computeDailyJitterMinutes(endpointHash, utcDate) : 0;
    const jitteredDueMs = dueMs + jitterMinutes * 60_000;

    if (
      strictFuture ? jitteredDueMs > nowMs : jitteredDueMs >= nowMs || nowMs - dueMs <= windowMs
    ) {
      return new Date(jitteredDueMs).toISOString();
    }
  }

  // Fallback: 24 hours from now (unreachable for valid HH:MM + IANA timezone)
  return new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();
}

export function computeFailureBackoffSeconds(nextConsecutiveFailures, retryAfterSeconds = null) {
  if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
    return Math.min(Math.ceil(retryAfterSeconds), MAX_RETRY_AFTER_SECONDS);
  }
  const idx = Math.max(
    0,
    Math.min(nextConsecutiveFailures - 1, FAILURE_BACKOFF_SECONDS.length - 1)
  );
  return FAILURE_BACKOFF_SECONDS[idx];
}

export function isDueInWindow(
  now,
  recordTime,
  timeZone,
  lastSentUtcDate,
  windowMinutes = CATCHUP_WINDOW_MINUTES,
  lastSentDate = null,
  timeZoneCache = null
) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = nowDate.getTime();
  const utcDate = getUtcDateKey(nowDate);
  if (typeof recordTime !== 'string' || !HHMM_RE.test(recordTime)) {
    return { due: false, dateKey: null, utcDate };
  }
  const todayLocal = getLocalTimeParts(nowDate, timeZone, timeZoneCache).dateKey;
  const windowMs = Math.max(0, Number(windowMinutes) || 0) * 60_000;

  for (const deltaDays of [0, -1]) {
    const candidateDate = shiftDateKey(todayLocal, deltaDays);
    const {
      dueMs,
      dateKey: deliveryDateKey,
      utcDate: deliveryUtcDate,
    } = getDueInstantForLocalDate(candidateDate, recordTime, timeZone, timeZoneCache);

    if (dueMs <= nowMs && nowMs - dueMs <= windowMs) {
      if (lastSentUtcDate) {
        if (lastSentUtcDate === deliveryUtcDate) {
          return { due: false, dateKey: deliveryDateKey, utcDate: deliveryUtcDate };
        }
      } else if (lastSentDate && lastSentDate === deliveryDateKey) {
        return { due: false, dateKey: deliveryDateKey, utcDate: deliveryUtcDate };
      }
      return { due: true, dateKey: deliveryDateKey, utcDate: deliveryUtcDate };
    }
  }

  return { due: false, dateKey: todayLocal, utcDate };
}

const NOTIFICATION_PAYLOADS = {
  en: {
    locale: 'en',
    title: 'Playmaker Daily Kickoff ⚽',
    body: "Today's 12 daily football puzzles are live before the 00:00 UTC reset.",
    url: '/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
  },
  es: {
    locale: 'es',
    title: 'Playmaker · Retos Diarios ⚽',
    body: 'Los 12 juegos diarios de fútbol ya están listos antes del reinicio 00:00 UTC.',
    url: '/es/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
  },
  pt: {
    locale: 'pt',
    title: 'Playmaker · Desafios Diários ⚽',
    body: 'Os 12 jogos diários de futebol já estão no ar antes do reinício às 00:00 UTC.',
    url: '/pt/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
  },
};

export function normalizeLocale(rawLocale) {
  if (typeof rawLocale !== 'string') return 'en';
  const base = rawLocale.trim().toLowerCase().split(/[-_]/)[0];
  return Object.prototype.hasOwnProperty.call(NOTIFICATION_PAYLOADS, base) ? base : 'en';
}

export function buildNotificationPayload(locale) {
  const normalized = normalizeLocale(locale);
  const entry = NOTIFICATION_PAYLOADS[normalized] || NOTIFICATION_PAYLOADS.en;
  return {
    locale: entry.locale,
    title: entry.title,
    body: entry.body,
    icon: '/assets/favicon-192.png',
    badge: '/assets/favicon-192.png',
    tag: 'playmaker-daily-reminder',
    url: entry.url,
  };
}

function getAllowedOrigins(env) {
  const allowed = (env?.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return allowed.length > 0 ? allowed : DEFAULT_ALLOWED_ORIGINS;
}

function isOriginAllowed(request, env) {
  const origin = (request.headers.get('Origin') || '').trim();
  if (!origin) return false;
  return getAllowedOrigins(env).includes(origin);
}

function isFetchSiteAllowed(request) {
  const fetchSite = (request.headers.get('Sec-Fetch-Site') || '').trim().toLowerCase();
  if (!fetchSite) return true;
  return fetchSite === 'same-site' || fetchSite === 'same-origin';
}

function getPlayedDedupeCache(deps) {
  if (deps && Object.prototype.hasOwnProperty.call(deps, 'cache')) {
    return deps.cache;
  }
  return typeof caches !== 'undefined' && caches?.default ? caches.default : null;
}

function buildPlayedCacheKey(endpointHash, utcDate) {
  return new Request(
    `https://push-cache.playmaker.best/api/push/played/${endpointHash}/${utcDate}`,
    { method: 'GET' }
  );
}

async function invalidatePlayedCache(playedCache, endpointHash, nowDate) {
  if (!playedCache || typeof playedCache.delete !== 'function') return;
  const todayUtc = getUtcDateKey(nowDate);
  const yesterdayUtc = shiftDateKey(todayUtc, -1);
  for (const utcDate of [todayUtc, yesterdayUtc]) {
    try {
      await playedCache.delete(buildPlayedCacheKey(endpointHash, utcDate));
    } catch {
      // Non-fatal if edge cache delete throws
    }
  }
}

function didStatementMutateRow(result) {
  if (!result || result.success === false) return false;
  if (result.meta && typeof result.meta.changes === 'number') {
    return result.meta.changes > 0;
  }
  return true;
}

function getCorsHeaders(request, env) {
  const origin = (request.headers.get('Origin') || '').trim();
  const allowlist = getAllowedOrigins(env);
  const allowOrigin = allowlist.includes(origin) ? origin : allowlist[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
}

function getClientIp(request) {
  const cfIp = (request.headers.get('CF-Connecting-IP') || '').trim();
  if (cfIp) return cfIp;
  const xff = (request.headers.get('X-Forwarded-For') || '').trim();
  if (xff) return xff.split(',')[0].trim() || 'unknown';
  return 'unknown';
}

function checkRateLimit(request, env, nowMs = Date.now()) {
  const maxRequests =
    Number.isFinite(Number(env?.RATE_LIMIT_MAX_REQUESTS)) &&
    Number(env?.RATE_LIMIT_MAX_REQUESTS) > 0
      ? Number(env.RATE_LIMIT_MAX_REQUESTS)
      : DEFAULT_RATE_LIMIT_MAX_REQUESTS;
  const windowMs =
    Number.isFinite(Number(env?.RATE_LIMIT_WINDOW_MS)) && Number(env?.RATE_LIMIT_WINDOW_MS) > 0
      ? Number(env.RATE_LIMIT_WINDOW_MS)
      : DEFAULT_RATE_LIMIT_WINDOW_MS;

  const ip = getClientIp(request);
  const windowStart = Math.floor(nowMs / windowMs) * windowMs;

  if (_rateLimitStore.size > 1000) {
    for (const [key, entry] of _rateLimitStore.entries()) {
      if (entry.windowStart < windowStart) _rateLimitStore.delete(key);
    }
  }

  const existing = _rateLimitStore.get(ip);
  if (!existing || existing.windowStart !== windowStart) {
    _rateLimitStore.set(ip, { windowStart, count: 1 });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= maxRequests) {
    const retryAfterSec = Math.max(1, Math.ceil((windowStart + windowMs - nowMs) / 1000));
    return { allowed: false, retryAfterSec };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function jsonResponse(body, status, corsHeaders, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders,
      ...extraHeaders,
    },
  });
}

export async function handleFetch(request, env, deps = {}) {
  const corsHeaders = getCorsHeaders(request, env);
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const url = new URL(request.url);
  if (request.method === 'GET' && url.pathname === '/api/push/health') {
    const deployedCommit = String(env?.DEPLOYED_COMMIT || '').trim() || 'unknown';
    return jsonResponse(
      { ok: true, service: 'playmaker-push-reminders', deployedCommit },
      200,
      corsHeaders
    );
  }

  if (request.method === 'GET' && url.pathname === '/api/push/config') {
    const publicKey = typeof env?.VAPID_PUBLIC_KEY === 'string' ? env.VAPID_PUBLIC_KEY.trim() : '';
    if (!publicKey) {
      return jsonResponse({ ok: false, error: 'vapid_not_configured' }, 503, corsHeaders);
    }
    return jsonResponse({ ok: true, vapidPublicKey: publicKey }, 200, corsHeaders, {
      'Cache-Control': 'public, max-age=300',
    });
  }

  const nowMs = typeof deps.now === 'function' ? deps.now() : Date.now();
  const logger = deps.logger || console;
  const dbErrorResponse = (err) => {
    logger.error(
      JSON.stringify({
        event: 'push_db_error',
        route: url.pathname,
        error: err?.name || 'Error',
      })
    );
    return jsonResponse({ ok: false, error: 'db_error' }, 503, corsHeaders);
  };

  if (
    request.method === 'POST' &&
    (url.pathname === '/api/push/subscribe' ||
      url.pathname === '/api/push/rotate' ||
      url.pathname === '/api/push/unsubscribe' ||
      url.pathname === '/api/push/played')
  ) {
    if (!isOriginAllowed(request, env)) {
      return jsonResponse({ ok: false, error: 'forbidden_origin' }, 403, corsHeaders);
    }
    if (!isFetchSiteAllowed(request)) {
      return jsonResponse({ ok: false, error: 'forbidden_fetch_site' }, 403, corsHeaders);
    }

    const rate = checkRateLimit(request, env, nowMs);
    if (!rate.allowed) {
      return jsonResponse({ ok: false, error: 'rate_limited' }, 429, corsHeaders, {
        'Retry-After': String(rate.retryAfterSec),
      });
    }

    if (!env?.PUSH_DB) {
      return jsonResponse({ ok: false, error: 'db_unavailable' }, 503, corsHeaders);
    }
  }

  if (request.method === 'POST' && url.pathname === '/api/push/subscribe') {
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'invalid_json' }, 400, corsHeaders);
    }

    const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim() : '';
    const p256dh = typeof body?.keys?.p256dh === 'string' ? body.keys.p256dh.trim() : '';
    const auth = typeof body?.keys?.auth === 'string' ? body.keys.auth.trim() : '';
    const time = typeof body?.time === 'string' ? body.time.trim() : '';
    const timeZone = typeof body?.timeZone === 'string' ? body.timeZone.trim() : '';
    const locale = normalizeLocale(body?.locale);
    const rawLastPlayedUtcDate = body?.lastPlayedUtcDate;
    let clientLastPlayedUtcDate = null;
    if (rawLastPlayedUtcDate !== undefined && rawLastPlayedUtcDate !== null) {
      if (typeof rawLastPlayedUtcDate !== 'string') {
        return jsonResponse({ ok: false, error: 'invalid_utc_date' }, 400, corsHeaders);
      }
      const trimmedLastPlayed = rawLastPlayedUtcDate.trim();
      if (trimmedLastPlayed) {
        if (!isValidUtcDate(trimmedLastPlayed)) {
          return jsonResponse({ ok: false, error: 'invalid_utc_date' }, 400, corsHeaders);
        }
        clientLastPlayedUtcDate = trimmedLastPlayed;
      }
    }

    if (!isValidPushEndpoint(endpoint) || !isValidP256dh(p256dh) || !isValidAuthSecret(auth)) {
      return jsonResponse({ ok: false, error: 'invalid_subscription' }, 400, corsHeaders);
    }
    if (!HHMM_RE.test(time)) {
      return jsonResponse({ ok: false, error: 'invalid_time' }, 400, corsHeaders);
    }
    if (!isValidTimeZone(timeZone)) {
      return jsonResponse({ ok: false, error: 'invalid_timezone' }, 400, corsHeaders);
    }

    const endpointHash = await hashPushEndpoint(endpoint);
    const nowDate = new Date(nowMs);
    const updatedAt = nowDate.toISOString();
    const todayUtcDate = getUtcDateKey(nowDate);

    let shouldInvalidatePlayedCache;
    try {
      const existing = await env.PUSH_DB.prepare(
        'SELECT last_sent_date, last_sent_utc_date, last_played_utc_date FROM push_subscriptions WHERE endpoint_hash = ?'
      )
        .bind(endpointHash)
        .first();
      const existingLastPlayedUtcDate =
        typeof existing?.last_played_utc_date === 'string' &&
        isValidUtcDate(existing.last_played_utc_date)
          ? existing.last_played_utc_date.trim()
          : existing?.last_played_utc_date || null;
      shouldInvalidatePlayedCache = !existing || existingLastPlayedUtcDate !== todayUtcDate;
      const mergedLastPlayedUtcDate =
        clientLastPlayedUtcDate && existingLastPlayedUtcDate
          ? clientLastPlayedUtcDate >= existingLastPlayedUtcDate
            ? clientLastPlayedUtcDate
            : existingLastPlayedUtcDate
          : clientLastPlayedUtcDate || existingLastPlayedUtcDate || null;
      const nextDueAt = computeNextDueAt({
        now: nowDate,
        time,
        timeZone,
        lastSentUtcDate: existing?.last_sent_utc_date || null,
        lastSentDate: existing?.last_sent_date || null,
        lastPlayedUtcDate: mergedLastPlayedUtcDate,
        strictFuture: !existing || mergedLastPlayedUtcDate === todayUtcDate,
        endpointHash,
      });

      // Store strictly anonymous subscription fields (zero PII), preserving existing delivery/play dates on updates.
      await env.PUSH_DB.prepare(
        `INSERT INTO push_subscriptions
          (endpoint_hash, endpoint, p256dh, auth, time, time_zone, locale, last_sent_date, last_played_utc_date, next_due_at, consecutive_failures, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 0, ?)
         ON CONFLICT(endpoint_hash) DO UPDATE SET
          endpoint = excluded.endpoint,
          p256dh = excluded.p256dh,
          auth = excluded.auth,
          time = excluded.time,
          time_zone = excluded.time_zone,
          locale = excluded.locale,
          last_played_utc_date = CASE
            WHEN excluded.last_played_utc_date IS NULL THEN push_subscriptions.last_played_utc_date
            WHEN push_subscriptions.last_played_utc_date IS NULL OR excluded.last_played_utc_date > push_subscriptions.last_played_utc_date THEN excluded.last_played_utc_date
            ELSE push_subscriptions.last_played_utc_date
          END,
          next_due_at = excluded.next_due_at,
          consecutive_failures = 0,
          updated_at = excluded.updated_at`
      )
        .bind(
          endpointHash,
          endpoint,
          p256dh,
          auth,
          time,
          timeZone,
          locale,
          mergedLastPlayedUtcDate,
          nextDueAt,
          updatedAt
        )
        .run();
    } catch (err) {
      return dbErrorResponse(err);
    }

    if (shouldInvalidatePlayedCache) {
      await invalidatePlayedCache(getPlayedDedupeCache(deps), endpointHash, nowDate);
    }

    return jsonResponse({ ok: true, time, timeZone, locale }, 200, corsHeaders);
  }

  if (request.method === 'POST' && url.pathname === '/api/push/rotate') {
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'invalid_json' }, 400, corsHeaders);
    }

    const oldEndpoint = typeof body?.oldEndpoint === 'string' ? body.oldEndpoint.trim() : '';
    const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim() : '';
    const p256dh = typeof body?.keys?.p256dh === 'string' ? body.keys.p256dh.trim() : '';
    const auth = typeof body?.keys?.auth === 'string' ? body.keys.auth.trim() : '';

    if (!isValidPushEndpoint(oldEndpoint)) {
      return jsonResponse({ ok: false, error: 'invalid_endpoint' }, 400, corsHeaders);
    }
    if (!isValidPushEndpoint(endpoint) || !isValidP256dh(p256dh) || !isValidAuthSecret(auth)) {
      return jsonResponse({ ok: false, error: 'invalid_subscription' }, 400, corsHeaders);
    }

    const oldHash = await hashPushEndpoint(oldEndpoint);
    const newHash = await hashPushEndpoint(endpoint);
    const updatedAt = new Date(nowMs).toISOString();

    try {
      const existing = await env.PUSH_DB.prepare(
        `SELECT time, time_zone, locale, last_sent_date, last_sent_utc_date, last_played_utc_date, next_due_at
         FROM push_subscriptions
         WHERE endpoint_hash = ?`
      )
        .bind(oldHash)
        .first();

      if (!existing) {
        return jsonResponse(
          { ok: false, error: 'subscription_not_found', found: false },
          404,
          corsHeaders
        );
      }

      const upsertStmt = env.PUSH_DB.prepare(
        `INSERT INTO push_subscriptions
          (endpoint_hash, endpoint, p256dh, auth, time, time_zone, locale, last_sent_date, last_sent_utc_date, last_played_utc_date, next_due_at, consecutive_failures, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
         ON CONFLICT(endpoint_hash) DO UPDATE SET
          endpoint = excluded.endpoint,
          p256dh = excluded.p256dh,
          auth = excluded.auth,
          time = excluded.time,
          time_zone = excluded.time_zone,
          locale = excluded.locale,
          last_sent_date = excluded.last_sent_date,
          last_sent_utc_date = excluded.last_sent_utc_date,
          last_played_utc_date = excluded.last_played_utc_date,
          next_due_at = excluded.next_due_at,
          consecutive_failures = 0,
          updated_at = excluded.updated_at`
      ).bind(
        newHash,
        endpoint,
        p256dh,
        auth,
        existing.time,
        existing.time_zone,
        normalizeLocale(existing.locale),
        existing.last_sent_date ?? null,
        existing.last_sent_utc_date ?? null,
        existing.last_played_utc_date ?? null,
        existing.next_due_at ?? null,
        updatedAt
      );

      if (oldHash !== newHash) {
        const deleteStmt = env.PUSH_DB.prepare(
          'DELETE FROM push_subscriptions WHERE endpoint_hash = ?'
        ).bind(oldHash);
        if (typeof env.PUSH_DB.batch === 'function') {
          await env.PUSH_DB.batch([upsertStmt, deleteStmt]);
        } else {
          await upsertStmt.run();
          await deleteStmt.run();
        }
      } else {
        await upsertStmt.run();
      }
    } catch (err) {
      return dbErrorResponse(err);
    }

    return jsonResponse({ ok: true, rotated: true }, 200, corsHeaders);
  }

  if (request.method === 'POST' && url.pathname === '/api/push/unsubscribe') {
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'invalid_json' }, 400, corsHeaders);
    }

    const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim() : '';
    if (!isValidPushEndpoint(endpoint)) {
      return jsonResponse({ ok: false, error: 'invalid_endpoint' }, 400, corsHeaders);
    }

    const endpointHash = await hashPushEndpoint(endpoint);
    try {
      await env.PUSH_DB.prepare('DELETE FROM push_subscriptions WHERE endpoint_hash = ?')
        .bind(endpointHash)
        .run();
    } catch (err) {
      return dbErrorResponse(err);
    }

    await invalidatePlayedCache(getPlayedDedupeCache(deps), endpointHash, new Date(nowMs));

    return jsonResponse({ ok: true }, 200, corsHeaders);
  }

  if (request.method === 'POST' && url.pathname === '/api/push/played') {
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'invalid_json' }, 400, corsHeaders);
    }

    const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim() : '';
    const utcDate = typeof body?.utcDate === 'string' ? body.utcDate.trim() : '';
    if (!isValidPushEndpoint(endpoint)) {
      return jsonResponse({ ok: false, error: 'invalid_endpoint' }, 400, corsHeaders);
    }
    if (!isValidUtcDate(utcDate)) {
      return jsonResponse({ ok: false, error: 'invalid_utc_date' }, 400, corsHeaders);
    }

    const endpointHash = await hashPushEndpoint(endpoint);
    const playedCache = getPlayedDedupeCache(deps);
    const cacheKey = playedCache ? buildPlayedCacheKey(endpointHash, utcDate) : null;

    if (playedCache && typeof playedCache.match === 'function') {
      try {
        const cached = await playedCache.match(cacheKey);
        if (cached) {
          return jsonResponse(
            { ok: true, utcDate, found: true, deduplicated: true },
            200,
            corsHeaders
          );
        }
      } catch {
        // Fail open to D1 if edge cache read throws
      }
    }

    const nowDate = new Date(nowMs);
    const updatedAt = nowDate.toISOString();
    let found;
    let updated = false;
    try {
      const existing = await env.PUSH_DB.prepare(
        'SELECT time, time_zone, last_sent_date, last_sent_utc_date FROM push_subscriptions WHERE endpoint_hash = ?'
      )
        .bind(endpointHash)
        .first();

      found = Boolean(existing);
      if (existing && HHMM_RE.test(existing.time) && isValidTimeZone(existing.time_zone)) {
        const nextDueAt = computeNextDueAt({
          now: nowDate,
          time: existing.time,
          timeZone: existing.time_zone,
          lastSentUtcDate: existing.last_sent_utc_date || null,
          lastSentDate: existing.last_sent_date || null,
          lastPlayedUtcDate: utcDate,
          endpointHash,
        });
        const result = await env.PUSH_DB.prepare(
          'UPDATE push_subscriptions SET last_played_utc_date = ?, next_due_at = ?, updated_at = ? WHERE endpoint_hash = ?'
        )
          .bind(utcDate, nextDueAt, updatedAt, endpointHash)
          .run();
        updated = result?.success !== false;
      } else if (existing) {
        const result = await env.PUSH_DB.prepare(
          'UPDATE push_subscriptions SET last_played_utc_date = ?, updated_at = ? WHERE endpoint_hash = ?'
        )
          .bind(utcDate, updatedAt, endpointHash)
          .run();
        updated = result?.success !== false;
      }
    } catch (err) {
      return dbErrorResponse(err);
    }

    if (found && updated && playedCache && typeof playedCache.put === 'function') {
      try {
        await playedCache.put(
          cacheKey,
          new Response('1', {
            status: 200,
            headers: { 'Cache-Control': `public, max-age=${PLAYED_CACHE_TTL_SECONDS}` },
          })
        );
      } catch {
        // Non-fatal if edge cache write throws
      }
    }

    return jsonResponse({ ok: true, utcDate, found }, 200, corsHeaders);
  }

  return jsonResponse({ ok: false, error: 'not_found' }, 404, corsHeaders);
}

export async function handleScheduled(event, env, deps = {}) {
  const now = new Date(event?.scheduledTime || Date.now());
  const sendPush = typeof deps.sendPush === 'function' ? deps.sendPush : sendWebPushNotification;
  const logger = deps.logger || console;
  const batchLimit = Math.min(
    MAX_DISPATCHES_PER_TICK,
    Number.isFinite(Number(deps.batchLimit)) && Number(deps.batchLimit) > 0
      ? Number(deps.batchLimit)
      : MAX_DISPATCHES_PER_TICK
  );
  const scanLimit = Math.max(
    batchLimit,
    Math.min(
      MAX_SCAN_ROWS_PER_TICK,
      Number.isFinite(Number(deps.scanLimit)) && Number(deps.scanLimit) > 0
        ? Math.floor(Number(deps.scanLimit))
        : MAX_SCAN_ROWS_PER_TICK
    )
  );
  const windowMinutes =
    Number.isFinite(Number(deps.windowMinutes)) && Number(deps.windowMinutes) >= 0
      ? Number(deps.windowMinutes)
      : CATCHUP_WINDOW_MINUTES;
  const concurrency = Math.max(
    1,
    Math.min(
      batchLimit,
      Number.isFinite(Number(deps.concurrency)) && Number(deps.concurrency) > 0
        ? Math.floor(Number(deps.concurrency))
        : DISPATCH_CONCURRENCY
    )
  );
  const pushTimeoutMs =
    Number.isFinite(Number(deps.pushTimeoutMs)) && Number(deps.pushTimeoutMs) > 0
      ? Number(deps.pushTimeoutMs)
      : DEFAULT_PUSH_TIMEOUT_MS;

  const vapid = {
    subject: env?.VAPID_SUBJECT || 'mailto:support@playmaker.best',
    publicKey: env?.VAPID_PUBLIC_KEY,
    privateKey: env?.VAPID_PRIVATE_KEY,
  };

  const stats = {
    checked: 0,
    due: 0,
    suppressed: 0,
    missed: 0,
    dispatched: 0,
    sent: 0,
    deleted: 0,
    failed: 0,
    checkpointFailures: 0,
  };
  if (!env?.PUSH_DB) {
    return stats;
  }

  const timeZoneCache = createTimeZoneCache(now);
  const nowIso = now.toISOString();
  const nowMs = now.getTime();
  const windowMs = Math.max(0, windowMinutes) * 60_000;
  const currentUtcDate = getUtcDateKey(now);
  const dueBatch = [];
  const seenHashes = new Set();

  const runBatchOrSequential = async (statements) => {
    if (typeof env.PUSH_DB.batch === 'function') {
      const results = await env.PUSH_DB.batch(statements);
      return Array.isArray(results) ? results : statements.map(() => ({ success: true }));
    }
    const results = [];
    for (const stmt of statements) {
      results.push(await stmt.run());
    }
    return results;
  };

  const flushStatements = async (statements, { retry = false, phase = 'checkpoint' } = {}) => {
    if (statements.length === 0) return { ok: true, results: [] };
    try {
      const results = await runBatchOrSequential(statements);
      const failedCount = results.filter((res) => res?.success === false).length;
      if (failedCount === 0) {
        return { ok: true, results };
      }
      if (!retry) {
        logger.error(
          JSON.stringify({
            event: 'push_db_checkpoint_error',
            phase,
            batch_size: statements.length,
            failed_count: failedCount,
            error: 'D1StatementFailed',
          })
        );
        return { ok: false, results };
      }
      throw new Error('D1StatementFailed');
    } catch (firstErr) {
      if (!retry) {
        logger.error(
          JSON.stringify({
            event: 'push_db_checkpoint_error',
            phase,
            batch_size: statements.length,
            error: firstErr?.name || 'Error',
          })
        );
        return { ok: false, results: statements.map(() => ({ success: false, error: firstErr })) };
      }

      // Retry batch once before falling back to per-statement writes.
      try {
        const retryResults = await runBatchOrSequential(statements);
        const retryFailedCount = retryResults.filter((res) => res?.success === false).length;
        if (retryFailedCount === 0) {
          return { ok: true, results: retryResults };
        }
        throw new Error('D1StatementFailed', { cause: firstErr });
      } catch (retryErr) {
        let failedCount = 0;
        let lastErr = retryErr;
        const fallbackResults = [];
        for (const stmt of statements) {
          try {
            const stmtRes = await stmt.run();
            if (stmtRes?.success === false) {
              failedCount += 1;
              lastErr = new Error('D1StatementFailed');
              fallbackResults.push({ ...stmtRes, success: false, error: lastErr });
            } else {
              fallbackResults.push(stmtRes);
            }
          } catch (stmtErr) {
            failedCount += 1;
            lastErr = stmtErr;
            fallbackResults.push({ success: false, error: stmtErr });
          }
        }
        if (failedCount > 0) {
          logger.error(
            JSON.stringify({
              event: 'push_db_checkpoint_error',
              phase,
              batch_size: statements.length,
              failed_count: failedCount,
              error: lastErr?.name || 'Error',
            })
          );
          return { ok: false, results: fallbackResults };
        }
        return { ok: true, results: fallbackResults };
      }
    }
  };

  let cursorNextDue = null;
  let cursorEndpointHash = null;

  for (let page = 0; page < MAX_SCAN_PAGES && dueBatch.length < batchLimit; page += 1) {
    const queryResult =
      cursorNextDue !== null && cursorEndpointHash !== null
        ? await env.PUSH_DB.prepare(
            `SELECT endpoint_hash, endpoint, p256dh, auth, time, time_zone, locale,
                    last_sent_date, last_sent_utc_date, last_played_utc_date,
                    next_due_at, consecutive_failures, updated_at
             FROM push_subscriptions
             WHERE next_due_at <= ?
               AND (next_due_at > ? OR (next_due_at = ? AND endpoint_hash > ?))
             ORDER BY next_due_at ASC, endpoint_hash ASC
             LIMIT ?`
          )
            .bind(nowIso, cursorNextDue, cursorNextDue, cursorEndpointHash, scanLimit)
            .all()
        : await env.PUSH_DB.prepare(
            `SELECT endpoint_hash, endpoint, p256dh, auth, time, time_zone, locale,
                    last_sent_date, last_sent_utc_date, last_played_utc_date,
                    next_due_at, consecutive_failures, updated_at
             FROM push_subscriptions
             WHERE next_due_at <= ?
             ORDER BY next_due_at ASC, endpoint_hash ASC
             LIMIT ?`
          )
            .bind(nowIso, scanLimit)
            .all();

    const rows = Array.isArray(queryResult?.results) ? queryResult.results : [];
    const preDispatchStatements = [];

    for (const row of rows) {
      if (dueBatch.length >= batchLimit) {
        break;
      }
      if (row?.endpoint_hash && seenHashes.has(row.endpoint_hash)) {
        continue;
      }
      if (row?.endpoint_hash) {
        seenHashes.add(row.endpoint_hash);
      }

      stats.checked += 1;
      if (
        !row?.endpoint_hash ||
        !isValidPushEndpoint(row.endpoint) ||
        !isValidP256dh(row.p256dh) ||
        !isValidAuthSecret(row.auth) ||
        !isValidTimeZone(row.time_zone, timeZoneCache) ||
        !HHMM_RE.test(row.time)
      ) {
        if (row?.endpoint_hash) {
          preDispatchStatements.push(
            env.PUSH_DB.prepare(
              'DELETE FROM push_subscriptions WHERE endpoint_hash = ? AND updated_at = ?'
            ).bind(row.endpoint_hash, row.updated_at)
          );
          stats.deleted += 1;
        }
        continue;
      }

      const consecutiveFailures = Number(row.consecutive_failures) || 0;
      const lastSentUtcDate = row.last_sent_utc_date || null;
      const lastSentDate = row.last_sent_date || null;
      const lastPlayedUtcDate = row.last_played_utc_date || null;
      const check = isDueInWindow(
        now,
        row.time,
        row.time_zone,
        lastSentUtcDate,
        windowMinutes,
        lastSentDate,
        timeZoneCache
      );

      let deliveryDateKey = check.dateKey;
      let deliveryUtcDate = check.utcDate;
      let shouldDispatch = check.due;

      // Rows in retry backoff (consecutive_failures > 0) were already due when they failed;
      // honor their backoff next_due_at while the UTC puzzle date is still active and its due
      // instant has already passed (handling UTC+ subscribers after local midnight).
      if (!shouldDispatch && consecutiveFailures > 0) {
        const todayLocal = getLocalTimeParts(now, row.time_zone, timeZoneCache).dateKey;
        for (const deltaDays of [0, -1, 1]) {
          const candidateDate = shiftDateKey(todayLocal, deltaDays);
          const { dueMs, dateKey, utcDate } = getDueInstantForLocalDate(
            candidateDate,
            row.time,
            row.time_zone,
            timeZoneCache
          );
          if (utcDate === currentUtcDate && dueMs <= nowMs) {
            const alreadySentToday = lastSentUtcDate
              ? lastSentUtcDate === utcDate
              : Boolean(lastSentDate && lastSentDate === dateKey);
            if (!alreadySentToday) {
              deliveryDateKey = dateKey;
              deliveryUtcDate = utcDate;
              shouldDispatch = true;
            }
            break;
          }
        }
      }

      if (!shouldDispatch) {
        // Check if this row missed its 90-minute catch-up window and emit a structured warning.
        const todayLocal = getLocalTimeParts(now, row.time_zone, timeZoneCache).dateKey;
        const rowNextDueMs = Date.parse(row.next_due_at || '');
        for (const deltaDays of [0, -1]) {
          const candidateDate = shiftDateKey(todayLocal, deltaDays);
          const { dueMs, dateKey, utcDate } = getDueInstantForLocalDate(
            candidateDate,
            row.time,
            row.time_zone,
            timeZoneCache
          );
          if (dueMs <= nowMs && nowMs - dueMs > windowMs) {
            const alreadySent = lastSentUtcDate
              ? lastSentUtcDate === utcDate
              : Boolean(lastSentDate && lastSentDate === dateKey);
            const alreadyPlayed = Boolean(lastPlayedUtcDate && lastPlayedUtcDate === utcDate);
            const scheduledForSlot = Number.isFinite(rowNextDueMs)
              ? rowNextDueMs >= dueMs && rowNextDueMs <= dueMs + windowMs
              : false;
            if (
              !alreadySent &&
              !alreadyPlayed &&
              (scheduledForSlot || utcDate === currentUtcDate)
            ) {
              stats.missed += 1;
              if (typeof logger.warn === 'function') {
                logger.warn(
                  JSON.stringify({
                    event: 'push_catchup_window_missed',
                    endpoint_hash: row.endpoint_hash,
                    utc_date: utcDate,
                    elapsed_minutes: Math.floor((nowMs - dueMs) / 60_000),
                    window_minutes: windowMinutes,
                    consecutive_failures: consecutiveFailures,
                  })
                );
              }
              break;
            }
          }
        }

        // Backfilled, expired, or stale next_due_at row that is not due right now:
        // reset consecutive_failures and normalize next_due_at so it exits the immediate queue.
        const normalizedNextDue = computeNextDueAt({
          now,
          time: row.time,
          timeZone: row.time_zone,
          lastSentUtcDate,
          lastSentDate,
          lastPlayedUtcDate,
          windowMinutes,
          strictFuture: true,
          timeZoneCache,
          endpointHash: row.endpoint_hash,
        });
        preDispatchStatements.push(
          env.PUSH_DB.prepare(
            'UPDATE push_subscriptions SET consecutive_failures = 0, next_due_at = ?, updated_at = ? WHERE endpoint_hash = ? AND updated_at = ?'
          ).bind(normalizedNextDue, nowIso, row.endpoint_hash, row.updated_at)
        );
        continue;
      }

      if (lastPlayedUtcDate && lastPlayedUtcDate === deliveryUtcDate) {
        stats.suppressed += 1;
        const nextDueAfterPlay = computeNextDueAt({
          now,
          time: row.time,
          timeZone: row.time_zone,
          lastSentUtcDate,
          lastSentDate,
          lastPlayedUtcDate: deliveryUtcDate,
          windowMinutes,
          timeZoneCache,
          endpointHash: row.endpoint_hash,
        });
        preDispatchStatements.push(
          env.PUSH_DB.prepare(
            'UPDATE push_subscriptions SET consecutive_failures = 0, next_due_at = ?, updated_at = ? WHERE endpoint_hash = ? AND updated_at = ?'
          ).bind(nextDueAfterPlay, nowIso, row.endpoint_hash, row.updated_at)
        );
        continue;
      }

      stats.due += 1;
      dueBatch.push({
        row,
        dateKey: deliveryDateKey,
        utcDate: deliveryUtcDate,
        consecutiveFailures,
      });
    }

    const preFlush = await flushStatements(preDispatchStatements, {
      retry: true,
      phase: 'pre_dispatch',
    });

    if (rows.length > 0) {
      const lastRow = rows[rows.length - 1];
      cursorNextDue = lastRow?.next_due_at ?? null;
      cursorEndpointHash = lastRow?.endpoint_hash ?? null;
    }

    if (
      dueBatch.length >= batchLimit ||
      rows.length < scanLimit ||
      !preFlush.ok ||
      cursorNextDue === null ||
      cursorEndpointHash === null
    ) {
      break;
    }
  }

  if (dueBatch.length === 0) {
    return stats;
  }

  const vapidContext = createVapidContext({
    ...vapid,
    nowSec: Math.floor(nowMs / 1000),
  });

  const scheduleFailureUpdate = (
    statementEntries,
    row,
    consecutiveFailures,
    status,
    retryAfterSeconds,
    errorName = null
  ) => {
    const nextFailures = consecutiveFailures + 1;
    const isPermanentClientError = PERMANENT_CLIENT_ERROR_STATUSES.has(status);
    const shouldDelete =
      nextFailures >= MAX_CONSECUTIVE_FAILURES ||
      (isPermanentClientError && nextFailures >= MAX_PERMANENT_CLIENT_ERROR_FAILURES);

    const logPayload = {
      event: errorName ? 'push_dispatch_error' : 'push_dispatch_failed',
      endpoint_hash: row.endpoint_hash,
      status,
      consecutive_failures: nextFailures,
    };
    if (errorName) logPayload.error = errorName;
    logger.error(JSON.stringify(logPayload));
    stats.failed += 1;

    if (shouldDelete) {
      statementEntries.push({
        statement: env.PUSH_DB.prepare(
          'DELETE FROM push_subscriptions WHERE endpoint_hash = ? AND updated_at = ?'
        ).bind(row.endpoint_hash, nowIso),
        kind: 'delete',
        endpointHash: row.endpoint_hash,
      });
      stats.deleted += 1;
    } else {
      const backoffSec = computeFailureBackoffSeconds(nextFailures, retryAfterSeconds);
      const backoffNextDue = new Date(nowMs + backoffSec * 1000).toISOString();
      statementEntries.push({
        statement: env.PUSH_DB.prepare(
          'UPDATE push_subscriptions SET consecutive_failures = ?, next_due_at = ?, updated_at = ? WHERE endpoint_hash = ? AND updated_at = ?'
        ).bind(nextFailures, backoffNextDue, nowIso, row.endpoint_hash, nowIso),
        kind: 'backoff',
        endpointHash: row.endpoint_hash,
      });
    }
  };

  for (let i = 0; i < dueBatch.length; i += concurrency) {
    const chunk = dueBatch.slice(i, i + concurrency).map((item) => ({
      ...item,
      claimedNextDue: computeNextDueAt({
        now,
        time: item.row.time,
        timeZone: item.row.time_zone,
        lastSentUtcDate: item.utcDate,
        lastSentDate: item.dateKey,
        lastPlayedUtcDate: item.row.last_played_utc_date || null,
        windowMinutes,
        timeZoneCache,
        endpointHash: item.row.endpoint_hash,
      }),
    }));

    // Pre-claim this chunk in D1 by advancing next_due_at to the next day's due time
    // before calling sendPush so transient post-send checkpoint errors never duplicate pushes.
    // Guard with CAS predicates so overlapping cron ticks or concurrent schedule edits never collide.
    const preClaimStatements = chunk.map(({ row, claimedNextDue }) =>
      env.PUSH_DB.prepare(
        'UPDATE push_subscriptions SET next_due_at = ?, updated_at = ? WHERE endpoint_hash = ? AND next_due_at = ? AND updated_at = ?'
      ).bind(claimedNextDue, nowIso, row.endpoint_hash, row.next_due_at, row.updated_at)
    );
    const preClaimFlush = await flushStatements(preClaimStatements, {
      retry: false,
      phase: 'pre_claim',
    });
    if (!preClaimFlush.ok) {
      continue;
    }

    const claimedChunk = chunk.filter((_, idx) =>
      didStatementMutateRow(preClaimFlush.results[idx])
    );
    if (claimedChunk.length === 0) {
      continue;
    }

    const chunkResults = await Promise.all(
      claimedChunk.map(async ({ row, dateKey, utcDate, consecutiveFailures, claimedNextDue }) => {
        const payload = buildNotificationPayload(row.locale);
        stats.dispatched += 1;
        try {
          const result = await sendPush({
            subscription: {
              endpoint: row.endpoint,
              keys: { p256dh: row.p256dh, auth: row.auth },
            },
            payload,
            vapid,
            vapidContext,
            timeoutMs: pushTimeoutMs,
            nowMs,
          });
          return {
            row,
            dateKey,
            utcDate,
            consecutiveFailures,
            claimedNextDue,
            result,
            error: null,
          };
        } catch (err) {
          return {
            row,
            dateKey,
            utcDate,
            consecutiveFailures,
            claimedNextDue,
            result: null,
            error: err,
          };
        }
      })
    );

    const chunkStatementEntries = [];
    for (const {
      row,
      dateKey,
      utcDate,
      consecutiveFailures,
      claimedNextDue,
      result,
      error,
    } of chunkResults) {
      if (error) {
        scheduleFailureUpdate(
          chunkStatementEntries,
          row,
          consecutiveFailures,
          0,
          null,
          error?.name || 'Error'
        );
      } else if (result && (result.status === 404 || result.status === 410)) {
        chunkStatementEntries.push({
          statement: env.PUSH_DB.prepare(
            'DELETE FROM push_subscriptions WHERE endpoint_hash = ? AND updated_at = ?'
          ).bind(row.endpoint_hash, nowIso),
          kind: 'delete',
          endpointHash: row.endpoint_hash,
        });
        stats.deleted += 1;
      } else if (result && result.ok) {
        chunkStatementEntries.push({
          statement: env.PUSH_DB.prepare(
            'UPDATE push_subscriptions SET last_sent_date = ?, last_sent_utc_date = ?, consecutive_failures = 0, next_due_at = ?, updated_at = ? WHERE endpoint_hash = ? AND updated_at = ?'
          ).bind(dateKey, utcDate, claimedNextDue, nowIso, row.endpoint_hash, nowIso),
          kind: 'sent',
          endpointHash: row.endpoint_hash,
        });
        stats.sent += 1;
      } else {
        const status = result ? result.status : 0;
        scheduleFailureUpdate(
          chunkStatementEntries,
          row,
          consecutiveFailures,
          status,
          result?.retryAfterSeconds ?? null
        );
      }
    }

    const postSendFlush = await flushStatements(
      chunkStatementEntries.map((entry) => entry.statement),
      { retry: true, phase: 'post_send' }
    );

    if (!postSendFlush.ok) {
      for (let idx = 0; idx < chunkStatementEntries.length; idx += 1) {
        const entry = chunkStatementEntries[idx];
        const stmtResult = postSendFlush.results[idx];
        if (stmtResult && stmtResult.success !== false) {
          continue;
        }
        if (entry.kind === 'backoff' || entry.kind === 'delete') {
          let recovered = false;
          let finalErr = stmtResult?.error || null;
          try {
            const retryRes = await entry.statement.run();
            if (retryRes && retryRes.success !== false) {
              recovered = true;
            }
          } catch (retryErr) {
            finalErr = retryErr;
          }
          if (!recovered) {
            stats.checkpointFailures += 1;
            logger.error(
              JSON.stringify({
                event: 'push_post_send_checkpoint_failed',
                endpoint_hash: entry.endpointHash,
                action: entry.kind,
                error: finalErr?.name || 'Error',
              })
            );
          }
        } else {
          stats.checkpointFailures += 1;
        }
      }
    }
  }

  return stats;
}

export default {
  fetch: handleFetch,
  scheduled: handleScheduled,
};
