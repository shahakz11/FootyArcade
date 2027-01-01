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
const sfxCode = fs.readFileSync(path.join(ROOT_DIR, 'games/footy-sfx.js'), 'utf8');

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
        el._parsedChildren = [];
        // Register known interactive IDs created inside modal innerHTML for querySelector/getElementById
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
          const syncAttr = (name) => {
            const am = rawAttrs.match(new RegExp(`\\b${name}="([^"]*)"`));
            if (am) sub.setAttribute(name, am[1]);
            else sub.removeAttribute(name);
          };
          syncAttr('aria-checked');
          syncAttr('role');
          syncAttr('tabindex');
          syncAttr('aria-hidden');
          syncAttr('aria-label');
          syncAttr('aria-labelledby');
          syncAttr('aria-describedby');
          syncAttr('type');
          syncAttr('href');
          const classMatch = rawAttrs.match(/\bclass="([^"]*)"/);
          sub.className = classMatch ? classMatch[1] : '';
          if (/(?:^|\s)hidden(?:\s|\/|$|=)/.test(rawAttrs)) {
            sub.setAttribute('hidden', '');
          } else {
            sub.removeAttribute('hidden');
          }
          el._parsedChildren.push(sub);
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
      remove() {},
      querySelector(sel) {
        if (sel && sel.startsWith('#')) {
          return elementsById.get(sel.slice(1)) || null;
        }
        return null;
      },
      querySelectorAll(sel) {
        if (!sel || !el._parsedChildren?.length) return [];
        const focusableTags = new Set(['A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA']);
        if (sel.includes('button:not([disabled])')) {
          return el._parsedChildren.filter((c) => {
            if (!focusableTags.has(c.tagName)) return false;
            if (c.tagName === 'A' && !c.hasAttribute('href')) return false;
            if (c.tagName === 'INPUT' && c.getAttribute('type') === 'hidden') return false;
            return true;
          });
        }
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
    themeColorMeta.setAttribute('content', '#0f172a');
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

  const winListeners = new Map();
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
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(ev) {
      const list = winListeners.get(ev?.type);
      if (list) list.slice().forEach((fn) => fn(ev));
    },
    matchMedia: (q) => ({
      matches: Boolean(opts.reducedMotion && String(q).includes('prefers-reduced-motion')),
    }),
    navigator: {
      clipboard: { writeText: () => Promise.resolve() },
      ...(opts.vibrate ? { vibrate: opts.vibrate } : {}),
    },
    ...(opts.AudioContext ? { AudioContext: opts.AudioContext } : {}),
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
    fetch: () => Promise.resolve({ ok: false, status: 404 }),
  };
  windowObj.window = windowObj;

  vm.createContext(sandbox);
  vm.runInContext(consentInitCode, sandbox);
  vm.runInContext(i18nCode, sandbox);
  sandbox.FootyI18n = windowObj.FootyI18n;
  vm.runInContext(uiCode, sandbox);
  if (opts.loadSfx) {
    vm.runInContext(sfxCode, sandbox);
  }

  function fireDOMContentLoaded() {
    document.readyState = 'complete';
    (docListeners.get('DOMContentLoaded') || []).forEach((fn) => fn());
  }

  function fireKeydown(key) {
    const evt = { key, preventDefault() {}, stopPropagation() {} };
    (docListeners.get('keydown') || []).forEach((fn) => fn(evt));
  }

  function firePointerdown() {
    const evt = { type: 'pointerdown', preventDefault() {}, stopPropagation() {} };
    (docListeners.get('pointerdown') || []).forEach((fn) => fn(evt));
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
    firePointerdown,
    FootyUI: windowObj.FootyUI,
    FootyI18n: windowObj.FootyI18n,
    FootySfx: windowObj.FootySfx,
  };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

console.log('Running unified display settings unit tests...');

test('restores default light theme and default contrast synchronously before first paint', () => {
  const h = createHarness('/index.html', { pageType: 'lobby' });
  assert.strictEqual(h.documentElement.getAttribute('data-theme'), 'light');
  assert.strictEqual(h.documentElement.getAttribute('data-contrast'), 'default');
  assert.strictEqual(h.documentElement.classList.contains('dark'), false);
});

test('restores saved dark + high-contrast preferences synchronously in footy-consent-init.js', () => {
  const h = createHarness('/games/top_transfers.html', {
    initialPrefs: JSON.stringify({ theme: 'dark', contrast: 'high' }),
  });
  assert.strictEqual(h.documentElement.getAttribute('data-theme'), 'dark');
  assert.strictEqual(h.documentElement.getAttribute('data-contrast'), 'high');
  assert.strictEqual(h.documentElement.classList.contains('dark'), true);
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
  const sfxSwitch = h.document.getElementById('fa-toggle-sound-effects');
  assert.strictEqual(darkSwitch.getAttribute('role'), 'switch');
  assert.strictEqual(darkSwitch.getAttribute('aria-checked'), 'false');
  assert.strictEqual(hcSwitch.getAttribute('role'), 'switch');
  assert.strictEqual(hcSwitch.getAttribute('aria-checked'), 'false');
  assert.strictEqual(sfxSwitch.getAttribute('role'), 'switch');
  assert.strictEqual(sfxSwitch.getAttribute('aria-checked'), 'true');

  // Toggle Dark Theme ON -> Dark Mode
  darkSwitch.click();
  assert.strictEqual(darkSwitch.getAttribute('aria-checked'), 'true');
  assert.strictEqual(h.documentElement.getAttribute('data-theme'), 'dark');
  assert.strictEqual(h.documentElement.classList.contains('dark'), true);

  // Toggle High Contrast ON
  hcSwitch.click();
  assert.strictEqual(hcSwitch.getAttribute('aria-checked'), 'true');
  assert.strictEqual(h.documentElement.getAttribute('data-contrast'), 'high');

  // Toggle Sound Effects OFF -> ON -> OFF
  sfxSwitch.click();
  assert.strictEqual(sfxSwitch.getAttribute('aria-checked'), 'false');
  sfxSwitch.click();
  assert.strictEqual(sfxSwitch.getAttribute('aria-checked'), 'true');
  sfxSwitch.click();
  assert.strictEqual(sfxSwitch.getAttribute('aria-checked'), 'false');

  const saved = JSON.parse(h.localStore.get('footy_v2_display_prefs'));
  assert.deepStrictEqual(saved, { theme: 'dark', contrast: 'high', sound: 'off' });

  // Escape closes modal and restores focus to trigger
  h.fireKeydown('Escape');
  assert.strictEqual(modal.classList.contains('hidden'), true, 'Escape should close modal');
  assert.strictEqual(h.document.activeElement, trigger, 'Focus should return to #fa-settings-btn');
});

test('hides and labels #fa-backup-file-input in EN and ES and excludes it from FootyDialog focus order', () => {
  const cases = [
    {
      path: '/games/top_transfers.html',
      pageType: 'game',
      expectedAriaLabel: 'Import JSON backup file',
    },
    {
      path: '/es/games/top_transfers.html',
      pageType: 'game',
      expectedAriaLabel: 'Importar archivo JSON de copia de seguridad',
    },
  ];

  for (const tc of cases) {
    const h = createHarness(tc.path, { pageType: tc.pageType });
    h.fireDOMContentLoaded();
    h.document.getElementById('fa-settings-btn').click();

    const modal = h.document.getElementById('fa-settings-modal');
    const fileInput = h.document.getElementById('fa-backup-file-input');
    const importBtn = h.document.getElementById('fa-backup-import-file-btn');

    assert.ok(fileInput, `#fa-backup-file-input should exist on ${tc.path}`);
    assert.ok(importBtn, `#fa-backup-import-file-btn should exist on ${tc.path}`);
    assert.strictEqual(fileInput.hasAttribute('hidden'), true, 'file input must carry hidden');
    assert.strictEqual(
      fileInput.getAttribute('tabindex'),
      '-1',
      'file input must carry tabindex="-1"'
    );
    assert.strictEqual(
      fileInput.getAttribute('aria-hidden'),
      'true',
      'file input must carry aria-hidden="true"'
    );
    assert.strictEqual(
      fileInput.getAttribute('aria-label'),
      tc.expectedAriaLabel,
      `file input must carry localized aria-label on ${tc.path}`
    );
    assert.strictEqual(
      fileInput.classList.contains('fa-sr-only'),
      false,
      'file input must not use .fa-sr-only'
    );

    const focusable = h.FootyUI.FootyDialog.getFocusableElements(modal);
    const focusableIds = focusable.map((el) => el.id);
    assert.ok(
      focusableIds.includes('fa-backup-import-file-btn'),
      'Import JSON button must remain in FootyDialog focusable elements'
    );
    assert.ok(
      !focusableIds.includes('fa-backup-file-input'),
      'Hidden file input must be excluded from FootyDialog focusable elements'
    );

    let fileClickCount = 0;
    fileInput.addEventListener('click', () => {
      fileClickCount += 1;
    });
    importBtn.click();
    assert.strictEqual(
      fileClickCount,
      1,
      'Clicking #fa-backup-import-file-btn must programmatically trigger #fa-backup-file-input'
    );
  }
});

test('falls back safely when localStorage is unavailable or corrupted', () => {
  const blocked = createHarness('/index.html', { pageType: 'lobby', throwStorage: true });
  blocked.fireDOMContentLoaded();
  assert.deepStrictEqual(
    { ...blocked.FootyUI.getDisplayPrefs() },
    {
      theme: 'light',
      contrast: 'default',
      sound: 'on',
    }
  );
  blocked.FootyUI.setDisplayPrefs({ theme: 'dark', contrast: 'high', sound: 'off' });
  assert.deepStrictEqual(
    { ...blocked.FootyUI.getDisplayPrefs() },
    {
      theme: 'dark',
      contrast: 'high',
      sound: 'off',
    }
  );

  const corrupt = createHarness('/index.html', {
    pageType: 'lobby',
    initialPrefs: '{not-valid-json',
  });
  assert.strictEqual(corrupt.documentElement.getAttribute('data-theme'), 'light');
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
  assert.ok(
    modal.innerHTML.includes('Efectos de Sonido'),
    'Should render Spanish Sound Effects label'
  );
  assert.ok(modal.innerHTML.includes('PREFERENCIAS DE PANTALLA'), 'Should render Spanish subtitle');
  assert.ok(!modal.innerHTML.includes('Dark Theme'), 'Must not leak English labels on /es/');
  assert.ok(!modal.innerHTML.includes('Sound Effects'), 'Must not leak English SFX label on /es/');
});

test('remaps share emoji grids for High Contrast Mode and Light Mode (standard and custom)', () => {
  const h = createHarness('/games/top_transfers.html', { pageType: 'game' });
  h.fireDOMContentLoaded();

  // Default Light Mode + Default Contrast
  assert.strictEqual(h.FootyUI.buildEmojiGrid(3, 5, false, false), '🟩🟩🟩⬜⬜');
  assert.strictEqual(h.FootyUI.buildEmojiGrid(3, 5, false, true), '🟩🟩🟩🟨🟨');

  // Opt-in Dark Mode + Default Contrast
  h.FootyUI.setDisplayPrefs({ theme: 'dark', contrast: 'default' });
  assert.strictEqual(h.FootyUI.buildEmojiGrid(3, 5, false, false), '🟩🟩🟩⬛⬛');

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
  const deferredCssPath = path.resolve(__dirname, '../games/footy-ui-deferred.css');
  const gameplayDeferredCssPath = path.resolve(__dirname, '../games/footy-gameplay-deferred.css');
  const onboardingCssPath = path.resolve(__dirname, '../src/footy-ui/css/onboarding.css');
  const css = fs.readFileSync(cssPath, 'utf8');
  const allCss = `${css}\n${fs.readFileSync(deferredCssPath, 'utf8')}\n${fs.readFileSync(gameplayDeferredCssPath, 'utf8')}\n${fs.readFileSync(onboardingCssPath, 'utf8')}`;

  const requiredSelectorPatterns = [
    /:root\s*\{/,
    /:root\[data-theme=["']?dark["']?\]\s*\{/,
    /:root\[data-contrast=["']?high["']?\]\s*\{/,
    /:root\[data-theme=["']?dark["']?\]\[data-contrast=["']?high["']?\]\s*\{/,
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
    assert.ok(
      allCss.includes(tok),
      `Expected semantic token ${tok} in games/footy-ui.css or games/footy-ui-deferred.css`
    );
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

test('syncs <meta name="theme-color"> during pre-paint init and live Light/Dark toggles', () => {
  // Default light mode -> #f8fafc
  const lightHarness = createHarness('/index.html', { pageType: 'lobby' });
  assert.strictEqual(
    lightHarness.document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    '#f8fafc'
  );

  // Saved dark mode -> #0f172a before first paint
  const darkHarness = createHarness('/games/top_transfers.html', {
    initialPrefs: JSON.stringify({ theme: 'dark', contrast: 'default' }),
  });
  assert.strictEqual(
    darkHarness.document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    '#0f172a'
  );

  // Creates <meta name="theme-color"> if not yet parsed in <head>
  const createdHarness = createHarness('/about.html', {
    initialPrefs: JSON.stringify({ theme: 'light', contrast: 'default' }),
    omitThemeColorMeta: true,
  });
  assert.strictEqual(
    createdHarness.document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    '#f8fafc'
  );

  // Live toggle in Display Settings updates #f8fafc -> #0f172a -> #f8fafc
  lightHarness.fireDOMContentLoaded();
  lightHarness.document.getElementById('fa-settings-btn').click();
  const darkSwitch = lightHarness.document.getElementById('fa-toggle-dark-theme');
  darkSwitch.click();
  assert.strictEqual(
    lightHarness.document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    '#0f172a'
  );
  darkSwitch.click();
  assert.strictEqual(
    lightHarness.document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    '#f8fafc'
  );
});

test('announces Sound Effects toggle state in EN and ES via FootyAnnouncer', () => {
  const en = createHarness('/games/top_transfers.html', { pageType: 'game' });
  en.fireDOMContentLoaded();
  const enAnnouncements = [];
  en.FootyUI.FootyAnnouncer.announce = (msg, politeness) =>
    enAnnouncements.push({ msg, politeness });
  en.document.getElementById('fa-settings-btn').click();
  const enSfx = en.document.getElementById('fa-toggle-sound-effects');
  enSfx.click();
  enSfx.click();
  assert.deepStrictEqual(enAnnouncements, [
    { msg: 'Sound off.', politeness: 'polite' },
    { msg: 'Sound on.', politeness: 'polite' },
  ]);

  const es = createHarness('/es/games/top_transfers.html', { pageType: 'game' });
  es.fireDOMContentLoaded();
  const esAnnouncements = [];
  es.FootyUI.FootyAnnouncer.announce = (msg, politeness) =>
    esAnnouncements.push({ msg, politeness });
  es.document.getElementById('fa-settings-btn').click();
  const esSfx = es.document.getElementById('fa-toggle-sound-effects');
  esSfx.click();
  esSfx.click();
  assert.deepStrictEqual(esAnnouncements, [
    { msg: 'Sonido desactivado.', politeness: 'polite' },
    { msg: 'Sonido activado.', politeness: 'polite' },
  ]);
});

test('synthesizes Web Audio cues and haptics, respects sound=off, reduced-motion, and absent APIs', () => {
  function makeMockAudioContext(initialState = 'running', autoResume = true) {
    const oscillators = [];
    let resumeCalls = 0;
    class MockAudioContext {
      constructor() {
        this.state = initialState;
        this.currentTime = 1.0;
        this.destination = {};
      }
      resume() {
        resumeCalls++;
        if (autoResume) this.state = 'running';
        return Promise.resolve();
      }
      createOscillator() {
        const osc = {
          type: 'sine',
          frequency: { setValueAtTime() {} },
          connect() {},
          start() {
            this.started = true;
          },
          stop() {
            this.stopped = true;
          },
        };
        oscillators.push(osc);
        return osc;
      }
      createGain() {
        return {
          gain: {
            setValueAtTime() {},
            linearRampToValueAtTime() {},
            exponentialRampToValueAtTime() {},
          },
          connect() {},
        };
      }
    }
    return { MockAudioContext, oscillators, getResumeCalls: () => resumeCalls };
  }

  // 1. Plays all 6 cues and triggers haptics when enabled & motion allowed
  const vibrates = [];
  const mockAudio = makeMockAudioContext('running');
  const h = createHarness('/games/top_transfers.html', {
    pageType: 'game',
    loadSfx: true,
    AudioContext: mockAudio.MockAudioContext,
    vibrate: (p) => vibrates.push(p),
  });
  h.fireDOMContentLoaded();
  for (const cue of ['correct', 'wrong', 'bonus', 'win', 'partial', 'loss']) {
    assert.strictEqual(h.FootySfx.play(cue), true, `Expected cue ${cue} to play`);
  }
  assert.ok(mockAudio.oscillators.length >= 15, 'Should schedule oscillators across all 6 cues');
  assert.strictEqual(vibrates.length, 6, 'Should trigger haptic pulse for each cue');

  // 2. Respects sound: 'off' (mutes both audio and haptics)
  const oscBeforeMute = mockAudio.oscillators.length;
  h.FootyUI.setDisplayPrefs({ sound: 'off' });
  assert.strictEqual(h.FootySfx.play('correct'), false);
  assert.strictEqual(mockAudio.oscillators.length, oscBeforeMute);
  assert.strictEqual(vibrates.length, 6);

  // 3. Suppresses haptics when prefers-reduced-motion: reduce is active
  const rmVibrates = [];
  const rmAudio = makeMockAudioContext('running');
  const rm = createHarness('/games/top_transfers.html', {
    pageType: 'game',
    loadSfx: true,
    reducedMotion: true,
    AudioContext: rmAudio.MockAudioContext,
    vibrate: (p) => rmVibrates.push(p),
  });
  rm.fireDOMContentLoaded();
  assert.strictEqual(rm.FootyUI.prefersReducedMotion(), true);
  assert.strictEqual(rm.FootySfx.play('win'), true, 'Audio cue should still play');
  assert.strictEqual(rmVibrates.length, 0, 'Haptics must be suppressed under reduced motion');

  // 4. Suspended AudioContext calls resume and silently no-ops if still suspended
  const suspAudio = makeMockAudioContext('suspended', false);
  const susp = createHarness('/games/top_transfers.html', {
    pageType: 'game',
    loadSfx: true,
    AudioContext: suspAudio.MockAudioContext,
  });
  susp.fireDOMContentLoaded();
  susp.firePointerdown();
  assert.ok(suspAudio.getResumeCalls() >= 1, 'First gesture should attempt AudioContext.resume()');
  assert.strictEqual(susp.FootySfx.play('correct'), false, 'Should no-op while still suspended');
  assert.strictEqual(suspAudio.oscillators.length, 0, 'Must not schedule audio while suspended');

  // 5. Silent fallback when AudioContext and navigator.vibrate are absent
  const bare = createHarness('/games/top_transfers.html', { pageType: 'game', loadSfx: true });
  bare.fireDOMContentLoaded();
  assert.doesNotThrow(() => {
    bare.FootySfx.unlock();
    bare.FootySfx.play('win');
  });
});

test('dispatches SFX cues from FootyLives, trackGuess, and FootyModal with !isRestore gating', () => {
  const h = createHarness('/games/top_transfers.html', { pageType: 'game' });
  h.fireDOMContentLoaded();
  const played = [];
  h.window.FootySfx = {
    play(cue) {
      played.push(cue);
      return true;
    },
  };

  // FootyLives lose ('wrong') and add ('bonus')
  const lives = new h.FootyUI.FootyLives({ initial: 3 });
  lives.lose();
  lives.add(1, 'bonus');
  lives.add(1, 'bonus', { silent: true });

  // trackGuess positive guess ('correct'), duplicate ignored
  h.FootyUI.trackGuess({ isCorrect: true, guess: 'Messi' });
  h.FootyUI.trackGuess({ isCorrect: true, isDuplicate: true, guess: 'Messi' });

  // FootyModal live completions vs restored completion (!isRestore gating)
  const modalEl = h.document.createElement('div');
  modalEl.id = 'result-modal';
  const modalCard = h.document.createElement('div');
  modalCard.className = 'fa-modal-card';
  modalEl.appendChild(modalCard);
  modalEl.firstElementChild = modalCard;
  h.document.body.appendChild(modalEl);

  const restoredModal = new h.FootyUI.FootyModal({ modalId: 'result-modal' });
  restoredModal.show({ won: true, score: 10, maxScore: 10, isRestore: true });

  const winModal = new h.FootyUI.FootyModal({ modalId: 'result-modal' });
  winModal.show({ won: true, score: 10, maxScore: 10 });

  const partialModal = new h.FootyUI.FootyModal({ modalId: 'result-modal' });
  partialModal.show({ won: false, isPartial: true, score: 6, maxScore: 10 });

  const lossModal = new h.FootyUI.FootyModal({ modalId: 'result-modal' });
  lossModal.show({ won: false, score: 0, maxScore: 10 });

  assert.deepStrictEqual(played, ['wrong', 'bonus', 'correct', 'win', 'partial', 'loss']);

  // When sound is off, none of the hooks play cues
  h.FootyUI.setDisplayPrefs({ sound: 'off' });
  lives.lose();
  h.FootyUI.trackGuess({ isCorrect: true, guess: 'Ronaldo' });
  assert.deepStrictEqual(played, ['wrong', 'bonus', 'correct', 'win', 'partial', 'loss']);
});

test('renders persistent Install App row in Settings (EN/ES) and shows installed badge in standalone mode', () => {
  const en = createHarness('/games/top_transfers.html', { pageType: 'game' });
  en.fireDOMContentLoaded();
  en.document.getElementById('fa-settings-btn').click();
  assert.ok(
    en.document.getElementById('fa-settings-install-row'),
    'Settings must render #fa-settings-install-row'
  );
  assert.ok(
    en.document.getElementById('fa-settings-install-btn'),
    'Install button must be rendered in browser mode'
  );
  assert.strictEqual(
    en.document.getElementById('fa-settings-install-status'),
    null,
    'Installed badge must not be rendered in browser mode'
  );
  assert.ok(en.document.getElementById('fa-settings-modal').innerHTML.includes('Install App'));

  // Spanish localization
  const es = createHarness('/es/games/top_transfers.html', { pageType: 'game' });
  es.fireDOMContentLoaded();
  es.document.getElementById('fa-settings-btn').click();
  assert.ok(es.document.getElementById('fa-settings-modal').innerHTML.includes('Instalar App'));
  assert.ok(es.document.getElementById('fa-settings-install-btn'));
});

test('renders Offline Daily Pack row in Settings (EN/ES/PT), triggers caching, and syncs live state transitions', () => {
  const cases = [
    {
      path: '/',
      lang: 'en',
      title: 'Offline Daily Pack',
      saveLabel: 'Save Offline',
      savingLabel: 'Saving...',
      readyLabel: 'Offline Ready',
    },
    {
      path: '/es/',
      lang: 'es',
      title: 'Pack Diario Offline',
      saveLabel: 'Guardar Offline',
      savingLabel: 'Guardando...',
      readyLabel: 'Listo Offline',
    },
    {
      path: '/pt/',
      lang: 'pt',
      title: 'Pacote Diário Offline',
      saveLabel: 'Salvar Offline',
      savingLabel: 'Salvando...',
      readyLabel: 'Pronto Offline',
    },
  ];

  for (const c of cases) {
    const h = createHarness(c.path, { pageType: 'lobby' });
    let status = 'save';
    const triggerCalls = [];
    const labelFor = (st) =>
      st === 'ready' ? c.readyLabel : st === 'saving' ? c.savingLabel : c.saveLabel;
    const emitState = () => {
      h.window.dispatchEvent({
        type: 'fa-offline-pack-state',
        detail: {
          status,
          label: labelFor(status),
          ready: status === 'ready',
          saving: status === 'saving',
          lang: c.lang,
        },
      });
    };
    h.window.FootyLobby = {
      getOfflinePackState: () => ({
        status,
        label: labelFor(status),
        ready: status === 'ready',
        saving: status === 'saving',
        lang: c.lang,
      }),
      triggerOfflinePackSave: (opts) => {
        triggerCalls.push(opts);
        status = 'saving';
        emitState();
        return true;
      },
    };
    h.fireDOMContentLoaded();
    h.document.getElementById('fa-settings-btn').click();

    const row = h.document.getElementById('fa-settings-offline-row');
    const btn = h.document.getElementById('fa-settings-offline-btn');
    const assertOfflineBtnAccessibleNameAttrs = (phase) => {
      assert.strictEqual(
        btn.hasAttribute('aria-labelledby'),
        false,
        `${c.lang} (${phase}): #fa-settings-offline-btn must omit aria-labelledby so visible text sets accessible name`
      );
      assert.strictEqual(
        btn.getAttribute('aria-labelledby'),
        null,
        `${c.lang} (${phase}): #fa-settings-offline-btn aria-labelledby must be null`
      );
      assert.strictEqual(
        btn.getAttribute('aria-describedby'),
        'fa-setting-offline-label fa-setting-offline-desc',
        `${c.lang} (${phase}): #fa-settings-offline-btn must reference row heading and description via aria-describedby`
      );
    };
    assert.ok(row, `${c.lang}: Settings must render #fa-settings-offline-row`);
    assert.ok(btn, `${c.lang}: Settings must render #fa-settings-offline-btn`);
    assertOfflineBtnAccessibleNameAttrs('initial save');
    assert.ok(
      h.document.getElementById('fa-settings-modal').innerHTML.includes(c.title),
      `${c.lang}: Settings must include localized Offline Daily Pack title`
    );
    assert.ok(
      h.document
        .getElementById('fa-settings-modal')
        .innerHTML.includes('data-offline-state="save"'),
      `${c.lang}: Settings must render initial save state`
    );
    assert.ok(h.document.getElementById('fa-settings-modal').innerHTML.includes(c.saveLabel));

    // Clicking button triggers CACHE_DAILY_PACK via FootyLobby and transitions to saving
    btn.click();
    assert.strictEqual(triggerCalls.length, 1);
    assert.strictEqual(triggerCalls[0].surface, 'settings_modal');
    assert.strictEqual(triggerCalls[0].lang, c.lang);
    assert.strictEqual(row.getAttribute('data-offline-state'), 'saving');
    assert.strictEqual(btn.getAttribute('aria-busy'), 'true');
    assert.strictEqual(btn.disabled, true);
    assert.ok(btn.innerHTML.includes(c.savingLabel));
    assertOfflineBtnAccessibleNameAttrs('saving');

    // Transition to ready via live state event
    status = 'ready';
    emitState();
    assert.strictEqual(row.getAttribute('data-offline-state'), 'ready');
    assert.strictEqual(btn.getAttribute('aria-busy'), 'false');
    assert.strictEqual(btn.disabled, false);
    assert.ok(btn.className.includes('is-ready'));
    assert.ok(btn.innerHTML.includes(c.readyLabel));
    assertOfflineBtnAccessibleNameAttrs('ready');

    // Fallback back to save on timeout/error
    status = 'save';
    emitState();
    assert.strictEqual(row.getAttribute('data-offline-state'), 'save');
    assert.strictEqual(btn.className.includes('is-ready'), false);
    assert.ok(btn.innerHTML.includes(c.saveLabel));
    assertOfflineBtnAccessibleNameAttrs('fallback save');

    // Closing modal removes live listener
    h.document.getElementById('fa-settings-close-btn').click();
    status = 'ready';
    emitState();
    assert.strictEqual(
      row.getAttribute('data-offline-state'),
      'save',
      `${c.lang}: closed Settings modal must detach fa-offline-pack-state listener`
    );
  }
});

(async () => {
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    const h = createHarness('/games/top_transfers.html', { pageType: 'game' });
    h.fireDOMContentLoaded();
    h.document.getElementById('fa-settings-btn').click();

    const toasts = [];
    const announcements = [];
    h.FootyUI.toast = (msg) => toasts.push(msg);
    h.FootyUI.FootyAnnouncer.announce = (msg, politeness) =>
      announcements.push({ msg, politeness });
    h.FootyUI.triggerManualPWAInstall = () => Promise.reject(new Error('lazy PWA chunk failed'));

    h.document.getElementById('fa-settings-install-btn').click();
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    const expectedGuidance =
      'Tap your browser settings menu (⋮) and select "Install App" or "Add to Home Screen".';
    assert.strictEqual(toasts.length, 1, 'Rejected Settings install must display fallback toast');
    assert.strictEqual(toasts[0], expectedGuidance);
    assert.ok(
      announcements.some((a) => a.msg === expectedGuidance && a.politeness === 'polite'),
      'Rejected Settings install must politely announce fallback guidance'
    );
    assert.strictEqual(
      unhandled.length,
      0,
      `Expected zero unhandled rejections from Settings install button, got: ${unhandled.map(String).join('; ')}`
    );
    passed++;
    console.log(
      '  PASS: Settings install button catches rejected triggerManualPWAInstall with fallback guidance'
    );
  } finally {
    process.removeListener('unhandledRejection', onUnhandled);
  }
  console.log(`\nAll ${passed} display settings tests passed!`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
