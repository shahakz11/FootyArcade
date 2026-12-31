/**
 * Zero-dependency unit tests for Wave 2B client resilience & Service Worker guards:
 *  1. backup.js SecurityError-safe localStorage access
 *  2. sw.js refuses to cache redirected (response.redirected === true) responses
 *  3. build_runtime.js tracks footy-i18n-modals.* and games/engines/*.min.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');

async function runTests() {
  console.log('Running Wave 2B client resilience & SW redirect guard tests...');

  // 1. RUNTIME_CACHE_TRACKED_BUNDLES includes footy-i18n-modals and all 12 game engines (zero-dep source parse)
  {
    const buildSrc = fs.readFileSync(path.join(ROOT, 'scripts/build_runtime.js'), 'utf8');
    const match = buildSrc.match(/const\s+RUNTIME_CACHE_TRACKED_BUNDLES\s*=\s*\[([\s\S]*?)\];/);
    assert(match, 'Could not locate RUNTIME_CACHE_TRACKED_BUNDLES in scripts/build_runtime.js');
    const block = match[1];
    for (const locale of ['en', 'es', 'pt']) {
      assert(
        block.includes(`'games/footy-i18n-modals.${locale}.min.js'`),
        `Expected footy-i18n-modals.${locale}.min.js in RUNTIME_CACHE_TRACKED_BUNDLES`
      );
    }
    const engineMatches = block.match(/'games\/engines\/[a-z0-9_]+\.min\.js'/g) || [];
    assert.strictEqual(engineMatches.length, 12, 'Expected all 12 game engines tracked');
    console.log('  ✓ RUNTIME_CACHE_TRACKED_BUNDLES covers i18n-modals and all 12 game engines');
  }

  // 2. backup.js handles throwing localStorage getter (SecurityError) cleanly
  {
    const backupMod = await import(
      pathToFileURL(path.join(ROOT, 'src/footy-ui/js/backup.js')).href
    );
    const origDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        const err = new Error('The operation is insecure.');
        err.name = 'SecurityError';
        throw err;
      },
    });
    try {
      const exported = backupMod.exportBackupPayload();
      assert(exported && typeof exported === 'object', 'exportBackupPayload must not throw');
      assert.deepStrictEqual(exported.keys, {});

      const restored = backupMod.restoreBackup(JSON.stringify(exported));
      assert.strictEqual(restored.ok, false);
      assert.strictEqual(restored.code, 'storage_unavailable');
    } finally {
      if (origDesc) {
        Object.defineProperty(globalThis, 'localStorage', origDesc);
      } else {
        delete globalThis.localStorage;
      }
    }
    console.log('  ✓ backup.js safely handles SecurityError on localStorage access');
  }

  // 3. sw.js does not cache responses with redirected === true
  {
    const swCode = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const listeners = {};
    const cachePuts = [];
    const store = new Map();
    const sandbox = {
      self: {
        location: { origin: 'https://playmaker.best' },
        skipWaiting: () => Promise.resolve(),
        clients: { claim: () => Promise.resolve() },
        addEventListener: (type, fn) => {
          listeners[type] = fn;
        },
      },
      caches: {
        open: async () => ({
          match: async (req) => store.get(typeof req === 'string' ? req : req.url),
          put: async (req, res) => {
            cachePuts.push({ key: typeof req === 'string' ? req : req.url, res });
            store.set(typeof req === 'string' ? req : req.url, res);
          },
        }),
        match: async (req) => store.get(typeof req === 'string' ? req : req.url),
        keys: async () => [],
        delete: async () => true,
      },
      fetch: async () => ({
        status: 200,
        redirected: true,
        clone() {
          return Object.assign({}, this);
        },
      }),
      Response: function MockResponse(body, init) {
        return { _body: body, status: init?.status || 200 };
      },
      URL,
      Set,
      console: { warn() {}, error() {} },
    };
    vm.createContext(sandbox);
    vm.runInContext(swCode, sandbox, { filename: 'sw.js' });

    let responded;
    const waitPromises = [];
    listeners.fetch({
      request: {
        method: 'GET',
        url: 'https://playmaker.best/pt/jogar/pasa-e-joga/',
        mode: 'navigate',
        destination: 'document',
      },
      respondWith: (p) => {
        responded = p;
      },
      waitUntil: (p) => {
        waitPromises.push(p);
      },
    });
    const res = await responded;
    await Promise.all(waitPromises);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.redirected, true);
    assert.strictEqual(cachePuts.length, 0, 'Redirected 200 response must not be cached by sw.js');
    console.log('  ✓ sw.js blocks caching of redirected responses');
  }

  console.log('\n✅ All Wave 2B client resilience & SW redirect guard tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Wave 2B client resilience tests failed:', err);
  process.exit(1);
});
