'use strict';

/**
 * Regression tests for the ESM lazy bootstrap coordinator (games/footy-ui.min.js),
 * delegated feedback/onboarding triggers, early-consent league guard, and
 * non-game shell compatibility (games/footy-shell.min.js).
 *
 * Each ESM scenario runs in an isolated Node child process so the shared
 * `./chunks/*.js` ESM module graph (runtimeState, lazy import caches) starts clean.
 */

const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

function createMockClassList(initial = '') {
  const set = new Set(String(initial).split(/\s+/).filter(Boolean));
  return {
    add(...cls) {
      cls.forEach((c) => c && set.add(c));
    },
    remove(...cls) {
      cls.forEach((c) => set.delete(c));
    },
    contains(c) {
      return set.has(c);
    },
    toggle(c, force) {
      if (force === undefined) {
        if (set.has(c)) {
          set.delete(c);
          return false;
        }
        set.add(c);
        return true;
      }
      if (force) set.add(c);
      else set.delete(c);
      return Boolean(force);
    },
    toString() {
      return Array.from(set).join(' ');
    },
  };
}

function createMockElement(tagName, attrs = {}) {
  const listeners = {};
  const attrMap = new Map();
  let _id = '';
  let _className = '';
  const el = {
    tagName: String(tagName || 'div').toUpperCase(),
    nodeType: 1,
    style: { setProperty() {} },
    dataset: {},
    children: [],
    parentNode: null,
    get parentElement() {
      return this.parentNode;
    },
    isConnected: true,
    value: '',
    textContent: '',
    _innerHTML: '',
    get innerHTML() {
      return this._innerHTML;
    },
    set innerHTML(val) {
      this._innerHTML = String(val);
      // Populate minimal nested elements for feedback modal querySelector('#fa-feedback-*')
      if (this.id === 'fa-feedback-modal') {
        this._subEls = {};
        const subIds = [
          'fa-feedback-title',
          'fa-feedback-subtitle',
          'fa-feedback-context-pill',
          'fa-feedback-report-bug-link',
          'fa-feedback-category',
          'fa-feedback-message',
          'fa-feedback-email',
          'fa-feedback-error',
          'fa-feedback-error-msg',
          'fa-feedback-retry',
          'fa-feedback-close',
          'fa-feedback-form',
          'fa-feedback-submit',
        ];
        for (const sid of subIds) {
          const child = createMockElement(sid.endsWith('category') ? 'select' : 'div', { id: sid });
          if (sid === 'fa-feedback-category') {
            child.options = [
              { value: 'Wrong / Missing Answer' },
              { value: 'Player / Transfer Data Error' },
              { value: 'Bug Report' },
              { value: 'Suggestion' },
              { value: 'General Contact' },
            ];
            child.value = 'Wrong / Missing Answer';
          }
          child.parentNode = this;
          this._subEls[sid] = child;
        }
      }
    },
    get id() {
      return _id;
    },
    set id(v) {
      _id = String(v || '');
      if (_id) attrMap.set('id', _id);
      else attrMap.delete('id');
    },
    get className() {
      return _className;
    },
    set className(v) {
      _className = String(v || '');
      this.classList = createMockClassList(_className);
    },
    classList: createMockClassList(''),
    setAttribute(k, v) {
      attrMap.set(k, String(v));
      if (k === 'id') _id = String(v);
      if (k === 'class') this.className = String(v);
    },
    getAttribute(k) {
      return attrMap.has(k) ? attrMap.get(k) : null;
    },
    hasAttribute(k) {
      return attrMap.has(k);
    },
    removeAttribute(k) {
      attrMap.delete(k);
    },
    appendChild(child) {
      if (child) {
        child.parentNode = this;
        this.children.push(child);
      }
      return child;
    },
    insertBefore(newNode, refNode) {
      if (!newNode) return newNode;
      newNode.parentNode = this;
      const idx = refNode ? this.children.indexOf(refNode) : -1;
      if (idx >= 0) this.children.splice(idx, 0, newNode);
      else this.children.push(newNode);
      return newNode;
    },
    remove() {
      if (this.parentNode && Array.isArray(this.parentNode.children)) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
      }
      this.parentNode = null;
    },
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    focus() {},
    addEventListener(type, fn) {
      (listeners[type] = listeners[type] || []).push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter((h) => h !== fn);
    },
    _listeners: listeners,
    matches(selector) {
      return selector
        .split(',')
        .map((s) => s.trim())
        .some((part) => {
          if (part.startsWith('#')) return this.id === part.slice(1);
          const attrMatch = part.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
          if (attrMatch) {
            const [, k, val] = attrMatch;
            return val === undefined ? this.hasAttribute(k) : this.getAttribute(k) === val;
          }
          return this.tagName.toLowerCase() === part.toLowerCase();
        });
    },
    closest(selector) {
      let cur = this;
      while (cur) {
        if (typeof cur.matches === 'function' && cur.matches(selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    querySelector(sel) {
      if (this._subEls && sel.startsWith('#')) {
        return this._subEls[sel.slice(1)] || null;
      }
      const stack = [...this.children];
      while (stack.length) {
        const node = stack.shift();
        if (node.matches?.(sel)) return node;
        if (node.children?.length) stack.push(...node.children);
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const stack = [...this.children];
      while (stack.length) {
        const node = stack.shift();
        if (node.matches?.(sel)) out.push(node);
        if (node.children?.length) stack.push(...node.children);
      }
      return out;
    },
  };
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  return el;
}

function createDomEnv({ url, consent = 'granted', htpSeen = true }) {
  const parsed = new URL(url);
  const store = {};
  if (consent) store.playmaker_cookie_consent = consent;
  if (htpSeen) store.footy_v2_top_scorers_htp_seen = '1';

  const storage = {
    get length() {
      return Object.keys(store).length;
    },
    key(i) {
      return Object.keys(store)[i] ?? null;
    },
    getItem(k) {
      return k in store ? store[k] : null;
    },
    setItem(k, v) {
      store[k] = String(v);
    },
    removeItem(k) {
      delete store[k];
    },
  };

  const docListeners = {};
  const body = createMockElement('body');
  const header = createMockElement('header');
  const main = createMockElement('main');
  const footer = createMockElement('footer');
  body.appendChild(header);
  body.appendChild(main);
  body.appendChild(footer);

  const htpBtn = createMockElement('button', { id: 'how-to-play-btn', type: 'button' });
  const htpIcon = createMockElement('svg');
  htpBtn.appendChild(htpIcon);
  let syntheticHtpClickCount = 0;
  htpBtn.click = () => {
    syntheticHtpClickCount += 1;
    dispatchClick(htpBtn);
  };
  header.appendChild(htpBtn);

  const headerFeedbackBtn = createMockElement('button', {
    type: 'button',
    'data-action': 'open-feedback',
  });
  const headerFeedbackIcon = createMockElement('svg');
  headerFeedbackBtn.appendChild(headerFeedbackIcon);
  header.appendChild(headerFeedbackBtn);

  const htpModal = createMockElement('div', {
    id: 'how-to-play-modal',
    class: 'hidden',
  });
  body.appendChild(htpModal);

  const findById = (root, id) => {
    if (root.id === id) return root;
    if (root._subEls && root._subEls[id]) return root._subEls[id];
    for (const ch of root.children || []) {
      const hit = findById(ch, id);
      if (hit) return hit;
    }
    return null;
  };

  const doc = {
    readyState: 'loading',
    documentElement: createMockElement('html', { lang: 'en' }),
    head: createMockElement('head'),
    body,
    scripts: [],
    currentScript: null,
    activeElement: null,
    addEventListener(type, fn) {
      (docListeners[type] = docListeners[type] || []).push(fn);
    },
    removeEventListener(type, fn) {
      if (!docListeners[type]) return;
      docListeners[type] = docListeners[type].filter((h) => h !== fn);
    },
    getElementById(id) {
      return findById(body, id);
    },
    querySelector(sel) {
      return body.querySelector(sel);
    },
    querySelectorAll(sel) {
      return body.querySelectorAll(sel);
    },
    createElement(tag) {
      return createMockElement(tag);
    },
  };

  function dispatchClick(targetEl) {
    let defaultPrevented = false;
    const evt = {
      target: targetEl,
      currentTarget: targetEl,
      preventDefault() {
        defaultPrevented = true;
      },
      stopPropagation() {},
      get defaultPrevented() {
        return defaultPrevented;
      },
    };
    // Bubble from targetEl up to body, then document
    let cur = targetEl;
    while (cur) {
      for (const fn of [...(cur._listeners?.click || [])]) {
        evt.currentTarget = cur;
        fn(evt);
      }
      cur = cur.parentNode;
    }
    for (const fn of [...(docListeners.click || [])]) {
      evt.currentTarget = doc;
      fn(evt);
    }
    return evt;
  }

  const trackedEvents = [];
  const fetchMock = async (_url, opts) => {
    if (opts?.body) {
      try {
        const parsedBody = JSON.parse(opts.body);
        if (
          parsedBody &&
          parsedBody.type === 'analytics_batch' &&
          Array.isArray(parsedBody.events)
        ) {
          trackedEvents.push(...parsedBody.events);
        } else if (parsedBody && parsedBody.type === 'event') {
          trackedEvents.push(parsedBody);
        }
      } catch (_) {}
    }
    return { ok: true, text: async () => JSON.stringify({ status: 'success' }) };
  };

  const gtagCalls = [];
  const winListeners = {};
  const win = {
    document: doc,
    localStorage: storage,
    sessionStorage: storage,
    location: {
      hostname: parsed.hostname,
      pathname: parsed.pathname,
      search: parsed.search,
      hash: parsed.hash,
      origin: parsed.origin,
      href: parsed.href,
    },
    navigator: { language: 'en-US', userAgent: 'node-test' },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener(type, fn, opts) {
      (winListeners[type] = winListeners[type] || []).push({ fn, opts });
    },
    removeEventListener(type, fn) {
      if (!winListeners[type]) return;
      winListeners[type] = winListeners[type].filter((entry) => entry.fn !== fn);
    },
    requestAnimationFrame: (cb) => setTimeout(cb, 0),
    fetch: fetchMock,
    gtag: (...args) => gtagCalls.push(args),
    GAME_ID: 'top_scorers',
    PUZZLE_NUMBER: 42,
    PUZZLE_ID: 42,
  };
  win.window = win;
  win.self = win;
  win.globalThis = win;

  const dispatchWindowEvent = (type, evt = {}) => {
    for (const entry of [...(winListeners[type] || [])]) {
      entry.fn(evt);
      if (entry.opts?.once) {
        win.removeEventListener(type, entry.fn);
      }
    }
  };

  const fireDomReady = () => {
    doc.readyState = 'complete';
    for (const fn of [...(docListeners.DOMContentLoaded || [])]) {
      fn();
    }
  };

  return {
    win,
    winListeners,
    doc,
    body,
    header,
    htpBtn,
    htpIcon,
    htpModal,
    headerFeedbackBtn,
    headerFeedbackIcon,
    trackedEvents,
    gtagCalls,
    dispatchClick,
    dispatchWindowEvent,
    fireDomReady,
    getSyntheticHtpClickCount: () => syntheticHtpClickCount,
  };
}

function attachGlobals(env) {
  globalThis.window = env.win;
  globalThis.document = env.doc;
  globalThis.localStorage = env.win.localStorage;
  globalThis.sessionStorage = env.win.sessionStorage;
  globalThis.location = env.win.location;
  globalThis.matchMedia = env.win.matchMedia;
  globalThis.addEventListener = env.win.addEventListener;
  globalThis.removeEventListener = env.win.removeEventListener;
  globalThis.requestAnimationFrame = env.win.requestAnimationFrame;
  globalThis.fetch = env.win.fetch;
  globalThis.gtag = env.win.gtag;
  Object.defineProperty(globalThis, 'navigator', {
    value: env.win.navigator,
    configurable: true,
    writable: true,
  });
  for (const prop of ['FootyUI', 'FootyConsent']) {
    Object.defineProperty(globalThis, prop, {
      get: () => env.win[prop],
      set: (val) => {
        env.win[prop] = val;
      },
      configurable: true,
    });
  }
}

async function flushMicrotasks(ticks = 6) {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
  await new Promise((r) => setTimeout(r, 15));
  globalThis.window?.FootyUI?.flushAnalyticsBatch?.();
}

async function runScenario(name) {
  const esmEntryUrl = pathToFileURL(path.join(ROOT, 'games', 'footy-ui.min.js')).href;

  if (name === 'header-feedback-first-click') {
    const env = createDomEnv({
      url: 'https://playmaker.best/games/top_scorers.html',
      consent: 'granted',
    });
    attachGlobals(env);
    await import(esmEntryUrl);
    env.fireDomReady();

    // First click on inner icon of header [data-action="open-feedback"] before feedback.js loads
    const evt = env.dispatchClick(env.headerFeedbackIcon);
    await flushMicrotasks();

    assert.strictEqual(
      evt.defaultPrevented,
      true,
      'Header open-feedback click must preventDefault'
    );
    const modal = env.doc.getElementById('fa-feedback-modal');
    assert.ok(modal, 'Clicking header [data-action="open-feedback"] must mount #fa-feedback-modal');
    assert.strictEqual(
      modal.classList.contains('hidden'),
      false,
      '#fa-feedback-modal must be visible after first header button click'
    );
    const openEvents = env.trackedEvents.filter((e) => e.eventName === 'feedback_open');
    assert.strictEqual(
      openEvents.length,
      1,
      `Expected exactly 1 feedback_open event on first header click, got ${openEvents.length}`
    );

    // Dynamically inserted [data-action="open-feedback"] with custom category
    const dynBtn = createMockElement('button', {
      type: 'button',
      'data-action': 'open-feedback',
      'data-feedback-category': 'Bug Report',
    });
    env.body.appendChild(dynBtn);
    env.dispatchClick(dynBtn);
    await flushMicrotasks();

    const categoryEl = modal.querySelector('#fa-feedback-category');
    assert.strictEqual(
      categoryEl.value,
      'Bug Report',
      'Dynamically inserted trigger must apply data-feedback-category'
    );
    assert.strictEqual(
      env.trackedEvents.filter((e) => e.eventName === 'feedback_open').length,
      2,
      'Dynamically inserted trigger must emit exactly 1 additional feedback_open event'
    );
    return;
  }

  if (name === 'programmatic-open-feedback-then-manual-clicks') {
    const env = createDomEnv({
      url: 'https://playmaker.best/games/top_scorers.html',
      consent: 'granted',
    });
    attachGlobals(env);
    await import(esmEntryUrl);
    env.fireDomReady();

    // Programmatic openFeedback (e.g. from VAR toast)
    await env.win.FootyUI.openFeedback({
      category: 'Wrong / Missing Answer',
      guess: 'Messi',
      gameId: 'top_scorers',
    });
    await flushMicrotasks();
    assert.strictEqual(
      env.trackedEvents.filter((e) => e.eventName === 'feedback_open').length,
      1,
      'Programmatic openFeedback must emit 1 feedback_open event'
    );

    // Manual click on #fa-feedback-btn
    const footerBtn = env.doc.getElementById('fa-feedback-btn');
    assert.ok(footerBtn, '#fa-feedback-btn must be mounted');
    env.dispatchClick(footerBtn);
    await flushMicrotasks();
    assert.strictEqual(
      env.trackedEvents.filter((e) => e.eventName === 'feedback_open').length,
      2,
      'Manual click on #fa-feedback-btn after programmatic openFeedback must emit exactly 1 event'
    );

    // Manual click on header [data-action="open-feedback"]
    env.dispatchClick(env.headerFeedbackBtn);
    await flushMicrotasks();
    assert.strictEqual(
      env.trackedEvents.filter((e) => e.eventName === 'feedback_open').length,
      3,
      'Manual click on header [data-action="open-feedback"] after programmatic openFeedback must emit exactly 1 event'
    );
    return;
  }

  if (name === 'htp-first-click-and-no-synthetic-click') {
    const env = createDomEnv({
      url: 'https://playmaker.best/games/top_scorers.html',
      consent: 'granted',
      htpSeen: false,
    });
    attachGlobals(env);
    await import(esmEntryUrl);
    env.fireDomReady();
    await flushMicrotasks();

    assert.strictEqual(
      env.win.FootyUI.shouldAutoOpenHowToPlay('top_scorers'),
      false,
      'ESM FootyUI.shouldAutoOpenHowToPlay must return false'
    );
    assert.strictEqual(
      env.htpModal.classList.contains('hidden'),
      true,
      'Fresh first visit must keep #how-to-play-modal hidden'
    );
    assert.strictEqual(
      Boolean(env.htpModal.dataset.htp),
      false,
      'Fresh first visit must NOT eagerly load onboarding.js during boot'
    );
    assert.strictEqual(
      env.htpBtn.classList.contains('fa-htp-cue-active'),
      true,
      'Fresh first visit must mark #how-to-play-btn with .fa-htp-cue-active'
    );

    env.dispatchClick(env.htpIcon);
    await flushMicrotasks();

    assert.strictEqual(
      env.htpBtn.classList.contains('fa-htp-cue-active'),
      false,
      'Clicking #how-to-play-btn must clear .fa-htp-cue-active'
    );
    assert.strictEqual(
      env.htpModal.classList.contains('hidden'),
      false,
      '#how-to-play-modal must open on first click'
    );
    assert.strictEqual(
      env.trackedEvents.filter((e) => e.eventName === 'how_to_play_open').length,
      1,
      'First click on #how-to-play-btn must emit exactly 1 how_to_play_open event'
    );
    assert.strictEqual(
      env.getSyntheticHtpClickCount(),
      0,
      'Delegated coordinator must open How-To-Play directly without synthetic htpBtn.click()'
    );
    return;
  }

  if (name === 'programmatic-init-htp-then-manual-click') {
    const env = createDomEnv({
      url: 'https://playmaker.best/games/top_scorers.html',
      consent: 'granted',
      htpSeen: true,
    });
    attachGlobals(env);
    await import(esmEntryUrl);
    env.fireDomReady();

    // Programmatic initHowToPlay (e.g. from League Mode hydration)
    await env.win.FootyUI.initHowToPlay();
    await flushMicrotasks();
    assert.strictEqual(
      env.trackedEvents.filter((e) => e.eventName === 'how_to_play_open').length,
      0,
      'initHowToPlay with htpSeen=1 must not emit how_to_play_open'
    );

    // Subsequent manual click on #how-to-play-btn must emit exactly 1 event
    env.dispatchClick(env.htpBtn);
    await flushMicrotasks();
    assert.strictEqual(
      env.htpModal.classList.contains('hidden'),
      false,
      '#how-to-play-modal must open on manual click after programmatic initHowToPlay'
    );
    assert.strictEqual(
      env.trackedEvents.filter((e) => e.eventName === 'how_to_play_open').length,
      1,
      'Manual click after programmatic initHowToPlay must emit exactly 1 how_to_play_open event'
    );
    assert.strictEqual(
      env.getSyntheticHtpClickCount(),
      0,
      'No synthetic htpBtn.click() must occur'
    );
    return;
  }

  if (name === 'early-consent-before-league-script-loads-hydration') {
    const env = createDomEnv({
      url: 'https://playmaker.best/games/top_scorers.html?league=premier-league',
      consent: null,
      htpSeen: true,
    });
    // Simulate footy-permalink.js having registered hasPendingLeagueParam while footy-league-mode.min.js is still downloading
    env.win.FootyUI = {
      hasPendingLeagueParam: () => true,
    };
    attachGlobals(env);
    await import(esmEntryUrl);
    env.fireDomReady();

    assert.strictEqual(
      env.trackedEvents.filter((e) => e.eventName === 'page_view').length,
      0,
      'No page_view should fire before consent on pending league route'
    );

    // Visitor accepts cookies BEFORE window.FootyLeagueMode finishes downloading
    assert.strictEqual(env.win.FootyLeagueMode, undefined);
    env.win.FootyConsent.setConsent('granted');
    await flushMicrotasks();

    assert.strictEqual(
      env.trackedEvents.filter((e) => e.eventName === 'page_view').length,
      0,
      'Early setConsent(granted) while footy-league-mode.min.js is downloading must NOT emit premature daily page_view'
    );

    // League Mode finishes downloading and hydrates the league pack
    env.win.FootyLeagueMode = {
      pendingLoad: false,
      active: { slug: 'premier-league', gameId: 'top_scorers' },
    };
    env.win.FootyUI.trackEvent('page_view', {
      puzzleNum: 1,
      puzzleId: 'pl-1',
      league_id: 'premier-league',
    });
    await flushMicrotasks();

    const pvs = env.trackedEvents.filter((e) => e.eventName === 'page_view');
    assert.strictEqual(
      pvs.length,
      1,
      'Hydrated League Mode must emit exactly 1 league page_view after early consent'
    );
    assert.strictEqual(pvs[0].league_id, 'premier-league');
    return;
  }

  if (name === 'early-consent-before-league-script-loads-fallback') {
    const env = createDomEnv({
      url: 'https://playmaker.best/games/top_scorers.html?league=premier-league',
      consent: null,
      htpSeen: true,
    });
    let leaguePending = true;
    env.win.FootyUI = {
      hasPendingLeagueParam: () => leaguePending,
    };
    attachGlobals(env);
    await import(esmEntryUrl);
    env.fireDomReady();

    // Accept cookies while league script is still downloading
    env.win.FootyConsent.setConsent('granted');
    await flushMicrotasks();
    assert.strictEqual(
      env.trackedEvents.filter((e) => e.eventName === 'page_view').length,
      0,
      'Early consent must defer daily page_view while league script download is in flight'
    );

    // Simulate footy-permalink.js fallbackDailyAfterLeagueLoadError on script failure
    leaguePending = false;
    env.win.FootyUI.trackEvent('page_view', { league_id: '' });
    await flushMicrotasks();

    const pvs = env.trackedEvents.filter((e) => e.eventName === 'page_view');
    assert.strictEqual(
      pvs.length,
      1,
      'Fallback after league script failure must emit exactly 1 daily page_view'
    );
    assert.strictEqual(pvs[0].league_id || '', '');
    return;
  }

  if (name === 'shell-eager-feedback-bindings') {
    const env = createDomEnv({
      url: 'https://playmaker.best/',
      consent: 'granted',
    });
    attachGlobals(env);
    const shellEsmUrl = pathToFileURL(path.join(ROOT, 'games', 'footy-shell.min.js')).href;
    await import(shellEsmUrl);
    env.fireDomReady();

    const footerBtn = env.doc.getElementById('fa-feedback-btn');
    assert.ok(footerBtn, 'footy-shell.min.js must mount #fa-feedback-btn on DOMContentLoaded');
    assert.strictEqual(
      env.doc.getElementById('fa-feedback-modal'),
      null,
      'footy-shell.min.js must not eagerly mount #fa-feedback-modal before user interaction'
    );
    const settingsBtn = env.doc.getElementById('fa-settings-btn');
    assert.ok(settingsBtn, 'footy-shell.min.js must mount #fa-settings-btn on DOMContentLoaded');
    assert.strictEqual(
      env.doc.getElementById('fa-settings-modal'),
      null,
      'footy-shell.min.js must not eagerly mount #fa-settings-modal before user interaction'
    );

    env.dispatchClick(footerBtn);
    await flushMicrotasks();
    assert.ok(
      env.doc.getElementById('fa-feedback-modal'),
      'Clicking #fa-feedback-btn must lazily load and mount #fa-feedback-modal'
    );
    assert.strictEqual(
      env.trackedEvents.filter((e) => e.eventName === 'feedback_open').length,
      1,
      'footy-shell.min.js #fa-feedback-btn click must emit 1 feedback_open event'
    );

    env.dispatchClick(env.headerFeedbackBtn);
    await flushMicrotasks();
    assert.strictEqual(
      env.trackedEvents.filter((e) => e.eventName === 'feedback_open').length,
      2,
      'footy-shell.min.js [data-action="open-feedback"] click must emit 1 feedback_open event'
    );

    env.dispatchClick(settingsBtn);
    await flushMicrotasks();
    const settingsModal = env.doc.getElementById('fa-settings-modal');
    assert.ok(
      settingsModal,
      'Clicking #fa-settings-btn must lazily load and mount #fa-settings-modal'
    );
    assert.strictEqual(
      settingsModal.classList.contains('hidden'),
      false,
      '#fa-settings-modal must be visible after clicking #fa-settings-btn'
    );
    return;
  }

  if (
    name === 'shell-buffers-early-beforeinstallprompt' ||
    name === 'ui-buffers-early-beforeinstallprompt'
  ) {
    const isShell = name === 'shell-buffers-early-beforeinstallprompt';
    const env = createDomEnv({
      url: isShell ? 'https://playmaker.best/' : 'https://playmaker.best/games/top_scorers.html',
      consent: 'granted',
    });
    attachGlobals(env);
    const entryFile = isShell ? 'footy-shell.min.js' : 'footy-ui.min.js';
    await import(pathToFileURL(path.join(ROOT, 'games', entryFile)).href);

    // Module evaluation must synchronously register a beforeinstallprompt buffer listener
    assert.strictEqual(
      (env.winListeners.beforeinstallprompt || []).length,
      1,
      `${entryFile} must register 1 synchronous beforeinstallprompt buffer listener at module evaluation`
    );

    let prevented = 0;
    let promptCalls = 0;
    env.dispatchWindowEvent('beforeinstallprompt', {
      preventDefault() {
        prevented += 1;
      },
      prompt() {
        promptCalls += 1;
      },
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    assert.strictEqual(
      prevented,
      1,
      `${entryFile} buffer must call preventDefault() synchronously`
    );
    assert.strictEqual(
      env.doc.getElementById('fa-pwa-banner-wrap'),
      null,
      'Banner must not render before lazy pwa.js resolves'
    );

    // Clean first visit: DOMContentLoaded must keep banner deferred while keeping prompt buffered
    env.fireDomReady();
    await flushMicrotasks();

    assert.strictEqual(
      env.doc.getElementById('fa-pwa-banner-wrap'),
      null,
      `${entryFile}: clean first visit must defer #fa-pwa-banner-wrap until 1 puzzle or 2nd UTC day`
    );

    // Unlock eligibility via prior UTC day and trigger lazy pwa handoff
    env.win.localStorage.setItem('playmaker_pwa_first_visit_utc', '2020-01-01');
    await env.win.FootyUI.initPWAInstall(true);
    await flushMicrotasks();

    assert.ok(
      env.doc.getElementById('fa-pwa-banner-wrap'),
      `${entryFile}: buffered beforeinstallprompt must render #fa-pwa-banner-wrap once eligible`
    );
    assert.strictEqual(
      (env.winListeners.beforeinstallprompt || []).length,
      1,
      `${entryFile}: must have exactly 1 beforeinstallprompt listener after pwa.js handoff (no duplicates)`
    );

    // Dispatching a second live beforeinstallprompt must not fire duplicate handlers
    let postPrevented = 0;
    env.dispatchWindowEvent('beforeinstallprompt', {
      preventDefault() {
        postPrevented += 1;
      },
      prompt() {},
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    assert.strictEqual(
      postPrevented,
      1,
      `${entryFile}: live beforeinstallprompt after handoff must fire once`
    );
    assert.strictEqual(promptCalls, 0);
    return;
  }

  if (name === 'shell-offline-modal-i18n-load') {
    const env = createDomEnv({
      url: 'https://playmaker.best/es/about.html',
      consent: 'granted',
    });
    env.doc.documentElement.lang = 'es';
    const injectedScripts = [];
    const cacheChecks = [];
    let isCachedInStorage = false;
    let simulateScriptSuccess = false;
    const origAppend = env.doc.head.appendChild.bind(env.doc.head);
    env.doc.head.appendChild = (el) => {
      origAppend(el);
      if (el && el.tagName === 'SCRIPT' && el.src) {
        injectedScripts.push(el.src);
        Promise.resolve().then(() => {
          if (simulateScriptSuccess) {
            env.win.FootyI18n.TRANSLATIONS.es.feedback_submit_btn = 'Enviar';
            env.win.FootyI18n.TRANSLATIONS.es.settings_subtitle = 'PREFERENCIAS DE PANTALLA';
            el.onload && el.onload();
          } else {
            el.onerror && el.onerror();
          }
        });
      }
      return el;
    };
    const origQuerySelector = env.doc.querySelector.bind(env.doc);
    env.doc.querySelector = (sel) => {
      if (sel === 'script[src*="i18n-shell."]') {
        return { getAttribute: () => '../games/footy-i18n-shell.es.min.js?v=174' };
      }
      return origQuerySelector(sel);
    };
    env.win.FootyI18n = {
      TRANSLATIONS: { es: { settings_title: 'Ajustes' } },
      t(key, fb) {
        return env.win.FootyI18n.TRANSLATIONS.es[key] || fb;
      },
    };
    attachGlobals(env);
    globalThis.HTMLScriptElement = function HTMLScriptElement() {};
    globalThis.caches = {
      async match(req) {
        cacheChecks.push(req);
        return isCachedInStorage ? { status: 200 } : undefined;
      },
    };
    Object.defineProperty(globalThis.navigator, 'onLine', {
      configurable: true,
      get: () => false,
    });

    const shellEsmUrl = pathToFileURL(path.join(ROOT, 'games', 'footy-shell.min.js')).href;
    await import(shellEsmUrl);
    env.fireDomReady();

    const settingsBtn = env.doc.getElementById('fa-settings-btn');
    assert.ok(settingsBtn, 'footy-shell.min.js must mount #fa-settings-btn');

    // 1. Offline cache miss: must check Cache Storage and skip script injection (avoiding HTTP 503 console error)
    env.dispatchClick(settingsBtn);
    await flushMicrotasks();
    assert.strictEqual(
      cacheChecks.length,
      1,
      'Offline _ensureI18n must check caches.match() before injecting modal i18n script'
    );
    assert.strictEqual(
      cacheChecks[0],
      '../games/footy-i18n-modals.es.min.js?v=174',
      `Expected caches.match() URL to mirror shell version, got ${cacheChecks[0]}`
    );
    assert.strictEqual(
      injectedScripts.length,
      0,
      'Offline _ensureI18n must NOT inject modal i18n script when caches.match() misses'
    );
    const settingsModal = env.doc.getElementById('fa-settings-modal');
    assert.ok(settingsModal, 'Settings modal must still open on offline modal i18n cache miss');

    // 2. Offline cache hit whose script load fails: must attempt load without blocking and allow _once retry
    isCachedInStorage = true;
    env.dispatchClick(settingsBtn);
    await flushMicrotasks();
    assert.strictEqual(
      injectedScripts.length,
      1,
      'Offline _ensureI18n must inject footy-i18n-modals.es.min.js when caches.match() hits'
    );
    assert.strictEqual(
      injectedScripts[0],
      '../games/footy-i18n-modals.es.min.js?v=174',
      `Expected modal i18n script src to mirror shell version, got ${injectedScripts[0]}`
    );

    // 3. Subsequent open with cache hit + script load success while still offline: _once cleared the failed promise and retries
    simulateScriptSuccess = true;
    env.dispatchClick(settingsBtn);
    await flushMicrotasks();
    assert.strictEqual(
      injectedScripts.length,
      2,
      'Failed offline _loadModals promise must be cleared by _once and retried on subsequent open'
    );
    assert.strictEqual(
      env.win.FootyI18n.TRANSLATIONS.es.feedback_submit_btn,
      'Enviar',
      'Retried offline modal i18n load must hydrate modal translations'
    );
    return;
  }

  throw new Error(`Unknown scenario: ${name}`);
}

const scenarioIdx = process.argv.indexOf('--scenario');
if (scenarioIdx !== -1) {
  const scenarioName = process.argv[scenarioIdx + 1];
  runScenario(scenarioName).catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  const scenarios = [
    'header-feedback-first-click',
    'programmatic-open-feedback-then-manual-clicks',
    'htp-first-click-and-no-synthetic-click',
    'programmatic-init-htp-then-manual-click',
    'early-consent-before-league-script-loads-hydration',
    'early-consent-before-league-script-loads-fallback',
    'shell-eager-feedback-bindings',
    'shell-buffers-early-beforeinstallprompt',
    'ui-buffers-early-beforeinstallprompt',
    'shell-offline-modal-i18n-load',
  ];
  for (const s of scenarios) {
    const res = spawnSync(process.execPath, [__filename, '--scenario', s], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    if (res.status !== 0) {
      console.error(`FAIL [${s}]:\n${res.stdout}\n${res.stderr}`);
      process.exit(res.status || 1);
    }
    console.log(`  ✓ ${s}`);
  }
  console.log(`✓ All ${scenarios.length} ESM lazy bootstrap & league guard tests passed.`);
}
