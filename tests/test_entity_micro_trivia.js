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

// 7. Progressive honours table: lazy shard fetch + cache, 50-row pagination via DocumentFragment,
//    bilingual rendering (EN/ES), and offline fallback to static rows
function createProgressiveHonoursEnv({
  lang = 'en',
  tableId = 'ucl-winners',
  shardUrl = '/awards/data/ucl-winners.json',
  pageSize = 50,
  staticCount = 50,
  shardItems = [],
  fetchImpl = null,
  withScrollRegion = true,
} = {}) {
  let activeElement = null;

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

  function createEl(tagName, attrs = {}, initialClasses = []) {
    const attrMap = new Map(Object.entries(attrs));
    const listeners = new Map();
    const children = [];
    const focusCalls = [];
    const el = {
      tagName: String(tagName || 'div').toUpperCase(),
      textContent: '',
      className: initialClasses.join(' '),
      classList: createClassList(initialClasses),
      children,
      parentNode: null,
      focusCalls,
      getAttribute(name) {
        return attrMap.has(name) ? attrMap.get(name) : null;
      },
      setAttribute(name, value) {
        attrMap.set(name, String(value));
      },
      removeAttribute(name) {
        attrMap.delete(name);
      },
      focus(opts) {
        focusCalls.push(opts);
        activeElement = el;
      },
      contains(node) {
        if (!node) return false;
        if (node === el) return true;
        return children.some((c) => typeof c.contains === 'function' && c.contains(node));
      },
      closest(selector) {
        let cur = el;
        while (cur) {
          if (selector === '[role="status"]' && cur.getAttribute('role') === 'status') {
            return cur;
          }
          if (
            selector === '.fa-scroll-region[tabindex="0"]' &&
            cur.classList.contains('fa-scroll-region') &&
            cur.getAttribute('tabindex') === '0'
          ) {
            return cur;
          }
          cur = cur.parentNode;
        }
        return null;
      },
      appendChild(child) {
        if (child && child.isDocumentFragment) {
          for (const nested of child.children) {
            nested.parentNode = el;
            children.push(nested);
          }
          child.children.length = 0;
          return child;
        }
        if (child) {
          child.parentNode = el;
        }
        children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = children.indexOf(child);
        if (idx !== -1) {
          children.splice(idx, 1);
          if (child) child.parentNode = null;
        }
        return child;
      },
      remove() {
        if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
          el.parentNode.removeChild(el);
        }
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
      querySelector(selector) {
        if (selector === '[data-honours-error]') {
          return children.find((c) => c.getAttribute('data-honours-error') !== null) || null;
        }
        return null;
      },
      querySelectorAll(selector) {
        if (selector === 'tr[data-nation]') {
          return children.filter(
            (c) => c.tagName === 'TR' && c.getAttribute('data-nation') !== null
          );
        }
        return [];
      },
    };
    Object.defineProperty(el, 'innerHTML', {
      get() {
        return '';
      },
      set(val) {
        if (val === '') {
          children.length = 0;
        }
      },
    });
    return el;
  }

  const allBtn = createEl('button', { 'data-filter-nation': 'ALL', 'aria-pressed': 'true' }, [
    'bg-accent',
    'text-black',
    'border-accent',
    'font-bold',
  ]);
  const spainBtn = createEl('button', { 'data-filter-nation': 'Spain', 'aria-pressed': 'false' }, [
    'bg-surface-container',
    'text-on-surface-variant',
    'border-white/10',
    'hover:text-on-background',
    'hover:border-white/25',
  ]);
  const brazilBtn = createEl(
    'button',
    { 'data-filter-nation': 'Brazil', 'aria-pressed': 'false' },
    [
      'bg-surface-container',
      'text-on-surface-variant',
      'border-white/10',
      'hover:text-on-background',
      'hover:border-white/25',
    ]
  );

  const scrollRegion = withScrollRegion
    ? createEl('div', { tabindex: '0', role: 'region' }, ['overflow-x-auto', 'fa-scroll-region'])
    : null;
  const tableEl = createEl('table');
  const tbody = createEl('tbody', {
    'data-honours-tbody': tableId,
    'data-honours-src': shardUrl,
    'data-honours-page-size': String(pageSize),
    'data-honours-lang': lang,
  });
  tableEl.appendChild(tbody);
  if (scrollRegion) {
    scrollRegion.appendChild(tableEl);
  }
  for (let i = 0; i < staticCount; i += 1) {
    const nat = i % 2 === 0 ? 'Spain' : 'Brazil';
    tbody.appendChild(createEl('tr', { 'data-nation': nat }));
  }

  const statusEl = createEl('div', { role: 'status', 'aria-live': 'polite' });
  const countEl = createEl('strong', { 'data-honours-count': tableId });
  countEl.textContent = String(staticCount);
  const totalEl = createEl('span', { 'data-honours-total': tableId });
  totalEl.textContent = String(shardItems.length || staticCount);
  statusEl.appendChild(countEl);
  statusEl.appendChild(totalEl);

  const loadMoreWrap = createEl('div', { 'data-honours-load-more-wrap': tableId });
  const loadMoreBtn = createEl('button', { 'data-honours-load-more': tableId });
  loadMoreWrap.appendChild(loadMoreBtn);

  const filterGroup = {
    getAttribute(name) {
      return name === 'data-honours-filters' ? tableId : null;
    },
    querySelectorAll(selector) {
      return selector === 'button[data-filter-nation]' ? [allBtn, spainBtn, brazilBtn] : [];
    },
  };

  let fragmentCount = 0;
  const doc = {
    documentElement: { lang },
    get activeElement() {
      return activeElement;
    },
    set activeElement(el) {
      activeElement = el;
    },
    createElement(tag) {
      return createEl(tag);
    },
    createDocumentFragment() {
      fragmentCount += 1;
      return {
        isDocumentFragment: true,
        children: [],
        appendChild(child) {
          this.children.push(child);
          return child;
        },
      };
    },
    querySelectorAll(selector) {
      return selector === '[data-honours-filters]' ? [filterGroup] : [];
    },
    querySelector(selector) {
      if (selector === `[data-honours-tbody="${tableId}"]`) return tbody;
      if (selector === `[data-honours-count="${tableId}"]`) return countEl;
      if (selector === `[data-honours-total="${tableId}"]`) return totalEl;
      if (selector === `[data-honours-load-more="${tableId}"]`) return loadMoreBtn;
      if (selector === `[data-honours-load-more-wrap="${tableId}"]`) return loadMoreWrap;
      return null;
    },
  };

  let fetchCalls = 0;
  const mockFetch =
    fetchImpl ||
    (async (url) => {
      fetchCalls += 1;
      assert.equal(url, shardUrl);
      return {
        ok: true,
        status: 200,
        async json() {
          return { v: 1, count: shardItems.length, items: shardItems };
        },
      };
    });

  const cache = new Map();
  microTrivia.initHonoursTableFilter(doc, { fetch: mockFetch, cache });

  return {
    doc,
    allBtn,
    spainBtn,
    brazilBtn,
    tbody,
    scrollRegion,
    statusEl,
    countEl,
    totalEl,
    loadMoreBtn,
    loadMoreWrap,
    getFetchCalls: () => fetchCalls,
    getFragmentCount: () => fragmentCount,
  };
}

async function runProgressiveHonoursTests() {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  // Build 130 synthetic winners: 75 Spain, 55 Brazil
  const syntheticShard = [];
  for (let i = 1; i <= 75; i += 1) {
    syntheticShard.push({
      n: `Spanish Legend ${i}`,
      nat: 'Spain',
      natEs: 'España',
      c: ['Real Madrid', 'Barcelona'],
      h: i === 1 ? 'uwb' : 'uw',
    });
  }
  for (let i = 1; i <= 55; i += 1) {
    syntheticShard.push({
      n: `Brazilian Legend ${i}`,
      nat: 'Brazil',
      natEs: 'Brasil',
      c: ['AC Milan'],
      h: 'u',
    });
  }

  // 7a. English hub: Load More appends next 50 via DocumentFragment, caches shard, filters Spain in batches of 50
  {
    const env = createProgressiveHonoursEnv({
      lang: 'en',
      shardItems: syntheticShard,
      staticCount: 50,
    });
    assert.equal(env.getFetchCalls(), 0, 'Shard must not be fetched before first interaction');

    env.loadMoreBtn.click();
    await flush();
    assert.equal(env.getFetchCalls(), 1, 'Shard fetched once on first Load More');
    assert.equal(env.tbody.children.length, 100);
    assert.equal(env.countEl.textContent, '100');
    assert.equal(env.totalEl.textContent, '130');
    assert.equal(env.loadMoreBtn.textContent, 'Show 30 more');
    assert.equal(env.loadMoreWrap.classList.contains('hidden'), false);
    assert.ok(env.getFragmentCount() >= 1, 'Expected DocumentFragment batching');

    // Second Load More shows remaining 30 and hides button without re-fetching
    env.loadMoreBtn.click();
    await flush();
    assert.equal(env.getFetchCalls(), 1, 'Cached shard reused without second network fetch');
    assert.equal(env.tbody.children.length, 130);
    assert.equal(env.countEl.textContent, '130');
    assert.equal(env.loadMoreWrap.classList.contains('hidden'), true);

    // Clicking Spain chip resets window to 50 / 75 with proper aria-pressed and localized EN cells
    env.spainBtn.click();
    await flush();
    assert.equal(env.getFetchCalls(), 1);
    assertChipState(env.spainBtn, true, 'Spain chip active');
    assertChipState(env.allBtn, false, 'ALL chip inactive');
    assert.equal(env.tbody.children.length, 50);
    assert.equal(env.countEl.textContent, '50');
    assert.equal(env.totalEl.textContent, '75');
    assert.equal(env.loadMoreBtn.textContent, 'Show 25 more');
    assert.equal(env.loadMoreWrap.classList.contains('hidden'), false);
    const firstRowCells = env.tbody.children[0].children;
    assert.equal(firstRowCells[0].textContent, '#1');
    assert.equal(firstRowCells[1].textContent, 'Spanish Legend 1');
    assert.equal(firstRowCells[2].textContent, 'Spain');
    assert.equal(firstRowCells[3].textContent, 'Real Madrid, Barcelona');
    assert.equal(firstRowCells[4].textContent, "UCL · World Cup · Ballon d'Or");

    // Load remaining 25 Spanish winners
    env.loadMoreBtn.click();
    await flush();
    assert.equal(env.tbody.children.length, 75);
    assert.equal(env.countEl.textContent, '75');
    assert.equal(env.loadMoreWrap.classList.contains('hidden'), true);
  }

  // 7b. Spanish hub: renders natEs, Spanish honour tags, and "Mostrar N más"
  {
    const env = createProgressiveHonoursEnv({
      lang: 'es',
      shardItems: syntheticShard,
      staticCount: 50,
    });
    env.spainBtn.click();
    await flush();
    assert.equal(env.tbody.children.length, 50);
    assert.equal(env.loadMoreBtn.textContent, 'Mostrar 25 más');
    const firstRowCells = env.tbody.children[0].children;
    assert.equal(firstRowCells[2].textContent, 'España');
    assert.equal(firstRowCells[4].textContent, 'UCL · Mundial · Balón de Oro');
  }

  // 7c. Offline / network fetch failure falls back cleanly to filtering the 50 static rows
  {
    const env = createProgressiveHonoursEnv({
      lang: 'en',
      shardItems: syntheticShard,
      staticCount: 50,
      fetchImpl: async () => {
        throw new Error('Network offline');
      },
    });

    env.spainBtn.click();
    await flush();
    assertChipState(env.spainBtn, true, 'Spain active offline');
    assert.equal(env.countEl.textContent, '25', 'Filters 25 matching static rows offline');
    assert.equal(env.totalEl.textContent, '25');
    assert.equal(env.loadMoreWrap.classList.contains('hidden'), true);
    const visibleStatic = env.tbody.children.filter((r) => !r.classList.contains('hidden'));
    assert.equal(visibleStatic.length, 25);

    // Switching back to ALL restores all 50 static rows offline without throwing
    env.allBtn.click();
    await flush();
    assert.equal(env.countEl.textContent, '50');
    assert.equal(env.totalEl.textContent, '50');
  }

  // 7d. Final batch via focused loadMoreBtn relocates focus to firstAppendedRow with tabindex="-1"
  {
    const env = createProgressiveHonoursEnv({
      lang: 'en',
      shardItems: syntheticShard,
      staticCount: 50,
    });
    env.loadMoreBtn.focus();
    assert.equal(env.doc.activeElement, env.loadMoreBtn);

    // First batch (50 -> 100): button stays visible and retains focus
    env.loadMoreBtn.click();
    await flush();
    assert.equal(env.loadMoreWrap.classList.contains('hidden'), false);
    assert.equal(env.doc.activeElement, env.loadMoreBtn);

    // Final batch (100 -> 130): focus moves to row #101 before hiding loadMoreBtn
    env.loadMoreBtn.click();
    await flush();
    assert.equal(env.loadMoreWrap.classList.contains('hidden'), true);
    assert.equal(env.loadMoreBtn.classList.contains('hidden'), true);
    const firstAppended = env.tbody.children[100];
    assert.ok(firstAppended, 'Expected first newly appended row at index 100');
    assert.equal(firstAppended.getAttribute('tabindex'), '-1');
    assert.equal(env.doc.activeElement, firstAppended);
    assert.equal(firstAppended.focusCalls.length, 1);
    assert.deepEqual(firstAppended.focusCalls[0], { preventScroll: true });
  }

  // 7e. Fallback focus moves to scroll region (or active filter button) when no row is appended
  {
    const exactShard = syntheticShard.slice(0, 50);
    const envWithRegion = createProgressiveHonoursEnv({
      lang: 'en',
      shardItems: exactShard,
      staticCount: 50,
      withScrollRegion: true,
    });
    envWithRegion.loadMoreBtn.focus();
    envWithRegion.loadMoreBtn.click();
    await flush();
    assert.equal(envWithRegion.loadMoreWrap.classList.contains('hidden'), true);
    assert.equal(envWithRegion.doc.activeElement, envWithRegion.scrollRegion);

    const envNoRegion = createProgressiveHonoursEnv({
      lang: 'en',
      shardItems: exactShard,
      staticCount: 50,
      withScrollRegion: false,
    });
    envNoRegion.loadMoreBtn.focus();
    envNoRegion.loadMoreBtn.click();
    await flush();
    assert.equal(envNoRegion.loadMoreWrap.classList.contains('hidden'), true);
    assert.equal(envNoRegion.doc.activeElement, envNoRegion.allBtn);
  }

  // 7f. Zero focus theft when activeElement is outside loadMoreWrap (e.g. nationality filter chip)
  {
    const smallBrazilShard = syntheticShard.slice(0, 80); // 75 Spain, 5 Brazil
    const env = createProgressiveHonoursEnv({
      lang: 'en',
      shardItems: smallBrazilShard,
      staticCount: 50,
    });
    env.brazilBtn.focus();
    assert.equal(env.doc.activeElement, env.brazilBtn);

    env.brazilBtn.click();
    await flush();
    assert.equal(env.loadMoreWrap.classList.contains('hidden'), true);
    assert.equal(env.doc.activeElement, env.brazilBtn, 'Filter chip must retain focus');
    assert.equal(env.scrollRegion.focusCalls.length, 0);
  }

  // 7g. Shard fetch failure preserves retry button, toggles aria-busy, announces EN/ES errors, and recovers on retry
  {
    let attempt = 0;
    let resolveDeferred = null;
    const envEn = createProgressiveHonoursEnv({
      lang: 'en',
      shardItems: syntheticShard,
      staticCount: 50,
      fetchImpl: () => {
        attempt += 1;
        if (attempt === 1) {
          return new Promise((resolve) => {
            resolveDeferred = () => resolve({ ok: false, status: 500 });
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          async json() {
            return { v: 1, count: syntheticShard.length, items: syntheticShard };
          },
        });
      },
    });

    envEn.loadMoreBtn.focus();
    envEn.loadMoreBtn.click();
    assert.equal(
      envEn.loadMoreBtn.getAttribute('aria-busy'),
      'true',
      'aria-busy must be true while shard fetch is in flight'
    );

    await Promise.resolve();
    resolveDeferred();
    await flush();
    assert.equal(envEn.loadMoreBtn.getAttribute('aria-busy'), null, 'aria-busy cleared on failure');
    assert.equal(envEn.loadMoreWrap.classList.contains('hidden'), false);
    assert.equal(envEn.loadMoreBtn.classList.contains('hidden'), false);
    assert.equal(envEn.doc.activeElement, envEn.loadMoreBtn, 'Focus stays on retry button');
    assert.equal(envEn.loadMoreBtn.textContent, 'Retry loading more');
    assert.equal(envEn.countEl.textContent, '50', 'countEl unchanged on failure');
    assert.equal(envEn.totalEl.textContent, '130', 'totalEl unchanged on failure');
    const errSpanEn = envEn.statusEl.querySelector('[data-honours-error]');
    assert.ok(errSpanEn, 'Expected managed [data-honours-error] span inside status live region');
    assert.equal(errSpanEn.textContent, ' · Could not load more rows. Try again.');

    // Retry succeeds: loads the exact next 50 rows (50 -> 100) and clears error span
    envEn.loadMoreBtn.click();
    await flush();
    assert.equal(attempt, 2, 'Retry triggers a fresh shard fetch');
    assert.equal(envEn.loadMoreBtn.getAttribute('aria-busy'), null, 'aria-busy cleared on success');
    assert.equal(envEn.statusEl.querySelector('[data-honours-error]'), null);
    assert.equal(envEn.tbody.children.length, 100, 'visibleLimit not skipped after failed fetch');
    assert.equal(envEn.countEl.textContent, '100');
    assert.equal(envEn.totalEl.textContent, '130');
    assert.equal(envEn.loadMoreBtn.textContent, 'Show 30 more');

    // Spanish failure + clearing error span on nationality filter click
    const envEs = createProgressiveHonoursEnv({
      lang: 'es',
      shardItems: syntheticShard,
      staticCount: 50,
      fetchImpl: async () => ({ ok: false, status: 500 }),
    });
    envEs.loadMoreBtn.focus();
    envEs.loadMoreBtn.click();
    await flush();
    assert.equal(envEs.loadMoreBtn.textContent, 'Reintentar cargar más');
    assert.equal(envEs.loadMoreWrap.classList.contains('hidden'), false);
    const errSpanEs = envEs.statusEl.querySelector('[data-honours-error]');
    assert.ok(errSpanEs, 'Expected Spanish [data-honours-error] span');
    assert.equal(errSpanEs.textContent, ' · No se pudieron cargar más filas. Inténtalo de nuevo.');

    // Nationality filter click clears the stale error span
    envEs.spainBtn.focus();
    envEs.spainBtn.click();
    await flush();
    assert.equal(envEs.statusEl.querySelector('[data-honours-error]'), null);
    assert.equal(envEs.doc.activeElement, envEs.spainBtn);
  }
}

runProgressiveHonoursTests()
  .then(() => {
    console.log('✓ test_entity_micro_trivia.js passed');
  })
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
