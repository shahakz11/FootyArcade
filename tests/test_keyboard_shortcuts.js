'use strict';

/**
 * test_keyboard_shortcuts.js
 * Unit tests verifying:
 * 1. Global desktop hotkeys: '/', 'h', 's', '?', and 'Escape'
 * 2. Input / textarea / select / contentEditable guards and Escape blur on #guess-input
 * 3. Modifier key ignores (metaKey, ctrlKey, altKey)
 * 4. FootyDialog.isOpen() guards and '?' / Escape toggle on #fa-shortcuts-modal
 * 5. Mode-specific shortcuts via registerModeShortcuts / unregisterModeShortcuts (scope + onHint)
 * 6. Silent no-ops when target controls are hidden or disabled
 * 7. EN, ES, and PT localized labels and inline SVG (zero Material Symbols ligatures)
 * 8. Idempotent desktop-only footer hint button (#fa-shortcuts-footer-btn)
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT_DIR = path.resolve(__dirname, '..');
const i18nCode = fs.readFileSync(path.join(ROOT_DIR, 'games/footy-i18n.js'), 'utf8');
const uiCode = fs.readFileSync(path.join(ROOT_DIR, 'games/footy-ui.js'), 'utf8');

function createHarness(pathname = '/games/passport_fc.html') {
  const elementsById = new Map();
  const docListeners = new Map();
  const winListeners = new Map();
  const localStore = new Map();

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
      get parentElement() {
        return el.parentNode;
      },
      isConnected: true,
      disabled: false,
      hidden: false,
      isContentEditable: false,
      _innerHTML: '',
      _textContent: '',
      _focused: false,
      _selected: false,
      _clicked: 0,
      get id() {
        return attrs.get('id') || '';
      },
      set id(v) {
        if (v) {
          attrs.set('id', String(v));
          elementsById.set(String(v), el);
        }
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
        add: (...cls) => cls.forEach((c) => c && classes.add(c)),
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
        const tagMatches = el._innerHTML.matchAll(
          /<([a-zA-Z][a-zA-Z0-9-]*)([^>]*\bid="([^"]+)"[^>]*)>/g
        );
        for (const m of tagMatches) {
          const tag = m[1];
          const rawAttrs = m[2];
          const cid = m[3];
          const sub = elementsById.has(cid) ? elementsById.get(cid) : createEl(tag, cid);
          sub.tagName = String(tag || 'DIV').toUpperCase();
          sub.parentNode = el;
          const ariaMatch = rawAttrs.match(/\baria-label="([^"]*)"/);
          if (ariaMatch) sub.setAttribute('aria-label', ariaMatch[1]);
          elementsById.set(cid, sub);
        }
      },
      get textContent() {
        return el._textContent;
      },
      set textContent(v) {
        el._textContent = String(v || '');
      },
      setAttribute(name, val) {
        attrs.set(name, String(val));
        if (name === 'id') elementsById.set(String(val), el);
        if (name === 'disabled') el.disabled = true;
        if (name === 'hidden') el.hidden = true;
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      hasAttribute(name) {
        return attrs.has(name);
      },
      removeAttribute(name) {
        attrs.delete(name);
        if (name === 'disabled') el.disabled = false;
        if (name === 'hidden') el.hidden = false;
      },
      appendChild(child) {
        if (!child) return child;
        child.parentNode = el;
        children.push(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      insertBefore(child, ref) {
        if (!child) return child;
        child.parentNode = el;
        const idx = children.indexOf(ref);
        if (idx >= 0) children.splice(idx, 0, child);
        else children.push(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      contains(node) {
        let cur = node;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      closest(sel) {
        let cur = el;
        while (cur) {
          if (sel === 'footer' && cur.tagName === 'FOOTER') return cur;
          if (sel.startsWith('#') && cur.id === sel.slice(1)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      querySelector(sel) {
        if (sel.startsWith('#')) return elementsById.get(sel.slice(1)) || null;
        if (sel === '.fa-footer-links') {
          return children.find((c) => c.classList.contains('fa-footer-links')) || null;
        }
        if (sel === 'h1, h2, h3, h4, h5, h6') {
          return elementsById.get('fa-shortcuts-title') || null;
        }
        return null;
      },
      querySelectorAll() {
        const closeBtn = elementsById.get('fa-shortcuts-close-btn');
        if (el.id === 'fa-shortcuts-modal' && closeBtn) return [closeBtn];
        return [];
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        if (!listeners.has(type)) return;
        listeners.set(
          type,
          listeners.get(type).filter((f) => f !== fn)
        );
      },
      dispatchEvent(ev) {
        const list = listeners.get(ev.type) || [];
        list.forEach((fn) => fn(ev));
      },
      focus() {
        el._focused = true;
        documentObj.activeElement = el;
      },
      blur() {
        el._focused = false;
        if (documentObj.activeElement === el) {
          documentObj.activeElement = body;
        }
      },
      select() {
        el._selected = true;
      },
      click() {
        el._clicked += 1;
        el.dispatchEvent({ type: 'click', target: el, preventDefault() {} });
      },
    };
    if (id) {
      el.id = id;
    }
    return el;
  }

  const body = createEl('body');
  const head = createEl('head');
  const footer = createEl('footer');
  const footerLinks = createEl('div');
  footerLinks.className = 'fa-footer-links';
  footer.appendChild(footerLinks);
  body.appendChild(footer);

  const guessPanel = createEl('section', 'fa-guess-panel');
  const guessInput = createEl('input', 'guess-input');
  const autocompleteList = createEl('div', 'autocomplete-list');
  autocompleteList.classList.add('hidden');
  const hintBtn = createEl('button', 'hint-btn');
  const statsBtn = createEl('button', 'stats-btn');
  const btnMore = createEl('button', 'btn-more');
  guessPanel.appendChild(guessInput);
  guessPanel.appendChild(autocompleteList);
  guessPanel.appendChild(hintBtn);
  guessPanel.appendChild(btnMore);
  body.appendChild(guessPanel);
  body.appendChild(statsBtn);

  const lang = pathname.startsWith('/es/') ? 'es' : pathname.startsWith('/pt/') ? 'pt' : 'en';

  const documentObj = {
    readyState: 'complete',
    documentElement: {
      lang,
      style: { setProperty() {} },
      classList: { add() {}, remove() {}, contains: () => false },
      setAttribute() {},
      getAttribute: () => null,
    },
    body,
    head,
    activeElement: body,
    currentScript: null,
    getElementById: (id) => elementsById.get(id) || null,
    createElement: (tag) => createEl(tag),
    querySelector: (sel) => {
      if (sel === 'footer') return footer;
      if (sel.startsWith('#')) return elementsById.get(sel.slice(1)) || null;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener: (type, fn) => {
      if (!docListeners.has(type)) return;
      docListeners.set(
        type,
        docListeners.get(type).filter((f) => f !== fn)
      );
    },
  };

  const windowObj = {
    location: {
      href: `https://playmaker.best${pathname}`,
      pathname,
      hostname: 'playmaker.best',
      search: '',
      hash: '',
      replace() {},
    },
    document: documentObj,
    localStorage: {
      getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
      setItem: (k, v) => localStore.set(k, String(v)),
      removeItem: (k) => localStore.delete(k),
    },
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener: (type, fn) => {
      if (!winListeners.has(type)) return;
      winListeners.set(
        type,
        winListeners.get(type).filter((f) => f !== fn)
      );
    },
    dispatchEvent: (ev) => {
      (winListeners.get(ev?.type) || []).forEach((fn) => fn(ev));
    },
    matchMedia: () => ({ matches: false }),
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => fn(),
    console: { log() {}, warn() {}, error() {}, debug() {} },
  };
  windowObj.window = windowObj;
  windowObj.self = windowObj;
  windowObj.globalThis = windowObj;

  const sandbox = {
    window: windowObj,
    self: windowObj,
    globalThis: windowObj,
    document: documentObj,
    localStorage: windowObj.localStorage,
    navigator: { userAgent: 'node-test', onLine: true },
    location: windowObj.location,
    URL,
    URLSearchParams,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    WeakMap,
    RegExp,
    Error,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout,
    clearTimeout,
    console: windowObj.console,
  };

  vm.createContext(sandbox);
  vm.runInContext(i18nCode, sandbox);
  if (windowObj.FootyI18n) sandbox.FootyI18n = windowObj.FootyI18n;
  vm.runInContext(uiCode, sandbox);

  function dispatchKey(key, opts = {}) {
    let defaultPrevented = false;
    const ev = {
      type: 'keydown',
      key,
      metaKey: Boolean(opts.metaKey),
      ctrlKey: Boolean(opts.ctrlKey),
      altKey: Boolean(opts.altKey),
      shiftKey: Boolean(opts.shiftKey),
      target: opts.target || documentObj.activeElement || body,
      get defaultPrevented() {
        return defaultPrevented;
      },
      preventDefault() {
        defaultPrevented = true;
      },
    };
    const listeners = (docListeners.get('keydown') || []).slice();
    // Bubble through element ancestors first (matching DOM event propagation)
    let cur = ev.target;
    while (cur && cur !== body) {
      cur.dispatchEvent?.(ev);
      cur = cur.parentNode;
    }
    for (const fn of listeners) fn(ev);
    return ev;
  }

  return {
    sandbox,
    window: windowObj,
    document: documentObj,
    FootyUI: windowObj.FootyUI,
    FootyShortcuts: windowObj.FootyUI.FootyShortcuts,
    FootyDialog: windowObj.FootyUI.FootyDialog,
    createEl,
    dispatchKey,
    elements: {
      body,
      footer,
      guessPanel,
      guessInput,
      autocompleteList,
      hintBtn,
      statsBtn,
      btnMore,
    },
  };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

test('FootyShortcuts is exported on FootyUI and mounts idempotent desktop footer cue', () => {
  const h = createHarness('/games/passport_fc.html');
  assert.ok(h.FootyShortcuts, 'FootyUI.FootyShortcuts should be exported');
  const btn = h.document.getElementById('fa-shortcuts-footer-btn');
  assert.ok(btn, 'Desktop footer shortcut hint button should be mounted on boot');
  assert.ok(btn.classList.contains('hidden'), 'Footer cue should be hidden by default on mobile');
  assert.ok(btn.classList.contains('sm:inline-flex'), 'Footer cue should show on sm+ desktop');
  assert.ok(btn.innerHTML.includes('Press') && btn.innerHTML.includes('for shortcuts'));
  assert.strictEqual(btn.getAttribute('aria-label'), 'Press ? for shortcuts');

  // Calling init again must not duplicate the footer button
  h.FootyShortcuts.init();
  const count = h.elements.footer.children.filter((c) => c.id === 'fa-shortcuts-footer-btn').length;
  assert.strictEqual(count, 1, 'Footer cue should be mounted idempotently');
});

test("Default hotkeys '/', 'h', 's' trigger expected actions and preventDefault", () => {
  const h = createHarness('/games/passport_fc.html');
  const { guessInput, hintBtn, statsBtn } = h.elements;

  const evSlash = h.dispatchKey('/');
  assert.strictEqual(evSlash.defaultPrevented, true);
  assert.strictEqual(guessInput._focused, true);
  assert.strictEqual(guessInput._selected, true);

  // Move focus back to body so subsequent shortcuts are not inside an input
  guessInput.blur();

  const evH = h.dispatchKey('h');
  assert.strictEqual(evH.defaultPrevented, true);
  assert.strictEqual(hintBtn._clicked, 1);

  const evS = h.dispatchKey('s');
  assert.strictEqual(evS.defaultPrevented, true);
  assert.strictEqual(statsBtn._clicked, 1);
});

test("Pressing '?' toggles #fa-shortcuts-modal and Escape closes it via FootyDialog", () => {
  const h = createHarness('/games/passport_fc.html');

  const evOpen = h.dispatchKey('?', { shiftKey: true });
  assert.strictEqual(evOpen.defaultPrevented, true);
  assert.strictEqual(h.FootyShortcuts.isModalOpen(), true);
  assert.strictEqual(h.FootyDialog.isOpen(), true);

  const modal = h.document.getElementById('fa-shortcuts-modal');
  assert.ok(modal && !modal.classList.contains('hidden'));
  assert.ok(modal.innerHTML.includes('Keyboard Shortcuts'));
  assert.ok(modal.innerHTML.includes('<svg'), 'Modal close button should use inline SVG');
  assert.ok(
    !modal.innerHTML.includes('material-symbols-outlined'),
    'Modal must not use Material Symbols ligatures'
  );

  // While modal is open, '/' and 'h' must NOT fire
  const prevClicks = h.elements.hintBtn._clicked;
  h.dispatchKey('h');
  assert.strictEqual(h.elements.hintBtn._clicked, prevClicks);

  // Pressing '?' again closes the modal
  const evToggleClose = h.dispatchKey('?', { shiftKey: true });
  assert.strictEqual(evToggleClose.defaultPrevented, true);
  assert.strictEqual(h.FootyShortcuts.isModalOpen(), false);
  assert.strictEqual(h.FootyDialog.isOpen(), false);

  // Open again and close via Escape through FootyDialog
  h.dispatchKey('?', { shiftKey: true });
  assert.strictEqual(h.FootyShortcuts.isModalOpen(), true);
  h.dispatchKey('Escape');
  assert.strictEqual(h.FootyShortcuts.isModalOpen(), false);
  assert.strictEqual(h.FootyDialog.isOpen(), false);
});

test('Shortcuts ignore modifier keys (metaKey, ctrlKey, altKey)', () => {
  const h = createHarness('/games/passport_fc.html');

  for (const mod of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }]) {
    h.dispatchKey('/', mod);
    h.dispatchKey('h', mod);
    h.dispatchKey('s', mod);
    h.dispatchKey('?', mod);
  }
  assert.strictEqual(h.elements.guessInput._focused, false);
  assert.strictEqual(h.elements.hintBtn._clicked, 0);
  assert.strictEqual(h.elements.statsBtn._clicked, 0);
  assert.strictEqual(h.FootyShortcuts.isModalOpen(), false);
});

test('Shortcuts skip typing targets (INPUT, TEXTAREA, SELECT, contentEditable) and Escape blurs #guess-input', () => {
  const h = createHarness('/games/passport_fc.html');
  const textarea = h.createEl('textarea');
  const select = h.createEl('select');
  const editable = h.createEl('div');
  editable.isContentEditable = true;

  for (const el of [h.elements.guessInput, textarea, select, editable]) {
    el.focus();
    h.dispatchKey('h', { target: el });
    h.dispatchKey('s', { target: el });
    h.dispatchKey('?', { target: el, shiftKey: true });
  }
  assert.strictEqual(h.elements.hintBtn._clicked, 0);
  assert.strictEqual(h.elements.statsBtn._clicked, 0);
  assert.strictEqual(h.FootyShortcuts.isModalOpen(), false);

  // Escape inside #guess-input when autocomplete-list is hidden blurs #guess-input
  h.elements.guessInput.focus();
  assert.strictEqual(h.document.activeElement, h.elements.guessInput);
  h.dispatchKey('Escape', { target: h.elements.guessInput });
  assert.strictEqual(h.document.activeElement, h.elements.body);
});

test('Shortcuts are blocked when another FootyDialog modal is open', () => {
  const h = createHarness('/games/passport_fc.html');
  const otherModal = h.createEl('div', 'fa-settings-modal');
  h.elements.body.appendChild(otherModal);
  h.FootyDialog.open(otherModal);

  h.dispatchKey('/');
  h.dispatchKey('h');
  h.dispatchKey('s');
  h.dispatchKey('?', { shiftKey: true });

  assert.strictEqual(h.elements.guessInput._focused, false);
  assert.strictEqual(h.elements.hintBtn._clicked, 0);
  assert.strictEqual(h.elements.statsBtn._clicked, 0);
  assert.strictEqual(h.FootyShortcuts.isModalOpen(), false);
  h.FootyDialog.close(otherModal);
});

test('Hidden or disabled controls no-op silently', () => {
  const h = createHarness('/games/passport_fc.html');
  h.elements.guessInput.disabled = true;
  h.elements.hintBtn.classList.add('hidden');
  h.elements.statsBtn.setAttribute('disabled', '');

  const evSlash = h.dispatchKey('/');
  const evH = h.dispatchKey('h');
  const evS = h.dispatchKey('s');

  assert.strictEqual(evSlash.defaultPrevented, false);
  assert.strictEqual(evH.defaultPrevented, false);
  assert.strictEqual(evS.defaultPrevented, false);
  assert.strictEqual(h.elements.guessInput._focused, false);
  assert.strictEqual(h.elements.hintBtn._clicked, 0);
  assert.strictEqual(h.elements.statsBtn._clicked, 0);
});

test('Mode-specific shortcuts respect scope, render in modal, and support onHint + unregister', () => {
  const h = createHarness('/games/more_or_less.html');
  const calls = [];

  h.FootyShortcuts.registerModeShortcuts([
    {
      keys: ['ArrowUp', 'm'],
      displayKeys: ['↑', 'M'],
      labelKey: 'shortcuts_action_more_or_less_more',
      label: 'Choose More (when focused)',
      scope: '#fa-guess-panel',
      handler: () => calls.push('more'),
    },
    {
      keys: ['ArrowDown', 'l'],
      displayKeys: ['↓', 'L'],
      labelKey: 'shortcuts_action_more_or_less_less',
      label: 'Choose Less (when focused)',
      scope: '#fa-guess-panel',
      handler: () => calls.push('less'),
    },
  ]);

  // Focus on body (outside #fa-guess-panel): must NOT fire (WCAG 2.2 SC 2.1.4)
  h.dispatchKey('ArrowDown', { target: h.elements.body });
  h.dispatchKey('m', { target: h.elements.body });
  assert.deepStrictEqual(calls, []);

  // Focus inside #fa-guess-panel: MUST fire
  h.elements.btnMore.focus();
  h.dispatchKey('m', { target: h.elements.btnMore });
  h.dispatchKey('ArrowDown', { target: h.elements.btnMore });
  assert.deepStrictEqual(calls, ['more', 'less']);

  // Mode shortcuts appear in the '?' modal
  h.FootyShortcuts.openModal();
  const modal = h.document.getElementById('fa-shortcuts-modal');
  assert.ok(modal.innerHTML.includes('Choose More (when focused)'));
  assert.ok(modal.innerHTML.includes('Choose Less (when focused)'));
  h.FootyShortcuts.closeModal();

  // Unregister clears mode shortcuts
  h.FootyShortcuts.unregisterModeShortcuts();
  h.dispatchKey('m', { target: h.elements.btnMore });
  assert.deepStrictEqual(calls, ['more', 'less']);

  // Register onHint callback for multi-card engines
  let customHintCalled = 0;
  h.FootyShortcuts.registerModeShortcuts({
    onHint: () => {
      customHintCalled += 1;
      return true;
    },
  });
  h.dispatchKey('h', { target: h.elements.body });
  assert.strictEqual(customHintCalled, 1);
  assert.strictEqual(h.elements.hintBtn._clicked, 0);
});

test('Spanish (ES) and Portuguese (PT) routes render localized modal and footer copy', () => {
  const es = createHarness('/es/games/passport_fc.html');
  const esFooter = es.document.getElementById('fa-shortcuts-footer-btn');
  assert.ok(
    esFooter.innerHTML.includes('Pulsa') && esFooter.innerHTML.includes('para ver los atajos')
  );
  assert.strictEqual(esFooter.getAttribute('aria-label'), 'Pulsa ? para ver los atajos');
  es.FootyShortcuts.openModal();
  const esModal = es.document.getElementById('fa-shortcuts-modal');
  assert.ok(esModal.innerHTML.includes('Atajos de Teclado'));
  assert.ok(esModal.innerHTML.includes('CONTROLES DE ESCRITORIO'));
  assert.ok(esModal.innerHTML.includes('Enfocar campo de respuesta'));
  assert.ok(esModal.innerHTML.includes('Revelar pista'));
  assert.ok(esModal.innerHTML.includes('Abrir estadísticas'));

  const pt = createHarness('/pt/games/passport_fc.html');
  const ptFooter = pt.document.getElementById('fa-shortcuts-footer-btn');
  assert.ok(
    ptFooter.innerHTML.includes('Pressione') && ptFooter.innerHTML.includes('para atalhos')
  );
  assert.strictEqual(ptFooter.getAttribute('aria-label'), 'Pressione ? para atalhos');
  pt.FootyShortcuts.openModal();
  const ptModal = pt.document.getElementById('fa-shortcuts-modal');
  assert.ok(ptModal.innerHTML.includes('Atalhos de Teclado'));
  assert.ok(ptModal.innerHTML.includes('CONTROLES DE DESKTOP'));
  assert.ok(ptModal.innerHTML.includes('Focar campo de resposta'));
});

console.log(`\nAll ${passed} keyboard shortcuts tests passed!`);
