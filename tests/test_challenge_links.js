'use strict';

/**
 * Zero-dependency unit tests for stateless URL challenge links:
 * - Compact payload encoding/decoding (ASCII + UTF-8 Spanish names + anonymous)
 * - Validation & rejection of non-numeric, negative, out-of-range, truncated, tampered payloads
 * - XSS sanitization & safe DOM rendering (no reflected script/HTML execution)
 * - Head-to-head tie-breaking (score first, remaining lives second)
 * - Tab-scoped sessionStorage persistence keyed by {gameId}_{puzzleNum}
 * - Arrival banner (#fa-challenge-banner) rendering and dismissal in EN & ES
 * - FootyModal H2H comparison card (#fa-modal-h2h), display-name input, and Challenge Back
 * - Consent-gated, non-PII analytics (challenge_link_opened & challenge_completed)
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const FOOTY_I18N_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const FOOTY_UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const FOOTY_PERMALINK_CODE = fs.readFileSync(
  path.join(ROOT, 'games', 'footy-permalink.js'),
  'utf8'
);
const FOOTY_LEAGUE_MODE_CODE = fs.readFileSync(
  path.join(ROOT, 'games', 'footy-league-mode.js'),
  'utf8'
);

function createMockElement(id = '', tagName = 'div') {
  const classes = new Set();
  const attrs = new Map();
  const children = [];
  const listeners = {};
  let text = '';
  let html = '';

  const el = {
    id,
    tagName: tagName.toUpperCase(),
    nodeType: 1,
    style: {},
    value: '',
    onclick: null,
    oninput: null,
    onchange: null,
    parentNode: null,
    get parentElement() {
      return el.parentNode;
    },
    children,
    get firstChild() {
      return children[0] || null;
    },
    get firstElementChild() {
      return children[0] || null;
    },
    get nextSibling() {
      if (!el.parentNode) return null;
      const idx = el.parentNode.children.indexOf(el);
      return idx >= 0 && idx + 1 < el.parentNode.children.length
        ? el.parentNode.children[idx + 1]
        : null;
    },
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(str) {
      classes.clear();
      String(str || '')
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    get textContent() {
      return text;
    },
    set textContent(v) {
      text = String(v);
    },
    get innerHTML() {
      return html;
    },
    set innerHTML(v) {
      html = String(v);
      children.length = 0;
      const tagRe = /<(form|select|textarea|h[1-6]|p|button|input|label|span|div|a)\b([^>]*)>/gi;
      let m;
      while ((m = tagRe.exec(html)) !== null) {
        const child = createMockElement('', m[1]);
        const attrRe = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
        let am;
        while ((am = attrRe.exec(m[2])) !== null) {
          if (am[1] === 'id') child.id = am[2];
          else if (am[1] === 'class') child.className = am[2];
          else child.setAttribute(am[1], am[2]);
        }
        child.parentNode = el;
        children.push(child);
      }
    },
    appendChild(child) {
      child.parentNode = el;
      children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      child.parentNode = el;
      const idx = ref ? children.indexOf(ref) : -1;
      if (idx >= 0) children.splice(idx, 0, child);
      else children.push(child);
      return child;
    },
    remove() {
      if (el.parentNode) {
        const idx = el.parentNode.children.indexOf(el);
        if (idx >= 0) el.parentNode.children.splice(idx, 1);
        el.parentNode = null;
      }
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      if (child) child.parentNode = null;
      return child;
    },
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    setAttribute: (k, v) => {
      attrs.set(k, String(v));
      if (k === 'id') el.id = String(v);
    },
    hasAttribute: (k) => attrs.has(k),
    removeAttribute: (k) => attrs.delete(k),
    addEventListener(ev, fn) {
      if (!listeners[ev]) listeners[ev] = [];
      listeners[ev].push(fn);
    },
    removeEventListener() {},
    dispatchEvent(ev, evtObj = {}) {
      const payload = Object.assign({ target: el, preventDefault: () => {} }, evtObj);
      if (ev === 'input' && typeof el.oninput === 'function') el.oninput(payload);
      if (ev === 'change' && typeof el.onchange === 'function') el.onchange(payload);
      if (ev === 'click' && typeof el.onclick === 'function') el.onclick(payload);
      (listeners[ev] || []).forEach((fn) => fn(payload));
    },
    querySelector(sel) {
      if (!sel) return null;
      const walk = (node) => {
        for (const c of node.children) {
          if (
            (sel.startsWith('#') && c.id === sel.slice(1)) ||
            (sel.startsWith('.') && c.classList.contains(sel.slice(1))) ||
            c.tagName.toLowerCase() === sel.toLowerCase()
          ) {
            return c;
          }
          const nested = walk(c);
          if (nested) return nested;
        }
        return null;
      };
      return walk(el);
    },
    querySelectorAll: () => [],
    focus() {},
    select() {},
  };
  return el;
}

function createEnv({
  url = 'https://playmaker.best/games/top_transfers_p97.html',
  lang = 'en',
  consent = null,
  sessionStore = {},
  localStore = {},
  includeLivesBar = true,
} = {}) {
  const parsedUrl = new URL(url);
  const fetchCalls = [];
  const gtagCalls = [];
  const clipboardWrites = [];
  const openedUrls = [];

  const localStorageStore = Object.assign({ footy_lang: lang }, localStore);
  if (consent) localStorageStore.playmaker_cookie_consent = consent;
  const sessionStorageStore = Object.assign({}, sessionStore);

  const body = createMockElement('body', 'body');
  const main = createMockElement('main-root', 'main');
  const introSection = createMockElement('intro-sec', 'section');
  main.appendChild(introSection);
  const livesSection = createMockElement('lives-sec', 'section');
  if (includeLivesBar) {
    const livesBar = createMockElement('fa-lives-bar', 'div');
    livesSection.appendChild(livesBar);
  }
  main.appendChild(livesSection);
  body.appendChild(main);

  // Modal DOM
  const modal = createMockElement('result-modal', 'div');
  modal.classList.add('hidden');
  const modalCard = createMockElement('modal-card', 'div');
  modalCard.classList.add('fa-modal-card');
  const modalTitle = createMockElement('modal-title', 'h3');
  const modalMsg = createMockElement('modal-message', 'p');
  const modalIcon = createMockElement('modal-icon', 'span');
  const modalScore = createMockElement('modal-score', 'span');
  const modalStreak = createMockElement('modal-streak', 'span');
  const shareRow = createMockElement('share-row', 'div');
  const shareBtn = createMockElement('modal-share-btn', 'button');
  const closeBtn2 = createMockElement('modal-close-btn2', 'button');
  shareRow.appendChild(shareBtn);
  shareRow.appendChild(closeBtn2);
  modalCard.appendChild(modalIcon);
  modalCard.appendChild(modalTitle);
  modalCard.appendChild(modalMsg);
  modalCard.appendChild(modalScore);
  modalCard.appendChild(modalStreak);
  modalCard.appendChild(shareRow);
  modal.appendChild(modalCard);
  body.appendChild(modal);

  const findById = (root, targetId) => {
    if (root.id === targetId) return root;
    for (const c of root.children) {
      const hit = findById(c, targetId);
      if (hit) return hit;
    }
    return null;
  };

  const mockDoc = {
    nodeType: 9,
    readyState: 'complete',
    referrer: '',
    documentElement: { lang, style: { setProperty() {} } },
    head: createMockElement('head', 'head'),
    body,
    createElement: (tag) => createMockElement('', tag),
    getElementById: (id) => findById(body, id),
    querySelector: (sel) => {
      if (sel === 'main') return main;
      if (sel && sel.startsWith('#')) return findById(body, sel.slice(1));
      return body.querySelector(sel);
    },
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
    execCommand: () => true,
  };

  let fakeNow = 2000000;
  const FakeDate = class extends Date {
    static now() {
      return fakeNow;
    }
  };

  const sandbox = {
    console,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    Date: FakeDate,
    Math,
    JSON,
    Promise,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    document: mockDoc,
    location: {
      href: url,
      origin: parsedUrl.origin,
      hostname: parsedUrl.hostname,
      pathname: parsedUrl.pathname,
      search: parsedUrl.search,
      hash: parsedUrl.hash,
    },
    localStorage: {
      getItem: (k) => (k in localStorageStore ? localStorageStore[k] : null),
      setItem: (k, v) => {
        localStorageStore[k] = String(v);
      },
      removeItem: (k) => {
        delete localStorageStore[k];
      },
    },
    sessionStorage: {
      getItem: (k) => (k in sessionStorageStore ? sessionStorageStore[k] : null),
      setItem: (k, v) => {
        sessionStorageStore[k] = String(v);
      },
      removeItem: (k) => {
        delete sessionStorageStore[k];
      },
    },
    navigator: {
      language: lang === 'es' ? 'es-ES' : 'en-US',
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64)',
      clipboard: {
        writeText: (txt) => {
          clipboardWrites.push(txt);
          return Promise.resolve();
        },
      },
    },
    fetch: (u, init) => {
      const parsed = init && init.body ? JSON.parse(init.body) : null;
      if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
        parsed.events.forEach((ev) => {
          fetchCalls.push({ url: u, init: { ...init, body: JSON.stringify(ev) } });
        });
      } else {
        fetchCalls.push({ url: u, init });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    },
    open: (u) => openedUrls.push(u),
    gtag: (...args) => gtagCalls.push(args),
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    crypto: { randomUUID: () => '11111111-2222-3333-4444-555555555555' },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(FOOTY_I18N_CODE, sandbox, { filename: 'games/footy-i18n.js' });
  vm.runInContext(FOOTY_UI_CODE, sandbox, { filename: 'games/footy-ui.js' });

  return {
    sandbox,
    FootyUI: sandbox.window.FootyUI,
    doc: mockDoc,
    fetchCalls,
    gtagCalls,
    clipboardWrites,
    openedUrls,
    localStorageStore,
    sessionStorageStore,
    advanceTime: (ms) => {
      fakeNow += ms;
    },
  };
}

// 1. Payload encode/decode round-trip (ASCII, UTF-8 accents, anonymous, trimming)
{
  const { FootyUI } = createEnv();

  const encodedNamed = FootyUI.encodeChallengePayload({
    score: 8,
    maxScore: 10,
    lives: 3,
    outcome: 'partial',
    name: '  José María Pérez Rodríguez  ',
  });
  assert.ok(
    encodedNamed && /^[A-Za-z0-9_-]+$/.test(encodedNamed),
    'Encoded payload must be base64url'
  );
  const decodedNamed = FootyUI.decodeChallengePayload(encodedNamed);
  assert.deepStrictEqual(Object.assign({}, decodedNamed), {
    version: 2,
    score: 8,
    maxScore: 10,
    lives: 3,
    outcome: 'partial',
    name: 'José María Pérez',
  });
  assert.ok(decodedNamed.name.length <= 16, 'Display name must be trimmed to <= 16 chars');

  const encodedAnon = FootyUI.encodeChallengePayload({
    score: 10,
    maxScore: 10,
    lives: 5,
    won: true,
  });
  const decodedAnon = FootyUI.decodeChallengePayload(encodedAnon);
  assert.deepStrictEqual(Object.assign({}, decodedAnon), {
    version: 2,
    score: 10,
    maxScore: 10,
    lives: 5,
    outcome: 'win',
    name: '',
  });
  console.log('✓ 1. Payload encode/decode round-trips (ASCII, UTF-8, anonymous, 16-char cap)');
}

// 2. Validation rejects malformed, negative, non-numeric, out-of-range, truncated, tampered payloads
{
  const { FootyUI } = createEnv();
  assert.strictEqual(FootyUI.encodeChallengePayload({ score: -1, maxScore: 10, lives: 3 }), '');
  assert.strictEqual(FootyUI.encodeChallengePayload({ score: 11, maxScore: 10, lives: 3 }), '');
  assert.strictEqual(FootyUI.encodeChallengePayload({ score: 'abc', maxScore: 10, lives: 3 }), '');
  assert.strictEqual(FootyUI.encodeChallengePayload({ score: 5, maxScore: 0, lives: 3 }), '');
  assert.strictEqual(FootyUI.encodeChallengePayload({ score: 5, maxScore: 10, lives: -2 }), '');

  const badInputs = [
    '',
    null,
    undefined,
    '!!!not-base64!!!',
    'eyJ2IjoxLCJzIjo1', // truncated JSON
    Buffer.from(JSON.stringify({ v: 99, s: 5, m: 10, l: 3, o: 'w' })).toString('base64url'), // bad version
    Buffer.from(JSON.stringify({ v: 1, s: -1, m: 10, l: 3, o: 'w' })).toString('base64url'), // negative score
    Buffer.from(JSON.stringify({ v: 1, s: 12, m: 10, l: 3, o: 'w' })).toString('base64url'), // score > maxScore
    Buffer.from(JSON.stringify({ v: 1, s: '9', m: 10, l: 3, o: 'w' })).toString('base64url'), // non-numeric score
    Buffer.from(JSON.stringify({ v: 1, s: 5, m: 10, l: 99, o: 'w' })).toString('base64url'), // lives out of bounds
    Buffer.from(JSON.stringify({ v: 1, s: 5, m: 10, l: 3, o: 'hack' })).toString('base64url'), // invalid outcome
    'A'.repeat(250), // oversized
  ];
  for (const bad of badInputs) {
    assert.strictEqual(
      FootyUI.decodeChallengePayload(bad),
      null,
      `Expected null for invalid payload: ${String(bad).slice(0, 40)}`
    );
  }
  console.log('✓ 2. Validation rejects invalid, negative, out-of-range, and tampered payloads');
}

// 3. Tie-breaking logic: score first, remaining lives second
{
  const { FootyUI } = createEnv();
  const base = { version: 1, score: 8, maxScore: 10, lives: 3, outcome: 'partial', name: 'Alex' };

  assert.strictEqual(
    FootyUI.compareChallengeResults({ score: 9, maxScore: 10, lives: 0 }, base).verdict,
    'win',
    'Higher score must win even with fewer lives'
  );
  assert.strictEqual(
    FootyUI.compareChallengeResults({ score: 7, maxScore: 10, lives: 5 }, base).verdict,
    'loss',
    'Lower score must lose even with more lives'
  );
  assert.strictEqual(
    FootyUI.compareChallengeResults({ score: 8, maxScore: 10, lives: 4 }, base).verdict,
    'win',
    'Equal score with more remaining lives must win'
  );
  assert.strictEqual(
    FootyUI.compareChallengeResults({ score: 8, maxScore: 10, lives: 2 }, base).verdict,
    'loss',
    'Equal score with fewer remaining lives must lose'
  );
  assert.strictEqual(
    FootyUI.compareChallengeResults({ score: 8, maxScore: 10, lives: 3 }, base).verdict,
    'tie',
    'Equal score and equal remaining lives must tie'
  );
  assert.strictEqual(
    FootyUI.compareChallengeResults({ score: 8, maxScore: 5, lives: 3 }, base),
    null,
    'Mismatched maxScore bounds must return null'
  );
  console.log(
    '✓ 3. Tie-breaking compares score first, remaining lives second, rejects bound mismatch'
  );
}

// 4. XSS sanitization & safe arrival banner rendering + dismissal + sessionStorage scoping
{
  const xssRaw = Buffer.from(
    JSON.stringify({
      v: 1,
      s: 7,
      m: 10,
      l: 2,
      o: 'p',
      n: '<script>alert(1)</script><b>Sam</b>',
    })
  ).toString('base64url');

  const env = createEnv({
    url: `https://playmaker.best/games/top_transfers_p97.html?c=${xssRaw}`,
    lang: 'en',
    consent: 'granted',
  });

  const banner = env.doc.getElementById('fa-challenge-banner');
  assert.ok(banner, 'Arrival banner must render for valid ?c= link');
  assert.ok(!banner.innerHTML.includes('<script'), 'Banner HTML must never contain <script');
  assert.ok(!banner.innerHTML.includes('alert(1)'), 'Banner HTML must strip script body');
  assert.ok(banner.innerHTML.includes('Sam'), 'Sanitized challenger name must render');
  assert.ok(banner.innerHTML.includes('7/10'), 'Challenger score must render');
  assert.ok(banner.innerHTML.includes('2 ❤️'), 'Challenger lives must render');

  // Verify consent-gated challenge_link_opened event contains no display name
  env.FootyUI.flushAnalyticsBatch();
  const openEvents = env.fetchCalls
    .map((c) => (c.init && c.init.body ? JSON.parse(c.init.body) : null))
    .filter((b) => b && b.eventName === 'challenge_link_opened');
  assert.strictEqual(
    openEvents.length,
    1,
    'challenge_link_opened must fire once when consent granted'
  );
  assert.ok(
    !JSON.stringify(openEvents[0]).includes('Sam'),
    'Analytics payload must never contain display name'
  );
  assert.strictEqual(
    openEvents[0].score,
    undefined,
    'challenge_link_opened must leave generic score column empty'
  );
  assert.strictEqual(
    openEvents[0].maxScore,
    undefined,
    'challenge_link_opened must leave generic maxScore column empty'
  );
  assert.strictEqual(
    openEvents[0].lives,
    undefined,
    'challenge_link_opened must leave generic lives column empty'
  );
  assert.strictEqual(
    openEvents[0].outcome,
    undefined,
    'challenge_link_opened must leave generic outcome column empty'
  );
  assert.ok(
    openEvents[0].extraDetails.includes('challenger_score: 7/10') &&
      openEvents[0].extraDetails.includes('challenger_lives: 2') &&
      openEvents[0].extraDetails.includes('challenger_outcome: partial'),
    'challenge_link_opened must store challenger benchmark stats in extraDetails'
  );

  // Reload without ?c= on same puzzle preserves active challenge from sessionStorage
  const reloadSame = createEnv({
    url: 'https://playmaker.best/games/top_transfers_p97.html',
    lang: 'en',
    consent: 'granted',
    sessionStore: env.sessionStorageStore,
  });
  assert.ok(
    reloadSame.doc.getElementById('fa-challenge-banner'),
    'Reload on same puzzle preserves banner'
  );
  reloadSame.FootyUI.flushAnalyticsBatch();
  const reloadOpenEvents = reloadSame.fetchCalls
    .map((c) => (c.init && c.init.body ? JSON.parse(c.init.body) : null))
    .filter((b) => b && b.eventName === 'challenge_link_opened');
  assert.strictEqual(
    reloadOpenEvents.length,
    0,
    'Reload must not double-fire challenge_link_opened'
  );

  // Navigating to a different puzzle does NOT leak the challenge
  const otherPuzzle = createEnv({
    url: 'https://playmaker.best/games/top_transfers_p98.html',
    lang: 'en',
    sessionStore: env.sessionStorageStore,
  });
  assert.strictEqual(
    otherPuzzle.doc.getElementById('fa-challenge-banner'),
    null,
    'Challenge must not leak to a different puzzle number'
  );

  // Dismissing banner hides/removes it, persists dismissal, and emits challenge_banner_dismissed once
  const dismissBtn = env.doc.getElementById('fa-challenge-dismiss-btn');
  assert.ok(dismissBtn, 'Dismiss button must exist');
  dismissBtn.onclick();
  assert.strictEqual(
    env.doc.getElementById('fa-challenge-banner'),
    null,
    'Banner must be removed on dismiss'
  );
  env.FootyUI.dismissChallengeBanner();
  env.FootyUI.flushAnalyticsBatch();
  const dismissEvents = env.fetchCalls
    .map((c) => (c.init && c.init.body ? JSON.parse(c.init.body) : null))
    .filter((b) => b && b.eventName === 'challenge_banner_dismissed');
  assert.strictEqual(
    dismissEvents.length,
    1,
    'dismissChallengeBanner must emit challenge_banner_dismissed once'
  );
  assert.strictEqual(dismissEvents[0].gameId, 'top_transfers');
  assert.strictEqual(dismissEvents[0].puzzleNum, 97);
  assert.ok(
    !JSON.stringify(dismissEvents[0]).includes('Sam'),
    'challenge_banner_dismissed must not contain display name'
  );

  const reloadDismissed = createEnv({
    url: 'https://playmaker.best/games/top_transfers_p97.html',
    lang: 'en',
    sessionStore: env.sessionStorageStore,
  });
  assert.strictEqual(
    reloadDismissed.doc.getElementById('fa-challenge-banner'),
    null,
    'Dismissed banner must stay hidden after reload'
  );
  console.log(
    '✓ 4. XSS sanitization, arrival banner, dismissal, and sessionStorage scoping verified'
  );
}

// 5. Malformed ?c= renders dismissible invalid-link notice banner, stays solo, and logs challenge_link_invalid
{
  const envBad = createEnv({
    url: 'https://playmaker.best/games/top_transfers_p97.html?c=%3Cscript%3Ealert(1)%3C/script%3E',
    lang: 'en',
    consent: 'granted',
  });
  const badBanner = envBad.doc.getElementById('fa-challenge-banner');
  assert.ok(badBanner, 'Malformed ?c= must render invalid-link notice banner');
  assert.ok(
    badBanner.classList.contains('fa-challenge-banner--invalid'),
    'Invalid-link banner must have fa-challenge-banner--invalid class'
  );
  assert.strictEqual(badBanner.getAttribute('role'), 'status');
  assert.strictEqual(badBanner.getAttribute('aria-live'), 'polite');
  assert.ok(
    badBanner.innerHTML.includes('invalid or expired'),
    'English invalid-link banner must render localized notice copy'
  );
  assert.ok(
    !badBanner.innerHTML.includes('<script') && !badBanner.innerHTML.includes('alert(1)'),
    'Invalid-link banner must never interpolate raw ?c= payload text'
  );
  const badDismissBtn = envBad.doc.getElementById('fa-challenge-dismiss-btn');
  assert.ok(badDismissBtn, 'Invalid-link banner must include a dismiss button');
  badDismissBtn.onclick();
  assert.strictEqual(
    envBad.doc.getElementById('fa-challenge-banner'),
    null,
    'Invalid-link banner must be dismissible'
  );
  // Calling dismissChallengeBanner a second time must not emit duplicate events
  envBad.FootyUI.dismissChallengeBanner();
  assert.strictEqual(
    envBad.FootyUI.getActiveChallenge(),
    null,
    'Tampered ?c= must leave activeChallenge null'
  );
  envBad.FootyUI.flushAnalyticsBatch();
  const openEvents = envBad.fetchCalls
    .map((c) => (c.init && c.init.body ? JSON.parse(c.init.body) : null))
    .filter((b) => b && b.eventName === 'challenge_link_opened');
  assert.strictEqual(openEvents.length, 0, 'Tampered ?c= must not track challenge_link_opened');
  const invalidEvents = envBad.fetchCalls
    .map((c) => (c.init && c.init.body ? JSON.parse(c.init.body) : null))
    .filter((b) => b && b.eventName === 'challenge_link_invalid');
  assert.strictEqual(
    invalidEvents.length,
    1,
    'Malformed ?c= / #c= must emit challenge_link_invalid once'
  );
  assert.strictEqual(invalidEvents[0].gameId, 'top_transfers');
  assert.strictEqual(invalidEvents[0].puzzleNum, 97);
  assert.ok(
    !JSON.stringify(invalidEvents[0]).includes('alert(1)'),
    'challenge_link_invalid must not leak raw payload text in extraDetails/params'
  );
  const invalidDismissEvents = envBad.fetchCalls
    .map((c) => (c.init && c.init.body ? JSON.parse(c.init.body) : null))
    .filter((b) => b && b.eventName === 'challenge_banner_dismissed');
  assert.strictEqual(
    invalidDismissEvents.length,
    1,
    'Dismissing invalid-link banner must emit challenge_banner_dismissed once'
  );
  assert.strictEqual(invalidDismissEvents[0].gameId, 'top_transfers');
  assert.strictEqual(invalidDismissEvents[0].puzzleNum, 97);
  assert.strictEqual(invalidDismissEvents[0].extraDetails, 'invalid: true');

  // Fallback DOM node without .remove() (uses classList.add('hidden')) must also single-fire
  const envBadFallback = createEnv({
    url: 'https://playmaker.best/games/top_transfers_p97.html?c=bad-token',
    lang: 'en',
    consent: 'granted',
  });
  const fallbackBanner = envBadFallback.doc.getElementById('fa-challenge-banner');
  assert.ok(fallbackBanner, 'Invalid-link banner should render for fallback test');
  delete fallbackBanner.remove;
  envBadFallback.FootyUI.dismissChallengeBanner();
  envBadFallback.FootyUI.dismissChallengeBanner();
  assert.ok(
    fallbackBanner.classList.contains('hidden'),
    'Fallback invalid banner must be hidden on dismiss'
  );
  assert.ok(
    !fallbackBanner.classList.contains('fa-challenge-banner--invalid'),
    'Fallback invalid banner must clear fa-challenge-banner--invalid class on dismiss'
  );
  envBadFallback.FootyUI.flushAnalyticsBatch();
  const fallbackDismissEvents = envBadFallback.fetchCalls
    .map((c) => (c.init && c.init.body ? JSON.parse(c.init.body) : null))
    .filter((b) => b && b.eventName === 'challenge_banner_dismissed');
  assert.strictEqual(
    fallbackDismissEvents.length,
    1,
    'Calling dismissChallengeBanner twice with hidden fallback must emit challenge_banner_dismissed once'
  );
  assert.strictEqual(fallbackDismissEvents[0].extraDetails, 'invalid: true');

  // Spanish invalid #c= notice banner
  const envBadEs = createEnv({
    url: 'https://playmaker.best/es/games/top_transfers_p97.html#c=not-valid-base64!!!',
    lang: 'es',
  });
  const badBannerEs = envBadEs.doc.getElementById('fa-challenge-banner');
  assert.ok(
    badBannerEs &&
      badBannerEs.classList.contains('fa-challenge-banner--invalid') &&
      badBannerEs.innerHTML.includes('no es válido'),
    'Spanish malformed #c= must render localized invalid-link notice banner'
  );
  console.log(
    '✓ 5. Malformed/XSS ?c= and #c= render dismissible localized notice banner, stay solo, and log challenge_link_invalid'
  );
}

// 6. FootyModal H2H verdict card, Challenge Back, display name persistence, and consent gating (EN & ES)
{
  const seed = createEnv();
  const cParam = seed.FootyUI.encodeChallengePayload({
    score: 8,
    maxScore: 10,
    lives: 3,
    outcome: 'partial',
    name: 'Lucía',
  });

  // Spanish locale, consent granted, player wins 9/10 vs 8/10
  const envEs = createEnv({
    url: `https://playmaker.best/es/games/top_transfers_p97.html?c=${cParam}`,
    lang: 'es',
    consent: 'granted',
  });

  const bannerEs = envEs.doc.getElementById('fa-challenge-banner');
  assert.ok(
    bannerEs && bannerEs.innerHTML.includes('Lucía te retó'),
    'Spanish arrival banner must render'
  );

  const modalCtrl = new envEs.FootyUI.FootyModal({ modalId: 'result-modal' });
  modalCtrl.show({
    gameId: 'top_transfers',
    puzzleNum: 97,
    won: true,
    outcome: 'win',
    score: 9,
    maxScore: 10,
    lives: 4,
    streak: 3,
    url: 'https://playmaker.best/es/games/top_transfers_p97.html',
  });

  const h2h = envEs.doc.getElementById('fa-modal-h2h');
  assert.ok(h2h, 'H2H comparison card must render in FootyModal');
  assert.strictEqual(h2h.getAttribute('data-verdict'), 'win', 'Verdict must be win');
  assert.ok(h2h.innerHTML.includes('¡SUPERASTE A Lucía!'), 'Spanish named win verdict must render');
  assert.ok(h2h.innerHTML.includes('Retar de Vuelta'), 'Spanish Challenge Back label must render');

  // Verify challenge_completed analytics event (consent granted, no PII)
  envEs.FootyUI.flushAnalyticsBatch();
  const completedEvents = envEs.fetchCalls
    .map((c) => (c.init && c.init.body ? JSON.parse(c.init.body) : null))
    .filter((b) => b && b.eventName === 'challenge_completed');
  assert.strictEqual(completedEvents.length, 1, 'challenge_completed must fire once');
  assert.strictEqual(completedEvents[0].challenge_result, 'win');
  assert.ok(
    !JSON.stringify(completedEvents[0]).includes('Lucía'),
    'challenge_completed must never log display name'
  );

  // Enter player display name and click Challenge Back -> encodes player's score & name into #c=
  const nameInput = envEs.doc.getElementById('fa-challenge-name-input');
  assert.ok(nameInput, 'Optional display-name input must render in FootyModal');
  nameInput.value = 'Diego';
  nameInput.dispatchEvent('input');
  assert.strictEqual(
    envEs.localStorageStore.fa_challenge_name,
    'Diego',
    'Name must persist in localStorage'
  );

  const challengeBackBtn = envEs.doc.getElementById('fa-challenge-back-btn');
  assert.ok(challengeBackBtn, 'Challenge Back button must exist');
  challengeBackBtn.onclick();
  assert.strictEqual(envEs.clipboardWrites.length, 1, 'Challenge Back must trigger share');
  const sharedBackText = envEs.clipboardWrites[0];
  assert.ok(
    sharedBackText.includes('⚽ Playmaker Duelo · '),
    `Challenge Back ES text must start with H2H header:\n${sharedBackText}`
  );
  assert.ok(
    sharedBackText.includes('¡Superaste a Lucía!'),
    `Challenge Back ES text must include opponent verdict:\n${sharedBackText}`
  );
  assert.ok(
    sharedBackText.includes('Diego: 9/10 vs Lucía: 8/10'),
    `Challenge Back ES text must include both scores:\n${sharedBackText}`
  );
  const urlMatch = sharedBackText.match(/https:\/\/\S+/);
  assert.ok(urlMatch, 'Shared text must include canonical permalink');
  const sharedParsed = new URL(urlMatch[0]);
  assert.strictEqual(sharedParsed.pathname, '/es/games/top_transfers_p97.html');
  assert.strictEqual(sharedParsed.searchParams.get('utm_source'), 'share');
  assert.strictEqual(
    sharedParsed.searchParams.get('c'),
    null,
    'Challenge Back URL must not place c in query string'
  );
  const backHashParams = new URLSearchParams(sharedParsed.hash.replace(/^#/, ''));
  const backDecoded = envEs.FootyUI.decodeChallengePayload(backHashParams.get('c'));
  assert.deepStrictEqual(Object.assign({}, backDecoded), {
    version: 2,
    score: 9,
    maxScore: 10,
    lives: 4,
    outcome: 'win',
    name: 'Diego',
    gameId: 'top_transfers',
    puzzleNum: 97,
  });

  // Consent denied must fire 0 challenge analytics events
  const envDenied = createEnv({
    url: `https://playmaker.best/games/top_transfers_p97.html?c=${cParam}`,
    lang: 'en',
    consent: 'denied',
  });
  const modalDenied = new envDenied.FootyUI.FootyModal({ modalId: 'result-modal' });
  modalDenied.show({
    gameId: 'top_transfers',
    puzzleNum: 97,
    won: false,
    outcome: 'loss',
    score: 5,
    maxScore: 10,
    lives: 0,
    streak: 0,
  });
  const deniedAnalyticsCalls = envDenied.fetchCalls.filter(
    (c) => c.init && c.init.method === 'POST'
  );
  assert.strictEqual(
    deniedAnalyticsCalls.length,
    0,
    'Consent denied must send zero analytics events'
  );
  assert.strictEqual(
    envDenied.doc.getElementById('fa-modal-h2h').getAttribute('data-verdict'),
    'loss'
  );

  // Fallback banner injection works for games without #fa-lives-bar (e.g. more_or_less)
  const envMol = createEnv({
    url: `https://playmaker.best/games/more_or_less_p12.html?c=${cParam}`,
    lang: 'en',
    includeLivesBar: false,
  });
  assert.ok(
    envMol.doc.getElementById('fa-challenge-banner'),
    'Banner must inject cleanly even when #fa-lives-bar is absent'
  );

  console.log(
    '✓ 6. FootyModal H2H card, Challenge Back, localStorage name, consent gate, and <main> fallback verified'
  );
}

// 7. Hash fragment #c= generation in buildShareUrl, #c= decoding in initChallenge, and ?c= backward compatibility (EN & ES)
{
  const seed = createEnv();
  const payload = {
    score: 9,
    maxScore: 10,
    lives: 4,
    outcome: 'win',
    name: 'Elena',
  };

  // buildShareUrl emits #c= and never ?c= (EN & ES)
  const enShare = seed.FootyUI.buildShareUrl(
    'https://playmaker.best/games/top_transfers.html?c=stale',
    'whatsapp',
    'top_transfers',
    97,
    payload
  );
  const enParsed = new URL(enShare);
  assert.strictEqual(enParsed.pathname, '/games/top_transfers_p97.html');
  assert.strictEqual(
    enParsed.searchParams.get('c'),
    null,
    'EN share URL must omit ?c= query param'
  );
  assert.ok(enParsed.hash.startsWith('#c='), 'EN share URL must encode payload in #c= hash');
  const enDecoded = seed.FootyUI.decodeChallengePayload(enParsed.hash.slice(3));
  assert.strictEqual(enDecoded.name, 'Elena');
  assert.strictEqual(enDecoded.score, 9);

  const esShare = seed.FootyUI.buildShareUrl(
    'https://playmaker.best/es/games/top_transfers.html#c=old',
    'copy',
    'top_transfers',
    97,
    payload
  );
  const esParsed = new URL(esShare);
  assert.strictEqual(esParsed.pathname, '/es/games/top_transfers_p97.html');
  assert.strictEqual(
    esParsed.searchParams.get('c'),
    null,
    'ES share URL must omit ?c= query param'
  );
  assert.ok(esParsed.hash.startsWith('#c='), 'ES share URL must encode payload in #c= hash');

  // Calling buildShareUrl without a challenge payload clears any stale #c= hash
  const cleanShare = seed.FootyUI.buildShareUrl(
    'https://playmaker.best/games/top_transfers_p97.html#c=stale',
    'copy',
    'top_transfers',
    97
  );
  assert.strictEqual(
    new URL(cleanShare).hash,
    '',
    'Stale #c= hash must be cleared when no payload'
  );

  // initChallenge decodes #c= in English
  const envHashEn = createEnv({
    url: enShare,
    lang: 'en',
    consent: 'granted',
  });
  const hashBannerEn = envHashEn.doc.getElementById('fa-challenge-banner');
  assert.ok(hashBannerEn, 'EN arrival banner must render for #c= hash link');
  assert.ok(hashBannerEn.innerHTML.includes('Elena'), 'EN #c= banner must show challenger name');
  assert.ok(hashBannerEn.innerHTML.includes('9/10'), 'EN #c= banner must show challenger score');

  // initChallenge decodes #c= in Spanish
  const envHashEs = createEnv({
    url: esShare,
    lang: 'es',
    consent: 'granted',
  });
  const hashBannerEs = envHashEs.doc.getElementById('fa-challenge-banner');
  assert.ok(hashBannerEs, 'ES arrival banner must render for #c= hash link');
  assert.ok(
    hashBannerEs.innerHTML.includes('Elena te retó'),
    'ES #c= banner must render Spanish challenge copy'
  );

  // Hash #c= takes precedence over legacy ?c= when both exist
  const queryPayload = seed.FootyUI.encodeChallengePayload({
    score: 3,
    maxScore: 10,
    lives: 1,
    outcome: 'loss',
    name: 'LegacyUser',
  });
  const hashPayload = seed.FootyUI.encodeChallengePayload({
    score: 10,
    maxScore: 10,
    lives: 5,
    outcome: 'win',
    name: 'HashUser',
  });
  const envPrecedence = createEnv({
    url: `https://playmaker.best/games/top_transfers_p97.html?c=${queryPayload}#c=${hashPayload}`,
    lang: 'en',
  });
  assert.strictEqual(
    envPrecedence.FootyUI.getActiveChallenge().name,
    'HashUser',
    'Hash #c= must take precedence over query ?c='
  );

  // Legacy ?c= still works in both EN and ES
  const envLegacyEn = createEnv({
    url: `https://playmaker.best/games/top_transfers_p97.html?c=${queryPayload}`,
    lang: 'en',
  });
  assert.strictEqual(
    envLegacyEn.FootyUI.getActiveChallenge().name,
    'LegacyUser',
    'Legacy ?c= must still decode in English'
  );
  const envLegacyEs = createEnv({
    url: `https://playmaker.best/es/games/top_transfers_p97.html?c=${queryPayload}`,
    lang: 'es',
  });
  assert.strictEqual(
    envLegacyEs.FootyUI.getActiveChallenge().name,
    'LegacyUser',
    'Legacy ?c= must still decode in Spanish'
  );

  console.log(
    '✓ 7. Hash #c= generation, #c= decoding (EN & ES), hash precedence, and legacy ?c= fallback verified'
  );
}

// ---------------------------------------------------------------------------
// 8. Club Connect lower-is-better challenge comparison & H2H modal verdict
// ---------------------------------------------------------------------------
{
  const env = createEnv({
    url: 'https://playmaker.best/games/club_connect_p142.html',
    lang: 'en',
  });
  const cmp = env.FootyUI.compareChallengeResults;

  // 1-card win beats 5-card loss
  const oneCardWinVsLoss = cmp(
    { gameId: 'club_connect', score: 1, maxScore: 5, lives: 3, won: true, outcome: 'win' },
    { gameId: 'club_connect', score: 5, maxScore: 5, lives: 0, outcome: 'loss', name: 'Alex' }
  );
  assert.strictEqual(
    oneCardWinVsLoss.verdict,
    'win',
    'Club Connect 1-card win must beat 5-card loss'
  );
  assert.strictEqual(oneCardWinVsLoss.gameId, 'club_connect');
  assert.strictEqual(oneCardWinVsLoss.playerOutcome, 'win');
  assert.strictEqual(oneCardWinVsLoss.challengerOutcome, 'loss');

  // 2-card win beats 4-card win
  const twoVsFourWin = cmp(
    { gameId: 'club_connect', score: 2, maxScore: 5, lives: 2, won: true, outcome: 'win' },
    { gameId: 'club_connect', score: 4, maxScore: 5, lives: 1, outcome: 'win', name: 'Sam' }
  );
  assert.strictEqual(twoVsFourWin.verdict, 'win', 'Club Connect 2-card win must beat 4-card win');

  const fourVsTwoWin = cmp(
    { gameId: 'club_connect', score: 4, maxScore: 5, lives: 1, won: true, outcome: 'win' },
    { gameId: 'club_connect', score: 2, maxScore: 5, lives: 2, outcome: 'win', name: 'Sam' }
  );
  assert.strictEqual(
    fourVsTwoWin.verdict,
    'loss',
    'Club Connect 4-card win must lose to 2-card win'
  );

  // Win on card 5 beats loss on card 5 (and vice versa)
  const fiveCardWinVsLoss = cmp(
    { gameId: 'club_connect', score: 5, maxScore: 5, lives: 1, won: true, outcome: 'win' },
    { gameId: 'club_connect', score: 5, maxScore: 5, lives: 0, outcome: 'loss', name: 'Alex' }
  );
  assert.strictEqual(
    fiveCardWinVsLoss.verdict,
    'win',
    'Club Connect 5-card win must beat 5-card loss'
  );

  const fiveCardLossVsWin = cmp(
    { gameId: 'club_connect', score: 5, maxScore: 5, lives: 0, won: false, outcome: 'loss' },
    { gameId: 'club_connect', score: 5, maxScore: 5, lives: 1, outcome: 'win', name: 'Alex' }
  );
  assert.strictEqual(
    fiveCardLossVsWin.verdict,
    'loss',
    'Club Connect 5-card loss must lose to 5-card win'
  );

  // Tied card count breaks on remaining lives (higher lives wins)
  const tiedCardsHigherLives = cmp(
    { gameId: 'club_connect', score: 3, maxScore: 5, lives: 2, won: true, outcome: 'win' },
    { gameId: 'club_connect', score: 3, maxScore: 5, lives: 1, outcome: 'win', name: 'Sam' }
  );
  assert.strictEqual(
    tiedCardsHigherLives.verdict,
    'win',
    'Club Connect tied cards must break on higher remaining lives'
  );

  // Backward compatibility when outcome/won are omitted on playerResult
  const omittedOutcome = cmp(
    { gameId: 'club_connect', score: 2, maxScore: 5, lives: 2 },
    { score: 4, maxScore: 5, lives: 1 }
  );
  assert.strictEqual(
    omittedOutcome.verdict,
    'win',
    'Club Connect must fall back to lower-score comparison when outcome is omitted'
  );

  // Non-club_connect games retain higher-is-better behavior
  const higherIsBetter = cmp(
    { gameId: 'more_or_less', score: 8, maxScore: 10, lives: 3, won: true, outcome: 'partial' },
    { gameId: 'more_or_less', score: 5, maxScore: 10, lives: 0, outcome: 'loss' }
  );
  assert.strictEqual(
    higherIsBetter.verdict,
    'win',
    'Other game modes must keep higher-is-better scoring'
  );

  // End-to-end FootyModal H2H card renders win verdict for 1-card Club Connect solve vs 5-card loss
  const encodedLoss = env.FootyUI.encodeChallengePayload({
    score: 5,
    maxScore: 5,
    lives: 0,
    outcome: 'loss',
    name: 'Alex',
  });
  const modalEnv = createEnv({
    url: `https://playmaker.best/games/club_connect_p142.html#c=${encodedLoss}`,
    lang: 'en',
  });
  const modal = new modalEnv.FootyUI.FootyModal({
    modalId: 'result-modal',
    titleId: 'modal-title',
    messageId: 'modal-message',
    iconId: 'modal-icon',
    scoreId: 'modal-score',
    streakId: 'modal-streak',
  });
  modal.show({
    gameId: 'club_connect',
    puzzleNum: 142,
    won: true,
    score: 1,
    maxScore: 5,
    lives: 3,
    streak: 1,
    title: 'CONNECTED!',
    message: 'Spot on!',
  });
  const h2hEl = modalEnv.doc.getElementById('fa-modal-h2h');
  assert.ok(h2hEl, 'Club Connect H2H card must render in modal');
  assert.strictEqual(
    h2hEl.getAttribute('data-verdict'),
    'win',
    'Club Connect 1-card win vs 5-card loss must render win verdict in modal'
  );
  assert.ok(
    h2hEl.classList.contains('is-win'),
    'Club Connect H2H card must have is-win class for 1-card win vs 5-card loss'
  );
  assert.ok(
    h2hEl.innerHTML.includes('1/5 clues'),
    'Club Connect win must display clue ratio in H2H modal'
  );
  assert.ok(
    h2hEl.innerHTML.includes('Missed') && !h2hEl.innerHTML.includes('5/5'),
    'Club Connect loss must display Missed instead of 5/5 in H2H modal'
  );
  const ccLossBanner = modalEnv.doc.getElementById('fa-challenge-banner');
  assert.ok(
    ccLossBanner &&
      ccLossBanner.innerHTML.includes('Missed') &&
      !ccLossBanner.innerHTML.includes('5/5'),
    'Club Connect challenger loss banner must display Missed instead of 5/5'
  );

  console.log(
    '✓ 8. Club Connect lower-is-better scoring, outcome priority, lives tiebreak, and H2H modal verified'
  );
}

// 9. Pre-consent queueing: undecided visitors queue challenge_link_opened & challenge_completed, flush once on granted, discard on denied
{
  const seed = createEnv();
  const cParam = seed.FootyUI.encodeChallengePayload({
    score: 7,
    maxScore: 10,
    lives: 2,
    outcome: 'partial',
    name: 'Marco',
  });

  // 8a. Undecided (consent: null) -> land on #c= -> finish game -> grant consent -> both events flush once
  const envGrant = createEnv({
    url: `https://playmaker.best/games/top_transfers_p97.html#c=${cParam}`,
    lang: 'en',
    consent: null,
  });
  assert.strictEqual(
    envGrant.fetchCalls.length,
    0,
    'Zero network requests may fire while consent is undecided'
  );
  assert.strictEqual(
    envGrant.localStorageStore.footy_visitor_id,
    undefined,
    'No visitor ID may be persisted before consent'
  );

  const modalGrant = new envGrant.FootyUI.FootyModal({ modalId: 'result-modal' });
  modalGrant.show({
    gameId: 'top_transfers',
    puzzleNum: 97,
    won: true,
    outcome: 'win',
    score: 9,
    maxScore: 10,
    lives: 4,
    streak: 1,
  });
  const getAnalyticsPosts = (calls) => calls.filter((c) => c.init && c.init.method === 'POST');
  assert.strictEqual(
    getAnalyticsPosts(envGrant.fetchCalls).length,
    0,
    'challenge_completed must remain queued in RAM until consent is granted'
  );

  envGrant.FootyUI.FootyConsent.setConsent('granted');
  const flushedEvents = envGrant.fetchCalls
    .map((c) => (c.init && c.init.body ? JSON.parse(c.init.body) : null))
    .filter(Boolean);
  const flushedOpened = flushedEvents.filter((b) => b.eventName === 'challenge_link_opened');
  const flushedCompleted = flushedEvents.filter((b) => b.eventName === 'challenge_completed');
  assert.strictEqual(
    flushedOpened.length,
    1,
    'challenge_link_opened must flush once when consent becomes granted'
  );
  assert.strictEqual(flushedOpened[0].score, undefined);
  assert.strictEqual(flushedOpened[0].maxScore, undefined);
  assert.strictEqual(flushedOpened[0].lives, undefined);
  assert.strictEqual(flushedOpened[0].outcome, undefined);
  assert.ok(flushedOpened[0].extraDetails.includes('challenger_score: 7/10'));
  assert.strictEqual(
    flushedCompleted.length,
    1,
    'challenge_completed must flush once when consent becomes granted'
  );
  assert.strictEqual(flushedCompleted[0].challenge_result, 'win');
  assert.strictEqual(flushedCompleted[0].score, 9);
  assert.ok(!JSON.stringify(flushedEvents).includes('Marco'));

  // Calling setConsent('granted') again must not double-flush queued challenge events
  envGrant.FootyUI.FootyConsent.setConsent('granted');
  const afterSecondGrant = envGrant.fetchCalls
    .map((c) => (c.init && c.init.body ? JSON.parse(c.init.body) : null))
    .filter(Boolean);
  assert.strictEqual(
    afterSecondGrant.filter((b) => b.eventName === 'challenge_link_opened').length,
    1,
    'challenge_link_opened must not double-flush'
  );
  assert.strictEqual(
    afterSecondGrant.filter((b) => b.eventName === 'challenge_completed').length,
    1,
    'challenge_completed must not double-flush'
  );

  // 8b. Undecided (consent: null) -> land on #c= -> finish game -> deny consent -> queued events discarded
  const envDeny = createEnv({
    url: `https://playmaker.best/games/top_transfers_p97.html#c=${cParam}`,
    lang: 'en',
    consent: null,
  });
  const modalDeny = new envDeny.FootyUI.FootyModal({ modalId: 'result-modal' });
  modalDeny.show({
    gameId: 'top_transfers',
    puzzleNum: 97,
    won: false,
    outcome: 'loss',
    score: 5,
    maxScore: 10,
    lives: 0,
    streak: 0,
  });
  envDeny.FootyUI.FootyConsent.setConsent('denied');
  assert.strictEqual(
    envDeny.fetchCalls.filter((c) => c.init && c.init.method === 'POST').length,
    0,
    'Denying consent must discard queued challenge events with zero network calls'
  );
  // Even if user later changes mind and grants consent, previously cleared pre-consent events stay cleared
  envDeny.FootyUI.FootyConsent.setConsent('granted');
  const postDenyGrantEvents = envDeny.fetchCalls
    .map((c) => (c.init && c.init.body ? JSON.parse(c.init.body) : null))
    .filter(Boolean);
  assert.strictEqual(
    postDenyGrantEvents.filter((b) => b.eventName === 'challenge_link_opened').length,
    0,
    'Cleared challenge_link_opened must not replay after later grant'
  );
  assert.strictEqual(
    postDenyGrantEvents.filter((b) => b.eventName === 'challenge_completed').length,
    0,
    'Cleared challenge_completed must not replay after later grant'
  );

  console.log(
    '✓ 8. Pre-consent queueing flushes challenge events once on granted and discards cleanly on denied'
  );
}

// 9. League Mode deferred challenge hydration, league-scoped sessionStorage, H2H rendering, and isolation
(async () => {
  const seed = createEnv();
  const cParam = seed.FootyUI.encodeChallengePayload({
    score: 6,
    maxScore: 10,
    lives: 1,
    outcome: 'partial',
    name: 'Sofia',
  });

  function createLeagueBrowserEnv({
    url,
    lang = 'en',
    consent = 'granted',
    sessionStore = {},
    dailyPuzzleNum = 42,
  }) {
    const parsedUrl = new URL(url);
    const fetchCalls = [];
    const docListeners = {};
    const localStorageStore = { footy_lang: lang };
    if (consent) localStorageStore.playmaker_cookie_consent = consent;
    const sessionStorageStore = Object.assign({}, sessionStore);

    const body = createMockElement('body', 'body');
    const main = createMockElement('main-root', 'main');
    const introSection = createMockElement('intro-sec', 'section');
    main.appendChild(introSection);
    const livesSection = createMockElement('lives-sec', 'section');
    const livesBar = createMockElement('fa-lives-bar', 'div');
    livesSection.appendChild(livesBar);
    main.appendChild(livesSection);
    body.appendChild(main);

    const modal = createMockElement('result-modal', 'div');
    modal.classList.add('hidden');
    const modalCard = createMockElement('modal-card', 'div');
    modalCard.classList.add('fa-modal-card');
    const modalTitle = createMockElement('modal-title', 'h3');
    const modalMsg = createMockElement('modal-message', 'p');
    const modalIcon = createMockElement('modal-icon', 'span');
    const modalScore = createMockElement('modal-score', 'span');
    const modalStreak = createMockElement('modal-streak', 'span');
    const shareRow = createMockElement('share-row', 'div');
    const shareBtn = createMockElement('modal-share-btn', 'button');
    const closeBtn2 = createMockElement('modal-close-btn2', 'button');
    shareRow.appendChild(shareBtn);
    shareRow.appendChild(closeBtn2);
    modalCard.appendChild(modalIcon);
    modalCard.appendChild(modalTitle);
    modalCard.appendChild(modalMsg);
    modalCard.appendChild(modalScore);
    modalCard.appendChild(modalStreak);
    modalCard.appendChild(shareRow);
    modal.appendChild(modalCard);
    body.appendChild(modal);

    const findById = (root, targetId) => {
      if (root.id === targetId) return root;
      for (const c of root.children) {
        const hit = findById(c, targetId);
        if (hit) return hit;
      }
      return null;
    };

    const mockDoc = {
      nodeType: 9,
      readyState: 'loading',
      referrer: '',
      documentElement: { lang, style: { setProperty() {} } },
      head: createMockElement('head', 'head'),
      body,
      createElement: (tag) => createMockElement('', tag),
      getElementById: (id) => findById(body, id),
      querySelector: (sel) => {
        if (sel === 'main') return main;
        if (sel && sel.startsWith('#')) return findById(body, sel.slice(1));
        return body.querySelector(sel);
      },
      querySelectorAll: () => [],
      addEventListener(ev, fn) {
        if (!docListeners[ev]) docListeners[ev] = [];
        docListeners[ev].push(fn);
      },
      removeEventListener() {},
      execCommand: () => true,
    };

    const sandbox = {
      console,
      URL,
      URLSearchParams,
      encodeURIComponent,
      decodeURIComponent,
      Date,
      Math,
      JSON,
      Promise,
      setTimeout: () => 1,
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      document: mockDoc,
      PUZZLE_NUMBER: dailyPuzzleNum,
      PUZZLE_ID: dailyPuzzleNum,
      location: {
        href: url,
        origin: parsedUrl.origin,
        hostname: parsedUrl.hostname,
        pathname: parsedUrl.pathname,
        search: parsedUrl.search,
        hash: parsedUrl.hash,
      },
      localStorage: {
        getItem: (k) => (k in localStorageStore ? localStorageStore[k] : null),
        setItem: (k, v) => {
          localStorageStore[k] = String(v);
        },
        removeItem: (k) => {
          delete localStorageStore[k];
        },
      },
      sessionStorage: {
        getItem: (k) => (k in sessionStorageStore ? sessionStorageStore[k] : null),
        setItem: (k, v) => {
          sessionStorageStore[k] = String(v);
        },
        removeItem: (k) => {
          delete sessionStorageStore[k];
        },
      },
      navigator: {
        language: lang === 'es' ? 'es-ES' : 'en-US',
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64)',
      },
      fetch: (u, init) => {
        const parsed = init && init.body ? JSON.parse(init.body) : null;
        if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
          parsed.events.forEach((ev) => {
            fetchCalls.push({ url: u, init: { ...init, body: JSON.stringify(ev) } });
          });
        } else {
          fetchCalls.push({ url: u, init });
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      addEventListener() {},
      removeEventListener() {},
      crypto: { randomUUID: () => '11111111-2222-3333-4444-555555555555' },
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(FOOTY_I18N_CODE, sandbox, { filename: 'games/footy-i18n.js' });
    vm.runInContext(FOOTY_UI_CODE, sandbox, { filename: 'games/footy-ui.js' });
    vm.runInContext(FOOTY_PERMALINK_CODE, sandbox, { filename: 'games/footy-permalink.js' });
    vm.runInContext(FOOTY_LEAGUE_MODE_CODE, sandbox, { filename: 'games/footy-league-mode.js' });

    const fireDomReady = () => {
      mockDoc.readyState = 'complete';
      (docListeners.DOMContentLoaded || []).forEach((fn) => fn());
    };

    return {
      sandbox,
      FootyUI: sandbox.window.FootyUI,
      doc: mockDoc,
      fetchCalls,
      sessionStorageStore,
      fireDomReady,
    };
  }

  function makeLeagueFetchFn(pack) {
    const manifest = {
      league: pack.league,
      name_en: pack.name_en,
      name_es: pack.name_es || pack.name_en,
      hub_en: pack.hub_en || `/leagues/${pack.league}/`,
      hub_es: pack.hub_es || `/es/ligas/${pack.league}/`,
      game_id: pack.game_id,
      count: pack.puzzles.length,
      chunk_size: 10,
      chunks: ['h0'],
      version: 'v1',
    };
    if (pack.game_id === 'linem_up') {
      manifest.match_ids = pack.puzzles.map((p) => String(p.match_id || p.data?.game_id || ''));
    }
    return async (url) => {
      const clean = String(url).split('?')[0];
      if (clean.endsWith('/index.json')) return { ok: true, json: async () => manifest };
      if (clean.endsWith('/c0.json'))
        return { ok: true, json: async () => ({ puzzles: pack.puzzles }) };
      return { ok: false, status: 404 };
    };
  }

  const plPack = {
    league: 'premier-league',
    name_en: 'Premier League',
    game_id: 'top_scorers',
    puzzles: [
      { id: 'pl-1', puzzle_num: 1, data: { name: 'PL 24/25', scorers: [] } },
      { id: 'pl-2', puzzle_num: 2, data: { name: 'PL 23/24', scorers: [] } },
    ],
  };

  // 9a. Async hydration order: DOMContentLoaded defers challenge hydration until League Mode resolves
  const envLeague = createLeagueBrowserEnv({
    url: `https://playmaker.best/games/top_scorers.html?league=premier-league&p=2#c=${cParam}`,
    dailyPuzzleNum: 42,
  });

  // Fire DOMContentLoaded before League Mode pack resolves
  envLeague.fireDomReady();
  assert.strictEqual(
    envLeague.doc.getElementById('fa-challenge-banner'),
    null,
    'DOMContentLoaded must defer challenge banner until League Mode pack resolves'
  );
  assert.strictEqual(
    envLeague.sessionStorageStore.fa_challenge_top_scorers_42,
    undefined,
    'Pending League Mode must never write challenge under daily puzzleNum=42'
  );
  assert.strictEqual(
    envLeague.fetchCalls
      .map((c) => (c.init && c.init.body ? JSON.parse(c.init.body) : null))
      .filter((b) => b && b.eventName === 'challenge_link_opened').length,
    0,
    'Pending League Mode must defer challenge_link_opened until league puzzleNum resolves'
  );

  let startedCtx = null;
  await envLeague.FootyUI.bootGamePermalink(
    {
      gameId: 'top_scorers',
      search: '?league=premier-league&p=2',
      pathname: '/games/top_scorers.html',
      embeddedData: { name: 'Daily', scorers: [] },
      embeddedPuzzleNum: 42,
      fetchFn: makeLeagueFetchFn(plPack),
    },
    (ctx) => {
      startedCtx = ctx;
    }
  );

  assert.strictEqual(startedCtx.puzzleNum, 2, 'League Mode must resolve puzzleNum=2');
  assert.strictEqual(envLeague.sandbox.PUZZLE_NUMBER, 2);
  assert.strictEqual(
    envLeague.FootyUI.getActiveGameMetadata().leagueSlug,
    'premier-league',
    'getActiveGameMetadata() must expose active leagueSlug'
  );
  assert.ok(
    envLeague.doc.getElementById('fa-challenge-banner'),
    'League Mode must render #fa-challenge-banner once pack resolves'
  );
  assert.ok(
    envLeague.sessionStorageStore['fa_challenge_top_scorers_league_premier-league_2'],
    'Challenge sessionStorage must be scoped under league slug key'
  );
  assert.strictEqual(
    envLeague.sessionStorageStore.fa_challenge_top_scorers_2,
    undefined,
    'Unscoped daily key must not be written for League Mode challenge'
  );
  assert.strictEqual(
    envLeague.sessionStorageStore.fa_challenge_top_scorers_42,
    undefined,
    'Daily puzzleNum=42 key must remain untouched'
  );
  const storedRecord = JSON.parse(
    envLeague.sessionStorageStore['fa_challenge_top_scorers_league_premier-league_2']
  );
  assert.strictEqual(storedRecord.leagueSlug, 'premier-league');
  assert.strictEqual(storedRecord.puzzleNum, 2);
  assert.strictEqual(
    envLeague.FootyUI.getActiveChallenge('top_scorers', 2, 'premier-league')?.score,
    6,
    'getActiveChallenge must match resolved leagueSlug and puzzleNum'
  );
  assert.strictEqual(
    envLeague.FootyUI.getActiveChallenge('top_scorers', 2, ''),
    null,
    'getActiveChallenge with empty leagueSlug must not return Premier League challenge'
  );
  assert.strictEqual(
    envLeague.FootyUI.getActiveChallenge('top_scorers', 2, 'la-liga'),
    null,
    'getActiveChallenge with different leagueSlug must not return Premier League challenge'
  );

  envLeague.FootyUI.flushAnalyticsBatch();
  const opensAfterLeague = envLeague.fetchCalls
    .map((c) => (c.init && c.init.body ? JSON.parse(c.init.body) : null))
    .filter((b) => b && b.eventName === 'challenge_link_opened');
  assert.strictEqual(opensAfterLeague.length, 1, 'challenge_link_opened must fire once after load');
  assert.strictEqual(
    opensAfterLeague[0].puzzleNum,
    2,
    'challenge_link_opened must record resolved league puzzleNum=2'
  );
  assert.strictEqual(opensAfterLeague[0].league_id, 'premier-league');

  const modalLeague = new envLeague.FootyUI.FootyModal({ modalId: 'result-modal' });
  modalLeague.show({
    gameId: 'top_scorers',
    puzzleNum: 2,
    won: true,
    outcome: 'win',
    score: 8,
    maxScore: 10,
    lives: 3,
    streak: 1,
  });

  const h2hLeague = envLeague.doc.getElementById('fa-modal-h2h');
  assert.ok(h2hLeague, 'League Mode end-game modal must render #fa-modal-h2h');
  assert.strictEqual(h2hLeague.getAttribute('data-verdict'), 'win');

  envLeague.FootyUI.flushAnalyticsBatch();
  const leagueCompleted = envLeague.fetchCalls
    .map((c) => (c.init && c.init.body ? JSON.parse(c.init.body) : null))
    .filter((b) => b && b.eventName === 'challenge_completed');
  assert.strictEqual(leagueCompleted.length, 1, 'League Mode must emit challenge_completed once');
  assert.strictEqual(leagueCompleted[0].puzzleNum, 2);
  assert.strictEqual(leagueCompleted[0].league_id, 'premier-league');
  assert.strictEqual(leagueCompleted[0].challenge_result, 'win');

  // 9b. Cross-league isolation (La Liga p=2 in same tab shows no banner and no #fa-modal-h2h)
  const laLigaPack = {
    league: 'la-liga',
    name_en: 'La Liga',
    game_id: 'top_scorers',
    puzzles: [
      { id: 'll-1', puzzle_num: 1, data: { name: 'LL 24/25', scorers: [] } },
      { id: 'll-2', puzzle_num: 2, data: { name: 'LL 23/24', scorers: [] } },
    ],
  };
  const envLaLiga = createLeagueBrowserEnv({
    url: 'https://playmaker.best/games/top_scorers.html?league=la-liga&p=2',
    sessionStore: envLeague.sessionStorageStore,
    dailyPuzzleNum: 42,
  });
  envLaLiga.fireDomReady();
  await envLaLiga.FootyUI.bootGamePermalink(
    {
      gameId: 'top_scorers',
      search: '?league=la-liga&p=2',
      pathname: '/games/top_scorers.html',
      embeddedData: { name: 'Daily', scorers: [] },
      embeddedPuzzleNum: 42,
      fetchFn: makeLeagueFetchFn(laLigaPack),
    },
    () => {}
  );
  assert.strictEqual(
    envLaLiga.doc.getElementById('fa-challenge-banner'),
    null,
    'La Liga puzzle #2 must not show Premier League challenge banner'
  );
  const modalLaLiga = new envLaLiga.FootyUI.FootyModal({ modalId: 'result-modal' });
  modalLaLiga.show({
    gameId: 'top_scorers',
    puzzleNum: 2,
    won: true,
    outcome: 'win',
    score: 9,
    maxScore: 10,
    lives: 4,
    streak: 1,
  });
  assert.strictEqual(
    envLaLiga.doc.getElementById('fa-modal-h2h'),
    null,
    'La Liga puzzle #2 must not render #fa-modal-h2h from Premier League challenge'
  );

  // 9c. Daily isolation (daily top_scorers.html in same tab shows no banner and no #fa-modal-h2h)
  const envDaily = createLeagueBrowserEnv({
    url: 'https://playmaker.best/games/top_scorers.html',
    sessionStore: envLeague.sessionStorageStore,
    dailyPuzzleNum: 2, // Even if daily puzzleNum collides with league puzzleNum=2
  });
  envDaily.fireDomReady();
  assert.strictEqual(
    envDaily.doc.getElementById('fa-challenge-banner'),
    null,
    'Daily puzzle must never display a Premier League challenge banner'
  );
  const modalDaily = new envDaily.FootyUI.FootyModal({ modalId: 'result-modal' });
  modalDaily.show({
    gameId: 'top_scorers',
    puzzleNum: 2,
    won: true,
    outcome: 'win',
    score: 9,
    maxScore: 10,
    lives: 4,
    streak: 1,
  });
  assert.strictEqual(
    envDaily.doc.getElementById('fa-modal-h2h'),
    null,
    'Daily puzzle must never render #fa-modal-h2h from a League Mode challenge'
  );

  // 9d. Returning to original Premier League puzzle restores challenge & dismissal stays league-scoped
  const envReturnPl = createLeagueBrowserEnv({
    url: 'https://playmaker.best/games/top_scorers.html?league=premier-league&p=2',
    sessionStore: envLeague.sessionStorageStore,
    dailyPuzzleNum: 42,
  });
  envReturnPl.fireDomReady();
  await envReturnPl.FootyUI.bootGamePermalink(
    {
      gameId: 'top_scorers',
      search: '?league=premier-league&p=2',
      pathname: '/games/top_scorers.html',
      embeddedData: { name: 'Daily', scorers: [] },
      embeddedPuzzleNum: 42,
      fetchFn: makeLeagueFetchFn(plPack),
    },
    () => {}
  );
  assert.ok(
    envReturnPl.doc.getElementById('fa-challenge-banner'),
    'Returning to Premier League #2 must restore its challenge banner'
  );
  envReturnPl.FootyUI.dismissChallengeBanner();
  assert.strictEqual(
    JSON.parse(envReturnPl.sessionStorageStore['fa_challenge_top_scorers_league_premier-league_2'])
      .dismissed,
    true,
    'Dismissal must persist dismissed: true under league-scoped key'
  );
  assert.strictEqual(
    envReturnPl.sessionStorageStore.fa_challenge_top_scorers_2,
    undefined,
    'League dismissal must not write to daily key'
  );

  // 9e. linem_up ?league=premier-league&match=<matchId>#c=<valid> resolves match puzzleNum before storing
  const linemUpPack = {
    league: 'premier-league',
    name_en: 'Premier League',
    game_id: 'linem_up',
    puzzles: [
      { id: '111', match_id: '111', puzzle_num: 1, data: { game_id: 111, clash_name: 'Match 1' } },
      {
        id: '3838015',
        match_id: '3838015',
        puzzle_num: 2,
        data: { game_id: 3838015, clash_name: 'Arsenal vs Man City' },
      },
    ],
  };
  const linemUpParam = seed.FootyUI.encodeChallengePayload({
    score: 9,
    maxScore: 11,
    lives: 2,
    outcome: 'partial',
    name: 'Carlos',
  });
  const envLinemUp = createLeagueBrowserEnv({
    url: `https://playmaker.best/games/linem_up.html?league=premier-league&match=3838015#c=${linemUpParam}`,
    dailyPuzzleNum: 88,
  });
  envLinemUp.fireDomReady();
  assert.strictEqual(
    envLinemUp.sessionStorageStore.fa_challenge_linem_up_88,
    undefined,
    'linem_up ?match= must defer hydration until match puzzleNum resolves'
  );
  await envLinemUp.FootyUI.bootGamePermalink(
    {
      gameId: 'linem_up',
      search: '?league=premier-league&match=3838015',
      pathname: '/games/linem_up.html',
      embeddedData: { game_id: 999 },
      embeddedPuzzleNum: 88,
      fetchFn: makeLeagueFetchFn(linemUpPack),
    },
    () => {}
  );
  assert.ok(
    envLinemUp.sessionStorageStore['fa_challenge_linem_up_league_premier-league_2'],
    'linem_up ?match= challenge must be stored under resolved match puzzleNum=2 and league slug'
  );
  const modalLinemUp = new envLinemUp.FootyUI.FootyModal({ modalId: 'result-modal' });
  modalLinemUp.show({
    gameId: 'linem_up',
    puzzleNum: 2,
    won: true,
    outcome: 'win',
    score: 11,
    maxScore: 11,
    lives: 3,
    streak: 1,
  });
  assert.strictEqual(
    envLinemUp.doc.getElementById('fa-modal-h2h')?.getAttribute('data-verdict'),
    'win',
    'linem_up ?match= completion must render #fa-modal-h2h'
  );

  // 9f. Fetch-failure fallback must never leak league challenge onto daily puzzle
  const envFail = createLeagueBrowserEnv({
    url: `https://playmaker.best/games/top_scorers.html?league=premier-league&p=1#c=${cParam}`,
    dailyPuzzleNum: 42,
  });
  envFail.fireDomReady();
  let dailyFallbackStarted = false;
  await envFail.FootyUI.bootGamePermalink(
    {
      gameId: 'top_scorers',
      search: '?league=premier-league&p=1',
      pathname: '/games/top_scorers.html',
      embeddedData: { name: 'Daily Fallback', scorers: [] },
      embeddedPuzzleNum: 42,
      fetchFn: async () => ({ ok: false, status: 503 }),
    },
    () => {
      dailyFallbackStarted = true;
    }
  );
  assert.strictEqual(
    envFail.doc.getElementById('fa-challenge-banner'),
    null,
    'Failed league pack fetch must not render challenge banner'
  );
  const dailyBtn = envFail.doc.getElementById('fa-lm-error-daily');
  assert.ok(dailyBtn, 'Error banner must provide Play Daily Puzzle Instead button');
  dailyBtn.dispatchEvent('click');
  assert.strictEqual(dailyFallbackStarted, true, 'Explicit daily fallback must start daily puzzle');
  assert.strictEqual(
    envFail.FootyUI.getActiveChallenge('top_scorers', 42),
    null,
    'Daily fallback after league fetch failure must not have active league challenge'
  );
  const modalFail = new envFail.FootyUI.FootyModal({ modalId: 'result-modal' });
  modalFail.show({
    gameId: 'top_scorers',
    puzzleNum: 42,
    won: true,
    outcome: 'win',
    score: 8,
    maxScore: 10,
    lives: 3,
    streak: 1,
  });
  assert.strictEqual(
    envFail.doc.getElementById('fa-modal-h2h'),
    null,
    'Daily fallback modal must not render #fa-modal-h2h from failed league challenge'
  );

  console.log(
    '✓ 9. League Mode deferred hydration, league-scoped storage, cross-league/daily isolation, ?match= resolution, and fetch-failure fallback verified'
  );

  // 10. Rarity Score challenge payload (optional `r`), legacy compatibility, and H2H tie-breaker
  const rarityEnv = createEnv({
    url: 'https://playmaker.best/games/passport_fc_p97.html',
    lang: 'en',
  });
  const encodedWithRarity = rarityEnv.FootyUI.encodeChallengePayload({
    score: 4,
    maxScore: 4,
    lives: 5,
    outcome: 'win',
    name: 'Alex',
    rarityScore: 340,
  });
  const decodedWithRarity = rarityEnv.FootyUI.decodeChallengePayload(encodedWithRarity);
  assert.deepStrictEqual(Object.assign({}, decodedWithRarity), {
    version: 2,
    score: 4,
    maxScore: 4,
    lives: 5,
    outcome: 'win',
    name: 'Alex',
    rarityScore: 340,
  });

  // Invalid tampered `r` is rejected
  const badRarityToken = Buffer.from(
    JSON.stringify({ v: 1, s: 4, m: 4, l: 5, o: 'w', r: -10 })
  ).toString('base64url');
  assert.strictEqual(
    rarityEnv.FootyUI.decodeChallengePayload(badRarityToken),
    null,
    'Negative rarity score in payload must be rejected'
  );

  // Lower rarityScore breaks 4/4 + 5 lives tie (45 beats 340)
  const rarityWin = rarityEnv.FootyUI.compareChallengeResults(
    { gameId: 'passport_fc', score: 4, maxScore: 4, lives: 5, outcome: 'win', rarityScore: 45 },
    decodedWithRarity
  );
  assert.strictEqual(rarityWin.verdict, 'win');
  assert.strictEqual(rarityWin.tieBreaker, 'rarity');
  assert.strictEqual(rarityWin.playerRarity, 45);
  assert.strictEqual(rarityWin.challengerRarity, 340);

  // Higher rarityScore loses on tie (380 loses to 340)
  const rarityLoss = rarityEnv.FootyUI.compareChallengeResults(
    { gameId: 'passport_fc', score: 4, maxScore: 4, lives: 5, outcome: 'win', rarityScore: 380 },
    decodedWithRarity
  );
  assert.strictEqual(rarityLoss.verdict, 'loss');
  assert.strictEqual(rarityLoss.tieBreaker, 'rarity');

  // Equal rarityScore remains a tie
  const rarityTie = rarityEnv.FootyUI.compareChallengeResults(
    { gameId: 'passport_fc', score: 4, maxScore: 4, lives: 5, outcome: 'win', rarityScore: 340 },
    decodedWithRarity
  );
  assert.strictEqual(rarityTie.verdict, 'tie');
  assert.strictEqual(rarityTie.tieBreaker, undefined);

  // Unified strict weak ordering: numeric rarity beats missing/null rarity, and null vs null ties
  const legacyEncoded = rarityEnv.FootyUI.encodeChallengePayload({
    score: 4,
    maxScore: 4,
    lives: 5,
    outcome: 'win',
    name: 'Legacy',
  });
  const legacyDecoded = rarityEnv.FootyUI.decodeChallengePayload(legacyEncoded);
  assert.strictEqual('rarityScore' in legacyDecoded, false);
  const numericBeatsNull = rarityEnv.FootyUI.compareChallengeResults(
    { gameId: 'passport_fc', score: 4, maxScore: 4, lives: 5, outcome: 'win', rarityScore: 45 },
    legacyDecoded
  );
  assert.strictEqual(numericBeatsNull.verdict, 'win');
  assert.strictEqual(numericBeatsNull.tieBreaker, 'rarity');
  const bothNullRarityTie = rarityEnv.FootyUI.compareChallengeResults(
    { gameId: 'passport_fc', score: 4, maxScore: 4, lives: 5, outcome: 'win' },
    legacyDecoded
  );
  assert.strictEqual(bothNullRarityTie.verdict, 'tie');

  // Share text embeds `r` in outgoing #c= challenge link
  const shareTextWithRarity = rarityEnv.FootyUI.buildShareText({
    gameId: 'passport_fc',
    puzzleNum: 97,
    won: true,
    score: 4,
    maxScore: 4,
    lives: 5,
    rarityScore: 45,
    rarityTier: 'Unicorn',
    rarityTierKey: 'rarity_tier_unicorn',
  });
  const hashMatch = shareTextWithRarity.match(/#c=([A-Za-z0-9_-]+)/);
  assert.ok(hashMatch, 'Expected #c= challenge token in share text');
  assert.strictEqual(rarityEnv.FootyUI.decodeChallengePayload(hashMatch[1]).rarityScore, 45);

  // H2H modal displays both rarity scores and localized tie-breaker note (EN & ES)
  const h2hEnEnv = createEnv({
    url: `https://playmaker.best/games/passport_fc_p97.html#c=${encodedWithRarity}`,
    lang: 'en',
  });
  h2hEnEnv.FootyUI.initChallenge();
  const h2hEnModal = new h2hEnEnv.FootyUI.FootyModal({ modalId: 'result-modal' });
  h2hEnModal.show({
    gameId: 'passport_fc',
    puzzleNum: 97,
    won: true,
    outcome: 'win',
    score: 4,
    maxScore: 4,
    lives: 5,
    streak: 2,
    rarityScore: 45,
  });
  const h2hEnCard = h2hEnEnv.doc.getElementById('fa-modal-h2h');
  assert.strictEqual(h2hEnCard.getAttribute('data-verdict'), 'win');
  assert.ok(h2hEnCard.innerHTML.includes('(Won on Rarity)'));
  assert.ok(h2hEnCard.innerHTML.includes('Rarity 45'));
  assert.ok(h2hEnCard.innerHTML.includes('Rarity 340'));

  const h2hEsEnv = createEnv({
    url: `https://playmaker.best/es/games/passport_fc_p97.html#c=${encodedWithRarity}`,
    lang: 'es',
  });
  h2hEsEnv.FootyUI.initChallenge();
  const h2hEsModal = new h2hEsEnv.FootyUI.FootyModal({ modalId: 'result-modal' });
  h2hEsModal.show({
    gameId: 'passport_fc',
    puzzleNum: 97,
    won: true,
    outcome: 'win',
    score: 4,
    maxScore: 4,
    lives: 5,
    streak: 2,
    rarityScore: 45,
  });
  const h2hEsCard = h2hEsEnv.doc.getElementById('fa-modal-h2h');
  assert.strictEqual(h2hEsCard.getAttribute('data-verdict'), 'win');
  assert.ok(h2hEsCard.innerHTML.includes('(Ganado por Rareza)'));
  assert.ok(h2hEsCard.innerHTML.includes('Rareza 45'));
  assert.ok(h2hEsCard.innerHTML.includes('Rareza 340'));

  console.log(
    '✓ 10. Challenge payload rarityScore (`r`), legacy fallback, rarity tie-breaker, and EN/ES H2H modal verified'
  );

  // 11. Metadata-driven H2H formatting: club_connect (EN/ES clues & Missed/Fallado) and teammates (no hearts)
  const ccWinPayload = h2hEnEnv.FootyUI.encodeChallengePayload({
    score: 2,
    maxScore: 5,
    lives: 2,
    outcome: 'win',
    name: 'Sofía',
  });
  const ccEsEnv = createEnv({
    url: `https://playmaker.best/es/games/club_connect_p142.html#c=${ccWinPayload}`,
    lang: 'es',
  });
  const ccEsBanner = ccEsEnv.doc.getElementById('fa-challenge-banner');
  assert.ok(
    ccEsBanner &&
      ccEsBanner.innerHTML.includes('2/5 pistas') &&
      ccEsBanner.innerHTML.includes('2 ❤️'),
    'Spanish Club Connect win banner must show clue ratio and lives'
  );
  const ccEsModal = new ccEsEnv.FootyUI.FootyModal({ modalId: 'result-modal' });
  ccEsModal.show({
    gameId: 'club_connect',
    puzzleNum: 142,
    won: false,
    outcome: 'loss',
    score: 5,
    maxScore: 5,
    lives: 0,
    streak: 0,
  });
  const ccEsH2h = ccEsEnv.doc.getElementById('fa-modal-h2h');
  assert.ok(
    ccEsH2h.innerHTML.includes('Fallado') &&
      ccEsH2h.innerHTML.includes('2/5 pistas') &&
      !ccEsH2h.innerHTML.includes('5/5'),
    'Spanish Club Connect H2H modal must show Fallado for loss and 2/5 pistas for win'
  );

  // Teammates (initialLives === 0) must hide all heart indicators in EN and ES
  const tmPayload = h2hEnEnv.FootyUI.encodeChallengePayload({
    score: 8,
    maxScore: 10,
    lives: 0,
    outcome: 'partial',
    name: 'Sam',
  });
  for (const [locale, route] of [
    ['en', `https://playmaker.best/games/teammates_p10.html#c=${tmPayload}`],
    ['es', `https://playmaker.best/es/games/teammates_p10.html#c=${tmPayload}`],
  ]) {
    const tmEnv = createEnv({ url: route, lang: locale, includeLivesBar: false });
    const tmBanner = tmEnv.doc.getElementById('fa-challenge-banner');
    assert.ok(
      tmBanner && tmBanner.innerHTML.includes('8/10') && !tmBanner.innerHTML.includes('❤️'),
      `Teammates (${locale}) banner must show score ratio without heart icon`
    );
    const tmModal = new tmEnv.FootyUI.FootyModal({ modalId: 'result-modal' });
    tmModal.show({
      gameId: 'teammates',
      puzzleNum: 10,
      won: false,
      outcome: 'partial',
      score: 9,
      maxScore: 10,
      lives: 0,
      streak: 1,
    });
    const tmH2h = tmEnv.doc.getElementById('fa-modal-h2h');
    assert.ok(
      tmH2h &&
        tmH2h.innerHTML.includes('9/10') &&
        tmH2h.innerHTML.includes('8/10') &&
        !tmH2h.innerHTML.includes('❤️'),
      `Teammates (${locale}) H2H modal must hide heart icons and life counts`
    );
  }
  console.log(
    '✓ 11. Metadata-driven H2H formatting verified for club_connect (EN/ES) and teammates (no hearts)'
  );

  // 12. Schema v2 puzzle binding (g & p), cross-puzzle rejection, legacy v1 decode, lowerIsBetter loss ties, and ?oc= precedence over #c=
  {
    const seed = createEnv({
      url: 'https://playmaker.best/games/club_connect_p142.html',
      lang: 'en',
    });

    const v2Token = seed.FootyUI.encodeChallengePayload({
      score: 2,
      maxScore: 5,
      lives: 3,
      outcome: 'win',
      name: 'Alex',
      gameId: 'club_connect',
      puzzleNum: 142,
    });
    const v2Decoded = seed.FootyUI.decodeChallengePayload(v2Token);
    assert.deepStrictEqual(Object.assign({}, v2Decoded), {
      version: 2,
      score: 2,
      maxScore: 5,
      lives: 3,
      outcome: 'win',
      name: 'Alex',
      gameId: 'club_connect',
      puzzleNum: 142,
    });

    // Legacy v1 payload (no g/p) still decodes and binds cleanly
    const legacyV1Token = Buffer.from(
      JSON.stringify({ v: 1, s: 2, m: 5, l: 3, o: 'w', n: 'LegacyV1' })
    ).toString('base64url');
    const legacyV1Decoded = seed.FootyUI.decodeChallengePayload(legacyV1Token);
    assert.deepStrictEqual(Object.assign({}, legacyV1Decoded), {
      version: 1,
      score: 2,
      maxScore: 5,
      lives: 3,
      outcome: 'win',
      name: 'LegacyV1',
    });

    // Matching game & puzzle activates
    const matchEnv = createEnv({
      url: `https://playmaker.best/games/club_connect_p142.html#c=${v2Token}`,
      lang: 'en',
    });
    assert.ok(matchEnv.FootyUI.initChallenge(), 'Matching v2 #c= link must activate');
    const matchBanner = matchEnv.doc.getElementById('fa-challenge-banner');
    assert.ok(
      matchBanner && !matchBanner.classList.contains('fa-challenge-banner--invalid'),
      'Matching v2 #c= link must render valid challenge banner'
    );

    // Cross-game v2 link shows invalid banner and returns null
    const wrongGameEnv = createEnv({
      url: `https://playmaker.best/games/top_transfers_p142.html#c=${v2Token}`,
      lang: 'en',
    });
    assert.strictEqual(
      wrongGameEnv.FootyUI.initChallenge(),
      null,
      'Cross-game v2 #c= link must be rejected'
    );
    const wrongGameBanner = wrongGameEnv.doc.getElementById('fa-challenge-banner');
    assert.ok(
      wrongGameBanner && wrongGameBanner.classList.contains('fa-challenge-banner--invalid'),
      'Cross-game v2 #c= link must render invalid challenge banner'
    );

    // Cross-puzzle v2 link shows invalid banner and returns null
    const wrongPuzzleEnv = createEnv({
      url: `https://playmaker.best/games/club_connect_p99.html#c=${v2Token}`,
      lang: 'en',
    });
    assert.strictEqual(
      wrongPuzzleEnv.FootyUI.initChallenge(),
      null,
      'Cross-puzzle v2 #c= link must be rejected'
    );
    const wrongPuzzleBanner = wrongPuzzleEnv.doc.getElementById('fa-challenge-banner');
    assert.ok(
      wrongPuzzleBanner && wrongPuzzleBanner.classList.contains('fa-challenge-banner--invalid'),
      'Cross-puzzle v2 #c= link must render invalid challenge banner'
    );

    // lowerIsBetter loss vs loss ties regardless of clue count score
    const lossTie = seed.FootyUI.compareChallengeResults(
      {
        gameId: 'club_connect',
        score: 3,
        maxScore: 5,
        lives: 0,
        outcome: 'loss',
        solveTimeSec: 60,
      },
      {
        gameId: 'club_connect',
        score: 5,
        maxScore: 5,
        lives: 0,
        outcome: 'loss',
        solveTimeSec: 60,
      }
    );
    assert.strictEqual(
      lossTie.verdict,
      'tie',
      'Two lowerIsBetter loss entries must tie instead of inverting clue count score'
    );

    // Single-banner precedence: ?oc= suppresses #c= on #fa-challenge-banner
    const bothEnv = createEnv({
      url: `https://playmaker.best/games/club_connect_p142.html?oc=oc_prio1234#c=${v2Token}`,
      lang: 'en',
    });
    assert.strictEqual(
      bothEnv.FootyUI.initChallenge(),
      null,
      'initChallenge must return null and suppress #c= when ?oc= is present'
    );
    assert.strictEqual(
      bothEnv.FootyUI.getActiveChallenge('club_connect', 142),
      null,
      'activeChallenge must not be set when ?oc= is present'
    );

    console.log(
      '✓ 12. Schema v2 puzzle binding, legacy v1 decode, lowerIsBetter loss ties, and ?oc= precedence verified'
    );
  }

  // ---------------------------------------------------------------------------
  // 13. Double-loss ties (Give Up vs out-of-lives) & hiding lives on losses (EN/ES)
  // ---------------------------------------------------------------------------
  {
    const env = createEnv({
      url: 'https://playmaker.best/games/club_connect_p142.html',
      lang: 'en',
    });
    const cmp = env.FootyUI.compareChallengeResults;

    // lowerIsBetter: 3-life immediate Give Up must tie 0-life genuine loss regardless of lives/rarity/time
    const ccGiveUpVsLoss = cmp(
      {
        gameId: 'club_connect',
        score: 1,
        maxScore: 5,
        lives: 3,
        won: false,
        outcome: 'loss',
        rarityScore: 20,
        solveTimeSec: 12,
      },
      {
        gameId: 'club_connect',
        score: 5,
        maxScore: 5,
        lives: 0,
        outcome: 'loss',
        rarityScore: 80,
        solveTimeSec: 95,
        name: 'Alex',
      }
    );
    assert.strictEqual(
      ccGiveUpVsLoss.verdict,
      'tie',
      'Club Connect 3-life Give Up must tie 0-life genuine loss'
    );
    assert.strictEqual(
      ccGiveUpVsLoss.tieBreaker,
      undefined,
      'Club Connect double-loss tie must not report a tieBreaker'
    );

    // Standard game: equal-score 3-life Give Up must tie 0-life loss regardless of lives/rarity/time
    const stdGiveUpVsLoss = cmp(
      {
        gameId: 'top_transfers',
        score: 0,
        maxScore: 10,
        lives: 3,
        won: false,
        outcome: 'loss',
        rarityScore: 15,
        solveTimeSec: 8,
      },
      {
        gameId: 'top_transfers',
        score: 0,
        maxScore: 10,
        lives: 0,
        outcome: 'loss',
        rarityScore: 90,
        solveTimeSec: 120,
        name: 'Sam',
      }
    );
    assert.strictEqual(
      stdGiveUpVsLoss.verdict,
      'tie',
      'Standard game equal-score 3-life Give Up must tie 0-life loss'
    );
    assert.strictEqual(
      stdGiveUpVsLoss.tieBreaker,
      undefined,
      'Standard game double-loss tie must not report a tieBreaker'
    );

    // Standard game: higher-score loss still beats lower-score loss
    const stdHigherLoss = cmp(
      { gameId: 'top_transfers', score: 3, maxScore: 10, lives: 0, won: false, outcome: 'loss' },
      { gameId: 'top_transfers', score: 0, maxScore: 10, lives: 5, outcome: 'loss', name: 'Sam' }
    );
    assert.strictEqual(
      stdHigherLoss.verdict,
      'win',
      'Standard game higher-score loss must still beat lower-score loss'
    );

    // formatChallengeStats hides lives on losses, keeps lives on wins/partials
    const lossFmt = env.FootyUI.formatChallengeStats({
      gameId: 'club_connect',
      score: 1,
      maxScore: 5,
      lives: 3,
      outcome: 'loss',
      lang: 'en',
    });
    assert.strictEqual(lossFmt.showLives, false, 'formatChallengeStats must hide lives on loss');
    assert.strictEqual(
      lossFmt.livesText,
      '',
      'formatChallengeStats livesText must be empty on loss'
    );

    const winFmt = env.FootyUI.formatChallengeStats({
      gameId: 'club_connect',
      score: 2,
      maxScore: 5,
      lives: 2,
      outcome: 'win',
      lang: 'en',
    });
    assert.strictEqual(winFmt.showLives, true, 'formatChallengeStats must show lives on win');
    assert.strictEqual(winFmt.livesText, '❤️ 2');

    // H2H modal omits lives line on double losses in both EN and ES and renders tie verdict
    for (const cfg of [
      { lang: 'en', path: '/games/club_connect_p142.html', tieText: 'tie', missed: 'Missed' },
      {
        lang: 'es',
        path: '/es/games/club_connect_p142.html',
        tieText: 'empate',
        missed: 'Fallado',
      },
    ]) {
      const encoded = env.FootyUI.encodeChallengePayload({
        score: 5,
        maxScore: 5,
        lives: 0,
        outcome: 'loss',
        name: 'Alex',
        solveTimeSec: 95,
      });
      const mEnv = createEnv({
        url: `https://playmaker.best${cfg.path}#c=${encoded}`,
        lang: cfg.lang,
      });
      const modal = new mEnv.FootyUI.FootyModal({
        modalId: 'result-modal',
        titleId: 'modal-title',
        messageId: 'modal-message',
        iconId: 'modal-icon',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
      });
      modal.show({
        gameId: 'club_connect',
        puzzleNum: 142,
        won: false,
        outcome: 'loss',
        score: 1,
        maxScore: 5,
        lives: 3,
        solveTimeSec: 12,
        streak: 0,
        title: 'GAME OVER',
        message: 'Gave up',
      });
      const h2hEl = mEnv.doc.getElementById('fa-modal-h2h');
      assert.ok(h2hEl, `${cfg.lang}: H2H modal card must render`);
      assert.strictEqual(
        h2hEl.getAttribute('data-verdict'),
        'tie',
        `${cfg.lang}: double-loss H2H modal must have tie verdict`
      );
      assert.ok(
        h2hEl.innerHTML.toLowerCase().includes(cfg.tieText),
        `${cfg.lang}: H2H modal must display localized tie verdict`
      );
      assert.ok(
        h2hEl.innerHTML.includes(cfg.missed),
        `${cfg.lang}: H2H modal must display localized Missed label`
      );
      assert.ok(
        !h2hEl.innerHTML.includes('❤️'),
        `${cfg.lang}: H2H modal must omit remaining lives heart on double losses`
      );
    }

    console.log(
      '✓ 13. Double-loss ties (Give Up vs out-of-lives) & loss lives omission (EN/ES) verified'
    );
  }

  // ── 14. Challenge Back (#fa-challenge-back-btn) unified H2H share copy across EN/ES/PT,
  //        named/unnamed, tie-breakers, lower-is-better (club_connect), and solo opt-out ──
  {
    const envCodec = createEnv();

    // Named & unnamed verdicts across EN / ES / PT via #fa-challenge-back-btn
    const scenarios = [
      {
        lang: 'en',
        path: '/games/passport_fc_p88.html',
        gameId: 'passport_fc',
        challenger: {
          score: 10,
          maxScore: 10,
          lives: 3,
          outcome: 'win',
          name: 'Alex',
          rarityScore: 42,
        },
        player: { score: 10, maxScore: 10, lives: 3, won: true, outcome: 'win', rarityScore: 19 },
        expectedHeader: '⚽ Playmaker H2H · ',
        expectedVerdict: 'You beat Alex! (Won on Rarity)',
        expectedScores: 'You: 10/10 vs Alex: 10/10',
      },
      {
        lang: 'es',
        path: '/es/games/played_with_p55.html',
        gameId: 'played_with',
        challenger: { score: 5, maxScore: 5, lives: 3, outcome: 'win', name: '', solveTimeSec: 30 },
        player: { score: 5, maxScore: 5, lives: 3, won: true, outcome: 'win', solveTimeSec: 75 },
        expectedHeader: '⚽ Playmaker Duelo · ',
        expectedVerdict: '¡Te superaron! (Perdido por Tiempo)',
        expectedScores: 'Tú: 5/5 vs Amigo: 5/5',
      },
      {
        lang: 'pt',
        path: '/pt/games/club_connect_p42.html',
        gameId: 'club_connect',
        challenger: { score: 4, maxScore: 5, lives: 2, outcome: 'win', name: 'Ney' },
        player: { score: 2, maxScore: 5, lives: 4, won: true, outcome: 'win' },
        expectedHeader: '⚽ Playmaker Duelo · ',
        expectedVerdict: 'Você venceu Ney!',
        expectedScores: 'Você: 2/5 dicas vs Ney: 4/5 dicas',
      },
    ];

    for (const sc of scenarios) {
      const encoded = envCodec.FootyUI.encodeChallengePayload(sc.challenger);
      const mEnv = createEnv({
        url: `https://playmaker.best${sc.path}#c=${encoded}`,
        lang: sc.lang,
      });
      const modal = new mEnv.FootyUI.FootyModal({ modalId: 'result-modal' });
      modal.show({
        gameId: sc.gameId,
        puzzleNum: Number(sc.path.match(/_p(\d+)\.html/)[1]),
        ...sc.player,
        url: `https://playmaker.best${sc.path}`,
      });
      const backBtn = mEnv.doc.getElementById('fa-challenge-back-btn');
      assert.ok(backBtn, `${sc.lang}: #fa-challenge-back-btn must exist`);
      backBtn.onclick();
      assert.strictEqual(mEnv.clipboardWrites.length, 1, `${sc.lang}: Challenge Back must copy`);
      const text = mEnv.clipboardWrites[0];
      assert.ok(text.includes(sc.expectedHeader), `${sc.lang}: expected H2H header in:\n${text}`);
      assert.ok(text.includes(sc.expectedVerdict), `${sc.lang}: expected verdict in:\n${text}`);
      assert.ok(text.includes(sc.expectedScores), `${sc.lang}: expected scores in:\n${text}`);
      assert.ok(
        text.includes('#c='),
        `${sc.lang}: expected #c= counter-challenge link in:\n${text}`
      );

      // Verify explicit solo opt-out (h2h: false) never emits H2H copy even during active duel
      const solo = mEnv.FootyUI.buildShareText({
        gameId: sc.gameId,
        puzzleNum: Number(sc.path.match(/_p(\d+)\.html/)[1]),
        ...sc.player,
        url: `https://playmaker.best${sc.path}`,
        h2h: false,
      });
      assert.ok(
        !solo.includes('Playmaker H2H') && !solo.includes('Playmaker Duelo'),
        `${sc.lang}: h2h: false must fall back to solo copy`
      );
    }

    // Verify solo fallback when no H2H duel is active
    const soloEnv = createEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html',
      lang: 'en',
    });
    const soloText = soloEnv.FootyUI.buildShareText({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 9,
      maxScore: 10,
      lives: 4,
    });
    assert.ok(
      soloText.includes('⚽ Playmaker: Top Transfers #97') && !soloText.includes('Playmaker H2H'),
      'Without an active duel, buildShareText must emit standard solo copy'
    );

    console.log(
      '✓ 14. Challenge Back unified H2H share copy (EN/ES/PT, named/unnamed, tie-breakers, club_connect, solo opt-out) verified'
    );
  }
  console.log('ALL CHALLENGE LINK TESTS PASSED!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
