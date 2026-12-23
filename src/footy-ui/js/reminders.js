// Client-side recurring daily calendar reminders (.ics RFC 5545 + Google Calendar deep link)
import { isSpanishLocale } from './core.js';
import { FootyAnnouncer } from './accessibility.js';
import { trackEvent } from './analytics.js';

export const REMINDER_PREFS_STORAGE_KEY = 'footy_v2_reminder_prefs';
export const DEFAULT_REMINDER_TIME = '09:00';
const REMINDER_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const REMINDER_DURATION_MINUTES = 15;
const ICS_FILENAME = 'playmaker-daily-reminder.ics';
let _memoryReminderPrefs = null;

export function normalizeReminderTime(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return REMINDER_TIME_RE.test(s) ? s : DEFAULT_REMINDER_TIME;
}

function _normalizeReminderPrefs(raw) {
  return {
    time: normalizeReminderTime(raw?.time),
    addedAt: typeof raw?.addedAt === 'string' && raw.addedAt ? raw.addedAt : null,
  };
}

export function getReminderPrefs() {
  try {
    const raw =
      typeof localStorage !== 'undefined' && localStorage?.getItem(REMINDER_PREFS_STORAGE_KEY);
    if (raw) return { ...(_memoryReminderPrefs = _normalizeReminderPrefs(JSON.parse(raw))) };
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

export function getReminderSiteUrl(isEs = isSpanishLocale(), opts = {}) {
  const base = isEs ? 'https://playmaker.best/es/' : 'https://playmaker.best/';
  const rawContent = typeof opts === 'string' ? opts : (opts?.utm_content ?? opts?.utmContent);
  const content = typeof rawContent === 'string' ? rawContent.trim() : '';
  const qs =
    'utm_source=calendar_reminder&utm_medium=retention&utm_campaign=daily_reminder' +
    (content ? `&utm_content=${encodeURIComponent(content)}` : '');
  return `${base}?${qs}`;
}

export function escapeIcsText(value) {
  return String(value == null ? '' : value)
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function _utf8CharBytes(ch) {
  const cp = ch.codePointAt(0);
  if (cp <= 0x7f) return 1;
  if (cp <= 0x7ff) return 2;
  if (cp <= 0xffff) return 3;
  return 4;
}

export function foldIcsLine(line, maxOctets = 75) {
  const str = String(line || '');
  const out = [];
  let current = '';
  let octets = 0;

  for (const ch of str) {
    const chBytes = _utf8CharBytes(ch);
    if (octets + chBytes > maxOctets && current.length > 0) {
      out.push(current);
      current = ' ' + ch;
      octets = 1 + chBytes;
    } else {
      current += ch;
      octets += chBytes;
    }
  }
  if (current.length > 0 || out.length === 0) {
    out.push(current);
  }
  return out.join('\r\n');
}

function _pad2(n) {
  return String(n).padStart(2, '0');
}

function _formatLocalDateTime(date) {
  return (
    `${date.getFullYear()}${_pad2(date.getMonth() + 1)}${_pad2(date.getDate())}` +
    `T${_pad2(date.getHours())}${_pad2(date.getMinutes())}${_pad2(date.getSeconds())}`
  );
}

function _formatUtcDateTime(date) {
  return (
    `${date.getUTCFullYear()}${_pad2(date.getUTCMonth() + 1)}${_pad2(date.getUTCDate())}` +
    `T${_pad2(date.getUTCHours())}${_pad2(date.getUTCMinutes())}${_pad2(date.getUTCSeconds())}Z`
  );
}

function _resolveReminderDates(time, now = new Date()) {
  const normalized = normalizeReminderTime(time);
  const [hours, minutes] = normalized.split(':').map((n) => parseInt(n, 10));
  const base = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const start = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hours, minutes, 0, 0);
  const end = new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate(),
    hours,
    minutes + REMINDER_DURATION_MINUTES,
    0,
    0
  );
  return { normalized, base, start, end };
}

function _resolveReminderCopy(opts = {}, defaultUtmContent = '') {
  const isEs = typeof opts.isEs === 'boolean' ? opts.isEs : isSpanishLocale();
  const utmContent = opts.utm_content ?? opts.utmContent ?? defaultUtmContent;
  const url = opts.url || getReminderSiteUrl(isEs, { utm_content: utmContent });
  const title =
    opts.title || (isEs ? 'Playmaker Trivia Diario de Fútbol' : 'Playmaker Daily Football Trivia');
  const description =
    opts.description ||
    (isEs
      ? `Juega los 12 retos diarios antes de 00:00 UTC: ${url}`
      : `Play today's 12 daily games before 00:00 UTC: ${url}`);
  return { isEs, url, title, description };
}

export function buildDailyReminderIcs(opts = {}) {
  const { isEs, url, title, description } = _resolveReminderCopy(opts, 'ics');
  const { base, start, end } = _resolveReminderDates(
    opts.time ?? getReminderPrefs().time,
    opts.now
  );
  const uid = `playmaker-daily-reminder-${isEs ? 'es' : 'en'}@playmaker.best`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Playmaker//Daily Football Trivia Reminders//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${_formatUtcDateTime(base)}`,
    `DTSTART:${_formatLocalDateTime(start)}`,
    `DTEND:${_formatLocalDateTime(end)}`,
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
  const { title, description } = _resolveReminderCopy(opts, 'gcal');
  const { start, end } = _resolveReminderDates(opts.time ?? getReminderPrefs().time, opts.now);
  const qs = [
    'action=TEMPLATE',
    `text=${encodeURIComponent(title)}`,
    `details=${encodeURIComponent(description)}`,
    `dates=${encodeURIComponent(`${_formatLocalDateTime(start)}/${_formatLocalDateTime(end)}`)}`,
    `recur=${encodeURIComponent('RRULE:FREQ=DAILY')}`,
  ].join('&');
  return `https://calendar.google.com/calendar/render?${qs}`;
}

export function downloadDailyReminderIcs(opts = {}) {
  const isEs = typeof opts.isEs === 'boolean' ? opts.isEs : isSpanishLocale();
  const time = normalizeReminderTime(opts.time ?? getReminderPrefs().time);
  const ics = buildDailyReminderIcs({ ...opts, time, isEs });
  setReminderPrefs({ time, addedAt: new Date().toISOString() });

  if (typeof document !== 'undefined' && typeof Blob === 'function' && typeof URL !== 'undefined') {
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const objectUrl = URL.createObjectURL?.(blob);
    if (objectUrl) {
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = ICS_FILENAME;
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

  FootyAnnouncer.announce(
    isEs ? 'Recordatorio diario descargado.' : 'Daily reminder downloaded.',
    'polite'
  );
  trackEvent('daily_reminder_ics_download', { method: 'ics', value: time });
  return ics;
}

export function openGoogleCalendarReminder(opts = {}) {
  const isEs = typeof opts.isEs === 'boolean' ? opts.isEs : isSpanishLocale();
  const time = normalizeReminderTime(opts.time ?? getReminderPrefs().time);
  const gcalUrl = buildGoogleCalendarUrl({ ...opts, time, isEs });
  setReminderPrefs({ time, addedAt: new Date().toISOString() });

  if (!opts.skipOpen && typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(gcalUrl, '_blank', 'noopener,noreferrer');
  }

  FootyAnnouncer.announce(
    isEs ? 'Abriendo Google Calendar.' : 'Opening Google Calendar.',
    'polite'
  );
  trackEvent('daily_reminder_gcal_click', { method: 'gcal', value: time });
  return gcalUrl;
}
