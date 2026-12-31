/**
 * Zero-dependency unit tests for the client RUM error beacon in delegated-analytics.js.
 */
const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');

async function runTests() {
  console.log('Running client RUM error beacon tests...');

  const mod = await import(
    pathToFileURL(path.join(ROOT, 'src/footy-ui/js/delegated-analytics.js')).href
  );
  const { installClientRumErrorBeacon } = mod;

  // 1. Refuses to install on non-production hosts (localhost / preview)
  {
    const listeners = {};
    const mockWin = {
      location: { hostname: 'localhost', pathname: '/games/top_scorers.html' },
      addEventListener: (type, fn) => {
        listeners[type] = fn;
      },
    };
    const installed = installClientRumErrorBeacon({
      windowObj: mockWin,
      fetchImpl: async () => ({ status: 204 }),
    });
    assert.strictEqual(installed, false);
    assert.strictEqual(Object.keys(listeners).length, 0);
    console.log('  ✓ Skips installation on localhost / non-production hosts');
  }

  // 2. Installs on playmaker.best, strips query strings, deduplicates, and caps at 5 reports
  {
    const listeners = {};
    const sent = [];
    const mockWin = {
      location: { hostname: 'playmaker.best', pathname: '/games/top_scorers.html?oc=secret123' },
      addEventListener: (type, fn) => {
        listeners[type] = fn;
      },
    };
    const installed = installClientRumErrorBeacon({
      windowObj: mockWin,
      version: '219',
      fetchImpl: async (url, init) => {
        sent.push({ url, body: JSON.parse(init.body), init });
        return { status: 204 };
      },
    });
    assert.strictEqual(installed, true);
    assert(typeof listeners.error === 'function');
    assert(typeof listeners.unhandledrejection === 'function');

    // Duplicate error fires only once
    listeners.error({
      message: 'TypeError: x is undefined',
      filename: 'https://playmaker.best/games/footy-ui.min.js?v=219&token=abc',
      lineno: 42,
      colno: 7,
    });
    listeners.error({
      message: 'TypeError: x is undefined',
      filename: 'https://playmaker.best/games/footy-ui.min.js?v=219&token=abc',
      lineno: 42,
      colno: 7,
    });
    // Generic cross-origin Script error. without filename is ignored
    listeners.error({ message: 'Script error.', filename: '', lineno: 0, colno: 0 });

    // Unhandled rejection is captured
    listeners.unhandledrejection({ reason: new Error('ChunkLoadError: chunk-123') });

    // 5 more distinct errors -> capped at 5 total
    for (let i = 0; i < 6; i++) {
      listeners.unhandledrejection({ reason: `UniqueError-${i}` });
    }

    assert.strictEqual(sent.length, 5, 'Expected cap of 5 RUM reports per page');
    assert.strictEqual(sent[0].url, 'https://ops.playmaker.best/api/obs/rum');
    assert.strictEqual(sent[0].init.keepalive, true);
    assert.strictEqual(sent[0].body.kind, 'error');
    assert.strictEqual(sent[0].body.source, 'https://playmaker.best/games/footy-ui.min.js');
    assert.strictEqual(sent[0].body.path, '/games/top_scorers.html');
    assert.strictEqual(sent[0].body.line, 42);
    assert.strictEqual(sent[0].body.col, 7);
    assert.strictEqual(sent[1].body.kind, 'unhandledrejection');
    assert.strictEqual(sent[1].body.message, 'ChunkLoadError: chunk-123');
    console.log('  ✓ Production host capture, PII stripping, dedup, and 5-report cap verified');
  }

  console.log('\n✅ All client RUM error beacon tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Client RUM error beacon tests failed:', err);
  process.exit(1);
});
