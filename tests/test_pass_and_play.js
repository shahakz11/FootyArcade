/**
 * Unit tests for games/footy-pass-and-play.js and FootyEngineKit Pass & Play hooks.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const PNP_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-pass-and-play.js'), 'utf8');
const KIT_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-engine-kit.js'), 'utf8');

function createFakeElement(tag) {
  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    id: '',
    className: '',
    textContent: '',
    innerHTML: '',
    value: '',
    type: '',
    style: {},
    dataset: {},
    attributes: {},
    children: [],
    parentNode: null,
    listeners: {},
    classList: {
      _set: new Set(),
      add(...cls) {
        cls.forEach((c) => this._set.add(c));
      },
      remove(...cls) {
        cls.forEach((c) => this._set.delete(c));
      },
      contains(c) {
        return this._set.has(c);
      },
      toggle(c, force) {
        if (force === undefined) {
          if (this._set.has(c)) this._set.delete(c);
          else this._set.add(c);
        } else if (force) {
          this._set.add(c);
        } else {
          this._set.delete(c);
        }
      },
    },
    setAttribute(k, v) {
      this.attributes[k] = String(v);
      if (k === 'id') this.id = String(v);
    },
    getAttribute(k) {
      return this.attributes[k] ?? null;
    },
    hasAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attributes, k);
    },
    removeAttribute(k) {
      delete this.attributes[k];
      if (k === 'id') this.id = '';
    },
    appendChild(child) {
      if (!child) return child;
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      if (!child) return child;
      child.parentNode = this;
      const idx = this.children.indexOf(ref);
      if (idx === -1) this.children.push(child);
      else this.children.splice(idx, 0, child);
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) this.children.splice(idx, 1);
      if (child) child.parentNode = null;
      return child;
    },
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    },
    addEventListener(evt, fn) {
      if (!this.listeners[evt]) this.listeners[evt] = [];
      this.listeners[evt].push(fn);
    },
    removeEventListener(evt, fn) {
      if (!this.listeners[evt]) return;
      this.listeners[evt] = this.listeners[evt].filter((f) => f !== fn);
    },
    click() {
      (this.listeners.click || []).forEach((fn) => fn({ preventDefault() {}, target: el }));
    },
    focus() {},
    querySelector(sel) {
      if (sel.startsWith('#')) return findById(el, sel.slice(1));
      return null;
    },
  };
  return el;
}

function findById(root, id) {
  if (!root) return null;
  if (root.id === id) return root;
  for (const ch of root.children || []) {
    const found = findById(ch, id);
    if (found) return found;
  }
  return null;
}

function collectMatchingNodes(root, predicate, out = []) {
  if (!root) return out;
  if (predicate(root)) out.push(root);
  for (const ch of root.children || []) {
    collectMatchingNodes(ch, predicate, out);
  }
  return out;
}

function createTestEnv(opts = {}) {
  const head = createFakeElement('head');
  const body = createFakeElement('body');
  if (opts.assetPrefix) {
    body.setAttribute('data-asset-prefix', opts.assetPrefix);
  }
  if (opts.leagueSlug) {
    body.setAttribute('data-league-slug', opts.leagueSlug);
  }
  const main = createFakeElement('main');
  const guessPanel = createFakeElement('section');
  guessPanel.id = 'fa-guess-panel';
  main.appendChild(guessPanel);
  if (opts.withLeagueModeBar) {
    const lmBar = createFakeElement('div');
    lmBar.id = 'fa-league-mode-bar';
    lmBar.style.display = opts.leagueBarDisplay ?? 'flex';
    main.appendChild(lmBar);
  }
  body.appendChild(main);

  const trackedEvents = [];
  const fetchedUrls = [];
  const toasts = [];
  const announces = [];
  let lsWrites = 0;

  const localStorage = {
    _data: Object.create(null),
    getItem(k) {
      return Object.prototype.hasOwnProperty.call(this._data, k) ? this._data[k] : null;
    },
    setItem(k, v) {
      lsWrites++;
      this._data[k] = String(v);
    },
    removeItem(k) {
      lsWrites++;
      delete this._data[k];
    },
  };

  const sessionStorage = {
    _data: Object.create(null),
    getItem(k) {
      return Object.prototype.hasOwnProperty.call(this._data, k) ? this._data[k] : null;
    },
    setItem(k, v) {
      this._data[k] = String(v);
    },
    removeItem(k) {
      delete this._data[k];
    },
  };

  const intervals = new Map();
  let nextIntervalId = 1;
  const fakeSetInterval = (fn, ms) => {
    const id = nextIntervalId++;
    intervals.set(id, { fn, ms });
    return id;
  };
  const fakeClearInterval = (id) => {
    intervals.delete(id);
  };
  const tickSeconds = (n = 1) => {
    for (let i = 0; i < n; i++) {
      for (const entry of Array.from(intervals.values())) {
        entry.fn();
      }
    }
  };

  const docListeners = {};
  const document = {
    readyState: 'complete',
    visibilityState: 'visible',
    head,
    body,
    documentElement: { lang: opts.lang || 'en' },
    createElement: createFakeElement,
    getElementById: (id) => findById(body, id) || findById(head, id),
    querySelector: (sel) => {
      if (sel === '#fa-guess-panel') return guessPanel;
      if (sel === 'main') return main;
      if (sel === 'link[href*="footy-ui.min.css"]') {
        return (
          collectMatchingNodes(
            head,
            (el) =>
              el.tagName === 'LINK' &&
              String(el.getAttribute?.('href') || '').includes('footy-ui.min.css')
          )[0] || null
        );
      }
      if (sel.startsWith('#')) return findById(body, sel.slice(1)) || findById(head, sel.slice(1));
      return null;
    },
    querySelectorAll: (sel) => {
      if (sel.includes('aria-modal="true"') || sel.includes('role="dialog"')) {
        return collectMatchingNodes(
          body,
          (el) =>
            el.getAttribute?.('aria-modal') === 'true' || el.getAttribute?.('role') === 'dialog'
        );
      }
      return [];
    },
    addEventListener(evt, fn) {
      if (!docListeners[evt]) docListeners[evt] = [];
      docListeners[evt].push(fn);
    },
    removeEventListener(evt, fn) {
      if (!docListeners[evt]) return;
      docListeners[evt] = docListeners[evt].filter((f) => f !== fn);
    },
    _listeners: docListeners,
    _dispatch(evt) {
      (docListeners[evt] || []).forEach((fn) => fn({ type: evt }));
    },
  };

  const defaultFetch = async (url) => {
    if (url.includes('league-packs/champions-league/') && url.includes('/index.json')) {
      return {
        ok: true,
        json: async () => ({ count: 2, chunk_size: 10, version: 'v1' }),
      };
    }
    if (url.includes('league-packs/champions-league/') && url.includes('/c0.json')) {
      return {
        ok: true,
        json: async () => ({
          puzzles: [
            {
              id: 'cl-tat-1',
              puzzle_num: 1,
              data: {
                statement_a: 'Played for Real Madrid',
                statement_b: 'Played for Chelsea',
                answer_names: ['Eden Hazard'],
              },
            },
            {
              id: 'cl-tat-2',
              puzzle_num: 2,
              data: {
                statement_a: 'Played for Barcelona',
                statement_b: 'Played for PSG',
                answer_names: ['Neymar'],
              },
            },
          ],
        }),
      };
    }
    return { ok: false, status: 404 };
  };

  const fetchImpl = async (url) => {
    fetchedUrls.push(url);
    if (typeof opts.fetch === 'function') {
      return opts.fetch(url);
    }
    return defaultFetch(url);
  };

  const winListeners = {};
  const windowObj = {
    document,
    addEventListener(evt, fn) {
      if (!winListeners[evt]) winListeners[evt] = [];
      winListeners[evt].push(fn);
    },
    removeEventListener(evt, fn) {
      if (!winListeners[evt]) return;
      winListeners[evt] = winListeners[evt].filter((f) => f !== fn);
    },
    _listeners: winListeners,
    _dispatch(evt) {
      (winListeners[evt] || []).forEach((fn) => fn({ type: evt }));
    },
    location: {
      hostname: opts.hostname || 'playmaker.best',
      pathname: opts.pathname || '/games/this_and_that.html',
      search: opts.search || '',
      href: `https://playmaker.best${opts.pathname || '/games/this_and_that.html'}${opts.search || ''}`,
      assignedUrl: '',
      assign(u) {
        this.assignedUrl = String(u);
        this.href = String(u);
      },
    },
    localStorage,
    sessionStorage,
    FootyLeagueMode: opts.leagueModeActive ? { active: opts.leagueModeActive } : undefined,
    FootyUI: {
      isSpanishLocale: () => opts.lang === 'es',
      trackEvent(name, params) {
        trackedEvents.push({ name, params });
      },
      toast(msg, type) {
        toasts.push({ msg, type });
      },
      announce(msg) {
        announces.push(msg);
      },
      ...(opts.footyDialog ? { FootyDialog: opts.footyDialog } : {}),
    },
    FootyI18n: {
      isSpanish: () => opts.lang === 'es',
      tr: (_k, fb) => fb,
    },
    fetch: fetchImpl,
  };
  windowObj.window = windowObj;
  windowObj.globalThis = windowObj;

  const ctx = vm.createContext({
    window: windowObj,
    document,
    localStorage,
    sessionStorage,
    fetch: windowObj.fetch,
    FootyUI: windowObj.FootyUI,
    FootyI18n: windowObj.FootyI18n,
    FootyLeagueMode: windowObj.FootyLeagueMode,
    URL,
    URLSearchParams,
    console,
    setTimeout,
    clearTimeout,
    setInterval: fakeSetInterval,
    clearInterval: fakeClearInterval,
  });

  vm.runInContext(KIT_SRC, ctx);
  vm.runInContext(PNP_SRC, ctx);

  return {
    window: windowObj,
    pnp: windowObj.FootyPassAndPlay,
    kit: windowObj.FootyEngineKit,
    trackedEvents,
    fetchedUrls,
    toasts,
    announces,
    intervals,
    tickSeconds,
    sessionStorage,
    getLsWrites: () => lsWrites,
    document,
  };
}

async function runTests() {
  // 1. Name sanitization (16-char limit, strip HTML/control chars, fallback)
  {
    const { pnp } = createTestEnv();
    assert.strictEqual(pnp.sanitizePlayerName('  Alex   Smith  ', 'Player 1'), 'Alex Smith');
    assert.strictEqual(pnp.sanitizePlayerName('<script>Bob</script>', 'Player 1'), 'Player 1');
    assert.strictEqual(pnp.sanitizePlayerName('<b>Bob</b>', 'Player 1'), 'Bob');
    assert.strictEqual(pnp.sanitizePlayerName('ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'Player 1').length, 16);
    assert.strictEqual(pnp.sanitizePlayerName('   ', 'Player 2'), 'Player 2');
  }

  // 2. Thin hooks are no-ops when Pass & Play is inactive
  {
    const { kit } = createTestEnv();
    assert.strictEqual(kit.isPassAndPlayActive(), false);
    assert.strictEqual(kit.onGuessResult({ isCorrect: true }), null);
    assert.strictEqual(kit.onTurnAdvance(), null);
    assert.strictEqual(kit.onMatchEnd({ reason: 'board_cleared' }), null);
  }

  // 3. Full 2-player turn lifecycle, scoring, per-player life loss, elimination skipping, match end, rematch, solo exit, zero localStorage writes
  {
    const { pnp, kit, trackedEvents, fetchedUrls, getLsWrites, document } = createTestEnv();
    let resetCalls = 0;
    let lastResetData = null;
    let lastResetMeta = null;
    let exitSoloCalls = 0;

    const adapter = {
      gameId: 'this_and_that',
      accentColor: '#c084fc',
      defaultLives: 2,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => 10,
      resetBoardForMatch(newData, meta) {
        resetCalls++;
        lastResetData = newData || null;
        lastResetMeta = meta || null;
      },
      exitToSolo() {
        exitSoloCalls++;
      },
    };

    const st = pnp.startMatch(adapter, {
      p1Name: 'Alex',
      p2Name: 'Sam',
      livesPerPlayer: 2,
    });

    assert.strictEqual(pnp.isActive(), true);
    assert.strictEqual(kit.isPassAndPlayActive(), true);
    assert.strictEqual(resetCalls, 1);
    assert.strictEqual(st.players[0].name, 'Alex');
    assert.strictEqual(st.players[1].name, 'Sam');
    assert.strictEqual(st.players[0].lives, 2);
    assert.strictEqual(st.players[1].lives, 2);
    assert.strictEqual(st.activeIndex, 0);
    assert.ok(document.getElementById('fa-pnp-hud'), 'HUD should be mounted');
    assert.strictEqual(trackedEvents[0].name, 'pass_and_play_start');

    // Persistence lifecycle save MUST be bypassed while Pass & Play is active
    let savedToStorage = 0;
    const persistence = kit.createPersistenceLifecycle({
      storage: {
        saveInProgress() {
          savedToStorage++;
        },
      },
      gameId: 'this_and_that',
      puzzleNum: 10,
      buildState: () => ({ score: 1 }),
    });
    assert.strictEqual(persistence.save(), false);
    assert.strictEqual(savedToStorage, 0);

    // Turn 1 (Alex): correct guess -> +1 point, slot 0 owned by Alex, turn passes to Sam
    const r1 = kit.onGuessResult({ isCorrect: true, points: 1, slotIds: [0], guess: 'Ronaldo' });
    assert.strictEqual(r1.ended, false);
    assert.strictEqual(r1.owner.name, 'Alex');
    assert.strictEqual(r1.owner.index, 0);
    assert.strictEqual(pnp.getOwner(0).name, 'Alex');
    assert.strictEqual(pnp.getState().players[0].score, 1);
    assert.strictEqual(pnp.getState().activeIndex, 1);

    // Turn 2 (Sam): wrong guess -> Sam loses 1 life (1 left), Alex keeps 2 lives, turn passes to Alex
    const r2 = kit.onGuessResult({ isCorrect: false, guess: 'Wrong Player' });
    assert.strictEqual(r2.ended, false);
    assert.strictEqual(pnp.getState().players[0].lives, 2);
    assert.strictEqual(pnp.getState().players[1].lives, 1);
    assert.strictEqual(pnp.getState().activeIndex, 0);

    // Turn 3 (Alex): correct guess -> +1 point (2 total), turn passes to Sam
    const r3 = kit.onGuessResult({ isCorrect: true, points: 1, slotIds: [1], guess: 'Luis Figo' });
    assert.strictEqual(r3.ended, false);
    assert.strictEqual(pnp.getState().players[0].score, 2);
    assert.strictEqual(pnp.getState().activeIndex, 1);

    // Turn 4 (Sam): wrong guess -> Sam reaches 0 lives (eliminated!), turn returns to Alex
    const r4 = kit.onGuessResult({ isCorrect: false, guess: 'Another Miss' });
    assert.strictEqual(r4.ended, false);
    assert.strictEqual(pnp.getState().players[1].lives, 0);
    assert.strictEqual(pnp.getState().activeIndex, 0);

    // Turn 5 (Alex): wrong guess -> Alex has 1 life left, Sam is eliminated so turn STAYS on Alex!
    const r5 = kit.onGuessResult({ isCorrect: false, guess: 'Alex Miss 1' });
    assert.strictEqual(r5.ended, false);
    assert.strictEqual(pnp.getState().players[0].lives, 1);
    assert.strictEqual(pnp.getState().activeIndex, 0, 'Eliminated Sam must be skipped');

    // Turn 6 (Alex): wrong guess -> both players out of lives -> ended: true
    const r6 = kit.onGuessResult({ isCorrect: false, guess: 'Alex Miss 2' });
    assert.strictEqual(r6.ended, true);
    assert.strictEqual(pnp.getState().players[0].lives, 0);

    // End match -> emits pass_and_play_complete and renders match-end modal
    const endRes = kit.onMatchEnd({ reason: 'lives_exhausted' });
    assert.strictEqual(endRes.winner.name, 'Alex');
    assert.strictEqual(endRes.isDraw, false);
    assert.ok(document.getElementById('fa-pnp-result-modal'), 'Match-end modal should be mounted');
    assert.ok(
      trackedEvents.some(
        (e) => e.name === 'pass_and_play_complete' && e.params.winner === 'player_1'
      ),
      'pass_and_play_complete should be tracked with winner=player_1'
    );

    // Rematch -> transitions directly to champions-league pack without probing /games/puzzles/, unwraps .data, resets scores/lives in memory, emits pass_and_play_rematch
    await pnp.rematch();
    assert.strictEqual(resetCalls, 2);
    assert.ok(
      !fetchedUrls.some((u) => u.includes('puzzles/')),
      `Default rematch must never fetch /games/puzzles/ URLs, got: ${fetchedUrls.join(', ')}`
    );
    assert.ok(
      lastResetData && lastResetData.statement_a === 'Played for Real Madrid',
      'Rematch should unwrap champions-league puzzle #1 .data payload'
    );
    assert.strictEqual(lastResetData.data, undefined, 'Unwrapped payload must not remain wrapped');
    assert.strictEqual(lastResetMeta.puzzleNum, 1);
    assert.strictEqual(lastResetMeta.puzzleId, 'cl-tat-1');
    assert.strictEqual(pnp.getState().packSlug, 'champions-league');
    assert.strictEqual(pnp.getState().packIndex, 0);
    assert.strictEqual(pnp.getState().players[0].score, 0);
    assert.strictEqual(pnp.getState().players[1].score, 0);
    assert.strictEqual(pnp.getState().players[0].lives, 2);
    assert.strictEqual(pnp.getState().players[1].lives, 2);
    assert.strictEqual(pnp.getOwner(0), null);
    assert.ok(
      trackedEvents.some((e) => e.name === 'pass_and_play_rematch'),
      'pass_and_play_rematch should be tracked'
    );

    // Consecutive rematch -> advances to champions-league puzzle #2 without duplicates or /games/puzzles/ fetches
    await pnp.rematch();
    assert.strictEqual(resetCalls, 3);
    assert.ok(
      !fetchedUrls.some((u) => u.includes('puzzles/')),
      `Subsequent rematch must never fetch /games/puzzles/ URLs, got: ${fetchedUrls.join(', ')}`
    );
    assert.strictEqual(lastResetData.statement_a, 'Played for Barcelona');
    assert.strictEqual(lastResetMeta.puzzleId, 'cl-tat-2');
    assert.strictEqual(pnp.getState().packIndex, 1);

    // Exit to Solo -> deactivates Pass & Play, removes HUD, invokes adapter.exitToSolo
    pnp.exitToSolo();
    assert.strictEqual(pnp.isActive(), false);
    assert.strictEqual(kit.isPassAndPlayActive(), false);
    assert.strictEqual(document.getElementById('fa-pnp-hud'), null);
    assert.strictEqual(exitSoloCalls, 1);

    // Zero localStorage mutations throughout entire Pass & Play lifecycle!
    assert.strictEqual(getLsWrites(), 0, 'Pass & Play must never write to localStorage');
  }

  // 3b. Per-player-per-round hint limit & turn passing on reveal
  {
    const toasts = [];
    const announces = [];
    const env = createTestEnv();
    env.window.FootyUI.toast = (msg, type) => toasts.push({ msg, type });
    env.window.FootyUI.announce = (msg) => announces.push(msg);

    // Inactive: hints allowed, onReveal is no-op
    assert.strictEqual(env.kit.canUsePassAndPlayHint(), true);
    const inactiveHint = env.kit.consumePassAndPlayHint();
    assert.strictEqual(inactiveHint.allowed, true);
    assert.strictEqual(inactiveHint.pnp, false);
    assert.strictEqual(env.kit.onReveal({ slotId: 0 }), null);

    let resetCalls = 0;
    const adapter = {
      gameId: 'top_transfers',
      accentColor: '#38bdf8',
      initialLives: 2,
      getPuzzleNum: () => 10,
      resetBoardForMatch() {
        resetCalls++;
      },
      exitToSolo() {},
    };

    const st = env.pnp.startMatch(adapter, {
      p1Name: 'Alex',
      p2Name: 'Sam',
      livesPerPlayer: 2,
    });
    assert.strictEqual(st.players[0].hintsUsed, 0);
    assert.strictEqual(st.players[0].maxHints, 1);
    assert.strictEqual(st.players[1].hintsUsed, 0);
    assert.strictEqual(st.players[1].maxHints, 1);
    assert.strictEqual(env.kit.canUsePassAndPlayHint(), true);
    assert.strictEqual(env.pnp.canUseHint(0), true);
    assert.strictEqual(env.pnp.canUseHint(1), true);
    assert.strictEqual(env.document.body.dataset.pnpCanHint, 'true');

    // Player 1 takes 1st hint -> allowed, P1 now at 0 remaining, P2 still has 1 remaining
    const h1 = env.kit.consumePassAndPlayHint();
    assert.strictEqual(h1.allowed, true);
    assert.strictEqual(h1.remaining, 0);
    assert.strictEqual(h1.playerIndex, 0);
    assert.strictEqual(env.pnp.canUseHint(0), false);
    assert.strictEqual(env.pnp.canUseHint(1), true);
    assert.strictEqual(env.kit.canUsePassAndPlayHint(), false);
    assert.strictEqual(env.document.body.dataset.pnpCanHint, 'false');

    // Player 1 tries a 2nd hint in the same round -> blocked with toast
    const h1Second = env.kit.consumePassAndPlayHint();
    assert.strictEqual(h1Second.allowed, false);
    assert.strictEqual(h1Second.remaining, 0);
    assert.ok(
      toasts.some((t) => t.msg.includes('Alex') && t.msg.includes('1 hint')),
      'Blocked 2nd hint should notify active player'
    );

    // Player 1 uses Reveal (without deducting life, e.g. Top Transfers) -> score stays 0, lives stay 2, turn passes to Sam!
    const rev1 = env.kit.onReveal({ slotId: 0, deductLife: false, boardExhausted: false });
    assert.strictEqual(rev1.ended, false);
    assert.strictEqual(env.pnp.getState().activeIndex, 1, 'Reveal must pass turn to Player 2');
    assert.strictEqual(env.pnp.getState().players[0].score, 0, 'Reveal must not award points');
    assert.strictEqual(
      env.pnp.getState().players[0].lives,
      2,
      'deductLife:false must preserve lives'
    );
    assert.strictEqual(
      env.kit.canUsePassAndPlayHint(),
      true,
      'Player 2 must still have their 1 hint'
    );
    assert.strictEqual(env.document.body.dataset.pnpCanHint, 'true');

    // Player 2 takes their 1 hint -> allowed, then 2nd hint blocked
    const h2 = env.kit.consumePassAndPlayHint();
    assert.strictEqual(h2.allowed, true);
    assert.strictEqual(h2.playerIndex, 1);
    assert.strictEqual(env.pnp.canUseHint(1), false);
    assert.strictEqual(env.kit.consumePassAndPlayHint().allowed, false);

    // Player 2 uses Reveal with deductLife: true (e.g. This & That) -> P2 loses 1 life, turn passes back to Alex
    const rev2 = env.kit.onReveal({ slotId: 1, deductLife: true, boardExhausted: false });
    assert.strictEqual(rev2.ended, false);
    assert.strictEqual(env.pnp.getState().players[1].lives, 1);
    assert.strictEqual(env.pnp.getState().activeIndex, 0, 'Reveal must pass turn back to Player 1');
    assert.strictEqual(
      env.kit.canUsePassAndPlayHint(),
      false,
      'Player 1 still has 0 hints in round 1'
    );

    // Reveal on last board slot -> ends match without passing turn
    const revEnd = env.kit.onReveal({ slotId: 2, deductLife: false, boardExhausted: true });
    assert.strictEqual(revEnd.ended, true);
    assert.strictEqual(env.pnp.getState().ended, true);

    // Rematch -> round 2 resets hintsUsed to 0 for both players!
    await env.pnp.rematch();
    assert.strictEqual(resetCalls, 2);
    assert.strictEqual(env.pnp.getState().roundNumber, 2);
    assert.strictEqual(env.pnp.getState().players[0].hintsUsed, 0);
    assert.strictEqual(env.pnp.getState().players[1].hintsUsed, 0);
    assert.strictEqual(env.pnp.canUseHint(0), true);
    assert.strictEqual(env.pnp.canUseHint(1), true);
    assert.strictEqual(env.kit.canUsePassAndPlayHint(), true);
    assert.strictEqual(env.document.body.dataset.pnpCanHint, 'true');

    // Active player in round 2 (Sam, index 1) can take 1 hint cleanly
    const hRound2 = env.kit.consumePassAndPlayHint();
    assert.strictEqual(hRound2.allowed, true);
    assert.strictEqual(hRound2.playerIndex, 1);

    // Exit to solo cleans up dataset flag
    env.pnp.exitToSolo();
    assert.strictEqual(env.document.body.dataset.pnpCanHint, undefined);
  }

  // 3c. Engine source contracts for Pass & Play hint limits and reveal turn passing
  {
    const top10Src = fs.readFileSync(path.join(ROOT, 'games', 'footy-top10-engine.js'), 'utf8');
    const tatSrc = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'this_and_that.js'), 'utf8');
    const abSrc = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'anyone_but.js'), 'utf8');
    const pfSrc = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'passport_fc.js'), 'utf8');
    const molSrc = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'more_or_less.js'), 'utf8');
    const tdSrc = fs.readFileSync(
      path.join(ROOT, 'src', 'engines', 'transfer_destination.js'),
      'utf8'
    );
    const pwSrc = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'played_with.js'), 'utf8');
    const pcSrc = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'player_chain.js'), 'utf8');
    const i18nSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');

    assert.ok(
      top10Src.includes('consumePassAndPlayHint'),
      'footy-top10-engine.js must enforce PnP hint limit'
    );
    assert.ok(top10Src.includes('onReveal'), 'footy-top10-engine.js must pass turn on reveal');
    assert.ok(
      tatSrc.includes('consumePassAndPlayHint'),
      'this_and_that.js must enforce PnP hint limit'
    );
    assert.ok(tatSrc.includes('FootyEngineKit.onReveal'), 'this_and_that.js must use onReveal');
    assert.ok(
      abSrc.includes('consumePassAndPlayHint'),
      'anyone_but.js must enforce PnP hint limit'
    );
    assert.ok(
      pfSrc.includes('consumePassAndPlayHint'),
      'passport_fc.js must enforce PnP hint limit'
    );
    assert.ok(pfSrc.includes('FootyEngineKit.onReveal'), 'passport_fc.js must use onReveal');
    assert.ok(
      molSrc.includes('supportsHints: false'),
      'more_or_less.js must disable PnP hint pill since it has no hints'
    );
    assert.ok(
      tdSrc.includes('supportsHints: false'),
      'transfer_destination.js must disable PnP hint pill since it has no hints'
    );
    assert.ok(
      pwSrc.includes('getRevealedAnswer: getRevealedPlayerInfo'),
      'played_with.js pnpAdapter must wire getRevealedAnswer'
    );
    assert.ok(
      pcSrc.includes('getRevealedAnswer: getRevealedPlayerInfo'),
      'player_chain.js pnpAdapter must wire getRevealedAnswer'
    );
    assert.ok(
      i18nSrc.includes('mystery_player_label:') && i18nSrc.includes('mystery_player_was_label:'),
      'games/footy-i18n.js must define mystery_player_label and mystery_player_was_label'
    );
    for (const loc of ['en', 'es', 'pt']) {
      const cat = JSON.parse(
        fs.readFileSync(path.join(ROOT, 'data', 'i18n', `${loc}.json`), 'utf8')
      );
      assert.ok(
        cat.runtime && cat.runtime.mystery_player_label && cat.runtime.mystery_player_was_label,
        `data/i18n/${loc}.json must define mystery_player_label and mystery_player_was_label`
      );
    }
  }

  // 4. Wrapped { id, puzzle_num, data } unwrapping across all 6 modes (League Pack + archive rematch)
  {
    const modePayloads = [
      {
        gameId: 'top_scorers',
        field: 'scorers',
        data: {
          name: 'Premier League 2023/24',
          scorers: [{ player_name: 'Erling Haaland', goals: 27 }],
        },
      },
      {
        gameId: 'top_transfers',
        field: 'transfers',
        data: {
          name: 'Real Madrid',
          transfers: [{ player_name: 'Jude Bellingham', fee: '€103m' }],
        },
      },
      {
        gameId: 'this_and_that',
        field: 'statement_a',
        data: {
          statement_a: 'Played for Arsenal',
          statement_b: 'Played for Chelsea',
          answer_names: ['Ashley Cole'],
        },
      },
      {
        gameId: 'anyone_but',
        field: 'tables',
        data: { title: 'Big Six', tables: [{ club: 'Arsenal', players: ['Thierry Henry'] }] },
      },
      {
        gameId: 'passport_fc',
        field: 'steps',
        data: {
          club: 'Barcelona',
          steps: [{ step_number: 1, nationality: 'France', valid_players: ['Thierry Henry'] }],
        },
      },
      {
        gameId: 'more_or_less',
        field: 'chain',
        data: { stat: 'Goals', chain: [{ name: 'Lionel Messi', value: 672 }] },
      },
    ];

    for (const { gameId, field, data } of modePayloads) {
      const { pnp, fetchedUrls } = createTestEnv({
        pathname: `/games/${gameId}.html`,
        fetch: async (url) => {
          if (url.includes(`league-packs/champions-league/${gameId}/index.json`)) {
            return { ok: true, json: async () => ({ count: 2, chunk_size: 10, version: 'v1' }) };
          }
          if (url.includes(`league-packs/champions-league/${gameId}/c0.json`)) {
            return {
              ok: true,
              json: async () => ({
                puzzles: [
                  { id: `cl-${gameId}-1`, puzzle_num: 1, data },
                  { id: `cl-${gameId}-2`, puzzle_num: 2, data },
                ],
              }),
            };
          }
          return { ok: false, status: 404 };
        },
      });

      // Verify unwrap helper directly on wrapped and flat payloads
      assert.strictEqual(pnp.unwrapPuzzlePayload({ id: 'x', data })[field], data[field]);
      assert.strictEqual(pnp.unwrapPuzzlePayload(data)[field], data[field]);

      // Verify default Current Puzzle rematch transitions directly to champions-league without /games/puzzles/ fetches
      let lastData = null;
      let lastMeta = null;
      const adapter = {
        gameId,
        initialLives: 5,
        getPuzzleNum: () => 5,
        resetBoardForMatch(newData, meta) {
          lastData = newData;
          lastMeta = meta;
        },
      };

      // Default Current Puzzle rematch check
      pnp.startMatch(adapter, { p1Name: 'P1', p2Name: 'P2' });
      await pnp.rematch();
      assert.ok(
        !fetchedUrls.some((u) => u.includes('puzzles/')),
        `${gameId} default rematch must never fetch /games/puzzles/ URLs`
      );
      assert.ok(
        lastData && lastData[field] !== undefined,
        `${gameId} default rematch must unwrap .${field}`
      );
      assert.strictEqual(
        lastData.data,
        undefined,
        `${gameId} default rematch payload must be unwrapped`
      );
      assert.strictEqual(lastMeta.puzzleId, `cl-${gameId}-1`);
      assert.strictEqual(pnp.getState().packSlug, 'champions-league');
      assert.strictEqual(pnp.getState().packIndex, 0);

      // Consecutive rematch advances within champions-league without duplicates
      await pnp.rematch();
      assert.ok(
        !fetchedUrls.some((u) => u.includes('puzzles/')),
        `${gameId} second rematch must never fetch /games/puzzles/ URLs`
      );
      assert.strictEqual(lastMeta.puzzleId, `cl-${gameId}-2`);
      assert.strictEqual(pnp.getState().packIndex, 1);
      pnp.exitToSolo();

      // Explicit League Pack rematch unwrap check
      pnp.startMatch(adapter, {
        p1Name: 'P1',
        p2Name: 'P2',
        packSlug: 'champions-league',
        loadedPuzzle: {
          puzzleData: data,
          meta: {
            puzzleNum: 1,
            puzzleId: `cl-${gameId}-1`,
            packSlug: 'champions-league',
            packIndex: 0,
            packCount: 2,
            label: 'Champions League Pack · Puzzle #1',
          },
        },
      });
      await pnp.rematch();
      assert.ok(
        lastData && lastData[field] !== undefined,
        `${gameId} league rematch must unwrap .${field}`
      );
      assert.strictEqual(
        lastData.data,
        undefined,
        `${gameId} league rematch payload must be unwrapped`
      );
      assert.strictEqual(lastMeta.puzzleId, `cl-${gameId}-2`);
      pnp.exitToSolo();
    }
  }

  // 5. resolveGamesBase() on /games/, /es/games/, /leagues/{slug}/{mode}/, /es/ligas/{slug}/{mode}/, and data-asset-prefix
  {
    const routes = [
      { pathname: '/games/top_scorers.html', expected: '../games/' },
      { pathname: '/es/games/top_scorers.html', expected: '../../games/' },
      { pathname: '/leagues/premier-league/top-scorers/', expected: '../../../games/' },
      { pathname: '/es/ligas/premier-league/maximos-goleadores/', expected: '../../../../games/' },
      {
        pathname: '/leagues/la-liga/top-transfers/',
        assetPrefix: '../../../',
        expected: '../../../games/',
      },
      {
        pathname: '/es/ligas/la-liga/top-fichajes/',
        assetPrefix: '../../../../',
        expected: '../../../../games/',
      },
      { pathname: '/custom/route/', assetPrefix: '../../', expected: '../../games/' },
    ];
    for (const r of routes) {
      const { pnp } = createTestEnv({ pathname: r.pathname, assetPrefix: r.assetPrefix });
      assert.strictEqual(
        pnp.resolveGamesBase(),
        r.expected,
        `resolveGamesBase() mismatch for pathname=${r.pathname} assetPrefix=${r.assetPrefix || ''}`
      );
    }
  }

  // 6. FootyLeagueMode.active integration & #fa-league-mode-bar hide/restore on promoted league pages
  {
    const leagueData1 = {
      name: 'Premier League 2022/23',
      scorers: [{ player_name: 'Erling Haaland', goals: 36 }],
    };
    const leagueData2 = {
      name: 'Premier League 2021/22',
      scorers: [{ player_name: 'Mohamed Salah', goals: 23 }],
    };
    const { pnp, document, fetchedUrls, getLsWrites } = createTestEnv({
      pathname: '/leagues/premier-league/top-scorers/',
      assetPrefix: '../../../',
      withLeagueModeBar: true,
      leagueBarDisplay: 'flex',
      leagueModeActive: {
        slug: 'premier-league',
        gameId: 'top_scorers',
        leagueName: 'Premier League',
        index: 0,
        total: 14,
        puzzleNum: 1,
        puzzleId: 'pl-ts-1',
      },
      fetch: async (url) => {
        if (url === '../../../games/league-packs/premier-league/top_scorers/index.json') {
          return { ok: true, json: async () => ({ count: 14, chunk_size: 10 }) };
        }
        if (url === '../../../games/league-packs/premier-league/top_scorers/c0.json') {
          return {
            ok: true,
            json: async () => ({
              puzzles: [
                { id: 'pl-ts-1', puzzle_num: 1, data: leagueData1 },
                { id: 'pl-ts-2', puzzle_num: 2, data: leagueData2 },
              ],
            }),
          };
        }
        return { ok: false, status: 404 };
      },
    });

    let lastData = null;
    let lastMeta = null;
    const adapter = {
      gameId: 'top_scorers',
      initialLives: 6,
      getPuzzleNum: () => 1,
      resetBoardForMatch(newData, meta) {
        lastData = newData;
        lastMeta = meta;
      },
      exitToSolo() {},
    };

    // openSetup pre-selects active league pack
    pnp.openSetup(adapter);
    const setupModal = document.getElementById('fa-pnp-setup-modal');
    assert.ok(setupModal, 'Setup modal should open');
    assert.ok(
      setupModal.innerHTML.includes('<option value="premier-league" selected>'),
      'Setup modal must pre-select active FootyLeagueMode slug'
    );

    // startMatch without loadedPuzzle inherits active league metadata & hides #fa-league-mode-bar
    const lmBar = document.getElementById('fa-league-mode-bar');
    assert.strictEqual(lmBar.style.display, 'flex');

    const st = pnp.startMatch(adapter, { p1Name: 'Alex', p2Name: 'Sam', livesPerPlayer: 5 });
    assert.strictEqual(st.packSlug, 'premier-league');
    assert.strictEqual(st.packIndex, 0);
    assert.strictEqual(st.packCount, 14);
    assert.strictEqual(st.puzzleLabel, 'Premier League Pack · Puzzle #1');
    assert.strictEqual(
      lmBar.style.display,
      'none',
      '#fa-league-mode-bar must be hidden during active match'
    );
    const hud = document.getElementById('fa-pnp-hud');
    assert.ok(
      hud.innerHTML.includes('Premier League Pack · Puzzle #1'),
      'HUD badge must display active league pack label instead of Daily Puzzle #N'
    );
    assert.ok(
      !hud.innerHTML.includes('Daily Puzzle'),
      'HUD badge must not show Daily Puzzle in league mode'
    );

    // rematch advances within premier-league pack via ../../../games/league-packs/... and unwraps .data
    await pnp.rematch();
    assert.ok(
      fetchedUrls.includes('../../../games/league-packs/premier-league/top_scorers/index.json'),
      'Rematch on promoted league page must resolve ../../../games/league-packs/...'
    );
    assert.ok(
      fetchedUrls.includes('../../../games/league-packs/premier-league/top_scorers/c0.json'),
      'Rematch on promoted league page must fetch chunk c0.json'
    );
    assert.ok(
      !fetchedUrls.some((u) => u.includes('puzzles/')),
      'Rematch in active league session must not fall back to daily archive fetches'
    );
    assert.strictEqual(lastData.name, 'Premier League 2021/22');
    assert.ok(
      Array.isArray(lastData.scorers) && lastData.scorers[0].player_name === 'Mohamed Salah'
    );
    assert.strictEqual(lastMeta.puzzleId, 'pl-ts-2');
    assert.strictEqual(pnp.getState().packIndex, 1);
    assert.strictEqual(pnp.getState().puzzleLabel, 'Premier League Pack · Puzzle #2');

    // exitToSolo restores #fa-league-mode-bar previous display value
    pnp.exitToSolo();
    assert.strictEqual(
      lmBar.style.display,
      'flex',
      '#fa-league-mode-bar must restore prior display on solo exit'
    );
    assert.strictEqual(
      getLsWrites(),
      0,
      'Zero localStorage writes during promoted league Pass & Play'
    );
  }

  // 7. Template, promoted league pages (12), and _d1.._d7 archive pages eligibility & lazy-loading contract
  {
    const eligible = [
      'this_and_that',
      'anyone_but',
      'passport_fc',
      'top_transfers',
      'top_scorers',
      'more_or_less',
      'linem_up',
      'teammates',
      'player_chain',
      'transfer_destination',
      'club_connect',
      'played_with',
    ];
    const ineligible = [];

    let archivePagesChecked = 0;
    for (const mode of eligible) {
      const tpl = fs.readFileSync(path.join(ROOT, 'templates', `${mode}_template.html`), 'utf8');
      const enHtml = fs.readFileSync(path.join(ROOT, 'games', `${mode}.html`), 'utf8');
      const esHtml = fs.readFileSync(path.join(ROOT, 'es', 'games', `${mode}.html`), 'utf8');
      assert.ok(
        tpl.includes('id="pnp-trigger-btn"'),
        `${mode}_template.html missing #pnp-trigger-btn`
      );
      assert.ok(
        enHtml.includes('id="pnp-trigger-btn"'),
        `games/${mode}.html missing #pnp-trigger-btn`
      );
      assert.ok(
        esHtml.includes('id="pnp-trigger-btn"'),
        `es/games/${mode}.html missing #pnp-trigger-btn`
      );
      assert.ok(esHtml.includes('Pasar y Jugar'), `es/games/${mode}.html missing Spanish label`);
      assert.ok(
        !enHtml.includes('footy-pass-and-play'),
        `games/${mode}.html must lazy-load footy-pass-and-play.min.js (not eager script tag)`
      );

      for (let d = 1; d <= 7; d++) {
        for (const dir of [path.join(ROOT, 'games'), path.join(ROOT, 'es', 'games')]) {
          const archivePath = path.join(dir, `${mode}_d${d}.html`);
          assert.strictEqual(
            fs.existsSync(archivePath),
            false,
            `Stale static archive file ${path.relative(ROOT, archivePath)} must be replaced by firebase.json rewrites`
          );
        }
      }
      archivePagesChecked++;
    }
    const fbRewrites = new Set(
      (
        JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8')).hosting?.rewrites ||
        []
      ).map((r) => `${r.source}->${r.destination}`)
    );
    assert.ok(
      archivePagesChecked >= 12,
      `Expected >= 12 modes checked, got ${archivePagesChecked}`
    );
    assert.ok(
      fbRewrites.has('/games/top_transfers_d*.html->/games/top_transfers.html') &&
        fbRewrites.has('/es/games/top_transfers_d*.html->/es/games/top_transfers.html'),
      'firebase.json must rewrite _d*.html routes to daily game shells'
    );

    const promotedPages = [
      'leagues/premier-league/top-scorers/index.html',
      'leagues/premier-league/top-transfers/index.html',
      'leagues/la-liga/top-scorers/index.html',
      'leagues/la-liga/top-transfers/index.html',
      'leagues/champions-league/top-scorers/index.html',
      'leagues/champions-league/top-transfers/index.html',
      'es/ligas/premier-league/maximos-goleadores/index.html',
      'es/ligas/premier-league/top-fichajes/index.html',
      'es/ligas/la-liga/maximos-goleadores/index.html',
      'es/ligas/la-liga/top-fichajes/index.html',
      'es/ligas/champions-league/maximos-goleadores/index.html',
      'es/ligas/champions-league/top-fichajes/index.html',
    ];
    for (const relPath of promotedPages) {
      const html = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
      assert.ok(html.includes('id="pnp-trigger-btn"'), `${relPath} missing #pnp-trigger-btn`);
      assert.ok(
        !html.includes('footy-pass-and-play'),
        `${relPath} must not include eager footy-pass-and-play script tag`
      );
    }

    for (const mode of ineligible) {
      const tplPath = path.join(ROOT, 'templates', `${mode}_template.html`);
      if (fs.existsSync(tplPath)) {
        const tpl = fs.readFileSync(tplPath, 'utf8');
        assert.ok(
          !tpl.includes('pnp-trigger-btn'),
          `Ineligible mode ${mode}_template.html must NOT include Pass & Play trigger`
        );
      }
    }
  }

  // 5. Match-end result modal Share Result, WhatsApp, and Save Image controls (EN & ES) + zero localStorage writes
  {
    for (const lang of ['en', 'es']) {
      const env = createTestEnv();
      const { pnp, getLsWrites, document, window: win } = env;
      const isSpanish = lang === 'es';
      document.documentElement.lang = lang;
      win.FootyUI.isSpanishLocale = () => isSpanish;
      win.FootyI18n.isSpanish = () => isSpanish;
      win.location.pathname = isSpanish
        ? '/es/games/this_and_that.html'
        : '/games/this_and_that.html';

      const shareCalls = [];
      const waCalls = [];
      const imageCalls = [];
      win.FootyUI.share = (opts) => shareCalls.push(opts);
      win.FootyUI.shareWhatsApp = (opts) => waCalls.push(opts);
      win.FootyUI.shareImage = async (opts) => {
        imageCalls.push(opts);
        return { method: 'image_download' };
      };

      // Enhance getElementById so clicks on buttons rendered via innerHTML work in mock DOM
      const origGetById = document.getElementById;
      const modalBtns = {};
      const origAppend = document.body.appendChild.bind(document.body);
      document.body.appendChild = (child) => {
        const res = origAppend(child);
        if (child && child.id === 'fa-pnp-result-modal') {
          [
            'fa-pnp-share-btn',
            'fa-pnp-whatsapp-btn',
            'fa-pnp-save-image-btn',
            'fa-pnp-rematch-btn',
            'fa-pnp-back-solo-btn',
          ].forEach((bid) => {
            if (child.innerHTML.includes(`id="${bid}"`)) {
              const b = createFakeElement('button');
              b.id = bid;
              modalBtns[bid] = b;
            }
          });
        }
        return res;
      };
      document.getElementById = (id) => modalBtns[id] || origGetById(id);

      pnp.startMatch(
        {
          gameId: 'this_and_that',
          defaultLives: 3,
          anchorSelector: '#fa-guess-panel',
          getPuzzleNum: () => 42,
          resetBoardForMatch() {},
          revealAllRemaining() {},
        },
        {
          p1Name: '<b>Alex</b>',
          p2Name: 'VeryLongPlayerNameExceedingLimit',
          livesPerPlayer: 3,
        }
      );

      pnp.onGuessResult({ isCorrect: true, slotKey: 's1' });
      pnp.onMatchEnd({ reason: 'board_cleared' });

      const modal = origGetById('fa-pnp-result-modal');
      assert.ok(modal, `${lang}: result modal must be rendered`);
      assert.ok(
        !modal.innerHTML.includes('<b>Alex</b>'),
        `${lang}: HTML tags in player names must be sanitized/escaped`
      );
      assert.ok(
        modal.innerHTML.includes(isSpanish ? 'Compartir Resultado' : 'Share Result'),
        `${lang}: Share Result button must be localized`
      );
      assert.ok(modal.innerHTML.includes('WhatsApp'), `${lang}: WhatsApp button must be rendered`);
      assert.ok(
        modal.innerHTML.includes(isSpanish ? 'Guardar Imagen' : 'Save Image'),
        `${lang}: Save Image button must be localized`
      );
      assert.ok(modalBtns['fa-pnp-share-btn'], `${lang}: #fa-pnp-share-btn must exist`);
      assert.ok(modalBtns['fa-pnp-whatsapp-btn'], `${lang}: #fa-pnp-whatsapp-btn must exist`);
      assert.ok(modalBtns['fa-pnp-save-image-btn'], `${lang}: #fa-pnp-save-image-btn must exist`);

      modalBtns['fa-pnp-share-btn'].click();
      modalBtns['fa-pnp-whatsapp-btn'].click();
      modalBtns['fa-pnp-save-image-btn'].click();

      assert.strictEqual(shareCalls.length, 1, `${lang}: Share Result must call FootyUI.share`);
      assert.strictEqual(waCalls.length, 1, `${lang}: WhatsApp must call FootyUI.shareWhatsApp`);
      assert.strictEqual(imageCalls.length, 1, `${lang}: Save Image must call FootyUI.shareImage`);

      const opts = shareCalls[0];
      assert.strictEqual(opts.gameId, 'this_and_that');
      assert.strictEqual(opts.puzzleNum, 42);
      assert.strictEqual(opts.includeChallenge, false);
      assert.ok(
        opts.url.includes('mode=pass-and-play'),
        `${lang}: share URL must include mode=pass-and-play`
      );
      assert.strictEqual(opts.passAndPlay.p1.name, 'Alex');
      assert.strictEqual(opts.passAndPlay.p2.name.length, 16);
      assert.strictEqual(opts.passAndPlay.p1.score, 1);
      assert.strictEqual(opts.passAndPlay.winnerIndex, 0);
      assert.strictEqual(getLsWrites(), 0, `${lang}: sharing must never mutate localStorage`);
    }
  }

  // 6. Setup open and exit-to-solo analytics events (mid_match and post_match, zero PII player names)
  {
    const env = createTestEnv({
      leagueModeActive: { slug: 'champions-league', index: 0, total: 10 },
    });
    const { pnp, trackedEvents } = env;
    const adapter = {
      gameId: 'this_and_that',
      initialLives: 5,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => 42,
      resetBoardForMatch() {},
      revealAllRemaining() {},
      exitToSolo() {},
    };

    // 6a. openSetup emits pass_and_play_setup_open with game_id and league_pack
    pnp.openSetup(adapter);
    const setupOpenEv = trackedEvents.find((e) => e.name === 'pass_and_play_setup_open');
    assert.ok(setupOpenEv, 'openSetup must emit pass_and_play_setup_open');
    assert.deepStrictEqual(
      { ...setupOpenEv.params },
      {
        game_id: 'this_and_that',
        league_pack: 'champions-league',
      }
    );

    // Calling exitToSolo before any match starts must NOT emit pass_and_play_exit
    pnp.exitToSolo();
    assert.strictEqual(
      trackedEvents.filter((e) => e.name === 'pass_and_play_exit').length,
      0,
      'exitToSolo without an active matchState must not emit pass_and_play_exit'
    );

    // 6b. Active mid-match exit emits pass_and_play_exit with reason: 'mid_match' before clearing matchState
    pnp.startMatch(adapter, {
      p1Name: 'Secret Alice',
      p2Name: 'Secret Bob',
      livesPerPlayer: 5,
      packSlug: 'premier-league',
    });
    pnp.onGuessResult({ isCorrect: true, slotId: 's1' });
    pnp.exitToSolo();

    const midExitEv = trackedEvents.find((e) => e.name === 'pass_and_play_exit');
    assert.ok(midExitEv, 'exitToSolo during an active match must emit pass_and_play_exit');
    assert.deepStrictEqual(
      { ...midExitEv.params },
      {
        game_id: 'this_and_that',
        league_pack: 'premier-league',
        round_number: 1,
        p1_score: 1,
        p2_score: 0,
        reason: 'mid_match',
      }
    );
    assert.strictEqual(pnp.isActive(), false, 'matchState must be cleared after exitToSolo');
    assert.ok(
      !JSON.stringify(midExitEv.params).includes('Secret Alice') &&
        !JSON.stringify(midExitEv.params).includes('Secret Bob'),
      'pass_and_play_exit must never include player display names (PII)'
    );

    // 6c. Post-match exit emits pass_and_play_exit with reason: 'post_match'
    trackedEvents.length = 0;
    pnp.startMatch(adapter, {
      p1Name: 'Secret Alice',
      p2Name: 'Secret Bob',
      livesPerPlayer: 3,
    });
    pnp.onGuessResult({ isCorrect: true, slotId: 's1' });
    pnp.onMatchEnd({ reason: 'board_complete' });
    pnp.exitToSolo();

    const postExitEv = trackedEvents.find((e) => e.name === 'pass_and_play_exit');
    assert.ok(postExitEv, 'exitToSolo after match end must emit pass_and_play_exit');
    assert.deepStrictEqual(
      { ...postExitEv.params },
      {
        game_id: 'this_and_that',
        league_pack: 'champions-league',
        round_number: 1,
        p1_score: 1,
        p2_score: 0,
        reason: 'post_match',
      }
    );
  }

  // 8. Wave 1 & Wave 2 adapters (linem_up, teammates, player_chain, transfer_destination)
  {
    // 8a. Source contract checks for all 4 new engines
    const engineContracts = [
      {
        id: 'linem_up',
        file: 'src/engines/linem_up.js',
        requiredSnippets: [
          "const GAME_ID = 'linem_up'",
          'gameId: GAME_ID',
          'consumePassAndPlayHint',
          'createEngineAdapter',
          'tagSlot',
          'onRevealAll',
          'applySlotOwnerClass',
          'bindPassAndPlay',
        ],
      },
      {
        id: 'teammates',
        file: 'src/engines/teammates.js',
        requiredSnippets: [
          "const GAME_ID = 'teammates'",
          'gameId: GAME_ID',
          'initialLives: 5',
          "anchorSelector: '#active-round-card'",
          'consumePassAndPlayHint',
          'createEngineAdapter',
          'revealAllRemaining',
          'onReveal',
          'applySlotOwnerClass',
          'bindPassAndPlay',
        ],
      },
      {
        id: 'player_chain',
        file: 'src/engines/player_chain.js',
        requiredSnippets: [
          "const GAME_ID = 'player_chain'",
          'gameId: GAME_ID',
          'consumePassAndPlayHint',
          'createEngineAdapter',
          'revealAllRemaining',
          'syncPromptLabel',
          'onReveal',
          'remainingBonus',
          'applySlotOwnerClass',
          'bindPassAndPlay',
        ],
      },
      {
        id: 'transfer_destination',
        file: 'src/engines/transfer_destination.js',
        requiredSnippets: [
          "const GAME_ID = 'transfer_destination'",
          'gameId: GAME_ID',
          'createEngineAdapter',
          'tagSlot',
          'onRevealAll',
          'syncPromptLabel',
          'onReveal',
          'applySlotOwnerClass',
          'bindPassAndPlay',
        ],
      },
    ];

    for (const c of engineContracts) {
      const src = fs.readFileSync(path.join(ROOT, c.file), 'utf8');
      for (const snippet of c.requiredSnippets) {
        assert.ok(src.includes(snippet), `${c.file} must include ${snippet}`);
      }
    }

    // 8b. Player Chain Mystery Player remaining-step bonus rule + #active-step-label sync + zero storage writes
    {
      const env = createTestEnv();
      const { pnp, getLsWrites, document } = env;
      const stepLabel = createFakeElement('span');
      stepLabel.id = 'active-step-label';
      stepLabel.textContent = 'STEP 1 OF 5';
      document.body.appendChild(stepLabel);

      let revealedAll = false;
      const tagged = [];
      const adapter = {
        gameId: 'player_chain',
        defaultLives: 5,
        anchorSelector: '#fa-guess-panel',
        getPuzzleNum: () => 12,
        resetBoardForMatch() {},
        tagSlot(slotId, owner) {
          tagged.push({ slotId, ownerIndex: owner.index });
        },
        revealAllRemaining() {
          revealedAll = true;
        },
        exitToSolo() {},
      };

      pnp.startMatch(adapter, { p1Name: 'P1', p2Name: 'P2', livesPerPlayer: 5 });
      // Sync prompt label after step advance
      stepLabel.textContent = 'STEP 2 OF 5';
      pnp.syncPromptLabel();
      assert.ok(
        stepLabel.textContent.includes('P1') && stepLabel.textContent.includes('STEP 2 OF 5'),
        'syncPromptLabel must preserve updated step text and prefix active player name'
      );

      // P1 solves step 0 (+1 pt) -> turn switches to P2
      pnp.onGuessResult({ isCorrect: true, slotId: 'step_0', points: 1 });
      assert.strictEqual(pnp.getState().players[0].score, 1);
      assert.strictEqual(pnp.getState().activeIndex, 1);

      // P2 nails the Mystery Player on step 1 of a 5-step chain -> +4 remaining-step bonus & boardExhausted
      const remainingBonus = Math.max(1, 5 - 1);
      const bonusRes = pnp.onGuessResult({
        isCorrect: true,
        slotId: 'step_1',
        points: remainingBonus,
        boardExhausted: true,
      });
      assert.strictEqual(pnp.getState().players[1].score, 4);
      assert.strictEqual(bonusRes.ended, true);
      const endRes = pnp.onMatchEnd({ reason: 'board_cleared' });
      assert.strictEqual(endRes.winner.name, 'P2');
      assert.strictEqual(endRes.isDraw, false);
      assert.strictEqual(revealedAll, true);
      assert.strictEqual(tagged.length, 2);
      assert.strictEqual(
        getLsWrites(),
        0,
        'player_chain Pass & Play must never write localStorage'
      );
    }

    // 8c. Transfer Destination VAR approval + skip/reveal + #active-step-label sync + zero storage writes
    {
      const env = createTestEnv();
      const { pnp, getLsWrites, document } = env;
      const stepLabel = createFakeElement('span');
      stepLabel.id = 'active-step-label';
      stepLabel.textContent = 'TRANSFER 1 OF 4';
      document.body.appendChild(stepLabel);

      let resetCount = 0;
      let exitCount = 0;
      const tagged = [];
      const adapter = {
        gameId: 'transfer_destination',
        defaultLives: 5,
        anchorSelector: '#fa-guess-panel',
        getPuzzleNum: () => 8,
        resetBoardForMatch() {
          resetCount++;
        },
        tagSlot(slotId, owner) {
          tagged.push({ slotId, ownerIndex: owner.index });
        },
        revealAllRemaining() {},
        exitToSolo() {
          exitCount++;
        },
      };

      pnp.startMatch(adapter, { p1Name: 'Ana', p2Name: 'Luis', livesPerPlayer: 5 });
      assert.strictEqual(resetCount, 1);

      // P1 gets a VAR-approved guess on step 0 -> +1 pt, switches to P2
      pnp.onGuessResult({ isCorrect: true, slotId: '0' });
      assert.strictEqual(pnp.getState().players[0].score, 1);
      assert.strictEqual(pnp.getState().activeIndex, 1);
      assert.deepStrictEqual(tagged[0], { slotId: '0', ownerIndex: 0 });

      // Step advances and syncPromptLabel refreshes #active-step-label for P2
      stepLabel.textContent = 'TRANSFER 2 OF 4';
      pnp.syncPromptLabel();
      assert.ok(
        stepLabel.textContent.includes('LUIS') && stepLabel.textContent.includes('TRANSFER 2 OF 4'),
        'transfer_destination syncPromptLabel must reflect P2 and updated transfer step'
      );

      // P2 reveals/skips step 1 -> deducts 1 life when deductLife is true, switches back to P1
      pnp.onReveal({ slotId: '1', deductLife: true });
      assert.strictEqual(pnp.getState().players[1].lives, 4);
      assert.strictEqual(pnp.getState().activeIndex, 0);

      // Exit to solo restores state with zero storage mutations
      pnp.exitToSolo();
      assert.strictEqual(exitCount, 1);
      assert.strictEqual(pnp.isActive(), false);
      assert.strictEqual(
        getLsWrites(),
        0,
        'transfer_destination Pass & Play must never write localStorage'
      );
    }

    // 8d. Teammates (defaultLives: 5) and Line'm Up (6 slots, hint gating) state isolation
    {
      for (const mode of ['teammates', 'linem_up']) {
        const env = createTestEnv();
        const { pnp, getLsWrites } = env;
        let exited = false;
        const adapter = {
          gameId: mode,
          defaultLives: 5,
          anchorSelector: mode === 'teammates' ? '#active-round-card' : '#fa-guess-panel',
          getPuzzleNum: () => 5,
          resetBoardForMatch() {},
          revealAllRemaining() {},
          exitToSolo() {
            exited = true;
          },
        };
        const st = pnp.startMatch(adapter, { p1Name: 'P1', p2Name: 'P2', livesPerPlayer: 5 });
        assert.strictEqual(st.livesPerPlayer, 5);
        assert.strictEqual(pnp.consumeHint().allowed, true, `${mode}: first hint should succeed`);
        assert.strictEqual(
          pnp.consumeHint().allowed,
          false,
          `${mode}: second hint on same turn must be blocked`
        );
        pnp.onGuessResult({ isCorrect: true, slotId: 'slot-0' });
        assert.strictEqual(pnp.getState().activeIndex, 1);
        pnp.exitToSolo();
        assert.strictEqual(exited, true);
        assert.strictEqual(getLsWrites(), 0, `${mode} Pass & Play must never write localStorage`);
      }
    }
  }

  // 7. FootyDialog integration, Escape dismissal, zero leaked listeners, and onboarding suppression
  {
    const docListeners = [];
    const env = createTestEnv();
    const { pnp, window: win } = env;
    const doc = win.document;

    // Wire document keydown listener tracking + interactive modal child elements
    doc.addEventListener = (evt, fn) => {
      if (evt === 'keydown') docListeners.push(fn);
    };
    doc.removeEventListener = (evt, fn) => {
      if (evt === 'keydown') {
        const idx = docListeners.indexOf(fn);
        if (idx !== -1) docListeners.splice(idx, 1);
      }
    };

    let activeEl = createFakeElement('button');
    activeEl.id = 'pnp-trigger-btn';
    let triggerFocusCount = 0;
    activeEl.focus = () => {
      triggerFocusCount += 1;
      doc.activeElement = activeEl;
    };
    doc.activeElement = activeEl;

    const modalEls = Object.create(null);
    const origGetById = doc.getElementById;
    doc.getElementById = (id) => {
      const existing = origGetById(id);
      if (existing) return existing;
      if (
        [
          'fa-pnp-p1-input',
          'fa-pnp-p2-input',
          'fa-pnp-pack-select',
          'fa-pnp-start-btn',
          'fa-pnp-cancel-btn',
          'fa-pnp-lives-group',
          'fa-pnp-setup-form',
          'fa-pnp-rematch-btn',
          'fa-pnp-back-solo-btn',
          'fa-pnp-share-btn',
          'fa-pnp-whatsapp-btn',
          'fa-pnp-save-image-btn',
        ].includes(id)
      ) {
        if (!modalEls[id]) {
          const el = createFakeElement(
            id.includes('input') ? 'input' : id.includes('select') ? 'select' : 'button'
          );
          el.id = id;
          if (id === 'fa-pnp-p1-input') el.value = 'Alice';
          if (id === 'fa-pnp-p2-input') el.value = 'Bob';
          modalEls[id] = el;
        }
        return modalEls[id];
      }
      return null;
    };

    const dialogStack = [];
    const dialogEvents = [];
    win.FootyUI.FootyDialog = {
      open(el, opts = {}) {
        dialogEvents.push({ type: 'open', id: el.id, initialFocusId: opts.initialFocus?.id || '' });
        dialogStack.push({
          el,
          triggerEl: doc.activeElement,
          onRequestClose: opts.onRequestClose,
        });
        if (opts.initialFocus?.focus) opts.initialFocus.focus();
      },
      close(el) {
        const idx = dialogStack.findIndex((item) => item.el === el);
        assert.notStrictEqual(idx, -1, `FootyDialog.close called for untracked modal ${el?.id}`);
        assert.ok(
          el.parentNode,
          `FootyDialog.close(${el.id}) must be called BEFORE removing element from DOM`
        );
        const [entry] = dialogStack.splice(idx, 1);
        dialogEvents.push({ type: 'close', id: el.id });
        if (entry.triggerEl?.focus) entry.triggerEl.focus();
        return true;
      },
      isOpen(el) {
        if (!el) return dialogStack.length > 0;
        return dialogStack.some((item) => item.el === el);
      },
    };

    const adapter = {
      gameId: 'this_and_that',
      initialLives: 5,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => 12,
      resetBoardForMatch() {},
      revealAllRemaining() {},
      exitToSolo() {},
    };

    // 7a. Setup modal opens via FootyDialog, registers zero raw document keydown listeners, and Escape closes + restores focus
    pnp.openSetup(adapter);
    const setupModal = origGetById('fa-pnp-setup-modal');
    assert.ok(setupModal, 'setup modal must mount');
    assert.strictEqual(
      win.FootyUI.FootyDialog.isOpen(setupModal),
      true,
      'FootyDialog.isOpen(setupModal) must be true'
    );
    assert.strictEqual(
      docListeners.length,
      0,
      'openSetup must not attach raw document keydown listeners when FootyDialog is present'
    );
    assert.strictEqual(
      dialogEvents[0].initialFocusId,
      'fa-pnp-p1-input',
      'openSetup must pass p1Input as initialFocus'
    );

    // Simulate Escape via FootyDialog onRequestClose
    dialogStack[dialogStack.length - 1].onRequestClose();
    assert.strictEqual(origGetById('fa-pnp-setup-modal'), null, 'Escape must remove setup modal');
    assert.strictEqual(
      win.FootyUI.FootyDialog.isOpen(setupModal),
      false,
      'FootyDialog.isOpen(setupModal) must be false after Escape'
    );
    assert.strictEqual(triggerFocusCount, 1, 'Escape close must restore focus to trigger element');

    // 7b. Cancel and backdrop click close setup via FootyDialog
    pnp.openSetup(adapter);
    modalEls['fa-pnp-cancel-btn'].click();
    assert.strictEqual(origGetById('fa-pnp-setup-modal'), null, 'Cancel must remove setup modal');
    assert.strictEqual(win.FootyUI.FootyDialog.isOpen(), false, 'FootyDialog stack must be empty');
    assert.strictEqual(triggerFocusCount, 2, 'Cancel must restore focus to trigger element');

    pnp.openSetup(adapter);
    const setupModal2 = origGetById('fa-pnp-setup-modal');
    (setupModal2.listeners.click || []).forEach((fn) => fn({ target: setupModal2 }));
    assert.strictEqual(
      origGetById('fa-pnp-setup-modal'),
      null,
      'Backdrop click must remove setup modal'
    );
    assert.strictEqual(win.FootyUI.FootyDialog.isOpen(), false, 'FootyDialog stack must be empty');

    // 7c. Result modal opens via FootyDialog and dismisses cleanly on Escape
    pnp.startMatch(adapter, { p1Name: 'Alice', p2Name: 'Bob', livesPerPlayer: 3 });
    pnp.onGuessResult({ isCorrect: true, slotKey: 's1' });
    pnp.onMatchEnd({ reason: 'board_cleared' });
    const resultModal = origGetById('fa-pnp-result-modal');
    assert.ok(resultModal, 'result modal must mount');
    assert.strictEqual(
      win.FootyUI.FootyDialog.isOpen(resultModal),
      true,
      'FootyDialog.isOpen(resultModal) must be true'
    );
    const lastOpen = dialogEvents.filter((e) => e.type === 'open').pop();
    assert.strictEqual(
      lastOpen.initialFocusId,
      'fa-pnp-rematch-btn',
      'renderResultModal must pass rematchBtn as initialFocus'
    );
    dialogStack[dialogStack.length - 1].onRequestClose();
    assert.strictEqual(
      origGetById('fa-pnp-result-modal'),
      null,
      'Escape on result modal must remove modal'
    );
    assert.strictEqual(
      win.FootyUI.FootyDialog.isOpen(resultModal),
      false,
      'FootyDialog.isOpen(resultModal) must be false after Escape'
    );

    // 7d. Fallback mode (without FootyDialog): Escape works and zero keydown listeners leak on Cancel/backdrop/Escape
    delete win.FootyUI.FootyDialog;
    for (const key of Object.keys(modalEls)) delete modalEls[key];

    pnp.openSetup(adapter);
    assert.strictEqual(docListeners.length, 1, 'fallback setup must attach 1 keydown listener');
    modalEls['fa-pnp-cancel-btn'].click();
    assert.strictEqual(docListeners.length, 0, 'Cancel must tear down fallback keydown listener');

    pnp.openSetup(adapter);
    const fbBackdrop = origGetById('fa-pnp-setup-modal');
    (fbBackdrop.listeners.click || []).forEach((fn) => fn({ target: fbBackdrop }));
    assert.strictEqual(
      docListeners.length,
      0,
      'Backdrop click must tear down fallback keydown listener'
    );

    pnp.openSetup(adapter);
    assert.strictEqual(docListeners.length, 1);
    docListeners.slice().forEach((fn) => fn({ key: 'Escape' }));
    assert.strictEqual(origGetById('fa-pnp-setup-modal'), null, 'Fallback Escape must close setup');
    assert.strictEqual(docListeners.length, 0, 'Fallback Escape must tear down keydown listener');

    pnp.startMatch(adapter, { p1Name: 'Alice', p2Name: 'Bob', livesPerPlayer: 3 });
    pnp.onMatchEnd({ reason: 'board_cleared' });
    assert.strictEqual(docListeners.length, 1, 'fallback result must attach 1 keydown listener');
    docListeners.slice().forEach((fn) => fn({ key: 'Escape' }));
    assert.strictEqual(
      origGetById('fa-pnp-result-modal'),
      null,
      'Fallback Escape must close result modal'
    );
    assert.strictEqual(
      docListeners.length,
      0,
      'Fallback Escape on result must tear down keydown listener'
    );

    // 7e. Onboarding suppression on ?mode=pass-and-play and when FootyDialog.isOpen() is true
    const FOOTY_UI_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
    function bootFootyUiForOnboardingTest({ search, preOpenDialog = false }) {
      const byId = new Map();
      function mkEl(tag, id = '') {
        const el = createFakeElement(tag);
        el.id = id;
        el.isConnected = true;
        el.contains = (t) => t === el || el.children.some((c) => c.contains?.(t));
        el.querySelectorAll = () => [];
        let html = '';
        Object.defineProperty(el, 'innerHTML', {
          get: () => html,
          set: (val) => {
            html = String(val);
            const idRe = /<([a-zA-Z0-9-]+)[^>]*\bid="([^"]+)"/g;
            let m;
            while ((m = idRe.exec(html)) !== null) {
              if (!byId.has(m[2])) {
                const ch = mkEl(m[1], m[2]);
                el.appendChild(ch);
              }
            }
          },
        });
        const origAppend = el.appendChild.bind(el);
        el.appendChild = (ch) => {
          if (ch?.id) byId.set(ch.id, ch);
          return origAppend(ch);
        };
        const origInsertBefore = el.insertBefore?.bind(el);
        el.insertBefore = (ch, ref) => {
          if (ch?.id) byId.set(ch.id, ch);
          if (origInsertBefore) return origInsertBefore(ch, ref);
          ch.parentNode = el;
          const idx = el.children.indexOf(ref);
          if (idx >= 0) el.children.splice(idx, 0, ch);
          else el.children.push(ch);
          return ch;
        };
        if (id) byId.set(id, el);
        return el;
      }
      const htpModal = mkEl('div', 'how-to-play-modal');
      htpModal.classList.add('hidden');
      const htpBtn = mkEl('button', 'how-to-play-btn');
      htpBtn.closest = (sel) => (sel === '#how-to-play-btn' ? htpBtn : null);
      const guessPanel = mkEl('div', 'fa-guess-panel');
      const body = mkEl('body');
      body.appendChild(htpBtn);
      body.appendChild(guessPanel);
      body.appendChild(htpModal);
      const rafQueue = [];
      const docClickListeners = [];
      const docMock = {
        readyState: 'complete',
        head: mkEl('head'),
        body,
        documentElement: { lang: 'en', classList: mkEl('html').classList },
        createElement: (tag) => mkEl(tag),
        getElementById: (id) => byId.get(id) || findById(body, id),
        querySelector: (sel) =>
          sel.startsWith('#') ? byId.get(sel.slice(1)) || findById(body, sel.slice(1)) : null,
        querySelectorAll: () => [],
        addEventListener(evt, fn) {
          if (evt === 'click') docClickListeners.push(fn);
        },
        removeEventListener() {},
      };
      const ls = {
        _d: Object.create(null),
        getItem(k) {
          return Object.prototype.hasOwnProperty.call(this._d, k) ? this._d[k] : null;
        },
        setItem(k, v) {
          this._d[k] = String(v);
        },
        removeItem(k) {
          delete this._d[k];
        },
      };
      const winMock = {
        document: docMock,
        location: {
          pathname: '/games/this_and_that.html',
          search,
          hash: '',
          href: `https://example.com/games/this_and_that.html${search}`,
        },
        localStorage: ls,
        sessionStorage: { length: 0, key: () => null, getItem: () => null, setItem() {} },
        requestAnimationFrame: (cb) => rafQueue.push(cb),
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() {},
        matchMedia: () => ({ matches: false }),
        navigator: { userAgent: '' },
      };
      winMock.window = winMock;
      winMock.globalThis = winMock;
      const ctx = vm.createContext({
        window: winMock,
        globalThis: winMock,
        document: docMock,
        localStorage: ls,
        sessionStorage: winMock.sessionStorage,
        navigator: winMock.navigator,
        requestAnimationFrame: winMock.requestAnimationFrame,
        URLSearchParams,
        CustomEvent: function CustomEvent(t, d) {
          this.type = t;
          this.detail = d?.detail;
        },
        console,
        setTimeout,
        clearTimeout,
      });
      vm.runInContext(FOOTY_UI_SRC, ctx);
      if (preOpenDialog) {
        const fakeDialog = createFakeElement('div');
        fakeDialog.id = 'fa-pnp-setup-modal';
        body.appendChild(fakeDialog);
        winMock.FootyUI.FootyDialog.open(fakeDialog);
        winMock.FootyUI.initHowToPlay();
      }
      while (rafQueue.length) rafQueue.shift()();
      return {
        winMock,
        htpModal,
        htpBtn,
        getHeaderCueDot: () =>
          htpBtn.children.find((c) => c.className === 'fa-htp-cue-dot') || null,
        clickHtpBtn: () => {
          docClickListeners.forEach((fn) => fn({ target: htpBtn }));
          htpBtn.click();
        },
      };
    }

    // Fresh solo visit keeps #how-to-play-modal closed and shows subtle header cue on #how-to-play-btn
    const soloBoot = bootFootyUiForOnboardingTest({ search: '' });
    assert.strictEqual(
      soloBoot.htpModal.classList.contains('hidden'),
      true,
      'Solo first visit must NOT auto-open blocking #how-to-play-modal'
    );
    assert(
      soloBoot.getHeaderCueDot(),
      'Solo first visit without ?mode=pass-and-play must show subtle cue on #how-to-play-btn'
    );

    // Pass & Play visit suppresses the header cue, while manual #how-to-play-btn click still works
    const pnpBoot = bootFootyUiForOnboardingTest({ search: '?mode=pass-and-play' });
    assert.strictEqual(
      pnpBoot.htpModal.classList.contains('hidden'),
      true,
      '?mode=pass-and-play must keep #how-to-play-modal closed'
    );
    assert.strictEqual(
      pnpBoot.getHeaderCueDot(),
      null,
      '?mode=pass-and-play must suppress first-visit cue on #how-to-play-btn'
    );
    pnpBoot.clickHtpBtn();
    assert.strictEqual(
      pnpBoot.htpModal.classList.contains('hidden'),
      false,
      'Manual #how-to-play-btn click must still open #how-to-play-modal during Pass & Play'
    );

    // Open FootyDialog keeps #how-to-play-modal closed even without ?mode=pass-and-play
    const dialogOpenBoot = bootFootyUiForOnboardingTest({ search: '', preOpenDialog: true });
    assert.strictEqual(
      dialogOpenBoot.htpModal.classList.contains('hidden'),
      true,
      'initHowToPlay must keep #how-to-play-modal closed when another FootyDialog is already open'
    );
  }

  // 8. Setup shot clock options (Off/15s/30s/45s), default Off, and sessionStorage pre-fill
  {
    const { pnp, document, sessionStorage, getLsWrites } = createTestEnv();
    const adapter = {
      gameId: 'this_and_that',
      initialLives: 5,
      getPuzzleNum: () => 12,
      resetBoardForMatch() {},
      exitToSolo() {},
    };

    pnp.openSetup(adapter);
    const setupModal = document.getElementById('fa-pnp-setup-modal');
    assert.ok(setupModal, 'Setup modal must render');
    assert.ok(
      setupModal.innerHTML.includes('data-shot-clock="0"') &&
        setupModal.innerHTML.includes('data-shot-clock="15"') &&
        setupModal.innerHTML.includes('data-shot-clock="30"') &&
        setupModal.innerHTML.includes('data-shot-clock="45"'),
      'Setup must render Off, 15s, 30s, and 45s shot clock buttons'
    );
    assert.ok(
      setupModal.innerHTML.includes('class="fa-pnp-life-opt is-selected" data-shot-clock="0"'),
      'Shot clock must default to Off (0)'
    );

    // Save names and prefs in sessionStorage and verify openSetup pre-fills them
    pnp.saveSessionPrefs({
      p1Name: 'Kylian',
      p2Name: 'Jude',
      livesPerPlayer: 3,
      shotClockSeconds: 30,
      packSlug: 'la-liga',
    });
    assert.ok(
      sessionStorage.getItem('fa_pnp_session_prefs_v1'),
      'Prefs must be stored in sessionStorage'
    );
    pnp.openSetup(adapter);
    const prefilledModal = document.getElementById('fa-pnp-setup-modal');
    assert.ok(prefilledModal.innerHTML.includes('value="Kylian"'), 'P1 name must pre-fill');
    assert.ok(prefilledModal.innerHTML.includes('value="Jude"'), 'P2 name must pre-fill');
    assert.ok(
      prefilledModal.innerHTML.includes('class="fa-pnp-life-opt is-selected" data-shot-clock="30"'),
      'Saved shot clock must pre-select'
    );
    assert.ok(
      prefilledModal.innerHTML.includes('<option value="la-liga" selected>'),
      'Saved league pack must pre-select when no FootyLeagueMode is active'
    );
    assert.strictEqual(getLsWrites(), 0, 'Setup & sessionStorage must never write to localStorage');
  }

  // 9. Shot clock countdown, threshold-only announcements (10s & 5s), pause on hidden tab & modal, timeout life deduction, and zero leaked intervals
  {
    const env = createTestEnv();
    const { pnp, document, toasts, announces, intervals, tickSeconds, getLsWrites } = env;
    const adapter = {
      gameId: 'this_and_that',
      initialLives: 2,
      getPuzzleNum: () => 20,
      resetBoardForMatch() {},
      revealAllRemaining() {},
      exitToSolo() {},
    };

    pnp.startMatch(adapter, {
      p1Name: 'Alex',
      p2Name: 'Sam',
      livesPerPlayer: 2,
      shotClockSeconds: 15,
    });
    assert.strictEqual(intervals.size, 1, 'Exactly one shot clock interval should be active');
    assert.strictEqual(pnp.isTimerRunning(), true);
    assert.strictEqual(pnp.getState().turnTimeRemaining, 15);
    assert.ok(
      document.getElementById('fa-pnp-hud').innerHTML.includes('fa-pnp-timer-badge'),
      'HUD must render shot clock badge on active tile'
    );

    // Tick 4 seconds (15 -> 11): zero timer announcements yet
    tickSeconds(4);
    assert.strictEqual(pnp.getState().turnTimeRemaining, 11);
    assert.strictEqual(announces.length, 0, 'Must not announce non-threshold timer ticks');

    // Tick 1 second (11 -> 10): announces 10s threshold once
    tickSeconds(1);
    assert.strictEqual(pnp.getState().turnTimeRemaining, 10);
    assert.strictEqual(announces.length, 1);
    assert.ok(announces[0].includes('10'));

    // Hide tab -> timer pauses and does NOT decrement
    document.visibilityState = 'hidden';
    document._dispatch('visibilitychange');
    tickSeconds(3);
    assert.strictEqual(
      pnp.getState().turnTimeRemaining,
      10,
      'Timer must pause while document.visibilityState is hidden'
    );

    // Restore tab -> open modal pauses timer too
    document.visibilityState = 'visible';
    const htp = createFakeElement('div');
    htp.id = 'how-to-play-modal';
    document.body.appendChild(htp);
    tickSeconds(2);
    assert.strictEqual(
      pnp.getState().turnTimeRemaining,
      10,
      'Timer must pause while a modal is open'
    );
    htp.classList.add('hidden');

    // Tick 5 seconds (10 -> 5): announces only at 5s
    tickSeconds(5);
    assert.strictEqual(pnp.getState().turnTimeRemaining, 5);
    assert.strictEqual(announces.length, 2, 'Should announce only at 10s and 5s');
    assert.ok(announces[1].includes('5'));

    // Tick 5 more seconds (5 -> 0): timeout deducts 1 life from Alex, shows toast, advances turn to Sam, resets clock to 15s
    tickSeconds(5);
    assert.strictEqual(pnp.getState().players[0].lives, 1, 'Timeout must deduct 1 life from P1');
    assert.strictEqual(pnp.getState().activeIndex, 1, 'Timeout must advance turn to P2');
    assert.strictEqual(pnp.getState().turnTimeRemaining, 15, 'Next turn must reset clock to 15s');
    assert.strictEqual(intervals.size, 1, 'Turn advance must not leak intervals');
    assert.ok(
      toasts.some((x) => x.msg.includes('Alex') && x.msg.includes('-1 life')),
      'Timeout must show localized toast'
    );

    // End match -> clears interval
    pnp.onMatchEnd({ reason: 'manual_end' });
    assert.strictEqual(intervals.size, 0, 'onMatchEnd must clear active interval');
    assert.strictEqual(pnp.isTimerRunning(), false);

    // Rematch -> restarts interval cleanly, then exitToSolo clears it
    await pnp.rematch();
    assert.strictEqual(intervals.size, 1, 'rematch must restart shot clock with 1 interval');
    pnp.exitToSolo();
    assert.strictEqual(intervals.size, 0, 'exitToSolo must leave zero active intervals');
    assert.strictEqual(pnp.isTimerRunning(), false);
    assert.strictEqual(getLsWrites(), 0);
  }

  // 10. Tie-breakers (lives -> hintsUsed -> exact draw) & cumulative series across rematches + pack toasts
  {
    const env = createTestEnv();
    const { pnp, document, toasts, getLsWrites } = env;
    const adapter = {
      gameId: 'this_and_that',
      initialLives: 3,
      getPuzzleNum: () => 5,
      resetBoardForMatch() {},
      revealAllRemaining() {},
      exitToSolo() {},
    };

    // Round 1: Tied score (1-1), P1 has 3 lives vs P2 has 2 lives -> P1 wins via 'lives' tiebreaker
    pnp.startMatch(adapter, { p1Name: 'Alex', p2Name: 'Sam', livesPerPlayer: 3 });
    pnp.onGuessResult({ isCorrect: true, points: 1, slotIds: [0] }); // P1: 1pt, 3L
    pnp.onGuessResult({ isCorrect: false }); // P2: 0pt, 2L
    pnp.onReveal({ slotId: 1, deductLife: false }); // pass turn back to P2
    pnp.onGuessResult({ isCorrect: true, points: 1, slotIds: [2] }); // P2: 1pt, 2L
    const r1End = pnp.onMatchEnd({ reason: 'board_complete' });
    assert.strictEqual(r1End.winnerIndex, 0);
    assert.strictEqual(r1End.isDraw, false);
    assert.strictEqual(r1End.tiebreaker, 'lives');
    assert.deepStrictEqual({ ...pnp.getState().series }, { p1Wins: 1, p2Wins: 0, draws: 0 });
    assert.ok(
      document
        .getElementById('fa-pnp-result-modal')
        .innerHTML.includes('Tie-Breaker: More Lives Left'),
      'Result modal must display lives tie-breaker badge'
    );
    assert.ok(
      document.getElementById('fa-pnp-hud').innerHTML.includes('Series 1-0'),
      'HUD must display cumulative series tally'
    );

    // Calling onMatchEnd twice must NOT double-increment series
    pnp.onMatchEnd({ reason: 'board_complete' });
    assert.deepStrictEqual({ ...pnp.getState().series }, { p1Wins: 1, p2Wins: 0, draws: 0 });

    // Rematch 1 (Daily -> Champions League): emits dailyToPackToast, swaps starting player, preserves series
    await pnp.rematch();
    assert.strictEqual(pnp.getState().roundNumber, 2);
    assert.strictEqual(pnp.getState().startingIndex, 1);
    assert.deepStrictEqual({ ...pnp.getState().series }, { p1Wins: 1, p2Wins: 0, draws: 0 });
    assert.ok(
      toasts.some((x) => x.msg.includes('Champions League Pack')),
      'Daily rematch must show localized Champions League transition toast'
    );

    // Round 2: Tied score (0-0), tied lives (3-3), P2 (active first) uses 1 hint, P1 uses 0 -> P1 wins via 'hints' tiebreaker
    pnp.consumeHint(); // P2 (index 1) uses 1 hint
    const r2End = pnp.onMatchEnd({ reason: 'manual_end' });
    assert.strictEqual(r2End.winnerIndex, 0);
    assert.strictEqual(r2End.isDraw, false);
    assert.strictEqual(r2End.tiebreaker, 'hints');
    assert.deepStrictEqual({ ...pnp.getState().series }, { p1Wins: 2, p2Wins: 0, draws: 0 });

    const shareOpts = pnp.buildShareOptions(r2End);
    assert.strictEqual(shareOpts.passAndPlay.tiebreaker, 'hints');
    assert.deepStrictEqual({ ...shareOpts.passAndPlay.series }, { p1Wins: 2, p2Wins: 0, draws: 0 });

    // Rematch 2 -> puzzle #2 of 2 in champions-league
    await pnp.rematch();
    // Round 3: Exact draw (0-0, 3-3 lives, 0-0 hints)
    const r3End = pnp.onMatchEnd({ reason: 'manual_end' });
    assert.strictEqual(r3End.isDraw, true);
    assert.strictEqual(r3End.tiebreaker, 'none');
    assert.deepStrictEqual({ ...pnp.getState().series }, { p1Wins: 2, p2Wins: 0, draws: 1 });
    assert.ok(
      document.getElementById('fa-pnp-hud').innerHTML.includes('Series 2-0 (1D)'),
      'HUD must display draws in series tally'
    );

    // Rematch 3 -> pack wraps around and shows localized noMorePuzzles toast
    toasts.length = 0;
    await pnp.rematch();
    assert.ok(
      toasts.some((x) => x.msg.includes('No more unplayed puzzles')),
      'Exhausted pack wrap-around must show localized noMorePuzzles toast'
    );
    assert.strictEqual(getLsWrites(), 0);
    pnp.exitToSolo();
  }

  // 11. Result modal cross-game switcher navigates with ?mode=pass-and-play and preserves player names in sessionStorage
  {
    const env = createTestEnv({ pathname: '/games/this_and_that.html' });
    const { pnp, document, window: win, sessionStorage, getLsWrites } = env;
    const origGetById = document.getElementById;
    const modalEls = {};
    const origAppend = document.body.appendChild.bind(document.body);
    document.body.appendChild = (child) => {
      const res = origAppend(child);
      if (child && child.id === 'fa-pnp-result-modal') {
        const gameSel = createFakeElement('select');
        gameSel.id = 'fa-pnp-game-select';
        gameSel.value = 'top_scorers';
        modalEls['fa-pnp-game-select'] = gameSel;

        const packSel = createFakeElement('select');
        packSel.id = 'fa-pnp-result-pack-select';
        packSel.value = 'premier-league';
        modalEls['fa-pnp-result-pack-select'] = packSel;

        const switchBtn = createFakeElement('button');
        switchBtn.id = 'fa-pnp-switch-game-btn';
        modalEls['fa-pnp-switch-game-btn'] = switchBtn;
      }
      return res;
    };
    document.getElementById = (id) => modalEls[id] || origGetById(id);

    pnp.startMatch(
      {
        gameId: 'this_and_that',
        initialLives: 5,
        getPuzzleNum: () => 9,
        resetBoardForMatch() {},
        revealAllRemaining() {},
      },
      { p1Name: 'Lamine', p2Name: 'Pedri', livesPerPlayer: 5, shotClockSeconds: 30 }
    );
    pnp.onMatchEnd({ reason: 'manual_end' });

    const modal = origGetById('fa-pnp-result-modal');
    assert.ok(
      modal.innerHTML.includes('Play Another 2P Game') &&
        modal.innerHTML.includes('id="fa-pnp-game-select"') &&
        modal.innerHTML.includes('id="fa-pnp-result-pack-select"'),
      'Result modal must render game switcher and pack selector'
    );

    modalEls['fa-pnp-switch-game-btn'].click();
    assert.ok(
      win.location.assignedUrl.includes('top_scorers.html') &&
        win.location.assignedUrl.includes('mode=pass-and-play') &&
        win.location.assignedUrl.includes('league=premier-league'),
      `Switcher must navigate to selected game with ?mode=pass-and-play, got: ${win.location.assignedUrl}`
    );
    const saved = JSON.parse(sessionStorage.getItem('fa_pnp_session_prefs_v1'));
    assert.strictEqual(saved.p1Name, 'Lamine');
    assert.strictEqual(saved.p2Name, 'Pedri');
    assert.strictEqual(saved.shotClockSeconds, 30);
    assert.strictEqual(saved.packSlug, 'premier-league');
    assert.strictEqual(getLsWrites(), 0);
  }

  // 12a. applySlotOwnerClass helper on FootyPassAndPlay and FootyEngineKit (null-safe + stale class cleanup)
  {
    const { pnp, kit, document } = createTestEnv();
    assert.strictEqual(
      typeof pnp.applySlotOwnerClass,
      'function',
      'FootyPassAndPlay must expose applySlotOwnerClass'
    );
    assert.strictEqual(
      typeof kit.applySlotOwnerClass,
      'function',
      'FootyEngineKit must expose applySlotOwnerClass'
    );

    const slot = document.createElement('div');
    // Null-safety checks
    assert.doesNotThrow(() => pnp.applySlotOwnerClass(null, { index: 0 }));
    assert.doesNotThrow(() => pnp.applySlotOwnerClass(undefined, { index: 1 }));
    assert.doesNotThrow(() => pnp.applySlotOwnerClass({}, { index: 0 }));
    assert.doesNotThrow(() => pnp.applySlotOwnerClass(slot, null));
    assert.doesNotThrow(() => kit.applySlotOwnerClass(null, null));

    // P1 applies fa-pnp-slot-p1
    pnp.applySlotOwnerClass(slot, { index: 0, name: 'P1' });
    assert.strictEqual(slot.classList.contains('fa-pnp-slot-p1'), true);
    assert.strictEqual(slot.classList.contains('fa-pnp-slot-p2'), false);

    // Switching to P2 via FootyEngineKit removes stale fa-pnp-slot-p1 and adds fa-pnp-slot-p2
    kit.applySlotOwnerClass(slot, { index: 1, name: 'P2' });
    assert.strictEqual(slot.classList.contains('fa-pnp-slot-p1'), false);
    assert.strictEqual(slot.classList.contains('fa-pnp-slot-p2'), true);

    // Passing null owner clears stale slot classes cleanly
    kit.applySlotOwnerClass(slot, null);
    assert.strictEqual(slot.classList.contains('fa-pnp-slot-p1'), false);
    assert.strictEqual(slot.classList.contains('fa-pnp-slot-p2'), false);
  }

  // 12b. Cross-adapter Pass & Play contract test across every registered engine source
  {
    const enginesDir = path.join(ROOT, 'src', 'engines');
    const engineFiles = fs
      .readdirSync(enginesDir)
      .filter((f) => f.endsWith('.js'))
      .map((f) => path.join('src', 'engines', f));
    const candidateFiles = ['games/footy-top10-engine.js', ...engineFiles];

    const registeredAdapters = candidateFiles.filter((relPath) => {
      const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
      return /(?:\.openSetup|bindPassAndPlay(?:\?\.)?)\s*\(/.test(src);
    });

    const expectedAdapters = [
      'games/footy-top10-engine.js',
      'src/engines/anyone_but.js',
      'src/engines/linem_up.js',
      'src/engines/more_or_less.js',
      'src/engines/passport_fc.js',
      'src/engines/player_chain.js',
      'src/engines/teammates.js',
      'src/engines/this_and_that.js',
      'src/engines/transfer_destination.js',
    ];
    for (const expected of expectedAdapters) {
      assert.ok(
        registeredAdapters.includes(expected),
        `Expected Pass & Play adapter source ${expected} to be registered`
      );
    }

    for (const relPath of registeredAdapters) {
      const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
      assert.ok(
        /\binitialLives\s*:/.test(src),
        `${relPath}: Pass & Play adapter must configure initialLives`
      );
      assert.ok(
        /\brevealAllRemaining\b/.test(src) ||
          (src.includes('createEngineAdapter(') && /\bonRevealAll\s*:/.test(src)),
        `${relPath}: Pass & Play adapter must implement revealAllRemaining (directly or via createEngineAdapter onRevealAll)`
      );
      assert.ok(
        !/\bdefaultLives\s*:/.test(src),
        `${relPath}: Pass & Play adapter must not use deprecated defaultLives key`
      );
      assert.ok(
        !/\bplayerIndex\b/.test(src),
        `${relPath}: Pass & Play adapter must use owner.index (or applySlotOwnerClass), not playerIndex`
      );
      assert.ok(
        !/fa-pnp-claimed-/.test(src),
        `${relPath}: Pass & Play adapter must use fa-pnp-slot-p1/p2 (via applySlotOwnerClass), not fa-pnp-claimed-*`
      );
    }

    const molSrc = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'more_or_less.js'), 'utf8');
    assert.ok(
      molSrc.includes("getElementById('fa-pnp-result-modal')"),
      'src/engines/more_or_less.js: keyboard handler must guard against #fa-pnp-result-modal'
    );
    assert.ok(
      !molSrc.includes('fa-pnp-end-modal'),
      'src/engines/more_or_less.js: must not reference non-existent #fa-pnp-end-modal'
    );
  }

  // 14. Semantic theme tokens, 4-mode WCAG AA contrast, zero inline colors, 44px touch targets, and mobile stacking
  {
    const env = createTestEnv();
    const { pnp, document } = env;
    const adapter = {
      gameId: 'this_and_that',
      initialLives: 5,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => 52,
      resetBoardForMatch() {},
      revealAllRemaining() {},
      exitToSolo() {},
    };

    pnp.openSetup(adapter);
    const styleEl = document.getElementById('fa-pnp-styles');
    assert.ok(styleEl && styleEl.textContent, 'injectStyles() must mount #fa-pnp-styles');
    const css = styleEl.textContent;

    // 8a. Scoped semantic custom properties for all 4 theme modes referencing shared --fa-* tokens
    assert.ok(css.includes(':root {'), 'Styles must define Light Mode default :root token block');
    assert.ok(
      css.includes('html[data-theme="dark"] {'),
      'Styles must define Dark Mode token block'
    );
    assert.ok(
      css.includes('html[data-contrast="high"] {'),
      'Styles must define Light High Contrast token block'
    );
    assert.ok(
      css.includes('html[data-theme="dark"][data-contrast="high"] {'),
      'Styles must define Dark High Contrast token block'
    );
    assert.ok(
      css.includes('--fa-pnp-tile-bg:') &&
        css.includes('var(--fa-surface-bg') &&
        css.includes('var(--fa-text-strong') &&
        css.includes('var(--fa-accent-purple'),
      'Scoped --fa-pnp-* tokens must reference shared --fa-* tokens'
    );

    // 8b. No Dark Mode specificity override clobbering .is-selected or .is-waiting .fa-pnp-name
    assert.ok(
      !/html\[data-theme="dark"\]\s+\.fa-pnp-life-opt\b/.test(css),
      'Dark Mode must not override .fa-pnp-life-opt with higher specificity than .is-selected'
    );
    assert.ok(
      !/html\[data-theme="dark"\]\s+\.fa-pnp-name\b/.test(css),
      'Dark Mode must not override .fa-pnp-name with higher specificity than .is-waiting .fa-pnp-name'
    );
    assert.ok(
      css.includes('.fa-pnp-life-opt.is-selected') &&
        css.includes('var(--fa-pnp-life-selected-bg)') &&
        css.includes('var(--fa-pnp-life-selected-border)'),
      '.fa-pnp-life-opt.is-selected must use dedicated selected background and border tokens'
    );

    // 8c. 44x44px touch targets on .fa-pnp-link-btn, 44px sticky strip, and compact two-line mobile HUD
    assert.ok(
      /\.fa-pnp-link-btn\s*\{[^}]*min-height:\s*44px;[^}]*min-width:\s*44px;/s.test(css),
      '.fa-pnp-link-btn must enforce 44x44px minimum touch targets'
    );
    assert.ok(
      css.includes('.fa-pnp-link-btn:focus-visible'),
      '.fa-pnp-link-btn must define a clear :focus-visible state'
    );
    assert.ok(
      /\.fa-pnp-sticky-strip\s*\{[^}]*min-height:\s*44px;[^}]*height:\s*auto;/s.test(css),
      '.fa-pnp-sticky-strip must enforce min-height: 44px and height: auto'
    );
    assert.ok(
      /@media\s*\(max-width:\s*360px\)\s*\{[\s\S]*\.fa-pnp-sticky-strip\s*\{[^}]*min-height:\s*44px;[^}]*height:\s*auto;/s.test(
        css
      ),
      'Narrow mobile media query (<=360px) must preserve min-height: 44px on .fa-pnp-sticky-strip'
    );
    assert.ok(
      /@media\s*\(max-width:\s*639px\)\s*\{[\s\S]*\.fa-pnp-meta-bar\s*\{[^}]*flex-wrap:\s*nowrap;/s.test(
        css
      ),
      'Mobile media query (<=639px) must keep .fa-pnp-meta-bar on a single row'
    );
    assert.ok(
      /@media\s*\(max-width:\s*520px\)\s*\{[\s\S]*\.fa-pnp-tile-top\s*\{[^}]*flex-wrap:\s*nowrap;[\s\S]*\.fa-pnp-tile-bottom\s*\{[^}]*flex-direction:\s*row;[^}]*flex-wrap:\s*nowrap;/s.test(
        css
      ),
      'Mobile media query (<=520px) must render compact two-line tiles without vertical stacking'
    );
    assert.ok(
      css.includes('grid-template-columns: repeat(2, minmax(0, 1fr))'),
      '.fa-pnp-board must preserve 2-column side-by-side grid layout'
    );
    assert.ok(
      /\.fa-pnp-timer-pill\s*\{[^}]*background:\s*#e0f2fe;[^}]*border:\s*1px solid #0284c7;[^}]*color:\s*#0c4a6e;/s.test(
        css
      ),
      'Light-default .fa-pnp-timer-pill must use high-contrast #0c4a6e on #e0f2fe with #0284c7 border'
    );
    assert.ok(
      /\.fa-pnp-life-opt\s*\{[^}]*color:\s*var\(--fa-pnp-life-opt-text\);/s.test(css),
      '.fa-pnp-life-opt must reference --fa-pnp-life-opt-text token'
    );

    // 8d. Zero inline style="...color:..." in openSetup() and renderResultModal()
    const setupModal = document.getElementById('fa-pnp-setup-modal');
    assert.ok(setupModal, 'Setup modal must exist');
    assert.ok(
      !/style="[^"]*color\s*:/i.test(setupModal.innerHTML),
      'openSetup() must not emit inline color styles'
    );
    assert.ok(
      setupModal.innerHTML.includes('class="fa-pnp-dialog-title"') &&
        setupModal.innerHTML.includes('class="fa-pnp-dialog-subtitle"') &&
        setupModal.innerHTML.includes('class="fa-pnp-dialog-note"'),
      'openSetup() must use semantic CSS classes for heading, subtitle, and note'
    );

    pnp.startMatch(adapter, { p1Name: 'Player 1', p2Name: 'Player 2', livesPerPlayer: 5 });
    pnp.onGuessResult({ isCorrect: true, slotId: 0 });
    pnp.onMatchEnd({ reason: 'board_complete' });
    const resultModal = document.getElementById('fa-pnp-result-modal');
    assert.ok(resultModal, 'Result modal must exist');
    assert.ok(
      !/style="[^"]*color\s*:/i.test(resultModal.innerHTML),
      'renderResultModal() must not emit inline color styles'
    );
    assert.ok(
      resultModal.innerHTML.includes('class="fa-pnp-result-title is-p1"') &&
        resultModal.innerHTML.includes('class="fa-pnp-res-tag"') &&
        resultModal.innerHTML.includes('class="fa-pnp-res-lives"'),
      'renderResultModal() must use semantic CSS classes for headings and card metadata'
    );

    // 8e. Programmatic WCAG AA contrast verification across Dark, Light, Dark HC, and Light HC
    const baseTokensCss = fs.readFileSync(
      path.join(ROOT, 'src', 'footy-ui', 'css', 'tokens-and-base.css'),
      'utf8'
    );

    function extractVars(source, selectorRegex) {
      const m = source.match(selectorRegex);
      assert.ok(m, `Missing CSS block matching ${selectorRegex}`);
      const vars = Object.create(null);
      const re = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
      let hit;
      while ((hit = re.exec(m[1])) !== null) {
        vars[hit[1]] = hit[2].replace(/\s*!important\s*$/, '').trim();
      }
      return vars;
    }

    function resolveVarValue(raw, vars, depth = 0) {
      if (!raw || depth > 8) return raw;
      return raw.replace(/var\((--[a-z0-9-]+)(?:,\s*([^)]+))?\)/gi, (_all, name, fallback) => {
        if (vars[name] !== undefined) return resolveVarValue(vars[name], vars, depth + 1);
        return fallback ? resolveVarValue(fallback.trim(), vars, depth + 1) : '';
      });
    }

    function parseCssColor(str) {
      const s = String(str || '').trim();
      if (s.startsWith('#')) {
        const hex = s.slice(1);
        const full =
          hex.length === 3
            ? hex
                .split('')
                .map((c) => c + c)
                .join('')
            : hex;
        return {
          r: parseInt(full.slice(0, 2), 16),
          g: parseInt(full.slice(2, 4), 16),
          b: parseInt(full.slice(4, 6), 16),
          a: 1,
        };
      }
      const m = s.match(
        /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i
      );
      if (!m) throw new Error(`Unparseable color: ${str}`);
      return {
        r: Number(m[1]),
        g: Number(m[2]),
        b: Number(m[3]),
        a: m[4] === undefined ? 1 : Number(m[4]),
      };
    }

    function composite(fg, bg) {
      const a = fg.a;
      return {
        r: fg.r * a + bg.r * (1 - a),
        g: fg.g * a + bg.g * (1 - a),
        b: fg.b * a + bg.b * (1 - a),
        a: 1,
      };
    }

    function luminance(c) {
      const lin = (v) => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
    }

    function contrastRatio(fg, bg) {
      const l1 = luminance(fg);
      const l2 = luminance(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    }

    const baseLight = extractVars(baseTokensCss, /:root\s*\{([\s\S]*?)\n\}/);
    const baseDark = extractVars(baseTokensCss, /:root\[data-theme='dark'\]\s*\{([\s\S]*?)\n\}/);
    const baseLightHc = extractVars(
      baseTokensCss,
      /:root\[data-contrast='high'\]\s*\{([\s\S]*?)\n\}/
    );
    const baseDarkHc = extractVars(
      baseTokensCss,
      /:root\[data-theme='dark'\]\[data-contrast='high'\]\s*\{([\s\S]*?)\n\}/
    );

    const pnpLight = extractVars(css, /:root\s*\{([\s\S]*?)\n\s*\}/);
    const pnpDark = extractVars(css, /html\[data-theme="dark"\]\s*\{([\s\S]*?)\n\s*\}/);
    assert.strictEqual(
      pnpLight['--fa-pnp-heart'],
      '#be123c',
      'Light Mode --fa-pnp-heart must be darkened to #be123c for >= 4.5:1 contrast'
    );
    assert.strictEqual(
      pnpLight['--fa-pnp-life-opt-text'],
      '#1e293b',
      'Light Mode --fa-pnp-life-opt-text must be #1e293b for >= 4.5:1 contrast'
    );
    const pnpLightHc = extractVars(css, /html\[data-contrast="high"\]\s*\{([\s\S]*?)\n\s*\}/);
    const pnpDarkHc = extractVars(
      css,
      /html\[data-theme="dark"\]\[data-contrast="high"\]\s*\{([\s\S]*?)\n\s*\}/
    );

    const modes = [
      {
        name: 'dark',
        pageBg: { r: 14, g: 14, b: 14, a: 1 },
        vars: { ...baseLight, ...baseDark, ...pnpLight, ...pnpDark },
      },
      {
        name: 'light',
        pageBg: { r: 248, g: 250, b: 252, a: 1 },
        vars: { ...baseLight, ...pnpLight },
      },
      {
        name: 'dark-hc',
        pageBg: { r: 14, g: 14, b: 14, a: 1 },
        vars: {
          ...baseLight,
          ...baseDark,
          ...baseLightHc,
          ...baseDarkHc,
          ...pnpLight,
          ...pnpDark,
          ...pnpLightHc,
          ...pnpDarkHc,
        },
      },
      {
        name: 'light-hc',
        pageBg: { r: 246, g: 247, b: 249, a: 1 },
        vars: {
          ...baseLight,
          ...baseLightHc,
          ...pnpLight,
          ...pnpLightHc,
        },
      },
    ];

    const pairs = [
      { label: 'setup title', fg: '--fa-pnp-p1-accent', bg: ['--fa-pnp-dialog-bg'], min: 3.0 },
      {
        label: 'setup subtitle',
        fg: '--fa-pnp-text-secondary',
        bg: ['--fa-pnp-dialog-bg'],
        min: 4.5,
      },
      { label: 'setup note', fg: '--fa-pnp-text-muted', bg: ['--fa-pnp-dialog-bg'], min: 4.5 },
      {
        label: 'life selected',
        fg: '--fa-pnp-life-selected-text',
        bg: ['--fa-pnp-dialog-bg', '--fa-pnp-life-selected-bg'],
        min: 4.5,
      },
      {
        label: 'life unselected',
        fg: '--fa-pnp-life-opt-text',
        bg: ['--fa-pnp-dialog-bg', '--fa-pnp-control-bg'],
        min: 4.5,
      },
      {
        label: 'hearts on tile',
        fg: '--fa-pnp-heart',
        bg: ['--fa-pnp-tile-bg'],
        min: 4.5,
      },
      {
        label: 'primary CTA',
        fg: '--fa-pnp-btn-primary-text',
        bg: ['--fa-pnp-btn-primary-bg'],
        min: 4.5,
      },
      {
        label: 'secondary CTA',
        fg: '--fa-pnp-btn-secondary-text',
        bg: ['--fa-pnp-dialog-bg', '--fa-pnp-btn-secondary-bg'],
        min: 4.5,
      },
      {
        label: 'share CTA',
        fg: '--fa-pnp-btn-share-text',
        bg: ['--fa-pnp-btn-share-bg'],
        min: 4.5,
      },
      {
        label: 'meta link btn',
        fg: '--fa-pnp-link-text',
        bg: [],
        min: 4.5,
      },
      {
        label: 'pack pill',
        fg: '--fa-pnp-pack-text',
        bg: ['--fa-pnp-pack-bg'],
        min: 4.5,
      },
      {
        label: 'P1 active turn pill',
        fg: '--fa-pnp-p1-pill-text',
        bg: ['--fa-pnp-tile-bg', '--fa-pnp-p1-pill-bg'],
        min: 4.5,
      },
      {
        label: 'P2 active turn pill',
        fg: '--fa-pnp-p2-pill-text',
        bg: ['--fa-pnp-tile-bg', '--fa-pnp-p2-pill-bg'],
        min: 4.5,
      },
      {
        label: 'waiting turn pill',
        fg: '--fa-pnp-pill-text',
        bg: ['--fa-pnp-tile-waiting-bg', '--fa-pnp-pill-bg'],
        min: 4.5,
      },
      {
        label: 'out turn pill',
        fg: '--fa-pnp-out-pill-text',
        bg: ['--fa-pnp-tile-waiting-bg', '--fa-pnp-out-pill-bg'],
        min: 4.5,
      },
      {
        label: 'waiting player name',
        fg: '--fa-pnp-waiting-name',
        bg: ['--fa-pnp-tile-waiting-bg'],
        min: 4.5,
      },
      {
        label: 'hint pill available',
        fg: '--fa-pnp-hint-text',
        bg: ['--fa-pnp-tile-bg', '--fa-pnp-hint-bg'],
        min: 4.5,
      },
      {
        label: 'hint pill used',
        fg: '--fa-pnp-hint-used-text',
        bg: ['--fa-pnp-tile-bg', '--fa-pnp-hint-used-bg'],
        min: 4.5,
      },
      {
        label: 'result draw title',
        fg: '--fa-pnp-draw-accent',
        bg: ['--fa-pnp-dialog-bg'],
        min: 3.0,
      },
      {
        label: 'result P2 win title',
        fg: '--fa-pnp-p2-accent',
        bg: ['--fa-pnp-dialog-bg'],
        min: 3.0,
      },
      {
        label: 'result lives meta',
        fg: '--fa-pnp-text-muted',
        bg: ['--fa-pnp-dialog-bg', '--fa-pnp-control-bg'],
        min: 4.5,
      },
    ];

    for (const mode of modes) {
      for (const pair of pairs) {
        let bg = mode.pageBg;
        for (const bgToken of pair.bg) {
          const resolvedBg = resolveVarValue(mode.vars[bgToken], mode.vars);
          bg = composite(parseCssColor(resolvedBg), bg);
        }
        const resolvedFg = resolveVarValue(mode.vars[pair.fg], mode.vars);
        const fg = composite(parseCssColor(resolvedFg), bg);
        const ratio = contrastRatio(fg, bg);
        assert.ok(
          ratio >= pair.min,
          `${mode.name} ${pair.label} contrast ${ratio.toFixed(2)}:1 < ${pair.min}:1 (fg=${resolvedFg})`
        );
      }

      // Selected life pill must differ visually from unselected life pill in every mode
      const selBg = resolveVarValue(mode.vars['--fa-pnp-life-selected-bg'], mode.vars);
      const unselBg = resolveVarValue(mode.vars['--fa-pnp-control-bg'], mode.vars);
      const selBorder = resolveVarValue(mode.vars['--fa-pnp-life-selected-border'], mode.vars);
      const unselBorder = resolveVarValue(mode.vars['--fa-pnp-border'], mode.vars);
      assert.notStrictEqual(
        selBg,
        unselBg,
        `${mode.name}: selected life pill bg must differ from unselected`
      );
      assert.notStrictEqual(
        selBorder,
        unselBorder,
        `${mode.name}: selected life pill border must differ from unselected`
      );
    }
  }

  // 15. ARIA roles, toggle group states, focus-safe in-place HUD updates, focus-visible rings, and triggerEl forwarding
  {
    const env = createTestEnv();
    const { pnp, document, window: win } = env;

    const triggerBtn = createFakeElement('button');
    triggerBtn.id = 'pnp-trigger-btn';
    document.body.appendChild(triggerBtn);
    document.activeElement = document.body;

    const openedCalls = [];
    win.FootyUI.FootyDialog = {
      open(el, opts = {}) {
        openedCalls.push({ id: el.id, opts });
      },
      close() {
        return true;
      },
      isOpen() {
        return false;
      },
    };

    const adapter = {
      gameId: 'this_and_that',
      initialLives: 5,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => 21,
      resetBoardForMatch() {},
      revealAllRemaining() {},
      exitToSolo() {},
    };

    // 15a. Setup modal ARIA group/label/pressed + explicit triggerEl fallback to #pnp-trigger-btn
    pnp.openSetup(adapter);
    const setupModal = document.getElementById('fa-pnp-setup-modal');
    assert.ok(setupModal, 'Setup modal must be mounted');
    assert.strictEqual(
      openedCalls[0].opts.triggerEl,
      triggerBtn,
      'openSetup must forward #pnp-trigger-btn as fallback triggerEl when activeElement is body'
    );
    assert.ok(
      setupModal.innerHTML.includes('id="fa-pnp-lives-label"') &&
        setupModal.innerHTML.includes(
          'id="fa-pnp-lives-group" role="group" aria-labelledby="fa-pnp-lives-label"'
        ),
      '#fa-pnp-lives-group must expose role="group" and aria-labelledby="fa-pnp-lives-label"'
    );
    assert.ok(
      setupModal.innerHTML.includes('data-lives="5" aria-pressed="true"') &&
        setupModal.innerHTML.includes('data-lives="3" aria-pressed="false"') &&
        setupModal.innerHTML.includes('data-lives="7" aria-pressed="false"'),
      '.fa-pnp-life-opt buttons must expose initial aria-pressed states'
    );
    assert.ok(
      setupModal.innerHTML.includes('id="fa-pnp-timer-label"') &&
        setupModal.innerHTML.includes(
          'id="fa-pnp-timer-group" role="group" aria-labelledby="fa-pnp-timer-label"'
        ) &&
        setupModal.innerHTML.includes('data-shot-clock="0" aria-pressed="true"'),
      '#fa-pnp-timer-group must expose role="group", aria-labelledby, and aria-pressed'
    );

    // 15b. No outline: none and shared two-color :focus-visible ring in injected CSS
    const styleEl = document.getElementById('fa-pnp-styles');
    const css = styleEl.textContent;
    assert.ok(
      !/outline\s*:\s*none/i.test(css),
      'Injected CSS must never suppress outlines with outline: none'
    );
    assert.ok(
      css.includes('.fa-pnp-input:focus-visible, .fa-pnp-select:focus-visible') &&
        css.includes('var(--fa-focus-ring-inner'),
      'Inputs, selects, and controls must apply the shared two-color :focus-visible ring'
    );

    // 15c. Live aria-pressed toggling when clicking a lives option button
    const livesGroupEl = createFakeElement('div');
    livesGroupEl.id = 'fa-pnp-lives-group';
    const life3 = createFakeElement('button');
    life3.setAttribute('data-lives', '3');
    life3.setAttribute('aria-pressed', 'false');
    life3.closest = (sel) => (sel === '[data-lives]' ? life3 : null);
    const life5 = createFakeElement('button');
    life5.setAttribute('data-lives', '5');
    life5.setAttribute('aria-pressed', 'true');
    life5.classList.add('is-selected');
    life5.closest = (sel) => (sel === '[data-lives]' ? life5 : null);
    livesGroupEl.querySelectorAll = (sel) => (sel === '[data-lives]' ? [life3, life5] : []);

    const origGetById = document.getElementById;
    document.getElementById = (id) =>
      id === 'fa-pnp-lives-group' ? livesGroupEl : origGetById(id);
    pnp.openSetup(adapter);
    (livesGroupEl.listeners.click || []).forEach((fn) => fn({ target: life3 }));
    assert.strictEqual(
      life3.getAttribute('aria-pressed'),
      'true',
      'Selected life option must set aria-pressed="true"'
    );
    assert.strictEqual(
      life5.getAttribute('aria-pressed'),
      'false',
      'Previous life option must set aria-pressed="false"'
    );
    document.getElementById = origGetById;

    // 15d. HUD ARIA: role="img" on .fa-pnp-hearts, no aria-label on .fa-pnp-hint-pill, .fa-sr-only + aria-hidden, no role="status" on .fa-pnp-board
    pnp.startMatch(adapter, { p1Name: 'Alex', p2Name: 'Sam', livesPerPlayer: 3 });
    const hud = document.getElementById('fa-pnp-hud');
    assert.ok(hud, 'HUD must mount');
    assert.ok(
      hud.innerHTML.includes(
        '<div class="fa-pnp-hearts" role="img" aria-label="3 lives remaining">'
      ),
      '.fa-pnp-hearts must include role="img" alongside aria-label'
    );
    assert.ok(
      !/class="fa-pnp-hint-pill[^"]*"[^>]*aria-label=/i.test(hud.innerHTML),
      '.fa-pnp-hint-pill generic span must not have aria-label'
    );
    assert.ok(
      hud.innerHTML.includes('<span aria-hidden="true">💡 1/1</span>') &&
        hud.innerHTML.includes(
          '<span class="fa-sr-only fa-pnp-sr-only">1 hint remaining this round</span>'
        ),
      '.fa-pnp-hint-pill must pair aria-hidden counter with .fa-sr-only accessible text'
    );
    assert.ok(
      hud.innerHTML.includes('<div class="fa-pnp-board">') &&
        !/class="fa-pnp-board"[^>]*role="status"/i.test(hud.innerHTML),
      '.fa-pnp-board must not have role="status"'
    );

    // 15e. In-place renderHud() preserves #fa-pnp-end-btn and #fa-pnp-exit-btn DOM nodes and keyboard focus across onTurnAdvance()
    const mountChildren = {};
    const ids = [
      'fa-pnp-pack-label',
      'fa-pnp-series-slot',
      'fa-pnp-end-btn',
      'fa-pnp-exit-btn',
      'fa-pnp-tile-0',
      'fa-pnp-tile-1',
      'fa-pnp-turn-0',
      'fa-pnp-turn-1',
      'fa-pnp-timer-slot-0',
      'fa-pnp-timer-slot-1',
      'fa-pnp-score-0',
      'fa-pnp-score-1',
      'fa-pnp-name-0',
      'fa-pnp-name-1',
      'fa-pnp-hint-slot-0',
      'fa-pnp-hint-slot-1',
      'fa-pnp-hearts-slot-0',
      'fa-pnp-hearts-slot-1',
    ];
    ids.forEach((id) => {
      const node = createFakeElement(id.includes('btn') ? 'button' : 'span');
      node.id = id;
      mountChildren[id] = node;
      hud.appendChild(node);
    });
    hud._faMounted = true;
    const origHudInnerHtml = hud.innerHTML;
    document.activeElement = mountChildren['fa-pnp-end-btn'];

    const announcesBefore = env.announces.length;
    pnp.onTurnAdvance();
    assert.strictEqual(
      hud.innerHTML,
      origHudInnerHtml,
      'In-place renderHud() must not rewrite hud.innerHTML after initial mount'
    );
    assert.strictEqual(
      document.activeElement,
      mountChildren['fa-pnp-end-btn'],
      'Keyboard focus on #fa-pnp-end-btn must stay intact across onTurnAdvance()'
    );
    assert.strictEqual(
      mountChildren['fa-pnp-tile-1'].getAttribute('data-pnp-active'),
      'true',
      'In-place update must activate Player 2 tile'
    );
    assert.strictEqual(
      mountChildren['fa-pnp-turn-1'].textContent,
      "SAM'S TURN",
      'In-place update must update active turn pill text'
    );
    assert.strictEqual(
      env.announces.length,
      announcesBefore + 1,
      'onTurnAdvance() must emit exactly one polite announcement via FootyUI.announce()'
    );

    // 15f. Result modal forwards triggerEl (active #fa-pnp-end-btn) to FootyDialog.open()
    pnp.onMatchEnd({ reason: 'manual_end' });
    const resultOpenCall = openedCalls[openedCalls.length - 1];
    assert.strictEqual(resultOpenCall.id, 'fa-pnp-result-modal');
    assert.strictEqual(
      resultOpenCall.opts.triggerEl,
      mountChildren['fa-pnp-end-btn'],
      'renderResultModal must forward triggerEl to FootyDialog.open()'
    );
    pnp.exitToSolo();
  }

  // 16. Player Chain _pools hydration, payload cloning, cache eviction, Step 1 validation & promoted share URLs
  {
    const toPlain = (v) => JSON.parse(JSON.stringify(v));

    function attachSetupFormElements(doc, packSlugValue) {
      const modalEls = Object.create(null);
      const origGetById = doc.getElementById;
      doc.getElementById = (id) => {
        const existing = origGetById(id);
        if (existing) return existing;
        if (
          [
            'fa-pnp-p1-input',
            'fa-pnp-p2-input',
            'fa-pnp-pack-select',
            'fa-pnp-start-btn',
            'fa-pnp-cancel-btn',
            'fa-pnp-lives-group',
            'fa-pnp-timer-group',
            'fa-pnp-setup-form',
          ].includes(id)
        ) {
          if (!modalEls[id]) {
            const el = createFakeElement(
              id.includes('input') ? 'input' : id.includes('select') ? 'select' : 'button'
            );
            el.id = id;
            if (id === 'fa-pnp-p1-input') el.value = 'Alex';
            if (id === 'fa-pnp-p2-input') el.value = 'Sam';
            if (id === 'fa-pnp-pack-select') el.value = packSlugValue;
            modalEls[id] = el;
          }
          return modalEls[id];
        }
        return null;
      };
      return {
        modalEls,
        restore() {
          doc.getElementById = origGetById;
        },
      };
    }

    async function submitSetupForm(doc, pnp, adapter, packSlugValue) {
      const { modalEls, restore } = attachSetupFormElements(doc, packSlugValue);
      try {
        pnp.openSetup(adapter);
        const form = modalEls['fa-pnp-setup-form'];
        assert.ok(form && form.listeners.submit && form.listeners.submit.length > 0);
        await Promise.all(form.listeners.submit.map((fn) => fn({ preventDefault() {} })));
      } finally {
        restore();
      }
    }

    // 16a. Compact _pools parallel prefetch, full compact field hydration, valid_players_pool deletion, poolCache reuse & immutability
    {
      let releaseChunk;
      const chunkGate = new Promise((resolve) => {
        releaseChunk = resolve;
      });
      let poolStartedBeforeChunkResolved = false;
      let chunkResolved = false;
      let poolFetchCount = 0;

      const compactPool = {
        valid_id_deltas: [3140, 100],
        valid_custom_ids: ['custom:player:fernando-hierro-spain-defender'],
        valid_names_no_id: ['Legacy Star'],
        valid_players_count: 4,
        valid_names_pool: { id: 'pc_names_shared', v: 'names_v1' },
        rarity_weights: 'AAAA',
        rarity_benchmarks: { legend: 5, rare: 20 },
      };

      const rawChunkPayload = {
        puzzles: [
          {
            id: 'pc-cl-1',
            puzzle_num: 1,
            data: {
              target_player: 'Ronaldo',
              total_steps: 2,
              steps: [
                {
                  step_number: 1,
                  club: 'Real Madrid',
                  valid_players_pool: { id: 'pc_shared', v: 'h_shared' },
                },
                {
                  step_number: 2,
                  club: 'Inter',
                  valid_players: ['Ronaldo'],
                  valid_player_ids: [3140],
                },
              ],
            },
          },
          {
            id: 'pc-cl-2',
            puzzle_num: 2,
            data: {
              target_player: 'Xabi Alonso',
              total_steps: 2,
              steps: [
                {
                  step_number: 1,
                  club: 'Real Madrid',
                  valid_players_pool: { id: 'pc_shared', v: 'h_shared' },
                },
                {
                  step_number: 2,
                  club: 'Liverpool',
                  valid_players: ['Xabi Alonso'],
                  valid_player_ids: [7476],
                },
              ],
            },
          },
        ],
      };

      const env = createTestEnv({
        pathname: '/games/player_chain.html',
        fetch: async (url) => {
          if (url === '../games/league-packs/champions-league/player_chain/index.json') {
            return {
              ok: true,
              json: async () => ({
                count: 2,
                chunk_size: 10,
                chunks: ['ch0'],
                pools: { pc_shared: 'h_shared' },
                puzzle_pools: ['pc_shared', 'pc_shared'],
              }),
            };
          }
          if (url === '../games/league-packs/champions-league/player_chain/c0.json?v=ch0') {
            await chunkGate;
            chunkResolved = true;
            return { ok: true, json: async () => rawChunkPayload };
          }
          if (url === '../games/league-packs/_pools/pc_shared.json?v=h_shared') {
            poolFetchCount++;
            if (!chunkResolved) poolStartedBeforeChunkResolved = true;
            releaseChunk();
            return { ok: true, json: async () => compactPool };
          }
          return { ok: false, status: 404 };
        },
      });

      let lastData = null;
      const adapter = {
        gameId: 'player_chain',
        initialLives: 5,
        getPuzzleNum: () => 1,
        resetBoardForMatch(newData) {
          lastData = newData;
        },
        exitToSolo() {},
      };

      await submitSetupForm(env.document, env.pnp, adapter, 'champions-league');

      assert.strictEqual(
        poolStartedBeforeChunkResolved,
        true,
        '_pools file must be prefetched in parallel with c0.json when manifest.puzzle_pools/pools are present'
      );
      assert.strictEqual(poolFetchCount, 1, '_pools file should be fetched once for puzzle 1');
      assert.ok(lastData && Array.isArray(lastData.steps), 'Hydrated puzzle data must be passed');
      const s0 = lastData.steps[0];
      assert.strictEqual(
        s0.valid_players_pool,
        undefined,
        'steps[0].valid_players_pool must be deleted after compact hydration'
      );
      assert.deepStrictEqual(toPlain(s0.valid_id_deltas), [3140, 100]);
      assert.deepStrictEqual(toPlain(s0.valid_custom_ids), [
        'custom:player:fernando-hierro-spain-defender',
      ]);
      assert.deepStrictEqual(toPlain(s0.valid_names_no_id), ['Legacy Star']);
      assert.strictEqual(s0.valid_players_count, 4);
      assert.deepStrictEqual(toPlain(s0.valid_names_pool), {
        id: 'pc_names_shared',
        v: 'names_v1',
      });
      assert.strictEqual(s0.rarity_weights, 'AAAA');
      assert.deepStrictEqual(toPlain(s0.rarity_benchmarks), { legend: 5, rare: 20 });

      // Simulate in-place VAR override mutation on returned puzzleData.steps[0]
      s0.club = 'MUTATED_CLUB';
      s0.valid_custom_ids.push('custom:var-override');
      s0.valid_id_deltas.push(999999);
      s0.valid_names_no_id.push('VAR Override Name');

      // Raw cached chunk in packCache must remain unmutated
      assert.strictEqual(rawChunkPayload.puzzles[0].data.steps[0].club, 'Real Madrid');
      assert.ok(
        rawChunkPayload.puzzles[0].data.steps[0].valid_players_pool,
        'Cached chunk entry must retain its original valid_players_pool reference'
      );

      // Rematch to puzzle #2 sharing the same pool ID -> must reuse poolCache (no second pool fetch)
      await env.pnp.rematch();
      assert.strictEqual(
        poolFetchCount,
        1,
        'Shared pool ID across puzzles must be served from poolCache without re-fetching'
      );
      assert.strictEqual(lastData.target_player, 'Xabi Alonso');
      assert.strictEqual(lastData.steps[0].valid_players_pool, undefined);
      assert.deepStrictEqual(
        toPlain(lastData.steps[0].valid_custom_ids),
        ['custom:player:fernando-hierro-spain-defender'],
        'Mutating puzzle 1 step0 must not leak into poolCache for puzzle 2'
      );

      // Wrap-around rematch back to puzzle #1 -> served from packCache + poolCache as clean clone
      await env.pnp.rematch();
      assert.strictEqual(poolFetchCount, 1);
      assert.strictEqual(lastData.target_player, 'Ronaldo');
      assert.strictEqual(
        lastData.steps[0].club,
        'Real Madrid',
        'Replayed cached puzzle must not reflect prior mutations'
      );
      assert.deepStrictEqual(toPlain(lastData.steps[0].valid_custom_ids), [
        'custom:player:fernando-hierro-spain-defender',
      ]);
      assert.deepStrictEqual(toPlain(lastData.steps[0].valid_id_deltas), [3140, 100]);
      assert.deepStrictEqual(toPlain(lastData.steps[0].valid_names_no_id), ['Legacy Star']);
      env.pnp.exitToSolo();
    }

    // 16b. Legacy _pools schema hydration (object with valid_players/valid_player_ids and bare array) via fallback
    {
      const env = createTestEnv({
        pathname: '/games/player_chain.html',
        fetch: async (url) => {
          if (url === '../games/league-packs/premier-league/player_chain/index.json') {
            return {
              ok: true,
              json: async () => ({ count: 2, chunk_size: 10, version: 'v1' }),
            };
          }
          if (url === '../games/league-packs/premier-league/player_chain/c0.json?v=v1') {
            return {
              ok: true,
              json: async () => ({
                puzzles: [
                  {
                    id: 'pl-legacy-1',
                    puzzle_num: 1,
                    data: {
                      target_player: 'Thierry Henry',
                      steps: [
                        {
                          step_number: 1,
                          valid_players_pool: { id: 'pc_leg_obj', hash: 'lh1' },
                        },
                      ],
                    },
                  },
                  {
                    id: 'pl-legacy-2',
                    puzzle_num: 2,
                    data: {
                      target_player: 'Alan Shearer',
                      steps: [
                        {
                          step_number: 1,
                          valid_players_pool: 'pc_leg_arr',
                        },
                      ],
                    },
                  },
                ],
              }),
            };
          }
          if (url === '../games/league-packs/_pools/pc_leg_obj.json?v=lh1') {
            return {
              ok: true,
              json: async () => ({
                valid_players: ['Thierry Henry', 'Dennis Bergkamp'],
                valid_player_ids: [3171, 3172],
              }),
            };
          }
          if (url === '../games/league-packs/_pools/pc_leg_arr.json') {
            return {
              ok: true,
              json: async () => ['Alan Shearer', 'Les Ferdinand'],
            };
          }
          return { ok: false, status: 404 };
        },
      });

      let lastData = null;
      const adapter = {
        gameId: 'player_chain',
        initialLives: 5,
        getPuzzleNum: () => 1,
        resetBoardForMatch(newData) {
          lastData = newData;
        },
        exitToSolo() {},
      };

      await submitSetupForm(env.document, env.pnp, adapter, 'premier-league');
      assert.strictEqual(lastData.steps[0].valid_players_pool, undefined);
      assert.deepStrictEqual(toPlain(lastData.steps[0].valid_players), [
        'Thierry Henry',
        'Dennis Bergkamp',
      ]);
      assert.deepStrictEqual(toPlain(lastData.steps[0].valid_player_ids), [3171, 3172]);

      await env.pnp.rematch();
      assert.strictEqual(lastData.steps[0].valid_players_pool, undefined);
      assert.deepStrictEqual(toPlain(lastData.steps[0].valid_players), [
        'Alan Shearer',
        'Les Ferdinand',
      ]);
      env.pnp.exitToSolo();
    }

    // 16c. Real Player Chain Step 1 validation in League Pack setup and Daily -> Champions League rematch
    {
      const uiCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
      const pcCode = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'player_chain.js'), 'utf8');
      const uiSb = {
        window: {},
        document: {
          readyState: 'loading',
          addEventListener() {},
          documentElement: { lang: 'en', style: { setProperty() {} } },
          head: { appendChild() {} },
          body: {},
          scripts: [],
          getElementById: () => null,
          querySelector: () => null,
          querySelectorAll: () => [],
        },
        location: {
          hostname: 'playmaker.best',
          pathname: '/games/player_chain.html',
          search: '',
          href: 'https://playmaker.best/games/player_chain.html',
        },
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        navigator: { userAgent: 'node' },
        URLSearchParams,
        console,
        setTimeout,
        clearTimeout,
      };
      uiSb.window = uiSb;
      vm.runInNewContext(uiCode, uiSb);

      const startIdx = pcCode.indexOf('const stepValidIndexCache = new WeakMap();');
      const endIdx = pcCode.indexOf('const puzzleId =', startIdx);
      assert.ok(startIdx !== -1 && endIdx > startIdx, 'Could not locate Player Chain step helpers');
      const { isPlayerInStep } = vm.runInNewContext(
        `${pcCode.slice(startIdx, endIdx)}\n({ isPlayerInStep });`,
        {
          FootyUI: uiSb.FootyUI,
          WeakMap,
          Map,
          Set,
          Array,
          String,
          Number,
        }
      );

      const realManifest = JSON.parse(
        fs.readFileSync(
          path.join(
            ROOT,
            'games',
            'league-packs',
            'champions-league',
            'player_chain',
            'index.json'
          ),
          'utf8'
        )
      );
      const realChunk0 = JSON.parse(
        fs.readFileSync(
          path.join(ROOT, 'games', 'league-packs', 'champions-league', 'player_chain', 'c0.json'),
          'utf8'
        )
      );
      const firstPoolId = realManifest.puzzle_pools[0];
      const realPool0 = JSON.parse(
        fs.readFileSync(
          path.join(ROOT, 'games', 'league-packs', '_pools', `${firstPoolId}.json`),
          'utf8'
        )
      );

      const makeRealFetch = () => async (url) => {
        if (url.includes('league-packs/champions-league/player_chain/index.json')) {
          return { ok: true, json: async () => realManifest };
        }
        if (url.includes('league-packs/champions-league/player_chain/c0.json')) {
          return { ok: true, json: async () => realChunk0 };
        }
        if (url.includes(`league-packs/_pools/${firstPoolId}.json`)) {
          return { ok: true, json: async () => realPool0 };
        }
        return { ok: false, status: 404 };
      };

      // Flow 1: League Pack setup
      {
        const env = createTestEnv({
          pathname: '/games/player_chain.html',
          fetch: makeRealFetch(),
        });
        let setupData = null;
        const adapter = {
          gameId: 'player_chain',
          initialLives: 5,
          getPuzzleNum: () => 1,
          resetBoardForMatch(newData) {
            setupData = newData;
          },
          exitToSolo() {},
        };

        await submitSetupForm(env.document, env.pnp, adapter, 'champions-league');
        assert.ok(setupData && setupData.steps && setupData.steps[0]);
        assert.strictEqual(setupData.steps[0].valid_players_pool, undefined);
        assert.strictEqual(
          isPlayerInStep({ Name: 'Ronaldo', player_id: 3140 }, setupData.steps[0]),
          true,
          'Hydrated Step 1 must accept valid numeric-ID footballer in League Pack setup'
        );
        assert.strictEqual(
          isPlayerInStep(
            {
              Name: 'Fernando Hierro',
              player_id: 'custom:player:fernando-hierro-spain-defender',
            },
            setupData.steps[0]
          ),
          true,
          'Hydrated Step 1 must accept valid custom-ID footballer in League Pack setup'
        );
        assert.strictEqual(
          isPlayerInStep(
            { Name: 'Not A Real Madrid Player', player_id: 999999999 },
            setupData.steps[0]
          ),
          false,
          'Hydrated Step 1 must reject invalid footballer in League Pack setup'
        );
        env.pnp.exitToSolo();
      }

      // Flow 2: Daily -> Champions League rematch
      {
        const env = createTestEnv({
          pathname: '/games/player_chain.html',
          fetch: makeRealFetch(),
        });
        let rematchData = null;
        const adapter = {
          gameId: 'player_chain',
          initialLives: 5,
          getPuzzleNum: () => 50,
          resetBoardForMatch(newData) {
            rematchData = newData;
          },
          exitToSolo() {},
        };

        env.pnp.startMatch(adapter, { p1Name: 'Alex', p2Name: 'Sam', livesPerPlayer: 5 });
        await env.pnp.rematch();
        assert.ok(rematchData && rematchData.steps && rematchData.steps[0]);
        assert.strictEqual(rematchData.steps[0].valid_players_pool, undefined);
        assert.strictEqual(
          isPlayerInStep({ Name: 'Ronaldo', player_id: 3140 }, rematchData.steps[0]),
          true,
          'Hydrated Step 1 must accept valid footballer after Daily -> Champions League rematch'
        );
        assert.strictEqual(
          isPlayerInStep(
            { Name: 'Not A Real Madrid Player', player_id: 999999999 },
            rematchData.steps[0]
          ),
          false,
          'Hydrated Step 1 must reject invalid footballer after Daily -> Champions League rematch'
        );
        env.pnp.exitToSolo();
      }
    }

    // 16d. Failed _pools fetch (HTTP error & invalid payload) rejects cleanly, evicts from poolCache, and succeeds on retry
    {
      for (const failMode of ['http_500', 'invalid_payload']) {
        let poolAttempt = 0;
        const env = createTestEnv({
          pathname: '/games/player_chain.html',
          fetch: async (url) => {
            if (url === '../games/league-packs/champions-league/player_chain/index.json') {
              return {
                ok: true,
                json: async () => ({
                  count: 1,
                  chunk_size: 10,
                  chunks: ['c0h'],
                  pools: { pc_retry: 'r1' },
                  puzzle_pools: ['pc_retry'],
                }),
              };
            }
            if (url === '../games/league-packs/champions-league/player_chain/c0.json?v=c0h') {
              return {
                ok: true,
                json: async () => ({
                  puzzles: [
                    {
                      id: 'pc-retry-1',
                      puzzle_num: 1,
                      data: {
                        target_player: 'Ronaldo',
                        steps: [
                          { step_number: 1, valid_players_pool: { id: 'pc_retry', v: 'r1' } },
                        ],
                      },
                    },
                  ],
                }),
              };
            }
            if (url === '../games/league-packs/_pools/pc_retry.json?v=r1') {
              poolAttempt++;
              if (poolAttempt === 1) {
                if (failMode === 'http_500') return { ok: false, status: 500 };
                return { ok: true, json: async () => ({ unexpected: true }) };
              }
              return {
                ok: true,
                json: async () => ({ valid_id_deltas: [3140], valid_players_count: 1 }),
              };
            }
            return { ok: false, status: 404 };
          },
        });

        let lastData = null;
        const adapter = {
          gameId: 'player_chain',
          initialLives: 5,
          getPuzzleNum: () => 1,
          resetBoardForMatch(newData) {
            lastData = newData;
          },
          exitToSolo() {},
        };

        // First attempt fails -> shows packLoadErr toast and falls back cleanly to current puzzle (null)
        await submitSetupForm(env.document, env.pnp, adapter, 'champions-league');
        assert.strictEqual(poolAttempt, 1);
        assert.strictEqual(lastData, null, `Failed pool (${failMode}) must fall back cleanly`);
        assert.ok(
          env.toasts.some((item) => item.msg.includes('Could not load League Pack')),
          `Failed pool (${failMode}) must surface packLoadErr toast`
        );
        env.pnp.exitToSolo();

        // Second attempt retries _pools fetch (failed promise was evicted from poolCache) and succeeds
        env.toasts.length = 0;
        await submitSetupForm(env.document, env.pnp, adapter, 'champions-league');
        assert.strictEqual(
          poolAttempt,
          2,
          `Failed pool (${failMode}) must be evicted from poolCache so retry re-fetches`
        );
        assert.ok(lastData && lastData.steps && lastData.steps[0]);
        assert.deepStrictEqual(toPlain(lastData.steps[0].valid_id_deltas), [3140]);
        assert.strictEqual(lastData.steps[0].valid_players_pool, undefined);
        env.pnp.exitToSolo();
      }
    }

    // 16e. buildShareOptions omits redundant league=<slug> on promoted league pages matching data-league-slug
    {
      const promotedEnv = createTestEnv({
        pathname: '/leagues/champions-league/player-chain/',
        search: '?mode=pass-and-play&league=champions-league',
        leagueSlug: 'champions-league',
        leagueModeActive: {
          slug: 'champions-league',
          gameId: 'player_chain',
          leagueName: 'Champions League',
          index: 0,
          total: 45,
          puzzleNum: 1,
          puzzleId: 'ronaldo-1',
        },
      });
      const adapter = {
        gameId: 'player_chain',
        initialLives: 5,
        getPuzzleNum: () => 1,
        resetBoardForMatch() {},
        exitToSolo() {},
      };

      promotedEnv.pnp.startMatch(adapter, { p1Name: 'Alex', p2Name: 'Sam', livesPerPlayer: 5 });
      const samePackShare = promotedEnv.pnp.buildShareOptions();
      assert.strictEqual(
        samePackShare.url,
        'https://playmaker.best/leagues/champions-league/player-chain/?mode=pass-and-play',
        'Promoted league page must omit redundant league query param matching data-league-slug'
      );
      promotedEnv.pnp.exitToSolo();

      // Switching to a different pack on the promoted league page MUST still include league=<other>
      promotedEnv.pnp.startMatch(adapter, {
        p1Name: 'Alex',
        p2Name: 'Sam',
        livesPerPlayer: 5,
        packSlug: 'premier-league',
      });
      const differentPackShare = promotedEnv.pnp.buildShareOptions();
      assert.strictEqual(
        differentPackShare.url,
        'https://playmaker.best/leagues/champions-league/player-chain/?mode=pass-and-play&league=premier-league',
        'Promoted league page must keep league query param when playing a different pack'
      );
      promotedEnv.pnp.exitToSolo();

      // Generic game page (no data-league-slug) MUST include league=<slug>
      const genericEnv = createTestEnv({
        pathname: '/games/player_chain.html',
      });
      genericEnv.pnp.startMatch(adapter, {
        p1Name: 'Alex',
        p2Name: 'Sam',
        livesPerPlayer: 5,
        packSlug: 'champions-league',
      });
      const genericShare = genericEnv.pnp.buildShareOptions();
      assert.strictEqual(
        genericShare.url,
        'https://playmaker.best/games/player_chain.html?mode=pass-and-play&league=champions-league',
        'Generic game page must keep league query param in shared URL'
      );
      genericEnv.pnp.exitToSolo();

      // Daily game page with stale ?league= MUST strip league on startMatch (empty or whitespace-only packSlug) and rematch to Current Puzzle
      const staleDailyEnv = createTestEnv({
        pathname: '/games/player_chain.html',
        search: '?league=champions-league&date=2026-04-01',
      });
      staleDailyEnv.pnp.startMatch(adapter, {
        p1Name: 'Alex',
        p2Name: 'Sam',
        livesPerPlayer: 5,
        packSlug: '',
      });
      const staleDailyStartShare = staleDailyEnv.pnp.buildShareOptions();
      assert.strictEqual(
        staleDailyStartShare.url,
        'https://playmaker.best/games/player_chain.html?date=2026-04-01&mode=pass-and-play',
        'Daily page startMatch on Current Puzzle must strip stale league query param while keeping other params'
      );
      staleDailyEnv.pnp.exitToSolo();

      staleDailyEnv.pnp.startMatch(adapter, {
        p1Name: 'Alex',
        p2Name: 'Sam',
        livesPerPlayer: 5,
        packSlug: '   ',
      });
      const staleDailyWhitespaceShare = staleDailyEnv.pnp.buildShareOptions();
      assert.strictEqual(
        staleDailyWhitespaceShare.url,
        'https://playmaker.best/games/player_chain.html?date=2026-04-01&mode=pass-and-play',
        'Daily page startMatch with whitespace-only packSlug must strip stale league query param'
      );
      staleDailyEnv.pnp.exitToSolo();

      staleDailyEnv.pnp.startMatch(adapter, {
        p1Name: 'Alex',
        p2Name: 'Sam',
        livesPerPlayer: 5,
        packSlug: 'champions-league',
      });
      await staleDailyEnv.pnp.rematch(null, { packSlug: '' });
      const staleDailyRematchShare = staleDailyEnv.pnp.buildShareOptions();
      assert.strictEqual(
        staleDailyRematchShare.url,
        'https://playmaker.best/games/player_chain.html?date=2026-04-01&mode=pass-and-play',
        'Daily page rematch to Current Puzzle must strip stale league query param'
      );
      staleDailyEnv.pnp.exitToSolo();

      // Promoted league page with stale foreign ?league= and empty packSlug MUST strip stale foreign league param
      const stalePromotedEnv = createTestEnv({
        pathname: '/leagues/champions-league/player-chain/',
        search: '?mode=pass-and-play&league=premier-league',
        leagueSlug: 'champions-league',
      });
      stalePromotedEnv.pnp.startMatch(adapter, {
        p1Name: 'Alex',
        p2Name: 'Sam',
        livesPerPlayer: 5,
        packSlug: '',
      });
      const stalePromotedShare = stalePromotedEnv.pnp.buildShareOptions();
      assert.strictEqual(
        stalePromotedShare.url,
        'https://playmaker.best/leagues/champions-league/player-chain/?mode=pass-and-play',
        'Promoted league page with empty packSlug must strip stale foreign league query param'
      );
      stalePromotedEnv.pnp.exitToSolo();
    }
  }

  // 17. Offline rematch error recovery: HTTP 503 & rejected fetch across same-pack, wrap-around, pack-switch, cached-chunk fallback, and EN/ES
  for (const lang of ['en', 'es']) {
    const expectedRematchLabel =
      lang === 'es' ? 'Revancha (Siguiente Reto)' : 'Rematch (Next Puzzle)';
    const expectedErrToast =
      lang === 'es'
        ? 'No se pudo cargar el Pack de Liga. Usando el reto actual.'
        : 'Could not load League Pack. Using current puzzle.';
    const expectedNoMoreToast =
      lang === 'es'
        ? '¡No quedan retos sin jugar en este pack — empezando de nuevo!'
        : 'No more unplayed puzzles in this pack — starting fresh!';

    // 17a. Same-pack rematch offline: HTTP 503 and rejected fetch (plus index.json 200 -> c0.json 503 partial failure)
    for (const failureMode of ['503', 'reject', 'chunk-503']) {
      let offline = false;
      const env = createTestEnv({
        lang,
        fetch: async (url) => {
          if (offline) {
            if (failureMode === 'reject') {
              throw new TypeError('Failed to fetch');
            }
            if (failureMode === 'chunk-503' && url.includes('/index.json')) {
              return { ok: true, json: async () => ({ count: 3, chunk_size: 10, version: 'v1' }) };
            }
            return { ok: false, status: 503 };
          }
          return { ok: false, status: 404 };
        },
      });

      let resetCalls = 0;
      let lastResetData = 'unset';
      const adapter = {
        gameId: 'this_and_that',
        initialLives: 2,
        getPuzzleNum: () => 1,
        resetBoardForMatch(newData) {
          resetCalls++;
          lastResetData = newData;
        },
      };

      env.pnp.startMatch(adapter, {
        p1Name: 'Alex',
        p2Name: 'Sam',
        packSlug: 'premier-league',
        loadedPuzzle: {
          puzzleData: {
            statement_a: 'Played for Arsenal',
            statement_b: 'Played for Chelsea',
            answer_names: ['Ashley Cole'],
          },
          meta: {
            puzzleNum: 1,
            puzzleId: 'pl-tat-1',
            packSlug: 'premier-league',
            packIndex: 0,
            packCount: 3,
            label: 'Premier League Pack · Puzzle #1',
          },
        },
      });

      env.pnp.onMatchEnd({ reason: 'manual_end' });
      const rematchBtn = createFakeElement('button');
      rematchBtn.id = 'fa-pnp-rematch-btn';
      rematchBtn.textContent = expectedRematchLabel;

      offline = true;
      await env.pnp.rematch(rematchBtn);

      assert.strictEqual(
        rematchBtn.disabled,
        false,
        `[${lang}/${failureMode}] rematch button must re-enable after offline failure`
      );
      assert.strictEqual(
        rematchBtn.textContent,
        expectedRematchLabel,
        `[${lang}/${failureMode}] rematch button must restore localized label`
      );
      const errToasts = env.toasts.filter((item) => item.msg === expectedErrToast);
      assert.strictEqual(
        errToasts.length,
        1,
        `[${lang}/${failureMode}] must show localized packLoadErr toast once`
      );
      assert.strictEqual(
        env.pnp.getState().playedKeys.has('league:premier-league:1'),
        false,
        `[${lang}/${failureMode}] failed candidate index must stay out of playedKeys`
      );
      assert.strictEqual(
        env.pnp.getState().playedKeys.has('league:premier-league:0'),
        true,
        `[${lang}/${failureMode}] already-played index must remain in playedKeys`
      );
      assert.strictEqual(resetCalls, 2, `[${lang}/${failureMode}] must reset board for rematch`);
      assert.strictEqual(
        lastResetData,
        null,
        `[${lang}/${failureMode}] without cached chunk, must fall back to current puzzle (null)`
      );

      // Direct pnp.rematch() without btnEl must also recover cleanly
      await env.pnp.rematch();
      assert.strictEqual(
        resetCalls,
        3,
        `[${lang}/${failureMode}] omitted btnEl rematch must recover`
      );
      assert.strictEqual(
        env.getLsWrites(),
        0,
        'Offline rematch recovery must never write localStorage'
      );
      env.pnp.exitToSolo();
    }

    // 17b. Cached-chunk fallback when next chunk (c1.json) returns HTTP 503
    {
      let blockChunk1 = false;
      const env = createTestEnv({
        lang,
        fetch: async (url) => {
          if (url.includes('league-packs/premier-league/this_and_that/index.json')) {
            return {
              ok: true,
              json: async () => ({ count: 4, chunk_size: 2, version: 'v1' }),
            };
          }
          if (url.includes('league-packs/premier-league/this_and_that/c0.json')) {
            return {
              ok: true,
              json: async () => ({
                puzzles: [
                  {
                    id: 'pl-1',
                    puzzle_num: 1,
                    data: { statement_a: 'Cached P1', statement_b: 'B1', answer_names: ['P1'] },
                  },
                  {
                    id: 'pl-2',
                    puzzle_num: 2,
                    data: { statement_a: 'Cached P2', statement_b: 'B2', answer_names: ['P2'] },
                  },
                ],
              }),
            };
          }
          if (url.includes('league-packs/premier-league/this_and_that/c1.json')) {
            if (blockChunk1) return { ok: false, status: 503 };
            return {
              ok: true,
              json: async () => ({
                puzzles: [
                  {
                    id: 'pl-3',
                    puzzle_num: 3,
                    data: { statement_a: 'Chunk1 P3', statement_b: 'B3', answer_names: ['P3'] },
                  },
                  {
                    id: 'pl-4',
                    puzzle_num: 4,
                    data: { statement_a: 'Chunk1 P4', statement_b: 'B4', answer_names: ['P4'] },
                  },
                ],
              }),
            };
          }
          return { ok: false, status: 404 };
        },
      });

      let lastResetData = null;
      let lastResetMeta = null;
      const adapter = {
        gameId: 'this_and_that',
        initialLives: 2,
        getPuzzleNum: () => 1,
        resetBoardForMatch(newData, meta) {
          lastResetData = newData;
          lastResetMeta = meta;
        },
      };

      // Start on index 0, rematch online to populate packCache c0.json (moves to index 1)
      env.pnp.startMatch(adapter, {
        p1Name: 'Alex',
        p2Name: 'Sam',
        packSlug: 'premier-league',
        loadedPuzzle: {
          puzzleData: { statement_a: 'Cached P1', statement_b: 'B1', answer_names: ['P1'] },
          meta: {
            puzzleNum: 1,
            puzzleId: 'pl-1',
            packSlug: 'premier-league',
            packIndex: 0,
            packCount: 4,
            label: 'Premier League Pack · Puzzle #1',
          },
        },
      });
      await env.pnp.rematch(); // Loads index 1 from c0.json (caches manifest + c0.json)
      assert.strictEqual(lastResetMeta.puzzleId, 'pl-2');

      // Now go offline for c1.json (index 2)
      blockChunk1 = true;
      const rematchBtn = createFakeElement('button');
      rematchBtn.id = 'fa-pnp-rematch-btn';
      rematchBtn.textContent = expectedRematchLabel;

      await env.pnp.rematch(rematchBtn);
      assert.strictEqual(rematchBtn.disabled, false);
      assert.strictEqual(rematchBtn.textContent, expectedRematchLabel);
      assert.strictEqual(
        env.toasts.filter((item) => item.msg === expectedErrToast).length,
        1,
        `[${lang}] cached-chunk fallback must emit packLoadErr toast`
      );
      assert.strictEqual(
        env.pnp.getState().playedKeys.has('league:premier-league:2'),
        false,
        `[${lang}] failed index 2 must not be marked as played`
      );
      assert.ok(
        lastResetData && lastResetData.statement_a === 'Cached P1',
        `[${lang}] must fall back to already-cached puzzle from c0.json`
      );
      assert.strictEqual(lastResetMeta.puzzleId, 'pl-1');
      env.pnp.exitToSolo();
    }

    // 17c. Wrap-around rematch offline: playedKeys must NOT be cleared and noMorePuzzles must NOT fire
    {
      let blockWrap = false;
      const env = createTestEnv({
        lang,
        fetch: async () => {
          if (blockWrap) return { ok: false, status: 503 };
          return { ok: false, status: 404 };
        },
      });

      const adapter = {
        gameId: 'this_and_that',
        initialLives: 2,
        getPuzzleNum: () => 1,
        resetBoardForMatch() {},
      };

      env.pnp.startMatch(adapter, {
        p1Name: 'Alex',
        p2Name: 'Sam',
        packSlug: 'la-liga',
        loadedPuzzle: {
          puzzleData: { statement_a: 'Only puzzle', statement_b: 'B', answer_names: ['X'] },
          meta: {
            puzzleNum: 1,
            puzzleId: 'll-1',
            packSlug: 'la-liga',
            packIndex: 0,
            packCount: 1,
            label: 'La Liga Pack · Puzzle #1',
          },
        },
      });
      // packCount is 1 and index 0 is already in playedKeys -> next rematch triggers wrap-around
      blockWrap = true;
      const rematchBtn = createFakeElement('button');
      rematchBtn.id = 'fa-pnp-rematch-btn';
      rematchBtn.textContent = expectedRematchLabel;

      await env.pnp.rematch(rematchBtn);
      assert.strictEqual(rematchBtn.disabled, false);
      assert.strictEqual(rematchBtn.textContent, expectedRematchLabel);
      assert.strictEqual(
        env.pnp.getState().playedKeys.has('league:la-liga:0'),
        true,
        `[${lang}] wrap-around failure must NOT clear playedKeys`
      );
      assert.strictEqual(
        env.toasts.some((item) => item.msg === expectedNoMoreToast),
        false,
        `[${lang}] wrap-around failure must NOT show noMorePuzzles toast`
      );
      assert.strictEqual(
        env.toasts.filter((item) => item.msg === expectedErrToast).length,
        1,
        `[${lang}] wrap-around failure must show packLoadErr toast once`
      );
      env.pnp.exitToSolo();
    }

    // 17d. Pack-switch rematch offline (both target pack and current pack fail): single packLoadErr toast, no duplicate
    {
      const env = createTestEnv({
        lang,
        fetch: async () => ({ ok: false, status: 503 }),
      });

      const adapter = {
        gameId: 'this_and_that',
        initialLives: 2,
        getPuzzleNum: () => 1,
        resetBoardForMatch() {},
      };

      env.pnp.startMatch(adapter, {
        p1Name: 'Alex',
        p2Name: 'Sam',
        packSlug: 'champions-league',
        loadedPuzzle: {
          puzzleData: { statement_a: 'CL P1', statement_b: 'B', answer_names: ['X'] },
          meta: {
            puzzleNum: 1,
            puzzleId: 'cl-1',
            packSlug: 'champions-league',
            packIndex: 0,
            packCount: 5,
            label: 'Champions League Pack · Puzzle #1',
          },
        },
      });

      const rematchBtn = createFakeElement('button');
      rematchBtn.id = 'fa-pnp-rematch-btn';
      rematchBtn.textContent = expectedRematchLabel;

      await env.pnp.rematch(rematchBtn, { packSlug: 'premier-league' });
      assert.strictEqual(rematchBtn.disabled, false);
      assert.strictEqual(rematchBtn.textContent, expectedRematchLabel);
      assert.strictEqual(
        env.toasts.filter((item) => item.msg === expectedErrToast).length,
        1,
        `[${lang}] pack-switch + fallback failure must emit packLoadErr toast only once (no duplicate)`
      );
      assert.strictEqual(
        env.pnp.getState().packSlug,
        'champions-league',
        `[${lang}] failed pack switch must keep original packSlug`
      );
      assert.strictEqual(
        env.pnp.getState().playedKeys.has('league:champions-league:1'),
        false,
        `[${lang}] failed fallback index must stay out of playedKeys`
      );
      env.pnp.exitToSolo();
    }
  }

  // ── 18. Focus handoff on match start, rematch, and setup cancel (WCAG 2.2 SC 2.4.3) ──
  {
    function createFocusEnv({
      withGuessInput = true,
      withArenaBtn = false,
      withMainBtn = false,
      guessDisabled = false,
    } = {}) {
      const env = createTestEnv({ lang: 'en' });
      let activeEl = null;
      const focusLog = [];
      const dialogCalls = { open: [], close: [] };

      const trackFocus = (el) => {
        el.isConnected = true;
        el.focus = () => {
          activeEl = el;
          focusLog.push(el);
        };
        return el;
      };

      const main = env.document.querySelector('main');
      const guessPanel = env.document.querySelector('#fa-guess-panel');

      // Recursive querySelectorAll for input/button matching on fake elements
      function attachQuerySelectorAll(root) {
        root.querySelectorAll = (sel) => {
          const out = [];
          const wantInput = sel.includes('input');
          const wantButton = sel.includes('button');
          const walk = (node) => {
            for (const ch of node.children || []) {
              const tag = (ch.tagName || '').toUpperCase();
              const isHiddenInput =
                tag === 'INPUT' && (ch.type === 'hidden' || ch.getAttribute('type') === 'hidden');
              if (
                (wantInput && tag === 'INPUT' && !isHiddenInput) ||
                (wantButton && tag === 'BUTTON')
              ) {
                out.push(ch);
              }
              walk(ch);
            }
          };
          walk(root);
          return out;
        };
        root.contains = (target) => {
          let cur = target;
          while (cur) {
            if (cur === root) return true;
            cur = cur.parentNode;
          }
          return false;
        };
      }
      attachQuerySelectorAll(main);

      const livesBar = createFakeElement('div');
      livesBar.id = 'fa-lives-bar';
      const triggerBtn = trackFocus(createFakeElement('button'));
      triggerBtn.id = 'pnp-trigger-btn';
      livesBar.appendChild(triggerBtn);
      main.insertBefore(livesBar, guessPanel);

      let guessInput = null;
      if (withGuessInput) {
        guessInput = trackFocus(createFakeElement('input'));
        guessInput.id = 'guess-input';
        guessInput.disabled = guessDisabled;
        guessPanel.appendChild(guessInput);
      }

      let arenaBtn = null;
      if (withArenaBtn) {
        const arena = createFakeElement('section');
        arena.id = 'arena-section';
        attachQuerySelectorAll(arena);
        arenaBtn = trackFocus(createFakeElement('button'));
        arenaBtn.id = 'btn-more';
        arena.appendChild(arenaBtn);
        main.appendChild(arena);
      }

      let mainBtn = null;
      if (withMainBtn) {
        mainBtn = trackFocus(createFakeElement('button'));
        mainBtn.id = 'play-action-btn';
        main.appendChild(mainBtn);
      }

      // Hook createElement so dynamically created HUD / modal elements track focus & contains
      const origCreate = env.document.createElement;
      env.document.createElement = (tag) => {
        const el = trackFocus(origCreate(tag));
        attachQuerySelectorAll(el);
        return el;
      };

      Object.defineProperty(env.document, 'activeElement', {
        get: () => activeEl,
        set: (v) => {
          activeEl = v;
        },
        configurable: true,
      });

      env.window.FootyUI.FootyDialog = {
        open(el, opts) {
          dialogCalls.open.push({ el, opts });
          opts?.initialFocus?.focus?.();
        },
        close(el, opts) {
          dialogCalls.close.push({ el, opts });
          const openEntry = dialogCalls.open.findLast((o) => o.el === el);
          if (opts?.restoreFocus !== false && openEntry?.opts?.triggerEl) {
            openEntry.opts.triggerEl.focus();
          }
          return true;
        },
      };

      const adapter = {
        gameId: withArenaBtn ? 'more_or_less' : 'top_transfers',
        initialLives: 3,
        getPuzzleNum: () => 1,
        resetBoardForMatch() {},
      };

      return {
        env,
        adapter,
        triggerBtn,
        guessInput,
        arenaBtn,
        mainBtn,
        dialogCalls,
        focusLog,
        getActive: () => activeEl,
      };
    }

    // 18a. Submitting setup form suppresses trigger focus restore and focuses #guess-input
    {
      const ctx = createFocusEnv({ withGuessInput: true });
      ctx.triggerBtn.focus();
      ctx.env.pnp.openSetup(ctx.adapter);

      const modal = ctx.env.document.getElementById('fa-pnp-setup-modal');
      assert(modal, 'setup modal should be mounted');
      // Wire minimal setup form & inputs inside fake DOM
      const form = createFakeElement('form');
      form.id = 'fa-pnp-setup-form';
      modal.appendChild(form);
      // Re-open with form pre-attached via innerHTML hook? Better: directly test startMatch & closeSetupModal via form submit
      // Because createFakeElement doesn't parse innerHTML, test startMatch directly AND test FootyDialog.close opts via openSetup with innerHTML parser
      ctx.env.pnp.startMatch(ctx.adapter, { p1Name: 'A', p2Name: 'B' });
      assert.strictEqual(
        ctx.getActive(),
        ctx.guessInput,
        'startMatch must focus #guess-input when present and enabled'
      );
      ctx.env.pnp.exitToSolo();
    }

    // 18b. When #guess-input is absent (e.g., More or Less), startMatch focuses first visible non-HUD control in #arena-section
    {
      const ctx = createFocusEnv({ withGuessInput: false, withArenaBtn: true });
      ctx.env.pnp.startMatch(ctx.adapter, { p1Name: 'A', p2Name: 'B' });
      assert.strictEqual(
        ctx.getActive(),
        ctx.arenaBtn,
        'startMatch must focus #btn-more inside #arena-section when #guess-input is absent'
      );
      ctx.env.pnp.exitToSolo();
    }

    // 18c. When #guess-input is disabled and no #arena-section exists, startMatch focuses first visible enabled control in <main> outside #fa-pnp-hud
    {
      const ctx = createFocusEnv({ withGuessInput: true, guessDisabled: true, withMainBtn: true });
      ctx.env.pnp.startMatch(ctx.adapter, { p1Name: 'A', p2Name: 'B' });
      assert.strictEqual(
        ctx.getActive(),
        ctx.mainBtn,
        'startMatch must skip disabled #guess-input and hidden #fa-lives-bar trigger to focus first visible non-HUD control in <main>'
      );
      ctx.env.pnp.exitToSolo();
    }

    // 18d. When no visible enabled gameplay control exists, startMatch sets tabindex="-1" on #fa-pnp-hud and focuses it
    {
      const ctx = createFocusEnv({
        withGuessInput: false,
        withArenaBtn: false,
        withMainBtn: false,
      });
      ctx.env.pnp.startMatch(ctx.adapter, { p1Name: 'A', p2Name: 'B' });
      const hud = ctx.env.document.getElementById('fa-pnp-hud');
      assert(hud, '#fa-pnp-hud should exist');
      assert.strictEqual(
        hud.getAttribute('tabindex'),
        '-1',
        'Fallback to #fa-pnp-hud must set tabindex="-1"'
      );
      assert.strictEqual(
        ctx.getActive(),
        hud,
        'startMatch must fall back to focusing #fa-pnp-hud when no gameplay control is focusable'
      );
      ctx.env.pnp.exitToSolo();
    }

    // 18e. Setup form submit passes { restoreFocus: false } to FootyDialog.close, while Cancel restores trigger focus
    {
      const ctx = createFocusEnv({ withGuessInput: true });
      const origCreate = ctx.env.document.createElement;
      ctx.env.document.createElement = (tag) => {
        const el = origCreate(tag);
        let rawHtml = '';
        Object.defineProperty(el, 'innerHTML', {
          get: () => rawHtml,
          set: (val) => {
            rawHtml = String(val);
            el.children.length = 0;
            const idRe = /<(form|button|input|select)\b[^>]*\bid="([^"]+)"[^>]*>/gi;
            let m;
            while ((m = idRe.exec(rawHtml)) !== null) {
              const child = origCreate(m[1]);
              child.id = m[2];
              el.appendChild(child);
            }
          },
        });
        return el;
      };

      // Cancel flow: focus must return to #pnp-trigger-btn
      ctx.triggerBtn.focus();
      ctx.env.pnp.openSetup(ctx.adapter);
      const cancelBtn = ctx.env.document.getElementById('fa-pnp-cancel-btn');
      assert(cancelBtn, 'cancel button should exist in setup modal');
      cancelBtn.click();
      assert.strictEqual(
        ctx.dialogCalls.close.at(-1)?.opts?.restoreFocus,
        undefined,
        'Cancel must NOT pass restoreFocus: false to FootyDialog.close'
      );
      assert.strictEqual(
        ctx.getActive(),
        ctx.triggerBtn,
        'Cancelling setup modal must restore focus to #pnp-trigger-btn'
      );

      // Submit flow: restoreFocus: false passed and focus lands on #guess-input
      ctx.triggerBtn.focus();
      ctx.env.pnp.openSetup(ctx.adapter);
      const setupForm = ctx.env.document.getElementById('fa-pnp-setup-form');
      assert(setupForm, 'setup form should exist in setup modal');
      for (const fn of setupForm.listeners.submit || []) {
        await fn({ preventDefault() {} });
      }
      assert.strictEqual(
        ctx.dialogCalls.close.at(-1)?.opts?.restoreFocus,
        false,
        'Submitting setup form must pass { restoreFocus: false } to FootyDialog.close'
      );
      assert.strictEqual(
        ctx.getActive(),
        ctx.guessInput,
        'Submitting setup form must move focus directly to #guess-input'
      );

      // Rematch flow: result modal closes with { restoreFocus: false } and focuses #guess-input
      const resultModal = origCreate('div');
      resultModal.id = 'fa-pnp-result-modal';
      ctx.env.document.body.appendChild(resultModal);
      ctx.env.window.FootyUI.FootyDialog.open(resultModal, { triggerEl: ctx.triggerBtn });
      await ctx.env.pnp.rematch(null);
      assert.strictEqual(
        ctx.dialogCalls.close.at(-1)?.opts?.restoreFocus,
        false,
        'rematch() must pass { restoreFocus: false } when closing result modal'
      );
      assert.strictEqual(
        ctx.getActive(),
        ctx.guessInput,
        'rematch() must focus active game control (#guess-input)'
      );
      ctx.env.pnp.exitToSolo();
    }
  }

  // 19. Post-match HUD #fa-pnp-end-btn morphs to View Results / Ver Resultados, reopens modal without double-counting, and resets on rematch
  for (const { lang, endLabel, viewLabel } of [
    { lang: 'en', endLabel: 'End Match', viewLabel: 'View Results' },
    { lang: 'es', endLabel: 'Terminar', viewLabel: 'Ver Resultados' },
  ]) {
    const env = createTestEnv({ lang });
    const { pnp, kit, document, trackedEvents, getLsWrites } = env;

    // Pre-mount #fa-pnp-hud with child nodes (with _faMounted unset so initial mount wires click handlers)
    const hud = createFakeElement('section');
    hud.id = 'fa-pnp-hud';
    const mountChildren = {};
    [
      'fa-pnp-pack-label',
      'fa-pnp-series-slot',
      'fa-pnp-end-btn',
      'fa-pnp-exit-btn',
      'fa-pnp-tile-0',
      'fa-pnp-tile-1',
      'fa-pnp-turn-0',
      'fa-pnp-turn-1',
      'fa-pnp-timer-slot-0',
      'fa-pnp-timer-slot-1',
      'fa-pnp-score-0',
      'fa-pnp-score-1',
      'fa-pnp-name-0',
      'fa-pnp-name-1',
      'fa-pnp-hint-slot-0',
      'fa-pnp-hint-slot-1',
      'fa-pnp-hearts-slot-0',
      'fa-pnp-hearts-slot-1',
    ].forEach((id) => {
      const node = createFakeElement(id.includes('btn') ? 'button' : 'span');
      node.id = id;
      mountChildren[id] = node;
      hud.appendChild(node);
    });
    document.body.appendChild(hud);

    // Inactive guard: reopenResultModal() must be a no-op before a match starts
    assert.strictEqual(
      pnp.reopenResultModal(),
      null,
      `[${lang}] reopenResultModal() must return null when no match is active`
    );

    const adapter = {
      gameId: 'this_and_that',
      initialLives: 2,
      getPuzzleNum: () => 10,
      resetBoardForMatch() {},
      exitToSolo() {},
    };

    pnp.startMatch(adapter, { p1Name: 'Alex', p2Name: 'Sam', livesPerPlayer: 2 });

    // Initial mount template must render active-match End Match / Terminar state
    assert.ok(
      hud.innerHTML.includes(`data-pnp-action="end-match">${endLabel}</button>`),
      `[${lang}] initial HUD template must render ${endLabel} with data-pnp-action="end-match"`
    );
    assert.ok(
      !hud.innerHTML.includes('is-view-results'),
      `[${lang}] active match HUD must not apply is-view-results class`
    );
    assert.strictEqual(
      pnp.reopenResultModal(),
      null,
      `[${lang}] reopenResultModal() must return null while match is still active`
    );

    // Score 1 point for Alex so winner is deterministic (Alex 1 - 0 Sam)
    kit.onGuessResult({ isCorrect: true, points: 1, slotIds: [0], guess: 'Ronaldo' });

    const endBtn = mountChildren['fa-pnp-end-btn'];
    assert.strictEqual(
      endBtn.textContent,
      endLabel,
      `[${lang}] incremental update during active match must keep ${endLabel}`
    );
    assert.strictEqual(endBtn.getAttribute('data-pnp-action'), 'end-match');
    assert.strictEqual(endBtn.classList.contains('is-view-results'), false);

    // Clicking #fa-pnp-end-btn during active match triggers manual match end
    endBtn.click();
    assert.strictEqual(pnp.getState().ended, true);
    assert.strictEqual(
      endBtn.textContent,
      viewLabel,
      `[${lang}] #fa-pnp-end-btn must switch to ${viewLabel} immediately on match end`
    );
    assert.strictEqual(endBtn.getAttribute('data-pnp-action'), 'view-results');
    assert.strictEqual(endBtn.classList.contains('is-view-results'), true);
    assert.ok(
      endBtn.className.includes('is-view-results'),
      `[${lang}] #fa-pnp-end-btn className must include is-view-results`
    );

    const firstModal = document.getElementById('fa-pnp-result-modal');
    assert.ok(firstModal, `[${lang}] match end must open #fa-pnp-result-modal`);
    const firstModalHtml = firstModal.innerHTML;
    const seriesAfterEnd = JSON.parse(JSON.stringify(pnp.getState().series));
    assert.deepStrictEqual(seriesAfterEnd, { p1Wins: 1, p2Wins: 0, draws: 0 });
    assert.strictEqual(
      trackedEvents.filter((e) => e.name === 'pass_and_play_complete').length,
      1,
      `[${lang}] match end must emit pass_and_play_complete once`
    );

    // Dismiss #fa-pnp-result-modal via backdrop click
    (firstModal.listeners.click || []).forEach((fn) => fn({ target: firstModal }));
    assert.strictEqual(
      document.getElementById('fa-pnp-result-modal'),
      null,
      `[${lang}] backdrop click must dismiss #fa-pnp-result-modal`
    );

    // Clicking #fa-pnp-end-btn after match end reopens modal without double-counting series or analytics
    endBtn.click();
    const reopenedModal = document.getElementById('fa-pnp-result-modal');
    assert.ok(reopenedModal, `[${lang}] clicking ${viewLabel} must reopen #fa-pnp-result-modal`);
    assert.strictEqual(
      reopenedModal.innerHTML,
      firstModalHtml,
      `[${lang}] reopened result modal must preserve identical scores and series markup`
    );
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(pnp.getState().series)),
      seriesAfterEnd,
      `[${lang}] reopening result modal must not mutate matchState.series`
    );
    assert.strictEqual(
      trackedEvents.filter((e) => e.name === 'pass_and_play_complete').length,
      1,
      `[${lang}] reopening result modal must not emit a duplicate pass_and_play_complete event`
    );

    // Starting a rematch resets #fa-pnp-end-btn back to End Match / Terminar and restores manual end behavior
    await pnp.rematch();
    assert.strictEqual(pnp.getState().ended, false);
    assert.strictEqual(
      endBtn.textContent,
      endLabel,
      `[${lang}] rematch must revert #fa-pnp-end-btn label to ${endLabel}`
    );
    assert.strictEqual(endBtn.getAttribute('data-pnp-action'), 'end-match');
    assert.strictEqual(endBtn.classList.contains('is-view-results'), false);
    assert.strictEqual(
      pnp.reopenResultModal(),
      null,
      `[${lang}] reopenResultModal() must return null after rematch resets matchState.ended`
    );

    // Clicking #fa-pnp-end-btn in round 2 ends round 2 manually (draw -> 1-0 with 1D)
    endBtn.click();
    assert.strictEqual(pnp.getState().ended, true);
    assert.strictEqual(endBtn.textContent, viewLabel);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(pnp.getState().series)), {
      p1Wins: 1,
      p2Wins: 0,
      draws: 1,
    });
    assert.strictEqual(
      trackedEvents.filter((e) => e.name === 'pass_and_play_complete').length,
      2,
      `[${lang}] manual end in round 2 must emit a second pass_and_play_complete event`
    );

    pnp.exitToSolo();
    assert.strictEqual(pnp.reopenResultModal(), null);
    assert.strictEqual(getLsWrites(), 0, `[${lang}] must never write to localStorage`);
  }

  // 19. Pass & Play v2 full telemetry coverage
  {
    // 19a. pass_and_play_start emits shot_clock_seconds (both 0 and configured value),
    //      onTurnTimeout emits pass_and_play_turn_timeout with remaining lives,
    //      and pass_and_play_complete emits tie_breaker and round_number without PII.
    const env = createTestEnv({ pathname: '/games/this_and_that.html' });
    const adapter = {
      gameId: 'this_and_that',
      accentColor: '#c084fc',
      defaultLives: 2,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => 12,
      resetBoardForMatch() {},
      exitToSolo() {},
    };

    // Match with shot clock disabled -> shot_clock_seconds: 0
    env.pnp.startMatch(adapter, {
      p1Name: 'SecretAlice',
      p2Name: 'SecretBob',
      livesPerPlayer: 2,
      shotClockSeconds: 0,
    });
    const startOff = env.trackedEvents.find((e) => e.name === 'pass_and_play_start');
    assert.ok(startOff, 'pass_and_play_start must be emitted when shot clock is off');
    assert.strictEqual(startOff.params.shot_clock_seconds, 0);
    assert.strictEqual(startOff.params.game_id, 'this_and_that');
    assert.strictEqual(startOff.params.league_pack, 'current');
    assert.strictEqual(startOff.params.lives_per_player, 2);
    env.pnp.exitToSolo();

    // Match with 15s shot clock and league pack
    env.trackedEvents.length = 0;
    env.pnp.startMatch(adapter, {
      p1Name: 'SecretAlice',
      p2Name: 'SecretBob',
      livesPerPlayer: 2,
      shotClockSeconds: 15,
      packSlug: 'champions-league',
      loadedPuzzle: {
        puzzleData: { statement_a: 'A', statement_b: 'B', answer_names: ['X'] },
        meta: {
          puzzleNum: 1,
          puzzleId: 'cl-1',
          packSlug: 'champions-league',
          packIndex: 0,
          packCount: 2,
          label: 'Champions League · #1',
        },
      },
    });
    const startOn = env.trackedEvents.find((e) => e.name === 'pass_and_play_start');
    assert.ok(startOn, 'pass_and_play_start must be emitted when shot clock is enabled');
    assert.strictEqual(startOn.params.shot_clock_seconds, 15);
    assert.strictEqual(startOn.params.league_pack, 'champions-league');

    // Expire P1's first turn (15s) -> P1 drops from 2 lives to 1 and emits pass_and_play_turn_timeout
    env.tickSeconds(15);
    const timeouts1 = env.trackedEvents.filter((e) => e.name === 'pass_and_play_turn_timeout');
    assert.strictEqual(timeouts1.length, 1, 'onTurnTimeout must emit pass_and_play_turn_timeout');
    assert.deepStrictEqual(
      { ...timeouts1[0].params },
      {
        game_id: 'this_and_that',
        league_pack: 'champions-league',
        round_number: 1,
        shot_clock_seconds: 15,
        lives: 1,
      }
    );

    // P2 scores 1 (now P2 leads 1-0, lives 2 vs 1), then P1 scores 1 (tied 1-1, P2 leads on lives 2 vs 1)
    env.pnp.onGuessResult({ isCorrect: true, slotKey: 's1' });
    env.pnp.onGuessResult({ isCorrect: true, slotKey: 's2' });
    // End board -> tie on score (1-1), broken by lives (P2 has 2, P1 has 1)
    env.pnp.onMatchEnd({ reason: 'board_complete' });
    const complete1 = env.trackedEvents.find((e) => e.name === 'pass_and_play_complete');
    assert.ok(complete1, 'pass_and_play_complete must be emitted');
    assert.strictEqual(complete1.params.winner, 'player_2');
    assert.strictEqual(complete1.params.tie_breaker, 'lives');
    assert.strictEqual(complete1.params.round_number, 1);

    // Rematch -> round 2, then test #fa-pnp-switch-game-btn emits pass_and_play_switch_game
    // with useBeacon: true BEFORE global.location.assign(targetUrl)
    const modalEls = {};
    const origAppend = env.document.body.appendChild.bind(env.document.body);
    const origGetById = env.document.getElementById.bind(env.document);
    env.document.body.appendChild = (child) => {
      const res = origAppend(child);
      if (child && child.id === 'fa-pnp-result-modal') {
        const gameSel = createFakeElement('select');
        gameSel.id = 'fa-pnp-game-select';
        gameSel.value = 'linem_up';
        modalEls['fa-pnp-game-select'] = gameSel;

        const packSel = createFakeElement('select');
        packSel.id = 'fa-pnp-result-pack-select';
        packSel.value = 'premier-league';
        modalEls['fa-pnp-result-pack-select'] = packSel;

        const switchBtnEl = createFakeElement('button');
        switchBtnEl.id = 'fa-pnp-switch-game-btn';
        modalEls['fa-pnp-switch-game-btn'] = switchBtnEl;
      }
      return res;
    };
    env.document.getElementById = (id) => modalEls[id] || origGetById(id);

    await env.pnp.rematch();
    // Expire turns until both players lose all lives -> verify final timeout emits lives: 0 before complete
    env.trackedEvents.length = 0;
    env.tickSeconds(15); // P2 -> 1 life
    env.tickSeconds(15); // P1 -> 1 life
    env.tickSeconds(15); // P2 -> 0 lives
    env.tickSeconds(15); // P1 -> 0 lives -> triggers onMatchEnd({ reason: 'timeout' })
    const r2Timeouts = env.trackedEvents.filter((e) => e.name === 'pass_and_play_turn_timeout');
    assert.strictEqual(r2Timeouts.length, 4, 'Every turn timeout must emit an event');
    assert.strictEqual(r2Timeouts[3].params.lives, 0);
    assert.strictEqual(r2Timeouts[3].params.round_number, 2);
    const lastTimeoutIdx = env.trackedEvents.findLastIndex(
      (e) => e.name === 'pass_and_play_turn_timeout'
    );
    const r2CompleteIdx = env.trackedEvents.findIndex((e) => e.name === 'pass_and_play_complete');
    assert.ok(
      lastTimeoutIdx >= 0 && r2CompleteIdx > lastTimeoutIdx,
      'Final pass_and_play_turn_timeout must fire before pass_and_play_complete'
    );
    const complete2 = env.trackedEvents[r2CompleteIdx];
    assert.strictEqual(complete2.params.round_number, 2);
    assert.strictEqual(complete2.params.tie_breaker, 'none');
    assert.strictEqual(complete2.params.reason, 'timeout');

    // Track call order between pass_and_play_switch_game and location.assign
    const callOrder = [];
    const origTrack = env.window.FootyUI.trackEvent;
    env.window.FootyUI.trackEvent = (name, params) => {
      if (name === 'pass_and_play_switch_game') callOrder.push('track');
      return origTrack(name, params);
    };
    const origAssign = env.window.location.assign.bind(env.window.location);
    env.window.location.assign = (u) => {
      callOrder.push('assign');
      return origAssign(u);
    };

    const gameSelect = modalEls['fa-pnp-game-select'];
    const packSelect = modalEls['fa-pnp-result-pack-select'];
    const switchBtn = modalEls['fa-pnp-switch-game-btn'];
    assert.ok(switchBtn, 'Result modal must render #fa-pnp-switch-game-btn');
    gameSelect.value = 'linem_up';
    packSelect.value = 'premier-league';

    switchBtn.click();
    assert.deepStrictEqual(
      callOrder,
      ['track', 'assign'],
      'pass_and_play_switch_game must be tracked BEFORE calling location.assign'
    );
    const switchEvent = env.trackedEvents.find((e) => e.name === 'pass_and_play_switch_game');
    assert.ok(switchEvent, 'Clicking #fa-pnp-switch-game-btn must emit pass_and_play_switch_game');
    assert.deepStrictEqual(
      { ...switchEvent.params },
      {
        from_game: 'this_and_that',
        to_game: 'linem_up',
        league_pack: 'premier-league',
        round_number: 2,
        useBeacon: true,
      }
    );
    assert.ok(
      env.window.location.assignedUrl.includes('linem_up.html'),
      'Navigation target URL must still be assigned'
    );

    // Ensure no player names / PII leaked into any emitted Pass & Play telemetry event
    const serialized = JSON.stringify(env.trackedEvents);
    assert.strictEqual(
      serialized.includes('SecretAlice') || serialized.includes('SecretBob'),
      false,
      'Pass & Play analytics payloads must never contain player names or PII'
    );
    env.pnp.exitToSolo();
  }

  // Shot clock pauses on FootyDialog.isOpen(), visible [aria-modal="true"]/[role="dialog"] overlays,
  // ignores hidden pre-mounted dialogs & non-modal overlays, updates badge via footy:dialog-change,
  // and cleans up both visibilitychange and footy:dialog-change listeners on match end / solo exit.
  {
    let dialogOpen = false;
    const footyDialog = {
      isOpen: () => dialogOpen,
    };
    const env = createTestEnv({ footyDialog });
    const { pnp, window: win, document, intervals, tickSeconds, getLsWrites } = env;
    const adapter = {
      gameId: 'this_and_that',
      initialLives: 2,
      getPuzzleNum: () => 25,
      resetBoardForMatch() {},
      revealAllRemaining() {},
      exitToSolo() {},
    };

    pnp.startMatch(adapter, {
      p1Name: 'Alex',
      p2Name: 'Sam',
      livesPerPlayer: 2,
      shotClockSeconds: 15,
    });

    // Attach a live badge node so updateTimerBadge() mutations are directly observable
    const badge = createFakeElement('span');
    badge.id = 'fa-pnp-timer-badge';
    badge.classList.add('fa-pnp-timer-pill');
    document.body.appendChild(badge);

    assert.strictEqual(
      (document._listeners.visibilitychange || []).length,
      1,
      'startTurnTimer must attach visibilitychange listener'
    );
    assert.strictEqual(
      (win._listeners['footy:dialog-change'] || []).length,
      1,
      'startTurnTimer must attach footy:dialog-change listener'
    );

    // Pre-mounted hidden dialogs and non-modal elements must NOT pause the timer
    const hiddenClassDlg = createFakeElement('div');
    hiddenClassDlg.id = 'fa-settings-modal';
    hiddenClassDlg.setAttribute('role', 'dialog');
    hiddenClassDlg.setAttribute('aria-modal', 'true');
    hiddenClassDlg.classList.add('hidden');
    document.body.appendChild(hiddenClassDlg);

    const hiddenAttrDlg = createFakeElement('div');
    hiddenAttrDlg.id = 'stats-modal';
    hiddenAttrDlg.setAttribute('role', 'dialog');
    hiddenAttrDlg.setAttribute('hidden', '');
    document.body.appendChild(hiddenAttrDlg);

    const ariaHiddenDlg = createFakeElement('div');
    ariaHiddenDlg.id = 'fa-feedback-modal';
    ariaHiddenDlg.setAttribute('aria-modal', 'true');
    ariaHiddenDlg.setAttribute('aria-hidden', 'true');
    document.body.appendChild(ariaHiddenDlg);

    const displayNoneDlg = createFakeElement('div');
    displayNoneDlg.id = 'fa-open-challenge-modal';
    displayNoneDlg.setAttribute('role', 'dialog');
    displayNoneDlg.style.display = 'none';
    document.body.appendChild(displayNoneDlg);

    const toastContainer = createFakeElement('div');
    toastContainer.id = 'fa-toast-container';
    toastContainer.setAttribute('role', 'dialog');
    document.body.appendChild(toastContainer);

    const cookieBanner = createFakeElement('div');
    cookieBanner.id = 'fa-cookie-consent-banner';
    cookieBanner.setAttribute('role', 'dialog');
    document.body.appendChild(cookieBanner);

    tickSeconds(3); // 15 -> 12
    assert.strictEqual(
      pnp.getState().turnTimeRemaining,
      12,
      'Hidden pre-mounted dialogs and non-modal overlays must not stall timer'
    );
    assert.strictEqual(badge.textContent, '⏱ 12s');
    assert.strictEqual(badge.classList.contains('is-paused'), false);

    // 1) FootyDialog.isOpen() pauses timer and footy:dialog-change updates badge immediately
    dialogOpen = true;
    win._dispatch('footy:dialog-change');
    assert.strictEqual(badge.textContent, '⏸ 12s', 'footy:dialog-change must show paused badge');
    assert.strictEqual(badge.classList.contains('is-paused'), true);
    assert.strictEqual(badge.getAttribute('data-paused'), 'true');

    tickSeconds(4);
    assert.strictEqual(
      pnp.getState().turnTimeRemaining,
      12,
      'Timer must not decrement while FootyDialog.isOpen() is true'
    );

    dialogOpen = false;
    win._dispatch('footy:dialog-change');
    assert.strictEqual(badge.textContent, '⏱ 12s', 'Closing dialog must clear paused badge');
    assert.strictEqual(badge.classList.contains('is-paused'), false);

    // Resume cleanly from exact remaining second (12 -> 5, entering urgent zone)
    tickSeconds(7);
    assert.strictEqual(pnp.getState().turnTimeRemaining, 5);
    assert.strictEqual(badge.classList.contains('is-urgent'), true, 'Badge should be urgent at 5s');

    // Opening a dialog during urgent countdown (<= 5s) must pause urgent state and show is-paused
    dialogOpen = true;
    win._dispatch('footy:dialog-change');
    assert.strictEqual(badge.classList.contains('is-paused'), true);
    assert.strictEqual(
      badge.classList.contains('is-urgent'),
      false,
      'Urgent pulse must pause while dialog is open'
    );
    assert.strictEqual(badge.textContent, '⏸ 5s');

    tickSeconds(3);
    assert.strictEqual(pnp.getState().turnTimeRemaining, 5, 'Urgent timer must stay frozen at 5s');

    dialogOpen = false;
    win._dispatch('footy:dialog-change');
    assert.strictEqual(badge.classList.contains('is-paused'), false);
    assert.strictEqual(
      badge.classList.contains('is-urgent'),
      true,
      'Closing dialog at <= 5s must restore is-urgent'
    );
    assert.strictEqual(badge.textContent, '⏱ 5s');

    // 2) Fallback DOM scan: visible [aria-modal="true"] overlay without FootyDialog.isOpen()
    const customModal = createFakeElement('div');
    customModal.id = 'fa-custom-var-dialog';
    customModal.setAttribute('aria-modal', 'true');
    document.body.appendChild(customModal);

    tickSeconds(3);
    assert.strictEqual(
      pnp.getState().turnTimeRemaining,
      5,
      'Visible [aria-modal="true"] overlay must pause timer via DOM fallback'
    );
    assert.strictEqual(badge.classList.contains('is-paused'), true);
    assert.strictEqual(badge.textContent, '⏸ 5s');

    // Hide custom modal -> resumes cleanly on next tick (5 -> 4)
    customModal.style.visibility = 'hidden';
    tickSeconds(1);
    assert.strictEqual(pnp.getState().turnTimeRemaining, 4);
    assert.strictEqual(badge.classList.contains('is-paused'), false);
    assert.strictEqual(badge.textContent, '⏱ 4s');

    // 3) Visible Settings modal (#fa-settings-modal) pauses timer
    hiddenClassDlg.classList.remove('hidden');
    tickSeconds(2);
    assert.strictEqual(
      pnp.getState().turnTimeRemaining,
      4,
      'Visible #fa-settings-modal must pause timer'
    );
    hiddenClassDlg.classList.add('hidden');

    // 4) onMatchEnd cleans up both visibilitychange and footy:dialog-change listeners and interval
    pnp.onMatchEnd({ reason: 'manual_end' });
    assert.strictEqual(intervals.size, 0, 'onMatchEnd must clear shotClockInterval');
    assert.strictEqual(
      (document._listeners.visibilitychange || []).length,
      0,
      'onMatchEnd must remove visibilitychange listener'
    );
    assert.strictEqual(
      (win._listeners['footy:dialog-change'] || []).length,
      0,
      'onMatchEnd must remove footy:dialog-change listener'
    );

    // 5) Rematch re-attaches listeners and exitToSolo removes both cleanly
    await pnp.rematch();
    assert.strictEqual(intervals.size, 1);
    assert.strictEqual((document._listeners.visibilitychange || []).length, 1);
    assert.strictEqual((win._listeners['footy:dialog-change'] || []).length, 1);

    pnp.exitToSolo();
    assert.strictEqual(intervals.size, 0, 'exitToSolo must clear shotClockInterval');
    assert.strictEqual(
      (document._listeners.visibilitychange || []).length,
      0,
      'exitToSolo must remove visibilitychange listener'
    );
    assert.strictEqual(
      (win._listeners['footy:dialog-change'] || []).length,
      0,
      'exitToSolo must remove footy:dialog-change listener'
    );
    assert.strictEqual(getLsWrites(), 0, 'Dialog pause handling must never write to localStorage');
  }

  // ── Rematch switching back from a league pack to Current Puzzle ("") ──
  {
    const { pnp, sessionStorage, getLsWrites } = createTestEnv();
    let currentPuzzleNum = 42;
    const resetCalls = [];
    const adapter = {
      gameId: 'top_transfers',
      initialLives: 3,
      getPuzzleNum: () => currentPuzzleNum,
      resetBoardForMatch(newData, meta) {
        resetCalls.push({ newData, meta });
        if (meta?.restoreInitial) {
          currentPuzzleNum = 42;
        } else if (meta?.puzzleNum != null) {
          currentPuzzleNum = meta.puzzleNum;
        }
      },
      exitToSolo() {},
      revealAllRemaining() {},
    };

    const loaded = {
      puzzleData: { id: 'cl-0' },
      meta: {
        puzzleNum: 1,
        puzzleId: 'cl-1',
        packSlug: 'champions-league',
        packIndex: 0,
        packCount: 2,
        label: 'Champions League · #1',
      },
    };
    pnp.startMatch(adapter, {
      p1Name: 'Alex',
      p2Name: 'Sam',
      livesPerPlayer: 3,
      packSlug: 'champions-league',
      loadedPuzzle: loaded,
    });
    assert.strictEqual(pnp.getState().packSlug, 'champions-league');
    assert.strictEqual(pnp.getState().puzzleNum, 1);

    pnp.onMatchEnd({ reason: 'manual_end' });
    await pnp.rematch(null, { packSlug: '' });

    const st = pnp.getState();
    assert.strictEqual(st.packSlug, '', 'Explicit empty packSlug must clear matchState.packSlug');
    assert.strictEqual(st.packIndex, 0, 'packIndex must reset to 0');
    assert.strictEqual(st.packCount, 0, 'packCount must reset to 0');
    assert.strictEqual(st.puzzleNum, 42, 'puzzleNum must restore to initial daily puzzleNum');
    const lastReset = resetCalls[resetCalls.length - 1];
    assert.strictEqual(
      lastReset.newData,
      null,
      'Switching back to Current Puzzle passes null data'
    );
    assert.strictEqual(
      lastReset.meta.restoreInitial,
      true,
      'Switching back to Current Puzzle sets meta.restoreInitial = true'
    );
    const savedPrefs = JSON.parse(sessionStorage.getItem('fa_pnp_session_prefs_v1') || '{}');
    assert.strictEqual(savedPrefs.packSlug, '', 'Cleared packSlug must be saved in session prefs');
    assert.strictEqual(getLsWrites(), 0, 'Rematch pack reset must never write to localStorage');
  }

  // ── Rematch with Current Puzzle ("") on a League Mode route restores active league metadata ──
  {
    const locales = [
      {
        lang: 'en',
        pathname: '/leagues/premier-league/top-scorers/',
        expectedR2: 'Premier League Pack · Puzzle #1',
        expectedR3: 'Premier League Pack · Puzzle #2',
      },
      {
        lang: 'es',
        pathname: '/es/ligas/premier-league/maximos-goleadores/',
        expectedR2: 'Pack Premier League · Reto #1',
        expectedR3: 'Pack Premier League · Reto #2',
      },
      {
        lang: 'pt',
        pathname: '/pt/ligas/premier-league/artilheiros/',
        expectedR2: 'Pack Premier League · Desafio #1',
        expectedR3: 'Pack Premier League · Desafio #2',
      },
    ];

    for (const { lang, pathname, expectedR2, expectedR3 } of locales) {
      const leagueData1 = {
        name: 'Premier League 2022/23',
        scorers: [{ player_name: 'Erling Haaland', goals: 36 }],
      };
      const leagueData2 = {
        name: 'Premier League 2021/22',
        scorers: [{ player_name: 'Mohamed Salah', goals: 23 }],
      };
      const { pnp, document, sessionStorage, getLsWrites } = createTestEnv({
        lang,
        pathname,
        assetPrefix: '../../../',
        leagueModeActive: {
          slug: 'premier-league',
          gameId: 'top_scorers',
          leagueName: 'Premier League',
          index: 0,
          total: 14,
          puzzleNum: 1,
          puzzleId: 'pl-ts-1',
        },
        fetch: async (url) => {
          if (url.includes('league-packs/premier-league/top_scorers/index.json')) {
            return { ok: true, json: async () => ({ count: 14, chunk_size: 10 }) };
          }
          if (url.includes('league-packs/premier-league/top_scorers/c0.json')) {
            return {
              ok: true,
              json: async () => ({
                puzzles: [
                  { id: 'pl-ts-1', puzzle_num: 1, data: leagueData1 },
                  { id: 'pl-ts-2', puzzle_num: 2, data: leagueData2 },
                ],
              }),
            };
          }
          return { ok: false, status: 404 };
        },
      });

      const resetCalls = [];
      const adapter = {
        gameId: 'top_scorers',
        initialLives: 5,
        getPuzzleNum: () => 1,
        resetBoardForMatch(newData, meta) {
          resetCalls.push({ newData, meta });
        },
        exitToSolo() {},
        revealAllRemaining() {},
      };

      pnp.startMatch(adapter, { p1Name: 'Alex', p2Name: 'Sam', livesPerPlayer: 5 });
      pnp.onMatchEnd({ reason: 'manual_end' });

      // Round 2: select Current Puzzle ("") -> must restore active league metadata
      await pnp.rematch(null, { packSlug: '' });
      const st2 = pnp.getState();
      assert.strictEqual(
        st2.packSlug,
        'premier-league',
        `[${lang}] Current Puzzle rematch on League Hub must preserve packSlug`
      );
      assert.strictEqual(st2.packIndex, 0, `[${lang}] packIndex must match activeLeague.index`);
      assert.strictEqual(st2.packCount, 14, `[${lang}] packCount must match activeLeague.total`);
      assert.strictEqual(st2.puzzleNum, 1, `[${lang}] puzzleNum must match activeLeague.puzzleNum`);
      assert.strictEqual(
        st2.puzzleLabel,
        expectedR2,
        `[${lang}] puzzleLabel must stay localized to active league`
      );
      const hud = document.getElementById('fa-pnp-hud');
      assert.ok(
        hud.innerHTML.includes(expectedR2),
        `[${lang}] HUD must render restored league label`
      );
      assert.ok(
        !hud.innerHTML.includes('Daily Puzzle'),
        `[${lang}] HUD must not render Daily Puzzle in League Mode`
      );
      const r2Reset = resetCalls[resetCalls.length - 1];
      assert.strictEqual(r2Reset.newData, null, `[${lang}] restoreInitial passes null data`);
      assert.strictEqual(
        r2Reset.meta.restoreInitial,
        true,
        `[${lang}] restoreInitial must be true`
      );
      assert.strictEqual(
        r2Reset.meta.puzzleId,
        'pl-ts-1',
        `[${lang}] puzzleId must preserve activeLeague.puzzleId`
      );
      const savedPrefs = JSON.parse(sessionStorage.getItem('fa_pnp_session_prefs_v1') || '{}');
      assert.strictEqual(
        savedPrefs.packSlug,
        'premier-league',
        `[${lang}] sessionStorage prefs must keep active league packSlug`
      );

      // End Round 2 and verify result modal pack selector pre-selects premier-league
      pnp.onMatchEnd({ reason: 'manual_end' });
      const resModal = document.getElementById('fa-pnp-result-modal');
      assert.ok(
        resModal && resModal.innerHTML.includes('<option value="premier-league" selected>'),
        `[${lang}] Result modal must keep premier-league selected after Current Puzzle rematch`
      );

      // Round 3: rematch advances cleanly to index 1 in premier-league pack
      await pnp.rematch();
      const st3 = pnp.getState();
      assert.strictEqual(
        st3.packSlug,
        'premier-league',
        `[${lang}] Round 3 stays in premier-league`
      );
      assert.strictEqual(st3.packIndex, 1, `[${lang}] Round 3 advances cleanly to packIndex 1`);
      assert.strictEqual(st3.puzzleNum, 2, `[${lang}] Round 3 advances to puzzleNum 2`);
      assert.strictEqual(
        st3.puzzleLabel,
        expectedR3,
        `[${lang}] Round 3 label advances cleanly to #2`
      );
      const r3Reset = resetCalls[resetCalls.length - 1];
      assert.strictEqual(
        JSON.stringify(r3Reset.newData),
        JSON.stringify(leagueData2),
        `[${lang}] Round 3 loads unwrapped league puzzle index 1`
      );
      assert.strictEqual(
        getLsWrites(),
        0,
        `[${lang}] League Mode Current Puzzle rematch must never write to localStorage`
      );
    }

    // Switching from a secondary pack (champions-league) back to Current Puzzle on a League Hub route
    {
      const { pnp, sessionStorage, getLsWrites } = createTestEnv({
        lang: 'en',
        pathname: '/leagues/premier-league/top-scorers/',
        assetPrefix: '../../../',
        leagueModeActive: {
          slug: 'premier-league',
          gameId: 'top_scorers',
          leagueName: 'Premier League',
          index: 2,
          total: 14,
          puzzleNum: 3,
          puzzleId: 'pl-ts-3',
        },
      });
      const resetCalls = [];
      const adapter = {
        gameId: 'top_scorers',
        initialLives: 5,
        getPuzzleNum: () => 3,
        resetBoardForMatch(newData, meta) {
          resetCalls.push({ newData, meta });
        },
        exitToSolo() {},
        revealAllRemaining() {},
      };

      pnp.startMatch(adapter, {
        p1Name: 'Alex',
        p2Name: 'Sam',
        livesPerPlayer: 5,
        packSlug: 'champions-league',
        loadedPuzzle: {
          puzzleData: { id: 'cl-0' },
          meta: {
            puzzleNum: 1,
            puzzleId: 'cl-1',
            packSlug: 'champions-league',
            packIndex: 0,
            packCount: 10,
            label: 'Champions League Pack · Puzzle #1',
          },
        },
      });
      assert.strictEqual(pnp.getState().packSlug, 'champions-league');

      pnp.onMatchEnd({ reason: 'manual_end' });
      await pnp.rematch(null, { packSlug: '' });

      const st = pnp.getState();
      assert.strictEqual(
        st.packSlug,
        'premier-league',
        'Switching back to Current Puzzle from secondary pack must restore hub league packSlug'
      );
      assert.strictEqual(st.packIndex, 2);
      assert.strictEqual(st.packCount, 14);
      assert.strictEqual(st.puzzleNum, 3);
      assert.strictEqual(st.puzzleLabel, 'Premier League Pack · Puzzle #3');
      const lastReset = resetCalls[resetCalls.length - 1];
      assert.strictEqual(lastReset.newData, null);
      assert.strictEqual(lastReset.meta.restoreInitial, true);
      assert.strictEqual(lastReset.meta.puzzleId, 'pl-ts-3');
      const savedPrefs = JSON.parse(sessionStorage.getItem('fa_pnp_session_prefs_v1') || '{}');
      assert.strictEqual(savedPrefs.packSlug, 'premier-league');
      assert.strictEqual(getLsWrites(), 0);
    }

    // Edge case: non-numeric activeLeague.index/total and league slug missing from LEAGUE_PACKS
    {
      const { pnp, getLsWrites } = createTestEnv({
        lang: 'en',
        pathname: '/leagues/custom-cup/top-scorers/',
        assetPrefix: '../../../',
        leagueModeActive: {
          slug: 'custom-cup',
          gameId: 'top_scorers',
          leagueName: 'Custom Cup',
          index: 'not-a-number',
          total: undefined,
          puzzleNum: 5,
          puzzleId: 'cc-5',
        },
      });
      const resetCalls = [];
      const adapter = {
        gameId: 'top_scorers',
        initialLives: 5,
        getPuzzleNum: () => 5,
        resetBoardForMatch(newData, meta) {
          resetCalls.push({ newData, meta });
        },
        exitToSolo() {},
        revealAllRemaining() {},
      };

      pnp.startMatch(adapter, { p1Name: 'Alex', p2Name: 'Sam', livesPerPlayer: 5 });
      pnp.onMatchEnd({ reason: 'manual_end' });
      await pnp.rematch(null, { packSlug: '' });

      const st = pnp.getState();
      assert.strictEqual(st.packSlug, 'custom-cup');
      assert.strictEqual(st.packIndex, 0, 'Non-numeric activeLeague.index must fall back to 0');
      assert.strictEqual(st.packCount, 0, 'Non-numeric activeLeague.total must fall back to 0');
      assert.strictEqual(st.puzzleNum, 5);
      assert.strictEqual(
        st.puzzleLabel,
        'Custom Cup · Puzzle #1',
        'Missing slug in LEAGUE_PACKS must fall back to activeLeague.leagueName'
      );
      const lastReset = resetCalls[resetCalls.length - 1];
      assert.strictEqual(lastReset.meta.restoreInitial, true);
      assert.strictEqual(lastReset.meta.puzzleId, 'cc-5');
      assert.strictEqual(getLsWrites(), 0);
    }
  }

  // ── Engine end-state, timer, scoring, and offline prefetch contracts ──
  {
    const playerChainSrc = fs.readFileSync(
      path.join(ROOT, 'src', 'engines', 'player_chain.js'),
      'utf8'
    );
    const instantIdx = playerChainSrc.indexOf("status: 'instant_win'");
    const instantOwnerIdx = playerChainSrc.indexOf('record.pnpOwner = {', instantIdx);
    const instantCallIdx = playerChainSrc.indexOf('FootyEngineKit.onGuessResult({', instantIdx);
    assert.ok(
      instantOwnerIdx > instantIdx && instantOwnerIdx < instantCallIdx,
      'player_chain.js must assign record.pnpOwner before onGuessResult on instant win'
    );
    const correctIdx = playerChainSrc.indexOf("status: 'correct'", instantCallIdx);
    const correctOwnerIdx = playerChainSrc.indexOf('record.pnpOwner = {', correctIdx);
    const correctCallIdx = playerChainSrc.indexOf('FootyEngineKit.onGuessResult({', correctIdx);
    assert.ok(
      correctOwnerIdx > correctIdx && correctOwnerIdx < correctCallIdx,
      'player_chain.js must assign record.pnpOwner before onGuessResult on step win'
    );

    const tdSrc = fs.readFileSync(
      path.join(ROOT, 'src', 'engines', 'transfer_destination.js'),
      'utf8'
    );
    assert.ok(
      /createEngineAdapter\(\{[\s\S]*?varLifecycle:\s*\(\)\s*=>\s*varLifecycle[\s\S]*?setGameOver:[\s\S]*?revealGuessPanelMode:\s*'display'[\s\S]*?hideOnReveal:\s*\['give-up-btn'\][\s\S]*?blurInputOnReveal:\s*true[\s\S]*?onRevealAll:\s*\(\)\s*=>\s*revealAllStepsVisual\(\)/.test(
        tdSrc
      ),
      'transfer_destination.js createEngineAdapter config must lock board, clear VAR, hide inputs, blur, and reveal steps'
    );

    const linemUpSrc = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'linem_up.js'), 'utf8');
    assert.ok(
      /createEngineAdapter\(\{[\s\S]*?setGameOver:[\s\S]*?revealGuessPanelMode:\s*'class'[\s\S]*?hideOnReveal:\s*\['give-up-btn',\s*'game-over-banner'\][\s\S]*?blurInputOnReveal:\s*true[\s\S]*?onRevealAll:\s*\(\)\s*=>\s*revealAllUnsolved\(\)/.test(
        linemUpSrc
      ),
      'linem_up.js createEngineAdapter config must lock board, hide inputs, blur, and reveal unsolved starters'
    );
    assert.ok(
      linemUpSrc.includes("banner.classList.toggle('hidden', pnpActive)"),
      'linem_up.js endGame must keep #game-over-banner hidden in Pass & Play mode'
    );

    const teammatesSrc = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'teammates.js'), 'utf8');
    assert.ok(
      teammatesSrc.includes("summaryCard.classList.remove('hidden')") &&
        teammatesSrc.includes("document.getElementById('inline-share-btn')") &&
        teammatesSrc.includes("document.getElementById('inline-modal-btn')"),
      'teammates.js renderState must show #inline-summary-card and toggle solo share/modal buttons in Pass & Play mode'
    );

    const molSrc = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'more_or_less.js'), 'utf8');
    assert.ok(
      molSrc.includes('function clearRevealTimer()') &&
        molSrc.includes('boardExhausted: completedAll') &&
        molSrc.includes("inlineSummary.classList.remove('hidden')") &&
        molSrc.includes("document.getElementById('inline-share-btn')") &&
        molSrc.includes("document.getElementById('inline-modal-btn')"),
      'more_or_less.js must track/clear reveal timers, pass boardExhausted, show #inline-summary-card, and suppress solo share/modal buttons in 2P'
    );

    const passportSrc = fs.readFileSync(
      path.join(ROOT, 'src', 'engines', 'passport_fc.js'),
      'utf8'
    );
    assert.ok(
      /createEngineAdapter\(\{[\s\S]*?showOnReset:\s*\['give-up-btn'\]/.test(passportSrc),
      'passport_fc.js createEngineAdapter config must restore #give-up-btn visibility on reset'
    );

    const top10Src = fs.readFileSync(path.join(ROOT, 'games', 'footy-top10-engine.js'), 'utf8');
    assert.ok(
      top10Src.includes('points: newlySolvedIndices.length') &&
        top10Src.includes('slotIds: newlySolvedIndices'),
      'footy-top10-engine.js must award one point per newly solved slot'
    );

    const lobbySrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-lobby.js'), 'utf8');
    assert.ok(
      /buildDailyPackUrls[\s\S]*?'footy-pass-and-play\.min\.js'/.test(lobbySrc),
      'footy-lobby.js buildDailyPackUrls must include footy-pass-and-play.min.js'
    );
  }

  // 26. Pass & Play buildShareOptions forwards shotClockSeconds and buildShareText renders it (EN & ES)
  {
    const { pnp } = createTestEnv({ lang: 'en', gameId: 'top_transfers' });
    const adapter = {
      gameId: 'top_transfers',
      accentColor: '#00f0ff',
      defaultLives: 5,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => 51,
      resetBoardForMatch: () => {},
      exitToSolo: () => {},
    };
    pnp.startMatch(adapter, {
      p1Name: 'Lamine',
      p2Name: 'Pedri',
      livesPerPlayer: 5,
      shotClockSeconds: 30,
    });
    const optsWithClock = pnp.buildShareOptions({
      winnerIndex: 0,
      isDraw: false,
      tiebreaker: 'none',
    });
    assert.strictEqual(
      optsWithClock.passAndPlay.shotClockSeconds,
      30,
      'buildShareOptions must forward active shotClockSeconds (30)'
    );

    pnp.startMatch(adapter, {
      p1Name: 'Lamine',
      p2Name: 'Pedri',
      livesPerPlayer: 5,
      shotClockSeconds: 0,
    });
    const optsNoClock = pnp.buildShareOptions({
      winnerIndex: 0,
      isDraw: false,
      tiebreaker: 'none',
    });
    assert.strictEqual(
      optsNoClock.passAndPlay.shotClockSeconds,
      0,
      'buildShareOptions must forward shotClockSeconds: 0 when off'
    );

    const uiSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
    const runShareText = (lang, shareOpts) => {
      const sb = {
        window: {
          location: {
            hostname: 'playmaker.best',
            pathname: lang === 'es' ? '/es/games/top_transfers.html' : '/games/top_transfers.html',
            search: '',
            href:
              lang === 'es'
                ? 'https://playmaker.best/es/games/top_transfers.html'
                : 'https://playmaker.best/games/top_transfers.html',
          },
          GAME_ID: 'top_transfers',
          PUZZLE_NUMBER: 51,
        },
        document: {
          readyState: 'loading',
          documentElement: { lang },
          head: createFakeElement('head'),
          body: createFakeElement('body'),
          createElement: (tag) => createFakeElement(tag),
          getElementById: () => null,
          querySelector: () => null,
          querySelectorAll: () => [],
          addEventListener: () => {},
        },
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        navigator: { userAgent: 'node' },
        URL,
        URLSearchParams,
        console,
        setTimeout: () => 0,
        clearTimeout: () => {},
      };
      sb.globalThis = sb;
      vm.runInNewContext(uiSrc, sb);
      const buildShareText =
        sb.window.FootyUI?.buildShareText || sb.window.FootyShare?.buildShareText;
      return buildShareText(shareOpts);
    };

    const enWithClock = runShareText('en', optsWithClock);
    assert.ok(
      enWithClock.includes('⏱️ Shot clock: 30s'),
      `EN Pass & Play share text must include shot clock: ${enWithClock}`
    );
    const esWithClock = runShareText('es', optsWithClock);
    assert.ok(
      esWithClock.includes('⏱️ Reloj de turno: 30s'),
      `ES Pass & Play share text must include shot clock: ${esWithClock}`
    );
    const enNoClock = runShareText('en', optsNoClock);
    assert.ok(
      !enNoClock.includes('Shot clock') && !enNoClock.includes('⏱️'),
      `EN Pass & Play share text must omit shot clock when 0: ${enNoClock}`
    );
    const esNoClock = runShareText('es', optsNoClock);
    assert.ok(
      !esNoClock.includes('Reloj de turno') && !esNoClock.includes('⏱️'),
      `ES Pass & Play share text must omit shot clock when 0: ${esNoClock}`
    );
  }

  // 28. HUD anchorSelector precedence (#arena-section, #active-round-card), invalid selector fallback,
  //     <main> prepend fallback, and #give-up-btn / #pnp-trigger-btn hide & restore
  {
    // 28a. More or Less: anchorSelector '#arena-section' mounts HUD as direct child of <main>
    //      before #arena-section even when #fa-guess-panel is nested inside #challenger-card
    {
      const env = createTestEnv();
      const main = env.document.querySelector('main');
      const existingGuess = env.document.getElementById('fa-guess-panel');
      main.removeChild(existingGuess);

      const arena = createFakeElement('section');
      arena.id = 'arena-section';
      const challengerCard = createFakeElement('div');
      challengerCard.id = 'challenger-card';
      challengerCard.appendChild(existingGuess);
      arena.appendChild(challengerCard);
      main.appendChild(arena);

      const pnp = env.window.FootyPassAndPlay;
      pnp.startMatch(
        {
          gameId: 'more_or_less',
          anchorSelector: '#arena-section',
          initialLives: 5,
          getPuzzleNum: () => 6,
          resetBoardForMatch() {},
          exitToSolo() {},
        },
        { p1Name: 'Alex', p2Name: 'Sam', livesPerPlayer: 5 }
      );

      const hud = env.document.getElementById('fa-pnp-hud');
      assert.ok(hud, 'HUD must mount for More or Less');
      assert.strictEqual(hud.parentNode, main, 'More or Less HUD must be a direct child of <main>');
      assert.strictEqual(
        main.children.indexOf(hud) + 1,
        main.children.indexOf(arena),
        'More or Less HUD must mount immediately before #arena-section'
      );
      assert.strictEqual(
        challengerCard.children.includes(hud),
        false,
        'More or Less HUD must not mount inside #challenger-card'
      );
    }

    // 28b. Teammates: anchorSelector '#active-round-card' mounts HUD as direct child of <main>
    //      before #active-round-card even when #fa-guess-panel is nested inside #active-round-card
    {
      const env = createTestEnv();
      const main = env.document.querySelector('main');
      const existingGuess = env.document.getElementById('fa-guess-panel');
      main.removeChild(existingGuess);

      const roundCard = createFakeElement('section');
      roundCard.id = 'active-round-card';
      roundCard.appendChild(existingGuess);
      main.appendChild(roundCard);

      const pnp = env.window.FootyPassAndPlay;
      pnp.startMatch(
        {
          gameId: 'teammates',
          anchorSelector: '#active-round-card',
          initialLives: 5,
          getPuzzleNum: () => 9,
          resetBoardForMatch() {},
          exitToSolo() {},
        },
        { p1Name: 'Alex', p2Name: 'Sam', livesPerPlayer: 5 }
      );

      const hud = env.document.getElementById('fa-pnp-hud');
      assert.ok(hud, 'HUD must mount for Teammates');
      assert.strictEqual(hud.parentNode, main, 'Teammates HUD must be a direct child of <main>');
      assert.strictEqual(
        main.children.indexOf(hud) + 1,
        main.children.indexOf(roundCard),
        'Teammates HUD must mount immediately before #active-round-card'
      );
      assert.strictEqual(
        roundCard.children.includes(hud),
        false,
        'Teammates HUD must not mount inside #active-round-card'
      );
    }

    // 28c. Invalid anchorSelector safely falls back to #fa-guess-panel
    {
      const env = createTestEnv();
      const main = env.document.querySelector('main');
      const guessPanel = env.document.getElementById('fa-guess-panel');
      const origQs = env.document.querySelector;
      env.document.querySelector = (sel) => {
        if (sel === '###invalid[selector') {
          throw new SyntaxError('Failed to execute querySelector');
        }
        return origQs(sel);
      };

      const pnp = env.window.FootyPassAndPlay;
      pnp.startMatch(
        {
          gameId: 'top_transfers',
          anchorSelector: '###invalid[selector',
          initialLives: 5,
          getPuzzleNum: () => 1,
          resetBoardForMatch() {},
          exitToSolo() {},
        },
        { p1Name: 'Alex', p2Name: 'Sam', livesPerPlayer: 5 }
      );

      const hud = env.document.getElementById('fa-pnp-hud');
      assert.ok(hud, 'HUD must still mount when anchorSelector is invalid');
      assert.strictEqual(hud.parentNode, main, 'Fallback HUD must mount inside <main>');
      assert.strictEqual(
        main.children.indexOf(hud) + 1,
        main.children.indexOf(guessPanel),
        'Invalid anchorSelector must fall back to inserting before #fa-guess-panel'
      );
    }

    // 28d. When anchor resolves to <main>, HUD prepends as first child of <main>
    {
      const env = createTestEnv();
      const main = env.document.querySelector('main');
      const existingGuess = env.document.getElementById('fa-guess-panel');
      main.removeChild(existingGuess);
      const firstContent = createFakeElement('div');
      firstContent.id = 'existing-content';
      main.appendChild(firstContent);
      env.document.querySelector = (sel) => (sel === 'main' ? main : null);

      const pnp = env.window.FootyPassAndPlay;
      pnp.startMatch(
        {
          gameId: 'top_transfers',
          anchorSelector: '#does-not-exist',
          initialLives: 5,
          getPuzzleNum: () => 1,
          resetBoardForMatch() {},
          exitToSolo() {},
        },
        { p1Name: 'Alex', p2Name: 'Sam', livesPerPlayer: 5 }
      );

      const hud = env.document.getElementById('fa-pnp-hud');
      assert.ok(hud, 'HUD must mount when falling back to <main>');
      assert.strictEqual(hud.parentNode, main, '<main> fallback must mount inside <main>');
      assert.strictEqual(
        main.children[0],
        hud,
        '<main> fallback must prepend HUD as the first child of <main>'
      );
      assert.strictEqual(
        main.children[1],
        firstContent,
        'Existing <main> child must remain after prepended HUD'
      );
    }

    // 28e. hideSoloControls hides #give-up-btn and #pnp-trigger-btn and restoreSoloControls restores display
    {
      const env = createTestEnv();
      const main = env.document.querySelector('main');
      const giveUpBtn = createFakeElement('button');
      giveUpBtn.id = 'give-up-btn';
      giveUpBtn.style.display = 'inline-flex';
      const triggerBtn = createFakeElement('button');
      triggerBtn.id = 'pnp-trigger-btn';
      triggerBtn.style.display = '';
      main.appendChild(giveUpBtn);
      main.appendChild(triggerBtn);

      const pnp = env.window.FootyPassAndPlay;
      pnp.startMatch(
        {
          gameId: 'more_or_less',
          anchorSelector: '#fa-guess-panel',
          initialLives: 5,
          getPuzzleNum: () => 6,
          resetBoardForMatch() {},
          exitToSolo() {},
        },
        { p1Name: 'Alex', p2Name: 'Sam', livesPerPlayer: 5 }
      );

      assert.strictEqual(
        giveUpBtn.style.display,
        'none',
        '#give-up-btn must be hidden during active Pass & Play match'
      );
      assert.strictEqual(
        triggerBtn.style.display,
        'none',
        '#pnp-trigger-btn must be hidden during active Pass & Play match'
      );

      pnp.exitToSolo();
      assert.strictEqual(
        giveUpBtn.style.display,
        'inline-flex',
        'exitToSolo must restore #give-up-btn prior inline display value'
      );
      assert.strictEqual(
        triggerBtn.style.display,
        '',
        'exitToSolo must restore #pnp-trigger-btn prior inline display value'
      );
    }

    // 28f. Shared Top 10 engine explicitly declares anchorSelector: '#fa-guess-panel'
    {
      const top10Src = fs.readFileSync(path.join(ROOT, 'games', 'footy-top10-engine.js'), 'utf8');
      assert.ok(
        /bindPassAndPlay\?\.\(\{[\s\S]*?anchorSelector:\s*'#fa-guess-panel'/.test(top10Src),
        'games/footy-top10-engine.js must declare explicit anchorSelector: "#fa-guess-panel"'
      );
    }
  }

  // Manifest-hashed chunk loading (no speculative asset-versioned chunk fetch)
  {
    // A. Versioned stylesheet link (?v=66) + manifest with content-hashed chunks:
    //    must fetch index.json?v=66 and c0.json?v=<chunkHash>, with zero c0.json?v=66 requests.
    const env = createTestEnv({
      pathname: '/games/top_transfers.html',
      fetch: async (url) => {
        if (url === '../games/league-packs/champions-league/top_transfers/index.json?v=66') {
          return {
            ok: true,
            json: async () => ({
              count: 2,
              chunk_size: 10,
              version: 'pack_v2',
              chunks: ['chunkHash9a8b'],
            }),
          };
        }
        if (
          url === '../games/league-packs/champions-league/top_transfers/c0.json?v=chunkHash9a8b'
        ) {
          return {
            ok: true,
            json: async () => ({
              puzzles: [
                {
                  id: 'cl-tt-1',
                  puzzle_num: 1,
                  data: { target_club: 'Real Madrid', answers: ['Jude Bellingham'] },
                },
              ],
            }),
          };
        }
        return { ok: false, status: 404 };
      },
    });
    const cssLink = env.document.createElement('link');
    cssLink.setAttribute('href', '../games/footy-ui.min.css?v=66');
    env.document.head.appendChild(cssLink);

    const loaded = await env.pnp.loadLeaguePackPuzzle('champions-league', 'top_transfers', 0);
    assert.strictEqual(loaded.meta.puzzleId, 'cl-tt-1');
    assert.deepStrictEqual(
      env.fetchedUrls,
      [
        '../games/league-packs/champions-league/top_transfers/index.json?v=66',
        '../games/league-packs/champions-league/top_transfers/c0.json?v=chunkHash9a8b',
      ],
      'loadLeaguePackPuzzle must wait for index.json?v=66 and fetch c0.json?v=<chunkHash> with zero c0.json?v=66 requests'
    );
    assert.strictEqual(
      env.fetchedUrls.some((u) => u.includes('c0.json?v=66')),
      false,
      'Must never issue a speculative c0.json?v=66 request'
    );
  }

  {
    // B. Manifest without chunks hashes falls back to m.version or unversioned c{chunkIdx}.json
    //    and keeps parallel _pools prefetching working.
    let releaseChunk;
    const chunkGate = new Promise((resolve) => {
      releaseChunk = resolve;
    });
    let chunkResolved = false;
    let poolStartedBeforeChunkResolved = false;

    const envVersionFallback = createTestEnv({
      pathname: '/games/player_chain.html',
      fetch: async (url) => {
        if (url === '../games/league-packs/la-liga/player_chain/index.json?v=66') {
          return {
            ok: true,
            json: async () => ({
              count: 1,
              chunk_size: 10,
              version: 'legacy_v3',
              pools: { pc_ll: 'pool_hash_1' },
              puzzle_pools: ['pc_ll'],
            }),
          };
        }
        if (url === '../games/league-packs/la-liga/player_chain/c0.json?v=legacy_v3') {
          await chunkGate;
          chunkResolved = true;
          return {
            ok: true,
            json: async () => ({
              puzzles: [
                {
                  id: 'll-pc-1',
                  puzzle_num: 1,
                  data: {
                    target_player: 'Xavi',
                    steps: [
                      {
                        step_number: 1,
                        club: 'Barcelona',
                        valid_players_pool: { id: 'pc_ll', v: 'pool_hash_1' },
                      },
                    ],
                  },
                },
              ],
            }),
          };
        }
        if (url === '../games/league-packs/_pools/pc_ll.json?v=pool_hash_1') {
          if (!chunkResolved) poolStartedBeforeChunkResolved = true;
          releaseChunk();
          return {
            ok: true,
            json: async () => ({
              valid_players: ['Xavi'],
              valid_player_ids: [7607],
            }),
          };
        }
        return { ok: false, status: 404 };
      },
    });
    const cssLink = envVersionFallback.document.createElement('link');
    cssLink.setAttribute('href', '../games/footy-ui.min.css?v=66');
    envVersionFallback.document.head.appendChild(cssLink);

    const loadedVersioned = await envVersionFallback.pnp.loadLeaguePackPuzzle(
      'la-liga',
      'player_chain',
      0
    );
    assert.strictEqual(loadedVersioned.meta.puzzleId, 'll-pc-1');
    assert.strictEqual(
      poolStartedBeforeChunkResolved,
      true,
      '_pools prefetch must still run in parallel with chunk fetch when chunks hashes are omitted'
    );
    assert.ok(
      envVersionFallback.fetchedUrls.includes(
        '../games/league-packs/la-liga/player_chain/c0.json?v=legacy_v3'
      ),
      'Must fall back to m.version when m.chunks is absent'
    );
    assert.strictEqual(
      envVersionFallback.fetchedUrls.some((u) => u.includes('c0.json?v=66')),
      false,
      'Must not fetch c0.json?v=66 when falling back to m.version'
    );

    // Unversioned fallback when neither m.chunks nor m.version is present
    const envUnversioned = createTestEnv({
      pathname: '/games/top_transfers.html',
      fetch: async (url) => {
        if (url === '../games/league-packs/bundesliga/top_transfers/index.json?v=66') {
          return {
            ok: true,
            json: async () => ({ count: 1, chunk_size: 10 }),
          };
        }
        if (url === '../games/league-packs/bundesliga/top_transfers/c0.json') {
          return {
            ok: true,
            json: async () => ({
              puzzles: [
                {
                  id: 'bl-tt-1',
                  puzzle_num: 1,
                  data: { target_club: 'Bayern Munich', answers: ['Harry Kane'] },
                },
              ],
            }),
          };
        }
        return { ok: false, status: 404 };
      },
    });
    const cssLink2 = envUnversioned.document.createElement('link');
    cssLink2.setAttribute('href', '../games/footy-ui.min.css?v=66');
    envUnversioned.document.head.appendChild(cssLink2);

    const loadedUnversioned = await envUnversioned.pnp.loadLeaguePackPuzzle(
      'bundesliga',
      'top_transfers',
      0
    );
    assert.strictEqual(loadedUnversioned.meta.puzzleId, 'bl-tt-1');
    assert.deepStrictEqual(
      envUnversioned.fetchedUrls,
      [
        '../games/league-packs/bundesliga/top_transfers/index.json?v=66',
        '../games/league-packs/bundesliga/top_transfers/c0.json',
      ],
      'Must fall back to unversioned c0.json when neither m.chunks nor m.version is present'
    );
  }

  // ── Regression: #fa-guess-panel inline display cleared on startMatch, rematch, and exitToSolo ──
  {
    const env = createTestEnv({ pathname: '/games/anyone_but.html' });
    const guessPanel = env.document.getElementById('fa-guess-panel');
    let soloAlreadyPlayed = false;
    const adapter = {
      gameId: 'anyone_but',
      initialLives: 3,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => 5,
      getMaxBackDays: () => 1,
      revealAllRemaining() {
        guessPanel.classList.add('hidden');
      },
      resetBoardForMatch() {
        // Deliberately only toggle class (simulating older adapter) to verify FootyPassAndPlay clears inline style
        guessPanel.classList.remove('hidden');
      },
      exitToSolo() {
        guessPanel.classList.remove('hidden');
        if (soloAlreadyPlayed) {
          guessPanel.classList.add('hidden');
        }
      },
    };
    env.kit.bindPassAndPlay(() => adapter);

    // Pre-hide with inline style before startMatch
    guessPanel.style.display = 'none';
    env.pnp.openSetup(adapter);
    env.pnp.startMatch({ p1Name: 'Alex', p2Name: 'Sam', livesPerPlayer: 3 });
    assert.strictEqual(
      guessPanel.style.display,
      '',
      'startMatch() must clear stale inline display:none on #fa-guess-panel'
    );

    // End match -> onMatchEnd sets inline display:none
    env.pnp.onMatchEnd({ reason: 'board_complete' });
    assert.strictEqual(
      guessPanel.style.display,
      'none',
      'onMatchEnd() hides #fa-guess-panel with inline display:none'
    );

    // Rematch -> inline display must be cleared
    await env.pnp.rematch();
    assert.strictEqual(
      guessPanel.style.display,
      '',
      'rematch() must clear inline display:none on #fa-guess-panel'
    );
    assert.strictEqual(
      guessPanel.classList.contains('hidden'),
      false,
      'rematch() must leave #fa-guess-panel unhidden'
    );

    // End match again -> exitToSolo (in-progress solo) must clear inline display
    env.pnp.onMatchEnd({ reason: 'board_complete' });
    assert.strictEqual(guessPanel.style.display, 'none');
    env.pnp.exitToSolo();
    assert.strictEqual(
      guessPanel.style.display,
      '',
      'exitToSolo() must clear inline display:none on #fa-guess-panel via restoreSoloControls()'
    );
    assert.strictEqual(
      guessPanel.classList.contains('hidden'),
      false,
      'exitToSolo() to an in-progress solo puzzle must keep #fa-guess-panel visible'
    );

    // End match -> exitToSolo when daily solo puzzle is already completed:
    // restoreSoloControls() clears inline display, then adapter.exitToSolo() -> checkAlreadyPlayed() re-hides via class
    soloAlreadyPlayed = true;
    env.pnp.openSetup(adapter);
    env.pnp.startMatch({ p1Name: 'Alex', p2Name: 'Sam', livesPerPlayer: 3 });
    env.pnp.onMatchEnd({ reason: 'board_complete' });
    env.pnp.exitToSolo();
    assert.strictEqual(
      guessPanel.style.display,
      '',
      'restoreSoloControls() must still clear inline display before adapter.exitToSolo()'
    );
    assert.strictEqual(
      guessPanel.classList.contains('hidden'),
      true,
      'adapter.exitToSolo() must be able to re-hide #fa-guess-panel for an already-completed daily puzzle'
    );
  }

  // ── Regression: anyone_but.js and passport_fc.js createEngineAdapter clears both hidden class and inline display ──
  {
    const pnpFactorySrc = fs.readFileSync(path.join(ROOT, 'src', 'footy-pass-and-play.js'), 'utf8');
    assert.ok(
      pnpFactorySrc.includes("gpMode === 'class-and-display'") &&
        pnpFactorySrc.includes("gp.classList?.remove('hidden')") &&
        pnpFactorySrc.includes("gp.style.display = ''"),
      'createEngineAdapter() must clear both hidden class and inline style.display on #fa-guess-panel in class-and-display mode'
    );
    for (const engineFile of ['src/engines/anyone_but.js', 'src/engines/passport_fc.js']) {
      const src = fs.readFileSync(path.join(ROOT, engineFile), 'utf8');
      assert.ok(
        /createEngineAdapter\(\{[\s\S]*?guessPanelMode:\s*'class-and-display'/.test(src),
        `${engineFile} createEngineAdapter() config must use guessPanelMode: 'class-and-display'`
      );
    }
  }

  // ── Regression: teammates.js & more_or_less.js render #inline-summary-card with P1/P2 badges & suppress solo buttons in PnP ──
  {
    // Teammates engine VM check
    const tmSrc = fs.readFileSync(path.join(ROOT, 'src/engines/teammates.js'), 'utf8');
    const tmNodes = {};
    const getTmNode = (id, tag = 'div') => {
      if (!tmNodes[id]) {
        tmNodes[id] = createFakeElement(tag);
        tmNodes[id].id = id;
      }
      return tmNodes[id];
    };
    [
      'active-round-card',
      'inline-summary-card',
      'inline-score-display',
      'inline-breakdown-list',
      'inline-share-btn',
      'inline-modal-btn',
      'progress-bar',
      'current-round-num',
      'current-score-num',
      'round-tier-badge',
      'teammate-peak-badge',
      'teammate-img',
      'teammate-img-fallback',
      'hint-btn',
      'hint-panel',
      'hint-nat-btn',
      'hint-nat-panel',
      'guess-input',
      'autocomplete-list',
      'submit-btn',
      'skip-btn',
      'main-player-name',
      'main-player-meta',
      'main-player-img',
      'main-player-img-fallback',
      'fa-guess-panel',
      'give-up-btn',
      'wrong-guesses-row',
      'wrong-guesses-list',
      'round-feedback',
      'skip-btn-label',
    ].forEach((id) => getTmNode(id));
    getTmNode('inline-summary-card').classList.add('hidden');

    let tmPnpActive = false;
    let tmAdapter = null;
    let tmSavedResult = null;
    let tmBootFn = null;
    const tmCtx = {
      console,
      Date,
      Math,
      JSON,
      Map,
      Set,
      Array,
      Object,
      String,
      Number,
      Boolean,
      RegExp,
      Error,
      setTimeout: (fn) => {
        if (typeof fn === 'function') fn();
        return 1;
      },
      clearTimeout: () => {},
      document: {
        readyState: 'complete',
        getElementById: (id) => getTmNode(id),
        createElement: (tag) => createFakeElement(tag),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
      },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      FootyI18n: { tr: (_k, fb) => fb, t: (_k, fb) => fb },
      FootyPassAndPlay: {
        renderOwnerBadgeHtml: (owner) =>
          `<span class="fa-pnp-owner-badge" data-owner="${owner.index}">${owner.name}</span>`,
        onGuessResult: () => ({
          ended: false,
          owner: { index: 0, name: 'Alex', accent: '#7c3aed' },
        }),
      },
      FootyEngineKit: {
        onReady: (fn) => fn(),
        onLeaguePackChange: () => {},
        createStandardUI: () => ({
          storage: new tmCtx.FootyUI.FootyStorage(),
          modal: new tmCtx.FootyUI.FootyModal(),
          dropdown: new tmCtx.FootyUI.FootyDropdown(),
        }),
        onGuessResult: () => ({
          ended: false,
          owner: { index: 0, name: 'Alex', accent: '#7c3aed' },
        }),
        isPassAndPlayActive: () => tmPnpActive,
        bindPassAndPlay: (getter) => {
          tmAdapter = getter;
        },
        bindGiveUpButton: () => {},
        bindGuessEnter: () => {},
        bindLeaguePackChange: () => {},
        applySlotOwnerClass: (el, owner) => {
          if (owner) el.classList.add(owner.index === 0 ? 'fa-pnp-slot-p1' : 'fa-pnp-slot-p2');
        },
        getLeagueScope: () => '',
        readJsonStorage: () => null,
        writeJsonStorage: () => {},
        removeStorageKey: () => {},
        createPersistenceLifecycle: (cfg) => {
          const checkPlayed = () => {
            if (tmSavedResult && typeof cfg.onAlreadyPlayed === 'function') {
              cfg.onAlreadyPlayed(tmSavedResult, { isRestore: true, completedSnapshot: null });
              return true;
            }
            return false;
          };
          return {
            save: () => {},
            restore: () => {},
            checkPlayed,
            hydrate: () => checkPlayed(),
          };
        },
        onMatchEnd: () => {},
      },
      FootyUI: new Proxy(
        {
          bootGamePermalink: (_opts, fn) => {
            tmBootFn = fn;
          },
          dedupePlayers: (arr) => arr || [],
          createSolveTimer: () => ({ restore: () => {}, destroy: () => {} }),
          isSpanishLocale: () => false,
          normalizeStr: (s) =>
            String(s || '')
              .trim()
              .toLowerCase(),
          isPlayerMatch: (a, b) => (a?.Name || a?.name || a) === (b?.Name || b?.name || b),
          buildBackInTimeLinks: () => [],
          FootyStorage: function () {
            this.getPuzzleResult = () => tmSavedResult;
            this.getInProgress = () => null;
            this.saveInProgress = () => {};
            this.recordResult = () => ({ streak: 1, bestStreak: 1 });
            this.getStats = () => ({ streak: 1, bestStreak: 1 });
          },
          FootyDropdown: function () {
            this.setData = () => {};
            this.getSelected = () => ({ Name: 'Luka Modric', player_id: 19 });
            this.clearSelection = () => {};
            this.reset = () => {};
          },
          FootyModal: function () {
            this.show = () => {};
            this.hide = () => {};
          },
        },
        {
          get(target, prop) {
            return prop in target ? target[prop] : () => {};
          },
        }
      ),
      TEAMMATES_DATA: {
        puzzle_num: 9,
        main_player: {
          name: 'Eduardo Camavinga',
          nationality: 'France',
          position: 'Midfield',
          peak_value_eur: 100000000,
        },
        teammates: [
          {
            name: 'Luka Modric',
            player_id: 19,
            peak_value_eur: 55000000,
            shared_clubs: ['Real Madrid'],
          },
          {
            name: 'Toni Kroos',
            player_id: 8,
            peak_value_eur: 80000000,
            shared_clubs: ['Real Madrid'],
          },
        ],
      },
      ALL_PLAYERS: [
        { Name: 'Luka Modric', player_id: 19 },
        { Name: 'Toni Kroos', player_id: 8 },
      ],
    };
    tmCtx.window = tmCtx;
    tmCtx.globalThis = tmCtx;
    const tmPnpStub = tmCtx.FootyPassAndPlay;
    vm.runInNewContext(
      fs.readFileSync(path.join(ROOT, 'games', 'footy-pass-and-play.js'), 'utf8'),
      tmCtx,
      { filename: 'games/footy-pass-and-play.js' }
    );
    tmCtx.FootyPassAndPlay = { ...tmCtx.FootyPassAndPlay, ...tmPnpStub };
    vm.runInNewContext(tmSrc, tmCtx, { filename: 'src/engines/teammates.js' });
    assert.ok(typeof tmBootFn === 'function', 'teammates.js must register bootGame callback');
    tmBootFn({
      puzzleNum: 9,
      isBackInTime: false,
      maxBackDays: 1,
      gameData: tmCtx.TEAMMATES_DATA,
      allPlayers: tmCtx.ALL_PLAYERS,
    });
    if (typeof tmAdapter === 'function') tmAdapter = tmAdapter();
    assert.ok(tmAdapter, 'teammates.js must bind Pass & Play adapter');

    // Start PnP, score round 1 as P1 (Alex), then end match via revealAllRemaining()
    tmPnpActive = true;
    tmAdapter.resetBoardForMatch(null, { isRematch: false });
    getTmNode('guess-input').value = 'Luka Modric';
    getTmNode('submit-btn').click();
    await new Promise((r) => setImmediate(r));
    tmAdapter.revealAllRemaining();

    assert.strictEqual(
      getTmNode('inline-summary-card').classList.contains('hidden'),
      false,
      'teammates.js must show #inline-summary-card when Pass & Play ends'
    );
    assert.strictEqual(
      getTmNode('inline-share-btn').classList.contains('hidden'),
      true,
      'teammates.js must hide #inline-share-btn during Pass & Play end state'
    );
    assert.strictEqual(
      getTmNode('inline-modal-btn').classList.contains('hidden'),
      true,
      'teammates.js must hide #inline-modal-btn during Pass & Play end state'
    );
    const tmRows = getTmNode('inline-breakdown-list').children;
    assert.strictEqual(tmRows.length, 2, 'teammates.js must render all breakdown rows');
    assert.ok(
      tmRows[0].innerHTML.includes('fa-pnp-owner-badge') && tmRows[0].innerHTML.includes('Alex'),
      'teammates.js inline breakdown must include P1 owner badge for guessed row'
    );

    // Rematch must hide #inline-summary-card cleanly
    tmAdapter.resetBoardForMatch(null, { isRematch: true });
    assert.strictEqual(
      getTmNode('inline-summary-card').classList.contains('hidden'),
      true,
      'teammates.js rematch must hide #inline-summary-card'
    );

    // Exit to solo (already completed solo puzzle) must unhide solo share/modal buttons
    tmPnpActive = false;
    tmSavedResult = { score: 2, won: true, outcome: 'win' };
    tmAdapter.exitToSolo();
    assert.strictEqual(
      getTmNode('inline-summary-card').classList.contains('hidden'),
      false,
      'teammates.js solo completed state must show #inline-summary-card'
    );
    assert.strictEqual(
      getTmNode('inline-share-btn').classList.contains('hidden'),
      false,
      'teammates.js solo end state must restore #inline-share-btn visibility'
    );
    assert.strictEqual(
      getTmNode('inline-modal-btn').classList.contains('hidden'),
      false,
      'teammates.js solo end state must restore #inline-modal-btn visibility'
    );
  }

  {
    // More or Less engine VM check
    const molSrc = fs.readFileSync(path.join(ROOT, 'src/engines/more_or_less.js'), 'utf8');
    const molNodes = {};
    const getMolNode = (id, tag = 'div') => {
      if (!molNodes[id]) {
        molNodes[id] = createFakeElement(tag);
        molNodes[id].id = id;
      }
      return molNodes[id];
    };
    [
      'arena-section',
      'inline-summary-card',
      'inline-score-display',
      'inline-breakdown-list',
      'inline-share-btn',
      'inline-modal-btn',
      'give-up-btn',
      'round-counter-label',
      'score-counter-label',
      'progress-bar',
      'anchor-card',
      'challenger-card',
      'anchor-name',
      'anchor-meta',
      'anchor-flag',
      'anchor-stat-label',
      'anchor-stat-value',
      'anchor-img',
      'anchor-img-fallback',
      'challenger-name',
      'challenger-meta',
      'challenger-flag',
      'challenger-stat-label',
      'challenger-stat-value',
      'challenger-img',
      'challenger-img-fallback',
      'btn-more',
      'btn-less',
      'btn-more-label',
      'btn-less-label',
      'comparison-prompt',
      'lives-hearts',
      'lives-counter',
    ].forEach((id) => getMolNode(id));
    getMolNode('inline-summary-card').classList.add('hidden');

    let molPnpActive = false;
    let molAdapter = null;
    let molSavedResult = null;
    let molBootFn = null;
    const molCtx = {
      console,
      Date,
      Math,
      JSON,
      Map,
      Set,
      Array,
      Object,
      String,
      Number,
      Boolean,
      RegExp,
      Error,
      matchMedia: () => ({ matches: true }),
      setTimeout: () => 1,
      clearTimeout: () => {},
      document: {
        readyState: 'complete',
        getElementById: (id) => getMolNode(id),
        createElement: (tag) => createFakeElement(tag),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
      },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      FootyI18n: { tr: (_k, fb) => fb, t: (_k, fb) => fb },
      FootyPassAndPlay: {
        createOwnerBadgeElement: (owner) => {
          const span = createFakeElement('span');
          span.classList.add('fa-pnp-owner-badge');
          span.textContent = owner.name;
          return span;
        },
        onGuessResult: () => ({
          ended: false,
          owner: { index: 1, name: 'Sam', accent: '#059669' },
        }),
      },
      FootyEngineKit: {
        onReady: (fn) => fn(),
        onLeaguePackChange: () => {},
        createStandardUI: () => ({
          storage: new molCtx.FootyUI.FootyStorage(),
          modal: new molCtx.FootyUI.FootyModal(),
          livesCtrl: new molCtx.FootyUI.FootyLives({ initial: 5 }),
        }),
        onGuessResult: () => ({
          ended: false,
          owner: { index: 1, name: 'Sam', accent: '#059669' },
        }),
        isPassAndPlayActive: () => molPnpActive,
        bindPassAndPlay: (getter) => {
          molAdapter = getter;
        },
        bindGiveUpButton: () => {},
        bindLeaguePackChange: () => {},
        applySlotOwnerClass: (el, owner) => {
          if (owner) el.classList.add(owner.index === 0 ? 'fa-pnp-slot-p1' : 'fa-pnp-slot-p2');
        },
        getLeagueScope: () => '',
        readJsonStorage: () => null,
        writeJsonStorage: () => {},
        removeStorageKey: () => {},
        createPersistenceLifecycle: (cfg) => {
          const checkPlayed = () => {
            if (molSavedResult && typeof cfg.onAlreadyPlayed === 'function') {
              cfg.onAlreadyPlayed(molSavedResult, { isRestore: true, completedSnapshot: null });
              return true;
            }
            return false;
          };
          return {
            save: () => {},
            restore: () => {},
            checkPlayed,
            hydrate: () => checkPlayed(),
          };
        },
        onMatchEnd: () => {},
      },
      FootyUI: new Proxy(
        {
          bootGamePermalink: (_opts, fn) => {
            molBootFn = fn;
          },
          createSolveTimer: () => ({ restore: () => {}, destroy: () => {} }),
          isSpanishLocale: () => false,
          escapeHtml: (s) => String(s || ''),
          buildBackInTimeLinks: () => [],
          FootyStorage: function () {
            this.getPuzzleResult = () => molSavedResult;
            this.getInProgress = () => null;
            this.saveInProgress = () => {};
            this.recordResult = () => ({ streak: 1, bestStreak: 1 });
            this.getStats = () => ({ streak: 1, bestStreak: 1 });
          },
          FootyLives: function (opts) {
            let val = opts.initial;
            this.get = () => val;
            this.set = (n) => {
              val = n;
            };
            this.lose = (n = 1) => {
              val = Math.max(0, val - n);
            };
            this.isDead = () => val <= 0;
          },
          FootyModal: function () {
            this.show = () => {};
            this.hide = () => {};
          },
        },
        {
          get(target, prop) {
            return prop in target ? target[prop] : () => {};
          },
        }
      ),
      MORE_OR_LESS_DATA: {
        puzzle_num: 6,
        chain: [
          { name: 'Player A', stat_key: 'club_goals', stat_value: 100 },
          { name: 'Player B', stat_key: 'club_goals', stat_value: 150 },
          { name: 'Player C', stat_key: 'club_goals', stat_value: 80 },
        ],
      },
    };
    molCtx.window = molCtx;
    molCtx.globalThis = molCtx;
    const molPnpStub = molCtx.FootyPassAndPlay;
    vm.runInNewContext(
      fs.readFileSync(path.join(ROOT, 'games', 'footy-pass-and-play.js'), 'utf8'),
      molCtx,
      { filename: 'games/footy-pass-and-play.js' }
    );
    molCtx.FootyPassAndPlay = { ...molCtx.FootyPassAndPlay, ...molPnpStub };
    vm.runInNewContext(molSrc, molCtx, { filename: 'src/engines/more_or_less.js' });
    assert.ok(typeof molBootFn === 'function', 'more_or_less.js must register bootGame callback');
    molBootFn({
      puzzleNum: 6,
      isBackInTime: false,
      maxBackDays: 1,
      gameData: molCtx.MORE_OR_LESS_DATA,
    });
    if (typeof molAdapter === 'function') molAdapter = molAdapter();
    assert.ok(molAdapter, 'more_or_less.js must bind Pass & Play adapter');

    // Start PnP, guess round 1 as P2 (Sam), then end match via revealAllRemaining()
    molPnpActive = true;
    molAdapter.resetBoardForMatch(null, { isRematch: false });
    getMolNode('btn-more').click();
    molAdapter.revealAllRemaining();

    assert.strictEqual(
      getMolNode('inline-summary-card').classList.contains('hidden'),
      false,
      'more_or_less.js must show #inline-summary-card when Pass & Play ends'
    );
    assert.strictEqual(
      getMolNode('inline-share-btn').classList.contains('hidden'),
      true,
      'more_or_less.js must hide #inline-share-btn during Pass & Play end state'
    );
    assert.strictEqual(
      getMolNode('inline-modal-btn').classList.contains('hidden'),
      true,
      'more_or_less.js must hide #inline-modal-btn during Pass & Play end state'
    );
    const molRows = getMolNode('inline-breakdown-list').children;
    assert.strictEqual(molRows.length, 2, 'more_or_less.js must render all breakdown rows');
    assert.strictEqual(
      molRows[0].classList.contains('fa-pnp-slot-p2'),
      true,
      'more_or_less.js inline breakdown row must carry P2 owner class'
    );
    const molBadges = collectMatchingNodes(molRows[0], (n) =>
      n.classList?.contains?.('fa-pnp-owner-badge')
    );
    assert.strictEqual(molBadges.length, 1, 'more_or_less.js must render P2 owner badge element');
    assert.strictEqual(molBadges[0].textContent, 'Sam');

    // Rematch must hide #inline-summary-card cleanly
    molAdapter.resetBoardForMatch(null, { isRematch: true });
    assert.strictEqual(
      getMolNode('inline-summary-card').classList.contains('hidden'),
      true,
      'more_or_less.js rematch must hide #inline-summary-card'
    );

    // Exit to solo (already completed solo puzzle) must restore solo share/modal buttons
    molPnpActive = false;
    molSavedResult = { score: 2, won: true, outcome: 'win' };
    molAdapter.exitToSolo();
    assert.strictEqual(
      getMolNode('inline-summary-card').classList.contains('hidden'),
      false,
      'more_or_less.js solo completed state must show #inline-summary-card'
    );
    assert.strictEqual(
      getMolNode('inline-share-btn').classList.contains('hidden'),
      false,
      'more_or_less.js solo end state must restore #inline-share-btn visibility'
    );
    assert.strictEqual(
      getMolNode('inline-modal-btn').classList.contains('hidden'),
      false,
      'more_or_less.js solo end state must restore #inline-modal-btn visibility'
    );
  }

  // ── Regression: Pack filtering, Club Connect revealed answer, and deferred turn timer ──
  {
    const {
      pnp,
      fetchedUrls,
      document: doc,
    } = createTestEnv({
      pathname: '/games/club_connect.html',
    });
    const origGetById = doc.getElementById.bind(doc);
    const modalEls = {};
    doc.getElementById = (id) => {
      const found = origGetById(id);
      if (found) return found;
      if (!modalEls[id]) modalEls[id] = createFakeElement('div');
      return modalEls[id];
    };

    // 1. resolveGamePageUrl sanitizes incompatible league packs
    assert.strictEqual(
      pnp.resolveGamePageUrl('club_connect', 'world-cup').includes('league=world-cup'),
      false,
      'resolveGamePageUrl must strip world-cup for club_connect'
    );
    assert.strictEqual(
      pnp
        .resolveGamePageUrl('club_connect', 'champions-league')
        .includes('league=champions-league'),
      true,
      'resolveGamePageUrl must preserve compatible champions-league pack for club_connect'
    );
    assert.strictEqual(
      pnp.resolveGamePageUrl('linem_up', 'europa-league').includes('league=europa-league'),
      true,
      'resolveGamePageUrl must preserve compatible europa-league pack for linem_up'
    );

    // 2. renderResultModal filters excluded packs and renders getRevealedAnswer()
    const ccAdapter = {
      gameId: 'club_connect',
      initialLives: 3,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => 42,
      getRevealedAnswer: () => ({ label: 'THE MYSTERY CLUB WAS', value: 'Mainz 05' }),
      resetBoardForMatch() {},
      revealAllRemaining() {},
      exitToSolo() {},
    };
    pnp.startMatch(ccAdapter, {
      p1Name: 'Alice',
      p2Name: 'Bob',
      livesPerPlayer: 3,
      shotClockSeconds: 15,
    });
    pnp.onMatchEnd({ reason: 'manual_end' });
    const resultModal = origGetById('fa-pnp-result-modal');
    assert.ok(resultModal, 'club_connect result modal must mount');
    assert.strictEqual(
      resultModal.innerHTML.includes('value="world-cup"'),
      false,
      'club_connect result modal pack select must exclude world-cup'
    );
    assert.strictEqual(
      resultModal.innerHTML.includes('value="champions-league"'),
      true,
      'club_connect result modal pack select must include champions-league'
    );
    assert.strictEqual(
      resultModal.innerHTML.includes('id="fa-pnp-result-answer"'),
      true,
      'result modal must render #fa-pnp-result-answer when getRevealedAnswer() returns a value'
    );
    assert.strictEqual(
      resultModal.innerHTML.includes('THE MYSTERY CLUB WAS') &&
        resultModal.innerHTML.includes('Mainz 05'),
      true,
      'result modal must include revealed answer label and club name'
    );

    // 2b. Played With & Player Chain getRevealedAnswer() render #fa-pnp-result-answer (and omit when null)
    for (const [gameId, playerName] of [
      ['played_with', 'Marquinhos'],
      ['player_chain', 'Mohammed Kudus'],
    ]) {
      const modalAdapter = {
        gameId,
        initialLives: 3,
        anchorSelector: '#fa-guess-panel',
        getPuzzleNum: () => 42,
        getRevealedAnswer: () => ({ label: 'THE MYSTERY PLAYER WAS', value: playerName }),
        resetBoardForMatch() {},
        revealAllRemaining() {},
        exitToSolo() {},
      };
      pnp.startMatch(modalAdapter, {
        p1Name: 'Alice',
        p2Name: 'Bob',
        livesPerPlayer: 3,
        shotClockSeconds: 15,
      });
      pnp.onMatchEnd({ reason: 'manual_end' });
      const modal = origGetById('fa-pnp-result-modal');
      assert.ok(modal, `${gameId} result modal must mount`);
      assert.strictEqual(
        modal.innerHTML.includes('id="fa-pnp-result-answer"'),
        true,
        `${gameId} result modal must render #fa-pnp-result-answer`
      );
      assert.strictEqual(
        modal.innerHTML.includes('THE MYSTERY PLAYER WAS') && modal.innerHTML.includes(playerName),
        true,
        `${gameId} result modal must include revealed answer label and player name`
      );

      const emptyAdapter = { ...modalAdapter, getRevealedAnswer: () => null };
      pnp.startMatch(emptyAdapter, {
        p1Name: 'Alice',
        p2Name: 'Bob',
        livesPerPlayer: 3,
        shotClockSeconds: 15,
      });
      pnp.onMatchEnd({ reason: 'manual_end' });
      const emptyModal = origGetById('fa-pnp-result-modal');
      assert.strictEqual(
        emptyModal.innerHTML.includes('id="fa-pnp-result-answer"'),
        false,
        `${gameId} result modal must omit #fa-pnp-result-answer when getRevealedAnswer() returns null`
      );
    }

    // 2c. Transfer Destination adapter with supportsHints: false omits HUD hint pills
    const tdEnv = createTestEnv({ pathname: '/games/transfer_destination.html' });
    const tdAdapter = {
      gameId: 'transfer_destination',
      initialLives: 3,
      supportsHints: false,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => 42,
      resetBoardForMatch() {},
      revealAllRemaining() {},
      exitToSolo() {},
    };
    tdEnv.pnp.startMatch(tdAdapter, {
      p1Name: 'Alice',
      p2Name: 'Bob',
      livesPerPlayer: 3,
      shotClockSeconds: 15,
    });
    const tdHud = tdEnv.document.getElementById('fa-pnp-hud');
    assert.ok(tdHud, 'transfer_destination HUD must mount');
    assert.strictEqual(
      tdHud.innerHTML.includes('fa-pnp-hint-pill') || tdHud.innerHTML.includes('fa-pnp-hint-0'),
      false,
      'transfer_destination HUD must not render hint pills when supportsHints is false'
    );
    pnp.startMatch(ccAdapter, {
      p1Name: 'Alice',
      p2Name: 'Bob',
      livesPerPlayer: 3,
      shotClockSeconds: 15,
    });

    // 3. rematch guards incompatible requestedPack (falls back to '' instead of fetching world-cup)
    fetchedUrls.length = 0;
    await pnp.rematch(null, { packSlug: 'world-cup' });
    assert.strictEqual(
      fetchedUrls.some((u) => u.includes('world-cup')),
      false,
      'rematch must not fetch excluded world-cup pack for club_connect'
    );

    // 4. switchGameBtn sanitizes chosenPack against targetGameId
    const {
      window: switchWin,
      pnp: switchPnp,
      document: switchDoc,
    } = createTestEnv({
      pathname: '/games/player_chain.html',
    });
    let navigatedUrl = '';
    switchWin.location.assign = (u) => {
      navigatedUrl = u;
    };
    const origSwitchGetById = switchDoc.getElementById.bind(switchDoc);
    const switchEls = {};
    switchDoc.getElementById = (id) => {
      const found = origSwitchGetById(id);
      if (found) return found;
      if (!switchEls[id]) switchEls[id] = createFakeElement('div');
      return switchEls[id];
    };
    const pcAdapter = {
      gameId: 'player_chain',
      initialLives: 3,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => 10,
      resetBoardForMatch() {},
      revealAllRemaining() {},
      exitToSolo() {},
    };
    switchPnp.startMatch(pcAdapter, {
      p1Name: 'A',
      p2Name: 'B',
      livesPerPlayer: 3,
      packSlug: 'world-cup',
    });
    switchPnp.onMatchEnd({ reason: 'manual_end' });
    switchEls['fa-pnp-game-select'].value = 'club_connect';
    switchEls['fa-pnp-result-pack-select'].value = 'world-cup';
    switchEls['fa-pnp-switch-game-btn'].click();
    assert.ok(
      navigatedUrl.includes('club_connect.html?mode=pass-and-play'),
      'switchGameBtn must navigate to target game'
    );
    assert.strictEqual(
      navigatedUrl.includes('league=world-cup'),
      false,
      'switchGameBtn must drop incompatible world-cup pack when switching to club_connect'
    );

    // 5. deferTurnTimer holds shot clock until startTurnTimer() is called
    const { pnp: timerPnp, kit: timerKit } = createTestEnv({
      pathname: '/games/more_or_less.html',
    });
    const molTimerAdapter = {
      gameId: 'more_or_less',
      initialLives: 3,
      anchorSelector: '#arena-section',
      getPuzzleNum: () => 5,
      resetBoardForMatch() {},
      revealAllRemaining() {},
      exitToSolo() {},
    };
    timerPnp.startMatch(molTimerAdapter, {
      p1Name: 'P1',
      p2Name: 'P2',
      livesPerPlayer: 3,
      shotClockSeconds: 15,
    });
    assert.strictEqual(timerPnp.isTimerRunning(), true, 'timer must run after startMatch');
    timerPnp.onGuessResult({ isCorrect: true, deferTurnTimer: true });
    assert.strictEqual(
      timerPnp.isTimerRunning(),
      false,
      'onGuessResult({ deferTurnTimer: true }) must not start shot clock interval immediately'
    );
    assert.strictEqual(
      timerPnp.getState().turnTimeRemaining,
      15,
      'turnTimeRemaining must reset to full shotClockSeconds while deferred'
    );
    assert.strictEqual(
      typeof timerPnp.startTurnTimer,
      'function',
      'FootyPassAndPlay must export startTurnTimer'
    );
    assert.strictEqual(
      typeof timerKit.startTurnTimer,
      'function',
      'FootyEngineKit must forward startTurnTimer'
    );
    timerKit.startTurnTimer();
    assert.strictEqual(
      timerPnp.isTimerRunning(),
      true,
      'startTurnTimer() must resume the shot clock interval'
    );
    timerPnp.exitToSolo();
  }

  // 26. Async FootyDialogProxy.open preserves in-dialog focus moved before dialog chunk resolves
  {
    const { pnp, window: win } = createTestEnv({
      pathname: '/games/top_transfers.html',
      search: '?mode=pass-and-play',
    });
    const doc = win.document;
    const modalEls = Object.create(null);
    const origGetById = doc.getElementById.bind(doc);
    let resolveDialogLoad = null;
    let resolvedInitialFocus = null;
    let pendingOpts = null;

    doc.getElementById = (id) => {
      const existing = origGetById(id);
      if (existing) return existing;
      if (id === 'fa-pnp-p1-input' || id === 'fa-pnp-p2-input') {
        if (!modalEls[id]) {
          modalEls[id] = createFakeElement('input');
          modalEls[id].id = id;
        }
        return modalEls[id];
      }
      return null;
    };

    win.FootyUI.FootyDialog = {
      open: (el, opts) => {
        el.contains = (node) =>
          node === el ||
          node === modalEls['fa-pnp-p1-input'] ||
          node === modalEls['fa-pnp-p2-input'];
        pendingOpts = opts;
        return new Promise((resolve) => {
          resolveDialogLoad = () => {
            resolvedInitialFocus = pendingOpts.initialFocus;
            resolve({ el });
          };
        });
      },
      close: () => true,
      isOpen: () => false,
    };

    const adapter = {
      gameId: 'top_transfers',
      initialLives: 5,
      anchorSelector: '#arena-section',
      getPuzzleNum: () => 1,
      resetBoardForMatch() {},
      revealAllRemaining() {},
      exitToSolo() {},
    };

    pnp.openSetup(adapter);
    const setupModal = origGetById('fa-pnp-setup-modal');
    assert.ok(setupModal, 'async FootyDialog setup modal must mount');
    assert.strictEqual(
      pendingOpts.initialFocus,
      modalEls['fa-pnp-p1-input'],
      'initialFocus must start as p1Input before user moves focus'
    );

    // User moves focus to p2Input while dialog chunk is still loading
    (setupModal.listeners.focusin || []).forEach((fn) =>
      fn({ target: modalEls['fa-pnp-p2-input'] })
    );
    resolveDialogLoad();
    await new Promise((r) => setTimeout(r, 0));

    assert.strictEqual(
      resolvedInitialFocus,
      modalEls['fa-pnp-p2-input'],
      'async FootyDialog.open must preserve p2Input focus instead of stealing focus back to p1Input'
    );
    assert.strictEqual(
      (setupModal.listeners.focusin || []).length,
      0,
      'pending focusin listener must be cleaned up after dialog chunk resolves'
    );
  }

  // 29. This & That board exhaustion after manual reveal (Pass & Play, Solo, and VAR approval)
  {
    const TAT_SRC = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'this_and_that.js'), 'utf8');

    function createTatHarness({ answers, validPlayerIds, extraPlayers = [], search = '' }) {
      const env = createTestEnv({
        pathname: '/games/this_and_that.html',
        search,
      });
      const { window: win, document: doc, pnp, kit } = env;

      const requiredIds = [
        'fa-guess-panel',
        'guess-input',
        'submit-btn',
        'answers-grid',
        'found-count',
        'total-count',
        'board-status-text',
        'endgame-summary-section',
        'add-life-btn',
        'give-up-btn',
        'give-up-trigger-btn',
        'statement-a-display',
        'statement-b-display',
        'lives-container',
        'wrong-guesses-container',
        'autocomplete-dropdown',
        'reopen-modal-btn',
        'puzzle-badge',
        'modal-best',
      ];
      for (const id of requiredIds) {
        if (!doc.getElementById(id)) {
          const el = createFakeElement(id === 'guess-input' ? 'input' : 'div');
          el.id = id;
          doc.body.appendChild(el);
        }
      }

      const storageCalls = { recordResult: [], saveInProgress: [], clearInProgress: [] };
      const fakeStorage = {
        getResult: () => null,
        getPuzzleResult: () => null,
        getCompletedState: () => null,
        getArchiveState: () => null,
        getInProgress: () => null,
        loadInProgress: () => null,
        getPendingLoss: () => null,
        savePendingLoss: () => {},
        clearPendingLoss: () => {},
        recordResult: (...args) => {
          storageCalls.recordResult.push(args);
          return { played: 1, won: 0, currentStreak: 0, maxStreak: 0 };
        },
        saveInProgress: (...args) => storageCalls.saveInProgress.push(args),
        clearInProgress: (...args) => storageCalls.clearInProgress.push(args),
        getStats: () => ({ played: 0, won: 0, currentStreak: 0, maxStreak: 0 }),
      };

      let lastConfirmOpts = null;
      let lastFeedbackOpts = null;
      let lastModalOpts = null;
      const wrongList = [];

      const livesStub = (() => {
        let lives = 5;
        return {
          get: () => lives,
          lose: () => {
            lives = Math.max(0, lives - 1);
          },
          add: (n = 1) => {
            lives += n;
          },
          reset: (n = 5) => {
            lives = n;
          },
          set: (n) => {
            lives = n;
          },
          isDead: () => lives <= 0,
          setDisabled: () => {},
        };
      })();

      const wrongGuessesStub = {
        add: (p) => wrongList.push(p),
        has: (p) =>
          wrongList.some(
            (w) =>
              (w && w.Name ? w.Name : String(w)).toLowerCase() ===
              (p && p.Name ? p.Name : String(p)).toLowerCase()
          ),
        delete: (p) => {
          const idx = wrongList.indexOf(p);
          if (idx !== -1) wrongList.splice(idx, 1);
        },
        clear: () => {
          wrongList.length = 0;
        },
        getGuesses: () => wrongList.slice(),
        refreshVarButtons: () => {},
      };

      Object.assign(win.FootyI18n, {
        t: (_k, fb) => fb,
        getLang: () => 'en',
      });

      Object.assign(win.FootyUI, {
        normalizeStr: (s) =>
          String(s || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .trim(),
        escapeHtml: (s) => String(s || ''),
        bootGamePermalink: (cfg, cb) =>
          cb({
            gameData: cfg.embeddedData,
            puzzleNum: cfg.embeddedPuzzleNum,
            puzzleId: cfg.embeddedPuzzleId,
            isBackInTime: false,
            dayOffset: 0,
          }),
        FootyStorage: function FootyStorageStub() {
          return fakeStorage;
        },
        FootyLives: function FootyLivesStub() {
          return livesStub;
        },
        FootyWrongGuesses: function FootyWrongGuessesStub() {
          return wrongGuessesStub;
        },
        FootyDropdown: function FootyDropdownStub() {
          return {
            getSelected: () => null,
            clearSelection: () => {},
            getTopMatch: () => null,
            resolveMatch: async () => null,
          };
        },
        FootyModal: function FootyModalStub() {
          return {
            show: (opts) => {
              lastModalOpts = opts;
            },
            hide: () => {},
            open: (opts) => {
              lastModalOpts = opts;
            },
          };
        },
        confirm: (opts) => {
          lastConfirmOpts = opts;
          if (opts && typeof opts.onConfirm === 'function') opts.onConfirm();
        },
        showFeedback: (opts) => {
          lastFeedbackOpts = opts;
        },
        announceReveal: () => {},
        shakeElement: () => {},
        playSfx: () => {},
        initHeader: () => {},
        initHowToPlay: () => {},
        initAccentColor: () => {},
        initDayNavigation: () => {},
        buildBackInTimeLinks: () => [],
        isPlayerMatch: () => false,
        resolveBoardAwarePlayer: async ({ rawGuess }) =>
          allPlayers.find(
            (p) => win.FootyUI.normalizeStr(p.Name) === win.FootyUI.normalizeStr(rawGuess)
          ) || null,
      });

      const allPlayers = [
        ...answers.map((Name, idx) => ({
          Name,
          player_id: validPlayerIds ? validPlayerIds[idx] : `pid_${idx}`,
        })),
        ...extraPlayers,
      ];

      const puzzleData = {
        category: 'club_club',
        statement_a: 'Played for Barcelona',
        statement_b: 'Played for Real Madrid',
        total_answers: answers.length,
        answer_names: answers.slice(),
        ...(validPlayerIds ? { valid_player_ids: validPlayerIds.slice() } : {}),
        answer_details: answers.map((name) => ({
          name,
          nationality: 'Brazil',
          position: 'Attack',
        })),
      };

      const ctx = vm.createContext({
        window: win,
        document: doc,
        localStorage: win.localStorage,
        sessionStorage: win.sessionStorage,
        FootyUI: win.FootyUI,
        FootyI18n: win.FootyI18n,
        FootyEngineKit: kit,
        FootyPassAndPlay: pnp,
        FootyStorage: fakeStorage,
        DAILY_THISANDTHAT_GAME: puzzleData,
        ALL_PLAYERS: allPlayers,
        PUZZLE_NUMBER: 42,
        PUZZLE_ID: 42,
        IS_BACK_IN_TIME: false,
        DAY_OFFSET: 0,
        MAX_BACK_DAYS: 7,
        URL,
        URLSearchParams,
        console,
        setTimeout,
        clearTimeout,
        setInterval: env.intervals ? (fn, ms) => setInterval(fn, ms) : setInterval,
        clearInterval,
      });

      // Mirror createAnswerCard children into doc.getElementById lookup via createElement
      const origCreateElement = doc.createElement.bind(doc);
      doc.createElement = (tag) => {
        const el = origCreateElement(tag);
        let htmlVal = '';
        Object.defineProperty(el, 'innerHTML', {
          get: () => htmlVal,
          set: (val) => {
            htmlVal = String(val || '');
            // Parse id="..." attributes so revealPlayerCard can find card-name-i, card-status-i, etc.
            const re = /id="([^"]+)"/g;
            let m;
            while ((m = re.exec(htmlVal)) !== null) {
              if (!findById(el, m[1])) {
                const child = createFakeElement('span');
                child.id = m[1];
                el.appendChild(child);
              }
            }
          },
          configurable: true,
        });
        return el;
      };

      vm.runInContext(TAT_SRC, ctx);

      return {
        env,
        win,
        doc,
        pnp,
        kit,
        storageCalls,
        getLastConfirmOpts: () => lastConfirmOpts,
        getLastFeedbackOpts: () => lastFeedbackOpts,
        getLastModalOpts: () => lastModalOpts,
        async submit(name) {
          const inp = doc.getElementById('guess-input');
          inp.value = name;
          doc.getElementById('submit-btn').click();
          await new Promise((r) => setTimeout(r, 0));
        },
      };
    }

    // 29a. Pass & Play: manual reveal + final remaining guess ends match with zero persistence
    {
      const h = createTatHarness({
        answers: ['Ronaldo', 'Luis Figo', 'Michael Laudrup'],
        validPlayerIds: ['p1', 'p2', 'p3'],
        search: '?mode=pass-and-play',
      });
      const baseLsWrites = h.env.getLsWrites();

      // Start Pass & Play match using the engine's auto-bound adapter
      await new Promise((r) => setTimeout(r, 20));
      const started = h.pnp.startMatch({ p1Name: 'Alex', p2Name: 'Sam', packSlug: '' });
      assert.ok(started, 'Pass & Play match must start on This & That');
      assert.strictEqual(h.kit.isPassAndPlayActive(), true);

      // Manually reveal slot 0 (Ronaldo)
      h.win.revealPlayerCardManual(0);
      assert.strictEqual(
        h.pnp.getState().ended,
        false,
        'match must stay active after 1/3 revealed'
      );

      // Guess slot 1 (Luis Figo)
      await h.submit('Luis Figo');
      assert.strictEqual(h.pnp.getState().ended, false, 'match must stay active after 2/3 covered');

      // Guess final remaining slot 2 (Michael Laudrup) -> board is now exhausted (2 guessed + 1 revealed = 3)
      await h.submit('Michael Laudrup');
      assert.strictEqual(
        h.pnp.getState().ended,
        true,
        'Pass & Play match must end immediately when final unrevealed card is guessed after a manual reveal'
      );
      assert.ok(
        h.doc.getElementById('fa-pnp-result-modal'),
        'Pass & Play result modal must be rendered on board exhaustion'
      );
      assert.strictEqual(
        h.doc.getElementById('fa-guess-panel').style.display,
        'none',
        'guess panel must hide once Pass & Play match ends'
      );
      const finalCardStatus = h.doc.getElementById('card-status-2');
      assert.ok(
        finalCardStatus && !String(finalCardStatus.innerHTML || '').includes('MISSED'),
        'final guessed card must not be overwritten as missed during match end'
      );
      assert.strictEqual(
        h.storageCalls.recordResult.length,
        0,
        'Pass & Play must make zero FootyStorage.recordResult writes'
      );
      assert.strictEqual(
        h.storageCalls.saveInProgress.length,
        0,
        'Pass & Play must make zero FootyStorage.saveInProgress writes'
      );
      assert.strictEqual(
        h.env.getLsWrites(),
        baseLsWrites,
        'Pass & Play must make zero localStorage writes'
      );
    }

    // 29b. Solo: manual reveal + final remaining guess ends game without "All players found!"
    {
      const h = createTatHarness({
        answers: ['Ronaldo', 'Luis Figo', 'Michael Laudrup'],
        validPlayerIds: ['p1', 'p2', 'p3'],
      });

      h.win.revealPlayerCardManual(0);
      await h.submit('Luis Figo');
      assert.strictEqual(
        h.doc.getElementById('fa-guess-panel').style.display,
        undefined,
        'Solo game must remain active while 1 card is still hidden'
      );

      await h.submit('Michael Laudrup');
      assert.strictEqual(
        h.doc.getElementById('fa-guess-panel').style.display,
        'none',
        'Solo game must end immediately when final unrevealed card is guessed after a manual reveal'
      );
      assert.strictEqual(
        h.doc.getElementById('board-status-text').textContent,
        '2 / 3 players found',
        'Solo board status must show 2 / 3 players found instead of All players found!'
      );
      assert.strictEqual(h.storageCalls.recordResult.length, 1, 'Solo completion must record once');
      assert.strictEqual(
        h.storageCalls.recordResult[0][1],
        false,
        'Solo completion with manual reveal must not be marked as a full win'
      );
    }

    // 29c. Solo: VAR approval after manual reveal ends game when board is exhausted
    {
      const h = createTatHarness({
        answers: ['Ronaldo', 'Luis Figo'],
        validPlayerIds: ['p1', 'p2'],
        extraPlayers: [{ Name: 'Figo Alias', player_id: null }],
      });

      // Wrong guess captures VAR callback
      await h.submit('Figo Alias');
      const fb = h.getLastFeedbackOpts();
      assert.ok(
        fb && typeof fb.onVarAccepted === 'function',
        'wrong guess must expose onVarAccepted'
      );

      // Manually reveal slot 0 (Ronaldo)
      h.win.revealPlayerCardManual(0);
      assert.notStrictEqual(
        h.doc.getElementById('fa-guess-panel').style.display,
        'none',
        'game must stay active with 1 hidden slot remaining'
      );

      // VAR approves slot 1 (p2 -> Luis Figo)
      const approved = fb.onVarAccepted({
        accepted: true,
        player_id: 'p2',
        reason: 'Verified both Barcelona and Real Madrid senior appearances.',
        statement_a_evidence: 'Played for Barcelona 1995-2000',
        statement_b_evidence: 'Played for Real Madrid 2000-2005',
      });
      assert.strictEqual(approved, true, 'VAR approval must succeed');
      assert.strictEqual(
        h.doc.getElementById('fa-guess-panel').style.display,
        'none',
        'game must end immediately when VAR approval exhausts the board after a manual reveal'
      );
      assert.strictEqual(
        h.doc.getElementById('board-status-text').textContent,
        '1 / 2 players found',
        'VAR exhaustion after manual reveal must not display All players found!'
      );
    }

    // 29d. Solo: VAR approval for a slot that was already manually revealed must not double-count or end early
    {
      const h = createTatHarness({
        answers: ['Ronaldo', 'Luis Figo'],
        validPlayerIds: ['p1', 'p2'],
        extraPlayers: [{ Name: 'R9 Alias', player_id: null }],
      });

      await h.submit('R9 Alias');
      const fb = h.getLastFeedbackOpts();
      assert.ok(fb && typeof fb.onVarAccepted === 'function');

      // User manually reveals slot 0 (Ronaldo) while VAR is pending
      h.win.revealPlayerCardManual(0);

      // Pending VAR appeal resolves for slot 0 (p1 -> Ronaldo)
      const approved = fb.onVarAccepted({
        accepted: true,
        player_id: 'p1',
        reason: 'Verified both Barcelona and Real Madrid senior appearances.',
        statement_a_evidence: 'Played for Barcelona 1996-1997',
        statement_b_evidence: 'Played for Real Madrid 2002-2007',
      });
      assert.strictEqual(approved, true);
      assert.notStrictEqual(
        h.doc.getElementById('fa-guess-panel').style.display,
        'none',
        'VAR approval for an already manually revealed slot must not double-count and end the board early'
      );

      // Guessing slot 1 (Luis Figo) now completes all 2 slots as a full win
      await h.submit('Luis Figo');
      assert.strictEqual(
        h.doc.getElementById('fa-guess-panel').style.display,
        'none',
        'game must end once remaining slot is guessed'
      );
      assert.strictEqual(
        h.doc.getElementById('board-status-text').textContent,
        'All players found!',
        'all 2 slots solved after VAR overrode manual reveal must count as full win'
      );
    }
  }

  // ── 30. FootyLeagueMode.LEAGUE_MODES parity and LATAM pack (Brasileirão / Copa Libertadores) regression coverage ──
  {
    const leagueModeSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-league-mode.js'), 'utf8');
    const lmWin = {
      location: {
        pathname: '/games/top_transfers.html',
        search: '',
        href: 'https://playmaker.best/games/top_transfers.html',
      },
      document: {
        readyState: 'complete',
        documentElement: { lang: 'en' },
        head: createFakeElement('head'),
        body: createFakeElement('body'),
        createElement: createFakeElement,
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
      },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      addEventListener() {},
      removeEventListener() {},
    };
    lmWin.window = lmWin;
    lmWin.globalThis = lmWin;
    vm.runInNewContext(leagueModeSrc, {
      window: lmWin,
      globalThis: lmWin,
      document: lmWin.document,
      location: lmWin.location,
      localStorage: lmWin.localStorage,
      sessionStorage: lmWin.sessionStorage,
      URLSearchParams,
      URL,
      console,
      setTimeout,
      clearTimeout,
    });
    const leagueModes = lmWin.FootyLeagueMode?.LEAGUE_MODES;
    assert.ok(
      leagueModes && typeof leagueModes === 'object',
      'FootyLeagueMode.LEAGUE_MODES must be defined'
    );

    const envWithoutLm = createTestEnv({ pathname: '/games/top_transfers.html' });
    const envWithLm = createTestEnv({ pathname: '/games/top_transfers.html' });
    envWithLm.window.FootyLeagueMode = { LEAGUE_MODES: leagueModes };

    const pnpSlugs = new Set(envWithoutLm.pnp.LEAGUE_PACKS.map((p) => p.slug).filter(Boolean));
    for (const slug of Object.keys(leagueModes)) {
      assert.strictEqual(
        pnpSlugs.has(slug),
        true,
        `FootyPassAndPlay.LEAGUE_PACKS must include FootyLeagueMode slug "${slug}"`
      );
      const supportedModes = new Set(leagueModes[slug]);
      for (const game of envWithoutLm.pnp.SUPPORTED_GAMES) {
        const expected = supportedModes.has(game.id);
        const urlWithLm = envWithLm.pnp.resolveGamePageUrl(game.id, slug);
        const urlWithoutLm = envWithoutLm.pnp.resolveGamePageUrl(game.id, slug);
        assert.strictEqual(
          urlWithLm.includes(`league=${encodeURIComponent(slug)}`),
          expected,
          `With FootyLeagueMode loaded, "${slug}" on "${game.id}" compatibility must be ${expected}`
        );
        assert.strictEqual(
          urlWithoutLm.includes(`league=${encodeURIComponent(slug)}`),
          expected,
          `Without FootyLeagueMode loaded, PACK_EXCLUDED_MODES fallback for "${slug}" on "${game.id}" must be ${expected}`
        );
      }
    }

    const latamPacks = [
      {
        slug: 'brasileirao',
        en: 'Brasileirão Pack',
        es: 'Pack Brasileirão',
        pt: 'Pack Brasileirão',
      },
      {
        slug: 'copa-libertadores',
        en: 'Copa Libertadores Pack',
        es: 'Pack Copa Libertadores',
        pt: 'Pack Copa Libertadores',
      },
    ];

    for (const pack of latamPacks) {
      // 30a. openSetup defaults to active LATAM league slug and renders localized pack option
      {
        const { pnp, document: doc } = createTestEnv({
          lang: 'pt',
          pathname: '/pt/games/top_transfers.html',
          search: `?league=${pack.slug}`,
          leagueModeActive: {
            slug: pack.slug,
            gameId: 'top_transfers',
            leagueName: pack.pt,
            index: 0,
            total: 2,
            puzzleNum: 1,
            puzzleId: `${pack.slug}-1`,
          },
        });
        const adapter = {
          gameId: 'top_transfers',
          initialLives: 5,
          anchorSelector: '#fa-guess-panel',
          getPuzzleNum: () => 1,
          resetBoardForMatch() {},
          revealAllRemaining() {},
          exitToSolo() {},
        };
        pnp.openSetup(adapter);
        const setupModal = doc.getElementById('fa-pnp-setup-modal');
        assert.ok(setupModal, `setup modal must mount for ${pack.slug}`);
        assert.strictEqual(
          setupModal.innerHTML.includes(`value="${pack.slug}" selected`),
          true,
          `openSetup must default pack selector to "${pack.slug}" when active league is ${pack.slug}`
        );
        assert.strictEqual(
          setupModal.innerHTML.includes(pack.pt),
          true,
          `openSetup must include localized PT label "${pack.pt}"`
        );
      }

      // 30b. Round 2 rematch advances to Puzzle #2 instead of resetting to Puzzle #1
      {
        const latamFetch = async (url) => {
          if (url.includes(`league-packs/${pack.slug}/top_transfers/index.json`)) {
            return {
              ok: true,
              json: async () => ({ count: 2, chunk_size: 10, version: 'v1' }),
            };
          }
          if (url.includes(`league-packs/${pack.slug}/top_transfers/c0.json`)) {
            return {
              ok: true,
              json: async () => ({
                puzzles: [
                  { id: `${pack.slug}-tt-1`, puzzle_num: 1, data: { answers: ['Player 1'] } },
                  { id: `${pack.slug}-tt-2`, puzzle_num: 2, data: { answers: ['Player 2'] } },
                ],
              }),
            };
          }
          return { ok: false, status: 404 };
        };
        const { pnp, document: doc } = createTestEnv({
          lang: 'es',
          pathname: '/es/games/top_transfers.html',
          search: `?league=${pack.slug}`,
          fetch: latamFetch,
          leagueModeActive: {
            slug: pack.slug,
            gameId: 'top_transfers',
            leagueName: pack.es,
            index: 0,
            total: 2,
            puzzleNum: 1,
            puzzleId: `${pack.slug}-tt-1`,
          },
        });
        const resetCalls = [];
        const adapter = {
          gameId: 'top_transfers',
          initialLives: 5,
          anchorSelector: '#fa-guess-panel',
          getPuzzleNum: () => 1,
          resetBoardForMatch(newData, meta) {
            resetCalls.push({ newData, meta });
          },
          revealAllRemaining() {},
          exitToSolo() {},
        };
        pnp.startMatch(adapter, { p1Name: 'Ana', p2Name: 'Luis', livesPerPlayer: 5 });
        pnp.onMatchEnd({ reason: 'manual_end' });
        const resultModal = doc.getElementById('fa-pnp-result-modal');
        assert.ok(resultModal, `result modal must mount for ${pack.slug}`);
        assert.strictEqual(
          resultModal.innerHTML.includes(`value="${pack.slug}" selected`),
          true,
          `result modal pack select must preserve "${pack.slug}" as selected`
        );

        await pnp.rematch(null, { packSlug: pack.slug });
        const st = pnp.getState();
        assert.strictEqual(st.packSlug, pack.slug, `rematch must retain packSlug "${pack.slug}"`);
        assert.strictEqual(st.packIndex, 1, `rematch must advance ${pack.slug} to packIndex 1`);
        assert.strictEqual(st.puzzleNum, 2, `rematch must advance ${pack.slug} to puzzleNum 2`);
        assert.ok(
          st.puzzleLabel.includes(pack.es) && st.puzzleLabel.includes('#2'),
          `rematch puzzleLabel must include "${pack.es}" and "#2" (got "${st.puzzleLabel}")`
        );
        const lastReset = resetCalls[resetCalls.length - 1];
        assert.strictEqual(
          lastReset.meta.restoreInitial,
          false,
          `rematch for ${pack.slug} must not restore initial Puzzle #1`
        );
      }

      // 30c. switchGameBtn preserves LATAM pack for supported games and strips it for unsupported games
      {
        const {
          window: swWin,
          pnp: swPnp,
          document: swDoc,
        } = createTestEnv({
          pathname: '/games/top_transfers.html',
        });
        let navigatedUrl = '';
        swWin.location.assign = (u) => {
          navigatedUrl = u;
        };
        const origGetById = swDoc.getElementById.bind(swDoc);
        const swEls = {};
        swDoc.getElementById = (id) => {
          const found = origGetById(id);
          if (found) return found;
          if (!swEls[id]) swEls[id] = createFakeElement('div');
          return swEls[id];
        };
        const ttAdapter = {
          gameId: 'top_transfers',
          initialLives: 3,
          anchorSelector: '#fa-guess-panel',
          getPuzzleNum: () => 1,
          resetBoardForMatch() {},
          revealAllRemaining() {},
          exitToSolo() {},
        };
        swPnp.startMatch(ttAdapter, {
          p1Name: 'A',
          p2Name: 'B',
          livesPerPlayer: 3,
          packSlug: pack.slug,
        });
        swPnp.onMatchEnd({ reason: 'manual_end' });

        // Supported target game: teammates -> preserves league param
        swEls['fa-pnp-game-select'].value = 'teammates';
        swEls['fa-pnp-result-pack-select'].value = pack.slug;
        swEls['fa-pnp-switch-game-btn'].click();
        assert.strictEqual(
          navigatedUrl.includes(`teammates.html?mode=pass-and-play&league=${pack.slug}`),
          true,
          `switchGameBtn must preserve "${pack.slug}" when switching to supported teammates`
        );

        // Unsupported target games: top_scorers and linem_up -> strips league param
        for (const unsupportedGame of ['top_scorers', 'linem_up']) {
          navigatedUrl = '';
          swEls['fa-pnp-game-select'].value = unsupportedGame;
          swEls['fa-pnp-result-pack-select'].value = pack.slug;
          swEls['fa-pnp-switch-game-btn'].click();
          assert.strictEqual(
            navigatedUrl.includes(`${unsupportedGame}.html?mode=pass-and-play`),
            true,
            `switchGameBtn must navigate to ${unsupportedGame}`
          );
          assert.strictEqual(
            navigatedUrl.includes(`league=${pack.slug}`),
            false,
            `switchGameBtn must strip "${pack.slug}" when switching to unsupported ${unsupportedGame}`
          );
        }
      }

      // 30d. buildShareOptions populates localized leagueName in EN, ES, and PT-BR
      for (const [lang, expectedLabel, pathname] of [
        ['en', pack.en, '/games/top_transfers.html'],
        ['es', pack.es, '/es/games/top_transfers.html'],
        ['pt', pack.pt, '/pt/games/top_transfers.html'],
      ]) {
        const { pnp } = createTestEnv({ lang, pathname });
        const adapter = {
          gameId: 'top_transfers',
          initialLives: 3,
          anchorSelector: '#fa-guess-panel',
          getPuzzleNum: () => 1,
          resetBoardForMatch() {},
          revealAllRemaining() {},
          exitToSolo() {},
        };
        pnp.startMatch(adapter, {
          p1Name: 'P1',
          p2Name: 'P2',
          livesPerPlayer: 3,
          packSlug: pack.slug,
        });
        const shareOpts = pnp.buildShareOptions();
        assert.strictEqual(
          shareOpts.leagueName,
          expectedLabel,
          `buildShareOptions.leagueName must be "${expectedLabel}" for ${pack.slug} in ${lang}`
        );
        assert.strictEqual(
          shareOpts.passAndPlay.leagueName,
          expectedLabel,
          `buildShareOptions.passAndPlay.leagueName must be "${expectedLabel}" for ${pack.slug} in ${lang}`
        );
      }
    }
  }

  // 31. HUD End Match & Solo Exit FootyUI.confirm guard (EN/ES/PT, shot clock, focus, re-entrancy, stale state)
  {
    function mountFakeHud(document) {
      const hud = createFakeElement('section');
      hud.id = 'fa-pnp-hud';
      const nodes = {};
      [
        'fa-pnp-pack-label',
        'fa-pnp-series-slot',
        'fa-pnp-end-btn',
        'fa-pnp-exit-btn',
        'fa-pnp-tile-0',
        'fa-pnp-tile-1',
        'fa-pnp-turn-0',
        'fa-pnp-turn-1',
        'fa-pnp-timer-slot-0',
        'fa-pnp-timer-slot-1',
        'fa-pnp-timer-badge',
        'fa-pnp-score-0',
        'fa-pnp-score-1',
        'fa-pnp-name-0',
        'fa-pnp-name-1',
        'fa-pnp-hint-slot-0',
        'fa-pnp-hint-slot-1',
        'fa-pnp-hearts-slot-0',
        'fa-pnp-hearts-slot-1',
      ].forEach((id) => {
        const node = createFakeElement(id.includes('btn') ? 'button' : 'span');
        node.id = id;
        node.focus = () => {
          document.activeElement = node;
        };
        nodes[id] = node;
        hud.appendChild(node);
      });
      document.body.appendChild(hud);
      return { hud, nodes };
    }

    function attachConfirmHarness(env) {
      const { window: win, document } = env;
      let dialogOpen = false;
      let activeConfirm = null;
      const confirmCalls = [];
      const openedDialogs = [];
      const dispatchDialogChange = () => {
        win._dispatch('footy:dialog-change');
      };
      win.FootyUI.FootyDialog = {
        isOpen: () => dialogOpen,
        open: (el, opts = {}) => {
          openedDialogs.push({ id: el?.id || '', opts });
          dialogOpen = true;
          dispatchDialogChange();
        },
        close: () => {
          dialogOpen = false;
          dispatchDialogChange();
        },
      };
      win.FootyUI.confirm = (opts) => {
        const triggerEl = document.activeElement;
        confirmCalls.push(opts);
        dialogOpen = true;
        dispatchDialogChange();
        const closeAndRestore = (cb) => {
          activeConfirm = null;
          dialogOpen = false;
          dispatchDialogChange();
          if (triggerEl && typeof triggerEl.focus === 'function') {
            triggerEl.focus();
          }
          if (typeof cb === 'function') cb();
        };
        activeConfirm = {
          opts,
          confirm: () => closeAndRestore(opts.onConfirm),
          cancel: () => closeAndRestore(opts.onCancel),
          escape: () => closeAndRestore(opts.onCancel),
        };
      };
      return {
        confirmCalls,
        openedDialogs,
        getActiveConfirm: () => activeConfirm,
      };
    }

    // 31a. EN, ES, and PT confirmation copy (plain text) for End Match & Solo Exit
    const localeExpectations = [
      {
        lang: 'en',
        pathname: '/games/top_transfers.html',
        endTitle: 'END MATCH?',
        endOk: 'END MATCH',
        endCancel: 'KEEP PLAYING',
        exitTitle: 'EXIT TO SOLO?',
        exitOk: 'EXIT TO SOLO',
        exitCancel: 'STAY IN MATCH',
      },
      {
        lang: 'es',
        pathname: '/es/games/top_transfers.html',
        endTitle: '¿TERMINAR DUELO?',
        endOk: 'TERMINAR',
        endCancel: 'SEGUIR JUGANDO',
        exitTitle: '¿SALIR A SOLO?',
        exitOk: 'SALIR A SOLO',
        exitCancel: 'SEGUIR EN DUELO',
      },
      {
        lang: 'pt',
        pathname: '/pt/games/top_transfers.html',
        endTitle: 'ENCERRAR DUELO?',
        endOk: 'ENCERRAR',
        endCancel: 'CONTINUAR JOGANDO',
        exitTitle: 'SAIR PARA SOLO?',
        exitOk: 'SAIR PARA SOLO',
        exitCancel: 'FICAR NO DUELO',
      },
    ];

    for (const exp of localeExpectations) {
      const env = createTestEnv({ lang: exp.lang, pathname: exp.pathname });
      const { pnp, document } = env;
      const harness = attachConfirmHarness(env);
      const { nodes } = mountFakeHud(document);
      let revealedCount = 0;
      let exitedCount = 0;
      const adapter = {
        gameId: 'top_transfers',
        initialLives: 3,
        getPuzzleNum: () => 42,
        resetBoardForMatch() {},
        revealAllRemaining() {
          revealedCount += 1;
        },
        exitToSolo() {
          exitedCount += 1;
        },
      };

      pnp.startMatch(adapter, { p1Name: 'Alex', p2Name: 'Sam', livesPerPlayer: 3 });

      // End Match prompt copy & Cancel dismissal
      document.activeElement = nodes['fa-pnp-end-btn'];
      nodes['fa-pnp-end-btn'].click();
      assert.strictEqual(
        harness.confirmCalls.length,
        1,
        `[${exp.lang}] End Match must open confirm`
      );
      const endOpts = harness.confirmCalls[0];
      assert.strictEqual(endOpts.title, exp.endTitle);
      assert.strictEqual(endOpts.confirmText, exp.endOk);
      assert.strictEqual(endOpts.cancelText, exp.endCancel);
      assert.ok(endOpts.message.length > 10, `[${exp.lang}] End Match message must be descriptive`);
      assert.strictEqual(/[<>]/.test(endOpts.title + endOpts.message), false, 'plain text only');
      assert.strictEqual(pnp.getState().ended, false, 'match must remain active before confirming');

      // Re-entrancy guard: second click while confirm open must be ignored
      nodes['fa-pnp-end-btn'].click();
      nodes['fa-pnp-exit-btn'].click();
      assert.strictEqual(
        harness.confirmCalls.length,
        1,
        'duplicate clicks while open must be ignored'
      );

      // Cancel keeps match active and restores focus to #fa-pnp-end-btn
      document.activeElement = null;
      harness.getActiveConfirm().cancel();
      assert.strictEqual(pnp.getState().ended, false);
      assert.strictEqual(revealedCount, 0);
      assert.strictEqual(document.activeElement, nodes['fa-pnp-end-btn']);

      // Solo Exit prompt copy & Escape dismissal
      document.activeElement = nodes['fa-pnp-exit-btn'];
      nodes['fa-pnp-exit-btn'].click();
      assert.strictEqual(
        harness.confirmCalls.length,
        2,
        `[${exp.lang}] Solo Exit must open confirm`
      );
      const exitOpts = harness.confirmCalls[1];
      assert.strictEqual(exitOpts.title, exp.exitTitle);
      assert.strictEqual(exitOpts.confirmText, exp.exitOk);
      assert.strictEqual(exitOpts.cancelText, exp.exitCancel);
      assert.ok(
        exitOpts.message.length > 10,
        `[${exp.lang}] Solo Exit message must be descriptive`
      );
      assert.strictEqual(/[<>]/.test(exitOpts.title + exitOpts.message), false, 'plain text only');

      document.activeElement = null;
      harness.getActiveConfirm().escape();
      assert.strictEqual(pnp.isActive(), true, 'Escape must keep match active');
      assert.strictEqual(exitedCount, 0);
      assert.strictEqual(document.activeElement, nodes['fa-pnp-exit-btn']);

      // Confirming End Match restores focus to #fa-pnp-end-btn before renderResultModal reads triggerEl
      document.activeElement = nodes['fa-pnp-end-btn'];
      nodes['fa-pnp-end-btn'].click();
      assert.strictEqual(harness.confirmCalls.length, 3);
      document.activeElement = null;
      harness.getActiveConfirm().confirm();
      assert.strictEqual(pnp.getState().ended, true);
      assert.strictEqual(revealedCount, 1);
      const resultOpen = harness.openedDialogs.find((d) => d.id === 'fa-pnp-result-modal');
      assert.ok(resultOpen, `[${exp.lang}] confirming End Match must open result modal`);
      assert.strictEqual(
        resultOpen.opts.triggerEl,
        nodes['fa-pnp-end-btn'],
        `[${exp.lang}] result modal triggerEl must remain #fa-pnp-end-btn after confirm closes`
      );

      // Post-match View Results click must remain immediate (no confirm modal)
      const confirmsBeforeView = harness.confirmCalls.length;
      nodes['fa-pnp-end-btn'].click();
      assert.strictEqual(
        harness.confirmCalls.length,
        confirmsBeforeView,
        `[${exp.lang}] post-match View Results must not open confirmation modal`
      );

      // Post-match Solo Exit with recorded series rounds must still ask for confirmation
      nodes['fa-pnp-exit-btn'].click();
      assert.strictEqual(
        harness.confirmCalls.length,
        confirmsBeforeView + 1,
        `[${exp.lang}] Solo Exit must confirm when series has recorded rounds`
      );
      harness.getActiveConfirm().cancel();
      assert.strictEqual(exitedCount, 0);
      assert.strictEqual(pnp.isActive(), true);

      // Confirming Solo Exit actually exits to solo and clears matchState
      nodes['fa-pnp-exit-btn'].click();
      harness.getActiveConfirm().confirm();
      assert.strictEqual(exitedCount, 1);
      assert.strictEqual(pnp.isActive(), false);
      assert.strictEqual(pnp.getState(), null);
    }

    // 31b. Shot clock pauses while confirmation modal is open and resumes without losing seconds
    {
      const env = createTestEnv({ lang: 'en' });
      const { pnp, document, tickSeconds } = env;
      const harness = attachConfirmHarness(env);
      const { nodes } = mountFakeHud(document);
      const adapter = {
        gameId: 'top_transfers',
        initialLives: 3,
        getPuzzleNum: () => 42,
        resetBoardForMatch() {},
        revealAllRemaining() {},
        exitToSolo() {},
      };

      pnp.startMatch(adapter, {
        p1Name: 'Alex',
        p2Name: 'Sam',
        livesPerPlayer: 3,
        shotClockSeconds: 30,
      });
      tickSeconds(4);
      assert.strictEqual(pnp.getState().turnTimeRemaining, 26);
      assert.strictEqual(nodes['fa-pnp-timer-badge'].getAttribute('data-paused'), 'false');

      // Open End Match confirm -> timer pauses immediately via footy:dialog-change
      nodes['fa-pnp-end-btn'].click();
      assert.strictEqual(nodes['fa-pnp-timer-badge'].getAttribute('data-paused'), 'true');
      assert.ok(nodes['fa-pnp-timer-badge'].textContent.includes('⏸ 26s'));
      tickSeconds(5);
      assert.strictEqual(
        pnp.getState().turnTimeRemaining,
        26,
        'shot clock must not lose seconds while confirmation modal is open'
      );

      // Cancel -> timer resumes from 26s
      harness.getActiveConfirm().cancel();
      assert.strictEqual(nodes['fa-pnp-timer-badge'].getAttribute('data-paused'), 'false');
      assert.ok(nodes['fa-pnp-timer-badge'].textContent.includes('⏱ 26s'));
      tickSeconds(2);
      assert.strictEqual(pnp.getState().turnTimeRemaining, 24);

      // Open Solo Exit confirm -> timer pauses, Escape resumes from 24s
      nodes['fa-pnp-exit-btn'].click();
      assert.strictEqual(nodes['fa-pnp-timer-badge'].getAttribute('data-paused'), 'true');
      tickSeconds(4);
      assert.strictEqual(pnp.getState().turnTimeRemaining, 24);
      harness.getActiveConfirm().escape();
      assert.strictEqual(nodes['fa-pnp-timer-badge'].getAttribute('data-paused'), 'false');
      tickSeconds(1);
      assert.strictEqual(pnp.getState().turnTimeRemaining, 23);

      // Stale-state guard: if match ends externally while confirm is open, confirming must not double-end
      nodes['fa-pnp-end-btn'].click();
      pnp.onMatchEnd({ reason: 'timeout' });
      const seriesAfterTimeout = JSON.parse(JSON.stringify(pnp.getState().series));
      harness.getActiveConfirm().confirm();
      assert.deepStrictEqual(
        JSON.parse(JSON.stringify(pnp.getState().series)),
        seriesAfterTimeout,
        'confirming stale End Match modal after external match end must not double-count series'
      );

      // Direct API exitToSolo() remains immediate without confirmation
      const confirmsBeforeDirect = harness.confirmCalls.length;
      pnp.exitToSolo();
      assert.strictEqual(harness.confirmCalls.length, confirmsBeforeDirect);
      assert.strictEqual(pnp.getState(), null);
    }

    // 32. Pinned mobile turn strip: IntersectionObserver toggle, timer sync, click-to-scroll, and cleanup
    {
      const observedTargets = [];
      let observerCallback = null;
      let observerOptions = null;
      let disconnectedCount = 0;
      const scrollCalls = [];

      const env = createTestEnv({ lang: 'en' });
      const { pnp, document, window: win, tickSeconds } = env;
      document.documentElement.dataset = {};
      win.innerWidth = 390;
      win.scrollY = 400;
      win.scrollTo = (opts) => scrollCalls.push(opts);
      win.matchMedia = (q) => ({ matches: q.includes('prefers-reduced-motion') });
      win.IntersectionObserver = function MockIO(cb, opts) {
        observerCallback = cb;
        observerOptions = opts;
        this.observe = (target) => observedTargets.push(target);
        this.disconnect = () => {
          disconnectedCount += 1;
        };
      };

      const { hud, nodes } = mountFakeHud(document);
      const boardNode = createFakeElement('div');
      boardNode.className = 'fa-pnp-board';
      hud.appendChild(boardNode);
      const origHudQs = hud.querySelector.bind(hud);
      hud.querySelector = (sel) => (sel === '.fa-pnp-board' ? boardNode : origHudQs(sel));
      hud.getBoundingClientRect = () => ({ top: -120, bottom: 20 });

      const adapter = {
        gameId: 'teammates',
        initialLives: 3,
        getPuzzleNum: () => 12,
        resetBoardForMatch() {},
        revealAllRemaining() {},
        exitToSolo() {},
      };

      pnp.startMatch(adapter, {
        p1Name: 'Alex',
        p2Name: 'Sam',
        livesPerPlayer: 3,
        shotClockSeconds: 15,
      });

      const strip = document.getElementById('fa-pnp-sticky-strip');
      assert.ok(strip, 'sticky strip must mount on startMatch');
      assert.strictEqual(strip.tagName, 'BUTTON');
      assert.strictEqual(observerOptions?.rootMargin, '-56px 0px 0px 0px');
      assert.strictEqual(observedTargets[0], boardNode);
      assert.strictEqual(
        document.documentElement.dataset.pnpStickyOffset,
        undefined,
        'pnpStickyOffset must stay unset while strip is hidden'
      );

      // Attach a fake sticky timer element inside strip so updateTimerBadge can sync both badges
      const stickyTimer = createFakeElement('span');
      stickyTimer.id = 'fa-pnp-sticky-timer';
      strip.appendChild(stickyTimer);

      // Board scrolls behind fixed header -> strip becomes visible & sets pnpStickyOffset
      observerCallback([
        { isIntersecting: false, intersectionRatio: 0, boundingClientRect: { top: -80 } },
      ]);
      assert.strictEqual(strip.classList.contains('is-visible'), true);
      assert.strictEqual(document.documentElement.dataset.pnpStickyOffset, '44');

      // Timer ticks down into urgent range (<= 5s) -> both badges stay synchronized
      tickSeconds(10);
      assert.strictEqual(nodes['fa-pnp-timer-badge'].getAttribute('data-seconds'), '5');
      assert.strictEqual(stickyTimer.getAttribute('data-seconds'), '5');
      assert.strictEqual(stickyTimer.classList.contains('is-urgent'), true);
      assert.strictEqual(stickyTimer.getAttribute('data-paused'), 'false');

      // Clicking strip scrolls back to HUD with prefers-reduced-motion respected ('auto')
      strip.click();
      assert.strictEqual(scrollCalls.length, 1);
      assert.strictEqual(scrollCalls[0].behavior, 'auto');

      // Board re-enters viewport below header -> strip hides and clears pnpStickyOffset
      observerCallback([
        { isIntersecting: true, intersectionRatio: 1, boundingClientRect: { top: 88 } },
      ]);
      assert.strictEqual(strip.classList.contains('is-visible'), false);
      assert.strictEqual(document.documentElement.dataset.pnpStickyOffset, undefined);

      // Ending match removes strip, disconnects observer, and clears pnpStickyOffset
      observerCallback([
        { isIntersecting: false, intersectionRatio: 0, boundingClientRect: { top: -40 } },
      ]);
      assert.strictEqual(document.documentElement.dataset.pnpStickyOffset, '44');
      pnp.onMatchEnd({ reason: 'manual_end' });
      assert.strictEqual(document.getElementById('fa-pnp-sticky-strip'), null);
      assert.strictEqual(document.documentElement.dataset.pnpStickyOffset, undefined);
      assert.ok(disconnectedCount >= 1, 'IntersectionObserver must disconnect on match end');

      pnp.exitToSolo();
      assert.strictEqual(document.getElementById('fa-pnp-sticky-strip'), null);
      assert.strictEqual(document.documentElement.dataset.pnpStickyOffset, undefined);
    }

    // 33. Pinned mobile turn strip scroll fallback when IntersectionObserver is unavailable
    {
      const env = createTestEnv({ lang: 'es' });
      const { pnp, document, window: win } = env;
      document.documentElement.dataset = {};
      win.innerWidth = 320;
      const winListeners = {};
      win.addEventListener = (evt, fn) => {
        if (!winListeners[evt]) winListeners[evt] = [];
        winListeners[evt].push(fn);
      };
      win.removeEventListener = (evt, fn) => {
        if (!winListeners[evt]) return;
        winListeners[evt] = winListeners[evt].filter((h) => h !== fn);
      };
      win.IntersectionObserver = undefined;

      const { hud } = mountFakeHud(document);
      const boardNode = createFakeElement('div');
      boardNode.className = 'fa-pnp-board';
      let boardTop = 100;
      boardNode.getBoundingClientRect = () => ({ top: boardTop, bottom: boardTop + 120 });
      hud.appendChild(boardNode);
      const origHudQs = hud.querySelector.bind(hud);
      hud.querySelector = (sel) => (sel === '.fa-pnp-board' ? boardNode : origHudQs(sel));

      const adapter = {
        gameId: 'club_connect',
        initialLives: 3,
        getPuzzleNum: () => 5,
        resetBoardForMatch() {},
        revealAllRemaining() {},
        exitToSolo() {},
      };

      pnp.startMatch(adapter, {
        p1Name: 'Ana',
        p2Name: 'Luis',
        livesPerPlayer: 3,
        shotClockSeconds: 15,
      });

      const strip = document.getElementById('fa-pnp-sticky-strip');
      assert.ok(strip, 'sticky strip mounts with scroll fallback');
      assert.ok(strip.getAttribute('aria-label').includes('Ir al marcador'));
      assert.strictEqual(strip.classList.contains('is-visible'), false);

      boardTop = 20;
      (winListeners.scroll || []).forEach((fn) => fn());
      assert.strictEqual(strip.classList.contains('is-visible'), true);
      assert.strictEqual(document.documentElement.dataset.pnpStickyOffset, '44');

      pnp.exitToSolo();
      assert.strictEqual(document.getElementById('fa-pnp-sticky-strip'), null);
      assert.strictEqual(document.documentElement.dataset.pnpStickyOffset, undefined);
      assert.strictEqual(
        (winListeners.scroll || []).length,
        0,
        'scroll fallback listener must be removed'
      );
    }
  }

  // 32. Centralized turn input reset (onTurnTimeout, onReveal, onTurnAdvance, onMatchEnd)
  {
    // 32a. Bound FootyDropdown + optional activeAdapter.resetTurnInput() + #error-message cleanup
    {
      const { pnp, document, tickSeconds } = createTestEnv({ lang: 'en' });
      const guessInput = createFakeElement('input');
      guessInput.id = 'guess-input';
      const list = createFakeElement('div');
      list.id = 'autocomplete-list';
      const errEl = createFakeElement('div');
      errEl.id = 'error-message';
      document.body.appendChild(guessInput);
      document.body.appendChild(list);
      document.body.appendChild(errEl);

      const callLog = [];
      guessInput._faDropdown = {
        reset() {
          callLog.push('dropdown.reset');
          guessInput.value = '';
          list.classList.add('hidden');
        },
      };

      const adapter = {
        gameId: 'top_transfers',
        initialLives: 3,
        getPuzzleNum: () => 42,
        resetBoardForMatch() {},
        revealAllRemaining() {},
        exitToSolo() {},
        resetTurnInput() {
          callLog.push('adapter.resetTurnInput');
        },
      };

      pnp.startMatch(adapter, {
        p1Name: 'Alex',
        p2Name: 'Sam',
        livesPerPlayer: 3,
        shotClockSeconds: 15,
      });

      // Timeout path: onTurnTimeout -> onTurnAdvance -> resetTurnInputState
      guessInput.value = 'Lionel Messi';
      list.classList.remove('hidden');
      errEl.classList.remove('hidden');
      callLog.length = 0;
      tickSeconds(15);
      assert.deepStrictEqual(
        callLog,
        ['adapter.resetTurnInput', 'dropdown.reset'],
        'onTurnTimeout must invoke adapter.resetTurnInput() before dropdown.reset()'
      );
      assert.strictEqual(guessInput.value, '', 'onTurnTimeout must clear #guess-input');
      assert.strictEqual(
        list.classList.contains('hidden'),
        true,
        'onTurnTimeout must close #autocomplete-list'
      );
      assert.strictEqual(
        errEl.classList.contains('hidden'),
        true,
        'onTurnTimeout must hide #error-message'
      );
      assert.strictEqual(pnp.getState().activeIndex, 1, 'onTurnTimeout must advance turn to P2');

      // Reveal path: onReveal -> finishTurn -> onTurnAdvance -> resetTurnInputState
      guessInput.value = 'Kylian';
      list.classList.remove('hidden');
      errEl.classList.remove('hidden');
      callLog.length = 0;
      pnp.onReveal({ slotId: 0, deductLife: false, boardExhausted: false });
      assert.deepStrictEqual(
        callLog,
        ['adapter.resetTurnInput', 'dropdown.reset'],
        'onReveal must invoke adapter.resetTurnInput() before dropdown.reset()'
      );
      assert.strictEqual(guessInput.value, '', 'onReveal must clear #guess-input');
      assert.strictEqual(list.classList.contains('hidden'), true);
      assert.strictEqual(errEl.classList.contains('hidden'), true);
      assert.strictEqual(pnp.getState().activeIndex, 0);

      // Direct onTurnAdvance path
      guessInput.value = 'Neymar';
      list.classList.remove('hidden');
      errEl.classList.remove('hidden');
      callLog.length = 0;
      pnp.onTurnAdvance();
      assert.deepStrictEqual(callLog, ['adapter.resetTurnInput', 'dropdown.reset']);
      assert.strictEqual(guessInput.value, '');
      assert.strictEqual(list.classList.contains('hidden'), true);
      assert.strictEqual(errEl.classList.contains('hidden'), true);

      // Match end path: onMatchEnd -> resetTurnInputState
      guessInput.value = 'Mbappe';
      list.classList.remove('hidden');
      errEl.classList.remove('hidden');
      callLog.length = 0;
      pnp.onMatchEnd({ reason: 'manual_end' });
      assert.deepStrictEqual(
        callLog,
        ['adapter.resetTurnInput', 'dropdown.reset'],
        'onMatchEnd must invoke adapter.resetTurnInput() and dropdown.reset()'
      );
      assert.strictEqual(guessInput.value, '');
      assert.strictEqual(list.classList.contains('hidden'), true);
      assert.strictEqual(errEl.classList.contains('hidden'), true);

      // Inactive guard: onTurnAdvance when inactive must not touch solo input or error state
      pnp.exitToSolo();
      guessInput.value = 'Solo Guess';
      errEl.classList.remove('hidden');
      callLog.length = 0;
      pnp.onTurnAdvance();
      assert.deepStrictEqual(callLog, []);
      assert.strictEqual(guessInput.value, 'Solo Guess');
      assert.strictEqual(errEl.classList.contains('hidden'), false);
    }

    // 32b. Fallback DOM cleanup when #guess-input has no bound _faDropdown instance
    {
      const { pnp, document } = createTestEnv({ lang: 'en' });
      const guessInput = createFakeElement('input');
      guessInput.id = 'guess-input';
      guessInput.value = 'Partial Name';
      guessInput.setAttribute('aria-expanded', 'true');
      guessInput.setAttribute('aria-activedescendant', 'autocomplete-opt-0');
      const list = createFakeElement('div');
      list.id = 'autocomplete-list';
      const errEl = createFakeElement('div');
      errEl.id = 'error-message';
      document.body.appendChild(guessInput);
      document.body.appendChild(list);
      document.body.appendChild(errEl);

      const adapter = {
        gameId: 'played_with',
        initialLives: 3,
        getPuzzleNum: () => 42,
        resetBoardForMatch() {},
        revealAllRemaining() {},
        exitToSolo() {},
      };

      pnp.startMatch(adapter, {
        p1Name: 'Alex',
        p2Name: 'Sam',
        livesPerPlayer: 3,
        shotClockSeconds: 0,
      });

      pnp.onTurnAdvance();
      assert.strictEqual(
        guessInput.value,
        '',
        'Fallback cleanup must clear #guess-input value when _faDropdown is absent'
      );
      assert.strictEqual(
        list.classList.contains('hidden'),
        true,
        'Fallback cleanup must hide #autocomplete-list'
      );
      assert.strictEqual(
        guessInput.getAttribute('aria-expanded'),
        'false',
        'Fallback cleanup must reset aria-expanded to false'
      );
      assert.strictEqual(
        guessInput.getAttribute('aria-activedescendant'),
        null,
        'Fallback cleanup must remove aria-activedescendant'
      );
      assert.strictEqual(
        errEl.classList.contains('hidden'),
        true,
        'Fallback cleanup must hide #error-message'
      );
    }

    // 32c. Non-input mode safety (e.g., more_or_less without #guess-input / #autocomplete-list)
    {
      const { pnp, document, tickSeconds } = createTestEnv({ lang: 'en' });
      assert.strictEqual(document.getElementById('guess-input'), null);
      assert.strictEqual(document.getElementById('autocomplete-list'), null);

      const adapter = {
        gameId: 'more_or_less',
        initialLives: 3,
        getPuzzleNum: () => 42,
        resetBoardForMatch() {},
        revealAllRemaining() {},
        exitToSolo() {},
      };

      pnp.startMatch(adapter, {
        p1Name: 'Alex',
        p2Name: 'Sam',
        livesPerPlayer: 3,
        shotClockSeconds: 15,
      });

      assert.doesNotThrow(
        () => tickSeconds(15),
        'onTurnTimeout must not throw without #guess-input'
      );
      assert.strictEqual(pnp.getState().activeIndex, 1);
      assert.doesNotThrow(
        () => pnp.onReveal({ deductLife: false, boardExhausted: false }),
        'onReveal must not throw without #guess-input'
      );
      assert.strictEqual(pnp.getState().activeIndex, 0);
      assert.doesNotThrow(
        () => pnp.onMatchEnd({ reason: 'manual_end' }),
        'onMatchEnd must not throw without #guess-input'
      );
    }
  }

  // ── Unit tests for shared FootyPassAndPlay.createEngineAdapter(config) ──
  {
    // 1. All ten refactored engines delegate lifecycle to createEngineAdapter with zero duplicated boilerplate
    const refactoredEngines = [
      'src/engines/anyone_but.js',
      'src/engines/club_connect.js',
      'src/engines/linem_up.js',
      'src/engines/more_or_less.js',
      'src/engines/passport_fc.js',
      'src/engines/played_with.js',
      'src/engines/player_chain.js',
      'src/engines/teammates.js',
      'src/engines/this_and_that.js',
      'src/engines/transfer_destination.js',
    ];
    for (const rel of refactoredEngines) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.ok(
        src.includes('window.FootyPassAndPlay.createEngineAdapter('),
        `${rel} must delegate Pass & Play lifecycle to window.FootyPassAndPlay.createEngineAdapter(...)`
      );
      assert.strictEqual(
        src.includes('function resetBoardForMatch('),
        false,
        `${rel} must not duplicate function resetBoardForMatch(`
      );
      assert.strictEqual(
        src.includes('function exitToSolo('),
        false,
        `${rel} must not duplicate function exitToSolo(`
      );
    }

    // 2. Comprehensive branch coverage of createEngineAdapter(config)
    const { pnp, document } = createTestEnv({ lang: 'en' });
    assert.strictEqual(
      typeof pnp.createEngineAdapter,
      'function',
      'FootyPassAndPlay must export createEngineAdapter'
    );

    const makeEl = (id) => {
      const existing = document.getElementById(id);
      if (existing) return existing;
      const el = createFakeElement('div');
      el.id = id;
      document.body.appendChild(el);
      return el;
    };
    const gp = makeEl('fa-guess-panel');
    const summarySec = makeEl('endgame-summary-section');
    const giveUpBtn = makeEl('give-up-btn');
    const addLifeBtn = makeEl('add-life-btn');
    const errMsg = makeEl('error-message');
    const wrongCountEl = makeEl('wrong-count');
    const wgSec = makeEl('wrong-guesses-section');
    const wgBox = makeEl('wrong-guesses-container');
    const input = makeEl('guess-input');
    let blurred = false;
    input.blur = () => {
      blurred = true;
    };

    const callLog = [];
    let currentGameOver = false;
    let appliedData = null;
    let restoredInitialCount = 0;
    let restoredOnExitCount = 0;
    let livesSetArgs = [];
    let wgCleared = 0;
    let ddCleared = 0;
    let ddReset = 0;
    const varLifecycle = {
      clearPendingLoss: (opts) => callLog.push(['varClear', opts]),
    };
    const wrongGuessesCtrl = {
      clear: () => {
        wgCleared += 1;
        callLog.push(['wgClear']);
      },
    };
    const livesCtrl = {
      set: (n, opts) => {
        livesSetArgs.push([n, opts]);
        callLog.push(['livesSet', n, opts]);
      },
    };
    const dropdown = {
      clearSelection: () => {
        ddCleared += 1;
      },
      reset: () => {
        ddReset += 1;
      },
    };
    const persistence = {
      checkPlayed: () => {
        callLog.push(['checkPlayed']);
        return currentGameOver;
      },
      restore: () => {
        callLog.push(['restore']);
      },
    };

    const fullAdapter = pnp.createEngineAdapter({
      gameId: 'anyone_but',
      accentColor: '#10b981',
      initialLives: 5,
      supportsHints: false,
      anchorSelector: '#fa-guess-panel',
      getPuzzleNum: () => 12,
      getMaxBackDays: () => 7,
      getRevealedAnswer: () => ({ label: 'ANS', value: 'Messi' }),
      tagSlot: () => {},
      replayReveal: () => {},
      varLifecycle: () => varLifecycle,
      beforeReset: () => callLog.push(['beforeReset']),
      applyPuzzleData: (d, m) => {
        appliedData = { d, m };
        callLog.push(['applyPuzzleData']);
      },
      restoreInitialPuzzle: () => {
        restoredInitialCount += 1;
        callLog.push(['restoreInitialPuzzle']);
      },
      restoreInitialOnExit: () => {
        restoredOnExitCount += 1;
        callLog.push(['restoreInitialOnExit']);
      },
      resetState: () => {
        currentGameOver = false;
        callLog.push(['resetState']);
      },
      wrongGuesses: () => wrongGuessesCtrl,
      resetWrongCountEl: true,
      livesCtrl: () => livesCtrl,
      useMetaLivesPerPlayer: true,
      silentLivesReset: true,
      beforePanelReset: () => callLog.push(['beforePanelReset']),
      hideEndgameSummary: true,
      guessPanelMode: 'class-and-display',
      showOnReset: ['give-up-btn'],
      hideOnReset: ['error-message'],
      clearInputOnReset: true,
      dropdown: () => dropdown,
      resetDropdownOnReset: 'clear-and-reset',
      onAfterReset: () => callLog.push(['onAfterReset']),
      beforeExit: () => callLog.push(['beforeExit']),
      showOnExit: ['add-life-btn'],
      persistence: () => persistence,
      isGameOver: () => currentGameOver,
      onAfterExit: () => callLog.push(['onAfterExit']),
      setGameOver: (v) => {
        currentGameOver = v;
      },
      revealGuessPanelMode: 'class',
      hideOnReveal: ['add-life-btn', 'give-up-btn'],
      blurInputOnReveal: true,
      onRevealAll: () => callLog.push(['onRevealAll']),
    });

    assert.strictEqual(fullAdapter.supportsHints, false);
    assert.strictEqual(typeof fullAdapter.getRevealedAnswer, 'function');
    assert.strictEqual(typeof fullAdapter.tagSlot, 'function');
    assert.strictEqual(typeof fullAdapter.replayReveal, 'function');

    // Prepare dirty DOM state
    gp.classList.add('hidden');
    gp.style.display = 'none';
    summarySec.classList.remove('hidden');
    giveUpBtn.classList.add('hidden');
    errMsg.classList.remove('hidden');
    wrongCountEl.textContent = '3';
    input.value = 'stale';

    // resetBoardForMatch with newData + meta.livesPerPlayer
    fullAdapter.resetBoardForMatch({ id: 'p2' }, { puzzleNum: 2, livesPerPlayer: 3 });
    assert.deepStrictEqual(appliedData, {
      d: { id: 'p2' },
      m: { puzzleNum: 2, livesPerPlayer: 3 },
    });
    assert.strictEqual(wgCleared, 1);
    assert.strictEqual(wrongCountEl.textContent, '0');
    assert.strictEqual(livesSetArgs[0][0], 3);
    assert.strictEqual(livesSetArgs[0][1]?.silent, true);
    assert.strictEqual(gp.classList.contains('hidden'), false);
    assert.strictEqual(gp.style.display, '');
    assert.strictEqual(summarySec.classList.contains('hidden'), true);
    assert.strictEqual(giveUpBtn.classList.contains('hidden'), false);
    assert.strictEqual(errMsg.classList.contains('hidden'), true);
    assert.strictEqual(input.value, '');
    assert.strictEqual(ddCleared, 1);
    assert.strictEqual(ddReset, 1);
    assert.strictEqual(callLog[0][0], 'beforeReset');
    assert.strictEqual(callLog[1][0], 'varClear');
    assert.strictEqual(callLog[1][1]?.preserveStorage, true);
    assert.strictEqual(callLog[callLog.length - 1][0], 'onAfterReset');

    // resetBoardForMatch with meta.restoreInitial
    fullAdapter.resetBoardForMatch(null, { restoreInitial: true });
    assert.strictEqual(restoredInitialCount, 1);
    assert.strictEqual(livesSetArgs[1][0], 5);
    assert.strictEqual(livesSetArgs[1][1]?.silent, true);

    // revealAllRemaining shared branch
    callLog.length = 0;
    fullAdapter.revealAllRemaining();
    assert.strictEqual(currentGameOver, true);
    assert.strictEqual(gp.classList.contains('hidden'), true);
    assert.strictEqual(addLifeBtn.classList.contains('hidden'), true);
    assert.strictEqual(giveUpBtn.classList.contains('hidden'), true);
    assert.strictEqual(blurred, true);
    assert.strictEqual(callLog[0][0], 'varClear');
    assert.strictEqual(callLog[0][1], undefined);
    assert.strictEqual(callLog[1][0], 'onRevealAll');

    // exitToSolo branch (in-progress solo -> restore() runs)
    callLog.length = 0;
    fullAdapter.exitToSolo();
    assert.strictEqual(restoredOnExitCount, 1);
    assert.strictEqual(addLifeBtn.classList.contains('hidden'), false);
    assert.ok(callLog.some(([k]) => k === 'beforeExit'));
    assert.ok(callLog.some(([k]) => k === 'checkPlayed'));
    assert.ok(callLog.some(([k]) => k === 'restore'));
    assert.ok(callLog.some(([k]) => k === 'onAfterExit'));

    // 3. Fallback DOM wrong-guesses clear, guessPanelMode: 'none', non-silent lives, and !played persistence mode
    wgSec.classList.remove('hidden');
    wgBox.textContent = 'Wrong Guy';
    gp.classList.add('hidden');
    gp.style.display = 'none';
    const altLivesCalls = [];
    let altRestoreCalled = 0;
    const altAdapter = pnp.createEngineAdapter({
      gameId: 'more_or_less',
      initialLives: 4,
      wrongGuesses: () => null,
      wrongGuessesFallbackDom: true,
      livesCtrl: () => ({ set: (n, o) => altLivesCalls.push([n, o]) }),
      guessPanelMode: 'none',
      persistence: () => ({
        checkPlayed: () => true,
        restore: () => {
          altRestoreCalled += 1;
        },
      }),
      revealGuessPanelMode: 'display',
    });
    altAdapter.resetBoardForMatch(null, { livesPerPlayer: 2 });
    assert.strictEqual(wgSec.classList.contains('hidden'), true);
    assert.strictEqual(wgBox.textContent, '');
    assert.deepStrictEqual(altLivesCalls[0], [4, undefined]);
    assert.strictEqual(
      gp.classList.contains('hidden'),
      true,
      "guessPanelMode 'none' must not touch #fa-guess-panel"
    );
    assert.strictEqual(gp.style.display, 'none');

    // exitToSolo when checkPlayed() returns true and no isGameOver is provided -> must NOT call restore()
    altAdapter.exitToSolo();
    assert.strictEqual(
      altRestoreCalled,
      0,
      'exitToSolo without isGameOver must skip restore() when checkPlayed() is true'
    );

    // revealGuessPanelMode: 'display' sets style.display = 'none'
    gp.style.display = '';
    altAdapter.revealAllRemaining();
    assert.strictEqual(gp.style.display, 'none');

    // 4. Custom revealAllRemaining override and display-only guessPanelMode
    let customRevealCalled = 0;
    const customAdapter = pnp.createEngineAdapter({
      gameId: 'teammates',
      initialLives: 5,
      guessPanelMode: 'display',
      revealAllRemaining: () => {
        customRevealCalled += 1;
      },
    });
    gp.classList.add('hidden');
    gp.style.display = 'none';
    customAdapter.resetBoardForMatch();
    assert.strictEqual(gp.style.display, '', "guessPanelMode 'display' must clear style.display");
    assert.strictEqual(
      gp.classList.contains('hidden'),
      true,
      "guessPanelMode 'display' must leave hidden class untouched"
    );
    customAdapter.revealAllRemaining();
    assert.strictEqual(customRevealCalled, 1);

    // 5. Legacy plain adapter compatibility in startMatch and openSetup
    let legacyResetCount = 0;
    let legacyExitCount = 0;
    const legacyAdapter = {
      gameId: 'top_scorers',
      initialLives: 5,
      getPuzzleNum: () => 1,
      resetBoardForMatch: () => {
        legacyResetCount += 1;
      },
      revealAllRemaining: () => {},
      exitToSolo: () => {
        legacyExitCount += 1;
      },
    };
    pnp.startMatch(legacyAdapter, { p1Name: 'A', p2Name: 'B', livesPerPlayer: 5 });
    assert.strictEqual(legacyResetCount, 1, 'Legacy plain adapter must work in startMatch');
    pnp.exitToSolo();
    assert.strictEqual(legacyExitCount, 1, 'Legacy plain adapter must work in exitToSolo');
  }

  console.log('test_pass_and_play.js: all checks passed');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
