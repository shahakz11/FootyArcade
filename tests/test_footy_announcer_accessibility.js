const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('=== Testing FootyAnnouncer & WCAG 2.2 4.1.3 Live Regions ===');

const ROOT_DIR = path.resolve(__dirname, '..');

function createHarness(lang = 'en', opts = {}) {
  const mockById = new Map();
  const docListeners = {};
  const timers = [];
  let nextTimerId = 1;
  let activeElement = null;

  function createMockElement(id, tagName = 'div') {
    const classes = new Set();
    const attrs = new Map();
    const children = [];
    const listeners = {};
    const dataset = {};
    let text = '';
    let html = '';

    const el = {
      id: id || '',
      tagName: tagName.toUpperCase(),
      children,
      dataset,
      get firstElementChild() {
        return children[0] || null;
      },
      parentNode: null,
      parentElement: null,
      style: {
        setProperty: () => {},
      },
      value: '',
      disabled: false,
      inert: false,
      isConnected: true,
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
        (str || '')
          .split(/\s+/)
          .filter(Boolean)
          .forEach((c) => classes.add(c));
      },
      get textContent() {
        return text;
      },
      set textContent(val) {
        text = String(val);
      },
      get innerHTML() {
        return html;
      },
      set innerHTML(val) {
        html = String(val);
        children.length = 0;
        const tagRe =
          /<(h[1-6]|button|select|textarea|input|label|div|form|p|span|img)\b([^>]*)>/gi;
        let m;
        while ((m = tagRe.exec(html)) !== null) {
          const tName = m[1];
          const attrStr = m[2];
          const idMatch = attrStr.match(/\bid="([^"]+)"/);
          const child = createMockElement(idMatch ? idMatch[1] : '', tName);
          const attrRe = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
          let am;
          while ((am = attrRe.exec(attrStr)) !== null) {
            if (am[1] === 'class') child.className = am[2];
            else if (am[1] === 'id') child.id = am[2];
            else child.setAttribute(am[1], am[2]);
          }
          child.parentNode = el;
          child.parentElement = el;
          children.push(child);
          if (child.id) mockById.set(child.id, child);
        }
      },
      focus: () => {
        activeElement = el;
      },
      select: () => {},
      remove: () => {
        el.isConnected = false;
        if (el.parentNode) {
          const idx = el.parentNode.children.indexOf(el);
          if (idx !== -1) el.parentNode.children.splice(idx, 1);
          el.parentNode = null;
          el.parentElement = null;
        }
        if (el.id && mockById.get(el.id) === el) mockById.delete(el.id);
      },
      appendChild: (child) => {
        child.parentNode = el;
        child.parentElement = el;
        child.isConnected = true;
        children.push(child);
        if (child.id) mockById.set(child.id, child);
        return child;
      },
      insertBefore: (child, ref) => {
        child.parentNode = el;
        child.parentElement = el;
        child.isConnected = true;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, child);
        else children.push(child);
        if (child.id) mockById.set(child.id, child);
        return child;
      },
      removeChild: (child) => {
        const idx = children.indexOf(child);
        if (idx >= 0) children.splice(idx, 1);
        child.parentNode = null;
        child.parentElement = null;
        return child;
      },
      contains: (target) => {
        if (target === el) return true;
        return children.some((c) => c.contains && c.contains(target));
      },
      closest: () => null,
      getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
      setAttribute: (name, value) => {
        attrs.set(name, String(value));
        if (name === 'id') {
          el.id = String(value);
          mockById.set(el.id, el);
        }
      },
      removeAttribute: (name) => attrs.delete(name),
      hasAttribute: (name) => attrs.has(name),
      querySelector: (sel) => {
        const all = el.querySelectorAll(sel);
        return all.length > 0 ? all[0] : null;
      },
      querySelectorAll: (sel) => {
        const results = [];
        const parts = sel.split(',').map((s) => s.trim());
        function matches(node) {
          return parts.some((p) => {
            if (p.startsWith('#')) return node.id === p.slice(1);
            if (p.startsWith('.')) return node.classList.contains(p.slice(1));
            return node.tagName.toLowerCase() === p.toLowerCase();
          });
        }
        function walk(node) {
          for (const child of node.children) {
            if (matches(child)) results.push(child);
            walk(child);
          }
        }
        walk(el);
        return results;
      },
      addEventListener: (ev, fn) => {
        if (!listeners[ev]) listeners[ev] = [];
        listeners[ev].push(fn);
      },
      removeEventListener: (ev, fn) => {
        if (!listeners[ev]) return;
        listeners[ev] = listeners[ev].filter((f) => f !== fn);
      },
      dispatchEvent: (ev) => {
        (listeners[ev.type] || []).forEach((fn) => fn(ev));
      },
      offsetWidth: 100,
    };

    if (el.id) mockById.set(el.id, el);
    return el;
  }

  const body = createMockElement('body', 'body');
  const docEl = createMockElement('html', 'html');
  docEl.lang = lang;

  const documentMock = {
    readyState: 'complete',
    documentElement: docEl,
    body,
    get activeElement() {
      return activeElement;
    },
    getElementById: (id) => mockById.get(id) || null,
    createElement: (tag) => createMockElement('', tag),
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    execCommand: () => true,
    addEventListener: (ev, fn) => {
      if (!docListeners[ev]) docListeners[ev] = [];
      docListeners[ev].push(fn);
    },
    removeEventListener: (ev, fn) => {
      if (!docListeners[ev]) return;
      docListeners[ev] = docListeners[ev].filter((f) => f !== fn);
    },
  };

  const storageMap = new Map();
  const localStorageMock = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
  };

  const locationMock = {
    pathname: lang === 'es' ? '/es/games/top_transfers.html' : '/games/top_transfers.html',
    hostname: 'localhost',
    href:
      lang === 'es'
        ? 'http://localhost:8000/es/games/top_transfers.html'
        : 'http://localhost:8000/games/top_transfers.html',
    search: '',
  };

  let fetchResolver = null;
  const fetchMock = (url, init) => {
    if (opts.fetchMock) return opts.fetchMock(url, init);
    return new Promise((resolve) => {
      fetchResolver = resolve;
    });
  };

  const intervals = [];
  let nextIntervalId = 1;

  function mockSetTimeout(fn, delay) {
    const id = nextTimerId++;
    timers.push({ id, fn, delay: delay || 0, cleared: false });
    return id;
  }
  function mockClearTimeout(id) {
    const t = timers.find((item) => item.id === id);
    if (t) t.cleared = true;
  }
  function mockSetInterval(fn, delay) {
    const id = nextIntervalId++;
    intervals.push({ id, fn, delay: delay || 0, cleared: false });
    return id;
  }
  function mockClearInterval(id) {
    const item = intervals.find((x) => x.id === id);
    if (item) item.cleared = true;
  }

  function flushTimeouts(maxDelay = 100) {
    const toRun = timers.filter((t) => !t.cleared && t.delay <= maxDelay);
    toRun.forEach((t) => {
      t.cleared = true;
      t.fn();
    });
  }

  const windowMock = {
    location: locationMock,
    localStorage: localStorageMock,
    document: documentMock,
    navigator: {
      clipboard: opts.clipboard || null,
      userAgent: 'node-test',
    },
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    addEventListener: () => {},
    removeEventListener: () => {},
    scrollTo: () => {},
    open: () => {},
    setTimeout: mockSetTimeout,
    clearTimeout: mockClearTimeout,
    setInterval: mockSetInterval,
    clearInterval: mockClearInterval,
    fetch: fetchMock,
    AbortController: global.AbortController,
  };

  const i18nCode = opts.withoutI18n
    ? ''
    : fs.readFileSync(path.join(ROOT_DIR, 'games', 'footy-i18n.js'), 'utf8');
  const uiCode = fs.readFileSync(path.join(ROOT_DIR, 'games', 'footy-ui.js'), 'utf8');

  const runner = new Function(
    'window',
    'document',
    'localStorage',
    'location',
    'navigator',
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
    'fetch',
    'AbortController',
    `${i18nCode}\nvar FootyI18n = window.FootyI18n;\n${uiCode}\nreturn { FootyI18n: window.FootyI18n, FootyUI: window.FootyUI };`
  );

  const exportsObj = runner(
    windowMock,
    documentMock,
    localStorageMock,
    locationMock,
    windowMock.navigator,
    mockSetTimeout,
    mockClearTimeout,
    mockSetInterval,
    mockClearInterval,
    fetchMock,
    global.AbortController
  );

  return {
    window: windowMock,
    document: documentMock,
    FootyI18n: exportsObj.FootyI18n,
    FootyUI: exportsObj.FootyUI,
    createMockElement,
    flushTimeouts,
    intervals,
    getFetchResolver: () => fetchResolver,
  };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

// 1. Live regions mounted on initial render with exact ARIA attributes
test('FootyAnnouncer mounts persistent #fa-live-polite and #fa-live-assertive on init', () => {
  const h = createHarness('en');
  const polite = h.document.getElementById('fa-live-polite');
  const assertive = h.document.getElementById('fa-live-assertive');

  assert.ok(polite, '#fa-live-polite should exist on DOM ready');
  assert.strictEqual(polite.getAttribute('role'), 'status');
  assert.strictEqual(polite.getAttribute('aria-live'), 'polite');
  assert.strictEqual(polite.getAttribute('aria-atomic'), 'true');
  assert.ok(polite.classList.contains('fa-sr-only'), '#fa-live-polite should have .fa-sr-only');

  assert.ok(assertive, '#fa-live-assertive should exist on DOM ready');
  assert.strictEqual(assertive.getAttribute('role'), 'alert');
  assert.strictEqual(assertive.getAttribute('aria-live'), 'assertive');
  assert.strictEqual(assertive.getAttribute('aria-atomic'), 'true');
  assert.ok(
    assertive.classList.contains('fa-sr-only'),
    '#fa-live-assertive should have .fa-sr-only'
  );

  assert.strictEqual(typeof h.FootyUI.FootyAnnouncer.announce, 'function');
  assert.strictEqual(typeof h.FootyUI.announce, 'function');
});

// 2. Emoji stripping preserves English and Spanish characters
test('FootyAnnouncer.stripEmojis removes decorative emojis while preserving EN & ES text', () => {
  const h = createHarness('es');
  assert.strictEqual(
    h.FootyUI.FootyAnnouncer.stripEmojis('Result copied to clipboard! 📋'),
    'Result copied to clipboard!'
  );
  assert.strictEqual(h.FootyUI.FootyAnnouncer.stripEmojis('¡+1 Vida! ❤️'), '¡+1 Vida!');
  assert.strictEqual(
    h.FootyUI.FootyAnnouncer.stripEmojis('VAR CORRIGE: ¡Gol Válido! +1 Vida Restaurada 📺⚽'),
    'VAR CORRIGE: ¡Gol Válido! +1 Vida Restaurada'
  );
});

// 3. Repeated identical messages clear and re-insert across timeout
test('Repeated identical assertive messages clear synchronously and re-insert across timeout', () => {
  const h = createHarness('en');
  const assertive = h.document.getElementById('fa-live-assertive');

  h.FootyUI.announce('Please select a player name from the dropdown.', 'assertive');
  assert.strictEqual(assertive.textContent, '', 'should clear synchronously before re-inserting');
  h.flushTimeouts();
  assert.strictEqual(assertive.textContent, 'Please select a player name from the dropdown.');

  // Repeat exact same message
  h.FootyUI.announce('Please select a player name from the dropdown.', 'assertive');
  assert.strictEqual(
    assertive.textContent,
    '',
    'second identical call should clear synchronously first'
  );
  h.flushTimeouts();
  assert.strictEqual(assertive.textContent, 'Please select a player name from the dropdown.');
});

// 4. toast() routes info/success to polite and error to assertive
test('toast() routes info/success politely and error assertively', () => {
  const h = createHarness('en');
  const polite = h.document.getElementById('fa-live-polite');
  const assertive = h.document.getElementById('fa-live-assertive');

  h.FootyUI.toast('Hint revealed! 💡', 'info');
  h.flushTimeouts();
  assert.strictEqual(polite.textContent, 'Hint revealed!');
  assert.strictEqual(assertive.textContent, '');

  h.FootyUI.toast('Network error! ❌', 'error');
  h.flushTimeouts();
  assert.strictEqual(assertive.textContent, 'Network error!');
});

// 5. share() / _fallbackShare() announces clipboard copy confirmation politely (EN & ES)
test('share() announces localized clipboard confirmation politely in EN and ES', () => {
  const hEn = createHarness('en');
  hEn.FootyUI.share({ gameId: 'top_transfers', won: true, score: 5, maxScore: 5, lives: 3 });
  hEn.flushTimeouts();
  assert.strictEqual(
    hEn.document.getElementById('fa-live-polite').textContent,
    'Result copied to clipboard!'
  );

  const hEs = createHarness('es');
  hEs.FootyUI.share({ gameId: 'top_transfers', won: true, score: 5, maxScore: 5, lives: 3 });
  hEs.flushTimeouts();
  assert.strictEqual(
    hEs.document.getElementById('fa-live-polite').textContent,
    '¡Resultado copiado al portapapeles!'
  );
});

// 6. showFeedback() speaks once politely without double-speaking and appends VAR note when canShowVar
test('showFeedback() avoids double-speaking and appends VAR note when VAR appeal is available', () => {
  const h = createHarness('en');
  const polite = h.document.getElementById('fa-live-polite');
  const assertive = h.document.getElementById('fa-live-assertive');

  h.FootyUI.showFeedback({
    isCorrect: false,
    title: 'WRONG GUESS',
    message: 'Lionel Messi is not on this list.',
    guess: 'Lionel Messi',
    gameId: 'top_transfers',
    canVar: true,
  });
  h.flushTimeouts();

  assert.strictEqual(
    assertive.textContent,
    '',
    'showFeedback should not also trigger assertive toast speech'
  );
  assert.strictEqual(
    polite.textContent,
    'WRONG GUESS — Lionel Messi is not on this list. VAR appeal button available.'
  );

  const backdrop = h.document.querySelector('.fa-feedback-backdrop');
  assert.ok(backdrop, 'feedback backdrop should exist');
  assert.strictEqual(
    backdrop.getAttribute('aria-live'),
    null,
    '.fa-feedback-backdrop must not have aria-live'
  );
  assert.strictEqual(
    backdrop.getAttribute('role'),
    null,
    '.fa-feedback-backdrop must not have role'
  );
});

// 6b. Final-life showFeedback() opens FootyDialog, focuses #fa-feedback-var-btn, and announces EN/ES guidance once
test('Final-life showFeedback() opens FootyDialog with focused Check VAR and localized EN/ES announcement', () => {
  const hEn = createHarness('en');
  const politeEn = hEn.document.getElementById('fa-live-polite');
  const assertiveEn = hEn.document.getElementById('fa-live-assertive');
  const livesEn = new hEn.FootyUI.FootyLives({ initial: 1 });
  livesEn.lose(1, { deferDead: true });
  hEn.flushTimeouts();
  politeEn.textContent = '';

  hEn.FootyUI.showFeedback({
    isCorrect: false,
    title: 'WRONG GUESS',
    message: 'Lionel Messi is not on this list.',
    guess: 'Lionel Messi',
    gameId: 'top_transfers',
    canVar: true,
    livesCtrl: livesEn,
  });
  hEn.flushTimeouts();

  assert.strictEqual(assertiveEn.textContent, '');
  assert.strictEqual(
    politeEn.textContent,
    'WRONG GUESS — Lionel Messi is not on this list. Final life. Check VAR or End Match.'
  );
  const bdEn = hEn.document.querySelector('.fa-feedback-backdrop');
  assert.ok(bdEn, 'EN final-life backdrop should exist');
  assert.strictEqual(bdEn.getAttribute('role'), 'dialog');
  assert.strictEqual(bdEn.getAttribute('aria-modal'), 'true');
  assert.strictEqual(bdEn.getAttribute('data-var-defer'), 'true');
  assert.strictEqual(hEn.document.activeElement?.id, 'fa-feedback-var-btn');
  assert.ok(hEn.document.querySelector('#fa-feedback-end-btn'));

  const hEs = createHarness('es');
  const politeEs = hEs.document.getElementById('fa-live-polite');
  const livesEs = new hEs.FootyUI.FootyLives({ initial: 1 });
  livesEs.lose(1, { deferDead: true });
  hEs.flushTimeouts();
  politeEs.textContent = '';

  hEs.FootyUI.showFeedback({
    isCorrect: false,
    title: '¡INCORRECTO!',
    message: 'Lionel Messi no está en la lista.',
    guess: 'Lionel Messi',
    gameId: 'top_transfers',
    canVar: true,
    livesCtrl: livesEs,
  });
  hEs.flushTimeouts();

  assert.strictEqual(
    politeEs.textContent,
    '¡INCORRECTO! — Lionel Messi no está en la lista. Última vida. Revisar VAR o Terminar partido.'
  );
  assert.strictEqual(hEs.document.activeElement?.id, 'fa-feedback-var-btn');
  assert.ok(hEs.document.querySelector('#fa-feedback-end-btn'));
});

// 7. FootyLives announces lose() and set(), skips initial render and add() bonus-life duplicate
test('FootyLives announces localized life changes on lose()/set() and skips duplicate on add()', () => {
  const h = createHarness('es');
  const counter = h.createMockElement('lives-counter', 'span');
  h.document.body.appendChild(counter);
  const polite = h.document.getElementById('fa-live-polite');

  const lives = new h.FootyUI.FootyLives({ initial: 3, counterId: 'lives-counter' });
  h.flushTimeouts();
  assert.strictEqual(polite.textContent, '', 'initial render must stay quiet');

  lives.lose(1);
  h.flushTimeouts();
  assert.strictEqual(polite.textContent, 'Quedan 2 vidas');

  lives.lose(1);
  h.flushTimeouts();
  assert.strictEqual(polite.textContent, 'Queda 1 vida');

  lives.set(0);
  h.flushTimeouts();
  assert.strictEqual(polite.textContent, 'No quedan vidas');

  // add() triggers toast() once — should NOT duplicate with FootyLives announcement
  lives.add(1, 'bonus');
  h.flushTimeouts();
  assert.strictEqual(polite.textContent, '¡+1 Vida!', 'add() should only announce via toast()');
});

// 8. FootyModal.show() announces outcome/title/score when !isRestore and stays quiet when isRestore
test('FootyModal.show() announces politely on end-game and stays quiet on isRestore', () => {
  const h = createHarness('en');
  const modal = h.createMockElement('result-modal', 'div');
  const title = h.createMockElement('modal-title', 'h3');
  const msg = h.createMockElement('modal-message', 'p');
  const score = h.createMockElement('modal-score', 'span');
  modal.appendChild(title);
  modal.appendChild(msg);
  modal.appendChild(score);
  h.document.body.appendChild(modal);

  const polite = h.document.getElementById('fa-live-polite');
  const modalCtrl = new h.FootyUI.FootyModal({ modalId: 'result-modal' });

  modalCtrl.show({ won: true, score: 5, maxScore: 5, isRestore: true });
  h.flushTimeouts();
  assert.strictEqual(polite.textContent, '', 'isRestore: true must stay quiet');

  modalCtrl.show({ won: true, score: 5, maxScore: 5, isRestore: false });
  h.flushTimeouts();
  assert.strictEqual(polite.textContent, 'COMPLETED! Final score 5 out of 5.');
});

// 9. startVarReview() announces once on start, stays quiet during 800ms rotating spinner, announces once on decision
test('startVarReview() announces start and decision once, keeping 800ms spinner silent', async () => {
  const h = createHarness('en');
  const polite = h.document.getElementById('fa-live-polite');
  const assertive = h.document.getElementById('fa-live-assertive');

  h.FootyUI.startVarReview({
    guess: 'Pedri',
    gameId: 'top_transfers',
    puzzleNum: 139,
  });
  h.flushTimeouts();
  assert.strictEqual(polite.textContent, 'VAR review started for Pedri.');

  // Clear region and tick the 800ms rotating #var-status-text interval multiple times
  polite.textContent = '';
  assertive.textContent = '';
  const spinnerInterval = h.intervals.find((i) => !i.cleared && i.delay === 800);
  assert.ok(spinnerInterval, 'expected 800ms VAR status spinner interval');
  spinnerInterval.fn();
  spinnerInterval.fn();
  h.flushTimeouts();
  assert.strictEqual(
    polite.textContent,
    '',
    '800ms spinner rotation must not trigger polite speech'
  );
  assert.strictEqual(
    assertive.textContent,
    '',
    '800ms spinner rotation must not trigger assertive speech'
  );

  // Resolve VAR request with accepted decision
  const resolveFetch = h.getFetchResolver();
  assert.ok(resolveFetch, 'fetch resolver should be captured');
  resolveFetch({
    text: async () =>
      JSON.stringify({ accepted: true, reason: 'Confirmed in official transfer records.' }),
  });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  h.flushTimeouts();
  assert.strictEqual(
    polite.textContent,
    'VAR overruled: appeal upheld. Confirmed in official transfer records.'
  );
});

// 10. Static verification across all 11 templates, compiled EN/ES game pages, and CSS
test('All 11 templates and compiled EN/ES pages expose role="alert" aria-atomic="true" on #error-message', () => {
  const css = fs.readFileSync(path.join(ROOT_DIR, 'games', 'footy-ui.css'), 'utf8');
  assert.ok(css.includes('.fa-sr-only'), 'games/footy-ui.css must define .fa-sr-only');

  const games = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'games.json'), 'utf8')).filter(
    (g) => g.status !== 'coming_soon'
  );
  assert.strictEqual(games.length, 12, 'expected 12 live games');

  const top10Games = new Set(['top_transfers', 'top_scorers']);
  const top10Engine = fs.readFileSync(
    path.join(ROOT_DIR, 'games', 'footy-top10-engine.js'),
    'utf8'
  );
  const accessibilitySrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'footy-ui', 'js', 'accessibility.js'),
    'utf8'
  );
  assert.ok(
    accessibilitySrc.includes('export function showGuessError') &&
      accessibilitySrc.includes("FootyAnnouncer.announce(msg, 'assertive')"),
    'src/footy-ui/js/accessibility.js showGuessError() must announce assertively'
  );
  const hasAnnounceOrHelper = (code) =>
    code.includes('FootyUI.announce(') ||
    code.includes('FootyUI.reportCatalogError(') ||
    code.includes('FootyUI.showGuessError(');
  assert.ok(
    hasAnnounceOrHelper(top10Engine),
    'games/footy-top10-engine.js must route validation error through FootyUI.announce or FootyUI.reportCatalogError'
  );

  const alertRe = /<div[^>]*id="error-message"[^>]*role="alert"[^>]*aria-atomic="true"/;
  for (const g of games) {
    const tplPath = path.join(ROOT_DIR, 'templates', `${g.id}_template.html`);
    const enPath = path.join(ROOT_DIR, 'games', `${g.id}.html`);
    const esPath = path.join(ROOT_DIR, 'es', 'games', `${g.id}.html`);

    const engineCode = fs.readFileSync(path.join(ROOT_DIR, 'src', 'engines', `${g.id}.js`), 'utf8');
    if (top10Games.has(g.id)) {
      assert.ok(
        engineCode.includes('FootyTop10.init('),
        `src/engines/${g.id}.js must call FootyTop10.init(`
      );
    } else if (g.id !== 'this_and_that') {
      assert.ok(
        hasAnnounceOrHelper(engineCode),
        `src/engines/${g.id}.js must route validation error through FootyUI.announce or FootyUI.reportCatalogError`
      );
    }

    for (const p of [tplPath, enPath, esPath]) {
      const html = fs.readFileSync(p, 'utf8');
      assert.ok(
        alertRe.test(html),
        `${p} must have role="alert" aria-atomic="true" on #error-message`
      );
      assert.ok(
        html.includes(`engines/${g.id}.min.js?v=`),
        `${p} must load versioned engines/${g.id}.min.js`
      );
      if (top10Games.has(g.id)) {
        assert.ok(
          html.includes('footy-top10-engine.min.js'),
          `${p} must load games/footy-top10-engine.min.js`
        );
      }
    }
  }
});

// 11. announceHint() and announceReveal() format localized EN/ES output and fallback without FootyI18n
test('announceHint() and announceReveal() work in EN, ES, and without FootyI18n', () => {
  const hEn = createHarness('en');
  const politeEn = hEn.document.getElementById('fa-live-polite');
  assert.strictEqual(typeof hEn.FootyUI.announceHint, 'function');
  assert.strictEqual(typeof hEn.FootyUI.announceReveal, 'function');
  assert.strictEqual(typeof hEn.FootyUI.FootyAnnouncer.announceHint, 'function');
  assert.strictEqual(typeof hEn.FootyUI.FootyAnnouncer.announceReveal, 'function');

  hEn.FootyUI.announceHint(['Ajax to Barcelona 💡', '€86m', '2019']);
  hEn.flushTimeouts();
  assert.strictEqual(politeEn.textContent, 'Hint revealed: Ajax to Barcelona, €86m, 2019');

  hEn.FootyUI.announceReveal('Frenkie de Jong', { type: 'player' });
  hEn.flushTimeouts();
  assert.strictEqual(politeEn.textContent, 'Player revealed: Frenkie de Jong');

  hEn.FootyUI.announceReveal('Borussia Dortmund', { type: 'step' });
  hEn.flushTimeouts();
  assert.strictEqual(politeEn.textContent, 'Step revealed: Borussia Dortmund');

  // Empty details should be a no-op
  politeEn.textContent = '';
  assert.strictEqual(hEn.FootyUI.announceHint('   '), '');
  assert.strictEqual(hEn.FootyUI.announceReveal(''), '');
  hEn.flushTimeouts();
  assert.strictEqual(politeEn.textContent, '');

  // Spanish with FootyI18n
  const hEs = createHarness('es');
  const politeEs = hEs.document.getElementById('fa-live-polite');
  hEs.FootyUI.announceHint('Posición: Delantero, Iniciales: L. M.');
  hEs.flushTimeouts();
  assert.strictEqual(politeEs.textContent, 'Pista revelada: Posición: Delantero, Iniciales: L. M.');

  hEs.FootyUI.announceReveal('Lionel Messi', { type: 'player' });
  hEs.flushTimeouts();
  assert.strictEqual(politeEs.textContent, 'Jugador revelado: Lionel Messi');

  hEs.FootyUI.announceReveal('Real Madrid', { type: 'step' });
  hEs.flushTimeouts();
  assert.strictEqual(politeEs.textContent, 'Paso revelado: Real Madrid');

  // Fallback without FootyI18n (EN & ES)
  const hEnNoI18n = createHarness('en', { withoutI18n: true });
  assert.strictEqual(hEnNoI18n.FootyI18n, undefined);
  hEnNoI18n.FootyUI.announceHint('20 goals, Arsenal');
  hEnNoI18n.flushTimeouts();
  assert.strictEqual(
    hEnNoI18n.document.getElementById('fa-live-polite').textContent,
    'Hint revealed: 20 goals, Arsenal'
  );

  hEnNoI18n.FootyUI.announceReveal('Thierry Henry');
  hEnNoI18n.flushTimeouts();
  assert.strictEqual(
    hEnNoI18n.document.getElementById('fa-live-polite').textContent,
    'Player revealed: Thierry Henry'
  );

  hEnNoI18n.FootyUI.announceReveal('Monaco', { type: 'step' });
  hEnNoI18n.flushTimeouts();
  assert.strictEqual(
    hEnNoI18n.document.getElementById('fa-live-polite').textContent,
    'Step revealed: Monaco'
  );

  const hEsNoI18n = createHarness('es', { withoutI18n: true });
  assert.strictEqual(hEsNoI18n.FootyI18n, undefined);
  hEsNoI18n.FootyUI.announceHint('20 goles, Arsenal');
  hEsNoI18n.flushTimeouts();
  assert.strictEqual(
    hEsNoI18n.document.getElementById('fa-live-polite').textContent,
    'Pista revelada: 20 goles, Arsenal'
  );

  hEsNoI18n.FootyUI.announceReveal('Thierry Henry');
  hEsNoI18n.flushTimeouts();
  assert.strictEqual(
    hEsNoI18n.document.getElementById('fa-live-polite').textContent,
    'Jugador revelado: Thierry Henry'
  );

  hEsNoI18n.FootyUI.announceReveal('Mónaco', { type: 'step' });
  hEsNoI18n.flushTimeouts();
  assert.strictEqual(
    hEsNoI18n.document.getElementById('fa-live-polite').textContent,
    'Paso revelado: Mónaco'
  );
});

// 12. announceReveal() followed by FootyLives.lose() batches into one polite utterance
test('announceReveal() followed by FootyLives.lose() produces one combined polite utterance', () => {
  const hEn = createHarness('en');
  const counterEn = hEn.createMockElement('lives-counter', 'span');
  hEn.document.body.appendChild(counterEn);
  const livesEn = new hEn.FootyUI.FootyLives({ initial: 3, counterId: 'lives-counter' });
  hEn.flushTimeouts();

  hEn.FootyUI.announceReveal('Luka Modric', { type: 'player' });
  livesEn.lose(1);
  hEn.flushTimeouts();
  assert.strictEqual(
    hEn.document.getElementById('fa-live-polite').textContent,
    'Player revealed: Luka Modric. 2 lives remaining'
  );

  const hEs = createHarness('es');
  const counterEs = hEs.createMockElement('lives-counter', 'span');
  hEs.document.body.appendChild(counterEs);
  const livesEs = new hEs.FootyUI.FootyLives({ initial: 2, counterId: 'lives-counter' });
  hEs.flushTimeouts();

  hEs.FootyUI.announceReveal('Luka Modric', { type: 'player' });
  livesEs.lose(1);
  hEs.flushTimeouts();
  assert.strictEqual(
    hEs.document.getElementById('fa-live-polite').textContent,
    'Jugador revelado: Luka Modric. Queda 1 vida'
  );
});

// 13. Static checks across all 7 affected templates and compiled EN/ES pages
test('All 7 affected templates and compiled EN/ES pages use announceHint/announceReveal and silence bare hint toasts', () => {
  const expectedCalls = [
    { id: 'top_transfers', calls: ['FootyUI.announceHint(', 'FootyUI.announceReveal('] },
    { id: 'top_scorers', calls: ['FootyUI.announceHint(', 'FootyUI.announceReveal('] },
    { id: 'club_connect', calls: ['FootyUI.announceHint('] },
    { id: 'passport_fc', calls: ['FootyUI.announceHint('] },
    { id: 'anyone_but', calls: ['FootyUI.announceHint('] },
    { id: 'transfer_destination', calls: ['FootyUI.announceReveal('] },
    { id: 'this_and_that', calls: ['FootyUI.announceReveal('] },
  ];

  const unsilencedHintToastRe = /FootyUI\.toast\(\s*hintToastMsg\s*,\s*['"]info['"]\s*\)/;
  const unsilencedInlineHintToastRe =
    /FootyUI\.toast\([^)]*(?:Hint revealed|¡Pista revelada)[^)]*,\s*['"]info['"]\s*\)/;

  const top10Games = new Set(['top_transfers', 'top_scorers']);
  const top10Engine = fs.readFileSync(
    path.join(ROOT_DIR, 'games', 'footy-top10-engine.js'),
    'utf8'
  );
  assert.ok(
    top10Engine.includes('FootyUI.announceHint('),
    'games/footy-top10-engine.js must call FootyUI.announceHint('
  );
  assert.ok(
    top10Engine.includes('FootyUI.announceReveal('),
    'games/footy-top10-engine.js must call FootyUI.announceReveal('
  );
  assert.strictEqual(
    unsilencedHintToastRe.test(top10Engine),
    false,
    'games/footy-top10-engine.js must not pass bare toast_hint_revealed to an un-silenced FootyUI.toast call'
  );
  assert.strictEqual(
    unsilencedInlineHintToastRe.test(top10Engine),
    false,
    'games/footy-top10-engine.js must not pass bare hint revealed message to an un-silenced FootyUI.toast call'
  );

  for (const entry of expectedCalls) {
    const tplPath = path.join(ROOT_DIR, 'templates', `${entry.id}_template.html`);
    const enPath = path.join(ROOT_DIR, 'games', `${entry.id}.html`);
    const esPath = path.join(ROOT_DIR, 'es', 'games', `${entry.id}.html`);
    const engineCode = fs.readFileSync(
      path.join(ROOT_DIR, 'src', 'engines', `${entry.id}.js`),
      'utf8'
    );

    if (top10Games.has(entry.id)) {
      assert.ok(
        engineCode.includes('FootyTop10.init('),
        `src/engines/${entry.id}.js must call FootyTop10.init(`
      );
    } else {
      for (const fnCall of entry.calls) {
        assert.ok(engineCode.includes(fnCall), `src/engines/${entry.id}.js must call ${fnCall}`);
      }
    }
    assert.strictEqual(
      unsilencedHintToastRe.test(engineCode),
      false,
      `src/engines/${entry.id}.js must not pass bare toast_hint_revealed to an un-silenced FootyUI.toast call`
    );
    assert.strictEqual(
      unsilencedInlineHintToastRe.test(engineCode),
      false,
      `src/engines/${entry.id}.js must not pass bare hint revealed message to an un-silenced FootyUI.toast call`
    );

    for (const p of [tplPath, enPath, esPath]) {
      const html = fs.readFileSync(p, 'utf8');
      assert.ok(
        html.includes(`engines/${entry.id}.min.js?v=`),
        `${p} must load versioned engines/${entry.id}.min.js`
      );
      if (top10Games.has(entry.id)) {
        assert.ok(
          html.includes('footy-top10-engine.min.js'),
          `${p} must load games/footy-top10-engine.min.js`
        );
      }
    }
  }

  // Verify this_and_that calls FootyUI.announceReveal before livesCtrl.lose()
  const tatTpl = fs.readFileSync(path.join(ROOT_DIR, 'src', 'engines', 'this_and_that.js'), 'utf8');
  const revealIdx = tatTpl.indexOf('FootyUI.announceReveal(name');
  const loseIdx = tatTpl.indexOf('livesCtrl.lose()', revealIdx);
  assert.ok(
    revealIdx !== -1 && loseIdx > revealIdx,
    'this_and_that must call FootyUI.announceReveal before livesCtrl.lose()'
  );
});

// Wait for async test (test 9) to settle
setTimeout(() => {
  console.log(`\n✅ All ${passed} FootyAnnouncer accessibility tests passed!`);
}, 50);
