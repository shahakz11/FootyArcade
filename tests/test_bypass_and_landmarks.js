'use strict';

/**
 * Unit & contract tests for WCAG 2.2 SC 2.4.1 (Bypass Blocks) & SC 1.3.1
 * (Info and Relationships) runtime skip link and header nav landmark injection
 * via FootyUI.initBypassAndLandmarks().
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const I18N_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const FOOTY_UI_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const FOOTY_SHELL_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-shell.js'), 'utf8');
const FOOTY_UI_CSS = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.css'), 'utf8');

function createMockElement(tagName, opts = {}) {
  const attrs = new Map();
  const listeners = new Map();
  const el = {
    tagName: String(tagName || 'div').toUpperCase(),
    id: opts.id || '',
    className: opts.className || '',
    textContent: opts.textContent || '',
    children: [],
    parentNode: null,
    style: { setProperty() {} },
    classList: {
      add() {},
      remove() {},
      contains(c) {
        return String(el.className || '')
          .split(/\s+/)
          .includes(c);
      },
    },
    get firstChild() {
      return this.children[0] || null;
    },
    getAttribute(name) {
      if (name === 'id') return this.id || null;
      if (name === 'class') return this.className || null;
      return attrs.has(name) ? attrs.get(name) : null;
    },
    hasAttribute(name) {
      if (name === 'id') return Boolean(this.id);
      return attrs.has(name);
    },
    setAttribute(name, value) {
      const v = String(value);
      if (name === 'id') this.id = v;
      else if (name === 'class') this.className = v;
      else attrs.set(name, v);
    },
    removeAttribute(name) {
      if (name === 'id') this.id = '';
      else attrs.delete(name);
    },
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      child.parentNode = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx === -1) this.children.push(child);
      else this.children.splice(idx, 0, child);
      return child;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchClick() {
      let prevented = false;
      const ev = {
        preventDefault() {
          prevented = true;
        },
      };
      for (const fn of listeners.get('click') || []) fn(ev);
      return prevented;
    },
    querySelector(sel) {
      const match = (node) => {
        if (sel === 'nav, [role="navigation"]') {
          return node.tagName === 'NAV' || node.getAttribute('role') === 'navigation';
        }
        if (sel === '.fa-game-header-controls') {
          return node.classList.contains('fa-game-header-controls');
        }
        if (sel === '#lang-switcher') {
          return node.id === 'lang-switcher';
        }
        if (sel === 'a[href], button') {
          return (node.tagName === 'A' && node.hasAttribute('href')) || node.tagName === 'BUTTON';
        }
        if (sel === 'h1, h2, h3, h4, h5, h6') {
          return /^H[1-6]$/.test(node.tagName);
        }
        if (sel === 'div:last-child') {
          return node === this.children[this.children.length - 1] && node.tagName === 'DIV';
        }
        return false;
      };
      const walk = (nodes) => {
        for (const n of nodes) {
          if (match(n)) return n;
          const found = walk(n.children || []);
          if (found) return found;
        }
        return null;
      };
      return walk(this.children);
    },
  };
  if (opts.attrs) {
    for (const [k, v] of Object.entries(opts.attrs)) el.setAttribute(k, v);
  }
  return el;
}

function runRuntimeHarness({ bundleSrc, lang = 'en', reducedMotion = false, buildDom }) {
  const domListeners = {};
  const body = createMockElement('body');
  let activeElement = null;
  const scrollCalls = [];

  const { header, main } = buildDom(body, createMockElement);
  if (main) {
    main.focus = () => {
      activeElement = main;
    };
    main.scrollIntoView = (opts) => {
      scrollCalls.push(opts);
    };
  }

  const allNodes = () => {
    const out = [];
    const walk = (n) => {
      out.push(n);
      for (const c of n.children || []) walk(c);
    };
    walk(body);
    return out;
  };

  const doc = {
    readyState: 'loading',
    documentElement: { lang, style: { setProperty() {} } },
    head: createMockElement('head'),
    body,
    scripts: [],
    currentScript: null,
    get activeElement() {
      return activeElement;
    },
    createElement: (tag) => createMockElement(tag),
    getElementById(id) {
      const found = allNodes().find((n) => n.id === id);
      if (found) return found;
      if (id.startsWith('fa-feedback-')) return createMockElement('div', { id });
      return null;
    },
    querySelector(sel) {
      if (sel === 'main') return allNodes().find((n) => n.tagName === 'MAIN') || null;
      if (sel === 'header') return allNodes().find((n) => n.tagName === 'HEADER') || null;
      if (sel === '.fa-skip-link') {
        return allNodes().find((n) => n.classList.contains('fa-skip-link')) || null;
      }
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '.fa-skip-link') {
        return allNodes().filter((n) => n.classList.contains('fa-skip-link'));
      }
      if (sel === 'nav, [role="navigation"]') {
        return allNodes().filter(
          (n) => n.tagName === 'NAV' || n.getAttribute('role') === 'navigation'
        );
      }
      return [];
    },
    addEventListener(ev, fn) {
      if (!domListeners[ev]) domListeners[ev] = [];
      domListeners[ev].push(fn);
    },
    removeEventListener() {},
  };

  const store = {};
  const storage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => {
      store[k] = String(v);
    },
    removeItem: (k) => {
      delete store[k];
    },
    get length() {
      return Object.keys(store).length;
    },
    key: (i) => Object.keys(store)[i] || null,
  };

  const win = {
    location: {
      hostname: 'playmaker.best',
      pathname: lang === 'es' ? '/es/' : '/',
      search: '',
      hash: '',
      href: lang === 'es' ? 'https://playmaker.best/es/' : 'https://playmaker.best/',
      replace() {},
    },
    document: doc,
    localStorage: storage,
    sessionStorage: storage,
    navigator: { language: lang === 'es' ? 'es-ES' : 'en-US' },
    matchMedia: (q) => ({
      matches: reducedMotion && q.includes('prefers-reduced-motion'),
      addEventListener() {},
      removeEventListener() {},
    }),
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (cb) => cb(),
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    console,
  };
  win.window = win;
  win.self = win;
  win.globalThis = win;

  const ctx = vm.createContext(win);
  vm.runInContext(I18N_SRC, ctx);
  vm.runInContext(bundleSrc, ctx);

  // Trigger DOMContentLoaded
  doc.readyState = 'interactive';
  for (const fn of domListeners.DOMContentLoaded || []) fn();

  return { win, doc, body, header, main, scrollCalls };
}

// 1. English lobby via footy-shell.js
{
  let controlsDiv;
  const { win, doc, body, main, scrollCalls } = runRuntimeHarness({
    bundleSrc: FOOTY_SHELL_SRC,
    lang: 'en',
    reducedMotion: false,
    buildDom(b, el) {
      const header = el('header');
      header.appendChild(el('a', { attrs: { href: '/' } }));
      controlsDiv = el('div', { className: 'flex items-center gap-3' });
      controlsDiv.appendChild(el('a', { attrs: { href: '/es/' }, textContent: 'ES' }));
      header.appendChild(controlsDiv);
      b.appendChild(header);
      const m = el('main');
      b.appendChild(m);
      return { header, main: m };
    },
  });

  assert.strictEqual(typeof win.FootyUI.initBypassAndLandmarks, 'function');
  const skip = body.firstChild;
  assert.ok(skip, 'Skip link should be prepended as first child of body');
  assert.strictEqual(skip.className, 'fa-skip-link');
  assert.strictEqual(skip.getAttribute('href'), '#main-content');
  assert.strictEqual(skip.textContent, 'Skip to main content');
  assert.strictEqual(main.id, 'main-content');
  assert.strictEqual(main.getAttribute('tabindex'), '-1');
  assert.strictEqual(controlsDiv.getAttribute('role'), 'navigation');
  assert.strictEqual(controlsDiv.getAttribute('aria-label'), 'Primary navigation');

  // Activation focuses <main> and calls scrollToElement (smooth when motion allowed)
  const prevented = skip.dispatchClick();
  assert.strictEqual(prevented, true);
  assert.strictEqual(doc.activeElement, main);
  assert.strictEqual(scrollCalls.length, 1);
  assert.strictEqual(scrollCalls[0].behavior, 'smooth');
  assert.strictEqual(scrollCalls[0].block, 'start');

  // Idempotency: repeated calls do not duplicate skip link or nav landmarks
  win.FootyUI.initBypassAndLandmarks();
  win.FootyUI.initBypassAndLandmarks();
  assert.strictEqual(doc.querySelectorAll('.fa-skip-link').length, 1);
  assert.strictEqual(doc.querySelectorAll('nav, [role="navigation"]').length, 1);
}

// 2. Spanish daily game via footy-ui.js with prefers-reduced-motion: reduce
{
  let controlsDiv;
  const { win, body, scrollCalls } = runRuntimeHarness({
    bundleSrc: FOOTY_UI_SRC,
    lang: 'es',
    reducedMotion: true,
    buildDom(b, el) {
      const header = el('header', { className: 'fa-game-header' });
      header.appendChild(el('a', { className: 'fa-game-header-brand', attrs: { href: '../' } }));
      header.appendChild(el('div', { id: 'lang-switcher' }));
      controlsDiv = el('div', { className: 'fa-game-header-controls flex items-center' });
      header.appendChild(controlsDiv);
      b.appendChild(header);
      const m = el('main');
      b.appendChild(m);
      return { header, main: m };
    },
  });

  const skip = body.firstChild;
  assert.strictEqual(skip.textContent, 'Saltar al contenido principal');
  assert.strictEqual(controlsDiv.getAttribute('role'), 'navigation');
  assert.strictEqual(controlsDiv.getAttribute('aria-label'), 'Navegación principal');

  skip.dispatchClick();
  assert.strictEqual(scrollCalls.length, 1);
  assert.strictEqual(
    scrollCalls[0].behavior,
    'auto',
    'scrollToElement must use behavior: auto under prefers-reduced-motion: reduce'
  );

  win.FootyUI.initBypassAndLandmarks();
  assert.strictEqual(body.children.filter((c) => c.className === 'fa-skip-link').length, 1);
}

// 3. Breadcrumb <nav> inside <main> (privacy.html / terms.html) stays intact AND header still gets its nav landmark
{
  let controlsDiv;
  let breadcrumbNav;
  const { doc } = runRuntimeHarness({
    bundleSrc: FOOTY_SHELL_SRC,
    lang: 'en',
    buildDom(b, el) {
      const header = el('header');
      header.appendChild(el('div', { className: 'flex items-center' }));
      controlsDiv = el('div', { className: 'flex items-center gap-3' });
      controlsDiv.appendChild(el('button', { textContent: 'Menu' }));
      header.appendChild(controlsDiv);
      b.appendChild(header);
      const m = el('main');
      breadcrumbNav = el('nav', { attrs: { 'aria-label': 'Breadcrumb' } });
      m.appendChild(breadcrumbNav);
      b.appendChild(m);
      return { header, main: m };
    },
  });

  assert.strictEqual(controlsDiv.getAttribute('role'), 'navigation');
  assert.strictEqual(controlsDiv.getAttribute('aria-label'), 'Primary navigation');
  assert.strictEqual(breadcrumbNav.getAttribute('aria-label'), 'Breadcrumb');
  assert.strictEqual(doc.querySelectorAll('nav, [role="navigation"]').length, 2);
}

// 4. Press-kit-style <header> (marketing.html / es/marketing.html): #lang-switcher gets nav role, hero <h1> div does not
{
  for (const [lang, expectedLabel, href] of [
    ['en', 'Primary navigation', 'es/marketing.html'],
    ['es', 'Navegación principal', '../marketing.html'],
  ]) {
    let langSwitcher;
    let bannerDiv;
    let heroDiv;
    const { doc } = runRuntimeHarness({
      bundleSrc: FOOTY_SHELL_SRC,
      lang,
      buildDom(b, el) {
        const header = el('header', { className: 'text-center space-y-6' });
        langSwitcher = el('div', { id: 'lang-switcher', className: 'flex justify-end' });
        langSwitcher.appendChild(el('a', { attrs: { href }, textContent: 'Switch' }));
        header.appendChild(langSwitcher);

        bannerDiv = el('div', { className: 'rounded-2xl overflow-hidden' });
        bannerDiv.appendChild(el('img', { attrs: { src: 'banner.png', alt: 'Banner' } }));
        header.appendChild(bannerDiv);

        heroDiv = el('div', { className: 'space-y-4 pt-4' });
        heroDiv.appendChild(el('h1', { textContent: 'DOMINATE THE PITCH' }));
        heroDiv.appendChild(el('p', { textContent: 'Welcome to Playmaker.' }));
        header.appendChild(heroDiv);

        b.appendChild(header);
        const m = el('main');
        b.appendChild(m);
        return { header, main: m };
      },
    });

    assert.strictEqual(langSwitcher.getAttribute('role'), 'navigation');
    assert.strictEqual(langSwitcher.getAttribute('aria-label'), expectedLabel);
    assert.strictEqual(
      heroDiv.getAttribute('role'),
      null,
      'Hero <h1> container must not receive role="navigation"'
    );
    assert.strictEqual(
      bannerDiv.getAttribute('role'),
      null,
      'Banner image container must not receive role="navigation"'
    );
    assert.strictEqual(doc.querySelectorAll('nav, [role="navigation"]').length, 1);
  }
}

// 5. Nested #lang-switcher fallback when direct <div> children contain headings
{
  let wrapperDiv;
  let langSwitcher;
  const { doc } = runRuntimeHarness({
    bundleSrc: FOOTY_SHELL_SRC,
    lang: 'en',
    buildDom(b, el) {
      const header = el('header');
      wrapperDiv = el('div', { className: 'hero-wrapper' });
      langSwitcher = el('div', { id: 'lang-switcher' });
      langSwitcher.appendChild(el('a', { attrs: { href: '/es/' }, textContent: 'ES' }));
      wrapperDiv.appendChild(langSwitcher);
      wrapperDiv.appendChild(el('h1', { textContent: 'Title' }));
      header.appendChild(wrapperDiv);
      b.appendChild(header);
      const m = el('main');
      b.appendChild(m);
      return { header, main: m };
    },
  });

  assert.strictEqual(wrapperDiv.getAttribute('role'), null);
  assert.strictEqual(langSwitcher.getAttribute('role'), 'navigation');
  assert.strictEqual(langSwitcher.getAttribute('aria-label'), 'Primary navigation');
  assert.strictEqual(doc.querySelectorAll('nav, [role="navigation"]').length, 1);
}

// 6. Header with zero interactive controls injects no role="navigation"
{
  let imageDiv;
  let headingDiv;
  const { doc } = runRuntimeHarness({
    bundleSrc: FOOTY_SHELL_SRC,
    lang: 'en',
    buildDom(b, el) {
      const header = el('header');
      imageDiv = el('div');
      imageDiv.appendChild(el('img', { attrs: { src: 'logo.png', alt: 'Logo' } }));
      header.appendChild(imageDiv);
      headingDiv = el('div');
      headingDiv.appendChild(el('h1', { textContent: 'Static Banner' }));
      header.appendChild(headingDiv);
      b.appendChild(header);
      const m = el('main');
      b.appendChild(m);
      return { header, main: m };
    },
  });

  assert.strictEqual(imageDiv.getAttribute('role'), null);
  assert.strictEqual(headingDiv.getAttribute('role'), null);
  assert.strictEqual(doc.querySelectorAll('nav, [role="navigation"]').length, 0);
}

// 7. Built CSS contract checks (.fa-skip-link before reduced-motion block + scroll-margin-top)
{
  const skipIdx = FOOTY_UI_CSS.indexOf('.fa-skip-link:focus-visible');
  const reducedIdx = FOOTY_UI_CSS.indexOf('@media (prefers-reduced-motion: reduce)');
  assert.ok(skipIdx > -1, 'games/footy-ui.css must define .fa-skip-link:focus-visible');
  assert.ok(reducedIdx > -1, 'games/footy-ui.css must define prefers-reduced-motion block');
  assert.ok(
    skipIdx < reducedIdx,
    '.fa-skip-link rules must appear before @media (prefers-reduced-motion: reduce)'
  );
  assert.ok(
    /#main-content\s*\{[^}]*scroll-margin-top\s*:\s*5rem/.test(FOOTY_UI_CSS),
    '#main-content must declare scroll-margin-top: 5rem'
  );
  assert.ok(
    /\.fa-skip-link[\s\S]*z-index\s*:\s*100002/.test(FOOTY_UI_CSS),
    '.fa-skip-link must declare z-index: 100002'
  );
}

console.log('✓ Bypass skip link and header navigation landmark tests passed.');
