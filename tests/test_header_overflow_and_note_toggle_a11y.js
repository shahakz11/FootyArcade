'use strict';

/**
 * tests/test_header_overflow_and_note_toggle_a11y.js
 * Verifies WCAG 2.2 accessibility fixes for the mobile header overflow menu and note toggle:
 *  - SC 4.1.2: #fa-header-overflow-menu is pre-mounted (hidden, role="menu") before
 *    aria-controls="fa-header-overflow-menu" is set on #fa-header-more-btn, with lazy item population.
 *  - SC 2.4.11: focusout dismisses the open overflow menu when focus moves outside the menu
 *    and not to #fa-header-more-btn, while preserving Escape, ArrowDown/Up, Home/End, and outside click.
 *  - SC 1.4.11: .fa-note-toggle uses theme-aware --fa-input-border-resting and --fa-surface-subtle-bg
 *    tokens and a 2px high-contrast border width rule.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const CHUNKS_DIR = path.join(ROOT, 'games', 'chunks');
const HEADER_OVERFLOW_CHUNK = fs
  .readdirSync(CHUNKS_DIR)
  .find((f) => /^header-overflow-[A-Z0-9]+\.js$/.test(f));

assert(
  HEADER_OVERFLOW_CHUNK,
  'games/chunks/ must contain a built header-overflow-*.js lazy ESM chunk'
);

console.log('=== Testing Header Overflow Menu & Note Toggle Accessibility ===');

// ── 1. CSS Contract Checks (SC 1.4.11) ────────────────────────────────────
for (const relPath of [
  'src/footy-ui/css/header-overflow.css',
  path.join('games', 'chunks', HEADER_OVERFLOW_CHUNK),
]) {
  const css = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  const toggleRuleMatch = css.match(
    /#game-note-bar\.fa-note-collapsible\s+\.fa-note-toggle\s*\{([^}]+)\}/
  );
  assert(
    toggleRuleMatch,
    `${relPath} must define #game-note-bar.fa-note-collapsible .fa-note-toggle`
  );
  const block = toggleRuleMatch[1];

  assert(
    /border\s*:\s*1px\s+solid\s+var\(--fa-input-border-resting\)/.test(block),
    `${relPath} .fa-note-toggle must use border: 1px solid var(--fa-input-border-resting)`
  );
  assert(
    /background\s*:\s*var\(--fa-surface-subtle-bg\)/.test(block),
    `${relPath} .fa-note-toggle must use background: var(--fa-surface-subtle-bg)`
  );
  assert(
    !/rgba\(\s*255\s*,\s*255\s*,\s*255\s*,/.test(block),
    `${relPath} .fa-note-toggle must not hardcode white-alpha border or background`
  );
  assert(
    /:root\[data-contrast=['"]?high['"]?\]\s+#game-note-bar\.fa-note-collapsible\s+\.fa-note-toggle\s*\{[^}]*border-width\s*:\s*2px/.test(
      css
    ),
    `${relPath} must set border-width: 2px on .fa-note-toggle in high-contrast mode`
  );
  assert(
    /#fa-lives-actions-menu\s*\{[^}]*position\s*:\s*absolute/.test(css),
    `${relPath} must anchor #fa-lives-actions-menu with position: absolute`
  );
}

console.log(
  '✓ Test 1 passed: .fa-note-toggle uses theme-aware tokens and high-contrast 2px border'
);

// ── 2. Minimal DOM Harness for ESM header-overflow.js ─────────────────────
function createDomHarness({ lang = 'en' } = {}) {
  const byId = new Map();
  let activeElement = null;
  const docListeners = {};

  function createEl(tag, id = '') {
    const attrs = new Map();
    const children = [];
    const listeners = {};
    const classSet = new Set();
    let _id = id;
    let _innerHTML = '';
    let _textContent = '';

    const el = {
      tagName: tag.toUpperCase(),
      type: '',
      children,
      parentNode: null,
      get id() {
        return _id;
      },
      set id(val) {
        if (_id) byId.delete(_id);
        _id = String(val || '');
        if (_id) byId.set(_id, el);
      },
      get className() {
        return Array.from(classSet).join(' ');
      },
      set className(val) {
        classSet.clear();
        String(val || '')
          .split(/\s+/)
          .filter(Boolean)
          .forEach((c) => classSet.add(c));
      },
      get innerHTML() {
        return _innerHTML;
      },
      set innerHTML(val) {
        _innerHTML = String(val || '');
        if (_innerHTML === '') {
          children.length = 0;
        }
      },
      get textContent() {
        return _textContent;
      },
      set textContent(val) {
        _textContent = String(val || '');
      },
      get firstChild() {
        return children[0] || null;
      },
      classList: {
        add(...names) {
          names.forEach((n) => classSet.add(n));
        },
        remove(...names) {
          names.forEach((n) => classSet.delete(n));
        },
        contains(name) {
          return classSet.has(name);
        },
        toggle(name) {
          if (classSet.has(name)) {
            classSet.delete(name);
            return false;
          }
          classSet.add(name);
          return true;
        },
      },
      setAttribute(name, value) {
        if (name === 'aria-controls' && _id === 'fa-header-more-btn') {
          el._controlsExistedWhenAriaControlsSet = Boolean(byId.get(String(value)));
        }
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      appendChild(child) {
        child.parentNode = el;
        children.push(child);
        if (child.id) byId.set(child.id, child);
        return child;
      },
      insertBefore(child, ref) {
        child.parentNode = el;
        const idx = children.indexOf(ref);
        if (idx === -1) children.push(child);
        else children.splice(idx, 0, child);
        if (child.id) byId.set(child.id, child);
        return child;
      },
      contains(target) {
        if (!target) return false;
        if (target === el) return true;
        return children.some((c) => c.contains(target));
      },
      addEventListener(type, fn) {
        if (!listeners[type]) listeners[type] = [];
        listeners[type].push(fn);
      },
      dispatch(type, event = {}) {
        const ev = {
          target: el,
          defaultPrevented: false,
          preventDefault() {
            this.defaultPrevented = true;
          },
          ...event,
        };
        (listeners[type] || []).forEach((fn) => fn(ev));
        return ev;
      },
      click() {
        el.clickedCount = (el.clickedCount || 0) + 1;
        el.dispatch('click');
      },
      focus() {
        activeElement = el;
      },
      querySelector(sel) {
        return el.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const results = [];
        const walk = (node) => {
          for (const child of node.children) {
            const matches =
              (sel === '[role="menuitem"]' && child.getAttribute('role') === 'menuitem') ||
              (sel === '.fa-note-toggle' && child.classList.contains('fa-note-toggle')) ||
              (sel === '.fa-game-header-controls' &&
                child.classList.contains('fa-game-header-controls')) ||
              (sel === '.fa-header-report-btn' &&
                child.classList.contains('fa-header-report-btn')) ||
              (sel === 'a' && child.tagName === 'A') ||
              (sel === 'svg' && child.tagName === 'SVG');
            if (matches) results.push(child);
            walk(child);
          }
        };
        walk(el);
        return results;
      },
    };

    if (_id) byId.set(_id, el);
    return el;
  }

  const header = createEl('header');
  header.className = 'fa-game-header';
  const controls = createEl('div');
  controls.className = 'fa-game-header-controls';
  header.appendChild(controls);

  const statsBtn = createEl('button', 'stats-btn');
  const settingsBtn = createEl('button', 'fa-settings-btn');
  const ocBtn = createEl('button', 'fa-open-challenge-btn');
  const reportBtn = createEl('button');
  reportBtn.className = 'fa-header-report-btn';
  controls.appendChild(statsBtn);
  controls.appendChild(settingsBtn);
  controls.appendChild(ocBtn);
  controls.appendChild(reportBtn);

  const noteBar = createEl('div', 'game-note-bar');
  const noteText = createEl('div', 'game-note-text');
  noteBar.appendChild(noteText);

  const body = createEl('body');
  const outsideControl = createEl('button', 'nav-back-btn');

  const doc = {
    body,
    documentElement: { lang },
    get activeElement() {
      return activeElement;
    },
    getElementById(id) {
      return byId.get(id) || null;
    },
    createElement(tag) {
      return createEl(tag);
    },
    querySelector(sel) {
      if (sel === 'header.fa-game-header') return header;
      return null;
    },
    addEventListener(type, fn) {
      if (!docListeners[type]) docListeners[type] = [];
      docListeners[type].push(fn);
    },
    dispatch(type, event = {}) {
      (docListeners[type] || []).forEach((fn) => fn(event));
    },
  };

  return {
    doc,
    header,
    controls,
    statsBtn,
    settingsBtn,
    ocBtn,
    reportBtn,
    noteBar,
    outsideControl,
    byId,
  };
}

async function runRuntimeTests() {
  const modUrl = pathToFileURL(path.join(CHUNKS_DIR, HEADER_OVERFLOW_CHUNK));
  const { mountHeaderOverflowMenu, toggleHeaderOverflowMenu } = await import(modUrl.href);

  const i18nEn = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'data', 'i18n', 'en.json'), 'utf8')
  ).runtime;
  const i18nEs = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'data', 'i18n', 'es.json'), 'utf8')
  ).runtime;
  const i18nPt = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'data', 'i18n', 'pt.json'), 'utf8')
  ).runtime;
  assert.strictEqual(i18nEn.ho_match_actions, 'Match actions');
  assert.strictEqual(i18nEn.ho_match_short, 'Match');
  assert.strictEqual(i18nEs.ho_match_actions, 'Acciones del partido');
  assert.strictEqual(i18nEs.ho_match_short, 'Partido');
  assert.strictEqual(i18nPt.ho_match_actions, 'Ações da partida');
  assert.strictEqual(i18nPt.ho_match_short, 'Partida');

  // ── Test 2: Pre-mounted hidden menu before aria-controls is set ─────────
  const h1 = createDomHarness({ lang: 'en' });
  global.document = h1.doc;
  global.FootyI18n = { t: (k) => i18nEn[k] || k };
  global.window = {
    location: { pathname: '/games/club_connect.html' },
    FootyI18n: global.FootyI18n,
  };

  mountHeaderOverflowMenu();

  const moreBtn = h1.doc.getElementById('fa-header-more-btn');
  const menu = h1.doc.getElementById('fa-header-overflow-menu');

  assert(moreBtn, 'mountHeaderOverflowMenu must mount #fa-header-more-btn');
  assert(menu, 'mountHeaderOverflowMenu must pre-mount #fa-header-overflow-menu before click');
  assert.strictEqual(
    moreBtn.getAttribute('aria-controls'),
    'fa-header-overflow-menu',
    '#fa-header-more-btn must point aria-controls to fa-header-overflow-menu'
  );
  assert.strictEqual(
    moreBtn._controlsExistedWhenAriaControlsSet,
    true,
    '#fa-header-overflow-menu must exist in the DOM before aria-controls is set'
  );
  assert.strictEqual(moreBtn.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(moreBtn.getAttribute('aria-haspopup'), 'menu');
  assert.strictEqual(menu.getAttribute('role'), 'menu');
  assert.strictEqual(menu.classList.contains('hidden'), true, 'Pre-mounted menu must start hidden');
  assert.strictEqual(
    menu.children.length,
    0,
    'Pre-mounted menu must stay empty until lazily populated on open()'
  );
  assert(
    h1.controls.children.indexOf(moreBtn) < h1.controls.children.indexOf(menu),
    'Pre-mounted menu must follow #fa-header-more-btn in DOM order'
  );

  console.log(
    '✓ Test 2 passed: #fa-header-overflow-menu is pre-mounted hidden before aria-controls is set'
  );

  // ── Test 3: Open reuses pre-mounted node, populates lazily, and dismisses on focusout ──
  moreBtn.click();
  assert.strictEqual(
    h1.doc.getElementById('fa-header-overflow-menu'),
    menu,
    'toggleHeaderOverflowMenu must reuse the pre-mounted #fa-header-overflow-menu node'
  );
  assert.strictEqual(menu.classList.contains('hidden'), false, 'Menu should open on button click');
  assert.strictEqual(moreBtn.getAttribute('aria-expanded'), 'true');
  const items = menu.querySelectorAll('[role="menuitem"]');
  assert(items.length >= 4, 'Menu must lazily populate menu items on open');
  assert.strictEqual(h1.doc.activeElement, items[0], 'Opening menu must focus the first item');

  // ArrowDown / ArrowUp / End / Home navigation still works
  menu.dispatch('keydown', { key: 'ArrowDown' });
  assert.strictEqual(h1.doc.activeElement, items[1], 'ArrowDown should move to next item');
  menu.dispatch('keydown', { key: 'End' });
  assert.strictEqual(h1.doc.activeElement, items[items.length - 1], 'End should move to last item');
  menu.dispatch('keydown', { key: 'Home' });
  assert.strictEqual(h1.doc.activeElement, items[0], 'Home should move to first item');
  menu.dispatch('keydown', { key: 'ArrowUp' });
  assert.strictEqual(
    h1.doc.activeElement,
    items[items.length - 1],
    'ArrowUp from first item should wrap to last item'
  );

  // focusout moving between items inside the menu must NOT close it
  menu.dispatch('focusout', { relatedTarget: items[0] });
  assert.strictEqual(
    menu.classList.contains('hidden'),
    false,
    'focusout to another menuitem inside the menu must keep the menu open'
  );

  // focusout moving to #fa-header-more-btn must NOT close it (so click toggles cleanly)
  menu.dispatch('focusout', { relatedTarget: moreBtn });
  assert.strictEqual(
    menu.classList.contains('hidden'),
    false,
    'focusout to #fa-header-more-btn must keep the menu open for toggle click'
  );

  // focusout moving to an outside page control closes without stealing focus back
  h1.outsideControl.focus();
  menu.dispatch('focusout', { relatedTarget: h1.outsideControl });
  assert.strictEqual(
    menu.classList.contains('hidden'),
    true,
    'focusout to an outside control must close the menu'
  );
  assert.strictEqual(moreBtn.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(
    h1.doc.activeElement,
    h1.outsideControl,
    'focusout dismissal must call close(false) and not pull focus away from the next element'
  );

  // focusout with null relatedTarget (clicking non-focusable area) also closes
  moreBtn.click();
  assert.strictEqual(menu.classList.contains('hidden'), false);
  menu.dispatch('focusout', { relatedTarget: null });
  assert.strictEqual(
    menu.classList.contains('hidden'),
    true,
    'focusout with null relatedTarget must close the menu'
  );
  assert.strictEqual(moreBtn.getAttribute('aria-expanded'), 'false');

  // Escape still closes and restores focus to #fa-header-more-btn
  moreBtn.click();
  assert.strictEqual(menu.classList.contains('hidden'), false);
  const escEv = menu.dispatch('keydown', { key: 'Escape' });
  assert.strictEqual(escEv.defaultPrevented, true, 'Escape must call preventDefault()');
  assert.strictEqual(menu.classList.contains('hidden'), true, 'Escape must close the menu');
  assert.strictEqual(moreBtn.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(
    h1.doc.activeElement,
    moreBtn,
    'Escape dismissal must restore focus to #fa-header-more-btn'
  );

  // Outside document click still closes
  moreBtn.click();
  assert.strictEqual(menu.classList.contains('hidden'), false);
  h1.doc.dispatch('click', { target: h1.outsideControl });
  assert.strictEqual(menu.classList.contains('hidden'), true, 'Outside click must close the menu');

  console.log(
    '✓ Test 3 passed: focusout dismissal, Escape focus restoration, arrow navigation, and outside click verified'
  );

  // ── Test 4: Direct toggleHeaderOverflowMenu fallback creation path ──────
  const h2 = createDomHarness({ lang: 'en' });
  global.document = h2.doc;
  const directBtn = h2.doc.createElement('button');
  directBtn.id = 'fa-header-more-btn';
  h2.controls.appendChild(directBtn);

  assert.strictEqual(h2.doc.getElementById('fa-header-overflow-menu'), null);
  toggleHeaderOverflowMenu(directBtn, h2.header, h2.controls);
  const fallbackMenu = h2.doc.getElementById('fa-header-overflow-menu');
  assert(
    fallbackMenu,
    'Direct toggleHeaderOverflowMenu call must still create #fa-header-overflow-menu as fallback'
  );
  assert.strictEqual(fallbackMenu.classList.contains('hidden'), false);
  assert.strictEqual(directBtn.getAttribute('aria-expanded'), 'true');

  console.log('✓ Test 4 passed: direct toggleHeaderOverflowMenu fallback creation path preserved');

  // ── Test 5: Compact #fa-lives-bar mobile actions menu accessibility ─────
  const h3 = createDomHarness({ lang: 'en' });
  const livesBar = h3.doc.createElement('div');
  livesBar.id = 'fa-lives-bar';
  const pnpBtn = h3.doc.createElement('button');
  pnpBtn.id = 'pnp-trigger-btn';
  pnpBtn.textContent = 'Pass & Play';
  let pnpClicks = 0;
  pnpBtn.addEventListener('click', () => {
    pnpClicks += 1;
  });
  const ocBtn = h3.doc.createElement('button');
  ocBtn.id = 'fa-oc-lobby-btn';
  ocBtn.textContent = 'Open Challenge';
  const giveUpBtn = h3.doc.createElement('button');
  giveUpBtn.id = 'give-up-btn';
  giveUpBtn.textContent = 'Give Up';
  livesBar.appendChild(pnpBtn);
  livesBar.appendChild(ocBtn);
  livesBar.appendChild(giveUpBtn);

  global.document = h3.doc;
  mountHeaderOverflowMenu();

  const actionsBtn = h3.doc.getElementById('fa-lives-actions-btn');
  const actionsMenu = h3.doc.getElementById('fa-lives-actions-menu');
  const headerMoreBtn3 = h3.doc.getElementById('fa-header-more-btn');
  const headerOverflowMenu3 = h3.doc.getElementById('fa-header-overflow-menu');
  assert(
    actionsBtn,
    'mountHeaderOverflowMenu must mount #fa-lives-actions-btn inside #fa-lives-bar'
  );
  assert(actionsMenu, 'mountHeaderOverflowMenu must pre-mount #fa-lives-actions-menu');
  assert.notStrictEqual(
    actionsBtn.getAttribute('aria-label'),
    headerMoreBtn3.getAttribute('aria-label'),
    '#fa-lives-actions-btn must have a distinct aria-label from #fa-header-more-btn'
  );
  assert.strictEqual(
    actionsBtn.getAttribute('aria-label'),
    'Match actions',
    '#fa-lives-actions-btn must use Match actions aria-label in EN'
  );
  assert(
    actionsBtn.innerHTML.includes('fa-lives-actions-label') &&
      actionsBtn.innerHTML.includes('Match'),
    '#fa-lives-actions-btn must include compact Match pill label'
  );
  assert.notStrictEqual(
    (actionsBtn.innerHTML.match(/d="([^"]+)"/) || [])[1],
    (headerMoreBtn3.innerHTML.match(/d="([^"]+)"/) || [])[1],
    '#fa-lives-actions-btn must use a distinct SVG icon path from #fa-header-more-btn'
  );

  // Header overflow menu must omit Open Challenge when #fa-lives-bar is present
  headerMoreBtn3.click();
  const headerMenu3SourceIds = headerOverflowMenu3
    .querySelectorAll('[role="menuitem"]')
    .map((el) => el.getAttribute('data-source-id'));
  assert.strictEqual(
    headerMenu3SourceIds.includes('fa-open-challenge-btn'),
    false,
    '#fa-header-overflow-menu must omit Open Challenge when #fa-lives-bar is present'
  );
  headerOverflowMenu3.dispatch('keydown', { key: 'Escape' });

  // Without #fa-lives-bar (e.g. teammates / more_or_less), Open Challenge stays in header overflow menu
  assert(
    items.some((el) => el.getAttribute('data-source-id') === 'fa-open-challenge-btn'),
    '#fa-header-overflow-menu must retain Open Challenge when #fa-lives-bar is absent'
  );
  assert.strictEqual(
    actionsMenu.parentNode,
    livesBar,
    '#fa-lives-actions-menu must mount inside #fa-lives-bar rather than document.body'
  );
  assert.strictEqual(
    livesBar.children.indexOf(actionsMenu),
    livesBar.children.indexOf(actionsBtn) + 1,
    '#fa-lives-actions-menu must appear immediately after #fa-lives-actions-btn in DOM order'
  );
  assert.strictEqual(
    h3.doc.body.contains(actionsMenu),
    false,
    '#fa-lives-actions-menu must not be appended to document.body'
  );
  assert.strictEqual(actionsBtn.getAttribute('aria-haspopup'), 'menu');
  assert.strictEqual(actionsBtn.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(actionsBtn.getAttribute('aria-controls'), 'fa-lives-actions-menu');

  actionsBtn.click();
  assert.strictEqual(actionsBtn.getAttribute('aria-expanded'), 'true');
  assert.strictEqual(actionsMenu.classList.contains('hidden'), false);
  const actionItems = actionsMenu.querySelectorAll('[role="menuitem"]');
  assert.strictEqual(
    actionItems.length,
    3,
    'Lives actions menu must expose Pass & Play, Open Challenge, and Give Up'
  );
  const giveUpMenuItem = actionItems.find(
    (el) => el.getAttribute('data-source-id') === 'give-up-btn'
  );
  assert(
    giveUpMenuItem && giveUpMenuItem.innerHTML.includes('>flag<'),
    'Give Up menuitem in #fa-lives-actions-menu must render flag icon fallback even if #give-up-btn has no icon'
  );
  assert.strictEqual(
    h3.doc.activeElement,
    actionItems[0],
    'Opening lives actions menu must focus first menuitem'
  );

  // Shift+Tab on first item closes menu and restores focus to #fa-lives-actions-btn
  const shiftTabEv = actionsMenu.dispatch('keydown', { key: 'Tab', shiftKey: true });
  assert.strictEqual(
    shiftTabEv.defaultPrevented,
    true,
    'Shift+Tab on first menuitem must preventDefault to restore focus cleanly'
  );
  assert.strictEqual(
    actionsMenu.classList.contains('hidden'),
    true,
    'Shift+Tab on first menuitem must close lives actions menu'
  );
  assert.strictEqual(actionsBtn.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(
    h3.doc.activeElement,
    actionsBtn,
    'Shift+Tab on first menuitem must restore focus to #fa-lives-actions-btn'
  );

  // Reopen, test ArrowDown + Escape
  actionsBtn.click();
  const actionItems2 = actionsMenu.querySelectorAll('[role="menuitem"]');
  actionsMenu.dispatch('keydown', { key: 'ArrowDown' });
  assert.strictEqual(h3.doc.activeElement, actionItems2[1], 'ArrowDown must advance focus');
  actionsMenu.dispatch('keydown', { key: 'Escape' });
  assert.strictEqual(
    actionsMenu.classList.contains('hidden'),
    true,
    'Escape must close lives actions menu'
  );
  assert.strictEqual(actionsBtn.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(
    h3.doc.activeElement,
    actionsBtn,
    'Escape must restore focus to #fa-lives-actions-btn'
  );

  // Forward Tab past last menuitem lets browser move focus naturally and focusout closes menu
  actionsBtn.click();
  const actionItems3 = actionsMenu.querySelectorAll('[role="menuitem"]');
  actionItems3[actionItems3.length - 1].focus();
  const forwardTabEv = actionsMenu.dispatch('keydown', { key: 'Tab', shiftKey: false });
  assert.strictEqual(
    forwardTabEv.defaultPrevented,
    false,
    'Forward Tab on last menuitem must not call preventDefault so sequential focus advances'
  );
  h3.outsideControl.focus();
  actionsMenu.dispatch('focusout', { relatedTarget: h3.outsideControl });
  assert.strictEqual(
    actionsMenu.classList.contains('hidden'),
    true,
    'Moving focus out of lives actions menu via Tab must close it'
  );
  assert.strictEqual(actionsBtn.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(
    h3.doc.activeElement,
    h3.outsideControl,
    'Closing on forward Tab must not steal focus back to #fa-lives-actions-btn'
  );

  actionsBtn.click();
  actionsMenu.querySelectorAll('[role="menuitem"]')[0].click();
  assert.strictEqual(pnpClicks, 1, 'Clicking Pass & Play menu item must trigger #pnp-trigger-btn');

  console.log('✓ Test 5 passed: #fa-lives-actions-btn and #fa-lives-actions-menu a11y verified');
}

runRuntimeTests()
  .then(() => {
    console.log('All header overflow & note toggle accessibility checks passed!');
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
