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
    saveCurrentProgress: () => {},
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
    saveCurrentProgress: () => {},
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

  // ── 6. club_connect.js syncPuzzleOverrides guards and Pass & Play mystery club reveal banner ──
  const CLUB_CONNECT_SRC = fs.readFileSync(
    path.join(ROOT, 'src', 'engines', 'club_connect.js'),
    'utf8'
  );
  const ccSyncMatch = CLUB_CONNECT_SRC.match(
    /const syncBootPuzzleId = puzzleId;[\s\S]*?FootyUI\.syncPuzzleOverrides\(GAME_ID, syncBootPuzzleId, \(overrides\) => \{([\s\S]*?)\n {8}\}\);/
  );
  assert.ok(
    ccSyncMatch,
    'club_connect.js must capture syncBootPuzzleId and pass it to FootyUI.syncPuzzleOverrides'
  );
  assert.ok(
    ccSyncMatch[1].includes('puzzleId !== syncBootPuzzleId') &&
      ccSyncMatch[1].includes('FootyEngineKit.isPassAndPlayActive()') &&
      ccSyncMatch[1].includes('gameOver'),
    'club_connect.js syncPuzzleOverrides callback must guard puzzleId, isPassAndPlayActive(), and gameOver'
  );

  // Behavioral check of club_connect.js syncPuzzleOverrides guard
  const ccSyncFn = new Function(
    'getPuzzleId',
    'getPnp',
    'getGameOver',
    'syncBootPuzzleId',
    'acceptedClubOverrides',
    'activeClubs',
    'FootyUI',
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
  const ccFootyUi = {
    normalizeStr: (s) =>
      String(s || '')
        .trim()
        .toLowerCase(),
  };
  // Stale puzzleId rejected
  ccSyncFn(
    () => 99,
    () => false,
    () => false,
    42,
    ccAccepted,
    ccClubs,
    ccFootyUi,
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
    [{ club: 'Arsenal' }]
  );
  assert.strictEqual(ccAccepted.length, 0, 'club_connect override must reject active Pass & Play');
  // gameOver rejected
  ccSyncFn(
    () => 42,
    () => false,
    () => true,
    42,
    ccAccepted,
    ccClubs,
    ccFootyUi,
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
    [{ club: 'Arsenal' }]
  );
  assert.deepStrictEqual(
    ccAccepted,
    ['Arsenal'],
    'club_connect override must accept valid solo puzzle'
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
    '  ✓ club_connect.js syncPuzzleOverrides guards and PnP mystery club banner verified'
  );

  console.log('PASS: test_pnp_var_disabled_and_override_guards.js');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
