/**
 * test_solve_time_stats_and_tiebreakers.js
 * Comprehensive unit tests for passive solve-time tracking, storage persistence,
 * Statistics modal speed benchmarks, end-game modal display, share text,
 * and Friend Challenge time tie-breakers.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT_DIR = path.resolve(__dirname, '..');
const i18nCode = fs.readFileSync(path.join(ROOT_DIR, 'games/footy-i18n.js'), 'utf8');
const uiCode = fs.readFileSync(path.join(ROOT_DIR, 'games/footy-ui.js'), 'utf8');
const kitCode = fs.readFileSync(path.join(ROOT_DIR, 'games/footy-engine-kit.js'), 'utf8');

function createDomHarness(options = {}) {
  const pathname = options.pathname || '/games/top_transfers.html';
  const lang = options.lang || 'en';
  const elementsById = new Map();
  const docListeners = new Map();
  const winListeners = new Map();
  const localStore = new Map();
  let nowMs = options.startMs || 1_000_000;
  let visibilityState = 'visible';

  function createEl(tagName, id = '') {
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: String(tagName || 'DIV').toUpperCase(),
      nodeType: 1,
      style: {},
      dataset: {},
      children,
      parentNode: null,
      parentElement: null,
      _innerHTML: '',
      _textContent: '',
      get id() {
        return attrs.get('id') || '';
      },
      set id(v) {
        if (v) {
          attrs.set('id', String(v));
          elementsById.set(String(v), el);
        }
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      set className(v) {
        classes.clear();
        String(v || '')
          .split(/\s+/)
          .filter(Boolean)
          .forEach((c) => classes.add(c));
      },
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
      get innerHTML() {
        return el._innerHTML;
      },
      set innerHTML(v) {
        el._innerHTML = String(v || '');
        const idRe = /<([a-zA-Z0-9-]+)\b[^>]*\bid="([^"]+)"/g;
        let m;
        while ((m = idRe.exec(el._innerHTML)) !== null) {
          const tag = m[1];
          const foundId = m[2];
          let stub = elementsById.get(foundId);
          if (!stub) {
            stub = createEl(tag, foundId);
            stub.parentNode = el;
            stub.parentElement = el;
          }
          const tagStart = m.index;
          const tagEnd = el._innerHTML.indexOf('>', tagStart);
          if (tagEnd > tagStart) {
            const openTag = el._innerHTML.slice(tagStart, tagEnd + 1);
            const clsMatch = openTag.match(/\bclass="([^"]*)"/);
            if (clsMatch) stub.className = clsMatch[1];
            const closeIdx = el._innerHTML.indexOf(`</${tag}>`, tagEnd + 1);
            if (closeIdx > tagEnd) {
              const inner = el._innerHTML.slice(tagEnd + 1, closeIdx);
              stub._innerHTML = inner;
              stub._textContent = inner.replace(/<[^>]*>/g, '').trim();
            }
          }
        }
      },
      get textContent() {
        return el._textContent;
      },
      set textContent(v) {
        el._textContent = String(v || '');
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') elementsById.set(String(v), el);
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      appendChild(child) {
        child.parentNode = el;
        child.parentElement = el;
        children.push(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      insertBefore(newNode, refNode) {
        newNode.parentNode = el;
        newNode.parentElement = el;
        const idx = children.indexOf(refNode);
        if (idx >= 0) children.splice(idx, 0, newNode);
        else children.push(newNode);
        if (newNode.id) elementsById.set(newNode.id, newNode);
        return newNode;
      },
      insertAdjacentElement(_pos, newNode) {
        if (el.parentNode) el.parentNode.appendChild(newNode);
        else el.appendChild(newNode);
        return newNode;
      },
      removeChild(child) {
        const idx = children.indexOf(child);
        if (idx >= 0) children.splice(idx, 1);
        child.parentNode = null;
        child.parentElement = null;
        return child;
      },
      remove() {
        if (el.parentNode && el.parentNode.removeChild) el.parentNode.removeChild(el);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      dispatchEvent(evt) {
        const list = listeners.get(evt.type) || [];
        list.forEach((fn) => fn(evt));
        return true;
      },
      closest(selector) {
        let cur = el;
        while (cur) {
          const parts = String(selector)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          for (const sel of parts) {
            if (sel.startsWith('#') && cur.id === sel.slice(1)) return cur;
            if (sel.startsWith('.') && cur.classList.contains(sel.slice(1))) return cur;
            if (sel.startsWith('[') && sel.endsWith(']')) {
              const inner = sel.slice(1, -1);
              const eqIdx = inner.indexOf('=');
              if (eqIdx > 0) {
                const k = inner.slice(0, eqIdx);
                const val = inner.slice(eqIdx + 1).replace(/^["']|["']$/g, '');
                if (cur.getAttribute(k) === val) return cur;
              } else if (cur.hasAttribute(inner)) {
                return cur;
              }
            } else if (cur.tagName === sel.toUpperCase()) {
              return cur;
            }
          }
          cur = cur.parentNode;
        }
        return null;
      },
      querySelector(selector) {
        if (selector.startsWith('#')) return elementsById.get(selector.slice(1)) || null;
        const stack = [...children];
        while (stack.length) {
          const node = stack.shift();
          if (
            selector.startsWith('.') &&
            node.classList &&
            node.classList.contains(selector.slice(1))
          ) {
            return node;
          }
          if (node.tagName === selector.toUpperCase()) return node;
          if (node.children) stack.push(...node.children);
        }
        return null;
      },
      querySelectorAll(selector) {
        const matches = [];
        const stack = [...children];
        while (stack.length) {
          const node = stack.shift();
          if (
            selector.startsWith('.') &&
            node.classList &&
            node.classList.contains(selector.slice(1))
          ) {
            matches.push(node);
          } else if (node.tagName === selector.toUpperCase()) {
            matches.push(node);
          }
          if (node.children) stack.push(...node.children);
        }
        return matches;
      },
      focus() {
        document.activeElement = el;
      },
      click() {
        el.dispatchEvent({ type: 'click', target: el, preventDefault() {}, stopPropagation() {} });
      },
    };
    if (id) el.id = id;
    return el;
  }

  const body = createEl('BODY');
  const head = createEl('HEAD');
  const header = createEl('HEADER');
  const main = createEl('MAIN');
  const guessInput = createEl('INPUT', 'guess-input');
  main.appendChild(guessInput);
  body.appendChild(header);
  body.appendChild(main);

  const documentElement = createEl('HTML');
  documentElement.setAttribute('lang', lang);
  documentElement.lang = lang;

  const document = {
    body,
    head,
    documentElement,
    activeElement: null,
    readyState: 'loading',
    get visibilityState() {
      return visibilityState;
    },
    get hidden() {
      return visibilityState === 'hidden';
    },
    createElement: (tag) => createEl(tag),
    getElementById: (id) => elementsById.get(id) || null,
    querySelector: (sel) => {
      if (sel.startsWith('#')) return elementsById.get(sel.slice(1)) || null;
      if (sel === 'header') return header;
      if (sel === 'main') return main;
      return body.querySelector(sel);
    },
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(evt) {
      const list = docListeners.get(evt.type) || [];
      list.forEach((fn) => fn(evt));
      return true;
    },
  };

  class MockCustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  }

  const localStorage = {
    getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
    setItem: (k, v) => localStore.set(String(k), String(v)),
    removeItem: (k) => localStore.delete(String(k)),
    clear: () => localStore.clear(),
  };

  class MockDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(nowMs);
      else super(...args);
    }
    static now() {
      return nowMs;
    }
  }

  const sandbox = {
    console,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    TypeError,
    RangeError,
    Map,
    Set,
    Promise,
    Date: MockDate,
    CustomEvent: MockCustomEvent,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    btoa: (str) => Buffer.from(str, 'binary').toString('base64'),
    atob: (str) => Buffer.from(str, 'base64').toString('binary'),
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    requestAnimationFrame: (cb) => cb(),
    fetch: () => Promise.resolve({ ok: true, status: 200, json: async () => ({ data: [] }) }),
    document,
    localStorage,
    sessionStorage: localStorage,
    navigator: {
      language: lang === 'es' ? 'es-ES' : 'en-US',
      clipboard: { writeText: async () => {} },
    },
    location: {
      origin: 'https://playmaker.football',
      pathname,
      href: 'https://playmaker.football' + pathname,
      search: '',
      hash: '',
    },
    history: {
      replaceState: (_s, _t, url) => {
        sandbox.location.href = url;
      },
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(evt) {
      const list = winListeners.get(evt.type) || [];
      list.forEach((fn) => fn(evt));
      return true;
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(i18nCode, sandbox);
  vm.runInContext(uiCode, sandbox);
  vm.runInContext(kitCode, sandbox);

  return {
    sandbox,
    document,
    localStorage,
    createEl,
    main,
    header,
    guessInput,
    advanceMs(ms) {
      nowMs += ms;
    },
    setVisibility(state) {
      visibilityState = state;
      document.dispatchEvent({ type: 'visibilitychange' });
    },
  };
}

let passed = 0;
const testQueue = [];
function test(name, fn) {
  testQueue.push({ name, fn });
}

async function runAll() {
  for (const { name, fn } of testQueue) {
    await fn();
    passed += 1;
    console.log(`  PASS: ${name}`);
  }
  console.log(`All ${passed} solve-time stats & tie-breaker tests passed!`);
}

console.log('Running solve-time stats & tie-breaker unit tests...');

// 1. formatSolveTime
test('formatSolveTime formats valid durations and rejects invalid values', () => {
  const { sandbox } = createDomHarness();
  const fmt = sandbox.FootyUI.formatSolveTime;
  assert.strictEqual(fmt(1), '0:01');
  assert.strictEqual(fmt(59), '0:59');
  assert.strictEqual(fmt(60), '1:00');
  assert.strictEqual(fmt(72), '1:12');
  assert.strictEqual(fmt(108), '1:48');
  assert.strictEqual(fmt(3600), '60:00');
  assert.strictEqual(fmt(0), '');
  assert.strictEqual(fmt(-5), '');
  assert.strictEqual(fmt(null), '');
  assert.strictEqual(fmt(undefined), '');
  assert.strictEqual(fmt(NaN), '');
  assert.strictEqual(fmt('abc'), '');
});

// 2. Passive timer lifecycle (start, pause on hidden/dialog, cap, restore)
test('FootyEngineKit.createSolveTimer starts on first gameplay action, pauses on visibility/dialog, caps, and restores', () => {
  const h = createDomHarness();
  const { sandbox, document, header, main, guessInput, createEl } = h;
  let pauseSaves = 0;
  const timer = sandbox.FootyEngineKit.createSolveTimer({
    maxSec: 120,
    onPauseSave: () => {
      pauseSaves += 1;
    },
  });

  // Before any action, elapsed is 0
  assert.strictEqual(timer.getElapsedSec(), 0);

  // Clicking in header should NOT start the timer
  document.dispatchEvent({ type: 'pointerdown', target: header });
  h.advanceMs(5000);
  assert.strictEqual(timer.getElapsedSec(), 0);

  // Clicking inside <main> starts the timer
  document.dispatchEvent({ type: 'pointerdown', target: guessInput });
  h.advanceMs(10_000);
  assert.strictEqual(timer.getElapsedSec(), 10);

  // Tab hidden pauses timer and triggers pause save callback
  h.setVisibility('hidden');
  assert.strictEqual(pauseSaves, 1);
  h.advanceMs(30_000);
  assert.strictEqual(timer.getElapsedSec(), 10);

  // Tab visible resumes timer
  h.setVisibility('visible');
  h.advanceMs(5_000);
  assert.strictEqual(timer.getElapsedSec(), 15);

  // Opening a pausing dialog (e.g. how-to-play-modal) pauses timer
  const htpModal = createEl('DIV', 'how-to-play-modal');
  htpModal.classList.add('hidden');
  document.body.appendChild(htpModal);
  sandbox.FootyUI.FootyDialog.open(htpModal);
  h.advanceMs(25_000);
  assert.strictEqual(timer.getElapsedSec(), 15);

  // Closing the dialog resumes timer
  sandbox.FootyUI.FootyDialog.close(htpModal);
  h.advanceMs(7_000);
  assert.strictEqual(timer.getElapsedSec(), 22);

  // Opening fa-open-challenge-modal also pauses timer, and closing it resumes timer
  const ocModal = createEl('DIV', 'fa-open-challenge-modal');
  ocModal.classList.add('hidden');
  document.body.appendChild(ocModal);
  sandbox.FootyUI.FootyDialog.open(ocModal);
  h.advanceMs(20_000);
  assert.strictEqual(timer.getElapsedSec(), 22);
  sandbox.FootyUI.FootyDialog.close(ocModal);
  h.advanceMs(3_000);
  assert.strictEqual(timer.getElapsedSec(), 25);

  // Cap at maxSec (120)
  h.advanceMs(500_000);
  assert.strictEqual(timer.getElapsedSec(), 120);

  // Stop returns capped positive integer
  const finalSec = timer.stop();
  assert.strictEqual(finalSec, 120);
  assert.strictEqual(timer.getFinalSec(), 120);
  timer.destroy();

  // Restore saved elapsedSec without adding idle gap
  const timer2 = sandbox.FootyEngineKit.createSolveTimer({ maxSec: 3600 });
  timer2.restore(45);
  h.advanceMs(60_000); // Idle before user resumes interaction
  assert.strictEqual(timer2.getElapsedSec(), 45);
  document.dispatchEvent({ type: 'keydown', target: main, key: 'a' });
  h.advanceMs(12_000);
  assert.strictEqual(timer2.stop(), 57);
  timer2.destroy();
});

// 3. Storage persistence & legacy compatibility
test('FootyStorage persists elapsedSec in-progress and solveTimeSec on recordResult while keeping legacy history valid', () => {
  const h = createDomHarness({ startMs: Date.UTC(2026, 11, 22, 12, 0, 0) });
  const { sandbox } = h;
  const storage = new sandbox.FootyUI.FootyStorage('top_transfers');
  const timer = sandbox.FootyEngineKit.createSolveTimer();
  storage._solveTimer = timer;

  // Start timer and advance 42s
  timer.start();
  h.advanceMs(42_000);

  // saveInProgress captures elapsedSec automatically
  storage.saveInProgress(149, { found: ['Messi'] });
  const saved = storage.getInProgress(149);
  assert.strictEqual(saved.elapsedSec, 42);

  // Advance another 30s and record win
  h.advanceMs(30_000);
  const data = storage.recordResult(149, 10, 10, true, { livesLeft: 5 });
  assert.strictEqual(data.history['149'].solveTimeSec, 72);
  assert.strictEqual(storage.getInProgress(149), null);
  timer.destroy();
});

// 4. Stats computation & modal rendering (EN and ES, legacy + archive filtering)
test('computeGameStatsData and openStatsModal compute best/avg over timed daily wins only and localize EN/ES', () => {
  const h = createDomHarness({ lang: 'en', startMs: Date.UTC(2026, 11, 22, 12, 0, 0) });
  const { sandbox, document, localStorage } = h;
  const raw = {
    played: 6,
    won: 4,
    streak: 2,
    maxStreak: 3,
    lastPlayedDate: '2026-12-22',
    history: {
      145: { score: 10, maxScore: 10, won: true, date: '2026-12-18' }, // legacy win without solveTimeSec
      146: { score: 4, maxScore: 10, won: false, solveTimeSec: 25, date: '2026-12-19' }, // loss (excluded)
      147: { score: 10, maxScore: 10, won: true, solveTimeSec: 72, date: '2026-12-20' }, // timed win
      148: { score: 10, maxScore: 10, won: true, solveTimeSec: 144, date: '2026-12-21' }, // timed win
      149: { score: 10, maxScore: 10, won: true, solveTimeSec: 108, date: '2026-12-22' }, // timed win
      bit_1: { score: 10, maxScore: 10, won: true, solveTimeSec: 10, date: '2026-12-22' }, // archive win (excluded)
    },
  };
  localStorage.setItem('footy_v2_top_transfers', JSON.stringify(raw));

  const stats = sandbox.FootyUI.computeGameStatsData('top_transfers');
  assert.strictEqual(stats.bestTimeSec, 72);
  assert.strictEqual(stats.avgTimeSec, 108); // (72 + 144 + 108) / 3 = 108
  assert.strictEqual(stats.timedWins, 3);

  sandbox.FootyUI.openStatsModal('top_transfers');
  assert.strictEqual(document.getElementById('stats-val-besttime').textContent, '1:12');
  assert.strictEqual(document.getElementById('stats-val-avgtime').textContent, '1:48');

  // Empty timed wins -> '--' placeholder (never NaN or 0:00)
  localStorage.setItem(
    'footy_v2_career_path',
    JSON.stringify({
      played: 1,
      won: 1,
      streak: 1,
      maxStreak: 1,
      lastPlayedDate: '2026-12-22',
      history: {
        149: { score: 1, maxScore: 1, won: true, date: '2026-12-22' },
      },
    })
  );
  sandbox.FootyUI.openStatsModal('career_path');
  assert.strictEqual(document.getElementById('stats-val-besttime').textContent, '--');
  assert.strictEqual(document.getElementById('stats-val-avgtime').textContent, '--');

  // Spanish localization check
  const hEs = createDomHarness({
    lang: 'es',
    pathname: '/es/games/top_transfers.html',
    startMs: Date.UTC(2026, 11, 22, 12, 0, 0),
  });
  hEs.localStorage.setItem('footy_v2_top_transfers', JSON.stringify(raw));
  hEs.sandbox.FootyUI.openStatsModal('top_transfers');
  assert.strictEqual(hEs.document.getElementById('stats-val-besttime').textContent, '1:12');
  assert.ok(hEs.document.getElementById('stats-modal').innerHTML.includes('Mejor Tiempo'));
  assert.ok(hEs.document.getElementById('stats-modal').innerHTML.includes('Tiempo Medio'));
});

// 5. Challenge payload encoding/decoding & length budget
test('encodeChallengePayload/decodeChallengePayload round-trip optional t, stay under 200 chars, and preserve v1 links', () => {
  const { sandbox } = createDomHarness();
  const { encodeChallengePayload, decodeChallengePayload } = sandbox.FootyUI;

  // Max realistic payload with 16-char name + rarity + solveTimeSec
  const encoded = encodeChallengePayload({
    gameKey: 'missing_xi',
    date: '2026-12-22',
    score: 11,
    maxScore: 11,
    livesLeft: 5,
    won: true,
    rarityScore: 98,
    solveTimeSec: 3599,
    name: 'Maximiliano12345',
  });
  assert.ok(encoded && encoded.length < 200, `Expected < 200 chars, got ${encoded.length}`);
  const decoded = decodeChallengePayload(encoded);
  assert.strictEqual(decoded.solveTimeSec, 3599);
  assert.strictEqual(decoded.rarityScore, 98);
  assert.strictEqual(decoded.name, 'Maximiliano12345');

  // Backward compatibility: v1 payload without `t`
  const v1Encoded = encodeChallengePayload({
    gameKey: 'top_transfers',
    date: '2026-12-22',
    score: 10,
    maxScore: 10,
    livesLeft: 5,
    won: true,
    name: 'Alex',
  });
  const v1Decoded = decodeChallengePayload(v1Encoded);
  assert.strictEqual(v1Decoded.solveTimeSec, undefined);
  assert.strictEqual(v1Decoded.score, 10);

  // Invalid `t` values are rejected
  const badBase = { v: 1, g: 'top_transfers', d: '2026-12-22', s: 10, m: 10, l: 5, w: 1 };
  const encodeRaw = (obj) =>
    Buffer.from(JSON.stringify(obj), 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  assert.strictEqual(decodeChallengePayload(encodeRaw({ ...badBase, t: 0 })), null);
  assert.strictEqual(decodeChallengePayload(encodeRaw({ ...badBase, t: -10 })), null);
  assert.strictEqual(decodeChallengePayload(encodeRaw({ ...badBase, t: 999999 })), null);
  assert.strictEqual(decodeChallengePayload(encodeRaw({ ...badBase, t: 'fast' })), null);
});

// 6. Challenge comparison & time tie-breaker precedence
test('compareChallengeResults breaks equal score+lives ties by rarity first, then faster solveTimeSec', () => {
  const { sandbox } = createDomHarness();
  const cmp = sandbox.FootyUI.compareChallengeResults;

  // Non-rarity mode: equal score + lives -> faster player wins on time
  const winOnTime = cmp(
    { score: 10, maxScore: 10, livesLeft: 5, won: true, solveTimeSec: 72 },
    { score: 10, maxScore: 10, livesLeft: 5, won: true, solveTimeSec: 95 }
  );
  assert.strictEqual(winOnTime.verdict, 'win');
  assert.strictEqual(winOnTime.tieBreaker, 'time');
  assert.strictEqual(winOnTime.playerTimeSec, 72);
  assert.strictEqual(winOnTime.challengerTimeSec, 95);

  // Slower player loses on time
  const loseOnTime = cmp(
    { score: 10, maxScore: 10, livesLeft: 5, won: true, solveTimeSec: 120 },
    { score: 10, maxScore: 10, livesLeft: 5, won: true, solveTimeSec: 95 }
  );
  assert.strictEqual(loseOnTime.verdict, 'loss');
  assert.strictEqual(loseOnTime.tieBreaker, 'time');

  // Equal times -> tie
  const equalTime = cmp(
    { score: 10, maxScore: 10, livesLeft: 5, won: true, solveTimeSec: 95 },
    { score: 10, maxScore: 10, livesLeft: 5, won: true, solveTimeSec: 95 }
  );
  assert.strictEqual(equalTime.verdict, 'tie');
  assert.strictEqual(equalTime.tieBreaker, undefined);

  // Unified strict weak ordering: recorded time beats missing/null time, and null vs null ties
  const timedBeatsNull = cmp(
    { score: 10, maxScore: 10, livesLeft: 5, won: true, solveTimeSec: 72 },
    { score: 10, maxScore: 10, livesLeft: 5, won: true, solveTimeSec: null }
  );
  assert.strictEqual(timedBeatsNull.verdict, 'win');
  assert.strictEqual(timedBeatsNull.tieBreaker, 'time');

  const bothNullTie = cmp(
    { score: 10, maxScore: 10, livesLeft: 5, won: true, solveTimeSec: null },
    { score: 10, maxScore: 10, livesLeft: 5, won: true, solveTimeSec: null }
  );
  assert.strictEqual(bothNullTie.verdict, 'tie');
  assert.strictEqual(bothNullTie.tieBreaker, undefined);

  // Rarity mode: rarity takes precedence over time
  const rarityFirst = cmp(
    { score: 10, maxScore: 10, livesLeft: 5, won: true, rarityScore: 85, solveTimeSec: 50 },
    { score: 10, maxScore: 10, livesLeft: 5, won: true, rarityScore: 40, solveTimeSec: 120 }
  );
  assert.strictEqual(rarityFirst.verdict, 'loss');
  assert.strictEqual(rarityFirst.tieBreaker, 'rarity');

  // Rarity mode: equal rarity falls back to time tie-breaker
  const rarityTiedTimeWins = cmp(
    { score: 10, maxScore: 10, livesLeft: 5, won: true, rarityScore: 40, solveTimeSec: 50 },
    { score: 10, maxScore: 10, livesLeft: 5, won: true, rarityScore: 40, solveTimeSec: 120 }
  );
  assert.strictEqual(rarityTiedTimeWins.verdict, 'win');
  assert.strictEqual(rarityTiedTimeWins.tieBreaker, 'time');
});

// 7. Share text and end-game modal (EN & ES)
test('buildShareText appends solve time and encodes t in challenge URL', () => {
  const { sandbox } = createDomHarness();
  const text = sandbox.FootyUI.buildShareText({
    gameKey: 'top_transfers',
    date: '2026-12-22',
    title: '⚽ Playmaker Top Transfers',
    score: 10,
    maxScore: 10,
    won: true,
    livesLeft: 5,
    solveTimeSec: 72,
    grid: '🟩🟩🟩🟩🟩',
  });
  assert.ok(text.includes('⏱ 1:12'), `Expected '⏱ 1:12' in share text: ${text}`);
  const match = text.match(/#c=([A-Za-z0-9_-]+)/);
  assert.ok(match, 'Expected challenge URL in share text');
  const decoded = sandbox.FootyUI.decodeChallengePayload(match[1]);
  assert.strictEqual(decoded.solveTimeSec, 72);

  // Without solveTimeSec (legacy) -> no ⏱ token
  const legacyText = sandbox.FootyUI.buildShareText({
    gameKey: 'top_transfers',
    date: '2026-12-22',
    title: '⚽ Playmaker Top Transfers',
    score: 10,
    maxScore: 10,
    won: true,
    livesLeft: 5,
    grid: '🟩🟩🟩🟩🟩',
  });
  assert.ok(!legacyText.includes('⏱'));
});

test('FootyModal renders solve time and time tie-breaker verdict in EN and ES', async () => {
  async function verifyModal(lang, expectedWinSuffix, expectedTimeLabel) {
    const h = createDomHarness({
      lang,
      pathname: lang === 'es' ? '/es/games/top_transfers.html' : '/games/top_transfers.html',
      startMs: Date.UTC(2026, 11, 22, 12, 0, 0),
    });
    const { sandbox, document, createEl } = h;
    const modalEl = createEl('DIV', 'end-modal');
    modalEl.classList.add('hidden');
    const modalCard = createEl('DIV');
    modalCard.className = 'fa-modal-card';
    modalCard.innerHTML =
      '<div id="modal-icon"></div>' +
      '<h2 id="modal-title"></h2>' +
      '<p id="modal-subtitle"></p>' +
      '<div id="modal-stats-grid">' +
      '<div><div id="modal-score"></div></div>' +
      '<div><div id="modal-streak"></div></div>' +
      '<div><div id="modal-best"></div></div>' +
      '</div>' +
      '<div id="modal-share-preview"></div>';
    modalEl.appendChild(modalCard);
    document.body.appendChild(modalEl);

    const modal = new sandbox.FootyUI.FootyModal({
      modalId: 'end-modal',
      gameId: 'top_transfers',
      scoreLabel: 'Guessed',
    });

    // Inject active challenge with equal score + lives but slower time (95s vs 72s)
    const token = sandbox.FootyUI.encodeChallengePayload({
      score: 10,
      maxScore: 10,
      lives: 5,
      outcome: 'win',
      solveTimeSec: 95,
      name: 'Alex',
    });
    sandbox.FootyUI._challengeApi = sandbox.FootyUI;
    sandbox.location.hash = `#c=${token}`;
    sandbox.FootyUI.initChallenge();

    modal.show({
      won: true,
      score: 10,
      maxScore: 10,
      streak: 5,
      maxStreak: 9,
      lives: 5,
      solveTimeSec: 72,
      title: 'MASTERMIND',
      subtitle: 'Solved!',
      shareText: 'Share',
    });
    await new Promise((r) => setImmediate(r));

    const timeWrap = document.getElementById('modal-time-wrap');
    const timeVal = document.getElementById('modal-time');
    const h2hEl = document.getElementById('fa-modal-h2h');
    assert.ok(!timeWrap.classList.contains('hidden'), 'Expected #modal-time-wrap visible');
    assert.strictEqual(timeVal.textContent, '1:12');
    assert.ok(timeWrap.innerHTML.includes(expectedTimeLabel));
    assert.ok(
      h2hEl.innerHTML.includes(expectedWinSuffix),
      `Expected ${expectedWinSuffix} in ${h2hEl.innerHTML}`
    );
    assert.ok(h2hEl.innerHTML.includes('1:12'));
    assert.ok(h2hEl.innerHTML.includes('1:35'));

    // Legacy result without solveTimeSec hides #modal-time-wrap
    modal.show({
      won: true,
      score: 10,
      maxScore: 10,
      streak: 5,
      maxStreak: 9,
      lives: 5,
      title: 'MASTERMIND',
      subtitle: 'Solved!',
      shareText: 'Share',
    });
    assert.ok(
      timeWrap.classList.contains('hidden'),
      'Expected #modal-time-wrap hidden for legacy result'
    );
  }

  await verifyModal('en', '(Won on Time)', 'Time');
  await verifyModal('es', '(Ganado por Tiempo)', 'Tiempo');
});

runAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
