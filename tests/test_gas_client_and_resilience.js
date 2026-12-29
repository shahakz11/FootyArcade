'use strict';

/**
 * tests/test_gas_client_and_resilience.js
 *
 * Verifies:
 * 1. fetchGasJson aborts hung headers and hung res.text() body reads, retries
 *    lock_timeout / retryable: true / HTTP 429 / HTTP 5xx up to maxRetries with
 *    exponential backoff + jitter, never retries POST network drops, and classifies
 *    HTTP 200 HTML / malformed JSON as invalid_payload.
 * 2. All 9 write-lock timeout branches in google-apps-script.js return
 *    status: 'error', code: 'lock_timeout', and retryable: true while preserving
 *    existing message text.
 * 3. analytics.js replayOfflineTelemetryQueue preserves queued events when delivery
 *    fails or throws, drops corrupt JSON safely, clears confirmed chunks after
 *    delivery succeeds, enforces in-flight and cross-tab locking, and attaches
 *    AbortController signals with cors + keepalive.
 * 4. outreach-referral.js attaches AbortController signal with no-cors + keepalive.
 * 5. syncPuzzleOverrides prunes expired and excess (>20) fa_overrides_* pairs.
 * 6. _writeJoinedOpenChallenge caps fa_oc_joined_* keys at 25 while preserving
 *    pending_sync entries intact.
 * 7. leaderboard.js and challenge.js classify structured lock_timeout/timeout/
 *    retryable/invalid_payload responses properly.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const REPO_ROOT = path.resolve(__dirname, '..');
const GAS_CODE = fs.readFileSync(path.join(REPO_ROOT, 'google-apps-script.js'), 'utf8');
const FOOTY_UI_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-ui.js'), 'utf8');
const FOOTY_SHELL_CODE = fs.readFileSync(path.join(REPO_ROOT, 'games', 'footy-shell.js'), 'utf8');

function createStorageMock(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    _map: map,
    get length() {
      return map.size;
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

function createFootyUiSandbox({
  url = 'https://playmaker.best/games/top_transfers.html',
  fetchImpl,
  initialLocalStorage = {},
  onLine = true,
  consent = 'granted',
  bundleCode = FOOTY_UI_CODE,
} = {}) {
  const parsedUrl = new URL(url);
  const lsInit = { ...initialLocalStorage };
  if (consent !== null && consent !== undefined) {
    lsInit.playmaker_cookie_consent = consent;
  }
  const localStorage = createStorageMock(lsInit);
  const sessionStorage = createStorageMock({});
  const consoleErrors = [];
  const winListeners = new Map();
  const rafCallbacks = [];

  const mockEl = () => ({
    id: '',
    style: { setProperty() {} },
    dataset: {},
    innerHTML: '',
    textContent: '',
    classList: { add() {}, remove() {}, contains: () => false },
    appendChild() {},
    setAttribute() {},
    getAttribute: () => null,
    querySelector: () => mockEl(),
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
    remove() {},
  });

  const sandbox = {
    console: {
      log: () => {},
      warn: () => {},
      error: (...args) => consoleErrors.push(args),
      debug: () => {},
    },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    AbortController,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    fetch:
      fetchImpl ||
      (async () => ({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ status: 'success' }),
      })),
    document: {
      readyState: 'complete',
      visibilityState: 'visible',
      documentElement: { lang: 'en', style: { setProperty() {} } },
      head: mockEl(),
      body: mockEl(),
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => mockEl(),
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    localStorage,
    sessionStorage,
    navigator: {
      onLine,
      language: 'en-US',
      userAgent: 'Mozilla/5.0 (Node Test)',
      clipboard: { writeText: () => Promise.resolve() },
    },
    window: {
      location: {
        href: url,
        origin: parsedUrl.origin,
        pathname: parsedUrl.pathname,
        hostname: parsedUrl.hostname,
        search: parsedUrl.search,
        hash: parsedUrl.hash,
        replace: () => {},
      },
      matchMedia: () => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
      open: () => {},
      requestAnimationFrame: (fn) => {
        rafCallbacks.push(fn);
        return rafCallbacks.length;
      },
      cancelAnimationFrame: () => {},
      addEventListener: (type, fn) => {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type).add(fn);
      },
      removeEventListener: (type, fn) => {
        if (winListeners.has(type)) winListeners.get(type).delete(fn);
      },
    },
  };
  sandbox.location = sandbox.window.location;
  sandbox.window.localStorage = localStorage;
  sandbox.window.sessionStorage = sessionStorage;
  sandbox.window.document = sandbox.document;
  sandbox.window.navigator = sandbox.navigator;
  sandbox.requestAnimationFrame = sandbox.window.requestAnimationFrame;
  sandbox.cancelAnimationFrame = sandbox.window.cancelAnimationFrame;
  sandbox.globalThis = sandbox;
  sandbox._triggerVisiblePresence = () => {
    while (rafCallbacks.length > 0) {
      const fn = rafCallbacks.shift();
      fn(Date.now());
    }
    const fns = winListeners.has('pointerdown') ? [...winListeners.get('pointerdown')] : [];
    for (const fn of fns) fn({ type: 'pointerdown' });
  };

  vm.createContext(sandbox);
  vm.runInContext(bundleCode, sandbox, { filename: 'games/footy-ui.js' });
  return { sandbox, FootyUI: sandbox.window.FootyUI, localStorage, sessionStorage, consoleErrors };
}

function createGasLockTimeoutEnv() {
  const docLock = {
    tryLock: () => false,
    releaseLock: () => {},
  };
  const scriptLock = {
    tryLock: () => true,
    releaseLock: () => {},
  };
  const cacheStore = new Map();
  const makeCache = () => ({
    get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
    getAll: (keys) => {
      const out = {};
      for (const k of keys) {
        if (cacheStore.has(k)) out[k] = cacheStore.get(k);
      }
      return out;
    },
    put: (k, v) => cacheStore.set(k, String(v)),
    putAll: (obj) => {
      for (const [k, v] of Object.entries(obj)) cacheStore.set(k, String(v));
    },
    remove: (k) => cacheStore.delete(k),
    removeAll: (keys) => keys.forEach((k) => cacheStore.delete(k)),
  });
  const propStore = new Map();
  const scriptProps = {
    getProperty: (k) => (propStore.has(k) ? propStore.get(k) : null),
    setProperty: (k, v) => propStore.set(k, String(v)),
    getProperties: () => Object.fromEntries(propStore.entries()),
  };
  const dummySheet = {
    getLastRow: () => 1,
    getLastColumn: () => 1,
    getRange: () => ({
      getValues: () => [[]],
      setValues: () => {},
      setValue: () => {},
      setFontWeight: () => {},
    }),
    getDataRange: () => ({ getValues: () => [[]] }),
    appendRow: () => {},
    setFrozenRows: () => {},
  };
  const dummyDoc = {
    getId: () => 'test-spreadsheet-id',
    getSheetByName: () => dummySheet,
    insertSheet: () => dummySheet,
  };

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    LockService: {
      getDocumentLock: () => docLock,
      getScriptLock: () => scriptLock,
    },
    CacheService: {
      getScriptCache: makeCache,
      getDocumentCache: makeCache,
    },
    PropertiesService: {
      getScriptProperties: () => scriptProps,
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => dummyDoc,
      openById: () => dummyDoc,
      newDataValidation: () => ({
        requireValueInList: () => ({ setAllowInvalid: () => ({ build: () => ({}) }) }),
      }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (str) => ({
        _text: str,
        setMimeType() {
          return this;
        },
        getContent() {
          return this._text;
        },
      }),
    },
    Utilities: {
      computeDigest: () => [1, 2, 3, 4],
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      base64EncodeWebSafe: () => 'hash1234',
      sleep: () => {},
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(GAS_CODE, sandbox, { filename: 'google-apps-script.js' });
  return sandbox;
}

async function runTests() {
  const gasClientUrl = pathToFileURL(
    path.join(REPO_ROOT, 'src', 'footy-ui', 'js', 'gas-client.js')
  ).href;
  const { fetchGasJson } = await import(gasClientUrl);

  // ── 1. fetchGasJson: hung headers abort ──────────────────────────────────
  {
    let aborted = false;
    const res = await fetchGasJson('https://script.google.com/macros/s/test/exec', {
      method: 'GET',
      timeoutMs: 25,
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) => {
          assert.ok(init && init.signal, 'fetchGasJson must attach AbortSignal');
          init.signal.addEventListener('abort', () => {
            aborted = true;
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }),
    });
    assert.strictEqual(aborted, true, 'Hung headers must trigger AbortController.abort()');
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.code, 'timeout');
    assert.strictEqual(res.attempts, 1);
    console.log('✓ 1. fetchGasJson aborts hung headers and classifies as timeout');
  }

  // ── 2. fetchGasJson: hung res.text() body read aborts ────────────────────
  {
    let aborted = false;
    const res = await fetchGasJson('https://script.google.com/macros/s/test/exec', {
      method: 'POST',
      body: { type: 'test' },
      timeoutMs: 30,
      fetchImpl: async (_url, init) => {
        init.signal.addEventListener('abort', () => {
          aborted = true;
        });
        return {
          ok: true,
          status: 200,
          text: () => new Promise(() => {}),
        };
      },
    });
    assert.strictEqual(aborted, true, 'Hung res.text() must trigger AbortController.abort()');
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.code, 'timeout');
    assert.strictEqual(res.attempts, 1, 'POST timeout must not be retried');
    console.log('✓ 2. fetchGasJson keeps timeout active through res.text() and aborts hung body');
  }

  // ── 3. fetchGasJson: retries lock_timeout up to 2 times with backoff ─────
  {
    const delays = [];
    let calls = 0;
    const res = await fetchGasJson('https://script.google.com/macros/s/test/exec', {
      method: 'POST',
      body: { type: 'submit_daily_leaderboard_score' },
      baseDelayMs: 100,
      randomFn: () => 0.5,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
      fetchImpl: async () => {
        calls++;
        if (calls <= 2) {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                status: 'error',
                code: 'lock_timeout',
                retryable: true,
                message: 'Server busy, please retry',
              }),
          };
        }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ status: 'success', upserted: 1 }),
        };
      },
    });
    assert.strictEqual(calls, 3);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.data.status, 'success');
    assert.strictEqual(res.attempts, 3);
    assert.deepStrictEqual(delays, [125, 250], 'Expected exponential backoff with jitter');
    console.log('✓ 3. fetchGasJson retries code: lock_timeout up to 2 times with jittered backoff');
  }

  // ── 4. fetchGasJson: retries HTTP 429 and 5xx up to cap, not 400 or POST drop
  {
    const delays429 = [];
    let calls429 = 0;
    const r429 = await fetchGasJson('https://script.google.com/macros/s/test/exec', {
      method: 'GET',
      baseDelayMs: 100,
      randomFn: () => 0,
      sleepFn: async (ms) => delays429.push(ms),
      fetchImpl: async () => {
        calls429++;
        return { ok: false, status: 429, text: async () => '' };
      },
    });
    assert.strictEqual(calls429, 3, 'HTTP 429 must retry twice (3 total attempts)');
    assert.strictEqual(r429.ok, false);
    assert.strictEqual(r429.code, 'http_error');
    assert.strictEqual(r429.retryable, true);
    assert.deepStrictEqual(delays429, [100, 200]);

    let calls503 = 0;
    const r503 = await fetchGasJson('https://script.google.com/macros/s/test/exec', {
      method: 'POST',
      body: { type: 'create_open_challenge' },
      baseDelayMs: 10,
      sleepFn: async () => {},
      fetchImpl: async () => {
        calls503++;
        if (calls503 === 1) return { ok: false, status: 503, text: async () => '' };
        return { ok: true, status: 200, text: async () => JSON.stringify({ status: 'success' }) };
      },
    });
    assert.strictEqual(calls503, 2);
    assert.strictEqual(r503.ok, true);

    let callsDrop = 0;
    const rDrop = await fetchGasJson('https://script.google.com/macros/s/test/exec', {
      method: 'POST',
      body: { type: 'create_open_challenge' },
      sleepFn: async () => {},
      fetchImpl: async () => {
        callsDrop++;
        throw new Error('Failed to fetch');
      },
    });
    assert.strictEqual(callsDrop, 1, 'POST network drop must NEVER be retried');
    assert.strictEqual(rDrop.ok, false);
    assert.strictEqual(rDrop.code, 'network_error');
    console.log(
      '✓ 4. fetchGasJson retries HTTP 429/5xx up to cap and never retries POST network drops'
    );
  }

  // ── 5. fetchGasJson: HTTP 200 HTML error page -> invalid_payload ─────────
  {
    let callsHtml = 0;
    const rHtml = await fetchGasJson('https://script.google.com/macros/s/test/exec', {
      method: 'GET',
      sleepFn: async () => {},
      fetchImpl: async () => {
        callsHtml++;
        return {
          ok: true,
          status: 200,
          text: async () => '<!DOCTYPE html><html><body>Google Apps Script Error</body></html>',
        };
      },
    });
    assert.strictEqual(callsHtml, 1);
    assert.strictEqual(rHtml.ok, false);
    assert.strictEqual(rHtml.code, 'invalid_payload');
    assert.strictEqual(rHtml.retryable, false);
    console.log('✓ 5. fetchGasJson classifies HTTP 200 HTML error pages as invalid_payload');
  }

  // ── 6. All 9 GAS write-lock timeout branches return code: 'lock_timeout' ─
  {
    const gas = createGasLockTimeoutEnv();
    const post = (payload) => {
      const out = gas.doPost({
        postData: { contents: JSON.stringify(payload) },
      });
      return JSON.parse(out.getContent());
    };
    const prodUrl = 'https://playmaker.best/games/top_transfers.html';
    const todayUtc = new Date().toISOString().slice(0, 10);
    const cases = [
      {
        label: '1. handleAnalyticsBatch_',
        payload: {
          type: 'analytics_batch',
          events: [
            {
              eventName: 'page_view',
              url: prodUrl,
              visitorId: 'v_lock_1',
              sessionId: 's_lock_1',
              gameId: 'top_transfers',
            },
          ],
        },
        expectedMsg: 'Document lock timeout',
      },
      {
        label: '2. doPost general feedback',
        payload: {
          type: 'feedback',
          url: prodUrl,
          message: 'Lock timeout test message',
          gameId: 'top_transfers',
        },
        expectedMsg: 'Document lock timeout',
      },
      {
        label: '3. handleOutreachReferral_',
        payload: {
          type: 'outreach_referral',
          date: todayUtc,
          utm_source: 'newsletter_test',
          utm_medium: 'outreach_email',
          utm_campaign: 'daily_launch',
          locale: 'en',
          path: '/',
          host: 'playmaker.best',
        },
        expectedMsg: 'Server busy, please retry',
      },
      {
        label: '4. handleCreateOpenChallenge_',
        payload: {
          type: 'create_open_challenge',
          url: prodUrl,
          creatorName: 'LockTester',
          participantId: 'p_lock_tester_01',
          gameId: 'top_transfers',
          puzzleNum: 50,
          lang: 'en',
        },
        expectedMsg: 'Server busy, please retry',
      },
      {
        label: '5. handleSubmitOpenChallengeEntry_',
        payload: {
          type: 'submit_open_challenge_entry',
          url: prodUrl,
          challengeId: 'oc_locktest1',
          participantId: 'p_lock_tester_01',
          playerName: 'LockTester',
          gameId: 'top_transfers',
          puzzleNum: 50,
          score: 8,
          maxScore: 10,
          lives: 3,
          outcome: 'win',
        },
        expectedMsg: 'Server busy, please retry',
      },
      {
        label: '6. handleSubmitDailyLeaderboardScore_',
        payload: {
          type: 'submit_daily_leaderboard_score',
          url: prodUrl,
          participantId: 'p_lock_tester_01',
          nickname: 'LockTester',
          utcDate: todayUtc,
          entries: [{ gameId: 'top_transfers', score: 8, maxScore: 10, won: true }],
        },
        expectedMsg: 'Server busy, please retry',
      },
      {
        label: '7. handleCreatePrivateLeague_',
        payload: {
          type: 'create_private_league',
          url: prodUrl,
          participantId: 'p_lock_tester_01',
          nickname: 'LockTester',
          leagueName: 'Lock Test FC',
        },
        expectedMsg: 'Server busy, please retry',
      },
      {
        label: '8. handleJoinPrivateLeague_',
        payload: {
          type: 'join_private_league',
          url: prodUrl,
          participantId: 'p_lock_tester_01',
          nickname: 'LockTester',
          leagueCode: 'ABC123',
        },
        expectedMsg: 'Server busy, please retry',
      },
      {
        label: '9. handleLeavePrivateLeague_',
        payload: {
          type: 'leave_private_league',
          url: prodUrl,
          participantId: 'p_lock_tester_01',
          leagueCode: 'ABC123',
        },
        expectedMsg: 'Server busy, please retry',
      },
    ];

    for (const tc of cases) {
      const res = post(tc.payload);
      assert.strictEqual(res.status, 'error', `${tc.label}: expected status=error`);
      assert.strictEqual(res.code, 'lock_timeout', `${tc.label}: expected code=lock_timeout`);
      assert.strictEqual(res.retryable, true, `${tc.label}: expected retryable=true`);
      assert.strictEqual(res.message, tc.expectedMsg, `${tc.label}: expected preserved message`);
    }
    console.log(
      '✓ 6. All 9 google-apps-script.js write-lock timeout branches return code: lock_timeout & retryable: true'
    );
  }

  // ── 7. replayOfflineTelemetryQueue: non-destructive + corrupt JSON + success
  {
    const recentTs = new Date(Date.now() - 30000).toISOString();
    const validQueue = JSON.stringify([
      {
        eventName: 'offline_fallback_shown',
        params: { cached_game_count: 1 },
        timestamp: recentTs,
        gameId: 'offline',
        puzzleNum: 0,
        puzzleId: 0,
        url: 'https://playmaker.best/offline.html',
        locale: 'en',
      },
    ]);

    // 7a. Delivery rejects -> queue preserved
    const envReject = createFootyUiSandbox({
      initialLocalStorage: { playmaker_offline_telemetry_queue: validQueue },
      fetchImpl: () => Promise.reject(new Error('offline drop')),
    });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      envReject.localStorage.getItem('playmaker_offline_telemetry_queue'),
      validQueue,
      'Queue must remain intact when replay fetch rejects'
    );

    // 7b. Delivery throws synchronously -> queue preserved
    const envThrow = createFootyUiSandbox({
      initialLocalStorage: { playmaker_offline_telemetry_queue: validQueue },
      fetchImpl: () => {
        throw new Error('sync fetch error');
      },
    });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      envThrow.localStorage.getItem('playmaker_offline_telemetry_queue'),
      validQueue,
      'Queue must remain intact when replay fetch throws synchronously'
    );

    // 7c. Corrupt JSON -> dropped safely
    const envCorrupt = createFootyUiSandbox({
      initialLocalStorage: { playmaker_offline_telemetry_queue: '{not valid json' },
    });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      envCorrupt.localStorage.getItem('playmaker_offline_telemetry_queue'),
      null,
      'Corrupt JSON queue must be removed safely'
    );

    // 7d. Delivery succeeds -> queue cleared, signal + cors + keepalive verified
    let capturedAnalyticsInit = null;
    const envSuccess = createFootyUiSandbox({
      initialLocalStorage: { playmaker_offline_telemetry_queue: validQueue },
      fetchImpl: async (_u, init) => {
        capturedAnalyticsInit = init;
        return { ok: true, status: 200, text: async () => '{"status":"success"}' };
      },
    });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      envSuccess.localStorage.getItem('playmaker_offline_telemetry_queue'),
      null,
      'Queue must be cleared after replay delivery succeeds'
    );
    assert.strictEqual(
      envSuccess.localStorage.getItem('playmaker_offline_telemetry_replay_lock'),
      null,
      'Replay lease must be cleared after replay settles'
    );
    assert.ok(capturedAnalyticsInit?.signal, 'Analytics beacon fetch must attach AbortSignal');
    assert.strictEqual(capturedAnalyticsInit?.mode, 'cors');
    assert.strictEqual(capturedAnalyticsInit?.keepalive, true);
    const wireEvents = JSON.parse(capturedAnalyticsInit.body).events;
    assert.strictEqual(
      wireEvents.some((e) => '_oqId' in e || '_oqRaw' in e),
      false,
      'Internal replay metadata must be stripped from serialized batch envelope'
    );

    // 7e. Outreach referral attaches AbortSignal with no-cors + keepalive
    let capturedOutreachInit = null;
    const envOutreach = createFootyUiSandbox({
      url: 'https://playmaker.best/?utm_medium=outreach_email&utm_source=partner_blog',
      consent: null,
      fetchImpl: async (_u, init) => {
        capturedOutreachInit = init;
        return { ok: true, status: 200, text: async () => '{"status":"success"}' };
      },
    });
    envOutreach.FootyUI.trackOutreachReferralLanding();
    envOutreach.sandbox._triggerVisiblePresence();
    assert.ok(capturedOutreachInit?.signal, 'Outreach referral fetch must attach AbortSignal');
    assert.strictEqual(capturedOutreachInit?.mode, 'no-cors');
    assert.strictEqual(capturedOutreachInit?.credentials, 'omit');
    assert.strictEqual(capturedOutreachInit?.keepalive, true);

    // 7f. Concurrent replayOfflineTelemetryQueue deduplication while in-flight
    {
      let resolveFetch;
      let fetchCalls = 0;
      const envConcurrent = createFootyUiSandbox({
        initialLocalStorage: { playmaker_offline_telemetry_queue: validQueue },
        fetchImpl: () => {
          fetchCalls++;
          return new Promise((resolve) => {
            resolveFetch = resolve;
          });
        },
      });
      assert.strictEqual(fetchCalls, 1, 'Initial replay must dispatch 1 fetch');
      assert.ok(
        envConcurrent.localStorage.getItem('playmaker_offline_telemetry_replay_lock'),
        'Replay lease must be held while fetch is in flight'
      );
      const secondCount = envConcurrent.FootyUI.replayOfflineTelemetryQueue();
      assert.strictEqual(secondCount, 0, 'Concurrent replay while in-flight must return 0');
      assert.strictEqual(fetchCalls, 1, 'Concurrent replay must not duplicate fetch requests');
      resolveFetch({ ok: true, status: 200, text: async () => '{"status":"success"}' });
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(
        envConcurrent.localStorage.getItem('playmaker_offline_telemetry_queue'),
        null,
        'Queue must clear once in-flight replay succeeds'
      );
      assert.strictEqual(
        envConcurrent.localStorage.getItem('playmaker_offline_telemetry_replay_lock'),
        null,
        'Replay lease must be released after in-flight replay settles'
      );
    }

    // 7g. Cross-tab localStorage lease blocks active replay; expired lease allows takeover
    {
      let blockedFetches = 0;
      const activeLock = JSON.stringify({ token: 'other_tab_lock', exp: Date.now() + 10000 });
      const envBlocked = createFootyUiSandbox({
        initialLocalStorage: {
          playmaker_offline_telemetry_queue: validQueue,
          playmaker_offline_telemetry_replay_lock: activeLock,
        },
        fetchImpl: async () => {
          blockedFetches++;
          return { ok: true, status: 200, text: async () => '{"status":"success"}' };
        },
      });
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(blockedFetches, 0, 'Active cross-tab lease must block replay');
      assert.strictEqual(
        envBlocked.localStorage.getItem('playmaker_offline_telemetry_queue'),
        validQueue,
        'Blocked tab must leave queue untouched'
      );
      assert.strictEqual(
        envBlocked.localStorage.getItem('playmaker_offline_telemetry_replay_lock'),
        activeLock,
        'Blocked tab must not overwrite active cross-tab lease'
      );

      // Expired lease allows takeover
      envBlocked.localStorage.setItem(
        'playmaker_offline_telemetry_replay_lock',
        JSON.stringify({ token: 'stale_tab_lock', exp: Date.now() - 1000 })
      );
      const replayed = envBlocked.FootyUI.replayOfflineTelemetryQueue();
      assert.strictEqual(replayed, 1, 'Expired lease must allow replay takeover');
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(blockedFetches, 1, 'Takeover replay must dispatch 1 fetch');
      assert.strictEqual(
        envBlocked.localStorage.getItem('playmaker_offline_telemetry_queue'),
        null,
        'Takeover replay must clear queue on success'
      );
      assert.strictEqual(
        envBlocked.localStorage.getItem('playmaker_offline_telemetry_replay_lock'),
        null,
        'Takeover replay must release lease after settling'
      );
    }

    // 7h. In-flight persistOfflineQ preservation & live event isolation
    {
      let resolveFirst;
      const dispatchedBatches = [];
      const envInFlight = createFootyUiSandbox({
        initialLocalStorage: { playmaker_offline_telemetry_queue: validQueue },
        fetchImpl: (_u, init) => {
          dispatchedBatches.push(JSON.parse(init.body));
          if (dispatchedBatches.length === 1) {
            return new Promise((resolve) => {
              resolveFirst = resolve;
            });
          }
          return Promise.reject(new Error('live drop during replay'));
        },
      });
      assert.strictEqual(dispatchedBatches.length, 1);
      // Fire a live event while replay fetch is in flight; its fetch fails so persistOfflineQ appends it
      envInFlight.FootyUI.trackEvent('share', { method: 'copy', useBeacon: false });
      envInFlight.FootyUI.flushAnalyticsBatch();
      await new Promise((r) => setImmediate(r));
      // Live event must NOT be tagged as offline replay (should carry active page gameId)
      const liveBatch = dispatchedBatches[1];
      assert.ok(liveBatch, 'Live batch should have been dispatched');
      const liveShare = liveBatch.events.find((e) => e.eventName === 'share');
      assert.strictEqual(
        liveShare?.gameId,
        'top_transfers',
        'Live event fired during async replay must keep active page gameId'
      );
      // Now resolve the replay fetch
      resolveFirst({ ok: true, status: 200, text: async () => '{"status":"success"}' });
      await new Promise((r) => setImmediate(r));
      const remaining = JSON.parse(
        envInFlight.localStorage.getItem('playmaker_offline_telemetry_queue') || '[]'
      );
      assert.strictEqual(
        remaining.some((e) => e.eventName === 'offline_fallback_shown'),
        false,
        'Confirmed replayed event must be pruned from queue'
      );
      assert.strictEqual(
        remaining.some((e) => e.eventName === 'share' && typeof e._oqId === 'string'),
        true,
        'In-flight event appended by persistOfflineQ must be preserved with _oqId'
      );
    }

    // 7i. Partial multi-chunk failure removes only confirmed chunk and avoids duplicates on retry
    {
      const sixtyItems = Array.from({ length: 60 }, (_, i) => ({
        eventName: 'guess',
        params: { step: i + 1 },
        timestamp: recentTs,
        gameId: 'top_transfers',
        puzzleNum: 10,
        puzzleId: 1000,
        url: 'https://playmaker.best/games/top_transfers.html',
        locale: 'en',
        ...(i % 2 === 0 ? { _oqId: `seeded_id_${i}` } : {}),
      }));
      let chunkCall = 0;
      const chunkBatches = [];
      const envMulti = createFootyUiSandbox({
        initialLocalStorage: { playmaker_offline_telemetry_queue: JSON.stringify(sixtyItems) },
        fetchImpl: async (_u, init) => {
          chunkCall++;
          chunkBatches.push(JSON.parse(init.body).events);
          if (chunkCall === 1) {
            return { ok: true, status: 200, text: async () => '{"status":"success"}' };
          }
          if (chunkCall === 2) {
            return { ok: false, status: 500, text: async () => 'Internal Server Error' };
          }
          return { ok: true, status: 200, text: async () => '{"status":"success"}' };
        },
      });
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(chunkCall, 2, '60 items must split into 2 chunks (50 + 10)');
      assert.strictEqual(chunkBatches[0].length, 50);
      assert.strictEqual(chunkBatches[1].length, 10);
      assert.strictEqual(
        chunkBatches.flat().some((e) => '_oqId' in e || '_oqRaw' in e),
        false,
        'Wire events must never include _oqId or _oqRaw'
      );
      const afterPartial = JSON.parse(
        envMulti.localStorage.getItem('playmaker_offline_telemetry_queue') || '[]'
      );
      assert.strictEqual(
        afterPartial.length,
        10,
        'Only the 10 failed chunk items must remain after chunk 1 succeeds and chunk 2 fails'
      );
      assert.deepStrictEqual(
        afterPartial.map((e) => e.params.step),
        Array.from({ length: 10 }, (_, i) => 51 + i),
        'Remaining items must be the exact 10 items from the failed second chunk'
      );
      assert.strictEqual(
        envMulti.localStorage.getItem('playmaker_offline_telemetry_replay_lock'),
        null,
        'Replay lease must be released after partial failure settles'
      );
      // Retry replays only the 10 remaining items (plus any buffered live page_view)
      const retried = envMulti.FootyUI.replayOfflineTelemetryQueue();
      assert.strictEqual(retried, 10, 'Retry must replay only the 10 remaining items');
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(chunkCall, 3);
      assert.deepStrictEqual(
        chunkBatches[2].filter((e) => e.eventName === 'guess').map((e) => e.step),
        Array.from({ length: 10 }, (_, i) => 51 + i),
        'Retry batch must deliver only the 10 previously failed items without duplicating chunk 1'
      );
      assert.strictEqual(
        envMulti.localStorage.getItem('playmaker_offline_telemetry_queue'),
        null,
        'Queue must be cleared once final chunk succeeds'
      );
    }

    // 7j. HTTP 429, HTTP 500, and Apps Script error/lock_timeout/retryable responses retain queue
    for (const errCase of [
      {
        label: 'HTTP 429',
        res: { ok: false, status: 429, text: async () => '{"status":"error"}' },
      },
      { label: 'HTTP 500', res: { ok: false, status: 500, text: async () => 'Server Error' } },
      {
        label: 'GAS lock_timeout',
        res: {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              status: 'error',
              code: 'lock_timeout',
              retryable: true,
              message: 'Document lock timeout',
            }),
        },
      },
      {
        label: 'GAS status=error',
        res: {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ status: 'error', message: 'Invalid payload' }),
        },
      },
      {
        label: 'GAS retryable=true',
        res: {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ retryable: true }),
        },
      },
    ]) {
      const envErr = createFootyUiSandbox({
        initialLocalStorage: { playmaker_offline_telemetry_queue: validQueue },
        fetchImpl: async () => errCase.res,
      });
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(
        envErr.localStorage.getItem('playmaker_offline_telemetry_queue'),
        validQueue,
        `${errCase.label}: queue must be retained on failed delivery`
      );
      assert.strictEqual(
        envErr.localStorage.getItem('playmaker_offline_telemetry_replay_lock'),
        null,
        `${errCase.label}: replay lease must be released after failed delivery`
      );
    }

    // 7k. status: 'ignored' and lightweight { ok: true } mock responses count as delivered
    for (const okCase of [
      {
        label: 'status=ignored',
        res: {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ status: 'ignored', written: 0 }),
        },
      },
      { label: 'lightweight ok:true mock', res: { ok: true } },
    ]) {
      const envOk = createFootyUiSandbox({
        initialLocalStorage: { playmaker_offline_telemetry_queue: validQueue },
        fetchImpl: async () => okCase.res,
      });
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(
        envOk.localStorage.getItem('playmaker_offline_telemetry_queue'),
        null,
        `${okCase.label}: queue must be cleared as delivered`
      );
    }

    // 7l. Consent changing to denied mid-replay keeps queue deleted even if remaining items exist
    {
      let resolveFirst;
      const twoChunks = Array.from({ length: 55 }, (_, i) => ({
        eventName: 'guess',
        params: { step: i + 1 },
        timestamp: recentTs,
        gameId: 'top_transfers',
        puzzleNum: 10,
        puzzleId: 1000,
        url: 'https://playmaker.best/games/top_transfers.html',
        locale: 'en',
        _oqId: `deny_id_${i}`,
      }));
      let calls = 0;
      const envDenyMid = createFootyUiSandbox({
        initialLocalStorage: { playmaker_offline_telemetry_queue: JSON.stringify(twoChunks) },
        fetchImpl: () => {
          calls++;
          if (calls === 1) {
            return new Promise((resolve) => {
              resolveFirst = resolve;
            });
          }
          return Promise.resolve({ ok: false, status: 500, text: async () => 'fail' });
        },
      });
      envDenyMid.FootyUI.FootyConsent.setConsent('denied');
      assert.strictEqual(
        envDenyMid.localStorage.getItem('playmaker_offline_telemetry_queue'),
        null,
        'Denying consent must clear queue immediately'
      );
      resolveFirst({ ok: true, status: 200, text: async () => '{"status":"success"}' });
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(
        envDenyMid.localStorage.getItem('playmaker_offline_telemetry_queue'),
        null,
        'Settling in-flight replay after consent denial must not write remaining items back'
      );
    }

    console.log(
      '✓ 7. replayOfflineTelemetryQueue enforces locking, per-chunk cleanup, CORS response validation, and beacon timeouts'
    );
  }

  // ── 8. syncPuzzleOverrides prunes expired & excess (>20) override pairs ──
  {
    const now = Date.now();
    const initial = {};
    // 3 expired entries (> 15 min old)
    for (let i = 1; i <= 3; i++) {
      initial[`fa_overrides_top_transfers_exp${i}`] = JSON.stringify([]);
      initial[`fa_overrides_time_top_transfers_exp${i}`] = String(now - 20 * 60 * 1000);
    }
    // 22 fresh entries with ascending timestamps (oldest = fresh1, newest = fresh22)
    for (let i = 1; i <= 22; i++) {
      initial[`fa_overrides_top_transfers_fresh${i}`] = JSON.stringify([]);
      initial[`fa_overrides_time_top_transfers_fresh${i}`] = String(now - (25 - i) * 1000);
    }
    const env = createFootyUiSandbox({
      initialLocalStorage: initial,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            status: 'success',
            overrides: [{ gameId: 'top_transfers', puzzleId: 'new99', player_name: 'Test Player' }],
          }),
      }),
    });
    await env.FootyUI.syncPuzzleOverrides('top_transfers', 'new99', () => {});

    const remainingDataKeys = Array.from(env.localStorage._map.keys()).filter(
      (k) => k.startsWith('fa_overrides_') && !k.startsWith('fa_overrides_time_')
    );
    const remainingTimeKeys = Array.from(env.localStorage._map.keys()).filter((k) =>
      k.startsWith('fa_overrides_time_')
    );
    assert.strictEqual(remainingDataKeys.length, 20, 'Must cap retained override data keys at 20');
    assert.strictEqual(remainingTimeKeys.length, 20, 'Must cap retained override time keys at 20');
    for (let i = 1; i <= 3; i++) {
      assert.strictEqual(
        env.localStorage.getItem(`fa_overrides_top_transfers_exp${i}`),
        null,
        `Expired override exp${i} must be pruned`
      );
    }
    for (let i = 1; i <= 3; i++) {
      assert.strictEqual(
        env.localStorage.getItem(`fa_overrides_top_transfers_fresh${i}`),
        null,
        `Oldest excess override fresh${i} must be evicted`
      );
    }
    assert.ok(
      env.localStorage.getItem('fa_overrides_top_transfers_new99'),
      'Newly written override entry must be retained'
    );
    console.log(
      '✓ 8. syncPuzzleOverrides prunes expired pairs and caps fa_overrides_* pairs at 20'
    );
  }

  // ── 9. _writeJoinedOpenChallenge caps fa_oc_joined_* at 25, preserving pending_sync
  {
    const initial = { fa_oc_participant_id: 'p_cap_tester' };
    // 25 completed entries (oldest = done01 .. newest = done25)
    for (let i = 1; i <= 25; i++) {
      const id = `oc_done_${String(i).padStart(2, '0')}`;
      initial[`fa_oc_joined_${id}`] = JSON.stringify({
        participantId: 'p_cap_tester',
        playerName: 'CapTester',
        submitted: true,
        syncStatus: 'synced',
        joinedAt: `2026-12-${String(i).padStart(2, '0')}T10:00:00.000Z`,
      });
    }
    // 3 older pending_sync entries that MUST NOT be evicted
    for (let i = 1; i <= 3; i++) {
      const id = `oc_pend_${String(i).padStart(2, '0')}`;
      initial[`fa_oc_joined_${id}`] = JSON.stringify({
        participantId: 'p_cap_tester',
        playerName: 'CapTester',
        submitted: false,
        syncStatus: 'pending_sync',
        joinedAt: `2026-11-0${i}T10:00:00.000Z`,
        pendingEntry: { score: 5 },
      });
    }

    const env = createFootyUiSandbox({
      initialLocalStorage: initial,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            status: 'success',
            challenge: {
              id: 'oc_brandnew1',
              gameId: 'top_transfers',
              puzzleNum: 99,
              creatorName: 'CapTester',
              creatorParticipantId: 'p_cap_tester',
              entries: [],
              createdAt: '2026-12-26T12:00:00.000Z',
            },
          }),
      }),
    });

    const created = await env.FootyUI.createOpenChallenge({
      creatorName: 'CapTester',
      gameId: 'top_transfers',
      puzzleNum: 99,
    });
    assert.strictEqual(created.status, 'success');

    const joinedKeys = Array.from(env.localStorage._map.keys()).filter((k) =>
      k.startsWith('fa_oc_joined_')
    );
    assert.strictEqual(joinedKeys.length, 25, 'fa_oc_joined_* keys must be capped at 25');
    for (let i = 1; i <= 3; i++) {
      assert.ok(
        env.localStorage.getItem(`fa_oc_joined_oc_pend_0${i}`),
        `pending_sync entry oc_pend_0${i} must be preserved`
      );
    }
    for (let i = 1; i <= 4; i++) {
      assert.strictEqual(
        env.localStorage.getItem(`fa_oc_joined_oc_done_0${i}`),
        null,
        `Oldest completed entry oc_done_0${i} must be evicted`
      );
    }
    assert.ok(
      env.localStorage.getItem('fa_oc_joined_oc_brandnew1'),
      'Newly created challenge joined entry must be retained'
    );
    console.log(
      '✓ 9. _writeJoinedOpenChallenge caps fa_oc_joined_* at 25 while keeping pending_sync entries intact'
    );
  }

  // ── 10. leaderboard.js classifies HTML 200 as invalid_payload & lock_timeout
  {
    const env = createFootyUiSandbox({
      url: 'https://playmaker.best/',
      bundleCode: FOOTY_SHELL_CODE,
    });
    const htmlRes = await env.FootyUI.fetchDailyLeaderboard({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        text: async () => '<html><body>Sorry, unable to open the file</body></html>',
      }),
    });
    assert.strictEqual(htmlRes.status, 'error');
    assert.strictEqual(htmlRes.code, 'invalid_payload');

    const lockRes = await env.FootyUI.submitDailyLeaderboardScores({
      nickname: 'ValidNick',
      entries: [{ gameId: 'top_transfers', score: 8, maxScore: 10, won: true }],
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            status: 'error',
            code: 'lock_timeout',
            retryable: true,
            message: 'Server busy, please retry',
          }),
      }),
    });
    assert.strictEqual(lockRes.status, 'error');
    assert.strictEqual(lockRes.code, 'lock_timeout');
    assert.strictEqual(lockRes.retryable, true);
    console.log(
      '✓ 10. leaderboard.js classifies HTTP 200 HTML as invalid_payload and preserves structured lock_timeout'
    );
  }

  // ── 11. syncPuzzleOverrides skips dynamic gas-client import when offline without cache
  {
    const livesSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'footy-ui', 'js', 'lives.js'),
      'utf8'
    );
    assert.ok(
      livesSrc.includes('globalThis.navigator?.onLine === false') &&
        livesSrc.includes('fa_overrides_${gameId}_${pk}'),
      'syncPuzzleOverrides must guard offline dynamic import when no cached override exists'
    );

    let fetchCalled = 0;
    const env = createFootyUiSandbox({
      fetchImpl: async () => {
        fetchCalled += 1;
        return { ok: true, status: 200, text: async () => '{"status":"success","overrides":[]}' };
      },
    });
    env.sandbox.navigator.onLine = false;
    await env.FootyUI.syncPuzzleOverrides('top_transfers', 'offline_uncached', () => {});
    assert.strictEqual(
      fetchCalled,
      0,
      'syncPuzzleOverrides must not fetch overrides while offline with no cached entry'
    );
    console.log(
      '✓ 11. syncPuzzleOverrides skips gas-client import and fetch when offline without cached overrides'
    );
  }

  // ── 12. fetchDailyBenchmark fails fast (maxRetries: 0) on HTTP 500
  {
    const { fetchDailyBenchmark } = await import(
      pathToFileURL(path.join(REPO_ROOT, 'src', 'footy-ui', 'js', 'lazy-utils.js')).href
    );
    const origFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return { ok: false, status: 500, text: async () => 'Internal Server Error' };
    };
    try {
      const res = await fetchDailyBenchmark('top_transfers', 123);
      assert.strictEqual(res, null, 'fetchDailyBenchmark should return null on HTTP 500');
      assert.strictEqual(
        calls,
        1,
        'fetchDailyBenchmark must not retry on HTTP 500 (single-shot passive fetch)'
      );
    } finally {
      globalThis.fetch = origFetch;
    }
    console.log('✓ 12. fetchDailyBenchmark fails fast with a single request on HTTP 500');
  }

  console.log('\n🎉 ALL GAS CLIENT & RESILIENCE TESTS PASSED!\n');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
