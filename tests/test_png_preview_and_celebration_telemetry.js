/**
 * tests/test_png_preview_and_celebration_telemetry.js
 * Deterministic offline Node VM unit tests for:
 *  1. Inline PNG preview lifecycle telemetry (png_preview_open, png_preview_close, png_preview_error)
 *  2. Entry-source propagation (#modal-image-btn vs .fa-png-ready-badge)
 *  3. Save PNG vs Share Image disambiguation on desktop fallback (png_preview_save_btn vs png_preview_share_btn)
 *     and backward-compatible direct shareImage() calls
 *  4. Deduplicated daily_sweep_completed telemetry (decoupled from skipConfetti, storage + in-memory fallback,
 *     suppressed on isRestore, archive, league, and Pass and Play)
 *  5. Deduplicated streak_milestone_reached telemetry for per_game and arcade scopes
 *  6. PROTECTED_PRE_CONSENT_EVENTS retention for daily_sweep_completed and streak_milestone_reached under overflow
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const REPO_ROOT = path.resolve(__dirname, '..');
const FOOTY_I18N_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-i18n.js'), 'utf8');
const FOOTY_UI_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');

function createDomElement(tagName = 'DIV', id = '', registry = null) {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  let innerHtmlValue = '';
  const el = {
    tagName: tagName.toUpperCase(),
    id,
    disabled: false,
    _className: '',
    get className() {
      return this._className || Array.from(classes).join(' ');
    },
    set className(val) {
      this._className = String(val || '');
      classes.clear();
      this._className
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    get innerHTML() {
      return innerHtmlValue;
    },
    set innerHTML(val) {
      innerHtmlValue = String(val || '');
      // Parse minimal child controls referenced by modal PNG preview tests
      if (this.id === 'fa-png-preview-sheet' && innerHtmlValue.includes('fa-png-close-btn')) {
        this.children = [];
        const closeBtn = createDomElement('BUTTON', 'fa-png-close-btn', registry);
        const stage = createDomElement('DIV', 'fa-png-preview-stage', registry);
        const saveBtn = createDomElement('BUTTON', 'fa-png-save-btn', registry);
        saveBtn.disabled = true;
        const shareBtn = createDomElement('BUTTON', 'fa-png-share-btn', registry);
        shareBtn.disabled = true;
        this.appendChild(closeBtn);
        this.appendChild(stage);
        this.appendChild(saveBtn);
        this.appendChild(shareBtn);
      } else if (
        this.id === 'modal-emoji-preview' &&
        innerHtmlValue.includes('fa-png-ready-badge')
      ) {
        this.children = [];
        const body = createDomElement('DIV', '', registry);
        body.className = 'fa-emoji-preview-body';
        if (innerHtmlValue.includes('fa-emoji-preview-share')) {
          const shareBtn = createDomElement('BUTTON', '', registry);
          shareBtn.className = 'fa-emoji-preview-share';
          body.appendChild(shareBtn);
        }
        const badgeBtn = createDomElement('BUTTON', '', registry);
        badgeBtn.className = 'fa-png-ready-badge';
        body.appendChild(badgeBtn);
        this.appendChild(body);
      }
    },
    textContent: '',
    href: '',
    style: { setProperty: () => {} },
    dataset: {},
    children: [],
    parentElement: null,
    parentNode: null,
    get firstChild() {
      return this.children[0] || null;
    },
    get firstElementChild() {
      return this.children[0] || null;
    },
    get nextSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 && idx + 1 < this.parentElement.children.length
        ? this.parentElement.children[idx + 1]
        : null;
    },
    classList: {
      add: (...cls) => {
        cls.forEach((c) => classes.add(c));
        el._className = Array.from(classes).join(' ');
      },
      remove: (...cls) => {
        cls.forEach((c) => classes.delete(c));
        el._className = Array.from(classes).join(' ');
      },
      toggle: (c, force) => {
        const shouldAdd = force !== undefined ? Boolean(force) : !classes.has(c);
        if (shouldAdd) classes.add(c);
        else classes.delete(c);
        el._className = Array.from(classes).join(' ');
        return shouldAdd;
      },
      contains: (c) => classes.has(c),
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
      if (k === 'id') {
        this.id = String(v);
        if (registry) registry.set(this.id, this);
      }
    },
    getAttribute(k) {
      if (k === 'id') return this.id || null;
      return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
    },
    hasAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k);
    },
    removeAttribute(k) {
      delete attrs[k];
    },
    appendChild(child) {
      if (child) {
        if (child.id && registry) registry.set(child.id, child);
        child.parentElement = this;
        child.parentNode = this;
        this.children.push(child);
      }
      return child;
    },
    insertBefore(newNode, refNode) {
      if (!newNode) return newNode;
      if (newNode.id && registry) registry.set(newNode.id, newNode);
      newNode.parentElement = this;
      newNode.parentNode = this;
      const idx = refNode ? this.children.indexOf(refNode) : -1;
      if (idx >= 0) this.children.splice(idx, 0, newNode);
      else this.children.push(newNode);
      return newNode;
    },
    remove() {
      if (this.id && registry && registry.get(this.id) === this) {
        registry.delete(this.id);
      }
      if (this.parentElement) {
        this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
        this.parentElement = null;
        this.parentNode = null;
      }
    },
    focus() {},
    scrollIntoView() {},
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter((h) => h !== fn);
    },
    querySelector(sel) {
      if (!sel) return null;
      const idMatch = sel.match(/^#([A-Za-z0-9_-]+)$/);
      if (idMatch) {
        const targetId = idMatch[1];
        for (const c of this.children) {
          if (c.id === targetId) return c;
          const deep = c.querySelector(sel);
          if (deep) return deep;
        }
        return null;
      }
      if (sel.startsWith('.')) {
        const cls = sel.slice(1);
        for (const c of this.children) {
          if (c.classList.contains(cls)) return c;
          const deep = c.querySelector(sel);
          if (deep) return deep;
        }
      }
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
  if (id && registry) registry.set(id, el);
  return el;
}

function createMockCanvasFactory() {
  const factory = (w, h) => {
    const noop = () => {};
    const ctx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      save: noop,
      restore: noop,
      beginPath: noop,
      closePath: noop,
      moveTo: noop,
      lineTo: noop,
      quadraticCurveTo: noop,
      arc: noop,
      fill: noop,
      stroke: noop,
      fillRect: noop,
      strokeRect: noop,
      fillText: noop,
      measureText: (t) => ({ width: String(t).length * 10 }),
      createLinearGradient: () => ({ addColorStop: noop }),
      createRadialGradient: () => ({ addColorStop: noop }),
    };
    return {
      width: w || 1080,
      height: h || 1080,
      getContext: (type) => (type === '2d' ? ctx : null),
      toDataURL: () => 'data:image/png;base64,iVBORw0KGgo=',
      toBlob: (cb, mime) => cb({ size: 2048, type: mime || 'image/png', _mockPng: true }),
    };
  };
  return factory;
}

function createEnv({
  url = 'https://playmaker.best/games/top_transfers.html',
  consent = 'granted',
  initialLocalStorage = {},
  throwingLocalStorage = false,
  leagueActive = null,
  passAndPlayActive = false,
  isBackInTime = undefined,
} = {}) {
  const parsed = new URL(url);
  const isEs = parsed.pathname === '/es' || parsed.pathname.startsWith('/es/');
  const store = { ...initialLocalStorage };
  if (consent !== null) {
    store.playmaker_cookie_consent = consent;
  }
  const sessStore = {};
  const byId = new Map();
  const webhookEvents = [];
  const gtagCalls = [];
  let fakeNow = 1_700_000_000_000;

  const mk = (tag, id = '') => createDomElement(tag, id, byId);

  const modal = mk('DIV', 'result-modal');
  modal.classList.add('hidden');
  const modalCard = mk('DIV', '');
  modalCard.className = 'fa-modal-card';
  modal.appendChild(modalCard);

  const modalIcon = mk('SPAN', 'modal-icon');
  const modalTitle = mk('H2', 'modal-title');
  const modalMsg = mk('P', 'modal-message');
  const statsBox = mk('DIV', '');
  const modalScore = mk('SPAN', 'modal-score');
  const modalStreak = mk('SPAN', 'modal-streak');
  statsBox.appendChild(modalScore);
  statsBox.appendChild(modalStreak);

  const actionGroup = mk('DIV', '');
  actionGroup.className = 'flex gap-3 pt-1';
  const shareBtn = mk('BUTTON', 'modal-share-btn');
  const closeBtn2 = mk('BUTTON', 'modal-close-btn2');
  actionGroup.appendChild(shareBtn);
  actionGroup.appendChild(closeBtn2);

  modalCard.appendChild(modalIcon);
  modalCard.appendChild(modalTitle);
  modalCard.appendChild(modalMsg);
  modalCard.appendChild(statsBox);
  modalCard.appendChild(actionGroup);

  const body = mk('BODY', '');
  body.appendChild(modal);
  const head = mk('HEAD', '');

  const localStorage = throwingLocalStorage
    ? {
        getItem: () => {
          throw new Error('SecurityError');
        },
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
        removeItem: () => {
          throw new Error('SecurityError');
        },
      }
    : {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
        setItem: (k, v) => {
          store[k] = String(v);
        },
        removeItem: (k) => {
          delete store[k];
        },
      };

  const sessionStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(sessStore, k) ? sessStore[k] : null),
    setItem: (k, v) => {
      sessStore[k] = String(v);
    },
    removeItem: (k) => {
      delete sessStore[k];
    },
  };

  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(fakeNow);
      else super(...args);
    }
    static now() {
      return fakeNow;
    }
  }

  const mockFetch = (fetchUrl, fetchOpts) => {
    const parsedBody = fetchOpts?.body ? JSON.parse(fetchOpts.body) : null;
    if (parsedBody?.type === 'analytics_batch' && Array.isArray(parsedBody.events)) {
      webhookEvents.push(...parsedBody.events);
    } else if (parsedBody) {
      webhookEvents.push(parsedBody);
    }
    return Promise.resolve({
      ok: true,
      text: () => Promise.resolve(JSON.stringify({ status: 'success' })),
      json: () => Promise.resolve({ status: 'success' }),
    });
  };

  const doc = {
    readyState: 'loading',
    visibilityState: 'visible',
    referrer: '',
    documentElement: {
      lang: isEs ? 'es' : 'en',
      style: { setProperty: () => {} },
    },
    head,
    body,
    createElement: (tag) => mk(tag, ''),
    getElementById: (id) => byId.get(id) || null,
    querySelector: (sel) => {
      if (sel && sel.startsWith('#')) return byId.get(sel.slice(1)) || null;
      return body.querySelector(sel);
    },
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const sandbox = {
    console,
    URL,
    URLSearchParams,
    Date: FakeDate,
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
    Promise,
    Error,
    parseInt,
    parseFloat,
    isFinite,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    document: doc,
    localStorage,
    sessionStorage,
    navigator: {
      language: isEs ? 'es-ES' : 'en-US',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      maxTouchPoints: 0,
      onLine: true,
    },
    location: {
      href: url,
      origin: parsed.origin,
      hostname: parsed.hostname,
      pathname: parsed.pathname,
      search: parsed.search,
      hash: parsed.hash,
    },
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    addEventListener: () => {},
    removeEventListener: () => {},
    fetch: mockFetch,
    gtag: (...args) => gtagCalls.push(args),
    dataLayer: [],
    PUZZLE_NUMBER: 142,
    PUZZLE_ID: 1142,
    ...(isBackInTime !== undefined ? { IS_BACK_IN_TIME: isBackInTime } : {}),
    ...(leagueActive ? { FootyLeagueMode: { active: leagueActive } } : {}),
    ...(passAndPlayActive ? { FootyPassAndPlay: { isActive: () => true, active: true } } : {}),
    setTimeout: (fn, ms) => {
      if (ms === 5000 && typeof fn === 'function') {
        fn();
        return null;
      }
      return 0;
    },
    clearTimeout: () => {},
    requestAnimationFrame: (fn) => {
      fn(fakeNow + 600);
      return 1;
    },
    cancelAnimationFrame: () => {},
    performance: { now: () => fakeNow },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(FOOTY_I18N_CODE, sandbox, { filename: 'games/footy-i18n.js' });
  vm.runInContext(FOOTY_UI_CODE, sandbox, { filename: 'games/footy-ui.js' });

  const createModal = () =>
    new sandbox.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });

  return {
    win: sandbox,
    FootyUI: sandbox.FootyUI,
    doc,
    byId,
    store,
    webhookEvents,
    gtagCalls,
    createModal,
    advanceTime(ms) {
      fakeNow += ms;
    },
    getToday() {
      return new FakeDate().toISOString().slice(0, 10);
    },
  };
}

function seedDailySweep(env) {
  const today = env.getToday();
  const games = env.FootyUI.GAMES_REGISTRY.filter((g) => g && g.status !== 'coming_soon');
  for (const g of games) {
    const pNum = env.FootyUI.getGamePuzzleNum(g, today) || 10;
    env.store[`footy_v2_${g.id}`] = JSON.stringify({
      played: 1,
      won: 1,
      streak: 1,
      bestStreak: 1,
      lastPlayedDate: today,
      history: {
        [String(pNum)]: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today },
      },
    });
  }
  return { today, totalGames: games.length };
}

async function runTests() {
  const scorecardMod = await import(
    pathToFileURL(path.join(REPO_ROOT, 'src', 'footy-ui', 'js', 'scorecard-image.js')).href
  );

  // ── 1. PNG preview lifecycle: open, close (close_btn & toggle_btn), duration_ms, distinct entry_source ──
  {
    const env = createEnv();
    const modal = env.createModal();
    const receivedPreviewOpts = [];
    env.FootyUI.renderScorecardPreview = async (previewOpts) => {
      receivedPreviewOpts.push(previewOpts);
      return {
        dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        title: 'Playmaker · Top Transfers #142',
        savePng: async () => ({ method: 'image_download', downloaded: true }),
        sharePng: async () => ({ method: 'web_share_image' }),
      };
    };

    modal.show({
      won: true,
      score: 10,
      maxScore: 10,
      streak: 2,
      gameId: 'top_transfers',
      puzzleNum: 142,
    });

    const imageBtn = env.byId.get('modal-image-btn');
    const emojiPreview = env.byId.get('modal-emoji-preview');
    const readyBadge = emojiPreview?.querySelector('.fa-png-ready-badge');
    assert.ok(imageBtn, '#modal-image-btn must exist');
    assert.ok(readyBadge, '.fa-png-ready-badge must exist');

    // Open via #modal-image-btn
    imageBtn.onclick({ preventDefault: () => {} });
    await new Promise((r) => setImmediate(r));

    const openEvents1 = env.webhookEvents.filter((e) => e.eventName === 'png_preview_open');
    assert.strictEqual(openEvents1.length, 1);
    assert.strictEqual(openEvents1[0].entry_source, 'result_modal_image_btn');
    assert.strictEqual(receivedPreviewOpts[0].entrySource, 'result_modal_image_btn');

    // Toggle close via #modal-image-btn after 450ms
    env.advanceTime(450);
    imageBtn.onclick({ preventDefault: () => {} });
    const closeEvents1 = env.webhookEvents.filter((e) => e.eventName === 'png_preview_close');
    assert.strictEqual(closeEvents1.length, 1);
    assert.strictEqual(closeEvents1[0].entry_source, 'result_modal_image_btn');
    assert.strictEqual(closeEvents1[0].reason, 'toggle_btn');
    assert.strictEqual(closeEvents1[0].duration_ms, 450);

    // Open via .fa-png-ready-badge
    readyBadge.onclick({ preventDefault: () => {}, stopPropagation: () => {} });
    await new Promise((r) => setImmediate(r));

    const openEvents2 = env.webhookEvents.filter((e) => e.eventName === 'png_preview_open');
    assert.strictEqual(openEvents2.length, 2);
    assert.strictEqual(openEvents2[1].entry_source, 'result_modal_png_ready_badge');
    assert.strictEqual(receivedPreviewOpts[1].entrySource, 'result_modal_png_ready_badge');

    // Close via #fa-png-close-btn after 1200ms
    env.advanceTime(1200);
    const closeBtn = env.byId.get('fa-png-close-btn');
    assert.ok(closeBtn, '#fa-png-close-btn must exist');
    closeBtn.onclick({ preventDefault: () => {} });

    const closeEvents2 = env.webhookEvents.filter((e) => e.eventName === 'png_preview_close');
    assert.strictEqual(closeEvents2.length, 2);
    assert.strictEqual(closeEvents2[1].entry_source, 'result_modal_png_ready_badge');
    assert.strictEqual(closeEvents2[1].reason, 'close_btn');
    assert.strictEqual(closeEvents2[1].duration_ms, 1200);

    // Verify GA4 forwarding includes entry_source, reason, duration_ms
    const gaClose = env.gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'png_preview_close');
    assert.strictEqual(gaClose.length, 2);
    assert.strictEqual(gaClose[1][2].entry_source, 'result_modal_png_ready_badge');
    assert.strictEqual(gaClose[1][2].reason, 'close_btn');
    assert.strictEqual(gaClose[1][2].duration_ms, 1200);

    // Re-open with an in-flight render, then dismiss the parent modal via modal.hide()
    let resolveInFlight;
    env.FootyUI.renderScorecardPreview = () =>
      new Promise((resolve) => {
        resolveInFlight = resolve;
      });
    imageBtn.onclick({ preventDefault: () => {} });
    const previewSheet = env.byId.get('fa-png-preview-sheet');
    assert.ok(previewSheet && !previewSheet.classList.contains('hidden'));
    assert.strictEqual(previewSheet.getAttribute('aria-busy'), 'true');

    env.advanceTime(750);
    modal.hide();
    assert.strictEqual(
      previewSheet.classList.contains('hidden'),
      true,
      'modal.hide() must hide open #fa-png-preview-sheet'
    );

    const closeEvents3 = env.webhookEvents.filter((e) => e.eventName === 'png_preview_close');
    assert.strictEqual(closeEvents3.length, 3);
    assert.strictEqual(closeEvents3[2].entry_source, 'result_modal_image_btn');
    assert.strictEqual(closeEvents3[2].reason, 'modal_close');
    assert.strictEqual(closeEvents3[2].duration_ms, 750);

    const gaCloseAfterHide = env.gtagCalls.filter(
      (c) => c[0] === 'event' && c[1] === 'png_preview_close'
    );
    assert.strictEqual(gaCloseAfterHide.length, 3);
    assert.strictEqual(gaCloseAfterHide[2][2].entry_source, 'result_modal_image_btn');
    assert.strictEqual(gaCloseAfterHide[2][2].reason, 'modal_close');
    assert.strictEqual(gaCloseAfterHide[2][2].duration_ms, 750);

    // Resolving the cancelled in-flight render must be ignored (no aria-busy reset or error)
    resolveInFlight({ dataUrl: '' });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(previewSheet.getAttribute('aria-busy'), 'true');
    assert.strictEqual(
      env.webhookEvents.filter((e) => e.eventName === 'png_preview_error').length,
      0
    );

    // Calling modal.hide() again when sheet is already closed must not emit duplicate events
    modal.hide();
    assert.strictEqual(
      env.webhookEvents.filter((e) => e.eventName === 'png_preview_close').length,
      3
    );

    console.log(
      '✓ 1. PNG preview open/close lifecycle records distinct entry_source, reason (including modal_close), and duration_ms'
    );
  }

  // ── 2. PNG preview errors: empty_data_url, render_exception, renderer_unavailable ──
  {
    const env = createEnv();
    const modal = env.createModal();
    modal.show({
      won: true,
      score: 8,
      maxScore: 10,
      streak: 1,
      gameId: 'top_transfers',
      puzzleNum: 142,
    });
    const imageBtn = env.byId.get('modal-image-btn');
    const readyBadge = env.byId.get('modal-emoji-preview')?.querySelector('.fa-png-ready-badge');

    // 2a. empty_data_url
    env.FootyUI.renderScorecardPreview = async () => ({ dataUrl: '' });
    imageBtn.onclick({ preventDefault: () => {} });
    await new Promise((r) => setImmediate(r));
    let errEvents = env.webhookEvents.filter((e) => e.eventName === 'png_preview_error');
    assert.strictEqual(errEvents.length, 1);
    assert.strictEqual(errEvents[0].outcome_reason, 'empty_data_url');
    assert.strictEqual(errEvents[0].entry_source, 'result_modal_image_btn');

    // Close sheet so we can reopen cleanly
    env.byId.get('fa-png-close-btn').onclick({ preventDefault: () => {} });

    // 2b. render_exception
    env.FootyUI.renderScorecardPreview = async () => {
      throw new Error('Canvas tainted');
    };
    readyBadge.onclick({ preventDefault: () => {}, stopPropagation: () => {} });
    await new Promise((r) => setImmediate(r));
    errEvents = env.webhookEvents.filter((e) => e.eventName === 'png_preview_error');
    assert.strictEqual(errEvents.length, 2);
    assert.strictEqual(errEvents[1].outcome_reason, 'render_exception');
    assert.strictEqual(errEvents[1].entry_source, 'result_modal_png_ready_badge');

    // Close sheet
    env.byId.get('fa-png-close-btn').onclick({ preventDefault: () => {} });

    // 2c. renderer_unavailable
    let fallbackOpts = null;
    env.FootyUI.renderScorecardPreview = undefined;
    env.FootyUI.shareImage = (o) => {
      fallbackOpts = o;
    };
    imageBtn.onclick({ preventDefault: () => {} });
    errEvents = env.webhookEvents.filter((e) => e.eventName === 'png_preview_error');
    assert.strictEqual(errEvents.length, 3);
    assert.strictEqual(errEvents[2].outcome_reason, 'renderer_unavailable');
    assert.strictEqual(errEvents[2].entry_source, 'result_modal_image_btn');
    assert.strictEqual(fallbackOpts?.entrySource, 'result_modal_image_btn');

    console.log(
      '✓ 2. PNG preview error paths emit empty_data_url, render_exception, and renderer_unavailable'
    );
  }

  // ── 3. Save PNG vs Share Image desktop fallback disambiguation + direct shareImage compatibility ──
  {
    const env = createEnv();
    // Inject real scorecard-image.js module as renderer so createScorecardPreview -> share.js runs end-to-end
    env.win.FootyScorecardImage = scorecardMod;

    const modal = env.createModal();
    const downloads = [];
    modal.show({
      won: true,
      score: 10,
      maxScore: 10,
      streak: 1,
      gameId: 'top_transfers',
      puzzleNum: 142,
      canvasFactory: createMockCanvasFactory(),
      downloadImpl: (_blob, filename) => {
        downloads.push(filename);
        return true;
      },
    });

    const readyBadge = env.byId.get('modal-emoji-preview')?.querySelector('.fa-png-ready-badge');
    readyBadge.onclick({ preventDefault: () => {}, stopPropagation: () => {} });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    const saveBtn = env.byId.get('fa-png-save-btn');
    const shareImgBtn = env.byId.get('fa-png-share-btn');
    assert.strictEqual(saveBtn.disabled, false, 'Save PNG button must be enabled after render');
    assert.strictEqual(
      shareImgBtn.disabled,
      false,
      'Share Image button must be enabled after render'
    );

    // Click #fa-png-save-btn -> image_download with png_preview_save_btn + preserved entry_source
    saveBtn.onclick({ preventDefault: () => {} });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    // Click #fa-png-share-btn on desktop (no navigator.share/canShare) -> image_download with png_preview_share_btn
    shareImgBtn.onclick({ preventDefault: () => {} });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    const shareEvents = env.webhookEvents.filter((e) => e.eventName === 'share');
    assert.strictEqual(
      shareEvents.length,
      2,
      'Both Save PNG and Share Image must emit share events'
    );
    assert.strictEqual(shareEvents[0].method, 'image_download');
    assert.strictEqual(shareEvents[0].share_surface, 'png_preview_save_btn');
    assert.strictEqual(shareEvents[0].entry_source, 'result_modal_png_ready_badge');

    assert.strictEqual(shareEvents[1].method, 'image_download');
    assert.strictEqual(shareEvents[1].share_surface, 'png_preview_share_btn');
    assert.strictEqual(shareEvents[1].entry_source, 'result_modal_png_ready_badge');
    assert.strictEqual(downloads.length, 2);

    // Verify direct shareImage() call outside inline preview remains backward compatible
    await env.FootyUI.shareImage({
      won: true,
      score: 10,
      maxScore: 10,
      gameId: 'top_transfers',
      puzzleNum: 142,
      shareSurface: 'hub_share_image_btn',
      canvasFactory: createMockCanvasFactory(),
      downloadImpl: () => true,
    });
    const allShares = env.webhookEvents.filter((e) => e.eventName === 'share');
    assert.strictEqual(allShares.length, 3);
    assert.strictEqual(allShares[2].method, 'image_download');
    assert.strictEqual(allShares[2].share_surface, 'hub_share_image_btn');
    assert.strictEqual(allShares[2].entry_source, undefined);

    // Verify onError action attribution when downloadImpl throws inside savePng/sharePng
    const errPreview = await env.FootyUI.renderScorecardPreview({
      won: true,
      score: 10,
      maxScore: 10,
      gameId: 'top_transfers',
      puzzleNum: 142,
      entrySource: 'result_modal_image_btn',
      canvasFactory: createMockCanvasFactory(),
      downloadImpl: () => {
        const err = new Error('disk full');
        err.name = 'DownloadError';
        throw err;
      },
    });
    await errPreview.savePng();
    await errPreview.sharePng();
    const errShares = env.webhookEvents.filter(
      (e) => e.eventName === 'share' && e.method === 'image_error'
    );
    assert.strictEqual(errShares.length, 2);
    assert.strictEqual(errShares[0].share_surface, 'png_preview_save_btn');
    assert.strictEqual(errShares[0].entry_source, 'result_modal_image_btn');
    assert.strictEqual(errShares[0].outcome_reason, 'DownloadError');
    assert.strictEqual(errShares[1].share_surface, 'png_preview_share_btn');
    assert.strictEqual(errShares[1].entry_source, 'result_modal_image_btn');

    console.log(
      '✓ 3. Save PNG vs Share Image disambiguate share_surface and preserve entry_source'
    );
  }

  // ── 4. daily_sweep_completed: fires once per UTC date (even with skipConfetti), storage & memory fallback, guards ──
  {
    const env = createEnv();
    const { today, totalGames } = seedDailySweep(env);
    const modal = env.createModal();
    modal.show({
      won: true,
      score: 10,
      maxScore: 10,
      streak: 2,
      skipConfetti: true,
      gameId: 'top_transfers',
      puzzleNum: 142,
    });

    const sweeps = env.webhookEvents.filter((e) => e.eventName === 'daily_sweep_completed');
    assert.strictEqual(
      sweeps.length,
      1,
      'daily_sweep_completed must fire even when skipConfetti is true'
    );
    assert.strictEqual(sweeps[0].daily_completed, totalGames);
    assert.strictEqual(sweeps[0].total_count, totalGames);
    assert.strictEqual(sweeps[0].date_key, today);
    assert.strictEqual(typeof sweeps[0].arcade_streak, 'number');
    assert.strictEqual(env.store[`fa_daily_sweep_tracked_${today}`], '1');

    // Reopening modal or creating a new modal instance on same UTC date must not emit duplicate
    const modal2 = env.createModal();
    modal2.show({
      won: true,
      score: 10,
      maxScore: 10,
      streak: 2,
      gameId: 'top_transfers',
      puzzleNum: 142,
    });
    assert.strictEqual(
      env.webhookEvents.filter((e) => e.eventName === 'daily_sweep_completed').length,
      1,
      'Same-day replay/reopen must not emit duplicate daily_sweep_completed'
    );

    // Advance to next UTC day -> new key allows emitting once on the new day
    env.advanceTime(24 * 60 * 60 * 1000);
    seedDailySweep(env);
    const modalNextDay = env.createModal();
    modalNextDay.show({
      won: true,
      score: 10,
      maxScore: 10,
      streak: 2,
      gameId: 'top_transfers',
      puzzleNum: 143,
    });
    assert.strictEqual(
      env.webhookEvents.filter((e) => e.eventName === 'daily_sweep_completed').length,
      2,
      'Next UTC date must emit daily_sweep_completed once'
    );

    // In-memory fallback when localStorage throws
    const memEnv = createEnv({ throwingLocalStorage: true });
    memEnv.FootyUI.FootyConsent.getConsent = () => 'granted';
    // Stub FootyDailyProgress.getSnapshot to return allCompleted
    const origSnap = memEnv.FootyUI.FootyDailyProgress.getSnapshot;
    memEnv.FootyUI.FootyDailyProgress.getSnapshot = () => ({
      completed: 12,
      total: 12,
      remaining: 0,
      allCompleted: true,
      nextGame: null,
    });
    const memModal1 = memEnv.createModal();
    memModal1.show({ won: true, score: 10, maxScore: 10, streak: 2, gameId: 'top_transfers' });
    const memModal2 = memEnv.createModal();
    memModal2.show({ won: true, score: 10, maxScore: 10, streak: 2, gameId: 'top_transfers' });
    memEnv.FootyUI.FootyDailyProgress.getSnapshot = origSnap;
    assert.strictEqual(
      memEnv.webhookEvents.filter((e) => e.eventName === 'daily_sweep_completed').length,
      1,
      'In-memory fallback must deduplicate daily_sweep_completed when localStorage throws'
    );

    console.log(
      '✓ 4. daily_sweep_completed emits once per UTC date (even with skipConfetti) with storage & memory fallback'
    );
  }

  // ── 5. streak_milestone_reached: per_game & arcade scopes, deduplication, and mode guards ──
  {
    const env = createEnv();
    const today = env.getToday();
    const modal = env.createModal();
    modal.show({
      won: true,
      score: 10,
      maxScore: 10,
      streak: 7,
      arcadeStreak: 14,
      arcadeStreakMilestone: 14,
      skipConfetti: true,
      gameId: 'top_transfers',
      puzzleNum: 142,
    });

    const milestones = env.webhookEvents.filter((e) => e.eventName === 'streak_milestone_reached');
    assert.strictEqual(milestones.length, 2, 'Both per_game and arcade milestones must emit');
    const perGame = milestones.find((e) => e.surface === 'per_game');
    const arcade = milestones.find((e) => e.surface === 'arcade');
    assert.ok(perGame && arcade);
    assert.strictEqual(perGame.value, 7);
    assert.strictEqual(perGame.streak, 7);
    assert.strictEqual(perGame.arcade_streak, 14);
    assert.strictEqual(arcade.value, 14);
    assert.strictEqual(arcade.streak, 7);
    assert.strictEqual(arcade.arcade_streak, 14);

    // Repeating on same UTC date must be deduplicated
    const modal2 = env.createModal();
    modal2.show({
      won: true,
      score: 10,
      maxScore: 10,
      streak: 7,
      arcadeStreak: 14,
      arcadeStreakMilestone: 14,
      gameId: 'top_transfers',
      puzzleNum: 142,
    });
    assert.strictEqual(
      env.webhookEvents.filter((e) => e.eventName === 'streak_milestone_reached').length,
      2,
      'Duplicate streak_milestone_reached must not emit on same UTC date'
    );

    // Non-milestone streak (e.g. 5) must not emit
    const modal3 = env.createModal();
    modal3.show({
      won: true,
      score: 10,
      maxScore: 10,
      streak: 5,
      arcadeStreak: 5,
      gameId: 'linem_up',
      puzzleNum: 142,
    });
    assert.strictEqual(
      env.webhookEvents.filter((e) => e.eventName === 'streak_milestone_reached').length,
      2,
      'Non-milestone streak values must not emit streak_milestone_reached'
    );

    // Verify guards: isRestore, archive route, league mode, and Pass and Play must NOT emit celebration events
    const guardCases = [
      {
        name: 'isRestore',
        envOpts: {},
        showOpts: { isRestore: true },
      },
      {
        name: 'archive',
        envOpts: { url: 'https://playmaker.best/games/top_transfers_d1.html', isBackInTime: true },
        showOpts: { isBackInTime: true },
      },
      {
        name: 'league',
        envOpts: { leagueActive: { slug: 'premier-league', gameId: 'top_transfers', total: 10 } },
        showOpts: {},
      },
      {
        name: 'pass_and_play',
        envOpts: { passAndPlayActive: true },
        showOpts: { isPassAndPlay: true },
      },
    ];
    for (const gc of guardCases) {
      const gEnv = createEnv(gc.envOpts);
      seedDailySweep(gEnv);
      const gModal = gEnv.createModal();
      gModal.show({
        won: true,
        score: 10,
        maxScore: 10,
        streak: 7,
        arcadeStreak: 14,
        arcadeStreakMilestone: 14,
        gameId: 'top_transfers',
        puzzleNum: 142,
        ...gc.showOpts,
      });
      const celebEvents = gEnv.webhookEvents.filter(
        (e) => e.eventName === 'daily_sweep_completed' || e.eventName === 'streak_milestone_reached'
      );
      assert.strictEqual(
        celebEvents.length,
        0,
        `Celebration events must be suppressed in ${gc.name} mode`
      );
    }
    assert.ok(env.store[`fa_streak_milestone_tracked_per_game_top_transfers_7_${today}`] === '1');
    assert.ok(env.store[`fa_streak_milestone_tracked_arcade_14_${today}`] === '1');

    console.log(
      '✓ 5. streak_milestone_reached emits once per scope/UTC date and respects all mode guards'
    );
  }

  // ── 6. PROTECTED_PRE_CONSENT_EVENTS retains daily_sweep_completed & streak_milestone_reached under overflow ──
  {
    const env = createEnv({ consent: null });
    for (let i = 0; i < 22; i++) {
      env.FootyUI.trackEvent('guess', { guess: `Player ${i}`, isCorrect: false });
    }
    env.FootyUI.trackEvent('daily_sweep_completed', {
      daily_completed: 12,
      total_count: 12,
      arcade_streak: 7,
      date_key: env.getToday(),
    });
    env.FootyUI.trackEvent('streak_milestone_reached', {
      surface: 'arcade',
      value: 7,
      streak: 7,
      arcade_streak: 7,
    });
    for (let i = 0; i < 15; i++) {
      env.FootyUI.trackEvent('guess', { guess: `After ${i}`, isCorrect: false });
    }
    assert.strictEqual(env.webhookEvents.length, 0, 'No events may dispatch before consent');

    env.FootyUI.FootyConsent.setConsent('granted');
    const sweeps = env.webhookEvents.filter((e) => e.eventName === 'daily_sweep_completed');
    const milestones = env.webhookEvents.filter((e) => e.eventName === 'streak_milestone_reached');
    assert.strictEqual(
      sweeps.length,
      1,
      'daily_sweep_completed must survive pre-consent queue overflow'
    );
    assert.strictEqual(
      milestones.length,
      1,
      'streak_milestone_reached must survive pre-consent queue overflow'
    );
    assert.strictEqual(sweeps[0].daily_completed, 12);
    assert.strictEqual(sweeps[0].total_count, 12);
    assert.strictEqual(milestones[0].surface, 'arcade');
    assert.strictEqual(milestones[0].value, 7);

    console.log(
      '✓ 6. PROTECTED_PRE_CONSENT_EVENTS retains daily_sweep_completed and streak_milestone_reached under overflow'
    );
  }

  console.log('[test_png_preview_and_celebration_telemetry] ALL TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
