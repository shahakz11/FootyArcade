'use strict';

/**
 * Zero-dependency unit tests for:
 * 1. League Mode ?replay=1 `is_replay` telemetry on page_view, game_start, game_end, and share
 * 2. H2H challenge_link_opened & challenge_completed rarity and tie_breaker fields (webhook + gtag)
 * 3. game_end `outcome_reason` forwarding (give_up / out_of_lives) to webhook + gtag
 * 4. Pre-consent queue retention of `var_error` under overflow
 * 5. This and That final-life manual reveal executing endGame(false) exactly once
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const FOOTY_I18N_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const FOOTY_UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const FOOTY_PERMALINK_CODE = fs.readFileSync(
  path.join(ROOT, 'games', 'footy-permalink.js'),
  'utf8'
);
const FOOTY_LEAGUE_MODE_CODE = fs.readFileSync(
  path.join(ROOT, 'games', 'footy-league-mode.js'),
  'utf8'
);
const ENGINE_KIT_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-engine-kit.js'), 'utf8');
const THIS_AND_THAT_CODE = fs.readFileSync(
  path.join(ROOT, 'src', 'engines', 'this_and_that.js'),
  'utf8'
);

function createMockElement(id = '', tagName = 'div') {
  const classes = new Set();
  const attrs = new Map();
  const children = [];
  const listeners = {};
  let text = '';
  let html = '';

  const el = {
    id,
    tagName: tagName.toUpperCase(),
    nodeType: 1,
    style: { setProperty: () => {} },
    dataset: {},
    value: '',
    disabled: false,
    onclick: null,
    oninput: null,
    onchange: null,
    parentNode: null,
    get parentElement() {
      return el.parentNode;
    },
    children,
    get firstChild() {
      return children[0] || null;
    },
    get firstElementChild() {
      return children[0] || null;
    },
    get nextSibling() {
      if (!el.parentNode) return null;
      const idx = el.parentNode.children.indexOf(el);
      return idx >= 0 && idx + 1 < el.parentNode.children.length
        ? el.parentNode.children[idx + 1]
        : null;
    },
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
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(str) {
      classes.clear();
      String(str || '')
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    get textContent() {
      return text;
    },
    set textContent(v) {
      text = String(v);
    },
    get innerHTML() {
      return html;
    },
    set innerHTML(v) {
      html = String(v);
      children.length = 0;
      const tagRe = /<(form|select|textarea|h[1-6]|p|button|input|label|span|div|a)\b([^>]*)>/gi;
      let m;
      while ((m = tagRe.exec(html)) !== null) {
        const child = createMockElement('', m[1]);
        const attrRe = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
        let am;
        while ((am = attrRe.exec(m[2])) !== null) {
          if (am[1] === 'id') child.id = am[2];
          else if (am[1] === 'class') child.className = am[2];
          else child.setAttribute(am[1], am[2]);
        }
        child.parentNode = el;
        children.push(child);
      }
    },
    appendChild(child) {
      child.parentNode = el;
      children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      child.parentNode = el;
      const idx = ref ? children.indexOf(ref) : -1;
      if (idx >= 0) children.splice(idx, 0, child);
      else children.push(child);
      return child;
    },
    remove() {
      if (el.parentNode) {
        const idx = el.parentNode.children.indexOf(el);
        if (idx >= 0) el.parentNode.children.splice(idx, 1);
        el.parentNode = null;
      }
    },
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    setAttribute: (k, v) => {
      attrs.set(k, String(v));
      if (k === 'id') el.id = String(v);
    },
    hasAttribute: (k) => attrs.has(k),
    removeAttribute: (k) => attrs.delete(k),
    addEventListener(ev, fn) {
      if (!listeners[ev]) listeners[ev] = [];
      listeners[ev].push(fn);
    },
    removeEventListener() {},
    querySelector(sel) {
      if (!sel) return null;
      const walk = (node) => {
        for (const c of node.children) {
          if (
            (sel.startsWith('#') && c.id === sel.slice(1)) ||
            (sel.startsWith('.') && c.classList.contains(sel.slice(1))) ||
            c.tagName.toLowerCase() === sel.toLowerCase()
          ) {
            return c;
          }
          const nested = walk(c);
          if (nested) return nested;
        }
        return null;
      };
      return walk(el);
    },
    querySelectorAll: () => [],
    focus() {},
    select() {},
  };
  return el;
}

function createTelemetryEnv({
  url = 'https://playmaker.best/games/this_and_that.html',
  consent = 'granted',
  puzzleNum = 12,
  puzzleId = 1200,
  loadLeagueMode = false,
  packManifest = null,
  packChunk = null,
} = {}) {
  const parsed = new URL(url);
  const localStore = { footy_lang: 'en' };
  if (consent !== null) localStore.playmaker_cookie_consent = consent;
  const sessionStore = {};
  const webhookEvents = [];
  const gtagEvents = [];

  const body = createMockElement('body', 'body');
  const main = createMockElement('main-root', 'main');
  const livesBar = createMockElement('fa-lives-bar', 'div');
  main.appendChild(livesBar);
  body.appendChild(main);

  const modal = createMockElement('result-modal', 'div');
  modal.classList.add('hidden');
  const modalCard = createMockElement('modal-card', 'div');
  modalCard.classList.add('fa-modal-card');
  for (const [id, tag] of [
    ['modal-icon', 'span'],
    ['modal-title', 'h3'],
    ['modal-message', 'p'],
    ['modal-score', 'span'],
    ['modal-streak', 'span'],
  ]) {
    modalCard.appendChild(createMockElement(id, tag));
  }
  const shareRow = createMockElement('share-row', 'div');
  shareRow.appendChild(createMockElement('modal-share-btn', 'button'));
  modalCard.appendChild(shareRow);
  modal.appendChild(modalCard);
  body.appendChild(modal);

  const findById = (root, targetId) => {
    if (root.id === targetId) return root;
    for (const c of root.children) {
      const hit = findById(c, targetId);
      if (hit) return hit;
    }
    return null;
  };

  const doc = {
    nodeType: 9,
    readyState: 'complete',
    referrer: '',
    documentElement: { lang: 'en', style: { setProperty: () => {} } },
    head: createMockElement('head', 'head'),
    body,
    createElement: (tag) => createMockElement('', tag),
    getElementById: (id) => findById(body, id),
    querySelector: (sel) => {
      if (sel === 'main') return main;
      if (sel && sel.startsWith('#')) return findById(body, sel.slice(1));
      return body.querySelector(sel);
    },
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
    execCommand: () => true,
  };

  const fetchMock = (reqUrl, init) => {
    const u = String(reqUrl || '');
    if (u.includes('index.json') && packManifest) {
      return Promise.resolve({ ok: true, json: () => Promise.resolve(packManifest) });
    }
    if (u.includes('chunk_') && packChunk) {
      return Promise.resolve({ ok: true, json: () => Promise.resolve(packChunk) });
    }
    if (init && init.body) {
      try {
        const parsed = JSON.parse(init.body);
        if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
          webhookEvents.push(...parsed.events);
        } else {
          webhookEvents.push(parsed);
        }
      } catch (_) {}
    }
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'success' }) });
  };

  const sandbox = {
    console,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    Date,
    Math,
    JSON,
    Promise,
    Set,
    Map,
    WeakMap,
    Array,
    Object,
    Number,
    String,
    Boolean,
    RegExp,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    document: doc,
    location: {
      href: url,
      origin: parsed.origin,
      hostname: parsed.hostname,
      pathname: parsed.pathname,
      search: parsed.search,
      hash: parsed.hash,
    },
    PUZZLE_NUMBER: puzzleNum,
    PUZZLE_ID: puzzleId,
    localStorage: {
      getItem: (k) => (k in localStore ? localStore[k] : null),
      setItem: (k, v) => {
        localStore[k] = String(v);
      },
      removeItem: (k) => {
        delete localStore[k];
      },
    },
    sessionStorage: {
      getItem: (k) => (k in sessionStore ? sessionStore[k] : null),
      setItem: (k, v) => {
        sessionStore[k] = String(v);
      },
      removeItem: (k) => {
        delete sessionStore[k];
      },
    },
    navigator: {
      language: 'en-US',
      userAgent: 'node-test',
      clipboard: { writeText: () => Promise.resolve() },
    },
    history: { replaceState: () => {} },
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    addEventListener: () => {},
    removeEventListener: () => {},
    fetch: fetchMock,
    gtag: (...args) => {
      if (args[0] === 'event') gtagEvents.push({ name: args[1], params: args[2] });
    },
    crypto: { randomUUID: () => '11111111-2222-3333-4444-555555555555' },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(FOOTY_I18N_CODE, sandbox, { filename: 'games/footy-i18n.js' });
  vm.runInContext(FOOTY_UI_CODE, sandbox, { filename: 'games/footy-ui.js' });
  if (loadLeagueMode) {
    vm.runInContext(FOOTY_PERMALINK_CODE, sandbox, { filename: 'games/footy-permalink.js' });
    vm.runInContext(FOOTY_LEAGUE_MODE_CODE, sandbox, { filename: 'games/footy-league-mode.js' });
  }

  return { sandbox, FootyUI: sandbox.window.FootyUI, webhookEvents, gtagEvents, doc };
}

(async () => {
  // ── 1. League Mode ?replay=1 emits is_replay: true on page_view, game_start, game_end, share ──
  {
    const packManifest = {
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      total: 1,
      chunk_size: 10,
      chunks: ['chunk_0.json'],
    };
    const packChunk = [
      { id: 'pl-tt-1', puzzle_num: 1, data: { statement_a: 'A', statement_b: 'B' } },
    ];

    // 1a. Replay session (?replay=1)
    const replayEnv = createTelemetryEnv({
      url: 'https://playmaker.best/games/this_and_that.html?league=premier-league&p=1&replay=1',
      loadLeagueMode: true,
      packManifest,
      packChunk,
    });
    assert.strictEqual(
      replayEnv.FootyUI.getActiveGameMetadata().is_replay,
      true,
      'getActiveGameMetadata must expose is_replay=true from ?replay=1 before league boot'
    );
    await replayEnv.FootyUI.bootGamePermalink(
      { gameId: 'this_and_that', embeddedData: {} },
      () => {}
    );
    assert.strictEqual(
      replayEnv.FootyUI.getActiveGameMetadata().is_replay,
      true,
      'getActiveGameMetadata must expose is_replay=true when FootyLeagueMode.active.isReplay is true'
    );

    const modal = new replayEnv.FootyUI.FootyModal({ modalId: 'result-modal' });
    modal.show({
      gameId: 'this_and_that',
      won: true,
      outcome: 'win',
      score: 6,
      maxScore: 6,
      lives: 5,
    });
    replayEnv.FootyUI.share({
      gameId: 'this_and_that',
      won: true,
      outcome: 'win',
      score: 6,
      maxScore: 6,
      lives: 5,
      forceClipboard: true,
    });
    await Promise.resolve();
    await Promise.resolve();
    replayEnv.FootyUI.flushAnalyticsBatch();

    for (const evName of ['page_view', 'game_start', 'game_end', 'share']) {
      const wh = replayEnv.webhookEvents.find((e) => e.eventName === evName);
      assert.ok(wh, `Replay session must emit webhook ${evName}`);
      assert.strictEqual(
        wh.is_replay,
        true,
        `Replay webhook ${evName} must include is_replay=true`
      );
      if (evName !== 'page_view') {
        const ga = replayEnv.gtagEvents.find((e) => e.name === evName);
        assert.ok(ga, `Replay session must emit gtag ${evName}`);
        assert.strictEqual(
          ga.params.is_replay,
          true,
          `Replay gtag ${evName} must include is_replay=true`
        );
      }
    }

    // 1b. Non-replay League Mode session omits is_replay consistently
    const normalEnv = createTelemetryEnv({
      url: 'https://playmaker.best/games/this_and_that.html?league=premier-league&p=1',
      loadLeagueMode: true,
      packManifest,
      packChunk,
    });
    assert.strictEqual(
      normalEnv.FootyUI.getActiveGameMetadata().is_replay,
      false,
      'Non-replay League Mode metadata must have is_replay=false'
    );
    await normalEnv.FootyUI.bootGamePermalink(
      { gameId: 'this_and_that', embeddedData: {} },
      () => {}
    );
    const normalModal = new normalEnv.FootyUI.FootyModal({ modalId: 'result-modal' });
    normalModal.show({
      gameId: 'this_and_that',
      won: true,
      outcome: 'win',
      score: 6,
      maxScore: 6,
      lives: 5,
    });
    normalEnv.FootyUI.share({
      gameId: 'this_and_that',
      won: true,
      outcome: 'win',
      score: 6,
      maxScore: 6,
      lives: 5,
      forceClipboard: true,
    });
    await Promise.resolve();
    await Promise.resolve();
    normalEnv.FootyUI.flushAnalyticsBatch();

    for (const evName of ['page_view', 'game_start', 'game_end', 'share']) {
      const wh = normalEnv.webhookEvents.find((e) => e.eventName === evName);
      assert.ok(wh, `Non-replay session must emit webhook ${evName}`);
      assert.strictEqual(
        wh.is_replay,
        undefined,
        `Non-replay webhook ${evName} must omit is_replay consistently`
      );
      if (evName !== 'page_view') {
        const ga = normalEnv.gtagEvents.find((e) => e.name === evName);
        assert.ok(ga, `Non-replay session must emit gtag ${evName}`);
        assert.strictEqual(
          ga.params.is_replay,
          undefined,
          `Non-replay gtag ${evName} must omit is_replay consistently`
        );
      }
    }
    console.log(
      '✓ 1. League Mode ?replay=1 emits is_replay: true on page_view, game_start, game_end, and share'
    );
  }

  // ── 2. challenge_link_opened & challenge_completed forward rarity & tie_breaker ──
  {
    const encodedWithRarity = Buffer.from(
      JSON.stringify({ v: 1, s: 6, m: 6, l: 3, o: 'w', n: 'Alex', r: 28 })
    ).toString('base64url');
    const env = createTelemetryEnv({
      url: `https://playmaker.best/games/this_and_that_p12.html#c=${encodedWithRarity}`,
      puzzleNum: 12,
    });
    env.FootyUI.flushAnalyticsBatch();

    const openWh = env.webhookEvents.find((e) => e.eventName === 'challenge_link_opened');
    const openGa = env.gtagEvents.find((e) => e.name === 'challenge_link_opened');
    assert.ok(openWh && openGa, 'challenge_link_opened must fire on webhook and gtag');
    assert.strictEqual(
      openWh.challenger_rarity,
      28,
      'webhook challenge_link_opened must include challenger_rarity'
    );
    assert.strictEqual(
      openGa.params.challenger_rarity,
      28,
      'gtag challenge_link_opened must include challenger_rarity'
    );
    assert.ok(
      openWh.extraDetails.includes('challenger_rarity: 28'),
      `challenge_link_opened extraDetails must include challenger_rarity, got: ${openWh.extraDetails}`
    );

    const modal = new env.FootyUI.FootyModal({ modalId: 'result-modal' });
    modal.show({
      gameId: 'this_and_that',
      puzzleNum: 12,
      won: true,
      outcome: 'win',
      score: 6,
      maxScore: 6,
      lives: 3,
      rarityScore: 19,
      rarityTierKey: 'gold',
      rarestPick: { name: 'Luka Modric', pct: 4 },
    });

    env.FootyUI.flushAnalyticsBatch();
    const compWh = env.webhookEvents.find((e) => e.eventName === 'challenge_completed');
    const compGa = env.gtagEvents.find((e) => e.name === 'challenge_completed');
    assert.ok(compWh && compGa, 'challenge_completed must fire on webhook and gtag');
    for (const [label, obj] of [
      ['webhook', compWh],
      ['gtag', compGa.params],
    ]) {
      assert.strictEqual(obj.challenge_result, 'win', `${label} challenge_result`);
      assert.strictEqual(obj.tie_breaker, 'rarity', `${label} tie_breaker`);
      assert.strictEqual(obj.challenger_rarity, 28, `${label} challenger_rarity`);
      assert.strictEqual(obj.rarity_score, 19, `${label} rarity_score`);
      assert.strictEqual(obj.rarity_tier, 'gold', `${label} rarity_tier`);
      assert.strictEqual(obj.rarest_pick, 'Luka Modric', `${label} rarest_pick`);
    }
    console.log(
      '✓ 2. challenge_link_opened and challenge_completed forward tie_breaker and rarity dimensions'
    );
  }

  // ── 3. game_end forwards outcome_reason (give_up / out_of_lives) ──
  {
    for (const reason of ['give_up', 'out_of_lives']) {
      const env = createTelemetryEnv({
        url: 'https://playmaker.best/games/more_or_less.html',
      });
      const modal = new env.FootyUI.FootyModal({ modalId: 'result-modal' });
      modal.show({
        gameId: 'more_or_less',
        won: false,
        outcome: 'loss',
        outcomeReason: reason,
        score: 2,
        maxScore: 5,
        lives: reason === 'give_up' ? 2 : 0,
      });
      const endWh = env.webhookEvents.find((e) => e.eventName === 'game_end');
      const endGa = env.gtagEvents.find((e) => e.name === 'game_end');
      assert.ok(endWh && endGa, `game_end must fire for outcomeReason=${reason}`);
      assert.strictEqual(
        endWh.outcome_reason,
        reason,
        `webhook game_end must forward outcome_reason=${reason}`
      );
      assert.strictEqual(
        endGa.params.outcome_reason,
        reason,
        `gtag game_end must forward outcome_reason=${reason}`
      );
    }
    console.log(
      '✓ 3. game_end forwards outcome_reason (give_up & out_of_lives) to webhook and gtag'
    );
  }

  // ── 4. PROTECTED_PRE_CONSENT_EVENTS retains var_error under queue overflow ──
  {
    const env = createTelemetryEnv({
      url: 'https://playmaker.best/games/this_and_that.html',
      consent: null,
    });
    // Fill queue with 22 non-protected guess events, then emit var_error
    for (let i = 0; i < 22; i++) {
      env.FootyUI.trackEvent('guess', { guess: `Player ${i}`, isCorrect: false });
    }
    env.FootyUI.trackEvent('var_error', {
      gameId: 'this_and_that',
      extraDetails: 'network timeout',
    });
    // Emit more non-protected events to verify var_error is never evicted either
    for (let i = 0; i < 10; i++) {
      env.FootyUI.trackEvent('guess', { guess: `After ${i}`, isCorrect: false });
    }
    assert.strictEqual(env.webhookEvents.length, 0, 'No events may dispatch before consent');

    env.FootyUI.FootyConsent.setConsent('granted');
    const varErrors = env.webhookEvents.filter((e) => e.eventName === 'var_error');
    assert.strictEqual(
      varErrors.length,
      1,
      'var_error must be protected from pre-consent queue eviction and flushed on consent'
    );
    console.log(
      '✓ 4. PROTECTED_PRE_CONSENT_EVENTS retains var_error during pre-consent queue overflow'
    );
  }

  // ── 5. This and That final-life manual reveal invokes endGame(false) exactly once ──
  {
    // With 5 answers and INITIAL_LIVES=5, 5 manual reveals drain 5->4->3->2->1->0
    // so the 5th reveal is simultaneously the final card AND the final life.
    const env5 = createTelemetryEnv({
      url: 'https://playmaker.best/games/this_and_that.html',
      consent: 'granted',
    });
    const byId5 = new Map();
    const origGetById5 = env5.doc.getElementById;
    env5.doc.getElementById = (id) => {
      const found = origGetById5(id);
      if (found) return found;
      if (!byId5.has(id)) {
        const el = createMockElement(id, id.includes('btn') ? 'button' : 'div');
        byId5.set(id, el);
      }
      return byId5.get(id);
    };
    vm.runInContext(FOOTY_PERMALINK_CODE, env5.sandbox, { filename: 'games/footy-permalink.js' });
    vm.runInContext(ENGINE_KIT_CODE, env5.sandbox, { filename: 'games/footy-engine-kit.js' });

    const confirms5 = [];
    const modalShows5 = [];
    const records5 = [];
    const OrigStorage5 = env5.sandbox.FootyUI.FootyStorage;
    env5.sandbox.FootyUI.FootyStorage = function WrappedStorage5(gameId, opts) {
      const inst = new OrigStorage5(gameId, opts);
      const origRecord = inst.recordResult.bind(inst);
      inst.recordResult = (...args) => {
        records5.push(args);
        return origRecord(...args);
      };
      return inst;
    };
    const OrigModal5 = env5.sandbox.FootyUI.FootyModal;
    env5.sandbox.FootyUI.FootyModal = function WrappedModal5(cfg) {
      const inst = new OrigModal5(cfg);
      const origShow = inst.show.bind(inst);
      inst.show = (opts) => {
        modalShows5.push(opts);
        return origShow(opts);
      };
      return inst;
    };
    env5.sandbox.FootyUI.confirm = (opts) => confirms5.push(opts);
    env5.sandbox.FootyUI.initDayNavigation = () => {};
    env5.sandbox.FootyUI.initGameNote = () => {};
    env5.sandbox.FootyUI.toast = () => {};
    env5.sandbox.DAILY_THISANDTHAT_GAME = {
      category: 'club_club',
      statement_a: 'Played for A',
      statement_b: 'Played for B',
      total_answers: 5,
      answer_names: ['P1', 'P2', 'P3', 'P4', 'P5'],
      answer_details: [],
    };
    env5.sandbox.ALL_PLAYERS = ['P1', 'P2', 'P3', 'P4', 'P5'].map((Name) => ({
      Name,
      Nationality: 'Spain',
      Position: 'Forward',
    }));

    vm.runInContext(THIS_AND_THAT_CODE, env5.sandbox, { filename: 'src/engines/this_and_that.js' });

    for (let i = 0; i < 5; i++) {
      env5.sandbox.window.revealPlayerCardManual(i);
      const latest = confirms5.pop();
      assert.ok(latest && typeof latest.onConfirm === 'function', `Expected confirm for card ${i}`);
      latest.onConfirm();
    }

    assert.strictEqual(
      records5.length,
      1,
      `Final-life manual reveal on last card must call storage.recordResult once, got ${records5.length}`
    );
    assert.strictEqual(
      modalShows5.length,
      1,
      `Final-life manual reveal on last card must call modal.show once, got ${modalShows5.length}`
    );
    const gameEndEvents = env5.webhookEvents.filter((e) => e.eventName === 'game_end');
    assert.strictEqual(
      gameEndEvents.length,
      1,
      `Final-life manual reveal on last card must emit game_end once, got ${gameEndEvents.length}`
    );
    console.log(
      '✓ 5. This and That final-life manual reveal on last card invokes endGame(false) once'
    );
  }

  console.log('\n🎉 ALL TELEMETRY ENRICHMENT & END-GAME GUARD TESTS PASSED!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
