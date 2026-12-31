/**
 * tests/test_modal_hierarchy_and_central_stats.js
 * Deterministic zero-dependency Node VM tests for:
 *  - Paired #fa-modal-action-zone (#fa-modal-daily-progress + #fa-modal-next-game-wrap)
 *    anchored directly after statsBox (or #modal-rarity-row)
 *  - Async sections (#modal-community-benchmark, static/dynamic #modal-gif-container,
 *    #fa-modal-daily-lb) positioned strictly below #fa-modal-action-zone
 *  - Centralized #modal-best population (opts.bestStreak, storage fallback, active-streak clamp)
 *    across EN and ES for fresh finish and page reload
 *  - club_connect scoreId: 'modal-guessed-in', scoreText / preserveScoreText guards,
 *    #modal-time-wrap inside statsBox, and #modal-community-benchmark above #fa-modal-close-row
 *  - Defensive statsBox fallback when scoreId is omitted/null
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.join(__dirname, '..');
const FOOTY_I18N_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-i18n.js'), 'utf8');
const FOOTY_UI_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
const CLUB_CONNECT_SRC = fs.readFileSync(
  path.join(REPO_ROOT, 'src', 'engines', 'club_connect.js'),
  'utf8'
);

function createNode(tagName = 'DIV', id = '') {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  const el = {
    tagName: tagName.toUpperCase(),
    nodeType: 1,
    id,
    className: '',
    href: '',
    innerHTML: '',
    textContent: '',
    style: { setProperty: () => {} },
    dataset: {},
    children: [],
    parentElement: null,
    parentNode: null,
    get nextSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 && idx + 1 < this.parentElement.children.length
        ? this.parentElement.children[idx + 1]
        : null;
    },
    get firstElementChild() {
      return this.children[0] || null;
    },
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
      if (k === 'id') this.id = String(v);
      if (k === 'href') this.href = String(v);
    },
    getAttribute(k) {
      if (k === 'id') return this.id || null;
      if (k === 'href') return this.href || attrs.href || null;
      return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
    },
    hasAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k);
    },
    removeAttribute(k) {
      delete attrs[k];
    },
    appendChild(child) {
      if (!child) return child;
      if (child.parentElement) {
        const prev = child.parentElement.children.indexOf(child);
        if (prev >= 0) child.parentElement.children.splice(prev, 1);
      }
      child.parentElement = this;
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    insertBefore(newNode, refNode) {
      if (!newNode) return newNode;
      if (newNode === refNode) return newNode;
      if (newNode.parentElement) {
        const prev = newNode.parentElement.children.indexOf(newNode);
        if (prev >= 0) newNode.parentElement.children.splice(prev, 1);
      }
      newNode.parentElement = this;
      newNode.parentNode = this;
      const idx = refNode ? this.children.indexOf(refNode) : -1;
      if (idx >= 0) {
        this.children.splice(idx, 0, newNode);
      } else {
        this.children.push(newNode);
      }
      return newNode;
    },
    remove() {
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        this.parentElement = null;
        this.parentNode = null;
      }
    },
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter((h) => h !== fn);
    },
    querySelector(sel) {
      if (!sel) return null;
      const idMatch = sel.match(/^#([A-Za-z0-9_-]+)$/);
      if (idMatch) {
        const targetId = idMatch[1];
        for (const c of this.children) {
          if (c.id === targetId) return c;
          const deep = c.querySelector(sel);
          if (deep) return deep;
        }
        return null;
      }
      if (sel.startsWith('.')) {
        const cls = sel.slice(1);
        for (const c of this.children) {
          if (c.classList.contains(cls) || String(c.className).split(/\s+/).includes(cls)) {
            return c;
          }
          const deep = c.querySelector(sel);
          if (deep) return deep;
        }
      }
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
  return el;
}

function createModalEnv({
  url = 'https://playmaker.best/games/anyone_but.html',
  scoreId = 'modal-score',
  includeStaticGif = false,
  includeAnswerBlock = false,
} = {}) {
  const parsed = new URL(url);
  const isEs = parsed.pathname === '/es' || parsed.pathname.startsWith('/es/');
  const store = { playmaker_cookie_consent: 'granted' };

  const body = createNode('BODY', 'body');
  const modal = createNode('DIV', 'result-modal');
  modal.classList.add('hidden');
  const modalCard = createNode('DIV', '');
  modalCard.classList.add('fa-modal-card');
  modalCard.className = 'fa-modal-card';
  modal.appendChild(modalCard);
  body.appendChild(modal);

  const closeBtn = createNode('BUTTON', 'modal-close-btn');
  const iconEl = createNode('SPAN', 'modal-icon');
  const headerWrap = createNode('DIV', 'modal-header-wrap');
  const titleEl = createNode('H2', 'modal-title');
  const msgEl = createNode('P', 'modal-message');
  headerWrap.appendChild(titleEl);
  headerWrap.appendChild(msgEl);

  modalCard.appendChild(closeBtn);
  modalCard.appendChild(iconEl);
  modalCard.appendChild(headerWrap);

  if (includeStaticGif) {
    const staticGifWrap = createNode('DIV', 'modal-gif-container');
    staticGifWrap.classList.add('hidden');
    const staticGifImg = createNode('IMG', 'modal-gif');
    staticGifWrap.appendChild(staticGifImg);
    modalCard.appendChild(staticGifWrap);
  }

  if (includeAnswerBlock) {
    const answerBlock = createNode('DIV', 'modal-answer-block');
    const clubName = createNode('SPAN', 'modal-club-name');
    answerBlock.appendChild(clubName);
    modalCard.appendChild(answerBlock);
  }

  const statsBox = createNode('DIV', 'modal-stats-box');
  const scoreCol = createNode('DIV', '');
  const scoreEl = createNode('SPAN', scoreId);
  scoreCol.appendChild(scoreEl);
  const streakCol = createNode('DIV', '');
  const streakEl = createNode('SPAN', 'modal-streak');
  streakEl.textContent = '0';
  streakCol.appendChild(streakEl);
  const bestCol = createNode('DIV', '');
  const bestEl = createNode('SPAN', 'modal-best');
  bestEl.textContent = '0';
  bestCol.appendChild(bestEl);

  statsBox.appendChild(scoreCol);
  statsBox.appendChild(streakCol);
  statsBox.appendChild(bestCol);
  modalCard.appendChild(statsBox);

  const bitWrapper = createNode('DIV', 'bit-wrapper');
  bitWrapper.classList.add('hidden');
  const bitContainer = createNode('DIV', 'back-in-time-container');
  bitWrapper.appendChild(bitContainer);
  modalCard.appendChild(bitWrapper);

  const actionGroup = createNode('DIV', 'modal-action-buttons');
  const shareBtn = createNode('BUTTON', 'modal-share-btn');
  const closeBtn2 = createNode('BUTTON', 'modal-close-btn2');
  actionGroup.appendChild(shareBtn);
  actionGroup.appendChild(closeBtn2);
  modalCard.appendChild(actionGroup);

  const doc = {
    nodeType: 9,
    readyState: 'loading',
    referrer: '',
    documentElement: {
      lang: isEs ? 'es' : 'en',
      style: { setProperty: () => {} },
    },
    head: createNode('HEAD', 'head'),
    body,
    createElement: (tag) => createNode(tag, ''),
    getElementById: (id) => {
      if (!id) return null;
      if (id === 'result-modal') return modal;
      return body.querySelector(`#${id}`);
    },
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const mockWin = {
    location: {
      href: url,
      origin: parsed.origin,
      hostname: parsed.hostname,
      pathname: parsed.pathname,
      search: parsed.search,
      hash: parsed.hash,
    },
    document: doc,
    gtag: () => {},
    dataLayer: [],
    fetch: () =>
      Promise.resolve({
        ok: true,
        text: () => Promise.resolve(JSON.stringify({ status: 'success' })),
        json: () => Promise.resolve({ status: 'success' }),
      }),
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false }),
  };

  const sandbox = {
    window: mockWin,
    self: mockWin,
    document: doc,
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => {
        store[k] = String(v);
      },
      removeItem: (k) => {
        delete store[k];
      },
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    navigator: { onLine: false, userAgent: 'node-test' },
    fetch: mockWin.fetch,
    gtag: mockWin.gtag,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    URL,
    URLSearchParams,
    console,
    Date,
    Math,
    JSON,
    Promise,
  };
  mockWin.localStorage = sandbox.localStorage;
  mockWin.sessionStorage = sandbox.sessionStorage;
  mockWin.navigator = sandbox.navigator;

  vm.createContext(sandbox);
  vm.runInContext(FOOTY_I18N_CODE, sandbox);
  vm.runInContext(FOOTY_UI_CODE, sandbox);

  return {
    sandbox,
    FootyUI: sandbox.window.FootyUI,
    doc,
    modal,
    modalCard,
    statsBox,
    scoreEl,
    streakEl,
    bestEl,
    store,
  };
}

// ── 1. Action zone pairs progress + CTA directly after stats, above async sections ──
{
  const env = createModalEnv({
    url: 'https://playmaker.best/games/top_transfers.html',
    includeStaticGif: true,
  });
  const modal = new env.FootyUI.FootyModal({
    modalId: 'result-modal',
    scoreId: 'modal-score',
    streakId: 'modal-streak',
  });
  modal.show({
    gameId: 'top_transfers',
    puzzleNum: 10,
    won: true,
    outcome: 'win',
    score: 9,
    maxScore: 10,
    streak: 2,
    bestStreak: 6,
    solveTimeSec: 52,
    isRestore: true,
  });

  const emojiPreview = env.doc.getElementById('modal-emoji-preview');
  const actionZone = env.doc.getElementById('fa-modal-action-zone');
  const progressEl = env.doc.getElementById('fa-modal-daily-progress');
  const ctaWrap = env.doc.getElementById('fa-modal-next-game-wrap');
  const shareRow = env.doc.getElementById('modal-action-buttons');
  const benchEl = env.doc.getElementById('modal-community-benchmark');
  const gifEl = env.doc.getElementById('modal-gif-container');
  const secondaryDrawer = env.doc.getElementById('fa-modal-secondary-drawer');
  const secondaryBody = env.doc.getElementById('fa-modal-secondary-body');
  const nameWrap = env.doc.getElementById('fa-challenge-name-wrap');
  const bitWrapper = env.doc.getElementById('bit-wrapper');
  const ocEl = env.doc.getElementById('fa-modal-open-challenge');
  const lbEl = env.doc.getElementById('fa-modal-daily-lb');
  const closeRow = env.doc.getElementById('fa-modal-close-row');

  assert.ok(emojiPreview, 'Expected #modal-emoji-preview to be created');
  assert.ok(actionZone, 'Expected #fa-modal-action-zone to be created');
  assert.ok(secondaryDrawer, 'Expected #fa-modal-secondary-drawer to be created');
  assert.strictEqual(
    secondaryDrawer.tagName,
    'DETAILS',
    '#fa-modal-secondary-drawer must be a native <details> element'
  );
  assert.strictEqual(
    Boolean(secondaryDrawer.open),
    false,
    '#fa-modal-secondary-drawer must default to collapsed when no active open challenge exists'
  );
  assert.strictEqual(
    actionZone.getAttribute('aria-label'),
    'Daily progress and next puzzle',
    'EN action zone should have English aria-label'
  );
  assert.strictEqual(
    ctaWrap.parentElement,
    actionZone,
    '#fa-modal-next-game-wrap must be inside #fa-modal-action-zone'
  );
  assert.strictEqual(
    shareRow.parentElement,
    actionZone,
    'Share action row must be inside #fa-modal-action-zone'
  );
  assert.strictEqual(
    progressEl.parentElement,
    actionZone,
    '#fa-modal-daily-progress must be inside #fa-modal-action-zone'
  );
  assert.strictEqual(
    actionZone.children[0].id,
    shareRow.id,
    'Share action row must be first inside #fa-modal-action-zone'
  );
  assert.strictEqual(
    actionZone.children[1].id,
    ctaWrap.id,
    'CTA wrap must follow share actions inside #fa-modal-action-zone'
  );
  assert.strictEqual(
    actionZone.children[2].id,
    progressEl.id,
    'Progress bar must follow CTA wrap inside #fa-modal-action-zone'
  );

  const ids = env.modalCard.children.map((c) => c.id);
  const idxStats = ids.indexOf('modal-stats-box');
  const idxEmoji = ids.indexOf('modal-emoji-preview');
  const idxAction = ids.indexOf('fa-modal-action-zone');
  const idxBench = ids.indexOf('modal-community-benchmark');
  const idxGif = ids.indexOf('modal-gif-container');
  const idxDrawer = ids.indexOf('fa-modal-secondary-drawer');
  const idxClose = ids.indexOf('fa-modal-close-row');

  assert.strictEqual(
    idxEmoji,
    idxStats + 1,
    '#modal-emoji-preview must sit directly after statsBox'
  );
  assert.strictEqual(
    idxAction,
    idxEmoji + 1,
    'Action zone must sit directly after #modal-emoji-preview'
  );
  assert.ok(benchEl && idxBench > idxAction, 'Benchmark must sit below action zone');
  assert.ok(gifEl && idxGif > idxAction, 'Static GIF container must relocate below action zone');
  assert.ok(idxDrawer > idxAction, 'Secondary drawer must sit below action zone');
  assert.strictEqual(
    nameWrap.parentElement,
    secondaryBody,
    '#fa-challenge-name-wrap must live inside #fa-modal-secondary-drawer'
  );
  assert.strictEqual(
    bitWrapper.parentElement,
    secondaryBody,
    '#bit-wrapper must live inside #fa-modal-secondary-drawer'
  );
  assert.strictEqual(
    ocEl.parentElement,
    secondaryBody,
    '#fa-modal-open-challenge must live inside #fa-modal-secondary-drawer'
  );
  assert.strictEqual(
    lbEl.parentElement,
    secondaryBody,
    '#fa-modal-daily-lb must live inside #fa-modal-secondary-drawer'
  );
  assert.ok(
    closeRow && closeRow.parentElement === env.modalCard && idxClose > idxDrawer,
    'Close row stays at bottom outside #fa-modal-secondary-drawer'
  );
  console.log(
    '✓ 1. Share card precedes action zone directly after stats, with secondary widgets inside drawer'
  );
}

// ── 2. Action zone sits directly after statsBox, above #modal-rarity-row & ES aria-label ──
{
  const env = createModalEnv({
    url: 'https://playmaker.best/es/games/anyone_but.html',
    includeStaticGif: true,
  });
  const modal = new env.FootyUI.FootyModal({
    modalId: 'result-modal',
    scoreId: 'modal-score',
    streakId: 'modal-streak',
  });
  modal.show({
    gameId: 'anyone_but',
    puzzleNum: 12,
    won: true,
    outcome: 'win',
    score: 8,
    maxScore: 8,
    streak: 4,
    arcadeStreak: 4,
    streakFreezes: 2,
    rarityScore: 112,
    isRestore: true,
  });

  const ids = env.modalCard.children.map((c) => c.id);
  const idxStats = ids.indexOf('modal-stats-box');
  const idxEmoji = ids.indexOf('modal-emoji-preview');
  const idxAction = ids.indexOf('fa-modal-action-zone');
  const idxRarity = ids.indexOf('modal-rarity-row');
  const idxBench = ids.indexOf('modal-community-benchmark');
  const idxGif = ids.indexOf('modal-gif-container');
  const idxDrawer = ids.indexOf('fa-modal-secondary-drawer');
  const arcadeRow = env.doc.getElementById('modal-arcade-streak-row');
  const secondaryBody = env.doc.getElementById('fa-modal-secondary-body');
  assert.strictEqual(
    idxEmoji,
    idxStats + 1,
    '#modal-emoji-preview must sit directly after statsBox even when #modal-rarity-row is visible'
  );
  assert.strictEqual(
    idxAction,
    idxEmoji + 1,
    '#fa-modal-action-zone must sit directly after #modal-emoji-preview'
  );
  assert.strictEqual(
    arcadeRow.parentElement,
    secondaryBody,
    '#modal-arcade-streak-row must live inside #fa-modal-secondary-drawer'
  );
  assert.ok(
    idxRarity > idxAction && idxRarity < idxBench && idxBench < idxGif && idxGif < idxDrawer,
    '#modal-rarity-row must sit below #fa-modal-action-zone and above benchmark, GIF, and secondary drawer'
  );
  assert.strictEqual(
    env.doc.getElementById('fa-modal-action-zone').getAttribute('aria-label'),
    'Progreso diario y siguiente juego',
    'ES action zone must use Spanish aria-label'
  );
  assert.strictEqual(
    env.doc.getElementById('fa-modal-milestone-banner'),
    null,
    'Non-milestone day 4 must not render #fa-modal-milestone-banner'
  );
  assert.strictEqual(
    env.doc.getElementById('modal-streak-milestone'),
    null,
    'Legacy #modal-streak-milestone must not render'
  );
  assert.strictEqual(
    env.doc.getElementById('fa-modal-streak-milestone'),
    null,
    'Legacy #fa-modal-streak-milestone must not render'
  );
  console.log(
    '✓ 2. Action zone anchors after statsBox above #modal-rarity-row and localizes ES aria-label'
  );
}

// ── 3. Centralized #modal-best on fresh finish and reload across 6 modes (EN + ES) ──
{
  const modes = [
    'anyone_but',
    'passport_fc',
    'linem_up',
    'transfer_destination',
    'top_transfers',
    'top_scorers',
  ];
  const today = new Date().toISOString().slice(0, 10);
  for (const lang of ['en', 'es']) {
    for (const gameId of modes) {
      const base =
        lang === 'es'
          ? `https://playmaker.best/es/games/${gameId}.html`
          : `https://playmaker.best/games/${gameId}.html`;
      const env = createModalEnv({ url: base });
      env.store[`footy_v2_${gameId}`] = JSON.stringify({
        played: 10,
        won: 8,
        streak: 2,
        bestStreak: 9,
        lastPlayedDate: today,
        lastPuzzleNum: 5,
        history: { 5: { won: true, outcome: 'win', score: 8, maxScore: 10, date: today } },
      });

      const modal = new env.FootyUI.FootyModal({
        modalId: 'result-modal',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
      });

      // Fresh finish without opts.bestStreak -> falls back to storage bestStreak (9)
      modal.show({
        gameId,
        puzzleNum: 5,
        won: true,
        outcome: 'win',
        score: 8,
        maxScore: 10,
        streak: 2,
      });
      assert.strictEqual(
        env.bestEl.textContent,
        '9',
        `Expected persisted bestStreak 9 on fresh finish for ${gameId} (${lang})`
      );

      // Page reload (isRestore: true) without opts.bestStreak -> still shows 9
      env.bestEl.textContent = '0';
      modal.show({
        gameId,
        puzzleNum: 5,
        won: true,
        outcome: 'win',
        score: 8,
        maxScore: 10,
        streak: 2,
        isRestore: true,
      });
      assert.strictEqual(
        env.bestEl.textContent,
        '9',
        `Expected persisted bestStreak 9 on reload for ${gameId} (${lang})`
      );

      // Active streak exceeding stored bestStreak clamps up to active streak
      modal.show({
        gameId,
        puzzleNum: 6,
        won: true,
        outcome: 'win',
        score: 10,
        maxScore: 10,
        streak: 12,
        isRestore: true,
      });
      assert.strictEqual(
        env.bestEl.textContent,
        '12',
        `Expected #modal-best to clamp up to active streak 12 for ${gameId} (${lang})`
      );
    }
  }
  console.log('✓ 3. Centralized #modal-best verified across all 6 modes in EN and ES');
}

// ── 4. club_connect wiring, custom card label preservation, Solve Time & Benchmark anchoring ──
{
  assert.ok(
    CLUB_CONNECT_SRC.includes("scoreId: 'modal-guessed-in'"),
    'src/engines/club_connect.js must configure scoreId: modal-guessed-in'
  );
  assert.ok(
    CLUB_CONNECT_SRC.includes('scoreText: guessedInText'),
    'src/engines/club_connect.js must pass scoreText: guessedInText to modal.show'
  );

  for (const [label, won, score] of [
    ['1 card', true, 1],
    ['3 cards', true, 3],
    ['—', false, 0],
  ]) {
    const env = createModalEnv({
      url: 'https://playmaker.best/games/club_connect.html',
      scoreId: 'modal-guessed-in',
      includeAnswerBlock: true,
    });
    const modal = new env.FootyUI.FootyModal({
      modalId: 'result-modal',
      scoreId: 'modal-guessed-in',
      streakId: 'modal-streak',
      extraInfoId: 'modal-club-name',
    });
    modal.show({
      gameId: 'club_connect',
      puzzleNum: 42,
      won,
      outcome: won ? 'win' : 'loss',
      score,
      scoreText: label,
      maxScore: 5,
      streak: won ? 4 : 0,
      bestStreak: 6,
      solveTimeSec: 38,
      isRestore: true,
    });

    assert.strictEqual(
      env.scoreEl.textContent,
      label,
      `club_connect must preserve custom Guessed In text "${label}"`
    );
    assert.strictEqual(env.bestEl.textContent, '6', 'club_connect must populate #modal-best');
    const timeWrap = env.doc.getElementById('modal-time-wrap');
    assert.ok(timeWrap && !timeWrap.classList.contains('hidden'), 'Solve Time must be visible');
    assert.strictEqual(
      timeWrap.parentElement,
      env.statsBox,
      '#modal-time-wrap must render inside statsBox'
    );

    const ids = env.modalCard.children.map((c) => c.id);
    const idxStats = ids.indexOf('modal-stats-box');
    const idxEmoji = ids.indexOf('modal-emoji-preview');
    const idxAction = ids.indexOf('fa-modal-action-zone');
    const idxBench = ids.indexOf('modal-community-benchmark');
    const idxClose = ids.indexOf('fa-modal-close-row');
    assert.ok(
      idxEmoji === idxStats + 1 && idxAction === idxEmoji + 1,
      'Share card and action zone sit directly after stats in club_connect'
    );
    assert.ok(
      idxBench > idxAction && idxBench < idxClose,
      'Benchmark must render below stats/action-zone and above #fa-modal-close-row'
    );
  }
  console.log('✓ 4. club_connect preserves card label, renders Solve Time, and anchors Benchmark');
}

// ── 5. Defensive statsBox fallback when scoreId is null & preserveScoreText guard ──
{
  const env = createModalEnv({
    url: 'https://playmaker.best/games/club_connect.html',
    scoreId: 'modal-guessed-in',
  });
  env.scoreEl.textContent = '2 tarjetas';
  const modalNoScore = new env.FootyUI.FootyModal({
    modalId: 'result-modal',
    scoreId: null,
    streakId: 'modal-streak',
  });
  modalNoScore.show({
    gameId: 'club_connect',
    puzzleNum: 43,
    won: true,
    outcome: 'win',
    score: 2,
    maxScore: 5,
    streak: 1,
    bestStreak: 4,
    solveTimeSec: 25,
    isRestore: true,
  });

  const timeWrap = env.doc.getElementById('modal-time-wrap');
  assert.ok(
    timeWrap && timeWrap.parentElement === env.statsBox,
    'Fallback anchors #modal-time-wrap'
  );
  const ids = env.modalCard.children.map((c) => c.id);
  assert.ok(
    ids.indexOf('modal-community-benchmark') < ids.indexOf('fa-modal-close-row'),
    'Fallback anchors #modal-community-benchmark above #fa-modal-close-row'
  );

  const modalPreserve = new env.FootyUI.FootyModal({
    modalId: 'result-modal',
    scoreId: 'modal-guessed-in',
    streakId: 'modal-streak',
  });
  modalPreserve.show({
    gameId: 'club_connect',
    puzzleNum: 43,
    won: true,
    outcome: 'win',
    score: 2,
    maxScore: 5,
    preserveScoreText: true,
    streak: 1,
    isRestore: true,
  });
  assert.strictEqual(
    env.scoreEl.textContent,
    '2 tarjetas',
    'preserveScoreText: true must keep existing scoreEl textContent intact'
  );
  console.log('✓ 5. Defensive statsBox fallback and preserveScoreText guard verified');
}

// ── 6. Unified streak milestone banner & strict open-answer DOM order (EN & ES) ──
{
  const openAnswerModes = ['passport_fc', 'anyone_but', 'player_chain', 'this_and_that'];
  for (const lang of ['en', 'es']) {
    for (const gameId of openAnswerModes) {
      const url =
        lang === 'es'
          ? `https://playmaker.best/es/games/${gameId}.html`
          : `https://playmaker.best/games/${gameId}.html`;
      const env = createModalEnv({ url, includeStaticGif: true });
      const modal = new env.FootyUI.FootyModal({
        modalId: 'result-modal',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
      });

      // Exact milestone win (day 7): exactly one unified banner inside #fa-modal-action-zone
      modal.show({
        gameId,
        puzzleNum: 42,
        won: true,
        outcome: 'win',
        score: 4,
        maxScore: 4,
        streak: 7,
        bestStreak: 7,
        arcadeStreak: 7,
        arcadeStreakMilestone: 7,
        streakFreezes: 2,
        rarityScore: 142,
        newlyUnlockedMilestones: [
          {
            id: 'streak_7',
            category: 'streak',
            target: 7,
            accent: 'amber',
            icon: 'flame',
            priority: 21,
          },
        ],
        skipConfetti: true,
      });

      const actionZone = env.doc.getElementById('fa-modal-action-zone');
      const unifiedBanner = env.doc.getElementById('fa-modal-milestone-banner');
      assert.ok(unifiedBanner, `${gameId} (${lang}) day 7 must render #fa-modal-milestone-banner`);
      assert.strictEqual(
        unifiedBanner.parentElement,
        actionZone,
        'Unified milestone banner must render inside #fa-modal-action-zone'
      );
      assert.strictEqual(unifiedBanner.getAttribute('role'), 'status');
      assert.strictEqual(unifiedBanner.getAttribute('aria-live'), 'polite');
      assert.strictEqual(unifiedBanner.getAttribute('data-badge-id'), 'streak_7');
      assert.strictEqual(unifiedBanner.getAttribute('data-milestone-tier'), '7');
      assert.strictEqual(
        env.doc.getElementById('modal-streak-milestone'),
        null,
        'Legacy #modal-streak-milestone must never render alongside unified banner'
      );
      assert.strictEqual(
        env.doc.getElementById('fa-modal-streak-milestone'),
        null,
        'Legacy #fa-modal-streak-milestone must never render alongside unified banner'
      );

      const ids = env.modalCard.children.map((c) => c.id);
      const idxStats = ids.indexOf('modal-stats-box');
      const idxEmoji = ids.indexOf('modal-emoji-preview');
      const idxAction = ids.indexOf('fa-modal-action-zone');
      const idxRarity = ids.indexOf('modal-rarity-row');
      const idxBench = ids.indexOf('modal-community-benchmark');
      const idxGif = ids.indexOf('modal-gif-container');
      const idxDrawer = ids.indexOf('fa-modal-secondary-drawer');
      const arcadeRow = env.doc.getElementById('modal-arcade-streak-row');
      const secondaryBody = env.doc.getElementById('fa-modal-secondary-body');
      assert.strictEqual(idxEmoji, idxStats + 1, `${gameId} (${lang}) share card after statsBox`);
      assert.strictEqual(
        idxAction,
        idxEmoji + 1,
        `${gameId} (${lang}) action zone after #modal-emoji-preview`
      );
      assert.strictEqual(
        arcadeRow.parentElement,
        secondaryBody,
        `${gameId} (${lang}) #modal-arcade-streak-row inside #fa-modal-secondary-drawer`
      );
      assert.ok(
        idxStats < idxEmoji &&
          idxEmoji < idxAction &&
          idxAction < idxRarity &&
          idxRarity < idxBench &&
          idxBench < idxGif &&
          idxGif < idxDrawer,
        `${gameId} (${lang}) strict order violated: ${ids.join(' -> ')}`
      );

      // Non-milestone win with streak >= 3 (day 8): zero streak milestone banners
      modal.show({
        gameId,
        puzzleNum: 43,
        won: true,
        outcome: 'win',
        score: 4,
        maxScore: 4,
        streak: 8,
        bestStreak: 8,
        arcadeStreak: 8,
        arcadeStreakMilestone: null,
        streakFreezes: 2,
        rarityScore: 142,
        skipConfetti: true,
      });
      assert.strictEqual(
        env.doc.getElementById('fa-modal-milestone-banner'),
        null,
        `${gameId} (${lang}) non-milestone day 8 must render zero milestone banners`
      );
      assert.strictEqual(env.doc.getElementById('modal-streak-milestone'), null);
      assert.strictEqual(env.doc.getElementById('fa-modal-streak-milestone'), null);
    }
  }
  console.log(
    '✓ 6. Unified streak milestone banner & strict open-answer DOM order verified (EN & ES)'
  );
}

// ── 7. Back-in-Time archive paths never render #fa-modal-milestone-banner ──
{
  const archiveUrls = [
    'https://playmaker.best/games/player_chain_p42.html',
    'https://playmaker.best/es/games/player_chain_d42.html',
  ];
  for (const url of archiveUrls) {
    const env = createModalEnv({ url, includeStaticGif: true });
    const modal = new env.FootyUI.FootyModal({
      modalId: 'result-modal',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });

    // Omit opts.isBackInTime to mirror player_chain.js on archive pages
    modal.show({
      gameId: 'player_chain',
      puzzleNum: 42,
      won: true,
      outcome: 'win',
      score: 4,
      maxScore: 4,
      streak: 7,
      bestStreak: 7,
      arcadeStreak: 7,
      arcadeStreakMilestone: 7,
      skipConfetti: true,
    });
    assert.strictEqual(
      env.doc.getElementById('fa-modal-milestone-banner'),
      null,
      `Archive path (${url}) must never render #fa-modal-milestone-banner`
    );
  }
  console.log('✓ 7. Back-in-Time archive paths suppress #fa-modal-milestone-banner');
}

// ── 8. Compact repair strip stays inside #modal-arcade-streak-row below #fa-modal-action-zone ──
{
  const todayIso = new Date().toISOString().slice(0, 10);
  const shiftIso = (iso, delta) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
  };
  const priorDays = [-5, -4, -3, -2].map((delta) => shiftIso(todayIso, delta));

  const env = createModalEnv({
    url: 'https://playmaker.best/games/top_transfers.html',
    includeStaticGif: true,
  });
  const todayNum = env.FootyUI.getGamePuzzleNum('top_transfers', todayIso);
  env.sandbox.localStorage.setItem(
    'footy_v2_top_transfers',
    JSON.stringify({
      played: 5,
      won: 5,
      streak: 1,
      bestStreak: 4,
      lastPlayedDate: todayIso,
      lastPuzzleNum: todayNum,
      history: {
        ...Object.fromEntries(
          priorDays.map((date, idx) => [
            String(50 + idx),
            { won: true, score: 5, maxScore: 5, date },
          ])
        ),
        [String(todayNum)]: { won: true, outcome: 'win', score: 5, maxScore: 5, date: todayIso },
      },
    })
  );
  env.sandbox.localStorage.setItem(
    'footy_v2_arcade_streak',
    JSON.stringify({
      version: 1,
      current: 1,
      best: 4,
      freezes: 0,
      lastPlayedDate: todayIso,
      lastEarnedAtStreak: 0,
      frozenDates: [],
      repairedDates: [],
    })
  );

  const modal = new env.FootyUI.FootyModal({
    modalId: 'result-modal',
    scoreId: 'modal-score',
    streakId: 'modal-streak',
  });
  modal.show({
    gameId: 'top_transfers',
    puzzleNum: todayNum,
    won: true,
    outcome: 'win',
    score: 5,
    maxScore: 5,
    streak: 1,
    bestStreak: 4,
    skipConfetti: true,
  });

  const ids = env.modalCard.children.map((c) => c.id);
  const idxAction = ids.indexOf('fa-modal-action-zone');
  const idxDrawer = ids.indexOf('fa-modal-secondary-drawer');
  assert.ok(idxAction !== -1 && idxDrawer !== -1 && idxAction < idxDrawer);
  const arcadeRow = env.doc.getElementById('modal-arcade-streak-row');
  const secondaryBody = env.doc.getElementById('fa-modal-secondary-body');
  assert.strictEqual(
    arcadeRow.parentElement,
    secondaryBody,
    '#modal-arcade-streak-row must live inside #fa-modal-secondary-drawer'
  );
  assert.ok(
    arcadeRow.innerHTML.includes('id="modal-arcade-repair-strip"'),
    '#modal-arcade-repair-strip must render inside #modal-arcade-streak-row'
  );
  console.log(
    '✓ 8. Compact repair strip anchors inside #modal-arcade-streak-row in #fa-modal-secondary-drawer'
  );
}

console.log('All modal hierarchy & central stats tests passed!');
