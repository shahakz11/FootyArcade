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

console.log('✓ test_entity_micro_trivia.js passed');
