/**
 * tests/test_cookie_consent.js — Test suite for GDPR Cookie Consent Banner & Google Consent Mode v2
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

// Mock localStorage
const mockStorage = {};
global.localStorage = {
  getItem: (k) => mockStorage[k] || null,
  setItem: (k, v) => {
    mockStorage[k] = String(v);
  },
  removeItem: (k) => {
    delete mockStorage[k];
  },
  clear: () => {
    Object.keys(mockStorage).forEach((k) => delete mockStorage[k]);
  },
};

// Mock sessionStorage
const mockSessionStorage = {};
global.sessionStorage = {
  getItem: (k) => mockSessionStorage[k] || null,
  setItem: (k, v) => {
    mockSessionStorage[k] = String(v);
  },
  removeItem: (k) => {
    delete mockSessionStorage[k];
  },
  clear: () => {
    Object.keys(mockSessionStorage).forEach((k) => delete mockSessionStorage[k]);
  },
};

// Mock fetch
const fetchCalls = [];
global.fetch = function (url, opts) {
  fetchCalls.push({ url, opts });
  const bodyStr = JSON.stringify({ status: 'success', valid: false, explanation: 'Not found' });
  return Promise.resolve({
    ok: true,
    text: () => Promise.resolve(bodyStr),
    json: () => Promise.resolve(JSON.parse(bodyStr)),
  });
};

// Mock DOM
function createMockElement(tag, id = '', className = '') {
  const el = {
    tagName: tag.toUpperCase(),
    id,
    className,
    innerHTML: '',
    style: {},
    dataset: {},
    classList: { add: () => {}, remove: () => {}, contains: () => false },
    attributes: {},
    listeners: {},
    children: [],
    appendChild: function (child) {
      this.children.push(child);
      return child;
    },
    getAttribute: function (name) {
      return this.attributes[name] || null;
    },
    setAttribute: function (name, val) {
      this.attributes[name] = val;
    },
    querySelector: function (sel) {
      return createMockElement('div');
    },
    querySelectorAll: function (sel) {
      return [];
    },
    addEventListener: function (event, handler) {
      if (!this.listeners[event]) this.listeners[event] = [];
      this.listeners[event].push(handler);
    },
    removeEventListener: function (event, handler) {
      if (!this.listeners[event]) return;
      this.listeners[event] = this.listeners[event].filter((h) => h !== handler);
    },
    click: function () {
      if (this.listeners['click']) {
        this.listeners['click'].forEach((h) => h({ preventDefault: () => {} }));
      }
    },
    remove: function () {
      if (global.document.body.children.includes(this)) {
        global.document.body.children = global.document.body.children.filter((c) => c !== this);
      }
    },
  };
  return el;
}

global.document = {
  readyState: 'complete',
  head: { appendChild: () => {} },
  body: {
    children: [],
    appendChild: function (el) {
      this.children.push(el);
      return el;
    },
  },
  createElement: function (tag) {
    return createMockElement(tag);
  },
  getElementById: function (id) {
    const search = (children) => {
      for (const child of children) {
        if (child.id === id) return child;
        if (child.innerHTML && child.innerHTML.includes(`id="${id}"`)) {
          // Quick simulated innerHTML element lookup
          return createMockElement('div', id);
        }
      }
      return null;
    };
    return search(this.body.children);
  },
  querySelector: function (sel) {
    return null;
  },
  querySelectorAll: function (sel) {
    if (sel === '[data-action="open-cookie-settings"]') {
      const btn = createMockElement('a');
      btn.setAttribute('data-action', 'open-cookie-settings');
      return [btn];
    }
    return [];
  },
  addEventListener: () => {},
};

const windowListeners = {};
global.window = {
  location: {
    pathname: '/index.html',
    hostname: 'playmaker.best',
    href: 'https://playmaker.best/index.html',
    search: '',
  },
  addEventListener: (event, handler) => {
    if (!windowListeners[event]) windowListeners[event] = [];
    windowListeners[event].push(handler);
  },
  dispatchEvent: (event, payload) => {
    (windowListeners[event] || []).forEach((h) => h(payload));
  },
  fetch: global.fetch,
};

// Mock navigator (Node <21 does not define global.navigator)
if (typeof global.navigator === 'undefined') {
  global.navigator = {
    userAgent: 'node-test',
    language: 'en-US',
    clipboard: { writeText: () => Promise.resolve() },
  };
}

// Mock dataLayer & gtag
const gtagCalls = [];
global.dataLayer = [];
global.gtag = function (...args) {
  gtagCalls.push(args);
};
global.window.gtag = global.gtag;

// Load footy-i18n.js
const i18nCode = fs.readFileSync(path.join(__dirname, '../games/footy-i18n.js'), 'utf8');
eval(i18nCode);
const FootyI18n = global.window.FootyI18n;

// Load footy-ui.js
const footyUiCode = fs.readFileSync(path.join(__dirname, '../games/footy-ui.js'), 'utf8');
eval(footyUiCode);
const FootyUI = global.window.FootyUI;

console.log('=== Running GDPR Cookie Consent & Google Consent Mode v2 Tests ===\n');

// Test 1: Fresh visitor has null consent
localStorage.clear();
const initialConsent = FootyUI.FootyConsent.getConsent();
assert.strictEqual(initialConsent, null, 'Fresh visitor should return null consent');
console.log('✓ Test 1 Passed: Fresh visitor returns null consent');

// Test 2: Saving "granted" sets localStorage & updates gtag
gtagCalls.length = 0;
FootyUI.FootyConsent.setConsent('granted');
assert.strictEqual(localStorage.getItem('playmaker_cookie_consent'), 'granted');
assert.strictEqual(localStorage.getItem('footy_consent'), 'accepted');
assert.strictEqual(FootyUI.FootyConsent.getConsent(), 'granted');

const consentUpdateGranted = gtagCalls.find((c) => c[0] === 'consent' && c[1] === 'update');
assert.ok(consentUpdateGranted, 'gtag consent update must be called');
assert.strictEqual(consentUpdateGranted[2].analytics_storage, 'granted');
assert.strictEqual(consentUpdateGranted[2].ad_storage, 'granted');
console.log(
  '✓ Test 2 Passed: setConsent("granted") updates storage and dispatches gtag granted signals'
);

// Test 3: Saving "denied" sets localStorage & updates gtag
gtagCalls.length = 0;
FootyUI.FootyConsent.setConsent('denied');
assert.strictEqual(localStorage.getItem('playmaker_cookie_consent'), 'denied');
assert.strictEqual(localStorage.getItem('footy_consent'), 'declined');
assert.strictEqual(FootyUI.FootyConsent.getConsent(), 'denied');

const consentUpdateDenied = gtagCalls.find((c) => c[0] === 'consent' && c[1] === 'update');
assert.ok(consentUpdateDenied, 'gtag consent update must be called');
assert.strictEqual(consentUpdateDenied[2].analytics_storage, 'denied');
assert.strictEqual(consentUpdateDenied[2].ad_storage, 'denied');
console.log(
  '✓ Test 3 Passed: setConsent("denied") updates storage and dispatches gtag denied signals'
);

// Test 4: Migration of legacy footy_consent keys
localStorage.clear();
localStorage.setItem('footy_consent', 'accepted');
assert.strictEqual(FootyUI.FootyConsent.getConsent(), 'granted');
assert.strictEqual(localStorage.getItem('playmaker_cookie_consent'), 'granted');

localStorage.clear();
localStorage.setItem('footy_consent', 'declined');
assert.strictEqual(FootyUI.FootyConsent.getConsent(), 'denied');
assert.strictEqual(localStorage.getItem('playmaker_cookie_consent'), 'denied');
console.log('✓ Test 4 Passed: Legacy footy_consent is transparently migrated to Consent Mode v2');

// Test 5: i18n Translation completeness
const enTitle = FootyI18n.t('cookie_consent_title');
const enAccept = FootyI18n.t('cookie_consent_accept');
const enDecline = FootyI18n.t('cookie_consent_decline');
assert.ok(enTitle && enAccept && enDecline, 'English translation tokens must be populated');

FootyI18n.setLang('es');
const esTitle = FootyI18n.t('cookie_consent_title');
const esAccept = FootyI18n.t('cookie_consent_accept');
const esDecline = FootyI18n.t('cookie_consent_decline');
assert.ok(esTitle && esAccept && esDecline, 'Spanish translation tokens must be populated');
assert.strictEqual(esAccept, 'ACEPTAR TODO');
assert.strictEqual(esDecline, 'RECHAZAR');
console.log('✓ Test 5 Passed: Bilingual i18n dictionary supports cookie consent and settings copy');

// Helper to verify inline minified data-footy-consent-init script before gtag.js and zero external consent tags
const consentInitMinPath = path.join(__dirname, '../games/footy-consent-init.min.js');
assert.ok(fs.existsSync(consentInitMinPath), 'games/footy-consent-init.min.js must exist');
const expectedConsentInitMin = fs
  .readFileSync(consentInitMinPath, 'utf8')
  .trim()
  .replace(/<\/(script)/gi, '<\\/$1');

function assertInlineConsentInit(html, label) {
  assert.ok(
    !/<script\b[^>]*\bsrc=["'][^"']*games\/footy-consent-init(?:\.min)?\.js(?:\?v=\d+)?["'][^>]*><\/script>/i.test(
      html
    ),
    `${label} must not load external games/footy-consent-init.js`
  );
  const initTagMatch = html.match(
    /<script\b([^>]*\bdata-footy-consent-init\b[^>]*)>([\s\S]*?)<\/script>/i
  );
  assert.ok(initTagMatch, `${label} must inline <script data-footy-consent-init>`);
  assert.ok(
    !/\b(?:async|defer|src)\b/i.test(initTagMatch[1]),
    `${label} must inline consent init synchronously (no async/defer/src)`
  );
  assert.strictEqual(
    initTagMatch[2].trim(),
    expectedConsentInitMin,
    `${label} inline consent init script must match games/footy-consent-init.min.js`
  );
  const gtagIdx = html.indexOf('https://www.googletagmanager.com/gtag/js?id=G-8BC1041NX3');
  assert.ok(gtagIdx !== -1, `${label} must load gtag.js`);
  assert.ok(
    initTagMatch.index < gtagIdx,
    `${label} must inline data-footy-consent-init before gtag.js`
  );
}

// Test 6: Verify static pages inline minified data-footy-consent-init before gtag.js & contain footer triggers
const staticPages = [
  'index.html',
  'es/index.html',
  'about.html',
  'es/about.html',
  'contact.html',
  'es/contact.html',
  'report-bug.html',
  'es/report-bug.html',
  'privacy.html',
  'es/privacy.html',
  'terms.html',
  'es/terms.html',
];
for (const rel of staticPages) {
  const html = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
  assertInlineConsentInit(html, rel);
  assert.ok(
    html.includes('data-action="open-cookie-settings"'),
    `${rel} footer must have cookie settings link`
  );
}
console.log(
  '✓ Test 6 Passed: Main static pages inline minified data-footy-consent-init before gtag.js & include footer triggers'
);

// Test 7: Verify all compiled daily games in English and Spanish inline minified data-footy-consent-init before gtag.js
const games = [
  'top_transfers',
  'top_scorers',
  'club_connect',
  'transfer_destination',
  'player_chain',
  'played_with',
  'passport_fc',
  'linem_up',
  'this_and_that',
  'anyone_but',
  'teammates',
];
for (const g of games) {
  const enGameHtml = fs.readFileSync(path.join(__dirname, `../games/${g}.html`), 'utf8');
  const esGameHtml = fs.readFileSync(path.join(__dirname, `../es/games/${g}.html`), 'utf8');

  assertInlineConsentInit(enGameHtml, `games/${g}.html`);
  assert.ok(
    enGameHtml.includes('data-action="open-cookie-settings"'),
    `games/${g}.html must include cookie settings link`
  );

  assertInlineConsentInit(esGameHtml, `es/games/${g}.html`);
  assert.ok(
    esGameHtml.includes('data-action="open-cookie-settings"'),
    `es/games/${g}.html must include cookie settings link`
  );
}
console.log(
  '✓ Test 7 Passed: All daily games across EN and ES inline minified data-footy-consent-init before gtag.js & include footer trigger'
);

// Test 8: Secondary pages (marketing.html, 404.html) inline minified data-footy-consent-init before gtag.js, footy-shell.min.js, and Cookie Preferences link
for (const page of ['marketing.html', '404.html']) {
  const html = fs.readFileSync(path.join(__dirname, `../${page}`), 'utf8');
  assertInlineConsentInit(html, page);
  assert.ok(
    html.includes('games/footy-shell.min.js'),
    `${page} must load games/footy-shell.min.js`
  );
  assert.ok(
    html.includes('data-action="open-cookie-settings"'),
    `${page} must expose Cookie Preferences trigger`
  );
}
console.log(
  '✓ Test 8 Passed: marketing.html and 404.html inline minified data-footy-consent-init, footy-shell.min.js, and Cookie Preferences link'
);

// Test 9: Strict consent gate blocks trackEvent, visitor/session IDs, and exception logging before consent and when denied
localStorage.clear();
sessionStorage.clear();
fetchCalls.length = 0;
gtagCalls.length = 0;

FootyUI.trackEvent('page_view');
assert.strictEqual(fetchCalls.length, 0, 'trackEvent must not POST when consent is unset');
assert.strictEqual(gtagCalls.length, 0, 'trackEvent must not call gtag when consent is unset');
assert.strictEqual(
  FootyUI.getVisitorId(),
  null,
  'getVisitorId must return null when consent is unset'
);
assert.strictEqual(
  FootyUI.getSessionId(),
  null,
  'getSessionId must return null when consent is unset'
);
assert.strictEqual(
  localStorage.getItem('footy_visitor_id'),
  null,
  'footy_visitor_id must not be written before consent'
);
assert.strictEqual(
  sessionStorage.getItem('footy_session_id'),
  null,
  'footy_session_id must not be written before consent'
);

// Error / unhandledrejection listeners must not fire gtag when consent is unset
window.dispatchEvent('error', { message: 'boom', filename: 'app.js', lineno: 10 });
window.dispatchEvent('unhandledrejection', { reason: new Error('reject') });
assert.strictEqual(
  gtagCalls.length,
  0,
  'error/unhandledrejection must not call gtag when consent is unset'
);

// Grant consent -> IDs created, trackEvent and error listeners enabled
FootyUI.FootyConsent.setConsent('granted');
const vid = FootyUI.getVisitorId();
const sid = FootyUI.getSessionId();
assert.ok(
  vid && localStorage.getItem('footy_visitor_id') === vid,
  'getVisitorId should persist ID when granted'
);
assert.ok(
  sid && sessionStorage.getItem('footy_session_id') === sid,
  'getSessionId should persist ID when granted'
);
assert.ok(fetchCalls.length > 0, 'setConsent("granted") should allow event dispatch');

gtagCalls.length = 0;
window.dispatchEvent('error', { message: 'boom', filename: 'app.js', lineno: 10 });
window.dispatchEvent('unhandledrejection', { reason: new Error('reject') });
assert.strictEqual(
  gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'exception').length,
  2,
  'error listeners should log exceptions when granted'
);

// Revoke / decline consent -> clears IDs and sends zero webhook events
fetchCalls.length = 0;
gtagCalls.length = 0;
FootyUI.FootyConsent.setConsent('denied');
assert.strictEqual(fetchCalls.length, 0, 'setConsent("denied") must send zero webhook requests');
assert.strictEqual(
  gtagCalls.filter((c) => c[0] === 'event').length,
  0,
  'setConsent("denied") must send zero gtag events'
);
assert.strictEqual(
  localStorage.getItem('footy_visitor_id'),
  null,
  'setConsent("denied") must delete footy_visitor_id'
);
assert.strictEqual(
  sessionStorage.getItem('footy_session_id'),
  null,
  'setConsent("denied") must delete footy_session_id'
);
assert.strictEqual(
  localStorage.getItem('playmaker_cookie_consent'),
  'denied',
  'playmaker_cookie_consent must be kept as strictly necessary'
);

FootyUI.trackEvent('guess', { guess: 'Messi' });
assert.strictEqual(fetchCalls.length, 0, 'trackEvent must remain blocked when denied');
assert.strictEqual(FootyUI.getVisitorId(), null, 'getVisitorId must return null when denied');
assert.strictEqual(FootyUI.getSessionId(), null, 'getSessionId must return null when denied');

gtagCalls.length = 0;
window.dispatchEvent('error', { message: 'boom', filename: 'app.js', lineno: 10 });
assert.strictEqual(gtagCalls.length, 0, 'error listener must not call gtag when denied');
console.log(
  '✓ Test 9 Passed: Strict consent gate blocks telemetry, ID storage, and error logging when unset or denied'
);

// Test 10: VAR appeal payload omits visitorId and sessionId when consent is denied
fetchCalls.length = 0;
gtagCalls.length = 0;
const lsKeysBeforeVar = Object.keys(mockStorage).slice().sort();
const ssKeysBeforeVar = Object.keys(mockSessionStorage).slice().sort();
const cookieBeforeVar = document.cookie;
FootyUI.startVarReview({
  gameId: 'top_transfers',
  puzzleNum: 1,
  guess: 'Lionel Messi',
  theme: 'Barcelona',
  context: 'Top signings',
});
const varPost = fetchCalls.find((c) => c.opts && c.opts.method === 'POST');
assert.ok(varPost, 'VAR review should still POST when consent is denied');
const varBody = JSON.parse(varPost.opts.body);
assert.strictEqual(varBody.type, 'var_check');
assert.strictEqual(
  'visitorId' in varBody,
  false,
  'var_check payload must omit visitorId when denied'
);
assert.strictEqual(
  'sessionId' in varBody,
  false,
  'var_check payload must omit sessionId when denied'
);
assert.strictEqual(
  typeof varBody.varClientToken,
  'string',
  'var_check payload must include ephemeral varClientToken when denied'
);
assert.ok(
  varBody.varClientToken.length >= 16,
  'ephemeral varClientToken must be a non-empty random token'
);
assert.deepStrictEqual(
  Object.keys(mockStorage).slice().sort(),
  lsKeysBeforeVar,
  'var_check must not write ephemeral token or IDs to localStorage when denied'
);
assert.deepStrictEqual(
  Object.keys(mockSessionStorage).slice().sort(),
  ssKeysBeforeVar,
  'var_check must not write ephemeral token or IDs to sessionStorage when denied'
);
assert.strictEqual(
  document.cookie,
  cookieBeforeVar,
  'var_check must not write cookies when denied'
);
assert.strictEqual(
  gtagCalls.length,
  0,
  'var_check must not emit analytics telemetry when consent is denied'
);
console.log(
  '✓ Test 10 Passed: VAR appeal uses in-memory varClientToken without visitorId/sessionId or storage writes when consent is denied'
);

// Test 11: FootyConsent.showBanner outputs root-relative legal links at all route depths (with and without FootyI18n)
const vm = require('vm');
function renderBannerHtmlForRoute(pathname, includeI18n = true) {
  const bodyChildren = [];
  const mockDoc = {
    readyState: 'complete',
    documentElement: {
      lang: pathname === '/es' || pathname.startsWith('/es/') ? 'es' : 'en',
      style: { setProperty: () => {} },
    },
    head: { appendChild: () => {} },
    body: {
      children: bodyChildren,
      classList: { add: () => {}, remove: () => {} },
      appendChild(el) {
        bodyChildren.push(el);
        return el;
      },
    },
    createElement: (tag) => createMockElement(tag),
    getElementById(id) {
      return bodyChildren.find((el) => el.id === id) || null;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
  };
  const mockWin = {
    location: {
      pathname,
      hostname: 'playmaker.best',
      href: `https://playmaker.best${pathname}`,
      search: '',
      hash: '',
    },
    document: mockDoc,
    addEventListener: () => {},
    removeEventListener: () => {},
    fetch: global.fetch,
    gtag: () => {},
  };
  const sandbox = {
    window: mockWin,
    document: mockDoc,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { language: 'en-US', userAgent: 'node-test' },
    dataLayer: [],
    gtag: () => {},
    fetch: global.fetch,
    console,
    setTimeout,
    clearTimeout,
  };
  sandbox.globalThis = sandbox;
  sandbox.self = mockWin;
  if (includeI18n) {
    vm.runInNewContext(i18nCode, sandbox);
    sandbox.FootyI18n = mockWin.FootyI18n;
  }
  vm.runInNewContext(footyUiCode, sandbox);
  mockWin.FootyUI.FootyConsent.showBanner();
  const banner = mockDoc.getElementById('fa-cookie-consent-banner');
  assert.ok(banner, `Consent banner must render for ${pathname}`);
  return banner.innerHTML;
}

const routeCases = [
  ['/', '/privacy.html', '/terms.html'],
  ['/es/', '/es/privacy.html', '/es/terms.html'],
  ['/games/', '/privacy.html', '/terms.html'],
  ['/es/games/', '/es/privacy.html', '/es/terms.html'],
  ['/leagues/premier-league/', '/privacy.html', '/terms.html'],
  ['/es/ligas/premier-league/', '/es/privacy.html', '/es/terms.html'],
  ['/guides/how-to-play/', '/privacy.html', '/terms.html'],
  ['/es/guias/como-jugar/', '/es/privacy.html', '/es/terms.html'],
  ['/missing/deep', '/privacy.html', '/terms.html'],
  ['/es/missing/deep', '/es/privacy.html', '/es/terms.html'],
];

for (const [route, expectedPrivacy, expectedTerms] of routeCases) {
  const htmlWithI18n = renderBannerHtmlForRoute(route, true);
  assert.ok(
    htmlWithI18n.includes(`href="${expectedPrivacy}"`),
    `Banner on ${route} (with FootyI18n) must link to ${expectedPrivacy}`
  );
  assert.ok(
    htmlWithI18n.includes(`href="${expectedTerms}"`),
    `Banner on ${route} (with FootyI18n) must link to ${expectedTerms}`
  );
  assert.ok(
    !htmlWithI18n.includes('href="../'),
    `Banner on ${route} must not use relative parent paths`
  );
  assert.ok(
    !htmlWithI18n.includes('href="privacy.html"'),
    `Banner on ${route} must not use bare relative privacy.html`
  );
  assert.ok(
    !htmlWithI18n.includes('href="terms.html"'),
    `Banner on ${route} must not use bare relative terms.html`
  );

  const htmlNoI18n = renderBannerHtmlForRoute(route, false);
  assert.ok(
    htmlNoI18n.includes(`href="${expectedPrivacy}"`),
    `Banner on ${route} (without FootyI18n) must fall back to ${expectedPrivacy}`
  );
  assert.ok(
    htmlNoI18n.includes(`href="${expectedTerms}"`),
    `Banner on ${route} (without FootyI18n) must fall back to ${expectedTerms}`
  );
}

const esRootNoI18n = renderBannerHtmlForRoute('/es', false);
assert.ok(
  esRootNoI18n.includes('href="/es/privacy.html"'),
  'Banner on /es without FootyI18n must link to /es/privacy.html'
);
assert.ok(
  esRootNoI18n.includes('href="/es/terms.html"'),
  'Banner on /es without FootyI18n must link to /es/terms.html'
);
console.log(
  '✓ Test 11 Passed: FootyConsent.showBanner uses root-relative legal links across all 10 routes with and without FootyI18n'
);

// Test 12: Direct execution of games/footy-consent-init.js verifies default-denied, stored-granted, legacy footy_consent, and private-browsing fallback
const consentInitCode = fs.readFileSync(
  path.join(__dirname, '../games/footy-consent-init.js'),
  'utf8'
);

function runConsentInit(storageMap, throwOnGet = false, code = consentInitCode) {
  const sandbox = {
    localStorage: {
      getItem: (k) => {
        if (throwOnGet) throw new Error('SecurityError');
        return Object.prototype.hasOwnProperty.call(storageMap, k) ? storageMap[k] : null;
      },
    },
    Date,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox);
  const calls = sandbox.window.dataLayer.map((args) =>
    Array.from(args).map((arg) =>
      arg && typeof arg === 'object' && !(arg instanceof Date) ? { ...arg } : arg
    )
  );
  return { sandbox, calls };
}

// 12a: Unset -> denied with wait_for_update: 500
const unsetRes = runConsentInit({});
assert.strictEqual(typeof unsetRes.sandbox.window.gtag, 'function');
assert.deepStrictEqual(unsetRes.calls[0], [
  'consent',
  'default',
  {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'denied',
    wait_for_update: 500,
  },
]);
assert.strictEqual(unsetRes.calls[1][0], 'js');
assert.ok(unsetRes.calls[1][1] instanceof Date);
assert.deepStrictEqual(unsetRes.calls[2], ['config', 'G-8BC1041NX3']);

// 12b: Stored playmaker_cookie_consent = 'granted' -> granted without wait_for_update
const grantedRes = runConsentInit({ playmaker_cookie_consent: 'granted' });
assert.deepStrictEqual(grantedRes.calls[0], [
  'consent',
  'default',
  {
    ad_storage: 'granted',
    ad_user_data: 'granted',
    ad_personalization: 'granted',
    analytics_storage: 'granted',
  },
]);

// 12c: Legacy footy_consent = 'accepted' -> granted
const legacyAcceptedRes = runConsentInit({ footy_consent: 'accepted' });
assert.deepStrictEqual(legacyAcceptedRes.calls[0], [
  'consent',
  'default',
  {
    ad_storage: 'granted',
    ad_user_data: 'granted',
    ad_personalization: 'granted',
    analytics_storage: 'granted',
  },
]);

// 12d: Legacy footy_consent = 'declined' -> denied with wait_for_update: 500
const legacyDeclinedRes = runConsentInit({ footy_consent: 'declined' });
assert.strictEqual(legacyDeclinedRes.calls[0][2].analytics_storage, 'denied');
assert.strictEqual(legacyDeclinedRes.calls[0][2].wait_for_update, 500);

// 12e: Private browsing localStorage error -> safely defaults to denied
const privateRes = runConsentInit({}, true);
assert.strictEqual(privateRes.calls[0][2].analytics_storage, 'denied');
assert.strictEqual(privateRes.calls[0][2].wait_for_update, 500);

// 12f: Minified games/footy-consent-init.min.js matches source runtime behavior
const minUnsetRes = runConsentInit({}, false, expectedConsentInitMin);
assert.deepStrictEqual(minUnsetRes.calls[0], unsetRes.calls[0]);
assert.deepStrictEqual(minUnsetRes.calls[2], unsetRes.calls[2]);
const minGrantedRes = runConsentInit(
  { playmaker_cookie_consent: 'granted' },
  false,
  expectedConsentInitMin
);
assert.deepStrictEqual(minGrantedRes.calls[0], grantedRes.calls[0]);

console.log(
  '✓ Test 12 Passed: games/footy-consent-init.js (and .min.js) handles default-denied, stored-granted, legacy footy_consent, and private-browsing fallback'
);

// Test 13: Pre-consent attribution capture, purge on setConsent('denied'), and page_view backfill on setConsent('granted')
{
  function createConsentAttributionEnv({
    url,
    referrer = '',
    sharedSessionStorage = null,
    sharedLocalStorage = null,
    readyState = 'complete',
    initialNowMs = null,
  }) {
    const parsedUrl = new URL(url);
    const lsStore = sharedLocalStorage || {};
    const ssStore = sharedSessionStorage || {};
    const localFetchCalls = [];
    const localGtagCalls = [];
    const docListeners = {};
    let currentNowMs = initialNowMs;

    const RealDate = Date;
    function MockDate(...args) {
      if (!(this instanceof MockDate)) {
        return new MockDate().toString();
      }
      if (args.length === 0 && typeof currentNowMs === 'number') {
        return new RealDate(currentNowMs);
      }
      return new RealDate(...args);
    }
    MockDate.now = () => (typeof currentNowMs === 'number' ? currentNowMs : RealDate.now());
    MockDate.parse = RealDate.parse;
    MockDate.UTC = RealDate.UTC;
    MockDate.prototype = RealDate.prototype;

    const mockDoc = {
      readyState,
      referrer,
      documentElement: { lang: 'en', style: { setProperty: () => {} } },
      head: { appendChild: () => {} },
      body: {
        children: [],
        classList: { add: () => {}, remove: () => {} },
        appendChild(el) {
          this.children.push(el);
          return el;
        },
      },
      createElement: (tag) => createMockElement(tag),
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: (ev, fn) => {
        if (!docListeners[ev]) docListeners[ev] = [];
        docListeners[ev].push(fn);
      },
      removeEventListener: (ev, fn) => {
        if (!docListeners[ev]) return;
        docListeners[ev] = docListeners[ev].filter((h) => h !== fn);
      },
      dispatchDocumentEvent: (ev, eventObj) => {
        const list = (docListeners[ev] || []).slice();
        for (const fn of list) fn(eventObj);
      },
    };
    const mockFetch = (u, opts) => {
      const parsed = opts && opts.body ? JSON.parse(opts.body) : null;
      if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
        for (const ev of parsed.events) {
          localFetchCalls.push({ url: u, opts, body: ev });
        }
      } else {
        localFetchCalls.push({ url: u, opts, body: parsed });
      }
      return Promise.resolve({
        ok: true,
        text: () => Promise.resolve('{}'),
        json: () => Promise.resolve({}),
      });
    };
    const mockGtag = (...args) => {
      localGtagCalls.push(args);
    };
    const mockWin = {
      location: {
        href: url,
        origin: parsedUrl.origin,
        hostname: parsedUrl.hostname,
        pathname: parsedUrl.pathname,
        search: parsedUrl.search,
        hash: '',
      },
      document: mockDoc,
      addEventListener: () => {},
      removeEventListener: () => {},
      fetch: mockFetch,
      gtag: mockGtag,
      dataLayer: [],
    };
    const sandbox = {
      window: mockWin,
      self: mockWin,
      document: mockDoc,
      localStorage: {
        getItem: (k) => (k in lsStore ? lsStore[k] : null),
        setItem: (k, v) => {
          lsStore[k] = String(v);
        },
        removeItem: (k) => {
          delete lsStore[k];
        },
      },
      sessionStorage: {
        getItem: (k) => (k in ssStore ? ssStore[k] : null),
        setItem: (k, v) => {
          ssStore[k] = String(v);
        },
        removeItem: (k) => {
          delete ssStore[k];
        },
      },
      navigator: { language: 'en-US', userAgent: 'node-test' },
      dataLayer: mockWin.dataLayer,
      gtag: mockGtag,
      fetch: mockFetch,
      URL,
      URLSearchParams,
      console,
      Date: typeof initialNowMs === 'number' ? MockDate : Date,
      Math,
      JSON,
      setTimeout: () => 0,
      clearTimeout: () => {},
      crypto: { randomUUID: () => '22222222-3333-4444-5555-666666666666' },
    };
    sandbox.globalThis = sandbox;
    mockWin.window = mockWin;
    vm.runInNewContext(footyUiCode, sandbox);
    return {
      FootyUI: mockWin.FootyUI,
      doc: mockDoc,
      docListeners,
      lsStore,
      ssStore,
      fetchCalls: localFetchCalls,
      gtagCalls: localGtagCalls,
      setNowMs: (ms) => {
        currentNowMs = ms;
      },
    };
  }

  // 13a. First-time visitor declines cookies -> 0 events, 0 attribution or ID keys in sessionStorage/localStorage
  const declineEnv = createConsentAttributionEnv({
    url: 'https://playmaker.best/?utm_source=tiktok&utm_medium=social_share&utm_campaign=top_transfers&utm_content=reel_1&utm_term=trivia_kw',
  });
  assert.strictEqual(
    declineEnv.fetchCalls.length,
    0,
    'Pre-consent load must send zero webhook requests'
  );
  assert.strictEqual(
    declineEnv.gtagCalls.filter((c) => c[0] === 'event').length,
    0,
    'Pre-consent load must send zero gtag events'
  );
  assert.strictEqual(
    declineEnv.lsStore.footy_visitor_id,
    undefined,
    'Pre-consent load must not write footy_visitor_id'
  );
  assert.strictEqual(
    declineEnv.ssStore.footy_session_id,
    undefined,
    'Pre-consent load must not write footy_session_id'
  );
  assert.strictEqual(declineEnv.ssStore.fa_url_source, 'tiktok');
  assert.strictEqual(declineEnv.ssStore.fa_utm_medium, 'social_share');
  assert.strictEqual(declineEnv.ssStore.fa_utm_campaign, 'top_transfers');
  assert.strictEqual(declineEnv.ssStore.fa_utm_content, 'reel_1');
  assert.strictEqual(declineEnv.ssStore.fa_utm_term, 'trivia_kw');

  declineEnv.FootyUI.FootyConsent.setConsent('denied');
  assert.strictEqual(
    declineEnv.fetchCalls.length,
    0,
    'setConsent("denied") must send zero webhook events'
  );
  assert.strictEqual(
    declineEnv.gtagCalls.filter((c) => c[0] === 'event').length,
    0,
    'setConsent("denied") must send zero gtag events'
  );
  assert.deepStrictEqual(
    Object.keys(declineEnv.ssStore),
    [],
    'setConsent("denied") must purge all attribution and session ID keys from sessionStorage'
  );
  assert.strictEqual(
    declineEnv.lsStore.footy_visitor_id,
    undefined,
    'setConsent("denied") must leave zero visitor IDs in localStorage'
  );

  // 13b. First-time visitor navigates before accepting cookies -> backfills 2 webhook page_view events (landing + destination) with distinct URLs, preserved UTMs, and 0 manual GA4 page_view
  const landingUrl =
    'https://playmaker.best/?utm_source=tiktok&utm_medium=social_share&utm_campaign=top_transfers&utm_content=reel_2&utm_term=football_quiz';
  const externalLandingRef =
    'https://www.tiktok.com/@playmaker/video/123?fbclid=strip_fbclid&league=priv_secret';
  const cleanExternalLandingRef = 'https://www.tiktok.com/@playmaker/video/123';
  const destinationUrl = 'https://playmaker.best/games/top_transfers.html?league=la-liga&replay=1';
  const sharedSS = {};
  const sharedLS = {};
  const landingEnv = createConsentAttributionEnv({
    url: landingUrl,
    referrer: externalLandingRef,
    sharedSessionStorage: sharedSS,
    sharedLocalStorage: sharedLS,
  });
  assert.strictEqual(landingEnv.fetchCalls.length, 0);
  assert.ok(
    sharedSS.fa_pre_consent_queue &&
      !sharedSS.fa_pre_consent_queue.includes('strip_fbclid') &&
      !sharedSS.fa_pre_consent_queue.includes('priv_secret'),
    'Pre-consent queue must sanitize snapshotted referrer before storing in sessionStorage'
  );

  const gameEnv = createConsentAttributionEnv({
    url: destinationUrl,
    referrer: landingUrl,
    sharedSessionStorage: sharedSS,
    sharedLocalStorage: sharedLS,
  });
  assert.strictEqual(gameEnv.fetchCalls.length, 0);

  gameEnv.FootyUI.FootyConsent.setConsent('granted');
  const webhookPageViews = gameEnv.fetchCalls.filter(
    (c) => c.body && c.body.eventName === 'page_view'
  );
  const manualGtagPageViews = gameEnv.gtagCalls.filter(
    (c) => c[0] === 'event' && c[1] === 'page_view'
  );
  assert.strictEqual(
    webhookPageViews.length,
    2,
    'setConsent("granted") must backfill both prior landing and destination webhook page_view events'
  );
  assert.strictEqual(
    manualGtagPageViews.length,
    0,
    'Backfilled page_view must not emit manual gtag("event", "page_view")'
  );
  assert.strictEqual(webhookPageViews[0].body.url, landingUrl);
  assert.strictEqual(webhookPageViews[0].body.gameId, 'lobby');
  assert.strictEqual(webhookPageViews[0].body.referrer, cleanExternalLandingRef);
  assert.strictEqual(webhookPageViews[0].body.league_id, undefined);
  assert.strictEqual(webhookPageViews[0].body.is_replay, undefined);
  assert.strictEqual(webhookPageViews[0].body.urlSource, 'tiktok');
  assert.strictEqual(webhookPageViews[0].body.utmMedium, 'social_share');
  assert.strictEqual(webhookPageViews[0].body.utmCampaign, 'top_transfers');
  assert.strictEqual(webhookPageViews[0].body.utmContent, 'reel_2');
  assert.strictEqual(webhookPageViews[0].body.utmTerm, 'football_quiz');
  assert.strictEqual(webhookPageViews[1].body.url, destinationUrl);
  assert.strictEqual(webhookPageViews[1].body.gameId, 'top_transfers');
  assert.strictEqual(webhookPageViews[1].body.referrer, landingUrl);
  assert.strictEqual(webhookPageViews[1].body.league_id, 'la-liga');
  assert.strictEqual(webhookPageViews[1].body.is_replay, true);
  assert.strictEqual(webhookPageViews[1].body.urlSource, 'tiktok');
  assert.strictEqual(webhookPageViews[1].body.utmMedium, 'social_share');
  assert.strictEqual(webhookPageViews[1].body.utmCampaign, 'top_transfers');
  assert.strictEqual(webhookPageViews[1].body.utmContent, 'reel_2');
  assert.strictEqual(webhookPageViews[1].body.utmTerm, 'football_quiz');

  // 13c. League/replay visitor navigates to a daily game before consenting -> prior league_id and is_replay persist while destination daily omits them
  const l2dSS = {};
  const l2dLS = {};
  const leagueStartUrl =
    'https://playmaker.best/games/more_or_less.html?league=premier-league&replay=1';
  const dailyEndUrl = 'https://playmaker.best/games/top_transfers.html';
  const leagueStartEnv = createConsentAttributionEnv({
    url: leagueStartUrl,
    referrer: 'https://www.google.com/?gclid=drop_me&q=premier',
    sharedSessionStorage: l2dSS,
    sharedLocalStorage: l2dLS,
  });
  assert.strictEqual(leagueStartEnv.fetchCalls.length, 0);
  const dailyEndEnv = createConsentAttributionEnv({
    url: dailyEndUrl,
    referrer: leagueStartUrl,
    sharedSessionStorage: l2dSS,
    sharedLocalStorage: l2dLS,
  });
  dailyEndEnv.FootyUI.FootyConsent.setConsent('granted');
  const l2dPageViews = dailyEndEnv.fetchCalls.filter(
    (c) => c.body && c.body.eventName === 'page_view'
  );
  assert.strictEqual(l2dPageViews.length, 2);
  assert.strictEqual(l2dPageViews[0].body.url, leagueStartUrl);
  assert.strictEqual(l2dPageViews[0].body.league_id, 'premier-league');
  assert.strictEqual(l2dPageViews[0].body.is_replay, true);
  assert.strictEqual(l2dPageViews[0].body.referrer, 'https://www.google.com/?q=premier');
  assert.strictEqual(l2dPageViews[1].body.url, dailyEndUrl);
  assert.strictEqual(l2dPageViews[1].body.league_id, undefined);
  assert.strictEqual(l2dPageViews[1].body.is_replay, undefined);
  assert.strictEqual(l2dPageViews[1].body.referrer, leagueStartUrl);

  // Calling setConsent('granted') a second time on the same page must not double-fire page_view
  gameEnv.FootyUI.FootyConsent.setConsent('granted');
  const webhookPageViewsAfter = gameEnv.fetchCalls.filter(
    (c) => c.body && c.body.eventName === 'page_view'
  );
  assert.strictEqual(
    webhookPageViewsAfter.length,
    2,
    'Repeated setConsent("granted") on same page must not duplicate destination page_view'
  );

  console.log(
    '✓ Test 13 Passed: Pre-consent attribution persists across navigation, purges on decline, and backfills distinct landing and destination webhook page_views on grant'
  );

  // Test 14: Pre-consent queue buffers up to 20 events in sessionStorage when consent=null, flushes on grant, clears on deny
  {
    // 14a: Pre-consent buffering, shallow copy isolation, zero localStorage writes, sessionStorage persistence cleared on grant
    const env = createConsentAttributionEnv({
      url: 'https://playmaker.best/games/anyone_but.html',
    });
    const mutableParams = {
      gameId: 'anyone_but',
      method: 'cta_button',
      is_auto_open: true,
      duration_ms: 420,
    };
    env.FootyUI.trackEvent('how_to_play_auto_open', { gameId: 'anyone_but' });
    env.FootyUI.trackEvent('how_to_play_close', mutableParams);
    mutableParams.method = 'mutated_after_call';

    assert.strictEqual(env.fetchCalls.length, 0, 'Queued pre-consent events must not POST');
    assert.strictEqual(
      env.gtagCalls.filter((c) => c[0] === 'event').length,
      0,
      'Queued pre-consent events must not call gtag'
    );
    assert.deepStrictEqual(
      Object.keys(env.lsStore),
      [],
      'Pre-consent queue must not write anything to localStorage'
    );
    assert.deepStrictEqual(
      Object.keys(env.ssStore),
      ['fa_pre_consent_queue'],
      'Pre-consent queue must persist queued events to sessionStorage until consent decision'
    );

    env.FootyUI.FootyConsent.setConsent('granted');
    assert.strictEqual(
      env.ssStore.fa_pre_consent_queue,
      undefined,
      'Pre-consent queue must be cleared from sessionStorage immediately on consent grant'
    );
    const eventNames = env.fetchCalls.map((c) => c.body && c.body.eventName);
    assert.deepStrictEqual(
      eventNames,
      ['page_view', 'how_to_play_auto_open', 'how_to_play_close', 'cookie_consent_decision'],
      'setConsent("granted") must flush pre-consent events after page_view and before cookie_consent_decision'
    );
    assert.strictEqual(
      env.fetchCalls[2].body.method,
      'cta_button',
      'Queued params must be shallow-copied so caller mutation does not corrupt flushed payload'
    );
    assert.strictEqual(env.fetchCalls[2].body.is_auto_open, true);
    assert.strictEqual(env.fetchCalls[2].body.duration_ms, 420);

    const gtagClose = env.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'how_to_play_close');
    assert.ok(gtagClose, 'Flushed how_to_play_close must also forward to GA4 gtag');
    assert.strictEqual(gtagClose[2].method, 'cta_button');
    assert.strictEqual(gtagClose[2].is_auto_open, true);
    assert.strictEqual(gtagClose[2].duration_ms, 420);

    // Second setConsent('granted') must not re-flush drained queue
    env.fetchCalls.length = 0;
    env.FootyUI.FootyConsent.setConsent('granted');
    assert.deepStrictEqual(
      env.fetchCalls.map((c) => c.body && c.body.eventName),
      ['cookie_consent_decision'],
      'Repeated setConsent("granted") must not replay already-flushed events'
    );

    // 14b: Queue is strictly bounded to 20 entries in RAM (including load-time page_view)
    const capEnv = createConsentAttributionEnv({
      url: 'https://playmaker.best/games/top_transfers.html',
    });
    for (let i = 1; i <= 25; i += 1) {
      capEnv.FootyUI.trackEvent(`custom_pre_consent_${i}`, { extraDetails: `seq:${i}` });
    }
    assert.strictEqual(capEnv.fetchCalls.length, 0);
    capEnv.FootyUI.FootyConsent.setConsent('granted');
    const flushedCapEvents = capEnv.fetchCalls.slice(0, -1).map((c) => c.body && c.body.eventName);
    const replayedCustom = flushedCapEvents.filter(
      (name) => name && name.startsWith('custom_pre_consent_')
    );
    assert.strictEqual(
      flushedCapEvents.length,
      20,
      'Pre-consent queue must cap at 20 entries including queued page_view'
    );
    assert.strictEqual(flushedCapEvents[0], 'page_view', 'Queued page_view must flush first');
    assert.strictEqual(replayedCustom.length, 19);
    assert.strictEqual(replayedCustom[0], 'custom_pre_consent_1');
    assert.strictEqual(replayedCustom[18], 'custom_pre_consent_19');

    // 14c: setConsent('denied') clears queue so later setConsent('granted') does not replay pre-denial events
    const denyEnv = createConsentAttributionEnv({
      url: 'https://playmaker.best/games/anyone_but.html',
    });
    denyEnv.FootyUI.trackEvent('how_to_play_auto_open', { gameId: 'anyone_but' });
    denyEnv.FootyUI.trackEvent('how_to_play_close', {
      gameId: 'anyone_but',
      method: 'escape',
      is_auto_open: true,
      duration_ms: 150,
    });
    denyEnv.FootyUI.FootyConsent.setConsent('denied');
    assert.strictEqual(
      denyEnv.ssStore.fa_pre_consent_queue,
      undefined,
      'Pre-consent queue must be cleared from sessionStorage immediately on consent denial'
    );
    assert.strictEqual(denyEnv.fetchCalls.length, 0);
    assert.strictEqual(denyEnv.gtagCalls.filter((c) => c[0] === 'event').length, 0);

    // Events emitted while denied must also not queue
    denyEnv.FootyUI.trackEvent('how_to_play_open', { gameId: 'anyone_but' });
    denyEnv.FootyUI.FootyConsent.setConsent('granted');
    assert.deepStrictEqual(
      denyEnv.fetchCalls.map((c) => c.body && c.body.eventName),
      ['page_view', 'cookie_consent_decision'],
      'Events queued before denial or emitted while denied must never replay on later grant'
    );

    // 14d: Full pre-consent gameplay funnel buffers page_view + game_start (deduplicated) + all core gameplay events + game_end with original timestamps
    const baseMs = Date.parse('2026-04-15T10:00:00.000Z');
    const playEnv = createConsentAttributionEnv({
      url: 'https://playmaker.best/games/anyone_but.html',
      initialNowMs: baseMs,
    });
    const makeGuessKeydown = () => ({
      type: 'keydown',
      key: 'a',
      target: {
        closest: (sel) => (sel === '#guess-input' ? { id: 'guess-input', disabled: false } : null),
      },
    });
    const makeMoreOrLessClick = () => ({
      type: 'click',
      target: {
        closest: (sel) =>
          sel === '#btn-more, #btn-less'
            ? {
                id: 'btn-more',
                tagName: 'BUTTON',
                disabled: false,
                hasAttribute: () => false,
                getAttribute: () => null,
              }
            : null,
      },
    });

    // Repeated keydowns, #btn-more clicks, and page_view calls before consent must deduplicate
    playEnv.setNowMs(baseMs + 500);
    playEnv.FootyUI.trackEvent('page_view');
    playEnv.setNowMs(baseMs + 1000);
    playEnv.doc.dispatchDocumentEvent('keydown', makeGuessKeydown());
    playEnv.setNowMs(baseMs + 2000);
    playEnv.doc.dispatchDocumentEvent('keydown', makeGuessKeydown());
    playEnv.doc.dispatchDocumentEvent('click', makeMoreOrLessClick());

    playEnv.setNowMs(baseMs + 5000);
    playEnv.FootyUI.trackGuess({ guess: 'Pedri', isCorrect: true });
    playEnv.setNowMs(baseMs + 8000);
    playEnv.FootyUI.trackHint({ step: 1 });
    playEnv.setNowMs(baseMs + 11000);
    playEnv.FootyUI.trackSkip({ step: 2 });
    playEnv.setNowMs(baseMs + 14000);
    playEnv.FootyUI.trackExtraLife({ lives: 4 });
    playEnv.setNowMs(baseMs + 17000);
    playEnv.FootyUI.trackGiveUp({ score: 2, maxScore: 5 });
    playEnv.setNowMs(baseMs + 20000);
    const playModal = new playEnv.FootyUI.FootyModal('end-game-modal');
    playModal.show({ won: false, outcome: 'loss', score: 2, maxScore: 5 });

    // Strictly zero network/gtag/storage writes before consent
    assert.strictEqual(
      playEnv.fetchCalls.length,
      0,
      'Pre-consent gameplay must trigger 0 fetch calls'
    );
    assert.strictEqual(
      playEnv.gtagCalls.filter((c) => c[0] === 'event').length,
      0,
      'Pre-consent gameplay must trigger 0 gtag events'
    );
    assert.deepStrictEqual(
      Object.keys(playEnv.lsStore),
      [],
      'Pre-consent gameplay must not write to localStorage'
    );
    assert.ok(
      Object.prototype.hasOwnProperty.call(playEnv.ssStore, 'fa_pre_consent_queue'),
      'Pre-consent gameplay must persist queued events in sessionStorage'
    );

    // Grant consent 60s later -> flush in capture order with original timestamps (page_view at load time), then cookie_consent_decision
    playEnv.setNowMs(baseMs + 60000);
    playEnv.FootyUI.FootyConsent.setConsent('granted');
    assert.strictEqual(
      playEnv.ssStore.fa_pre_consent_queue,
      undefined,
      'Pre-consent queue must be cleared from sessionStorage on consent grant'
    );
    assert.deepStrictEqual(
      playEnv.fetchCalls.map((c) => c.body.eventName),
      [
        'page_view',
        'game_start',
        'guess',
        'hint',
        'skip',
        'extra_life',
        'give_up',
        'game_end',
        'cookie_consent_decision',
      ],
      'Grant must emit page_view, flushed gameplay funnel in capture order, then cookie_consent_decision'
    );
    assert.strictEqual(
      playEnv.fetchCalls[0].body.timestamp,
      new Date(baseMs).toISOString(),
      'Flushed page_view must carry its original load-time timestamp earlier than gameplay events'
    );
    assert.strictEqual(playEnv.fetchCalls[1].body.timestamp, new Date(baseMs + 1000).toISOString());
    assert.strictEqual(playEnv.fetchCalls[2].body.timestamp, new Date(baseMs + 5000).toISOString());
    assert.strictEqual(playEnv.fetchCalls[3].body.timestamp, new Date(baseMs + 8000).toISOString());
    assert.strictEqual(
      playEnv.fetchCalls[4].body.timestamp,
      new Date(baseMs + 11000).toISOString()
    );
    assert.strictEqual(
      playEnv.fetchCalls[5].body.timestamp,
      new Date(baseMs + 14000).toISOString()
    );
    assert.strictEqual(
      playEnv.fetchCalls[6].body.timestamp,
      new Date(baseMs + 17000).toISOString()
    );
    assert.strictEqual(
      playEnv.fetchCalls[7].body.timestamp,
      new Date(baseMs + 20000).toISOString()
    );
    assert.strictEqual(
      playEnv.fetchCalls[8].body.timestamp,
      new Date(baseMs + 60000).toISOString()
    );

    // 14e: Synthesized game_start forwards queuedTimestamp of triggering gameplay event while page_view keeps load timestamp
    const synthEnv = createConsentAttributionEnv({
      url: 'https://playmaker.best/games/passport_fc.html',
      initialNowMs: baseMs,
    });
    synthEnv.setNowMs(baseMs + 7500);
    synthEnv.FootyUI.trackGuess({ guess: 'Rodri', isCorrect: true });
    synthEnv.setNowMs(baseMs + 45000);
    synthEnv.FootyUI.FootyConsent.setConsent('granted');
    assert.deepStrictEqual(
      synthEnv.fetchCalls.map((c) => c.body.eventName),
      ['page_view', 'game_start', 'guess', 'cookie_consent_decision']
    );
    assert.strictEqual(
      synthEnv.fetchCalls[0].body.timestamp,
      new Date(baseMs).toISOString(),
      'page_view must keep its original load timestamp before synthesized game_start'
    );
    assert.strictEqual(
      synthEnv.fetchCalls[1].body.timestamp,
      new Date(baseMs + 7500).toISOString(),
      'Synthesized game_start must inherit triggering gameplay event queuedTimestamp'
    );
    assert.strictEqual(
      synthEnv.fetchCalls[2].body.timestamp,
      new Date(baseMs + 7500).toISOString()
    );
    assert.strictEqual(
      synthEnv.fetchCalls[3].body.timestamp,
      new Date(baseMs + 45000).toISOString()
    );

    // 14f: Queue overflow (>20 pre-consent events) keeps length at 20 and preserves page_view, game_start, and game_end
    const overflowEnv = createConsentAttributionEnv({
      url: 'https://playmaker.best/games/top_transfers.html',
      initialNowMs: baseMs,
    });
    overflowEnv.setNowMs(baseMs + 1000);
    overflowEnv.doc.dispatchDocumentEvent('keydown', makeGuessKeydown());
    for (let i = 1; i <= 25; i += 1) {
      overflowEnv.setNowMs(baseMs + 1000 + i * 1000);
      overflowEnv.FootyUI.trackGuess({ guess: `Player ${i}`, isCorrect: false });
    }
    overflowEnv.setNowMs(baseMs + 30000);
    overflowEnv.FootyUI.trackGameEnd({ won: true, outcome: 'win', score: 10, maxScore: 10 });
    assert.strictEqual(overflowEnv.fetchCalls.length, 0);

    overflowEnv.setNowMs(baseMs + 40000);
    overflowEnv.FootyUI.FootyConsent.setConsent('granted');
    const flushedEvents = overflowEnv.fetchCalls.slice(0, -1); // exclude cookie_consent_decision
    assert.strictEqual(
      flushedEvents.length,
      20,
      'Pre-consent queue must stay capped at 20 entries when game_end arrives at capacity'
    );
    assert.strictEqual(
      flushedEvents[0].body.eventName,
      'page_view',
      'page_view must be protected from overflow eviction'
    );
    assert.strictEqual(
      flushedEvents[1].body.eventName,
      'game_start',
      'game_start must be protected from overflow eviction'
    );
    assert.strictEqual(
      flushedEvents[19].body.eventName,
      'game_end',
      'game_end must be preserved by evicting oldest non-protected entry'
    );
    assert.strictEqual(
      flushedEvents[19].body.timestamp,
      new Date(baseMs + 30000).toISOString(),
      'Preserved game_end must keep its original capture timestamp'
    );

    // 14g: setConsent('denied') clears queued gameplay events and page_view and resets RAM guards
    const denyGameplayEnv = createConsentAttributionEnv({
      url: 'https://playmaker.best/games/anyone_but.html',
      initialNowMs: baseMs,
    });
    denyGameplayEnv.setNowMs(baseMs + 1000);
    denyGameplayEnv.doc.dispatchDocumentEvent('keydown', makeGuessKeydown());
    denyGameplayEnv.FootyUI.trackGuess({ guess: 'Modric', isCorrect: true });
    denyGameplayEnv.FootyUI.trackGameEnd({ won: true, outcome: 'win', score: 5, maxScore: 5 });
    denyGameplayEnv.FootyUI.FootyConsent.setConsent('denied');
    assert.strictEqual(denyGameplayEnv.fetchCalls.length, 0);
    assert.strictEqual(denyGameplayEnv.gtagCalls.filter((c) => c[0] === 'event').length, 0);

    denyGameplayEnv.setNowMs(baseMs + 90000);
    denyGameplayEnv.FootyUI.FootyConsent.setConsent('granted');
    assert.deepStrictEqual(
      denyGameplayEnv.fetchCalls.map((c) => c.body.eventName),
      ['page_view', 'cookie_consent_decision'],
      'Pre-denial page_view and gameplay events must never replay on later grant'
    );
    assert.strictEqual(
      denyGameplayEnv.fetchCalls[0].body.timestamp,
      new Date(baseMs + 90000).toISOString(),
      'Fresh page_view after denial+grant must carry the grant timestamp, not the cleared pre-denial timestamp'
    );
    // Because clearPreConsentEvents reset hasQueuedGameStart and listeners stayed attached, new interaction fires game_start
    denyGameplayEnv.doc.dispatchDocumentEvent('keydown', makeGuessKeydown());
    denyGameplayEnv.FootyUI.flushAnalyticsBatch();
    assert.strictEqual(
      denyGameplayEnv.fetchCalls.filter((c) => c.body.eventName === 'game_start').length,
      1,
      'After denial cleared RAM guard and consent was later granted, new interaction must fire game_start'
    );

    // 14h: Priority eviction preserves all protected funnel & conversion events at 20-entry capacity
    const priorityEnv = createConsentAttributionEnv({
      url: 'https://playmaker.best/games/top_scorers.html',
      initialNowMs: baseMs,
    });
    priorityEnv.setNowMs(baseMs + 500);
    priorityEnv.FootyUI.trackEvent('challenge_link_opened', { gameId: 'top_scorers' });
    priorityEnv.setNowMs(baseMs + 1000);
    priorityEnv.doc.dispatchDocumentEvent('keydown', makeGuessKeydown());
    for (let i = 1; i <= 25; i += 1) {
      priorityEnv.setNowMs(baseMs + 1000 + i * 1000);
      priorityEnv.FootyUI.trackGuess({ guess: `Scorer ${i}`, isCorrect: i <= 10 });
    }
    priorityEnv.setNowMs(baseMs + 30000);
    priorityEnv.FootyUI.trackGameEnd({ won: true, outcome: 'win', score: 10, maxScore: 10 });
    priorityEnv.setNowMs(baseMs + 31000);
    priorityEnv.FootyUI.trackEvent('challenge_completed', { challenge_result: 'win' });
    priorityEnv.setNowMs(baseMs + 32000);
    priorityEnv.FootyUI.trackEvent('share', { method: 'copy', share_surface: 'end_modal' });
    assert.strictEqual(priorityEnv.fetchCalls.length, 0);

    priorityEnv.setNowMs(baseMs + 50000);
    priorityEnv.FootyUI.FootyConsent.setConsent('granted');
    const priorityFlushed = priorityEnv.fetchCalls.slice(0, -1); // exclude cookie_consent_decision
    const priorityNames = priorityFlushed.map((c) => c.body.eventName);
    assert.strictEqual(
      priorityFlushed.length,
      20,
      'Queue must remain capped at 20 entries after priority evictions'
    );
    assert.strictEqual(priorityNames[0], 'page_view');
    assert.strictEqual(priorityNames[1], 'challenge_link_opened');
    assert.strictEqual(priorityNames[2], 'game_start');
    assert.strictEqual(priorityNames[17], 'game_end');
    assert.strictEqual(priorityNames[18], 'challenge_completed');
    assert.strictEqual(priorityNames[19], 'share');
    // Middle 14 entries must be surviving guesses (Scorer 4..17; Scorer 1..3 evicted by game_end, challenge_completed, share)
    const survivingGuesses = priorityFlushed.slice(3, 17).map((c) => c.body.guess);
    assert.strictEqual(survivingGuesses.length, 14);
    assert.strictEqual(survivingGuesses[0], 'Scorer 4');
    assert.strictEqual(survivingGuesses[13], 'Scorer 17');
    assert.strictEqual(priorityFlushed[0].body.timestamp, new Date(baseMs).toISOString());
    assert.strictEqual(priorityFlushed[17].body.timestamp, new Date(baseMs + 30000).toISOString());
    assert.strictEqual(priorityFlushed[18].body.timestamp, new Date(baseMs + 31000).toISOString());
    assert.strictEqual(priorityFlushed[19].body.timestamp, new Date(baseMs + 32000).toISOString());

    console.log(
      '✓ Test 14 Passed: RAM-only pre-consent queue buffers page_view + gameplay funnel with timestamps, enforces 20-entry cap with priority eviction, flushes before consent decision, and clears on deny'
    );
  }

  // Test 15: _syncBannerMetrics re-runs on banner animationend (capturing desktop bottom offset) and resets --fa-consent-height to 0px on dismiss
  {
    const rootCssVars = {};
    const bodyClasses = new Set();
    const bodyChildren = [];
    let rectTop = 748; // During fa-banner-in translateY(16px) on 800px desktop viewport

    const mockDoc = {
      readyState: 'complete',
      documentElement: {
        lang: 'en',
        style: {
          setProperty(k, v) {
            rootCssVars[k] = String(v);
          },
          getPropertyValue(k) {
            return rootCssVars[k] || '';
          },
        },
      },
      head: { appendChild: () => {} },
      body: {
        children: bodyChildren,
        classList: {
          add(c) {
            bodyClasses.add(c);
          },
          remove(c) {
            bodyClasses.delete(c);
          },
          contains(c) {
            return bodyClasses.has(c);
          },
        },
        appendChild(el) {
          bodyChildren.push(el);
          return el;
        },
      },
      createElement(tag) {
        const el = createMockElement(tag);
        el.offsetHeight = 56;
        el.getBoundingClientRect = () => ({ top: rectTop, bottom: rectTop + 56, height: 56 });
        el.remove = () => {
          const idx = bodyChildren.indexOf(el);
          if (idx >= 0) bodyChildren.splice(idx, 1);
        };
        return el;
      },
      getElementById(id) {
        return bodyChildren.find((el) => el.id === id) || null;
      },
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const mockWin = {
      innerHeight: 800,
      location: {
        pathname: '/games/teammates.html',
        hostname: 'playmaker.best',
        href: 'https://playmaker.best/games/teammates.html',
        search: '',
        hash: '',
      },
      document: mockDoc,
      addEventListener: () => {},
      removeEventListener: () => {},
      fetch: global.fetch,
      gtag: () => {},
      dataLayer: [],
    };
    const sandbox = {
      window: mockWin,
      self: mockWin,
      document: mockDoc,
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      navigator: { language: 'en-US', userAgent: 'node-test' },
      dataLayer: mockWin.dataLayer,
      gtag: () => {},
      fetch: global.fetch,
      console,
      Math,
      setTimeout: () => 1,
      clearTimeout: () => {},
    };
    sandbox.globalThis = sandbox;
    mockWin.window = mockWin;
    vm.runInNewContext(footyUiCode, sandbox);

    const banner = mockDoc.getElementById('fa-cookie-consent-banner');
    assert.ok(banner, 'Banner must render on initial visit');
    assert.strictEqual(
      rootCssVars['--fa-consent-height'],
      '56px',
      'Initial measurement during translateY(16px) captures 56px'
    );
    assert.ok(
      banner.listeners.animationend && banner.listeners.animationend.length === 1,
      'Banner must register an animationend listener to re-sync metrics'
    );

    // Simulate fa-banner-in completing at desktop bottom: 12px (800 - 12 - 56 = 732)
    rectTop = 732;
    banner.listeners.animationend[0]();
    assert.strictEqual(
      rootCssVars['--fa-consent-height'],
      '68px',
      'animationend must re-sync --fa-consent-height to full desktop offset (800 - 732 = 68px)'
    );

    // Dismissing banner resets --fa-consent-height to 0px and ignores late animationend while hiding
    mockWin.FootyUI.FootyConsent.hideBanner();
    assert.strictEqual(
      rootCssVars['--fa-consent-height'],
      '0px',
      'hideBanner must reset --fa-consent-height to 0px'
    );
    assert.strictEqual(
      bodyClasses.has('fa-consent-open'),
      false,
      'hideBanner must remove body.fa-consent-open'
    );
    banner.listeners.animationend[0]();
    assert.strictEqual(
      rootCssVars['--fa-consent-height'],
      '0px',
      'Late animationend during banner hide must not overwrite 0px'
    );

    console.log(
      '✓ Test 15 Passed: _syncBannerMetrics re-runs on animationend and resets --fa-consent-height to 0px on dismiss'
    );
  }

  // Test 16: Verify games/footy-consent-init.js and games/footy-consent-init.min.js scrub page_location on gtag('config', ...) without mutating window.location
  {
    const consentInitSrc = fs.readFileSync(
      path.join(__dirname, '../games/footy-consent-init.js'),
      'utf8'
    );
    const consentInitMin = fs.readFileSync(
      path.join(__dirname, '../games/footy-consent-init.min.js'),
      'utf8'
    );
    const cases = [
      {
        label: 'private ?league=AB12CD stripped',
        href: 'https://playmaker.best/?league=AB12CD',
        expected: 'https://playmaker.best/',
      },
      {
        label: 'private ?league=AB12CD&fbclid=123 stripped while keeping utm_source',
        href: 'https://playmaker.best/?league=AB12CD&fbclid=123&utm_source=whatsapp',
        expected: 'https://playmaker.best/?utm_source=whatsapp',
      },
      {
        label: 'private #league=AB12CD stripped',
        href: 'https://playmaker.best/#league=AB12CD',
        expected: 'https://playmaker.best/',
      },
      {
        label: '?c=token stripped',
        href: 'https://playmaker.best/games/linem_up.html?c=abc123token',
        expected: 'https://playmaker.best/games/linem_up.html',
      },
      {
        label: '#c=token stripped',
        href: 'https://playmaker.best/games/linem_up.html#c=abc123token',
        expected: 'https://playmaker.best/games/linem_up.html',
      },
      {
        label: 'ad click IDs (fbclid, gclid, ttclid, twclid, msclkid) stripped',
        href: 'https://playmaker.best/?fbclid=1&gclid=2&ttclid=3&twclid=4&msclkid=5',
        expected: 'https://playmaker.best/',
      },
      {
        label: '/index.html normalized to /',
        href: 'https://playmaker.best/index.html',
        expected: 'https://playmaker.best/',
      },
      {
        label: '/es/index.html normalized to /es/',
        href: 'https://playmaker.best/es/index.html?fbclid=xyz',
        expected: 'https://playmaker.best/es/',
      },
      {
        label: 'public ?league=ligue-1 preserved',
        href: 'https://playmaker.best/games/top_scorers.html?league=ligue-1',
        expected: 'https://playmaker.best/games/top_scorers.html?league=ligue-1',
      },
      {
        label: 'Spanish alias ?league=mundial preserved',
        href: 'https://playmaker.best/es/games/top_scorers.html?league=mundial&fbclid=999',
        expected: 'https://playmaker.best/es/games/top_scorers.html?league=mundial',
      },
      {
        label: 'public ?league=europa-league preserved while private code stripped',
        href: 'https://playmaker.best/games/top_scorers.html?league=AB12CD&league=europa-league',
        expected: 'https://playmaker.best/games/top_scorers.html?league=europa-league',
      },
      {
        label: 'public ?league=brasileirao preserved while private code and click ID stripped',
        href: 'https://playmaker.best/pt/games/top_scorers.html?league=brasileirao&league=AB12CD&fbclid=777',
        expected: 'https://playmaker.best/pt/games/top_scorers.html?league=brasileirao',
      },
      {
        label: 'public ?league=copa-libertadores preserved while private code stripped',
        href: 'https://playmaker.best/pt/games/linem_up.html?league=XY98ZW&league=copa-libertadores',
        expected: 'https://playmaker.best/pt/games/linem_up.html?league=copa-libertadores',
      },
      {
        label: 'benign anchor #faq preserved',
        href: 'https://playmaker.best/index.html#faq',
        expected: 'https://playmaker.best/#faq',
      },
    ];

    for (const [variantName, code] of [
      ['footy-consent-init.js', consentInitSrc],
      ['footy-consent-init.min.js', consentInitMin],
    ]) {
      for (const tc of cases) {
        const parsed = new URL(tc.href);
        const locObj = {
          href: tc.href,
          pathname: parsed.pathname,
          search: parsed.search,
          hash: parsed.hash,
          hostname: parsed.hostname,
        };
        const mockWin = {
          location: locObj,
          dataLayer: [],
          addEventListener: () => {},
        };
        mockWin.window = mockWin;
        const sandbox = {
          window: mockWin,
          document: {
            documentElement: {
              setAttribute: () => {},
              classList: { add: () => {}, remove: () => {} },
            },
            querySelector: () => null,
            head: { appendChild: () => {} },
            createElement: () => ({ setAttribute: () => {} }),
          },
          localStorage: {
            getItem: () => {
              throw new Error('Private browsing SecurityError');
            },
          },
          URL,
          URLSearchParams,
          Date,
        };
        vm.runInNewContext(code, sandbox);

        const consentEntry = mockWin.dataLayer.find(
          (args) => args[0] === 'consent' && args[1] === 'default'
        );
        assert.ok(consentEntry, `${variantName} (${tc.label}) must emit consent default`);
        assert.strictEqual(
          consentEntry[2].analytics_storage,
          'denied',
          `${variantName} (${tc.label}) must default analytics_storage to denied on storage error`
        );
        assert.strictEqual(
          consentEntry[2].wait_for_update,
          500,
          `${variantName} (${tc.label}) must preserve wait_for_update: 500`
        );

        const configEntry = mockWin.dataLayer.find(
          (args) => args[0] === 'config' && args[1] === 'G-8BC1041NX3'
        );
        assert.ok(configEntry, `${variantName} (${tc.label}) must emit gtag config`);
        assert.strictEqual(
          configEntry[2]?.page_location,
          tc.expected,
          `${variantName} (${tc.label}) page_location mismatch`
        );
        assert.strictEqual(
          locObj.href,
          tc.href,
          `${variantName} (${tc.label}) must never mutate window.location.href`
        );
        assert.strictEqual(
          locObj.search,
          parsed.search,
          `${variantName} (${tc.label}) must never mutate window.location.search`
        );
      }
    }

    console.log(
      '✓ Test 16 Passed: footy-consent-init.js and footy-consent-init.min.js scrub page_location on gtag config without mutating window.location'
    );
  }
}

// Test 17: FootyConsent.setConsent stamps playmaker_pwa_first_visit_utc on Day 1 without pre-consent writes
{
  localStorage.clear();
  assert.strictEqual(
    localStorage.getItem('playmaker_pwa_first_visit_utc'),
    null,
    'Fresh session must NOT stamp playmaker_pwa_first_visit_utc before consent'
  );

  const expectedUtcToday = new Date().toISOString().slice(0, 10);
  FootyUI.FootyConsent.setConsent('granted');
  assert.strictEqual(
    localStorage.getItem('playmaker_pwa_first_visit_utc'),
    expectedUtcToday,
    'FootyConsent.setConsent("granted") must stamp playmaker_pwa_first_visit_utc with today UTC date (YYYY-MM-DD)'
  );

  // Changing stored date to yesterday preserves it across subsequent setConsent calls
  localStorage.setItem('playmaker_pwa_first_visit_utc', '2020-01-01');
  FootyUI.FootyConsent.setConsent('granted');
  assert.strictEqual(
    localStorage.getItem('playmaker_pwa_first_visit_utc'),
    '2020-01-01',
    'Existing playmaker_pwa_first_visit_utc must not be overwritten on subsequent consent updates'
  );
  console.log(
    '✓ Test 17 Passed: FootyConsent.setConsent stamps playmaker_pwa_first_visit_utc immediately on consent and preserves earlier UTC dates'
  );
}

// Test 18: Overlay z-index hierarchy (40), modal deferral/suspend/resume via footy:dialog-change, forced settings trigger, and deferred CSS readiness gating
{
  const deferredTokensCss = fs.readFileSync(
    path.join(__dirname, '../src/footy-ui/css/deferred-tokens.css'),
    'utf8'
  );
  const consentCss = fs.readFileSync(
    path.join(__dirname, '../src/footy-ui/css/consent.css'),
    'utf8'
  );
  assert(
    /--fa-z-consent:\s*40;/.test(deferredTokensCss),
    'deferred-tokens.css must set --fa-z-consent: 40'
  );
  assert(
    /z-index:\s*var\(--fa-z-consent,\s*40\);/.test(consentCss),
    'consent.css must set z-index fallback to 40'
  );

  // Isolated VM harness to verify dialog deferral + deferred CSS readiness gating
  const bodyChildren = [];
  const winListeners = {};
  const linkListeners = {};
  const deferredLink = {
    media: 'print',
    sheet: null,
    getAttribute(k) {
      return k === 'media' ? this.media : null;
    },
    addEventListener(ev, fn) {
      if (!linkListeners[ev]) linkListeners[ev] = [];
      linkListeners[ev].push(fn);
    },
    removeEventListener(ev, fn) {
      if (!linkListeners[ev]) return;
      linkListeners[ev] = linkListeners[ev].filter((h) => h !== fn);
    },
  };
  let dialogOpen = true;
  const mockDoc = {
    readyState: 'complete',
    documentElement: { lang: 'en', style: { setProperty: () => {} } },
    head: { appendChild: () => {} },
    body: {
      children: bodyChildren,
      classList: {
        _set: new Set(),
        add(...c) {
          c.forEach((x) => this._set.add(x));
        },
        remove(...c) {
          c.forEach((x) => this._set.delete(x));
        },
        contains(c) {
          return this._set.has(c);
        },
      },
      appendChild(el) {
        bodyChildren.push(el);
        return el;
      },
    },
    createElement: (tag) => {
      const el = createMockElement(tag);
      const cls = new Set();
      el.classList = {
        add: (...c) => c.forEach((x) => cls.add(x)),
        remove: (...c) => c.forEach((x) => cls.delete(x)),
        contains: (c) => cls.has(c),
      };
      el.removeAttribute = (k) => delete el.attributes[k];
      return el;
    },
    getElementById(id) {
      return bodyChildren.find((el) => el.id === id) || null;
    },
    querySelector(sel) {
      if (sel.includes('footy-ui-deferred')) return deferredLink;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: () => {},
  };
  const mockWin = {
    location: {
      pathname: '/games/this_and_that.html',
      hostname: 'playmaker.best',
      href: 'https://playmaker.best/games/this_and_that.html',
      search: '',
      hash: '',
    },
    document: mockDoc,
    addEventListener(ev, fn) {
      if (!winListeners[ev]) winListeners[ev] = [];
      winListeners[ev].push(fn);
    },
    removeEventListener(ev, fn) {
      if (!winListeners[ev]) return;
      winListeners[ev] = winListeners[ev].filter((h) => h !== fn);
    },
    dispatchEvent(ev) {
      const t = typeof ev === 'string' ? ev : ev?.type;
      (winListeners[t] || []).forEach((h) => h(ev));
    },
    fetch: global.fetch,
    gtag: () => {},
  };
  const sandbox = {
    window: mockWin,
    document: mockDoc,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { language: 'en-US', userAgent: 'node-test' },
    dataLayer: [],
    gtag: () => {},
    fetch: global.fetch,
    console,
    setTimeout,
    clearTimeout,
  };
  sandbox.globalThis = sandbox;
  sandbox.self = mockWin;
  vm.runInNewContext(i18nCode, sandbox);
  sandbox.FootyI18n = mockWin.FootyI18n;
  vm.runInNewContext(footyUiCode, sandbox);

  // Override FootyDialog.isOpen to simulate an active modal
  mockWin.FootyUI.FootyDialog.isOpen = () => dialogOpen;
  mockWin.FootyUI.FootyConsent.showBanner();
  assert.strictEqual(
    mockDoc.getElementById('fa-cookie-consent-banner'),
    null,
    'Banner must not mount while a modal dialog is open'
  );

  // Close modal while deferred CSS is still pending (media="print", sheet=null) -> still must NOT mount unstyled
  dialogOpen = false;
  mockWin.dispatchEvent({ type: 'footy:dialog-change' });
  assert.strictEqual(
    mockDoc.getElementById('fa-cookie-consent-banner'),
    null,
    'Banner must wait for footy-ui-deferred CSS before mounting'
  );

  // Deferred CSS finishes loading -> banner mounts immediately
  deferredLink.media = 'all';
  deferredLink.sheet = {};
  (linkListeners.load || []).slice().forEach((fn) => fn());
  const mountedBanner = mockDoc.getElementById('fa-cookie-consent-banner');
  assert.ok(mountedBanner, 'Banner must mount once dialog closes and deferred CSS is ready');
  assert.strictEqual(
    mountedBanner.classList.contains('fa-consent-deferred'),
    false,
    'Mounted banner must be visible'
  );

  // Opening another modal suspends (hides) the banner without removing it from DOM
  dialogOpen = true;
  mockWin.dispatchEvent({ type: 'footy:dialog-change' });
  assert.strictEqual(
    mountedBanner.classList.contains('fa-consent-deferred'),
    true,
    'Opening a modal must suspend the mounted cookie banner'
  );
  assert.strictEqual(
    mockDoc.body.classList.contains('fa-consent-open'),
    false,
    'Suspending banner must clear body.fa-consent-open'
  );

  // Closing the modal resumes the banner when consent is still unset
  dialogOpen = false;
  mockWin.dispatchEvent({ type: 'footy:dialog-change' });
  assert.strictEqual(
    mountedBanner.classList.contains('fa-consent-deferred'),
    false,
    'Closing the last modal must resume the suspended cookie banner'
  );

  // Explicit cookie-settings trigger forces banner display even if a dialog check is open
  dialogOpen = true;
  mockWin.dispatchEvent({ type: 'footy:dialog-change' });
  assert.strictEqual(mountedBanner.classList.contains('fa-consent-deferred'), true);
  mockWin.FootyUI.FootyConsent._onTriggerClick({ preventDefault: () => {} });
  assert.strictEqual(
    mountedBanner.classList.contains('fa-consent-deferred'),
    false,
    'Explicit open-cookie-settings trigger must display banner immediately'
  );

  console.log(
    '✓ Test 18 Passed: z-index 40, modal deferral/suspend/resume, forced settings trigger, and deferred CSS readiness gating verified'
  );
}

// Test 19: Defer consent scroll clearance until gameplay input focusin (zero initial scroll jump + overlap/header clamping + listener cleanup)
{
  const bodyChildren = [];
  const docListeners = {};
  const winListeners = {};
  const rafQueue = [];
  const scrollCalls = [];
  let activeElement = null;
  let dialogOpen = false;

  const bannerRect = { top: 732, bottom: 788, left: 250, right: 1030, height: 56 };
  const makeTargetEl = (id, rect) => {
    const el = createMockElement('input');
    el.id = id;
    el.getBoundingClientRect = () => rect;
    el.closest = () => null;
    return el;
  };

  let guessInputRect = { top: 710, bottom: 760, left: 320, right: 740, height: 50 };
  let submitBtnRect = { top: 710, bottom: 760, left: 750, right: 860, height: 50 };
  let panelChildRect = { top: 720, bottom: 770, left: 400, right: 600, height: 50 };
  const guessInput = makeTargetEl('guess-input', guessInputRect);
  const submitBtn = makeTargetEl('submit-btn', submitBtnRect);
  const panelChild = makeTargetEl('guess-panel-chip', panelChildRect);
  const guessPanel = createMockElement('div');
  guessPanel.id = 'fa-guess-panel';
  guessPanel.contains = (node) => node === panelChild || node === guessInput || node === submitBtn;
  panelChild.closest = (sel) => (sel === '#fa-guess-panel' ? guessPanel : null);
  const unrelatedBtn = makeTargetEl('unrelated-btn', {
    top: 720,
    bottom: 770,
    left: 400,
    right: 600,
    height: 50,
  });

  const byId = new Map([
    ['guess-input', guessInput],
    ['submit-btn', submitBtn],
    ['fa-guess-panel', guessPanel],
    ['unrelated-btn', unrelatedBtn],
  ]);

  const mockDoc = {
    readyState: 'complete',
    documentElement: { lang: 'en', style: { setProperty: () => {} } },
    head: { appendChild: () => {} },
    body: {
      children: bodyChildren,
      classList: {
        _set: new Set(),
        add(...c) {
          c.forEach((x) => this._set.add(x));
        },
        remove(...c) {
          c.forEach((x) => this._set.delete(x));
        },
        contains(c) {
          return this._set.has(c);
        },
      },
      appendChild(el) {
        bodyChildren.push(el);
        if (el.id) byId.set(el.id, el);
        return el;
      },
    },
    get activeElement() {
      return activeElement;
    },
    createElement(tag) {
      const el = createMockElement(tag);
      const cls = new Set();
      el.classList = {
        add: (...c) => c.forEach((x) => cls.add(x)),
        remove: (...c) => c.forEach((x) => cls.delete(x)),
        contains: (c) => cls.has(c),
      };
      el.removeAttribute = (k) => delete el.attributes[k];
      el.offsetHeight = 56;
      el.getBoundingClientRect = () => bannerRect;
      el.remove = () => {
        const idx = bodyChildren.indexOf(el);
        if (idx >= 0) bodyChildren.splice(idx, 1);
        if (el.id && byId.get(el.id) === el) byId.delete(el.id);
      };
      return el;
    },
    getElementById(id) {
      return byId.get(id) || bodyChildren.find((el) => el.id === id) || null;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener(ev, fn) {
      if (!docListeners[ev]) docListeners[ev] = [];
      docListeners[ev].push(fn);
    },
    removeEventListener(ev, fn) {
      if (!docListeners[ev]) return;
      docListeners[ev] = docListeners[ev].filter((h) => h !== fn);
    },
  };

  const mockWin = {
    innerHeight: 800,
    location: {
      pathname: '/games/played_with.html',
      hostname: 'playmaker.best',
      href: 'https://playmaker.best/games/played_with.html',
      search: '',
      hash: '',
    },
    document: mockDoc,
    requestAnimationFrame(fn) {
      rafQueue.push(fn);
    },
    scrollBy(arg1, arg2) {
      if (typeof arg1 === 'object' && arg1 !== null) scrollCalls.push(arg1.top);
      else scrollCalls.push(arg2);
    },
    addEventListener(ev, fn) {
      if (!winListeners[ev]) winListeners[ev] = [];
      winListeners[ev].push(fn);
    },
    removeEventListener(ev, fn) {
      if (!winListeners[ev]) return;
      winListeners[ev] = winListeners[ev].filter((h) => h !== fn);
    },
    dispatchEvent(ev) {
      const t = typeof ev === 'string' ? ev : ev?.type;
      (winListeners[t] || []).forEach((h) => h(ev));
    },
    fetch: global.fetch,
    gtag: () => {},
  };

  const sandbox = {
    window: mockWin,
    self: mockWin,
    document: mockDoc,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { language: 'en-US', userAgent: 'node-test' },
    dataLayer: [],
    gtag: () => {},
    fetch: global.fetch,
    console,
    Math,
    setTimeout: () => 1,
    clearTimeout: () => {},
  };
  sandbox.globalThis = sandbox;
  mockWin.window = mockWin;
  vm.runInNewContext(footyUiCode, sandbox);
  mockWin.FootyUI.FootyDialog.isOpen = () => dialogOpen;

  const banner = mockDoc.getElementById('fa-cookie-consent-banner');
  assert.ok(banner, 'Banner must mount on first visit');
  assert.strictEqual(scrollCalls.length, 0, 'Banner mount must NOT call window.scrollBy');
  assert.strictEqual(
    (docListeners.focusin || []).length,
    1,
    'Banner mount must attach a document focusin listener'
  );

  // Run rAF, animationend, and resize with no gameplay input focused -> still 0 scrolls
  rafQueue.splice(0).forEach((fn) => fn());
  (banner.listeners.animationend || []).forEach((fn) => fn());
  (winListeners.resize || []).forEach((fn) => fn());
  assert.strictEqual(
    scrollCalls.length,
    0,
    'rAF, animationend, and unfocused resize must NOT call window.scrollBy'
  );

  // Suspend and resume without gameplay input focused -> still 0 scrolls, and focusin cleaned up during suspend
  dialogOpen = true;
  mockWin.dispatchEvent({ type: 'footy:dialog-change' });
  assert.strictEqual(
    (docListeners.focusin || []).length,
    0,
    'Suspending banner must remove document focusin listener'
  );
  dialogOpen = false;
  mockWin.dispatchEvent({ type: 'footy:dialog-change' });
  assert.strictEqual(
    (docListeners.focusin || []).length,
    1,
    'Resuming banner must re-attach document focusin listener'
  );
  assert.strictEqual(scrollCalls.length, 0, 'Resuming banner must NOT call window.scrollBy');

  // Focusing an unrelated element does NOT scroll
  activeElement = unrelatedBtn;
  docListeners.focusin.forEach((fn) => fn({ target: unrelatedBtn }));
  assert.strictEqual(
    scrollCalls.length,
    0,
    'Unrelated element focusin must NOT call window.scrollBy'
  );

  // Focusing #guess-input while overlapping vertically & horizontally scrolls by ceil(760 - 732 + 12) = 40
  activeElement = guessInput;
  docListeners.focusin.forEach((fn) => fn({ target: guessInput }));
  assert.deepStrictEqual(
    scrollCalls,
    [40],
    'Focusing overlapped #guess-input must scroll clear of banner by 40px'
  );

  // Focusing #submit-btn when horizontally disjoint from banner does NOT scroll
  scrollCalls.length = 0;
  submitBtn.getBoundingClientRect = () => ({
    top: 710,
    bottom: 760,
    left: 1050,
    right: 1180,
    height: 50,
  });
  activeElement = submitBtn;
  docListeners.focusin.forEach((fn) => fn({ target: submitBtn }));
  assert.strictEqual(
    scrollCalls.length,
    0,
    'Horizontally disjoint #submit-btn must NOT call window.scrollBy'
  );

  // Focusing #fa-guess-panel descendant clamps delta to stay below 64px header (r.top - 76)
  panelChild.getBoundingClientRect = () => ({
    top: 90,
    bottom: 770,
    left: 400,
    right: 600,
    height: 680,
  });
  activeElement = panelChild;
  docListeners.focusin.forEach((fn) => fn({ target: panelChild }));
  assert.deepStrictEqual(
    scrollCalls,
    [14],
    'Scroll delta must clamp to floor(r.top - 76) = 14px so focused control stays below 64px header'
  );

  // Resize while #guess-input is activeElement scrolls clear
  scrollCalls.length = 0;
  guessInput.getBoundingClientRect = () => ({
    top: 700,
    bottom: 750,
    left: 320,
    right: 740,
    height: 50,
  });
  activeElement = guessInput;
  (winListeners.resize || []).forEach((fn) => fn());
  assert.deepStrictEqual(
    scrollCalls,
    [30],
    'Resize while #guess-input is focused must scroll clear by 30px'
  );

  // Hiding banner removes focusin listener so subsequent focusin does not scroll
  scrollCalls.length = 0;
  mockWin.FootyUI.FootyConsent.hideBanner();
  assert.strictEqual(
    (docListeners.focusin || []).length,
    0,
    'hideBanner must remove document focusin listener'
  );

  console.log(
    '✓ Test 19 Passed: Consent scroll clearance deferred to gameplay focusin with overlap/header clamping and listener cleanup'
  );
}

console.log('\n🎉 ALL 19 GDPR COOKIE CONSENT & GOOGLE CONSENT MODE V2 TESTS PASSED!\n');
setImmediate(() => process.exit(0));
