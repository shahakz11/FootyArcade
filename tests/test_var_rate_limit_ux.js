const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const i18nCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const uiCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');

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
        return this.children.map((c) => c.textContent).join(' ');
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
      // Parse lightweight interactive elements with id/class/text needed by var.js
      const tagRe = /<(h3|p|div|span|button|img|form)\b([^>]*)>([^<]*)/gi;
      let m;
      while ((m = tagRe.exec(this._html)) !== null) {
        const child = createMockElement(m[1]);
        const attrStr = m[2] || '';
        const idMatch = attrStr.match(/\bid="([^"]+)"/i);
        if (idMatch) child.id = idMatch[1];
        const clsMatch = attrStr.match(/\bclass="([^"]+)"/i);
        if (clsMatch) child.className = clsMatch[1];
        if (m[3]) child._text = m[3];
        child.parentNode = this;
        this.children.push(child);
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
    click() {
      if (typeof this.onclick === 'function') this.onclick();
      (listeners.click || []).forEach((fn) => fn({ target: this }));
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
  const intervals = new Map();
  let nextTimerId = 1;
  const clearedIntervals = [];
  const fetchPayloads = [];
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
    URLSearchParams,
    crypto: {
      randomUUID: () => '11111111-2222-4333-8444-555555555555',
    },
    location: {
      hostname: 'playmaker.best',
      origin: 'https://playmaker.best',
      pathname:
        lang === 'es'
          ? '/es/games/top_transfers.html'
          : lang === 'pt'
            ? '/pt/games/top_transfers.html'
            : '/games/top_transfers.html',
      href:
        lang === 'es'
          ? 'https://playmaker.best/es/games/top_transfers.html'
          : lang === 'pt'
            ? 'https://playmaker.best/pt/games/top_transfers.html'
            : 'https://playmaker.best/games/top_transfers.html',
      search: '',
      hash: '',
    },
    navigator: {
      userAgent: 'NodeTest',
      language: lang === 'es' ? 'es-ES' : lang === 'pt' ? 'pt-BR' : 'en-US',
    },
    document: doc,
    localStorage: storageApi,
    sessionStorage: storageApi,
    setTimeout: () => nextTimerId++,
    clearTimeout: () => {},
    setInterval: (fn, ms) => {
      const id = nextTimerId++;
      intervals.set(id, { fn, ms });
      return id;
    },
    clearInterval: (id) => {
      if (intervals.has(id)) {
        intervals.delete(id);
        clearedIntervals.push(id);
      }
    },
    fetch: (url, opts) => {
      if (opts && opts.method === 'POST') {
        fetchPayloads.push(JSON.parse(opts.body));
        const resObj =
          typeof fetchResponse === 'function' ? fetchResponse(fetchPayloads.length) : fetchResponse;
        return Promise.resolve({
          text: () => Promise.resolve(JSON.stringify(resObj)),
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

  return { sandbox, doc, intervals, clearedIntervals, fetchPayloads };
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
}

async function runTests() {
  console.log('Running VAR Rate-Limit UX & Cooldown Unit Tests...');

  // 1. English window rate-limit renders localized title/heading/reason, disables retry with countdown, and re-enables at 0
  {
    const { sandbox, doc, intervals, fetchPayloads } = createVarSandbox({
      lang: 'en',
      fetchResponse: {
        status: 'error',
        accepted: false,
        isError: true,
        rateLimited: true,
        rateLimitScope: 'visitor',
        retryAfterSec: 3,
        reason: 'Raw backend text should be superseded by localized i18n copy',
      },
    });
    sandbox.FootyConsent.setConsent('denied');
    sandbox.FootyUI.startVarReview({
      gameId: 'top_transfers',
      puzzleNum: 1,
      guess: 'Lionel Messi',
      theme: 'Barcelona',
      context: 'Top signings',
    });
    await flushMicrotasks();

    assert.strictEqual(fetchPayloads.length, 1);
    assert.strictEqual(
      fetchPayloads[0].varClientToken,
      '11111111-2222-4333-8444-555555555555',
      'Denied consent must attach ephemeral varClientToken'
    );

    const modal = doc.querySelector('.fa-var-modal-card');
    assert.ok(modal, 'VAR modal should be mounted');
    const title = modal.querySelector('#var-modal-title');
    const statusBox = modal.querySelector('#var-status-text');
    const retryBtn = modal.querySelector('#var-retry-btn');
    assert.strictEqual(title.textContent, 'VAR ROOM BUSY');
    assert.ok(
      statusBox.textContent.includes('RATE LIMIT REACHED — TOKEN RESTORED'),
      `Expected localized rate-limit heading, got: ${statusBox.textContent}`
    );
    assert.ok(
      statusBox.textContent.includes('Too many VAR appeals right now'),
      `Expected localized EN window reason, got: ${statusBox.textContent}`
    );
    assert.ok(retryBtn, 'Retry button should exist for window rate limit');
    assert.strictEqual(retryBtn.disabled, true, 'Retry button must start disabled');
    assert.strictEqual(retryBtn.textContent, 'RETRY IN 3s');

    // Find the 1000ms countdown interval and tick it down
    const countdownEntry = Array.from(intervals.entries()).find(([, v]) => v.ms === 1000);
    assert.ok(countdownEntry, 'Should register 1000ms countdown interval');
    const [countdownId, countdown] = countdownEntry;

    countdown.fn();
    assert.strictEqual(retryBtn.disabled, true);
    assert.strictEqual(retryBtn.textContent, 'RETRY IN 2s');

    countdown.fn();
    assert.strictEqual(retryBtn.disabled, true);
    assert.strictEqual(retryBtn.textContent, 'RETRY IN 1s');

    countdown.fn();
    assert.strictEqual(retryBtn.disabled, false, 'Retry button must re-enable after countdown');
    assert.strictEqual(retryBtn.textContent, 'RETRY VAR');
    assert.strictEqual(intervals.has(countdownId), false, 'Countdown interval must clear at 0');
    console.log('  ✓ EN window rate-limit renders localized copy and live retry countdown');
  }

  // 2. Spanish window rate-limit renders fully localized Spanish copy (never English backend reason) and clears timer on early close
  {
    const { sandbox, doc, intervals, clearedIntervals } = createVarSandbox({
      lang: 'es',
      fetchResponse: {
        status: 'error',
        accepted: false,
        isError: true,
        rateLimited: true,
        rateLimitScope: 'anon_pool',
        retryAfterSec: 45,
        reason: 'Too many VAR appeals in a short period. Please wait a minute and try again.',
      },
    });
    sandbox.FootyConsent.setConsent('denied');
    sandbox.FootyUI.startVarReview({
      gameId: 'top_transfers',
      puzzleNum: 2,
      guess: 'Pedri',
      theme: 'FC Barcelona',
      context: 'Top signings',
    });
    await flushMicrotasks();

    const modal = doc.querySelector('.fa-var-modal-card');
    const title = modal.querySelector('#var-modal-title');
    const statusBox = modal.querySelector('#var-status-text');
    const retryBtn = modal.querySelector('#var-retry-btn');
    const closeBtn = modal.querySelector('#var-dismiss-btn');

    assert.strictEqual(title.textContent, 'SALA VAR OCUPADA');
    assert.ok(
      statusBox.textContent.includes('LÍMITE ALCANZADO — FICHA RESTAURADA'),
      `Expected ES heading, got: ${statusBox.textContent}`
    );
    assert.ok(
      statusBox.textContent.includes('Demasiadas apelaciones al VAR en este momento'),
      `Expected ES window reason, got: ${statusBox.textContent}`
    );
    assert.strictEqual(
      statusBox.textContent.includes('Too many VAR appeals'),
      false,
      'Hardcoded English backend reason must never appear on ES route'
    );
    assert.strictEqual(retryBtn.disabled, true);
    assert.strictEqual(retryBtn.textContent, 'REINTENTAR EN 45s');

    const countdownEntry = Array.from(intervals.entries()).find(([, v]) => v.ms === 1000);
    assert.ok(countdownEntry, 'Should register 1000ms countdown interval on ES route');
    const [countdownId] = countdownEntry;

    // Early modal dismissal must clear the active countdown timer
    closeBtn.onclick();
    assert.ok(
      clearedIntervals.includes(countdownId),
      'Closing modal early must clear active retry countdown interval'
    );
    console.log(
      '  ✓ ES window rate-limit renders localized Spanish copy and cleans up countdown timer on early dismiss'
    );
  }

  // 3. Daily rate limit hides retry button, shows localized daily message (EN & ES), keeps tokens at 0, and disables Check VAR buttons
  for (const { lang, expectedSnippet, expectedBadge } of [
    { lang: 'en', expectedSnippet: 'Daily VAR review limit reached', expectedBadge: '0 left' },
    {
      lang: 'es',
      expectedSnippet: 'Se alcanzó el límite diario de revisiones del VAR',
      expectedBadge: '0 disp.',
    },
  ]) {
    const { sandbox, doc, intervals } = createVarSandbox({
      lang,
      fetchResponse: {
        status: 'error',
        accepted: false,
        isError: true,
        rateLimited: true,
        rateLimitScope: 'daily',
        retryAfterSec: 0,
        reason: 'Daily VAR review limit reached. Please try again tomorrow.',
      },
    });
    const wgSection = doc.createElement('div');
    wgSection.id = 'wrong-guesses-section';
    const wgContainer = doc.createElement('div');
    wgContainer.id = 'wrong-guesses-container';
    wgSection.appendChild(wgContainer);
    doc.body.appendChild(wgSection);
    const wg = new sandbox.FootyUI.FootyWrongGuesses(
      'wrong-guesses-section',
      'wrong-guesses-container'
    );
    wg.add('Lamine Yamal');
    wg.add('Pedri');
    wg.setVarAppeal('Lamine Yamal', {
      gameId: 'top_scorers',
      puzzleNum: 3,
      guess: 'Lamine Yamal',
      theme: 'La Liga',
      context: 'Top scorers',
    });
    wg.setVarAppeal('Pedri', {
      gameId: 'top_scorers',
      puzzleNum: 3,
      guess: 'Pedri',
      theme: 'La Liga',
      context: 'Top scorers',
    });
    assert.strictEqual(
      wgContainer.querySelectorAll('.fa-wrong-var-btn').length,
      2,
      'Wrong guesses strip should render Check VAR buttons before daily limit'
    );

    sandbox.FootyUI.startVarReview({
      gameId: 'top_scorers',
      puzzleNum: 3,
      guess: 'Lamine Yamal',
      theme: 'La Liga',
      context: 'Top scorers',
    });
    await flushMicrotasks();

    const modal = doc.querySelector('.fa-var-modal-card');
    const badge = modal.querySelector('#var-modal-badge');
    const statusBox = modal.querySelector('#var-status-text');
    const retryBtn = modal.querySelector('#var-retry-btn');
    const closeBtn = modal.querySelector('#var-dismiss-btn');

    assert.ok(
      statusBox.textContent.includes(expectedSnippet),
      `Expected ${lang.toUpperCase()} daily reason, got: ${statusBox.textContent}`
    );
    assert.strictEqual(
      badge.textContent,
      expectedBadge,
      `Expected daily rate limit badge "${expectedBadge}", got "${badge.textContent}"`
    );
    assert.strictEqual(retryBtn, null, 'Daily rate limit must hide #var-retry-btn');
    assert.ok(closeBtn, 'Daily rate limit must still render #var-dismiss-btn');
    const countdownEntry = Array.from(intervals.entries()).find(([, v]) => v.ms === 1000);
    assert.strictEqual(countdownEntry, undefined, 'Daily rate limit must not start a countdown');

    assert.strictEqual(
      wgContainer.querySelectorAll('.fa-wrong-var-btn').length,
      0,
      'Every wrong-guess Check VAR button must be disabled/removed after daily rate limit'
    );

    // Subsequent wrong guess feedback must not expose a Check VAR button since tokens === 0
    sandbox.FootyUI.showFeedback({
      isCorrect: false,
      title: 'INCORRECT!',
      message: 'Wrong guess',
      guess: 'Gavi',
      gameId: 'top_scorers',
      puzzleNum: 3,
      canVar: true,
    });
    assert.strictEqual(
      doc.querySelector('#fa-feedback-var-btn'),
      null,
      'Subsequent wrong guess must not render Check VAR button when daily limit exhausted tokens'
    );
  }
  console.log(
    '  ✓ Daily rate limit shows localized EN/ES message, keeps tokens at 0, and disables Check VAR buttons'
  );

  // 4. Transient technical errors still restore 1 token and re-enable wrong-guess Check VAR buttons
  {
    const { sandbox, doc } = createVarSandbox({
      lang: 'en',
      fetchResponse: {
        status: 'error',
        accepted: false,
        isError: true,
        rateLimited: false,
        reason: 'Temporary upstream timeout',
      },
    });
    const wgSection = doc.createElement('div');
    wgSection.id = 'wrong-guesses-section';
    const wgContainer = doc.createElement('div');
    wgContainer.id = 'wrong-guesses-container';
    wgSection.appendChild(wgContainer);
    doc.body.appendChild(wgSection);
    const wg = new sandbox.FootyUI.FootyWrongGuesses(
      'wrong-guesses-section',
      'wrong-guesses-container'
    );
    wg.add('Lamine Yamal');
    wg.setVarAppeal('Lamine Yamal', {
      gameId: 'top_scorers',
      puzzleNum: 4,
      guess: 'Lamine Yamal',
      theme: 'La Liga',
      context: 'Top scorers',
    });

    sandbox.FootyUI.startVarReview({
      gameId: 'top_scorers',
      puzzleNum: 4,
      guess: 'Lamine Yamal',
      theme: 'La Liga',
      context: 'Top scorers',
    });
    await flushMicrotasks();

    const modal = doc.querySelector('.fa-var-modal-card');
    const badge = modal.querySelector('#var-modal-badge');
    const retryBtn = modal.querySelector('#var-retry-btn');
    assert.strictEqual(badge.textContent, '1 left', 'Transient error must restore token badge');
    assert.ok(retryBtn, 'Transient error must render #var-retry-btn');
    assert.strictEqual(
      wgContainer.querySelectorAll('.fa-wrong-var-btn').length,
      1,
      'Transient technical error must re-enable wrong-guess Check VAR button'
    );
    assert.strictEqual(
      modal.querySelector('#var-report-error-link'),
      null,
      'Transient technical error must not render #var-report-error-link'
    );
    console.log(
      '  ✓ Transient technical error restores 1 token and re-enables wrong-guess Check VAR buttons'
    );
  }

  // 5. Rejected VAR verdict renders locale-aware prefilled #var-report-error-link and tracks feedback_open
  {
    const longReason = 'R'.repeat(340);
    for (const [lang, expectedPrefix, expectedLabel] of [
      ['en', '/report-bug.html?', 'Report Data Error'],
      ['es', '/es/report-bug.html?', 'Reportar error de datos'],
      ['pt', '/pt/report-bug.html?', 'Relatar erro de dados'],
    ]) {
      const { sandbox, doc, fetchPayloads } = createVarSandbox({
        lang,
        fetchResponse: {
          status: 'ok',
          accepted: false,
          reason: `  ${longReason}  `,
        },
      });
      sandbox.FootyConsent?.setConsent?.('granted');
      sandbox.location.pathname =
        lang === 'es'
          ? '/es/games/top_transfers_d1.html'
          : lang === 'pt'
            ? '/pt/games/top_transfers_d1.html'
            : '/games/top_transfers_d1.html';

      sandbox.FootyUI.startVarReview({
        gameId: 'top_transfers',
        puzzleNum: 142,
        puzzleId: 'tt-142',
        guess: 'Luka Modric',
        theme: 'Real Madrid',
        context: 'Top 10 record transfers',
      });
      await flushMicrotasks();

      const modal = doc.querySelector('.fa-var-modal-card');
      const closeBtn = modal.querySelector('#var-dismiss-btn');
      const reportLink = modal.querySelector('#var-report-error-link');
      assert.ok(closeBtn, `${lang}: rejected VAR modal must render #var-dismiss-btn`);
      assert.ok(reportLink, `${lang}: rejected VAR modal must render #var-report-error-link`);
      assert.strictEqual(
        reportLink.getAttribute('target'),
        '_blank',
        `${lang}: report link must open in a new tab`
      );
      assert.strictEqual(
        reportLink.getAttribute('rel'),
        'noopener noreferrer',
        `${lang}: report link must include rel="noopener noreferrer"`
      );
      assert.ok(
        reportLink.textContent.includes(expectedLabel),
        `${lang}: expected localized label "${expectedLabel}", got "${reportLink.textContent}"`
      );

      const href = reportLink.getAttribute('href') || '';
      assert.ok(
        href.startsWith(expectedPrefix),
        `${lang}: expected href starting with "${expectedPrefix}", got "${href}"`
      );
      const parsed = new URLSearchParams(href.slice(href.indexOf('?') + 1));
      assert.strictEqual(parsed.get('game'), 'top_transfers');
      assert.strictEqual(parsed.get('puzzle'), '142');
      assert.strictEqual(parsed.get('puzzleId'), 'tt-142');
      assert.strictEqual(parsed.get('guess'), 'Luka Modric');
      assert.strictEqual(parsed.get('category'), 'Player / Transfer Data Error');
      assert.strictEqual(parsed.get('backInTime'), '1');
      assert.strictEqual(parsed.get('varReason').length, 300);
      assert.strictEqual(parsed.get('varReason'), 'R'.repeat(300));

      // Clicking the report link must track feedback_open with entry_source=var_rejection_modal
      reportLink.click();
      sandbox.FootyUI.flushAnalyticsBatch?.();
      await flushMicrotasks();
      const allTracked = fetchPayloads.flatMap((p) => (Array.isArray(p.events) ? p.events : [p]));
      const fbOpen = allTracked.find((ev) => ev.eventName === 'feedback_open');
      assert.ok(fbOpen, `${lang}: clicking #var-report-error-link must emit feedback_open`);
      assert.strictEqual(fbOpen.entry_source, 'var_rejection_modal');
      assert.strictEqual(fbOpen.gameId, 'top_transfers');
      assert.strictEqual(fbOpen.puzzleNum, 142);
      assert.strictEqual(fbOpen.puzzleId, 'tt-142');
    }
    console.log(
      '  ✓ Rejected VAR verdict renders locale-aware prefilled #var-report-error-link (EN/ES/PT) and tracks feedback_open'
    );
  }

  // 6. Accepted VAR verdict must NOT render #var-report-error-link
  {
    const { sandbox, doc } = createVarSandbox({
      lang: 'en',
      fetchResponse: {
        status: 'ok',
        accepted: true,
        reason: 'Verified in official transfer records.',
      },
    });
    sandbox.FootyUI.startVarReview({
      gameId: 'top_transfers',
      puzzleNum: 142,
      puzzleId: 'tt-142',
      guess: 'Gareth Bale',
      theme: 'Real Madrid',
      context: 'Top 10 record transfers',
    });
    await flushMicrotasks();

    const modal = doc.querySelector('.fa-var-modal-card');
    assert.ok(modal.classList.contains('accepted'), 'Accepted verdict must mark card as accepted');
    assert.strictEqual(
      modal.querySelector('#var-report-error-link'),
      null,
      'Accepted VAR verdict must not render #var-report-error-link'
    );
    console.log('  ✓ Accepted VAR verdict does not render #var-report-error-link');
  }

  console.log('\n✅ All VAR rate-limit UX tests passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
