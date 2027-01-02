// Client-side recurring daily reminders: VAPID Web Push + calendar fallbacks (.ics RFC 5545 & Google Calendar)
import { getLocale, getLocalePrefix, getDisplayMode } from './core.js';
import { FootyAnnouncer } from './accessibility.js';
import { trackEvent } from './analytics.js';
import { FootyDailyProgress } from './daily-progress.js';
import { getActiveDailyGameCount } from './registry.js';
import { runtimeState } from './state.js';

export const REMINDER_PREFS_STORAGE_KEY = 'footy_v2_reminder_prefs';
const DEFAULT_REMINDER_TIME = '09:00';
export const PUSH_API_ORIGIN = 'https://push.playmaker.best';
export const PUSH_FETCH_TIMEOUT_MS = 8000;
// Public VAPID applicationServerKey (base64url-encoded 65-byte uncompressed P-256 point).
// Must be injected at build time (PLAYMAKER_VAPID_PUBLIC_KEY), runtime (window.__FA_VAPID_PUBLIC_KEY__),
// or fetched from GET /api/push/config.
export const PUSH_VAPID_PUBLIC_KEY = '';
// Known public Google Web Push Codelab key — rejected fail-closed so unconfigured builds never ship it.
const DUMMY_CODELAB_VAPID_KEY = [
  'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LF',
  'gDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
].join('');
const VAPID_BASE64URL_RE = /^[A-Za-z0-9_-]{20,}$/;
let _cachedVapidPublicKey = '';
const REMINDER_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const REMINDER_UTC_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REMINDER_DURATION_MINUTES = 15;
const ICS_FILENAME = 'playmaker-daily-reminder.ics';
let _memoryReminderPrefs = null;
let _inFlightPlayedSyncDate = '';
let _playedRecoveryAttempted = false;

export function normalizeReminderTime(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return REMINDER_TIME_RE.test(s) ? s : DEFAULT_REMINDER_TIME;
}

function _normalizeReminderPrefs(raw) {
  const out = {
    time: normalizeReminderTime(raw?.time),
    addedAt: typeof raw?.addedAt === 'string' && raw.addedAt ? raw.addedAt : null,
  };
  if (raw?.pushEnabled) out.pushEnabled = true;
  if (typeof raw?.pushEndpoint === 'string' && raw.pushEndpoint) {
    out.pushEndpoint = raw.pushEndpoint;
  }
  if (typeof raw?.timeZone === 'string' && raw.timeZone) {
    out.timeZone = raw.timeZone;
  }
  if (
    typeof raw?.lastSyncedPlayedUtcDate === 'string' &&
    REMINDER_UTC_DATE_RE.test(raw.lastSyncedPlayedUtcDate)
  ) {
    out.lastSyncedPlayedUtcDate = raw.lastSyncedPlayedUtcDate;
  }
  if (
    typeof raw?.dismissedUntil === 'string' &&
    raw.dismissedUntil &&
    !Number.isNaN(Date.parse(raw.dismissedUntil))
  ) {
    out.dismissedUntil = raw.dismissedUntil;
  }
  return out;
}

export function getReminderPrefs() {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage?.getItem === 'function') {
      const raw = localStorage.getItem(REMINDER_PREFS_STORAGE_KEY);
      if (raw) return { ...(_memoryReminderPrefs = _normalizeReminderPrefs(JSON.parse(raw))) };
      return { ...(_memoryReminderPrefs = { time: DEFAULT_REMINDER_TIME, addedAt: null }) };
    }
  } catch (_) {}
  return { ...(_memoryReminderPrefs || { time: DEFAULT_REMINDER_TIME, addedAt: null }) };
}

export function setReminderPrefs(partial) {
  const next = (_memoryReminderPrefs = _normalizeReminderPrefs({
    ...getReminderPrefs(),
    ...(partial || {}),
  }));
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage?.setItem(REMINDER_PREFS_STORAGE_KEY, JSON.stringify(next));
    }
  } catch (_) {}
  return { ...next };
}

const _remLang = (o) =>
  typeof o === 'boolean'
    ? o
      ? 'es'
      : 'en'
    : typeof o === 'string' && o
      ? getLocale(o)
      : o?.lang
        ? getLocale(o.lang)
        : typeof o?.isEs === 'boolean'
          ? o.isEs
            ? 'es'
            : 'en'
          : getLocale();

const _pickRem = (l, en, es, pt) => (l === 'es' ? es : l === 'pt' ? pt : en);

export function getReminderSiteUrl(langOrIsEs = getLocale(), opts = {}) {
  const lang = _remLang(langOrIsEs);
  const base = `https://playmaker.best${getLocalePrefix(lang)}/`;
  const raw = typeof opts === 'string' ? opts : (opts?.utm_content ?? opts?.utmContent);
  const content = typeof raw === 'string' ? raw.trim() : '';
  return `${base}?utm_source=calendar_reminder&utm_medium=retention&utm_campaign=daily_reminder${content ? `&utm_content=${encodeURIComponent(content)}` : ''}`;
}

function escapeIcsText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/([;,])/g, '\\$1');
}

function foldIcsLine(line, maxOctets = 75) {
  const out = [];
  let cur = '';
  let octets = 0;

  for (const ch of String(line || '')) {
    const cp = ch.codePointAt(0);
    const b = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    if (octets + b > maxOctets && cur) {
      out.push(cur);
      cur = ' ' + ch;
      octets = 1 + b;
    } else {
      cur += ch;
      octets += b;
    }
  }
  if (cur || !out.length) out.push(cur);
  return out.join('\r\n');
}

const _p2 = (n) => String(n).padStart(2, '0');
const IANA_TZ_RE = /^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)*$/;

export function resolveLocalTimeZone(explicitTz) {
  if (typeof explicitTz === 'string') {
    const t = explicitTz.trim();
    return t && IANA_TZ_RE.test(t) ? t : '';
  }
  try {
    const tz =
      typeof Intl !== 'undefined' &&
      typeof Intl.DateTimeFormat === 'function' &&
      Intl.DateTimeFormat().resolvedOptions?.().timeZone;
    return typeof tz === 'string' && IANA_TZ_RE.test(tz.trim()) ? tz.trim() : '';
  } catch (_) {
    return '';
  }
}

export function formatLocalUtcResetTime(opts = {}) {
  const lang = _remLang(opts);
  const tz = resolveLocalTimeZone(opts.timeZone);
  const now = opts.now instanceof Date && !Number.isNaN(opts.now.getTime()) ? opts.now : new Date();
  const nextUtcMidnight = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0)
  );
  let localTime = '';
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function') {
      const fmtOpts = { hour: '2-digit', minute: '2-digit' };
      if (tz) fmtOpts.timeZone = tz;
      const fmtLocale = lang === 'pt' ? 'pt-BR' : lang === 'es' ? 'es-ES' : 'en-US';
      localTime = new Intl.DateTimeFormat(fmtLocale, fmtOpts).format(nextUtcMidnight);
    }
  } catch (_) {
    localTime = `${_p2(nextUtcMidnight.getHours())}:${_p2(nextUtcMidnight.getMinutes())}`;
  }
  const label = localTime
    ? `00:00 UTC (${localTime} ${_pickRem(lang, 'local', 'hora local', 'horário local')})`
    : '00:00 UTC';
  return { localTime, timeZone: tz, label };
}

function _fmtDt(d, utc) {
  const g = (k) => d[`get${utc ? 'UTC' : ''}${k}`]();
  return `${g('FullYear')}${_p2(g('Month') + 1)}${_p2(g('Date'))}T${_p2(g('Hours'))}${_p2(g('Minutes'))}${_p2(g('Seconds'))}${utc ? 'Z' : ''}`;
}

function _resolveReminderDates(time, now = new Date()) {
  const normalized = normalizeReminderTime(time);
  const [h, m] = normalized.split(':').map(Number);
  const base = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const y = base.getFullYear();
  const mo = base.getMonth();
  let day = base.getDate();
  let start = new Date(y, mo, day, h, m, 0, 0);
  if (start <= base) {
    start = new Date(y, mo, ++day, h, m, 0, 0);
  }
  return {
    normalized,
    base,
    start,
    end: new Date(y, mo, day, h, m + REMINDER_DURATION_MINUTES, 0, 0),
  };
}

function _resolveReminderCopy(opts = {}, defaultUtmContent = '') {
  const lang = _remLang(opts);
  const url =
    opts.url ||
    getReminderSiteUrl(lang, {
      utm_content: opts.utm_content ?? opts.utmContent ?? defaultUtmContent,
    });
  const title =
    opts.title ||
    _pickRem(
      lang,
      'Playmaker Daily Football Trivia',
      'Playmaker Trivia Diario de Fútbol',
      'Playmaker Quiz Diário de Futebol'
    );
  const resetInfo = formatLocalUtcResetTime({ lang, timeZone: opts.timeZone, now: opts.now });
  const activeModeCount =
    typeof getActiveDailyGameCount === 'function'
      ? getActiveDailyGameCount()
      : typeof window !== 'undefined' &&
          typeof window.FootyUI?.getActiveDailyGameCount === 'function'
        ? window.FootyUI.getActiveDailyGameCount()
        : 14;
  const description =
    opts.description ||
    `${_pickRem(
      lang,
      `Play today's ${activeModeCount} daily games before`,
      `Juega los ${activeModeCount} retos diarios antes de`,
      `Jogue os ${activeModeCount} desafios diários antes de`
    )} ${resetInfo.label}: ${url}`;
  return {
    lang,
    url,
    title,
    description,
    timeZone: resetInfo.timeZone,
    resetLabel: resetInfo.label,
  };
}

export function buildDailyReminderIcs(opts = {}) {
  const { lang, url, title, description } = _resolveReminderCopy(opts, 'ics');
  const { base, start, end } = _resolveReminderDates(
    opts.time ?? getReminderPrefs().time,
    opts.now
  );
  const dtStartLine = `DTSTART:${_fmtDt(start)}`;
  const dtEndLine = `DTEND:${_fmtDt(end)}`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Playmaker//Daily Football Trivia Reminders//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:playmaker-daily-reminder-${lang}@playmaker.best`,
    `DTSTAMP:${_fmtDt(base, 1)}`,
    dtStartLine,
    dtEndLine,
    'RRULE:FREQ=DAILY',
    `SUMMARY:${escapeIcsText(title)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    `URL:${url}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:PT0M',
    `DESCRIPTION:${escapeIcsText(opts.alarmDescription || title)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map((line) => foldIcsLine(line)).join('\r\n') + '\r\n';
}

export function buildGoogleCalendarUrl(opts = {}) {
  const { title, description, timeZone } = _resolveReminderCopy(opts, 'gcal');
  const { start, end } = _resolveReminderDates(opts.time ?? getReminderPrefs().time, opts.now);
  const enc = encodeURIComponent;
  const ctzParam = timeZone ? `&ctz=${enc(timeZone)}` : '';
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${enc(title)}&details=${enc(description)}&dates=${enc(`${_fmtDt(start)}/${_fmtDt(end)}`)}&recur=${enc('RRULE:FREQ=DAILY')}${ctzParam}`;
}

function _resolveEntrySource(opts) {
  return (
    (typeof opts?.entry_source === 'string' && opts.entry_source.trim()) ||
    (typeof opts?.entrySource === 'string' && opts.entrySource.trim()) ||
    ''
  );
}

function _finishReminderAction(opts, lang, time, method, evName, msg) {
  setReminderPrefs({ time, addedAt: new Date().toISOString(), dismissedUntil: null });
  FootyAnnouncer.announce(msg, 'polite');
  const entrySource = _resolveEntrySource(opts);
  trackEvent(
    evName,
    entrySource ? { method, value: time, entry_source: entrySource } : { method, value: time }
  );
}

export function downloadDailyReminderIcs(opts = {}) {
  const lang = _remLang(opts);
  const time = normalizeReminderTime(opts.time ?? getReminderPrefs().time);
  const ics = buildDailyReminderIcs({ ...opts, time, lang });

  if (typeof document !== 'undefined' && typeof Blob === 'function' && typeof URL !== 'undefined') {
    const objectUrl = URL.createObjectURL?.(
      new Blob([ics], { type: 'text/calendar;charset=utf-8' })
    );
    if (objectUrl) {
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = ICS_FILENAME;
      link.style.display = 'none';
      document.body?.appendChild?.(link);
      link.click?.();
      link.remove?.();
      if (typeof setTimeout === 'function')
        setTimeout(() => URL.revokeObjectURL?.(objectUrl), 1000);
      else URL.revokeObjectURL?.(objectUrl);
    }
  }

  _finishReminderAction(
    opts,
    lang,
    time,
    'ics',
    'daily_reminder_ics_download',
    _pickRem(
      lang,
      'Daily reminder downloaded.',
      'Recordatorio diario descargado.',
      'Lembrete diário baixado.'
    )
  );
  return ics;
}

export function openGoogleCalendarReminder(opts = {}) {
  const lang = _remLang(opts);
  const time = normalizeReminderTime(opts.time ?? getReminderPrefs().time);
  const gcalUrl = buildGoogleCalendarUrl({ ...opts, time, lang });

  if (!opts.skipOpen && typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(gcalUrl, '_blank', 'noopener,noreferrer');
  }

  _finishReminderAction(
    opts,
    lang,
    time,
    'gcal',
    'daily_reminder_gcal_click',
    _pickRem(
      lang,
      'Opening Google Calendar.',
      'Abriendo Google Calendar.',
      'Abrindo o Google Agenda.'
    )
  );
  return gcalUrl;
}

// ── Web Push Daily Reminders (VAPID, zero-account) ────────────────────────────

export function formatReminderDisplayTime(hhmm, langOrIsEs = getLocale()) {
  const normalized = normalizeReminderTime(hhmm);
  const [h, m] = normalized.split(':').map(Number);
  const lang = _remLang(langOrIsEs);
  if (lang === 'es' || lang === 'pt') return `${_p2(h)}:${_p2(m)}`;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${_p2(h12)}:${_p2(m)} ${suffix}`;
}

function urlBase64ToUint8Array(base64String) {
  const clean = String(base64String || '').trim();
  const padding = '='.repeat((4 - (clean.length % 4)) % 4);
  const base64 = (clean + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw =
    typeof atob === 'function'
      ? atob(base64)
      : typeof globalThis !== 'undefined' && typeof globalThis.Buffer !== 'undefined'
        ? globalThis.Buffer.from(base64, 'base64').toString('binary')
        : '';
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

function _remGetUA() {
  return typeof navigator !== 'undefined' ? String(navigator.userAgent || '').toLowerCase() : '';
}

function isIOSNonStandalone() {
  const ua = _remGetUA();
  const maxTouch = typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0;
  const isIOS = /iphone|ipad|ipod/.test(ua) || (/macintosh/.test(ua) && maxTouch > 1);
  if (!isIOS) return false;
  const standalone =
    getDisplayMode() === 'standalone' ||
    Boolean(typeof runtimeState !== 'undefined' && runtimeState?._pi);
  return !standalone;
}

function _resolvePushApiOrigin(explicitOrigin) {
  if (typeof explicitOrigin === 'string' && explicitOrigin.trim()) {
    return explicitOrigin.trim().replace(/\/+$/, '');
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.__FA_PUSH_API_URL__ === 'string' &&
    window.__FA_PUSH_API_URL__.trim()
  ) {
    return window.__FA_PUSH_API_URL__.trim().replace(/\/+$/, '');
  }
  return PUSH_API_ORIGIN;
}

function _resolveTimeoutMs(explicitTimeoutMs) {
  return Number.isFinite(explicitTimeoutMs) && explicitTimeoutMs > 0
    ? explicitTimeoutMs
    : PUSH_FETCH_TIMEOUT_MS;
}

async function _fetchWithTimeout(fetchFn, url, init = {}, timeoutMs = PUSH_FETCH_TIMEOUT_MS) {
  const effectiveTimeout = _resolveTimeoutMs(timeoutMs);
  if (typeof AbortController !== 'function') {
    return await fetchFn(url, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    try {
      controller.abort();
    } catch (_) {}
  }, effectiveTimeout);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function _resolveLocalVapidPublicKey(explicitKey) {
  if (typeof explicitKey === 'string' && explicitKey.trim()) return explicitKey.trim();
  if (
    typeof window !== 'undefined' &&
    typeof window.__FA_VAPID_PUBLIC_KEY__ === 'string' &&
    window.__FA_VAPID_PUBLIC_KEY__.trim()
  ) {
    return window.__FA_VAPID_PUBLIC_KEY__.trim();
  }
  if (_cachedVapidPublicKey) return _cachedVapidPublicKey;
  if (PUSH_VAPID_PUBLIC_KEY) return PUSH_VAPID_PUBLIC_KEY;
  return '';
}

async function _resolveVapidPublicKey(explicitKey, opts = {}) {
  const localKey = _resolveLocalVapidPublicKey(explicitKey);
  if (localKey) return localKey;

  const fetchFn = opts.fetchFn;
  const apiOrigin = opts.apiOrigin || _resolvePushApiOrigin(opts.explicitApiOrigin);
  if (fetchFn && !opts.skipNetwork) {
    const res = await _fetchWithTimeout(
      fetchFn,
      `${apiOrigin}/api/push/config`,
      { method: 'GET', headers: { Accept: 'application/json' } },
      opts.timeoutMs
    );
    if (res && res.ok && typeof res.json === 'function') {
      const data = await res.json();
      const key = typeof data?.vapidPublicKey === 'string' ? data.vapidPublicKey.trim() : '';
      if (key && isValidVapidPublicKey(key)) {
        _cachedVapidPublicKey = key;
        return key;
      }
    }
  }
  return '';
}

function isValidVapidPublicKey(key) {
  if (typeof key !== 'string') return false;
  const trimmed = key.trim();
  if (!trimmed || trimmed === DUMMY_CODELAB_VAPID_KEY) return false;
  if (/^REPLACE_WITH_/i.test(trimmed)) return false;
  return VAPID_BASE64URL_RE.test(trimmed);
}

function isValidPushApiOrigin(origin) {
  if (typeof origin !== 'string' || !origin.trim()) return false;
  try {
    const parsed = new URL(origin.trim());
    if (parsed.protocol === 'https:') return Boolean(parsed.hostname);
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function getPushSupportState(opts = {}) {
  const hasNotif = typeof Notification !== 'undefined';
  const currentPermission = hasNotif ? Notification.permission || 'default' : 'unsupported';
  const vapidKey = _resolveLocalVapidPublicKey(opts?.vapidPublicKey);
  const apiOrigin = _resolvePushApiOrigin(opts?.apiOrigin);
  const hasLocalVapidKey = Boolean(vapidKey);
  const vapidKeyOk = hasLocalVapidKey
    ? isValidVapidPublicKey(vapidKey)
    : Boolean(opts?.allowRemoteVapidKey);
  if (!vapidKeyOk || !isValidPushApiOrigin(apiOrigin)) {
    return {
      supported: false,
      permission: currentPermission,
      isIOSNonStandalone: false,
      reason: 'unconfigured',
    };
  }
  if (isIOSNonStandalone()) {
    return {
      supported: false,
      permission: 'default',
      isIOSNonStandalone: true,
      reason: 'ios_not_standalone',
    };
  }
  const hasSw = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  const hasPush =
    typeof PushManager !== 'undefined' ||
    (typeof window !== 'undefined' && typeof window.PushManager !== 'undefined');
  if (!hasNotif || !hasSw || !hasPush) {
    return {
      supported: false,
      permission: currentPermission,
      isIOSNonStandalone: false,
      reason: 'unsupported',
    };
  }
  const permission = Notification.permission || 'default';
  return {
    supported: true,
    permission,
    isIOSNonStandalone: false,
    reason: permission === 'denied' ? 'permission_denied' : 'ready',
  };
}

async function _getPushRegistration() {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return null;
  if (typeof navigator.serviceWorker.getRegistration === 'function') {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing) return existing;
  }
  if (navigator.serviceWorker.ready) {
    return await navigator.serviceWorker.ready;
  }
  return null;
}

function _serializeSubscriptionKeys(subscription) {
  const json = typeof subscription?.toJSON === 'function' ? subscription.toJSON() : null;
  const endpoint = String(json?.endpoint || subscription?.endpoint || '').trim();
  const p256dh = String(json?.keys?.p256dh || '').trim();
  const auth = String(json?.keys?.auth || '').trim();
  return { endpoint, keys: { p256dh, auth } };
}

function _toUint8Array(value) {
  if (!value) return null;
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  return null;
}

export function doesSubscriptionMatchVapidKey(subscription, vapidPublicKey) {
  if (!subscription || typeof vapidPublicKey !== 'string' || !vapidPublicKey.trim()) {
    return false;
  }
  const rawKey = subscription?.options?.applicationServerKey ?? subscription?.applicationServerKey;
  const existingBytes = _toUint8Array(rawKey);
  if (!existingBytes || existingBytes.length === 0) {
    return false;
  }
  let expectedBytes;
  try {
    expectedBytes = urlBase64ToUint8Array(vapidPublicKey);
  } catch (_) {
    return false;
  }
  if (!expectedBytes || expectedBytes.length !== existingBytes.length) {
    return false;
  }
  for (let i = 0; i < expectedBytes.length; i += 1) {
    if (existingBytes[i] !== expectedBytes[i]) return false;
  }
  return true;
}

function _hasMismatchedVapidKey(subscription, vapidPublicKey) {
  if (!subscription || typeof vapidPublicKey !== 'string' || !vapidPublicKey.trim()) {
    return false;
  }
  const hasOptionsKey =
    subscription.options != null &&
    typeof subscription.options === 'object' &&
    'applicationServerKey' in subscription.options;
  const hasDirectKey = 'applicationServerKey' in subscription;
  if (!hasOptionsKey && !hasDirectKey) {
    return false;
  }
  return !doesSubscriptionMatchVapidKey(subscription, vapidPublicKey);
}

export function handlePushSubscriptionRotated(data) {
  if (!data || data.type !== 'PUSH_SUBSCRIPTION_ROTATED') {
    return { ok: false, reason: 'ignored' };
  }
  const endpoint = typeof data.endpoint === 'string' ? data.endpoint.trim() : '';
  if (!endpoint) {
    return { ok: false, reason: 'invalid_endpoint' };
  }
  const current = getReminderPrefs();
  if (!current.pushEnabled) {
    return { ok: false, reason: 'not_enabled' };
  }
  if (current.pushEndpoint === endpoint) {
    return { ok: true, unchanged: true, endpoint, prefs: current };
  }
  const prefs = setReminderPrefs({ pushEndpoint: endpoint });
  return { ok: true, endpoint, prefs };
}

let _swRotationListenerBound = false;
export function initPushRotationMessageListener() {
  if (_swRotationListenerBound) return;
  const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : null;
  if (!sw || typeof sw.addEventListener !== 'function') return;
  _swRotationListenerBound = true;
  sw.addEventListener('message', (event) => {
    if (event?.data?.type === 'PUSH_SUBSCRIPTION_ROTATED') {
      handlePushSubscriptionRotated(event.data);
    }
  });
}
initPushRotationMessageListener();

function _resolvePlayedTodayUtcDate(opts = {}) {
  const explicit = typeof opts.lastPlayedUtcDate === 'string' ? opts.lastPlayedUtcDate.trim() : '';
  if (explicit && REMINDER_UTC_DATE_RE.test(explicit)) {
    return explicit;
  }
  try {
    const progressApi =
      (typeof window !== 'undefined' && window.FootyDailyProgress) ||
      (typeof FootyDailyProgress !== 'undefined' ? FootyDailyProgress : null) ||
      (typeof window !== 'undefined' ? window.FootyUI?.FootyDailyProgress : null);
    if (progressApi && typeof progressApi.getSnapshot === 'function') {
      const snap = progressApi.getSnapshot({ context: 'hub' });
      if (snap && snap.completed > 0) {
        const now =
          opts.now instanceof Date && !Number.isNaN(opts.now.getTime()) ? opts.now : new Date();
        return now.toISOString().slice(0, 10);
      }
    }
  } catch (_) {}
  return '';
}

export function enablePushReminders(opts = {}) {
  return (async () => {
    const lang = _remLang(opts);
    const time = normalizeReminderTime(opts.time ?? getReminderPrefs().time);
    const entrySource = _resolveEntrySource(opts);
    const support = getPushSupportState({
      vapidPublicKey: opts.vapidPublicKey,
      apiOrigin: opts.apiOrigin,
      allowRemoteVapidKey: !opts.skipNetwork,
    });

    if (support.reason === 'unconfigured') {
      return { ok: false, reason: 'unconfigured' };
    }

    if (support.isIOSNonStandalone) {
      const evParams = { method: 'web_push', reason: 'ios_not_standalone' };
      if (entrySource) evParams.entry_source = entrySource;
      trackEvent('daily_reminder_push_denied', evParams);
      return { ok: false, reason: 'ios_not_standalone' };
    }

    if (!support.supported) {
      const evParams = { method: 'web_push', reason: 'unsupported' };
      if (entrySource) evParams.entry_source = entrySource;
      trackEvent('daily_reminder_push_denied', evParams);
      return { ok: false, reason: 'unsupported' };
    }

    if (support.permission === 'denied') {
      const evParams = { method: 'web_push', reason: 'permission_denied' };
      if (entrySource) evParams.entry_source = entrySource;
      trackEvent('daily_reminder_push_denied', evParams);
      return { ok: false, reason: 'permission_denied' };
    }

    if (!opts.skipNetwork && typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, reason: 'offline' };
    }

    let permission = support.permission;
    if (permission !== 'granted') {
      try {
        permission = await Notification.requestPermission();
      } catch (_) {
        permission = 'denied';
      }
    }

    if (permission !== 'granted') {
      const reason = permission === 'denied' ? 'permission_denied' : 'permission_dismissed';
      const evParams = { method: 'web_push', reason };
      if (entrySource) evParams.entry_source = entrySource;
      trackEvent('daily_reminder_push_denied', evParams);
      return { ok: false, reason, permission };
    }

    let sub = null;
    let createdSubscription = false;
    const cleanupCreatedSubscription = async () => {
      if (createdSubscription && sub && typeof sub.unsubscribe === 'function') {
        try {
          await sub.unsubscribe();
        } catch (_) {}
      }
    };

    try {
      const reg = await _getPushRegistration();
      if (!reg || !reg.pushManager) {
        return { ok: false, reason: 'sw_unavailable' };
      }

      const timeZone = resolveLocalTimeZone(opts.timeZone) || 'UTC';
      const locale = lang;
      const apiOrigin = _resolvePushApiOrigin(opts.apiOrigin);
      const fetchFn =
        typeof opts.fetchImpl === 'function'
          ? opts.fetchImpl
          : typeof fetch === 'function'
            ? fetch
            : null;

      const vapidKey = await _resolveVapidPublicKey(opts.vapidPublicKey, {
        apiOrigin,
        fetchFn,
        skipNetwork: opts.skipNetwork,
        timeoutMs: opts.timeoutMs,
      });
      if (!vapidKey) {
        return { ok: false, reason: 'vapid_unavailable' };
      }

      sub = await reg.pushManager.getSubscription();
      if (sub && _hasMismatchedVapidKey(sub, vapidKey)) {
        if (typeof sub.unsubscribe === 'function') {
          try {
            await sub.unsubscribe();
          } catch (_) {}
        }
        sub = null;
      }
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidKey),
        });
        createdSubscription = Boolean(sub);
      }

      const serialized = _serializeSubscriptionKeys(sub);
      if (!serialized.endpoint || !serialized.keys.p256dh || !serialized.keys.auth) {
        await cleanupCreatedSubscription();
        return { ok: false, reason: 'subscription_invalid' };
      }

      const lastPlayedUtcDate = _resolvePlayedTodayUtcDate(opts);
      const subscribePayload = {
        endpoint: serialized.endpoint,
        keys: serialized.keys,
        time,
        timeZone,
        locale,
      };
      if (lastPlayedUtcDate) {
        subscribePayload.lastPlayedUtcDate = lastPlayedUtcDate;
      }

      if (fetchFn && !opts.skipNetwork) {
        let res;
        try {
          res = await _fetchWithTimeout(
            fetchFn,
            `${apiOrigin}/api/push/subscribe`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(subscribePayload),
            },
            opts.timeoutMs
          );
        } catch (err) {
          await cleanupCreatedSubscription();
          if (err?.name === 'AbortError') {
            return { ok: false, reason: 'timeout', error: err?.message || 'Request timed out' };
          }
          return { ok: false, reason: 'network_error', error: err?.message || String(err) };
        }
        if (!res || !res.ok) {
          await cleanupCreatedSubscription();
          return { ok: false, reason: 'api_error', status: res?.status || 0 };
        }
      }

      const prefsPatch = {
        time,
        addedAt: new Date().toISOString(),
        pushEnabled: true,
        pushEndpoint: serialized.endpoint,
        timeZone,
      };
      if (lastPlayedUtcDate && fetchFn && !opts.skipNetwork) {
        prefsPatch.lastSyncedPlayedUtcDate = lastPlayedUtcDate;
      }
      const prefs = setReminderPrefs(prefsPatch);

      const displayTime = formatReminderDisplayTime(time, lang);
      FootyAnnouncer.announce(
        _pickRem(
          lang,
          `Daily push notifications enabled for ${displayTime}.`,
          `Notificaciones push diarias activadas para las ${displayTime}.`,
          `Notificações push diárias ativadas para ${displayTime}.`
        ),
        'polite'
      );

      const evParams = { method: 'web_push', value: time };
      if (entrySource) evParams.entry_source = entrySource;
      trackEvent('daily_reminder_push_enabled', evParams);

      return { ok: true, time, timeZone, locale, endpoint: serialized.endpoint, prefs };
    } catch (err) {
      await cleanupCreatedSubscription();
      if (err?.name === 'AbortError') {
        return { ok: false, reason: 'timeout', error: err?.message || 'Request timed out' };
      }
      return { ok: false, reason: 'subscribe_failed', error: err?.message || String(err) };
    }
  })();
}

export function updatePushReminderSchedule(opts = {}) {
  return (async () => {
    const current = getReminderPrefs();
    if (!current.pushEnabled) return { ok: false, reason: 'not_enabled' };

    const support = getPushSupportState({
      vapidPublicKey: opts.vapidPublicKey,
      apiOrigin: opts.apiOrigin,
      allowRemoteVapidKey: !opts.skipNetwork,
    });
    if (support.reason === 'unconfigured') {
      return { ok: false, reason: 'unconfigured' };
    }

    if (!opts.skipNetwork && typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, reason: 'offline' };
    }

    const lang = _remLang(opts);
    const time = normalizeReminderTime(opts.time ?? current.time);
    const timeZone = resolveLocalTimeZone(opts.timeZone) || current.timeZone || 'UTC';
    const locale = lang;
    const apiOrigin = _resolvePushApiOrigin(opts.apiOrigin);
    const fetchFn =
      typeof opts.fetchImpl === 'function'
        ? opts.fetchImpl
        : typeof fetch === 'function'
          ? fetch
          : null;

    let serialized = {
      endpoint: '',
      keys: { p256dh: '', auth: '' },
    };
    let reg = null;
    let createdSubscription = null;
    const cleanupCreatedSubscription = async () => {
      if (createdSubscription && typeof createdSubscription.unsubscribe === 'function') {
        try {
          await createdSubscription.unsubscribe();
        } catch (_) {}
      }
    };
    let vapidKey = '';
    try {
      vapidKey = await _resolveVapidPublicKey(opts.vapidPublicKey, {
        apiOrigin,
        fetchFn,
        skipNetwork: opts.skipNetwork,
        timeoutMs: opts.timeoutMs,
      });
    } catch (_) {}

    try {
      reg = await _getPushRegistration();
      let sub = await reg?.pushManager?.getSubscription?.();
      if (sub && vapidKey && _hasMismatchedVapidKey(sub, vapidKey)) {
        if (typeof sub.unsubscribe === 'function') {
          try {
            await sub.unsubscribe();
          } catch (_) {}
        }
        sub = null;
      }
      if (sub) serialized = _serializeSubscriptionKeys(sub);
    } catch (_) {}

    const hasValidKeys = (s) => Boolean(s?.endpoint && s?.keys?.p256dh && s?.keys?.auth);

    // If subscription or encryption keys are missing (e.g. after clearing site data or VAPID rotation),
    // attempt a clean re-subscription when permission is already granted.
    if (
      !hasValidKeys(serialized) &&
      reg?.pushManager &&
      typeof reg.pushManager.subscribe === 'function' &&
      support.permission === 'granted'
    ) {
      try {
        if (!vapidKey) {
          vapidKey = await _resolveVapidPublicKey(opts.vapidPublicKey, {
            apiOrigin,
            fetchFn,
            skipNetwork: opts.skipNetwork,
            timeoutMs: opts.timeoutMs,
          });
        }
        if (vapidKey) {
          const resub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapidKey),
          });
          if (resub) {
            createdSubscription = resub;
            serialized = _serializeSubscriptionKeys(resub);
          }
        }
      } catch (_) {}
    }

    if (!hasValidKeys(serialized)) {
      await cleanupCreatedSubscription();
      return {
        ok: false,
        reason: serialized.endpoint ? 'missing_subscription_keys' : 'missing_subscription',
      };
    }

    if (fetchFn && !opts.skipNetwork) {
      try {
        const res = await _fetchWithTimeout(
          fetchFn,
          `${apiOrigin}/api/push/subscribe`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              endpoint: serialized.endpoint,
              keys: serialized.keys,
              time,
              timeZone,
              locale,
            }),
          },
          opts.timeoutMs
        );
        if (!res || !res.ok) {
          await cleanupCreatedSubscription();
          return { ok: false, reason: 'api_error', status: res?.status || 0 };
        }
      } catch (err) {
        await cleanupCreatedSubscription();
        if (err?.name === 'AbortError') {
          return { ok: false, reason: 'timeout', error: err?.message || 'Request timed out' };
        }
        return { ok: false, reason: 'network_error', error: err?.message || String(err) };
      }
    }

    const prefs = setReminderPrefs({
      time,
      timeZone,
      pushEnabled: true,
      pushEndpoint: serialized.endpoint,
      dismissedUntil: null,
    });
    return { ok: true, time, timeZone, locale, prefs };
  })();
}

export function disablePushReminders(opts = {}) {
  return (async () => {
    const lang = _remLang(opts);
    const current = getReminderPrefs();
    const time = normalizeReminderTime(opts.time ?? current.time);
    const entrySource = _resolveEntrySource(opts);
    let endpoint = current.pushEndpoint || '';

    try {
      const reg = await _getPushRegistration();
      const sub = await reg?.pushManager?.getSubscription?.();
      if (sub) {
        if (!endpoint && sub.endpoint) endpoint = sub.endpoint;
        await sub.unsubscribe();
      }
    } catch (_) {}

    const apiOrigin = _resolvePushApiOrigin(opts.apiOrigin);
    const fetchFn =
      typeof opts.fetchImpl === 'function'
        ? opts.fetchImpl
        : typeof fetch === 'function'
          ? fetch
          : null;

    if (endpoint && fetchFn && !opts.skipNetwork) {
      try {
        await _fetchWithTimeout(
          fetchFn,
          `${apiOrigin}/api/push/unsubscribe`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ endpoint }),
          },
          opts.timeoutMs
        );
      } catch (_) {}
    }

    const prefs = setReminderPrefs({
      pushEnabled: false,
      pushEndpoint: null,
      addedAt: null,
      lastSyncedPlayedUtcDate: null,
    });

    FootyAnnouncer.announce(
      _pickRem(
        lang,
        'Daily push notifications disabled.',
        'Notificaciones push diarias desactivadas.',
        'Notificações push diárias desativadas.'
      ),
      'polite'
    );

    const evParams = { method: 'web_push', value: time };
    if (entrySource) evParams.entry_source = entrySource;
    trackEvent('daily_reminder_push_disabled', evParams);

    return { ok: true, prefs };
  })();
}

export function syncPushPlayedToday(utcDate, opts = {}) {
  return (async () => {
    const rawDate =
      typeof utcDate === 'string' && utcDate.trim()
        ? utcDate.trim()
        : new Date().toISOString().slice(0, 10);
    if (!REMINDER_UTC_DATE_RE.test(rawDate)) {
      return { ok: false, reason: 'invalid_utc_date' };
    }

    const prefs = getReminderPrefs();
    if (!prefs.pushEnabled) {
      return { ok: false, reason: 'not_enabled' };
    }
    if (prefs.lastSyncedPlayedUtcDate === rawDate || _inFlightPlayedSyncDate === rawDate) {
      return { ok: true, skipped: true, reason: 'already_synced', utcDate: rawDate };
    }

    let endpoint = typeof prefs.pushEndpoint === 'string' ? prefs.pushEndpoint.trim() : '';
    if (!endpoint) {
      try {
        const reg = await _getPushRegistration();
        const sub = await reg?.pushManager?.getSubscription?.();
        endpoint = String(sub?.endpoint || '').trim();
      } catch (_) {}
    }
    if (!endpoint) {
      return { ok: false, reason: 'missing_endpoint' };
    }

    const apiOrigin = _resolvePushApiOrigin(opts.apiOrigin);
    if (!isValidPushApiOrigin(apiOrigin)) {
      return { ok: false, reason: 'invalid_origin' };
    }
    const fetchFn =
      typeof opts.fetchImpl === 'function'
        ? opts.fetchImpl
        : typeof fetch === 'function'
          ? fetch
          : null;
    if (!fetchFn || opts.skipNetwork) {
      return { ok: false, reason: 'network_unavailable' };
    }

    _inFlightPlayedSyncDate = rawDate;
    try {
      const res = await _fetchWithTimeout(
        fetchFn,
        `${apiOrigin}/api/push/played`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          keepalive: true,
          body: JSON.stringify({ endpoint, utcDate: rawDate }),
        },
        opts.timeoutMs
      );
      if (!res || !res.ok) {
        return { ok: false, reason: 'api_error', status: res?.status || 0 };
      }

      let data = null;
      if (typeof res.json === 'function') {
        try {
          data = await res.json();
        } catch (_) {
          data = null;
        }
      }

      if (data && data.found === false) {
        const permission =
          typeof Notification !== 'undefined'
            ? Notification.permission || 'default'
            : 'unsupported';
        if (permission === 'denied') {
          setReminderPrefs({
            pushEnabled: false,
            pushEndpoint: null,
            lastSyncedPlayedUtcDate: null,
          });
          return { ok: false, reason: 'permission_denied' };
        }
        if (_playedRecoveryAttempted) {
          return { ok: false, reason: 'subscription_missing' };
        }
        _playedRecoveryAttempted = true;
        if (permission !== 'granted') {
          return { ok: false, reason: 'permission_not_granted' };
        }

        let createdSub = null;
        const cleanupCreatedSub = async () => {
          if (createdSub && typeof createdSub.unsubscribe === 'function') {
            try {
              await createdSub.unsubscribe();
            } catch (_) {}
          }
        };
        try {
          const reg = await _getPushRegistration();
          if (!reg || !reg.pushManager) {
            return { ok: false, reason: 'sw_unavailable' };
          }
          const vapidKey = await _resolveVapidPublicKey(opts.vapidPublicKey, {
            apiOrigin,
            fetchFn,
            timeoutMs: opts.timeoutMs,
          });
          if (!vapidKey) {
            return { ok: false, reason: 'vapid_unavailable' };
          }

          let sub = await reg.pushManager.getSubscription?.();
          if (sub && _hasMismatchedVapidKey(sub, vapidKey)) {
            if (typeof sub.unsubscribe === 'function') {
              try {
                await sub.unsubscribe();
              } catch (_) {}
            }
            sub = null;
          }
          if (!sub && typeof reg.pushManager.subscribe === 'function') {
            sub = await reg.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: urlBase64ToUint8Array(vapidKey),
            });
            createdSub = sub || null;
          }

          const serialized = _serializeSubscriptionKeys(sub);
          if (!serialized.endpoint || !serialized.keys.p256dh || !serialized.keys.auth) {
            await cleanupCreatedSub();
            return { ok: false, reason: 'subscription_invalid' };
          }

          const time = normalizeReminderTime(prefs.time);
          const timeZone = resolveLocalTimeZone(prefs.timeZone) || resolveLocalTimeZone() || 'UTC';
          const locale = _remLang(opts);
          const subRes = await _fetchWithTimeout(
            fetchFn,
            `${apiOrigin}/api/push/subscribe`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                endpoint: serialized.endpoint,
                keys: serialized.keys,
                time,
                timeZone,
                locale,
              }),
            },
            opts.timeoutMs
          );
          if (!subRes || !subRes.ok) {
            await cleanupCreatedSub();
            return { ok: false, reason: 'recovery_failed', status: subRes?.status || 0 };
          }

          setReminderPrefs({
            pushEnabled: true,
            pushEndpoint: serialized.endpoint,
            time,
            timeZone,
          });

          const retryRes = await _fetchWithTimeout(
            fetchFn,
            `${apiOrigin}/api/push/played`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              keepalive: true,
              body: JSON.stringify({ endpoint: serialized.endpoint, utcDate: rawDate }),
            },
            opts.timeoutMs
          );
          if (!retryRes || !retryRes.ok) {
            return { ok: false, reason: 'recovery_played_failed', status: retryRes?.status || 0 };
          }
          let retryData = null;
          if (typeof retryRes.json === 'function') {
            try {
              retryData = await retryRes.json();
            } catch (_) {
              retryData = null;
            }
          }
          if (retryData && retryData.found === false) {
            return { ok: false, reason: 'subscription_missing' };
          }
          setReminderPrefs({ lastSyncedPlayedUtcDate: rawDate });
          return { ok: true, recovered: true, utcDate: rawDate };
        } catch (recoveryErr) {
          await cleanupCreatedSub();
          return {
            ok: false,
            reason: recoveryErr?.name === 'AbortError' ? 'timeout' : 'recovery_failed',
          };
        }
      }

      setReminderPrefs({ lastSyncedPlayedUtcDate: rawDate });
      return { ok: true, utcDate: rawDate };
    } catch (err) {
      return {
        ok: false,
        reason: err?.name === 'AbortError' ? 'timeout' : 'network_error',
      };
    } finally {
      if (_inFlightPlayedSyncDate === rawDate) {
        _inFlightPlayedSyncDate = '';
      }
    }
  })();
}

export function trackPushLanding(global = typeof window !== 'undefined' ? window : null) {
  try {
    const sp = new URLSearchParams(global?.location?.search || '');
    const ss = global?.sessionStorage;
    const k = 'fa_push_click_tracked';
    if (
      sp.get('utm_source') === 'web_push' &&
      sp.get('utm_campaign') === 'daily_reminder' &&
      !ss?.getItem(k)
    ) {
      ss?.setItem(k, '1');
      trackEvent('daily_reminder_push_click', {
        method: 'web_push',
        entry_source: 'push_notification',
        useBeacon: true,
      });
    }

    if (sp.get('next_unplayed') === '1') {
      const pathname = String(global?.location?.pathname || '/');
      const isLobbyPath = /^\/(?:(?:es|pt)(?:\/(?:index\.html)?)?|index\.html)?$/i.test(pathname);
      if (isLobbyPath) {
        const isOffline = global?.navigator?.onLine === false;
        const progressApi =
          typeof FootyDailyProgress !== 'undefined'
            ? FootyDailyProgress
            : global?.FootyUI?.FootyDailyProgress;
        const hasProgressApi = Boolean(
          progressApi && typeof progressApi.getSnapshot === 'function'
        );
        const snapshot =
          !isOffline && hasProgressApi
            ? progressApi.getSnapshot({ lang: getLocale(), context: 'hub' })
            : null;
        const nextUrl = !snapshot?.allCompleted && snapshot?.nextGame?.url;
        if (!isOffline && nextUrl && global?.location) {
          const target = new URL(nextUrl, global.location.origin || 'https://playmaker.best');
          for (const utmKey of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content']) {
            const val = sp.get(utmKey);
            if (val && !target.searchParams.has(utmKey)) {
              target.searchParams.set(utmKey, val);
            }
          }
          const resolved = `${target.pathname}${target.search}${target.hash}`;
          if (typeof global.location.replace === 'function') {
            global.location.replace(resolved);
          } else {
            global.location.href = resolved;
          }
        } else if (
          (isOffline || hasProgressApi) &&
          typeof global?.history?.replaceState === 'function'
        ) {
          sp.delete('next_unplayed');
          const cleanQs = sp.toString();
          global.history.replaceState(
            null,
            '',
            `${pathname}${cleanQs ? `?${cleanQs}` : ''}${global.location?.hash || ''}`
          );
        }
      }
    }
  } catch (_) {}
}
