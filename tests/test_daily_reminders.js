'use strict';

/**
 * test_daily_reminders.js
 * Unit tests verifying:
 * 1. RFC 5545 .ics generation (CRLF endings, RRULE:FREQ=DAILY, VALARM, floating local DTSTART/DTEND,
 *    midnight rollover, escaping, and 75-octet UTF-8 line folding)
 * 2. Google Calendar deep-link URL construction in EN and ES
 * 3. localStorage persistence under footy_v2_reminder_prefs and fallback when storage throws/corrupts
 * 4. #fa-settings-modal DAILY REMINDERS controls, downloads, announcements, and analytics events
 * 5. Post-game modal compact #fa-modal-reminder-btn trigger beside #fa-modal-reset-timer
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT_DIR = path.resolve(__dirname, '..');
const i18nCode = fs.readFileSync(path.join(ROOT_DIR, 'games/footy-i18n.js'), 'utf8');
const uiCode = fs.readFileSync(path.join(ROOT_DIR, 'games/footy-ui.js'), 'utf8');
const remindersCode = fs
  .readFileSync(path.join(ROOT_DIR, 'src/footy-ui/js/reminders.js'), 'utf8')
  .replace(/^\s*import\s+[\s\S]*?;\s*$/gm, '')
  .replace(/^\s*export\s+(const|function)\s+/gm, '$1 ');

function createHarness(pathname = '/games/top_transfers.html', opts = {}) {
  const elementsById = new Map();
  const docListeners = new Map();
  const localStore = new Map();
  const sessionStore = new Map();
  const createdBlobs = [];
  const createdAnchors = [];
  const openedUrls = [];
  const sentBodies = [];

  if (opts.initialReminderPrefs) {
    localStore.set('footy_v2_reminder_prefs', opts.initialReminderPrefs);
  }

  function createEl(tagName, id = '') {
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: String(tagName || 'DIV').toUpperCase(),
      nodeType: 1,
      style: {},
      dataset: {},
      children,
      parentNode: null,
      parentElement: null,
      value: '',
      href: '',
      download: '',
      _innerHTML: '',
      _textContent: '',
      get id() {
        return attrs.get('id') || '';
      },
      set id(v) {
        if (v) {
          attrs.set('id', String(v));
          elementsById.set(String(v), el);
        }
      },
      get nextSibling() {
        if (!el.parentNode) return null;
        const idx = el.parentNode.children.indexOf(el);
        return idx >= 0 && idx + 1 < el.parentNode.children.length
          ? el.parentNode.children[idx + 1]
          : null;
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      set className(v) {
        classes.clear();
        String(v || '')
          .split(/\s+/)
          .filter(Boolean)
          .forEach((c) => classes.add(c));
      },
      classList: {
        add: (...cls) => cls.forEach((c) => classes.add(c)),
        remove: (...cls) => cls.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
        toggle: (c, force) => {
          if (force === undefined) {
            classes.has(c) ? classes.delete(c) : classes.add(c);
          } else if (force) {
            classes.add(c);
          } else {
            classes.delete(c);
          }
        },
      },
      get innerHTML() {
        return el._innerHTML;
      },
      set innerHTML(v) {
        el._innerHTML = String(v || '');
        children.length = 0;
        const tagRe = /<([a-z0-9]+)\b[^>]*\bid="([^"]+)"[^>]*>/gi;
        for (const m of el._innerHTML.matchAll(tagRe)) {
          const tag = m[1];
          const cid = m[2];
          const fullTag = m[0];
          const sub = createEl(tag, cid);
          sub.parentNode = el;
          sub.parentElement = el;
          children.push(sub);
          const valMatch = fullTag.match(/\bvalue="([^"]*)"/);
          if (valMatch) sub.value = valMatch[1];
          const hrefMatch = fullTag.match(/\bhref="([^"]*)"/);
          if (hrefMatch) {
            const decoded = hrefMatch[1].replace(/&amp;/g, '&');
            sub.href = decoded;
            sub.setAttribute('href', decoded);
          }
        }
      },
      get textContent() {
        return el._textContent;
      },
      set textContent(v) {
        el._textContent = String(v || '');
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') elementsById.set(String(v), el);
        if (k === 'href') el.href = String(v);
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      appendChild(child) {
        child.parentNode = el;
        child.parentElement = el;
        children.push(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      insertBefore(newNode, refNode) {
        newNode.parentNode = el;
        newNode.parentElement = el;
        const idx = refNode ? children.indexOf(refNode) : -1;
        if (idx >= 0) children.splice(idx, 0, newNode);
        else children.push(newNode);
        if (newNode.id) elementsById.set(newNode.id, newNode);
        return newNode;
      },
      remove() {
        if (el.parentNode) {
          const idx = el.parentNode.children.indexOf(el);
          if (idx >= 0) el.parentNode.children.splice(idx, 1);
          el.parentNode = null;
          el.parentElement = null;
        }
        const unregister = (node) => {
          if (node.id && elementsById.get(node.id) === node) elementsById.delete(node.id);
          (node.children || []).forEach(unregister);
        };
        unregister(el);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      dispatchEvent(evt) {
        const list = listeners.get(evt.type) || [];
        list.forEach((fn) => fn(evt));
      },
      click() {
        el.clicked = true;
        el.dispatchEvent({ type: 'click', target: el, preventDefault() {}, stopPropagation() {} });
      },
      focus() {
        document.activeElement = el;
      },
      scrollIntoView(opts) {
        el.scrolledIntoViewOpts = opts || true;
      },
      querySelector(sel) {
        if (sel && sel.startsWith('#')) return elementsById.get(sel.slice(1)) || null;
        if (sel === '.fa-modal-card') return elementsById.get('result-modal-card') || null;
        return null;
      },
      querySelectorAll() {
        return [];
      },
      contains(target) {
        if (target === el) return true;
        return children.some((c) => c === target || (c.contains && c.contains(target)));
      },
    };
    if (id) el.id = id;
    return el;
  }

  const head = createEl('head', 'head');
  const body = createEl('body', 'body');
  const header = createEl('header', 'site-header');
  const headerControls = createEl('div', 'header-controls');
  const htpBtn = createEl('button', 'how-to-play-btn');
  headerControls.appendChild(htpBtn);
  header.appendChild(headerControls);
  body.appendChild(header);

  const resultModal = createEl('div', 'result-modal');
  resultModal.className = 'hidden';
  const resultModalCard = createEl('div', 'result-modal-card');
  resultModalCard.className = 'fa-modal-card';
  const modalCloseBtn = createEl('button', 'modal-close-btn');
  resultModalCard.appendChild(modalCloseBtn);
  resultModal.appendChild(resultModalCard);
  body.appendChild(resultModal);

  const documentElement = {
    lang: pathname.startsWith('/es/') ? 'es' : pathname.startsWith('/pt/') ? 'pt' : 'en',
    style: { setProperty() {} },
    setAttribute() {},
    getAttribute: () => null,
    classList: { add() {}, remove() {}, contains: () => true },
  };

  const document = {
    readyState: 'loading',
    documentElement,
    head,
    body,
    activeElement: null,
    getElementById: (id) => elementsById.get(id) || null,
    createElement(tag) {
      const el = createEl(tag);
      if (String(tag).toLowerCase() === 'a') createdAnchors.push(el);
      return el;
    },
    querySelector(sel) {
      if (sel === 'header') return header;
      if (sel && sel.startsWith('#')) return elementsById.get(sel.slice(1)) || null;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  const throwingStorage = {
    getItem() {
      throw new Error('Storage disabled');
    },
    setItem() {
      throw new Error('Storage disabled');
    },
    removeItem() {
      throw new Error('Storage disabled');
    },
  };

  const makeMemStorage = (map) => ({
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  });

  const localStorage = opts.throwStorage ? throwingStorage : makeMemStorage(localStore);
  const sessionStorage = makeMemStorage(sessionStore);

  class FakeBlob {
    constructor(parts, blobOpts = {}) {
      this.parts = parts;
      this.type = blobOpts.type || '';
      this.textContent = parts.join('');
      createdBlobs.push(this);
    }
  }

  let objUrlSeq = 0;
  const FakeURL = class extends URL {
    static createObjectURL(blob) {
      objUrlSeq += 1;
      const u = `blob:playmaker-test/${objUrlSeq}`;
      blob._objectUrl = u;
      return u;
    }
    static revokeObjectURL() {}
  };

  const gtagCalls = [];
  const windowObj = {
    document,
    location: {
      pathname,
      hostname: 'playmaker.best',
      origin: 'https://playmaker.best',
      href: `https://playmaker.best${pathname}${opts.search || ''}`,
      search: opts.search || '',
      hash: '',
    },
    localStorage,
    sessionStorage,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
    matchMedia: () => ({ matches: false }),
    gtag: (_cmd, eventName, params) => {
      gtagCalls.push({ eventName, params });
    },
    open: (url, target, features) => {
      openedUrls.push({ url, target, features });
      return null;
    },
    navigator: {
      clipboard: { writeText: () => Promise.resolve() },
      sendBeacon: (_url, body) => {
        sentBodies.push(body);
        return true;
      },
    },
  };

  const sandbox = {
    window: windowObj,
    self: windowObj,
    globalThis: windowObj,
    document,
    localStorage,
    sessionStorage,
    location: windowObj.location,
    navigator: windowObj.navigator,
    Blob: FakeBlob,
    URL: FakeURL,
    URLSearchParams,
    fetch: (_url, init = {}) => {
      if (init.body) sentBodies.push(init.body);
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    },
    console,
    setTimeout: (fn) => {
      if (typeof fn === 'function' && opts.runTimersImmediately) fn();
      return 1;
    },
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    Date,
    Math,
    JSON,
    Set,
    Map,
    Array,
    Object,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    Promise,
  };
  if (opts.notificationPermission) {
    const notifObj = { permission: opts.notificationPermission };
    sandbox.Notification = notifObj;
    windowObj.Notification = notifObj;
  }
  windowObj.window = windowObj;

  vm.createContext(sandbox);
  vm.runInContext(i18nCode, sandbox);
  sandbox.FootyI18n = windowObj.FootyI18n;
  vm.runInContext(uiCode, sandbox);
  const remindersApi = vm.runInContext(
    `(function() {
      const _tKey = (k, fb, params, lang) => (typeof FootyI18n !== 'undefined' && FootyI18n && typeof FootyI18n.tr === 'function' ? FootyI18n.tr(k, fb, params, lang) : fb);
      const isSpanishLocale = () => Boolean(typeof FootyI18n !== 'undefined' && FootyI18n && typeof FootyI18n.isSpanish === 'function' && FootyI18n.isSpanish());
      const getLocale = (l) => window.FootyUI.getLocale(l);
      const getLocalePrefix = (l) => window.FootyUI.getLocalePrefix(l);
      const FootyAnnouncer = { announce: (m, p) => window.FootyUI.announce(m, p) };
      const trackEvent = (n, p) => window.FootyUI.trackEvent(n, p);
      ${remindersCode}
      return {
        REMINDER_PREFS_STORAGE_KEY,
        getReminderPrefs,
        setReminderPrefs,
        getReminderSiteUrl,
        buildDailyReminderIcs,
        buildGoogleCalendarUrl,
        downloadDailyReminderIcs,
        openGoogleCalendarReminder,
      };
    })()`,
    sandbox
  );
  if (opts.grantConsent) {
    windowObj.FootyConsent.setConsent('granted');
  }

  function fireDOMContentLoaded() {
    document.readyState = 'complete';
    (docListeners.get('DOMContentLoaded') || []).forEach((fn) => fn());
  }

  function flushAnalyticsEvents() {
    windowObj.FootyUI.flushAnalyticsBatch({ useBeacon: true });
    const events = [];
    for (const raw of sentBodies) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.events)) events.push(...parsed.events);
        else events.push(parsed);
      } catch (_) {}
    }
    return events;
  }

  return {
    window: windowObj,
    document,
    localStore,
    createdBlobs,
    createdAnchors,
    openedUrls,
    gtagCalls,
    fireDOMContentLoaded,
    flushAnalyticsEvents,
    FootyUI: Object.assign({}, windowObj.FootyUI, remindersApi),
  };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  PASS: ${name}`);
}

console.log('Running daily calendar reminders unit tests...');

test('builds RFC 5545 .ics with CRLF endings, RRULE:FREQ=DAILY, VALARM, floating local DTSTART/DTEND, and localized URL', () => {
  const h = createHarness('/games/top_transfers.html');
  const now = new Date(2026, 11, 22, 12, 0, 0);
  const icsEn = h.FootyUI.buildDailyReminderIcs({
    time: '09:30',
    isEs: false,
    now,
    timeZone: 'America/New_York',
  });

  assert.ok(icsEn.endsWith('\r\n'), '.ics must end with CRLF');
  assert.strictEqual(
    icsEn.replace(/\r\n/g, '').includes('\n'),
    false,
    '.ics must use CRLF line endings exclusively (no bare LF)'
  );
  const unfoldedEn = icsEn.replace(/\r\n /g, '');
  const expectedIcsEnUrl =
    'https://playmaker.best/?utm_source=calendar_reminder&utm_medium=retention&utm_campaign=daily_reminder&utm_content=ics';
  assert.ok(icsEn.includes('BEGIN:VCALENDAR\r\n'));
  assert.ok(icsEn.includes('VERSION:2.0\r\n'));
  assert.strictEqual(
    icsEn.includes('X-WR-TIMEZONE:'),
    false,
    '.ics must not emit X-WR-TIMEZONE with floating local timestamps'
  );
  assert.strictEqual(
    icsEn.includes('TZID='),
    false,
    '.ics must not emit orphan TZID parameters without a matching VTIMEZONE component'
  );
  assert.ok(icsEn.includes('BEGIN:VEVENT\r\n'));
  assert.ok(
    icsEn.includes('DTSTART:20261223T093000\r\n'),
    'DTSTART must roll past reminder times forward to tomorrow as RFC 5545 floating local time'
  );
  assert.ok(
    icsEn.includes('DTEND:20261223T094500\r\n'),
    'DTEND must be 15 minutes after rolled-over DTSTART as RFC 5545 floating local time'
  );
  assert.ok(/DTSTAMP:\d{8}T\d{6}Z\r\n/.test(icsEn), 'DTSTAMP must be UTC with Z suffix');
  assert.ok(icsEn.includes('RRULE:FREQ=DAILY\r\n'));
  assert.ok(
    unfoldedEn.includes(`URL:${expectedIcsEnUrl}\r\n`),
    `Expected UTM-tagged EN URL in unfolded .ics, got:\n${unfoldedEn}`
  );
  assert.ok(unfoldedEn.includes(expectedIcsEnUrl), 'DESCRIPTION must embed UTM-tagged EN URL');
  for (const line of icsEn.split('\r\n').filter(Boolean)) {
    assert.ok(
      Buffer.byteLength(line, 'utf8') <= 75,
      `Expected every folded EN .ics line <= 75 UTF-8 octets, got ${Buffer.byteLength(line, 'utf8')}: "${line}"`
    );
  }
  assert.ok(icsEn.includes('BEGIN:VALARM\r\n'));
  assert.ok(icsEn.includes('ACTION:DISPLAY\r\n'));
  assert.ok(icsEn.includes('TRIGGER:PT0M\r\n'));
  assert.ok(icsEn.includes('END:VALARM\r\n'));
  assert.ok(icsEn.includes('END:VEVENT\r\n'));
  assert.ok(icsEn.includes('END:VCALENDAR\r\n'));

  // Spanish locale uses /es/ UTM-tagged URL and Spanish title
  const icsEs = h.FootyUI.buildDailyReminderIcs({
    time: '23:50',
    isEs: true,
    now,
    timeZone: 'Europe/Madrid',
  });
  const unfoldedEs = icsEs.replace(/\r\n /g, '');
  const expectedIcsEsUrl =
    'https://playmaker.best/es/?utm_source=calendar_reminder&utm_medium=retention&utm_campaign=daily_reminder&utm_content=ics';
  assert.strictEqual(icsEs.includes('TZID='), false, 'ES .ics must not emit orphan TZID');
  assert.strictEqual(
    icsEs.includes('X-WR-TIMEZONE:'),
    false,
    'ES .ics must not emit X-WR-TIMEZONE'
  );
  assert.ok(icsEs.includes('DTSTART:20261222T235000\r\n'));
  assert.ok(icsEs.includes('DTEND:20261223T000500\r\n'), 'DTEND must roll over midnight cleanly');
  assert.ok(
    unfoldedEs.includes(`URL:${expectedIcsEsUrl}\r\n`),
    `Expected UTM-tagged ES URL in unfolded .ics, got:\n${unfoldedEs}`
  );
  for (const line of icsEs.split('\r\n').filter(Boolean)) {
    assert.ok(
      Buffer.byteLength(line, 'utf8') <= 75,
      `Expected every folded ES .ics line <= 75 UTF-8 octets, got ${Buffer.byteLength(line, 'utf8')}: "${line}"`
    );
  }
  assert.ok(icsEs.includes('SUMMARY:Playmaker Trivia Diario de Fútbol\r\n'));

  // Backward compatibility for single-argument getReminderSiteUrl(isEs) and explicit opts.url override
  assert.strictEqual(
    h.FootyUI.getReminderSiteUrl(false),
    'https://playmaker.best/?utm_source=calendar_reminder&utm_medium=retention&utm_campaign=daily_reminder'
  );
  assert.strictEqual(
    h.FootyUI.getReminderSiteUrl(true),
    'https://playmaker.best/es/?utm_source=calendar_reminder&utm_medium=retention&utm_campaign=daily_reminder'
  );
  const customIcs = h.FootyUI.buildDailyReminderIcs({
    time: '09:00',
    isEs: false,
    now,
    url: 'https://playmaker.best/custom',
  });
  assert.ok(
    customIcs.replace(/\r\n /g, '').includes('URL:https://playmaker.best/custom\r\n'),
    'Explicit opts.url override must be preserved in .ics'
  );
});

test('escapes RFC 5545 special characters and folds lines at <= 75 UTF-8 octets', () => {
  const h = createHarness('/games/top_transfers.html');
  const now = new Date(2026, 11, 22, 12, 0, 0);
  const ics = h.FootyUI.buildDailyReminderIcs({
    time: '08:15',
    isEs: false,
    now,
    title: 'Playmaker; Daily, Quiz\\Test\nLine2',
    description:
      'Play fútbol trivia every day; keep your streak alive, beat your friends\\rivals, and visit https://playmaker.best/ before 00:00 UTC!',
  });

  const unfolded = ics.replace(/\r\n /g, '');
  assert.ok(
    unfolded.includes('SUMMARY:Playmaker\\; Daily\\, Quiz\\\\Test\\nLine2\r\n'),
    `Expected RFC 5545 escaped SUMMARY, got:\n${unfolded}`
  );
  assert.ok(
    unfolded.includes(
      'DESCRIPTION:Play fútbol trivia every day\\; keep your streak alive\\, beat your friends\\\\rivals\\, and visit https://playmaker.best/ before 00:00 UTC!\r\n'
    ),
    'Expected RFC 5545 escaped DESCRIPTION'
  );

  const physicalLines = ics.split('\r\n').filter(Boolean);
  for (const line of physicalLines) {
    const byteLen = Buffer.byteLength(line, 'utf8');
    assert.ok(
      byteLen <= 75,
      `Expected every folded .ics line <= 75 UTF-8 octets, got ${byteLen}: "${line}"`
    );
  }
});

test('constructs prefilled Google Calendar deep-link URLs in EN and ES', () => {
  const h = createHarness('/games/top_transfers.html');
  const now = new Date(2026, 11, 22, 12, 0, 0);

  const enUrl = new URL(
    h.FootyUI.buildGoogleCalendarUrl({
      time: '09:00',
      isEs: false,
      now,
      timeZone: 'America/New_York',
    })
  );
  assert.strictEqual(enUrl.origin + enUrl.pathname, 'https://calendar.google.com/calendar/render');
  assert.strictEqual(enUrl.searchParams.get('action'), 'TEMPLATE');
  assert.strictEqual(enUrl.searchParams.get('dates'), '20261223T090000/20261223T091500');
  assert.strictEqual(enUrl.searchParams.get('ctz'), 'America/New_York');
  assert.strictEqual(enUrl.searchParams.get('recur'), 'RRULE:FREQ=DAILY');
  assert.strictEqual(enUrl.searchParams.get('text'), 'Playmaker Daily Football Trivia');
  assert.ok(
    enUrl.searchParams
      .get('details')
      .includes(
        'https://playmaker.best/?utm_source=calendar_reminder&utm_medium=retention&utm_campaign=daily_reminder&utm_content=gcal'
      )
  );

  const esUrl = new URL(
    h.FootyUI.buildGoogleCalendarUrl({
      time: '20:45',
      isEs: true,
      now,
      timeZone: 'Europe/Madrid',
    })
  );
  assert.strictEqual(esUrl.searchParams.get('dates'), '20261222T204500/20261222T210000');
  assert.strictEqual(esUrl.searchParams.get('ctz'), 'Europe/Madrid');
  assert.strictEqual(esUrl.searchParams.get('recur'), 'RRULE:FREQ=DAILY');
  assert.strictEqual(esUrl.searchParams.get('text'), 'Playmaker Trivia Diario de Fútbol');
  assert.ok(
    esUrl.searchParams
      .get('details')
      .includes(
        'https://playmaker.best/es/?utm_source=calendar_reminder&utm_medium=retention&utm_campaign=daily_reminder&utm_content=gcal'
      )
  );

  const customGcal = new URL(
    h.FootyUI.buildGoogleCalendarUrl({
      time: '09:00',
      isEs: false,
      now,
      url: 'https://playmaker.best/custom',
    })
  );
  assert.ok(
    customGcal.searchParams.get('details').includes('https://playmaker.best/custom'),
    'Explicit opts.url override must be preserved in Google Calendar URL'
  );
  assert.ok(
    !customGcal.searchParams.get('details').includes('utm_source=calendar_reminder'),
    'Explicit opts.url override must not be overwritten with default UTM URL'
  );
});

test('rolls past or exact-minute reminder times to tomorrow while keeping future times today across late-night and year-end boundaries', () => {
  const h = createHarness('/games/top_transfers.html');

  // 1. Future time today stays on today's date
  const midday = new Date(2026, 11, 22, 12, 0, 0);
  const futureIcs = h.FootyUI.buildDailyReminderIcs({
    time: '15:30',
    isEs: false,
    now: midday,
    timeZone: 'UTC',
  });
  assert.ok(
    futureIcs.includes('DTSTART:20261222T153000\r\n'),
    'Future time today must keep today as floating DTSTART'
  );
  assert.ok(
    futureIcs.includes('DTEND:20261222T154500\r\n'),
    'Future time today must keep today as floating DTEND'
  );
  const futureGcal = new URL(
    h.FootyUI.buildGoogleCalendarUrl({ time: '15:30', isEs: false, now: midday })
  );
  assert.strictEqual(futureGcal.searchParams.get('dates'), '20261222T153000/20261222T154500');

  // 2. Exact-minute equality (start === base) rolls forward to tomorrow
  const exactNow = new Date(2026, 11, 22, 9, 0, 0, 0);
  const exactIcs = h.FootyUI.buildDailyReminderIcs({
    time: '09:00',
    isEs: false,
    now: exactNow,
    timeZone: 'UTC',
  });
  assert.ok(
    exactIcs.includes('DTSTART:20261223T090000\r\n'),
    'Exact-minute equality must roll floating DTSTART to tomorrow'
  );
  assert.ok(
    exactIcs.includes('DTEND:20261223T091500\r\n'),
    'Exact-minute equality must roll floating DTEND to tomorrow'
  );
  const exactGcal = new URL(
    h.FootyUI.buildGoogleCalendarUrl({ time: '09:00', isEs: false, now: exactNow })
  );
  assert.strictEqual(exactGcal.searchParams.get('dates'), '20261223T090000/20261223T091500');

  // 3. Late-night past time (23:50 when now is 23:55) rolls start to tomorrow and end past midnight
  const lateNightNow = new Date(2026, 11, 22, 23, 55, 0);
  const lateNightIcs = h.FootyUI.buildDailyReminderIcs({
    time: '23:50',
    isEs: false,
    now: lateNightNow,
    timeZone: 'UTC',
  });
  assert.ok(
    lateNightIcs.includes('DTSTART:20261223T235000\r\n'),
    'Past 23:50 must roll floating DTSTART to tomorrow 23:50'
  );
  assert.ok(
    lateNightIcs.includes('DTEND:20261224T000500\r\n'),
    'Past 23:50 must roll floating DTEND cleanly past midnight into the following day'
  );
  const lateNightGcal = new URL(
    h.FootyUI.buildGoogleCalendarUrl({ time: '23:50', isEs: false, now: lateNightNow })
  );
  assert.strictEqual(lateNightGcal.searchParams.get('dates'), '20261223T235000/20261224T000500');

  // 4. Year-end rollover (Dec 31 -> Jan 1 of next year)
  const yearEndNow = new Date(2026, 11, 31, 18, 0, 0);
  const yearEndIcs = h.FootyUI.buildDailyReminderIcs({
    time: '09:00',
    isEs: false,
    now: yearEndNow,
    timeZone: 'UTC',
  });
  assert.ok(
    yearEndIcs.includes('DTSTART:20270101T090000\r\n'),
    'Dec 31 past reminder must roll floating DTSTART to Jan 1 next year'
  );
  assert.ok(
    yearEndIcs.includes('DTEND:20270101T091500\r\n'),
    'Dec 31 past reminder must roll floating DTEND to Jan 1 next year'
  );
  const yearEndGcal = new URL(
    h.FootyUI.buildGoogleCalendarUrl({ time: '09:00', isEs: false, now: yearEndNow })
  );
  assert.strictEqual(yearEndGcal.searchParams.get('dates'), '20270101T090000/20270101T091500');
});

test('persists reminder preferences in localStorage and falls back safely on invalid or throwing storage', () => {
  const h = createHarness('/index.html');
  assert.deepStrictEqual(
    { ...h.FootyUI.getReminderPrefs() },
    { time: '09:00', addedAt: null },
    'Should default to 09:00 with null addedAt'
  );

  h.FootyUI.setReminderPrefs({ time: '18:30', addedAt: '2026-12-22T12:00:00.000Z' });
  const saved = JSON.parse(h.localStore.get('footy_v2_reminder_prefs'));
  assert.deepStrictEqual(saved, { time: '18:30', addedAt: '2026-12-22T12:00:00.000Z' });

  // Invalid time resets to default 09:00
  h.FootyUI.setReminderPrefs({ time: '99:99' });
  assert.strictEqual(h.FootyUI.getReminderPrefs().time, '09:00');

  // Throwing storage still works via in-memory fallback
  const blocked = createHarness('/index.html', { throwStorage: true });
  assert.strictEqual(blocked.FootyUI.getReminderPrefs().time, '09:00');
  blocked.FootyUI.setReminderPrefs({ time: '07:45' });
  assert.strictEqual(blocked.FootyUI.getReminderPrefs().time, '07:45');

  // Corrupted JSON falls back cleanly
  const corrupt = createHarness('/index.html', { initialReminderPrefs: '{bad-json' });
  assert.strictEqual(corrupt.FootyUI.getReminderPrefs().time, '09:00');
});

test('renders DAILY REMINDERS in #fa-settings-modal, handles downloads, Google Calendar clicks, and analytics', () => {
  const h = createHarness('/games/top_transfers.html', { grantConsent: true });
  h.fireDOMContentLoaded();
  h.FootyUI.openSettingsModal();

  const modal = h.document.getElementById('fa-settings-modal');
  assert.ok(modal.innerHTML.includes('DAILY REMINDERS'));
  assert.ok(modal.innerHTML.includes('Daily Reminder Time'));
  assert.ok(modal.innerHTML.includes('Calendar file'));
  assert.ok(!modal.innerHTML.includes('Download .ics'));
  assert.ok(modal.innerHTML.includes('Google Calendar'));

  const timeInput = h.document.getElementById('fa-reminder-time-input');
  const icsBtn = h.document.getElementById('fa-reminder-ics-btn');
  const gcalBtn = h.document.getElementById('fa-reminder-gcal-btn');
  assert.strictEqual(timeInput.value, '09:00');
  assert.ok(gcalBtn.getAttribute('href').includes('T090000'));

  // Change reminder time to 19:15
  timeInput.value = '19:15';
  timeInput.dispatchEvent({ type: 'change', target: timeInput });
  assert.strictEqual(h.FootyUI.getReminderPrefs().time, '19:15');
  assert.ok(gcalBtn.getAttribute('href').includes('T191500'));

  // Click Download .ics
  icsBtn.click();
  assert.strictEqual(h.createdBlobs.length, 1);
  assert.strictEqual(h.createdBlobs[0].type, 'text/calendar;charset=utf-8');
  assert.ok(h.createdBlobs[0].textContent.includes('T191500'));
  const dlAnchor = h.createdAnchors.find((a) => a.download === 'playmaker-daily-reminder.ics');
  assert.ok(dlAnchor && dlAnchor.clicked, 'Should trigger .ics anchor download');
  assert.ok(h.FootyUI.getReminderPrefs().addedAt, 'Should record addedAt timestamp');

  // Click Google Calendar link
  gcalBtn.click();

  const events = h.flushAnalyticsEvents();
  const icsEv = events.find((e) => e.eventName === 'daily_reminder_ics_download');
  const gcalEv = events.find((e) => e.eventName === 'daily_reminder_gcal_click');
  const timeChangeEvs = events.filter((e) => e.eventName === 'daily_reminder_time_change');
  assert.ok(icsEv, 'Should track daily_reminder_ics_download');
  assert.strictEqual(icsEv.value, '19:15');
  assert.strictEqual(icsEv.entry_source, 'programmatic');
  assert.ok(gcalEv, 'Should track daily_reminder_gcal_click');
  assert.strictEqual(gcalEv.value, '19:15');
  assert.strictEqual(gcalEv.entry_source, 'programmatic');
  assert.strictEqual(timeChangeEvs.length, 1, 'Should emit one daily_reminder_time_change');
  assert.strictEqual(timeChangeEvs[0].value, '19:15');
  assert.strictEqual(timeChangeEvs[0].entry_source, 'programmatic');

  // Verify GA4 gtag also received entry_source='programmatic' for all three reminder events
  for (const name of [
    'daily_reminder_time_change',
    'daily_reminder_ics_download',
    'daily_reminder_gcal_click',
  ]) {
    const gtagCall = h.gtagCalls.find((c) => c.eventName === name);
    assert.ok(gtagCall, `GA4 should receive ${name}`);
    assert.strictEqual(gtagCall.params.entry_source, 'programmatic');
  }
});

test('tracks entry_source for header vs result modal CTA, reminder_cta_click, and ignores raw input keystrokes for time change', () => {
  const h = createHarness('/games/top_transfers.html', {
    grantConsent: true,
    search: '?utm_source=calendar_reminder&utm_medium=retention&utm_campaign=daily_reminder',
  });
  h.fireDOMContentLoaded();

  // 1. Clicking header #fa-settings-btn emits settings_modal_open and downstream reminder events with entry_source='header_settings_btn'
  const headerBtn = h.document.getElementById('fa-settings-btn');
  assert.ok(headerBtn, 'Header settings button must be mounted');
  headerBtn.click();

  // Raw input events must not emit daily_reminder_time_change
  const timeInput = h.document.getElementById('fa-reminder-time-input');
  timeInput.value = '17:30';
  timeInput.dispatchEvent({ type: 'input', target: timeInput });
  timeInput.value = '18:45';
  timeInput.dispatchEvent({ type: 'input', target: timeInput });

  // Firing change after input emits exactly one daily_reminder_time_change with normalized HH:MM
  timeInput.dispatchEvent({ type: 'change', target: timeInput });
  // Repeated change with unchanged value must not emit a duplicate
  timeInput.dispatchEvent({ type: 'change', target: timeInput });

  h.document.getElementById('fa-reminder-ics-btn').click();
  h.document.getElementById('fa-reminder-gcal-btn').click();

  // Verify Settings active reminder status badge refreshed live after .ics / GCal
  const liveBadge = h.document.getElementById('fa-reminder-status-badge');
  assert.ok(
    liveBadge && !liveBadge.classList.contains('hidden'),
    'Active reminder status badge must be visible after saving'
  );
  assert.ok(
    liveBadge.innerHTML.includes('18:45'),
    'Active reminder badge must show saved reminder time'
  );

  // When a reminder is active (addedAt set), post-game modal must suppress #fa-modal-reminder-card and show #fa-modal-reminder-active
  const postModal = new h.FootyUI.FootyModal({ modalId: 'result-modal' });
  postModal.show({ won: true, score: 8, maxScore: 10, gameId: 'top_transfers', track: false });
  assert.strictEqual(
    h.document.getElementById('fa-modal-reminder-card'),
    null,
    'Post-game modal must suppress #fa-modal-reminder-card once a reminder is active'
  );
  assert.ok(
    h.document.getElementById('fa-modal-reminder-active'),
    'Post-game modal must keep compact #fa-modal-reminder-active badge once a reminder is active'
  );

  // Clear addedAt to verify inline #fa-modal-reminder-card renders calendar fallbacks on non-push browsers
  // and tracks entry_source='result_modal_reminder_cta' directly inline
  h.window.localStorage.setItem(
    'footy_v2_reminder_prefs',
    JSON.stringify({ time: '18:45', addedAt: null })
  );
  postModal.show({ won: true, score: 8, maxScore: 10, gameId: 'top_transfers', track: false });
  const reminderCard = h.document.getElementById('fa-modal-reminder-card');
  assert.ok(
    reminderCard,
    'Post-game inline #fa-modal-reminder-card must be rendered when no reminder is active'
  );
  const inlineIcsBtn = h.document.getElementById('fa-modal-reminder-ics-btn');
  const inlineGcalBtn = h.document.getElementById('fa-modal-reminder-gcal-btn');
  assert.ok(inlineIcsBtn, 'Non-push inline card must expose #fa-modal-reminder-ics-btn');
  assert.ok(inlineGcalBtn, 'Non-push inline card must expose #fa-modal-reminder-gcal-btn');
  inlineIcsBtn.click();
  assert.ok(
    h.document.getElementById('fa-modal-reminder-active'),
    'Clicking inline .ics button must switch UI to #fa-modal-reminder-active'
  );

  // Clicking #fa-modal-reminder-active opens Settings focused on reminders so user can adjust time
  h.document.getElementById('fa-modal-reminder-active').click();
  const ctaTimeInput = h.document.getElementById('fa-reminder-time-input');
  ctaTimeInput.value = '20:15';
  ctaTimeInput.dispatchEvent({ type: 'change', target: ctaTimeInput });
  h.document.getElementById('fa-reminder-gcal-btn').click();

  const events = h.flushAnalyticsEvents();
  const settingsOpens = events.filter((e) => e.eventName === 'settings_modal_open');
  assert.strictEqual(settingsOpens.length, 2, 'Expected two settings_modal_open events');
  assert.strictEqual(settingsOpens[0].entry_source, 'header_settings_btn');
  assert.strictEqual(
    settingsOpens[0].source,
    'calendar_reminder',
    'entry_source must not overwrite payload.source (urlSource)'
  );
  assert.strictEqual(settingsOpens[1].entry_source, 'result_modal_reminder_cta');

  const ctaIdx = events.findIndex((e) => e.eventName === 'reminder_cta_click');
  const inlineIcsIdx = events.findIndex(
    (e) =>
      e.eventName === 'daily_reminder_ics_download' &&
      e.entry_source === 'result_modal_reminder_cta'
  );
  assert.ok(ctaIdx >= 0, 'Must emit reminder_cta_click');
  assert.ok(ctaIdx < inlineIcsIdx, 'reminder_cta_click must fire before inline ics download');
  assert.strictEqual(events[ctaIdx].from_game, 'top_transfers');
  assert.strictEqual(typeof events[ctaIdx].daily_completed, 'number');
  assert.strictEqual(events[ctaIdx].locale, 'en');
  assert.strictEqual(
    events[ctaIdx].entry_source,
    'result_modal_reminder_cta',
    'reminder_cta_click must include entry_source: result_modal_reminder_cta'
  );
  const gtagReminderCta = h.gtagCalls.filter((c) => c.eventName === 'reminder_cta_click');
  assert.strictEqual(gtagReminderCta.length, 1);
  assert.strictEqual(gtagReminderCta[0].params.entry_source, 'result_modal_reminder_cta');

  const timeChanges = events.filter((e) => e.eventName === 'daily_reminder_time_change');
  assert.strictEqual(timeChanges.length, 2, 'Only committed changes must emit time_change');
  assert.strictEqual(timeChanges[0].value, '18:45');
  assert.strictEqual(timeChanges[0].entry_source, 'header_settings_btn');
  assert.strictEqual(timeChanges[0].source, 'calendar_reminder');
  assert.strictEqual(timeChanges[1].value, '20:15');
  assert.strictEqual(timeChanges[1].entry_source, 'result_modal_reminder_cta');
  assert.strictEqual(timeChanges[1].source, 'calendar_reminder');

  const icsEvents = events.filter((e) => e.eventName === 'daily_reminder_ics_download');
  assert.strictEqual(icsEvents.length, 2);
  assert.strictEqual(icsEvents[0].entry_source, 'header_settings_btn');
  assert.strictEqual(icsEvents[0].source, 'calendar_reminder');
  assert.strictEqual(icsEvents[1].entry_source, 'result_modal_reminder_cta');
  assert.strictEqual(icsEvents[1].source, 'calendar_reminder');

  const gcalEvents = events.filter((e) => e.eventName === 'daily_reminder_gcal_click');
  assert.strictEqual(gcalEvents.length, 2);
  assert.strictEqual(gcalEvents[0].entry_source, 'header_settings_btn');
  assert.strictEqual(gcalEvents[0].source, 'calendar_reminder');
  assert.strictEqual(gcalEvents[1].entry_source, 'result_modal_reminder_cta');
  assert.strictEqual(gcalEvents[1].source, 'calendar_reminder');

  // Verify GA4 gtag also received entry_source across settings_modal_open and all downstream reminder events
  for (const name of [
    'settings_modal_open',
    'daily_reminder_time_change',
    'daily_reminder_ics_download',
    'daily_reminder_gcal_click',
  ]) {
    const calls = h.gtagCalls.filter((c) => c.eventName === name);
    assert.strictEqual(calls.length, 2, `GA4 expected 2 calls for ${name}`);
    assert.strictEqual(calls[0].params.entry_source, 'header_settings_btn');
    assert.strictEqual(calls[1].params.entry_source, 'result_modal_reminder_cta');
  }
});

test('direct reminder helpers omit entry_source when absent or blank and accept entrySource fallback', () => {
  const h = createHarness('/games/top_transfers.html', { grantConsent: true });
  h.fireDOMContentLoaded();

  h.FootyUI.downloadDailyReminderIcs({ time: '08:30' });
  h.FootyUI.openGoogleCalendarReminder({ time: '08:30', skipOpen: true, entry_source: '   ' });
  h.FootyUI.downloadDailyReminderIcs({ time: '08:45', entrySource: 'custom_cta' });
  h.FootyUI.openGoogleCalendarReminder({
    time: '08:45',
    skipOpen: true,
    entrySource: 'custom_cta',
  });

  const events = h.flushAnalyticsEvents();
  const icsEvents = events.filter((e) => e.eventName === 'daily_reminder_ics_download');
  const gcalEvents = events.filter((e) => e.eventName === 'daily_reminder_gcal_click');
  assert.strictEqual(icsEvents.length, 2);
  assert.strictEqual(gcalEvents.length, 2);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(icsEvents[0], 'entry_source'), false);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(gcalEvents[0], 'entry_source'), false);
  assert.strictEqual(icsEvents[1].entry_source, 'custom_cta');
  assert.strictEqual(gcalEvents[1].entry_source, 'custom_cta');

  const gtagIcs = h.gtagCalls.filter((c) => c.eventName === 'daily_reminder_ics_download');
  const gtagGcal = h.gtagCalls.filter((c) => c.eventName === 'daily_reminder_gcal_click');
  assert.strictEqual(
    Object.prototype.hasOwnProperty.call(gtagIcs[0].params, 'entry_source'),
    false
  );
  assert.strictEqual(
    Object.prototype.hasOwnProperty.call(gtagGcal[0].params, 'entry_source'),
    false
  );
  assert.strictEqual(gtagIcs[1].params.entry_source, 'custom_cta');
  assert.strictEqual(gtagGcal[1].params.entry_source, 'custom_cta');
});

test('renders Spanish DAILY REMINDERS in #fa-settings-modal and inline reminder card in post-game modal', () => {
  const h = createHarness('/es/games/top_transfers.html');
  h.fireDOMContentLoaded();

  // Open post-game modal and verify inline #fa-modal-reminder-card with localized Spanish copy
  const postModal = new h.FootyUI.FootyModal({ modalId: 'result-modal' });
  postModal.show({ won: true, score: 8, maxScore: 10, gameId: 'top_transfers', track: false });

  const progressEl = h.document.getElementById('fa-modal-daily-progress');
  assert.ok(progressEl.innerHTML.includes('fa-modal-reset-timer'));
  const reminderCard = h.document.getElementById('fa-modal-reminder-card');
  assert.ok(reminderCard, 'Expected inline #fa-modal-reminder-card in Spanish post-game modal');
  assert.ok(reminderCard.innerHTML.includes('Recordatorio Diario'));
  assert.ok(reminderCard.innerHTML.includes('Apple / Outlook'));
  assert.ok(reminderCard.innerHTML.includes('Google Calendar'));
  assert.ok(reminderCard.innerHTML.includes('Archivo de calendario'));
  assert.ok(!reminderCard.innerHTML.includes('.ics'));

  // Clicking inline calendar button activates reminder inline and switches to #fa-modal-reminder-active
  h.document.getElementById('fa-modal-reminder-ics-btn').click();
  const activeBtn = h.document.getElementById('fa-modal-reminder-active');
  assert.ok(activeBtn, 'Expected #fa-modal-reminder-active after inline calendar reminder action');

  // Clicking active reminder badge opens #fa-settings-modal in Spanish
  activeBtn.click();

  const settingsModal = h.document.getElementById('fa-settings-modal');
  assert.ok(settingsModal && !settingsModal.classList.contains('hidden'));
  assert.ok(settingsModal.innerHTML.includes('id="fa-settings-reminders"'));
  assert.ok(settingsModal.innerHTML.includes('RECORDATORIOS DIARIOS'));
  assert.ok(settingsModal.innerHTML.includes('Hora del Recordatorio Diario'));
  assert.ok(settingsModal.innerHTML.includes('Archivo de calendario'));
  assert.ok(
    !settingsModal.innerHTML.includes('Descargar .ics'),
    'Must not expose raw .ics jargon in Spanish Settings'
  );
  assert.ok(
    !settingsModal.innerHTML.includes('Calendar file'),
    'Must not leak English button copy'
  );
  assert.deepStrictEqual(
    { ...h.document.getElementById('fa-settings-reminders')?.scrolledIntoViewOpts },
    { behavior: 'auto', block: 'start' },
    'Clicking #fa-modal-reminder-active must scroll #fa-settings-reminders into view'
  );
  assert.strictEqual(
    h.document.activeElement?.id,
    'fa-reminder-time-input',
    'Clicking #fa-modal-reminder-active must focus #fa-reminder-time-input'
  );
});

test('openSettingsModal focuses #fa-reminder-time-input and maps lobby_streak_risk_banner entry_source', () => {
  const h = createHarness('/index.html', { grantConsent: true });
  h.fireDOMContentLoaded();

  const trigger = h.document.createElement('button');
  trigger.id = 'fa-streak-risk-remind-btn';
  h.FootyUI.openSettingsModal(trigger, { focusSection: 'reminders' });

  const remindersSec = h.document.getElementById('fa-settings-reminders');
  assert.ok(remindersSec, 'Settings modal must render #fa-settings-reminders section');
  assert.deepStrictEqual(
    { ...remindersSec.scrolledIntoViewOpts },
    { behavior: 'auto', block: 'start' },
    'focusSection: reminders must scroll #fa-settings-reminders into view'
  );
  assert.strictEqual(
    h.document.activeElement?.id,
    'fa-reminder-time-input',
    'focusSection: reminders must move keyboard focus to #fa-reminder-time-input'
  );

  const openEvents = h.flushAnalyticsEvents().filter((e) => e.eventName === 'settings_modal_open');
  assert.strictEqual(
    openEvents[openEvents.length - 1]?.entry_source,
    'lobby_streak_risk_banner',
    '#fa-streak-risk-remind-btn trigger must map to lobby_streak_risk_banner entry_source'
  );
});

test('Settings active reminder badge renders localized state in EN/ES and maps comeback/progress-strip entry sources', () => {
  const savedPrefs = JSON.stringify({ time: '09:30', addedAt: '2026-06-10T12:00:00.000Z' });
  const en = createHarness('/index.html', { grantConsent: true });
  en.window.localStorage.setItem('footy_v2_reminder_prefs', savedPrefs);
  en.fireDOMContentLoaded();
  en.FootyUI.openSettingsModal(null, { focusSection: 'reminders' });
  const enModalHtml = en.document.getElementById('fa-settings-modal').innerHTML;
  assert.ok(enModalHtml.includes('id="fa-reminder-status-badge"'), 'EN badge must be mounted');
  assert.ok(
    enModalHtml.includes('Active · 09:30'),
    'EN badge must use English Active copy and saved time'
  );

  const es = createHarness('/es/index.html', { grantConsent: true });
  es.window.localStorage.setItem('footy_v2_reminder_prefs', savedPrefs);
  es.fireDOMContentLoaded();
  es.FootyUI.openSettingsModal(null, { focusSection: 'reminders' });
  const esModalHtml = es.document.getElementById('fa-settings-modal').innerHTML;
  assert.ok(esModalHtml.includes('id="fa-reminder-status-badge"'), 'ES badge must be mounted');
  assert.ok(
    esModalHtml.includes('Activo · 09:30'),
    'ES badge must use Spanish Activo copy and saved time'
  );

  // Verify lobby_comeback_banner and lobby_progress_strip entry_source mappings
  const comebackTrigger = en.document.createElement('button');
  comebackTrigger.id = 'fa-streak-comeback-remind-btn';
  en.FootyUI.openSettingsModal(comebackTrigger, { focusSection: 'reminders' });

  const chipTrigger = en.document.createElement('button');
  chipTrigger.id = 'fa-hub-reminder-chip';
  en.FootyUI.openSettingsModal(chipTrigger, { focusSection: 'reminders' });

  const openSources = en
    .flushAnalyticsEvents()
    .filter((e) => e.eventName === 'settings_modal_open')
    .map((e) => e.entry_source);
  assert.ok(
    openSources.includes('lobby_comeback_banner'),
    '#fa-streak-comeback-remind-btn must map to lobby_comeback_banner'
  );
  assert.ok(
    openSources.includes('lobby_progress_strip'),
    '#fa-hub-reminder-chip must map to lobby_progress_strip'
  );
});

test('persists dismissedUntil cooldown, dismisses #fa-modal-reminder-card safely with focus retention, and clears cooldown on activation', () => {
  const h = createHarness('/games/top_transfers.html', { grantConsent: true });
  h.fireDOMContentLoaded();

  const futureIso = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  h.FootyUI.setReminderPrefs({ dismissedUntil: futureIso });
  assert.strictEqual(
    h.FootyUI.getReminderPrefs().dismissedUntil,
    futureIso,
    'getReminderPrefs must preserve valid dismissedUntil ISO timestamp'
  );

  // Invalid dismissedUntil must be ignored
  h.FootyUI.setReminderPrefs({ dismissedUntil: 'not-a-date' });
  assert.strictEqual(
    h.FootyUI.getReminderPrefs().dismissedUntil,
    undefined,
    'Invalid dismissedUntil must be dropped by normalization'
  );

  // Open post-game modal and verify dismiss button & plain labels
  const postModal = new h.FootyUI.FootyModal({ modalId: 'result-modal' });
  postModal.show({ won: true, score: 8, maxScore: 10, gameId: 'top_transfers', track: false });

  const reminderCard = h.document.getElementById('fa-modal-reminder-card');
  assert.ok(reminderCard, 'Expected #fa-modal-reminder-card on initial open');
  assert.ok(
    reminderCard.innerHTML.includes('Apple / Outlook'),
    'Expected plain Apple / Outlook label'
  );
  assert.ok(
    reminderCard.innerHTML.includes('Google Calendar'),
    'Expected plain Google Calendar label'
  );
  assert.ok(!reminderCard.innerHTML.includes('.ics'), 'Must not show raw .ics label in card');

  const dismissBtn = h.document.getElementById('fa-modal-reminder-dismiss-btn');
  assert.ok(dismissBtn, 'Expected #fa-modal-reminder-dismiss-btn inside reminder card');
  assert.ok(
    reminderCard.innerHTML.includes('aria-label="Dismiss reminder"'),
    'Expected localized EN dismiss aria-label'
  );

  // Focus dismiss button, click it, and verify focus stays inside #result-modal
  dismissBtn.focus();
  dismissBtn.click();

  assert.strictEqual(
    h.document.getElementById('fa-modal-reminder-card'),
    null,
    'Clicking dismiss button must remove #fa-modal-reminder-card from DOM'
  );
  const prefsAfterDismiss = h.FootyUI.getReminderPrefs();
  assert.ok(
    prefsAfterDismiss.dismissedUntil && Date.parse(prefsAfterDismiss.dismissedUntil) > Date.now(),
    'Dismissing must persist a future dismissedUntil cooldown'
  );
  assert.strictEqual(
    h.document.activeElement?.id,
    'modal-close-btn',
    'Dismissing focused reminder card must move focus safely to #modal-close-btn'
  );

  const dismissEvents = h
    .flushAnalyticsEvents()
    .filter((e) => e.eventName === 'reminder_card_dismiss');
  assert.strictEqual(dismissEvents.length, 1, 'Must track reminder_card_dismiss analytics event');

  // Reopening result modal during cooldown must keep card suppressed
  postModal.hide();
  postModal.show({ won: true, score: 9, maxScore: 10, gameId: 'top_transfers', track: false });
  assert.strictEqual(
    h.document.getElementById('fa-modal-reminder-card'),
    null,
    'Post-game modal must suppress #fa-modal-reminder-card while dismissedUntil is in the future'
  );

  // Activating a calendar reminder clears dismissedUntil cooldown
  h.FootyUI.downloadDailyReminderIcs({ time: '09:00', lang: 'en' });
  assert.strictEqual(
    h.FootyUI.getReminderPrefs().dismissedUntil,
    undefined,
    'Activating reminder must clear dismissedUntil cooldown'
  );
});

test('suppresses #fa-modal-reminder-card on modal open when Notification.permission is denied and preserves PT-BR plain labels', () => {
  const hDenied = createHarness('/games/top_transfers.html', {
    grantConsent: true,
    notificationPermission: 'denied',
  });
  hDenied.fireDOMContentLoaded();

  const postModal = new hDenied.FootyUI.FootyModal({ modalId: 'result-modal' });
  postModal.show({ won: true, score: 8, maxScore: 10, gameId: 'top_transfers', track: false });
  assert.strictEqual(
    Boolean(hDenied.document.getElementById('fa-modal-reminder-card')),
    false,
    'Post-game modal must suppress #fa-modal-reminder-card when Notification.permission is denied'
  );

  // PT-BR plain labels & localized dismiss aria-label
  const hPt = createHarness('/pt/games/top_transfers.html');
  hPt.fireDOMContentLoaded();
  const ptModal = new hPt.FootyUI.FootyModal({ modalId: 'result-modal' });
  ptModal.show({ won: true, score: 8, maxScore: 10, gameId: 'top_transfers', track: false });

  const ptCard = hPt.document.getElementById('fa-modal-reminder-card');
  assert.ok(ptCard, 'Expected #fa-modal-reminder-card in PT-BR');
  assert.ok(ptCard.innerHTML.includes('Apple / Outlook'), 'Expected Apple / Outlook in PT-BR');
  assert.ok(ptCard.innerHTML.includes('Google Agenda'), 'Expected Google Agenda in PT-BR');
  assert.ok(
    ptCard.innerHTML.includes('Arquivo de agenda'),
    'Expected Arquivo de agenda aria-label'
  );
  assert.ok(!ptCard.innerHTML.includes('.ics'), 'Must not show raw .ics in PT-BR reminder card');
  assert.ok(
    ptCard.innerHTML.includes('aria-label="Dispensar lembrete"'),
    'Expected localized PT-BR dismiss aria-label'
  );

  // Activating #fa-modal-reminder-ics-btn while focused moves focus to #fa-modal-reminder-active
  const icsBtn = hPt.document.getElementById('fa-modal-reminder-ics-btn');
  icsBtn.focus();
  icsBtn.click();
  assert.strictEqual(
    hPt.document.activeElement?.id,
    'fa-modal-reminder-active',
    'Activating #fa-modal-reminder-ics-btn while focused must move focus to #fa-modal-reminder-active'
  );
});

console.log(`\nAll ${passed} daily calendar reminder tests passed!`);
