'use strict';

const assert = require('node:assert/strict');
const microTrivia = require('../games/entity-micro-trivia.js');

const SAMPLE_ANSWERS = [
  { n: 'Jude Bellingham', h: 'Real Madrid', a: ['Bellingham'] },
  { n: 'Zinédine Zidane', h: 'France', a: ['Zidane', 'Zizou'] },
  { n: 'Kaká', h: 'Brazil', a: ['Kaka', 'Ricardo Izecson'] },
  { n: 'Kylian Mbappé', h: 'France', a: ['Mbappe'] },
  { n: 'Luka Modrić', h: 'Croatia', a: ['Modric'] },
  { n: 'Cristiano Ronaldo', h: 'Portugal', a: ['CR7', 'Ronaldo'] },
];

const entries = microTrivia.buildPoolEntries({ answers: SAMPLE_ANSWERS });

// 1. Normalization handles accents, diacritics, and special letters
assert.equal(microTrivia.normalizeText('Zinédine Zidane'), 'zinedine zidane');
assert.equal(microTrivia.normalizeText('Kylian Mbappé'), 'kylian mbappe');
assert.equal(microTrivia.normalizeText('Luka Modrić'), 'luka modric');
assert.equal(microTrivia.normalizeText('Kaká'), 'kaka');
assert.equal(microTrivia.normalizeText('Ødegaard'), 'odegaard');

// 2. Fuzzy matching handles accents, aliases, and typos (fuzzyStrictThreshold = 5)
const accentMatches = microTrivia.matchPlayers(entries, 'mbappe');
assert.equal(accentMatches.length, 1);
assert.equal(accentMatches[0].name, 'Kylian Mbappé');

const aliasMatches = microTrivia.matchPlayers(entries, 'zizou');
assert.equal(aliasMatches.length, 1);
assert.equal(aliasMatches[0].name, 'Zinédine Zidane');

const typoMatches = microTrivia.matchPlayers(entries, 'Belingham');
assert.ok(typoMatches.length >= 1, 'Expected typo "Belingham" to match Jude Bellingham');
assert.equal(typoMatches[0].name, 'Jude Bellingham');

// Short gibberish queries must not fuzzy-match unrelated names
const shortTypoMatches = microTrivia.matchPlayers(entries, 'zxzx');
assert.equal(shortTypoMatches.length, 0);

// 3. Edit distance handles single-character typos, transpositions, and exact matches
assert.equal(microTrivia.editDistance('belingham', 'bellingham'), 1);
assert.equal(microTrivia.editDistance('modric', 'modirc'), 2);
assert.equal(microTrivia.editDistance('zidane', 'zidane'), 0);

// 4. Widget and table filter APIs are exported
assert.equal(typeof microTrivia.mountWidget, 'function');
assert.equal(typeof microTrivia.initHonoursTableFilter, 'function');

// 5. Honours table filter toggles hover utility classes and font-bold symmetrically
function createMockElement({ attrs = {}, classes = [] } = {}) {
  const attrMap = new Map(Object.entries(attrs));
  const classSet = new Set(classes);
  const listeners = new Map();
  return {
    textContent: '',
    getAttribute(name) {
      return attrMap.has(name) ? attrMap.get(name) : null;
    },
    setAttribute(name, value) {
      attrMap.set(name, String(value));
    },
    addEventListener(event, handler) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(handler);
    },
    click() {
      for (const handler of listeners.get('click') || []) {
        handler();
      }
    },
    classList: {
      toggle(cls, force) {
        if (force === undefined) {
          if (classSet.has(cls)) {
            classSet.delete(cls);
            return false;
          }
          classSet.add(cls);
          return true;
        }
        if (force) {
          classSet.add(cls);
          return true;
        }
        classSet.delete(cls);
        return false;
      },
      contains(cls) {
        return classSet.has(cls);
      },
    },
  };
}

function assertChipState(btn, expectedActive, label) {
  assert.equal(
    btn.getAttribute('aria-pressed'),
    expectedActive ? 'true' : 'false',
    `${label}: aria-pressed`
  );
  for (const cls of ['bg-accent', 'text-black', 'border-accent', 'font-bold']) {
    assert.equal(
      btn.classList.contains(cls),
      expectedActive,
      `${label}: expected ${cls}=${expectedActive}`
    );
  }
  for (const cls of [
    'bg-surface-container',
    'text-on-surface-variant',
    'border-white/10',
    'hover:text-on-background',
    'hover:border-white/25',
  ]) {
    assert.equal(
      btn.classList.contains(cls),
      !expectedActive,
      `${label}: expected ${cls}=${!expectedActive}`
    );
  }
}

const allBtn = createMockElement({
  attrs: { 'data-filter-nation': 'ALL', 'aria-pressed': 'true' },
  classes: ['bg-accent', 'text-black', 'border-accent', 'font-bold'],
});
const germanyBtn = createMockElement({
  attrs: { 'data-filter-nation': 'Germany', 'aria-pressed': 'false' },
  classes: [
    'bg-surface-container',
    'text-on-surface-variant',
    'border-white/10',
    'hover:text-on-background',
    'hover:border-white/25',
  ],
});
const spainBtn = createMockElement({
  attrs: { 'data-filter-nation': 'Spain', 'aria-pressed': 'false' },
  classes: [
    'bg-surface-container',
    'text-on-surface-variant',
    'border-white/10',
    'hover:text-on-background',
    'hover:border-white/25',
  ],
});
const rows = [
  createMockElement({ attrs: { 'data-nation': 'Germany' } }),
  createMockElement({ attrs: { 'data-nation': 'Germany' } }),
  createMockElement({ attrs: { 'data-nation': 'Spain' } }),
];
const countEl = createMockElement();
countEl.textContent = '3';

const mockGroup = {
  getAttribute(name) {
    return name === 'data-honours-filters' ? 'wc-winners' : null;
  },
  querySelectorAll(selector) {
    return selector === 'button[data-filter-nation]' ? [allBtn, germanyBtn, spainBtn] : [];
  },
};
const mockTbody = {
  querySelectorAll(selector) {
    return selector === 'tr[data-nation]' ? rows : [];
  },
};
const mockDoc = {
  querySelectorAll(selector) {
    return selector === '[data-honours-filters]' ? [mockGroup] : [];
  },
  querySelector(selector) {
    if (selector === '[data-honours-tbody="wc-winners"]') return mockTbody;
    if (selector === '[data-honours-count="wc-winners"]') return countEl;
    return null;
  },
};

microTrivia.initHonoursTableFilter(mockDoc);

// Click a nationality chip: Germany becomes active, drops hover classes, gains font-bold
germanyBtn.click();
assertChipState(germanyBtn, true, 'Germany after clicking Germany');
assertChipState(allBtn, false, 'ALL after clicking Germany');
assertChipState(spainBtn, false, 'Spain after clicking Germany');
assert.equal(countEl.textContent, '2');
assert.equal(rows[0].classList.contains('hidden'), false);
assert.equal(rows[1].classList.contains('hidden'), false);
assert.equal(rows[2].classList.contains('hidden'), true);

// Click back to ALL: ALL becomes active again, Germany regains hover classes and drops font-bold
allBtn.click();
assertChipState(allBtn, true, 'ALL after clicking ALL');
assertChipState(germanyBtn, false, 'Germany after clicking ALL');
assertChipState(spainBtn, false, 'Spain after clicking ALL');
assert.equal(countEl.textContent, '3');
assert.equal(rows[0].classList.contains('hidden'), false);
assert.equal(rows[1].classList.contains('hidden'), false);
assert.equal(rows[2].classList.contains('hidden'), false);

// 6. DOM tests for mountWidget() keyboard tab order and round-end focus management
function createMockWidgetEnv(options = {}) {
  const {
    answers = SAMPLE_ANSWERS,
    targetCount = 5,
    includeResetBtn = true,
    throwOnPreventScroll = false,
  } = options;

  function createClassList(initial = []) {
    const classes = new Set(initial);
    return {
      add(...names) {
        names.forEach((n) => classes.add(n));
      },
      remove(...names) {
        names.forEach((n) => classes.delete(n));
      },
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) {
            classes.delete(name);
            return false;
          }
          classes.add(name);
          return true;
        }
        if (force) classes.add(name);
        else classes.delete(name);
        return Boolean(force);
      },
      contains(name) {
        return classes.has(name);
      },
    };
  }

  let doc;

  function createEl(tagName, attrs = {}, initialClasses = []) {
    const attrMap = new Map(Object.entries(attrs));
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: String(tagName || 'div').toUpperCase(),
      id: attrs.id || '',
      type: attrs.type || '',
      value: '',
      disabled: false,
      textContent: '',
      className: initialClasses.join(' '),
      classList: createClassList(initialClasses),
      style: {},
      children,
      parentNode: null,
      focusCalls: [],
      setAttribute(name, val) {
        const strVal = String(val);
        attrMap.set(name, strVal);
        if (name === 'id') el.id = strVal;
      },
      getAttribute(name) {
        return attrMap.has(name) ? attrMap.get(name) : null;
      },
      hasAttribute(name) {
        return attrMap.has(name);
      },
      removeAttribute(name) {
        attrMap.delete(name);
      },
      appendChild(child) {
        child.parentNode = el;
        children.push(child);
        return child;
      },
      contains(target) {
        if (!target) return false;
        let cur = target;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(event) {
        const ev = Object.assign(
          {
            defaultPrevented: false,
            preventDefault() {
              this.defaultPrevented = true;
            },
            target: el,
          },
          event
        );
        const fns = listeners.get(ev.type) || [];
        fns.forEach((fn) => fn(ev));
        return ev;
      },
      focus(focusOpts) {
        el.focusCalls.push(focusOpts);
        if (throwOnPreventScroll && focusOpts && typeof focusOpts === 'object') {
          throw new TypeError('preventScroll not supported');
        }
        doc.activeElement = el;
      },
      click() {
        return el.dispatchEvent({ type: 'click' });
      },
      querySelector(selector) {
        return el.querySelectorAll(selector)[0] || null;
      },
      querySelectorAll(selector) {
        const matches = [];
        const visit = (node) => {
          for (const child of node.children) {
            if (matchesSelector(child, selector)) matches.push(child);
            visit(child);
          }
        };
        visit(el);
        return matches;
      },
    };

    Object.defineProperty(el, 'innerHTML', {
      get() {
        return '';
      },
      set(val) {
        if (val === '') {
          children.forEach((c) => {
            c.parentNode = null;
          });
          children.length = 0;
        }
      },
    });

    return el;
  }

  function matchesSelector(el, selector) {
    if (selector === 'a[href]') {
      return el.tagName === 'A' && el.hasAttribute('href');
    }
    const attrEqMatch = /^\[([^=\]]+)="([^"]+)"\]$/.exec(selector);
    if (attrEqMatch) {
      return el.getAttribute(attrEqMatch[1]) === attrEqMatch[2];
    }
    const attrPresenceMatch = /^\[([^=\]]+)\]$/.exec(selector);
    if (attrPresenceMatch) {
      return el.hasAttribute(attrPresenceMatch[1]);
    }
    return false;
  }

  const root = createEl('section', { id: 'fa-entity-micro-trivia' });
  const dataEl = createEl('script', { id: 'fa-entity-micro-trivia-data' });
  dataEl.textContent = JSON.stringify({
    lang: 'en',
    entityType: 'club',
    entitySlug: 'test-club',
    targetCount,
    answers,
  });

  const inputEl = createEl('input', {
    id: 'fa-mt-input',
    'data-mt-input': '',
    role: 'combobox',
    'aria-expanded': 'false',
    'aria-controls': 'fa-mt-list',
  });
  const listEl = createEl('div', { id: 'fa-mt-list', 'data-mt-list': '', role: 'listbox' }, [
    'hidden',
  ]);
  const submitBtn = createEl('button', { type: 'button', 'data-mt-submit': '' });
  const revealBtn = createEl('button', { type: 'button', 'data-mt-reveal': '' });
  const resetBtn = includeResetBtn
    ? createEl('button', { type: 'button', 'data-mt-reset': '' }, ['hidden'])
    : null;
  const progressFill = createEl('div', { 'data-mt-progress-fill': '' });
  const progressLabel = createEl('span', { 'data-mt-progress-label': '' });
  const slotsEl = createEl('div', { 'data-mt-slots': '' });
  const feedbackEl = createEl('div', { 'data-mt-feedback': '', role: 'status' }, ['sr-only']);
  const completionEl = createEl('div', { 'data-mt-completion': '' }, ['hidden']);
  const completionTitle = createEl('div', { 'data-mt-completion-title': '' });
  const completionSub = createEl('p', { 'data-mt-completion-sub': '' });
  const completionLink = createEl('a', { href: '/leagues/la-liga/top-transfers/' });
  completionEl.appendChild(completionTitle);
  completionEl.appendChild(completionSub);
  completionEl.appendChild(completionLink);

  root.appendChild(inputEl);
  root.appendChild(listEl);
  root.appendChild(submitBtn);
  root.appendChild(revealBtn);
  if (resetBtn) root.appendChild(resetBtn);
  root.appendChild(progressFill);
  root.appendChild(progressLabel);
  root.appendChild(slotsEl);
  root.appendChild(feedbackEl);
  root.appendChild(completionEl);
  root.appendChild(dataEl);

  const outsideBtn = createEl('button', { id: 'outside-control', type: 'button' });

  const docListeners = new Map();
  doc = {
    activeElement: null,
    getElementById(id) {
      if (id === 'fa-entity-micro-trivia') return root;
      if (id === 'fa-entity-micro-trivia-data') return dataEl;
      return null;
    },
    createElement(tag) {
      return createEl(tag);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      const fns = docListeners.get(event.type) || [];
      fns.forEach((fn) => fn(event));
    },
    querySelectorAll() {
      return [];
    },
  };

  const trackedEvents = [];
  const win = {
    FootyUI: {
      trackEvent(name, payload) {
        trackedEvents.push({ name, payload });
      },
    },
  };

  const widget = microTrivia.mountWidget(doc, win);
  assert.ok(widget, 'Expected mountWidget() to return widget API');

  return {
    doc,
    win,
    root,
    inputEl,
    listEl,
    submitBtn,
    revealBtn,
    resetBtn,
    completionEl,
    completionLink,
    outsideBtn,
    trackedEvents,
    widget,
  };
}

// 6a. Fallback dropdown options render with tabindex="-1" and Tab closes dropdown without preventDefault()
{
  const env = createMockWidgetEnv();
  env.inputEl.focus();
  env.inputEl.value = 'zi';
  env.inputEl.dispatchEvent({ type: 'input' });

  const opts = env.listEl.querySelectorAll('[role="option"]');
  assert.ok(opts.length >= 1, 'Expected fallback dropdown options to render');
  assert.equal(env.listEl.classList.contains('hidden'), false);
  assert.equal(env.inputEl.getAttribute('aria-expanded'), 'true');
  opts.forEach((opt) => {
    assert.equal(opt.getAttribute('tabindex'), '-1');
    assert.equal(opt.getAttribute('role'), 'option');
    assert.equal(opt.getAttribute('aria-selected'), 'false');
  });

  // ArrowDown activates first option via aria-activedescendant
  const arrowEv = env.inputEl.dispatchEvent({ type: 'keydown', key: 'ArrowDown' });
  assert.equal(arrowEv.defaultPrevented, true);
  assert.equal(env.inputEl.getAttribute('aria-activedescendant'), 'fa-mt-opt-0');

  // Tab closes dropdown and does NOT call preventDefault()
  const tabEv = env.inputEl.dispatchEvent({ type: 'keydown', key: 'Tab' });
  assert.equal(tabEv.defaultPrevented, false);
  assert.equal(env.listEl.classList.contains('hidden'), true);
  assert.equal(env.inputEl.getAttribute('aria-expanded'), 'false');
  assert.equal(env.inputEl.getAttribute('aria-activedescendant'), null);
}

// 6b. Completing 5 answers while focus is inside root moves focus to resetBtn, and reset returns focus to inputEl
{
  const env = createMockWidgetEnv();
  env.inputEl.focus();
  for (let i = 0; i < 5; i += 1) {
    env.inputEl.value = SAMPLE_ANSWERS[i].n;
    const enterEv = env.inputEl.dispatchEvent({ type: 'keydown', key: 'Enter' });
    assert.equal(enterEv.defaultPrevented, true);
  }
  assert.equal(env.widget.isFinished(), true);
  assert.equal(env.inputEl.disabled, true);
  assert.equal(env.revealBtn.classList.contains('hidden'), true);
  assert.equal(env.resetBtn.classList.contains('hidden'), false);
  assert.equal(env.doc.activeElement, env.resetBtn);
  assert.deepEqual(env.resetBtn.focusCalls[0], { preventScroll: true });

  // Clicking resetBtn re-enables input and returns focus to inputEl
  env.resetBtn.click();
  assert.equal(env.widget.isFinished(), false);
  assert.equal(env.inputEl.disabled, false);
  assert.equal(env.resetBtn.classList.contains('hidden'), true);
  assert.equal(env.doc.activeElement, env.inputEl);
}

// 6c. Activating Reveal answers while focused on revealBtn moves focus to resetBtn
{
  const env = createMockWidgetEnv();
  env.revealBtn.focus();
  env.revealBtn.click();

  assert.equal(env.widget.isFinished(), true);
  assert.equal(env.revealBtn.classList.contains('hidden'), true);
  assert.equal(env.resetBtn.classList.contains('hidden'), false);
  assert.equal(env.doc.activeElement, env.resetBtn);
  assert.deepEqual(env.resetBtn.focusCalls[0], { preventScroll: true });
}

// 6d. Fallback to first a[href] inside completionEl when resetBtn is missing
{
  const env = createMockWidgetEnv({ includeResetBtn: false });
  env.revealBtn.focus();
  env.revealBtn.click();

  assert.equal(env.widget.isFinished(), true);
  assert.equal(env.completionEl.classList.contains('hidden'), false);
  assert.equal(env.doc.activeElement, env.completionLink);
}

// 6e. Fallback to plain focus() when focus({ preventScroll: true }) throws
{
  const env = createMockWidgetEnv({ throwOnPreventScroll: true });
  env.revealBtn.focus();
  env.revealBtn.click();

  assert.equal(env.doc.activeElement, env.resetBtn);
  assert.equal(env.resetBtn.focusCalls.length, 2);
  assert.deepEqual(env.resetBtn.focusCalls[0], { preventScroll: true });
  assert.equal(env.resetBtn.focusCalls[1], undefined);
}

// 6f. No focus theft when focus is outside #fa-entity-micro-trivia
{
  const env = createMockWidgetEnv();
  env.outsideBtn.focus();
  assert.equal(env.doc.activeElement, env.outsideBtn);

  env.revealBtn.click();
  assert.equal(env.widget.isFinished(), true);
  assert.equal(env.doc.activeElement, env.outsideBtn);
  assert.equal(env.resetBtn.focusCalls.length, 0);
}

console.log('✓ test_entity_micro_trivia.js passed');
