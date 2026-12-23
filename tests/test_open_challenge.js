'use strict';

/**
 * Automated tests for the multi-player Open Challenge feature:
 * 1. Google Apps Script backend (create_open_challenge, submit_open_challenge_entry, get_open_challenge):
 *    - Sheet persistence, CacheService caching, idempotent participant submission
 *    - Spreadsheet formula injection neutralization (CWE-1236) & input validation
 *    - Invalid / not_found challenge ID handling
 * 2. Client runtime (games/footy-ui.js):
 *    - ID validation, shareable URL construction (EN/ES/league/localhost)
 *    - Deterministic ranking & tie-breaking (standard & lowerIsBetter modes, competition ranking 1,2,2,4)
 *    - Header button mounting, Create modal name validation, Join via ?oc= link
 *    - Returning player fast-path to Dashboard without losing entry
 *    - End-game modal integration (auto-submit, rank summary, Create CTA, existing share UX preserved)
 *    - Dashboard UI states (empty, single-player waiting, multi-player with current-player highlight & refresh)
 *    - Spanish (ES) localization
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const GAS_CODE = fs.readFileSync(path.join(ROOT, 'google-apps-script.js'), 'utf8');
const FOOTY_I18N_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const FOOTY_UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  PASS: ${name}`);
}

// ── 1. GAS Sandbox Helper ────────────────────────────────────────────────
function createGasSandbox() {
  const sheets = new Map();
  const cacheStore = new Map();
  const scriptProps = new Map();

  function makeSheet(name) {
    const rows = [];
    return {
      _rows: rows,
      getName: () => name,
      getLastRow: () => rows.length,
      getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
      appendRow: (row) => {
        rows.push([...row]);
      },
      getDataRange: () => ({
        getValues: () => rows.map((r) => [...r]),
      }),
      setFrozenRows: () => {},
    };
  }

  const doc = {
    getId: () => 'sheet_test_123',
    getSheetByName: (name) => sheets.get(name) || null,
    insertSheet: (name) => {
      const s = makeSheet(name);
      sheets.set(name, s);
      return s;
    },
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    encodeURIComponent,
    decodeURIComponent,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => doc,
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v) => cacheStore.set(k, String(v)),
        remove: (k) => cacheStore.delete(k),
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (scriptProps.has(k) ? scriptProps.get(k) : null),
        setProperty: (k, v) => scriptProps.set(k, String(v)),
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt) => ({
        _text: txt,
        setMimeType() {
          return this;
        },
        getContent() {
          return this._text;
        },
      }),
    },
    HtmlService: {
      createHtmlOutput: (html) => ({ getContent: () => html }),
    },
    Logger: { log: () => {} },
  };

  vm.createContext(sandbox);
  vm.runInContext(GAS_CODE, sandbox, { filename: 'google-apps-script.js' });
  return {
    sandbox,
    sheets,
    cacheStore,
    post: (payload) =>
      JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(payload) } }).getContent()),
    get: (params) => JSON.parse(sandbox.doGet({ parameter: params }).getContent()),
  };
}

// ── 2. Client DOM Sandbox Helper ─────────────────────────────────────────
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
    style: {},
    dataset: {},
    value: '',
    disabled: false,
    onclick: null,
    onsubmit: null,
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
      const tagRe =
        /<(form|table|thead|tbody|tr|th|td|h[1-6]|p|button|input|label|span|div|a)\b([^>]*)>/gi;
      let m;
      while ((m = tagRe.exec(html)) !== null) {
        const child = createMockElement('', m[1]);
        const attrRe = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
        let am;
        while ((am = attrRe.exec(m[2])) !== null) {
          if (am[1] === 'id') child.id = am[2];
          else if (am[1] === 'class') child.className = am[2];
          else if (am[1] === 'value') child.value = am[2];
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
    click() {
      if (typeof el.onclick === 'function') el.onclick({ target: el, preventDefault() {} });
      for (const fn of (listeners.click || []).slice()) fn({ target: el, preventDefault() {} });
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
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const c of node.children) {
          if (
            (sel.startsWith('#') && c.id === sel.slice(1)) ||
            (sel.startsWith('.') && c.classList.contains(sel.slice(1))) ||
            c.tagName.toLowerCase() === sel.toLowerCase()
          ) {
            out.push(c);
          }
          walk(c);
        }
      };
      walk(el);
      return out;
    },
    focus() {},
    select() {},
  };
  return el;
}

function createClientEnv({
  url = 'https://playmaker.best/games/top_transfers_p97.html',
  lang = 'en',
  localStore = {},
  sessionStore = {},
  fetchImpl = null,
  lobbyAnchorId = 'pnp-trigger-btn',
} = {}) {
  const parsedUrl = new URL(url);
  const clipboardWrites = [];
  const openedUrls = [];
  const localStorageStore = Object.assign({ footy_lang: lang }, localStore);
  const sessionStorageStore = Object.assign({}, sessionStore);

  const body = createMockElement('body', 'body');
  const header = createMockElement('site-header', 'header');
  const headerControls = createMockElement('header-controls', 'div');
  const htpBtn = createMockElement('how-to-play-btn', 'button');
  headerControls.appendChild(htpBtn);
  header.appendChild(headerControls);
  body.appendChild(header);

  const main = createMockElement('main-root', 'main');
  const livesSection = createMockElement('lives-sec', 'section');
  const livesBar = createMockElement('fa-lives-bar', 'div');
  if (lobbyAnchorId) {
    const anchorBtn = createMockElement(lobbyAnchorId, 'button');
    livesBar.appendChild(anchorBtn);
  }
  livesSection.appendChild(livesBar);
  main.appendChild(livesSection);
  body.appendChild(main);

  // Result modal DOM
  const modal = createMockElement('result-modal', 'div');
  modal.classList.add('hidden');
  const modalCard = createMockElement('modal-card', 'div');
  modalCard.classList.add('fa-modal-card');
  const modalTitle = createMockElement('modal-title', 'h3');
  const modalMsg = createMockElement('modal-message', 'p');
  const modalIcon = createMockElement('modal-icon', 'span');
  const modalScore = createMockElement('modal-score', 'span');
  const modalStreak = createMockElement('modal-streak', 'span');
  const shareRow = createMockElement('share-row', 'div');
  const shareBtn = createMockElement('modal-share-btn', 'button');
  const closeBtn2 = createMockElement('modal-close-btn2', 'button');
  shareRow.appendChild(shareBtn);
  shareRow.appendChild(closeBtn2);
  modalCard.appendChild(modalIcon);
  modalCard.appendChild(modalTitle);
  modalCard.appendChild(modalMsg);
  modalCard.appendChild(modalScore);
  modalCard.appendChild(modalStreak);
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

  const mockDoc = {
    nodeType: 9,
    readyState: 'complete',
    referrer: '',
    documentElement: { lang, style: { setProperty() {} } },
    head: createMockElement('head', 'head'),
    body,
    createElement: (tag) => createMockElement('', tag),
    getElementById: (id) => findById(body, id),
    querySelector: (sel) => {
      if (sel === 'header') return header;
      if (sel === 'main') return main;
      if (sel === '.fa-modal-card') return modalCard;
      if (sel.startsWith('#')) return findById(body, sel.slice(1));
      return body.querySelector(sel);
    },
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    addEventListener: () => {},
    removeEventListener: () => {},
    execCommand: () => true,
  };

  const makeStorage = (backing) => ({
    get length() {
      return Object.keys(backing).length;
    },
    key: (i) => Object.keys(backing)[i] ?? null,
    getItem: (k) => (Object.prototype.hasOwnProperty.call(backing, k) ? backing[k] : null),
    setItem: (k, v) => {
      backing[k] = String(v);
    },
    removeItem: (k) => {
      delete backing[k];
    },
  });

  const sandbox = {
    console,
    URL,
    URLSearchParams,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    RegExp,
    Promise,
    Error,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: (fn, ms) => {
      fn();
      return ms === 5000 ? null : 0;
    },
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    document: mockDoc,
    localStorage: makeStorage(localStorageStore),
    sessionStorage: makeStorage(sessionStorageStore),
    navigator: {
      clipboard: {
        writeText: (txt) => {
          clipboardWrites.push(String(txt));
          return Promise.resolve();
        },
      },
      userAgent: 'NodeTest',
    },
    fetch:
      fetchImpl ||
      (() => Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'not_found' }) })),
    open: (u) => openedUrls.push(u),
    location: {
      href: parsedUrl.href,
      origin: parsedUrl.origin,
      hostname: parsedUrl.hostname,
      pathname: parsedUrl.pathname,
      search: parsedUrl.search,
      hash: parsedUrl.hash,
      replace: () => {},
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false }),
    crypto: {
      randomUUID: () => '12345678-1234-4123-8123-1234567890ab',
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(FOOTY_I18N_CODE, sandbox, { filename: 'footy-i18n.js' });
  vm.runInContext(FOOTY_UI_CODE, sandbox, { filename: 'footy-ui.js' });

  return {
    window: sandbox,
    document: mockDoc,
    FootyUI: sandbox.FootyUI,
    clipboardWrites,
    openedUrls,
    localStorageStore,
    sessionStorageStore,
    headerControls,
  };
}

// ── Run All Tests ────────────────────────────────────────────────────────
(async function run() {
  console.log('Running Open Challenge tests...');

  // 1. GAS Backend Tests
  await test('GAS: create_open_challenge persists metadata + initial entry and caches result', () => {
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: '  Alex <b>Pro</b>  ',
      participantId: 'p_creator_1',
      gameId: 'top_transfers',
      puzzleNum: 97,
      lang: 'en',
      puzzleUrl: 'https://playmaker.best/games/top_transfers_p97.html',
      initialEntry: {
        score: 9,
        maxScore: 10,
        lives: 4,
        outcome: 'partial',
        solveTimeSec: 74,
      },
    });
    assert.strictEqual(created.status, 'success');
    assert.match(created.challenge.id, /^oc_[a-z0-9]{8}$/);
    assert.strictEqual(created.challenge.creatorName, 'Alex Pro');
    assert.strictEqual(created.challenge.entries.length, 1);
    assert.strictEqual(created.challenge.entries[0].score, 9);
    assert.strictEqual(created.challenge.entries[0].solveTimeSec, 74);

    // Fetch via doGet
    const fetched = gas.get({ action: 'get_open_challenge', id: created.challenge.id });
    assert.strictEqual(fetched.status, 'success');
    assert.strictEqual(fetched.challenge.id, created.challenge.id);
    assert.strictEqual(fetched.challenge.entries.length, 1);
  });

  await test('GAS: submit_open_challenge_entry appends friends and is idempotent per participantId', () => {
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'Alex',
      participantId: 'p_alex',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    const id = created.challenge.id;

    const s1 = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: id,
      participantId: 'p_sam',
      playerName: 'Sam',
      score: 10,
      maxScore: 10,
      lives: 5,
      outcome: 'win',
      solveTimeSec: 52,
    });
    assert.strictEqual(s1.status, 'success');
    assert.strictEqual(s1.duplicate, false);
    assert.strictEqual(s1.challenge.entries.length, 1);

    // Duplicate submission by same participantId should not add a second row
    const s2 = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: id,
      participantId: 'p_sam',
      playerName: 'Sam',
      score: 1,
      maxScore: 10,
      lives: 0,
      outcome: 'loss',
    });
    assert.strictEqual(s2.status, 'success');
    assert.strictEqual(s2.duplicate, true);
    assert.strictEqual(s2.challenge.entries.length, 1);
    assert.strictEqual(s2.challenge.entries[0].score, 10);
  });

  await test('GAS: neutralizes spreadsheet formula injection and rejects invalid payloads', () => {
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: '=HYPERLINK("evil")',
      participantId: 'p_formula',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    assert.strictEqual(created.status, 'success');
    const sheet = gas.sheets.get('Open_Challenges');
    const storedCreatorCell = sheet._rows[1][5];
    assert.ok(
      String(storedCreatorCell).startsWith("'"),
      'Formula-like creatorName must be prefixed with single quote in Sheets'
    );

    // Blank name rejected
    const badName = gas.post({
      type: 'create_open_challenge',
      creatorName: '   ',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    assert.strictEqual(badName.status, 'error');

    // Out-of-range score rejected
    const badScore = gas.post({
      type: 'submit_open_challenge_entry',
      challengeId: created.challenge.id,
      participantId: 'p_bad',
      playerName: 'Bad',
      score: 15,
      maxScore: 10,
      lives: 5,
    });
    assert.strictEqual(badScore.status, 'error');

    // Missing challenge returns not_found
    const missing = gas.get({ action: 'get_open_challenge', id: 'oc_missing9' });
    assert.strictEqual(missing.status, 'not_found');
  });

  // 2. Client Unit & Ranking Tests
  await test('Client: normalizeOpenChallengeId & buildOpenChallengeUrl work for EN/ES/localhost', () => {
    const enEnv = createClientEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html?c=old',
      lang: 'en',
    });
    assert.strictEqual(enEnv.FootyUI.normalizeOpenChallengeId('  OC_Ab12Cd34 '), 'oc_ab12cd34');
    assert.strictEqual(enEnv.FootyUI.normalizeOpenChallengeId('bad!'), '');
    assert.strictEqual(enEnv.FootyUI.normalizeOpenChallengeId('abc'), '');

    const enUrl = enEnv.FootyUI.buildOpenChallengeUrl('oc_ab12cd34', {
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    assert.strictEqual(enUrl, 'https://playmaker.best/games/top_transfers_p97.html?oc=oc_ab12cd34');

    const esUrl = enEnv.FootyUI.buildOpenChallengeUrl('oc_ab12cd34', {
      gameId: 'top_transfers',
      puzzleNum: 97,
      lang: 'es',
    });
    assert.strictEqual(
      esUrl,
      'https://playmaker.best/es/games/top_transfers_p97.html?oc=oc_ab12cd34'
    );

    const localLeagueEnv = createClientEnv({
      url: 'http://127.0.0.1:8000/games/club_connect.html?league=premier-league&p=3&c=old1v1',
      lang: 'en',
    });
    const localLeagueUrl = localLeagueEnv.FootyUI.buildOpenChallengeUrl('oc_ab12cd34', {
      gameId: 'club_connect',
      leagueSlug: 'premier-league',
      puzzleNum: 3,
    });
    assert.strictEqual(
      localLeagueUrl,
      'http://127.0.0.1:8000/games/club_connect.html?league=premier-league&p=3&oc=oc_ab12cd34'
    );

    const localLeagueFallbackUrl = localLeagueEnv.FootyUI.buildOpenChallengeUrl('oc_ab12cd34');
    assert.strictEqual(
      localLeagueFallbackUrl,
      'http://127.0.0.1:8000/games/club_connect.html?league=premier-league&p=3&oc=oc_ab12cd34'
    );

    const localEsLeagueEnv = createClientEnv({
      url: 'http://127.0.0.1:8000/es/games/club_connect.html?league=la-liga&p=2',
      lang: 'es',
    });
    const localEsLeagueUrl = localEsLeagueEnv.FootyUI.buildOpenChallengeUrl('oc_ab12cd34', {
      gameId: 'club_connect',
      leagueSlug: 'la-liga',
      puzzleNum: 2,
      lang: 'es',
    });
    assert.strictEqual(
      localEsLeagueUrl,
      'http://127.0.0.1:8000/es/games/club_connect.html?league=la-liga&p=2&oc=oc_ab12cd34'
    );
  });

  await test('Client: rankOpenChallengeEntries enforces deterministic tie-breaking & competition ranks', () => {
    const env = createClientEnv();
    const entries = [
      {
        participantId: 'p4',
        playerName: 'LossPlayer',
        score: 6,
        maxScore: 10,
        lives: 0,
        outcome: 'loss',
        solveTimeSec: 40,
        submittedAt: '2026-12-22T10:00:00Z',
      },
      {
        participantId: 'p2',
        playerName: 'SlowerWin',
        score: 10,
        maxScore: 10,
        lives: 4,
        outcome: 'win',
        solveTimeSec: 90,
        submittedAt: '2026-12-22T10:01:00Z',
      },
      {
        participantId: 'p1',
        playerName: 'FastWin',
        score: 10,
        maxScore: 10,
        lives: 4,
        outcome: 'win',
        solveTimeSec: 45,
        submittedAt: '2026-12-22T10:02:00Z',
      },
      {
        participantId: 'p2b',
        playerName: 'ExactTie',
        score: 10,
        maxScore: 10,
        lives: 4,
        outcome: 'win',
        solveTimeSec: 90,
        submittedAt: '2026-12-22T10:03:00Z',
      },
      {
        participantId: 'p0',
        playerName: 'MoreLives',
        score: 10,
        maxScore: 10,
        lives: 5,
        outcome: 'win',
        solveTimeSec: 120,
        submittedAt: '2026-12-22T10:04:00Z',
      },
    ];

    const ranked = env.FootyUI.rankOpenChallengeEntries(entries, 'top_transfers');
    assert.deepStrictEqual(
      ranked.map((r) => [r.participantId, r.rank]),
      [
        ['p0', 1], // 10/10, 5 lives
        ['p1', 2], // 10/10, 4 lives, 45s
        ['p2', 3], // 10/10, 4 lives, 90s
        ['p2b', 3], // exact tie with p2 -> rank 3
        ['p4', 5], // competition ranking skips 4 -> rank 5
      ]
    );

    // Lower-is-better mode (club_connect): win with fewer clues beats win with more clues; win beats loss
    const clueEntries = [
      {
        participantId: 'a',
        playerName: 'Missed',
        score: 5,
        maxScore: 5,
        lives: 0,
        outcome: 'loss',
        solveTimeSec: 30,
      },
      {
        participantId: 'b',
        playerName: 'FourClues',
        score: 4,
        maxScore: 5,
        lives: 0,
        outcome: 'win',
        solveTimeSec: 25,
      },
      {
        participantId: 'c',
        playerName: 'TwoClues',
        score: 2,
        maxScore: 5,
        lives: 0,
        outcome: 'win',
        solveTimeSec: 50,
      },
    ];
    const rankedClues = env.FootyUI.rankOpenChallengeEntries(clueEntries, 'club_connect');
    assert.deepStrictEqual(
      rankedClues.map((r) => r.participantId),
      ['c', 'b', 'a']
    );
  });

  // 3. Client Interactive UI Flow Tests
  await test('Client UI: header button mounts, Create modal validates blank name, creates & copies link', async () => {
    const gas = createGasSandbox();
    const env = createClientEnv({
      fetchImpl: (url, opts) => {
        if (opts && opts.method === 'POST') {
          const res = gas.post(JSON.parse(opts.body));
          return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
        }
        const u = new URL(url);
        const res = gas.get(Object.fromEntries(u.searchParams.entries()));
        return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
      },
    });

    const ocHeaderBtn = env.document.getElementById('fa-open-challenge-btn');
    assert.ok(ocHeaderBtn, '#fa-open-challenge-btn should mount in game header');

    env.FootyUI.openOpenChallengeModal({ mode: 'create' });
    const form = env.document.getElementById('fa-oc-create-form');
    const nameInput = env.document.getElementById('fa-oc-name-input');
    const errEl = env.document.getElementById('fa-oc-form-error');
    assert.ok(form && nameInput && errEl);

    // Blank name should show error and NOT create
    nameInput.value = '   ';
    await form.onsubmit({ preventDefault() {} });
    assert.ok(!errEl.classList.contains('hidden'), 'Blank name must display inline error');

    // Valid name should create challenge, copy URL, render dashboard empty state
    nameInput.value = '  Maria  ';
    await form.onsubmit({ preventDefault() {} });
    assert.strictEqual(env.clipboardWrites.length, 1);
    assert.match(env.clipboardWrites[0], /\?oc=oc_[a-z0-9]{8}$/);
    const card = env.document.getElementById('fa-oc-card');
    assert.ok(
      card.innerHTML.includes('Waiting for the first score'),
      '0-entry dashboard shows empty state'
    );
    const banner = env.document.getElementById('fa-challenge-banner');
    assert.ok(banner, 'Active Open Challenge banner should be rendered');
  });

  await test('Client UI: joining via ?oc= link, finishing puzzle, end-game modal & returning player dashboard', async () => {
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'HostAlex',
      participantId: 'p_host_999',
      gameId: 'top_transfers',
      puzzleNum: 97,
      initialEntry: {
        score: 8,
        maxScore: 10,
        lives: 3,
        outcome: 'partial',
        solveTimeSec: 88,
      },
    });
    const ocId = created.challenge.id;
    const mockFetch = (url, opts) => {
      if (opts && opts.method === 'POST') {
        const res = gas.post(JSON.parse(opts.body));
        return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
      }
      const u = new URL(url);
      const res = gas.get(Object.fromEntries(u.searchParams.entries()));
      return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
    };

    // Friend opens shareable link
    const friendEnv = createClientEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      fetchImpl: mockFetch,
    });
    await new Promise((r) => setImmediate(r));

    // Join modal should be open with HostAlex invited message
    const card = friendEnv.document.getElementById('fa-oc-card');
    assert.ok(card.innerHTML.includes('HostAlex'), 'Join modal should display creator name');
    const joinInput = friendEnv.document.getElementById('fa-oc-join-name-input');
    const joinForm = friendEnv.document.getElementById('fa-oc-join-form');
    joinInput.value = 'FriendSam';
    await joinForm.onsubmit({ preventDefault() {} });

    // Friend completes puzzle -> FootyModal.show() auto-submits entry & shows rank card + existing share buttons
    const modal = new friendEnv.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    modal.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 10,
      maxScore: 10,
      lives: 5,
      solveTimeSec: 61,
    });
    await new Promise((r) => setImmediate(r));

    const ocModalCard = friendEnv.document.getElementById('fa-modal-open-challenge');
    assert.ok(ocModalCard, 'End-game modal should render #fa-modal-open-challenge');
    assert.ok(ocModalCard.innerHTML.includes('Rank #1 of 2'), 'FriendSam should be Rank #1 of 2');
    assert.ok(
      friendEnv.document.getElementById('modal-share-btn'),
      'Existing Share button preserved'
    );
    assert.ok(
      friendEnv.document.getElementById('modal-copy-btn'),
      'Existing Copy button preserved'
    );
    assert.ok(
      friendEnv.document.getElementById('modal-whatsapp-btn'),
      'Existing WhatsApp button preserved'
    );

    // Open Dashboard from end-game modal -> highlights current player row with YOU badge
    const viewBoardBtn = friendEnv.document.getElementById('fa-open-challenge-view-board-btn');
    viewBoardBtn.onclick();
    const dashHtml = friendEnv.document.getElementById('fa-oc-card').innerHTML;
    assert.ok(dashHtml.includes('FriendSam') && dashHtml.includes('HostAlex'));
    assert.ok(dashHtml.includes('is-current-player'), 'Current player row must be highlighted');
    assert.ok(dashHtml.includes('YOU'), 'Current player row must show YOU badge');

    // Returning player reloads the same ?oc= link -> jumps straight to Dashboard with welcome-back notice
    const returningEnv = createClientEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      localStore: Object.assign({}, friendEnv.localStorageStore),
      fetchImpl: mockFetch,
    });
    await new Promise((r) => setImmediate(r));
    const retHtml = returningEnv.document.getElementById('fa-oc-card').innerHTML;
    assert.ok(
      retHtml.includes('Welcome back, FriendSam!'),
      'Returning player sees welcome-back notice on dashboard'
    );
    assert.ok(!retHtml.includes('fa-oc-join-form'), 'Returning player skips join form');
  });

  await test('Client UI: invalid ?oc= ID shows friendly invalid banner and Spanish locale renders ES copy', async () => {
    const badEnv = createClientEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html?oc=!!!',
      lang: 'en',
    });
    await new Promise((r) => setImmediate(r));
    const badBanner = badEnv.document.getElementById('fa-challenge-banner');
    assert.ok(badBanner && badBanner.classList.contains('fa-challenge-banner--invalid'));

    const esEnv = createClientEnv({
      url: 'https://playmaker.best/es/games/top_transfers_p97.html',
      lang: 'es',
    });
    esEnv.FootyUI.openOpenChallengeModal({ mode: 'create' });
    const esCard = esEnv.document.getElementById('fa-oc-card');
    assert.ok(esCard.innerHTML.includes('Crear Reto Abierto'), 'Spanish modal renders ES title');
  });

  await test('Client UI: puzzle lobby #fa-oc-lobby-btn mounts after PnP/Give Up, syncs active state, and ?mode=open-challenge auto-opens', async () => {
    // 1. Mounts after #pnp-trigger-btn on Pass & Play games
    const pnpEnv = createClientEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html',
      lobbyAnchorId: 'pnp-trigger-btn',
    });
    const pnpLobbyBtn = pnpEnv.document.getElementById('fa-oc-lobby-btn');
    assert.ok(pnpLobbyBtn, '#fa-oc-lobby-btn should mount after #pnp-trigger-btn');
    assert.ok(pnpLobbyBtn.innerHTML.includes('Open Challenge'));

    // 2. Mounts after #give-up-btn on non-Pass-&-Play games
    const giveUpEnv = createClientEnv({
      url: 'https://playmaker.best/games/club_connect.html',
      lobbyAnchorId: 'give-up-btn',
    });
    const giveUpLobbyBtn = giveUpEnv.document.getElementById('fa-oc-lobby-btn');
    assert.ok(giveUpLobbyBtn, '#fa-oc-lobby-btn should mount after #give-up-btn');

    // Clicking #fa-oc-lobby-btn opens the Create Open Challenge modal
    giveUpLobbyBtn.click();
    await new Promise((r) => setImmediate(r));
    assert.ok(
      giveUpEnv.document.getElementById('fa-oc-create-form'),
      'Clicking #fa-oc-lobby-btn should open Create modal'
    );

    // Active challenge banner updates #fa-oc-lobby-btn to active Leaderboard state
    giveUpEnv.FootyUI.renderOpenChallengeBanner({
      id: 'oc_actv1234',
      creatorName: 'Host',
      entries: [],
    });
    assert.ok(
      giveUpLobbyBtn.classList.contains('is-active'),
      'Active challenge must mark #fa-oc-lobby-btn as is-active'
    );
    assert.strictEqual(giveUpLobbyBtn.getAttribute('aria-pressed'), 'true');

    // 3. ?mode=open-challenge auto-opens Create modal on boot
    const deepLinkEnv = createClientEnv({
      url: 'https://playmaker.best/games/club_connect.html?mode=open-challenge',
      lobbyAnchorId: 'give-up-btn',
    });
    await new Promise((r) => setImmediate(r));
    assert.ok(
      deepLinkEnv.document.getElementById('fa-oc-create-form'),
      '?mode=open-challenge should auto-open Create modal on boot'
    );
  });

  await test('Client UI: all 7 Open Challenge funnel events fire with tiebreaker & surface metadata', async () => {
    const gas = createGasSandbox();
    const webhookEvents = [];
    const gtagEvents = [];

    const makeTrackingEnv = ({ url, localStore = {}, fetchExtra = null }) => {
      const env = createClientEnv({
        url,
        localStore: Object.assign({ playmaker_cookie_consent: 'granted' }, localStore),
        fetchImpl: (fetchUrl, opts) => {
          if (opts && opts.method === 'POST') {
            const parsed = JSON.parse(opts.body);
            if (parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
              webhookEvents.push(...parsed.events);
              return Promise.resolve({
                ok: true,
                json: () => Promise.resolve({ status: 'success' }),
              });
            }
            if (parsed.type === 'event') {
              webhookEvents.push(parsed);
              return Promise.resolve({
                ok: true,
                json: () => Promise.resolve({ status: 'success' }),
              });
            }
            if (fetchExtra) {
              const extra = fetchExtra(fetchUrl, opts, parsed);
              if (extra) return extra;
            }
            const res = gas.post(parsed);
            return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
          }
          const u = new URL(fetchUrl);
          const res = gas.get(Object.fromEntries(u.searchParams.entries()));
          return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
        },
      });
      env.window.gtag = (cmd, name, params) => {
        if (cmd === 'event') gtagEvents.push({ name, params });
      };
      return env;
    };

    // 1. Create with initial entry (solveTimeSec + rarityScore) -> open_challenge_created
    const hostEnv = makeTrackingEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html',
    });
    const created = await hostEnv.FootyUI.createOpenChallenge({
      creatorName: 'HostOne',
      gameId: 'top_transfers',
      puzzleNum: 97,
      initialEntry: {
        score: 9,
        maxScore: 10,
        lives: 4,
        outcome: 'partial',
        solveTimeSec: 72,
        rarityScore: 84,
      },
    });
    const ocId = created.challenge.id;
    const createdEv = webhookEvents.find((e) => e.eventName === 'open_challenge_created');
    assert.ok(createdEv, 'open_challenge_created must fire');
    assert.strictEqual(createdEv.challenge_id, ocId);
    assert.strictEqual(createdEv.solve_time_sec, 72);
    assert.strictEqual(createdEv.rarity_score, 84);
    assert.ok(createdEv.extraDetails.includes(`challenge_id: ${ocId}`));
    assert.ok(createdEv.extraDetails.includes('solve_time_sec: 72'));
    assert.ok(createdEv.extraDetails.includes('rarity_score: 84'));

    // 2. Invalid malformed_id & not_found -> challenge_link_invalid
    const malformedEnv = makeTrackingEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html?oc=bad!',
    });
    await new Promise((r) => setImmediate(r));
    assert.ok(malformedEnv.document.getElementById('fa-challenge-banner'));
    const malformedEv = webhookEvents.find(
      (e) =>
        e.eventName === 'challenge_link_invalid' && e.extraDetails.includes('reason: malformed_id')
    );
    assert.ok(malformedEv, 'challenge_link_invalid (malformed_id) must fire');

    makeTrackingEnv({
      url: 'https://playmaker.best/games/top_transfers_p97.html?oc=oc_missing99',
    });
    await new Promise((r) => setImmediate(r));
    const notFoundEv = webhookEvents.find(
      (e) =>
        e.eventName === 'challenge_link_invalid' &&
        e.challenge_id === 'oc_missing99' &&
        e.extraDetails.includes('reason: not_found')
    );
    assert.ok(notFoundEv, 'challenge_link_invalid (not_found) must fire');

    // 3. Friend opens valid ?oc= link -> open_challenge_opened, peek board, join, complete, share
    const friendEnv = makeTrackingEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      localStore: { fa_oc_participant_id: 'p_friend_two_99' },
    });
    await new Promise((r) => setImmediate(r));
    const openedEv = webhookEvents.find(
      (e) => e.eventName === 'open_challenge_opened' && e.challenge_id === ocId
    );
    assert.ok(openedEv, 'open_challenge_opened must fire');
    assert.ok(openedEv.extraDetails.includes('already_submitted: false'));

    // Join form submit -> open_challenge_joined
    const joinInput = friendEnv.document.getElementById('fa-oc-join-name-input');
    const joinForm = friendEnv.document.getElementById('fa-oc-join-form');
    joinInput.value = 'GuestTwo';
    await joinForm.onsubmit({ preventDefault() {} });
    const joinedEv = webhookEvents.find(
      (e) => e.eventName === 'open_challenge_joined' && e.challenge_id === ocId
    );
    assert.ok(joinedEv, 'open_challenge_joined must fire');

    // Banner copy button -> open_challenge_shared (oc_banner)
    const bannerCopyBtn = friendEnv.document.getElementById('fa-oc-banner-copy-btn');
    bannerCopyBtn.onclick();
    await new Promise((r) => setImmediate(r));
    assert.ok(
      webhookEvents.some(
        (e) =>
          e.eventName === 'open_challenge_shared' &&
          e.challenge_id === ocId &&
          e.method === 'clipboard' &&
          e.shareChannel === 'copy_link' &&
          e.share_surface === 'oc_banner'
      ),
      'open_challenge_shared must fire from banner copy button'
    );

    // Complete puzzle -> open_challenge_completed with tiebreaker fields
    const modal = new friendEnv.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    modal.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 10,
      maxScore: 10,
      lives: 5,
      solveTimeSec: 54,
      rarityScore: 91,
    });
    await new Promise((r) => setImmediate(r));

    const completedEv = webhookEvents.find(
      (e) => e.eventName === 'open_challenge_completed' && e.challenge_id === ocId
    );
    assert.ok(completedEv, 'open_challenge_completed must fire');
    assert.strictEqual(completedEv.solve_time_sec, 54);
    assert.strictEqual(completedEv.rarity_score, 91);
    assert.ok(completedEv.extraDetails.includes(`challenge_id: ${ocId}`));
    assert.ok(completedEv.extraDetails.includes('solve_time_sec: 54'));
    assert.ok(completedEv.extraDetails.includes('rarity_score: 91'));

    // End-game modal view board + copy -> open_challenge_leaderboard_viewed & open_challenge_shared
    friendEnv.document.getElementById('fa-open-challenge-copy-link-btn').onclick();
    await new Promise((r) => setImmediate(r));
    assert.ok(
      webhookEvents.some(
        (e) =>
          e.eventName === 'open_challenge_shared' &&
          e.challenge_id === ocId &&
          e.share_surface === 'end_modal'
      ),
      'open_challenge_shared must fire from end-game modal copy button'
    );

    friendEnv.document.getElementById('fa-open-challenge-view-board-btn').onclick();
    assert.ok(
      webhookEvents.some(
        (e) =>
          e.eventName === 'open_challenge_leaderboard_viewed' &&
          e.challenge_id === ocId &&
          e.share_surface === 'end_modal' &&
          e.extraDetails.includes('is_refresh: false')
      ),
      'open_challenge_leaderboard_viewed must fire from end-game modal'
    );

    // Dashboard WhatsApp share & Refresh
    friendEnv.document.getElementById('fa-oc-wa-btn').onclick();
    assert.ok(
      webhookEvents.some(
        (e) =>
          e.eventName === 'open_challenge_shared' &&
          e.challenge_id === ocId &&
          e.method === 'whatsapp' &&
          e.shareChannel === 'whatsapp' &&
          e.share_surface === 'oc_dashboard'
      ),
      'open_challenge_shared must fire for WhatsApp share'
    );

    await friendEnv.document.getElementById('fa-oc-refresh-btn').onclick();
    assert.ok(
      webhookEvents.some(
        (e) =>
          e.eventName === 'open_challenge_leaderboard_viewed' &&
          e.challenge_id === ocId &&
          e.share_surface === 'oc_dashboard_refresh' &&
          e.extraDetails.includes('is_refresh: true')
      ),
      'open_challenge_leaderboard_viewed must fire on dashboard refresh with is_refresh: true'
    );

    // Header button -> open_challenge_leaderboard_viewed with header_btn
    friendEnv.document.getElementById('fa-open-challenge-btn').click();
    assert.ok(
      webhookEvents.some(
        (e) =>
          e.eventName === 'open_challenge_leaderboard_viewed' &&
          e.challenge_id === ocId &&
          e.share_surface === 'header_btn'
      ),
      'open_challenge_leaderboard_viewed must fire from header button'
    );

    // GA4 gtag forwarding includes challenge_id and solve_time_sec
    const gtagCompleted = gtagEvents.find((e) => e.name === 'open_challenge_completed');
    assert.ok(gtagCompleted, 'gtag must receive open_challenge_completed');
    assert.strictEqual(gtagCompleted.params.challenge_id, ocId);
    assert.strictEqual(gtagCompleted.params.solve_time_sec, 54);
    assert.strictEqual(gtagCompleted.params.rarity_score, 91);
  });

  await test('Client UI: modal restore skips duplicate submit_open_challenge_entry POST and clipboard falls back cleanly', async () => {
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'HostBob',
      participantId: 'p_host_bob',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    const ocId = created.challenge.id;
    let submitPostCount = 0;

    const env = createClientEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      fetchImpl: (url, opts) => {
        if (opts && opts.method === 'POST') {
          const parsed = JSON.parse(opts.body);
          if (parsed.type === 'submit_open_challenge_entry') submitPostCount += 1;
          const res = gas.post(parsed);
          return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
        }
        const u = new URL(url);
        const res = gas.get(Object.fromEntries(u.searchParams.entries()));
        return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
      },
    });
    await new Promise((r) => setImmediate(r));

    env.document.getElementById('fa-oc-join-name-input').value = 'Restorer';
    await env.document.getElementById('fa-oc-join-form').onsubmit({ preventDefault() {} });

    const modal = new env.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });

    // First completion submits exactly once
    modal.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 10,
      maxScore: 10,
      lives: 4,
      solveTimeSec: 48,
    });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(submitPostCount, 1, 'Initial completion should POST once');

    // Modal restore emits ZERO additional POSTs
    modal.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 10,
      maxScore: 10,
      lives: 4,
      solveTimeSec: 48,
      isRestore: true,
    });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(submitPostCount, 1, 'Restored modal must emit zero duplicate POSTs');

    // Direct duplicate submitOpenChallengeEntry also short-circuits before fetch
    const dupRes = await env.FootyUI.submitOpenChallengeEntry(ocId, {
      score: 10,
      maxScore: 10,
      lives: 4,
      won: true,
    });
    assert.strictEqual(dupRes.duplicate, true);
    assert.strictEqual(
      submitPostCount,
      1,
      'Direct duplicate submit must short-circuit without POST'
    );

    // Clipboard fallback: navigator.clipboard.writeText rejects -> execCommand('copy') succeeds
    const toasts = [];
    env.FootyUI.toast = (msg) => toasts.push(msg);
    let execCommandCalls = 0;
    env.window.navigator.clipboard.writeText = () => Promise.reject(new Error('denied'));
    env.document.execCommand = (cmd) => {
      if (cmd === 'copy') execCommandCalls += 1;
      return true;
    };
    const origCreateEl = env.document.createElement;
    env.document.createElement = (tag) => {
      const el = origCreateEl(tag);
      el.select = () => {};
      return el;
    };

    env.document.getElementById('fa-open-challenge-copy-link-btn').onclick();
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(execCommandCalls, 1, 'Modal copy must fall back to execCommand("copy")');
    assert.strictEqual(toasts[toasts.length - 1], 'Challenge link copied!');

    // Both clipboard and execCommand fail -> suppress success toast, show failure toast
    env.document.execCommand = () => false;
    env.document.getElementById('fa-open-challenge-copy-link-btn').onclick();
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      toasts[toasts.length - 1],
      'Could not copy link automatically.',
      'Copy failure must suppress success toast and show failure message'
    );
  });

  await test('Client UI: createOpenChallenge fails explicitly on backend error with inline alert & one-tap retry (EN & ES)', async () => {
    const cases = [
      {
        lang: 'en',
        url: 'https://playmaker.best/games/top_transfers_p97.html',
        expectedErr: "Couldn't create your Open Challenge right now",
        expectedRetry: 'Try Again',
      },
      {
        lang: 'es',
        url: 'https://playmaker.best/es/games/top_transfers_p97.html',
        expectedErr: 'No pudimos crear tu Reto Abierto ahora mismo',
        expectedRetry: 'Reintentar',
      },
    ];

    for (const c of cases) {
      const gas = createGasSandbox();
      let failBackend = true;
      const toasts = [];
      const env = createClientEnv({
        url: c.url,
        lang: c.lang,
        fetchImpl: (url, opts) => {
          if (failBackend) {
            return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
          }
          if (opts && opts.method === 'POST') {
            const res = gas.post(JSON.parse(opts.body));
            return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
          }
          const u = new URL(url);
          const res = gas.get(Object.fromEntries(u.searchParams.entries()));
          return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
        },
      });
      const toastContainer = env.document.createElement('div');
      toastContainer.id = 'fa-toast-container';
      const origAppendToast = toastContainer.appendChild.bind(toastContainer);
      toastContainer.appendChild = (item) => {
        toasts.push({ msg: item.textContent, className: item.className });
        return origAppendToast(item);
      };
      env.document.body.appendChild(toastContainer);

      // Direct createOpenChallenge returns error and writes zero localOnly storage entries
      const directRes = await env.FootyUI.createOpenChallenge({
        creatorName: 'Alex',
        gameId: 'top_transfers',
        puzzleNum: 97,
      });
      assert.strictEqual(directRes.status, 'error');
      assert.ok(directRes.message.includes(c.expectedErr));
      assert.strictEqual(env.localStorageStore.fa_open_challenges_v1, undefined);
      assert.strictEqual(env.FootyUI.getActiveOpenChallenge('top_transfers', 97), null);
      assert.strictEqual(Object.keys(env.sessionStorageStore).length, 0);

      // Modal flow: submit while backend returns 500 -> inline alert, no copy, name preserved, retry enabled
      env.FootyUI.openOpenChallengeModal({ mode: 'create' });
      const form = env.document.getElementById('fa-oc-create-form');
      const nameInput = env.document.getElementById('fa-oc-name-input');
      const errEl = env.document.getElementById('fa-oc-form-error');
      const submitBtn = env.document.getElementById('fa-oc-submit-create-btn');

      nameInput.value = 'Alex';
      await form.onsubmit({ preventDefault() {} });

      assert.ok(!errEl.classList.contains('hidden'), `${c.lang}: inline alert must be visible`);
      assert.strictEqual(errEl.getAttribute('role'), 'alert');
      assert.ok(
        errEl.textContent.includes(c.expectedErr),
        `${c.lang}: expected localized error message, got: ${errEl.textContent}`
      );
      assert.strictEqual(env.clipboardWrites.length, 0, 'Must NOT copy dead link on failure');
      assert.strictEqual(toasts.length, 0, 'Must NOT show copy success toast on failure');
      assert.strictEqual(nameInput.value, 'Alex', 'Entered display name must remain intact');
      assert.strictEqual(submitBtn.disabled, false, 'Submit button must be re-enabled for retry');
      assert.ok(
        submitBtn.innerHTML.includes(c.expectedRetry),
        `${c.lang}: submit button should show retry CTA (${c.expectedRetry})`
      );
      assert.strictEqual(env.localStorageStore.fa_open_challenges_v1, undefined);

      // Retry after backend recovers -> creates challenge, copies link, opens dashboard
      failBackend = false;
      await form.onsubmit({ preventDefault() {} });
      assert.strictEqual(env.clipboardWrites.length, 1);
      assert.match(env.clipboardWrites[0], /\?oc=oc_[a-z0-9]{8}$/);
      assert.ok(env.document.getElementById('fa-oc-share-url-input'));
      const cached = JSON.parse(env.localStorageStore.fa_open_challenges_v1 || '{}');
      const ids = Object.keys(cached);
      assert.strictEqual(ids.length, 1);
      assert.ok(!cached[ids[0]].localOnly, 'Created challenge must not be localOnly');
    }
  });

  await test('Client UI: fetchOpenChallenge distinguishes networkError/error from not_found and Refresh shows localized failure toast (EN & ES)', async () => {
    const cases = [
      {
        lang: 'en',
        url: 'https://playmaker.best/games/top_transfers_p97.html',
        cachedToast: "Couldn't refresh live rankings. Showing last saved standings.",
        uncachedToast: "Couldn't refresh live rankings right now. Please try again.",
        updatedToast: 'Updated just now',
      },
      {
        lang: 'es',
        url: 'https://playmaker.best/es/games/top_transfers_p97.html',
        cachedToast:
          'No se pudo actualizar la clasificación en vivo. Mostrando los últimos resultados guardados.',
        uncachedToast:
          'No se pudo actualizar la clasificación en vivo ahora mismo. Inténtalo de nuevo.',
        updatedToast: 'Actualizado ahora',
      },
    ];

    for (const c of cases) {
      const gas = createGasSandbox();
      const created = gas.post({
        type: 'create_open_challenge',
        creatorName: 'HostAlex',
        participantId: 'p_host_1',
        gameId: 'top_transfers',
        puzzleNum: 97,
        initialEntry: {
          score: 9,
          maxScore: 10,
          lives: 4,
          outcome: 'partial',
          solveTimeSec: 70,
        },
      });
      const ocId = created.challenge.id;

      let mode = 'ok';
      const toasts = [];
      const env = createClientEnv({
        url: `${c.url}?oc=${ocId}`,
        lang: c.lang,
        fetchImpl: (url, opts) => {
          if (mode === 'offline') return Promise.reject(new Error('offline'));
          if (mode === '500') {
            return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
          }
          if (opts && opts.method === 'POST') {
            const res = gas.post(JSON.parse(opts.body));
            return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
          }
          const u = new URL(url);
          const res = gas.get(Object.fromEntries(u.searchParams.entries()));
          return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
        },
      });
      await new Promise((r) => setImmediate(r));
      const toastContainer = env.document.createElement('div');
      toastContainer.id = 'fa-toast-container';
      const origAppendToast = toastContainer.appendChild.bind(toastContainer);
      toastContainer.appendChild = (item) => {
        toasts.push({ msg: item.textContent, className: item.className });
        return origAppendToast(item);
      };
      env.document.body.appendChild(toastContainer);

      // Open dashboard with cached challenge
      env.FootyUI.openOpenChallengeModal({ mode: 'dashboard' });

      // 1. Fresh refresh -> toasts "Updated just now"
      await env.document.getElementById('fa-oc-refresh-btn').onclick();
      assert.strictEqual(toasts[toasts.length - 1].msg, c.updatedToast);

      // 2. Offline refresh with cached entry -> fetchOpenChallenge sets networkError + fromCache,
      //    dashboard keeps rows, resets button, toasts cached error instead of "Updated just now"
      mode = 'offline';
      const cachedFetch = await env.FootyUI.fetchOpenChallenge(ocId);
      assert.strictEqual(cachedFetch.status, 'success');
      assert.strictEqual(cachedFetch.fromCache, true);
      assert.strictEqual(cachedFetch.networkError, true);

      const refreshBtn = env.document.getElementById('fa-oc-refresh-btn');
      await refreshBtn.onclick();
      assert.strictEqual(refreshBtn.disabled, false);
      assert.strictEqual(toasts[toasts.length - 1].msg, c.cachedToast);
      assert.ok(toasts[toasts.length - 1].className.includes('fa-toast-error'));
      assert.ok(
        env.document.getElementById('fa-oc-card').innerHTML.includes('HostAlex'),
        'Previously loaded leaderboard rows must stay visible'
      );

      // 3. Uncached HTTP 500 -> fetchOpenChallenge returns status: 'error' (distinct from 'not_found')
      delete env.localStorageStore.fa_open_challenges_v1;
      mode = '500';
      const errFetch = await env.FootyUI.fetchOpenChallenge(ocId);
      assert.strictEqual(errFetch.status, 'error');
      assert.strictEqual(errFetch.networkError, true);

      await refreshBtn.onclick();
      assert.strictEqual(refreshBtn.disabled, false);
      assert.strictEqual(toasts[toasts.length - 1].msg, c.uncachedToast);
      assert.ok(toasts[toasts.length - 1].className.includes('fa-toast-error'));

      // 4. Genuine not_found from backend stays status: 'not_found'
      mode = 'ok';
      const nfFetch = await env.FootyUI.fetchOpenChallenge('oc_missing9');
      assert.strictEqual(nfFetch.status, 'not_found');
    }
  });

  await test('Client UI: submitOpenChallengeEntry returns synced: false on POST failure and modal surfaces warning toast', async () => {
    const gas = createGasSandbox();
    const created = gas.post({
      type: 'create_open_challenge',
      creatorName: 'HostAlex',
      participantId: 'p_host_1',
      gameId: 'top_transfers',
      puzzleNum: 97,
    });
    const ocId = created.challenge.id;
    let failSubmit = false;
    const toasts = [];

    const env = createClientEnv({
      url: `https://playmaker.best/games/top_transfers_p97.html?oc=${ocId}`,
      fetchImpl: (url, opts) => {
        if (opts && opts.method === 'POST') {
          const parsed = JSON.parse(opts.body);
          if (failSubmit && parsed.type === 'submit_open_challenge_entry') {
            return Promise.reject(new Error('network down'));
          }
          const res = gas.post(parsed);
          return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
        }
        const u = new URL(url);
        const res = gas.get(Object.fromEntries(u.searchParams.entries()));
        return Promise.resolve({ ok: true, json: () => Promise.resolve(res) });
      },
    });
    await new Promise((r) => setImmediate(r));
    env.FootyUI.toast = (msg, type) => toasts.push({ msg, type });

    env.document.getElementById('fa-oc-join-name-input').value = 'OfflinePlayer';
    await env.document.getElementById('fa-oc-join-form').onsubmit({ preventDefault() {} });

    failSubmit = true;
    const directSub = await env.FootyUI.submitOpenChallengeEntry(ocId, {
      score: 8,
      maxScore: 10,
      lives: 3,
      won: false,
      isPartial: true,
    });
    assert.strictEqual(directSub.status, 'success');
    assert.strictEqual(directSub.synced, false);
    assert.strictEqual(directSub.localFallback, true);

    // Reset joined submitted flag to test FootyModal warning toast path
    const joinedKey = `fa_oc_joined_${ocId}`;
    const joined = JSON.parse(env.localStorageStore[joinedKey]);
    joined.submitted = false;
    env.localStorageStore[joinedKey] = JSON.stringify(joined);
    const cache = JSON.parse(env.localStorageStore.fa_open_challenges_v1);
    cache[ocId].entries = [];
    env.localStorageStore.fa_open_challenges_v1 = JSON.stringify(cache);
    env.FootyUI.getActiveOpenChallenge('top_transfers', 97).entries = [];

    const modal = new env.FootyUI.FootyModal({
      modalId: 'result-modal',
      iconId: 'modal-icon',
      titleId: 'modal-title',
      messageId: 'modal-message',
      scoreId: 'modal-score',
      streakId: 'modal-streak',
    });
    modal.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 10,
      maxScore: 10,
      lives: 5,
      solveTimeSec: 50,
    });
    await new Promise((r) => setImmediate(r));
    assert.ok(
      toasts.some(
        (t) => t.msg.includes("couldn't sync to the live leaderboard") && t.type === 'error'
      ),
      'End-game modal must surface non-blocking warning toast when score fails to sync'
    );
  });

  console.log(`\n✓ All ${passed} Open Challenge tests passed!`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
