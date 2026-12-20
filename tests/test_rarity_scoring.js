/**
 * Zero-dependency unit tests for deterministic rarity scoring across
 * FootyEngineKit, FootyModal, FootyUI.buildShareText, and FootyI18n (EN & ES).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const i18nSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const uiSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const kitSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-engine-kit.js'), 'utf8');

function createMockElement(id = '', tagName = 'div') {
  const classes = new Set();
  const children = [];
  const attrs = {};
  const el = {
    id,
    tagName: tagName.toUpperCase(),
    nodeType: 1,
    style: {},
    className: '',
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) classes.add(c);
        else classes.delete(c);
      },
      contains: (c) => classes.has(c),
    },
    innerHTML: '',
    textContent: '',
    title: '',
    parentElement: null,
    parentNode: null,
    children,
    get firstElementChild() {
      return children[0] || null;
    },
    get nextSibling() {
      if (!el.parentElement) return null;
      const idx = el.parentElement.children.indexOf(el);
      return idx >= 0 && idx + 1 < el.parentElement.children.length
        ? el.parentElement.children[idx + 1]
        : null;
    },
    appendChild(child) {
      child.parentElement = el;
      child.parentNode = el;
      children.push(child);
      return child;
    },
    insertBefore(newNode, refNode) {
      newNode.parentElement = el;
      newNode.parentNode = el;
      const idx = children.indexOf(refNode);
      if (idx >= 0) children.splice(idx, 0, newNode);
      else children.push(newNode);
      return newNode;
    },
    querySelector(sel) {
      if (!sel) return null;
      const queue = [...children];
      while (queue.length) {
        const n = queue.shift();
        if (sel.startsWith('#') && n.id === sel.slice(1)) return n;
        if (sel.startsWith('.') && n.classList && n.classList.contains(sel.slice(1))) return n;
        if (Array.isArray(n.children)) queue.push(...n.children);
      }
      return null;
    },
    querySelectorAll() {
      return [];
    },
    getAttribute(k) {
      return k in attrs ? attrs[k] : null;
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
    },
    hasAttribute(k) {
      return k in attrs;
    },
    removeAttribute(k) {
      delete attrs[k];
    },
    addEventListener() {},
    removeEventListener() {},
    focus() {},
  };
  return el;
}

function createRuntime(lang = 'en', gameId = 'passport_fc') {
  const pathname = lang === 'es' ? `/es/games/${gameId}.html` : `/games/${gameId}.html`;
  const elementsById = {};

  function registerTree(el) {
    if (el.id) elementsById[el.id] = el;
    (el.children || []).forEach(registerTree);
  }

  const modal = createMockElement('result-modal');
  const card = createMockElement('modal-card');
  card.classList.add('fa-modal-card');
  const statsBox = createMockElement('stats-box');
  const scoreWrap = createMockElement('score-wrap');
  const scoreEl = createMockElement('modal-score', 'span');
  scoreWrap.appendChild(scoreEl);
  statsBox.appendChild(scoreWrap);
  const streakEl = createMockElement('modal-streak', 'span');
  statsBox.appendChild(streakEl);
  const titleEl = createMockElement('modal-title', 'h2');
  const msgEl = createMockElement('modal-message', 'p');
  const iconEl = createMockElement('modal-icon', 'span');
  const bitWrapper = createMockElement('bit-wrapper');
  const shareBtn = createMockElement('modal-share-btn', 'button');
  card.appendChild(iconEl);
  card.appendChild(titleEl);
  card.appendChild(msgEl);
  card.appendChild(statsBox);
  card.appendChild(bitWrapper);
  card.appendChild(shareBtn);
  modal.appendChild(card);
  registerTree(modal);

  const document = {
    documentElement: { lang, dataset: {}, style: { setProperty() {} } },
    body: createMockElement('body', 'body'),
    readyState: 'loading',
    title: 'Passport FC',
    getElementById(id) {
      if (elementsById[id]) return elementsById[id];
      return modal.querySelector(`#${id}`);
    },
    createElement(tag) {
      const el = createMockElement('', tag);
      const origAppend = el.appendChild;
      el.appendChild = (child) => {
        origAppend.call(el, child);
        registerTree(child);
        return child;
      };
      return el;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Array,
    Object,
    Set,
    Map,
    RegExp,
    Error,
    Promise,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    URL,
    URLSearchParams,
    document,
    navigator: { userAgent: 'node-test', clipboard: { writeText: () => Promise.resolve() } },
    localStorage: {
      _data: {},
      getItem(k) {
        return k in this._data ? this._data[k] : null;
      },
      setItem(k, v) {
        this._data[k] = String(v);
      },
      removeItem(k) {
        delete this._data[k];
      },
    },
    location: {
      href: `https://playmaker.best${pathname}`,
      origin: 'https://playmaker.best',
      pathname,
      search: '',
      hostname: 'playmaker.best',
      protocol: 'https:',
    },
    history: { replaceState() {}, pushState() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener: () => {},
    removeEventListener: () => {},
    fetch: () => Promise.resolve({ ok: false, json: () => Promise.resolve({}) }),
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(i18nSrc, sandbox);
  vm.runInContext(uiSrc, sandbox);
  vm.runInContext(kitSrc, sandbox);

  return { sandbox, document, modal, card };
}

// 1. Test FootyEngineKit.lookupPlayerRarityWeight
{
  const { sandbox } = createRuntime('en');
  const kit = sandbox.FootyEngineKit;
  const buckets = [5, 10, 15, 25, 35, 50, 65, 75, 85, 95];
  const players = ['Erling Haaland', 'Stole Dimitrievski', 'Patrick Kluivert'];
  const weightStr = '925';

  assert.strictEqual(
    kit.lookupPlayerRarityWeight('Erling Haaland', players, weightStr, buckets),
    95
  );
  assert.strictEqual(
    kit.lookupPlayerRarityWeight('Stole Dimitrievski', players, weightStr, buckets),
    15
  );
  assert.strictEqual(
    kit.lookupPlayerRarityWeight('Patrick Kluivert', players, weightStr, buckets),
    50
  );
  // Case/diacritic normalized fallback
  assert.strictEqual(
    kit.lookupPlayerRarityWeight('erling haaland', players, weightStr, buckets),
    95
  );
  // Missing player or missing weights falls back to neutral 50
  assert.strictEqual(
    kit.lookupPlayerRarityWeight('Unknown Legend', players, weightStr, buckets),
    50
  );
  assert.strictEqual(
    kit.lookupPlayerRarityWeight('Erling Haaland', players, undefined, buckets),
    50
  );
}

// 2. Test FootyEngineKit.computeRaritySummary across tiers, neutral fallback, penalties, and ES
{
  const { sandbox: enSb } = createRuntime('en');
  const enKit = enSb.FootyEngineKit;

  // Unicorn full solve
  const unicorn = enKit.computeRaritySummary(
    [
      { name: 'Obscure A', weight: 10 },
      { name: 'Obscure B', weight: 15 },
      { name: 'Obscure C', weight: 5 },
      { name: 'Obscure D', weight: 20 },
    ],
    4
  );
  assert.strictEqual(unicorn.rarityScore, 50);
  assert.strictEqual(unicorn.rarityTierKey, 'rarity_tier_unicorn');
  assert.strictEqual(unicorn.rarityTier, 'Unicorn');
  assert.strictEqual(unicorn.rarestPick.name, 'Obscure C');
  assert.strictEqual(unicorn.rarestPick.weight, 5);

  // Deep Cut full solve
  const deepCut = enKit.computeRaritySummary(
    [
      { name: 'Player A', weight: 25 },
      { name: 'Player B', weight: 35 },
      { name: 'Player C', weight: 25 },
      { name: 'Player D', weight: 35 },
    ],
    4
  );
  assert.strictEqual(deepCut.rarityScore, 120);
  assert.strictEqual(deepCut.rarityTierKey, 'rarity_tier_deep_cut');
  assert.strictEqual(deepCut.rarityTier, 'Deep Cut');

  // Unpriced MarketValue == 0 fallback (all 50s) -> neutral Cult Hero, NOT Unicorn/Deep Cut
  const neutral = enKit.computeRaritySummary(
    [
      { name: 'Legend A', weight: 50 },
      { name: 'Legend B', weight: 50 },
      { name: 'Legend C', weight: 50 },
      { name: 'Legend D', weight: 50 },
    ],
    4
  );
  assert.strictEqual(neutral.rarityScore, 200);
  assert.strictEqual(neutral.rarityTierKey, 'rarity_tier_cult_hero');
  assert.strictEqual(neutral.rarityTier, 'Cult Hero');

  // Partial solve: +100 penalty per unsolved slot prevents beating full solves
  const partial = enKit.computeRaritySummary(
    [
      { name: 'Obscure A', weight: 10 },
      { name: 'Obscure B', weight: 15 },
    ],
    4
  );
  assert.strictEqual(partial.rarityScore, 225);
  assert.strictEqual(partial.rarityTierKey, 'rarity_tier_crowd_fav');
  assert.strictEqual(partial.rarestPick.name, 'Obscure A');
  assert.strictEqual(partial.rarestPick.weight, 10);

  // Zero solved: 400 penalty, null rarestPick
  const zero = enKit.computeRaritySummary([], 4);
  assert.strictEqual(zero.rarityScore, 400);
  assert.strictEqual(zero.rarestPick, null);
  assert.strictEqual(zero.rarityTierKey, 'rarity_tier_household');

  // Instant win in Player Chain: no unsolved penalty
  const instant = enKit.computeRaritySummary([{ name: 'Mystery Star', weight: 15 }], 4, {
    instantWin: true,
  });
  assert.strictEqual(instant.rarityScore, 15);
  assert.strictEqual(instant.rarityTierKey, 'rarity_tier_unicorn');

  // Spanish localized tier labels
  const { sandbox: esSb } = createRuntime('es');
  const esUnicorn = esSb.FootyEngineKit.computeRaritySummary([{ name: 'A', weight: 10 }], 1);
  assert.strictEqual(esUnicorn.rarityTier, 'Unicornio');
  const esDeep = esSb.FootyEngineKit.computeRaritySummary([{ name: 'A', weight: 30 }], 1);
  assert.strictEqual(esDeep.rarityTier, 'Joya Oculta');
  const esNeutral = esSb.FootyEngineKit.computeRaritySummary([{ name: 'A', weight: 50 }], 1);
  assert.strictEqual(esNeutral.rarityTier, 'Héroe de Culto');
}

function getAllText(el) {
  if (!el) return '';
  return [el.textContent || '', ...(el.children || []).map(getAllText)].join(' ');
}

// 3. Test FootyModal.show renders rarity row when present and hides when omitted
{
  const { sandbox, document } = createRuntime('en', 'passport_fc');
  const modal = new sandbox.FootyUI.FootyModal('result-modal');
  modal.show({
    gameId: 'passport_fc',
    won: true,
    score: 4,
    maxScore: 4,
    streak: 3,
    rarityScore: 85,
    rarityTier: 'Deep Cut',
    rarityTierKey: 'rarity_tier_deep_cut',
    rarestPick: { name: 'Stole Dimitrievski', weight: 15 },
  });

  const rarityRow = document.getElementById('modal-rarity-row');
  assert.ok(rarityRow, 'Expected #modal-rarity-row to be created');
  assert.strictEqual(rarityRow.classList.contains('hidden'), false);
  assert.ok(rarityRow.title.includes('Lower is rarer'));
  assert.strictEqual(document.getElementById('modal-rarity-score').textContent, '85');
  assert.ok(document.getElementById('modal-rarity-tier').textContent.includes('Deep Cut'));
  assert.ok(
    getAllText(document.getElementById('modal-rarest-pick')).includes('Stole Dimitrievski (15)')
  );

  // Calling show without rarityScore hides the row
  modal.show({
    gameId: 'top_transfers',
    won: true,
    score: 10,
    maxScore: 10,
    streak: 3,
  });
  assert.strictEqual(rarityRow.classList.contains('hidden'), true);
}

// 4. Test FootyModal.show in Spanish
{
  const { sandbox, document } = createRuntime('es', 'passport_fc');
  const modal = new sandbox.FootyUI.FootyModal('result-modal');
  modal.show({
    gameId: 'passport_fc',
    won: true,
    score: 4,
    maxScore: 4,
    streak: 2,
    rarityScore: 200,
    rarityTier: 'Héroe de Culto',
    rarityTierKey: 'rarity_tier_cult_hero',
    rarestPick: { name: 'Patrick Kluivert', weight: 50 },
  });

  const rarityRow = document.getElementById('modal-rarity-row');
  assert.ok(rarityRow, 'Expected #modal-rarity-row in Spanish modal');
  assert.ok(rarityRow.title.includes('Menor es más raro'));
  assert.ok(document.getElementById('modal-rarity-tier').textContent.includes('Héroe de Culto'));
  assert.ok(getAllText(document.getElementById('modal-rarest-pick')).includes('Elección más rara'));
}

// 5. Test FootyUI.buildShareText emits localized rarity line for all 4 open-answer modes
{
  const openAnswerModes = ['passport_fc', 'this_and_that', 'anyone_but', 'player_chain'];
  for (const mode of openAnswerModes) {
    const { sandbox: enSb } = createRuntime('en', mode);
    const enText = enSb.FootyUI.buildShareText({
      gameId: mode,
      puzzleNum: 97,
      won: true,
      score: 4,
      maxScore: 4,
      rarityScore: 110,
      rarityTier: 'Deep Cut',
      rarityTierKey: 'rarity_tier_deep_cut',
    });
    assert.ok(
      enText.includes('💎 Rarity Score: 110 (Deep Cut)'),
      `Expected EN rarity line in ${mode} share text, got:\n${enText}`
    );

    const { sandbox: esSb } = createRuntime('es', mode);
    const esText = esSb.FootyUI.buildShareText({
      gameId: mode,
      puzzleNum: 97,
      won: true,
      score: 4,
      maxScore: 4,
      rarityScore: 110,
      rarityTier: 'Joya Oculta',
      rarityTierKey: 'rarity_tier_deep_cut',
    });
    assert.ok(
      esText.includes('💎 Rareza: 110 (Joya Oculta)'),
      `Expected ES rarity line in ${mode} share text, got:\n${esText}`
    );

    // Without rarityScore, no rarity line is added
    const plainText = enSb.FootyUI.buildShareText({
      gameId: mode,
      puzzleNum: 97,
      won: true,
      score: 4,
      maxScore: 4,
    });
    assert.ok(!plainText.includes('Rarity Score'), `Did not expect rarity line when omitted`);
  }

  // Non-open-answer mode does not emit rarity line
  const { sandbox: ttSb } = createRuntime('en', 'top_transfers');
  const ttText = ttSb.FootyUI.buildShareText({
    gameId: 'top_transfers',
    puzzleNum: 97,
    won: true,
    score: 10,
    maxScore: 10,
    rarityScore: 100,
    rarityTier: 'Deep Cut',
  });
  assert.ok(!ttText.includes('Rarity Score'));
}

console.log('test_rarity_scoring.js: all assertions passed');
