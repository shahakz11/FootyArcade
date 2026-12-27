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

function runTests() {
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
    const benchEl = modalBox.querySelector('#modal-community-benchmark');
    assert.ok(timelineEl, '#modal-guess-timeline must be mounted in modalBox');
    assert.strictEqual(
      timelineEl.classList.contains('hidden'),
      false,
      'Timeline visible with data'
    );

    const idxTimeline = modalBox.children.indexOf(timelineEl);
    const idxBench = modalBox.children.indexOf(benchEl);
    assert.ok(
      idxTimeline >= 0 && idxBench >= 0 && idxTimeline < idxBench,
      `#modal-guess-timeline (${idxTimeline}) must sit above #modal-community-benchmark (${idxBench})`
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

  console.log('✓ test_modal_guess_timeline.js: all assertions passed');
}

runTests();
