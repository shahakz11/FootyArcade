/**
 * tests/test_modal_guess_timeline.js
 * Deterministic zero-dependency Node VM tests for the #modal-guess-timeline
 * turn-by-turn guess & clue timeline drawer:
 *  - Shared FootyEngineKit schema helpers (normalizeGuessHistory, appendGuessHistory,
 *    computeGuessTimelineSummary) and 40-step cap
 *  - renderModalGuessTimeline DOM structure, 3-metric summary strip, ARIA disclosure
 *    semantics, click/keyboard toggle, and EN/ES localization
 *  - FootyModal.show() placement strictly above #modal-community-benchmark,
 *    hiding on empty/omitted guessHistory, and hiding for open-answer rarity modes
 *  - FootyStorage.recordResult 40-step cap and reload round-trip
 *  - Static engine contract verification across all 8 deductive and list modes
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.join(__dirname, '..');
const FOOTY_I18N_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-i18n.js'), 'utf8');
const FOOTY_UI_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
const ENGINE_KIT_CODE = fs.readFileSync(
  path.join(REPO_ROOT, 'games', 'footy-engine-kit.js'),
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
      if (!newNode || newNode === refNode) return newNode;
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
    dispatchEvent(evt) {
      const list = listeners[evt.type] || [];
      list.forEach((fn) => fn(evt));
      return true;
    },
    click() {
      this.dispatchEvent({ type: 'click', target: this, preventDefault() {} });
    },
    focus() {},
    querySelector(sel) {
      const all = this.querySelectorAll(sel);
      return all[0] || null;
    },
    querySelectorAll(sel) {
      const results = [];
      const matches = (node) => {
        if (!sel) return false;
        if (sel.startsWith('#')) return node.id === sel.slice(1);
        if (sel.startsWith('.')) {
          const cls = sel.slice(1);
          return (
            node.classList.contains(cls) ||
            String(node.className || '')
              .split(/\s+/)
              .includes(cls)
          );
        }
        return node.tagName === sel.toUpperCase();
      };
      const walk = (node) => {
        for (const child of node.children) {
          if (matches(child)) results.push(child);
          walk(child);
        }
      };
      walk(this);
      return results;
    },
  };
  return el;
}

function createSandbox({ lang = 'en' } = {}) {
  const store = new Map();
  const rootNodes = new Map();

  const modalEl = createNode('DIV', 'result-modal');
  modalEl.classList.add('hidden');
  const modalBox = createNode('DIV', 'result-modal-box');
  modalBox.className = 'modal-box';
  modalEl.appendChild(modalBox);

  const iconEl = createNode('DIV', 'modal-icon');
  const titleEl = createNode('H2', 'modal-title');
  const msgEl = createNode('P', 'modal-message');
  const statsBox = createNode('DIV', 'modal-stats-box');
  const scoreEl = createNode('SPAN', 'modal-score');
  const streakEl = createNode('SPAN', 'modal-streak');
  const bestEl = createNode('SPAN', 'modal-best');
  statsBox.appendChild(scoreEl);
  statsBox.appendChild(streakEl);
  statsBox.appendChild(bestEl);

  const benchEl = createNode('DIV', 'modal-community-benchmark');
  const bitEl = createNode('DIV', 'back-in-time-container');
  const closeRow = createNode('DIV', 'fa-modal-close-row');

  modalBox.appendChild(iconEl);
  modalBox.appendChild(titleEl);
  modalBox.appendChild(msgEl);
  modalBox.appendChild(statsBox);
  modalBox.appendChild(benchEl);
  modalBox.appendChild(bitEl);
  modalBox.appendChild(closeRow);

  const body = createNode('BODY', '');
  body.appendChild(modalEl);

  const findById = (node, id) => {
    if (node.id === id) return node;
    for (const child of node.children) {
      const hit = findById(child, id);
      if (hit) return hit;
    }
    return null;
  };

  const document = {
    documentElement: { lang },
    body,
    head: createNode('HEAD', ''),
    readyState: 'loading',
    getElementById(id) {
      return findById(body, id) || rootNodes.get(id) || null;
    },
    createElement(tag) {
      return createNode(tag);
    },
    createTextNode(txt) {
      return { nodeType: 3, textContent: String(txt) };
    },
    querySelector(sel) {
      return body.querySelector(sel);
    },
    querySelectorAll(sel) {
      return body.querySelectorAll(sel);
    },
    addEventListener() {},
  };

  store.set('playmaker_cookie_consent', 'granted');
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };

  const webhookEvents = [];
  const gtagCalls = [];
  const windowObj = {
    document,
    localStorage,
    sessionStorage: localStorage,
    location: {
      hostname: 'playmaker.best',
      pathname: lang === 'es' ? '/es/games/played_with.html' : '/games/played_with.html',
      href:
        lang === 'es'
          ? 'https://playmaker.best/es/games/played_with.html'
          : 'https://playmaker.best/games/played_with.html',
      search: '',
      hash: '',
    },
    navigator: { language: lang === 'es' ? 'es-ES' : 'en-US' },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    requestAnimationFrame: (fn) => fn(),
    setTimeout: () => 1,
    clearTimeout: () => {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    CustomEvent: function (type, detail) {
      this.type = type;
      this.detail = detail;
    },
    gtag: (...args) => {
      gtagCalls.push(args);
    },
    fetch: (_url, init) => {
      if (init && init.body) {
        try {
          const parsed = JSON.parse(init.body);
          if (parsed && Array.isArray(parsed.events)) {
            for (const ev of parsed.events) webhookEvents.push(ev);
          } else if (parsed && parsed.eventName) {
            webhookEvents.push(parsed);
          }
        } catch (_) {}
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    },
    console,
  };
  windowObj.window = windowObj;
  windowObj.self = windowObj;
  windowObj.globalThis = windowObj;

  const ctx = vm.createContext(windowObj);
  vm.runInContext(FOOTY_I18N_CODE, ctx);
  vm.runInContext(FOOTY_UI_CODE, ctx);
  vm.runInContext(ENGINE_KIT_CODE, ctx);

  return { ctx, document, modalEl, modalBox, localStorage, webhookEvents, gtagCalls };
}

async function runTests() {
  // 1. Schema normalization, appendGuessHistory 40-step cap, and summary metrics
  {
    const { ctx } = createSandbox({ lang: 'en' });
    const kit = ctx.FootyEngineKit;
    assert.strictEqual(kit.MAX_GUESS_HISTORY_STEPS, 40, 'MAX_GUESS_HISTORY_STEPS should be 40');

    const history = [];
    for (let i = 1; i <= 45; i++) {
      kit.appendGuessHistory(history, {
        action: i === 45 ? 'guess' : i % 5 === 0 ? 'hint' : 'guess',
        outcome: i === 45 ? 'correct' : i % 5 === 0 ? 'revealed' : 'wrong',
        label: `StepLabel ${i}`,
        context: `Ctx ${i}`,
        livesLeft: Math.max(0, 5 - (i % 5)),
        clueNum: Math.min(5, (i % 5) + 1),
        totalClues: 5,
      });
    }
    assert.strictEqual(history.length, 40, 'appendGuessHistory must cap at 40 steps');
    assert.strictEqual(history[0].step, 6, 'Capped history preserves original step number (6)');
    assert.strictEqual(history[39].step, 45, 'Last step preserves original step number (45)');
    assert.strictEqual(history[39].label, 'StepLabel 45', 'Capped history keeps most recent steps');

    const sample = kit.normalizeGuessHistory([
      {
        action: 'guess',
        outcome: 'wrong',
        label: 'Luka Modric',
        context: 'Clue 1: Toni Kroos',
        livesLeft: 4,
        clueNum: 1,
        totalClues: 5,
      },
      {
        action: 'hint',
        outcome: 'revealed',
        label: 'Nationality hint',
        context: 'Germany',
        livesLeft: 4,
        clueNum: 2,
        totalClues: 5,
      },
      {
        action: 'guess',
        outcome: 'correct',
        label: 'Mesut Ozil',
        context: 'Solved on Clue 2/5',
        livesLeft: 4,
        clueNum: 2,
        totalClues: 5,
      },
    ]);
    const summary = ctx.FootyUI.FootyModal.computeGuessTimelineSummary(sample, {
      gameId: 'played_with',
      won: true,
    });
    assert.strictEqual(summary.accuracyVal, '50%', '1 correct out of 2 guesses = 50%');
    assert.strictEqual(summary.cluesLabel, 'Clues Used', 'Clue mode uses Clues Used label');
    assert.strictEqual(summary.cluesVal, '2/5', 'max clueNum = 2 out of 5');
    assert.strictEqual(summary.turningPointVal, 'Clue 2', 'Turning point should be Clue 2');
  }

  // 2. renderModalGuessTimeline DOM, ARIA, click toggle, telemetry, and EN/ES copy
  {
    const { ctx, document, webhookEvents, gtagCalls } = createSandbox({ lang: 'en' });
    const modalApi = ctx.FootyUI.FootyModal;
    const host = document.createElement('div');
    host.id = 'modal-guess-timeline';
    document.body.appendChild(host);

    modalApi.renderModalGuessTimeline(host, {
      gameId: 'played_with',
      won: true,
      outcome: 'win',
      guessHistory: [
        {
          action: 'guess',
          outcome: 'wrong',
          label: 'Sergio Ramos',
          context: 'Clue 1: Marcelo',
          livesLeft: 4,
          clueNum: 1,
          totalClues: 5,
        },
        {
          action: 'guess',
          outcome: 'correct',
          label: 'Karim Benzema',
          context: 'Solved on Clue 2/5',
          livesLeft: 4,
          clueNum: 2,
          totalClues: 5,
        },
      ],
    });
    assert.strictEqual(host.classList.contains('hidden'), false, 'Timeline host should be visible');

    const toggleBtn = host.querySelector('.fa-timeline-toggle');
    const drawer = host.querySelector('.fa-timeline-drawer');
    assert.ok(toggleBtn, 'Disclosure toggle button must exist');
    assert.ok(drawer, 'Collapsible drawer must exist');
    assert.strictEqual(toggleBtn.getAttribute('aria-expanded'), 'false', 'Collapsed by default');
    assert.strictEqual(toggleBtn.getAttribute('aria-controls'), drawer.id, 'aria-controls matches');
    assert.strictEqual(drawer.getAttribute('aria-hidden'), 'true', 'Drawer hidden by default');
    assert.strictEqual(drawer.hasAttribute('inert'), true, 'Drawer inert while collapsed');

    toggleBtn.click();
    assert.strictEqual(toggleBtn.getAttribute('aria-expanded'), 'true', 'Expands on click');
    assert.strictEqual(drawer.getAttribute('aria-hidden'), 'false', 'Drawer aria-hidden=false');
    assert.strictEqual(drawer.hasAttribute('inert'), false, 'Drawer not inert when expanded');
    assert.strictEqual(host.classList.contains('is-expanded'), true, 'Host gets is-expanded class');

    toggleBtn.click();
    assert.strictEqual(
      toggleBtn.getAttribute('aria-expanded'),
      'false',
      'Collapses on second click'
    );
    assert.strictEqual(drawer.hasAttribute('inert'), true, 'Drawer regains inert when collapsed');

    ctx.FootyUI.flushAnalyticsBatch();
    const toggleEvents = webhookEvents.filter((e) => e.eventName === 'guess_timeline_toggle');
    assert.strictEqual(toggleEvents.length, 2, 'Expected 2 guess_timeline_toggle webhook events');
    assert.strictEqual(toggleEvents[0].gameId, 'played_with');
    assert.strictEqual(toggleEvents[0].value, 'expand');
    assert.strictEqual(toggleEvents[0].total_count, 2);
    assert.strictEqual(toggleEvents[0].won, true);
    assert.strictEqual(toggleEvents[0].outcome, 'win');
    assert.strictEqual(toggleEvents[1].gameId, 'played_with');
    assert.strictEqual(toggleEvents[1].value, 'collapse');
    assert.strictEqual(toggleEvents[1].total_count, 2);
    assert.strictEqual(toggleEvents[1].won, true);
    assert.strictEqual(toggleEvents[1].outcome, 'win');

    const gaToggles = gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'guess_timeline_toggle');
    assert.strictEqual(gaToggles.length, 2, 'Expected 2 guess_timeline_toggle GA4 events');
    assert.strictEqual(gaToggles[0][2].value, 'expand');
    assert.strictEqual(gaToggles[0][2].total_count, 2);
    assert.strictEqual(gaToggles[0][2].won, true);
    assert.strictEqual(gaToggles[0][2].outcome, 'win');
    assert.strictEqual(gaToggles[1][2].value, 'collapse');
    assert.strictEqual(gaToggles[1][2].total_count, 2);

    // Spanish localization check
    const esEnv = createSandbox({ lang: 'es' });
    const esHost = esEnv.document.createElement('div');
    esHost.id = 'modal-guess-timeline';
    esEnv.document.body.appendChild(esHost);
    esEnv.ctx.FootyUI.FootyModal.renderModalGuessTimeline(esHost, {
      gameId: 'played_with',
      won: true,
      guessHistory: [
        {
          action: 'guess',
          outcome: 'correct',
          label: 'Karim Benzema',
          context: 'Resuelto en Pista 1/5',
          clueNum: 1,
          totalClues: 5,
        },
      ],
    });
    const esTitle = esHost.querySelector('.fa-timeline-title');
    assert.ok(
      esTitle && esTitle.textContent.includes('Revisa tu partida'),
      `Expected Spanish timeline heading, got: ${esTitle && esTitle.textContent}`
    );
  }

  // 3. FootyModal.show() placement, empty hide, and open-answer rarity exclusion
  {
    const { ctx, modalBox } = createSandbox({ lang: 'en' });
    const modal = new ctx.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
      backInTimeContainerId: 'back-in-time-container',
    });

    modal.show({
      gameId: 'played_with',
      won: true,
      title: 'GENIUS!',
      message: 'Solved!',
      score: 1,
      maxScore: 1,
      streak: 3,
      guessHistory: [
        {
          action: 'guess',
          outcome: 'wrong',
          label: 'Xabi Alonso',
          context: 'Clue 1',
          clueNum: 1,
          totalClues: 5,
        },
        {
          action: 'guess',
          outcome: 'correct',
          label: 'Iker Casillas',
          context: 'Clue 2',
          clueNum: 2,
          totalClues: 5,
        },
      ],
    });

    const timelineEl = modalBox.querySelector('#modal-guess-timeline');
    const drawerBody = modalBox.querySelector('#fa-modal-secondary-body');
    const drawerEl = modalBox.querySelector('#fa-modal-secondary-drawer');
    const benchEl = modalBox.querySelector('#modal-community-benchmark');
    assert.ok(timelineEl, '#modal-guess-timeline must be mounted in modalBox');
    assert.strictEqual(
      timelineEl.classList.contains('hidden'),
      false,
      'Timeline visible with data'
    );
    assert.strictEqual(
      timelineEl.parentElement,
      drawerBody,
      '#modal-guess-timeline must live inside #fa-modal-secondary-drawer'
    );
    const idxDrawer = modalBox.children.indexOf(drawerEl);
    const idxBench = modalBox.children.indexOf(benchEl);
    assert.ok(
      idxDrawer >= 0 && idxBench >= 0 && idxDrawer > idxBench,
      `#fa-modal-secondary-drawer (${idxDrawer}) must sit below #modal-community-benchmark (${idxBench})`
    );

    // Empty/omitted guessHistory hides #modal-guess-timeline cleanly
    modal.show({
      gameId: 'played_with',
      won: true,
      title: 'GENIUS!',
      message: 'Legacy restore',
      score: 1,
      maxScore: 1,
      streak: 3,
    });
    assert.strictEqual(
      timelineEl.classList.contains('hidden'),
      true,
      'Timeline must hide when guessHistory is omitted'
    );

    // Open-answer rarity modes never render #modal-guess-timeline even if guessHistory is passed
    for (const openMode of ['passport_fc', 'anyone_but', 'player_chain', 'this_and_that']) {
      modal.show({
        gameId: openMode,
        won: true,
        title: 'DONE',
        message: 'Open answer',
        score: 5,
        maxScore: 5,
        streak: 1,
        guessHistory: [{ action: 'guess', outcome: 'correct', label: 'Player A' }],
      });
      assert.strictEqual(
        timelineEl.classList.contains('hidden'),
        true,
        `Timeline must remain hidden for open-answer rarity mode: ${openMode}`
      );
    }
  }

  // 4. FootyStorage.recordResult 40-step cap and reload round-trip
  {
    const { ctx } = createSandbox({ lang: 'en' });
    const storage = new ctx.FootyUI.FootyStorage('played_with');
    const bigHistory = Array.from({ length: 55 }, (_, i) => ({
      step: i + 1,
      action: 'guess',
      outcome: i === 54 ? 'correct' : 'wrong',
      label: `Player ${i + 1}`,
    }));
    storage.recordResult(42, true, 1, 1, false, 'win', { guessHistory: bigHistory });
    const restored = storage.getPuzzleResult(42, false);
    assert.ok(
      restored && Array.isArray(restored.guessHistory),
      'guessHistory persisted in storage'
    );
    assert.strictEqual(restored.guessHistory.length, 40, 'Storage caps guessHistory at 40 steps');
    assert.strictEqual(
      restored.guessHistory[39].label,
      'Player 55',
      'Storage retains most recent 40 steps'
    );
  }

  // 5. Static contract check: all 8 deductive/list engines record, persist, and pass guessHistory
  {
    const engineFiles = [
      'src/engines/club_connect.js',
      'src/engines/played_with.js',
      'src/engines/transfer_destination.js',
      'src/engines/linem_up.js',
      'games/footy-top10-engine.js', // covers top_transfers & top_scorers
      'src/engines/teammates.js',
      'src/engines/more_or_less.js',
    ];
    for (const rel of engineFiles) {
      const src = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      assert.ok(src.includes('guessHistory'), `${rel} must track guessHistory`);
      assert.ok(src.includes('recordTimelineStep'), `${rel} must call recordTimelineStep`);
      assert.ok(
        src.includes('normalizeGuessHistory') && src.includes('appendGuessHistory'),
        `${rel} must use FootyEngineKit timeline helpers`
      );
    }
  }

  // 6. Top 10 regression: EN/ES wrong guesses omit target and render no Answer/Respuesta line
  {
    for (const cfg of [
      {
        lang: 'en',
        gameId: 'top_transfers',
        context: 'Not in top 10 (0/10)',
      },
      {
        lang: 'es',
        gameId: 'top_scorers',
        context: 'Fuera del top 10 (0/10)',
      },
    ]) {
      const { ctx, document } = createSandbox({ lang: cfg.lang });
      const host = document.createElement('div');
      host.id = 'modal-guess-timeline';
      document.body.appendChild(host);
      ctx.FootyUI.FootyModal.renderModalGuessTimeline(host, {
        gameId: cfg.gameId,
        won: false,
        outcome: 'loss',
        guessHistory: [
          {
            action: 'guess',
            outcome: 'wrong',
            label: 'Keylor Navas',
            context: cfg.context,
            livesLeft: 4,
            clueNum: 0,
            totalClues: 10,
          },
        ],
      });
      const targetNodes = host.querySelectorAll('.fa-timeline-step-target');
      assert.strictEqual(
        targetNodes.length,
        0,
        `${cfg.gameId} (${cfg.lang}) wrong guess without target must render 0 .fa-timeline-step-target nodes`
      );
      const ctxNodes = host.querySelectorAll('.fa-timeline-step-context');
      assert.strictEqual(ctxNodes.length, 1, 'Wrong guess must still render rank context');
      assert.strictEqual(ctxNodes[0].textContent, cfg.context);
    }
  }

  // 7. Top 10 engine runtime: new guesses/VAR omit target, manual reveals keep player target,
  //    trackGuess preserves puzzleTarget, and checkAlreadyPlayed / restoreInProgressState sanitize legacy targets
  {
    const TOP10_CODE = fs.readFileSync(
      path.join(REPO_ROOT, 'games', 'footy-top10-engine.js'),
      'utf8'
    );

    function createTop10Harness({
      gameId = 'top_transfers',
      lang = 'en',
      puzzleNum = 42,
      puzzleName = 'Newcastle United',
      seedStorage = null,
    } = {}) {
      const env = createSandbox({ lang });
      const { ctx, document } = env;
      ctx.document.readyState = 'complete';

      const requiredIds = [
        'puzzle-badge',
        'target-name',
        'total-rows-counter',
        'score-counter',
        'table-body',
        'fa-guess-panel',
        'guess-input',
        'error-message',
        'autocomplete-list',
        'submit-btn',
        'give-up-btn',
        'modal-best',
        'wrong-guesses-section',
        'wrong-guesses-container',
        'lives-counter',
        'fa-heart-icon',
      ];
      for (const id of requiredIds) {
        if (!document.getElementById(id)) {
          const el = createNode(id === 'guess-input' ? 'INPUT' : 'DIV', id);
          if (id === 'autocomplete-list') el.classList.add('hidden');
          document.body.appendChild(el);
        }
      }

      const trackedGuesses = [];
      const shownModals = [];
      const origTrackGuess = ctx.FootyUI.trackGuess;
      ctx.FootyUI.trackGuess = (payload) => {
        trackedGuesses.push(payload);
        if (typeof origTrackGuess === 'function') origTrackGuess(payload);
      };
      ctx.FootyUI.confirm = (opts) => {
        if (opts && typeof opts.onConfirm === 'function') opts.onConfirm();
      };
      ctx.FootyUI.showFeedback = () => {};
      ctx.FootyUI.toast = () => {};
      ctx.FootyUI.scrollToElement = () => {};
      ctx.FootyUI.announceReveal = () => {};
      ctx.FootyUI.announceHint = () => {};
      ctx.FootyUI.initGameNote = () => {};
      ctx.FootyUI.initAccentColor = () => {};
      ctx.FootyUI.initHowToPlay = () => {};
      ctx.FootyUI.initDayNavigation = () => {};
      ctx.FootyUI.syncPuzzleOverrides = () => {};
      ctx.FootyUI.buildBackInTimeLinks = () => [];
      ctx.FootyUI.createSolveTimer = () => ({
        start() {},
        restore() {},
        destroy() {},
        getElapsedSec: () => 12,
      });
      ctx.FootyUI.createVarLifecycleController = null;
      ctx.FootyUI.FootyLives = function () {
        let lives = 5;
        return {
          get: () => lives,
          set: (v) => {
            lives = v;
          },
          lose: () => {
            lives = Math.max(0, lives - 1);
          },
          add: (n) => {
            lives += n;
          },
          isDead: () => lives <= 0,
        };
      };
      ctx.FootyUI.FootyDropdown = function () {
        let selected = null;
        return {
          getSelected: () => selected,
          setSelected: (v) => {
            selected = v;
          },
          clearSelection: () => {
            selected = null;
          },
          setData: () => {},
          reset: () => {},
        };
      };
      ctx.FootyUI.FootyWrongGuesses = function () {
        const items = [];
        return {
          add: (p) => items.push(p),
          delete: () => {},
          has: (p) => items.some((x) => x.Name === p.Name),
          clear: () => {
            items.length = 0;
          },
          getAll: () => items.slice(),
          restore: (arr) => {
            items.length = 0;
            if (Array.isArray(arr)) items.push(...arr);
          },
          refreshVarButtons: () => {},
        };
      };
      const OrigModal = ctx.FootyUI.FootyModal;
      ctx.FootyUI.FootyModal = function (opts) {
        const inst = new OrigModal(opts);
        const origShow = inst.show.bind(inst);
        inst.show = (payload) => {
          shownModals.push(payload);
          return origShow(payload);
        };
        return inst;
      };
      ctx.FootyUI.FootyModal.renderModalGuessTimeline = OrigModal.renderModalGuessTimeline;
      ctx.FootyUI.FootyModal.computeGuessTimelineSummary = OrigModal.computeGuessTimelineSummary;

      if (typeof seedStorage === 'function') {
        const storage = new ctx.FootyUI.FootyStorage(gameId);
        seedStorage(storage);
      }

      vm.runInContext(TOP10_CODE, ctx, { filename: 'games/footy-top10-engine.js' });

      const gameData = {
        name: puzzleName,
        transfers: [
          { player_id: 101, player_name: 'Alexander Isak', nationality: 'Sweden', fee: '€70M' },
          { player_id: 102, player_name: 'Bruno Guimaraes', nationality: 'Brazil', fee: '€42M' },
          { player_id: 103, player_name: 'Joelinton', nationality: 'Brazil', fee: '€40M' },
        ],
      };
      const allPlayers = [
        { player_id: 101, Name: 'Alexander Isak', Nationality: 'Sweden' },
        { player_id: 102, Name: 'Bruno Guimaraes', Nationality: 'Brazil' },
        { player_id: 103, Name: 'Joelinton', Nationality: 'Brazil' },
        { player_id: 999, Name: 'Keylor Navas', Nationality: 'Costa Rica' },
        { player_id: 888, Name: 'Sandro Tonali', Nationality: 'Italy' },
      ];

      const instance = ctx.FootyTop10.init({
        gameId,
        accentHex: '#059669',
        initialLives: 5,
        dataKey: 'transfers',
        varStoragePrefix: 'test_var',
        getGameData: () => gameData,
        allPlayers,
        puzzleNum,
        puzzleId: puzzleNum,
        isBackInTime: false,
        maxBackDays: 7,
        renderRow: (item, i) => {
          const tr = document.createElement('tr');
          tr.id = `row-${i}`;
          const nameCell = document.createElement('td');
          nameCell.id = `name-${i}`;
          tr.appendChild(nameCell);
          return tr;
        },
        parseVarApproval: (playerName) => ({
          record: { player_id: 888, player_name: playerName, nationality: 'Italy', fee: '€64M' },
          sortValue: 64,
        }),
        getSortValue: (item) => parseFloat(String(item.fee || '0').replace(/[^0-9.]/g, '')) || 0,
        getEndModalCopy: ({ isFullWin, score, total }) => ({
          title: isFullWin ? 'COMPLETED' : 'GAME OVER',
          message: `Score ${score}/${total}`,
        }),
      });

      return { ...env, instance, trackedGuesses, shownModals };
    }

    // 7a. New wrong guess, correct guess, VAR approval omit target; manual reveal keeps player target
    {
      const h = createTop10Harness({ puzzleName: 'Newcastle United' });
      const input = h.document.getElementById('guess-input');

      // Wrong guess
      input.value = 'Keylor Navas';
      await h.instance.submitGuess();
      // Correct guess
      input.value = 'Alexander Isak';
      await h.instance.submitGuess();
      // VAR approval
      h.instance.handleVarApproved({ player_id: 888, Name: 'Sandro Tonali' }, { ok: true });
      // Manual row reveal (index 2 after Sandro Tonali inserted at index 1)
      h.instance.revealPlayerRow(2);

      // End game (already ended by reveal or call endGame if still active)
      if (!h.instance.getState().gameOver) h.instance.endGame(false);

      assert.ok(h.shownModals.length >= 1, 'Expected result modal to be shown');
      const finalModal = h.shownModals[h.shownModals.length - 1];
      const steps = finalModal.guessHistory;
      assert.ok(
        Array.isArray(steps) && steps.length === 4,
        `Expected 4 steps, got ${steps.length}`
      );

      const wrongStep = steps.find((s) => s.label === 'Keylor Navas');
      const correctStep = steps.find((s) => s.label === 'Alexander Isak');
      const varStep = steps.find((s) => s.label === 'Sandro Tonali');
      const revealStep = steps.find((s) => s.action === 'reveal');

      assert.strictEqual(wrongStep.target, undefined, 'Wrong guess must omit target');
      assert.strictEqual(correctStep.target, undefined, 'Correct guess must omit target');
      assert.strictEqual(varStep.target, undefined, 'VAR approval must omit target');
      assert.strictEqual(
        revealStep.target,
        'Bruno Guimaraes',
        'Manual row reveal must keep player_name target'
      );

      // Analytics trackGuess must still carry target: puzzleTarget
      assert.ok(h.trackedGuesses.length >= 2, 'Expected trackGuess calls for wrong & correct');
      for (const tg of h.trackedGuesses) {
        assert.strictEqual(
          tg.target,
          'Newcastle United',
          'FootyUI.trackGuess must preserve puzzleTarget for analytics'
        );
      }

      // Rendered modal drawer must have zero .fa-timeline-step-target nodes
      const targetNodes = h.modalBox.querySelectorAll('.fa-timeline-step-target');
      assert.strictEqual(
        targetNodes.length,
        0,
        'Top 10 modal timeline must render 0 .fa-timeline-step-target nodes'
      );
    }

    // 7b. Legacy restored history in checkAlreadyPlayed strips legacy prompt target
    {
      const legacyHistory = [
        {
          step: 1,
          action: 'guess',
          outcome: 'wrong',
          label: 'Keylor Navas',
          context: 'Not in top 10 (0/10)',
          livesLeft: 4,
          clueNum: 0,
          totalClues: 10,
          target: 'Newcastle United',
        },
        {
          step: 2,
          action: 'guess',
          outcome: 'correct',
          label: 'Alexander Isak',
          context: 'Rank #1 (1/10)',
          livesLeft: 4,
          clueNum: 1,
          totalClues: 10,
          target: 'Newcastle United',
        },
        {
          step: 3,
          action: 'reveal',
          outcome: 'revealed',
          label: 'Gave up',
          context: '1/10',
          livesLeft: 4,
          totalClues: 10,
          target: 'Newcastle United',
        },
        {
          step: 4,
          action: 'reveal',
          outcome: 'revealed',
          label: 'Bruno Guimaraes',
          context: 'Revealed row #2',
          livesLeft: 4,
          clueNum: 2,
          totalClues: 10,
          target: 'Bruno Guimaraes',
        },
      ];

      const h = createTop10Harness({
        gameId: 'top_transfers',
        puzzleNum: 77,
        puzzleName: 'Newcastle United',
        seedStorage: (storage) => {
          storage.recordResult(77, false, 1, 10, false, 'loss', { guessHistory: legacyHistory });
        },
      });

      assert.strictEqual(h.shownModals.length, 1, 'checkAlreadyPlayed must open result modal');
      const restoredSteps = h.shownModals[0].guessHistory;
      assert.strictEqual(restoredSteps[0].target, undefined, 'Legacy wrong guess target stripped');
      assert.strictEqual(
        restoredSteps[1].target,
        undefined,
        'Legacy correct guess target stripped'
      );
      assert.strictEqual(
        restoredSteps[2].target,
        undefined,
        'Legacy reveal matching puzzle name stripped'
      );
      assert.strictEqual(
        restoredSteps[3].target,
        'Bruno Guimaraes',
        'Manual row reveal player target preserved'
      );
      assert.strictEqual(
        h.modalBox.querySelectorAll('.fa-timeline-step-target').length,
        0,
        'Reopened legacy puzzle must render 0 .fa-timeline-step-target nodes'
      );
    }

    // 7c. Legacy restored history in restoreInProgressState strips legacy prompt target
    {
      const legacyInProgressHistory = [
        {
          step: 1,
          action: 'guess',
          outcome: 'wrong',
          label: 'Keylor Navas',
          context: 'Fuera del top 10 (0/10)',
          livesLeft: 4,
          clueNum: 0,
          totalClues: 10,
          target: 'Manchester City (2012-2026)',
        },
      ];

      const h = createTop10Harness({
        gameId: 'top_scorers',
        lang: 'es',
        puzzleNum: 88,
        puzzleName: 'Manchester City (2012-2026)',
        seedStorage: (storage) => {
          storage.saveInProgress(
            88,
            {
              score: 0,
              lives: 4,
              guessedPlayers: [],
              manuallyRevealed: [],
              revealedHints: [],
              wrongGuesses: [],
              guessHistory: legacyInProgressHistory,
            },
            false
          );
        },
      });

      h.instance.endGame(false);
      assert.strictEqual(
        h.shownModals.length,
        1,
        'endGame after restoreInProgressState opens modal'
      );
      const steps = h.shownModals[0].guessHistory;
      assert.strictEqual(steps.length, 1, 'Restored in-progress step preserved');
      assert.strictEqual(
        steps[0].target,
        undefined,
        'restoreInProgressState must strip legacy target on guess step'
      );
      assert.strictEqual(
        h.modalBox.querySelectorAll('.fa-timeline-step-target').length,
        0,
        'Restored in-progress ES Top Scorers puzzle must render 0 .fa-timeline-step-target nodes'
      );
    }

    // 7d. Static engine contract for games/footy-top10-engine.js
    {
      const callMatches = TOP10_CODE.match(/recordTimelineStep\(\{[\s\S]*?\}\);/g) || [];
      assert.ok(callMatches.length >= 5, 'Expected >= 5 recordTimelineStep calls in top10 engine');
      const guessCalls = callMatches.filter((blk) => /action:\s*['"]guess['"]/.test(blk));
      assert.strictEqual(guessCalls.length, 3, 'Expected 3 guess/VAR recordTimelineStep calls');
      for (const blk of guessCalls) {
        assert.ok(
          !/\btarget\s*:/.test(blk),
          `Top 10 guess/VAR recordTimelineStep must omit target:\n${blk}`
        );
      }
      const manualRevealCalls = callMatches.filter(
        (blk) => /action:\s*['"]reveal['"]/.test(blk) && blk.includes('item.player_name')
      );
      assert.strictEqual(manualRevealCalls.length, 1, 'Expected 1 manual row reveal call');
      assert.ok(
        /target:\s*item\.player_name\s*\|\|\s*''/.test(manualRevealCalls[0]),
        'Manual row reveal must keep target: item.player_name || ""'
      );
      assert.ok(
        TOP10_CODE.includes('target: puzzleTarget'),
        'FootyUI.trackGuess must keep target: puzzleTarget'
      );
      assert.ok(
        TOP10_CODE.includes("target: (activeGameData && activeGameData.name) || ''"),
        'FootyUI.trackGiveUp must keep activeGameData.name target'
      );
      assert.ok(
        TOP10_CODE.includes('sanitizeRestoredGuessHistory(result.guessHistory)') &&
          TOP10_CODE.includes('sanitizeRestoredGuessHistory(saved.guessHistory)'),
        'checkAlreadyPlayed and restoreInProgressState must sanitize restored guessHistory'
      );
    }
  }

  console.log('✓ test_modal_guess_timeline.js: all assertions passed');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
