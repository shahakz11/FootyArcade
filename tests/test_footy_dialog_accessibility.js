const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('=== Testing FootyDialog Controller & Modal Accessibility ===');

function createHarness(lang = 'en') {
  const mockById = new Map();
  const docListeners = {};
  let activeElement = null;

  function createMockElement(id, tagName = 'div') {
    const classes = new Set();
    const attrs = new Map();
    const children = [];
    const listeners = {};
    let text = '';
    let html = '';

    const el = {
      id: id || '',
      tagName: tagName.toUpperCase(),
      children,
      get firstElementChild() {
        return children[0] || null;
      },
      parentNode: null,
      style: {},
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
        // Minimal HTML parser for headings, buttons, selects, inputs, textareas, forms with id/for/aria-label
        const tagRe = /<(h[1-6]|button|select|textarea|input|label|div|form)\b([^>]*)>/gi;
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
          if (/style="[^"]*display:\s*none/i.test(attrStr)) {
            child.style.display = 'none';
          }
          child.parentNode = el;
          children.push(child);
          if (child.id) mockById.set(child.id, child);
        }
      },
      focus: () => {
        activeElement = el;
      },
      remove: () => {
        el.isConnected = false;
        if (el.parentNode) {
          const idx = el.parentNode.children.indexOf(el);
          if (idx !== -1) el.parentNode.children.splice(idx, 1);
          el.parentNode = null;
        }
        if (el.id && mockById.get(el.id) === el) mockById.delete(el.id);
      },
      appendChild: (child) => {
        child.parentNode = el;
        child.isConnected = true;
        children.push(child);
        if (child.id) mockById.set(child.id, child);
        return child;
      },
      insertBefore: (child, ref) => {
        child.parentNode = el;
        child.isConnected = true;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, child);
        else children.push(child);
        if (child.id) mockById.set(child.id, child);
        return child;
      },
      contains: (target) => {
        if (target === el) return true;
        return children.some((c) => c.contains && c.contains(target));
      },
      get options() {
        return children.filter((c) => c.tagName === 'OPTION');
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
            if (p === 'h1' || p === 'h2' || p === 'h3' || p === 'h4' || p === 'h5' || p === 'h6') {
              return node.tagName === p.toUpperCase();
            }
            if (p.startsWith('button')) return node.tagName === 'BUTTON' && !node.disabled;
            if (p.startsWith('select')) return node.tagName === 'SELECT' && !node.disabled;
            if (p.startsWith('textarea')) return node.tagName === 'TEXTAREA' && !node.disabled;
            if (p.startsWith('input'))
              return (
                node.tagName === 'INPUT' && !node.disabled && node.getAttribute('type') !== 'hidden'
              );
            if (p.startsWith('a[')) return node.tagName === 'A' && node.hasAttribute('href');
            if (p.startsWith('[tabindex]')) {
              const ti = node.getAttribute('tabindex');
              return ti !== null && ti !== '-1';
            }
            return node.tagName === p.toUpperCase();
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
      addEventListener: (evt, handler) => {
        if (!listeners[evt]) listeners[evt] = [];
        listeners[evt].push(handler);
      },
      removeEventListener: (evt, handler) => {
        if (!listeners[evt]) return;
        listeners[evt] = listeners[evt].filter((h) => h !== handler);
      },
      _dispatch: (evt, eventObj = {}) => {
        eventObj.target = eventObj.target || el;
        (listeners[evt] || []).forEach((h) => h(eventObj));
        if (evt === 'click' && typeof el.onclick === 'function') {
          el.onclick(eventObj);
        }
      },
    };
    if (el.id) mockById.set(el.id, el);
    return el;
  }

  const body = createMockElement('body', 'body');
  const win = {
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false }),
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    location: {
      hostname: 'localhost',
      search: '',
      pathname: lang === 'es' ? '/es/games/top_transfers.html' : '/games/top_transfers.html',
      href:
        lang === 'es'
          ? 'http://localhost:8000/es/games/top_transfers.html'
          : 'http://localhost:8000/games/top_transfers.html',
    },
  };

  const doc = {
    readyState: 'complete',
    documentElement: { lang },
    body,
    get activeElement() {
      return activeElement;
    },
    set activeElement(v) {
      activeElement = v;
    },
    getElementById: (id) => mockById.get(id) || null,
    createElement: (tag) => createMockElement('', tag),
    querySelector: (sel) => {
      if (typeof sel === 'string' && sel.startsWith('#') && !/[\s,.:[]/.test(sel.slice(1))) {
        return mockById.get(sel.slice(1)) || null;
      }
      return body.querySelector(sel);
    },
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    addEventListener: (evt, handler) => {
      if (!docListeners[evt]) docListeners[evt] = [];
      docListeners[evt].push(handler);
    },
    removeEventListener: () => {},
    _dispatch: (evt, eventObj = {}) => {
      eventObj.target = eventObj.target || activeElement || body;
      (docListeners[evt] || []).forEach((h) => h(eventObj));
    },
  };

  global.window = win;
  global.document = doc;
  global.navigator = { userAgent: 'Mozilla/5.0' };
  global.location = win.location;
  global.localStorage = win.localStorage;
  global.sessionStorage = win.sessionStorage;
  global.fetch = () =>
    Promise.resolve({
      ok: true,
      text: () => Promise.resolve('{"accepted":true,"reason":"Verified"}'),
      json: () => Promise.resolve({}),
    });

  // Pre-populate #how-to-play-btn and #how-to-play-modal and #result-modal before loading footy-ui.js
  const main = createMockElement('main-content', 'main');
  const htpBtn = createMockElement('how-to-play-btn', 'button');
  main.appendChild(htpBtn);
  body.appendChild(main);

  const toastContainer = createMockElement('fa-toast-container', 'div');
  body.appendChild(toastContainer);

  const htpModal = createMockElement('how-to-play-modal', 'div');
  htpModal.classList.add('hidden');
  const htpHeading = createMockElement('', 'h3');
  htpHeading.textContent = 'HOW TO PLAY';
  const htpClose1 = createMockElement('close-how-to-play-btn', 'button');
  const htpClose2 = createMockElement('close-how-to-play-btn2', 'button');
  htpModal.appendChild(htpHeading);
  htpModal.appendChild(htpClose1);
  htpModal.appendChild(htpClose2);
  body.appendChild(htpModal);

  const resultModal = createMockElement('result-modal', 'div');
  resultModal.classList.add('hidden');
  const resultCloseBtn = createMockElement('modal-close-btn', 'button');
  const resultTitle = createMockElement('modal-title', 'h3');
  const resultShareBtn = createMockElement('modal-share-btn', 'button');
  const resultCloseBtn2 = createMockElement('modal-close-btn2', 'button');
  resultModal.appendChild(resultCloseBtn);
  resultModal.appendChild(resultTitle);
  resultModal.appendChild(resultShareBtn);
  resultModal.appendChild(resultCloseBtn2);
  body.appendChild(resultModal);

  const rootDir = path.join(__dirname, '..');
  const i18nCode = fs.readFileSync(path.join(rootDir, 'games', 'footy-i18n.js'), 'utf8');
  eval(i18nCode);
  global.FootyI18n = win.FootyI18n;

  const footyUiCode = fs.readFileSync(path.join(rootDir, 'games', 'footy-ui.js'), 'utf8');
  eval(footyUiCode);

  return {
    FootyUI: win.FootyUI,
    doc,
    body,
    main,
    toastContainer,
    htpBtn,
    htpModal,
    htpHeading,
    htpClose1,
    htpClose2,
    resultModal,
    resultCloseBtn,
    createMockElement,
  };
}

// ── Test 1: How To Play modal open, ARIA, Tab trap, background aria-hidden fallback, Escape & focus restore ──
{
  const h = createHarness('en');
  assert(h.FootyUI.FootyDialog, 'FootyDialog must be exposed on FootyUI');

  h.htpBtn.focus();
  assert.strictEqual(h.doc.activeElement, h.htpBtn);

  h.htpBtn._dispatch('click');
  assert(!h.htpModal.classList.contains('hidden'), 'HTP modal should open');
  assert.strictEqual(h.htpModal.getAttribute('role'), 'dialog');
  assert.strictEqual(h.htpModal.getAttribute('aria-modal'), 'true');
  assert.strictEqual(
    h.htpHeading.id,
    'how-to-play-modal-title',
    'Deterministic heading ID assigned'
  );
  assert.strictEqual(h.htpModal.getAttribute('aria-labelledby'), 'how-to-play-modal-title');
  assert.strictEqual(h.doc.activeElement, h.htpClose1, 'Focus moves to first focusable element');
  assert.strictEqual(
    h.main.getAttribute('aria-hidden'),
    'true',
    'Background sibling hidden via aria-hidden fallback'
  );
  assert.strictEqual(
    h.toastContainer.getAttribute('aria-hidden'),
    null,
    'Toast container must not be hidden/inert'
  );

  // Cookie consent banner must NOT be exempted from background inert/aria-hidden
  const consentBanner = h.createMockElement('fa-cookie-consent-banner', 'div');
  h.body.appendChild(consentBanner);
  h.FootyUI.FootyDialog.open(h.resultModal);
  assert.strictEqual(
    consentBanner.getAttribute('aria-hidden'),
    'true',
    '#fa-cookie-consent-banner must be hidden/inert while a modal dialog is open'
  );
  h.FootyUI.FootyDialog.close(h.resultModal);
  assert.strictEqual(
    consentBanner.getAttribute('aria-hidden'),
    'true',
    '#fa-cookie-consent-banner remains hidden/inert while underlying HTP modal is still open'
  );

  // Shift+Tab on first focusable wraps to last
  let prevented = false;
  h.doc._dispatch('keydown', {
    key: 'Tab',
    shiftKey: true,
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.strictEqual(prevented, true);
  assert.strictEqual(h.doc.activeElement, h.htpClose2, 'Shift+Tab wraps to last focusable');

  // Tab on last focusable wraps to first
  prevented = false;
  h.doc._dispatch('keydown', {
    key: 'Tab',
    shiftKey: false,
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.strictEqual(prevented, true);
  assert.strictEqual(h.doc.activeElement, h.htpClose1, 'Tab wraps to first focusable');

  // Escape closes modal and restores focus + background state
  h.doc._dispatch('keydown', { key: 'Escape', preventDefault: () => {} });
  assert(h.htpModal.classList.contains('hidden'), 'Escape closes HTP modal');
  assert.strictEqual(h.main.getAttribute('aria-hidden'), null, 'Background sibling restored');
  assert.strictEqual(h.doc.activeElement, h.htpBtn, 'Focus restored to #how-to-play-btn');
  console.log(
    '✓ Test 1 passed: How To Play dialog ARIA, focus trap, Escape, and focus restoration'
  );
}

// ── Test 1b: FootyDialog.focusView helper (selector, element, hidden fallback, empty dialog tabindex="-1", closed no-op) ──
{
  const h = createHarness('en');
  assert.strictEqual(
    typeof h.FootyUI.FootyDialog.focusView,
    'function',
    'FootyDialog.focusView must be exported'
  );

  const dlg = h.createMockElement('test-view-dialog', 'div');
  const btnA = h.createMockElement('view-btn-a', 'button');
  const btnB = h.createMockElement('view-btn-b', 'button');
  const hiddenBtn = h.createMockElement('view-btn-hidden', 'button');
  hiddenBtn.classList.add('hidden');
  dlg.appendChild(btnA);
  dlg.appendChild(btnB);
  dlg.appendChild(hiddenBtn);
  h.body.appendChild(dlg);

  const outsideTrigger = h.createMockElement('view-trigger', 'button');
  h.main.appendChild(outsideTrigger);
  outsideTrigger.focus();

  // Closed dialog is a no-op
  assert.strictEqual(
    h.FootyUI.FootyDialog.focusView(dlg, '#view-btn-b'),
    null,
    'focusView must return null and not move focus when dialog is not open'
  );
  assert.strictEqual(h.doc.activeElement, outsideTrigger);

  // Open dialog -> initial focus on btnA
  h.FootyUI.FootyDialog.open(dlg, { triggerEl: outsideTrigger });
  assert.strictEqual(h.doc.activeElement, btnA);

  // Focus by selector
  const focusedBySel = h.FootyUI.FootyDialog.focusView(dlg, '#view-btn-b');
  assert.strictEqual(focusedBySel, btnB);
  assert.strictEqual(h.doc.activeElement, btnB);

  // Hidden target falls back to first visible focusable element (btnA)
  const focusedFallback = h.FootyUI.FootyDialog.focusView(dlg, '#view-btn-hidden');
  assert.strictEqual(focusedFallback, btnA);
  assert.strictEqual(h.doc.activeElement, btnA);

  // Direct element target (including heading with tabindex="-1")
  const heading = h.createMockElement('view-heading', 'h2');
  heading.setAttribute('tabindex', '-1');
  dlg.appendChild(heading);
  const focusedHeading = h.FootyUI.FootyDialog.focusView(dlg, heading);
  assert.strictEqual(focusedHeading, heading);
  assert.strictEqual(h.doc.activeElement, heading);

  // Empty dialog (no focusable controls) falls back to dialog element with tabindex="-1"
  dlg.innerHTML = '';
  const focusedContainer = h.FootyUI.FootyDialog.focusView(dlg, '#nonexistent');
  assert.strictEqual(focusedContainer, dlg);
  assert.strictEqual(dlg.getAttribute('tabindex'), '-1');
  assert.strictEqual(h.doc.activeElement, dlg);

  // Closing removes added tabindex="-1" and restores focus to trigger
  h.FootyUI.FootyDialog.close(dlg);
  assert.strictEqual(dlg.getAttribute('tabindex'), null);
  assert.strictEqual(h.doc.activeElement, outsideTrigger);
  console.log('✓ Test 1b passed: FootyDialog.focusView helper and fallbacks');
}

// ── Test 1c: FootyDialog.close(el, { restoreFocus: false }) suppresses trigger focus restoration ──
{
  const h = createHarness('en');
  const dlg = h.createMockElement('test-restore-dialog', 'div');
  const insideBtn = h.createMockElement('restore-inside-btn', 'button');
  dlg.appendChild(insideBtn);
  h.body.appendChild(dlg);

  const trigger = h.createMockElement('restore-trigger-btn', 'button');
  h.main.appendChild(trigger);
  trigger.focus();

  let onCloseCalls = 0;
  h.FootyUI.FootyDialog.open(dlg, {
    triggerEl: trigger,
    initialFocus: insideBtn,
    onClose: () => {
      onCloseCalls += 1;
    },
  });
  assert.strictEqual(h.doc.activeElement, insideBtn, 'Opening dialog moves focus inside dialog');
  assert.strictEqual(h.main.getAttribute('aria-hidden'), 'true', 'Background hidden while open');

  const closed = h.FootyUI.FootyDialog.close(dlg, { restoreFocus: false });
  assert.strictEqual(closed, true, 'close with restoreFocus: false returns true');
  assert.strictEqual(
    h.main.getAttribute('aria-hidden'),
    null,
    'Background aria-hidden is still restored when restoreFocus is false'
  );
  assert.strictEqual(
    h.doc.activeElement,
    insideBtn,
    'Trigger focus is NOT restored when restoreFocus is false'
  );
  assert.strictEqual(onCloseCalls, 1, 'onClose callback still fires when restoreFocus is false');

  // Re-open and close with default options -> trigger focus IS restored
  trigger.focus();
  h.FootyUI.FootyDialog.open(dlg, { triggerEl: trigger, initialFocus: insideBtn });
  assert.strictEqual(h.doc.activeElement, insideBtn);
  h.FootyUI.FootyDialog.close(dlg);
  assert.strictEqual(
    h.doc.activeElement,
    trigger,
    'Default close(el) still restores focus to entry.triggerEl'
  );
  console.log('✓ Test 1c passed: FootyDialog.close restoreFocus suppression and default restore');
}

// ── Test 1d: FootyDialog.close falls back to visible #reopen-modal-btn or caller fallback when trigger becomes hidden ──
{
  const h = createHarness('en');
  const dlg = h.createMockElement('test-hidden-trigger-dialog', 'div');
  const insideBtn = h.createMockElement('hidden-trig-inside-btn', 'button');
  dlg.appendChild(insideBtn);
  h.body.appendChild(dlg);

  const giveUpBtn = h.createMockElement('give-up-btn', 'button');
  const reopenBtn = h.createMockElement('reopen-modal-btn', 'button');
  const customFallbackBtn = h.createMockElement('custom-fallback-btn', 'button');
  h.main.appendChild(giveUpBtn);
  h.main.appendChild(reopenBtn);
  h.main.appendChild(customFallbackBtn);

  // Case 1: Original trigger hidden before close -> falls back to visible #reopen-modal-btn
  giveUpBtn.focus();
  h.FootyUI.FootyDialog.open(dlg, { triggerEl: giveUpBtn, initialFocus: insideBtn });
  assert.strictEqual(h.doc.activeElement, insideBtn);
  giveUpBtn.classList.add('hidden');

  h.FootyUI.FootyDialog.close(dlg);
  assert.strictEqual(
    h.doc.activeElement,
    reopenBtn,
    'When trigger is hidden before close, focus must fall back to visible #reopen-modal-btn'
  );

  // Case 2: Caller-provided fallbackFocus takes precedence when trigger is hidden
  giveUpBtn.classList.remove('hidden');
  giveUpBtn.focus();
  h.FootyUI.FootyDialog.open(dlg, {
    triggerEl: giveUpBtn,
    fallbackFocus: customFallbackBtn,
    initialFocus: insideBtn,
  });
  giveUpBtn.classList.add('hidden');

  h.FootyUI.FootyDialog.close(dlg);
  assert.strictEqual(
    h.doc.activeElement,
    customFallbackBtn,
    'Caller-provided fallbackFocus must receive focus when original trigger is hidden'
  );
  console.log('✓ Test 1d passed: FootyDialog.close hidden-trigger fallback focus restoration');
}

// ── Test 2: Feedback modal EN & ES labels, close aria-label, focus restore ──
{
  const hEn = createHarness('en');
  const fbBtn = hEn.doc.getElementById('fa-feedback-btn');
  const fbModal = hEn.doc.getElementById('fa-feedback-modal');
  const fbClose = fbModal.querySelector('#fa-feedback-close');
  const fbTitle = fbModal.querySelector('#fa-feedback-title');

  assert(fbModal, 'Feedback modal created');
  assert(fbTitle, 'Feedback modal has #fa-feedback-title');
  assert.strictEqual(fbModal.getAttribute('role'), 'dialog');
  assert.strictEqual(fbModal.getAttribute('aria-modal'), 'true');
  assert.strictEqual(fbModal.getAttribute('aria-labelledby'), 'fa-feedback-title');
  assert.strictEqual(fbClose.getAttribute('aria-label'), 'Close feedback');
  assert(fbModal.innerHTML.includes('for="fa-feedback-category"'));
  assert(fbModal.innerHTML.includes('for="fa-feedback-message"'));
  assert(fbModal.innerHTML.includes('for="fa-feedback-email"'));

  fbBtn.focus();
  fbBtn._dispatch('click');
  assert(!fbModal.classList.contains('hidden'));
  assert.strictEqual(hEn.doc.activeElement, fbClose);
  hEn.doc._dispatch('keydown', { key: 'Escape', preventDefault: () => {} });
  assert(fbModal.classList.contains('hidden'));
  assert.strictEqual(hEn.doc.activeElement, fbBtn);

  const hEs = createHarness('es');
  const fbModalEs = hEs.doc.getElementById('fa-feedback-modal');
  const fbCloseEs = fbModalEs.querySelector('#fa-feedback-close');
  assert.strictEqual(fbCloseEs.getAttribute('aria-label'), 'Cerrar comentarios');
  console.log('✓ Test 2 passed: Feedback modal EN/ES labels, ARIA, Escape, and focus restoration');
}

// ── Test 3: FootyModal runtime aria-label (EN & ES) and dialog integration ──
{
  const hEn = createHarness('en');
  const trigger = hEn.createMockElement('some-btn', 'button');
  hEn.main.appendChild(trigger);
  trigger.focus();

  const modal = new hEn.FootyUI.FootyModal({ modalId: 'result-modal', titleId: 'modal-title' });
  assert.strictEqual(hEn.resultCloseBtn.getAttribute('aria-label'), 'Close modal');

  modal.show({ won: true, score: 10, maxScore: 10, streak: 1 });
  assert.strictEqual(hEn.resultModal.getAttribute('role'), 'dialog');
  assert.strictEqual(hEn.resultModal.getAttribute('aria-modal'), 'true');
  assert.strictEqual(hEn.resultModal.getAttribute('aria-labelledby'), 'modal-title');
  assert.strictEqual(hEn.doc.activeElement, hEn.resultCloseBtn);

  hEn.doc._dispatch('keydown', { key: 'Escape', preventDefault: () => {} });
  assert(hEn.resultModal.classList.contains('hidden'));
  assert.strictEqual(hEn.doc.activeElement, trigger);

  const hEs = createHarness('es');
  new hEs.FootyUI.FootyModal({ modalId: 'result-modal', titleId: 'modal-title' });
  assert.strictEqual(hEs.resultCloseBtn.getAttribute('aria-label'), 'Cerrar ventana');
  console.log('✓ Test 3 passed: FootyModal EN/ES runtime aria-label and FootyDialog lifecycle');
}

// ── Test 3b: FootyModal GIF decorative alt="" (WCAG 1.1.1 / H67) and existing alt preservation ──
{
  // Dynamic fallback path (no static #modal-gif-container in DOM)
  const hDyn = createHarness('en');
  assert.strictEqual(hDyn.doc.getElementById('modal-gif-container'), null);
  assert.strictEqual(hDyn.doc.getElementById('modal-gif'), null);

  const dynModal = new hDyn.FootyUI.FootyModal({ modalId: 'result-modal', titleId: 'modal-title' });
  dynModal.show({ won: true, score: 5, maxScore: 5, streak: 2 });

  const dynGifEl = hDyn.doc.getElementById('modal-gif');
  assert(dynGifEl, 'Dynamic #modal-gif should be created when #modal-gif-container is absent');
  assert.strictEqual(
    dynGifEl.getAttribute('alt'),
    '',
    'Dynamically created #modal-gif must have empty alt="" attribute'
  );
  assert.strictEqual(dynGifEl.alt, '', 'Dynamically created #modal-gif must have alt property ""');
  assert.strictEqual(
    dynGifEl.hasAttribute('title'),
    false,
    'Dynamically created #modal-gif must not have a title attribute (Technique H67)'
  );

  // Pre-existing static #modal-gif with non-empty alt preserves its value
  const hStatic = createHarness('en');
  const staticContainer = hStatic.createMockElement('modal-gif-container', 'div');
  const staticGifEl = hStatic.createMockElement('modal-gif', 'img');
  staticGifEl.setAttribute('alt', 'Player celebration GIF');
  staticGifEl.alt = 'Player celebration GIF';
  staticContainer.appendChild(staticGifEl);
  hStatic.resultModal.appendChild(staticContainer);

  const staticModal = new hStatic.FootyUI.FootyModal({
    modalId: 'result-modal',
    titleId: 'modal-title',
  });
  staticModal.show({ won: true, score: 5, maxScore: 5, streak: 2 });
  assert.strictEqual(
    staticGifEl.getAttribute('alt'),
    'Player celebration GIF',
    'Pre-existing static #modal-gif must preserve its non-empty alt attribute'
  );

  // Pre-existing static #modal-gif lacking alt gets backfilled with alt=""
  const hMissing = createHarness('en');
  const missingContainer = hMissing.createMockElement('modal-gif-container', 'div');
  const missingGifEl = hMissing.createMockElement('modal-gif', 'img');
  missingContainer.appendChild(missingGifEl);
  hMissing.resultModal.appendChild(missingContainer);

  const missingModal = new hMissing.FootyUI.FootyModal({
    modalId: 'result-modal',
    titleId: 'modal-title',
  });
  missingModal.show({ won: false, score: 0, maxScore: 5, streak: 0 });
  assert.strictEqual(
    missingGifEl.getAttribute('alt'),
    '',
    'Pre-existing #modal-gif without alt must be backfilled with alt=""'
  );
  assert.strictEqual(
    missingGifEl.hasAttribute('title'),
    false,
    'Backfilled #modal-gif must not gain a title attribute'
  );
  console.log('✓ Test 3b passed: FootyModal GIF alt="" (dynamic, preserved static, and backfill)');
}

// ── Test 4: confirmModal, showIOSInstallSheet, and nested stack ──
{
  const h = createHarness('en');
  const trigger = h.createMockElement('give-up-btn', 'button');
  h.main.appendChild(trigger);
  trigger.focus();

  let cancelled = false;
  h.FootyUI.confirm({
    title: 'GIVE UP?',
    message: 'Are you sure?',
    onConfirm: () => {},
    onCancel: () => {
      cancelled = true;
    },
  });
  assert.strictEqual(h.FootyUI.FootyDialog.getStack().length, 1);
  const confirmEntry = h.FootyUI.FootyDialog.getStack()[0];
  assert.strictEqual(confirmEntry.el.getAttribute('role'), 'dialog');
  assert.strictEqual(confirmEntry.el.getAttribute('aria-labelledby'), 'fa-confirm-title');

  // Open iOS install sheet on top (nested stack test)
  h.FootyUI.showIOSInstallSheet();
  assert.strictEqual(h.FootyUI.FootyDialog.getStack().length, 2);
  const iosModal = h.doc.getElementById('fa-pwa-ios-modal');
  assert.strictEqual(iosModal.getAttribute('role'), 'dialog');
  assert.strictEqual(iosModal.getAttribute('aria-labelledby'), 'fa-pwa-ios-title');
  assert.strictEqual(
    confirmEntry.el.getAttribute('aria-hidden'),
    'true',
    'Underlying modal hidden when nested modal opens'
  );

  // Escape closes top (iOS sheet) only
  h.doc._dispatch('keydown', { key: 'Escape', preventDefault: () => {} });
  assert.strictEqual(h.FootyUI.FootyDialog.getStack().length, 1);
  assert.strictEqual(
    confirmEntry.el.getAttribute('aria-hidden'),
    null,
    'Underlying modal restored'
  );

  // Second Escape closes confirmModal and calls onCancel + restores focus to trigger
  h.doc._dispatch('keydown', { key: 'Escape', preventDefault: () => {} });
  assert.strictEqual(h.FootyUI.FootyDialog.getStack().length, 0);
  assert.strictEqual(cancelled, true);
  assert.strictEqual(h.doc.activeElement, trigger);
  console.log('✓ Test 4 passed: confirmModal, showIOSInstallSheet, and nested dialog stack');
}

// ── Test 5: startVarReview non-dismissible while pending, dismissible after renderDecision ──
{
  const h = createHarness('en');
  const trigger = h.createMockElement('guess-input', 'input');
  h.main.appendChild(trigger);
  trigger.focus();

  let resolveFetch;
  global.fetch = () =>
    new Promise((res) => {
      resolveFetch = res;
    });

  h.FootyUI.startVarReview({ guess: 'Lionel Messi', gameId: 'top_transfers', puzzleNum: 1 });
  assert.strictEqual(h.FootyUI.FootyDialog.getStack().length, 1);
  const varEntry = h.FootyUI.FootyDialog.getStack()[0];
  assert.strictEqual(
    varEntry.dismissible,
    false,
    'VAR modal must be non-dismissible while pending'
  );
  assert.strictEqual(varEntry.el.getAttribute('role'), 'dialog');
  assert.strictEqual(varEntry.el.getAttribute('aria-labelledby'), 'var-modal-title');

  // Escape should NOT close while pending
  h.doc._dispatch('keydown', { key: 'Escape', preventDefault: () => {} });
  assert.strictEqual(
    h.FootyUI.FootyDialog.getStack().length,
    1,
    'Escape ignored while VAR pending'
  );

  // Resolve VAR request -> renderDecision enables dismissal
  resolveFetch({
    ok: true,
    text: () => Promise.resolve('{"accepted":true,"reason":"Official record"}'),
  });
  setTimeout(() => {
    assert.strictEqual(
      varEntry.dismissible,
      true,
      'VAR modal becomes dismissible after renderDecision'
    );
    h.doc._dispatch('keydown', { key: 'Escape', preventDefault: () => {} });
    assert.strictEqual(
      h.FootyUI.FootyDialog.getStack().length,
      0,
      'Escape dismisses VAR modal once decided'
    );
    assert.strictEqual(h.doc.activeElement, trigger, 'Focus restored after VAR modal closes');
    console.log('✓ Test 5 passed: startVarReview pending lock and post-decision Escape dismissal');

    // ── Test 6: All 12 templates (expanded with partials) have static dialog ARIA attributes and #modal-close-btn aria-label ──
    const templatesDir = path.join(__dirname, '..', 'templates');
    const partialsDir = path.join(templatesDir, 'partials');
    const htpPartial = fs.readFileSync(path.join(partialsDir, 'how_to_play_modal.html'), 'utf8');
    const resultPartial = fs.readFileSync(path.join(partialsDir, 'result_modal.html'), 'utf8');
    const templateFiles = fs
      .readdirSync(templatesDir)
      .filter((f) => f.endsWith('_template.html'))
      .sort();
    assert.strictEqual(templateFiles.length, 14, 'Expected 14 game templates');

    const enTpl = JSON.parse(
      fs.readFileSync(path.join(templatesDir, '..', 'data', 'i18n', 'en.json'), 'utf8')
    ).templates;
    for (const file of templateFiles) {
      const rawContent = fs.readFileSync(path.join(templatesDir, file), 'utf8');
      const content = rawContent
        .replace(
          /<!--\s*PARTIAL:how_to_play_modal\s*-->([\s\S]*?)<!--\s*\/PARTIAL:how_to_play_modal\s*-->/,
          (_, body) => htpPartial.replace('{{HOW_TO_PLAY_BODY}}', body)
        )
        .replace(
          /<!--\s*PARTIAL:result_modal[^>]*-->[\s\S]*?<!--\s*\/PARTIAL:result_modal\s*-->/,
          () => resultPartial
        )
        .replace(/\{\{t\.([a-zA-Z0-9_]+)\}\}/g, (m, k) => (k in enTpl ? enTpl[k] : m));
      assert(
        /<div\s+id="how-to-play-modal"[^>]*role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="how-to-play-title"/.test(
          content
        ),
        `${file}: #how-to-play-modal missing static dialog ARIA`
      );
      assert(
        /<h[23]\s+id="how-to-play-title"/.test(content),
        `${file}: #how-to-play-title heading missing`
      );
      assert(
        /<div\s+id="result-modal"[^>]*role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="modal-title"/.test(
          content
        ),
        `${file}: #result-modal missing static dialog ARIA`
      );
      assert(
        /<button\s+id="modal-close-btn"[^>]*aria-label="Close modal"/.test(content),
        `${file}: #modal-close-btn missing aria-label="Close modal"`
      );
    }
    console.log(
      `✓ Test 6 passed: All ${templateFiles.length} game templates have static dialog ARIA and #modal-close-btn aria-label`
    );

    // ── Test 7: FootyDialogProxy cancels pending lazy open() when close() runs or element detaches/hides before dialog.js loads ──
    const { pathToFileURL } = require('url');
    Promise.all([
      import(
        pathToFileURL(path.join(__dirname, '..', 'src', 'footy-ui', 'js', 'accessibility.js')).href
      ),
      import(pathToFileURL(path.join(__dirname, '..', 'src', 'footy-ui', 'js', 'state.js')).href),
    ])
      .then(async ([{ FootyDialogProxy }, { runtimeState }]) => {
        const prevDialog = runtimeState._footyDialog;
        const prevLoader = runtimeState._loadDialog;
        try {
          let openCalls = [];
          let resolveLoad;
          runtimeState._footyDialog = null;
          runtimeState._loadDialog = () =>
            new Promise((resolve) => {
              resolveLoad = () =>
                resolve({
                  FootyDialog: {
                    open: (el, o) => {
                      openCalls.push({ el, o });
                      return { el };
                    },
                    close: () => true,
                  },
                });
            });

          // Case A: close(el) called before lazy dialog.js resolves -> must NOT call open()
          const closedBeforeLoad = { id: 'fa-pnp-setup-modal', isConnected: true };
          const pA = FootyDialogProxy.open(closedBeforeLoad, { initialFocus: '#p1' });
          assert.strictEqual(FootyDialogProxy.close(closedBeforeLoad), false);

          // Case B: detached element without explicit close() -> must NOT call open()
          const detachedBeforeLoad = { id: 'fa-detached-modal', isConnected: true };
          const pB = FootyDialogProxy.open(detachedBeforeLoad, {});
          detachedBeforeLoad.isConnected = false;

          // Case C: hidden element without explicit close() -> must NOT call open()
          const hiddenBeforeLoad = {
            id: 'how-to-play-modal',
            isConnected: true,
            classList: { contains: (c) => c === 'hidden' },
          };
          const pC = FootyDialogProxy.open(hiddenBeforeLoad, {});

          // Case D: still-connected visible element -> MUST call open()
          const activeModal = {
            id: 'fa-active-modal',
            isConnected: true,
            classList: { contains: () => false },
          };
          const pD = FootyDialogProxy.open(activeModal, { initialFocus: '#ok' });

          resolveLoad();
          await Promise.all([pA, pB, pC, pD]);

          assert.strictEqual(
            openCalls.length,
            1,
            `Expected only 1 active modal to open after lazy load, got ${openCalls.length}`
          );
          assert.strictEqual(
            openCalls[0].el,
            activeModal,
            'Only the still-open visible modal may invoke FootyDialog.open()'
          );
          console.log(
            '✓ Test 7 passed: FootyDialogProxy cancels stale lazy opens on close/detach/hide'
          );
          console.log('ALL FOOTY DIALOG ACCESSIBILITY TESTS PASSED!');
          process.exit(0);
        } finally {
          runtimeState._footyDialog = prevDialog;
          runtimeState._loadDialog = prevLoader;
        }
      })
      .catch((err) => {
        console.error(err);
        process.exit(1);
      });
  }, 50);
}
