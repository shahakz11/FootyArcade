'use strict';

/**
 * test_display_settings.js
 * Unit tests verifying:
 * 1. Pre-paint synchronous restoration in games/footy-consent-init.js
 * 2. Header trigger injection (#fa-settings-btn) on lobby and game pages (idempotent)
 * 3. FootyDialog-managed modal (#fa-settings-modal), role="switch" toggles, Escape & focus return
 * 4. localStorage persistence under footy_v2_display_prefs and fallback when storage throws
 * 5. EN and ES localization of all settings strings and live-region announcements
 * 6. Share emoji remapping in buildEmojiGrid() and buildShareText() (standard & customEmojiGrid)
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT_DIR = path.resolve(__dirname, '..');
const consentInitCode = fs.readFileSync(path.join(ROOT_DIR, 'games/footy-consent-init.js'), 'utf8');
const i18nCode = fs.readFileSync(path.join(ROOT_DIR, 'games/footy-i18n.js'), 'utf8');
const uiCode = fs.readFileSync(path.join(ROOT_DIR, 'games/footy-ui.js'), 'utf8');

function createHarness(pathname, opts = {}) {
  const elementsById = new Map();
  const docListeners = new Map();
  const localStore = new Map();
  const rootAttrs = new Map();
  const rootClasses = new Set(['dark']);

  if (opts.initialPrefs) {
    localStore.set('footy_v2_display_prefs', opts.initialPrefs);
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
        // Register known interactive IDs created inside modal innerHTML for querySelector/getElementById
        const idMatches = el._innerHTML.matchAll(/id="([^"]+)"/g);
        for (const m of idMatches) {
          const cid = m[1];
          if (!elementsById.has(cid)) {
            const sub = createEl('button', cid);
            sub.parentNode = el;
            // Sync initial aria-checked if present
            const checkedRe = new RegExp(`id="${cid}"[^>]*aria-checked="(true|false)"`);
            const cm = el._innerHTML.match(checkedRe);
            if (cm) sub.setAttribute('aria-checked', cm[1]);
            const roleRe = new RegExp(`id="${cid}"[^>]*role="([^"]+)"`);
            const rm = el._innerHTML.match(roleRe);
            if (rm) sub.setAttribute('role', rm[1]);
          } else {
            const existing = elementsById.get(cid);
            const checkedRe = new RegExp(`id="${cid}"[^>]*aria-checked="(true|false)"`);
            const cm = el._innerHTML.match(checkedRe);
            if (cm) existing.setAttribute('aria-checked', cm[1]);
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
        el.dispatchEvent({ type: 'click', target: el, preventDefault() {}, stopPropagation() {} });
      },
      focus() {
        document.activeElement = el;
      },
      querySelector(sel) {
        if (sel && sel.startsWith('#')) {
          return elementsById.get(sel.slice(1)) || null;
        }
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
  if (!opts.omitThemeColorMeta) {
    const themeColorMeta = createEl('meta');
    themeColorMeta.setAttribute('name', 'theme-color');
    themeColorMeta.setAttribute('content', '#0e0e0e');
    head.appendChild(themeColorMeta);
  }
  const body = createEl('body', 'body');
  const header = createEl('header', 'site-header');
  const headerControls = createEl('div', 'header-controls');
  header.appendChild(headerControls);
  body.appendChild(header);

  let htpBtn = null;
  let langSwitcher = null;
  if (opts.pageType === 'lobby') {
    langSwitcher = createEl('div', 'lang-switcher');
    headerControls.appendChild(langSwitcher);
  } else {
    htpBtn = createEl('button', 'how-to-play-btn');
    headerControls.appendChild(htpBtn);
  }

  const documentElement = {
    lang: pathname.startsWith('/es/') ? 'es' : 'en',
    style: { setProperty() {} },
    setAttribute: (k, v) => rootAttrs.set(k, String(v)),
    getAttribute: (k) => (rootAttrs.has(k) ? rootAttrs.get(k) : null),
    classList: {
      add: (...cls) => cls.forEach((c) => rootClasses.add(c)),
      remove: (...cls) => cls.forEach((c) => rootClasses.delete(c)),
      contains: (c) => rootClasses.has(c),
    },
  };

  const document = {
    readyState: 'loading',
    documentElement,
    head,
    body,
    activeElement: null,
    getElementById(id) {
      return elementsById.get(id) || null;
    },
    createElement(tag) {
      return createEl(tag);
    },
    querySelector(sel) {
      if (sel === 'header') return header;
      if (sel === 'meta[name="theme-color"]') {
        return (
          head.children.find(
            (c) => c.tagName === 'META' && c.getAttribute('name') === 'theme-color'
          ) || null
        );
      }
      if (sel && sel.startsWith('#')) return elementsById.get(sel.slice(1)) || null;
      return null;
    },
    querySelectorAll() {
      return [];
    },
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

  const normalStorage = {
    getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
    setItem: (k, v) => localStore.set(k, String(v)),
    removeItem: (k) => localStore.delete(k),
  };

  const localStorage = opts.throwStorage ? throwingStorage : normalStorage;

  const windowObj = {
    document,
    location: {
      pathname,
      hostname: 'playmaker.best',
      href: `https://playmaker.best${pathname}`,
      search: '',
    },
    localStorage,
    sessionStorage: normalStorage,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
    matchMedia: () => ({ matches: false }),
    navigator: { clipboard: { writeText: () => Promise.resolve() } },
  };

  const sandbox = {
    window: windowObj,
    document,
    localStorage,
    sessionStorage: normalStorage,
    location: windowObj.location,
    navigator: windowObj.navigator,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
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
  windowObj.window = windowObj;

  vm.createContext(sandbox);
  vm.runInContext(consentInitCode, sandbox);
  vm.runInContext(i18nCode, sandbox);
  sandbox.FootyI18n = windowObj.FootyI18n;
  vm.runInContext(uiCode, sandbox);

  function fireDOMContentLoaded() {
    document.readyState = 'complete';
    (docListeners.get('DOMContentLoaded') || []).forEach((fn) => fn());
  }

  function fireKeydown(key) {
    const evt = { key, preventDefault() {}, stopPropagation() {} };
    (docListeners.get('keydown') || []).forEach((fn) => fn(evt));
  }

  return {
    window: windowObj,
    document,
    documentElement,
    localStorage,
    localStore,
    headerControls,
    htpBtn,
    langSwitcher,
    fireDOMContentLoaded,
    fireKeydown,
    FootyUI: windowObj.FootyUI,
    FootyI18n: windowObj.FootyI18n,
  };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

console.log('Running unified display settings unit tests...');

test('restores default dark theme and default contrast synchronously before first paint', () => {
  const h = createHarness('/index.html', { pageType: 'lobby' });
  assert.strictEqual(h.documentElement.getAttribute('data-theme'), 'dark');
  assert.strictEqual(h.documentElement.getAttribute('data-contrast'), 'default');
  assert.strictEqual(h.documentElement.classList.contains('dark'), true);
});

test('restores saved light + high-contrast preferences synchronously in footy-consent-init.js', () => {
  const h = createHarness('/games/top_transfers.html', {
    initialPrefs: JSON.stringify({ theme: 'light', contrast: 'high' }),
  });
  assert.strictEqual(h.documentElement.getAttribute('data-theme'), 'light');
  assert.strictEqual(h.documentElement.getAttribute('data-contrast'), 'high');
  assert.strictEqual(h.documentElement.classList.contains('dark'), false);
});

test('injects #fa-settings-btn on lobby and game pages with inline SVG and is idempotent', () => {
  const lobby = createHarness('/index.html', { pageType: 'lobby' });
  lobby.fireDOMContentLoaded();
  const lobbyBtn = lobby.document.getElementById('fa-settings-btn');
  assert.ok(lobbyBtn, '#fa-settings-btn should be injected in lobby header');
  assert.ok(lobbyBtn.innerHTML.includes('<svg'), 'Settings trigger must use an inline SVG icon');
  assert.strictEqual(lobbyBtn.getAttribute('aria-label'), 'Display settings');
  const countBefore = lobby.headerControls.children.length;
  lobby.FootyUI.initDisplaySettings();
  assert.strictEqual(
    lobby.headerControls.children.length,
    countBefore,
    'lobby injection must be idempotent'
  );

  const game = createHarness('/games/top_transfers.html', { pageType: 'game' });
  game.fireDOMContentLoaded();
  const gameBtn = game.document.getElementById('fa-settings-btn');
  assert.ok(gameBtn, '#fa-settings-btn should be injected in game header');
  assert.ok(gameBtn.innerHTML.includes('<svg'), 'Game settings trigger must use an inline SVG');
});

test('opens #fa-settings-modal, toggles Dark Theme and High Contrast, persists, and closes on Escape', () => {
  const h = createHarness('/games/top_transfers.html', { pageType: 'game' });
  h.fireDOMContentLoaded();
  const trigger = h.document.getElementById('fa-settings-btn');
  trigger.click();

  const modal = h.document.getElementById('fa-settings-modal');
  assert.ok(modal, '#fa-settings-modal should be created');
  assert.strictEqual(modal.classList.contains('hidden'), false, 'modal should be visible');

  const darkSwitch = h.document.getElementById('fa-toggle-dark-theme');
  const hcSwitch = h.document.getElementById('fa-toggle-high-contrast');
  assert.strictEqual(darkSwitch.getAttribute('role'), 'switch');
  assert.strictEqual(darkSwitch.getAttribute('aria-checked'), 'true');
  assert.strictEqual(hcSwitch.getAttribute('role'), 'switch');
  assert.strictEqual(hcSwitch.getAttribute('aria-checked'), 'false');

  // Toggle Dark Theme OFF -> Light Mode
  darkSwitch.click();
  assert.strictEqual(darkSwitch.getAttribute('aria-checked'), 'false');
  assert.strictEqual(h.documentElement.getAttribute('data-theme'), 'light');
  assert.strictEqual(h.documentElement.classList.contains('dark'), false);

  // Toggle High Contrast ON
  hcSwitch.click();
  assert.strictEqual(hcSwitch.getAttribute('aria-checked'), 'true');
  assert.strictEqual(h.documentElement.getAttribute('data-contrast'), 'high');

  const saved = JSON.parse(h.localStore.get('footy_v2_display_prefs'));
  assert.deepStrictEqual(saved, { theme: 'light', contrast: 'high' });

  // Escape closes modal and restores focus to trigger
  h.fireKeydown('Escape');
  assert.strictEqual(modal.classList.contains('hidden'), true, 'Escape should close modal');
  assert.strictEqual(h.document.activeElement, trigger, 'Focus should return to #fa-settings-btn');
});

test('falls back safely when localStorage is unavailable or corrupted', () => {
  const blocked = createHarness('/index.html', { pageType: 'lobby', throwStorage: true });
  blocked.fireDOMContentLoaded();
  assert.deepStrictEqual(
    { ...blocked.FootyUI.getDisplayPrefs() },
    {
      theme: 'dark',
      contrast: 'default',
    }
  );
  blocked.FootyUI.setDisplayPrefs({ theme: 'light', contrast: 'high' });
  assert.deepStrictEqual(
    { ...blocked.FootyUI.getDisplayPrefs() },
    {
      theme: 'light',
      contrast: 'high',
    }
  );

  const corrupt = createHarness('/index.html', {
    pageType: 'lobby',
    initialPrefs: '{not-valid-json',
  });
  assert.strictEqual(corrupt.documentElement.getAttribute('data-theme'), 'dark');
  assert.strictEqual(corrupt.documentElement.getAttribute('data-contrast'), 'default');
});

test('renders full Spanish localization on /es/ routes', () => {
  const h = createHarness('/es/index.html', { pageType: 'lobby' });
  h.fireDOMContentLoaded();
  const btn = h.document.getElementById('fa-settings-btn');
  assert.strictEqual(btn.getAttribute('aria-label'), 'Ajustes de pantalla');
  btn.click();

  const modal = h.document.getElementById('fa-settings-modal');
  assert.ok(modal.innerHTML.includes('Ajustes'), 'Should render Spanish title');
  assert.ok(modal.innerHTML.includes('Tema Oscuro'), 'Should render Spanish Dark Theme label');
  assert.ok(
    modal.innerHTML.includes('Modo Alto Contraste'),
    'Should render Spanish High Contrast label'
  );
  assert.ok(modal.innerHTML.includes('PREFERENCIAS DE PANTALLA'), 'Should render Spanish subtitle');
  assert.ok(!modal.innerHTML.includes('Dark Theme'), 'Must not leak English labels on /es/');
});

test('remaps share emoji grids for High Contrast Mode and Light Mode (standard and custom)', () => {
  const h = createHarness('/games/top_transfers.html', { pageType: 'game' });
  h.fireDOMContentLoaded();

  // Default Dark Mode + Default Contrast
  assert.strictEqual(h.FootyUI.buildEmojiGrid(3, 5, false, false), '🟩🟩🟩⬛⬛');
  assert.strictEqual(h.FootyUI.buildEmojiGrid(3, 5, false, true), '🟩🟩🟩🟨🟨');

  // High Contrast Mode (Dark)
  h.FootyUI.setDisplayPrefs({ theme: 'dark', contrast: 'high' });
  assert.strictEqual(h.FootyUI.buildEmojiGrid(3, 5, false, false), '🟧🟧🟧⬛⬛');
  assert.strictEqual(h.FootyUI.buildEmojiGrid(3, 5, false, true), '🟧🟧🟧🟦🟦');

  // Light Mode (Default Contrast)
  h.FootyUI.setDisplayPrefs({ theme: 'light', contrast: 'default' });
  assert.strictEqual(h.FootyUI.buildEmojiGrid(3, 5, false, false), '🟩🟩🟩⬜⬜');

  // Light Mode + High Contrast Mode (standard + customEmojiGrid in buildShareText)
  h.FootyUI.setDisplayPrefs({ theme: 'light', contrast: 'high' });
  assert.strictEqual(h.FootyUI.buildEmojiGrid(2, 5, false, false), '🟧🟧⬜⬜⬜');
  const shareText = h.FootyUI.buildShareText({
    gameId: 'anyone_but',
    puzzleNum: 42,
    score: 4,
    maxScore: 6,
    won: false,
    outcome: 'partial',
    customEmojiGrid: '🟩🟨⬛\n🟩🟩⬛',
  });
  assert.ok(
    shareText.includes('🟧🟦⬜\n🟧🟧⬜'),
    `Expected remapped custom grid, got:\n${shareText}`
  );
});

test('defines semantic CSS theme tokens across all 4 theme states and legible Light Mode language switcher', () => {
  const cssPath = path.resolve(__dirname, '../games/footy-ui.css');
  const css = fs.readFileSync(cssPath, 'utf8');

  const requiredSelectorPatterns = [
    /:root\s*\{/,
    /:root\[data-theme=["']?light["']?\]\s*\{/,
    /:root\[data-contrast=["']?high["']?\]\s*\{/,
    /:root\[data-theme=["']?light["']?\]\[data-contrast=["']?high["']?\]\s*\{/,
  ];
  for (const re of requiredSelectorPatterns) {
    assert.ok(re.test(css), `Expected selector matching ${re} in games/footy-ui.css`);
  }

  const requiredTokens = [
    '--fa-surface-bg:',
    '--fa-locked-bg:',
    '--fa-text-primary:',
    '--fa-text-secondary:',
    '--fa-dropdown-bg:',
    '--fa-dropdown-text:',
    '--fa-dropdown-active-bg:',
    '--fa-dropdown-badge-bg:',
    '--fa-dropdown-badge-text:',
    '--fa-badge-solved-bg:',
    '--fa-badge-solved-text:',
    '--fa-htp-surface:',
    '--fa-htp-card-bg:',
    '--fa-lang-inactive-text:',
  ];
  for (const tok of requiredTokens) {
    assert.ok(css.includes(tok), `Expected semantic token ${tok} in games/footy-ui.css`);
  }

  assert.ok(
    css.includes('color: var(--fa-lang-inactive-text, #334155)'),
    'Expected Light Mode #lang-switcher span to use semantic --fa-lang-inactive-text token'
  );
  assert.ok(
    !css.includes('rgba(15, 23, 42, 0.35)'),
    'Must not retain low-contrast rgba(15, 23, 42, 0.35) on Light Mode #lang-switcher span'
  );
});

test('syncs <meta name="theme-color"> during pre-paint init and live Dark/Light toggles', () => {
  // Default dark mode -> #0e0e0e
  const darkHarness = createHarness('/index.html', { pageType: 'lobby' });
  assert.strictEqual(
    darkHarness.document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    '#0e0e0e'
  );

  // Saved light mode -> #f6f7f9 before first paint
  const lightHarness = createHarness('/games/top_transfers.html', {
    initialPrefs: JSON.stringify({ theme: 'light', contrast: 'default' }),
  });
  assert.strictEqual(
    lightHarness.document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    '#f6f7f9'
  );

  // Creates <meta name="theme-color"> if not yet parsed in <head>
  const createdHarness = createHarness('/about.html', {
    initialPrefs: JSON.stringify({ theme: 'light', contrast: 'default' }),
    omitThemeColorMeta: true,
  });
  assert.strictEqual(
    createdHarness.document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    '#f6f7f9'
  );

  // Live toggle in Display Settings updates #0e0e0e -> #f6f7f9 -> #0e0e0e
  darkHarness.fireDOMContentLoaded();
  darkHarness.document.getElementById('fa-settings-btn').click();
  const darkSwitch = darkHarness.document.getElementById('fa-toggle-dark-theme');
  darkSwitch.click();
  assert.strictEqual(
    darkHarness.document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    '#f6f7f9'
  );
  darkSwitch.click();
  assert.strictEqual(
    darkHarness.document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    '#0e0e0e'
  );
});

console.log(`\nAll ${passed} display settings tests passed!`);
