const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('=== Testing WAI-ARIA 1.2 Combobox, Labels & Focus Accessibility ===');

function createMockElement(id, tagName = 'div') {
  const classes = new Set();
  const attrs = new Map();
  const children = [];
  const listeners = {};
  let text = '';
  let html = '';

  const el = {
    id,
    tagName: tagName.toUpperCase(),
    children,
    parentNode: null,
    style: {},
    value: '',
    focused: false,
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
      if (html === '') {
        children.length = 0;
      }
    },
    get placeholder() {
      return attrs.get('placeholder') || '';
    },
    set placeholder(val) {
      attrs.set('placeholder', String(val));
    },
    focus: () => {
      el.focused = true;
    },
    scrollIntoView: () => {},
    appendChild: (child) => {
      child.parentNode = el;
      children.push(child);
      if (child.id) mockById.set(child.id, child);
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
    closest: () => null,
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
    _dispatch: (evt, eventObj = {}) => {
      (listeners[evt] || []).forEach((h) => h(eventObj));
    },
  };
  if (id) mockById.set(id, el);
  return el;
}

const mockById = new Map();
const docListeners = {};
let mockAssociatedLabels = new Map();

const body = createMockElement('body', 'body');
global.window = {
  addEventListener: () => {},
  removeEventListener: () => {},
  localStorage: {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  },
  location: {
    hostname: 'localhost',
    search: '',
    pathname: '/games/top_transfers.html',
    href: 'http://localhost:3000/games/top_transfers.html',
  },
};

global.document = {
  readyState: 'complete',
  body,
  getElementById: (id) => mockById.get(id) || null,
  createElement: (tag) => createMockElement('', tag),
  querySelector: (sel) => {
    const m = sel && sel.match(/^label\[for="([^"]+)"\]$/);
    if (m) return mockAssociatedLabels.get(m[1]) || null;
    return null;
  },
  querySelectorAll: (sel) => {
    if (sel === '[data-i18n]') {
      return Array.from(mockById.values()).filter((el) => el.hasAttribute('data-i18n'));
    }
    return [];
  },
  addEventListener: (evt, handler) => {
    if (!docListeners[evt]) docListeners[evt] = [];
    docListeners[evt].push(handler);
  },
  removeEventListener: () => {},
  _dispatch: (evt, eventObj = {}) => {
    (docListeners[evt] || []).forEach((h) => h(eventObj));
  },
};

const rootDir = path.join(__dirname, '..');
const i18nCode = fs.readFileSync(path.join(rootDir, 'games', 'footy-i18n.js'), 'utf8');
eval(i18nCode);
global.FootyI18n = global.window.FootyI18n;

const footyUiCode = fs.readFileSync(path.join(rootDir, 'games', 'footy-ui.js'), 'utf8');
eval(footyUiCode);
const FootyUI = global.window.FootyUI;

async function runTests() {
  // ── Test 1: WAI-ARIA 1.2 Combobox attributes & keyboard navigation ──
  const wrapper = createMockElement('wrapper', 'div');
  const label = createMockElement('guess-label', 'label');
  label.setAttribute('for', 'guess-input');
  label.setAttribute('data-i18n', 'label_guess_player');
  label.textContent = 'Guess player';
  mockAssociatedLabels.set('guess-input', label);

  const input = createMockElement('guess-input', 'input');
  input.setAttribute('placeholder', 'Type and select player name...');
  const list = createMockElement('autocomplete-list', 'div');
  list.classList.add('hidden');
  wrapper.appendChild(label);
  wrapper.appendChild(input);
  wrapper.appendChild(list);
  body.appendChild(wrapper);

  const players = [
    { Name: 'Lionel Messi', Nationality: 'Argentina', Position: 'Attack', MarketValue: 180000000 },
    { Name: 'Junior Messias', Nationality: 'Brazil', Position: 'Attack', MarketValue: 8000000 },
    { Name: 'Rayane Messi', Nationality: 'France', Position: 'Attack', MarketValue: 2000000 },
  ];

  let selected = null;
  const dropdown = new FootyUI.FootyDropdown({
    inputId: 'guess-input',
    listId: 'autocomplete-list',
    data: players,
    labelFn: (p) => p.Name,
    badgeFn: (p) => `${p.Nationality} · ${p.Position}`,
    onSelect: (item) => {
      selected = item;
    },
  });

  assert.strictEqual(input.getAttribute('role'), 'combobox');
  assert.strictEqual(input.getAttribute('aria-autocomplete'), 'list');
  assert.strictEqual(input.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(input.getAttribute('aria-controls'), 'autocomplete-list-listbox');
  assert.strictEqual(
    input.getAttribute('aria-label'),
    null,
    'Should not set aria-label when <label for> exists'
  );
  assert.strictEqual(
    list.getAttribute('role'),
    null,
    'Popup shell #autocomplete-list must not have role="listbox"'
  );

  const listbox = document.getElementById('autocomplete-list-listbox');
  const feedback = document.getElementById('autocomplete-list-feedback');
  assert(listbox, 'Inner listbox container #autocomplete-list-listbox must be created');
  assert(feedback, 'Sibling feedback container #autocomplete-list-feedback must be created');
  assert.strictEqual(
    listbox.parentNode,
    list,
    'Inner listbox must be a direct child of #autocomplete-list'
  );
  assert.strictEqual(
    feedback.parentNode,
    list,
    'Sibling feedback must be a direct child of #autocomplete-list'
  );
  assert.strictEqual(listbox.getAttribute('role'), 'listbox');
  assert.strictEqual(listbox.getAttribute('aria-label'), 'Matching players');
  assert.strictEqual(feedback.classList.contains('fa-dropdown-feedback'), true);
  assert.strictEqual(feedback.classList.contains('hidden'), true);

  const statusEl = document.getElementById('autocomplete-list-status');
  assert(statusEl, 'Status live region must be created');
  assert.strictEqual(statusEl.getAttribute('role'), 'status');
  assert.strictEqual(statusEl.getAttribute('aria-live'), 'polite');
  assert.strictEqual(statusEl.getAttribute('aria-atomic'), 'true');
  assert(statusEl.classList.contains('fa-sr-only'), 'Status live region must be visually hidden');

  // Type "mess"
  input.value = 'mess';
  input._dispatch('input');
  await new Promise((r) => setTimeout(r, 110));

  assert.strictEqual(list.classList.contains('hidden'), false, 'List shell should open on matches');
  assert.strictEqual(
    listbox.classList.contains('hidden'),
    false,
    'Inner listbox should be visible on matches'
  );
  assert.strictEqual(
    feedback.classList.contains('hidden'),
    true,
    'Feedback container should remain hidden on online matches'
  );
  assert.strictEqual(input.getAttribute('aria-expanded'), 'true');
  assert.strictEqual(listbox.children.length, 3);
  listbox.children.forEach((row, idx) => {
    assert.strictEqual(row.id, `autocomplete-list-row-${idx}`);
    assert.strictEqual(row.getAttribute('role'), 'option');
    assert.strictEqual(row.getAttribute('aria-selected'), 'false');
  });

  // Wait for debounced status announcement
  await new Promise((r) => setTimeout(r, 270));
  assert.strictEqual(statusEl.textContent, '3 results available');

  // ArrowDown -> row 0
  input._dispatch('keydown', { key: 'ArrowDown', preventDefault: () => {} });
  assert.strictEqual(input.getAttribute('aria-activedescendant'), 'autocomplete-list-row-0');
  assert.strictEqual(listbox.children[0].getAttribute('aria-selected'), 'true');
  assert.strictEqual(listbox.children[1].getAttribute('aria-selected'), 'false');

  // ArrowDown -> row 1
  input._dispatch('keydown', { key: 'ArrowDown', preventDefault: () => {} });
  assert.strictEqual(input.getAttribute('aria-activedescendant'), 'autocomplete-list-row-1');
  assert.strictEqual(listbox.children[0].getAttribute('aria-selected'), 'false');
  assert.strictEqual(listbox.children[1].getAttribute('aria-selected'), 'true');

  // ArrowUp -> back to row 0
  input._dispatch('keydown', { key: 'ArrowUp', preventDefault: () => {} });
  assert.strictEqual(input.getAttribute('aria-activedescendant'), 'autocomplete-list-row-0');
  assert.strictEqual(listbox.children[0].getAttribute('aria-selected'), 'true');

  // Escape closes list, inner listbox, and feedback, and clears aria-activedescendant
  input._dispatch('keydown', { key: 'Escape', preventDefault: () => {} });
  assert.strictEqual(list.classList.contains('hidden'), true);
  assert.strictEqual(listbox.classList.contains('hidden'), true);
  assert.strictEqual(feedback.classList.contains('hidden'), true);
  assert.strictEqual(input.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(input.getAttribute('aria-activedescendant'), null);

  // Re-open and select via Enter
  input.value = 'mess';
  input._dispatch('input');
  await new Promise((r) => setTimeout(r, 110));
  input._dispatch('keydown', { key: 'ArrowDown', preventDefault: () => {} });
  input._dispatch('keydown', {
    key: 'Enter',
    preventDefault: () => {},
    stopImmediatePropagation: () => {},
  });
  assert.strictEqual(selected.Name, 'Lionel Messi');
  assert.strictEqual(input.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(input.getAttribute('aria-activedescendant'), null);
  assert.strictEqual(input.focused, true);

  // Re-open and close via outside click
  input.value = 'mess';
  input._dispatch('input');
  await new Promise((r) => setTimeout(r, 110));
  assert.strictEqual(input.getAttribute('aria-expanded'), 'true');
  document._dispatch('click', { target: body });
  assert.strictEqual(input.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(input.getAttribute('aria-activedescendant'), null);

  // Reset clears input and aria state
  input.value = 'mess';
  input._dispatch('input');
  await new Promise((r) => setTimeout(r, 110));
  dropdown.reset();
  assert.strictEqual(input.value, '');
  assert.strictEqual(input.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(input.getAttribute('aria-activedescendant'), null);
  console.log(
    '✓ Test 1 passed: WAI-ARIA 1.2 combobox attributes, keyboard navigation, and live status announcements'
  );

  // ── Test 2: ARIA14 fallback on legacy page without <label for> & Spanish localization ──
  global.FootyI18n.setLang('es');
  global.FootyI18n.applyTranslations(document);
  assert.strictEqual(
    label.textContent,
    'Adivinar jugador',
    'data-i18n should localize label in Spanish'
  );

  const legacyInput = createMockElement('legacy-club-input', 'input');
  legacyInput.setAttribute('placeholder', 'Type club name...');
  const legacyList = createMockElement('legacy-club-list', 'div');
  legacyList.classList.add('hidden');
  new FootyUI.FootyDropdown({
    inputId: 'legacy-club-input',
    listId: 'legacy-club-list',
    data: [{ name: 'Arsenal' }],
    labelFn: (c) => c.name,
  });
  assert.strictEqual(
    legacyInput.getAttribute('aria-label'),
    'Type club name',
    'ARIA14 fallback should populate aria-label from placeholder'
  );
  const legacyListbox = document.getElementById('legacy-club-list-listbox');
  assert(legacyListbox, 'Legacy club inner listbox must be created');
  assert.strictEqual(
    legacyListbox.getAttribute('aria-label'),
    'Clubes coincidentes',
    'Listbox aria-label should be localized in Spanish'
  );
  global.FootyI18n.setLang('en');
  console.log('✓ Test 2 passed: ARIA14 fallback and Spanish i18n localization');

  // ── Test 3: Feedback modal labels ──
  assert(
    footyUiCode.includes('<label for="fa-feedback-category"'),
    'Feedback category label must have for="fa-feedback-category"'
  );
  assert(
    footyUiCode.includes('<label for="fa-feedback-message"'),
    'Feedback message label must have for="fa-feedback-message"'
  );
  assert(
    footyUiCode.includes('<label for="fa-feedback-email"'),
    'Feedback email label must have for="fa-feedback-email"'
  );
  console.log('✓ Test 3 passed: Feedback modal labels are programmatically associated');

  // ── Test 4: All 10 game templates have <label for="guess-input"> and no focus:outline-none / focus:ring-0 on #guess-input ──
  const expectedTemplates = [
    'top_transfers_template.html',
    'top_scorers_template.html',
    'transfer_destination_template.html',
    'this_and_that_template.html',
    'passport_fc_template.html',
    'player_chain_template.html',
    'club_connect_template.html',
    'played_with_template.html',
    'anyone_but_template.html',
    'linem_up_template.html',
  ];

  const top10EngineCode = fs.readFileSync(
    path.join(rootDir, 'games', 'footy-top10-engine.js'),
    'utf8'
  );
  const dropdownSrcCode = fs.readFileSync(
    path.join(rootDir, 'src', 'footy-ui', 'js', 'dropdown.js'),
    'utf8'
  );
  assert(
    dropdownSrcCode.includes('hasFetchError') && dropdownSrcCode.includes('reportCatalogError'),
    'src/footy-ui/js/dropdown.js must check hasFetchError() inside reportCatalogError()'
  );
  assert(
    top10EngineCode.includes('reportCatalogError') || top10EngineCode.includes('hasFetchError'),
    'games/footy-top10-engine.js submit handler must delegate to FootyUI.reportCatalogError() or check hasFetchError()'
  );
  const top10Templates = new Set(['top_transfers_template.html', 'top_scorers_template.html']);

  for (const file of expectedTemplates) {
    const html = fs.readFileSync(path.join(rootDir, 'templates', file), 'utf8');
    assert(
      /<label\b[^>]*\bfor="guess-input"/.test(html),
      `${file} must have <label for="guess-input">`
    );
    const inputMatch = html.match(/<input\b[^>]*\bid="guess-input"[^>]*>/);
    assert(inputMatch, `${file} must have <input id="guess-input">`);
    const inputTag = inputMatch[0];
    assert(
      !inputTag.includes('focus:outline-none'),
      `${file} #guess-input must not contain focus:outline-none`
    );
    assert(
      !inputTag.includes('focus:ring-0'),
      `${file} #guess-input must not contain focus:ring-0`
    );
    const gameId = file.replace('_template.html', '');
    const engineCode = fs.readFileSync(
      path.join(rootDir, 'src', 'engines', `${gameId}.js`),
      'utf8'
    );
    assert(
      html.includes(`engines/${gameId}.min.js?v=`),
      `${file} must load versioned engines/${gameId}.min.js`
    );
    if (top10Templates.has(file)) {
      assert(
        html.includes('footy-top10-engine.min.js') && engineCode.includes('FootyTop10.init('),
        `${file} must load footy-top10-engine.min.js and its engine must call FootyTop10.init()`
      );
    } else {
      assert(
        engineCode.includes('reportCatalogError') || engineCode.includes('hasFetchError'),
        `${file} engine submit handler must delegate to FootyUI.reportCatalogError() or check hasFetchError()`
      );
    }
  }
  console.log(
    '✓ Test 4 passed: All 10 game templates expose <label for="guess-input">, preserve focus outlines, and check hasFetchError()'
  );

  // ── Test 5: footy-ui.css, footy-gameplay-deferred.css & feedback-modal.css focus-visible styles ──
  const css = fs.readFileSync(path.join(rootDir, 'games', 'footy-ui.css'), 'utf8');
  const gameplayDeferredCss = fs.readFileSync(
    path.join(rootDir, 'games', 'footy-gameplay-deferred.css'),
    'utf8'
  );
  const feedbackModalCss = fs.readFileSync(
    path.join(rootDir, 'src', 'footy-ui', 'css', 'feedback-modal.css'),
    'utf8'
  );
  assert(
    css.includes('#guess-input:focus-visible'),
    'footy-ui.css must style #guess-input:focus-visible'
  );
  assert(
    feedbackModalCss.includes('.fa-feedback-input:focus-visible'),
    'feedback-modal.css must style .fa-feedback-input:focus-visible'
  );
  assert(
    gameplayDeferredCss.includes('.fa-dropdown-retry-btn:focus-visible'),
    'footy-gameplay-deferred.css must style .fa-dropdown-retry-btn:focus-visible'
  );
  const feedbackBaseBlock = feedbackModalCss.match(/\.fa-feedback-input\s*\{[^}]*\}/);
  assert(
    feedbackBaseBlock && !/transition\s*:\s*all\b/.test(feedbackBaseBlock[0]),
    '.fa-feedback-input must not use transition: all (which delays outline/box-shadow)'
  );
  const feedbackFocusMatch = feedbackModalCss.match(/\.fa-feedback-input:focus\s*\{[^}]*\}/);
  assert(
    feedbackFocusMatch && !feedbackFocusMatch[0].includes('outline: none'),
    '.fa-feedback-input:focus must not suppress outline'
  );
  const feedbackFocusVisibleMatch = feedbackModalCss.match(
    /\.fa-feedback-input:focus-visible\s*\{[^}]*\}/
  );
  assert(
    feedbackFocusVisibleMatch,
    'feedback-modal.css must define a .fa-feedback-input:focus-visible rule block'
  );
  assert(
    feedbackFocusVisibleMatch.index > feedbackFocusMatch.index,
    '.fa-feedback-input:focus-visible must appear after .fa-feedback-input:focus so equal-specificity :focus rules cannot override it'
  );
  assert(
    feedbackFocusVisibleMatch[0].includes('outline: 2px solid'),
    '.fa-feedback-input:focus-visible must set a 2px solid outline'
  );
  assert(
    feedbackFocusVisibleMatch[0].includes('outline-offset: 2px'),
    '.fa-feedback-input:focus-visible must set outline-offset: 2px'
  );
  assert(
    feedbackFocusVisibleMatch[0].includes('0 0 0 2px var(--fa-focus-ring-inner)'),
    '.fa-feedback-input:focus-visible must include the inner box-shadow contrast ring token'
  );
  const darkFeedbackFocusVisibleMatch = feedbackModalCss.match(
    /:root\[data-theme='dark'\]\s+\.fa-feedback-input:focus-visible\s*\{[^}]*\}/
  );
  assert(
    darkFeedbackFocusVisibleMatch && darkFeedbackFocusVisibleMatch[0].includes('0 0 0 2px #0b0d0e'),
    ":root[data-theme='dark'] .fa-feedback-input:focus-visible must include the dark inner box-shadow contrast ring"
  );
  for (const tag of ['input', 'select', 'textarea']) {
    assert(
      feedbackModalCss.includes(`${tag}.fa-feedback-input:focus-visible`),
      `feedback-modal.css must include ${tag}.fa-feedback-input:focus-visible to outrank @tailwindcss/forms [type="email"]:focus`
    );
  }
  const activeRowBlock = gameplayDeferredCss.match(/\.fa-dropdown-row\.fa-active\s*\{[^}]*\}/);
  assert(
    activeRowBlock && activeRowBlock[0].includes('border-left'),
    '.fa-dropdown-row.fa-active must define a left accent border'
  );
  console.log(
    '✓ Test 5 passed: footy-ui.css defines :focus-visible outlines and active option styling'
  );

  // ── Test 6: Offline catalog fetch error ARIA announcements & Retry keyboard handling ──
  const prevFetch = global.fetch;
  global.fetch = async () => {
    throw new Error('Network down');
  };
  FootyUI.FootyCatalog.clearCache();

  const errInput = createMockElement('offline-input', 'input');
  errInput.setAttribute('placeholder', 'Type and select player name...');
  const errList = createMockElement('offline-list', 'div');
  errList.classList.add('hidden');
  body.appendChild(errInput);
  body.appendChild(errList);

  const errDropdown = new FootyUI.FootyDropdown({
    catalogType: 'players',
    inputId: 'offline-input',
    listId: 'offline-list',
    data: [],
    labelFn: (p) => p.Name,
  });

  const errListbox = document.getElementById('offline-list-listbox');
  const errFeedback = document.getElementById('offline-list-feedback');
  assert(
    errListbox && errListbox.getAttribute('role') === 'listbox',
    'Offline dropdown must create inner role="listbox"'
  );
  assert(
    errFeedback && errFeedback.classList.contains('fa-dropdown-feedback'),
    'Offline dropdown must create sibling feedback container'
  );
  assert.strictEqual(errInput.getAttribute('aria-controls'), 'offline-list-listbox');
  assert.strictEqual(
    errList.getAttribute('role'),
    null,
    'Offline popup shell must not have role="listbox"'
  );

  // Helper: every direct child of [role="listbox"] must have role="option"
  const assertListboxOnlyOptions = (lb, label) => {
    lb.children.forEach((child, idx) => {
      assert.strictEqual(
        child.getAttribute('role'),
        'option',
        `${label}: child #${idx} of [role="listbox"] must have role="option", got "${child.getAttribute('role')}"`
      );
    });
  };

  errInput.value = 'Bellingham';
  errInput._dispatch('input');
  await new Promise((r) => setTimeout(r, 210));

  assert.strictEqual(
    errDropdown.hasFetchError(),
    true,
    'Offline dropdown must report hasFetchError() === true'
  );
  assert.strictEqual(
    errList.classList.contains('hidden'),
    false,
    'Offline dropdown shell must stay open'
  );
  assert.strictEqual(
    errListbox.classList.contains('hidden'),
    true,
    'Inner listbox must remain hidden on empty offline error'
  );
  assert.strictEqual(
    errListbox.children.length,
    0,
    'Inner listbox must remain empty on empty offline error'
  );
  assertListboxOnlyOptions(errListbox, 'empty-offline');
  assert.strictEqual(
    errFeedback.classList.contains('hidden'),
    false,
    'Sibling feedback container must be visible on empty offline error'
  );
  assert.strictEqual(
    errInput.getAttribute('aria-expanded'),
    'false',
    'aria-expanded must be false when only empty inline error is shown'
  );
  const errRow = errFeedback.children.find(
    (c) => c.getAttribute('data-fa-dropdown-error') === 'empty'
  );
  assert(errRow, 'Offline dropdown must render inline error container inside sibling feedback');
  const retryBtn = errRow.children.find((c) => c.tagName === 'BUTTON');
  assert(
    retryBtn && retryBtn.getAttribute('type') === 'button',
    'Retry control must be a native <button type="button">'
  );

  await new Promise((r) => setTimeout(r, 270));
  const offlineStatus = document.getElementById('offline-list-status');
  assert(offlineStatus, 'Polite status region must exist for offline dropdown');
  assert.strictEqual(
    offlineStatus.textContent,
    'Could not load player list. Check your connection.'
  );

  // Tab on input while error row is open must NOT hide the dropdown so focus can reach Retry button
  errInput._dispatch('keydown', { key: 'Tab', preventDefault: () => {} });
  assert.strictEqual(
    errList.classList.contains('hidden'),
    false,
    'Tab must keep error dropdown open so Retry button is focusable'
  );

  // Escape on Retry button closes list, hides both children, and returns focus to input
  errInput.focused = false;
  retryBtn._dispatch('keydown', { key: 'Escape', preventDefault: () => {} });
  assert.strictEqual(
    errList.classList.contains('hidden'),
    true,
    'Escape on Retry button must close dropdown'
  );
  assert.strictEqual(
    errListbox.classList.contains('hidden'),
    true,
    'Escape must hide inner listbox'
  );
  assert.strictEqual(
    errFeedback.classList.contains('hidden'),
    true,
    'Escape must hide sibling feedback container'
  );
  assert.strictEqual(
    errInput.getAttribute('aria-expanded'),
    'false',
    'aria-expanded must become false after Escape'
  );
  assert.strictEqual(errInput.focused, true, 'Escape on Retry button must return focus to input');

  // Delayed loading state renders role="status" inside sibling feedback, keeping listbox hidden and aria-expanded="false"
  let resolveSlowFetch;
  global.fetch = () =>
    new Promise((_, reject) => {
      resolveSlowFetch = () => reject(new Error('Slow network failed'));
    });
  FootyUI.FootyCatalog.clearCache();
  errInput.value = 'Pedri';
  errInput._dispatch('input');
  await new Promise((r) => setTimeout(r, 320));
  assert.strictEqual(
    errList.classList.contains('hidden'),
    false,
    'Popup shell must open for loading indicator'
  );
  assert.strictEqual(
    errListbox.classList.contains('hidden'),
    true,
    'Inner listbox must remain hidden during loading'
  );
  assert.strictEqual(
    errListbox.children.length,
    0,
    'Inner listbox must contain zero children during loading'
  );
  assertListboxOnlyOptions(errListbox, 'loading');
  assert.strictEqual(
    errFeedback.classList.contains('hidden'),
    false,
    'Sibling feedback must be visible during loading'
  );
  const loadingRow = errFeedback.children.find((c) => c.classList.contains('fa-dropdown-loading'));
  assert(
    loadingRow && loadingRow.getAttribute('role') === 'status',
    'Loading indicator with role="status" must render inside sibling feedback'
  );
  assert.strictEqual(
    errInput.getAttribute('aria-expanded'),
    'false',
    'aria-expanded must remain false during loading'
  );
  resolveSlowFetch();
  await new Promise((r) => setTimeout(r, 50));

  // Partial offline state with cached seed + local data: options in listbox, compact Retry footer in sibling feedback
  global.fetch = async (url) => {
    if (String(url).includes('/_seed.json')) {
      return {
        ok: true,
        status: 200,
        json: async () => [['Lionel Messi', 'Argentina', 'Attack', 100000000, 28003]],
      };
    }
    throw new Error('Network down');
  };
  FootyUI.FootyCatalog.clearCache();
  errDropdown.setData([
    { Name: 'Toni Kroos', Nationality: 'Germany', Position: 'Midfield', MarketValue: 80000000 },
  ]);
  errInput.value = 'Kroos';
  errInput._dispatch('input');
  await new Promise((r) => setTimeout(r, 210));
  assert.strictEqual(
    errList.classList.contains('hidden'),
    false,
    'Partial offline popup shell must open'
  );
  assert.strictEqual(
    errListbox.classList.contains('hidden'),
    false,
    'Inner listbox must be visible for partial offline matches'
  );
  assert.strictEqual(
    errListbox.children.length,
    1,
    'Inner listbox must contain only matching options'
  );
  assertListboxOnlyOptions(errListbox, 'partial-offline');
  assert.strictEqual(
    errFeedback.classList.contains('hidden'),
    false,
    'Sibling feedback must be visible for partial offline footer'
  );
  assert(
    errFeedback.children.some((c) => c.getAttribute('data-fa-dropdown-error') === 'partial'),
    'Sibling feedback must contain partial offline footer'
  );
  assert.strictEqual(
    errInput.getAttribute('aria-expanded'),
    'true',
    'aria-expanded must be true when partial offline options are visible'
  );
  errDropdown.setData([]);

  // Spanish localization of error announcement
  global.FootyI18n.setLang('es');
  errInput.value = 'Zidane';
  errInput._dispatch('input');
  await new Promise((r) => setTimeout(r, 210));
  await new Promise((r) => setTimeout(r, 270));
  assert.strictEqual(
    offlineStatus.textContent,
    'No se pudo cargar la lista de jugadores. Comprueba tu conexión.'
  );
  global.FootyI18n.setLang('en');
  global.fetch = prevFetch;
  console.log(
    '✓ Test 6 passed: Offline dropdown error ARIA announcements, loading/partial-offline split, Spanish localization, and keyboard navigation'
  );

  console.log('\n✅ All combobox accessibility tests PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
