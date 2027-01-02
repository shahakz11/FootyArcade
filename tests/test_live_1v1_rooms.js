/**
 * Unit tests for Live 1v1 Rooms:
 *  - Apps Script backend (google-apps-script.js)
 *  - Client runtime (games/footy-pass-and-play.js & games/footy-engine-kit.js)
 *  - Play modifier hub pages (EN & ES)
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const GAS_SRC = fs.readFileSync(path.join(ROOT, 'google-apps-script.js'), 'utf8');
const PNP_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-pass-and-play.js'), 'utf8');
const KIT_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-engine-kit.js'), 'utf8');

// ── GAS Sandbox Harness ───────────────────────────────────────────────────────
function createGasSandbox(opts = {}) {
  const cacheStore = new Map();
  const cacheTtls = new Map();
  let lockFailAfter = Number.isInteger(opts.lockFailAfter) ? opts.lockFailAfter : -1;
  let lockShouldFail = Boolean(opts.lockShouldFail);
  let lockAcquires = 0;
  let lockReleases = 0;

  const mockCache = {
    get(k) {
      return cacheStore.has(k) ? cacheStore.get(k) : null;
    },
    put(k, v, ttl) {
      cacheStore.set(k, String(v));
      cacheTtls.set(k, ttl);
    },
    remove(k) {
      cacheStore.delete(k);
    },
  };

  const mockLock = {
    tryLock() {
      if (lockShouldFail || (lockFailAfter >= 0 && lockAcquires >= lockFailAfter)) return false;
      lockAcquires += 1;
      return true;
    },
    releaseLock() {
      lockReleases += 1;
    },
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    CacheService: {
      getScriptCache: () => mockCache,
    },
    LockService: {
      getScriptLock: () => mockLock,
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput(text) {
        return {
          _text: text,
          setMimeType() {
            return this;
          },
          getContent() {
            return this._text;
          },
        };
      },
    },
    Utilities: {
      computeDigest(alg, input) {
        const str = String(input || '');
        const out = [];
        for (let i = 0; i < 16; i += 1) {
          out.push((str.charCodeAt(i % Math.max(1, str.length)) + i * 31) % 127);
        }
        return out;
      },
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
    },
    Logger: { log() {} },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: () => null,
        setProperty: () => {},
      }),
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(GAS_SRC, sandbox, { filename: 'google-apps-script.js' });

  const post = (payload) => {
    const out = sandbox.doPost({
      postData: { contents: JSON.stringify(payload) },
    });
    return JSON.parse(out.getContent());
  };

  const get = (parameter) => {
    const out = sandbox.doGet({ parameter });
    return JSON.parse(out.getContent());
  };

  return {
    sandbox,
    post,
    get,
    cacheStore,
    cacheTtls,
    setLockShouldFail(val) {
      lockShouldFail = Boolean(val);
    },
    getLockStats: () => ({ lockAcquires, lockReleases }),
  };
}

// ── Client DOM Harness ────────────────────────────────────────────────────────
function createFakeElement(tag) {
  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    id: '',
    className: '',
    textContent: '',
    innerHTML: '',
    value: '',
    type: '',
    disabled: false,
    hidden: false,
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
      (this.listeners.click || []).forEach((fn) => fn({ target: this, preventDefault() {} }));
    },
    focus() {},
    querySelector(sel) {
      if (sel.startsWith('#')) return findById(this, sel.slice(1));
      return null;
    },
    querySelectorAll() {
      return [];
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

function createClientSandbox({ fetchImpl, search = '', pathname = '/games/top_transfers.html' }) {
  const head = createFakeElement('head');
  const body = createFakeElement('body');
  const main = createFakeElement('main');
  const guessPanel = createFakeElement('div');
  guessPanel.id = 'fa-guess-panel';
  const guessInput = createFakeElement('input');
  guessInput.id = 'guess-input';
  const submitBtn = createFakeElement('button');
  submitBtn.id = 'submit-btn';
  const hintBtn = createFakeElement('button');
  hintBtn.id = 'hint-btn';
  const skipClueBtn = createFakeElement('button');
  skipClueBtn.id = 'skip-clue-btn';
  const skipStepBtn = createFakeElement('button');
  skipStepBtn.id = 'skip-step-btn';
  const skipBtn = createFakeElement('button');
  skipBtn.id = 'skip-btn';
  const pnpBtn = createFakeElement('button');
  pnpBtn.id = 'pnp-trigger-btn';
  guessPanel.appendChild(guessInput);
  guessPanel.appendChild(submitBtn);
  main.appendChild(guessPanel);
  main.appendChild(hintBtn);
  main.appendChild(skipClueBtn);
  main.appendChild(skipStepBtn);
  main.appendChild(skipBtn);
  body.appendChild(pnpBtn);
  body.appendChild(main);

  const storageMap = new Map();
  const localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
    _map: storageMap,
  };

  const docListeners = {};
  const scheduledTimeouts = [];
  let nextTimerId = 1;
  let visibilityState = 'visible';

  const document = {
    head,
    body,
    documentElement: { lang: 'en' },
    get visibilityState() {
      return visibilityState;
    },
    createElement: (tag) => createFakeElement(tag),
    getElementById: (id) => findById(body, id) || findById(head, id),
    querySelector: (sel) => {
      if (sel === 'main') return main;
      if (sel.startsWith('#')) return findById(body, sel.slice(1));
      return null;
    },
    querySelectorAll: (sel) => {
      const s = String(sel || '');
      const matched = [];
      for (const btn of [hintBtn, skipClueBtn, skipStepBtn, skipBtn]) {
        if (s.includes(`#${btn.id}`)) matched.push(btn);
      }
      return matched;
    },
    addEventListener(evt, fn) {
      if (!docListeners[evt]) docListeners[evt] = [];
      docListeners[evt].push(fn);
    },
    removeEventListener(evt, fn) {
      if (!docListeners[evt]) return;
      docListeners[evt] = docListeners[evt].filter((f) => f !== fn);
    },
  };

  const locationObj = {
    origin: 'https://playmaker.best',
    pathname,
    search,
    href: `https://playmaker.best${pathname}${search}`,
  };

  const historyObj = {
    replaceState(_state, _title, url) {
      const parsed = new URL(url, 'https://playmaker.best');
      locationObj.pathname = parsed.pathname;
      locationObj.search = parsed.search;
      locationObj.href = parsed.toString();
    },
  };

  const toasts = [];
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Promise,
    Set,
    Map,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    document,
    location: locationObj,
    history: historyObj,
    localStorage,
    fetch: fetchImpl,
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      scheduledTimeouts.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout(id) {
      const t = scheduledTimeouts.find((x) => x.id === id);
      if (t) t.cleared = true;
    },
    setInterval: () => 999,
    clearInterval: () => {},
    FootyUI: {
      toast(msg) {
        toasts.push(msg);
      },
      playSfx() {},
      track() {},
      announce() {},
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(PNP_SRC, sandbox, { filename: 'games/footy-pass-and-play.js' });
  vm.runInContext(KIT_SRC, sandbox, { filename: 'games/footy-engine-kit.js' });

  return {
    sandbox,
    document,
    localStorage,
    locationObj,
    guessPanel,
    guessInput,
    submitBtn,
    hintBtn,
    skipClueBtn,
    skipStepBtn,
    skipBtn,
    toasts,
    scheduledTimeouts,
    setVisibility(state) {
      visibilityState = state;
      (docListeners.visibilitychange || []).forEach((fn) => fn());
    },
  };
}

// ── Test Runner ───────────────────────────────────────────────────────────────
const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

// 1. GAS backend tests
test('GAS: OPEN_CHALLENGE_RATE_LIMITS registers all 5 Live 1v1 Room actions', () => {
  const { sandbox } = createGasSandbox();
  const limits = vm.runInContext('OPEN_CHALLENGE_RATE_LIMITS', sandbox);
  for (const action of [
    'create_live_room',
    'join_live_room',
    'submit_live_turn',
    'rematch_live_room',
    'get_live_room',
  ]) {
    assert.ok(limits[action], `Missing rate limit for ${action}`);
    assert.ok(limits[action].participantMaxPerMin > 0 && limits[action].globalMaxPerMin > 0);
  }
});

test('GAS: create_live_room stores room in CacheService with 7200s TTL and sanitizes participantId', () => {
  const { post, cacheTtls, getLockStats } = createGasSandbox();
  const res = post({
    type: 'create_live_room',
    participantId: 'oc_host_123456',
    playerName: 'MessiFan',
    gameId: 'top_transfers',
    livesPerPlayer: 5,
    shotClockSeconds: 30,
    puzzleNum: 42,
    puzzleLabel: 'Daily Puzzle #42',
  });
  assert.strictEqual(res.status, 'success');
  assert.ok(res.room);
  assert.match(res.room.code, /^[A-Z2-9]{6}$/);
  assert.strictEqual(res.room.status, 'waiting');
  assert.strictEqual(res.room.turnVersion, 0);
  assert.strictEqual(res.room.seatIndex, 0);
  assert.strictEqual(res.room.players[0].name, 'MessiFan');
  assert.strictEqual(res.room.players[0].participantId, undefined);
  assert.strictEqual(cacheTtls.get(`live_room_v1_${res.room.code}`), 7200);
  assert.ok(getLockStats().lockAcquires >= 1);
  assert.strictEqual(getLockStats().lockAcquires, getLockStats().lockReleases);
});

test('GAS: join_live_room activates room, allows idempotent rejoin, rejects 3rd player', () => {
  const { post, get } = createGasSandbox();
  const created = post({
    type: 'create_live_room',
    participantId: 'oc_p1_aaaa',
    playerName: 'Host',
    gameId: 'top_transfers',
  });
  const code = created.room.code;

  const joined = post({
    type: 'join_live_room',
    code,
    participantId: 'oc_p2_bbbb',
    playerName: 'Challenger',
  });
  assert.strictEqual(joined.status, 'success');
  assert.strictEqual(joined.room.status, 'active');
  assert.strictEqual(joined.room.seatIndex, 1);
  assert.strictEqual(joined.room.turnVersion, 1);
  assert.strictEqual(joined.room.players.length, 2);

  // Idempotent rejoin by P1
  const rejoinP1 = post({
    type: 'join_live_room',
    code,
    participantId: 'oc_p1_aaaa',
    playerName: 'Host',
  });
  assert.strictEqual(rejoinP1.status, 'success');
  assert.strictEqual(rejoinP1.room.seatIndex, 0);

  // 3rd player rejected
  const third = post({
    type: 'join_live_room',
    code,
    participantId: 'oc_p3_cccc',
    playerName: 'Intruder',
  });
  assert.strictEqual(third.status, 'error');
  assert.strictEqual(third.code, 'room_full');

  // get_live_room returns sanitized snapshot
  const fetched = get({ action: 'get_live_room', code, participantId: 'oc_p2_bbbb' });
  assert.strictEqual(fetched.status, 'success');
  assert.strictEqual(fetched.room.seatIndex, 1);
  assert.strictEqual(fetched.room.players[0].participantId, undefined);
});

test('GAS: submit_live_turn enforces monotonic turnVersion & rejects stale/out-of-turn guesses without corruption', () => {
  const { post } = createGasSandbox();
  const created = post({
    type: 'create_live_room',
    participantId: 'oc_p1_1111',
    playerName: 'P1',
    gameId: 'top_transfers',
    livesPerPlayer: 3,
  });
  const code = created.room.code;
  post({
    type: 'join_live_room',
    code,
    participantId: 'oc_p2_2222',
    playerName: 'P2',
  });

  // Out-of-turn guess by P2 when activeIndex is 0
  const outOfTurn = post({
    type: 'submit_live_turn',
    code,
    participantId: 'oc_p2_2222',
    expectedTurnVersion: 1,
    kind: 'guess',
    isCorrect: true,
    points: 1,
    slotIds: ['0'],
    guessText: 'Neymar',
  });
  assert.strictEqual(outOfTurn.status, 'conflict');
  assert.strictEqual(outOfTurn.code, 'turn_conflict');
  assert.strictEqual(outOfTurn.room.turnVersion, 1);
  assert.deepStrictEqual(outOfTurn.room.slotOwners, {});

  // Valid turn by P1
  const turn1 = post({
    type: 'submit_live_turn',
    code,
    participantId: 'oc_p1_1111',
    expectedTurnVersion: 1,
    kind: 'guess',
    isCorrect: true,
    points: 1,
    slotIds: ['0'],
    guessText: 'Neymar',
  });
  assert.strictEqual(turn1.status, 'success');
  assert.strictEqual(turn1.room.turnVersion, 2);
  assert.strictEqual(turn1.room.activeIndex, 1);
  assert.strictEqual(turn1.room.players[0].score, 1);
  assert.strictEqual(turn1.room.slotOwners['0'].index, 0);

  // Stale turnVersion conflict by P2
  const stale = post({
    type: 'submit_live_turn',
    code,
    participantId: 'oc_p2_2222',
    expectedTurnVersion: 1,
    kind: 'guess',
    isCorrect: true,
    points: 1,
    slotIds: ['1'],
    guessText: 'Mbappe',
  });
  assert.strictEqual(stale.status, 'conflict');
  assert.strictEqual(stale.code, 'turn_conflict');
  assert.strictEqual(stale.room.turnVersion, 2);
  assert.strictEqual(stale.room.players[1].score, 0);
  assert.strictEqual(stale.room.slotOwners['1'], undefined);

  // Valid wrong guess by P2 deducts life and flips back to P1
  const turn2 = post({
    type: 'submit_live_turn',
    code,
    participantId: 'oc_p2_2222',
    expectedTurnVersion: 2,
    kind: 'guess',
    isCorrect: false,
    points: 0,
    slotIds: [],
    guessText: 'Wrong Player',
  });
  assert.strictEqual(turn2.status, 'success');
  assert.strictEqual(turn2.room.turnVersion, 3);
  assert.strictEqual(turn2.room.activeIndex, 0);
  assert.strictEqual(turn2.room.players[1].lives, 2);
});

test('GAS: match end updates series & rematch_live_room resets board and flips startingIndex', () => {
  const { post } = createGasSandbox();
  const created = post({
    type: 'create_live_room',
    participantId: 'oc_p1_9999',
    playerName: 'P1',
    gameId: 'top_transfers',
  });
  const code = created.room.code;
  post({ type: 'join_live_room', code, participantId: 'oc_p2_8888', playerName: 'P2' });

  const endRes = post({
    type: 'submit_live_turn',
    code,
    participantId: 'oc_p1_9999',
    expectedTurnVersion: 1,
    kind: 'guess',
    isCorrect: true,
    points: 3,
    slotIds: ['0', '1', '2'],
    guessText: 'Final',
    boardExhausted: true,
  });
  assert.strictEqual(endRes.status, 'success');
  assert.strictEqual(endRes.room.status, 'ended');
  assert.strictEqual(endRes.room.series.p1Wins, 1);

  const rematchRes = post({
    type: 'rematch_live_room',
    code,
    participantId: 'oc_p2_8888',
    expectedTurnVersion: endRes.room.turnVersion,
    puzzleNum: 43,
    puzzleLabel: 'Daily Puzzle #43',
  });
  assert.strictEqual(rematchRes.status, 'success');
  assert.strictEqual(rematchRes.room.status, 'active');
  assert.strictEqual(rematchRes.room.roundNumber, 2);
  assert.strictEqual(rematchRes.room.startingIndex, 1);
  assert.strictEqual(rematchRes.room.activeIndex, 1);
  assert.strictEqual(rematchRes.room.players[0].score, 0);
  assert.deepStrictEqual(rematchRes.room.slotOwners, {});
});

test('GAS: rematch_live_room rejects active mid-game room with match_not_ended conflict', () => {
  const { post, get } = createGasSandbox();
  const created = post({
    type: 'create_live_room',
    participantId: 'oc_p1_guard',
    playerName: 'Host',
    gameId: 'top_transfers',
  });
  const code = created.room.code;
  const joined = post({
    type: 'join_live_room',
    code,
    participantId: 'oc_p2_guard',
    playerName: 'Guest',
  });
  assert.strictEqual(joined.room.status, 'active');

  const turn1 = post({
    type: 'submit_live_turn',
    code,
    participantId: 'oc_p1_guard',
    expectedTurnVersion: joined.room.turnVersion,
    kind: 'guess',
    isCorrect: true,
    points: 2,
    slotIds: ['0', '1'],
    guessText: 'Messi',
  });
  assert.strictEqual(turn1.status, 'success');
  assert.strictEqual(turn1.room.status, 'active');

  const midGameRematch = post({
    type: 'rematch_live_room',
    code,
    participantId: 'oc_p2_guard',
    expectedTurnVersion: turn1.room.turnVersion,
    puzzleNum: 99,
    puzzleLabel: 'Daily Puzzle #99',
  });
  assert.strictEqual(midGameRematch.status, 'conflict');
  assert.strictEqual(midGameRematch.code, 'match_not_ended');
  assert.ok(midGameRematch.room, 'Conflict response must include sanitized room snapshot');
  assert.strictEqual(midGameRematch.room.status, 'active');
  assert.strictEqual(midGameRematch.room.roundNumber, 1);
  assert.strictEqual(midGameRematch.room.players[0].score, 2);

  // Verify room in cache remained untouched
  const after = get({ action: 'get_live_room', code, participantId: 'oc_p1_guard' });
  assert.strictEqual(after.room.roundNumber, 1);
  assert.strictEqual(after.room.turnVersion, turn1.room.turnVersion);
  assert.strictEqual(after.room.players[0].score, 2);
});

test('GAS: LockService contention returns lock_timeout cleanly', () => {
  // Allow 1st lock (rate limit check), fail 2nd lock (withLiveRoomLock_)
  const { post } = createGasSandbox({ lockFailAfter: 1 });
  const res = post({
    type: 'create_live_room',
    participantId: 'oc_p1_lock',
    playerName: 'Host',
    gameId: 'top_transfers',
  });
  assert.strictEqual(res.status, 'error');
  assert.strictEqual(res.code, 'lock_timeout');
});

// 2. Client runtime tests
test('Client: createLiveRoom -> waiting lobby -> poll opponent join -> active match with turn locking & solo storage preserved', async () => {
  const gas = createGasSandbox();
  let lastFetchCount = 0;

  const fetchImpl = async (url, init = {}) => {
    lastFetchCount += 1;
    if ((init.method || 'GET').toUpperCase() === 'POST') {
      const payload = JSON.parse(init.body);
      const data = gas.post(payload);
      return { ok: true, status: 200, json: async () => data };
    }
    const parsed = new URL(url);
    const params = {};
    parsed.searchParams.forEach((v, k) => {
      params[k] = v;
    });
    const data = gas.get(params);
    return { ok: true, status: 200, json: async () => data };
  };

  const env = createClientSandbox({ fetchImpl });
  // Seed solo streak key to prove Live 1v1 never touches it
  env.localStorage.setItem('footy_daily_top_transfers_streak', '17');

  const adapter = {
    gameId: 'top_transfers',
    initialLives: 5,
    getPuzzleNum: () => 55,
    resetBoardForMatch() {},
    tagSlot() {},
    revealAllRemaining() {},
    exitToSolo() {},
  };
  env.sandbox.FootyEngineKit.bindPassAndPlay(adapter);
  // Ensure activeAdapter is bound via openSetup or direct start
  env.sandbox.FootyPassAndPlay.openSetup(adapter, { initialTab: 'live' });
  const createRes = await env.sandbox.FootyPassAndPlay.createLiveRoom({
    playerName: 'Alex',
    livesPerPlayer: 5,
    shotClockSeconds: 30,
  });

  assert.strictEqual(createRes.ok, true);
  const code = createRes.room.code;
  assert.ok(env.document.getElementById('fa-pnp-live-lobby-modal'), 'Waiting lobby should be open');
  assert.ok(env.locationObj.search.includes(`room=${code}`), 'URL should include ?room=CODE');

  // Opponent joins on backend
  gas.post({
    type: 'join_live_room',
    code,
    participantId: 'oc_remote_opponent',
    playerName: 'Sam',
  });

  // Poll detects opponent join
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();
  assert.strictEqual(
    env.document.getElementById('fa-pnp-live-lobby-modal'),
    null,
    'Waiting lobby should close once opponent joins'
  );
  assert.strictEqual(env.sandbox.FootyPassAndPlay.isActive(), true);
  assert.strictEqual(env.sandbox.FootyPassAndPlay.isLocalPlayersTurn(), true);
  assert.strictEqual(env.guessInput.disabled, false);

  // Local player submits a correct guess -> turn flips to opponent -> inputs lock
  env.sandbox.FootyPassAndPlay.onGuessResult({
    isCorrect: true,
    points: 1,
    slotId: 0,
    guess: 'Neymar',
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(env.sandbox.FootyPassAndPlay.isLocalPlayersTurn(), false);
  assert.strictEqual(env.guessInput.disabled, true);
  assert.strictEqual(env.submitBtn.disabled, true);
  assert.strictEqual(env.hintBtn.disabled, true);

  // Verify solo streak untouched
  assert.strictEqual(env.localStorage.getItem('footy_daily_top_transfers_streak'), '17');
  assert.ok(lastFetchCount >= 3);

  env.sandbox.FootyPassAndPlay.stopLivePolling();
});

test('Client: polling pauses when tab is hidden and backs off on HTTP 429', async () => {
  let getCalls = 0;
  let return429 = false;

  const fetchImpl = async (url, init = {}) => {
    if ((init.method || 'GET').toUpperCase() === 'POST') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: 'success',
          room: {
            code: 'K7M4PX',
            gameId: 'top_transfers',
            status: 'waiting',
            livesPerPlayer: 5,
            shotClockSeconds: 30,
            turnVersion: 0,
            activeIndex: 0,
            startingIndex: 0,
            roundNumber: 1,
            seatIndex: 0,
            players: [{ index: 0, name: 'Host', score: 0, lives: 5, maxLives: 5, hintsUsed: 0 }],
            slotOwners: {},
            moves: [],
            series: { p1Wins: 0, p2Wins: 0, draws: 0 },
          },
        }),
      };
    }
    getCalls += 1;
    if (return429) {
      return { ok: false, status: 429, json: async () => ({ status: 'error' }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        status: 'success',
        room: {
          code: 'K7M4PX',
          gameId: 'top_transfers',
          status: 'waiting',
          turnVersion: 0,
          seatIndex: 0,
          players: [{ index: 0, name: 'Host', score: 0, lives: 5, maxLives: 5, hintsUsed: 0 }],
          slotOwners: {},
          moves: [],
        },
      }),
    };
  };

  const env = createClientSandbox({ fetchImpl });
  const adapter = {
    gameId: 'top_transfers',
    initialLives: 5,
    getPuzzleNum: () => 1,
    resetBoardForMatch() {},
  };
  env.sandbox.FootyPassAndPlay.openSetup(adapter, { initialTab: 'live' });
  await env.sandbox.FootyPassAndPlay.createLiveRoom({ playerName: 'Host' });

  // First scheduled poll should be 2000ms
  const firstPoll = env.scheduledTimeouts.filter((t) => !t.cleared && t.ms === 2000);
  assert.ok(firstPoll.length >= 1, 'Initial poll should be scheduled at 2000ms');

  // Hide tab -> polling skips
  env.setVisibility('hidden');
  const beforeHidden = getCalls;
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();
  assert.strictEqual(getCalls, beforeHidden, 'Polling should pause while tab is hidden');

  // Trigger 429 then show tab -> visibilitychange triggers immediate poll -> backoff increases to 4000ms
  return429 = true;
  env.setVisibility('visible');
  await new Promise((r) => setTimeout(r, 15));
  assert.strictEqual(env.sandbox.FootyPassAndPlay.getLiveRoomState().pollBackoffMs, 4000);

  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();
  assert.strictEqual(env.sandbox.FootyPassAndPlay.getLiveRoomState().pollBackoffMs, 8000);

  env.sandbox.FootyPassAndPlay.stopLivePolling();
});

test('Client: initiator rematch dismisses result modal, restores guess panel, and resets board cleanly', async () => {
  const gas = createGasSandbox();
  const fetchImpl = async (url, init = {}) => {
    if ((init.method || 'GET').toUpperCase() === 'POST') {
      const data = gas.post(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => data };
    }
    const params = {};
    new URL(url).searchParams.forEach((v, k) => {
      params[k] = v;
    });
    const data = gas.get(params);
    return { ok: true, status: 200, json: async () => data };
  };

  const env = createClientSandbox({ fetchImpl });
  const resetCalls = [];
  const adapter = {
    gameId: 'top_transfers',
    initialLives: 5,
    getPuzzleNum: () => 55,
    resetBoardForMatch(_data, opts) {
      resetCalls.push(opts || {});
    },
    tagSlot() {},
    revealAllRemaining() {},
    exitToSolo() {},
  };

  env.sandbox.FootyPassAndPlay.openSetup(adapter, { initialTab: 'live' });
  const createRes = await env.sandbox.FootyPassAndPlay.createLiveRoom({
    playerName: 'Alex',
    livesPerPlayer: 5,
    shotClockSeconds: 30,
  });
  const code = createRes.room.code;

  gas.post({
    type: 'join_live_room',
    code,
    participantId: 'oc_p2_rematch_init',
    playerName: 'Sam',
  });
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();
  resetCalls.length = 0;

  // End round 1
  env.sandbox.FootyPassAndPlay.onGuessResult({
    isCorrect: true,
    points: 3,
    slotId: 0,
    guess: 'Neymar',
    boardExhausted: true,
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(env.document.getElementById('fa-pnp-result-modal'), 'Result modal should be open');
  assert.strictEqual(
    env.guessPanel.style.display,
    'none',
    'Guess panel should be hidden on match end'
  );
  assert.strictEqual(env.sandbox.FootyPassAndPlay.getState().roundNumber, 1);
  assert.strictEqual(env.sandbox.FootyPassAndPlay.getState().ended, true);

  // Trigger rematch as initiator
  await env.sandbox.FootyPassAndPlay.rematch();
  assert.strictEqual(
    env.document.getElementById('fa-pnp-result-modal'),
    null,
    'Result modal must be dismissed after initiator rematch'
  );
  assert.notStrictEqual(
    env.guessPanel.style.display,
    'none',
    'Guess panel must be restored after initiator rematch'
  );
  assert.ok(
    resetCalls.some((c) => c.isRematch === true),
    'activeAdapter.resetBoardForMatch must be called with isRematch: true'
  );
  const st = env.sandbox.FootyPassAndPlay.getState();
  assert.strictEqual(st.roundNumber, 2);
  assert.strictEqual(st.ended, false);
  assert.strictEqual(st.startingIndex, 1);
  assert.strictEqual(st.players[0].score, 0);
  assert.strictEqual(st.players[1].score, 0);

  env.sandbox.FootyPassAndPlay.stopLivePolling();
});

test('Client: failed rematch preserves local matchState and shows error toast', async () => {
  const gas = createGasSandbox();
  let failRematch = false;
  const fetchImpl = async (url, init = {}) => {
    if ((init.method || 'GET').toUpperCase() === 'POST') {
      const payload = JSON.parse(init.body);
      if (failRematch && payload.type === 'rematch_live_room') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'error', code: 'lock_timeout', message: 'Busy' }),
        };
      }
      const data = gas.post(payload);
      return { ok: true, status: 200, json: async () => data };
    }
    const params = {};
    new URL(url).searchParams.forEach((v, k) => {
      params[k] = v;
    });
    const data = gas.get(params);
    return { ok: true, status: 200, json: async () => data };
  };

  const env = createClientSandbox({ fetchImpl });
  const adapter = {
    gameId: 'top_transfers',
    initialLives: 5,
    getPuzzleNum: () => 55,
    resetBoardForMatch() {},
    tagSlot() {},
    revealAllRemaining() {},
    exitToSolo() {},
  };

  env.sandbox.FootyPassAndPlay.openSetup(adapter, { initialTab: 'live' });
  const createRes = await env.sandbox.FootyPassAndPlay.createLiveRoom({ playerName: 'Alex' });
  const code = createRes.room.code;
  gas.post({
    type: 'join_live_room',
    code,
    participantId: 'oc_p2_rematch_fail',
    playerName: 'Sam',
  });
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();

  env.sandbox.FootyPassAndPlay.onGuessResult({
    isCorrect: true,
    points: 3,
    slotId: 0,
    guess: 'Neymar',
    boardExhausted: true,
  });
  await new Promise((r) => setTimeout(r, 20));
  const beforeState = env.sandbox.FootyPassAndPlay.getState();
  const toastsBefore = env.toasts.length;

  failRematch = true;
  await env.sandbox.FootyPassAndPlay.rematch();
  const afterState = env.sandbox.FootyPassAndPlay.getState();

  assert.strictEqual(
    afterState.roundNumber,
    beforeState.roundNumber,
    'roundNumber must be preserved'
  );
  assert.strictEqual(afterState.ended, true, 'ended flag must remain true');
  assert.strictEqual(afterState.players[0].score, 3, 'P1 score must be preserved');
  assert.deepStrictEqual(
    afterState.slotOwners,
    beforeState.slotOwners,
    'slotOwners must be preserved'
  );
  assert.ok(env.document.getElementById('fa-pnp-result-modal'), 'Result modal must remain open');
  assert.ok(env.toasts.length > toastsBefore, 'Error toast must be shown on failed rematch');

  env.sandbox.FootyPassAndPlay.stopLivePolling();
});

test('Client: simultaneous rematch turn_conflict syncs cleanly to round 2 without double-incrementing', async () => {
  const gas = createGasSandbox();
  const fetchImpl = async (url, init = {}) => {
    if ((init.method || 'GET').toUpperCase() === 'POST') {
      const data = gas.post(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => data };
    }
    const params = {};
    new URL(url).searchParams.forEach((v, k) => {
      params[k] = v;
    });
    const data = gas.get(params);
    return { ok: true, status: 200, json: async () => data };
  };

  const env = createClientSandbox({ fetchImpl });
  const resetCalls = [];
  const adapter = {
    gameId: 'top_transfers',
    initialLives: 5,
    getPuzzleNum: () => 55,
    resetBoardForMatch(_data, opts) {
      resetCalls.push(opts || {});
    },
    tagSlot() {},
    revealAllRemaining() {},
    exitToSolo() {},
  };

  env.sandbox.FootyPassAndPlay.openSetup(adapter, { initialTab: 'live' });
  const createRes = await env.sandbox.FootyPassAndPlay.createLiveRoom({ playerName: 'Alex' });
  const code = createRes.room.code;
  gas.post({
    type: 'join_live_room',
    code,
    participantId: 'oc_p2_simultaneous',
    playerName: 'Sam',
  });
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();

  env.sandbox.FootyPassAndPlay.onGuessResult({
    isCorrect: true,
    points: 3,
    slotId: 0,
    guess: 'Neymar',
    boardExhausted: true,
  });
  await new Promise((r) => setTimeout(r, 20));
  const endedTurnVersion = env.sandbox.FootyPassAndPlay.getLiveRoomState().turnVersion;
  resetCalls.length = 0;

  // Opponent clicks Rematch first on backend
  const oppRematch = gas.post({
    type: 'rematch_live_room',
    code,
    participantId: 'oc_p2_simultaneous',
    expectedTurnVersion: endedTurnVersion,
    puzzleNum: 56,
    puzzleLabel: 'Daily Puzzle #56',
  });
  assert.strictEqual(oppRematch.status, 'success');
  assert.strictEqual(oppRematch.room.roundNumber, 2);

  // Local player also clicks Rematch with stale expectedTurnVersion -> receives turn_conflict + round 2 room
  await env.sandbox.FootyPassAndPlay.rematch();
  const st = env.sandbox.FootyPassAndPlay.getState();
  assert.strictEqual(st.roundNumber, 2, 'Must sync cleanly to round 2 without double-incrementing');
  assert.strictEqual(st.ended, false);
  assert.strictEqual(env.document.getElementById('fa-pnp-result-modal'), null);
  assert.notStrictEqual(env.guessPanel.style.display, 'none');
  assert.ok(resetCalls.some((c) => c.isRematch === true));

  env.sandbox.FootyPassAndPlay.stopLivePolling();
});

test('Client: opponent ended-state polling starts at 4000ms, pauses on hide, stops on modal close/exit, resumes on reopen, and syncs rematch', async () => {
  const gas = createGasSandbox();
  let getCalls = 0;
  const fetchImpl = async (url, init = {}) => {
    if ((init.method || 'GET').toUpperCase() === 'POST') {
      const data = gas.post(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => data };
    }
    getCalls += 1;
    const params = {};
    new URL(url).searchParams.forEach((v, k) => {
      params[k] = v;
    });
    const data = gas.get(params);
    return { ok: true, status: 200, json: async () => data };
  };

  // Host creates room on backend
  const created = gas.post({
    type: 'create_live_room',
    participantId: 'oc_host_ended_poll',
    playerName: 'Alex',
    gameId: 'top_transfers',
  });
  const code = created.room.code;

  // Opponent joins via client
  const env = createClientSandbox({ fetchImpl });
  env.submitBtn.addEventListener('click', () => {
    env.sandbox.FootyPassAndPlay.onGuessResult({
      isCorrect: true,
      points: 3,
      slotId: 0,
      guess: env.guessInput.value || 'Neymar',
    });
  });
  const resetCalls = [];
  const adapter = {
    gameId: 'top_transfers',
    initialLives: 5,
    getPuzzleNum: () => 55,
    resetBoardForMatch(_data, opts) {
      resetCalls.push(opts || {});
    },
    tagSlot() {},
    revealAllRemaining() {},
    exitToSolo() {},
  };
  env.sandbox.FootyPassAndPlay.openSetup(adapter, { initialTab: 'live' });
  const joinRes = await env.sandbox.FootyPassAndPlay.joinLiveRoom(code, { playerName: 'Sam' });
  assert.strictEqual(joinRes.ok, true);
  resetCalls.length = 0;

  // Host finishes round 1 on backend
  const endRes = gas.post({
    type: 'submit_live_turn',
    code,
    participantId: 'oc_host_ended_poll',
    expectedTurnVersion: joinRes.room.turnVersion,
    kind: 'guess',
    isCorrect: true,
    points: 3,
    slotIds: ['0'],
    guessText: 'Neymar',
    boardExhausted: true,
  });
  assert.strictEqual(endRes.room.status, 'ended');

  // Opponent polls -> match ends -> result modal opens -> slow 4000ms ended-state poll scheduled
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();
  assert.ok(env.document.getElementById('fa-pnp-result-modal'), 'Result modal should be open');
  assert.strictEqual(env.sandbox.FootyPassAndPlay.getLiveRoomState().status, 'ended');
  const activeEndedPolls = env.scheduledTimeouts.filter((t) => !t.cleared && t.ms === 4000);
  assert.strictEqual(activeEndedPolls.length, 1, 'Should schedule slow 4000ms ended-state poll');

  // Tab hide clears timer and skips poll
  env.setVisibility('hidden');
  assert.strictEqual(
    env.scheduledTimeouts.filter((t) => !t.cleared && t.ms >= 2000).length,
    0,
    'Tab hide must clear ended-state poll timer'
  );
  const callsWhileHidden = getCalls;
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();
  assert.strictEqual(getCalls, callsWhileHidden, 'Polling must skip while tab is hidden');

  // Tab visible resumes ended-state polling
  env.setVisibility('visible');
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(getCalls > callsWhileHidden, 'Tab visible should trigger ended-state poll');
  assert.strictEqual(
    env.scheduledTimeouts.filter((t) => !t.cleared && t.ms === 4000).length,
    1,
    'Should reschedule 4000ms poll after visible'
  );

  // closeResultModal stops ended-state polling
  env.sandbox.FootyPassAndPlay.closeResultModal();
  assert.strictEqual(env.document.getElementById('fa-pnp-result-modal'), null);
  assert.strictEqual(
    env.scheduledTimeouts.filter((t) => !t.cleared && t.ms >= 2000).length,
    0,
    'closeResultModal must stop ended-state polling'
  );

  // reopenResultModal resumes ended-state polling at 4000ms
  env.sandbox.FootyPassAndPlay.reopenResultModal();
  assert.ok(env.document.getElementById('fa-pnp-result-modal'));
  assert.strictEqual(
    env.scheduledTimeouts.filter((t) => !t.cleared && t.ms === 4000).length,
    1,
    'reopenResultModal must resume 4000ms ended-state polling'
  );

  // Host triggers rematch on backend -> opponent poll transitions cleanly to round 2
  gas.post({
    type: 'rematch_live_room',
    code,
    participantId: 'oc_host_ended_poll',
    expectedTurnVersion: endRes.room.turnVersion,
    puzzleNum: 56,
    puzzleLabel: 'Daily Puzzle #56',
  });
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();
  assert.strictEqual(
    env.document.getElementById('fa-pnp-result-modal'),
    null,
    'Result modal must close when opponent polls rematch'
  );
  assert.notStrictEqual(env.guessPanel.style.display, 'none', 'Guess panel must be restored');
  assert.ok(
    resetCalls.some((c) => c.isRematch === true),
    'Board must reset for round 2'
  );
  assert.strictEqual(env.sandbox.FootyPassAndPlay.getState().roundNumber, 2);
  assert.strictEqual(
    env.sandbox.FootyPassAndPlay.isLocalPlayersTurn(),
    true,
    'Round 2 flips starter to seat 1 (opponent)'
  );

  // End round 2 and verify exitToSolo stops ended-state polling
  const round2TurnVersion = env.sandbox.FootyPassAndPlay.getLiveRoomState().turnVersion;
  gas.post({
    type: 'submit_live_turn',
    code,
    participantId: env.localStorage.getItem('fa_oc_participant_id'),
    expectedTurnVersion: round2TurnVersion,
    kind: 'guess',
    isCorrect: true,
    points: 2,
    slotIds: ['0'],
    guessText: 'Mbappe',
    boardExhausted: true,
  });
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();
  assert.strictEqual(env.sandbox.FootyPassAndPlay.getLiveRoomState().status, 'ended');
  env.sandbox.FootyPassAndPlay.exitToSolo();
  assert.strictEqual(
    env.scheduledTimeouts.filter((t) => !t.cleared && t.ms >= 2000).length,
    0,
    'exitToSolo must stop ended-state polling'
  );
});

test('Client: syncRemoteControlLocks disables skip buttons during opponent turn and restores prior disabled state', async () => {
  const gas = createGasSandbox();
  const fetchImpl = async (url, init = {}) => {
    if ((init.method || 'GET').toUpperCase() === 'POST') {
      const data = gas.post(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => data };
    }
    const params = {};
    new URL(url).searchParams.forEach((v, k) => {
      params[k] = v;
    });
    const data = gas.get(params);
    return { ok: true, status: 200, json: async () => data };
  };

  const env = createClientSandbox({ fetchImpl, pathname: '/games/played_with.html' });
  env.skipClueBtn.disabled = false;
  env.skipStepBtn.disabled = true; // pre-existing disabled state must be preserved
  env.skipBtn.disabled = false;

  const adapter = {
    gameId: 'played_with',
    initialLives: 5,
    getPuzzleNum: () => 12,
    resetBoardForMatch() {},
    replayReveal() {},
  };
  env.sandbox.FootyPassAndPlay.openSetup(adapter, { initialTab: 'live' });
  const createRes = await env.sandbox.FootyPassAndPlay.createLiveRoom({ playerName: 'Host' });
  const code = createRes.room.code;

  gas.post({
    type: 'join_live_room',
    code,
    participantId: 'oc_p2_skip_locks',
    playerName: 'Guest',
  });
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();
  assert.strictEqual(env.sandbox.FootyPassAndPlay.isLocalPlayersTurn(), true);
  assert.strictEqual(env.skipClueBtn.disabled, false);
  assert.strictEqual(env.skipStepBtn.disabled, true);
  assert.strictEqual(env.skipBtn.disabled, false);

  // Local player submits a guess -> opponent's turn -> all skip buttons lock
  env.sandbox.FootyPassAndPlay.onGuessResult({
    isCorrect: false,
    guess: 'Wrong Player',
    boardExhausted: false,
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(env.sandbox.FootyPassAndPlay.isLocalPlayersTurn(), false);
  assert.strictEqual(env.skipClueBtn.disabled, true);
  assert.strictEqual(env.skipStepBtn.disabled, true);
  assert.strictEqual(env.skipBtn.disabled, true);

  // Opponent reveals a clue -> turn returns to local player -> prior disabled states restored
  const snap = gas.get({ action: 'get_live_room', code, participantId: 'oc_p2_skip_locks' });
  gas.post({
    type: 'submit_live_turn',
    code,
    participantId: 'oc_p2_skip_locks',
    expectedTurnVersion: snap.room.turnVersion,
    kind: 'reveal',
    deductLife: false,
    slotIds: ['1'],
    guessText: '',
    boardExhausted: false,
  });
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();
  assert.strictEqual(env.sandbox.FootyPassAndPlay.isLocalPlayersTurn(), true);
  assert.strictEqual(env.skipClueBtn.disabled, false);
  assert.strictEqual(
    env.skipStepBtn.disabled,
    true,
    'Previously disabled skip button must stay disabled when local turn resumes'
  );
  assert.strictEqual(env.skipBtn.disabled, false);

  env.sandbox.FootyPassAndPlay.stopLivePolling();
});

test('Client: replaySingleRemoteMove routes empty and named reveals to activeAdapter.replayReveal without #guess-input submission', async () => {
  const gas = createGasSandbox();
  const fetchImpl = async (url, init = {}) => {
    if ((init.method || 'GET').toUpperCase() === 'POST') {
      const data = gas.post(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => data };
    }
    const params = {};
    new URL(url).searchParams.forEach((v, k) => {
      params[k] = v;
    });
    const data = gas.get(params);
    return { ok: true, status: 200, json: async () => data };
  };

  const env = createClientSandbox({ fetchImpl, pathname: '/games/this_and_that.html' });
  const replayedReveals = [];
  let submitClicks = 0;
  let replayFlagDuringHook = false;
  env.submitBtn.addEventListener('click', () => {
    submitClicks += 1;
  });

  const adapter = {
    gameId: 'this_and_that',
    initialLives: 5,
    getPuzzleNum: () => 8,
    resetBoardForMatch() {},
    replayReveal(mv) {
      replayFlagDuringHook = env.sandbox.FootyPassAndPlay.isReplayingRemoteMove();
      replayedReveals.push(mv);
    },
  };
  env.sandbox.FootyPassAndPlay.openSetup(adapter, { initialTab: 'live' });
  const createRes = await env.sandbox.FootyPassAndPlay.createLiveRoom({ playerName: 'P1' });
  const code = createRes.room.code;

  gas.post({
    type: 'join_live_room',
    code,
    participantId: 'oc_p2_reveal_test',
    playerName: 'P2',
  });
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();

  // P1 makes a wrong guess so turn passes to P2
  env.sandbox.FootyPassAndPlay.onGuessResult({ isCorrect: false, guess: 'Miss' });
  await new Promise((r) => setTimeout(r, 20));

  // P2 submits a reveal with empty guessText (passport_fc/played_with/etc. style)
  let snap = gas.get({ action: 'get_live_room', code, participantId: 'oc_p2_reveal_test' });
  gas.post({
    type: 'submit_live_turn',
    code,
    participantId: 'oc_p2_reveal_test',
    expectedTurnVersion: snap.room.turnVersion,
    kind: 'reveal',
    deductLife: false,
    slotIds: ['0'],
    guessText: '',
    boardExhausted: false,
  });
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();
  assert.strictEqual(replayedReveals.length, 1, 'Empty-guessText reveal must invoke replayReveal');
  assert.deepStrictEqual(replayedReveals[0].slotIds, ['0']);
  assert.strictEqual(replayFlagDuringHook, true, 'isReplayingRemoteMove() must be true in hook');
  assert.strictEqual(
    env.sandbox.FootyPassAndPlay.isReplayingRemoteMove(),
    false,
    'isReplayingRemoteMove() must reset to false after replay'
  );
  assert.strictEqual(submitClicks, 0, 'Reveal must never submit through #submit-btn');

  // P1 makes another wrong guess, then P2 submits a this_and_that reveal with guessText + slotId
  env.sandbox.FootyPassAndPlay.onGuessResult({ isCorrect: false, guess: 'Miss 2' });
  await new Promise((r) => setTimeout(r, 20));
  snap = gas.get({ action: 'get_live_room', code, participantId: 'oc_p2_reveal_test' });
  gas.post({
    type: 'submit_live_turn',
    code,
    participantId: 'oc_p2_reveal_test',
    expectedTurnVersion: snap.room.turnVersion,
    kind: 'reveal',
    deductLife: true,
    slotIds: ['2'],
    guessText: 'Kylian Mbappe',
    boardExhausted: false,
  });
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();
  assert.strictEqual(
    replayedReveals.length,
    2,
    'this_and_that reveal with guessText must invoke replayReveal'
  );
  assert.strictEqual(replayedReveals[1].guessText, 'Kylian Mbappe');
  assert.deepStrictEqual(replayedReveals[1].slotIds, ['2']);
  assert.strictEqual(
    submitClicks,
    0,
    'this_and_that reveal must not replay as a correct guess via #submit-btn'
  );

  env.sandbox.FootyPassAndPlay.stopLivePolling();
});

test('Client: Live HUD patches in place across polls, adds live-region semantics, and syncs lobby status', async () => {
  let pollMode = 'reconnecting';
  let currentTurnVersion = 0;

  const fetchImpl = async (url, init = {}) => {
    if ((init.method || 'GET').toUpperCase() === 'POST') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: 'success',
          room: {
            code: 'K7M4PX',
            gameId: 'top_transfers',
            status: 'waiting',
            livesPerPlayer: 5,
            shotClockSeconds: 0,
            turnVersion: 0,
            activeIndex: 0,
            startingIndex: 0,
            roundNumber: 1,
            seatIndex: 0,
            puzzleNum: 1,
            puzzleLabel: 'Daily Puzzle #1',
            players: [{ index: 0, name: 'Alex', score: 0, lives: 5, maxLives: 5, hintsUsed: 0 }],
            slotOwners: {},
            moves: [],
            series: { p1Wins: 0, p2Wins: 0, draws: 0 },
          },
        }),
      };
    }
    if (pollMode === 'reconnecting') {
      return { ok: false, status: 429, json: async () => ({ status: 'error' }) };
    }
    currentTurnVersion += 1;
    const isTurn2 = currentTurnVersion >= 2;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        status: 'success',
        room: {
          code: 'K7M4PX',
          gameId: 'top_transfers',
          status: 'active',
          livesPerPlayer: 5,
          shotClockSeconds: 0,
          turnVersion: currentTurnVersion,
          activeIndex: isTurn2 ? 1 : 0,
          startingIndex: 0,
          roundNumber: 1,
          seatIndex: 0,
          puzzleNum: 1,
          puzzleLabel: 'Daily Puzzle #1',
          players: [
            { index: 0, name: 'Alex', score: isTurn2 ? 1 : 0, lives: 5, maxLives: 5, hintsUsed: 0 },
            { index: 1, name: 'Sam', score: 0, lives: 5, maxLives: 5, hintsUsed: 0 },
          ],
          slotOwners: {},
          moves: [],
          series: { p1Wins: 0, p2Wins: 0, draws: 0 },
        },
      }),
    };
  };

  const env = createClientSandbox({ fetchImpl });
  const adapter = {
    gameId: 'top_transfers',
    initialLives: 5,
    getPuzzleNum: () => 1,
    resetBoardForMatch() {},
    tagSlot() {},
    revealAllRemaining() {},
    exitToSolo() {},
  };
  env.sandbox.FootyPassAndPlay.openSetup(adapter, { initialTab: 'live' });
  await env.sandbox.FootyPassAndPlay.createLiveRoom({ playerName: 'Alex' });

  // Attach a fake #fa-pnp-live-lobby-status node inside the lobby modal
  const lobbyModal = env.document.getElementById('fa-pnp-live-lobby-modal');
  const lobbyStatus = createFakeElement('span');
  lobbyStatus.id = 'fa-pnp-live-lobby-status';
  lobbyStatus.textContent = 'Waiting for Player 2 to join...';
  lobbyModal.appendChild(lobbyStatus);

  // Trigger 429 poll while HUD is NOT mounted -> lobby status must still update
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();
  assert.strictEqual(lobbyStatus.textContent, 'Reconnecting · Retrying...');

  // Opponent joins -> HUD renders with role="status" aria-live="polite" on #fa-pnp-live-hud-sync
  pollMode = 'active';
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();
  const hud = env.document.getElementById('fa-pnp-hud');
  assert.ok(hud, 'HUD should be mounted');
  assert.ok(
    hud.innerHTML.includes('id="fa-pnp-live-hud-sync" role="status" aria-live="polite"'),
    '#fa-pnp-live-hud-sync should have role="status" and aria-live="polite"'
  );

  // Simulate mounted DOM child nodes inside HUD so renderHud takes the in-place patch branch
  hud._faMounted = true;
  const packLabel = createFakeElement('span');
  packLabel.id = 'fa-pnp-pack-label';
  const liveSlot = createFakeElement('div');
  liveSlot.id = 'fa-pnp-live-hud-slot';
  let liveSlotInnerWrites = 0;
  let liveSlotHtml = '<div id="fa-pnp-live-hud-strip"></div>';
  Object.defineProperty(liveSlot, 'innerHTML', {
    get: () => liveSlotHtml,
    set: (v) => {
      liveSlotInnerWrites += 1;
      liveSlotHtml = String(v);
    },
  });
  const strip = createFakeElement('div');
  strip.id = 'fa-pnp-live-hud-strip';
  const codeEl = createFakeElement('span');
  codeEl.id = 'fa-pnp-live-hud-code';
  codeEl.textContent = 'K7M-4PX';
  const syncEl = createFakeElement('span');
  syncEl.id = 'fa-pnp-live-hud-sync';
  syncEl.textContent = 'Syncing turns · Room Active';
  const copyBtn = createFakeElement('button');
  copyBtn.id = 'fa-pnp-live-hud-copy';
  copyBtn.textContent = 'Copied!';
  copyBtn._faBound = true;
  const waLink = createFakeElement('a');
  waLink.id = 'fa-pnp-live-hud-wa';
  const bannerEl = createFakeElement('div');
  bannerEl.id = 'fa-pnp-live-turn-banner';
  bannerEl.textContent = 'YOUR TURN · Alex';
  strip.appendChild(codeEl);
  strip.appendChild(syncEl);
  strip.appendChild(copyBtn);
  strip.appendChild(waLink);
  liveSlot.appendChild(strip);
  liveSlot.appendChild(bannerEl);
  hud.appendChild(packLabel);
  hud.appendChild(liveSlot);

  // Poll turnVersion 2 -> activeIndex flips to Sam
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();
  assert.strictEqual(liveSlotInnerWrites, 0, 'liveSlot.innerHTML must not be overwritten on poll');
  assert.strictEqual(
    env.document.getElementById('fa-pnp-live-hud-copy'),
    copyBtn,
    '#fa-pnp-live-hud-copy node identity must be preserved'
  );
  assert.strictEqual(
    copyBtn.textContent,
    'Copied!',
    'In-place patching must not overwrite temporary Copied! label'
  );
  assert.strictEqual(bannerEl.textContent, "WAITING FOR Sam'S TURN...");

  env.sandbox.FootyPassAndPlay.stopLivePolling();
});

test('Client: replaySingleRemoteMove replays played_with wrong guesses through #guess-input/#submit-btn', async () => {
  const gas = createGasSandbox();
  const fetchImpl = async (url, init = {}) => {
    if ((init.method || 'GET').toUpperCase() === 'POST') {
      const data = gas.post(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => data };
    }
    const params = {};
    new URL(url).searchParams.forEach((v, k) => {
      params[k] = v;
    });
    const data = gas.get(params);
    return { ok: true, status: 200, json: async () => data };
  };

  const env = createClientSandbox({ fetchImpl, pathname: '/games/played_with.html' });
  const replayedGuesses = [];
  env.submitBtn.addEventListener('click', () => {
    assert.strictEqual(env.sandbox.FootyPassAndPlay.isReplayingRemoteMove(), true);
    replayedGuesses.push(env.guessInput.value);
    env.sandbox.FootyPassAndPlay.onGuessResult({
      isCorrect: false,
      guess: env.guessInput.value,
      boardExhausted: false,
    });
  });

  const adapter = {
    gameId: 'played_with',
    initialLives: 5,
    getPuzzleNum: () => 19,
    resetBoardForMatch() {},
    replayReveal() {},
  };
  env.sandbox.FootyPassAndPlay.openSetup(adapter, { initialTab: 'live' });
  const createRes = await env.sandbox.FootyPassAndPlay.createLiveRoom({ playerName: 'P1' });
  const code = createRes.room.code;

  gas.post({
    type: 'join_live_room',
    code,
    participantId: 'oc_p2_played_with',
    playerName: 'P2',
  });
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();

  // P1 submits wrong guess -> turn passes to P2
  env.sandbox.FootyPassAndPlay.onGuessResult({ isCorrect: false, guess: 'Toni Kroos' });
  await new Promise((r) => setTimeout(r, 20));

  // P2 submits wrong guess -> P1 polls and must replay P2's wrong guess to unlock clue
  const snap = gas.get({ action: 'get_live_room', code, participantId: 'oc_p2_played_with' });
  gas.post({
    type: 'submit_live_turn',
    code,
    participantId: 'oc_p2_played_with',
    expectedTurnVersion: snap.room.turnVersion,
    kind: 'guess',
    isCorrect: false,
    points: 0,
    slotIds: [],
    guessText: 'Luka Modric',
    boardExhausted: false,
  });
  await env.sandbox.FootyPassAndPlay.pollLiveRoomOnce();

  assert.deepStrictEqual(
    replayedGuesses,
    ['Luka Modric'],
    'played_with wrong guess must be replayed on remote board'
  );
  assert.strictEqual(env.sandbox.FootyPassAndPlay.isReplayingRemoteMove(), false);

  env.sandbox.FootyPassAndPlay.stopLivePolling();
});

test('Engines: all six reveal-capable engines register replayReveal on pnpAdapter', () => {
  const engines = [
    'src/engines/passport_fc.js',
    'src/engines/played_with.js',
    'src/engines/player_chain.js',
    'src/engines/teammates.js',
    'src/engines/transfer_destination.js',
    'src/engines/this_and_that.js',
  ];
  for (const rel of engines) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(src.includes('function replayReveal(move)'), `${rel} missing replayReveal(move)`);
    assert.match(
      src,
      /createEngineAdapter\(\{[\s\S]*?\breplayReveal\b[\s\S]*?\}\)/,
      `${rel} missing replayReveal in createEngineAdapter config`
    );
  }
});

test('Client: setup modal tablist localizes aria-label (EN/ES/PT) and supports tabpanel + arrow-key navigation', () => {
  const locales = [
    { lang: 'en', pathname: '/games/top_transfers.html', expectedAria: '2-Player Mode' },
    { lang: 'es', pathname: '/es/games/top_transfers.html', expectedAria: 'Modo 2 Jugadores' },
    { lang: 'pt', pathname: '/pt/games/top_transfers.html', expectedAria: 'Modo 2 Jogadores' },
  ];
  const adapter = {
    gameId: 'top_transfers',
    initialLives: 5,
    getPuzzleNum: () => 1,
    resetBoardForMatch() {},
  };

  for (const { lang, pathname, expectedAria } of locales) {
    const env = createClientSandbox({
      fetchImpl: async () => ({ ok: true, json: async () => ({}) }),
      pathname,
    });
    env.document.documentElement.lang = lang;
    env.sandbox.FootyPassAndPlay.openSetup(adapter, { initialTab: 'live' });
    const modal = env.document.getElementById('fa-pnp-setup-modal');
    assert.ok(modal, `Setup modal should render for ${lang}`);
    assert.ok(
      modal.innerHTML.includes(`role="tablist" aria-label="${expectedAria}"`),
      `${lang}: tablist aria-label should be "${expectedAria}"`
    );
    assert.ok(
      modal.innerHTML.includes(
        'id="fa-pnp-tab-local" class="fa-pnp-mode-tab" aria-selected="false" aria-controls="fa-pnp-setup-tabpanel" tabindex="-1"'
      ),
      `${lang}: local tab should have aria-controls and tabindex="-1" when live is active`
    );
    assert.ok(
      modal.innerHTML.includes(
        'id="fa-pnp-tab-live" class="fa-pnp-mode-tab is-active" aria-selected="true" aria-controls="fa-pnp-setup-tabpanel" tabindex="0"'
      ),
      `${lang}: live tab should have aria-controls and tabindex="0" when live is active`
    );
    assert.ok(
      modal.innerHTML.includes(
        'id="fa-pnp-setup-tabpanel" class="fa-pnp-setup-tabpanel" role="tabpanel" aria-labelledby="fa-pnp-tab-live"'
      ),
      `${lang}: setup tabpanel should have role="tabpanel" and aria-labelledby="fa-pnp-tab-live"`
    );
  }
});

test('Landing pages: EN, ES & PT Pass & Play and Online Challenge hubs gate Live 1v1 cards against LIVE_ROOM_SUPPORTED_GAMES and games.json', () => {
  const games = JSON.parse(fs.readFileSync(path.join(ROOT, 'games.json'), 'utf8'));
  const gamesById = new Map(games.map((g) => [g.id, g]));
  const supportedPnpIds = new Set(games.filter((g) => g.supportsPassAndPlay).map((g) => g.id));
  const unsupportedPnpIds = games.filter((g) => !g.supportsPassAndPlay).map((g) => g.id);
  assert.ok(
    unsupportedPnpIds.includes('career_flight'),
    'Expected career_flight to be unsupported for Live 1v1'
  );

  const gasMatch = GAS_SRC.match(/const\s+LIVE_ROOM_SUPPORTED_GAMES\s*=\s*\{([\s\S]*?)\};/);
  assert.ok(gasMatch, 'LIVE_ROOM_SUPPORTED_GAMES constant not found in google-apps-script.js');
  const liveSupportedGames = new Set(
    [...gasMatch[1].matchAll(/([a-z0-9_]+)\s*:\s*true/g)].map((m) => m[1])
  );
  assert.strictEqual(
    liveSupportedGames.size,
    supportedPnpIds.size,
    'LIVE_ROOM_SUPPORTED_GAMES and games.json supportsPassAndPlay count must match'
  );
  for (const id of supportedPnpIds) {
    assert.ok(
      liveSupportedGames.has(id),
      `games.json supportsPassAndPlay game "${id}" missing from LIVE_ROOM_SUPPORTED_GAMES`
    );
  }

  const pages = [
    { rel: 'play/pass-and-play/index.html', isOnlineChallenge: false },
    { rel: 'play/online-challenge/index.html', isOnlineChallenge: true },
    { rel: 'es/jugar/pasa-y-juega/index.html', isOnlineChallenge: false },
    { rel: 'es/jugar/reto-online/index.html', isOnlineChallenge: true },
    { rel: 'pt/jogar/passa-e-joga/index.html', isOnlineChallenge: false },
    { rel: 'pt/jogar/desafio-online/index.html', isOnlineChallenge: true },
  ];
  for (const { rel, isOnlineChallenge } of pages) {
    const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(html.includes('id="fa-hub-tab-live"'), `${rel} missing Live 1v1 Room tab`);
    assert.ok(html.includes('id="fa-hub-live-join-form"'), `${rel} missing room-code join form`);
    assert.ok(html.includes('get_live_room'), `${rel} missing get_live_room lookup`);
    assert.ok(html.includes('?mode=live-1v1'), `${rel} missing ?mode=live-1v1 card attribute`);

    const liveHrefMatches = [...html.matchAll(/data-live-href="([^"]+)"/g)].map((m) => m[1]);
    assert.strictEqual(
      liveHrefMatches.length,
      liveSupportedGames.size,
      `${rel} should emit exactly ${liveSupportedGames.size} data-live-href cards, found ${liveHrefMatches.length}`
    );
    for (const liveHref of liveHrefMatches) {
      const idMatch = liveHref.match(/\/games\/([a-z0-9_]+)\.html\?mode=live-1v1$/);
      assert.ok(idMatch, `${rel} has unexpected data-live-href format: ${liveHref}`);
      const gameId = idMatch[1];
      assert.ok(
        liveSupportedGames.has(gameId),
        `${rel} emitted data-live-href for "${gameId}", which is not in LIVE_ROOM_SUPPORTED_GAMES`
      );
      assert.strictEqual(
        gamesById.get(gameId)?.supportsPassAndPlay,
        true,
        `${rel} emitted data-live-href for "${gameId}", which does not have supportsPassAndPlay: true in games.json`
      );
    }

    for (const unsupportedId of unsupportedPnpIds) {
      assert.ok(
        !html.includes(`${unsupportedId}.html?mode=live-1v1`),
        `${rel} must not emit broken ?mode=live-1v1 link for unsupported game "${unsupportedId}"`
      );
      if (isOnlineChallenge) {
        assert.ok(
          html.includes(`${unsupportedId}.html?mode=open-challenge`),
          `${rel} should keep ?mode=open-challenge link for "${unsupportedId}"`
        );
        assert.ok(
          html.includes('data-live-supported="0"'),
          `${rel} should mark unsupported Live 1v1 card with data-live-supported="0"`
        );
      }
    }
  }
});

(async () => {
  let passed = 0;
  let failed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      console.log(`  PASS  ${t.name}`);
      passed += 1;
    } catch (err) {
      console.error(`  FAIL  ${t.name}`);
      console.error(err);
      failed += 1;
    }
  }
  console.log(`\nLive 1v1 Rooms tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})();
