const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log(
  '=== Testing FootyDropdown Used-Item Badges, Typo Matching, Viewport Positioning & Touch Blur ==='
);

const mockById = new Map();
const docListeners = {};
const vvListeners = {};
const winListeners = {};

let mockCoarsePointer = false;
let mockReducedMotion = false;
const scrollByCalls = [];
let mockVisualViewport = {
  offsetTop: 0,
  height: 844,
  addEventListener: (evt, handler) => {
    if (!vvListeners[evt]) vvListeners[evt] = [];
    vvListeners[evt].push(handler);
  },
  removeEventListener: (evt, handler) => {
    if (!vvListeners[evt]) return;
    vvListeners[evt] = vvListeners[evt].filter((h) => h !== handler);
  },
  _dispatch: (evt) => {
    (vvListeners[evt] || []).forEach((h) => h());
  },
};

function createMockElement(id, tagName = 'div') {
  const classes = new Set();
  const attrs = new Map();
  const children = [];
  const listeners = {};
  let text = '';
  let rect = { top: 200, bottom: 244, left: 16, right: 374, width: 358, height: 44 };

  const el = {
    id,
    tagName: tagName.toUpperCase(),
    children,
    parentNode: null,
    style: {},
    value: '',
    focused: false,
    blurred: false,
    focusCalls: 0,
    blurCalls: 0,
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) {
          classes.add(c);
        } else {
          classes.delete(c);
        }
      },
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
      if (children.length) return children.map((c) => c.textContent).join('');
      return text;
    },
    set textContent(val) {
      text = String(val);
      children.length = 0;
    },
    get innerHTML() {
      return '';
    },
    set innerHTML(val) {
      if (val === '') {
        children.length = 0;
        text = '';
      }
    },
    focus: () => {
      el.focused = true;
      el.blurred = false;
      el.focusCalls++;
    },
    blur: () => {
      el.focused = false;
      el.blurred = true;
      el.blurCalls++;
    },
    getBoundingClientRect: () => rect,
    _setRect: (r) => {
      rect = r;
    },
    scrollIntoView: () => {},
    appendChild: (child) => {
      if (child.isFragment) {
        child.children.forEach((ch) => {
          ch.parentNode = el;
          children.push(ch);
          if (ch.id) mockById.set(ch.id, ch);
        });
        child.children.length = 0;
      } else {
        child.parentNode = el;
        children.push(child);
        if (child.id) mockById.set(child.id, child);
      }
      return child;
    },
    insertBefore: (child) => {
      child.parentNode = el;
      children.unshift(child);
      if (child.id) mockById.set(child.id, child);
      return child;
    },
    contains: (target) => {
      if (target === el) return true;
      return children.some((c) => c.contains && c.contains(target));
    },
    getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
    setAttribute: (name, value) => attrs.set(name, String(value)),
    removeAttribute: (name) => attrs.delete(name),
    hasAttribute: (name) => attrs.has(name),
    querySelector: (sel) => {
      if (sel && sel.startsWith('#')) {
        return mockById.get(sel.slice(1)) || createMockElement(sel.slice(1));
      }
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: (evt, handler) => {
      if (!listeners[evt]) listeners[evt] = [];
      listeners[evt].push(handler);
    },
    removeEventListener: (evt, handler) => {
      if (!listeners[evt]) return;
      listeners[evt] = listeners[evt].filter((h) => h !== handler);
    },
    _hasListener: (evt) => Boolean(listeners[evt] && listeners[evt].length > 0),
    _dispatch: (evt, eventObj = {}) => {
      (listeners[evt] || []).forEach((h) => h(eventObj));
    },
  };
  if (id) mockById.set(id, el);
  return el;
}

const body = createMockElement('body', 'body');
global.window = {
  innerHeight: 844,
  get visualViewport() {
    return mockVisualViewport;
  },
  matchMedia: (query) => ({
    matches:
      query === '(pointer: coarse)'
        ? mockCoarsePointer
        : query === '(prefers-reduced-motion: reduce)'
          ? mockReducedMotion
          : !mockCoarsePointer,
    media: query,
  }),
  scrollBy: (opts) => {
    scrollByCalls.push(opts);
  },
  addEventListener: (evt, handler) => {
    if (!winListeners[evt]) winListeners[evt] = [];
    winListeners[evt].push(handler);
  },
  removeEventListener: (evt, handler) => {
    if (!winListeners[evt]) return;
    winListeners[evt] = winListeners[evt].filter((h) => h !== handler);
  },
  _dispatch: (evt) => {
    (winListeners[evt] || []).forEach((h) => h());
  },
  localStorage: {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  },
  location: {
    hostname: 'localhost',
    search: '',
    pathname: '/games/player_chain.html',
    href: 'http://localhost:8000/games/player_chain.html',
  },
};
global.location = global.window.location;

global.document = {
  readyState: 'complete',
  documentElement: { lang: 'en' },
  body,
  getElementById: (id) => mockById.get(id) || null,
  createElement: (tag) => createMockElement('', tag),
  createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
  createDocumentFragment: () => ({
    isFragment: true,
    children: [],
    appendChild(c) {
      this.children.push(c);
      return c;
    },
  }),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: (evt, handler) => {
    if (!docListeners[evt]) docListeners[evt] = [];
    docListeners[evt].push(handler);
  },
  removeEventListener: (evt, handler) => {
    if (!docListeners[evt]) return;
    docListeners[evt] = docListeners[evt].filter((h) => h !== handler);
  },
};

const rootDir = path.join(__dirname, '..');
eval(fs.readFileSync(path.join(rootDir, 'games', 'footy-i18n.js'), 'utf8'));
global.FootyI18n = global.window.FootyI18n;

eval(fs.readFileSync(path.join(rootDir, 'games', 'footy-ui.js'), 'utf8'));
const FootyUI = global.window.FootyUI;

async function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function runTests() {
  const players = [
    { Name: 'Lionel Messi', Nationality: 'Argentina', Position: 'Attack', MarketValue: 180000000 },
    { Name: 'Rayane Messi', Nationality: 'France', Position: 'Attack', MarketValue: 2000000 },
    {
      Name: "D'Avila Messi Kessie",
      Nationality: "Cote d'Ivoire",
      Position: 'Attack',
      MarketValue: 500000,
    },
    {
      Name: 'Cristiano Ronaldo',
      Nationality: 'Portugal',
      Position: 'Attack',
      MarketValue: 120000000,
    },
    {
      Name: 'Jude Bellingham',
      Nationality: 'England',
      Position: 'Midfield',
      MarketValue: 180000000,
    },
    { Name: 'Kylian Mbappé', Nationality: 'France', Position: 'Attack', MarketValue: 180000000 },
    { Name: 'Erling Haaland', Nationality: 'Norway', Position: 'Attack', MarketValue: 180000000 },
  ];

  // ── Test 1: Used-item badges, disabled clicks, EN & ES localization ──
  const input = createMockElement('guess-input', 'input');
  const list = createMockElement('autocomplete-list', 'div');
  list.classList.add('hidden');
  body.appendChild(input);
  body.appendChild(list);

  const usedSet = new Set(['Lionel Messi']);
  const selectedItems = [];

  const dropdown = new FootyUI.FootyDropdown({
    inputId: 'guess-input',
    listId: 'autocomplete-list',
    data: players,
    labelFn: (p) => p.Name,
    badgeFn: (p) => `${p.Nationality} · ${p.Position}`,
    isUsedFn: (p) => usedSet.has(p.Name),
    onSelect: (item) => selectedItems.push(item),
  });

  const listbox = list.children.find((c) => c.getAttribute('role') === 'listbox');
  assert(listbox, 'Listbox must exist inside #autocomplete-list');

  input.value = 'Messi';
  input._dispatch('input');
  await wait(120);

  assert.strictEqual(listbox.children.length, 3, 'Should render 3 Messi rows');
  const row0 = listbox.children[0];
  const row1 = listbox.children[1];
  const row2 = listbox.children[2];

  assert.strictEqual(
    row0.classList.contains('fa-dropdown-row-used'),
    true,
    'Used row must have .fa-dropdown-row-used'
  );
  assert.strictEqual(
    row0.getAttribute('aria-disabled'),
    'true',
    'Used row must have aria-disabled="true"'
  );
  assert.strictEqual(row0._hasListener('click'), false, 'Used row must not attach a click handler');
  const usedBadge = row0.children.find((c) => c.classList.contains('fa-row-badge-used'));
  assert(usedBadge, 'Used row must render .fa-row-badge-used');
  assert.strictEqual(usedBadge.textContent, 'Already Used', 'EN used badge must say Already Used');

  assert.strictEqual(
    row1.classList.contains('fa-dropdown-row-used'),
    false,
    'Unused row must not have .fa-dropdown-row-used'
  );
  assert.strictEqual(
    row1.getAttribute('aria-disabled'),
    null,
    'Unused row must not have aria-disabled'
  );
  assert.strictEqual(row1._hasListener('click'), true, 'Unused row must have click handler');
  assert.strictEqual(
    row2.classList.contains('fa-dropdown-row-used'),
    false,
    'Second unused row must not be marked used'
  );

  // Clicking used row does nothing
  row0._dispatch('click');
  assert.strictEqual(selectedItems.length, 0, 'Clicking used row must not trigger onSelect');
  console.log('✓ Test 1 passed: Used-item row disabled state, EN badge, and omitted click handler');

  // ── Test 2: Spanish badge ("Ya usado") ──
  global.FootyI18n.setLang('es');
  global.document.documentElement.lang = 'es';
  input.value = 'Messi';
  input._dispatch('input');
  await wait(120);
  const esUsedBadge = listbox.children[0].children.find((c) =>
    c.classList.contains('fa-row-badge-used')
  );
  assert.strictEqual(esUsedBadge.textContent, 'Ya usado', 'ES used badge must say Ya usado');
  global.FootyI18n.setLang('en');
  global.document.documentElement.lang = 'en';
  console.log('✓ Test 2 passed: Spanish locale renders "Ya usado" badge');

  // ── Test 3: Keyboard navigation & Enter skip used rows ──
  input.value = 'Messi';
  input._dispatch('input');
  await wait(120);

  // ArrowDown from -1 should skip index 0 (Lionel Messi) and land on index 1 (Rayane Messi)
  input._dispatch('keydown', { key: 'ArrowDown', preventDefault: () => {} });
  assert.strictEqual(
    dropdown.getActiveIndex(),
    1,
    'ArrowDown must skip used row 0 and highlight 1'
  );

  // ArrowDown again -> index 2
  input._dispatch('keydown', { key: 'ArrowDown', preventDefault: () => {} });
  assert.strictEqual(dropdown.getActiveIndex(), 2, 'ArrowDown moves to index 2');

  // ArrowDown wraps around skipping index 0 -> back to index 1
  input._dispatch('keydown', { key: 'ArrowDown', preventDefault: () => {} });
  assert.strictEqual(dropdown.getActiveIndex(), 1, 'ArrowDown wrap must skip used row 0');

  // ArrowUp from 1 wraps around skipping index 0 -> index 2
  input._dispatch('keydown', { key: 'ArrowUp', preventDefault: () => {} });
  assert.strictEqual(dropdown.getActiveIndex(), 2, 'ArrowUp wrap must skip used row 0');

  // Enter with no highlight picks first non-used row (Rayane Messi)
  input.value = 'Messi';
  input._dispatch('input');
  await wait(120);
  let enterPrevented = false;
  input._dispatch('keydown', {
    key: 'Enter',
    preventDefault: () => {
      enterPrevented = true;
    },
    stopImmediatePropagation: () => {},
  });
  assert.strictEqual(enterPrevented, true, 'Enter must preventDefault');
  assert.strictEqual(selectedItems.length, 1, 'Enter must select first non-used row');
  assert.strictEqual(selectedItems[0].Name, 'Rayane Messi', 'Enter must skip Lionel Messi');

  // selectHighlightedOrTop skips used row 0
  input.value = 'Messi';
  input._dispatch('input');
  await wait(120);
  const topSelectable = dropdown.selectHighlightedOrTop();
  assert.strictEqual(
    topSelectable && topSelectable.Name,
    'Rayane Messi',
    'selectHighlightedOrTop must skip used row 0'
  );
  console.log(
    '✓ Test 3 passed: ArrowDown, ArrowUp, Enter, and selectHighlightedOrTop skip used rows'
  );

  // ── Test 4: When ALL matching rows are used, Enter & selectHighlightedOrTop do nothing / return null ──
  usedSet.add('Rayane Messi');
  usedSet.add("D'Avila Messi Kessie");
  selectedItems.length = 0;

  input.value = 'Messi';
  input._dispatch('input');
  await wait(120);

  input._dispatch('keydown', { key: 'ArrowDown', preventDefault: () => {} });
  assert.strictEqual(
    dropdown.getActiveIndex(),
    -1,
    'ArrowDown must keep activeIndex -1 when all rows are used'
  );

  input._dispatch('keydown', {
    key: 'Enter',
    preventDefault: () => {},
    stopImmediatePropagation: () => {},
  });
  assert.strictEqual(
    selectedItems.length,
    0,
    'Enter must not select a disabled item when all rows are used'
  );

  const nullResult = dropdown.selectHighlightedOrTop();
  assert.strictEqual(
    nullResult,
    null,
    'selectHighlightedOrTop must return null when all matching rows are used'
  );
  usedSet.clear();
  console.log(
    '✓ Test 4 passed: All-used results block Enter and return null from selectHighlightedOrTop'
  );

  // ── Test 5: Bounded Damerau-Levenshtein typo matching (tier 4) ──
  // 4-6 chars: edit distance 1 (deletion, substitution, transposition)
  const mesiMatch = dropdown.getTopMatch('mesi');
  assert.strictEqual(
    mesiMatch && mesiMatch.Name,
    'Lionel Messi',
    '"mesi" (dist 1) should match Messi'
  );

  const mesziMatch = dropdown.getTopMatch('meszi');
  assert.strictEqual(
    mesziMatch && mesziMatch.Name,
    'Lionel Messi',
    '"meszi" (dist 1 sub) should match Messi'
  );

  const mesisMatch = dropdown.getTopMatch('mesis');
  assert.strictEqual(
    mesisMatch && mesisMatch.Name,
    'Lionel Messi',
    '"mesis" (dist 1 transposition) should match Messi'
  );

  // 4-6 chars: edit distance 2 must NOT match
  const dist2Short = dropdown.getTopMatch('mxzzi');
  assert.strictEqual(dist2Short, null, '4-6 char query with edit distance 2 must not match');

  // 7+ chars: edit distance 1 and 2
  const ronalodMatch = dropdown.getTopMatch('ronalod');
  assert.strictEqual(
    ronalodMatch && ronalodMatch.Name,
    'Cristiano Ronaldo',
    '"ronalod" (7 chars, dist 1) should match Cristiano Ronaldo'
  );

  const belinghmMatch = dropdown.getTopMatch('belinghm');
  assert.strictEqual(
    belinghmMatch && belinghmMatch.Name,
    'Jude Bellingham',
    '"belinghm" (8 chars, dist 2) should match Jude Bellingham'
  );

  const haalnadMatch = dropdown.getTopMatch('haalnad');
  assert.strictEqual(
    haalnadMatch && haalnadMatch.Name,
    'Erling Haaland',
    '"haalnad" (7 chars, dist 1 transposition) should match Erling Haaland'
  );

  // < 4 chars: no fuzzy matching
  const shortTypo = dropdown.getTopMatch('msz');
  assert.strictEqual(shortTypo, null, 'Queries under 4 chars must not run tier-4 fuzzy fallback');
  console.log(
    '✓ Test 5 passed: Bounded Damerau-Levenshtein tier-4 typo matching works as specified'
  );

  // ── Test 6: Always-downward positioning, mobile keyboard scroll-into-view, and maxHeight clamping ──
  // Simulate mobile keyboard open: visualViewport height 420px, input near bottom (top: 320, bottom: 364)
  // spaceBelow = 420 - 364 - 16 = 40px
  global.window.innerHeight = 844;
  global.window.scrollY = 0;
  global.document.documentElement.scrollHeight = 2400;
  mockVisualViewport.offsetTop = 0;
  mockVisualViewport.height = 420;
  mockReducedMotion = false;
  scrollByCalls.length = 0;
  input._setRect({ top: 320, bottom: 364, left: 16, right: 374, width: 358, height: 44 });

  input._dispatch('focus');
  assert.strictEqual(
    scrollByCalls.length,
    1,
    'Focusing input with tight spaceBelow under virtual keyboard must call window.scrollBy once'
  );
  assert(
    scrollByCalls[0].top > 0 && scrollByCalls[0].top <= 320 - 56,
    `scrollBy top (${scrollByCalls[0].top}) must be positive and keep input below vvTop + topMargin`
  );
  assert.strictEqual(
    scrollByCalls[0].behavior,
    'smooth',
    'scrollBy must use smooth behavior when prefers-reduced-motion is not set'
  );

  // Simulate post-scroll rect after scrolling up by scrollByCalls[0].top
  const scrolledDy = scrollByCalls[0].top;
  global.window.scrollY = scrolledDy;
  input._setRect({
    top: 320 - scrolledDy,
    bottom: 364 - scrolledDy,
    left: 16,
    right: 374,
    width: 358,
    height: 44,
  });

  input.value = 'Messi';
  input._dispatch('input');
  await wait(120);

  assert.strictEqual(
    list.classList.contains('fa-dropdown-upward'),
    false,
    'Dropdown must never set .fa-dropdown-upward even with virtual keyboard open'
  );
  assert.strictEqual(list.style.top, '100%', 'Dropdown must always set top: 100%');
  assert.strictEqual(list.style.bottom, 'auto', 'Dropdown must always set bottom: auto');
  assert.strictEqual(list.style.marginTop, '8px', 'Dropdown must always set marginTop: 8px');
  assert.strictEqual(list.style.marginBottom, '0px', 'Dropdown must always set marginBottom: 0px');
  assert.strictEqual(
    list.style.maxHeight,
    `${Math.min(240, Math.floor(420 - (364 - scrolledDy) - 16))}px`,
    'Keyboard-open maxHeight must clamp cleanly to available visualViewport spaceBelow'
  );
  assert.strictEqual(
    scrollByCalls.length,
    1,
    'Opening dropdown after keyboard-open focus scroll must not trigger a second scrollBy'
  );

  // Subsequent typing after user manually scrolls back down must NOT repeatedly yank viewport
  global.window.scrollY = 0;
  input._setRect({ top: 320, bottom: 364, left: 16, right: 374, width: 358, height: 44 });
  global.window._dispatch('scroll');
  input.value = 'Mess';
  input._dispatch('input');
  await wait(120);
  assert.strictEqual(
    scrollByCalls.length,
    1,
    'Manual scroll + subsequent typing must not repeatedly yank the viewport'
  );
  assert.strictEqual(
    list.style.maxHeight,
    '40px',
    'While keyboard is open and spaceBelow is 40px, maxHeight must stay clamped to 40px'
  );

  // Blur, then focus with keyboard closed -> keyboard opens via visualViewport resize with reduced motion
  input._dispatch('blur');
  mockReducedMotion = true;
  mockVisualViewport.height = 844;
  global.window.scrollY = 0;
  scrollByCalls.length = 0;
  input._setRect({ top: 320, bottom: 364, left: 16, right: 374, width: 358, height: 44 });
  input._dispatch('focus');
  assert.strictEqual(
    scrollByCalls.length,
    0,
    'Focusing with plenty of spaceBelow (464px) must not scroll'
  );

  // Virtual keyboard animates open (vvHeight shrinks 844 -> 420)
  mockVisualViewport.height = 420;
  mockVisualViewport._dispatch('resize');
  assert.strictEqual(
    scrollByCalls.length,
    1,
    'visualViewport shrinking into keyboard-open while focused must trigger scrollBy'
  );
  assert.strictEqual(
    scrollByCalls[0].behavior,
    'auto',
    'scrollBy must use auto behavior when prefers-reduced-motion: reduce is active'
  );
  assert.strictEqual(
    list.classList.contains('fa-dropdown-upward'),
    false,
    'Dropdown must remain downward on visualViewport resize'
  );

  // Never push input above vvTop + topMargin when input is already near top of visualViewport
  input._dispatch('blur');
  scrollByCalls.length = 0;
  mockVisualViewport.offsetTop = 20;
  mockVisualViewport.height = 260;
  input._setRect({ top: 40, bottom: 84, left: 16, right: 374, width: 358, height: 44 });
  input._dispatch('focus');
  assert.strictEqual(
    scrollByCalls.length,
    0,
    'Must not scroll when input is already near top of visualViewport (would push above vvTop)'
  );
  mockVisualViewport._dispatch('resize');
  assert.strictEqual(
    list.style.maxHeight,
    '180px',
    'Keyboard-open visualViewport resize must clamp downward maxHeight to spaceBelow (180px)'
  );

  // Simulate keyboard dismissed: vvHeight 844, plenty of space below -> stays downward, 240px maxHeight
  mockReducedMotion = false;
  mockVisualViewport.offsetTop = 0;
  mockVisualViewport.height = 844;
  input._setRect({ top: 320, bottom: 364, left: 16, right: 374, width: 358, height: 44 });
  mockVisualViewport._dispatch('scroll');
  assert.strictEqual(
    list.classList.contains('fa-dropdown-upward'),
    false,
    'Dropdown must stay downward when keyboard is dismissed'
  );
  assert.strictEqual(list.style.top, '100%', 'Downward dropdown must set top: 100%');
  assert.strictEqual(list.style.bottom, 'auto', 'Downward dropdown must set bottom: auto');
  assert.strictEqual(list.style.maxHeight, '240px', 'Downward maxHeight must cap at 240px');

  // Normal desktop/mobile gameplay on a scrollable page (no virtual keyboard open):
  // input near lower viewport with plenty of document space below must open DOWNWARD with 240px maxHeight.
  global.window.innerHeight = 800;
  global.window.scrollY = 0;
  global.document.documentElement.scrollHeight = 3000;
  mockVisualViewport.height = 800;
  input._setRect({ top: 591, bottom: 641, left: 16, right: 374, width: 358, height: 50 });
  dropdown.positionList();
  assert.strictEqual(
    list.classList.contains('fa-dropdown-upward'),
    false,
    'Normal gameplay with scrollable page must open downward'
  );
  assert.strictEqual(list.style.top, '100%', 'Normal gameplay dropdown must set top: 100%');
  assert.strictEqual(list.style.bottom, 'auto', 'Normal gameplay dropdown must set bottom: auto');
  assert.strictEqual(
    list.style.maxHeight,
    '240px',
    'Normal gameplay downward dropdown on scrollable page must keep 240px maxHeight'
  );

  // Even on a non-scrollable viewport with tight spaceBelow, dropdown still stays downward (never flips upward)
  global.document.documentElement.scrollHeight = 800;
  scrollByCalls.length = 0;
  input._dispatch('blur');
  input._setRect({ top: 702, bottom: 750, left: 16, right: 374, width: 358, height: 48 });
  input._dispatch('focus');
  assert.strictEqual(
    scrollByCalls.length,
    0,
    'Non-scrollable page with no document space below must not call scrollBy'
  );
  dropdown.positionList();
  assert.strictEqual(
    list.classList.contains('fa-dropdown-upward'),
    false,
    'Dropdown must never flip upward even at bottom of non-scrollable viewport'
  );
  assert.strictEqual(list.style.top, '100%', 'Dropdown must keep top: 100%');
  assert.strictEqual(list.style.bottom, 'auto', 'Dropdown must keep bottom: auto');

  // Restore mock window/document defaults for subsequent tests
  input._dispatch('blur');
  global.window.innerHeight = 844;
  global.window.scrollY = 0;
  delete global.document.documentElement.scrollHeight;
  mockVisualViewport.offsetTop = 0;
  mockVisualViewport.height = 844;
  mockReducedMotion = false;
  input._setRect({ top: 200, bottom: 244, left: 16, right: 374, width: 358, height: 44 });
  console.log(
    '✓ Test 6 passed: Always-downward positioning, mobile keyboard scroll-into-view, reduced motion, and maxHeight clamping'
  );

  // ── Test 7: Touch keyboard dismissal (input.blur() on coarse pointer, keepFocusOnSelect override) ──
  mockCoarsePointer = true;
  input.focusCalls = 0;
  input.blurCalls = 0;
  input.value = 'Messi';
  input._dispatch('input');
  await wait(120);
  listbox.children[0]._dispatch('click');
  assert.strictEqual(input.blurCalls, 1, 'Coarse-pointer select must call input.blur()');
  assert.strictEqual(input.focusCalls, 0, 'Coarse-pointer select must not call input.focus()');

  // Desktop (pointer: fine) keeps input.focus()
  mockCoarsePointer = false;
  input.focusCalls = 0;
  input.blurCalls = 0;
  input.value = 'Messi';
  input._dispatch('input');
  await wait(120);
  listbox.children[0]._dispatch('click');
  assert.strictEqual(input.focusCalls, 1, 'Desktop select must call input.focus()');
  assert.strictEqual(input.blurCalls, 0, 'Desktop select must not call input.blur()');

  // keepFocusOnSelect: true overrides coarse-pointer blur
  const input2 = createMockElement('guess-input-2', 'input');
  const list2 = createMockElement('autocomplete-list-2', 'div');
  list2.classList.add('hidden');
  body.appendChild(input2);
  body.appendChild(list2);

  new FootyUI.FootyDropdown({
    inputId: 'guess-input-2',
    listId: 'autocomplete-list-2',
    data: players,
    labelFn: (p) => p.Name,
    keepFocusOnSelect: true,
    onSelect: () => {},
  });
  mockCoarsePointer = true;
  input2.value = 'Messi';
  input2._dispatch('input');
  await wait(120);
  const listbox2 = list2.children.find((c) => c.getAttribute('role') === 'listbox');
  listbox2.children[0]._dispatch('click');
  assert.strictEqual(
    input2.focusCalls,
    1,
    'keepFocusOnSelect: true must call input.focus() even on coarse-pointer devices'
  );
  assert.strictEqual(input2.blurCalls, 0, 'keepFocusOnSelect: true must not call input.blur()');
  mockCoarsePointer = false;
  console.log('✓ Test 7 passed: Touch input.blur(), desktop input.focus(), and keepFocusOnSelect');

  // ── Test 8: All 11 templates wire isUsedFn into FootyDropdown (directly or via FootyTop10) ──
  const templatesDir = path.join(rootDir, 'templates');
  const templateFiles = fs
    .readdirSync(templatesDir)
    .filter((f) => f.endsWith('_template.html'))
    .sort();
  assert.strictEqual(templateFiles.length, 14, 'Expected 14 game templates');

  const top10EngineContent = fs.readFileSync(
    path.join(rootDir, 'games', 'footy-top10-engine.js'),
    'utf8'
  );
  const top10DdIdx = top10EngineContent.indexOf('new FootyUI.FootyDropdown(');
  assert(top10DdIdx !== -1, 'games/footy-top10-engine.js must instantiate FootyUI.FootyDropdown');
  assert(
    top10EngineContent.slice(top10DdIdx, top10DdIdx + 1400).includes('isUsedFn'),
    'games/footy-top10-engine.js must wire isUsedFn in FootyUI.FootyDropdown config'
  );

  const nonDropdownGames = new Set(['more_or_less']);
  for (const file of templateFiles) {
    const gameId = file.replace('_template.html', '');
    if (nonDropdownGames.has(gameId)) {
      continue;
    }
    const content = fs.readFileSync(path.join(rootDir, 'src', 'engines', `${gameId}.js`), 'utf8');
    if (content.includes('FootyTop10.init(')) {
      continue;
    }
    const ddIdx = content.indexOf('new FootyUI.FootyDropdown(');
    assert(ddIdx !== -1, `src/engines/${gameId}.js must instantiate FootyUI.FootyDropdown`);
    const snippet = content.slice(ddIdx, ddIdx + 1400);
    assert(
      snippet.includes('isUsedFn'),
      `src/engines/${gameId}.js must wire isUsedFn in FootyUI.FootyDropdown config`
    );
  }

  // Verify transfer_destination engine only checks current-round wrongGuesses
  const tdContent = fs.readFileSync(
    path.join(rootDir, 'src', 'engines', 'transfer_destination.js'),
    'utf8'
  );
  const tdSnippet = tdContent.slice(
    tdContent.indexOf('new FootyUI.FootyDropdown('),
    tdContent.indexOf('new FootyUI.FootyDropdown(') + 600
  );
  assert(
    tdSnippet.includes('wrongGuesses.has'),
    'transfer_destination_template.html must check wrongGuesses in isUsedFn'
  );
  assert(
    !tdSnippet.includes('guessedClubs') && !tdSnippet.includes('guessedPlayers'),
    'transfer_destination_template.html must only check current-round wrongGuesses'
  );
  console.log('✓ Test 8 passed: All 11 templates wire isUsedFn cleanly');

  // ── Test 9: ID-aware homonym used state, dual-badge rendering, and default localized player badges ──
  const homonymInput = createMockElement('homonym-input', 'input');
  const homonymList = createMockElement('homonym-list', 'div');
  homonymList.classList.add('hidden');
  body.appendChild(homonymInput);
  body.appendChild(homonymList);

  const wrongSec = createMockElement('homonym-wrong-section', 'div');
  const wrongCont = createMockElement('homonym-wrong-container', 'div');
  body.appendChild(wrongSec);
  body.appendChild(wrongCont);

  const homonymWrong = new FootyUI.FootyWrongGuesses(
    'homonym-wrong-section',
    'homonym-wrong-container'
  );
  const rodriMid = {
    player_id: 357565,
    Name: 'Rodri',
    Nationality: 'Spain',
    Position: 'Midfield',
    MarketValue: 130000000,
  };
  const rodriFwd = {
    player_id: 630991,
    Name: 'Rodri',
    Nationality: 'Spain',
    Position: 'Attack',
    MarketValue: 8000000,
  };
  const rodriAll = {
    Name: 'Rodri (all)',
    Nationality: 'Spain',
    Position: 'Midfield',
    MarketValue: 1,
  };
  homonymWrong.add(rodriMid);

  assert.strictEqual(
    homonymWrong.has(rodriMid),
    true,
    'Guessed Rodri player_id must be marked wrong'
  );
  assert.strictEqual(
    homonymWrong.has(rodriFwd),
    false,
    'Distinct Rodri homonym player_id must NOT be locked out'
  );

  const prevFetch = global.fetch;
  global.fetch = async () => ({ ok: true, status: 200, json: async () => [] });
  FootyUI.FootyCatalog.clearCache();

  const homonymSelected = [];
  new FootyUI.FootyDropdown({
    catalogType: 'players',
    inputId: 'homonym-input',
    listId: 'homonym-list',
    data: [rodriMid, rodriFwd, rodriAll],
    labelFn: (p) => p.Name,
    isUsedFn: (p) => homonymWrong.has(p),
    onSelect: (p) => homonymSelected.push(p),
  });

  const homonymListbox = homonymList.children.find((c) => c.getAttribute('role') === 'listbox');
  global.FootyI18n.setLang('en');
  global.document.documentElement.lang = 'en';
  homonymInput.value = 'Rodri';
  homonymInput._dispatch('input');
  await wait(220);

  const enRow0 = homonymListbox.children[0];
  const enRow1 = homonymListbox.children[1];
  assert.strictEqual(enRow0.classList.contains('fa-dropdown-row-used'), true);
  assert.strictEqual(enRow0.getAttribute('aria-disabled'), 'true');
  const enRow0Badges = enRow0.children.filter((c) => c.classList.contains('fa-row-badge'));
  assert.strictEqual(
    enRow0Badges.length,
    2,
    'Used row must render both metadata and Already Used badges'
  );
  assert.strictEqual(enRow0Badges[0].textContent, 'Spain · Midfield');
  assert.strictEqual(enRow0Badges[1].textContent, 'Already Used');

  assert.strictEqual(enRow1.classList.contains('fa-dropdown-row-used'), false);
  assert.strictEqual(enRow1.getAttribute('aria-disabled'), null);
  enRow1._dispatch('click');
  assert.strictEqual(homonymSelected.length, 1, 'Distinct homonym row must remain selectable');
  assert.strictEqual(homonymSelected[0].player_id, 630991);

  // Spanish locale renders translated badges on both used and unused rows
  global.FootyI18n.setLang('es');
  global.document.documentElement.lang = 'es';
  homonymInput.value = 'Rodri';
  homonymInput._dispatch('input');
  await wait(220);
  global.fetch = prevFetch;

  const esRow0Badges = homonymListbox.children[0].children.filter((c) =>
    c.classList.contains('fa-row-badge')
  );
  assert.strictEqual(esRow0Badges.length, 2, 'ES used row must render both localized badges');
  assert.strictEqual(esRow0Badges[0].textContent, 'España · Centrocampista');
  assert.strictEqual(esRow0Badges[1].textContent, 'Ya usado');

  const esRow1Badges = homonymListbox.children[1].children.filter((c) =>
    c.classList.contains('fa-row-badge')
  );
  assert.strictEqual(esRow1Badges.length, 1);
  assert.strictEqual(esRow1Badges[0].textContent, 'España · Delantero');
  assert.strictEqual(
    FootyUI.formatPlayerBadge(rodriAll),
    '',
    'formatPlayerBadge must suppress (all) aliases'
  );

  global.FootyI18n.setLang('en');
  global.document.documentElement.lang = 'en';
  console.log(
    '✓ Test 9 passed: ID-aware homonym used state, dual-badge rows, and localized formatPlayerBadge (EN & ES)'
  );

  // ── Test 10: rAF scroll coalescing, zero redundant style writes, closeList/destroy cancellation, and sync fallback ──
  list.classList.add('hidden');
  homonymList.classList.add('hidden');
  const rafRow = createMockElement('raf-row', 'div');
  rafRow._setRect({ top: 200, bottom: 244, left: 16, right: 374, width: 358, height: 44 });
  const rafWrap = createMockElement('raf-wrap', 'div');
  rafWrap._setRect({ top: 200, bottom: 244, left: 16, right: 290, width: 274, height: 44 });
  const rafInput = createMockElement('raf-input', 'input');
  rafInput._setRect({ top: 200, bottom: 244, left: 16, right: 290, width: 274, height: 44 });
  const rafList = createMockElement('raf-list', 'div');
  rafList.classList.add('hidden');
  rafRow.parentElement = body;
  rafWrap.parentElement = rafRow;
  rafList.parentElement = rafWrap;
  body.appendChild(rafRow);
  rafRow.appendChild(rafWrap);
  rafWrap.appendChild(rafInput);
  rafWrap.appendChild(rafList);

  let rafStyleWrites = 0;
  let rafStyleUnchangedWrites = 0;
  const rafStyleBacking = {
    left: '',
    right: '',
    width: '',
    top: '',
    bottom: '',
    marginTop: '',
    marginBottom: '',
    maxHeight: '',
  };
  rafList.style = new Proxy(rafStyleBacking, {
    get(target, prop) {
      return target[prop];
    },
    set(target, prop, value) {
      rafStyleWrites++;
      if (target[prop] === value) rafStyleUnchangedWrites++;
      target[prop] = value;
      return true;
    },
  });

  let rafInputGbrCalls = 0;
  const origRafInputGbr = rafInput.getBoundingClientRect;
  rafInput.getBoundingClientRect = () => {
    rafInputGbrCalls++;
    return origRafInputGbr();
  };

  let nextRafId = 1;
  const queuedRafs = new Map();
  const cancelledRafIds = [];
  global.window.requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    queuedRafs.set(id, cb);
    return id;
  };
  global.window.cancelAnimationFrame = (id) => {
    cancelledRafIds.push(id);
    queuedRafs.delete(id);
  };
  const flushRafs = () => {
    const entries = Array.from(queuedRafs.entries());
    queuedRafs.clear();
    entries.forEach(([, cb]) => cb(16));
  };

  const vvResizeBefore = (vvListeners.resize || []).length;
  const vvScrollBefore = (vvListeners.scroll || []).length;
  const winScrollBefore = (winListeners.scroll || []).length;
  const docClickBefore = (docListeners.click || []).length;

  const rafDropdown = new FootyUI.FootyDropdown({
    inputId: 'raf-input',
    listId: 'raf-list',
    data: [{ name: 'Lionel Messi' }, { name: 'Luka Modric' }],
    labelFn: (p) => p.name,
    onSelect: () => {},
  });

  // Open list via input
  rafInput.value = 'L';
  rafInput._dispatch('input');
  await wait(120);
  assert.strictEqual(rafList.classList.contains('hidden'), false, 'rAF test list must be open');

  // Reset counters after initial render positioning
  rafInputGbrCalls = 0;
  rafStyleWrites = 0;
  rafStyleUnchangedWrites = 0;
  cancelledRafIds.length = 0;

  // Multiple scroll + resize events within a single frame coalesce to 1 rAF and 1 positionList call
  mockVisualViewport._dispatch('scroll');
  global.window._dispatch('scroll');
  mockVisualViewport._dispatch('scroll');
  mockVisualViewport._dispatch('resize');
  assert.strictEqual(
    queuedRafs.size,
    1,
    'Concurrent visualViewport scroll, window scroll, and resize must coalesce to 1 queued rAF'
  );
  assert.strictEqual(
    rafInputGbrCalls,
    0,
    'positionList must not read layout synchronously before the animation frame fires'
  );

  flushRafs();
  assert.strictEqual(
    rafInputGbrCalls,
    1,
    'Flushing the coalesced frame must invoke positionList exactly once'
  );
  assert.strictEqual(
    rafStyleWrites,
    0,
    'Unchanged geometry across scroll frames must perform 0 inline style writes'
  );
  assert.strictEqual(rafStyleUnchangedWrites, 0, 'Must perform 0 unchanged inline style writes');

  // When only maxHeight changes (e.g. keyboard shrinks viewport), only maxHeight is written
  mockVisualViewport.height = 360;
  mockVisualViewport._dispatch('scroll');
  global.window._dispatch('scroll');
  flushRafs();
  assert.strictEqual(
    rafStyleWrites,
    1,
    'Only changed inline style properties (maxHeight) must be written'
  );
  assert.strictEqual(rafStyleUnchangedWrites, 0, 'Unchanged properties must remain untouched');
  assert.strictEqual(rafList.style.maxHeight, '100px');

  // Direct positionList() call cancels any pending rAF
  mockVisualViewport.height = 844;
  mockVisualViewport._dispatch('scroll');
  assert.strictEqual(queuedRafs.size, 1, 'Scroll should queue 1 rAF before direct positionList');
  const pendingBeforeDirect = Array.from(queuedRafs.keys())[0];
  rafInputGbrCalls = 0;
  rafDropdown.positionList();
  assert.strictEqual(
    cancelledRafIds.includes(pendingBeforeDirect),
    true,
    'Direct positionList() must cancel pending rAF'
  );
  assert.strictEqual(
    queuedRafs.size,
    0,
    'Pending rAF queue must be empty after direct positionList'
  );
  assert.strictEqual(rafInputGbrCalls, 1, 'Direct positionList() must remain synchronous');
  flushRafs();
  assert.strictEqual(rafInputGbrCalls, 1, 'No stale rAF should run after direct positionList()');

  // closeList cancels pending rAF so hidden lists never read layout
  mockVisualViewport._dispatch('scroll');
  assert.strictEqual(queuedRafs.size, 1, 'Scroll should queue 1 rAF before close');
  const pendingBeforeClose = Array.from(queuedRafs.keys())[0];
  rafInputGbrCalls = 0;
  rafInput._dispatch('keydown', { key: 'Escape', preventDefault: () => {} });
  assert.strictEqual(rafList.classList.contains('hidden'), true, 'Escape must close the list');
  assert.strictEqual(
    cancelledRafIds.includes(pendingBeforeClose),
    true,
    'closeList must cancel pending rAF'
  );
  flushRafs();
  assert.strictEqual(rafInputGbrCalls, 0, 'Cancelled rAF must not read layout after closeList');

  // Re-open, queue a scroll rAF + debounced input, then destroy()
  rafInput.value = 'Mes';
  rafInput._dispatch('input');
  await wait(120);
  mockVisualViewport._dispatch('scroll');
  const pendingBeforeDestroy = Array.from(queuedRafs.keys())[0];
  rafInput.value = 'Mod';
  rafInput._dispatch('input');
  rafDropdown.destroy();

  assert.strictEqual(rafList.classList.contains('hidden'), true, 'destroy() must close list');
  assert.strictEqual(
    cancelledRafIds.includes(pendingBeforeDestroy),
    true,
    'destroy() must cancel pending rAF'
  );
  assert.strictEqual(
    (vvListeners.resize || []).length,
    vvResizeBefore,
    'destroy() must remove visualViewport resize listener'
  );
  assert.strictEqual(
    (vvListeners.scroll || []).length,
    vvScrollBefore,
    'destroy() must remove visualViewport scroll listener'
  );
  assert.strictEqual(
    (winListeners.scroll || []).length,
    winScrollBefore,
    'destroy() must remove window scroll listener'
  );
  assert.strictEqual(
    (docListeners.click || []).length,
    docClickBefore,
    'destroy() must remove document click listener'
  );
  await wait(120);
  assert.strictEqual(
    rafList.classList.contains('hidden'),
    true,
    'destroy() must clear debounceTimer so pending input does not reopen list'
  );

  // Synchronous fallback when requestAnimationFrame / cancelAnimationFrame are absent
  delete global.window.requestAnimationFrame;
  delete global.window.cancelAnimationFrame;

  const fallbackInput = createMockElement('fallback-input', 'input');
  fallbackInput._setRect({ top: 200, bottom: 244, left: 16, right: 374, width: 358, height: 44 });
  const fallbackList = createMockElement('fallback-list', 'div');
  fallbackList.classList.add('hidden');
  body.appendChild(fallbackInput);
  body.appendChild(fallbackList);

  const fallbackDropdown = new FootyUI.FootyDropdown({
    inputId: 'fallback-input',
    listId: 'fallback-list',
    data: [{ name: 'Lionel Messi' }],
    labelFn: (p) => p.name,
    onSelect: () => {},
  });
  fallbackInput.value = 'Mes';
  fallbackInput._dispatch('input');
  await wait(120);
  mockVisualViewport.height = 380;
  global.window._dispatch('scroll');
  assert.strictEqual(
    fallbackList.style.maxHeight,
    '120px',
    'Without requestAnimationFrame, scroll must fall back to synchronous positionList()'
  );
  fallbackDropdown.destroy();
  mockVisualViewport.height = 844;

  console.log(
    '✓ Test 10 passed: rAF scroll coalescing, zero redundant style writes, closeList/destroy teardown, and sync fallback'
  );

  // ── Test 11: Visible no-matches empty state in feedbackEl (EN/ES player & club, ARIA, keyboard) ──
  const emptyInput = createMockElement('empty-input', 'input');
  const emptyList = createMockElement('empty-list', 'div');
  emptyList.classList.add('hidden');
  body.appendChild(emptyInput);
  body.appendChild(emptyList);

  const emptyDropdown = new FootyUI.FootyDropdown({
    inputId: 'empty-input',
    listId: 'empty-list',
    data: players,
    minQueryLength: 2,
    labelFn: (p) => p.Name,
    onSelect: () => {},
  });

  const emptyListbox = document.getElementById('empty-list-listbox');
  const emptyFeedback = document.getElementById('empty-list-feedback');
  const emptyStatus = document.getElementById('empty-list-status');

  // EN player zero-match query
  global.FootyI18n.setLang('en');
  global.document.documentElement.lang = 'en';
  emptyInput.value = 'zzzznotaplayer999';
  emptyInput._dispatch('input');
  await wait(120);

  assert.strictEqual(
    emptyList.classList.contains('hidden'),
    false,
    'Empty state must keep #autocomplete-list visible'
  );
  assert.strictEqual(
    emptyListbox.classList.contains('hidden'),
    true,
    'Inner listbox must stay hidden on zero matches'
  );
  assert.strictEqual(
    emptyListbox.children.length,
    0,
    'Inner listbox must remain empty on zero matches'
  );
  assert.strictEqual(
    emptyFeedback.classList.contains('hidden'),
    false,
    'Feedback container must be visible on zero matches'
  );
  assert.strictEqual(emptyFeedback.children.length, 1, 'Feedback must contain 1 empty-state row');
  const emptyRow = emptyFeedback.children[0];
  assert.strictEqual(
    emptyRow.classList.contains('fa-dropdown-empty'),
    true,
    'Empty-state row must have .fa-dropdown-empty class'
  );
  assert.strictEqual(
    emptyRow.textContent,
    'No matching players found',
    'EN player empty state must render localized no_matches copy'
  );
  assert.strictEqual(
    emptyRow.getAttribute('role'),
    null,
    'Empty-state row must not set role="status" (avoids duplicate announcements)'
  );
  assert.strictEqual(
    emptyRow.getAttribute('aria-live'),
    null,
    'Empty-state row must not set aria-live'
  );
  assert.strictEqual(
    emptyInput.getAttribute('aria-expanded'),
    'false',
    'aria-expanded must remain false on zero matches'
  );
  assert.strictEqual(
    emptyInput.getAttribute('aria-activedescendant'),
    null,
    'aria-activedescendant must be cleared on zero matches'
  );

  // Debounced statusEl announcement fires with localized copy
  await wait(270);
  assert.strictEqual(
    emptyStatus.textContent,
    'No matching players found',
    'statusEl must announce no_matches once after debounce'
  );

  // ArrowDown / ArrowUp stay inert, Enter is not blocked
  let emptyArrowPrevented = false;
  emptyInput._dispatch('keydown', {
    key: 'ArrowDown',
    preventDefault: () => {
      emptyArrowPrevented = true;
    },
  });
  emptyInput._dispatch('keydown', {
    key: 'ArrowUp',
    preventDefault: () => {
      emptyArrowPrevented = true;
    },
  });
  assert.strictEqual(
    emptyArrowPrevented,
    false,
    'ArrowDown/ArrowUp must stay inert on empty state'
  );
  assert.strictEqual(emptyDropdown.getActiveIndex(), -1, 'activeIndex must stay -1 on empty state');
  let emptyEnterPrevented = false;
  emptyInput._dispatch('keydown', {
    key: 'Enter',
    preventDefault: () => {
      emptyEnterPrevented = true;
    },
    stopImmediatePropagation: () => {
      emptyEnterPrevented = true;
    },
  });
  assert.strictEqual(emptyEnterPrevented, false, 'Enter must not be blocked on empty state');
  assert.strictEqual(
    emptyList.classList.contains('hidden'),
    false,
    'List remains open after inert Arrow/Enter keys'
  );

  // Escape closes empty-state panel
  let emptyEscPrevented = false;
  emptyInput._dispatch('keydown', {
    key: 'Escape',
    preventDefault: () => {
      emptyEscPrevented = true;
    },
  });
  assert.strictEqual(emptyEscPrevented, true, 'Escape must call preventDefault');
  assert.strictEqual(
    emptyList.classList.contains('hidden'),
    true,
    'Escape must close empty-state panel'
  );

  // Re-open empty state and verify Tab closes without preventDefault
  emptyInput.value = 'zzzznotaplayer999';
  emptyInput._dispatch('input');
  await wait(120);
  assert.strictEqual(emptyList.classList.contains('hidden'), false, 'Empty state should re-open');
  let emptyTabPrevented = false;
  emptyInput._dispatch('keydown', {
    key: 'Tab',
    preventDefault: () => {
      emptyTabPrevented = true;
    },
  });
  assert.strictEqual(emptyTabPrevented, false, 'Tab must not call preventDefault');
  assert.strictEqual(
    emptyList.classList.contains('hidden'),
    true,
    'Tab must close empty-state panel when lastFetchError is false'
  );

  // Re-open empty state and verify outside click closes it
  emptyInput.value = 'zzzznotaplayer999';
  emptyInput._dispatch('input');
  await wait(120);
  assert.strictEqual(emptyList.classList.contains('hidden'), false);
  const outsideTarget = createMockElement('outside-target', 'div');
  (docListeners.click || []).forEach((h) => h({ target: outsideTarget }));
  assert.strictEqual(
    emptyList.classList.contains('hidden'),
    true,
    'Clicking outside must close empty-state panel'
  );

  // Query shorter than minQueryLength closes dropdown and clears statusEl
  emptyInput.value = 'zzzznotaplayer999';
  emptyInput._dispatch('input');
  await wait(400);
  assert.strictEqual(emptyStatus.textContent, 'No matching players found');
  emptyInput.value = 'z';
  emptyInput._dispatch('input');
  await wait(120);
  assert.strictEqual(
    emptyList.classList.contains('hidden'),
    true,
    'Query below minQueryLength must close empty-state panel'
  );
  assert.strictEqual(emptyStatus.textContent, '', 'Query below minQueryLength must clear statusEl');

  // Transitioning from empty state to matching prefix replaces empty state cleanly
  emptyInput.value = 'zzzznotaplayer999';
  emptyInput._dispatch('input');
  await wait(120);
  assert.strictEqual(emptyFeedback.classList.contains('hidden'), false);
  emptyInput.value = 'Messi';
  emptyInput._dispatch('input');
  await wait(120);
  assert.strictEqual(emptyList.classList.contains('hidden'), false);
  assert.strictEqual(emptyFeedback.classList.contains('hidden'), true);
  assert.strictEqual(emptyListbox.classList.contains('hidden'), false);
  assert.strictEqual(emptyInput.getAttribute('aria-expanded'), 'true');
  assert.strictEqual(emptyListbox.children.length, 3);

  // Spanish player empty state
  global.FootyI18n.setLang('es');
  global.document.documentElement.lang = 'es';
  emptyInput.value = 'zzzznotaplayer999';
  emptyInput._dispatch('input');
  await wait(400);
  assert.strictEqual(emptyList.classList.contains('hidden'), false);
  assert.strictEqual(
    emptyFeedback.children[0].textContent,
    'No se encontraron jugadores coincidentes',
    'ES player empty state must render Spanish copy'
  );
  assert.strictEqual(
    emptyStatus.textContent,
    'No se encontraron jugadores coincidentes',
    'ES player statusEl must announce Spanish copy'
  );

  // Club dropdown empty state (EN & ES)
  const clubEmptyInput = createMockElement('club-empty-input', 'input');
  const clubEmptyList = createMockElement('club-empty-list', 'div');
  clubEmptyList.classList.add('hidden');
  body.appendChild(clubEmptyInput);
  body.appendChild(clubEmptyList);

  const clubEmptyDropdown = new FootyUI.FootyDropdown({
    inputId: 'club-empty-input',
    listId: 'club-empty-list',
    entityType: 'club',
    data: [{ name: 'Real Madrid' }, { name: 'Barcelona' }],
    labelFn: (c) => c.name,
    onSelect: () => {},
  });
  const clubEmptyFeedback = document.getElementById('club-empty-list-feedback');
  const clubEmptyListbox = document.getElementById('club-empty-list-listbox');
  const clubEmptyStatus = document.getElementById('club-empty-list-status');

  global.FootyI18n.setLang('en');
  global.document.documentElement.lang = 'en';
  clubEmptyInput.value = 'zzzznotaclub999';
  clubEmptyInput._dispatch('input');
  await wait(400);
  assert.strictEqual(clubEmptyList.classList.contains('hidden'), false);
  assert.strictEqual(clubEmptyListbox.classList.contains('hidden'), true);
  assert.strictEqual(clubEmptyFeedback.classList.contains('hidden'), false);
  assert.strictEqual(
    clubEmptyFeedback.children[0].textContent,
    'No matching clubs found',
    'EN club empty state must render no_matches_club copy'
  );
  assert.strictEqual(clubEmptyStatus.textContent, 'No matching clubs found');

  global.FootyI18n.setLang('es');
  global.document.documentElement.lang = 'es';
  clubEmptyInput.value = 'zzzznotaclub999';
  clubEmptyInput._dispatch('input');
  await wait(400);
  assert.strictEqual(
    clubEmptyFeedback.children[0].textContent,
    'No se encontraron clubes coincidentes',
    'ES club empty state must render Spanish club copy'
  );
  assert.strictEqual(clubEmptyStatus.textContent, 'No se encontraron clubes coincidentes');

  global.FootyI18n.setLang('en');
  global.document.documentElement.lang = 'en';
  emptyDropdown.destroy();
  clubEmptyDropdown.destroy();
  console.log(
    '✓ Test 11 passed: Visible no-matches empty state in feedbackEl (EN/ES player & club, ARIA, keyboard)'
  );

  // ── Test 12: Inline clear button, two-step Escape reset, disabled/readOnly, missing parentNode, re-init ──
  const clearWrap = createMockElement('clear-wrap', 'div');
  const clearInput = createMockElement('clear-test-input', 'input');
  const clearList = createMockElement('clear-test-list', 'div');
  clearList.classList.add('hidden');
  clearWrap.appendChild(clearInput);
  clearWrap.appendChild(clearList);
  body.appendChild(clearWrap);

  const errMsg = createMockElement('error-message', 'div');
  body.appendChild(errMsg);

  const clearDropdown = new FootyUI.FootyDropdown({
    inputId: 'clear-test-input',
    listId: 'clear-test-list',
    data: players,
    labelFn: (p) => p.Name,
    onSelect: () => {},
  });

  const clearBtn = document.getElementById('clear-test-input-clear-btn');
  assert(clearBtn, 'Clear button must be created and mounted inside input.parentNode');
  assert.strictEqual(
    clearBtn.parentNode,
    clearWrap,
    'Clear button must be mounted in input.parentNode'
  );
  assert.strictEqual(
    clearBtn.getAttribute('type'),
    'button',
    'Clear button must have type="button"'
  );
  assert.strictEqual(
    clearBtn.getAttribute('aria-label'),
    'Clear search',
    'EN clear button aria-label must be "Clear search"'
  );
  assert.strictEqual(
    clearBtn.classList.contains('fa-dropdown-clear-btn'),
    true,
    'Clear button must have .fa-dropdown-clear-btn'
  );
  assert.strictEqual(
    clearBtn.classList.contains('hidden'),
    true,
    'Clear button must start hidden when input is empty'
  );
  assert.strictEqual(
    clearInput.classList.contains('fa-has-clear-btn'),
    true,
    'Input must receive .fa-has-clear-btn when clear button is mounted'
  );

  // Typing shows clear button
  clearInput.value = 'ronal';
  clearInput._dispatch('input');
  await wait(120);
  assert.strictEqual(
    clearBtn.classList.contains('hidden'),
    false,
    'Clear button must be visible when input has non-empty value'
  );
  assert.strictEqual(clearList.classList.contains('hidden'), false, 'Dropdown list must be open');

  // Selecting an item keeps clear button visible because input.value is populated
  const clearListbox = document.getElementById('clear-test-list-listbox');
  clearListbox.children[0]._dispatch('click');
  assert.strictEqual(clearInput.value, 'Cristiano Ronaldo');
  assert.strictEqual(
    clearBtn.classList.contains('hidden'),
    false,
    'Clear button must remain visible after select() populates input.value'
  );

  // mousedown prevents default so input does not blur before click
  let mouseDownPrevented = false;
  clearBtn._dispatch('mousedown', {
    preventDefault: () => {
      mouseDownPrevented = true;
    },
  });
  assert.strictEqual(mouseDownPrevented, true, 'Clear button mousedown must call preventDefault()');

  // Click clears input, hides #error-message, restores focus, and hides clear button
  errMsg.classList.remove('hidden');
  clearInput.focusCalls = 0;
  let clickPrevented = false;
  let clickStopped = false;
  clearBtn._dispatch('click', {
    preventDefault: () => {
      clickPrevented = true;
    },
    stopPropagation: () => {
      clickStopped = true;
    },
  });
  assert.strictEqual(clickPrevented, true, 'Clear button click must call preventDefault()');
  assert.strictEqual(clickStopped, true, 'Clear button click must call stopPropagation()');
  assert.strictEqual(clearInput.value, '', 'Clicking clear button must reset input.value');
  assert.strictEqual(
    clearDropdown.getSelected(),
    null,
    'Clicking clear button must clear selection'
  );
  assert.strictEqual(
    errMsg.classList.contains('hidden'),
    true,
    'Clicking clear button must hide #error-message'
  );
  assert.strictEqual(clearInput.focusCalls, 1, 'Clicking clear button must return focus to input');
  assert.strictEqual(
    clearBtn.classList.contains('hidden'),
    true,
    'Clear button must hide after clearing'
  );

  // Two-step Escape clearing: first Escape closes open list without clearing value
  clearInput.value = 'Messi';
  clearInput._dispatch('input');
  await wait(120);
  assert.strictEqual(clearList.classList.contains('hidden'), false, 'Dropdown must be open');
  let esc1Prevented = false;
  clearInput._dispatch('keydown', {
    key: 'Escape',
    preventDefault: () => {
      esc1Prevented = true;
    },
  });
  assert.strictEqual(esc1Prevented, true, 'First Escape must preventDefault while list is open');
  assert.strictEqual(clearList.classList.contains('hidden'), true, 'First Escape must close list');
  assert.strictEqual(clearInput.value, 'Messi', 'First Escape must preserve input.value');
  assert.strictEqual(
    clearBtn.classList.contains('hidden'),
    false,
    'Clear button must remain visible after first Escape'
  );

  // Second Escape clears value, hides error-message, keeps focus, hides clear button
  errMsg.classList.remove('hidden');
  clearInput.focusCalls = 0;
  let esc2Prevented = false;
  clearInput._dispatch('keydown', {
    key: 'Escape',
    preventDefault: () => {
      esc2Prevented = true;
    },
  });
  assert.strictEqual(esc2Prevented, true, 'Second Escape must preventDefault on non-empty input');
  assert.strictEqual(clearInput.value, '', 'Second Escape must clear input.value');
  assert.strictEqual(clearInput.focusCalls, 1, 'Second Escape must keep focus on input');
  assert.strictEqual(
    errMsg.classList.contains('hidden'),
    true,
    'Second Escape must hide #error-message'
  );
  assert.strictEqual(
    clearBtn.classList.contains('hidden'),
    true,
    'Clear button must hide after second Escape'
  );

  // Third Escape on empty input with closed list must NOT call preventDefault (modal passthrough)
  let esc3Prevented = false;
  clearInput._dispatch('keydown', {
    key: 'Escape',
    preventDefault: () => {
      esc3Prevented = true;
    },
  });
  assert.strictEqual(
    esc3Prevented,
    false,
    'Escape on empty input with closed list must not call preventDefault'
  );

  // Disabled and readOnly states hide clear button and block Escape clear
  clearInput.value = 'Messi';
  clearInput.disabled = true;
  clearInput._dispatch('input');
  assert.strictEqual(
    clearBtn.classList.contains('hidden'),
    true,
    'Clear button must be hidden when input.disabled is true'
  );
  let escDisabledPrevented = false;
  clearInput._dispatch('keydown', {
    key: 'Escape',
    preventDefault: () => {
      escDisabledPrevented = true;
    },
  });
  assert.strictEqual(escDisabledPrevented, false, 'Escape must not clear disabled input');
  assert.strictEqual(clearInput.value, 'Messi', 'Disabled input value must remain unchanged');
  clearInput.disabled = false;

  clearInput.readOnly = true;
  clearInput._dispatch('input');
  assert.strictEqual(
    clearBtn.classList.contains('hidden'),
    true,
    'Clear button must be hidden when input.readOnly is true'
  );
  clearInput.readOnly = false;
  clearDropdown.reset();

  // Spanish aria-label on clear button
  global.FootyI18n.setLang('es');
  global.document.documentElement.lang = 'es';
  clearInput.value = 'Messi';
  clearInput._dispatch('input');
  assert.strictEqual(
    clearBtn.getAttribute('aria-label'),
    'Borrar búsqueda',
    'ES clear button aria-label must be "Borrar búsqueda"'
  );
  global.FootyI18n.setLang('en');
  global.document.documentElement.lang = 'en';

  // Re-initialization on the same input does not duplicate the clear button
  const clearBtnCountBefore = clearWrap.children.filter((c) =>
    c.classList.contains('fa-dropdown-clear-btn')
  ).length;
  const reinitDropdown = new FootyUI.FootyDropdown({
    inputId: 'clear-test-input',
    listId: 'clear-test-list',
    data: players,
    labelFn: (p) => p.Name,
    onSelect: () => {},
  });
  const clearBtnCountAfter = clearWrap.children.filter((c) =>
    c.classList.contains('fa-dropdown-clear-btn')
  ).length;
  assert.strictEqual(clearBtnCountBefore, 1);
  assert.strictEqual(
    clearBtnCountAfter,
    1,
    'Re-initializing FootyDropdown on the same input must not duplicate the clear button'
  );
  clearDropdown.destroy();
  reinitDropdown.destroy();

  // Missing parentNode safety: must not throw when input has no parentNode
  const detachedInput = createMockElement('detached-input', 'input');
  const detachedList = createMockElement('detached-list', 'div');
  detachedList.classList.add('hidden');
  assert.strictEqual(detachedInput.parentNode, null, 'Detached input must have null parentNode');
  const detachedDropdown = new FootyUI.FootyDropdown({
    inputId: 'detached-input',
    listId: 'detached-list',
    data: players,
    labelFn: (p) => p.Name,
    onSelect: () => {},
  });
  assert.strictEqual(
    detachedInput.classList.contains('fa-has-clear-btn'),
    false,
    'Detached input without parentNode must not receive .fa-has-clear-btn'
  );
  assert.strictEqual(
    document.getElementById('detached-input-clear-btn'),
    null,
    'Detached input must not mount a clear button'
  );
  detachedInput.value = 'Messi';
  detachedInput._dispatch('input');
  detachedDropdown.reset();
  assert.strictEqual(detachedInput.value, '', 'Detached dropdown reset must work safely');
  detachedDropdown.destroy();

  console.log(
    '✓ Test 12 passed: Inline clear button, two-step Escape reset, disabled/readOnly, EN/ES aria-label, re-init, and detached input safety'
  );

  // =========================================================================
  // Test 13: Pass & Play sticky turn strip offset reservation in ensureInputVisible
  // =========================================================================
  {
    const pnpInput = createMockElement('pnp-sticky-input', 'input');
    const pnpList = createMockElement('pnp-sticky-list', 'div');
    pnpList.classList.add('hidden');
    body.appendChild(pnpInput);
    body.appendChild(pnpList);

    const prevInnerWidth = global.window.innerWidth;
    const prevDataset = global.document.documentElement.dataset;
    global.window.innerWidth = 390;
    global.document.documentElement.dataset = { pnpStickyOffset: '36' };
    mockVisualViewport.height = 460;
    mockVisualViewport.offsetTop = 0;

    // Input sits at top=130, bottom=178. Without sticky offset, maxByTop = 130 - 56 = 74.
    // With stickyOffset=36, maxByTop = 130 - (56 + 36) = 38.
    pnpInput._setRect({ top: 130, bottom: 178, left: 16, right: 374, width: 358, height: 48 });
    scrollByCalls.length = 0;

    const pnpDropdown = new FootyUI.FootyDropdown({
      inputId: 'pnp-sticky-input',
      listId: 'pnp-sticky-list',
      data: players,
      labelFn: (p) => p.Name,
      onSelect: () => {},
    });

    // Place input lower so needed > 38 (e.g., bottom=360 -> spaceBelow=84, needed=136)
    pnpInput._setRect({ top: 130, bottom: 360, left: 16, right: 374, width: 358, height: 48 });
    pnpInput._dispatch('focus');
    assert.strictEqual(scrollByCalls.length, 1, 'ensureInputVisible should scroll once on focus');
    assert.strictEqual(
      scrollByCalls[0].top,
      38,
      'ensureInputVisible must cap scroll by 56 + pnpStickyOffset (130 - 92 = 38)'
    );

    // Clearing pnpStickyOffset restores baseline 56px reservation
    delete global.document.documentElement.dataset.pnpStickyOffset;
    pnpInput._dispatch('blur');
    scrollByCalls.length = 0;
    pnpInput._dispatch('focus');
    assert.strictEqual(scrollByCalls.length, 1);
    assert.strictEqual(
      scrollByCalls[0].top,
      74,
      'Without pnpStickyOffset, ensureInputVisible must use baseline 56px reservation (130 - 56 = 74)'
    );

    pnpDropdown.destroy();
    global.window.innerWidth = prevInnerWidth;
    global.document.documentElement.dataset = prevDataset;
    mockVisualViewport.height = 844;
  }

  console.log('✓ Test 13 passed: ensureInputVisible adds pnpStickyOffset to 56px top reservation');

  // ── Test 14: input._faDropdown instance binding and destroy() teardown ──
  const bindInput = createMockElement('bind-test-input', 'input');
  const bindList = createMockElement('bind-test-list', 'div');
  bindList.classList.add('hidden');
  assert.strictEqual(bindInput._faDropdown, undefined, 'Unbound input must not have _faDropdown');
  const bindDropdown1 = new FootyUI.FootyDropdown({
    inputId: 'bind-test-input',
    listId: 'bind-test-list',
    data: players,
    labelFn: (p) => p.Name,
    onSelect: () => {},
  });
  assert.strictEqual(
    bindInput._faDropdown,
    bindDropdown1,
    'FootyDropdown constructor must bind instance to input._faDropdown'
  );
  bindDropdown1.destroy();
  assert.strictEqual(
    bindInput._faDropdown,
    undefined,
    'FootyDropdown.destroy() must remove input._faDropdown reference'
  );
  assert.strictEqual(
    Object.prototype.hasOwnProperty.call(bindInput, '_faDropdown'),
    false,
    'FootyDropdown.destroy() must delete _faDropdown property from input'
  );

  // Re-init safety: destroying an older instance must not wipe out a newer instance
  const bindDropdownOld = new FootyUI.FootyDropdown({
    inputId: 'bind-test-input',
    listId: 'bind-test-list',
    data: players,
    labelFn: (p) => p.Name,
    onSelect: () => {},
  });
  const bindDropdownNew = new FootyUI.FootyDropdown({
    inputId: 'bind-test-input',
    listId: 'bind-test-list',
    data: players,
    labelFn: (p) => p.Name,
    onSelect: () => {},
  });
  assert.strictEqual(bindInput._faDropdown, bindDropdownNew);
  bindDropdownOld.destroy();
  assert.strictEqual(
    bindInput._faDropdown,
    bindDropdownNew,
    'Destroying superseded dropdown must not clear newer input._faDropdown reference'
  );
  bindDropdownNew.destroy();
  assert.strictEqual(bindInput._faDropdown, undefined);

  console.log('✓ Test 14 passed: input._faDropdown binding, destroy() cleanup, and re-init safety');

  console.log('\n🎉 ALL FOOTYDROPDOWN ENHANCEMENT TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
