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

// 6. Test getSlotRarityBenchmarks, extended pickBreakdown, and modal breakdown rendering (EN & ES)
{
  const { sandbox: enSb, document: enDoc } = createRuntime('en', 'passport_fc');
  const enKit = enSb.FootyEngineKit;
  const buckets = [5, 10, 15, 25, 35, 50, 65, 75, 85, 95];

  const bm = enKit.getSlotRarityBenchmarks(
    ['Goncalo Guedes', 'Nani', 'Ruben Vezo'],
    '840',
    buckets
  );
  assert.deepStrictEqual(JSON.parse(JSON.stringify(bm)), {
    mostPopular: { name: 'Goncalo Guedes', weight: 85 },
    rarestPossible: { name: 'Ruben Vezo', weight: 5 },
  });
  assert.strictEqual(enKit.getSlotRarityBenchmarks([], '', buckets), null);

  const summary = enKit.computeRaritySummary(
    [
      {
        name: 'Nani',
        weight: 35,
        label: '🇵🇹 Portugal',
        candidates: ['Goncalo Guedes', 'Nani', 'Ruben Vezo'],
        weightStr: '840',
      },
      {
        name: null,
        solved: false,
        label: '🇧🇷 Brazil',
        candidates: ['Jonas', 'Neto'],
        weightStr: '60',
      },
    ],
    2,
    { buckets }
  );
  assert.strictEqual(summary.rarityScore, 135);
  assert.strictEqual(summary.pickBreakdown.length, 2);
  assert.strictEqual(summary.pickBreakdown[0].mostPopular.name, 'Goncalo Guedes');
  assert.strictEqual(summary.pickBreakdown[0].rarestPossible.name, 'Ruben Vezo');
  assert.strictEqual(summary.pickBreakdown[1].solved, false);
  assert.strictEqual(summary.pickBreakdown[1].mostPopular.weight, 65);
  assert.strictEqual(summary.pickBreakdown[1].rarestPossible.weight, 5);

  function findAllByTag(root, tag) {
    const out = [];
    const target = tag.toUpperCase();
    const walk = (n) => {
      if (!n) return;
      if (n.tagName === target) out.push(n);
      if (Array.isArray(n.children)) n.children.forEach(walk);
    };
    walk(root);
    return out;
  }

  function findByClass(root, cls) {
    const queue = [root];
    while (queue.length) {
      const n = queue.shift();
      if (!n) continue;
      const clsList = String(n.className || '').split(/\s+/);
      if (clsList.includes(cls) || (n.classList && n.classList.contains(cls))) return n;
      if (Array.isArray(n.children)) queue.push(...n.children);
    }
    return null;
  }

  const enModal = new enSb.FootyUI.FootyModal('result-modal');
  enModal.show({
    gameId: 'passport_fc',
    won: false,
    isPartial: true,
    score: 1,
    maxScore: 2,
    streak: 1,
    ...summary,
  });
  const enBreakdown = enDoc.getElementById('modal-rarity-breakdown');
  assert.ok(enBreakdown, 'Expected #modal-rarity-breakdown to be rendered');
  assert.strictEqual(
    enBreakdown.tagName,
    'DETAILS',
    'Expected #modal-rarity-breakdown to be a native <details> disclosure element'
  );
  assert.ok(
    !enBreakdown.hasAttribute('open'),
    'Expected #modal-rarity-breakdown <details> to be collapsed by default'
  );
  const enSummaries = findAllByTag(enBreakdown, 'summary');
  assert.strictEqual(enSummaries.length, 1, 'Expected native <summary> inside breakdown <details>');
  assert.ok(
    getAllText(enSummaries[0]).includes('View pick breakdown'),
    'Expected English disclosure summary label'
  );

  // Keyboard-focusable scroll region (WCAG 2.2 SC 2.1.1 / ARIA20)
  const enScrollRegion = findByClass(enBreakdown, 'fa-rarity-breakdown-scroll');
  assert.ok(enScrollRegion, 'Expected .fa-rarity-breakdown-scroll region');
  assert.strictEqual(enScrollRegion.getAttribute('tabindex'), '0');
  assert.strictEqual(enScrollRegion.getAttribute('role'), 'region');
  assert.strictEqual(enScrollRegion.getAttribute('aria-label'), 'Per-pick rarity breakdown');

  // Semantic table structure (WCAG 2.2 SC 1.3.1 / G115 / G140)
  const enTables = findAllByTag(enBreakdown, 'table');
  assert.strictEqual(enTables.length, 1, 'Expected native <table> inside #modal-rarity-breakdown');
  const enCaptions = findAllByTag(enTables[0], 'caption');
  assert.strictEqual(enCaptions.length, 1, 'Expected <caption> in breakdown table');
  assert.ok(enCaptions[0].className.includes('fa-sr-only'));
  assert.ok(enCaptions[0].textContent.includes('Per-pick rarity comparison'));
  const enTheads = findAllByTag(enTables[0], 'thead');
  assert.strictEqual(enTheads.length, 1, 'Expected <thead> in breakdown table');
  const enThs = findAllByTag(enTheads[0], 'th');
  assert.strictEqual(enThs.length, 3, 'Expected 3 <th scope="col"> column headers');
  enThs.forEach((th) => assert.strictEqual(th.getAttribute('scope'), 'col'));
  const enTbodies = findAllByTag(enTables[0], 'tbody');
  assert.strictEqual(enTbodies.length, 1, 'Expected <tbody> in breakdown table');
  const enTds = findAllByTag(enTbodies[0], 'td');
  assert.strictEqual(enTds.length, 6, 'Expected 6 <td> cells across 2 breakdown rows');

  const enText = getAllText(enBreakdown);
  assert.ok(enText.includes('Your Pick'));
  assert.ok(enText.includes('Most Pop.'));
  assert.ok(enText.includes('Rarest'));
  assert.ok(enText.includes('Nani'));
  assert.ok(enText.includes('35'));
  assert.ok(enText.includes('85'));
  assert.ok(enText.includes('Missed'));
  // Inline benchmark player names (eliminates hover-only F54)
  assert.ok(enText.includes('Goncalo Guedes'));
  assert.ok(enText.includes('Ruben Vezo'));
  assert.ok(enText.includes('Jonas'));
  assert.ok(enText.includes('Neto'));
  // Accessible .fa-sr-only labels on inline modal badges
  assert.ok(enText.includes('Rarity score 35, lower is rarer'));
  assert.ok(enText.includes('Missed slot penalty 100'));

  // Badge & candidate benchmark strip helpers
  const badgeEl = enKit.createRarityBadge(35);
  assert.ok(badgeEl.className.includes('fa-pick-rarity-badge--pick'));
  assert.ok(!badgeEl.className.includes('bg-accent/15'));
  assert.strictEqual(badgeEl.children.length, 2);
  assert.strictEqual(badgeEl.children[0].className, 'fa-sr-only');
  assert.strictEqual(badgeEl.children[0].textContent, 'Rarity score 35, lower is rarer');
  assert.strictEqual(badgeEl.children[1].getAttribute('aria-hidden'), 'true');
  assert.strictEqual(badgeEl.children[1].textContent, '35');

  const popBadge = enKit.createRarityBadge(85, { variant: 'popular' });
  assert.ok(popBadge.className.includes('fa-pick-rarity-badge--popular'));
  assert.ok(!popBadge.className.includes('bg-white/10'));
  assert.strictEqual(popBadge.children[0].textContent, 'Most popular rarity score 85');
  assert.strictEqual(popBadge.children[1].textContent, '85');

  const rareBadge = enKit.createRarityBadge(12, { variant: 'rarest' });
  assert.ok(rareBadge.className.includes('fa-pick-rarity-badge--rarest'));
  assert.strictEqual(rareBadge.children[0].textContent, 'Rarest possible rarity score 12');
  assert.strictEqual(rareBadge.children[1].textContent, '12');

  const badgeHtml = enKit.renderRarityBadgeHtml(15);
  assert.ok(badgeHtml.includes('fa-pick-rarity-badge--pick'));
  assert.ok(badgeHtml.includes('fa-sr-only'));
  assert.ok(badgeHtml.includes('Rarity score 15, lower is rarer'));
  assert.ok(badgeHtml.includes('aria-hidden="true">15</span>'));
  assert.ok(!badgeHtml.includes('bg-accent/15'));
  assert.ok(!badgeHtml.includes('bg-white/10'));

  const stripEl = enKit.createCandidateBenchmarksStrip(bm);
  const stripText = getAllText(stripEl);
  assert.ok(stripText.includes('Most Popular:'));
  assert.ok(stripText.includes('Goncalo Guedes'));
  assert.ok(stripText.includes('Rarest Possible:'));
  assert.ok(stripText.includes('Ruben Vezo'));

  // Spanish localization for modal breakdown & candidate benchmarks
  const { sandbox: esSb, document: esDoc } = createRuntime('es', 'passport_fc');
  const esKit = esSb.FootyEngineKit;
  const esSummary = esKit.computeRaritySummary(
    [
      {
        name: 'Nani',
        weight: 35,
        label: '🇵🇹 Portugal',
        candidates: ['Goncalo Guedes', 'Nani', 'Ruben Vezo'],
        weightStr: '840',
      },
    ],
    1,
    { buckets }
  );
  const esModal = new esSb.FootyUI.FootyModal('result-modal');
  esModal.show({
    gameId: 'passport_fc',
    won: true,
    score: 1,
    maxScore: 1,
    streak: 1,
    ...esSummary,
  });
  const esBreakdown = esDoc.getElementById('modal-rarity-breakdown');
  const esScrollRegion = findByClass(esBreakdown, 'fa-rarity-breakdown-scroll');
  assert.strictEqual(esScrollRegion.getAttribute('tabindex'), '0');
  assert.strictEqual(esScrollRegion.getAttribute('role'), 'region');
  assert.strictEqual(esScrollRegion.getAttribute('aria-label'), 'Desglose de rareza por elección');
  assert.strictEqual(findAllByTag(esBreakdown, 'table').length, 1);
  assert.strictEqual(findAllByTag(esBreakdown, 'th').length, 3);

  const esBreakdownText = getAllText(esBreakdown);
  assert.ok(esBreakdownText.includes('Tu Elección'));
  assert.ok(esBreakdownText.includes('Más Pop.'));
  assert.ok(esBreakdownText.includes('Más Raro'));
  assert.ok(esBreakdownText.includes('Goncalo Guedes'));
  assert.ok(esBreakdownText.includes('Ruben Vezo'));
  assert.ok(esBreakdownText.includes('Puntuación de rareza 35, menor es más raro'));

  const esBadge = esKit.createRarityBadge(20, { variant: 'rarest' });
  assert.strictEqual(esBadge.children[0].textContent, 'Puntuación de rareza más rara posible 20');
  assert.strictEqual(esBadge.children[1].textContent, '20');

  const esStripText = getAllText(esKit.createCandidateBenchmarksStrip(bm));
  assert.ok(esStripText.includes('Más Popular:'));
  assert.ok(esStripText.includes('Más Raro Posible:'));
}

// 7. Test getRarityWeightAtIndex, createRarityLookup, and getSlotRarityBenchmarks memoization
{
  const { sandbox } = createRuntime('en');
  const kit = sandbox.FootyEngineKit;
  const buckets = [5, 10, 15, 25, 35, 50, 65, 75, 85, 95];

  // 7a. getRarityWeightAtIndex
  assert.strictEqual(typeof kit.getRarityWeightAtIndex, 'function');
  assert.strictEqual(kit.getRarityWeightAtIndex(0, '925', buckets), 95);
  assert.strictEqual(kit.getRarityWeightAtIndex(1, '925', buckets), 15);
  assert.strictEqual(kit.getRarityWeightAtIndex(2, '925', buckets), 50);
  // Default buckets when omitted
  assert.strictEqual(kit.getRarityWeightAtIndex(0, '09'), 5);
  assert.strictEqual(kit.getRarityWeightAtIndex(1, '09'), 95);
  // Out of bounds / invalid indices / invalid weightStr / non-digit chars -> neutral 50
  assert.strictEqual(kit.getRarityWeightAtIndex(-1, '925', buckets), 50);
  assert.strictEqual(kit.getRarityWeightAtIndex(3, '925', buckets), 50);
  assert.strictEqual(kit.getRarityWeightAtIndex(1.5, '925', buckets), 50);
  assert.strictEqual(kit.getRarityWeightAtIndex(NaN, '925', buckets), 50);
  assert.strictEqual(kit.getRarityWeightAtIndex('0', '925', buckets), 50);
  assert.strictEqual(kit.getRarityWeightAtIndex(0, null, buckets), 50);
  assert.strictEqual(kit.getRarityWeightAtIndex(0, ' x9', buckets), 50);
  assert.strictEqual(kit.getRarityWeightAtIndex(1, ' x9', buckets), 50);
  assert.strictEqual(kit.getRarityWeightAtIndex(2, ' x9', buckets), 95);

  // 7b. createRarityLookup (exact, normalized, duplicates, object entries, invalid inputs)
  assert.strictEqual(typeof kit.createRarityLookup, 'function');
  const pool = ['Kaka', 'Kaká', 'Erling Haaland', { Name: 'Patrick Kluivert' }];
  const poolWeights = '3895';
  const lookup = kit.createRarityLookup(pool, poolWeights, buckets);
  assert.strictEqual(lookup('Kaka'), 25);
  assert.strictEqual(lookup('Kaká'), 85);
  // Normalized fallback matches first occurrence
  assert.strictEqual(lookup('kaka'), 25);
  assert.strictEqual(lookup('erling haaland'), 95);
  assert.strictEqual(lookup('Patrick Kluivert'), 50);
  assert.strictEqual(lookup('Unknown'), 50);
  assert.strictEqual(lookup(''), 50);
  // Parity with lookupPlayerRarityWeight across all queries
  for (const q of [
    'Kaka',
    'Kaká',
    'kaka',
    'Erling Haaland',
    'erling haaland',
    'Patrick Kluivert',
    'Unknown',
  ]) {
    assert.strictEqual(
      lookup(q),
      kit.lookupPlayerRarityWeight(q, pool, poolWeights, buckets),
      `Parity mismatch for ${q}`
    );
  }
  const emptyLookup = kit.createRarityLookup(null, undefined, buckets);
  assert.strictEqual(emptyLookup('Anyone'), 50);

  // 7c. getSlotRarityBenchmarks WeakMap memoization & cache key invalidation
  let elementReads = 0;
  const rawCandidates = ['Goncalo Guedes', 'Nani', 'Ruben Vezo'];
  const proxiedCandidates = new Proxy(rawCandidates, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/.test(prop)) elementReads++;
      return Reflect.get(target, prop, receiver);
    },
  });
  const bucketsCopy = buckets.slice();
  const bm1 = kit.getSlotRarityBenchmarks(proxiedCandidates, '840', bucketsCopy);
  assert.strictEqual(elementReads, 3, 'First call should scan candidate array once');
  const bm2 = kit.getSlotRarityBenchmarks(proxiedCandidates, '840', bucketsCopy);
  const bm3 = kit.getSlotRarityBenchmarks(proxiedCandidates, '840', buckets.slice());
  assert.strictEqual(elementReads, 3, 'Repeat calls must hit WeakMap cache without re-scanning');
  assert.strictEqual(bm2, bm1, 'Repeat call must return memoized benchmark object');
  assert.strictEqual(bm3, bm1, 'Equivalent buckets values must hit memoized cache');
  assert.deepStrictEqual(bucketsCopy, buckets, 'Caller buckets must not be mutated');

  // Different weightStr invalidates cache key
  const bmDiffWeights = kit.getSlotRarityBenchmarks(proxiedCandidates, '048', bucketsCopy);
  assert.strictEqual(elementReads, 6, 'Different weightStr must trigger a fresh scan');
  assert.strictEqual(bmDiffWeights.mostPopular.name, 'Ruben Vezo');
  assert.strictEqual(bmDiffWeights.rarestPossible.name, 'Goncalo Guedes');

  // Different buckets values invalidate cache key
  const altBuckets = [90, 80, 70, 60, 50, 40, 30, 20, 10, 5];
  const bmDiffBuckets = kit.getSlotRarityBenchmarks(proxiedCandidates, '840', altBuckets);
  assert.strictEqual(elementReads, 9, 'Different buckets must trigger a fresh scan');
  assert.strictEqual(bmDiffBuckets.mostPopular.name, 'Ruben Vezo');
  assert.strictEqual(bmDiffBuckets.mostPopular.weight, 90);
  assert.strictEqual(bmDiffBuckets.rarestPossible.name, 'Goncalo Guedes');
  assert.strictEqual(bmDiffBuckets.rarestPossible.weight, 10);

  // 7d. createRarityLookup & lookupPlayerRarityWeight WeakMap memoization & cache invalidation
  let lookupReads = 0;
  const rawLookupPool = ['Goncalo Guedes', 'Nani', 'Ruben Vezo'];
  const proxiedLookupPool = new Proxy(rawLookupPool, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/.test(prop)) lookupReads++;
      return Reflect.get(target, prop, receiver);
    },
  });
  const lookupBucketsCopy = buckets.slice();
  const l1 = kit.createRarityLookup(proxiedLookupPool, '840', lookupBucketsCopy);
  assert.strictEqual(lookupReads, 3, 'First createRarityLookup call must scan candidates once');
  assert.strictEqual(l1('Goncalo Guedes'), 85);
  assert.strictEqual(l1('ruben vezo'), 5);

  const l2 = kit.createRarityLookup(proxiedLookupPool, '840', lookupBucketsCopy);
  const l3 = kit.createRarityLookup(proxiedLookupPool, '840', buckets.slice());
  assert.strictEqual(l2, l1, 'Repeat createRarityLookup must return memoized lookup function');
  assert.strictEqual(l3, l1, 'Equivalent buckets values must hit memoized lookup cache');
  assert.strictEqual(
    kit.lookupPlayerRarityWeight('Nani', proxiedLookupPool, '840', lookupBucketsCopy),
    35
  );
  assert.strictEqual(
    kit.lookupPlayerRarityWeight('ruben vezo', proxiedLookupPool, '840', buckets.slice()),
    5
  );
  assert.strictEqual(
    lookupReads,
    3,
    'Repeat createRarityLookup and lookupPlayerRarityWeight calls must not re-scan candidates'
  );
  assert.deepStrictEqual(lookupBucketsCopy, buckets, 'Caller buckets must not be mutated');

  // Different weightStr invalidates cache key
  const lDiffWeights = kit.createRarityLookup(proxiedLookupPool, '048', lookupBucketsCopy);
  assert.strictEqual(lookupReads, 6, 'Different weightStr must trigger a fresh lookup scan');
  assert.strictEqual(lDiffWeights('Goncalo Guedes'), 5);
  assert.strictEqual(lDiffWeights('Ruben Vezo'), 85);

  // Different buckets values invalidate cache key
  const lDiffBuckets = kit.createRarityLookup(proxiedLookupPool, '840', altBuckets);
  assert.strictEqual(lookupReads, 9, 'Different buckets must trigger a fresh lookup scan');
  assert.strictEqual(lDiffBuckets('Goncalo Guedes'), 10);
  assert.strictEqual(lDiffBuckets('Ruben Vezo'), 90);

  // Different normFn invalidates middle WeakMap key
  const customNorm = (s) =>
    String(s || '')
      .toUpperCase()
      .replace(/\s+/g, '_');
  const lCustomNorm = kit.createRarityLookup(
    proxiedLookupPool,
    '840',
    lookupBucketsCopy,
    customNorm
  );
  assert.strictEqual(lookupReads, 12, 'Custom normFn must trigger a fresh lookup scan');
  assert.strictEqual(lCustomNorm('GONCALO_GUEDES'), 85);
  assert.strictEqual(
    kit.lookupPlayerRarityWeight(
      'RUBEN_VEZO',
      proxiedLookupPool,
      '840',
      lookupBucketsCopy,
      customNorm
    ),
    5
  );
  assert.strictEqual(lookupReads, 12, 'Repeat call with same custom normFn must hit cache');

  // Changing candidates.length invalidates cache key
  rawLookupPool.push('Diogo Jota');
  const lLonger = kit.createRarityLookup(proxiedLookupPool, '8409', lookupBucketsCopy);
  assert.strictEqual(lookupReads, 16, 'Changing candidates.length must trigger a fresh scan');
  assert.strictEqual(lLonger('Diogo Jota'), 95);
  assert.strictEqual(
    kit.lookupPlayerRarityWeight('Diogo Jota', proxiedLookupPool, '8409', lookupBucketsCopy),
    95
  );
  assert.strictEqual(lookupReads, 16, 'Repeat call after length change must hit cache');
}

// 8. Test live per-slot pick rarity computation, static fallback, and EN/ES modal rendering
{
  const { sandbox: enSb, document: enDoc } = createRuntime('en', 'passport_fc');
  const enKit = enSb.FootyEngineKit;
  const buckets = [5, 10, 15, 25, 35, 50, 65, 75, 85, 95];

  const basePicks = [
    {
      slotKey: '0',
      name: 'Kieran Tierney',
      weight: 35,
      label: '🏴󠁧󠁢󠁳󠁣󠁴󠁿 Scotland',
      candidates: ['Andy Robertson', 'Kieran Tierney', 'Scott McTominay'],
      weightStr: '842',
    },
    {
      slotKey: '1',
      name: 'José Gayà',
      weight: 65,
      label: '🇪🇸 Spain',
      candidates: ['David Silva', 'José Gayà', 'Carlos Soler'],
      weightStr: '962',
    },
    {
      slotKey: '2',
      name: 'Obscure Outside Top25',
      weight: 25,
      label: '🇫🇷 France',
      candidates: ['Karim Benzema', 'Obscure Outside Top25'],
      weightStr: '92',
    },
    {
      slotKey: '3',
      name: null,
      solved: false,
      label: '🇧🇷 Brazil',
      candidates: ['Jonas', 'Neto'],
      weightStr: '60',
    },
  ];

  // 8a. Static summary without liveSlotPicks retains static weights and sets isLiveRarity: false
  const staticSummary = enKit.computeRaritySummary(basePicks, 4, { buckets });
  assert.strictEqual(staticSummary.isLiveRarity, false);
  assert.strictEqual(staticSummary.liveSampleCount, 0);
  assert.strictEqual(staticSummary.rarityScore, 35 + 65 + 25 + 100);
  assert.strictEqual(staticSummary.pickBreakdown[0].slotKey, '0');
  assert.strictEqual(staticSummary.pickBreakdown[0].weight, 35);
  assert.strictEqual(staticSummary.pickBreakdown[0].staticWeight, 35);

  // 8b. Live summary with liveSlotPicks updates percentages, total score, tier, rarestPick, and benchmarks
  const liveSlotPicks = {
    0: {
      total: 184,
      top: { name: 'Andy Robertson', pct: 68 },
      rates: { 'Andy Robertson': 68, 'Kieran Tierney': 4, 'Scott McTominay': 28 },
    },
    1: {
      total: 180,
      top: { name: 'David Silva', pct: 55 },
      // Diacritic-stripped key should still match 'José Gayà'
      rates: { 'David Silva': 55, 'Jose Gaya': 18, 'Carlos Soler': 27 },
    },
    2: {
      total: 120,
      top: { name: 'Karim Benzema', pct: 74 },
      rates: { 'Karim Benzema': 74 },
    },
    3: {
      total: 150,
      top: { name: 'Jonas', pct: 61 },
      rates: { Jonas: 61, Neto: 9 },
    },
  };

  const liveSummary = enKit.computeRaritySummary(staticSummary.pickBreakdown, 4, {
    buckets,
    liveSlotPicks,
    liveSampleCount: 184,
  });
  assert.strictEqual(liveSummary.isLiveRarity, true);
  assert.strictEqual(liveSummary.liveSampleCount, 184);
  // Slot 0: 4, Slot 1: 18, Slot 2 (outside top-25 fallback: max(1, round(100/120)) = 1), Slot 3 (missed): 100
  assert.strictEqual(liveSummary.pickBreakdown[0].weight, 4);
  assert.strictEqual(liveSummary.pickBreakdown[0].mostPopular.name, 'Andy Robertson');
  assert.strictEqual(liveSummary.pickBreakdown[0].mostPopular.weight, 68);
  assert.strictEqual(liveSummary.pickBreakdown[0].rarestPossible.name, 'Kieran Tierney');
  assert.strictEqual(liveSummary.pickBreakdown[0].rarestPossible.weight, 4);
  assert.strictEqual(liveSummary.pickBreakdown[1].weight, 18);
  assert.strictEqual(liveSummary.pickBreakdown[2].weight, 1);
  assert.strictEqual(liveSummary.pickBreakdown[3].solved, false);
  assert.strictEqual(liveSummary.pickBreakdown[3].mostPopular.name, 'Jonas');
  assert.strictEqual(liveSummary.pickBreakdown[3].mostPopular.weight, 61);
  assert.strictEqual(liveSummary.pickBreakdown[3].rarestPossible.name, 'Neto');
  assert.strictEqual(liveSummary.pickBreakdown[3].rarestPossible.weight, 9);
  assert.strictEqual(liveSummary.rarityScore, 4 + 18 + 1 + 100);
  assert.strictEqual(liveSummary.rarestPick.name, 'Obscure Outside Top25');
  assert.strictEqual(liveSummary.rarestPick.weight, 1);

  // 8c. Empty/null liveSlotPicks falls back cleanly to static weights
  const fallbackSummary = enKit.computeRaritySummary(staticSummary.pickBreakdown, 4, {
    buckets,
    liveSlotPicks: {},
    liveSampleCount: 0,
  });
  assert.strictEqual(fallbackSummary.isLiveRarity, false);
  assert.strictEqual(fallbackSummary.rarityScore, staticSummary.rarityScore);
  assert.strictEqual(fallbackSummary.pickBreakdown[0].weight, 35);

  // 8d. Modal rendering in EN for live vs estimated states
  const enModal = new enSb.FootyUI.FootyModal('result-modal');
  enModal.show({
    gameId: 'passport_fc',
    won: false,
    isPartial: true,
    score: 3,
    maxScore: 4,
    streak: 2,
    ...staticSummary,
  });
  const enRowStatic = enDoc.getElementById('modal-rarity-row');
  assert.strictEqual(enRowStatic.getAttribute('data-rarity-source'), 'estimated');
  const enStatusStatic = enDoc.getElementById('modal-rarity-status');
  assert.ok(enStatusStatic && getAllText(enStatusStatic).includes('Estimated'));
  assert.ok(!getAllText(enDoc.getElementById('modal-rarest-pick')).includes('%'));

  // Now render live state in same modal
  enKit.renderModalRarityRow(enRowStatic, liveSummary);
  const enRowLive = enDoc.getElementById('modal-rarity-row');
  assert.strictEqual(enRowLive.getAttribute('data-rarity-source'), 'live');
  assert.ok(enRowLive.title.includes('1%–99%'));
  const enStatusLive = enDoc.getElementById('modal-rarity-status');
  assert.ok(enStatusLive && enStatusLive.className.includes('fa-rarity-status--live'));
  assert.ok(getAllText(enStatusLive).includes('Live community picks'));
  assert.ok(getAllText(enStatusLive).includes('184'));
  assert.strictEqual(enDoc.getElementById('modal-rarity-score').textContent, '123');
  assert.ok(
    getAllText(enDoc.getElementById('modal-rarest-pick')).includes('Obscure Outside Top25 (1%)')
  );
  const enLiveBreakdownText = getAllText(enDoc.getElementById('modal-rarity-breakdown'));
  assert.ok(enLiveBreakdownText.includes('4%'));
  assert.ok(enLiveBreakdownText.includes('68%'));
  assert.ok(enLiveBreakdownText.includes('Picked by 4% of players today'));

  // Live badge HTML includes % and live SR text
  const liveBadgeHtml = enKit.renderRarityBadgeHtml(4, { isLive: true });
  assert.ok(liveBadgeHtml.includes('Picked by 4% of players today'));
  assert.ok(liveBadgeHtml.includes('aria-hidden="true">4%</span>'));

  // 8e. Spanish localization for live vs estimated status and badges
  const { sandbox: esSb, document: esDoc } = createRuntime('es', 'passport_fc');
  const esKit = esSb.FootyEngineKit;
  const esLiveSummary = esKit.computeRaritySummary(basePicks, 4, {
    buckets,
    liveSlotPicks,
    liveSampleCount: 184,
  });
  const esModal = new esSb.FootyUI.FootyModal('result-modal');
  esModal.show({
    gameId: 'passport_fc',
    won: false,
    isPartial: true,
    score: 3,
    maxScore: 4,
    streak: 2,
    ...esLiveSummary,
  });
  const esStatusLive = esDoc.getElementById('modal-rarity-status');
  assert.ok(getAllText(esStatusLive).includes('Elecciones en vivo'));
  assert.ok(getAllText(esStatusLive).includes('184'));
  const esLiveBreakdownText = getAllText(esDoc.getElementById('modal-rarity-breakdown'));
  assert.ok(esLiveBreakdownText.includes('Elegido por el 4% de los jugadores hoy'));

  const esStaticSummary = esKit.computeRaritySummary(basePicks, 4, { buckets });
  esKit.renderModalRarityRow(esDoc.getElementById('modal-rarity-row'), esStaticSummary);
  const esStatusStatic = esDoc.getElementById('modal-rarity-status');
  assert.ok(getAllText(esStatusStatic).includes('Estimado'));

  // 8f. Non-daily routes (liveBenchmarkEligible: false) show static-estimate copy without 20-play unlock text
  enKit.renderModalRarityRow(enRowStatic, {
    ...staticSummary,
    liveBenchmarkEligible: false,
  });
  const enNonDailyStatus = getAllText(enDoc.getElementById('modal-rarity-status')).trim();
  assert.strictEqual(enNonDailyStatus, 'Estimated rarity');
  assert.ok(!enNonDailyStatus.includes('20 plays'));

  esKit.renderModalRarityRow(esDoc.getElementById('modal-rarity-row'), {
    ...esStaticSummary,
    liveBenchmarkEligible: false,
  });
  const esNonDailyStatus = getAllText(esDoc.getElementById('modal-rarity-status')).trim();
  assert.strictEqual(esNonDailyStatus, 'Rareza estimada');
  assert.ok(!esNonDailyStatus.includes('20 partidas'));
}

console.log('test_rarity_scoring.js: all assertions passed');
