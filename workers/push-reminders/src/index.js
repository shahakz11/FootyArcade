// Playmaker Stateless Daily Web Push Reminders Worker (Cloudflare Workers + D1 + 15-min Cron)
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
export const DISPATCH_CONCURRENCY = 5;
export const CATCHUP_WINDOW_MINUTES = 90;
export const DEFAULT_RATE_LIMIT_MAX_REQUESTS = 20;
export const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
const D1_PAGE_SIZE = 200;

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
  const nowMs = nowDate instanceof Date ? nowDate.getTime() : null;
  const validByTz = new Map();
  const formatterByTz = new Map();
  const localNowByTz = new Map();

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
    const isNow = nowMs !== null && d.getTime() === nowMs;
    if (isNow && localNowByTz.has(clean)) {
      return localNowByTz.get(clean);
    }
    let formatter = formatterByTz.get(clean);
    if (!formatter) {
      formatter = createLocalTimeFormatter(clean);
      formatterByTz.set(clean, formatter);
      validByTz.set(clean, true);
    }
    const result = formatPartsWithFormatter(formatter, d);
    if (isNow) {
      localNowByTz.set(clean, result);
    }
    return result;
  }

  return {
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
  const utcDate = getUtcDateKey(nowDate);
  if (typeof recordTime !== 'string' || !HHMM_RE.test(recordTime)) {
    return { due: false, dateKey: null, utcDate };
  }
  const [targetH, targetM] = recordTime.split(':').map(Number);
  const targetMinutes = targetH * 60 + targetM;
  const current = getLocalTimeParts(nowDate, timeZone, timeZoneCache);
  const utcMinutesOfDay = nowDate.getUTCHours() * 60 + nowDate.getUTCMinutes();

  // UTC+ early-morning guard: if local calendar date is ahead of the active UTC puzzle day,
  // wait until the 00:00 UTC puzzle rollover before firing the new day's reminder.
  if (current.dateKey > utcDate) {
    return { due: false, dateKey: current.dateKey, utcDate };
  }

  let deltaMinutes = current.minutesOfDay - targetMinutes;
  let deliveryDateKey = current.dateKey;
  let deliveryUtcDate = utcDate;

  if (deltaMinutes < 0) {
    const wrappedDelta = 1440 - targetMinutes + current.minutesOfDay;
    if (wrappedDelta <= windowMinutes) {
      deltaMinutes = wrappedDelta;
      // Reminder belonged to the previous local/UTC date before midnight rollover
      const prevDate = new Date(nowDate.getTime() - (wrappedDelta + 1) * 60_000);
      deliveryDateKey = getLocalTimeParts(prevDate, timeZone, timeZoneCache).dateKey;
      deliveryUtcDate = getUtcDateKey(prevDate);
    } else {
      return { due: false, dateKey: current.dateKey, utcDate };
    }
  }

  const isInStandardWindow = deltaMinutes >= 0 && deltaMinutes <= windowMinutes;
  // Right after 00:00 UTC rollover, catch up UTC+ early-morning reminders whose target time
  // already passed earlier the same local morning before the new UTC puzzle went live.
  const isUtcPlusRolloverCatchup =
    deltaMinutes >= 0 && current.dateKey === utcDate && utcMinutesOfDay <= windowMinutes;

  if (!isInStandardWindow && !isUtcPlusRolloverCatchup) {
    return { due: false, dateKey: deliveryDateKey, utcDate: deliveryUtcDate };
  }
  if (lastSentUtcDate) {
    if (lastSentUtcDate === deliveryUtcDate) {
      return { due: false, dateKey: deliveryDateKey, utcDate: deliveryUtcDate };
    }
  } else if (lastSentDate && lastSentDate === deliveryDateKey) {
    return { due: false, dateKey: deliveryDateKey, utcDate: deliveryUtcDate };
  }
  return { due: true, dateKey: deliveryDateKey, utcDate: deliveryUtcDate };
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
    return jsonResponse({ ok: true, service: 'playmaker-push-reminders' }, 200, corsHeaders);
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

  if (
    request.method === 'POST' &&
    (url.pathname === '/api/push/subscribe' ||
      url.pathname === '/api/push/unsubscribe' ||
      url.pathname === '/api/push/played')
  ) {
    if (!isOriginAllowed(request, env)) {
      return jsonResponse({ ok: false, error: 'forbidden_origin' }, 403, corsHeaders);
    }

    const nowMs = typeof deps.now === 'function' ? deps.now() : Date.now();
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
    const updatedAt = new Date().toISOString();

    // Store strictly anonymous subscription fields (zero PII), preserving existing last_sent_date on updates.
    await env.PUSH_DB.prepare(
      `INSERT INTO push_subscriptions
        (endpoint_hash, endpoint, p256dh, auth, time, time_zone, locale, last_sent_date, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)
       ON CONFLICT(endpoint_hash) DO UPDATE SET
        endpoint = excluded.endpoint,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        time = excluded.time,
        time_zone = excluded.time_zone,
        locale = excluded.locale,
        updated_at = excluded.updated_at`
    )
      .bind(endpointHash, endpoint, p256dh, auth, time, timeZone, locale, updatedAt)
      .run();

    return jsonResponse({ ok: true, time, timeZone, locale }, 200, corsHeaders);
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
    await env.PUSH_DB.prepare('DELETE FROM push_subscriptions WHERE endpoint_hash = ?')
      .bind(endpointHash)
      .run();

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
    const updatedAt = new Date().toISOString();
    await env.PUSH_DB.prepare(
      'UPDATE push_subscriptions SET last_played_utc_date = ?, updated_at = ? WHERE endpoint_hash = ?'
    )
      .bind(utcDate, updatedAt, endpointHash)
      .run();

    return jsonResponse({ ok: true, utcDate }, 200, corsHeaders);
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
    dispatched: 0,
    sent: 0,
    deleted: 0,
    failed: 0,
  };
  if (!env?.PUSH_DB) {
    return stats;
  }

  const timeZoneCache = createTimeZoneCache(now);
  const activeUtcDate = getUtcDateKey(now);
  const utcMinutesOfDay = now.getUTCHours() * 60 + now.getUTCMinutes();
  // Outside the UTC midnight rollover catch-up edge, deliveryUtcDate is always activeUtcDate,
  // so rows already sent or played for activeUtcDate can be skipped directly in D1.
  const canPreFilterActiveUtcDate = utcMinutesOfDay > windowMinutes + 1;

  const dueBatch = [];
  let offset = 0;

  while (dueBatch.length < batchLimit) {
    const queryResult = canPreFilterActiveUtcDate
      ? await env.PUSH_DB.prepare(
          `SELECT endpoint_hash, endpoint, p256dh, auth, time, time_zone, locale,
                  last_sent_date, last_sent_utc_date, last_played_utc_date
           FROM push_subscriptions
           WHERE (last_sent_utc_date IS NULL OR last_sent_utc_date != ?)
             AND (last_sent_utc_date IS NOT NULL OR last_sent_date IS NULL OR last_sent_date != ?)
             AND (last_played_utc_date IS NULL OR last_played_utc_date != ?)
           ORDER BY updated_at ASC, endpoint_hash ASC
           LIMIT ? OFFSET ?`
        )
          .bind(activeUtcDate, activeUtcDate, activeUtcDate, D1_PAGE_SIZE, offset)
          .all()
      : await env.PUSH_DB.prepare(
          `SELECT endpoint_hash, endpoint, p256dh, auth, time, time_zone, locale,
                  last_sent_date, last_sent_utc_date, last_played_utc_date
           FROM push_subscriptions
           ORDER BY updated_at ASC, endpoint_hash ASC
           LIMIT ? OFFSET ?`
        )
          .bind(D1_PAGE_SIZE, offset)
          .all();

    const rows = Array.isArray(queryResult?.results) ? queryResult.results : [];
    if (rows.length === 0) break;

    for (const row of rows) {
      stats.checked += 1;
      if (!row?.endpoint_hash || !isValidTimeZone(row.time_zone, timeZoneCache)) {
        continue;
      }

      const check = isDueInWindow(
        now,
        row.time,
        row.time_zone,
        row.last_sent_utc_date || null,
        windowMinutes,
        row.last_sent_date || null,
        timeZoneCache
      );
      if (!check.due) continue;

      if (
        !isValidPushEndpoint(row.endpoint) ||
        !isValidP256dh(row.p256dh) ||
        !isValidAuthSecret(row.auth)
      ) {
        continue;
      }

      if (row.last_played_utc_date && row.last_played_utc_date === check.utcDate) {
        stats.suppressed += 1;
        continue;
      }

      stats.due += 1;
      dueBatch.push({ row, dateKey: check.dateKey, utcDate: check.utcDate });
      if (dueBatch.length >= batchLimit) break;
    }

    if (rows.length < D1_PAGE_SIZE) break;
    offset += rows.length;
  }

  if (dueBatch.length === 0) {
    return stats;
  }

  const vapidContext = createVapidContext({
    ...vapid,
    nowSec: Math.floor(now.getTime() / 1000),
  });
  const updatedAt = now.toISOString();

  for (let i = 0; i < dueBatch.length; i += concurrency) {
    const chunk = dueBatch.slice(i, i + concurrency);
    const chunkResults = await Promise.all(
      chunk.map(async ({ row, dateKey, utcDate }) => {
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
          });
          return { row, dateKey, utcDate, result, error: null };
        } catch (err) {
          return { row, dateKey, utcDate, result: null, error: err };
        }
      })
    );

    const chunkStatements = [];
    for (const { row, dateKey, utcDate, result, error } of chunkResults) {
      if (error) {
        logger.error(
          JSON.stringify({
            event: 'push_dispatch_error',
            endpoint_hash: row.endpoint_hash,
            status: 0,
            error: error?.name || 'Error',
          })
        );
        stats.failed += 1;
      } else if (result && (result.status === 404 || result.status === 410)) {
        chunkStatements.push(
          env.PUSH_DB.prepare('DELETE FROM push_subscriptions WHERE endpoint_hash = ?').bind(
            row.endpoint_hash
          )
        );
        stats.deleted += 1;
      } else if (result && result.ok) {
        chunkStatements.push(
          env.PUSH_DB.prepare(
            'UPDATE push_subscriptions SET last_sent_date = ?, last_sent_utc_date = ?, updated_at = ? WHERE endpoint_hash = ?'
          ).bind(dateKey, utcDate, updatedAt, row.endpoint_hash)
        );
        stats.sent += 1;
      } else {
        const status = result ? result.status : 0;
        logger.error(
          JSON.stringify({
            event: 'push_dispatch_failed',
            endpoint_hash: row.endpoint_hash,
            status,
          })
        );
        stats.failed += 1;
      }
    }

    if (chunkStatements.length > 0) {
      try {
        if (typeof env.PUSH_DB.batch === 'function') {
          await env.PUSH_DB.batch(chunkStatements);
        } else {
          for (const stmt of chunkStatements) {
            await stmt.run();
          }
        }
      } catch (err) {
        logger.error(
          JSON.stringify({
            event: 'push_db_checkpoint_error',
            batch_size: chunkStatements.length,
            error: err?.name || 'Error',
          })
        );
      }
    }
  }

  return stats;
}

export default {
  fetch: handleFetch,
  scheduled: handleScheduled,
};
