'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const i18nCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const uiCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');

const ICON_CHECK_CIRCLE = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m-3 10 2 2 4-4';
const ICON_CANCEL = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m3 7-6 6m0-6 6 6';

function parseAttributes(attrStr) {
  const attrs = {};
  const attrRe = /([a-zA-Z0-9_:-]+)="([^"]*)"/g;
  let m;
  while ((m = attrRe.exec(attrStr || '')) !== null) {
    attrs[m[1]] = m[2];
  }
  return attrs;
}

function createMockElement(tagName = 'div') {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  const el = {
    tagName: String(tagName).toUpperCase(),
    id: '',
    type: '',
    disabled: false,
    dataset: {},
    style: {
      setProperty(k, v) {
        this[k] = v;
      },
    },
    children: [],
    parentNode: null,
    _text: '',
    _html: '',
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(val) {
      classes.clear();
      String(val || '')
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    classList: {
      add(...cs) {
        cs.forEach((c) => classes.add(c));
      },
      remove(...cs) {
        cs.forEach((c) => classes.delete(c));
      },
      contains(c) {
        return classes.has(c);
      },
    },
    get textContent() {
      if (this.children.length > 0 && !this._text) {
        return this.children.map((c) => c.textContent).join('');
      }
      return this._text;
    },
    set textContent(v) {
      this._text = String(v === undefined || v === null ? '' : v);
      this.children = [];
    },
    get innerHTML() {
      return this._html;
    },
    set innerHTML(html) {
      this._html = String(html || '');
      this.children = [];
      const tagRe = /<(h3|p|div|span|button|img|form|svg|path|script)\b([^>]*?)(\/?)>/gi;
      let m;
      let currentSvg = null;
      while ((m = tagRe.exec(this._html)) !== null) {
        const tag = m[1].toLowerCase();
        const child = createMockElement(tag);
        const parsedAttrs = parseAttributes(m[2]);
        for (const [k, v] of Object.entries(parsedAttrs)) {
          child.setAttribute(k, v);
        }
        if (tag === 'path' && currentSvg) {
          currentSvg.appendChild(child);
        } else {
          this.appendChild(child);
          if (tag === 'svg') currentSvg = child;
        }
      }
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
      if (k === 'id') this.id = String(v);
      if (k === 'class') this.className = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
    },
    removeAttribute(k) {
      delete attrs[k];
    },
    appendChild(child) {
      if (child) {
        child.parentNode = this;
        this.children.push(child);
      }
      return child;
    },
    remove() {
      if (this.parentNode && Array.isArray(this.parentNode.children)) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
      }
      this.parentNode = null;
    },
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter((f) => f !== fn);
    },
    focus() {},
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      const results = [];
      const match = (node) => {
        if (selector.startsWith('#')) return node.id === selector.slice(1);
        if (selector.startsWith('.')) return node.classList.contains(selector.slice(1));
        return node.tagName.toLowerCase() === selector.toLowerCase();
      };
      const walk = (node) => {
        for (const ch of node.children || []) {
          if (match(ch)) results.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return results;
    },
  };
  return el;
}

function createVarSandbox({ lang = 'en', fetchResponse }) {
  const storageMap = {};
  const storageApi = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(storageMap, k) ? storageMap[k] : null),
    setItem: (k, v) => {
      storageMap[k] = String(v);
    },
    removeItem: (k) => {
      delete storageMap[k];
    },
  };

  const body = createMockElement('body');
  const head = createMockElement('head');
  const doc = {
    readyState: 'complete',
    documentElement: {
      lang,
      style: { setProperty() {} },
    },
    head,
    body,
    cookie: '',
    activeElement: null,
    createElement: (tag) => createMockElement(tag),
    getElementById: (id) => body.querySelector('#' + id),
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Promise,
    Uint8Array,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    crypto: {
      randomUUID: () => '11111111-2222-4333-8444-555555555555',
    },
    location: {
      hostname: 'playmaker.best',
      origin: 'https://playmaker.best',
      pathname: lang === 'es' ? '/es/games/top_transfers.html' : '/games/top_transfers.html',
      href:
        lang === 'es'
          ? 'https://playmaker.best/es/games/top_transfers.html'
          : 'https://playmaker.best/games/top_transfers.html',
      search: '',
      hash: '',
    },
    navigator: { userAgent: 'NodeTest', language: lang === 'es' ? 'es-ES' : 'en-US' },
    document: doc,
    localStorage: storageApi,
    sessionStorage: storageApi,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    fetch: (_url, opts) => {
      if (opts && opts.method === 'POST') {
        return Promise.resolve({
          text: () => Promise.resolve(JSON.stringify(fetchResponse)),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: [] }),
        text: () => Promise.resolve('{}'),
      });
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.addEventListener = () => {};
  sandbox.removeEventListener = () => {};

  vm.createContext(sandbox);
  vm.runInContext(i18nCode, sandbox);
  vm.runInContext(uiCode, sandbox);

  return { sandbox, doc };
}

async function flushMicrotasks(turns = 12) {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
}

async function runTests() {
  console.log('=== Testing VAR Verdict Inline SVG Icon Rendering ===');

  // 1. Accepted verdict renders inline SVG check icon and escapes untrusted reason
  {
    const xssReason = 'Verified <img src=x onerror=alert(1)> <script>alert(1)</script> fee.';
    const { sandbox, doc } = createVarSandbox({
      lang: 'en',
      fetchResponse: { accepted: true, reason: xssReason, stat: '€45.0M' },
    });

    sandbox.FootyUI.startVarReview({
      gameId: 'top_transfers',
      puzzleNum: 1,
      guess: 'Julian Alvarez',
      theme: 'Atletico Madrid',
    });
    await flushMicrotasks();

    const statusEl = doc.querySelector('#var-status-text');
    assert(statusEl, 'Expected #var-status-text in VAR modal');
    assert.strictEqual(statusEl.dataset.done, 'true');

    const svgs = statusEl.querySelectorAll('svg');
    assert.strictEqual(svgs.length, 1, 'Accepted verdict must render exactly one inline <svg>');
    assert.strictEqual(svgs[0].getAttribute('aria-hidden'), 'true');
    assert.strictEqual(svgs[0].getAttribute('focusable'), 'false');
    assert(svgs[0].classList.contains('shrink-0'), 'SVG icon must include shrink-0 class');
    assert(
      svgs[0].classList.contains('fa-var-verdict-icon'),
      'SVG icon must include fa-var-verdict-icon semantic class'
    );
    assert.strictEqual(
      svgs[0].getAttribute('style'),
      null,
      'Accepted verdict SVG icon must not inject inline hex style'
    );
    assert(
      statusEl.querySelector('.fa-var-verdict-box--accepted'),
      'Accepted verdict must render .fa-var-verdict-box--accepted'
    );

    const paths = svgs[0].querySelectorAll('path');
    assert.strictEqual(paths.length, 1);
    assert.strictEqual(paths[0].getAttribute('d'), ICON_CHECK_CIRCLE);

    assert.strictEqual(
      statusEl.querySelectorAll('.material-symbols-outlined').length,
      0,
      'Accepted verdict must not render material-symbols-outlined span'
    );
    assert(
      !statusEl.textContent.includes('M12 2a10'),
      'Accepted verdict must never expose raw SVG path coordinates as text'
    );
    assert(
      statusEl.textContent.includes(xssReason),
      'Untrusted reason must be preserved as literal textContent'
    );
    assert.strictEqual(
      statusEl.querySelectorAll('img').length,
      0,
      'Untrusted reason must not inject <img> elements'
    );
    assert.strictEqual(
      statusEl.querySelectorAll('script').length,
      0,
      'Untrusted reason must not inject <script> elements'
    );
    console.log('  ✓ Accepted verdict renders inline check SVG and escapes untrusted reason');
  }

  // 2. Rejected verdict renders inline SVG cancel icon and escapes untrusted reason
  {
    const xssReason = 'Below cutoff <b>€12M</b> <img src=x onerror=alert(2)>.';
    const { sandbox, doc } = createVarSandbox({
      lang: 'en',
      fetchResponse: { accepted: false, reason: xssReason },
    });

    sandbox.FootyUI.startVarReview({
      gameId: 'top_transfers',
      puzzleNum: 1,
      guess: 'Sample Player',
      theme: 'Atletico Madrid',
    });
    await flushMicrotasks();

    const statusEl = doc.querySelector('#var-status-text');
    assert(statusEl, 'Expected #var-status-text in VAR modal');

    const svgs = statusEl.querySelectorAll('svg');
    assert.strictEqual(svgs.length, 1, 'Rejected verdict must render exactly one inline <svg>');
    assert.strictEqual(svgs[0].getAttribute('aria-hidden'), 'true');
    assert.strictEqual(svgs[0].getAttribute('focusable'), 'false');
    assert(svgs[0].classList.contains('shrink-0'), 'SVG icon must include shrink-0 class');
    assert(
      svgs[0].classList.contains('fa-var-verdict-icon'),
      'SVG icon must include fa-var-verdict-icon semantic class'
    );
    assert.strictEqual(
      svgs[0].getAttribute('style'),
      null,
      'Rejected verdict SVG icon must not inject inline hex style'
    );
    assert(
      statusEl.querySelector('.fa-var-verdict-box--rejected'),
      'Rejected verdict must render .fa-var-verdict-box--rejected'
    );

    const paths = svgs[0].querySelectorAll('path');
    assert.strictEqual(paths.length, 1);
    assert.strictEqual(paths[0].getAttribute('d'), ICON_CANCEL);

    assert.strictEqual(statusEl.querySelectorAll('.material-symbols-outlined').length, 0);
    assert(
      !statusEl.textContent.includes('M12 2a10'),
      'Rejected verdict must never expose raw SVG path coordinates as text'
    );
    assert(statusEl.textContent.includes(xssReason));
    assert.strictEqual(statusEl.querySelectorAll('img').length, 0);
    console.log('  ✓ Rejected verdict renders inline cancel SVG and escapes untrusted reason');
  }

  // 3. Technical error branch (icon === '') renders no SVG and escapes untrusted reason
  {
    const xssReason = 'Timeout <script>alert(3)</script> from upstream.';
    const { sandbox, doc } = createVarSandbox({
      lang: 'en',
      fetchResponse: { accepted: false, isError: true, reason: xssReason },
    });

    sandbox.FootyUI.startVarReview({
      gameId: 'top_transfers',
      puzzleNum: 1,
      guess: 'Error Player',
      theme: 'Atletico Madrid',
    });
    await flushMicrotasks();

    const statusEl = doc.querySelector('#var-status-text');
    assert(statusEl, 'Expected #var-status-text in VAR modal');
    assert.strictEqual(
      statusEl.querySelectorAll('svg').length,
      0,
      'Technical error branch must not render an <svg> icon'
    );
    assert(
      !statusEl.textContent.includes('M12 2a10'),
      'Technical error branch must not expose raw SVG path coordinates'
    );
    assert(statusEl.textContent.includes(xssReason));
    assert.strictEqual(statusEl.querySelectorAll('script').length, 0);
    console.log('  ✓ Technical error branch renders no SVG and escapes untrusted reason');
  }

  // 4. Spanish locale renders inline SVG with shrink-0 alongside localized heading
  {
    const { sandbox, doc } = createVarSandbox({
      lang: 'es',
      fetchResponse: { accepted: true, reason: 'Fichaje verificado oficialmente.' },
    });

    sandbox.FootyUI.startVarReview({
      gameId: 'top_transfers',
      puzzleNum: 1,
      guess: 'Julian Alvarez',
      theme: 'Atletico Madrid',
    });
    await flushMicrotasks();

    const statusEl = doc.querySelector('#var-status-text');
    const svgs = statusEl.querySelectorAll('svg');
    assert.strictEqual(svgs.length, 1);
    assert.strictEqual(svgs[0].getAttribute('aria-hidden'), 'true');
    assert(svgs[0].classList.contains('shrink-0'));
    assert(!statusEl.textContent.includes('M12 2a10'));
    console.log('  ✓ Spanish locale accepted verdict renders inline SVG with shrink-0');
  }

  console.log('\n✅ All VAR verdict inline SVG icon tests passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
