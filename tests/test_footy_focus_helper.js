/**
 * tests/test_footy_focus_helper.js
 * Unit tests for FootyUI.moveFocusSafely and FootyUI.preserveFocusOnRemoval
 * (WCAG 2.2 SC 2.4.3 Focus Order).
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('=== Testing FootyUI Focus Handoff Helpers (WCAG 2.2 SC 2.4.3) ===');

function createHarness() {
  const byId = new Map();
  let activeElement = null;
  const focusCalls = [];

  function makeEl(tag, id = '', opts = {}) {
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const attrs = new Map();
    const children = [];
    let html = '';

    const el = {
      tagName: tag.toUpperCase(),
      id: id || '',
      children,
      parentNode: null,
      style: {},
      disabled: Boolean(opts.disabled),
      isConnected: true,
      _throwOnPreventScroll: Boolean(opts.throwOnPreventScroll),
      classList: {
        add: (...cls) => cls.forEach((c) => classes.add(c)),
        remove: (...cls) => cls.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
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
      get innerHTML() {
        return html;
      },
      set innerHTML(v) {
        html = String(v);
        children.forEach((c) => {
          c.isConnected = false;
          c.parentNode = null;
        });
        children.length = 0;
      },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => {
        attrs.set(k, String(v));
        if (k === 'id') {
          el.id = String(v);
          byId.set(el.id, el);
        }
      },
      removeAttribute: (k) => attrs.delete(k),
      hasAttribute: (k) => attrs.has(k),
      appendChild(child) {
        child.parentNode = el;
        child.isConnected = true;
        children.push(child);
        if (child.id) byId.set(child.id, child);
        return child;
      },
      remove() {
        el.isConnected = false;
        if (el.parentNode) {
          const idx = el.parentNode.children.indexOf(el);
          if (idx >= 0) el.parentNode.children.splice(idx, 1);
          el.parentNode = null;
        }
        if (activeElement === el) activeElement = body;
      },
      contains(target) {
        if (target === el) return true;
        return children.some((c) => c.contains && c.contains(target));
      },
      focus(focusOpts) {
        if (focusOpts && el._throwOnPreventScroll) {
          throw new Error('preventScroll not supported');
        }
        focusCalls.push({ el, focusOpts });
        activeElement = el;
      },
      querySelector(sel) {
        const list = el.querySelectorAll(sel);
        return list[0] || null;
      },
      querySelectorAll(sel) {
        const results = [];
        const parts = sel.split(',').map((s) => s.trim());
        function matches(node) {
          return parts.some((p) => {
            if (p.startsWith('#')) return node.id === p.slice(1);
            if (p.startsWith('.')) return node.classList.contains(p.slice(1));
            if (p.startsWith('button[id^="')) {
              const prefix = p.match(/^button\[id\^="([^"]+)"\]$/);
              return prefix && node.tagName === 'BUTTON' && node.id.startsWith(prefix[1]);
            }
            if (p.startsWith('button')) return node.tagName === 'BUTTON' && !node.disabled;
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
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    if (el.id) byId.set(el.id, el);
    return el;
  }

  const body = makeEl('body', 'body');
  activeElement = body;

  const doc = {
    readyState: 'loading',
    documentElement: { lang: 'en', style: { setProperty: () => {}, getPropertyValue: () => '' } },
    head: makeEl('head'),
    body,
    get activeElement() {
      return activeElement;
    },
    set activeElement(v) {
      activeElement = v;
    },
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => makeEl(tag),
    querySelector: (sel) => {
      if (sel.startsWith('#')) return byId.get(sel.slice(1)) || null;
      return body.querySelector(sel);
    },
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const win = {
    document: doc,
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false }),
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    location: {
      hostname: 'localhost',
      search: '',
      pathname: '/games/linem_up.html',
      href: 'http://localhost:8000/games/linem_up.html',
    },
  };

  global.window = win;
  global.document = doc;
  global.location = win.location;
  global.localStorage = win.localStorage;
  global.sessionStorage = win.sessionStorage;
  global.navigator = { userAgent: 'node-test' };
  global.HTMLElement = function () {};

  const footyUiSrc = fs.readFileSync(path.join(__dirname, '../games/footy-ui.js'), 'utf8');
  // Execute in global context
  new Function(footyUiSrc)();

  return { FootyUI: win.FootyUI, doc, body, makeEl, focusCalls };
}

// ── Test 1: Public API & moveFocusSafely ─────────────────────────────────
{
  const { FootyUI, doc, body, makeEl, focusCalls } = createHarness();
  assert.strictEqual(
    typeof FootyUI.moveFocusSafely,
    'function',
    'FootyUI.moveFocusSafely must be exposed'
  );
  assert.strictEqual(
    typeof FootyUI.preserveFocusOnRemoval,
    'function',
    'FootyUI.preserveFocusOnRemoval must be exposed'
  );
  assert.strictEqual(
    typeof FootyUI.FootyDialog.getFocusableElements,
    'function',
    'FootyDialog.getFocusableElements must remain exposed'
  );

  const guessInput = body.appendChild(makeEl('input', 'guess-input'));
  const hiddenBtn = body.appendChild(makeEl('button', 'hidden-btn', { className: 'hidden' }));
  const disabledBtn = body.appendChild(makeEl('button', 'disabled-btn', { disabled: true }));
  const panel = body.appendChild(makeEl('div', 'hint-panel'));
  panel.setAttribute('tabindex', '-1');

  // Programmatically focusable element (tabindex="-1") succeeds with preventScroll: true
  const focusedPanel = FootyUI.moveFocusSafely('#hint-panel');
  assert.strictEqual(focusedPanel, panel);
  assert.strictEqual(doc.activeElement, panel);
  assert.deepStrictEqual(focusCalls[focusCalls.length - 1].focusOpts, { preventScroll: true });

  // Skips hidden and disabled targets and falls back to #guess-input by default
  const focusedFallback = FootyUI.moveFocusSafely([hiddenBtn, disabledBtn]);
  assert.strictEqual(focusedFallback, guessInput);
  assert.strictEqual(doc.activeElement, guessInput);

  // Falls back to el.focus() when focus({ preventScroll: true }) throws
  const legacyBtn = body.appendChild(
    makeEl('button', 'legacy-btn', { throwOnPreventScroll: true })
  );
  const focusedLegacy = FootyUI.moveFocusSafely(legacyBtn, []);
  assert.strictEqual(focusedLegacy, legacyBtn);
  assert.strictEqual(doc.activeElement, legacyBtn);
  assert.strictEqual(focusCalls[focusCalls.length - 1].focusOpts, undefined);

  console.log(
    '✓ Test 1 passed: moveFocusSafely handles selectors, tabindex="-1", hidden/disabled skipping, fallback, and preventScroll fallback'
  );
}

// ── Test 2: preserveFocusOnRemoval no-op when trigger does not hold focus ─
{
  const { FootyUI, doc, body, makeEl } = createHarness();
  const guessInput = body.appendChild(makeEl('input', 'guess-input'));
  const container = body.appendChild(makeEl('div', 'container'));
  const btn1 = container.appendChild(makeEl('button', 'btn-1'));
  const btn2 = container.appendChild(makeEl('button', 'btn-2'));

  // Pointer user or silent restore: activeElement is body (or outside container)
  doc.activeElement = body;
  let mutated = false;
  FootyUI.preserveFocusOnRemoval(
    btn1,
    () => {
      mutated = true;
      btn1.classList.add('hidden');
    },
    { container }
  );

  assert.strictEqual(mutated, true);
  assert.strictEqual(
    doc.activeElement,
    body,
    'Must not move focus when trigger did not hold focus'
  );
  assert.notStrictEqual(doc.activeElement, btn2);
  assert.notStrictEqual(doc.activeElement, guessInput);

  console.log(
    '✓ Test 2 passed: preserveFocusOnRemoval does not steal focus when trigger did not hold focus'
  );
}

// ── Test 3: preferredTarget priority & sibling handoff on hide/disable ────
{
  const { FootyUI, doc, body, makeEl } = createHarness();
  const guessInput = body.appendChild(makeEl('input', 'guess-input'));
  const tbody = body.appendChild(makeEl('tbody', 'table-body'));
  const hint0 = tbody.appendChild(makeEl('button', 'hint-btn-0'));
  const reveal0 = tbody.appendChild(makeEl('button', 'reveal-btn-0'));
  const hint1 = tbody.appendChild(makeEl('button', 'hint-btn-1'));
  const reveal1 = tbody.appendChild(makeEl('button', 'reveal-btn-1'));

  // Disabling hint-btn-0 moves focus to preferredTarget #reveal-btn-0
  hint0.focus();
  FootyUI.preserveFocusOnRemoval(
    hint0,
    () => {
      hint0.disabled = true;
    },
    { container: '#table-body', preferredTarget: '#reveal-btn-0' }
  );
  assert.strictEqual(doc.activeElement, reveal0);

  // Hiding both buttons in row 0 moves focus to next unsolved row's #hint-btn-1
  FootyUI.preserveFocusOnRemoval(
    reveal0,
    () => {
      hint0.style.display = 'none';
      reveal0.style.display = 'none';
    },
    { container: '#table-body' }
  );
  assert.strictEqual(doc.activeElement, hint1);

  // Hiding last row's buttons falls back to #guess-input
  reveal1.focus();
  FootyUI.preserveFocusOnRemoval(
    reveal1,
    () => {
      hint1.style.display = 'none';
      reveal1.style.display = 'none';
    },
    { container: '#table-body' }
  );
  assert.strictEqual(doc.activeElement, guessInput);

  console.log(
    '✓ Test 3 passed: preferredTarget, next-row handoff, and #guess-input fallback verified'
  );
}

// ── Test 4: innerHTML replacement (index-based handoff + last-item prev) ──
{
  const { FootyUI, doc, body, makeEl } = createHarness();
  const guessInput = body.appendChild(makeEl('input', 'guess-input'));
  const boards = body.appendChild(makeEl('section', 'lineup-boards-container'));

  function renderSlots(ids) {
    boards.innerHTML = '';
    ids.forEach((id) => {
      boards.appendChild(makeEl('button', id, { className: 'slot-hint-btn' }));
    });
  }

  // Activate middle slot (index 1 of 3) -> focuses new index 1 (slot-2)
  renderSlots(['slot-0', 'slot-1', 'slot-2']);
  doc.getElementById('slot-1').focus();
  FootyUI.preserveFocusOnRemoval(
    doc.activeElement,
    () => {
      renderSlots(['slot-0', 'slot-2']);
    },
    { container: '#lineup-boards-container', itemSelector: '.slot-hint-btn' }
  );
  assert.strictEqual(
    doc.activeElement.id,
    'slot-2',
    'Mid-list innerHTML rebuild should focus next slot in DOM order'
  );

  // Activate last slot (index 1 of 2) -> focuses previous remaining slot (slot-0)
  FootyUI.preserveFocusOnRemoval(
    doc.activeElement,
    () => {
      renderSlots(['slot-0']);
    },
    { container: '#lineup-boards-container', itemSelector: '.slot-hint-btn' }
  );
  assert.strictEqual(
    doc.activeElement.id,
    'slot-0',
    'Last-item innerHTML rebuild should focus previous remaining slot'
  );

  // Activate final remaining slot -> falls back to #guess-input
  FootyUI.preserveFocusOnRemoval(
    doc.activeElement,
    () => {
      renderSlots([]);
    },
    { container: '#lineup-boards-container', itemSelector: '.slot-hint-btn' }
  );
  assert.strictEqual(
    doc.activeElement,
    guessInput,
    'Empty container should fall back to #guess-input'
  );

  console.log(
    '✓ Test 4 passed: innerHTML replacement preserves focus by index, handles last item, and falls back to #guess-input'
  );
}

// ── Test 5: Disabled targets & aria-hidden="true" ancestors ───────────────
{
  const { FootyUI, doc, body, makeEl } = createHarness();
  const guessInput = body.appendChild(makeEl('input', 'guess-input'));
  const hiddenWrap = body.appendChild(makeEl('div', 'aria-hidden-wrap'));
  hiddenWrap.setAttribute('aria-hidden', 'true');
  const inertBtn = hiddenWrap.appendChild(makeEl('button', 'aria-hidden-btn'));
  const disabledBtn = body.appendChild(makeEl('button', 'disabled-target', { disabled: true }));
  const hiddenPropWrap = body.appendChild(makeEl('div', 'hidden-prop-wrap'));
  hiddenPropWrap.hidden = true;
  const hiddenPropBtn = hiddenPropWrap.appendChild(makeEl('button', 'hidden-prop-btn'));
  const visibleBtn = body.appendChild(makeEl('button', 'visible-target'));

  assert.strictEqual(
    FootyUI.FootyDialog.isElementVisible(inertBtn, body),
    false,
    'isElementVisible must reject elements inside an aria-hidden="true" ancestor'
  );
  assert.strictEqual(
    FootyUI.FootyDialog.isElementVisible(disabledBtn, body),
    false,
    'isElementVisible must reject disabled elements'
  );
  assert.strictEqual(
    FootyUI.FootyDialog.isElementVisible(hiddenPropBtn, body),
    false,
    'isElementVisible must reject elements inside a hidden=true ancestor'
  );
  assert.strictEqual(
    FootyUI.FootyDialog.isElementVisible(visibleBtn, body),
    true,
    'isElementVisible must accept visible enabled elements'
  );

  // moveFocusSafely skips aria-hidden ancestor, disabled target, and hidden=true ancestor
  const focused = FootyUI.moveFocusSafely([inertBtn, disabledBtn, hiddenPropBtn, visibleBtn], []);
  assert.strictEqual(focused, visibleBtn);
  assert.strictEqual(doc.activeElement, visibleBtn);

  // getFocusableElements excludes aria-hidden="true" descendants and disabled controls
  const focusables = FootyUI.FootyDialog.getFocusableElements(body);
  assert.ok(focusables.includes(visibleBtn));
  assert.ok(focusables.includes(guessInput));
  assert.ok(!focusables.includes(inertBtn));
  assert.ok(!focusables.includes(disabledBtn));
  assert.ok(!focusables.includes(hiddenPropBtn));

  console.log(
    '✓ Test 5 passed: disabled targets, aria-hidden="true" ancestors, and hidden=true ancestors are skipped'
  );
}

// ── Test 6: trySib focusability guards in preserveFocusOnRemoval ────────
{
  const { FootyUI, doc, body, makeEl } = createHarness();
  const guessInput = body.appendChild(makeEl('input', 'guess-input'));
  const list = body.appendChild(makeEl('div', 'action-list'));
  const btnA = list.appendChild(makeEl('button', 'btn-a'));
  const wrapB = list.appendChild(makeEl('div', 'wrap-b'));
  const btnB = wrapB.appendChild(makeEl('button', 'btn-b'));
  const btnC = list.appendChild(makeEl('button', 'btn-c'));

  // When nextSib (btnB) becomes aria-hidden="true" during mutation, trySib skips it and focuses btnC
  btnA.focus();
  FootyUI.preserveFocusOnRemoval(
    btnA,
    () => {
      btnA.classList.add('hidden');
      wrapB.setAttribute('aria-hidden', 'true');
    },
    { container: list }
  );
  assert.strictEqual(
    doc.activeElement,
    btnC,
    'trySib must skip nextSib whose ancestor became aria-hidden="true" and focus next valid control'
  );

  // When last item (btnC) is disabled and prevSib (btnB) is disabled too, fall back to #guess-input
  wrapB.removeAttribute('aria-hidden');
  btnC.focus();
  FootyUI.preserveFocusOnRemoval(
    btnC,
    () => {
      btnC.disabled = true;
      btnB.disabled = true;
    },
    { container: list }
  );
  assert.strictEqual(
    doc.activeElement,
    guessInput,
    'trySib must skip disabled prevSib and fall back to #guess-input'
  );

  console.log(
    '✓ Test 6 passed: trySib focusability guards skip newly disabled or aria-hidden siblings'
  );
}

// ── Test 7: Unified ESM exports & queryContainerFocusables delegation ───
(async () => {
  const { body, makeEl } = createHarness();
  const { pathToFileURL } = require('url');
  const domVis = await import(
    pathToFileURL(path.join(__dirname, '../src/footy-ui/js/dom-visibility.js')).href
  );
  const focusHandoff = await import(
    pathToFileURL(path.join(__dirname, '../src/footy-ui/js/focus-handoff.js')).href
  );
  const dialogMod = await import(
    pathToFileURL(path.join(__dirname, '../src/footy-ui/js/dialog.js')).href
  );

  assert.strictEqual(
    focusHandoff.isElementVisible,
    domVis.isElementVisible,
    'focus-handoff.js must re-export isElementVisible from dom-visibility.js'
  );
  assert.strictEqual(
    dialogMod.isElementVisible,
    domVis.isElementVisible,
    'dialog.js must re-export isElementVisible from focus-handoff.js'
  );
  assert.strictEqual(
    dialogMod.getFocusableElements,
    focusHandoff.getFocusableElements,
    'dialog.js must re-export getFocusableElements from focus-handoff.js'
  );
  assert.strictEqual(
    dialogMod.moveFocusSafely,
    focusHandoff.moveFocusSafely,
    'dialog.js must re-export moveFocusSafely from focus-handoff.js'
  );
  assert.strictEqual(
    dialogMod.preserveFocusOnRemoval,
    focusHandoff.preserveFocusOnRemoval,
    'dialog.js must re-export preserveFocusOnRemoval from focus-handoff.js'
  );

  const container = body.appendChild(makeEl('div', 'esm-container'));
  const enabledBtn = container.appendChild(makeEl('button', 'esm-enabled'));
  const disabledBtn = container.appendChild(makeEl('button', 'esm-disabled', { disabled: true }));
  const hiddenAncestor = container.appendChild(makeEl('div', 'esm-aria-hidden'));
  hiddenAncestor.setAttribute('aria-hidden', 'true');
  const hiddenBtn = hiddenAncestor.appendChild(makeEl('button', 'esm-hidden-child'));

  assert.strictEqual(focusHandoff.isElementFocusableTarget(disabledBtn), false);
  assert.strictEqual(focusHandoff.isElementFocusableTarget(hiddenBtn), false);
  assert.strictEqual(focusHandoff.isElementFocusableTarget(enabledBtn), true);
  assert.deepStrictEqual(
    focusHandoff.queryContainerFocusables(container),
    focusHandoff.getFocusableElements(container),
    'queryContainerFocusables without itemSelector must delegate to getFocusableElements'
  );
  assert.deepStrictEqual(focusHandoff.queryContainerFocusables(container), [enabledBtn]);

  console.log(
    '✓ Test 7 passed: unified ESM module exports and queryContainerFocusables delegation verified'
  );
  console.log('ALL FOOTY FOCUS HELPER UNIT TESTS PASSED!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
