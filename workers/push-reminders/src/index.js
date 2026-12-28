// Playmaker Stateless Daily Web Push Reminders Worker (Cloudflare Workers + KV + Cron)
// Zero-PII design: stores only anonymous push endpoint, keys, local HH:MM, IANA timezone, and locale.

import { sendWebPushNotification } from './vapid.js';

const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const SUB_PREFIX = 'sub:';
const DEFAULT_ALLOWED_ORIGINS = ['https://playmaker.best', 'https://www.playmaker.best'];

export function isValidTimeZone(tz) {
  if (typeof tz !== 'string' || !tz.trim() || tz.length > 80) return false;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

export function isValidPushEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || !endpoint.trim() || endpoint.length > 2048) return false;
  try {
    const u = new URL(endpoint.trim());
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function subscriptionStorageKey(endpoint) {
  const bytes = new TextEncoder().encode(String(endpoint || '').trim());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${SUB_PREFIX}${hex}`;
}

export function getLocalTimeParts(date, timeZone) {
  const d = date instanceof Date ? date : new Date(date);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour || '00';
  const minute = map.minute || '00';
  return {
    hhmm: `${hour}:${minute}`,
    dateKey: `${map.year}-${map.month}-${map.day}`,
  };
}

export function normalizeLocale(raw) {
  const lower = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (lower === 'es' || lower.startsWith('es-') || lower.startsWith('es_')) return 'es';
  if (lower === 'pt' || lower.startsWith('pt-') || lower.startsWith('pt_')) return 'pt';
  return 'en';
}

export function buildNotificationPayload(locale) {
  const lang = normalizeLocale(locale);
  if (lang === 'es') {
    return {
      locale: 'es',
      title: 'Playmaker · Retos Diarios ⚽',
      body: 'Los 12 juegos diarios de fútbol ya están listos antes del reinicio 00:00 UTC.',
      icon: '/assets/favicon-192.png',
      badge: '/assets/favicon-192.png',
      tag: 'playmaker-daily-reminder',
      url: '/es/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
    };
  }
  if (lang === 'pt') {
    return {
      locale: 'pt',
      title: 'Playmaker · Desafios Diários ⚽',
      body: 'Os 12 jogos diários de futebol já estão no ar antes do reinício às 00:00 UTC.',
      icon: '/assets/favicon-192.png',
      badge: '/assets/favicon-192.png',
      tag: 'playmaker-daily-reminder',
      url: '/pt/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
    };
  }
  return {
    locale: 'en',
    title: 'Playmaker Daily Kickoff ⚽',
    body: "Today's 12 daily football puzzles are live before the 00:00 UTC reset.",
    icon: '/assets/favicon-192.png',
    badge: '/assets/favicon-192.png',
    tag: 'playmaker-daily-reminder',
    url: '/?utm_source=web_push&utm_medium=retention&utm_campaign=daily_reminder&utm_content=push',
  };
}

function getCorsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env?.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowlist = allowed.length > 0 ? allowed : DEFAULT_ALLOWED_ORIGINS;
  const allowOrigin = allowlist.includes(origin) ? origin : allowlist[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
}

function jsonResponse(body, status, corsHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders,
    },
  });
}

export async function handleFetch(request, env) {
  const corsHeaders = getCorsHeaders(request, env);
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const url = new URL(request.url);
  if (request.method === 'GET' && url.pathname === '/api/push/health') {
    return jsonResponse({ ok: true, service: 'playmaker-push-reminders' }, 200, corsHeaders);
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

    if (!isValidPushEndpoint(endpoint) || !p256dh || !auth) {
      return jsonResponse({ ok: false, error: 'invalid_subscription' }, 400, corsHeaders);
    }
    if (!HHMM_RE.test(time)) {
      return jsonResponse({ ok: false, error: 'invalid_time' }, 400, corsHeaders);
    }
    if (!isValidTimeZone(timeZone)) {
      return jsonResponse({ ok: false, error: 'invalid_timezone' }, 400, corsHeaders);
    }

    const storageKey = await subscriptionStorageKey(endpoint);
    const existingRaw = await env.PUSH_SUBSCRIPTIONS.get(storageKey);
    let lastSentDate = null;
    if (existingRaw) {
      try {
        lastSentDate = JSON.parse(existingRaw)?.lastSentDate || null;
      } catch {
        lastSentDate = null;
      }
    }

    // Store strictly anonymous subscription fields (zero PII)
    const record = {
      endpoint,
      keys: { p256dh, auth },
      time,
      timeZone,
      locale,
      lastSentDate,
      updatedAt: new Date().toISOString(),
    };
    await env.PUSH_SUBSCRIPTIONS.put(storageKey, JSON.stringify(record));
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

    const storageKey = await subscriptionStorageKey(endpoint);
    await env.PUSH_SUBSCRIPTIONS.delete(storageKey);
    return jsonResponse({ ok: true }, 200, corsHeaders);
  }

  return jsonResponse({ ok: false, error: 'not_found' }, 404, corsHeaders);
}

export async function handleScheduled(event, env, deps = {}) {
  const now = new Date(event?.scheduledTime || Date.now());
  const sendPush = typeof deps.sendPush === 'function' ? deps.sendPush : sendWebPushNotification;
  const vapid = {
    subject: env.VAPID_SUBJECT || 'mailto:support@playmaker.best',
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
  };

  let cursor = undefined;
  const stats = { checked: 0, sent: 0, deleted: 0, failed: 0 };

  do {
    const page = await env.PUSH_SUBSCRIPTIONS.list({ prefix: SUB_PREFIX, cursor });
    for (const keyInfo of page.keys || []) {
      const raw = await env.PUSH_SUBSCRIPTIONS.get(keyInfo.name);
      if (!raw) continue;
      let record;
      try {
        record = JSON.parse(raw);
      } catch {
        continue;
      }
      stats.checked += 1;

      if (
        !record?.endpoint ||
        !record?.keys?.p256dh ||
        !record?.keys?.auth ||
        !isValidTimeZone(record.timeZone)
      ) {
        continue;
      }

      const { hhmm, dateKey } = getLocalTimeParts(now, record.timeZone);
      if (hhmm !== record.time || record.lastSentDate === dateKey) {
        continue;
      }

      const payload = buildNotificationPayload(record.locale);
      try {
        const result = await sendPush({
          subscription: { endpoint: record.endpoint, keys: record.keys },
          payload,
          vapid,
        });
        if (result && (result.status === 404 || result.status === 410)) {
          await env.PUSH_SUBSCRIPTIONS.delete(keyInfo.name);
          stats.deleted += 1;
        } else if (result && result.ok) {
          record.lastSentDate = dateKey;
          await env.PUSH_SUBSCRIPTIONS.put(keyInfo.name, JSON.stringify(record));
          stats.sent += 1;
        } else {
          stats.failed += 1;
        }
      } catch {
        stats.failed += 1;
      }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  return stats;
}

export default {
  fetch: handleFetch,
  scheduled: handleScheduled,
};
