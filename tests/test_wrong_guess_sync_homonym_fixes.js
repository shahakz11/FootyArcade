/**
 * tests/test_wrong_guess_sync_homonym_fixes.js
 *
 * Unit tests covering:
 *  1. Wrong-guess resets via .clear() in FootyTop10, this_and_that, and anyone_but
 *  2. syncPuzzleOverrides puzzleId, Pass & Play, and gameOver guards across engines
 *  3. Homonym player_id preservation in upsertOverridePlayer, registerWrongGuessVarAppeal,
 *     this_and_that, top_scorers, footy-top10-engine, and anyone_but
 *  4. Daily VAR rate-limit modal heading (EN & ES) without token-restored claim
 *  5. top_transfers.js parseCloudOverride fee cutoff, club-mode, and nationality-mode validation
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const i18nCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const uiCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const top10Code = fs.readFileSync(path.join(ROOT, 'games', 'footy-top10-engine.js'), 'utf8');
const topScorersCode = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'top_scorers.js'), 'utf8');
const topTransfersCode = fs.readFileSync(
  path.join(ROOT, 'src', 'engines', 'top_transfers.js'),
  'utf8'
);
const thisAndThatCode = fs.readFileSync(
  path.join(ROOT, 'src', 'engines', 'this_and_that.js'),
  'utf8'
);
const anyoneButCode = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'anyone_but.js'), 'utf8');
const passportFcCode = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'passport_fc.js'), 'utf8');

function createMockElement(tagName = 'div', id = '') {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  const el = {
    tagName: String(tagName).toUpperCase(),
    id,
    type: '',
    value: '',
    disabled: false,
    dataset: {},
    style: {
      display: '',
      setProperty(k, v) {
        this[k] = v;
      },
    },
    children: [],
    parentNode: null,
    _text: '',
    _html: '',
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(val) {
      classes.clear();
      String(val || '')
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    classList: {
      add(...cs) {
        cs.forEach((c) => c && classes.add(c));
      },
      remove(...cs) {
        cs.forEach((c) => c && classes.delete(c));
      },
      contains(c) {
        return classes.has(c);
      },
      toggle(c, force) {
        if (force === undefined) classes.has(c) ? classes.delete(c) : classes.add(c);
        else if (force) classes.add(c);
        else classes.delete(c);
      },
    },
    get textContent() {
      if (this.children.length > 0 && !this._text) {
        return this.children.map((c) => c.textContent).join(' ');
      }
      return this._text;
    },
    set textContent(v) {
      this._text = String(v === undefined || v === null ? '' : v);
      this.children = [];
    },
    get innerHTML() {
      return this._html;
    },
    set innerHTML(html) {
      this._html = String(html || '');
      this.children = [];
      const tagRe = /<(h3|p|div|span|button|img|form)\b([^>]*)>([^<]*)/gi;
      let m;
      while ((m = tagRe.exec(this._html)) !== null) {
        const child = createMockElement(m[1]);
        const attrStr = m[2] || '';
        const idMatch = attrStr.match(/\bid="([^"]+)"/i);
        if (idMatch) child.id = idMatch[1];
        const clsMatch = attrStr.match(/\bclass="([^"]+)"/i);
        if (clsMatch) child.className = clsMatch[1];
        if (m[3]) child._text = m[3];
        child.parentNode = this;
        this.children.push(child);
      }
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
      if (k === 'id') this.id = String(v);
      if (k === 'class') this.className = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
    },
    removeAttribute(k) {
      delete attrs[k];
    },
    appendChild(child) {
      if (child) {
        child.parentNode = this;
        this.children.push(child);
      }
      return child;
    },
    remove() {
      if (this.parentNode && Array.isArray(this.parentNode.children)) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
      }
      this.parentNode = null;
    },
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter((f) => f !== fn);
    },
    focus() {},
    scrollIntoView() {},
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      const results = [];
      const match = (node) => {
        if (selector.startsWith('#')) return node.id === selector.slice(1);
        if (selector.startsWith('.')) return node.classList.contains(selector.slice(1));
        return node.tagName.toLowerCase() === selector.toLowerCase();
      };
      const walk = (node) => {
        for (const ch of node.children || []) {
          if (match(ch)) results.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return results;
    },
  };
  return el;
}

function createFootyUISandbox({ lang = 'en', fetchResponse = null } = {}) {
  const storageMap = {};
  const storageApi = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(storageMap, k) ? storageMap[k] : null),
    setItem: (k, v) => {
      storageMap[k] = String(v);
    },
    removeItem: (k) => {
      delete storageMap[k];
    },
  };
  const body = createMockElement('body');
  const head = createMockElement('head');
  const doc = {
    readyState: 'complete',
    documentElement: { lang, style: { setProperty() {} } },
    head,
    body,
    cookie: '',
    activeElement: null,
    createElement: (tag) => createMockElement(tag),
    getElementById: (id) => body.querySelector('#' + id),
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Promise,
    Uint8Array,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    crypto: { randomUUID: () => '11111111-2222-4333-8444-555555555555' },
    location: {
      hostname: 'playmaker.best',
      origin: 'https://playmaker.best',
      pathname: lang === 'es' ? '/es/games/top_scorers.html' : '/games/top_scorers.html',
      href:
        lang === 'es'
          ? 'https://playmaker.best/es/games/top_scorers.html'
          : 'https://playmaker.best/games/top_scorers.html',
      search: '',
      hash: '',
    },
    navigator: { userAgent: 'NodeTest', language: lang === 'es' ? 'es-ES' : 'en-US' },
    document: doc,
    localStorage: storageApi,
    sessionStorage: storageApi,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    fetch: (_url, opts) => {
      if (opts && opts.method === 'POST' && fetchResponse) {
        return Promise.resolve({
          text: () => Promise.resolve(JSON.stringify(fetchResponse)),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ status: 'success', overrides: [] }),
        text: () => Promise.resolve('{}'),
      });
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.addEventListener = () => {};
  sandbox.removeEventListener = () => {};

  vm.createContext(sandbox);
  vm.runInContext(i18nCode, sandbox);
  vm.runInContext(uiCode, sandbox);
  return { sandbox, doc };
}

function extractTop10Config(engineCode) {
  let captured = null;
  const ctx = {
    console,
    window: {},
    document: { addEventListener() {}, readyState: 'complete' },
    FootyTop10: {
      init: (cfg) => {
        captured = cfg;
      },
    },
    FootyUI: {
      bootGamePermalink: (...args) => {
        const cb = args.find((a) => typeof a === 'function');
        if (cb) cb({});
      },
    },
    FootyI18n: { t: (_k, _p, fb) => fb || '', tr: (_k, fb) => fb || '' },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(engineCode, ctx);
  assert.ok(captured, 'Expected engine to call FootyTop10.init(config)');
  return { config: captured, ctx };
}

async function flushMicrotasks() {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}

async function runTests() {
  console.log('Running Wrong-Guess Reset, Sync Guard, Homonym & Override Validation Tests...');

  // 1. upsertOverridePlayer keeps distinct player_id homonyms and deduplicates same ID or ID-less names
  {
    const { sandbox } = createFootyUISandbox();
    const pool = [
      { player_id: '101', Name: 'Marcelo', Nationality: 'Brazil', Position: 'DF' },
      { player_id: null, Name: 'Legacy Player', Nationality: 'Spain', Position: 'MF' },
    ];
    assert.strictEqual(
      sandbox.FootyUI.upsertOverridePlayer(pool, {
        player_id: '101',
        player_name: 'Marcelo',
        nationality: 'Brazil',
      }),
      false,
      'Same player_id must be deduplicated'
    );
    assert.strictEqual(
      sandbox.FootyUI.upsertOverridePlayer(pool, {
        player_id: '202',
        player_name: 'Marcelo',
        nationality: 'Brazil',
      }),
      true,
      'Distinct player_id homonym must be added to pool'
    );
    assert.strictEqual(
      pool.filter((p) => p.Name === 'Marcelo').length,
      2,
      'Both Marcelo homonyms must coexist in pool'
    );
    assert.strictEqual(
      sandbox.FootyUI.upsertOverridePlayer(pool, {
        player_id: null,
        player_name: 'Legacy Player',
      }),
      false,
      'ID-less duplicate name must still be deduplicated'
    );
    assert.strictEqual(
      sandbox.FootyUI.upsertOverridePlayer(pool, {
        player_id: null,
        player_name: 'Marcelo',
      }),
      false,
      'ID-less override matching existing name must still be deduplicated'
    );
    console.log('  ✓ upsertOverridePlayer preserves distinct player_id homonyms');
  }

  // 2. registerWrongGuessVarAppeal attaches VAR button only to matching player_id badge
  {
    const { sandbox, doc } = createFootyUISandbox();
    const sec = doc.createElement('div');
    sec.id = 'wrong-guesses-section';
    const cont = doc.createElement('div');
    cont.id = 'wrong-guesses-container';
    sec.appendChild(cont);
    doc.body.appendChild(sec);

    const wg = new sandbox.FootyUI.FootyWrongGuesses(
      'wrong-guesses-section',
      'wrong-guesses-container'
    );
    wg.add({ Name: 'Marcelo', player_id: '101' });
    wg.add({ Name: 'Marcelo', player_id: '202' });

    sandbox.FootyUI.showFeedback({
      isCorrect: false,
      title: 'INCORRECT',
      message: 'Not on the list',
      guess: 'Marcelo',
      player_id: '202',
      gameId: 'top_scorers',
      puzzleNum: 1,
      theme: 'La Liga',
      context: 'Top Scorers',
      canVar: true,
    });

    const badges = cont.querySelectorAll('.fa-wrong-badge');
    assert.strictEqual(badges.length, 2, 'Both homonym wrong-guess badges should render');
    const b101 = badges.find((b) => b.dataset.guessKey === 'id:101');
    const b202 = badges.find((b) => b.dataset.guessKey === 'id:202');
    assert.ok(b101 && b202, 'Each badge should have its distinct id:* key');
    assert.strictEqual(
      b101.querySelectorAll('.fa-wrong-var-btn').length,
      0,
      'Non-appealed homonym badge (id:101) must NOT receive a VAR button'
    );
    assert.strictEqual(
      b202.querySelectorAll('.fa-wrong-var-btn').length,
      1,
      'Appealed homonym badge (id:202) must receive the VAR button'
    );

    // Calling clear() empties entries, varAppeals, and DOM badges
    wg.clear();
    assert.strictEqual(wg.getAll().length, 0);
    assert.strictEqual(wg.has({ Name: 'Marcelo', player_id: '202' }), false);
    assert.strictEqual(cont.children.length, 0);
    assert.strictEqual(sec.classList.contains('hidden'), true);
    console.log('  ✓ registerWrongGuessVarAppeal targets exact player_id badge and clear() resets');
  }

  // 3. Static & behavioral checks for wrong-guess reset calls and syncPuzzleOverrides guards
  {
    assert.ok(
      top10Code.includes('wrongGuesses?.clear?.()') &&
        !top10Code.includes('wrongGuesses?.restore?.([])'),
      'footy-top10-engine.js resetBoardState must call wrongGuesses.clear() instead of restore([])'
    );
    const pnpSrc = fs.readFileSync(path.join(ROOT, 'src', 'footy-pass-and-play.js'), 'utf8');
    assert.ok(
      pnpSrc.includes('function createEngineAdapter(') && pnpSrc.includes('wg.clear()'),
      'src/footy-pass-and-play.js createEngineAdapter must call wrongGuesses.clear()'
    );
    assert.ok(
      thisAndThatCode.includes('wrongGuesses: () => wrongGuessesCtrl') &&
        !thisAndThatCode.includes('wrongGuessesCtrl.reset'),
      'this_and_that.js createEngineAdapter config must pass wrongGuessesCtrl'
    );
    assert.ok(
      anyoneButCode.includes('wrongGuesses: () => wrongGuessesCtrl') &&
        !anyoneButCode.includes('wrongGuessesCtrl.reset'),
      'anyone_but.js createEngineAdapter config must pass wrongGuessesCtrl'
    );
    for (const [name, src, requireGameOver] of [
      ['games/footy-top10-engine.js', top10Code, true],
      ['src/engines/anyone_but.js', anyoneButCode, true],
      ['src/engines/this_and_that.js', thisAndThatCode, false],
      ['src/engines/passport_fc.js', passportFcCode, false],
    ]) {
      assert.ok(
        src.includes('const bootPuzzleId = puzzleId;') && src.includes('puzzleId !== bootPuzzleId'),
        `${name} must capture bootPuzzleId and guard syncPuzzleOverrides callback`
      );
      if (requireGameOver) {
        assert.ok(
          src.includes('|| gameOver) return;'),
          `${name} must guard syncPuzzleOverrides callback when gameOver is true`
        );
      }
    }
    console.log('  ✓ Engine reset calls and syncPuzzleOverrides guards verified');
  }

  // 4. Behavioral check: FootyTop10 ignores delayed syncPuzzleOverrides when gameOver or PnP active
  {
    const { sandbox, doc } = createFootyUISandbox();
    const ids = [
      'puzzle-badge',
      'target-name',
      'total-rows-counter',
      'score-counter',
      'table-body',
      'fa-guess-panel',
      'wrong-guesses-section',
      'wrong-guesses-container',
      'guess-input',
      'autocomplete-list',
      'submit-btn',
      'give-up-btn',
      'result-modal',
      'modal-icon',
      'modal-title',
      'modal-message',
      'modal-score',
      'modal-streak',
      'back-in-time-container',
    ];
    ids.forEach((id) => {
      const el = doc.createElement('div');
      el.id = id;
      doc.body.appendChild(el);
    });

    let syncCallback = null;
    let pnpActiveFlag = false;
    sandbox.FootyPassAndPlay = { isActive: () => pnpActiveFlag };
    sandbox.FootyUI.syncPuzzleOverrides = (_gid, _pid, cb) => {
      syncCallback = cb;
    };
    sandbox.FootyUI.initAccentColor = () => {};
    sandbox.FootyUI.initGameNote = () => {};
    sandbox.FootyUI.initDayNavigation = () => {};
    sandbox.FootyUI.buildBackInTimeLinks = () => [];
    sandbox.FootyUI.FootyDropdown = class {
      setData() {}
    };
    sandbox.FootyUI.FootyModal = class {
      show() {}
      close() {}
    };
    sandbox.FootyUI.FootyLives = class {
      constructor() {
        this._v = 5;
      }
      get() {
        return this._v;
      }
      set(v) {
        this._v = v;
      }
      add(v) {
        this._v += v;
      }
      isDead() {
        return false;
      }
    };

    const gameData = {
      name: 'La Liga 2024',
      scorers: [
        { player_id: '10', player_name: 'Robert Lewandowski', goals: 20, club_name: 'Barcelona' },
        { player_id: '11', player_name: 'Marcelo', goals: 10, club_name: 'Real Madrid' },
      ],
    };

    // Seed completed puzzle result so checkAlreadyPlayed() marks gameOver = true
    const st = new sandbox.FootyUI.FootyStorage('top_scorers');
    st.recordResult(7, true, 2, 2, false);

    vm.runInContext(
      fs.readFileSync(path.join(ROOT, 'games', 'footy-engine-kit.js'), 'utf8'),
      sandbox
    );
    vm.runInContext(top10Code, sandbox);
    const { config: tsCfg, ctx: tsCtx } = extractTop10Config(topScorersCode);
    tsCtx.FootyUI = sandbox.FootyUI;
    tsCtx.FootyI18n = sandbox.FootyI18n;

    const inst = sandbox.FootyTop10.init({
      gameId: 'top_scorers',
      dataKey: 'scorers',
      varStoragePrefix: 'var_ts',
      getGameData: () => gameData,
      allPlayers: [
        { player_id: '11', Name: 'Marcelo', Nationality: 'Brazil' },
        { player_id: '22', Name: 'Marcelo', Nationality: 'Argentina' },
      ],
      puzzleNum: 7,
      puzzleId: 'ts_7',
      isBackInTime: false,
      initialLives: 5,
      getSortValue: tsCfg.getSortValue,
      parseVarApproval: tsCfg.parseVarApproval,
      parseCloudOverride: tsCfg.parseCloudOverride,
      renderRowCells: () => {},
      hintElementIds: () => [],
      getEndModalCopy: () => ({ title: '', message: '' }),
    });

    assert.strictEqual(inst.getState().gameOver, true, 'Already-played board must be gameOver');
    assert.ok(typeof syncCallback === 'function', 'syncPuzzleOverrides should register callback');

    // Trigger delayed cloud override after checkAlreadyPlayed()
    syncCallback([
      {
        player_id: '99',
        player_name: 'Late Override Player',
        goals: 15,
        club: 'Real Madrid',
        nationality: 'France',
      },
    ]);
    assert.strictEqual(
      gameData.scorers.some((s) => s.player_name === 'Late Override Player'),
      false,
      'Completed Top 10 board must ignore delayed cloud overrides and not re-redact'
    );

    // Also test top_scorers parseVarApproval prefers matchedPlayer.player_id -> res.player_id -> poolPlayer.player_id
    const parsedFromMatched = tsCfg.parseVarApproval(
      'Marcelo',
      { goals: 14, club: 'Sevilla', player_id: '999' },
      gameData,
      [
        { player_id: '11', Name: 'Marcelo', Nationality: 'Brazil' },
        { player_id: '22', Name: 'Marcelo', Nationality: 'Argentina' },
      ],
      { player_id: '22', Name: 'Marcelo', Nationality: 'Argentina' }
    );
    assert.strictEqual(parsedFromMatched.record.player_id, '22');
    const parsedFromRes = tsCfg.parseVarApproval(
      'Marcelo',
      { goals: 14, club: 'Sevilla', player_id: '333' },
      gameData,
      [{ player_id: '11', Name: 'Marcelo', Nationality: 'Brazil' }],
      null
    );
    assert.strictEqual(parsedFromRes.record.player_id, '333');
    const parsedFromPool = tsCfg.parseVarApproval(
      'Marcelo',
      { goals: 14, club: 'Sevilla' },
      gameData,
      [{ player_id: '11', Name: 'Marcelo', Nationality: 'Brazil' }],
      null
    );
    assert.strictEqual(parsedFromPool.record.player_id, '11');
    console.log(
      '  ✓ FootyTop10 completed-board sync guard & top_scorers homonym player_id verified'
    );
  }

  // 5. Daily VAR rate-limit modal heading in EN and ES (no token-restored claim)
  {
    for (const { lang, expectedHeading, forbidden, expectedBadge } of [
      {
        lang: 'en',
        expectedHeading: 'DAILY LIMIT REACHED',
        forbidden: 'TOKEN RESTORED',
        expectedBadge: '0 left',
      },
      {
        lang: 'es',
        expectedHeading: 'LÍMITE DIARIO ALCANZADO',
        forbidden: 'FICHA RESTAURADA',
        expectedBadge: '0 disp.',
      },
    ]) {
      const { sandbox, doc } = createFootyUISandbox({
        lang,
        fetchResponse: {
          status: 'error',
          accepted: false,
          isError: true,
          rateLimited: true,
          rateLimitScope: 'daily',
          retryAfterSec: 0,
          reason: 'Daily VAR review limit reached.',
        },
      });
      sandbox.FootyUI.startVarReview({
        gameId: 'top_scorers',
        puzzleNum: 1,
        guess: 'Pedri',
        theme: 'La Liga',
        context: 'Top Scorers',
      });
      await flushMicrotasks();

      const modal = doc.querySelector('.fa-var-modal-card');
      assert.ok(modal, `VAR modal must render for ${lang}`);
      const statusText = modal.querySelector('#var-status-text').textContent;
      const badgeText = modal.querySelector('#var-modal-badge').textContent;
      assert.strictEqual(badgeText, expectedBadge);
      assert.ok(
        statusText.includes(expectedHeading),
        `Expected ${lang} daily heading "${expectedHeading}", got: ${statusText}`
      );
      assert.strictEqual(
        statusText.includes(forbidden),
        false,
        `Daily limit modal (${lang}) must NOT contain "${forbidden}", got: ${statusText}`
      );
    }
    console.log(
      '  ✓ Daily VAR rate-limit modal shows localized daily heading without token-restored claim (EN & ES)'
    );
  }

  // 6. top_transfers.js parseCloudOverride validation (cutoff, club mode, nationality mode)
  {
    const { sandbox } = createFootyUISandbox();
    const { config: ttCfg, ctx: ttCtx } = extractTop10Config(topTransfersCode);
    ttCtx.FootyUI = sandbox.FootyUI;
    ttCtx.FootyI18n = sandbox.FootyI18n;

    const clubGame = {
      mode: 'club',
      name: 'Arsenal',
      transfers: [
        { player_name: 'Declan Rice', transfer_fee: 116600000 },
        { player_name: 'Cutoff Signing', transfer_fee: 45000000 },
      ],
    };

    // Below cutoff -> rejected
    assert.strictEqual(
      ttCfg.parseCloudOverride(
        {
          player_name: 'Cheap Signing',
          fee_amount: 30000000,
          from_club: 'Ajax',
          to_club: 'Arsenal',
        },
        clubGame,
        []
      ),
      null,
      'Club override below 10th-place fee cutoff must be rejected'
    );

    // Outgoing sale from Arsenal -> rejected
    assert.strictEqual(
      ttCfg.parseCloudOverride(
        {
          player_name: 'Outgoing Star',
          fee_amount: 60000000,
          from_club: 'Arsenal',
          to_club: 'Chelsea',
        },
        clubGame,
        []
      ),
      null,
      'Outgoing transfer from anchor club must be rejected in club mode'
    );

    // Missing to_club -> rejected
    assert.strictEqual(
      ttCfg.parseCloudOverride(
        { player_name: 'Missing Club', fee_amount: 60000000, from_club: 'Ajax', to_club: '' },
        clubGame,
        []
      ),
      null,
      'Club override without matching to_club must be rejected'
    );

    // Valid incoming club transfer -> accepted
    const validClub = ttCfg.parseCloudOverride(
      {
        player_id: '555',
        player_name: 'Valid Signing',
        fee_amount: 65000000,
        from_club: 'Real Sociedad',
        to_club: 'Arsenal FC',
        year: '2024',
      },
      clubGame,
      []
    );
    assert.ok(validClub && validClub.record, 'Valid incoming club override must be accepted');
    assert.strictEqual(validClub.record.to_club_name, 'Arsenal');
    assert.strictEqual(validClub.record.player_id, '555');

    const natGame = {
      mode: 'nationality',
      name: 'Brazil',
      transfers: [
        { player_name: 'Neymar', transfer_fee: 222000000 },
        { player_name: 'Cutoff Brazilian', transfer_fee: 50000000 },
      ],
    };

    // Mismatched nationality -> rejected
    assert.strictEqual(
      ttCfg.parseCloudOverride(
        {
          player_name: 'Wrong Nat',
          fee_amount: 80000000,
          nationality: 'Argentina',
          from_club: 'Benfica',
          to_club: 'Chelsea',
        },
        natGame,
        []
      ),
      null,
      'Nationality override with mismatched nationality must be rejected'
    );

    // Matching demonym -> accepted
    const validNat = ttCfg.parseCloudOverride(
      {
        player_id: '777',
        player_name: 'Antony',
        fee_amount: 95000000,
        nationality: 'Brazilian',
        from_club: 'Ajax',
        to_club: 'Manchester United',
        year: '2022',
      },
      natGame,
      []
    );
    assert.ok(
      validNat && validNat.record,
      'Valid nationality override with demonym must be accepted'
    );
    assert.strictEqual(validNat.record.player_id, '777');
    console.log(
      '  ✓ top_transfers parseCloudOverride validates cutoff, club-mode, and nationality-mode'
    );
  }

  // 7. this_and_that handleVarApproved: homonym creates new slot and does not double-count score
  {
    const { sandbox } = createFootyUISandbox();
    const handleMatch = thisAndThatCode.match(/function handleVarApproved\([\s\S]*?\n {4}\}/);
    assert.ok(handleMatch, 'Could not locate handleVarApproved in this_and_that.js');

    let addedCards = 0;
    const foundEl = { textContent: '0' };
    const totalEl = { textContent: '1' };
    const gridEl = {
      appendChild() {
        addedCards++;
      },
    };
    const ctx = {
      console,
      FootyUI: sandbox.FootyUI,
      norm: (s) => sandbox.FootyUI.normalizeStr(s || ''),
      normalizePid: (pid) => (pid != null && String(pid).trim() !== '' ? String(pid).trim() : null),
      validAnswerNames: ['Marcelo'],
      validPlayerIds: ['101'],
      validNormMap: { marcelo: { name: 'Marcelo', index: 0, player_id: '101' } },
      validIdMap: { 101: { name: 'Marcelo', index: 0, player_id: '101' } },
      guessedPlayers: new Set(['101']),
      totalAnswers: 1,
      score: 1,
      getAnswerSlotKey: (idx) => ctx.validPlayerIds[idx] || ctx.norm(ctx.validAnswerNames[idx]),
      livesCtrl: { add() {} },
      wrongGuessesCtrl: { delete() {} },
      createAnswerCard: (idx) => ({ idx }),
      revealPlayerCard: () => {},
      persistence: { save: () => {} },
      endGame: () => {},
      document: {
        getElementById: (id) =>
          id === 'total-count' ? totalEl : id === 'found-count' ? foundEl : gridEl,
      },
    };
    vm.createContext(ctx);
    vm.runInContext(handleMatch[0], ctx);

    const validVarRes = {
      accepted: true,
      reason: 'Confirmed by official competition archives for both statements.',
      statement_a_evidence: 'Played for Real Madrid from 2007 to 2022',
      statement_b_evidence: 'Won UEFA Champions League title in 2014',
    };

    // Re-approving existing player_id 101 must NOT double-count score
    assert.strictEqual(
      ctx.handleVarApproved({ Name: 'Marcelo', player_id: '101' }, validVarRes),
      true
    );
    assert.strictEqual(
      ctx.score,
      1,
      'Re-approving already-guessed player_id must not double-count score'
    );
    assert.strictEqual(ctx.validAnswerNames.length, 1);

    // Approving distinct homonym player_id 202 must create a NEW slot and increment score to 2
    assert.strictEqual(
      ctx.handleVarApproved({ Name: 'Marcelo', player_id: '202' }, validVarRes),
      true
    );
    assert.strictEqual(ctx.validAnswerNames.length, 2, 'Distinct homonym must create a new slot');
    assert.strictEqual(ctx.validPlayerIds[0], '101');
    assert.strictEqual(ctx.validPlayerIds[1], '202');
    assert.strictEqual(
      ctx.validNormMap.marcelo.player_id,
      '101',
      'Original validNormMap entry preserved'
    );
    assert.strictEqual(ctx.validIdMap['202'].index, 1);
    assert.strictEqual(addedCards, 1);
    assert.strictEqual(ctx.score, 2);
    console.log(
      '  ✓ this_and_that handleVarApproved preserves homonyms and prevents score double-counting'
    );
  }

  // 8. anyone_but handleVarApproved: homonym object preserves answer_player_ids and guessedPlayers key
  {
    const { sandbox } = createFootyUISandbox();
    const handleMatch = anyoneButCode.match(/function handleVarApproved\([\s\S]*?\n {4}\}/);
    assert.ok(handleMatch, 'Could not locate handleVarApproved in anyone_but.js');

    const toasts = [];
    const ctx = {
      console,
      FootyUI: {
        ...sandbox.FootyUI,
        isSpanishLocale: () => false,
        toast: (msg) => toasts.push(msg),
      },
      activeGameData: {
        excluded_player: 'Lionel Messi',
        tables: [
          {
            label: 'Played for Real Madrid',
            answers: ['Marcelo'],
            answer_player_ids: ['101'],
            answer_count: 1,
          },
        ],
      },
      solvedAnswers: {},
      guessedPlayers: new Set(['101']),
      livesCtrl: { add() {} },
      wrongGuessesCtrl: { delete() {} },
      getMatchingTableIndices: () => [0],
      stripAllSuffix: (s) => String(s || '').trim(),
      normalizePlayerName: (s) => sandbox.FootyUI.normalizeStr(s || ''),
      normalizePlayerId: (v) =>
        v != null && String(v).trim() && String(v).trim() !== '0' ? String(v).trim() : null,
      getPlayerKey: (cand, explicitId) =>
        ctx.normalizePlayerId(explicitId) ||
        (cand && typeof cand === 'object' ? ctx.normalizePlayerId(cand.player_id) : null) ||
        ctx.normalizePlayerName(typeof cand === 'object' ? cand.Name : cand),
      isSamePlayer: (cand, targetName, targetId) =>
        sandbox.FootyUI.isPlayerMatch(cand, { Name: targetName, player_id: targetId }),
      renderTables: () => {},
      updateScoreBar: () => {},
      persistence: { save: () => {} },
      checkWinCondition: () => {},
    };
    vm.createContext(ctx);
    vm.runInContext(handleMatch[0], ctx);

    const ok = ctx.handleVarApproved(
      { Name: 'Marcelo', player_id: '202' },
      { accepted: true, table_numbers: [1], reason: 'Valid homonym' }
    );
    assert.strictEqual(ok, true);
    assert.deepStrictEqual(ctx.activeGameData.tables[0].answers, ['Marcelo', 'Marcelo']);
    assert.deepStrictEqual(ctx.activeGameData.tables[0].answer_player_ids, ['101', '202']);
    assert.strictEqual(ctx.guessedPlayers.has('202'), true);
    assert.strictEqual(
      toasts.some((m) => m.includes('Marcelo') && !m.includes('[object Object]')),
      true,
      `Toast must interpolate player name cleanly, got: ${JSON.stringify(toasts)}`
    );
    console.log(
      '  ✓ anyone_but handleVarApproved preserves homonym player_id and answer_player_ids'
    );
  }

  // 9. Homonym VAR appeal on player_id 101 (upheld + token refunded) keeps player_id 202 appealable in banner & badge
  {
    const { sandbox, doc } = createFootyUISandbox({
      fetchResponse: {
        accepted: true,
        reason: 'Verified Marcelo (101) career stats.',
      },
    });
    const sec = doc.createElement('div');
    sec.id = 'wrong-guesses-section';
    const cont = doc.createElement('div');
    cont.id = 'wrong-guesses-container';
    sec.appendChild(cont);
    doc.body.appendChild(sec);

    const wg = new sandbox.FootyUI.FootyWrongGuesses(
      'wrong-guesses-section',
      'wrong-guesses-container'
    );
    wg.add({ Name: 'Marcelo', player_id: '101' });
    wg.add({ Name: 'Marcelo', player_id: '202' });

    sandbox.FootyUI.startVarReview({
      gameId: 'top_scorers',
      puzzleNum: 1,
      guess: 'Marcelo',
      player_id: '101',
      theme: 'La Liga',
      context: 'Top Scorers',
      onVarAccepted: () => true,
    });
    await flushMicrotasks();

    const vs = sandbox.FootyUI.getVarState();
    assert.strictEqual(vs.tokens, 1, 'Upheld appeal must refund VAR token');
    assert.strictEqual(vs.checkedPlayers.has('id:101'), true, 'checkedPlayers must store id:101');
    assert.strictEqual(
      vs.checkedPlayers.has('marcelo'),
      false,
      'checkedPlayers must NOT store bare name when player_id is present'
    );

    // Distinct homonym Marcelo (202) must still get #fa-feedback-var-btn and badge .fa-wrong-var-btn
    sandbox.FootyUI.showFeedback({
      isCorrect: false,
      title: 'INCORRECT',
      message: 'Not on the list',
      guess: 'Marcelo',
      player_id: '202',
      gameId: 'top_scorers',
      puzzleNum: 1,
      theme: 'La Liga',
      context: 'Top Scorers',
      canVar: true,
    });
    assert.ok(
      doc.querySelector('#fa-feedback-var-btn'),
      'Feedback banner must show #fa-feedback-var-btn for distinct homonym (id:202)'
    );
    const badges = cont.querySelectorAll('.fa-wrong-badge');
    const b101 = badges.find((b) => b.dataset.guessKey === 'id:101');
    const b202 = badges.find((b) => b.dataset.guessKey === 'id:202');
    assert.strictEqual(
      b202.querySelectorAll('.fa-wrong-var-btn').length,
      1,
      'Distinct homonym badge (id:202) must render .fa-wrong-var-btn'
    );
    assert.strictEqual(
      b101.querySelectorAll('.fa-wrong-var-btn').length,
      0,
      'Already-appealed homonym badge (id:101) must NOT render .fa-wrong-var-btn'
    );

    // Re-checking already appealed id:101 hides #fa-feedback-var-btn
    sandbox.FootyUI.showFeedback({
      isCorrect: false,
      title: 'INCORRECT',
      message: 'Not on the list',
      guess: 'Marcelo',
      player_id: '101',
      gameId: 'top_scorers',
      puzzleNum: 1,
      theme: 'La Liga',
      context: 'Top Scorers',
      canVar: true,
    });
    assert.strictEqual(
      doc.querySelector('#fa-feedback-var-btn'),
      null,
      'Already-appealed homonym (id:101) must NOT show #fa-feedback-var-btn'
    );
    console.log(
      '  ✓ Homonym VAR appeal scopes checkedPlayers by player_id across showFeedback & badges'
    );
  }

  // 10. Multi-step repeated guess (step 1 upheld -> step 2 still appealable in banner & badge)
  {
    const { sandbox, doc } = createFootyUISandbox({
      fetchResponse: {
        accepted: true,
        reason: 'Verified Step 1 club.',
      },
    });
    const sec = doc.createElement('div');
    sec.id = 'wrong-guesses-section';
    const cont = doc.createElement('div');
    cont.id = 'wrong-guesses-container';
    sec.appendChild(cont);
    doc.body.appendChild(sec);

    const wg = new sandbox.FootyUI.FootyWrongGuesses(
      'wrong-guesses-section',
      'wrong-guesses-container'
    );

    sandbox.FootyUI.startVarReview({
      gameId: 'transfer_destination',
      puzzleNum: 1,
      guess: 'Arsenal',
      step_number: 1,
      theme: 'Transfer Destination',
      context: 'Step 1',
      onVarAccepted: () => true,
    });
    await flushMicrotasks();

    const vs = sandbox.FootyUI.getVarState();
    assert.strictEqual(vs.tokens, 1);
    assert.strictEqual(
      vs.checkedPlayers.has('arsenal|step:1'),
      true,
      'checkedPlayers must store arsenal|step:1'
    );

    // Repeating Arsenal on step 1 is blocked
    sandbox.FootyUI.showFeedback({
      isCorrect: false,
      title: 'INCORRECT',
      message: 'Wrong club',
      guess: 'Arsenal',
      step_number: 1,
      gameId: 'transfer_destination',
      puzzleNum: 1,
      theme: 'Transfer Destination',
      context: 'Step 1',
      canVar: true,
    });
    assert.strictEqual(
      doc.querySelector('#fa-feedback-var-btn'),
      null,
      'Same guess on same step (step 1) must NOT show #fa-feedback-var-btn'
    );

    // Repeating Arsenal on step 2 shows both banner button and badge button
    wg.add('Arsenal');
    sandbox.FootyUI.showFeedback({
      isCorrect: false,
      title: 'INCORRECT',
      message: 'Wrong club',
      guess: 'Arsenal',
      step_number: 2,
      gameId: 'transfer_destination',
      puzzleNum: 1,
      theme: 'Transfer Destination',
      context: 'Step 2',
      canVar: true,
    });
    assert.ok(
      doc.querySelector('#fa-feedback-var-btn'),
      'Same guess on later step (step 2) must show #fa-feedback-var-btn'
    );
    assert.strictEqual(
      cont.querySelectorAll('.fa-wrong-var-btn').length,
      1,
      'Badge for repeated guess on step 2 must render .fa-wrong-var-btn'
    );
    console.log(
      '  ✓ Multi-step VAR appeal scopes checkedPlayers by step_number across showFeedback & badges'
    );
  }

  // 11. Recoverable technical error rollback deletes exact composite checkKey without disturbing other keys
  {
    const { sandbox, doc } = createFootyUISandbox({
      fetchResponse: {
        accepted: false,
        isError: true,
        reason: 'Temporary upstream timeout',
      },
    });
    const vs = sandbox.FootyUI.getVarState();
    vs.checkedPlayers.add('id:101|step:1');

    sandbox.FootyUI.startVarReview({
      gameId: 'passport_fc',
      puzzleNum: 1,
      guess: 'Marcelo',
      player_id: '202',
      step_number: 2,
      theme: 'Passport FC',
      context: 'Step 2',
    });
    assert.strictEqual(
      vs.checkedPlayers.has('id:202|step:2'),
      true,
      'In-flight VAR review must record composite checkKey'
    );
    await flushMicrotasks();

    assert.strictEqual(vs.tokens, 1, 'Recoverable technical error must restore VAR token');
    assert.strictEqual(
      vs.checkedPlayers.has('id:202|step:2'),
      false,
      'Recoverable technical error must roll back exact composite checkKey'
    );
    assert.strictEqual(
      vs.checkedPlayers.has('id:101|step:1'),
      true,
      'Rollback must preserve unrelated composite keys'
    );

    sandbox.FootyUI.showFeedback({
      isCorrect: false,
      title: 'INCORRECT',
      message: 'Retry eligible',
      guess: 'Marcelo',
      player_id: '202',
      step_number: 2,
      gameId: 'passport_fc',
      puzzleNum: 1,
      theme: 'Passport FC',
      context: 'Step 2',
      canVar: true,
    });
    assert.ok(
      doc.querySelector('#fa-feedback-var-btn'),
      'After technical-error rollback, entity/step must remain appealable'
    );
    console.log(
      '  ✓ Technical-error rollback deletes exact composite checkKey and preserves other keys'
    );
  }

  console.log('\n🎉 ALL WRONG-GUESS RESET, SYNC GUARD & HOMONYM FIX TESTS PASSED!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
