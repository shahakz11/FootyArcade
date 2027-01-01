'use strict';

/**
 * Regression tests for:
 * 1. Suppressing Pass & Play VAR feedback in player_chain.js and transfer_destination.js
 * 2. Fail-closed handleVarApproved during Pass & Play (both engines)
 * 3. FootyUI.showFeedback Pass & Play VAR suppression (canShowVar = false)
 * 4. syncPuzzleOverrides bootPuzzleId, isPassAndPlayActive(), and gameOver guards
 * 5. FootyUI.resetVarState & FootyPassAndPlay solo varState preservation across startMatch / rematch / exitToSolo
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const PLAYER_CHAIN_SRC = fs.readFileSync(
  path.join(ROOT, 'src', 'engines', 'player_chain.js'),
  'utf8'
);
const TRANSFER_DEST_SRC = fs.readFileSync(
  path.join(ROOT, 'src', 'engines', 'transfer_destination.js'),
  'utf8'
);
const FOOTY_UI_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const PNP_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-pass-and-play.js'), 'utf8');

function extractFunction(src, fnName) {
  const marker = `function ${fnName}(`;
  const start = src.indexOf(marker);
  assert.ok(start !== -1, `Could not find ${marker}`);
  const braceStart = src.indexOf('{', start);
  let depth = 0;
  let end = -1;
  for (let i = braceStart; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  assert.ok(end !== -1, `Unbalanced braces in ${fnName}`);
  return src.slice(start, end);
}

function createFakeEl(tag = 'div') {
  const el = {
    tagName: String(tag).toUpperCase(),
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
        } else if (force) this._set.add(c);
        else this._set.delete(c);
      },
    },
    setAttribute(k, v) {
      this.attributes[k] = String(v);
      if (k === 'id') this.id = String(v);
    },
    getAttribute(k) {
      return this.attributes[k] ?? null;
    },
    removeAttribute(k) {
      delete this.attributes[k];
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
    focus() {},
    querySelector(sel) {
      if (sel === 'h4' || sel === 'p') return null;
      if (sel.startsWith('#')) {
        const targetId = sel.slice(1);
        const search = (node) => {
          if (node.id === targetId) return node;
          for (const ch of node.children || []) {
            const found = search(ch);
            if (found) return found;
          }
          return null;
        };
        return search(el);
      }
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
  return el;
}

// ── 1. Static & structural verification of Pass & Play wrong-guess branches ──
(function testEngineWrongGuessBranchesSuppressVar() {
  // player_chain.js Pass & Play wrong-guess branch must use toast(..., 'error') and not showFeedback
  const pcMatch = PLAYER_CHAIN_SRC.match(
    /if \(pnpActive\)\s*\{\s*const pnpRes = FootyEngineKit\.onGuessResult\(\{\s*isCorrect: false,[\s\S]*?return;\s*\}/
  );
  assert.ok(pcMatch, 'player_chain.js must have if (pnpActive) wrong-guess branch');
  assert.ok(
    pcMatch[0].includes('FootyUI.toast(') && pcMatch[0].includes("'error'"),
    'player_chain.js Pass & Play wrong guess must call FootyUI.toast(..., "error")'
  );
  assert.ok(
    !pcMatch[0].includes('showFeedback'),
    'player_chain.js Pass & Play wrong guess must NOT call FootyUI.showFeedback'
  );
  assert.ok(
    !pcMatch[0].includes('onVarAccepted'),
    'player_chain.js Pass & Play wrong guess must NOT wire onVarAccepted'
  );

  // transfer_destination.js Pass & Play wrong-guess branch must use toast(..., 'error') and not showFeedback
  const tdMatch = TRANSFER_DEST_SRC.match(
    /if \(pnpActive\)\s*\{\s*const pnpRes = FootyEngineKit\.onGuessResult\(\{\s*isCorrect: false,[\s\S]*?return;\s*\}/
  );
  assert.ok(tdMatch, 'transfer_destination.js must have if (pnpActive) wrong-guess branch');
  assert.ok(
    tdMatch[0].includes('FootyUI.toast(') && tdMatch[0].includes("'error'"),
    'transfer_destination.js Pass & Play wrong guess must call FootyUI.toast(..., "error")'
  );
  assert.ok(
    !tdMatch[0].includes('showFeedback'),
    'transfer_destination.js Pass & Play wrong guess must NOT call FootyUI.showFeedback'
  );
  assert.ok(
    !tdMatch[0].includes('onVarAccepted'),
    'transfer_destination.js Pass & Play wrong guess must NOT wire onVarAccepted'
  );

  console.log(
    '  ✓ player_chain and transfer_destination PnP wrong-guess branches use error toast without VAR'
  );
})();

// ── 2. Fail-closed handleVarApproved in player_chain.js and transfer_destination.js ──
(function testFailClosedHandleVarApprovedInPnP() {
  // 2a. player_chain.js
  const pcHandleSrc = extractFunction(PLAYER_CHAIN_SRC, 'handleVarApproved');
  assert.ok(
    !pcHandleSrc.includes('onGuessResult'),
    'player_chain.js handleVarApproved must not contain Pass & Play onGuessResult scoring branch'
  );

  let pnpActive = true;
  let livesAdded = 0;
  let onGuessResultCalls = 0;
  let endGameCalls = 0;
  const pcCtx = {
    FootyEngineKit: {
      isPassAndPlayActive: () => pnpActive,
      onGuessResult: () => {
        onGuessResultCalls++;
        return { owner: { index: 1 } };
      },
    },
    FootyUI: {
      evidenceMentionsClub: (text, club) => text.toLowerCase().includes(club.toLowerCase()),
      toast: () => {},
    },
    FootyI18n: { t: (_k, fallback) => fallback || '' },
    document: { getElementById: () => null },
    livesCtrl: {
      add: (n, reason) => {
        assert.strictEqual(reason, 'var');
        livesAdded += n;
      },
    },
    wrongGuesses: { delete: () => {}, clear: () => {} },
    activeGameData: {
      steps: [{ step_number: 1, active_clubs: ['Arsenal', 'Barcelona'] }],
    },
    activeStepIndex: 0,
    guessedPlayers: [],
    stepRecords: [],
    gameOver: false,
    varLifecycle: {
      guardApproval: ({ onApprove }) => onApprove(),
    },
    saveSessionProgress: () => {},
    renderChainUI: () => {},
    updateActiveStepPanel: () => {},
    persistence: { save: () => {} },
    endGame: () => {
      endGameCalls++;
    },
  };
  vm.runInNewContext(pcHandleSrc, pcCtx);

  const validRes = { accepted: true, club: 'Arsenal & Barcelona', reason: 'Played for both' };
  const pnpResult = pcCtx.handleVarApproved('Thierry Henry', validRes, 0);
  assert.strictEqual(pnpResult, false, 'player_chain handleVarApproved must fail closed in PnP');
  assert.strictEqual(livesAdded, 0, 'No life added when PnP is active');
  assert.strictEqual(onGuessResultCalls, 0, 'No PnP onGuessResult call when PnP is active');
  assert.strictEqual(pcCtx.activeStepIndex, 0, 'activeStepIndex unchanged when PnP is active');
  assert.strictEqual(pcCtx.stepRecords.length, 0, 'stepRecords unchanged when PnP is active');

  // Solo mode must still succeed
  pnpActive = false;
  const soloResult = pcCtx.handleVarApproved('Thierry Henry', validRes, 0);
  assert.strictEqual(soloResult, true, 'player_chain handleVarApproved must still succeed in solo');
  assert.strictEqual(livesAdded, 1, 'Solo VAR approval refunds 1 life');
  assert.strictEqual(pcCtx.activeStepIndex, 1, 'Solo VAR approval advances step');
  assert.strictEqual(endGameCalls, 1, 'Solo VAR approval completes final step');

  // 2b. transfer_destination.js
  const tdHandleSrc = extractFunction(TRANSFER_DEST_SRC, 'handleVarApproved');
  assert.ok(
    !tdHandleSrc.includes('onGuessResult'),
    'transfer_destination.js handleVarApproved must not contain Pass & Play onGuessResult scoring branch'
  );

  let tdPnpActive = true;
  let tdLivesAdded = 0;
  let tdOnGuessResultCalls = 0;
  const tdCtx = {
    FootyEngineKit: {
      isPassAndPlayActive: () => tdPnpActive,
      onGuessResult: () => {
        tdOnGuessResultCalls++;
        return { owner: { index: 1 } };
      },
    },
    document: { getElementById: () => null },
    setTimeout: () => {},
    livesCtrl: {
      add: (n, reason) => {
        assert.strictEqual(reason, 'var');
        tdLivesAdded += n;
      },
    },
    wrongGuesses: { delete: () => {}, clear: () => {} },
    activeGameData: {
      transfers: [{ to_club_name: 'Real Madrid' }, { to_club_name: 'Juventus' }],
    },
    activeStep: 0,
    score: 0,
    gameOver: false,
    varLifecycle: {
      guardApproval: ({ onApprove }) => onApprove(),
    },
    updateStepState: () => {},
    checkWinLoss: () => {},
    persistence: { save: () => {} },
    endGame: () => {},
  };
  vm.runInNewContext(tdHandleSrc, tdCtx);

  const tdPnpResult = tdCtx.handleVarApproved('Manchester United', 0, { accepted: true });
  assert.strictEqual(
    tdPnpResult,
    false,
    'transfer_destination handleVarApproved must fail closed in PnP'
  );
  assert.strictEqual(tdLivesAdded, 0, 'No life added in transfer_destination when PnP is active');
  assert.strictEqual(tdOnGuessResultCalls, 0, 'No PnP onGuessResult call in transfer_destination');
  assert.strictEqual(tdCtx.score, 0, 'score unchanged when PnP is active');
  assert.strictEqual(tdCtx.activeStep, 0, 'activeStep unchanged when PnP is active');

  tdPnpActive = false;
  const tdSoloResult = tdCtx.handleVarApproved('Manchester United', 0, { accepted: true });
  assert.strictEqual(
    tdSoloResult,
    true,
    'transfer_destination handleVarApproved must still succeed in solo'
  );
  assert.strictEqual(tdLivesAdded, 1, 'Solo VAR approval refunds 1 life');
  assert.strictEqual(tdCtx.score, 1, 'Solo VAR approval increments score');
  assert.strictEqual(tdCtx.activeStep, 1, 'Solo VAR approval advances step');

  console.log(
    '  ✓ handleVarApproved fails closed in PnP and preserves solo behavior in both engines'
  );
})();

// ── 3. FootyUI.showFeedback forces canShowVar = false during Pass & Play ──
(function testFootyUIShowFeedbackSuppressesVarInPnP() {
  const body = createFakeEl('body');
  const head = createFakeEl('head');
  let pnpIsActive = true;
  const renderedCards = [];

  const doc = {
    readyState: 'loading',
    body,
    head,
    documentElement: createFakeEl('html'),
    createElement: (tag) => {
      const el = createFakeEl(tag);
      if (tag === 'div') renderedCards.push(el);
      return el;
    },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const win = {
    document: doc,
    location: {
      pathname: '/games/player_chain.html',
      search: '',
      href: 'http://localhost/games/player_chain.html',
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: 'node-test' },
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    requestAnimationFrame: (cb) => cb(),
    FootyPassAndPlay: { isActive: () => pnpIsActive },
  };
  win.window = win;
  win.self = win;

  vm.runInNewContext(FOOTY_UI_SRC, {
    window: win,
    document: doc,
    localStorage: win.localStorage,
    sessionStorage: win.sessionStorage,
    navigator: win.navigator,
    location: win.location,
    setTimeout: win.setTimeout,
    clearTimeout: win.clearTimeout,
    console: { log: () => {}, warn: () => {}, error: () => {} },
    URLSearchParams,
  });

  assert.ok(win.FootyUI, 'FootyUI must initialize');
  assert.strictEqual(
    typeof win.FootyUI.resetVarState,
    'function',
    'FootyUI.resetVarState must be exposed'
  );

  // With PnP active, showFeedback must NOT render #fa-feedback-var-btn
  renderedCards.length = 0;
  win.FootyUI.showFeedback({
    isCorrect: false,
    title: 'WRONG GUESS',
    message: 'Not valid',
    guess: 'Lionel Messi',
    gameId: 'player_chain',
  });
  const pnpHasVarBtn = renderedCards.some((el) =>
    String(el.innerHTML).includes('fa-feedback-var-btn')
  );
  assert.strictEqual(
    pnpHasVarBtn,
    false,
    'FootyUI.showFeedback must suppress Check VAR button when Pass & Play is active'
  );

  // With PnP inactive (solo), showFeedback MUST render #fa-feedback-var-btn
  pnpIsActive = false;
  renderedCards.length = 0;
  win.FootyUI.showFeedback({
    isCorrect: false,
    title: 'WRONG GUESS',
    message: 'Not valid',
    guess: 'Lionel Messi',
    gameId: 'player_chain',
  });
  const soloHasVarBtn = renderedCards.some((el) =>
    String(el.innerHTML).includes('fa-feedback-var-btn')
  );
  assert.strictEqual(
    soloHasVarBtn,
    true,
    'FootyUI.showFeedback must still show Check VAR button in solo mode'
  );

  console.log(
    '  ✓ FootyUI.showFeedback forces canShowVar = false in PnP and preserves solo Check VAR'
  );
})();

// ── 4. syncPuzzleOverrides guards in player_chain.js and transfer_destination.js ──
(function testSyncPuzzleOverridesGuards() {
  // Verify player_chain.js captures bootPuzzleId and checks activePuzzleId !== bootPuzzleId, isPassAndPlayActive(), gameOver
  const pcSyncMatch = PLAYER_CHAIN_SRC.match(
    /if \(FootyUI\.syncPuzzleOverrides\)\s*\{([\s\S]*?)FootyUI\.syncPuzzleOverrides\('player_chain',\s*bootPuzzleId,\s*\(overrides\)\s*=>\s*\{([\s\S]*?)if \(!activeGameData/
  );
  assert.ok(
    pcSyncMatch,
    'player_chain.js must capture bootPuzzleId and pass it to syncPuzzleOverrides'
  );
  assert.ok(
    pcSyncMatch[1].includes('const bootPuzzleId = activePuzzleId'),
    'player_chain.js must capture bootPuzzleId from activePuzzleId'
  );
  assert.ok(
    pcSyncMatch[2].includes('activePuzzleId !== bootPuzzleId') &&
      pcSyncMatch[2].includes('isPassAndPlayActive()') &&
      pcSyncMatch[2].includes('gameOver'),
    'player_chain.js syncPuzzleOverrides callback must guard against puzzleId change, PnP active, and gameOver'
  );

  // Verify transfer_destination.js captures syncBootPuzzleId and checks puzzleId !== syncBootPuzzleId, isPassAndPlayActive(), gameOver
  const tdSyncMatch = TRANSFER_DEST_SRC.match(
    /if \(typeof FootyUI\.syncPuzzleOverrides === 'function'\)\s*\{([\s\S]*?)FootyUI\.syncPuzzleOverrides\(GAME_ID,\s*syncBootPuzzleId,\s*\(overrides\)\s*=>\s*\{([\s\S]*?)if \(!Array\.isArray\(overrides\)/
  );
  assert.ok(
    tdSyncMatch,
    'transfer_destination.js must capture syncBootPuzzleId and pass it to syncPuzzleOverrides'
  );
  assert.ok(
    tdSyncMatch[1].includes('const syncBootPuzzleId = puzzleId'),
    'transfer_destination.js must capture syncBootPuzzleId from puzzleId'
  );
  assert.ok(
    tdSyncMatch[2].includes('puzzleId !== syncBootPuzzleId') &&
      tdSyncMatch[2].includes('isPassAndPlayActive()') &&
      tdSyncMatch[2].includes('gameOver'),
    'transfer_destination.js syncPuzzleOverrides callback must guard against puzzleId change, PnP active, and gameOver'
  );

  // Behavioral execution of the extracted guard conditions
  function makeGuardRunner(guardExpr) {
    return vm.runInNewContext(`(state) => {
      let applied = false;
      const { activePuzzleId, puzzleId, bootPuzzleId, syncBootPuzzleId, pnpActive, gameOver } = state;
      const FootyEngineKit = { isPassAndPlayActive: () => pnpActive };
      (() => {
        if (${guardExpr}) return;
        applied = true;
      })();
      return applied;
    }`);
  }

  const runPcGuard = makeGuardRunner(
    "activePuzzleId !== bootPuzzleId || (typeof FootyEngineKit !== 'undefined' && FootyEngineKit.isPassAndPlayActive()) || gameOver"
  );
  assert.strictEqual(
    runPcGuard({
      activePuzzleId: '2026-01-01',
      bootPuzzleId: '2026-01-01',
      pnpActive: false,
      gameOver: false,
    }),
    true,
    'Solo matching active puzzle applies overrides'
  );
  assert.strictEqual(
    runPcGuard({
      activePuzzleId: '2026-01-02',
      bootPuzzleId: '2026-01-01',
      pnpActive: false,
      gameOver: false,
    }),
    false,
    'Stale puzzleId is rejected'
  );
  assert.strictEqual(
    runPcGuard({
      activePuzzleId: '2026-01-01',
      bootPuzzleId: '2026-01-01',
      pnpActive: true,
      gameOver: false,
    }),
    false,
    'Pass & Play active is rejected'
  );
  assert.strictEqual(
    runPcGuard({
      activePuzzleId: '2026-01-01',
      bootPuzzleId: '2026-01-01',
      pnpActive: false,
      gameOver: true,
    }),
    false,
    'gameOver is rejected'
  );

  const runTdGuard = makeGuardRunner(
    "puzzleId !== syncBootPuzzleId || (typeof FootyEngineKit !== 'undefined' && FootyEngineKit.isPassAndPlayActive()) || gameOver"
  );
  assert.strictEqual(
    runTdGuard({ puzzleId: 42, syncBootPuzzleId: 42, pnpActive: false, gameOver: false }),
    true,
    'transfer_destination solo matching active puzzle applies overrides'
  );
  assert.strictEqual(
    runTdGuard({ puzzleId: 99, syncBootPuzzleId: 42, pnpActive: false, gameOver: false }),
    false,
    'transfer_destination stale puzzleId is rejected'
  );
  assert.strictEqual(
    runTdGuard({ puzzleId: 42, syncBootPuzzleId: 42, pnpActive: true, gameOver: false }),
    false,
    'transfer_destination Pass & Play active is rejected'
  );
  assert.strictEqual(
    runTdGuard({ puzzleId: 42, syncBootPuzzleId: 42, pnpActive: false, gameOver: true }),
    false,
    'transfer_destination gameOver is rejected'
  );

  console.log('  ✓ syncPuzzleOverrides guards reject stale puzzleId, Pass & Play, and gameOver');
})();

// ── 5. Solo varState preservation across startMatch, rematch, and exitToSolo ──
(async function testSoloVarStatePreservationAcrossPnPLifecycle() {
  const head = createFakeEl('head');
  const body = createFakeEl('body');
  const main = createFakeEl('main');
  const guessPanel = createFakeEl('section');
  guessPanel.id = 'fa-guess-panel';
  main.appendChild(guessPanel);
  body.appendChild(main);

  const doc = {
    readyState: 'loading',
    head,
    body,
    documentElement: createFakeEl('html'),
    createElement: (tag) => createFakeEl(tag),
    getElementById: (id) => {
      const find = (node) => {
        if (node.id === id) return node;
        for (const ch of node.children || []) {
          const r = find(ch);
          if (r) return r;
        }
        return null;
      };
      return find(body) || find(head);
    },
    querySelector: (sel) => {
      if (sel === 'main') return main;
      if (sel === '#fa-guess-panel') return guessPanel;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  // Load real FootyUI varState + resetVarState via games/footy-ui.js
  const win = {
    document: doc,
    location: {
      pathname: '/games/player_chain.html',
      search: '',
      href: 'http://localhost/games/player_chain.html',
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: 'node-test' },
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    requestAnimationFrame: (cb) => cb(),
  };
  win.window = win;
  win.self = win;

  const sandbox = {
    window: win,
    document: doc,
    localStorage: win.localStorage,
    sessionStorage: win.sessionStorage,
    navigator: win.navigator,
    location: win.location,
    setTimeout: win.setTimeout,
    clearTimeout: win.clearTimeout,
    setInterval: win.setInterval,
    clearInterval: win.clearInterval,
    console: { log: () => {}, warn: () => {}, error: () => {} },
    URLSearchParams,
    fetch: async () => ({ ok: false, status: 404 }),
  };

  vm.runInNewContext(FOOTY_UI_SRC, sandbox);
  vm.runInNewContext(PNP_SRC, sandbox);

  assert.ok(win.FootyUI && win.FootyPassAndPlay, 'FootyUI and FootyPassAndPlay must load');

  // Simulate player spending a solo VAR token before entering Pass & Play
  const vs = win.FootyUI.getVarState();
  vs.checkedPlayers.add('lionel messi');
  vs.tokens = 0;
  vs.successfulUses = 1;
  vs.maxSuccess = 3;

  let exitToSoloCalled = 0;
  const adapter = {
    gameId: 'player_chain',
    initialLives: 5,
    getPuzzleNum: () => 12,
    resetBoardForMatch: () => {},
    exitToSolo: () => {
      exitToSoloCalled++;
      // Confirm solo varState is ALREADY restored before adapter.exitToSolo runs
      const cur = win.FootyUI.getVarState();
      assert.strictEqual(cur.tokens, 0, 'Solo tokens must be restored before adapter.exitToSolo');
      assert.strictEqual(cur.successfulUses, 1, 'Solo successfulUses must be restored');
      assert.strictEqual(
        cur.checkedPlayers.has('lionel messi'),
        true,
        'Solo checkedPlayers must be restored'
      );
    },
  };

  // 1. startMatch snapshots solo varState and resets varState cleanly
  win.FootyPassAndPlay.startMatch(adapter, { p1Name: 'Alice', p2Name: 'Bob', livesPerPlayer: 3 });
  assert.strictEqual(vs.tokens, 1, 'startMatch resets varState.tokens to 1');
  assert.strictEqual(vs.successfulUses, 0, 'startMatch resets varState.successfulUses to 0');
  assert.strictEqual(vs.checkedPlayers.size, 0, 'startMatch clears varState.checkedPlayers');

  // 2. Simulate unexpected varState mutation during match, then rematch resets it again
  vs.checkedPlayers.add('cristiano ronaldo');
  vs.tokens = 0;
  vs.successfulUses = 2;
  await win.FootyPassAndPlay.rematch(null);
  assert.strictEqual(vs.tokens, 1, 'rematch resets varState.tokens to 1');
  assert.strictEqual(vs.successfulUses, 0, 'rematch resets varState.successfulUses to 0');
  assert.strictEqual(vs.checkedPlayers.size, 0, 'rematch clears varState.checkedPlayers');

  // 3. exitToSolo restores the original solo snapshot (no free VAR token reset!)
  win.FootyPassAndPlay.exitToSolo();
  assert.strictEqual(exitToSoloCalled, 1, 'adapter.exitToSolo was invoked');
  assert.strictEqual(vs.tokens, 0, 'exitToSolo restores spent solo VAR token (0)');
  assert.strictEqual(vs.successfulUses, 1, 'exitToSolo restores solo successfulUses (1)');
  assert.strictEqual(vs.maxSuccess, 3, 'exitToSolo restores solo maxSuccess (3)');
  assert.strictEqual(
    vs.checkedPlayers.has('lionel messi'),
    true,
    'exitToSolo restores solo checkedPlayers'
  );
  assert.strictEqual(
    vs.checkedPlayers.has('cristiano ronaldo'),
    false,
    'exitToSolo does not leak match checkedPlayers into solo'
  );

  console.log('  ✓ Solo varState snapshot preserved across startMatch, rematch, and exitToSolo');

  // ── 6. startMatch dismisses open .fa-feedback-backdrop / #fa-feedback-backdrop safely ──
  (function testStartMatchDismissesFeedbackBackdrop() {
    const closeCalls = [];
    const feedbackEl = createFakeEl('div');
    feedbackEl.id = 'fa-feedback-backdrop';
    feedbackEl.className = 'fa-feedback-backdrop';
    feedbackEl.classList.add('fa-feedback-backdrop');
    const varBtn = createFakeEl('button');
    varBtn.id = 'fa-feedback-var-btn';
    feedbackEl.appendChild(varBtn);
    body.appendChild(feedbackEl);

    const origQsa = doc.querySelectorAll;
    doc.querySelectorAll = (sel) => {
      if (sel === '.fa-feedback-backdrop') {
        return body.children.filter((ch) => ch.classList?.contains?.('fa-feedback-backdrop'));
      }
      return [];
    };

    const origDialog = win.FootyUI.FootyDialog;
    win.FootyUI.FootyDialog = {
      open: () => {},
      close: (el, opts) => {
        closeCalls.push({ el, opts });
      },
    };

    win.FootyPassAndPlay.startMatch(adapter, { p1Name: 'Alice', p2Name: 'Bob', livesPerPlayer: 3 });
    assert.strictEqual(
      closeCalls.length,
      1,
      'startMatch must call FootyDialog.close on open feedback backdrop'
    );
    assert.strictEqual(
      closeCalls[0].el,
      feedbackEl,
      'FootyDialog.close received feedback backdrop'
    );
    assert.strictEqual(
      feedbackEl.parentNode,
      null,
      'startMatch must remove .fa-feedback-backdrop from the DOM'
    );
    assert.strictEqual(
      doc.getElementById('fa-feedback-var-btn'),
      null,
      'No clickable #fa-feedback-var-btn remains after startMatch'
    );

    // Also verify safety when FootyDialog is absent and backdrop is already detached
    const detachedEl = createFakeEl('div');
    detachedEl.classList.add('fa-feedback-backdrop');
    win.FootyUI.FootyDialog = null;
    doc.querySelectorAll = (sel) => (sel === '.fa-feedback-backdrop' ? [detachedEl] : []);
    win.FootyPassAndPlay.startMatch(adapter, { p1Name: 'Alice', p2Name: 'Bob', livesPerPlayer: 3 });

    win.FootyUI.FootyDialog = origDialog;
    doc.querySelectorAll = origQsa;
    win.FootyPassAndPlay.exitToSolo();

    console.log('  ✓ FootyPassAndPlay.startMatch dismisses #fa-feedback-backdrop safely');
  })();

  // ── 7. startVarReview entry guard and async Pass & Play / puzzleId staleness guards ──
  await (async function testStartVarReviewGuards() {
    let pnpActive = true;
    const fetchResolvers = [];
    const trackedEvents = [];
    const varBody = createFakeEl('body');
    const varHead = createFakeEl('head');
    const varDoc = {
      readyState: 'loading',
      body: varBody,
      head: varHead,
      documentElement: createFakeEl('html'),
      createElement: (tag) => createFakeEl(tag),
      getElementById: () => null,
      querySelector: (sel) => {
        if (sel === '.fa-var-modal-backdrop') {
          return (
            varBody.children.find((ch) => ch.className.includes('fa-var-modal-backdrop')) || null
          );
        }
        return null;
      },
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const varWin = {
      document: varDoc,
      PUZZLE_ID: 101,
      PUZZLE_NUMBER: 101,
      location: {
        pathname: '/games/club_connect.html',
        search: '',
        href: 'http://localhost/games/club_connect.html',
      },
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      navigator: { userAgent: 'node-test', onLine: true },
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
      addEventListener: () => {},
      removeEventListener: () => {},
      setTimeout: (fn) => {
        if (typeof fn === 'function') fn();
        return 1;
      },
      clearTimeout: () => {},
      requestAnimationFrame: (cb) => cb(),
      FootyPassAndPlay: { isActive: () => pnpActive },
    };
    varWin.window = varWin;
    varWin.self = varWin;

    const varFetch = (url, init) => {
      if (
        init &&
        init.method === 'POST' &&
        String(init.body || '').includes('"type":"var_check"')
      ) {
        return new Promise((resolve) => {
          fetchResolvers.push((payload) =>
            resolve({
              ok: true,
              status: 200,
              text: async () => JSON.stringify(payload),
              json: async () => payload,
            })
          );
        });
      }
      if (init && init.method === 'POST' && String(init.body || '').includes('"event_type"')) {
        try {
          trackedEvents.push(JSON.parse(init.body));
        } catch (_) {}
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        text: async () => '{}',
        json: async () => ({}),
      });
    };

    vm.runInNewContext(FOOTY_UI_SRC, {
      window: varWin,
      document: varDoc,
      localStorage: varWin.localStorage,
      sessionStorage: varWin.sessionStorage,
      navigator: varWin.navigator,
      location: varWin.location,
      setTimeout: varWin.setTimeout,
      clearTimeout: varWin.clearTimeout,
      setInterval: () => 1,
      clearInterval: () => {},
      fetch: varFetch,
      console: { log: () => {}, warn: () => {}, error: () => {} },
      URLSearchParams,
      AbortController,
    });

    const varSt = varWin.FootyUI.getVarState();

    // 7a. Entry guard: calling startVarReview while PnP is active returns early without opening modal or consuming token
    pnpActive = true;
    varWin.FootyUI.startVarReview({
      guess: 'Arsenal',
      gameId: 'club_connect',
      puzzleNum: 101,
      puzzleId: 101,
      onVarAccepted: () => {
        throw new Error('onVarAccepted must not run when startVarReview is blocked by PnP');
      },
    });
    assert.strictEqual(varSt.tokens, 1, 'startVarReview in PnP must not consume VAR token');
    assert.strictEqual(
      varSt.checkedPlayers.size,
      0,
      'startVarReview in PnP must not mark guess as checked'
    );
    assert.strictEqual(
      fetchResolvers.length,
      0,
      'startVarReview in PnP must not dispatch VAR fetch'
    );
    assert.strictEqual(
      varBody.children.some((ch) => String(ch.className).includes('fa-var-modal-backdrop')),
      false,
      'startVarReview in PnP must not open VAR modal'
    );

    // 7b. In-flight guard: solo review resolves AFTER switching to Pass & Play
    pnpActive = false;
    let onAcceptedCalls = 0;
    varWin.FootyUI.startVarReview({
      guess: 'Chelsea',
      gameId: 'club_connect',
      puzzleNum: 101,
      puzzleId: 101,
      onVarAccepted: () => {
        onAcceptedCalls++;
        return true;
      },
    });
    assert.strictEqual(fetchResolvers.length, 1, 'Solo VAR review dispatches fetch');
    pnpActive = true;
    fetchResolvers.shift()({ accepted: true, reason: 'Valid club' });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      onAcceptedCalls,
      0,
      'In-flight solo VAR resolving during PnP must skip onVarAccepted'
    );
    assert.strictEqual(
      varSt.successfulUses,
      0,
      'Rejected stale VAR review must not increment successfulUses'
    );

    // 7c. In-flight guard: solo review resolves AFTER puzzleId changes
    varWin.FootyUI.resetVarState();
    pnpActive = false;
    varWin.PUZZLE_ID = 101;
    varWin.PUZZLE_NUMBER = 101;
    varWin.FootyUI.startVarReview({
      guess: 'Liverpool',
      gameId: 'club_connect',
      puzzleNum: 101,
      puzzleId: 101,
      onVarAccepted: () => {
        onAcceptedCalls++;
        return true;
      },
    });
    assert.strictEqual(fetchResolvers.length, 1, 'Second solo VAR review dispatches fetch');
    varWin.PUZZLE_ID = 102;
    varWin.PUZZLE_NUMBER = 102;
    fetchResolvers.shift()({ accepted: true, reason: 'Valid club' });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      onAcceptedCalls,
      0,
      'In-flight solo VAR resolving after puzzleId change must skip onVarAccepted'
    );
    assert.strictEqual(
      varSt.successfulUses,
      0,
      'Stale puzzleId VAR review must not increment successfulUses'
    );

    // 7d. Valid solo review with matching puzzleId and PnP inactive still calls onVarAccepted
    varWin.FootyUI.resetVarState();
    pnpActive = false;
    varWin.PUZZLE_ID = 102;
    varWin.PUZZLE_NUMBER = 102;
    varWin.FootyUI.startVarReview({
      guess: 'Everton',
      gameId: 'club_connect',
      puzzleNum: 102,
      puzzleId: 102,
      onVarAccepted: () => {
        onAcceptedCalls++;
        return true;
      },
    });
    assert.strictEqual(fetchResolvers.length, 1, 'Valid solo VAR review dispatches fetch');
    fetchResolvers.shift()({ accepted: true, reason: 'Valid club' });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      onAcceptedCalls,
      1,
      'Valid solo VAR review with matching puzzleId must invoke onVarAccepted'
    );
    assert.strictEqual(varSt.successfulUses, 1, 'Valid solo VAR review increments successfulUses');

    console.log(
      '  ✓ startVarReview blocks entry in PnP and rejects stale in-flight PnP/puzzleId approvals'
    );
  })();

  // ── 8. Fail-closed handleVarApproved in all 6 newly guarded VAR modes ──
  (function testRemainingSixVarModesFailClosedInPnP() {
    const engineSpecs = [
      {
        label: 'footy-top10-engine (top_transfers & top_scorers)',
        relPath: path.join('games', 'footy-top10-engine.js'),
        args: [{ Name: 'Neymar' }, { accepted: true, stat: '€222M' }],
      },
      {
        label: 'club_connect',
        relPath: path.join('src', 'engines', 'club_connect.js'),
        args: ['Arsenal', 2, { accepted: true }],
      },
      {
        label: 'passport_fc',
        relPath: path.join('src', 'engines', 'passport_fc.js'),
        args: [
          { Name: 'Lionel Messi' },
          { accepted: true, club: 'Barcelona', nationality: 'Argentina' },
          0,
        ],
      },
      {
        label: 'this_and_that',
        relPath: path.join('src', 'engines', 'this_and_that.js'),
        args: [
          { Name: 'Zlatan Ibrahimovic' },
          {
            accepted: true,
            reason: 'Verified career record across both criteria',
            statement_a_evidence: 'Played in Serie A',
            statement_b_evidence: 'Played in Ligue 1',
          },
        ],
      },
      {
        label: 'anyone_but',
        relPath: path.join('src', 'engines', 'anyone_but.js'),
        args: [{ Name: 'Karim Benzema' }, { accepted: true, reason: 'Played for Real Madrid' }],
      },
    ];

    engineSpecs.forEach(({ label, relPath, args }) => {
      const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
      const fnSrc = extractFunction(src, 'handleVarApproved');
      let livesAdded = 0;
      const engineCtx = {
        FootyEngineKit: { isPassAndPlayActive: () => true },
        livesCtrl: {
          add: () => {
            livesAdded++;
          },
        },
      };
      vm.runInNewContext(fnSrc, engineCtx);
      const outcome = engineCtx.handleVarApproved(...args);
      assert.strictEqual(
        outcome,
        false,
        `${label} handleVarApproved must return false when Pass & Play is active`
      );
      assert.strictEqual(livesAdded, 0, `${label} must not mutate lives during Pass & Play`);
    });

    console.log('  ✓ handleVarApproved fails closed in PnP across all 6 newly guarded VAR modes');
  })();

  // ── 9. Club Connect syncPuzzleOverrides guards & override persistence across exitToSolo ──
  (function testClubConnectOverrideGuardsAndMirroring() {
    const ccSrc = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'club_connect.js'), 'utf8');

    // Static check on syncPuzzleOverrides guard in club_connect.js
    const ccSyncMatch = ccSrc.match(
      /if \(typeof FootyUI\.syncPuzzleOverrides === 'function'\)\s*\{([\s\S]*?)FootyUI\.syncPuzzleOverrides\(GAME_ID,\s*bootPuzzleId,\s*\(overrides\)\s*=>\s*\{([\s\S]*?)if \(!Array\.isArray\(overrides\)/
    );
    assert.ok(
      ccSyncMatch,
      'club_connect.js must capture bootPuzzleId and pass it to syncPuzzleOverrides'
    );
    assert.ok(
      ccSyncMatch[1].includes('const bootPuzzleId = puzzleId'),
      'club_connect.js must capture const bootPuzzleId = puzzleId'
    );
    assert.ok(
      ccSyncMatch[2].includes('puzzleId !== bootPuzzleId') &&
        ccSyncMatch[2].includes('isPassAndPlayActive()') &&
        ccSyncMatch[2].includes('gameOver'),
      'club_connect.js syncPuzzleOverrides callback must guard puzzleId, PnP active, and gameOver'
    );

    // Behavioral check on mirrorClubOverrideToInitial + syncActiveGameData + exitToSolo
    const syncDataSrc = extractFunction(ccSrc, 'syncActiveGameData');
    const isSoloSrc = extractFunction(ccSrc, 'isSoloInitialPuzzle');
    const mirrorSrc = extractFunction(ccSrc, 'mirrorClubOverrideToInitial');
    const handleVarSrc = extractFunction(ccSrc, 'handleVarApproved');

    let pnpActive = false;
    const ccCtx = {
      FootyEngineKit: { isPassAndPlayActive: () => pnpActive },
      FootyUI: {
        normalizeStr: (s) =>
          String(s || '')
            .trim()
            .toLowerCase(),
        isClubMatch: (a, b) =>
          String(typeof a === 'object' && a ? a.name : a || '')
            .trim()
            .toLowerCase() ===
          String(typeof b === 'object' && b ? b.name : b || '')
            .trim()
            .toLowerCase(),
      },
      FootyI18n: { isSpanish: () => false },
      initialGameData: { club: 'Bayern Munich', players: ['P1', 'P2'], accepted_clubs: [] },
      initialPuzzleNum: 10,
      initialPuzzleId: 'cc-10',
      activeGameData: null,
      puzzleNum: 10,
      puzzleId: 'cc-10',
      acceptedClubOverrides: [],
      activeClubs: [],
      answerClubTarget: null,
      revealedCount: 1,
      totalPlayers: 5,
      gameOver: false,
      livesCtrl: { add: () => {}, get: () => 3 },
      wrongGuesses: { delete: () => {} },
      varLifecycle: { guardApproval: ({ onApprove }) => onApprove() },
      recordTimelineStep: () => {},
      endGame: () => {},
    };
    ccCtx.activeGameData = ccCtx.initialGameData;

    vm.runInNewContext(`${syncDataSrc}\n${isSoloSrc}\n${mirrorSrc}\n${handleVarSrc}`, ccCtx);

    // 1. Solo cloud override mirrored to initialGameData.accepted_clubs
    ccCtx.acceptedClubOverrides.push('Borussia Dortmund');
    ccCtx.mirrorClubOverrideToInitial('Borussia Dortmund');
    ccCtx.mirrorClubOverrideToInitial('Borussia Dortmund'); // dedupe check

    // 2. Solo VAR approval mirrored to initialGameData.accepted_clubs
    const varOk = ccCtx.handleVarApproved('RB Leipzig', 1, { accepted: true });
    assert.strictEqual(varOk, true, 'Solo Club Connect VAR approval succeeds');
    assert.deepStrictEqual(
      ccCtx.initialGameData.accepted_clubs,
      ['Borussia Dortmund', 'RB Leipzig'],
      'Both synced and locally approved solo overrides are mirrored to initialGameData.accepted_clubs'
    );

    // 3. During Pass & Play or different puzzleId, mirrorClubOverrideToInitial must NOT mutate initialGameData
    pnpActive = true;
    ccCtx.activeGameData = { club: 'Juventus', players: ['P3'], accepted_clubs: [] };
    ccCtx.puzzleId = 'pnp-99';
    ccCtx.syncActiveGameData(ccCtx.activeGameData);
    assert.deepStrictEqual(
      ccCtx.acceptedClubOverrides,
      [],
      'Pass & Play board uses its own clean accepted_clubs'
    );
    ccCtx.mirrorClubOverrideToInitial('Inter Milan');
    pnpActive = false;
    ccCtx.mirrorClubOverrideToInitial('AC Milan'); // puzzleId !== initialPuzzleId
    assert.deepStrictEqual(
      ccCtx.initialGameData.accepted_clubs,
      ['Borussia Dortmund', 'RB Leipzig'],
      'initialGameData.accepted_clubs must not be mutated during PnP or non-initial puzzle'
    );

    // 4. Returning to solo restores initialGameData and preserves both overrides
    ccCtx.activeGameData = ccCtx.initialGameData;
    ccCtx.puzzleNum = ccCtx.initialPuzzleNum;
    ccCtx.puzzleId = ccCtx.initialPuzzleId;
    ccCtx.syncActiveGameData(ccCtx.activeGameData);
    assert.deepStrictEqual(
      ccCtx.acceptedClubOverrides,
      ['Borussia Dortmund', 'RB Leipzig'],
      'exitToSolo preserves both cloud-synced and locally VAR-approved solo club overrides'
    );

    console.log(
      '  ✓ Club Connect syncPuzzleOverrides guards and override mirroring preserve solo overrides across exitToSolo'
    );
  })();

  // ── 10. club_connect.js syncPuzzleOverrides behavioral guards and Pass & Play mystery club reveal banner ──
  (function testClubConnectSyncBehaviorAndRevealBanner() {
    const CLUB_CONNECT_SRC = fs.readFileSync(
      path.join(ROOT, 'src', 'engines', 'club_connect.js'),
      'utf8'
    );
    const ccSyncMatch = CLUB_CONNECT_SRC.match(
      /const bootPuzzleId = puzzleId;[\s\S]*?FootyUI\.syncPuzzleOverrides\(GAME_ID, bootPuzzleId, \(overrides\) => \{([\s\S]*?)\n {8}\}\);/
    );
    assert.ok(
      ccSyncMatch,
      'club_connect.js must capture bootPuzzleId and pass it to FootyUI.syncPuzzleOverrides'
    );

    // Behavioral check of club_connect.js syncPuzzleOverrides guard
    const ccSyncFn = new Function(
      'getPuzzleId',
      'getPnp',
      'getGameOver',
      'bootPuzzleId',
      'acceptedClubOverrides',
      'activeClubs',
      'FootyUI',
      'mirrorClubOverrideToInitial',
      'overrides',
      `
        const puzzleId = getPuzzleId();
        const gameOver = getGameOver();
        const FootyEngineKit = { isPassAndPlayActive: getPnp };
        ${ccSyncMatch[1]}
      `
    );
    const ccAccepted = [];
    const ccClubs = [];
    const mirrored = [];
    const ccFootyUi = {
      normalizeStr: (s) =>
        String(s || '')
          .trim()
          .toLowerCase(),
    };
    const mirrorStub = (clubName) => mirrored.push(clubName);
    // Stale puzzleId rejected
    ccSyncFn(
      () => 99,
      () => false,
      () => false,
      42,
      ccAccepted,
      ccClubs,
      ccFootyUi,
      mirrorStub,
      [{ club: 'Arsenal' }]
    );
    assert.strictEqual(ccAccepted.length, 0, 'club_connect override must reject stale puzzleId');
    // Active Pass & Play rejected
    ccSyncFn(
      () => 42,
      () => true,
      () => false,
      42,
      ccAccepted,
      ccClubs,
      ccFootyUi,
      mirrorStub,
      [{ club: 'Arsenal' }]
    );
    assert.strictEqual(
      ccAccepted.length,
      0,
      'club_connect override must reject active Pass & Play'
    );
    // gameOver rejected
    ccSyncFn(
      () => 42,
      () => false,
      () => true,
      42,
      ccAccepted,
      ccClubs,
      ccFootyUi,
      mirrorStub,
      [{ club: 'Arsenal' }]
    );
    assert.strictEqual(ccAccepted.length, 0, 'club_connect override must reject gameOver');
    // Valid solo active puzzle accepted
    ccSyncFn(
      () => 42,
      () => false,
      () => false,
      42,
      ccAccepted,
      ccClubs,
      ccFootyUi,
      mirrorStub,
      [{ club: 'Arsenal' }]
    );
    assert.deepStrictEqual(
      ccAccepted,
      ['Arsenal'],
      'club_connect override must accept valid solo puzzle'
    );
    assert.deepStrictEqual(
      mirrored,
      ['Arsenal'],
      'club_connect override must mirror accepted solo club to initialGameData'
    );

    // Behavioral check of club_connect.js reveal banner & getRevealedClubInfo
    const ccBannerHelpersSrc = [
      extractFunction(CLUB_CONNECT_SRC, 'getRevealedClubInfo'),
      extractFunction(CLUB_CONNECT_SRC, 'renderPnpAnswerBanner'),
      extractFunction(CLUB_CONNECT_SRC, 'clearPnpAnswerBanner'),
    ].join('\n');
    const ccSection = createFakeEl('section');
    const ccCardsGrid = createFakeEl('div');
    ccCardsGrid.id = 'cards-grid';
    ccSection.appendChild(ccCardsGrid);
    const ccDoc = {
      getElementById(id) {
        const find = (node) => {
          if (node.id === id) return node;
          for (const ch of node.children || []) {
            const hit = find(ch);
            if (hit) return hit;
          }
          return null;
        };
        return find(ccSection);
      },
      createElement: (tag) => createFakeEl(tag),
    };
    const ccCtx = {
      document: ccDoc,
      activeGameData: { club: 'Mainz 05' },
      didPnpSolve: false,
      FootyI18n: {
        t: (k) => (k === 'cc_mystery_club_label' ? 'THE MYSTERY CLUB' : 'THE MYSTERY CLUB WAS'),
      },
    };
    vm.runInNewContext(ccBannerHelpersSrc, ccCtx);
    const revealedInfo = ccCtx.getRevealedClubInfo();
    assert.strictEqual(revealedInfo.label, 'THE MYSTERY CLUB WAS');
    assert.strictEqual(revealedInfo.value, 'Mainz 05');
    ccCtx.renderPnpAnswerBanner();
    const banner = ccDoc.getElementById('cc-pnp-answer-banner');
    assert.ok(banner, 'renderPnpAnswerBanner must insert #cc-pnp-answer-banner after #cards-grid');
    assert.strictEqual(banner.getAttribute('role'), 'status', 'banner must have role="status"');
    assert.strictEqual(banner.children[0].textContent, 'THE MYSTERY CLUB WAS');
    assert.strictEqual(banner.children[1].textContent, 'Mainz 05');

    ccCtx.didPnpSolve = true;
    ccCtx.renderPnpAnswerBanner();
    assert.strictEqual(
      ccDoc.getElementById('cc-pnp-answer-banner').children[0].textContent,
      'THE MYSTERY CLUB',
      'solved banner must use cc_mystery_club_label'
    );

    ccCtx.clearPnpAnswerBanner();
    assert.strictEqual(
      ccDoc.getElementById('cc-pnp-answer-banner'),
      null,
      'clearPnpAnswerBanner must remove #cc-pnp-answer-banner on board reset'
    );
    console.log(
      '  ✓ club_connect.js syncPuzzleOverrides behavioral guards and PnP mystery club banner verified'
    );
  })();

  // ── 10. Guard pending-loss storage clears against Pass & Play (start, play, rematch, end, exitToSolo) ──
  (() => {
    const lsStore = new Map();
    const localStorage = {
      getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
      setItem: (k, v) => {
        lsStore.set(k, String(v));
      },
      removeItem: (k) => {
        lsStore.delete(k);
      },
      clear: () => lsStore.clear(),
    };
    const timers = new Map();
    let nextTimerId = 1;
    let pnpActive = false;

    const ctx = {
      console,
      localStorage,
      location: {
        pathname: '/games/passport_fc.html',
        search: '',
        href: 'https://playmaker.best/games/passport_fc.html',
      },
      document: {
        readyState: 'loading',
        documentElement: { lang: 'en', dataset: {}, classList: createFakeEl('html').classList },
        body: createFakeEl('body'),
        head: createFakeEl('head'),
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {},
        removeEventListener: () => {},
        createElement: (tag) => createFakeEl(tag),
      },
      URLSearchParams,
      Date,
      Math,
      JSON,
      Map,
      Set,
      Object,
      Array,
      Number,
      String,
      Boolean,
      RegExp,
      Error,
      Promise,
      setTimeout: (fn, ms) => {
        const id = nextTimerId++;
        timers.set(id, { fn, ms });
        return id;
      },
      clearTimeout: (id) => {
        timers.delete(id);
      },
      addEventListener: () => {},
      removeEventListener: () => {},
      FootyPassAndPlay: {
        isActive: () => pnpActive,
      },
    };
    ctx.window = ctx;
    ctx.globalThis = ctx;
    ctx.self = ctx;
    vm.createContext(ctx);
    vm.runInContext(FOOTY_UI_SRC, ctx);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'games', 'footy-engine-kit.js'), 'utf8'), ctx);

    const storage = new ctx.FootyUI.FootyStorage('passport_fc');
    const puzzleNum = 77;
    storage.markPendingLoss(puzzleNum, { step: 2, lives: 0 }, false);
    assert.strictEqual(
      storage.hasPendingLoss(puzzleNum, false),
      true,
      'Solo pendingLoss must be persisted initially'
    );

    // 10a. FootyStorage.clearPendingLoss() refuses to clear while Pass & Play is active
    pnpActive = true;
    assert.strictEqual(
      storage.clearPendingLoss(puzzleNum, false),
      false,
      'FootyStorage.clearPendingLoss must return false while Pass & Play is active'
    );
    assert.strictEqual(
      storage.hasPendingLoss(puzzleNum, false),
      true,
      'Solo pendingLoss must remain true when FootyStorage.clearPendingLoss runs during PnP'
    );

    // 10b. varLifecycle.clearPendingLoss({ preserveStorage: true }) clears in-memory timer/dead state
    //      without calling onPendingLossClear — critical for exitToSolo() after matchState = null
    let cancelPendingDeadCalls = 0;
    let onClearCalls = 0;
    const fakeLives = {
      isDead: () => true,
      hasPendingDead: () => true,
      cancelPendingDead: () => {
        cancelPendingDeadCalls += 1;
      },
      get: () => 0,
    };
    const varLifecycle = ctx.FootyUI.createVarLifecycleController({
      isGameOver: () => false,
      getLivesCtrl: () => fakeLives,
      onEndGame: () => {},
      onPendingLossStart: () => {},
      onPendingLossClear: () => {
        onClearCalls += 1;
        if (ctx.FootyEngineKit.isPassAndPlayActive()) return false;
        return storage.clearPendingLoss(puzzleNum, false);
      },
    });

    // Simulate solo pending-loss timer active before entering Pass & Play
    pnpActive = false;
    varLifecycle.schedulePendingLoss(5000);
    assert.strictEqual(timers.size, 1, 'Solo pending-loss timer should be scheduled');

    // Pass & Play startMatch -> resetBoardForMatch (with preserveStorage)
    pnpActive = true;
    varLifecycle.clearPendingLoss({ preserveStorage: true });
    assert.strictEqual(timers.size, 0, 'Board reset must cancel in-memory pending-loss timer');
    assert.strictEqual(
      cancelPendingDeadCalls,
      1,
      'Board reset must cancel pendingDead on livesCtrl'
    );
    assert.strictEqual(onClearCalls, 0, 'preserveStorage must skip onPendingLossClear');
    assert.strictEqual(storage.hasPendingLoss(puzzleNum, false), true);

    // Pass & Play revealAllRemaining (calls clearPendingLoss() while pnpActive is true)
    varLifecycle.clearPendingLoss();
    assert.strictEqual(
      storage.hasPendingLoss(puzzleNum, false),
      true,
      'revealAllRemaining during Pass & Play must preserve solo pendingLoss'
    );

    // Pass & Play exitToSolo: matchState becomes null BEFORE adapter.exitToSolo() -> resetBoardForMatch()
    pnpActive = false;
    varLifecycle.clearPendingLoss({ preserveStorage: true });
    assert.strictEqual(
      storage.hasPendingLoss(puzzleNum, false),
      true,
      'exitToSolo board reset must preserve solo pendingLoss even after isActive() is false'
    );

    // Solo restore still sees pendingLoss: true and enforces finalization
    let finalized = 0;
    const persistence = ctx.FootyEngineKit.createPersistenceLifecycle({
      storage: () => storage,
      gameId: 'passport_fc',
      puzzleNum: () => puzzleNum,
      isBackInTime: () => false,
      isGameOver: () => false,
      onRestoreInProgress: () => true,
      onPendingLoss: () => {
        finalized += 1;
      },
    });
    assert.strictEqual(persistence.restore(), true);
    assert.strictEqual(
      finalized,
      1,
      'Returning to solo after Pass & Play must still finalize pendingLoss'
    );

    // Solo VAR appeal recovery / solo game end (without preserveStorage, pnpActive=false) still clears pendingLoss
    varLifecycle.clearPendingLoss();
    assert.strictEqual(
      storage.hasPendingLoss(puzzleNum, false),
      false,
      'Solo clearPendingLoss() must still clear pendingLoss in localStorage'
    );

    // 10c. Static contract across shared createEngineAdapter and all 7 VAR-enabled Pass & Play engine files (8 games)
    const pnpSrc = fs.readFileSync(path.join(ROOT, 'src', 'footy-pass-and-play.js'), 'utf8');
    const factorySrc = extractFunction(pnpSrc, 'createEngineAdapter');
    assert.ok(
      /clearVarPendingLoss\(\{\s*preserveStorage:\s*true\s*\}\)/.test(factorySrc),
      'src/footy-pass-and-play.js createEngineAdapter must call clearVarPendingLoss({ preserveStorage: true })'
    );
    const kitBackedEngines = [
      'src/engines/anyone_but.js',
      'src/engines/club_connect.js',
      'src/engines/player_chain.js',
      'src/engines/this_and_that.js',
      'src/engines/transfer_destination.js',
    ];
    for (const rel of kitBackedEngines) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.ok(
        /createEngineAdapter\(\{[\s\S]*?varLifecycle:\s*\(\)\s*=>\s*varLifecycle/.test(src) &&
          !/clearPendingLossOnReset:\s*false/.test(src),
        `${rel} createEngineAdapter config must wire varLifecycle for preserveStorage pending-loss clearing`
      );
    }

    const passportSrc = fs.readFileSync(
      path.join(ROOT, 'src', 'engines', 'passport_fc.js'),
      'utf8'
    );
    assert.ok(
      /onPendingLossClear:\s*\(\)\s*=>\s*persistence\.clearPendingLoss\(\)/.test(passportSrc),
      'passport_fc.js onPendingLossClear must delegate to persistence.clearPendingLoss()'
    );
    assert.ok(
      /createEngineAdapter\(\{[\s\S]*?varLifecycle:\s*\(\)\s*=>\s*varLifecycle/.test(passportSrc) &&
        !/clearPendingLossOnReset:\s*false/.test(passportSrc),
      'passport_fc.js createEngineAdapter config must wire varLifecycle for preserveStorage pending-loss clearing'
    );

    const top10Src = fs.readFileSync(path.join(ROOT, 'games', 'footy-top10-engine.js'), 'utf8');
    assert.ok(
      /const isPnp\s*=\s*\(\)\s*=>\s*Boolean\(global\.FootyEngineKit\?\.isPassAndPlayActive\?\.\(\)\)/.test(
        top10Src
      ) &&
        /onPendingLossClear:\s*\(\)\s*=>\s*\(?isPnp\(\)\s*\?\s*false\s*:\s*storage\.clearPendingLoss/.test(
          top10Src
        ),
      'footy-top10-engine.js onPendingLossClear must guard with isPassAndPlayActive()'
    );
    assert.ok(
      /varLifecycle\.clearPendingLoss\(\{\s*preserveStorage:\s*true\s*\}\)/.test(
        extractFunction(top10Src, 'resetBoardState')
      ),
      'footy-top10-engine.js resetBoardState must pass { preserveStorage: true }'
    );

    console.log(
      '  ✓ Pass & Play start/play/rematch/end/exitToSolo preserves solo pendingLoss across storage, lives, kit, passport_fc, and top10'
    );
  })();

  console.log('PASS: test_pnp_var_disabled_and_override_guards.js');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
