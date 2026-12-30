#!/usr/bin/env node
/**
 * Unit tests for VAR verdict localization & canonical English fallback:
 *  1. startVarReview sends lang ('en' | 'es' | 'pt') in var_check POST payloads.
 *  2. buildVarRulingCacheKey_ uses var_ruling_v3_ prefix and isolates locales.
 *  3. buildVarPrompt requests localized reason and canonical English reason_en.
 *  4. handleVarCheck returns localized guard/error/fallback reasons + English reason_en,
 *     isolates ScriptCache by locale, scrubs hidden-player spoilers across both fields,
 *     and logs canonical English reason_en to Google Sheets tabs.
 *  5. Game engines (top_transfers, top_scorers, this_and_that, anyone_but, player_chain)
 *     use res.reason_en alongside/before res.reason when parsing localized VAR rulings.
 */

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const GAS_CODE = fs.readFileSync(path.join(ROOT, 'google-apps-script.js'), 'utf8');
const FOOTY_UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');

function createMockSheet(initialRows = []) {
  const rows = initialRows.map((r) => r.slice());
  return {
    rows,
    getLastRow() {
      return rows.length;
    },
    getLastColumn() {
      return rows.length ? rows[0].length : 0;
    },
    getRange(r, c, nr = 1, nc = 1) {
      return {
        getValues() {
          const out = [];
          for (let i = 0; i < nr; i++) {
            const src = rows[r - 1 + i] || [];
            const row = [];
            for (let j = 0; j < nc; j++) row.push(src[c - 1 + j] ?? '');
            out.push(row);
          }
          return out;
        },
        setValues(vals) {
          for (let i = 0; i < vals.length; i++) {
            const idx = r - 1 + i;
            while (rows.length <= idx) rows.push([]);
            for (let j = 0; j < vals[i].length; j++) {
              rows[idx][c - 1 + j] = vals[i][j];
            }
          }
        },
        setFontWeight() {
          return this;
        },
        setBackground() {
          return this;
        },
        setFontColor() {
          return this;
        },
        setDataValidation() {
          return this;
        },
      };
    },
    getDataRange() {
      return this.getRange(1, 1, Math.max(1, rows.length), Math.max(1, this.getLastColumn()));
    },
    appendRow(row) {
      rows.push(row.slice());
    },
  };
}

function loadGasSandbox(opts = {}) {
  const cacheStore = opts.cacheStore || new Map();
  const sheets = new Map();
  if (opts.sheets) {
    for (const [name, sheet] of Object.entries(opts.sheets)) {
      sheets.set(name, sheet);
    }
  }
  const propsStore = new Map(Object.entries(opts.props || { GEMINI_API_KEY: 'test-gemini-key' }));
  let fetchCalls = 0;
  const capturedPrompts = [];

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
    Logger: { log() {} },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      sleep() {},
      computeDigest(_alg, input) {
        return Array.from(crypto.createHash('sha256').update(String(input), 'utf8').digest()).map(
          (b) => (b > 127 ? b - 256 : b)
        );
      },
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput(s) {
        return {
          _s: s,
          setMimeType() {
            return this;
          },
          getContent() {
            return this._s;
          },
        };
      },
    },
    PropertiesService: {
      getScriptProperties() {
        return {
          getProperty(k) {
            return propsStore.has(k) ? propsStore.get(k) : null;
          },
          setProperty(k, v) {
            propsStore.set(k, String(v));
          },
        };
      },
    },
    CacheService: {
      getScriptCache() {
        return {
          get(k) {
            return cacheStore.has(k) ? cacheStore.get(k) : null;
          },
          put(k, v) {
            cacheStore.set(k, String(v));
          },
          remove(k) {
            cacheStore.delete(k);
          },
          removeAll(ks) {
            (ks || []).forEach((k) => cacheStore.delete(k));
          },
        };
      },
    },
    LockService: {
      getScriptLock() {
        return {
          tryLock() {
            return true;
          },
          releaseLock() {},
        };
      },
      getDocumentLock() {
        return {
          tryLock() {
            return true;
          },
          releaseLock() {},
        };
      },
    },
    SpreadsheetApp: {
      newDataValidation() {
        return {
          requireValueInList() {
            return this;
          },
          setAllowInvalid() {
            return this;
          },
          build() {
            return {};
          },
        };
      },
      getActiveSpreadsheet() {
        return {
          getId() {
            return 'mock-sheet-id';
          },
          getSheetByName(name) {
            return sheets.get(name) || null;
          },
          insertSheet(name) {
            const s = createMockSheet();
            sheets.set(name, s);
            return s;
          },
        };
      },
    },
    UrlFetchApp: {
      fetch(url, fetchOpts) {
        fetchCalls++;
        const parsedBody = JSON.parse((fetchOpts && fetchOpts.payload) || '{}');
        const promptText = parsedBody?.contents?.[0]?.parts?.[0]?.text || '';
        capturedPrompts.push(promptText);
        if (typeof opts.fetchHandler === 'function') {
          return opts.fetchHandler(url, fetchOpts, fetchCalls, promptText);
        }
        return {
          getResponseCode() {
            return 200;
          },
          getAllHeaders() {
            return {};
          },
          getContentText() {
            return JSON.stringify({
              candidates: [{ content: { parts: [{ text: '{}' }] } }],
            });
          },
        };
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(GAS_CODE, sandbox);
  return {
    sandbox,
    cacheStore,
    sheets,
    capturedPrompts,
    getFetchCalls: () => fetchCalls,
  };
}

function makeGeminiOkResponse(obj) {
  return {
    getResponseCode() {
      return 200;
    },
    getAllHeaders() {
      return {};
    },
    getContentText() {
      return JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }],
      });
    },
  };
}

function createFakeEl(tag = 'div') {
  const children = [];
  const attrs = {};
  const listeners = {};
  const classes = new Set();
  const el = {
    tagName: String(tag).toUpperCase(),
    className: '',
    id: '',
    textContent: '',
    innerHTML: '',
    style: {},
    dataset: {},
    children,
    parentNode: null,
    classList: {
      add(...cs) {
        cs.forEach((c) => classes.add(c));
      },
      remove(...cs) {
        cs.forEach((c) => classes.delete(c));
      },
      contains(c) {
        return classes.has(c);
      },
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
    },
    getAttribute(k) {
      return attrs[k] ?? null;
    },
    appendChild(child) {
      child.parentNode = el;
      children.push(child);
      return child;
    },
    remove() {
      if (this.parentNode) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
        this.parentNode = null;
      }
    },
    addEventListener(ev, fn) {
      listeners[ev] = listeners[ev] || [];
      listeners[ev].push(fn);
    },
    removeEventListener() {},
    querySelector() {
      return createFakeEl('div');
    },
    querySelectorAll() {
      return [];
    },
    focus() {},
  };
  return el;
}

async function testClientVarCheckLocalePayload() {
  for (const tc of [
    { lang: 'en', pathname: '/games/top_transfers.html', expected: 'en' },
    { lang: 'es', pathname: '/es/games/top_transfers.html', expected: 'es' },
    { lang: 'pt', pathname: '/pt/games/top_transfers.html', expected: 'pt' },
  ]) {
    const bodyEl = createFakeEl('body');
    const postedPayloads = [];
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
      Set,
      Map,
      Promise,
      URL,
      URLSearchParams,
      AbortController,
      setTimeout: () => 1,
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      FootyI18n: {
        SUPPORTED_LOCALES: ['en', 'es', 'pt'],
        getLang: () => tc.lang,
        normalizeLocale: (l) => (['en', 'es', 'pt'].includes(l) ? l : 'en'),
        tr: (_k, fb) => fb || '',
      },
      localStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
      sessionStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
      navigator: { userAgent: 'node-test' },
      document: {
        documentElement: {
          lang: tc.lang,
          classList: { add() {}, remove() {}, contains: () => false },
        },
        body: bodyEl,
        head: createFakeEl('head'),
        createElement: (tag) => createFakeEl(tag),
        querySelector: () => null,
        querySelectorAll: () => [],
        getElementById: () => null,
        addEventListener: () => {},
        removeEventListener: () => {},
      },
      fetch: async (_url, opts) => {
        if (opts && opts.method === 'POST' && opts.body) {
          postedPayloads.push(JSON.parse(opts.body));
        }
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              status: 'success',
              accepted: false,
              reason: 'Localized reason',
              reason_en: 'English reason',
            }),
        };
      },
    };
    sandbox.window = sandbox;
    sandbox.location = {
      href: `https://playmaker.app${tc.pathname}`,
      pathname: tc.pathname,
      search: '',
      hash: '',
      origin: 'https://playmaker.app',
    };
    sandbox.self = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(FOOTY_UI_CODE, sandbox);

    sandbox.FootyUI.startVarReview({
      gameId: 'top_transfers',
      puzzleNum: 12,
      puzzleId: 'top_transfers:12',
      theme: 'Real Madrid',
      guess: 'Eden Hazard',
      context: 'Club mode. Cutoff fee: €45.0M',
    });

    await new Promise((r) => setImmediate(r));
    const varPost = postedPayloads.find((p) => p.type === 'var_check');
    assert(varPost, `startVarReview (${tc.lang}) must POST a var_check payload`);
    assert.strictEqual(
      varPost.lang,
      tc.expected,
      `startVarReview must send lang="${tc.expected}", got "${varPost.lang}"`
    );
  }
  console.log('  ✓ startVarReview sends active locale (en, es, pt) in var_check payload');
}

function testCacheKeyIsolationAndPromptLocalization() {
  const { sandbox } = loadGasSandbox();

  assert.strictEqual(sandbox.normalizeVarLocale_('es'), 'es');
  assert.strictEqual(sandbox.normalizeVarLocale_('es-MX'), 'es');
  assert.strictEqual(sandbox.normalizeVarLocale_('pt-BR'), 'pt');
  assert.strictEqual(sandbox.normalizeVarLocale_('PT_pt'), 'pt');
  assert.strictEqual(sandbox.normalizeVarLocale_('fr'), 'en');
  assert.strictEqual(sandbox.normalizeVarLocale_(undefined), 'en');

  const keyEn = sandbox.buildVarRulingCacheKey_(
    'top_transfers',
    42,
    'Eden Hazard',
    'Real Madrid',
    'Club mode. Cutoff €45M',
    null,
    'en'
  );
  const keyDefault = sandbox.buildVarRulingCacheKey_(
    'top_transfers',
    42,
    'Eden Hazard',
    'Real Madrid',
    'Club mode. Cutoff €45M'
  );
  const keyEs = sandbox.buildVarRulingCacheKey_(
    'top_transfers',
    42,
    'Eden Hazard',
    'Real Madrid',
    'Club mode. Cutoff €45M',
    null,
    'es-ES'
  );
  const keyPt = sandbox.buildVarRulingCacheKey_(
    'top_transfers',
    42,
    'Eden Hazard',
    'Real Madrid',
    'Club mode. Cutoff €45M',
    null,
    'pt-BR'
  );

  assert(keyEn.startsWith('var_ruling_v3_en_'), `Expected var_ruling_v3_en_ prefix, got ${keyEn}`);
  assert(keyEs.startsWith('var_ruling_v3_es_'), `Expected var_ruling_v3_es_ prefix, got ${keyEs}`);
  assert(keyPt.startsWith('var_ruling_v3_pt_'), `Expected var_ruling_v3_pt_ prefix, got ${keyPt}`);
  assert.strictEqual(keyEn, keyDefault, 'Omitted locale must default identically to en');
  assert.notStrictEqual(keyEn, keyEs, 'en and es cache keys must not collide');
  assert.notStrictEqual(keyEn, keyPt, 'en and pt cache keys must not collide');
  assert.notStrictEqual(keyEs, keyPt, 'es and pt cache keys must not collide');

  const promptEs = sandbox.buildVarPrompt(
    'top_transfers',
    'Real Madrid',
    'Eden Hazard',
    'Cutoff €45M',
    null,
    'es'
  );
  const promptPt = sandbox.buildVarPrompt(
    'top_transfers',
    'Real Madrid',
    'Eden Hazard',
    'Cutoff €45M',
    null,
    'pt'
  );
  assert(promptEs.includes('Spanish'), 'ES prompt must instruct Gemini to write reason in Spanish');
  assert(promptEs.includes('"reason_en"'), 'ES prompt must request canonical reason_en field');
  assert(promptEs.length < 4500, `ES prompt must stay under 4500 chars (got ${promptEs.length})`);
  assert(
    promptPt.includes('Brazilian Portuguese'),
    'PT prompt must instruct Gemini to write reason in Brazilian Portuguese'
  );
  assert(promptPt.includes('"reason_en"'), 'PT prompt must request canonical reason_en field');
  assert(promptPt.length < 4500, `PT prompt must stay under 4500 chars (got ${promptPt.length})`);

  console.log(
    '  ✓ var_ruling_v3_ cache keys isolate locales and buildVarPrompt requests localized reason + reason_en'
  );
}

function testHandleVarCheckLocalizationCacheAndSheets() {
  const varReviewsSheet = createMockSheet();
  const overridesSheet = createMockSheet();
  const env = loadGasSandbox({
    sheets: {
      'VAR Reviews': varReviewsSheet,
      'Puzzle Overrides': overridesSheet,
    },
    fetchHandler: (_url, _opts, _callNum, promptText) => {
      if (promptText.includes('Spanish')) {
        return makeGeminiOkResponse({
          accepted: true,
          reason: 'Eden Hazard fichó por el Real Madrid desde el Chelsea en 2019 por €115.0M.',
          reason_en: 'Eden Hazard joined Real Madrid from Chelsea in 2019 for €115.0M.',
          stat: '€115.0M Transfer',
          fee_amount: 115000000,
          year: '2019',
          from_club: 'Chelsea',
          to_club: 'Real Madrid',
          nationality: 'Belgium',
        });
      }
      if (promptText.includes('Brazilian Portuguese')) {
        return makeGeminiOkResponse({
          accepted: true,
          reason:
            'Eden Hazard foi contratado pelo Real Madrid vindo do Chelsea em 2019 por €115.0M.',
          reason_en: 'Eden Hazard joined Real Madrid from Chelsea in 2019 for €115.0M.',
          stat: '€115.0M Transfer',
          fee_amount: 115000000,
          year: '2019',
          from_club: 'Chelsea',
          to_club: 'Real Madrid',
          nationality: 'Belgium',
        });
      }
      return makeGeminiOkResponse({
        accepted: true,
        reason: 'Eden Hazard joined Real Madrid from Chelsea in 2019 for €115.0M.',
        reason_en: 'Eden Hazard joined Real Madrid from Chelsea in 2019 for €115.0M.',
        stat: '€115.0M Transfer',
        fee_amount: 115000000,
        year: '2019',
        from_club: 'Chelsea',
        to_club: 'Real Madrid',
        nationality: 'Belgium',
      });
    },
  });

  const basePayload = {
    type: 'var_check',
    gameId: 'top_transfers',
    puzzleNum: 12,
    puzzleId: 'top_transfers:12',
    theme: 'Real Madrid',
    guess: 'Eden Hazard',
    context: 'Club mode. Incoming transfers to Real Madrid. Cutoff fee: €45.0M.',
    cutoff_fee: 45000000,
  };

  const esResp = JSON.parse(
    env.sandbox.handleVarCheck({ ...basePayload, lang: 'es', visitorId: 'v1' }).getContent()
  );
  assert.strictEqual(esResp.accepted, true);
  assert(
    esResp.reason.includes('fichó por el Real Madrid'),
    `Expected ES reason, got ${esResp.reason}`
  );
  assert(
    esResp.reason_en.includes('joined Real Madrid'),
    `Expected EN reason_en, got ${esResp.reason_en}`
  );
  assert.strictEqual(env.getFetchCalls(), 1);

  // Repeat ES hits cache without calling Gemini again
  const esCached = JSON.parse(
    env.sandbox.handleVarCheck({ ...basePayload, locale: 'es-ES', visitorId: 'v2' }).getContent()
  );
  assert.strictEqual(esCached.accepted, true);
  assert.strictEqual(esCached.reason, esResp.reason);
  assert.strictEqual(esCached.reason_en, esResp.reason_en);
  assert.strictEqual(env.getFetchCalls(), 1, 'Repeated ES appeal should hit ScriptCache');

  // Same appeal in PT must NOT receive cached ES reason; must call Gemini and cache separately
  const ptResp = JSON.parse(
    env.sandbox.handleVarCheck({ ...basePayload, lang: 'pt-BR', visitorId: 'v3' }).getContent()
  );
  assert.strictEqual(ptResp.accepted, true);
  assert(
    ptResp.reason.includes('foi contratado pelo Real Madrid'),
    `Expected PT reason, got ${ptResp.reason}`
  );
  assert(
    ptResp.reason_en.includes('joined Real Madrid'),
    `Expected EN reason_en, got ${ptResp.reason_en}`
  );
  assert.strictEqual(env.getFetchCalls(), 2, 'PT appeal must not share ES cached ruling');

  // Verify Google Sheets logs recorded canonical English reason_en (not Spanish/Portuguese)
  const varHeaders = varReviewsSheet.rows[0].map((h) => String(h).toLowerCase());
  const reasonCol = varHeaders.indexOf('reason');
  assert(reasonCol >= 0, 'VAR Reviews sheet must have Reason column');
  assert.strictEqual(
    varReviewsSheet.rows[1][reasonCol],
    'Eden Hazard joined Real Madrid from Chelsea in 2019 for €115.0M.',
    'VAR Reviews sheet must log canonical English reason_en'
  );
  const ovHeaders = overridesSheet.rows[0].map((h) => String(h).toLowerCase());
  const ovReasonCol = ovHeaders.indexOf('reason');
  assert(ovReasonCol >= 0, 'Puzzle Overrides sheet must have Reason column');
  assert.strictEqual(
    overridesSheet.rows[1][ovReasonCol],
    'Eden Hazard joined Real Madrid from Chelsea in 2019 for €115.0M.',
    'Puzzle Overrides sheet must log canonical English reason_en'
  );

  // Fallback when Gemini omits reason_en on a non-English request
  const envNoReasonEn = loadGasSandbox({
    fetchHandler: () =>
      makeGeminiOkResponse({
        accepted: false,
        reason: 'El jugador no alcanzó el corte de traspaso.',
      }),
  });
  const noEnResp = JSON.parse(
    envNoReasonEn.sandbox
      .handleVarCheck({ ...basePayload, guess: 'Other Player', lang: 'es', visitorId: 'v4' })
      .getContent()
  );
  assert.strictEqual(noEnResp.reason, 'El jugador no alcanzó el corte de traspaso.');
  assert.strictEqual(
    noEnResp.reason_en,
    'El jugador no alcanzó el corte de traspaso.',
    'When Gemini omits reason_en, response must fall back to reason instead of undefined'
  );

  console.log(
    '  ✓ handleVarCheck isolates ScriptCache by locale, returns reason_en, and logs English to Sheets'
  );
}

function testLocalizedGuardsAndSpoilerScrubbing() {
  // 1. Deterministic fee-below-cutoff guard in en, es, pt
  for (const tc of [
    { lang: 'en', expectSub: 'is below the 10th-place cutoff fee of €45.0M.' },
    { lang: 'es', expectSub: 'está por debajo del corte del 10.º puesto (€45.0M).' },
    { lang: 'pt', expectSub: 'está abaixo do corte do 10.º lugar (€45.0M).' },
  ]) {
    const env = loadGasSandbox({
      fetchHandler: () =>
        makeGeminiOkResponse({
          accepted: true,
          reason: 'Transferred for €20M.',
          reason_en: 'Transferred for €20M.',
          stat: '€20M Transfer',
          fee_amount: 20000000,
          from_club: 'Rennes',
          to_club: 'Real Madrid',
        }),
    });
    const res = JSON.parse(
      env.sandbox
        .handleVarCheck({
          type: 'var_check',
          gameId: 'top_transfers',
          puzzleNum: 15,
          puzzleId: 'top_transfers:15',
          theme: 'Real Madrid',
          guess: 'Eduardo Camavinga',
          context: 'Club mode. Incoming transfers to Real Madrid. Cutoff fee: €45.0M.',
          cutoff_fee: 45000000,
          lang: tc.lang,
          visitorId: `v-guard-${tc.lang}`,
        })
        .getContent()
    );
    assert.strictEqual(res.accepted, false);
    assert(
      res.reason.includes(tc.expectSub),
      `Expected ${tc.lang} guard reason to include "${tc.expectSub}", got "${res.reason}"`
    );
    assert(
      res.reason_en.includes('is below the 10th-place cutoff fee of €45.0M.'),
      `Expected canonical English reason_en, got "${res.reason_en}"`
    );
  }

  // 2. Club Connect hidden-player spoiler scrubbing on BOTH reason and reason_en
  for (const leakIn of ['reason', 'reason_en']) {
    const env = loadGasSandbox({
      fetchHandler: () =>
        makeGeminiOkResponse({
          accepted: false,
          reason:
            leakIn === 'reason'
              ? 'Arsenal no coincide con Luka Modric.'
              : 'Arsenal no coincide con todos los jugadores.',
          reason_en:
            leakIn === 'reason_en'
              ? 'Arsenal does not match hidden player Luka Modric.'
              : 'Arsenal does not match all players.',
        }),
    });
    const res = JSON.parse(
      env.sandbox
        .handleVarCheck({
          type: 'var_check',
          gameId: 'club_connect',
          puzzleNum: 5,
          puzzleId: 'club_connect:5',
          theme: 'Club Connect',
          guess: 'Arsenal',
          context: 'Players: Thierry Henry, Bukayo Saka',
          players: ['Thierry Henry', 'Bukayo Saka', 'Luka Modric', 'Toni Kroos', 'Karim Benzema'],
          revealedCount: 2,
          lang: 'es',
          visitorId: `v-spoiler-${leakIn}`,
        })
        .getContent()
    );
    assert.strictEqual(res.accepted, false);
    assert(
      !res.reason.toLowerCase().includes('modric'),
      `Hidden player leaked in reason (${leakIn}): ${res.reason}`
    );
    assert(
      !res.reason_en.toLowerCase().includes('modric'),
      `Hidden player leaked in reason_en (${leakIn}): ${res.reason_en}`
    );
    assert.strictEqual(
      res.reason,
      'No se pudieron verificar los 5 jugadores del reto para Arsenal.'
    );
    assert.strictEqual(res.reason_en, 'Not all 5 puzzle players could be verified for Arsenal.');
  }

  console.log(
    '  ✓ Deterministic guard messages localized (en/es/pt) and spoiler scrubbing checks both reason fields'
  );
}

function testEngineFallbackParsersWithLocalizedReasons() {
  // 1. top_transfers.js: parseVarApproval extracts fee, year, and from/to clubs from reason_en
  {
    let capturedConfig = null;
    const sb = {
      console,
      FootyUI: {
        bootGamePermalink: (opts, cb) =>
          cb({
            gameData: opts.embeddedData,
            puzzleNum: 1,
            puzzleId: 'top_transfers:1',
            isBackInTime: false,
            dayOffset: 0,
          }),
        normalizeStr: (s) =>
          String(s || '')
            .toLowerCase()
            .trim(),
        isClubMatch: (a, b) =>
          String(a || '')
            .toLowerCase()
            .includes(String(b || '').toLowerCase()),
        isNationalityMatch: (a, b) =>
          String(a || '').toLowerCase() === String(b || '').toLowerCase(),
      },
      FootyTop10: {
        init(cfg) {
          capturedConfig = cfg;
        },
      },
    };
    vm.createContext(sb);
    vm.runInContext(
      fs.readFileSync(path.join(ROOT, 'src', 'engines', 'top_transfers.js'), 'utf8'),
      sb
    );
    assert(capturedConfig && typeof capturedConfig.parseVarApproval === 'function');

    const parsed = capturedConfig.parseVarApproval(
      'Neymar Jr',
      {
        accepted: true,
        nationality: 'Brazil',
        reason: 'Neymar fichó por el PSG procedente del Barcelona en 2017 por €222M.',
        reason_en: 'Neymar transferred from Barcelona to PSG in 2017 for €222M.',
      },
      { mode: 'nationality', name: 'Brazil', transfers: [{ transfer_fee: 50000000 }] },
      [],
      null
    );
    assert(parsed, 'top_transfers parseVarApproval must succeed using reason_en fallback');
    assert.strictEqual(parsed.sortValue, 222000000);
    assert.strictEqual(parsed.record.transfer_date, '2017-07-01');
    assert.strictEqual(parsed.record.from_club_name, 'Barcelona');
    assert.strictEqual(parsed.record.to_club_name, 'PSG');
  }

  // 2. top_scorers.js: parseVarApproval extracts goals and club from reason_en
  {
    let capturedConfig = null;
    const sb = {
      console,
      FootyUI: {
        bootGamePermalink: (opts, cb) =>
          cb({
            gameData: opts.embeddedData,
            puzzleNum: 1,
            puzzleId: 'top_scorers:1',
            isBackInTime: false,
            dayOffset: 0,
          }),
        normalizeStr: (s) =>
          String(s || '')
            .toLowerCase()
            .trim(),
      },
      FootyTop10: {
        init(cfg) {
          capturedConfig = cfg;
        },
      },
    };
    vm.createContext(sb);
    vm.runInContext(
      fs.readFileSync(path.join(ROOT, 'src', 'engines', 'top_scorers.js'), 'utf8'),
      sb
    );
    assert(capturedConfig && typeof capturedConfig.parseVarApproval === 'function');

    const parsed = capturedConfig.parseVarApproval(
      'Erling Haaland',
      {
        accepted: true,
        reason: 'Erling Haaland marcou 12 gols pelo Manchester City na temporada 2022/23.',
        reason_en: 'Erling Haaland scored 12 goals for Manchester City in 2022/23.',
      },
      { mode: 'competition', name: 'UEFA Champions League 2022/23', scorers: [{ goals: 8 }] },
      [],
      null
    );
    assert(parsed, 'top_scorers parseVarApproval must succeed using reason_en fallback');
    assert.strictEqual(parsed.sortValue, 12);
    assert.strictEqual(parsed.record.club_name, 'Manchester City');
  }

  // 3. Verify this_and_that.js rejects EN/ES/PT generic defaults and validates canonical reason_en
  {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'this_and_that.js'), 'utf8');
    assert(src.includes('res.reason_en'), 'this_and_that.js must read res.reason_en');
    assert(
      src.includes('¡Apelación aceptada tras la revisión del VAR!'),
      'this_and_that.js must reject Spanish generic default'
    );
    assert(
      src.includes('Recurso aceito após revisão do VAR!'),
      'this_and_that.js must reject Portuguese generic default'
    );
  }

  // 4. Verify anyone_but.js and player_chain.js include res.reason_en in club-matching text
  {
    const abSrc = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'anyone_but.js'), 'utf8');
    assert(abSrc.includes('res?.reason_en'), 'anyone_but.js must include res?.reason_en');
    assert(abSrc.includes('table|tabla|tabela'), 'anyone_but.js must support table/tabla/tabela');

    const pcSrc = fs.readFileSync(path.join(ROOT, 'src', 'engines', 'player_chain.js'), 'utf8');
    assert(pcSrc.includes('res.reason_en'), 'player_chain.js must include res.reason_en');
  }

  console.log('  ✓ Engine fallback parsers use res.reason_en with localized ES/PT res.reason');
}

(async () => {
  console.log('=== Testing VAR Verdict Localization & Canonical English Fallback ===');
  await testClientVarCheckLocalePayload();
  testCacheKeyIsolationAndPromptLocalization();
  testHandleVarCheckLocalizationCacheAndSheets();
  testLocalizedGuardsAndSpoilerScrubbing();
  testEngineFallbackParsersWithLocalizedReasons();
  console.log('\n✅ All VAR localization tests passed!');
})().catch((err) => {
  console.error('❌ VAR localization test failed:', err);
  process.exit(1);
});
