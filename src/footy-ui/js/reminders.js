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
  const raw = typeof opts === 'string' ? opts : (opts?.utm_content ?? opts?.utmContent);
  const content = typeof raw === 'string' ? raw.trim() : '';
  return `${base}?utm_source=calendar_reminder&utm_medium=retention&utm_campaign=daily_reminder${content ? `&utm_content=${encodeURIComponent(content)}` : ''}`;
}

export function escapeIcsText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/([;,])/g, '\\$1');
}

export function foldIcsLine(line, maxOctets = 75) {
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
  const isEs = typeof opts.isEs === 'boolean' ? opts.isEs : isSpanishLocale();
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
      localTime = new Intl.DateTimeFormat(isEs ? 'es-ES' : 'en-US', fmtOpts).format(
        nextUtcMidnight
      );
    }
  } catch (_) {
    localTime = `${_p2(nextUtcMidnight.getHours())}:${_p2(nextUtcMidnight.getMinutes())}`;
  }
  const label = localTime
    ? isEs
      ? `00:00 UTC (${localTime} hora local)`
      : `00:00 UTC (${localTime} local)`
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
  const isEs = typeof opts.isEs === 'boolean' ? opts.isEs : isSpanishLocale();
  const url =
    opts.url ||
    getReminderSiteUrl(isEs, {
      utm_content: opts.utm_content ?? opts.utmContent ?? defaultUtmContent,
    });
  const title =
    opts.title || (isEs ? 'Playmaker Trivia Diario de Fútbol' : 'Playmaker Daily Football Trivia');
  const resetInfo = formatLocalUtcResetTime({
    isEs,
    timeZone: opts.timeZone,
    now: opts.now,
  });
  const description =
    opts.description ||
    (isEs
      ? `Juega los 12 retos diarios antes de ${resetInfo.label}: ${url}`
      : `Play today's 12 daily games before ${resetInfo.label}: ${url}`);
  return {
    isEs,
    url,
    title,
    description,
    timeZone: resetInfo.timeZone,
    resetLabel: resetInfo.label,
  };
}

export function buildDailyReminderIcs(opts = {}) {
  const { isEs, url, title, description, timeZone } = _resolveReminderCopy(opts, 'ics');
  const { base, start, end } = _resolveReminderDates(
    opts.time ?? getReminderPrefs().time,
    opts.now
  );
  const dtStartLine = timeZone
    ? `DTSTART;TZID=${timeZone}:${_fmtDt(start)}`
    : `DTSTART:${_fmtDt(start)}`;
  const dtEndLine = timeZone ? `DTEND;TZID=${timeZone}:${_fmtDt(end)}` : `DTEND:${_fmtDt(end)}`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Playmaker//Daily Football Trivia Reminders//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...(timeZone ? [`X-WR-TIMEZONE:${timeZone}`] : []),
    'BEGIN:VEVENT',
    `UID:playmaker-daily-reminder-${isEs ? 'es' : 'en'}@playmaker.best`,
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
  const snake = typeof opts?.entry_source === 'string' ? opts.entry_source.trim() : '';
  if (snake) return snake;
  const camel = typeof opts?.entrySource === 'string' ? opts.entrySource.trim() : '';
  return camel;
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
  const entrySource = _resolveEntrySource(opts);
  const eventParams = { method: 'ics', value: time };
  if (entrySource) eventParams.entry_source = entrySource;
  trackEvent('daily_reminder_ics_download', eventParams);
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
  const entrySource = _resolveEntrySource(opts);
  const eventParams = { method: 'gcal', value: time };
  if (entrySource) eventParams.entry_source = entrySource;
  trackEvent('daily_reminder_gcal_click', eventParams);
  return gcalUrl;
}
